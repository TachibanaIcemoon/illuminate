import {
  allowedNumber,
  functions,
  maxDepth,
  maxNodes,
  validName,
  type Angle,
  type Bindings,
  type Expr,
} from "./expression.js";

export interface MathScope {
  projectID: string;
  documentID: string;
  revision: string;
  jobID: string;
}
export interface Equation {
  left: Expr;
  right?: Expr;
}
export type Bounds = [number, number];
export interface OdeConfig {
  start: number;
  end: number;
  initial: number;
  step: number;
  tolerance: number;
}
export const matrixMethods = ["multiply", "det", "inverse", "rank", "eigen", "linear"] as const;
export type MatrixMethod = (typeof matrixMethods)[number];
export type Matrix = number[][];
export interface MatrixSpec {
  method: MatrixMethod;
  a: Matrix;
  b?: Matrix;
}
export type MathTask =
  | { operation: "cell"; source: string }
  | { operation: "solve"; equations: Equation[]; variables: string[]; interval?: Bounds }
  | { operation: "slope"; expression: Expr; at: number }
  | { operation: "integral"; expression: Expr; interval: Bounds }
  | ({ operation: "ode"; expression: Expr } & OdeConfig)
  | ({ operation: "matrix" } & MatrixSpec);
export interface CalculationRequest extends MathScope {
  task: MathTask;
  angle: Angle;
  bindings: Bindings;
}

export interface Zero {
  real: number;
  imag?: number;
  residual: number;
  scaledResidual?: number;
}
export type SolutionType =
  | "linear"
  | "two"
  | "double"
  | "complex"
  | "none"
  | "all"
  | "unique"
  | "dependent"
  | "approximate"
  | "notFound";
export interface Solution {
  kind: "solve";
  classification: SolutionType;
  variables: string[];
  roots: Zero[];
  values?: number[];
  residual?: number;
  polynomial?: [number, number, number]; // ax² + bx + c
  lines?: number[][]; // coefficients with the RHS in the last column
  discriminant?: number;
  discriminantText?: string;
  note?: string;
}
export interface Tangent {
  kind: "slope";
  value: number;
  slope: number;
  derivative: string;
}
export interface Integral {
  kind: "integral";
  value: number;
  error: number;
}
export interface OdeResult {
  kind: "ode";
  points: Bounds[];
  error: number;
  evaluations: number;
  note?: string;
}
export interface MatrixResult {
  kind: "matrix";
  method: MatrixMethod;
  rank: number;
  values?: Matrix;
  eigenvalues?: Bounds[];
  determinant?: number;
  residual?: number;
  condition?: number;
  note?: string;
}
export interface NumericCell {kind:"cell";outputs:{line:number;value:number}[]}
export type MathResult = Solution | Tangent | Integral | OdeResult | MatrixResult | NumericCell;
export interface CalculationResponse extends MathScope {
  result: MathResult;
}
export interface CalculatorAPI {
  compute(request: CalculationRequest): Promise<CalculationResponse>;
  cancel(jobID: string): Promise<void>;
}

export function sameJob(a: MathScope, b: MathScope) {
  return (
    a.jobID === b.jobID &&
    a.revision === b.revision &&
    a.documentID === b.documentID &&
    a.projectID === b.projectID
  );
}
export const jobPattern = /^[A-Za-z0-9_-]{1,100}$/;
const textID = (s: unknown) =>
  typeof s === "string" && s.length > 0 && s.length <= 180 && !/[\x00-\x1f]/.test(s);
const plain = (value: unknown): value is Record<string, unknown> =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const keys = (obj: Record<string, unknown>, allowed: string[]) =>
  Object.keys(obj).every((k) => allowed.includes(k));
const safeScalar = (v: unknown) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e100;
const pair = (v: unknown): v is Bounds =>
  Array.isArray(v) && v.length === 2 && safeScalar(v[0]) && safeScalar(v[1]);
const variable = (v: unknown): v is string => typeof v === "string" && validName.test(v) && v !== "e";
const unaries = new Set(["neg", "deg", ...functions]);
const ops = new Set(["+", "-", "/", "*", "^"]);
export const isMatrix = (v: unknown): v is Matrix =>
  Array.isArray(v) &&
  v.length >= 1 &&
  v.length <= 8 &&
  Array.isArray(v[0]) &&
  v[0].length >= 1 &&
  v[0].length <= 8 &&
  Array.from(v).every(
    (row) => Array.isArray(row) && row.length === v[0].length && Array.from(row).every(safeScalar),
  );
export function odeIssue({ start, end, initial, step, tolerance }: OdeConfig) {
  if (![start, end, initial, step, tolerance].every(safeScalar)) return "初值和步长须是有限数。";
  if (end <= start) return "终点必须大于初始横坐标。";
  if (step <= 0 || start + step === start || end - step === end) return "步长须为当前区间内可表示的正数。";
  if ((end - start) / step > 1200.00000001) return "采样超过 1,200 段，请增大步长。";
  if (tolerance < 1e-10 || tolerance > 1e-3) return "相对容差须在 1e−10 到 1e−3 之间。";
}

/** Strictly bound the native boundary independently of any renderer checks. */
export function isCalculationRequest(value: unknown): value is CalculationRequest {
  if (
    !plain(value) ||
    !keys(value, ["projectID", "documentID", "revision", "jobID", "task", "angle", "bindings"]) ||
    !textID(value.projectID) ||
    !textID(value.documentID) ||
    !textID(value.revision) ||
    typeof value.jobID !== "string" ||
    !jobPattern.test(value.jobID) ||
    (value.angle !== "rad" && value.angle !== "deg") ||
    !plain(value.bindings) ||
    Object.keys(value.bindings).length > 20 ||
    !Object.entries(value.bindings).every(
      ([k, v]) => (variable(k) || k === "ans") && k !== "x" && safeScalar(v),
    )
  )
    return false;
  const task = value.task;
  if (!plain(task)) return false;
  if(task.operation==="cell")return keys(task,["operation","source"])&&value.angle==="rad"&&Object.keys(value.bindings).length===0&&
    typeof task.source==="string"&&task.source.trim().length>0&&task.source.length<=1200&&!task.source.includes("\0");
  const allowed = new Set(["pi", "e", ...Object.keys(value.bindings)]);
  let remaining = 3 * maxNodes;
  function expr(e: unknown, level = 1): boolean {
    if (level > maxDepth || --remaining < 0 || !plain(e)) return false;
    if (e.t === "num" || e.t === "sym") {
      if (!keys(e, ["t", "v"]) || typeof e.v !== "string") return false;
      return e.t === "num" ? allowedNumber(e.v) : allowed.has(e.v);
    }
    if (typeof e.op !== "string") return false;
    if (e.t === "un") return keys(e, ["t", "a", "op"]) && unaries.has(e.op) && expr(e.a, level + 1);
    return (
      e.t === "bin" &&
      keys(e, ["t", "a", "b", "op"]) &&
      ops.has(e.op) &&
      expr(e.a, level + 1) &&
      expr(e.b, level + 1)
    );
  }
  if (task.operation === "solve") {
    if (
      !keys(task, ["operation", "equations", "variables", "interval"]) ||
      !Array.isArray(task.variables) ||
      !Array.isArray(task.equations) ||
      task.variables.length < 1 ||
      task.variables.length > 3 ||
      task.equations.length !== task.variables.length
    )
      return false;
    for (const name of task.variables) {
      if (!variable(name) || allowed.has(name)) return false;
      allowed.add(name);
    }
    if (
      task.interval !== undefined &&
      (task.variables.length !== 1 || !pair(task.interval) || task.interval[0] >= task.interval[1])
    )
      return false;
    return Array.from(task.equations).every(
      (e) =>
        plain(e) && keys(e, ["left", "right"]) && expr(e.left) && (e.right === undefined || expr(e.right)),
    );
  }
  if (task.operation === "matrix") {
    return (
      keys(task, ["operation", "method", "a", "b"]) &&
      typeof task.method === "string" &&
      matrixMethods.some((m) => m === task.method) &&
      isMatrix(task.a) &&
      (task.method === "linear" || task.method === "multiply" ? isMatrix(task.b) : task.b === undefined)
    );
  }
  allowed.add("x");
  if (task.operation === "ode") {
    allowed.add("y");
    return (
      keys(task, ["operation", "expression", "start", "end", "initial", "step", "tolerance"]) &&
      !("y" in value.bindings) &&
      !odeIssue(task as unknown as OdeConfig) &&
      expr(task.expression)
    );
  }
  if (task.operation === "slope")
    return keys(task, ["operation", "expression", "at"]) && safeScalar(task.at) && expr(task.expression);
  return (
    task.operation === "integral" &&
    keys(task, ["operation", "expression", "interval"]) &&
    pair(task.interval) &&
    expr(task.expression)
  );
}
