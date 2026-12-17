/**
 * Sequential Modified Nelder-Mead Simplex Wet-Lab Optimization Advisor
 *
 * Deterministic chemometrics & experimental-design engine implementing:
 * - Spendley-Hext-Himsworth regular equilateral & orthogonal-corner initial simplex generation
 * - Modified Nelder-Mead variable-size simplex geometry (Nelder & Mead 1965; Deming & Morgan 1973;
 *   Lagarias et al. 1998) for both response maximization and minimization
 * - Exact factor-bound `[min, max]` clamping with per-factor boundary violation tracking and
 *   optional bench-instrument setpoint resolution rounding
 * - Normalized k-simplex hypervolume (LU/Gaussian determinant with partial pivoting) and
 *   regular-simplex shape quality ratio for boundary-collapse / hyperplane-degeneracy auditing
 * - Sequential wet-lab step state machine advising reflection, expansion, outside contraction,
 *   inside contraction, or shrink moves one bench experiment at a time
 */

export type OptimizationGoal = "maximize" | "minimize";

export type SimplexMoveOperation =
  | "reflection"
  | "expansion"
  | "outside-contraction"
  | "inside-contraction"
  | "shrink";

export type SimplexVertexRole = "best" | "intermediate" | "second-worst" | "worst";

export interface SimplexFactorSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly unit?: string;
  /** Optional physical instrument setpoint rounding quantum (e.g. 0.1 °C or 0.05 mL). */
  readonly resolution?: number;
}

export interface SimplexVertex {
  readonly id?: string;
  readonly coordinates: readonly number[];
  readonly response: number;
  readonly label?: string;
}

export interface RankedSimplexVertex {
  readonly id: string;
  readonly originalIndex: number;
  /** 0 = best vertex, k - 1 = second-worst vertex, k = worst vertex. */
  readonly rank: number;
  readonly role: SimplexVertexRole;
  readonly coordinates: readonly number[];
  readonly normalizedCoordinates: readonly number[];
  readonly response: number;
  readonly label?: string;
}

export interface NelderMeadCoefficients {
  /** Reflection coefficient (standard: 1.0, must satisfy alpha > 0). */
  readonly alpha: number;
  /** Expansion coefficient relative to reflection step (standard: 2.0, must satisfy gamma > max(1, alpha)). */
  readonly gamma: number;
  /** Contraction coefficient for outside & inside contraction (standard: 0.5, must satisfy 0 < beta < 1). */
  readonly beta: number;
  /** Shrink coefficient towards best vertex (standard: 0.5, must satisfy 0 < sigma < 1). */
  readonly sigma: number;
}

export interface SimplexConvergenceTolerances {
  /** Absolute spread |y_best - y_worst| threshold for response convergence (default: 1e-6). */
  readonly responseSpreadTolerance?: number;
  /** Maximum normalized [0, 1]^k edge length threshold for spatial convergence (default: 1e-4). */
  readonly normalizedEdgeTolerance?: number;
  /** Regular-simplex quality ratio threshold below which hyperplane degeneracy is flagged (default: 1e-8). */
  readonly degeneracyRegularityThreshold?: number;
}

export interface ClampedFactorDetail {
  readonly factorIndex: number;
  readonly factorName: string;
  readonly unclampedValue: number;
  readonly clampedValue: number;
  readonly boundHit: "min" | "max";
}

export interface ClampedCoordinateResult {
  readonly coordinates: readonly number[];
  readonly unclampedCoordinates: readonly number[];
  readonly benchRoundedCoordinates: readonly number[];
  readonly normalizedCoordinates: readonly number[];
  readonly wasClamped: boolean;
  readonly clampedFactors: readonly ClampedFactorDetail[];
  readonly factorSettings: Readonly<Record<string, number>>;
}

export interface CandidateTrialPoint extends ClampedCoordinateResult {
  readonly operation: SimplexMoveOperation;
}

export interface SimplexCandidateSet {
  readonly reflection: CandidateTrialPoint;
  readonly expansion: CandidateTrialPoint;
  readonly outsideContraction: CandidateTrialPoint;
  readonly insideContraction: CandidateTrialPoint;
  /** k shrunk points moving vertices rank 1..k toward the best vertex (rank 0). */
  readonly shrinkPoints: readonly CandidateTrialPoint[];
}

export interface SimplexConvergenceDiagnostics {
  readonly isConverged: boolean;
  readonly responseSpread: number;
  readonly responseMean: number;
  readonly responseSampleStdDev: number;
  readonly maxNormalizedEdgeLength: number;
  readonly minNormalizedEdgeLength: number;
  readonly normalizedSimplexVolume: number;
  readonly physicalSimplexVolume: number;
  /** Ratio in [0, 1] of actual normalized simplex volume to an equilateral k-simplex of edge maxNormalizedEdgeLength. */
  readonly regularityRatio: number;
  readonly isDegenerate: boolean;
  /** True if boundary clamping caused the reflected point to coincide with an existing retained vertex or centroid. */
  readonly boundaryCollapsedReflection: boolean;
  readonly warnings: readonly string[];
}

export interface SimplexGeometrySummary {
  readonly dimension: number;
  readonly goal: OptimizationGoal;
  readonly coefficients: NelderMeadCoefficients;
  readonly rankedVertices: readonly RankedSimplexVertex[];
  readonly bestVertex: RankedSimplexVertex;
  readonly secondWorstVertex: RankedSimplexVertex;
  readonly worstVertex: RankedSimplexVertex;
  /** Centroid of the k retained vertices excluding worstVertex. */
  readonly centroidExcludingWorst: readonly number[];
  readonly normalizedCentroidExcludingWorst: readonly number[];
  readonly candidates: SimplexCandidateSet;
  readonly diagnostics: SimplexConvergenceDiagnostics;
}

export interface EvaluatedTrialPoint {
  readonly id?: string;
  /** Optional actual coordinates run on the bench; defaults to the exact bound-clamped candidate coordinates. */
  readonly coordinates?: readonly number[];
  readonly response: number;
  readonly label?: string;
}

export interface SimplexStageEvaluation {
  /** Evaluated reflection trial (x_R, y_R) for the input k + 1 simplex. */
  readonly reflection?: EvaluatedTrialPoint;
  /** Evaluated expansion trial (x_E, y_E) when reflection strictly beat bestVertex. */
  readonly expansion?: EvaluatedTrialPoint;
  /** Evaluated outside-contraction trial (x_OC, y_OC) when reflection beat worstVertex but not secondWorstVertex. */
  readonly outsideContraction?: EvaluatedTrialPoint;
  /** Evaluated inside-contraction trial (x_IC, y_IC) when reflection was no better than worstVertex. */
  readonly insideContraction?: EvaluatedTrialPoint;
}

export interface SimplexStepResolution {
  readonly status: "awaiting-probe" | "accepted" | "shrink-required";
  readonly acceptedOperation?: Exclude<SimplexMoveOperation, "shrink">;
  readonly replacedWorstVertex?: RankedSimplexVertex;
  readonly acceptedVertex?: SimplexVertex;
  readonly rationale: string;
}

export interface SimplexAdvisorInput {
  readonly factors: readonly SimplexFactorSpec[];
  readonly vertices: readonly SimplexVertex[];
  readonly goal?: OptimizationGoal;
  readonly coefficients?: Partial<NelderMeadCoefficients>;
  readonly stageEvaluation?: SimplexStageEvaluation;
  readonly tolerances?: SimplexConvergenceTolerances;
}

export interface SimplexAdvisorResult {
  readonly goal: OptimizationGoal;
  readonly coefficients: NelderMeadCoefficients;
  /** Geometry and ranking of the input k + 1 simplex. */
  readonly inputGeometry: SimplexGeometrySummary;
  /** Centroid excluding worst vertex for the input k + 1 simplex. */
  readonly centroidExcludingWorst: readonly number[];
  /** True when stageEvaluation completed the step and replaced the worst vertex to form an updated simplex. */
  readonly simplexUpdated: boolean;
  /** Active simplex after applying any accepted trial replacement (equals input vertices if awaiting probe or shrink). */
  readonly activeSimplex: readonly RankedSimplexVertex[];
  /** Geometry of the active simplex (updated geometry when simplexUpdated is true). */
  readonly activeGeometry: SimplexGeometrySummary;
  readonly stepResolution: SimplexStepResolution;
  /** Primary recommended next wet-lab experiment (exact bound-clamped coordinates). */
  readonly recommendedTrial: CandidateTrialPoint;
  /** For shrink steps, contains all k bound-clamped shrink trials; otherwise contains [recommendedTrial]. */
  readonly recommendedBatchTrials: readonly CandidateTrialPoint[];
  readonly rationale: string;
}

export type InitialSimplexDesignMethod = "spendley-regular" | "orthogonal-corner";

export interface InitialSimplexOptions {
  readonly factors: readonly SimplexFactorSpec[];
  /** Starting vertex coordinates (length k); defaults to 25% above min along each factor range. */
  readonly startCoordinates?: readonly number[];
  /**
   * Relative step fraction in (0, 1] of each factor span (max - min), or per-factor physical step sizes.
   * Defaults to 0.25 of each factor's [min, max] span.
   */
  readonly stepFraction?: number;
  readonly physicalSteps?: readonly number[];
  readonly method?: InitialSimplexDesignMethod;
}

export interface InitialSimplexTrialSpec {
  readonly trialId: string;
  readonly vertexIndex: number;
  readonly coordinates: readonly number[];
  readonly benchRoundedCoordinates: readonly number[];
  readonly normalizedCoordinates: readonly number[];
  readonly wasClamped: boolean;
  readonly factorSettings: Readonly<Record<string, number>>;
}

export interface InitialSimplexDesign {
  readonly method: InitialSimplexDesignMethod;
  readonly dimension: number;
  readonly trials: readonly InitialSimplexTrialSpec[];
  readonly normalizedSimplexVolume: number;
  readonly regularityRatio: number;
}

export interface SequentialSimplexRunOptions {
  readonly factors: readonly SimplexFactorSpec[];
  readonly evaluate: (coordinates: readonly number[]) => number;
  readonly initialVertices?: readonly SimplexVertex[];
  readonly initialDesignOptions?: Omit<InitialSimplexOptions, "factors">;
  readonly goal?: OptimizationGoal;
  readonly coefficients?: Partial<NelderMeadCoefficients>;
  readonly tolerances?: SimplexConvergenceTolerances;
  readonly maxEvaluations?: number;
}

export interface SequentialSimplexHistoryEntry {
  readonly evaluationNumber: number;
  readonly phase: "initial" | SimplexMoveOperation;
  readonly coordinates: readonly number[];
  readonly response: number;
  readonly wasClamped: boolean;
}

export interface SequentialSimplexRunResult {
  readonly converged: boolean;
  readonly iterations: number;
  readonly totalEvaluations: number;
  readonly bestVertex: RankedSimplexVertex;
  readonly finalSimplex: readonly RankedSimplexVertex[];
  readonly finalDiagnostics: SimplexConvergenceDiagnostics;
  readonly history: readonly SequentialSimplexHistoryEntry[];
}

export const DEFAULT_NELDER_MEAD_COEFFICIENTS: NelderMeadCoefficients = {
  alpha: 1.0,
  gamma: 2.0,
  beta: 0.5,
  sigma: 0.5,
};

const DEFAULT_RESPONSE_TOLERANCE = 1e-6;
const DEFAULT_EDGE_TOLERANCE = 1e-4;
const DEFAULT_DEGENERACY_THRESHOLD = 1e-8;
const COINCIDENCE_EPSILON = 1e-12;

function validateFactors(factors: readonly SimplexFactorSpec[]): void {
  if (!Array.isArray(factors) || factors.length === 0) {
    throw new Error("At least one experimental factor (k >= 1) is required.");
  }
  const seenNames = new Set<string>();
  for (let j = 0; j < factors.length; j += 1) {
    const factor = factors[j];
    const trimmed = factor.name.trim();
    if (trimmed.length === 0) {
      throw new Error(`Factor at index ${j} must have a non-empty name.`);
    }
    if (seenNames.has(trimmed)) {
      throw new Error(`Duplicate factor name "${trimmed}" at index ${j}.`);
    }
    seenNames.add(trimmed);
    if (!Number.isFinite(factor.min) || !Number.isFinite(factor.max)) {
      throw new Error(`Factor "${trimmed}" must have finite [min, max] bounds.`);
    }
    if (factor.max <= factor.min) {
      throw new Error(
        `Factor "${trimmed}" must satisfy min < max (received [${factor.min}, ${factor.max}]).`
      );
    }
    if (
      factor.resolution !== undefined &&
      (!Number.isFinite(factor.resolution) || factor.resolution <= 0)
    ) {
      throw new Error(
        `Factor "${trimmed}" resolution must be a positive finite number when provided.`
      );
    }
  }
}

function resolveCoefficients(
  overrides?: Partial<NelderMeadCoefficients>
): NelderMeadCoefficients {
  const alpha = overrides?.alpha ?? DEFAULT_NELDER_MEAD_COEFFICIENTS.alpha;
  const gamma = overrides?.gamma ?? DEFAULT_NELDER_MEAD_COEFFICIENTS.gamma;
  const beta = overrides?.beta ?? DEFAULT_NELDER_MEAD_COEFFICIENTS.beta;
  const sigma = overrides?.sigma ?? DEFAULT_NELDER_MEAD_COEFFICIENTS.sigma;

  if (!Number.isFinite(alpha) || alpha <= 0) {
    throw new Error(`Nelder-Mead reflection coefficient alpha must be > 0 (received ${alpha}).`);
  }
  if (!Number.isFinite(gamma) || gamma <= 1 || gamma <= alpha) {
    throw new Error(
      `Nelder-Mead expansion coefficient gamma must satisfy gamma > max(1, alpha) (received gamma=${gamma}, alpha=${alpha}).`
    );
  }
  if (!Number.isFinite(beta) || beta <= 0 || beta >= 1) {
    throw new Error(
      `Nelder-Mead contraction coefficient beta must satisfy 0 < beta < 1 (received ${beta}).`
    );
  }
  if (!Number.isFinite(sigma) || sigma <= 0 || sigma >= 1) {
    throw new Error(
      `Nelder-Mead shrink coefficient sigma must satisfy 0 < sigma < 1 (received ${sigma}).`
    );
  }

  return { alpha, gamma, beta, sigma };
}

function validateVertices(
  vertices: readonly SimplexVertex[],
  dimension: number
): void {
  const expectedCount = dimension + 1;
  if (!Array.isArray(vertices) || vertices.length !== expectedCount) {
    throw new Error(
      `Simplex for k=${dimension} factors requires exactly k + 1 = ${expectedCount} evaluated vertices (received ${vertices?.length ?? 0}).`
    );
  }
  for (let i = 0; i < vertices.length; i += 1) {
    const vertex = vertices[i];
    if (!Array.isArray(vertex.coordinates) || vertex.coordinates.length !== dimension) {
      throw new Error(
        `Vertex at index ${i} must have ${dimension} coordinates (received ${vertex.coordinates?.length ?? 0}).`
      );
    }
    for (let j = 0; j < dimension; j += 1) {
      if (!Number.isFinite(vertex.coordinates[j])) {
        throw new Error(`Vertex ${i} coordinate ${j} must be a finite number.`);
      }
    }
    if (!Number.isFinite(vertex.response)) {
      throw new Error(`Vertex ${i} response must be a finite number.`);
    }
  }
}

function isStrictlyBetter(a: number, b: number, goal: OptimizationGoal): boolean {
  return goal === "maximize" ? a > b : a < b;
}

function isAtLeastAsGood(a: number, b: number, goal: OptimizationGoal): boolean {
  return goal === "maximize" ? a >= b : a <= b;
}

function normalizeCoordinates(
  coordinates: readonly number[],
  factors: readonly SimplexFactorSpec[]
): number[] {
  return factors.map((f, j) => (coordinates[j] - f.min) / (f.max - f.min));
}

function euclideanDistance(a: readonly number[], b: readonly number[]): number {
  let sumSq = 0;
  for (let j = 0; j < a.length; j += 1) {
    const diff = a[j] - b[j];
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq);
}

function cleanNegativeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Clamps a proposed trial vector strictly into factor `[min, max]` bounds, recording
 * exact unclamped vs clamped values, boundary hits, normalized [0, 1]^k coordinates,
 * and optional bench-resolution rounded coordinates.
 */
export function clampToFactorBounds(
  unclampedCoordinates: readonly number[],
  factors: readonly SimplexFactorSpec[]
): ClampedCoordinateResult {
  validateFactors(factors);
  if (unclampedCoordinates.length !== factors.length) {
    throw new Error(
      `Coordinate vector length (${unclampedCoordinates.length}) does not match factor count (${factors.length}).`
    );
  }

  const coordinates: number[] = [];
  const benchRoundedCoordinates: number[] = [];
  const normalizedCoordinates: number[] = [];
  const clampedFactors: ClampedFactorDetail[] = [];
  const factorSettings: Record<string, number> = {};

  for (let j = 0; j < factors.length; j += 1) {
    const factor = factors[j];
    const raw = cleanNegativeZero(unclampedCoordinates[j]);
    if (!Number.isFinite(raw)) {
      throw new Error(`Unclamped coordinate at index ${j} ("${factor.name}") is not finite.`);
    }

    let clamped = raw;
    if (raw < factor.min) {
      clamped = factor.min;
      clampedFactors.push({
        factorIndex: j,
        factorName: factor.name,
        unclampedValue: raw,
        clampedValue: clamped,
        boundHit: "min",
      });
    } else if (raw > factor.max) {
      clamped = factor.max;
      clampedFactors.push({
        factorIndex: j,
        factorName: factor.name,
        unclampedValue: raw,
        clampedValue: clamped,
        boundHit: "max",
      });
    }
    clamped = cleanNegativeZero(clamped);

    let rounded = clamped;
    if (factor.resolution !== undefined) {
      const steps = Math.round((clamped - factor.min) / factor.resolution);
      const quantized = factor.min + steps * factor.resolution;
      // Clean floating-point decimal representation noise while preserving bounds
      const decimals = Math.max(0, Math.ceil(-Math.log10(factor.resolution)) + 2);
      rounded = Number(
        Math.min(factor.max, Math.max(factor.min, quantized)).toFixed(Math.min(12, decimals))
      );
      rounded = cleanNegativeZero(rounded);
    }

    const span = factor.max - factor.min;
    const norm = cleanNegativeZero((clamped - factor.min) / span);

    coordinates.push(clamped);
    benchRoundedCoordinates.push(rounded);
    normalizedCoordinates.push(norm);
    factorSettings[factor.name] = clamped;
  }

  return {
    coordinates,
    unclampedCoordinates: unclampedCoordinates.map(cleanNegativeZero),
    benchRoundedCoordinates,
    normalizedCoordinates,
    wasClamped: clampedFactors.length > 0,
    clampedFactors,
    factorSettings,
  };
}

function buildCandidatePoint(
  operation: SimplexMoveOperation,
  unclampedCoordinates: readonly number[],
  factors: readonly SimplexFactorSpec[]
): CandidateTrialPoint {
  return {
    operation,
    ...clampToFactorBounds(unclampedCoordinates, factors),
  };
}

/**
 * Exact matrix determinant via Gaussian elimination with partial pivoting.
 */
function matrixAbsDeterminant(matrix: readonly (readonly number[])[]): number {
  const n = matrix.length;
  if (n === 0) {
    return 1;
  }
  const a: number[][] = matrix.map((row) => [...row]);
  let absProduct = 1;

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const candidate = Math.abs(a[row][col]);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (maxAbs <= 1e-15) {
      return 0;
    }
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }
    const pivotVal = a[col][col];
    absProduct *= Math.abs(pivotVal);

    for (let row = col + 1; row < n; row += 1) {
      const factor = a[row][col] / pivotVal;
      for (let c = col + 1; c < n; c += 1) {
        a[row][c] -= factor * a[col][c];
      }
    }
  }

  return absProduct;
}

function factorial(n: number): number {
  let result = 1;
  for (let i = 2; i <= n; i += 1) {
    result *= i;
  }
  return result;
}

function computeSimplexVolumeAndRegularity(
  normalizedVertices: readonly (readonly number[])[],
  factors: readonly SimplexFactorSpec[]
): {
  maxNormalizedEdgeLength: number;
  minNormalizedEdgeLength: number;
  normalizedSimplexVolume: number;
  physicalSimplexVolume: number;
  regularityRatio: number;
} {
  const k = factors.length;
  let maxEdge = 0;
  let minEdge = Number.POSITIVE_INFINITY;

  for (let a = 0; a < normalizedVertices.length; a += 1) {
    for (let b = a + 1; b < normalizedVertices.length; b += 1) {
      const dist = euclideanDistance(normalizedVertices[a], normalizedVertices[b]);
      if (dist > maxEdge) {
        maxEdge = dist;
      }
      if (dist < minEdge) {
        minEdge = dist;
      }
    }
  }
  if (!Number.isFinite(minEdge)) {
    minEdge = 0;
  }

  const anchor = normalizedVertices[0];
  const edgeMatrix: number[][] = [];
  for (let i = 1; i <= k; i += 1) {
    const row: number[] = [];
    for (let j = 0; j < k; j += 1) {
      row.push(normalizedVertices[i][j] - anchor[j]);
    }
    edgeMatrix.push(row);
  }

  const absDet = matrixAbsDeterminant(edgeMatrix);
  const kFact = factorial(k);
  const normalizedSimplexVolume = absDet / kFact;

  let domainHyperVolume = 1;
  for (let j = 0; j < k; j += 1) {
    domainHyperVolume *= factors[j].max - factors[j].min;
  }
  const physicalSimplexVolume = normalizedSimplexVolume * domainHyperVolume;

  let regularityRatio = 0;
  if (maxEdge > 0 && absDet > 0) {
    const idealRegularDet = Math.pow(maxEdge, k) * Math.sqrt((k + 1) / Math.pow(2, k));
    regularityRatio = Math.min(1, Math.max(0, absDet / idealRegularDet));
  }

  return {
    maxNormalizedEdgeLength: maxEdge,
    minNormalizedEdgeLength: minEdge,
    normalizedSimplexVolume,
    physicalSimplexVolume,
    regularityRatio,
  };
}

/**
 * Generates an initial k + 1 wet-lab experimental simplex within factor `[min, max]` bounds
 * using either the Spendley-Hext-Himsworth regular equilateral simplex or an orthogonal corner simplex.
 */
export function generateInitialBenchSimplex(
  options: InitialSimplexOptions
): InitialSimplexDesign {
  const { factors } = options;
  validateFactors(factors);
  const k = factors.length;
  const method: InitialSimplexDesignMethod = options.method ?? "spendley-regular";

  const stepFraction = options.stepFraction ?? 0.25;
  if (!Number.isFinite(stepFraction) || stepFraction <= 0 || stepFraction > 1) {
    throw new Error(`stepFraction must lie in (0, 1] (received ${stepFraction}).`);
  }

  if (options.physicalSteps !== undefined) {
    if (options.physicalSteps.length !== k) {
      throw new Error(
        `physicalSteps length (${options.physicalSteps.length}) must match factor count (${k}).`
      );
    }
    for (let j = 0; j < k; j += 1) {
      if (!Number.isFinite(options.physicalSteps[j]) || options.physicalSteps[j] <= 0) {
        throw new Error(`physicalSteps[${j}] must be a positive finite number.`);
      }
    }
  }

  const pFactor =
    method === "spendley-regular"
      ? (Math.sqrt(k + 1) + k - 1) / (k * Math.sqrt(2))
      : 1;
  const qFactor =
    method === "spendley-regular" ? (Math.sqrt(k + 1) - 1) / (k * Math.sqrt(2)) : 0;

  let baseCoords: number[];
  if (options.startCoordinates !== undefined) {
    if (options.startCoordinates.length !== k) {
      throw new Error(
        `startCoordinates length (${options.startCoordinates.length}) must match factor count (${k}).`
      );
    }
    baseCoords = [...clampToFactorBounds(options.startCoordinates, factors).coordinates];
  } else {
    baseCoords = factors.map((f) => f.min + 0.25 * (f.max - f.min));
  }

  const deltas = factors.map((f, j) => {
    if (options.physicalSteps !== undefined) {
      return options.physicalSteps[j];
    }
    const desired = stepFraction * (f.max - f.min);
    const headroom = f.max - baseCoords[j];
    // Flip direction toward min if starting near upper bound so simplex remains full-rank inside box
    if (baseCoords[j] + pFactor * desired > f.max && baseCoords[j] - pFactor * desired >= f.min) {
      return -desired;
    }
    if (headroom > 1e-12 && baseCoords[j] + pFactor * desired > f.max) {
      return headroom / pFactor;
    }
    return desired;
  });

  const trials: InitialSimplexTrialSpec[] = [];
  const vertex0 = clampToFactorBounds(baseCoords, factors);
  trials.push({
    trialId: "V1",
    vertexIndex: 0,
    coordinates: vertex0.coordinates,
    benchRoundedCoordinates: vertex0.benchRoundedCoordinates,
    normalizedCoordinates: vertex0.normalizedCoordinates,
    wasClamped: vertex0.wasClamped,
    factorSettings: vertex0.factorSettings,
  });

  for (let i = 1; i <= k; i += 1) {
    const raw: number[] = [];
    for (let j = 0; j < k; j += 1) {
      const mult = j === i - 1 ? pFactor : qFactor;
      raw.push(baseCoords[j] + mult * deltas[j]);
    }
    const clamped = clampToFactorBounds(raw, factors);
    trials.push({
      trialId: `V${i + 1}`,
      vertexIndex: i,
      coordinates: clamped.coordinates,
      benchRoundedCoordinates: clamped.benchRoundedCoordinates,
      normalizedCoordinates: clamped.normalizedCoordinates,
      wasClamped: clamped.wasClamped,
      factorSettings: clamped.factorSettings,
    });
  }

  const volInfo = computeSimplexVolumeAndRegularity(
    trials.map((t) => t.normalizedCoordinates),
    factors
  );

  return {
    method,
    dimension: k,
    trials,
    normalizedSimplexVolume: volInfo.normalizedSimplexVolume,
    regularityRatio: volInfo.regularityRatio,
  };
}

/**
 * Ranks k + 1 evaluated vertices from best to worst, computes the centroid excluding the
 * worst vertex, generates exact bound-clamped reflection, expansion, outside/inside contraction,
 * and shrink candidate points, and audits simplex volume / degeneracy / convergence.
 */
export function computeSimplexGeometry(
  factors: readonly SimplexFactorSpec[],
  vertices: readonly SimplexVertex[],
  goal: OptimizationGoal = "maximize",
  coefficientOverrides?: Partial<NelderMeadCoefficients>,
  tolerances?: SimplexConvergenceTolerances
): SimplexGeometrySummary {
  validateFactors(factors);
  const k = factors.length;
  validateVertices(vertices, k);
  const coefficients = resolveCoefficients(coefficientOverrides);

  const indexed = vertices.map((v, originalIndex) => ({
    vertex: v,
    originalIndex,
  }));

  indexed.sort((a, b) => {
    if (a.vertex.response !== b.vertex.response) {
      return goal === "maximize"
        ? b.vertex.response - a.vertex.response
        : a.vertex.response - b.vertex.response;
    }
    return a.originalIndex - b.originalIndex;
  });

  const rankedVertices: RankedSimplexVertex[] = indexed.map((entry, rank) => {
    let role: SimplexVertexRole = "intermediate";
    if (rank === 0) {
      role = "best";
    } else if (rank === k) {
      role = "worst";
    } else if (rank === k - 1) {
      role = "second-worst";
    }
    return {
      id: entry.vertex.id ?? `V${entry.originalIndex + 1}`,
      originalIndex: entry.originalIndex,
      rank,
      role,
      coordinates: entry.vertex.coordinates.map(cleanNegativeZero),
      normalizedCoordinates: normalizeCoordinates(entry.vertex.coordinates, factors),
      response: entry.vertex.response,
      label: entry.vertex.label,
    };
  });

  const bestVertex = rankedVertices[0];
  const secondWorstVertex = rankedVertices[k - 1];
  const worstVertex = rankedVertices[k];

  // Centroid excluding worst vertex (rank k): average of ranks 0 .. k - 1
  const centroidExcludingWorst: number[] = new Array<number>(k).fill(0);
  for (let r = 0; r < k; r += 1) {
    const coords = rankedVertices[r].coordinates;
    for (let j = 0; j < k; j += 1) {
      centroidExcludingWorst[j] += coords[j];
    }
  }
  for (let j = 0; j < k; j += 1) {
    centroidExcludingWorst[j] = cleanNegativeZero(centroidExcludingWorst[j] / k);
  }
  const normalizedCentroidExcludingWorst = normalizeCoordinates(
    centroidExcludingWorst,
    factors
  );

  // Simplex ray d = centroid - worst
  const ray = centroidExcludingWorst.map((c, j) => c - worstVertex.coordinates[j]);

  const rawReflection = centroidExcludingWorst.map(
    (c, j) => c + coefficients.alpha * ray[j]
  );
  const rawExpansion = centroidExcludingWorst.map(
    (c, j) => c + coefficients.alpha * coefficients.gamma * ray[j]
  );
  const rawOutsideContraction = centroidExcludingWorst.map(
    (c, j) => c + coefficients.alpha * coefficients.beta * ray[j]
  );
  const rawInsideContraction = centroidExcludingWorst.map(
    (c, j) => c - coefficients.beta * ray[j]
  );

  const reflection = buildCandidatePoint("reflection", rawReflection, factors);
  const expansion = buildCandidatePoint("expansion", rawExpansion, factors);
  const outsideContraction = buildCandidatePoint(
    "outside-contraction",
    rawOutsideContraction,
    factors
  );
  const insideContraction = buildCandidatePoint(
    "inside-contraction",
    rawInsideContraction,
    factors
  );

  const shrinkPoints: CandidateTrialPoint[] = [];
  for (let r = 1; r <= k; r += 1) {
    const target = rankedVertices[r].coordinates;
    const rawShrink = bestVertex.coordinates.map(
      (bCoord, j) => bCoord + coefficients.sigma * (target[j] - bCoord)
    );
    shrinkPoints.push(buildCandidatePoint("shrink", rawShrink, factors));
  }

  // Response statistics & convergence diagnostics
  const responseSpread = Math.abs(bestVertex.response - worstVertex.response);
  const responseMean =
    rankedVertices.reduce((acc, v) => acc + v.response, 0) / rankedVertices.length;
  const variance =
    rankedVertices.reduce((acc, v) => {
      const d = v.response - responseMean;
      return acc + d * d;
    }, 0) / k;
  const responseSampleStdDev = Math.sqrt(variance);

  const volInfo = computeSimplexVolumeAndRegularity(
    rankedVertices.map((v) => v.normalizedCoordinates),
    factors
  );

  const responseTol = tolerances?.responseSpreadTolerance ?? DEFAULT_RESPONSE_TOLERANCE;
  const edgeTol = tolerances?.normalizedEdgeTolerance ?? DEFAULT_EDGE_TOLERANCE;
  const degeneracyTol =
    tolerances?.degeneracyRegularityThreshold ?? DEFAULT_DEGENERACY_THRESHOLD;

  const isConverged =
    responseSpread <= responseTol && volInfo.maxNormalizedEdgeLength <= edgeTol;
  const isDegenerate = volInfo.regularityRatio < degeneracyTol;

  const boundaryCollapsedReflection =
    reflection.wasClamped &&
    (euclideanDistance(
      reflection.normalizedCoordinates,
      normalizedCentroidExcludingWorst
    ) <= COINCIDENCE_EPSILON ||
      rankedVertices.some(
        (v) =>
          euclideanDistance(
            reflection.normalizedCoordinates,
            v.normalizedCoordinates
          ) <= COINCIDENCE_EPSILON
      ));

  const warnings: string[] = [];
  for (const v of rankedVertices) {
    const outOfBounds = factors.some(
      (f, j) => v.coordinates[j] < f.min - 1e-12 || v.coordinates[j] > f.max + 1e-12
    );
    if (outOfBounds) {
      warnings.push(
        `Input vertex "${v.id}" contains factor settings outside declared [min, max] bounds.`
      );
    }
  }
  if (isDegenerate && !isConverged) {
    warnings.push(
      `Simplex regularity ratio (${volInfo.regularityRatio.toExponential(2)}) indicates near-collinear/coplanar degeneracy; consider orthogonal perturbation.`
    );
  }
  if (boundaryCollapsedReflection) {
    warnings.push(
      "Clamped reflection coincides with an existing vertex or centroid on the factor boundary."
    );
  }

  return {
    dimension: k,
    goal,
    coefficients,
    rankedVertices,
    bestVertex,
    secondWorstVertex,
    worstVertex,
    centroidExcludingWorst,
    normalizedCentroidExcludingWorst,
    candidates: {
      reflection,
      expansion,
      outsideContraction,
      insideContraction,
      shrinkPoints,
    },
    diagnostics: {
      isConverged,
      responseSpread,
      responseMean,
      responseSampleStdDev,
      maxNormalizedEdgeLength: volInfo.maxNormalizedEdgeLength,
      minNormalizedEdgeLength: volInfo.minNormalizedEdgeLength,
      normalizedSimplexVolume: volInfo.normalizedSimplexVolume,
      physicalSimplexVolume: volInfo.physicalSimplexVolume,
      regularityRatio: volInfo.regularityRatio,
      isDegenerate,
      boundaryCollapsedReflection,
      warnings,
    },
  };
}

function resolveEvaluatedCoordinates(
  evaluated: EvaluatedTrialPoint,
  defaultCandidate: CandidateTrialPoint,
  factors: readonly SimplexFactorSpec[]
): readonly number[] {
  if (evaluated.coordinates === undefined) {
    return defaultCandidate.coordinates;
  }
  if (evaluated.coordinates.length !== factors.length) {
    throw new Error(
      `Evaluated trial coordinates length (${evaluated.coordinates.length}) must match factor count (${factors.length}).`
    );
  }
  for (let j = 0; j < evaluated.coordinates.length; j += 1) {
    if (!Number.isFinite(evaluated.coordinates[j])) {
      throw new Error(`Evaluated trial coordinate at index ${j} must be finite.`);
    }
  }
  return clampToFactorBounds(evaluated.coordinates, factors).coordinates;
}

function replaceWorstAndRecompute(
  factors: readonly SimplexFactorSpec[],
  inputGeometry: SimplexGeometrySummary,
  acceptedOperation: Exclude<SimplexMoveOperation, "shrink">,
  acceptedVertex: SimplexVertex,
  rationale: string,
  tolerances?: SimplexConvergenceTolerances
): SimplexAdvisorResult {
  const retainedVertices: SimplexVertex[] = inputGeometry.rankedVertices
    .slice(0, inputGeometry.dimension)
    .map((v) => ({
      id: v.id,
      coordinates: v.coordinates,
      response: v.response,
      label: v.label,
    }));

  const updatedVertices: SimplexVertex[] = [...retainedVertices, acceptedVertex];
  const updatedGeometry = computeSimplexGeometry(
    factors,
    updatedVertices,
    inputGeometry.goal,
    inputGeometry.coefficients,
    tolerances
  );

  const nextTrial = updatedGeometry.candidates.reflection;
  return {
    goal: inputGeometry.goal,
    coefficients: inputGeometry.coefficients,
    inputGeometry,
    centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
    simplexUpdated: true,
    activeSimplex: updatedGeometry.rankedVertices,
    activeGeometry: updatedGeometry,
    stepResolution: {
      status: "accepted",
      acceptedOperation,
      replacedWorstVertex: inputGeometry.worstVertex,
      acceptedVertex,
      rationale,
    },
    recommendedTrial: nextTrial,
    recommendedBatchTrials: [nextTrial],
    rationale: `${rationale} Next recommended trial: bound-clamped reflection from updated simplex.`,
  };
}

/**
 * Sequential Modified Nelder-Mead Wet-Lab Optimization Advisor.
 *
 * Given `k + 1` evaluated vertices and factor bounds `[min, max]` (plus optional `stageEvaluation`
 * for reflection / expansion / contraction probes already measured on the current simplex):
 * - Computes the exact centroid excluding the worst vertex
 * - Determines the Modified Nelder-Mead transition (reflection -> expansion / accept-reflection /
 *   outside-contraction / inside-contraction -> shrink)
 * - Returns exact `[min, max]` bound-clamped next experimental coordinates and simplex diagnostics
 */
export function adviseNextSimplexTrial(
  input: SimplexAdvisorInput
): SimplexAdvisorResult {
  const goal: OptimizationGoal = input.goal ?? "maximize";
  const inputGeometry = computeSimplexGeometry(
    input.factors,
    input.vertices,
    goal,
    input.coefficients,
    input.tolerances
  );

  const stage = input.stageEvaluation;
  const secondaryCount =
    (stage?.expansion !== undefined ? 1 : 0) +
    (stage?.outsideContraction !== undefined ? 1 : 0) +
    (stage?.insideContraction !== undefined ? 1 : 0);

  if (secondaryCount > 1) {
    throw new Error(
      "At most one secondary probe (expansion, outsideContraction, or insideContraction) may be provided per simplex step."
    );
  }

  if (secondaryCount > 0 && stage?.reflection === undefined) {
    throw new Error(
      "Cannot evaluate expansion or contraction before the reflection trial response is provided."
    );
  }

  // Stage 0: No reflection evaluated yet -> recommend exact bound-clamped reflection
  if (stage?.reflection === undefined) {
    const reflectionTrial = inputGeometry.candidates.reflection;
    const rationale = `Excluded worst vertex ${inputGeometry.worstVertex.id} (response=${inputGeometry.worstVertex.response}); recommending bound-clamped reflection across centroid.`;
    return {
      goal,
      coefficients: inputGeometry.coefficients,
      inputGeometry,
      centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
      simplexUpdated: false,
      activeSimplex: inputGeometry.rankedVertices,
      activeGeometry: inputGeometry,
      stepResolution: {
        status: "awaiting-probe",
        rationale,
      },
      recommendedTrial: reflectionTrial,
      recommendedBatchTrials: [reflectionTrial],
      rationale,
    };
  }

  // Validate reflection response
  const yR = stage.reflection.response;
  if (!Number.isFinite(yR)) {
    throw new Error("Evaluated reflection trial response must be a finite number.");
  }
  const xR = resolveEvaluatedCoordinates(
    stage.reflection,
    inputGeometry.candidates.reflection,
    input.factors
  );
  const yB = inputGeometry.bestVertex.response;
  const yNW = inputGeometry.secondWorstVertex.response;
  const yW = inputGeometry.worstVertex.response;

  // Branch 1: Reflection strictly beats current best -> Expansion regime
  if (isStrictlyBetter(yR, yB, goal)) {
    if (stage.outsideContraction !== undefined || stage.insideContraction !== undefined) {
      throw new Error(
        `Reflection response (${yR}) strictly beat best response (${yB}); expected expansion probe rather than contraction.`
      );
    }

    if (stage.expansion === undefined) {
      const expansionTrial = inputGeometry.candidates.expansion;
      const rationale = `Reflection response (${yR}) beat current best (${yB}); recommending bound-clamped expansion along favorable gradient direction.`;
      return {
        goal,
        coefficients: inputGeometry.coefficients,
        inputGeometry,
        centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
        simplexUpdated: false,
        activeSimplex: inputGeometry.rankedVertices,
        activeGeometry: inputGeometry,
        stepResolution: {
          status: "awaiting-probe",
          rationale,
        },
        recommendedTrial: expansionTrial,
        recommendedBatchTrials: [expansionTrial],
        rationale,
      };
    }

    const yE = stage.expansion.response;
    if (!Number.isFinite(yE)) {
      throw new Error("Evaluated expansion trial response must be a finite number.");
    }
    const xE = resolveEvaluatedCoordinates(
      stage.expansion,
      inputGeometry.candidates.expansion,
      input.factors
    );

    if (isStrictlyBetter(yE, yR, goal)) {
      return replaceWorstAndRecompute(
        input.factors,
        inputGeometry,
        "expansion",
        {
          id: stage.expansion.id ?? `${inputGeometry.worstVertex.id}-E`,
          coordinates: xE,
          response: yE,
          label: stage.expansion.label ?? "accepted-expansion",
        },
        `Expansion response (${yE}) strictly outperformed reflection (${yR}); replaced worst vertex ${inputGeometry.worstVertex.id} with expansion.`,
        input.tolerances
      );
    }

    return replaceWorstAndRecompute(
      input.factors,
      inputGeometry,
      "reflection",
      {
        id: stage.reflection.id ?? `${inputGeometry.worstVertex.id}-R`,
        coordinates: xR,
        response: yR,
        label: stage.reflection.label ?? "accepted-reflection",
      },
      `Expansion response (${yE}) did not outperform reflection (${yR}); retained reflection to replace worst vertex ${inputGeometry.worstVertex.id}.`,
      input.tolerances
    );
  }

  // Branch 2: Reflection strictly beats second-worst (and not better than best) -> Accept reflection immediately
  if (isStrictlyBetter(yR, yNW, goal)) {
    if (secondaryCount > 0) {
      throw new Error(
        `Reflection response (${yR}) already beat second-worst (${yNW}) without beating best (${yB}); reflection is accepted directly without secondary probes.`
      );
    }
    return replaceWorstAndRecompute(
      input.factors,
      inputGeometry,
      "reflection",
      {
        id: stage.reflection.id ?? `${inputGeometry.worstVertex.id}-R`,
        coordinates: xR,
        response: yR,
        label: stage.reflection.label ?? "accepted-reflection",
      },
      `Reflection response (${yR}) improved upon second-worst (${yNW}); replaced worst vertex ${inputGeometry.worstVertex.id} directly.`,
      input.tolerances
    );
  }

  // Branch 3: Reflection strictly beats worst (but not second-worst) -> Outside Contraction regime
  if (isStrictlyBetter(yR, yW, goal)) {
    if (stage.expansion !== undefined || stage.insideContraction !== undefined) {
      throw new Error(
        `Reflection response (${yR}) lies between worst (${yW}) and second-worst (${yNW}); expected outsideContraction probe.`
      );
    }

    if (stage.outsideContraction === undefined) {
      const ocTrial = inputGeometry.candidates.outsideContraction;
      const rationale = `Reflection response (${yR}) beat worst (${yW}) but not second-worst (${yNW}); recommending bound-clamped outside contraction.`;
      return {
        goal,
        coefficients: inputGeometry.coefficients,
        inputGeometry,
        centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
        simplexUpdated: false,
        activeSimplex: inputGeometry.rankedVertices,
        activeGeometry: inputGeometry,
        stepResolution: {
          status: "awaiting-probe",
          rationale,
        },
        recommendedTrial: ocTrial,
        recommendedBatchTrials: [ocTrial],
        rationale,
      };
    }

    const yOC = stage.outsideContraction.response;
    if (!Number.isFinite(yOC)) {
      throw new Error("Evaluated outside-contraction trial response must be a finite number.");
    }
    const xOC = resolveEvaluatedCoordinates(
      stage.outsideContraction,
      inputGeometry.candidates.outsideContraction,
      input.factors
    );

    if (isAtLeastAsGood(yOC, yR, goal)) {
      return replaceWorstAndRecompute(
        input.factors,
        inputGeometry,
        "outside-contraction",
        {
          id: stage.outsideContraction.id ?? `${inputGeometry.worstVertex.id}-OC`,
          coordinates: xOC,
          response: yOC,
          label: stage.outsideContraction.label ?? "accepted-outside-contraction",
        },
        `Outside contraction response (${yOC}) was at least as good as reflection (${yR}); replaced worst vertex ${inputGeometry.worstVertex.id}.`,
        input.tolerances
      );
    }

    const shrinkTrials = inputGeometry.candidates.shrinkPoints;
    const rationale = `Outside contraction (${yOC}) failed to match reflection (${yR}); recommending bound-clamped shrink toward best vertex ${inputGeometry.bestVertex.id}.`;
    return {
      goal,
      coefficients: inputGeometry.coefficients,
      inputGeometry,
      centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
      simplexUpdated: false,
      activeSimplex: inputGeometry.rankedVertices,
      activeGeometry: inputGeometry,
      stepResolution: {
        status: "shrink-required",
        rationale,
      },
      recommendedTrial: shrinkTrials[0],
      recommendedBatchTrials: shrinkTrials,
      rationale,
    };
  }

  // Branch 4: Reflection is as bad as or worse than worst vertex -> Inside Contraction regime
  if (stage.expansion !== undefined || stage.outsideContraction !== undefined) {
    throw new Error(
      `Reflection response (${yR}) failed to beat worst (${yW}); expected insideContraction probe.`
    );
  }

  if (stage.insideContraction === undefined) {
    const icTrial = inputGeometry.candidates.insideContraction;
    const rationale = `Reflection response (${yR}) was no better than worst (${yW}); recommending bound-clamped inside contraction.`;
    return {
      goal,
      coefficients: inputGeometry.coefficients,
      inputGeometry,
      centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
      simplexUpdated: false,
      activeSimplex: inputGeometry.rankedVertices,
      activeGeometry: inputGeometry,
      stepResolution: {
        status: "awaiting-probe",
        rationale,
      },
      recommendedTrial: icTrial,
      recommendedBatchTrials: [icTrial],
      rationale,
    };
  }

  const yIC = stage.insideContraction.response;
  if (!Number.isFinite(yIC)) {
    throw new Error("Evaluated inside-contraction trial response must be a finite number.");
  }
  const xIC = resolveEvaluatedCoordinates(
    stage.insideContraction,
    inputGeometry.candidates.insideContraction,
    input.factors
  );

  if (isStrictlyBetter(yIC, yW, goal)) {
    return replaceWorstAndRecompute(
      input.factors,
      inputGeometry,
      "inside-contraction",
      {
        id: stage.insideContraction.id ?? `${inputGeometry.worstVertex.id}-IC`,
        coordinates: xIC,
        response: yIC,
        label: stage.insideContraction.label ?? "accepted-inside-contraction",
      },
      `Inside contraction response (${yIC}) beat worst (${yW}); replaced worst vertex ${inputGeometry.worstVertex.id}.`,
      input.tolerances
    );
  }

  const shrinkTrials = inputGeometry.candidates.shrinkPoints;
  const rationale = `Inside contraction (${yIC}) failed to beat worst (${yW}); recommending bound-clamped shrink toward best vertex ${inputGeometry.bestVertex.id}.`;
  return {
    goal,
    coefficients: inputGeometry.coefficients,
    inputGeometry,
    centroidExcludingWorst: inputGeometry.centroidExcludingWorst,
    simplexUpdated: false,
    activeSimplex: inputGeometry.rankedVertices,
    activeGeometry: inputGeometry,
    stepResolution: {
      status: "shrink-required",
      rationale,
    },
    recommendedTrial: shrinkTrials[0],
    recommendedBatchTrials: shrinkTrials,
    rationale,
  };
}

/**
 * Reassembles a complete k + 1 simplex after evaluating the k bound-clamped shrink trials
 * around the retained best vertex.
 */
export function applyShrinkEvaluations(
  factors: readonly SimplexFactorSpec[],
  bestVertex: SimplexVertex,
  evaluatedShrinkTrials: readonly SimplexVertex[]
): SimplexVertex[] {
  validateFactors(factors);
  const k = factors.length;
  if (evaluatedShrinkTrials.length !== k) {
    throw new Error(
      `Shrink reassembly requires exactly k = ${k} evaluated shrink trials (received ${evaluatedShrinkTrials.length}).`
    );
  }
  const combined: SimplexVertex[] = [
    {
      id: bestVertex.id ?? "V1",
      coordinates: clampToFactorBounds(bestVertex.coordinates, factors).coordinates,
      response: bestVertex.response,
      label: bestVertex.label,
    },
    ...evaluatedShrinkTrials.map((trial, idx) => ({
      id: trial.id ?? `S${idx + 1}`,
      coordinates: clampToFactorBounds(trial.coordinates, factors).coordinates,
      response: trial.response,
      label: trial.label ?? "shrunk-vertex",
    })),
  ];
  validateVertices(combined, k);
  return combined;
}

/**
 * Closed-loop sequential execution harness driving `adviseNextSimplexTrial` one experimental
 * evaluation at a time until convergence or `maxEvaluations` budget is reached.
 */
export function runSequentialSimplexOptimization(
  options: SequentialSimplexRunOptions
): SequentialSimplexRunResult {
  const { factors, evaluate } = options;
  validateFactors(factors);
  const k = factors.length;
  const goal: OptimizationGoal = options.goal ?? "maximize";
  const maxEvaluations = options.maxEvaluations ?? 200;
  if (!Number.isInteger(maxEvaluations) || maxEvaluations < k + 1) {
    throw new Error(`maxEvaluations must be an integer >= k + 1 (${k + 1}).`);
  }

  const history: SequentialSimplexHistoryEntry[] = [];
  let activeVertices: SimplexVertex[];

  if (options.initialVertices !== undefined) {
    validateVertices(options.initialVertices, k);
    activeVertices = options.initialVertices.map((v, idx) => ({
      id: v.id ?? `V${idx + 1}`,
      coordinates: [...v.coordinates],
      response: v.response,
      label: v.label,
    }));
    for (let i = 0; i < activeVertices.length; i += 1) {
      history.push({
        evaluationNumber: history.length + 1,
        phase: "initial",
        coordinates: activeVertices[i].coordinates,
        response: activeVertices[i].response,
        wasClamped: false,
      });
    }
  } else {
    const design = generateInitialBenchSimplex({
      factors,
      ...options.initialDesignOptions,
    });
    activeVertices = design.trials.map((trial) => {
      const response = evaluate(trial.coordinates);
      history.push({
        evaluationNumber: history.length + 1,
        phase: "initial",
        coordinates: trial.coordinates,
        response,
        wasClamped: trial.wasClamped,
      });
      return {
        id: trial.trialId,
        coordinates: trial.coordinates,
        response,
      };
    });
  }

  let iterations = 0;
  let currentGeom = computeSimplexGeometry(
    factors,
    activeVertices,
    goal,
    options.coefficients,
    options.tolerances
  );

  while (!currentGeom.diagnostics.isConverged && history.length < maxEvaluations) {
    iterations += 1;

    // 1. Ask advisor for initial reflection trial
    const step0 = adviseNextSimplexTrial({
      factors,
      vertices: activeVertices,
      goal,
      coefficients: options.coefficients,
      tolerances: options.tolerances,
    });

    const reflCandidate = step0.recommendedTrial;
    const yR = evaluate(reflCandidate.coordinates);
    history.push({
      evaluationNumber: history.length + 1,
      phase: "reflection",
      coordinates: reflCandidate.coordinates,
      response: yR,
      wasClamped: reflCandidate.wasClamped,
    });

    const reflectionPoint: EvaluatedTrialPoint = {
      id: `T${history.length}`,
      coordinates: reflCandidate.coordinates,
      response: yR,
    };

    // 2. Feed reflection back to advisor
    const step1 = adviseNextSimplexTrial({
      factors,
      vertices: activeVertices,
      goal,
      coefficients: options.coefficients,
      tolerances: options.tolerances,
      stageEvaluation: { reflection: reflectionPoint },
    });

    if (step1.simplexUpdated) {
      activeVertices = step1.activeSimplex.map((v) => ({
        id: v.id,
        coordinates: v.coordinates,
        response: v.response,
        label: v.label,
      }));
      currentGeom = step1.activeGeometry;
      continue;
    }

    if (history.length >= maxEvaluations) {
      break;
    }

    // 3. Evaluate secondary probe (expansion, outside-contraction, or inside-contraction)
    const secondaryCandidate = step1.recommendedTrial;
    const ySec = evaluate(secondaryCandidate.coordinates);
    history.push({
      evaluationNumber: history.length + 1,
      phase: secondaryCandidate.operation,
      coordinates: secondaryCandidate.coordinates,
      response: ySec,
      wasClamped: secondaryCandidate.wasClamped,
    });

    const secondaryPoint: EvaluatedTrialPoint = {
      id: `T${history.length}`,
      coordinates: secondaryCandidate.coordinates,
      response: ySec,
    };

    const stageEval: SimplexStageEvaluation =
      secondaryCandidate.operation === "expansion"
        ? { reflection: reflectionPoint, expansion: secondaryPoint }
        : secondaryCandidate.operation === "outside-contraction"
          ? { reflection: reflectionPoint, outsideContraction: secondaryPoint }
          : { reflection: reflectionPoint, insideContraction: secondaryPoint };

    const step2 = adviseNextSimplexTrial({
      factors,
      vertices: activeVertices,
      goal,
      coefficients: options.coefficients,
      tolerances: options.tolerances,
      stageEvaluation: stageEval,
    });

    if (step2.simplexUpdated) {
      activeVertices = step2.activeSimplex.map((v) => ({
        id: v.id,
        coordinates: v.coordinates,
        response: v.response,
        label: v.label,
      }));
      currentGeom = step2.activeGeometry;
      continue;
    }

    // 4. Shrink required
    if (step2.stepResolution.status === "shrink-required") {
      if (history.length + k > maxEvaluations) {
        break;
      }
      const shrunkEvaluated: SimplexVertex[] = step2.recommendedBatchTrials.map((trial) => {
        const yS = evaluate(trial.coordinates);
        history.push({
          evaluationNumber: history.length + 1,
          phase: "shrink",
          coordinates: trial.coordinates,
          response: yS,
          wasClamped: trial.wasClamped,
        });
        return {
          id: `T${history.length}`,
          coordinates: trial.coordinates,
          response: yS,
        };
      });

      activeVertices = applyShrinkEvaluations(
        factors,
        step2.inputGeometry.bestVertex,
        shrunkEvaluated
      );
      currentGeom = computeSimplexGeometry(
        factors,
        activeVertices,
        goal,
        options.coefficients,
        options.tolerances
      );
    }
  }

  return {
    converged: currentGeom.diagnostics.isConverged,
    iterations,
    totalEvaluations: history.length,
    bestVertex: currentGeom.bestVertex,
    finalSimplex: currentGeom.rankedVertices,
    finalDiagnostics: currentGeom.diagnostics,
    history,
  };
}
