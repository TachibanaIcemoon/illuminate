import type { NumericTable, PlotPoint } from "./types";
import { numberLabel } from "./types";
import { numeric } from "./parsers";

export function extent(values: readonly number[]): [number, number] {
  let low = Infinity,
    high = -Infinity;
  for (const value of values) {
    if (Number.isFinite(value)) {
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  return [low, high];
}
export function optionalBound(text: string): number | undefined {
  if (!text.trim()) return undefined;
  const value = numeric(text);
  if (value === null) throw new Error("范围请输入有限数值。");
  return value;
}
export const quoteCSV = (text: string): string =>
  /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
export function tableCSV(table: NumericTable): string {
  return (
    [
      table.columns.map(quoteCSV).join(","),
      ...table.rows.map((row) => row.map((value) => value ?? "").join(",")),
    ].join("\r\n") + "\r\n"
  );
}
/** Min/max buckets preserve narrow peaks and segment breaks, only for drawing. */
export function sampled<T extends PlotPoint>(
  points: readonly T[],
  limit = 2000,
): T[] {
  if (points.length <= limit) return [...points];
  const result: T[] = [points[0]],
    stride = Math.ceil((points.length - 2) / Math.max(1, (limit - 2) / 2));
  for (let offset = 1; offset < points.length - 1; offset += stride) {
    const end = Math.min(points.length - 1, offset + stride);
    let low = offset,
      high = offset;
    for (let i = offset; i < end; i++) {
      if (points[i].y < points[low].y) low = i;
      if (points[i].y > points[high].y) high = i;
    }
    const selected = new Set([low, high]);
    for (let i = offset; i < end; i++) {
      if (i > 0 && points[i].segment !== points[i - 1].segment) {
        selected.add(i - 1);
        selected.add(i);
      }
    }
    for (const i of [...selected].sort((a, b) => a - b))
      if (result.at(-1) !== points[i]) result.push(points[i]);
  }
  result.push(points.at(-1)!);
  return result;
}
export interface ColumnSummary {
  column: number;
  name: string;
  count: number;
  missing: number;
  mean: number;
  standardDeviation?: number;
  minimum: number;
  maximum: number;
  slope?: number;
  intercept?: number;
  rSquared?: number;
  points: PlotPoint[];
}
export interface AnalysisResult {
  columns: ColumnSummary[];
  csv: string;
  summary: string;
  rows: number;
}
export function analyzeTable(
  table: NumericTable,
  x: number,
  ys: number[],
  lower?: number,
  upper?: number,
): AnalysisResult {
  if (
    x < -1 ||
    x >= table.columns.length ||
    !ys.length ||
    ys.length > 6 ||
    ys.some((y) => y < 0 || y >= table.columns.length)
  )
    throw new Error("请选择有效X列和1–6个Y列。");
  if (
    (lower !== undefined && !Number.isFinite(lower)) ||
    (upper !== undefined && !Number.isFinite(upper)) ||
    (lower !== undefined && upper !== undefined && lower > upper)
  )
    throw new Error("范围起点须小于等于终点。");
  const selected = table.rows.flatMap((row, index) => {
    const value = x === -1 ? index + 1 : row[x];
    return value !== null &&
      (lower === undefined || value >= lower) &&
      (upper === undefined || value <= upper)
      ? [{ row, index, x: value }]
      : [];
  });
  const columns: ColumnSummary[] = ys.map((column) => {
    let n = 0,
      mean = 0,
      m2 = 0,
      meanX = 0,
      xx = 0,
      xy = 0,
      minimum = Infinity,
      maximum = -Infinity;
    let lastRow = -2,
      lastX = -Infinity,
      segment = 0;
    const points: PlotPoint[] = [];
    for (const record of selected) {
      const y = record.row[column];
      if (y === null) continue;
      if (record.index !== lastRow + 1 || record.x < lastX) segment++;
      lastRow = record.index;
      lastX = record.x;
      points.push({ x: record.x, y, segment });
      n++;
      const dx = record.x - meanX,
        dy = y - mean;
      mean += dy / n;
      meanX += dx / n;
      m2 += dy * (y - mean);
      xx += dx * (record.x - meanX);
      xy += dx * (y - mean);
      minimum = Math.min(minimum, y);
      maximum = Math.max(maximum, y);
    }
    if (!n)
      throw new Error(`「${table.columns[column]}」在当前范围没有配对数值。`);
    if (![mean, m2, xx, xy].every(Number.isFinite))
      throw new Error("数值动态范围超出统计能力，请先缩放数据。");
    const slope = n >= 2 && xx > 0 ? xy / xx : undefined;
    return {
      column,
      name: table.columns[column],
      count: n,
      missing: selected.length - n,
      mean,
      standardDeviation:
        n >= 2 ? Math.sqrt(Math.max(0, m2 / (n - 1))) : undefined,
      minimum,
      maximum,
      slope,
      intercept: slope === undefined ? undefined : mean - slope * meanX,
      rSquared:
        n >= 2 && xx > 0 && m2 > 0
          ? Math.min(1, (xy / Math.sqrt(xx) / Math.sqrt(m2)) ** 2)
          : undefined,
      points,
    };
  });
  const csv =
    [
      [x === -1 ? "行号" : table.columns[x], ...ys.map((y) => table.columns[y])]
        .map(quoteCSV)
        .join(","),
      ...selected.map((record) =>
        [record.x, ...ys.map((y) => record.row[y] ?? "")].join(","),
      ),
    ].join("\r\n") + "\r\n";
  const summary = columns
    .map(
      (column) =>
        `${column.name}：n=${column.count}，缺失${column.missing}，均值${numberLabel(column.mean)}，样本标准差${numberLabel(column.standardDeviation)}，范围${numberLabel(column.minimum)}…${numberLabel(column.maximum)}\nOLS斜率${numberLabel(column.slope)}，截距${numberLabel(column.intercept)}，R²=${numberLabel(column.rSquared)}`,
    )
    .join("\n\n");
  return { columns, csv, summary, rows: selected.length };
}
export function numericColumns(table: NumericTable): number[] {
  return table.columns.flatMap((_, column) =>
    table.rows.some((row) => row[column] !== null) ? [column] : [],
  );
}
export interface HistogramBin {
  lower: number;
  upper: number;
  count: number;
  value: number;
}
export interface Histogram {
  column: string;
  bins: HistogramBin[];
  count: number;
  missing: number;
  density: boolean;
  csv: string;
}
export function histogram(
  table: NumericTable,
  column: number,
  bins: number,
  density: boolean,
): Histogram {
  if (
    column < 0 ||
    column >= table.columns.length ||
    !Number.isInteger(bins) ||
    bins < 2 ||
    bins > 100
  )
    throw new Error("请选择有效列；分箱数量为2–100。");
  const values = table.rows.flatMap((row) =>
    row[column] === null ? [] : [row[column]!],
  );
  let [lower, upper] = extent(values);
  if (!values.length) throw new Error("所选列没有有效数值。");
  if (lower === upper) {
    const delta = Math.max(0.5, Math.abs(lower) * 0.01);
    lower -= delta;
    upper += delta;
    bins = 1;
  }
  const width = (upper - lower) / bins;
  if (!Number.isFinite(width) || width <= 0)
    throw new Error("数值范围超出分箱能力。");
  const counts = new Array<number>(bins).fill(0);
  for (const value of values)
    counts[
      Math.min(bins - 1, Math.max(0, Math.floor((value - lower) / width)))
    ]++;
  const output = counts.map((count, i) => ({
    lower: lower + i * width,
    upper: i === bins - 1 ? upper : lower + (i + 1) * width,
    count,
    value: density ? count / values.length / width : count,
  }));
  return {
    column: table.columns[column],
    bins: output,
    count: values.length,
    missing: table.rows.length - values.length,
    density,
    csv:
      `lower,upper,count,${density ? "density" : "frequency"}\r\n` +
      output
        .map((bin) => `${bin.lower},${bin.upper},${bin.count},${bin.value}`)
        .join("\r\n") +
      "\r\n",
  };
}
export interface HeatmapSettings {
  x: number;
  y: number;
  z: number;
  aggregation: "mean" | "count" | "probability";
  binsX: number;
  binsY: number;
  xLower: string;
  xUpper: string;
  yLower: string;
  yUpper: string;
  colorLower: string;
  colorUpper: string;
  rendering: "smooth" | "grid";
  smoothing: number;
}
export interface HeatmapCell {
  id: number;
  xLower: number;
  xUpper: number;
  yLower: number;
  yUpper: number;
  value: number;
  count: number;
}
export interface HeatmapResult {
  cells: HeatmapCell[];
  xRange: [number, number];
  yRange: [number, number];
  colorRange: [number, number];
  usedRows: number;
  missingRows: number;
  outsideRows: number;
  xLabel: string;
  yLabel: string;
  valueLabel: string;
  csv: string;
  settings: HeatmapSettings;
}
export const defaultHeatmap = (): HeatmapSettings => ({
  x: 0,
  y: 1,
  z: 2,
  aggregation: "mean",
  binsX: 40,
  binsY: 40,
  xLower: "",
  xUpper: "",
  yLower: "",
  yUpper: "",
  colorLower: "",
  colorUpper: "",
  rendering: "smooth",
  smoothing: 1,
});
function boundedRange(
  values: number[],
  lower: string,
  upper: string,
): [number, number] {
  const low = optionalBound(lower),
    high = optionalBound(upper),
    range = extent(values);
  let a = low ?? range[0],
    b = high ?? range[1];
  if (a === b && low === undefined && high === undefined) {
    const padding = Math.max(0.5, Math.abs(a) * 0.01);
    a -= padding;
    b += padding;
  }
  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    b <= a ||
    !Number.isFinite(b - a)
  )
    throw new Error("范围起点须小于终点，且跨度须为有限数值。");
  return [a, b];
}
const stableBin = (
  value: number,
  lower: number,
  width: number,
  count: number,
): number => {
  const scaled = (value - lower) / width,
    nearest = Math.round(scaled);
  return Math.min(
    count - 1,
    Math.max(
      0,
      Math.abs(scaled - nearest) <=
        16 * Number.EPSILON * Math.max(1, Math.abs(scaled))
        ? nearest
        : Math.floor(scaled),
    ),
  );
};
export function heatmap(
  table: NumericTable,
  settings: HeatmapSettings,
): HeatmapResult {
  const s = { ...defaultHeatmap(), ...settings };
  if (
    !["smooth", "grid"].includes(s.rendering) ||
    !Number.isFinite(s.smoothing) ||
    s.smoothing < 0.3 ||
    s.smoothing > 2.5
  ) {
    throw new Error("热图显示方式无效，平滑强度须为0.3–2.5。");
  }
  if (
    ![s.x, s.y].every((value) => value >= 0 && value < table.columns.length) ||
    s.x === s.y ||
    (s.aggregation === "mean" && (s.z < 0 || s.z >= table.columns.length)) ||
    ![s.binsX, s.binsY].every(
      (value) => Number.isInteger(value) && value >= 2 && value <= 160,
    )
  )
    throw new Error("请选择不同的X/Y列、有效Z列和2–160的网格数。");
  const rows = table.rows.filter(
    (row) =>
      row[s.x] !== null &&
      row[s.y] !== null &&
      (s.aggregation !== "mean" || row[s.z] !== null),
  );
  const xRange = boundedRange(
      rows.map((row) => row[s.x]!),
      s.xLower,
      s.xUpper,
    ),
    yRange = boundedRange(
      rows.map((row) => row[s.y]!),
      s.yLower,
      s.yUpper,
    );
  const dx = (xRange[1] - xRange[0]) / s.binsX,
    dy = (yRange[1] - yRange[0]) / s.binsY;
  if (!(dx > 0) || !(dy > 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) {
    throw new Error("坐标跨度太小或过大，无法分箱；请调整X/Y范围。");
  }
  const counts = new Array<number>(s.binsX * s.binsY).fill(0),
    means = [...counts];
  let used = 0,
    outside = 0;
  for (const row of rows) {
    const x = row[s.x]!,
      y = row[s.y]!;
    if (x < xRange[0] || x > xRange[1] || y < yRange[0] || y > yRange[1]) {
      outside++;
      continue;
    }
    const at =
      stableBin(y, yRange[0], dy, s.binsY) * s.binsX +
      stableBin(x, xRange[0], dx, s.binsX);
    counts[at]++;
    used++;
    if (s.aggregation === "mean")
      means[at] += (row[s.z]! - means[at]) / counts[at];
  }
  if (!used) throw new Error("当前X/Y范围内没有有效样本。");
  const cells = counts.flatMap((count, at) => {
    if (!count && s.aggregation === "mean") return [];
    const x = at % s.binsX,
      y = Math.floor(at / s.binsX);
    return [
      {
        id: at,
        xLower: xRange[0] + x * dx,
        xUpper: x === s.binsX - 1 ? xRange[1] : xRange[0] + (x + 1) * dx,
        yLower: yRange[0] + y * dy,
        yUpper: y === s.binsY - 1 ? yRange[1] : yRange[0] + (y + 1) * dy,
        value:
          s.aggregation === "mean"
            ? means[at]
            : s.aggregation === "count"
              ? count
              : count / used,
        count,
      },
    ];
  });
  if (cells.some((cell) => !Number.isFinite(cell.value)))
    throw new Error("Z数值范围超出均值计算能力。");
  return {
    settings: s,
    cells,
    xRange,
    yRange,
    colorRange: boundedRange(
      cells.map((cell) => cell.value),
      s.colorLower,
      s.colorUpper,
    ),
    usedRows: used,
    missingRows: table.rows.length - rows.length,
    outsideRows: outside,
    xLabel: table.columns[s.x],
    yLabel: table.columns[s.y],
    valueLabel:
      s.aggregation === "mean"
        ? table.columns[s.z]
        : s.aggregation === "count"
          ? "频数"
          : "概率",
    csv:
      "x_lower,x_upper,y_lower,y_upper,value,count\r\n" +
      cells
        .map(
          (cell) =>
            `${cell.xLower},${cell.xUpper},${cell.yLower},${cell.yUpper},${cell.value},${cell.count}`,
        )
        .join("\r\n") +
      "\r\n",
  };
}
export function diagnostics(
  table: NumericTable,
  columns: number[],
  mode: "overview" | "trend" | "correlation",
): string {
  const report = [
    `${table.title}；${table.rows.length}行，${table.columns.length}列。保持原始单位，使用完整数据。`,
  ];
  if (mode === "correlation") {
    if (columns.length < 2) throw new Error("相关性需要至少两个Y列。");
    for (let a = 0; a < columns.length - 1; a++)
      for (let b = a + 1; b < columns.length; b++) {
        let n = 0,
          meanA = 0,
          meanB = 0,
          aa = 0,
          bb = 0,
          ab = 0;
        for (const row of table.rows) {
          const x = row[columns[a]],
            y = row[columns[b]];
          if (x === null || y === null) continue;
          n++;
          const dx = x - meanA,
            dy = y - meanB;
          meanA += dx / n;
          meanB += dy / n;
          aa += dx * (x - meanA);
          bb += dy * (y - meanB);
          ab += dx * (y - meanB);
        }
        const r =
          n >= 3 && aa > 0 && bb > 0
            ? ab / Math.sqrt(aa) / Math.sqrt(bb)
            : undefined;
        report.push(
          `${table.columns[columns[a]]} / ${table.columns[columns[b]]}：配对n=${n}，Pearson r=${numberLabel(r)}`,
        );
      }
    report.push("未修正时间自相关；相关不表示因果。");
  } else
    for (const column of columns) {
      const values = table.rows.flatMap((row) =>
        row[column] === null ? [] : [row[column]!],
      );
      if (!values.length) continue;
      const range = extent(values);
      report.push(
        `\n${table.columns[column]}：有效${values.length}，缺失${table.rows.length - values.length}，负值${values.filter((value) => value < 0).length}，范围${range.map(numberLabel).join("…")}，首值${numberLabel(values[0])}，末值${numberLabel(values.at(-1))}`,
      );
      if (mode === "trend") {
        const blocks = Math.min(10, values.length);
        for (let block = 0; block < blocks; block++) {
          const start = Math.floor((block * values.length) / blocks),
            end = Math.floor(((block + 1) * values.length) / blocks);
          let mean = 0;
          for (let i = start; i < end; i++)
            mean += (values[i] - mean) / (i - start + 1);
          report.push(
            `分段${block + 1}（有效记录${start + 1}–${end}）：均值${numberLabel(mean)}`,
          );
        }
        report.push(
          "分段按有效记录等样本量划分；不等于等物理时间，未估计自相关或收敛置信度。",
        );
      }
    }
  return report.join("\n") + "\n" + table.notes.join("\n");
}
