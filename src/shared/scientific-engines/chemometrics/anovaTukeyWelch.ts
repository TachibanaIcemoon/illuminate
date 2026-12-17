/**
 * One-Way & Welch Heteroscedastic ANOVA + Pairwise Post-Hoc Engine
 *
 * Pure deterministic TypeScript implementation of:
 * - Lanczos log-gamma & Modified Lentz regularized incomplete beta function I_x(a, b)
 * - Exact F-distribution & Student-t survival functions and quantiles
 * - Exact Studentized Range distribution Q(k, df) survival function & quantiles via
 *   saddle-point centered Gauss-Legendre quadrature
 * - Classic homoscedastic One-Way ANOVA (F, exact p-value, eta^2, omega^2, Cohen's f)
 * - Welch's heteroscedastic One-Way ANOVA (F', fractional Welch df2, exact p-value)
 * - Brown-Forsythe median-centered variance homogeneity diagnostic
 * - Tukey-Kramer and Games-Howell simultaneous pairwise post-hoc comparisons
 */

export interface AnovaGroupInput {
  /** Group, treatment, catalyst, or laboratory identifier */
  name: string;
  /** Replicate observations (at least 2 finite values per group) */
  values: readonly number[];
}

export interface AnovaEngineOptions {
  /** Family-wise Type I significance level alpha in (0, 1). Default: 0.05 */
  alpha?: number;
}

export interface AnovaGroupSummary {
  name: string;
  n: number;
  mean: number;
  variance: number;
  sd: number;
  sem: number;
  min: number;
  max: number;
  ciLower: number;
  ciUpper: number;
}

export interface OneWayAnovaResult {
  k: number;
  totalN: number;
  grandMean: number;
  ssBetween: number;
  ssWithin: number;
  ssTotal: number;
  dfBetween: number;
  dfWithin: number;
  dfTotal: number;
  msBetween: number;
  msWithin: number;
  fStatistic: number;
  fCritical: number;
  pValue: number;
  alpha: number;
  significant: boolean;
  /** Proportion of total variance explained: SS_between / SS_total */
  eta2: number;
  /** Unbiased Hays/Kirk population variance-accounted-for estimator */
  omega2: number;
  /** Non-negative truncated omega^2: max(0, omega2) */
  omega2Clamped: number;
  /** Cohen's f effect size: sqrt(eta2 / (1 - eta2)) */
  cohensF: number;
}

export interface WelchAnovaResult {
  k: number;
  totalN: number;
  weightedGrandMean: number;
  lambdaFactor: number;
  dfBetween: number;
  dfWithin: number;
  fPrime: number;
  fCritical: number;
  pValue: number;
  alpha: number;
  significant: boolean;
}

export interface BrownForsytheHomogeneityResult {
  fStatistic: number;
  dfBetween: number;
  dfWithin: number;
  pValue: number;
  maxToMinVarianceRatio: number;
  alpha: number;
  heteroscedastic: boolean;
}

export interface PairwiseComparisonResult {
  method: "tukey-kramer" | "games-howell";
  groupA: string;
  groupB: string;
  nA: number;
  nB: number;
  meanA: number;
  meanB: number;
  /** Difference of sample means: meanA - meanB */
  meanDiff: number;
  /** Standard error of (meanA - meanB) */
  seDiff: number;
  /** Studentized range scale factor: seDiff / sqrt(2) */
  seStudentized: number;
  /** Studentized range test statistic q = |meanDiff| / seStudentized = sqrt(2) * |tStatistic| */
  qStatistic: number;
  /** Signed two-sample t-ratio: meanDiff / seDiff */
  tStatistic: number;
  /** Error degrees of freedom (N - k for Tukey-Kramer; Welch-Satterthwaite df_ij for Games-Howell) */
  df: number;
  /** Simultaneous critical Studentized range quantile q_{alpha, k, df} */
  qCritical: number;
  /** Family-wise adjusted p-value P(Q_{k, df} >= qStatistic) */
  pAdjusted: number;
  /** Simultaneous (1 - alpha) confidence interval lower bound for (meanA - meanB) */
  ciLower: number;
  /** Simultaneous (1 - alpha) confidence interval upper bound for (meanA - meanB) */
  ciUpper: number;
  alpha: number;
  significant: boolean;
}

export interface AnovaPostHocReport {
  alpha: number;
  groups: AnovaGroupSummary[];
  homogeneity: BrownForsytheHomogeneityResult;
  classicAnova: OneWayAnovaResult;
  welchAnova: WelchAnovaResult | null;
  tukeyKramer: PairwiseComparisonResult[];
  gamesHowell: PairwiseComparisonResult[] | null;
  recommendedOmnibus: "classic-anova" | "welch-anova";
  recommendedPostHoc: "tukey-kramer" | "games-howell";
}

// ============================================================================
// Special Mathematical Functions & Quadrature Tables
// ============================================================================

const LOG_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const INV_SQRT_PI = 1 / Math.sqrt(Math.PI);
const FPMIN = 1e-300;

const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
] as const;

/**
 * Natural logarithm of the Gamma function ln(Gamma(z)) for z > 0.
 * Uses the 9-term g=7 Lanczos approximation with reflection for z < 0.5.
 */
export function logGamma(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    throw new RangeError(`logGamma requires finite z > 0, got ${z}`);
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i]! / (zm1 + i);
  }
  const t = zm1 + LANCZOS_G + 0.5;
  return LOG_SQRT_2PI + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Natural logarithm of the Beta function ln(B(a, b)) = ln(Gamma(a)) + ln(Gamma(b)) - ln(Gamma(a + b)).
 */
export function logBeta(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    throw new RangeError(`logBeta requires a > 0 and b > 0, got a=${a}, b=${b}`);
  }
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const maxIter = 500;
  const eps = 1e-15;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;

    // Even recurrence step
    const aaEven = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aaEven * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aaEven / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    // Odd recurrence step
    const aaOdd = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aaOdd * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aaOdd / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) <= eps) {
      break;
    }
  }
  return h;
}

/**
 * Regularized incomplete beta function I_x(a, b) for x in [0, 1] and a, b > 0.
 * Uses symmetry splitting around (a + 1) / (a + b + 2) with Modified Lentz continued fraction.
 */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new RangeError(`regularizedIncompleteBeta requires x in [0, 1], got ${x}`);
  }
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    throw new RangeError(
      `regularizedIncompleteBeta requires a > 0 and b > 0, got a=${a}, b=${b}`,
    );
  }
  if (x === 0) return 0;
  if (x === 1) return 1;

  const logPrefactor = a * Math.log(x) + b * Math.log(1 - x) - logBeta(a, b);
  const prefactor = logPrefactor < -745 ? 0 : Math.exp(logPrefactor);

  if (x < (a + 1) / (a + b + 2)) {
    const val = (prefactor * betaContinuedFraction(x, a, b)) / a;
    return Math.min(1, Math.max(0, val));
  }
  const complement = (prefactor * betaContinuedFraction(1 - x, b, a)) / b;
  return Math.min(1, Math.max(0, 1 - complement));
}

/**
 * Exact error function erf(x) for |x| <= 2 via positive-term Kummer/confluent series.
 */
function erfSmall(x: number): number {
  if (x === 0) return 0;
  const twoX2 = 2 * x * x;
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 60; n++) {
    term *= twoX2 / (2 * n + 1);
    sum += term;
    if (term <= sum * 1e-16) break;
  }
  return 2 * x * INV_SQRT_PI * Math.exp(-x * x) * sum;
}

/**
 * Exact complementary error function erfc(x) for x >= 0.
 * Combines positive-term series for x <= 2 and Legendre/Laplace Modified Lentz CF for x > 2.
 */
function erfcPositive(x: number): number {
  if (x === 0) return 1;
  if (x <= 2) {
    return 1 - erfSmall(x);
  }
  if (x > 27) {
    return 0;
  }
  const z = x * x;
  let b0 = z + 0.5;
  let c = b0;
  let d = 1 / b0;
  let h = d;
  for (let m = 1; m <= 100; m++) {
    const an = -m * (m - 0.5);
    b0 += 2;
    d = b0 + an * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b0 + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) <= 1e-15) break;
  }
  return x * INV_SQRT_PI * Math.exp(-z) * h;
}

function normalPdf(x: number): number {
  return x > 38 || x < -38 ? 0 : INV_SQRT_2PI * Math.exp(-0.5 * x * x);
}

/**
 * Tail-accurate standard normal cumulative distribution function Phi(x).
 * Preserves full relative precision deep in the negative tail (x << 0).
 */
function normalCdf(x: number): number {
  if (x >= 0) {
    return x <= 2 * Math.SQRT2
      ? 0.5 * (1 + erfSmall(x * Math.SQRT1_2))
      : 1 - 0.5 * erfcPositive(x * Math.SQRT1_2);
  }
  const absScaled = -x * Math.SQRT1_2;
  return absScaled <= 2 ? 0.5 * (1 - erfSmall(absScaled)) : 0.5 * erfcPositive(absScaled);
}

/**
 * Difference Phi(b) - Phi(a) for b >= a without catastrophic cancellation.
 */
function normalCdfInterval(a: number, b: number): number {
  if (b <= a) return 0;
  if (a >= 0) {
    return 0.5 * (erfcPositive(a * Math.SQRT1_2) - erfcPositive(b * Math.SQRT1_2));
  }
  if (b <= 0) {
    return 0.5 * (erfcPositive(-b * Math.SQRT1_2) - erfcPositive(-a * Math.SQRT1_2));
  }
  return normalCdf(b) - normalCdf(a);
}

interface GaussLegendreRule {
  readonly nodes: Float64Array;
  readonly weights: Float64Array;
}

function buildGaussLegendreRule(n: number): GaussLegendreRule {
  const nodes = new Float64Array(n);
  const weights = new Float64Array(n);
  const half = Math.floor((n + 1) / 2);

  for (let i = 0; i < half; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let pp = 0;
    for (let iter = 0; iter < 30; iter++) {
      let p1 = 1;
      let p2 = 0;
      for (let j = 1; j <= n; j++) {
        const p3 = p2;
        p2 = p1;
        p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j;
      }
      pp = (n * (z * p1 - p2)) / (z * z - 1);
      const zPrev = z;
      z = zPrev - p1 / pp;
      if (Math.abs(z - zPrev) <= 1e-15) break;
    }
    const weight = 2 / ((1 - z * z) * pp * pp);
    nodes[i] = -z;
    nodes[n - 1 - i] = z;
    weights[i] = weight;
    weights[n - 1 - i] = weight;
  }

  return { nodes, weights };
}

const GL_32 = buildGaussLegendreRule(32);
const GL_24 = buildGaussLegendreRule(24);

// ============================================================================
// Exact F, t, and Studentized Range Distributions
// ============================================================================

/**
 * Exact upper-tail p-value P(F_{df1, df2} >= fStat) via regularized incomplete beta function.
 * Supports integer and non-integer degrees of freedom (e.g. Welch ANOVA df2).
 */
export function fDistributionPValue(fStat: number, df1: number, df2: number): number {
  if (!Number.isFinite(df1) || !Number.isFinite(df2) || df1 <= 0 || df2 <= 0) {
    throw new RangeError(`fDistributionPValue requires df1 > 0 and df2 > 0, got (${df1}, ${df2})`);
  }
  if (Number.isNaN(fStat)) {
    throw new RangeError("fDistributionPValue received NaN fStat");
  }
  if (fStat <= 0) return 1;
  if (!Number.isFinite(fStat)) return 0;

  const x = df2 / (df2 + df1 * fStat);
  return regularizedIncompleteBeta(x, 0.5 * df2, 0.5 * df1);
}

/**
 * Inverse CDF (lower-tail quantile) of the F(df1, df2) distribution for p in (0, 1).
 * E.g., critical value at significance alpha is fDistributionQuantile(1 - alpha, df1, df2).
 */
export function fDistributionQuantile(p: number, df1: number, df2: number): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    throw new RangeError(`fDistributionQuantile requires p in (0, 1), got ${p}`);
  }
  if (!Number.isFinite(df1) || !Number.isFinite(df2) || df1 <= 0 || df2 <= 0) {
    throw new RangeError(
      `fDistributionQuantile requires df1 > 0 and df2 > 0, got (${df1}, ${df2})`,
    );
  }
  const targetUpper = 1 - p;
  let lo = 0;
  let hi = 1;
  while (fDistributionPValue(hi, df1, df2) > targetUpper && hi < 1e150) {
    lo = hi;
    hi *= 2;
  }

  for (let iter = 0; iter < 90; iter++) {
    const mid = 0.5 * (lo + hi);
    if (hi - lo <= 1e-13 * Math.max(1, mid)) {
      return mid;
    }
    const pUpper = fDistributionPValue(mid, df1, df2);
    if (pUpper > targetUpper) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

function tTwoSidedCritical(alpha: number, df: number): number {
  return Math.sqrt(fDistributionQuantile(1 - alpha, 1, df));
}

/**
 * Survival function P(W_k >= w) of the range W_k of k i.i.d. N(0, 1) variables (df = Infinity).
 * Computed via cancellation-free saddle-point centered 32-point Gauss-Legendre quadrature.
 */
function normalRangeSurvival(w: number, k: number): number {
  if (w <= 0) return 1;
  if (k === 2) {
    return erfcPositive(0.5 * w);
  }
  if (w > 76) return 0;

  const halfW = 0.5 * w;
  const halfSpan = 9;
  const { nodes, weights } = GL_32;
  let integral = 0;

  for (let i = 0; i < nodes.length; i++) {
    const u = halfSpan * nodes[i]!;
    const z = u - halfW;
    const phiZ = normalPdf(z);
    if (phiZ === 0) continue;

    // A = 1 - Phi(z) = Phi(-z) = Phi(w/2 - u)
    // B = 1 - Phi(z + w) = Phi(-z - w) = Phi(-w/2 - u)
    const capA = normalCdf(halfW - u);
    const capB = normalCdf(-halfW - u);
    if (capB === 0) continue;

    // A - B = Phi(u + w/2) - Phi(u - w/2) >= 0
    const diffAB = normalCdfInterval(u - halfW, u + halfW);

    // Exact positive factorization: A^(k-1) - (A - B)^(k-1) = B * sum_{r=0}^{k-2} A^(k-2-r)*(A-B)^r
    const m = k - 1;
    let polySum = 0;
    let powA = 1;
    const powDiffArr = new Float64Array(m);
    powDiffArr[0] = 1;
    for (let r = 1; r < m; r++) {
      powDiffArr[r] = powDiffArr[r - 1]! * diffAB;
    }
    for (let r = m - 1; r >= 0; r--) {
      polySum += powA * powDiffArr[r]!;
      powA *= capA;
    }

    integral += weights[i]! * phiZ * capB * polySum;
  }

  const survival = k * halfSpan * integral;
  return Math.min(1, Math.max(0, survival));
}

function logChiScaleDensity(s: number, df: number, logNormConst: number): number {
  if (s <= 0) return Number.NEGATIVE_INFINITY;
  return logNormConst + (df - 1) * Math.log(s) - 0.5 * df * s * s;
}

/**
 * Exact upper-tail p-value P(Q_{k, df} >= q) for the Studentized Range distribution
 * with k >= 2 groups and arbitrary real error degrees of freedom df > 0 (or Infinity).
 */
export function studentizedRangePValue(q: number, k: number, df: number): number {
  if (!Number.isInteger(k) || k < 2) {
    throw new RangeError(`studentizedRangePValue requires integer k >= 2, got ${k}`);
  }
  if (Number.isNaN(df) || df <= 0) {
    throw new RangeError(`studentizedRangePValue requires df > 0, got ${df}`);
  }
  if (Number.isNaN(q)) {
    throw new RangeError("studentizedRangePValue received NaN q");
  }
  if (q <= 0) return 1;
  if (!Number.isFinite(q)) return 0;

  if (!Number.isFinite(df) || df > 1e5) {
    return normalRangeSurvival(q, k);
  }
  if (k === 2) {
    return fDistributionPValue(0.5 * q * q, 1, df);
  }

  const logNormConst = Math.LN2 + 0.5 * df * Math.log(0.5 * df) - logGamma(0.5 * df);

  // Joint mode & width of S_W(q*s; k) * f_S(s; df) ~ s^(df-1) * exp(-(df/2 + q^2/4)*s^2)
  const sJointMode = df > 1 ? Math.sqrt((df - 1) / (df + 0.5 * q * q)) : 0;
  const sigmaJoint = 1 / Math.sqrt(2 * df + q * q);
  const sDensityMode = df > 1 ? Math.sqrt((df - 1) / df) : 0;
  const sigmaDensity = 1 / Math.sqrt(2 * df);

  const a1 = Math.max(0, sJointMode - 12 * sigmaJoint);
  const b1 = sJointMode + 4 * sigmaJoint;
  const b2 = Math.max(sJointMode + 16 * sigmaJoint, sDensityMode + 10 * sigmaDensity);

  const integrateSegment = (left: number, right: number): number => {
    if (right <= left) return 0;
    const mid = 0.5 * (left + right);
    const half = 0.5 * (right - left);
    const { nodes, weights } = GL_24;
    let acc = 0;
    for (let i = 0; i < nodes.length; i++) {
      const s = mid + half * nodes[i]!;
      if (s <= 0) continue;
      const logFs = logChiScaleDensity(s, df, logNormConst);
      if (logFs < -740) continue;
      const sw = normalRangeSurvival(q * s, k);
      if (sw === 0) continue;
      acc += weights[i]! * Math.exp(logFs) * sw;
    }
    return half * acc;
  };

  const pVal = integrateSegment(a1, b1) + integrateSegment(b1, b2);
  return Math.min(1, Math.max(0, pVal));
}

/**
 * Upper-tail critical value q_{alpha, k, df} of the Studentized Range distribution
 * satisfying P(Q_{k, df} >= q_{alpha, k, df}) = alpha.
 */
export function studentizedRangeQuantile(alpha: number, k: number, df: number): number {
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError(`studentizedRangeQuantile requires alpha in (0, 1), got ${alpha}`);
  }
  if (!Number.isInteger(k) || k < 2) {
    throw new RangeError(`studentizedRangeQuantile requires integer k >= 2, got ${k}`);
  }
  if (Number.isNaN(df) || df <= 0) {
    throw new RangeError(`studentizedRangeQuantile requires df > 0, got ${df}`);
  }

  if (k === 2) {
    if (!Number.isFinite(df) || df > 1e7) {
      // Exact normal inverse via bisection on erfc(0.5 * q) = alpha
      let loN = 0;
      let hiN = 4;
      while (erfcPositive(0.5 * hiN) > alpha) hiN *= 2;
      for (let iter = 0; iter < 80; iter++) {
        const mid = 0.5 * (loN + hiN);
        if (erfcPositive(0.5 * mid) > alpha) loN = mid;
        else hiN = mid;
      }
      return 0.5 * (loN + hiN);
    }
    return Math.SQRT2 * tTwoSidedCritical(alpha, df);
  }

  // Exact analytical bounds from stochastic dominance (k >= 2) and Boole/Bonferroni union bound
  const effDf = !Number.isFinite(df) || df > 1e7 ? 1e7 : df;
  let lo = Math.SQRT2 * tTwoSidedCritical(alpha, effDf);
  const bonferroniAlpha = (2 * alpha) / (k * (k - 1));
  let hi =
    bonferroniAlpha < 1
      ? Math.SQRT2 * tTwoSidedCritical(bonferroniAlpha, effDf)
      : lo * 2 + 2;

  while (studentizedRangePValue(lo, k, df) < alpha && lo > 1e-12) {
    hi = lo;
    lo *= 0.5;
  }
  while (studentizedRangePValue(hi, k, df) > alpha) {
    lo = hi;
    hi *= 2;
  }

  // Safeguarded secant-bisection in log-probability space for rapid superlinear convergence
  const targetLog = Math.log(alpha);
  let fLo = Math.log(Math.max(FPMIN, studentizedRangePValue(lo, k, df))) - targetLog;
  let fHi = Math.log(Math.max(FPMIN, studentizedRangePValue(hi, k, df))) - targetLog;

  for (let iter = 0; iter < 60; iter++) {
    if (hi - lo <= 1e-11 * Math.max(1, hi)) {
      return 0.5 * (lo + hi);
    }

    let candidate = 0.5 * (lo + hi);
    if (Math.abs(fHi - fLo) > 1e-14 && Number.isFinite(fLo) && Number.isFinite(fHi)) {
      const secant = lo - (fLo * (hi - lo)) / (fHi - fLo);
      const margin = 0.1 * (hi - lo);
      if (secant > lo + margin && secant < hi - margin) {
        candidate = secant;
      }
    }

    const pCand = studentizedRangePValue(candidate, k, df);
    const fCand = Math.log(Math.max(FPMIN, pCand)) - targetLog;
    if (Math.abs(fCand) <= 1e-12) {
      return candidate;
    }
    if (fCand > 0) {
      lo = candidate;
      fLo = fCand;
    } else {
      hi = candidate;
      fHi = fCand;
    }
  }

  return 0.5 * (lo + hi);
}

// ============================================================================
// Validation & Compensated Summary Statistics
// ============================================================================

interface InternalGroupStats {
  readonly name: string;
  readonly values: readonly number[];
  readonly n: number;
  readonly mean: number;
  readonly ss: number;
  readonly variance: number;
  readonly sd: number;
  readonly sem: number;
  readonly min: number;
  readonly max: number;
}

function validateAlpha(alpha: number | undefined): number {
  const resolved = alpha ?? 0.05;
  if (!Number.isFinite(resolved) || resolved <= 0 || resolved >= 1) {
    throw new RangeError(`Significance level alpha must be in (0, 1), got ${resolved}`);
  }
  return resolved;
}

function computeInternalGroupStats(groups: readonly AnovaGroupInput[]): InternalGroupStats[] {
  if (!Array.isArray(groups) || groups.length < 2) {
    throw new RangeError(
      `ANOVA requires at least 2 groups, got ${Array.isArray(groups) ? groups.length : 0}`,
    );
  }

  return groups.map((group, idx) => {
    const trimmedName = typeof group.name === "string" ? group.name.trim() : "";
    const name = trimmedName.length > 0 ? trimmedName : `Group_${idx + 1}`;
    const values = group.values;

    if (!Array.isArray(values) || values.length < 2) {
      throw new RangeError(
        `Group "${name}" must contain at least 2 replicate observations, got ${
          Array.isArray(values) ? values.length : 0
        }`,
      );
    }

    const n = values.length;
    let sum = 0;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;

    for (let j = 0; j < n; j++) {
      const v = values[j]!;
      if (!Number.isFinite(v)) {
        throw new RangeError(`Group "${name}" contains non-finite value at index ${j}: ${v}`);
      }
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }

    const mean = sum / n;

    // Corrected two-pass sum of squares (Chan, Golub & LeVeque 1983) for shift invariance
    let sumSqDev = 0;
    let sumDev = 0;
    for (let j = 0; j < n; j++) {
      const dev = values[j]! - mean;
      sumSqDev += dev * dev;
      sumDev += dev;
    }
    const ss = Math.max(0, sumSqDev - (sumDev * sumDev) / n);
    const variance = ss / (n - 1);
    const sd = Math.sqrt(variance);
    const sem = sd / Math.sqrt(n);

    return {
      name,
      values,
      n,
      mean,
      ss,
      variance,
      sd,
      sem,
      min,
      max,
    };
  });
}

/**
 * Computes descriptive statistics and exact (1 - alpha) Student-t confidence intervals for each group.
 */
export function summarizeAnovaGroups(
  groups: readonly AnovaGroupInput[],
  alpha = 0.05,
): AnovaGroupSummary[] {
  const validAlpha = validateAlpha(alpha);
  const stats = computeInternalGroupStats(groups);

  return stats.map((g) => {
    const tCrit = tTwoSidedCritical(validAlpha, g.n - 1);
    const halfWidth = tCrit * g.sem;
    return {
      name: g.name,
      n: g.n,
      mean: g.mean,
      variance: g.variance,
      sd: g.sd,
      sem: g.sem,
      min: g.min,
      max: g.max,
      ciLower: g.mean - halfWidth,
      ciUpper: g.mean + halfWidth,
    };
  });
}

// ============================================================================
// Omnibus Tests: Classic One-Way ANOVA, Welch ANOVA & Brown-Forsythe
// ============================================================================

/**
 * Classic homoscedastic One-Way ANOVA with exact incomplete-beta p-value
 * and eta^2, omega^2, and Cohen's f effect sizes.
 */
export function computeOneWayAnova(
  groups: readonly AnovaGroupInput[],
  options?: AnovaEngineOptions,
): OneWayAnovaResult {
  const alpha = validateAlpha(options?.alpha);
  const stats = computeInternalGroupStats(groups);
  const k = stats.length;

  let totalN = 0;
  let weightedSum = 0;
  let ssWithin = 0;

  for (const g of stats) {
    totalN += g.n;
    weightedSum += g.n * g.mean;
    ssWithin += g.ss;
  }

  const grandMean = weightedSum / totalN;
  let ssBetween = 0;
  for (const g of stats) {
    const diff = g.mean - grandMean;
    ssBetween += g.n * diff * diff;
  }
  const ssTotal = ssBetween + ssWithin;

  const dfBetween = k - 1;
  const dfWithin = totalN - k;
  const dfTotal = totalN - 1;

  const msBetween = ssBetween / dfBetween;
  const msWithin = ssWithin / dfWithin;

  let fStatistic: number;
  let pValue: number;
  if (msWithin === 0) {
    if (msBetween === 0) {
      fStatistic = 0;
      pValue = 1;
    } else {
      fStatistic = Number.POSITIVE_INFINITY;
      pValue = 0;
    }
  } else {
    fStatistic = msBetween / msWithin;
    pValue = fDistributionPValue(fStatistic, dfBetween, dfWithin);
  }

  const fCritical = fDistributionQuantile(1 - alpha, dfBetween, dfWithin);

  const eta2 = ssTotal === 0 ? 0 : ssBetween / ssTotal;
  const omega2Denominator = ssTotal + msWithin;
  const omega2 =
    omega2Denominator === 0 ? 0 : (ssBetween - dfBetween * msWithin) / omega2Denominator;
  const omega2Clamped = Math.max(0, omega2);
  const cohensF = eta2 >= 1 ? Number.POSITIVE_INFINITY : Math.sqrt(eta2 / Math.max(0, 1 - eta2));

  return {
    k,
    totalN,
    grandMean,
    ssBetween,
    ssWithin,
    ssTotal,
    dfBetween,
    dfWithin,
    dfTotal,
    msBetween,
    msWithin,
    fStatistic,
    fCritical,
    pValue,
    alpha,
    significant: pValue < alpha,
    eta2,
    omega2,
    omega2Clamped,
    cohensF,
  };
}

/**
 * Welch's (1951) heteroscedastic One-Way ANOVA F' test for unequal group variances.
 * At k = 2, F' and dfWithin reduce identically to Welch's two-sample t^2 and Welch-Satterthwaite df.
 */
export function computeWelchAnova(
  groups: readonly AnovaGroupInput[],
  options?: AnovaEngineOptions,
): WelchAnovaResult {
  const alpha = validateAlpha(options?.alpha);
  const stats = computeInternalGroupStats(groups);
  const k = stats.length;

  let totalN = 0;
  let sumWeights = 0;
  const weights = new Float64Array(k);

  for (let i = 0; i < k; i++) {
    const g = stats[i]!;
    if (g.variance <= 0) {
      throw new RangeError(
        `Group "${g.name}" has zero sample variance; Welch heteroscedastic ANOVA requires positive variance in all groups`,
      );
    }
    totalN += g.n;
    const w = g.n / g.variance;
    weights[i] = w;
    sumWeights += w;
  }

  let weightedGrandMean = 0;
  for (let i = 0; i < k; i++) {
    weightedGrandMean += weights[i]! * stats[i]!.mean;
  }
  weightedGrandMean /= sumWeights;

  let numeratorSum = 0;
  let lambdaFactor = 0;
  for (let i = 0; i < k; i++) {
    const g = stats[i]!;
    const w = weights[i]!;
    const diff = g.mean - weightedGrandMean;
    numeratorSum += w * diff * diff;

    const oneMinusShare = 1 - w / sumWeights;
    lambdaFactor += (oneMinusShare * oneMinusShare) / (g.n - 1);
  }

  const dfBetween = k - 1;
  const dfWithin = (k * k - 1) / (3 * lambdaFactor);
  const denomAdjustment = 1 + ((2 * (k - 2)) / (k * k - 1)) * lambdaFactor;
  const fPrime = numeratorSum / dfBetween / denomAdjustment;
  const pValue = fDistributionPValue(fPrime, dfBetween, dfWithin);
  const fCritical = fDistributionQuantile(1 - alpha, dfBetween, dfWithin);

  return {
    k,
    totalN,
    weightedGrandMean,
    lambdaFactor,
    dfBetween,
    dfWithin,
    fPrime,
    fCritical,
    pValue,
    alpha,
    significant: pValue < alpha,
  };
}

function sampleMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

/**
 * Brown-Forsythe (median-centered Levene) test for homogeneity of group variances.
 */
export function computeBrownForsytheTest(
  groups: readonly AnovaGroupInput[],
  options?: AnovaEngineOptions,
): BrownForsytheHomogeneityResult {
  const alpha = validateAlpha(options?.alpha);
  const stats = computeInternalGroupStats(groups);

  let minVar = Number.POSITIVE_INFINITY;
  let maxVar = 0;
  for (const g of stats) {
    if (g.variance < minVar) minVar = g.variance;
    if (g.variance > maxVar) maxVar = g.variance;
  }
  const maxToMinVarianceRatio =
    minVar === 0 ? (maxVar === 0 ? 1 : Number.POSITIVE_INFINITY) : maxVar / minVar;

  const absDeviationGroups: AnovaGroupInput[] = stats.map((g) => {
    const med = sampleMedian(g.values);
    return {
      name: g.name,
      values: g.values.map((v) => Math.abs(v - med)),
    };
  });

  const bfAnova = computeOneWayAnova(absDeviationGroups, { alpha });

  return {
    fStatistic: bfAnova.fStatistic,
    dfBetween: bfAnova.dfBetween,
    dfWithin: bfAnova.dfWithin,
    pValue: bfAnova.pValue,
    maxToMinVarianceRatio,
    alpha,
    heteroscedastic: bfAnova.pValue < alpha,
  };
}

// ============================================================================
// Pairwise Post-Hoc Comparisons: Tukey-Kramer & Games-Howell
// ============================================================================

/**
 * Tukey-Kramer simultaneous pairwise multiple comparisons (balanced or unbalanced sample sizes)
 * using pooled within-group mean square MS_within and exact Studentized Range Q(k, N - k).
 */
export function computeTukeyKramer(
  groups: readonly AnovaGroupInput[],
  options?: AnovaEngineOptions,
): PairwiseComparisonResult[] {
  const alpha = validateAlpha(options?.alpha);
  const stats = computeInternalGroupStats(groups);
  const k = stats.length;

  let totalN = 0;
  let ssWithin = 0;
  for (const g of stats) {
    totalN += g.n;
    ssWithin += g.ss;
  }

  const dfWithin = totalN - k;
  const msWithin = ssWithin / dfWithin;
  const qCritical = studentizedRangeQuantile(alpha, k, dfWithin);

  const comparisons: PairwiseComparisonResult[] = [];

  for (let i = 0; i < k; i++) {
    const gA = stats[i]!;
    for (let j = i + 1; j < k; j++) {
      const gB = stats[j]!;
      const meanDiff = gA.mean - gB.mean;
      const invSum = 1 / gA.n + 1 / gB.n;
      const seDiff = Math.sqrt(msWithin * invSum);
      const seStudentized = Math.sqrt(0.5 * msWithin * invSum);

      let qStatistic: number;
      let tStatistic: number;
      let pAdjusted: number;

      if (seStudentized === 0) {
        if (meanDiff === 0) {
          qStatistic = 0;
          tStatistic = 0;
          pAdjusted = 1;
        } else {
          qStatistic = Number.POSITIVE_INFINITY;
          tStatistic = meanDiff > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
          pAdjusted = 0;
        }
      } else {
        qStatistic = Math.abs(meanDiff) / seStudentized;
        tStatistic = meanDiff / seDiff;
        pAdjusted = studentizedRangePValue(qStatistic, k, dfWithin);
      }

      const margin = qCritical * seStudentized;

      comparisons.push({
        method: "tukey-kramer",
        groupA: gA.name,
        groupB: gB.name,
        nA: gA.n,
        nB: gB.n,
        meanA: gA.mean,
        meanB: gB.mean,
        meanDiff,
        seDiff,
        seStudentized,
        qStatistic,
        tStatistic,
        df: dfWithin,
        qCritical,
        pAdjusted,
        ciLower: meanDiff - margin,
        ciUpper: meanDiff + margin,
        alpha,
        significant: pAdjusted < alpha,
      });
    }
  }

  return comparisons;
}

/**
 * Games-Howell (1976) simultaneous pairwise multiple comparisons for heteroscedastic groups
 * with unequal variances and unequal sample sizes, using pairwise Welch-Satterthwaite df_ij
 * and exact Studentized Range Q(k, df_ij) p-values & quantiles.
 */
export function computeGamesHowell(
  groups: readonly AnovaGroupInput[],
  options?: AnovaEngineOptions,
): PairwiseComparisonResult[] {
  const alpha = validateAlpha(options?.alpha);
  const stats = computeInternalGroupStats(groups);
  const k = stats.length;

  for (const g of stats) {
    if (g.variance <= 0) {
      throw new RangeError(
        `Group "${g.name}" has zero sample variance; Games-Howell post-hoc test requires positive variance in all groups`,
      );
    }
  }

  const comparisons: PairwiseComparisonResult[] = [];

  for (let i = 0; i < k; i++) {
    const gA = stats[i]!;
    const vA = gA.variance / gA.n;
    for (let j = i + 1; j < k; j++) {
      const gB = stats[j]!;
      const vB = gB.variance / gB.n;

      const meanDiff = gA.mean - gB.mean;
      const varDiff = vA + vB;
      const seDiff = Math.sqrt(varDiff);
      const seStudentized = Math.sqrt(0.5 * varDiff);

      const dfPair =
        (varDiff * varDiff) / ((vA * vA) / (gA.n - 1) + (vB * vB) / (gB.n - 1));

      const qStatistic = Math.abs(meanDiff) / seStudentized;
      const tStatistic = meanDiff / seDiff;
      const qCritical = studentizedRangeQuantile(alpha, k, dfPair);
      const pAdjusted = studentizedRangePValue(qStatistic, k, dfPair);
      const margin = qCritical * seStudentized;

      comparisons.push({
        method: "games-howell",
        groupA: gA.name,
        groupB: gB.name,
        nA: gA.n,
        nB: gB.n,
        meanA: gA.mean,
        meanB: gB.mean,
        meanDiff,
        seDiff,
        seStudentized,
        qStatistic,
        tStatistic,
        df: dfPair,
        qCritical,
        pAdjusted,
        ciLower: meanDiff - margin,
        ciUpper: meanDiff + margin,
        alpha,
        significant: pAdjusted < alpha,
      });
    }
  }

  return comparisons;
}

/**
 * Unified One-Way & Welch Heteroscedastic ANOVA + Tukey-Kramer / Games-Howell Post-Hoc Engine.
 * Evaluates group descriptive summaries, Brown-Forsythe variance homogeneity, classic & Welch
 * omnibus ANOVA tests, and both Tukey-Kramer and Games-Howell pairwise comparisons, automatically
 * recommending the homoscedastic or heteroscedastic branch.
 */
export function analyzeAnovaTukeyWelch(
  groups: readonly AnovaGroupInput[],
  options?: AnovaEngineOptions,
): AnovaPostHocReport {
  const alpha = validateAlpha(options?.alpha);
  const summaries = summarizeAnovaGroups(groups, alpha);
  const homogeneity = computeBrownForsytheTest(groups, { alpha });
  const classicAnova = computeOneWayAnova(groups, { alpha });
  const tukeyKramer = computeTukeyKramer(groups, { alpha });

  const allPositiveVariance = summaries.every((g) => g.variance > 0);
  const welchAnova = allPositiveVariance ? computeWelchAnova(groups, { alpha }) : null;
  const gamesHowell = allPositiveVariance ? computeGamesHowell(groups, { alpha }) : null;

  const useHeteroscedastic = homogeneity.heteroscedastic && allPositiveVariance;

  return {
    alpha,
    groups: summaries,
    homogeneity,
    classicAnova,
    welchAnova,
    tukeyKramer,
    gamesHowell,
    recommendedOmnibus: useHeteroscedastic ? "welch-anova" : "classic-anova",
    recommendedPostHoc: useHeteroscedastic ? "games-howell" : "tukey-kramer",
  };
}
