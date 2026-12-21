import { estimate } from "../../core/agents/runtime/context";
import { parseMath, scalar } from "../../shared/calculator/expression";
import { sameJob, type CalculationRequest, type CalculatorAPI } from "../../shared/calculator/protocol";
import type { HplcBatch } from "../../shared/hplc/types";
import { normalizeDoi } from "../../shared/literature/dedup";
import { Gap } from "./contract";
import type { Job, PlanStep, Source } from "./domain";

// A task can submit a mathematical expression, never Python source or a shell command.
export function pythonTask(text: string): CalculationRequest["task"] {
  if (text.length > 380) throw Error("复算表达式过长。");
  const match = text.trim().match(/^(积分|integral|求导|导数|slope|解方程|求根|solve)\s*[:：]?\s*(.+)$/i);
  const kind = match?.[1]?.toLowerCase() ?? "solve";
  const args = (match?.[2] ?? text).split(/[;；]/).map((s) => s.trim());
  const parsed = parseMath(args[0]);
  if (parsed.symbols.some((s) => s !== "x")) throw Error("复算仅支持一个自变量 x。");
  if (/^(积分|integral)$/.test(kind)) {
    const a = Number(args[1]),
      b = Number(args[2]);
    if (args.length !== 3 || !args[1] || !args[2] || ![a, b].every(Number.isFinite) || a >= b || parsed.right)
      throw Error("积分请输入「积分 x^2; 0; 1」。");
    return { operation: "integral", expression: parsed.left, interval: [a, b] };
  }
  if (/^(求导|导数|slope)$/.test(kind)) {
    if (args.length !== 2 || !args[1] || !Number.isFinite(Number(args[1])) || parsed.right)
      throw Error("导数请输入「求导 x^2; 3」。");
    return { operation: "slope", expression: parsed.left, at: Number(args[1]) };
  }
  if (!parsed.symbols.includes("x") || args.length !== 1) throw Error("求根请输入「求根 x^2=4」。");
  return {
    operation: "solve",
    equations: [{ left: parsed.left, ...(parsed.right ? { right: parsed.right } : {}) }],
    variables: ["x"],
  };
}

export async function verifyWithPython(
  id: string,
  jobID: string,
  text: string,
  api: CalculatorAPI,
  signal: AbortSignal,
  cell = false,
) {
  const task: CalculationRequest["task"] = cell ? { operation: "cell", source: text } : pythonTask(text);
  const request: CalculationRequest = {
    projectID: id,
    documentID: jobID,
    revision: crypto.randomUUID(),
    jobID: crypto.randomUUID(),
    task,
    angle: "rad",
    bindings: {},
  };
  const cancel = () => {
    void api.cancel(request.jobID).catch(() => {});
  };
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const response = await api.compute(request);
    signal.throwIfAborted();
    const r = response.result;
    if (!sameJob(request, response) || r.kind !== task.operation) throw Error("Python 回执与本次计算不符。");
    if (r.kind === "cell" && task.operation === "cell") {
      if (
        !Array.isArray(r.outputs) ||
        !r.outputs.length ||
        r.outputs.some((o) => !Number.isInteger(o.line) || o.line < 1 || !Number.isFinite(o.value))
      )
        throw new Gap("未收到有效的 Python 数值结果。");
      return (
        r.outputs.map((o) => "第 " + o.line + " 行 = " + o.value).join("\n\n") +
        "\n\n已检查数值格式。请核对数据与公式。"
      );
    }
    if (r.kind === "solve" && task.operation === "solve") {
      const eq = task.equations[0];
      const roots = r.roots.filter((v) => !v.imag);
      if (!roots.length) throw new Gap("未得到可回代的实根，建议在图形计算器里核对。");
      const errors = roots.map(({ real: x }) => {
        const a = scalar(eq.left, { x }),
          b = eq.right ? scalar(eq.right, { x }) : 0;
        return Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
      });
      if (errors.some((e) => !Number.isFinite(e) || e > 1e-6)) throw new Gap("求根结果未通过回代检查。");
      return (
        "实根 " +
        roots.map((v) => v.real).join("、") +
        "。最大相对残差 " +
        Math.max(...errors).toExponential(3) +
        "。"
      );
    }
    let expected: number;
    if (task.operation === "integral" && r.kind === "integral") {
      const [a, b] = task.interval;
      const h = (b - a) / 512;
      let sum = 0;
      for (let i = 0; i <= 512; i++)
        sum += (i === 0 || i === 512 ? 1 : i % 2 ? 4 : 2) * scalar(task.expression, { x: a + h * i });
      expected = (sum * h) / 3;
    } else if (task.operation === "slope" && r.kind === "slope") {
      const x = task.at,
        h = 1e-5 * Math.max(1, Math.abs(x));
      const mid = scalar(task.expression, { x });
      const left = (mid - scalar(task.expression, { x: x - h })) / h;
      const right = (scalar(task.expression, { x: x + h }) - mid) / h;
      if (Math.abs(left - right) > 1e-3 * Math.max(1, Math.abs(left), Math.abs(right)))
        throw new Gap("左右差分不一致，请核对求导点。");
      expected = (left + right) / 2;
    } else throw Error("不支持此复算类型。");
    const value = r.kind === "slope" ? r.slope : r.value;
    const error = Math.abs(value - expected);
    if (!Number.isFinite(error) || error > 1e-5 * Math.max(1, Math.abs(expected)))
      throw new Gap("独立数值检查与 Python 结果不符，请复核区间和表达式。");
    return (
      (r.kind === "slope" ? "导数" : "定积分") +
      " = " +
      value +
      "。独立数值检查通过，绝对差 " +
      error.toExponential(3) +
      "。"
    );
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export function auditBatch(b: HplcBatch) {
  const issues: string[] = [];
  const seen = new Set<string>();
  let valid = 0,
    zeros = 0;
  for (const r of b.reports) {
    const name = r.sampleName?.trim();
    if (!name) issues.push("缺少样品名");
    else if (seen.has(name)) issues.push("可能重复的进样 " + name);
    else seen.add(name);
    if (r.mismatched) issues.push("样品与报告不一致");
    if (!r.peaks.length) issues.push(r.noPeaks ? "记录为无峰" : "缺少峰数据");
    for (const p of r.peaks) {
      if (!Number.isFinite(p.area) || !Number.isFinite(p.retentionMin) || p.area < 0 || p.retentionMin < 0)
        issues.push("峰面积或保留时间异常");
      else {
        valid++;
        if (p.area === 0) zeros++;
      }
    }
  }
  const results = b.analysis.results.filter((r) => !r.excluded);
  const measurements = results.flatMap((r) => r.measurements);
  const check = measurements.filter((v) => v.state === "review").length;
  const quantified = measurements.filter((v) => v.state === "matched" && Number.isFinite(v.yieldPct)).length;
  const warnings = b.analysis.warnings.length + b.importWarnings.length;
  const info =
    "报告 " +
    b.reports.length +
    " 份，有效峰 " +
    valid +
    " 个（零面积 " +
    zeros +
    " 个），有效产率 " +
    quantified +
    " 项，待复核 " +
    check +
    " 项，警告 " +
    warnings +
    " 条。";
  const flags = [...new Set(issues)].slice(0, 8);
  return {
    info: info + flags.join("、"),
    flagged: !!(flags.length || check || warnings || !valid),
    quantified,
  };
}

// Make room for evidence from every previous stage rather than slicing a JSON
// string in half. Preserve all DOI keys for the answer validation pass.
export function evidenceContext(job: Job, step: PlanStep, memory: string) {
  const done = job.steps.filter((s) => s.done && !s.skipped);
  const per = Math.floor(30000 / Math.max(1, done.length));
  const previous = done.map((s) => {
    const n = (s.sources?.length ?? 0) + (s.rows?.length ?? 0);
    const snippet = Math.max(0, Math.min(640, Math.floor((per * 0.64) / Math.max(n, 1)) - 96));
    return {
      action: s.action,
      result: s.result?.slice(0, Math.floor(per * 0.34)),
      warning: s.warning,
      availableSources: s.sources?.length,
      availableRows: s.rows?.length,
      sources: s.sources?.map((r) => ({
        title: r.title.slice(0, 85),
        doi: r.doi,
        confirmedDoi: r.confirmedDoi,
        page: r.page,
        batchRevision: r.batch?.revision,
        text: r.text.slice(0, snippet),
      })),
      rows: s.rows
        ?.slice(0, 24)
        .map((r) => ({
          title: r.title.slice(0, 70),
          page: r.page,
          values: r.values,
          quote: r.quote.slice(0, 200),
        })),
    };
  });
  return { goal: job.goal, instructions: job.instructions, task: step.text, memory, previous };
}
export function unsupportedDois(output: string, sources: Source[]) {
  const known = new Set(sources.map((s) => normalizeDoi(s.doi)).filter(Boolean));
  const ids = output.match(/10\.\d{4,9}\/[-a-z0-9._;():/]+/gi) ?? [];
  // Parentheses around a Markdown destination are not part of the DOI.
  return [
    ...new Set(
      ids
        .map((id) => {
          const clean = normalizeDoi(id.replace(/[.,;:]+$/, ""));
          return known.has(clean) ? clean : clean.replace(/\)$/, "");
        })
        .filter((id) => !known.has(id)),
    ),
  ];
}
// Numeric statements about an actual retrieval are testable independently
// from the prose. Unqualified counts of experiments or future targets do not
// constitute a retrieval claim.
export function unsupportedCount(text: string, total: number) {
  const claims = text.matchAll(
    /(?:共|本次|实际|已|合计|累计)?(?:检索到|共检出|筛选出|收录了?|取得了?|找到了?|检得|获得了?|纳入了?)\s*(\d{1,6})\s*篇/g,
  );
  return [...claims].some((m) => Number(m[1]) > total);
}

export function compactEvidence(context: ReturnType<typeof evidenceContext>,budget=64000) {
  const fits=(text:string)=>text.length<=64000 && estimate(text)<=budget;
  let text = JSON.stringify(context);
  if (fits(text)) return text;
  // Preserve the most relevant result and a bounded fraction of every
  // preceding step. Always tell the model when excerpts were omitted.
  for (const cap of [40, 20, 8, 2]) {
    const previous = context.previous.map((item) => ({
      ...item,
      result: item.result?.slice(0, 1800),
      sources: item.sources?.slice(0, cap).map((s) => ({ ...s, text: s.text.slice(0, 140) })),
      rows: item.rows?.slice(0, Math.min(cap, 10)).map((s) => ({ ...s, quote: s.quote.slice(0, 120) })),
    }));
    text = JSON.stringify({ ...context, partialContext: true, previous });
    if (fits(text)) return text;
  }
  throw new Gap("资料超出了可核对范围。请缩小单次任务的文献或样品范围。");
}
