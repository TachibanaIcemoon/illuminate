/**
 * Solid / Polymer Electrolyte Ionic Conductivity (mS/cm), Bruce-Vincent Li+
 * Transference Number (t+), and Arrhenius & Vogel-Tammann-Fulcher (VTF) Fitter.
 *
 * Implements:
 * 1. Bulk ionic conductivity from EIS bulk resistance and cell geometry:
 *      sigma = L / (R_b * A)
 * 2. Evans-Vincent-Bruce (Bruce-Vincent) steady-state DC polarization + EIS
 *    cation transference number in symmetric Li | Electrolyte | Li cells:
 *      t_+ = [I_ss * (DeltaV - I_0 * R_0)] / [I_0 * (DeltaV - I_ss * R_ss)]
 * 3. Temperature-dependent ionic transport regression in log-conductivity space:
 *    - Arrhenius: sigma(T) = A * T^m * exp(-E_a / (R * T))  (default m = 0)
 *    - Glassy VTF: sigma(T) = A * T^(-1/2) * exp(-B / (R * (T - T_0)))
 *      solved globally via Golub-Pereyra Variable Projection + Golden-Section
 *      search + damped Levenberg-Marquardt refinement.
 */

export const ELECTROLYTE_CONSTANTS = {
  /** Universal molar gas constant R in J/(mol*K) (CODATA 2018 exact). */
  GAS_CONSTANT_R: 8.31446261815324,
  /** Faraday constant F = N_A * e in C/mol = J/(mol*eV) (CODATA 2018 exact). */
  FARADAY_CONSTANT_F: 96485.33212331002,
  /** Boltzmann constant k_B in J/K (CODATA 2018 exact). */
  BOLTZMANN_CONSTANT_KB: 1.380649e-23,
  /** Elementary charge e in C (CODATA 2018 exact). */
  ELEMENTARY_CHARGE_E: 1.602176634e-19,
  /** Ice point offset in K (T_K = T_C + 273.15). */
  ZERO_CELSIUS_KELVIN: 273.15,
} as const;

export type ConductivityUnit = 'S/cm' | 'mS/cm';

// ============================================================================
// 1. Bulk Ionic Conductivity: sigma = L / (R_b * A)
// ============================================================================

export interface IonicConductivityInput {
  /** Bulk electrolyte resistance R_b from high/mid-frequency EIS intercept (Ohm, > 0). */
  bulkResistanceOhm: number;
  /** Membrane or pellet thickness L in cm (provide exactly one thickness field). */
  thicknessCm?: number;
  /** Membrane or pellet thickness L in mm (1 mm = 0.1 cm). */
  thicknessMm?: number;
  /** Membrane or pellet thickness L in um (1 um = 1e-4 cm). */
  thicknessUm?: number;
  /** Active electrode cross-sectional area A in cm^2 (provide exactly one area/diameter field). */
  areaCm2?: number;
  /** Circular electrode/pellet diameter in cm (A = pi * (d / 2)^2). */
  diameterCm?: number;
  /** Circular electrode/pellet diameter in mm (1 mm = 0.1 cm). */
  diameterMm?: number;
}

export interface IonicConductivityResult {
  /** Ionic conductivity sigma in S/cm: L_cm / (R_b * A_cm2). */
  sigmaSPerCm: number;
  /** Ionic conductivity sigma in mS/cm: 1000 * sigmaSPerCm. */
  sigmaMsPerCm: number;
  /** Ionic conductivity sigma in S/m: 100 * sigmaSPerCm. */
  sigmaSPerM: number;
  /** Base-10 logarithm of conductivity in S/cm: log10(sigma [S/cm]). */
  log10SigmaSPerCm: number;
  /** Base-10 logarithm of conductivity in mS/cm: log10(sigma [mS/cm]). */
  log10SigmaMsPerCm: number;
  /** Resolved electrolyte thickness L in cm. */
  thicknessCm: number;
  /** Resolved electrode cross-sectional area A in cm^2. */
  areaCm2: number;
  /** Bulk electrolyte resistance R_b in Ohm. */
  bulkResistanceOhm: number;
  /** Bulk conductance G = 1 / R_b in S. */
  conductanceSiemens: number;
  /** Geometric cell constant K_cell = L / A in cm^-1. */
  cellConstantPerCm: number;
  /** Area-specific resistance ASR = R_b * A in Ohm*cm^2. */
  areaSpecificResistanceOhmCm2: number;
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a finite positive number (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a finite non-negative number (received ${String(value)}).`);
  }
}

function resolveThicknessCm(input: Pick<IonicConductivityInput, 'thicknessCm' | 'thicknessMm' | 'thicknessUm'>): number {
  const providedCount =
    (input.thicknessCm !== undefined ? 1 : 0) +
    (input.thicknessMm !== undefined ? 1 : 0) +
    (input.thicknessUm !== undefined ? 1 : 0);

  if (providedCount === 0) {
    throw new Error('Electrolyte thickness must be specified via thicknessCm, thicknessMm, or thicknessUm.');
  }
  if (providedCount > 1) {
    throw new Error('Specify only one of thicknessCm, thicknessMm, or thicknessUm to avoid unit ambiguity.');
  }

  if (input.thicknessCm !== undefined) {
    assertPositiveFinite(input.thicknessCm, 'thicknessCm');
    return input.thicknessCm;
  }
  if (input.thicknessMm !== undefined) {
    assertPositiveFinite(input.thicknessMm, 'thicknessMm');
    return input.thicknessMm * 0.1;
  }
  const um = input.thicknessUm!;
  assertPositiveFinite(um, 'thicknessUm');
  return um * 1e-4;
}

function resolveAreaCm2(input: Pick<IonicConductivityInput, 'areaCm2' | 'diameterCm' | 'diameterMm'>): number {
  const providedCount =
    (input.areaCm2 !== undefined ? 1 : 0) +
    (input.diameterCm !== undefined ? 1 : 0) +
    (input.diameterMm !== undefined ? 1 : 0);

  if (providedCount === 0) {
    throw new Error('Electrode area must be specified via areaCm2, diameterCm, or diameterMm.');
  }
  if (providedCount > 1) {
    throw new Error('Specify only one of areaCm2, diameterCm, or diameterMm to avoid unit ambiguity.');
  }

  if (input.areaCm2 !== undefined) {
    assertPositiveFinite(input.areaCm2, 'areaCm2');
    return input.areaCm2;
  }
  if (input.diameterCm !== undefined) {
    assertPositiveFinite(input.diameterCm, 'diameterCm');
    const radiusCm = input.diameterCm * 0.5;
    return Math.PI * radiusCm * radiusCm;
  }
  const diameterMm = input.diameterMm!;
  assertPositiveFinite(diameterMm, 'diameterMm');
  const radiusCm = diameterMm * 0.05; // (d_mm * 0.1 cm/mm) / 2
  return Math.PI * radiusCm * radiusCm;
}

/**
 * Computes bulk ionic conductivity sigma = L / (R_b * A) and cell metrics.
 */
export function computeIonicConductivity(input: IonicConductivityInput): IonicConductivityResult {
  assertPositiveFinite(input.bulkResistanceOhm, 'bulkResistanceOhm');
  const thicknessCm = resolveThicknessCm(input);
  const areaCm2 = resolveAreaCm2(input);

  const cellConstantPerCm = thicknessCm / areaCm2;
  const conductanceSiemens = 1 / input.bulkResistanceOhm;
  const areaSpecificResistanceOhmCm2 = input.bulkResistanceOhm * areaCm2;
  const sigmaSPerCm = thicknessCm / (input.bulkResistanceOhm * areaCm2);
  const sigmaMsPerCm = sigmaSPerCm * 1000;
  const sigmaSPerM = sigmaSPerCm * 100;

  return {
    sigmaSPerCm,
    sigmaMsPerCm,
    sigmaSPerM,
    log10SigmaSPerCm: Math.log10(sigmaSPerCm),
    log10SigmaMsPerCm: Math.log10(sigmaMsPerCm),
    thicknessCm,
    areaCm2,
    bulkResistanceOhm: input.bulkResistanceOhm,
    conductanceSiemens,
    cellConstantPerCm,
    areaSpecificResistanceOhmCm2,
  };
}

// ============================================================================
// 2. Bruce-Vincent Cation (Li+) Transference Number
// ============================================================================

export interface BruceVincentInput {
  /** Applied small-signal DC polarization potential DeltaV (> 0). Default unit: 'V'. */
  deltaV: number;
  /** Initial polarization current I_0 (> 0). Default unit: 'A'. */
  i0: number;
  /** Steady-state polarization current I_ss (> 0). Default unit: 'A'. */
  iss: number;
  /** Initial electrode/electrolyte interfacial resistance R_0 from EIS before polarization (Ohm, >= 0). */
  r0: number;
  /** Steady-state electrode/electrolyte interfacial resistance R_ss from EIS after polarization (Ohm, >= 0). */
  rss: number;
  /** Unit for deltaV (defaults to 'V'). */
  voltageUnit?: 'V' | 'mV';
  /** Unit for i0 and iss (defaults to 'A'). */
  currentUnit?: 'A' | 'mA' | 'uA';
  /** Optional total ionic conductivity (mS/cm) to partition into Li+ and anion partial conductivities. */
  totalConductivityMsPerCm?: number;
  /**
   * Optional initial bulk electrolyte resistance R_{b,0} (Ohm) to compute the
   * Ohmic theoretical initial current I_{0,ohmic} = DeltaV / (R_{b,0} + R_0),
   * useful for diagnosing potentiostat sampling delay at t -> 0+.
   */
  initialBulkResistanceOhm?: number;
}

export interface BruceVincentResult {
  /** Bruce-Vincent Li+ transference number t_+. */
  tPlus: number;
  /** Complementary anion transference number t_- = 1 - t_+. */
  tMinus: number;
  /** Uncorrected apparent current ratio I_ss / I_0 (neglecting interfacial resistance drops). */
  uncorrectedCurrentRatio: number;
  /** Polarization voltage normalized to Volts. */
  deltaVVolts: number;
  /** Initial current normalized to Amperes. */
  i0Amps: number;
  /** Steady-state current normalized to Amperes. */
  issAmps: number;
  /** Effective initial voltage drop across the bulk electrolyte: DeltaV - I_0 * R_0 (V). */
  effectiveInitialBulkVoltageV: number;
  /** Effective steady-state voltage drop across the bulk electrolyte: DeltaV - I_ss * R_ss (V). */
  effectiveSteadyStateBulkVoltageV: number;
  /** Relative interfacial resistance drift (R_ss - R_0) / R_0 (0 when R_0 = 0). */
  interfacialResistanceDriftRatio: number;
  /** Partial Li+ ionic conductivity t_+ * sigma_total in mS/cm (when totalConductivityMsPerCm is supplied). */
  cationConductivityMsPerCm?: number;
  /** Partial anion ionic conductivity (1 - t_+) * sigma_total in mS/cm (when totalConductivityMsPerCm is supplied). */
  anionConductivityMsPerCm?: number;
  /** Theoretical Ohmic initial current DeltaV / (R_{b,0} + R_0) in A (when initialBulkResistanceOhm is supplied). */
  ohmicInitialCurrentAmps?: number;
  /** Bruce-Vincent t_+ evaluated with I_{0,ohmic} instead of measured I_0 (when initialBulkResistanceOhm is supplied). */
  ohmicCorrectedTPlus?: number;
  /** True when 0 <= t_+ <= 1. */
  isPhysicallyValid: boolean;
  /** Diagnostic warnings for experimental non-idealities (large DeltaV, SEI growth, or t_+ out of [0, 1]). */
  warnings: string[];
}

/**
 * Computes the Bruce-Vincent Li+ transference number:
 *   t_+ = [I_ss * (DeltaV - I_0 * R_0)] / [I_0 * (DeltaV - I_ss * R_ss)]
 */
export function computeBruceVincentTransference(input: BruceVincentInput): BruceVincentResult {
  assertPositiveFinite(input.deltaV, 'deltaV');
  assertPositiveFinite(input.i0, 'i0');
  assertPositiveFinite(input.iss, 'iss');
  assertNonNegativeFinite(input.r0, 'r0');
  assertNonNegativeFinite(input.rss, 'rss');

  const voltageScale = input.voltageUnit === 'mV' ? 1e-3 : 1;
  const currentScale =
    input.currentUnit === 'mA' ? 1e-3 : input.currentUnit === 'uA' ? 1e-6 : 1;

  const deltaVVolts = input.deltaV * voltageScale;
  const i0Amps = input.i0 * currentScale;
  const issAmps = input.iss * currentScale;

  const effectiveInitialBulkVoltageV = deltaVVolts - i0Amps * input.r0;
  const effectiveSteadyStateBulkVoltageV = deltaVVolts - issAmps * input.rss;

  if (effectiveInitialBulkVoltageV <= 0) {
    throw new Error(
      `Invalid Bruce-Vincent state: initial interfacial IR drop I_0*R_0 (${(i0Amps * input.r0).toExponential(4)} V) ` +
        `meets or exceeds applied DeltaV (${deltaVVolts.toExponential(4)} V). Check current/voltage units.`
    );
  }
  if (effectiveSteadyStateBulkVoltageV <= 0) {
    throw new Error(
      `Invalid Bruce-Vincent state: steady-state interfacial IR drop I_ss*R_ss (${(issAmps * input.rss).toExponential(4)} V) ` +
        `meets or exceeds applied DeltaV (${deltaVVolts.toExponential(4)} V). Check current/voltage units.`
    );
  }

  const tPlus =
    (issAmps * effectiveInitialBulkVoltageV) /
    (i0Amps * effectiveSteadyStateBulkVoltageV);
  const tMinus = 1 - tPlus;
  const uncorrectedCurrentRatio = issAmps / i0Amps;
  const interfacialResistanceDriftRatio =
    input.r0 > 0 ? (input.rss - input.r0) / input.r0 : 0;

  const warnings: string[] = [];
  if (deltaVVolts > 0.05) {
    warnings.push(
      `Applied polarization DeltaV (${(deltaVVolts * 1000).toFixed(1)} mV) exceeds 50 mV; Bruce-Vincent linear-response theory recommends <= 10-30 mV.`
    );
  }
  if (issAmps > i0Amps * 1.001) {
    warnings.push(
      'Steady-state current I_ss exceeds initial current I_0, suggesting interfacial activation or short-circuit dendrite formation.'
    );
  }
  if (input.r0 > 0 && Math.abs(interfacialResistanceDriftRatio) > 0.25) {
    warnings.push(
      `Interfacial resistance changed by ${(interfacialResistanceDriftRatio * 100).toFixed(1)}% during polarization; SEI instability may bias t_+.`
    );
  }
  const isPhysicallyValid = tPlus >= 0 && tPlus <= 1;
  if (!isPhysicallyValid) {
    warnings.push(
      `Computed t_+ (${tPlus.toFixed(4)}) falls outside physical bounds [0, 1] for an ideal binary electrolyte.`
    );
  }

  const result: BruceVincentResult = {
    tPlus,
    tMinus,
    uncorrectedCurrentRatio,
    deltaVVolts,
    i0Amps,
    issAmps,
    effectiveInitialBulkVoltageV,
    effectiveSteadyStateBulkVoltageV,
    interfacialResistanceDriftRatio,
    isPhysicallyValid,
    warnings,
  };

  if (input.totalConductivityMsPerCm !== undefined) {
    assertPositiveFinite(input.totalConductivityMsPerCm, 'totalConductivityMsPerCm');
    result.cationConductivityMsPerCm = tPlus * input.totalConductivityMsPerCm;
    result.anionConductivityMsPerCm = tMinus * input.totalConductivityMsPerCm;
  }

  if (input.initialBulkResistanceOhm !== undefined) {
    assertPositiveFinite(input.initialBulkResistanceOhm, 'initialBulkResistanceOhm');
    const ohmicInitialCurrentAmps = deltaVVolts / (input.initialBulkResistanceOhm + input.r0);
    const ohmicEffectiveV0 = deltaVVolts - ohmicInitialCurrentAmps * input.r0;
    const ohmicCorrectedTPlus =
      (issAmps * ohmicEffectiveV0) /
      (ohmicInitialCurrentAmps * effectiveSteadyStateBulkVoltageV);
    result.ohmicInitialCurrentAmps = ohmicInitialCurrentAmps;
    result.ohmicCorrectedTPlus = ohmicCorrectedTPlus;
  }

  return result;
}

// ============================================================================
// 3. Arrhenius & Vogel-Tammann-Fulcher (VTF) Temperature-Sweep Regression
// ============================================================================

export interface ConductivityTemperaturePoint {
  /** Absolute temperature in Kelvin (> 0). Provide either temperatureK or temperatureC. */
  temperatureK?: number;
  /** Temperature in degrees Celsius (converted as temperatureC + 273.15). */
  temperatureC?: number;
  /** Measured bulk ionic conductivity sigma (> 0), in options.conductivityUnit (default 'S/cm'). */
  sigma: number;
}

export interface FittedConductivityPoint {
  /** Absolute temperature T in Kelvin. */
  temperatureK: number;
  /** Temperature in degrees Celsius. */
  temperatureC: number;
  /** Reciprocal temperature 1000 / T in K^-1 (standard Arrhenius plot abscissa). */
  inv1000PerTKelvin: number;
  /** Measured ionic conductivity sigma in fit conductivityUnit. */
  measuredSigma: number;
  /** Model-predicted ionic conductivity sigma(T) in fit conductivityUnit. */
  predictedSigma: number;
  /** Natural-log residual ln(measuredSigma) - ln(predictedSigma). */
  residualLnSigma: number;
}

export interface ArrheniusFitOptions {
  /** Unit of input sigma values (default: 'S/cm'). Does not affect E_a or R^2. */
  conductivityUnit?: ConductivityUnit;
  /**
   * Pre-exponential temperature power m in sigma(T) = A * T^m * exp(-E_a / (R * T)).
   * - 0 (default): classic empirical Arrhenius sigma(T) = A * exp(-E_a / (R * T))
   * - -1: Nernst-Einstein ceramic hopping form sigma(T) * T = A * exp(-E_a / (R * T))
   */
  temperatureExponent?: number;
}

export interface ArrheniusFitResult {
  /** Pre-exponential factor A in [conductivityUnit * K^(-m)]. */
  preExponentialA: number;
  /** Natural logarithm ln(A). */
  lnA: number;
  /** Activation energy E_a in J/mol. */
  activationEnergyJPerMol: number;
  /** Activation energy E_a in kJ/mol. */
  activationEnergyKjPerMol: number;
  /** Activation energy E_a in eV (1 eV = 96485.332 J/mol). */
  activationEnergyEv: number;
  /** Temperature exponent m used in sigma(T) = A * T^m * exp(-E_a / (R * T)). */
  temperatureExponent: number;
  /** Conductivity unit of sigma and preExponentialA. */
  conductivityUnit: ConductivityUnit;
  /** Coefficient of determination R^2 evaluated in ln(sigma) space. */
  rSquared: number;
  /** Adjusted R^2 in ln(sigma) space (k = 2 parameters). */
  adjustedRSquared: number;
  /** Root-mean-square error in ln(sigma). */
  rmseLnSigma: number;
  /** Root-mean-square error in log10(sigma) (decades of conductivity). */
  rmseLog10Sigma: number;
  /** Sum of squared errors in ln(sigma). */
  sseLnSigma: number;
  /** Akaike Information Criterion (k = 2). */
  aic: number;
  /** Bayesian Information Criterion (k = 2). */
  bic: number;
  /** Sorted data points with predictions and log-residuals. */
  points: FittedConductivityPoint[];
}

export interface VtfFitOptions {
  /** Unit of input sigma values (default: 'S/cm'). Does not affect B, T_0, or R^2. */
  conductivityUnit?: ConductivityUnit;
  /** Minimum allowed ideal glass transition temperature T_0 in K (default: 0 K). */
  minT0Kelvin?: number;
  /**
   * Optional explicit upper bound on T_0 in K (must be strictly less than min(T_i)).
   * Defaults to min(T_i) - minMarginFromMinTKelvin.
   */
  maxT0Kelvin?: number;
  /**
   * Safety margin (K) below the lowest measured temperature min(T_i) when maxT0Kelvin
   * is not explicitly given (default: 2.0 K), preventing singular pole overfitting at T_0 -> T_min.
   */
  minMarginFromMinTKelvin?: number;
}

export interface VtfFitResult {
  /** Pre-exponential factor A in [conductivityUnit * K^(1/2)] for sigma(T) = A * T^(-1/2) * exp(-B / (R * (T - T_0))). */
  preExponentialA: number;
  /** Natural logarithm ln(A). */
  lnA: number;
  /** VTF pseudo-activation energy B in J/mol. */
  pseudoActivationEnergyJPerMol: number;
  /** VTF pseudo-activation energy B in kJ/mol. */
  pseudoActivationEnergyKjPerMol: number;
  /** VTF pseudo-activation energy B in eV. */
  pseudoActivationEnergyEv: number;
  /** Reduced VTF temperature parameter B / R in Kelvin. */
  bOverRKelvin: number;
  /** Ideal glass transition (Vogel / Kauzmann) temperature T_0 in Kelvin. */
  t0Kelvin: number;
  /** Ideal glass transition temperature T_0 in degrees Celsius. */
  t0Celsius: number;
  /** Angell strength / fragility parameter D = B / (R * T_0) when T_0 > 0, otherwise null. */
  fragilityStrengthIndexD: number | null;
  /** Apparent Arrhenius activation energy E_{a,app}(298.15 K) in kJ/mol when 298.15 K > T_0, otherwise null. */
  apparentActivationEnergyAt298KKjPerMol: number | null;
  /** True if optimal T_0 converged onto the lower bound (e.g. T_0 = 0 K, indicating Arrhenius-like behavior). */
  hitT0LowerBound: boolean;
  /** True if optimal T_0 converged onto the upper bound near T_min. */
  hitT0UpperBound: boolean;
  /** Conductivity unit of sigma and preExponentialA. */
  conductivityUnit: ConductivityUnit;
  /** Coefficient of determination R^2 evaluated in ln(sigma) space. */
  rSquared: number;
  /** Adjusted R^2 in ln(sigma) space (k = 3 parameters). */
  adjustedRSquared: number;
  /** Root-mean-square error in ln(sigma). */
  rmseLnSigma: number;
  /** Root-mean-square error in log10(sigma) (decades of conductivity). */
  rmseLog10Sigma: number;
  /** Sum of squared errors in ln(sigma). */
  sseLnSigma: number;
  /** Akaike Information Criterion (k = 3). */
  aic: number;
  /** Bayesian Information Criterion (k = 3). */
  bic: number;
  /** Sorted data points with predictions and log-residuals. */
  points: FittedConductivityPoint[];
}

export interface ConductivityMechanismComparison {
  /** Fitted Arrhenius model result. */
  arrhenius: ArrheniusFitResult;
  /** Fitted glassy VTF model result. */
  vtf: VtfFitResult;
  /** BIC_arrhenius - BIC_vtf (positive favors VTF; negative favors Arrhenius). */
  deltaBicArrheniusMinusVtf: number;
  /** AIC_arrhenius - AIC_vtf (positive favors VTF; negative favors Arrhenius). */
  deltaAicArrheniusMinusVtf: number;
  /** Statistically preferred conduction mechanism ('vtf' when DeltaBIC > 2 and T_0 is non-trivial). */
  preferredModel: 'arrhenius' | 'vtf';
  /** Concise physical interpretation of the transport regime. */
  mechanismSummary: string;
}

interface NormalizedPoint {
  temperatureK: number;
  sigma: number;
  lnSigma: number;
}

function normalizeConductivityPoints(
  points: readonly ConductivityTemperaturePoint[],
  minPoints: number,
  modelLabel: string
): NormalizedPoint[] {
  if (!Array.isArray(points) || points.length < minPoints) {
    throw new Error(`${modelLabel} requires at least ${minPoints} data points (received ${points?.length ?? 0}).`);
  }

  const normalized: NormalizedPoint[] = points.map((pt, idx) => {
    const hasK = pt.temperatureK !== undefined;
    const hasC = pt.temperatureC !== undefined;
    if (!hasK && !hasC) {
      throw new Error(`Point [${idx}] must specify either temperatureK or temperatureC.`);
    }
    if (hasK && hasC) {
      throw new Error(`Point [${idx}] must not specify both temperatureK and temperatureC.`);
    }
    const temperatureK = hasK
      ? pt.temperatureK!
      : pt.temperatureC! + ELECTROLYTE_CONSTANTS.ZERO_CELSIUS_KELVIN;
    assertPositiveFinite(temperatureK, `Point [${idx}] temperatureK`);
    assertPositiveFinite(pt.sigma, `Point [${idx}] sigma`);
    return {
      temperatureK,
      sigma: pt.sigma,
      lnSigma: Math.log(pt.sigma),
    };
  });

  normalized.sort((a, b) => a.temperatureK - b.temperatureK);

  // Count distinct temperatures within 1e-6 K tolerance
  let distinctCount = 1;
  for (let i = 1; i < normalized.length; i++) {
    if (normalized[i].temperatureK - normalized[i - 1].temperatureK > 1e-6) {
      distinctCount++;
    }
  }
  if (distinctCount < minPoints) {
    throw new Error(
      `${modelLabel} requires at least ${minPoints} distinct temperatures (found ${distinctCount}).`
    );
  }

  return normalized;
}

function computeRegressionMetrics(
  normalized: readonly NormalizedPoint[],
  predictedLnSigmas: readonly number[],
  numParams: number
): {
  sseLnSigma: number;
  rSquared: number;
  adjustedRSquared: number;
  rmseLnSigma: number;
  rmseLog10Sigma: number;
  aic: number;
  bic: number;
} {
  const n = normalized.length;
  let meanLnSigma = 0;
  for (let i = 0; i < n; i++) {
    meanLnSigma += normalized[i].lnSigma;
  }
  meanLnSigma /= n;

  let sst = 0;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const diffMean = normalized[i].lnSigma - meanLnSigma;
    const residual = normalized[i].lnSigma - predictedLnSigmas[i];
    sst += diffMean * diffMean;
    sse += residual * residual;
  }

  const rSquared = sst > 0 ? 1 - sse / sst : sse === 0 ? 1 : 0;
  const adjustedRSquared =
    n > numParams && sst > 0
      ? 1 - (sse / (n - numParams)) / (sst / (n - 1))
      : rSquared;
  const mseFloor = Math.max(sse / n, 1e-30);
  const rmseLnSigma = Math.sqrt(sse / n);
  const rmseLog10Sigma = rmseLnSigma / Math.LN10;
  const aic = n * Math.log(mseFloor) + 2 * numParams;
  const bic = n * Math.log(mseFloor) + numParams * Math.log(n);

  return {
    sseLnSigma: sse,
    rSquared,
    adjustedRSquared,
    rmseLnSigma,
    rmseLog10Sigma,
    aic,
    bic,
  };
}

/**
 * Evaluates Arrhenius ionic conductivity sigma(T) = A * T^m * exp(-E_a / (R * T)).
 */
export function evaluateArrheniusConductivity(
  params: {
    preExponentialA: number;
    activationEnergyJPerMol: number;
    temperatureExponent?: number;
  },
  temperatureK: number
): number {
  assertPositiveFinite(params.preExponentialA, 'preExponentialA');
  assertPositiveFinite(temperatureK, 'temperatureK');
  if (!Number.isFinite(params.activationEnergyJPerMol)) {
    throw new Error('activationEnergyJPerMol must be finite.');
  }
  const m = params.temperatureExponent ?? 0;
  const preFactor = m === 0 ? params.preExponentialA : params.preExponentialA * Math.pow(temperatureK, m);
  return (
    preFactor *
    Math.exp(-params.activationEnergyJPerMol / (ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R * temperatureK))
  );
}

/**
 * Fits the Arrhenius ionic conductivity model:
 *   sigma(T) = A * T^m * exp(-E_a / (R * T))  (default m = 0)
 * by exact ordinary least squares in ln(sigma) space.
 */
export function fitArrheniusConductivity(
  points: readonly ConductivityTemperaturePoint[],
  options: ArrheniusFitOptions = {}
): ArrheniusFitResult {
  const conductivityUnit: ConductivityUnit = options.conductivityUnit ?? 'S/cm';
  const m = options.temperatureExponent ?? 0;
  if (!Number.isFinite(m)) {
    throw new Error('temperatureExponent must be a finite number.');
  }

  const normalized = normalizeConductivityPoints(points, 2, 'Arrhenius fit');
  const n = normalized.length;

  // Linearized equation: (ln(sigma_i) - m * ln(T_i)) = ln(A) - (E_a / R) * (1 / T_i)
  let meanX = 0;
  let meanY = 0;
  const xs = new Array<number>(n);
  const ys = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const t = normalized[i].temperatureK;
    const x = 1 / t;
    const y = m === 0 ? normalized[i].lnSigma : normalized[i].lnSigma - m * Math.log(t);
    xs[i] = x;
    ys[i] = y;
    meanX += x;
    meanY += y;
  }
  meanX /= n;
  meanY /= n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    sxx += dx * dx;
    sxy += dx * (ys[i] - meanY);
  }

  const slope = sxy / sxx; // slope = -E_a / R
  const lnA = meanY - slope * meanX;
  const preExponentialA = Math.exp(lnA);
  const activationEnergyJPerMol = -slope * ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R;
  const activationEnergyKjPerMol = activationEnergyJPerMol / 1000;
  const activationEnergyEv = activationEnergyJPerMol / ELECTROLYTE_CONSTANTS.FARADAY_CONSTANT_F;

  const predictedLnSigmas = new Array<number>(n);
  const fittedPoints: FittedConductivityPoint[] = new Array<FittedConductivityPoint>(n);

  for (let i = 0; i < n; i++) {
    const t = normalized[i].temperatureK;
    const predLnSigma =
      lnA + (m === 0 ? 0 : m * Math.log(t)) - activationEnergyJPerMol / (ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R * t);
    predictedLnSigmas[i] = predLnSigma;
    fittedPoints[i] = {
      temperatureK: t,
      temperatureC: t - ELECTROLYTE_CONSTANTS.ZERO_CELSIUS_KELVIN,
      inv1000PerTKelvin: 1000 / t,
      measuredSigma: normalized[i].sigma,
      predictedSigma: Math.exp(predLnSigma),
      residualLnSigma: normalized[i].lnSigma - predLnSigma,
    };
  }

  const metrics = computeRegressionMetrics(normalized, predictedLnSigmas, 2);

  return {
    preExponentialA,
    lnA,
    activationEnergyJPerMol,
    activationEnergyKjPerMol,
    activationEnergyEv,
    temperatureExponent: m,
    conductivityUnit,
    ...metrics,
    points: fittedPoints,
  };
}

/**
 * Evaluates glassy Vogel-Tammann-Fulcher (VTF) ionic conductivity:
 *   sigma(T) = A * T^(-1/2) * exp(-B / (R * (T - T_0)))
 */
export function evaluateVtfConductivity(
  params: {
    preExponentialA: number;
    pseudoActivationEnergyJPerMol: number;
    t0Kelvin: number;
  },
  temperatureK: number
): number {
  assertPositiveFinite(params.preExponentialA, 'preExponentialA');
  assertNonNegativeFinite(params.pseudoActivationEnergyJPerMol, 'pseudoActivationEnergyJPerMol');
  assertNonNegativeFinite(params.t0Kelvin, 't0Kelvin');
  assertPositiveFinite(temperatureK, 'temperatureK');
  if (temperatureK <= params.t0Kelvin) {
    throw new Error(
      `temperatureK (${temperatureK} K) must exceed VTF ideal glass transition temperature t0Kelvin (${params.t0Kelvin} K).`
    );
  }
  return (
    params.preExponentialA *
    Math.pow(temperatureK, -0.5) *
    Math.exp(
      -params.pseudoActivationEnergyJPerMol /
        (ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R * (temperatureK - params.t0Kelvin))
    )
  );
}

/**
 * Computes the local apparent Arrhenius activation energy of a VTF electrolyte at temperature T:
 *   E_{a,app}(T) = -R * d(ln sigma)/d(1/T) = B * (T / (T - T_0))^2 - 0.5 * R * T
 */
export function computeVtfApparentActivationEnergy(
  params: {
    pseudoActivationEnergyJPerMol: number;
    t0Kelvin: number;
  },
  temperatureK: number
): {
  apparentEaJPerMol: number;
  apparentEaKjPerMol: number;
  apparentEaEv: number;
} {
  assertNonNegativeFinite(params.pseudoActivationEnergyJPerMol, 'pseudoActivationEnergyJPerMol');
  assertNonNegativeFinite(params.t0Kelvin, 't0Kelvin');
  assertPositiveFinite(temperatureK, 'temperatureK');
  if (temperatureK <= params.t0Kelvin) {
    throw new Error(
      `temperatureK (${temperatureK} K) must exceed t0Kelvin (${params.t0Kelvin} K) to evaluate apparent activation energy.`
    );
  }
  const ratio = temperatureK / (temperatureK - params.t0Kelvin);
  const apparentEaJPerMol =
    params.pseudoActivationEnergyJPerMol * ratio * ratio -
    0.5 * ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R * temperatureK;
  return {
    apparentEaJPerMol,
    apparentEaKjPerMol: apparentEaJPerMol / 1000,
    apparentEaEv: apparentEaJPerMol / ELECTROLYTE_CONSTANTS.FARADAY_CONSTANT_F,
  };
}

interface VtfProfilePoint {
  t0: number;
  lnA: number;
  bJPerMol: number;
  sse: number;
}

function evaluateVtfProfileGivenT0(
  normalized: readonly NormalizedPoint[],
  yTransformed: readonly number[],
  t0: number
): VtfProfilePoint {
  const n = normalized.length;
  let meanX = 0;
  let meanY = 0;
  const xs = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const x = 1 / (normalized[i].temperatureK - t0);
    xs[i] = x;
    meanX += x;
    meanY += yTransformed[i];
  }
  meanX /= n;
  meanY /= n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    sxx += dx * dx;
    sxy += dx * (yTransformed[i] - meanY);
  }

  // Model: y_i = ln(sigma_i) + 0.5*ln(T_i) = ln(A) - (B / R) * x_i
  // Enforce physically activated barrier B >= 0 (slope <= 0)
  const rawSlope = sxx > 0 ? sxy / sxx : 0;
  const slope = rawSlope > 0 ? 0 : rawSlope;
  const lnA = meanY - slope * meanX;
  const bJPerMol = -slope * ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R;

  let sse = 0;
  for (let i = 0; i < n; i++) {
    const residual = yTransformed[i] - (lnA + slope * xs[i]);
    sse += residual * residual;
  }

  return { t0, lnA, bJPerMol, sse };
}

function goldenSectionMinimizeVtfT0(
  normalized: readonly NormalizedPoint[],
  yTransformed: readonly number[],
  left: number,
  right: number
): VtfProfilePoint {
  const invPhi = (Math.sqrt(5) - 1) / 2; // ~0.618033988749895
  let a = left;
  let b = right;
  let c = b - invPhi * (b - a);
  let d = a + invPhi * (b - a);
  let fc = evaluateVtfProfileGivenT0(normalized, yTransformed, c);
  let fd = evaluateVtfProfileGivenT0(normalized, yTransformed, d);

  for (let iter = 0; iter < 96; iter++) {
    if (b - a <= 1e-13 * Math.max(1, Math.abs(a) + Math.abs(b))) {
      break;
    }
    if (fc.sse <= fd.sse) {
      b = d;
      d = c;
      fd = fc;
      c = b - invPhi * (b - a);
      fc = evaluateVtfProfileGivenT0(normalized, yTransformed, c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + invPhi * (b - a);
      fd = evaluateVtfProfileGivenT0(normalized, yTransformed, d);
    }
  }

  const mid = evaluateVtfProfileGivenT0(normalized, yTransformed, 0.5 * (a + b));
  let best = fc.sse <= fd.sse ? fc : fd;
  if (mid.sse < best.sse) {
    best = mid;
  }
  return best;
}

function solve3x3LinearSystem(A: readonly [number[], number[], number[]], b: readonly [number, number, number]): [number, number, number] | null {
  // Gaussian elimination with partial pivoting on 3x3 augmented matrix
  const M = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];

  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < 3; row++) {
      const absVal = Math.abs(M[row][col]);
      if (absVal > maxAbs) {
        maxAbs = absVal;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-18) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    for (let row = col + 1; row < 3; row++) {
      const factor = M[row][col] / M[col][col];
      for (let k = col; k < 4; k++) {
        M[row][k] -= factor * M[col][k];
      }
    }
  }

  const x: [number, number, number] = [0, 0, 0];
  for (let row = 2; row >= 0; row--) {
    let sum = M[row][3];
    for (let k = row + 1; k < 3; k++) {
      sum -= M[row][k] * x[k];
    }
    x[row] = sum / M[row][row];
  }
  return x;
}

function polishVtfLevenbergMarquardt(
  normalized: readonly NormalizedPoint[],
  initial: VtfProfilePoint,
  t0Lower: number,
  t0Upper: number
): VtfProfilePoint {
  let lnA = initial.lnA;
  let bJPerMol = initial.bJPerMol;
  let t0 = initial.t0;
  let bestSse = initial.sse;
  let lambda = 1e-4;
  const n = normalized.length;
  const R = ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R;

  const computeSse = (candLnA: number, candB: number, candT0: number): number => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const t = normalized[i].temperatureK;
      const predLn = candLnA - 0.5 * Math.log(t) - candB / (R * (t - candT0));
      const r = normalized[i].lnSigma - predLn;
      sum += r * r;
    }
    return sum;
  };

  for (let iter = 0; iter < 40; iter++) {
    const jtj: [number[], number[], number[]] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const jtr: [number, number, number] = [0, 0, 0];

    for (let i = 0; i < n; i++) {
      const t = normalized[i].temperatureK;
      const dt = t - t0;
      const predLn = lnA - 0.5 * Math.log(t) - bJPerMol / (R * dt);
      const r = normalized[i].lnSigma - predLn;

      const j0 = 1;
      const j1 = -1 / (R * dt);
      const j2 = -bJPerMol / (R * dt * dt);

      jtj[0][0] += j0 * j0;
      jtj[0][1] += j0 * j1;
      jtj[0][2] += j0 * j2;
      jtj[1][1] += j1 * j1;
      jtj[1][2] += j1 * j2;
      jtj[2][2] += j2 * j2;

      jtr[0] += j0 * r;
      jtr[1] += j1 * r;
      jtr[2] += j2 * r;
    }
    jtj[1][0] = jtj[0][1];
    jtj[2][0] = jtj[0][2];
    jtj[2][1] = jtj[1][2];

    const gradInf = Math.max(Math.abs(jtr[0]), Math.abs(jtr[1]), Math.abs(jtr[2]));
    if (gradInf < 1e-13) {
      break;
    }

    const damped: [number[], number[], number[]] = [
      [jtj[0][0] + lambda * Math.max(jtj[0][0], 1e-8), jtj[0][1], jtj[0][2]],
      [jtj[1][0], jtj[1][1] + lambda * Math.max(jtj[1][1], 1e-8), jtj[1][2]],
      [jtj[2][0], jtj[2][1], jtj[2][2] + lambda * Math.max(jtj[2][2], 1e-8)],
    ];

    const step = solve3x3LinearSystem(damped, jtr);
    if (!step) {
      lambda *= 10;
      if (lambda > 1e10) break;
      continue;
    }

    const candLnA = lnA + step[0];
    const candB = Math.max(0, bJPerMol + step[1]);
    const candT0 = Math.min(t0Upper, Math.max(t0Lower, t0 + step[2]));
    const candSse = computeSse(candLnA, candB, candT0);

    if (candSse < bestSse) {
      const improvement = bestSse - candSse;
      lnA = candLnA;
      bJPerMol = candB;
      t0 = candT0;
      bestSse = candSse;
      lambda = Math.max(1e-12, lambda * 0.3);
      if (improvement <= 1e-22 * Math.max(1, bestSse)) {
        break;
      }
    } else {
      lambda *= 10;
      if (lambda > 1e10) {
        break;
      }
    }
  }

  return { t0, lnA, bJPerMol, sse: bestSse };
}

/**
 * Fits the glassy Vogel-Tammann-Fulcher (VTF) ionic conductivity equation:
 *   sigma(T) = A * T^(-1/2) * exp(-B / (R * (T - T_0)))
 * using separable Variable Projection across T_0 + multi-basin Golden-Section
 * search + 3-parameter damped Levenberg-Marquardt refinement.
 */
export function fitVtfConductivity(
  points: readonly ConductivityTemperaturePoint[],
  options: VtfFitOptions = {}
): VtfFitResult {
  const conductivityUnit: ConductivityUnit = options.conductivityUnit ?? 'S/cm';
  const normalized = normalizeConductivityPoints(points, 3, 'VTF fit');
  const n = normalized.length;
  const minMeasuredT = normalized[0].temperatureK;

  const t0Lower = options.minT0Kelvin ?? 0;
  assertNonNegativeFinite(t0Lower, 'minT0Kelvin');

  const margin = options.minMarginFromMinTKelvin ?? 2.0;
  assertPositiveFinite(margin, 'minMarginFromMinTKelvin');

  let t0Upper: number;
  if (options.maxT0Kelvin !== undefined) {
    assertNonNegativeFinite(options.maxT0Kelvin, 'maxT0Kelvin');
    if (options.maxT0Kelvin >= minMeasuredT) {
      throw new Error(
        `maxT0Kelvin (${options.maxT0Kelvin} K) must be strictly below the lowest measured temperature (${minMeasuredT} K).`
      );
    }
    t0Upper = options.maxT0Kelvin;
  } else {
    t0Upper = minMeasuredT - margin > t0Lower ? minMeasuredT - margin : 0.95 * minMeasuredT;
  }

  if (t0Upper <= t0Lower) {
    throw new Error(
      `Invalid VTF T_0 search interval [${t0Lower}, ${t0Upper}] K for min measured temperature ${minMeasuredT} K.`
    );
  }

  // Transform y_i = ln(sigma_i) + 0.5 * ln(T_i)
  const yTransformed = normalized.map((pt) => pt.lnSigma + 0.5 * Math.log(pt.temperatureK));

  // Step 1: Dense grid scan over [t0Lower, t0Upper] to capture all local basins
  const gridSize = 1000;
  const gridPoints: VtfProfilePoint[] = new Array<VtfProfilePoint>(gridSize + 1);
  for (let g = 0; g <= gridSize; g++) {
    const t0 = t0Lower + ((t0Upper - t0Lower) * g) / gridSize;
    gridPoints[g] = evaluateVtfProfileGivenT0(normalized, yTransformed, t0);
  }

  // Collect candidate local-minimum indices (interior + boundaries)
  const candidateIndices: number[] = [];
  if (gridPoints[0].sse <= gridPoints[1].sse) {
    candidateIndices.push(0);
  }
  for (let g = 1; g < gridSize; g++) {
    if (
      gridPoints[g].sse <= gridPoints[g - 1].sse &&
      gridPoints[g].sse <= gridPoints[g + 1].sse
    ) {
      candidateIndices.push(g);
    }
  }
  if (gridPoints[gridSize].sse <= gridPoints[gridSize - 1].sse) {
    candidateIndices.push(gridSize);
  }

  candidateIndices.sort((i, j) => gridPoints[i].sse - gridPoints[j].sse);
  const topCandidates = candidateIndices.slice(0, 6);

  // Step 2: High-precision Golden-Section refinement on each top candidate bracket
  let best = gridPoints[0];
  if (gridPoints[gridSize].sse < best.sse) {
    best = gridPoints[gridSize];
  }

  for (const idx of topCandidates) {
    const leftIdx = Math.max(0, idx - 2);
    const rightIdx = Math.min(gridSize, idx + 2);
    const refined = goldenSectionMinimizeVtfT0(
      normalized,
      yTransformed,
      gridPoints[leftIdx].t0,
      gridPoints[rightIdx].t0
    );
    if (refined.sse < best.sse) {
      best = refined;
    }
  }

  // Step 3: 3-parameter damped Levenberg-Marquardt polish
  best = polishVtfLevenbergMarquardt(normalized, best, t0Lower, t0Upper);
  // Also re-check exact OLS given polished t0 in case linear projection improves last ULP
  const reprojected = evaluateVtfProfileGivenT0(normalized, yTransformed, best.t0);
  if (reprojected.sse < best.sse) {
    best = reprojected;
  }

  const preExponentialA = Math.exp(best.lnA);
  const pseudoActivationEnergyJPerMol = best.bJPerMol;
  const pseudoActivationEnergyKjPerMol = pseudoActivationEnergyJPerMol / 1000;
  const pseudoActivationEnergyEv =
    pseudoActivationEnergyJPerMol / ELECTROLYTE_CONSTANTS.FARADAY_CONSTANT_F;
  const bOverRKelvin = pseudoActivationEnergyJPerMol / ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R;
  const t0Kelvin = best.t0;
  const t0Celsius = t0Kelvin - ELECTROLYTE_CONSTANTS.ZERO_CELSIUS_KELVIN;
  const fragilityStrengthIndexD = t0Kelvin > 1e-6 ? bOverRKelvin / t0Kelvin : null;

  const span = t0Upper - t0Lower;
  const hitT0LowerBound = t0Kelvin - t0Lower <= 1e-5 * Math.max(1, span);
  const hitT0UpperBound = t0Upper - t0Kelvin <= 1e-5 * Math.max(1, span);

  const apparentActivationEnergyAt298KKjPerMol =
    298.15 > t0Kelvin + 0.5
      ? computeVtfApparentActivationEnergy(
          { pseudoActivationEnergyJPerMol, t0Kelvin },
          298.15
        ).apparentEaKjPerMol
      : null;

  const predictedLnSigmas = new Array<number>(n);
  const fittedPoints: FittedConductivityPoint[] = new Array<FittedConductivityPoint>(n);
  const R = ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R;

  for (let i = 0; i < n; i++) {
    const t = normalized[i].temperatureK;
    const predLnSigma =
      best.lnA - 0.5 * Math.log(t) - pseudoActivationEnergyJPerMol / (R * (t - t0Kelvin));
    predictedLnSigmas[i] = predLnSigma;
    fittedPoints[i] = {
      temperatureK: t,
      temperatureC: t - ELECTROLYTE_CONSTANTS.ZERO_CELSIUS_KELVIN,
      inv1000PerTKelvin: 1000 / t,
      measuredSigma: normalized[i].sigma,
      predictedSigma: Math.exp(predLnSigma),
      residualLnSigma: normalized[i].lnSigma - predLnSigma,
    };
  }

  const metrics = computeRegressionMetrics(normalized, predictedLnSigmas, 3);

  return {
    preExponentialA,
    lnA: best.lnA,
    pseudoActivationEnergyJPerMol,
    pseudoActivationEnergyKjPerMol,
    pseudoActivationEnergyEv,
    bOverRKelvin,
    t0Kelvin,
    t0Celsius,
    fragilityStrengthIndexD,
    apparentActivationEnergyAt298KKjPerMol,
    hitT0LowerBound,
    hitT0UpperBound,
    conductivityUnit,
    ...metrics,
    points: fittedPoints,
  };
}

/**
 * Fits both Arrhenius and glassy VTF models to temperature-dependent conductivity
 * data and selects the physically supported transport mechanism via BIC/AIC.
 */
export function compareArrheniusAndVtf(
  points: readonly ConductivityTemperaturePoint[],
  options: VtfFitOptions & ArrheniusFitOptions = {}
): ConductivityMechanismComparison {
  const arrhenius = fitArrheniusConductivity(points, options);
  const vtf = fitVtfConductivity(points, options);

  const deltaBicArrheniusMinusVtf = arrhenius.bic - vtf.bic;
  const deltaAicArrheniusMinusVtf = arrhenius.aic - vtf.aic;

  const prefersVtf =
    deltaBicArrheniusMinusVtf > 2 && !vtf.hitT0LowerBound && vtf.t0Kelvin > 1;
  const preferredModel: 'arrhenius' | 'vtf' = prefersVtf ? 'vtf' : 'arrhenius';

  const mechanismSummary =
    preferredModel === 'vtf'
      ? `Glassy/polymer VTF transport favored (DeltaBIC = +${deltaBicArrheniusMinusVtf.toFixed(2)}, T_0 = ${vtf.t0Kelvin.toFixed(1)} K, B = ${vtf.pseudoActivationEnergyKjPerMol.toFixed(2)} kJ/mol): ion migration is coupled to host segmental relaxation above T_0.`
      : `Thermally activated Arrhenius hopping favored (DeltaBIC = ${deltaBicArrheniusMinusVtf.toFixed(2)}, E_a = ${arrhenius.activationEnergyKjPerMol.toFixed(2)} kJ/mol / ${arrhenius.activationEnergyEv.toFixed(3)} eV): log(sigma) vs 1/T exhibits linear lattice-hopping behavior without significant free-volume curvature.`;

  return {
    arrhenius,
    vtf,
    deltaBicArrheniusMinusVtf,
    deltaAicArrheniusMinusVtf,
    preferredModel,
    mechanismSummary,
  };
}

/**
 * Convenience helper converting raw EIS temperature-sweep bulk resistances (T, R_b)
 * and cell geometry into conductivity points (in mS/cm or S/cm) ready for VTF/Arrhenius fitting.
 */
export function buildConductivitySweepFromEis(
  sweep: readonly {
    temperatureK?: number;
    temperatureC?: number;
    bulkResistanceOhm: number;
  }[],
  geometry: Omit<IonicConductivityInput, 'bulkResistanceOhm'>,
  conductivityUnit: ConductivityUnit = 'mS/cm'
): ConductivityTemperaturePoint[] {
  if (!Array.isArray(sweep) || sweep.length === 0) {
    throw new Error('EIS sweep must contain at least one measurement.');
  }
  return sweep.map((entry) => {
    const cond = computeIonicConductivity({
      ...geometry,
      bulkResistanceOhm: entry.bulkResistanceOhm,
    });
    const sigma = conductivityUnit === 'mS/cm' ? cond.sigmaMsPerCm : cond.sigmaSPerCm;
    return entry.temperatureK !== undefined
      ? { temperatureK: entry.temperatureK, sigma }
      : { temperatureC: entry.temperatureC, sigma };
  });
}
