/**
 * Photothermal Conversion Efficiency (η_PT Roper Cooling-Time-Constant Method)
 * & Interfacial Solar Steam Generation Enthalpy Efficiency Engine
 *
 * Implements deterministic continuum heat-transfer & phase-change thermodynamics:
 *   1. Roper et al. (J. Phys. Chem. C 2007, 111, 3636–3641) dark-cooling decay method:
 *        θ(t) = (T(t) - T_amb) / (T_max - T_amb)
 *        t - t_0 = -τ_s · ln(θ(t)) + b
 *        hS = (Σ_i m_i · C_{p,i}) / τ_s
 *        η_PT = [hS · (T_max - T_amb) - Q_0] / [I · (1 - 10^(-A_λ))]
 *   2. Interfacial Solar Evaporation / Steam Generation Enthalpy Efficiency
 *      (Ghasemi et al., Nat. Commun. 2014; Zhao & Yu et al., Nat. Nanotechnol. 2018):
 *        m_dot_net = m_dot_light - m_dot_dark
 *        h_LV = C_{p,liq} · max(0, T_vap - T_0) + ΔH_vap,eff(T_vap)
 *        η_solar = (m_dot_net,SI · h_LV) / (C_opt · q_solar)
 *
 * Strictly self-contained pure TypeScript module compatible with both Node/Electron
 * main process (NodeNext) and browser renderer (Vite/React).
 */

/** Specific heat capacity of liquid water at 298.15 K in J·g^-1·K^-1 (≡ kJ·kg^-1·K^-1). */
export const WATER_SPECIFIC_HEAT_J_PER_G_K = 4.184;

/** Specific heat capacity of fused quartz / silica cuvette at 298.15 K in J·g^-1·K^-1. */
export const QUARTZ_SPECIFIC_HEAT_J_PER_G_K = 0.739;

/** Standard AM1.5G 1-Sun solar irradiance in W·m^-2 (≡ 100 mW·cm^-2). */
export const ONE_SUN_IRRADIANCE_W_PER_M2 = 1000;

/** Pure water latent heat of vaporization at 100 °C (1 atm) in kJ·kg^-1 (IAPWS-IF97). */
export const WATER_LATENT_HEAT_100C_KJ_PER_KG = 2256.4;

/** Pure water latent heat of vaporization at 25 °C in kJ·kg^-1 (IAPWS-IF97). */
export const WATER_LATENT_HEAT_25C_KJ_PER_KG = 2441.7;

export interface PhotothermalTemperaturePoint {
  /** Elapsed experiment or cooling timestamp t in seconds. */
  readonly timeSec: number;
  /** Measured sample temperature T(t) in °C. */
  readonly tempC: number;
}

export interface ThermalMassComponent {
  /** Component identifier (e.g., "Aqueous dispersion", "Quartz cuvette", "Hydrogel disk"). */
  readonly label?: string;
  /** Mass m_i in grams (g). */
  readonly massGrams: number;
  /** Isobaric specific heat capacity C_{p,i} in J·g^-1·K^-1. */
  readonly specificHeatJPerGK: number;
}

export interface ResolvedThermalMassComponent {
  readonly label: string;
  readonly massGrams: number;
  readonly specificHeatJPerGK: number;
  /** Component heat capacity m_i · C_{p,i} in J·K^-1. */
  readonly heatCapacityJPerK: number;
}

export interface RoperCoolingEvaluatedPoint {
  readonly timeSec: number;
  /** Elapsed cooling time t - t_0 in seconds from onset of dark cooling. */
  readonly elapsedCoolingSec: number;
  readonly tempC: number;
  /** Dimensionless driving-force temperature θ = (T - T_amb) / (T_max - T_amb). */
  readonly theta: number;
  /** Linearized Roper abscissa -ln(θ) (`null` if θ <= 0). */
  readonly negLnTheta: number | null;
  /** Whether this point fell inside [minTheta, maxTheta] and was included in linear regression. */
  readonly includedInFit: boolean;
  /** Linear regression predicted cooling time τ_s · (-ln θ) + b in seconds (`null` if θ <= 0). */
  readonly fittedElapsedSec: number | null;
  /** Reconstructed Newtonian cooling temperature T_amb + ΔT_max · exp(-((t - t_0) - b) / τ_s) in °C. */
  readonly fittedTempC: number;
}

export interface RoperCoolingFitInput {
  /** Time-temperature cooling decay points after turning off the excitation source. */
  readonly coolingCurve: readonly PhotothermalTemperaturePoint[];
  /** Surrounding ambient temperature T_amb in °C. */
  readonly ambientTempC: number;
  /**
   * Steady-state maximum temperature T_max in °C at laser-off onset.
   * Defaults to the maximum temperature observed in `coolingCurve`.
   */
  readonly maxTempC?: number;
  /**
   * Lower bound on θ = (T - T_amb)/(T_max - T_amb) included in -ln(θ) regression
   * (excludes noisy asymptotic tail points where T ≈ T_amb; defaults to 1e-4).
   */
  readonly minTheta?: number;
  /** Upper bound on θ included in regression (defaults to 1.05). */
  readonly maxTheta?: number;
  /**
   * Force regression line t_cool = τ_s · (-ln θ) through the origin (b = 0).
   * Defaults to `false` (full slope-intercept OLS, invariant to small laser-off trigger offsets).
   */
  readonly fitThroughOrigin?: boolean;
}

export interface RoperCoolingFitResult {
  readonly ambientTempC: number;
  readonly maxTempC: number;
  readonly deltaTMaxK: number;
  /** Cooling onset timestamp t_0 in seconds. */
  readonly coolingOnsetTimeSec: number;
  /** Extracted system thermal relaxation time constant τ_s in seconds. */
  readonly tauSec: number;
  /** Linear fit intercept b in seconds (t_cool = τ_s · (-ln θ) + b). */
  readonly interceptSec: number;
  /** Coefficient of determination R^2 for t_cool vs. -ln(θ). */
  readonly rSquared: number;
  /** Root-mean-square error of fitted cooling time in seconds across included points. */
  readonly rmseSec: number;
  /** Root-mean-square error of reconstructed exponential temperature curve in °C across included points. */
  readonly tempRmseC: number;
  readonly usedPointCount: number;
  readonly excludedPointCount: number;
  readonly points: readonly RoperCoolingEvaluatedPoint[];
  readonly fitQualityWarning?: string;
}

export interface BlankSolventControlInput {
  /** Steady-state temperature elevation ΔT_max,0 = T_max,0 - T_amb,0 (K or °C) of pure solvent + container. */
  readonly deltaTMaxK?: number;
  /** Steady-state maximum temperature T_max,0 (°C) of pure solvent + container. */
  readonly maxTempC?: number;
  /** Ambient temperature T_amb,0 (°C) during blank measurement (defaults to sample `ambientTempC`). */
  readonly ambientTempC?: number;
  /** Optional blank thermal time constant τ_s,0 (s); if omitted and `coolingCurve` is omitted, sample `hS` is used. */
  readonly tauSec?: number;
  /** Optional blank dark-cooling curve to regress τ_s,0 directly. */
  readonly coolingCurve?: readonly PhotothermalTemperaturePoint[];
  /** Optional blank total heat capacity C_total,0 (J·K^-1); defaults to sample `totalHeatCapacityJPerK`. */
  readonly heatCapacityJPerK?: number;
}

export interface PhotothermalSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly sampleName?: string;
  readonly backgroundColor?: string;
}

export interface PhotothermalRoperInput {
  /** Surrounding ambient temperature T_amb in °C. */
  readonly ambientTempC: number;
  /**
   * Steady-state maximum temperature T_max in °C reached under laser irradiation.
   * Optional when `coolingCurve` is provided (defaults to peak temperature at cooling onset).
   */
  readonly maxTempC?: number;
  /**
   * Dark-cooling temperature profile (or full heating + cooling cycle if `laserOffTimeSec` is specified).
   * Either `coolingCurve` or pre-determined `tauSec` must be provided.
   */
  readonly coolingCurve?: readonly PhotothermalTemperaturePoint[];
  /**
   * Optional timestamp (s) at which the laser was turned off when passing a full heating + cooling curve.
   * All points with `timeSec >= laserOffTimeSec` are extracted as the dark cooling decay branch.
   */
  readonly laserOffTimeSec?: number;
  /** Pre-determined system thermal time constant τ_s in seconds (used when `coolingCurve` is omitted). */
  readonly tauSec?: number;
  /** Lower θ cutoff for cooling regression (defaults to 1e-4). */
  readonly minTheta?: number;
  /** Force cooling regression t = -τ_s ln(θ) through origin (defaults to false). */
  readonly fitThroughOrigin?: boolean;

  /** Explicit multi-component thermal mass list Σ m_i · C_{p,i}. */
  readonly thermalComponents?: readonly ThermalMassComponent[];
  /** Convenience shorthand: solution / dispersion mass in grams. */
  readonly solutionMassGrams?: number;
  /** Solution specific heat in J·g^-1·K^-1 (defaults to 4.184 J·g^-1·K^-1 for water). */
  readonly solutionSpecificHeatJPerGK?: number;
  /** Optional quartz cuvette / container effective mass in grams contributing to thermal inertia. */
  readonly containerMassGrams?: number;
  /** Container specific heat in J·g^-1·K^-1 (defaults to 0.739 J·g^-1·K^-1 for fused quartz). */
  readonly containerSpecificHeatJPerGK?: number;
  /** Direct override for total system heat capacity C_total = Σ m_i · C_{p,i} in J·K^-1. */
  readonly totalHeatCapacityJPerK?: number;

  /** Incident laser power I in Watts. */
  readonly laserPowerWatts?: number;
  /** Incident laser power I in milliwatts (mW). */
  readonly laserPowerMw?: number;
  /** Incident laser irradiance in W·cm^-2 (paired with `beamAreaCm2` when power is not given directly). */
  readonly irradianceWPerCm2?: number;
  /** Effective illuminated beam/spot cross-section in cm^2 (paired with `irradianceWPerCm2`). */
  readonly beamAreaCm2?: number;
  /** Optional excitation laser wavelength λ in nm (e.g., 808, 980, 1064) for annotation & reporting. */
  readonly wavelengthNm?: number;

  /**
   * UV-Vis-NIR absorbance A_λ at excitation wavelength λ (Beer-Lambert absorbed fraction = 1 - 10^(-A_λ)).
   * Provide either `absorbanceAtWavelength` or direct `absorptanceFraction`.
   */
  readonly absorbanceAtWavelength?: number;
  /**
   * Direct fraction of incident light absorbed f_abs in (0, 1] (e.g., 1 - R - T from integrating sphere
   * for solid membranes/films). Overrides `absorbanceAtWavelength` if provided.
   */
  readonly absorptanceFraction?: number;

  /** Pure-solvent + container baseline photothermal heat input Q_0 in Watts. */
  readonly baselineHeatWatts?: number;
  /** Pure-solvent + container baseline photothermal heat input Q_0 in milliwatts (mW). */
  readonly baselineHeatMw?: number;
  /** Blank pure-solvent control measurement from which Q_0 = hS_0 · ΔT_max,0 is automatically derived. */
  readonly blankControl?: BlankSolventControlInput;

  readonly sampleName?: string;
  readonly svgOptions?: PhotothermalSvgOptions;
}

export interface PhotothermalRoperResult {
  readonly sampleName?: string;
  readonly wavelengthNm?: number;
  readonly ambientTempC: number;
  readonly maxTempC: number;
  /** Steady-state temperature rise ΔT_max = T_max - T_amb in K (≡ °C). */
  readonly deltaTMaxK: number;
  readonly thermalComponents: readonly ResolvedThermalMassComponent[];
  /** Total system heat capacity C_total = Σ m_i · C_{p,i} in J·K^-1. */
  readonly totalHeatCapacityJPerK: number;
  /** System cooling time constant τ_s in seconds. */
  readonly tauSec: number;
  /** Detailed Roper cooling regression record when `coolingCurve` was supplied. */
  readonly coolingFit?: RoperCoolingFitResult;
  /** System lumped heat-transfer coefficient × area product hS = C_total / τ_s in W·K^-1. */
  readonly hSWattsPerK: number;
  /** System lumped heat-transfer constant hS in mW·K^-1. */
  readonly hSMwPerK: number;
  readonly incidentLaserPowerWatts: number;
  readonly incidentLaserPowerMw: number;
  readonly absorbanceAtWavelength?: number;
  /** Fraction of incident optical power absorbed by the sample (1 - 10^(-A_λ) or direct f_abs). */
  readonly absorptanceFraction: number;
  /** Optical power absorbed by the photothermal agent P_abs = I · f_abs in Watts. */
  readonly absorbedOpticalPowerWatts: number;
  /** Total steady-state heat dissipation Q_total = hS · (T_max - T_amb) in Watts. */
  readonly totalSteadyStateHeatWatts: number;
  /** Baseline solvent/container heat input Q_0 in Watts. */
  readonly baselineHeatWatts: number;
  /** Baseline solvent/container heat input Q_0 in milliwatts (mW). */
  readonly baselineHeatMw: number;
  /** Net nanoparticle/material photothermal heat generation Q_NP = hS · ΔT_max - Q_0 in Watts. */
  readonly netPhotothermalHeatWatts: number;
  /** Dimensionless Roper photothermal conversion efficiency η_PT = Q_NP / P_abs. */
  readonly etaPtFraction: number;
  /** Roper photothermal conversion efficiency percentage η_PT (%). */
  readonly etaPtPercent: number;
  /** External light-to-heat conversion efficiency (Q_NP / I) × 100% without absorption normalization. */
  readonly externalHeatingEfficiencyPercent: number;
  /** Steady-state thermal gain per unit incident laser power ΔT_max / I in K·W^-1. */
  readonly specificTempRiseKPerWatt: number;
  readonly warnings: readonly string[];
  /** Standalone publication-ready SVG plot (cooling decay + Roper linearized -ln(θ) fit). */
  readonly svg: string;
}

export interface GravimetricMassPoint {
  /** Timestamp t in seconds. */
  readonly timeSec: number;
  /** Measured balance mass reading (or cumulative evaporated mass) in grams. */
  readonly massGrams: number;
}

export interface GravimetricEvaporationFitInput {
  readonly massSeries: readonly GravimetricMassPoint[];
  /** Projected top solar absorber area A in cm^2. */
  readonly absorberAreaCm2: number;
  /**
   * Interpretation of `massGrams`:
   *   - `"remaining_mass"` (default): electronic balance mass decreases as water evaporates (dm/dt < 0).
   *   - `"cumulative_evaporated_mass"`: positive cumulative evaporated water mass increases with time (dm/dt > 0).
   */
  readonly mode?: "remaining_mass" | "cumulative_evaporated_mass";
}

export interface GravimetricEvaporationFitResult {
  readonly absorberAreaCm2: number;
  readonly pointCount: number;
  /** Mass evaporation rate dm_evap/dt in g·s^-1. */
  readonly massLossRateGramsPerSec: number;
  /** Mass evaporation rate in g·h^-1. */
  readonly massLossRateGramsPerHour: number;
  /** Areal evaporation flux m_dot in kg·m^-2·h^-1. */
  readonly evaporationRateKgPerM2H: number;
  /** Linear regression R^2 of mass vs. time. */
  readonly rSquared: number;
}

export interface HydrogelDarkEnthalpyControl {
  /** Dark evaporation rate of pure bulk water reference under identical ambient T & RH (kg·m^-2·h^-1). */
  readonly referenceWaterDarkRateKgPerM2H: number;
  /** Dark evaporation rate of the hydrogel/porous evaporator under identical ambient T & RH (kg·m^-2·h^-1). */
  readonly sampleDarkRateKgPerM2H: number;
  /** Ambient dark control temperature in °C (defaults to `initialWaterTempC` or 25 °C). */
  readonly darkTempC?: number;
}

export interface SolarEvaporationInput {
  /** Gross evaporation flux under solar illumination m_dot_light in kg·m^-2·h^-1. */
  readonly lightEvaporationRateKgPerM2H?: number;
  /** Raw gravimetric mass loss Δm in grams under solar illumination (paired with `absorberAreaCm2` & duration). */
  readonly massLossGrams?: number;
  /** Time-resolved balance mass readings under illumination (regressed linearly if provided). */
  readonly massLossSeries?: readonly GravimetricMassPoint[];
  readonly massSeriesMode?: "remaining_mass" | "cumulative_evaporated_mass";
  /** Projected illuminated absorber area in cm^2 (required when using `massLossGrams` or `massLossSeries`). */
  readonly absorberAreaCm2?: number;
  /** Illumination duration in seconds (when computing rate from `massLossGrams`). */
  readonly durationSec?: number;
  /** Illumination duration in hours (alternative to `durationSec` when using `massLossGrams`). */
  readonly durationHours?: number;

  /** Natural dark evaporation flux m_dot_dark in kg·m^-2·h^-1 subtracted from gross light flux (defaults to 0). */
  readonly darkEvaporationRateKgPerM2H?: number;
  /** Raw dark control mass loss in grams (paired with `absorberAreaCm2` and `darkDurationSec` / `durationSec`). */
  readonly darkMassLossGrams?: number;
  readonly darkDurationSec?: number;

  /** Initial bulk feed-water temperature T_0 in °C (defaults to 25 °C). */
  readonly initialWaterTempC?: number;
  /**
   * Steady-state interfacial vapor-generation surface temperature T_vap in °C (e.g., from IR thermal camera).
   * Defaults to `initialWaterTempC`.
   */
  readonly vaporizationTempC?: number;
  /** Specific heat capacity of liquid feed water in kJ·kg^-1·K^-1 (defaults to 4.184). */
  readonly liquidSpecificHeatKJPerKgK?: number;
  /**
   * Whether to include sensible heating enthalpy C_p · max(0, T_vap - T_0) in h_LV.
   * Defaults to `true`.
   */
  readonly includeSensibleHeat?: boolean;
  /**
   * Custom effective latent heat of vaporization ΔH_vap,eff in kJ·kg^-1
   * (e.g., DSC-measured reduced vaporization enthalpy E_equ for intermediate water in hydrogels).
   */
  readonly customVaporizationEnthalpyKJPerKg?: number;
  /**
   * Comparative dark-evaporation assay (Zhao & Yu et al., Nat. Nanotechnol. 2018) to estimate
   * cluster-reduced equivalent vaporization enthalpy E_equ = ΔH_vap(T_dark) · (m_water,dark / m_sample,dark).
   */
  readonly hydrogelDarkControl?: HydrogelDarkEnthalpyControl;

  /** Nominal 1-sun reference solar irradiance q_solar in W·m^-2 (defaults to 1000 W·m^-2). */
  readonly solarIrradianceWPerM2?: number;
  /** Alternative solar irradiance input in mW·cm^-2 (100 mW·cm^-2 ≡ 1000 W·m^-2). */
  readonly solarIrradianceMwPerCm2?: number;
  /** Optical solar concentration factor C_opt in suns (defaults to 1.0). */
  readonly opticalConcentration?: number;
  readonly sampleName?: string;
}

export interface SolarEvaporationResult {
  readonly sampleName?: string;
  readonly grossEvaporationRateKgPerM2H: number;
  readonly darkEvaporationRateKgPerM2H: number;
  /** Net solar-driven evaporation rate m_dot_net = m_dot_light - m_dot_dark in kg·m^-2·h^-1. */
  readonly netEvaporationRateKgPerM2H: number;
  /** Net solar-driven mass flux in SI units kg·m^-2·s^-1. */
  readonly netEvaporationFluxKgPerM2S: number;
  readonly gravimetricFit?: GravimetricEvaporationFitResult;
  readonly initialWaterTempC: number;
  readonly vaporizationTempC: number;
  /** Sensible heating contribution C_p · max(0, T_vap - T_0) included in h_LV (kJ·kg^-1). */
  readonly sensibleEnthalpyKJPerKg: number;
  /** Pure bulk water IAPWS latent heat of vaporization at T_vap (kJ·kg^-1). */
  readonly bulkWaterLatentHeatKJPerKg: number;
  /** Effective latent heat of vaporization used in efficiency calculation (kJ·kg^-1). */
  readonly effectiveLatentHeatKJPerKg: number;
  /** Total liquid-to-vapor phase-change enthalpy h_LV = q_sensible + ΔH_vap,eff (kJ·kg^-1). */
  readonly totalPhaseChangeEnthalpyKJPerKg: number;
  readonly opticalConcentration: number;
  readonly nominalSolarIrradianceWPerM2: number;
  /** Total incident solar power density C_opt · q_solar in W·m^-2. */
  readonly totalIncidentSolarFluxWPerM2: number;
  /** Net evaporative thermal power density m_dot_net,SI · h_LV in W·m^-2. */
  readonly evaporativeHeatFluxWPerM2: number;
  readonly sensibleHeatFluxWPerM2: number;
  readonly latentHeatFluxWPerM2: number;
  /** Dimensionless solar-to-vapor enthalpy conversion efficiency η_solar. */
  readonly solarToVaporEfficiencyFraction: number;
  /** Solar-to-vapor enthalpy conversion efficiency percentage η_solar (%). */
  readonly solarToVaporEfficiencyPercent: number;
  /** Latent-heat-only solar evaporation efficiency percentage (excluding sensible heat). */
  readonly latentOnlyEfficiencyPercent: number;
  /** Apparent efficiency percentage if pure bulk water enthalpy (sensible + bulk ΔH_vap(T_vap)) is used. */
  readonly bulkWaterReferenceEfficiencyPercent: number;
  /** Theoretical 100%-efficiency upper-bound evaporation rate at this h_LV and incident flux (kg·m^-2·h^-1). */
  readonly theoreticalMaxRateAt100PercentKgPerM2H: number;
  /** True when η_solar > 100% (indicative of environmental energy harvesting or uncalibrated hydrogel E_equ). */
  readonly exceedsSingleEffectLimit: boolean;
  readonly warnings: readonly string[];
}

function assertFiniteNumber(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function assertFiniteRange(
  value: number,
  name: string,
  min: number,
  max: number,
  inclusiveMin = true,
  inclusiveMax = true,
): void {
  assertFiniteNumber(value, name);
  const belowMin = inclusiveMin ? value < min : value <= min;
  const aboveMax = inclusiveMax ? value > max : value >= max;
  if (belowMin || aboveMax) {
    const left = inclusiveMin ? "[" : "(";
    const right = inclusiveMax ? "]" : ")";
    throw new RangeError(
      `${name} must lie within ${left}${min}, ${max}${right} (received ${value}).`,
    );
  }
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Evaluates pure liquid water latent heat of vaporization ΔH_vap(T) in kJ·kg^-1 (≡ J·g^-1)
 * using an IAPWS-IF97 saturated-steam cubic correlation accurate to < 0.02% across [0, 100] °C
 * and < 0.1% up to 150 °C:
 *   ΔH_vap(0 °C)   = 2500.90 kJ/kg
 *   ΔH_vap(25 °C)  = 2441.73 kJ/kg (IAPWS: 2441.7 kJ/kg)
 *   ΔH_vap(100 °C) = 2256.40 kJ/kg (IAPWS: 2256.4 kJ/kg)
 */
export function computeWaterLatentHeatVapKJPerKg(tempC: number): number {
  assertFiniteRange(tempC, "tempC", 0, 180, true, true);
  return 2500.9 - 2.358 * tempC - 1.8e-4 * tempC * tempC - 6.9e-6 * tempC * tempC * tempC;
}

/**
 * Computes reduced equivalent water vaporization enthalpy E_equ (kJ·kg^-1) in hydrophilic
 * hydrogels/aerogels from dark comparative evaporation rates (Zhao & Yu et al., Nat. Nanotechnol. 2018):
 *   E_equ = ΔH_vap,water(T_dark) · (m_dot_water,dark / m_dot_sample,dark)
 */
export function computeEffectiveHydrogelEnthalpyKJPerKg(
  control: HydrogelDarkEnthalpyControl,
): number {
  assertFiniteRange(
    control.referenceWaterDarkRateKgPerM2H,
    "referenceWaterDarkRateKgPerM2H",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  assertFiniteRange(
    control.sampleDarkRateKgPerM2H,
    "sampleDarkRateKgPerM2H",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  const darkTempC = control.darkTempC ?? 25;
  const bulkLatent = computeWaterLatentHeatVapKJPerKg(darkTempC);
  return (
    bulkLatent *
    (control.referenceWaterDarkRateKgPerM2H / control.sampleDarkRateKgPerM2H)
  );
}

/**
 * Fits Roper's dark cooling decay equation t - t_0 = -τ_s · ln(θ(t)) + b
 * where θ(t) = (T(t) - T_amb) / (T_max - T_amb) to extract system time constant τ_s.
 */
export function fitRoperCoolingTimeConstant(
  input: RoperCoolingFitInput,
): RoperCoolingFitResult {
  const { coolingCurve, ambientTempC } = input;
  assertFiniteRange(ambientTempC, "ambientTempC", -100, 500, true, true);

  if (!Array.isArray(coolingCurve) || coolingCurve.length < 2) {
    throw new RangeError("coolingCurve must contain at least 2 time-temperature points.");
  }

  for (let i = 0; i < coolingCurve.length; i++) {
    const pt = coolingCurve[i];
    assertFiniteNumber(pt.timeSec, `coolingCurve[${i}].timeSec`);
    assertFiniteRange(pt.tempC, `coolingCurve[${i}].tempC`, -100, 1200, true, true);
  }

  const sorted = [...coolingCurve].sort((a, b) => a.timeSec - b.timeSec);
  const observedPeakTempC = sorted.reduce(
    (acc, pt) => Math.max(acc, pt.tempC),
    Number.NEGATIVE_INFINITY,
  );
  const maxTempC = input.maxTempC ?? observedPeakTempC;
  assertFiniteRange(maxTempC, "maxTempC", -100, 1200, true, true);

  const deltaTMaxK = maxTempC - ambientTempC;
  if (deltaTMaxK <= 0) {
    throw new RangeError(
      `maxTempC (${maxTempC} °C) must be strictly greater than ambientTempC (${ambientTempC} °C).`,
    );
  }

  const minTheta = input.minTheta ?? 1e-4;
  const maxTheta = input.maxTheta ?? 1.05;
  assertFiniteRange(minTheta, "minTheta", 0, 1, false, false);
  assertFiniteRange(maxTheta, "maxTheta", minTheta, 2, false, true);

  const fitThroughOrigin = input.fitThroughOrigin ?? false;
  const coolingOnsetTimeSec = sorted[0].timeSec;

  const fitXs: number[] = [];
  const fitYs: number[] = [];

  const prelim = sorted.map((pt) => {
    const elapsedCoolingSec = pt.timeSec - coolingOnsetTimeSec;
    const theta = (pt.tempC - ambientTempC) / deltaTMaxK;
    const negLnTheta = theta > 0 ? -Math.log(theta) : null;
    const includedInFit =
      negLnTheta !== null && theta >= minTheta && theta <= maxTheta;
    if (includedInFit && negLnTheta !== null) {
      fitXs.push(negLnTheta);
      fitYs.push(elapsedCoolingSec);
    }
    return {
      timeSec: pt.timeSec,
      elapsedCoolingSec,
      tempC: pt.tempC,
      theta,
      negLnTheta,
      includedInFit,
    };
  });

  if (fitXs.length < 2) {
    throw new RangeError(
      `At least 2 cooling points must lie within theta in [${minTheta}, ${maxTheta}] (found ${fitXs.length}).`,
    );
  }

  const n = fitXs.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += fitXs[i];
    sumY += fitYs[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sumX2 = 0;
  let sumXY = 0;
  for (let i = 0; i < n; i++) {
    const dx = fitXs[i] - meanX;
    const dy = fitYs[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sumX2 += fitXs[i] * fitXs[i];
    sumXY += fitXs[i] * fitYs[i];
  }

  if (sxx <= 1e-18 || syy <= 1e-18) {
    throw new RangeError(
      "Cooling curve exhibits zero temperature or time variance; cannot determine tau_s.",
    );
  }

  let tauSec: number;
  let interceptSec: number;
  if (fitThroughOrigin) {
    if (sumX2 <= 1e-18) {
      throw new RangeError("Degenerate -ln(theta) values; cannot fit through origin.");
    }
    tauSec = sumXY / sumX2;
    interceptSec = 0;
  } else {
    tauSec = sxy / sxx;
    interceptSec = meanY - tauSec * meanX;
  }

  if (!Number.isFinite(tauSec) || tauSec <= 0) {
    throw new RangeError(
      `Extracted cooling time constant tau_s must be positive (received ${tauSec} s); verify cooling curve decays toward T_amb.`,
    );
  }

  let ssResTime = 0;
  let ssResTemp = 0;
  for (let i = 0; i < n; i++) {
    const predY = tauSec * fitXs[i] + interceptSec;
    const errY = fitYs[i] - predY;
    ssResTime += errY * errY;
  }

  const rawRSquared = 1 - ssResTime / syy;
  const rSquared = Math.max(0, Math.min(1, rawRSquared));
  const rmseSec = Math.sqrt(ssResTime / n);

  const evaluatedPoints: RoperCoolingEvaluatedPoint[] = prelim.map((p) => {
    const fittedElapsedSec =
      p.negLnTheta !== null ? tauSec * p.negLnTheta + interceptSec : null;
    const fittedTempC =
      ambientTempC +
      deltaTMaxK * Math.exp(-(p.elapsedCoolingSec - interceptSec) / tauSec);
    if (p.includedInFit) {
      const dT = p.tempC - fittedTempC;
      ssResTemp += dT * dT;
    }
    return {
      ...p,
      fittedElapsedSec,
      fittedTempC,
    };
  });

  const tempRmseC = Math.sqrt(ssResTemp / n);
  const fitQualityWarning =
    rSquared < 0.98
      ? `Cooling linearization R^2 = ${rSquared.toFixed(4)} (< 0.98): possible non-Newtonian convective draft, multi-compartment heat lag, or drifted ambient baseline T_amb.`
      : undefined;

  return {
    ambientTempC,
    maxTempC,
    deltaTMaxK,
    coolingOnsetTimeSec,
    tauSec,
    interceptSec,
    rSquared,
    rmseSec,
    tempRmseC,
    usedPointCount: n,
    excludedPointCount: prelim.length - n,
    points: evaluatedPoints,
    ...(fitQualityWarning ? { fitQualityWarning } : {}),
  };
}

function resolveThermalMass(input: PhotothermalRoperInput): {
  components: ResolvedThermalMassComponent[];
  totalHeatCapacityJPerK: number;
} {
  if (input.totalHeatCapacityJPerK !== undefined) {
    assertFiniteRange(
      input.totalHeatCapacityJPerK,
      "totalHeatCapacityJPerK",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    return {
      components: [
        {
          label: "Total system heat capacity",
          massGrams: 1,
          specificHeatJPerGK: input.totalHeatCapacityJPerK,
          heatCapacityJPerK: input.totalHeatCapacityJPerK,
        },
      ],
      totalHeatCapacityJPerK: input.totalHeatCapacityJPerK,
    };
  }

  const components: ResolvedThermalMassComponent[] = [];

  if (input.thermalComponents && input.thermalComponents.length > 0) {
    for (let i = 0; i < input.thermalComponents.length; i++) {
      const c = input.thermalComponents[i];
      assertFiniteRange(
        c.massGrams,
        `thermalComponents[${i}].massGrams`,
        0,
        Number.POSITIVE_INFINITY,
        false,
        false,
      );
      assertFiniteRange(
        c.specificHeatJPerGK,
        `thermalComponents[${i}].specificHeatJPerGK`,
        0,
        Number.POSITIVE_INFINITY,
        false,
        false,
      );
      components.push({
        label: c.label?.trim() || `Component ${i + 1}`,
        massGrams: c.massGrams,
        specificHeatJPerGK: c.specificHeatJPerGK,
        heatCapacityJPerK: c.massGrams * c.specificHeatJPerGK,
      });
    }
  }

  if (input.solutionMassGrams !== undefined) {
    assertFiniteRange(
      input.solutionMassGrams,
      "solutionMassGrams",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    const cpSol = input.solutionSpecificHeatJPerGK ?? WATER_SPECIFIC_HEAT_J_PER_G_K;
    assertFiniteRange(
      cpSol,
      "solutionSpecificHeatJPerGK",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    components.push({
      label: "Solution / dispersion",
      massGrams: input.solutionMassGrams,
      specificHeatJPerGK: cpSol,
      heatCapacityJPerK: input.solutionMassGrams * cpSol,
    });
  }

  if (input.containerMassGrams !== undefined && input.containerMassGrams > 0) {
    assertFiniteRange(
      input.containerMassGrams,
      "containerMassGrams",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    const cpCell =
      input.containerSpecificHeatJPerGK ?? QUARTZ_SPECIFIC_HEAT_J_PER_G_K;
    assertFiniteRange(
      cpCell,
      "containerSpecificHeatJPerGK",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    components.push({
      label: "Sample cell / cuvette",
      massGrams: input.containerMassGrams,
      specificHeatJPerGK: cpCell,
      heatCapacityJPerK: input.containerMassGrams * cpCell,
    });
  } else if (input.containerMassGrams !== undefined && input.containerMassGrams < 0) {
    throw new RangeError(
      `containerMassGrams cannot be negative (received ${input.containerMassGrams}).`,
    );
  }

  if (components.length === 0) {
    throw new RangeError(
      "System thermal mass must be specified via solutionMassGrams, thermalComponents, or totalHeatCapacityJPerK.",
    );
  }

  const totalHeatCapacityJPerK = components.reduce(
    (sum, c) => sum + c.heatCapacityJPerK,
    0,
  );
  return { components, totalHeatCapacityJPerK };
}

function resolveIncidentLaserPowerWatts(input: PhotothermalRoperInput): number {
  if (input.laserPowerWatts !== undefined) {
    assertFiniteRange(
      input.laserPowerWatts,
      "laserPowerWatts",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    return input.laserPowerWatts;
  }
  if (input.laserPowerMw !== undefined) {
    assertFiniteRange(
      input.laserPowerMw,
      "laserPowerMw",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    return input.laserPowerMw * 1e-3;
  }
  if (input.irradianceWPerCm2 !== undefined && input.beamAreaCm2 !== undefined) {
    assertFiniteRange(
      input.irradianceWPerCm2,
      "irradianceWPerCm2",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    assertFiniteRange(
      input.beamAreaCm2,
      "beamAreaCm2",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    return input.irradianceWPerCm2 * input.beamAreaCm2;
  }
  throw new RangeError(
    "Incident optical power must be specified via laserPowerWatts, laserPowerMw, or (irradianceWPerCm2 + beamAreaCm2).",
  );
}

function resolveBaselineHeatWatts(
  input: PhotothermalRoperInput,
  sampleAmbientTempC: number,
  sampleHSWattsPerK: number,
  sampleHeatCapacityJPerK: number,
): number {
  if (input.baselineHeatWatts !== undefined) {
    assertFiniteRange(
      input.baselineHeatWatts,
      "baselineHeatWatts",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    return input.baselineHeatWatts;
  }
  if (input.baselineHeatMw !== undefined) {
    assertFiniteRange(
      input.baselineHeatMw,
      "baselineHeatMw",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    return input.baselineHeatMw * 1e-3;
  }
  if (input.blankControl) {
    const bc = input.blankControl;
    const blankAmbC = bc.ambientTempC ?? sampleAmbientTempC;
    assertFiniteRange(blankAmbC, "blankControl.ambientTempC", -100, 500, true, true);

    let blankDeltaT: number;
    if (bc.deltaTMaxK !== undefined) {
      assertFiniteRange(
        bc.deltaTMaxK,
        "blankControl.deltaTMaxK",
        0,
        Number.POSITIVE_INFINITY,
        true,
        false,
      );
      blankDeltaT = bc.deltaTMaxK;
    } else if (bc.maxTempC !== undefined) {
      assertFiniteRange(bc.maxTempC, "blankControl.maxTempC", -100, 1200, true, true);
      blankDeltaT = bc.maxTempC - blankAmbC;
      if (blankDeltaT < 0) {
        throw new RangeError(
          `blankControl.maxTempC (${bc.maxTempC} °C) cannot be below blank ambient temperature (${blankAmbC} °C).`,
        );
      }
    } else if (bc.coolingCurve && bc.coolingCurve.length >= 2) {
      const peakBlank = bc.coolingCurve.reduce(
        (acc, p) => Math.max(acc, p.tempC),
        Number.NEGATIVE_INFINITY,
      );
      blankDeltaT = Math.max(0, peakBlank - blankAmbC);
    } else {
      throw new RangeError(
        "blankControl must specify deltaTMaxK, maxTempC, or coolingCurve.",
      );
    }

    if (blankDeltaT === 0) return 0;

    let blankTauSec: number | undefined;
    if (bc.tauSec !== undefined) {
      assertFiniteRange(
        bc.tauSec,
        "blankControl.tauSec",
        0,
        Number.POSITIVE_INFINITY,
        false,
        false,
      );
      blankTauSec = bc.tauSec;
    } else if (bc.coolingCurve && bc.coolingCurve.length >= 2) {
      const blankFit = fitRoperCoolingTimeConstant({
        coolingCurve: bc.coolingCurve,
        ambientTempC: blankAmbC,
        maxTempC: blankAmbC + blankDeltaT,
      });
      blankTauSec = blankFit.tauSec;
    }

    let blankHS = sampleHSWattsPerK;
    if (blankTauSec !== undefined) {
      const blankC = bc.heatCapacityJPerK ?? sampleHeatCapacityJPerK;
      assertFiniteRange(
        blankC,
        "blankControl.heatCapacityJPerK",
        0,
        Number.POSITIVE_INFINITY,
        false,
        false,
      );
      blankHS = blankC / blankTauSec;
    }
    return blankHS * blankDeltaT;
  }

  return 0;
}

/**
 * Renders a standalone dual-panel SVG figure for Roper Photothermal Analysis:
 *   - Left panel: Dark Cooling Temperature Decay T(t) (°C) with Newtonian exponential curve
 *   - Right panel: Linearized Roper Plot t_cool (s) vs. -ln(θ) with slope τ_s and R^2
 */
export function renderPhotothermalRoperSvg(
  data: {
    readonly sampleName?: string;
    readonly wavelengthNm?: number;
    readonly ambientTempC: number;
    readonly maxTempC: number;
    readonly tauSec: number;
    readonly hSMwPerK: number;
    readonly etaPtPercent: number;
    readonly coolingFit?: RoperCoolingFitResult;
  },
  options: PhotothermalSvgOptions = {},
): string {
  const width = options.width ?? 780;
  const height = options.height ?? 390;
  const bg = options.backgroundColor ?? "#ffffff";
  const sampleLabel = options.sampleName ?? data.sampleName;

  const titleSuffix = [
    sampleLabel?.trim(),
    data.wavelengthNm ? `@ ${data.wavelengthNm} nm` : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  const headerTitle =
    options.title?.trim() ||
    (titleSuffix
      ? `Roper Photothermal Efficiency Analysis · ${titleSuffix}`
      : "Roper Photothermal Cooling-Time-Constant Analysis");

  const padT = 66;
  const padB = 52;
  const panelH = Math.max(120, height - padT - padB);

  const leftX0 = 60;
  const panelW = Math.max(120, Math.floor((width - 175) / 2));
  const rightX0 = leftX0 + panelW + 64;

  // Prepare cooling curve coordinates (either measured fit points or synthetic exponential from tauSec)
  const fit = data.coolingFit;
  const deltaT = data.maxTempC - data.ambientTempC;

  const expCurveSamples: Array<{ t: number; tempC: number }> = [];
  const maxTimeSec =
    fit && fit.points.length > 0
      ? Math.max(10, fit.points[fit.points.length - 1].elapsedCoolingSec)
      : Math.max(10, 3 * data.tauSec);
  const intercept = fit?.interceptSec ?? 0;

  const numCurvePts = 40;
  for (let i = 0; i <= numCurvePts; i++) {
    const t = (maxTimeSec * i) / numCurvePts;
    const tempC =
      data.ambientTempC + deltaT * Math.exp(-(t - intercept) / data.tauSec);
    expCurveSamples.push({ t, tempC });
  }

  const tempMin = Math.floor(data.ambientTempC - Math.max(0.5, deltaT * 0.06));
  const tempMax = Math.ceil(data.maxTempC + Math.max(0.5, deltaT * 0.08));
  const tempSpan = Math.max(1, tempMax - tempMin);

  const sxLeft = (t: number): number =>
    leftX0 + Math.max(0, Math.min(1, t / maxTimeSec)) * panelW;
  const syLeft = (tempC: number): number =>
    padT + panelH - Math.max(0, Math.min(1, (tempC - tempMin) / tempSpan)) * panelH;

  const expPathD = expCurveSamples
    .map(
      (p, idx) =>
        `${idx === 0 ? "M" : "L"} ${sxLeft(p.t).toFixed(2)} ${syLeft(p.tempC).toFixed(2)}`,
    )
    .join(" ");

  const measuredCoolingMarkers = fit
    ? fit.points
        .map((pt) => {
          const cx = sxLeft(pt.elapsedCoolingSec);
          const cy = syLeft(pt.tempC);
          return `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="3.6" fill="${
            pt.includedInFit ? "#dc2626" : "#94a3b8"
          }" stroke="#ffffff" stroke-width="1.2" data-series="cooling-point" />`;
        })
        .join("\n    ")
    : "";

  // Right panel: t_cool vs -ln(theta)
  const validLinearPts = fit
    ? fit.points.filter((p) => p.includedInFit && p.negLnTheta !== null)
    : [];
  const maxNegLn =
    validLinearPts.length > 0
      ? Math.max(
          1,
          ...validLinearPts.map((p) => p.negLnTheta ?? 0),
        ) * 1.08
      : 3.0;
  const maxLinTime = Math.max(
    maxTimeSec,
    data.tauSec * maxNegLn + Math.max(0, intercept),
  );

  const sxRight = (negLn: number): number =>
    rightX0 + Math.max(0, Math.min(1, negLn / maxNegLn)) * panelW;
  const syRight = (t: number): number =>
    padT + panelH - Math.max(0, Math.min(1, t / maxLinTime)) * panelH;

  const lineStartT = intercept;
  const lineEndT = data.tauSec * maxNegLn + intercept;
  const roperLineSvg = `<line x1="${sxRight(0).toFixed(2)}" y1="${syRight(lineStartT).toFixed(2)}" x2="${sxRight(maxNegLn).toFixed(2)}" y2="${syRight(lineEndT).toFixed(2)}" stroke="#2563eb" stroke-width="2.2" data-series="roper-fit-line" />`;

  const linearMarkers = validLinearPts
    .map((pt) => {
      const cx = sxRight(pt.negLnTheta!);
      const cy = syRight(pt.elapsedCoolingSec);
      return `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="3.8" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.2" data-series="roper-point" />`;
    })
    .join("\n    ");

  const gridFracs = [0, 0.25, 0.5, 0.75, 1];
  const leftGridSvg = gridFracs
    .map((f) => {
      const y = padT + panelH * (1 - f);
      const tVal = tempMin + tempSpan * f;
      const x = leftX0 + panelW * f;
      const secVal = maxTimeSec * f;
      return [
        `<line x1="${leftX0}" y1="${y.toFixed(1)}" x2="${leftX0 + panelW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="0.9" />`,
        `<text x="${leftX0 - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#334155">${tVal.toFixed(1)}</text>`,
        `<text x="${x.toFixed(1)}" y="${padT + panelH + 17}" text-anchor="middle" font-size="10.5" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#334155">${secVal.toFixed(0)}</text>`,
      ].join("");
    })
    .join("\n    ");

  const rightGridSvg = gridFracs
    .map((f) => {
      const y = padT + panelH * (1 - f);
      const secVal = maxLinTime * f;
      const x = rightX0 + panelW * f;
      const lnVal = maxNegLn * f;
      return [
        `<line x1="${rightX0}" y1="${y.toFixed(1)}" x2="${rightX0 + panelW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="0.9" />`,
        `<text x="${rightX0 - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#334155">${secVal.toFixed(0)}</text>`,
        `<text x="${x.toFixed(1)}" y="${padT + panelH + 17}" text-anchor="middle" font-size="10.5" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#334155">${lnVal.toFixed(2)}</text>`,
      ].join("");
    })
    .join("\n    ");

  const badgeText = `η_PT = ${data.etaPtPercent.toFixed(2)}% | τ_s = ${data.tauSec.toFixed(1)} s | hS = ${data.hSMwPerK.toFixed(2)} mW/K`;
  const r2Annotation = fit
    ? `Slope τ_s = ${data.tauSec.toFixed(2)} s (R² = ${fit.rSquared.toFixed(4)})`
    : `τ_s = ${data.tauSec.toFixed(2)} s`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(headerTitle)}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="${escapeXml(bg)}" stroke="#cbd5e1" stroke-width="1" />
  <text x="${leftX0}" y="25" font-size="13.5" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#0f172a">${escapeXml(headerTitle)}</text>
  <text x="${leftX0}" y="44" font-size="11" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#475569">ΔT_max = ${(data.maxTempC - data.ambientTempC).toFixed(2)} K (T_max = ${data.maxTempC.toFixed(2)} °C, T_amb = ${data.ambientTempC.toFixed(2)} °C)</text>

  <g transform="translate(${width - 314}, 12)">
    <rect x="0" y="0" width="298" height="24" rx="12" fill="#ecfdf5" stroke="#6ee7b7" stroke-width="1" />
    <text x="149" y="15.5" text-anchor="middle" font-size="10.5" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#047857">${escapeXml(badgeText)}</text>
  </g>

  <!-- Left Panel: Dark Cooling Decay -->
  <g>
    ${leftGridSvg}
    <rect x="${leftX0}" y="${padT}" width="${panelW}" height="${panelH}" fill="none" stroke="#475569" stroke-width="1.2" />
    <path d="${expPathD}" fill="none" stroke="#ef4444" stroke-width="2.1" data-series="cooling-exp-curve" />
    ${measuredCoolingMarkers}
    <text x="${(leftX0 + panelW / 2).toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="11.5" font-weight="600" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#0f172a">Dark Cooling Time, t (s)</text>
    <text x="17" y="${(padT + panelH / 2).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#b91c1c" transform="rotate(-90 17 ${(padT + panelH / 2).toFixed(1)})">Temperature, T (°C)</text>
  </g>

  <!-- Right Panel: Roper -ln(theta) Linearization -->
  <g>
    ${rightGridSvg}
    <rect x="${rightX0}" y="${padT}" width="${panelW}" height="${panelH}" fill="none" stroke="#475569" stroke-width="1.2" />
    ${roperLineSvg}
    ${linearMarkers}
    <text x="${rightX0 + 10}" y="${padT + 18}" font-size="10.5" font-weight="600" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#1e3a8a">${escapeXml(r2Annotation)}</text>
    <text x="${(rightX0 + panelW / 2).toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="11.5" font-weight="600" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#0f172a">-ln(θ) = -ln[(T - T_amb)/(T_max - T_amb)]</text>
    <text x="${rightX0 - 36}" y="${(padT + panelH / 2).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" font-family="system-ui, -apple-system, Segoe UI, sans-serif" fill="#1d4ed8" transform="rotate(-90 ${rightX0 - 36} ${(padT + panelH / 2).toFixed(1)})">Cooling Time, t (s)</text>
  </g>
</svg>`;
}

/**
 * Evaluates Photothermal Conversion Efficiency (η_PT %) via Roper's cooling-time-constant method:
 *   hS = (Σ_i m_i · C_{p,i}) / τ_s
 *   η_PT = [hS · (T_max - T_amb) - Q_0] / [I · (1 - 10^(-A_λ))]
 */
export function computePhotothermalRoperEfficiency(
  input: PhotothermalRoperInput,
): PhotothermalRoperResult {
  assertFiniteRange(input.ambientTempC, "ambientTempC", -100, 500, true, true);

  if (input.wavelengthNm !== undefined) {
    assertFiniteRange(input.wavelengthNm, "wavelengthNm", 180, 3000, true, true);
  }

  // 1. Resolve thermal mass Σ m_i · C_{p,i}
  const { components: thermalComponents, totalHeatCapacityJPerK } =
    resolveThermalMass(input);

  // 2. Resolve dark cooling branch, T_max, and τ_s
  let coolingFit: RoperCoolingFitResult | undefined;
  let tauSec: number;
  let maxTempC: number;

  if (input.coolingCurve && input.coolingCurve.length > 0) {
    let branch = input.coolingCurve;
    if (input.laserOffTimeSec !== undefined) {
      assertFiniteNumber(input.laserOffTimeSec, "laserOffTimeSec");
      branch = input.coolingCurve.filter(
        (pt) => pt.timeSec >= input.laserOffTimeSec! - 1e-9,
      );
      if (branch.length < 2) {
        throw new RangeError(
          `Fewer than 2 cooling points found at or after laserOffTimeSec (${input.laserOffTimeSec} s).`,
        );
      }
    }

    const inferredMaxTempC =
      input.maxTempC ??
      branch.reduce((acc, pt) => Math.max(acc, pt.tempC), Number.NEGATIVE_INFINITY);

    coolingFit = fitRoperCoolingTimeConstant({
      coolingCurve: branch,
      ambientTempC: input.ambientTempC,
      maxTempC: inferredMaxTempC,
      minTheta: input.minTheta,
      fitThroughOrigin: input.fitThroughOrigin,
    });
    tauSec = coolingFit.tauSec;
    maxTempC = coolingFit.maxTempC;
  } else if (input.tauSec !== undefined) {
    assertFiniteRange(
      input.tauSec,
      "tauSec",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    if (input.maxTempC === undefined) {
      throw new RangeError(
        "maxTempC is required when tauSec is provided without coolingCurve.",
      );
    }
    assertFiniteRange(input.maxTempC, "maxTempC", -100, 1200, true, true);
    if (input.maxTempC <= input.ambientTempC) {
      throw new RangeError(
        `maxTempC (${input.maxTempC} °C) must exceed ambientTempC (${input.ambientTempC} °C).`,
      );
    }
    tauSec = input.tauSec;
    maxTempC = input.maxTempC;
  } else {
    throw new RangeError(
      "Either coolingCurve or pre-determined tauSec must be provided.",
    );
  }

  const deltaTMaxK = maxTempC - input.ambientTempC;

  // 3. System heat-transfer coefficient × area product hS
  const hSWattsPerK = totalHeatCapacityJPerK / tauSec;
  const hSMwPerK = hSWattsPerK * 1e3;

  // 4. Incident optical power & absorbed fraction (1 - 10^(-A_λ))
  const incidentLaserPowerWatts = resolveIncidentLaserPowerWatts(input);
  const incidentLaserPowerMw = incidentLaserPowerWatts * 1e3;

  let absorptanceFraction: number;
  if (input.absorptanceFraction !== undefined) {
    assertFiniteRange(
      input.absorptanceFraction,
      "absorptanceFraction",
      0,
      1,
      false,
      true,
    );
    absorptanceFraction = input.absorptanceFraction;
  } else if (input.absorbanceAtWavelength !== undefined) {
    assertFiniteRange(
      input.absorbanceAtWavelength,
      "absorbanceAtWavelength",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    absorptanceFraction = 1 - 10 ** -input.absorbanceAtWavelength;
  } else {
    throw new RangeError(
      "Optical absorption must be specified via absorbanceAtWavelength (A_λ > 0) or absorptanceFraction in (0, 1].",
    );
  }

  const absorbedOpticalPowerWatts = incidentLaserPowerWatts * absorptanceFraction;

  // 5. Baseline solvent/cell heat Q_0 and net photothermal efficiency η_PT
  const totalSteadyStateHeatWatts = hSWattsPerK * deltaTMaxK;
  const baselineHeatWatts = resolveBaselineHeatWatts(
    input,
    input.ambientTempC,
    hSWattsPerK,
    totalHeatCapacityJPerK,
  );
  const baselineHeatMw = baselineHeatWatts * 1e3;
  const netPhotothermalHeatWatts = totalSteadyStateHeatWatts - baselineHeatWatts;

  const etaPtFraction = netPhotothermalHeatWatts / absorbedOpticalPowerWatts;
  const etaPtPercent = etaPtFraction * 100;
  const externalHeatingEfficiencyPercent =
    (netPhotothermalHeatWatts / incidentLaserPowerWatts) * 100;
  const specificTempRiseKPerWatt = deltaTMaxK / incidentLaserPowerWatts;

  const warnings: string[] = [];
  if (coolingFit?.fitQualityWarning) {
    warnings.push(coolingFit.fitQualityWarning);
  }
  if (netPhotothermalHeatWatts < 0) {
    warnings.push(
      `Baseline heat Q_0 (${baselineHeatMw.toFixed(2)} mW) exceeds total steady-state heat hS·ΔT_max (${(
        totalSteadyStateHeatWatts * 1e3
      ).toFixed(2)} mW), yielding negative η_PT.`,
    );
  }
  if (etaPtPercent > 100) {
    warnings.push(
      `Computed η_PT = ${etaPtPercent.toFixed(2)}% exceeds 100% energy conservation limit: check whether quartz cuvette thermal mass m_cell·C_p,cell was over-counted, laser power I was underestimated at sample face, or scattering inflated apparent A_λ.`,
    );
  }
  if (
    input.absorbanceAtWavelength !== undefined &&
    input.absorbanceAtWavelength > 3.0
  ) {
    warnings.push(
      `High optical density A_λ = ${input.absorbanceAtWavelength.toFixed(2)} (> 3.0): >99.9% of photons are absorbed near the front window, creating steep spatial temperature gradients that can bias single-point thermocouple T_max.`,
    );
  }

  const svg = renderPhotothermalRoperSvg(
    {
      sampleName: input.sampleName,
      wavelengthNm: input.wavelengthNm,
      ambientTempC: input.ambientTempC,
      maxTempC,
      tauSec,
      hSMwPerK,
      etaPtPercent,
      coolingFit,
    },
    input.svgOptions,
  );

  return {
    ...(input.sampleName ? { sampleName: input.sampleName } : {}),
    ...(input.wavelengthNm !== undefined ? { wavelengthNm: input.wavelengthNm } : {}),
    ambientTempC: input.ambientTempC,
    maxTempC,
    deltaTMaxK,
    thermalComponents,
    totalHeatCapacityJPerK,
    tauSec,
    ...(coolingFit ? { coolingFit } : {}),
    hSWattsPerK,
    hSMwPerK,
    incidentLaserPowerWatts,
    incidentLaserPowerMw,
    ...(input.absorbanceAtWavelength !== undefined
      ? { absorbanceAtWavelength: input.absorbanceAtWavelength }
      : {}),
    absorptanceFraction,
    absorbedOpticalPowerWatts,
    totalSteadyStateHeatWatts,
    baselineHeatWatts,
    baselineHeatMw,
    netPhotothermalHeatWatts,
    etaPtFraction,
    etaPtPercent,
    externalHeatingEfficiencyPercent,
    specificTempRiseKPerWatt,
    warnings,
    svg,
  };
}

/**
 * Regresses electronic-balance gravimetric mass vs. time readings to extract
 * steady-state solar evaporation flux m_dot in kg·m^-2·h^-1.
 */
export function fitGravimetricEvaporationRate(
  input: GravimetricEvaporationFitInput,
): GravimetricEvaporationFitResult {
  assertFiniteRange(
    input.absorberAreaCm2,
    "absorberAreaCm2",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );
  if (!Array.isArray(input.massSeries) || input.massSeries.length < 2) {
    throw new RangeError("massSeries must contain at least 2 time-mass points.");
  }

  for (let i = 0; i < input.massSeries.length; i++) {
    assertFiniteNumber(input.massSeries[i].timeSec, `massSeries[${i}].timeSec`);
    assertFiniteNumber(input.massSeries[i].massGrams, `massSeries[${i}].massGrams`);
  }

  const sorted = [...input.massSeries].sort((a, b) => a.timeSec - b.timeSec);
  const n = sorted.length;

  let sumT = 0;
  let sumM = 0;
  for (let i = 0; i < n; i++) {
    sumT += sorted[i].timeSec;
    sumM += sorted[i].massGrams;
  }
  const meanT = sumT / n;
  const meanM = sumM / n;

  let stt = 0;
  let smm = 0;
  let stm = 0;
  for (let i = 0; i < n; i++) {
    const dt = sorted[i].timeSec - meanT;
    const dm = sorted[i].massGrams - meanM;
    stt += dt * dt;
    smm += dm * dm;
    stm += dt * dm;
  }

  if (stt <= 1e-18) {
    throw new RangeError("massSeries timestamps have zero variance.");
  }

  const slopeGramsPerSec = stm / stt;
  const interceptGrams = meanM - slopeGramsPerSec * meanT;
  const mode = input.mode ?? "remaining_mass";
  const massLossRateGramsPerSec =
    mode === "remaining_mass" ? -slopeGramsPerSec : slopeGramsPerSec;

  if (massLossRateGramsPerSec < 0) {
    throw new RangeError(
      `Computed evaporation mass-loss rate is negative (${massLossRateGramsPerSec.toExponential(3)} g/s) under mode="${mode}".`,
    );
  }

  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = slopeGramsPerSec * sorted[i].timeSec + interceptGrams;
    const err = sorted[i].massGrams - pred;
    ssRes += err * err;
  }
  const rSquared = smm <= 1e-18 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / smm));

  const massLossRateGramsPerHour = massLossRateGramsPerSec * 3600;
  // (g/h * 1e-3 kg/g) / (cm^2 * 1e-4 m^2/cm^2) = 10 * (g/h) / cm^2
  const evaporationRateKgPerM2H =
    (10 * massLossRateGramsPerHour) / input.absorberAreaCm2;

  return {
    absorberAreaCm2: input.absorberAreaCm2,
    pointCount: n,
    massLossRateGramsPerSec,
    massLossRateGramsPerHour,
    evaporationRateKgPerM2H,
    rSquared,
  };
}

/**
 * Evaluates Interfacial Solar Evaporation / Steam Generation Enthalpy Efficiency:
 *   m_dot_net = m_dot_light - m_dot_dark
 *   h_LV = C_{p,liq} · max(0, T_vap - T_0) + ΔH_vap,eff(T_vap)
 *   η_solar = (m_dot_net,SI · h_LV) / (C_opt · q_solar)
 */
export function computeSolarEvaporationEfficiency(
  input: SolarEvaporationInput,
): SolarEvaporationResult {
  // 1. Resolve gross light evaporation rate (kg m^-2 h^-1)
  let grossEvaporationRateKgPerM2H: number;
  let gravimetricFit: GravimetricEvaporationFitResult | undefined;

  if (input.lightEvaporationRateKgPerM2H !== undefined) {
    assertFiniteRange(
      input.lightEvaporationRateKgPerM2H,
      "lightEvaporationRateKgPerM2H",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    grossEvaporationRateKgPerM2H = input.lightEvaporationRateKgPerM2H;
  } else if (input.massLossSeries && input.massLossSeries.length >= 2) {
    if (input.absorberAreaCm2 === undefined) {
      throw new RangeError(
        "absorberAreaCm2 is required when computing evaporation rate from massLossSeries.",
      );
    }
    gravimetricFit = fitGravimetricEvaporationRate({
      massSeries: input.massLossSeries,
      absorberAreaCm2: input.absorberAreaCm2,
      mode: input.massSeriesMode,
    });
    grossEvaporationRateKgPerM2H = gravimetricFit.evaporationRateKgPerM2H;
  } else if (input.massLossGrams !== undefined) {
    assertFiniteRange(
      input.massLossGrams,
      "massLossGrams",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    if (input.absorberAreaCm2 === undefined) {
      throw new RangeError(
        "absorberAreaCm2 is required when computing evaporation rate from massLossGrams.",
      );
    }
    assertFiniteRange(
      input.absorberAreaCm2,
      "absorberAreaCm2",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );

    let durationHours: number;
    if (input.durationHours !== undefined) {
      assertFiniteRange(
        input.durationHours,
        "durationHours",
        0,
        Number.POSITIVE_INFINITY,
        false,
        false,
      );
      durationHours = input.durationHours;
    } else if (input.durationSec !== undefined) {
      assertFiniteRange(
        input.durationSec,
        "durationSec",
        0,
        Number.POSITIVE_INFINITY,
        false,
        false,
      );
      durationHours = input.durationSec / 3600;
    } else {
      throw new RangeError(
        "durationSec or durationHours is required when using massLossGrams.",
      );
    }

    grossEvaporationRateKgPerM2H =
      (10 * input.massLossGrams) / (input.absorberAreaCm2 * durationHours);
  } else {
    throw new RangeError(
      "Evaporation rate must be provided via lightEvaporationRateKgPerM2H, massLossSeries, or massLossGrams.",
    );
  }

  // 2. Resolve dark evaporation rate (kg m^-2 h^-1)
  let darkEvaporationRateKgPerM2H = 0;
  if (input.darkEvaporationRateKgPerM2H !== undefined) {
    assertFiniteRange(
      input.darkEvaporationRateKgPerM2H,
      "darkEvaporationRateKgPerM2H",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    darkEvaporationRateKgPerM2H = input.darkEvaporationRateKgPerM2H;
  } else if (input.darkMassLossGrams !== undefined) {
    assertFiniteRange(
      input.darkMassLossGrams,
      "darkMassLossGrams",
      0,
      Number.POSITIVE_INFINITY,
      true,
      false,
    );
    if (input.absorberAreaCm2 === undefined) {
      throw new RangeError(
        "absorberAreaCm2 is required when using darkMassLossGrams.",
      );
    }
    assertFiniteRange(
      input.absorberAreaCm2,
      "absorberAreaCm2",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    const darkSec =
      input.darkDurationSec ??
      input.durationSec ??
      (input.durationHours !== undefined ? input.durationHours * 3600 : undefined);
    if (darkSec === undefined) {
      throw new RangeError(
        "darkDurationSec (or durationSec / durationHours) is required when using darkMassLossGrams.",
      );
    }
    assertFiniteRange(darkSec, "darkDurationSec", 0, Number.POSITIVE_INFINITY, false, false);
    darkEvaporationRateKgPerM2H =
      (10 * input.darkMassLossGrams) / (input.absorberAreaCm2 * (darkSec / 3600));
  }

  if (darkEvaporationRateKgPerM2H > grossEvaporationRateKgPerM2H) {
    throw new RangeError(
      `darkEvaporationRateKgPerM2H (${darkEvaporationRateKgPerM2H.toFixed(4)}) cannot exceed gross light evaporation rate (${grossEvaporationRateKgPerM2H.toFixed(4)}).`,
    );
  }

  const netEvaporationRateKgPerM2H =
    grossEvaporationRateKgPerM2H - darkEvaporationRateKgPerM2H;
  const netEvaporationFluxKgPerM2S = netEvaporationRateKgPerM2H / 3600;

  // 3. Resolve sensible + latent phase-change enthalpy h_LV (kJ kg^-1)
  const initialWaterTempC = input.initialWaterTempC ?? 25;
  assertFiniteRange(initialWaterTempC, "initialWaterTempC", 0, 150, true, true);

  const vaporizationTempC = input.vaporizationTempC ?? initialWaterTempC;
  assertFiniteRange(vaporizationTempC, "vaporizationTempC", 0, 180, true, true);

  const cpLiq = input.liquidSpecificHeatKJPerKgK ?? WATER_SPECIFIC_HEAT_J_PER_G_K;
  assertFiniteRange(
    cpLiq,
    "liquidSpecificHeatKJPerKgK",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );

  const includeSensibleHeat = input.includeSensibleHeat ?? true;
  const rawSensible = cpLiq * Math.max(0, vaporizationTempC - initialWaterTempC);
  const sensibleEnthalpyKJPerKg = includeSensibleHeat ? rawSensible : 0;

  const bulkWaterLatentHeatKJPerKg = computeWaterLatentHeatVapKJPerKg(vaporizationTempC);

  let effectiveLatentHeatKJPerKg: number;
  if (input.customVaporizationEnthalpyKJPerKg !== undefined) {
    assertFiniteRange(
      input.customVaporizationEnthalpyKJPerKg,
      "customVaporizationEnthalpyKJPerKg",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    effectiveLatentHeatKJPerKg = input.customVaporizationEnthalpyKJPerKg;
  } else if (input.hydrogelDarkControl) {
    effectiveLatentHeatKJPerKg = computeEffectiveHydrogelEnthalpyKJPerKg({
      ...input.hydrogelDarkControl,
      darkTempC: input.hydrogelDarkControl.darkTempC ?? initialWaterTempC,
    });
  } else {
    effectiveLatentHeatKJPerKg = bulkWaterLatentHeatKJPerKg;
  }

  const totalPhaseChangeEnthalpyKJPerKg =
    sensibleEnthalpyKJPerKg + effectiveLatentHeatKJPerKg;
  const bulkReferenceTotalEnthalpyKJPerKg =
    sensibleEnthalpyKJPerKg + bulkWaterLatentHeatKJPerKg;

  // 4. Incident solar irradiance C_opt * q_solar (W m^-2)
  let nominalSolarIrradianceWPerM2: number;
  if (input.solarIrradianceWPerM2 !== undefined) {
    assertFiniteRange(
      input.solarIrradianceWPerM2,
      "solarIrradianceWPerM2",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    nominalSolarIrradianceWPerM2 = input.solarIrradianceWPerM2;
  } else if (input.solarIrradianceMwPerCm2 !== undefined) {
    assertFiniteRange(
      input.solarIrradianceMwPerCm2,
      "solarIrradianceMwPerCm2",
      0,
      Number.POSITIVE_INFINITY,
      false,
      false,
    );
    // 1 mW/cm^2 = 10 W/m^2 (100 mW/cm^2 = 1000 W/m^2)
    nominalSolarIrradianceWPerM2 = input.solarIrradianceMwPerCm2 * 10;
  } else {
    nominalSolarIrradianceWPerM2 = ONE_SUN_IRRADIANCE_W_PER_M2;
  }

  const opticalConcentration = input.opticalConcentration ?? 1.0;
  assertFiniteRange(
    opticalConcentration,
    "opticalConcentration",
    0,
    Number.POSITIVE_INFINITY,
    false,
    false,
  );

  const totalIncidentSolarFluxWPerM2 =
    opticalConcentration * nominalSolarIrradianceWPerM2;

  // 5. Heat fluxes (W m^-2) & solar-to-vapor efficiencies
  const sensibleHeatFluxWPerM2 =
    netEvaporationFluxKgPerM2S * (sensibleEnthalpyKJPerKg * 1e3);
  const latentHeatFluxWPerM2 =
    netEvaporationFluxKgPerM2S * (effectiveLatentHeatKJPerKg * 1e3);
  const evaporativeHeatFluxWPerM2 =
    netEvaporationFluxKgPerM2S * (totalPhaseChangeEnthalpyKJPerKg * 1e3);

  const solarToVaporEfficiencyFraction =
    evaporativeHeatFluxWPerM2 / totalIncidentSolarFluxWPerM2;
  const solarToVaporEfficiencyPercent = solarToVaporEfficiencyFraction * 100;

  const latentOnlyEfficiencyPercent =
    (latentHeatFluxWPerM2 / totalIncidentSolarFluxWPerM2) * 100;

  const bulkWaterReferenceEfficiencyPercent =
    ((netEvaporationFluxKgPerM2S * (bulkReferenceTotalEnthalpyKJPerKg * 1e3)) /
      totalIncidentSolarFluxWPerM2) *
    100;

  const theoreticalMaxRateAt100PercentKgPerM2H =
    (3.6 * totalIncidentSolarFluxWPerM2) / totalPhaseChangeEnthalpyKJPerKg;

  const exceedsSingleEffectLimit = solarToVaporEfficiencyPercent > 100;

  const warnings: string[] = [];
  if (darkEvaporationRateKgPerM2H === 0) {
    warnings.push(
      "darkEvaporationRateKgPerM2H = 0: remember to subtract natural dark evaporation rate measured at identical ambient temperature and relative humidity.",
    );
  }
  if (vaporizationTempC < initialWaterTempC) {
    warnings.push(
      `Surface evaporation temperature T_vap (${vaporizationTempC.toFixed(1)} °C) is below bulk feed temperature (${initialWaterTempC.toFixed(1)} °C): 3D cold-surface environmental convective heat harvesting may contribute energy beyond solar input.`,
    );
  }
  if (exceedsSingleEffectLimit) {
    warnings.push(
      `Solar-to-vapor efficiency (${solarToVaporEfficiencyPercent.toFixed(2)}%) exceeds the 100% single-effect solar thermodynamic limit (max ${theoreticalMaxRateAt100PercentKgPerM2H.toFixed(3)} kg·m^-2·h^-1): verify dark-evaporation subtraction, aperture masking against stray side-illumination, environmental convective heat gain (3D evaporator), or reduced hydrogel water-cluster enthalpy E_equ via DSC.`,
    );
  }

  return {
    ...(input.sampleName ? { sampleName: input.sampleName } : {}),
    grossEvaporationRateKgPerM2H,
    darkEvaporationRateKgPerM2H,
    netEvaporationRateKgPerM2H,
    netEvaporationFluxKgPerM2S,
    ...(gravimetricFit ? { gravimetricFit } : {}),
    initialWaterTempC,
    vaporizationTempC,
    sensibleEnthalpyKJPerKg,
    bulkWaterLatentHeatKJPerKg,
    effectiveLatentHeatKJPerKg,
    totalPhaseChangeEnthalpyKJPerKg,
    opticalConcentration,
    nominalSolarIrradianceWPerM2,
    totalIncidentSolarFluxWPerM2,
    evaporativeHeatFluxWPerM2,
    sensibleHeatFluxWPerM2,
    latentHeatFluxWPerM2,
    solarToVaporEfficiencyFraction,
    solarToVaporEfficiencyPercent,
    latentOnlyEfficiencyPercent,
    bulkWaterReferenceEfficiencyPercent,
    theoreticalMaxRateAt100PercentKgPerM2H,
    exceedsSingleEffectLimit,
    warnings,
  };
}
