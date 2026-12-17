/**
 * Air/Moisture-Sensitive Schlenk & Glovebox Trace H2O/O2 Catalyst Poisoning Calculator.
 *
 * Deterministically quantifies:
 *  - Molar trace water (`umol H2O`, `mg`, `mM`) from Karl Fischer `ppm (w/w)` and solvent density/volume
 *  - Headspace dioxygen (`umol O2`) via Ideal Gas Law from glovebox / Schlenk manifold `ppm O2 (v/v)`,
 *    vessel headspace volume (`V_flask - V_solvent`), temperature, and pressure (+ optional dissolved O2)
 *  - Stoichiometric catalyst / organometallic deactivation (`% catalyst poisoned`, surviving `umol` & `mol%`,
 *    compensating precatalyst loading, and dominant poison source) across sensitivity classes
 *  - Activated molecular sieve (`3A` vs `4A`) mass recommendation combining Langmuir trace-regime adsorption
 *    capacity + safety factor with Williams & Lawton (J. Org. Chem. 2010, 75, 8351-8354) 10% w/v bench kinetics
 *  - Schlenk manifold evacuate-backfill cycle residual O2 attenuation solver
 */

/** IUPAC standard molar mass of H2O (g/mol). */
export const WATER_MOLAR_MASS_G_PER_MOL = 18.01528;

/** IUPAC standard molar mass of O2 (g/mol). */
export const DIOXYGEN_MOLAR_MASS_G_PER_MOL = 31.9988;

/** CODATA 2018 molar gas constant R in L·atm/(mol·K). */
export const IDEAL_GAS_CONSTANT_L_ATM_PER_MOL_K = 0.08205736608;

/** Dry ambient air O2 mole fraction in ppmv (20.95%). */
export const AMBIENT_AIR_O2_PPM = 209_500;

/** Default laboratory temperature (°C). */
export const STANDARD_TEMPERATURE_C = 25.0;

/** Default headspace pressure (atm). */
export const STANDARD_PRESSURE_ATM = 1.0;

/** Default target ultra-dry Karl Fischer residual moisture after molecular sieve drying (ppm w/w). */
export const DEFAULT_TARGET_DRY_WATER_PPM = 5.0;

/** Conservative trace-regime (<50 ppm) H2O working capacity of activated 3A/4A molecular sieves (wt%). */
export const DEFAULT_SIEVE_EFFECTIVE_CAPACITY_WT_PERCENT = 5.0;

/** Default engineering safety factor on stoichiometric sieve adsorption capacity. */
export const DEFAULT_SIEVE_SAFETY_FACTOR = 3.0;

/**
 * Williams & Lawton (J. Org. Chem. 2010, 75, 8351-8354) standard 10% w/v (0.10 g/mL)
 * molecular sieve loading required for rapid 24-48 h mass-transfer drying kinetics.
 */
export const WILLIAMS_LAWTON_SIEVE_LOADING_G_PER_ML = 0.1;

export type MolecularSievePoreSize = "3A" | "4A";

export type SchlenkSolventKey =
  | "THF"
  | "toluene"
  | "DCM"
  | "Et2O"
  | "MeCN"
  | "DMF"
  | "DMSO"
  | "1,4-dioxane"
  | "DME"
  | "hexane"
  | "pentane"
  | "MeOH"
  | "acetone";

export interface SchlenkSolventPreset {
  readonly key: SchlenkSolventKey;
  readonly name: string;
  readonly densityGPerMl: number;
  readonly recommendedSieveType: MolecularSievePoreSize;
  readonly dryingNote: string;
  readonly halogenated?: boolean;
}

export const SCHLENK_SOLVENT_PRESETS: Readonly<
  Record<SchlenkSolventKey, SchlenkSolventPreset>
> = {
  THF: {
    key: "THF",
    name: "Tetrahydrofuran (THF)",
    densityGPerMl: 0.889,
    recommendedSieveType: "3A",
    dryingNote:
      "Activated 3A molecular sieves (10% w/v, 24-48 h under N2/Ar) dry THF to < 4 ppm H2O without peroxide-stabilizer stripping hazards.",
  },
  toluene: {
    key: "toluene",
    name: "Toluene",
    densityGPerMl: 0.867,
    recommendedSieveType: "3A",
    dryingNote:
      "Activated 3A or 4A molecular sieves (10% w/v, 24 h) dry toluene below 1-2 ppm H2O.",
  },
  DCM: {
    key: "DCM",
    name: "Dichloromethane (DCM)",
    densityGPerMl: 1.326,
    recommendedSieveType: "3A",
    dryingNote:
      "Dry over activated 3A molecular sieves (24-48 h) or CaH2; NEVER treat halogenated solvents with Na, K, or Na/benzophenone (explosion hazard!).",
    halogenated: true,
  },
  Et2O: {
    key: "Et2O",
    name: "Diethyl Ether (Et2O)",
    densityGPerMl: 0.713,
    recommendedSieveType: "3A",
    dryingNote:
      "Activated 3A or 4A molecular sieves (10% w/v, 24 h) dry Et2O below 2 ppm H2O.",
  },
  MeCN: {
    key: "MeCN",
    name: "Acetonitrile (MeCN)",
    densityGPerMl: 0.786,
    recommendedSieveType: "3A",
    dryingNote:
      "Use strictly 3A molecular sieves: MeCN penetrates 4A pores causing competitive co-adsorption and exothermic heating.",
  },
  DMF: {
    key: "DMF",
    name: "N,N-Dimethylformamide (DMF)",
    densityGPerMl: 0.944,
    recommendedSieveType: "3A",
    dryingNote:
      "Dry sequentially over activated 3A molecular sieves (48 h); 4A sieves promote partial hydrolysis to Me2NH and formate.",
  },
  DMSO: {
    key: "DMSO",
    name: "Dimethyl Sulfoxide (DMSO)",
    densityGPerMl: 1.1,
    recommendedSieveType: "3A",
    dryingNote:
      "Dry over activated 3A molecular sieves for 48-72 h under inert atmosphere.",
  },
  "1,4-dioxane": {
    key: "1,4-dioxane",
    name: "1,4-Dioxane",
    densityGPerMl: 1.033,
    recommendedSieveType: "3A",
    dryingNote:
      "Activated 3A molecular sieves (10% w/v, 24-48 h) dry 1,4-dioxane for Pd/Ni cross-couplings; test for peroxides prior to heating.",
  },
  DME: {
    key: "DME",
    name: "1,2-Dimethoxyethane (DME)",
    densityGPerMl: 0.868,
    recommendedSieveType: "3A",
    dryingNote:
      "Activated 3A molecular sieves (10% w/v, 24-48 h) dry DME cleanly under inert gas.",
  },
  hexane: {
    key: "hexane",
    name: "n-Hexane",
    densityGPerMl: 0.659,
    recommendedSieveType: "4A",
    dryingNote:
      "Activated 4A or 3A molecular sieves (10% w/v, 24 h) dry nonpolar alkanes to < 1 ppm H2O.",
  },
  pentane: {
    key: "pentane",
    name: "n-Pentane",
    densityGPerMl: 0.626,
    recommendedSieveType: "4A",
    dryingNote:
      "Activated 4A or 3A molecular sieves (10% w/v, 24 h) dry n-pentane to < 1 ppm H2O.",
  },
  MeOH: {
    key: "MeOH",
    name: "Methanol (MeOH)",
    densityGPerMl: 0.792,
    recommendedSieveType: "3A",
    dryingNote:
      "Use strictly 3A molecular sieves (20% w/v, sequential batches): MeOH (~3.6 A kinetic diameter) enters 4A pores, defeating drying and liberating heat.",
  },
  acetone: {
    key: "acetone",
    name: "Acetone",
    densityGPerMl: 0.784,
    recommendedSieveType: "3A",
    dryingNote:
      "Use 3A molecular sieves (short contact) or B2O3; 4A sieves and basic desiccants catalyze self-aldol condensation generating diacetone alcohol + H2O.",
  },
};

export type CatalystSensitivityClass =
  | "general_air_moisture_sensitive"
  | "organolithium_grignard"
  | "early_tm_metathesis_lanthanide"
  | "air_sensitive_water_tolerant";

export type PoisoningRiskLevel = "negligible" | "moderate" | "severe" | "lethal";

export type DominantPoisonSource = "H2O" | "O2" | "both" | "none";

export interface SchlenkTraceImpurityInput {
  /** Limiting substrate scale in mmol (> 0). */
  readonly substrateMmol: number;
  /** Nominal catalyst or sensitive organometallic loading in mol% relative to substrate (> 0). */
  readonly catalystLoadingMolPercent: number;
  /**
   * Active metal site multiplier per nominal catalyst mole (default 1.0; e.g. 2.0 for dimeric
   * precatalysts entered per dimer mol%, or <1.0 for incomplete precatalyst activation).
   */
  readonly activeCatalystFraction?: number;
  /** Volume of reaction solvent in mL (> 0). */
  readonly solventVolumeMl: number;
  /** Solvent density in g/mL (> 0). Required unless `solventPreset` is supplied. */
  readonly solventDensityGPerMl?: number;
  /** Optional canonical solvent preset supplying density and 3A/4A sieve compatibility rules. */
  readonly solventPreset?: SchlenkSolventKey;
  /** Optional custom solvent label for reporting. */
  readonly solventName?: string;
  /** Karl Fischer trace moisture content in ppm (w/w, ug H2O / g solvent, >= 0). */
  readonly karlFischerWaterPpm: number;
  /** Total internal volume of the Schlenk flask, tube, or vial in mL (>= solventVolumeMl). */
  readonly flaskVolumeMl: number;
  /** Glovebox, Schlenk manifold, or headspace dioxygen concentration in ppmv (0 to 1,000,000). */
  readonly headspaceO2Ppm: number;
  /** Headspace gas temperature in °C (default 25 °C; must exceed -273.15 °C). */
  readonly temperatureC?: number;
  /** Headspace gas pressure in atm (default 1.0 atm, > 0). */
  readonly pressureAtm?: number;
  /**
   * Optional residual dissolved O2 concentration in liquid solvent in mM (umol/mL, default 0
   * assuming degassed/glovebox solvent; ~1.8-2.2 mM for air-saturated un-degassed organic solvents).
   */
  readonly dissolvedO2Mm?: number;
  /**
   * Sensitivity preset governing default quench stoichiometry `(mol catalyst / mol H2O, mol catalyst / mol O2)`:
   *  - `"general_air_moisture_sensitive"` (default): 1:1 H2O, 1:1 O2 (e.g., L_nPd(0)/Ni(0) eta2-O2 / hydrolysis)
   *  - `"organolithium_grignard"` (RLi, RMgX, R2Zn): 1:1 H2O (RH + MOH), 2:1 O2 (2 RM + O2 -> 2 ROM)
   *  - `"early_tm_metathesis_lanthanide"` (Schrock Mo/W, Cp2Zr, SmI2): 1:1 H2O, 2:1 O2 (mu-oxo dimerization)
   *  - `"air_sensitive_water_tolerant"` (biphasic/aqueous Suzuki Pd/Ni, photoredox): 0:1 H2O, 1:1 O2
   */
  readonly catalystClass?: CatalystSensitivityClass;
  /** Explicit override for moles active catalyst quenched per mole H2O (>= 0). */
  readonly catalystQuenchedPerMolH2O?: number;
  /** Explicit override for moles active catalyst quenched per mole O2 (>= 0). */
  readonly catalystQuenchedPerMolO2?: number;
  /** Target residual Karl Fischer moisture after molecular sieve drying in ppm (default 5.0 ppm). */
  readonly targetWaterPpm?: number;
  /** Effective trace-regime H2O capacity of activated molecular sieves in wt% (default 5.0 wt%). */
  readonly sieveEffectiveCapacityWtPercent?: number;
  /** Engineering safety factor on stoichiometric molecular sieve mass (default 3.0, >= 1.0). */
  readonly sieveSafetyFactor?: number;
  /** Standard bench mass-transfer sieve loading in g/mL solvent (default 0.10 g/mL = 10% w/v). */
  readonly standardSieveLoadingGPerMl?: number;
}

export interface MolecularSieveRecommendation {
  readonly dryingRequired: boolean;
  readonly recommendedSieveType: MolecularSievePoreSize;
  readonly targetWaterPpm: number;
  readonly waterToRemoveMg: number;
  readonly stoichiometricMinimumSieveMassG: number;
  readonly capacityBasedSieveMassG: number;
  readonly kineticStandardSieveMassG: number;
  readonly recommendedSieveMassG: number;
  readonly recommendedSieveMassMg: number;
  readonly requireSequentialBatchDrying: boolean;
  readonly projectedWaterUmolAfterDrying: number;
  readonly projectedPercentCatalystPoisonedAfterDrying: number;
  readonly activationProtocol: string;
  readonly dryingNote: string;
}

export interface SchlenkTraceImpurityResult {
  readonly substrateMmol: number;
  readonly substrateUmol: number;
  readonly catalystLoadingMolPercent: number;
  readonly activeCatalystFraction: number;
  readonly activeCatalystUmol: number;
  readonly solventName: string;
  readonly solventPreset?: SchlenkSolventKey;
  readonly solventVolumeMl: number;
  readonly solventDensityGPerMl: number;
  readonly solventMassG: number;
  readonly karlFischerWaterPpm: number;
  readonly waterMassUg: number;
  readonly waterMassMg: number;
  readonly waterUmol: number;
  readonly waterMolarityMm: number;
  readonly flaskVolumeMl: number;
  readonly headspaceVolumeMl: number;
  readonly temperatureC: number;
  readonly temperatureK: number;
  readonly pressureAtm: number;
  readonly headspaceTotalGasMmol: number;
  readonly headspaceO2Ppm: number;
  readonly headspaceO2Umol: number;
  readonly dissolvedO2Umol: number;
  readonly totalO2Umol: number;
  readonly totalImpurityUmol: number;
  readonly catalystClass: CatalystSensitivityClass;
  readonly catalystQuenchedPerMolH2O: number;
  readonly catalystQuenchedPerMolO2: number;
  readonly catalystPoisonCapacityFromH2OUmol: number;
  readonly catalystPoisonCapacityFromO2Umol: number;
  readonly totalPoisonCapacityUmol: number;
  readonly catalystPoisonedUmol: number;
  readonly remainingActiveCatalystUmol: number;
  readonly effectiveRemainingCatalystMolPercent: number;
  readonly percentCatalystPoisoned: number;
  readonly unclampedPoisonPercent: number;
  readonly percentPoisonedByH2O: number;
  readonly percentPoisonedByO2: number;
  readonly compensatingCatalystLoadingMolPercent: number;
  readonly riskLevel: PoisoningRiskLevel;
  readonly dominantPoisonSource: DominantPoisonSource;
  readonly sieveRecommendation: MolecularSieveRecommendation;
  readonly warnings: ReadonlyArray<string>;
}

export interface SchlenkEvacuateBackfillInput {
  /** Initial headspace O2 concentration in ppmv (default 209,500 ppm for ambient air). */
  readonly initialO2Ppm?: number;
  /** Manifold vacuum pressure reached during pump-down in Torr (> 0, e.g. 1.0 Torr oil pump). */
  readonly vacuumPressureTorr: number;
  /** Backfill pressure of inert gas in Torr (> vacuumPressureTorr, default 760 Torr). */
  readonly backfillPressureTorr?: number;
  /** Residual O2 impurity level in the N2/Ar backfill gas supply in ppmv (default 2.0 ppm). */
  readonly inertGasO2Ppm?: number;
  /** Number of evacuate-backfill cycles performed (integer >= 0, default 3). */
  readonly cycles?: number;
  /** Target maximum headspace O2 concentration in ppmv (default 5.0 ppm). */
  readonly targetO2Ppm?: number;
}

export interface SchlenkEvacuateBackfillResult {
  readonly initialO2Ppm: number;
  readonly vacuumPressureTorr: number;
  readonly backfillPressureTorr: number;
  readonly dilutionRatioPerCycle: number;
  readonly inertGasO2Ppm: number;
  readonly cycles: number;
  readonly cycleProfileO2Ppm: ReadonlyArray<number>;
  readonly finalO2Ppm: number;
  readonly targetO2Ppm: number;
  readonly meetsTarget: boolean;
  readonly minimumCyclesForTarget: number | null;
}

const DEFAULT_STOICHIOMETRY_BY_CLASS: Readonly<
  Record<
    CatalystSensitivityClass,
    { readonly perH2O: number; readonly perO2: number }
  >
> = {
  general_air_moisture_sensitive: { perH2O: 1.0, perO2: 1.0 },
  organolithium_grignard: { perH2O: 1.0, perO2: 2.0 },
  early_tm_metathesis_lanthanide: { perH2O: 1.0, perO2: 2.0 },
  air_sensitive_water_tolerant: { perH2O: 0.0, perO2: 1.0 },
};

const VALID_CATALYST_CLASSES = new Set<CatalystSensitivityClass>([
  "general_air_moisture_sensitive",
  "organolithium_grignard",
  "early_tm_metathesis_lanthanide",
  "air_sensitive_water_tolerant",
]);

function stabilizeFloat(value: number): number {
  if (!Number.isFinite(value) || value === 0) {
    return value === 0 ? 0 : value;
  }
  const candidate = Number(value.toPrecision(12));
  const text = candidate.toString();
  if (!text.includes("e") && !text.includes("E")) {
    const dotIndex = text.indexOf(".");
    const decimals = dotIndex === -1 ? 0 : text.length - dotIndex - 1;
    if (decimals <= 8) {
      return candidate;
    }
  }
  return value;
}

function assertFiniteGreaterThanZero(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `"${fieldName}" must be a finite number > 0 (received ${String(value)}).`,
    );
  }
  return value;
}

function assertFiniteNonNegative(value: unknown, fieldName: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `"${fieldName}" must be a finite number >= 0 (received ${String(value)}).`,
    );
  }
  return value;
}

function classifyPoisoningRisk(percentPoisoned: number): PoisoningRiskLevel {
  if (percentPoisoned < 5) {
    return "negligible";
  }
  if (percentPoisoned < 20) {
    return "moderate";
  }
  if (percentPoisoned < 80) {
    return "severe";
  }
  return "lethal";
}

function classifyDominantPoisonSource(
  h2oQuenchUmol: number,
  o2QuenchUmol: number,
): DominantPoisonSource {
  if (h2oQuenchUmol === 0 && o2QuenchUmol === 0) {
    return "none";
  }
  if (o2QuenchUmol === 0 || h2oQuenchUmol > o2QuenchUmol * 1.5) {
    return "H2O";
  }
  if (h2oQuenchUmol === 0 || o2QuenchUmol > h2oQuenchUmol * 1.5) {
    return "O2";
  }
  return "both";
}

/**
 * Computes trace H2O (Karl Fischer ppm) and headspace/dissolved O2 molar quantities
 * against active catalyst/organometallic loading (mol%), quantifying `% catalyst poisoned`
 * and recommending activated molecular sieve type and mass.
 */
export function computeSchlenkTraceImpurityQuench(
  input: SchlenkTraceImpurityInput,
): SchlenkTraceImpurityResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("SchlenkTraceImpurityInput must be an object.");
  }

  const substrateMmol = assertFiniteGreaterThanZero(
    input.substrateMmol,
    "substrateMmol",
  );
  const catalystLoadingMolPercent = assertFiniteGreaterThanZero(
    input.catalystLoadingMolPercent,
    "catalystLoadingMolPercent",
  );
  const activeCatalystFraction =
    input.activeCatalystFraction === undefined
      ? 1.0
      : assertFiniteGreaterThanZero(
          input.activeCatalystFraction,
          "activeCatalystFraction",
        );

  const solventVolumeMl = assertFiniteGreaterThanZero(
    input.solventVolumeMl,
    "solventVolumeMl",
  );

  let preset: SchlenkSolventPreset | undefined;
  if (input.solventPreset !== undefined) {
    if (
      !Object.prototype.hasOwnProperty.call(
        SCHLENK_SOLVENT_PRESETS,
        input.solventPreset,
      )
    ) {
      throw new Error(
        `Unknown "solventPreset": "${String(input.solventPreset)}".`,
      );
    }
    preset = SCHLENK_SOLVENT_PRESETS[input.solventPreset];
  }

  const rawDensity =
    input.solventDensityGPerMl !== undefined
      ? assertFiniteGreaterThanZero(
          input.solventDensityGPerMl,
          "solventDensityGPerMl",
        )
      : preset?.densityGPerMl;

  if (rawDensity === undefined) {
    throw new Error(
      `Either "solventDensityGPerMl" (> 0) or a valid "solventPreset" must be provided.`,
    );
  }
  const solventDensityGPerMl = rawDensity;

  const karlFischerWaterPpm = assertFiniteNonNegative(
    input.karlFischerWaterPpm,
    "karlFischerWaterPpm",
  );
  if (karlFischerWaterPpm > 1_000_000) {
    throw new RangeError(
      `"karlFischerWaterPpm" cannot exceed 1,000,000 ppm (received ${String(karlFischerWaterPpm)}).`,
    );
  }

  const flaskVolumeMl = assertFiniteGreaterThanZero(
    input.flaskVolumeMl,
    "flaskVolumeMl",
  );
  if (flaskVolumeMl < solventVolumeMl) {
    throw new RangeError(
      `"flaskVolumeMl" (${flaskVolumeMl} mL) must be >= "solventVolumeMl" (${solventVolumeMl} mL).`,
    );
  }

  const headspaceO2Ppm = assertFiniteNonNegative(
    input.headspaceO2Ppm,
    "headspaceO2Ppm",
  );
  if (headspaceO2Ppm > 1_000_000) {
    throw new RangeError(
      `"headspaceO2Ppm" cannot exceed 1,000,000 ppm (received ${String(headspaceO2Ppm)}).`,
    );
  }

  const temperatureC =
    input.temperatureC === undefined
      ? STANDARD_TEMPERATURE_C
      : input.temperatureC;
  if (
    typeof temperatureC !== "number" ||
    !Number.isFinite(temperatureC) ||
    temperatureC <= -273.15
  ) {
    throw new RangeError(
      `"temperatureC" must be a finite number > -273.15 °C (received ${String(temperatureC)}).`,
    );
  }
  const temperatureK = stabilizeFloat(temperatureC + 273.15);

  const pressureAtm =
    input.pressureAtm === undefined
      ? STANDARD_PRESSURE_ATM
      : assertFiniteGreaterThanZero(input.pressureAtm, "pressureAtm");

  const dissolvedO2Mm =
    input.dissolvedO2Mm === undefined
      ? 0
      : assertFiniteNonNegative(input.dissolvedO2Mm, "dissolvedO2Mm");

  const catalystClass: CatalystSensitivityClass =
    input.catalystClass ?? "general_air_moisture_sensitive";
  if (!VALID_CATALYST_CLASSES.has(catalystClass)) {
    throw new Error(
      `Invalid "catalystClass": "${String(catalystClass)}".`,
    );
  }

  const defaultStoich = DEFAULT_STOICHIOMETRY_BY_CLASS[catalystClass];
  const catalystQuenchedPerMolH2O =
    input.catalystQuenchedPerMolH2O === undefined
      ? defaultStoich.perH2O
      : assertFiniteNonNegative(
          input.catalystQuenchedPerMolH2O,
          "catalystQuenchedPerMolH2O",
        );
  const catalystQuenchedPerMolO2 =
    input.catalystQuenchedPerMolO2 === undefined
      ? defaultStoich.perO2
      : assertFiniteNonNegative(
          input.catalystQuenchedPerMolO2,
          "catalystQuenchedPerMolO2",
        );

  const targetWaterPpm =
    input.targetWaterPpm === undefined
      ? DEFAULT_TARGET_DRY_WATER_PPM
      : assertFiniteNonNegative(input.targetWaterPpm, "targetWaterPpm");

  const sieveEffectiveCapacityWtPercent =
    input.sieveEffectiveCapacityWtPercent === undefined
      ? DEFAULT_SIEVE_EFFECTIVE_CAPACITY_WT_PERCENT
      : assertFiniteGreaterThanZero(
          input.sieveEffectiveCapacityWtPercent,
          "sieveEffectiveCapacityWtPercent",
        );
  if (sieveEffectiveCapacityWtPercent > 30) {
    throw new RangeError(
      `"sieveEffectiveCapacityWtPercent" cannot exceed 30 wt% physical zeolite limit (received ${sieveEffectiveCapacityWtPercent}).`,
    );
  }

  const sieveSafetyFactor =
    input.sieveSafetyFactor === undefined
      ? DEFAULT_SIEVE_SAFETY_FACTOR
      : assertFiniteGreaterThanZero(
          input.sieveSafetyFactor,
          "sieveSafetyFactor",
        );
  if (sieveSafetyFactor < 1.0) {
    throw new RangeError(
      `"sieveSafetyFactor" must be >= 1.0 (received ${sieveSafetyFactor}).`,
    );
  }

  const standardSieveLoadingGPerMl =
    input.standardSieveLoadingGPerMl === undefined
      ? WILLIAMS_LAWTON_SIEVE_LOADING_G_PER_ML
      : assertFiniteNonNegative(
          input.standardSieveLoadingGPerMl,
          "standardSieveLoadingGPerMl",
        );

  // 1. Active catalyst molar loading (umol)
  const substrateUmol = stabilizeFloat(substrateMmol * 1000);
  const activeCatalystUmol = stabilizeFloat(
    substrateUmol * (catalystLoadingMolPercent / 100) * activeCatalystFraction,
  );

  // 2. Trace H2O molar quantity from Karl Fischer ppm (w/w = ug H2O / g solvent)
  const solventMassG = stabilizeFloat(solventVolumeMl * solventDensityGPerMl);
  const waterMassUg = stabilizeFloat(solventMassG * karlFischerWaterPpm);
  const waterMassMg = stabilizeFloat(waterMassUg / 1000);
  const waterUmol = stabilizeFloat(waterMassUg / WATER_MOLAR_MASS_G_PER_MOL);
  const waterMolarityMm = stabilizeFloat(waterUmol / solventVolumeMl);

  // 3. Headspace & dissolved O2 molar quantity (Ideal Gas Law: n = P * V / (R * T))
  const headspaceVolumeMl = stabilizeFloat(flaskVolumeMl - solventVolumeMl);
  const headspaceVolumeL = headspaceVolumeMl / 1000;
  const headspaceTotalGasMol =
    (pressureAtm * headspaceVolumeL) /
    (IDEAL_GAS_CONSTANT_L_ATM_PER_MOL_K * temperatureK);
  const headspaceTotalGasMmol = stabilizeFloat(headspaceTotalGasMol * 1000);
  // n_O2 (umol) = n_gas (mol) * 1e6 * (ppm_O2 * 1e-6) === n_gas (mol) * ppm_O2
  const headspaceO2Umol = stabilizeFloat(headspaceTotalGasMol * headspaceO2Ppm);
  const dissolvedO2Umol = stabilizeFloat(solventVolumeMl * dissolvedO2Mm);
  const totalO2Umol = stabilizeFloat(headspaceO2Umol + dissolvedO2Umol);
  const totalImpurityUmol = stabilizeFloat(waterUmol + totalO2Umol);

  // 4. Catalyst / organometallic quenching stoichiometry & poisoning %
  const catalystPoisonCapacityFromH2OUmol = stabilizeFloat(
    waterUmol * catalystQuenchedPerMolH2O,
  );
  const catalystPoisonCapacityFromO2Umol = stabilizeFloat(
    totalO2Umol * catalystQuenchedPerMolO2,
  );
  const totalPoisonCapacityUmol = stabilizeFloat(
    catalystPoisonCapacityFromH2OUmol + catalystPoisonCapacityFromO2Umol,
  );

  const catalystPoisonedUmol = stabilizeFloat(
    Math.min(activeCatalystUmol, totalPoisonCapacityUmol),
  );
  const remainingActiveCatalystUmol = stabilizeFloat(
    Math.max(0, activeCatalystUmol - totalPoisonCapacityUmol),
  );
  const effectiveRemainingCatalystMolPercent = stabilizeFloat(
    (remainingActiveCatalystUmol / (substrateUmol * activeCatalystFraction)) *
      100,
  );

  const unclampedPoisonPercent = stabilizeFloat(
    (totalPoisonCapacityUmol / activeCatalystUmol) * 100,
  );
  const percentCatalystPoisoned = stabilizeFloat(
    Math.min(100, unclampedPoisonPercent),
  );
  const percentPoisonedByH2O = stabilizeFloat(
    Math.min(
      100,
      (catalystPoisonCapacityFromH2OUmol / activeCatalystUmol) * 100,
    ),
  );
  const percentPoisonedByO2 = stabilizeFloat(
    Math.min(
      100,
      (catalystPoisonCapacityFromO2Umol / activeCatalystUmol) * 100,
    ),
  );

  const compensatingCatalystLoadingMolPercent = stabilizeFloat(
    ((activeCatalystUmol + totalPoisonCapacityUmol) /
      (substrateUmol * activeCatalystFraction)) *
      100,
  );

  const riskLevel = classifyPoisoningRisk(percentCatalystPoisoned);
  const dominantPoisonSource = classifyDominantPoisonSource(
    catalystPoisonCapacityFromH2OUmol,
    catalystPoisonCapacityFromO2Umol,
  );

  // 5. Activated molecular sieve recommendation (thermodynamic capacity vs Williams-Lawton 10% w/v kinetics)
  const dryingRequired = karlFischerWaterPpm > targetWaterPpm;
  const recommendedSieveType: MolecularSievePoreSize =
    preset?.recommendedSieveType ?? "3A";

  const deltaWaterPpm = dryingRequired
    ? karlFischerWaterPpm - targetWaterPpm
    : 0;
  const waterToRemoveMg = stabilizeFloat(
    (solventMassG * deltaWaterPpm) / 1000,
  );
  const waterToRemoveG = waterToRemoveMg / 1000;
  const capacityFraction = sieveEffectiveCapacityWtPercent / 100;

  const stoichiometricMinimumSieveMassG = dryingRequired
    ? stabilizeFloat(waterToRemoveG / capacityFraction)
    : 0;
  const capacityBasedSieveMassG = dryingRequired
    ? stabilizeFloat(stoichiometricMinimumSieveMassG * sieveSafetyFactor)
    : 0;
  const kineticStandardSieveMassG = dryingRequired
    ? stabilizeFloat(solventVolumeMl * standardSieveLoadingGPerMl)
    : 0;
  const recommendedSieveMassG = dryingRequired
    ? stabilizeFloat(
        Math.max(capacityBasedSieveMassG, kineticStandardSieveMassG),
      )
    : 0;
  const recommendedSieveMassMg = stabilizeFloat(recommendedSieveMassG * 1000);

  const requireSequentialBatchDrying =
    dryingRequired &&
    kineticStandardSieveMassG > 0 &&
    capacityBasedSieveMassG > 2 * kineticStandardSieveMassG;

  const projectedWaterPpmAfterDrying = Math.min(
    karlFischerWaterPpm,
    targetWaterPpm,
  );
  const projectedWaterUmolAfterDrying = stabilizeFloat(
    (solventMassG * projectedWaterPpmAfterDrying) / WATER_MOLAR_MASS_G_PER_MOL,
  );
  const projectedTotalPoisonAfterDryingUmol =
    projectedWaterUmolAfterDrying * catalystQuenchedPerMolH2O +
    catalystPoisonCapacityFromO2Umol;
  const projectedPercentCatalystPoisonedAfterDrying = stabilizeFloat(
    Math.min(
      100,
      (projectedTotalPoisonAfterDryingUmol / activeCatalystUmol) * 100,
    ),
  );

  const activationProtocol =
    "Activate 3A/4A molecular sieves (4-8 mesh beads) at 280-320 °C under dynamic high vacuum (< 1 Torr) for >= 12 h (or flame-dry under vacuum x3), cool under N2/Ar, and store in glovebox or Strauss flask.";

  const dryingNote =
    preset?.dryingNote ??
    "Activated 3A molecular sieves (10% w/v, 24-48 h static under N2/Ar) dry most organic solvents below 5 ppm H2O while excluding small polar solvent molecules from pore co-adsorption.";

  const sieveRecommendation: MolecularSieveRecommendation = {
    dryingRequired,
    recommendedSieveType,
    targetWaterPpm: stabilizeFloat(targetWaterPpm),
    waterToRemoveMg,
    stoichiometricMinimumSieveMassG,
    capacityBasedSieveMassG,
    kineticStandardSieveMassG,
    recommendedSieveMassG,
    recommendedSieveMassMg,
    requireSequentialBatchDrying,
    projectedWaterUmolAfterDrying,
    projectedPercentCatalystPoisonedAfterDrying,
    activationProtocol,
    dryingNote,
  };

  // 6. Actionable Schlenk / glovebox warnings
  const warnings: string[] = [];
  if (riskLevel === "lethal") {
    warnings.push(
      `Lethal catalyst poisoning (${percentCatalystPoisoned.toFixed(1)}% quenched, impurity overkill ${(unclampedPoisonPercent / 100).toFixed(2)}x): reaction failure or severe induction delay expected without solvent drying / inert purging.`,
    );
  } else if (riskLevel === "severe") {
    warnings.push(
      `Severe catalyst deactivation (${percentCatalystPoisoned.toFixed(1)}% quenched): pre-dry solvent over activated ${recommendedSieveType} molecular sieves and degas vessel headspace.`,
    );
  }

  if (preset?.halogenated) {
    warnings.push(
      `Halogenated solvent hazard (${preset.name}): NEVER dry over metallic Na, K, or Na/benzophenone ketyl due to violent shock-sensitive explosion risk; use activated 3A molecular sieves or CaH2.`,
    );
  }

  if (requireSequentialBatchDrying) {
    warnings.push(
      `High initial moisture (${karlFischerWaterPpm} ppm H2O): dry sequentially with 2-3 fresh charges of 10% w/v activated ${recommendedSieveType} molecular sieves (24 h each) to avoid exothermic warming and single-stage saturation.`,
    );
  }

  if (projectedPercentCatalystPoisonedAfterDrying >= 20) {
    warnings.push(
      `O2 headspace/degassing bottleneck: even after drying solvent to ${projectedWaterPpmAfterDrying} ppm H2O, ${projectedPercentCatalystPoisonedAfterDrying.toFixed(1)}% of active catalyst remains poisoned by O2 (${totalO2Umol.toFixed(3)} umol O2). Perform >= 3 Schlenk evacuate-backfill cycles, freeze-pump-thaw degassing, or set up inside a glovebox.`,
    );
  }

  if (
    headspaceVolumeMl > 5 * solventVolumeMl &&
    catalystPoisonCapacityFromO2Umol >= 0.05 * activeCatalystUmol
  ) {
    warnings.push(
      `Oversized flask headspace (${headspaceVolumeMl} mL gas vs ${solventVolumeMl} mL liquid): switch to a smaller Schlenk tube or storage vial to cut headspace O2 inventory proportionally.`,
    );
  }

  const resolvedSolventName =
    typeof input.solventName === "string" && input.solventName.trim().length > 0
      ? input.solventName.trim()
      : preset?.name ?? "Custom Organic Solvent";

  return {
    substrateMmol: stabilizeFloat(substrateMmol),
    substrateUmol,
    catalystLoadingMolPercent: stabilizeFloat(catalystLoadingMolPercent),
    activeCatalystFraction: stabilizeFloat(activeCatalystFraction),
    activeCatalystUmol,
    solventName: resolvedSolventName,
    ...(preset !== undefined ? { solventPreset: preset.key } : {}),
    solventVolumeMl: stabilizeFloat(solventVolumeMl),
    solventDensityGPerMl: stabilizeFloat(solventDensityGPerMl),
    solventMassG,
    karlFischerWaterPpm: stabilizeFloat(karlFischerWaterPpm),
    waterMassUg,
    waterMassMg,
    waterUmol,
    waterMolarityMm,
    flaskVolumeMl: stabilizeFloat(flaskVolumeMl),
    headspaceVolumeMl,
    temperatureC: stabilizeFloat(temperatureC),
    temperatureK,
    pressureAtm: stabilizeFloat(pressureAtm),
    headspaceTotalGasMmol,
    headspaceO2Ppm: stabilizeFloat(headspaceO2Ppm),
    headspaceO2Umol,
    dissolvedO2Umol,
    totalO2Umol,
    totalImpurityUmol,
    catalystClass,
    catalystQuenchedPerMolH2O: stabilizeFloat(catalystQuenchedPerMolH2O),
    catalystQuenchedPerMolO2: stabilizeFloat(catalystQuenchedPerMolO2),
    catalystPoisonCapacityFromH2OUmol,
    catalystPoisonCapacityFromO2Umol,
    totalPoisonCapacityUmol,
    catalystPoisonedUmol,
    remainingActiveCatalystUmol,
    effectiveRemainingCatalystMolPercent,
    percentCatalystPoisoned,
    unclampedPoisonPercent,
    percentPoisonedByH2O,
    percentPoisonedByO2,
    compensatingCatalystLoadingMolPercent,
    riskLevel,
    dominantPoisonSource,
    sieveRecommendation,
    warnings,
  };
}

/**
 * Computes cycle-by-cycle residual headspace O2 (ppmv) across N Schlenk manifold
 * evacuate-backfill cycles:
 *   `C_k = r * C_{k-1} + (1 - r) * C_inert`, where `r = P_vac / P_backfill`.
 */
export function computeSchlenkEvacuateBackfillCycles(
  input: SchlenkEvacuateBackfillInput,
): SchlenkEvacuateBackfillResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("SchlenkEvacuateBackfillInput must be an object.");
  }

  const initialO2Ppm =
    input.initialO2Ppm === undefined
      ? AMBIENT_AIR_O2_PPM
      : assertFiniteNonNegative(input.initialO2Ppm, "initialO2Ppm");
  if (initialO2Ppm > 1_000_000) {
    throw new RangeError(`"initialO2Ppm" cannot exceed 1,000,000 ppm.`);
  }

  const vacuumPressureTorr = assertFiniteGreaterThanZero(
    input.vacuumPressureTorr,
    "vacuumPressureTorr",
  );
  const backfillPressureTorr =
    input.backfillPressureTorr === undefined
      ? 760
      : assertFiniteGreaterThanZero(
          input.backfillPressureTorr,
          "backfillPressureTorr",
        );

  if (vacuumPressureTorr >= backfillPressureTorr) {
    throw new RangeError(
      `"vacuumPressureTorr" (${vacuumPressureTorr} Torr) must be strictly less than "backfillPressureTorr" (${backfillPressureTorr} Torr).`,
    );
  }

  const inertGasO2Ppm =
    input.inertGasO2Ppm === undefined
      ? 2.0
      : assertFiniteNonNegative(input.inertGasO2Ppm, "inertGasO2Ppm");
  if (inertGasO2Ppm > 1_000_000) {
    throw new RangeError(`"inertGasO2Ppm" cannot exceed 1,000,000 ppm.`);
  }

  const cycles = input.cycles === undefined ? 3 : input.cycles;
  if (!Number.isInteger(cycles) || cycles < 0 || cycles > 50) {
    throw new RangeError(
      `"cycles" must be an integer between 0 and 50 (received ${String(cycles)}).`,
    );
  }

  const targetO2Ppm =
    input.targetO2Ppm === undefined
      ? 5.0
      : assertFiniteNonNegative(input.targetO2Ppm, "targetO2Ppm");

  const r = vacuumPressureTorr / backfillPressureTorr;
  const profile: number[] = [stabilizeFloat(initialO2Ppm)];
  let current = initialO2Ppm;

  for (let k = 1; k <= cycles; k += 1) {
    current = r * current + (1 - r) * inertGasO2Ppm;
    profile.push(stabilizeFloat(current));
  }

  const finalO2Ppm = profile[profile.length - 1];
  const meetsTarget = finalO2Ppm <= targetO2Ppm;

  // Asymptotic floor is inertGasO2Ppm; if target < inertGasO2Ppm and initial > target, unreachable!
  let minimumCyclesForTarget: number | null = null;
  if (initialO2Ppm <= targetO2Ppm) {
    minimumCyclesForTarget = 0;
  } else if (targetO2Ppm > inertGasO2Ppm) {
    let sim = initialO2Ppm;
    for (let k = 1; k <= 100; k += 1) {
      sim = r * sim + (1 - r) * inertGasO2Ppm;
      if (sim <= targetO2Ppm) {
        minimumCyclesForTarget = k;
        break;
      }
    }
  }

  return {
    initialO2Ppm: stabilizeFloat(initialO2Ppm),
    vacuumPressureTorr: stabilizeFloat(vacuumPressureTorr),
    backfillPressureTorr: stabilizeFloat(backfillPressureTorr),
    dilutionRatioPerCycle: stabilizeFloat(r),
    inertGasO2Ppm: stabilizeFloat(inertGasO2Ppm),
    cycles,
    cycleProfileO2Ppm: profile,
    finalO2Ppm,
    targetO2Ppm: stabilizeFloat(targetO2Ppm),
    meetsTarget,
    minimumCyclesForTarget,
  };
}

/**
 * Formats a GitHub-Flavored Markdown ELN diagnostic card summarizing trace H2O/O2
 * catalyst poisoning and activated molecular sieve drying recommendations.
 */
export function formatSchlenkTraceImpurityMarkdown(
  result: SchlenkTraceImpurityResult,
): string {
  const lines: string[] = [];
  lines.push(
    "## Schlenk & Glovebox Trace H2O / O2 Catalyst Poisoning Audit",
  );
  lines.push("");
  lines.push(
    `**Substrate Scale**: ${result.substrateMmol} mmol (${result.substrateUmol} μmol) | **Active Catalyst**: ${result.catalystLoadingMolPercent} mol% (${result.activeCatalystUmol.toFixed(3)} μmol) | **Risk Tier**: \`${result.riskLevel.toUpperCase()}\``,
  );
  lines.push("");
  lines.push("| Metric | Value | Stoichiometric Quench Impact |");
  lines.push("| :--- | :---: | :--- |");
  lines.push(
    `| **Solvent H2O** (${result.solventName}, ${result.solventVolumeMl} mL @ ${result.karlFischerWaterPpm} ppm KF) | ${result.waterUmol.toFixed(3)} μmol (${result.waterMassMg.toFixed(3)} mg) | Quenches up to ${result.catalystPoisonCapacityFromH2OUmol.toFixed(3)} μmol (${result.percentPoisonedByH2O.toFixed(1)}%) |`,
  );
  lines.push(
    `| **Headspace + Dissolved O2** (${result.headspaceVolumeMl} mL gas @ ${result.headspaceO2Ppm} ppmv) | ${result.totalO2Umol.toFixed(3)} μmol | Quenches up to ${result.catalystPoisonCapacityFromO2Umol.toFixed(3)} μmol (${result.percentPoisonedByO2.toFixed(1)}%) |`,
  );
  lines.push(
    `| **Total Catalyst Poisoned** | **${result.percentCatalystPoisoned.toFixed(1)}%** (${result.catalystPoisonedUmol.toFixed(3)} / ${result.activeCatalystUmol.toFixed(3)} μmol) | Surviving catalyst: **${result.effectiveRemainingCatalystMolPercent.toFixed(3)} mol%** (${result.remainingActiveCatalystUmol.toFixed(3)} μmol) |`,
  );
  lines.push("");

  const sieve = result.sieveRecommendation;
  lines.push("### Molecular Sieve Drying Recommendation");
  if (sieve.dryingRequired) {
    lines.push(
      `- **Recommended Desiccant**: **${sieve.recommendedSieveMassG.toFixed(2)} g** (${sieve.recommendedSieveMassMg.toFixed(0)} mg) of activated **${sieve.recommendedSieveType}** molecular sieves to reach <= ${sieve.targetWaterPpm} ppm H2O (projected post-drying catalyst loss: ${sieve.projectedPercentCatalystPoisonedAfterDrying.toFixed(1)}%).`,
    );
  } else {
    lines.push(
      `- **No Pre-Drying Required**: Solvent moisture (${result.karlFischerWaterPpm} ppm) already meets target (<= ${sieve.targetWaterPpm} ppm).`,
    );
  }
  lines.push(`- **Solvent Note**: ${sieve.dryingNote}`);

  if (result.warnings.length > 0) {
    lines.push("");
    lines.push("### Warnings");
    for (const warning of result.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return lines.join("\n");
}
