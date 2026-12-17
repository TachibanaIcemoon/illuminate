/**
 * Analytical Weighted Calibration (`1`, `1/x`, `1/x^2`), Mandel Linearity & Lack-of-Fit `F`-Test Engine
 *
 * Implements deterministic chemometric and bioanalytical calibration algorithms:
 * 1. Weighted Least-Squares (WLS) Linear Calibration (`"1"`, `"1/x"`, `"1/x^2"`) with exact parameter
 *    standard errors, Student-t confidence intervals, back-calculated concentrations, and `%RE`.
 * 2. Weighting Scheme Selection by `sum(|%RE|)` across `LLOQ..ULOQ` (Almeida et al., J. Chromatogr. B 2002)
 *    with FDA/EMA ICH M10 bioanalytical accuracy criteria (`<= 20%` at LLOQ, `<= 15%` elsewhere, >= 75% passing).
 * 3. Replicate Pure-Error vs Lack-of-Fit (LOF) ANOVA `F`-Test (`SS_Res = SS_LOF + SS_PE`, `F = MS_LOF / MS_PE`)
 *    for both unweighted and weighted calibration models.
 * 4. Mandel's Linearity / Quadratic Curvature `F`-Test (ISO 8466-1 / ISO 8466-2, Mandel 1964) solved via
 *    centered w-orthogonal polynomials to eliminate Vandermonde ill-conditioning.
 * 5. Inverse Prediction (unknown concentration back-calculation from 1 or k replicate signals) with
 *    ISO 8466-1 / Miller & Miller heteroscedastic 95% confidence intervals and exact Fieller's theorem intervals.
 */

/** Canonical analytical calibration weighting schemes. */
export const CALIBRATION_WEIGHTING_SCHEMES = ["1", "1/x", "1/x^2"] as const;

/** Calibration weighting factor selector: unweighted (`"1"`), inverse concentration (`"1/x"`), or inverse squared concentration (`"1/x^2"`). */
export type CalibrationWeightingScheme = (typeof CALIBRATION_WEIGHTING_SCHEMES)[number];

/** FDA / EMA / ICH M10 maximum allowable absolute percentage relative error (|%RE|) at LLOQ (20%). */
export const FDA_EMA_LLOQ_MAX_ABS_PERCENT_RE = 20;

/** FDA / EMA / ICH M10 maximum allowable absolute percentage relative error (|%RE|) at non-LLOQ calibrators (15%). */
export const FDA_EMA_NON_LLOQ_MAX_ABS_PERCENT_RE = 15;

/** FDA / EMA / ICH M10 minimum fraction of calibration standards required to meet accuracy limits (75%). */
export const FDA_EMA_MIN_PASSING_CALIBRATOR_FRACTION = 0.75;

/** Default two-sided / upper-tail significance level alpha = 0.05 (95% confidence). */
export const DEFAULT_SIGNIFICANCE_ALPHA = 0.05;

export interface CalibrationPoint {
  /** Nominal (known) standard concentration x_i. Must be > 0 for `"1/x"`, `"1/x^2"`, and `%RE` evaluation. */
  readonly concentration: number;
  /** Measured instrument response y_i (e.g. peak area, peak-area ratio vs internal standard, absorbance). */
  readonly response: number;
}

export type CalibrationPointInput =
  | CalibrationPoint
  | {
      readonly x: number;
      readonly y: number;
    };

export interface WeightedCalibrationFitOptions {
  /** Weighting scheme: `"1"` (default), `"1/x"`, or `"1/x^2"`. */
  readonly weighting?: CalibrationWeightingScheme;
  /** Significance level alpha in (0, 1) for 100*(1 - alpha)% confidence intervals (default: 0.05). */
  readonly alpha?: number;
  /** Explicit Lower Limit of Quantitation override (defaults to minimum calibrator concentration). */
  readonly lloq?: number;
  /** Explicit Upper Limit of Quantitation override (defaults to maximum calibrator concentration). */
  readonly uloq?: number;
  /** Maximum allowable |%RE| at LLOQ (default: 20%). */
  readonly lloqMaxAbsPercentRe?: number;
  /** Maximum allowable |%RE| at non-LLOQ standards (default: 15%). */
  readonly nonLloqMaxAbsPercentRe?: number;
}

export interface EvaluatedCalibrationPoint {
  readonly index: number;
  readonly concentration: number;
  readonly response: number;
  readonly weight: number;
  readonly predictedResponse: number;
  readonly responseResidual: number;
  readonly backCalculatedConcentration: number;
  /** Percentage relative error `%RE = 100 * (x_hat - x) / x` (`undefined` only when concentration === 0). */
  readonly percentRelativeError: number | undefined;
  /** Absolute percentage relative error `|%RE|` (`undefined` only when concentration === 0). */
  readonly absPercentRelativeError: number | undefined;
  readonly isLloq: boolean;
  readonly isUloq: boolean;
  /** Applicable FDA/EMA accuracy threshold (`20` at LLOQ, `15` elsewhere by default). */
  readonly maxAllowedAbsPercentRe: number;
  /** True when `|%RE| <= maxAllowedAbsPercentRe`. */
  readonly passesFdaEmaCriterion: boolean;
}

export interface WeightedCalibrationModel {
  readonly weighting: CalibrationWeightingScheme;
  readonly n: number;
  readonly degreesOfFreedom: number;
  /** Fitted slope b1 in y = b0 + b1 * x. */
  readonly slope: number;
  /** Fitted intercept b0 in y = b0 + b1 * x. */
  readonly intercept: number;
  readonly slopeStdErr: number | undefined;
  readonly interceptStdErr: number | undefined;
  /** Two-sided 100*(1 - alpha)% Student-t confidence interval for slope (`undefined` when df < 1). */
  readonly slopeCi: [number, number] | undefined;
  /** Two-sided 100*(1 - alpha)% Student-t confidence interval for intercept (`undefined` when df < 1). */
  readonly interceptCi: [number, number] | undefined;
  /** Weighted coefficient of determination R² in [0, 1]. */
  readonly rSquared: number;
  /** Signed weighted correlation coefficient r in [-1, 1]. */
  readonly correlationR: number;
  /** Weighted residual standard deviation s_w = sqrt(RSS_w / (n - 2)) (`undefined` when df < 1). */
  readonly residualStdDev: number | undefined;
  /** Weighted residual sum of squares sum(w_i * (y_i - y_hat_i)^2). */
  readonly weightedRss: number;
  /** Sum of calibration weights W = sum(w_i). */
  readonly weightSum: number;
  /** Weighted centroid of x: sum(w_i * x_i) / W. */
  readonly weightedMeanX: number;
  /** Weighted centroid of y: sum(w_i * y_i) / W. */
  readonly weightedMeanY: number;
  /** Centered weighted sum of squares S_{xx,w} = sum(w_i * (x_i - x_bar_w)^2). */
  readonly sxxWeighted: number;
  readonly alpha: number;
  readonly tCritical: number | undefined;
  readonly lloq: number;
  readonly uloq: number;
  readonly lloqMaxAbsPercentRe: number;
  readonly nonLloqMaxAbsPercentRe: number;
  /** Almeida criterion sum(|%RE_i|) across non-zero standards in LLOQ..ULOQ. */
  readonly sumAbsPercentRe: number;
  /** Mean |%RE_i| across non-zero standards. */
  readonly meanAbsPercentRe: number;
  /** Maximum |%RE_i| across all non-zero standards. */
  readonly maxAbsPercentRe: number;
  /** Maximum |%RE_i| among LLOQ standards. */
  readonly maxAbsPercentReAtLloq: number;
  /** Maximum |%RE_i| among non-LLOQ standards. */
  readonly maxAbsPercentReElsewhere: number;
  /** Number of calibrators meeting FDA/EMA |%RE| criteria. */
  readonly passingPointCount: number;
  /** Fraction of calibrators meeting FDA/EMA |%RE| criteria. */
  readonly passingFraction: number;
  /** True when all standards at LLOQ satisfy |%RE| <= 20% (or configured LLOQ limit). */
  readonly lloqPasses: boolean;
  /** True when all standards at ULOQ satisfy |%RE| <= 15% (or configured non-LLOQ limit). */
  readonly uloqPasses: boolean;
  /** True when every single calibration standard meets its FDA/EMA |%RE| threshold. */
  readonly allPointsPassFdaEma: boolean;
  /** True when >= 75% of standards pass AND both LLOQ and ULOQ pass (ICH M10 rule). */
  readonly passesIchM10SeventyFivePercentRule: boolean;
  readonly evaluatedPoints: readonly EvaluatedCalibrationPoint[];
}

export interface WeightingComparisonOptions extends Omit<WeightedCalibrationFitOptions, "weighting"> {}

export interface WeightingRankingEntry {
  readonly rank: number;
  readonly weighting: CalibrationWeightingScheme;
  readonly sumAbsPercentRe: number;
  readonly meanAbsPercentRe: number;
  readonly maxAbsPercentReAtLloq: number;
  readonly maxAbsPercentReElsewhere: number;
  readonly rSquared: number;
  readonly allPointsPassFdaEma: boolean;
  readonly passesIchM10SeventyFivePercentRule: boolean;
  readonly model: WeightedCalibrationModel;
}

export interface WeightingComparisonResult {
  /** Optimal weighting minimizing `sum(|%RE|)` across `LLOQ..ULOQ` (parsimony tie-break: `"1"` -> `"1/x"` -> `"1/x^2"`). */
  readonly recommendedWeighting: CalibrationWeightingScheme;
  readonly recommendedModel: WeightedCalibrationModel;
  readonly lloq: number;
  readonly uloq: number;
  /** All three weighting schemes ordered from lowest `sum(|%RE|)` (rank 1) to highest (rank 3). */
  readonly rankings: readonly WeightingRankingEntry[];
  readonly modelsByWeighting: Readonly<Record<CalibrationWeightingScheme, WeightedCalibrationModel>>;
}

export interface LackOfFitLevelSummary {
  readonly concentration: number;
  readonly replicateCount: number;
  readonly levelWeight: number;
  readonly totalLevelWeight: number;
  readonly meanResponse: number;
  readonly predictedResponse: number;
  readonly meanResidual: number;
  /** Unweighted sample variance within this level (`0` when replicateCount === 1). */
  readonly withinLevelVariance: number;
  /** Weighted pure-error sum of squares contributed by this level. */
  readonly pureErrorSsContribution: number;
  /** Weighted lack-of-fit sum of squares contributed by this level. */
  readonly lackOfFitSsContribution: number;
}

export interface LackOfFitFTestOptions {
  readonly weighting?: CalibrationWeightingScheme;
  readonly alpha?: number;
}

export interface LackOfFitFTestResult {
  readonly weighting: CalibrationWeightingScheme;
  readonly totalObservations: number;
  readonly distinctLevelCount: number;
  readonly ssResidual: number;
  readonly dfResidual: number;
  readonly ssLackOfFit: number;
  readonly dfLackOfFit: number;
  readonly msLackOfFit: number;
  readonly ssPureError: number;
  readonly dfPureError: number;
  readonly msPureError: number;
  readonly fStatistic: number;
  readonly fCritical: number;
  readonly pValue: number;
  readonly alpha: number;
  /** True when pValue < alpha (significant lack of fit; linear model rejected). */
  readonly hasSignificantLackOfFit: boolean;
  /** True when pValue >= alpha (linear calibration model is adequate relative to replicate pure error). */
  readonly isLinearModelAdequate: boolean;
  readonly levels: readonly LackOfFitLevelSummary[];
}

export interface MandelLinearityTestOptions {
  readonly weighting?: CalibrationWeightingScheme;
  /** Significance level alpha in (0, 1) (default: 0.05; ISO 8466-1 often uses 0.01 or 0.05). */
  readonly alpha?: number;
}

export interface MandelQuadraticCoefficients {
  /** Constant term c0 in y = c0 + c1 * x + c2 * x^2. */
  readonly c0: number;
  /** First-order coefficient c1 in y = c0 + c1 * x + c2 * x^2. */
  readonly c1: number;
  /** Second-order curvature coefficient c2 in y = c0 + c1 * x + c2 * x^2. */
  readonly c2: number;
  /** Standard error of quadratic curvature term c2. */
  readonly c2StdErr: number;
  /** Signed Student-t ratio c2 / SE(c2) (note: t^2 === fStatistic). */
  readonly c2TStatistic: number;
}

export interface MandelLinearityTestResult {
  readonly weighting: CalibrationWeightingScheme;
  readonly n: number;
  /** Linear residual sum of squares RSS_1 (df1 = n - 2). */
  readonly rssLinear: number;
  readonly dfLinear: number;
  /** Linear residual standard deviation s_{y1} = sqrt(RSS_1 / (n - 2)). */
  readonly syLinear: number;
  readonly rSquaredLinear: number;
  /** Quadratic residual sum of squares RSS_2 (df2 = n - 3). */
  readonly rssQuadratic: number;
  readonly dfQuadratic: number;
  /** Quadratic residual standard deviation s_{y2} = sqrt(RSS_2 / (n - 3)). */
  readonly syQuadratic: number;
  readonly rSquaredQuadratic: number;
  /** Mandel difference of residual variances DeltaS^2 = RSS_1 - RSS_2 >= 0. */
  readonly deltaRss: number;
  /** Numerator degrees of freedom (always 1). */
  readonly dfNumerator: 1;
  /** Denominator degrees of freedom (n - 3). */
  readonly dfDenominator: number;
  /** Mandel F-statistic = (RSS_1 - RSS_2) / s_{y2}^2 ~ F(1, n - 3). */
  readonly fStatistic: number;
  readonly fCritical: number;
  readonly pValue: number;
  readonly alpha: number;
  /** True when pValue < alpha (quadratic model fits significantly better than linear). */
  readonly hasSignificantCurvature: boolean;
  /** True when pValue >= alpha (no statistically significant quadratic curvature). */
  readonly isLinear: boolean;
  readonly quadraticCoefficients: MandelQuadraticCoefficients;
}

export interface InversePredictionOptions {
  /** Number of replicate measurements averaged into `unknownResponse` when a scalar mean response is passed (default: 1). */
  readonly replicateCount?: number;
  /** Significance level alpha in (0, 1) for `ci` and Fieller interval (default: `model.alpha`, typically 0.05 -> 95% CI). */
  readonly alpha?: number;
  /** Optional explicit observation weight w_0 > 0 for the unknown sample (defaults to `1`, `1/xHat`, or `1/xHat^2` matching `model.weighting`). */
  readonly unknownWeight?: number;
}

export interface InversePredictionResult {
  readonly meanUnknownResponse: number;
  readonly replicateCount: number;
  /** Back-calculated concentration x_hat = (y_0_bar - b0) / b1. */
  readonly predictedConcentration: number;
  /** Observation weight w_0 assigned at x_hat under the calibration weighting model. */
  readonly observationWeight: number;
  /** ISO 8466-1 / Miller & Miller standard error of inverse prediction s_{x0} (`undefined` when df < 1). */
  readonly standardError: number | undefined;
  /** Half-width t_{0.975, df} * s_{x0} of the 95% confidence interval (`undefined` when df < 1). */
  readonly halfWidth95: number | undefined;
  /** Standard ISO 8466-1 / Miller & Miller 95% inverse prediction confidence interval `[low, high]`. */
  readonly ci95: [number, number] | undefined;
  /** Confidence interval at configured `alpha` (equals `ci95` when `alpha === 0.05`). */
  readonly ci: [number, number] | undefined;
  /** Fieller's slope significance index g = (t * SE(b1) / b1)^2 at 95% confidence (`undefined` when df < 1). */
  readonly fiellerG95: number | undefined;
  /** Exact asymmetric 95% Fieller fiducial confidence interval `[low, high]` (`undefined` when df < 1 or g >= 1). */
  readonly fiellerCi95: [number, number] | undefined;
  readonly alpha: number;
  /** True when `predictedConcentration` lies within `[model.lloq, model.uloq]`. */
  readonly isWithinCalibrationRange: boolean;
}

export interface CalibrationSuiteOptions extends WeightingComparisonOptions {
  /** Force a specific weighting instead of automatically selecting the `sum(|%RE|)` winner. */
  readonly selectedWeighting?: CalibrationWeightingScheme;
  /** Optional unknown sample response(s) for immediate inverse prediction on the selected model. */
  readonly unknownResponses?: ReadonlyArray<number | ReadonlyArray<number>>;
}

export interface CalibrationSuiteResult {
  readonly weightingComparison: WeightingComparisonResult;
  readonly selectedWeighting: CalibrationWeightingScheme;
  readonly selectedModel: WeightedCalibrationModel;
  /** Mandel's linearity test on the selected weighting (`undefined` if n < 4 or distinct levels < 3). */
  readonly mandelTest: MandelLinearityTestResult | undefined;
  /** Replicate pure-error vs lack-of-fit ANOVA F-test on the selected weighting (`undefined` if distinct levels < 3 or no replicates exist). */
  readonly lackOfFitTest: LackOfFitFTestResult | undefined;
  readonly unknownPredictions: readonly InversePredictionResult[];
}

/**
 * Lanczos approximation for ln(Gamma(z)) accurate to ~15 significant digits for z > 0.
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
 * Modified Lentz's continued-fraction evaluation for the regularized incomplete beta function I_x(a, b).
 */
function incompleteBetaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 250;
  const epsilon = 2.220446049250313e-16;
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

    if (Math.abs(delta - 1) <= epsilon) {
      break;
    }
  }

  return h;
}

/**
 * Regularized incomplete beta function I_x(a, b) for x in [0, 1], a > 0, b > 0.
 * Accepts optional `oneMinusX` (= 1 - x) to preserve full precision when x is close to 1.
 */
function regularizedIncompleteBeta(
  a: number,
  b: number,
  x: number,
  explicitOneMinusX?: number,
): number {
  if (x <= 0) {
    return 0;
  }
  const oneMinusX = explicitOneMinusX ?? 1 - x;
  if (x >= 1 || oneMinusX <= 0) {
    return 1;
  }

  const logPrefactor =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(oneMinusX);
  if (logPrefactor < -745) {
    return x < (a + 1) / (a + b + 2) ? 0 : 1;
  }
  const prefactor = Math.exp(logPrefactor);

  if (x < (a + 1) / (a + b + 2)) {
    return (prefactor * incompleteBetaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (prefactor * incompleteBetaContinuedFraction(b, a, oneMinusX)) / b;
}

function validateAlpha(alpha: number | undefined): number {
  const resolved = alpha ?? DEFAULT_SIGNIFICANCE_ALPHA;
  if (!Number.isFinite(resolved) || !(resolved > 0 && resolved < 1)) {
    throw new RangeError(
      `Significance level alpha (${resolved}) must be strictly between 0 and 1.`,
    );
  }
  return resolved;
}

function validateWeighting(weighting: CalibrationWeightingScheme | undefined): CalibrationWeightingScheme {
  const resolved = weighting ?? "1";
  if (resolved !== "1" && resolved !== "1/x" && resolved !== "1/x^2") {
    throw new RangeError(
      `Unsupported calibration weighting "${String(resolved)}"; expected "1", "1/x", or "1/x^2".`,
    );
  }
  return resolved;
}

/**
 * Exact upper-tail p-value P(F_{df1, df2} >= fStatistic) for Snedecor's F-distribution.
 */
export function fDistributionUpperTailPValue(
  fStatistic: number,
  df1: number,
  df2: number,
): number {
  if (!Number.isFinite(df1) || !(df1 > 0) || !Number.isFinite(df2) || !(df2 > 0)) {
    throw new RangeError(
      `F-distribution degrees of freedom must be positive finite numbers (received df1=${df1}, df2=${df2}).`,
    );
  }
  if (Number.isNaN(fStatistic) || fStatistic < 0) {
    throw new RangeError(`F-statistic (${fStatistic}) must be non-negative.`);
  }
  if (fStatistic === 0) {
    return 1;
  }
  if (!Number.isFinite(fStatistic)) {
    return 0;
  }

  const denom = df1 * fStatistic + df2;
  const w = df2 / denom;
  const oneMinusW = (df1 * fStatistic) / denom;
  return Math.min(1, Math.max(0, regularizedIncompleteBeta(0.5 * df2, 0.5 * df1, w, oneMinusW)));
}

/**
 * Exact upper-tail critical value F_{1 - alpha}(df1, df2) satisfying P(F_{df1, df2} >= F_crit) = alpha.
 * Solves in log-odds space z = ln((df1 / df2) * F) to eliminate `1 - w` cancellation in both tails.
 */
export function fDistributionCriticalValue(
  df1: number,
  df2: number,
  alpha: number = DEFAULT_SIGNIFICANCE_ALPHA,
): number {
  if (!Number.isFinite(df1) || !(df1 > 0) || !Number.isFinite(df2) || !(df2 > 0)) {
    throw new RangeError(
      `F-distribution degrees of freedom must be positive finite numbers (received df1=${df1}, df2=${df2}).`,
    );
  }
  const validAlpha = validateAlpha(alpha);

  const upperTailAtLogRatio = (z: number): number => {
    let w: number;
    let oneMinusW: number;
    if (z >= 0) {
      const emz = Math.exp(-z);
      w = emz / (1 + emz);
      oneMinusW = 1 / (1 + emz);
    } else {
      const ez = Math.exp(z);
      w = 1 / (1 + ez);
      oneMinusW = ez / (1 + ez);
    }
    return regularizedIncompleteBeta(0.5 * df2, 0.5 * df1, w, oneMinusW);
  };

  // As z increases (F increases), upper-tail p-value decreases monotonically from 1 to 0.
  let zLow = -40;
  while (upperTailAtLogRatio(zLow) <= validAlpha && zLow > -650) {
    zLow *= 2;
  }
  let zHigh = 40;
  while (upperTailAtLogRatio(zHigh) >= validAlpha && zHigh < 650) {
    zHigh *= 2;
  }

  for (let iter = 0; iter < 110; iter += 1) {
    const zMid = 0.5 * (zLow + zHigh);
    if (upperTailAtLogRatio(zMid) > validAlpha) {
      zLow = zMid;
    } else {
      zHigh = zMid;
    }
  }

  return (df2 / df1) * Math.exp(0.5 * (zLow + zHigh));
}

/**
 * Exact two-tailed Student-t critical value t_{1 - alpha/2, df} for df >= 1.
 * Uses the exact analytical identity t_{1 - alpha/2, df} = sqrt(F_{1 - alpha}(1, df)).
 */
export function studentTCriticalTwoTailed(
  df: number,
  alpha: number = DEFAULT_SIGNIFICANCE_ALPHA,
): number {
  if (!Number.isFinite(df) || !(df > 0)) {
    throw new RangeError(`Student-t degrees of freedom (${df}) must be a positive finite number.`);
  }
  const validAlpha = validateAlpha(alpha);
  if (df === 1) {
    return Math.tan(0.5 * (1 - validAlpha) * Math.PI);
  }
  if (df === 2) {
    const conf = 1 - validAlpha;
    return Math.sqrt((2 * conf * conf) / (1 - conf * conf));
  }
  return Math.sqrt(fDistributionCriticalValue(1, df, validAlpha));
}

function normalizeCalibrationPoints(
  points: ReadonlyArray<CalibrationPointInput>,
  minCount: number,
): CalibrationPoint[] {
  if (!Array.isArray(points) || points.length < minCount) {
    throw new RangeError(
      `At least ${minCount} calibration points are required (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  const normalized: CalibrationPoint[] = new Array<CalibrationPoint>(points.length);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Calibration point at index ${i} must be an object.`);
    }

    const concentration = "concentration" in pt ? pt.concentration : pt.x;
    const response = "response" in pt ? pt.response : pt.y;

    if (typeof concentration !== "number" || !Number.isFinite(concentration)) {
      throw new RangeError(
        `Calibration point at index ${i} has non-finite concentration (${String(concentration)}).`,
      );
    }
    if (typeof response !== "number" || !Number.isFinite(response)) {
      throw new RangeError(
        `Calibration point at index ${i} has non-finite response (${String(response)}).`,
      );
    }

    normalized[i] = { concentration, response };
  }

  return normalized;
}

function computePointWeight(concentration: number, weighting: CalibrationWeightingScheme): number {
  if (weighting === "1") {
    return 1;
  }
  if (!(concentration > 0)) {
    throw new RangeError(
      `Weighting "${weighting}" requires strictly positive nominal concentrations (received ${concentration}).`,
    );
  }
  if (weighting === "1/x") {
    return 1 / concentration;
  }
  return 1 / (concentration * concentration);
}

interface CoreWlsFit {
  readonly n: number;
  readonly weights: readonly number[];
  readonly weightSum: number;
  readonly meanX: number;
  readonly meanY: number;
  readonly sxx: number;
  readonly sxy: number;
  readonly syy: number;
  readonly slope: number;
  readonly intercept: number;
  readonly predictedY: readonly number[];
  readonly residualsY: readonly number[];
  readonly weightedRss: number;
  readonly rSquared: number;
  readonly correlationR: number;
}

function solveCoreWlsLinear(
  points: readonly CalibrationPoint[],
  weighting: CalibrationWeightingScheme,
): CoreWlsFit {
  const n = points.length;
  const weights: number[] = new Array<number>(n);
  let weightSum = 0;
  let weightedXSum = 0;
  let weightedYSum = 0;

  for (let i = 0; i < n; i += 1) {
    const pt = points[i]!;
    const w = computePointWeight(pt.concentration, weighting);
    weights[i] = w;
    weightSum += w;
    weightedXSum += w * pt.concentration;
    weightedYSum += w * pt.response;
  }

  if (!(weightSum > 0) || !Number.isFinite(weightSum)) {
    throw new RangeError("Total calibration weight must be finite and positive.");
  }

  const meanX = weightedXSum / weightSum;
  const meanY = weightedYSum / weightSum;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const pt = points[i]!;
    const w = weights[i]!;
    const dx = pt.concentration - meanX;
    const dy = pt.response - meanY;
    sxx += w * dx * dx;
    sxy += w * dx * dy;
    syy += w * dy * dy;
  }

  if (!(sxx > 1e-30)) {
    throw new RangeError(
      "Calibration requires at least two distinct concentration levels (S_xx > 0).",
    );
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  const predictedY: number[] = new Array<number>(n);
  const residualsY: number[] = new Array<number>(n);
  let weightedRss = 0;
  for (let i = 0; i < n; i += 1) {
    const yHat = intercept + slope * points[i]!.concentration;
    const residual = points[i]!.response - yHat;
    predictedY[i] = yHat;
    residualsY[i] = residual;
    weightedRss += weights[i]! * residual * residual;
  }

  const rSquared =
    syy <= 0
      ? weightedRss <= 1e-24
        ? 1
        : 0
      : Math.min(1, Math.max(0, 1 - weightedRss / syy));

  const correlationR =
    syy <= 0
      ? Math.sign(slope)
      : Math.min(1, Math.max(-1, sxy / Math.sqrt(sxx * syy)));

  return {
    n,
    weights,
    weightSum,
    meanX,
    meanY,
    sxx,
    sxy,
    syy,
    slope,
    intercept,
    predictedY,
    residualsY,
    weightedRss,
    rSquared,
    correlationR,
  };
}

function areConcentrationsEqual(a: number, b: number): boolean {
  const scale = Math.max(1, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= 1e-11 * scale;
}

/**
 * Fits an analytical linear calibration curve y = b0 + b1 * x under weighting `"1"`, `"1/x"`, or `"1/x^2"`,
 * computing back-calculated concentrations, `%RE`, `sum(|%RE|)`, and FDA/EMA accuracy gates.
 */
export function fitWeightedCalibration(
  points: ReadonlyArray<CalibrationPointInput>,
  options?: WeightedCalibrationFitOptions,
): WeightedCalibrationModel {
  const normalized = normalizeCalibrationPoints(points, 2);
  const weighting = validateWeighting(options?.weighting);
  const alpha = validateAlpha(options?.alpha);

  const lloqMaxAbsPercentRe = options?.lloqMaxAbsPercentRe ?? FDA_EMA_LLOQ_MAX_ABS_PERCENT_RE;
  const nonLloqMaxAbsPercentRe =
    options?.nonLloqMaxAbsPercentRe ?? FDA_EMA_NON_LLOQ_MAX_ABS_PERCENT_RE;
  if (!Number.isFinite(lloqMaxAbsPercentRe) || !(lloqMaxAbsPercentRe > 0)) {
    throw new RangeError(
      `lloqMaxAbsPercentRe (${lloqMaxAbsPercentRe}) must be a positive finite percentage.`,
    );
  }
  if (!Number.isFinite(nonLloqMaxAbsPercentRe) || !(nonLloqMaxAbsPercentRe > 0)) {
    throw new RangeError(
      `nonLloqMaxAbsPercentRe (${nonLloqMaxAbsPercentRe}) must be a positive finite percentage.`,
    );
  }

  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i]!.concentration < 0) {
      throw new RangeError(
        `Calibration point at index ${i} has negative concentration (${normalized[i]!.concentration}).`,
      );
    }
  }

  const fit = solveCoreWlsLinear(normalized, weighting);
  if (Math.abs(fit.slope) <= 1e-30) {
    throw new RangeError(
      "Fitted calibration slope is zero; back-calculated concentrations and inverse prediction are undefined.",
    );
  }

  const positiveConcentrations = normalized
    .map((pt) => pt.concentration)
    .filter((c) => c > 0);
  const allConcentrations = normalized.map((pt) => pt.concentration);

  const defaultLloq =
    positiveConcentrations.length > 0
      ? Math.min(...positiveConcentrations)
      : Math.min(...allConcentrations);
  const defaultUloq = Math.max(...allConcentrations);

  const lloq = options?.lloq ?? defaultLloq;
  const uloq = options?.uloq ?? defaultUloq;
  if (!Number.isFinite(lloq) || !Number.isFinite(uloq) || lloq > uloq) {
    throw new RangeError(
      `Invalid calibration range LLOQ (${lloq}) .. ULOQ (${uloq}); expected finite LLOQ <= ULOQ.`,
    );
  }

  const degreesOfFreedom = fit.n - 2;
  let residualStdDev: number | undefined;
  let slopeStdErr: number | undefined;
  let interceptStdErr: number | undefined;
  let tCritical: number | undefined;
  let slopeCi: [number, number] | undefined;
  let interceptCi: [number, number] | undefined;

  if (degreesOfFreedom >= 1) {
    const s2 = fit.weightedRss / degreesOfFreedom;
    residualStdDev = Math.sqrt(s2);
    slopeStdErr = Math.sqrt(s2 / fit.sxx);
    interceptStdErr = Math.sqrt(s2 * (1 / fit.weightSum + (fit.meanX * fit.meanX) / fit.sxx));
    tCritical = studentTCriticalTwoTailed(degreesOfFreedom, alpha);
    slopeCi = [fit.slope - tCritical * slopeStdErr, fit.slope + tCritical * slopeStdErr];
    interceptCi = [
      fit.intercept - tCritical * interceptStdErr,
      fit.intercept + tCritical * interceptStdErr,
    ];
  }

  const evaluatedPoints: EvaluatedCalibrationPoint[] = new Array<EvaluatedCalibrationPoint>(fit.n);
  let sumAbsPercentRe = 0;
  let nonZeroCount = 0;
  let maxAbsPercentRe = 0;
  let maxAbsPercentReAtLloq = 0;
  let maxAbsPercentReElsewhere = 0;
  let passingPointCount = 0;
  let lloqPointCount = 0;
  let uloqPointCount = 0;
  let lloqPasses = true;
  let uloqPasses = true;

  for (let i = 0; i < fit.n; i += 1) {
    const pt = normalized[i]!;
    const backCalculatedConcentration = (pt.response - fit.intercept) / fit.slope;
    const isLloq = areConcentrationsEqual(pt.concentration, lloq);
    const isUloq = areConcentrationsEqual(pt.concentration, uloq);
    const maxAllowedAbsPercentRe = isLloq ? lloqMaxAbsPercentRe : nonLloqMaxAbsPercentRe;

    let percentRelativeError: number | undefined;
    let absPercentRelativeError: number | undefined;
    let passesFdaEmaCriterion = true;

    if (pt.concentration !== 0) {
      percentRelativeError =
        (100 * (backCalculatedConcentration - pt.concentration)) / pt.concentration;
      absPercentRelativeError = Math.abs(percentRelativeError);
      sumAbsPercentRe += absPercentRelativeError;
      nonZeroCount += 1;
      if (absPercentRelativeError > maxAbsPercentRe) {
        maxAbsPercentRe = absPercentRelativeError;
      }
      if (isLloq) {
        if (absPercentRelativeError > maxAbsPercentReAtLloq) {
          maxAbsPercentReAtLloq = absPercentRelativeError;
        }
      } else if (absPercentRelativeError > maxAbsPercentReElsewhere) {
        maxAbsPercentReElsewhere = absPercentRelativeError;
      }
      passesFdaEmaCriterion = absPercentRelativeError <= maxAllowedAbsPercentRe + 1e-12;
    }

    if (passesFdaEmaCriterion) {
      passingPointCount += 1;
    }
    if (isLloq) {
      lloqPointCount += 1;
      if (!passesFdaEmaCriterion) {
        lloqPasses = false;
      }
    }
    if (isUloq) {
      uloqPointCount += 1;
      if (!passesFdaEmaCriterion) {
        uloqPasses = false;
      }
    }

    evaluatedPoints[i] = {
      index: i,
      concentration: pt.concentration,
      response: pt.response,
      weight: fit.weights[i]!,
      predictedResponse: fit.predictedY[i]!,
      responseResidual: fit.residualsY[i]!,
      backCalculatedConcentration,
      percentRelativeError,
      absPercentRelativeError,
      isLloq,
      isUloq,
      maxAllowedAbsPercentRe,
      passesFdaEmaCriterion,
    };
  }

  if (lloqPointCount === 0) {
    lloqPasses = false;
  }
  if (uloqPointCount === 0) {
    uloqPasses = false;
  }

  const meanAbsPercentRe = nonZeroCount > 0 ? sumAbsPercentRe / nonZeroCount : 0;
  const passingFraction = passingPointCount / fit.n;
  const allPointsPassFdaEma = passingPointCount === fit.n;
  const passesIchM10SeventyFivePercentRule =
    passingFraction + 1e-12 >= FDA_EMA_MIN_PASSING_CALIBRATOR_FRACTION &&
    lloqPasses &&
    uloqPasses;

  return {
    weighting,
    n: fit.n,
    degreesOfFreedom,
    slope: fit.slope,
    intercept: fit.intercept,
    slopeStdErr,
    interceptStdErr,
    slopeCi,
    interceptCi,
    rSquared: fit.rSquared,
    correlationR: fit.correlationR,
    residualStdDev,
    weightedRss: fit.weightedRss,
    weightSum: fit.weightSum,
    weightedMeanX: fit.meanX,
    weightedMeanY: fit.meanY,
    sxxWeighted: fit.sxx,
    alpha,
    tCritical,
    lloq,
    uloq,
    lloqMaxAbsPercentRe,
    nonLloqMaxAbsPercentRe,
    sumAbsPercentRe,
    meanAbsPercentRe,
    maxAbsPercentRe,
    maxAbsPercentReAtLloq,
    maxAbsPercentReElsewhere,
    passingPointCount,
    passingFraction,
    lloqPasses,
    uloqPasses,
    allPointsPassFdaEma,
    passesIchM10SeventyFivePercentRule,
    evaluatedPoints,
  };
}

/**
 * Compares analytical weightings (`"1"`, `"1/x"`, `"1/x^2"`) by minimizing `sum(|%RE|)` across `LLOQ..ULOQ`
 * and audits FDA/EMA ICH M10 bioanalytical calibration criteria (`<= 20%` at LLOQ, `<= 15%` elsewhere).
 */
export function compareCalibrationWeightings(
  points: ReadonlyArray<CalibrationPointInput>,
  options?: WeightingComparisonOptions,
): WeightingComparisonResult {
  const normalized = normalizeCalibrationPoints(points, 2);
  for (let i = 0; i < normalized.length; i += 1) {
    if (!(normalized[i]!.concentration > 0)) {
      throw new RangeError(
        `Weighting comparison across "1", "1/x", and "1/x^2" requires strictly positive standard concentrations (point ${i} has ${normalized[i]!.concentration}).`,
      );
    }
  }

  const model1 = fitWeightedCalibration(normalized, { ...options, weighting: "1" });
  const modelInvX = fitWeightedCalibration(normalized, { ...options, weighting: "1/x" });
  const modelInvX2 = fitWeightedCalibration(normalized, { ...options, weighting: "1/x^2" });

  const modelsByWeighting: Record<CalibrationWeightingScheme, WeightedCalibrationModel> = {
    "1": model1,
    "1/x": modelInvX,
    "1/x^2": modelInvX2,
  };

  const parsimonyOrder: Readonly<Record<CalibrationWeightingScheme, number>> = {
    "1": 0,
    "1/x": 1,
    "1/x^2": 2,
  };

  const sortedModels = [model1, modelInvX, modelInvX2].sort((a, b) => {
    const diff = a.sumAbsPercentRe - b.sumAbsPercentRe;
    if (Math.abs(diff) > 1e-9) {
      return diff;
    }
    return parsimonyOrder[a.weighting] - parsimonyOrder[b.weighting];
  });

  const rankings: WeightingRankingEntry[] = sortedModels.map((model, idx) => ({
    rank: idx + 1,
    weighting: model.weighting,
    sumAbsPercentRe: model.sumAbsPercentRe,
    meanAbsPercentRe: model.meanAbsPercentRe,
    maxAbsPercentReAtLloq: model.maxAbsPercentReAtLloq,
    maxAbsPercentReElsewhere: model.maxAbsPercentReElsewhere,
    rSquared: model.rSquared,
    allPointsPassFdaEma: model.allPointsPassFdaEma,
    passesIchM10SeventyFivePercentRule: model.passesIchM10SeventyFivePercentRule,
    model,
  }));

  const winner = sortedModels[0]!;

  return {
    recommendedWeighting: winner.weighting,
    recommendedModel: winner,
    lloq: winner.lloq,
    uloq: winner.uloq,
    rankings,
    modelsByWeighting,
  };
}

interface ConcentrationGroup {
  concentration: number;
  responses: number[];
}

function groupByConcentrationLevel(points: readonly CalibrationPoint[]): ConcentrationGroup[] {
  const sorted = [...points].sort((a, b) => a.concentration - b.concentration);
  const groups: ConcentrationGroup[] = [];

  for (const pt of sorted) {
    const last = groups[groups.length - 1];
    if (last && areConcentrationsEqual(last.concentration, pt.concentration)) {
      last.responses.push(pt.response);
    } else {
      groups.push({
        concentration: pt.concentration,
        responses: [pt.response],
      });
    }
  }

  return groups;
}

/**
 * Runs the replicate Pure-Error vs Lack-of-Fit (LOF) ANOVA F-test for linear (or weighted linear) calibration.
 *
 * Requires m >= 3 distinct concentration levels (df_LOF = m - 2 >= 1) and n > m total observations
 * so at least one level has replicates (df_PE = n - m >= 1).
 */
export function runLackOfFitFTest(
  points: ReadonlyArray<CalibrationPointInput>,
  options?: LackOfFitFTestOptions,
): LackOfFitFTestResult {
  const normalized = normalizeCalibrationPoints(points, 4);
  const weighting = validateWeighting(options?.weighting);
  const alpha = validateAlpha(options?.alpha);

  const groups = groupByConcentrationLevel(normalized);
  const m = groups.length;
  const n = normalized.length;

  if (m < 3) {
    throw new RangeError(
      `Lack-of-fit ANOVA F-test requires at least 3 distinct concentration levels (received m=${m}).`,
    );
  }
  if (n <= m) {
    throw new RangeError(
      `Lack-of-fit ANOVA F-test requires replicate observations at one or more concentration levels (received n=${n} observations across m=${m} levels; df_PE = 0).`,
    );
  }

  // Canonicalize each group's nominal concentration so within-group weights are exact.
  const canonicalPoints: CalibrationPoint[] = [];
  for (const grp of groups) {
    for (const resp of grp.responses) {
      canonicalPoints.push({ concentration: grp.concentration, response: resp });
    }
  }

  const fit = solveCoreWlsLinear(canonicalPoints, weighting);

  const dfResidual = n - 2;
  const dfLackOfFit = m - 2;
  const dfPureError = n - m;

  let ssPureError = 0;
  let ssLackOfFit = 0;
  const levels: LackOfFitLevelSummary[] = new Array<LackOfFitLevelSummary>(m);

  for (let j = 0; j < m; j += 1) {
    const grp = groups[j]!;
    const nj = grp.responses.length;
    const levelWeight = computePointWeight(grp.concentration, weighting);
    const totalLevelWeight = nj * levelWeight;

    let sumY = 0;
    for (let k = 0; k < nj; k += 1) {
      sumY += grp.responses[k]!;
    }
    const meanResponse = sumY / nj;
    const predictedResponse = fit.intercept + fit.slope * grp.concentration;
    const meanResidual = meanResponse - predictedResponse;

    let unweightedWithinSs = 0;
    for (let k = 0; k < nj; k += 1) {
      const diff = grp.responses[k]! - meanResponse;
      unweightedWithinSs += diff * diff;
    }

    const withinLevelVariance = nj > 1 ? unweightedWithinSs / (nj - 1) : 0;
    const pureErrorSsContribution = levelWeight * unweightedWithinSs;
    const lackOfFitSsContribution = totalLevelWeight * meanResidual * meanResidual;

    ssPureError += pureErrorSsContribution;
    ssLackOfFit += lackOfFitSsContribution;

    levels[j] = {
      concentration: grp.concentration,
      replicateCount: nj,
      levelWeight,
      totalLevelWeight,
      meanResponse,
      predictedResponse,
      meanResidual,
      withinLevelVariance,
      pureErrorSsContribution,
      lackOfFitSsContribution,
    };
  }

  const ssResidual = ssLackOfFit + ssPureError;
  const msLackOfFit = ssLackOfFit / dfLackOfFit;
  const msPureError = ssPureError / dfPureError;

  let fStatistic: number;
  let pValue: number;
  if (msPureError <= 1e-30) {
    if (msLackOfFit <= 1e-26) {
      fStatistic = 0;
      pValue = 1;
    } else {
      fStatistic = Number.POSITIVE_INFINITY;
      pValue = 0;
    }
  } else {
    fStatistic = msLackOfFit / msPureError;
    pValue = fDistributionUpperTailPValue(fStatistic, dfLackOfFit, dfPureError);
  }

  const fCritical = fDistributionCriticalValue(dfLackOfFit, dfPureError, alpha);
  const hasSignificantLackOfFit = pValue < alpha;

  return {
    weighting,
    totalObservations: n,
    distinctLevelCount: m,
    ssResidual,
    dfResidual,
    ssLackOfFit,
    dfLackOfFit,
    msLackOfFit,
    ssPureError,
    dfPureError,
    msPureError,
    fStatistic,
    fCritical,
    pValue,
    alpha,
    hasSignificantLackOfFit,
    isLinearModelAdequate: !hasSignificantLackOfFit,
    levels,
  };
}

/**
 * Runs Mandel's Fitting Test for Linearity / Quadratic Curvature (ISO 8466-1 / ISO 8466-2, Mandel 1964).
 *
 * Compares first-order linear fit `y = b0 + b1*x` (df1 = n - 2) against second-order quadratic fit
 * `y = c0 + c1*x + c2*x^2` (df2 = n - 3) via centered w-orthogonal polynomials:
 *   F_Mandel = (RSS_1 - RSS_2) / (RSS_2 / (n - 3)) ~ F(1, n - 3).
 *
 * Requires n >= 4 observations and at least 3 distinct concentration levels.
 */
export function runMandelLinearityTest(
  points: ReadonlyArray<CalibrationPointInput>,
  options?: MandelLinearityTestOptions,
): MandelLinearityTestResult {
  const normalized = normalizeCalibrationPoints(points, 4);
  const weighting = validateWeighting(options?.weighting);
  const alpha = validateAlpha(options?.alpha);

  const groups = groupByConcentrationLevel(normalized);
  if (groups.length < 3) {
    throw new RangeError(
      `Mandel linearity test requires at least 3 distinct concentration levels to fit a quadratic model (received ${groups.length}).`,
    );
  }

  const linearFit = solveCoreWlsLinear(normalized, weighting);
  const n = linearFit.n;
  const dfLinear = n - 2;
  const dfQuadratic = n - 3;

  // Construct w-orthogonal quadratic basis phi2_i = u_i^2 - gamma * u_i - delta, where u_i = x_i - x_bar_w.
  const u: number[] = new Array<number>(n);
  let sumWU3 = 0;
  for (let i = 0; i < n; i += 1) {
    const ui = normalized[i]!.concentration - linearFit.meanX;
    u[i] = ui;
    sumWU3 += linearFit.weights[i]! * ui * ui * ui;
  }

  const gamma = sumWU3 / linearFit.sxx;
  const delta = linearFit.sxx / linearFit.weightSum;

  const phi2: number[] = new Array<number>(n);
  let sumWPhi2Sq = 0;
  let sumWPhi2Y = 0;
  for (let i = 0; i < n; i += 1) {
    const ui = u[i]!;
    const p2 = ui * ui - gamma * ui - delta;
    phi2[i] = p2;
    const w = linearFit.weights[i]!;
    sumWPhi2Sq += w * p2 * p2;
    sumWPhi2Y += w * p2 * normalized[i]!.response;
  }

  if (!(sumWPhi2Sq > 1e-30)) {
    throw new RangeError(
      "Quadratic orthogonal polynomial norm vanished; at least 3 well-separated concentration levels are required.",
    );
  }

  const c2 = sumWPhi2Y / sumWPhi2Sq;
  const c1 = linearFit.slope - c2 * (gamma + 2 * linearFit.meanX);
  const c0 =
    linearFit.intercept +
    c2 * (linearFit.meanX * linearFit.meanX + gamma * linearFit.meanX - delta);

  // Compute RSS_2 directly from orthogonal quadratic residuals to maintain full accuracy even at RSS_2 ~ 0.
  let rssQuadratic = 0;
  for (let i = 0; i < n; i += 1) {
    const yHatQuad = linearFit.predictedY[i]! + c2 * phi2[i]!;
    const resQuad = normalized[i]!.response - yHatQuad;
    rssQuadratic += linearFit.weights[i]! * resQuad * resQuad;
  }

  // Exact Parseval difference: DeltaS^2 = c2^2 * sum(w_i * phi2_i^2) >= 0 (free of RSS_1 - RSS_2 cancellation).
  const deltaRss = c2 * c2 * sumWPhi2Sq;
  const rssLinear = linearFit.weightedRss;

  const syLinear = Math.sqrt(rssLinear / dfLinear);
  const sy2Squared = rssQuadratic / dfQuadratic;
  const syQuadratic = Math.sqrt(sy2Squared);

  const rSquaredQuadratic =
    linearFit.syy <= 0
      ? rssQuadratic <= 1e-24
        ? 1
        : 0
      : Math.min(1, Math.max(0, 1 - rssQuadratic / linearFit.syy));

  let fStatistic: number;
  let pValue: number;
  let c2StdErr: number;
  let c2TStatistic: number;

  if (sy2Squared <= 1e-30) {
    c2StdErr = 0;
    if (deltaRss <= 1e-26) {
      fStatistic = 0;
      pValue = 1;
      c2TStatistic = 0;
    } else {
      fStatistic = Number.POSITIVE_INFINITY;
      pValue = 0;
      c2TStatistic = Math.sign(c2) * Number.POSITIVE_INFINITY;
    }
  } else {
    c2StdErr = Math.sqrt(sy2Squared / sumWPhi2Sq);
    fStatistic = deltaRss / sy2Squared;
    c2TStatistic = c2 / c2StdErr;
    pValue = fDistributionUpperTailPValue(fStatistic, 1, dfQuadratic);
  }

  const fCritical = fDistributionCriticalValue(1, dfQuadratic, alpha);
  const hasSignificantCurvature = pValue < alpha;

  return {
    weighting,
    n,
    rssLinear,
    dfLinear,
    syLinear,
    rSquaredLinear: linearFit.rSquared,
    rssQuadratic,
    dfQuadratic,
    syQuadratic,
    rSquaredQuadratic,
    deltaRss,
    dfNumerator: 1,
    dfDenominator: dfQuadratic,
    fStatistic,
    fCritical,
    pValue,
    alpha,
    hasSignificantCurvature,
    isLinear: !hasSignificantCurvature,
    quadraticCoefficients: {
      c0,
      c1,
      c2,
      c2StdErr,
      c2TStatistic,
    },
  };
}

/**
 * Back-calculates unknown sample concentration x_hat = (y_0_bar - b0) / b1 from a single response
 * or an array of replicate responses, computing both the standard ISO 8466-1 / Miller & Miller
 * heteroscedastic 95% confidence interval and exact Fieller's theorem 95% confidence limits.
 */
export function predictInverseConcentration(
  model: WeightedCalibrationModel,
  unknownResponse: number | ReadonlyArray<number>,
  options?: InversePredictionOptions,
): InversePredictionResult {
  if (!model || typeof model !== "object" || !Number.isFinite(model.slope) || model.slope === 0) {
    throw new RangeError("A valid fitted WeightedCalibrationModel with non-zero slope is required.");
  }

  let meanUnknownResponse: number;
  let replicateCount: number;

  if (typeof unknownResponse === "number") {
    if (!Number.isFinite(unknownResponse)) {
      throw new RangeError(`unknownResponse (${unknownResponse}) must be a finite number.`);
    }
    meanUnknownResponse = unknownResponse;
    replicateCount = options?.replicateCount ?? 1;
    if (!Number.isInteger(replicateCount) || replicateCount < 1) {
      throw new RangeError(
        `replicateCount (${replicateCount}) must be a positive integer (>= 1).`,
      );
    }
  } else if (Array.isArray(unknownResponse)) {
    if (unknownResponse.length < 1) {
      throw new RangeError("unknownResponse array must contain at least 1 replicate value.");
    }
    if (
      options?.replicateCount !== undefined &&
      options.replicateCount !== unknownResponse.length
    ) {
      throw new RangeError(
        `options.replicateCount (${options.replicateCount}) conflicts with unknownResponse array length (${unknownResponse.length}).`,
      );
    }
    let sum = 0;
    for (let i = 0; i < unknownResponse.length; i += 1) {
      const val = unknownResponse[i]!;
      if (!Number.isFinite(val)) {
        throw new RangeError(`unknownResponse[${i}] (${val}) must be a finite number.`);
      }
      sum += val;
    }
    replicateCount = unknownResponse.length;
    meanUnknownResponse = sum / replicateCount;
  } else {
    throw new TypeError("unknownResponse must be a finite number or non-empty array of numbers.");
  }

  const alpha = validateAlpha(options?.alpha ?? model.alpha);
  const predictedConcentration = (meanUnknownResponse - model.intercept) / model.slope;

  let observationWeight: number;
  if (options?.unknownWeight !== undefined) {
    if (!Number.isFinite(options.unknownWeight) || !(options.unknownWeight > 0)) {
      throw new RangeError(
        `unknownWeight (${options.unknownWeight}) must be a positive finite number.`,
      );
    }
    observationWeight = options.unknownWeight;
  } else if (model.weighting === "1") {
    observationWeight = 1;
  } else {
    if (!(predictedConcentration > 0)) {
      throw new RangeError(
        `Back-calculated concentration (${predictedConcentration}) is <= 0; automatic "${model.weighting}" observation weight requires predictedConcentration > 0 or explicit options.unknownWeight.`,
      );
    }
    observationWeight =
      model.weighting === "1/x"
        ? 1 / predictedConcentration
        : 1 / (predictedConcentration * predictedConcentration);
  }

  const isWithinCalibrationRange =
    predictedConcentration >= model.lloq - 1e-12 * Math.max(1, Math.abs(model.lloq)) &&
    predictedConcentration <= model.uloq + 1e-12 * Math.max(1, Math.abs(model.uloq));

  if (model.degreesOfFreedom < 1 || model.residualStdDev === undefined) {
    return {
      meanUnknownResponse,
      replicateCount,
      predictedConcentration,
      observationWeight,
      standardError: undefined,
      halfWidth95: undefined,
      ci95: undefined,
      ci: undefined,
      fiellerG95: undefined,
      fiellerCi95: undefined,
      alpha,
      isWithinCalibrationRange,
    };
  }

  const sw = model.residualStdDev;
  const absSlope = Math.abs(model.slope);
  const dxHat = predictedConcentration - model.weightedMeanX;
  const baseVarianceFactor = 1 / (replicateCount * observationWeight) + 1 / model.weightSum;

  const standardError =
    (sw / absSlope) * Math.sqrt(baseVarianceFactor + (dxHat * dxHat) / model.sxxWeighted);

  const t95 = studentTCriticalTwoTailed(model.degreesOfFreedom, DEFAULT_SIGNIFICANCE_ALPHA);
  const halfWidth95 = t95 * standardError;
  const ci95: [number, number] = [
    predictedConcentration - halfWidth95,
    predictedConcentration + halfWidth95,
  ];

  const tAlpha =
    alpha === DEFAULT_SIGNIFICANCE_ALPHA
      ? t95
      : studentTCriticalTwoTailed(model.degreesOfFreedom, alpha);
  const halfWidthAlpha = tAlpha * standardError;
  const ci: [number, number] = [
    predictedConcentration - halfWidthAlpha,
    predictedConcentration + halfWidthAlpha,
  ];

  // Exact Fieller's theorem 95% confidence interval for x_0 = x_bar_w + (y_0_bar - y_bar_w) / b1
  const fiellerG95 = (t95 * t95 * sw * sw) / (model.slope * model.slope * model.sxxWeighted);
  let fiellerCi95: [number, number] | undefined;
  if (fiellerG95 < 1) {
    const oneMinusG = 1 - fiellerG95;
    const center = model.weightedMeanX + dxHat / oneMinusG;
    const halfSpan =
      ((t95 * sw) / (absSlope * oneMinusG)) *
      Math.sqrt(oneMinusG * baseVarianceFactor + (dxHat * dxHat) / model.sxxWeighted);
    fiellerCi95 = [center - halfSpan, center + halfSpan];
  }

  return {
    meanUnknownResponse,
    replicateCount,
    predictedConcentration,
    observationWeight,
    standardError,
    halfWidth95,
    ci95,
    ci,
    fiellerG95,
    fiellerCi95,
    alpha,
    isWithinCalibrationRange,
  };
}

/**
 * End-to-end analytical calibration workflow:
 * 1. Compares `"1"`, `"1/x"`, and `"1/x^2"` weightings by `sum(|%RE|)` across `LLOQ..ULOQ` (FDA/EMA accuracy limits).
 * 2. Selects optimal weighting (or `options.selectedWeighting` if explicitly pinned).
 * 3. Runs Mandel's quadratic curvature linearity test (when n >= 4 and distinct levels >= 3).
 * 4. Runs replicate pure-error vs lack-of-fit ANOVA F-test (when distinct levels >= 3 and replicates exist).
 * 5. Evaluates inverse prediction 95% CIs for any supplied unknown sample responses.
 */
export function evaluateCalibrationSuite(
  points: ReadonlyArray<CalibrationPointInput>,
  options?: CalibrationSuiteOptions,
): CalibrationSuiteResult {
  const normalized = normalizeCalibrationPoints(points, 2);
  const weightingComparison = compareCalibrationWeightings(normalized, options);
  const selectedWeighting =
    options?.selectedWeighting !== undefined
      ? validateWeighting(options.selectedWeighting)
      : weightingComparison.recommendedWeighting;
  const selectedModel = weightingComparison.modelsByWeighting[selectedWeighting];

  const groups = groupByConcentrationLevel(normalized);
  const distinctLevelCount = groups.length;

  const mandelTest =
    normalized.length >= 4 && distinctLevelCount >= 3
      ? runMandelLinearityTest(normalized, {
          weighting: selectedWeighting,
          alpha: options?.alpha,
        })
      : undefined;

  const lackOfFitTest =
    distinctLevelCount >= 3 && normalized.length > distinctLevelCount
      ? runLackOfFitFTest(normalized, {
          weighting: selectedWeighting,
          alpha: options?.alpha,
        })
      : undefined;

  const unknownPredictions: InversePredictionResult[] = (options?.unknownResponses ?? []).map(
    (resp) => predictInverseConcentration(selectedModel, resp, { alpha: options?.alpha }),
  );

  return {
    weightingComparison,
    selectedWeighting,
    selectedModel,
    mandelTest,
    lackOfFitTest,
    unknownPredictions,
  };
}
