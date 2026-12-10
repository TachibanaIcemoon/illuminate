/**
 * Unified Scientific Bayesian Optimization & Multi-Objective Active Learning Engine.
 *
 * Inspired by:
 * - Doyle Group EDBO / EDBO+ (Nature 2021, JACS 2022, ACS Catal. 2024, Chem Catal. 2026; MIT):
 *   physicochemical reaction descriptor encoding, ARD Matérn 5/2 GP, parallel batch Kriging Believer.
 * - Matter Lab Atlas / Olympus GPPlanner (MIT):
 *   mixed continuous/discrete/categorical Gower/simplex kernels, unknown feasibility probit GP
 *   classification, Thompson Sampling, and multi-objective Pareto hypervolume optimization.
 *
 * Pure TypeScript, zero external runtime dependencies, deterministic under `seed`,
 * compatible with both `tsconfig.main.json` (NodeNext) and `tsconfig.json` (Bundler).
 */

import type {
  AcquisitionFunctionID,
  DesignFactor,
  DesignPlanPayload,
  InteractionSurface2D,
  KernelKind,
  OptimizationCampaignPayload,
  OptimizationConstraint,
  OptimizationEngineID,
  OptimizationEngineRuntimeStatus,
  OptimizationHumanReview,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationRecommendation,
  OptimizationVariable,
  SkillProvenance,
  SpectrumQuantPayload,
} from "./types.js";

export type OptimizationCampaignDraft = Omit<
  OptimizationCampaignPayload,
  "paretoObservationIds" | "hypervolume" | "modelDiagnostics" | "recommendations" | "interactionSurface"
> & {
  interactionFactorX?: string;
  interactionFactorY?: string;
  interactionObjectiveMetric?: string;
  candidatePoolLimit?: number;
  engineExecutionModeOverride?: OptimizationEngineRuntimeStatus["executionMode"];
  engineNoteOverride?: string;
};

// ============================================================================
// Built-in Physicochemical Descriptor Reference Table (EDBO+ Solvent/Base/Ligand)
// ============================================================================

const BUILTIN_SOLVENT_DESCRIPTORS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  MECN: { dielectric: 37.5, dipoleD: 3.92, boilingPointC: 81.6, logP: -0.34, donorNumber: 14.1 },
  ACETONITRILE: { dielectric: 37.5, dipoleD: 3.92, boilingPointC: 81.6, logP: -0.34, donorNumber: 14.1 },
  IPROH: { dielectric: 19.9, dipoleD: 1.66, boilingPointC: 82.6, logP: 0.05, donorNumber: 36.0 },
  IPA: { dielectric: 19.9, dipoleD: 1.66, boilingPointC: 82.6, logP: 0.05, donorNumber: 36.0 },
  DMF: { dielectric: 36.7, dipoleD: 3.82, boilingPointC: 153.0, logP: -1.01, donorNumber: 26.6 },
  DMSO: { dielectric: 46.7, dipoleD: 3.96, boilingPointC: 189.0, logP: -1.35, donorNumber: 29.8 },
  THF: { dielectric: 7.58, dipoleD: 1.75, boilingPointC: 66.0, logP: 0.46, donorNumber: 20.0 },
  DIOXANE: { dielectric: 2.25, dipoleD: 0.45, boilingPointC: 101.1, logP: -0.27, donorNumber: 14.8 },
  TOLUENE: { dielectric: 2.38, dipoleD: 0.36, boilingPointC: 110.6, logP: 2.73, donorNumber: 0.1 },
  ETOAC: { dielectric: 6.02, dipoleD: 1.78, boilingPointC: 77.1, logP: 0.73, donorNumber: 17.1 },
  DCM: { dielectric: 8.93, dipoleD: 1.60, boilingPointC: 39.6, logP: 1.25, donorNumber: 1.0 },
  MEOH: { dielectric: 32.7, dipoleD: 1.70, boilingPointC: 64.7, logP: -0.77, donorNumber: 19.0 },
  ETOH: { dielectric: 24.5, dipoleD: 1.69, boilingPointC: 78.4, logP: -0.31, donorNumber: 32.0 },
  H2O: { dielectric: 78.4, dipoleD: 1.85, boilingPointC: 100.0, logP: -1.38, donorNumber: 18.0 },
  "THF/H2O": { dielectric: 24.0, dipoleD: 1.80, boilingPointC: 68.0, logP: -0.10, donorNumber: 19.5 },
  "DIOXANE/H2O": { dielectric: 19.5, dipoleD: 1.15, boilingPointC: 95.0, logP: -0.55, donorNumber: 16.0 },
  "DMF/H2O": { dielectric: 48.0, dipoleD: 3.40, boilingPointC: 118.0, logP: -1.10, donorNumber: 24.0 },
  "MECN/H2O": { dielectric: 49.0, dipoleD: 3.30, boilingPointC: 80.0, logP: -0.65, donorNumber: 15.5 },
};

// ============================================================================
// Deterministic Seeded PRNG & Gaussian Statistics
// ============================================================================

export interface SeededRng {
  nextUniform(): number;
  nextNormal(): number;
  nextInt(maxExclusive: number): number;
  shuffle<T>(items: readonly T[]): T[];
}

export function createSeededRng(seed = 20260601): SeededRng {
  let state = (Math.trunc(seed) ^ 0x9e3779b9) >>> 0;
  if (state === 0) state = 0x6d2b79f5;

  const nextUniform = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let spareNormal: number | null = null;
  const nextNormal = (): number => {
    if (spareNormal !== null) {
      const val = spareNormal;
      spareNormal = null;
      return val;
    }
    const u1 = Math.max(1e-12, nextUniform());
    const u2 = nextUniform();
    const mag = Math.sqrt(-2.0 * Math.log(u1));
    const angle = 2.0 * Math.PI * u2;
    spareNormal = mag * Math.sin(angle);
    return mag * Math.cos(angle);
  };

  const nextInt = (maxExclusive: number): number => {
    if (maxExclusive <= 1) return 0;
    return Math.min(maxExclusive - 1, Math.floor(nextUniform() * maxExclusive));
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = nextInt(i + 1);
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    return copy;
  };

  return { nextUniform, nextNormal, nextInt, shuffle };
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);

export function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / SQRT_2PI;
}

export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const v = Math.abs(x);
  if (v > 8.5) return x >= 0 ? 1 : 0;
  const t = 1 / (1 + 0.2316419 * v);
  const poly =
    0.31938153 +
    t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)));
  const tail = normalPdf(v) * t * poly;
  return x >= 0 ? 1 - tail : tail;
}

export function expectedImprovementAbove(
  mean: number,
  std: number,
  threshold: number,
  xi = 0,
): number {
  const target = threshold + xi;
  if (std <= 1e-12) {
    return Math.max(0, mean - target);
  }
  const diff = mean - target;
  const z = diff / std;
  const ei = diff * normalCdf(z) + std * normalPdf(z);
  return Math.max(0, ei);
}

// ============================================================================
// Search Space Encoding & Physicochemical Featurization
// ============================================================================

export interface VariableEncodingBlock {
  variable: OptimizationVariable;
  startIndex: number;
  dimension: number;
  encodingMode: "continuous-minmax" | "discrete-minmax" | "edbo-descriptors" | "gower-onehot";
  discreteNumericLevels?: number[];
  categories?: string[];
  descriptorNames?: string[];
  descriptorBounds?: Array<{ min: number; max: number }>;
}

export interface EncodedSearchSpace {
  variables: OptimizationVariable[];
  blocks: VariableEncodingBlock[];
  totalDimension: number;
  encode(inputs: Readonly<Record<string, number | string>>): number[];
  conditionKey(inputs: Readonly<Record<string, number | string>>): string;
}

function getDiscreteLevelsForVariable(variable: OptimizationVariable): number[] {
  if (variable.categories && variable.categories.length > 0) {
    const parsed = variable.categories.map((item) => Number(item)).filter((v) => Number.isFinite(v));
    if (parsed.length === variable.categories.length) {
      return [...new Set(parsed)].sort((a, b) => a - b);
    }
  }
  const min = variable.min ?? 0;
  const max = variable.max ?? (min + 1);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const step = variable.step && variable.step > 0 ? variable.step : Math.max((hi - lo) / 4, 1);
  const levels: number[] = [];
  const maxSteps = 200;
  for (let idx = 0; idx <= maxSteps; idx++) {
    const val = Number((lo + idx * step).toFixed(6));
    if (val > hi + 1e-9) break;
    levels.push(val);
  }
  if (levels.length === 0 || Math.abs(levels[levels.length - 1]! - hi) > 1e-5) {
    levels.push(Number(hi.toFixed(6)));
  }
  return [...new Set(levels)].sort((a, b) => a - b);
}

export function encodeSearchSpace(variables: readonly OptimizationVariable[]): EncodedSearchSpace {
  const blocks: VariableEncodingBlock[] = [];
  let cursor = 0;

  for (const variable of variables) {
    if (variable.kind === "categorical") {
      const categories =
        variable.categories && variable.categories.length > 0
          ? [...variable.categories]
          : variable.categoryDescriptors
            ? Object.keys(variable.categoryDescriptors)
            : ["default"];

      const descriptorsMap = variable.categoryDescriptors;
      const descriptorKeySet = new Set<string>();
      if (descriptorsMap) {
        for (const cat of categories) {
          const entry = descriptorsMap[cat];
          if (entry) {
            for (const dKey of Object.keys(entry)) {
              if (Number.isFinite(entry[dKey])) descriptorKeySet.add(dKey);
            }
          }
        }
      }

      if (descriptorsMap && descriptorKeySet.size > 0) {
        const descriptorNames = [...descriptorKeySet].sort();
        const descriptorBounds = descriptorNames.map((dKey) => {
          const vals = categories
            .map((cat) => descriptorsMap[cat]?.[dKey])
            .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
          const min = vals.length ? Math.min(...vals) : 0;
          const max = vals.length ? Math.max(...vals) : 1;
          return { min, max };
        });
        blocks.push({
          variable,
          startIndex: cursor,
          dimension: descriptorNames.length,
          encodingMode: "edbo-descriptors",
          categories,
          descriptorNames,
          descriptorBounds,
        });
        cursor += descriptorNames.length;
      } else {
        const dim = Math.max(1, categories.length);
        blocks.push({
          variable,
          startIndex: cursor,
          dimension: dim,
          encodingMode: "gower-onehot",
          categories,
        });
        cursor += dim;
      }
    } else if (variable.kind === "discrete") {
      const levels = getDiscreteLevelsForVariable(variable);
      blocks.push({
        variable,
        startIndex: cursor,
        dimension: 1,
        encodingMode: "discrete-minmax",
        discreteNumericLevels: levels,
      });
      cursor += 1;
    } else {
      blocks.push({
        variable,
        startIndex: cursor,
        dimension: 1,
        encodingMode: "continuous-minmax",
      });
      cursor += 1;
    }
  }

  const encode = (inputs: Readonly<Record<string, number | string>>): number[] => {
    const vec = new Array<number>(cursor).fill(0);
    for (const block of blocks) {
      const raw = inputs[block.variable.key];
      if (block.encodingMode === "edbo-descriptors") {
        const cat = String(raw ?? block.categories?.[0] ?? "");
        const descRecord = block.variable.categoryDescriptors?.[cat];
        const names = block.descriptorNames!;
        const bounds = block.descriptorBounds!;
        // Scale by 1 / sqrt(K) so multi-descriptor categorical distance matches [0, 1] scale
        const scale = 1 / Math.sqrt(Math.max(1, names.length));
        for (let k = 0; k < names.length; k++) {
          const val = descRecord?.[names[k]!];
          const { min, max } = bounds[k]!;
          const norm =
            typeof val === "number" && Number.isFinite(val) && max > min
              ? (val - min) / (max - min)
              : 0.5;
          vec[block.startIndex + k] = Math.max(-0.25, Math.min(1.25, norm)) * scale;
        }
      } else if (block.encodingMode === "gower-onehot") {
        const categories = block.categories!;
        if (categories.length <= 1) {
          vec[block.startIndex] = 0;
        } else {
          const cat = String(raw ?? categories[0]);
          const idx = categories.findIndex((c) => c === cat || c.toLowerCase() === cat.toLowerCase());
          // 1 / sqrt(2) makes Euclidean distance between two distinct categories equal to 1.0
          const oneHotVal = 1 / Math.SQRT2;
          if (idx >= 0) {
            vec[block.startIndex + idx] = oneHotVal;
          } else {
            const uniform = oneHotVal / categories.length;
            for (let k = 0; k < categories.length; k++) vec[block.startIndex + k] = uniform;
          }
        }
      } else if (block.encodingMode === "discrete-minmax") {
        const levels = block.discreteNumericLevels!;
        const min = levels[0] ?? 0;
        const max = levels[levels.length - 1] ?? 1;
        const num = typeof raw === "number" ? raw : Number(raw ?? min);
        vec[block.startIndex] = max > min && Number.isFinite(num) ? (num - min) / (max - min) : 0.5;
      } else {
        const min = block.variable.min ?? 0;
        const max = block.variable.max ?? (min + 1);
        const lo = Math.min(min, max);
        const hi = Math.max(min, max);
        const num = typeof raw === "number" ? raw : Number(raw ?? lo);
        vec[block.startIndex] = hi > lo && Number.isFinite(num) ? (num - lo) / (hi - lo) : 0.5;
      }
    }
    return vec;
  };

  const conditionKey = (inputs: Readonly<Record<string, number | string>>): string =>
    variables
      .map((v) => {
        const val = inputs[v.key];
        if (v.kind === "categorical") return `${v.key}=${String(val ?? "")}`;
        const num = typeof val === "number" ? val : Number(val ?? 0);
        return `${v.key}=${Number.isFinite(num) ? Number(num.toFixed(4)) : String(val ?? "")}`;
      })
      .join("|");

  return {
    variables: [...variables],
    blocks,
    totalDimension: cursor,
    encode,
    conditionKey,
  };
}

// ============================================================================
// Safe Input Domain Constraint Evaluator (No eval / Function)
// ============================================================================

function evaluateLinearExpression(
  expr: string,
  inputs: Readonly<Record<string, number | string>>,
): number | null {
  const cleaned = expr.trim();
  if (!cleaned) return null;
  // Tokenize linear terms: [+-]? (\d+(\.\d+)?)? \*? identifier | [+-]? \d+(\.\d+)?
  const normalized = cleaned.replace(/\s+/g, "");
  const termRegex = /([+-]?)(?:(\d+(?:\.\d+)?)\*?)?([A-Za-z_][A-Za-z0-9_]*)|([+-]?\d+(?:\.\d+)?)/g;
  let total = 0;
  let matchedLength = 0;
  let match: RegExpExecArray | null;
  while ((match = termRegex.exec(normalized)) !== null) {
    if (match[0].length === 0) break;
    matchedLength += match[0].length;
    if (match[3] !== undefined) {
      const sign = match[1] === "-" ? -1 : 1;
      const coeff = match[2] !== undefined ? Number(match[2]) : 1;
      const varName = match[3];
      const rawVal = inputs[varName];
      const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal);
      if (!Number.isFinite(numVal)) return null;
      total += sign * coeff * numVal;
    } else if (match[4] !== undefined) {
      total += Number(match[4]);
    }
  }
  if (matchedLength !== normalized.length) return null;
  return total;
}

export function satisfiesKnownInputConstraints(
  inputs: Readonly<Record<string, number | string>>,
  constraints: readonly OptimizationConstraint[],
): boolean {
  for (const constraint of constraints) {
    if (constraint.kind === "forbidden_combination") {
      if (constraint.whenEquals && Object.keys(constraint.whenEquals).length > 0) {
        const allMatch = Object.entries(constraint.whenEquals).every(([k, forbiddenVal]) => {
          const actual = inputs[k];
          if (typeof forbiddenVal === "number" && typeof actual === "number") {
            return Math.abs(actual - forbiddenVal) <= 1e-6;
          }
          return String(actual ?? "") === String(forbiddenVal);
        });
        if (allMatch) return false;
      }
      // Optional compound expression check e.g. "base == KOtBu && temperatureC >= 100"
      if (constraint.expression && constraint.expression.includes("&&")) {
        const clauses = constraint.expression.split("&&").map((c) => c.trim());
        const allClauseMatch = clauses.every((clause) => {
          const cmp = clause.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
          if (!cmp) return false;
          const [, key, op, rhsRaw] = cmp;
          const actual = inputs[key!];
          const rhsClean = rhsRaw!.trim().replace(/^['"]|['"]$/g, "");
          const actualNum = typeof actual === "number" ? actual : Number(actual);
          const rhsNum = Number(rhsClean);
          if (Number.isFinite(actualNum) && Number.isFinite(rhsNum)) {
            if (op === "==") return Math.abs(actualNum - rhsNum) <= 1e-6;
            if (op === "!=") return Math.abs(actualNum - rhsNum) > 1e-6;
            if (op === ">=") return actualNum >= rhsNum - 1e-9;
            if (op === "<=") return actualNum <= rhsNum + 1e-9;
            if (op === ">") return actualNum > rhsNum;
            if (op === "<") return actualNum < rhsNum;
          }
          if (op === "==") return String(actual ?? "") === rhsClean;
          if (op === "!=") return String(actual ?? "") !== rhsClean;
          return false;
        });
        if (clauses.length > 0 && allClauseMatch) return false;
      }
    } else if (constraint.kind === "bound_sum") {
      const exprMatch = constraint.expression.match(/^(.+?)(<=|>=|<|>)(.+)$/);
      if (exprMatch) {
        const lhs = evaluateLinearExpression(exprMatch[1]!, inputs);
        const op = exprMatch[2]!;
        const rhs =
          constraint.threshold !== undefined && Number.isFinite(constraint.threshold)
            ? constraint.threshold
            : evaluateLinearExpression(exprMatch[3]!, inputs);
        if (lhs !== null && rhs !== null) {
          if (op === "<=" && !(lhs <= rhs + 1e-9)) return false;
          if (op === ">=" && !(lhs >= rhs - 1e-9)) return false;
          if (op === "<" && !(lhs < rhs - 1e-9)) return false;
          if (op === ">" && !(lhs > rhs + 1e-9)) return false;
        }
      } else if (constraint.threshold !== undefined && constraint.operator) {
        const lhs = evaluateLinearExpression(constraint.expression, inputs);
        if (lhs !== null) {
          if (constraint.operator === "<=" && !(lhs <= constraint.threshold + 1e-9)) return false;
          if (constraint.operator === ">=" && !(lhs >= constraint.threshold - 1e-9)) return false;
        }
      }
    }
  }
  return true;
}

// ============================================================================
// Candidate Pool Generation (Exact Grid + Stratified LHS + Local Refinement)
// ============================================================================

function getVariableCandidateLevels(variable: OptimizationVariable, continuousSteps: number): Array<number | string> {
  if (variable.kind === "categorical") {
    if (variable.categories && variable.categories.length > 0) return [...variable.categories];
    if (variable.categoryDescriptors) return Object.keys(variable.categoryDescriptors);
    return ["default"];
  }
  if (variable.kind === "discrete") {
    return getDiscreteLevelsForVariable(variable);
  }
  const min = variable.min ?? 0;
  const max = variable.max ?? (min + 1);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (hi <= lo) return [lo];
  if (variable.step && variable.step > 0) {
    const count = Math.floor((hi - lo) / variable.step);
    if (count >= 1 && count <= 40) {
      return getDiscreteLevelsForVariable(variable);
    }
  }
  const levels: number[] = [];
  const n = Math.max(3, continuousSteps);
  for (let i = 0; i < n; i++) {
    const val = lo + ((hi - lo) * i) / (n - 1);
    levels.push(Number(val.toFixed(4)));
  }
  return levels;
}

export function generateCandidatePool(options: {
  space: EncodedSearchSpace;
  constraints: readonly OptimizationConstraint[];
  observations: readonly OptimizationObservation[];
  rng: SeededRng;
  maxCandidates?: number;
}): Array<Record<string, number | string>> {
  const { space, constraints, observations, rng } = options;
  const maxCandidates = Math.max(32, Math.min(2400, options.maxCandidates ?? 720));
  const variables = space.variables;
  if (variables.length === 0) return [];

  const observedKeys = new Set(observations.map((obs) => space.conditionKey(obs.inputs)));

  const continuousCount = variables.filter((v) => v.kind === "continuous").length;
  const gridResolution = continuousCount <= 1 ? 25 : continuousCount === 2 ? 15 : continuousCount === 3 ? 9 : 5;
  const perVarLevels = variables.map((v) => getVariableCandidateLevels(v, gridResolution));
  const cartesianProductSize = perVarLevels.reduce((acc, lvls) => acc * Math.max(1, lvls.length), 1);

  const rawPool = new Map<string, Record<string, number | string>>();

  const tryAddCandidate = (cand: Record<string, number | string>, allowObserved = false): void => {
    if (!satisfiesKnownInputConstraints(cand, constraints)) return;
    const key = space.conditionKey(cand);
    if (!allowObserved && observedKeys.has(key)) return;
    if (!rawPool.has(key)) {
      rawPool.set(key, cand);
    }
  };

  if (cartesianProductSize <= maxCandidates * 2) {
    // Enumerate full Cartesian grid cleanly
    const current: Record<string, number | string> = {};
    const recurse = (depth: number): void => {
      if (depth === variables.length) {
        tryAddCandidate({ ...current });
        return;
      }
      const v = variables[depth]!;
      for (const lvl of perVarLevels[depth]!) {
        current[v.key] = lvl;
        recurse(depth + 1);
      }
    };
    recurse(0);
  }

  // Stratified Latin Hypercube Sampling across continuous/discrete/categorical variables
  const lhsSamples = Math.max(240, maxCandidates);
  const strataPerVar = variables.map((v) => {
    const indices = Array.from({ length: lhsSamples }, (_, i) => i);
    return { variable: v, order: rng.shuffle(indices) };
  });

  for (let s = 0; s < lhsSamples && rawPool.size < maxCandidates * 1.4; s++) {
    const cand: Record<string, number | string> = {};
    for (let d = 0; d < variables.length; d++) {
      const { variable, order } = strataPerVar[d]!;
      const u = (order[s]! + rng.nextUniform()) / lhsSamples;
      if (variable.kind === "categorical") {
        const cats = perVarLevels[d]!;
        cand[variable.key] = cats[Math.min(cats.length - 1, Math.floor(u * cats.length))]!;
      } else if (variable.kind === "discrete") {
        const lvls = perVarLevels[d] as number[];
        cand[variable.key] = lvls[Math.min(lvls.length - 1, Math.floor(u * lvls.length))]!;
      } else {
        const min = Math.min(variable.min ?? 0, variable.max ?? 1);
        const max = Math.max(variable.min ?? 0, variable.max ?? 1);
        let val = min + u * (max - min);
        if (variable.step && variable.step > 0) {
          val = min + Math.round((val - min) / variable.step) * variable.step;
          val = Math.max(min, Math.min(max, val));
        }
        cand[variable.key] = Number(val.toFixed(4));
      }
    }
    tryAddCandidate(cand);
  }

  // Local trust-region perturbations around top-performing & recent feasible observations
  const priorityKeys = new Set<string>();
  const feasibleObs = observations.filter((o) => o.feasible);
  if (feasibleObs.length > 0) {
    const sortedByOutputSum = [...feasibleObs].sort((a, b) => {
      const sumA = Object.values(a.outputs).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
      const sumB = Object.values(b.outputs).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
      return sumB - sumA;
    });
    const anchors = [
      ...sortedByOutputSum.slice(0, 6),
      ...feasibleObs.slice(-6),
    ];
    const localCount = Math.min(200, anchors.length * 16);
    for (let i = 0; i < localCount; i++) {
      const anchor = anchors[i % anchors.length]!;
      const cand: Record<string, number | string> = {};
      for (let d = 0; d < variables.length; d++) {
        const variable = variables[d]!;
        const baseVal = anchor.inputs[variable.key];
        if (variable.kind === "categorical") {
          const cats = perVarLevels[d]!;
          cand[variable.key] =
            rng.nextUniform() < 0.8 && baseVal !== undefined
              ? baseVal
              : cats[rng.nextInt(cats.length)]!;
        } else if (variable.kind === "discrete") {
          const lvls = perVarLevels[d] as number[];
          const curNum = typeof baseVal === "number" ? baseVal : Number(baseVal ?? lvls[0]);
          let bestIdx = 0;
          let bestDiff = Infinity;
          for (let k = 0; k < lvls.length; k++) {
            const diff = Math.abs(lvls[k]! - curNum);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestIdx = k;
            }
          }
          const delta = rng.nextInt(3) - 1;
          cand[variable.key] = lvls[Math.max(0, Math.min(lvls.length - 1, bestIdx + delta))]!;
        } else {
          const min = Math.min(variable.min ?? 0, variable.max ?? 1);
          const max = Math.max(variable.min ?? 0, variable.max ?? 1);
          const curNum = typeof baseVal === "number" ? baseVal : Number(baseVal ?? (min + max) / 2);
          const radius = (max - min) * (i % 3 === 0 ? 0.045 : i % 3 === 1 ? 0.10 : 0.20);
          let val = Math.max(min, Math.min(max, curNum + rng.nextNormal() * radius));
          if (variable.step && variable.step > 0) {
            val = min + Math.round((val - min) / variable.step) * variable.step;
            val = Math.max(min, Math.min(max, val));
          }
          cand[variable.key] = Number(val.toFixed(4));
        }
      }
      if (satisfiesKnownInputConstraints(cand, constraints)) {
        const key = space.conditionKey(cand);
        if (!observedKeys.has(key)) {
          rawPool.set(key, cand);
          priorityKeys.add(key);
        }
      }
    }
  }

  // If discrete grid was completely exhausted by observations, allow feasible grid points as fallback
  if (rawPool.size === 0) {
    const current: Record<string, number | string> = {};
    const recurse = (depth: number): void => {
      if (rawPool.size >= maxCandidates) return;
      if (depth === variables.length) {
        tryAddCandidate({ ...current }, true);
        return;
      }
      const v = variables[depth]!;
      for (const lvl of perVarLevels[depth]!) {
        current[v.key] = lvl;
        recurse(depth + 1);
      }
    };
    recurse(0);
  }

  if (rawPool.size <= maxCandidates) return [...rawPool.values()];
  const priorityItems: Array<Record<string, number | string>> = [];
  const otherItems: Array<Record<string, number | string>> = [];
  for (const [k, v] of rawPool.entries()) {
    if (priorityKeys.has(k)) priorityItems.push(v);
    else otherItems.push(v);
  }
  const keptPriority = priorityItems.slice(0, Math.floor(maxCandidates * 0.4));
  const remainingQuota = Math.max(0, maxCandidates - keptPriority.length);
  return [...keptPriority, ...rng.shuffle(otherItems).slice(0, remainingQuota)];
}

// ============================================================================
// Gaussian Process Surrogate (ARD Matérn 5/2, Matérn 3/2, RBF + Analytic LOO-R²)
// ============================================================================

export function evaluateKernel(
  x1: readonly number[],
  x2: readonly number[],
  lengthscales: readonly number[],
  kernel: KernelKind,
): number {
  let sqDist = 0;
  for (let d = 0; d < x1.length; d++) {
    const ell = Math.max(1e-3, lengthscales[d] ?? 0.5);
    const diff = (x1[d]! - x2[d]!) / ell;
    sqDist += diff * diff;
  }
  const r = Math.sqrt(Math.max(0, sqDist));
  if (kernel === "rbf") {
    return Math.exp(-0.5 * sqDist);
  }
  if (kernel === "matern32") {
    const s = Math.sqrt(3) * r;
    return (1 + s) * Math.exp(-s);
  }
  // Default: Matérn 5/2 (Doyle EDBO+ & Matter Lab standard)
  const s = Math.sqrt(5) * r;
  return (1 + s + (5 / 3) * sqDist) * Math.exp(-s);
}

function choleskyAdaptive(
  baseMatrix: readonly (readonly number[])[],
  initialNoiseVariance: number,
): { L: number[][]; effectiveNoise: number } {
  const n = baseMatrix.length;
  const jitters = [0, 1e-6, 1e-5, 1e-4, 1e-3, 1e-2, 5e-2, 2e-1];
  for (const extraJitter of jitters) {
    const noise = Math.max(1e-6, initialNoiseVariance) + extraJitter;
    const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    let failed = false;
    for (let i = 0; i < n; i++) {
      const rowI = L[i]!;
      const baseRow = baseMatrix[i]!;
      for (let j = 0; j <= i; j++) {
        const rowJ = L[j]!;
        let sum = baseRow[j]! + (i === j ? noise : 0);
        for (let k = 0; k < j; k++) {
          sum -= rowI[k]! * rowJ[k]!;
        }
        if (i === j) {
          if (!(sum > 1e-13) || !Number.isFinite(sum)) {
            failed = true;
            break;
          }
          rowI[j] = Math.sqrt(sum);
        } else {
          rowI[j] = sum / rowJ[j]!;
        }
      }
      if (failed) break;
    }
    if (!failed) {
      return { L, effectiveNoise: noise };
    }
  }
  // Diagonal fallback if matrix is completely degenerate
  const fallbackNoise = Math.max(1e-2, initialNoiseVariance);
  const diagL = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? Math.sqrt(1 + fallbackNoise) : 0)),
  );
  return { L: diagL, effectiveNoise: fallbackNoise };
}

function solveLowerTriangular(L: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = b.length;
  const x = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const row = L[i]!;
    let sum = b[i]!;
    for (let j = 0; j < i; j++) {
      sum -= row[j]! * x[j]!;
    }
    x[i] = sum / row[i]!;
  }
  return x;
}

function solveUpperTriangularTranspose(L: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = b.length;
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i]!;
    for (let j = i + 1; j < n; j++) {
      sum -= L[j]![i]! * x[j]!;
    }
    x[i] = sum / L[i]![i]!;
  }
  return x;
}

function invertLowerTriangular(L: readonly (readonly number[])[]): number[][] {
  const n = L.length;
  const inv = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let col = 0; col < n; col++) {
    const e = new Array<number>(n).fill(0);
    e[col] = 1;
    const sol = solveLowerTriangular(L, e);
    for (let row = col; row < n; row++) {
      inv[row]![col] = sol[row]!;
    }
  }
  return inv;
}

export interface TrainedGpModel {
  metric: string;
  kernel: KernelKind;
  X: number[][];
  yMean: number;
  yStd: number;
  lengthscales: number[];
  noiseVariance: number;
  leaveOneOutR2: number;
  L: number[][];
  alpha: number[];
  predict(xStar: readonly number[]): { mean: number; std: number; normMean: number; normVar: number; vVec: number[] };
  covarianceBetween(x1: readonly number[], v1: readonly number[], x2: readonly number[], v2: readonly number[]): number;
}

function estimateRelativeArdWeights(X: readonly (readonly number[])[], yNorm: readonly number[]): number[] {
  const n = X.length;
  const dim = X[0]?.length ?? 1;
  if (n < 4) return new Array<number>(dim).fill(1.0);

  const sensitivities = new Array<number>(dim).fill(1e-3);
  for (let d = 0; d < dim; d++) {
    let weightedSlopeSum = 0;
    let weightTotal = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = Math.abs(X[i]![d]! - X[j]![d]!);
        if (dx < 0.04) continue;
        let otherDistSq = 0;
        for (let k = 0; k < dim; k++) {
          if (k === d) continue;
          const dk = X[i]![k]! - X[j]![k]!;
          otherDistSq += dk * dk;
        }
        const proximityWeight = Math.exp(-2.0 * otherDistSq);
        const dy = Math.abs(yNorm[i]! - yNorm[j]!);
        weightedSlopeSum += proximityWeight * (dy / (dx + 0.1));
        weightTotal += proximityWeight;
      }
    }
    sensitivities[d] = weightTotal > 1e-6 ? Math.max(0.15, weightedSlopeSum / weightTotal) : 0.5;
  }

  // Geometric mean normalization: higher sensitivity -> shorter lengthscale
  const logMean =
    sensitivities.reduce((acc, val) => acc + Math.log(Math.max(1e-3, val)), 0) / Math.max(1, dim);
  const geoMean = Math.exp(logMean);
  return sensitivities.map((s) => {
    const ratio = geoMean / Math.max(1e-3, s);
    return Math.max(0.35, Math.min(2.6, Math.pow(ratio, 0.55)));
  });
}

export function trainGaussianProcessSurrogate(options: {
  metric: string;
  X: readonly (readonly number[])[];
  y: readonly number[];
  kernel: KernelKind;
  empiricalReplicateNoise?: number;
}): TrainedGpModel {
  const { metric, kernel } = options;
  const X = options.X.map((row) => [...row]);
  const n = X.length;
  const dim = X[0]?.length ?? 1;

  if (n === 0) {
    const defaultEll = new Array<number>(dim).fill(0.65);
    return {
      metric,
      kernel,
      X: [],
      yMean: 0,
      yStd: 1,
      lengthscales: defaultEll,
      noiseVariance: 0.01,
      leaveOneOutR2: 0,
      L: [],
      alpha: [],
      predict: () => ({ mean: 0, std: 1, normMean: 0, normVar: 1, vVec: [] }),
      covarianceBetween: (x1, _v1, x2) => evaluateKernel(x1, x2, defaultEll, kernel),
    };
  }

  const yMean = options.y.reduce((a, b) => a + b, 0) / n;
  const varianceRaw = options.y.reduce((acc, v) => acc + (v - yMean) * (v - yMean), 0) / n;
  const yStd = varianceRaw > 1e-12 ? Math.sqrt(varianceRaw) : 1.0;
  const yNorm = options.y.map((v) => (v - yMean) / yStd);

  if (n === 1 || varianceRaw <= 1e-12) {
    const defaultEll = new Array<number>(dim).fill(0.65);
    const noiseVariance = 1e-3;
    const K = X.map((xi) => X.map((xj) => evaluateKernel(xi, xj, defaultEll, kernel)));
    const { L, effectiveNoise } = choleskyAdaptive(K, noiseVariance);
    const alpha = solveUpperTriangularTranspose(L, solveLowerTriangular(L, yNorm));
    return {
      metric,
      kernel,
      X,
      yMean,
      yStd,
      lengthscales: defaultEll,
      noiseVariance: effectiveNoise,
      leaveOneOutR2: 0,
      L,
      alpha,
      predict(xStar) {
        const kStar = X.map((xi) => evaluateKernel(xi, xStar, defaultEll, kernel));
        const vVec = solveLowerTriangular(L, kStar);
        const normMean = kStar.reduce((acc, kv, idx) => acc + kv * alpha[idx]!, 0);
        const vDot = vVec.reduce((acc, vv) => acc + vv * vv, 0);
        const normVar = Math.max(1e-9, 1 - vDot);
        return {
          mean: yMean + normMean * yStd,
          std: Math.sqrt(normVar) * yStd,
          normMean,
          normVar,
          vVec,
        };
      },
      covarianceBetween(x1, v1, x2, v2) {
        const prior = evaluateKernel(x1, x2, defaultEll, kernel);
        let dotV = 0;
        for (let i = 0; i < v1.length; i++) dotV += v1[i]! * v2[i]!;
        return prior - dotV;
      },
    };
  }

  const ardBase = estimateRelativeArdWeights(X, yNorm);
  const dimScale = Math.sqrt(Math.max(1, dim) / 2);
  const scaleGrid = [0.24, 0.38, 0.58, 0.85, 1.25, 1.85];
  const baseRepNoise =
    options.empiricalReplicateNoise && options.empiricalReplicateNoise > 0
      ? Math.min(0.2, options.empiricalReplicateNoise / (yStd * yStd))
      : 1e-3;
  const noiseGrid = [...new Set([1e-4, 1e-3, 6e-3, 2.5e-2, Number(baseRepNoise.toFixed(6))])];

  let bestScore = -Infinity;
  let bestL: number[][] = [];
  let bestAlpha: number[] = [];
  let bestEll = ardBase.map((w) => w * 0.65 * dimScale);
  let bestNoise = 1e-3;
  let bestLooR2 = 0;

  const ssTot = yNorm.reduce((acc, val) => acc + val * val, 0); // mean of yNorm is 0, ssTot === n

  for (const globalScale of scaleGrid) {
    const candidateEll = ardBase.map((w) => Math.max(0.08, Math.min(4.5, w * globalScale * dimScale)));
    const K = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      K[i]![i] = 1.0;
      for (let j = 0; j < i; j++) {
        const kij = evaluateKernel(X[i]!, X[j]!, candidateEll, kernel);
        K[i]![j] = kij;
        K[j]![i] = kij;
      }
    }

    for (const candNoise of noiseGrid) {
      const { L, effectiveNoise } = choleskyAdaptive(K, candNoise);
      const ly = solveLowerTriangular(L, yNorm);
      const alpha = solveUpperTriangularTranspose(L, ly);

      // Log Marginal Likelihood: -0.5 * y^T K^-1 y - sum(log(diag(L)))
      const dataFit = -0.5 * ly.reduce((acc, v) => acc + v * v, 0);
      let logDetHalf = 0;
      for (let i = 0; i < n; i++) logDetHalf += Math.log(L[i]![i]!);
      const logMarginalLikelihood = dataFit - logDetHalf;

      // Exact Analytic Leave-One-Out CV via Rasmussen & Williams Eq. 5.12
      let looR2 = 0;
      if (n >= 3 && ssTot > 1e-12) {
        const Linv = invertLowerTriangular(L);
        let ssRes = 0;
        for (let i = 0; i < n; i++) {
          let kInvDiag = 0;
          for (let r = i; r < n; r++) {
            const val = Linv[r]![i]!;
            kInvDiag += val * val;
          }
          const looResidual = kInvDiag > 1e-12 ? alpha[i]! / kInvDiag : yNorm[i]!;
          ssRes += looResidual * looResidual;
        }
        looR2 = Math.max(-1, Math.min(1, 1 - ssRes / ssTot));
      }

      // Combined Empirical Bayes + log-normal lengthscale prior + LOO predictive score
      const ellPrior = -0.35 * Math.pow(Math.log(globalScale / 0.55), 2);
      const score = logMarginalLikelihood + ellPrior + (n >= 5 ? 0.45 * n * looR2 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestL = L;
        bestAlpha = alpha;
        bestEll = candidateEll;
        bestNoise = effectiveNoise;
        bestLooR2 = Number(looR2.toFixed(4));
      }
    }
  }

  return {
    metric,
    kernel,
    X,
    yMean,
    yStd,
    lengthscales: bestEll,
    noiseVariance: Number(bestNoise.toFixed(6)),
    leaveOneOutR2: bestLooR2,
    L: bestL,
    alpha: bestAlpha,
    predict(xStar: readonly number[]) {
      const kStar = X.map((xi) => evaluateKernel(xi, xStar, bestEll, kernel));
      const vVec = solveLowerTriangular(bestL, kStar);
      let normMean = 0;
      for (let i = 0; i < n; i++) normMean += kStar[i]! * bestAlpha[i]!;
      let vDot = 0;
      for (let i = 0; i < n; i++) vDot += vVec[i]! * vVec[i]!;
      const normVar = Math.max(1e-9, 1 - vDot);
      return {
        mean: yMean + normMean * yStd,
        std: Math.sqrt(normVar) * yStd,
        normMean,
        normVar,
        vVec,
      };
    },
    covarianceBetween(x1, v1, x2, v2) {
      const prior = evaluateKernel(x1, x2, bestEll, kernel);
      let dotV = 0;
      for (let i = 0; i < v1.length; i++) dotV += v1[i]! * v2[i]!;
      return prior - dotV;
    },
  };
}

// ============================================================================
// Unknown Constraint Feasibility Probit GP Classifier (Atlas Style)
// ============================================================================

export interface FeasibilityClassifier {
  hasInfeasibleObservations: boolean;
  predictProbability(
    xStar: readonly number[],
    objectivePredictions: Readonly<Record<string, { mean: number; std: number }>>,
  ): number;
}

export function trainFeasibilityGpClassifier(options: {
  space: EncodedSearchSpace;
  observations: readonly OptimizationObservation[];
  constraints: readonly OptimizationConstraint[];
  kernel: KernelKind;
}): FeasibilityClassifier {
  const { space, observations, constraints, kernel } = options;
  const outputConstraints = constraints.filter(
    (c) => c.kind === "output_threshold" && c.metric && c.threshold !== undefined,
  );
  const hasInfeasible = observations.some((o) => !o.feasible);

  // Group observations by conditionKey to form latent targets in [-2.2, +2.2]
  let latentGp: TrainedGpModel | null = null;
  if (hasInfeasible && observations.length >= 2) {
    const grouped = new Map<string, { x: number[]; feasibleVotes: number; total: number }>();
    for (const obs of observations) {
      const key = space.conditionKey(obs.inputs);
      const existing = grouped.get(key);
      if (existing) {
        existing.feasibleVotes += obs.feasible ? 1 : 0;
        existing.total += 1;
      } else {
        grouped.set(key, {
          x: space.encode(obs.inputs),
          feasibleVotes: obs.feasible ? 1 : 0,
          total: 1,
        });
      }
    }
    const X: number[][] = [];
    const yLatent: number[] = [];
    for (const item of grouped.values()) {
      const rate = item.feasibleVotes / item.total;
      // Map 1.0 -> +2.1 (Phi(2.1) ≈ 0.982), 0.0 -> -2.1 (Phi(-2.1) ≈ 0.018)
      X.push(item.x);
      yLatent.push((rate - 0.5) * 4.2);
    }
    if (X.length >= 2) {
      latentGp = trainGaussianProcessSurrogate({
        metric: "__feasibility_latent__",
        X,
        y: yLatent,
        kernel,
      });
    }
  }

  return {
    hasInfeasibleObservations: hasInfeasible,
    predictProbability(xStar, objectivePredictions) {
      let prob = 1.0;
      if (latentGp) {
        const { mean, std } = latentGp.predict(xStar);
        // MacKay / Rasmussen & Williams Eq. 3.82 Probit GP marginalization
        const denom = Math.sqrt(1 + (Math.PI / 8) * std * std);
        prob *= normalCdf(mean / denom);
      } else if (hasInfeasible && observations.length === 1) {
        prob *= 0.5;
      }

      for (const c of outputConstraints) {
        const pred = objectivePredictions[c.metric!];
        if (!pred) continue;
        const tau = c.threshold!;
        const sigma = Math.max(1e-6, pred.std);
        const op = c.operator ?? ">=";
        const tailProb =
          op === ">=" ? normalCdf((pred.mean - tau) / sigma) : normalCdf((tau - pred.mean) / sigma);
        prob *= tailProb;
      }

      return Math.max(0.001, Math.min(1.0, Number(prob.toFixed(4))));
    },
  };
}

// ============================================================================
// Exact Non-Dominated Pareto Sorting & 1D / 2D / 3D / M-D Hypervolume
// ============================================================================

function toMaximizedVector(
  outputs: Readonly<Record<string, number>>,
  objectives: readonly OptimizationObjective[],
): number[] | null {
  const u = new Array<number>(objectives.length);
  for (let m = 0; m < objectives.length; m++) {
    const obj = objectives[m]!;
    const raw = outputs[obj.metric];
    if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
    u[m] = obj.direction === "maximize" ? raw : -raw;
  }
  return u;
}

export function deriveReferencePointMaximized(
  maximizedPoints: readonly (readonly number[])[],
  objectives: readonly OptimizationObjective[],
  explicitReference?: Readonly<Record<string, number>>,
): number[] {
  return objectives.map((obj, m) => {
    const sign = obj.direction === "maximize" ? 1 : -1;
    if (explicitReference && Number.isFinite(explicitReference[obj.metric])) {
      return sign * explicitReference[obj.metric]!;
    }
    if (obj.referenceThreshold !== undefined && Number.isFinite(obj.referenceThreshold)) {
      return sign * obj.referenceThreshold;
    }
    const vals = maximizedPoints.map((p) => p[m]!);
    const minU = vals.length > 0 ? Math.min(...vals) : 0;
    const maxU = vals.length > 0 ? Math.max(...vals) : 1;

    // Invariant natural physical anchors for reaction yield/selectivity (%) and duration (min)
    const isPercent =
      obj.unit === "%" || /pct|percent|yield|selectivity|conversion|purity/i.test(obj.metric);
    if (obj.direction === "maximize" && isPercent && minU >= 0) {
      return 0;
    }
    const isDurationMin =
      obj.unit === "min" || /time|duration/i.test(obj.metric);
    if (obj.direction === "minimize" && isDurationMin && minU >= -240 && maxU <= 0) {
      return -240;
    }

    const span = Math.max(1.0, maxU - minU);
    return minU - 0.15 * span;
  });
}

function computeExact2DHypervolume(points: readonly (readonly number[])[], ref: readonly number[]): number {
  const r0 = ref[0]!;
  const r1 = ref[1]!;
  const valid = points.filter((p) => p[0]! > r0 && p[1]! > r1);
  if (valid.length === 0) return 0;

  const sorted = [...valid].sort((a, b) => (b[0]! !== a[0]! ? b[0]! - a[0]! : b[1]! - a[1]!));
  let maxY = r1;
  let hv = 0;
  for (const p of sorted) {
    if (p[1]! > maxY) {
      hv += (p[0]! - r0) * (p[1]! - maxY);
      maxY = p[1]!;
    }
  }
  return hv;
}

function computeExact3DHypervolume(points: readonly (readonly number[])[], ref: readonly number[]): number {
  const r0 = ref[0]!;
  const r1 = ref[1]!;
  const r2 = ref[2]!;
  const valid = points.filter((p) => p[0]! > r0 && p[1]! > r1 && p[2]! > r2);
  if (valid.length === 0) return 0;

  const zValues = [...new Set(valid.map((p) => p[2]!))].sort((a, b) => b - a);
  let hv = 0;
  for (let s = 0; s < zValues.length; s++) {
    const zTop = zValues[s]!;
    const zBottom = s + 1 < zValues.length ? zValues[s + 1]! : r2;
    const thickness = zTop - zBottom;
    if (thickness <= 0) continue;
    const slice2D = valid.filter((p) => p[2]! >= zTop);
    hv += thickness * computeExact2DHypervolume(slice2D, [r0, r1]);
  }
  return hv;
}

export function computeDominatedHypervolumeMaximized(
  points: readonly (readonly number[])[],
  ref: readonly number[],
): number {
  const m = ref.length;
  if (m === 0 || points.length === 0) return 0;
  if (m === 1) {
    const r0 = ref[0]!;
    let best = r0;
    for (const p of points) {
      if (p[0]! > best) best = p[0]!;
    }
    return Math.max(0, best - r0);
  }
  if (m === 2) {
    return computeExact2DHypervolume(points, ref);
  }
  if (m === 3) {
    return computeExact3DHypervolume(points, ref);
  }

  // M >= 4: Deterministic Halton low-discrepancy quasi-Monte Carlo integration
  const valid = points.filter((p) => p.every((val, idx) => val > ref[idx]!));
  if (valid.length === 0) return 0;
  const upper = ref.map((r, idx) => Math.max(r + 1e-9, ...valid.map((p) => p[idx]!)));
  let boxVol = 1;
  for (let d = 0; d < m; d++) boxVol *= upper[d]! - ref[d]!;
  if (!(boxVol > 0)) return 0;

  const primes = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29];
  const halton = (index: number, base: number): number => {
    let result = 0;
    let f = 1 / base;
    let i = index;
    while (i > 0) {
      result += f * (i % base);
      i = Math.floor(i / base);
      f /= base;
    }
    return result;
  };

  const numSamples = 2048;
  let dominatedCount = 0;
  const probe = new Array<number>(m);
  for (let s = 1; s <= numSamples; s++) {
    for (let d = 0; d < m; d++) {
      const u = halton(s, primes[d % primes.length]!);
      probe[d] = ref[d]! + u * (upper[d]! - ref[d]!);
    }
    const isDominated = valid.some((pt) => {
      for (let d = 0; d < m; d++) {
        if (pt[d]! < probe[d]!) return false;
      }
      return true;
    });
    if (isDominated) dominatedCount++;
  }
  return boxVol * (dominatedCount / numSamples);
}

export function filterNonDominatedVectors(points: readonly (readonly number[])[]): number[][] {
  const pareto: number[][] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    let dominated = false;
    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      const q = points[j]!;
      let allGe = true;
      let anyGt = false;
      for (let m = 0; m < p.length; m++) {
        if (q[m]! < p[m]! - 1e-12) {
          allGe = false;
          break;
        }
        if (q[m]! > p[m]! + 1e-12) {
          anyGt = true;
        }
      }
      if (allGe && anyGt) {
        dominated = true;
        break;
      }
      // Deduplicate identical vectors keeping earlier index
      if (allGe && !anyGt && j < i) {
        dominated = true;
        break;
      }
    }
    if (!dominated) pareto.push([...p]);
  }
  return pareto;
}

export function computeParetoFrontAndHypervolume(
  observations: readonly OptimizationObservation[],
  objectives: readonly OptimizationObjective[],
  options?: { referencePoint?: Readonly<Record<string, number>> },
): {
  paretoObservationIds: string[];
  hypervolume: number;
  referencePointMaximized: number[];
  paretoMaximizedVectors: number[][];
} {
  if (objectives.length === 0) {
    return {
      paretoObservationIds: [],
      hypervolume: 0,
      referencePointMaximized: [],
      paretoMaximizedVectors: [],
    };
  }

  const feasibleEntries: Array<{ id: string; vec: number[] }> = [];
  for (const obs of observations) {
    if (!obs.feasible) continue;
    const vec = toMaximizedVector(obs.outputs, objectives);
    if (vec) feasibleEntries.push({ id: obs.observationId, vec });
  }

  const ref = deriveReferencePointMaximized(
    feasibleEntries.map((e) => e.vec),
    objectives,
    options?.referencePoint,
  );

  if (feasibleEntries.length === 0) {
    return {
      paretoObservationIds: [],
      hypervolume: 0,
      referencePointMaximized: ref,
      paretoMaximizedVectors: [],
    };
  }

  const paretoObservationIds: string[] = [];
  const paretoVectors: number[][] = [];

  for (let i = 0; i < feasibleEntries.length; i++) {
    const p = feasibleEntries[i]!;
    const dominated = feasibleEntries.some((q, j) => {
      if (i === j) return false;
      let allGe = true;
      let anyGt = false;
      for (let m = 0; m < objectives.length; m++) {
        if (q.vec[m]! < p.vec[m]! - 1e-12) {
          allGe = false;
          break;
        }
        if (q.vec[m]! > p.vec[m]! + 1e-12) {
          anyGt = true;
        }
      }
      return allGe && anyGt;
    });
    if (!dominated) {
      paretoObservationIds.push(p.id);
      paretoVectors.push(p.vec);
    }
  }

  const nonDomUnique = filterNonDominatedVectors(paretoVectors);
  const hv = computeDominatedHypervolumeMaximized(nonDomUnique, ref);

  return {
    paretoObservationIds,
    hypervolume: Number(hv.toFixed(6)),
    referencePointMaximized: ref,
    paretoMaximizedVectors: nonDomUnique,
  };
}

// ============================================================================
// Exact 2D Box-Decomposition EHVI & Monte Carlo M-D q-EHVI
// ============================================================================

export function computeExact2DBoxEhvi(
  pareto2D: readonly (readonly number[])[],
  ref: readonly [number, number],
  mean: readonly [number, number],
  std: readonly [number, number],
): number {
  const r0 = ref[0];
  const r1 = ref[1];
  const validFront = filterNonDominatedVectors(
    pareto2D.filter((p) => p[0]! > r0 && p[1]! > r1),
  ).sort((a, b) => a[0]! - b[0]!);
  // Since sorted ascending by u0 and non-dominated, u1 is strictly descending:
  // r0 < p[0][0] < p[1][0] < ... < p[K-1][0], and p[0][1] > p[1][1] > ... > p[K-1][1] > r1

  const kCount = validFront.length;
  if (kCount === 0) {
    return (
      expectedImprovementAbove(mean[0], std[0], r0) *
      expectedImprovementAbove(mean[1], std[1], r1)
    );
  }

  let ehvi = 0;
  for (let j = 0; j <= kCount; j++) {
    const xLeft = j === 0 ? r0 : validFront[j - 1]![0]!;
    const xRight = j < kCount ? validFront[j]![0]! : null;
    const hFloor = j < kCount ? validFront[j]![1]! : r1;

    const eiLeft = expectedImprovementAbove(mean[0], std[0], xLeft);
    const eiRight = xRight !== null ? expectedImprovementAbove(mean[0], std[0], xRight) : 0;
    const stripExpectedWidth = Math.max(0, eiLeft - eiRight);
    const stripExpectedHeight = expectedImprovementAbove(mean[1], std[1], hFloor);

    ehvi += stripExpectedWidth * stripExpectedHeight;
  }
  return Math.max(0, ehvi);
}

// ============================================================================
// 2D Experimental Interaction Surface
// ============================================================================

export function computeInteractionSurface2D(options: {
  space: EncodedSearchSpace;
  gpModel: TrainedGpModel;
  anchorInputs: Readonly<Record<string, number | string>>;
  factorX?: string;
  factorY?: string;
  gridSize?: number;
}): InteractionSurface2D | undefined {
  const { space, gpModel, anchorInputs } = options;
  if (space.variables.length < 2) return undefined;

  // Pick top 2 variables by relevance (shortest average ARD lengthscale) if unspecified
  const rankedVars = space.blocks
    .map((block) => {
      let sumEll = 0;
      for (let k = 0; k < block.dimension; k++) {
        sumEll += gpModel.lengthscales[block.startIndex + k] ?? 1.0;
      }
      return { key: block.variable.key, avgEll: sumEll / Math.max(1, block.dimension) };
    })
    .sort((a, b) => a.avgEll - b.avgEll);

  const keyX =
    options.factorX && space.variables.some((v) => v.key === options.factorX)
      ? options.factorX
      : rankedVars[0]!.key;
  const fallbackY = rankedVars.find((r) => r.key !== keyX)?.key ?? space.variables[1]!.key;
  const keyY =
    options.factorY &&
    options.factorY !== keyX &&
    space.variables.some((v) => v.key === options.factorY)
      ? options.factorY
      : fallbackY;

  const varX = space.variables.find((v) => v.key === keyX)!;
  const varY = space.variables.find((v) => v.key === keyY)!;
  const res = Math.max(5, Math.min(25, options.gridSize ?? 13));

  const xGrid = getVariableCandidateLevels(varX, res);
  const yGrid = getVariableCandidateLevels(varY, res);

  const meanMatrix: number[][] = [];
  const stdMatrix: number[][] = [];

  for (let yi = 0; yi < yGrid.length; yi++) {
    const meanRow: number[] = [];
    const stdRow: number[] = [];
    for (let xi = 0; xi < xGrid.length; xi++) {
      const probe: Record<string, number | string> = {
        ...anchorInputs,
        [keyX]: xGrid[xi]!,
        [keyY]: yGrid[yi]!,
      };
      const encoded = space.encode(probe);
      const pred = gpModel.predict(encoded);
      meanRow.push(Number(pred.mean.toFixed(4)));
      stdRow.push(Number(pred.std.toFixed(4)));
    }
    meanMatrix.push(meanRow);
    stdMatrix.push(stdRow);
  }

  return {
    factorX: keyX,
    factorY: keyY,
    objectiveMetric: gpModel.metric,
    xGrid,
    yGrid,
    meanMatrix,
    stdMatrix,
  };
}

// ============================================================================
// Main Ask-Tell Multi-Objective Bayesian Optimization Campaign Runner
// ============================================================================

interface CandidateEvaluation {
  inputs: Record<string, number | string>;
  xEncoded: number[];
  feasibilityProb: number;
  perObjective: Array<{
    mean: number;
    std: number;
    maxMean: number;
    normMean: number;
    normVar: number;
    vVec: number[];
  }>;
  scalarNormMean: number;
  scalarNormStd: number;
}

export function runBayesianOptimizationCampaign(
  draft: OptimizationCampaignDraft,
): OptimizationCampaignPayload {
  const warnings = [...(draft.warnings ?? [])];
  const seed = draft.seed ?? 20260601;
  const rng = createSeededRng(seed);
  const batchSize = Math.max(1, Math.min(32, Math.trunc(draft.batchSize || 4)));

  if (draft.variables.length === 0) {
    throw new Error("贝叶斯优化需要至少 1 个实验输入变量 (OptimizationVariable)。");
  }
  if (draft.objectives.length === 0) {
    throw new Error("贝叶斯优化需要至少 1 个优化目标指标 (OptimizationObjective)。");
  }

  const space = encodeSearchSpace(draft.variables);
  const paretoResult = computeParetoFrontAndHypervolume(draft.observations, draft.objectives);

  // Aggregate replicate feasible observations by conditionKey per objective
  const feasibleObs = draft.observations.filter((obs) =>
    obs.feasible &&
    draft.objectives.every((obj) => Number.isFinite(obs.outputs[obj.metric])),
  );

  const conditionBuckets = new Map<
    string,
    { inputs: Record<string, number | string>; x: number[]; rows: OptimizationObservation[] }
  >();
  for (const obs of feasibleObs) {
    const key = space.conditionKey(obs.inputs);
    const bucket = conditionBuckets.get(key);
    if (bucket) {
      bucket.rows.push(obs);
    } else {
      conditionBuckets.set(key, {
        inputs: { ...obs.inputs },
        x: space.encode(obs.inputs),
        rows: [obs],
      });
    }
  }
  const aggregatedTraining = [...conditionBuckets.values()];

  if (aggregatedTraining.length < 3) {
    warnings.push(
      `当前有效可行实验条件为 ${aggregatedTraining.length} 组（建议 >= 4 组），GP 模型处于初始先验探索阶段。`,
    );
  }

  // Train independent ARD GP surrogate per objective
  const gpModels: TrainedGpModel[] = draft.objectives.map((obj) => {
    const X = aggregatedTraining.map((b) => b.x);
    const y = aggregatedTraining.map((b) => {
      const vals = b.rows.map((r) => r.outputs[obj.metric]!);
      return vals.reduce((s, v) => s + v, 0) / vals.length;
    });
    let repVarSum = 0;
    let repGroups = 0;
    for (const b of aggregatedTraining) {
      if (b.rows.length >= 2) {
        const vals = b.rows.map((r) => r.outputs[obj.metric]!);
        const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
        const v = vals.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (vals.length - 1);
        repVarSum += v;
        repGroups++;
      }
    }
    return trainGaussianProcessSurrogate({
      metric: obj.metric,
      X,
      y,
      kernel: draft.kernel,
      empiricalReplicateNoise: repGroups > 0 ? repVarSum / repGroups : undefined,
    });
  });

  // Train unknown-constraint Probit GP Feasibility Classifier
  const feasibilityClassifier = trainFeasibilityGpClassifier({
    space,
    observations: draft.observations,
    constraints: draft.constraints,
    kernel: draft.kernel,
  });

  // Generate candidate pool respecting known constraints
  const candidateInputsList = generateCandidatePool({
    space,
    constraints: draft.constraints,
    observations: draft.observations,
    rng,
    maxCandidates: draft.candidatePoolLimit ?? 720,
  });

  const weightSum = Math.max(
    1e-9,
    draft.objectives.reduce((acc, o) => acc + Math.max(1e-6, o.weight), 0),
  );
  const normWeights = draft.objectives.map((o) => Math.max(1e-6, o.weight) / weightSum);

  // Best observed normalized scalarized target f*
  let bestObservedScalarNorm = -Infinity;
  let bestAnchorInputs: Record<string, number | string> =
    candidateInputsList[0] ??
    Object.fromEntries(
      draft.variables.map((v) => [
        v.key,
        v.kind === "categorical" ? (v.categories?.[0] ?? "") : (v.min ?? 0),
      ]),
    );

  for (const b of aggregatedTraining) {
    let score = 0;
    for (let m = 0; m < draft.objectives.length; m++) {
      const obj = draft.objectives[m]!;
      const model = gpModels[m]!;
      const avgRaw =
        b.rows.reduce((s, r) => s + r.outputs[obj.metric]!, 0) / b.rows.length;
      const dirSign = obj.direction === "maximize" ? 1 : -1;
      const z = ((avgRaw - model.yMean) / model.yStd) * dirSign;
      score += normWeights[m]! * z;
    }
    if (score > bestObservedScalarNorm) {
      bestObservedScalarNorm = score;
      bestAnchorInputs = b.inputs;
    }
  }
  if (!Number.isFinite(bestObservedScalarNorm)) {
    bestObservedScalarNorm = 0;
  }

  // Evaluate candidate pool posteriors
  const candidates: CandidateEvaluation[] = candidateInputsList.map((inputs) => {
    const xEncoded = space.encode(inputs);
    const predMap: Record<string, { mean: number; std: number }> = {};
    let scalarNormMean = 0;
    let scalarNormVar = 0;

    const perObjective = draft.objectives.map((obj, m) => {
      const model = gpModels[m]!;
      const pred = model.predict(xEncoded);
      predMap[obj.metric] = { mean: pred.mean, std: pred.std };
      const dirSign = obj.direction === "maximize" ? 1 : -1;
      const orientedNormMean = pred.normMean * dirSign;
      scalarNormMean += normWeights[m]! * orientedNormMean;
      scalarNormVar += normWeights[m]! * normWeights[m]! * pred.normVar;
      return {
        mean: pred.mean,
        std: pred.std,
        maxMean: pred.mean * dirSign,
        normMean: orientedNormMean,
        normVar: pred.normVar,
        vVec: [...pred.vVec],
      };
    });

    const feasibilityProb = feasibilityClassifier.predictProbability(xEncoded, predMap);
    return {
      inputs,
      xEncoded,
      feasibilityProb,
      perObjective,
      scalarNormMean,
      scalarNormStd: Math.sqrt(Math.max(1e-9, scalarNormVar)),
    };
  });

  // Track fantasy variance conditioned on already-picked batch items (Kriging Believer)
  const workingNormVars = candidates.map((c) => c.perObjective.map((p) => p.normVar));
  const fantasyProjectionRows: Array<Array<{ x: number[]; v: number[]; denom: number }>> =
    draft.objectives.map(() => []);

  const conditionVarianceOnPicked = (pickedIdx: number): void => {
    const picked = candidates[pickedIdx]!;
    for (let m = 0; m < draft.objectives.length; m++) {
      const model = gpModels[m]!;
      const pickedBaseV = picked.perObjective[m]!.vVec;
      const prevRows = fantasyProjectionRows[m]!;

      // Compute fantasy augmentation vector for picked candidate
      const extraCoords: number[] = [];
      let curVar = picked.perObjective[m]!.normVar;
      for (const fRow of prevRows) {
        let dotPrev = 0;
        for (let k = 0; k < pickedBaseV.length; k++) dotPrev += fRow.v[k]! * pickedBaseV[k]!;
        const covPrior = evaluateKernel(fRow.x, picked.xEncoded, model.lengthscales, model.kernel);
        const proj = (covPrior - dotPrev) / fRow.denom;
        extraCoords.push(proj);
        curVar -= proj * proj;
      }
      const denom = Math.sqrt(Math.max(1e-6, curVar + model.noiseVariance));

      // Update every candidate's posterior variance via Rank-1 Cholesky projection
      for (let ci = 0; ci < candidates.length; ci++) {
        const cand = candidates[ci]!;
        let dotBase = 0;
        const candV = cand.perObjective[m]!.vVec;
        for (let k = 0; k < pickedBaseV.length; k++) dotBase += pickedBaseV[k]! * candV[k]!;
        let residualCov =
          evaluateKernel(picked.xEncoded, cand.xEncoded, model.lengthscales, model.kernel) - dotBase;

        // Subtract earlier fantasy projections
        for (let fi = 0; fi < prevRows.length; fi++) {
          const fRow = prevRows[fi]!;
          let fDot = 0;
          for (let k = 0; k < fRow.v.length; k++) fDot += fRow.v[k]! * candV[k]!;
          const cProj =
            (evaluateKernel(fRow.x, cand.xEncoded, model.lengthscales, model.kernel) - fDot) /
            fRow.denom;
          residualCov -= extraCoords[fi]! * cProj;
        }
        const wNew = residualCov / denom;
        workingNormVars[ci]![m] = Math.max(1e-9, workingNormVars[ci]![m]! - wNew * wNew);
      }

      prevRows.push({ x: picked.xEncoded, v: pickedBaseV, denom });
    }
  };

  // Pre-generate antithetic normal draws for M >= 3 q-EHVI
  const mcSamplesCount = 96;
  const mcNormalDraws: number[][] = [];
  if (draft.acquisition === "qehvi" && draft.objectives.length >= 3) {
    for (let s = 0; s < mcSamplesCount / 2; s++) {
      const z = draft.objectives.map(() => rng.nextNormal());
      mcNormalDraws.push(z);
      mcNormalDraws.push(z.map((v) => -v));
    }
  }

  let workingParetoFront = paretoResult.paretoMaximizedVectors.map((v) => [...v]);
  let workingBaseHv = paretoResult.hypervolume;
  const refMax = paretoResult.referencePointMaximized;

  const selectedIndices: number[] = [];
  const selectedSet = new Set<number>();
  const recommendations: OptimizationRecommendation[] = [];
  const maxRoundSoFar = draft.observations.reduce((mx, o) => Math.max(mx, o.roundNumber), 0);
  const nextRound = maxRoundSoFar + 1;

  const targetCount = Math.min(batchSize, candidates.length);

  for (let slot = 0; slot < targetCount; slot++) {
    let bestIdx = -1;
    let bestAcq = -Infinity;
    let bestEiVal = 0;
    let bestParetoScore: number | undefined;
    let bestExplorationRatio = 0.5;

    // For Thompson Sampling (ts), sample low-rank correlated posterior GP draw for this batch slot
    let tsObjectiveDraws: number[][] | null = null;
    if (draft.acquisition === "ts" && candidates.length > 0) {
      // Nyström / Pivot Cholesky correlated GP posterior sample across all candidates
      const pivotCount = Math.min(48, candidates.length);
      const pivotIndices = rng.shuffle(Array.from({ length: candidates.length }, (_, i) => i)).slice(
        0,
        pivotCount,
      );
      tsObjectiveDraws = draft.objectives.map((_obj, m) => {
        const model = gpModels[m]!;
        const covPivots = pivotIndices.map((pi, r) =>
          pivotIndices.map((pj, c) => {
            if (r > c) return 0; // symmetric fill below
            return model.covarianceBetween(
              candidates[pi]!.xEncoded,
              candidates[pi]!.perObjective[m]!.vVec,
              candidates[pj]!.xEncoded,
              candidates[pj]!.perObjective[m]!.vVec,
            );
          }),
        );
        for (let r = 0; r < pivotCount; r++) {
          for (let c = 0; c < r; c++) covPivots[r]![c] = covPivots[c]![r]!;
        }
        const { L: Lp } = choleskyAdaptive(covPivots, 1e-5);
        const zPivot = Array.from({ length: pivotCount }, () => rng.nextNormal());
        // Sample at pivots: f_piv = mu_piv + Lp * zPivot; project to all candidates via Lp^-1
        // Equivalent weights w = (Lp^T)^-1 zPivot so E[(Cross * w)(Cross * w)^T] = Cross (Lp Lp^T)^-1 Cross^T
        const wProj = solveUpperTriangularTranspose(Lp, zPivot);

        return candidates.map((cand, ci) => {
          let corrNoise = 0;
          const crossVec = new Array<number>(pivotCount);
          for (let p = 0; p < pivotCount; p++) {
            const pi = pivotIndices[p]!;
            const cov = model.covarianceBetween(
              cand.xEncoded,
              cand.perObjective[m]!.vVec,
              candidates[pi]!.xEncoded,
              candidates[pi]!.perObjective[m]!.vVec,
            );
            crossVec[p] = cov;
            corrNoise += cov * wProj[p]!;
          }
          const projLp = solveLowerTriangular(Lp, crossVec);
          const explainedVar = projLp.reduce((acc, v) => acc + v * v, 0);
          const residualVar = Math.max(0, workingNormVars[ci]![m]! - explainedVar);
          const drawNorm =
            cand.perObjective[m]!.normMean + corrNoise + Math.sqrt(residualVar) * rng.nextNormal();
          return drawNorm;
        });
      });
    }

    for (let ci = 0; ci < candidates.length; ci++) {
      if (selectedSet.has(ci)) continue;
      const cand = candidates[ci]!;
      const curNormVars = workingNormVars[ci]!;

      let curScalarVar = 0;
      for (let m = 0; m < draft.objectives.length; m++) {
        curScalarVar += normWeights[m]! * normWeights[m]! * curNormVars[m]!;
      }
      const curScalarStd = Math.sqrt(Math.max(1e-9, curScalarVar));
      const eiScalar =
        expectedImprovementAbove(cand.scalarNormMean, curScalarStd, bestObservedScalarNorm, 0.01) *
        cand.feasibilityProb;

      const exploitationMag = Math.max(0, cand.scalarNormMean - bestObservedScalarNorm + 0.5);
      const explorationMag = 1.96 * curScalarStd;
      const explorationRatio = Number(
        (explorationMag / Math.max(1e-6, exploitationMag + explorationMag)).toFixed(3),
      );

      let acqValue = 0;
      let paretoScore: number | undefined;

      if (aggregatedTraining.length === 0) {
        // Pure space-filling max-variance cold start
        acqValue = curScalarStd * cand.feasibilityProb;
      } else if (draft.acquisition === "ei") {
        acqValue = eiScalar;
      } else if (draft.acquisition === "ucb") {
        const kappa = 1.96;
        // Shift UCB positive for readable ranking while preserving exact ordering
        const rawUcb = cand.scalarNormMean + kappa * curScalarStd;
        acqValue = (rawUcb + 3.0) * cand.feasibilityProb;
      } else if (draft.acquisition === "active_learning") {
        let weightedStdSum = 0;
        for (let m = 0; m < draft.objectives.length; m++) {
          weightedStdSum += normWeights[m]! * Math.sqrt(curNormVars[m]!);
        }
        acqValue = weightedStdSum * cand.feasibilityProb;
      } else if (draft.acquisition === "ts") {
        let tsScalar = 0;
        for (let m = 0; m < draft.objectives.length; m++) {
          tsScalar += normWeights[m]! * tsObjectiveDraws![m]![ci]!;
        }
        acqValue = (tsScalar + 4.0) * cand.feasibilityProb;
      } else if (draft.acquisition === "qehvi") {
        const mCount = draft.objectives.length;
        if (mCount === 1) {
          const model0 = gpModels[0]!;
          const std0 = Math.sqrt(curNormVars[0]!) * model0.yStd;
          const ehvi1D = expectedImprovementAbove(
            cand.perObjective[0]!.maxMean,
            std0,
            Math.max(refMax[0]!, workingParetoFront[0]?.[0] ?? refMax[0]!),
          );
          paretoScore = ehvi1D * cand.feasibilityProb;
          acqValue = paretoScore;
        } else if (mCount === 2) {
          const std0 = Math.sqrt(curNormVars[0]!) * gpModels[0]!.yStd;
          const std1 = Math.sqrt(curNormVars[1]!) * gpModels[1]!.yStd;
          const ehvi2D = computeExact2DBoxEhvi(
            workingParetoFront,
            [refMax[0]!, refMax[1]!],
            [cand.perObjective[0]!.maxMean, cand.perObjective[1]!.maxMean],
            [std0, std1],
          );
          paretoScore = ehvi2D * cand.feasibilityProb;
          acqValue = paretoScore + 1e-6 * eiScalar;
        } else {
          const physStds = draft.objectives.map(
            (_o, m) => Math.sqrt(curNormVars[m]!) * gpModels[m]!.yStd,
          );
          // Fast upper-bound prune: if mu + 3.2*sigma is dominated by any existing Pareto point, EHVI ≈ 0
          const optimisticUpper = draft.objectives.map(
            (_o, m) => cand.perObjective[m]!.maxMean + 3.2 * physStds[m]!,
          );
          const upperDominatesRef = optimisticUpper.every((val, m) => val > refMax[m]!);
          const upperDominatedByFront = workingParetoFront.some((pf) =>
            pf.every((pfVal, m) => pfVal >= optimisticUpper[m]!),
          );
          if (!upperDominatesRef || upperDominatedByFront) {
            paretoScore = 0;
            acqValue = 1e-6 * eiScalar;
          } else {
            let hvGainSum = 0;
            for (const zVec of mcNormalDraws) {
              const drawPoint = draft.objectives.map(
                (_o, m) => cand.perObjective[m]!.maxMean + physStds[m]! * zVec[m]!,
              );
              let validDraw = true;
              for (let m = 0; m < mCount; m++) {
                if (drawPoint[m]! <= refMax[m]!) {
                  validDraw = false;
                  break;
                }
              }
              if (!validDraw) continue;
              // Fast dominance check: skip 3D HV recomputation if drawPoint is dominated by existing front
              let isDominated = false;
              for (let pi = 0; pi < workingParetoFront.length; pi++) {
                const pf = workingParetoFront[pi]!;
                let allGe = true;
                for (let m = 0; m < mCount; m++) {
                  if (pf[m]! < drawPoint[m]!) {
                    allGe = false;
                    break;
                  }
                }
                if (allGe) {
                  isDominated = true;
                  break;
                }
              }
              if (isDominated) continue;
              const augHv = computeDominatedHypervolumeMaximized(
                [...workingParetoFront, drawPoint],
                refMax,
              );
              hvGainSum += Math.max(0, augHv - workingBaseHv);
            }
            paretoScore = (hvGainSum / Math.max(1, mcNormalDraws.length)) * cand.feasibilityProb;
            acqValue = paretoScore + 1e-6 * eiScalar;
          }
        }
      }

      if (acqValue > bestAcq) {
        bestAcq = acqValue;
        bestIdx = ci;
        bestEiVal = eiScalar;
        bestParetoScore = paretoScore;
        bestExplorationRatio = explorationRatio;
      }
    }

    if (bestIdx < 0) break;
    selectedSet.add(bestIdx);
    selectedIndices.push(bestIdx);

    const chosen = candidates[bestIdx]!;
    const predictedMeans: Record<string, number> = {};
    const predictedStds: Record<string, number> = {};

    for (let m = 0; m < draft.objectives.length; m++) {
      const obj = draft.objectives[m]!;
      const physStd = Math.sqrt(workingNormVars[bestIdx]![m]!) * gpModels[m]!.yStd;
      predictedMeans[obj.metric] = Number(chosen.perObjective[m]!.mean.toFixed(3));
      predictedStds[obj.metric] = Number(physStd.toFixed(3));
    }

    const acqLabels: Record<AcquisitionFunctionID, string> = {
      ei: "EI 期望改进寻优",
      ts: "Thompson 后验采样并行探索",
      qehvi: "q-EHVI 多目标超体积增益",
      ucb: "UCB 置信上界平衡",
      active_learning: "主动学习全局不确定性消减",
    };

    const metricSummaries = draft.objectives
      .map((obj) => {
        const arrow = obj.direction === "maximize" ? "↑" : "↓";
        const u = obj.unit ?? "";
        return `${obj.label}${arrow} ${predictedMeans[obj.metric]}±${predictedStds[obj.metric]}${u}`;
      })
      .join("，");

    const feasNote =
      feasibilityClassifier.hasInfeasibleObservations ||
      draft.constraints.some((c) => c.kind === "output_threshold")
        ? `可行概率 ${(chosen.feasibilityProb * 100).toFixed(1)}%`
        : "满足全部已知域约束";

    recommendations.push({
      rank: slot + 1,
      candidateId: `cand-r${nextRound}-${String(slot + 1).padStart(2, "0")}`,
      inputs: { ...chosen.inputs },
      predictedMeans,
      predictedStds,
      feasibilityProbability: chosen.feasibilityProb,
      acquisitionValue: Number(Math.max(0, bestAcq).toFixed(6)),
      expectedImprovement: Number(Math.max(0, bestEiVal).toFixed(6)),
      ...(bestParetoScore !== undefined
        ? { paretoImprovementScore: Number(Math.max(0, bestParetoScore).toFixed(6)) }
        : {}),
      explorationRatio: bestExplorationRatio,
      rationale: `${acqLabels[draft.acquisition]} (批次 #${slot + 1}) · 预测 ${metricSummaries} · ${feasNote}（探索占比 ${(bestExplorationRatio * 100).toFixed(0)}%）。`,
    });

    // Update working GP variance (Kriging Believer) & fantasy Pareto front for batch slot > 1
    if (slot + 1 < targetCount) {
      conditionVarianceOnPicked(bestIdx);
      if (draft.acquisition === "qehvi") {
        const fantasyVec = chosen.perObjective.map((p) => p.maxMean);
        if (fantasyVec.every((val, m) => val > refMax[m]!)) {
          workingParetoFront = filterNonDominatedVectors([...workingParetoFront, fantasyVec]);
          workingBaseHv = computeDominatedHypervolumeMaximized(workingParetoFront, refMax);
        }
      }
    }
  }

  // Summarize diagnostics per variable & per objective
  const primaryGp = gpModels[0]!;
  const effectiveLengthscales: Record<string, number> = {};
  for (const block of space.blocks) {
    let sum = 0;
    for (let k = 0; k < block.dimension; k++) {
      sum += primaryGp.lengthscales[block.startIndex + k] ?? 1.0;
    }
    effectiveLengthscales[block.variable.key] = Number(
      (sum / Math.max(1, block.dimension)).toFixed(4),
    );
  }

  const leaveOneOutR2: Record<string, number> = {};
  for (const model of gpModels) {
    leaveOneOutR2[model.metric] = model.leaveOneOutR2;
  }

  const targetMetricForSurface =
    draft.interactionObjectiveMetric &&
    gpModels.some((m) => m.metric === draft.interactionObjectiveMetric)
      ? draft.interactionObjectiveMetric
      : primaryGp.metric;
  const surfaceGp = gpModels.find((m) => m.metric === targetMetricForSurface) ?? primaryGp;

  const interactionSurface = computeInteractionSurface2D({
    space,
    gpModel: surfaceGp,
    anchorInputs: bestAnchorInputs,
    factorX: draft.interactionFactorX,
    factorY: draft.interactionFactorY,
  });

  const executionMode = draft.engineExecutionModeOverride ?? "typescript-gp";
  const engineNote =
    draft.engineNoteOverride ??
    (draft.engine === "builtin-gp"
      ? `Illuminate 内置确定性 ARD-${draft.kernel.toUpperCase()} 高斯过程与 ${draft.acquisition.toUpperCase()} 采集引擎`
      : `TypeScript ARD-${draft.kernel.toUpperCase()} 确定性回退求解器（请求引擎: ${draft.engine}）`);

  const now = new Date().toISOString();

  return {
    campaignId: draft.campaignId,
    projectId: draft.projectId,
    ...(draft.experimentId ? { experimentId: draft.experimentId } : {}),
    title: draft.title,
    engine: draft.engine,
    kernel: draft.kernel,
    acquisition: draft.acquisition,
    batchSize,
    seed,
    variables: draft.variables.map((v) => ({ ...v })),
    objectives: draft.objectives.map((o) => ({ ...o })),
    constraints: draft.constraints.map((c) => ({ ...c })),
    observations: draft.observations.map((o) => ({
      ...o,
      inputs: { ...o.inputs },
      outputs: { ...o.outputs },
    })),
    paretoObservationIds: paretoResult.paretoObservationIds,
    hypervolume: paretoResult.hypervolume,
    modelDiagnostics: {
      trainedObservationCount: aggregatedTraining.length,
      effectiveLengthscales,
      leaveOneOutR2,
      noiseVariance: primaryGp.noiseVariance,
      engineExecutionMode: executionMode,
      engineNote,
    },
    ...(interactionSurface ? { interactionSurface } : {}),
    recommendations,
    humanReview: draft.humanReview ?? { status: "pending" },
    createdAt: draft.createdAt || now,
    updatedAt: now,
    warnings,
  };
}

// ============================================================================
// Direct Structured Data Ingestion (DesignPlanPayload & SpectrumQuantPayload)
// ============================================================================

export function convertDesignFactorToOptimizationVariable(factor: DesignFactor): OptimizationVariable {
  if (factor.kind === "categorical") {
    const categories = (factor.levels ?? []).map((item) => String(item));
    const categoryDescriptors: Record<string, Record<string, number>> = {};
    let descriptorHits = 0;
    for (const cat of categories) {
      const hit = BUILTIN_SOLVENT_DESCRIPTORS[cat.trim().toUpperCase()];
      if (hit) {
        categoryDescriptors[cat] = { ...hit };
        descriptorHits++;
      }
    }
    return {
      key: factor.key,
      label: factor.label,
      kind: "categorical",
      ...(factor.unit ? { unit: factor.unit } : {}),
      categories: categories.length > 0 ? categories : ["Default"],
      ...(descriptorHits >= 2 && descriptorHits === categories.length
        ? { categoryDescriptors }
        : {}),
    };
  }

  if (factor.kind === "discrete") {
    const numericLevels = (factor.levels ?? [])
      .map((item) => Number(item))
      .filter((v) => Number.isFinite(v))
      .sort((a, b) => a - b);
    const min = numericLevels.length > 0 ? numericLevels[0]! : (factor.min ?? 0);
    const max =
      numericLevels.length > 0 ? numericLevels[numericLevels.length - 1]! : (factor.max ?? min + 1);
    const step =
      numericLevels.length >= 2
        ? Number(((max - min) / (numericLevels.length - 1)).toFixed(4))
        : 1;
    return {
      key: factor.key,
      label: factor.label,
      kind: "discrete",
      ...(factor.unit ? { unit: factor.unit } : {}),
      min,
      max,
      step: step > 0 ? step : 1,
      ...(numericLevels.length > 0 ? { categories: numericLevels.map(String) } : {}),
    };
  }

  const numericLevels = (factor.levels ?? [])
    .map((item) => Number(item))
    .filter((v) => Number.isFinite(v));
  const min =
    factor.min ?? (numericLevels.length > 0 ? Math.min(...numericLevels) : 0);
  const max =
    factor.max ?? (numericLevels.length > 0 ? Math.max(...numericLevels) : min + 1);
  return {
    key: factor.key,
    label: factor.label,
    kind: "continuous",
    ...(factor.unit ? { unit: factor.unit } : {}),
    min: Math.min(min, max),
    max: Math.max(min, max === min ? min + 1 : max),
  };
}

export function ingestDesignPlanToCampaign(
  design: DesignPlanPayload,
  existingCampaign?: Partial<OptimizationCampaignPayload>,
): {
  campaign: OptimizationCampaignPayload;
  variables: OptimizationVariable[];
  designSampleMap: Record<string, Record<string, number | string>>;
  provenance: SkillProvenance;
} {
  const now = new Date().toISOString();
  const variables = design.factors.map(convertDesignFactorToOptimizationVariable);

  const designSampleMap: Record<string, Record<string, number | string>> = {};
  for (const row of design.rows) {
    designSampleMap[row.sampleId] = { ...row.factorValues };
    designSampleMap[row.runId] = { ...row.factorValues };
  }

  const defaultObjectives: OptimizationObjective[] =
    existingCampaign?.objectives && existingCampaign.objectives.length > 0
      ? existingCampaign.objectives
      : [
          {
            metric: "yieldPct",
            label: "目标产物产率 (Yield)",
            direction: "maximize",
            weight: 1.0,
            unit: "%",
            referenceThreshold: 0,
          },
          {
            metric: "selectivityPct",
            label: "反应选择性 (Selectivity)",
            direction: "maximize",
            weight: 0.7,
            unit: "%",
            referenceThreshold: 0,
          },
        ];

  const provenance: SkillProvenance = {
    sourceType: "doe-matrix",
    sourceId: design.designId,
    label: `Design 首轮实验矩阵 (${design.title} · ${design.rows.length} runs)`,
    timestamp: now,
    engine: design.method,
    note: `导入 ${variables.length} 个实验因子与 ${design.rows.length} 组 sampleId 映射`,
  };

  // Backfill any existing observations that had sampleId matching design rows
  const mergedObservations = (existingCampaign?.observations ?? []).map((obs) => {
    if (obs.sampleId && designSampleMap[obs.sampleId]) {
      return {
        ...obs,
        inputs: { ...designSampleMap[obs.sampleId], ...obs.inputs },
      };
    }
    return obs;
  });

  const acquisition: AcquisitionFunctionID =
    existingCampaign?.acquisition ?? (defaultObjectives.length >= 2 ? "qehvi" : "ei");

  const draft: OptimizationCampaignDraft = {
    campaignId: existingCampaign?.campaignId ?? `bo-${design.experimentId || design.designId}`,
    projectId: existingCampaign?.projectId ?? design.projectId,
    experimentId: existingCampaign?.experimentId ?? design.experimentId,
    title: existingCampaign?.title ?? `${design.title} · 贝叶斯寻优`,
    engine: existingCampaign?.engine ?? "builtin-gp",
    kernel: existingCampaign?.kernel ?? "matern52",
    acquisition,
    batchSize: existingCampaign?.batchSize ?? 4,
    seed: existingCampaign?.seed ?? 20260601,
    variables,
    objectives: defaultObjectives,
    constraints: existingCampaign?.constraints ?? [],
    observations: mergedObservations,
    humanReview: existingCampaign?.humanReview ?? { status: "pending" },
    createdAt: existingCampaign?.createdAt ?? now,
    updatedAt: now,
    warnings: [],
  };

  const campaign = runBayesianOptimizationCampaign(draft);
  return {
    campaign,
    variables,
    designSampleMap,
    provenance,
  };
}

function inferVariablesFromObservations(
  observations: readonly OptimizationObservation[],
): OptimizationVariable[] {
  const keys = new Set<string>();
  for (const obs of observations) {
    for (const k of Object.keys(obs.inputs)) keys.add(k);
  }
  const variables: OptimizationVariable[] = [];
  for (const key of keys) {
    const rawVals = observations
      .map((o) => o.inputs[key])
      .filter((v): v is number | string => v !== undefined);
    const allNumeric = rawVals.length > 0 && rawVals.every((v) => typeof v === "number" && Number.isFinite(v));
    if (allNumeric) {
      const nums = rawVals as number[];
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const span = max > min ? (max - min) * 0.15 : Math.max(1, Math.abs(min) * 0.2);
      variables.push({
        key,
        label: key,
        kind: "continuous",
        min: Number((min >= 0 ? Math.max(0, min - span) : min - span).toFixed(4)),
        max: Number((max + span).toFixed(4)),
      });
    } else {
      const categories = [...new Set(rawVals.map(String))];
      const categoryDescriptors: Record<string, Record<string, number>> = {};
      let hits = 0;
      for (const cat of categories) {
        const hit = BUILTIN_SOLVENT_DESCRIPTORS[cat.trim().toUpperCase()];
        if (hit) {
          categoryDescriptors[cat] = { ...hit };
          hits++;
        }
      }
      variables.push({
        key,
        label: key,
        kind: "categorical",
        categories,
        ...(hits >= 2 && hits === categories.length ? { categoryDescriptors } : {}),
      });
    }
  }
  return variables;
}

export function ingestSpectrumPayloadToCampaign(
  spectrum: SpectrumQuantPayload,
  options?: {
    campaign?: Partial<OptimizationCampaignPayload>;
    design?: DesignPlanPayload;
    roundNumber?: number;
    outlierPolicy?: "flag_infeasible" | "exclude" | "include";
  },
): {
  campaign: OptimizationCampaignPayload;
  observations: OptimizationObservation[];
  importedObservations: OptimizationObservation[];
  variables: OptimizationVariable[];
  objectives: OptimizationObjective[];
  provenance: SkillProvenance[];
  warnings: string[];
} {
  const now = new Date().toISOString();
  const outlierPolicy = options?.outlierPolicy ?? "flag_infeasible";
  const design = options?.design;
  const existing = options?.campaign;
  const warnings: string[] = [];

  // Build lookup map from design sampleId / normalized sampleId -> factorValues
  const designLookup = new Map<string, Record<string, number | string>>();
  if (design) {
    for (const row of design.rows) {
      designLookup.set(row.sampleId, { ...row.factorValues });
      designLookup.set(row.sampleId.toUpperCase(), { ...row.factorValues });
      designLookup.set(row.runId.toUpperCase(), { ...row.factorValues });
    }
  }

  let variables: OptimizationVariable[] =
    existing?.variables && existing.variables.length > 0
      ? [...existing.variables]
      : design
        ? design.factors.map(convertDesignFactorToOptimizationVariable)
        : [];

  const roundNumber =
    options?.roundNumber ??
    Math.max(1, ...(existing?.observations ?? []).map((o) => o.roundNumber));

  const importedObservations: OptimizationObservation[] = [];

  for (const sample of spectrum.samples) {
    if (outlierPolicy === "exclude" && sample.isOutlier) {
      warnings.push(`已按策略跳过异常离群样品 ${sample.sampleId} (${sample.sampleName})。`);
      continue;
    }

    const matchedDesignInputs =
      designLookup.get(sample.sampleId) ??
      designLookup.get(sample.sampleId.toUpperCase()) ??
      designLookup.get(sample.sampleName.toUpperCase());

    const inputs: Record<string, number | string> = {
      ...(matchedDesignInputs ?? {}),
      ...(sample.conditionValues ?? {}),
    };

    if (Object.keys(inputs).length === 0) {
      warnings.push(
        `样品 ${sample.sampleId} (${sample.sampleName}) 未包含反应条件且未在 Design 矩阵中匹配到 sampleId，已略过。`,
      );
      continue;
    }

    // Extract quantified metrics from sample.metrics and product peaks
    const outputs: Record<string, number> = {};
    for (const [mKey, mVal] of Object.entries(sample.metrics)) {
      if (typeof mVal === "number" && Number.isFinite(mVal)) {
        outputs[mKey] = mVal;
      }
    }
    const productPeak = sample.peaks.find((p) => p.compoundRole === "product") ?? sample.peaks[0];
    if (outputs.yieldPct === undefined && productPeak?.yieldPct !== undefined) {
      outputs.yieldPct = productPeak.yieldPct;
    }
    if (outputs.selectivityPct === undefined && productPeak?.selectivityPct !== undefined) {
      outputs.selectivityPct = productPeak.selectivityPct;
    }
    if (outputs.conversionPct === undefined && productPeak?.conversionPct !== undefined) {
      outputs.conversionPct = productPeak.conversionPct;
    }
    if (outputs.purityPct === undefined && productPeak?.areaPct !== undefined) {
      outputs.purityPct = productPeak.areaPct;
    }
    // Pull durationMin / timeMin from inputs if present so duration minimization objectives work seamlessly
    if (outputs.durationMin === undefined) {
      const timeCandidate = inputs.durationMin ?? inputs.timeMin ?? inputs.reactionTimeMin;
      if (typeof timeCandidate === "number" && Number.isFinite(timeCandidate)) {
        outputs.durationMin = timeCandidate;
      }
    }

    const hasOutlierFailure = outlierPolicy === "flag_infeasible" && Boolean(sample.isOutlier);
    const hasMetrics = Object.keys(outputs).length > 0;
    const feasible = hasMetrics && !hasOutlierFailure;
    const infeasibilityReason = !hasMetrics
      ? "谱图未检出定量目标峰"
      : hasOutlierFailure
        ? `Spectrum 质控标记离群点 (Z=${sample.outlierZScore?.toFixed(2) ?? "outlier"})`
        : undefined;

    importedObservations.push({
      observationId: `obs-${spectrum.spectrumResultId}-${sample.sampleId}`,
      sampleId: sample.sampleId,
      roundNumber,
      inputs,
      outputs,
      feasible,
      ...(infeasibilityReason ? { infeasibilityReason } : {}),
      source: "spectrum",
      sourceRecordId: spectrum.spectrumResultId,
      recordedAt: spectrum.createdAt || now,
    });
  }

  // Merge with existing observations without duplicating (sourceRecordId + sampleId)
  const mergedMap = new Map<string, OptimizationObservation>();
  for (const obs of existing?.observations ?? []) {
    const dedupKey = `${obs.sourceRecordId ?? "local"}::${obs.sampleId ?? obs.observationId}`;
    mergedMap.set(dedupKey, obs);
  }
  for (const obs of importedObservations) {
    const dedupKey = `${obs.sourceRecordId ?? "spectrum"}::${obs.sampleId ?? obs.observationId}`;
    mergedMap.set(dedupKey, obs);
  }
  const allObservations = [...mergedMap.values()];

  if (variables.length === 0 && allObservations.length > 0) {
    variables = inferVariablesFromObservations(allObservations);
  }

  // Infer or preserve objectives based on available quantified metrics
  let objectives: OptimizationObjective[] =
    existing?.objectives && existing.objectives.length > 0 ? [...existing.objectives] : [];
  if (objectives.length === 0) {
    const hasYield = allObservations.some((o) => Number.isFinite(o.outputs.yieldPct));
    const hasSelectivity = allObservations.some((o) => Number.isFinite(o.outputs.selectivityPct));
    const hasDuration = allObservations.some((o) => Number.isFinite(o.outputs.durationMin));
    const hasPurity = allObservations.some((o) => Number.isFinite(o.outputs.purityPct));

    if (hasYield) {
      objectives.push({
        metric: "yieldPct",
        label: "产率 (Yield)",
        direction: "maximize",
        weight: 1.0,
        unit: "%",
        referenceThreshold: 0,
      });
    }
    if (hasSelectivity) {
      objectives.push({
        metric: "selectivityPct",
        label: "选择性 (Selectivity)",
        direction: "maximize",
        weight: 0.75,
        unit: "%",
        referenceThreshold: 0,
      });
    } else if (!hasYield && hasPurity) {
      objectives.push({
        metric: "purityPct",
        label: "色谱纯度 (Purity)",
        direction: "maximize",
        weight: 1.0,
        unit: "%",
        referenceThreshold: 0,
      });
    }
    if (hasDuration && objectives.length >= 1) {
      objectives.push({
        metric: "durationMin",
        label: "反应时间 (Time)",
        direction: "minimize",
        weight: 0.35,
        unit: "min",
      });
    }
    if (objectives.length === 0) {
      objectives.push({
        metric: "yieldPct",
        label: "产率 (Yield)",
        direction: "maximize",
        weight: 1.0,
        unit: "%",
        referenceThreshold: 0,
      });
    }
  }

  const provenance: SkillProvenance[] = [
    ...(design
      ? [
          {
            sourceType: "doe-matrix" as const,
            sourceId: design.designId,
            label: `Design 实验矩阵 (${design.title})`,
            timestamp: now,
            engine: design.method,
          },
        ]
      : []),
    {
      sourceType: "spectrum-quant",
      sourceId: spectrum.spectrumResultId,
      label: `Spectrum 定量结果 (${spectrum.title} · ${importedObservations.length} 组样品)`,
      timestamp: now,
      engine: spectrum.modality,
      note: `成功关联导入 ${importedObservations.length}/${spectrum.samples.length} 组样品数据`,
    },
  ];

  const acquisition: AcquisitionFunctionID =
    existing?.acquisition ?? (objectives.length >= 2 ? "qehvi" : "ei");

  const campaign =
    variables.length > 0
      ? runBayesianOptimizationCampaign({
          campaignId:
            existing?.campaignId ??
            `bo-${spectrum.experimentId || design?.experimentId || spectrum.spectrumResultId}`,
          projectId: existing?.projectId ?? spectrum.projectId,
          experimentId: existing?.experimentId ?? spectrum.experimentId ?? design?.experimentId,
          title: existing?.title ?? `${spectrum.title} · 贝叶斯多目标寻优`,
          engine: existing?.engine ?? "builtin-gp",
          kernel: existing?.kernel ?? "matern52",
          acquisition,
          batchSize: existing?.batchSize ?? 4,
          seed: existing?.seed ?? 20260601,
          variables,
          objectives,
          constraints: existing?.constraints ?? [],
          observations: allObservations,
          humanReview: { status: "pending" },
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          warnings,
        })
      : {
          campaignId: existing?.campaignId ?? `bo-${spectrum.spectrumResultId}`,
          projectId: existing?.projectId ?? spectrum.projectId,
          ...(spectrum.experimentId ? { experimentId: spectrum.experimentId } : {}),
          title: existing?.title ?? `${spectrum.title} · 贝叶斯寻优`,
          engine: existing?.engine ?? "builtin-gp",
          kernel: existing?.kernel ?? "matern52",
          acquisition,
          batchSize: existing?.batchSize ?? 4,
          seed: existing?.seed ?? 20260601,
          variables: [],
          objectives,
          constraints: existing?.constraints ?? [],
          observations: allObservations,
          paretoObservationIds: [],
          hypervolume: 0,
          modelDiagnostics: {
            trainedObservationCount: 0,
            effectiveLengthscales: {},
            leaveOneOutR2: {},
            noiseVariance: 0.001,
            engineExecutionMode: "typescript-gp" as const,
            engineNote: "尚未匹配到有效实验条件因子，请先导入 Design 矩阵或补充 conditionValues。",
          },
          recommendations: [],
          humanReview: { status: "pending" as const },
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          warnings,
        };

  return {
    campaign,
    observations: allObservations,
    importedObservations,
    variables,
    objectives,
    provenance,
    warnings: campaign.warnings,
  };
}

export function applyCampaignHumanReview(
  campaign: OptimizationCampaignPayload,
  review: OptimizationHumanReview & { recalculateOnReject?: boolean },
): OptimizationCampaignPayload {
  const now = new Date().toISOString();
  const humanReview: OptimizationHumanReview = {
    status: review.status,
    ...(review.selectedRanks ? { selectedRanks: [...review.selectedRanks] } : {}),
    ...(review.reviewer ? { reviewer: review.reviewer } : {}),
    ...(review.note ? { note: review.note } : {}),
    reviewedAt: review.reviewedAt ?? now,
  };

  if (review.status === "rejected" && review.recalculateOnReject) {
    return runBayesianOptimizationCampaign({
      ...campaign,
      seed: (campaign.seed ?? 20260601) + 7919,
      humanReview: { ...humanReview, status: "pending" },
      updatedAt: now,
    });
  }

  return {
    ...campaign,
    humanReview,
    updatedAt: now,
  };
}

// ============================================================================
// Clearly Labeled Synthetic / Literature-Inspired Benchmark Datasets
// ============================================================================

export function createSuzukiMiyauraBenchmarkCampaign(
  projectId = "default-project",
  experimentId = "exp-suzuki-benchmark",
  engine: OptimizationEngineID = "builtin-gp",
): OptimizationCampaignPayload {
  const now = new Date().toISOString();
  const variables: OptimizationVariable[] = [
    {
      key: "ligand",
      label: "膦配体 (Ligand · DFT 描述符)",
      kind: "categorical",
      categories: ["PPh3", "PCy3", "SPhos", "XPhos", "dppf"],
      categoryDescriptors: {
        PPh3: { coneAngleDeg: 145, buriedVolPct: 29.8, tepCm1: 2068.9, logP: 5.69 },
        PCy3: { coneAngleDeg: 170, buriedVolPct: 33.4, tepCm1: 2056.4, logP: 6.82 },
        SPhos: { coneAngleDeg: 196, buriedVolPct: 42.1, tepCm1: 2059.0, logP: 6.35 },
        XPhos: { coneAngleDeg: 212, buriedVolPct: 46.5, tepCm1: 2057.8, logP: 7.45 },
        dppf: { coneAngleDeg: 164, buriedVolPct: 36.0, tepCm1: 2066.5, logP: 6.10 },
      },
    },
    {
      key: "base",
      label: "无机/醇盐碱 (Base)",
      kind: "categorical",
      categories: ["K2CO3", "Cs2CO3", "K3PO4", "KOtBu"],
      categoryDescriptors: {
        K2CO3: { conjugatePka: 10.3, ionicRadiusPm: 138, hydrationEnergy: -315 },
        Cs2CO3: { conjugatePka: 10.3, ionicRadiusPm: 167, hydrationEnergy: -276 },
        K3PO4: { conjugatePka: 12.3, ionicRadiusPm: 138, hydrationEnergy: -340 },
        KOtBu: { conjugatePka: 17.0, ionicRadiusPm: 138, hydrationEnergy: -395 },
      },
    },
    {
      key: "solvent",
      label: "共溶剂体系 (Solvent)",
      kind: "categorical",
      categories: ["THF/H2O", "Dioxane/H2O", "DMF/H2O", "MeCN/H2O"],
      categoryDescriptors: {
        "THF/H2O": { ...BUILTIN_SOLVENT_DESCRIPTORS["THF/H2O"]! },
        "Dioxane/H2O": { ...BUILTIN_SOLVENT_DESCRIPTORS["DIOXANE/H2O"]! },
        "DMF/H2O": { ...BUILTIN_SOLVENT_DESCRIPTORS["DMF/H2O"]! },
        "MeCN/H2O": { ...BUILTIN_SOLVENT_DESCRIPTORS["MECN/H2O"]! },
      },
    },
    {
      key: "temperatureC",
      label: "反应温度 (Temperature)",
      kind: "continuous",
      unit: "°C",
      min: 50,
      max: 110,
      step: 5,
    },
    {
      key: "pdMolPct",
      label: "Pd 催化剂载量",
      kind: "continuous",
      unit: "mol%",
      min: 0.5,
      max: 4.0,
      step: 0.5,
    },
  ];

  const objectives: OptimizationObjective[] = [
    {
      metric: "yieldPct",
      label: "偶联产率 (Yield)",
      direction: "maximize",
      weight: 1.0,
      unit: "%",
      referenceThreshold: 15,
    },
    {
      metric: "selectivityPct",
      label: "交叉偶联选择性 (Selectivity)",
      direction: "maximize",
      weight: 0.75,
      unit: "%",
      referenceThreshold: 55,
    },
  ];

  const constraints: OptimizationConstraint[] = [
    {
      id: "cst-kotbu-decomp",
      label: "强碱高温脱卤分解禁区 (KOtBu 禁止 >= 100 °C)",
      kind: "forbidden_combination",
      expression: "base == KOtBu && temperatureC >= 100",
    },
    {
      id: "cst-unknown-feas",
      label: "未知相分离/钯黑失活可行域学习 (GP Probit Classifier)",
      kind: "unknown_feasibility",
      expression: "P(feasible | x) learned from precipitation/deactivation runs",
    },
  ];

  const seeds: Array<{
    sampleId: string;
    inputs: Record<string, number | string>;
    outputs: Record<string, number>;
    feasible: boolean;
    infeasibilityReason?: string;
  }> = [
    {
      sampleId: "SYN-SUZ-R1-01",
      inputs: { ligand: "PPh3", base: "K2CO3", solvent: "THF/H2O", temperatureC: 65, pdMolPct: 1.0 },
      outputs: { yieldPct: 38.4, selectivityPct: 81.2 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-02",
      inputs: { ligand: "PCy3", base: "K3PO4", solvent: "Dioxane/H2O", temperatureC: 85, pdMolPct: 2.0 },
      outputs: { yieldPct: 68.5, selectivityPct: 88.0 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-03",
      inputs: { ligand: "SPhos", base: "K3PO4", solvent: "THF/H2O", temperatureC: 80, pdMolPct: 1.5 },
      outputs: { yieldPct: 82.6, selectivityPct: 93.4 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-04",
      inputs: { ligand: "XPhos", base: "Cs2CO3", solvent: "Dioxane/H2O", temperatureC: 90, pdMolPct: 2.5 },
      outputs: { yieldPct: 88.9, selectivityPct: 91.2 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-05",
      inputs: { ligand: "dppf", base: "K2CO3", solvent: "DMF/H2O", temperatureC: 95, pdMolPct: 2.0 },
      outputs: { yieldPct: 61.0, selectivityPct: 77.5 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-06",
      inputs: { ligand: "PPh3", base: "KOtBu", solvent: "DMF/H2O", temperatureC: 85, pdMolPct: 3.0 },
      outputs: { yieldPct: 29.2, selectivityPct: 58.4 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-07",
      inputs: { ligand: "XPhos", base: "K3PO4", solvent: "THF/H2O", temperatureC: 70, pdMolPct: 1.0 },
      outputs: { yieldPct: 74.8, selectivityPct: 95.1 },
      feasible: true,
    },
    {
      sampleId: "SYN-SUZ-R1-08",
      inputs: { ligand: "PPh3", base: "KOtBu", solvent: "MeCN/H2O", temperatureC: 95, pdMolPct: 0.5 },
      outputs: { yieldPct: 0, selectivityPct: 0 },
      feasible: false,
      infeasibilityReason: "钯黑聚集失活与芳基硼酸快速原型脱硼（合成基准不可行点）",
    },
  ];

  const observations: OptimizationObservation[] = seeds.map((s, idx) => ({
    observationId: `obs-suzuki-${idx + 1}`,
    sampleId: s.sampleId,
    roundNumber: 1,
    inputs: s.inputs,
    outputs: s.outputs,
    feasible: s.feasible,
    ...(s.infeasibilityReason ? { infeasibilityReason: s.infeasibilityReason } : {}),
    source: "manual",
    recordedAt: now,
  }));

  return runBayesianOptimizationCampaign({
    campaignId: `camp-suzuki-benchmark-${projectId}`,
    projectId,
    experimentId,
    title: "【合成基准数据集】Suzuki-Miyaura 混合变量偶联寻优 (EDBO+ 描述符)",
    engine,
    kernel: "matern52",
    acquisition: "qehvi",
    batchSize: 4,
    seed: 20260601,
    variables,
    objectives,
    constraints,
    observations,
    humanReview: { status: "pending" },
    createdAt: now,
    updatedAt: now,
    warnings: ["当前加载为明确标记的【合成基准数据集】，仅供算法验证与交互演示，非真实仪器实测数据。"],
  });
}

export function createBenzophenonePhotoreductionBenchmarkCampaign(
  projectId = "default-project",
  experimentId = "exp-photoreaction-benchmark",
  engine: OptimizationEngineID = "builtin-gp",
): OptimizationCampaignPayload {
  const now = new Date().toISOString();
  const variables: OptimizationVariable[] = [
    {
      key: "solventCode",
      label: "溶剂体系 (Solvent)",
      kind: "categorical",
      categories: ["MECN", "IPROH"],
      categoryDescriptors: {
        MECN: { ...BUILTIN_SOLVENT_DESCRIPTORS.MECN! },
        IPROH: { ...BUILTIN_SOLVENT_DESCRIPTORS.IPROH! },
      },
    },
    {
      key: "dipeaEquiv",
      label: "i-Pr2NEt 当量",
      kind: "discrete",
      unit: "eq",
      min: 1,
      max: 4,
      step: 1,
    },
    {
      key: "hoacEquiv",
      label: "HOAc 质子源当量",
      kind: "discrete",
      unit: "eq",
      min: 0,
      max: 12,
      step: 2,
    },
    {
      key: "sensitizerMg",
      label: "光敏剂用量",
      kind: "continuous",
      unit: "mg",
      min: 0.5,
      max: 4.0,
      step: 0.5,
    },
    {
      key: "lightIntensityPct",
      label: "光源功率",
      kind: "discrete",
      unit: "%",
      min: 15,
      max: 100,
      categories: ["15", "30", "50", "75", "100"],
    },
    {
      key: "timeMin",
      label: "照射时间",
      kind: "discrete",
      unit: "min",
      min: 30,
      max: 180,
      categories: ["30", "60", "90", "120", "180"],
    },
  ];

  const objectives: OptimizationObjective[] = [
    {
      metric: "yieldPct",
      label: "苯频哪醇产率 (Yield)",
      direction: "maximize",
      weight: 1.0,
      unit: "%",
      referenceThreshold: 10,
    },
    {
      metric: "selectivityPct",
      label: "单电子偶联选择性 (Selectivity)",
      direction: "maximize",
      weight: 0.8,
      unit: "%",
      referenceThreshold: 40,
    },
    {
      metric: "durationMin",
      label: "照射时间 (Duration)",
      direction: "minimize",
      weight: 0.35,
      unit: "min",
      referenceThreshold: 200,
    },
  ];

  const constraints: OptimizationConstraint[] = [
    {
      id: "cst-photo-thermal",
      label: "高功率长时温升安全限制 (100% 光强禁止 180 min)",
      kind: "forbidden_combination",
      expression: "lightIntensityPct == 100 && timeMin == 180",
      whenEquals: { lightIntensityPct: 100, timeMin: 180 },
    },
    {
      id: "cst-photo-salt",
      label: "高酸高胺总当量析盐上限 (dipeaEquiv + hoacEquiv <= 15)",
      kind: "bound_sum",
      expression: "dipeaEquiv + hoacEquiv <= 15",
      operator: "<=",
      threshold: 15,
    },
  ];

  const rows: Array<{
    sampleId: string;
    inputs: Record<string, number | string>;
    outputs: Record<string, number>;
    feasible: boolean;
    infeasibilityReason?: string;
  }> = [
    {
      sampleId: "SYN-BP-R1-01",
      inputs: { solventCode: "MECN", dipeaEquiv: 2, hoacEquiv: 8, sensitizerMg: 2.0, lightIntensityPct: 30, timeMin: 120 },
      outputs: { yieldPct: 71.0, selectivityPct: 89.3, durationMin: 120 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-02",
      inputs: { solventCode: "MECN", dipeaEquiv: 3, hoacEquiv: 0, sensitizerMg: 2.0, lightIntensityPct: 50, timeMin: 120 },
      outputs: { yieldPct: 34.0, selectivityPct: 53.1, durationMin: 120 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-03",
      inputs: { solventCode: "MECN", dipeaEquiv: 1, hoacEquiv: 2, sensitizerMg: 0.5, lightIntensityPct: 15, timeMin: 30 },
      outputs: { yieldPct: 15.0, selectivityPct: 68.2, durationMin: 30 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-04",
      inputs: { solventCode: "IPROH", dipeaEquiv: 2, hoacEquiv: 2, sensitizerMg: 1.0, lightIntensityPct: 50, timeMin: 90 },
      outputs: { yieldPct: 52.0, selectivityPct: 73.2, durationMin: 90 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-05",
      inputs: { solventCode: "MECN", dipeaEquiv: 2, hoacEquiv: 8, sensitizerMg: 2.0, lightIntensityPct: 75, timeMin: 60 },
      outputs: { yieldPct: 79.0, selectivityPct: 92.1, durationMin: 60 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-06",
      inputs: { solventCode: "MECN", dipeaEquiv: 2, hoacEquiv: 12, sensitizerMg: 4.0, lightIntensityPct: 50, timeMin: 90 },
      outputs: { yieldPct: 83.0, selectivityPct: 92.7, durationMin: 90 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-07",
      inputs: { solventCode: "IPROH", dipeaEquiv: 4, hoacEquiv: 4, sensitizerMg: 2.0, lightIntensityPct: 100, timeMin: 60 },
      outputs: { yieldPct: 46.0, selectivityPct: 56.8, durationMin: 60 },
      feasible: true,
    },
    {
      sampleId: "SYN-BP-R1-08",
      inputs: { solventCode: "IPROH", dipeaEquiv: 3, hoacEquiv: 12, sensitizerMg: 3.5, lightIntensityPct: 75, timeMin: 120 },
      outputs: { yieldPct: 0, selectivityPct: 0, durationMin: 120 },
      feasible: false,
      infeasibilityReason: "异丙醇体系高浓度乙酸铵盐微晶析出散射光源（合成基准不可行点）",
    },
  ];

  const observations: OptimizationObservation[] = rows.map((r, i) => ({
    observationId: `obs-bp-${i + 1}`,
    sampleId: r.sampleId,
    roundNumber: 1,
    inputs: r.inputs,
    outputs: r.outputs,
    feasible: r.feasible,
    ...(r.infeasibilityReason ? { infeasibilityReason: r.infeasibilityReason } : {}),
    source: "manual",
    recordedAt: now,
  }));

  return runBayesianOptimizationCampaign({
    campaignId: `camp-benzophenone-benchmark-${projectId}`,
    projectId,
    experimentId,
    title: "【合成基准数据集】二苯甲酮光还原三目标寻优 (Atlas 多目标 q-EHVI)",
    engine,
    kernel: "matern52",
    acquisition: "qehvi",
    batchSize: 4,
    seed: 20260601,
    variables,
    objectives,
    constraints,
    observations,
    humanReview: { status: "pending" },
    createdAt: now,
    updatedAt: now,
    warnings: ["当前加载为明确标记的【合成基准数据集】，仅供多目标 q-EHVI 与可行域分类验证演示。"],
  });
}
