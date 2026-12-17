/**
 * Nanoparticle & Colloid DLVO Interaction, Henry/Smoluchowski Zeta-Potential,
 * Debye Screening Length & Schulze-Hardy Critical Coagulation Concentration Engine.
 *
 * Deterministic materials-physics & colloid-science formulations:
 *  1. Multi-ion electrolyte ionic strength I, Bjerrum length lambda_B, and
 *     Debye-Huckel screening length kappa^-1 (nm).
 *  2. Henry's retardation function f(kappa * a) in [1.0, 1.5] via exact Henry (1931)
 *     quadrature (cancellation-free across all kappa * a >= 0) and Ohshima (1994)
 *     closed-form analytical expression, plus bidirectional electrophoretic mobility
 *     mu_e <-> zeta potential (mV) conversion covering Huckel, Henry, and Smoluchowski regimes.
 *  3. Spherical nanoparticle DLVO interaction profile V_DLVO(h) / (k_B T) combining
 *     Hamaker (1937) exact sphere-sphere (or Derjaguin) van der Waals attraction with
 *     Hogg-Healy-Fuerstenau (HHF) constant-potential, Gouy-Chapman Linear Superposition
 *     Approximation (LSA), Bell-Levine-McCartney curvature-corrected LSA, or Wiese-Healy
 *     constant-charge electrostatic double-layer repulsion, golden-section refined
 *     energy barrier height, secondary minimum, and Fuchs stability ratio W.
 *  4. Analytical Israelachvili / Verwey-Overbeek Schulze-Hardy Critical Coagulation
 *     Concentration (CCC ~ gamma^4 / (A_H^2 * z^6)) and exact numerical DLVO barrier
 *     bisection CCC solver.
 */

// ============================================================================
// Fundamental Physical Constants (2019 SI Exact CODATA) & Aqueous Defaults
// ============================================================================

/** Elementary charge e (C). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Boltzmann constant k_B (J K^-1). */
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;

/** Avogadro constant N_A (mol^-1). */
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

/** Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL =
  ELEMENTARY_CHARGE_C * AVOGADRO_CONSTANT_PER_MOL;

/** Molar gas constant R = k_B * N_A (J mol^-1 K^-1). */
export const GAS_CONSTANT_J_PER_MOL_K =
  BOLTZMANN_CONSTANT_J_PER_K * AVOGADRO_CONSTANT_PER_MOL;

/** Vacuum dielectric permittivity epsilon_0 (F m^-1). */
export const VACUUM_PERMITTIVITY_F_PER_M = 8.8541878128e-12;

/** Standard reference temperature 298.15 K (25.0 deg C). */
export const DEFAULT_TEMPERATURE_K = 298.15;

/** Relative dielectric permittivity of liquid water at 298.15 K. */
export const DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K = 78.54;

/** Dynamic viscosity of liquid water at 298.15 K (Pa s = kg m^-1 s^-1). */
export const DEFAULT_WATER_VISCOSITY_PA_S_298K = 0.89e-3;

/**
 * Curated effective non-retarded Hamaker constants A_131 (J) for common
 * nanoparticle/colloid materials dispersed across liquid water at 298 K
 * (Israelachvili, Intermolecular and Surface Forces, 3rd Ed., Ch. 13).
 */
export const REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J = {
  amorphousSilica: 0.83e-20,
  polystyreneLatex: 1.3e-20,
  aluminaAlpha: 4.17e-20,
  titaniaRutile: 6.0e-20,
  titaniaAnatase: 5.35e-20,
  silver: 2.0e-19,
  gold: 2.5e-19,
} as const;

/**
 * Israelachvili combining relation for the effective Hamaker constant A_132 (or A_131)
 * of phases 1 and 2 interacting across intervening medium 3 from their vacuum
 * Hamaker constants A_11, A_33, and A_22 (all in Joules):
 *   A_132 = (sqrt(A_11) - sqrt(A_33)) * (sqrt(A_22) - sqrt(A_33))
 */
export function combineHamakerConstantAcrossMedium(
  particle1VacuumJ: number,
  mediumVacuumJ: number,
  particle2VacuumJ: number = particle1VacuumJ,
): number {
  if (
    !Number.isFinite(particle1VacuumJ) ||
    particle1VacuumJ < 0 ||
    !Number.isFinite(mediumVacuumJ) ||
    mediumVacuumJ < 0 ||
    !Number.isFinite(particle2VacuumJ) ||
    particle2VacuumJ < 0
  ) {
    throw new Error("Vacuum Hamaker constants must be finite non-negative numbers.");
  }
  return (
    (Math.sqrt(particle1VacuumJ) - Math.sqrt(mediumVacuumJ)) *
    (Math.sqrt(particle2VacuumJ) - Math.sqrt(mediumVacuumJ))
  );
}

// ============================================================================
// Internal Numerical Quadrature (Exact 5-Point Gauss-Legendre Composite Rule)
// ============================================================================

const GL5_OFFSET_INNER = (1 / 3) * Math.sqrt(5 - 2 * Math.sqrt(10 / 7));
const GL5_OFFSET_OUTER = (1 / 3) * Math.sqrt(5 + 2 * Math.sqrt(10 / 7));
const GL5_WEIGHT_CENTER = 128 / 225;
const GL5_WEIGHT_INNER = (322 + 13 * Math.sqrt(70)) / 900;
const GL5_WEIGHT_OUTER = (322 - 13 * Math.sqrt(70)) / 900;

const GL5_NODES: readonly [number, number, number, number, number] = [
  -GL5_OFFSET_OUTER,
  -GL5_OFFSET_INNER,
  0,
  GL5_OFFSET_INNER,
  GL5_OFFSET_OUTER,
];

const GL5_WEIGHTS: readonly [number, number, number, number, number] = [
  GL5_WEIGHT_OUTER,
  GL5_WEIGHT_INNER,
  GL5_WEIGHT_CENTER,
  GL5_WEIGHT_INNER,
  GL5_WEIGHT_OUTER,
];

function integrateCompositeGaussLegendre5(
  fn: (x: number) => number,
  a: number,
  b: number,
  panels: number = 16,
): number {
  if (b === a) {
    return 0;
  }
  const step = (b - a) / panels;
  const halfStep = 0.5 * step;
  let total = 0;
  for (let p = 0; p < panels; p += 1) {
    const midpoint = a + (p + 0.5) * step;
    let panelSum = 0;
    for (let k = 0; k < 5; k += 1) {
      panelSum += GL5_WEIGHTS[k] * fn(midpoint + halfStep * GL5_NODES[k]);
    }
    total += halfStep * panelSum;
  }
  return total;
}

function gcdPositiveInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x === 0 ? 1 : x;
}

// ============================================================================
// 1. Ionic Strength I & Debye Screening Length kappa^-1
// ============================================================================

export interface IonSpeciesInput {
  /** Species label (e.g., "Na+", "Cl-", "Ca2+", "SO4^2-"). */
  readonly label?: string;
  /** Molar concentration c_i in mol L^-1 (M). Provide either concentrationM or concentrationMm. */
  readonly concentrationM?: number;
  /** Millimolar concentration c_i in mmol L^-1 (mM); used when concentrationM is omitted. */
  readonly concentrationMm?: number;
  /** Ion charge number z_i (signed or unsigned, e.g., +1, -1, +2, -2; 0 allowed for neutral solutes). */
  readonly chargeNumber: number;
}

export interface SaltElectrolyteInput {
  /** Salt molar concentration c_salt in mol L^-1 (M). Provide either concentrationM or concentrationMm. */
  readonly concentrationM?: number;
  /** Salt millimolar concentration c_salt in mmol L^-1 (mM); used when concentrationM is omitted. */
  readonly concentrationMm?: number;
  /** Cation valence magnitude z_+ > 0 (e.g., 2 for CaCl2, 1 for Na2SO4). */
  readonly cationValence: number;
  /** Anion valence magnitude z_- > 0 (defaults to cationValence for symmetric z:z salts). */
  readonly anionValence?: number;
  /** Optional explicit cation stoichiometric count nu_+ (auto-balanced from electroneutrality if omitted). */
  readonly cationCount?: number;
  /** Optional explicit anion stoichiometric count nu_- (auto-balanced from electroneutrality if omitted). */
  readonly anionCount?: number;
}

export interface ElectrolyteDebyeInput {
  /** Explicit list of dissolved ion species. */
  readonly ions?: ReadonlyArray<IonSpeciesInput>;
  /** Single-salt stoichiometric specification (e.g., 10 mM CaCl2 or 1 mM KCl). */
  readonly salt?: SaltElectrolyteInput;
  /** Direct ionic strength I in mol L^-1 (M). */
  readonly ionicStrengthM?: number;
  /** Direct ionic strength I in mmol L^-1 (mM); used when ionicStrengthM is omitted. */
  readonly ionicStrengthMm?: number;
  /** Absolute temperature T in Kelvin (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Solvent relative dielectric permittivity epsilon_r (defaults to 78.54 for water at 298.15 K). */
  readonly relativePermittivity?: number;
}

export interface DebyeLengthResult {
  readonly ionicStrengthM: number;
  readonly ionicStrengthMm: number;
  readonly ionicStrengthMolPerM3: number;
  readonly kappaPerM: number;
  readonly kappaPerNm: number;
  readonly debyeLengthM: number;
  readonly debyeLengthNm: number;
  readonly bjerrumLengthNm: number;
  readonly thermalEnergyJoules: number;
  readonly thermalVoltageMv: number;
  readonly netSignedChargeM: number;
  readonly temperatureK: number;
  readonly relativePermittivity: number;
}

function resolveMolarity(
  concentrationM: number | undefined,
  concentrationMm: number | undefined,
  contextName: string,
): number {
  if (concentrationM !== undefined) {
    if (!Number.isFinite(concentrationM) || concentrationM < 0) {
      throw new Error(`${contextName} concentrationM must be a finite non-negative number.`);
    }
    return concentrationM;
  }
  if (concentrationMm !== undefined) {
    if (!Number.isFinite(concentrationMm) || concentrationMm < 0) {
      throw new Error(`${contextName} concentrationMm must be a finite non-negative number.`);
    }
    return concentrationMm * 1e-3;
  }
  throw new Error(`Either concentrationM or concentrationMm must be provided for ${contextName}.`);
}

function resolveSaltStoichiometry(salt: SaltElectrolyteInput): {
  readonly concentrationM: number;
  readonly zPlus: number;
  readonly zMinus: number;
  readonly nuPlus: number;
  readonly nuMinus: number;
} {
  const concentrationM = resolveMolarity(
    salt.concentrationM,
    salt.concentrationMm,
    "salt",
  );
  const zPlus = Math.abs(salt.cationValence);
  const zMinus =
    salt.anionValence !== undefined ? Math.abs(salt.anionValence) : zPlus;

  if (!Number.isInteger(zPlus) || zPlus <= 0) {
    throw new Error("salt.cationValence must be a positive integer.");
  }
  if (!Number.isInteger(zMinus) || zMinus <= 0) {
    throw new Error("salt.anionValence must be a positive integer.");
  }

  let nuPlus: number;
  let nuMinus: number;
  if (salt.cationCount !== undefined || salt.anionCount !== undefined) {
    if (
      salt.cationCount === undefined ||
      salt.anionCount === undefined ||
      !Number.isFinite(salt.cationCount) ||
      !Number.isFinite(salt.anionCount) ||
      salt.cationCount <= 0 ||
      salt.anionCount <= 0
    ) {
      throw new Error(
        "Both cationCount and anionCount must be finite positive numbers when specified.",
      );
    }
    nuPlus = salt.cationCount;
    nuMinus = salt.anionCount;
  } else {
    const divisor = gcdPositiveInt(zPlus, zMinus);
    nuPlus = zMinus / divisor;
    nuMinus = zPlus / divisor;
  }

  return { concentrationM, zPlus, zMinus, nuPlus, nuMinus };
}

/**
 * Computes molar ionic strength I = 0.5 * sum(c_i * z_i^2) in mol L^-1 (M)
 * from either an ion array or a single salt specification.
 */
export function computeIonicStrength(
  ionsOrSalt: ReadonlyArray<IonSpeciesInput> | SaltElectrolyteInput,
): {
  readonly ionicStrengthM: number;
  readonly ionicStrengthMm: number;
  readonly netSignedChargeM: number;
} {
  if (Array.isArray(ionsOrSalt)) {
    if (ionsOrSalt.length === 0) {
      throw new Error("ions array must contain at least one species.");
    }
    let halfSum = 0;
    let signedCharge = 0;
    for (let i = 0; i < ionsOrSalt.length; i += 1) {
      const ion = ionsOrSalt[i];
      if (!ion || !Number.isFinite(ion.chargeNumber)) {
        throw new Error(`Invalid ion chargeNumber at index ${i}.`);
      }
      const cM = resolveMolarity(
        ion.concentrationM,
        ion.concentrationMm,
        `ions[${i}]`,
      );
      halfSum += 0.5 * cM * ion.chargeNumber * ion.chargeNumber;
      signedCharge += cM * ion.chargeNumber;
    }
    return {
      ionicStrengthM: halfSum,
      ionicStrengthMm: halfSum * 1e3,
      netSignedChargeM: signedCharge,
    };
  }

  const saltInfo = resolveSaltStoichiometry(ionsOrSalt as SaltElectrolyteInput);
  const ionicStrengthM =
    0.5 *
    saltInfo.concentrationM *
    (saltInfo.nuPlus * saltInfo.zPlus * saltInfo.zPlus +
      saltInfo.nuMinus * saltInfo.zMinus * saltInfo.zMinus);
  const netSignedChargeM =
    saltInfo.concentrationM *
    (saltInfo.nuPlus * saltInfo.zPlus - saltInfo.nuMinus * saltInfo.zMinus);

  return {
    ionicStrengthM,
    ionicStrengthMm: ionicStrengthM * 1e3,
    netSignedChargeM,
  };
}

/**
 * Computes ionic strength I, Debye-Huckel screening length kappa^-1 (nm),
 * inverse Debye parameter kappa, and Bjerrum length lambda_B (nm).
 */
export function computeIonicStrengthAndDebyeLength(
  input: ElectrolyteDebyeInput,
): DebyeLengthResult {
  const {
    ions,
    salt,
    ionicStrengthM: directIonicStrengthM,
    ionicStrengthMm: directIonicStrengthMm,
    temperatureK = DEFAULT_TEMPERATURE_K,
    relativePermittivity = DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K,
  } = input;

  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a finite positive number.");
  }
  if (!Number.isFinite(relativePermittivity) || relativePermittivity <= 0) {
    throw new Error("relativePermittivity must be a finite positive number.");
  }

  let ionicStrengthM: number;
  let netSignedChargeM = 0;

  if (ions !== undefined) {
    const computed = computeIonicStrength(ions);
    ionicStrengthM = computed.ionicStrengthM;
    netSignedChargeM = computed.netSignedChargeM;
  } else if (salt !== undefined) {
    const computed = computeIonicStrength(salt);
    ionicStrengthM = computed.ionicStrengthM;
    netSignedChargeM = computed.netSignedChargeM;
  } else if (directIonicStrengthM !== undefined || directIonicStrengthMm !== undefined) {
    ionicStrengthM = resolveMolarity(
      directIonicStrengthM,
      directIonicStrengthMm,
      "ionicStrength",
    );
  } else {
    throw new Error(
      "Electrolyte input requires ions, salt, ionicStrengthM, or ionicStrengthMm.",
    );
  }

  if (!Number.isFinite(ionicStrengthM) || ionicStrengthM <= 0) {
    throw new Error(
      "Computed ionic strength I must be strictly positive to define a finite Debye screening length.",
    );
  }

  const permittivity = VACUUM_PERMITTIVITY_F_PER_M * relativePermittivity;
  const thermalEnergyJoules = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;
  const thermalVoltageMv = (thermalEnergyJoules / ELEMENTARY_CHARGE_C) * 1e3;
  const ionicStrengthMolPerM3 = ionicStrengthM * 1000;

  // kappa^2 = (2 * I_mol_per_m3 * F^2) / (epsilon_0 * epsilon_r * R * T)
  const kappaSquaredPerM2 =
    (2 *
      ionicStrengthMolPerM3 *
      FARADAY_CONSTANT_C_PER_MOL *
      FARADAY_CONSTANT_C_PER_MOL) /
    (permittivity * GAS_CONSTANT_J_PER_MOL_K * temperatureK);

  const kappaPerM = Math.sqrt(kappaSquaredPerM2);
  const kappaPerNm = kappaPerM * 1e-9;
  const debyeLengthM = 1 / kappaPerM;
  const debyeLengthNm = debyeLengthM * 1e9;

  const bjerrumLengthM =
    (ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
    (4 * Math.PI * permittivity * thermalEnergyJoules);
  const bjerrumLengthNm = bjerrumLengthM * 1e9;

  return {
    ionicStrengthM,
    ionicStrengthMm: ionicStrengthM * 1e3,
    ionicStrengthMolPerM3,
    kappaPerM,
    kappaPerNm,
    debyeLengthM,
    debyeLengthNm,
    bjerrumLengthNm,
    thermalEnergyJoules,
    thermalVoltageMv,
    netSignedChargeM,
    temperatureK,
    relativePermittivity,
  };
}

// ============================================================================
// 2. Henry's Function f(kappa * a) & Electrophoretic Mobility mu_e <-> zeta
// ============================================================================

export type HenryModel =
  | "henry_exact"
  | "ohshima_1994"
  | "smoluchowski"
  | "huckel";

export type ElectrophoreticRegime =
  | "huckel"
  | "intermediate_henry"
  | "smoluchowski";

export interface HenryFunctionDetail {
  readonly kappaTimesRadius: number;
  /**
   * Henry factor f(kappa * a) in Hückel-normalized convention [1.0, 1.5], where:
   *   mu_e = (2 * epsilon_0 * epsilon_r * zeta) / (3 * eta) * f(kappa * a)
   *   f(0) = 1.0 (Hückel limit) and f(infinity) = 1.5 (Smoluchowski limit).
   */
  readonly henryFactor: number;
  /** Smoluchowski-normalized ratio (2/3) * f(kappa * a) in [2/3, 1.0]. */
  readonly smoluchowskiRatio: number;
  readonly model: HenryModel;
  readonly regime: ElectrophoreticRegime;
}

/**
 * Evaluates Henry's electrophoretic retardation function f(kappa * a) in [1.0, 1.5].
 *
 * - `"henry_exact"` (default): Evaluates Henry's (1931, Proc. R. Soc. London A 133, 106)
 *   exact integral transformed onto the boundary-layer coordinate delta = 1 - 1/(1 + t):
 *     f(x) = 3/2 - (3/2) * integral_0^infty exp(-x * t) * (5 / (1 + t)^7 - 2 / (1 + t)^5) dt
 *   Free of polynomial-vs-E_1(x) catastrophic cancellation across all x >= 0.
 * - `"ohshima_1994"`: Ohshima's closed-form formula (J. Colloid Interface Sci. 1994, 168, 269):
 *     f(x) = 1 + 0.5 / [1 + 2.5 / (x * (1 + 2 * exp(-x)))]^3
 * - `"smoluchowski"`: Thin double-layer limit f = 1.5 (kappa * a >> 1).
 * - `"huckel"`: Thick double-layer / non-aqueous point-particle limit f = 1.0 (kappa * a << 1).
 */
export function computeHenryFunction(
  kappaTimesRadius: number,
  model: HenryModel = "henry_exact",
): number {
  if (!Number.isFinite(kappaTimesRadius) || kappaTimesRadius < 0) {
    throw new Error("kappaTimesRadius (kappa * a) must be a finite non-negative number.");
  }

  if (model === "smoluchowski") {
    return 1.5;
  }
  if (model === "huckel") {
    return 1.0;
  }
  if (kappaTimesRadius === 0) {
    return 1.0;
  }

  if (model === "ohshima_1994") {
    const denomTerm =
      1 + 2.5 / (kappaTimesRadius * (1 + 2 * Math.exp(-kappaTimesRadius)));
    return 1 + 0.5 / (denomTerm * denomTerm * denomTerm);
  }

  if (model !== "henry_exact") {
    throw new Error(`Unsupported Henry model: ${String(model)}`);
  }

  // For t > 45 / x, exp(-x * t) < exp(-45) ~ 2.86e-20, so the discarded tail is < 9e-20.
  const x = kappaTimesRadius;
  const deltaMax = 45 / (x + 45);
  const integral = integrateCompositeGaussLegendre5(
    (delta) => {
      const oneMinusDelta = 1 - delta;
      const exponent = (-x * delta) / oneMinusDelta;
      const v2 = oneMinusDelta * oneMinusDelta;
      const v3 = v2 * oneMinusDelta;
      return Math.exp(exponent) * v3 * (5 * v2 - 2);
    },
    0,
    deltaMax,
    16,
  );

  return Math.min(1.5, Math.max(1.0, 1.5 - 1.5 * integral));
}

export function evaluateHenryFunctionDetail(
  kappaTimesRadius: number,
  model: HenryModel = "henry_exact",
): HenryFunctionDetail {
  const henryFactor = computeHenryFunction(kappaTimesRadius, model);
  const regime: ElectrophoreticRegime =
    kappaTimesRadius < 0.1
      ? "huckel"
      : kappaTimesRadius > 100
        ? "smoluchowski"
        : "intermediate_henry";

  return {
    kappaTimesRadius,
    henryFactor,
    smoluchowskiRatio: (2 / 3) * henryFactor,
    model,
    regime,
  };
}

export interface ElectrophoreticSystemBaseInput {
  /** Sphere radius a in nm. Optional when particleDiameterNm or kappaTimesRadius is provided. */
  readonly particleRadiusNm?: number;
  /** Hydrodynamic diameter d = 2a in nm; used when particleRadiusNm is omitted. */
  readonly particleDiameterNm?: number;
  /** Direct dimensionless product kappa * a; overrides radius/electrolyte lookup if provided. */
  readonly kappaTimesRadius?: number;
  /** Direct Debye screening length kappa^-1 in nm. */
  readonly debyeLengthNm?: number;
  /** Electrolyte ionic strength I in mol L^-1 (M) if debyeLengthNm is not directly given. */
  readonly ionicStrengthM?: number;
  /** Electrolyte ionic strength I in mmol L^-1 (mM) if debyeLengthNm is not directly given. */
  readonly ionicStrengthMm?: number;
  /** Explicit dissolved ion species to compute Debye length if debyeLengthNm is omitted. */
  readonly ions?: ReadonlyArray<IonSpeciesInput>;
  /** Single-salt electrolyte specification to compute Debye length if debyeLengthNm is omitted. */
  readonly salt?: SaltElectrolyteInput;
  /** Henry model selection (defaults to "henry_exact"). */
  readonly henryModel?: HenryModel;
  /** Absolute temperature T in K (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Relative dielectric permittivity epsilon_r (defaults to 78.54). */
  readonly relativePermittivity?: number;
  /** Dynamic viscosity eta in Pa s (defaults to 0.890e-3 Pa s for water at 298.15 K). */
  readonly viscosityPaS?: number;
  /** Dynamic viscosity eta in mPa s (= cP); used when viscosityPaS is omitted. */
  readonly viscosityMpaS?: number;
}

export interface ZetaFromMobilityInput extends ElectrophoreticSystemBaseInput {
  /** Electrophoretic mobility mu_e in SI units (m^2 V^-1 s^-1). */
  readonly mobilityM2PerVs?: number;
  /**
   * Electrophoretic mobility mu_e in practical ELS units (um cm V^-1 s^-1 = 10^-8 m^2 V^-1 s^-1);
   * used when mobilityM2PerVs is omitted.
   */
  readonly mobilityUmCmPerVs?: number;
}

export interface MobilityFromZetaInput extends ElectrophoreticSystemBaseInput {
  /** Zeta potential in millivolts (mV). */
  readonly zetaPotentialMv?: number;
  /** Zeta potential in Volts (V); used when zetaPotentialMv is omitted. */
  readonly zetaPotentialV?: number;
}

export interface ZetaMobilityConversionResult {
  readonly zetaPotentialMv: number;
  readonly zetaPotentialV: number;
  readonly mobilityM2PerVs: number;
  readonly mobilityUmCmPerVs: number;
  readonly kappaTimesRadius: number;
  readonly debyeLengthNm: number | null;
  readonly particleRadiusNm: number | null;
  readonly henryFactor: number;
  readonly smoluchowskiRatio: number;
  readonly henryModel: HenryModel;
  readonly regime: ElectrophoreticRegime;
  readonly temperatureK: number;
  readonly relativePermittivity: number;
  readonly viscosityPaS: number;
}

function resolveElectrophoreticGeometryAndMedium(
  input: ElectrophoreticSystemBaseInput,
): {
  readonly kappaTimesRadius: number;
  readonly debyeLengthNm: number | null;
  readonly particleRadiusNm: number | null;
  readonly henryDetail: HenryFunctionDetail;
  readonly temperatureK: number;
  readonly relativePermittivity: number;
  readonly viscosityPaS: number;
} {
  const temperatureK = input.temperatureK ?? DEFAULT_TEMPERATURE_K;
  const relativePermittivity =
    input.relativePermittivity ?? DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K;
  const viscosityPaS =
    input.viscosityPaS !== undefined
      ? input.viscosityPaS
      : input.viscosityMpaS !== undefined
        ? input.viscosityMpaS * 1e-3
        : DEFAULT_WATER_VISCOSITY_PA_S_298K;

  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a finite positive number.");
  }
  if (!Number.isFinite(relativePermittivity) || relativePermittivity <= 0) {
    throw new Error("relativePermittivity must be a finite positive number.");
  }
  if (!Number.isFinite(viscosityPaS) || viscosityPaS <= 0) {
    throw new Error("viscosityPaS (or viscosityMpaS) must be a finite positive number.");
  }

  const henryModel = input.henryModel ?? "henry_exact";

  let particleRadiusNm: number | null = null;
  if (input.particleRadiusNm !== undefined) {
    if (!Number.isFinite(input.particleRadiusNm) || input.particleRadiusNm <= 0) {
      throw new Error("particleRadiusNm must be a finite positive number.");
    }
    particleRadiusNm = input.particleRadiusNm;
  } else if (input.particleDiameterNm !== undefined) {
    if (!Number.isFinite(input.particleDiameterNm) || input.particleDiameterNm <= 0) {
      throw new Error("particleDiameterNm must be a finite positive number.");
    }
    particleRadiusNm = 0.5 * input.particleDiameterNm;
  }

  let debyeLengthNm: number | null = null;
  if (input.debyeLengthNm !== undefined) {
    if (!Number.isFinite(input.debyeLengthNm) || input.debyeLengthNm <= 0) {
      throw new Error("debyeLengthNm must be a finite positive number.");
    }
    debyeLengthNm = input.debyeLengthNm;
  } else if (
    input.ions !== undefined ||
    input.salt !== undefined ||
    input.ionicStrengthM !== undefined ||
    input.ionicStrengthMm !== undefined
  ) {
    debyeLengthNm = computeIonicStrengthAndDebyeLength({
      ions: input.ions,
      salt: input.salt,
      ionicStrengthM: input.ionicStrengthM,
      ionicStrengthMm: input.ionicStrengthMm,
      temperatureK,
      relativePermittivity,
    }).debyeLengthNm;
  }

  let kappaTimesRadius: number;
  if (input.kappaTimesRadius !== undefined) {
    if (!Number.isFinite(input.kappaTimesRadius) || input.kappaTimesRadius < 0) {
      throw new Error("kappaTimesRadius must be a finite non-negative number.");
    }
    kappaTimesRadius = input.kappaTimesRadius;
  } else if (particleRadiusNm !== null && debyeLengthNm !== null) {
    kappaTimesRadius = particleRadiusNm / debyeLengthNm;
  } else if (henryModel === "smoluchowski") {
    kappaTimesRadius = Number.POSITIVE_INFINITY;
  } else if (henryModel === "huckel") {
    kappaTimesRadius = 0;
  } else {
    throw new Error(
      "Provide kappaTimesRadius, or particleRadiusNm/particleDiameterNm together with debyeLengthNm or electrolyte concentration.",
    );
  }

  const henryFactor = Number.isFinite(kappaTimesRadius)
    ? computeHenryFunction(kappaTimesRadius, henryModel)
    : henryModel === "smoluchowski"
      ? 1.5
      : 1.0;

  const regime: ElectrophoreticRegime =
    !Number.isFinite(kappaTimesRadius) || kappaTimesRadius > 100
      ? "smoluchowski"
      : kappaTimesRadius < 0.1
        ? "huckel"
        : "intermediate_henry";

  return {
    kappaTimesRadius,
    debyeLengthNm,
    particleRadiusNm,
    henryDetail: {
      kappaTimesRadius,
      henryFactor,
      smoluchowskiRatio: (2 / 3) * henryFactor,
      model: henryModel,
      regime,
    },
    temperatureK,
    relativePermittivity,
    viscosityPaS,
  };
}

/**
 * Converts measured electrophoretic mobility mu_e into zeta potential (mV and V)
 * using Henry's equation: zeta = (3 * eta * mu_e) / (2 * epsilon_0 * epsilon_r * f(kappa * a)).
 */
export function zetaPotentialFromMobility(
  input: ZetaFromMobilityInput,
): ZetaMobilityConversionResult {
  let mobilityM2PerVs: number;
  if (input.mobilityM2PerVs !== undefined) {
    if (!Number.isFinite(input.mobilityM2PerVs)) {
      throw new Error("mobilityM2PerVs must be a finite number.");
    }
    mobilityM2PerVs = input.mobilityM2PerVs;
  } else if (input.mobilityUmCmPerVs !== undefined) {
    if (!Number.isFinite(input.mobilityUmCmPerVs)) {
      throw new Error("mobilityUmCmPerVs must be a finite number.");
    }
    mobilityM2PerVs = input.mobilityUmCmPerVs * 1e-8;
  } else {
    throw new Error("Either mobilityM2PerVs or mobilityUmCmPerVs must be provided.");
  }

  const sys = resolveElectrophoreticGeometryAndMedium(input);
  const permittivity = VACUUM_PERMITTIVITY_F_PER_M * sys.relativePermittivity;
  const zetaPotentialV =
    (3 * sys.viscosityPaS * mobilityM2PerVs) /
    (2 * permittivity * sys.henryDetail.henryFactor);
  const zetaPotentialMv = zetaPotentialV * 1e3;

  return {
    zetaPotentialMv,
    zetaPotentialV,
    mobilityM2PerVs,
    mobilityUmCmPerVs: mobilityM2PerVs * 1e8,
    kappaTimesRadius: sys.kappaTimesRadius,
    debyeLengthNm: sys.debyeLengthNm,
    particleRadiusNm: sys.particleRadiusNm,
    henryFactor: sys.henryDetail.henryFactor,
    smoluchowskiRatio: sys.henryDetail.smoluchowskiRatio,
    henryModel: sys.henryDetail.model,
    regime: sys.henryDetail.regime,
    temperatureK: sys.temperatureK,
    relativePermittivity: sys.relativePermittivity,
    viscosityPaS: sys.viscosityPaS,
  };
}

/**
 * Converts zeta potential (mV or V) into electrophoretic mobility mu_e
 * (both SI m^2 V^-1 s^-1 and experimental um cm V^-1 s^-1) via Henry's equation:
 *   mu_e = (2 * epsilon_0 * epsilon_r * zeta / (3 * eta)) * f(kappa * a).
 */
export function mobilityFromZetaPotential(
  input: MobilityFromZetaInput,
): ZetaMobilityConversionResult {
  let zetaPotentialV: number;
  if (input.zetaPotentialMv !== undefined) {
    if (!Number.isFinite(input.zetaPotentialMv)) {
      throw new Error("zetaPotentialMv must be a finite number.");
    }
    zetaPotentialV = input.zetaPotentialMv * 1e-3;
  } else if (input.zetaPotentialV !== undefined) {
    if (!Number.isFinite(input.zetaPotentialV)) {
      throw new Error("zetaPotentialV must be a finite number.");
    }
    zetaPotentialV = input.zetaPotentialV;
  } else {
    throw new Error("Either zetaPotentialMv or zetaPotentialV must be provided.");
  }

  const sys = resolveElectrophoreticGeometryAndMedium(input);
  const permittivity = VACUUM_PERMITTIVITY_F_PER_M * sys.relativePermittivity;
  const mobilityM2PerVs =
    ((2 * permittivity * zetaPotentialV) / (3 * sys.viscosityPaS)) *
    sys.henryDetail.henryFactor;

  return {
    zetaPotentialMv: zetaPotentialV * 1e3,
    zetaPotentialV,
    mobilityM2PerVs,
    mobilityUmCmPerVs: mobilityM2PerVs * 1e8,
    kappaTimesRadius: sys.kappaTimesRadius,
    debyeLengthNm: sys.debyeLengthNm,
    particleRadiusNm: sys.particleRadiusNm,
    henryFactor: sys.henryDetail.henryFactor,
    smoluchowskiRatio: sys.henryDetail.smoluchowskiRatio,
    henryModel: sys.henryDetail.model,
    regime: sys.henryDetail.regime,
    temperatureK: sys.temperatureK,
    relativePermittivity: sys.relativePermittivity,
    viscosityPaS: sys.viscosityPaS,
  };
}

// ============================================================================
// 3. Spherical DLVO Interaction Profile V_DLVO(h) / (k_B T) & Energy Barrier
// ============================================================================

export type VdwModel = "hamaker_exact" | "derjaguin";

export type EdlModel =
  | "hhf_constant_potential"
  | "lsa_gouy_chapman"
  | "bell_levine_mccartney"
  | "constant_charge";

export type ColloidStabilityRegime =
  | "rapid_coagulation"
  | "unstable_slow_aggregation"
  | "metastable"
  | "kinetically_stable";

export interface DlvoPotentialPoint {
  readonly separationNm: number;
  readonly vdwKt: number;
  readonly edlKt: number;
  readonly totalDlvoKt: number;
  readonly vdwJoules: number;
  readonly edlJoules: number;
  readonly totalDlvoJoules: number;
}

export interface ComputeDlvoProfileInput {
  /** Radius a of identical spherical nanoparticles in nm (or sphere 1 radius if particleRadius2Nm is set). */
  readonly particleRadiusNm: number;
  /** Optional second sphere radius a_2 in nm for heteroaggregation (defaults to particleRadiusNm). */
  readonly particleRadius2Nm?: number;
  /** Surface / zeta potential of sphere 1 in mV. */
  readonly zetaPotentialMv: number;
  /** Optional surface / zeta potential of sphere 2 in mV (defaults to zetaPotentialMv). */
  readonly zetaPotential2Mv?: number;
  /** Effective Hamaker constant A_H across the medium in Joules (A_H > 0 for attraction). */
  readonly hamakerConstantJ: number;
  /** Direct Debye screening length kappa^-1 in nm (optional if electrolyte is provided). */
  readonly debyeLengthNm?: number;
  /** Electrolyte ionic strength I in mol L^-1 (M). */
  readonly ionicStrengthM?: number;
  /** Electrolyte ionic strength I in mmol L^-1 (mM). */
  readonly ionicStrengthMm?: number;
  /** Explicit dissolved ion species list. */
  readonly ions?: ReadonlyArray<IonSpeciesInput>;
  /** Single-salt electrolyte specification. */
  readonly salt?: SaltElectrolyteInput;
  /**
   * Effective counterion valence z >= 1 used in nonlinear Gouy-Chapman tanh(z e psi / 4 k_B T)
   * when edlModel is "lsa_gouy_chapman" or "bell_levine_mccartney" (auto-inferred from salt/ions or defaults to 1).
   */
  readonly valence?: number;
  /** Optional custom surface-to-surface separation distances h in nm (must all be > 0). */
  readonly separationsNm?: ReadonlyArray<number>;
  /** Van der Waals formulation (defaults to "hamaker_exact"). */
  readonly vdwModel?: VdwModel;
  /** Electrostatic double-layer formulation (defaults to "hhf_constant_potential"). */
  readonly edlModel?: EdlModel;
  /** Absolute temperature T in K (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Solvent relative dielectric permittivity epsilon_r (defaults to 78.54). */
  readonly relativePermittivity?: number;
}

export interface DlvoPotentialProfileResult {
  readonly particleRadius1Nm: number;
  readonly particleRadius2Nm: number;
  readonly effectiveDerjaguinRadiusNm: number;
  readonly zetaPotential1Mv: number;
  readonly zetaPotential2Mv: number;
  readonly hamakerConstantJ: number;
  readonly debyeLengthNm: number;
  readonly kappaPerNm: number;
  readonly kappaTimesEffectiveRadius: number;
  readonly vdwModel: VdwModel;
  readonly edlModel: EdlModel;
  readonly valence: number;
  readonly temperatureK: number;
  readonly relativePermittivity: number;
  readonly thermalEnergyJoules: number;
  readonly hasEnergyBarrier: boolean;
  readonly barrierHeightKt: number;
  readonly barrierHeightJoules: number;
  readonly barrierSeparationNm: number | null;
  readonly secondaryMinimumKt: number | null;
  readonly secondaryMinimumSeparationNm: number | null;
  readonly barrierFromSecondaryMinimumKt: number;
  readonly fuchsStabilityRatioW: number;
  readonly stabilityRegime: ColloidStabilityRegime;
  readonly points: ReadonlyArray<DlvoPotentialPoint>;
}

/**
 * Evaluates unretarded sphere-sphere van der Waals interaction energy V_vdW(h) in Joules.
 * Uses cancellation-free factorizations r^2 - (a1 + a2)^2 = h * (2*a1 + 2*a2 + h) and
 * r^2 - (a1 - a2)^2 = (2*a1 + h) * (2*a2 + h) in Hamaker's (1937) exact formula.
 */
export function computeSphericalVdwEnergyJoules(
  separationM: number,
  radius1M: number,
  radius2M: number,
  hamakerConstantJ: number,
  model: VdwModel = "hamaker_exact",
): number {
  if (!Number.isFinite(separationM) || separationM <= 0) {
    throw new Error("separationM must be a finite positive distance.");
  }
  if (
    !Number.isFinite(radius1M) ||
    radius1M <= 0 ||
    !Number.isFinite(radius2M) ||
    radius2M <= 0
  ) {
    throw new Error("Sphere radii must be finite positive numbers.");
  }
  if (!Number.isFinite(hamakerConstantJ)) {
    throw new Error("hamakerConstantJ must be a finite number.");
  }

  if (model === "derjaguin") {
    const aEff = (radius1M * radius2M) / (radius1M + radius2M);
    return (-hamakerConstantJ * aEff) / (6 * separationM);
  }

  if (model !== "hamaker_exact") {
    throw new Error(`Unsupported van der Waals model: ${String(model)}`);
  }

  const twoA1A2 = 2 * radius1M * radius2M;
  const d1 = separationM * (2 * radius1M + 2 * radius2M + separationM);
  const d2 = (2 * radius1M + separationM) * (2 * radius2M + separationM);

  return (-hamakerConstantJ / 6) * (twoA1A2 / d1 + twoA1A2 / d2 + Math.log(d1 / d2));
}

/**
 * Evaluates sphere-sphere electrostatic double-layer interaction energy V_EDL(h) in Joules.
 */
export function computeSphericalEdlEnergyJoules(params: {
  readonly separationM: number;
  readonly radius1M: number;
  readonly radius2M: number;
  readonly potential1V: number;
  readonly potential2V: number;
  readonly kappaPerM: number;
  readonly temperatureK?: number;
  readonly relativePermittivity?: number;
  readonly valence?: number;
  readonly model?: EdlModel;
}): number {
  const {
    separationM,
    radius1M,
    radius2M,
    potential1V,
    potential2V,
    kappaPerM,
    temperatureK = DEFAULT_TEMPERATURE_K,
    relativePermittivity = DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K,
    valence = 1,
    model = "hhf_constant_potential",
  } = params;

  if (!Number.isFinite(separationM) || separationM <= 0) {
    throw new Error("separationM must be a finite positive distance.");
  }
  if (!Number.isFinite(kappaPerM) || kappaPerM <= 0) {
    throw new Error("kappaPerM must be a finite positive number.");
  }
  if (!Number.isFinite(valence) || valence <= 0) {
    throw new Error("valence must be a finite positive number.");
  }

  const permittivity = VACUUM_PERMITTIVITY_F_PER_M * relativePermittivity;
  const kh = kappaPerM * separationM;
  const expNegKh = Math.exp(-kh);
  const aEff = (radius1M * radius2M) / (radius1M + radius2M);

  if (model === "hhf_constant_potential") {
    // Algebraic HHF identity avoiding 0 * (-Infinity) when potential1V === potential2V:
    //   V_HHF = pi * eps * a_eff * [ (psi1 + psi2)^2 * ln(1 + e^-kh) + (psi1 - psi2)^2 * ln(1 - e^-kh) ]
    const sumPsi = potential1V + potential2V;
    const diffPsi = potential1V - potential2V;
    const symTerm = sumPsi * sumPsi * Math.log1p(expNegKh);
    if (Math.abs(diffPsi) <= 1e-18) {
      return Math.PI * permittivity * aEff * symTerm;
    }
    const oneMinusExp = -Math.expm1(-kh);
    const clampedOneMinus = Math.max(Number.MIN_VALUE, oneMinusExp);
    const asymTerm = diffPsi * diffPsi * Math.log(clampedOneMinus);
    return Math.PI * permittivity * aEff * (symTerm + asymTerm);
  }

  if (model === "constant_charge") {
    // Wiese-Healy (1970) constant-charge Derjaguin formula:
    //   V_CC = pi * eps * a_eff * [ -(psi1 + psi2)^2 * ln(1 - e^-kh) - (psi1 - psi2)^2 * ln(1 + e^-kh) ]
    const sumPsi = potential1V + potential2V;
    const diffPsi = potential1V - potential2V;
    const oneMinusExp = Math.max(Number.MIN_VALUE, -Math.expm1(-kh));
    const symTerm = -sumPsi * sumPsi * Math.log(oneMinusExp);
    const asymTerm = -diffPsi * diffPsi * Math.log1p(expNegKh);
    return Math.PI * permittivity * aEff * (symTerm + asymTerm);
  }

  const kBT = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;
  const ze = valence * ELEMENTARY_CHARGE_C;
  const gamma1 = Math.tanh((ze * potential1V) / (4 * kBT));
  const gamma2 = Math.tanh((ze * potential2V) / (4 * kBT));
  const thermalScale = kBT / ze;

  if (model === "lsa_gouy_chapman") {
    // Derjaguin Gouy-Chapman LSA: for equal spheres a_eff = a/2 => 32 * pi * eps * a * (kBT/ze)^2 * gamma^2 * e^-kh
    return (
      64 *
      Math.PI *
      permittivity *
      aEff *
      thermalScale *
      thermalScale *
      gamma1 *
      gamma2 *
      expNegKh
    );
  }

  if (model === "bell_levine_mccartney") {
    // Spherical curvature-corrected Gouy-Chapman LSA using a1 * a2 / (a1 + a2 + h)
    const geometricFactor = (radius1M * radius2M) / (radius1M + radius2M + separationM);
    return (
      64 *
      Math.PI *
      permittivity *
      geometricFactor *
      thermalScale *
      thermalScale *
      gamma1 *
      gamma2 *
      expNegKh
    );
  }

  throw new Error(`Unsupported electrostatic double-layer model: ${String(model)}`);
}

function inferCounterionValence(
  input: ComputeDlvoProfileInput,
  averagePotentialMv: number,
): number {
  if (input.valence !== undefined) {
    if (!Number.isFinite(input.valence) || input.valence <= 0) {
      throw new Error("valence must be a finite positive number.");
    }
    return Math.abs(input.valence);
  }

  if (input.salt !== undefined) {
    const saltInfo = resolveSaltStoichiometry(input.salt);
    if (averagePotentialMv < 0) {
      return saltInfo.zPlus;
    }
    if (averagePotentialMv > 0) {
      return saltInfo.zMinus;
    }
    return Math.max(saltInfo.zPlus, saltInfo.zMinus);
  }

  if (input.ions !== undefined && input.ions.length > 0) {
    let bestCounterValence = 0;
    let maxAnyValence = 1;
    for (const ion of input.ions) {
      const absZ = Math.abs(ion.chargeNumber);
      if (absZ > maxAnyValence) {
        maxAnyValence = absZ;
      }
      const isCounterion =
        (averagePotentialMv < 0 && ion.chargeNumber > 0) ||
        (averagePotentialMv > 0 && ion.chargeNumber < 0);
      if (isCounterion && absZ > bestCounterValence) {
        bestCounterValence = absZ;
      }
    }
    return bestCounterValence > 0 ? bestCounterValence : maxAnyValence;
  }

  return 1;
}

const GOLDEN_RATIO_CONJUGATE = 0.5 * (Math.sqrt(5) - 1); // ~0.6180339887498949

function goldenSectionMaximize(
  fn: (hNm: number) => number,
  leftNm: number,
  rightNm: number,
  iterations: number = 72,
): { readonly hNm: number; readonly value: number } {
  let a = leftNm;
  let b = rightNm;
  let c = b - GOLDEN_RATIO_CONJUGATE * (b - a);
  let d = a + GOLDEN_RATIO_CONJUGATE * (b - a);
  let fc = fn(c);
  let fd = fn(d);

  for (let iter = 0; iter < iterations; iter += 1) {
    if (fc >= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - GOLDEN_RATIO_CONJUGATE * (b - a);
      fc = fn(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GOLDEN_RATIO_CONJUGATE * (b - a);
      fd = fn(d);
    }
  }

  const hBest = 0.5 * (a + b);
  return { hNm: hBest, value: fn(hBest) };
}

function goldenSectionMinimize(
  fn: (hNm: number) => number,
  leftNm: number,
  rightNm: number,
  iterations: number = 72,
): { readonly hNm: number; readonly value: number } {
  const negated = goldenSectionMaximize((h) => -fn(h), leftNm, rightNm, iterations);
  return { hNm: negated.hNm, value: -negated.value };
}

function classifyDlvoStability(barrierHeightKt: number): ColloidStabilityRegime {
  if (barrierHeightKt <= 0) {
    return "rapid_coagulation";
  }
  if (barrierHeightKt < 5) {
    return "unstable_slow_aggregation";
  }
  if (barrierHeightKt < 15) {
    return "metastable";
  }
  return "kinetically_stable";
}

function buildDefaultSeparationGridNm(debyeLengthNm: number): number[] {
  const hMin = 0.15;
  const hMax = Math.max(30, Math.min(300, 12 * debyeLengthNm));
  const count = 80;
  const logRatio = Math.log(hMax / hMin);
  const grid: number[] = [];
  for (let i = 0; i < count; i += 1) {
    grid.push(hMin * Math.exp((i * logRatio) / (count - 1)));
  }
  return grid;
}

/**
 * Computes the complete spherical nanoparticle DLVO potential curve V_DLVO(h) / (k_B T),
 * refines the exact continuous energy barrier height and secondary minimum via golden-section
 * search, and evaluates the Fuchs colloidal stability ratio W.
 */
export function computeDlvoPotentialProfile(
  input: ComputeDlvoProfileInput,
): DlvoPotentialProfileResult {
  const {
    particleRadiusNm: r1Nm,
    particleRadius2Nm: r2NmArg,
    zetaPotentialMv: zeta1Mv,
    zetaPotential2Mv: zeta2MvArg,
    hamakerConstantJ,
    vdwModel = "hamaker_exact",
    edlModel = "hhf_constant_potential",
    temperatureK = DEFAULT_TEMPERATURE_K,
    relativePermittivity = DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K,
  } = input;

  const r2Nm = r2NmArg ?? r1Nm;
  const zeta2Mv = zeta2MvArg ?? zeta1Mv;

  if (!Number.isFinite(r1Nm) || r1Nm <= 0 || !Number.isFinite(r2Nm) || r2Nm <= 0) {
    throw new Error("Particle radii must be finite positive numbers.");
  }
  if (!Number.isFinite(zeta1Mv) || !Number.isFinite(zeta2Mv)) {
    throw new Error("Zeta potentials must be finite numbers.");
  }
  if (!Number.isFinite(hamakerConstantJ) || hamakerConstantJ <= 0) {
    throw new Error("hamakerConstantJ must be a finite positive number.");
  }
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a finite positive number.");
  }
  if (!Number.isFinite(relativePermittivity) || relativePermittivity <= 0) {
    throw new Error("relativePermittivity must be a finite positive number.");
  }

  let debyeLengthNm: number;
  if (input.debyeLengthNm !== undefined) {
    if (!Number.isFinite(input.debyeLengthNm) || input.debyeLengthNm <= 0) {
      throw new Error("debyeLengthNm must be a finite positive number.");
    }
    debyeLengthNm = input.debyeLengthNm;
  } else {
    debyeLengthNm = computeIonicStrengthAndDebyeLength({
      ions: input.ions,
      salt: input.salt,
      ionicStrengthM: input.ionicStrengthM,
      ionicStrengthMm: input.ionicStrengthMm,
      temperatureK,
      relativePermittivity,
    }).debyeLengthNm;
  }

  const valence = inferCounterionValence(input, 0.5 * (zeta1Mv + zeta2Mv));
  const kappaPerNm = 1 / debyeLengthNm;
  const kappaPerM = kappaPerNm * 1e9;
  const thermalEnergyJoules = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;

  const r1M = r1Nm * 1e-9;
  const r2M = r2Nm * 1e-9;
  const psi1V = zeta1Mv * 1e-3;
  const psi2V = zeta2Mv * 1e-3;

  const evaluatePoint = (hNm: number): DlvoPotentialPoint => {
    const hM = hNm * 1e-9;
    const vdwJoules = computeSphericalVdwEnergyJoules(
      hM,
      r1M,
      r2M,
      hamakerConstantJ,
      vdwModel,
    );
    const edlJoules = computeSphericalEdlEnergyJoules({
      separationM: hM,
      radius1M: r1M,
      radius2M: r2M,
      potential1V: psi1V,
      potential2V: psi2V,
      kappaPerM,
      temperatureK,
      relativePermittivity,
      valence,
      model: edlModel,
    });
    const totalDlvoJoules = vdwJoules + edlJoules;
    return {
      separationNm: hNm,
      vdwKt: vdwJoules / thermalEnergyJoules,
      edlKt: edlJoules / thermalEnergyJoules,
      totalDlvoKt: totalDlvoJoules / thermalEnergyJoules,
      vdwJoules,
      edlJoules,
      totalDlvoJoules,
    };
  };

  const evaluateTotalKt = (hNm: number): number => evaluatePoint(hNm).totalDlvoKt;

  const separationsNm =
    input.separationsNm !== undefined
      ? input.separationsNm
      : buildDefaultSeparationGridNm(debyeLengthNm);

  if (!Array.isArray(separationsNm) || separationsNm.length === 0) {
    throw new Error("separationsNm must contain at least one positive distance.");
  }

  const points: DlvoPotentialPoint[] = separationsNm.map((hNm, idx) => {
    if (!Number.isFinite(hNm) || hNm <= 0) {
      throw new Error(`separationsNm[${idx}] must be a finite positive distance.`);
    }
    return evaluatePoint(hNm);
  });

  // High-resolution logarithmic scan across [1e-4 nm, max(250 nm, 30 * kappa^-1)]
  // to bracket all local maxima (primary barrier) and local minima (secondary minimum).
  const scanMinNm = 1e-4;
  const scanMaxNm = Math.max(250, 30 * debyeLengthNm);
  const scanCount = 600;
  const logSpan = Math.log(scanMaxNm / scanMinNm);
  const scanHs: number[] = new Array<number>(scanCount);
  const scanVs: number[] = new Array<number>(scanCount);

  for (let i = 0; i < scanCount; i += 1) {
    const h = scanMinNm * Math.exp((i * logSpan) / (scanCount - 1));
    scanHs[i] = h;
    scanVs[i] = evaluateTotalKt(h);
  }

  let bestBarrierKt = 0;
  let bestBarrierHNm: number | null = null;

  for (let i = 1; i < scanCount - 1; i += 1) {
    const vPrev = scanVs[i - 1];
    const vCurr = scanVs[i];
    const vNext = scanVs[i + 1];
    if (vCurr >= vPrev && vCurr >= vNext && (vCurr > vPrev || vCurr > vNext)) {
      const refined = goldenSectionMaximize(
        evaluateTotalKt,
        scanHs[i - 1],
        scanHs[i + 1],
      );
      if (refined.value > 1e-9 && refined.value > bestBarrierKt) {
        bestBarrierKt = refined.value;
        bestBarrierHNm = refined.hNm;
      }
    }
  }

  const hasEnergyBarrier = bestBarrierHNm !== null && bestBarrierKt > 0;

  let secondaryMinimumKt: number | null = null;
  let secondaryMinimumSeparationNm: number | null = null;

  if (hasEnergyBarrier && bestBarrierHNm !== null) {
    for (let i = 1; i < scanCount - 1; i += 1) {
      if (scanHs[i + 1] <= bestBarrierHNm) {
        continue;
      }
      const vPrev = scanVs[i - 1];
      const vCurr = scanVs[i];
      const vNext = scanVs[i + 1];
      if (vCurr <= vPrev && vCurr <= vNext && (vCurr < vPrev || vCurr < vNext)) {
        const leftBound = Math.max(bestBarrierHNm * (1 + 1e-7), scanHs[i - 1]);
        if (leftBound < scanHs[i + 1]) {
          const refinedMin = goldenSectionMinimize(
            evaluateTotalKt,
            leftBound,
            scanHs[i + 1],
          );
          if (
            refinedMin.hNm > bestBarrierHNm * (1 + 1e-5) &&
            refinedMin.value < -1e-6 &&
            (secondaryMinimumKt === null || refinedMin.value < secondaryMinimumKt)
          ) {
            secondaryMinimumKt = refinedMin.value;
            secondaryMinimumSeparationNm = refinedMin.hNm;
          }
        }
      }
    }
  }

  const barrierFromSecondaryMinimumKt =
    hasEnergyBarrier && secondaryMinimumKt !== null
      ? bestBarrierKt - secondaryMinimumKt
      : bestBarrierKt;

  // Fuchs stability ratio W = integral_0^{u_sink} exp(V_DLVO(h(u)) / k_B T) du,
  // where u = (a1 + a2) / (a1 + a2 + h) and h_sink is the short-range primary-minimum sink.
  const sumRadiiNm = r1Nm + r2Nm;
  const hSinkNm =
    bestBarrierHNm !== null ? Math.min(0.1, 0.25 * bestBarrierHNm) : 0.1;
  const hMidNm = Math.max(
    20,
    15 * debyeLengthNm,
    bestBarrierHNm !== null ? 4 * bestBarrierHNm : 0,
  );

  const uFromH = (hNm: number): number => sumRadiiNm / (sumRadiiNm + hNm);
  const fuchsIntegrand = (u: number): number => {
    if (u <= 0) {
      return 1;
    }
    const hNm = sumRadiiNm * (1 / u - 1);
    const vKt = evaluateTotalKt(hNm);
    return Math.exp(Math.min(700, vKt));
  };

  const uMid = uFromH(hMidNm);
  const uSink = uFromH(hSinkNm);
  let fuchsStabilityRatioW = integrateCompositeGaussLegendre5(
    fuchsIntegrand,
    0,
    uMid,
    16,
  );

  if (bestBarrierHNm !== null && bestBarrierHNm > hSinkNm && bestBarrierHNm < hMidNm) {
    const uBarrier = uFromH(bestBarrierHNm);
    fuchsStabilityRatioW +=
      integrateCompositeGaussLegendre5(fuchsIntegrand, uMid, uBarrier, 16) +
      integrateCompositeGaussLegendre5(fuchsIntegrand, uBarrier, uSink, 16);
  } else {
    fuchsStabilityRatioW += integrateCompositeGaussLegendre5(
      fuchsIntegrand,
      uMid,
      uSink,
      16,
    );
  }

  const effectiveDerjaguinRadiusNm = (r1Nm * r2Nm) / (r1Nm + r2Nm);

  return {
    particleRadius1Nm: r1Nm,
    particleRadius2Nm: r2Nm,
    effectiveDerjaguinRadiusNm,
    zetaPotential1Mv: zeta1Mv,
    zetaPotential2Mv: zeta2Mv,
    hamakerConstantJ,
    debyeLengthNm,
    kappaPerNm,
    kappaTimesEffectiveRadius: (2 * effectiveDerjaguinRadiusNm) / debyeLengthNm,
    vdwModel,
    edlModel,
    valence,
    temperatureK,
    relativePermittivity,
    thermalEnergyJoules,
    hasEnergyBarrier,
    barrierHeightKt: bestBarrierKt,
    barrierHeightJoules: bestBarrierKt * thermalEnergyJoules,
    barrierSeparationNm: bestBarrierHNm,
    secondaryMinimumKt,
    secondaryMinimumSeparationNm,
    barrierFromSecondaryMinimumKt,
    fuchsStabilityRatioW,
    stabilityRegime: classifyDlvoStability(bestBarrierKt),
    points,
  };
}

// ============================================================================
// 4. Schulze-Hardy Critical Coagulation Concentration (CCC)
// ============================================================================

export interface SchulzeHardyCccInput {
  /** Effective Hamaker constant A_H across the medium in Joules (A_H > 0). */
  readonly hamakerConstantJ: number;
  /** Counterion valence magnitude z >= 1 (e.g., 1 for Na+, 2 for Ca2+, 3 for Al3+). */
  readonly counterionValence: number;
  /**
   * Optional co-ion valence magnitude z_co >= 1 for asymmetric salts M_{nu+} X_{nu-}
   * (defaults to counterionValence, corresponding to a symmetric z:z electrolyte).
   */
  readonly coionValence?: number;
  /**
   * Surface / zeta potential in mV. If omitted, evaluates the high-surface-potential
   * Schulze-Hardy asymptotic limit gamma = tanh(z e |zeta| / 4 k_B T) -> 1.0 (CCC ~ z^-6).
   */
  readonly zetaPotentialMv?: number;
  /** Absolute temperature T in K (defaults to 298.15 K). */
  readonly temperatureK?: number;
  /** Solvent relative dielectric permittivity epsilon_r (defaults to 78.54). */
  readonly relativePermittivity?: number;
}

export interface ValenceCccComparisonEntry {
  readonly valence: number;
  readonly gouyChapmanGamma: number;
  readonly cccM: number;
  readonly cccMm: number;
  readonly highPotentialLimitCccMm: number;
  /** Ratio CCC(z) / CCC(1) under finite-zeta Gouy-Chapman gamma(z). */
  readonly ratioToMonovalent: number;
  /** Exact ideal Schulze-Hardy asymptotic ratio 1 / z^6. */
  readonly idealInverseZ6Ratio: number;
}

export interface SchulzeHardyCccResult {
  readonly counterionValence: number;
  readonly coionValence: number;
  readonly gouyChapmanGamma: number;
  /** Critical salt coagulation concentration in mol L^-1 (M). */
  readonly cccM: number;
  /** Critical salt coagulation concentration in mmol L^-1 (mM). */
  readonly cccMm: number;
  /** High-surface-potential (gamma = 1) asymptotic Schulze-Hardy CCC in mol L^-1 (M). */
  readonly highPotentialLimitCccM: number;
  /** High-surface-potential (gamma = 1) asymptotic Schulze-Hardy CCC in mmol L^-1 (mM). */
  readonly highPotentialLimitCccMm: number;
  /** Critical ionic strength I_c in mol L^-1 (M) at the CCC touchpoint. */
  readonly criticalIonicStrengthM: number;
  /** Critical Debye screening length kappa_c^-1 (= critical separation h_c) in nm. */
  readonly criticalDebyeLengthNm: number;
  /** Reference z = 1, 2, 3 symmetric-electrolyte Schulze-Hardy scaling comparison table. */
  readonly valenceComparison: readonly [
    ValenceCccComparisonEntry,
    ValenceCccComparisonEntry,
    ValenceCccComparisonEntry,
  ];
}

function evaluateSymmetricSchulzeHardyAtValence(params: {
  readonly z: number;
  readonly hamakerConstantJ: number;
  readonly absZetaV: number | null;
  readonly temperatureK: number;
  readonly relativePermittivity: number;
}): {
  readonly gamma: number;
  readonly kappaCritPerM: number;
  readonly criticalIonicStrengthM: number;
  readonly symmetricCccM: number;
  readonly highPotentialSymmetricCccM: number;
} {
  const { z, hamakerConstantJ, absZetaV, temperatureK, relativePermittivity } = params;
  const permittivity = VACUUM_PERMITTIVITY_F_PER_M * relativePermittivity;
  const kBT = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;
  const ze = z * ELEMENTARY_CHARGE_C;

  const gamma =
    absZetaV === null ? 1.0 : Math.tanh((ze * absZetaV) / (4 * kBT));

  // From V_DLVO(h_c) = 0 and dV_DLVO/dh(h_c) = 0 using Derjaguin vdW + Gouy-Chapman LSA:
  //   h_c = 1 / kappa_c
  //   kappa_c = (384 * pi * eps * (k_B T)^2 * gamma^2) / (exp(1) * A_H * z^2 * e^2)
  const kappaCritGamma1PerM =
    (384 * Math.PI * permittivity * kBT * kBT) /
    (Math.E * hamakerConstantJ * ze * ze);
  const kappaCritPerM = kappaCritGamma1PerM * gamma * gamma;

  // I_c (mol/L) = (eps * R * T / (2000 * F^2)) * kappa_c^2
  const ionicStrengthFactor =
    (permittivity * GAS_CONSTANT_J_PER_MOL_K * temperatureK) /
    (2000 * FARADAY_CONSTANT_C_PER_MOL * FARADAY_CONSTANT_C_PER_MOL);

  const criticalIonicStrengthM =
    ionicStrengthFactor * kappaCritPerM * kappaCritPerM;
  const highPotentialIonicStrengthM =
    ionicStrengthFactor * kappaCritGamma1PerM * kappaCritGamma1PerM;

  return {
    gamma,
    kappaCritPerM,
    criticalIonicStrengthM,
    symmetricCccM: criticalIonicStrengthM / (z * z),
    highPotentialSymmetricCccM: highPotentialIonicStrengthM / (z * z),
  };
}

/**
 * Computes the analytical DLVO Schulze-Hardy Critical Coagulation Concentration (CCC)
 * from the simultaneous tangency conditions V_DLVO(h_c) = 0 and dV_DLVO/dh(h_c) = 0:
 *   CCC (mol L^-1) = [73728 * pi^2 * (epsilon_0 * epsilon_r)^3 * (k_B T)^5 * gamma^4]
 *                    / [1000 * N_A * exp(2) * e^6 * A_H^2 * z^6]
 * where gamma = tanh(z * e * |zeta| / (4 * k_B * T)) (or gamma = 1 in the high-potential limit).
 */
export function computeSchulzeHardyCcc(
  input: SchulzeHardyCccInput,
): SchulzeHardyCccResult {
  const {
    hamakerConstantJ,
    counterionValence,
    coionValence = counterionValence,
    zetaPotentialMv,
    temperatureK = DEFAULT_TEMPERATURE_K,
    relativePermittivity = DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K,
  } = input;

  if (!Number.isFinite(hamakerConstantJ) || hamakerConstantJ <= 0) {
    throw new Error("hamakerConstantJ must be a finite positive number.");
  }
  if (!Number.isInteger(counterionValence) || counterionValence <= 0) {
    throw new Error("counterionValence must be a positive integer.");
  }
  if (!Number.isInteger(coionValence) || coionValence <= 0) {
    throw new Error("coionValence must be a positive integer.");
  }
  if (zetaPotentialMv !== undefined) {
    if (!Number.isFinite(zetaPotentialMv) || Math.abs(zetaPotentialMv) <= 0) {
      throw new Error(
        "zetaPotentialMv must be a non-zero finite number when provided.",
      );
    }
  }
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new Error("temperatureK must be a finite positive number.");
  }
  if (!Number.isFinite(relativePermittivity) || relativePermittivity <= 0) {
    throw new Error("relativePermittivity must be a finite positive number.");
  }

  const absZetaV =
    zetaPotentialMv !== undefined ? Math.abs(zetaPotentialMv) * 1e-3 : null;

  const primary = evaluateSymmetricSchulzeHardyAtValence({
    z: counterionValence,
    hamakerConstantJ,
    absZetaV,
    temperatureK,
    relativePermittivity,
  });

  // Convert critical ionic strength I_c to stoichiometric salt molarity for M_{nu_counter} X_{nu_co}
  const divisor = gcdPositiveInt(counterionValence, coionValence);
  const nuCounter = coionValence / divisor;
  const nuCo = counterionValence / divisor;
  const saltIonicStrengthMultiplier =
    0.5 *
    (nuCounter * counterionValence * counterionValence +
      nuCo * coionValence * coionValence);

  const cccM = primary.criticalIonicStrengthM / saltIonicStrengthMultiplier;
  const highPotentialIonicStrengthM =
    primary.highPotentialSymmetricCccM * counterionValence * counterionValence;
  const highPotentialLimitCccM =
    highPotentialIonicStrengthM / saltIonicStrengthMultiplier;

  const criticalDebyeLengthNm = (1 / primary.kappaCritPerM) * 1e9;

  const v1 = evaluateSymmetricSchulzeHardyAtValence({
    z: 1,
    hamakerConstantJ,
    absZetaV,
    temperatureK,
    relativePermittivity,
  });
  const v2 = evaluateSymmetricSchulzeHardyAtValence({
    z: 2,
    hamakerConstantJ,
    absZetaV,
    temperatureK,
    relativePermittivity,
  });
  const v3 = evaluateSymmetricSchulzeHardyAtValence({
    z: 3,
    hamakerConstantJ,
    absZetaV,
    temperatureK,
    relativePermittivity,
  });

  const buildEntry = (
    z: number,
    evalRes: ReturnType<typeof evaluateSymmetricSchulzeHardyAtValence>,
  ): ValenceCccComparisonEntry => ({
    valence: z,
    gouyChapmanGamma: evalRes.gamma,
    cccM: evalRes.symmetricCccM,
    cccMm: evalRes.symmetricCccM * 1e3,
    highPotentialLimitCccMm: evalRes.highPotentialSymmetricCccM * 1e3,
    ratioToMonovalent: evalRes.symmetricCccM / v1.symmetricCccM,
    idealInverseZ6Ratio: 1 / Math.pow(z, 6),
  });

  return {
    counterionValence,
    coionValence,
    gouyChapmanGamma: primary.gamma,
    cccM,
    cccMm: cccM * 1e3,
    highPotentialLimitCccM,
    highPotentialLimitCccMm: highPotentialLimitCccM * 1e3,
    criticalIonicStrengthM: primary.criticalIonicStrengthM,
    criticalDebyeLengthNm,
    valenceComparison: [buildEntry(1, v1), buildEntry(2, v2), buildEntry(3, v3)],
  };
}

export interface NumericalDlvoCccInput {
  readonly particleRadiusNm: number;
  readonly particleRadius2Nm?: number;
  readonly zetaPotentialMv: number;
  readonly zetaPotential2Mv?: number;
  readonly hamakerConstantJ: number;
  readonly cationValence: number;
  readonly anionValence?: number;
  readonly vdwModel?: VdwModel;
  readonly edlModel?: EdlModel;
  /** Target residual energy barrier threshold in k_B T (defaults to 0 for true barrierless CCC). */
  readonly targetBarrierKt?: number;
  readonly temperatureK?: number;
  readonly relativePermittivity?: number;
}

export interface NumericalDlvoCccResult {
  readonly cccM: number;
  readonly cccMm: number;
  readonly criticalIonicStrengthM: number;
  readonly criticalDebyeLengthNm: number;
  readonly residualBarrierKt: number;
  readonly iterations: number;
}

/**
 * Numerically solves for the exact salt Critical Coagulation Concentration (CCC)
 * at which the spherical DLVO energy barrier drops to targetBarrierKt (default 0 k_B T)
 * for any combination of Hamaker/Derjaguin vdW and HHF/LSA/Bell-Levine-McCartney EDL models.
 */
export function solveNumericalDlvoCcc(
  input: NumericalDlvoCccInput,
): NumericalDlvoCccResult {
  const {
    particleRadiusNm,
    particleRadius2Nm,
    zetaPotentialMv,
    zetaPotential2Mv,
    hamakerConstantJ,
    cationValence,
    anionValence = cationValence,
    vdwModel = "hamaker_exact",
    edlModel = "hhf_constant_potential",
    targetBarrierKt = 0,
    temperatureK = DEFAULT_TEMPERATURE_K,
    relativePermittivity = DEFAULT_WATER_RELATIVE_PERMITTIVITY_298K,
  } = input;

  if (!Number.isFinite(targetBarrierKt) || targetBarrierKt < 0) {
    throw new Error("targetBarrierKt must be a finite non-negative number.");
  }

  const evalBarrierAtSaltM = (saltM: number): DlvoPotentialProfileResult =>
    computeDlvoPotentialProfile({
      particleRadiusNm,
      particleRadius2Nm,
      zetaPotentialMv,
      zetaPotential2Mv,
      hamakerConstantJ,
      salt: {
        concentrationM: saltM,
        cationValence,
        anionValence,
      },
      vdwModel,
      edlModel,
      separationsNm: [1.0],
      temperatureK,
      relativePermittivity,
    });

  const threshold = Math.max(targetBarrierKt, 1e-6);

  let lowM = 1e-8;
  let lowProfile = evalBarrierAtSaltM(lowM);
  while (lowProfile.barrierHeightKt <= threshold && lowM > 1e-14) {
    lowM *= 0.1;
    lowProfile = evalBarrierAtSaltM(lowM);
  }
  if (lowProfile.barrierHeightKt <= threshold) {
    throw new Error(
      "Colloid dispersion has no DLVO barrier exceeding targetBarrierKt even at ultra-dilute electrolyte.",
    );
  }

  let highM = Math.max(1e-4, lowM * 10);
  let highProfile = evalBarrierAtSaltM(highM);
  while (highProfile.barrierHeightKt > threshold && highM < 1e3) {
    highM *= 4;
    highProfile = evalBarrierAtSaltM(highM);
  }
  if (highProfile.barrierHeightKt > threshold) {
    throw new Error(
      "Unable to bracket upper CCC salt concentration below 1000 M.",
    );
  }

  let logLow = Math.log(lowM);
  let logHigh = Math.log(highM);
  const maxIterations = 56;
  let midProfile = highProfile;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    const logMid = 0.5 * (logLow + logHigh);
    const midM = Math.exp(logMid);
    midProfile = evalBarrierAtSaltM(midM);
    if (midProfile.barrierHeightKt > threshold) {
      logLow = logMid;
    } else {
      logHigh = logMid;
    }
    if (logHigh - logLow <= 1e-11) {
      const convergedM = Math.exp(0.5 * (logLow + logHigh));
      const debyeInfo = computeIonicStrengthAndDebyeLength({
        salt: {
          concentrationM: convergedM,
          cationValence,
          anionValence,
        },
        temperatureK,
        relativePermittivity,
      });
      return {
        cccM: convergedM,
        cccMm: convergedM * 1e3,
        criticalIonicStrengthM: debyeInfo.ionicStrengthM,
        criticalDebyeLengthNm: debyeInfo.debyeLengthNm,
        residualBarrierKt: midProfile.barrierHeightKt,
        iterations: iter + 1,
      };
    }
  }

  const finalM = Math.exp(0.5 * (logLow + logHigh));
  const debyeInfo = computeIonicStrengthAndDebyeLength({
    salt: {
      concentrationM: finalM,
      cationValence,
      anionValence,
    },
    temperatureK,
    relativePermittivity,
  });

  return {
    cccM: finalM,
    cccMm: finalM * 1e3,
    criticalIonicStrengthM: debyeInfo.ionicStrengthM,
    criticalDebyeLengthNm: debyeInfo.debyeLengthNm,
    residualBarrierKt: midProfile.barrierHeightKt,
    iterations: maxIterations,
  };
}
