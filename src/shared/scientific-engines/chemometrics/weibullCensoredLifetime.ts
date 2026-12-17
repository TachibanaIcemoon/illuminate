/**
 * Catalyst / Electrochemical Cell 2-Parameter Weibull Reliability Engine
 * with Right-Censored Running Samples (Survivors / Suspensions)
 *
 * Implements:
 * 1. Maximum Likelihood Estimation (`fitWeibullMle`)
 *    Log-shifted overflow-safe safeguarded Newton-Raphson solver on shape `beta`
 *    handling arbitrary right-censored running samples, closed-form profile scale
 *    `eta = ((1 / r) * sum_{i=1..N} t_i^beta)^(1 / beta)`, exact 2x2 observed
 *    Fisher information covariance matrix, log-scale 95% Wald confidence intervals,
 *    and Likelihood-Ratio Test (LRT) against constant-hazard Exponential (`beta = 1`).
 * 2. Median-Rank Regression (`fitWeibullMedianRankRegression`)
 *    Leonard Johnson's adjusted mean order numbers for interleaved right-censored
 *    suspensions, Benard & exact Incomplete-Beta median ranks, supporting both
 *    Weibull-plot `y_on_x` OLS and IEC 61649 `x_on_y` (RRX) regression.
 * 3. Reliability Quantiles, Moments & Bathtub Failure-Mode Regime Classification
 *    (`fitWeibullCensoredLifetime`, `computeWeibullMetrics`)
 *    `B1`, `B10`, `B50` (median), `B90`, characteristic life `eta` (`B63.2`),
 *    `MTTF = eta * Gamma(1 + 1 / beta)`, theoretical lifetime SD, and physical
 *    degradation regime (`early_failure` for `beta < 1`, `random_failure` for
 *    `beta ~ 1`, `wear_out` for `beta > 1`).
 */

/** Standard normal 0.975 quantile Phi^{-1}(0.975) for two-sided 95% asymptotic CIs. */
const NORMAL_Z_0975 = 1.959963984540054;

/** Default tolerance band around beta = 1 for classifying constant-hazard random failure. */
export const DEFAULT_RANDOM_BETA_TOLERANCE = 0.05;

/** Single catalyst run or electrochemical cell lifetime observation. */
export interface WeibullLifetimeSample {
  /** Observed failure time or right-censored running duration (must be finite and > 0). */
  readonly lifetime: number;
  /**
   * True if the sample was right-censored (still running / suspended without failure at `lifetime`);
   * false or omitted if an actual failure occurred at `lifetime`.
   */
  readonly censored?: boolean;
  /** Optional sample, reactor channel, or cell identifier. */
  readonly id?: string;
}

/** Physical bathtub-curve degradation regime determined from Weibull shape `beta`. */
export type WeibullFailureRegime = "early_failure" | "random_failure" | "wear_out";

/** Median-rank estimator for order statistics. */
export type MedianRankMethod = "benard" | "exact_beta";

/** Linearized Weibull probability plot regression direction. */
export type MrrRegressionDirection = "y_on_x" | "x_on_y";

/** Configuration options for Weibull censored lifetime fitting. */
export interface WeibullFitOptions {
  /**
   * Half-width tolerance around `beta = 1.0` for classifying `"random_failure"`
   * (default: `0.05`, so `[0.95, 1.05]` is `"random_failure"`).
   */
  readonly randomBetaTolerance?: number;
  /**
   * Median-rank formula used in Median-Rank Regression:
   * - `"benard"` (default): `(j - 0.3) / (N + 0.4)`
   * - `"exact_beta"`: Exact 50% quantile solving `I_F(j, N - j + 1) = 0.5` (IEC 61649)
   */
  readonly medianRankMethod?: MedianRankMethod;
  /**
   * Linear regression direction on the Weibull plot `(x = ln t, y = ln(-ln(1 - F)))`:
   * - `"y_on_x"` (default): OLS of Weibit `y` on `ln(t)`
   * - `"x_on_y"`: Rank Regression on X (IEC 61649 / Abernethy RRX) of `ln(t)` on Weibit `y`
   */
  readonly mrrDirection?: MrrRegressionDirection;
  /** Relative/score convergence tolerance for MLE Newton-Raphson on `beta` (default: `1e-12`). */
  readonly mleTolerance?: number;
  /** Maximum Newton-Raphson iterations for MLE `beta` (default: `100`). */
  readonly mleMaxIterations?: number;
}

/** Lifetime quantiles, moments, and failure-mode regime for a `(beta, eta)` Weibull model. */
export interface WeibullLifetimeMetrics {
  /** Weibull shape parameter `beta` (> 0). */
  readonly beta: number;
  /** Weibull scale parameter / characteristic life `eta` (`B63.2`, > 0). */
  readonly eta: number;
  /** `B1` lifetime (time to 1% cumulative failure / 99% reliability). */
  readonly b1: number;
  /** `B10` lifetime (time to 10% cumulative failure / 90% reliability). */
  readonly b10: number;
  /** `B50` median lifetime (time to 50% cumulative failure / 50% reliability). */
  readonly b50: number;
  /** Alias for `b50` median lifetime. */
  readonly medianLifetime: number;
  /** `B90` lifetime (time to 90% cumulative failure / 10% survival). */
  readonly b90: number;
  /** Mean Time To Failure `MTTF = eta * Gamma(1 + 1 / beta)`. */
  readonly mttf: number;
  /** Theoretical lifetime standard deviation `sqrt(Var(T))`. */
  readonly lifetimeStdDev: number;
  /** Bathtub failure-mode regime (`"early_failure"`, `"random_failure"`, or `"wear_out"`). */
  readonly regime: WeibullFailureRegime;
  /** Instantaneous hazard-rate trend over time (`"decreasing"`, `"constant"`, or `"increasing"`). */
  readonly hazardTrend: "decreasing" | "constant" | "increasing";
}

/** Maximum Likelihood Estimation (MLE) result with asymptotic Fisher uncertainties and LRT. */
export interface WeibullMleFitResult extends WeibullLifetimeMetrics {
  /** Asymptotic standard error of `beta` from the observed 2x2 Fisher information matrix. */
  readonly betaStdErr: number;
  /** Positive log-transformed two-sided 95% confidence interval `[low, high]` for `beta`. */
  readonly betaCi95: readonly [number, number];
  /** Asymptotic standard error of `eta` from the observed 2x2 Fisher information matrix. */
  readonly etaStdErr: number;
  /** Positive log-transformed two-sided 95% confidence interval `[low, high]` for `eta`. */
  readonly etaCi95: readonly [number, number];
  /** Asymptotic covariance `Cov(beta, eta)` from the inverse observed Fisher matrix. */
  readonly covBetaEta: number;
  /** Delta-method standard error of `B10` accounting for `Cov(beta, eta)`. */
  readonly b10StdErr: number;
  /** Positive log-transformed two-sided 95% confidence interval `[low, high]` for `B10`. */
  readonly b10Ci95: readonly [number, number];
  /** Delta-method standard error of `B50` (median) accounting for `Cov(beta, eta)`. */
  readonly b50StdErr: number;
  /** Positive log-transformed two-sided 95% confidence interval `[low, high]` for `B50`. */
  readonly b50Ci95: readonly [number, number];
  /** Maximized exact Weibull log-likelihood `ell(beta, eta)`. */
  readonly logLikelihood: number;
  /** Akaike Information Criterion `AIC = 4 - 2 * logLikelihood`. */
  readonly aic: number;
  /** Bayesian Information Criterion `BIC = 2 * ln(N) - 2 * logLikelihood`. */
  readonly bic: number;
  /** Restricted log-likelihood under constant-hazard Exponential null `H0: beta = 1`. */
  readonly exponentialLogLikelihood: number;
  /** Likelihood-ratio test statistic `2 * (ell_Weibull - ell_Exponential)` (~ chi^2_1 under H0). */
  readonly exponentialityLrtStatistic: number;
  /** Exact chi-squared (df = 1) p-value testing `H0: beta = 1` (random exponential failure). */
  readonly exponentialityPValue: number;
  /** Number of Newton-Raphson iterations executed. */
  readonly iterations: number;
  /** Whether Newton-Raphson satisfied the requested convergence tolerance. */
  readonly converged: boolean;
  /** Magnitude of the profile score residual `|g(beta)|` at termination. */
  readonly finalScoreResidual: number;
}

/** Adjusted order number and Weibull probability plot coordinates for a failed sample. */
export interface WeibullProbabilityPlotPoint {
  /** 1-based position in ascending lifetime order (failures ordered before tied suspensions). */
  readonly sortedIndex: number;
  /** Observed failure lifetime `t_i`. */
  readonly lifetime: number;
  /** Leonard Johnson's adjusted mean order number accounting for prior right-censored items. */
  readonly adjustedOrderNumber: number;
  /** Cumulative failure probability estimate `F_i` in `(0, 1)`. */
  readonly medianRank: number;
  /** Horizontal Weibull plot coordinate `x_i = ln(t_i)`. */
  readonly lnLifetime: number;
  /** Vertical Weibull plot coordinate ("Weibit") `y_i = ln(-ln(1 - F_i))`. */
  readonly weibit: number;
  /** Predicted Weibit from the Median-Rank Regression line. */
  readonly predictedWeibit: number;
  readonly id?: string;
}

/** Median-Rank Regression (MRR) result with Johnson censoring rank adjustment. */
export interface WeibullMedianRankFitResult extends WeibullLifetimeMetrics {
  /** Coefficient of determination `R^2` in `[0, 1]` on the linearized Weibull probability plot. */
  readonly rSquared: number;
  /** Signed Pearson correlation `r` between `ln(t)` and Weibit `ln(-ln(1 - F))`. */
  readonly pearsonR: number;
  /** Root-mean-square error in Weibit `ln(-ln(1 - F))` units. */
  readonly rmseWeibit: number;
  /** Linearized Weibit-vs-ln(t) line slope (`beta`). */
  readonly weibitSlope: number;
  /** Linearized Weibit-vs-ln(t) line intercept (`-beta * ln(eta)`). */
  readonly weibitIntercept: number;
  /** Median-rank formula applied (`"benard"` or `"exact_beta"`). */
  readonly medianRankMethod: MedianRankMethod;
  /** Regression direction applied (`"y_on_x"` or `"x_on_y"`). */
  readonly mrrDirection: MrrRegressionDirection;
  /** Point-by-point Johnson adjusted ranks and Weibull plot coordinates for failed samples. */
  readonly plotPoints: readonly WeibullProbabilityPlotPoint[];
}

/** Combined Weibull reliability report containing both MLE and Median-Rank Regression fits. */
export interface WeibullCensoredLifetimeResult extends WeibullLifetimeMetrics {
  /** Total number of catalyst/cell samples (`failedCount + censoredCount`). */
  readonly totalSamples: number;
  /** Number of samples with observed failures (`r`). */
  readonly failedCount: number;
  /** Number of right-censored running/suspended samples (`N - r`). */
  readonly censoredCount: number;
  /** Fraction of right-censored samples `censoredCount / totalSamples` in `[0, 1)`. */
  readonly censoringFraction: number;
  /** Maximum Likelihood Estimate (primary statistically consistent censored estimator). */
  readonly mle: WeibullMleFitResult;
  /** Johnson-adjusted Median-Rank Regression estimate and probability-plot diagnostics. */
  readonly medianRank: WeibullMedianRankFitResult;
  /** Weibull probability plot coordinates (with both MRR and MLE predicted Weibits). */
  readonly plotPoints: ReadonlyArray<
    WeibullProbabilityPlotPoint & { readonly predictedWeibitMle: number }
  >;
  /** Physical catalysis / electrochemistry interpretation of the fitted Weibull regime. */
  readonly mechanisticSummary: string;
}

interface NormalizedLifetimeSample {
  readonly lifetime: number;
  readonly lnLifetime: number;
  readonly censored: boolean;
  readonly originalIndex: number;
  readonly id?: string;
}

/**
 * Lanczos approximation for `ln(Gamma(z))` accurate to ~15 significant digits for `z > 0`.
 */
function logGamma(z: number): number {
  const coefficients = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ] as const;

  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }

  const zm1 = z - 1;
  let series = coefficients[0];
  for (let i = 1; i < coefficients.length; i += 1) {
    series += coefficients[i]! / (zm1 + i);
  }
  const t = zm1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(series);
}

/**
 * Lentz continued-fraction helper for the regularized incomplete beta function `I_x(a, b)`.
 */
function incompleteBetaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 200;
  const epsilon = 3e-16;
  const fpMin = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) {
    d = fpMin;
  }
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) < epsilon) {
      break;
    }
  }

  return h;
}

/**
 * Regularized incomplete beta function `I_x(a, b)` for `x in [0, 1]`, `a > 0`, `b > 0`.
 */
function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  const logPrefactor =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const prefactor = Math.exp(logPrefactor);

  if (x < (a + 1) / (a + b + 2)) {
    return (prefactor * incompleteBetaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (prefactor * incompleteBetaContinuedFraction(b, a, 1 - x)) / b;
}

/**
 * Upper regularized incomplete gamma function `Q(a, x) = Gamma(a, x) / Gamma(a)` for `a > 0, x >= 0`.
 * Used for exact chi-squared survival probabilities (`p = Q(df / 2, stat / 2)`).
 */
function regularizedGammaQ(a: number, x: number): number {
  if (x <= 0) {
    return 1;
  }
  const epsilon = 3e-16;
  const fpMin = 1e-300;
  const maxIterations = 200;
  const logPrefactor = -x + a * Math.log(x) - logGamma(a);

  if (x < a + 1) {
    let ap = a;
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n <= maxIterations; n += 1) {
      ap += 1;
      term *= x / ap;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * epsilon) {
        break;
      }
    }
    const pLower = Math.exp(logPrefactor) * sum;
    return Math.max(0, Math.min(1, 1 - pLower));
  }

  let b = x + 1 - a;
  let c = 1 / fpMin;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= maxIterations; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = b + an / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < epsilon) {
      break;
    }
  }
  return Math.max(0, Math.min(1, Math.exp(logPrefactor) * h));
}

function validateBetaEta(beta: number, eta: number): void {
  if (!Number.isFinite(beta) || !(beta > 0)) {
    throw new RangeError(`Weibull shape parameter beta (${beta}) must be a finite number > 0.`);
  }
  if (!Number.isFinite(eta) || !(eta > 0)) {
    throw new RangeError(`Weibull scale parameter eta (${eta}) must be a finite number > 0.`);
  }
}

function validateRandomBetaTolerance(tolerance: number | undefined): number {
  const tol = tolerance ?? DEFAULT_RANDOM_BETA_TOLERANCE;
  if (!Number.isFinite(tol) || tol < 0 || tol >= 1) {
    throw new RangeError(
      `randomBetaTolerance (${tol}) must be a finite number in [0, 1).`,
    );
  }
  return tol;
}

function normalizeAndSortSamples(
  samples: ReadonlyArray<WeibullLifetimeSample>,
): NormalizedLifetimeSample[] {
  if (!Array.isArray(samples) || samples.length < 2) {
    throw new RangeError(
      `At least 2 lifetime samples are required for Weibull analysis (received ${Array.isArray(samples) ? samples.length : 0}).`,
    );
  }

  const normalized: NormalizedLifetimeSample[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const item = samples[i];
    if (!item || typeof item !== "object") {
      throw new TypeError(`Sample at index ${i} must be an object.`);
    }
    if (!Number.isFinite(item.lifetime) || !(item.lifetime > 0)) {
      throw new RangeError(
        `Sample at index ${i} has invalid lifetime (${item.lifetime}); lifetime must be finite and > 0.`,
      );
    }
    if (item.censored !== undefined && typeof item.censored !== "boolean") {
      throw new TypeError(`Sample at index ${i} has non-boolean censored flag.`);
    }
    normalized.push({
      lifetime: item.lifetime,
      lnLifetime: Math.log(item.lifetime),
      censored: item.censored === true,
      originalIndex: i,
      id: item.id,
    });
  }

  // Sort ascending by lifetime; on exact lifetime ties, failures precede right-censored survivors.
  normalized.sort((a, b) => {
    if (a.lifetime !== b.lifetime) {
      return a.lifetime - b.lifetime;
    }
    if (a.censored !== b.censored) {
      return a.censored ? 1 : -1;
    }
    return a.originalIndex - b.originalIndex;
  });

  return normalized;
}

/**
 * Classifies the bathtub-curve failure-mode regime from Weibull shape `beta`.
 * - `beta < 1 - tolerance`: `"early_failure"` (decreasing hazard; infant mortality / break-in)
 * - `|beta - 1| <= tolerance`: `"random_failure"` (constant hazard; memoryless random shocks)
 * - `beta > 1 + tolerance`: `"wear_out"` (increasing hazard; cumulative aging / sintering / corrosion)
 */
export function classifyWeibullFailureRegime(
  beta: number,
  randomBetaTolerance?: number,
): {
  readonly regime: WeibullFailureRegime;
  readonly hazardTrend: "decreasing" | "constant" | "increasing";
} {
  if (!Number.isFinite(beta) || !(beta > 0)) {
    throw new RangeError(`Weibull shape parameter beta (${beta}) must be finite and > 0.`);
  }
  const tol = validateRandomBetaTolerance(randomBetaTolerance);
  if (beta < 1 - tol) {
    return { regime: "early_failure", hazardTrend: "decreasing" };
  }
  if (beta <= 1 + tol) {
    return { regime: "random_failure", hazardTrend: "constant" };
  }
  return { regime: "wear_out", hazardTrend: "increasing" };
}

/**
 * Evaluates the `B_{100*q}` Weibull quantile lifetime `t_q = eta * (-ln(1 - q))^(1 / beta)`
 * at cumulative failure probability `failureProbability` in `(0, 1)`.
 */
export function weibullQuantileLifetime(
  beta: number,
  eta: number,
  failureProbability: number,
): number {
  validateBetaEta(beta, eta);
  if (
    !Number.isFinite(failureProbability) ||
    !(failureProbability > 0 && failureProbability < 1)
  ) {
    throw new RangeError(
      `failureProbability (${failureProbability}) must lie strictly in (0, 1).`,
    );
  }
  const negLnSurvival = -Math.log1p(-failureProbability);
  return Math.exp(Math.log(eta) + Math.log(negLnSurvival) / beta);
}

/**
 * Evaluates the Weibull survival / reliability function `R(t) = exp(-(t / eta)^beta)` for `t >= 0`.
 */
export function weibullReliabilityAt(beta: number, eta: number, lifetime: number): number {
  validateBetaEta(beta, eta);
  if (!Number.isFinite(lifetime) || lifetime < 0) {
    throw new RangeError(`lifetime (${lifetime}) must be finite and >= 0.`);
  }
  if (lifetime === 0) {
    return 1;
  }
  const logRatio = beta * (Math.log(lifetime) - Math.log(eta));
  if (logRatio > 709) {
    return 0;
  }
  return Math.exp(-Math.exp(logRatio));
}

/**
 * Evaluates the instantaneous Weibull hazard rate `h(t) = (beta / eta) * (t / eta)^(beta - 1)` for `t > 0`.
 */
export function weibullHazardRateAt(beta: number, eta: number, lifetime: number): number {
  validateBetaEta(beta, eta);
  if (!Number.isFinite(lifetime) || !(lifetime > 0)) {
    throw new RangeError(`lifetime (${lifetime}) must be finite and > 0.`);
  }
  return Math.exp(Math.log(beta) - Math.log(eta) + (beta - 1) * (Math.log(lifetime) - Math.log(eta)));
}

/**
 * Computes `B1`, `B10`, `B50` (median), `B90`, `MTTF`, lifetime standard deviation,
 * and bathtub failure-mode regime for any 2-parameter Weibull `(beta, eta)` pair.
 */
export function computeWeibullMetrics(
  beta: number,
  eta: number,
  randomBetaTolerance?: number,
): WeibullLifetimeMetrics {
  validateBetaEta(beta, eta);
  const { regime, hazardTrend } = classifyWeibullFailureRegime(beta, randomBetaTolerance);

  const b1 = weibullQuantileLifetime(beta, eta, 0.01);
  const b10 = weibullQuantileLifetime(beta, eta, 0.1);
  const b50 = weibullQuantileLifetime(beta, eta, 0.5);
  const b90 = weibullQuantileLifetime(beta, eta, 0.9);

  const lnEta = Math.log(eta);
  const lg1 = logGamma(1 + 1 / beta);
  const lg2 = logGamma(1 + 2 / beta);

  const mttf = Math.exp(lnEta + lg1);
  // Overflow- and cancellation-safe SD = eta * exp(lg2 / 2) * sqrt(1 - exp(2 * lg1 - lg2))
  const varianceFactor = Math.max(0, -Math.expm1(2 * lg1 - lg2));
  const lifetimeStdDev = Math.exp(lnEta + 0.5 * lg2) * Math.sqrt(varianceFactor);

  return {
    beta,
    eta,
    b1,
    b10,
    b50,
    medianLifetime: b50,
    b90,
    mttf,
    lifetimeStdDev,
    regime,
    hazardTrend,
  };
}

/**
 * Computes the median rank `F in (0, 1)` for adjusted order number `orderNumber in (0, totalSamples]`
 * using either Benard's `(j - 0.3) / (N + 0.4)` approximation or exact Beta `I_F(j, N - j + 1) = 0.5`.
 */
export function computeMedianRank(
  orderNumber: number,
  totalSamples: number,
  method: MedianRankMethod = "benard",
): number {
  if (!Number.isFinite(totalSamples) || totalSamples < 1) {
    throw new RangeError(`totalSamples (${totalSamples}) must be >= 1.`);
  }
  if (!Number.isFinite(orderNumber) || !(orderNumber > 0 && orderNumber <= totalSamples)) {
    throw new RangeError(
      `orderNumber (${orderNumber}) must lie in (0, ${totalSamples}].`,
    );
  }

  if (method === "benard") {
    return (orderNumber - 0.3) / (totalSamples + 0.4);
  }

  const a = orderNumber;
  const b = totalSamples - orderNumber + 1;
  if (a === 1) {
    return 1 - Math.pow(0.5, 1 / totalSamples);
  }
  if (b === 1) {
    return Math.pow(0.5, 1 / totalSamples);
  }

  let low = 0;
  let high = 1;
  for (let iter = 0; iter < 64; iter += 1) {
    const mid = 0.5 * (low + high);
    if (regularizedIncompleteBeta(a, b, mid) < 0.5) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return 0.5 * (low + high);
}

/**
 * Computes Leonard G. Johnson's adjusted mean order numbers for failed observations
 * in the presence of interleaved right-censored running samples (suspensions).
 *
 * For sorted index `i` (1-based, `1..N`), each failed unit advances the previous
 * failure's adjusted order number `O_prev` (initialized at `0`) by:
 *   `Delta_i = (N + 1 - O_prev) / (N - i + 2)`
 */
export function computeJohnsonAdjustedRanks(
  samples: ReadonlyArray<WeibullLifetimeSample>,
): ReadonlyArray<{
  readonly sortedIndex: number;
  readonly lifetime: number;
  readonly adjustedOrderNumber: number;
  readonly id?: string;
}> {
  const sorted = normalizeAndSortSamples(samples);
  const n = sorted.length;
  const ranks: Array<{
    readonly sortedIndex: number;
    readonly lifetime: number;
    readonly adjustedOrderNumber: number;
    readonly id?: string;
  }> = [];

  let prevOrder = 0;
  for (let idx = 0; idx < n; idx += 1) {
    const sample = sorted[idx]!;
    if (!sample.censored) {
      const sortedIndex = idx + 1;
      const increment = (n + 1 - prevOrder) / (n - sortedIndex + 2);
      const adjustedOrderNumber = prevOrder + increment;
      prevOrder = adjustedOrderNumber;
      ranks.push({
        sortedIndex,
        lifetime: sample.lifetime,
        adjustedOrderNumber,
        id: sample.id,
      });
    }
  }

  return ranks;
}

interface ProfileScoreStats {
  /** Profile score g(beta) = 1 / beta + meanFailureLnT - muW. */
  readonly score: number;
  /** Exact derivative g'(beta) = -1 / beta^2 - varW (< 0). */
  readonly scoreDerivative: number;
  /** Softmax-tilted log-lifetime expectation sum(w_i * ln(t_i)). */
  readonly muW: number;
  /** Softmax-tilted log-lifetime variance sum(w_i * (ln(t_i) - muW)^2). */
  readonly varW: number;
  /** Shifted partition sum sum_{i=1..N} exp(beta * (ln(t_i) - uMax)) in [1, N]. */
  readonly shiftedSumExp: number;
  /** Normalized weights w_i = t_i^beta / sum_k t_k^beta. */
  readonly weights: readonly number[];
}

/**
 * Overflow- and underflow-proof evaluation of the Weibull profile score function
 * `g(beta)` and its exact derivative `g'(beta)` by shifting `u_i = ln(t_i)` by `uMax`.
 */
function evaluateWeibullProfileScore(
  lnLifetimes: readonly number[],
  uMax: number,
  meanFailureLnT: number,
  beta: number,
): ProfileScoreStats {
  const n = lnLifetimes.length;
  const unnorm = new Array<number>(n);
  let shiftedSumExp = 0;

  for (let i = 0; i < n; i += 1) {
    const shifted = beta * (lnLifetimes[i]! - uMax);
    const val = shifted < -745 ? 0 : Math.exp(shifted);
    unnorm[i] = val;
    shiftedSumExp += val;
  }

  const weights = new Array<number>(n);
  let muW = 0;
  for (let i = 0; i < n; i += 1) {
    const w = unnorm[i]! / shiftedSumExp;
    weights[i] = w;
    muW += w * lnLifetimes[i]!;
  }

  let varW = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = lnLifetimes[i]! - muW;
    varW += weights[i]! * diff * diff;
  }

  const score = 1 / beta + meanFailureLnT - muW;
  const scoreDerivative = -1 / (beta * beta) - varW;

  return {
    score,
    scoreDerivative,
    muW,
    varW,
    shiftedSumExp,
    weights,
  };
}

/**
 * Fits a 2-parameter Weibull `(beta, eta)` distribution with right-censored survivors
 * via Johnson-adjusted Median-Rank Regression (MRR).
 */
export function fitWeibullMedianRankRegression(
  samples: ReadonlyArray<WeibullLifetimeSample>,
  options?: WeibullFitOptions,
): WeibullMedianRankFitResult {
  const tol = validateRandomBetaTolerance(options?.randomBetaTolerance);
  const medianRankMethod: MedianRankMethod = options?.medianRankMethod ?? "benard";
  const mrrDirection: MrrRegressionDirection = options?.mrrDirection ?? "y_on_x";

  const sorted = normalizeAndSortSamples(samples);
  const n = sorted.length;
  const adjustedRanks = computeJohnsonAdjustedRanks(sorted);

  if (adjustedRanks.length < 2) {
    throw new RangeError(
      `Median-Rank Regression requires at least 2 failed observations (received ${adjustedRanks.length} failures out of ${n} samples).`,
    );
  }

  const m = adjustedRanks.length;
  const xs = new Array<number>(m);
  const ys = new Array<number>(m);
  const medianRanks = new Array<number>(m);

  let sumX = 0;
  let sumY = 0;
  for (let k = 0; k < m; k += 1) {
    const rankPt = adjustedRanks[k]!;
    const f = computeMedianRank(rankPt.adjustedOrderNumber, n, medianRankMethod);
    const x = Math.log(rankPt.lifetime);
    const y = Math.log(-Math.log1p(-f));
    medianRanks[k] = f;
    xs[k] = x;
    ys[k] = y;
    sumX += x;
    sumY += y;
  }

  const meanX = sumX / m;
  const meanY = sumY / m;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let k = 0; k < m; k += 1) {
    const dx = xs[k]! - meanX;
    const dy = ys[k]! - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (!(sxx > 1e-28)) {
    throw new RangeError(
      "Median-Rank Regression requires at least 2 distinct failure lifetimes.",
    );
  }
  if (!(sxy > 0) || !(syy > 1e-28)) {
    throw new RangeError(
      "Degenerate Weibull probability plot coordinates prevented positive shape estimation.",
    );
  }

  const rSquared = Math.min(1, Math.max(0, (sxy * sxy) / (sxx * syy)));
  const pearsonR = Math.sqrt(rSquared);

  let beta: number;
  let lnEta: number;
  if (mrrDirection === "y_on_x") {
    beta = sxy / sxx;
    const weibitIntercept = meanY - beta * meanX;
    lnEta = -weibitIntercept / beta;
  } else {
    // IEC 61649 Rank Regression on X (ln(t) regressed on Weibit y)
    const slopeXY = sxy / syy;
    beta = 1 / slopeXY;
    lnEta = meanX - slopeXY * meanY;
  }

  const eta = Math.exp(lnEta);
  const weibitSlope = beta;
  const weibitIntercept = -beta * lnEta;

  let rssWeibit = 0;
  const plotPoints: WeibullProbabilityPlotPoint[] = new Array<WeibullProbabilityPlotPoint>(m);
  for (let k = 0; k < m; k += 1) {
    const rankPt = adjustedRanks[k]!;
    const predictedWeibit = weibitSlope * xs[k]! + weibitIntercept;
    const residual = ys[k]! - predictedWeibit;
    rssWeibit += residual * residual;
    plotPoints[k] = {
      sortedIndex: rankPt.sortedIndex,
      lifetime: rankPt.lifetime,
      adjustedOrderNumber: rankPt.adjustedOrderNumber,
      medianRank: medianRanks[k]!,
      lnLifetime: xs[k]!,
      weibit: ys[k]!,
      predictedWeibit,
      id: rankPt.id,
    };
  }

  const rmseWeibit = Math.sqrt(rssWeibit / m);
  const metrics = computeWeibullMetrics(beta, eta, tol);

  return {
    ...metrics,
    rSquared,
    pearsonR,
    rmseWeibit,
    weibitSlope,
    weibitIntercept,
    medianRankMethod,
    mrrDirection,
    plotPoints,
  };
}

/**
 * Fits a 2-parameter Weibull `(beta, eta)` distribution with right-censored survivors
 * via Maximum Likelihood Estimation (bracket-safeguarded Newton-Raphson on `beta`).
 */
export function fitWeibullMle(
  samples: ReadonlyArray<WeibullLifetimeSample>,
  options?: WeibullFitOptions,
): WeibullMleFitResult {
  const tol = validateRandomBetaTolerance(options?.randomBetaTolerance);
  const mleTolerance = options?.mleTolerance ?? 1e-12;
  const mleMaxIterations = options?.mleMaxIterations ?? 100;

  if (!Number.isFinite(mleTolerance) || !(mleTolerance > 0)) {
    throw new RangeError(`mleTolerance (${mleTolerance}) must be finite and > 0.`);
  }
  if (!Number.isInteger(mleMaxIterations) || mleMaxIterations < 1) {
    throw new RangeError(`mleMaxIterations (${mleMaxIterations}) must be a positive integer.`);
  }

  const sorted = normalizeAndSortSamples(samples);
  const n = sorted.length;
  const lnLifetimes = sorted.map((s) => s.lnLifetime);

  let failedCount = 0;
  let sumFailureLnT = 0;
  let uMax = -Infinity;
  for (let i = 0; i < n; i += 1) {
    const s = sorted[i]!;
    if (s.lnLifetime > uMax) {
      uMax = s.lnLifetime;
    }
    if (!s.censored) {
      failedCount += 1;
      sumFailureLnT += s.lnLifetime;
    }
  }

  if (failedCount < 1) {
    throw new RangeError(
      "Weibull MLE requires at least 1 observed failure (all provided samples are right-censored).",
    );
  }

  const meanFailureLnT = sumFailureLnT / failedCount;
  const maxMinusMeanFailure = uMax - meanFailureLnT;
  if (!(maxMinusMeanFailure > 1e-14)) {
    throw new RangeError(
      "Weibull MLE does not have a finite shape parameter when all failures share the maximum observed lifetime with zero dispersion.",
    );
  }

  // Exact analytical lower bracket: at betaLow = 1 / (uMax - meanFailureLnT), g(betaLow) = uMax - muW > 0.
  let betaLow = 1 / maxMinusMeanFailure;

  // Estimate initial guess from failed log-lifetime dispersion (Gumbel scale ~ pi / (sqrt(6) * beta))
  let sumSqFailure = 0;
  for (let i = 0; i < n; i += 1) {
    const s = sorted[i]!;
    if (!s.censored) {
      const d = s.lnLifetime - meanFailureLnT;
      sumSqFailure += d * d;
    }
  }
  const stdFailureLnT =
    failedCount >= 2 && sumSqFailure > 0
      ? Math.sqrt(sumSqFailure / (failedCount - 1))
      : maxMinusMeanFailure;
  let beta = Math.max(betaLow * 1.25, 1.282549830161864 / Math.max(stdFailureLnT, 1e-12));

  // Establish upper bracket betaHigh where g(betaHigh) <= 0
  let betaHigh = Math.max(beta, betaLow * 2);
  let highEval = evaluateWeibullProfileScore(lnLifetimes, uMax, meanFailureLnT, betaHigh);
  let bracketSteps = 0;
  while (highEval.score > 0 && bracketSteps < 100) {
    betaLow = betaHigh;
    betaHigh *= 2;
    highEval = evaluateWeibullProfileScore(lnLifetimes, uMax, meanFailureLnT, betaHigh);
    bracketSteps += 1;
  }

  if (beta <= betaLow || beta >= betaHigh) {
    beta = 0.5 * (betaLow + betaHigh);
  }

  let converged = false;
  let iterations = 0;
  let stats = evaluateWeibullProfileScore(lnLifetimes, uMax, meanFailureLnT, beta);

  for (let iter = 1; iter <= mleMaxIterations; iter += 1) {
    iterations = iter;
    stats = evaluateWeibullProfileScore(lnLifetimes, uMax, meanFailureLnT, beta);

    if (Math.abs(stats.score) <= mleTolerance) {
      converged = true;
      break;
    }

    if (stats.score > 0) {
      betaLow = beta;
    } else {
      betaHigh = beta;
    }

    // Safeguarded Newton-Raphson step with bracket fallback
    const newtonStep = -stats.score / stats.scoreDerivative;
    const candidate = beta + newtonStep;
    const nextBeta =
      candidate > betaLow && candidate < betaHigh
        ? candidate
        : 0.5 * (betaLow + betaHigh);

    const relChange = Math.abs(nextBeta - beta) / Math.max(nextBeta, 1e-30);
    beta = nextBeta;
    if (relChange <= mleTolerance) {
      stats = evaluateWeibullProfileScore(lnLifetimes, uMax, meanFailureLnT, beta);
      if (Math.abs(stats.score) <= Math.max(mleTolerance * 10, 1e-11)) {
        converged = true;
        break;
      }
    }
  }

  // Exact profile scale parameter in log-space (overflow-free)
  const lnEta = uMax + Math.log(stats.shiftedSumExp / failedCount) / beta;
  const eta = Math.exp(lnEta);

  // Exact maximized Weibull log-likelihood:
  // ell(beta, eta) = r * ln(beta) - r * beta * ln(eta) + (beta - 1) * sum_{i in F} ln(t_i) - r
  const logLikelihood =
    failedCount * Math.log(beta) -
    failedCount * beta * lnEta +
    (beta - 1) * sumFailureLnT -
    failedCount;
  const aic = 4 - 2 * logLikelihood;
  const bic = 2 * Math.log(n) - 2 * logLikelihood;

  // Constant-hazard Exponential (H0: beta = 1) log-likelihood & exact chi^2_1 LRT
  const statsBeta1 = evaluateWeibullProfileScore(lnLifetimes, uMax, meanFailureLnT, 1);
  const lnEtaExp = uMax + Math.log(statsBeta1.shiftedSumExp / failedCount);
  const exponentialLogLikelihood = -failedCount * lnEtaExp - failedCount;
  const exponentialityLrtStatistic = Math.max(
    0,
    2 * (logLikelihood - exponentialLogLikelihood),
  );
  const exponentialityPValue = regularizedGammaQ(0.5, 0.5 * exponentialityLrtStatistic);

  // Exact 2x2 Observed Fisher Information inverse at (beta, eta):
  // Let z_i = ln(t_i) - lnEta, sumW_z = muW - lnEta, sumW_z2 = varW + sumW_z^2, denom = 1 + beta^2 * varW.
  const sumWZ = stats.muW - lnEta;
  const sumWZ2 = stats.varW + sumWZ * sumWZ;
  const infoDenom = 1 + beta * beta * stats.varW;

  const varBeta = (beta * beta) / (failedCount * infoDenom);
  const varEta = (eta * eta * (1 + beta * beta * sumWZ2)) / (failedCount * beta * beta * infoDenom);
  const covBetaEta = (beta * eta * sumWZ) / (failedCount * infoDenom);

  const betaStdErr = Math.sqrt(varBeta);
  const etaStdErr = Math.sqrt(varEta);

  const seLnBeta = betaStdErr / beta;
  const seLnEta = etaStdErr / eta;
  const betaCi95: readonly [number, number] = [
    beta * Math.exp(-NORMAL_Z_0975 * seLnBeta),
    beta * Math.exp(NORMAL_Z_0975 * seLnBeta),
  ];
  const etaCi95: readonly [number, number] = [
    eta * Math.exp(-NORMAL_Z_0975 * seLnEta),
    eta * Math.exp(NORMAL_Z_0975 * seLnEta),
  ];

  const metrics = computeWeibullMetrics(beta, eta, tol);

  // Delta-method covariance propagation for quantile ln(t_q) = ln(eta) + k_q / beta
  const quantileUncertainty = (
    tQuantile: number,
    q: number,
  ): { readonly stdErr: number; readonly ci95: readonly [number, number] } => {
    const kq = Math.log(-Math.log1p(-q));
    const dLnTDBeta = -kq / (beta * beta);
    const dLnTDEta = 1 / eta;
    const varLnT = Math.max(
      0,
      dLnTDBeta * dLnTDBeta * varBeta +
        dLnTDEta * dLnTDEta * varEta +
        2 * dLnTDBeta * dLnTDEta * covBetaEta,
    );
    const seLnT = Math.sqrt(varLnT);
    return {
      stdErr: tQuantile * seLnT,
      ci95: [
        tQuantile * Math.exp(-NORMAL_Z_0975 * seLnT),
        tQuantile * Math.exp(NORMAL_Z_0975 * seLnT),
      ],
    };
  };

  const b10Unc = quantileUncertainty(metrics.b10, 0.1);
  const b50Unc = quantileUncertainty(metrics.b50, 0.5);

  return {
    ...metrics,
    betaStdErr,
    betaCi95,
    etaStdErr,
    etaCi95,
    covBetaEta,
    b10StdErr: b10Unc.stdErr,
    b10Ci95: b10Unc.ci95,
    b50StdErr: b50Unc.stdErr,
    b50Ci95: b50Unc.ci95,
    logLikelihood,
    aic,
    bic,
    exponentialLogLikelihood,
    exponentialityLrtStatistic,
    exponentialityPValue,
    iterations,
    converged,
    finalScoreResidual: Math.abs(stats.score),
  };
}

function buildMechanisticSummary(
  metrics: WeibullLifetimeMetrics,
  failedCount: number,
  censoredCount: number,
  exponentialityPValue: number,
): string {
  const censorNote =
    censoredCount > 0
      ? `incorporating ${censoredCount} right-censored running survivor(s) alongside ${failedCount} failure(s)`
      : `across ${failedCount} complete failure observations`;

  if (metrics.regime === "early_failure") {
    return `Early / infant-mortality failure regime (beta = ${metrics.beta.toFixed(3)} < 1, decreasing hazard rate; ${censorNote}, exponentiality LRT p = ${exponentialityPValue.toExponential(2)}): characteristic of initial catalyst break-in poisoning, electrode/membrane assembly defects, or unstable poorly anchored active sites.`;
  }
  if (metrics.regime === "random_failure") {
    return `Random / constant-hazard failure regime (beta = ${metrics.beta.toFixed(3)} ~ 1, approximately memoryless exponential hazard; ${censorNote}, exponentiality LRT p = ${exponentialityPValue.toFixed(3)}): consistent with stochastic external shocks, feed impurity spikes, or sudden random cell/reactor interruptions.`;
  }
  return `Wear-out aging failure regime (beta = ${metrics.beta.toFixed(3)} > 1, increasing hazard rate; ${censorNote}, exponentiality LRT p = ${exponentialityPValue.toExponential(2)}): characteristic of cumulative irreversible degradation such as nanoparticle sintering/Ostwald ripening, active-site leaching, support corrosion, or SEI/ionomer fatigue.`;
}

/**
 * Fits a 2-parameter Weibull `(beta, eta)` lifetime distribution to catalyst or electrochemical
 * cell durability records (including right-censored running survivors) via both Maximum Likelihood
 * Estimation (Newton-Raphson) and Johnson-adjusted Median-Rank Regression.
 *
 * Top-level lifetime metrics (`beta`, `eta`, `b10`, `b50`, `mttf`, `regime`) report the primary
 * statistically consistent MLE estimates, while both `mle` and `medianRank` sub-objects expose
 * full method-specific diagnostics and uncertainties.
 */
export function fitWeibullCensoredLifetime(
  samples: ReadonlyArray<WeibullLifetimeSample>,
  options?: WeibullFitOptions,
): WeibullCensoredLifetimeResult {
  const sorted = normalizeAndSortSamples(samples);
  const totalSamples = sorted.length;
  let failedCount = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    if (!sorted[i]!.censored) {
      failedCount += 1;
    }
  }
  const censoredCount = totalSamples - failedCount;

  const medianRank = fitWeibullMedianRankRegression(sorted, options);
  const mle = fitWeibullMle(sorted, options);

  const lnEtaMle = Math.log(mle.eta);
  const plotPoints = medianRank.plotPoints.map((pt) => ({
    ...pt,
    predictedWeibitMle: mle.beta * (pt.lnLifetime - lnEtaMle),
  }));

  const mechanisticSummary = buildMechanisticSummary(
    mle,
    failedCount,
    censoredCount,
    mle.exponentialityPValue,
  );

  return {
    totalSamples,
    failedCount,
    censoredCount,
    censoringFraction: censoredCount / totalSamples,
    beta: mle.beta,
    eta: mle.eta,
    b1: mle.b1,
    b10: mle.b10,
    b50: mle.b50,
    medianLifetime: mle.medianLifetime,
    b90: mle.b90,
    mttf: mle.mttf,
    lifetimeStdDev: mle.lifetimeStdDev,
    regime: mle.regime,
    hazardTrend: mle.hazardTrend,
    mle,
    medianRank,
    plotPoints,
    mechanisticSummary,
  };
}
