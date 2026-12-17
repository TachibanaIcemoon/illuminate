/**
 * Deterministic Polymer Physical-Chemistry, SEC/GPC Molar Mass Distribution,
 * Carothers / Flory-Stockmayer Step-Growth & Mark-Houwink-Sakurada Engine
 *
 * Implements:
 * 1. Discrete & Trapezoidal SEC/GPC Slice Integration (`evaluateGpcMolarMassDistribution`)
 *    - Number-, weight-, z-, (z+1)-, viscosity-average, and peak molar masses
 *      (Mn, Mw, Mz, M_{z+1}, Mv, Mp), dispersities (D = Mw/Mn, Mz/Mw, M_{z+1}/Mz),
 *      number-distribution standard deviation sigma_n, SEC log10(M) polynomial calibration,
 *      and optional Benoit universal calibration slice transformation.
 * 2. Carothers & Flory-Stockmayer Step-Growth Polymerization (`evaluateCarothersStepGrowth`,
 *    `solveCarothersConversionForTargetXn`, `evaluateStepGrowthGelPoint`)
 *    - Stoichiometric & unbalanced linear step-growth Xn = (1 + r) / (1 + r - 2*r*p),
 *      monofunctional chain-stopper stoichiometry r = N_A / (N_B + 2*N_{B'}),
 *      exact Stockmayer Xw = ((1 + r)*(1 + r*p^2) + 4*r*p) / ((1 + r)*(1 - r*p^2)),
 *      and multi-functional Carothers (p_c = 2 / f_avg) vs Flory-Stockmayer statistical
 *      gel-point conversion.
 * 3. Mark-Houwink-Sakurada Intrinsic Viscosity & Benoit Universal Calibration
 *    (`evaluateMarkHouwinkViscosity`, `invertMarkHouwinkMolarMass`,
 *    `convertUniversalCalibrationMolarMass`, `fitMarkHouwinkParameters`)
 *    - [eta] = K * M^a, hydrodynamic volume invariant [eta] * M = K * M^(1 + a),
 *      Einstein-Simha single-chain hydrodynamic sphere volume V_h & radius R_eta,
 *      coil overlap concentration c*, conformation regime classification, and OLS fitting.
 */

/** Avogadro constant N_A in mol⁻¹ (SI 2019 exact definition). */
export const AVOGADRO_CONSTANT_NA_PER_MOL = 6.02214076e23;

/** Exact conversion factor from dL·g⁻¹ to mL·g⁻¹ (1 dL = 100 mL = 100 cm³). */
export const DL_PER_G_TO_ML_PER_G = 100;

/** Supported intrinsic viscosity specific-volume units. */
export type MarkHouwinkUnit = "mL/g" | "dL/g";

/** Polymer chain conformation / solvent-quality regime inferred from Mark-Houwink exponent `a`. */
export type PolymerSolventConformation =
  | "compact_sphere_or_hyperbranched"
  | "theta_solvent_unperturbed_coil"
  | "good_solvent_expanded_coil"
  | "semiflexible_wormlike_chain"
  | "rigid_rod";

export interface MarkHouwinkParameters {
  /** Mark-Houwink prefactor K (> 0) in units consistent with `unit` and M in g·mol⁻¹. */
  readonly K: number;
  /** Mark-Houwink exponent a (>= 0). */
  readonly a: number;
  /** Intrinsic viscosity unit for K and [eta] (default: `"mL/g"`). */
  readonly unit?: MarkHouwinkUnit;
}

export interface MarkHouwinkEvaluationResult {
  /** Polymer molar mass M in g·mol⁻¹. */
  readonly molarMass: number;
  /** Intrinsic viscosity [eta] = K * M^a in `unit`. */
  readonly intrinsicViscosity: number;
  /** Unit of `intrinsicViscosity` and `hydrodynamicVolumeProduct`. */
  readonly unit: MarkHouwinkUnit;
  /** Intrinsic viscosity [eta] normalized to mL·g⁻¹ (cm³·g⁻¹). */
  readonly intrinsicViscosityMlPerG: number;
  /** Intrinsic viscosity [eta] normalized to dL·g⁻¹. */
  readonly intrinsicViscosityDlPerG: number;
  /** Benoit universal SEC calibration hydrodynamic volume invariant [eta] * M in `unit`·g·mol⁻¹. */
  readonly hydrodynamicVolumeProduct: number;
  /** Hydrodynamic volume invariant [eta] * M normalized to mL·mol⁻¹ (cm³·mol⁻¹). */
  readonly hydrodynamicVolumeProductMlPerMol: number;
  /** Base-10 logarithm log10([eta] * M) in `unit`·g·mol⁻¹. */
  readonly log10HydrodynamicVolumeProduct: number;
  /** Einstein equivalent single-chain hydrodynamic sphere volume V_h = (2/5)*([eta]*M)/N_A in nm³. */
  readonly einsteinHydrodynamicVolumeNm3: number;
  /** Equivalent viscometric hydrodynamic sphere radius R_eta = (3 * V_h / (4 * pi))^(1/3) in nm. */
  readonly viscometricHydrodynamicRadiusNm: number;
  /** Approximate dilute-to-semidilute coil overlap concentration c* = 1 / [eta]_{mL/g} in g·mL⁻¹. */
  readonly overlapConcentrationCStarGPerMl: number;
  /** Polymer chain conformation / solvent regime inferred from exponent `a`. */
  readonly conformation: PolymerSolventConformation;
}

export interface UniversalCalibrationInput {
  /** Apparent molar mass M_1 (g·mol⁻¹) obtained from calibration standards of Polymer 1. */
  readonly apparentStandardMolarMass: number;
  /** Mark-Houwink constants (K_1, a_1) of calibration standard Polymer 1 (e.g., Polystyrene). */
  readonly standard: MarkHouwinkParameters;
  /** Mark-Houwink constants (K_2, a_2) of unknown analyte Polymer 2 in the same solvent/T. */
  readonly analyte: MarkHouwinkParameters;
}

export interface UniversalCalibrationResult {
  /** Apparent calibration-standard molar mass M_1 in g·mol⁻¹. */
  readonly apparentStandardMolarMass: number;
  /** True universal-calibrated analyte molar mass M_2 in g·mol⁻¹ satisfying [eta]_1 * M_1 = [eta]_2 * M_2. */
  readonly trueAnalyteMolarMass: number;
  /** Ratio M_2 / M_1 between true analyte molar mass and apparent standard molar mass. */
  readonly molarMassCorrectionRatio: number;
  /** Universal scaling exponent (1 + a_1) / (1 + a_2) in M_2 ∝ M_1^((1 + a_1)/(1 + a_2)). */
  readonly universalExponentRatio: number;
  /** Standard intrinsic viscosity [eta]_1 in `standard.unit ?? "mL/g"`. */
  readonly standardIntrinsicViscosity: number;
  /** Analyte intrinsic viscosity [eta]_2 in `analyte.unit ?? standard.unit ?? "mL/g"`. */
  readonly analyteIntrinsicViscosity: number;
  /** Matched Benoit hydrodynamic volume product [eta] * M in mL·mol⁻¹ (cm³·mol⁻¹). */
  readonly hydrodynamicVolumeProductMlPerMol: number;
  /** Matched viscometric hydrodynamic radius R_eta in nm at the shared SEC retention volume. */
  readonly viscometricHydrodynamicRadiusNm: number;
}

export interface MarkHouwinkDataPoint {
  /** Polymer standard molar mass M in g·mol⁻¹ (> 0). */
  readonly molarMass: number;
  /** Measured intrinsic viscosity [eta] (> 0). */
  readonly intrinsicViscosity: number;
}

export interface MarkHouwinkPredictedPoint {
  readonly molarMass: number;
  readonly log10MolarMass: number;
  readonly observedIntrinsicViscosity: number;
  readonly predictedIntrinsicViscosity: number;
  readonly observedLog10Eta: number;
  readonly predictedLog10Eta: number;
  readonly residualLog10Eta: number;
}

export interface MarkHouwinkFitResult {
  /** Fitted Mark-Houwink prefactor K = 10^(log10K) in `unit`. */
  readonly K: number;
  /** Fitted Mark-Houwink exponent a (slope of log10[eta] vs log10(M)). */
  readonly a: number;
  /** Intercept log10(K). */
  readonly log10K: number;
  /** OLS standard error of exponent `a` (`undefined` when df = 0). */
  readonly aStdErr: number | undefined;
  /** OLS standard error of intercept `log10(K)` (`undefined` when df = 0). */
  readonly log10KStdErr: number | undefined;
  /** Coefficient of determination R² in [0, 1] on log10([eta]) vs log10(M). */
  readonly rSquared: number;
  /** Root-mean-square error in log10([eta]) space. */
  readonly rmseLog10Eta: number;
  /** Regression degrees of freedom (N - 2). */
  readonly degreesOfFreedom: number;
  /** Unit of intrinsic viscosity and K. */
  readonly unit: MarkHouwinkUnit;
  /** Conformation regime inferred from fitted `a`. */
  readonly conformation: PolymerSolventConformation;
  /** Point-by-point log-log coordinates and residuals. */
  readonly predictedPoints: readonly MarkHouwinkPredictedPoint[];
}

export type GpcDistributionBasis = "weight" | "number";
export type GpcIntegrationMethod = "discrete" | "trapezoidal";

export interface GpcSliceInput {
  /**
   * Calibrated slice molar mass M_i in g·mol⁻¹ (> 0).
   * May be omitted only if `elutionVolume` and `options.calibrationCoefficients` are provided.
   */
  readonly molarMass?: number;
  /**
   * Baseline-subtracted SEC concentration detector height h_i (>= 0, for `"weight"` basis)
   * or chain/mole abundance N_i (>= 0, for `"number"` basis).
   */
  readonly signal?: number;
  /** Alias for `signal` when `basis === "weight"` (mass or differential weight fraction w_i >= 0). */
  readonly weightFraction?: number;
  /** Alias for `signal` when `basis === "number"` (mole fraction or number of chains N_i >= 0). */
  readonly numberFraction?: number;
  /**
   * SEC elution volume V_e (mL) or retention time t_R (min).
   * Required when `integrationMethod === "trapezoidal"` or when `calibrationCoefficients` is used.
   */
  readonly elutionVolume?: number;
}

export interface GpcDistributionOptions {
  /**
   * Abundance basis of the input slice signal:
   * - `"weight"` (default): SEC concentration detector (dRI/UV) response c_i ∝ w_i = N_i * M_i.
   * - `"number"`: chain count or mole fraction N_i.
   */
  readonly basis?: GpcDistributionBasis;
  /**
   * Slice quadrature rule:
   * - `"discrete"` (default): ISO 13885-1 discrete summation (w_i = signal_i).
   * - `"trapezoidal"`: composite trapezoidal quadrature over `elutionVolume` (handles non-uniform ΔV_i).
   */
  readonly integrationMethod?: GpcIntegrationMethod;
  /**
   * Optional SEC calibration polynomial coefficients `[c0, c1, c2?, ...]` defining
   * `log10(M) = sum_{k=0}^m c_k * V_e^k` when `slice.molarMass` is omitted.
   */
  readonly calibrationCoefficients?: readonly number[];
  /**
   * Optional Mark-Houwink constants `(K, a)` of the polymer used to evaluate
   * viscosity-average molar mass `mv` and mixture intrinsic viscosity `mixtureIntrinsicViscosity`.
   */
  readonly markHouwink?: MarkHouwinkParameters;
  /**
   * Optional standalone Mark-Houwink exponent `a` (!== 0) to evaluate `mv = (sum W_i * M_i^a)^(1/a)`
   * when `K` is not needed. Ignored if `markHouwink` is provided.
   */
  readonly markHouwinkExponentA?: number;
  /**
   * Optional calibration-standard Mark-Houwink constants `(K_1, a_1)` (e.g., Polystyrene).
   * When paired with `universalCalibrationAnalyteMarkHouwink`, each slice's apparent standard
   * molar mass M_{1,i} is transformed into true analyte molar mass M_{2,i} via Benoit universal calibration.
   */
  readonly calibrationStandardMarkHouwink?: MarkHouwinkParameters;
  /**
   * Optional analyte Mark-Houwink constants `(K_2, a_2)` for Benoit universal SEC calibration.
   * Must be paired with `calibrationStandardMarkHouwink`.
   */
  readonly universalCalibrationAnalyteMarkHouwink?: MarkHouwinkParameters;
  /**
   * Optional monomer repeat-unit molar mass M_0 (> 0, g·mol⁻¹) to compute `xn = mn / M_0` and `xw = mw / M_0`.
   */
  readonly repeatUnitMolarMass?: number;
}

export interface EvaluatedGpcSlice {
  readonly index: number;
  readonly elutionVolume: number | undefined;
  /** Effective slice molar mass M_i in g·mol⁻¹ (after any universal calibration transform). */
  readonly molarMass: number;
  readonly log10MolarMass: number;
  readonly rawSignal: number;
  /** Quadrature bin width (1 for `"discrete"`, ΔV_i^trap for `"trapezoidal"`). */
  readonly quadratureWidth: number;
  /** Normalized weight fraction W_i = w_i / sum(w_j) (sums to 1 across all slices). */
  readonly normalizedWeightFraction: number;
  /** Normalized mole (number) fraction X_i = N_i / sum(N_j) (sums to 1 across all slices). */
  readonly normalizedMoleFraction: number;
  /** Cumulative weight distribution I(M_i) = sum_{M_j <= M_i} W_j in [0, 1]. */
  readonly cumulativeWeightFraction: number;
}

export interface GpcMolarMassDistributionResult {
  /** Number-average molar mass M_n = sum(w_i) / sum(w_i / M_i) in g·mol⁻¹. */
  readonly mn: number;
  /** Weight-average molar mass M_w = sum(w_i * M_i) / sum(w_i) in g·mol⁻¹. */
  readonly mw: number;
  /** z-average molar mass M_z = sum(w_i * M_i^2) / sum(w_i * M_i) in g·mol⁻¹. */
  readonly mz: number;
  /** (z+1)-average molar mass M_{z+1} = sum(w_i * M_i^3) / sum(w_i * M_i^2) in g·mol⁻¹. */
  readonly mzPlus1: number;
  /** Viscosity-average molar mass M_v = (sum(W_i * M_i^a))^(1/a) in g·mol⁻¹ (`undefined` if `a` not given). */
  readonly mv: number | undefined;
  /** Peak molar mass M_p at maximum slice weight abundance in g·mol⁻¹. */
  readonly mp: number;
  /** IUPAC molar-mass dispersity Đ_M = D = M_w / M_n (>= 1). */
  readonly dispersity: number;
  /** Higher-moment z-dispersity ratio M_z / M_w (>= 1). */
  readonly zDispersity: number;
  /** Higher-moment (z+1)-dispersity ratio M_{z+1} / M_z (>= 1). */
  readonly zPlus1Dispersity: number;
  /** Number-distribution standard deviation sigma_n = sqrt(M_n * (M_w - M_n)) in g·mol⁻¹. */
  readonly standardDeviationMn: number;
  /** Mixture intrinsic viscosity [eta]_mix = sum(W_i * K * M_i^a) = K * M_v^a (`undefined` unless `markHouwink` provided). */
  readonly mixtureIntrinsicViscosity: number | undefined;
  /** Number-average degree of polymerization X_n = M_n / M_0 (`undefined` unless `repeatUnitMolarMass` provided). */
  readonly xn: number | undefined;
  /** Weight-average degree of polymerization X_w = M_w / M_0 (`undefined` unless `repeatUnitMolarMass` provided). */
  readonly xw: number | undefined;
  /** Total unnormalized integrated weight sum(w_i) (> 0). */
  readonly totalIntegratedWeight: number;
  readonly sliceCount: number;
  readonly basis: GpcDistributionBasis;
  readonly integrationMethod: GpcIntegrationMethod;
  readonly slices: readonly EvaluatedGpcSlice[];
}

export interface CarothersStepGrowthInput {
  /** Fractional extent of reaction (conversion) `p` of the limiting functional group A, in [0, 1]. */
  readonly conversionP: number;
  /**
   * Direct Carothers stoichiometric ratio `r` in (0, 1] (default: 1 when equivalents are omitted).
   * Mutually exclusive with `equivalentsA` / `equivalentsB`.
   */
  readonly stoichiometricRatioR?: number;
  /** Functional group equivalents N_A (> 0) of difunctional monomer A-A (or A-B). */
  readonly equivalentsA?: number;
  /** Functional group equivalents N_B (> 0) of difunctional monomer B-B (or A-B). */
  readonly equivalentsB?: number;
  /**
   * Moles N_{B'} (>= 0) of monofunctional chain-stopper B' (Odian generalized ratio:
   * `r = N_A / (N_B + 2 * N_{B'})`, accounting for the 1-group-per-molecule dilution factor of 2).
   */
  readonly monofunctionalStopperMoles?: number;
  /** Optional structural repeat-unit molar mass M_0 (> 0, g·mol⁻¹) to evaluate M_n and M_w. */
  readonly repeatUnitMolarMass?: number;
  /** Optional residual end-group molar mass M_end (>= 0, g·mol⁻¹, default: 0; e.g. 18.015 for H + OH). */
  readonly endGroupMolarMass?: number;
}

export interface CarothersStepGrowthResult {
  /** Effective Carothers stoichiometric ratio r in (0, 1]. */
  readonly stoichiometricRatioR: number;
  /** Conversion p of the limiting functional group in [0, 1]. */
  readonly conversionLimitingP: number;
  /** Conversion p_B = r * p of the excess functional group in [0, 1]. */
  readonly conversionExcessPB: number;
  /** Overall fraction of all initial functional groups reacted: 2 * r * p / (1 + r). */
  readonly overallFunctionalGroupConversion: number;
  /** Carothers number-average degree of polymerization X_n = (1 + r) / (1 + r - 2 * r * p). */
  readonly xn: number;
  /** Stockmayer exact weight-average degree of polymerization X_w for linear step-growth. */
  readonly xw: number;
  /** Step-growth dispersity D = X_w / X_n (equals 1 + p when r = 1). */
  readonly dispersity: number;
  /** Stoichiometric ceiling X_{n,max} = (1 + r) / (1 - r) at p = 1 (`Infinity` when r = 1). */
  readonly maxAchievableXnAtFullConversion: number;
  /** Number-average molar mass M_n = X_n * M_0 + M_end (`undefined` unless `repeatUnitMolarMass` given). */
  readonly mn: number | undefined;
  /** Exact weight-average molar mass M_w (`undefined` unless `repeatUnitMolarMass` given). */
  readonly mw: number | undefined;
}

export interface MonomerFunctionalitySpec {
  /** Moles (or relative molecule count) N_i > 0 of this monomer species. */
  readonly moles: number;
  /** Reactive functional groups per monomer molecule f_i >= 1 (integer or effective functionality). */
  readonly functionality: number;
}

export type StepGrowthGelPointInput =
  | {
      /**
       * Explicit A-group monomer species `{ moles, functionality }[]`.
       * If `monomersB` is omitted, models self-condensing / homopolymerizing multifunctional monomers.
       */
      readonly monomersA: ReadonlyArray<MonomerFunctionalitySpec>;
      /** Optional explicit B-group co-monomer species `{ moles, functionality }[]` for A + B step-growth. */
      readonly monomersB?: ReadonlyArray<MonomerFunctionalitySpec>;
      /** Optional current conversion p_A in [0, 1] of A functional groups to audit pre-gel vs post-gel state. */
      readonly currentConversionPA?: number;
    }
  | {
      /** Functionality f (> 2) of the multifunctional branch monomer A_f (e.g. f = 3 for glycerol). */
      readonly branchFunctionalityF: number;
      /** Fraction rho in (0, 1] of all A functional groups belonging to A_f (remainder 1 - rho on A_2). */
      readonly branchGroupFractionRho: number;
      /** Stoichiometric ratio r = N_A / N_B (> 0, default: 1). */
      readonly stoichiometricRatioR?: number;
      /** Functionality g (>= 2, default: 2) of co-monomer B_g. */
      readonly coMonomerFunctionalityG?: number;
      /** Optional current conversion p_A in [0, 1] of A functional groups. */
      readonly currentConversionPA?: number;
    };

export interface StepGrowthGelPointResult {
  /** Ratio of total A functional groups to B functional groups r = N_A / N_B (1 for self-condensation). */
  readonly stoichiometricRatioR: number;
  /** Carothers effective average monomer functionality f_avg = 2 * min(N_A, N_B) / N_0. */
  readonly carothersAverageFunctionality: number;
  /** Weight-average functionality f_{w,A} of A-bearing monomers. */
  readonly weightAverageFunctionalityA: number;
  /** Weight-average functionality f_{w,B} of B-bearing monomers (equals f_{w,A} for self-condensation). */
  readonly weightAverageFunctionalityB: number;
  /** Flory critical branching coefficient alpha_c = 1 / (f_{w,A} - 1) when f_{w,B} = 2 (`1 / sqrt((f_{w,A}-1)*(f_{w,B}-1))` generalized). */
  readonly criticalBranchingFactor: number;
  /**
   * Carothers critical conversion p_{A,c} = N_0 / N_A of A functional groups at X_n -> infinity.
   * Note: physically reachable only when `canGelCarothers === true` (p_{A,c} <= 1 and r * p_{A,c} <= 1).
   */
  readonly carothersCriticalConversionPA: number;
  /** Carothers critical conversion of the limiting functional group: 2 / f_avg. */
  readonly carothersCriticalConversionLimiting: number;
  /** Whether Carothers predicts gelation before complete consumption of the limiting group (f_avg >= 2). */
  readonly canGelCarothers: boolean;
  /**
   * Flory-Stockmayer statistical critical conversion p_{A,c} = 1 / sqrt(r * (f_{w,A} - 1) * (f_{w,B} - 1))
   * of A functional groups at X_w -> infinity.
   */
  readonly floryStockmayerCriticalConversionPA: number;
  /** Flory-Stockmayer critical conversion p_{B,c} = r * p_{A,c} of B functional groups. */
  readonly floryStockmayerCriticalConversionPB: number;
  /** Whether statistical network gelation is physically achievable (both p_{A,c} <= 1 and p_{B,c} <= 1). */
  readonly canGelFloryStockmayer: boolean;
  /** Pre-gel Carothers X_n at `currentConversionPA` (`Infinity` if at/beyond Carothers gel point, `undefined` if `currentConversionPA` omitted). */
  readonly currentCarothersXn: number | undefined;
  /** Whether `currentConversionPA >= floryStockmayerCriticalConversionPA` (when `canGelFloryStockmayer` is true). */
  readonly isGelationReached: boolean | undefined;
}

function validateMarkHouwinkParameters(params: MarkHouwinkParameters, label = "MarkHouwink"): MarkHouwinkUnit {
  if (!params || typeof params !== "object") {
    throw new TypeError(`${label} parameters must be an object.`);
  }
  if (!Number.isFinite(params.K) || !(params.K > 0)) {
    throw new RangeError(`${label} prefactor K (${params.K}) must be finite and > 0.`);
  }
  if (!Number.isFinite(params.a) || params.a < 0) {
    throw new RangeError(`${label} exponent a (${params.a}) must be finite and >= 0.`);
  }
  const unit: MarkHouwinkUnit = params.unit ?? "mL/g";
  if (unit !== "mL/g" && unit !== "dL/g") {
    throw new RangeError(`${label} unit must be "mL/g" or "dL/g".`);
  }
  return unit;
}

function toMlPerG(value: number, unit: MarkHouwinkUnit): number {
  return unit === "dL/g" ? value * DL_PER_G_TO_ML_PER_G : value;
}

/**
 * Classifies polymer chain conformation / solvent quality from the Mark-Houwink-Sakurada exponent `a`.
 */
export function classifyMarkHouwinkConformation(exponentA: number): PolymerSolventConformation {
  if (!Number.isFinite(exponentA) || exponentA < 0) {
    throw new RangeError(`Mark-Houwink exponent a (${exponentA}) must be finite and >= 0.`);
  }
  if (exponentA < 0.45) {
    return "compact_sphere_or_hyperbranched";
  }
  if (exponentA <= 0.55) {
    return "theta_solvent_unperturbed_coil";
  }
  if (exponentA <= 0.85) {
    return "good_solvent_expanded_coil";
  }
  if (exponentA <= 1.3) {
    return "semiflexible_wormlike_chain";
  }
  return "rigid_rod";
}

/**
 * Evaluates the Mark-Houwink-Sakurada equation `[eta] = K * M^a`, Benoit universal SEC calibration
 * hydrodynamic volume product `[eta] * M = K * M^(1 + a)`, Einstein equivalent hydrodynamic sphere
 * volume `V_h` and radius `R_eta`, and coil overlap concentration `c*`.
 */
export function evaluateMarkHouwinkViscosity(
  params: MarkHouwinkParameters,
  molarMass: number,
): MarkHouwinkEvaluationResult {
  const unit = validateMarkHouwinkParameters(params);
  if (!Number.isFinite(molarMass) || !(molarMass > 0)) {
    throw new RangeError(`Molar mass (${molarMass}) must be finite and > 0 g/mol.`);
  }

  const intrinsicViscosity = params.K * Math.pow(molarMass, params.a);
  const intrinsicViscosityMlPerG = toMlPerG(intrinsicViscosity, unit);
  const intrinsicViscosityDlPerG = intrinsicViscosityMlPerG / DL_PER_G_TO_ML_PER_G;

  const hydrodynamicVolumeProduct = intrinsicViscosity * molarMass;
  const hydrodynamicVolumeProductMlPerMol = intrinsicViscosityMlPerG * molarMass;
  const log10HydrodynamicVolumeProduct = Math.log10(hydrodynamicVolumeProduct);

  // Einstein viscosity sphere relation: [eta]_{cm^3/g} = (5 / 2) * N_A * V_h(cm^3) / M
  // => V_h(cm^3) = (2 / 5) * ([eta]_{mL/g} * M) / N_A, and 1 cm^3 = 1e21 nm^3.
  const einsteinHydrodynamicVolumeNm3 =
    ((0.4 * hydrodynamicVolumeProductMlPerMol) / AVOGADRO_CONSTANT_NA_PER_MOL) * 1e21;
  const viscometricHydrodynamicRadiusNm = Math.cbrt(
    (3 * einsteinHydrodynamicVolumeNm3) / (4 * Math.PI),
  );
  const overlapConcentrationCStarGPerMl = 1 / intrinsicViscosityMlPerG;

  return {
    molarMass,
    intrinsicViscosity,
    unit,
    intrinsicViscosityMlPerG,
    intrinsicViscosityDlPerG,
    hydrodynamicVolumeProduct,
    hydrodynamicVolumeProductMlPerMol,
    log10HydrodynamicVolumeProduct,
    einsteinHydrodynamicVolumeNm3,
    viscometricHydrodynamicRadiusNm,
    overlapConcentrationCStarGPerMl,
    conformation: classifyMarkHouwinkConformation(params.a),
  };
}

/**
 * Inverts the Mark-Houwink-Sakurada relation `[eta] = K * M^a` for molar mass `M = ([eta] / K)^(1 / a)`.
 * Requires `a > 0` (hard spheres with `a = 0` have molar-mass-independent `[eta] = K`).
 */
export function invertMarkHouwinkMolarMass(
  params: MarkHouwinkParameters,
  intrinsicViscosity: number,
): number {
  validateMarkHouwinkParameters(params);
  if (!(params.a > 0)) {
    throw new RangeError(
      "Cannot invert Mark-Houwink relation for molar mass when exponent a = 0 ([eta] is independent of M).",
    );
  }
  if (!Number.isFinite(intrinsicViscosity) || !(intrinsicViscosity > 0)) {
    throw new RangeError(
      `Intrinsic viscosity (${intrinsicViscosity}) must be finite and > 0.`,
    );
  }
  return Math.pow(intrinsicViscosity / params.K, 1 / params.a);
}

/**
 * Converts an apparent SEC/GPC molar mass `M_1` (measured against calibration standard Polymer 1)
 * to the true analyte molar mass `M_2` (Polymer 2) at equal hydrodynamic volume `[eta]_1 * M_1 = [eta]_2 * M_2`
 * (Benoit 1966 Universal Calibration Principle):
 *   K_1 * M_1^(1 + a_1) = K_2 * M_2^(1 + a_2)
 */
export function convertUniversalCalibrationMolarMass(
  input: UniversalCalibrationInput,
): UniversalCalibrationResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("UniversalCalibrationInput must be an object.");
  }
  const { apparentStandardMolarMass, standard, analyte } = input;
  if (!Number.isFinite(apparentStandardMolarMass) || !(apparentStandardMolarMass > 0)) {
    throw new RangeError(
      `apparentStandardMolarMass (${apparentStandardMolarMass}) must be finite and > 0 g/mol.`,
    );
  }

  const standardUnit = validateMarkHouwinkParameters(standard, "standard");
  const analyteUnit = validateMarkHouwinkParameters(analyte, "analyte");

  const k1MlPerG = toMlPerG(standard.K, standardUnit);
  const k2MlPerG = toMlPerG(analyte.K, analyteUnit);

  const universalExponentRatio = (1 + standard.a) / (1 + analyte.a);
  const lnM2 =
    (Math.log(k1MlPerG / k2MlPerG) + (1 + standard.a) * Math.log(apparentStandardMolarMass)) /
    (1 + analyte.a);
  const trueAnalyteMolarMass = Math.exp(lnM2);

  const stdEval = evaluateMarkHouwinkViscosity(standard, apparentStandardMolarMass);
  const analyteEval = evaluateMarkHouwinkViscosity(analyte, trueAnalyteMolarMass);

  return {
    apparentStandardMolarMass,
    trueAnalyteMolarMass,
    molarMassCorrectionRatio: trueAnalyteMolarMass / apparentStandardMolarMass,
    universalExponentRatio,
    standardIntrinsicViscosity: stdEval.intrinsicViscosity,
    analyteIntrinsicViscosity: analyteEval.intrinsicViscosity,
    hydrodynamicVolumeProductMlPerMol: stdEval.hydrodynamicVolumeProductMlPerMol,
    viscometricHydrodynamicRadiusNm: stdEval.viscometricHydrodynamicRadiusNm,
  };
}

/**
 * Fits Mark-Houwink-Sakurada constants `(K, a)` via ordinary least squares on
 * `log10([eta]) = log10(K) + a * log10(M)`.
 */
export function fitMarkHouwinkParameters(
  points: ReadonlyArray<MarkHouwinkDataPoint>,
  unit: MarkHouwinkUnit = "mL/g",
): MarkHouwinkFitResult {
  if (!Array.isArray(points) || points.length < 2) {
    throw new RangeError(
      `At least 2 (molarMass, intrinsicViscosity) points are required to fit Mark-Houwink parameters.`,
    );
  }
  if (unit !== "mL/g" && unit !== "dL/g") {
    throw new RangeError(`Mark-Houwink unit must be "mL/g" or "dL/g".`);
  }

  const n = points.length;
  const xs: number[] = new Array<number>(n);
  const ys: number[] = new Array<number>(n);

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    const pt = points[i];
    if (!pt || typeof pt !== "object") {
      throw new TypeError(`Point at index ${i} must be an object.`);
    }
    if (!Number.isFinite(pt.molarMass) || !(pt.molarMass > 0)) {
      throw new RangeError(
        `Point at index ${i} has invalid molarMass (${pt.molarMass}); must be finite and > 0.`,
      );
    }
    if (!Number.isFinite(pt.intrinsicViscosity) || !(pt.intrinsicViscosity > 0)) {
      throw new RangeError(
        `Point at index ${i} has invalid intrinsicViscosity (${pt.intrinsicViscosity}); must be finite and > 0.`,
      );
    }
    const x = Math.log10(pt.molarMass);
    const y = Math.log10(pt.intrinsicViscosity);
    xs[i] = x;
    ys[i] = y;
    sumX += x;
    sumY += y;
  }

  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (!(sxx > 1e-28)) {
    throw new RangeError("At least two distinct molar masses are required to fit Mark-Houwink parameters.");
  }

  const a = sxy / sxx;
  if (a < 0) {
    throw new RangeError(
      `Fitted Mark-Houwink exponent a (${a}) is negative; check input (molarMass, intrinsicViscosity) ordering.`,
    );
  }
  const log10K = meanY - a * meanX;
  const K = Math.pow(10, log10K);

  let rss = 0;
  const predictedPoints: MarkHouwinkPredictedPoint[] = new Array<MarkHouwinkPredictedPoint>(n);
  for (let i = 0; i < n; i += 1) {
    const pt = points[i]!;
    const predLog10 = log10K + a * xs[i]!;
    const residual = ys[i]! - predLog10;
    rss += residual * residual;
    predictedPoints[i] = {
      molarMass: pt.molarMass,
      log10MolarMass: xs[i]!,
      observedIntrinsicViscosity: pt.intrinsicViscosity,
      predictedIntrinsicViscosity: Math.pow(10, predLog10),
      observedLog10Eta: ys[i]!,
      predictedLog10Eta: predLog10,
      residualLog10Eta: residual,
    };
  }

  const rSquared =
    syy <= 0 ? (rss <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - rss / syy));
  const rmseLog10Eta = Math.sqrt(rss / n);
  const degreesOfFreedom = n - 2;

  let aStdErr: number | undefined;
  let log10KStdErr: number | undefined;
  if (degreesOfFreedom >= 1) {
    const mse = rss / degreesOfFreedom;
    aStdErr = Math.sqrt(mse / sxx);
    log10KStdErr = Math.sqrt(mse * (1 / n + (meanX * meanX) / sxx));
  }

  return {
    K,
    a,
    log10K,
    aStdErr,
    log10KStdErr,
    rSquared,
    rmseLog10Eta,
    degreesOfFreedom,
    unit,
    conformation: classifyMarkHouwinkConformation(a),
    predictedPoints,
  };
}

/**
 * Evaluates a polynomial SEC/GPC calibration curve `log10(M) = sum_{k=0}^m c_k * V_e^k`
 * returning `M = 10^(log10(M))` in g·mol⁻¹.
 */
export function evaluateSecCalibrationMolarMass(
  elutionVolume: number,
  coefficients: readonly number[],
): number {
  if (!Number.isFinite(elutionVolume)) {
    throw new RangeError(`elutionVolume (${elutionVolume}) must be a finite number.`);
  }
  if (!Array.isArray(coefficients) || coefficients.length === 0) {
    throw new RangeError("SEC calibrationCoefficients must contain at least one finite coefficient.");
  }

  let log10M = 0;
  let vPower = 1;
  for (let k = 0; k < coefficients.length; k += 1) {
    const coeff = coefficients[k];
    if (typeof coeff !== "number" || !Number.isFinite(coeff)) {
      throw new RangeError(`Calibration coefficient at index ${k} must be a finite number.`);
    }
    log10M += coeff * vPower;
    vPower *= elutionVolume;
  }

  if (log10M <= -300 || log10M >= 300) {
    throw new RangeError(
      `Calibrated log10(M) = ${log10M} at elutionVolume = ${elutionVolume} is outside physical floating-point bounds.`,
    );
  }
  return Math.pow(10, log10M);
}

/**
 * Computes SEC/GPC polymer molar-mass distribution moments (`Mn, Mw, Mz, M_{z+1}, Mv, Mp`),
 * dispersities (`D = Mw/Mn`, `Mz/Mw`, `M_{z+1}/Mz`), number-distribution standard deviation `sigma_n`,
 * normalized weight/mole distributions, and cumulative weight curve `I(M)`.
 */
export function evaluateGpcMolarMassDistribution(
  slices: ReadonlyArray<GpcSliceInput>,
  options?: GpcDistributionOptions,
): GpcMolarMassDistributionResult {
  if (!Array.isArray(slices) || slices.length === 0) {
    throw new RangeError("At least one SEC/GPC slice is required.");
  }

  const basis: GpcDistributionBasis = options?.basis ?? "weight";
  if (basis !== "weight" && basis !== "number") {
    throw new RangeError(`GPC basis must be "weight" or "number".`);
  }

  const integrationMethod: GpcIntegrationMethod = options?.integrationMethod ?? "discrete";
  if (integrationMethod !== "discrete" && integrationMethod !== "trapezoidal") {
    throw new RangeError(`GPC integrationMethod must be "discrete" or "trapezoidal".`);
  }
  if (integrationMethod === "trapezoidal" && slices.length < 2) {
    throw new RangeError("Trapezoidal SEC slice integration requires at least 2 elution slices.");
  }

  const hasStdMhs = options?.calibrationStandardMarkHouwink !== undefined;
  const hasAnalyteMhs = options?.universalCalibrationAnalyteMarkHouwink !== undefined;
  if (hasStdMhs !== hasAnalyteMhs) {
    throw new RangeError(
      "Both calibrationStandardMarkHouwink and universalCalibrationAnalyteMarkHouwink must be provided together for universal calibration.",
    );
  }

  let stdK1MlPerG = 0;
  let stdA1 = 0;
  let analyteK2MlPerG = 0;
  let analyteA2 = 0;
  if (hasStdMhs && hasAnalyteMhs) {
    const stdUnit = validateMarkHouwinkParameters(
      options!.calibrationStandardMarkHouwink!,
      "calibrationStandardMarkHouwink",
    );
    const anaUnit = validateMarkHouwinkParameters(
      options!.universalCalibrationAnalyteMarkHouwink!,
      "universalCalibrationAnalyteMarkHouwink",
    );
    stdK1MlPerG = toMlPerG(options!.calibrationStandardMarkHouwink!.K, stdUnit);
    stdA1 = options!.calibrationStandardMarkHouwink!.a;
    analyteK2MlPerG = toMlPerG(options!.universalCalibrationAnalyteMarkHouwink!.K, anaUnit);
    analyteA2 = options!.universalCalibrationAnalyteMarkHouwink!.a;
  }

  const effectiveMarkHouwink =
    options?.markHouwink ?? options?.universalCalibrationAnalyteMarkHouwink;
  if (effectiveMarkHouwink !== undefined) {
    validateMarkHouwinkParameters(effectiveMarkHouwink, "markHouwink");
  }

  const exponentAForMv =
    effectiveMarkHouwink !== undefined ? effectiveMarkHouwink.a : options?.markHouwinkExponentA;
  if (exponentAForMv !== undefined) {
    if (!Number.isFinite(exponentAForMv) || !(exponentAForMv > 0)) {
      throw new RangeError(
        `Mark-Houwink exponent a (${exponentAForMv}) for Mv calculation must be finite and > 0.`,
      );
    }
  }

  if (options?.repeatUnitMolarMass !== undefined) {
    if (!Number.isFinite(options.repeatUnitMolarMass) || !(options.repeatUnitMolarMass > 0)) {
      throw new RangeError(
        `repeatUnitMolarMass (${options.repeatUnitMolarMass}) must be finite and > 0 g/mol.`,
      );
    }
  }

  const n = slices.length;
  const molarMasses: number[] = new Array<number>(n);
  const rawSignals: number[] = new Array<number>(n);
  const elutionVolumes: Array<number | undefined> = new Array<number | undefined>(n);

  for (let i = 0; i < n; i += 1) {
    const slice = slices[i];
    if (!slice || typeof slice !== "object") {
      throw new TypeError(`Slice at index ${i} must be an object.`);
    }

    const ev = slice.elutionVolume;
    if (ev !== undefined && !Number.isFinite(ev)) {
      throw new RangeError(`Slice at index ${i} has non-finite elutionVolume (${ev}).`);
    }
    if (integrationMethod === "trapezoidal" && ev === undefined) {
      throw new RangeError(
        `Slice at index ${i} is missing elutionVolume required for trapezoidal SEC integration.`,
      );
    }
    elutionVolumes[i] = ev;

    let mVal: number;
    if (slice.molarMass !== undefined) {
      if (!Number.isFinite(slice.molarMass) || !(slice.molarMass > 0)) {
        throw new RangeError(
          `Slice at index ${i} has invalid molarMass (${slice.molarMass}); must be finite and > 0 g/mol.`,
        );
      }
      mVal = slice.molarMass;
    } else if (ev !== undefined && options?.calibrationCoefficients !== undefined) {
      mVal = evaluateSecCalibrationMolarMass(ev, options.calibrationCoefficients);
    } else {
      throw new RangeError(
        `Slice at index ${i} must provide molarMass (> 0) or (elutionVolume + options.calibrationCoefficients).`,
      );
    }

    if (hasStdMhs && hasAnalyteMhs) {
      const lnM2 =
        (Math.log(stdK1MlPerG / analyteK2MlPerG) + (1 + stdA1) * Math.log(mVal)) /
        (1 + analyteA2);
      mVal = Math.exp(lnM2);
    }
    molarMasses[i] = mVal;

    const sig =
      slice.signal ?? (basis === "weight" ? slice.weightFraction : slice.numberFraction);
    if (typeof sig !== "number" || !Number.isFinite(sig) || sig < 0) {
      throw new RangeError(
        `Slice at index ${i} must provide a finite non-negative signal / ${basis}Fraction (received ${sig}).`,
      );
    }
    rawSignals[i] = sig;
  }

  const quadratureWidths: number[] = new Array<number>(n).fill(1);
  if (integrationMethod === "trapezoidal") {
    const order = Array.from({ length: n }, (_, idx) => idx).sort(
      (iA, iB) => elutionVolumes[iA]! - elutionVolumes[iB]!,
    );
    for (let k = 0; k < n - 1; k += 1) {
      const vCurr = elutionVolumes[order[k]!]!;
      const vNext = elutionVolumes[order[k + 1]!]!;
      if (!(vNext > vCurr)) {
        throw new RangeError(
          `Duplicate elutionVolume (${vCurr}) encountered; trapezoidal SEC integration requires strictly distinct retention points.`,
        );
      }
    }
    quadratureWidths[order[0]!] = 0.5 * (elutionVolumes[order[1]!]! - elutionVolumes[order[0]!]!);
    for (let k = 1; k < n - 1; k += 1) {
      quadratureWidths[order[k]!] =
        0.5 * (elutionVolumes[order[k + 1]!]! - elutionVolumes[order[k - 1]!]!);
    }
    quadratureWidths[order[n - 1]!] =
      0.5 * (elutionVolumes[order[n - 1]!]! - elutionVolumes[order[n - 2]!]!);
  }

  // Convert every slice to unnormalized weight w_i and unnormalized chain/mole count N_i = w_i / M_i
  const sliceWeights: number[] = new Array<number>(n);
  const sliceMoles: number[] = new Array<number>(n);
  let totalIntegratedWeight = 0;
  let totalIntegratedMoles = 0;
  let maxSignalDensity = -1;

  for (let i = 0; i < n; i += 1) {
    const m = molarMasses[i]!;
    const q = rawSignals[i]! * quadratureWidths[i]!;
    const w = basis === "weight" ? q : q * m;
    const moles = basis === "weight" ? q / m : q;
    sliceWeights[i] = w;
    sliceMoles[i] = moles;
    totalIntegratedWeight += w;
    totalIntegratedMoles += moles;

    // Peak molar mass Mp corresponds to the apex of weight-concentration response (w_i / quadratureWidth_i)
    const weightDensity = basis === "weight" ? rawSignals[i]! : rawSignals[i]! * m;
    if (weightDensity > maxSignalDensity) {
      maxSignalDensity = weightDensity;
    }
  }

  if (!(totalIntegratedWeight > 0) || !Number.isFinite(totalIntegratedWeight)) {
    throw new RangeError(
      "Total integrated polymer weight across SEC/GPC slices must be finite and strictly positive.",
    );
  }

  // Geometric mean of molarMass at maximum weight density (exact slice M_p when unique apex)
  let peakLnMSum = 0;
  let singlePeakMolarMass = 0;
  let peakCount = 0;
  const peakTol = maxSignalDensity * 1e-15;
  for (let i = 0; i < n; i += 1) {
    const weightDensity = basis === "weight" ? rawSignals[i]! : rawSignals[i]! * molarMasses[i]!;
    if (maxSignalDensity - weightDensity <= peakTol) {
      singlePeakMolarMass = molarMasses[i]!;
      peakLnMSum += Math.log(molarMasses[i]!);
      peakCount += 1;
    }
  }
  const mp = peakCount === 1 ? singlePeakMolarMass : Math.exp(peakLnMSum / peakCount);

  // Compute normalized weight fractions W_i (sum W_i = 1) and moments using dimensionless
  // peak-scaled ratios u_i = M_i / M_p to prevent overflow/underflow and preserve 0-ULP monodisperse accuracy.
  const normW: number[] = new Array<number>(n);
  const normX: number[] = new Array<number>(n);

  let sumWOverU = 0;
  let sumWU1 = 0;
  let sumWU2 = 0;
  let sumWU3 = 0;
  let sumWUa = 0;

  for (let i = 0; i < n; i += 1) {
    const W = sliceWeights[i]! / totalIntegratedWeight;
    const X = sliceMoles[i]! / totalIntegratedMoles;
    const u = molarMasses[i]! / mp;
    normW[i] = W;
    normX[i] = X;

    sumWOverU += W / u;
    const wu1 = W * u;
    const wu2 = wu1 * u;
    const wu3 = wu2 * u;
    sumWU1 += wu1;
    sumWU2 += wu2;
    sumWU3 += wu3;

    if (exponentAForMv !== undefined) {
      sumWUa += W * Math.pow(u, exponentAForMv);
    }
  }

  const mn = mp / sumWOverU;
  const mw = mp * sumWU1;
  const mz = mp * (sumWU2 / sumWU1);
  const mzPlus1 = mp * (sumWU3 / sumWU2);
  const mv =
    exponentAForMv !== undefined ? mp * Math.pow(sumWUa, 1 / exponentAForMv) : undefined;

  // Clamp minor 1 - 1e-16 IEEE-754 rounding on strictly monodisperse inputs to >= 1
  const dispersity = Math.max(1, mw / mn);
  const zDispersity = Math.max(1, mz / mw);
  const zPlus1Dispersity = Math.max(1, mzPlus1 / mz);
  const standardDeviationMn = Math.sqrt(Math.max(0, mn * (mw - mn)));

  const mixtureIntrinsicViscosity =
    effectiveMarkHouwink !== undefined
      ? effectiveMarkHouwink.K * Math.pow(mp, effectiveMarkHouwink.a) * sumWUa
      : undefined;

  const xn =
    options?.repeatUnitMolarMass !== undefined ? mn / options.repeatUnitMolarMass : undefined;
  const xw =
    options?.repeatUnitMolarMass !== undefined ? mw / options.repeatUnitMolarMass : undefined;

  // Build cumulative weight distribution I(M_i) = sum_{M_j <= M_i} W_j in ascending molar-mass order
  const massAscIndices = Array.from({ length: n }, (_, idx) => idx).sort(
    (iA, iB) => molarMasses[iA]! - molarMasses[iB]!,
  );
  const cumulativeByIndex: number[] = new Array<number>(n);
  let runningCumW = 0;
  let pos = 0;
  while (pos < n) {
    const mGroup = molarMasses[massAscIndices[pos]!]!;
    let end = pos;
    while (end < n && molarMasses[massAscIndices[end]!]! === mGroup) {
      runningCumW += normW[massAscIndices[end]!]!;
      end += 1;
    }
    const clampedCumW = Math.min(1, runningCumW);
    for (let j = pos; j < end; j += 1) {
      cumulativeByIndex[massAscIndices[j]!] = clampedCumW;
    }
    pos = end;
  }

  const evaluatedSlices: EvaluatedGpcSlice[] = new Array<EvaluatedGpcSlice>(n);
  for (let i = 0; i < n; i += 1) {
    evaluatedSlices[i] = {
      index: i,
      elutionVolume: elutionVolumes[i],
      molarMass: molarMasses[i]!,
      log10MolarMass: Math.log10(molarMasses[i]!),
      rawSignal: rawSignals[i]!,
      quadratureWidth: quadratureWidths[i]!,
      normalizedWeightFraction: normW[i]!,
      normalizedMoleFraction: normX[i]!,
      cumulativeWeightFraction: cumulativeByIndex[i]!,
    };
  }

  return {
    mn,
    mw,
    mz,
    mzPlus1,
    mv,
    mp,
    dispersity,
    zDispersity,
    zPlus1Dispersity,
    standardDeviationMn,
    mixtureIntrinsicViscosity,
    xn,
    xw,
    totalIntegratedWeight,
    sliceCount: n,
    basis,
    integrationMethod,
    slices: evaluatedSlices,
  };
}

/**
 * Evaluates linear step-growth polymerization degree of polymerization and molar mass via
 * the generalized Carothers equation `X_n = (1 + r) / (1 + r - 2 * r * p)` and Stockmayer's
 * exact unbalanced weight-average equation `X_w = ((1 + r)*(1 + r*p^2) + 4*r*p) / ((1 + r)*(1 - r*p^2))`.
 */
export function evaluateCarothersStepGrowth(
  input: CarothersStepGrowthInput,
): CarothersStepGrowthResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("CarothersStepGrowthInput must be an object.");
  }

  const { conversionP } = input;
  if (!Number.isFinite(conversionP) || conversionP < 0 || conversionP > 1) {
    throw new RangeError(
      `Step-growth conversionP (${conversionP}) must be a finite fraction in [0, 1].`,
    );
  }

  const hasDirectR = input.stoichiometricRatioR !== undefined;
  const hasEquivalents =
    input.equivalentsA !== undefined ||
    input.equivalentsB !== undefined ||
    input.monofunctionalStopperMoles !== undefined;

  if (hasDirectR && hasEquivalents) {
    throw new RangeError(
      "Provide either stoichiometricRatioR directly OR (equivalentsA, equivalentsB, monofunctionalStopperMoles), not both.",
    );
  }

  let r: number;
  if (hasDirectR) {
    r = input.stoichiometricRatioR!;
    if (!Number.isFinite(r) || !(r > 0) || r > 1) {
      throw new RangeError(
        `stoichiometricRatioR (${r}) must be finite and in (0, 1].`,
      );
    }
  } else if (hasEquivalents) {
    const nA = input.equivalentsA;
    const nB = input.equivalentsB;
    if (typeof nA !== "number" || !Number.isFinite(nA) || !(nA > 0)) {
      throw new RangeError(`equivalentsA (${nA}) must be finite and > 0.`);
    }
    if (typeof nB !== "number" || !Number.isFinite(nB) || !(nB > 0)) {
      throw new RangeError(`equivalentsB (${nB}) must be finite and > 0.`);
    }
    const stopper = input.monofunctionalStopperMoles ?? 0;
    if (!Number.isFinite(stopper) || stopper < 0) {
      throw new RangeError(
        `monofunctionalStopperMoles (${stopper}) must be finite and >= 0.`,
      );
    }
    if (stopper > 0) {
      // Odian Eq. 2-82: r = N_A / (N_B + 2 * N_{B'}) where B' is monofunctional stopper capping A
      const denom = nB + 2 * stopper;
      if (nA > denom) {
        throw new RangeError(
          `equivalentsA (${nA}) cannot exceed equivalentsB + 2 * monofunctionalStopperMoles (${denom}) when B' caps A groups.`,
        );
      }
      r = nA / denom;
    } else {
      r = Math.min(nA, nB) / Math.max(nA, nB);
    }
  } else {
    r = 1;
  }

  if (input.repeatUnitMolarMass !== undefined) {
    if (!Number.isFinite(input.repeatUnitMolarMass) || !(input.repeatUnitMolarMass > 0)) {
      throw new RangeError(
        `repeatUnitMolarMass (${input.repeatUnitMolarMass}) must be finite and > 0 g/mol.`,
      );
    }
  }
  const endMass = input.endGroupMolarMass ?? 0;
  if (!Number.isFinite(endMass) || endMass < 0) {
    throw new RangeError(`endGroupMolarMass (${endMass}) must be finite and >= 0 g/mol.`);
  }

  const conversionExcessPB = r * conversionP;
  const overallFunctionalGroupConversion = (2 * r * conversionP) / (1 + r);
  const maxAchievableXnAtFullConversion =
    r === 1 ? Number.POSITIVE_INFINITY : (1 + r) / (1 - r);

  const denomXn = 1 + r - 2 * r * conversionP;
  if (denomXn <= 0) {
    // Exact stoichiometric limit r = 1, p = 1
    return {
      stoichiometricRatioR: r,
      conversionLimitingP: conversionP,
      conversionExcessPB,
      overallFunctionalGroupConversion,
      xn: Number.POSITIVE_INFINITY,
      xw: Number.POSITIVE_INFINITY,
      dispersity: 2,
      maxAchievableXnAtFullConversion,
      mn: input.repeatUnitMolarMass !== undefined ? Number.POSITIVE_INFINITY : undefined,
      mw: input.repeatUnitMolarMass !== undefined ? Number.POSITIVE_INFINITY : undefined,
    };
  }

  const xn = (1 + r) / denomXn;
  const xw =
    ((1 + r) * (1 + r * conversionP * conversionP) + 4 * r * conversionP) /
    ((1 + r) * (1 - r * conversionP * conversionP));
  const dispersity = Math.max(1, xw / xn);

  let mn: number | undefined;
  let mw: number | undefined;
  if (input.repeatUnitMolarMass !== undefined) {
    const m0 = input.repeatUnitMolarMass;
    mn = xn * m0 + endMass;
    mw =
      endMass === 0
        ? xw * m0
        : (m0 * m0 * xw * xn + 2 * m0 * endMass * xn + endMass * endMass) / mn;
  }

  return {
    stoichiometricRatioR: r,
    conversionLimitingP: conversionP,
    conversionExcessPB,
    overallFunctionalGroupConversion,
    xn,
    xw,
    dispersity,
    maxAchievableXnAtFullConversion,
    mn,
    mw,
  };
}

/**
 * Solves Carothers equation `X_n = (1 + r) / (1 + r - 2 * r * p)` for the required conversion `p`
 * of the limiting functional group to achieve `targetXn`:
 *   p = ((1 + r) / (2 * r)) * (1 - 1 / targetXn)
 */
export function solveCarothersConversionForTargetXn(params: {
  readonly targetXn: number;
  readonly stoichiometricRatioR?: number;
}): number {
  if (!params || typeof params !== "object") {
    throw new TypeError("Parameters must be an object.");
  }
  const { targetXn } = params;
  const r = params.stoichiometricRatioR ?? 1;

  if (!Number.isFinite(targetXn) || targetXn < 1) {
    throw new RangeError(`targetXn (${targetXn}) must be finite and >= 1.`);
  }
  if (!Number.isFinite(r) || !(r > 0) || r > 1) {
    throw new RangeError(`stoichiometricRatioR (${r}) must be finite and in (0, 1].`);
  }

  if (r < 1) {
    const maxXn = (1 + r) / (1 - r);
    if (targetXn > maxXn + 1e-12) {
      throw new RangeError(
        `targetXn (${targetXn}) exceeds the stoichiometric ceiling (1 + r) / (1 - r) = ${maxXn} at r = ${r}.`,
      );
    }
  }

  const p = ((1 + r) / (2 * r)) * (1 - 1 / targetXn);
  return Math.min(1, Math.max(0, p));
}

function summarizeMonomerGroup(
  monomers: ReadonlyArray<MonomerFunctionalitySpec>,
  label: string,
): { totalMolesMolecules: number; totalEquivalents: number; fw: number } {
  if (!Array.isArray(monomers) || monomers.length === 0) {
    throw new RangeError(`${label} must contain at least one monomer species.`);
  }
  let totalMolesMolecules = 0;
  let totalEquivalents = 0;
  let sumNf2 = 0;
  for (let i = 0; i < monomers.length; i += 1) {
    const item = monomers[i];
    if (!item || typeof item !== "object") {
      throw new TypeError(`${label}[${i}] must be an object.`);
    }
    if (!Number.isFinite(item.moles) || !(item.moles > 0)) {
      throw new RangeError(`${label}[${i}].moles (${item.moles}) must be finite and > 0.`);
    }
    if (!Number.isFinite(item.functionality) || item.functionality < 1) {
      throw new RangeError(
        `${label}[${i}].functionality (${item.functionality}) must be finite and >= 1.`,
      );
    }
    const nf = item.moles * item.functionality;
    totalMolesMolecules += item.moles;
    totalEquivalents += nf;
    sumNf2 += nf * item.functionality;
  }
  return {
    totalMolesMolecules,
    totalEquivalents,
    fw: sumNf2 / totalEquivalents,
  };
}

/**
 * Evaluates both the Carothers gel-point conversion (`p_{c,limiting} = 2 / f_avg`)
 * and the Flory-Stockmayer statistical network gel-point conversion
 * (`p_{A,c} = 1 / sqrt(r * (f_{w,A} - 1) * (f_{w,B} - 1))`) for multifunctional step-growth systems.
 */
export function evaluateStepGrowthGelPoint(
  input: StepGrowthGelPointInput,
): StepGrowthGelPointResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("StepGrowthGelPointInput must be an object.");
  }

  if (input.currentConversionPA !== undefined) {
    if (
      !Number.isFinite(input.currentConversionPA) ||
      input.currentConversionPA < 0 ||
      input.currentConversionPA > 1
    ) {
      throw new RangeError(
        `currentConversionPA (${input.currentConversionPA}) must be finite and in [0, 1].`,
      );
    }
  }

  let r: number;
  let nA: number;
  let nB: number;
  let n0: number;
  let fwA: number;
  let fwB: number;
  let isSelfCondensing = false;

  if ("monomersA" in input) {
    const groupA = summarizeMonomerGroup(input.monomersA, "monomersA");
    if (input.monomersB === undefined) {
      // Self-condensing multifunctional monomer mixture (each bond consumes 2 functional groups)
      isSelfCondensing = true;
      r = 1;
      nA = groupA.totalEquivalents;
      nB = groupA.totalEquivalents;
      n0 = groupA.totalMolesMolecules;
      fwA = groupA.fw;
      fwB = groupA.fw;
    } else {
      const groupB = summarizeMonomerGroup(input.monomersB, "monomersB");
      nA = groupA.totalEquivalents;
      nB = groupB.totalEquivalents;
      r = nA / nB;
      n0 = groupA.totalMolesMolecules + groupB.totalMolesMolecules;
      fwA = groupA.fw;
      fwB = groupB.fw;
    }
  } else {
    const f = input.branchFunctionalityF;
    const rho = input.branchGroupFractionRho;
    const g = input.coMonomerFunctionalityG ?? 2;
    r = input.stoichiometricRatioR ?? 1;

    if (!Number.isFinite(f) || !(f > 2)) {
      throw new RangeError(`branchFunctionalityF (${f}) must be finite and > 2 for branching.`);
    }
    if (!Number.isFinite(rho) || !(rho > 0) || rho > 1) {
      throw new RangeError(`branchGroupFractionRho (${rho}) must be finite and in (0, 1].`);
    }
    if (!Number.isFinite(g) || g < 2) {
      throw new RangeError(`coMonomerFunctionalityG (${g}) must be finite and >= 2.`);
    }
    if (!Number.isFinite(r) || !(r > 0)) {
      throw new RangeError(`stoichiometricRatioR (${r}) must be finite and > 0.`);
    }

    // Normalize on basis N_A = 1 equivalent of A functional groups
    nA = 1;
    nB = 1 / r;
    n0 = rho / f + (1 - rho) / 2 + 1 / (r * g);
    fwA = 2 + rho * (f - 2);
    fwB = g;
  }

  if (
    input.currentConversionPA !== undefined &&
    !isSelfCondensing &&
    r * input.currentConversionPA > 1 + 1e-12
  ) {
    throw new RangeError(
      `currentConversionPA (${input.currentConversionPA}) implies B-group conversion r * p_A = ${r * input.currentConversionPA} > 1.`,
    );
  }

  // Carothers effective average functionality & critical conversion
  const carothersAverageFunctionality = isSelfCondensing
    ? nA / n0
    : (2 * Math.min(nA, nB)) / n0;

  const carothersCriticalConversionLimiting = 2 / carothersAverageFunctionality;
  const carothersCriticalConversionPA = isSelfCondensing ? (2 * n0) / nA : n0 / nA;
  const carothersCriticalConversionPB = isSelfCondensing
    ? carothersCriticalConversionPA
    : r * carothersCriticalConversionPA;
  const canGelCarothers =
    carothersAverageFunctionality > 2 &&
    carothersCriticalConversionPA <= 1 + 1e-12 &&
    carothersCriticalConversionPB <= 1 + 1e-12;

  // Flory-Stockmayer statistical gel-point conversion
  const branchingProduct = (fwA - 1) * (fwB - 1);
  const criticalBranchingFactor =
    branchingProduct > 0
      ? fwB === 2
        ? 1 / (fwA - 1)
        : 1 / Math.sqrt(branchingProduct)
      : Number.POSITIVE_INFINITY;

  let floryStockmayerCriticalConversionPA = Number.POSITIVE_INFINITY;
  let floryStockmayerCriticalConversionPB = Number.POSITIVE_INFINITY;
  if (branchingProduct > 0) {
    floryStockmayerCriticalConversionPA = 1 / Math.sqrt(r * branchingProduct);
    floryStockmayerCriticalConversionPB = isSelfCondensing
      ? floryStockmayerCriticalConversionPA
      : r * floryStockmayerCriticalConversionPA;
  }

  const canGelFloryStockmayer =
    branchingProduct > 1 &&
    floryStockmayerCriticalConversionPA <= 1 + 1e-12 &&
    floryStockmayerCriticalConversionPB <= 1 + 1e-12;

  let currentCarothersXn: number | undefined;
  let isGelationReached: boolean | undefined;
  if (input.currentConversionPA !== undefined) {
    const pA = input.currentConversionPA;
    const bondsFormed = isSelfCondensing ? 0.5 * pA * nA : pA * nA;
    const remainingMolecules = n0 - bondsFormed;
    currentCarothersXn =
      remainingMolecules <= 0 ? Number.POSITIVE_INFINITY : n0 / remainingMolecules;
    isGelationReached =
      canGelFloryStockmayer && pA >= floryStockmayerCriticalConversionPA - 1e-12;
  }

  return {
    stoichiometricRatioR: r,
    carothersAverageFunctionality,
    weightAverageFunctionalityA: fwA,
    weightAverageFunctionalityB: fwB,
    criticalBranchingFactor,
    carothersCriticalConversionPA,
    carothersCriticalConversionLimiting,
    canGelCarothers,
    floryStockmayerCriticalConversionPA,
    floryStockmayerCriticalConversionPB,
    canGelFloryStockmayer,
    currentCarothersXn,
    isGelationReached,
  };
}
