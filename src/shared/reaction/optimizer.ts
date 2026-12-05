import { z } from "zod";
import { analyteName, candidate, id, notes, short, timestamp, type Candidate, type ConditionValues } from "./schema.js";
import { conditionKey, factorDistance, spreadCandidates } from "./space.js";
import { average } from "./quantitation.js";

export const metrics = ["yieldPct", "selectivityPct", "conversionPct", "durationMin", "cost"] as const;
export const optimizationInput = z.strictObject({
  screeningId: id,
  count: z.number().int().min(1).max(48),
  analyte: analyteName.optional(),
  objectives: z.array(z.strictObject({
    metric: z.enum(metrics),
    direction: z.enum(["maximize", "minimize"]),
    weight: z.number().positive().max(100),
  })).min(1).max(metrics.length),
});
export const previewOptimizationInput = optimizationInput.partial({ screeningId: true });
export const MIN_OPTIMIZATION_CONDITIONS = 5;
export const optimization = z.strictObject({
  id,
  createdAt: timestamp,
  input: optimizationInput,
  strategy: z.enum(["initial-exploration", "matern-ei"]),
  trainingConditions: z.number().int().nonnegative(),
  modelConditions: z.number().int().nonnegative(),
  trainingIds: z.array(id).max(10_000),
  paretoKeys: z.array(z.string()).max(10_000),
  recommendations: z.array(candidate.extend({
    expectedImprovement: z.number().nonnegative().optional(),
  })).max(48),
  review: z.strictObject({ reviewer: short, at: timestamp, decision: z.enum(["accepted", "rejected"]), note: notes }).optional(),
});

export type Metric = (typeof metrics)[number];
export type OptimizationInput = z.infer<typeof optimizationInput>;
export type PreviewOptimizationInput = z.infer<typeof previewOptimizationInput>;
export type OptimizationRun = z.infer<typeof optimization>;
export interface Observation {
  id: string;
  condition: ConditionValues;
  metrics: Partial<Record<Metric, number>>;
}

function cholesky(matrix: number[][]): number[][] {
  const l = matrix.map((row) => row.map(() => 0));
  for (let i = 0; i < matrix.length; i++) {
    for (let j = 0; j <= i; j++) {
      let entry = matrix[i][j];
      for (let k = 0; k < j; k++) entry -= l[i][k] * l[j][k];
      if (i === j && !(entry > 0)) throw new Error("GP 分解失败，请核对观测条件。");
      l[i][j] = i === j ? Math.sqrt(entry) : entry / l[j][j];
    }
  }
  return l;
}

function forward(l: number[][], b: number[]): number[] {
  const x: number[] = [];
  for (let i = 0; i < b.length; i++) {
    let entry = b[i];
    for (let j = 0; j < i; j++) entry -= l[i][j] * x[j];
    x.push(entry / l[i][i]);
  }
  return x;
}

function normalCDF(x: number): number {
  const v = Math.abs(x);
  const t = 1 / (1 + 0.2316419 * v);
  const tail = Math.exp(-v * v / 2) / Math.sqrt(2 * Math.PI) *
    t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - tail : tail;
}

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0);

export function optimizeReaction<T extends PreviewOptimizationInput>(
  input: T, candidates: readonly Candidate[], observations: readonly Observation[],
): Omit<OptimizationRun, "id" | "createdAt" | "input"> & { input: T } {
  if (new Set(input.objectives.map((objective) => objective.metric)).size !== input.objectives.length)
    throw new Error("同一优化指标只能选择一次。");
  if (!candidates.length) throw new Error("没有可用于下一轮的未测试候选条件。");
  const shape = candidates[0].values;
  const keys = Object.keys(shape);
  const compatible = observations.filter((item) =>
    Object.keys(item.condition).length === keys.length &&
    keys.every((key) => typeof item.condition[key] === typeof shape[key]) &&
    input.objectives.every(({ metric }) => Number.isFinite(item.metrics[metric])),
  );
  const groups = new Map<string, Observation[]>();
  for (const observation of compatible) {
    const key = conditionKey(observation.condition);
    const rows = groups.get(key);
    if (rows) rows.push(observation);
    else groups.set(key, [observation]);
  }
  const training = [...groups].map(([key, rows]) => ({
    key, condition: rows[0].condition,
    targets: input.objectives.map(({ metric, direction }) =>
      average(rows.map((item) => item.metrics[metric]!)) * (direction === "maximize" ? 1 : -1)),
  }));
  const paretoKeys = training.filter((p) => !training.some((q) =>
    q.targets.every((value, i) => value >= p.targets[i]) && q.targets.some((value, i) => value > p.targets[i]),
  )).map((p) => p.key);
  const base = {
    input, trainingConditions: training.length, trainingIds: compatible.map((item) => item.id), paretoKeys,
  };
  const model = training.slice(-128);
  const ranges = input.objectives.map((_objective, i) => {
    const values = model.map((row) => row.targets[i]);
    return { min: Math.min(...values), max: Math.max(...values) };
  });
  const weight = input.objectives.reduce((sum, objective) => sum + objective.weight, 0);
  const scores = model.map((row) => dot(row.targets.map((value, i) => {
    const { min, max } = ranges[i];
    return max > min ? (value - min) / (max - min) : 0;
  }), input.objectives.map((objective) => objective.weight)) / weight);
  const spread = Math.max(...scores) - Math.min(...scores);
  if (model.length < MIN_OPTIMIZATION_CONDITIONS || spread <= 1e-12) {
    const anchors = training.map((row) => row.condition);
    return {
      ...base, strategy: "initial-exploration", modelConditions: 0,
      recommendations: spreadCandidates(candidates, input.count, anchors),
    };
  }

  const distance = factorDistance([...model.map((row) => row.condition), ...candidates.map((c) => c.values)]);
  const kernel = (a: ConditionValues, b: ConditionValues) => {
    const r = Math.sqrt(5 * distance(a, b)) / 0.65;
    return (1 + r + r * r / 3) * Math.exp(-r);
  };
  const mean = average(scores);
  const sd = Math.sqrt(average(scores.map((value) => (value - mean) ** 2)));
  const normalized = scores.map((value) => (value - mean) / sd);
  const best = Math.max(...normalized);
  const l = cholesky(model.map((a, i) => model.map((b, j) => kernel(a.condition, b.condition) + (i === j ? 1e-5 : 0))));
  const transformed = forward(l, normalized);
  const ranked = candidates.map((candidate) => {
    const cross = forward(l, model.map((row) => kernel(candidate.values, row.condition)));
    const variance = Math.max(1e-12, 1 - dot(cross, cross));
    const sigma = Math.sqrt(variance);
    const gain = dot(cross, transformed) - best - 0.01;
    const z = gain / sigma;
    const ei = gain * normalCDF(z) + sigma * Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    return { ...candidate, expectedImprovement: Math.max(0, ei) };
  }).sort((a, b) => b.expectedImprovement - a.expectedImprovement);
  return { ...base, strategy: "matern-ei", modelConditions: model.length, recommendations: ranked.slice(0, input.count) };
}
