/**
 * Analytical Replicate Outlier & Horwitz Precision Auditor
 *
 * Pure deterministic chemometrics engine implementing:
 * - Exact Student-t CDF & quantile via regularized incomplete beta function I_x(a, b)
 * - Exact two-sided Grubbs' G outlier test (ISO 5725-2 / ASTM E178, alpha = 0.05 & 0.01 + arbitrary alpha)
 * - Dixon's Q outlier test for n = 3..30 (Rorabacher 1991 / Verma-Quiroz-Ruiz 2006 exact r10 & adaptive r10/r11/r21/r22 + 2D order-statistic p-values)
 * - Robust Median / MAD (Iglewicz-Hoaglin modified z-scores) & Huber Proposal 2 / ISO 13528 Algorithm A M-estimator location and scale
 * - Parametric %RSD, 95% confidence interval, and Horwitz / Thompson HorRat inter-laboratory & intra-laboratory precision acceptability auditor
 */

const MAD_NORMAL_CONSISTENCY = 1.482602218505602; // 1 / Phi^-1(0.75)
const MEAN_ABS_DEV_CONSISTENCY = Math.sqrt(Math.PI / 2); // 1.2533141373155001
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

const LANCZOS_COEFFS: readonly number[] = [
  0.9999999999998099,
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9.984369578019572e-6,
  1.5056327351493116e-7,
];

/**
 * Precomputed 5-decimal exact two-sided Dixon Q critical values for n = 3..30.
 * Derived via high-order 2D Gauss-Legendre integration of Gaussian order statistics
 * (Dixon 1950; Rorabacher 1991 Anal. Chem. 63, 139-146; Verma & Quiroz-Ruiz 2006).
 */
const DIXON_R10_CRIT_ALPHA_05: Readonly<Record<number, number>> = {
  3: 0.97021,
  4: 0.82975,
  5: 0.71024,
  6: 0.62751,
  7: 0.56895,
  8: 0.5256,
  9: 0.4922,
  10: 0.46559,
  11: 0.44384,
  12: 0.42567,
  13: 0.41022,
  14: 0.39689,
  15: 0.38524,
  16: 0.37496,
  17: 0.36579,
  18: 0.35756,
  19: 0.35012,
  20: 0.34334,
  21: 0.33714,
  22: 0.33144,
  23: 0.32617,
  24: 0.32129,
  25: 0.31674,
  26: 0.3125,
  27: 0.30852,
  28: 0.30479,
  29: 0.30128,
  30: 0.29796,
};

const DIXON_R10_CRIT_ALPHA_01: Readonly<Record<number, number>> = {
  3: 0.99397,
  4: 0.92066,
  5: 0.8232,
  6: 0.7427,
  7: 0.68108,
  8: 0.63363,
  9: 0.59627,
  10: 0.56613,
  11: 0.54129,
  12: 0.52043,
  13: 0.50262,
  14: 0.48721,
  15: 0.47372,
  16: 0.46179,
  17: 0.45115,
  18: 0.44158,
  19: 0.43291,
  20: 0.42502,
  21: 0.4178,
  22: 0.41115,
  23: 0.40501,
  24: 0.39931,
  25: 0.394,
  26: 0.38904,
  27: 0.3844,
  28: 0.38003,
  29: 0.37592,
  30: 0.37204,
};

const DIXON_ADAPTIVE_CRIT_ALPHA_05: Readonly<Record<number, number>> = {
  3: 0.97021,
  4: 0.82975,
  5: 0.71024,
  6: 0.62751,
  7: 0.56895,
  8: 0.615,
  9: 0.56995,
  10: 0.53458,
  11: 0.62233,
  12: 0.59213,
  13: 0.56672,
  14: 0.59081,
  15: 0.56859,
  16: 0.54925,
  17: 0.53225,
  18: 0.51718,
  19: 0.5037,
  20: 0.49156,
  21: 0.48057,
  22: 0.47054,
  23: 0.46136,
  24: 0.45292,
  25: 0.44511,
  26: 0.43787,
  27: 0.43113,
  28: 0.42484,
  29: 0.41895,
  30: 0.41342,
};

const DIXON_ADAPTIVE_CRIT_ALPHA_01: Readonly<Record<number, number>> = {
  3: 0.99397,
  4: 0.92066,
  5: 0.8232,
  6: 0.7427,
  7: 0.68108,
  8: 0.72226,
  9: 0.67518,
  10: 0.63721,
  11: 0.70765,
  12: 0.67639,
  13: 0.64973,
  14: 0.67244,
  15: 0.64932,
  16: 0.62904,
  17: 0.61111,
  18: 0.59514,
  19: 0.5808,
  20: 0.56784,
  21: 0.55608,
  22: 0.54533,
  23: 0.53547,
  24: 0.52638,
  25: 0.51796,
  26: 0.51015,
  27: 0.50287,
  28: 0.49607,
  29: 0.48969,
  30: 0.48369,
};

export type OutlierDirection = "high" | "low" | "none";

export type DixonRatioVariant = "r10" | "adaptive";

export type DixonRatioSymbol = "r10" | "r11" | "r21" | "r22";

export type ConcentrationUnit =
  | "mass_fraction"
  | "percent"
  | "permille"
  | "mg/g"
  | "ppm"
  | "mg/kg"
  | "ug/g"
  | "ppb"
  | "ug/kg"
  | "ng/g"
  | "ppt"
  | "ng/kg";

export type HorwitzModel = "horwitz-thompson" | "classic-horwitz";

export type PrecisionContext = "interlab_reproducibility" | "intralab_repeatability";

export type ThompsonRegime =
  | "trace_sub_120ppb"
  | "horwitz_intermediate"
  | "major_above_13_8pct";

export type HorRatClassification =
  | "better_than_expected"
  | "optimal"
  | "marginal_acceptable"
  | "unacceptable";

export interface ReplicatePrecisionSummary {
  n: number;
  mean: number;
  variance: number;
  sd: number;
  sem: number;
  rsdPercent: number;
  min: number;
  max: number;
  range: number;
  ci95Mean: [number, number];
}

export interface GrubbsTestOptions {
  /** Two-sided significance level in (0, 1). Defaults to 0.05. */
  alpha?: number;
}

export interface GrubbsTestResult {
  n: number;
  mean: number;
  sd: number;
  gStatistic: number;
  gMin: number;
  gMax: number;
  alpha: number;
  gCritical: number;
  gCriticalAlpha05: number;
  gCriticalAlpha01: number;
  tCriticalAlpha05: number;
  tCriticalAlpha01: number;
  pValue: number;
  isOutlier: boolean;
  isOutlierAlpha05: boolean;
  isOutlierAlpha01: boolean;
  suspectIndex: number;
  suspectValue: number;
  direction: OutlierDirection;
  cleanedValues: number[];
}

export interface DixonTestOptions {
  /** Two-sided significance level in (0, 1). Defaults to 0.05. */
  alpha?: number;
  /**
   * "r10" uses classic gap/range across n=3..30 (Rorabacher 1991 Table I).
   * "adaptive" selects r10 (3..7), r11 (8..10), r21 (11..13), r22 (14..30) per Dixon (1951) / ASTM E178.
   * Defaults to "r10".
   */
  variant?: DixonRatioVariant;
}

export interface DixonTestResult {
  n: number;
  variant: DixonRatioVariant;
  ratioSymbol: DixonRatioSymbol;
  qStatistic: number;
  qLow: number;
  qHigh: number;
  alpha: number;
  qCritical: number;
  qCriticalAlpha05: number;
  qCriticalAlpha01: number;
  pValue: number;
  isOutlier: boolean;
  isOutlierAlpha05: boolean;
  isOutlierAlpha01: boolean;
  suspectIndex: number;
  suspectValue: number;
  direction: OutlierDirection;
}

export interface HuberMadOptions {
  /** Huber Winsorizing tuning constant k > 0. Defaults to 1.5 (ISO 13528 Algorithm A / H15). */
  tuningConstantK?: number;
  /** Maximum IRLS / Winsorization iterations. Defaults to 100. */
  maxIterations?: number;
  /** Relative/absolute convergence tolerance. Defaults to 1e-10. */
  tolerance?: number;
  /** Threshold on |modified z-score| to flag MAD outliers (Iglewicz & Hoaglin 1993). Defaults to 3.5. */
  madOutlierThreshold?: number;
}

export interface HuberMadResult {
  n: number;
  median: number;
  mad: number;
  madScale: number;
  madRsdPercent: number;
  modifiedZScores: number[];
  madOutlierIndices: number[];
  huberLocation: number;
  huberScale: number;
  huberRsdPercent: number;
  tuningConstantK: number;
  consistencyFactor: number;
  iterations: number;
  converged: boolean;
}

export interface HorwitzPrecisionOptions {
  /** Observed %RSD (%CV), >= 0. */
  observedRsdPercent: number;
  /** Nominal or measured analyte concentration (> 0). */
  concentration: number;
  /** Concentration unit; converted to dimensionless mass fraction C in (0, 1]. Defaults to "mass_fraction". */
  unit?: ConcentrationUnit;
  /** Target precision curve: "horwitz-thompson" (default, AOAC/Codex) or "classic-horwitz". */
  model?: HorwitzModel;
  /** Evaluation context: "interlab_reproducibility" (default, HorRat <= 2.0) or "intralab_repeatability" (HorRat_r <= 1.3). */
  context?: PrecisionContext;
  /** If true, requires HorRat >= acceptableMin (0.5 inter-lab, 0.3 intra-lab) for isAcceptable. Defaults to false. */
  enforceLowerBound?: boolean;
}

export interface HorwitzPrecisionResult {
  massFraction: number;
  observedRsdPercent: number;
  horwitzPrsdRPercent: number;
  thompsonPrsdRPercent: number;
  thompsonRegime: ThompsonRegime;
  targetPrsdRPercent: number;
  predictedRepeatabilityRsdPercent: number;
  horRat: number;
  horRatClassic: number;
  horRatThompson: number;
  context: PrecisionContext;
  acceptableMin: number;
  acceptableMax: number;
  passesUpperLimit: boolean;
  withinAoacRange: boolean;
  isAcceptable: boolean;
  classification: HorRatClassification;
}

export interface ReplicateAuditOptions {
  alpha?: number;
  dixonVariant?: DixonRatioVariant;
  huberK?: number;
  /** Optional explicit analyte concentration for Horwitz/Thompson audit. If omitted but unit is given and mean > 0, mean is used. */
  concentration?: number;
  unit?: ConcentrationUnit;
  horwitzModel?: HorwitzModel;
  precisionContext?: PrecisionContext;
  enforceHorRatLowerBound?: boolean;
}

export interface ReplicateAuditReport {
  parametric: ReplicatePrecisionSummary;
  robust: HuberMadResult;
  grubbs: GrubbsTestResult;
  dixon: DixonTestResult | null;
  consensusOutlierIndices: number[];
  cleanedParametric: ReplicatePrecisionSummary;
  horwitzRaw: HorwitzPrecisionResult | null;
  horwitzRobust: HorwitzPrecisionResult | null;
  recommendation: string;
}

function validateFiniteArray(values: readonly number[], minLength: number, label: string): void {
  if (!Array.isArray(values) || values.length < minLength) {
    throw new RangeError(`${label} requires at least ${minLength} numeric values (got ${values?.length ?? 0}).`);
  }
  for (let i = 0; i < values.length; i++) {
    if (typeof values[i] !== "number" || !Number.isFinite(values[i])) {
      throw new RangeError(`${label} requires all elements to be finite numbers (invalid value at index ${i}).`);
    }
  }
}

function validateAlpha(alpha: number): void {
  if (typeof alpha !== "number" || !Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError(`Significance level alpha must be a finite number strictly between 0 and 1 (got ${alpha}).`);
  }
}

/** Lanczos approximation for ln(Gamma(z)) accurate to ~15 digits for z > 0. */
export function logGamma(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    throw new RangeError(`logGamma requires z > 0 (got ${z}).`);
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let acc = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    acc += LANCZOS_COEFFS[i] / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(acc);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const maxIter = 200;
  const eps = 3e-15;
  const fpMin = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= eps) {
      break;
    }
  }
  return h;
}

/**
 * Regularized incomplete beta function I_x(a, b) for x in [0, 1], a > 0, b > 0.
 */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new RangeError(`regularizedIncompleteBeta requires x in [0, 1] (got ${x}).`);
  }
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
    throw new RangeError(`regularizedIncompleteBeta requires a > 0 and b > 0 (got a=${a}, b=${b}).`);
  }
  if (x === 0) return 0;
  if (x === 1) return 1;

  const lnBeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lnBeta);

  if (x < (a + 1) / (a + b + 2)) {
    return (front * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (front * betaContinuedFraction(1 - x, b, a)) / b;
}

/** Standard normal CDF Phi(z) using Abramowitz-Stegun / high-precision erf. */
function standardNormalCdf(z: number): number {
  if (z <= -38) return 0;
  if (z >= 38) return 1;
  const sign = z < 0 ? -1 : 1;
  const absX = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
    Math.exp(-absX * absX);
  const erfVal = sign * (1 - poly);
  return 0.5 * (1 + erfVal);
}

function standardNormalPdf(z: number): number {
  return INV_SQRT_2PI * Math.exp(-0.5 * z * z);
}

/** Acklam rational approximation for standard normal quantile Phi^-1(p), p in (0, 1). */
function standardNormalQuantile(p: number): number {
  const a1 = -39.69683028665376;
  const a2 = 220.9460984245205;
  const a3 = -275.9285104469687;
  const a4 = 138.357751867269;
  const a5 = -30.66479806614716;
  const a6 = 2.506628277459239;

  const b1 = -54.47609879822406;
  const b2 = 161.5858368580409;
  const b3 = -155.6989798598866;
  const b4 = 66.80131188771972;
  const b5 = -13.28068155288572;

  const c1 = -0.007784894002430293;
  const c2 = -0.3223964580411365;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 0.007784695709041462;
  const d2 = 0.3224671290700398;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
}

/**
 * Exact Student-t cumulative distribution function P(T_df <= t).
 */
export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(df) || df <= 0) {
    throw new RangeError(`studentTCdf requires degrees of freedom df > 0 (got ${df}).`);
  }
  if (Number.isNaN(t)) {
    throw new RangeError("studentTCdf requires t to be a valid number.");
  }
  if (t === Number.NEGATIVE_INFINITY) return 0;
  if (t === Number.POSITIVE_INFINITY) return 1;
  if (t === 0) return 0.5;

  const x = df / (df + t * t);
  const twoTail = regularizedIncompleteBeta(x, 0.5 * df, 0.5);
  return t > 0 ? 1 - 0.5 * twoTail : 0.5 * twoTail;
}

function studentTPdf(t: number, df: number): number {
  const lnCoeff = logGamma(0.5 * (df + 1)) - 0.5 * Math.log(df * Math.PI) - logGamma(0.5 * df);
  return Math.exp(lnCoeff - 0.5 * (df + 1) * Math.log(1 + (t * t) / df));
}

/**
 * Exact Student-t quantile (inverse CDF) for p in (0, 1) and df > 0,
 * solved to double precision (~1e-14) via safeguarded Newton-Raphson.
 */
export function studentTQuantile(p: number, df: number): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    throw new RangeError(`studentTQuantile requires probability p in (0, 1) (got ${p}).`);
  }
  if (!Number.isFinite(df) || df <= 0) {
    throw new RangeError(`studentTQuantile requires degrees of freedom df > 0 (got ${df}).`);
  }
  if (p === 0.5) return 0;
  if (p < 0.5) return -studentTQuantile(1 - p, df);

  // Exact closed forms for df = 1 (Cauchy) and df = 2
  if (df === 1) {
    return Math.tan(Math.PI * (p - 0.5));
  }
  if (df === 2) {
    return (2 * p - 1) / Math.sqrt(2 * p * (1 - p));
  }

  const targetTwoTail = 2 * (1 - p); // We solve I_{df/(df+t^2)}(df/2, 1/2) = targetTwoTail for t > 0
  const z = standardNormalQuantile(p);
  const g1 = (z * z * z + z) / 4;
  const g2 = ((5 * Math.pow(z, 5) + 16 * z * z * z + 3 * z) / 96);
  let guess = Math.max(1e-8, z + g1 / df + g2 / (df * df));

  let lo = 0;
  let hi = Math.max(guess * 2, 1);
  while (regularizedIncompleteBeta(df / (df + hi * hi), 0.5 * df, 0.5) > targetTwoTail) {
    lo = hi;
    hi *= 2;
    if (hi > 1e150) break;
  }

  let t = Math.min(Math.max(guess, lo), hi);
  for (let iter = 0; iter < 60; iter++) {
    const x = df / (df + t * t);
    const twoTail = regularizedIncompleteBeta(x, 0.5 * df, 0.5);
    const err = twoTail - targetTwoTail; // decreasing in t: err > 0 => t too small
    if (Math.abs(err) <= 1e-15 * targetTwoTail) {
      break;
    }
    if (err > 0) {
      lo = t;
    } else {
      hi = t;
    }

    const deriv = -2 * studentTPdf(t, df);
    const nextT = deriv !== 0 ? t - err / deriv : 0.5 * (lo + hi);
    if (nextT > lo && nextT < hi) {
      t = nextT;
    } else {
      t = 0.5 * (lo + hi);
    }
    if (Math.abs(hi - lo) <= 1e-14 * Math.max(1, t)) {
      break;
    }
  }
  return t;
}

function rsdFromMeanSd(mean: number, sd: number): number {
  if (sd === 0) return 0;
  if (mean === 0) return Number.NaN;
  return (sd / Math.abs(mean)) * 100;
}

/**
 * Computes parametric replicate precision metrics (mean, SD, SEM, %RSD, range, exact 95% CI).
 */
export function computeReplicatePrecision(values: readonly number[]): ReplicatePrecisionSummary {
  validateFiniteArray(values, 2, "computeReplicatePrecision");
  const n = values.length;
  let sum = 0;
  let min = values[0];
  let max = values[0];
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  let sqDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sqDiff += d * d;
  }
  const variance = sqDiff / (n - 1);
  const sd = Math.sqrt(variance);
  const sem = sd / Math.sqrt(n);
  const t975 = studentTQuantile(0.975, n - 1);
  const halfWidth = t975 * sem;

  return {
    n,
    mean,
    variance,
    sd,
    sem,
    rsdPercent: rsdFromMeanSd(mean, sd),
    min,
    max,
    range: max - min,
    ci95Mean: [mean - halfWidth, mean + halfWidth],
  };
}

/**
 * Exact two-sided Grubbs critical value G_crit(alpha, n) from Student-t with (n - 2) df:
 *   G_crit = ((n - 1) / sqrt(n)) * sqrt(t^2 / (n - 2 + t^2)), where t = t_{1 - alpha/(2n), n - 2}.
 */
export function grubbsCriticalValue(n: number, alpha = 0.05): number {
  if (!Number.isInteger(n) || n < 3) {
    throw new RangeError(`Grubbs' test requires integer sample size n >= 3 (got ${n}).`);
  }
  validateAlpha(alpha);
  const df = n - 2;
  const tCrit = studentTQuantile(1 - alpha / (2 * n), df);
  const t2 = tCrit * tCrit;
  return ((n - 1) / Math.sqrt(n)) * Math.sqrt(t2 / (df + t2));
}

/**
 * Exact two-sided Grubbs' G test for a single outlier in analytical replicates (n >= 3).
 * Reports G, exact Student-t critical values at alpha=0.05, alpha=0.01, and user alpha,
 * plus exact Bonferroni/Stefansky two-sided p-value and outlier-removed cleaned replicates.
 */
export function grubbsOutlierTest(
  values: readonly number[],
  options: GrubbsTestOptions = {},
): GrubbsTestResult {
  validateFiniteArray(values, 3, "grubbsOutlierTest");
  const alpha = options.alpha ?? 0.05;
  validateAlpha(alpha);

  const n = values.length;
  const df = n - 2;

  let sum = 0;
  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    if (v < values[minIdx]) minIdx = i;
    if (v > values[maxIdx]) maxIdx = i;
  }
  const mean = sum / n;

  let sqDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sqDiff += d * d;
  }
  const sd = Math.sqrt(sqDiff / (n - 1));

  const tCriticalAlpha05 = studentTQuantile(1 - 0.05 / (2 * n), df);
  const tCriticalAlpha01 = studentTQuantile(1 - 0.01 / (2 * n), df);
  const gCriticalAlpha05 =
    ((n - 1) / Math.sqrt(n)) * Math.sqrt((tCriticalAlpha05 * tCriticalAlpha05) / (df + tCriticalAlpha05 * tCriticalAlpha05));
  const gCriticalAlpha01 =
    ((n - 1) / Math.sqrt(n)) * Math.sqrt((tCriticalAlpha01 * tCriticalAlpha01) / (df + tCriticalAlpha01 * tCriticalAlpha01));
  const gCritical =
    alpha === 0.05
      ? gCriticalAlpha05
      : alpha === 0.01
        ? gCriticalAlpha01
        : grubbsCriticalValue(n, alpha);

  if (sd === 0) {
    return {
      n,
      mean,
      sd: 0,
      gStatistic: 0,
      gMin: 0,
      gMax: 0,
      alpha,
      gCritical,
      gCriticalAlpha05,
      gCriticalAlpha01,
      tCriticalAlpha05,
      tCriticalAlpha01,
      pValue: 1,
      isOutlier: false,
      isOutlierAlpha05: false,
      isOutlierAlpha01: false,
      suspectIndex: 0,
      suspectValue: values[0],
      direction: "none",
      cleanedValues: [...values],
    };
  }

  const gMin = (mean - values[minIdx]) / sd;
  const gMax = (values[maxIdx] - mean) / sd;
  const isHigh = gMax >= gMin;
  const gStatistic = isHigh ? gMax : gMin;
  const suspectIndex = isHigh ? maxIdx : minIdx;
  const suspectValue = values[suspectIndex];
  const direction: OutlierDirection = isHigh ? "high" : "low";

  // Invert G = ((n-1)/sqrt(n)) * sqrt(t^2 / (n - 2 + t^2)) for two-sided p-value
  const maxBound = (n - 1) / Math.sqrt(n);
  let pValue: number;
  if (gStatistic >= maxBound) {
    pValue = 0;
  } else {
    const r = (gStatistic * Math.sqrt(n)) / (n - 1);
    const r2 = r * r;
    const t2 = (df * r2) / Math.max(1e-300, 1 - r2);
    const betaArg = df / (df + t2);
    const twoTailT = regularizedIncompleteBeta(betaArg, 0.5 * df, 0.5);
    pValue = Math.min(1, n * twoTailT);
  }

  const isOutlier = gStatistic > gCritical;
  const isOutlierAlpha05 = gStatistic > gCriticalAlpha05;
  const isOutlierAlpha01 = gStatistic > gCriticalAlpha01;
  const cleanedValues = isOutlier
    ? values.filter((_, idx) => idx !== suspectIndex)
    : [...values];

  return {
    n,
    mean,
    sd,
    gStatistic,
    gMin,
    gMax,
    alpha,
    gCritical,
    gCriticalAlpha05,
    gCriticalAlpha01,
    tCriticalAlpha05,
    tCriticalAlpha01,
    pValue,
    isOutlier,
    isOutlierAlpha05,
    isOutlierAlpha01,
    suspectIndex,
    suspectValue,
    direction,
    cleanedValues,
  };
}

interface GaussLegendreRule {
  nodes: Float64Array;
  weights: Float64Array;
}

let cachedGl48: GaussLegendreRule | null = null;

function getGaussLegendre48(): GaussLegendreRule {
  if (cachedGl48 !== null) return cachedGl48;
  const N = 48;
  const nodes = new Float64Array(N);
  const weights = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (N + 0.5));
    let zPrev = 0;
    let pp = 0;
    do {
      let p1 = 1;
      let p2 = 0;
      for (let j = 1; j <= N; j++) {
        const p3 = p2;
        p2 = p1;
        p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j;
      }
      pp = (N * (z * p1 - p2)) / (z * z - 1);
      zPrev = z;
      z = zPrev - p1 / pp;
    } while (Math.abs(z - zPrev) > 1e-15);
    nodes[i] = z;
    weights[i] = 2 / ((1 - z * z) * pp * pp);
  }
  cachedGl48 = { nodes, weights };
  return cachedGl48;
}

function selectDixonIndices(
  n: number,
  variant: DixonRatioVariant,
): { symbol: DixonRatioSymbol; j: number; k: number } {
  if (variant === "r10" || n <= 7) {
    return { symbol: "r10", j: 1, k: 0 };
  }
  if (n <= 10) {
    return { symbol: "r11", j: 1, k: 1 };
  }
  if (n <= 13) {
    return { symbol: "r21", j: 2, k: 1 };
  }
  return { symbol: "r22", j: 2, k: 2 };
}

/**
 * Exact one-tail exceedance probability P(r_{j,k} > q) under i.i.d. N(0, 1) order statistics
 * via closed-form outermost tail reduction + rescaled 2D Gauss-Legendre quadrature (Dixon 1950).
 */
function dixonOneTailProbability(n: number, j: number, k: number, q: number): number {
  if (q <= 0) return 1;
  if (q >= 1) return 0;

  if (n === 3 && j === 1 && k === 0) {
    return 1.5 - (3 / Math.PI) * Math.atan((1 + q) / (Math.sqrt(3) * (1 - q)));
  }

  const gl = getGaussLegendre48();
  const lowerX = -8.5;
  const upperX = 8.5;
  const sMax = 18.5;
  const m = n - j - k - 2;

  let logComb = 0;
  for (let i = 2; i <= n; i++) logComb += Math.log(i);
  for (let i = 2; i <= k; i++) logComb -= Math.log(i);
  for (let i = 2; i <= m; i++) logComb -= Math.log(i);
  for (let i = 2; i <= j; i++) logComb -= Math.log(i);
  const comb = Math.exp(logComb);

  const halfX = 0.5 * (upperX - lowerX);
  const midX = 0.5 * (upperX + lowerX);
  const halfS = 0.5 * sMax;
  const midS = 0.5 * sMax;
  const oneMinusQ = 1 - q;

  let outerSum = 0;
  for (let a = 0; a < gl.nodes.length; a++) {
    const x1 = midX + halfX * gl.nodes[a];
    const phi1 = standardNormalPdf(x1);
    const u1 = standardNormalCdf(x1);
    const u1Pow = k === 0 ? 1 : Math.pow(u1, k);

    let innerSum = 0;
    for (let b = 0; b < gl.nodes.length; b++) {
      const s = midS + halfS * gl.nodes[b];
      const x2 = x1 + oneMinusQ * s;
      const phi2 = standardNormalPdf(x2);
      const u2 = standardNormalCdf(x2);
      const u3Star = standardNormalCdf(x1 + s);

      const remAll = Math.max(0, 1 - u2);
      const remBelow = Math.max(0, u3Star - u2);
      const tailDiff =
        j === 1
          ? Math.max(0, remAll - remBelow)
          : Math.max(0, remAll * remAll - remBelow * remBelow);

      const midGapPow = m === 0 ? 1 : Math.pow(Math.max(0, u2 - u1), m);
      innerSum += gl.weights[b] * phi2 * midGapPow * tailDiff;
    }
    outerSum += gl.weights[a] * phi1 * u1Pow * oneMinusQ * halfS * innerSum;
  }

  return Math.min(1, Math.max(0, comb * halfX * outerSum));
}

/**
 * Returns the two-sided Dixon Q critical value for n in [3, 30].
 * Uses O(1) exact precomputed 5-decimal tables at alpha = 0.05 and 0.01,
 * and bisection over the exact 2D order-statistic integral for any custom alpha in (0, 1).
 */
export function dixonCriticalValue(
  n: number,
  alpha = 0.05,
  variant: DixonRatioVariant = "r10",
): number {
  if (!Number.isInteger(n) || n < 3 || n > 30) {
    throw new RangeError(`Dixon's Q test requires integer sample size n between 3 and 30 (got ${n}).`);
  }
  validateAlpha(alpha);

  if (Math.abs(alpha - 0.05) < 1e-12) {
    return variant === "adaptive" ? DIXON_ADAPTIVE_CRIT_ALPHA_05[n] : DIXON_R10_CRIT_ALPHA_05[n];
  }
  if (Math.abs(alpha - 0.01) < 1e-12) {
    return variant === "adaptive" ? DIXON_ADAPTIVE_CRIT_ALPHA_01[n] : DIXON_R10_CRIT_ALPHA_01[n];
  }

  const { j, k } = selectDixonIndices(n, variant);
  if (n === 3 && j === 1 && k === 0) {
    const tanArg = Math.tan((Math.PI / 3) * (1.5 - 0.5 * alpha));
    const ratio = Math.sqrt(3) * tanArg;
    return (ratio - 1) / (ratio + 1);
  }

  const targetOneTail = 0.5 * alpha;
  let lo = 0.01;
  let hi = 0.99999;
  for (let iter = 0; iter < 42; iter++) {
    const mid = 0.5 * (lo + hi);
    if (dixonOneTailProbability(n, j, k, mid) > targetOneTail) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Dixon's Q test for single extreme outlier rejection in analytical replicates (n = 3..30).
 */
export function dixonQTest(
  values: readonly number[],
  options: DixonTestOptions = {},
): DixonTestResult {
  if (!Array.isArray(values) || values.length < 3 || values.length > 30) {
    throw new RangeError(
      `Dixon's Q test requires sample size n between 3 and 30 (got ${values?.length ?? 0}).`,
    );
  }
  validateFiniteArray(values, 3, "dixonQTest");

  const n = values.length;
  const alpha = options.alpha ?? 0.05;
  validateAlpha(alpha);
  const variant: DixonRatioVariant = options.variant ?? "r10";
  const { symbol: ratioSymbol, j, k } = selectDixonIndices(n, variant);

  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((a, b) => a.value - b.value);

  const qCriticalAlpha05 = dixonCriticalValue(n, 0.05, variant);
  const qCriticalAlpha01 = dixonCriticalValue(n, 0.01, variant);
  const qCritical =
    Math.abs(alpha - 0.05) < 1e-12
      ? qCriticalAlpha05
      : Math.abs(alpha - 0.01) < 1e-12
        ? qCriticalAlpha01
        : dixonCriticalValue(n, alpha, variant);

  const totalRange = indexed[n - 1].value - indexed[0].value;
  if (totalRange === 0) {
    return {
      n,
      variant,
      ratioSymbol,
      qStatistic: 0,
      qLow: 0,
      qHigh: 0,
      alpha,
      qCritical,
      qCriticalAlpha05,
      qCriticalAlpha01,
      pValue: 1,
      isOutlier: false,
      isOutlierAlpha05: false,
      isOutlierAlpha01: false,
      suspectIndex: indexed[0].index,
      suspectValue: indexed[0].value,
      direction: "none",
    };
  }

  // r_{j,k}: low = (x_(1+j) - x_(1)) / (x_(n-k) - x_(1)), high = (x_(n) - x_(n-j)) / (x_(n) - x_(1+k))
  // in 0-based indexing:
  const denomLow = indexed[n - 1 - k].value - indexed[0].value;
  const denomHigh = indexed[n - 1].value - indexed[k].value;

  const qLow = denomLow > 0 ? (indexed[j].value - indexed[0].value) / denomLow : 0;
  const qHigh = denomHigh > 0 ? (indexed[n - 1].value - indexed[n - 1 - j].value) / denomHigh : 0;

  const isHigh = qHigh >= qLow;
  const qStatistic = isHigh ? qHigh : qLow;
  const suspectEntry = isHigh ? indexed[n - 1] : indexed[0];
  const direction: OutlierDirection = isHigh ? "high" : "low";

  const pValue = Math.min(1, 2 * dixonOneTailProbability(n, j, k, qStatistic));

  return {
    n,
    variant,
    ratioSymbol,
    qStatistic,
    qLow,
    qHigh,
    alpha,
    qCritical,
    qCriticalAlpha05,
    qCriticalAlpha01,
    pValue,
    isOutlier: qStatistic > qCritical,
    isOutlierAlpha05: qStatistic > qCriticalAlpha05,
    isOutlierAlpha01: qStatistic > qCriticalAlpha01,
    suspectIndex: suspectEntry.index,
    suspectValue: suspectEntry.value,
    direction,
  };
}

function computeMedianFromSorted(sorted: readonly number[]): number {
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Exact Gaussian consistency factor 1 / sqrt(E[psi_k(Z)^2]) for Huber Proposal 2 / ISO 13528 Algorithm A.
 * At k = 1.5, equals 1.1333926557... (rounded to 1.134 in ISO 13528).
 */
export function huberScaleConsistencyFactor(k = 1.5): number {
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError(`Huber tuning constant k must be > 0 (got ${k}).`);
  }
  const phiK = standardNormalPdf(k);
  const cdfK = standardNormalCdf(k);
  const beta = 2 * cdfK - 1 - 2 * k * phiK + 2 * k * k * (1 - cdfK);
  return 1 / Math.sqrt(beta);
}

/**
 * Computes Median, MAD, normal-consistent MAD scale (1.4826 * MAD), Iglewicz-Hoaglin modified z-scores,
 * and Huber Proposal 2 / ISO 13528 Algorithm A robust location & scale M-estimates.
 */
export function computeHuberMadRobustStats(
  values: readonly number[],
  options: HuberMadOptions = {},
): HuberMadResult {
  validateFiniteArray(values, 1, "computeHuberMadRobustStats");
  const tuningConstantK = options.tuningConstantK ?? 1.5;
  const maxIterations = options.maxIterations ?? 100;
  const tolerance = options.tolerance ?? 1e-10;
  const madOutlierThreshold = options.madOutlierThreshold ?? 3.5;

  if (!Number.isFinite(tuningConstantK) || tuningConstantK <= 0) {
    throw new RangeError(`tuningConstantK must be > 0 (got ${tuningConstantK}).`);
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError(`maxIterations must be an integer >= 1 (got ${maxIterations}).`);
  }
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new RangeError(`tolerance must be > 0 (got ${tolerance}).`);
  }

  const n = values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const median = computeMedianFromSorted(sorted);

  const absDevs = values.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = computeMedianFromSorted(absDevs);
  const madScale = MAD_NORMAL_CONSISTENCY * mad;
  const consistencyFactor = huberScaleConsistencyFactor(tuningConstantK);

  const modifiedZScores: number[] = new Array(n);
  const madOutlierIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    const diff = values[i] - median;
    let mz: number;
    if (madScale > 0) {
      mz = diff / madScale;
    } else {
      mz = diff === 0 ? 0 : diff > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    }
    modifiedZScores[i] = mz;
    if (Math.abs(mz) > madOutlierThreshold) {
      madOutlierIndices.push(i);
    }
  }

  if (n === 1 || sorted[n - 1] === sorted[0]) {
    return {
      n,
      median,
      mad: 0,
      madScale: 0,
      madRsdPercent: 0,
      modifiedZScores,
      madOutlierIndices,
      huberLocation: median,
      huberScale: 0,
      huberRsdPercent: 0,
      tuningConstantK,
      consistencyFactor,
      iterations: 0,
      converged: true,
    };
  }

  // Initial robust scale s*: MAD_n if > 0, else normal-consistent mean absolute deviation from median
  let loc = median;
  let scale = madScale;
  if (scale === 0) {
    let sumAbs = 0;
    for (let i = 0; i < n; i++) {
      sumAbs += Math.abs(values[i] - median);
    }
    scale = MEAN_ABS_DEV_CONSISTENCY * (sumAbs / n);
  }

  let converged = false;
  let iterations = 0;
  const winsorized = new Float64Array(n);

  for (let iter = 1; iter <= maxIterations; iter++) {
    iterations = iter;
    const delta = tuningConstantK * scale;
    const lower = loc - delta;
    const upper = loc + delta;

    let sumW = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      const w = v < lower ? lower : v > upper ? upper : v;
      winsorized[i] = w;
      sumW += w;
    }
    const nextLoc = sumW / n;

    let sqW = 0;
    for (let i = 0; i < n; i++) {
      const d = winsorized[i] - nextLoc;
      sqW += d * d;
    }
    const nextScale = consistencyFactor * Math.sqrt(sqW / (n - 1));

    const locStep = Math.abs(nextLoc - loc);
    const scaleStep = Math.abs(nextScale - scale);
    const scaleRef = Math.max(1, Math.abs(loc), scale);

    loc = nextLoc;
    scale = nextScale;

    if (scale === 0 || (locStep <= tolerance * scaleRef && scaleStep <= tolerance * scaleRef)) {
      converged = true;
      break;
    }
  }

  return {
    n,
    median,
    mad,
    madScale,
    madRsdPercent: rsdFromMeanSd(median, madScale),
    modifiedZScores,
    madOutlierIndices,
    huberLocation: loc,
    huberScale: scale,
    huberRsdPercent: rsdFromMeanSd(loc, scale),
    tuningConstantK,
    consistencyFactor,
    iterations,
    converged,
  };
}

/**
 * Converts an analytical analyte concentration to dimensionless mass fraction C (g/g, kg/kg).
 */
export function concentrationToMassFraction(
  concentration: number,
  unit: ConcentrationUnit = "mass_fraction",
): number {
  if (typeof concentration !== "number" || !Number.isFinite(concentration) || concentration <= 0) {
    throw new RangeError(`Analyte concentration must be a finite number > 0 (got ${concentration}).`);
  }

  let factor: number;
  switch (unit) {
    case "mass_fraction":
      factor = 1;
      break;
    case "percent":
      factor = 1e-2;
      break;
    case "permille":
    case "mg/g":
      factor = 1e-3;
      break;
    case "ppm":
    case "mg/kg":
    case "ug/g":
      factor = 1e-6;
      break;
    case "ppb":
    case "ug/kg":
    case "ng/g":
      factor = 1e-9;
      break;
    case "ppt":
    case "ng/kg":
      factor = 1e-12;
      break;
  }

  const massFraction = concentration * factor;
  if (massFraction <= 0 || massFraction > 1) {
    throw new RangeError(
      `Converted dimensionless mass fraction C must lie in (0, 1] (got C=${massFraction} from ${concentration} ${unit}).`,
    );
  }
  return massFraction;
}

/**
 * Evaluates Horwitz (1980) and Thompson (2000) predicted inter-laboratory %RSDR,
 * expected repeatability %RSDr, and AOAC HorRat precision acceptability.
 */
export function evaluateHorwitzPrecision(options: HorwitzPrecisionOptions): HorwitzPrecisionResult {
  const {
    observedRsdPercent,
    concentration,
    unit = "mass_fraction",
    model = "horwitz-thompson",
    context = "interlab_reproducibility",
    enforceLowerBound = false,
  } = options;

  if (
    typeof observedRsdPercent !== "number" ||
    !Number.isFinite(observedRsdPercent) ||
    observedRsdPercent < 0
  ) {
    throw new RangeError(
      `observedRsdPercent must be a finite number >= 0 (got ${observedRsdPercent}).`,
    );
  }

  const massFraction = concentrationToMassFraction(concentration, unit);

  // Classic Horwitz trumpet: PRSD_R(%) = 2^(1 - 0.5 * log10(C))
  const horwitzPrsdRPercent = Math.pow(2, 1 - 0.5 * Math.log10(massFraction));

  // Thompson (2000) Analyst 125, 385-386 3-regime modification:
  //   C < 1.2e-7 (< 120 ppb):          PRSD_R = 22.0%
  //   1.2e-7 <= C <= 0.138:            PRSD_R = 2^(1 - 0.5 * log10(C))
  //   C > 0.138 (> 13.8 wt%):          PRSD_R = 1.0 / sqrt(C) %
  let thompsonPrsdRPercent: number;
  let thompsonRegime: ThompsonRegime;
  if (massFraction < 1.2e-7) {
    thompsonPrsdRPercent = 22.0;
    thompsonRegime = "trace_sub_120ppb";
  } else if (massFraction <= 0.138) {
    thompsonPrsdRPercent = horwitzPrsdRPercent;
    thompsonRegime = "horwitz_intermediate";
  } else {
    thompsonPrsdRPercent = 1.0 / Math.sqrt(massFraction);
    thompsonRegime = "major_above_13_8pct";
  }

  const targetPrsdRPercent =
    model === "classic-horwitz" ? horwitzPrsdRPercent : thompsonPrsdRPercent;
  const predictedRepeatabilityRsdPercent = (2 / 3) * targetPrsdRPercent;

  const horRatClassic = observedRsdPercent / horwitzPrsdRPercent;
  const horRatThompson = observedRsdPercent / thompsonPrsdRPercent;
  const horRat = observedRsdPercent / targetPrsdRPercent;

  const isInterlab = context === "interlab_reproducibility";
  const acceptableMin = isInterlab ? 0.5 : 0.3;
  const acceptableMax = isInterlab ? 2.0 : 1.3;
  const optimalMax = isInterlab ? 1.5 : 1.0;

  const passesUpperLimit = horRat <= acceptableMax;
  const withinAoacRange = horRat >= acceptableMin && horRat <= acceptableMax;
  const isAcceptable = enforceLowerBound ? withinAoacRange : passesUpperLimit;

  let classification: HorRatClassification;
  if (horRat < acceptableMin) {
    classification = "better_than_expected";
  } else if (horRat <= optimalMax) {
    classification = "optimal";
  } else if (horRat <= acceptableMax) {
    classification = "marginal_acceptable";
  } else {
    classification = "unacceptable";
  }

  return {
    massFraction,
    observedRsdPercent,
    horwitzPrsdRPercent,
    thompsonPrsdRPercent,
    thompsonRegime,
    targetPrsdRPercent,
    predictedRepeatabilityRsdPercent,
    horRat,
    horRatClassic,
    horRatThompson,
    context,
    acceptableMin,
    acceptableMax,
    passesUpperLimit,
    withinAoacRange,
    isAcceptable,
    classification,
  };
}

/**
 * End-to-end analytical replicate outlier & Horwitz/Thompson precision auditor.
 * Combines parametric %RSD, Huber/MAD robust statistics, exact two-sided Grubbs' G test,
 * Dixon's Q test (for n = 3..30), and HorRat precision acceptability check.
 */
export function auditAnalyticalReplicates(
  replicates: readonly number[],
  options: ReplicateAuditOptions = {},
): ReplicateAuditReport {
  validateFiniteArray(replicates, 3, "auditAnalyticalReplicates");

  const alpha = options.alpha ?? 0.05;
  const parametric = computeReplicatePrecision(replicates);
  const robust = computeHuberMadRobustStats(replicates, {
    tuningConstantK: options.huberK ?? 1.5,
  });
  const grubbs = grubbsOutlierTest(replicates, { alpha });
  const dixon =
    replicates.length <= 30
      ? dixonQTest(replicates, { alpha, variant: options.dixonVariant ?? "r10" })
      : null;

  const consensusOutlierIndices: number[] = [];
  if (grubbs.isOutlier && (dixon === null || (dixon.isOutlier && dixon.suspectIndex === grubbs.suspectIndex))) {
    consensusOutlierIndices.push(grubbs.suspectIndex);
  }

  const cleanedParametric =
    grubbs.isOutlier && grubbs.cleanedValues.length >= 2
      ? computeReplicatePrecision(grubbs.cleanedValues)
      : parametric;

  let horwitzRaw: HorwitzPrecisionResult | null = null;
  let horwitzRobust: HorwitzPrecisionResult | null = null;

  const unit = options.unit ?? "mass_fraction";
  const hasExplicitConc = options.concentration !== undefined;
  const inferredConc = hasExplicitConc
    ? options.concentration!
    : options.unit !== undefined && parametric.mean > 0
      ? parametric.mean
      : undefined;

  if (inferredConc !== undefined && Number.isFinite(parametric.rsdPercent)) {
    horwitzRaw = evaluateHorwitzPrecision({
      observedRsdPercent: parametric.rsdPercent,
      concentration: inferredConc,
      unit,
      model: options.horwitzModel ?? "horwitz-thompson",
      context: options.precisionContext ?? "interlab_reproducibility",
      enforceLowerBound: options.enforceHorRatLowerBound ?? false,
    });

    const robustConc = hasExplicitConc
      ? options.concentration!
      : robust.huberLocation > 0
        ? robust.huberLocation
        : inferredConc;
    if (Number.isFinite(robust.huberRsdPercent) && robustConc > 0) {
      horwitzRobust = evaluateHorwitzPrecision({
        observedRsdPercent: robust.huberRsdPercent,
        concentration: robustConc,
        unit,
        model: options.horwitzModel ?? "horwitz-thompson",
        context: options.precisionContext ?? "interlab_reproducibility",
        enforceLowerBound: options.enforceHorRatLowerBound ?? false,
      });
    }
  }

  const parts: string[] = [];
  if (consensusOutlierIndices.length > 0) {
    parts.push(
      `Consensus outlier detected at index ${grubbs.suspectIndex} (value=${grubbs.suspectValue}, Grubbs G=${grubbs.gStatistic.toFixed(3)}, p=${grubbs.pValue.toExponential(2)}); investigate root analytical cause or adopt Huber robust location=${robust.huberLocation.toFixed(4)} (%RSD_Huber=${robust.huberRsdPercent.toFixed(2)}%).`,
    );
  } else if (grubbs.isOutlier || (dixon !== null && dixon.isOutlier)) {
    parts.push(
      `Discordant outlier test result (Grubbs=${grubbs.isOutlier}, Dixon=${dixon?.isOutlier ?? false}); retain replicate pending wet-lab root-cause check and compare parametric %RSD (${parametric.rsdPercent.toFixed(2)}%) against Huber %RSD (${robust.huberRsdPercent.toFixed(2)}%).`,
    );
  } else {
    parts.push(
      `No statistical outliers flagged at alpha=${alpha} (n=${parametric.n}, %RSD=${parametric.rsdPercent.toFixed(2)}%).`,
    );
  }

  if (horwitzRaw !== null) {
    parts.push(
      `HorRat=${horwitzRaw.horRat.toFixed(2)} (${horwitzRaw.classification}, acceptable <= ${horwitzRaw.acceptableMax.toFixed(1)}).`,
    );
  }

  return {
    parametric,
    robust,
    grubbs,
    dixon,
    consensusOutlierIndices,
    cleanedParametric,
    horwitzRaw,
    horwitzRobust,
    recommendation: parts.join(" "),
  };
}
