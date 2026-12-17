/**
 * Analytical Method Comparison Engine: Closed-Form Deming (Errors-in-Variables /
 * Orthogonal) Regression with Linnet Delete-1 Jackknife Confidence Intervals &
 * Bland-Altman Limits-of-Agreement Analysis.
 *
 * Implements:
 * 1. Closed-form Deming errors-in-variables linear regression (`fitDemingRegression`)
 *    for arbitrary analytical error-variance ratio `delta = sigma_y^2 / sigma_x^2`
 *    (with `delta = 1` giving Orthogonal / Total Least-Squares regression),
 *    true latent coordinate projections `(xHat_i, yHat_i)`, estimated measurement
 *    error standard deviations `(sigmaHatX, sigmaHatY)`, and Linnet (1990, 1993)
 *    delete-1 Tukey jackknife standard errors, covariance, and `(1 - alpha)` CIs
 *    testing proportional bias (`1 in CI_slope`) and constant bias (`0 in CI_intercept`).
 * 2. Bland-Altman method-agreement engine (`computeBlandAltmanAgreement`) computing
 *    pairwise means `(x_i + y_i)/2`, differences `d_i`, mean bias with exact Student-t
 *    CI, `±1.96 SD` (or arbitrary `1 - alpha`) Limits of Agreement with finite-sample
 *    Bland-Altman (1999) CIs, difference-vs-magnitude proportional trend test, and
 *    allowable analytical error compliance checks.
 * 3. Unified analytical method comparison synthesis (`compareAnalyticalMethods`)
 *    combining Deming errors-in-variables regression and Bland-Altman agreement.
 *
 * Pure deterministic TypeScript — zero external dependencies, zero mocks.
 */

/** Canonical Bland & Altman (1986) 95% Limits-of-Agreement multiplier (`±1.96 SD`). */
export const BLAND_ALTMAN_DEFAULT_LOA_MULTIPLIER_95 = 1.96;

/** Exact standard normal 0.975 quantile Φ⁻¹(0.975). */
export const STANDARD_NORMAL_Z_0975 = 1.959963984540054;

/** Default two-sided significance level α = 0.05 (95% confidence level). */
export const DEFAULT_SIGNIFICANCE_ALPHA = 0.05;

/** Default Deming error-variance ratio δ = σ_y² / σ_x² = 1 (Orthogonal Regression). */
export const DEFAULT_DEMING_VARIANCE_RATIO_DELTA = 1.0;

export interface MethodComparisonPair {
  /** Reference / comparative method measurement X_i. */
  readonly x: number;
  /** Candidate / test method measurement Y_i. */
  readonly y: number;
  /** Optional sample identifier. */
  readonly sampleId?: string;
}

export type JackknifeDegreesOfFreedomMode = "n-2" | "n-1";

export interface DemingRegressionOptions {
  /**
   * Analytical error-variance ratio `delta = sigma_y^2 / sigma_x^2 > 0`.
   * - `delta = 1` (default when `sigmaX` and `sigmaY` are omitted): Orthogonal / Total Least-Squares regression.
   * - `delta -> +Infinity`: approaches ordinary least squares of Y on X (`sigma_x -> 0`).
   * - `delta -> 0+`: approaches inverse ordinary least squares of X on Y (`sigma_y -> 0`).
   */
  readonly delta?: number;
  /** Optional known analytical repeatability standard deviation σ_x > 0 (used with `sigmaY` to derive `delta = (sigmaY / sigmaX)^2`). */
  readonly sigmaX?: number;
  /** Optional known analytical repeatability standard deviation σ_y > 0 (used with `sigmaX` to derive `delta = (sigmaY / sigmaX)^2`). */
  readonly sigmaY?: number;
  /** Two-sided significance level α in (0, 1) for confidence intervals (default: 0.05 for 95% CIs). */
  readonly alpha?: number;
  /**
   * Student-t degrees-of-freedom convention for Linnet jackknife CIs:
   * - `"n-2"` (default): canonical 2-parameter linear/Deming regression df (CLSI EP09 / R `mcr`).
   * - `"n-1"`: general one-sample Tukey jackknife df.
   */
  readonly jackknifeDfMode?: JackknifeDegreesOfFreedomMode;
  /** Optional critical concentration / medical-decision levels X_c at which to evaluate predicted Y_c and bias `Y_c - X_c` with jackknife CIs. */
  readonly decisionLevels?: readonly number[];
  /** Optional sample labels aligned with `(x_i, y_i)`. */
  readonly sampleIds?: readonly (string | undefined)[];
}

export interface DemingFittedPoint {
  readonly index: number;
  readonly sampleId?: string;
  readonly x: number;
  readonly y: number;
  /** Simple linear prediction `intercept + slope * x` at raw observed `x`. */
  readonly yLinearAtRawX: number;
  /** Raw vertical residual `r_i = y_i - (intercept + slope * x_i)`. */
  readonly rawVerticalResidual: number;
  /** Maximum-likelihood latent true X coordinate projected onto the Deming line. */
  readonly xHat: number;
  /** Maximum-likelihood latent true Y coordinate `intercept + slope * xHat` on the Deming line. */
  readonly yHat: number;
  /** Horizontal error residual `x_i - xHat_i`. */
  readonly xResidual: number;
  /** Vertical error residual `y_i - yHat_i`. */
  readonly yResidual: number;
  /** Signed Euclidean perpendicular distance `r_i / sqrt(1 + slope^2)` to the Deming line. */
  readonly orthogonalResidual: number;
  /** Delete-1 leave-one-out Deming slope when sample `i` is omitted. */
  readonly leaveOneOutSlope: number;
  /** Delete-1 leave-one-out Deming intercept when sample `i` is omitted. */
  readonly leaveOneOutIntercept: number;
  /** Tukey jackknife pseudovalue for slope `n * slope - (n - 1) * leaveOneOutSlope`. */
  readonly jackknifePseudoSlope: number;
  /** Tukey jackknife pseudovalue for intercept `n * intercept - (n - 1) * leaveOneOutIntercept`. */
  readonly jackknifePseudoIntercept: number;
}

export interface DemingDecisionLevelEstimate {
  /** Target reference concentration X_c. */
  readonly xLevel: number;
  /** Predicted test-method value `yHat = intercept + slope * xLevel`. */
  readonly predictedY: number;
  /** Estimated systematic bias `predictedY - xLevel` at `xLevel`. */
  readonly systematicBias: number;
  /** Relative systematic bias `100 * (predictedY - xLevel) / xLevel` (%) when `xLevel !== 0`. */
  readonly percentBias: number | undefined;
  /** Exact delete-1 jackknife standard error of `predictedY` (and of `systematicBias`). */
  readonly jackknifeStdErr: number;
  /** `(1 - alpha)` jackknife CI `[low, high]` for `predictedY`. */
  readonly predictedYCi: [number, number];
  /** `(1 - alpha)` jackknife CI `[low, high]` for `systematicBias = predictedY - xLevel`. */
  readonly systematicBiasCi: [number, number];
  /** True iff `0` lies inside `systematicBiasCi` (no statistically significant bias at `xLevel`). */
  readonly zeroBiasAtLevelInCi: boolean;
}

export interface DemingRegressionResult {
  /** Number of paired observations `n >= 3`. */
  readonly n: number;
  /** Error-variance ratio `delta = sigma_y^2 / sigma_x^2 > 0` used in fitting. */
  readonly delta: number;
  /** Two-sided significance level α (default: 0.05). */
  readonly alpha: number;
  /** Confidence level `1 - alpha` (default: 0.95). */
  readonly confidenceLevel: number;
  /** Closed-form Deming slope β₁. */
  readonly slope: number;
  /** Closed-form Deming intercept β₀ = ȳ - β₁ x̄. */
  readonly intercept: number;
  /** Linnet delete-1 jackknife standard error of slope. */
  readonly slopeStdErr: number;
  /** Linnet delete-1 jackknife standard error of intercept. */
  readonly interceptStdErr: number;
  /** Delete-1 jackknife covariance Cov(β̂₁, β̂₀). */
  readonly slopeInterceptCovariance: number;
  /** Jackknife first-order bias estimate `(n - 1) * (mean(slope_(-i)) - slope)` for slope. */
  readonly jackknifeBiasSlope: number;
  /** Jackknife first-order bias estimate `(n - 1) * (mean(intercept_(-i)) - intercept)` for intercept. */
  readonly jackknifeBiasIntercept: number;
  /** `(1 - alpha)` jackknife Student-t confidence interval `[low, high]` for Deming slope. */
  readonly slopeCi: [number, number];
  /** Alias for `slopeCi` (95% CI when `alpha = 0.05`). */
  readonly slopeCi95: [number, number];
  /** `(1 - alpha)` jackknife Student-t confidence interval `[low, high]` for Deming intercept. */
  readonly interceptCi: [number, number];
  /** Alias for `interceptCi` (95% CI when `alpha = 0.05`). */
  readonly interceptCi95: [number, number];
  /** True iff `1` lies within `slopeCi` (no significant proportional bias: `H0: slope = 1` not rejected). */
  readonly unitSlopeInCi: boolean;
  /** True iff `0` lies within `interceptCi` (no significant constant bias: `H0: intercept = 0` not rejected). */
  readonly zeroInterceptInCi: boolean;
  /** True iff `1` is outside `slopeCi` (statistically significant proportional bias). */
  readonly hasProportionalBias: boolean;
  /** True iff `0` is outside `interceptCi` (statistically significant constant/systematic offset). */
  readonly hasConstantBias: boolean;
  /** True iff both `1 in CI_slope` and `0 in CI_intercept` hold simultaneously. */
  readonly methodsEquivalentByDeming: boolean;
  /** Two-sided jackknife t-statistic `(slope - 1) / slopeStdErr` testing `H0: slope = 1`. */
  readonly slopeVsUnitTStat: number;
  /** Two-sided Student-t p-value testing `H0: slope = 1`. */
  readonly slopeVsUnitPValue: number;
  /** Two-sided jackknife t-statistic `intercept / interceptStdErr` testing `H0: intercept = 0`. */
  readonly interceptVsZeroTStat: number;
  /** Two-sided Student-t p-value testing `H0: intercept = 0`. */
  readonly interceptVsZeroPValue: number;
  /** Degrees of freedom used for jackknife Student-t inference (`n - 2` by default). */
  readonly degreesOfFreedom: number;
  /** Exact two-tailed Student-t critical quantile `t_{1 - alpha/2, df}`. */
  readonly tCritical: number;
  /** Sample mean of X. */
  readonly meanX: number;
  /** Sample mean of Y. */
  readonly meanY: number;
  /** Sample variance `s_xx` of X (`df = n - 1`). */
  readonly varX: number;
  /** Sample variance `s_yy` of Y (`df = n - 1`). */
  readonly varY: number;
  /** Sample covariance `s_xy` of X and Y (`df = n - 1`). */
  readonly covXY: number;
  /** Pearson correlation coefficient `r` between X and Y. */
  readonly pearsonR: number;
  /** Ordinary least-squares (Y on X) slope `s_xy / s_xx` for attenuation-bias comparison. */
  readonly olsSlope: number;
  /** Ordinary least-squares (Y on X) intercept `ȳ - olsSlope * x̄`. */
  readonly olsIntercept: number;
  /** Unbiased Deming residual estimate of σ_x (`sqrt(sum(r_i^2) / ((n - 2) * (delta + slope^2)))`). */
  readonly estimatedSigmaX: number;
  /** Unbiased Deming residual estimate of σ_y (`sqrt(delta) * estimatedSigmaX`). */
  readonly estimatedSigmaY: number;
  /** Root-mean-square perpendicular (Euclidean) distance to the Deming line. */
  readonly orthogonalRmse: number;
  /** Weighted Deming objective `sum(delta * (x_i - xHat_i)^2 + (y_i - yHat_i)^2)`. */
  readonly weightedResidualSumOfSquares: number;
  /** Pointwise Deming latent projections, residuals, and leave-one-out jackknife pseudovalues. */
  readonly points: readonly DemingFittedPoint[];
  /** Evaluated bias & jackknife CIs at requested critical `decisionLevels` (empty if none requested). */
  readonly decisionLevelEstimates: readonly DemingDecisionLevelEstimate[];
}

export type BlandAltmanDifferenceDirection = "y-minus-x" | "x-minus-y";

export interface BlandAltmanOptions {
  /**
   * Sign convention for pairwise differences `d_i`:
   * - `"y-minus-x"` (default): `d_i = y_i - x_i` (candidate/test Y minus reference X, consistent with Deming `Y = β₀ + β₁ X`).
   * - `"x-minus-y"`: `d_i = x_i - y_i` (reference X minus candidate Y).
   */
  readonly differenceDirection?: BlandAltmanDifferenceDirection;
  /** Two-sided significance level α in (0, 1) for CIs and Limits of Agreement (default: 0.05). */
  readonly alpha?: number;
  /**
   * Explicit SD multiplier `z` for Limits of Agreement `meanBias ± z * sdDiff`.
   * Defaults to `1.96` (`BLAND_ALTMAN_DEFAULT_LOA_MULTIPLIER_95`) when `alpha === 0.05` and `useExactNormalZ` is false/omitted,
   * or `Φ⁻¹(1 - alpha / 2)` otherwise.
   */
  readonly loaMultiplier?: number;
  /**
   * When `true` and `loaMultiplier` is omitted, uses exact `Φ⁻¹(1 - alpha / 2)` (`1.959963984540054` at `alpha = 0.05`)
   * instead of the canonical Bland & Altman `1.96` constant.
   */
  readonly useExactNormalZ?: boolean;
  /**
   * Optional pre-specified analytical / clinical maximum allowable difference `Δ_max > 0`
   * (CLSI EP09 / ISO 15189 total allowable error bound `[-Δ_max, +Δ_max]`).
   */
  readonly maxAllowableDifference?: number;
  /** Optional sample labels aligned with `(x_i, y_i)`. */
  readonly sampleIds?: readonly (string | undefined)[];
}

export interface BlandAltmanPoint {
  readonly index: number;
  readonly sampleId?: string;
  readonly x: number;
  readonly y: number;
  /** Pairwise average `(x_i + y_i) / 2`. */
  readonly mean: number;
  /** Pairwise difference `d_i` (`y_i - x_i` by default). */
  readonly difference: number;
  /** Relative percent difference `100 * d_i / mean_i` (`undefined` if `mean_i === 0`). */
  readonly percentDifference: number | undefined;
  /** Standardized z-score `(d_i - meanBias) / sdDiff` (`0` when `sdDiff === 0`). */
  readonly zScore: number;
  /** True iff `lowerLoA <= d_i <= upperLoA`. */
  readonly withinLoA: boolean;
}

export interface BlandAltmanTrendDiagnostics {
  /** OLS slope of `difference` regressed on pairwise `mean` (`d = a + b * m`). */
  readonly slope: number;
  /** OLS intercept of `difference` regressed on pairwise `mean`. */
  readonly intercept: number;
  /** Pearson correlation `r` between `difference` and `mean`. */
  readonly correlationR: number;
  /** Two-sided Student-t statistic testing `H0: slope = 0` (`df = n - 2`). */
  readonly tStat: number;
  /** Exact two-sided Student-t p-value testing `H0: slope = 0`. */
  readonly pValue: number;
  /** True iff `pValue < alpha` (differences depend systematically on analyte magnitude). */
  readonly hasProportionalTrend: boolean;
}

export interface BlandAltmanResult {
  /** Number of paired observations `n >= 3`. */
  readonly n: number;
  /** Difference direction (`"y-minus-x"` or `"x-minus-y"`). */
  readonly differenceDirection: BlandAltmanDifferenceDirection;
  /** Human-readable formula for `d_i` (`"y - x"` or `"x - y"`). */
  readonly differenceFormula: "y - x" | "x - y";
  /** Two-sided significance level α (default: 0.05). */
  readonly alpha: number;
  /** Confidence level `1 - alpha` (default: 0.95). */
  readonly confidenceLevel: number;
  /** Mean bias `d̄ = (1/n) ∑ d_i`. */
  readonly meanBias: number;
  /** Sample standard deviation of differences `s_d` (`df = n - 1`). */
  readonly sdDifferences: number;
  /** Standard error of mean bias `s_d / sqrt(n)`. */
  readonly meanBiasStdErr: number;
  /** `(1 - alpha)` Student-t confidence interval `[low, high]` for `meanBias` (`df = n - 1`). */
  readonly meanBiasCi: [number, number];
  /** Alias for `meanBiasCi` (95% CI when `alpha = 0.05`). */
  readonly meanBiasCi95: [number, number];
  /** True iff `0` lies inside `meanBiasCi` (no significant average paired bias). */
  readonly zeroBiasInCi: boolean;
  /** Paired Student-t statistic `meanBias / meanBiasStdErr` (`df = n - 1`). */
  readonly pairedTStat: number;
  /** Exact two-sided paired Student-t p-value testing `H0: E[d] = 0`. */
  readonly pairedPValue: number;
  /** SD multiplier used for Limits of Agreement (`1.96` by default at `alpha = 0.05`). */
  readonly loaMultiplier: number;
  /** Half-width of Limits of Agreement `loaMultiplier * sdDifferences`. */
  readonly loaHalfWidth: number;
  /** Full width `upperLoA - lowerLoA = 2 * loaMultiplier * sdDifferences`. */
  readonly loaSpan: number;
  /** Lower Limit of Agreement `meanBias - loaMultiplier * sdDifferences`. */
  readonly lowerLoA: number;
  /** Upper Limit of Agreement `meanBias + loaMultiplier * sdDifferences`. */
  readonly upperLoA: number;
  /** Tuple `[lowerLoA, upperLoA]`. */
  readonly limitsOfAgreement: [number, number];
  /** Bland & Altman (1999) standard error of each LoA bound `s_d * sqrt(1/n + z^2 / (2*(n - 1)))`. */
  readonly loaStdErr: number;
  /** `(1 - alpha)` Student-t CI `[low, high]` for `lowerLoA` (`df = n - 1`). */
  readonly lowerLoACi: [number, number];
  /** `(1 - alpha)` Student-t CI `[low, high]` for `upperLoA` (`df = n - 1`). */
  readonly upperLoACi: [number, number];
  /** Degrees of freedom `n - 1` used for paired bias & LoA Student-t CIs. */
  readonly degreesOfFreedom: number;
  /** Exact two-tailed Student-t critical quantile `t_{1 - alpha/2, n - 1}`. */
  readonly tCritical: number;
  /** Mean relative percent difference `100 * d_i / mean_i` across pairs with `mean_i !== 0`. */
  readonly meanPercentBias: number | undefined;
  /** Count of observations falling within `[lowerLoA, upperLoA]`. */
  readonly withinLoACount: number;
  /** Count of observations falling strictly outside `[lowerLoA, upperLoA]`. */
  readonly outsideLoACount: number;
  /** Fraction `withinLoACount / n` in `[0, 1]`. */
  readonly withinLoAFraction: number;
  /** Regression diagnostics testing whether `d_i` trends linearly with magnitude `(x_i + y_i)/2`. */
  readonly trend: BlandAltmanTrendDiagnostics;
  /** Echoed `maxAllowableDifference` (`Δ_max`) if provided. */
  readonly maxAllowableDifference: number | undefined;
  /** True iff `[lowerLoA, upperLoA]` lies inside `[-Δ_max, +Δ_max]` (`undefined` when `maxAllowableDifference` omitted). */
  readonly loaWithinAllowableDifference: boolean | undefined;
  /** Stricter CLSI criterion: outer 95% CIs `[lowerLoACi[0], upperLoACi[1]]` lie inside `[-Δ_max, +Δ_max]`. */
  readonly loaCiWithinAllowableDifference: boolean | undefined;
  /** Pointwise Bland-Altman coordinates and agreement flags. */
  readonly points: readonly BlandAltmanPoint[];
}

export type MethodAgreementClassification =
  | "equivalent"
  | "constant_bias_only"
  | "proportional_bias_only"
  | "constant_and_proportional_bias"
  | "excessive_random_scatter";

export interface MethodComparisonOptions
  extends DemingRegressionOptions,
    BlandAltmanOptions {}

export interface MethodComparisonResult {
  readonly deming: DemingRegressionResult;
  readonly blandAltman: BlandAltmanResult;
  readonly classification: MethodAgreementClassification;
  /** Concise chemometrics & clinical/analytical method-validation diagnostic summary. */
  readonly summary: string;
}

/**
 * Lanczos approximation for `ln(Γ(z))` (g = 7, N = 9) accurate to ~15 significant digits for `z > 0`.
 */
function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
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

  const shifted = z - 1;
  let sum = coefficients[0];
  for (let i = 1; i < coefficients.length; i++) {
    sum += coefficients[i]! / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}

/**
 * Modified Lentz continued-fraction evaluation for the regularized incomplete beta function `I_x(a, b)`
 * when `0 < x <= (a + 1) / (a + b + 2)`, preserving full precision in both `x` and `oneMinusX = 1 - x`.
 */
function incompleteBetaContinuedFraction(
  x: number,
  oneMinusX: number,
  a: number,
  b: number,
): number {
  const fpMin = 1e-300;
  const eps = 1e-15;
  const maxIter = 200;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1.0;
  let d = 1.0 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1.0 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1.0 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1.0 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1.0 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1.0 / d;
    const del = d * c;
    h *= del;

    if (Math.abs(del - 1.0) <= eps) {
      break;
    }
  }

  const logBeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(oneMinusX) - logBeta) / a;
  return front * h;
}

/**
 * Exact regularized incomplete beta function `I_x(a, b)` for `x in [0, 1]`, `a > 0`, `b > 0`.
 */
export function regularizedIncompleteBeta(
  x: number,
  a: number,
  b: number,
  explicitOneMinusX?: number,
): number {
  if (!(a > 0) || !(b > 0) || !Number.isFinite(a) || !Number.isFinite(b)) {
    throw new RangeError(`Beta shape parameters a (${a}) and b (${b}) must be finite and > 0.`);
  }
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new RangeError(`Incomplete beta argument x (${x}) must lie in [0, 1].`);
  }
  if (x === 0) return 0;
  if (x === 1) return 1;

  const oneMinusX =
    explicitOneMinusX !== undefined && explicitOneMinusX >= 0 && explicitOneMinusX <= 1
      ? explicitOneMinusX
      : 1 - x;

  if (oneMinusX === 0) return 1;

  const symmetrySplit = (a + 1) / (a + b + 2);
  if (x < symmetrySplit) {
    return incompleteBetaContinuedFraction(x, oneMinusX, a, b);
  }
  return 1 - incompleteBetaContinuedFraction(oneMinusX, x, b, a);
}

/**
 * Exact two-tailed Student-t p-value `P(|T_df| >= |tStat|)` for `df >= 1`.
 */
export function studentTPValueTwoTailed(tStat: number, df: number): number {
  if (!Number.isFinite(df) || !(df > 0)) {
    throw new RangeError(`Degrees of freedom (${df}) must be finite and > 0.`);
  }
  if (Number.isNaN(tStat)) {
    throw new RangeError("t-statistic must not be NaN.");
  }
  if (!Number.isFinite(tStat)) {
    return 0;
  }
  if (tStat === 0) {
    return 1;
  }
  const t2 = tStat * tStat;
  const denom = df + t2;
  const x = df / denom;
  const oneMinusX = t2 / denom;
  return Math.min(1, Math.max(0, regularizedIncompleteBeta(x, 0.5 * df, 0.5, oneMinusX)));
}

/**
 * Complementary error function `erfc(x)` accurate to `< 1.5e-16` using segmented rational/series evaluation,
 * supporting `normalCdf` refinement for double-precision normal quantiles.
 */
function normalCdf(z: number): number {
  if (!Number.isFinite(z)) {
    return z > 0 ? 1 : 0;
  }
  if (z === 0) return 0.5;
  // Use relation with regularized incomplete gamma / beta:
  // For standard normal Z, Z^2 ~ ChiSquare(1), and via Student-t limit or Marsaglia series:
  const absZ = Math.abs(z);
  if (absZ > 37.5) {
    return z > 0 ? 1 : 0;
  }
  let tail: number;
  if (absZ < 3.5) {
    // Marsaglia (2004) Taylor series for Φ(z) = 0.5 + φ(z) * (z + z^3/3 + z^5/(3*5) + ...)
    const z2 = absZ * absZ;
    let term = absZ;
    let sum = absZ;
    for (let k = 3; k <= 199; k += 2) {
      term *= z2 / k;
      const next = sum + term;
      if (next === sum) break;
      sum = next;
    }
    const pdf = Math.exp(-0.5 * z2) / Math.sqrt(2 * Math.PI);
    const cdfPos = Math.min(1, 0.5 + pdf * sum);
    return z > 0 ? cdfPos : 1 - cdfPos;
  } else {
    // Laplace continued fraction for Mill's ratio R(z) = (1 - Φ(z)) / φ(z) for |z| >= 3.5:
    // R(z) = 1 / (z + 1 / (z + 2 / (z + 3 / (z + ...))))
    let cf = 0;
    for (let k = 80; k >= 1; k--) {
      cf = k / (absZ + cf);
    }
    const mills = 1 / (absZ + cf);
    const pdf = Math.exp(-0.5 * absZ * absZ) / Math.sqrt(2 * Math.PI);
    tail = pdf * mills;
    return z > 0 ? 1 - tail : tail;
  }
}

/**
 * Inverse standard normal quantile `Φ⁻¹(p)` for `p in (0, 1)`, accurate to ~15 significant digits
 * (Acklam rational seed + Halley refinement).
 */
export function normalQuantile(p: number): number {
  if (!Number.isFinite(p) || !(p > 0 && p < 1)) {
    throw new RangeError(`Probability p (${p}) must lie strictly in (0, 1).`);
  }
  if (p === 0.5) return 0;

  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.38357751867269e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  let z: number;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    z =
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    z =
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    z =
      -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
  }

  // Two Halley refinements for full IEEE-754 precision
  const invSqrt2Pi = 1 / Math.sqrt(2 * Math.PI);
  for (let iter = 0; iter < 2; iter++) {
    const err = normalCdf(z) - p;
    const pdf = invSqrt2Pi * Math.exp(-0.5 * z * z);
    if (pdf <= 0) break;
    const u = err / pdf;
    z -= u / (1 + 0.5 * z * u);
  }
  return z;
}

/**
 * Exact two-tailed Student-t critical value `t_{1 - alpha/2, df}` solving `P(|T_df| >= t) = alpha`
 * to ~15 significant digits for any `df >= 1` and `alpha in (0, 1)`.
 */
export function studentTCriticalTwoTailed(alpha: number, df: number): number {
  if (!Number.isFinite(alpha) || !(alpha > 0 && alpha < 1)) {
    throw new RangeError(`Significance level alpha (${alpha}) must lie strictly in (0, 1).`);
  }
  if (!Number.isFinite(df) || !(df >= 1)) {
    throw new RangeError(`Degrees of freedom (${df}) must be finite and >= 1.`);
  }

  // Exact closed-form solutions for df = 1 (Cauchy) and df = 2
  if (df === 1) {
    return Math.tan(0.5 * Math.PI * (1 - alpha));
  }
  if (df === 2) {
    const oneMinusAlpha = 1 - alpha;
    return oneMinusAlpha / Math.sqrt(alpha * (1 - 0.5 * alpha));
  }

  // Cornish-Fisher 4-term asymptotic seed
  const z = normalQuantile(1 - 0.5 * alpha);
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  let t =
    z +
    (z3 + z) / (4 * df) +
    (5 * z5 + 16 * z3 + 3 * z) / (96 * df * df) +
    (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df * df * df);
  if (!(t > 0)) {
    t = Math.max(z, 1e-6);
  }

  const logAlpha = Math.log(alpha);
  const logPdfPrefactor =
    logGamma(0.5 * (df + 1)) - logGamma(0.5 * df) - 0.5 * Math.log(df * Math.PI);

  // Log-probability Newton-Raphson iterations: h(t) = ln(p_two_tailed(t)) - ln(alpha)
  for (let iter = 0; iter < 8; iter++) {
    const pVal = studentTPValueTwoTailed(t, df);
    if (!(pVal > 0)) break;
    const logErr = Math.log(pVal) - logAlpha;
    if (Math.abs(logErr) <= 1e-15) break;

    const pdf = Math.exp(logPdfPrefactor - 0.5 * (df + 1) * Math.log(1 + (t * t) / df));
    const step = (pVal / (2 * pdf)) * logErr;
    const candidate = t + step;
    t = candidate > 0 ? candidate : 0.5 * t;
    if (Math.abs(step) <= 1e-15 * t) break;
  }

  return t;
}

interface CoreMomentsAndDeming {
  readonly meanX: number;
  readonly meanY: number;
  readonly sxx: number;
  readonly syy: number;
  readonly sxy: number;
  readonly slope: number;
  readonly intercept: number;
}

/**
 * Numerically stable two-pass centered Deming parameter solver on an array of `(x, y)` values,
 * optionally skipping a single `omitIndex` (`-1` for full sample).
 */
function solveClosedFormDemingCore(
  x: readonly number[],
  y: readonly number[],
  delta: number,
  omitIndex: number,
): CoreMomentsAndDeming {
  const totalLen = x.length;
  const n = omitIndex >= 0 ? totalLen - 1 : totalLen;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < totalLen; i++) {
    if (i === omitIndex) continue;
    sumX += x[i]!;
    sumY += y[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sumDx2 = 0;
  let sumDy2 = 0;
  let sumDxy = 0;
  for (let i = 0; i < totalLen; i++) {
    if (i === omitIndex) continue;
    const dx = x[i]! - meanX;
    const dy = y[i]! - meanY;
    sumDx2 += dx * dx;
    sumDy2 += dy * dy;
    sumDxy += dx * dy;
  }

  const invDf = 1 / (n - 1);
  const sxx = sumDx2 * invDf;
  const syy = sumDy2 * invDf;
  const sxy = sumDxy * invDf;

  if (!(sxx > 0)) {
    throw new RangeError(
      omitIndex >= 0
        ? `Leave-one-out subsample (omitting index ${omitIndex}) has zero variance in X; at least 3 non-degenerate X values are required.`
        : "Reference method X values have zero variance; Deming regression requires spread across X.",
    );
  }

  const d = syy - delta * sxx;

  // Handle zero covariance edge case cleanly
  const zeroCovThreshold = 1e-15 * Math.sqrt(sxx * Math.max(syy, 0));
  if (Math.abs(sxy) <= zeroCovThreshold && syy > 0) {
    if (d >= 0) {
      throw new RangeError(
        "Deming regression slope is vertical/indeterminate because sample covariance s_xy = 0 while s_yy >= delta * s_xx.",
      );
    }
    return {
      meanX,
      meanY,
      sxx,
      syy,
      sxy,
      slope: 0,
      intercept: meanY,
    };
  }

  if (syy === 0 && sxy === 0) {
    return {
      meanX,
      meanY,
      sxx,
      syy,
      sxy,
      slope: 0,
      intercept: meanY,
    };
  }

  // Overflow-safe radical sqrt(d^2 + 4 * delta * sxy^2) avoiding extra sqrt(delta) rounding on moderate inputs
  let radical: number;
  if (Math.abs(d) < 1e150 && delta * sxy * sxy < 1e300) {
    radical = Math.sqrt(d * d + 4 * delta * sxy * sxy);
  } else {
    radical = Math.hypot(d, 2 * Math.sqrt(delta) * sxy);
  }

  // Cancellation-free root selection for s_xy * beta_1^2 - (s_yy - delta * s_xx) * beta_1 - delta * s_xy = 0
  let slope: number;
  if (d >= 0) {
    slope = (d + radical) / (2 * sxy);
  } else {
    slope = (2 * delta * sxy) / (radical - d);
  }

  const intercept = meanY - slope * meanX;
  return { meanX, meanY, sxx, syy, sxy, slope, intercept };
}

function validatePairedArrays(
  x: readonly number[],
  y: readonly number[],
): void {
  if (!Array.isArray(x) || !Array.isArray(y)) {
    throw new TypeError("Method comparison inputs x and y must both be numeric arrays.");
  }
  if (x.length !== y.length) {
    throw new RangeError(
      `Paired measurement arrays must have identical length (received x.length = ${x.length}, y.length = ${y.length}).`,
    );
  }
  if (x.length < 3) {
    throw new RangeError(
      `At least 3 paired observations are required for Deming regression and Bland-Altman inference (received n = ${x.length}).`,
    );
  }
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    if (!Number.isFinite(xi) || !Number.isFinite(yi)) {
      throw new RangeError(
        `Non-finite measurement encountered at index ${i}: (x = ${xi}, y = ${yi}).`,
      );
    }
  }
}

function resolveVarianceRatioDelta(options?: DemingRegressionOptions): number {
  const hasDelta = options?.delta !== undefined;
  const hasSigmaX = options?.sigmaX !== undefined;
  const hasSigmaY = options?.sigmaY !== undefined;

  if (hasSigmaX !== hasSigmaY) {
    throw new RangeError(
      "Both sigmaX and sigmaY must be supplied together when specifying analytical error standard deviations.",
    );
  }

  let derivedDelta: number | undefined;
  if (hasSigmaX && hasSigmaY) {
    const sx = options!.sigmaX!;
    const sy = options!.sigmaY!;
    if (!Number.isFinite(sx) || !(sx > 0) || !Number.isFinite(sy) || !(sy > 0)) {
      throw new RangeError(
        `Analytical standard deviations sigmaX (${sx}) and sigmaY (${sy}) must be finite and strictly > 0.`,
      );
    }
    derivedDelta = (sy * sy) / (sx * sx);
  }

  if (hasDelta) {
    const d = options!.delta!;
    if (!Number.isFinite(d) || !(d > 0)) {
      throw new RangeError(
        `Deming variance ratio delta = sigma_y^2 / sigma_x^2 (${d}) must be a finite number strictly > 0.`,
      );
    }
    if (derivedDelta !== undefined && Math.abs(d - derivedDelta) > 1e-9 * Math.max(1, d)) {
      throw new RangeError(
        `Inconsistent Deming variance specification: delta (${d}) disagrees with (sigmaY / sigmaX)^2 (${derivedDelta}).`,
      );
    }
    return d;
  }

  return derivedDelta ?? DEFAULT_DEMING_VARIANCE_RATIO_DELTA;
}

/**
 * Extracts parallel `(x, y, sampleIds)` vectors from an array of `MethodComparisonPair` records.
 */
export function unpackMethodComparisonPairs(pairs: readonly MethodComparisonPair[]): {
  readonly x: number[];
  readonly y: number[];
  readonly sampleIds: (string | undefined)[];
} {
  if (!Array.isArray(pairs)) {
    throw new TypeError("pairs must be an array of { x, y } measurement objects.");
  }
  const x: number[] = new Array<number>(pairs.length);
  const y: number[] = new Array<number>(pairs.length);
  const sampleIds: (string | undefined)[] = new Array<string | undefined>(pairs.length);
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i]!;
    x[i] = pair.x;
    y[i] = pair.y;
    sampleIds[i] = pair.sampleId;
  }
  return { x, y, sampleIds };
}

/**
 * Fits closed-form Deming errors-in-variables linear regression (`Y = intercept + slope * X`)
 * with arbitrary variance ratio `delta = sigma_y^2 / sigma_x^2 > 0` and Linnet (1990, 1993)
 * delete-1 Tukey jackknife standard errors and `(1 - alpha)` Student-t confidence intervals.
 */
export function fitDemingRegression(
  x: readonly number[],
  y: readonly number[],
  options?: DemingRegressionOptions,
): DemingRegressionResult {
  validatePairedArrays(x, y);
  const n = x.length;
  const delta = resolveVarianceRatioDelta(options);
  const alpha = options?.alpha ?? DEFAULT_SIGNIFICANCE_ALPHA;
  if (!Number.isFinite(alpha) || !(alpha > 0 && alpha < 1)) {
    throw new RangeError(`Significance level alpha (${alpha}) must lie strictly in (0, 1).`);
  }

  const dfMode: JackknifeDegreesOfFreedomMode = options?.jackknifeDfMode ?? "n-2";
  const degreesOfFreedom = dfMode === "n-1" ? n - 1 : n - 2;
  const tCritical = studentTCriticalTwoTailed(alpha, degreesOfFreedom);

  // 1. Full-sample closed-form Deming regression
  const full = solveClosedFormDemingCore(x, y, delta, -1);
  const { meanX, meanY, sxx, syy, sxy, slope, intercept } = full;

  const pearsonR =
    syy > 0 ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : 0;
  const olsSlope = sxy / sxx;
  const olsIntercept = meanY - olsSlope * meanX;

  // 2. Delete-1 leave-one-out jackknife replications & Tukey pseudovalues
  const looSlopes = new Array<number>(n);
  const looIntercepts = new Array<number>(n);
  const pseudoSlopes = new Array<number>(n);
  const pseudoIntercepts = new Array<number>(n);

  let sumLooSlope = 0;
  let sumLooIntercept = 0;

  for (let i = 0; i < n; i++) {
    const loo = solveClosedFormDemingCore(x, y, delta, i);
    looSlopes[i] = loo.slope;
    looIntercepts[i] = loo.intercept;
    pseudoSlopes[i] = n * slope - (n - 1) * loo.slope;
    pseudoIntercepts[i] = n * intercept - (n - 1) * loo.intercept;
    sumLooSlope += loo.slope;
    sumLooIntercept += loo.intercept;
  }

  const meanLooSlope = sumLooSlope / n;
  const meanLooIntercept = sumLooIntercept / n;

  let sumSqDevSlope = 0;
  let sumSqDevIntercept = 0;
  let sumCrossDev = 0;

  for (let i = 0; i < n; i++) {
    const dSlope = looSlopes[i]! - meanLooSlope;
    const dIntercept = looIntercepts[i]! - meanLooIntercept;
    sumSqDevSlope += dSlope * dSlope;
    sumSqDevIntercept += dIntercept * dIntercept;
    sumCrossDev += dSlope * dIntercept;
  }

  const jackFactor = (n - 1) / n;

  // 3. Pointwise latent projections, orthogonal/Deming residuals & error variance estimates
  const denomDeltaSlope2 = delta + slope * slope;
  const invSqrtOnePlusSlope2 = 1 / Math.sqrt(1 + slope * slope);

  let sumRawResidualSq = 0;
  let sumOrthogonalResidualSq = 0;
  let weightedResidualSumOfSquares = 0;

  const points: DemingFittedPoint[] = new Array<DemingFittedPoint>(n);
  for (let i = 0; i < n; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    const yLinearAtRawX = intercept + slope * xi;
    const rawVerticalResidual = yi - yLinearAtRawX;

    const xHat = xi + (slope / denomDeltaSlope2) * rawVerticalResidual;
    const yHat = yi - (delta / denomDeltaSlope2) * rawVerticalResidual;
    const xResidual = xi - xHat;
    const yResidual = yi - yHat;
    const orthogonalResidual = rawVerticalResidual * invSqrtOnePlusSlope2;

    sumRawResidualSq += rawVerticalResidual * rawVerticalResidual;
    sumOrthogonalResidualSq += orthogonalResidual * orthogonalResidual;
    weightedResidualSumOfSquares += delta * xResidual * xResidual + yResidual * yResidual;

    const sampleId = options?.sampleIds?.[i];
    points[i] = {
      index: i,
      ...(sampleId !== undefined ? { sampleId } : {}),
      x: xi,
      y: yi,
      yLinearAtRawX,
      rawVerticalResidual,
      xHat,
      yHat,
      xResidual,
      yResidual,
      orthogonalResidual,
      leaveOneOutSlope: looSlopes[i]!,
      leaveOneOutIntercept: looIntercepts[i]!,
      jackknifePseudoSlope: pseudoSlopes[i]!,
      jackknifePseudoIntercept: pseudoIntercepts[i]!,
    };
  }

  const orthogonalRmse = Math.sqrt(sumOrthogonalResidualSq / n);
  const characteristicScale = Math.max(1, Math.sqrt(sxx + syy));
  const isExactCollinear = orthogonalRmse <= 1e-14 * characteristicScale;

  const slopeStdErr = isExactCollinear ? 0 : Math.sqrt(jackFactor * sumSqDevSlope);
  const interceptStdErr = isExactCollinear ? 0 : Math.sqrt(jackFactor * sumSqDevIntercept);
  const slopeInterceptCovariance = isExactCollinear ? 0 : jackFactor * sumCrossDev;

  const jackknifeBiasSlope = isExactCollinear ? 0 : (n - 1) * (meanLooSlope - slope);
  const jackknifeBiasIntercept = isExactCollinear
    ? 0
    : (n - 1) * (meanLooIntercept - intercept);

  const slopeHalfWidth = tCritical * slopeStdErr;
  const interceptHalfWidth = tCritical * interceptStdErr;

  const slopeCi: [number, number] = [slope - slopeHalfWidth, slope + slopeHalfWidth];
  const interceptCi: [number, number] = [
    intercept - interceptHalfWidth,
    intercept + interceptHalfWidth,
  ];

  // Degenerate zero-SE tolerance prevents IEEE-754 1-ULP (~2e-16) drift on exact noiseless y = x lines
  const exactTolSlope = slopeStdErr === 0 ? 1e-12 * Math.max(1, Math.abs(slope)) : 0;
  const exactTolIntercept =
    interceptStdErr === 0 ? 1e-12 * Math.max(1, Math.abs(meanX), Math.abs(meanY)) : 0;

  const unitSlopeInCi =
    slopeCi[0] - exactTolSlope <= 1 && 1 <= slopeCi[1] + exactTolSlope;
  const zeroInterceptInCi =
    interceptCi[0] - exactTolIntercept <= 0 && 0 <= interceptCi[1] + exactTolIntercept;

  let slopeVsUnitTStat: number;
  let slopeVsUnitPValue: number;
  if (slopeStdErr === 0) {
    if (unitSlopeInCi) {
      slopeVsUnitTStat = 0;
      slopeVsUnitPValue = 1;
    } else {
      slopeVsUnitTStat = slope > 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      slopeVsUnitPValue = 0;
    }
  } else {
    slopeVsUnitTStat = (slope - 1) / slopeStdErr;
    slopeVsUnitPValue = studentTPValueTwoTailed(slopeVsUnitTStat, degreesOfFreedom);
  }

  let interceptVsZeroTStat: number;
  let interceptVsZeroPValue: number;
  if (interceptStdErr === 0) {
    if (zeroInterceptInCi) {
      interceptVsZeroTStat = 0;
      interceptVsZeroPValue = 1;
    } else {
      interceptVsZeroTStat =
        intercept > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      interceptVsZeroPValue = 0;
    }
  } else {
    interceptVsZeroTStat = intercept / interceptStdErr;
    interceptVsZeroPValue = studentTPValueTwoTailed(interceptVsZeroTStat, degreesOfFreedom);
  }

  const estimatedSigmaXSq = isExactCollinear
    ? 0
    : sumRawResidualSq / ((n - 2) * denomDeltaSlope2);
  const estimatedSigmaX = Math.sqrt(Math.max(0, estimatedSigmaXSq));
  const estimatedSigmaY = Math.sqrt(delta) * estimatedSigmaX;

  // 4. Optional critical medical / analytical decision-level evaluations
  const decisionLevels = options?.decisionLevels ?? [];
  const decisionLevelEstimates: DemingDecisionLevelEstimate[] = decisionLevels.map(
    (xLevel) => {
      if (!Number.isFinite(xLevel)) {
        throw new RangeError(`Decision level (${xLevel}) must be a finite number.`);
      }
      const predictedY = intercept + slope * xLevel;
      const systematicBias = predictedY - xLevel;
      const percentBias = xLevel !== 0 ? (100 * systematicBias) / xLevel : undefined;

      let jackknifeStdErr = 0;
      if (!isExactCollinear) {
        let sumLooPred = 0;
        const looPreds = new Array<number>(n);
        for (let i = 0; i < n; i++) {
          const predI = looIntercepts[i]! + looSlopes[i]! * xLevel;
          looPreds[i] = predI;
          sumLooPred += predI;
        }
        const meanLooPred = sumLooPred / n;
        let sumSqPred = 0;
        for (let i = 0; i < n; i++) {
          const dev = looPreds[i]! - meanLooPred;
          sumSqPred += dev * dev;
        }
        jackknifeStdErr = Math.sqrt(jackFactor * sumSqPred);
      }

      const hw = tCritical * jackknifeStdErr;
      const predictedYCi: [number, number] = [predictedY - hw, predictedY + hw];
      const systematicBiasCi: [number, number] = [
        systematicBias - hw,
        systematicBias + hw,
      ];
      const levelTol =
        jackknifeStdErr === 0 ? 1e-12 * Math.max(1, Math.abs(xLevel)) : 0;
      const zeroBiasAtLevelInCi =
        systematicBiasCi[0] - levelTol <= 0 && 0 <= systematicBiasCi[1] + levelTol;

      return {
        xLevel,
        predictedY,
        systematicBias,
        percentBias,
        jackknifeStdErr,
        predictedYCi,
        systematicBiasCi,
        zeroBiasAtLevelInCi,
      };
    },
  );

  return {
    n,
    delta,
    alpha,
    confidenceLevel: 1 - alpha,
    slope,
    intercept,
    slopeStdErr,
    interceptStdErr,
    slopeInterceptCovariance,
    jackknifeBiasSlope,
    jackknifeBiasIntercept,
    slopeCi,
    slopeCi95: slopeCi,
    interceptCi,
    interceptCi95: interceptCi,
    unitSlopeInCi,
    zeroInterceptInCi,
    hasProportionalBias: !unitSlopeInCi,
    hasConstantBias: !zeroInterceptInCi,
    methodsEquivalentByDeming: unitSlopeInCi && zeroInterceptInCi,
    slopeVsUnitTStat,
    slopeVsUnitPValue,
    interceptVsZeroTStat,
    interceptVsZeroPValue,
    degreesOfFreedom,
    tCritical,
    meanX,
    meanY,
    varX: sxx,
    varY: syy,
    covXY: sxy,
    pearsonR,
    olsSlope,
    olsIntercept,
    estimatedSigmaX,
    estimatedSigmaY,
    orthogonalRmse,
    weightedResidualSumOfSquares,
    points,
    decisionLevelEstimates,
  };
}

/**
 * Computes Bland-Altman method-agreement statistics: pairwise means `(x_i + y_i)/2`,
 * differences `d_i`, mean bias with exact Student-t CI, `±1.96 SD` Limits of Agreement
 * with Bland-Altman (1999) CIs, difference-vs-magnitude trend regression, and optional
 * total allowable analytical error compliance.
 */
export function computeBlandAltmanAgreement(
  x: readonly number[],
  y: readonly number[],
  options?: BlandAltmanOptions,
): BlandAltmanResult {
  validatePairedArrays(x, y);
  const n = x.length;

  const differenceDirection: BlandAltmanDifferenceDirection =
    options?.differenceDirection ?? "y-minus-x";
  const differenceFormula = differenceDirection === "y-minus-x" ? "y - x" : "x - y";

  const alpha = options?.alpha ?? DEFAULT_SIGNIFICANCE_ALPHA;
  if (!Number.isFinite(alpha) || !(alpha > 0 && alpha < 1)) {
    throw new RangeError(`Significance level alpha (${alpha}) must lie strictly in (0, 1).`);
  }

  let loaMultiplier: number;
  if (options?.loaMultiplier !== undefined) {
    if (!Number.isFinite(options.loaMultiplier) || !(options.loaMultiplier > 0)) {
      throw new RangeError(
        `Limits-of-Agreement multiplier (${options.loaMultiplier}) must be finite and > 0.`,
      );
    }
    loaMultiplier = options.loaMultiplier;
  } else if (alpha === DEFAULT_SIGNIFICANCE_ALPHA && !options?.useExactNormalZ) {
    loaMultiplier = BLAND_ALTMAN_DEFAULT_LOA_MULTIPLIER_95;
  } else {
    loaMultiplier = normalQuantile(1 - 0.5 * alpha);
  }

  const maxAllowableDifference = options?.maxAllowableDifference;
  if (
    maxAllowableDifference !== undefined &&
    (!Number.isFinite(maxAllowableDifference) || !(maxAllowableDifference > 0))
  ) {
    throw new RangeError(
      `maxAllowableDifference (${maxAllowableDifference}) must be finite and strictly > 0.`,
    );
  }

  const means = new Array<number>(n);
  const diffs = new Array<number>(n);
  const pctDiffs = new Array<number | undefined>(n);

  let sumDiff = 0;
  let sumMean = 0;
  let sumPctDiff = 0;
  let pctCount = 0;

  for (let i = 0; i < n; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    const m = 0.5 * (xi + yi);
    const d = differenceDirection === "y-minus-x" ? yi - xi : xi - yi;
    means[i] = m;
    diffs[i] = d;
    sumMean += m;
    sumDiff += d;
    if (m !== 0) {
      const pct = (100 * d) / m;
      pctDiffs[i] = pct;
      sumPctDiff += pct;
      pctCount++;
    } else {
      pctDiffs[i] = undefined;
    }
  }

  const meanBias = sumDiff / n;
  const meanOfMeans = sumMean / n;
  const meanPercentBias = pctCount > 0 ? sumPctDiff / pctCount : undefined;

  let sumSqDiff = 0;
  let sumSqMean = 0;
  let sumCrossMeanDiff = 0;

  for (let i = 0; i < n; i++) {
    const dd = diffs[i]! - meanBias;
    const dm = means[i]! - meanOfMeans;
    sumSqDiff += dd * dd;
    sumSqMean += dm * dm;
    sumCrossMeanDiff += dm * dd;
  }

  const degreesOfFreedom = n - 1;
  const sdDifferences = Math.sqrt(sumSqDiff / degreesOfFreedom);
  const meanBiasStdErr = sdDifferences / Math.sqrt(n);
  const tCritical = studentTCriticalTwoTailed(alpha, degreesOfFreedom);

  const biasHalfWidth = tCritical * meanBiasStdErr;
  const meanBiasCi: [number, number] = [
    meanBias - biasHalfWidth,
    meanBias + biasHalfWidth,
  ];

  const zeroTol =
    meanBiasStdErr === 0 ? 1e-12 * Math.max(1, Math.abs(meanOfMeans)) : 0;
  const zeroBiasInCi =
    meanBiasCi[0] - zeroTol <= 0 && 0 <= meanBiasCi[1] + zeroTol;

  let pairedTStat: number;
  let pairedPValue: number;
  if (meanBiasStdErr === 0) {
    if (zeroBiasInCi) {
      pairedTStat = 0;
      pairedPValue = 1;
    } else {
      pairedTStat = meanBias > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      pairedPValue = 0;
    }
  } else {
    pairedTStat = meanBias / meanBiasStdErr;
    pairedPValue = studentTPValueTwoTailed(pairedTStat, degreesOfFreedom);
  }

  const loaHalfWidth = loaMultiplier * sdDifferences;
  const lowerLoA = meanBias - loaHalfWidth;
  const upperLoA = meanBias + loaHalfWidth;
  const limitsOfAgreement: [number, number] = [lowerLoA, upperLoA];
  const loaSpan = upperLoA - lowerLoA;

  // Bland & Altman (1999) Eq. (2.2) exact asymptotic variance of LoA bounds:
  // SE(LoA) = s_d * sqrt(1/n + z^2 / (2 * (n - 1)))
  const loaStdErr =
    sdDifferences *
    Math.sqrt(1 / n + (loaMultiplier * loaMultiplier) / (2 * (n - 1)));
  const loaCiHalfWidth = tCritical * loaStdErr;
  const lowerLoACi: [number, number] = [
    lowerLoA - loaCiHalfWidth,
    lowerLoA + loaCiHalfWidth,
  ];
  const upperLoACi: [number, number] = [
    upperLoA - loaCiHalfWidth,
    upperLoA + loaCiHalfWidth,
  ];

  // Proportional bias trend regression: d_i = a + b * m_i (df = n - 2)
  let trendSlope = 0;
  let trendIntercept = meanBias;
  let trendR = 0;
  let trendTStat = 0;
  let trendPValue = 1;

  if (sumSqMean > 0) {
    trendSlope = sumCrossMeanDiff / sumSqMean;
    trendIntercept = meanBias - trendSlope * meanOfMeans;
    if (sumSqDiff > 0) {
      trendR = Math.max(
        -1,
        Math.min(1, sumCrossMeanDiff / Math.sqrt(sumSqMean * sumSqDiff)),
      );
      const rssTrend = Math.max(0, sumSqDiff - trendSlope * sumCrossMeanDiff);
      const trendDf = n - 2;
      const seSlope = Math.sqrt(rssTrend / (trendDf * sumSqMean));
      if (seSlope === 0) {
        if (Math.abs(trendSlope) <= 1e-13) {
          trendTStat = 0;
          trendPValue = 1;
        } else {
          trendTStat =
            trendSlope > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
          trendPValue = 0;
        }
      } else {
        trendTStat = trendSlope / seSlope;
        trendPValue = studentTPValueTwoTailed(trendTStat, trendDf);
      }
    }
  }

  const trend: BlandAltmanTrendDiagnostics = {
    slope: trendSlope,
    intercept: trendIntercept,
    correlationR: trendR,
    tStat: trendTStat,
    pValue: trendPValue,
    hasProportionalTrend: trendPValue < alpha,
  };

  // Pointwise evaluation & LoA coverage count
  const loaBoundaryTol = 1e-12 * Math.max(1, sdDifferences, Math.abs(meanBias));
  let withinLoACount = 0;
  const points: BlandAltmanPoint[] = new Array<BlandAltmanPoint>(n);

  for (let i = 0; i < n; i++) {
    const d = diffs[i]!;
    const zScore = sdDifferences > 0 ? (d - meanBias) / sdDifferences : 0;
    const withinLoA =
      d >= lowerLoA - loaBoundaryTol && d <= upperLoA + loaBoundaryTol;
    if (withinLoA) {
      withinLoACount++;
    }
    const sampleId = options?.sampleIds?.[i];
    points[i] = {
      index: i,
      ...(sampleId !== undefined ? { sampleId } : {}),
      x: x[i]!,
      y: y[i]!,
      mean: means[i]!,
      difference: d,
      percentDifference: pctDiffs[i],
      zScore,
      withinLoA,
    };
  }

  const loaWithinAllowableDifference =
    maxAllowableDifference !== undefined
      ? lowerLoA >= -maxAllowableDifference && upperLoA <= maxAllowableDifference
      : undefined;
  const loaCiWithinAllowableDifference =
    maxAllowableDifference !== undefined
      ? lowerLoACi[0] >= -maxAllowableDifference &&
        upperLoACi[1] <= maxAllowableDifference
      : undefined;

  return {
    n,
    differenceDirection,
    differenceFormula,
    alpha,
    confidenceLevel: 1 - alpha,
    meanBias,
    sdDifferences,
    meanBiasStdErr,
    meanBiasCi,
    meanBiasCi95: meanBiasCi,
    zeroBiasInCi,
    pairedTStat,
    pairedPValue,
    loaMultiplier,
    loaHalfWidth,
    loaSpan,
    lowerLoA,
    upperLoA,
    limitsOfAgreement,
    loaStdErr,
    lowerLoACi,
    upperLoACi,
    degreesOfFreedom,
    tCritical,
    meanPercentBias,
    withinLoACount,
    outsideLoACount: n - withinLoACount,
    withinLoAFraction: withinLoACount / n,
    trend,
    maxAllowableDifference,
    loaWithinAllowableDifference,
    loaCiWithinAllowableDifference,
    points,
  };
}

/**
 * Runs a complete CLSI EP09 / analytical chemometrics method-comparison workflow combining
 * closed-form Deming errors-in-variables regression (with Linnet delete-1 jackknife CIs)
 * and Bland-Altman Limits-of-Agreement analysis.
 */
export function compareAnalyticalMethods(
  x: readonly number[],
  y: readonly number[],
  options?: MethodComparisonOptions,
): MethodComparisonResult {
  const deming = fitDemingRegression(x, y, options);
  const blandAltman = computeBlandAltmanAgreement(x, y, options);

  let classification: MethodAgreementClassification;
  if (deming.hasConstantBias && deming.hasProportionalBias) {
    classification = "constant_and_proportional_bias";
  } else if (deming.hasProportionalBias) {
    classification = "proportional_bias_only";
  } else if (deming.hasConstantBias) {
    classification = "constant_bias_only";
  } else if (blandAltman.loaWithinAllowableDifference === false) {
    classification = "excessive_random_scatter";
  } else {
    classification = "equivalent";
  }

  const ciPct = ((1 - deming.alpha) * 100).toFixed(0);
  const summary =
    `Deming (delta=${deming.delta.toFixed(3)}, n=${deming.n}): ` +
    `Y = ${deming.intercept.toFixed(4)} [${deming.interceptCi[0].toFixed(4)}, ${deming.interceptCi[1].toFixed(4)}] + ` +
    `${deming.slope.toFixed(4)} [${deming.slopeCi[0].toFixed(4)}, ${deming.slopeCi[1].toFixed(4)}] * X ` +
    `(${ciPct}% jackknife CI; 1 in CI_slope=${deming.unitSlopeInCi}, 0 in CI_intercept=${deming.zeroInterceptInCi}); ` +
    `Bland-Altman (${blandAltman.differenceFormula}): bias=${blandAltman.meanBias.toFixed(4)}, ` +
    `LoA=[${blandAltman.lowerLoA.toFixed(4)}, ${blandAltman.upperLoA.toFixed(4)}] (±${blandAltman.loaMultiplier} SD) -> ${classification}.`;

  return {
    deming,
    blandAltman,
    classification,
    summary,
  };
}
