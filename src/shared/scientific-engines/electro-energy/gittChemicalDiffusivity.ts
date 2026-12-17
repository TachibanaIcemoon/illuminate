/**
 * Battery Galvanostatic Intermittent Titration Technique (GITT) Transient Ion
 * Chemical Diffusion Coefficient (D_ion) Numerical Engine.
 *
 * Implements Weppner & Huggins (J. Electrochem. Soc. 1977, 124, 1569-1578):
 *  1. Bulk / composite molar-volume Weppner-Huggins pulse-relaxation equation:
 *       D = (4 / (pi * tau)) * (m_B * V_M / (M_B * S))^2 * (DeltaE_s / DeltaE_tau)^2
 *  2. Planar thin-film characteristic-length L^2 variant:
 *       D = (4 * L^2 / (pi * tau)) * (DeltaE_s / DeltaE_tau)^2
 *     and spherical primary-particle variant (L_eff = R_p / 3).
 *  3. Semi-infinite transient E(t) vs sqrt(t) ordinary-least-squares linearity check
 *     (R^2, RMSE, dE/d(sqrt(t)) slope, standard error, and extrapolated t -> 0+
 *     post-iR potential E(0+) stripping instantaneous ohmic drop).
 *  4. Dimensionless diffusion Fourier number check (Fo = D * tau / L_eff^2 << 1)
 *     verifying the semi-infinite boundary assumption tau << L_eff^2 / D.
 *  5. Multi-pulse titration engine across State-of-Charge (SOC) and mobile-ion
 *     stoichiometry steps, computing internal iR resistance, Darken thermodynamic
 *     enhancement factor W, component/jump diffusivity D_J = D / W, and phase-plateau
 *     diffusivity minima diagnostics.
 */

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL = 96485.33212;

/** 2019 SI exact molar gas constant R (J mol^-1 K^-1). */
export const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;

/** Standard ambient electrochemical reference temperature (K). */
export const DEFAULT_GITT_TEMPERATURE_K = 298.15;

/** Default minimum R^2 threshold for E(t) vs sqrt(t) linearity validation. */
export const DEFAULT_MIN_SQRT_T_R_SQUARED = 0.98;

/**
 * Default maximum dimensionless diffusion Fourier number Fo = D * tau / L_eff^2
 * for the semi-infinite planar diffusion approximation (tau << L_eff^2 / D).
 */
export const DEFAULT_MAX_FOURIER_NUMBER = 0.3;

/** Default |DeltaE_s| threshold (V) below which a flat two-phase plateau is flagged. */
export const DEFAULT_TWO_PHASE_PLATEAU_THRESHOLD_V = 1.0e-3;

/** Default maximum open-circuit relaxation tail drift rate (mV h^-1) for quasi-equilibrium. */
export const DEFAULT_MAX_RELAXATION_DRIFT_MV_PER_HOUR = 5.0;

// ============================================================================
// Interfaces & Types
// ============================================================================

export interface GittTransientPoint {
  readonly timeSec: number;
  readonly potentialV: number;
}

export interface GittMassMolarVolumeGeometry {
  readonly mode: "mass_molar_volume";
  /** Active host material mass m_B (g). */
  readonly activeMassG: number;
  /** Host molar mass M_B (g mol^-1). */
  readonly molarMassGPerMol: number;
  /**
   * Host molar volume V_M (cm^3 mol^-1).
   * Optional if `crystalDensityGPerCm3` is supplied (V_M = M_B / rho_B).
   */
  readonly molarVolumeCm3PerMol?: number;
  /**
   * Host crystal / true density rho_B (g cm^-3), used to derive V_M = M_B / rho_B
   * when `molarVolumeCm3PerMol` is omitted.
   */
  readonly crystalDensityGPerCm3?: number;
  /** Electrode-electrolyte contact / electroactive surface area S (cm^2). */
  readonly electrodeAreaCm2: number;
}

export interface GittThinFilmGeometry {
  readonly mode: "thin_film";
  /** Planar dense thin-film diffusion length L (cm). */
  readonly thicknessCm: number;
  /** Optional planar electrode contact area S (cm^2) for areal resistance calculation. */
  readonly electrodeAreaCm2?: number;
  /** Optional active host mass m_B (g) for gravimetric capacity & stoichiometry tracking. */
  readonly activeMassG?: number;
  /** Optional host molar mass M_B (g mol^-1) for stoichiometry tracking. */
  readonly molarMassGPerMol?: number;
}

export interface GittSphericalParticleGeometry {
  readonly mode: "spherical_particle";
  /** Primary spherical particle radius R_p (cm), with L_eff = V / S = R_p / 3. */
  readonly particleRadiusCm: number;
  /** Optional electrode contact area S (cm^2) for areal resistance calculation. */
  readonly electrodeAreaCm2?: number;
  /** Optional active host mass m_B (g) for gravimetric capacity & stoichiometry tracking. */
  readonly activeMassG?: number;
  /** Optional host molar mass M_B (g mol^-1) for stoichiometry tracking. */
  readonly molarMassGPerMol?: number;
}

export type GittGeometryConfig =
  | GittMassMolarVolumeGeometry
  | GittThinFilmGeometry
  | GittSphericalParticleGeometry;

export interface WeppnerHugginsFormulaInput {
  /** Galvanostatic current pulse duration tau (s). */
  readonly pulseDurationSec: number;
  /** Active host material mass m_B (g). */
  readonly activeMassG: number;
  /** Host molar volume V_M (cm^3 mol^-1). */
  readonly molarVolumeCm3PerMol: number;
  /** Host molar mass M_B (g mol^-1). */
  readonly molarMassGPerMol: number;
  /** Electrode-electrolyte contact surface area S (cm^2). */
  readonly electrodeAreaCm2: number;
  /** Steady-state equilibrium open-circuit potential change DeltaE_s (V). */
  readonly deltaEsV: number;
  /** Total transient potential change during current pulse excluding iR drop DeltaE_tau (V). */
  readonly deltaETauV: number;
}

export interface ThinFilmGittFormulaInput {
  /** Galvanostatic current pulse duration tau (s). */
  readonly pulseDurationSec: number;
  /** Thin-film diffusion thickness L (cm). */
  readonly thicknessCm: number;
  /** Steady-state equilibrium open-circuit potential change DeltaE_s (V). */
  readonly deltaEsV: number;
  /** Total transient potential change during current pulse excluding iR drop DeltaE_tau (V). */
  readonly deltaETauV: number;
}

export interface SqrtTimeLinearityOptions {
  /** Optional [tMinSec, tMaxSec] time window for semi-infinite sqrt(t) linear regression. */
  readonly fitWindowSec?: readonly [number, number];
  /** Minimum R^2 required for valid linear E vs sqrt(t) behavior (defaults to 0.98). */
  readonly minRSquared?: number;
  /**
   * Exclude t = 0 points from sqrt(t) regression (defaults to true, because t = 0
   * in potentiostat logs is typically the pre-pulse OCV prior to instantaneous iR jump).
   */
  readonly excludeZeroTime?: boolean;
}

export interface SqrtTimeLinearityResult {
  /** OLS slope dE / d(sqrt(t)) in V s^(-1/2). */
  readonly slopeVPerSqrtSec: number;
  /** Extrapolated t -> 0+ post-iR potential intercept E(0+) in V. */
  readonly interceptPostIrV: number;
  /** Coefficient of determination R^2 in [0, 1]. */
  readonly rSquared: number;
  /** Root-mean-square voltage residual (V). */
  readonly rmseV: number;
  /** Standard error of the OLS slope (V s^(-1/2)), 0 when n <= 2. */
  readonly slopeStandardErrorVPerSqrtSec: number;
  /** True when rSquared >= minRSquaredThreshold. */
  readonly isLinear: boolean;
  readonly minRSquaredThreshold: number;
  readonly fittedPointCount: number;
  readonly windowStartSec: number;
  readonly windowEndSec: number;
}

export type GittQualityWarningCode =
  | "non_linear_sqrt_t_response"
  | "semi_infinite_condition_violated"
  | "polarity_mismatch_delta_es_delta_etau"
  | "two_phase_plateau_near_zero_delta_es"
  | "incomplete_ocv_relaxation";

export interface GittPulseInput {
  /** Optional 0-based or 1-based user label/index (preserved if provided). */
  readonly stepIndex?: number;
  /** Galvanostatic current pulse duration tau (s). */
  readonly pulseDurationSec: number;
  /** Optional open-circuit relaxation duration (s). */
  readonly relaxationDurationSec?: number;
  /**
   * Optional applied pulse current I (A).
   * Convention: positive (> 0) for anodic / charge, negative (< 0) for cathodic / discharge.
   */
  readonly currentA?: number;
  /** Optional explicit mid-step State of Charge in [0, 1]. */
  readonly soc?: number;
  /** Direct steady-state equilibrium potential change DeltaE_s = E_s,end - E_s,start (V). */
  readonly deltaEsV?: number;
  /** Direct iR-corrected pulse transient potential change DeltaE_tau = E(tau) - E(0+) (V). */
  readonly deltaETauV?: number;
  /** Rested open-circuit potential prior to current pulse E_s,start (V). */
  readonly steadyStateStartV?: number;
  /** Potential immediately after current turn-on iR jump E(0+) (V). */
  readonly pulseStartPostIrV?: number;
  /** Potential at end of current pulse t = tau just before current cut-off E(tau) (V). */
  readonly pulseEndV?: number;
  /** Rested open-circuit potential at end of relaxation E_s,end (V). */
  readonly steadyStateEndV?: number;
  /**
   * Optional unsigned magnitude of instantaneous ohmic drop |DeltaE_IR| (V),
   * used when `pulseStartPostIrV` is not explicitly provided.
   */
  readonly irDropMagnitudeV?: number;
  /** Optional time-resolved potential measurements recorded during the current pulse. */
  readonly pulseTransientPoints?: ReadonlyArray<GittTransientPoint>;
  /** Optional time-resolved potential measurements recorded during open-circuit relaxation. */
  readonly relaxationPoints?: ReadonlyArray<GittTransientPoint>;
}

export interface GittAnalysisOptions {
  /** Options forwarded to the E(t) vs sqrt(t) linearity regression. */
  readonly sqrtTimeOptions?: SqrtTimeLinearityOptions;
  /**
   * Strategy for determining DeltaE_tau when `pulseTransientPoints` are provided:
   * - `"auto"` (default): uses explicit `deltaETauV`, `pulseStartPostIrV`, or `irDropMagnitudeV`
   *   when supplied; otherwise uses `(dE / d(sqrt(t))) * sqrt(tau)` from the sqrt(t) fit
   *   so E(0+) is extrapolated free of instantaneous iR jump.
   * - `"endpoint"`: uses `E(tau) - E(0+)` (falling back to sqrt(t) intercept for E(0+) if needed).
   * - `"sqrt_t_slope"`: uses `(dE / d(sqrt(t))) * sqrt(tau)` from the linear sqrt(t) regression.
   */
  readonly transientExtractionMethod?: "auto" | "endpoint" | "sqrt_t_slope";
  /** Maximum Fourier number Fo = D * tau / L_eff^2 for semi-infinite validity (defaults to 0.3). */
  readonly maxFourierNumber?: number;
  /** Threshold |DeltaE_s| (V) below which a flat two-phase plateau warning is emitted (defaults to 1e-3 V). */
  readonly twoPhasePlateauThresholdV?: number;
  /** Maximum end-of-relaxation OCV drift rate (mV h^-1) before warning (defaults to 5.0 mV h^-1). */
  readonly maxRelaxationDriftMvPerHour?: number;
  /** Absolute temperature T (K) for Darken thermodynamic factor calculation (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Mobile ion charge number |z_A| (defaults to 1 for Li+/Na+/K+; 2 for Mg2+/Zn2+/Ca2+). */
  readonly ionValenceZ?: number;
}

export interface GittPulseStepResult {
  readonly stepIndex: number;
  readonly pulseDurationSec: number;
  /** Effective characteristic solid-state diffusion length L_eff (cm). */
  readonly characteristicLengthCm: number;
  /** Steady-state OCV step change DeltaE_s (V). */
  readonly deltaEsV: number;
  /** iR-free transient potential change during pulse DeltaE_tau (V). */
  readonly deltaETauV: number;
  /** Dimensionless ratio DeltaE_s / DeltaE_tau. */
  readonly voltageRatioEsToETau: number;
  /** Chemical diffusion coefficient D_ion (cm^2 s^-1). */
  readonly diffusivityCm2PerSec: number;
  /** Chemical diffusion coefficient D_ion in SI units (m^2 s^-1). */
  readonly diffusivityM2PerSec: number;
  /** Base-10 logarithm log10(D_ion / (cm^2 s^-1)), or null when D_ion === 0. */
  readonly log10DiffusivityCm2PerSec: number | null;
  /**
   * Exact derivative-slope diffusivity (4 * L_eff^2 / (pi * tau^2)) * (DeltaE_s / (dE/d(sqrt(t))))^2
   * in cm^2 s^-1 when `pulseTransientPoints` are provided, else null.
   */
  readonly slopeBasedDiffusivityCm2PerSec: number | null;
  /** Signed instantaneous ohmic + charge-transfer jump E(0+) - E_s,start (V), if resolvable. */
  readonly irDropV: number | null;
  /** Internal pulse iR resistance |DeltaE_IR| / |I| (Ohm), if current & iR jump are available. */
  readonly internalResistanceOhm: number | null;
  /** Area-specific iR resistance R_IR * S (Ohm cm^2), if area S is available. */
  readonly arealResistanceOhmCm2: number | null;
  readonly steadyStateStartV: number | null;
  readonly steadyStateEndV: number | null;
  readonly steadyStateMidV: number | null;
  /** Dimensionless diffusion Fourier number Fo = D_ion * tau / L_eff^2. */
  readonly fourierNumber: number;
  /** Characteristic full-penetration diffusion time L_eff^2 / D_ion (s), or null if D_ion === 0. */
  readonly characteristicDiffusionTimeSec: number | null;
  /** True when Fo <= maxFourierNumber (tau << L_eff^2 / D_ion). */
  readonly satisfiesSemiInfiniteCondition: boolean;
  /** E(t) vs sqrt(t) linearity regression result when `pulseTransientPoints` are provided. */
  readonly sqrtTimeLinearity: SqrtTimeLinearityResult | null;
  /** Final open-circuit relaxation tail drift rate |dE/dt| (mV h^-1) when `relaxationPoints` exist. */
  readonly relaxationEndDriftMvPerHour: number | null;
  readonly warnings: ReadonlyArray<GittQualityWarningCode>;
}

export interface MultiPulseGittStepResult extends GittPulseStepResult {
  /** Signed step charge passed I * tau / 3.6 (mAh), or null if currentA is omitted. */
  readonly stepChargeMah: number | null;
  /** Cumulative signed charge passed (mAh), or null if currentA is omitted. */
  readonly cumulativeChargeMah: number | null;
  /** Cumulative absolute gravimetric capacity titrated (mAh g^-1), if activeMassG & currentA exist. */
  readonly specificCapacityMahPerG: number | null;
  readonly socStart: number;
  readonly socMid: number;
  readonly socEnd: number;
  /** Mobile-ion stoichiometry delta in A_delta B at start of step, if initialStoichiometryDelta is given. */
  readonly stoichiometryStart: number | null;
  readonly stoichiometryMid: number | null;
  readonly stoichiometryEnd: number | null;
  readonly deltaStoichiometry: number | null;
  /** Coulometric titration curve slope DeltaE_s / Delta_delta (V), if stoichiometry is tracked. */
  readonly dEsDStoichiometryV: number | null;
  /**
   * Weppner-Huggins thermodynamic enhancement (Darken) factor
   * W = d(ln a_A) / d(ln c_A) = (|z_A| * F * delta_mid / (R * T)) * |DeltaE_s / Delta_delta|.
   */
  readonly thermodynamicFactorW: number | null;
  /** Self / jump component diffusivity D_J = D_ion / W (cm^2 s^-1), when W > 0 is available. */
  readonly componentDiffusivityCm2PerSec: number | null;
}

export interface MultiPulseGittTitrationInput {
  readonly geometry: GittGeometryConfig;
  readonly pulses: ReadonlyArray<GittPulseInput>;
  /**
   * Optional starting SOC in [0, 1].
   * Defaults to 0 for anodic/charging sweeps and 1 for cathodic/discharging sweeps.
   */
  readonly initialSoc?: number;
  /** Optional cell nominal capacity (mAh) used to normalize SOC steps. */
  readonly nominalCapacityMah?: number;
  /** Optional active-material nominal specific capacity (mAh g^-1) used with activeMassG to normalize SOC. */
  readonly nominalSpecificCapacityMahPerG?: number;
  /** Optional starting mobile-ion stoichiometry delta_0 in host formula A_delta B (e.g. 1.0 in LiCoO2). */
  readonly initialStoichiometryDelta?: number;
  /**
   * When true (default), negative/cathodic reduction current inserts mobile cations
   * (increasing delta), and positive/anodic oxidation current extracts cations (decreasing delta).
   */
  readonly stoichiometryInsertsOnNegativeCurrent?: boolean;
  readonly options?: GittAnalysisOptions;
}

export interface MultiPulseGittTitrationResult {
  readonly geometryMode: GittGeometryConfig["mode"];
  readonly characteristicLengthCm: number;
  readonly titrationPolarity: "charge" | "discharge" | "mixed";
  readonly stepCount: number;
  readonly validSemiInfiniteStepCount: number;
  readonly validSqrtLinearStepCount: number;
  readonly totalTitratedCapacityMah: number | null;
  readonly totalSpecificCapacityMahPerG: number | null;
  readonly arithmeticMeanDiffusivityCm2PerSec: number;
  /** Log-averaged geometric mean 10^(mean(log10(D_ion))) across positive-D steps (cm^2 s^-1). */
  readonly geometricMeanDiffusivityCm2PerSec: number | null;
  readonly meanLog10DiffusivityCm2PerSec: number | null;
  readonly minDiffusivityCm2PerSec: number;
  readonly maxDiffusivityCm2PerSec: number;
  readonly minDiffusivitySocMid: number;
  readonly maxDiffusivitySocMid: number;
  readonly meanInternalResistanceOhm: number | null;
  readonly steps: ReadonlyArray<MultiPulseGittStepResult>;
}

// ============================================================================
// Internal Validation & Geometry Helpers
// ============================================================================

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number (received ${String(value)}).`);
  }
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number (received ${String(value)}).`);
  }
}

interface ResolvedGeometry {
  readonly characteristicLengthCm: number;
  readonly electrodeAreaCm2: number | null;
  readonly activeMassG: number | null;
  readonly molarMassGPerMol: number | null;
}

/**
 * Resolves the effective 1D solid-state diffusion length L_eff (cm) for any GITT geometry:
 *  - `mass_molar_volume`: L_eff = (m_B * V_M) / (M_B * S)
 *  - `thin_film`:         L_eff = L
 *  - `spherical_particle`: L_eff = R_p / 3
 */
export function resolveGittCharacteristicLengthCm(geometry: GittGeometryConfig): number {
  return resolveGeometryDetails(geometry).characteristicLengthCm;
}

function resolveGeometryDetails(geometry: GittGeometryConfig): ResolvedGeometry {
  if (geometry.mode === "mass_molar_volume") {
    assertPositiveFinite(geometry.activeMassG, "activeMassG");
    assertPositiveFinite(geometry.molarMassGPerMol, "molarMassGPerMol");
    assertPositiveFinite(geometry.electrodeAreaCm2, "electrodeAreaCm2");

    let molarVolumeCm3PerMol: number;
    if (geometry.molarVolumeCm3PerMol !== undefined) {
      assertPositiveFinite(geometry.molarVolumeCm3PerMol, "molarVolumeCm3PerMol");
      molarVolumeCm3PerMol = geometry.molarVolumeCm3PerMol;
    } else if (geometry.crystalDensityGPerCm3 !== undefined) {
      assertPositiveFinite(geometry.crystalDensityGPerCm3, "crystalDensityGPerCm3");
      molarVolumeCm3PerMol = geometry.molarMassGPerMol / geometry.crystalDensityGPerCm3;
    } else {
      throw new Error(
        "mass_molar_volume geometry requires either molarVolumeCm3PerMol or crystalDensityGPerCm3.",
      );
    }

    const characteristicLengthCm =
      (geometry.activeMassG * molarVolumeCm3PerMol) /
      (geometry.molarMassGPerMol * geometry.electrodeAreaCm2);

    return {
      characteristicLengthCm,
      electrodeAreaCm2: geometry.electrodeAreaCm2,
      activeMassG: geometry.activeMassG,
      molarMassGPerMol: geometry.molarMassGPerMol,
    };
  }

  if (geometry.mode === "thin_film") {
    assertPositiveFinite(geometry.thicknessCm, "thicknessCm");
    if (geometry.electrodeAreaCm2 !== undefined) {
      assertPositiveFinite(geometry.electrodeAreaCm2, "electrodeAreaCm2");
    }
    if (geometry.activeMassG !== undefined) {
      assertPositiveFinite(geometry.activeMassG, "activeMassG");
    }
    if (geometry.molarMassGPerMol !== undefined) {
      assertPositiveFinite(geometry.molarMassGPerMol, "molarMassGPerMol");
    }
    return {
      characteristicLengthCm: geometry.thicknessCm,
      electrodeAreaCm2: geometry.electrodeAreaCm2 ?? null,
      activeMassG: geometry.activeMassG ?? null,
      molarMassGPerMol: geometry.molarMassGPerMol ?? null,
    };
  }

  assertPositiveFinite(geometry.particleRadiusCm, "particleRadiusCm");
  if (geometry.electrodeAreaCm2 !== undefined) {
    assertPositiveFinite(geometry.electrodeAreaCm2, "electrodeAreaCm2");
  }
  if (geometry.activeMassG !== undefined) {
    assertPositiveFinite(geometry.activeMassG, "activeMassG");
  }
  if (geometry.molarMassGPerMol !== undefined) {
    assertPositiveFinite(geometry.molarMassGPerMol, "molarMassGPerMol");
  }
  return {
    characteristicLengthCm: geometry.particleRadiusCm / 3,
    electrodeAreaCm2: geometry.electrodeAreaCm2 ?? null,
    activeMassG: geometry.activeMassG ?? null,
    molarMassGPerMol: geometry.molarMassGPerMol ?? null,
  };
}

// ============================================================================
// 1. Core Weppner-Huggins & Thin-Film L^2 Formula Functions
// ============================================================================

/**
 * Computes the chemical ion diffusion coefficient D_ion (cm^2 s^-1) from the
 * Weppner-Huggins galvanostatic pulse-relaxation equation:
 *
 *   D = (4 / (pi * tau)) * ((m_B * V_M) / (M_B * S))^2 * (DeltaE_s / DeltaE_tau)^2
 */
export function computeWeppnerHugginsDiffusivity(input: WeppnerHugginsFormulaInput): number {
  assertPositiveFinite(input.pulseDurationSec, "pulseDurationSec");
  assertPositiveFinite(input.activeMassG, "activeMassG");
  assertPositiveFinite(input.molarVolumeCm3PerMol, "molarVolumeCm3PerMol");
  assertPositiveFinite(input.molarMassGPerMol, "molarMassGPerMol");
  assertPositiveFinite(input.electrodeAreaCm2, "electrodeAreaCm2");
  assertFinite(input.deltaEsV, "deltaEsV");
  assertFinite(input.deltaETauV, "deltaETauV");

  if (Math.abs(input.deltaETauV) === 0) {
    throw new Error("deltaETauV must be non-zero to evaluate Weppner-Huggins diffusivity.");
  }

  const characteristicLengthCm =
    (input.activeMassG * input.molarVolumeCm3PerMol) /
    (input.molarMassGPerMol * input.electrodeAreaCm2);
  const voltageRatio = input.deltaEsV / input.deltaETauV;

  return (
    (4 / (Math.PI * input.pulseDurationSec)) *
    characteristicLengthCm *
    characteristicLengthCm *
    voltageRatio *
    voltageRatio
  );
}

/**
 * Computes the planar thin-film chemical ion diffusion coefficient D_ion (cm^2 s^-1)
 * using the L^2 Weppner-Huggins variant:
 *
 *   D = (4 * L^2 / (pi * tau)) * (DeltaE_s / DeltaE_tau)^2
 */
export function computeThinFilmGittDiffusivity(input: ThinFilmGittFormulaInput): number {
  assertPositiveFinite(input.pulseDurationSec, "pulseDurationSec");
  assertPositiveFinite(input.thicknessCm, "thicknessCm");
  assertFinite(input.deltaEsV, "deltaEsV");
  assertFinite(input.deltaETauV, "deltaETauV");

  if (Math.abs(input.deltaETauV) === 0) {
    throw new Error("deltaETauV must be non-zero to evaluate thin-film GITT diffusivity.");
  }

  const voltageRatio = input.deltaEsV / input.deltaETauV;
  return (
    ((4 * input.thicknessCm * input.thicknessCm) / (Math.PI * input.pulseDurationSec)) *
    voltageRatio *
    voltageRatio
  );
}

// ============================================================================
// 2. Semi-Infinite E(t) vs sqrt(t) Linearity Checker
// ============================================================================

/**
 * Evaluates ordinary-least-squares linearity of transient pulse potential E(t)
 * against sqrt(t) to verify the Weppner-Huggins semi-infinite diffusion regime
 * (tau << L^2 / D) and extrapolate the iR-free post-jump potential E(0+).
 */
export function evaluateSqrtTimeLinearity(
  points: ReadonlyArray<GittTransientPoint>,
  options: SqrtTimeLinearityOptions = {},
): SqrtTimeLinearityResult {
  const minRSquaredThreshold = options.minRSquared ?? DEFAULT_MIN_SQRT_T_R_SQUARED;
  if (!Number.isFinite(minRSquaredThreshold) || minRSquaredThreshold < 0 || minRSquaredThreshold > 1) {
    throw new Error("minRSquared must be a finite number in [0, 1].");
  }
  const excludeZeroTime = options.excludeZeroTime ?? true;

  let tMinWindow = -Infinity;
  let tMaxWindow = Infinity;
  if (options.fitWindowSec !== undefined) {
    const [wStart, wEnd] = options.fitWindowSec;
    assertFinite(wStart, "fitWindowSec[0]");
    assertFinite(wEnd, "fitWindowSec[1]");
    if (wStart < 0 || wEnd <= wStart) {
      throw new Error("fitWindowSec must satisfy 0 <= tMin < tMax.");
    }
    tMinWindow = wStart;
    tMaxWindow = wEnd;
  }

  const filtered = points
    .filter((pt) => {
      if (!Number.isFinite(pt.timeSec) || !Number.isFinite(pt.potentialV)) {
        return false;
      }
      if (excludeZeroTime ? pt.timeSec <= 0 : pt.timeSec < 0) {
        return false;
      }
      return pt.timeSec >= tMinWindow && pt.timeSec <= tMaxWindow;
    })
    .slice()
    .sort((a, b) => a.timeSec - b.timeSec);

  const n = filtered.length;
  if (n < 2) {
    throw new Error(
      "E(t) vs sqrt(t) linear regression requires at least 2 valid transient points in the fitting window.",
    );
  }

  const xs = new Array<number>(n);
  const ys = new Array<number>(n);
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    const sqrtT = Math.sqrt(filtered[i].timeSec);
    xs[i] = sqrtT;
    ys[i] = filtered[i].potentialV;
    sumX += sqrtT;
    sumY += filtered[i].potentialV;
  }

  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  if (sxx <= 0) {
    throw new Error("E(t) vs sqrt(t) regression requires at least 2 distinct pulse timestamps.");
  }

  const slopeVPerSqrtSec = sxy / sxx;
  const interceptPostIrV = meanY - slopeVPerSqrtSec * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = ys[i] - (interceptPostIrV + slopeVPerSqrtSec * xs[i]);
    ssRes += residual * residual;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1e-24 ? 1 : 0;
  const rmseV = Math.sqrt(ssRes / n);
  const slopeStandardErrorVPerSqrtSec =
    n > 2 ? Math.sqrt(Math.max(0, ssRes / (n - 2)) / sxx) : 0;

  return {
    slopeVPerSqrtSec,
    interceptPostIrV,
    rSquared,
    rmseV,
    slopeStandardErrorVPerSqrtSec,
    isLinear: rSquared >= minRSquaredThreshold,
    minRSquaredThreshold,
    fittedPointCount: n,
    windowStartSec: filtered[0].timeSec,
    windowEndSec: filtered[n - 1].timeSec,
  };
}

// ============================================================================
// 3. Single-Pulse GITT Analyzer
// ============================================================================

function computeRelaxationTailDriftMvPerHour(
  relaxationPoints: ReadonlyArray<GittTransientPoint>,
): { readonly finalPotentialV: number; readonly driftMvPerHour: number | null } {
  const valid = relaxationPoints
    .filter((pt) => Number.isFinite(pt.timeSec) && Number.isFinite(pt.potentialV) && pt.timeSec >= 0)
    .slice()
    .sort((a, b) => a.timeSec - b.timeSec);

  if (valid.length === 0) {
    throw new Error("relaxationPoints must contain at least 1 valid finite point when provided.");
  }

  const finalPotentialV = valid[valid.length - 1].potentialV;
  if (valid.length < 2) {
    return { finalPotentialV, driftMvPerHour: null };
  }

  const tStart = valid[0].timeSec;
  const tEnd = valid[valid.length - 1].timeSec;
  if (tEnd <= tStart) {
    return { finalPotentialV, driftMvPerHour: null };
  }

  // Fit OLS slope dE/dt over the final 20% of the relaxation span (minimum 2 tail points).
  const tailCutoff = tStart + 0.8 * (tEnd - tStart);
  let tail = valid.filter((pt) => pt.timeSec >= tailCutoff);
  if (tail.length < 2) {
    tail = valid.slice(-2);
  }

  let sumT = 0;
  let sumE = 0;
  for (const pt of tail) {
    sumT += pt.timeSec;
    sumE += pt.potentialV;
  }
  const meanT = sumT / tail.length;
  const meanE = sumE / tail.length;
  let stt = 0;
  let ste = 0;
  for (const pt of tail) {
    const dt = pt.timeSec - meanT;
    stt += dt * dt;
    ste += dt * (pt.potentialV - meanE);
  }
  if (stt <= 0) {
    return { finalPotentialV, driftMvPerHour: null };
  }

  const slopeVPerSec = ste / stt;
  const driftMvPerHour = Math.abs(slopeVPerSec) * 3.6e6;
  return { finalPotentialV, driftMvPerHour };
}

function findPulseEndpointPotential(
  points: ReadonlyArray<GittTransientPoint>,
  pulseDurationSec: number,
): number {
  const valid = points
    .filter((pt) => Number.isFinite(pt.timeSec) && Number.isFinite(pt.potentialV) && pt.timeSec > 0)
    .slice()
    .sort((a, b) => a.timeSec - b.timeSec);

  if (valid.length === 0) {
    throw new Error("pulseTransientPoints must contain positive-time observations.");
  }

  let best = valid[valid.length - 1];
  let bestDist = Math.abs(best.timeSec - pulseDurationSec);
  for (const pt of valid) {
    const dist = Math.abs(pt.timeSec - pulseDurationSec);
    if (dist <= bestDist) {
      best = pt;
      bestDist = dist;
    }
  }
  return best.potentialV;
}

/**
 * Analyzes a single GITT galvanostatic pulse + open-circuit relaxation step,
 * supporting direct (DeltaE_s, DeltaE_tau) scalars, boundary potentials with iR drop
 * compensation, or full transient pulse/relaxation curves.
 */
export function analyzeGittPulseStep(
  pulse: GittPulseInput,
  geometry: GittGeometryConfig,
  options: GittAnalysisOptions = {},
): GittPulseStepResult {
  assertPositiveFinite(pulse.pulseDurationSec, "pulseDurationSec");
  const geo = resolveGeometryDetails(geometry);
  const characteristicLengthCm = geo.characteristicLengthCm;

  const maxFourierNumber = options.maxFourierNumber ?? DEFAULT_MAX_FOURIER_NUMBER;
  assertPositiveFinite(maxFourierNumber, "maxFourierNumber");
  const twoPhasePlateauThresholdV =
    options.twoPhasePlateauThresholdV ?? DEFAULT_TWO_PHASE_PLATEAU_THRESHOLD_V;
  const maxRelaxationDriftMvPerHour =
    options.maxRelaxationDriftMvPerHour ?? DEFAULT_MAX_RELAXATION_DRIFT_MV_PER_HOUR;
  const extractionMethod = options.transientExtractionMethod ?? "auto";

  // 1. Optional relaxation curve processing
  let relaxationEndDriftMvPerHour: number | null = null;
  let steadyStateEndV: number | null = pulse.steadyStateEndV ?? null;
  if (steadyStateEndV !== null) {
    assertFinite(steadyStateEndV, "steadyStateEndV");
  }
  if (pulse.relaxationPoints !== undefined && pulse.relaxationPoints.length > 0) {
    const relaxSummary = computeRelaxationTailDriftMvPerHour(pulse.relaxationPoints);
    relaxationEndDriftMvPerHour = relaxSummary.driftMvPerHour;
    if (steadyStateEndV === null) {
      steadyStateEndV = relaxSummary.finalPotentialV;
    }
  }

  // 2. Optional pre-pulse steady-state OCV (can also come from t === 0 in pulseTransientPoints)
  let steadyStateStartV: number | null = pulse.steadyStateStartV ?? null;
  if (steadyStateStartV !== null) {
    assertFinite(steadyStateStartV, "steadyStateStartV");
  } else if (pulse.pulseTransientPoints !== undefined) {
    const tZeroPt = pulse.pulseTransientPoints.find(
      (pt) => pt.timeSec === 0 && Number.isFinite(pt.potentialV),
    );
    if (tZeroPt !== undefined) {
      steadyStateStartV = tZeroPt.potentialV;
    }
  }

  // 3. Optional E(t) vs sqrt(t) linear regression
  let sqrtTimeLinearity: SqrtTimeLinearityResult | null = null;
  if (pulse.pulseTransientPoints !== undefined && pulse.pulseTransientPoints.length > 0) {
    sqrtTimeLinearity = evaluateSqrtTimeLinearity(
      pulse.pulseTransientPoints,
      options.sqrtTimeOptions,
    );
  }

  // 4. Resolve DeltaE_s
  let deltaEsV: number;
  if (pulse.deltaEsV !== undefined) {
    assertFinite(pulse.deltaEsV, "deltaEsV");
    deltaEsV = pulse.deltaEsV;
  } else if (steadyStateStartV !== null && steadyStateEndV !== null) {
    deltaEsV = steadyStateEndV - steadyStateStartV;
  } else {
    throw new Error(
      "GITT step requires either deltaEsV or both steadyStateStartV and steadyStateEndV (or relaxationPoints).",
    );
  }

  // 5. Resolve post-iR start potential E(0+), endpoint E(tau), iR drop, and DeltaE_tau
  let pulseEndV: number | null = pulse.pulseEndV ?? null;
  if (pulseEndV !== null) {
    assertFinite(pulseEndV, "pulseEndV");
  } else if (pulse.pulseTransientPoints !== undefined && pulse.pulseTransientPoints.length > 0) {
    pulseEndV = findPulseEndpointPotential(pulse.pulseTransientPoints, pulse.pulseDurationSec);
  }

  let pulseStartPostIrV: number | null = pulse.pulseStartPostIrV ?? null;
  if (pulseStartPostIrV !== null) {
    assertFinite(pulseStartPostIrV, "pulseStartPostIrV");
  } else if (pulse.irDropMagnitudeV !== undefined && steadyStateStartV !== null) {
    assertFinite(pulse.irDropMagnitudeV, "irDropMagnitudeV");
    if (pulse.irDropMagnitudeV < 0) {
      throw new Error("irDropMagnitudeV must be non-negative.");
    }
    const directionSign =
      pulse.currentA !== undefined && pulse.currentA !== 0
        ? Math.sign(pulse.currentA)
        : pulseEndV !== null && pulseEndV !== steadyStateStartV
          ? Math.sign(pulseEndV - steadyStateStartV)
          : deltaEsV !== 0
            ? Math.sign(deltaEsV)
            : 1;
    pulseStartPostIrV = steadyStateStartV + directionSign * pulse.irDropMagnitudeV;
  }

  const effectivePostIrV =
    pulseStartPostIrV ?? (sqrtTimeLinearity !== null ? sqrtTimeLinearity.interceptPostIrV : null);

  let irDropV: number | null = null;
  if (effectivePostIrV !== null && steadyStateStartV !== null) {
    irDropV = effectivePostIrV - steadyStateStartV;
  } else if (pulse.irDropMagnitudeV !== undefined) {
    assertFinite(pulse.irDropMagnitudeV, "irDropMagnitudeV");
    const sign =
      pulse.currentA !== undefined && pulse.currentA !== 0
        ? Math.sign(pulse.currentA)
        : Math.sign(deltaEsV) || 1;
    irDropV = sign * Math.abs(pulse.irDropMagnitudeV);
  }

  let deltaETauV: number;
  if (extractionMethod === "sqrt_t_slope") {
    if (sqrtTimeLinearity === null) {
      throw new Error('transientExtractionMethod "sqrt_t_slope" requires pulseTransientPoints.');
    }
    deltaETauV = sqrtTimeLinearity.slopeVPerSqrtSec * Math.sqrt(pulse.pulseDurationSec);
  } else if (pulse.deltaETauV !== undefined) {
    assertFinite(pulse.deltaETauV, "deltaETauV");
    deltaETauV = pulse.deltaETauV;
  } else if (extractionMethod === "endpoint") {
    if (pulseEndV === null || effectivePostIrV === null) {
      throw new Error(
        'transientExtractionMethod "endpoint" requires pulseEndV and pulseStartPostIrV (or pulseTransientPoints).',
      );
    }
    deltaETauV = pulseEndV - effectivePostIrV;
  } else {
    // "auto": prefer explicit post-iR boundary potentials if supplied; otherwise use sqrt(t) slope
    if (pulseStartPostIrV !== null && pulseEndV !== null) {
      deltaETauV = pulseEndV - pulseStartPostIrV;
    } else if (sqrtTimeLinearity !== null) {
      deltaETauV = sqrtTimeLinearity.slopeVPerSqrtSec * Math.sqrt(pulse.pulseDurationSec);
    } else if (pulseEndV !== null && effectivePostIrV !== null) {
      deltaETauV = pulseEndV - effectivePostIrV;
    } else {
      throw new Error(
        "GITT step requires deltaETauV, (pulseStartPostIrV + pulseEndV), (steadyStateStartV + irDropMagnitudeV + pulseEndV), or pulseTransientPoints.",
      );
    }
  }

  if (Math.abs(deltaETauV) === 0) {
    throw new Error("Resolved deltaETauV is zero; cannot divide by zero in Weppner-Huggins equation.");
  }

  // 6. Compute Weppner-Huggins chemical diffusion coefficient D_ion
  const voltageRatioEsToETau = deltaEsV / deltaETauV;
  const diffusivityCm2PerSec =
    ((4 * characteristicLengthCm * characteristicLengthCm) /
      (Math.PI * pulse.pulseDurationSec)) *
    voltageRatioEsToETau *
    voltageRatioEsToETau;
  const diffusivityM2PerSec = diffusivityCm2PerSec * 1.0e-4;
  const log10DiffusivityCm2PerSec =
    diffusivityCm2PerSec > 0 ? Math.log10(diffusivityCm2PerSec) : null;

  let slopeBasedDiffusivityCm2PerSec: number | null = null;
  if (sqrtTimeLinearity !== null && Math.abs(sqrtTimeLinearity.slopeVPerSqrtSec) > 0) {
    const ratioToSlope = deltaEsV / sqrtTimeLinearity.slopeVPerSqrtSec;
    slopeBasedDiffusivityCm2PerSec =
      ((4 * characteristicLengthCm * characteristicLengthCm) /
        (Math.PI * pulse.pulseDurationSec * pulse.pulseDurationSec)) *
      ratioToSlope *
      ratioToSlope;
  }

  // 7. Internal resistance & semi-infinite Fourier criterion
  let internalResistanceOhm: number | null = null;
  let arealResistanceOhmCm2: number | null = null;
  if (
    irDropV !== null &&
    pulse.currentA !== undefined &&
    Number.isFinite(pulse.currentA) &&
    Math.abs(pulse.currentA) > 0
  ) {
    internalResistanceOhm = Math.abs(irDropV) / Math.abs(pulse.currentA);
    if (geo.electrodeAreaCm2 !== null) {
      arealResistanceOhmCm2 = internalResistanceOhm * geo.electrodeAreaCm2;
    }
  }

  const fourierNumber =
    (diffusivityCm2PerSec * pulse.pulseDurationSec) /
    (characteristicLengthCm * characteristicLengthCm);
  const characteristicDiffusionTimeSec =
    diffusivityCm2PerSec > 0
      ? (characteristicLengthCm * characteristicLengthCm) / diffusivityCm2PerSec
      : null;
  const satisfiesSemiInfiniteCondition = fourierNumber <= maxFourierNumber;

  const steadyStateMidV =
    steadyStateStartV !== null && steadyStateEndV !== null
      ? 0.5 * (steadyStateStartV + steadyStateEndV)
      : steadyStateEndV ?? steadyStateStartV;

  // 8. Quality warnings
  const warnings: GittQualityWarningCode[] = [];
  if (sqrtTimeLinearity !== null && !sqrtTimeLinearity.isLinear) {
    warnings.push("non_linear_sqrt_t_response");
  }
  if (!satisfiesSemiInfiniteCondition) {
    warnings.push("semi_infinite_condition_violated");
  }
  if (deltaEsV * deltaETauV < 0) {
    warnings.push("polarity_mismatch_delta_es_delta_etau");
  }
  if (Math.abs(deltaEsV) < twoPhasePlateauThresholdV) {
    warnings.push("two_phase_plateau_near_zero_delta_es");
  }
  if (
    relaxationEndDriftMvPerHour !== null &&
    relaxationEndDriftMvPerHour > maxRelaxationDriftMvPerHour
  ) {
    warnings.push("incomplete_ocv_relaxation");
  }

  return {
    stepIndex: pulse.stepIndex ?? 0,
    pulseDurationSec: pulse.pulseDurationSec,
    characteristicLengthCm,
    deltaEsV,
    deltaETauV,
    voltageRatioEsToETau,
    diffusivityCm2PerSec,
    diffusivityM2PerSec,
    log10DiffusivityCm2PerSec,
    slopeBasedDiffusivityCm2PerSec,
    irDropV,
    internalResistanceOhm,
    arealResistanceOhmCm2,
    steadyStateStartV,
    steadyStateEndV,
    steadyStateMidV,
    fourierNumber,
    characteristicDiffusionTimeSec,
    satisfiesSemiInfiniteCondition,
    sqrtTimeLinearity,
    relaxationEndDriftMvPerHour,
    warnings,
  };
}

// ============================================================================
// 4. Multi-Pulse SOC & Stoichiometry GITT Titration Engine
// ============================================================================

function clampSoc(soc: number): number {
  return Math.max(0, Math.min(1, soc));
}

/**
 * Evaluates a complete multi-pulse GITT titration across State-of-Charge (SOC)
 * and mobile-ion stoichiometry steps, tracking step-resolved D_ion(SOC), sqrt(t) R^2,
 * semi-infinite Fourier validity, internal iR resistance, Darken thermodynamic factor W,
 * and log-mean / min / max diffusivity statistics.
 */
export function analyzeMultiPulseGittTitration(
  input: MultiPulseGittTitrationInput,
): MultiPulseGittTitrationResult {
  if (input.pulses.length === 0) {
    throw new Error("analyzeMultiPulseGittTitration requires at least 1 GITT pulse step.");
  }

  const geo = resolveGeometryDetails(input.geometry);
  const options = input.options ?? {};
  const temperatureK = options.temperatureK ?? DEFAULT_GITT_TEMPERATURE_K;
  assertPositiveFinite(temperatureK, "temperatureK");
  const ionValenceZ = options.ionValenceZ ?? 1;
  assertPositiveFinite(ionValenceZ, "ionValenceZ");
  const insertsOnNegativeCurrent = input.stoichiometryInsertsOnNegativeCurrent ?? true;

  if (input.initialSoc !== undefined) {
    assertFinite(input.initialSoc, "initialSoc");
    if (input.initialSoc < 0 || input.initialSoc > 1) {
      throw new Error("initialSoc must be within [0, 1].");
    }
  }

  const baseSteps = input.pulses.map((pulse, idx) => {
    const evaluated = analyzeGittPulseStep(pulse, input.geometry, options);
    return {
      pulse,
      evaluated: {
        ...evaluated,
        stepIndex: pulse.stepIndex ?? idx + 1,
      },
    };
  });

  // Check whether currentA is available across all pulses for exact Coulometric SOC integration
  const allHaveCurrent = input.pulses.every(
    (p) => p.currentA !== undefined && Number.isFinite(p.currentA),
  );

  let totalPositiveDurationOrCharge = 0;
  let totalNegativeDurationOrCharge = 0;
  let totalAbsChargeMah = 0;
  let totalDurationSec = 0;

  for (let i = 0; i < baseSteps.length; i += 1) {
    const p = baseSteps[i].pulse;
    const stepEval = baseSteps[i].evaluated;
    totalDurationSec += p.pulseDurationSec;
    if (allHaveCurrent && p.currentA !== undefined) {
      const qMah = (p.currentA * p.pulseDurationSec) / 3.6;
      totalAbsChargeMah += Math.abs(qMah);
      if (qMah > 0) totalPositiveDurationOrCharge += qMah;
      if (qMah < 0) totalNegativeDurationOrCharge += Math.abs(qMah);
    } else {
      if (stepEval.deltaEsV > 0 || stepEval.deltaETauV > 0) {
        totalPositiveDurationOrCharge += p.pulseDurationSec;
      } else if (stepEval.deltaEsV < 0 || stepEval.deltaETauV < 0) {
        totalNegativeDurationOrCharge += p.pulseDurationSec;
      }
    }
  }

  const titrationPolarity: "charge" | "discharge" | "mixed" =
    totalPositiveDurationOrCharge > 0 && totalNegativeDurationOrCharge > 0
      ? "mixed"
      : totalNegativeDurationOrCharge > 0
        ? "discharge"
        : "charge";

  let nominalCapacityMah: number | null = null;
  if (input.nominalCapacityMah !== undefined) {
    assertPositiveFinite(input.nominalCapacityMah, "nominalCapacityMah");
    nominalCapacityMah = input.nominalCapacityMah;
  } else if (input.nominalSpecificCapacityMahPerG !== undefined && geo.activeMassG !== null) {
    assertPositiveFinite(
      input.nominalSpecificCapacityMahPerG,
      "nominalSpecificCapacityMahPerG",
    );
    nominalCapacityMah = input.nominalSpecificCapacityMahPerG * geo.activeMassG;
  } else if (allHaveCurrent && totalAbsChargeMah > 0) {
    nominalCapacityMah = totalAbsChargeMah;
  }

  const initialSoc =
    input.initialSoc ?? (titrationPolarity === "discharge" ? 1.0 : 0.0);

  let runningSoc = initialSoc;
  let runningChargeMah = 0;
  let runningAbsChargeMah = 0;
  let runningStoichiometry: number | null =
    input.initialStoichiometryDelta !== undefined ? input.initialStoichiometryDelta : null;
  if (runningStoichiometry !== null) {
    assertFinite(runningStoichiometry, "initialStoichiometryDelta");
  }

  const hostMoles =
    geo.activeMassG !== null && geo.molarMassGPerMol !== null
      ? geo.activeMassG / geo.molarMassGPerMol
      : null;

  const steps: MultiPulseGittStepResult[] = [];

  for (let i = 0; i < baseSteps.length; i += 1) {
    const { pulse, evaluated } = baseSteps[i];

    let stepChargeMah: number | null = null;
    let cumulativeChargeMah: number | null = null;
    let specificCapacityMahPerG: number | null = null;

    if (pulse.currentA !== undefined && Number.isFinite(pulse.currentA)) {
      stepChargeMah = (pulse.currentA * pulse.pulseDurationSec) / 3.6;
      runningChargeMah += stepChargeMah;
      runningAbsChargeMah += Math.abs(stepChargeMah);
      cumulativeChargeMah = runningChargeMah;
      if (geo.activeMassG !== null) {
        specificCapacityMahPerG = runningAbsChargeMah / geo.activeMassG;
      }
    }

    let deltaSoc: number;
    if (stepChargeMah !== null && nominalCapacityMah !== null && nominalCapacityMah > 0) {
      deltaSoc = stepChargeMah / nominalCapacityMah;
    } else {
      const stepSign =
        evaluated.deltaEsV !== 0
          ? Math.sign(evaluated.deltaEsV)
          : evaluated.deltaETauV !== 0
            ? Math.sign(evaluated.deltaETauV)
            : titrationPolarity === "discharge"
              ? -1
              : 1;
      deltaSoc = (stepSign * pulse.pulseDurationSec) / totalDurationSec;
    }

    const socStart = clampSoc(runningSoc);
    const socEnd = clampSoc(runningSoc + deltaSoc);
    const socMid =
      pulse.soc !== undefined
        ? clampSoc(pulse.soc)
        : clampSoc(0.5 * (socStart + socEnd));
    runningSoc = socEnd;

    // Stoichiometry & Darken thermodynamic enhancement factor W
    let stoichiometryStart: number | null = null;
    let stoichiometryMid: number | null = null;
    let stoichiometryEnd: number | null = null;
    let deltaStoichiometry: number | null = null;
    let dEsDStoichiometryV: number | null = null;
    let thermodynamicFactorW: number | null = null;
    let componentDiffusivityCm2PerSec: number | null = null;

    if (
      hostMoles !== null &&
      pulse.currentA !== undefined &&
      Number.isFinite(pulse.currentA)
    ) {
      const molesIonTransferred =
        (pulse.currentA * pulse.pulseDurationSec) /
        (ionValenceZ * FARADAY_CONSTANT_C_PER_MOL);
      deltaStoichiometry =
        ((insertsOnNegativeCurrent ? -1 : 1) * molesIonTransferred) / hostMoles;

      if (Math.abs(deltaStoichiometry) > 0) {
        dEsDStoichiometryV = evaluated.deltaEsV / deltaStoichiometry;
      }

      if (runningStoichiometry !== null) {
        stoichiometryStart = runningStoichiometry;
        stoichiometryEnd = runningStoichiometry + deltaStoichiometry;
        stoichiometryMid = 0.5 * (stoichiometryStart + stoichiometryEnd);
        runningStoichiometry = stoichiometryEnd;

        if (
          dEsDStoichiometryV !== null &&
          stoichiometryMid > 0 &&
          Math.abs(dEsDStoichiometryV) > 0
        ) {
          thermodynamicFactorW =
            ((ionValenceZ * FARADAY_CONSTANT_C_PER_MOL * stoichiometryMid) /
              (GAS_CONSTANT_J_PER_MOL_K * temperatureK)) *
            Math.abs(dEsDStoichiometryV);

          if (thermodynamicFactorW > 0) {
            componentDiffusivityCm2PerSec =
              evaluated.diffusivityCm2PerSec / thermodynamicFactorW;
          }
        }
      }
    }

    steps.push({
      ...evaluated,
      stepChargeMah,
      cumulativeChargeMah,
      specificCapacityMahPerG,
      socStart,
      socMid,
      socEnd,
      stoichiometryStart,
      stoichiometryMid,
      stoichiometryEnd,
      deltaStoichiometry,
      dEsDStoichiometryV,
      thermodynamicFactorW,
      componentDiffusivityCm2PerSec,
    });
  }

  // Aggregate summary statistics
  let sumD = 0;
  let sumLog10D = 0;
  let positiveDCount = 0;
  let minD = Infinity;
  let maxD = -Infinity;
  let minDSocMid = steps[0].socMid;
  let maxDSocMid = steps[0].socMid;
  let validSemiInfiniteStepCount = 0;
  let validSqrtLinearStepCount = 0;
  let sumResistance = 0;
  let resistanceCount = 0;

  for (const step of steps) {
    const d = step.diffusivityCm2PerSec;
    sumD += d;
    if (step.log10DiffusivityCm2PerSec !== null) {
      sumLog10D += step.log10DiffusivityCm2PerSec;
      positiveDCount += 1;
    }
    if (d < minD) {
      minD = d;
      minDSocMid = step.socMid;
    }
    if (d > maxD) {
      maxD = d;
      maxDSocMid = step.socMid;
    }
    if (step.satisfiesSemiInfiniteCondition) {
      validSemiInfiniteStepCount += 1;
    }
    if (step.sqrtTimeLinearity === null || step.sqrtTimeLinearity.isLinear) {
      validSqrtLinearStepCount += 1;
    }
    if (step.internalResistanceOhm !== null) {
      sumResistance += step.internalResistanceOhm;
      resistanceCount += 1;
    }
  }

  const arithmeticMeanDiffusivityCm2PerSec = sumD / steps.length;
  const meanLog10DiffusivityCm2PerSec =
    positiveDCount > 0 ? sumLog10D / positiveDCount : null;
  const geometricMeanDiffusivityCm2PerSec =
    meanLog10DiffusivityCm2PerSec !== null
      ? Math.pow(10, meanLog10DiffusivityCm2PerSec)
      : null;

  const totalTitratedCapacityMah = allHaveCurrent ? totalAbsChargeMah : null;
  const totalSpecificCapacityMahPerG =
    totalTitratedCapacityMah !== null && geo.activeMassG !== null
      ? totalTitratedCapacityMah / geo.activeMassG
      : null;

  return {
    geometryMode: input.geometry.mode,
    characteristicLengthCm: geo.characteristicLengthCm,
    titrationPolarity,
    stepCount: steps.length,
    validSemiInfiniteStepCount,
    validSqrtLinearStepCount,
    totalTitratedCapacityMah,
    totalSpecificCapacityMahPerG,
    arithmeticMeanDiffusivityCm2PerSec,
    geometricMeanDiffusivityCm2PerSec,
    meanLog10DiffusivityCm2PerSec,
    minDiffusivityCm2PerSec: minD,
    maxDiffusivityCm2PerSec: maxD,
    minDiffusivitySocMid: minDSocMid,
    maxDiffusivitySocMid: maxDSocMid,
    meanInternalResistanceOhm:
      resistanceCount > 0 ? sumResistance / resistanceCount : null,
    steps,
  };
}
