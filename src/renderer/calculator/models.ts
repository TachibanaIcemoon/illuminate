import { formatNumber } from "../../shared/calculator/expression";
import {
  asParameter,
  blank,
  curve,
  display,
  patchParameter,
  stamp,
  type AxisLabels,
  type Calculation,
  type Curve,
  type Fact,
  type Mark,
  type Model,
  type Observations,
  type Parameter,
  type Viewport,
} from "./document";

export const modelNames: Record<Model, string> = {
  heat: "一维热传导",
  wave: "弦振动",
  growth: "指数增长与衰减",
  kinetics: "一级反应",
  calibration: "标准曲线",
  damped: "阻尼振动",
  laplace: "矩形区域拉普拉斯方程",
};
export const modelEquations: Record<Model, string> = {
  heat: "∂u/∂t = α ∂²u/∂x²",
  wave: "∂²u/∂t² = c² ∂²u/∂x²",
  growth: "y′ = r y",
  kinetics: "C(t) = C₀ exp(−kt)",
  calibration: "A = m c + b",
  damped: "u″ + 2ζω₀ u′ + ω₀² u = 0",
  laplace: "∂²u/∂x² + ∂²u/∂y² = 0",
};
type Constraint = "positive" | "natural" | "nonnegative" | "real";
export interface ModelParam {
  key: string;
  label: string;
  unit: string;
  defaultValue: Parameter;
  rule: Constraint;
}
const p = (
  key: string,
  label: string,
  unit: string,
  value: number,
  min: number,
  max: number,
  step: number,
  rule: Constraint = "real",
): ModelParam => ({ key, label, unit, defaultValue: asParameter(value, min, max, step), rule });
const t = p("t", "时间 t", "s", 1, 0, 5, 0.01, "nonnegative");
const length = p("l", "长度 L", "m", 1, 0.1, 10, 0.1, "positive");
const mode = p("n", "模态 n", "", 1, 1, 12, 1, "natural");
export const modelParams: Record<Model, ModelParam[]> = {
  heat: [
    t,
    p("d", "热扩散率 α", "m²/s", 0.1, 0.001, 0.5, 0.001, "positive"),
    length,
    p("a", "初始振幅 A", "K", 1, -5, 5, 0.1),
    mode,
  ],
  wave: [
    t,
    p("c", "波速 c", "m/s", 1, 0.1, 5, 0.1, "positive"),
    length,
    p("a", "初始振幅 A", "m", 1, -5, 5, 0.1),
    mode,
  ],
  damped: [
    t,
    p("z", "阻尼比 ζ", "", 0.15, 0, 2, 0.01, "nonnegative"),
    p("w", "固有角频率 ω₀", "rad/s", 3, 0.1, 10, 0.1, "positive"),
    p("a", "初始位移 u₀", "m", 1, -5, 5, 0.1),
    p("v", "初始速度 v₀", "m/s", 0, -5, 5, 0.1),
  ],
  laplace: [
    p("p", "截面高度 y/H", "", 0.5, 0, 1, 0.01, "nonnegative"),
    length,
    p("h", "高度 H", "m", 1, 0.1, 10, 0.1, "positive"),
    p("a", "上边界振幅 A", "V", 1, -5, 5, 0.1),
    mode,
  ],
  growth: [p("r", "增长率 r", "s⁻¹", -2, -5, 2, 0.05), p("a", "初始值 y₀", "", 3, -10, 10, 0.1), t],
  kinetics: [
    p("k1", "速率常数 k₁", "min⁻¹", 0.1, 0, 1, 0.01, "nonnegative"),
    p("k2", "速率常数 k₂", "min⁻¹", 0.2, 0, 1, 0.01, "nonnegative"),
    p("a", "初始浓度 C₀", "mmol/L", 1, 0, 10, 0.1, "nonnegative"),
  ],
  calibration: [],
};
export const modelAxes: Record<Model, AxisLabels> = {
  heat: { x: "位置", xUnit: "m", y: "温差", yUnit: "K" },
  wave: { x: "位置", xUnit: "m", y: "位移", yUnit: "m" },
  growth: { x: "时间", xUnit: "s", y: "y", yUnit: "" },
  kinetics: { x: "时间", xUnit: "min", y: "浓度", yUnit: "mmol/L" },
  calibration: { x: "浓度", xUnit: "mmol/L", y: "吸光度", yUnit: "" },
  damped: { x: "时间", xUnit: "s", y: "位移", yUnit: "m" },
  laplace: { x: "位置", xUnit: "m", y: "电势", yUnit: "V" },
};
export function checkModelParameter(def: ModelParam, parameter: Parameter) {
  const { value, min, max, step } = parameter;
  asParameter(value, min, max, step);
  if (
    def.rule === "natural" &&
    (!Number.isInteger(value) ||
      !Number.isInteger(step) ||
      !Number.isInteger(min) ||
      !Number.isInteger(max) ||
      min < 1 ||
      max > 200)
  )
    throw new Error("模态 n 的值、范围和步长须为正整数，最高支持 200 阶。");
  if (def.rule === "positive" && min <= 0) throw new Error(def.label + " 必须大于零。");
  if (def.key === "p" && max > 1) throw new Error("截面相对高度 y/H 须在 0 到 1 之间。");
  if (def.rule === "nonnegative" && min < 0) throw new Error(def.label + " 不得为负。");
}
export function updateParameter(doc: Calculation, key: string, value: number, config?: Parameter) {
  const def = doc.model ? modelParams[doc.model].find((entry) => entry.key === key) : undefined;
  const old = doc.parameters[key] ?? def?.defaultValue ?? asParameter();
  const next = config ?? { ...old, value, min: Math.min(old.min, value), max: Math.max(old.max, value) };
  if (def) checkModelParameter(def, next);
  const changed = patchParameter(doc, key, next);
  // Reject out-of-range values before a render or an autosave can replace a usable page.
  if (def) studyModel(changed);
  return changed;
}

export function sampleData(model: "calibration" | "kinetics"): Observations {
  const axes = modelAxes[model];
  const rows =
    model === "calibration"
      ? [
          [0, 0.02],
          [1, 0.22],
          [2, 0.42],
          [3, 0.62],
        ]
      : [
          [0, 1],
          [1.5, 0.825],
          [3, 0.708],
          [5, 0.524],
          [7, 0.419],
          [9, 0.354],
          [11, 0.246],
          [14, 0.177],
          [16, 0.133],
          [19, 0.092],
        ];
  return {
    origin: "sample",
    table: {
      id: "demo-" + model,
      format: "demo",
      title: modelNames[model] + " · 模拟样本",
      columns: [axes.x, axes.y],
      rows,
      notes: [],
    },
    rows: rows.map((_, i) => i + 1),
    axes,
  };
}
/** Changing the PDE preserves length, mode, amplitude and time; the physical units follow the model. */
export function startModel(current: Calculation, model: Model, examples = true): Calculation {
  const doc = blank(current.projectID, current.history, current.angle);
  const parameters: Record<string, Parameter> = {};
  const shared =
    (model === "heat" || model === "wave") && (current.model === "heat" || current.model === "wave");
  for (const def of modelParams[model]) {
    parameters[def.key] =
      shared && Object.hasOwn(current.parameters, def.key) ? current.parameters[def.key]! : def.defaultValue;
  }
  const observations =
    examples && (model === "calibration" || model === "kinetics") ? sampleData(model) : undefined;
  return stamp({
    ...doc,
    title: modelNames[model],
    model,
    formulas: [],
    parameters,
    axes: modelAxes[model],
    observations,
    ...(model === "calibration" ? { fit: true, response: examples ? 0.32 : undefined } : {}),
  });
}
export interface ModelOutput {
  curves: Curve[];
  marks: Mark[];
  facts: Fact[];
  view?: Viewport;
  conditions: string;
  formula: string;
}
export function modelValues(doc: Calculation) {
  const params: Record<string, number> = {};
  if (doc.model)
    for (const def of modelParams[doc.model]) {
      const parameter = doc.parameters[def.key] ?? def.defaultValue;
      checkModelParameter(def, parameter);
      params[def.key] = parameter.value;
    }
  return params;
}

function finite(...vs: number[]) {
  if (vs.some((v) => !Number.isFinite(v))) throw new Error("参数超出数值范围，请减小数值或时间。");
}
/** Analytic displacement with common initial data. The slow overdamped root
 * uses its reciprocal form; expm1 prevents cancellation at critical damping. */
export function displacement(a: number, v: number, w: number, z: number, time: number) {
  if (time < 0) return NaN;
  if (time === 0) return a;
  if (z < 1) {
    const wd = w * Math.sqrt((1 - z) * (1 + z)),
      phase = wd * time;
    const s = Math.abs(phase) < 1e-7 ? time : Math.sin(phase) / wd;
    return Math.exp(-z * w * time) * (a * Math.cos(phase) + (v + z * w * a) * s);
  }
  if (z === 1) return Math.exp(-w * time) * (a + (v + w * a) * time);
  const q = Math.sqrt((z - 1) * (z + 1)),
    r = -w / (z + q),
    gap = 2 * w * q;
  return Math.exp(r * time) * (a + ((v - r * a) * -Math.expm1(-gap * time)) / gap);
}
/** sinh(q*y)/sinh(q*H), expressed without large positive exponentials. */
export function potentialRatio(qH: number, fraction: number) {
  if (fraction === 0 || fraction === 1 || qH < 1e-8) return fraction;
  return (Math.exp(qH * (fraction - 1)) * Math.expm1(-2 * qH * fraction)) / Math.expm1(-2 * qH);
}
export function studyModel(doc: Calculation): ModelOutput {
  const kind = doc.model;
  const out: ModelOutput = { curves: [], marks: [], facts: [], conditions: "", formula: "" };
  if (!kind) return out;
  const { a, t, d, c, l, n, k1, k2, r, w, z, v, h: height, p: fraction } = modelValues(doc);
  if (kind === "heat" || kind === "wave") {
    const heat = kind === "heat",
      q = (n * Math.PI) / l;
    const initial = (x: number) => (x < 0 || x > l ? NaN : x === 0 || x === l ? 0 : a * Math.sin(q * x));
    const factor = heat ? Math.exp(-d * q * q * t) : Math.cos(c * q * t);
    const current = (x: number) => factor * initial(x);
    finite(q, factor, current(l / 2), a * 1.2);
    out.formula = "u(x,t) = A sin(qx) " + (heat ? "exp(−αq²t)" : "cos(cqt)");
    out.conditions = "q = nπ/L，0 ≤ x ≤ L。两端为零，初值 A sin(qx)" + (heat ? "。" : "，初速度为零。");
    out.curves.push(
      curve(doc, "active", "t = " + display(t) + " s", current),
      curve(doc, "initial", "初始分布", initial, 1, "reference"),
    );
    const h = Math.abs(a) * 1.16 || 1;
    out.view = { x0: -l * 0.035, x1: l * 1.035, y0: heat && n === 1 && a >= 0 ? -h * 0.08 : -h, y1: h };
    out.facts.push({ name: "中点", value: display(n % 2 === 0 ? 0 : current(l / 2)) + (heat ? " K" : " m") });
    if (!heat) out.facts.push({ name: "周期", value: display((2 * l) / (c * n)) + " s" });
    else out.facts.push({ name: "振幅比例", value: display(factor) });
  } else if (kind === "damped") {
    const actual = (x: number) => displacement(a, v, w, z, x);
    const free = (x: number) => displacement(a, v, w, 0, x);
    const label = z === 0 ? "无阻尼" : z === 1 ? "临界阻尼" : z > 1 ? "过阻尼" : "欠阻尼";
    const end = Math.max((4 * Math.PI) / w, t * 1.1),
      h = (Math.hypot(a, v / w) || 1) * 1.14;
    finite(end, h, actual(t), actual(end), free(end));
    out.formula = "u(0) = " + display(a) + " m，u′(0) = " + display(v) + " m/s";
    out.conditions = "自由振动，无外力。虚线为相同初值的无阻尼对照。";
    out.curves.push(
      curve(doc, "damped", label, actual),
      curve(doc, "free", "无阻尼对照", free, 1, "reference"),
    );
    out.view = { x0: -0.025 * end, x1: end, y0: -h, y1: h };
    out.facts.push({ name: label + " · u(t)", value: display(actual(t)) + " m" });
    if (z < 1)
      out.facts.push({ name: "周期", value: display((2 * Math.PI) / (w * Math.sqrt(1 - z * z))) + " s" });
    if (!out.curves[0]!.hidden)
      out.marks.push({ x: t, y: actual(t), label: "当前位移", color: out.curves[0]!.color });
  } else if (kind === "laplace") {
    const q = (n * Math.PI) / l,
      ratio = potentialRatio(q * height, fraction);
    const boundary = (x: number) => (x < 0 || x > l ? NaN : x === 0 || x === l ? 0 : a * Math.sin(q * x));
    const section = (x: number) => boundary(x) * ratio;
    finite(q, q * height, ratio, section(l / 2));
    const h = (Math.abs(a) || 1) * 1.12;
    out.view = { x0: -l * 0.035, x1: l * 1.035, y0: n === 1 && a >= 0 ? -h * 0.08 : -h, y1: h };
    out.formula = "u = A sin(qx) sinh(qy) / sinh(qH)";
    out.conditions = "q = nπ/L。矩形顶边为 A sin(qx)，左、右、下边界均为零。";
    out.curves.push(
      curve(doc, "slice", "y = " + display(height * fraction) + " m", section),
      curve(doc, "top", "上边界", boundary, 1, "reference"),
    );
    out.facts.push(
      { name: "截面高度", value: display(height * fraction) + " m" },
      { name: "截面中点电势", value: display(n % 2 === 0 ? 0 : section(l / 2)) + " V" },
    );
  } else if (kind === "growth") {
    const fn = (x: number) => (x < 0 ? NaN : a === 0 ? 0 : a * Math.exp(r * x));
    const end = Math.max(t * 1.1, r > 0 ? Math.min(3, 3 / r) : 3);
    finite(fn(t), fn(end));
    out.formula = "y(t) = y₀ exp(rt)";
    out.conditions = "y(0) = " + display(a) + "，t ≥ 0。";
    out.curves.push(curve(doc, "growth", r === 0 || a === 0 ? "恒定" : r > 0 ? "指数增长" : "指数衰减", fn));
    const h = Math.max(Math.abs(fn(end)), Math.abs(a)) || 1;
    out.view = {
      x0: -0.04 * end,
      x1: end,
      y0: a >= 0 ? -h * 0.1 : -h * 1.12,
      y1: a >= 0 ? h * 1.12 : h * 0.1,
    };
    out.facts.push({ name: "y(" + display(t) + " s)", value: display(fn(t)) });
    if (!out.curves[0]?.hidden)
      out.marks.push({ x: t, y: fn(t), color: out.curves[0]!.color, label: "当前值" });
  } else if (kind === "kinetics") {
    out.conditions = "t ≥ 0，C₀ 以 mmol/L 计，k 以 min⁻¹ 计。";
    out.formula = "C(t) = C₀ exp(−kt)";
    [k1, k2].forEach((k, i) => {
      const label = i ? "C₂" : "C₁",
        id = i ? "k2" : "k1";
      const line = curve(
        doc,
        id,
        label + " · k = " + display(k),
        (x) => (x < 0 ? NaN : a * Math.exp(-k * x)),
        i,
      );
      out.curves.push(line);
      if (line.hidden) return;
      const half = Math.LN2 / k;
      if (a > 0 && Number.isFinite(half))
        out.marks.push({
          x: half,
          y: a / 2,
          label: label + " 半衰期 " + formatNumber(half, 5),
          color: line.color,
        });
      out.facts.push({
        name: label + " 半衰期",
        value: !a
          ? "初始浓度为零"
          : !k
            ? "无有限半衰期"
            : Number.isFinite(half)
              ? display(half, 6) + " min"
              : "超出范围",
      });
    });
    out.view = { x0: -0.6, x1: 20, y0: -0.08 * (a || 1), y1: 1.12 * (a || 1) };
  } else {
    out.formula = modelEquations.calibration;
    out.conditions = "用标液浓度 c 和吸光度 A 做线性拟合。";
  }
  return out;
}
