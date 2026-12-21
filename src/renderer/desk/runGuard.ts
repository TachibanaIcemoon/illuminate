import type { Execution } from "../../core/agents/agentGraph";
import type { IlluminateAPI, TokenUsage } from "../../shared/ipc";
import { waitForOperation } from "../ai/operation";
import { assertAction, contract, elapsed, Hold, log } from "./contract";
import { cost, estimate, total, type Action, type Job, type Notebook } from "./domain";

import { inputLimit, requestCost } from "../../core/agents/runtime/context";

interface Runtime {
  windowSize?:number;
  slots?:import("../../core/agents/planner/dependencies").ModelSlots;
  job: () => Job;
  book: () => Notebook;
  update: (fn: (j: Job) => Job) => Promise<void>;
  controller: AbortController;
  check: () => void;
  api: IlluminateAPI;
}
export const transient = (e: unknown) =>
  e instanceof Error &&
  !(e instanceof Hold) &&
  !/密钥|401|402|403|权限|拒绝|余额|认证|登录|凭据|API key|forbidden|unauthorized|quota/i.test(e.message) &&
  /timeout|timed out|temporar|network|ENOTFOUND|ECONN|fetch failed|网络|连接中断|超时|503|502|504|429|服务繁忙|请求频率/i.test(
    e.message,
  );

function delay(ms: number, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout>;
  return waitForOperation(
    new Promise<void>((ok) => {
      timer = setTimeout(ok, ms);
    }),
    signal,
  ).finally(() => clearTimeout(timer));
}
export function assertTime(j: Job) {
  if (elapsed(j) >= contract(j).minutes * 60000) throw new Hold("已到达运行时长上限。请调整预算后继续。");
}
export function validatePrice(j: Job) {
  if (contract(j).yuan === undefined) return;
  if (
    !j.price ||
    ![j.price.input, j.price.output].every((n) => Number.isFinite(n) && n >= 0) ||
    j.price.input + j.price.output === 0
  )
    throw new Hold("设置了费用上限，请先在「用量与操作」填写模型单价。");
}

// All external calls in a task pass this boundary. Debit before sending, then
// settle on a measured response. Interrupted calls retain a conservative debit.
export class RunGuard {
  private deadline?: ReturnType<typeof setTimeout>;
  private execution?: Execution;
  bind(execution: Execution) {
    this.execution = execution;
  }
  private heartbeat?: ReturnType<typeof setInterval>;
  readonly signal: AbortSignal;
  constructor(private runtime: Runtime) {
    this.signal = runtime.controller.signal;
  }
  begin() {
    const { job, controller, update } = this.runtime;
    const l = contract(job());
    const remaining = l.minutes * 60000 - elapsed(job());
    if (remaining <= 0) throw new Hold("运行时间已用完，请调整时长上限。");
    this.deadline = setTimeout(
      () => controller.abort(new Hold("本次已到达时长上限，进度已保存。")),
      remaining,
    );
    this.heartbeat = setInterval(() => {
      if (this.signal.aborted) return;
      const current = job();
      const now = Date.now();
      const last = current.events?.findLast((e) => e.kind === "progress" || e.kind === "start");
      void update((j) => {
        if (j.state !== "running") return j;
        const snapshot = { ...j, elapsedMs: elapsed(j, now), since: now };
        return now - (last?.at ?? now) >= l.updateMinutes * 60000
          ? log(
              snapshot,
              "progress",
              "进度 " +
                j.steps.filter((s) => s.done).length +
                "/" +
                j.steps.length +
                " 步，累计 " +
                (j.requests ?? 0) +
                " 次请求。",
            )
          : snapshot;
      }).catch(() => controller.abort(new Hold("无法保存任务进度，已停止后续请求。")));
    }, 60000);
  }
  close() {
    clearTimeout(this.deadline);
    clearInterval(this.heartbeat);
  }
  check(action: Action) {
    this.signal.throwIfAborted();
    const { job, book, check } = this.runtime;
    check();
    assertTime(job());
    assertAction(job(), action, book());
  }
  async call<T>(action: Action, index: number, work: () => Promise<T>, reserve?: TokenUsage): Promise<T> {
    const { job, update } = this.runtime;
    const l = contract(job());
    for (let retry = 0; ; retry++) {
      this.check(action);
      const j = job();
      if ((j.requests ?? 0) >= l.maxCalls) throw new Hold("任务请求次数已用完。请调整请求上限后继续。");
      if (reserve) validatePrice(j);
      const debit = reserve ? (cost(reserve, j.price) ?? 0) : 0;
      if (reserve && l.yuan !== undefined && ((j.spent ?? 0) + debit > l.yuan || l.yuan === 0))
        throw new Hold("下一次模型请求可能超出费用预算，已在发送前暂停。");
      await update((t) =>
        log(
          {
            ...t,
            requests: (t.requests ?? 0) + 1,
            spent: (t.spent ?? 0) + debit,
            uncertain: (t.uncertain ?? 0) + (reserve ? 1 : 0),
          },
          "request",
          (reserve ? "模型" : action === "python" || action === "cell" ? "本机复算" : "题录服务") +
            " · 第 " +
            ((t.requests ?? 0) + 1) +
            " 次请求" +
            (debit ? " · 预留约 ¥" + debit.toFixed(4) : ""),
          index,
        ),
      );
      this.check(action);
      try {
        const invoke = () => {
          this.check(action);
          return waitForOperation(work(), this.signal);
        };
        const value = this.execution
          ? await this.execution.activity(
              reserve ? "model" : action === "library" ? "lookup" : "compute",
              invoke,
              Math.max(0, index),
            )
          : await invoke();
        this.check(action);
        return value;
      } catch (e) {
        this.signal.throwIfAborted();
        // Persistence failures, refusals and invalid data are never replayed.
        if (!transient(e) || retry >= l.retries || l.mode !== "persistent") throw e;
        await update((t) =>
          log(t, "retry", "临时连接错误，将重试 " + (retry + 1) + "/" + l.retries + "。", index),
        );
        await delay(Math.min(8000, 600 * 2 ** retry), this.signal);
      }
    }
  }
  client(action: Action, index: number): IlluminateAPI["ai"] {
    const { api, job, update } = this.runtime;
    const scope = "desk-" + (action==="delegate"?crypto.randomUUID():job().id);
    return {
      generate: async (system, messages, max = 4000, progress, format) => {
        if (requestCost(system,messages)>inputLimit(this.runtime.windowSize??65536,max))
          throw new Hold("该阶段所需证据超出模型上下文窗口。请缩小范围或核对模型设置后继续。");
        const text = system + messages.map((m) => m.content).join("\n");
        const reserve = {
          input: new TextEncoder().encode(text).length + 256 + 32 * messages.length,
          output: max,
          estimated: true,
        };
        let actual: TokenUsage | undefined;
        const generate = () => this.call(
          action,
          index,
          () => {
            if (!api.ai) throw Error("请在桌面版配置模型。");
            actual = undefined;
            const cancel = () => {
              void api.ai.cancel(scope).catch(() => {});
            };
            this.signal.addEventListener("abort", cancel, { once: true });
            return Promise.resolve()
              .then(() => {
                this.check(action);
                return api.ai.generate(system, messages, max, progress, format, scope, (u) => {
                  actual = u;
                });
              })
              .finally(() => this.signal.removeEventListener("abort", cancel));
          },
          reserve,
        );
        const result=this.runtime.slots?await this.runtime.slots.run(this.signal,generate):await generate();
        const measured: TokenUsage =
          actual && [actual.input, actual.output].every((n) => Number.isFinite(n) && n >= 0)
            ? actual
            : { input: estimate(text), output: estimate(result), estimated: true };
        await update((j) => {
          const charge = cost(measured, j.price) ?? 0;
          const held = cost(reserve, j.price) ?? 0;
          return {
            ...j,
            usage: total(j.usage, measured),
            uncertain: Math.max(0, (j.uncertain ?? 1) - 1),
            spent:
              Math.max(0, (j.spent ?? held) - held) + (measured.estimated ? Math.max(charge, held) : charge),
          };
        });
        return result;
      },
      cancel: () => api.ai.cancel(scope),
    };
  }
}
