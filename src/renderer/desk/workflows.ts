import { steps, sensitive, usage, type Notebook, type PlanStep, type Job, type Action } from "./domain";
import {
  lockedStep,
  assertLimits,
  contract,
  onlyLocal,
  acceptance,
  isModelStep,
  noModel,
  evidenceKey,
  countPapers,
  type Limits,
} from "./contract";
import { checkGraph, isGraph, taskWaves } from "../../core/agents/planner/dependencies";
import { goalSpec } from "./literatureGoal";

export const jobsByRole: Record<Action, [string, string]> = {
  extension: ["外部工具", "使用当前项目中已连接并启用的 MCP 工具，调用前核对参数"],
  script: ["本地脚本", "在绑定的本地工作文件夹运行已核对的脚本"],
  file: ["文件读取", "读取项目内指定文件或列出目录"],
  command: ["命令执行", "在绑定的本地目录中确认并执行命令，记录退出码"],
  patch: ["代码与文本编辑", "根据实际内容提出一次精确修改，用户确认后应用"],
  write: ["文件交付", "将指定的上游正文保存为新文件"],
  delegate: ["通用助手", "只根据任务目标与指定依赖生成结果"],
  library: ["文献检索", "按检索词核对题录和 DOI"],
  project: ["项目检索", "查找项目证据"],
  batches: ["色谱核对", "分别检查异常和定量状态"],
  python: ["数学复算", "核对原方程和数值残差"],
  cell: ["数值计算", "检查数值单元的计算回执"],
  compare: ["原文提取", "逐篇核对原始页码和原句"],
  analyze: ["数据分析", "区分观测、计算、推断和信息缺口，逐项列明依据。"],
  design: ["方案设计", "标注假设和需人工确认的变量，区分建议与实测结果。"],
  review: [
    "独立复核",
    "优先查找前序答案的错误。逐项检查量纲、样本、因果判断和原始证据是否匹配，保留异议和无法验证的项目。",
  ],
  report: ["报告整理", "综合上游发现，保留复核意见与分歧，给出有证据的结论与仍缺资料。"],
};
export type Recipe = {
  id: string;
  title: string;
  goal: string;
  steps: Pick<PlanStep,"action"|"text"|"after"|"role">[];
  limits: Limits;
  interval: 0 | 1 | 7;
  next?: number;
  auto: boolean;
  created: number;
  last?: string;
  terms?: Job["goalCheck"];
};
export function recipeFrom(
  job: Job,
  title: string,
  interval: 0 | 1 | 7 = 0,
  auto = false,
  now = Date.now(),
): Recipe {
  const source = job.steps
    .filter((t) => !t.skipped)
    .map(({ action, text, role, after }) => ({ action, text: text.trim(),
      ...(role?{role}:{}), ...(after?{after:after.map(n=>job.steps.slice(0,n).filter(s=>!s.skipped).length)}:{}) }));
  const recipe: Recipe = {
    id: crypto.randomUUID(),
    title: title.trim(),
    goal: job.goal.trim(),
    steps: source,
    limits: { ...contract(job) },
    interval,
    created: now,
    auto,
    terms: job.goalCheck
      ? { ...job.goalCheck, alternatives: [...job.goalCheck.alternatives], propose: false }
      : undefined,
    next: interval ? now + interval * 86400000 : undefined,
  };
  validateRecipe(recipe);
  return recipe;
}
export function validateRecipe(r: Recipe) {
  if (
    !r.title ||
    r.title.length > 48 ||
    !r.goal ||
    r.goal.length > 2400 ||
    ![0, 1, 7].includes(r.interval) ||
    !r.steps.length ||
    r.steps.length > 12 ||
    r.steps.some(
      (s) => !Object.hasOwn(steps, s.action) || !s.text || s.text.length > (s.action === "cell" ? 1200 : 600),
    )
  )
    throw Error("请检查工作流名称、目标和各步内容。");
  if (
    sensitive([r.title, r.goal, ...r.steps.map((s) => s.text), ...(r.terms?.alternatives ?? [])].join("\n"))
  )
    throw Error("工作流包含私人信息，请先移除。");
  checkGraph(r.steps);
  assertLimits(r.limits);
  if (
    r.auto &&
    (!r.interval ||
      onlyLocal(r.goal) ||
      !r.limits.network ||
      r.steps.length !== 1 ||
      r.steps[0].action !== "library" ||
      r.terms?.propose)
  )
    throw Error("定时自动执行仅适用于单步公开文献检索。");
}
export function instantiate(r: Recipe, projectID: string, now = Date.now()): Job {
  validateRecipe(r);
  const limits = { ...r.limits };
  if (r.auto) {
    limits.model = false;
    limits.python = false;
    limits.useMemory = false;
    limits.parallel = false;
    limits.maxCalls = Math.min(10, limits.maxCalls);
    limits.retries = 0;
  }
  return {
    id: crypto.randomUUID(),
    flowID: r.id,
    projectID,
    goal: r.goal,
    steps: r.steps.map(({ action, text, role, after }) => ({ action, text,
      ...(role?{role}:{}), ...(after?{after:[...after]}:{}) })),
    state: "draft",
    created: now,
    updated: now,
    index: 0,
    papers: [],
    usage: usage(),
    limits,
    goalCheck: r.steps.some((s) => s.action === "library")
      ? r.terms
        ? { ...r.terms, alternatives: [...r.terms.alternatives], propose: false }
        : goalSpec(r.goal)
      : undefined,
  };
}
export function due(book: Notebook, time: number) {
  const jobs: Job[] = [];
  const flows = (book.flows ?? []).map((r) => {
    if (!r.interval || !r.next || !Number.isFinite(r.next) || r.next > time) return r;
    if (book.jobs.some((j) => j.flowID === r.id && !["cancelled", "complete"].includes(j.state))) return r;
    const job = instantiate(r, book.projectID, time);
    jobs.push(job);
    const period = r.interval * 86400000;
    return { ...r, last: job.id, next: r.next + (Math.floor((time - r.next) / period) + 1) * period };
  });
  return { jobs, flows };
}
export function dependencies(job: Job) {
  if(isGraph(job.steps)) {
    try{return taskWaves(job.steps,contract(job).parallel);}
    catch{return job.steps.flatMap((s,i)=>s.skipped?[]:[[i]]);}
  }
  const groups: number[][] = [];
  for (let i = 0; i < job.steps.length; i++) {
    const step = job.steps[i];
    if (step.skipped) continue;
    const pair = job.steps[i + 1],
      siblings = [i];
    const can = (s: PlanStep) => ["library", "project", "batches", "python", "cell"].includes(s.action);
    if (
      contract(job).parallel &&
      pair &&
      !pair.skipped &&
      can(step) &&
      can(pair) &&
      step.action !== pair.action
    )
      siblings.push(++i);
    groups.push(siblings);
  }
  return groups;
}
export function followup(job: Job) {
  if(isGraph(job.steps))return;
  const next = job.steps.slice();
  const todo = next.filter((s) => !s.skipped && !s.done);
  const count = acceptance(job);
  const at = todo.find((s) => s.action === "library" && s.passes?.length);
  if (at && count.requested && count.count < count.requested)
    return {
      hint: "还缺 " + (count.requested - count.count) + " 篇，补充新检索词后继续，不重复已查询词。",
      reason: "search" as const,
    };
  const rejected = job.steps.filter((s) => s.done && !s.skipped && s.warning);
  if (
    rejected.length &&
    todo.some((s) => isModelStep(s.action)) &&
    !todo.some((s) => s.action === "review") &&
    next.length < 12 &&
    !noModel(job.goal)
  ) {
    const first = next.findIndex(
      (s, i) => !s.done && !s.skipped && s.action === "report" && !next.slice(i).some(lockedStep),
    );
    const review: PlanStep = {
      action: "review",
      text: "复核上游提示的异常与缺失信息，不把未经核对的数据写成结论。",
    };
    next.splice(first < 0 ? next.length : first, 0, review);
    return { hint: "上游有异常提示，可加入复核步骤并保留已有结果。", reason: "review" as const, next };
  }
  if (job.state === "failed" || job.state === "paused")
    return { hint: "已完成步骤会保留。请检查当前步骤的输入、权限或预算后继续。", reason: "resume" as const };
  if (job.state === "partial" && !todo.length)
    return { hint: "仍有验收项未满足。核对已有产物后，可根据原始步骤创建新草稿。", reason: "new" as const };
}
export function difference(job: Job, book: Notebook) {
  const earlier = book.jobs.filter(
    (j) => j.id !== job.id && j.created < job.created && j.flowID === job.flowID,
  );
  const known = new Set(earlier.flatMap(countPapers).map(evidenceKey));
  const seen = new Set<string>();
  return countPapers(job).filter((s) => {
    const k = evidenceKey(s);
    if (known.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
export function auditSteps(job: Job) {
  const done = job.steps.filter((s) => s.done && !s.skipped);
  const flags: string[] = [];
  for (const s of done) {
    if (!s.result?.trim() && !s.rows?.length && !s.sources?.length)
      flags.push(steps[s.action] + "没有有效回执");
    if (s.rows?.some((r) => !r.quote?.trim() || !Number.isInteger(r.page) || r.page < 1))
      flags.push("原文引用缺少页码或原句");
    if (
      s.action === "library" &&
      job.goalCheck?.requireDoi &&
      s.sources?.some((s) => !s.doi || !s.confirmedDoi)
    )
      flags.push("存在未核验的 DOI");
  }
  return flags;
}
export function adaptiveBrief(job: Job, step: PlanStep) {
  const upstream = job.steps.filter((s) => s.done && !s.skipped);
  const warnings = upstream.filter((s) => s.warning);
  const evidence = upstream.flatMap((s) => s.sources ?? []);
  const rows = upstream.flatMap((s) => s.rows ?? []);
  const constraints: string[] = [];
  if (
    !evidence.length &&
    !rows.length &&
    upstream.some((s) => s.action === "project" || s.action === "compare")
  ) {
    constraints.push("未找到可用项目证据。改为列明缺口与需要补充的资料，不能代写实测结论。");
  }
  if (warnings.length)
    constraints.push("上游有 " + warnings.length + " 项待核对。优先逐项核对异常，再给出有条件的结论。");
  if (upstream.some((s) => s.action === "library") && !rows.length && !evidence.some((s) => s.page))
    constraints.push("尚无页级证据，只做题录与摘要级归纳，不推断论文未提供的实验数值。");
  if (step.action === "report" && upstream.some((s) => s.action === "review"))
    constraints.push("报告需专列复核结论、未解决的分歧及来源。");
  return constraints.join("");
}
