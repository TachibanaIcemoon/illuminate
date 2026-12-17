/**
 * Deterministic Solid-State Ion Transport Engine:
 *  1. Crystallographic & gravimetric mobile charge-carrier density (n in cm^-3 & mol/L).
 *  2. Nernst-Einstein bidirectional conversions between ionic conductivity sigma (S/cm),
 *     carrier density n (cm^-3), charge diffusivity D_sigma (cm^2/s), and drift mobility mu_q.
 *  3. Tracer / PFG-NMR diffusivity D* (cm^2/s), Haven correlation ratio H_R = D* / D_sigma,
 *     electrochemical ionicity (1 / H_R), and solid-state correlation mechanism classification
 *     against exact Bardeen-Herring crystal vacancy correlation factors.
 *  4. Microscopic 1D/2D/3D lattice-hopping jump frequency Gamma (Hz), residence time tau (s),
 *     and free-energy migration barrier from phonon attempt frequency nu_0.
 *  5. Coupled propagation state solver & Arrhenius ln(sigma * T) vs 1/T activation energy regression.
 */

/** 2019 SI exact Boltzmann constant k_B (J K^-1). */
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;

/** 2019 SI exact elementary charge e (C). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19;

/** Boltzmann constant in eV K^-1 (k_B / e). */
export const BOLTZMANN_CONSTANT_EV_PER_K =
  BOLTZMANN_CONSTANT_J_PER_K / ELEMENTARY_CHARGE_C;

/** 2019 SI exact Avogadro constant N_A (mol^-1). */
export const AVOGADRO_CONSTANT_PER_MOL = 6.02214076e23;

/** 2019 SI exact Faraday constant F = e * N_A (C mol^-1). */
export const FARADAY_CONSTANT_C_PER_MOL =
  ELEMENTARY_CHARGE_C * AVOGADRO_CONSTANT_PER_MOL;

/** 2019 SI exact universal gas constant R = k_B * N_A (J mol^-1 K^-1). */
export const UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K =
  BOLTZMANN_CONSTANT_J_PER_K * AVOGADRO_CONSTANT_PER_MOL;

/** Exact length conversion: 1 Angstrom = 10^-8 cm. */
export const ANGSTROM_TO_CM = 1.0e-8;

/** Exact volume conversion: 1 Angstrom^3 = 10^-24 cm^3. */
export const ANGSTROM3_TO_CM3 = 1.0e-24;

export type DiffusionDimensionality = 1 | 2 | 3;

export type ReferenceVacancyLatticeId =
  | "honeycomb_2d"
  | "square_2d"
  | "triangular_2d"
  | "diamond_3d"
  | "simple_cubic_3d"
  | "bcc_3d"
  | "fcc_3d"
  | "hcp_3d";

export interface ReferenceVacancyLatticeInfo {
  readonly latticeId: ReferenceVacancyLatticeId;
  readonly dimensionality: 2 | 3;
  readonly coordinationNumber: number;
  /** Exact or Compaan-Haven / Watson-integral single-vacancy tracer correlation factor f_v. */
  readonly correlationFactor: number;
}

/**
 * Bardeen-Herring single-vacancy tracer correlation factors f_v (Compaan & Haven,
 * Trans. Faraday Soc. 1956; Mehrer, Diffusion in Solids, Table 7.1).
 * For an isolated single-vacancy mechanism with uncorrelated defect walk (f_I = 1), H_R = f_v.
 */
export const REFERENCE_VACANCY_CORRELATION_FACTORS: Readonly<
  Record<ReferenceVacancyLatticeId, ReferenceVacancyLatticeInfo>
> = {
  honeycomb_2d: {
    latticeId: "honeycomb_2d",
    dimensionality: 2,
    coordinationNumber: 3,
    correlationFactor: 1 / 3,
  },
  square_2d: {
    latticeId: "square_2d",
    dimensionality: 2,
    coordinationNumber: 4,
    correlationFactor: 1 / (Math.PI - 1),
  },
  triangular_2d: {
    latticeId: "triangular_2d",
    dimensionality: 2,
    coordinationNumber: 6,
    correlationFactor: 0.56006,
  },
  diamond_3d: {
    latticeId: "diamond_3d",
    dimensionality: 3,
    coordinationNumber: 4,
    correlationFactor: 0.5,
  },
  simple_cubic_3d: {
    latticeId: "simple_cubic_3d",
    dimensionality: 3,
    coordinationNumber: 6,
    correlationFactor: 0.653109,
  },
  bcc_3d: {
    latticeId: "bcc_3d",
    dimensionality: 3,
    coordinationNumber: 8,
    correlationFactor: 0.727194,
  },
  fcc_3d: {
    latticeId: "fcc_3d",
    dimensionality: 3,
    coordinationNumber: 12,
    correlationFactor: 0.781451,
  },
  hcp_3d: {
    latticeId: "hcp_3d",
    dimensionality: 3,
    coordinationNumber: 12,
    correlationFactor: 0.78121,
  },
};

// ============================================================================
// Internal Validation Helpers
// ============================================================================

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a finite positive number (received ${value}).`);
  }
}

function assertNonZeroFiniteCharge(chargeNumber: number): void {
  if (!Number.isFinite(chargeNumber) || chargeNumber === 0) {
    throw new Error(
      `chargeNumber (z) must be a finite non-zero ion valence (received ${chargeNumber}).`,
    );
  }
}

function assertDimensionality(d: number): asserts d is DiffusionDimensionality {
  if (d !== 1 && d !== 2 && d !== 3) {
    throw new Error(`dimensionality must be 1, 2, or 3 (received ${d}).`);
  }
}

function assertCorrelationFactor(f: number, name = "correlationFactor"): void {
  if (!Number.isFinite(f) || f <= 0 || f > 1) {
    throw new Error(`${name} must lie in (0, 1] (received ${f}).`);
  }
}

// ============================================================================
// 1. Crystallographic & Gravimetric Charge-Carrier Density (n in cm^-3)
// ============================================================================

export type CarrierDensityCrystalInput =
  | {
      /** Bulk or X-ray crystallographic density rho (g cm^-3). */
      readonly densityGPerCm3: number;
      /** Formula-unit molar mass M (g mol^-1). */
      readonly molarMassGPerMol: number;
      /** Stoichiometric mobile ions per formula unit (e.g., 7 for Li7La3Zr2O12). */
      readonly mobileIonsPerFormulaUnit: number;
      /** Thermally active / mobile fraction in (0, 1] (defaults to 1.0). */
      readonly mobileFraction?: number;
    }
  | {
      /** Crystallographic unit-cell volume V_cell (Angstrom^3). */
      readonly unitCellVolumeA3: number;
      /** Total mobile ions contained in one unit cell (Z * nu_ion). */
      readonly mobileIonsPerUnitCell: number;
      /** Thermally active / mobile fraction in (0, 1] (defaults to 1.0). */
      readonly mobileFraction?: number;
    };

export interface CarrierDensityCrystalResult {
  readonly carrierDensityPerCm3: number;
  readonly carrierDensityPerM3: number;
  readonly molarConcentrationMolPerCm3: number;
  readonly molarConcentrationMolPerL: number;
  readonly mobileFraction: number;
  readonly source: "gravimetric_formula" | "unit_cell_volume";
}

export function computeCarrierDensityFromCrystal(
  input: CarrierDensityCrystalInput,
): CarrierDensityCrystalResult {
  const mobileFraction = input.mobileFraction ?? 1.0;
  if (!Number.isFinite(mobileFraction) || mobileFraction <= 0 || mobileFraction > 1) {
    throw new Error(
      `mobileFraction must lie in (0, 1] (received ${mobileFraction}).`,
    );
  }

  let carrierDensityPerCm3: number;
  let source: "gravimetric_formula" | "unit_cell_volume";

  if ("unitCellVolumeA3" in input) {
    assertPositiveFinite(input.unitCellVolumeA3, "unitCellVolumeA3");
    assertPositiveFinite(input.mobileIonsPerUnitCell, "mobileIonsPerUnitCell");
    carrierDensityPerCm3 =
      (mobileFraction * input.mobileIonsPerUnitCell) /
      (input.unitCellVolumeA3 * ANGSTROM3_TO_CM3);
    source = "unit_cell_volume";
  } else {
    assertPositiveFinite(input.densityGPerCm3, "densityGPerCm3");
    assertPositiveFinite(input.molarMassGPerMol, "molarMassGPerMol");
    assertPositiveFinite(
      input.mobileIonsPerFormulaUnit,
      "mobileIonsPerFormulaUnit",
    );
    carrierDensityPerCm3 =
      (mobileFraction *
        input.mobileIonsPerFormulaUnit *
        input.densityGPerCm3 *
        AVOGADRO_CONSTANT_PER_MOL) /
      input.molarMassGPerMol;
    source = "gravimetric_formula";
  }

  const molarConcentrationMolPerCm3 =
    carrierDensityPerCm3 / AVOGADRO_CONSTANT_PER_MOL;

  return {
    carrierDensityPerCm3,
    carrierDensityPerM3: carrierDensityPerCm3 * 1.0e6,
    molarConcentrationMolPerCm3,
    molarConcentrationMolPerL: molarConcentrationMolPerCm3 * 1.0e3,
    mobileFraction,
    source,
  };
}

// ============================================================================
// 2. Nernst-Einstein Core Conversions (sigma <-> D_sigma <-> n <-> mu_q)
// ============================================================================

export interface ComputeNernstEinsteinDiffusivityInput {
  /** Ionic conductivity sigma in S cm^-1. */
  readonly conductivitySPerCm: number;
  /** Mobile ion number density n in cm^-3. */
  readonly carrierDensityPerCm3: number;
  /** Absolute temperature T in Kelvin. */
  readonly temperatureK: number;
  /** Signed or unsigned ion charge number z (e.g., +1 for Li+, -2 for O2-). */
  readonly chargeNumber: number;
}

export interface NernstEinsteinDiffusivityResult {
  /** Charge / conductivity diffusivity D_sigma = sigma * k_B * T / (n * (z*e)^2) in cm^2 s^-1. */
  readonly conductivityDiffusivityCm2PerS: number;
  /** Charge diffusivity D_sigma in SI m^2 s^-1. */
  readonly conductivityDiffusivityM2PerS: number;
  /** Electrical drift mobility mu_q = sigma / (n * |z| * e) = |z| * e * D_sigma / (k_B * T) in cm^2 V^-1 s^-1. */
  readonly electricalMobilityCm2PerVs: number;
  /** Electrical drift mobility mu_q in SI m^2 V^-1 s^-1. */
  readonly electricalMobilityM2PerVs: number;
  /** Molar mechanical mobility D_sigma / (R * T) in cm^2 mol J^-1 s^-1. */
  readonly molarMechanicalMobilityCm2MolPerJs: number;
  /** Molar ionic conductivity Lambda_m = sigma / c in S cm^2 mol^-1. */
  readonly molarConductivitySCm2PerMol: number;
  /** Ion thermal voltage k_B * T / (|z| * e) in Volts. */
  readonly thermalVoltagePerChargeV: number;
  readonly chargeMagnitude: number;
}

/**
 * Evaluates Nernst-Einstein charge diffusivity D_sigma (cm^2/s) and electrical drift
 * mobility mu_q (cm^2/(V*s)) from ionic conductivity sigma (S/cm) and carrier density n (cm^-3).
 *
 * Dimensional identity:
 *   [S cm^-1] * [J] / ([cm^-3] * [C^2]) = [C V^-1 s^-1 cm^-1] * [C V] / ([cm^-3] * [C^2]) = cm^2 s^-1.
 */
export function computeNernstEinsteinDiffusivity(
  input: ComputeNernstEinsteinDiffusivityInput,
): NernstEinsteinDiffusivityResult {
  const {
    conductivitySPerCm,
    carrierDensityPerCm3,
    temperatureK,
    chargeNumber,
  } = input;

  assertPositiveFinite(conductivitySPerCm, "conductivitySPerCm");
  assertPositiveFinite(carrierDensityPerCm3, "carrierDensityPerCm3");
  assertPositiveFinite(temperatureK, "temperatureK");
  assertNonZeroFiniteCharge(chargeNumber);

  const chargeMagnitude = Math.abs(chargeNumber);
  const ionChargeC = chargeMagnitude * ELEMENTARY_CHARGE_C;
  const kBTJoules = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;

  const conductivityDiffusivityCm2PerS =
    (conductivitySPerCm * kBTJoules) /
    (carrierDensityPerCm3 * ionChargeC * ionChargeC);
  const electricalMobilityCm2PerVs =
    conductivitySPerCm / (carrierDensityPerCm3 * ionChargeC);
  const thermalVoltagePerChargeV = kBTJoules / ionChargeC;
  const molarConductivitySCm2PerMol =
    (conductivitySPerCm * AVOGADRO_CONSTANT_PER_MOL) / carrierDensityPerCm3;
  const molarMechanicalMobilityCm2MolPerJs =
    conductivityDiffusivityCm2PerS /
    (UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K * temperatureK);

  return {
    conductivityDiffusivityCm2PerS,
    conductivityDiffusivityM2PerS: conductivityDiffusivityCm2PerS * 1.0e-4,
    electricalMobilityCm2PerVs,
    electricalMobilityM2PerVs: electricalMobilityCm2PerVs * 1.0e-4,
    molarMechanicalMobilityCm2MolPerJs,
    molarConductivitySCm2PerMol,
    thermalVoltagePerChargeV,
    chargeMagnitude,
  };
}

export interface ComputeIonicConductivityInput {
  /** Mobile ion number density n in cm^-3. */
  readonly carrierDensityPerCm3: number;
  /** Absolute temperature T in Kelvin. */
  readonly temperatureK: number;
  /** Signed or unsigned ion charge number z (e.g., +1, +2, -2). */
  readonly chargeNumber: number;
  /** Direct Nernst-Einstein charge diffusivity D_sigma in cm^2 s^-1. */
  readonly conductivityDiffusivityCm2PerS?: number;
  /** Tracer / PFG-NMR self-diffusivity D* in cm^2 s^-1 (converted via D_sigma = D* / H_R). */
  readonly tracerDiffusivityCm2PerS?: number;
  /** Haven correlation ratio H_R = D* / D_sigma (defaults to 1.0 when only D* is supplied). */
  readonly havenRatio?: number;
}

export interface IonicConductivityResult {
  readonly conductivitySPerCm: number;
  readonly conductivityMsPerCm: number;
  readonly conductivitySPerM: number;
  readonly conductivityDiffusivityCm2PerS: number;
  readonly electricalMobilityCm2PerVs: number;
  readonly usedHavenRatio: number | null;
  readonly assumedIdealHavenRatio: boolean;
}

/**
 * Computes ionic conductivity sigma = n * (z*e)^2 * D_sigma / (k_B * T) in S/cm, mS/cm, and S/m
 * from either D_sigma directly or tracer diffusivity D* and Haven ratio H_R = D* / D_sigma.
 */
export function computeIonicConductivityFromDiffusivity(
  input: ComputeIonicConductivityInput,
): IonicConductivityResult {
  const {
    carrierDensityPerCm3,
    temperatureK,
    chargeNumber,
    conductivityDiffusivityCm2PerS: rawDSigma,
    tracerDiffusivityCm2PerS,
    havenRatio,
  } = input;

  assertPositiveFinite(carrierDensityPerCm3, "carrierDensityPerCm3");
  assertPositiveFinite(temperatureK, "temperatureK");
  assertNonZeroFiniteCharge(chargeNumber);

  let dSigmaCm2PerS: number;
  let usedHavenRatio: number | null = null;
  let assumedIdealHavenRatio = false;

  if (rawDSigma !== undefined) {
    assertPositiveFinite(rawDSigma, "conductivityDiffusivityCm2PerS");
    if (tracerDiffusivityCm2PerS !== undefined && havenRatio !== undefined) {
      assertPositiveFinite(tracerDiffusivityCm2PerS, "tracerDiffusivityCm2PerS");
      assertPositiveFinite(havenRatio, "havenRatio");
      const impliedDSigma = tracerDiffusivityCm2PerS / havenRatio;
      if (Math.abs(impliedDSigma - rawDSigma) / rawDSigma > 1.0e-3) {
        throw new Error(
          "Inconsistent conductivityDiffusivityCm2PerS, tracerDiffusivityCm2PerS, and havenRatio inputs.",
        );
      }
      usedHavenRatio = havenRatio;
    }
    dSigmaCm2PerS = rawDSigma;
  } else if (tracerDiffusivityCm2PerS !== undefined) {
    assertPositiveFinite(tracerDiffusivityCm2PerS, "tracerDiffusivityCm2PerS");
    if (havenRatio !== undefined) {
      assertPositiveFinite(havenRatio, "havenRatio");
      usedHavenRatio = havenRatio;
    } else {
      usedHavenRatio = 1.0;
      assumedIdealHavenRatio = true;
    }
    dSigmaCm2PerS = tracerDiffusivityCm2PerS / usedHavenRatio;
  } else {
    throw new Error(
      "Either conductivityDiffusivityCm2PerS or tracerDiffusivityCm2PerS must be provided.",
    );
  }

  const chargeMagnitude = Math.abs(chargeNumber);
  const ionChargeC = chargeMagnitude * ELEMENTARY_CHARGE_C;
  const kBTJoules = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;

  const conductivitySPerCm =
    (carrierDensityPerCm3 * ionChargeC * ionChargeC * dSigmaCm2PerS) / kBTJoules;
  const electricalMobilityCm2PerVs = (ionChargeC * dSigmaCm2PerS) / kBTJoules;

  return {
    conductivitySPerCm,
    conductivityMsPerCm: conductivitySPerCm * 1.0e3,
    conductivitySPerM: conductivitySPerCm * 100.0,
    conductivityDiffusivityCm2PerS: dSigmaCm2PerS,
    electricalMobilityCm2PerVs,
    usedHavenRatio,
    assumedIdealHavenRatio,
  };
}

export interface ComputeCarrierDensityFromTransportInput {
  readonly conductivitySPerCm: number;
  readonly conductivityDiffusivityCm2PerS: number;
  readonly temperatureK: number;
  readonly chargeNumber: number;
  /** Optional stoichiometric/crystallographic ion density n_total (cm^-3) to evaluate active carrier fraction. */
  readonly crystallographicCarrierDensityPerCm3?: number;
}

export interface CarrierDensityFromTransportResult {
  readonly carrierDensityPerCm3: number;
  readonly carrierDensityPerM3: number;
  readonly molarConcentrationMolPerCm3: number;
  readonly molarConcentrationMolPerL: number;
  readonly electricalMobilityCm2PerVs: number;
  readonly effectiveMobileFraction: number | null;
}

/**
 * Solves effective mobile charge-carrier density n = sigma * k_B * T / (D_sigma * (z*e)^2)
 * from measured conductivity sigma (S/cm) and charge diffusivity D_sigma (cm^2/s).
 */
export function computeCarrierDensityFromNernstEinstein(
  input: ComputeCarrierDensityFromTransportInput,
): CarrierDensityFromTransportResult {
  const {
    conductivitySPerCm,
    conductivityDiffusivityCm2PerS,
    temperatureK,
    chargeNumber,
    crystallographicCarrierDensityPerCm3,
  } = input;

  assertPositiveFinite(conductivitySPerCm, "conductivitySPerCm");
  assertPositiveFinite(
    conductivityDiffusivityCm2PerS,
    "conductivityDiffusivityCm2PerS",
  );
  assertPositiveFinite(temperatureK, "temperatureK");
  assertNonZeroFiniteCharge(chargeNumber);

  if (crystallographicCarrierDensityPerCm3 !== undefined) {
    assertPositiveFinite(
      crystallographicCarrierDensityPerCm3,
      "crystallographicCarrierDensityPerCm3",
    );
  }

  const chargeMagnitude = Math.abs(chargeNumber);
  const ionChargeC = chargeMagnitude * ELEMENTARY_CHARGE_C;
  const kBTJoules = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;

  const carrierDensityPerCm3 =
    (conductivitySPerCm * kBTJoules) /
    (conductivityDiffusivityCm2PerS * ionChargeC * ionChargeC);
  const electricalMobilityCm2PerVs =
    (ionChargeC * conductivityDiffusivityCm2PerS) / kBTJoules;
  const molarConcentrationMolPerCm3 =
    carrierDensityPerCm3 / AVOGADRO_CONSTANT_PER_MOL;

  return {
    carrierDensityPerCm3,
    carrierDensityPerM3: carrierDensityPerCm3 * 1.0e6,
    molarConcentrationMolPerCm3,
    molarConcentrationMolPerL: molarConcentrationMolPerCm3 * 1.0e3,
    electricalMobilityCm2PerVs,
    effectiveMobileFraction:
      crystallographicCarrierDensityPerCm3 !== undefined
        ? carrierDensityPerCm3 / crystallographicCarrierDensityPerCm3
        : null,
  };
}

// ============================================================================
// 3. Haven Correlation Ratio (H_R = D* / D_sigma) & Transport Regime Classifier
// ============================================================================

export type HavenTransportRegime =
  | "concerted_or_interstitialcy_cooperative"
  | "single_vacancy_correlated_hopping"
  | "uncorrelated_random_walk"
  | "ion_pair_or_neutral_cluster_assisted";

export interface AnalyzeHavenRatioInput {
  /** Tracer or PFG-NMR self-diffusion coefficient D* (cm^2 s^-1). */
  readonly tracerDiffusivityCm2PerS: number;
  /** Nernst-Einstein conductivity diffusion coefficient D_sigma (cm^2 s^-1). */
  readonly conductivityDiffusivityCm2PerS: number;
}

export interface HavenRatioAnalysisResult {
  /** Haven correlation ratio H_R = D* / D_sigma. */
  readonly havenRatio: number;
  /** Inverse Haven ratio / electrochemical ionicity I = D_sigma / D* = 1 / H_R. */
  readonly inverseHavenRatioIonicity: number;
  readonly tracerDiffusivityCm2PerS: number;
  readonly conductivityDiffusivityCm2PerS: number;
  readonly transportRegime: HavenTransportRegime;
  readonly closest3dVacancyLattice: ReferenceVacancyLatticeId;
  readonly closest3dVacancyFactor: number;
  readonly absDeviationFromClosest3dVacancy: number;
}

const THREE_D_VACANCY_LATTICES: ReadonlyArray<ReferenceVacancyLatticeId> = [
  "diamond_3d",
  "simple_cubic_3d",
  "bcc_3d",
  "fcc_3d",
  "hcp_3d",
];

export function classifyHavenTransportRegime(
  havenRatio: number,
): HavenTransportRegime {
  assertPositiveFinite(havenRatio, "havenRatio");
  if (havenRatio < 0.5 - 1.0e-9) {
    return "concerted_or_interstitialcy_cooperative";
  }
  if (havenRatio < 0.9) {
    return "single_vacancy_correlated_hopping";
  }
  if (havenRatio <= 1.1) {
    return "uncorrelated_random_walk";
  }
  return "ion_pair_or_neutral_cluster_assisted";
}

/**
 * Computes the Haven correlation ratio H_R = D* / D_sigma, inverse Haven ratio (ionicity
 * D_sigma / D*), physical correlation regime, and nearest 3D crystal vacancy factor f_v.
 */
export function analyzeHavenRatio(
  input: AnalyzeHavenRatioInput,
): HavenRatioAnalysisResult {
  const { tracerDiffusivityCm2PerS, conductivityDiffusivityCm2PerS } = input;
  assertPositiveFinite(tracerDiffusivityCm2PerS, "tracerDiffusivityCm2PerS");
  assertPositiveFinite(
    conductivityDiffusivityCm2PerS,
    "conductivityDiffusivityCm2PerS",
  );

  const havenRatio = tracerDiffusivityCm2PerS / conductivityDiffusivityCm2PerS;
  const inverseHavenRatioIonicity = 1.0 / havenRatio;
  const transportRegime = classifyHavenTransportRegime(havenRatio);

  let closestLattice: ReferenceVacancyLatticeId = "diamond_3d";
  let bestDiff = Infinity;
  for (const latticeId of THREE_D_VACANCY_LATTICES) {
    const factor = REFERENCE_VACANCY_CORRELATION_FACTORS[latticeId].correlationFactor;
    const diff = Math.abs(havenRatio - factor);
    if (diff < bestDiff) {
      bestDiff = diff;
      closestLattice = latticeId;
    }
  }

  return {
    havenRatio,
    inverseHavenRatioIonicity,
    tracerDiffusivityCm2PerS,
    conductivityDiffusivityCm2PerS,
    transportRegime,
    closest3dVacancyLattice: closestLattice,
    closest3dVacancyFactor:
      REFERENCE_VACANCY_CORRELATION_FACTORS[closestLattice].correlationFactor,
    absDeviationFromClosest3dVacancy: bestDiff,
  };
}

// ============================================================================
// 4. Microscopic Lattice-Hopping Jump Frequency (Gamma <-> D*)
// ============================================================================

export interface ComputeJumpFrequencyInput {
  /** Tracer or self-diffusivity D* in cm^2 s^-1 (equals D_rw when correlationFactor = 1). */
  readonly diffusivityCm2PerS: number;
  /** Elementary site-to-site jump distance a in Angstroms (1 A = 10^-8 cm). */
  readonly jumpDistanceAngstrom: number;
  /** Conduction pathway dimensionality d in {1, 2, 3} (defaults to 3 for isotropic 3D crystals). */
  readonly dimensionality?: DiffusionDimensionality;
  /** Geometric tracer correlation factor f in (0, 1] such that D* = f * Gamma * a^2 / (2*d) (defaults to 1.0). */
  readonly correlationFactor?: number;
  /** Optional nearest-neighbor accessible site count Z_nn to evaluate per-channel jump rate Gamma / Z_nn. */
  readonly coordinationNumber?: number;
  /** Optional lattice vibrational attempt frequency nu_0 (Hz, typically 10^12..10^13 Hz). */
  readonly attemptFrequencyHz?: number;
  /** Optional temperature T (K) to evaluate effective migration free energy Delta G_mig = -k_B T ln(Gamma / nu_0). */
  readonly temperatureK?: number;
}

export interface JumpFrequencyResult {
  /** Total successful ion hop frequency Gamma = 2 * d * D* / (f * a^2) in s^-1 (Hz). */
  readonly jumpFrequencyHz: number;
  /** Mean site residence / dwell time tau = 1 / Gamma in seconds. */
  readonly meanResidenceTimeSec: number;
  /** Uncorrelated random-walk diffusivity D_rw = D* / f = Gamma * a^2 / (2*d) in cm^2 s^-1. */
  readonly uncorrelatedDiffusivityCm2PerS: number;
  /** Jump distance a in cm. */
  readonly jumpDistanceCm: number;
  readonly dimensionality: DiffusionDimensionality;
  readonly correlationFactor: number;
  /** Per-neighbor transition rate gamma = Gamma / Z_nn (Hz) if coordinationNumber was supplied. */
  readonly perNeighborJumpFrequencyHz: number | null;
  /** Successful hop ratio Gamma / nu_0 if attemptFrequencyHz was supplied. */
  readonly hopSuccessRatio: number | null;
  /** Effective free-energy barrier of migration Delta G_mig (eV) if attemptFrequencyHz and temperatureK were supplied. */
  readonly effectiveMigrationFreeEnergyEv: number | null;
  /** Effective free-energy barrier of migration Delta G_mig (kJ mol^-1) if attemptFrequencyHz and temperatureK were supplied. */
  readonly effectiveMigrationFreeEnergyKjPerMol: number | null;
}

/**
 * Converts macroscopic diffusivity D* (cm^2/s) and elementary hop distance a (Angstrom)
 * into microscopic ion jump frequency Gamma = 2 * d * D* / (f * a^2) (Hz) and dwell time tau (s).
 */
export function computeJumpFrequencyFromDiffusivity(
  input: ComputeJumpFrequencyInput,
): JumpFrequencyResult {
  const {
    diffusivityCm2PerS,
    jumpDistanceAngstrom,
    dimensionality = 3,
    correlationFactor = 1.0,
    coordinationNumber,
    attemptFrequencyHz,
    temperatureK,
  } = input;

  assertPositiveFinite(diffusivityCm2PerS, "diffusivityCm2PerS");
  assertPositiveFinite(jumpDistanceAngstrom, "jumpDistanceAngstrom");
  assertDimensionality(dimensionality);
  assertCorrelationFactor(correlationFactor);

  if (coordinationNumber !== undefined) {
    assertPositiveFinite(coordinationNumber, "coordinationNumber");
  }
  if (attemptFrequencyHz !== undefined) {
    assertPositiveFinite(attemptFrequencyHz, "attemptFrequencyHz");
  }
  if (temperatureK !== undefined) {
    assertPositiveFinite(temperatureK, "temperatureK");
  }

  const jumpDistanceCm = jumpDistanceAngstrom * ANGSTROM_TO_CM;
  const uncorrelatedDiffusivityCm2PerS = diffusivityCm2PerS / correlationFactor;
  const jumpFrequencyHz =
    (2 * dimensionality * uncorrelatedDiffusivityCm2PerS) /
    (jumpDistanceCm * jumpDistanceCm);
  const meanResidenceTimeSec = 1.0 / jumpFrequencyHz;

  const perNeighborJumpFrequencyHz =
    coordinationNumber !== undefined ? jumpFrequencyHz / coordinationNumber : null;

  const hopSuccessRatio =
    attemptFrequencyHz !== undefined ? jumpFrequencyHz / attemptFrequencyHz : null;

  let effectiveMigrationFreeEnergyEv: number | null = null;
  let effectiveMigrationFreeEnergyKjPerMol: number | null = null;
  if (hopSuccessRatio !== null && temperatureK !== undefined && hopSuccessRatio <= 1.0) {
    effectiveMigrationFreeEnergyEv =
      -BOLTZMANN_CONSTANT_EV_PER_K * temperatureK * Math.log(hopSuccessRatio);
    effectiveMigrationFreeEnergyKjPerMol =
      (-UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K *
        temperatureK *
        Math.log(hopSuccessRatio)) *
      1.0e-3;
  }

  return {
    jumpFrequencyHz,
    meanResidenceTimeSec,
    uncorrelatedDiffusivityCm2PerS,
    jumpDistanceCm,
    dimensionality,
    correlationFactor,
    perNeighborJumpFrequencyHz,
    hopSuccessRatio,
    effectiveMigrationFreeEnergyEv,
    effectiveMigrationFreeEnergyKjPerMol,
  };
}

export interface ComputeDiffusivityFromJumpFrequencyInput {
  /** Total successful jump frequency Gamma in s^-1 (Hz). */
  readonly jumpFrequencyHz: number;
  /** Elementary jump distance a in Angstroms. */
  readonly jumpDistanceAngstrom: number;
  /** Conduction dimensionality d in {1, 2, 3} (defaults to 3). */
  readonly dimensionality?: DiffusionDimensionality;
  /** Geometric tracer correlation factor f in (0, 1] (defaults to 1.0). */
  readonly correlationFactor?: number;
}

export interface DiffusivityFromJumpFrequencyResult {
  readonly tracerDiffusivityCm2PerS: number;
  readonly tracerDiffusivityM2PerS: number;
  readonly uncorrelatedDiffusivityCm2PerS: number;
  readonly meanResidenceTimeSec: number;
  readonly jumpDistanceCm: number;
  readonly dimensionality: DiffusionDimensionality;
  readonly correlationFactor: number;
}

/**
 * Evaluates Einstein-Smoluchowski lattice diffusivity D* = f * Gamma * a^2 / (2*d) (cm^2/s)
 * from microscopic jump frequency Gamma (Hz) and jump distance a (Angstrom).
 */
export function computeDiffusivityFromJumpFrequency(
  input: ComputeDiffusivityFromJumpFrequencyInput,
): DiffusivityFromJumpFrequencyResult {
  const {
    jumpFrequencyHz,
    jumpDistanceAngstrom,
    dimensionality = 3,
    correlationFactor = 1.0,
  } = input;

  assertPositiveFinite(jumpFrequencyHz, "jumpFrequencyHz");
  assertPositiveFinite(jumpDistanceAngstrom, "jumpDistanceAngstrom");
  assertDimensionality(dimensionality);
  assertCorrelationFactor(correlationFactor);

  const jumpDistanceCm = jumpDistanceAngstrom * ANGSTROM_TO_CM;
  const uncorrelatedDiffusivityCm2PerS =
    (jumpFrequencyHz * jumpDistanceCm * jumpDistanceCm) / (2 * dimensionality);
  const tracerDiffusivityCm2PerS =
    correlationFactor * uncorrelatedDiffusivityCm2PerS;

  return {
    tracerDiffusivityCm2PerS,
    tracerDiffusivityM2PerS: tracerDiffusivityCm2PerS * 1.0e-4,
    uncorrelatedDiffusivityCm2PerS,
    meanResidenceTimeSec: 1.0 / jumpFrequencyHz,
    jumpDistanceCm,
    dimensionality,
    correlationFactor,
  };
}

// ============================================================================
// 5. Coupled Solid-State Ion Transport State Solver
// ============================================================================

export interface SolveNernstEinsteinHavenInput {
  /** Absolute temperature T in Kelvin. */
  readonly temperatureK: number;
  /** Signed or unsigned ion valence z (e.g., +1 for Li+/Na+/Ag+, -2 for O2-). */
  readonly chargeNumber: number;
  /** Ionic conductivity sigma (S cm^-1). */
  readonly conductivitySPerCm?: number;
  /** Mobile charge-carrier density n (cm^-3). */
  readonly carrierDensityPerCm3?: number;
  /** Electrical drift mobility mu_q (cm^2 V^-1 s^-1). */
  readonly electricalMobilityCm2PerVs?: number;
  /** Nernst-Einstein charge diffusivity D_sigma (cm^2 s^-1). */
  readonly conductivityDiffusivityCm2PerS?: number;
  /** Tracer or PFG-NMR self-diffusivity D* (cm^2 s^-1). */
  readonly tracerDiffusivityCm2PerS?: number;
  /** Haven correlation ratio H_R = D* / D_sigma. */
  readonly havenRatio?: number;
  /** Microscopic successful jump frequency Gamma (Hz). */
  readonly jumpFrequencyHz?: number;
  /** Elementary site-to-site jump distance a (Angstroms). */
  readonly jumpDistanceAngstrom?: number;
  /** Conduction dimensionality d in {1, 2, 3} (defaults to 3). */
  readonly dimensionality?: DiffusionDimensionality;
  /** Tracer correlation factor f in (0, 1] linking D* = f * Gamma * a^2 / (2*d) (defaults to 1.0). */
  readonly correlationFactor?: number;
  /** Relative consistency tolerance for over-constrained inputs (defaults to 1e-3). */
  readonly consistencyTolerance?: number;
}

export interface SolvedNernstEinsteinHavenState {
  readonly temperatureK: number;
  readonly chargeNumber: number;
  readonly chargeMagnitude: number;
  readonly thermalVoltagePerChargeV: number;
  readonly conductivitySPerCm: number;
  readonly conductivityMsPerCm: number;
  readonly conductivitySPerM: number;
  readonly carrierDensityPerCm3: number;
  readonly molarConcentrationMolPerL: number;
  readonly molarConductivitySCm2PerMol: number;
  readonly electricalMobilityCm2PerVs: number;
  readonly electricalMobilityM2PerVs: number;
  readonly conductivityDiffusivityCm2PerS: number;
  readonly conductivityDiffusivityM2PerS: number;
  readonly tracerDiffusivityCm2PerS: number | null;
  readonly tracerDiffusivityM2PerS: number | null;
  readonly havenRatio: number | null;
  readonly inverseHavenRatioIonicity: number | null;
  readonly transportRegime: HavenTransportRegime | null;
  readonly jumpFrequencyHz: number | null;
  /** Effective uncorrelated Nernst-Einstein charge jump rate 2 * d * D_sigma / a^2 (Hz) when jumpDistanceAngstrom is given. */
  readonly chargeJumpFrequencyHz: number | null;
  readonly meanResidenceTimeSec: number | null;
  readonly dimensionality: DiffusionDimensionality;
  readonly correlationFactor: number;
}

function assertRelativeConsistency(
  providedValue: number | undefined,
  solvedValue: number | undefined,
  fieldName: string,
  tolerance: number,
): void {
  if (providedValue === undefined || solvedValue === undefined) {
    return;
  }
  const relErr = Math.abs(providedValue - solvedValue) / Math.abs(solvedValue);
  if (relErr > tolerance) {
    throw new Error(
      `Over-constrained transport input "${fieldName}" (${providedValue}) conflicts with coupled Nernst-Einstein/Haven value (${solvedValue}, relative discrepancy ${(relErr * 100).toFixed(4)}%).`,
    );
  }
}

/**
 * Propagates any sufficient subset of solid-state transport observables across:
 *  - Einstein mobility: mu_q = |z| * e * D_sigma / (k_B * T)
 *  - Nernst-Einstein conductivity: sigma = n * (z*e)^2 * D_sigma / (k_B * T)
 *  - Haven correlation: H_R = D* / D_sigma
 *  - Lattice random-walk hopping: D* = f * Gamma * a^2 / (2*d)
 */
export function solveNernstEinsteinHavenTransport(
  input: SolveNernstEinsteinHavenInput,
): SolvedNernstEinsteinHavenState {
  const {
    temperatureK,
    chargeNumber,
    dimensionality = 3,
    correlationFactor = 1.0,
    consistencyTolerance = 1.0e-3,
  } = input;

  assertPositiveFinite(temperatureK, "temperatureK");
  assertNonZeroFiniteCharge(chargeNumber);
  assertDimensionality(dimensionality);
  assertCorrelationFactor(correlationFactor);
  assertPositiveFinite(consistencyTolerance, "consistencyTolerance");

  if (input.conductivitySPerCm !== undefined) {
    assertPositiveFinite(input.conductivitySPerCm, "conductivitySPerCm");
  }
  if (input.carrierDensityPerCm3 !== undefined) {
    assertPositiveFinite(input.carrierDensityPerCm3, "carrierDensityPerCm3");
  }
  if (input.electricalMobilityCm2PerVs !== undefined) {
    assertPositiveFinite(
      input.electricalMobilityCm2PerVs,
      "electricalMobilityCm2PerVs",
    );
  }
  if (input.conductivityDiffusivityCm2PerS !== undefined) {
    assertPositiveFinite(
      input.conductivityDiffusivityCm2PerS,
      "conductivityDiffusivityCm2PerS",
    );
  }
  if (input.tracerDiffusivityCm2PerS !== undefined) {
    assertPositiveFinite(
      input.tracerDiffusivityCm2PerS,
      "tracerDiffusivityCm2PerS",
    );
  }
  if (input.havenRatio !== undefined) {
    assertPositiveFinite(input.havenRatio, "havenRatio");
  }
  if (input.jumpFrequencyHz !== undefined) {
    assertPositiveFinite(input.jumpFrequencyHz, "jumpFrequencyHz");
  }
  if (input.jumpDistanceAngstrom !== undefined) {
    assertPositiveFinite(input.jumpDistanceAngstrom, "jumpDistanceAngstrom");
  }

  const chargeMagnitude = Math.abs(chargeNumber);
  const ionChargeC = chargeMagnitude * ELEMENTARY_CHARGE_C;
  const kBTJoules = BOLTZMANN_CONSTANT_J_PER_K * temperatureK;
  const thermalVoltagePerChargeV = kBTJoules / ionChargeC;
  const jumpDistanceCm =
    input.jumpDistanceAngstrom !== undefined
      ? input.jumpDistanceAngstrom * ANGSTROM_TO_CM
      : undefined;

  let sigma = input.conductivitySPerCm;
  let n = input.carrierDensityPerCm3;
  let mu = input.electricalMobilityCm2PerVs;
  let dSigma = input.conductivityDiffusivityCm2PerS;
  let dStar = input.tracerDiffusivityCm2PerS;
  let hR = input.havenRatio;
  let gamma = input.jumpFrequencyHz;

  // Deterministic fixed-point propagation across the 4 coupled algebraic identities
  for (let pass = 0; pass < 5; pass += 1) {
    // 1. Mobility <-> D_sigma
    if (dSigma === undefined && mu !== undefined) {
      dSigma = mu * thermalVoltagePerChargeV;
    }
    if (mu === undefined && dSigma !== undefined) {
      mu = dSigma / thermalVoltagePerChargeV;
    }

    // 2. Microscopic jump frequency Gamma <-> Tracer diffusivity D*
    if (jumpDistanceCm !== undefined) {
      const a2 = jumpDistanceCm * jumpDistanceCm;
      if (dStar === undefined && gamma !== undefined) {
        dStar = (correlationFactor * gamma * a2) / (2 * dimensionality);
      }
      if (gamma === undefined && dStar !== undefined) {
        gamma = (2 * dimensionality * dStar) / (correlationFactor * a2);
      }
    }

    // 3. Haven relation: H_R = D* / D_sigma
    if (hR === undefined && dStar !== undefined && dSigma !== undefined) {
      hR = dStar / dSigma;
    }
    if (dStar === undefined && hR !== undefined && dSigma !== undefined) {
      dStar = hR * dSigma;
    }
    if (dSigma === undefined && dStar !== undefined && hR !== undefined) {
      dSigma = dStar / hR;
    }

    // 4. Nernst-Einstein triad: sigma = n * (|z|*e)^2 * D_sigma / (k_B * T)
    if (dSigma === undefined && sigma !== undefined && n !== undefined) {
      dSigma = (sigma * kBTJoules) / (n * ionChargeC * ionChargeC);
    }
    if (sigma === undefined && n !== undefined && dSigma !== undefined) {
      sigma = (n * ionChargeC * ionChargeC * dSigma) / kBTJoules;
    }
    if (n === undefined && sigma !== undefined && dSigma !== undefined) {
      n = (sigma * kBTJoules) / (dSigma * ionChargeC * ionChargeC);
    }
  }

  if (
    sigma === undefined ||
    n === undefined ||
    dSigma === undefined ||
    mu === undefined
  ) {
    throw new Error(
      "Under-determined transport specification: provide enough coupled observables to resolve (sigma, n, D_sigma), e.g., (sigma & n), (n & D_sigma), (sigma & D* & H_R), or (n & Gamma & a & H_R).",
    );
  }

  // Audit any over-constrained inputs against solved equilibrium values
  assertRelativeConsistency(
    input.conductivitySPerCm,
    sigma,
    "conductivitySPerCm",
    consistencyTolerance,
  );
  assertRelativeConsistency(
    input.carrierDensityPerCm3,
    n,
    "carrierDensityPerCm3",
    consistencyTolerance,
  );
  assertRelativeConsistency(
    input.electricalMobilityCm2PerVs,
    mu,
    "electricalMobilityCm2PerVs",
    consistencyTolerance,
  );
  assertRelativeConsistency(
    input.conductivityDiffusivityCm2PerS,
    dSigma,
    "conductivityDiffusivityCm2PerS",
    consistencyTolerance,
  );
  assertRelativeConsistency(
    input.tracerDiffusivityCm2PerS,
    dStar,
    "tracerDiffusivityCm2PerS",
    consistencyTolerance,
  );
  assertRelativeConsistency(
    input.havenRatio,
    hR,
    "havenRatio",
    consistencyTolerance,
  );
  assertRelativeConsistency(
    input.jumpFrequencyHz,
    gamma,
    "jumpFrequencyHz",
    consistencyTolerance,
  );

  // Also ensure sigma, n, D_sigma satisfy Nernst-Einstein simultaneously when all 3 were directly supplied
  const neCheckSigma = (n * ionChargeC * ionChargeC * dSigma) / kBTJoules;
  assertRelativeConsistency(
    sigma,
    neCheckSigma,
    "Nernst-Einstein(sigma, n, D_sigma)",
    consistencyTolerance,
  );

  if (dStar !== undefined && hR !== undefined) {
    assertRelativeConsistency(
      hR,
      dStar / dSigma,
      "Haven(D*, D_sigma, H_R)",
      consistencyTolerance,
    );
  }

  if (jumpDistanceCm !== undefined && gamma !== undefined && dStar !== undefined) {
    const impliedGamma =
      (2 * dimensionality * dStar) /
      (correlationFactor * jumpDistanceCm * jumpDistanceCm);
    assertRelativeConsistency(
      gamma,
      impliedGamma,
      "JumpFrequency(Gamma, D*, a)",
      consistencyTolerance,
    );
  }

  const chargeJumpFrequencyHz =
    jumpDistanceCm !== undefined
      ? (2 * dimensionality * dSigma) / (jumpDistanceCm * jumpDistanceCm)
      : null;

  const molarConcentrationMolPerL = (n / AVOGADRO_CONSTANT_PER_MOL) * 1.0e3;
  const molarConductivitySCm2PerMol = (sigma * AVOGADRO_CONSTANT_PER_MOL) / n;

  return {
    temperatureK,
    chargeNumber,
    chargeMagnitude,
    thermalVoltagePerChargeV,
    conductivitySPerCm: sigma,
    conductivityMsPerCm: sigma * 1.0e3,
    conductivitySPerM: sigma * 100.0,
    carrierDensityPerCm3: n,
    molarConcentrationMolPerL,
    molarConductivitySCm2PerMol,
    electricalMobilityCm2PerVs: mu,
    electricalMobilityM2PerVs: mu * 1.0e-4,
    conductivityDiffusivityCm2PerS: dSigma,
    conductivityDiffusivityM2PerS: dSigma * 1.0e-4,
    tracerDiffusivityCm2PerS: dStar ?? null,
    tracerDiffusivityM2PerS: dStar !== undefined ? dStar * 1.0e-4 : null,
    havenRatio: hR ?? null,
    inverseHavenRatioIonicity: hR !== undefined ? 1.0 / hR : null,
    transportRegime: hR !== undefined ? classifyHavenTransportRegime(hR) : null,
    jumpFrequencyHz: gamma ?? null,
    chargeJumpFrequencyHz,
    meanResidenceTimeSec: gamma !== undefined ? 1.0 / gamma : null,
    dimensionality,
    correlationFactor,
  };
}

// ============================================================================
// 6. Arrhenius Solid-State Ionic Conductivity / Diffusivity Regression
// ============================================================================

export interface ArrheniusConductivityPoint {
  readonly temperatureK: number;
  /** Ionic conductivity sigma (S cm^-1). */
  readonly conductivitySPerCm: number;
}

export interface FitArrheniusIonicConductivityInput {
  readonly points: ReadonlyArray<ArrheniusConductivityPoint>;
  /**
   * When true (default, rigorous Nernst-Einstein solid-state form), fits:
   *   sigma(T) * T = sigma_0 * exp(-E_a / (k_B * T))  [sigma_0 in S cm^-1 K]
   * because D(T) = D_0 * exp(-E_a / (k_B * T)) and sigma = n*(ze)^2*D / (k_B*T).
   * When false, fits empirical plain Arrhenius:
   *   sigma(T) = A * exp(-E_a / (k_B * T))  [A in S cm^-1].
   */
  readonly prefactorIncludesTemperature?: boolean;
  /** Reference temperature (K) at which to evaluate fitted conductivity (defaults to 298.15 K). */
  readonly referenceTemperatureK?: number;
}

export interface FittedArrheniusConductivityPoint extends ArrheniusConductivityPoint {
  readonly inverseTemperaturePerK: number;
  readonly fittedConductivitySPerCm: number;
}

export interface ArrheniusIonicConductivityFitResult {
  readonly activationEnergyEv: number;
  readonly activationEnergyKjPerMol: number;
  /** Prefactor sigma_0 (S cm^-1 K when prefactorIncludesTemperature=true, else S cm^-1). */
  readonly prefactor: number;
  readonly log10Prefactor: number;
  readonly rSquared: number;
  readonly prefactorIncludesTemperature: boolean;
  readonly referenceTemperatureK: number;
  readonly predictedConductivityAtReferenceSPerCm: number;
  readonly fittedPoints: ReadonlyArray<FittedArrheniusConductivityPoint>;
}

/**
 * Regresses temperature-dependent solid-state ionic conductivity sigma(T) to extract
 * migration activation energy E_a (eV and kJ/mol), Arrhenius prefactor, and R^2.
 */
export function fitArrheniusIonicConductivity(
  input: FitArrheniusIonicConductivityInput,
): ArrheniusIonicConductivityFitResult {
  const {
    points,
    prefactorIncludesTemperature = true,
    referenceTemperatureK = 298.15,
  } = input;

  if (!Array.isArray(points) || points.length < 2) {
    throw new Error(
      "Arrhenius ionic conductivity regression requires at least 2 (temperatureK, conductivitySPerCm) points.",
    );
  }
  assertPositiveFinite(referenceTemperatureK, "referenceTemperatureK");

  const xs: number[] = [];
  const ys: number[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt) {
      throw new Error(`Invalid Arrhenius point at index ${i}.`);
    }
    assertPositiveFinite(pt.temperatureK, `points[${i}].temperatureK`);
    assertPositiveFinite(
      pt.conductivitySPerCm,
      `points[${i}].conductivitySPerCm`,
    );
    xs.push(1.0 / pt.temperatureK);
    ys.push(
      prefactorIncludesTemperature
        ? Math.log(pt.conductivitySPerCm * pt.temperatureK)
        : Math.log(pt.conductivitySPerCm),
    );
  }

  const n = xs.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i];
    sumY += ys[i];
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
    throw new Error(
      "Arrhenius regression requires at least 2 distinct temperatures.",
    );
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i += 1) {
    const residual = ys[i] - (intercept + slope * xs[i]);
    ssRes += residual * residual;
  }

  const rSquared =
    syy > 0 ? Math.max(0, Math.min(1, 1 - ssRes / syy)) : ssRes <= 1.0e-24 ? 1 : 0;

  // ln(y) = ln(prefactor) - (E_a / k_B) * (1 / T)  =>  E_a = -slope * k_B
  const activationEnergyEv = -slope * BOLTZMANN_CONSTANT_EV_PER_K;
  const activationEnergyKjPerMol =
    (-slope * UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K) * 1.0e-3;
  const prefactor = Math.exp(intercept);
  const log10Prefactor = intercept / Math.LN10;

  const evalSigmaAtT = (tempK: number): number => {
    const expTerm = Math.exp(intercept + slope / tempK);
    return prefactorIncludesTemperature ? expTerm / tempK : expTerm;
  };

  const predictedConductivityAtReferenceSPerCm =
    evalSigmaAtT(referenceTemperatureK);

  const fittedPoints: FittedArrheniusConductivityPoint[] = points.map((pt) => ({
    temperatureK: pt.temperatureK,
    conductivitySPerCm: pt.conductivitySPerCm,
    inverseTemperaturePerK: 1.0 / pt.temperatureK,
    fittedConductivitySPerCm: evalSigmaAtT(pt.temperatureK),
  }));

  return {
    activationEnergyEv,
    activationEnergyKjPerMol,
    prefactor,
    log10Prefactor,
    rSquared,
    prefactorIncludesTemperature,
    referenceTemperatureK,
    predictedConductivityAtReferenceSPerCm,
    fittedPoints,
  };
}
