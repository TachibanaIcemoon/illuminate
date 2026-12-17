/**
 * Time-on-Stream (TOS) Catalyst Deactivation & True Intrinsic Stability Engine
 *
 * Deterministic heterogeneous/homogeneous catalysis deactivation and lifetime analysis:
 * 1. Generalized Power-Law Deactivation (`fitPowerLawDeactivation`, `comparePowerLawDeactivationModels`)
 *    -da/dt = k_d * a^d  (1st-order exponential d=1, 2nd-order hyperbolic sintering d=2,
 *    and general d-th order + optional Fuentes residual steady-state plateau a_inf),
 *    yielding k_d, intrinsic half-life t_{1/2}, time-to-regeneration, and exact analytical
 *    cumulative Turnover Number (TON) integrals before regeneration and over infinite lifetime.
 * 2. Voorhies Coking Law & Froment-Bischoff Fouling Coupling (`fitVoorhiesCokingLaw`,
 *    `predictVoorhiesCokeContent`, `evaluateVoorhiesFromentActivity`)
 *    C_c(t) = A * t^n with mechanistic coking-regime classification and regeneration time at C_{c,max}.
 * 3. Scott / Schüth Conversion-Corrected True Intrinsic Stability (`fitConversionCorrectedStability`)
 *    ln((X_eq - X(t)) / X(t)) = ln((X_eq - X_0) / X_0) + k_d * t  (CSTR / logit formulation)
 *    and integral PFR -ln[-ln(1 - X(t) / X_eq)] = -ln(Da_0) + k_d * t, correcting high-conversion
 *    thermodynamic/mass-balance masking to recover true k_d, t_{1/2}, and total TON before regeneration.
 */

/** Standard normal 0.975 quantile Φ⁻¹(0.975) for asymptotic Student-t evaluation. */
const NORMAL_Z_0975 = 1.959963984540054;

/** Default normalized activity fraction (20% of initial activity) triggering catalyst regeneration. */
export const DEFAULT_REGENERATION_ACTIVITY_THRESHOLD = 0.2;

/** High-conversion masking warning threshold (X_0 / X_eq >= 0.80 per Schüth & Scott guidelines). */
export const HIGH_CONVERSION_MASKING_RATIO_THRESHOLD = 0.8;

/**
 * Lanczos approximation for ln(Γ(z)) accurate to ~15 significant digits for z > 0.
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
 * Lentz's continued-fraction evaluation for the regularized incomplete beta function I_x(a, b).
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
 * Regularized incomplete beta function I_x(a, b) for x in [0, 1], a > 0, b > 0.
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

function studentTCdfPositive(t: number, df: number): number {
  const x = df / (df + t * t);
  return 1 - 0.5 * regularizedIncompleteBeta(0.5 * df, 0.5, x);
}

function cornishFisherT975(df: number): number {
  const z = NORMAL_Z_0975;
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  const z9 = z7 * z2;

  const g1 = (z3 + z) / 4;
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  const g4 = (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / 92160;

  return z + g1 / df + g2 / (df * df) + g3 / (df * df * df) + g4 / (df * df * df * df);
}

/**
 * Computes the exact two-tailed 95% Student-t critical quantile t_{0.975, df} for `df >= 1`.
 * Returns `undefined` when `df < 1`.
 */
export function studentTCritical95TwoTailed(df: number): number | undefined {
  if (!Number.isFinite(df) || df < 1) {
    return undefined;
  }
  if (df === 1) {
    return Math.tan(0.475 * Math.PI);
  }
  if (df === 2) {
    return Math.sqrt(722 / 39);
  }
  if (df >= 10_000) {
    return cornishFisherT975(df);
  }

  let low = NORMAL_Z_0975;
  let high = 13.0;
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = 0.5 * (low + high);
    if (studentTCdfPositive(mid, df) < 0.975) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return 0.5 * (low + high);
}

/**
 * Solves A * x = b by Gaussian elimination with partial pivoting.
 * Returns `undefined` if A is singular or nearly singular.
 */
function solveLinearSystem(aIn: readonly (readonly number[])[], bIn: readonly number[]): number[] | undefined {
  const m = bIn.length;
  const a: number[][] = aIn.map((row) => [...row]);
  const b: number[] = [...bIn];

  for (let col = 0; col < m; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col]![col]!);
    for (let row = col + 1; row < m; row += 1) {
      const candidate = Math.abs(a[row]![col]!);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }

    if (!(maxAbs > 1e-28) || !Number.isFinite(maxAbs)) {
      return undefined;
    }

    if (pivotRow !== col) {
      const tmpRow = a[col]!;
      a[col] = a[pivotRow]!;
      a[pivotRow] = tmpRow;
      const tmpB = b[col]!;
      b[col] = b[pivotRow]!;
      b[pivotRow] = tmpB;
    }

    const pivotVal = a[col]![col]!;
    for (let row = col + 1; row < m; row += 1) {
      const factor = a[row]![col]! / pivotVal;
      a[row]![col] = 0;
      for (let k = col + 1; k < m; k += 1) {
        a[row]![k]! -= factor * a[col]![k]!;
      }
      b[row]! -= factor * b[col]!;
    }
  }

  const x = new Array<number>(m).fill(0);
  for (let row = m - 1; row >= 0; row -= 1) {
    let sum = b[row]!;
    for (let col = row + 1; col < m; col += 1) {
      sum -= a[row]![col]! * x[col]!;
    }
    const diag = a[row]![row]!;
    if (!(Math.abs(diag) > 1e-28)) {
      return undefined;
    }
    x[row] = sum / diag;
  }

  return x;
}

/**
 * Inverts a small m x m matrix via column-by-column Gaussian elimination.
 */
function invertMatrix(matrix: readonly (readonly number[])[]): number[][] | undefined {
  const m = matrix.length;
  const cols: number[][] = [];
  for (let j = 0; j < m; j += 1) {
    const e = new Array<number>(m).fill(0);
    e[j] = 1;
    const colVec = solveLinearSystem(matrix, e);
    if (!colVec) {
      return undefined;
    }
    cols.push(colVec);
  }

  const inv: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < m; i += 1) {
    for (let j = 0; j < m; j += 1) {
      inv[i]![j] = cols[j]![i]!;
    }
  }
  return inv;
}

interface InformationCriteriaSummary {
  readonly aic: number;
  readonly aicc: number | undefined;
  readonly bic: number;
}

function computeInformationCriteria(
  n: number,
  rss: number,
  numParams: number,
): InformationCriteriaSummary {
  const safeMse = Math.max(rss / n, 1e-300);
  const logLikelihoodTerm = n * Math.log(safeMse);
  const aic = logLikelihoodTerm + 2 * numParams;
  const aicc =
    n - numParams - 1 > 0
      ? aic + (2 * numParams * (numParams + 1)) / (n - numParams - 1)
      : undefined;
  const bic = logLikelihoodTerm + numParams * Math.log(n);
  return { aic, aicc, bic };
}

interface WeightedOlsResult {
  readonly intercept: number;
  readonly slope: number;
  readonly interceptStdErr: number | undefined;
  readonly slopeStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmseY: number;
  readonly rssWeighted: number;
  readonly degreesOfFreedom: number;
  readonly tCritical95: number | undefined;
  readonly isWeighted: boolean;
  readonly weights: readonly number[];
  readonly predictedY: readonly number[];
  readonly residualsY: readonly number[];
}

function fitWeightedOls(
  xs: readonly number[],
  ys: readonly number[],
  rawWeights?: readonly number[],
): WeightedOlsResult {
  const n = xs.length;
  const isWeighted = rawWeights !== undefined;
  const weights = rawWeights ?? xs.map(() => 1);

  let wSum = 0;
  let wxSum = 0;
  let wySum = 0;
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    wSum += w;
    wxSum += w * xs[i]!;
    wySum += w * ys[i]!;
  }

  if (!(wSum > 0) || !Number.isFinite(wSum)) {
    throw new RangeError("Total regression weight must be finite and positive.");
  }

  const meanX = wxSum / wSum;
  const meanY = wySum / wSum;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += w * dx * dx;
    sxy += w * dx * dy;
    syy += w * dy * dy;
  }

  if (!(sxx > 1e-30)) {
    throw new RangeError("At least two distinct time-on-stream points are required for regression.");
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  const predictedY = new Array<number>(n);
  const residualsY = new Array<number>(n);
  let rssWeighted = 0;
  for (let i = 0; i < n; i += 1) {
    const yHat = intercept + slope * xs[i]!;
    const res = ys[i]! - yHat;
    predictedY[i] = yHat;
    residualsY[i] = res;
    rssWeighted += weights[i]! * res * res;
  }

  const rSquared =
    syy <= 0
      ? rssWeighted <= 1e-24
        ? 1
        : 0
      : Math.min(1, Math.max(0, 1 - rssWeighted / syy));

  const rmseY = Math.sqrt(rssWeighted / wSum);
  const degreesOfFreedom = n - 2;
  const tCritical95 = studentTCritical95TwoTailed(degreesOfFreedom);

  if (degreesOfFreedom < 1) {
    return {
      intercept,
      slope,
      interceptStdErr: undefined,
      slopeStdErr: undefined,
      rSquared,
      rmseY,
      rssWeighted,
      degreesOfFreedom,
      tCritical95: undefined,
      isWeighted,
      weights,
      predictedY,
      residualsY,
    };
  }

  const s2 = rssWeighted / degreesOfFreedom;
  const effScale = isWeighted ? Math.max(1, s2) : s2;
  const slopeStdErr = Math.sqrt(effScale / sxx);
  const interceptStdErr = Math.sqrt(effScale * (1 / wSum + (meanX * meanX) / sxx));

  return {
    intercept,
    slope,
    interceptStdErr,
    slopeStdErr,
    rSquared,
    rmseY,
    rssWeighted,
    degreesOfFreedom,
    tCritical95,
    isWeighted,
    weights,
    predictedY,
    residualsY,
  };
}

// ============================================================================
// 1. Generalized Power-Law Deactivation (-da/dt = k_d * a^d)
// ============================================================================

/**
 * Time-on-stream catalyst activity, reaction rate, or turnover frequency (TOF) measurement.
 * Exactly one positive response field (`activity`, `tof`, or `rate`) should be supplied.
 */
export interface TosActivityPoint {
  /** Time-on-stream t >= 0 (e.g., hours). */
  readonly time: number;
  /** Normalized or relative catalyst activity a(t) > 0. */
  readonly activity?: number;
  /** Instantaneous turnover frequency TOF(t) > 0 (mol_product / mol_site / time). */
  readonly tof?: number;
  /** Instantaneous catalytic reaction rate r(t) > 0. */
  readonly rate?: number;
  /** Optional experimental 1-sigma measurement uncertainty (> 0 for inverse-variance WLS). */
  readonly sigma?: number;
}

export interface PowerLawDeactivationOptions {
  /**
   * Deactivation order `d` in `-da/dt = k_d * a^d`:
   * - `1` (default): 1st-order exponential deactivation `a(t) = exp(-k_d * t)`
   * - `2`: 2nd-order hyperbolic sintering deactivation `a(t) = 1 / (1 + k_d * t)`
   * - any positive finite number `d > 0`: fixed d-th order power-law
   * - `"auto"`: optimizes free deactivation order `d > 0` jointly with `(y_0, k_d)`
   */
  readonly order?: number | "auto";
  /**
   * Optional fixed initial value `y_0` at `t = 0` (e.g., `1.0` when fitting strictly normalized `a(0) = 1`).
   * When omitted, `y_0` is fitted alongside `k_d`.
   */
  readonly fixedInitialValue?: number;
  /**
   * Optional Fuentes steady-state residual activity fraction `a_inf` in `[0, 1)` (default: `0`).
   * Models `a(t) = a_inf + (1 - a_inf) * [1 + (d - 1) * k_d * t]^(-1 / (d - 1))`.
   */
  readonly residualActivityFraction?: number;
  /**
   * Initial turnover frequency `TOF_0` (in `time⁻¹`, matching the unit of `time`) used to integrate
   * cumulative `TON = ∫ TOF_0 * a(t) dt`. If input points provide `tof`, defaults automatically to fitted `initialValue`.
   */
  readonly initialTof?: number;
  /**
   * Activity threshold fraction `a_regen` in `(0, 1)` at which the catalyst is regenerated (default: `0.2`).
   */
  readonly regenerationActivityThreshold?: number;
}

export interface PowerLawPredictedPoint {
  readonly time: number;
  readonly observedValue: number;
  readonly predictedValue: number;
  readonly normalizedActivity: number;
  readonly residual: number;
  readonly weight: number;
}

export type PowerLawDeactivationMechanism =
  | "pore_mouth_plugging_or_strong_poison_titration"
  | "first_order_uniform_poisoning_or_parallel_coking"
  | "intermediate_power_law_deactivation"
  | "second_order_sintering_or_coalescence"
  | "high_order_ensemble_sintering";

export interface PowerLawDeactivationFitResult {
  /** Deactivation reaction order `d` in `-da/dt = k_d * a^d`. */
  readonly order: number;
  /** Standard error of `order` when `order: "auto"` (`undefined` when order is fixed or df <= 0). */
  readonly orderStdErr: number | undefined;
  /** Fitted (or fixed) initial response `y_0` at `t = 0` (`a_0`, `TOF_0`, or `r_0`). */
  readonly initialValue: number;
  /** Standard error of `initialValue` (`undefined` when fixed or df <= 0). */
  readonly initialValueStdErr: number | undefined;
  /** Intrinsic normalized deactivation rate constant `k_d` (`time⁻¹`). */
  readonly kd: number;
  /** Asymptotic standard error of `k_d` (`time⁻¹`, `undefined` when df <= 0). */
  readonly kdStdErr: number | undefined;
  /** Two-tailed 95% Student-t confidence interval `[low, high]` for `k_d` (`undefined` when df <= 0). */
  readonly kdCi95: [number, number] | undefined;
  /** Residual steady-state activity plateau `a_inf` in `[0, 1)`. */
  readonly residualActivityFraction: number;
  /** True intrinsic half-life `t_{1/2}` where `a(t_{1/2}) = 0.5` (`undefined` if `a_inf >= 0.5` or `k_d <= 0`). */
  readonly halfLife: number | undefined;
  /** Regeneration activity threshold `a_regen` in `(0, 1)`. */
  readonly regenerationActivityThreshold: number;
  /** Time-on-stream `t_regen` until normalized activity drops to `a_regen` (`undefined` if `a_inf >= a_regen` or `k_d <= 0`). */
  readonly timeToRegeneration: number | undefined;
  /** Initial turnover frequency `TOF_0` (`time⁻¹`) used for cumulative TON integration, if available. */
  readonly initialTof: number | undefined;
  /** Cumulative Turnover Number `TON(t_{1/2}) = ∫_0^{t_{1/2}} TOF(t) dt` at half-life. */
  readonly tonAtHalfLife: number | undefined;
  /** Total cumulative Turnover Number `TON(t_regen) = ∫_0^{t_regen} TOF(t) dt` before regeneration. */
  readonly totalTonBeforeRegeneration: number | undefined;
  /**
   * Maximum theoretical infinite-horizon lifetime Turnover Number `TTON = ∫_0^∞ TOF(t) dt = TOF_0 / ((2 - d) * k_d)`.
   * Finite only when `0 < d < 2`, `a_inf === 0`, `k_d > 0`, and `initialTof` is available (`undefined` otherwise).
   */
  readonly maxTheoreticalTotalTon: number | undefined;
  /** Coefficient of determination `R²` in physical response space. */
  readonly rSquared: number;
  /** Root-mean-square error in physical response space. */
  readonly rmse: number;
  /** Weighted residual sum of squares. */
  readonly rss: number;
  /** Akaike Information Criterion `AIC`. */
  readonly aic: number;
  /** Small-sample corrected Akaike Information Criterion `AICc` (`undefined` when `N <= p + 1`). */
  readonly aicc: number | undefined;
  /** Bayesian Information Criterion `BIC`. */
  readonly bic: number;
  /** Nonlinear regression degrees of freedom `N - p`. */
  readonly degreesOfFreedom: number;
  /** Number of estimated parameters `p`. */
  readonly numParameters: number;
  /** Whether inverse-variance weights `1 / sigma_i²` were applied. */
  readonly isWeighted: boolean;
  /** Whether damped Levenberg-Marquardt converged cleanly. */
  readonly converged: boolean;
  /** Number of Levenberg-Marquardt iterations executed. */
  readonly iterations: number;
  /** Physical-chemistry mechanistic classification of the deactivation order `d`. */
  readonly mechanismClassification: PowerLawDeactivationMechanism;
  /** Point-by-point fitted decay trajectory and residuals. */
  readonly predictedPoints: readonly PowerLawPredictedPoint[];
}

export interface PowerLawModelComparisonResult {
  readonly firstOrder: PowerLawDeactivationFitResult;
  readonly secondOrder: PowerLawDeactivationFitResult;
  readonly generalizedOrder: PowerLawDeactivationFitResult;
  /** Winning model name ranked by `AICc` (or `AIC` when sample size is too small for `AICc`). */
  readonly bestModelName: "first_order" | "second_order" | "generalized_order";
  readonly bestModel: PowerLawDeactivationFitResult;
  readonly ranking: readonly {
    readonly name: "first_order" | "second_order" | "generalized_order";
    readonly order: number;
    readonly kd: number;
    readonly halfLife: number | undefined;
    readonly rss: number;
    readonly rSquared: number;
    readonly aic: number;
    readonly aicc: number | undefined;
    readonly bic: number;
  }[];
}

/**
 * Evaluates normalized generalized power-law decay factor φ(t) = [1 + (d - 1) * k_d * t]^(-1 / (d - 1))
 * with seamless Taylor continuity around d = 1 and exact finite-extinction handling for 0 < d < 1.
 */
function evaluatePowerLawDecayFactor(time: number, kd: number, order: number): number {
  if (time === 0 || kd === 0) {
    return 1;
  }
  const eps = order - 1;
  const u = kd * time;
  const x = eps * u;

  if (Math.abs(x) < 1e-5) {
    const lnPhi = -u * (1 - 0.5 * x + (x * x) / 3 - (x * x * x) / 4 + (x * x * x * x) / 5);
    return Math.exp(lnPhi);
  }

  const base = 1 + x;
  if (base <= 0) {
    return 0;
  }
  return Math.pow(base, -1 / eps);
}

/**
 * Evaluates normalized catalyst activity `a(t)` at `time >= 0` under generalized power-law deactivation:
 *   `a(t) = a_inf + (1 - a_inf) * [1 + (d - 1) * k_d * t]^(-1 / (d - 1))`
 */
export function predictPowerLawActivity(
  params: {
    readonly kd: number;
    readonly order?: number;
    readonly initialValue?: number;
    readonly residualActivityFraction?: number;
  },
  time: number,
): number {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`Time-on-stream (${time}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(params.kd) || params.kd < 0) {
    throw new RangeError(`Deactivation rate constant kd (${params.kd}) must be finite and >= 0.`);
  }
  const order = params.order ?? 1;
  if (!Number.isFinite(order) || !(order > 0)) {
    throw new RangeError(`Deactivation order (${order}) must be finite and > 0.`);
  }
  const y0 = params.initialValue ?? 1;
  if (!Number.isFinite(y0) || !(y0 > 0)) {
    throw new RangeError(`Initial value (${y0}) must be finite and > 0.`);
  }
  const aInf = params.residualActivityFraction ?? 0;
  if (!Number.isFinite(aInf) || aInf < 0 || aInf >= 1) {
    throw new RangeError(`residualActivityFraction (${aInf}) must lie in [0, 1).`);
  }

  const phi = evaluatePowerLawDecayFactor(time, params.kd, order);
  return y0 * (aInf + (1 - aInf) * phi);
}

/**
 * Computes exact time-on-stream required for normalized activity `a(t)` to decline to `targetActivityFraction`.
 * Returns `undefined` when `kd <= 0` or `targetActivityFraction <= residualActivityFraction`.
 */
export function computeTimeToActivityThreshold(params: {
  readonly kd: number;
  readonly order: number;
  readonly targetActivityFraction: number;
  readonly residualActivityFraction?: number;
}): number | undefined {
  const { kd, order, targetActivityFraction } = params;
  const aInf = params.residualActivityFraction ?? 0;

  if (!(kd > 0) || !Number.isFinite(kd)) {
    return undefined;
  }
  if (!(targetActivityFraction > aInf) || targetActivityFraction >= 1) {
    return undefined;
  }

  const phiTarget = (targetActivityFraction - aInf) / (1 - aInf);
  const eps = order - 1;
  const lnPhi = Math.log(phiTarget);

  if (Math.abs(eps * lnPhi) < 1e-6) {
    // (exp(-eps * lnPhi) - 1) / (eps * kd)
    const z = -eps * lnPhi;
    const factor = 1 + 0.5 * z + (z * z) / 6 + (z * z * z) / 24;
    return (-lnPhi * factor) / kd;
  }

  return (Math.pow(phiTarget, 1 - order) - 1) / (eps * kd);
}

/**
 * Computes exact analytical cumulative Turnover Number `TON(T) = ∫_0^T TOF_0 * a(t) dt`
 * for any positive deactivation order `d > 0` and optional Fuentes plateau `a_inf in [0, 1)`.
 */
export function computeCumulativePowerLawTon(params: {
  readonly initialTof: number;
  readonly kd: number;
  readonly order?: number;
  readonly horizonTime: number;
  readonly residualActivityFraction?: number;
}): number {
  const { initialTof, kd, horizonTime } = params;
  const order = params.order ?? 1;
  const aInf = params.residualActivityFraction ?? 0;

  if (!Number.isFinite(initialTof) || !(initialTof > 0)) {
    throw new RangeError(`initialTof (${initialTof}) must be finite and > 0.`);
  }
  if (!Number.isFinite(kd) || kd < 0) {
    throw new RangeError(`kd (${kd}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(order) || !(order > 0)) {
    throw new RangeError(`order (${order}) must be finite and > 0.`);
  }
  if (!Number.isFinite(horizonTime) || horizonTime < 0) {
    throw new RangeError(`horizonTime (${horizonTime}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(aInf) || aInf < 0 || aInf >= 1) {
    throw new RangeError(`residualActivityFraction (${aInf}) must lie in [0, 1).`);
  }

  if (horizonTime === 0) {
    return 0;
  }
  if (kd === 0) {
    return initialTof * horizonTime;
  }

  // For 0 < d < 1, decay factor φ(t) reaches 0 at finite extinction time t_ext = 1 / ((1 - d) * kd).
  const tEff =
    order < 1 ? Math.min(horizonTime, 1 / ((1 - order) * kd)) : horizonTime;

  const phiEnd = evaluatePowerLawDecayFactor(tEff, kd, order);
  let integralPhi: number;

  if (phiEnd <= 0) {
    // Exact complete-extinction integral for 0 < d < 1
    integralPhi = 1 / ((2 - order) * kd);
  } else {
    const delta = 2 - order;
    const negLnPhi = -Math.log(phiEnd);
    const z = delta * negLnPhi;

    if (Math.abs(z) < 1e-5) {
      // Seamless Taylor series around d = 2: (1 - exp(-delta * L)) / (delta * kd)
      integralPhi =
        (negLnPhi / kd) * (1 - 0.5 * z + (z * z) / 6 - (z * z * z) / 24 + (z * z * z * z) / 120);
    } else {
      integralPhi = (1 - Math.pow(phiEnd, delta)) / (delta * kd);
    }
  }

  return initialTof * (aInf * horizonTime + (1 - aInf) * integralPhi);
}

interface NormalizedActivityObservation {
  readonly time: number;
  readonly value: number;
  readonly sigma: number | undefined;
  readonly sourceIsTof: boolean;
}

function normalizeTosActivityPoints(
  points: ReadonlyArray<TosActivityPoint>,
  minPoints: number,
): NormalizedActivityObservation[] {
  if (!Array.isArray(points) || points.length < minPoints) {
    throw new RangeError(
      `At least ${minPoints} time-on-stream data points are required (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  const normalized: NormalizedActivityObservation[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.time) || pt.time < 0) {
      throw new RangeError(`Point at index ${i} has invalid time (${pt.time}); must be finite and >= 0.`);
    }

    const candidates: number[] = [];
    let sourceIsTof = false;
    if (pt.activity !== undefined) {
      candidates.push(pt.activity);
    }
    if (pt.tof !== undefined) {
      candidates.push(pt.tof);
      sourceIsTof = true;
    }
    if (pt.rate !== undefined) {
      candidates.push(pt.rate);
    }

    if (candidates.length === 0) {
      throw new RangeError(
        `Point at index ${i} must provide a positive response value via 'activity', 'tof', or 'rate'.`,
      );
    }
    const value = candidates[0]!;
    if (!Number.isFinite(value) || !(value > 0)) {
      throw new RangeError(
        `Point at index ${i} has invalid response (${value}); activity/rate/TOF must be finite and > 0.`,
      );
    }

    if (pt.sigma !== undefined && (!Number.isFinite(pt.sigma) || !(pt.sigma > 0))) {
      throw new RangeError(
        `Point at index ${i} has invalid sigma (${pt.sigma}); uncertainty must be finite and > 0 when supplied.`,
      );
    }

    normalized.push({
      time: pt.time,
      value,
      sigma: pt.sigma,
      sourceIsTof,
    });
  }

  const distinctTimes = new Set(normalized.map((p) => p.time));
  if (distinctTimes.size < 2) {
    throw new RangeError("At least two distinct time-on-stream values are required to fit deactivation kinetics.");
  }

  return normalized;
}

function classifyPowerLawMechanism(order: number): PowerLawDeactivationMechanism {
  if (order < 0.75) {
    return "pore_mouth_plugging_or_strong_poison_titration";
  }
  if (order <= 1.25) {
    return "first_order_uniform_poisoning_or_parallel_coking";
  }
  if (order < 1.75) {
    return "intermediate_power_law_deactivation";
  }
  if (order <= 2.35) {
    return "second_order_sintering_or_coalescence";
  }
  return "high_order_ensemble_sintering";
}

/**
 * Evaluates φ(t) and its analytical partial derivatives ∂φ/∂k_d and ∂φ/∂d.
 */
function evaluatePhiAndPartials(
  time: number,
  kd: number,
  order: number,
): { readonly phi: number; readonly dPhiDkd: number; readonly dPhiDorder: number } {
  if (time === 0) {
    return { phi: 1, dPhiDkd: 0, dPhiDorder: 0 };
  }
  const phi = evaluatePowerLawDecayFactor(time, kd, order);
  if (phi <= 0) {
    return { phi: 0, dPhiDkd: 0, dPhiDorder: 0 };
  }

  const dPhiDkd = -time * Math.pow(phi, order);

  const eps = order - 1;
  const u = kd * time;
  const x = eps * u;
  let dLnPhiDorder: number;
  if (Math.abs(x) < 1e-5) {
    dLnPhiDorder =
      u * u * (0.5 - (2 / 3) * x + 0.75 * x * x - 0.8 * x * x * x + (5 / 6) * x * x * x * x);
  } else {
    dLnPhiDorder = (Math.log(1 + x) - x / (1 + x)) / (eps * eps);
  }
  const dPhiDorder = phi * dLnPhiDorder;

  return { phi, dPhiDkd, dPhiDorder };
}

/**
 * Analytical linearized seed for `(y0, kd)` at fixed `order` and `aInf`.
 */
function computeFixedOrderInitialGuess(
  obs: readonly NormalizedActivityObservation[],
  fixedOrder: number,
  fixedInitialValue: number | undefined,
  aInf: number,
): { readonly y0: number; readonly kd: number } {
  const maxVal = Math.max(...obs.map((p) => p.value));
  const y0Fallback = fixedInitialValue ?? maxVal;

  // Transform z_i = clamp((y_i / y0_est - aInf) / (1 - aInf)) or direct linear regression for d=1, 2 when aInf=0
  if (aInf === 0 && Math.abs(fixedOrder - 1) < 1e-6) {
    if (fixedInitialValue !== undefined) {
      let num = 0;
      let den = 0;
      for (const p of obs) {
        num += p.time * -Math.log(p.value / fixedInitialValue);
        den += p.time * p.time;
      }
      const kdSeed = den > 0 ? Math.max(1e-8, num / den) : 1e-3;
      return { y0: fixedInitialValue, kd: kdSeed };
    }
    const ols = fitWeightedOls(
      obs.map((p) => p.time),
      obs.map((p) => Math.log(p.value)),
    );
    return {
      y0: Math.max(1e-12, Math.exp(ols.intercept)),
      kd: Math.max(1e-8, -ols.slope),
    };
  }

  if (aInf === 0 && Math.abs(fixedOrder - 2) < 1e-6) {
    if (fixedInitialValue !== undefined) {
      let num = 0;
      let den = 0;
      for (const p of obs) {
        num += p.time * (fixedInitialValue / p.value - 1);
        den += p.time * p.time;
      }
      return { y0: fixedInitialValue, kd: den > 0 ? Math.max(1e-8, num / den) : 1e-3 };
    }
    const ols = fitWeightedOls(
      obs.map((p) => p.time),
      obs.map((p) => 1 / p.value),
    );
    if (ols.intercept > 0 && ols.slope > 0) {
      const y0Seed = 1 / ols.intercept;
      const kdSeed = ols.slope / ols.intercept;
      return { y0: y0Seed, kd: kdSeed };
    }
  }

  // General order d != 1 seed via y_i^(1 - d) = y_0^(1 - d) * (1 + (d - 1) * k_d * t_i) when aInf === 0
  if (aInf === 0) {
    const eps = fixedOrder - 1;
    if (fixedInitialValue !== undefined) {
      let num = 0;
      let den = 0;
      for (const p of obs) {
        const ratio = p.value / fixedInitialValue;
        const rhs = (Math.pow(ratio, -eps) - 1) / eps;
        num += p.time * rhs;
        den += p.time * p.time;
      }
      const kdRaw = den > 0 ? num / den : 1e-3;
      const maxSafeKd =
        fixedOrder < 1
          ? 0.95 / ((1 - fixedOrder) * Math.max(1e-9, Math.max(...obs.map((p) => p.time))))
          : Number.POSITIVE_INFINITY;
      return { y0: fixedInitialValue, kd: Math.min(maxSafeKd, Math.max(1e-8, kdRaw)) };
    }

    const ols = fitWeightedOls(
      obs.map((p) => p.time),
      obs.map((p) => Math.pow(p.value, 1 - fixedOrder)),
    );
    if (ols.intercept > 0) {
      const y0Seed = Math.pow(ols.intercept, 1 / (1 - fixedOrder));
      const kdRaw = ols.slope / (eps * ols.intercept);
      if (Number.isFinite(y0Seed) && y0Seed > 0 && Number.isFinite(kdRaw) && kdRaw > 0) {
        return { y0: y0Seed, kd: kdRaw };
      }
    }
  }

  const tSpan = Math.max(1e-6, Math.max(...obs.map((p) => p.time)) - Math.min(...obs.map((p) => p.time)));
  return { y0: y0Fallback, kd: 0.5 / tSpan };
}

interface InternalLmSolution {
  readonly y0: number;
  readonly kd: number;
  readonly order: number;
  readonly rss: number;
  readonly converged: boolean;
  readonly iterations: number;
  readonly covariance: number[][] | undefined;
}

/**
 * Damped Levenberg-Marquardt optimizer for generalized power-law deactivation.
 */
function runPowerLawLevenbergMarquardt(
  obs: readonly NormalizedActivityObservation[],
  weights: readonly number[],
  initialGuess: { readonly y0: number; readonly kd: number; readonly order: number },
  fitY0: boolean,
  fitOrder: boolean,
  aInf: number,
): InternalLmSolution {
  let y0 = initialGuess.y0;
  let kd = Math.max(1e-11, initialGuess.kd);
  let order = initialGuess.order;

  const paramIndices: ("y0" | "kd" | "order")[] = [];
  if (fitY0) {
    paramIndices.push("y0");
  }
  paramIndices.push("kd");
  if (fitOrder) {
    paramIndices.push("order");
  }
  const pCount = paramIndices.length;

  const computeRss = (candY0: number, candKd: number, candOrder: number): number => {
    let sum = 0;
    for (let i = 0; i < obs.length; i += 1) {
      const phi = evaluatePowerLawDecayFactor(obs[i]!.time, candKd, candOrder);
      const pred = candY0 * (aInf + (1 - aInf) * phi);
      const res = obs[i]!.value - pred;
      sum += weights[i]! * res * res;
    }
    return sum;
  };

  let currentRss = computeRss(y0, kd, order);
  let lambda = 1e-3;
  let converged = false;
  let iterations = 0;
  const maxIterations = 250;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    iterations = iter + 1;
    const jtwj: number[][] = Array.from({ length: pCount }, () => new Array<number>(pCount).fill(0));
    const jtwr = new Array<number>(pCount).fill(0);

    for (let i = 0; i < obs.length; i += 1) {
      const w = weights[i]!;
      const { phi, dPhiDkd, dPhiDorder } = evaluatePhiAndPartials(obs[i]!.time, kd, order);
      const activityFactor = aInf + (1 - aInf) * phi;
      const pred = y0 * activityFactor;
      const res = obs[i]!.value - pred;

      const rowGrad = paramIndices.map((name) => {
        if (name === "y0") {
          return activityFactor;
        }
        if (name === "kd") {
          return y0 * (1 - aInf) * dPhiDkd;
        }
        return y0 * (1 - aInf) * dPhiDorder;
      });

      for (let r = 0; r < pCount; r += 1) {
        jtwr[r]! += w * rowGrad[r]! * res;
        for (let c = r; c < pCount; c += 1) {
          jtwj[r]![c]! += w * rowGrad[r]! * rowGrad[c]!;
        }
      }
    }

    for (let r = 0; r < pCount; r += 1) {
      for (let c = 0; c < r; c += 1) {
        jtwj[r]![c] = jtwj[c]![r]!;
      }
    }

    const gradInfNorm = Math.max(...jtwr.map((v) => Math.abs(v)));
    if (gradInfNorm <= 1e-13 || currentRss <= 1e-28) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let subTry = 0; subTry < 25; subTry += 1) {
      const damped: number[][] = jtwj.map((row, idx) =>
        row.map((val, colIdx) =>
          idx === colIdx ? val + lambda * Math.max(val, 1e-8) : val,
        ),
      );
      const delta = solveLinearSystem(damped, jtwr);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      let candY0 = y0;
      let candKd = kd;
      let candOrder = order;
      for (let k = 0; k < pCount; k += 1) {
        const name = paramIndices[k]!;
        if (name === "y0") {
          candY0 += delta[k]!;
        } else if (name === "kd") {
          candKd += delta[k]!;
        } else {
          candOrder += delta[k]!;
        }
      }

      // Enforce physical domain positivity (y0 > 0, kd >= 0, 0.05 <= order <= 8.0)
      if (!(candY0 > 0) || !(candKd >= 0) || !(candOrder >= 0.05 && candOrder <= 8.0)) {
        lambda *= 10;
        continue;
      }

      const candRss = computeRss(candY0, candKd, candOrder);
      if (Number.isFinite(candRss) && candRss <= currentRss + 1e-15 * currentRss) {
        const relParamChange = Math.max(
          Math.abs(candY0 - y0) / Math.max(y0, 1e-12),
          Math.abs(candKd - kd) / Math.max(kd, 1e-12),
          Math.abs(candOrder - order) / Math.max(order, 1e-12),
        );
        const rssImprovement = currentRss - candRss;

        y0 = candY0;
        kd = candKd;
        order = candOrder;
        currentRss = candRss;
        lambda = Math.max(1e-11, lambda * 0.3);
        stepAccepted = true;

        if (relParamChange < 1e-11 || (rssImprovement >= 0 && rssImprovement < 1e-15 * Math.max(1, currentRss))) {
          converged = true;
        }
        break;
      }

      lambda *= 10;
    }

    if (converged) {
      break;
    }
    if (!stepAccepted && lambda > 1e14) {
      break;
    }
  }

  // Evaluate final exact un-damped (J^T W J)^(-1) at solution
  const finalJtwj: number[][] = Array.from({ length: pCount }, () => new Array<number>(pCount).fill(0));
  for (let i = 0; i < obs.length; i += 1) {
    const w = weights[i]!;
    const { phi, dPhiDkd, dPhiDorder } = evaluatePhiAndPartials(obs[i]!.time, kd, order);
    const activityFactor = aInf + (1 - aInf) * phi;
    const rowGrad = paramIndices.map((name) => {
      if (name === "y0") {
        return activityFactor;
      }
      if (name === "kd") {
        return y0 * (1 - aInf) * dPhiDkd;
      }
      return y0 * (1 - aInf) * dPhiDorder;
    });
    for (let r = 0; r < pCount; r += 1) {
      for (let c = 0; c < pCount; c += 1) {
        finalJtwj[r]![c]! += w * rowGrad[r]! * rowGrad[c]!;
      }
    }
  }

  const covariance = invertMatrix(finalJtwj);

  return {
    y0,
    kd,
    order,
    rss: currentRss,
    converged,
    iterations,
    covariance,
  };
}

/**
 * Fits 1st-order, 2nd-order, or general d-th order power-law catalyst deactivation (`-da/dt = k_d * a^d`)
 * to time-on-stream `(time, activity | tof | rate)` observations via analytical seed + damped Levenberg-Marquardt,
 * computing `k_d`, half-life `t_{1/2}`, regeneration time, and exact cumulative Turnover Number (`TON`).
 */
export function fitPowerLawDeactivation(
  points: ReadonlyArray<TosActivityPoint>,
  options?: PowerLawDeactivationOptions,
): PowerLawDeactivationFitResult {
  const orderOption = options?.order ?? 1;
  const fitOrder = orderOption === "auto";
  if (!fitOrder && (!Number.isFinite(orderOption) || !(orderOption > 0))) {
    throw new RangeError(
      `Deactivation order (${String(orderOption)}) must be a positive finite number or "auto".`,
    );
  }

  const fixedInitialValue = options?.fixedInitialValue;
  if (
    fixedInitialValue !== undefined &&
    (!Number.isFinite(fixedInitialValue) || !(fixedInitialValue > 0))
  ) {
    throw new RangeError(
      `fixedInitialValue (${fixedInitialValue}) must be finite and > 0 when provided.`,
    );
  }
  const fitY0 = fixedInitialValue === undefined;

  const aInf = options?.residualActivityFraction ?? 0;
  if (!Number.isFinite(aInf) || aInf < 0 || aInf >= 1) {
    throw new RangeError(`residualActivityFraction (${aInf}) must lie in [0, 1).`);
  }

  const regenThreshold =
    options?.regenerationActivityThreshold ?? DEFAULT_REGENERATION_ACTIVITY_THRESHOLD;
  if (!Number.isFinite(regenThreshold) || !(regenThreshold > 0 && regenThreshold < 1)) {
    throw new RangeError(
      `regenerationActivityThreshold (${regenThreshold}) must lie strictly in (0, 1).`,
    );
  }

  if (
    options?.initialTof !== undefined &&
    (!Number.isFinite(options.initialTof) || !(options.initialTof > 0))
  ) {
    throw new RangeError(`initialTof (${options.initialTof}) must be finite and > 0 when provided.`);
  }

  const numParameters = (fitY0 ? 1 : 0) + 1 + (fitOrder ? 1 : 0);
  const minRequiredPoints = Math.max(2, numParameters);
  const obs = normalizeTosActivityPoints(points, minRequiredPoints);

  const isWeighted = obs.every((p) => p.sigma !== undefined && p.sigma > 0);
  const weights = isWeighted
    ? obs.map((p) => 1 / (p.sigma! * p.sigma!))
    : obs.map(() => 1);

  let lmSolution: InternalLmSolution;
  if (!fitOrder) {
    const fixedD = orderOption;
    const seed = computeFixedOrderInitialGuess(obs, fixedD, fixedInitialValue, aInf);
    lmSolution = runPowerLawLevenbergMarquardt(
      obs,
      weights,
      { y0: seed.y0, kd: seed.kd, order: fixedD },
      fitY0,
      false,
      aInf,
    );
  } else {
    // Profile scan across candidate deactivation orders d in [0.25, 3.5] to guarantee global optimum seed
    const candidateOrders = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 3.5];
    let bestFixedSolution: InternalLmSolution | undefined;
    for (const dCand of candidateOrders) {
      const seed = computeFixedOrderInitialGuess(obs, dCand, fixedInitialValue, aInf);
      const sol = runPowerLawLevenbergMarquardt(
        obs,
        weights,
        { y0: seed.y0, kd: seed.kd, order: dCand },
        fitY0,
        false,
        aInf,
      );
      if (!bestFixedSolution || sol.rss < bestFixedSolution.rss) {
        bestFixedSolution = sol;
      }
    }
    const start = bestFixedSolution!;
    lmSolution = runPowerLawLevenbergMarquardt(
      obs,
      weights,
      { y0: start.y0, kd: start.kd, order: start.order },
      fitY0,
      true,
      aInf,
    );
  }

  const { y0, kd, order, rss, converged, iterations, covariance } = lmSolution;
  const n = obs.length;
  const degreesOfFreedom = n - numParameters;
  const tCrit = studentTCritical95TwoTailed(degreesOfFreedom);

  let initialValueStdErr: number | undefined;
  let kdStdErr: number | undefined;
  let orderStdErr: number | undefined;

  if (degreesOfFreedom >= 1 && covariance) {
    const s2 = rss / degreesOfFreedom;
    const varianceScale = isWeighted ? Math.max(1, s2) : s2;
    let idx = 0;
    if (fitY0) {
      const diagY0 = covariance[idx]![idx]!;
      initialValueStdErr = diagY0 >= 0 ? Math.sqrt(varianceScale * diagY0) : undefined;
      idx += 1;
    }
    const diagKd = covariance[idx]![idx]!;
    kdStdErr = diagKd >= 0 ? Math.sqrt(varianceScale * diagKd) : undefined;
    idx += 1;
    if (fitOrder) {
      const diagOrder = covariance[idx]![idx]!;
      orderStdErr = diagOrder >= 0 ? Math.sqrt(varianceScale * diagOrder) : undefined;
    }
  }

  const kdCi95: [number, number] | undefined =
    kdStdErr !== undefined && tCrit !== undefined
      ? [kd - tCrit * kdStdErr, kd + tCrit * kdStdErr]
      : undefined;

  const wSum = weights.reduce((acc, w) => acc + w, 0);
  const meanY = obs.reduce((acc, p, idx) => acc + weights[idx]! * p.value, 0) / wSum;
  const tss = obs.reduce((acc, p, idx) => {
    const dy = p.value - meanY;
    return acc + weights[idx]! * dy * dy;
  }, 0);

  const rSquared =
    tss <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / tss));
  const rmse = Math.sqrt(rss / wSum);

  // Unweighted physical-space RSS for AIC / AICc / BIC comparison across candidate models
  let unweightedRss = 0;
  const predictedPoints: PowerLawPredictedPoint[] = obs.map((p, idx) => {
    const phi = evaluatePowerLawDecayFactor(p.time, kd, order);
    const normAct = aInf + (1 - aInf) * phi;
    const pred = y0 * normAct;
    const res = p.value - pred;
    unweightedRss += res * res;
    return {
      time: p.time,
      observedValue: p.value,
      predictedValue: pred,
      normalizedActivity: normAct,
      residual: res,
      weight: weights[idx]!,
    };
  });

  const ic = computeInformationCriteria(n, unweightedRss, numParameters);

  const halfLife = computeTimeToActivityThreshold({
    kd,
    order,
    targetActivityFraction: 0.5,
    residualActivityFraction: aInf,
  });
  const timeToRegeneration = computeTimeToActivityThreshold({
    kd,
    order,
    targetActivityFraction: regenThreshold,
    residualActivityFraction: aInf,
  });

  const inferredInitialTof =
    options?.initialTof ?? (obs.every((p) => p.sourceIsTof) ? y0 : undefined);

  const tonAtHalfLife =
    inferredInitialTof !== undefined && halfLife !== undefined
      ? computeCumulativePowerLawTon({
          initialTof: inferredInitialTof,
          kd,
          order,
          horizonTime: halfLife,
          residualActivityFraction: aInf,
        })
      : undefined;

  const totalTonBeforeRegeneration =
    inferredInitialTof !== undefined && timeToRegeneration !== undefined
      ? computeCumulativePowerLawTon({
          initialTof: inferredInitialTof,
          kd,
          order,
          horizonTime: timeToRegeneration,
          residualActivityFraction: aInf,
        })
      : undefined;

  const maxTheoreticalTotalTon =
    inferredInitialTof !== undefined && aInf === 0 && kd > 0 && order < 2
      ? inferredInitialTof / ((2 - order) * kd)
      : undefined;

  return {
    order,
    orderStdErr,
    initialValue: y0,
    initialValueStdErr,
    kd,
    kdStdErr,
    kdCi95,
    residualActivityFraction: aInf,
    halfLife,
    regenerationActivityThreshold: regenThreshold,
    timeToRegeneration,
    initialTof: inferredInitialTof,
    tonAtHalfLife,
    totalTonBeforeRegeneration,
    maxTheoreticalTotalTon,
    rSquared,
    rmse,
    rss,
    aic: ic.aic,
    aicc: ic.aicc,
    bic: ic.bic,
    degreesOfFreedom,
    numParameters,
    isWeighted,
    converged,
    iterations,
    mechanismClassification: classifyPowerLawMechanism(order),
    predictedPoints,
  };
}

/**
 * Fits and discriminates 1st-order (`d = 1`), 2nd-order (`d = 2`), and generalized free-order (`d` optimized)
 * power-law deactivation models on the same dataset, ranking mechanisms by `AICc` (falling back to `AIC`).
 */
export function comparePowerLawDeactivationModels(
  points: ReadonlyArray<TosActivityPoint>,
  options?: Omit<PowerLawDeactivationOptions, "order">,
): PowerLawModelComparisonResult {
  const firstOrder = fitPowerLawDeactivation(points, { ...options, order: 1 });
  const secondOrder = fitPowerLawDeactivation(points, { ...options, order: 2 });
  const generalizedOrder = fitPowerLawDeactivation(points, { ...options, order: "auto" });

  const entries: {
    readonly name: "first_order" | "second_order" | "generalized_order";
    readonly model: PowerLawDeactivationFitResult;
  }[] = [
    { name: "first_order", model: firstOrder },
    { name: "second_order", model: secondOrder },
    { name: "generalized_order", model: generalizedOrder },
  ];

  const useAicc = entries.every((e) => e.model.aicc !== undefined);
  entries.sort((a, b) => {
    const scoreA = useAicc ? a.model.aicc! : a.model.aic;
    const scoreB = useAicc ? b.model.aicc! : b.model.aic;
    return scoreA - scoreB;
  });

  const bestEntry = entries[0]!;

  return {
    firstOrder,
    secondOrder,
    generalizedOrder,
    bestModelName: bestEntry.name,
    bestModel: bestEntry.model,
    ranking: entries.map((e) => ({
      name: e.name,
      order: e.model.order,
      kd: e.model.kd,
      halfLife: e.model.halfLife,
      rss: e.model.rss,
      rSquared: e.model.rSquared,
      aic: e.model.aic,
      aicc: e.model.aicc,
      bic: e.model.bic,
    })),
  };
}

// ============================================================================
// 2. Voorhies Coking Law (C_c(t) = A * t^n) & Froment-Bischoff Activity Coupling
// ============================================================================

export interface VoorhiesCokingPoint {
  /** Time-on-stream `t > 0` (or `t = 0` only if `cokeContent === 0`). */
  readonly time: number;
  /** Deposited carbonaceous coke concentration `C_c(t) >= 0` (e.g., wt% or mg_coke / g_cat). */
  readonly cokeContent: number;
  /** Optional 1-sigma uncertainty in `cokeContent` (`> 0`). */
  readonly sigmaCoke?: number;
}

export interface VoorhiesCokingFitOptions {
  /**
   * Regression strategy:
   * - `"nonlinear"` (default): minimizes physical-space RSS `∑ w_i (C_{c,i} - A * t_i^n)²` via damped LM seeded by log-log OLS.
   * - `"log_linear"`: exact log-log OLS `ln(C_c) = ln(A) + n * ln(t)`.
   */
  readonly fitMethod?: "nonlinear" | "log_linear";
  /**
   * Optional maximum allowable coke loading `C_{c,max} > 0` (same units as `cokeContent`) before oxidative regeneration.
   * When supplied, computes `timeToRegenerationByCoke = (C_{c,max} / A)^(1 / n)`.
   */
  readonly maxCokeLimit?: number;
}

export type VoorhiesCokingRegime =
  | "strong_self_inhibiting_pore_mouth_coking"
  | "classic_voorhies_parabolic_coking"
  | "intermediate_multilayer_coking"
  | "constant_rate_linear_coking"
  | "autocatalytic_filamentous_coking";

export interface VoorhiesPredictedPoint {
  readonly time: number;
  readonly observedCokeContent: number;
  readonly predictedCokeContent: number;
  readonly residualCokeContent: number;
  readonly weight: number;
}

export interface VoorhiesCokingFitResult {
  /** Voorhies proportionality constant `A` (`C_c` at `t = 1` unit of time). */
  readonly voorhiesConstantA: number;
  /** Standard error of `A` (`undefined` when df <= 0). */
  readonly voorhiesConstantAStdErr: number | undefined;
  /** Two-tailed 95% Student-t CI for `A` (`undefined` when df <= 0). */
  readonly voorhiesConstantACi95: [number, number] | undefined;
  /** Voorhies time exponent `n` (`C_c(t) = A * t^n`; classic catalytic cracking `n ≈ 0.5`). */
  readonly voorhiesExponentN: number;
  /** Standard error of `n` (`undefined` when df <= 0). */
  readonly voorhiesExponentNStdErr: number | undefined;
  /** Two-tailed 95% Student-t CI for `n` (`undefined` when df <= 0). */
  readonly voorhiesExponentNCi95: [number, number] | undefined;
  /** Coefficient of determination `R²` in physical `C_c` space. */
  readonly rSquared: number;
  /** Coefficient of determination `R²` in linearized `ln(C_c)` vs `ln(t)` space. */
  readonly logLinearRSquared: number;
  /** Root-mean-square error in physical `C_c` units. */
  readonly rmseCoke: number;
  /** Residual sum of squares in physical `C_c` units. */
  readonly rss: number;
  /** Regression degrees of freedom (`N - 2`). */
  readonly degreesOfFreedom: number;
  /** Whether inverse-variance weights were applied. */
  readonly isWeighted: boolean;
  /** Physical classification of the Voorhies coking exponent `n`. */
  readonly cokingRegime: VoorhiesCokingRegime;
  /** Optional regeneration coke ceiling `C_{c,max}`. */
  readonly maxCokeLimit: number | undefined;
  /** Time-on-stream `(C_{c,max} / A)^(1 / n)` to reach `maxCokeLimit` (`undefined` when `maxCokeLimit` is not supplied). */
  readonly timeToRegenerationByCoke: number | undefined;
  /** Point-by-point fitted Voorhies coking trajectory. */
  readonly predictedPoints: readonly VoorhiesPredictedPoint[];
}

export type FromentCokeActivityModel = "exponential" | "hyperbolic" | "linear";

/**
 * Predicts coke content `C_c(t) = A * t^n` at time-on-stream `time >= 0`.
 */
export function predictVoorhiesCokeContent(
  params: { readonly voorhiesConstantA: number; readonly voorhiesExponentN: number },
  time: number,
): number {
  const { voorhiesConstantA: a, voorhiesExponentN: n } = params;
  if (!Number.isFinite(a) || !(a > 0)) {
    throw new RangeError(`voorhiesConstantA (${a}) must be finite and > 0.`);
  }
  if (!Number.isFinite(n) || !(n > 0)) {
    throw new RangeError(`voorhiesExponentN (${n}) must be finite and > 0.`);
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`Time-on-stream (${time}) must be finite and >= 0.`);
  }
  if (time === 0) {
    return 0;
  }
  return a * Math.pow(time, n);
}

/**
 * Evaluates catalyst activity `a(t)` coupled to Voorhies coking `C_c(t) = A * t^n`
 * via Froment-Bischoff coke deactivation functions:
 * - `"exponential"` (default): `a(t) = exp(-alpha_c * A * t^n)`
 * - `"hyperbolic"`: `a(t) = 1 / (1 + alpha_c * A * t^n)`
 * - `"linear"`: `a(t) = max(0, 1 - alpha_c * A * t^n)`
 */
export function evaluateVoorhiesFromentActivity(
  params: {
    readonly voorhiesConstantA: number;
    readonly voorhiesExponentN: number;
    readonly cokeSensitivityAlpha: number;
    readonly model?: FromentCokeActivityModel;
  },
  time: number,
): number {
  if (!Number.isFinite(params.cokeSensitivityAlpha) || params.cokeSensitivityAlpha < 0) {
    throw new RangeError(
      `cokeSensitivityAlpha (${params.cokeSensitivityAlpha}) must be finite and >= 0.`,
    );
  }
  const coke = predictVoorhiesCokeContent(params, time);
  const u = params.cokeSensitivityAlpha * coke;
  const model = params.model ?? "exponential";

  if (model === "exponential") {
    return Math.exp(-u);
  }
  if (model === "hyperbolic") {
    return 1 / (1 + u);
  }
  return Math.max(0, 1 - u);
}

function classifyVoorhiesExponent(n: number): VoorhiesCokingRegime {
  if (n < 0.4) {
    return "strong_self_inhibiting_pore_mouth_coking";
  }
  if (n <= 0.65) {
    return "classic_voorhies_parabolic_coking";
  }
  if (n < 0.9) {
    return "intermediate_multilayer_coking";
  }
  if (n <= 1.1) {
    return "constant_rate_linear_coking";
  }
  return "autocatalytic_filamentous_coking";
}

/**
 * Fits the Voorhies coking correlation `C_c(t) = A * t^n` to experimental `(time, cokeContent)` measurements.
 */
export function fitVoorhiesCokingLaw(
  points: ReadonlyArray<VoorhiesCokingPoint>,
  options?: VoorhiesCokingFitOptions,
): VoorhiesCokingFitResult {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(
      `At least 2 coking data points are required to fit Voorhies law (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }
  const fitMethod = options?.fitMethod ?? "nonlinear";
  const maxCokeLimit = options?.maxCokeLimit;
  if (maxCokeLimit !== undefined && (!Number.isFinite(maxCokeLimit) || !(maxCokeLimit > 0))) {
    throw new RangeError(`maxCokeLimit (${maxCokeLimit}) must be finite and > 0 when provided.`);
  }

  const positivePoints: VoorhiesCokingPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Coking point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.time) || pt.time < 0) {
      throw new RangeError(`Coking point at index ${i} has invalid time (${pt.time}); must be >= 0.`);
    }
    if (!Number.isFinite(pt.cokeContent) || pt.cokeContent < 0) {
      throw new RangeError(
        `Coking point at index ${i} has invalid cokeContent (${pt.cokeContent}); must be >= 0.`,
      );
    }
    if (pt.time === 0 && pt.cokeContent !== 0) {
      throw new RangeError(
        `Coking point at index ${i} has non-zero cokeContent (${pt.cokeContent}) at time = 0, violating Voorhies C_c(0) = 0.`,
      );
    }
    if (pt.time > 0 && !(pt.cokeContent > 0)) {
      throw new RangeError(
        `Coking point at index ${i} at time = ${pt.time} must have positive cokeContent (> 0).`,
      );
    }
    if (pt.sigmaCoke !== undefined && (!Number.isFinite(pt.sigmaCoke) || !(pt.sigmaCoke > 0))) {
      throw new RangeError(
        `Coking point at index ${i} has invalid sigmaCoke (${pt.sigmaCoke}); must be > 0.`,
      );
    }
    if (pt.time > 0) {
      positivePoints.push(pt);
    }
  }

  if (positivePoints.length < 2) {
    throw new RangeError("At least 2 coking data points with time > 0 and cokeContent > 0 are required.");
  }

  const distinctPositiveTimes = new Set(positivePoints.map((p) => p.time));
  if (distinctPositiveTimes.size < 2) {
    throw new RangeError("At least two distinct positive time-on-stream values are required to fit Voorhies law.");
  }

  const isWeighted = points.every((p) => p.sigmaCoke !== undefined && p.sigmaCoke > 0);
  const logWeights = isWeighted
    ? positivePoints.map((p) => {
        const ratio = p.cokeContent / p.sigmaCoke!;
        return ratio * ratio;
      })
    : undefined;

  const logOls = fitWeightedOls(
    positivePoints.map((p) => Math.log(p.time)),
    positivePoints.map((p) => Math.log(p.cokeContent)),
    logWeights,
  );

  let aEst = Math.exp(logOls.intercept);
  let nEst = logOls.slope;
  if (!(nEst > 0)) {
    throw new RangeError(
      `Fitted Voorhies coking exponent n (${nEst}) is non-positive; coke loading must increase with time-on-stream.`,
    );
  }

  const weights = isWeighted
    ? points.map((p) => 1 / (p.sigmaCoke! * p.sigmaCoke!))
    : points.map(() => 1);

  let aStdErr: number | undefined;
  let nStdErr: number | undefined;
  const degreesOfFreedom = points.length - 2;
  const tCrit = studentTCritical95TwoTailed(degreesOfFreedom);

  if (fitMethod === "log_linear") {
    aStdErr = logOls.interceptStdErr !== undefined ? aEst * logOls.interceptStdErr : undefined;
    nStdErr = logOls.slopeStdErr;
  } else {
    // Refine (A, n) by damped Levenberg-Marquardt directly in C_c space
    const calcRss = (candA: number, candN: number): number => {
      let sum = 0;
      for (let i = 0; i < points.length; i += 1) {
        const t = points[i]!.time;
        const pred = t === 0 ? 0 : candA * Math.pow(t, candN);
        const res = points[i]!.cokeContent - pred;
        sum += weights[i]! * res * res;
      }
      return sum;
    };

    let currentRss = calcRss(aEst, nEst);
    let lambda = 1e-3;
    for (let iter = 0; iter < 150; iter += 1) {
      let j00 = 0;
      let j01 = 0;
      let j11 = 0;
      let g0 = 0;
      let g1 = 0;

      for (let i = 0; i < points.length; i += 1) {
        const t = points[i]!.time;
        if (t === 0) {
          continue;
        }
        const w = weights[i]!;
        const tPowN = Math.pow(t, nEst);
        const pred = aEst * tPowN;
        const res = points[i]!.cokeContent - pred;
        const dA = tPowN;
        const dN = pred * Math.log(t);

        j00 += w * dA * dA;
        j01 += w * dA * dN;
        j11 += w * dN * dN;
        g0 += w * dA * res;
        g1 += w * dN * res;
      }

      if (Math.max(Math.abs(g0), Math.abs(g1)) <= 1e-13 || currentRss <= 1e-28) {
        break;
      }

      let accepted = false;
      for (let sub = 0; sub < 20; sub += 1) {
        const delta = solveLinearSystem(
          [
            [j00 + lambda * Math.max(j00, 1e-8), j01],
            [j01, j11 + lambda * Math.max(j11, 1e-8)],
          ],
          [g0, g1],
        );
        if (!delta) {
          lambda *= 10;
          continue;
        }
        const candA = aEst + delta[0]!;
        const candN = nEst + delta[1]!;
        if (!(candA > 0) || !(candN > 0 && candN <= 10)) {
          lambda *= 10;
          continue;
        }
        const candRss = calcRss(candA, candN);
        if (Number.isFinite(candRss) && candRss <= currentRss + 1e-15 * currentRss) {
          const relStep = Math.max(
            Math.abs(candA - aEst) / aEst,
            Math.abs(candN - nEst) / nEst,
          );
          aEst = candA;
          nEst = candN;
          currentRss = candRss;
          lambda = Math.max(1e-11, lambda * 0.3);
          accepted = true;
          if (relStep < 1e-12) {
            iter = 150;
          }
          break;
        }
        lambda *= 10;
      }
      if (!accepted && lambda > 1e14) {
        break;
      }
    }

    if (degreesOfFreedom >= 1) {
      let j00 = 0;
      let j01 = 0;
      let j11 = 0;
      for (let i = 0; i < points.length; i += 1) {
        const t = points[i]!.time;
        if (t === 0) {
          continue;
        }
        const w = weights[i]!;
        const tPowN = Math.pow(t, nEst);
        const dA = tPowN;
        const dN = aEst * tPowN * Math.log(t);
        j00 += w * dA * dA;
        j01 += w * dA * dN;
        j11 += w * dN * dN;
      }
      const cov = invertMatrix([
        [j00, j01],
        [j01, j11],
      ]);
      if (cov) {
        const s2 = currentRss / degreesOfFreedom;
        const scale = isWeighted ? Math.max(1, s2) : s2;
        aStdErr = cov[0]![0]! >= 0 ? Math.sqrt(scale * cov[0]![0]!) : undefined;
        nStdErr = cov[1]![1]! >= 0 ? Math.sqrt(scale * cov[1]![1]!) : undefined;
      }
    }
  }

  let rss = 0;
  const wSum = weights.reduce((acc, w) => acc + w, 0);
  const meanCoke =
    points.reduce((acc, p, idx) => acc + weights[idx]! * p.cokeContent, 0) / wSum;
  let tss = 0;

  const predictedPoints: VoorhiesPredictedPoint[] = points.map((p, idx) => {
    const pred = p.time === 0 ? 0 : aEst * Math.pow(p.time, nEst);
    const res = p.cokeContent - pred;
    const w = weights[idx]!;
    rss += w * res * res;
    const dy = p.cokeContent - meanCoke;
    tss += w * dy * dy;
    return {
      time: p.time,
      observedCokeContent: p.cokeContent,
      predictedCokeContent: pred,
      residualCokeContent: res,
      weight: w,
    };
  });

  const rSquared =
    tss <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / tss));
  const rmseCoke = Math.sqrt(rss / wSum);

  const voorhiesConstantACi95: [number, number] | undefined =
    aStdErr !== undefined && tCrit !== undefined
      ? [aEst - tCrit * aStdErr, aEst + tCrit * aStdErr]
      : undefined;
  const voorhiesExponentNCi95: [number, number] | undefined =
    nStdErr !== undefined && tCrit !== undefined
      ? [nEst - tCrit * nStdErr, nEst + tCrit * nStdErr]
      : undefined;

  const timeToRegenerationByCoke =
    maxCokeLimit !== undefined ? Math.pow(maxCokeLimit / aEst, 1 / nEst) : undefined;

  return {
    voorhiesConstantA: aEst,
    voorhiesConstantAStdErr: aStdErr,
    voorhiesConstantACi95,
    voorhiesExponentN: nEst,
    voorhiesExponentNStdErr: nStdErr,
    voorhiesExponentNCi95,
    rSquared,
    logLinearRSquared: logOls.rSquared,
    rmseCoke,
    rss,
    degreesOfFreedom,
    isWeighted,
    cokingRegime: classifyVoorhiesExponent(nEst),
    maxCokeLimit,
    timeToRegenerationByCoke,
    predictedPoints,
  };
}

// ============================================================================
// 3. Scott / Schüth Conversion-Corrected True Intrinsic Stability Engine
// ============================================================================

export interface TosConversionPoint {
  /** Time-on-stream `t >= 0` (e.g., hours). */
  readonly time: number;
  /** Fractional substrate conversion `X(t)` strictly in `(0, X_eq)`. */
  readonly conversion: number;
  /** Optional 1-sigma conversion uncertainty `sigma_X > 0` for exact Jacobian-propagated WLS. */
  readonly sigmaConversion?: number;
}

export type StabilityReactorModel = "cstr" | "pfr";

export interface ConversionCorrectedStabilityOptions {
  /**
   * Thermodynamic equilibrium conversion `X_eq` in `(0, 1]` (default: `1.0` for irreversible reactions).
   * Every measured conversion must satisfy `0 < X(t) < X_eq`.
   */
  readonly equilibriumConversion?: number;
  /**
   * Flow reactor residence-time/mass-balance model for conversion correction:
   * - `"cstr"` (default): canonical Scott/Schüth & Levenspiel logit stability line
   *   `ln((X_eq - X) / X) = ln((X_eq - X_0) / X_0) + k_d * t`
   * - `"pfr"`: integral 1st-order plug-flow packed-bed stability line
   *   `-ln[-ln(1 - X / X_eq)] = -ln(Da_0) + k_d * t`
   */
  readonly reactorModel?: StabilityReactorModel;
  /**
   * Intrinsic normalized activity threshold `a_regen` in `(0, 1)` triggering catalyst regeneration (default: `0.2`).
   */
  readonly regenerationActivityThreshold?: number;
  /**
   * Optional conversion floor `X_regen` in `(0, X_0)` triggering regeneration when exit conversion falls below spec.
   * When supplied, overrides `regenerationActivityThreshold` for determining `timeToRegeneration`.
   */
  readonly regenerationConversionThreshold?: number;
  /**
   * Optional unmasked intrinsic initial turnover frequency `TOF_0` (`time⁻¹`).
   * If omitted while `molarFeedRate` and `activeSitesMol` are supplied, `TOF_0` is inferred exactly from `Da_0`:
   *   `TOF_0 = (F_{A0} * X_eq * Da_0) / n_sites`.
   */
  readonly initialTof?: number;
  /**
   * Optional substrate molar feed rate `F_{A0}` (`mol / time`) into the continuous-flow reactor.
   */
  readonly molarFeedRate?: number;
  /**
   * Optional total initial active catalytic sites `n_sites` (`mol`) loaded in the reactor bed.
   */
  readonly activeSitesMol?: number;
}

export interface StabilityPredictedPoint {
  readonly time: number;
  readonly observedConversion: number;
  readonly predictedConversion: number;
  /** Transformed stability ordinate: `ln((X_eq - X) / X)` for `"cstr"`, or `-ln[-ln(1 - X / X_eq)]` for `"pfr"`. */
  readonly observedStabilityY: number;
  readonly predictedStabilityY: number;
  readonly residualStabilityY: number;
  /** True conversion-corrected intrinsic activity `a_true(t) = Da(t) / Da_0`. */
  readonly trueIntrinsicActivity: number;
  /** Naive uncorrected conversion ratio `X(t) / X_0` (demonstrates high-conversion masking!). */
  readonly apparentConversionRatio: number;
  readonly weight: number;
}

export interface ConversionCorrectedStabilityResult {
  readonly reactorModel: StabilityReactorModel;
  readonly equilibriumConversion: number;
  /**
   * Slope of the conversion-corrected stability plot (`ln((X_eq - X) / X)` vs TOS for CSTR,
   * `-ln[-ln(1 - X / X_eq)]` vs TOS for PFR) in `time⁻¹`. Positive slope indicates deactivation.
   */
  readonly stabilitySlope: number;
  readonly stabilitySlopeStdErr: number | undefined;
  readonly stabilitySlopeCi95: [number, number] | undefined;
  /** Fitted intercept at `t = 0` (`ln((X_eq - X_0) / X_0)` for CSTR, `-ln(Da_0)` for PFR). */
  readonly intercept: number;
  readonly interceptStdErr: number | undefined;
  /** True intrinsic 1st-order catalyst deactivation rate constant `k_d = max(0, stabilitySlope)` (`time⁻¹`). */
  readonly kd: number;
  readonly kdStdErr: number | undefined;
  readonly kdCi95: [number, number] | undefined;
  /** True intrinsic catalyst half-life `t_{1/2} = ln(2) / k_d` (`undefined` if `stabilitySlope <= 0`). */
  readonly halfLife: number | undefined;
  /**
   * Apparent time required for raw exit conversion `X(t)` itself to halve to `0.5 * X_0` (`undefined` if `stabilitySlope <= 0`).
   * Exceeds true `halfLife` dramatically when `Da_0 >> 1` (`t_{X/2} = ln(2 + Da_0) / k_d` in CSTR).
   */
  readonly apparentConversionHalfTime: number | undefined;
  /** Fitted initial conversion `X_0` at `t = 0`. */
  readonly fittedInitialConversion: number;
  /** Fitted initial effective Damköhler number `Da_0` at `t = 0`. */
  readonly initialDamkohlerNumber: number;
  /** Naive apparent deactivation constant `-slope(ln X vs t)` obtained without conversion correction (`time⁻¹`). */
  readonly apparentKdFromRawConversion: number;
  /**
   * Ratio `k_d / k_{d,apparent}` quantifying how severely high conversion masks catalyst death
   * (`undefined` when `apparentKdFromRawConversion <= 0`).
   */
  readonly deactivationMaskingFactor: number | undefined;
  /** `true` when `X_0 / X_eq >= 0.80` (Schüth/Scott high-conversion regime where raw X(t) masks deactivation). */
  readonly isHighConversionMasked: boolean;
  /** Effective intrinsic activity fraction `a_regen` at regeneration. */
  readonly regenerationActivityThreshold: number;
  /** Time-on-stream `t_regen` until regeneration threshold is reached (`undefined` if `stabilitySlope <= 0`). */
  readonly timeToRegeneration: number | undefined;
  /** Unmasked intrinsic initial turnover frequency `TOF_0` (`time⁻¹`), if supplied or inferred from `F_{A0}` & `n_sites`. */
  readonly initialTof: number | undefined;
  /**
   * True intrinsic site-capacity cumulative TON before regeneration:
   *   `TON_intrinsic(t_regen) = ∫_0^{t_regen} TOF_0 * exp(-k_d * t) dt = TOF_0 * (1 - exp(-k_d * t_regen)) / k_d`.
   */
  readonly totalTonBeforeRegeneration: number | undefined;
  /**
   * Actual reactor-converted substrate cumulative TON before regeneration:
   *   `TON_reactor(t_regen) = (F_{A0} / n_sites) * ∫_0^{t_regen} X(t) dt`
   * (`undefined` unless both `molarFeedRate` and `activeSitesMol` are supplied and `timeToRegeneration` is finite).
   */
  readonly reactorCumulativeTonBeforeRegeneration: number | undefined;
  /**
   * Scott maximum lifetime total turnover number `TTON = ∫_0^∞ TOF_0 * exp(-k_d * t) dt = TOF_0 / k_d`
   * (`undefined` if `initialTof` is unavailable or `stabilitySlope <= 0`).
   */
  readonly maxTheoreticalTotalTon: number | undefined;
  /** Coefficient of determination `R²` on the conversion-corrected linear stability plot. */
  readonly rSquared: number;
  /** Root-mean-square residual on the transformed stability ordinate. */
  readonly rmseStabilityY: number;
  /** Root-mean-square error in back-predicted fractional conversion `X(t)`. */
  readonly rmseConversion: number;
  readonly degreesOfFreedom: number;
  readonly isWeighted: boolean;
  readonly predictedPoints: readonly StabilityPredictedPoint[];
}

/**
 * 16-point Gauss-Legendre quadrature on `[0, b]` for exact numerical integration of PFR conversion `X_PFR(t)`.
 */
function integrateGaussLegendre16(fn: (t: number) => number, b: number): number {
  if (b <= 0) {
    return 0;
  }
  const nodes = [
    0.09501250983763744,
    0.2816035507792589,
    0.45801677765722737,
    0.6178762444026438,
    0.755404408355003,
    0.8656312023878318,
    0.9445750230732326,
    0.9894009349916499,
  ] as const;
  const weights = [
    0.1894506104550685,
    0.18260341504492358,
    0.16915651939500254,
    0.14959598881657674,
    0.12462897125553388,
    0.09515851168249279,
    0.062253523938647894,
    0.027152459411754096,
  ] as const;

  const half = 0.5 * b;
  let sum = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const dx = half * nodes[i]!;
    sum += weights[i]! * (fn(half - dx) + fn(half + dx));
  }
  return half * sum;
}

/**
 * Evaluates conversion `X(t)` at time-on-stream `time` given initial Damköhler number `Da_0`,
 * 1st-order deactivation constant `kd`, equilibrium conversion `X_eq`, and flow reactor model (`"cstr"` or `"pfr"`).
 */
export function predictDeactivatingReactorConversion(
  params: {
    readonly initialDamkohlerNumber: number;
    readonly kd: number;
    readonly equilibriumConversion?: number;
    readonly reactorModel?: StabilityReactorModel;
  },
  time: number,
): number {
  const xEq = params.equilibriumConversion ?? 1;
  const model = params.reactorModel ?? "cstr";
  if (!Number.isFinite(xEq) || !(xEq > 0 && xEq <= 1)) {
    throw new RangeError(`equilibriumConversion (${xEq}) must lie in (0, 1].`);
  }
  if (!Number.isFinite(params.initialDamkohlerNumber) || !(params.initialDamkohlerNumber > 0)) {
    throw new RangeError(
      `initialDamkohlerNumber (${params.initialDamkohlerNumber}) must be finite and > 0.`,
    );
  }
  if (!Number.isFinite(params.kd)) {
    throw new RangeError(`kd (${params.kd}) must be finite.`);
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(`time (${time}) must be finite and >= 0.`);
  }

  const daT = params.initialDamkohlerNumber * Math.exp(-params.kd * time);
  if (model === "cstr") {
    return (xEq * daT) / (1 + daT);
  }
  return xEq * (1 - Math.exp(-daT));
}

/**
 * Fits the Scott / Schüth conversion-corrected intrinsic catalyst stability relationship:
 *   - CSTR / Logit (default): `ln((X_eq - X(t)) / X(t)) = ln((X_eq - X_0) / X_0) + k_d * t`
 *   - Integral PFR:           `-ln[-ln(1 - X(t) / X_eq)] = -ln(Da_0) + k_d * t`
 *
 * Recovers unmasked true `k_d`, intrinsic half-life `t_{1/2}`, high-conversion masking factor,
 * time to regeneration, and total cumulative Turnover Number (`TON`) before regeneration.
 */
export function fitConversionCorrectedStability(
  points: ReadonlyArray<TosConversionPoint>,
  options?: ConversionCorrectedStabilityOptions,
): ConversionCorrectedStabilityResult {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(
      `At least 2 time-on-stream conversion points are required (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  const xEq = options?.equilibriumConversion ?? 1.0;
  if (!Number.isFinite(xEq) || !(xEq > 0 && xEq <= 1)) {
    throw new RangeError(
      `equilibriumConversion (${xEq}) must be finite and satisfy 0 < X_eq <= 1.`,
    );
  }

  const reactorModel: StabilityReactorModel = options?.reactorModel ?? "cstr";
  if (reactorModel !== "cstr" && reactorModel !== "pfr") {
    throw new RangeError(`Unsupported reactorModel (${String(reactorModel)}); expected "cstr" or "pfr".`);
  }

  const requestedRegenActivity =
    options?.regenerationActivityThreshold ?? DEFAULT_REGENERATION_ACTIVITY_THRESHOLD;
  if (
    !Number.isFinite(requestedRegenActivity) ||
    !(requestedRegenActivity > 0 && requestedRegenActivity < 1)
  ) {
    throw new RangeError(
      `regenerationActivityThreshold (${requestedRegenActivity}) must lie strictly in (0, 1).`,
    );
  }

  if (
    options?.regenerationConversionThreshold !== undefined &&
    (!Number.isFinite(options.regenerationConversionThreshold) ||
      !(options.regenerationConversionThreshold > 0 && options.regenerationConversionThreshold < xEq))
  ) {
    throw new RangeError(
      `regenerationConversionThreshold (${options.regenerationConversionThreshold}) must satisfy 0 < X_regen < X_eq (${xEq}).`,
    );
  }

  if (
    options?.initialTof !== undefined &&
    (!Number.isFinite(options.initialTof) || !(options.initialTof > 0))
  ) {
    throw new RangeError(`initialTof (${options.initialTof}) must be finite and > 0.`);
  }
  if (
    options?.molarFeedRate !== undefined &&
    (!Number.isFinite(options.molarFeedRate) || !(options.molarFeedRate > 0))
  ) {
    throw new RangeError(`molarFeedRate (${options.molarFeedRate}) must be finite and > 0.`);
  }
  if (
    options?.activeSitesMol !== undefined &&
    (!Number.isFinite(options.activeSitesMol) || !(options.activeSitesMol > 0))
  ) {
    throw new RangeError(`activeSitesMol (${options.activeSitesMol}) must be finite and > 0.`);
  }

  const ts: number[] = [];
  const xsConv: number[] = [];
  const ysTransformed: number[] = [];
  const daObserved: number[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Conversion point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.time) || pt.time < 0) {
      throw new RangeError(`Point at index ${i} has invalid time (${pt.time}); must be >= 0.`);
    }
    if (!Number.isFinite(pt.conversion) || !(pt.conversion > 0 && pt.conversion < xEq)) {
      throw new RangeError(
        `Point at index ${i} has conversion (${pt.conversion}) outside valid open interval (0, X_eq=${xEq}); conversions at or above X_eq have infinite chemical-equilibrium masking and cannot be inverted.`,
      );
    }
    if (
      pt.sigmaConversion !== undefined &&
      (!Number.isFinite(pt.sigmaConversion) || !(pt.sigmaConversion > 0))
    ) {
      throw new RangeError(
        `Point at index ${i} has invalid sigmaConversion (${pt.sigmaConversion}); must be > 0.`,
      );
    }

    ts.push(pt.time);
    xsConv.push(pt.conversion);

    if (reactorModel === "cstr") {
      // y = ln((X_eq - X) / X), Da = X / (X_eq - X) = exp(-y)
      const ratio = (xEq - pt.conversion) / pt.conversion;
      ysTransformed.push(Math.log(ratio));
      daObserved.push(1 / ratio);
    } else {
      // Da = -ln(1 - X / X_eq), y = -ln(Da) = -ln[-ln(1 - X / X_eq)]
      const da = -Math.log(1 - pt.conversion / xEq);
      ysTransformed.push(-Math.log(da));
      daObserved.push(da);
    }
  }

  const useWeighted = points.every(
    (pt) => pt.sigmaConversion !== undefined && pt.sigmaConversion > 0,
  );

  // First-order Gaussian error propagation: w_i = 1 / (|dy / dX| * sigma_X)^2
  const rawWeights = useWeighted
    ? points.map((pt, idx) => {
        const x = pt.conversion;
        const sigmaX = pt.sigmaConversion!;
        let dyDxAbs: number;
        if (reactorModel === "cstr") {
          // d/dX ln((X_eq - X) / X) = -X_eq / (X * (X_eq - X))
          dyDxAbs = xEq / (x * (xEq - x));
        } else {
          // d/dX [-ln(-ln(1 - X / X_eq))] = -1 / ((X_eq - X) * [-ln(1 - X / X_eq)])
          dyDxAbs = 1 / ((xEq - x) * daObserved[idx]!);
        }
        const sigmaY = dyDxAbs * sigmaX;
        return 1 / (sigmaY * sigmaY);
      })
    : undefined;

  const reg = fitWeightedOls(ts, ysTransformed, rawWeights);

  const stabilitySlope = reg.slope;
  const stabilitySlopeStdErr = reg.slopeStdErr;
  const stabilitySlopeCi95: [number, number] | undefined =
    stabilitySlopeStdErr !== undefined && reg.tCritical95 !== undefined
      ? [
          stabilitySlope - reg.tCritical95 * stabilitySlopeStdErr,
          stabilitySlope + reg.tCritical95 * stabilitySlopeStdErr,
        ]
      : undefined;

  const intercept = reg.intercept;
  const interceptStdErr = reg.interceptStdErr;

  const initialDamkohlerNumber = Math.exp(-intercept);
  const fittedInitialConversion =
    reactorModel === "cstr"
      ? xEq / (1 + Math.exp(intercept))
      : xEq * (1 - Math.exp(-initialDamkohlerNumber));

  const isDeactivating = stabilitySlope > 0;
  const kd = isDeactivating ? stabilitySlope : 0;
  const kdStdErr = stabilitySlopeStdErr;
  const kdCi95 = stabilitySlopeCi95;

  const halfLife = isDeactivating ? Math.LN2 / kd : undefined;

  let apparentConversionHalfTime: number | undefined;
  if (isDeactivating) {
    if (reactorModel === "cstr") {
      // Exact analytical solution to X(t_{X/2}) = 0.5 * X_0: exp(k_d * t_{X/2}) = 2 + Da_0
      apparentConversionHalfTime = Math.log(2 + initialDamkohlerNumber) / kd;
    } else {
      // Exact solution to 1 - exp(-Da_0 * exp(-k_d * t)) = 0.5 * (1 - exp(-Da_0))
      const targetDa = -Math.log(1 - (0.5 * fittedInitialConversion) / xEq);
      apparentConversionHalfTime = Math.log(initialDamkohlerNumber / targetDa) / kd;
    }
  }

  // Naive uncorrected apparent 1st-order decay from ln(X) vs t
  const rawLnXReg = fitWeightedOls(
    ts,
    xsConv.map((x) => Math.log(x)),
  );
  const apparentKdFromRawConversion = Math.max(0, -rawLnXReg.slope);
  const deactivationMaskingFactor =
    isDeactivating && apparentKdFromRawConversion > 1e-15
      ? kd / apparentKdFromRawConversion
      : undefined;

  const isHighConversionMasked =
    fittedInitialConversion / xEq >= HIGH_CONVERSION_MASKING_RATIO_THRESHOLD;

  // Determine regeneration threshold & time-to-regeneration
  let effectiveRegenActivity = requestedRegenActivity;
  let timeToRegeneration: number | undefined;

  if (options?.regenerationConversionThreshold !== undefined) {
    const xRegen = options.regenerationConversionThreshold;
    const daRegen =
      reactorModel === "cstr"
        ? xRegen / (xEq - xRegen)
        : -Math.log(1 - xRegen / xEq);
    effectiveRegenActivity = daRegen / initialDamkohlerNumber;
    if (isDeactivating && effectiveRegenActivity < 1 && effectiveRegenActivity > 0) {
      timeToRegeneration = -Math.log(effectiveRegenActivity) / kd;
    }
  } else if (isDeactivating) {
    timeToRegeneration = -Math.log(effectiveRegenActivity) / kd;
  }

  // Intrinsic TOF_0 & cumulative TON integrations
  const hasFlowSiteParams =
    options?.molarFeedRate !== undefined && options?.activeSitesMol !== undefined;
  const inferredInitialTof =
    options?.initialTof ??
    (hasFlowSiteParams
      ? (options.molarFeedRate! * xEq * initialDamkohlerNumber) / options.activeSitesMol!
      : undefined);

  const totalTonBeforeRegeneration =
    inferredInitialTof !== undefined && timeToRegeneration !== undefined && isDeactivating
      ? (inferredInitialTof * (1 - Math.exp(-kd * timeToRegeneration))) / kd
      : undefined;

  const maxTheoreticalTotalTon =
    inferredInitialTof !== undefined && isDeactivating
      ? inferredInitialTof / kd
      : undefined;

  let reactorCumulativeTonBeforeRegeneration: number | undefined;
  if (hasFlowSiteParams && timeToRegeneration !== undefined && isDeactivating) {
    const feedPerSite = options.molarFeedRate! / options.activeSitesMol!;
    let integralConversion: number;
    if (reactorModel === "cstr") {
      // Exact closed-form analytical integral: ∫_0^T X_eq * Da_0 * e^(-kd t) / (1 + Da_0 * e^(-kd t)) dt
      integralConversion =
        (xEq / kd) *
        Math.log(
          (1 + initialDamkohlerNumber) /
            (1 + initialDamkohlerNumber * Math.exp(-kd * timeToRegeneration)),
        );
    } else {
      integralConversion = integrateGaussLegendre16(
        (t) => xEq * (1 - Math.exp(-initialDamkohlerNumber * Math.exp(-kd * t))),
        timeToRegeneration,
      );
    }
    reactorCumulativeTonBeforeRegeneration = feedPerSite * integralConversion;
  }

  let sumSqConvErr = 0;
  const predictedPoints: StabilityPredictedPoint[] = points.map((pt, idx) => {
    const predY = reg.predictedY[idx]!;
    const predConversion = predictDeactivatingReactorConversion(
      {
        initialDamkohlerNumber,
        kd: stabilitySlope,
        equilibriumConversion: xEq,
        reactorModel,
      },
      pt.time,
    );
    const convErr = pt.conversion - predConversion;
    sumSqConvErr += convErr * convErr;

    return {
      time: pt.time,
      observedConversion: pt.conversion,
      predictedConversion: predConversion,
      observedStabilityY: ysTransformed[idx]!,
      predictedStabilityY: predY,
      residualStabilityY: reg.residualsY[idx]!,
      trueIntrinsicActivity: daObserved[idx]! / initialDamkohlerNumber,
      apparentConversionRatio: pt.conversion / fittedInitialConversion,
      weight: reg.weights[idx]!,
    };
  });

  const rmseConversion = Math.sqrt(sumSqConvErr / points.length);

  return {
    reactorModel,
    equilibriumConversion: xEq,
    stabilitySlope,
    stabilitySlopeStdErr,
    stabilitySlopeCi95,
    intercept,
    interceptStdErr,
    kd,
    kdStdErr,
    kdCi95,
    halfLife,
    apparentConversionHalfTime,
    fittedInitialConversion,
    initialDamkohlerNumber,
    apparentKdFromRawConversion,
    deactivationMaskingFactor,
    isHighConversionMasked,
    regenerationActivityThreshold: effectiveRegenActivity,
    timeToRegeneration,
    initialTof: inferredInitialTof,
    totalTonBeforeRegeneration,
    reactorCumulativeTonBeforeRegeneration,
    maxTheoreticalTotalTon,
    rSquared: reg.rSquared,
    rmseStabilityY: reg.rmseY,
    rmseConversion,
    degreesOfFreedom: reg.degreesOfFreedom,
    isWeighted: reg.isWeighted,
    predictedPoints,
  };
}
