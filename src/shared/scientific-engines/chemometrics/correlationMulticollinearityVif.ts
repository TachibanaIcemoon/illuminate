/**
 * Parametric & Rank Correlation Matrix (Pearson r, Spearman rho, Kendall tau-b),
 * Benjamini-Hochberg FDR q-Values, Inverse-Correlation Variance Inflation Factors
 * (VIF_j = (R^-1)_jj), and Stepwise Greedy Collinear Descriptor Pruner.
 *
 * Pure, deterministic TypeScript chemometrics & statistical analysis engine.
 */

export type CorrelationMethod = "pearson" | "spearman" | "kendall";

export type AlternativeHypothesis = "two-sided" | "greater" | "less";

export type VifSeverity = "low" | "moderate" | "high";

export interface PairwiseCorrelationOptions {
  /** Tail direction for hypothesis test H0: correlation = 0 (default: "two-sided"). */
  alternative?: AlternativeHypothesis;
  /** Confidence level in (0, 1) for Pearson Fisher-z confidence interval (default: 0.95). */
  confidenceLevel?: number;
  /** Apply +/- 1 continuity correction on S = C - D in Kendall tau-b z-test (default: false). */
  continuityCorrection?: boolean;
}

export interface PearsonCorrelationResult {
  method: "pearson";
  n: number;
  r: number;
  rSquared: number;
  tStatistic: number;
  degreesOfFreedom: number;
  pValue: number;
  confidenceInterval: [number, number] | null;
  degenerate: boolean;
}

export interface SpearmanCorrelationResult {
  method: "spearman";
  n: number;
  rho: number;
  tStatistic: number;
  degreesOfFreedom: number;
  pValue: number;
  hasTies: boolean;
  degenerate: boolean;
}

export interface KendallTauBResult {
  method: "kendall";
  n: number;
  tauB: number;
  concordantPairs: number;
  discordantPairs: number;
  tiedXPairs: number;
  tiedYPairs: number;
  tiedXYPairs: number;
  sStatistic: number;
  varianceS: number;
  zStatistic: number;
  pValue: number;
  hasTies: boolean;
  degenerate: boolean;
}

export interface MidrankResult {
  ranks: number[];
  tieGroupSizes: number[];
  hasTies: boolean;
}

export interface BenjaminiHochbergItem {
  index: number;
  pValue: number;
  rank: number;
  qValue: number;
  significant: boolean;
}

export interface BenjaminiHochbergResult {
  fdrAlpha: number;
  numTests: number;
  qValues: number[];
  significantMask: boolean[];
  numSignificant: number;
  items: BenjaminiHochbergItem[];
}

export interface CorrelationMatrixOptions {
  method?: CorrelationMethod;
  descriptorNames?: readonly string[];
  alternative?: AlternativeHypothesis;
  fdrAlpha?: number;
  continuityCorrection?: boolean;
}

export interface CorrelationPairEntry {
  i: number;
  j: number;
  descriptorA: string;
  descriptorB: string;
  correlation: number;
  testStatistic: number;
  statisticType: "t" | "z";
  pValue: number;
  qValue: number;
  significantRaw: boolean;
  significantFdr: boolean;
  degenerate: boolean;
}

export interface CorrelationMatrixResult {
  method: CorrelationMethod;
  nSamples: number;
  nDescriptors: number;
  descriptorNames: string[];
  fdrAlpha: number;
  correlationMatrix: number[][];
  statisticMatrix: number[][];
  pValueMatrix: number[][];
  qValueMatrix: number[][];
  pairs: CorrelationPairEntry[];
  constantDescriptorIndices: number[];
}

export interface DescriptorVifEntry {
  index: number;
  name: string;
  /** Variance Inflation Factor VIF_j = (R^-1)_jj = 1 / (1 - R_j^2); Infinity if exact collinearity. */
  vif: number;
  /** Tolerance 1 / VIF_j = 1 - R_j^2 in [0, 1]. */
  tolerance: number;
  /** Multiple determination R_j^2 from regressing descriptor j on all remaining descriptors. */
  multipleRSquared: number;
  severity: VifSeverity;
}

export interface DescriptorVifReport {
  descriptorNames: string[];
  entries: DescriptorVifEntry[];
  vifs: number[];
  maxVif: number;
  meanVif: number;
  /** Exact R^-1 when R is positive definite; null when R is singular/rank-deficient. */
  inverseCorrelationMatrix: number[][] | null;
  /** Moore-Penrose pseudoinverse R^+ (equals R^-1 when nonsingular). */
  pseudoInverseCorrelationMatrix: number[][];
  eigenvalues: number[];
  conditionNumber: number;
  conditionIndex: number;
  determinant: number;
  isSingular: boolean;
}

export interface VifPrunerOptions {
  /** Maximum permitted VIF for retained descriptors (default: 10). */
  vifThreshold?: number;
  /** Optional secondary ceiling on pairwise |r_ij| in (0, 1) after VIF pruning. */
  maxPairwiseCorrelation?: number;
  /** Correlation metric used to build R for VIF calculation (default: "pearson"). */
  correlationMethod?: CorrelationMethod;
  descriptorNames?: readonly string[];
  /** Optional importance score per descriptor (higher = preferentially retained on VIF ties). */
  descriptorImportance?: readonly number[];
  /**
   * Optional target response vector y (length n). When provided and descriptorImportance
   * is omitted, |corr(X_j, y)| is used to preferentially retain target-informative descriptors.
   */
  targetValues?: readonly number[];
  /** Optional indices or names of descriptors protected from greedy removal. */
  protectedDescriptors?: readonly (number | string)[];
  /** Automatically drop zero-variance (constant) descriptors up front (default: true). */
  dropZeroVariance?: boolean;
  /** Eigenvalue/pivot threshold below which R is treated as singular (default: 1e-12). */
  singularityTolerance?: number;
}

export interface VifPruningStep {
  step: number;
  removedIndex: number;
  removedName: string;
  reason: "zero_variance" | "vif_threshold" | "pairwise_correlation";
  vifAtRemoval: number;
  meanAbsCorrelationAtRemoval: number;
  remainingCount: number;
  maxRemainingVif: number;
}

export interface VifPrunerResult {
  vifThreshold: number;
  correlationMethod: CorrelationMethod;
  retainedIndices: number[];
  retainedNames: string[];
  prunedMatrix: number[][];
  removedDescriptors: VifPruningStep[];
  initialVif: DescriptorVifReport;
  finalVif: DescriptorVifReport;
  finalCorrelationMatrix: number[][];
}

export interface MulticollinearityAnalysisOptions extends VifPrunerOptions {
  fdrAlpha?: number;
  alternative?: AlternativeHypothesis;
  continuityCorrection?: boolean;
}

export interface MulticollinearityAnalysisResult {
  correlation: CorrelationMatrixResult;
  vif: DescriptorVifReport;
  pruning: VifPrunerResult;
}

// ============================================================================
// Special Mathematical Functions (Double-Precision Deterministic)
// ============================================================================

const LANCZOS_COEFFICIENTS: readonly number[] = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

const LOG_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);
const SQRT_PI = Math.sqrt(Math.PI);
const TINY_CF = 1e-30;
const EPS_CF = 1e-15;

function logGamma(z: number): number {
  if (z <= 0 || !Number.isFinite(z)) {
    throw new Error(`logGamma requires finite z > 0, got ${z}`);
  }
  if (z < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zMinus1 = z - 1;
  let sum = LANCZOS_COEFFICIENTS[0];
  for (let i = 1; i < LANCZOS_COEFFICIENTS.length; i++) {
    sum += LANCZOS_COEFFICIENTS[i] / (zMinus1 + i);
  }
  const t = zMinus1 + 7.5;
  return LOG_SQRT_2PI + (zMinus1 + 0.5) * Math.log(t) - t + Math.log(sum);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY_CF) d = TINY_CF;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY_CF) d = TINY_CF;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY_CF) c = TINY_CF;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY_CF) d = TINY_CF;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY_CF) c = TINY_CF;
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) <= EPS_CF) {
      break;
    }
  }
  return h;
}

/**
 * Regularized incomplete beta function I_x(a, b) in [0, 1] for a > 0, b > 0, x in [0, 1].
 */
export function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (a <= 0 || b <= 0 || !Number.isFinite(a) || !Number.isFinite(b)) {
    throw new Error(`regularizedIncompleteBeta requires finite a > 0, b > 0; got a=${a}, b=${b}`);
  }
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const logBt =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const bt = logBt < -745 ? 0 : Math.exp(logBt);

  if (x < (a + 1) / (a + b + 2)) {
    return clampProbability((bt * betaContinuedFraction(a, b, x)) / a);
  }
  return clampProbability(1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b);
}

/**
 * Complementary error function erfc(x) = (2 / sqrt(pi)) * integral_x^inf exp(-t^2) dt.
 * Computed via regularized incomplete gamma P(1/2, x^2) / Q(1/2, x^2) to ~1e-15 accuracy.
 */
export function erfc(x: number): number {
  if (Number.isNaN(x)) return Number.NaN;
  if (x < 0) return 2 - erfc(-x);
  if (x === 0) return 1;
  if (!Number.isFinite(x)) return 0;

  const u = x * x;
  if (u > 740) return 0;

  if (u < 1.0) {
    // Series expansion for P(1/2, u) = (exp(-u) * sqrt(u) / sqrt(pi)) * sum_{k>=0} u^k / ((1/2)_k * (k + 1/2))
    let term = 1 / 0.5;
    let sum = term;
    let denom = 0.5;
    for (let k = 1; k <= 100; k++) {
      denom += 1;
      term *= u / denom;
      sum += term;
      if (Math.abs(term) <= Math.abs(sum) * EPS_CF) {
        break;
      }
    }
    const pHalf = (Math.exp(-u) * Math.sqrt(u) * sum) / SQRT_PI;
    return clampProbability(1 - pHalf);
  }

  // Legendre continued fraction for Q(1/2, u) via modified Lentz algorithm
  const a = 0.5;
  let b = u + 1 - a;
  let c = 1 / TINY_CF;
  let d = 1 / b;
  let h = d;

  for (let i = 1; i <= 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY_CF) d = TINY_CF;
    c = b + an / c;
    if (Math.abs(c) < TINY_CF) c = TINY_CF;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) <= EPS_CF) {
      break;
    }
  }
  return clampProbability((Math.exp(-u) * Math.sqrt(u) * h) / SQRT_PI);
}

/**
 * Exact two-sided Student-t p-value P(|T_df| >= |t|).
 */
export function studentTTwoSidedPValue(tStatistic: number, degreesOfFreedom: number): number {
  if (degreesOfFreedom <= 0 || !Number.isFinite(degreesOfFreedom)) {
    throw new Error(`degreesOfFreedom must be finite and > 0, got ${degreesOfFreedom}`);
  }
  if (Number.isNaN(tStatistic)) return Number.NaN;
  if (!Number.isFinite(tStatistic)) return 0;
  if (tStatistic === 0) return 1;

  const t2 = tStatistic * tStatistic;
  if (!Number.isFinite(t2)) return 0;
  const x = degreesOfFreedom / (degreesOfFreedom + t2);
  return regularizedIncompleteBeta(0.5 * degreesOfFreedom, 0.5, x);
}

function directionalPValueFromTwoSided(
  twoSidedP: number,
  signedStatistic: number,
  alternative: AlternativeHypothesis,
): number {
  if (alternative === "two-sided") return clampProbability(twoSidedP);
  const half = 0.5 * clampProbability(twoSidedP);
  if (alternative === "greater") {
    return signedStatistic >= 0 ? half : clampProbability(1 - half);
  }
  return signedStatistic <= 0 ? half : clampProbability(1 - half);
}

/**
 * Exact two-sided standard normal p-value P(|Z| >= |z|) = erfc(|z| / sqrt(2)).
 */
export function normalTwoSidedPValue(zStatistic: number): number {
  if (Number.isNaN(zStatistic)) return Number.NaN;
  if (!Number.isFinite(zStatistic)) return 0;
  return erfc(Math.abs(zStatistic) / Math.SQRT2);
}

/**
 * Inverse upper two-sided standard normal quantile z_{1 - alpha/2} such that P(|Z| <= z) = confidenceLevel.
 */
function normalTwoSidedCriticalZ(confidenceLevel: number): number {
  if (!(confidenceLevel > 0 && confidenceLevel < 1) || !Number.isFinite(confidenceLevel)) {
    throw new Error(`confidenceLevel must lie strictly in (0, 1), got ${confidenceLevel}`);
  }
  const alpha = 1 - confidenceLevel;
  let z = Math.sqrt(Math.max(0, -2 * Math.log(0.5 * alpha)));
  const coeff = Math.sqrt(2 / Math.PI);
  for (let iter = 0; iter < 12; iter++) {
    const f = erfc(z / Math.SQRT2) - alpha;
    if (Math.abs(f) <= 1e-15 * alpha) break;
    const df = -coeff * Math.exp(-0.5 * z * z);
    if (df === 0) break;
    z = Math.max(0, z - f / df);
  }
  return z;
}

function clampProbability(p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return p;
}

function clampCorrelation(r: number): number {
  if (r <= -1) return -1;
  if (r >= 1) return 1;
  return r;
}

// ============================================================================
// Validation & Ranking Helpers
// ============================================================================

function validatePairedVectors(x: readonly number[], y: readonly number[]): number {
  if (x.length !== y.length) {
    throw new Error(`Paired vectors must have equal length: got ${x.length} and ${y.length}`);
  }
  const n = x.length;
  if (n < 2) {
    throw new Error(`Correlation requires at least 2 observations, got ${n}`);
  }
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) {
      throw new Error(`Non-finite observation at index ${i}: (${x[i]}, ${y[i]})`);
    }
  }
  return n;
}

function validateDataMatrix(
  X: readonly (readonly number[])[],
  descriptorNames?: readonly string[],
): { n: number; p: number; names: string[]; columns: number[][] } {
  const n = X.length;
  if (n < 2) {
    throw new Error(`Descriptor matrix X must contain at least 2 sample rows, got ${n}`);
  }
  const p = X[0]?.length ?? 0;
  if (p < 1) {
    throw new Error(`Descriptor matrix X must contain at least 1 descriptor column, got ${p}`);
  }
  if (descriptorNames !== undefined && descriptorNames.length !== p) {
    throw new Error(
      `descriptorNames length (${descriptorNames.length}) must match number of columns in X (${p})`,
    );
  }
  const names =
    descriptorNames !== undefined
      ? [...descriptorNames]
      : Array.from({ length: p }, (_, j) => `X${j + 1}`);

  const columns: number[][] = Array.from({ length: p }, () => new Array<number>(n));
  for (let i = 0; i < n; i++) {
    const row = X[i];
    if (row.length !== p) {
      throw new Error(`Ragged matrix X: row 0 has ${p} columns, but row ${i} has ${row.length}`);
    }
    for (let j = 0; j < p; j++) {
      const val = row[j];
      if (!Number.isFinite(val)) {
        throw new Error(`Non-finite entry in X at row ${i}, column ${j} (${names[j]}): ${val}`);
      }
      columns[j][i] = val;
    }
  }

  return { n, p, names, columns };
}

/**
 * Computes 1-based tie-averaged midranks and tie-group multiplicities.
 */
export function computeMidranks(values: readonly number[]): MidrankResult {
  const n = values.length;
  if (n === 0) {
    return { ranks: [], tieGroupSizes: [], hasTies: false };
  }
  const indexed = values.map((value, index) => {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite value at index ${index}: ${value}`);
    }
    return { value, index };
  });
  indexed.sort((a, b) => a.value - b.value || a.index - b.index);

  const ranks = new Array<number>(n);
  const tieGroupSizes: number[] = [];
  let hasTies = false;

  let start = 0;
  while (start < n) {
    let end = start + 1;
    while (end < n && indexed[end].value === indexed[start].value) {
      end++;
    }
    const groupSize = end - start;
    tieGroupSizes.push(groupSize);
    if (groupSize > 1) {
      hasTies = true;
    }
    // 1-based positions (start + 1) .. end have average (start + 1 + end) / 2
    const avgRank = 0.5 * (start + 1 + end);
    for (let k = start; k < end; k++) {
      ranks[indexed[k].index] = avgRank;
    }
    start = end;
  }

  return { ranks, tieGroupSizes, hasTies };
}

// ============================================================================
// Pairwise Correlations: Pearson r, Spearman rho, Kendall tau-b
// ============================================================================

function computeRawPearsonStats(x: readonly number[], y: readonly number[]): {
  r: number;
  degenerate: boolean;
} {
  const n = x.length;
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanX += x[i];
    meanY += y[i];
  }
  meanX /= n;
  meanY /= n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0 || syy <= 0) {
    return { r: 0, degenerate: true };
  }
  return {
    r: clampCorrelation(sxy / Math.sqrt(sxx * syy)),
    degenerate: false,
  };
}

/**
 * Parametric Pearson product-moment correlation r, exact Student-t p-value (df = n - 2),
 * and Fisher-z confidence interval (when n >= 4 and |r| < 1).
 */
export function pearsonCorrelation(
  x: readonly number[],
  y: readonly number[],
  options: PairwiseCorrelationOptions = {},
): PearsonCorrelationResult {
  const n = validatePairedVectors(x, y);
  const alternative = options.alternative ?? "two-sided";
  const confidenceLevel = options.confidenceLevel ?? 0.95;
  const df = n - 2;

  const { r, degenerate } = computeRawPearsonStats(x, y);
  if (degenerate) {
    return {
      method: "pearson",
      n,
      r: 0,
      rSquared: 0,
      tStatistic: 0,
      degreesOfFreedom: df,
      pValue: 1,
      confidenceInterval: null,
      degenerate: true,
    };
  }

  let tStatistic = 0;
  let pValue = 1;

  if (df > 0) {
    const oneMinusR2 = Math.max(0, (1 - Math.abs(r)) * (1 + Math.abs(r)));
    if (oneMinusR2 === 0) {
      tStatistic = r > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      pValue = directionalPValueFromTwoSided(0, r, alternative);
    } else {
      tStatistic = r * Math.sqrt(df / oneMinusR2);
      const twoSidedP = regularizedIncompleteBeta(0.5 * df, 0.5, oneMinusR2);
      pValue = directionalPValueFromTwoSided(twoSidedP, tStatistic, alternative);
    }
  }

  let confidenceInterval: [number, number] | null = null;
  if (n >= 4 && Math.abs(r) < 1) {
    const zCrit = normalTwoSidedCriticalZ(confidenceLevel);
    const fisherZ = Math.atanh(r);
    const se = 1 / Math.sqrt(n - 3);
    confidenceInterval = [
      clampCorrelation(Math.tanh(fisherZ - zCrit * se)),
      clampCorrelation(Math.tanh(fisherZ + zCrit * se)),
    ];
  } else if (n >= 4 && Math.abs(r) === 1) {
    confidenceInterval = [r, r];
  }

  return {
    method: "pearson",
    n,
    r,
    rSquared: r * r,
    tStatistic,
    degreesOfFreedom: df,
    pValue,
    confidenceInterval,
    degenerate: false,
  };
}

/**
 * Nonparametric Spearman rank correlation rho (tie-exact midrank Pearson correlation)
 * and Student-t hypothesis test p-value (df = n - 2).
 */
export function spearmanCorrelation(
  x: readonly number[],
  y: readonly number[],
  options: PairwiseCorrelationOptions = {},
): SpearmanCorrelationResult {
  const n = validatePairedVectors(x, y);
  const alternative = options.alternative ?? "two-sided";
  const df = n - 2;

  const rankX = computeMidranks(x);
  const rankY = computeMidranks(y);
  const hasTies = rankX.hasTies || rankY.hasTies;

  const { r: rho, degenerate } = computeRawPearsonStats(rankX.ranks, rankY.ranks);
  if (degenerate) {
    return {
      method: "spearman",
      n,
      rho: 0,
      tStatistic: 0,
      degreesOfFreedom: df,
      pValue: 1,
      hasTies,
      degenerate: true,
    };
  }

  let tStatistic = 0;
  let pValue = 1;
  if (df > 0) {
    const oneMinusRho2 = Math.max(0, (1 - Math.abs(rho)) * (1 + Math.abs(rho)));
    if (oneMinusRho2 === 0) {
      tStatistic = rho > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      pValue = directionalPValueFromTwoSided(0, rho, alternative);
    } else {
      tStatistic = rho * Math.sqrt(df / oneMinusRho2);
      const twoSidedP = regularizedIncompleteBeta(0.5 * df, 0.5, oneMinusRho2);
      pValue = directionalPValueFromTwoSided(twoSidedP, tStatistic, alternative);
    }
  }

  return {
    method: "spearman",
    n,
    rho,
    tStatistic,
    degreesOfFreedom: df,
    pValue,
    hasTies,
    degenerate: false,
  };
}

/**
 * Counts strict inversions in arr using O(n log n) stable merge sort (sorting arr in-place).
 */
function mergeSortCountStrictInversions(arr: number[]): number {
  const n = arr.length;
  if (n <= 1) return 0;
  const buffer = new Array<number>(n);

  function sortCount(left: number, right: number): number {
    if (right - left <= 1) return 0;
    const mid = (left + right) >> 1;
    let inversions = sortCount(left, mid) + sortCount(mid, right);

    let i = left;
    let j = mid;
    let k = left;
    while (i < mid && j < right) {
      if (arr[i] <= arr[j]) {
        buffer[k++] = arr[i++];
      } else {
        buffer[k++] = arr[j++];
        inversions += mid - i;
      }
    }
    while (i < mid) buffer[k++] = arr[i++];
    while (j < right) buffer[k++] = arr[j++];
    for (let idx = left; idx < right; idx++) {
      arr[idx] = buffer[idx];
    }
    return inversions;
  }

  return sortCount(0, n);
}

/**
 * Nonparametric Kendall rank correlation tau-b via Knight's O(n log n) merge-sort algorithm
 * with exact Kendall (1970) tie-adjusted null variance Var(S) and asymptotic normal z p-value.
 */
export function kendallTauBCorrelation(
  x: readonly number[],
  y: readonly number[],
  options: PairwiseCorrelationOptions = {},
): KendallTauBResult {
  const n = validatePairedVectors(x, y);
  const alternative = options.alternative ?? "two-sided";
  const continuityCorrection = options.continuityCorrection ?? false;

  const pairs = new Array<{ x: number; y: number }>(n);
  for (let i = 0; i < n; i++) {
    pairs[i] = { x: x[i], y: y[i] };
  }
  pairs.sort((a, b) => a.x - b.x || a.y - b.y);

  const n0 = (n * (n - 1)) / 2;

  // Count X tie groups and joint (X, Y) tie groups in a single pass
  let n1 = 0;
  let vt = 0;
  let sumT2 = 0;
  let sumT3 = 0;
  let nxy = 0;

  let xStart = 0;
  while (xStart < n) {
    let xEnd = xStart + 1;
    while (xEnd < n && pairs[xEnd].x === pairs[xStart].x) {
      xEnd++;
    }
    const t = xEnd - xStart;
    if (t > 1) {
      const tPair = t * (t - 1);
      n1 += tPair / 2;
      vt += tPair * (2 * t + 5);
      sumT2 += tPair;
      if (t > 2) {
        sumT3 += tPair * (t - 2);
      }

      let xyStart = xStart;
      while (xyStart < xEnd) {
        let xyEnd = xyStart + 1;
        while (xyEnd < xEnd && pairs[xyEnd].y === pairs[xyStart].y) {
          xyEnd++;
        }
        const w = xyEnd - xyStart;
        if (w > 1) {
          nxy += (w * (w - 1)) / 2;
        }
        xyStart = xyEnd;
      }
    }
    xStart = xEnd;
  }

  // Extract Y in (X, Y)-sorted order and count strict discordant pairs via stable merge sort
  const ySortedByX = pairs.map((p) => p.y);
  const discordantPairs = mergeSortCountStrictInversions(ySortedByX);

  // Now ySortedByX is sorted in ascending Y order; count Y tie groups
  let n2 = 0;
  let vu = 0;
  let sumU2 = 0;
  let sumU3 = 0;

  let yStart = 0;
  while (yStart < n) {
    let yEnd = yStart + 1;
    while (yEnd < n && ySortedByX[yEnd] === ySortedByX[yStart]) {
      yEnd++;
    }
    const u = yEnd - yStart;
    if (u > 1) {
      const uPair = u * (u - 1);
      n2 += uPair / 2;
      vu += uPair * (2 * u + 5);
      sumU2 += uPair;
      if (u > 2) {
        sumU3 += uPair * (u - 2);
      }
    }
    yStart = yEnd;
  }

  const concordantPairs = n0 - n1 - n2 + nxy - discordantPairs;
  const sStatistic = concordantPairs - discordantPairs;
  const hasTies = n1 > 0 || n2 > 0;
  const denomSq = (n0 - n1) * (n0 - n2);

  if (denomSq <= 0) {
    return {
      method: "kendall",
      n,
      tauB: 0,
      concordantPairs: 0,
      discordantPairs: 0,
      tiedXPairs: n1,
      tiedYPairs: n2,
      tiedXYPairs: nxy,
      sStatistic: 0,
      varianceS: 0,
      zStatistic: 0,
      pValue: 1,
      hasTies: true,
      degenerate: true,
    };
  }

  const tauB = clampCorrelation(sStatistic / Math.sqrt(denomSq));
  const v0 = n * (n - 1) * (2 * n + 5);
  const v1Term = (sumT2 * sumU2) / (2 * n * (n - 1));
  const v2Term = n > 2 ? (sumT3 * sumU3) / (9 * n * (n - 1) * (n - 2)) : 0;
  const varianceS = Math.max(0, (v0 - vt - vu) / 18 + v1Term + v2Term);

  let zStatistic = 0;
  let pValue = 1;
  if (varianceS > 0) {
    const adjustedS =
      continuityCorrection && sStatistic !== 0
        ? Math.sign(sStatistic) * Math.max(0, Math.abs(sStatistic) - 1)
        : sStatistic;
    zStatistic = adjustedS / Math.sqrt(varianceS);
    const twoSidedP = normalTwoSidedPValue(zStatistic);
    pValue = directionalPValueFromTwoSided(twoSidedP, sStatistic, alternative);
  }

  return {
    method: "kendall",
    n,
    tauB,
    concordantPairs,
    discordantPairs,
    tiedXPairs: n1,
    tiedYPairs: n2,
    tiedXYPairs: nxy,
    sStatistic,
    varianceS,
    zStatistic,
    pValue,
    hasTies,
    degenerate: false,
  };
}

// ============================================================================
// Benjamini-Hochberg Step-Up False Discovery Rate (BH-FDR)
// ============================================================================

/**
 * Benjamini-Hochberg (1995) step-up False Discovery Rate adjusted q-values.
 * Identical to R's `p.adjust(pValues, method = "BH")`.
 */
export function benjaminiHochbergFdr(
  pValues: readonly number[],
  fdrAlpha = 0.05,
): BenjaminiHochbergResult {
  if (!(fdrAlpha > 0 && fdrAlpha < 1) || !Number.isFinite(fdrAlpha)) {
    throw new Error(`fdrAlpha must lie strictly in (0, 1), got ${fdrAlpha}`);
  }
  const m = pValues.length;
  if (m === 0) {
    return {
      fdrAlpha,
      numTests: 0,
      qValues: [],
      significantMask: [],
      numSignificant: 0,
      items: [],
    };
  }

  const indexed = pValues.map((pValue, index) => {
    if (!Number.isFinite(pValue) || pValue < 0 || pValue > 1) {
      throw new Error(`Invalid p-value at index ${index}: expected in [0, 1], got ${pValue}`);
    }
    return { pValue, index };
  });
  indexed.sort((a, b) => a.pValue - b.pValue || a.index - b.index);

  const qValues = new Array<number>(m);
  const ranks = new Array<number>(m);
  let runningMin = 1;

  for (let k = m - 1; k >= 0; k--) {
    const rank = k + 1;
    const rawAdjusted = (m / rank) * indexed[k].pValue;
    runningMin = Math.min(runningMin, rawAdjusted, 1);
    const q = clampProbability(runningMin);
    qValues[indexed[k].index] = q;
    ranks[indexed[k].index] = rank;
  }

  let numSignificant = 0;
  const significantMask = new Array<boolean>(m);
  const items = new Array<BenjaminiHochbergItem>(m);
  for (let i = 0; i < m; i++) {
    const sig = qValues[i] <= fdrAlpha;
    significantMask[i] = sig;
    if (sig) numSignificant++;
    items[i] = {
      index: i,
      pValue: pValues[i],
      rank: ranks[i],
      qValue: qValues[i],
      significant: sig,
    };
  }

  return {
    fdrAlpha,
    numTests: m,
    qValues,
    significantMask,
    numSignificant,
    items,
  };
}

// ============================================================================
// Pairwise Correlation Matrix + Off-Diagonal BH-FDR Matrix
// ============================================================================

function columnSampleVariance(col: readonly number[]): number {
  const n = col.length;
  if (n < 2) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += col[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = col[i] - mean;
    ss += d * d;
  }
  return ss / (n - 1);
}

/**
 * Computes the p x p correlation matrix (Pearson r, Spearman rho, or Kendall tau-b),
 * test statistics (t or z), exact t / normal p-values, and Benjamini-Hochberg FDR q-values
 * across all m = p * (p - 1) / 2 unique off-diagonal descriptor pairs.
 */
export function computeCorrelationMatrix(
  X: readonly (readonly number[])[],
  options: CorrelationMatrixOptions = {},
): CorrelationMatrixResult {
  const method = options.method ?? "pearson";
  const alternative = options.alternative ?? "two-sided";
  const fdrAlpha = options.fdrAlpha ?? 0.05;
  const continuityCorrection = options.continuityCorrection ?? false;

  const { n, p, names, columns } = validateDataMatrix(X, options.descriptorNames);

  const constantDescriptorIndices: number[] = [];
  for (let j = 0; j < p; j++) {
    if (columnSampleVariance(columns[j]) <= 1e-30) {
      constantDescriptorIndices.push(j);
    }
  }

  const correlationMatrix: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const statisticMatrix: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const pValueMatrix: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const qValueMatrix: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));

  for (let i = 0; i < p; i++) {
    correlationMatrix[i][i] = 1;
    statisticMatrix[i][i] = method === "kendall" ? Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY;
    pValueMatrix[i][i] = 0;
    qValueMatrix[i][i] = 0;
  }

  const rawPairs: Omit<CorrelationPairEntry, "qValue" | "significantFdr">[] = [];
  const offDiagonalPValues: number[] = [];

  for (let i = 0; i < p; i++) {
    for (let j = i + 1; j < p; j++) {
      let correlation: number;
      let testStatistic: number;
      let statisticType: "t" | "z";
      let pValue: number;
      let degenerate: boolean;

      if (method === "pearson") {
        const res = pearsonCorrelation(columns[i], columns[j], { alternative });
        correlation = res.r;
        testStatistic = res.tStatistic;
        statisticType = "t";
        pValue = res.pValue;
        degenerate = res.degenerate;
      } else if (method === "spearman") {
        const res = spearmanCorrelation(columns[i], columns[j], { alternative });
        correlation = res.rho;
        testStatistic = res.tStatistic;
        statisticType = "t";
        pValue = res.pValue;
        degenerate = res.degenerate;
      } else {
        const res = kendallTauBCorrelation(columns[i], columns[j], {
          alternative,
          continuityCorrection,
        });
        correlation = res.tauB;
        testStatistic = res.zStatistic;
        statisticType = "z";
        pValue = res.pValue;
        degenerate = res.degenerate;
      }

      correlationMatrix[i][j] = correlation;
      correlationMatrix[j][i] = correlation;
      statisticMatrix[i][j] = testStatistic;
      statisticMatrix[j][i] = testStatistic;
      pValueMatrix[i][j] = pValue;
      pValueMatrix[j][i] = pValue;

      offDiagonalPValues.push(pValue);
      rawPairs.push({
        i,
        j,
        descriptorA: names[i],
        descriptorB: names[j],
        correlation,
        testStatistic,
        statisticType,
        pValue,
        significantRaw: pValue <= fdrAlpha,
        degenerate,
      });
    }
  }

  const fdr = benjaminiHochbergFdr(offDiagonalPValues, fdrAlpha);
  const pairs: CorrelationPairEntry[] = rawPairs.map((pair, idx) => {
    const qValue = fdr.qValues[idx];
    const significantFdr = fdr.significantMask[idx];
    qValueMatrix[pair.i][pair.j] = qValue;
    qValueMatrix[pair.j][pair.i] = qValue;
    return {
      ...pair,
      qValue,
      significantFdr,
    };
  });

  return {
    method,
    nSamples: n,
    nDescriptors: p,
    descriptorNames: names,
    fdrAlpha,
    correlationMatrix,
    statisticMatrix,
    pValueMatrix,
    qValueMatrix,
    pairs,
    constantDescriptorIndices,
  };
}

// ============================================================================
// Symmetric Matrix Linear Algebra & Inverse-Correlation VIF Engine
// ============================================================================

interface JacobiEigenDecomposition {
  eigenvalues: number[];
  /** Column k (eigenvectors[row][k]) is the k-th unit eigenvector corresponding to eigenvalues[k]. */
  eigenvectors: number[][];
}

function jacobiEigenSymmetric(matrix: readonly (readonly number[])[]): JacobiEigenDecomposition {
  const p = matrix.length;
  const A: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => 0.5 * (matrix[i][j] + matrix[j][i])),
  );
  const V: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => (i === j ? 1 : 0)),
  );

  if (p > 1) {
    const maxSweeps = 100;
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let offDiagNormSq = 0;
      for (let i = 0; i < p; i++) {
        for (let j = i + 1; j < p; j++) {
          offDiagNormSq += A[i][j] * A[i][j];
        }
      }
      if (Math.sqrt(offDiagNormSq) <= 1e-15 * p) {
        break;
      }

      for (let ip = 0; ip < p - 1; ip++) {
        for (let iq = ip + 1; iq < p; iq++) {
          const apq = A[ip][iq];
          const scale = Math.sqrt(Math.abs(A[ip][ip]) * Math.abs(A[iq][iq]) + 1e-30);
          if (Math.abs(apq) <= 1e-16 * scale) {
            A[ip][iq] = 0;
            A[iq][ip] = 0;
            continue;
          }

          const tau = (A[iq][iq] - A[ip][ip]) / (2 * apq);
          const t =
            tau >= 0
              ? 1 / (tau + Math.sqrt(1 + tau * tau))
              : -1 / (-tau + Math.sqrt(1 + tau * tau));
          const c = 1 / Math.sqrt(1 + t * t);
          const s = t * c;

          A[ip][ip] -= t * apq;
          A[iq][iq] += t * apq;
          A[ip][iq] = 0;
          A[iq][ip] = 0;

          for (let r = 0; r < p; r++) {
            if (r !== ip && r !== iq) {
              const arp = A[r][ip];
              const arq = A[r][iq];
              const newArp = c * arp - s * arq;
              const newArq = s * arp + c * arq;
              A[r][ip] = newArp;
              A[ip][r] = newArp;
              A[r][qIdx(iq)] = newArq;
              A[iq][r] = newArq;
            }
          }

          for (let r = 0; r < p; r++) {
            const vrp = V[r][ip];
            const vrq = V[r][iq];
            V[r][ip] = c * vrp - s * vrq;
            V[r][iq] = s * vrp + c * vrq;
          }
        }
      }
    }
  }

  // Sort eigenpairs in descending eigenvalue order
  const order = Array.from({ length: p }, (_, k) => k).sort((a, b) => A[b][b] - A[a][a]);
  const eigenvalues = order.map((k) => A[k][k]);
  const eigenvectors = Array.from({ length: p }, (_, row) =>
    order.map((k) => V[row][k]),
  );

  return { eigenvalues, eigenvectors };
}

function qIdx(idx: number): number {
  return idx;
}

function invertSymmetricMatrixGaussJordan(
  matrix: readonly (readonly number[])[],
  pivotTolerance: number,
): number[][] | null {
  const p = matrix.length;
  const work: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => 0.5 * (matrix[i][j] + matrix[j][i])),
  );
  const inv: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => (i === j ? 1 : 0)),
  );

  for (let col = 0; col < p; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(work[col][col]);
    for (let r = col + 1; r < p; r++) {
      const candidate = Math.abs(work[r][col]);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = r;
      }
    }
    if (maxAbs <= pivotTolerance) {
      return null;
    }

    if (pivotRow !== col) {
      const tmpWork = work[col];
      work[col] = work[pivotRow];
      work[pivotRow] = tmpWork;

      const tmpInv = inv[col];
      inv[col] = inv[pivotRow];
      inv[pivotRow] = tmpInv;
    }

    const pivotVal = work[col][col];
    for (let j = 0; j < p; j++) {
      work[col][j] /= pivotVal;
      inv[col][j] /= pivotVal;
    }

    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const factor = work[r][col];
      if (factor === 0) continue;
      for (let j = 0; j < p; j++) {
        work[r][j] -= factor * work[col][j];
        inv[r][j] -= factor * inv[col][j];
      }
    }
  }

  for (let i = 0; i < p; i++) {
    for (let j = i + 1; j < p; j++) {
      const sym = 0.5 * (inv[i][j] + inv[j][i]);
      inv[i][j] = sym;
      inv[j][i] = sym;
    }
  }

  return inv;
}

function classifyVifSeverity(vif: number): VifSeverity {
  if (vif >= 10) return "high";
  if (vif >= 5) return "moderate";
  return "low";
}

/**
 * Computes Variance Inflation Factors VIF_j = (R^-1)_jj directly from a symmetric
 * p x p correlation matrix R, including exact R^-1 when positive definite and
 * nullspace-aware Moore-Penrose pseudoinverse R^+ when R is singular (exact collinearity).
 */
export function computeVifFromCorrelationMatrix(
  correlationMatrix: readonly (readonly number[])[],
  descriptorNames?: readonly string[],
  singularityTolerance = 1e-12,
): DescriptorVifReport {
  const p = correlationMatrix.length;
  if (p < 1) {
    throw new Error("Correlation matrix must be non-empty (p >= 1)");
  }
  if (descriptorNames !== undefined && descriptorNames.length !== p) {
    throw new Error(
      `descriptorNames length (${descriptorNames.length}) must match matrix dimension (${p})`,
    );
  }
  const names =
    descriptorNames !== undefined
      ? [...descriptorNames]
      : Array.from({ length: p }, (_, j) => `X${j + 1}`);

  for (let i = 0; i < p; i++) {
    if (correlationMatrix[i].length !== p) {
      throw new Error(`Correlation matrix must be square (${p}x${p}); row ${i} has length ${correlationMatrix[i].length}`);
    }
    for (let j = 0; j < p; j++) {
      const val = correlationMatrix[i][j];
      if (!Number.isFinite(val)) {
        throw new Error(`Non-finite entry in correlation matrix at (${i}, ${j}): ${val}`);
      }
    }
    if (Math.abs(correlationMatrix[i][i] - 1) > 1e-6) {
      throw new Error(
        `Correlation matrix diagonal entry (${i}, ${i}) must equal 1, got ${correlationMatrix[i][i]}`,
      );
    }
    for (let j = i + 1; j < p; j++) {
      if (Math.abs(correlationMatrix[i][j] - correlationMatrix[j][i]) > 1e-6) {
        throw new Error(
          `Correlation matrix must be symmetric: R[${i}][${j}]=${correlationMatrix[i][j]} vs R[${j}][${i}]=${correlationMatrix[j][i]}`,
        );
      }
      if (Math.abs(correlationMatrix[i][j]) > 1 + 1e-8) {
        throw new Error(
          `Correlation matrix entry R[${i}][${j}]=${correlationMatrix[i][j]} lies outside [-1, 1]`,
        );
      }
    }
  }

  if (p === 1) {
    const entry: DescriptorVifEntry = {
      index: 0,
      name: names[0],
      vif: 1,
      tolerance: 1,
      multipleRSquared: 0,
      severity: "low",
    };
    return {
      descriptorNames: names,
      entries: [entry],
      vifs: [1],
      maxVif: 1,
      meanVif: 1,
      inverseCorrelationMatrix: [[1]],
      pseudoInverseCorrelationMatrix: [[1]],
      eigenvalues: [1],
      conditionNumber: 1,
      conditionIndex: 1,
      determinant: 1,
      isSingular: false,
    };
  }

  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(correlationMatrix);
  const lambdaMax = Math.max(0, eigenvalues[0]);
  const lambdaMin = eigenvalues[p - 1];

  // Build Moore-Penrose pseudoinverse R^+ = sum_{lambda_k > tol} (1 / lambda_k) v_k v_k^T
  const pseudoInverse: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let k = 0; k < p; k++) {
    const lam = eigenvalues[k];
    if (lam > singularityTolerance) {
      const invLam = 1 / lam;
      for (let i = 0; i < p; i++) {
        const vik = eigenvectors[i][k];
        for (let j = i; j < p; j++) {
          const contrib = invLam * vik * eigenvectors[j][k];
          pseudoInverse[i][j] += contrib;
          if (i !== j) {
            pseudoInverse[j][i] += contrib;
          }
        }
      }
    }
  }

  let inverseCorrelationMatrix: number[][] | null = null;
  let isSingular = lambdaMin <= singularityTolerance;
  if (!isSingular) {
    inverseCorrelationMatrix = invertSymmetricMatrixGaussJordan(
      correlationMatrix,
      singularityTolerance,
    );
    if (inverseCorrelationMatrix === null) {
      isSingular = true;
    }
  }

  const entries: DescriptorVifEntry[] = [];
  const vifs: number[] = [];

  for (let j = 0; j < p; j++) {
    let vif: number;
    if (!isSingular && inverseCorrelationMatrix !== null) {
      vif = Math.max(1, inverseCorrelationMatrix[j][j]);
    } else {
      // Check projection onto ker(R): e_j has non-zero nullspace component iff X_j is an exact linear combination of X_{-j}
      let nullspaceWeight = 0;
      for (let k = 0; k < p; k++) {
        if (eigenvalues[k] <= singularityTolerance) {
          const vjk = eigenvectors[j][k];
          nullspaceWeight += vjk * vjk;
        }
      }
      if (nullspaceWeight > 1e-10) {
        vif = Number.POSITIVE_INFINITY;
      } else {
        vif = Math.max(1, pseudoInverse[j][j]);
      }
    }

    const tolerance = Number.isFinite(vif) ? clampProbability(1 / vif) : 0;
    const multipleRSquared = Number.isFinite(vif) ? clampProbability(1 - 1 / vif) : 1;
    const entry: DescriptorVifEntry = {
      index: j,
      name: names[j],
      vif,
      tolerance,
      multipleRSquared,
      severity: classifyVifSeverity(vif),
    };
    entries.push(entry);
    vifs.push(vif);
  }

  const maxVif = Math.max(...vifs);
  const meanVif = vifs.some((v) => !Number.isFinite(v))
    ? Number.POSITIVE_INFINITY
    : vifs.reduce((acc, v) => acc + v, 0) / p;

  const determinant = isSingular
    ? 0
    : eigenvalues.reduce((prod, lam) => prod * Math.max(0, lam), 1);
  const conditionNumber = isSingular
    ? Number.POSITIVE_INFINITY
    : lambdaMax / Math.max(singularityTolerance, lambdaMin);
  const conditionIndex = Number.isFinite(conditionNumber)
    ? Math.sqrt(conditionNumber)
    : Number.POSITIVE_INFINITY;

  return {
    descriptorNames: names,
    entries,
    vifs,
    maxVif,
    meanVif,
    inverseCorrelationMatrix,
    pseudoInverseCorrelationMatrix: inverseCorrelationMatrix ?? pseudoInverse,
    eigenvalues,
    conditionNumber,
    conditionIndex,
    determinant,
    isSingular,
  };
}

/**
 * Computes descriptor Variance Inflation Factors VIF_j = (R^-1)_jj from an n x p descriptor matrix X.
 * Constant (zero-variance) descriptors are collinear with the regression intercept and receive VIF = Infinity.
 */
export function computeDescriptorVif(
  X: readonly (readonly number[])[],
  options: {
    method?: CorrelationMethod;
    descriptorNames?: readonly string[];
    singularityTolerance?: number;
  } = {},
): DescriptorVifReport {
  const method = options.method ?? "pearson";
  const singularityTolerance = options.singularityTolerance ?? 1e-12;
  const { n, p, names, columns } = validateDataMatrix(X, options.descriptorNames);

  const nonConstantIndices: number[] = [];
  for (let j = 0; j < p; j++) {
    if (columnSampleVariance(columns[j]) > 1e-30) {
      nonConstantIndices.push(j);
    }
  }

  if (nonConstantIndices.length === p) {
    const corr = computeCorrelationMatrix(X, { method, descriptorNames: names });
    return computeVifFromCorrelationMatrix(
      corr.correlationMatrix,
      names,
      singularityTolerance,
    );
  }

  // At least one column is constant (collinear with intercept => VIF = Infinity)
  let subReport: DescriptorVifReport | null = null;
  if (nonConstantIndices.length >= 1) {
    const subX = Array.from({ length: n }, (_, i) =>
      nonConstantIndices.map((colIdx) => columns[colIdx][i]),
    );
    const subNames = nonConstantIndices.map((colIdx) => names[colIdx]);
    const subCorr = computeCorrelationMatrix(subX, { method, descriptorNames: subNames });
    subReport = computeVifFromCorrelationMatrix(
      subCorr.correlationMatrix,
      subNames,
      singularityTolerance,
    );
  }

  const nonConstPos = new Map<number, number>();
  nonConstantIndices.forEach((origIdx, subIdx) => nonConstPos.set(origIdx, subIdx));

  const entries: DescriptorVifEntry[] = [];
  const vifs: number[] = [];
  const pseudoInverse: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));

  if (subReport !== null) {
    for (let a = 0; a < nonConstantIndices.length; a++) {
      for (let b = 0; b < nonConstantIndices.length; b++) {
        pseudoInverse[nonConstantIndices[a]][nonConstantIndices[b]] =
          subReport.pseudoInverseCorrelationMatrix[a][b];
      }
    }
  }

  for (let j = 0; j < p; j++) {
    const subIdx = nonConstPos.get(j);
    if (subIdx === undefined || subReport === null) {
      vifs.push(Number.POSITIVE_INFINITY);
      entries.push({
        index: j,
        name: names[j],
        vif: Number.POSITIVE_INFINITY,
        tolerance: 0,
        multipleRSquared: 1,
        severity: "high",
      });
    } else {
      const subEntry = subReport.entries[subIdx];
      vifs.push(subEntry.vif);
      entries.push({
        index: j,
        name: names[j],
        vif: subEntry.vif,
        tolerance: subEntry.tolerance,
        multipleRSquared: subEntry.multipleRSquared,
        severity: subEntry.severity,
      });
    }
  }

  const eigenvalues = [
    ...(subReport ? subReport.eigenvalues : []),
    ...new Array<number>(p - nonConstantIndices.length).fill(0),
  ].sort((a, b) => b - a);

  return {
    descriptorNames: names,
    entries,
    vifs,
    maxVif: Math.max(...vifs),
    meanVif: Number.POSITIVE_INFINITY,
    inverseCorrelationMatrix: null,
    pseudoInverseCorrelationMatrix: pseudoInverse,
    eigenvalues,
    conditionNumber: Number.POSITIVE_INFINITY,
    conditionIndex: Number.POSITIVE_INFINITY,
    determinant: 0,
    isSingular: true,
  };
}

// ============================================================================
// Stepwise Greedy Collinear Descriptor Pruner
// ============================================================================

function extractSubmatrixByIndices(
  fullMatrix: readonly (readonly number[])[],
  activeIndices: readonly number[],
): number[][] {
  return activeIndices.map((r) => activeIndices.map((c) => fullMatrix[r][c]));
}

function meanAbsOffDiagonalCorrelation(
  subCorr: readonly (readonly number[])[],
  localIdx: number,
): number {
  const k = subCorr.length;
  if (k <= 1) return 0;
  let sum = 0;
  for (let m = 0; m < k; m++) {
    if (m !== localIdx) {
      sum += Math.abs(subCorr[localIdx][m]);
    }
  }
  return sum / (k - 1);
}

function vifGreaterOrTied(vifA: number, vifB: number): number {
  if (!Number.isFinite(vifA) && !Number.isFinite(vifB)) return 0;
  if (!Number.isFinite(vifA)) return 1;
  if (!Number.isFinite(vifB)) return -1;
  const scale = Math.max(1, Math.abs(vifA), Math.abs(vifB));
  if (Math.abs(vifA - vifB) <= 1e-11 * scale) return 0;
  return vifA > vifB ? 1 : -1;
}

/**
 * Stepwise greedy collinear descriptor pruner:
 * 1. Optionally drops zero-variance constant descriptors.
 * 2. Iteratively computes VIF_j = (R^-1)_jj on the active descriptor subset and removes the
 *    single eligible descriptor with the largest VIF > vifThreshold (breaking ties by lower
 *    target/descriptor importance, then higher mean |r| with remaining descriptors, then
 *    higher column index) until all retained descriptors satisfy VIF_j <= vifThreshold.
 * 3. Optionally enforces a maximum pairwise |r_ij| <= maxPairwiseCorrelation ceiling.
 */
export function pruneCollinearDescriptors(
  X: readonly (readonly number[])[],
  options: VifPrunerOptions = {},
): VifPrunerResult {
  const vifThreshold = options.vifThreshold ?? 10;
  if (!(vifThreshold >= 1) || !Number.isFinite(vifThreshold)) {
    throw new Error(`vifThreshold must be a finite number >= 1, got ${vifThreshold}`);
  }
  const maxPairwiseCorrelation = options.maxPairwiseCorrelation;
  if (
    maxPairwiseCorrelation !== undefined &&
    (!(maxPairwiseCorrelation > 0 && maxPairwiseCorrelation < 1) ||
      !Number.isFinite(maxPairwiseCorrelation))
  ) {
    throw new Error(
      `maxPairwiseCorrelation must lie strictly in (0, 1), got ${maxPairwiseCorrelation}`,
    );
  }

  const correlationMethod = options.correlationMethod ?? "pearson";
  const dropZeroVariance = options.dropZeroVariance ?? true;
  const singularityTolerance = options.singularityTolerance ?? 1e-12;

  const { n, p, names, columns } = validateDataMatrix(X, options.descriptorNames);

  if (
    options.descriptorImportance !== undefined &&
    options.descriptorImportance.length !== p
  ) {
    throw new Error(
      `descriptorImportance length (${options.descriptorImportance.length}) must equal p (${p})`,
    );
  }
  if (options.targetValues !== undefined && options.targetValues.length !== n) {
    throw new Error(
      `targetValues length (${options.targetValues.length}) must equal number of samples n (${n})`,
    );
  }

  // Resolve descriptor importance vector (if provided explicitly or via targetValues)
  let importance: number[] | null = null;
  if (options.descriptorImportance !== undefined) {
    importance = [...options.descriptorImportance];
  } else if (options.targetValues !== undefined) {
    const y = options.targetValues;
    importance = columns.map((col) => {
      if (correlationMethod === "pearson") {
        return Math.abs(pearsonCorrelation(col, y).r);
      }
      if (correlationMethod === "spearman") {
        return Math.abs(spearmanCorrelation(col, y).rho);
      }
      return Math.abs(kendallTauBCorrelation(col, y).tauB);
    });
  }

  // Resolve protected original column indices
  const protectedSet = new Set<number>();
  if (options.protectedDescriptors !== undefined) {
    for (const item of options.protectedDescriptors) {
      if (typeof item === "number") {
        if (!Number.isInteger(item) || item < 0 || item >= p) {
          throw new Error(`Invalid protected descriptor index ${item} (expected 0..${p - 1})`);
        }
        protectedSet.add(item);
      } else {
        const idx = names.indexOf(item);
        if (idx === -1) {
          throw new Error(`Unknown protected descriptor name "${item}"`);
        }
        protectedSet.add(idx);
      }
    }
  }

  const initialVif = computeDescriptorVif(X, {
    method: correlationMethod,
    descriptorNames: names,
    singularityTolerance,
  });

  const fullCorr = computeCorrelationMatrix(X, {
    method: correlationMethod,
    descriptorNames: names,
  }).correlationMatrix;

  let activeIndices = Array.from({ length: p }, (_, j) => j);
  const removedDescriptors: VifPruningStep[] = [];
  let stepCounter = 0;

  const evaluateActiveVif = (indices: readonly number[]): {
    subCorr: number[][];
    vifReport: DescriptorVifReport;
  } => {
    const subX = Array.from({ length: n }, (_, i) => indices.map((colIdx) => columns[colIdx][i]));
    const subNames = indices.map((colIdx) => names[colIdx]);
    const subCorr = extractSubmatrixByIndices(fullCorr, indices);
    const vifReport = computeDescriptorVif(subX, {
      method: correlationMethod,
      descriptorNames: subNames,
      singularityTolerance,
    });
    return { subCorr, vifReport };
  };

  // Phase 1: Drop zero-variance descriptors if enabled (and not protected, leaving >= 1 column if all constant)
  if (dropZeroVariance) {
    const zeroVarIndices = activeIndices.filter(
      (idx) => !protectedSet.has(idx) && columnSampleVariance(columns[idx]) <= 1e-30,
    );
    for (const zIdx of zeroVarIndices) {
      if (activeIndices.length <= 1) break;
      activeIndices = activeIndices.filter((idx) => idx !== zIdx);
      const { vifReport } = evaluateActiveVif(activeIndices);
      stepCounter++;
      removedDescriptors.push({
        step: stepCounter,
        removedIndex: zIdx,
        removedName: names[zIdx],
        reason: "zero_variance",
        vifAtRemoval: Number.POSITIVE_INFINITY,
        meanAbsCorrelationAtRemoval: 0,
        remainingCount: activeIndices.length,
        maxRemainingVif: vifReport.maxVif,
      });
    }
  }

  // Helper to compare two local candidate indices and decide if candidateA is MORE removable than candidateB
  const isMoreRemovable = (
    localA: number,
    localB: number,
    subCorr: readonly (readonly number[])[],
    vifs: readonly number[],
    indices: readonly number[],
  ): boolean => {
    const cmpVif = vifGreaterOrTied(vifs[localA], vifs[localB]);
    if (cmpVif !== 0) return cmpVif > 0;

    if (importance !== null) {
      const impA = importance[indices[localA]];
      const impB = importance[indices[localB]];
      if (Math.abs(impA - impB) > 1e-12) {
        return impA < impB;
      }
    }

    const meanA = meanAbsOffDiagonalCorrelation(subCorr, localA);
    const meanB = meanAbsOffDiagonalCorrelation(subCorr, localB);
    if (Math.abs(meanA - meanB) > 1e-12) {
      return meanA > meanB;
    }

    return indices[localA] > indices[localB];
  };

  // Phase 2: Stepwise greedy VIF pruning (& optional maxPairwiseCorrelation ceiling)
  while (activeIndices.length > 1) {
    const { subCorr, vifReport } = evaluateActiveVif(activeIndices);

    // Find worst eligible descriptor exceeding vifThreshold
    let worstLocal = -1;
    for (let loc = 0; loc < activeIndices.length; loc++) {
      const origIdx = activeIndices[loc];
      if (protectedSet.has(origIdx)) continue;
      if (vifReport.vifs[loc] > vifThreshold) {
        if (
          worstLocal === -1 ||
          isMoreRemovable(loc, worstLocal, subCorr, vifReport.vifs, activeIndices)
        ) {
          worstLocal = loc;
        }
      }
    }

    let removalReason: "vif_threshold" | "pairwise_correlation" = "vif_threshold";

    // Optional secondary check: pairwise |r| ceiling once VIF <= vifThreshold
    if (worstLocal === -1 && maxPairwiseCorrelation !== undefined) {
      let maxExceedAbsR = maxPairwiseCorrelation;
      let pairBestLocal = -1;
      for (let a = 0; a < activeIndices.length; a++) {
        for (let b = a + 1; b < activeIndices.length; b++) {
          const absR = Math.abs(subCorr[a][b]);
          if (absR > maxExceedAbsR) {
            const aEligible = !protectedSet.has(activeIndices[a]);
            const bEligible = !protectedSet.has(activeIndices[b]);
            if (!aEligible && !bEligible) continue;

            maxExceedAbsR = absR;
            if (aEligible && bEligible) {
              pairBestLocal = isMoreRemovable(a, b, subCorr, vifReport.vifs, activeIndices)
                ? a
                : b;
            } else {
              pairBestLocal = aEligible ? a : b;
            }
          }
        }
      }
      if (pairBestLocal !== -1) {
        worstLocal = pairBestLocal;
        removalReason = "pairwise_correlation";
      }
    }

    if (worstLocal === -1) {
      break;
    }

    const removedOrigIdx = activeIndices[worstLocal];
    const vifAtRemoval = vifReport.vifs[worstLocal];
    const meanAbsRAtRemoval = meanAbsOffDiagonalCorrelation(subCorr, worstLocal);

    activeIndices = activeIndices.filter((_, idx) => idx !== worstLocal);
    const afterEval = evaluateActiveVif(activeIndices);

    stepCounter++;
    removedDescriptors.push({
      step: stepCounter,
      removedIndex: removedOrigIdx,
      removedName: names[removedOrigIdx],
      reason: removalReason,
      vifAtRemoval,
      meanAbsCorrelationAtRemoval: meanAbsRAtRemoval,
      remainingCount: activeIndices.length,
      maxRemainingVif: afterEval.vifReport.maxVif,
    });
  }

  const finalEval = evaluateActiveVif(activeIndices);
  const retainedNames = activeIndices.map((idx) => names[idx]);
  const prunedMatrix = Array.from({ length: n }, (_, i) =>
    activeIndices.map((colIdx) => columns[colIdx][i]),
  );

  return {
    vifThreshold,
    correlationMethod,
    retainedIndices: activeIndices,
    retainedNames,
    prunedMatrix,
    removedDescriptors,
    initialVif,
    finalVif: finalEval.vifReport,
    finalCorrelationMatrix: finalEval.subCorr,
  };
}

/**
 * End-to-end correlation matrix (with exact t/normal p-values & BH-FDR q-values),
 * inverse-correlation-matrix diagonal VIF diagnosis, and greedy collinear descriptor pruning.
 */
export function analyzeCorrelationAndMulticollinearity(
  X: readonly (readonly number[])[],
  options: MulticollinearityAnalysisOptions = {},
): MulticollinearityAnalysisResult {
  const method = options.correlationMethod ?? "pearson";
  const correlation = computeCorrelationMatrix(X, {
    method,
    descriptorNames: options.descriptorNames,
    alternative: options.alternative,
    fdrAlpha: options.fdrAlpha,
    continuityCorrection: options.continuityCorrection,
  });

  const pruning = pruneCollinearDescriptors(X, options);

  return {
    correlation,
    vif: pruning.initialVif,
    pruning,
  };
}
