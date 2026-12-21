import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
  AtomicModelingCapabilities,
  AtomicModelingOperation,
  AtomicModelingRequest,
} from "../src/shared/atomic.js";

const OPERATIONS = new Set<AtomicModelingOperation>([
  "capabilities",
  "read",
  "write",
  "molecule",
  "bulk",
  "crystal",
  "infer_bonds",
  "add_hydrogens",
  "optimize",
  "symmetry",
  "supercell",
  "transform_cell",
  "slab",
  "sites",
  "adsorb",
  "chemistry",
]);
const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

/** Runs the original ASE worker and the RDKit adapter in the bundled Windows runtime. */
export class AtomicModelingService {
  private active:
    | { child: ChildProcessWithoutNullStreams; cancel(): void }
    | undefined;
  private readonly children = new Set<ChildProcessWithoutNullStreams>();
  private disposed = false;
  private readonly python: string;
  private readonly workerDirectory: string;

  constructor(resourcesDirectory: string) {
    this.python = join(resourcesDirectory, "atomic-runtime", "python.exe");
    this.workerDirectory = join(resourcesDirectory, "atomic-modeling");
  }

  async capabilities(): Promise<AtomicModelingCapabilities> {
    if (!existsSync(this.python)) {
      return {
        available: false,
        modules: {},
        message: "缺少随程序提供的建模运行时，请重新解压完整程序目录。",
      };
    }
    const script = [
      "import importlib.util,importlib.metadata,json,sys",
      String.raw`sys.path[:] = ["\\\\?\\" + p if sys.platform == "win32" and len(sys.executable) > 110 and p[1:3] == ":\\" else p for p in sys.path]`,
      "names=['numpy','scipy','ase','rdkit','spglib','pymatgen']",
      "modules={name:importlib.util.find_spec(name) is not None for name in names}",
      "versions={name:importlib.metadata.version(name) for name in names if modules[name]}",
      "print(json.dumps({'available':all(modules.values()),'python':sys.version.split()[0],'modules':modules,'versions':versions}))",
    ].join(";");
    try {
      return (await this.run(
        ["-c", script],
        undefined,
        false,
      )) as unknown as AtomicModelingCapabilities;
    } catch (error) {
      return {
        available: false,
        modules: {},
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async perform(
    request: AtomicModelingRequest,
  ): Promise<Record<string, unknown>> {
    if (!request || !OPERATIONS.has(request.operation))
      throw new Error("不支持的建模操作。");
    if (this.active)
      throw new Error("建模计算正在进行，请完成或停止后再操作。");
    const input = JSON.stringify(request);
    if (Buffer.byteLength(input, "utf8") > MAX_REQUEST_BYTES)
      throw new Error("建模请求超过 16 MB。");
    const worker = join(
      this.workerDirectory,
      request.operation === "chemistry" ? "chemistry_worker.py" : "worker.py",
    );
    if (!existsSync(this.python) || !existsSync(worker))
      throw new Error("建模运行时不完整，请重新解压完整程序目录。");
    return this.run([worker], input, true);
  }

  async cancel(): Promise<void> {
    this.active?.cancel();
  }

  /** Stops every running Python child (tracked or capability probe). Never throws. */
  dispose(): void {
    this.disposed = true;
    try { this.active?.cancel(); } catch { /* already stopped */ }
    for (const child of [...this.children]) {
      try { if (child.exitCode === null) child.kill(); } catch { /* already stopped */ }
    }
    this.children.clear();
  }

  cancelAll(): void {
    this.dispose();
    this.disposed = false;
  }

  private run(
    args: string[],
    input: string | undefined,
    tracked: boolean,
  ): Promise<Record<string, unknown>> {
    if (this.disposed) return Promise.reject(new Error("建模服务已关闭。"));
    return new Promise((resolve, reject) => {
      const child = spawn(this.python, ["-B", ...args], {
        cwd: this.workerDirectory,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONUTF8: "1",
          PYTHONDONTWRITEBYTECODE: "1",
          MPLBACKEND: "Agg",
          OMP_NUM_THREADS: "2",
          OPENBLAS_NUM_THREADS: "2",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.children.add(child);
      let stdout = "";
      let stderr = "";
      let bytes = 0;
      let settled = false;
      const finish = (error?: Error, result?: Record<string, unknown>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.children.delete(child);
        if (this.active?.child === child) this.active = undefined;
        if (error && child.pid && child.exitCode === null) child.kill();
        if (error) reject(error);
        else resolve(result ?? {});
      };
      const stop = (message: string) => {
        child.kill();
        finish(new Error(message));
      };
      const timer = setTimeout(
        () => stop("建模计算超过两分钟，已停止。"),
        120_000,
      );
      if (tracked)
        this.active = { child, cancel: () => stop("建模计算已停止。") };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        bytes += Buffer.byteLength(chunk, "utf8");
        if (bytes > MAX_RESPONSE_BYTES) stop("建模结果过大，已停止计算。");
        else stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-20_000);
      });
      child.on("error", (error) => finish(error));
      child.stdin.on("error", (error) => finish(error));
      child.on("close", (code) => {
        if (settled) return;
        if (code !== 0) {
          finish(new Error(stderr.trim() || `建模进程退出（${code}）。`));
          return;
        }
        try {
          const result = JSON.parse(stdout) as Record<string, unknown>;
          if (typeof result.error === "string") finish(new Error(result.error));
          else finish(undefined, result);
        } catch {
          finish(
            new Error(stderr.trim() || "建模运行时返回了无法读取的结果。"),
          );
        }
      });
      child.stdin.end(input);
    });
  }
}
