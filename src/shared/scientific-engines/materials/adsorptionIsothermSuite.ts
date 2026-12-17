/**
 * Equilibrium Adsorption Isotherm Nonlinear Model Suite
 *
 * Implements nonlinear least-squares regression (in untransformed q_e space via
 * separable variable-projection global warm-starts + damped Levenberg-Marquardt
 * log-parameter refinement) and multi-criterion statistical model selection for:
 *
 * 1. Langmuir Monolayer Isotherm:
 *      q_e = (q_max * K_L * C_e) / (1 + K_L * C_e),   R_L = 1 / (1 + K_L * C_0)
 * 2. Freundlich Heterogeneous Multilayer Isotherm:
 *      q_e = K_F * C_e^(1/n)
 * 3. Sips (Langmuir-Freundlich) 3-Parameter Hybrid Isotherm:
 *      q_e = q_max * (K_S * C_e)^n_S / (1 + (K_S * C_e)^n_S)
 * 4. Temkin Linearly Decreasing Heat-of-Adsorption Isotherm:
 *      q_e = B_T * ln(A_T * C_e) = (R * T / b_T) * ln(A_T * C_e)
 * 5. Dubinin-Radushkevich (D-R) Micropore Polanyi-Potential Isotherm:
 *      q_e = q_max * exp(-beta * epsilon^2),   epsilon = R * T * ln(1 + C_ref / C_e),
 *      E = 1 / sqrt(2 * beta)  (< 8 kJ/mol physisorption; 8..16 kJ/mol ion-exchange; > 16 kJ/mol chemisorption)
 *
 * Ranks all candidate models simultaneously by R², RMSE, and small-sample
 * corrected Akaike Information Criterion (AICc, Hurvich & Tsai 1989 / Burnham & Anderson 2002).
 *
 * 100% self-contained deterministic TypeScript — zero external dependencies, zero mocks.
 */

/** Universal molar gas constant R in J·mol⁻¹·K⁻¹ (SI 2019 exact definition). */
export const GAS_CONSTANT_R_J_PER_MOL_K = 8.314462618;

/** Ice point offset 0 °C in Kelvin. */
export const ZERO_CELSIUS_IN_KELVIN = 273.15;

/** Standard thermodynamic isotherm reference temperature 298.15 K (25.00 °C). */
export const DEFAULT_ISOTHERM_TEMPERATURE_K = 298.15;

/** Dubinin-Radushkevich mean free energy upper boundary for physisorption (< 8 kJ·mol⁻¹). */
export const DR_PHYSISORPTION_UPPER_KJ_PER_MOL = 8.0;

/** Dubinin-Radushkevich mean free energy upper boundary for ion-exchange (8..16 kJ·mol⁻¹; > 16 chemisorption). */
export const DR_ION_EXCHANGE_UPPER_KJ_PER_MOL = 16.0;

export type IsothermModelId =
  | "langmuir"
  | "freundlich"
  | "sips"
  | "temkin"
  | "dubinin-radushkevich";

export type LangmuirSeparationRegime =
  | "irreversible"
  | "favorable"
  | "linear"
  | "unfavorable";

export type FreundlichFavorabilityRegime =
  | "favorable"
  | "linear"
  | "cooperative";

export type DubininRadushkevichMechanism =
  | "physisorption"
  | "ion_exchange"
  | "chemisorption";

export interface AdsorptionIsothermPoint {
  /** Equilibrium fluid concentration C_e (or equilibrium pressure P_e), strictly positive (> 0). */
  readonly ce: number;
  /** Equilibrium adsorbed capacity q_e per unit mass of adsorbent (>= 0). */
  readonly qe: number;
}

export interface AdsorptionIsothermFitOptions {
  /** Absolute isotherm temperature T in Kelvin for Temkin and Dubinin-Radushkevich (default: 298.15 K). */
  readonly temperatureK?: number;
  /** Convenience isotherm temperature in Celsius when `temperatureK` is omitted. */
  readonly temperatureC?: number;
  /**
   * Reference initial adsorbate concentration C_0 (> 0) for Langmuir's separation factor
   * R_L = 1 / (1 + K_L * C_0). Defaults to `max(ce)` across the input points when omitted.
   */
  readonly initialConcentrationC0?: number;
  /**
   * Optional saturation solubility C_s (> 0, same concentration unit as `ce`) used in
   * Dubinin-Radushkevich Polanyi potential epsilon = R * T * ln(1 + C_s / C_e).
   * Defaults to 1 (canonical empirical form epsilon = R * T * ln(1 + 1 / C_e)).
   */
  readonly saturationConcentrationCs?: number;
  /** Maximum damped Levenberg-Marquardt nonlinear refinement iterations (default: 250). */
  readonly maxIterations?: number;
  /** Relative parameter/RSS convergence tolerance (default: 1e-12). */
  readonly tolerance?: number;
}

export interface IsothermPredictedPoint {
  readonly ce: number;
  readonly observedQe: number;
  readonly predictedQe: number;
  readonly residualQe: number;
}

export interface IsothermFitStatistics {
  /** Number of experimental equilibrium data points N. */
  readonly sampleSize: number;
  /** Number of fitted structural isotherm parameters p (2 or 3). */
  readonly parameterCount: number;
  /** Total Gaussian maximum-likelihood parameter count K = p + 1 (includes error variance sigma²). */
  readonly aicParameterCount: number;
  /** Residual degrees of freedom N - p. */
  readonly degreesOfFreedom: number;
  /** Residual sum of squares RSS = sum((q_e - q_hat)²). */
  readonly rss: number;
  /** Total sum of squares TSS = sum((q_e - mean(q_e))²). */
  readonly tss: number;
  /** Coefficient of determination R² = 1 - RSS / TSS in untransformed q_e space. */
  readonly rSquared: number;
  /** Adjusted R² = 1 - (1 - R²) * (N - 1) / (N - p) (`undefined` when N <= p). */
  readonly adjustedRSquared: number | undefined;
  /** Root-mean-square error RMSE = sqrt(RSS / N). */
  readonly rmse: number;
  /** Residual standard error RSE = sqrt(RSS / (N - p)) (`undefined` when N <= p). */
  readonly residualStandardError: number | undefined;
  /** Akaike Information Criterion AIC = N * ln(RSS_eff / N) + 2 * K (with K = p + 1). */
  readonly aic: number;
  /**
   * Small-sample corrected Akaike Information Criterion:
   *   AICc = AIC + 2 * K * (K + 1) / (N - K - 1)
   * Evaluates to `Number.POSITIVE_INFINITY` when sample size N <= K + 1.
   */
  readonly aicc: number;
  /** Number of Levenberg-Marquardt nonlinear iterations executed. */
  readonly iterations: number;
  /** Whether nonlinear optimization met convergence criteria. */
  readonly converged: boolean;
}

export interface LangmuirFitResult {
  readonly model: "langmuir";
  /** Monolayer saturation adsorption capacity q_max (same units as q_e). */
  readonly qMax: number;
  /** Langmuir adsorption affinity constant K_L (inverse units of C_e). */
  readonly kL: number;
  /** Dimensionless Webber-Chakravorti separation factor R_L = 1 / (1 + K_L * C_0). */
  readonly rL: number;
  /** Reference initial concentration C_0 used to evaluate R_L. */
  readonly referenceC0: number;
  /** Thermodynamic favorability regime classified from R_L. */
  readonly separationRegime: LangmuirSeparationRegime;
  /** Asymptotic nonlinear standard error of q_max (`undefined` when df <= 0). */
  readonly qMaxStdErr: number | undefined;
  /** Asymptotic nonlinear standard error of K_L (`undefined` when df <= 0). */
  readonly kLStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number;
  readonly statistics: IsothermFitStatistics;
  readonly predictedPoints: readonly IsothermPredictedPoint[];
}

export interface FreundlichFitResult {
  readonly model: "freundlich";
  /** Freundlich capacity constant K_F (units: q_e * C_e^(-1/n)). */
  readonly kF: number;
  /** Surface heterogeneity / intensity exponent 1/n (> 0; 0 < 1/n < 1 indicates favorable heterogeneity). */
  readonly invN: number;
  /** Reciprocal Freundlich intensity parameter n = 1 / (1/n). */
  readonly n: number;
  /** Physical favorability regime classified from 1/n. */
  readonly favorabilityRegime: FreundlichFavorabilityRegime;
  /** Asymptotic nonlinear standard error of K_F (`undefined` when df <= 0). */
  readonly kFStdErr: number | undefined;
  /** Asymptotic nonlinear standard error of 1/n (`undefined` when df <= 0). */
  readonly invNStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number;
  readonly statistics: IsothermFitStatistics;
  readonly predictedPoints: readonly IsothermPredictedPoint[];
}

export interface SipsFitResult {
  readonly model: "sips";
  /** Sips monolayer saturation capacity q_max (same units as q_e). */
  readonly qMax: number;
  /** Sips affinity constant K_S (inverse units of C_e) in q_e = q_max * (K_S * C_e)^n_S / (1 + (K_S * C_e)^n_S). */
  readonly kS: number;
  /** Sips heterogeneity index n_S (n_S = 1 reduces exactly to Langmuir). */
  readonly nS: number;
  /** Composite Langmuir-Freundlich constant K_LF = K_S^n_S (units: C_e^(-n_S)). */
  readonly kLF: number;
  /** Half-saturation equilibrium concentration C_50 = 1 / K_S where q_e = q_max / 2. */
  readonly halfSaturationCe: number;
  /** Asymptotic nonlinear standard error of q_max (`undefined` when df <= 0). */
  readonly qMaxStdErr: number | undefined;
  /** Asymptotic nonlinear standard error of K_S (`undefined` when df <= 0). */
  readonly kSStdErr: number | undefined;
  /** Asymptotic nonlinear standard error of n_S (`undefined` when df <= 0). */
  readonly nSStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number;
  readonly statistics: IsothermFitStatistics;
  readonly predictedPoints: readonly IsothermPredictedPoint[];
}

export interface TemkinFitResult {
  readonly model: "temkin";
  /** Temkin equilibrium binding constant A_T corresponding to maximum binding energy (inverse units of C_e). */
  readonly aT: number;
  /** Temkin capacity slope factor B_T = R * T / b_T in q_e = B_T * ln(A_T * C_e) (same units as q_e). */
  readonly bTemkinFactor: number;
  /** Temkin heat-of-adsorption constant b_T = R * T / B_T (J·mol⁻¹ per unit q_e). */
  readonly bTJPerMol: number;
  /** Temkin heat-of-adsorption constant b_T / 1000 (kJ·mol⁻¹ per unit q_e). */
  readonly bTKJPerMol: number;
  /** Absolute temperature T in Kelvin used to relate B_T and b_T. */
  readonly temperatureK: number;
  /** True if any experimental C_e satisfies A_T * C_e <= 1 (low-coverage breakdown of Temkin regime). */
  readonly hasLowCoverageExtrapolationWarning: boolean;
  /** Asymptotic standard error of A_T (`undefined` when df <= 0). */
  readonly aTStdErr: number | undefined;
  /** Asymptotic standard error of B_T (`undefined` when df <= 0). */
  readonly bTemkinFactorStdErr: number | undefined;
  readonly rSquared: number;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number;
  readonly statistics: IsothermFitStatistics;
  readonly predictedPoints: readonly IsothermPredictedPoint[];
}

export interface DubininRadushkevichFitResult {
  readonly model: "dubinin-radushkevich";
  /** Dubinin-Radushkevich theoretical micropore saturation capacity q_max (same units as q_e). */
  readonly qMax: number;
  /** Activity coefficient beta in mol²·kJ⁻² (for epsilon in kJ·mol⁻¹). */
  readonly betaMol2PerKJ2: number;
  /** Activity coefficient beta in mol²·J⁻² (for epsilon in J·mol⁻¹; equals betaMol2PerKJ2 * 1e-6). */
  readonly betaMol2PerJ2: number;
  /**
   * Characteristic mean free energy of adsorption E = 1 / sqrt(2 * beta_kJ) in kJ·mol⁻¹:
   * - E < 8 kJ·mol⁻¹: physisorption (van der Waals / dispersion dominated)
   * - 8 <= E <= 16 kJ·mol⁻¹: ion-exchange / weak chemisorption
   * - E > 16 kJ·mol⁻¹: strong chemisorption
   */
  readonly meanFreeEnergyKJPerMol: number;
  /** Mechanistic classification derived from E (`"physisorption"`, `"ion_exchange"`, or `"chemisorption"`). */
  readonly mechanism: DubininRadushkevichMechanism;
  /** Grounded surface-chemistry interpretation of the fitted D-R mean free energy E. */
  readonly mechanismSummary: string;
  /** Absolute temperature T in Kelvin used in Polanyi potential epsilon = R * T * ln(1 + C_ref / C_e). */
  readonly temperatureK: number;
  /** Reference concentration C_ref (1 by default, or `saturationConcentrationCs` if provided). */
  readonly referenceConcentration: number;
  /** Asymptotic nonlinear standard error of q_max (`undefined` when df <= 0). */
  readonly qMaxStdErr: number | undefined;
  /** Asymptotic nonlinear standard error of beta in mol²·kJ⁻² (`undefined` when df <= 0). */
  readonly betaMol2PerKJ2StdErr: number | undefined;
  readonly rSquared: number;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number;
  readonly statistics: IsothermFitStatistics;
  readonly predictedPoints: readonly IsothermPredictedPoint[];
}

export type AnyIsothermFitResult =
  | LangmuirFitResult
  | FreundlichFitResult
  | SipsFitResult
  | TemkinFitResult
  | DubininRadushkevichFitResult;

export interface IsothermModelRankingEntry {
  readonly model: IsothermModelId;
  readonly parameterCount: number;
  readonly rSquared: number;
  readonly adjustedRSquared: number | undefined;
  readonly rmse: number;
  readonly rss: number;
  readonly aic: number;
  readonly aicc: number;
  /** Difference AICc_i - min(AICc) (`undefined` if no model has finite AICc, `Infinity` if this model's AICc is infinite). */
  readonly deltaAicc: number | undefined;
  /** Normalized Burnham-Anderson Akaike weight exp(-0.5 * deltaAICc) / sum(exp(-0.5 * deltaAICc)). */
  readonly akaikeWeight: number | undefined;
  /** 1-based rank ordered by ascending AICc (1 = best parsimonious fit). */
  readonly rankByAicc: number;
  /** 1-based rank ordered by descending R² (1 = highest explained variance). */
  readonly rankByRSquared: number;
  /** 1-based rank ordered by ascending RMSE (1 = lowest root-mean-square error). */
  readonly rankByRmse: number;
}

export interface AdsorptionIsothermSuiteResult {
  readonly sampleSize: number;
  readonly temperatureK: number;
  readonly referenceC0: number;
  readonly models: {
    readonly langmuir: LangmuirFitResult;
    readonly freundlich: FreundlichFitResult;
    readonly sips: SipsFitResult;
    readonly temkin: TemkinFitResult;
    readonly dubininRadushkevich: DubininRadushkevichFitResult;
  };
  /** Models ordered from best (#1) to worst (#5) by ascending AICc (falls back to AIC when N <= 4). */
  readonly rankings: readonly IsothermModelRankingEntry[];
  /** Models ordered by ascending AICc. */
  readonly rankedByAicc: readonly IsothermModelRankingEntry[];
  /** Models ordered by descending R². */
  readonly rankedByRSquared: readonly IsothermModelRankingEntry[];
  /** Models ordered by ascending RMSE. */
  readonly rankedByRmse: readonly IsothermModelRankingEntry[];
  readonly bestModelByAicc: IsothermModelId;
  readonly bestModelByRSquared: IsothermModelId;
  readonly bestModelByRmse: IsothermModelId;
}

/**
 * Resolves and validates absolute Kelvin temperature from options (`temperatureK` or `temperatureC`).
 */
export function resolveIsothermTemperatureK(options?: {
  readonly temperatureK?: number;
  readonly temperatureC?: number;
}): number {
  if (options?.temperatureK !== undefined) {
    if (!Number.isFinite(options.temperatureK) || !(options.temperatureK > 0)) {
      throw new RangeError(
        `temperatureK (${options.temperatureK}) must be a finite positive number (> 0 K).`,
      );
    }
    return options.temperatureK;
  }
  if (options?.temperatureC !== undefined) {
    if (!Number.isFinite(options.temperatureC)) {
      throw new RangeError("temperatureC must be a finite number.");
    }
    const tempK = options.temperatureC + ZERO_CELSIUS_IN_KELVIN;
    if (!(tempK > 0)) {
      throw new RangeError(
        `temperatureC (${options.temperatureC} °C = ${tempK} K) must be strictly above absolute zero (-273.15 °C).`,
      );
    }
    return tempK;
  }
  return DEFAULT_ISOTHERM_TEMPERATURE_K;
}

/**
 * Computes Webber & Chakravorti's dimensionless Langmuir separation factor R_L = 1 / (1 + K_L * C_0)
 * and its thermodynamic favorability classification.
 */
export function computeLangmuirSeparationFactor(
  kL: number,
  initialConcentrationC0: number,
): { readonly rL: number; readonly regime: LangmuirSeparationRegime } {
  if (!Number.isFinite(kL) || kL < 0) {
    throw new RangeError(`Langmuir constant kL (${kL}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(initialConcentrationC0) || !(initialConcentrationC0 > 0)) {
    throw new RangeError(
      `initialConcentrationC0 (${initialConcentrationC0}) must be finite and > 0.`,
    );
  }
  const rL = 1 / (1 + kL * initialConcentrationC0);
  let regime: LangmuirSeparationRegime;
  if (rL <= 1e-9) {
    regime = "irreversible";
  } else if (Math.abs(rL - 1) <= 1e-9) {
    regime = "linear";
  } else if (rL < 1) {
    regime = "favorable";
  } else {
    regime = "unfavorable";
  }
  return { rL, regime };
}

/**
 * Classifies Dubinin-Radushkevich mean free energy of adsorption E = 1 / sqrt(2 * beta_kJ) (kJ·mol⁻¹).
 */
export function classifyDubininRadushkevichEnergy(meanFreeEnergyKJPerMol: number): {
  readonly mechanism: DubininRadushkevichMechanism;
  readonly summary: string;
} {
  if (!Number.isFinite(meanFreeEnergyKJPerMol) || !(meanFreeEnergyKJPerMol > 0)) {
    throw new RangeError(
      `meanFreeEnergyKJPerMol (${meanFreeEnergyKJPerMol}) must be finite and > 0.`,
    );
  }
  if (meanFreeEnergyKJPerMol < DR_PHYSISORPTION_UPPER_KJ_PER_MOL) {
    return {
      mechanism: "physisorption",
      summary: `E = ${meanFreeEnergyKJPerMol.toFixed(2)} kJ/mol (< 8 kJ/mol): physical adsorption (physisorption) governed by van der Waals / dispersion interactions.`,
    };
  }
  if (meanFreeEnergyKJPerMol <= DR_ION_EXCHANGE_UPPER_KJ_PER_MOL) {
    return {
      mechanism: "ion_exchange",
      summary: `E = ${meanFreeEnergyKJPerMol.toFixed(2)} kJ/mol (8–16 kJ/mol): ion-exchange / weak electrostatic chemisorption regime.`,
    };
  }
  return {
    mechanism: "chemisorption",
    summary: `E = ${meanFreeEnergyKJPerMol.toFixed(2)} kJ/mol (> 16 kJ/mol): strong chemical adsorption (chemisorption) involving covalent/coordinate surface bonding.`,
  };
}

/** Forward Langmuir isotherm evaluator: q_e = (q_max * K_L * C_e) / (1 + K_L * C_e). */
export function predictLangmuirIsotherm(
  params: { readonly qMax: number; readonly kL: number },
  ce: number,
): number {
  if (!Number.isFinite(ce) || ce < 0) {
    throw new RangeError(`Equilibrium concentration ce (${ce}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(params.qMax) || !(params.qMax > 0)) {
    throw new RangeError(`qMax (${params.qMax}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.kL) || !(params.kL > 0)) {
    throw new RangeError(`kL (${params.kL}) must be finite and > 0.`);
  }
  const klCe = params.kL * ce;
  return (params.qMax * klCe) / (1 + klCe);
}

/** Forward Freundlich isotherm evaluator: q_e = K_F * C_e^(1/n). */
export function predictFreundlichIsotherm(
  params: { readonly kF: number; readonly invN: number },
  ce: number,
): number {
  if (!Number.isFinite(ce) || ce < 0) {
    throw new RangeError(`Equilibrium concentration ce (${ce}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(params.kF) || !(params.kF > 0)) {
    throw new RangeError(`kF (${params.kF}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.invN) || !(params.invN > 0)) {
    throw new RangeError(`invN (${params.invN}) must be finite and > 0.`);
  }
  if (ce === 0) {
    return 0;
  }
  return params.kF * Math.pow(ce, params.invN);
}

/** Overflow-safe logistic sigmoid 1 / (1 + exp(-z)). */
function stableSigmoid(z: number): number {
  if (z >= 0) {
    return 1 / (1 + Math.exp(-z));
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

/** Forward Sips (Langmuir-Freundlich) isotherm evaluator: q_e = q_max * (K_S * C_e)^n_S / (1 + (K_S * C_e)^n_S). */
export function predictSipsIsotherm(
  params: { readonly qMax: number; readonly kS: number; readonly nS: number },
  ce: number,
): number {
  if (!Number.isFinite(ce) || ce < 0) {
    throw new RangeError(`Equilibrium concentration ce (${ce}) must be finite and >= 0.`);
  }
  if (!Number.isFinite(params.qMax) || !(params.qMax > 0)) {
    throw new RangeError(`qMax (${params.qMax}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.kS) || !(params.kS > 0)) {
    throw new RangeError(`kS (${params.kS}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.nS) || !(params.nS > 0)) {
    throw new RangeError(`nS (${params.nS}) must be finite and > 0.`);
  }
  if (ce === 0) {
    return 0;
  }
  const z = params.nS * Math.log(params.kS * ce);
  return params.qMax * stableSigmoid(z);
}

/** Forward Temkin isotherm evaluator: q_e = B_T * ln(A_T * C_e). */
export function predictTemkinIsotherm(
  params: { readonly aT: number; readonly bTemkinFactor: number },
  ce: number,
): number {
  if (!Number.isFinite(ce) || !(ce > 0)) {
    throw new RangeError(`Equilibrium concentration ce (${ce}) must be finite and > 0 for Temkin isotherm.`);
  }
  if (!Number.isFinite(params.aT) || !(params.aT > 0)) {
    throw new RangeError(`aT (${params.aT}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.bTemkinFactor) || !(params.bTemkinFactor > 0)) {
    throw new RangeError(`bTemkinFactor (${params.bTemkinFactor}) must be finite and > 0.`);
  }
  return params.bTemkinFactor * Math.log(params.aT * ce);
}

/**
 * Forward Dubinin-Radushkevich isotherm evaluator:
 *   epsilon_kJ = (R * T / 1000) * ln(1 + C_ref / C_e)
 *   q_e = q_max * exp(-beta_kJ * epsilon_kJ^2)
 */
export function predictDubininRadushkevichIsotherm(
  params: {
    readonly qMax: number;
    readonly betaMol2PerKJ2: number;
    readonly temperatureK?: number;
    readonly referenceConcentration?: number;
  },
  ce: number,
): number {
  if (!Number.isFinite(ce) || !(ce > 0)) {
    throw new RangeError(
      `Equilibrium concentration ce (${ce}) must be finite and > 0 for Dubinin-Radushkevich isotherm.`,
    );
  }
  if (!Number.isFinite(params.qMax) || !(params.qMax > 0)) {
    throw new RangeError(`qMax (${params.qMax}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.betaMol2PerKJ2) || !(params.betaMol2PerKJ2 > 0)) {
    throw new RangeError(`betaMol2PerKJ2 (${params.betaMol2PerKJ2}) must be finite and > 0.`);
  }
  const temperatureK = params.temperatureK ?? DEFAULT_ISOTHERM_TEMPERATURE_K;
  if (!Number.isFinite(temperatureK) || !(temperatureK > 0)) {
    throw new RangeError(`temperatureK (${temperatureK}) must be finite and > 0 K.`);
  }
  const cRef = params.referenceConcentration ?? 1;
  if (!Number.isFinite(cRef) || !(cRef > 0)) {
    throw new RangeError(`referenceConcentration (${cRef}) must be finite and > 0.`);
  }
  const epsilonKJ = ((GAS_CONSTANT_R_J_PER_MOL_K * temperatureK) / 1000) * Math.log(1 + cRef / ce);
  return params.qMax * Math.exp(-params.betaMol2PerKJ2 * epsilonKJ * epsilonKJ);
}

interface ValidatedIsothermDataset {
  readonly points: readonly AdsorptionIsothermPoint[];
  readonly n: number;
  readonly minCe: number;
  readonly maxCe: number;
  readonly maxQe: number;
  readonly meanQe: number;
  readonly tss: number;
}

function validateIsothermPoints(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  minRequiredPoints: number,
  minDistinctCe: number,
): ValidatedIsothermDataset {
  if (!Array.isArray(points) || points.length < minRequiredPoints) {
    throw new RangeError(
      `At least ${minRequiredPoints} equilibrium (ce, qe) points are required (received ${Array.isArray(points) ? points.length : 0}).`,
    );
  }

  let minCe = Number.POSITIVE_INFINITY;
  let maxCe = Number.NEGATIVE_INFINITY;
  let maxQe = Number.NEGATIVE_INFINITY;
  let sumQe = 0;
  const normalized: AdsorptionIsothermPoint[] = [];
  const distinctCe = new Set<number>();

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Isotherm point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.ce) || !(pt.ce > 0)) {
      throw new RangeError(
        `Isotherm point at index ${i} has invalid ce (${pt.ce}); equilibrium concentration must be finite and > 0.`,
      );
    }
    if (!Number.isFinite(pt.qe) || pt.qe < 0) {
      throw new RangeError(
        `Isotherm point at index ${i} has invalid qe (${pt.qe}); adsorbed uptake must be finite and >= 0.`,
      );
    }
    if (pt.ce < minCe) minCe = pt.ce;
    if (pt.ce > maxCe) maxCe = pt.ce;
    if (pt.qe > maxQe) maxQe = pt.qe;
    sumQe += pt.qe;
    distinctCe.add(pt.ce);
    normalized.push({ ce: pt.ce, qe: pt.qe });
  }

  if (distinctCe.size < minDistinctCe) {
    throw new RangeError(
      `At least ${minDistinctCe} distinct equilibrium concentrations ce are required for regression (found ${distinctCe.size}).`,
    );
  }
  if (!(maxQe > 0)) {
    throw new RangeError("At least one equilibrium point must have strictly positive uptake qe > 0.");
  }

  const n = normalized.length;
  const meanQe = sumQe / n;
  let tss = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = normalized[i]!.qe - meanQe;
    tss += diff * diff;
  }

  return {
    points: normalized,
    n,
    minCe,
    maxCe,
    maxQe,
    meanQe,
    tss,
  };
}

/**
 * Solves a small dense p x p linear system A * x = b using Gaussian elimination
 * with partial pivoting. Returns `undefined` if singular/ill-conditioned.
 */
function solveSmallLinearSystem(aIn: readonly (readonly number[])[], bIn: readonly number[]): number[] | undefined {
  const p = bIn.length;
  const a: number[][] = aIn.map((row) => [...row]);
  const b: number[] = [...bIn];

  for (let col = 0; col < p; col += 1) {
    let pivotRow = col;
    let pivotVal = Math.abs(a[col]![col]!);
    for (let row = col + 1; row < p; row += 1) {
      const candidate = Math.abs(a[row]![col]!);
      if (candidate > pivotVal) {
        pivotVal = candidate;
        pivotRow = row;
      }
    }
    if (!(pivotVal > 1e-30) || !Number.isFinite(pivotVal)) {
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

    const diag = a[col]![col]!;
    for (let row = col + 1; row < p; row += 1) {
      const factor = a[row]![col]! / diag;
      a[row]![col] = 0;
      for (let k = col + 1; k < p; k += 1) {
        a[row]![k]! -= factor * a[col]![k]!;
      }
      b[row]! -= factor * b[col]!;
    }
  }

  const x = new Array<number>(p).fill(0);
  for (let row = p - 1; row >= 0; row -= 1) {
    let sum = b[row]!;
    for (let k = row + 1; k < p; k += 1) {
      sum -= a[row]![k]! * x[k]!;
    }
    const val = sum / a[row]![row]!;
    if (!Number.isFinite(val)) {
      return undefined;
    }
    x[row] = val;
  }
  return x;
}

/**
 * Inverts a symmetric positive-definite p x p matrix M = J^T J to extract diagonal
 * variance multipliers (M^-1)_{jj}. Returns `undefined` if singular.
 */
function invertSmallMatrixDiagonal(m: readonly (readonly number[])[]): number[] | undefined {
  const p = m.length;
  const diagInv = new Array<number>(p);
  for (let j = 0; j < p; j += 1) {
    const rhs = new Array<number>(p).fill(0);
    rhs[j] = 1;
    const col = solveSmallLinearSystem(m, rhs);
    if (!col || !(col[j]! >= 0) || !Number.isFinite(col[j]!)) {
      return undefined;
    }
    diagInv[j] = col[j]!;
  }
  return diagInv;
}

interface LogSpaceModelSpec {
  /** Evaluates predicted q_e and Jacobian d(q_hat)/d(phi_j) where phi_j = ln(theta_j). */
  readonly evaluateLogSpace: (
    phi: readonly number[],
  ) => { readonly predictions: number[]; readonly jacobianPhi: number[][]; readonly rss: number };
  /** Evaluates Jacobian d(q_hat)/d(theta_j) in original parameter space for asymptotic SEs. */
  readonly evaluateThetaJacobian: (theta: readonly number[]) => number[][];
  readonly lowerPhi: readonly number[];
  readonly upperPhi: readonly number[];
}

interface LmOptimizationOutput {
  readonly theta: number[];
  readonly stdErrors: (number | undefined)[];
  readonly predictions: number[];
  readonly rss: number;
  readonly iterations: number;
  readonly converged: boolean;
}

function clampPhi(phi: readonly number[], lower: readonly number[], upper: readonly number[]): number[] {
  return phi.map((v, idx) => Math.min(upper[idx]!, Math.max(lower[idx]!, v)));
}

/**
 * Damped Levenberg-Marquardt optimizer in log-parameter space phi_j = ln(theta_j),
 * guaranteeing strict positivity and scale-invariant Jacobian conditioning.
 */
function runLogSpaceLevenbergMarquardt(
  dataset: ValidatedIsothermDataset,
  initialTheta: readonly number[],
  spec: LogSpaceModelSpec,
  options?: AdsorptionIsothermFitOptions,
): LmOptimizationOutput {
  const maxIterations = options?.maxIterations ?? 250;
  const tolerance = options?.tolerance ?? 1e-12;
  if (!Number.isInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError(`maxIterations (${maxIterations}) must be a positive integer.`);
  }
  if (!Number.isFinite(tolerance) || !(tolerance > 0)) {
    throw new RangeError(`tolerance (${tolerance}) must be finite and > 0.`);
  }

  const p = initialTheta.length;
  const n = dataset.n;
  let phi = clampPhi(
    initialTheta.map((t) => Math.log(t)),
    spec.lowerPhi,
    spec.upperPhi,
  );

  let current = spec.evaluateLogSpace(phi);
  let lambda = 1e-3;
  let converged = false;
  let iterations = 0;

  const machineRssFloor = 1e-26 * Math.max(dataset.tss, 1e-12);

  for (let iter = 1; iter <= maxIterations; iter += 1) {
    iterations = iter;
    if (current.rss <= machineRssFloor) {
      converged = true;
      break;
    }

    // Assemble J_phi^T * J_phi and J_phi^T * r where r_i = q_obs,i - q_hat,i
    const jtj: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const jtr = new Array<number>(p).fill(0);

    for (let i = 0; i < n; i += 1) {
      const residual = dataset.points[i]!.qe - current.predictions[i]!;
      const jRow = current.jacobianPhi[i]!;
      for (let a = 0; a < p; a += 1) {
        const ja = jRow[a]!;
        jtr[a]! += ja * residual;
        for (let b = a; b < p; b += 1) {
          jtj[a]![b]! += ja * jRow[b]!;
        }
      }
    }
    for (let a = 0; a < p; a += 1) {
      for (let b = 0; b < a; b += 1) {
        jtj[a]![b] = jtj[b]![a]!;
      }
    }

    const gradInfNorm = Math.max(...jtr.map((g) => Math.abs(g)));
    if (gradInfNorm <= tolerance * Math.max(1, Math.sqrt(current.rss * dataset.tss))) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let subTry = 0; subTry < 18; subTry += 1) {
      const damped: number[][] = jtj.map((row, rIdx) =>
        row.map((val, cIdx) =>
          rIdx === cIdx ? val + lambda * Math.max(1e-6, val) + lambda * 1e-8 : val,
        ),
      );
      const deltaPhi = solveSmallLinearSystem(damped, jtr);
      if (!deltaPhi) {
        lambda *= 10;
        continue;
      }

      const candidatePhi = clampPhi(
        phi.map((v, idx) => v + deltaPhi[idx]!),
        spec.lowerPhi,
        spec.upperPhi,
      );
      const actualStepNorm = Math.hypot(...candidatePhi.map((v, idx) => v - phi[idx]!));
      const candidate = spec.evaluateLogSpace(candidatePhi);

      if (Number.isFinite(candidate.rss) && candidate.rss <= current.rss) {
        const rssRelImprovement =
          current.rss > 0 ? (current.rss - candidate.rss) / current.rss : 0;
        phi = candidatePhi;
        current = candidate;
        lambda = Math.max(1e-11, lambda * 0.3);
        stepAccepted = true;
        if (actualStepNorm <= tolerance || rssRelImprovement <= tolerance * 0.01) {
          converged = true;
        }
        break;
      }
      lambda *= 8;
      if (lambda > 1e14) {
        break;
      }
    }

    if (converged) {
      break;
    }
    if (!stepAccepted) {
      // At local stationary point or active bound
      converged = true;
      break;
    }
  }

  const theta = phi.map((v) => Math.exp(v));
  const df = n - p;
  let stdErrors: (number | undefined)[] = new Array<number | undefined>(p).fill(undefined);

  if (df >= 1) {
    const s2 = current.rss / df;
    const jTheta = spec.evaluateThetaJacobian(theta);
    const jtjTheta: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (let i = 0; i < n; i += 1) {
      const row = jTheta[i]!;
      for (let a = 0; a < p; a += 1) {
        for (let b = a; b < p; b += 1) {
          jtjTheta[a]![b]! += row[a]! * row[b]!;
        }
      }
    }
    for (let a = 0; a < p; a += 1) {
      for (let b = 0; b < a; b += 1) {
        jtjTheta[a]![b] = jtjTheta[b]![a]!;
      }
    }
    const diagInv = invertSmallMatrixDiagonal(jtjTheta);
    if (diagInv) {
      stdErrors = diagInv.map((v) => Math.sqrt(Math.max(0, s2 * v)));
    }
  }

  return {
    theta,
    stdErrors,
    predictions: current.predictions,
    rss: current.rss,
    iterations,
    converged,
  };
}

function buildFitStatistics(
  dataset: ValidatedIsothermDataset,
  parameterCount: number,
  rss: number,
  iterations: number,
  converged: boolean,
): IsothermFitStatistics {
  const n = dataset.n;
  const tss = dataset.tss;
  const degreesOfFreedom = n - parameterCount;
  const aicParameterCount = parameterCount + 1;

  const rSquared =
    tss <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, 1 - rss / tss);

  const adjustedRSquared =
    degreesOfFreedom >= 1 ? 1 - ((1 - rSquared) * (n - 1)) / degreesOfFreedom : undefined;

  const rmse = Math.sqrt(rss / n);
  const residualStandardError =
    degreesOfFreedom >= 1 ? Math.sqrt(rss / degreesOfFreedom) : undefined;

  // Guard against floating-point roundoff noise below ~1e-12 relative RMSE on exact noiseless data
  // so parsimony penalties (2*K and AICc) behave deterministically at machine precision.
  const mseMachineFloor = Math.max(1e-24 * Math.max(tss / n, 1e-12), 1e-30);
  const effectiveMse = Math.max(rss / n, mseMachineFloor);
  const aic = n * Math.log(effectiveMse) + 2 * aicParameterCount;
  const aiccDenom = n - aicParameterCount - 1;
  const aicc =
    aiccDenom > 0
      ? aic + (2 * aicParameterCount * (aicParameterCount + 1)) / aiccDenom
      : Number.POSITIVE_INFINITY;

  return {
    sampleSize: n,
    parameterCount,
    aicParameterCount,
    degreesOfFreedom,
    rss,
    tss,
    rSquared,
    adjustedRSquared,
    rmse,
    residualStandardError,
    aic,
    aicc,
    iterations,
    converged,
  };
}

function buildPredictedPoints(
  points: readonly AdsorptionIsothermPoint[],
  predictions: readonly number[],
): IsothermPredictedPoint[] {
  return points.map((pt, idx) => {
    const predictedQe = predictions[idx]!;
    return {
      ce: pt.ce,
      observedQe: pt.qe,
      predictedQe,
      residualQe: pt.qe - predictedQe,
    };
  });
}

function simpleOls(xs: readonly number[], ys: readonly number[]): {
  readonly intercept: number;
  readonly slope: number;
} | undefined {
  const n = xs.length;
  if (n < 2) return undefined;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i]!;
    sumY += ys[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - meanX;
    sxx += dx * dx;
    sxy += dx * (ys[i]! - meanY);
  }
  if (!(sxx > 1e-30)) return undefined;
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  return { intercept, slope };
}

/**
 * Fits the nonlinear Langmuir monolayer adsorption isotherm:
 *   q_e = (q_max * K_L * C_e) / (1 + K_L * C_e)
 * and evaluates Webber & Chakravorti's separation factor R_L = 1 / (1 + K_L * C_0).
 */
export function fitLangmuirIsotherm(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  options?: AdsorptionIsothermFitOptions,
): LangmuirFitResult {
  const dataset = validateIsothermPoints(points, 2, 2);
  const referenceC0 = options?.initialConcentrationC0 ?? dataset.maxCe;
  if (!Number.isFinite(referenceC0) || !(referenceC0 > 0)) {
    throw new RangeError(
      `initialConcentrationC0 (${referenceC0}) must be finite and > 0.`,
    );
  }

  const qMaxMin = 0.05 * dataset.maxQe;
  const qMaxMax = 200 * dataset.maxQe;
  const kLMin = 1e-6 / dataset.maxCe;
  const kLMax = 1e6 / dataset.minCe;

  // Separable Variable-Projection (VarPro) global search over K_L + Hanes-Woolf linearized seed
  const candidateKLs: number[] = [];
  const gridSteps = 80;
  const logKLMin = Math.log(kLMin);
  const logKLMax = Math.log(kLMax);
  for (let s = 0; s <= gridSteps; s += 1) {
    candidateKLs.push(Math.exp(logKLMin + (s / gridSteps) * (logKLMax - logKLMin)));
  }

  const posPts = dataset.points.filter((p) => p.qe > 0);
  if (posPts.length >= 2) {
    // Hanes-Woolf: Ce / qe = 1 / (qMax * kL) + (1 / qMax) * Ce
    const hw = simpleOls(
      posPts.map((p) => p.ce),
      posPts.map((p) => p.ce / p.qe),
    );
    if (hw && hw.slope > 0 && hw.intercept > 0) {
      const kLSeed = hw.slope / hw.intercept;
      if (kLSeed >= kLMin && kLSeed <= kLMax) {
        candidateKLs.push(kLSeed);
      }
    }
    // Lineweaver-Burk: 1 / qe = 1 / qMax + (1 / (qMax * kL)) * (1 / Ce)
    const lb = simpleOls(
      posPts.map((p) => 1 / p.ce),
      posPts.map((p) => 1 / p.qe),
    );
    if (lb && lb.slope > 0 && lb.intercept > 0) {
      const kLSeed = lb.intercept / lb.slope;
      if (kLSeed >= kLMin && kLSeed <= kLMax) {
        candidateKLs.push(kLSeed);
      }
    }
  }

  let bestSeedQMax = dataset.maxQe * 1.2;
  let bestSeedKL = 1 / dataset.maxCe;
  let bestSeedRss = Number.POSITIVE_INFINITY;

  for (const kL of candidateKLs) {
    let num = 0;
    let den = 0;
    for (let i = 0; i < dataset.n; i += 1) {
      const pt = dataset.points[i]!;
      const f = (kL * pt.ce) / (1 + kL * pt.ce);
      num += pt.qe * f;
      den += f * f;
    }
    if (!(den > 0)) continue;
    const qMax = Math.min(qMaxMax, Math.max(qMaxMin, num / den));
    let rss = 0;
    for (let i = 0; i < dataset.n; i += 1) {
      const pt = dataset.points[i]!;
      const pred = (qMax * kL * pt.ce) / (1 + kL * pt.ce);
      const err = pt.qe - pred;
      rss += err * err;
    }
    if (rss < bestSeedRss) {
      bestSeedRss = rss;
      bestSeedQMax = qMax;
      bestSeedKL = kL;
    }
  }

  const spec: LogSpaceModelSpec = {
    lowerPhi: [Math.log(qMaxMin), Math.log(kLMin)],
    upperPhi: [Math.log(qMaxMax), Math.log(kLMax)],
    evaluateLogSpace(phi) {
      const qMax = Math.exp(phi[0]!);
      const kL = Math.exp(phi[1]!);
      const predictions = new Array<number>(dataset.n);
      const jacobianPhi = new Array<number[]>(dataset.n);
      let rss = 0;
      for (let i = 0; i < dataset.n; i += 1) {
        const pt = dataset.points[i]!;
        const u = kL * pt.ce;
        const f = u / (1 + u);
        const qHat = qMax * f;
        predictions[i] = qHat;
        // d(qHat)/d(ln qMax) = qHat; d(qHat)/d(ln kL) = qMax * u / (1 + u)^2 = qHat / (1 + u)
        jacobianPhi[i] = [qHat, qHat / (1 + u)];
        const diff = pt.qe - qHat;
        rss += diff * diff;
      }
      return { predictions, jacobianPhi, rss };
    },
    evaluateThetaJacobian(theta) {
      const qMax = theta[0]!;
      const kL = theta[1]!;
      return dataset.points.map((pt) => {
        const denom = 1 + kL * pt.ce;
        return [(kL * pt.ce) / denom, (qMax * pt.ce) / (denom * denom)];
      });
    },
  };

  const opt = runLogSpaceLevenbergMarquardt(dataset, [bestSeedQMax, bestSeedKL], spec, options);
  const qMax = opt.theta[0]!;
  const kL = opt.theta[1]!;
  const { rL, regime } = computeLangmuirSeparationFactor(kL, referenceC0);
  const statistics = buildFitStatistics(dataset, 2, opt.rss, opt.iterations, opt.converged);

  return {
    model: "langmuir",
    qMax,
    kL,
    rL,
    referenceC0,
    separationRegime: regime,
    qMaxStdErr: opt.stdErrors[0],
    kLStdErr: opt.stdErrors[1],
    rSquared: statistics.rSquared,
    rmse: statistics.rmse,
    rss: statistics.rss,
    aic: statistics.aic,
    aicc: statistics.aicc,
    statistics,
    predictedPoints: buildPredictedPoints(dataset.points, opt.predictions),
  };
}

/**
 * Fits the nonlinear Freundlich heterogeneous adsorption isotherm:
 *   q_e = K_F * C_e^(1/n)
 */
export function fitFreundlichIsotherm(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  options?: AdsorptionIsothermFitOptions,
): FreundlichFitResult {
  const dataset = validateIsothermPoints(points, 2, 2);

  const invNMin = 0.005;
  const invNMax = 10.0;
  const kFMin = 1e-12 * dataset.maxQe;
  const kFMax = 1e12 * dataset.maxQe;

  const candidateInvNs: number[] = [];
  for (let s = 0; s <= 80; s += 1) {
    candidateInvNs.push(
      Math.exp(Math.log(0.01) + (s / 80) * (Math.log(5.0) - Math.log(0.01))),
    );
  }

  const posPts = dataset.points.filter((p) => p.qe > 0);
  if (posPts.length >= 2) {
    const lin = simpleOls(
      posPts.map((p) => Math.log(p.ce)),
      posPts.map((p) => Math.log(p.qe)),
    );
    if (lin && lin.slope > invNMin && lin.slope < invNMax) {
      candidateInvNs.push(lin.slope);
    }
  }

  let bestSeedKF = dataset.meanQe;
  let bestSeedInvN = 0.5;
  let bestSeedRss = Number.POSITIVE_INFINITY;

  for (const invN of candidateInvNs) {
    let num = 0;
    let den = 0;
    for (let i = 0; i < dataset.n; i += 1) {
      const pt = dataset.points[i]!;
      const f = Math.pow(pt.ce, invN);
      num += pt.qe * f;
      den += f * f;
    }
    if (!(den > 0) || !Number.isFinite(den)) continue;
    const kF = Math.min(kFMax, Math.max(kFMin, num / den));
    let rss = 0;
    for (let i = 0; i < dataset.n; i += 1) {
      const pt = dataset.points[i]!;
      const pred = kF * Math.pow(pt.ce, invN);
      const err = pt.qe - pred;
      rss += err * err;
    }
    if (Number.isFinite(rss) && rss < bestSeedRss) {
      bestSeedRss = rss;
      bestSeedKF = kF;
      bestSeedInvN = invN;
    }
  }

  const spec: LogSpaceModelSpec = {
    lowerPhi: [Math.log(kFMin), Math.log(invNMin)],
    upperPhi: [Math.log(kFMax), Math.log(invNMax)],
    evaluateLogSpace(phi) {
      const kF = Math.exp(phi[0]!);
      const invN = Math.exp(phi[1]!);
      const predictions = new Array<number>(dataset.n);
      const jacobianPhi = new Array<number[]>(dataset.n);
      let rss = 0;
      for (let i = 0; i < dataset.n; i += 1) {
        const pt = dataset.points[i]!;
        const lnCe = Math.log(pt.ce);
        const qHat = kF * Math.exp(invN * lnCe);
        predictions[i] = qHat;
        // d(qHat)/d(ln kF) = qHat; d(qHat)/d(ln invN) = invN * ln(Ce) * qHat
        jacobianPhi[i] = [qHat, invN * lnCe * qHat];
        const diff = pt.qe - qHat;
        rss += diff * diff;
      }
      return { predictions, jacobianPhi, rss };
    },
    evaluateThetaJacobian(theta) {
      const kF = theta[0]!;
      const invN = theta[1]!;
      return dataset.points.map((pt) => {
        const cePow = Math.pow(pt.ce, invN);
        return [cePow, kF * cePow * Math.log(pt.ce)];
      });
    },
  };

  const opt = runLogSpaceLevenbergMarquardt(dataset, [bestSeedKF, bestSeedInvN], spec, options);
  const kF = opt.theta[0]!;
  const invN = opt.theta[1]!;
  const n = 1 / invN;

  let favorabilityRegime: FreundlichFavorabilityRegime;
  if (Math.abs(invN - 1) <= 1e-6) {
    favorabilityRegime = "linear";
  } else if (invN < 1) {
    favorabilityRegime = "favorable";
  } else {
    favorabilityRegime = "cooperative";
  }

  const statistics = buildFitStatistics(dataset, 2, opt.rss, opt.iterations, opt.converged);

  return {
    model: "freundlich",
    kF,
    invN,
    n,
    favorabilityRegime,
    kFStdErr: opt.stdErrors[0],
    invNStdErr: opt.stdErrors[1],
    rSquared: statistics.rSquared,
    rmse: statistics.rmse,
    rss: statistics.rss,
    aic: statistics.aic,
    aicc: statistics.aicc,
    statistics,
    predictedPoints: buildPredictedPoints(dataset.points, opt.predictions),
  };
}

/**
 * Fits the nonlinear 3-parameter Sips (Langmuir-Freundlich) adsorption isotherm:
 *   q_e = q_max * (K_S * C_e)^n_S / (1 + (K_S * C_e)^n_S)
 */
export function fitSipsIsotherm(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  options?: AdsorptionIsothermFitOptions,
): SipsFitResult {
  const dataset = validateIsothermPoints(points, 3, 3);

  const qMaxMin = 0.05 * dataset.maxQe;
  const qMaxMax = 200 * dataset.maxQe;
  const kSMin = 1e-6 / dataset.maxCe;
  const kSMax = 1e6 / dataset.minCe;
  const nSMin = 0.02;
  const nSMax = 10.0;

  // Seed 1: exact converged Langmuir solution (n_S = 1 submanifold, guaranteeing RSS_Sips <= RSS_Langmuir)
  const langmuirFit = fitLangmuirIsotherm(points, options);
  let bestSeedQMax = Math.min(qMaxMax, Math.max(qMaxMin, langmuirFit.qMax));
  let bestSeedKS = Math.min(kSMax, Math.max(kSMin, langmuirFit.kL));
  let bestSeedNS = 1.0;
  let bestSeedRss = langmuirFit.rss;

  // Seed 2: 2D Variable-Projection global scan over (K_S, n_S) solving optimal q_max*(K_S, n_S) analytically
  const logKSMin = Math.log(1e-4 / dataset.maxCe);
  const logKSMax = Math.log(1e4 / dataset.minCe);
  const nSGrid = [0.15, 0.25, 0.4, 0.55, 0.7, 0.85, 1.0, 1.2, 1.5, 2.0, 3.0, 4.5];
  const lnCes = dataset.points.map((p) => Math.log(p.ce));

  for (let ik = 0; ik <= 36; ik += 1) {
    const logKS = logKSMin + (ik / 36) * (logKSMax - logKSMin);
    const kS = Math.exp(logKS);
    for (const nS of nSGrid) {
      let num = 0;
      let den = 0;
      const fs = new Array<number>(dataset.n);
      for (let i = 0; i < dataset.n; i += 1) {
        const f = stableSigmoid(nS * (logKS + lnCes[i]!));
        fs[i] = f;
        num += dataset.points[i]!.qe * f;
        den += f * f;
      }
      if (!(den > 0)) continue;
      const qMax = Math.min(qMaxMax, Math.max(qMaxMin, num / den));
      let rss = 0;
      for (let i = 0; i < dataset.n; i += 1) {
        const err = dataset.points[i]!.qe - qMax * fs[i]!;
        rss += err * err;
      }
      if (rss < bestSeedRss) {
        bestSeedRss = rss;
        bestSeedQMax = qMax;
        bestSeedKS = kS;
        bestSeedNS = nS;
      }
    }
  }

  const spec: LogSpaceModelSpec = {
    lowerPhi: [Math.log(qMaxMin), Math.log(kSMin), Math.log(nSMin)],
    upperPhi: [Math.log(qMaxMax), Math.log(kSMax), Math.log(nSMax)],
    evaluateLogSpace(phi) {
      const qMax = Math.exp(phi[0]!);
      const logKS = phi[1]!;
      const nS = Math.exp(phi[2]!);
      const predictions = new Array<number>(dataset.n);
      const jacobianPhi = new Array<number[]>(dataset.n);
      let rss = 0;
      for (let i = 0; i < dataset.n; i += 1) {
        const pt = dataset.points[i]!;
        const z = nS * (logKS + lnCes[i]!);
        const f = stableSigmoid(z);
        const qHat = qMax * f;
        predictions[i] = qHat;
        const qf1mf = qMax * f * (1 - f);
        jacobianPhi[i] = [qHat, nS * qf1mf, z * qf1mf];
        const diff = pt.qe - qHat;
        rss += diff * diff;
      }
      return { predictions, jacobianPhi, rss };
    },
    evaluateThetaJacobian(theta) {
      const qMax = theta[0]!;
      const kS = theta[1]!;
      const nS = theta[2]!;
      const logKS = Math.log(kS);
      return dataset.points.map((_pt, i) => {
        const lnKSce = logKS + lnCes[i]!;
        const f = stableSigmoid(nS * lnKSce);
        const f1mf = f * (1 - f);
        return [f, (qMax * nS * f1mf) / kS, qMax * lnKSce * f1mf];
      });
    },
  };

  // Run LM from both the best 2D VarPro seed and the exact Langmuir n_S=1 seed, keeping the superior optimum
  const optGrid = runLogSpaceLevenbergMarquardt(
    dataset,
    [bestSeedQMax, bestSeedKS, bestSeedNS],
    spec,
    options,
  );
  const optFromLangmuir = runLogSpaceLevenbergMarquardt(
    dataset,
    [
      Math.min(qMaxMax, Math.max(qMaxMin, langmuirFit.qMax)),
      Math.min(kSMax, Math.max(kSMin, langmuirFit.kL)),
      1.0,
    ],
    spec,
    options,
  );
  const opt = optGrid.rss <= optFromLangmuir.rss ? optGrid : optFromLangmuir;

  const qMax = opt.theta[0]!;
  const kS = opt.theta[1]!;
  const nS = opt.theta[2]!;
  const kLF = Math.pow(kS, nS);
  const halfSaturationCe = 1 / kS;
  const statistics = buildFitStatistics(dataset, 3, opt.rss, opt.iterations, opt.converged);

  return {
    model: "sips",
    qMax,
    kS,
    nS,
    kLF,
    halfSaturationCe,
    qMaxStdErr: opt.stdErrors[0],
    kSStdErr: opt.stdErrors[1],
    nSStdErr: opt.stdErrors[2],
    rSquared: statistics.rSquared,
    rmse: statistics.rmse,
    rss: statistics.rss,
    aic: statistics.aic,
    aicc: statistics.aicc,
    statistics,
    predictedPoints: buildPredictedPoints(dataset.points, opt.predictions),
  };
}

/**
 * Fits the Temkin adsorption isotherm in q_e space:
 *   q_e = B_T * ln(A_T * C_e) = (R * T / b_T) * ln(A_T * C_e)
 */
export function fitTemkinIsotherm(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  options?: AdsorptionIsothermFitOptions,
): TemkinFitResult {
  const dataset = validateIsothermPoints(points, 2, 2);
  const temperatureK = resolveIsothermTemperatureK(options);

  const lnCes = dataset.points.map((p) => Math.log(p.ce));
  const qes = dataset.points.map((p) => p.qe);

  const aTMin = 1e-10 / dataset.maxCe;
  const aTMax = 1e10 / dataset.minCe;
  const bMin = 1e-10 * dataset.maxQe;
  const bMax = 1e4 * dataset.maxQe;

  // Exact closed-form unconstrained minimum in q_e space: q_e = (B_T * ln A_T) + B_T * ln(C_e)
  const ols = simpleOls(lnCes, qes);
  let seedAT = 10 / dataset.minCe;
  let seedB = 0.25 * dataset.maxQe;
  if (ols && ols.slope > 0) {
    seedB = Math.min(bMax, Math.max(bMin, ols.slope));
    const lnAT = Math.min(Math.log(aTMax), Math.max(Math.log(aTMin), ols.intercept / seedB));
    seedAT = Math.exp(lnAT);
  }

  const spec: LogSpaceModelSpec = {
    lowerPhi: [Math.log(aTMin), Math.log(bMin)],
    upperPhi: [Math.log(aTMax), Math.log(bMax)],
    evaluateLogSpace(phi) {
      const lnAT = phi[0]!;
      const bFactor = Math.exp(phi[1]!);
      const predictions = new Array<number>(dataset.n);
      const jacobianPhi = new Array<number[]>(dataset.n);
      let rss = 0;
      for (let i = 0; i < dataset.n; i += 1) {
        const lnATCe = lnAT + lnCes[i]!;
        const qHat = bFactor * lnATCe;
        predictions[i] = qHat;
        // d(qHat)/d(ln A_T) = B_T; d(qHat)/d(ln B_T) = B_T * ln(A_T * C_e) = qHat
        jacobianPhi[i] = [bFactor, qHat];
        const diff = dataset.points[i]!.qe - qHat;
        rss += diff * diff;
      }
      return { predictions, jacobianPhi, rss };
    },
    evaluateThetaJacobian(theta) {
      const aT = theta[0]!;
      const bFactor = theta[1]!;
      const lnAT = Math.log(aT);
      return dataset.points.map((_pt, i) => [bFactor / aT, lnAT + lnCes[i]!]);
    },
  };

  const opt = runLogSpaceLevenbergMarquardt(dataset, [seedAT, seedB], spec, options);
  const aT = opt.theta[0]!;
  const bTemkinFactor = opt.theta[1]!;
  const bTJPerMol = (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK) / bTemkinFactor;
  const bTKJPerMol = bTJPerMol / 1000;
  const hasLowCoverageExtrapolationWarning = dataset.points.some((pt) => aT * pt.ce <= 1);
  const statistics = buildFitStatistics(dataset, 2, opt.rss, opt.iterations, opt.converged);

  return {
    model: "temkin",
    aT,
    bTemkinFactor,
    bTJPerMol,
    bTKJPerMol,
    temperatureK,
    hasLowCoverageExtrapolationWarning,
    aTStdErr: opt.stdErrors[0],
    bTemkinFactorStdErr: opt.stdErrors[1],
    rSquared: statistics.rSquared,
    rmse: statistics.rmse,
    rss: statistics.rss,
    aic: statistics.aic,
    aicc: statistics.aicc,
    statistics,
    predictedPoints: buildPredictedPoints(dataset.points, opt.predictions),
  };
}

/**
 * Fits the nonlinear Dubinin-Radushkevich (D-R) micropore Polanyi-potential isotherm:
 *   epsilon_kJ = (R * T / 1000) * ln(1 + C_ref / C_e)
 *   q_e = q_max * exp(-beta_kJ * epsilon_kJ^2)
 *   E = 1 / sqrt(2 * beta_kJ)   [kJ·mol⁻¹]
 * classifying physisorption (< 8 kJ/mol) vs ion-exchange (8..16 kJ/mol) vs chemisorption (> 16 kJ/mol).
 */
export function fitDubininRadushkevichIsotherm(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  options?: AdsorptionIsothermFitOptions,
): DubininRadushkevichFitResult {
  const dataset = validateIsothermPoints(points, 2, 2);
  const temperatureK = resolveIsothermTemperatureK(options);
  const referenceConcentration = options?.saturationConcentrationCs ?? 1;
  if (!Number.isFinite(referenceConcentration) || !(referenceConcentration > 0)) {
    throw new RangeError(
      `saturationConcentrationCs (${referenceConcentration}) must be finite and > 0.`,
    );
  }

  const rtKJ = (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK) / 1000;
  const epsSqKJ2 = dataset.points.map((pt) => {
    const epsKJ = rtKJ * Math.log(1 + referenceConcentration / pt.ce);
    return epsKJ * epsKJ;
  });

  const maxEpsSq = Math.max(...epsSqKJ2);
  const minEpsSq = Math.max(1e-30, Math.min(...epsSqKJ2));

  const qMaxMin = 0.05 * dataset.maxQe;
  const qMaxMax = 1000 * dataset.maxQe;
  const betaMin = Math.min(1e-8, 1e-6 / maxEpsSq);
  const betaMax = Math.max(1e4, 50 / minEpsSq);

  const candidateBetas: number[] = [];
  const logBetaLow = Math.log(Math.max(betaMin, 1e-7));
  const logBetaHigh = Math.log(Math.min(betaMax, 500));
  for (let s = 0; s <= 90; s += 1) {
    candidateBetas.push(Math.exp(logBetaLow + (s / 90) * (logBetaHigh - logBetaLow)));
  }

  // Linearized D-R warm-start: ln(q_e) = ln(q_max) - beta_kJ * epsilon_kJ^2
  const posIndices: number[] = [];
  for (let i = 0; i < dataset.n; i += 1) {
    if (dataset.points[i]!.qe > 0) posIndices.push(i);
  }
  if (posIndices.length >= 2) {
    const lin = simpleOls(
      posIndices.map((idx) => epsSqKJ2[idx]!),
      posIndices.map((idx) => Math.log(dataset.points[idx]!.qe)),
    );
    if (lin && -lin.slope > betaMin && -lin.slope < betaMax) {
      candidateBetas.push(-lin.slope);
    }
  }

  let bestSeedQMax = dataset.maxQe * 1.1;
  let bestSeedBeta = 0.02;
  let bestSeedRss = Number.POSITIVE_INFINITY;

  for (const beta of candidateBetas) {
    let num = 0;
    let den = 0;
    for (let i = 0; i < dataset.n; i += 1) {
      const f = Math.exp(-beta * epsSqKJ2[i]!);
      num += dataset.points[i]!.qe * f;
      den += f * f;
    }
    if (!(den > 0)) continue;
    const qMax = Math.min(qMaxMax, Math.max(qMaxMin, num / den));
    let rss = 0;
    for (let i = 0; i < dataset.n; i += 1) {
      const err = dataset.points[i]!.qe - qMax * Math.exp(-beta * epsSqKJ2[i]!);
      rss += err * err;
    }
    if (rss < bestSeedRss) {
      bestSeedRss = rss;
      bestSeedQMax = qMax;
      bestSeedBeta = beta;
    }
  }

  const spec: LogSpaceModelSpec = {
    lowerPhi: [Math.log(qMaxMin), Math.log(betaMin)],
    upperPhi: [Math.log(qMaxMax), Math.log(betaMax)],
    evaluateLogSpace(phi) {
      const qMax = Math.exp(phi[0]!);
      const beta = Math.exp(phi[1]!);
      const predictions = new Array<number>(dataset.n);
      const jacobianPhi = new Array<number[]>(dataset.n);
      let rss = 0;
      for (let i = 0; i < dataset.n; i += 1) {
        const qHat = qMax * Math.exp(-beta * epsSqKJ2[i]!);
        predictions[i] = qHat;
        // d(qHat)/d(ln qMax) = qHat; d(qHat)/d(ln beta) = -beta * eps^2 * qHat
        jacobianPhi[i] = [qHat, -beta * epsSqKJ2[i]! * qHat];
        const diff = dataset.points[i]!.qe - qHat;
        rss += diff * diff;
      }
      return { predictions, jacobianPhi, rss };
    },
    evaluateThetaJacobian(theta) {
      const qMax = theta[0]!;
      const beta = theta[1]!;
      return dataset.points.map((_pt, i) => {
        const expFactor = Math.exp(-beta * epsSqKJ2[i]!);
        return [expFactor, -qMax * epsSqKJ2[i]! * expFactor];
      });
    },
  };

  const opt = runLogSpaceLevenbergMarquardt(dataset, [bestSeedQMax, bestSeedBeta], spec, options);
  const qMax = opt.theta[0]!;
  const betaMol2PerKJ2 = opt.theta[1]!;
  const betaMol2PerJ2 = betaMol2PerKJ2 * 1e-6;
  const meanFreeEnergyKJPerMol = 1 / Math.sqrt(2 * betaMol2PerKJ2);
  const { mechanism, summary } = classifyDubininRadushkevichEnergy(meanFreeEnergyKJPerMol);
  const statistics = buildFitStatistics(dataset, 2, opt.rss, opt.iterations, opt.converged);

  return {
    model: "dubinin-radushkevich",
    qMax,
    betaMol2PerKJ2,
    betaMol2PerJ2,
    meanFreeEnergyKJPerMol,
    mechanism,
    mechanismSummary: summary,
    temperatureK,
    referenceConcentration,
    qMaxStdErr: opt.stdErrors[0],
    betaMol2PerKJ2StdErr: opt.stdErrors[1],
    rSquared: statistics.rSquared,
    rmse: statistics.rmse,
    rss: statistics.rss,
    aic: statistics.aic,
    aicc: statistics.aicc,
    statistics,
    predictedPoints: buildPredictedPoints(dataset.points, opt.predictions),
  };
}

/**
 * Fits all 5 equilibrium adsorption isotherm models (Langmuir, Freundlich, Sips, Temkin,
 * and Dubinin-Radushkevich) by nonlinear regression in untransformed q_e space and
 * ranks every model simultaneously by R², RMSE, and small-sample corrected AICc.
 */
export function fitAdsorptionIsothermSuite(
  points: ReadonlyArray<AdsorptionIsothermPoint>,
  options?: AdsorptionIsothermFitOptions,
): AdsorptionIsothermSuiteResult {
  const dataset = validateIsothermPoints(points, 3, 3);
  const temperatureK = resolveIsothermTemperatureK(options);

  const langmuir = fitLangmuirIsotherm(dataset.points, options);
  const freundlich = fitFreundlichIsotherm(dataset.points, options);
  const sips = fitSipsIsotherm(dataset.points, options);
  const temkin = fitTemkinIsotherm(dataset.points, options);
  const dubininRadushkevich = fitDubininRadushkevichIsotherm(dataset.points, options);

  const allFits: readonly AnyIsothermFitResult[] = [
    langmuir,
    freundlich,
    sips,
    temkin,
    dubininRadushkevich,
  ];

  // Order by AICc ascending (tie-breaking on AIC ascending, RMSE ascending, fewer parameters)
  const orderByAicc = [...allFits].sort((a, b) => {
    if (a.aicc !== b.aicc) {
      return a.aicc - b.aicc;
    }
    if (a.aic !== b.aic) {
      return a.aic - b.aic;
    }
    if (a.rmse !== b.rmse) {
      return a.rmse - b.rmse;
    }
    return a.statistics.parameterCount - b.statistics.parameterCount;
  });

  // Order by R² descending (tie-breaking on fewer parameters, lower AIC)
  const orderByRSquared = [...allFits].sort((a, b) => {
    if (Math.abs(b.rSquared - a.rSquared) > 1e-14) {
      return b.rSquared - a.rSquared;
    }
    if (a.statistics.parameterCount !== b.statistics.parameterCount) {
      return a.statistics.parameterCount - b.statistics.parameterCount;
    }
    return a.aic - b.aic;
  });

  // Order by RMSE ascending (tie-breaking on fewer parameters, lower AIC)
  const orderByRmse = [...allFits].sort((a, b) => {
    if (Math.abs(a.rmse - b.rmse) > 1e-14 * Math.max(1, dataset.maxQe)) {
      return a.rmse - b.rmse;
    }
    if (a.statistics.parameterCount !== b.statistics.parameterCount) {
      return a.statistics.parameterCount - b.statistics.parameterCount;
    }
    return a.aic - b.aic;
  });

  const rankAiccMap = new Map<IsothermModelId, number>();
  const rankR2Map = new Map<IsothermModelId, number>();
  const rankRmseMap = new Map<IsothermModelId, number>();
  orderByAicc.forEach((f, idx) => rankAiccMap.set(f.model, idx + 1));
  orderByRSquared.forEach((f, idx) => rankR2Map.set(f.model, idx + 1));
  orderByRmse.forEach((f, idx) => rankRmseMap.set(f.model, idx + 1));

  const finiteAiccs = allFits.map((f) => f.aicc).filter((v) => Number.isFinite(v));
  const minFiniteAicc = finiteAiccs.length > 0 ? Math.min(...finiteAiccs) : undefined;

  let weightDenom = 0;
  if (minFiniteAicc !== undefined) {
    for (const f of allFits) {
      if (Number.isFinite(f.aicc)) {
        weightDenom += Math.exp(-0.5 * (f.aicc - minFiniteAicc));
      }
    }
  }

  const toRankingEntry = (fit: AnyIsothermFitResult): IsothermModelRankingEntry => {
    const deltaAicc =
      minFiniteAicc === undefined
        ? undefined
        : Number.isFinite(fit.aicc)
          ? fit.aicc - minFiniteAicc
          : Number.POSITIVE_INFINITY;
    const akaikeWeight =
      deltaAicc === undefined || !(weightDenom > 0)
        ? undefined
        : Number.isFinite(deltaAicc)
          ? Math.exp(-0.5 * deltaAicc) / weightDenom
          : 0;

    return {
      model: fit.model,
      parameterCount: fit.statistics.parameterCount,
      rSquared: fit.rSquared,
      adjustedRSquared: fit.statistics.adjustedRSquared,
      rmse: fit.rmse,
      rss: fit.rss,
      aic: fit.aic,
      aicc: fit.aicc,
      deltaAicc,
      akaikeWeight,
      rankByAicc: rankAiccMap.get(fit.model)!,
      rankByRSquared: rankR2Map.get(fit.model)!,
      rankByRmse: rankRmseMap.get(fit.model)!,
    };
  };

  const rankedByAicc = orderByAicc.map(toRankingEntry);
  const rankedByRSquared = orderByRSquared.map(toRankingEntry);
  const rankedByRmse = orderByRmse.map(toRankingEntry);

  return {
    sampleSize: dataset.n,
    temperatureK,
    referenceC0: langmuir.referenceC0,
    models: {
      langmuir,
      freundlich,
      sips,
      temkin,
      dubininRadushkevich,
    },
    rankings: rankedByAicc,
    rankedByAicc,
    rankedByRSquared,
    rankedByRmse,
    bestModelByAicc: rankedByAicc[0]!.model,
    bestModelByRSquared: rankedByRSquared[0]!.model,
    bestModelByRmse: rankedByRmse[0]!.model,
  };
}
