import {
  chemicalSpace, conditionValues, type Candidate, type ChemicalSpace, type ConditionValues,
  type DesignRequest, type Screening,
} from "./schema.js";

export const MAX_CANDIDATES = 20_000;

export function conditionKey(values: ConditionValues): string {
  return JSON.stringify(Object.entries(values).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function validateSpace(input: ChemicalSpace): ChemicalSpace {
  const space = chemicalSpace.parse(input);
  const reagentCodes = new Set(space.reagents.map((reagent) => reagent.code));
  if (reagentCodes.size !== space.reagents.length) throw new Error("试剂编号重复。");
  const factors = new Map(space.factors.map((factor) => [factor.key, new Set<string | number>(factor.levels)]));
  if (factors.size !== space.factors.length) throw new Error("变量名重复。");
  for (const factor of space.factors) {
    if (factor.kind === "reagent" && factor.levels.some((code) => !reagentCodes.has(code)))
      throw new Error(factor.label + " 包含化学空间中不存在的试剂。");
    if (factor.kind === "numeric" && factor.key === "temperatureC" &&
      factor.levels.some((value) => value < -273.15))
      throw new Error("温度必须在绝对零度以上（°C）。");
    if (factor.kind === "numeric" && factor.key === "timeMin" && factor.levels.some((value) => value <= 0))
      throw new Error("反应时间必须大于 0 min。");
  }
  for (const rule of space.rules) {
    if (Object.entries(rule.when).some(([k, value]) => !factors.get(k)?.has(value)))
      throw new Error("约束「" + rule.label + "」引用了无效变量或水平。");
  }
  return space;
}

export function conditionExclusion(
  space: ChemicalSpace, values: ConditionValues, available = new Set(space.reagents.filter((r) => r.available).map((r) => r.code)),
): { reason: "unavailable" | "safety" | "feasibility"; detail: string } | undefined {
  if (Object.keys(values).length !== space.factors.length ||
    space.factors.some((factor) => !(factor.levels as readonly (string | number)[]).includes(values[factor.key]))) {
    return { reason: "feasibility", detail: "条件与当前变量或水平不一致" };
  }
  const unavailable = Object.values(values).find((value) => typeof value === "string" && !available.has(value));
  if (unavailable) return { reason: "unavailable", detail: "试剂不可用（" + unavailable + "）" };
  const rule = space.rules.find((r) => Object.entries(r.when).every(([k, value]) => values[k] === value));
  if (rule) return { reason: rule.type, detail: rule.label };
}

type Level = string | number;

function designs(levels: Level[][], request: DesignRequest, theoretical: number): Level[][] {
  const baseline = levels.map((values) => values[0]);
  if (request.design === "oneFactor") {
    return [baseline, ...levels.flatMap((values, index) =>
      values.slice(1).map((value) => baseline.map((initial, i) => i === index ? value : initial)),
    )];
  }
  if (request.design === "orthogonal") {
    if (levels.every((values) => values.length === 2) && levels.length <= 7) {
      const rows = levels.length <= 3 ? 4 : 8;
      return Array.from({ length: rows }, (_, row) => levels.map((values, column) => {
        const bits = row & (column + 1);
        const parity = (bits ^ (bits >> 1) ^ (bits >> 2)) & 1;
        return values[parity];
      }));
    }
    if (levels.every((values) => values.length === 3) && levels.length <= 4) {
      return Array.from({ length: 9 }, (_, row) => {
        const a = Math.floor(row / 3), b = row % 3;
        const columns = [a, b, (a + b) % 3, (a + 2 * b) % 3];
        return levels.map((values, column) => values[columns[column]]);
      });
    }
    throw new Error("正交设计要求一致水平数，支持二水平最多 7 因素或三水平最多 4 因素。");
  }
  if (theoretical > MAX_CANDIDATES) {
    throw new Error("全因子空间超过 20,000 组。请减少水平，或使用单因素或正交设计。");
  }
  return levels.reduce<Level[][]>((rows, values) =>
    rows.flatMap((row) => values.map((value) => [...row, value])), [[]]);
}

/** Squared distance in normalized numeric and categorical factor space. */
export function factorDistance(
  points: readonly ConditionValues[],
): (a: ConditionValues, b: ConditionValues) => number {
  const keys = Object.keys(points[0] ?? {}).sort();
  const scales = keys.map((k) => {
    const numeric = points.map((p) => p[k]).filter((value): value is number => typeof value === "number");
    return numeric.length ? (Math.max(...numeric) - Math.min(...numeric)) || 1 : 1;
  });
  return (a, b) => keys.reduce((sum, k, i) => {
    const first = a[k], second = b[k];
    const distance = typeof first === "number" && typeof second === "number"
      ? (first - second) / scales[i]
      : Number(first !== second);
    return sum + distance * distance;
  }, 0);
}

export function spreadCandidates(
  candidates: readonly Candidate[], count: number, anchors: readonly ConditionValues[] = [],
): Candidate[] {
  if (candidates.length <= count) return candidates.slice();
  const distance = factorDistance([...candidates.map((c) => c.values), ...anchors]);
  const nearest = candidates.map((candidate) => anchors.reduce(
    (minimum, point) => Math.min(minimum, distance(candidate.values, point)), Infinity,
  ));
  const output: Candidate[] = [];
  while (output.length < count) {
    const index = nearest.reduce((best, score, i) => score > nearest[best] ? i : best, 0);
    const next = candidates[index];
    output.push(next);
    nearest[index] = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      nearest[i] = Math.min(nearest[i], distance(candidates[i].values, next.values));
    }
  }
  return output;
}

export function screenSpace(
  original: ChemicalSpace, request: DesignRequest, previous: Set<string>, spaceRevision: number,
): Omit<Screening, "id" | "createdAt"> {
  const space = validateSpace(original);
  if (!space.factors.length) throw new Error("请在 Chemical Space 中配置至少一个变量。");
  const levels = space.factors.map((factor) => factor.levels);
  const theoretical = Math.min(Number.MAX_SAFE_INTEGER, levels.reduce((n, v) => n * v.length, 1));
  const rows = designs(levels, request, theoretical);
  const candidates: Candidate[] = [];
  const filtered: Screening["filtered"] = [];
  const seen = new Set<string>();
  const available = new Set(space.reagents.filter((r) => r.available).map((r) => r.code));
  for (const row of rows) {
    const values = conditionValues.parse(Object.fromEntries(row.map((value, i) => [space.factors[i].key, value])));
    const key = conditionKey(values);
    if (seen.has(key)) {
      filtered.push({ candidateKey: key, reason: "duplicate", detail: "重复的设计行" });
      continue;
    }
    seen.add(key);
    const exclusion = conditionExclusion(space, values, available);
    if (exclusion) filtered.push({ candidateKey: key, ...exclusion });
    else if (previous.has(key)) filtered.push({ candidateKey: key, reason: "previous", detail: "已有实验批次" });
    else candidates.push({ key, values });
  }

  const selected = request.design === "doe" ? spreadCandidates(candidates, request.sampleSize) : candidates;
  if (selected.length !== candidates.length) {
    const sampled = new Set(selected.map((item) => item.key));
    for (const item of candidates) {
      if (!sampled.has(item.key)) filtered.push({ candidateKey: item.key, reason: "sample", detail: "DOE 均匀探索抽样" });
    }
  }
  return { request, spaceRevision, theoretical, generated: rows.length, selected, filtered };
}
