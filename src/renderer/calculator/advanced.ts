import { parseMath, scalar } from "../../shared/calculator/expression";
import {
  isMatrix,
  odeIssue,
  type Bounds,
  type Matrix,
  type MatrixMethod,
  type MatrixResult,
  type MatrixSpec,
  type MathTask,
} from "../../shared/calculator/protocol";
import { bindingsFor, blank, display, stamp, type Calculation, type Fact } from "./document";

export const operations: Record<MatrixMethod, string> = {
  multiply: "矩阵乘法 A × B",
  det: "行列式 det(A)",
  rank: "矩阵的秩",
  inverse: "逆矩阵 A⁻¹",
  eigen: "特征值",
  linear: "解线性方程组 Ax = b",
};
export function matrixText(a: Matrix) {
  return a.map((row) => row.join("\t")).join("\n");
}
export function matrixValues(text: string, angle: Calculation["angle"] = "rad"): Matrix {
  if (text.length > 5000) throw Error("矩阵输入过长。");
  const normalized = text.trim().replaceAll("，", ",").replaceAll("；", ";").replace(/\r\n?/g, "\n");
  if (!normalized) throw Error("请输入矩阵，每行填写一行数值。");
  if (normalized.startsWith("[")) {
    try {
      const m = JSON.parse(normalized);
      if (isMatrix(m)) return m;
    } catch {
      /* Try readable semicolon form below. */
    }
  }
  const rows = normalized
    .replace(/^\[|\]$/g, "")
    .split(/[;\n]/)
    .filter((s) => s.trim());
  if (rows.length > 8) throw Error("目前支持最多 8 行。");
  const values = rows.map((row, i) => {
    const cells = row.trim().split(row.includes(",") ? /\s*,\s*/ : row.includes("\t") ? /\s*\t\s*/ : /\s+/);
    if (cells.length > 8) throw Error("目前支持最多 8 列。");
    return cells.map((cell, j) => {
      try {
        const e = parseMath(cell);
        if (e.right || e.symbols.length) throw Error();
        return scalar(e.left, {}, angle);
      } catch {
        throw Error("请检查第 " + (i + 1) + " 行第 " + (j + 1) + " 个数值。");
      }
    });
  });
  if (!isMatrix(values)) throw Error("请保持各行列数一致，检查空格和数值范围。");
  return values;
}
export function startMatrix(
  origin: Calculation,
  spec: MatrixSpec = {
    method: "inverse",
    a: [
      [2, 1],
      [1, 2],
    ],
  },
) {
  return stamp({
    ...blank(origin.projectID, origin.history, origin.angle),
    title: "矩阵运算",
    formulas: [],
    matrix: {
      method: spec.method,
      left: matrixText(spec.a),
      right: spec.b ? matrixText(spec.b) : spec.method === "multiply" ? "1 0\n0 1" : "5\n4",
    },
  });
}
export function startOde(
  origin: Calculation,
  config: Calculation["ode"] = { rhs: "x-y", start: 0, end: 5, initial: 1, step: 0.025, tolerance: 1e-7 },
) {
  return stamp({
    ...blank(origin.projectID, origin.history, "rad"),
    title: "一阶常微分方程",
    formulas: [],
    ode: config,
  });
}
export function advancedRequest(doc: Calculation) {
  if (doc.matrix) {
    const { left, right, method } = doc.matrix;
    const a = matrixValues(left, doc.angle);
    const b = method === "linear" || method === "multiply" ? matrixValues(right, doc.angle) : undefined;
    if (b && method === "multiply" && a[0]!.length !== b.length) throw Error("A 的列数和 B 的行数必须相同。");
    if (b && method === "linear" && (b[0]!.length !== 1 || b.length !== a.length))
      throw Error("请为每行方程提供一个常数。");
    if (!b && method !== "rank" && a.length !== a[0]!.length) throw Error("该操作需要方阵。");
    const task: MathTask = { operation: "matrix", method, a, b };
    return { parameterNames: [], request: { task, angle: doc.angle, bindings: {} } };
  }
  if (!doc.ode) throw Error("未设置初值。");
  const { rhs, ...config } = doc.ode;
  const issue = odeIssue(config);
  if (issue) throw Error(issue);
  const parsed = parseMath(rhs);
  if (parsed.right) throw Error("请只填写 dy/dx 等号右侧的表达式。");
  const actual = parsed.symbols.filter((n) => n !== "x" && n !== "y");
  if (actual.length > 16) throw Error("方程参数过多。");
  const task: MathTask = { operation: "ode", ...config, expression: parsed.left };
  return {
    parameterNames: actual.filter((n) => n !== "ans"),
    request: { task, angle: doc.angle, bindings: bindingsFor(doc, actual) },
  };
}

export function interpolant(points: Bounds[]) {
  return (x: number) => {
    const lo = points[0]!,
      hi = points.at(-1)!;
    if (x < lo[0] || x > hi[0]) return NaN;
    const i = Math.max(
      0,
      Math.min(points.length - 2, Math.floor(((points.length - 1) * (x - lo[0])) / (hi[0] - lo[0]))),
    );
    const [a, y] = points[i]!,
      [b, z] = points[i + 1]!;
    return y + ((z - y) * (x - a)) / (b - a);
  };
}
export function matrixFacts(result: MatrixResult): Fact[] {
  const facts: Fact[] = [];
  if (result.determinant !== undefined)
    facts.push({ name: "det(A) =", value: display(result.determinant, 12) });
  if (result.eigenvalues)
    for (const [i, [re, im]] of result.eigenvalues.entries())
      facts.push({
        name: "λ" + (i + 1) + " =",
        value: display(re, 10) + (im ? (im > 0 ? " + " : " − ") + display(Math.abs(im), 10) + "i" : ""),
      });
  if (result.values)
    facts.push({
      name: result.method === "inverse" ? "A⁻¹" : result.method === "multiply" ? "A × B" : "解向量",
      value: result.values.map((row) => "[" + row.map((v) => display(v, 8)).join(", ") + "]").join(" "),
    });
  facts.push({ name: "秩", value: String(result.rank) });
  if (result.residual !== undefined) facts.push({ name: "最大绝对残差", value: display(result.residual, 5) });
  if (result.condition !== undefined) facts.push({ name: "条件数", value: display(result.condition, 6) });
  return facts;
}
