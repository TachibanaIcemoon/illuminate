/**
 * Constrained Candidate-Set Fedorov Exchange D-Optimal Experimental Design Selector.
 *
 * Selects an `N`-run experimental design from an arbitrary feasible candidate table
 * (supporting linear, interaction, quadratic, or custom polynomial model terms,
 * safety-excluded forbidden factor combinations, locked existing runs, and optional
 * run replication) via deterministic Gram-Schmidt + Dykstra initialization followed
 * by iterative simultaneous rank-2 Fedorov determinant exchange maximizing
 * `|X^T X|^(1/p)` (`D`-efficiency).
 */

export type FedorovModelPreset = "linear" | "interaction" | "quadratic";

export type FedorovModelTermSpec =
  | { readonly kind: "intercept" }
  | { readonly kind: "linear"; readonly factor: string }
  | { readonly kind: "interaction"; readonly factors: readonly [string, string] }
  | { readonly kind: "quadratic"; readonly factor: string };

export interface FedorovFactorDefinition {
  readonly name: string;
  /** Explicit lower bound mapped to `-1` when `coding === "range"` (inferred from candidates if omitted). */
  readonly min?: number;
  /** Explicit upper bound mapped to `+1` when `coding === "range"` (inferred from candidates if omitted). */
  readonly max?: number;
  /** Discrete numeric levels used when auto-generating a full Cartesian candidate grid. */
  readonly levels?: readonly number[];
  readonly unit?: string;
}

export interface FedorovCandidateRow {
  readonly id?: string;
  readonly values: Readonly<Record<string, number>>;
  readonly forbidden?: boolean;
  readonly forbiddenReason?: string;
}

export type FedorovComparisonOperator = "<" | "<=" | ">" | ">=" | "==";

export type FedorovForbiddenRule =
  | {
      /** Excludes candidates satisfying `sum_j (coefficients[j] * values[j]) <operator> threshold`. */
      readonly kind: "linear";
      readonly coefficients: Readonly<Record<string, number>>;
      readonly operator: FedorovComparisonOperator;
      readonly threshold: number;
      readonly reason: string;
    }
  | {
      /** Excludes candidates simultaneously satisfying ALL factor conditions (hazardous corner / envelope). */
      readonly kind: "zone";
      readonly conditions: readonly {
        readonly factor: string;
        readonly operator: FedorovComparisonOperator;
        readonly value: number;
      }[];
      readonly reason: string;
    }
  | {
      /** Arbitrary deterministic safety / physical exclusion predicate. */
      readonly kind: "predicate";
      readonly test: (values: Readonly<Record<string, number>>, index: number) => boolean;
      readonly reason: string;
    };

export interface FedorovDesignOptions {
  /** Factor definitions in canonical column order. */
  readonly factors: readonly FedorovFactorDefinition[];
  /**
   * Arbitrary candidate table (each entry may be a plain factor->value record or a `FedorovCandidateRow`).
   * If omitted, a Cartesian grid is generated from `factors[].levels`.
   */
  readonly candidates?: readonly (FedorovCandidateRow | Readonly<Record<string, number>>)[];
  /** Target number of runs `N` (`N >= p`). */
  readonly nRuns: number;
  /** Model specification: `"linear"`, `"interaction"`, `"quadratic"`, or explicit term list. Defaults to `"linear"`. */
  readonly model?: FedorovModelPreset | readonly FedorovModelTermSpec[];
  /** Include constant intercept column `1` (defaults to `true`; set `false` for Scheffé mixture models). */
  readonly includeIntercept?: boolean;
  /** Factor coding: `"range"` maps `[min, max] -> [-1, +1]` (default); `"none"` uses raw physical values. */
  readonly coding?: "range" | "none";
  /** Declarative safety / operational exclusion rules applied to candidate rows. */
  readonly forbiddenRules?: readonly FedorovForbiddenRule[];
  /** Optional custom predicate returning `true` or an exclusion reason string when a candidate is forbidden. */
  readonly isForbidden?: (
    values: Readonly<Record<string, number>>,
    candidateIndex: number
  ) => boolean | string;
  /**
   * Whether the same feasible candidate row may be chosen multiple times (`true` allows pure-error / vertex
   * replication and `N > feasibleCandidateCount`; `false` selects `N` distinct candidate indices). Defaults to `false`.
   */
  readonly allowReplicates?: boolean;
  /** Optional 0-based indices into `candidates` of already-executed runs locked into the final design. */
  readonly fixedCandidateIndices?: readonly number[];
  /** Number of deterministic multi-start trajectories (Start 0 = greedy QR + Dykstra; Starts 1..K-1 = seeded). Defaults to `5`. */
  readonly nStarts?: number;
  /** Deterministic seed for multi-start perturbations. Defaults to `20261217`. */
  readonly seed?: number;
  /** Maximum Fedorov rank-2 exchange sweeps per trajectory. Defaults to `500`. */
  readonly maxIterations?: number;
  /** Minimum relative determinant gain `Delta` required to accept an exchange. Defaults to `1e-10`. */
  readonly tolerance?: number;
}

export interface FedorovSelectedRun {
  /** 1-based run number (`1..N`). */
  readonly runNumber: number;
  /** 0-based index in the input candidate table. */
  readonly candidateIndex: number;
  /** Candidate identifier (`id` if supplied, else `"cand-<candidateIndex>"`). */
  readonly candidateId: string;
  /** Uncoded physical factor settings. */
  readonly values: Readonly<Record<string, number>>;
  /** Coded factor settings (`[-1, +1]` when `coding === "range"`). */
  readonly codedValues: Readonly<Record<string, number>>;
  /** Expanded `p`-dimensional model vector `f(x)^T`. */
  readonly modelRow: readonly number[];
  /** Hat-matrix diagonal leverage `h_i = f(x_i)^T (X^T X)^(-1) f(x_i)` (`sum_i h_i = p`). */
  readonly leverage: number;
  /** Scaled prediction variance `N * h_i`. */
  readonly scaledPredictionVariance: number;
  /** Whether this run was locked via `fixedCandidateIndices`. */
  readonly locked: boolean;
  /** Total multiplicity of `candidateIndex` in the selected `N`-run design. */
  readonly multiplicity: number;
}

export interface FedorovExcludedCandidate {
  readonly candidateIndex: number;
  readonly candidateId: string;
  readonly values: Readonly<Record<string, number>>;
  readonly reasons: readonly string[];
}

export interface FedorovExchangeStep {
  readonly iteration: number;
  readonly outgoingRunSlot: number;
  readonly outgoingCandidateIndex: number;
  readonly incomingCandidateIndex: number;
  /** Fedorov relative determinant gain `Delta = det(M') / det(M) - 1 > 0`. */
  readonly relativeDetGain: number;
  /** Updated `|X^T X|^(1/p)` after exchange. */
  readonly dCriterion: number;
  /** Updated `D`-efficiency `|X^T X|^(1/p) / N`. */
  readonly dEfficiency: number;
}

export interface FedorovParameterDiagnostic {
  readonly termLabel: string;
  readonly termSpec: FedorovModelTermSpec;
  /** Diagonal entry `(X^T X)^(-1)_{jj}`. */
  readonly varianceMultiplier: number;
  /** Standard error multiplier `sqrt((X^T X)^(-1)_{jj})`. */
  readonly stdErrMultiplier: number;
  /** Variance Inflation Factor (`1.0` for intercept or mutually orthogonal terms). */
  readonly vif: number;
}

export interface FedorovDesignResult {
  readonly nRuns: number;
  readonly nParameters: number;
  readonly termLabels: readonly string[];
  readonly termSpecs: readonly FedorovModelTermSpec[];
  readonly factorBounds: Readonly<Record<string, { readonly min: number; readonly max: number }>>;
  readonly totalCandidates: number;
  readonly feasibleCandidateCount: number;
  readonly excludedCandidates: readonly FedorovExcludedCandidate[];
  readonly selectedRuns: readonly FedorovSelectedRun[];
  readonly selectedCandidateIndices: readonly number[];
  /** Selected `N x p` model matrix `X`. */
  readonly designMatrix: readonly (readonly number[])[];
  /** `p x p` information matrix `X^T X`. */
  readonly informationMatrix: readonly (readonly number[])[];
  /** `p x p` dispersion matrix `(X^T X)^(-1)`. */
  readonly dispersionMatrix: readonly (readonly number[])[];
  /** Natural log determinant `ln |X^T X|`. */
  readonly logDetXtX: number;
  /** Determinant `|X^T X|`. */
  readonly detXtX: number;
  /** Maximized Fedorov criterion `|X^T X|^(1/p) = exp(ln|X^T X| / p)`. */
  readonly dCriterion: number;
  /** Normalized `D`-efficiency `|X^T X|^(1/p) / N` (`1.0` for orthogonal two-level designs). */
  readonly dEfficiency: number;
  /** Percentage `D`-efficiency `100 * dEfficiency`. */
  readonly dEfficiencyPercent: number;
  /** Normalized `A`-efficiency `p / (N * tr((X^T X)^(-1)))`. */
  readonly aEfficiency: number;
  /** Percentage `A`-efficiency `100 * aEfficiency`. */
  readonly aEfficiencyPercent: number;
  /** Kiefer-Wolfowitz `G`-efficiency `p / (N * max_{c in feasible} f(c)^T (X^T X)^(-1) f(c))` in `(0, 1]`. */
  readonly gEfficiency: number;
  /** Percentage `G`-efficiency `100 * gEfficiency`. */
  readonly gEfficiencyPercent: number;
  /** Normalized `E`-efficiency `lambda_min(X^T X) / N`. */
  readonly eEfficiency: number;
  /** Maximum scaled prediction variance `N * d_max` across all feasible candidates (`>= p` by Kiefer-Wolfowitz). */
  readonly maxScaledPredictionVariance: number;
  /** Mean scaled prediction variance across all feasible candidates (`I`-criterion). */
  readonly meanScaledPredictionVariance: number;
  /** Spectral condition number of `X^T X` (`lambda_max / lambda_min`). */
  readonly conditionNumberXtX: number;
  /** Eigenvalues of `X^T X` sorted descending. */
  readonly eigenvaluesXtX: readonly number[];
  /** Per-term standard error multipliers and Variance Inflation Factors. */
  readonly parameterDiagnostics: readonly FedorovParameterDiagnostic[];
  /** Accepted rank-2 determinant exchange steps for the winning start. */
  readonly exchangeHistory: readonly FedorovExchangeStep[];
  readonly iterations: number;
  readonly converged: boolean;
  readonly winningStartIndex: number;
}

const RANK_EPS = 1e-11;
const CHOLESKY_PIVOT_EPS = 1e-13;

/**
 * Generates a full Cartesian candidate table from discrete `levels` on each factor.
 */
export function generateCandidateGrid(
  factors: readonly FedorovFactorDefinition[]
): FedorovCandidateRow[] {
  if (factors.length === 0) {
    throw new Error("At least one factor definition is required to generate a candidate grid.");
  }
  for (const factor of factors) {
    if (!factor.name || factor.name.trim().length === 0) {
      throw new Error("Every factor must have a non-empty name.");
    }
    if (!factor.levels || factor.levels.length === 0) {
      throw new Error(
        `Factor "${factor.name}" must define non-empty levels[] when candidates are omitted.`
      );
    }
    for (const lv of factor.levels) {
      if (!Number.isFinite(lv)) {
        throw new Error(`Factor "${factor.name}" contains a non-finite level: ${String(lv)}.`);
      }
    }
  }

  let combinations: Record<string, number>[] = [{}];
  for (const factor of factors) {
    const levels = factor.levels!;
    const next: Record<string, number>[] = [];
    for (const prefix of combinations) {
      for (const lv of levels) {
        next.push({ ...prefix, [factor.name]: lv });
      }
    }
    combinations = next;
  }

  return combinations.map((values, idx) => ({
    id: `cand-${idx}`,
    values,
  }));
}

/**
 * Expands a preset (`"linear"`, `"interaction"`, `"quadratic"`) or explicit term list
 * into validated `FedorovModelTermSpec[]` and human-readable labels.
 */
export function expandModelTerms(
  factors: readonly FedorovFactorDefinition[],
  model: FedorovModelPreset | readonly FedorovModelTermSpec[] = "linear",
  includeIntercept = true
): { termSpecs: FedorovModelTermSpec[]; termLabels: string[] } {
  const factorNames = factors.map((f) => f.name);
  const nameSet = new Set(factorNames);
  const termSpecs: FedorovModelTermSpec[] = [];

  if (typeof model === "string") {
    if (includeIntercept) {
      termSpecs.push({ kind: "intercept" });
    }
    for (const name of factorNames) {
      termSpecs.push({ kind: "linear", factor: name });
    }
    if (model === "interaction" || model === "quadratic") {
      for (let i = 0; i < factorNames.length; i += 1) {
        for (let j = i + 1; j < factorNames.length; j += 1) {
          termSpecs.push({
            kind: "interaction",
            factors: [factorNames[i], factorNames[j]],
          });
        }
      }
    }
    if (model === "quadratic") {
      for (const name of factorNames) {
        termSpecs.push({ kind: "quadratic", factor: name });
      }
    }
  } else {
    if (model.length === 0) {
      throw new Error("Custom model term specification must contain at least one term.");
    }
    const hasExplicitIntercept = model.some((t) => t.kind === "intercept");
    if (includeIntercept && !hasExplicitIntercept) {
      termSpecs.push({ kind: "intercept" });
    }
    for (const term of model) {
      if (term.kind === "intercept") {
        if (includeIntercept) {
          termSpecs.push(term);
        }
      } else if (term.kind === "linear" || term.kind === "quadratic") {
        if (!nameSet.has(term.factor)) {
          throw new Error(`Model term references unknown factor "${term.factor}".`);
        }
        termSpecs.push(term);
      } else if (term.kind === "interaction") {
        const [fA, fB] = term.factors;
        if (!nameSet.has(fA) || !nameSet.has(fB)) {
          throw new Error(`Interaction term references unknown factor(s): "${fA}", "${fB}".`);
        }
        termSpecs.push(term);
      }
    }
  }

  if (termSpecs.length === 0) {
    throw new Error("Expanded model has zero parameters.");
  }

  const termLabels = termSpecs.map((spec) => {
    switch (spec.kind) {
      case "intercept":
        return "(Intercept)";
      case "linear":
        return spec.factor;
      case "interaction":
        return `${spec.factors[0]}*${spec.factors[1]}`;
      case "quadratic":
        return `${spec.factor}^2`;
    }
  });

  return { termSpecs, termLabels };
}

/**
 * Evaluates Fedorov's exact simultaneous rank-2 relative determinant gain:
 *
 * `Delta(x_out, x_in) = det(M - x_out x_out^T + x_in x_in^T) / det(M) - 1`
 *                     `= v_in - v_out + v_cross^2 - v_in * v_out`
 *
 * where `V = M^(-1)`, `v_in = x_in^T V x_in`, `v_out = x_out^T V x_out`, and
 * `v_cross = x_in^T V x_out`. Finite and exact even for saturated `N = p` designs where `v_out = 1`.
 */
export function evaluateFedorovRank2Delta(
  dispersionMatrix: readonly (readonly number[])[],
  xOut: readonly number[],
  xIn: readonly number[]
): number {
  const p = dispersionMatrix.length;
  if (xOut.length !== p || xIn.length !== p) {
    throw new Error(
      `Dimension mismatch in evaluateFedorovRank2Delta: expected length ${p}, got ${xOut.length} and ${xIn.length}.`
    );
  }
  const uIn = matVec(dispersionMatrix, xIn);
  const uOut = matVec(dispersionMatrix, xOut);
  const vIn = dot(xIn, uIn);
  const vOut = dot(xOut, uOut);
  const vCross = dot(xIn, uOut);
  return vIn - vOut + vCross * vCross - vIn * vOut;
}

/**
 * Selects an `N`-run D-optimal experimental design from an arbitrary feasible candidate table
 * via multi-start Gram-Schmidt + Dykstra initialization and Fedorov rank-2 determinant exchange.
 */
export function selectFedorovDOptimalDesign(
  options: FedorovDesignOptions
): FedorovDesignResult {
  const {
    factors,
    nRuns,
    model = "linear",
    includeIntercept = true,
    coding = "range",
    forbiddenRules = [],
    isForbidden,
    allowReplicates = false,
    fixedCandidateIndices = [],
    nStarts = 5,
    seed = 20261217,
    maxIterations = 500,
    tolerance = 1e-10,
  } = options;

  validateFactorDefinitions(factors);

  if (!Number.isInteger(nRuns) || nRuns < 1) {
    throw new Error(`nRuns must be a positive integer; received ${String(nRuns)}.`);
  }
  if (!Number.isInteger(nStarts) || nStarts < 1) {
    throw new Error(`nStarts must be a positive integer; received ${String(nStarts)}.`);
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new Error(`maxIterations must be a positive integer; received ${String(maxIterations)}.`);
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new Error(`tolerance must be a positive finite number; received ${String(tolerance)}.`);
  }

  const normalizedCandidates = normalizeCandidates(factors, options.candidates);
  if (normalizedCandidates.length === 0) {
    throw new Error("Candidate table cannot be empty.");
  }

  const { termSpecs, termLabels } = expandModelTerms(factors, model, includeIntercept);
  const p = termSpecs.length;

  if (nRuns < p) {
    throw new Error(
      `Insufficient runs for D-optimal model identification: nRuns (${nRuns}) < nParameters (${p}).`
    );
  }

  // Determine [min, max] coding bounds per factor from explicit bounds or candidate table extremes.
  const factorBounds: Record<string, { readonly min: number; readonly max: number }> = {};
  for (const factor of factors) {
    let minVal = factor.min ?? Infinity;
    let maxVal = factor.max ?? -Infinity;
    if (factor.min === undefined || factor.max === undefined) {
      for (const cand of normalizedCandidates) {
        const v = cand.values[factor.name];
        if (factor.min === undefined && v < minVal) minVal = v;
        if (factor.max === undefined && v > maxVal) maxVal = v;
      }
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      throw new Error(`Unable to determine finite bounds for factor "${factor.name}".`);
    }
    if (coding === "range" && maxVal <= minVal) {
      throw new Error(
        `Factor "${factor.name}" has zero or inverted range [${minVal}, ${maxVal}]; require max > min for [-1, +1] coding.`
      );
    }
    factorBounds[factor.name] = { min: minVal, max: maxVal };
  }

  // Filter safety-excluded / forbidden combinations and expand model vectors for feasible candidates.
  const excludedCandidates: FedorovExcludedCandidate[] = [];
  const feasibleGlobalIndices: number[] = [];
  const feasibleCodedValues: Record<string, number>[] = [];
  const feasibleModelRows: number[][] = [];
  const globalToFeasible = new Map<number, number>();

  for (let idx = 0; idx < normalizedCandidates.length; idx += 1) {
    const cand = normalizedCandidates[idx];
    const reasons = evaluateExclusionReasons(cand, idx, forbiddenRules, isForbidden);
    if (reasons.length > 0) {
      excludedCandidates.push({
        candidateIndex: idx,
        candidateId: cand.id,
        values: cand.values,
        reasons,
      });
      continue;
    }

    const coded: Record<string, number> = {};
    for (const factor of factors) {
      const raw = cand.values[factor.name];
      if (coding === "range") {
        const bounds = factorBounds[factor.name];
        const mid = 0.5 * (bounds.min + bounds.max);
        const halfSpan = 0.5 * (bounds.max - bounds.min);
        coded[factor.name] = (raw - mid) / halfSpan;
      } else {
        coded[factor.name] = raw;
      }
    }

    const modelRow = evaluateModelRow(coded, termSpecs);
    const feasIdx = feasibleGlobalIndices.length;
    globalToFeasible.set(idx, feasIdx);
    feasibleGlobalIndices.push(idx);
    feasibleCodedValues.push(coded);
    feasibleModelRows.push(modelRow);
  }

  const mFeasible = feasibleGlobalIndices.length;
  if (mFeasible === 0) {
    throw new Error("All candidates were excluded by safety/feasibility constraints (0 feasible candidates).");
  }
  if (!allowReplicates && nRuns > mFeasible) {
    throw new Error(
      `Requested nRuns (${nRuns}) exceeds feasible candidate count (${mFeasible}) while allowReplicates is false.`
    );
  }

  // Validate locked runs (`fixedCandidateIndices`).
  if (fixedCandidateIndices.length > nRuns) {
    throw new Error(
      `fixedCandidateIndices length (${fixedCandidateIndices.length}) cannot exceed nRuns (${nRuns}).`
    );
  }
  const fixedFeasibleIndices: number[] = [];
  const seenFixed = new Set<number>();
  for (const globalIdx of fixedCandidateIndices) {
    if (!Number.isInteger(globalIdx) || globalIdx < 0 || globalIdx >= normalizedCandidates.length) {
      throw new Error(`fixedCandidateIndices contains out-of-range index ${String(globalIdx)}.`);
    }
    const feasIdx = globalToFeasible.get(globalIdx);
    if (feasIdx === undefined) {
      throw new Error(
        `Locked candidate index ${globalIdx} is excluded by safety/feasibility rules and cannot be included.`
      );
    }
    if (!allowReplicates && seenFixed.has(feasIdx)) {
      throw new Error(
        `Duplicate locked candidate index ${globalIdx} is not allowed when allowReplicates is false.`
      );
    }
    seenFixed.add(feasIdx);
    fixedFeasibleIndices.push(feasIdx);
  }

  // Verify the feasible candidate set spans R^p and run multi-start Fedorov exchange.
  let bestTrajectory: FedorovTrajectoryOutcome | null = null;
  let bestStartIdx = 0;

  for (let s = 0; s < nStarts; s += 1) {
    const rng = s === 0 ? null : createMulberry32((seed + Math.imul(s, 0x9e3779b9)) >>> 0);
    const initialDesign = buildInitialFullRankDesign(
      feasibleModelRows,
      nRuns,
      p,
      fixedFeasibleIndices,
      allowReplicates,
      rng
    );

    const outcome = runFedorovExchangeTrajectory(
      feasibleModelRows,
      feasibleGlobalIndices,
      initialDesign.selectedFeasibleIndices,
      initialDesign.lockedMask,
      allowReplicates,
      maxIterations,
      tolerance
    );

    if (bestTrajectory === null || outcome.logDetXtX > bestTrajectory.logDetXtX + 1e-12) {
      bestTrajectory = outcome;
      bestStartIdx = s;
    }
  }

  const winner = bestTrajectory!;

  // Canonicalize final selected slots by ascending global candidateIndex (locked runs first on ties).
  const slotOrder = winner.selectedFeasibleIndices
    .map((feasIdx, slot) => ({
      feasIdx,
      globalIdx: feasibleGlobalIndices[feasIdx],
      locked: winner.lockedMask[slot],
    }))
    .sort((a, b) => {
      if (a.globalIdx !== b.globalIdx) return a.globalIdx - b.globalIdx;
      if (a.locked !== b.locked) return a.locked ? -1 : 1;
      return 0;
    });

  const designMatrix = slotOrder.map((entry) => [...feasibleModelRows[entry.feasIdx]]);
  const informationMatrix = computeXtX(designMatrix, p);
  const chol = choleskyDecompose(informationMatrix);
  if (!chol) {
    throw new Error("Final selected design information matrix X^T X failed Cholesky positive-definiteness check.");
  }

  const logDetXtX = choleskyLogDet(chol);
  const detXtX = logDetXtX > 709 ? Number.POSITIVE_INFINITY : Math.exp(logDetXtX);
  const dispersionMatrix = choleskyInvert(chol);
  const dCriterion = Math.exp(logDetXtX / p);
  const dEfficiency = dCriterion / nRuns;

  const traceDispersion = matrixTrace(dispersionMatrix);
  const aEfficiency = p / (nRuns * traceDispersion);

  // Kiefer-Wolfowitz G-efficiency & I-criterion across all feasible candidates.
  let maxCandPredVar = 0;
  let sumCandPredVar = 0;
  for (let c = 0; c < mFeasible; c += 1) {
    const row = feasibleModelRows[c];
    const predVar = quadraticForm(dispersionMatrix, row);
    if (predVar > maxCandPredVar) {
      maxCandPredVar = predVar;
    }
    sumCandPredVar += predVar;
  }
  const maxScaledPredictionVariance = nRuns * maxCandPredVar;
  const meanScaledPredictionVariance = (nRuns * sumCandPredVar) / mFeasible;
  const gEfficiency = p / maxScaledPredictionVariance;

  // Eigenvalues & spectral condition number of X^T X via cyclic Jacobi solver.
  const eigenvaluesXtX = jacobiSymmetricEigenvalues(informationMatrix);
  const lambdaMax = eigenvaluesXtX[0];
  const lambdaMin = Math.max(eigenvaluesXtX[eigenvaluesXtX.length - 1], 1e-300);
  const conditionNumberXtX = lambdaMax / lambdaMin;
  const eEfficiency = lambdaMin / nRuns;

  // Multiplicity per global candidate index.
  const multiplicityMap = new Map<number, number>();
  for (const entry of slotOrder) {
    multiplicityMap.set(entry.globalIdx, (multiplicityMap.get(entry.globalIdx) ?? 0) + 1);
  }

  const selectedRuns: FedorovSelectedRun[] = slotOrder.map((entry, idx) => {
    const cand = normalizedCandidates[entry.globalIdx];
    const modelRow = feasibleModelRows[entry.feasIdx];
    const leverage = quadraticForm(dispersionMatrix, modelRow);
    return {
      runNumber: idx + 1,
      candidateIndex: entry.globalIdx,
      candidateId: cand.id,
      values: cand.values,
      codedValues: feasibleCodedValues[entry.feasIdx],
      modelRow: [...modelRow],
      leverage,
      scaledPredictionVariance: nRuns * leverage,
      locked: entry.locked,
      multiplicity: multiplicityMap.get(entry.globalIdx) ?? 1,
    };
  });

  // Per-parameter SE multipliers & exact VIFs.
  const hasIntercept = termSpecs.some((t) => t.kind === "intercept");
  const parameterDiagnostics: FedorovParameterDiagnostic[] = termSpecs.map((spec, j) => {
    const varianceMultiplier = Math.max(0, dispersionMatrix[j][j]);
    const stdErrMultiplier = Math.sqrt(varianceMultiplier);
    let vif = 1;
    if (spec.kind !== "intercept") {
      if (hasIntercept) {
        let meanCol = 0;
        for (let i = 0; i < nRuns; i += 1) {
          meanCol += designMatrix[i][j];
        }
        meanCol /= nRuns;
        let sxx = 0;
        for (let i = 0; i < nRuns; i += 1) {
          const diff = designMatrix[i][j] - meanCol;
          sxx += diff * diff;
        }
        vif = sxx > 0 ? Math.max(1, sxx * varianceMultiplier) : 1;
      } else {
        let sumSq = 0;
        for (let i = 0; i < nRuns; i += 1) {
          const val = designMatrix[i][j];
          sumSq += val * val;
        }
        vif = sumSq > 0 ? Math.max(1, sumSq * varianceMultiplier) : 1;
      }
    }
    return {
      termLabel: termLabels[j],
      termSpec: spec,
      varianceMultiplier,
      stdErrMultiplier,
      vif,
    };
  });

  return {
    nRuns,
    nParameters: p,
    termLabels,
    termSpecs,
    factorBounds,
    totalCandidates: normalizedCandidates.length,
    feasibleCandidateCount: mFeasible,
    excludedCandidates,
    selectedRuns,
    selectedCandidateIndices: selectedRuns.map((r) => r.candidateIndex),
    designMatrix,
    informationMatrix,
    dispersionMatrix,
    logDetXtX,
    detXtX,
    dCriterion,
    dEfficiency,
    dEfficiencyPercent: 100 * dEfficiency,
    aEfficiency,
    aEfficiencyPercent: 100 * aEfficiency,
    gEfficiency,
    gEfficiencyPercent: 100 * gEfficiency,
    eEfficiency,
    maxScaledPredictionVariance,
    meanScaledPredictionVariance,
    conditionNumberXtX,
    eigenvaluesXtX,
    parameterDiagnostics,
    exchangeHistory: winner.exchangeHistory,
    iterations: winner.iterations,
    converged: winner.converged,
    winningStartIndex: bestStartIdx,
  };
}

interface NormalizedCandidate {
  readonly id: string;
  readonly values: Readonly<Record<string, number>>;
  readonly forbidden: boolean;
  readonly forbiddenReason?: string;
}

interface FedorovTrajectoryOutcome {
  readonly selectedFeasibleIndices: number[];
  readonly lockedMask: boolean[];
  readonly logDetXtX: number;
  readonly exchangeHistory: FedorovExchangeStep[];
  readonly iterations: number;
  readonly converged: boolean;
}

function validateFactorDefinitions(factors: readonly FedorovFactorDefinition[]): void {
  if (factors.length === 0) {
    throw new Error("At least one factor must be provided.");
  }
  const seen = new Set<string>();
  for (const factor of factors) {
    const trimmed = factor.name.trim();
    if (trimmed.length === 0) {
      throw new Error("Factor names must be non-empty strings.");
    }
    if (seen.has(factor.name)) {
      throw new Error(`Duplicate factor name "${factor.name}".`);
    }
    seen.add(factor.name);
    if (factor.min !== undefined && !Number.isFinite(factor.min)) {
      throw new Error(`Factor "${factor.name}" has non-finite min.`);
    }
    if (factor.max !== undefined && !Number.isFinite(factor.max)) {
      throw new Error(`Factor "${factor.name}" has non-finite max.`);
    }
  }
}

function isCandidateRowObject(
  entry: FedorovCandidateRow | Readonly<Record<string, number>>,
  factorNames: readonly string[]
): entry is FedorovCandidateRow {
  if (typeof entry !== "object" || entry === null) return false;
  const maybeRow = entry as Partial<FedorovCandidateRow>;
  if (typeof maybeRow.values === "object" && maybeRow.values !== null) {
    // Disambiguate against the rare case of a factor literally named "values" whose value is numeric.
    const rawValuesField = (entry as Record<string, unknown>)["values"];
    if (typeof rawValuesField === "object" && rawValuesField !== null) {
      return !factorNames.includes("values") || typeof rawValuesField !== "number";
    }
  }
  return false;
}

function normalizeCandidates(
  factors: readonly FedorovFactorDefinition[],
  rawCandidates?: readonly (FedorovCandidateRow | Readonly<Record<string, number>>)[]
): NormalizedCandidate[] {
  const factorNames = factors.map((f) => f.name);
  const source = rawCandidates ?? generateCandidateGrid(factors);

  return source.map((entry, idx) => {
    const rowObj = isCandidateRowObject(entry, factorNames)
      ? entry
      : { values: entry as Readonly<Record<string, number>> };

    const cleanValues: Record<string, number> = {};
    for (const name of factorNames) {
      const val = rowObj.values[name];
      if (typeof val !== "number" || !Number.isFinite(val)) {
        throw new Error(
          `Candidate at index ${idx} is missing a finite numeric value for factor "${name}".`
        );
      }
      cleanValues[name] = val;
    }

    return {
      id: rowObj.id ?? `cand-${idx}`,
      values: cleanValues,
      forbidden: Boolean(rowObj.forbidden),
      forbiddenReason: rowObj.forbiddenReason,
    };
  });
}

function compareValue(lhs: number, op: FedorovComparisonOperator, rhs: number): boolean {
  switch (op) {
    case "<":
      return lhs < rhs;
    case "<=":
      return lhs <= rhs;
    case ">":
      return lhs > rhs;
    case ">=":
      return lhs >= rhs;
    case "==":
      return Math.abs(lhs - rhs) <= 1e-12;
  }
}

function evaluateExclusionReasons(
  cand: NormalizedCandidate,
  index: number,
  forbiddenRules: readonly FedorovForbiddenRule[],
  isForbidden?: (values: Readonly<Record<string, number>>, candidateIndex: number) => boolean | string
): string[] {
  const reasons: string[] = [];
  if (cand.forbidden) {
    reasons.push(cand.forbiddenReason ?? "Candidate marked forbidden");
  }

  for (const rule of forbiddenRules) {
    if (rule.kind === "linear") {
      let sum = 0;
      for (const [factorName, coeff] of Object.entries(rule.coefficients)) {
        const x = cand.values[factorName];
        if (x === undefined) {
          throw new Error(`Linear forbiddenRule references unknown factor "${factorName}".`);
        }
        sum += coeff * x;
      }
      if (compareValue(sum, rule.operator, rule.threshold)) {
        reasons.push(rule.reason);
      }
    } else if (rule.kind === "zone") {
      if (rule.conditions.length === 0) continue;
      let allMatch = true;
      for (const cond of rule.conditions) {
        const x = cand.values[cond.factor];
        if (x === undefined) {
          throw new Error(`Zone forbiddenRule references unknown factor "${cond.factor}".`);
        }
        if (!compareValue(x, cond.operator, cond.value)) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        reasons.push(rule.reason);
      }
    } else if (rule.kind === "predicate") {
      if (rule.test(cand.values, index)) {
        reasons.push(rule.reason);
      }
    }
  }

  if (isForbidden) {
    const verdict = isForbidden(cand.values, index);
    if (typeof verdict === "string" && verdict.trim().length > 0) {
      reasons.push(verdict);
    } else if (verdict === true) {
      reasons.push("Excluded by custom isForbidden predicate");
    }
  }

  return reasons;
}

function evaluateModelRow(
  codedValues: Readonly<Record<string, number>>,
  termSpecs: readonly FedorovModelTermSpec[]
): number[] {
  return termSpecs.map((spec) => {
    switch (spec.kind) {
      case "intercept":
        return 1;
      case "linear":
        return codedValues[spec.factor];
      case "interaction":
        return codedValues[spec.factors[0]] * codedValues[spec.factors[1]];
      case "quadratic": {
        const v = codedValues[spec.factor];
        return v * v;
      }
    }
  });
}

/**
 * Constructs a guaranteed full-rank `N`-run starting design:
 * 1. Locks in `fixedFeasibleIndices` and extracts an orthonormal basis for their row span.
 * 2. Completes the basis to full rank `p` via greedy (Start 0) or seeded randomized high-residual
 *    Modified Gram-Schmidt pivoting over feasible candidates.
 * 3. Augments from current size up to `N` runs via Dykstra's sequential D-optimal criterion
 *    `argmax_c x_c^T (X^T X)^(-1) x_c` (or seeded stochastic weighting on starts `s >= 1`).
 */
function buildInitialFullRankDesign(
  feasibleModelRows: readonly (readonly number[])[],
  nRuns: number,
  p: number,
  fixedFeasibleIndices: readonly number[],
  allowReplicates: boolean,
  rng: (() => number) | null
): { selectedFeasibleIndices: number[]; lockedMask: boolean[] } {
  const mFeasible = feasibleModelRows.length;
  const selected: number[] = [];
  const lockedMask: boolean[] = [];
  const used = new Uint8Array(mFeasible);
  const basis: number[][] = [];

  const appendBasisIfIndependent = (row: readonly number[]): boolean => {
    const residual = [...row];
    // Two-pass Modified Gram-Schmidt for numerical orthogonality.
    for (let pass = 0; pass < 2; pass += 1) {
      for (const q of basis) {
        const proj = dot(q, residual);
        for (let j = 0; j < p; j += 1) {
          residual[j] -= proj * q[j];
        }
      }
    }
    const normSq = dot(residual, residual);
    if (normSq > RANK_EPS) {
      const invNorm = 1 / Math.sqrt(normSq);
      basis.push(residual.map((v) => v * invNorm));
      return true;
    }
    return false;
  };

  for (const feasIdx of fixedFeasibleIndices) {
    selected.push(feasIdx);
    lockedMask.push(true);
    used[feasIdx] = 1;
    appendBasisIfIndependent(feasibleModelRows[feasIdx]);
  }

  const remainingRankNeeded = p - basis.length;
  if (selected.length + remainingRankNeeded > nRuns) {
    throw new Error(
      `Locked runs leave only ${nRuns - selected.length} free slot(s), which is insufficient to complete the remaining ${remainingRankNeeded} linearly independent model dimension(s).`
    );
  }

  // Complete full rank p via pivoted Gram-Schmidt volume maximization.
  while (basis.length < p) {
    const residualsSq = new Float64Array(mFeasible);
    let maxNormSq = 0;

    for (let c = 0; c < mFeasible; c += 1) {
      if (!allowReplicates && used[c] === 1) continue;
      // Note: any row already in the current span has residual ~ 0 anyway.
      const r = [...feasibleModelRows[c]];
      for (const q of basis) {
        const proj = dot(q, r);
        for (let j = 0; j < p; j += 1) {
          r[j] -= proj * q[j];
        }
      }
      const normSq = dot(r, r);
      residualsSq[c] = normSq;
      if (normSq > maxNormSq) {
        maxNormSq = normSq;
      }
    }

    if (maxNormSq <= RANK_EPS) {
      throw new Error(
        `Model is unidentifiable (rank-deficient) on the feasible candidate set: achieved rank ${basis.length} < nParameters (${p}).`
      );
    }

    let chosen = -1;
    if (rng === null) {
      for (let c = 0; c < mFeasible; c += 1) {
        if (!allowReplicates && used[c] === 1) continue;
        if (chosen === -1 || residualsSq[c] > residualsSq[chosen] + 1e-15) {
          chosen = c;
        }
      }
    } else {
      const threshold = 0.15 * maxNormSq;
      const pool: number[] = [];
      for (let c = 0; c < mFeasible; c += 1) {
        if (!allowReplicates && used[c] === 1) continue;
        if (residualsSq[c] >= threshold) {
          pool.push(c);
        }
      }
      chosen = pool[Math.floor(rng() * pool.length)];
    }

    selected.push(chosen);
    lockedMask.push(false);
    used[chosen] = 1;
    appendBasisIfIndependent(feasibleModelRows[chosen]);
  }

  if (selected.length < nRuns) {
    const currentRows = selected.map((idx) => feasibleModelRows[idx]);
    const xtx = computeXtX(currentRows, p);
    const chol = choleskyDecompose(xtx);
    if (!chol) {
      throw new Error("Failed to factorize initial full-rank basis X^T X.");
    }
    let dispersion = choleskyInvert(chol);

    while (selected.length < nRuns) {
      let chosen = -1;
      if (rng === null) {
        let bestVar = -1;
        for (let c = 0; c < mFeasible; c += 1) {
          if (!allowReplicates && used[c] === 1) continue;
          const v = quadraticForm(dispersion, feasibleModelRows[c]);
          if (v > bestVar + 1e-15) {
            bestVar = v;
            chosen = c;
          }
        }
      } else {
        const eligible: number[] = [];
        const weights: number[] = [];
        let totalWeight = 0;
        for (let c = 0; c < mFeasible; c += 1) {
          if (!allowReplicates && used[c] === 1) continue;
          const w = 1 + Math.max(0, quadraticForm(dispersion, feasibleModelRows[c]));
          eligible.push(c);
          weights.push(w);
          totalWeight += w;
        }
        let target = rng() * totalWeight;
        chosen = eligible[eligible.length - 1];
        for (let k = 0; k < eligible.length; k += 1) {
          target -= weights[k];
          if (target <= 0) {
            chosen = eligible[k];
            break;
          }
        }
      }

      const xNew = feasibleModelRows[chosen];
      const uNew = matVec(dispersion, xNew);
      const vNew = dot(xNew, uNew);
      const scale = 1 / (1 + vNew);
      // Rank-1 Sherman-Morrison dispersion update for sequential augmentation.
      const nextDisp: number[][] = Array.from({ length: p }, (_, r) => {
        const rowArr = new Array<number>(p);
        for (let col = 0; col < p; col += 1) {
          rowArr[col] = dispersion[r][col] - scale * uNew[r] * uNew[col];
        }
        return rowArr;
      });
      dispersion = nextDisp;
      selected.push(chosen);
      lockedMask.push(false);
      used[chosen] = 1;
    }
  }

  return { selectedFeasibleIndices: selected, lockedMask };
}

/**
 * Executes iterative steepest-ascent rank-2 Fedorov determinant exchanges on a starting design.
 */
function runFedorovExchangeTrajectory(
  feasibleModelRows: readonly (readonly number[])[],
  feasibleGlobalIndices: readonly number[],
  initialSelected: readonly number[],
  lockedMask: readonly boolean[],
  allowReplicates: boolean,
  maxIterations: number,
  tolerance: number
): FedorovTrajectoryOutcome {
  const nRuns = initialSelected.length;
  const mFeasible = feasibleModelRows.length;
  const p = feasibleModelRows[0].length;

  const selected = [...initialSelected];
  const counts = new Int32Array(mFeasible);
  for (const c of selected) {
    counts[c] += 1;
  }

  const refreshDispersionAndLogDet = (
    indices: readonly number[]
  ): { dispersion: number[][]; logDet: number } | null => {
    const rows = indices.map((idx) => feasibleModelRows[idx]);
    const xtx = computeXtX(rows, p);
    const chol = choleskyDecompose(xtx);
    if (!chol) return null;
    return {
      dispersion: choleskyInvert(chol),
      logDet: choleskyLogDet(chol),
    };
  };

  const initFactor = refreshDispersionAndLogDet(selected);
  if (!initFactor) {
    throw new Error("Initial design matrix X^T X is not positive definite.");
  }

  let dispersion = initFactor.dispersion;
  let currentLogDet = initFactor.logDet;
  const exchangeHistory: FedorovExchangeStep[] = [];
  let converged = false;
  let iterations = 0;

  // Workspace buffers for V * x_c and x_c^T V x_c across all feasible candidates.
  const uCand: number[][] = Array.from({ length: mFeasible }, () => new Array<number>(p).fill(0));
  const vCand = new Float64Array(mFeasible);

  for (let iter = 1; iter <= maxIterations; iter += 1) {
    // Precompute u_c = V x_c and v_c = x_c^T V x_c in O(M * p^2).
    for (let c = 0; c < mFeasible; c += 1) {
      const row = feasibleModelRows[c];
      const u = uCand[c];
      let quad = 0;
      for (let r = 0; r < p; r += 1) {
        let sum = 0;
        const vRow = dispersion[r];
        for (let col = 0; col < p; col += 1) {
          sum += vRow[col] * row[col];
        }
        u[r] = sum;
        quad += row[r] * sum;
      }
      vCand[c] = quad;
    }

    // Find global steepest-ascent rank-2 swap (slotOut, candIn) maximizing Delta.
    let bestDelta = tolerance;
    let bestSlot = -1;
    let bestCandIn = -1;

    for (let slot = 0; slot < nRuns; slot += 1) {
      if (lockedMask[slot]) continue;
      const candOut = selected[slot];
      const vOut = vCand[candOut];
      const uOut = uCand[candOut];

      for (let candIn = 0; candIn < mFeasible; candIn += 1) {
        if (candIn === candOut) continue;
        if (!allowReplicates && counts[candIn] > 0) continue;

        const vIn = vCand[candIn];
        const xIn = feasibleModelRows[candIn];
        let vCross = 0;
        for (let j = 0; j < p; j += 1) {
          vCross += xIn[j] * uOut[j];
        }

        const delta = vIn - vOut + vCross * vCross - vIn * vOut;
        if (delta > bestDelta + 1e-15) {
          bestDelta = delta;
          bestSlot = slot;
          bestCandIn = candIn;
        }
      }
    }

    if (bestSlot === -1) {
      converged = true;
      break;
    }

    const candOut = selected[bestSlot];

    // Guard tiny near-threshold swaps with exact Cholesky logDet verification to prevent numerical cycling.
    if (bestDelta < 1e-6 || iter % 10 === 0) {
      const trialIndices = [...selected];
      trialIndices[bestSlot] = bestCandIn;
      const refreshed = refreshDispersionAndLogDet(trialIndices);
      if (!refreshed || refreshed.logDet <= currentLogDet + 1e-12) {
        converged = true;
        break;
      }
      counts[candOut] -= 1;
      counts[bestCandIn] += 1;
      selected[bestSlot] = bestCandIn;
      dispersion = refreshed.dispersion;
      const exactRelativeGain = Math.expm1(refreshed.logDet - currentLogDet);
      currentLogDet = refreshed.logDet;
      iterations = iter;
      const dCrit = Math.exp(currentLogDet / p);
      exchangeHistory.push({
        iteration: iter,
        outgoingRunSlot: bestSlot,
        outgoingCandidateIndex: feasibleGlobalIndices[candOut],
        incomingCandidateIndex: feasibleGlobalIndices[bestCandIn],
        relativeDetGain: exactRelativeGain,
        dCriterion: dCrit,
        dEfficiency: dCrit / nRuns,
      });
      continue;
    }

    // Exact singularity-free rank-2 Woodbury dispersion update:
    // V' = V - (1 / (1 + Delta)) * [ (1 - vOut) uIn uIn^T + vCross (uIn uOut^T + uOut uIn^T) - (1 + vIn) uOut uOut^T ]
    const uIn = uCand[bestCandIn];
    const uOut = uCand[candOut];
    const vIn = vCand[bestCandIn];
    const vOut = vCand[candOut];
    const vCross = dot(feasibleModelRows[bestCandIn], uOut);
    const invDenom = 1 / (1 + bestDelta);
    const cInIn = (1 - vOut) * invDenom;
    const cCross = vCross * invDenom;
    const cOutOut = -(1 + vIn) * invDenom;

    for (let r = 0; r < p; r += 1) {
      const uInR = uIn[r];
      const uOutR = uOut[r];
      const dispRow = dispersion[r];
      for (let col = r; col < p; col += 1) {
        const update =
          cInIn * uInR * uIn[col] +
          cCross * (uInR * uOut[col] + uOutR * uIn[col]) +
          cOutOut * uOutR * uOut[col];
        const updatedVal = dispRow[col] - update;
        dispRow[col] = updatedVal;
        dispersion[col][r] = updatedVal;
      }
    }

    counts[candOut] -= 1;
    counts[bestCandIn] += 1;
    selected[bestSlot] = bestCandIn;
    currentLogDet += Math.log1p(bestDelta);
    iterations = iter;

    const dCrit = Math.exp(currentLogDet / p);
    exchangeHistory.push({
      iteration: iter,
      outgoingRunSlot: bestSlot,
      outgoingCandidateIndex: feasibleGlobalIndices[candOut],
      incomingCandidateIndex: feasibleGlobalIndices[bestCandIn],
      relativeDetGain: bestDelta,
      dCriterion: dCrit,
      dEfficiency: dCrit / nRuns,
    });
  }

  // Final exact Cholesky log-determinant synchronization.
  const finalFactor = refreshDispersionAndLogDet(selected);
  if (finalFactor) {
    currentLogDet = finalFactor.logDet;
  }

  return {
    selectedFeasibleIndices: selected,
    lockedMask: [...lockedMask],
    logDetXtX: currentLogDet,
    exchangeHistory,
    iterations,
    converged,
  };
}

function dot(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    sum += a[i] * b[i];
  }
  return sum;
}

function matVec(mat: readonly (readonly number[])[], vec: readonly number[]): number[] {
  const n = mat.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    const row = mat[i];
    for (let j = 0; j < row.length; j += 1) {
      sum += row[j] * vec[j];
    }
    out[i] = sum;
  }
  return out;
}

function quadraticForm(mat: readonly (readonly number[])[], vec: readonly number[]): number {
  let total = 0;
  const n = mat.length;
  for (let i = 0; i < n; i += 1) {
    let rowDot = 0;
    const row = mat[i];
    for (let j = 0; j < n; j += 1) {
      rowDot += row[j] * vec[j];
    }
    total += vec[i] * rowDot;
  }
  return total;
}

function computeXtX(rows: readonly (readonly number[])[], p: number): number[][] {
  const xtx: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (const row of rows) {
    for (let i = 0; i < p; i += 1) {
      const ri = row[i];
      const targetRow = xtx[i];
      for (let j = i; j < p; j += 1) {
        targetRow[j] += ri * row[j];
      }
    }
  }
  for (let i = 0; i < p; i += 1) {
    for (let j = 0; j < i; j += 1) {
      xtx[i][j] = xtx[j][i];
    }
  }
  return xtx;
}

function choleskyDecompose(a: readonly (readonly number[])[]): number[][] | null {
  const n = a.length;
  const l: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = a[i][j];
      for (let k = 0; k < j; k += 1) {
        sum -= l[i][k] * l[j][k];
      }
      if (i === j) {
        if (!Number.isFinite(sum) || sum <= CHOLESKY_PIVOT_EPS) {
          return null;
        }
        l[i][i] = Math.sqrt(sum);
      } else {
        l[i][j] = sum / l[j][j];
      }
    }
  }
  return l;
}

function choleskyLogDet(l: readonly (readonly number[])[]): number {
  let sumLogDiag = 0;
  for (let i = 0; i < l.length; i += 1) {
    sumLogDiag += Math.log(l[i][i]);
  }
  return 2 * sumLogDiag;
}

function choleskyInvert(l: readonly (readonly number[])[]): number[][] {
  const n = l.length;
  const inv: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const y = new Array<number>(n);
  const x = new Array<number>(n);

  for (let col = 0; col < n; col += 1) {
    for (let i = 0; i < n; i += 1) {
      let sum = i === col ? 1 : 0;
      for (let k = 0; k < i; k += 1) {
        sum -= l[i][k] * y[k];
      }
      y[i] = sum / l[i][i];
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      let sum = y[i];
      for (let k = i + 1; k < n; k += 1) {
        sum -= l[k][i] * x[k];
      }
      x[i] = sum / l[i][i];
      inv[i][col] = x[i];
    }
  }

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const sym = 0.5 * (inv[i][j] + inv[j][i]);
      inv[i][j] = sym;
      inv[j][i] = sym;
    }
  }

  return inv;
}

function matrixTrace(a: readonly (readonly number[])[]): number {
  let tr = 0;
  for (let i = 0; i < a.length; i += 1) {
    tr += a[i][i];
  }
  return tr;
}

/**
 * Computes all eigenvalues of a real symmetric matrix sorted descending via cyclic Jacobi rotations.
 */
function jacobiSymmetricEigenvalues(matrix: readonly (readonly number[])[]): number[] {
  const n = matrix.length;
  if (n === 1) {
    return [matrix[0][0]];
  }
  const a: number[][] = matrix.map((row) => [...row]);
  const maxSweeps = 80;

  for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
    let offDiagNormSq = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        offDiagNormSq += a[i][j] * a[i][j];
      }
    }
    if (offDiagNormSq < 1e-28) {
      break;
    }

    for (let p = 0; p < n - 1; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const apq = a[p][q];
        if (Math.abs(apq) <= 1e-16) continue;

        const app = a[p][p];
        const aqq = a[q][q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        a[p][p] = app - t * apq;
        a[q][q] = aqq + t * apq;
        a[p][q] = 0;
        a[q][p] = 0;

        for (let k = 0; k < n; k += 1) {
          if (k === p || k === q) continue;
          const akp = a[k][p];
          const akq = a[k][q];
          const newKp = c * akp - s * akq;
          const newKq = s * akp + c * akq;
          a[k][p] = newKp;
          a[p][k] = newKp;
          a[k][q] = newKq;
          a[q][k] = newKq;
        }
      }
    }
  }

  return a.map((row, idx) => row[idx]).sort((x, y) => y - x);
}

/**
 * Fast deterministic 32-bit `mulberry32` PRNG returning uniform `[0, 1)` floats.
 */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
