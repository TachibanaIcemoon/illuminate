import type { Action, Job, Notebook, PlanStep, Source } from "./domain";

export type WorkMode = "agent" | "persistent";
export interface Limits {
  mode: WorkMode;
  minutes: number;
  maxCalls: number;
  retries: number;
  yuan?: number;
  parallel: boolean;
  independentReview?:boolean;
  network: boolean;
  model: boolean;
  python: boolean;
  useMemory: boolean;
  updateMinutes: number;
}
export type EventKind =
  | "confirm"
  | "start"
  | "search"
  | "verify"
  | "adjust"
  | "retry"
  | "pause"
  | "problem"
  | "finish"
  | "progress"
  | "cancel"
  | "request"
  | "recover";
export interface RunEvent {
  at: number;
  kind: EventKind;
  index?: number;
  text: string;
}
export interface Goal {
  count?: number;
  requireDoi: boolean;
  yearFrom?: number;
  yearTo?: number;
  alternatives: string[];
  keywords?: string;
  propose?: boolean;
}
export interface SearchPass {
  term: string;
  received: number;
  added: number;
  matched: number;
  verified: number;
}
export class Hold extends Error {}
export class Gap extends Error {}
export function onlyLocal(text: string) {
  return /仅本地|只在本地|不要联网|不联网|禁止联网|仅用本地|离线处理/.test(text);
}
export const noModel = (text: string) => onlyLocal(text) || /不(?:调用|使用)(?:在线)?(?:模型|AI)/i.test(text);
export const persistentGoal = (text: string) =>
  /^(?:请|帮我|请帮我)?(?:持续(?:执行|任务|运行|检索)|persistent(?:\s|[：:])|\/persistent\b)/i.test(
    text.trim(),
  );
export function limits(mode: WorkMode = "agent", goal = ""): Limits {
  const long = mode === "persistent";
  const time = goal.match(/(?:运行|执行|限时|最多|时长|持续|不超过)\s*(\d+(?:\.\d+)?)\s*(小时|分钟)/);
  const price = goal.match(
    /(?:费用|花费|预算|花销|上限|不超过|最多花)\s*(?:不超过|最多|为|[：:])?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*元/,
  );
  const retries = goal.match(/重试\s*(\d+)\s*次/);
  return {
    mode,
    minutes: time ? Math.floor(+time[1] * (time[2] === "小时" ? 60 : 1)) : long ? 600 : 30,
    maxCalls: long ? 80 : 30,
    retries: retries ? +retries[1] : long ? 2 : 0,
    updateMinutes: long ? 15 : 5,
    parallel: long,
    useMemory: !/忽略记忆|不使用记忆|不要引用记忆/.test(goal),
    network: !onlyLocal(goal),
    model: !noModel(goal),
    python: !/(?:不使用|不用|禁止)\s*python/i.test(goal),
    ...(price ? { yuan: +price[1] } : {}),
  };
}
export const contract = (j: Job) => j.limits ?? limits("agent", j.goal);
export const isModelStep = (a: Action) => !["project", "library", "batches", "python", "cell", "file", "command", "write", "script", "extension"].includes(a);
export const evidenceStep = (s: PlanStep) =>
  ["project", "library", "batches", "python", "cell"].includes(s.action);

export function assertLimits(l: Limits) {
  if (
    !["agent", "persistent"].includes(l.mode) ||
    (l.independentReview!==undefined&&typeof l.independentReview!=="boolean")||
    !["network", "model", "parallel", "python", "useMemory"].every(
      (k) => typeof l[k as keyof Limits] === "boolean",
    )
  )
    throw Error("请检查任务权限。");
  const range = (v: number, a: number, b: number) => Number.isInteger(v) && v >= a && v <= b;
  if (!range(l.minutes, 1, 600)) throw Error("时长应为 1 至 600 分钟。");
  if (!range(l.retries, 0, 5) || !range(l.maxCalls, 1, 200))
    throw Error("重试次数应为 0 至 5，总请求上限应为 1 至 200。");
  if (!range(l.updateMinutes, 1, 600)) throw Error("进度记录间隔应为 1 至 600 分钟。");
  if (l.yuan !== undefined && (!Number.isFinite(l.yuan) || l.yuan < 0)) throw Error("费用上限必须是非负数。");
}
export function assertAction(j: Job, a: Action, book: Notebook) {
  const l = contract(j);
  if (book.disabled?.includes(a))
    throw new Hold("此步骤已在项目的「任务技能」中停用，请先调整计划或重新启用。");
  if (a === "library" && (!l.network || onlyLocal(j.goal)))
    throw new Hold("未允许联网检索，请移除联网步骤或调整权限。");
  if (isModelStep(a) && (!l.model || noModel(j.goal)))
    throw new Hold("未允许调用模型，请移除模型步骤或调整权限。");
  if ((a === "python" || a === "cell") && !l.python) throw new Hold("此任务没有 Python 复算权限。");
}
export function log(j: Job, kind: EventKind, text: string, index?: number): Job {
  return {
    ...j,
    events: [...(j.events ?? []).slice(-199), { kind, text: text.slice(0, 330), index, at: Date.now() }],
  };
}
export function elapsed(j: Job, now = Date.now()) {
  return (j.elapsedMs ?? 0) + (j.since ? Math.max(0, now - j.since) : 0);
}
export function runSummary(j: Job) {
  const a = acceptance(j);
  return {
    schema: 1,
    status: j.state,
    totalSteps: j.steps.length,
    completed: completedCount(j),
    requests: j.requests ?? 0,
    elapsedMs: elapsed(j),
    modelUsage: j.usage,
    heldRequests: j.uncertain ?? 0,
    reservedOrSpent: j.price ? (j.spent ?? 0) : undefined,
    target: a.requested,
    unique: a.count,
    doiVerified: a.verified,
    steps: j.steps.map((s) => ({
      action: s.action,
      done: !!s.done,
      skipped: !!s.skipped,
      attempts: s.attempts ?? 0,
      sources: s.sources?.length,
      rows: s.rows?.length,
      flagged: !!s.warning,
      searches: s.passes?.map(({ received, added, matched, verified }) => ({
        received,
        added,
        matched,
        verified,
      })),
    })),
    events: j.events?.map(({ at, kind, index }) => ({ at, kind, index })),
  };
}
export function settle(j: Job, state: Job["state"], issue?: string): Job {
  const kind =
    state === "complete"
      ? "finish"
      : state === "paused"
        ? "pause"
        : state === "cancelled"
          ? "cancel"
          : "problem";
  return log(
    { ...j, state, elapsedMs: elapsed(j), since: undefined, inflight: [], issue },
    kind,
    issue ??
      (state === "complete"
        ? "计划已执行并通过适用的检查。"
        : state === "paused"
          ? "用户暂停。"
          : "任务已取消。"),
  );
}
export const lockedStep = (s: PlanStep) => !!(s.done || s.processed?.length || s.passes?.length);
export const completedCount = (j: Job) => j.steps.filter((s) => s.done && !s.skipped).length;
export function countPapers(j: Job) {
  return j.steps.filter((s) => s.action === "library" && !s.skipped).flatMap((s) => s.sources ?? []);
}
export function evidenceKey(s: Source) {
  return s.doi ? s.doi.toLowerCase() : s.title.trim().normalize("NFKC").toLowerCase();
}
export function acceptance(j: Job) {
  const papers = countPapers(j);
  const count = new Set(papers.filter((p) => !j.goalCheck?.requireDoi || p.confirmedDoi).map(evidenceKey))
    .size;
  const verified = papers.filter((s) => s.confirmedDoi).length;
  return { count, verified, requested: j.goalCheck?.count };
}
// The background runner cannot perform these operations. Keep a useful draft
// but explicitly report anything the user still needs to do in a workspace.
export function pendingHandoffs(text: string, steps:PlanStep[]=[]) {
  const goal = text.replace(
    /(?:不要|不用|无需|禁止|不得|不需要|不)(?:自动|批量|进行)?(?:下载|执行|写入|运行|保存|发送|改写|修改|删除)/g,
    "",
  );
  const list: string[] = [];
  if (
    /(?:下载|保存到本地).{0,15}(?:文献|论文|PDF|全文|补充材料)|(?:论文|文献|PDF|全文).{0,10}下载|download.{0,18}(?:paper|pdf)/i.test(
      goal,
    )
  )
    list.push("题录不等于全文。请在文献检索页核对来源和访问权限并确认下载。");
  if (
    /(?:执行|运行|启动).{0,12}(?:终端|命令行|脚本|shell|powershell|\.py\b)|(?:终端|powershell|shell).{0,12}(?:执行|运行)/i.test(
      goal,
    )
  )
    if(!steps.some(s=>(s.action==="command"||s.action==="script")&&!s.skipped))list.push("尚未安排命令，请在对话中单独确认。");
  if (
    /(?:写入|改写|替换|删除|覆盖|重命名).{0,12}(?:文件|工作区|本地|\.\w{2,5})|保存到.{0,8}(?:文件夹|目录|磁盘|桌面)/i.test(
      goal,
    )
  )
    if(!steps.some(s=>["write","patch"].includes(s.action)&&!s.skipped))list.push("尚未改动本地文件，需单独确认文件操作。");
  if (/(?:执行|开展|做完|实施)(?:这些|这批|真实|实际|化学|首轮)?实验/.test(goal))
    list.push("实际实验和测量需要由实验人员完成。");
  return list;
}
export function assess(j: Job) {
  const { count, requested } = acceptance(j);
  if (requested && count < requested)
    return "检索只取得 " + count + "/" + requested + " 篇符合条件的题录。可以补充检索词继续。";
  if (!completedCount(j)) return "没有完成任何有效步骤。";
  // A skipped optional action is an explicit change of plan. Required quotas still apply.
  const issues = [
    ...pendingHandoffs(j.goal,j.steps),
    ...j.steps.flatMap((s,i)=>s.done && s.action==="command" && s.exitCode!==0 &&
      !j.steps.slice(i+1).some(t=>t.action==="command" && t.done && t.ran===s.ran && t.exitCode===0)
      ? ["第 "+(i+1)+" 步命令未通过，请检查退出码和输出。"] : []),
    ...j.steps
      .filter((s) => !s.skipped)
      .map((s) => s.warning)
      .filter(Boolean),
  ];
  const active = j.steps.filter((s) => s.done && !s.skipped);
  if (active.length === 1 && active[0].action === "project" && !active[0].sources?.length)
    issues.push("尚未找到相关项目资料。请检查项目关联或检索词。");
  if (issues.length) return issues.join(" ").slice(0, 600);
}
export function userReport(j: Job) {
  const a = acceptance(j);
  return [
    "# " + j.goal,
    j.state === "complete" ? "## 已完成" : "## 暂存结果 · 尚未完成",
    j.issue,
    a.requested
      ? "题录进度 " + a.count + "/" + a.requested + "，已核验 DOI " + a.verified + " 条。"
      : undefined,
    ...j.steps
      .filter((s) => !s.skipped && (s.done || s.sources?.length || s.rows?.length))
      .map((s) =>
        [
          "## " + s.text,
          s.warning,
          s.result,
          ...(s.sources ?? []).map((r) =>
            [
              r.title,
              r.page ? "第 " + r.page + " 页" : "",
              r.doi ? "DOI " + r.doi + (r.confirmedDoi ? "（已核验）" : "（未核验）") : "",
              r.text,
            ]
              .filter(Boolean)
              .join("\n\n"),
          ),
          ...(s.rows ?? []).map((r) => r.title + " · 第 " + r.page + " 页\n\n" + r.quote),
        ]
          .filter(Boolean)
          .join("\n\n"),
      ),
  ]
    .filter(Boolean)
    .join("\n\n");
}
