import type { Curve } from "./document";
import type { Pairs } from "./observations";

export interface ObservationError {
  x: number;
  observed: number;
  predicted: number;
  residual: number;
  row: number;
}
export interface Comparison {
  label: string;
  id: string;
  color: string;
  mae: number;
  rmse: number;
  bias: number;
  worst?: ObservationError;
  points: ObservationError[];
}
export function candidateCurves(curves: readonly Curve[]) {
  return curves.filter(
    (c) =>
      !c.hidden &&
      c.vertical === undefined &&
      (c.role === "model" || c.role === "fit" || c.role === "numerical" || c.role === "formula"),
  );
}
export interface ComparisonReport {
  count: number;
  excluded: number;
  lines: Comparison[];
  xMin: number;
  xMax: number;
}

export async function compareResiduals(pairs: Pairs, curves: Curve[], signal: AbortSignal) {
  const iter = residualBatches(pairs, curves);
  let started = performance.now();
  for (;;) {
    signal.throwIfAborted();
    const result = iter.next();
    if (result.done) return result.value;
    if (performance.now() - started > 12) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      started = performance.now();
    }
  }
}

/** Use only rows that every selected model can predict. Statistics use every such
 * row. Keep the worst absolute residual of each index bucket for the tiny plot. */
export function* residualBatches(pairs: Pairs, curves: Curve[]): Generator<number, ComparisonReport> {
  const series = candidateCurves(curves);
  const lines: Comparison[] = series.map(({ id, label, color }) => ({
    id,
    label,
    color,
    mae: 0,
    rmse: 0,
    bias: 0,
    points: [],
  }));
  const data = pairs.summary.points;
  const stride = Math.max(1, Math.ceil(data.length / 1200));
  const scales = series.map(() => ({ scale: 0, squares: 0, lastBin: -1 }));
  let count = 0;
  const predictions = series.map(() => 0);
  if (series.length)
    for (let i = 0; i < data.length; i++) {
      if (i % 1024 === 0 && i) yield i;
      const { x, y } = data[i]!;
      let finite = true;
      for (let l = 0; l < series.length; l++) {
        predictions[l] = series[l]!.evaluate(x);
        if (!Number.isFinite(y - predictions[l]!)) {
          finite = false;
          break;
        }
      }
      if (!finite) continue;
      count++;
      const bin = Math.floor(i / stride);
      for (let l = 0; l < series.length; l++) {
        const predicted = predictions[l]!,
          residual = y - predicted,
          abs = Math.abs(residual);
        const stats = lines[l]!,
          run = scales[l]!;
        const record = { x, observed: y, predicted, residual, row: pairs.sourceRows[i]! };
        if (!stats.worst || abs > Math.abs(stats.worst.residual)) stats.worst = record;
        if (run.lastBin !== bin) {
          stats.points.push(record);
          run.lastBin = bin;
        } else if (abs > Math.abs(stats.points.at(-1)!.residual))
          stats.points[stats.points.length - 1] = record;
        stats.mae += (abs - stats.mae) / count;
        stats.bias = stats.bias * ((count - 1) / count) + residual / count;
        if (abs > run.scale) {
          run.squares = 1 + run.squares * (run.scale / abs) ** 2;
          run.scale = abs;
        } else if (run.scale) run.squares += (abs / run.scale) ** 2;
      }
    }
  for (let l = 0; l < series.length; l++) {
    const run = scales[l]!;
    if (count) lines[l]!.rmse = run.scale * Math.sqrt(run.squares / count);
  }
  return { count, excluded: data.length - count, lines, xMin: pairs.xMin, xMax: pairs.xMax };
}
