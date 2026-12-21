import { formatNumber, isParameter, type Angle, type Bindings } from "../../shared/calculator/expression";
import type { Bounds, MatrixMethod, OdeConfig } from "../../shared/calculator/protocol";
import { makeID, type NumericTable } from "../scientific/types";

export const calculatorNamespace = "calculator";
export const colors = ["#1469ed", "#008777", "#b35b18", "#8257cb", "#cc4378", "#236a91"] as const;
export const maxRows = 12;
export type Mode = "auto" | "plot" | "solve";
export interface AxisLabels {
  x: string;
  y: string;
  xUnit: string;
  yUnit: string;
}
export const cartesian: AxisLabels = { x: "x", y: "y", xUnit: "", yUnit: "" };
export const axisTitle = (label: string, unit: string) => (unit ? label + " (" + unit + ")" : label);
export interface Viewport {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
export interface Parameter {
  value: number;
  min: number;
  max: number;
  step: number;
}
export interface Style {
  color: string;
  dashed: boolean;
  hidden: boolean;
}
export interface Formula extends Style {
  id: string;
  text: string;
  /** The last committed result when this expression was entered. */
  ans?: number | null;
}
export interface Memory {
  expression: string;
  value: number;
  angle: Angle;
  ans?: number;
  timestamp: number;
}
export type OriginLink =
  | {
      type: "paper";
      paperID: string;
      page: number;
      rowID: string;
      comparison: string;
      pageCount?: number;
      doi?: string;
      edited: boolean;
      fingerprint?: string;
    }
  | { type: "hplc"; batchID: string; revision: number; resultID: string; sample: string };
export type OriginAction = (link: OriginLink, signal: AbortSignal, mode: "check" | "open") => Promise<void>;
export interface Observations {
  table: NumericTable;
  rows: number[];
  axes: AxisLabels;
  source?: {
    id: string;
    title: string;
    updatedAt: string;
    tableID: string;
    x: number;
    y: number;
    lower?: number;
    upper?: number;
  };
  origin: "data" | "pasted" | "sample" | "paper" | "hplc";
  links?: OriginLink[];
}
export type Model = "heat" | "wave" | "growth" | "kinetics" | "calibration" | "damped" | "laplace";
export type Probe =
  | { kind: "slope"; lineID: string; at: number }
  | { kind: "integral"; lineID: string; interval: Bounds };
export interface Calculation {
  schema: 1;
  id: string;
  projectID: string;
  title: string;
  renamed?: boolean;
  revision: string;
  updatedAt: number;
  angle: Angle;
  mode: Mode;
  formulas: Formula[];
  parameters: Record<string, Parameter>;
  history: Memory[];
  /** Captured meaning of Ans for the current expression, including after Enter. */
  ans?: number;
  model?: Model;
  ode?: OdeConfig & { rhs: string };
  matrix?: { method: MatrixMethod; left: string; right: string };
  styles: Record<string, Style>;
  /** A template's original range is independent of user zoom and pan. */
  homeView?: Viewport;
  viewport?: Viewport;
  axes: AxisLabels;
  interval?: Bounds;
  probe?: Probe;
  observations?: Observations;
  fit?: boolean;
  /** When present the line is explicitly labelled as manual, never as an OLS fit. */
  manual?: { slope: number; intercept: number };
  response?: number;
  residuals?: boolean;
}
export const defaultView: Viewport = { x0: -6, x1: 6, y0: -4, y1: 4 };
export const makeStyle = (index = 0): Style => ({
  color: colors[index % colors.length]!,
  dashed: index % 2 === 1,
  hidden: false,
});
export const makeFormula = (text = "", index = 0): Formula => ({ id: makeID(), text, ...makeStyle(index) });
export function blank(projectID: string, history: Memory[] = [], angle: Angle = "rad"): Calculation {
  return {
    schema: 1,
    id: makeID(),
    projectID,
    title: "新计算",
    revision: makeID(),
    updatedAt: Date.now(),
    formulas: [makeFormula()],
    angle,
    mode: "auto",
    parameters: {},
    history,
    ans: history[0]?.value,
    styles: {},
    axes: { ...cartesian },
  };
}
export function renamed(doc: Calculation, title: string): Calculation {
  return { ...doc, renamed: true, title: title.trim().slice(0, 100) || doc.title };
}
export function stamp(doc: Calculation): Calculation {
  const first = doc.formulas.find((f) => f.text.trim())?.text.trim();
  const title =
    doc.renamed || doc.model || doc.matrix || doc.ode
      ? doc.title
      : (first || doc.observations?.table.title || "新计算").slice(0, 100);
  return { ...doc, revision: makeID(), title, updatedAt: Date.now() };
}
export function copySheet(doc: Calculation, title = doc.title + " · 副本"): Calculation {
  return stamp({ ...renamed(doc, title), id: makeID() });
}
export function meaningful(doc: Calculation) {
  return Boolean(
    doc.model ||
      doc.matrix ||
      doc.ode ||
      doc.observations ||
      doc.renamed ||
      doc.formulas.some((f) => f.text.trim()),
  );
}
export function asParameter(
  value = 1,
  min = Math.min(-5, value),
  max = Math.max(5, value),
  step = 0.1,
): Parameter {
  const p = { value, min, max, step };
  if (
    ![min, max, value, step].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e100) ||
    min >= max ||
    value < min ||
    value > max ||
    step <= 0 ||
    step > max - min
  )
    throw new Error("参数需要有限数值、递增的范围和正步长，当前值须落在范围内。");
  return p;
}
export function patchParameter(doc: Calculation, key: string, p: Parameter): Calculation {
  if (!isParameter(key)) throw new Error("参数名请使用单个字母，可加 1–3 位数字。");
  return { ...doc, parameters: { ...doc.parameters, [key]: asParameter(p.value, p.min, p.max, p.step) } };
}
export function setParameter(doc: Calculation, key: string, value: number): Calculation {
  const p = doc.parameters[key] ?? asParameter();
  return patchParameter(doc, key, { ...p, value, min: Math.min(p.min, value), max: Math.max(p.max, value) });
}
export function bindingsFor(doc: Calculation, names: readonly string[]): Bindings {
  const result: Record<string, number> = {};
  for (const key of names) {
    if (key === "ans") {
      if (doc.ans === undefined) throw new Error("本页的 Ans 为空。请先计算一个数值。");
      result.ans = doc.ans;
    } else if (isParameter(key)) result[key] = doc.parameters[key]?.value ?? 1;
  }
  return result;
}
export function editText(doc: Calculation, lineID: string, text: string): Calculation {
  return {
    ...doc,
    formulas: doc.formulas.map((line) =>
      line.id === lineID ? { ...line, text, ans: doc.history[0]?.value ?? null } : line,
    ),
  };
}
export function lineAnswer(doc: Calculation, line: Formula) {
  return line.ans === undefined ? doc.ans : (line.ans ?? undefined);
}
/** Preserve line order on clipboard paste without swallowing TSV data or truncating long input. */
export function pasteLines(doc: Calculation, lineID: string, source: string) {
  const rows = source
    .split(/\r\n?|\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!rows.length) return doc;
  if (rows.some((s) => s.includes("\t"))) throw Error("含有多列的数据请点「数据」粘贴，保留列名与单位。");
  if (rows.some((s) => s.length > 384) || doc.formulas.length - 1 + rows.length > maxRows)
    throw Error("每页最多 12 行，每行最多 384 个字符，请分开粘贴。");
  const index = doc.formulas.findIndex((f) => f.id === lineID);
  if (index < 0) throw Error("找不到要粘贴的行。");
  const formulas = [...doc.formulas];
  const ans = doc.history[0]?.value ?? null;
  formulas.splice(
    index,
    1,
    { ...doc.formulas[index]!, text: rows[0]!, ans },
    ...rows.slice(1).map((s, i) => ({ ...makeFormula(s, index + i + 1), ans })),
  );
  return { ...doc, formulas, probe: doc.probe?.lineID === lineID ? undefined : doc.probe };
}
export function addFormula(doc: Calculation, text = ""): Calculation {
  if (doc.formulas.length >= maxRows) throw new Error("同页最多 12 条表达式，请另存一页。");
  const empty = doc.formulas.find((f) => !f.text.trim());
  if (empty) return editText(doc, empty.id, text);
  return {
    ...doc,
    formulas: [
      ...doc.formulas,
      { ...makeFormula(text, doc.formulas.length), ans: doc.history[0]?.value ?? null },
    ],
  };
}
export function deleteFormula(doc: Calculation, lineID: string): Calculation {
  const next = doc.formulas.filter((f) => f.id !== lineID);
  return {
    ...doc,
    formulas: next.length || doc.model || doc.observations ? next : [makeFormula()],
    probe: doc.probe?.lineID === lineID ? undefined : doc.probe,
  };
}
export function remember(doc: Calculation, expression: string, value: number, line?: Formula): Calculation {
  line ??= doc.formulas.find((row) => row.text === expression);
  const entry = {
    expression,
    angle: doc.angle,
    value,
    ans: line ? lineAnswer(doc, line) : doc.ans,
    timestamp: Date.now(),
  };
  return { ...doc, history: [entry, ...doc.history].slice(0, 60) };
}
export function recallInto(doc: Calculation, id: string, entry: Memory): Calculation {
  return {
    ...doc,
    angle: entry.angle,
    formulas: doc.formulas.map((line) =>
      line.id === id ? { ...line, text: entry.expression, ans: entry.ans ?? null, hidden: false } : line,
    ),
  };
}
export function recall(doc: Calculation, entry: Memory): Calculation {
  return {
    ...doc,
    mode: "auto",
    angle: entry.angle,
    ans: entry.ans,
    formulas: [makeFormula(entry.expression)],
    interval: undefined,
    probe: undefined,
  };
}
export const display = (v: number | undefined, n = 8) => (v === undefined ? "—" : formatNumber(v, n));
export function validView(v: Viewport) {
  return (
    Object.values(v).every((c) => Number.isFinite(c) && Math.abs(c) <= 1e100) && v.x0 < v.x1 && v.y0 < v.y1
  );
}
export interface Curve extends Style {
  id: string;
  label: string;
  evaluate: (x: number) => number;
  vertical?: number;
  gap?: (a: number, b: number) => boolean;
  role?: "model" | "reference" | "fit" | "formula" | "tangent" | "equation" | "numerical";
}
export interface Mark {
  x: number;
  y: number;
  label: string;
  color: string;
}
export interface Fact {
  name: string;
  value: string;
}
export function styled(doc: Calculation, id: string, style: Partial<Style>, index: number): Calculation {
  if (doc.formulas.some((f) => f.id === id))
    return { ...doc, formulas: doc.formulas.map((f) => (f.id === id ? { ...f, ...style } : f)) };
  return { ...doc, styles: { ...doc.styles, [id]: { ...(doc.styles[id] ?? makeStyle(index)), ...style } } };
}
export function curve(
  doc: Calculation,
  id: string,
  label: string,
  evaluate: Curve["evaluate"],
  index = 0,
  role: Curve["role"] = "model",
): Curve {
  return { id, label, evaluate, role, ...(doc.styles[id] ?? makeStyle(index)) };
}
