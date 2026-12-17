/**
 * Deterministic Physical-Chemistry Kinetics & Transition-State Thermodynamics Engine
 *
 * Implements:
 * 1. Arrhenius Weighted / Ordinary Least-Squares Regression (`fitArrheniusEquation`)
 *    ln(k) = ln(A) - Ea / (R * T)
 * 2. Eyring-Polanyi Transition-State Theory Regression (`fitEyringEquation`)
 *    ln(k / T) = ln(kappa * kB / h) + ΔS‡ / R - ΔH‡ / (R * T)
 *    with exact slope-intercept covariance propagation for ΔG‡(T_ref)
 * 3. Deuterium Kinetic Isotope Effect Analysis (`evaluateKineticIsotopeEffect`)
 *    KIE = kH / kD, Gaussian error propagation, ΔΔG‡ = R * T * ln(kH / kD),
 *    and physical-organic mechanistic regime classification.
 *
 * All constants follow exact SI / CODATA 2018 definitions.
 */

/** Molar gas constant R in J·mol⁻¹·K⁻¹ (SI 2019 exact definition). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.314462618;

/** Boltzmann constant k_B in J·K⁻¹ (SI 2019 exact definition). */
export const BOLTZMANN_CONSTANT_KB_J_PER_K = 1.380649e-23;

/** Planck constant h in J·s (SI 2019 exact definition). */
export const PLANCK_CONSTANT_H_J_S = 6.62607015e-34;

/** Ice point offset 0 °C in Kelvin. */
export const ZERO_CELSIUS_IN_KELVIN = 273.15;

/** Standard thermodynamic reference temperature 298.15 K (25.00 °C). */
export const DEFAULT_REF_TEMPERATURE_K = 298.15;

/** Semiclassical C-H / C-D stretching zero-point-energy KIE upper limit at ~298.15 K. */
export const SEMICLASSICAL_PRIMARY_KIE_LIMIT_298K = 7.5;

/** Canonical transition threshold between secondary and primary H/D KIE at ~298.15 K. */
export const SECONDARY_TO_PRIMARY_KIE_THRESHOLD_298K = 1.8;

/** Standard normal 0.975 quantile Φ⁻¹(0.975) for asymptotic Student-t evaluation. */
const NORMAL_Z_0975 = 1.959963984540054;

/**
 * Converts Celsius temperature (°C) to absolute Kelvin temperature (K).
 * Throws a RangeError if the input is non-finite or at/below absolute zero (-273.15 °C).
 */
export function celsiusToKelvin(temperatureC: number): number {
  if (!Number.isFinite(temperatureC)) {
    throw new RangeError("Temperature in Celsius must be a finite number.");
  }
  const temperatureK = temperatureC + ZERO_CELSIUS_IN_KELVIN;
  if (!(temperatureK > 0)) {
    throw new RangeError(
      `Temperature ${temperatureC} °C (${temperatureK} K) must be strictly above absolute zero (-273.15 °C).`,
    );
  }
  return temperatureK;
}

/**
 * Converts absolute Kelvin temperature (K) to Celsius (°C).
 * Throws a RangeError if the input is non-finite or <= 0 K.
 */
export function kelvinToCelsius(temperatureK: number): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(
      `Temperature in Kelvin (${temperatureK}) must be a finite positive number (> 0 K).`,
    );
  }
  return temperatureK - ZERO_CELSIUS_IN_KELVIN;
}

export interface KineticRatePoint {
  readonly temperatureK: number;
  readonly rateConstant: number;
  readonly sigmaK?: number;
}

export type KineticPointInput =
  | KineticRatePoint
  | {
      readonly temperatureC: number;
      readonly temperatureK?: number;
      readonly rateConstant: number;
      readonly sigmaK?: number;
    };

export type RegressionVarianceMode = "birge" | "residual" | "propagated";

export interface ArrheniusFitOptions {
  /**
   * Controls how parameter standard errors scale when experimental uncertainties `sigmaK > 0` are used:
   * - `"birge"` (default when weighted): scales inverse-variance covariance by `max(1, reducedChiSquared)`
   *   (PDG / CODATA Birge convention — respects measurement `sigmaK` on low-scatter data and inflates when over-dispersed).
   * - `"residual"` (default when unweighted): pure residual mean-square `RSS_w / df` (classic OLS / R `lm` WLS).
   * - `"propagated"`: pure *a priori* Gaussian error propagation `1 / S_xx` (requires `sigmaK > 0`).
   */
  readonly errorVarianceMode?: RegressionVarianceMode;
}

export interface ArrheniusPredictedPoint {
  readonly temperatureK: number;
  /** 1000 / T in K⁻¹ (canonical Arrhenius plot horizontal coordinate). */
  readonly invTemperature1000PerK: number;
  /** 1 / T in K⁻¹. */
  readonly invTemperaturePerK: number;
  readonly observedRateConstant: number;
  readonly predictedRateConstant: number;
  readonly observedLnK: number;
  readonly predictedLnK: number;
  readonly residualLnK: number;
  readonly weight: number;
}

export interface ArrheniusFitResult {
  /** Activation energy Ea in kJ·mol⁻¹. */
  readonly activationEnergyKJPerMol: number;
  /** Activation energy Ea in J·mol⁻¹. */
  readonly activationEnergyJPerMol: number;
  /** Standard error of Ea in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly activationEnergyStdErrKJPerMol: number | undefined;
  /** Pure a priori measurement-propagated standard error of Ea in kJ·mol⁻¹ when weighted (`sigmaK > 0`). */
  readonly propagatedActivationEnergyStdErrKJPerMol: number | undefined;
  /** Two-tailed 95% Student-t confidence interval `[eaCi95Low, eaCi95High]` in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly eaCi95: [number, number] | undefined;
  /** Alias for `eaCi95` (`[eaCi95Low, eaCi95High]` in kJ·mol⁻¹). */
  readonly activationEnergyCi95KJPerMol: [number, number] | undefined;
  /** Lower bound of 95% Student-t CI for Ea in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly eaCi95Low: number | undefined;
  /** Upper bound of 95% Student-t CI for Ea in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly eaCi95High: number | undefined;
  /** Intercept ln(A). */
  readonly lnA: number;
  /** Standard error of ln(A) (`undefined` when df = 0). */
  readonly lnAStdErr: number | undefined;
  /** Two-tailed 95% Student-t CI for ln(A) (`undefined` when df = 0). */
  readonly lnACi95: [number, number] | undefined;
  /** Pre-exponential frequency factor A = exp(lnA) in the same units as `rateConstant`. */
  readonly preExponentialA: number;
  /** Coefficient of determination R² in [0, 1] on the linearized (weighted) Arrhenius model. */
  readonly rSquared: number;
  /** Root-mean-square error in ln(k) space. */
  readonly rmseLnK: number;
  /** Reduced chi-squared RSS_w / df when weighted and df >= 1. */
  readonly reducedChiSquared: number | undefined;
  /** Regression degrees of freedom (N - 2). */
  readonly degreesOfFreedom: number;
  /** Exact two-tailed Student-t critical value t_{0.975, df} (`undefined` when df = 0). */
  readonly tCritical95: number | undefined;
  /** Whether inverse-variance weights w_i = (k_i / sigma_{k,i})² were applied. */
  readonly isWeighted: boolean;
  /** Point-by-point Arrhenius plot coordinates (`1000/T` vs `ln k`) and fitted predictions. */
  readonly predictedPoints: readonly ArrheniusPredictedPoint[];
}

export interface EyringFitOptions {
  /** Reference temperature T_ref in Kelvin for ΔG‡ = ΔH‡ - T_ref * ΔS‡ (default: 298.15 K). */
  readonly refTemperatureK?: number;
  /** Eyring transmission coefficient κ > 0 (default: 1). */
  readonly transmissionCoefficientKappa?: number;
  /** Shorthand alias for `transmissionCoefficientKappa` (default: 1). */
  readonly kappa?: number;
  /** Parameter standard-error scaling mode when weighted (`"birge"` default when weighted, `"residual"` when unweighted). */
  readonly errorVarianceMode?: RegressionVarianceMode;
}

export interface EyringPredictedPoint {
  readonly temperatureK: number;
  /** 1000 / T in K⁻¹ (canonical Eyring plot horizontal coordinate). */
  readonly invTemperature1000PerK: number;
  /** 1 / T in K⁻¹. */
  readonly invTemperaturePerK: number;
  readonly observedRateConstant: number;
  readonly predictedRateConstant: number;
  readonly observedLnKOverT: number;
  readonly predictedLnKOverT: number;
  readonly residualLnKOverT: number;
  readonly weight: number;
}

export interface EyringFitResult {
  /** Enthalpy of activation ΔH‡ in kJ·mol⁻¹. */
  readonly deltaHDaggerKJPerMol: number;
  /** Alias for `deltaHDaggerKJPerMol` (ΔH‡ in kJ·mol⁻¹) preserved for exact contract compatibility. */
  readonly deltaHaggerKJPerMol: number;
  /** Standard error of ΔH‡ in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly deltaHDaggerStdErrKJPerMol: number | undefined;
  /** Alias for `deltaHDaggerStdErrKJPerMol`. */
  readonly deltaHaggerStdErrKJPerMol: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for ΔH‡ in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly deltaHDaggerCi95KJPerMol: [number, number] | undefined;
  /** Alias for `deltaHDaggerCi95KJPerMol`. */
  readonly deltaHaggerCi95KJPerMol: [number, number] | undefined;
  /** Entropy of activation ΔS‡ in J·mol⁻¹·K⁻¹. */
  readonly deltaSDaggerJPerMolK: number;
  /** Standard error of ΔS‡ in J·mol⁻¹·K⁻¹ (`undefined` when df = 0). */
  readonly deltaSDaggerStdErrJPerMolK: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for ΔS‡ in J·mol⁻¹·K⁻¹ (`undefined` when df = 0). */
  readonly deltaSDaggerCi95JPerMolK: [number, number] | undefined;
  /** Reference temperature T_ref in Kelvin used to evaluate ΔG‡ (default: 298.15 K). */
  readonly refTemperatureK: number;
  /** Gibbs free energy of activation ΔG‡(T_ref) = ΔH‡ - T_ref * ΔS‡ in kJ·mol⁻¹. */
  readonly deltaGDaggerKJPerMolAtRefT: number;
  /**
   * Covariance-exact standard error of ΔG‡(T_ref) in kJ·mol⁻¹ (`undefined` when df = 0).
   * Accounts for the slope-intercept covariance Cov(ΔH‡, ΔS‡) along the fitted Eyring line.
   */
  readonly deltaGDaggerStdErrKJPerMolAtRefT: number | undefined;
  /** Two-tailed 95% Student-t CI `[low, high]` for ΔG‡(T_ref) in kJ·mol⁻¹ (`undefined` when df = 0). */
  readonly deltaGDaggerCi95KJPerMolAtRefT: [number, number] | undefined;
  /** Eyring transmission coefficient κ used in ln(κ * k_B / h). */
  readonly transmissionCoefficientKappa: number;
  /** Coefficient of determination R² in [0, 1] on the linearized Eyring model. */
  readonly rSquared: number;
  /** Root-mean-square error in ln(k / T) space. */
  readonly rmseLnKOverT: number;
  /** Reduced chi-squared RSS_w / df when weighted and df >= 1. */
  readonly reducedChiSquared: number | undefined;
  /** Regression degrees of freedom (N - 2). */
  readonly degreesOfFreedom: number;
  /** Exact two-tailed Student-t critical value t_{0.975, df} (`undefined` when df = 0). */
  readonly tCritical95: number | undefined;
  /** Whether inverse-variance weights w_i = (k_i / sigma_{k,i})² were applied. */
  readonly isWeighted: boolean;
  /** Point-by-point Eyring plot coordinates (`1000/T` vs `ln(k/T)`) and fitted predictions. */
  readonly predictedPoints: readonly EyringPredictedPoint[];
}

export type KieMechanisticRegime =
  | "inverse_or_equilibrium"
  | "secondary_kie"
  | "primary_classical_kie"
  | "quantum_tunneling_suspected";

export interface KineticIsotopeEffectInput {
  /** Rate constant k_H for the protiated substrate (> 0). */
  readonly kH: number;
  /** Rate constant k_D for the deuterated substrate (> 0). */
  readonly kD: number;
  /** Experimental standard uncertainty σ(k_H) (>= 0, optional). */
  readonly sigmaKH?: number;
  /** Experimental standard uncertainty σ(k_D) (>= 0, optional). */
  readonly sigmaKD?: number;
  /** Reaction temperature in Kelvin (default: 298.15 K unless `temperatureC` is given). */
  readonly temperatureK?: number;
  /** Convenience reaction temperature in Celsius when `temperatureK` is omitted. */
  readonly temperatureC?: number;
}

export interface KineticIsotopeEffectResult {
  readonly kH: number;
  readonly kD: number;
  readonly temperatureK: number;
  /** Kinetic isotope effect ratio k_H / k_D. */
  readonly kie: number;
  /** First-order Gaussian propagated uncertainty σ(k_H / k_D) (`undefined` if neither sigmaKH nor sigmaKD is provided). */
  readonly kieSigma: number | undefined;
  /** Differential activation free energy ΔΔG‡ = ΔG‡_D - ΔG‡_H = R * T * ln(k_H / k_D) in kJ·mol⁻¹. */
  readonly deltaDeltaGDaggerKJPerMol: number;
  /** Propagated uncertainty of ΔΔG‡ in kJ·mol⁻¹ (`undefined` if neither sigmaKH nor sigmaKD is provided). */
  readonly deltaDeltaGDaggerSigmaKJPerMol: number | undefined;
  /** Temperature-adjusted semiclassical C-H/C-D stretching ZPE upper limit (7.5 at ~298.15 K). */
  readonly semiclassicalPrimaryUpperLimit: number;
  /** Mechanistic regime classification. */
  readonly regime: KieMechanisticRegime;
  /** Alias for `regime`. */
  readonly classification: KieMechanisticRegime;
  /** Grounded physical-organic interpretation of the measured KIE regime. */
  readonly mechanisticSummary: string;
}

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

/**
 * Cumulative distribution function P(T <= t) for Student's t-distribution with `df` > 0 degrees of freedom (t >= 0).
 */
function studentTCdfPositive(t: number, df: number): number {
  const x = df / (df + t * t);
  return 1 - 0.5 * regularizedIncompleteBeta(0.5 * df, 0.5, x);
}

/**
 * 4-term Cornish-Fisher asymptotic expansion for t_{0.975, df} (accurate to >14 digits for df >= 1000).
 */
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
 * Returns `undefined` when `df <= 0` (e.g., a 2-point linear fit with 0 degrees of freedom).
 */
export function studentTCritical95TwoTailed(df: number): number | undefined {
  if (!Number.isFinite(df) || df < 1) {
    return undefined;
  }
  if (df === 1) {
    // Exact Cauchy quantile: tan(0.475 * π)
    return Math.tan(0.475 * Math.PI);
  }
  if (df === 2) {
    // Exact closed-form df=2 quantile: sqrt(2 * 0.95^2 / (1 - 0.95^2)) = sqrt(722 / 39)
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

interface NormalizedKineticPoint {
  readonly temperatureK: number;
  readonly invT: number;
  readonly invT1000: number;
  readonly rateConstant: number;
  readonly sigmaK: number | undefined;
}

function normalizeKineticPoints(points: ReadonlyArray<KineticPointInput>): NormalizedKineticPoint[] {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(
      `At least 2 kinetic data points are required for regression (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  const normalized: NormalizedKineticPoint[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${i} must be an object.`);
    }

    let temperatureK: number;
    if (typeof pt.temperatureK === "number") {
      if (!Number.isFinite(pt.temperatureK) || !(pt.temperatureK > 0)) {
        throw new RangeError(
          `Point at index ${i} has invalid temperatureK (${pt.temperatureK}); must be finite and > 0 K.`,
        );
      }
      temperatureK = pt.temperatureK;
    } else if ("temperatureC" in pt && typeof pt.temperatureC === "number") {
      temperatureK = celsiusToKelvin(pt.temperatureC);
    } else {
      throw new RangeError(
        `Point at index ${i} must provide a finite temperatureK (> 0 K) or temperatureC (> -273.15 °C).`,
      );
    }

    if (!Number.isFinite(pt.rateConstant) || !(pt.rateConstant > 0)) {
      throw new RangeError(
        `Point at index ${i} has invalid rateConstant (${pt.rateConstant}); must be finite and > 0.`,
      );
    }

    if (pt.sigmaK !== undefined) {
      if (!Number.isFinite(pt.sigmaK) || pt.sigmaK < 0) {
        throw new RangeError(
          `Point at index ${i} has invalid sigmaK (${pt.sigmaK}); uncertainty must be finite and >= 0.`,
        );
      }
    }

    normalized.push({
      temperatureK,
      invT: 1 / temperatureK,
      invT1000: 1000 / temperatureK,
      rateConstant: pt.rateConstant,
      sigmaK: pt.sigmaK,
    });
  }

  return normalized;
}

interface LinearRegressionSummary {
  readonly intercept: number;
  readonly slope: number;
  readonly interceptStdErr: number | undefined;
  readonly slopeStdErr: number | undefined;
  readonly propagatedSlopeStdErr: number | undefined;
  readonly effectiveVarianceScale: number | undefined;
  readonly reducedChiSquared: number | undefined;
  readonly rSquared: number;
  readonly rmseY: number;
  readonly degreesOfFreedom: number;
  readonly tCritical95: number | undefined;
  readonly isWeighted: boolean;
  readonly weightSum: number;
  readonly meanX: number;
  readonly sxx: number;
  readonly weights: readonly number[];
  readonly predictedY: readonly number[];
  readonly residualsY: readonly number[];
}

/**
 * Centered Weighted / Ordinary Least-Squares solver for y_i = intercept + slope * x_i.
 */
function runWeightedLinearRegression(
  xs: readonly number[],
  ys: readonly number[],
  rawWeights: readonly number[] | undefined,
  requestedVarianceMode?: RegressionVarianceMode,
): LinearRegressionSummary {
  const n = xs.length;
  const isWeighted = rawWeights !== undefined;
  const weights = rawWeights ?? xs.map(() => 1);

  let weightSum = 0;
  let weightedXSum = 0;
  let weightedYSum = 0;
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    weightSum += w;
    weightedXSum += w * xs[i]!;
    weightedYSum += w * ys[i]!;
  }

  if (!(weightSum > 0) || !Number.isFinite(weightSum)) {
    throw new RangeError("Total regression weight must be finite and positive.");
  }

  const meanX = weightedXSum / weightSum;
  const meanY = weightedYSum / weightSum;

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
    throw new RangeError(
      "At least two distinct temperatures are required to fit kinetic activation parameters.",
    );
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  const predictedY: number[] = new Array<number>(n);
  const residualsY: number[] = new Array<number>(n);
  let rssWeighted = 0;
  for (let i = 0; i < n; i += 1) {
    const yHat = intercept + slope * xs[i]!;
    const residual = ys[i]! - yHat;
    predictedY[i] = yHat;
    residualsY[i] = residual;
    rssWeighted += weights[i]! * residual * residual;
  }

  const rSquared =
    syy <= 0
      ? rssWeighted <= 1e-24
        ? 1
        : 0
      : Math.min(1, Math.max(0, 1 - rssWeighted / syy));

  const rmseY = Math.sqrt(rssWeighted / weightSum);
  const degreesOfFreedom = n - 2;
  const tCritical95 = studentTCritical95TwoTailed(degreesOfFreedom);
  const propagatedSlopeStdErr = isWeighted ? Math.sqrt(1 / sxx) : undefined;

  if (degreesOfFreedom < 1) {
    return {
      intercept,
      slope,
      interceptStdErr: undefined,
      slopeStdErr: undefined,
      propagatedSlopeStdErr,
      effectiveVarianceScale: undefined,
      reducedChiSquared: undefined,
      rSquared,
      rmseY,
      degreesOfFreedom,
      tCritical95: undefined,
      isWeighted,
      weightSum,
      meanX,
      sxx,
      weights,
      predictedY,
      residualsY,
    };
  }

  const residualMeanSquare = rssWeighted / degreesOfFreedom;
  const reducedChiSquared = isWeighted ? residualMeanSquare : undefined;

  const mode: RegressionVarianceMode =
    requestedVarianceMode ?? (isWeighted ? "birge" : "residual");

  if (mode === "propagated" && !isWeighted) {
    throw new RangeError(
      'errorVarianceMode="propagated" requires positive sigmaK uncertainties on all data points.',
    );
  }

  const effectiveVarianceScale =
    mode === "propagated"
      ? 1
      : mode === "birge" && isWeighted
        ? Math.max(1, residualMeanSquare)
        : residualMeanSquare;

  const slopeStdErr = Math.sqrt(effectiveVarianceScale / sxx);
  const interceptStdErr = Math.sqrt(effectiveVarianceScale * (1 / weightSum + (meanX * meanX) / sxx));

  return {
    intercept,
    slope,
    interceptStdErr,
    slopeStdErr,
    propagatedSlopeStdErr,
    effectiveVarianceScale,
    reducedChiSquared,
    rSquared,
    rmseY,
    degreesOfFreedom,
    tCritical95,
    isWeighted,
    weightSum,
    meanX,
    sxx,
    weights,
    predictedY,
    residualsY,
  };
}

/**
 * Fits the linearized Arrhenius equation:
 *   ln(k) = ln(A) - Ea / (R * T)
 * using weighted least squares with weights w_i = (k_i / sigma_{k,i})² when `sigmaK > 0`
 * is provided for every point, or unweighted ordinary least squares otherwise.
 */
export function fitArrheniusEquation(
  points: ReadonlyArray<KineticPointInput>,
  options?: ArrheniusFitOptions,
): ArrheniusFitResult {
  const normalized = normalizeKineticPoints(points);
  const useWeighted = normalized.every((pt) => pt.sigmaK !== undefined && pt.sigmaK > 0);

  const xs = normalized.map((pt) => pt.invT);
  const ys = normalized.map((pt) => Math.log(pt.rateConstant));
  const rawWeights = useWeighted
    ? normalized.map((pt) => {
        const ratio = pt.rateConstant / pt.sigmaK!;
        return ratio * ratio;
      })
    : undefined;

  const reg = runWeightedLinearRegression(xs, ys, rawWeights, options?.errorVarianceMode);

  const activationEnergyJPerMol = -reg.slope * GAS_CONSTANT_R_J_PER_MOL_K;
  const activationEnergyKJPerMol = activationEnergyJPerMol / 1000;

  const activationEnergyStdErrKJPerMol =
    reg.slopeStdErr !== undefined
      ? (reg.slopeStdErr * GAS_CONSTANT_R_J_PER_MOL_K) / 1000
      : undefined;

  const propagatedActivationEnergyStdErrKJPerMol =
    reg.propagatedSlopeStdErr !== undefined
      ? (reg.propagatedSlopeStdErr * GAS_CONSTANT_R_J_PER_MOL_K) / 1000
      : undefined;

  let eaCi95: [number, number] | undefined;
  let eaCi95Low: number | undefined;
  let eaCi95High: number | undefined;
  if (activationEnergyStdErrKJPerMol !== undefined && reg.tCritical95 !== undefined) {
    const halfWidth = reg.tCritical95 * activationEnergyStdErrKJPerMol;
    eaCi95Low = activationEnergyKJPerMol - halfWidth;
    eaCi95High = activationEnergyKJPerMol + halfWidth;
    eaCi95 = [eaCi95Low, eaCi95High];
  }

  const lnA = reg.intercept;
  const lnAStdErr = reg.interceptStdErr;
  const lnACi95: [number, number] | undefined =
    lnAStdErr !== undefined && reg.tCritical95 !== undefined
      ? [lnA - reg.tCritical95 * lnAStdErr, lnA + reg.tCritical95 * lnAStdErr]
      : undefined;

  const preExponentialA = Math.exp(lnA);

  const predictedPoints: ArrheniusPredictedPoint[] = normalized.map((pt, idx) => {
    const predictedLnK = reg.predictedY[idx]!;
    return {
      temperatureK: pt.temperatureK,
      invTemperature1000PerK: pt.invT1000,
      invTemperaturePerK: pt.invT,
      observedRateConstant: pt.rateConstant,
      predictedRateConstant: Math.exp(predictedLnK),
      observedLnK: ys[idx]!,
      predictedLnK,
      residualLnK: reg.residualsY[idx]!,
      weight: reg.weights[idx]!,
    };
  });

  return {
    activationEnergyKJPerMol,
    activationEnergyJPerMol,
    activationEnergyStdErrKJPerMol,
    propagatedActivationEnergyStdErrKJPerMol,
    eaCi95,
    activationEnergyCi95KJPerMol: eaCi95,
    eaCi95Low,
    eaCi95High,
    lnA,
    lnAStdErr,
    lnACi95,
    preExponentialA,
    rSquared: reg.rSquared,
    rmseLnK: reg.rmseY,
    reducedChiSquared: reg.reducedChiSquared,
    degreesOfFreedom: reg.degreesOfFreedom,
    tCritical95: reg.tCritical95,
    isWeighted: reg.isWeighted,
    predictedPoints,
  };
}

/**
 * Evaluates the forward Arrhenius rate constant k(T) = exp(lnA - Ea / (R * T)) at `temperatureK`.
 */
export function predictArrheniusRateConstant(
  params: { readonly lnA: number; readonly activationEnergyKJPerMol: number },
  temperatureK: number,
): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(`temperatureK (${temperatureK}) must be finite and > 0 K.`);
  }
  const eaJPerMol = params.activationEnergyKJPerMol * 1000;
  return Math.exp(params.lnA - eaJPerMol / (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK));
}

/**
 * Fits the linearized Eyring-Polanyi transition-state theory equation:
 *   ln(k / T) = ln(κ * k_B / h) + ΔS‡ / R - ΔH‡ / (R * T)
 * using weighted least squares (w_i = (k_i / sigma_{k,i})²) when `sigmaK > 0`,
 * or unweighted ordinary least squares otherwise.
 */
export function fitEyringEquation(
  points: ReadonlyArray<KineticPointInput>,
  options?: EyringFitOptions,
): EyringFitResult {
  const kappa = options?.transmissionCoefficientKappa ?? options?.kappa ?? 1;
  if (!Number.isFinite(kappa) || !(kappa > 0)) {
    throw new RangeError(
      `Transmission coefficient kappa (${kappa}) must be a finite positive number (> 0).`,
    );
  }

  const refTemperatureK = options?.refTemperatureK ?? DEFAULT_REF_TEMPERATURE_K;
  if (!Number.isFinite(refTemperatureK) || !(refTemperatureK > 0)) {
    throw new RangeError(
      `Reference temperature refTemperatureK (${refTemperatureK}) must be finite and > 0 K.`,
    );
  }

  const normalized = normalizeKineticPoints(points);
  const useWeighted = normalized.every((pt) => pt.sigmaK !== undefined && pt.sigmaK > 0);

  const xs = normalized.map((pt) => pt.invT);
  const ys = normalized.map((pt) => Math.log(pt.rateConstant / pt.temperatureK));
  const rawWeights = useWeighted
    ? normalized.map((pt) => {
        const ratio = pt.rateConstant / pt.sigmaK!;
        return ratio * ratio;
      })
    : undefined;

  const reg = runWeightedLinearRegression(xs, ys, rawWeights, options?.errorVarianceMode);

  const lnKappaKbOverH = Math.log((kappa * BOLTZMANN_CONSTANT_KB_J_PER_K) / PLANCK_CONSTANT_H_J_S);

  // Slope β = -ΔH‡ / R  =>  ΔH‡ (kJ/mol) = -β * R / 1000
  const deltaHDaggerKJPerMol = (-reg.slope * GAS_CONSTANT_R_J_PER_MOL_K) / 1000;
  const deltaHDaggerStdErrKJPerMol =
    reg.slopeStdErr !== undefined
      ? (reg.slopeStdErr * GAS_CONSTANT_R_J_PER_MOL_K) / 1000
      : undefined;

  const deltaHDaggerCi95KJPerMol: [number, number] | undefined =
    deltaHDaggerStdErrKJPerMol !== undefined && reg.tCritical95 !== undefined
      ? [
          deltaHDaggerKJPerMol - reg.tCritical95 * deltaHDaggerStdErrKJPerMol,
          deltaHDaggerKJPerMol + reg.tCritical95 * deltaHDaggerStdErrKJPerMol,
        ]
      : undefined;

  // Intercept α = ln(κ * k_B / h) + ΔS‡ / R  =>  ΔS‡ (J/(mol·K)) = R * (α - ln(κ * k_B / h))
  const deltaSDaggerJPerMolK = GAS_CONSTANT_R_J_PER_MOL_K * (reg.intercept - lnKappaKbOverH);
  const deltaSDaggerStdErrJPerMolK =
    reg.interceptStdErr !== undefined
      ? reg.interceptStdErr * GAS_CONSTANT_R_J_PER_MOL_K
      : undefined;

  const deltaSDaggerCi95JPerMolK: [number, number] | undefined =
    deltaSDaggerStdErrJPerMolK !== undefined && reg.tCritical95 !== undefined
      ? [
          deltaSDaggerJPerMolK - reg.tCritical95 * deltaSDaggerStdErrJPerMolK,
          deltaSDaggerJPerMolK + reg.tCritical95 * deltaSDaggerStdErrJPerMolK,
        ]
      : undefined;

  // ΔG‡(T_ref) = ΔH‡ - T_ref * ΔS‡ (in kJ/mol)
  const deltaGDaggerKJPerMolAtRefT =
    deltaHDaggerKJPerMol - (refTemperatureK * deltaSDaggerJPerMolK) / 1000;

  // Exact covariance propagation via fitted line value at x_ref = 1 / T_ref:
  // ΔG‡(T_ref) [J/mol] = R * T_ref * (ln(κ * k_B / h) - (α + β / T_ref))
  // Var(α + β * x_ref) = s_eff² * (1 / W + (x_ref - meanX)² / S_xx)
  let deltaGDaggerStdErrKJPerMolAtRefT: number | undefined;
  let deltaGDaggerCi95KJPerMolAtRefT: [number, number] | undefined;
  if (reg.effectiveVarianceScale !== undefined && reg.tCritical95 !== undefined) {
    const xRef = 1 / refTemperatureK;
    const dxRef = xRef - reg.meanX;
    const varLineAtRef =
      reg.effectiveVarianceScale * (1 / reg.weightSum + (dxRef * dxRef) / reg.sxx);
    deltaGDaggerStdErrKJPerMolAtRefT =
      ((GAS_CONSTANT_R_J_PER_MOL_K * refTemperatureK) / 1000) * Math.sqrt(varLineAtRef);
    const halfWidthG = reg.tCritical95 * deltaGDaggerStdErrKJPerMolAtRefT;
    deltaGDaggerCi95KJPerMolAtRefT = [
      deltaGDaggerKJPerMolAtRefT - halfWidthG,
      deltaGDaggerKJPerMolAtRefT + halfWidthG,
    ];
  }

  const predictedPoints: EyringPredictedPoint[] = normalized.map((pt, idx) => {
    const predictedLnKOverT = reg.predictedY[idx]!;
    return {
      temperatureK: pt.temperatureK,
      invTemperature1000PerK: pt.invT1000,
      invTemperaturePerK: pt.invT,
      observedRateConstant: pt.rateConstant,
      predictedRateConstant: pt.temperatureK * Math.exp(predictedLnKOverT),
      observedLnKOverT: ys[idx]!,
      predictedLnKOverT,
      residualLnKOverT: reg.residualsY[idx]!,
      weight: reg.weights[idx]!,
    };
  });

  return {
    deltaHDaggerKJPerMol,
    deltaHaggerKJPerMol: deltaHDaggerKJPerMol,
    deltaHDaggerStdErrKJPerMol,
    deltaHaggerStdErrKJPerMol: deltaHDaggerStdErrKJPerMol,
    deltaHDaggerCi95KJPerMol,
    deltaHaggerCi95KJPerMol: deltaHDaggerCi95KJPerMol,
    deltaSDaggerJPerMolK,
    deltaSDaggerStdErrJPerMolK,
    deltaSDaggerCi95JPerMolK,
    refTemperatureK,
    deltaGDaggerKJPerMolAtRefT,
    deltaGDaggerStdErrKJPerMolAtRefT,
    deltaGDaggerCi95KJPerMolAtRefT,
    transmissionCoefficientKappa: kappa,
    rSquared: reg.rSquared,
    rmseLnKOverT: reg.rmseY,
    reducedChiSquared: reg.reducedChiSquared,
    degreesOfFreedom: reg.degreesOfFreedom,
    tCritical95: reg.tCritical95,
    isWeighted: reg.isWeighted,
    predictedPoints,
  };
}

/**
 * Evaluates the forward Eyring-Polanyi rate constant:
 *   k(T) = (κ * k_B * T / h) * exp(ΔS‡ / R - ΔH‡ / (R * T))
 */
export function predictEyringRateConstant(
  params: {
    readonly deltaHDaggerKJPerMol: number;
    readonly deltaSDaggerJPerMolK: number;
    readonly kappa?: number;
  },
  temperatureK: number,
): number {
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(`temperatureK (${temperatureK}) must be finite and > 0 K.`);
  }
  const kappa = params.kappa ?? 1;
  if (!Number.isFinite(kappa) || !(kappa > 0)) {
    throw new RangeError(`kappa (${kappa}) must be finite and > 0.`);
  }
  const prefactor = (kappa * BOLTZMANN_CONSTANT_KB_J_PER_K * temperatureK) / PLANCK_CONSTANT_H_J_S;
  const exponent =
    params.deltaSDaggerJPerMolK / GAS_CONSTANT_R_J_PER_MOL_K -
    (params.deltaHDaggerKJPerMol * 1000) / (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK);
  return prefactor * Math.exp(exponent);
}

/**
 * Evaluates the H/D Kinetic Isotope Effect (KIE = k_H / k_D), propagated experimental uncertainty,
 * differential activation free energy ΔΔG‡ = R * T * ln(k_H / k_D) in kJ·mol⁻¹, and mechanistic regime.
 */
export function evaluateKineticIsotopeEffect(
  input: KineticIsotopeEffectInput,
): KineticIsotopeEffectResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("KineticIsotopeEffectInput must be an object.");
  }

  const { kH, kD, sigmaKH, sigmaKD } = input;
  if (!Number.isFinite(kH) || !(kH > 0)) {
    throw new RangeError(`kH (${kH}) must be a finite positive rate constant (> 0).`);
  }
  if (!Number.isFinite(kD) || !(kD > 0)) {
    throw new RangeError(`kD (${kD}) must be a finite positive rate constant (> 0).`);
  }

  if (sigmaKH !== undefined && (!Number.isFinite(sigmaKH) || sigmaKH < 0)) {
    throw new RangeError(`sigmaKH (${sigmaKH}) must be finite and >= 0.`);
  }
  if (sigmaKD !== undefined && (!Number.isFinite(sigmaKD) || sigmaKD < 0)) {
    throw new RangeError(`sigmaKD (${sigmaKD}) must be finite and >= 0.`);
  }

  let temperatureK: number;
  if (input.temperatureK !== undefined) {
    if (!Number.isFinite(input.temperatureK) || !(input.temperatureK > 0)) {
      throw new RangeError(
        `temperatureK (${input.temperatureK}) must be finite and > 0 K.`,
      );
    }
    temperatureK = input.temperatureK;
  } else if (input.temperatureC !== undefined) {
    temperatureK = celsiusToKelvin(input.temperatureC);
  } else {
    temperatureK = DEFAULT_REF_TEMPERATURE_K;
  }

  const kie = kH / kD;
  const rtKJPerMol = (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK) / 1000;
  const deltaDeltaGDaggerKJPerMol = rtKJPerMol * Math.log(kie);

  let kieSigma: number | undefined;
  let deltaDeltaGDaggerSigmaKJPerMol: number | undefined;
  if (sigmaKH !== undefined || sigmaKD !== undefined) {
    const relH = sigmaKH !== undefined ? sigmaKH / kH : 0;
    const relD = sigmaKD !== undefined ? sigmaKD / kD : 0;
    const combinedRelSigma = Math.hypot(relH, relD);
    kieSigma = kie * combinedRelSigma;
    deltaDeltaGDaggerSigmaKJPerMol = rtKJPerMol * combinedRelSigma;
  }

  // Within ambient room-temperature window (~298 K: 295.15..301.15 K), preserve exact 7.5 cutoff;
  // outside room temperature, scale semiclassical ZPE ceiling (ΔZPE_max ≈ 5.00 kJ/mol) as 7.5^(298.15 / T).
  const isAmbient298K = Math.abs(temperatureK - DEFAULT_REF_TEMPERATURE_K) <= 3.0;
  const semiclassicalPrimaryUpperLimit = isAmbient298K
    ? SEMICLASSICAL_PRIMARY_KIE_LIMIT_298K
    : Math.pow(SEMICLASSICAL_PRIMARY_KIE_LIMIT_298K, DEFAULT_REF_TEMPERATURE_K / temperatureK);

  const primaryLowerThreshold = isAmbient298K
    ? SECONDARY_TO_PRIMARY_KIE_THRESHOLD_298K
    : Math.pow(SECONDARY_TO_PRIMARY_KIE_THRESHOLD_298K, DEFAULT_REF_TEMPERATURE_K / temperatureK);

  let regime: KieMechanisticRegime;
  let mechanisticSummary: string;

  if (kie < 1.0) {
    regime = "inverse_or_equilibrium";
    mechanisticSummary =
      `Inverse or equilibrium isotope effect (kH/kD = ${kie.toFixed(2)} < 1.00): consistent with sp² → sp³ rehybridization, ` +
      `pre-equilibrium substrate coordination/protonation, or reductive elimination stiffening.`;
  } else if (kie < primaryLowerThreshold) {
    regime = "secondary_kie";
    mechanisticSummary =
      `Secondary or non-turnover-limiting KIE (kH/kD = ${kie.toFixed(2)}): C–H/X–H bond cleavage is likely not the sole ` +
      `rate-determining step, or arises from α/β rehybridization / hyperconjugation.`;
  } else if (kie <= semiclassicalPrimaryUpperLimit) {
    regime = "primary_classical_kie";
    mechanisticSummary =
      `Primary semiclassical KIE (kH/kD = ${kie.toFixed(2)} <= ${semiclassicalPrimaryUpperLimit.toFixed(2)}): ` +
      `direct C–H/X–H bond cleavage participates in the turnover-limiting transition state.`;
  } else {
    regime = "quantum_tunneling_suspected";
    mechanisticSummary =
      `Non-classical KIE exceeding semiclassical ZPE limit (kH/kD = ${kie.toFixed(2)} > ${semiclassicalPrimaryUpperLimit.toFixed(2)} ` +
      `at ${temperatureK.toFixed(1)} K): Bell / Marcus-like hydrogen quantum mechanical tunneling suspected.`;
  }

  return {
    kH,
    kD,
    temperatureK,
    kie,
    kieSigma,
    deltaDeltaGDaggerKJPerMol,
    deltaDeltaGDaggerSigmaKJPerMol,
    semiclassicalPrimaryUpperLimit,
    regime,
    classification: regime,
    mechanisticSummary,
  };
}
