import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isCalculationRequest,
  jobPattern,
  type CalculationRequest,
  type CalculationResponse,
  type MathResult,
  type MathScope,
} from "../src/shared/calculator/protocol.js";

interface Job {
  owner: number;
  scope: MathScope;
  body: string;
  operation: MathResult["kind"];
  done: (value: CalculationResponse) => void;
  fail: (error: Error) => void;
}
const stopped = () => new Error("计算已取消。");

/** Dedicated, single-flight, reusable worker. No project path, chat, API keys or editor text in Python. */
export class CalculatorService {
  private child?: ChildProcessWithoutNullStreams;
  private input = "";
  private queue: Job[] = [];
  private active?: Job;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private readonly python: string;
  private readonly worker: string;
  constructor(
    resources: string,
    private readonly timeouts = { job: 25_000, idle: 150_000 },
  ) {
    this.python = join(resources, "atomic-runtime", "python.exe");
    this.worker = join(resources, "atomic-modeling", "calculator_worker.py");
  }
  compute(owner: number, request: CalculationRequest): Promise<CalculationResponse> {
    if (this.disposed) return Promise.reject(stopped());
    if (!isCalculationRequest(request)) return Promise.reject(new Error("请检查数学表达式、参数与区间。"));
    const { projectID, documentID, revision, jobID, angle, bindings, task } = request;
    const body = JSON.stringify({ jobID, angle, bindings, task });
    if (Buffer.byteLength(body) > 64000) return Promise.reject(new Error("计算请求过大，请拆分表达式。"));
    if (this.queue.length >= 12) return Promise.reject(new Error("计算任务较多，请稍后再试。"));
    if (this.active?.scope.jobID === jobID || this.queue.some((j) => j.scope.jobID === jobID))
      return Promise.reject(new Error("计算任务编号重复。"));
    return new Promise((done, fail) => {
      this.queue.push({
        owner,
        scope: { projectID, documentID, revision, jobID },
        body,
        operation: task.operation,
        done,
        fail,
      });
      this.pump();
    });
  }
  cancel(owner: number, jobID: string) {
    if (typeof jobID !== "string" || !jobPattern.test(jobID)) return;
    const match = (j: Job) => j.owner === owner && j.scope.jobID === jobID;
    const at = this.queue.findIndex(match);
    if (at >= 0) this.queue.splice(at, 1)[0]!.fail(stopped());
    else if (this.active && match(this.active)) this.reset(stopped());
  }
  dispose() {
    this.disposed = true;
    for (const job of this.queue.splice(0)) job.fail(stopped());
    this.reset(stopped());
  }
  private reset(reason: Error) {
    clearTimeout(this.timer);
    const child = this.child;
    this.child = undefined;
    this.input = "";
    if (child && child.exitCode === null) child.kill();
    this.active?.fail(reason);
    this.active = undefined;
    if (!this.disposed && this.queue.length) queueMicrotask(() => this.pump());
  }
  private start() {
    if (!existsSync(this.python) || !existsSync(this.worker))
      throw new Error("缺少随包 Python 计算组件。请使用完整的安装目录，普通计算和绘图仍可使用。");
    const dir = mkdtempSync(join(tmpdir(), "illuminate-math-"));
    const env: NodeJS.ProcessEnv = {
      TEMP: dir,
      TMP: dir,
      OPENBLAS_NUM_THREADS: "1",
      OMP_NUM_THREADS: "1",
      MKL_NUM_THREADS: "1",
    };
    for (const k of ["SystemRoot", "WINDIR", "SYSTEMDRIVE"]) if (process.env[k]) env[k] = process.env[k];
    const removeTemp = () => {
      try {
        rmdirSync(dir);
      } catch {
        /* remove empty scratch directories only */
      }
    };
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(this.python, ["-I", "-B", "-u", this.worker], {
        windowsHide: true,
        cwd: dir,
        env,
        stdio: "pipe",
      });
    } catch {
      removeTemp();
      throw new Error("无法启动随包 Python，请核对安装目录。");
    }
    this.child = child;
    const crashed = () => {
      if (this.child === child) this.reset(new Error("Python 计算进程已退出，请重试。"));
    };
    child.once("error", crashed);
    child.once("close", () => {
      removeTemp();
      crashed();
    });
    child.stdin.on("error", crashed);
    child.stderr.on("error", crashed);
    child.stderr.resume();
    child.stdout.on("error", crashed);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (this.child !== child) return;
      this.input += chunk;
      if (this.input.length > 131072) {
        this.reset(new Error("计算结果过大，请缩小范围。"));
        return;
      }
      const nl = this.input.indexOf("\n");
      if (nl < 0) return;
      const job = this.active;
      const line = this.input.slice(0, nl);
      this.input = this.input.slice(nl + 1);
      try {
        const reply = JSON.parse(line);
        if (
          !job ||
          reply.jobID !== job.scope.jobID ||
          this.input.trim() ||
          !(reply.result?.kind === job.operation || typeof reply.error === "string")
        )
          throw Error();
        clearTimeout(this.timer);
        this.active = undefined;
        if (reply.error) job.fail(new Error(reply.error.slice(0, 320)));
        else job.done({ ...job.scope, result: reply.result });
        this.pump();
      } catch {
        this.reset(new Error("无法核对计算结果，请重试。"));
      }
    });
    return child;
  }
  private pump() {
    if (this.active || this.disposed) return;
    clearTimeout(this.timer);
    const job = this.queue.shift();
    if (!job) {
      if (this.child) this.timer = setTimeout(() => this.reset(stopped()), this.timeouts.idle);
      return;
    }
    this.active = job;
    try {
      const child = this.child ?? this.start();
      this.timer = setTimeout(
        () => this.reset(new Error("计算超时，已停止该任务。请简化式子或缩小范围。")),
        this.timeouts.job,
      );
      child.stdin.write(job.body + "\n", "utf8");
    } catch (error) {
      this.reset(error instanceof Error ? error : new Error("无法开始计算。"));
    }
  }
}
