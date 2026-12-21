import { analyzeTable, extent, type ColumnSummary } from "../scientific/math";
import { numeric, parseCSV, checkSize } from "../scientific/parsers";
import { makeID, type NumericTable, type SourceRecord } from "../scientific/types";
import {
  colors,
  curve,
  display,
  type AxisLabels,
  type Calculation,
  type Observations,
  type Viewport,
} from "./document";

export interface TableRecord extends SourceRecord {
  tables: NumericTable[];
}
export function axisFromHeader(label: string) {
  const item = label.trim().match(/^(.+?)\s*[（(\[]([^()（）\[\]]+)[)）\]]\s*$/u);
  return item ? { label: item[1]!.trim(), unit: item[2]!.trim() } : { label: label.trim(), unit: "" };
}
function axes(first: string, second: string): AxisLabels {
  const a = axisFromHeader(first),
    b = axisFromHeader(second);
  return { x: a.label, y: b.label, xUnit: a.unit, yUnit: b.unit };
}
function verify(data: Observations) {
  if (!data.table.rows.some(([x, y]) => x != null && y != null))
    throw new Error("未找到成对的数值。请核对 X 和 Y 列或选区。");
  return data;
}
export function pastePairs(text: string): Observations {
  const body = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^\n+|\n+$/g, "");
  if (!body.trim()) throw new Error("请粘贴两列数据。");
  const first = body.split("\n", 1)[0]!;
  const d = first.includes("\t") ? "\t" : first.includes(",") ? "," : first.includes(";") ? ";" : "";
  const records = d ? parseCSV(body, d) : body.split("\n").map((line) => line.trim().split(/\s+/));
  if (!records.length || records.some((row) => row.length > 2))
    throw new Error("请只粘贴两列，以制表符或逗号分隔。多列表可在数据分析中选列。");
  checkSize(records.length, 2);
  const header =
    records[0]!.length === 2 &&
    records[0]!.every(
      (v) => numeric(v) === null && !!v.trim() && !/^(na|n\/a|null|nan|--|—)$/i.test(v.trim()),
    );
  const columns = header ? records[0]!.map((c) => c.trim().slice(0, 100)) : ["x", "y"];
  const rows = records.slice(header ? 1 : 0).map(([x, y]) => [numeric(x), numeric(y)]);
  return verify({
    origin: "pasted",
    axes: axes(columns[0]!, columns[1]!),
    rows: rows.map((_, i) => i + (header ? 2 : 1)),
    table: { id: makeID(), title: "粘贴数据", format: "两列", columns, rows, notes: [] },
  });
}
export function selectedPairs(
  record: TableRecord,
  table: NumericTable,
  x: number,
  y: number,
  lower?: number,
  upper?: number,
): Observations {
  if (
    x === y ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < -1 ||
    y < 0 ||
    x >= table.columns.length ||
    y >= table.columns.length
  )
    throw new Error("请选择不同的 X 和 Y 列。");
  if (lower !== undefined && upper !== undefined && lower > upper) throw new Error("区间起点不能大于终点。");
  const rows: (number | null)[][] = [],
    indices: number[] = [];
  table.rows.forEach((row, i) => {
    const a = x === -1 ? i + 1 : (row[x] ?? null);
    if (
      (lower !== undefined && (a === null || a < lower)) ||
      (upper !== undefined && (a === null || a > upper))
    )
      return;
    rows.push([a, row[y] ?? null]);
    indices.push(i + 1);
  });
  const columns = [x === -1 ? "行号" : table.columns[x]!, table.columns[y]!];
  return verify({
    origin: "data",
    source: {
      id: record.id,
      title: record.title,
      updatedAt: record.updatedAt,
      tableID: table.id,
      x,
      y,
      lower,
      upper,
    },
    axes: axes(columns[0]!, columns[1]!),
    rows: indices,
    table: {
      id: makeID(),
      title: record.title === table.title ? record.title : record.title + " · " + table.title,
      columns,
      format: table.format,
      notes: [],
      rows,
    },
  });
}

export function checkOverlay(doc: Calculation, data: Observations) {
  for (const axis of ["x", "y"] as const) {
    const dim = axis === "x" ? "xUnit" : "yUnit";
    const incoming = data.axes[dim],
      expected = doc.axes[dim];
    if (expected && incoming && incoming.replace(/\s/g, "") !== expected.replace(/\s/g, ""))
      throw new Error(
        axis.toUpperCase() + " 轴单位为 " + expected + "，所选列为 " + incoming + "。请先换算至相同单位。",
      );
    if (doc.model) {
      const name = data.axes[axis];
      const dimensions = [
        /浓度|concentration/i,
        /时间|\btime\b/i,
        /峰面积|peak area/i,
        /转化率|产率|收率|yield/i,
        /吸光度|absorbance/i,
        /温差|温度|temperature/i,
        /位置|长度|position/i,
        /位移|displacement/i,
      ];
      if (dimensions.some((d) => d.test(name) && !d.test(doc.axes[axis])))
        throw new Error("「" + name + "」与" + doc.axes[axis] + "含义不同。请先选择正确的列。");
    }
  }
}
export function overlay(doc: Calculation, data: Observations): Calculation {
  checkOverlay(doc, data);
  const replaceAxes = !doc.model && !doc.formulas.some((f) => f.text.trim());
  const coalesced = {
    ...doc.axes,
    xUnit: doc.axes.xUnit || data.axes.xUnit,
    yUnit: doc.axes.yUnit || data.axes.yUnit,
  };
  return {
    ...doc,
    observations: data,
    axes: replaceAxes ? data.axes : coalesced,
    manual: undefined,
    response: undefined,
    viewport: undefined,
    residuals: false,
    fit: doc.model === "calibration" || doc.fit,
    formulas: doc.formulas.filter((f) => f.text.trim().length > 0),
  };
}
export interface Pairs {
  summary: ColumnSummary;
  missing: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  sourceRows: number[];
  missingRows: number[];
}
const cache = new WeakMap<Observations, Pairs>();
/** analyzeTable keeps every valid pair. Plot decimation is a separate operation. */
export function paired(data: Observations) {
  const hit = cache.get(data);
  if (hit) return hit;
  const summary = analyzeTable(data.table, 0, [1]).columns[0]!;
  const [xMin, xMax] = extent(summary.points.map((p) => p.x)),
    [yMin, yMax] = extent(summary.points.map((p) => p.y));
  const sourceRows: number[] = [],
    missingRows: number[] = [];
  data.table.rows.forEach(([x, y], i) =>
    (x == null || y == null ? missingRows : sourceRows).push(data.rows[i]!),
  );
  const result = { summary, missing: missingRows.length, xMin, xMax, yMin, yMax, sourceRows, missingRows };
  cache.set(data, result);
  return result;
}
export function observedView(pairs: Pairs): Viewport {
  const { xMin, xMax, yMin, yMax } = pairs;
  const margin = (a: number, b: number) => (a === b ? Math.abs(a) * 0.1 || 1 : (b - a) * 0.09);
  const dx = margin(xMin, xMax),
    dy = margin(yMin, yMax);
  return { x0: xMin - dx, x1: xMax + dx, y0: yMin - dy, y1: yMax + dy };
}
export function linearFit(doc: Calculation, pairs: Pairs) {
  if (!doc.fit) return;
  const s = pairs.summary,
    m = doc.manual?.slope ?? s.slope,
    b = doc.manual?.intercept ?? s.intercept;
  if (m === undefined || b === undefined || !Number.isFinite(m) || !Number.isFinite(b)) return;
  const occupied = new Set(doc.formulas.filter((f) => !f.hidden).map((f) => f.color.toLowerCase()));
  if ((doc.model && doc.model !== "calibration") || doc.ode) {
    occupied.add(colors[0]!);
    occupied.add(colors[1]!);
  }
  const line = curve(doc, "regression", doc.manual ? "手动调整" : "线性拟合", (x) => m * x + b, 0, "fit");
  if (!doc.styles.regression)
    line.color = colors.find((c) => !occupied.has(c) && c !== colors[2]) ?? colors[4]!;
  const inverse = doc.response !== undefined && m !== 0 ? (doc.response - b) / m : NaN;
  // A fit to exact endpoint standards can round just outside the original range.
  // Only snap if the difference is within floating-point rounding at that scale.
  const margin = 8 * Number.EPSILON * Math.max(Math.abs(inverse), Math.abs(pairs.xMin), Math.abs(pairs.xMax));
  const concentration = !Number.isFinite(inverse)
    ? undefined
    : inverse < pairs.xMin && pairs.xMin - inverse <= margin
      ? pairs.xMin
      : inverse > pairs.xMax && inverse - pairs.xMax <= margin
        ? pairs.xMax
        : inverse;
  const extrapolated =
    concentration !== undefined && (concentration < pairs.xMin || concentration > pairs.xMax);
  return {
    m,
    b,
    line,
    concentration,
    extrapolated,
    rSquared: doc.manual ? undefined : s.rSquared,
    label:
      "y = " +
      (m === 0
        ? display(b)
        : (m === 1 ? "" : m === -1 ? "−" : display(m)) +
          "x" +
          (b ? (b < 0 ? " − " : " + ") + display(Math.abs(b)) : "")),
  };
}
