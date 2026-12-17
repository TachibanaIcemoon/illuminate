/**
 * Deterministic Centrifuge Rotor Kinematics, Svedberg k-Factor, Stokes Nanoparticle
 * Sedimentation & Cross-Rotor Protocol Transfer Scientific Engine:
 *
 *  1. Exact RPM <-> RCF (x g) conversions:
 *       RCF = 1.118e-5 * r_cm * RPM^2
 *  2. Rotor clearing factor (k-factor) & Svedberg pelleting time:
 *       k = 2.533e5 * ln(r_max / r_min) / (RPM / 1000)^2
 *       t_hr = k / S
 *     plus partial-fill radial meniscus adjustment and medium viscosity/buoyancy
 *     correction (S_20,w -> S_T,m).
 *  3. Stokes low-Reynolds spherical nanoparticle / vesicle / organelle sedimentation:
 *       s = (rho_p - rho_m) * d^2 / (18 * eta)
 *     yielding exact Stokes Svedberg coefficient S, pelleting/flotation clearing time,
 *     minimum cleared cutoff diameter d_min, uniform-tube partial pelleting fraction,
 *     Reynolds creeping-flow audit, and Stokes-Einstein Brownian Peclet number.
 *  4. Cross-rotor protocol transfer (exact k-factor clearing equivalence or matched
 *     r_max / r_avg RCF) with hardware max-RPM clamping and differential cascade cutoffs.
 */

/**
 * Standard centrifuge nomogram RCF constant in cm^-1 min^2:
 *   (2 * pi / 60)^2 * (0.01 m/cm) / (9.80665 m/s^2) = 1.1179265e-5 ≈ 1.118e-5.
 */
export const RCF_COEFFICIENT_CM = 1.118e-5;

/**
 * Standard rotor clearing factor (k-factor) constant:
 *   1 / (3600 s/hr * 1e-13 s/S * (2 * pi / 60)^2 * 1e6) = 2.5e6 / pi^2 ≈ 2.533e5.
 */
export const K_FACTOR_COEFFICIENT = 2.533e5;

/** Definition of 1 Svedberg unit in seconds (1 S = 10^-13 s). */
export const SVEDBERG_UNIT_SECONDS = 1e-13;

/** 2019 SI exact Boltzmann constant k_B (J K^-1). */
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;

/** Pure air-free liquid water density at 20.0 °C (g cm^-3, Kell 1975). */
export const STANDARD_WATER_20C_DENSITY_G_PER_CM3 = 0.998204;

/** Pure liquid water dynamic viscosity at 20.0 °C (mPa·s = cP, CRC / Kestin 1978). */
export const STANDARD_WATER_20C_VISCOSITY_MPAS = 1.002;

// ============================================================================
// Rotor Geometry & Reference Presets
// ============================================================================

export type RotorArchitecture =
  | "fixed_angle"
  | "swinging_bucket"
  | "vertical"
  | "near_vertical";

export interface RotorGeometry {
  readonly name?: string;
  readonly rotorType?: RotorArchitecture;
  /** Minimum radial distance from spin axis to liquid meniscus at full fill (cm). */
  readonly rMinCm: number;
  /** Maximum radial distance from spin axis to outermost tube bottom (cm). */
  readonly rMaxCm: number;
  /** Optional explicit average radius (cm); defaults to 0.5 * (rMinCm + rMaxCm). */
  readonly rAvgCm?: number;
  /** Optional manufacturer maximum rated speed (RPM). */
  readonly maxRpm?: number;
}

/**
 * Authentic published rotor geometry specifications for common benchtop and
 * preparative ultracentrifuge rotors.
 */
export const COMMON_ROTOR_PRESETS: Readonly<Record<string, RotorGeometry>> = {
  eppendorf_fa_45_24_11: {
    name: "Eppendorf FA-45-24-11 (24 x 1.5/2.0 mL Fixed-Angle)",
    rotorType: "fixed_angle",
    rMinCm: 4.5,
    rMaxCm: 8.4,
    maxRpm: 15000,
  },
  beckman_sw_41_ti: {
    name: "Beckman Coulter SW 41 Ti (6 x 13.2 mL Swinging-Bucket)",
    rotorType: "swinging_bucket",
    rMinCm: 6.67,
    rMaxCm: 15.31,
    rAvgCm: 10.99,
    maxRpm: 41000,
  },
  beckman_sw_32_ti: {
    name: "Beckman Coulter SW 32 Ti (6 x 38.5 mL Swinging-Bucket)",
    rotorType: "swinging_bucket",
    rMinCm: 6.7,
    rMaxCm: 15.3,
    rAvgCm: 11.0,
    maxRpm: 32000,
  },
  beckman_type_70_ti: {
    name: "Beckman Coulter Type 70 Ti (8 x 39 mL Fixed-Angle)",
    rotorType: "fixed_angle",
    rMinCm: 3.95,
    rMaxCm: 9.19,
    rAvgCm: 6.57,
    maxRpm: 70000,
  },
  beckman_tla_100_3: {
    name: "Beckman Coulter TLA-100.3 (6 x 3.5 mL Tabletop Ultracentrifuge)",
    rotorType: "fixed_angle",
    rMinCm: 2.55,
    rMaxCm: 4.84,
    rAvgCm: 3.7,
    maxRpm: 100000,
  },
};

export interface RotorSpeedSpec {
  readonly rpm?: number;
  readonly rcfMaxXg?: number;
  readonly rcfAvgXg?: number;
  readonly rcfMinXg?: number;
}

// ============================================================================
// Internal Validation Helpers
// ============================================================================

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive finite number (received ${value}).`);
  }
}

function validateRotorGeometry(rotor: RotorGeometry): {
  rMinCm: number;
  rAvgCm: number;
  rMaxCm: number;
  maxRpm: number | null;
} {
  assertPositiveFinite(rotor.rMinCm, "rotor.rMinCm");
  assertPositiveFinite(rotor.rMaxCm, "rotor.rMaxCm");
  if (rotor.rMaxCm <= rotor.rMinCm) {
    throw new Error(
      `rotor.rMaxCm (${rotor.rMaxCm} cm) must be strictly greater than rotor.rMinCm (${rotor.rMinCm} cm).`,
    );
  }

  const rAvgCm =
    rotor.rAvgCm !== undefined
      ? rotor.rAvgCm
      : 0.5 * (rotor.rMinCm + rotor.rMaxCm);
  assertPositiveFinite(rAvgCm, "rotor.rAvgCm");
  if (rAvgCm < rotor.rMinCm || rAvgCm > rotor.rMaxCm) {
    throw new Error(
      `rotor.rAvgCm (${rAvgCm} cm) must lie within [rMinCm, rMaxCm] ([${rotor.rMinCm}, ${rotor.rMaxCm}] cm).`,
    );
  }

  let maxRpm: number | null = null;
  if (rotor.maxRpm !== undefined) {
    assertPositiveFinite(rotor.maxRpm, "rotor.maxRpm");
    maxRpm = rotor.maxRpm;
  }

  return {
    rMinCm: rotor.rMinCm,
    rAvgCm,
    rMaxCm: rotor.rMaxCm,
    maxRpm,
  };
}

function resolveEffectiveRMinCm(
  rMinCm: number,
  rMaxCm: number,
  fillFraction?: number,
): { fillFraction: number; rMinEffectiveCm: number } {
  if (fillFraction === undefined || fillFraction === 1) {
    return { fillFraction: 1, rMinEffectiveCm: rMinCm };
  }
  if (!Number.isFinite(fillFraction) || fillFraction <= 0 || fillFraction > 1) {
    throw new Error(
      `fillFraction must satisfy 0 < fillFraction <= 1 (received ${fillFraction}).`,
    );
  }
  const rMinEffectiveCm = rMaxCm - fillFraction * (rMaxCm - rMinCm);
  return { fillFraction, rMinEffectiveCm };
}

function resolveRpmFromSpec(
  rotor: { rMinCm: number; rAvgCm: number; rMaxCm: number },
  spec: RotorSpeedSpec,
  contextLabel = "speed specification",
): number {
  const providedCount =
    (spec.rpm !== undefined ? 1 : 0) +
    (spec.rcfMaxXg !== undefined ? 1 : 0) +
    (spec.rcfAvgXg !== undefined ? 1 : 0) +
    (spec.rcfMinXg !== undefined ? 1 : 0);

  if (providedCount !== 1) {
    throw new Error(
      `Exactly one of rpm, rcfMaxXg, rcfAvgXg, or rcfMinXg must be provided in ${contextLabel}.`,
    );
  }

  if (spec.rpm !== undefined) {
    assertPositiveFinite(spec.rpm, `${contextLabel}.rpm`);
    return spec.rpm;
  }
  if (spec.rcfMaxXg !== undefined) {
    assertPositiveFinite(spec.rcfMaxXg, `${contextLabel}.rcfMaxXg`);
    return rcfToRpm(spec.rcfMaxXg, rotor.rMaxCm);
  }
  if (spec.rcfAvgXg !== undefined) {
    assertPositiveFinite(spec.rcfAvgXg, `${contextLabel}.rcfAvgXg`);
    return rcfToRpm(spec.rcfAvgXg, rotor.rAvgCm);
  }
  assertPositiveFinite(spec.rcfMinXg!, `${contextLabel}.rcfMinXg`);
  return rcfToRpm(spec.rcfMinXg!, rotor.rMinCm);
}

/**
 * Computes the fraction of initially homogeneous particles pelleted in a uniform
 * cross-section radial column at run duration `runTimeHr` relative to complete
 * clearing duration `clearingTimeHr`.
 */
function computeUniformTubePelletedFraction(
  rMinEffectiveCm: number,
  rMaxCm: number,
  runTimeHr: number,
  clearingTimeHr: number,
): number {
  if (runTimeHr <= 0) return 0;
  if (runTimeHr >= clearingTimeHr) return 1;
  const exponent = runTimeHr / clearingTimeHr;
  const boundaryRatio = Math.pow(rMinEffectiveCm / rMaxCm, exponent);
  const fraction = (rMaxCm * (1 - boundaryRatio)) / (rMaxCm - rMinEffectiveCm);
  return Math.max(0, Math.min(1, fraction));
}

// ============================================================================
// 1. Exact RPM <-> RCF (x g) & Rotor Kinematics
// ============================================================================

/** Converts rotational speed in RPM and radial distance in mm to cm. */
export function millimetersToCentimeters(radiusMm: number): number {
  assertPositiveFinite(radiusMm, "radiusMm");
  return radiusMm * 0.1;
}

/**
 * Computes exact Relative Centrifugal Force (RCF, in multiples of standard gravity x g):
 *   RCF = 1.118e-5 * r_cm * RPM^2
 */
export function rpmToRcf(rpm: number, radiusCm: number): number {
  assertPositiveFinite(rpm, "rpm");
  assertPositiveFinite(radiusCm, "radiusCm");
  return RCF_COEFFICIENT_CM * radiusCm * rpm * rpm;
}

/**
 * Converts target Relative Centrifugal Force (RCF, x g) and radius (cm) to RPM:
 *   RPM = sqrt(RCF / (1.118e-5 * r_cm))
 */
export function rcfToRpm(rcfXg: number, radiusCm: number): number {
  assertPositiveFinite(rcfXg, "rcfXg");
  assertPositiveFinite(radiusCm, "radiusCm");
  return Math.sqrt(rcfXg / (RCF_COEFFICIENT_CM * radiusCm));
}

/**
 * Computes the rotor clearing factor (k-factor):
 *   k = 2.533e5 * ln(r_max / r_min) / (RPM / 1000)^2
 */
export function computeRotorKFactor(
  rMinCm: number,
  rMaxCm: number,
  rpm: number,
): number {
  assertPositiveFinite(rMinCm, "rMinCm");
  assertPositiveFinite(rMaxCm, "rMaxCm");
  if (rMaxCm <= rMinCm) {
    throw new Error(
      `rMaxCm (${rMaxCm} cm) must be strictly greater than rMinCm (${rMinCm} cm).`,
    );
  }
  assertPositiveFinite(rpm, "rpm");
  const rpmThousands = rpm / 1000;
  return (K_FACTOR_COEFFICIENT * Math.log(rMaxCm / rMinCm)) / (rpmThousands * rpmThousands);
}

/**
 * Scales a manufacturer's rated k-factor (published at `ratedRpm`) to an arbitrary
 * operating speed `operatingRpm`:
 *   k_adj = k_rated * (RPM_rated / RPM_operating)^2
 */
export function scaleKFactorForSpeed(
  ratedKFactor: number,
  ratedRpm: number,
  operatingRpm: number,
): number {
  assertPositiveFinite(ratedKFactor, "ratedKFactor");
  assertPositiveFinite(ratedRpm, "ratedRpm");
  assertPositiveFinite(operatingRpm, "operatingRpm");
  const ratio = ratedRpm / operatingRpm;
  return ratedKFactor * ratio * ratio;
}

export interface RotorKinematicsInput extends RotorSpeedSpec {
  readonly rotor: RotorGeometry;
  /** Optional fractional liquid column fill height in (0, 1] (defaults to 1.0 = full tube). */
  readonly fillFraction?: number;
}

export interface RotorKinematicsResult {
  readonly rpm: number;
  readonly omegaRadPerSec: number;
  readonly rMinCm: number;
  readonly rMinEffectiveCm: number;
  readonly rAvgCm: number;
  readonly rMaxCm: number;
  readonly fillFraction: number;
  readonly rcfMinXg: number;
  readonly rcfMinEffectiveXg: number;
  readonly rcfAvgXg: number;
  readonly rcfMaxXg: number;
  /** Full-tube rotor clearing factor k across [rMinCm, rMaxCm]. */
  readonly kFactor: number;
  /** Effective clearing factor k across [rMinEffectiveCm, rMaxCm] accounting for fillFraction. */
  readonly effectiveKFactor: number;
  readonly exceedsMaxRpm: boolean;
}

/**
 * Computes full rotor kinematics (RPM, angular velocity, RCF at r_min/r_avg/r_max,
 * and full/partial-fill k-factor) from any single speed or RCF specification.
 */
export function computeRotorKinematics(
  input: RotorKinematicsInput,
): RotorKinematicsResult {
  const geom = validateRotorGeometry(input.rotor);
  const rpm = resolveRpmFromSpec(geom, input, "RotorKinematicsInput");
  const { fillFraction, rMinEffectiveCm } = resolveEffectiveRMinCm(
    geom.rMinCm,
    geom.rMaxCm,
    input.fillFraction,
  );

  const omegaRadPerSec = (2 * Math.PI * rpm) / 60;
  const rcfMinXg = rpmToRcf(rpm, geom.rMinCm);
  const rcfMinEffectiveXg =
    fillFraction === 1 ? rcfMinXg : rpmToRcf(rpm, rMinEffectiveCm);
  const rcfAvgXg = rpmToRcf(rpm, geom.rAvgCm);
  const rcfMaxXg = rpmToRcf(rpm, geom.rMaxCm);
  const kFactor = computeRotorKFactor(geom.rMinCm, geom.rMaxCm, rpm);
  const effectiveKFactor =
    fillFraction === 1
      ? kFactor
      : computeRotorKFactor(rMinEffectiveCm, geom.rMaxCm, rpm);

  return {
    rpm,
    omegaRadPerSec,
    rMinCm: geom.rMinCm,
    rMinEffectiveCm,
    rAvgCm: geom.rAvgCm,
    rMaxCm: geom.rMaxCm,
    fillFraction,
    rcfMinXg,
    rcfMinEffectiveXg,
    rcfAvgXg,
    rcfMaxXg,
    kFactor,
    effectiveKFactor,
    exceedsMaxRpm: geom.maxRpm !== null && rpm > geom.maxRpm + 1e-9,
  };
}

// ============================================================================
// 2. Svedberg Pelleting Time & Medium Buoyancy/Viscosity Correction
// ============================================================================

export interface SvedbergMediumCorrectionInput {
  /** Standard sedimentation coefficient S_20,w measured in water at 20 °C (S). */
  readonly svedberg20w: number;
  /** Target experimental buffer density (g cm^-3). */
  readonly mediumDensityGPerCm3: number;
  /** Target experimental buffer dynamic viscosity (mPa·s = cP). */
  readonly mediumViscosityMPaS: number;
  /**
   * Macromolecule partial specific volume v_bar (cm^3 g^-1, e.g. ~0.73 for proteins,
   * ~0.53 for RNA). Mutually alternative with `particleDensityGPerCm3`.
   */
  readonly partialSpecificVolumeCm3PerG?: number;
  /** Effective hydrated particle density rho_p = 1 / v_bar (g cm^-3). */
  readonly particleDensityGPerCm3?: number;
}

/**
 * Converts a standard S_20,w Svedberg value (water at 20 °C) into the apparent
 * experimental sedimentation coefficient S_T,m in a buffer/cushion of arbitrary
 * viscosity and density:
 *   S_T,m = S_20,w * (eta_20,w / eta_T,m) * ((1 - v_bar * rho_T,m) / (1 - v_bar * rho_20,w))
 */
export function correctSvedbergForMedium(
  input: SvedbergMediumCorrectionInput,
): number {
  assertPositiveFinite(input.svedberg20w, "svedberg20w");
  assertPositiveFinite(input.mediumDensityGPerCm3, "mediumDensityGPerCm3");
  assertPositiveFinite(input.mediumViscosityMPaS, "mediumViscosityMPaS");

  const hasVbar = input.partialSpecificVolumeCm3PerG !== undefined;
  const hasDensity = input.particleDensityGPerCm3 !== undefined;
  if (hasVbar === hasDensity) {
    throw new Error(
      "Provide exactly one of partialSpecificVolumeCm3PerG or particleDensityGPerCm3.",
    );
  }

  const vBar = hasVbar
    ? input.partialSpecificVolumeCm3PerG!
    : 1 / input.particleDensityGPerCm3!;
  assertPositiveFinite(vBar, "partialSpecificVolumeCm3PerG");

  const buoyancy20w = 1 - vBar * STANDARD_WATER_20C_DENSITY_G_PER_CM3;
  if (Math.abs(buoyancy20w) <= 1e-12) {
    throw new Error(
      "Particle is neutrally buoyant in 20 °C water; S_20,w scaling is singular.",
    );
  }
  const buoyancyMedium = 1 - vBar * input.mediumDensityGPerCm3;

  return (
    input.svedberg20w *
    (STANDARD_WATER_20C_VISCOSITY_MPAS / input.mediumViscosityMPaS) *
    (buoyancyMedium / buoyancy20w)
  );
}

export interface SvedbergPelletingInput extends RotorSpeedSpec {
  readonly rotor: RotorGeometry;
  /** Target particle sedimentation coefficient S in Svedberg units (1 S = 10^-13 s). */
  readonly svedbergS: number;
  /** Optional fractional liquid column fill height in (0, 1] (defaults to 1.0). */
  readonly fillFraction?: number;
  /** Optional planned spin time (minutes) to evaluate fractional recovery and S_min cutoff. */
  readonly runTimeMin?: number;
}

export interface SvedbergPelletingResult {
  readonly kinematics: RotorKinematicsResult;
  readonly svedbergS: number;
  /** Exact clearing duration t_hr = k_eff / S. */
  readonly pelletingTimeHr: number;
  readonly pelletingTimeMin: number;
  readonly pelletingTimeSec: number;
  /** Minimum Svedberg coefficient completely cleared in `runTimeMin` (if supplied). */
  readonly minClearedSvedbergS: number | null;
  /** Fraction [0, 1] of uniform-tube suspension pelleted at `runTimeMin` (if supplied). */
  readonly pelletedFractionAtRunTime: number | null;
}

/**
 * Computes exact pelleting time `t_hr = k / S` (and minutes/seconds), plus optional
 * partial-run recovery and minimum cleared Svedberg cutoff.
 */
export function computeSvedbergPelleting(
  input: SvedbergPelletingInput,
): SvedbergPelletingResult {
  assertPositiveFinite(input.svedbergS, "svedbergS");
  const kinematics = computeRotorKinematics(input);

  const pelletingTimeHr = kinematics.effectiveKFactor / input.svedbergS;
  const pelletingTimeMin = pelletingTimeHr * 60;
  const pelletingTimeSec = pelletingTimeHr * 3600;

  let minClearedSvedbergS: number | null = null;
  let pelletedFractionAtRunTime: number | null = null;

  if (input.runTimeMin !== undefined) {
    assertPositiveFinite(input.runTimeMin, "runTimeMin");
    const runTimeHr = input.runTimeMin / 60;
    minClearedSvedbergS = kinematics.effectiveKFactor / runTimeHr;
    pelletedFractionAtRunTime = computeUniformTubePelletedFraction(
      kinematics.rMinEffectiveCm,
      kinematics.rMaxCm,
      runTimeHr,
      pelletingTimeHr,
    );
  }

  return {
    kinematics,
    svedbergS: input.svedbergS,
    pelletingTimeHr,
    pelletingTimeMin,
    pelletingTimeSec,
    minClearedSvedbergS,
    pelletedFractionAtRunTime,
  };
}

// ============================================================================
// 3. Pure Water Properties & Stokes Nanoparticle / Organelle Sedimentation
// ============================================================================

/**
 * Kell (1975, J. Chem. Eng. Data 20, 97) correlation for air-free liquid water
 * density (g cm^-3) at 1 atm over 0 °C <= T <= 100 °C.
 */
export function estimateWaterDensityGPerCm3(temperatureC: number): number {
  if (!Number.isFinite(temperatureC) || temperatureC < 0 || temperatureC > 100) {
    throw new Error(
      `Water density correlation requires 0 <= temperatureC <= 100 (received ${temperatureC} °C).`,
    );
  }
  const t = temperatureC;
  const t2 = t * t;
  const t3 = t2 * t;
  const t4 = t2 * t2;
  const t5 = t4 * t;
  const numerator =
    0.99983952 +
    1.6945176e-2 * t -
    7.9870401e-6 * t2 -
    4.6170461e-8 * t3 +
    1.0556302e-10 * t4 -
    2.8054253e-13 * t5;
  const denominator = 1 + 1.687985e-2 * t;
  return numerator / denominator;
}

/**
 * Kestin, Sokolov & Wakeham (1978, J. Phys. Chem. Ref. Data 7, 941) correlation
 * for liquid water dynamic viscosity (mPa·s = cP) over 0 °C <= T <= 100 °C.
 */
export function estimateWaterViscosityMPaS(temperatureC: number): number {
  if (!Number.isFinite(temperatureC) || temperatureC < 0 || temperatureC > 100) {
    throw new Error(
      `Water viscosity correlation requires 0 <= temperatureC <= 100 (received ${temperatureC} °C).`,
    );
  }
  const dt = 20 - temperatureC;
  const log10Ratio =
    (dt / (temperatureC + 96)) *
    (1.2378 - 1.303e-3 * dt + 3.06e-6 * dt * dt + 2.55e-8 * dt * dt * dt);
  return STANDARD_WATER_20C_VISCOSITY_MPAS * Math.pow(10, log10Ratio);
}

export type SedimentationRegime =
  | "pelleting"
  | "flotation"
  | "isopycnic_stationary";

export interface StokesSedimentationInput extends RotorSpeedSpec {
  readonly rotor: RotorGeometry;
  /** Spherical hydrodynamic diameter d (nm). */
  readonly diameterNm: number;
  /** Effective particle density rho_p (g cm^-3, e.g. 19.32 for AuNP, 1.15 for exosomes). */
  readonly particleDensityGPerCm3: number;
  /**
   * Suspending medium density rho_m (g cm^-3). If omitted, defaults to pure water
   * density at `temperatureC`.
   */
  readonly mediumDensityGPerCm3?: number;
  /**
   * Suspending medium dynamic viscosity eta (mPa·s = cP). If omitted, defaults to
   * pure water viscosity at `temperatureC`.
   */
  readonly mediumViscosityMPaS?: number;
  /** Operating temperature (°C, defaults to 20.0 °C). */
  readonly temperatureC?: number;
  /** Optional fractional liquid column fill height in (0, 1] (defaults to 1.0). */
  readonly fillFraction?: number;
  /** Optional spin time (minutes) to compute fractional recovery and d_min cutoff. */
  readonly runTimeMin?: number;
}

export interface StokesSedimentationResult {
  readonly kinematics: RotorKinematicsResult;
  readonly diameterNm: number;
  readonly particleDensityGPerCm3: number;
  readonly mediumDensityGPerCm3: number;
  readonly mediumViscosityMPaS: number;
  readonly temperatureC: number;
  readonly densityContrastGPerCm3: number;
  readonly regime: SedimentationRegime;
  /** Signed Stokes sedimentation coefficient s = (rho_p - rho_m) * d^2 / (18 * eta) in seconds. */
  readonly sedimentationCoefficientSec: number;
  /** Signed Stokes sedimentation coefficient in Svedbergs (S = s / 10^-13). */
  readonly svedbergS: number;
  /** Unsigned magnitude |S| in Svedbergs. */
  readonly absSvedbergS: number;
  /** Clearing duration via k-factor relation t_hr = k_eff / |S| (null if isopycnic). */
  readonly pelletingTimeHr: number | null;
  readonly pelletingTimeMin: number | null;
  readonly pelletingTimeSec: number | null;
  /**
   * Direct SI ODE analytical clearing time:
   *   t_sec = 18 * eta * ln(r_max / r_min_eff) / (|rho_p - rho_m| * d^2 * omega^2)
   */
  readonly exactAnalyticalTimeSec: number | null;
  /** Maximum radial drift velocity |s| * omega^2 * r_max (cm s^-1). */
  readonly terminalVelocityMaxCmPerSec: number;
  /** Particle Reynolds number Re_max = rho_m * v_max * d / eta at r_max (Stokes valid for Re << 1). */
  readonly reynoldsNumberMax: number;
  /** Stokes-Einstein translational diffusion coefficient D = k_B * T / (3 * pi * eta * d) (cm^2 s^-1). */
  readonly diffusionCoefficientCm2PerSec: number;
  /** Radial Peclet number Pe = v_avg * (r_max - r_min_eff) / D quantifying sedimentation vs Brownian diffusion. */
  readonly pecletNumber: number;
  /** Minimum particle diameter (nm) completely cleared in `runTimeMin` (if supplied and non-isopycnic). */
  readonly minClearedDiameterNm: number | null;
  /** Uniform-tube pelleted fraction [0, 1] at `runTimeMin` (if supplied and regime === "pelleting"). */
  readonly pelletedFractionAtRunTime: number | null;
  readonly warnings: ReadonlyArray<string>;
}

/**
 * Computes Stokes viscosity/density nanoparticle or organelle centrifugal
 * sedimentation parameters, clearing times, Brownian Peclet number, Reynolds
 * creeping-flow check, and cutoff diameter.
 */
export function computeStokesNanoparticleSedimentation(
  input: StokesSedimentationInput,
): StokesSedimentationResult {
  assertPositiveFinite(input.diameterNm, "diameterNm");
  assertPositiveFinite(input.particleDensityGPerCm3, "particleDensityGPerCm3");

  const temperatureC = input.temperatureC ?? 20.0;
  const temperatureK = temperatureC + 273.15;
  if (!Number.isFinite(temperatureC) || temperatureK <= 0) {
    throw new Error(
      `temperatureC must be above absolute zero (-273.15 °C), received ${temperatureC} °C.`,
    );
  }

  const mediumDensityGPerCm3 =
    input.mediumDensityGPerCm3 !== undefined
      ? input.mediumDensityGPerCm3
      : estimateWaterDensityGPerCm3(temperatureC);
  assertPositiveFinite(mediumDensityGPerCm3, "mediumDensityGPerCm3");

  const mediumViscosityMPaS =
    input.mediumViscosityMPaS !== undefined
      ? input.mediumViscosityMPaS
      : estimateWaterViscosityMPaS(temperatureC);
  assertPositiveFinite(mediumViscosityMPaS, "mediumViscosityMPaS");

  const kinematics = computeRotorKinematics(input);
  const warnings: string[] = [];

  if (kinematics.exceedsMaxRpm) {
    warnings.push(
      `Operating speed (${kinematics.rpm.toFixed(0)} RPM) exceeds rotor rated maxRpm (${input.rotor.maxRpm} RPM).`,
    );
  }

  const densityContrastGPerCm3 =
    input.particleDensityGPerCm3 - mediumDensityGPerCm3;

  // SI conversion:
  //   deltaRho_SI = densityContrastGPerCm3 * 1000 kg/m^3
  //   d_SI^2      = diameterNm^2 * 1e-18 m^2
  //   eta_SI      = mediumViscosityMPaS * 1e-3 Pa*s
  // => s_sec = (densityContrastGPerCm3 * diameterNm^2 * 1e-12) / (18 * mediumViscosityMPaS)
  const dNmSquared = input.diameterNm * input.diameterNm;
  const sedimentationCoefficientSec =
    (densityContrastGPerCm3 * dNmSquared * 1e-12) / (18 * mediumViscosityMPaS);
  const svedbergS = sedimentationCoefficientSec / SVEDBERG_UNIT_SECONDS;
  const absSvedbergS = Math.abs(svedbergS);
  const absSedSec = Math.abs(sedimentationCoefficientSec);

  let regime: SedimentationRegime;
  if (Math.abs(densityContrastGPerCm3) <= 1e-12) {
    regime = "isopycnic_stationary";
    warnings.push(
      "Particle density matches medium density (isopycnic point); net buoyant centrifugal velocity is zero.",
    );
  } else if (densityContrastGPerCm3 > 0) {
    regime = "pelleting";
  } else {
    regime = "flotation";
    warnings.push(
      "Particle density is lower than medium density (rho_p < rho_m); particles float centripetally toward the meniscus rather than pelleting.",
    );
  }

  const omegaSq = kinematics.omegaRadPerSec * kinematics.omegaRadPerSec;
  const terminalVelocityMaxCmPerSec = absSedSec * omegaSq * kinematics.rMaxCm;
  const velocityAvgCmPerSec = absSedSec * omegaSq * kinematics.rAvgCm;

  // Reynolds number at r_max in SI:
  //   rho_SI = mediumDensityGPerCm3 * 1000 kg/m^3
  //   v_SI   = terminalVelocityMaxCmPerSec * 0.01 m/s
  //   d_SI   = diameterNm * 1e-9 m
  //   eta_SI = mediumViscosityMPaS * 1e-3 Pa*s
  const reynoldsNumberMax =
    (mediumDensityGPerCm3 *
      1000 *
      (terminalVelocityMaxCmPerSec * 0.01) *
      (input.diameterNm * 1e-9)) /
    (mediumViscosityMPaS * 1e-3);

  if (reynoldsNumberMax > 0.1) {
    warnings.push(
      `Particle Reynolds number Re_max = ${reynoldsNumberMax.toExponential(2)} exceeds 0.1; non-Stokes inertial drag slows actual sedimentation.`,
    );
  }

  // Stokes-Einstein diffusion coefficient D = k_B * T / (3 * pi * eta * d):
  //   D_m2_s = k_B * T / (3 * pi * (eta_mPaS * 1e-3) * (d_nm * 1e-9))
  //   D_cm2_s = D_m2_s * 1e4
  const diffusionM2PerSec =
    (BOLTZMANN_CONSTANT_J_PER_K * temperatureK) /
    (3 * Math.PI * (mediumViscosityMPaS * 1e-3) * (input.diameterNm * 1e-9));
  const diffusionCoefficientCm2PerSec = diffusionM2PerSec * 1e4;

  const pathlengthCm = kinematics.rMaxCm - kinematics.rMinEffectiveCm;
  const pecletNumber =
    (velocityAvgCmPerSec * pathlengthCm) / diffusionCoefficientCm2PerSec;

  if (regime !== "isopycnic_stationary" && pecletNumber < 10) {
    warnings.push(
      `Low radial Peclet number (Pe = ${pecletNumber.toFixed(2)} < 10); Brownian back-diffusion will prevent sharp pellet boundary formation.`,
    );
  }

  let pelletingTimeHr: number | null = null;
  let pelletingTimeMin: number | null = null;
  let pelletingTimeSec: number | null = null;
  let exactAnalyticalTimeSec: number | null = null;

  if (regime !== "isopycnic_stationary") {
    pelletingTimeHr = kinematics.effectiveKFactor / absSvedbergS;
    pelletingTimeMin = pelletingTimeHr * 60;
    pelletingTimeSec = pelletingTimeHr * 3600;
    exactAnalyticalTimeSec =
      Math.log(kinematics.rMaxCm / kinematics.rMinEffectiveCm) /
      (absSedSec * omegaSq);
  }

  let minClearedDiameterNm: number | null = null;
  let pelletedFractionAtRunTime: number | null = null;

  if (input.runTimeMin !== undefined) {
    assertPositiveFinite(input.runTimeMin, "runTimeMin");
    const runTimeHr = input.runTimeMin / 60;
    if (regime !== "isopycnic_stationary") {
      const minClearedSvedbergS = kinematics.effectiveKFactor / runTimeHr;
      // From |S| = (5 * |deltaRho| * d_nm^2) / (9 * eta_mPaS):
      minClearedDiameterNm = Math.sqrt(
        (9 * mediumViscosityMPaS * minClearedSvedbergS) /
          (5 * Math.abs(densityContrastGPerCm3)),
      );
      if (regime === "pelleting" && pelletingTimeHr !== null) {
        pelletedFractionAtRunTime = computeUniformTubePelletedFraction(
          kinematics.rMinEffectiveCm,
          kinematics.rMaxCm,
          runTimeHr,
          pelletingTimeHr,
        );
      }
    }
  }

  return {
    kinematics,
    diameterNm: input.diameterNm,
    particleDensityGPerCm3: input.particleDensityGPerCm3,
    mediumDensityGPerCm3,
    mediumViscosityMPaS,
    temperatureC,
    densityContrastGPerCm3,
    regime,
    sedimentationCoefficientSec,
    svedbergS,
    absSvedbergS,
    pelletingTimeHr,
    pelletingTimeMin,
    pelletingTimeSec,
    exactAnalyticalTimeSec,
    terminalVelocityMaxCmPerSec,
    reynoldsNumberMax,
    diffusionCoefficientCm2PerSec,
    pecletNumber,
    minClearedDiameterNm,
    pelletedFractionAtRunTime,
    warnings,
  };
}

// ============================================================================
// 4. Cross-Rotor Protocol Transfer & Differential Cascade Planner
// ============================================================================

export type ProtocolTransferMode = "k_factor" | "rcf_max" | "rcf_avg";

export interface CrossRotorTransferInput {
  readonly sourceRotor: RotorGeometry;
  readonly sourceSpeed: RotorSpeedSpec;
  /** Source protocol spin duration in minutes. */
  readonly sourceTimeMin: number;
  readonly sourceFillFraction?: number;

  readonly targetRotor: RotorGeometry;
  /**
   * Optional explicit target speed constraint (rpm, rcfMaxXg, rcfAvgXg, or rcfMinXg).
   * In `"k_factor"` mode, cannot be combined simultaneously with `targetTimeMin`.
   */
  readonly targetSpeed?: RotorSpeedSpec;
  /**
   * Optional fixed target duration (minutes) in `"k_factor"` mode; solves for the
   * exact target RPM required to achieve identical k-factor clearing in `targetTimeMin`.
   */
  readonly targetTimeMin?: number;
  readonly targetFillFraction?: number;

  /**
   * Transfer equivalence criterion:
   *  - `"k_factor"` (default): preserves exact Svedberg cutoff S_min = k_A / t_A = k_B / t_B.
   *  - `"rcf_max"`: matches RCF at r_max (RPM_B = RPM_A * sqrt(r_max,A / r_max,B)).
   *  - `"rcf_avg"`: matches RCF at r_avg (RPM_B = RPM_A * sqrt(r_avg,A / r_avg,B)).
   */
  readonly mode?: ProtocolTransferMode;
  /**
   * Whether to cap calculated target RPM at `targetRotor.maxRpm` when defined
   * (defaults to `true`), automatically extending duration in `kFactorEquivalentTimeMin`.
   */
  readonly clampToMaxRpm?: boolean;
}

export interface CrossRotorTransferResult {
  readonly mode: ProtocolTransferMode;
  readonly sourceKinematics: RotorKinematicsResult;
  readonly targetKinematics: RotorKinematicsResult;
  readonly sourceTimeMin: number;
  readonly sourceTimeHr: number;
  /** Minimum Svedberg coefficient S_min = k_source / t_source_hr completely cleared by source protocol. */
  readonly sourceCutoffSvedbergS: number;
  /** Minimum Svedberg coefficient S_min = k_target / t_transferred_hr completely cleared by transferred protocol. */
  readonly targetCutoffSvedbergS: number;
  readonly transferredRpm: number;
  readonly transferredRcfMaxXg: number;
  readonly transferredRcfAvgXg: number;
  readonly transferredTimeMin: number;
  readonly transferredTimeHr: number;
  /** Exact duration t_A * (k_target / k_source) needed at `transferredRpm` for 100% k-factor pelleting equivalence. */
  readonly kFactorEquivalentTimeMin: number;
  /** Ratio transferredTimeMin / sourceTimeMin. */
  readonly timeScaleFactor: number;
  readonly clampedToMaxRpm: boolean;
  readonly exceedsMaxRpm: boolean;
  readonly warnings: ReadonlyArray<string>;
}

/**
 * Transfers a centrifugation protocol from `sourceRotor` to `targetRotor` while
 * auditing maximum rotor speed ratings and preserving Svedberg clearing efficiency
 * (`"k_factor"`) or matched centrifugal force (`"rcf_max"` / `"rcf_avg"`).
 */
export function transferCentrifugeProtocol(
  input: CrossRotorTransferInput,
): CrossRotorTransferResult {
  assertPositiveFinite(input.sourceTimeMin, "sourceTimeMin");
  const mode: ProtocolTransferMode = input.mode ?? "k_factor";
  const clampToMaxRpm = input.clampToMaxRpm ?? true;

  const sourceKinematics = computeRotorKinematics({
    rotor: input.sourceRotor,
    ...input.sourceSpeed,
    fillFraction: input.sourceFillFraction,
  });
  const targetGeom = validateRotorGeometry(input.targetRotor);
  const targetFill = resolveEffectiveRMinCm(
    targetGeom.rMinCm,
    targetGeom.rMaxCm,
    input.targetFillFraction,
  );

  const warnings: string[] = [];
  if (sourceKinematics.exceedsMaxRpm) {
    warnings.push(
      `Source protocol speed (${sourceKinematics.rpm.toFixed(0)} RPM) exceeds sourceRotor.maxRpm (${input.sourceRotor.maxRpm} RPM).`,
    );
  }

  let desiredTargetRpm: number;
  const hasTargetSpeed = input.targetSpeed !== undefined;
  const hasTargetTime = input.targetTimeMin !== undefined;

  if (mode === "k_factor") {
    if (hasTargetSpeed && hasTargetTime) {
      throw new Error(
        "In 'k_factor' transfer mode, specify at most one of targetSpeed or targetTimeMin (system has 1 degree of freedom).",
      );
    }

    if (hasTargetSpeed) {
      desiredTargetRpm = resolveRpmFromSpec(
        targetGeom,
        input.targetSpeed!,
        "targetSpeed",
      );
    } else if (hasTargetTime) {
      assertPositiveFinite(input.targetTimeMin!, "targetTimeMin");
      // k_B / t_B = k_A / t_A  =>  k_B = k_A * (t_B / t_A)
      const requiredKFactor =
        sourceKinematics.effectiveKFactor *
        (input.targetTimeMin! / input.sourceTimeMin);
      desiredTargetRpm =
        1000 *
        Math.sqrt(
          (K_FACTOR_COEFFICIENT *
            Math.log(targetGeom.rMaxCm / targetFill.rMinEffectiveCm)) /
            requiredKFactor,
        );
    } else {
      // Default speed selection: match source RCF_max (or cap cleanly to targetRotor.maxRpm below)
      desiredTargetRpm = rcfToRpm(sourceKinematics.rcfMaxXg, targetGeom.rMaxCm);
    }
  } else {
    if (hasTargetSpeed || hasTargetTime) {
      throw new Error(
        `targetSpeed and targetTimeMin are only supported in 'k_factor' mode (received mode='${mode}').`,
      );
    }
    desiredTargetRpm =
      mode === "rcf_max"
        ? rcfToRpm(sourceKinematics.rcfMaxXg, targetGeom.rMaxCm)
        : rcfToRpm(sourceKinematics.rcfAvgXg, targetGeom.rAvgCm);
  }

  let transferredRpm = desiredTargetRpm;
  let clampedToMaxRpm = false;

  if (
    targetGeom.maxRpm !== null &&
    desiredTargetRpm > targetGeom.maxRpm + 1e-9
  ) {
    if (clampToMaxRpm) {
      transferredRpm = targetGeom.maxRpm;
      clampedToMaxRpm = true;
      warnings.push(
        `Required target speed (${desiredTargetRpm.toFixed(0)} RPM) exceeded targetRotor.maxRpm (${targetGeom.maxRpm} RPM); clamped to ${targetGeom.maxRpm} RPM and adjusted spin time via k-factor.`,
      );
    } else {
      warnings.push(
        `Transferred speed (${desiredTargetRpm.toFixed(0)} RPM) exceeds targetRotor.maxRpm (${targetGeom.maxRpm} RPM).`,
      );
    }
  }

  const targetKinematics = computeRotorKinematics({
    rotor: input.targetRotor,
    rpm: transferredRpm,
    fillFraction: input.targetFillFraction,
  });

  const kFactorEquivalentTimeMin =
    input.sourceTimeMin *
    (targetKinematics.effectiveKFactor / sourceKinematics.effectiveKFactor);

  let transferredTimeMin: number;
  if (mode === "k_factor") {
    transferredTimeMin = kFactorEquivalentTimeMin;
  } else {
    // In RCF-matching modes, keep original duration unless speed had to be clamped
    transferredTimeMin = clampedToMaxRpm
      ? kFactorEquivalentTimeMin
      : input.sourceTimeMin;
    const relativeKDrift = Math.abs(
      kFactorEquivalentTimeMin / transferredTimeMin - 1,
    );
    if (relativeKDrift > 0.15) {
      warnings.push(
        `Matching ${mode} keeps t = ${transferredTimeMin.toFixed(1)} min, whereas exact k-factor clearing requires ${kFactorEquivalentTimeMin.toFixed(1)} min (${((kFactorEquivalentTimeMin / transferredTimeMin - 1) * 100).toFixed(1)}% difference due to radial pathlength ratio).`,
      );
    }
  }

  const sourceTimeHr = input.sourceTimeMin / 60;
  const transferredTimeHr = transferredTimeMin / 60;
  const sourceCutoffSvedbergS =
    sourceKinematics.effectiveKFactor / sourceTimeHr;
  const targetCutoffSvedbergS =
    targetKinematics.effectiveKFactor / transferredTimeHr;

  return {
    mode,
    sourceKinematics,
    targetKinematics,
    sourceTimeMin: input.sourceTimeMin,
    sourceTimeHr,
    sourceCutoffSvedbergS,
    targetCutoffSvedbergS,
    transferredRpm: targetKinematics.rpm,
    transferredRcfMaxXg: targetKinematics.rcfMaxXg,
    transferredRcfAvgXg: targetKinematics.rcfAvgXg,
    transferredTimeMin,
    transferredTimeHr,
    kFactorEquivalentTimeMin,
    timeScaleFactor: transferredTimeMin / input.sourceTimeMin,
    clampedToMaxRpm,
    exceedsMaxRpm: targetKinematics.exceedsMaxRpm,
    warnings,
  };
}

export interface DifferentialCascadeStepInput extends RotorSpeedSpec {
  readonly label: string;
  readonly rotor: RotorGeometry;
  readonly timeMin: number;
  readonly fillFraction?: number;
}

export interface DifferentialCascadeInput {
  readonly steps: ReadonlyArray<DifferentialCascadeStepInput>;
  /** Optional spherical particle density (g cm^-3) to map S_min cutoffs to hydrodynamic diameters (nm). */
  readonly particleDensityGPerCm3?: number;
  readonly mediumDensityGPerCm3?: number;
  readonly mediumViscosityMPaS?: number;
  readonly temperatureC?: number;
}

export interface DifferentialCascadeStepResult {
  readonly stepIndex: number;
  readonly label: string;
  readonly rpm: number;
  readonly rcfMaxXg: number;
  readonly timeMin: number;
  readonly effectiveKFactor: number;
  /** Minimum Svedberg coefficient completely cleared in this step. */
  readonly cutoffSvedbergS: number;
  /** Upper bound Svedberg coefficient (already cleared in previous step, or null on step 0). */
  readonly upperBoundSvedbergS: number | null;
  /** Minimum hydrodynamic diameter (nm) completely cleared in this step (when particleDensityGPerCm3 > mediumDensity). */
  readonly cutoffDiameterNm: number | null;
  /** Upper bound diameter (nm) already cleared in previous step (when applicable). */
  readonly upperBoundDiameterNm: number | null;
}

/**
 * Evaluates a multi-step differential centrifugation fractionation cascade
 * (e.g. cells -> debris -> large EVs/organelles -> exosomes/ribosomes), computing
 * exact Svedberg and Stokes hydrodynamic diameter capture windows for each pellet.
 */
export function analyzeDifferentialCentrifugationCascade(
  input: DifferentialCascadeInput,
): ReadonlyArray<DifferentialCascadeStepResult> {
  if (input.steps.length === 0) {
    throw new Error("Differential centrifugation cascade requires at least 1 step.");
  }

  const temperatureC = input.temperatureC ?? 20.0;
  let stokesFactor: number | null = null;

  if (input.particleDensityGPerCm3 !== undefined) {
    assertPositiveFinite(input.particleDensityGPerCm3, "particleDensityGPerCm3");
    const mediumDensity =
      input.mediumDensityGPerCm3 ?? estimateWaterDensityGPerCm3(temperatureC);
    const mediumViscosity =
      input.mediumViscosityMPaS ?? estimateWaterViscosityMPaS(temperatureC);
    assertPositiveFinite(mediumDensity, "mediumDensityGPerCm3");
    assertPositiveFinite(mediumViscosity, "mediumViscosityMPaS");
    const deltaRho = input.particleDensityGPerCm3 - mediumDensity;
    if (deltaRho <= 0) {
      throw new Error(
        `Differential pelleting cascade requires particleDensityGPerCm3 (${input.particleDensityGPerCm3}) > mediumDensityGPerCm3 (${mediumDensity}).`,
      );
    }
    // d_nm = sqrt((9 * eta * S) / (5 * deltaRho))
    stokesFactor = (9 * mediumViscosity) / (5 * deltaRho);
  }

  const results: DifferentialCascadeStepResult[] = [];
  let prevCutoffS: number | null = null;
  let prevCutoffD: number | null = null;

  for (let i = 0; i < input.steps.length; i += 1) {
    const step = input.steps[i];
    assertPositiveFinite(step.timeMin, `steps[${i}].timeMin`);
    const kinematics = computeRotorKinematics({
      rotor: step.rotor,
      rpm: step.rpm,
      rcfMaxXg: step.rcfMaxXg,
      rcfAvgXg: step.rcfAvgXg,
      rcfMinXg: step.rcfMinXg,
      fillFraction: step.fillFraction,
    });

    const cutoffSvedbergS = kinematics.effectiveKFactor / (step.timeMin / 60);
    const cutoffDiameterNm =
      stokesFactor !== null ? Math.sqrt(stokesFactor * cutoffSvedbergS) : null;

    results.push({
      stepIndex: i,
      label: step.label,
      rpm: kinematics.rpm,
      rcfMaxXg: kinematics.rcfMaxXg,
      timeMin: step.timeMin,
      effectiveKFactor: kinematics.effectiveKFactor,
      cutoffSvedbergS,
      upperBoundSvedbergS: prevCutoffS,
      cutoffDiameterNm,
      upperBoundDiameterNm: prevCutoffD,
    });

    prevCutoffS = cutoffSvedbergS;
    prevCutoffD = cutoffDiameterNm;
  }

  return results;
}
