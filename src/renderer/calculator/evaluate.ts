import {
  discontinuity,
  evaluator,
  expressionValue,
  isParameter,
  isSymbol,
  parseMath,
  scalar,
  type Expr,
  type Parsed,
} from "../../shared/calculator/expression";
import type { CalculationRequest, MathResult, MathTask, Solution } from "../../shared/calculator/protocol";
import {
  bindingsFor,
  colors,
  curve,
  defaultView,
  display,
  validView,
  type Calculation,
  type Curve,
  type Fact,
  type Formula,
  type Mark,
  type Viewport,
} from "./document";
import { modelParams, studyModel } from "./models";
import { linearFit, observedView, paired } from "./observations";
import { advancedRequest, interpolant, matrixFacts } from "./advanced";
import { fitCurves } from "./graph";
import { lineAnswer } from "./document";

export interface LineEvaluation {
  line: Formula;
  parsed?: Parsed;
  issue?: string;
  value?: number;
  expression?: Expr;
  variable?: string;
}
export interface Sheet {
  rows: LineEvaluation[];
  parameterNames: string[];
  curves: Curve[];
  marks: Mark[];
  facts: Fact[];
  notices: string[];
  view: Viewport;
  graph: boolean;
  model: ReturnType<typeof studyModel>;
  pairs?: ReturnType<typeof paired>;
  fit?: ReturnType<typeof linearFit>;
  request?: Pick<CalculationRequest, "task" | "angle" | "bindings">;
  solving: boolean;
  error?: string;
}
const missing = (e: unknown) => (e instanceof Error ? e.message : "无法计算此表达式。");
/** Changing the unknown should update both the chart and its export. Preserve
 * explicit units and data labels rather than renaming a measured axis. */
export function plottedAxes(doc: Calculation, sheet: Sheet) {
  if (doc.model || doc.observations || doc.ode || doc.matrix) return doc.axes;
  const task = sheet.request?.task;
  const independent = sheet.rows.filter((r) => !r.line.hidden && r.expression).map((r) => r.variable);
  const variables = task?.operation === "solve" ? task.variables : [];
  const x = variables[0] ?? (independent.length && independent.every((v) => v === "t") ? "t" : "x");
  const y = variables[1] ?? (variables.length ? "左式 − 右式" : "y");
  return { ...doc.axes, x: doc.axes.x === "x" ? x : doc.axes.x, y: doc.axes.y === "y" ? y : doc.axes.y };
}
const parseLine = (line: Formula): LineEvaluation => {
  if (!line.text.trim()) return { line };
  try {
    const text = line.text.trim().replace(/^(?:f|g|h)\s*\(\s*x\s*\)\s*=/i, "y=");
    return { line, parsed: parseMath(text) };
  } catch (e) {
    return { line, issue: missing(e) };
  }
};

function solveVariables(names: string[], count: number, doc: Calculation) {
  const explicit = ["x", "y", "z"].filter((n) => names.includes(n));
  for (const n of names)
    if (explicit.length < count && n !== "ans" && !explicit.includes(n) && !Object.hasOwn(doc.parameters, n))
      explicit.push(n);
  // A degenerate equation such as 0=0 has no syntactic occurrence of x.
  for (const n of ["x", "y", "z"]) if (explicit.length < count && !explicit.includes(n)) explicit.push(n);
  return explicit.slice(0, count);
}
function explicitGraph(p: Parsed) {
  return !!p.right && isSymbol(p.left, "y") && !contains(p.right, "y");
}
function contains(e: Expr, name: string): boolean {
  switch (e.t) {
    case "num":
      return false;
    case "sym":
      return e.v === name;
    case "un":
      return contains(e.a, name);
    case "bin":
      return contains(e.a, name) || contains(e.b, name);
  }
}
function autoSolve(row: LineEvaluation) {
  return !!row.parsed?.right && !explicitGraph(row.parsed);
}
function requestFor(rows: LineEvaluation[], vars: string[], doc: Calculation): MathTask {
  if (!rows.length || rows.length > 3) throw new Error("请输入一个方程，或每行一个、最多三个线性方程。");
  if (rows.some((r) => r.issue || !r.parsed)) throw new Error("请先修正方程中的输入。");
  const equations = rows.map((r) => ({ left: r.parsed!.left, right: r.parsed!.right }));
  if (doc.interval && rows.length !== 1) throw new Error("求根区间仅用于单个方程。");
  return { operation: "solve", variables: vars, equations, interval: doc.interval };
}

function addObservations(doc: Calculation, out: Sheet) {
  if (!doc.observations) return;
  const data = doc.observations;
  const pairs = paired(data),
    s = pairs.summary;
  out.pairs = pairs;
  out.facts.push({ name: data.origin === "sample" ? "模拟点" : "有效配对", value: s.count + " 对" });
  if (pairs.missing) {
    out.notices.push(
      "已跳过 " +
        pairs.missing +
        " 行缺失或非数值记录（行 " +
        pairs.missingRows.slice(0, 8).join("、") +
        (pairs.missing > 8 ? " 等" : "") +
        "）。",
    );
  }
  const fit = linearFit(doc, pairs);
  if (!doc.viewport) {
    const observed = observedView(pairs),
      model = out.model.view;
    out.view = model
      ? {
          x0: Math.min(model.x0, observed.x0),
          x1: Math.max(model.x1, observed.x1),
          y0: Math.min(model.y0, observed.y0),
          y1: Math.max(model.y1, observed.y1),
        }
      : observed;
  }
  if (!doc.fit) return;
  if (!fit) {
    out.notices.push(s.count < 2 ? "至少需要两对有效数据才能拟合。" : "X 列恒定或数值范围无效，无法拟合。");
    return;
  }
  out.fit = fit;
  out.curves.push(fit.line);
  out.facts.push({ name: fit.line.label, value: fit.label });
  if (!doc.manual)
    out.facts.push({ name: "R²", value: fit.rSquared === undefined ? "未定义" : display(fit.rSquared) });
  if (!fit.m) out.notices.push("斜率为零，不能从响应值反算浓度。");
  if (doc.response !== undefined && fit.m) {
    if (fit.concentration === undefined) {
      out.notices.push("反算结果超出数值范围。");
      return;
    }
    out.facts.push({
      name: fit.extrapolated ? "外推估计" : "反算 " + doc.axes.x,
      value: display(fit.concentration) + " " + doc.axes.xUnit,
    });
    if (fit.extrapolated) out.notices.push("反算值超出标定范围，属于外推估计。");
    if (!fit.line.hidden) {
      out.marks.push({
        x: fit.concentration,
        y: doc.response,
        label: "反算 " + display(fit.concentration),
        color: colors[1],
      });
      if (fit.extrapolated && !doc.viewport && !doc.formulas.some((f) => f.text.trim())) {
        out.view = observedView({
          ...pairs,
          xMin: Math.min(pairs.xMin, fit.concentration),
          xMax: Math.max(pairs.xMax, fit.concentration),
          yMin: Math.min(pairs.yMin, doc.response),
          yMax: Math.max(pairs.yMax, doc.response),
        });
      }
    }
  }
}

export function evaluateSheet(doc: Calculation): Sheet {
  const rows = doc.formulas.map(parseLine),
    model = studyModel(doc);
  // Constant arithmetic is a readout, even next to equations and plots.
  // An explicit y=3 still draws a horizontal line.
  const numeric = new Set<LineEvaluation>();
  for (const row of rows) {
    const p = row.parsed;
    if (row.line.hidden || !p || p.right || p.symbols.some((n) => n !== "ans")) continue;
    numeric.add(row);
    try {
      row.value = scalar(
        p.left,
        bindingsFor({ ...doc, ans: lineAnswer(doc, row.line) }, p.symbols),
        doc.angle,
      );
    } catch (e) {
      row.issue = missing(e);
    }
  }
  const active = rows.filter((r) => r.line.text.trim() && !r.line.hidden && !numeric.has(r));
  const solving =
    active.length > 0 && (doc.mode === "solve" || (doc.mode === "auto" && active.some(autoSolve)));
  const names = Array.from(new Set(active.flatMap((r) => r.parsed?.symbols ?? [])));
  const vars = solving ? solveVariables(names, active.length, doc) : [];
  const out: Sheet = {
    rows,
    parameterNames: [],
    curves: [...model.curves],
    marks: [...model.marks],
    facts: [...model.facts],
    model,
    solving,
    notices: [],
    graph: !!doc.model || !!doc.observations || solving,
    view: doc.viewport ?? doc.homeView ?? model.view ?? defaultView,
  };
  if (doc.ode || doc.matrix) {
    out.graph = !!doc.ode;
    try {
      Object.assign(out, advancedRequest(doc));
      if (doc.ode) {
        const { start, end, initial, rhs } = doc.ode;
        out.model.formula = "dy/dx = " + rhs;
        out.model.conditions = "y(" + display(start) + ") = " + display(initial);
        if (!doc.viewport) out.view = { x0: start, x1: end, y0: initial - 2, y1: initial + 2 };
        if (doc.observations) addObservations(doc, out);
      }
    } catch (e) {
      out.error = missing(e);
    }
    return out;
  }
  const modelKeys = doc.model ? modelParams[doc.model].map((p) => p.key) : [];
  const paramNames = new Set<string>();
  const addParams = (ids: string[], except: string[], line?: Formula) => {
    for (const name of ids) {
      if (except.includes(name) || name === "ans") continue;
      if (!isParameter(name)) throw new Error("请指定 " + name + " 的含义，或使用联立求解。");
      if (!modelKeys.includes(name)) paramNames.add(name);
    }
    if (paramNames.size > 16) throw new Error("同页滑块过多，请把表达式拆为多个文档。");
    return bindingsFor(
      line ? { ...doc, ans: lineAnswer(doc, line) } : doc,
      ids.filter((n) => !except.includes(n)),
    );
  };
  if (solving) {
    try {
      if (names.includes("y") && !vars.includes("y"))
        throw new Error("含多个未知数。请按行补全方程组，或写成 y = f(x) 绘图。");
      const usingAns = active.filter((r) => r.parsed?.symbols.includes("ans"));
      if (new Set(usingAns.map((r) => lineAnswer(doc, r.line))).size > 1)
        throw Error("方程中使用的 Ans 来自不同记录，请把 Ans 换成对应的数值。");
      const task = requestFor(active, vars, doc),
        bindings = addParams(names, vars, usingAns[0]?.line);
      out.request = { task, angle: doc.angle, bindings };
      if (vars.length === 1) {
        const row = active[0]!,
          expr = expressionValue(row.parsed!);
        const evaluate = evaluator(expr, bindings, doc.angle, vars[0]);
        out.curves.push({
          ...row.line,
          label: row.line.text,
          evaluate,
          gap: discontinuity(expr, bindings, doc.angle, vars[0]),
          role: "equation",
        });
        if (doc.interval && !doc.viewport) {
          const [lo, hi] = doc.interval;
          out.view = { ...out.view, x0: lo - (hi - lo) * 0.07, x1: hi + (hi - lo) * 0.07 };
          if (hi > lo && !doc.observations)
            out.view = fitCurves(out.view, out.curves, [], undefined, true) ?? out.view;
        }
      }
    } catch (e) {
      out.error = missing(e);
    }
  } else
    for (const row of rows) {
      const p = row.parsed;
      if (row.line.hidden || !p || numeric.has(row)) continue;
      try {
        if (p.right && !explicitGraph(p)) {
          if (isSymbol(p.left, "x") && !contains(p.right, "x") && !contains(p.right, "y")) {
            const vertical = scalar(p.right, addParams(p.symbols, ["x"], row.line), doc.angle);
            out.curves.push({
              ...row.line,
              vertical,
              label: row.line.text,
              evaluate: () => NaN,
              role: "formula",
            });
            continue;
          }
          throw new Error("绘图请输入 y = f(x)。求方程的根可切到求解。");
        }
        const e = p.right ?? p.left;
        const variable = contains(e, "x") ? "x" : contains(e, "t") ? "t" : "x";
        out.graph = true;
        if (contains(e, "y")) throw new Error("请把因变量 y 放在等号左侧。");
        const bindings = addParams(p.symbols, ["y", variable], row.line);
        const evaluate = evaluator(e, bindings, doc.angle, variable);
        row.expression = e;
        row.variable = variable;
        out.curves.push({
          ...row.line,
          label: row.line.text,
          evaluate,
          gap: discontinuity(e, bindings, doc.angle, variable),
          role: "formula",
        });
        if (doc.probe?.lineID === row.line.id) {
          if (variable !== "x") throw new Error("求导或积分请使用变量 x。");
          const task: MathTask =
            doc.probe.kind === "slope"
              ? { operation: "slope", expression: e, at: doc.probe.at }
              : { operation: "integral", expression: e, interval: doc.probe.interval };
          out.request = { task, angle: doc.angle, bindings };
        }
      } catch (e) {
        row.issue = missing(e);
      }
    }
  out.parameterNames = [...paramNames];
  if (solving) {
    const implicit = out.parameterNames.filter((key) => !Object.hasOwn(doc.parameters, key));
    if (implicit.length) out.notices.push(implicit.join("、") + " 尚未指定，当前按滑块初值 1 求解。");
  }
  out.graph = out.graph || out.curves.length > 0;
  try {
    addObservations(doc, out);
  } catch (e) {
    out.error = missing(e);
  }
  if (doc.probe?.kind === "integral" && !doc.viewport && !doc.homeView && !doc.model && !doc.observations) {
    const [a, b] = doc.probe.interval;
    const width = Math.abs(b - a);
    if (width > 0) {
      const x0 = Math.min(a, b) - width * 0.12,
        x1 = Math.max(a, b) + width * 0.12;
      const area = fitCurves({ ...out.view, x0, x1 }, out.curves, [], undefined, true);
      if (area) out.view = area;
    }
  }
  if (!validView(out.view)) out.view = defaultView;
  return out;
}

export function describeSolution(s: Solution): Fact[] {
  const facts: Fact[] = [];
  switch (s.classification) {
    case "unique":
      s.values?.forEach((v, i) => facts.push({ name: s.variables[i]! + " =", value: display(v, 12) }));
      break;
    case "all":
      facts.push({ name: "恒等式", value: "任意实数" });
      break;
    case "dependent":
      facts.push({ name: "线性方程组", value: "无穷多解" });
      break;
    case "none":
      facts.push({ name: "矛盾", value: "无解" });
      break;
    case "notFound":
      facts.push({ name: "区间查找", value: "未检出可核验的根" });
      break;
    default:
      for (const [i, z] of s.roots.entries()) {
        const idx =
          s.roots.length > 1 ? String(i + 1).replace(/[0-9]/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]!) : "";
        const name = s.variables[0]! + idx + (s.classification === "double" ? "（二重根）" : "");
        if (z.imag) {
          const sign = z.imag > 0 ? (z.real ? " + " : "") : z.real ? " − " : "−";
          facts.push({
            name: name + " =",
            value:
              (z.real ? display(z.real) : "") +
              sign +
              (Math.abs(z.imag) === 1 ? "" : display(Math.abs(z.imag))) +
              "i",
          });
        } else {
          const approx = s.classification === "approximate" || Number(z.real.toPrecision(12)) !== z.real;
          facts.push({ name: name + (approx ? " ≈" : " ="), value: display(z.real, 12) });
        }
      }
  }
  return facts;
}
export function solutionView(s: Solution): Viewport | undefined {
  const xs = s.roots.filter((z) => !z.imag).map((z) => z.real);
  const px = s.values?.[0],
    py = s.values?.[1];
  if (s.values?.length === 2 && px !== undefined && py !== undefined) {
    const dx = Math.max(5, Math.abs(px) * 1.5),
      dy = Math.max(4, Math.abs(py) * 1.5);
    return { x0: -dx, x1: dx, y0: -dy, y1: dy };
  }
  if (!s.polynomial || !xs.length) return;
  const [a, b, c] = s.polynomial;
  if (a) {
    // Frame the actual turning point and both roots, including a pair far from zero.
    const mid = -b / (2 * a);
    const half = xs.length === 2 ? Math.abs(xs[1]! - xs[0]!) / 2 : 0;
    // Leave a clear corner for the ordinate label, even with both panels open.
    const dx = half > 0 ? half * 2.9 : Math.max(1, Math.min(5, Math.abs(mid) * 0.4));
    const peak = Math.abs(a) * (half || dx) ** 2;
    const near = half ? peak * 1.55 : peak * 0.24,
      far = half ? peak * 3.65 : peak * 1.12;
    return { x0: mid - dx, x1: mid + dx, y0: a > 0 ? -near : -far, y1: a > 0 ? far : near };
  }
  const at = xs[0]!,
    margin = Math.max(2, Math.abs(at) * 0.5),
    dy = Math.max(1, Math.abs(b * margin));
  return { x0: at - margin, x1: at + margin, y0: -dy, y1: dy };
}

/** Draw exact solver outputs only if the caller matched the live revision. */
export function withResult(doc: Calculation, sheet: Sheet, result?: MathResult): Sheet {
  if (!result || result.kind !== sheet.request?.task.operation) return sheet;
  const curves = [...sheet.curves],
    marks = [...sheet.marks],
    facts = [...sheet.facts],
    notices = [...sheet.notices];
  let view = sheet.view;
  if (result.kind === "matrix") {
    facts.push(...matrixFacts(result));
    if (result.note) notices.push(result.note);
  } else if (result.kind === "ode") {
    const points = result.points,
      first = points[0]!,
      last = points.at(-1)!;
    const line = curve(doc, "ode", "数值解 · DOP853", interpolant(points), 0, "numerical");
    curves.push(line);
    marks.push({ x: last[0], y: last[1], label: "终点", color: line.color });
    if (!doc.viewport) {
      let lo = Math.min(sheet.pairs?.yMin ?? first[1], first[1]),
        hi = Math.max(sheet.pairs?.yMax ?? first[1], first[1]);
      for (const [, y] of points) {
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
      const x0 = Math.min(sheet.pairs?.xMin ?? first[0], first[0]),
        x1 = Math.max(sheet.pairs?.xMax ?? last[0], last[0]);
      const margin = 0.1 * (hi - lo || Math.abs(lo) || 1);
      view = { x0: x0 - 0.04 * (x1 - x0), x1: x1 + 0.04 * (x1 - x0), y0: lo - margin, y1: hi + margin };
    }
    facts.unshift(
      { name: "y(" + display(last[0]) + ") ≈", value: display(last[1], 11) },
      { name: "两种方法最大差", value: display(result.error, 4) },
    );
    if (result.note) notices.push(result.note);
  } else if (result.kind === "solve") {
    facts.unshift(...describeSolution(result));
    if (result.note) notices.push(result.note);
    if (result.classification === "complex") notices.push("无实根。图中仅显示实坐标。");
    if (result.lines && result.variables.length === 2)
      result.lines.forEach(([a, b, rhs], i) => {
        const line = sheet.rows.filter(
          (r) => r.line.text.trim() && !r.line.hidden && r.value === undefined && !r.issue,
        )[i]?.line;
        if (!line || (!a && !b)) return;
        curves.push({
          ...line,
          label: line.text,
          role: "equation",
          vertical: b ? undefined : rhs! / a!,
          evaluate: (x) => (b ? (rhs! - a! * x) / b : NaN),
        });
      });
    result.roots.forEach((z) => {
      if (!z.imag) marks.push({ x: z.real, y: 0, color: colors[2], label: "零点 " + display(z.real) });
    });
    if (result.values?.length === 2)
      marks.push({ x: result.values[0]!, y: result.values[1]!, color: colors[2], label: "交点" });
    if (!doc.viewport && !doc.interval && !doc.observations) view = solutionView(result) ?? view;
  } else if (result.kind === "slope" && doc.probe?.kind === "slope") {
    const at = doc.probe.at;
    const tangent = curve(
      doc,
      "tangent",
      "切线",
      (x) => result.value + (x - at) * result.slope,
      1,
      "tangent",
    );
    curves.push(tangent);
    if (!tangent.hidden) marks.push({ x: at, y: result.value, label: "切点", color: colors[0] });
    if (
      !doc.viewport &&
      !doc.homeView &&
      !doc.observations &&
      !doc.model &&
      (at <= view.x0 || at >= view.x1 || result.value <= view.y0 || result.value >= view.y1)
    ) {
      const span = Math.max(1, Math.abs(at) * 0.3);
      view = fitCurves({ ...view, x0: at - span, x1: at + span }, curves, marks) ?? view;
    }
    facts.unshift(
      { name: "f(a)", value: display(result.value, 10) },
      { name: "切线斜率", value: display(result.slope, 10) },
    );
  } else if (result.kind === "integral") {
    facts.unshift(
      { name: "定积分", value: "≈ " + display(result.value, 10) },
      { name: "估计误差", value: display(result.error, 3) },
    );
  }
  return { ...sheet, facts, curves, marks, notices, view: validView(view) ? view : sheet.view };
}
