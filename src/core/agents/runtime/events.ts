/** Runtime protocol. Keep application payloads in their existing project records.
 * An event has no slot for model text, arguments, credentials or error messages.
 */
export const paths = ["chat", "workspace", "research", "experiment", "background"] as const;
export type AgentPath = (typeof paths)[number];
export const ownerTypes = [
  "conversation",
  "workspace",
  "study",
  "experiment",
  "job",
  "planner",
  "approval",
  "experimentPlan",
] as const;
export type RunOwner = (typeof ownerTypes)[number];
export type Identity = Readonly<{ projectID: string; owner: RunOwner; ownerID: string }>;
export const ends = [
  "complete",
  "partial",
  "paused",
  "waiting_approval",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export type Terminal = (typeof ends)[number];
export type Status = "queued" | "routing" | "preparing" | "deciding" | "executing" | "finishing" | Terminal;
export const nodes = ["route", "prepare", "model", "tool", "advance", "finish"] as const;
export type Node = (typeof nodes)[number];
export type Activity = "model" | "tool" | "skill" | "lookup" | "approval" | "local" | "batch" | "compute";
export const activityLabels: Record<Activity, string> = {
  model: "模型请求",
  tool: "工具调用",
  skill: "技能执行",
  lookup: "资料检索",
  approval: "人工审批",
  local: "本机处理",
  batch: "批次核对",
  compute: "数值复算",
};
export type Data =
  | { type: "open"; path: AgentPath }
  | { type: "node"; node: Node }
  | { type: "plan"; path: AgentPath; first: number; stages: number; limit: number }
  | { type: "linked"; jobID: string }
  | { type: "handoff"; direction: "request" | "response" }
  | { type: "decision" }
  | { type: "skip" }
  | { type: "recover" }
  | { type: "started" | "returned" | "rejected"; activity: Activity; ticket: number; stage: number }
  | { type: "end"; status: Terminal };
export type Event = Readonly<Data & { seq: number; at: number }>;
export type RunState = Readonly<{
  path: AgentPath;
  jobID?: string;
  status: Status;
  sequence: number;
  created: number;
  updated: number;
  index: number;
  stages: number;
  turn: number;
  limit: number;
  decisions: number;
  skipped: number;
  recovered: number;
  requests: number;
  actions: number;
  errors: number;
  pending: number;
}>;
export const ended = (status: Status): status is Terminal => (ends as readonly string[]).includes(status);
const phases: Record<Node, Status> = {
  route: "routing",
  prepare: "preparing",
  model: "deciding",
  tool: "executing",
  advance: "preparing",
  finish: "finishing",
};
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function checkPlan(first: number, stages: number, limit: number) {
  if (!integer(first) || !integer(stages) || first > stages || !integer(limit) || limit === 0)
    throw Error("任务阶段或轮次配置无效。");
}

/** Live execution and history replay use the same immutable transition function. */
export function reduceEvent(previous: RunState | undefined, event: Event): RunState {
  const { seq: sequence, at: updated } = event;
  if (!integer(updated) || sequence !== (previous?.sequence ?? 0) + 1 || updated < (previous?.updated ?? 0))
    throw Error("运行事件顺序异常。");
  if (!previous) {
    if (event.type !== "open" || !paths.includes(event.path)) throw Error("缺少运行起点。");
    return Object.freeze({
      path: event.path,
      status: "queued",
      sequence,
      created: updated,
      updated,
      index: 0,
      stages: 0,
      turn: 0,
      limit: 0,
      decisions: 0,
      skipped: 0,
      recovered: 0,
      requests: 0,
      actions: 0,
      errors: 0,
      pending: 0,
    });
  }
  if (ended(previous.status)) throw Error("该次运行已结束。");
  const state = { ...previous, sequence, updated };
  switch (event.type) {
    case "plan":
      if (state.status !== "routing" || !paths.includes(event.path) || state.limit)
        throw Error("不能重复装入计划。");
      checkPlan(event.first, event.stages, event.limit);
      state.path = event.path;
      state.stages = event.stages;
      state.index = event.first;
      state.limit = event.limit;
      break;
    case "node": {
      if (!nodes.includes(event.node)) throw Error("未知调度阶段。");
      if (event.node === "route" ? state.status !== "queued" : !state.limit) throw Error("调度尚未就绪。");
      if (
        event.node === "finish"
          ? state.index !== state.stages
          : event.node !== "route" && state.index >= state.stages
      )
        throw Error("阶段越界。");
      if (event.node === "advance") {
        state.index++;
        state.turn = 0;
      }
      state.status = phases[event.node];
      break;
    }
    case "linked":
      if (
        state.jobID ||
        typeof event.jobID !== "string" ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(event.jobID)
      )
        throw Error("关联任务无效。");
      state.jobID = event.jobID;
      break;
    case "handoff":
      if (state.path !== "experiment" || !["request", "response"].includes(event.direction))
        throw Error("交接事件类型无效。");
      break;
    case "decision":
      if (state.status !== "deciding" || state.turn >= state.limit) throw Error("模型决策越界。");
      state.turn++;
      state.decisions++;
      break;
    case "skip":
      state.skipped++;
      break;
    case "recover":
      state.recovered++;
      break;
    case "started":
    case "returned":
    case "rejected":
      if (!Object.hasOwn(activityLabels, event.activity) || !integer(event.ticket) || !integer(event.stage))
        throw Error("无效的运行回执。");
      if (event.type === "started") {
        state.pending++;
        if (event.activity === "model") state.requests++;
        else state.actions++;
      } else {
        if (state.pending === 0) throw Error("找不到待完成的操作。");
        state.pending--;
        if (event.type === "rejected") state.errors++;
      }
      break;
    case "end":
      if (!ends.includes(event.status) || (event.status === "complete" && state.pending))
        throw Error("运行结束状态异常。");
      state.status = event.status;
      break;
    default:
      throw Error("不能识别的运行事件。");
  }
  return Object.freeze(state);
}

export function replay(events: readonly Event[]): RunState {
  if (!events.length) throw Error("没有可恢复的事件。");
  const pending = new Map<number, { activity: Activity; stage: number }>();
  let largest = 0;
  let state: RunState | undefined;
  for (const e of events) {
    if (!e || typeof e !== "object") throw Error("事件格式无效。");
    if (e.type === "started") {
      if (e.ticket <= largest) throw Error("运行回执编号重复。");
      pending.set(e.ticket, e);
      largest = e.ticket;
    } else if (e.type === "returned" || e.type === "rejected") {
      const source = pending.get(e.ticket);
      if (!source || source.activity !== e.activity || source.stage !== e.stage)
        throw Error("运行回执不匹配。");
      pending.delete(e.ticket);
    }
    state = reduceEvent(state, e);
  }
  return state!;
}

/** Synchronous ordered multicast. Listener exceptions and promise rejections
 * cannot poison dispatch. Reentrant emissions are delivered FIFO. */
export class OrderedBus<T> {
  private readonly listeners = new Set<(event: T) => unknown>();
  private readonly queue: T[] = [];
  private draining = false;
  subscribe(listener: (event: T) => unknown) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  emit(event: T) {
    this.queue.push(event);
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length) {
        const value = this.queue.shift()!;
        for (const listener of [...this.listeners]) {
          try {
            const out = listener(value);
            if (out && typeof (out as PromiseLike<unknown>).then === "function")
              void Promise.resolve(out).catch(() => {});
          } catch {
            /* observers cannot affect application work */
          }
        }
      }
    } finally {
      this.draining = false;
    }
  }
}
