/**
 * Van 't Hoff Crystallization Solubility Curve, Cooling Yield & Binary Anti-Solvent Ratio Optimizer
 *
 * Pure deterministic thermodynamic & mass-balance engine for laboratory and process recrystallization:
 * 1. Fits the Van 't Hoff temperature-solubility model `ln S = A - B / T` from 2 or more `(T_C, S_mg_mL)` points.
 * 2. Predicts temperature-dependent solubility curves `S(T)` and saturation/cloud-point onset temperatures.
 * 3. Computes cooling recrystallization mass balances: minimum boiling solvent volume, hot-filtration losses,
 *    theoretical crystal recovery `%`, equilibrium mother-liquor retention loss, cold-wash dissolution loss,
 *    and wet-cake mother-liquor occlusion.
 * 4. Evaluates and optimizes binary good-solvent / anti-solvent ("drowning-out") crystallization via the
 *    Yalkowsky / Jouyban-Acree log-linear cosolvency model, capturing the exact dilution-vs-desolubilization
 *    supersaturation crossover `r* = ln(S_good / S_anti) - 1`.
 */

/** Universal molar gas constant R in J/(mol*K) (CODATA 2018 exact). */
export const GAS_CONSTANT_J_MOL_K = 8.314462618;

/** Exact Celsius-to-Kelvin offset (0 °C = 273.15 K). */
export const KELVIN_OFFSET = 273.15;

export interface SolubilityDataPoint {
  /** Solution equilibrium temperature in degrees Celsius (°C). Must exceed -273.15 °C (0 K). */
  temperatureC: number;
  /** Equilibrium solute solubility S in mg/mL (numerically equal to g/L). Must be > 0. */
  solubilityMgPerMl: number;
}

export interface VantHoffFitOptions {
  /**
   * Optional solute molar mass (g/mol). When provided, enables calculation of the apparent
   * 1 mol/L standard-state dissolution entropy `DeltaS_sol,1M = R * (A - ln(M_w))`.
   */
  molarMassGPerMol?: number;
}

export interface VantHoffSolubilityModel {
  /** Fitted intercept A in `ln(S [mg/mL]) = A - B / T[K]`. */
  parameterA: number;
  /** Fitted temperature slope B (K) in `ln(S [mg/mL]) = A - B / T[K]`, where `B = DeltaH_sol,app / R`. */
  parameterB: number;
  /** Apparent molar enthalpy of dissolution `DeltaH_sol,app = B * R` (J/mol). */
  apparentDissolutionEnthalpyJPerMol: number;
  /** Apparent molar enthalpy of dissolution `DeltaH_sol,app` (kJ/mol). */
  apparentDissolutionEnthalpyKjPerMol: number;
  /** Apparent 1 mol/L standard-state entropy of dissolution (J/(mol*K)) if `molarMassGPerMol` was given, else null. */
  apparentDissolutionEntropy1MJPerMolK: number | null;
  /** Coefficient of determination R^2 in [0, 1] for OLS regression of `ln(S)` against `1/T`. */
  rSquared: number;
  /** Root-mean-square error of `ln(S)` residuals. */
  rmseLnS: number;
  /** Number of experimental data points used in regression. */
  pointCount: number;
  /** True when `B > 0` (endothermic dissolution: solubility rises with temperature, enabling cooling crystallization). */
  isEndothermicNormalSolubility: boolean;
  /** Minimum and maximum calibrated temperatures `[minTempC, maxTempC]` (°C). */
  calibratedRangeC: [number, number];
}

export interface SolubilityCurvePoint {
  temperatureC: number;
  temperatureK: number;
  solubilityMgPerMl: number;
}

export type RecrystallizationSuitabilityRating =
  | 'excellent'
  | 'good'
  | 'moderate'
  | 'poor'
  | 'unsuitable';

export interface CoolingRecrystallizationInput {
  /** Initial mass of target solute to recrystallize (mg). Must be > 0. */
  soluteMassMg: number;
  /** Hot dissolution temperature (°C), typically reflux or 5–10 °C below solvent boiling point. */
  hotTemperatureC: number;
  /** Cold crystallization equilibrium temperature (°C). Must be strictly less than `hotTemperatureC`. */
  coldTemperatureC: number;
  /** Pre-fitted Van 't Hoff solubility model; if omitted, `solubilityPoints` is fitted automatically. */
  model?: VantHoffSolubilityModel;
  /** Experimental hot/cold or multi-point solubility measurements (mg/mL) used when `model` is omitted. */
  solubilityPoints?: readonly SolubilityDataPoint[];
  /** Fractional excess hot solvent added above `minimumBoilingSolventMl` (e.g. 0.05 for +5% excess). Default 0. */
  hotSolventExcessFraction?: number;
  /** Explicit operating hot solvent volume (mL). Overrides `minimumBoilingSolventMl * (1 + hotSolventExcessFraction)`. */
  operatingSolventVolumeMl?: number;
  /** Cold pure-solvent wash volume (mL) used to rinse the crystal cake on the filter. Default 0. */
  coldWashVolumeMl?: number;
  /** Wet-cake mother-liquor retention holdup (mL retained mother liquor per gram of isolated dry crystals). Default 0. */
  wetCakeHoldupMlPerGram?: number;
}

export interface CoolingRecrystallizationResult {
  model: VantHoffSolubilityModel;
  hotTemperatureC: number;
  coldTemperatureC: number;
  hotSolubilityMgPerMl: number;
  coldSolubilityMgPerMl: number;
  /** Ratio of hot to cold equilibrium solubility `S_hot / S_cold`. */
  temperatureSolubilityRatio: number;
  /** Minimum hot solvent volume `V_min = soluteMassMg / S_hot` (mL) required for complete dissolution at `hotTemperatureC`. */
  minimumBoilingSolventMl: number;
  /** Actual operating hot solvent volume `V_op` (mL). */
  operatingSolventMl: number;
  /** Mass of solute dissolved in `V_op` at `hotTemperatureC` (mg). */
  dissolvedHotMassMg: number;
  /** Undissolved solute lost during hot filtration when `V_op < V_min` (mg). */
  undissolvedHotLossMg: number;
  /** Initial cooling supersaturation ratio `C_hot / S_cold` upon reaching `coldTemperatureC` prior to nucleation. */
  coolingSupersaturationRatio: number;
  /** Exact saturation onset / cloud-point temperature (°C) where `S(T) = C_hot`, or null if never saturated. */
  saturationOnsetTemperatureC: number | null;
  /** Equilibrium crystal mass precipitated from solution upon cooling before cake washing (mg). */
  theoreticalCrystalMassMg: number;
  /** Equilibrium crystal recovery `%` relative to `soluteMassMg` before cake washing. */
  theoreticalRecoveryPct: number;
  /** Equilibrium solute mass retained dissolved in the cold mother liquor (mg). */
  motherLiquorRetentionLossMg: number;
  /** Percentage of `soluteMassMg` retained dissolved in the cold mother liquor (`%`). */
  motherLiquorRetentionLossPct: number;
  /** Crystal mass redissolved during cold-solvent cake washing (mg). */
  coldWashDissolutionLossMg: number;
  /** Net isolated dry crystal mass after hot-filtration, mother-liquor, and cold-wash losses (mg). */
  netIsolatedCrystalMassMg: number;
  /** Net isolated crystal recovery `%` relative to `soluteMassMg`. */
  netIsolatedRecoveryPct: number;
  /** Volume of cold mother liquor physically occluded on the unwashed wet crystal cake (mL). */
  wetCakeRetainedMotherLiquorMl: number;
  /** Mass of dissolved mother-liquor solute occluded in the wet crystal cake holdup (mg). */
  occludedMotherLiquorSoluteMg: number;
  /** Overall bench suitability classification. */
  suitabilityRating: RecrystallizationSuitabilityRating;
  /** Process diagnostics and bench chemistry warnings. */
  warnings: string[];
}

export type SupersaturationRegime =
  | 'undersaturated'
  | 'saturated'
  | 'metastable_controlled'
  | 'high_supersaturation_crash_risk';

export interface BinaryAntiSolventInput {
  /** Mass of solute initially dissolved in the good solvent (mg). Must be > 0. */
  soluteMassMg: number;
  /** Volume of good solvent `V_good` (mL). Must be > 0. */
  goodSolventVolumeMl: number;
  /** Volume of anti-solvent `V_anti` added (mL). Must be >= 0. */
  antiSolventVolumeMl: number;
  /** Equilibrium solubility in pure good solvent at the operating temperature (mg/mL). Must be > 0. */
  goodSolventSolubilityMgPerMl: number;
  /** Equilibrium solubility in pure anti-solvent at the operating temperature (mg/mL). Must be > 0. */
  antiSolventSolubilityMgPerMl: number;
  /**
   * Optional Jouyban-Acree / Redlich-Kister binary interaction excess parameter `beta_12`
   * in `ln S_mix = phi_good * ln S_good + phi_anti * ln S_anti + beta_12 * phi_anti * phi_good`.
   * Default 0 (standard Yalkowsky log-linear cosolvency model).
   */
  interactionParameterBeta12?: number;
  /** Supersaturation ratio threshold above which crash precipitation / oiling-out risk is flagged. Default 8.0. */
  crashSupersaturationThreshold?: number;
}

export interface BinaryAntiSolventEvaluation {
  /** Total binary liquid volume `V_tot = V_good + V_anti` (mL), assuming ideal volume additivity. */
  totalVolumeMl: number;
  /** Anti-solvent to good-solvent volume ratio `r = V_anti / V_good`. */
  antiSolventToSolventRatio: number;
  /** Good-solvent volume fraction `phi_good = V_good / V_tot` in `(0, 1]`. */
  goodSolventVolumeFraction: number;
  /** Anti-solvent volume fraction `phi_anti = V_anti / V_tot` in `[0, 1)`. */
  antiSolventVolumeFraction: number;
  /** Yalkowsky cosolvency power slope `sigma = ln(S_good / S_anti)`. */
  cosolvencyPowerSigma: number;
  /** Nominal total solute concentration before precipitation `C_nom = soluteMassMg / V_tot` (mg/mL). */
  nominalConcentrationMgPerMl: number;
  /** Equilibrium binary mixture solubility `S_mix(phi_anti)` (mg/mL). */
  mixtureSolubilityMgPerMl: number;
  /** Binary supersaturation ratio `S_R = C_nom / S_mix`. */
  supersaturationRatio: number;
  /** Relative supersaturation `sigma_rel = S_R - 1`. */
  relativeSupersaturation: number;
  /** Absolute concentration driving force `DeltaC = C_nom - S_mix` (mg/mL). */
  absoluteSupersaturationMgPerMl: number;
  /** Dimensionless chemical-potential driving force `Delta_mu / (R*T) = ln(S_R)`. */
  dimensionlessDrivingForceLnSr: number;
  /** Equilibrium crystallized mass at this solvent/anti-solvent ratio (mg). */
  theoreticalCrystalMassMg: number;
  /** Equilibrium crystal recovery `%` relative to `soluteMassMg`. */
  theoreticalRecoveryPct: number;
  /** Equilibrium solute mass retained dissolved in the binary mother liquor (mg). */
  motherLiquorRetentionLossMg: number;
  /** Percentage of `soluteMassMg` retained in the binary mother liquor (`%`). */
  motherLiquorRetentionLossPct: number;
  /** Crystallization regime classification. */
  regime: SupersaturationRegime;
}

export interface AntiSolventOptimizerInput {
  /** Mass of solute initially dissolved in the good solvent (mg). Must be > 0. */
  soluteMassMg: number;
  /** Initial volume of good solvent `V_good` (mL). Must be > 0. */
  goodSolventVolumeMl: number;
  /** Equilibrium solubility in pure good solvent at the operating temperature (mg/mL). Must be > 0. */
  goodSolventSolubilityMgPerMl: number;
  /** Equilibrium solubility in pure anti-solvent at the operating temperature (mg/mL). Must be > 0. */
  antiSolventSolubilityMgPerMl: number;
  /** Optional Jouyban-Acree binary interaction parameter `beta_12`. Default 0. */
  interactionParameterBeta12?: number;
  /** Upper practical vessel bound on `V_anti / V_good` ratio. Default 20. Must be > 0. */
  maxAntiSolventRatio?: number;
  /** Optional desired crystal recovery `%` in `(0, 100)` to solve for minimum required anti-solvent addition. */
  targetRecoveryPct?: number;
  /** Supersaturation ratio threshold above which crash precipitation / oiling-out is flagged. Default 8.0. */
  crashSupersaturationThreshold?: number;
}

export interface AntiSolventOptimizationResult {
  /** Evaluation at the optimal anti-solvent ratio maximizing equilibrium yield (and `S_R`) within `[0, maxAntiSolventRatio]`. */
  optimalYieldPoint: BinaryAntiSolventEvaluation;
  /** True when the yield maximum lies strictly inside `(0, maxAntiSolventRatio)` before excessive anti-solvent dilution redissolves product. */
  hasInteriorDilutionOptimum: boolean;
  /** Exact unconstrained analytical optimum `r* = ln(S_good / S_anti) - 1` (for `beta_12 = 0` when `sigma > 1`), else null. */
  unconstrainedAnalyticalOptimumRatio: number | null;
  /** Minimum anti-solvent volume (mL) required to reach saturation onset (`S_R = 1`, cloud point), or null if unreachable. */
  cloudPointAntiSolventMl: number | null;
  /** Minimum `V_anti / V_good` ratio at saturation onset (`S_R = 1`), or null if unreachable. */
  cloudPointRatio: number | null;
  /** Anti-solvent volume fraction `phi_anti` at saturation onset (`S_R = 1`), or null if unreachable. */
  cloudPointVolumeFraction: number | null;
  /** Minimum-volume operating point achieving `targetRecoveryPct`, or null if omitted or unreachable. */
  targetRecoveryPoint: BinaryAntiSolventEvaluation | null;
  /** Actionable crystallization optimization advisories. */
  recommendations: string[];
}

function toKelvin(temperatureC: number, label = 'temperatureC'): number {
  if (!Number.isFinite(temperatureC)) {
    throw new RangeError(`${label} must be a finite number (received ${String(temperatureC)}).`);
  }
  const temperatureK = temperatureC + KELVIN_OFFSET;
  if (temperatureK <= 0) {
    throw new RangeError(
      `${label} (${temperatureC} °C) must be strictly above absolute zero (-273.15 °C).`
    );
  }
  return temperatureK;
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite positive number (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${label} must be a finite non-negative number (received ${String(value)}).`
    );
  }
}

/**
 * Fits the Van 't Hoff solubility equation `ln(S) = A - B / T` (with `S` in `mg/mL` and `T` in `K`)
 * via ordinary least squares in `(1/T, ln S)` space.
 */
export function fitVantHoffSolubility(
  points: readonly SolubilityDataPoint[],
  options: VantHoffFitOptions = {}
): VantHoffSolubilityModel {
  if (points.length < 2) {
    throw new Error(
      `At least 2 solubility data points are required to fit a Van 't Hoff curve (received ${points.length}).`
    );
  }

  if (options.molarMassGPerMol !== undefined) {
    assertPositiveFinite(options.molarMassGPerMol, 'molarMassGPerMol');
  }

  const invTemps: number[] = [];
  const lnSolubilities: number[] = [];
  let minTempC = Infinity;
  let maxTempC = -Infinity;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const tempK = toKelvin(pt.temperatureC, `points[${i}].temperatureC`);
    assertPositiveFinite(pt.solubilityMgPerMl, `points[${i}].solubilityMgPerMl`);
    invTemps.push(1 / tempK);
    lnSolubilities.push(Math.log(pt.solubilityMgPerMl));
    if (pt.temperatureC < minTempC) minTempC = pt.temperatureC;
    if (pt.temperatureC > maxTempC) maxTempC = pt.temperatureC;
  }

  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += invTemps[i];
    sumY += lnSolubilities[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = invTemps[i] - meanX;
    const dy = lnSolubilities[i] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 1e-20) {
    throw new Error(
      'Solubility data points must include at least two distinct temperatures to fit `ln S = A - B/T`.'
    );
  }

  // Linear model: y = A - B * x  =>  slope m = -B = sxy / sxx
  const parameterB = -sxy / sxx;
  const parameterA = meanY + parameterB * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const predictedLnS = parameterA - parameterB * invTemps[i];
    const residual = lnSolubilities[i] - predictedLnS;
    ssRes += residual * residual;
  }

  const rSquared =
    syy <= 1e-24 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / syy));
  const rmseLnS = Math.sqrt(ssRes / n);

  const apparentDissolutionEnthalpyJPerMol = parameterB * GAS_CONSTANT_J_MOL_K;
  const apparentDissolutionEnthalpyKjPerMol = apparentDissolutionEnthalpyJPerMol / 1000;
  const apparentDissolutionEntropy1MJPerMolK =
    options.molarMassGPerMol !== undefined
      ? GAS_CONSTANT_J_MOL_K * (parameterA - Math.log(options.molarMassGPerMol))
      : null;

  return {
    parameterA,
    parameterB,
    apparentDissolutionEnthalpyJPerMol,
    apparentDissolutionEnthalpyKjPerMol,
    apparentDissolutionEntropy1MJPerMolK,
    rSquared,
    rmseLnS,
    pointCount: n,
    isEndothermicNormalSolubility: parameterB > 0,
    calibratedRangeC: [minTempC, maxTempC],
  };
}

/**
 * Predicts equilibrium solubility `S(T) = exp(A - B / T)` (mg/mL) at `temperatureC` (°C).
 */
export function predictVantHoffSolubility(
  model: VantHoffSolubilityModel,
  temperatureC: number
): number {
  const tempK = toKelvin(temperatureC, 'temperatureC');
  return Math.exp(model.parameterA - model.parameterB / tempK);
}

/**
 * Solves `ln(C) = A - B / T` for the exact saturation onset / cloud-point temperature (°C)
 * corresponding to `concentrationMgPerMl`. Returns `null` if no finite positive Kelvin solution exists.
 */
export function solveSaturationTemperatureC(
  model: VantHoffSolubilityModel,
  concentrationMgPerMl: number
): number | null {
  assertPositiveFinite(concentrationMgPerMl, 'concentrationMgPerMl');
  if (Math.abs(model.parameterB) <= 1e-12) {
    return null;
  }
  const denominator = model.parameterA - Math.log(concentrationMgPerMl);
  if (Math.abs(denominator) <= 1e-15) {
    return null;
  }
  const tempK = model.parameterB / denominator;
  if (!Number.isFinite(tempK) || tempK <= 0) {
    return null;
  }
  return tempK - KELVIN_OFFSET;
}

/**
 * Generates a discrete Van 't Hoff solubility curve from `minTempC` to `maxTempC` inclusive.
 */
export function generateSolubilityCurve(
  model: VantHoffSolubilityModel,
  minTempC: number,
  maxTempC: number,
  stepC = 5
): SolubilityCurvePoint[] {
  toKelvin(minTempC, 'minTempC');
  toKelvin(maxTempC, 'maxTempC');
  assertPositiveFinite(stepC, 'stepC');
  if (maxTempC < minTempC) {
    throw new RangeError(
      `maxTempC (${maxTempC} °C) must be >= minTempC (${minTempC} °C).`
    );
  }

  const curve: SolubilityCurvePoint[] = [];
  const steps = Math.floor((maxTempC - minTempC) / stepC + 1e-9);
  for (let i = 0; i <= steps; i++) {
    const temperatureC = Math.min(maxTempC, minTempC + i * stepC);
    const temperatureK = temperatureC + KELVIN_OFFSET;
    curve.push({
      temperatureC,
      temperatureK,
      solubilityMgPerMl: Math.exp(model.parameterA - model.parameterB / temperatureK),
    });
  }
  if (curve.length === 0 || Math.abs(curve[curve.length - 1].temperatureC - maxTempC) > 1e-7) {
    const temperatureK = maxTempC + KELVIN_OFFSET;
    curve.push({
      temperatureC: maxTempC,
      temperatureK,
      solubilityMgPerMl: Math.exp(model.parameterA - model.parameterB / temperatureK),
    });
  }
  return curve;
}

/**
 * Computes single-solvent cooling recrystallization solvent requirement, theoretical crystal recovery,
 * equilibrium mother-liquor retention loss, and filtration/wash mass balances.
 */
export function calculateCoolingRecrystallization(
  input: CoolingRecrystallizationInput
): CoolingRecrystallizationResult {
  assertPositiveFinite(input.soluteMassMg, 'soluteMassMg');
  toKelvin(input.hotTemperatureC, 'hotTemperatureC');
  toKelvin(input.coldTemperatureC, 'coldTemperatureC');
  if (input.coldTemperatureC >= input.hotTemperatureC) {
    throw new RangeError(
      `coldTemperatureC (${input.coldTemperatureC} °C) must be strictly lower than hotTemperatureC (${input.hotTemperatureC} °C).`
    );
  }

  const hotSolventExcessFraction = input.hotSolventExcessFraction ?? 0;
  assertNonNegativeFinite(hotSolventExcessFraction, 'hotSolventExcessFraction');

  const coldWashVolumeMl = input.coldWashVolumeMl ?? 0;
  assertNonNegativeFinite(coldWashVolumeMl, 'coldWashVolumeMl');

  const wetCakeHoldupMlPerGram = input.wetCakeHoldupMlPerGram ?? 0;
  assertNonNegativeFinite(wetCakeHoldupMlPerGram, 'wetCakeHoldupMlPerGram');

  let model: VantHoffSolubilityModel;
  if (input.model !== undefined) {
    model = input.model;
  } else if (input.solubilityPoints !== undefined) {
    model = fitVantHoffSolubility(input.solubilityPoints);
  } else {
    throw new Error(
      'calculateCoolingRecrystallization requires either a pre-fitted `model` or `solubilityPoints`.'
    );
  }

  const hotSolubilityMgPerMl = predictVantHoffSolubility(model, input.hotTemperatureC);
  const coldSolubilityMgPerMl = predictVantHoffSolubility(model, input.coldTemperatureC);
  const temperatureSolubilityRatio = hotSolubilityMgPerMl / coldSolubilityMgPerMl;

  const minimumBoilingSolventMl = input.soluteMassMg / hotSolubilityMgPerMl;
  const operatingSolventMl =
    input.operatingSolventVolumeMl !== undefined
      ? (assertPositiveFinite(input.operatingSolventVolumeMl, 'operatingSolventVolumeMl'),
        input.operatingSolventVolumeMl)
      : minimumBoilingSolventMl * (1 + hotSolventExcessFraction);

  const maxHotDissolvableMg = operatingSolventMl * hotSolubilityMgPerMl;
  const dissolvedHotMassMg = Math.min(input.soluteMassMg, maxHotDissolvableMg);
  const undissolvedHotLossMg = Math.max(0, input.soluteMassMg - dissolvedHotMassMg);

  const hotConcentrationMgPerMl = dissolvedHotMassMg / operatingSolventMl;
  const coolingSupersaturationRatio = hotConcentrationMgPerMl / coldSolubilityMgPerMl;
  const saturationOnsetTemperatureC = solveSaturationTemperatureC(model, hotConcentrationMgPerMl);

  const maxColdDissolvedMg = operatingSolventMl * coldSolubilityMgPerMl;
  const motherLiquorRetentionLossMg = Math.min(dissolvedHotMassMg, maxColdDissolvedMg);
  const theoreticalCrystalMassMg = Math.max(0, dissolvedHotMassMg - motherLiquorRetentionLossMg);

  const theoreticalRecoveryPct = (theoreticalCrystalMassMg / input.soluteMassMg) * 100;
  const motherLiquorRetentionLossPct = (motherLiquorRetentionLossMg / input.soluteMassMg) * 100;

  const coldWashDissolutionLossMg = Math.min(
    theoreticalCrystalMassMg,
    coldWashVolumeMl * coldSolubilityMgPerMl
  );
  const netIsolatedCrystalMassMg = Math.max(
    0,
    theoreticalCrystalMassMg - coldWashDissolutionLossMg
  );
  const netIsolatedRecoveryPct = (netIsolatedCrystalMassMg / input.soluteMassMg) * 100;

  const wetCakeRetainedMotherLiquorMl =
    (netIsolatedCrystalMassMg / 1000) * wetCakeHoldupMlPerGram;
  const occludedMotherLiquorSoluteMg = Math.min(
    motherLiquorRetentionLossMg,
    wetCakeRetainedMotherLiquorMl * coldSolubilityMgPerMl
  );

  const warnings: string[] = [];
  if (!model.isEndothermicNormalSolubility) {
    warnings.push(
      'Retrograde or temperature-insensitive solubility (B <= 0): cooling does not decrease solubility; use anti-solvent or evaporative crystallization instead.'
    );
  }
  if (undissolvedHotLossMg > 1e-9) {
    warnings.push(
      `Operating solvent volume (${operatingSolventMl.toFixed(2)} mL) is below minimum boiling volume (${minimumBoilingSolventMl.toFixed(2)} mL); ${undissolvedHotLossMg.toFixed(1)} mg remains undissolved hot.`
    );
  }
  if (model.isEndothermicNormalSolubility && coolingSupersaturationRatio <= 1) {
    warnings.push(
      'Cold solution remains undersaturated (supersaturation ratio <= 1) due to excessive hot solvent volume; concentrate mother liquor before cooling.'
    );
  }
  const dilutionMlPerGram = minimumBoilingSolventMl / (input.soluteMassMg / 1000);
  if (dilutionMlPerGram > 50) {
    warnings.push(
      `Low hot solubility requires high solvent dilution (${dilutionMlPerGram.toFixed(1)} mL/g > 50 mL/g); consider a stronger recrystallization solvent.`
    );
  } else if (dilutionMlPerGram < 1.5) {
    warnings.push(
      `Very high hot solubility (${dilutionMlPerGram.toFixed(2)} mL/g < 1.5 mL/g) creates thick slurry / oiling-out risk upon cooling.`
    );
  }
  if (coldWashDissolutionLossMg > 0.05 * input.soluteMassMg) {
    warnings.push(
      `Cold wash dissolves ${((coldWashDissolutionLossMg / input.soluteMassMg) * 100).toFixed(1)}% of total solute; reduce wash volume or pre-chill wash solvent further.`
    );
  }

  let suitabilityRating: RecrystallizationSuitabilityRating;
  if (theoreticalRecoveryPct <= 0 || !model.isEndothermicNormalSolubility) {
    suitabilityRating = 'unsuitable';
  } else if (theoreticalRecoveryPct >= 85 && dilutionMlPerGram >= 1.5 && dilutionMlPerGram <= 50) {
    suitabilityRating = 'excellent';
  } else if (theoreticalRecoveryPct >= 70) {
    suitabilityRating = 'good';
  } else if (theoreticalRecoveryPct >= 50) {
    suitabilityRating = 'moderate';
  } else {
    suitabilityRating = 'poor';
  }

  return {
    model,
    hotTemperatureC: input.hotTemperatureC,
    coldTemperatureC: input.coldTemperatureC,
    hotSolubilityMgPerMl,
    coldSolubilityMgPerMl,
    temperatureSolubilityRatio,
    minimumBoilingSolventMl,
    operatingSolventMl,
    dissolvedHotMassMg,
    undissolvedHotLossMg,
    coolingSupersaturationRatio,
    saturationOnsetTemperatureC,
    theoreticalCrystalMassMg,
    theoreticalRecoveryPct,
    motherLiquorRetentionLossMg,
    motherLiquorRetentionLossPct,
    coldWashDissolutionLossMg,
    netIsolatedCrystalMassMg,
    netIsolatedRecoveryPct,
    wetCakeRetainedMotherLiquorMl,
    occludedMotherLiquorSoluteMg,
    suitabilityRating,
    warnings,
  };
}

/**
 * Predicts equilibrium solubility `S_mix(phi_anti)` (mg/mL) in a binary good-solvent / anti-solvent mixture
 * via the Yalkowsky / Jouyban-Acree log-linear cosolvency model:
 * `ln S_mix = (1 - phi_anti) * ln S_good + phi_anti * ln S_anti + beta_12 * phi_anti * (1 - phi_anti)`.
 */
export function predictBinaryMixtureSolubility(
  goodSolventSolubilityMgPerMl: number,
  antiSolventSolubilityMgPerMl: number,
  antiSolventVolumeFraction: number,
  interactionParameterBeta12 = 0
): number {
  assertPositiveFinite(goodSolventSolubilityMgPerMl, 'goodSolventSolubilityMgPerMl');
  assertPositiveFinite(antiSolventSolubilityMgPerMl, 'antiSolventSolubilityMgPerMl');
  if (
    !Number.isFinite(antiSolventVolumeFraction) ||
    antiSolventVolumeFraction < 0 ||
    antiSolventVolumeFraction > 1
  ) {
    throw new RangeError(
      `antiSolventVolumeFraction must lie in [0, 1] (received ${String(antiSolventVolumeFraction)}).`
    );
  }
  if (!Number.isFinite(interactionParameterBeta12)) {
    throw new RangeError('interactionParameterBeta12 must be a finite number.');
  }

  const phiAnti = antiSolventVolumeFraction;
  const phiGood = 1 - phiAnti;
  const lnSmix =
    phiGood * Math.log(goodSolventSolubilityMgPerMl) +
    phiAnti * Math.log(antiSolventSolubilityMgPerMl) +
    interactionParameterBeta12 * phiAnti * phiGood;
  return Math.exp(lnSmix);
}

/**
 * Evaluates binary solvent / anti-solvent supersaturation ratio `S_R = C_nom / S_mix`,
 * chemical-potential driving force `ln(S_R)`, equilibrium crystal recovery `%`, and mother-liquor loss.
 */
export function evaluateBinaryAntiSolventSupersaturation(
  input: BinaryAntiSolventInput
): BinaryAntiSolventEvaluation {
  assertPositiveFinite(input.soluteMassMg, 'soluteMassMg');
  assertPositiveFinite(input.goodSolventVolumeMl, 'goodSolventVolumeMl');
  assertNonNegativeFinite(input.antiSolventVolumeMl, 'antiSolventVolumeMl');
  assertPositiveFinite(input.goodSolventSolubilityMgPerMl, 'goodSolventSolubilityMgPerMl');
  assertPositiveFinite(input.antiSolventSolubilityMgPerMl, 'antiSolventSolubilityMgPerMl');

  const beta12 = input.interactionParameterBeta12 ?? 0;
  if (!Number.isFinite(beta12)) {
    throw new RangeError('interactionParameterBeta12 must be a finite number.');
  }
  const crashThreshold = input.crashSupersaturationThreshold ?? 8.0;
  if (!Number.isFinite(crashThreshold) || crashThreshold <= 1) {
    throw new RangeError(
      `crashSupersaturationThreshold must be > 1 (received ${String(crashThreshold)}).`
    );
  }

  const totalVolumeMl = input.goodSolventVolumeMl + input.antiSolventVolumeMl;
  const antiSolventToSolventRatio = input.antiSolventVolumeMl / input.goodSolventVolumeMl;
  const goodSolventVolumeFraction = input.goodSolventVolumeMl / totalVolumeMl;
  const antiSolventVolumeFraction = input.antiSolventVolumeMl / totalVolumeMl;
  const cosolvencyPowerSigma = Math.log(
    input.goodSolventSolubilityMgPerMl / input.antiSolventSolubilityMgPerMl
  );

  const mixtureSolubilityMgPerMl = predictBinaryMixtureSolubility(
    input.goodSolventSolubilityMgPerMl,
    input.antiSolventSolubilityMgPerMl,
    antiSolventVolumeFraction,
    beta12
  );
  const nominalConcentrationMgPerMl = input.soluteMassMg / totalVolumeMl;
  const supersaturationRatio = nominalConcentrationMgPerMl / mixtureSolubilityMgPerMl;
  const relativeSupersaturation = supersaturationRatio - 1;
  const absoluteSupersaturationMgPerMl =
    nominalConcentrationMgPerMl - mixtureSolubilityMgPerMl;
  const dimensionlessDrivingForceLnSr = Math.log(supersaturationRatio);

  const motherLiquorRetentionLossMg = Math.min(
    input.soluteMassMg,
    totalVolumeMl * mixtureSolubilityMgPerMl
  );
  const theoreticalCrystalMassMg = Math.max(
    0,
    input.soluteMassMg - totalVolumeMl * mixtureSolubilityMgPerMl
  );
  const theoreticalRecoveryPct = (theoreticalCrystalMassMg / input.soluteMassMg) * 100;
  const motherLiquorRetentionLossPct =
    (motherLiquorRetentionLossMg / input.soluteMassMg) * 100;

  let regime: SupersaturationRegime;
  if (Math.abs(supersaturationRatio - 1) <= 1e-9) {
    regime = 'saturated';
  } else if (supersaturationRatio < 1) {
    regime = 'undersaturated';
  } else if (supersaturationRatio <= crashThreshold) {
    regime = 'metastable_controlled';
  } else {
    regime = 'high_supersaturation_crash_risk';
  }

  return {
    totalVolumeMl,
    antiSolventToSolventRatio,
    goodSolventVolumeFraction,
    antiSolventVolumeFraction,
    cosolvencyPowerSigma,
    nominalConcentrationMgPerMl,
    mixtureSolubilityMgPerMl,
    supersaturationRatio,
    relativeSupersaturation,
    absoluteSupersaturationMgPerMl,
    dimensionlessDrivingForceLnSr,
    theoreticalCrystalMassMg,
    theoreticalRecoveryPct,
    motherLiquorRetentionLossMg,
    motherLiquorRetentionLossPct,
    regime,
  };
}

/**
 * Optimizes the binary anti-solvent-to-good-solvent ratio `r = V_anti / V_good` to maximize
 * crystal recovery `%` (and supersaturation ratio `S_R`) before over-dilution redissolves crystals,
 * while locating exact saturation cloud-point onset (`S_R = 1`) and target-yield operating volumes.
 */
export function optimizeAntiSolventRatio(
  input: AntiSolventOptimizerInput
): AntiSolventOptimizationResult {
  assertPositiveFinite(input.soluteMassMg, 'soluteMassMg');
  assertPositiveFinite(input.goodSolventVolumeMl, 'goodSolventVolumeMl');
  assertPositiveFinite(input.goodSolventSolubilityMgPerMl, 'goodSolventSolubilityMgPerMl');
  assertPositiveFinite(input.antiSolventSolubilityMgPerMl, 'antiSolventSolubilityMgPerMl');

  const beta12 = input.interactionParameterBeta12 ?? 0;
  if (!Number.isFinite(beta12)) {
    throw new RangeError('interactionParameterBeta12 must be a finite number.');
  }
  const maxRatio = input.maxAntiSolventRatio ?? 20;
  assertPositiveFinite(maxRatio, 'maxAntiSolventRatio');

  const crashThreshold = input.crashSupersaturationThreshold ?? 8.0;
  if (!Number.isFinite(crashThreshold) || crashThreshold <= 1) {
    throw new RangeError(
      `crashSupersaturationThreshold must be > 1 (received ${String(crashThreshold)}).`
    );
  }

  if (input.targetRecoveryPct !== undefined) {
    if (
      !Number.isFinite(input.targetRecoveryPct) ||
      input.targetRecoveryPct <= 0 ||
      input.targetRecoveryPct >= 100
    ) {
      throw new RangeError(
        `targetRecoveryPct must lie strictly in (0, 100) (received ${String(input.targetRecoveryPct)}).`
      );
    }
  }

  const evalAtRatio = (ratio: number): BinaryAntiSolventEvaluation =>
    evaluateBinaryAntiSolventSupersaturation({
      soluteMassMg: input.soluteMassMg,
      goodSolventVolumeMl: input.goodSolventVolumeMl,
      antiSolventVolumeMl: input.goodSolventVolumeMl * ratio,
      goodSolventSolubilityMgPerMl: input.goodSolventSolubilityMgPerMl,
      antiSolventSolubilityMgPerMl: input.antiSolventSolubilityMgPerMl,
      interactionParameterBeta12: beta12,
      crashSupersaturationThreshold: crashThreshold,
    });

  const sigma = Math.log(
    input.goodSolventSolubilityMgPerMl / input.antiSolventSolubilityMgPerMl
  );
  const uMin = 1 / (1 + maxRatio);
  const candidateRatios: number[] = [0, maxRatio];

  let unconstrainedAnalyticalOptimumRatio: number | null = null;

  // Stationary points of ln(S_R(u)) wrt u = 1 / (1 + r) = 1 - phi_anti satisfy:
  // 2 * beta12 * u^2 - (sigma + beta12) * u + 1 = 0
  if (Math.abs(beta12) < 1e-12) {
    if (sigma > 1) {
      const rStar = sigma - 1;
      unconstrainedAnalyticalOptimumRatio = rStar;
      if (rStar > 0 && rStar < maxRatio) {
        candidateRatios.push(rStar);
      }
    }
  } else {
    const bCoeff = -(sigma + beta12);
    const discriminant = bCoeff * bCoeff - 8 * beta12;
    if (discriminant >= 0) {
      const sqrtDisc = Math.sqrt(discriminant);
      const roots = [
        (-bCoeff - sqrtDisc) / (4 * beta12),
        (-bCoeff + sqrtDisc) / (4 * beta12),
      ];
      for (const uRoot of roots) {
        if (uRoot > 0 && uRoot < 1) {
          const rRoot = 1 / uRoot - 1;
          const secondDeriv = -1 / (uRoot * uRoot) + 2 * beta12;
          if (secondDeriv < 0 && unconstrainedAnalyticalOptimumRatio === null) {
            unconstrainedAnalyticalOptimumRatio = rRoot;
          }
          if (uRoot > uMin && uRoot < 1) {
            candidateRatios.push(rRoot);
          }
        }
      }
    }
  }

  candidateRatios.sort((a, b) => a - b);
  let optimalYieldPoint = evalAtRatio(candidateRatios[0]);
  for (let i = 1; i < candidateRatios.length; i++) {
    const candidateEval = evalAtRatio(candidateRatios[i]);
    if (candidateEval.supersaturationRatio > optimalYieldPoint.supersaturationRatio + 1e-13) {
      optimalYieldPoint = candidateEval;
    }
  }

  const optRatio = optimalYieldPoint.antiSolventToSolventRatio;
  const hasInteriorDilutionOptimum = optRatio > 1e-9 && optRatio < maxRatio - 1e-9;

  // Helper to locate the smallest ratio r in [0, optRatio] reaching goalSupersaturationRatio
  const solveFirstCrossingRatio = (goalSr: number): number | null => {
    const atZero = evalAtRatio(0);
    if (atZero.supersaturationRatio >= goalSr - 1e-12) {
      return 0;
    }
    if (optimalYieldPoint.supersaturationRatio < goalSr - 1e-12 || optRatio <= 0) {
      return null;
    }
    const segments = 64;
    let lo = 0;
    let hi = optRatio;
    for (let s = 1; s <= segments; s++) {
      const rTest = (optRatio * s) / segments;
      const srTest = evalAtRatio(rTest).supersaturationRatio;
      if (srTest >= goalSr) {
        lo = (optRatio * (s - 1)) / segments;
        hi = rTest;
        break;
      }
    }
    const lnGoal = Math.log(goalSr);
    for (let iter = 0; iter < 60; iter++) {
      const mid = 0.5 * (lo + hi);
      if (evalAtRatio(mid).dimensionlessDrivingForceLnSr >= lnGoal) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return 0.5 * (lo + hi);
  };

  const cloudPointRatio = solveFirstCrossingRatio(1.0);
  const cloudPointAntiSolventMl =
    cloudPointRatio !== null ? input.goodSolventVolumeMl * cloudPointRatio : null;
  const cloudPointVolumeFraction =
    cloudPointRatio !== null ? cloudPointRatio / (1 + cloudPointRatio) : null;

  let targetRecoveryPoint: BinaryAntiSolventEvaluation | null = null;
  if (input.targetRecoveryPct !== undefined) {
    const requiredSr = 100 / (100 - input.targetRecoveryPct);
    const targetRatio = solveFirstCrossingRatio(requiredSr);
    if (targetRatio !== null) {
      targetRecoveryPoint = evalAtRatio(targetRatio);
    }
  }

  const recommendations: string[] = [];
  if (sigma <= 1) {
    recommendations.push(
      `Insufficient anti-solvent selectivity (sigma = ${sigma.toFixed(2)} <= 1, S_good/S_anti <= e): anti-solvent dilution outpaces solubility reduction; choose a stronger anti-solvent.`
    );
  }
  if (optimalYieldPoint.supersaturationRatio <= 1) {
    recommendations.push(
      'Mixture never reaches saturation within the allowed anti-solvent ratio; pre-concentrate the initial good-solvent solution.'
    );
  } else {
    if (hasInteriorDilutionOptimum) {
      recommendations.push(
        `Do not exceed V_anti/V_good = ${optRatio.toFixed(2)} (${(optimalYieldPoint.antiSolventVolumeFraction * 100).toFixed(1)}% v/v anti-solvent); adding excess anti-solvent beyond this crossover dilutes and redissolves crystals.`
      );
    }
    if (cloudPointAntiSolventMl !== null && cloudPointAntiSolventMl > 0) {
      recommendations.push(
        `Add the first ${cloudPointAntiSolventMl.toFixed(2)} mL of anti-solvent to reach cloud-point saturation (S_R = 1), pause or seed for primary nucleation, then meter remaining anti-solvent slowly.`
      );
    }
    if (optimalYieldPoint.regime === 'high_supersaturation_crash_risk') {
      recommendations.push(
        `Peak bulk supersaturation S_R = ${optimalYieldPoint.supersaturationRatio.toFixed(1)} exceeds ${crashThreshold.toFixed(1)}; avoid single-shot dump addition to prevent oiling-out or amorphous impurity occlusion.`
      );
    }
  }

  return {
    optimalYieldPoint,
    hasInteriorDilutionOptimum,
    unconstrainedAnalyticalOptimumRatio,
    cloudPointAntiSolventMl,
    cloudPointRatio,
    cloudPointVolumeFraction,
    targetRecoveryPoint,
    recommendations,
  };
}
