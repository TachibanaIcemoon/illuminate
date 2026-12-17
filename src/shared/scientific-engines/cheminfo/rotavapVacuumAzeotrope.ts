/**
 * Clausius-Clapeyron Rotary-Evaporator Vacuum Boiling-Point Calculator,
 * Solvent Miscibility Matrix & Binary / Dean-Stark Water Azeotrope Advisor.
 *
 * Pure deterministic thermodynamic & solution-chemistry engine with zero mocks.
 */

export const GAS_CONSTANT_R_J_PER_MOL_K = 8.31446261815324;
export const KELVIN_OFFSET = 273.15;
export const STANDARD_ATM_MBAR = 1013.25;
export const STANDARD_ATM_TORR = 760;

export type PressureUnit = "mbar" | "Torr" | "mmHg" | "kPa" | "atm" | "bar" | "Pa";

export type BumpOrFoamHazard = "low" | "moderate" | "high";

export type HydrogenBondingClass = "nonpolar" | "polar_aprotic" | "protic";

export interface RotavapSolventEntry {
  readonly id: string;
  readonly name: string;
  readonly formula: string;
  readonly aliases: readonly string[];
  readonly molarMassGPerMol: number;
  readonly densityGPerMlAt20C: number;
  readonly normalBoilingPointC: number;
  /** Mean NIST enthalpy of vaporization across [298 K, T_bp] (kJ/mol) for accurate vacuum integration. */
  readonly deltaHVapKjPerMol: number;
  readonly freezingPointC: number;
  readonly peroxideFormer: boolean;
  readonly bumpOrFoamHazard: BumpOrFoamHazard;
  readonly notes: readonly string[];
}

export interface CustomThermodynamicSolvent {
  readonly name?: string;
  readonly normalBoilingPointC: number;
  /** Optional DeltaH_vap in kJ/mol; if omitted, estimated via Trouton's rule. */
  readonly deltaHVapKjPerMol?: number;
  readonly hydrogenBondingClass?: HydrogenBondingClass;
  readonly referencePressure?: number;
  readonly referencePressureUnit?: PressureUnit;
  readonly freezingPointC?: number;
}

export type SolventSpec = string | CustomThermodynamicSolvent;

export type DeltaHVapSource = "catalog" | "user" | "trouton_estimate";

export interface VacuumBoilingPointInput {
  readonly solvent: SolventSpec;
  readonly pressure: number;
  readonly pressureUnit?: PressureUnit;
}

export interface VacuumBoilingPointResult {
  readonly solventName: string;
  readonly solventId: string | null;
  readonly boilingPointC: number;
  readonly boilingPointK: number;
  readonly boilingPointDepressionC: number;
  readonly targetPressureMbar: number;
  readonly targetPressureTorr: number;
  readonly referenceBoilingPointC: number;
  readonly referencePressureMbar: number;
  readonly deltaHVapKjPerMol: number;
  readonly deltaHVapSource: DeltaHVapSource;
  readonly troutonEntropyJPerMolK: number;
}

export interface RequiredVacuumInput {
  readonly solvent: SolventSpec;
  readonly targetBoilingPointC: number;
}

export interface RequiredVacuumResult {
  readonly solventName: string;
  readonly solventId: string | null;
  readonly targetBoilingPointC: number;
  readonly requiredPressureMbar: number;
  readonly requiredPressureTorr: number;
  readonly requiredPressureKPa: number;
  readonly exceedsAtmospheric: boolean;
  readonly referenceBoilingPointC: number;
  readonly deltaHVapKjPerMol: number;
  readonly deltaHVapSource: DeltaHVapSource;
}

export type PumpVacuumTier =
  | "gentle_diaphragm_gt_100mbar"
  | "standard_diaphragm_10_to_100mbar"
  | "deep_vacuum_lt_10mbar";

export interface RotavapRecommendationInput {
  readonly solvent: SolventSpec;
  /** Default 60 °C per the canonical 20-40-60 rule (pass 40 °C for heat-sensitive substrates). */
  readonly bathTempC?: number;
  /** Temperature gradient DeltaT between bath -> vapor -> chiller (default 20 °C). */
  readonly deltaTempC?: number;
  /** Upper pressure cap in mbar so volatile solvents do not exceed safe rotavap seal pressure (default 850 mbar). */
  readonly maxOperatingPressureMbar?: number;
  /** Optional minimum achievable pump pressure in mbar (e.g. 8 mbar for a 2-stage PTFE diaphragm pump). */
  readonly minPumpVacuumMbar?: number;
}

export interface Rotavap204060Reference {
  readonly bathTempC: number;
  readonly vaporTempC: number;
  readonly chillerTempC: number;
  readonly pressureMbar: number;
  readonly pressureTorr: number;
}

export interface RotavapRecommendationResult {
  readonly rule: "20-40-60";
  readonly solventName: string;
  readonly solventId: string | null;
  readonly bathTempC: number;
  readonly targetVaporTempC: number;
  readonly chillerTempC: number;
  readonly recommendedVacuumMbar: number;
  readonly recommendedVacuumTorr: number;
  readonly adjustedForConstraint: boolean;
  readonly unconstrained204060: Rotavap204060Reference;
  readonly pumpRequirement: PumpVacuumTier;
  readonly condenserFreezingRisk: boolean;
  readonly warnings: readonly string[];
}

export type MiscibilityClassification = "miscible" | "partially_miscible" | "immiscible";

export interface SolventMiscibilityResult {
  readonly solventA: RotavapSolventEntry;
  readonly solventB: RotavapSolventEntry;
  readonly classification: MiscibilityClassification;
  readonly formsTwoPhases: boolean;
  readonly upperLayerSolventId: string | null;
  readonly lowerLayerSolventId: string | null;
  readonly densityDifferenceGPerMl: number;
  readonly emulsionRisk: boolean;
  readonly notes: string;
}

export type AzeotropeBehavior = "minimum_boiling" | "maximum_boiling";

export type DeanStarkTrapType =
  | "standard_top_return"
  | "heavy_solvent_bottom_return"
  | "not_applicable_homogeneous_use_sieves_or_coevaporation";

export interface BinaryAzeotropeComponentShare {
  readonly solvent: RotavapSolventEntry;
  readonly weightPercent: number;
  readonly moleFraction: number;
}

export interface BinaryAzeotropeLookupResult {
  readonly formsAzeotrope: boolean;
  readonly solventA: RotavapSolventEntry;
  readonly solventB: RotavapSolventEntry;
  readonly azeotropeBoilingPointC: number | null;
  readonly behavior: AzeotropeBehavior | null;
  readonly heterogeneous: boolean | null;
  readonly componentA: BinaryAzeotropeComponentShare | null;
  readonly componentB: BinaryAzeotropeComponentShare | null;
  readonly deanStarkTrapType: DeanStarkTrapType | null;
  readonly notes: string;
}

export interface DeanStarkWaterRemovalInput {
  readonly entrainerSolvent: string;
  /** Either specify water mass directly (g), water volume (mL), or reactionScaleMmol + equivalentsWaterFormed. */
  readonly waterToRemoveGrams?: number;
  readonly waterToRemoveMl?: number;
  readonly reactionScaleMmol?: number;
  readonly equivalentsWaterFormed?: number;
  /** Side-arm trap holdup volume in mL (default 10 mL). */
  readonly trapSideArmVolumeMl?: number;
}

export interface DeanStarkWaterRemovalPlan {
  readonly entrainer: RotavapSolventEntry;
  readonly formsWaterAzeotrope: boolean;
  readonly suitableForContinuousDeanStarkTrap: boolean;
  readonly suitableForRotavapCoevaporation: boolean;
  readonly trapType: DeanStarkTrapType | "not_applicable_zeotropic";
  readonly azeotropeBoilingPointC: number | null;
  readonly waterWeightPercentInAzeotrope: number | null;
  readonly entrainerWeightPercentInAzeotrope: number | null;
  readonly waterMoleFractionInAzeotrope: number | null;
  readonly waterMassGrams: number;
  readonly waterVolumeMl: number;
  readonly waterMoles: number;
  /** Total distillate mass (entrainer + water) condensed to carry over all target water in single-pass distillation. */
  readonly singlePassDistillateGrams: number | null;
  /** Entrainer mass co-distilled in single-pass rotavap chasing (g). */
  readonly singlePassEntrainerCoDistilledGrams: number | null;
  /** Entrainer volume co-distilled in single-pass rotavap chasing (mL at 20 °C). */
  readonly singlePassEntrainerCoDistilledMl: number | null;
  /** Recommended initial entrainer overage volume (mL) simply to pre-fill/prime a continuous Dean-Stark trap side-arm. */
  readonly deanStarkTrapPrimeVolumeMl: number | null;
  readonly warnings: readonly string[];
  readonly recommendation: string;
}

const PRESSURE_TO_MBAR_FACTOR: Readonly<Record<PressureUnit, number>> = {
  Pa: 0.01,
  mbar: 1,
  kPa: 10,
  bar: 1000,
  atm: STANDARD_ATM_MBAR,
  Torr: STANDARD_ATM_MBAR / STANDARD_ATM_TORR,
  mmHg: STANDARD_ATM_MBAR / STANDARD_ATM_TORR,
};

/**
 * Converts a positive pressure value between laboratory vacuum/pressure units.
 */
export function convertPressure(
  value: number,
  fromUnit: PressureUnit,
  toUnit: PressureUnit
): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`Pressure must be a finite positive number; received ${value}.`);
  }
  const inMbar = value * PRESSURE_TO_MBAR_FACTOR[fromUnit];
  return inMbar / PRESSURE_TO_MBAR_FACTOR[toUnit];
}

export const ROTAVAP_SOLVENT_CATALOG: readonly RotavapSolventEntry[] = [
  {
    id: "water",
    name: "Water",
    formula: "H2O",
    aliases: ["h2o", "deionized water", "aqueous", "distilled water"],
    molarMassGPerMol: 18.015,
    densityGPerMlAt20C: 0.9982,
    normalBoilingPointC: 100.0,
    deltaHVapKjPerMol: 42.32,
    freezingPointC: 0.0,
    peroxideFormer: false,
    bumpOrFoamHazard: "high",
    notes: ["High latent heat of vaporization and prone to sudden bumping on rotavap."],
  },
  {
    id: "acetone",
    name: "Acetone",
    formula: "C3H6O",
    aliases: ["propanone", "2-propanone", "me2co"],
    molarMassGPerMol: 58.08,
    densityGPerMlAt20C: 0.791,
    normalBoilingPointC: 56.1,
    deltaHVapKjPerMol: 30.2,
    freezingPointC: -94.7,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Volatile ketone; avoid acid/base condensation reactions during concentration."],
  },
  {
    id: "dichloromethane",
    name: "Dichloromethane",
    formula: "CH2Cl2",
    aliases: ["dcm", "ch2cl2", "methylene chloride"],
    molarMassGPerMol: 84.933,
    densityGPerMlAt20C: 1.326,
    normalBoilingPointC: 39.6,
    deltaHVapKjPerMol: 28.5,
    freezingPointC: -96.7,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Halogenated, denser than water; use gentle vacuum (~450-550 mbar at 40 °C bath) to prevent cold-trap loss."],
  },
  {
    id: "chloroform",
    name: "Chloroform",
    formula: "CHCl3",
    aliases: ["chcl3", "trichloromethane"],
    molarMassGPerMol: 119.378,
    densityGPerMlAt20C: 1.489,
    normalBoilingPointC: 61.2,
    deltaHVapKjPerMol: 30.3,
    freezingPointC: -63.5,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Halogenated, denser than water; forms maximum-boiling azeotrope with acetone."],
  },
  {
    id: "1_2_dichloroethane",
    name: "1,2-Dichloroethane",
    formula: "C2H4Cl2",
    aliases: ["dce", "ethylene dichloride", "1,2-dce"],
    molarMassGPerMol: 98.959,
    densityGPerMlAt20C: 1.253,
    normalBoilingPointC: 83.5,
    deltaHVapKjPerMol: 33.6,
    freezingPointC: -35.7,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Toxic chlorinated solvent, denser than water."],
  },
  {
    id: "ethyl_acetate",
    name: "Ethyl acetate",
    formula: "C4H8O2",
    aliases: ["etoac", "ea", "etac", "ethyl ethanoate"],
    molarMassGPerMol: 88.106,
    densityGPerMlAt20C: 0.902,
    normalBoilingPointC: 77.1,
    deltaHVapKjPerMol: 33.8,
    freezingPointC: -83.6,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Standard green extraction and chromatography solvent."],
  },
  {
    id: "pentane",
    name: "n-Pentane",
    formula: "C5H12",
    aliases: ["n-pentane", "c5h12"],
    molarMassGPerMol: 72.151,
    densityGPerMlAt20C: 0.626,
    normalBoilingPointC: 36.1,
    deltaHVapKjPerMol: 26.2,
    freezingPointC: -129.8,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Extremely volatile alkane; chill condenser <= 0 °C to prevent pump vapor breakthrough."],
  },
  {
    id: "hexane",
    name: "n-Hexane",
    formula: "C6H14",
    aliases: ["n-hexane", "hexanes", "c6h14"],
    molarMassGPerMol: 86.178,
    densityGPerMlAt20C: 0.659,
    normalBoilingPointC: 68.7,
    deltaHVapKjPerMol: 30.2,
    freezingPointC: -95.3,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Neurotoxic peripheral metabolite (2,5-hexanedione); consider heptane substitute."],
  },
  {
    id: "heptane",
    name: "n-Heptane",
    formula: "C7H16",
    aliases: ["n-heptane", "c7h16"],
    molarMassGPerMol: 100.205,
    densityGPerMlAt20C: 0.684,
    normalBoilingPointC: 98.4,
    deltaHVapKjPerMol: 34.2,
    freezingPointC: -90.6,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Safer non-neurotoxic alkane replacement for n-hexane."],
  },
  {
    id: "cyclohexane",
    name: "Cyclohexane",
    formula: "C6H12",
    aliases: ["cyh", "c6h12"],
    molarMassGPerMol: 84.162,
    densityGPerMlAt20C: 0.779,
    normalBoilingPointC: 80.7,
    deltaHVapKjPerMol: 31.5,
    freezingPointC: 6.5,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Freezes at +6.5 °C; keep condenser >= 8-10 °C to avoid solidifying on cooling coils."],
  },
  {
    id: "diethyl_ether",
    name: "Diethyl ether",
    formula: "C4H10O",
    aliases: ["et2o", "ether", "ethoxyethane", "dee"],
    molarMassGPerMol: 74.123,
    densityGPerMlAt20C: 0.713,
    normalBoilingPointC: 34.6,
    deltaHVapKjPerMol: 26.8,
    freezingPointC: -116.3,
    peroxideFormer: true,
    bumpOrFoamHazard: "moderate",
    notes: ["Peroxide former and extreme flammability hazard; test for peroxides before concentrating."],
  },
  {
    id: "methyl_tert_butyl_ether",
    name: "Methyl tert-butyl ether",
    formula: "C5H12O",
    aliases: ["mtbe", "tbme", "tert-butyl methyl ether"],
    molarMassGPerMol: 88.15,
    densityGPerMlAt20C: 0.74,
    normalBoilingPointC: 55.2,
    deltaHVapKjPerMol: 29.0,
    freezingPointC: -108.6,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Peroxide-resistant ether replacement for diethyl ether in extractions and workups."],
  },
  {
    id: "tetrahydrofuran",
    name: "Tetrahydrofuran",
    formula: "C4H8O",
    aliases: ["thf", "oxolane"],
    molarMassGPerMol: 72.107,
    densityGPerMlAt20C: 0.889,
    normalBoilingPointC: 66.0,
    deltaHVapKjPerMol: 30.9,
    freezingPointC: -108.4,
    peroxideFormer: true,
    bumpOrFoamHazard: "low",
    notes: ["Peroxide former; never evaporate unstabilized THF to complete dryness without peroxide check."],
  },
  {
    id: "2_methyltetrahydrofuran",
    name: "2-Methyltetrahydrofuran",
    formula: "C5H10O",
    aliases: ["2-methf", "methf", "2-methyl-thf"],
    molarMassGPerMol: 86.134,
    densityGPerMlAt20C: 0.854,
    normalBoilingPointC: 80.2,
    deltaHVapKjPerMol: 32.3,
    freezingPointC: -136.0,
    peroxideFormer: true,
    bumpOrFoamHazard: "low",
    notes: ["Bio-derived ether immiscible with water; test for peroxides prior to concentration."],
  },
  {
    id: "1_4_dioxane",
    name: "1,4-Dioxane",
    formula: "C4H8O2",
    aliases: ["dioxane", "1,4-dioxane", "p-dioxane"],
    molarMassGPerMol: 88.106,
    densityGPerMlAt20C: 1.033,
    normalBoilingPointC: 101.1,
    deltaHVapKjPerMol: 36.4,
    freezingPointC: 11.8,
    peroxideFormer: true,
    bumpOrFoamHazard: "moderate",
    notes: ["Freezes at +11.8 °C and forms explosive peroxides; keep chiller >= 14 °C."],
  },
  {
    id: "methanol",
    name: "Methanol",
    formula: "CH4O",
    aliases: ["meoh", "ch3oh", "methyl alcohol"],
    molarMassGPerMol: 32.042,
    densityGPerMlAt20C: 0.792,
    normalBoilingPointC: 64.7,
    deltaHVapKjPerMol: 36.3,
    freezingPointC: -97.6,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Zeotropic with water at 1 atm; forms low-boiling azeotropes with DCM, CHCl3, EtOAc, and toluene."],
  },
  {
    id: "ethanol",
    name: "Ethanol",
    formula: "C2H6O",
    aliases: ["etoh", "ch3ch2oh", "ethyl alcohol"],
    molarMassGPerMol: 46.069,
    densityGPerMlAt20C: 0.789,
    normalBoilingPointC: 78.4,
    deltaHVapKjPerMol: 40.5,
    freezingPointC: -114.1,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["Forms 95.6 wt% ethanol / 4.4 wt% water minimum-boiling homogeneous azeotrope."],
  },
  {
    id: "isopropanol",
    name: "Isopropanol",
    formula: "C3H8O",
    aliases: ["iproh", "ipa", "2-propanol", "isopropyl alcohol"],
    molarMassGPerMol: 60.096,
    densityGPerMlAt20C: 0.786,
    normalBoilingPointC: 82.3,
    deltaHVapKjPerMol: 42.6,
    freezingPointC: -89.5,
    peroxideFormer: true,
    bumpOrFoamHazard: "moderate",
    notes: ["Effective rotavap water-chaser (12.2 wt% water azeotrope); secondary alcohol can form peroxides on long storage."],
  },
  {
    id: "1_butanol",
    name: "1-Butanol",
    formula: "C4H10O",
    aliases: ["n-butanol", "n-buoh", "buoh", "butan-1-ol"],
    molarMassGPerMol: 74.123,
    densityGPerMlAt20C: 0.81,
    normalBoilingPointC: 117.7,
    deltaHVapKjPerMol: 47.8,
    freezingPointC: -89.8,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Partially miscible with water; high-capacity heterogeneous water azeotrope (42.5 wt% H2O)."],
  },
  {
    id: "tert_butanol",
    name: "tert-Butanol",
    formula: "C4H10O",
    aliases: ["t-buoh", "tbuoh", "tert-butyl alcohol", "2-methyl-2-propanol"],
    molarMassGPerMol: 74.123,
    densityGPerMlAt20C: 0.781,
    normalBoilingPointC: 82.4,
    deltaHVapKjPerMol: 42.8,
    freezingPointC: 25.5,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Freezes above room temperature (+25.5 °C); useful for lyophilization, blocks chilled rotavap condensers!"],
  },
  {
    id: "acetonitrile",
    name: "Acetonitrile",
    formula: "C2H3N",
    aliases: ["mecn", "acn", "ch3cn"],
    molarMassGPerMol: 41.053,
    densityGPerMlAt20C: 0.786,
    normalBoilingPointC: 81.6,
    deltaHVapKjPerMol: 31.5,
    freezingPointC: -43.8,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Immiscible with hexane/heptane; premier homogeneous rotavap azeotropic drying solvent (16.3 wt% H2O)."],
  },
  {
    id: "toluene",
    name: "Toluene",
    formula: "C7H8",
    aliases: ["phme", "methylbenzene", "toluol"],
    molarMassGPerMol: 92.141,
    densityGPerMlAt20C: 0.867,
    normalBoilingPointC: 110.6,
    deltaHVapKjPerMol: 35.6,
    freezingPointC: -95.0,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Workhorse Dean-Stark water removal solvent (20.2 wt% H2O at 84.1 °C) and rotavap chaser for AcOH/pyridine."],
  },
  {
    id: "benzene",
    name: "Benzene",
    formula: "C6H6",
    aliases: ["phh", "c6h6"],
    molarMassGPerMol: 78.114,
    densityGPerMlAt20C: 0.879,
    normalBoilingPointC: 80.1,
    deltaHVapKjPerMol: 32.3,
    freezingPointC: 5.5,
    peroxideFormer: false,
    bumpOrFoamHazard: "low",
    notes: ["IARC Group 1 carcinogen and freezes at +5.5 °C; replace with cyclohexane or toluene whenever possible."],
  },
  {
    id: "xylenes",
    name: "p-Xylene",
    formula: "C8H10",
    aliases: ["xylene", "p-xylene", "dimethylbenzene"],
    molarMassGPerMol: 106.168,
    densityGPerMlAt20C: 0.861,
    normalBoilingPointC: 138.4,
    deltaHVapKjPerMol: 39.0,
    freezingPointC: 13.3,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["High-temperature Dean-Stark entrainer (32.0 wt% H2O at 92.6 °C); p-xylene isomer freezes at +13.3 °C."],
  },
  {
    id: "dimethylformamide",
    name: "N,N-Dimethylformamide",
    formula: "C3H7NO",
    aliases: ["dmf", "n,n-dmf"],
    molarMassGPerMol: 73.095,
    densityGPerMlAt20C: 0.944,
    normalBoilingPointC: 153.0,
    deltaHVapKjPerMol: 44.4,
    freezingPointC: -60.4,
    peroxideFormer: false,
    bumpOrFoamHazard: "high",
    notes: ["High-boiling polar aprotic (~11 mbar for 40 °C vapor); immiscible with hexane/heptane."],
  },
  {
    id: "dimethyl_sulfoxide",
    name: "Dimethyl sulfoxide",
    formula: "C2H6OS",
    aliases: ["dmso", "me2so"],
    molarMassGPerMol: 78.133,
    densityGPerMlAt20C: 1.1,
    normalBoilingPointC: 189.0,
    deltaHVapKjPerMol: 48.0,
    freezingPointC: 18.5,
    peroxideFormer: false,
    bumpOrFoamHazard: "high",
    notes: ["Ultra-high-boiling (~2.6 mbar at 40 °C) and freezes at +18.5 °C; prefers lyophilization or aqueous workup."],
  },
  {
    id: "n_methyl_2_pyrrolidone",
    name: "N-Methyl-2-pyrrolidone",
    formula: "C5H9NO",
    aliases: ["nmp", "1-methyl-2-pyrrolidinone"],
    molarMassGPerMol: 99.133,
    densityGPerMlAt20C: 1.028,
    normalBoilingPointC: 202.0,
    deltaHVapKjPerMol: 49.0,
    freezingPointC: -24.2,
    peroxideFormer: false,
    bumpOrFoamHazard: "high",
    notes: ["Ultra-high-boiling polar aprotic (~1.5 mbar at 40 °C); requires deep vacuum or aqueous extraction."],
  },
  {
    id: "acetic_acid",
    name: "Acetic acid",
    formula: "C2H4O2",
    aliases: ["acoh", "hoac", "glacial acetic acid", "ethanoic acid"],
    molarMassGPerMol: 60.052,
    densityGPerMlAt20C: 1.049,
    normalBoilingPointC: 117.9,
    deltaHVapKjPerMol: 39.8,
    freezingPointC: 16.6,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Freezes at +16.6 °C; easily chased off on rotavap via azeotrope with toluene or n-heptane."],
  },
  {
    id: "pyridine",
    name: "Pyridine",
    formula: "C5H5N",
    aliases: ["pyr", "py", "c5h5n"],
    molarMassGPerMol: 79.101,
    densityGPerMlAt20C: 0.982,
    normalBoilingPointC: 115.2,
    deltaHVapKjPerMol: 37.8,
    freezingPointC: -41.6,
    peroxideFormer: false,
    bumpOrFoamHazard: "moderate",
    notes: ["Chased off on rotavap with toluene (110.1 °C azeotrope) or forms 41.3 wt% H2O homogeneous azeotrope."],
  },
];

function normalizeToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function stripPunctuation(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

const SOLVENT_LOOKUP_MAP: ReadonlyMap<string, RotavapSolventEntry> = (() => {
  const map = new Map<string, RotavapSolventEntry>();
  for (const entry of ROTAVAP_SOLVENT_CATALOG) {
    map.set(entry.id, entry);
    map.set(normalizeToken(entry.name), entry);
    map.set(stripPunctuation(entry.name), entry);
    map.set(stripPunctuation(entry.id), entry);
    for (const alias of entry.aliases) {
      map.set(alias.trim().toLowerCase(), entry);
      map.set(normalizeToken(alias), entry);
      map.set(stripPunctuation(alias), entry);
    }
  }
  return map;
})();

/**
 * Looks up a catalog solvent by canonical ID, IUPAC/common name, or bench abbreviation (e.g. "EtOAc", "DCM", "THF").
 */
export function findRotavapSolvent(query: string): RotavapSolventEntry | undefined {
  const trimmed = query.trim().toLowerCase();
  return (
    SOLVENT_LOOKUP_MAP.get(trimmed) ??
    SOLVENT_LOOKUP_MAP.get(normalizeToken(trimmed)) ??
    SOLVENT_LOOKUP_MAP.get(stripPunctuation(trimmed))
  );
}

/**
 * Looks up a catalog solvent or throws a descriptive error if unknown.
 */
export function getRotavapSolventOrThrow(query: string): RotavapSolventEntry {
  const match = findRotavapSolvent(query);
  if (!match) {
    const sampleIds = ROTAVAP_SOLVENT_CATALOG.slice(0, 10)
      .map((s) => s.id)
      .join(", ");
    throw new Error(
      `Unknown solvent "${query}". Supported catalog solvents include: ${sampleIds}, ...`
    );
  }
  return match;
}

interface ResolvedThermodynamics {
  readonly solventName: string;
  readonly solventId: string | null;
  readonly catalogEntry: RotavapSolventEntry | null;
  readonly referenceBoilingPointC: number;
  readonly referenceBoilingPointK: number;
  readonly referencePressureMbar: number;
  readonly deltaHVapKjPerMol: number;
  readonly deltaHVapSource: DeltaHVapSource;
  readonly freezingPointC: number | null;
}

function estimateTroutonDeltaHVapKjPerMol(
  boilingPointK: number,
  hBondClass: HydrogenBondingClass = "polar_aprotic"
): number {
  const troutonEntropyJPerMolK =
    hBondClass === "protic" ? 109.0 : hBondClass === "nonpolar" ? 85.0 : 88.0;
  return (troutonEntropyJPerMolK * boilingPointK) / 1000;
}

function resolveThermodynamics(spec: SolventSpec): ResolvedThermodynamics {
  if (typeof spec === "string") {
    const entry = getRotavapSolventOrThrow(spec);
    const refBpK = entry.normalBoilingPointC + KELVIN_OFFSET;
    return {
      solventName: entry.name,
      solventId: entry.id,
      catalogEntry: entry,
      referenceBoilingPointC: entry.normalBoilingPointC,
      referenceBoilingPointK: refBpK,
      referencePressureMbar: STANDARD_ATM_MBAR,
      deltaHVapKjPerMol: entry.deltaHVapKjPerMol,
      deltaHVapSource: "catalog",
      freezingPointC: entry.freezingPointC,
    };
  }

  if (!Number.isFinite(spec.normalBoilingPointC)) {
    throw new RangeError("normalBoilingPointC must be a finite number.");
  }
  const refBpK = spec.normalBoilingPointC + KELVIN_OFFSET;
  if (refBpK <= 0) {
    throw new RangeError(
      `normalBoilingPointC (${spec.normalBoilingPointC} °C) must exceed absolute zero (-273.15 °C).`
    );
  }

  const refPressureUnit = spec.referencePressureUnit ?? "atm";
  const refPressureRaw = spec.referencePressure ?? (refPressureUnit === "atm" ? 1 : STANDARD_ATM_MBAR);
  const referencePressureMbar = convertPressure(refPressureRaw, refPressureUnit, "mbar");

  let deltaHVapKjPerMol: number;
  let deltaHVapSource: DeltaHVapSource;
  if (spec.deltaHVapKjPerMol !== undefined) {
    if (!Number.isFinite(spec.deltaHVapKjPerMol) || spec.deltaHVapKjPerMol <= 0) {
      throw new RangeError(
        `deltaHVapKjPerMol must be a finite positive number; received ${spec.deltaHVapKjPerMol}.`
      );
    }
    deltaHVapKjPerMol = spec.deltaHVapKjPerMol;
    deltaHVapSource = "user";
  } else {
    deltaHVapKjPerMol = estimateTroutonDeltaHVapKjPerMol(refBpK, spec.hydrogenBondingClass);
    deltaHVapSource = "trouton_estimate";
  }

  return {
    solventName: spec.name?.trim() || "Custom solvent",
    solventId: null,
    catalogEntry: null,
    referenceBoilingPointC: spec.normalBoilingPointC,
    referenceBoilingPointK: refBpK,
    referencePressureMbar,
    deltaHVapKjPerMol,
    deltaHVapSource,
    freezingPointC: spec.freezingPointC ?? null,
  };
}

/**
 * Computes boiling point at arbitrary vacuum/pressure via integrated Clausius-Clapeyron:
 *   1 / T2 = 1 / T1 - (R / DeltaH_vap) * ln(P2 / P1)
 */
export function calculateVacuumBoilingPoint(
  input: VacuumBoilingPointInput
): VacuumBoilingPointResult {
  const thermo = resolveThermodynamics(input.solvent);
  const unit = input.pressureUnit ?? "mbar";
  const targetPressureMbar = convertPressure(input.pressure, unit, "mbar");
  const targetPressureTorr = convertPressure(targetPressureMbar, "mbar", "Torr");

  const deltaHVapJPerMol = thermo.deltaHVapKjPerMol * 1000;
  const invT2 =
    1 / thermo.referenceBoilingPointK -
    (GAS_CONSTANT_R_J_PER_MOL_K / deltaHVapJPerMol) *
      Math.log(targetPressureMbar / thermo.referencePressureMbar);

  if (invT2 <= 0) {
    throw new RangeError(
      `Unphysical target pressure (${targetPressureMbar} mbar) produces non-positive inverse temperature in Clausius-Clapeyron.`
    );
  }

  const boilingPointK = 1 / invT2;
  const boilingPointC = boilingPointK - KELVIN_OFFSET;
  const boilingPointDepressionC = thermo.referenceBoilingPointC - boilingPointC;
  const troutonEntropyJPerMolK = deltaHVapJPerMol / thermo.referenceBoilingPointK;

  return {
    solventName: thermo.solventName,
    solventId: thermo.solventId,
    boilingPointC,
    boilingPointK,
    boilingPointDepressionC,
    targetPressureMbar,
    targetPressureTorr,
    referenceBoilingPointC: thermo.referenceBoilingPointC,
    referencePressureMbar: thermo.referencePressureMbar,
    deltaHVapKjPerMol: thermo.deltaHVapKjPerMol,
    deltaHVapSource: thermo.deltaHVapSource,
    troutonEntropyJPerMolK,
  };
}

/**
 * Inverse Clausius-Clapeyron: computes vacuum pressure required to boil a solvent at targetBoilingPointC:
 *   P2 = P1 * exp(-(DeltaH_vap / R) * (1 / T2 - 1 / T1))
 */
export function calculateRequiredVacuumForBoilingPoint(
  input: RequiredVacuumInput
): RequiredVacuumResult {
  const thermo = resolveThermodynamics(input.solvent);
  if (!Number.isFinite(input.targetBoilingPointC)) {
    throw new RangeError("targetBoilingPointC must be a finite number.");
  }
  const targetK = input.targetBoilingPointC + KELVIN_OFFSET;
  if (targetK <= 0) {
    throw new RangeError(
      `targetBoilingPointC (${input.targetBoilingPointC} °C) must exceed absolute zero (-273.15 °C).`
    );
  }

  const deltaHVapJPerMol = thermo.deltaHVapKjPerMol * 1000;
  const exponent =
    -(deltaHVapJPerMol / GAS_CONSTANT_R_J_PER_MOL_K) *
    (1 / targetK - 1 / thermo.referenceBoilingPointK);
  const requiredPressureMbar = thermo.referencePressureMbar * Math.exp(exponent);
  const requiredPressureTorr = convertPressure(requiredPressureMbar, "mbar", "Torr");
  const requiredPressureKPa = convertPressure(requiredPressureMbar, "mbar", "kPa");

  return {
    solventName: thermo.solventName,
    solventId: thermo.solventId,
    targetBoilingPointC: input.targetBoilingPointC,
    requiredPressureMbar,
    requiredPressureTorr,
    requiredPressureKPa,
    exceedsAtmospheric: requiredPressureMbar > STANDARD_ATM_MBAR,
    referenceBoilingPointC: thermo.referenceBoilingPointC,
    deltaHVapKjPerMol: thermo.deltaHVapKjPerMol,
    deltaHVapSource: thermo.deltaHVapSource,
  };
}

function classifyPumpTier(pressureMbar: number): PumpVacuumTier {
  if (pressureMbar > 100) {
    return "gentle_diaphragm_gt_100mbar";
  }
  if (pressureMbar >= 10) {
    return "standard_diaphragm_10_to_100mbar";
  }
  return "deep_vacuum_lt_10mbar";
}

/**
 * Recommends rotary-evaporator bath, vapor, chiller, and vacuum controller settings
 * following the 20-40-60 (Delta-20) rule with physical safety clamping for low-boiling,
 * ultra-high-boiling, peroxide-forming, and high-freezing-point solvents.
 */
export function recommendRotavapSettings(
  input: RotavapRecommendationInput
): RotavapRecommendationResult {
  const thermo = resolveThermodynamics(input.solvent);
  const requestedBathC = input.bathTempC ?? 60;
  const deltaT = input.deltaTempC ?? 20;
  const maxOperatingPressureMbar = input.maxOperatingPressureMbar ?? 850;

  if (!Number.isFinite(requestedBathC) || !Number.isFinite(deltaT) || deltaT <= 0) {
    throw new RangeError("bathTempC must be finite and deltaTempC must be finite and > 0.");
  }
  if (!Number.isFinite(maxOperatingPressureMbar) || maxOperatingPressureMbar <= 0) {
    throw new RangeError("maxOperatingPressureMbar must be finite and > 0.");
  }
  if (
    input.minPumpVacuumMbar !== undefined &&
    (!Number.isFinite(input.minPumpVacuumMbar) || input.minPumpVacuumMbar <= 0)
  ) {
    throw new RangeError("minPumpVacuumMbar must be finite and > 0 when specified.");
  }

  // Always compute canonical unconstrained 20-40-60 reference (Chiller 20 °C, Vapor 40 °C, Bath 60 °C)
  const canonical40Req = calculateRequiredVacuumForBoilingPoint({
    solvent: input.solvent,
    targetBoilingPointC: 40,
  });
  const unconstrained204060: Rotavap204060Reference = {
    bathTempC: 60,
    vaporTempC: 40,
    chillerTempC: 20,
    pressureMbar: canonical40Req.requiredPressureMbar,
    pressureTorr: canonical40Req.requiredPressureTorr,
  };

  let targetVaporTempC = requestedBathC - deltaT;
  let bathTempC = requestedBathC;
  let chillerTempC = targetVaporTempC - deltaT;
  let adjustedForConstraint = false;
  const warnings: string[] = [];

  const req = calculateRequiredVacuumForBoilingPoint({
    solvent: input.solvent,
    targetBoilingPointC: targetVaporTempC,
  });
  let recommendedVacuumMbar = req.requiredPressureMbar;

  // 1. Low-boiling volatile solvent check: clamp pressure <= maxOperatingPressureMbar
  if (recommendedVacuumMbar > maxOperatingPressureMbar) {
    adjustedForConstraint = true;
    // Try shifting down to 20 °C vapor (40 °C bath, 0 °C chiller) first if still below maxOperatingPressureMbar
    const at20Vapor = calculateRequiredVacuumForBoilingPoint({
      solvent: input.solvent,
      targetBoilingPointC: 20,
    });
    if (at20Vapor.requiredPressureMbar <= maxOperatingPressureMbar) {
      targetVaporTempC = 20;
      bathTempC = 20 + deltaT;
      chillerTempC = 20 - deltaT;
      recommendedVacuumMbar = at20Vapor.requiredPressureMbar;
    } else {
      const clampedBp = calculateVacuumBoilingPoint({
        solvent: input.solvent,
        pressure: maxOperatingPressureMbar,
        pressureUnit: "mbar",
      });
      targetVaporTempC = clampedBp.boilingPointC;
      bathTempC = targetVaporTempC + deltaT;
      chillerTempC = targetVaporTempC - deltaT;
      recommendedVacuumMbar = maxOperatingPressureMbar;
    }
    warnings.push(
      `Low-boiling solvent (1 atm bp ${thermo.referenceBoilingPointC.toFixed(1)} °C): lowered bath/vapor setpoint to keep vacuum <= ${maxOperatingPressureMbar} mbar.`
    );
  }

  // 2. Minimum achievable pump vacuum constraint (for high-boilers like DMF/DMSO/NMP)
  if (input.minPumpVacuumMbar !== undefined && recommendedVacuumMbar < input.minPumpVacuumMbar) {
    adjustedForConstraint = true;
    const floorBp = calculateVacuumBoilingPoint({
      solvent: input.solvent,
      pressure: input.minPumpVacuumMbar,
      pressureUnit: "mbar",
    });
    recommendedVacuumMbar = input.minPumpVacuumMbar;
    targetVaporTempC = floorBp.boilingPointC;
    bathTempC = targetVaporTempC + deltaT;
    chillerTempC = targetVaporTempC - deltaT;
    warnings.push(
      `Required vacuum (${req.requiredPressureMbar.toFixed(1)} mbar) is below pump floor (${input.minPumpVacuumMbar} mbar); raised bath to ${bathTempC.toFixed(1)} °C.`
    );
  }

  // 3. Condenser freezing-point hazard check (e.g. t-BuOH +25.5 °C, DMSO +18.5 °C, AcOH +16.6 °C, dioxane +11.8 °C, cyclohexane +6.5 °C)
  let condenserFreezingRisk = false;
  if (thermo.freezingPointC !== null && chillerTempC <= thermo.freezingPointC + 2) {
    condenserFreezingRisk = true;
    const safeChillerC = Math.ceil(thermo.freezingPointC + 3);
    warnings.push(
      `Condenser freezing hazard: ${thermo.solventName} freezes at ${thermo.freezingPointC.toFixed(1)} °C; raised chiller setpoint from ${chillerTempC.toFixed(1)} °C to ${safeChillerC.toFixed(1)} °C.`
    );
    chillerTempC = safeChillerC;
    adjustedForConstraint = true;
  }

  // 4. Chemical hazard advisories from catalog
  if (thermo.catalogEntry) {
    if (thermo.catalogEntry.peroxideFormer) {
      warnings.push(
        `Peroxide hazard: ${thermo.solventName} can form explosive peroxides; verify negative peroxide test and never concentrate to dry residue.`
      );
    }
    if (thermo.catalogEntry.bumpOrFoamHazard === "high") {
      warnings.push(
        `High bumping/foaming tendency: ramp vacuum gradually and use high flask rotation speed (180-250 rpm) or splash trap.`
      );
    }
  }

  const recommendedVacuumTorr = convertPressure(recommendedVacuumMbar, "mbar", "Torr");

  return {
    rule: "20-40-60",
    solventName: thermo.solventName,
    solventId: thermo.solventId,
    bathTempC,
    targetVaporTempC,
    chillerTempC,
    recommendedVacuumMbar,
    recommendedVacuumTorr,
    adjustedForConstraint,
    unconstrained204060,
    pumpRequirement: classifyPumpTier(recommendedVacuumMbar),
    condenserFreezingRisk,
    warnings,
  };
}

// ============================================================================
// Solvent-Pair Miscibility Matrix (20-25 °C, 1 atm, 1:1 v/v phase behavior)
// ============================================================================

function makePairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

interface MiscibilityOverride {
  readonly classification: MiscibilityClassification;
  readonly notes: string;
}

const ALIPHATIC_ALKANES = ["pentane", "hexane", "heptane", "cyclohexane"] as const;

const MISCIBILITY_OVERRIDES: ReadonlyMap<string, MiscibilityOverride> = (() => {
  const map = new Map<string, MiscibilityOverride>();
  const add = (
    a: string,
    b: string,
    classification: MiscibilityClassification,
    notes: string
  ): void => {
    map.set(makePairKey(a, b), { classification, notes });
  };

  // Water immiscible / partially miscible organic pairs (all unlisted water pairs in catalog are miscible)
  const waterImmiscible: ReadonlyArray<readonly [string, string]> = [
    ["pentane", "Hydrophobic alkane; clean biphasic separation with upper alkane phase."],
    ["hexane", "Hydrophobic alkane; clean biphasic separation with upper alkane phase."],
    ["heptane", "Hydrophobic alkane; clean biphasic separation with upper alkane phase."],
    ["cyclohexane", "Hydrophobic cycloalkane; clean biphasic separation with upper organic phase."],
    ["toluene", "Aromatic hydrocarbon; immiscible with water (~0.05 wt% mutual solubility) and ideal for Dean-Stark."],
    ["benzene", "Aromatic hydrocarbon; immiscible with water."],
    ["xylenes", "Aromatic hydrocarbon; immiscible with water and ideal for high-temp Dean-Stark."],
    ["dichloromethane", "Halogenated organic phase settles as the dense lower layer beneath water."],
    ["chloroform", "Halogenated organic phase settles as the dense lower layer beneath water."],
    ["1_2_dichloroethane", "Halogenated organic phase settles as the dense lower layer beneath water."],
    ["ethyl_acetate", "Standard aqueous extraction solvent (~8.3 g/100 mL soluble in water; ~3.3 wt% water in EtOAc)."],
    ["diethyl_ether", "Classic extraction ether (~6.9 g/100 mL soluble in water; ~1.3 wt% water in Et2O)."],
    ["methyl_tert_butyl_ether", "Low aqueous solubility (~4.8 g/100 mL in water; ~1.4 wt% water in MTBE)."],
    ["2_methyltetrahydrofuran", "Green water-immiscible THF substitute (~14 g/100 mL in water; ~4.4 wt% water in 2-MeTHF)."],
  ];
  for (const [orgId, note] of waterImmiscible) {
    add("water", orgId, "immiscible", note);
  }
  add(
    "water",
    "1_butanol",
    "partially_miscible",
    "Forms two liquid layers at 1:1 v/v (7.7 g/100 mL 1-BuOH in water; ~20 wt% water in upper 1-BuOH phase)."
  );

  // Non-aqueous biphasic extraction pairs (alkanes vs polar organic solvents at 20 °C)
  for (const alkane of ALIPHATIC_ALKANES) {
    add(
      alkane,
      "acetonitrile",
      "immiscible",
      "Classic non-aqueous biphasic partitioning pair (upper alkane / lower MeCN) for defatting polar extracts."
    );
    add(
      alkane,
      "dimethylformamide",
      "immiscible",
      "Non-aqueous biphasic pair at 20 °C (upper alkane / lower DMF)."
    );
    add(
      alkane,
      "dimethyl_sulfoxide",
      "immiscible",
      "Strongly immiscible non-aqueous biphasic pair (upper alkane / lower DMSO)."
    );
  }

  // Methanol + alkanes: hexane, heptane, cyclohexane have UCST > 33 °C (biphasic at 20 °C); pentane UCST ~14.8 °C
  add(
    "hexane",
    "methanol",
    "immiscible",
    "Immiscible at 20 °C (upper critical solution temperature ~34-43 °C); useful for non-aqueous partitioning."
  );
  add(
    "heptane",
    "methanol",
    "immiscible",
    "Immiscible at 20 °C (UCST ~51 °C); clean upper heptane / lower methanol phase split."
  );
  add(
    "cyclohexane",
    "methanol",
    "immiscible",
    "Immiscible at 20 °C (UCST ~45.6 °C); forms upper cyclohexane and lower methanol layers."
  );
  add(
    "pentane",
    "methanol",
    "partially_miscible",
    "Near critical solution temperature (UCST ~14.8 °C); miscible above 15 °C when anhydrous, splits on cooling or trace moisture."
  );

  // NMP + linear alkanes
  add("pentane", "n_methyl_2_pyrrolidone", "immiscible", "Biphasic at 20 °C (upper pentane / lower NMP).");
  add("hexane", "n_methyl_2_pyrrolidone", "immiscible", "Biphasic at 20 °C (upper hexane / lower NMP; used in aromatic/aliphatic separation).");
  add("heptane", "n_methyl_2_pyrrolidone", "immiscible", "Biphasic at 20 °C (upper heptane / lower NMP).");
  add(
    "cyclohexane",
    "n_methyl_2_pyrrolidone",
    "partially_miscible",
    "Partially miscible near room temperature; forms two phases across mid-composition range."
  );

  // Diethyl ether + DMSO limited miscibility
  add(
    "diethyl_ether",
    "dimethyl_sulfoxide",
    "partially_miscible",
    "Partially miscible at 20 °C; separates into two liquid layers around equovolume mixtures."
  );

  return map;
})();

/**
 * Evaluates liquid-liquid miscibility of any two catalog solvents at 20 °C,
 * predicting biphasic separation, top/bottom layer ordering by density, and emulsion risk.
 */
export function lookupSolventMiscibility(
  solventAQuery: string,
  solventBQuery: string
): SolventMiscibilityResult {
  const solventA = getRotavapSolventOrThrow(solventAQuery);
  const solventB = getRotavapSolventOrThrow(solventBQuery);
  const densityDifferenceGPerMl = Math.abs(
    solventA.densityGPerMlAt20C - solventB.densityGPerMlAt20C
  );

  if (solventA.id === solventB.id) {
    return {
      solventA,
      solventB,
      classification: "miscible",
      formsTwoPhases: false,
      upperLayerSolventId: null,
      lowerLayerSolventId: null,
      densityDifferenceGPerMl: 0,
      emulsionRisk: false,
      notes: "Identical solvent; completely miscible in all proportions.",
    };
  }

  const override = MISCIBILITY_OVERRIDES.get(makePairKey(solventA.id, solventB.id));
  const classification: MiscibilityClassification = override?.classification ?? "miscible";
  const formsTwoPhases =
    classification === "immiscible" ||
    (classification === "partially_miscible" &&
      !(solventA.id === "pentane" && solventB.id === "methanol") &&
      !(solventA.id === "methanol" && solventB.id === "pentane"));

  let upperLayerSolventId: string | null = null;
  let lowerLayerSolventId: string | null = null;
  if (formsTwoPhases) {
    if (solventA.densityGPerMlAt20C <= solventB.densityGPerMlAt20C) {
      upperLayerSolventId = solventA.id;
      lowerLayerSolventId = solventB.id;
    } else {
      upperLayerSolventId = solventB.id;
      lowerLayerSolventId = solventA.id;
    }
  }

  const emulsionRisk = formsTwoPhases && densityDifferenceGPerMl < 0.08;

  return {
    solventA,
    solventB,
    classification,
    formsTwoPhases,
    upperLayerSolventId,
    lowerLayerSolventId,
    densityDifferenceGPerMl,
    emulsionRisk,
    notes:
      override?.notes ??
      `${solventA.name} and ${solventB.name} are miscible in all proportions at 20 °C.`,
  };
}

// ============================================================================
// Binary Azeotropes & Dean-Stark Water Azeotrope Catalog (1 atm / 1013.25 mbar)
// ============================================================================

interface RawBinaryAzeotropeRecord {
  readonly id1: string;
  readonly id2: string;
  readonly boilingPointC: number;
  /** Weight percent of id1 in the azeotrope (id2 wt% = 100 - wtPct1). */
  readonly wtPct1: number;
  readonly behavior: AzeotropeBehavior;
  readonly heterogeneous: boolean;
  readonly notes: string;
}

const RAW_BINARY_AZEOTROPES: readonly RawBinaryAzeotropeRecord[] = [
  // Heterogeneous water azeotropes (Dean-Stark compatible)
  {
    id1: "toluene",
    id2: "water",
    boilingPointC: 84.1,
    wtPct1: 79.8,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Standard top-return Dean-Stark entrainer (20.2 wt% H2O); low mutual solubility at 20 °C.",
  },
  {
    id1: "benzene",
    id2: "water",
    boilingPointC: 69.3,
    wtPct1: 91.1,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Classic low-temperature Dean-Stark azeotrope (8.9 wt% H2O); prefer cyclohexane due to benzene carcinogenicity.",
  },
  {
    id1: "xylenes",
    id2: "water",
    boilingPointC: 92.6,
    wtPct1: 68.0,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "High-temperature top-return Dean-Stark entrainer (32.0 wt% H2O) for demanding condensations.",
  },
  {
    id1: "cyclohexane",
    id2: "water",
    boilingPointC: 69.5,
    wtPct1: 91.5,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Non-carcinogenic low-boiling Dean-Stark substitute for benzene (8.5 wt% H2O).",
  },
  {
    id1: "heptane",
    id2: "water",
    boilingPointC: 79.2,
    wtPct1: 87.1,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Green alkane Dean-Stark entrainer (12.9 wt% H2O) with clean phase split.",
  },
  {
    id1: "hexane",
    id2: "water",
    boilingPointC: 61.6,
    wtPct1: 94.4,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Gentle low-temperature heterogeneous water azeotrope (5.6 wt% H2O).",
  },
  {
    id1: "pentane",
    id2: "water",
    boilingPointC: 34.6,
    wtPct1: 98.6,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Very low-temperature water azeotrope (1.4 wt% H2O); low water carrying capacity per liter.",
  },
  {
    id1: "chloroform",
    id2: "water",
    boilingPointC: 56.1,
    wtPct1: 97.2,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Dense halogenated entrainer (2.8 wt% H2O); requires heavier-than-water bottom-return Dean-Stark trap.",
  },
  {
    id1: "dichloromethane",
    id2: "water",
    boilingPointC: 38.8,
    wtPct1: 98.5,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Dense halogenated entrainer (1.5 wt% H2O); requires heavier-than-water bottom-return Dean-Stark trap.",
  },
  {
    id1: "1_2_dichloroethane",
    id2: "water",
    boilingPointC: 71.6,
    wtPct1: 91.8,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Dense halogenated entrainer (8.2 wt% H2O); requires heavier-than-water bottom-return Dean-Stark trap.",
  },
  {
    id1: "1_butanol",
    id2: "water",
    boilingPointC: 92.7,
    wtPct1: 57.5,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "High water content (42.5 wt% H2O), though upper 1-BuOH phase retains ~20 wt% dissolved water at 20 °C.",
  },
  {
    id1: "ethyl_acetate",
    id2: "water",
    boilingPointC: 70.4,
    wtPct1: 91.5,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Heterogeneous water azeotrope (8.5 wt% H2O); caution for ester hydrolysis under strong acid/base reflux.",
  },
  {
    id1: "2_methyltetrahydrofuran",
    id2: "water",
    boilingPointC: 71.0,
    wtPct1: 89.4,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Bio-derived heterogeneous water azeotrope (10.6 wt% H2O) suitable for Dean-Stark and rotavap drying.",
  },
  {
    id1: "methyl_tert_butyl_ether",
    id2: "water",
    boilingPointC: 52.6,
    wtPct1: 96.0,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Peroxide-resistant ether water azeotrope (4.0 wt% H2O).",
  },
  {
    id1: "diethyl_ether",
    id2: "water",
    boilingPointC: 34.2,
    wtPct1: 98.7,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Ultra-gentle heterogeneous water azeotrope (1.3 wt% H2O).",
  },

  // Homogeneous water azeotropes (rotavap co-evaporation drying chasers; cannot phase-split in Dean-Stark)
  {
    id1: "ethanol",
    id2: "water",
    boilingPointC: 78.2,
    wtPct1: 95.6,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Classic 95.6 wt% EtOH / 4.4 wt% H2O homogeneous azeotrope; requires sieves or entrainer to break.",
  },
  {
    id1: "isopropanol",
    id2: "water",
    boilingPointC: 80.3,
    wtPct1: 87.8,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Homogeneous azeotrope (12.2 wt% H2O); widely used rotavap co-evaporation water chaser.",
  },
  {
    id1: "tert_butanol",
    id2: "water",
    boilingPointC: 79.9,
    wtPct1: 88.2,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Homogeneous azeotrope (11.8 wt% H2O).",
  },
  {
    id1: "acetonitrile",
    id2: "water",
    boilingPointC: 76.5,
    wtPct1: 83.7,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Premier homogeneous rotavap azeotropic drying chaser (16.3 wt% H2O) for peptides, sugars, and polar salts.",
  },
  {
    id1: "tetrahydrofuran",
    id2: "water",
    boilingPointC: 63.9,
    wtPct1: 94.7,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Homogeneous minimum-boiling water azeotrope (5.3 wt% H2O).",
  },
  {
    id1: "1_4_dioxane",
    id2: "water",
    boilingPointC: 87.8,
    wtPct1: 81.6,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Homogeneous water azeotrope (18.4 wt% H2O).",
  },
  {
    id1: "pyridine",
    id2: "water",
    boilingPointC: 93.6,
    wtPct1: 58.7,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "High-capacity homogeneous water azeotrope (41.3 wt% H2O); classic nucleotide co-evaporation drying solvent.",
  },

  // Important organic-organic binary azeotropes (rotavap solvent chasing & chromatography behavior)
  {
    id1: "toluene",
    id2: "acetic_acid",
    boilingPointC: 100.6,
    wtPct1: 72.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Standard rotavap chaser to strip residual acetic acid (28.0 wt% AcOH) below 118 °C.",
  },
  {
    id1: "heptane",
    id2: "acetic_acid",
    boilingPointC: 91.9,
    wtPct1: 67.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Gentle alkane rotavap chaser for residual acetic acid (33.0 wt% AcOH).",
  },
  {
    id1: "toluene",
    id2: "pyridine",
    boilingPointC: 110.1,
    wtPct1: 78.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Standard rotavap co-evaporation chaser to remove residual pyridine (22.0 wt% pyridine).",
  },
  {
    id1: "toluene",
    id2: "methanol",
    boilingPointC: 63.8,
    wtPct1: 29.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Homogeneous minimum-boiling azeotrope (71.0 wt% MeOH).",
  },
  {
    id1: "toluene",
    id2: "ethanol",
    boilingPointC: 76.7,
    wtPct1: 32.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Homogeneous minimum-boiling azeotrope (68.0 wt% EtOH).",
  },
  {
    id1: "ethyl_acetate",
    id2: "hexane",
    boilingPointC: 65.1,
    wtPct1: 38.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Explains composition drift when concentrating EtOAc/hexane flash-chromatography fractions.",
  },
  {
    id1: "ethyl_acetate",
    id2: "ethanol",
    boilingPointC: 71.8,
    wtPct1: 69.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (31.0 wt% EtOH).",
  },
  {
    id1: "ethyl_acetate",
    id2: "methanol",
    boilingPointC: 62.3,
    wtPct1: 56.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (44.0 wt% MeOH).",
  },
  {
    id1: "dichloromethane",
    id2: "methanol",
    boilingPointC: 37.8,
    wtPct1: 92.7,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (7.3 wt% MeOH); strips methanol early from DCM/MeOH fractions.",
  },
  {
    id1: "chloroform",
    id2: "methanol",
    boilingPointC: 53.4,
    wtPct1: 87.4,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (12.6 wt% MeOH).",
  },
  {
    id1: "chloroform",
    id2: "acetone",
    boilingPointC: 64.7,
    wtPct1: 78.5,
    behavior: "maximum_boiling",
    heterogeneous: false,
    notes: "Negative-deviation maximum-boiling azeotrope (64.7 °C > both pure bps) driven by Cl3C-H...O=CMe2 H-bonding.",
  },
  {
    id1: "hexane",
    id2: "acetone",
    boilingPointC: 49.8,
    wtPct1: 41.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (59.0 wt% acetone).",
  },
  {
    id1: "hexane",
    id2: "ethanol",
    boilingPointC: 58.7,
    wtPct1: 79.0,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (21.0 wt% EtOH).",
  },
  {
    id1: "hexane",
    id2: "acetonitrile",
    boilingPointC: 56.4,
    wtPct1: 72.0,
    behavior: "minimum_boiling",
    heterogeneous: true,
    notes: "Heterogeneous non-aqueous minimum-boiling azeotrope (28.0 wt% MeCN).",
  },
  {
    id1: "cyclohexane",
    id2: "ethanol",
    boilingPointC: 64.9,
    wtPct1: 69.5,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (30.5 wt% EtOH).",
  },
  {
    id1: "benzene",
    id2: "ethanol",
    boilingPointC: 67.9,
    wtPct1: 67.6,
    behavior: "minimum_boiling",
    heterogeneous: false,
    notes: "Minimum-boiling homogeneous azeotrope (32.4 wt% EtOH).",
  },
];

const AZEOTROPE_MAP: ReadonlyMap<string, RawBinaryAzeotropeRecord> = (() => {
  const map = new Map<string, RawBinaryAzeotropeRecord>();
  for (const rec of RAW_BINARY_AZEOTROPES) {
    map.set(makePairKey(rec.id1, rec.id2), rec);
  }
  return map;
})();

function determineDeanStarkTrapType(
  solventA: RotavapSolventEntry,
  solventB: RotavapSolventEntry,
  heterogeneous: boolean
): DeanStarkTrapType | null {
  const involvesWater = solventA.id === "water" || solventB.id === "water";
  if (!involvesWater) {
    return null;
  }
  if (!heterogeneous) {
    return "not_applicable_homogeneous_use_sieves_or_coevaporation";
  }
  const organic = solventA.id === "water" ? solventB : solventA;
  const water = solventA.id === "water" ? solventA : solventB;
  return organic.densityGPerMlAt20C < water.densityGPerMlAt20C
    ? "standard_top_return"
    : "heavy_solvent_bottom_return";
}

/**
 * Looks up binary azeotrope composition (wt% and exact mole fraction), boiling point,
 * minimum/maximum-boiling deviation, phase heterogeneity, and Dean-Stark trap geometry
 * for any pair of catalog solvents at 1 atm.
 */
export function lookupBinaryAzeotrope(
  solventAQuery: string,
  solventBQuery: string
): BinaryAzeotropeLookupResult {
  const solventA = getRotavapSolventOrThrow(solventAQuery);
  const solventB = getRotavapSolventOrThrow(solventBQuery);

  if (solventA.id === solventB.id) {
    return {
      formsAzeotrope: false,
      solventA,
      solventB,
      azeotropeBoilingPointC: null,
      behavior: null,
      heterogeneous: null,
      componentA: null,
      componentB: null,
      deanStarkTrapType: null,
      notes: "Pure single component; no binary azeotrope.",
    };
  }

  const record = AZEOTROPE_MAP.get(makePairKey(solventA.id, solventB.id));
  if (!record) {
    const lowerBp =
      solventA.normalBoilingPointC <= solventB.normalBoilingPointC ? solventA : solventB;
    const higherBp = lowerBp.id === solventA.id ? solventB : solventA;
    return {
      formsAzeotrope: false,
      solventA,
      solventB,
      azeotropeBoilingPointC: null,
      behavior: null,
      heterogeneous: null,
      componentA: null,
      componentB: null,
      deanStarkTrapType: null,
      notes: `Zeotropic binary mixture at 1 atm: ${lowerBp.name} (bp ${lowerBp.normalBoilingPointC.toFixed(1)} °C) is more volatile than ${higherBp.name} (bp ${higherBp.normalBoilingPointC.toFixed(1)} °C).`,
    };
  }

  const wtPctA = record.id1 === solventA.id ? record.wtPct1 : 100 - record.wtPct1;
  const wtPctB = 100 - wtPctA;
  const molesA = wtPctA / solventA.molarMassGPerMol;
  const molesB = wtPctB / solventB.molarMassGPerMol;
  const totalMoles = molesA + molesB;

  const componentA: BinaryAzeotropeComponentShare = {
    solvent: solventA,
    weightPercent: Number(wtPctA.toFixed(4)),
    moleFraction: molesA / totalMoles,
  };
  const componentB: BinaryAzeotropeComponentShare = {
    solvent: solventB,
    weightPercent: Number(wtPctB.toFixed(4)),
    moleFraction: molesB / totalMoles,
  };

  return {
    formsAzeotrope: true,
    solventA,
    solventB,
    azeotropeBoilingPointC: record.boilingPointC,
    behavior: record.behavior,
    heterogeneous: record.heterogeneous,
    componentA,
    componentB,
    deanStarkTrapType: determineDeanStarkTrapType(solventA, solventB, record.heterogeneous),
    notes: record.notes,
  };
}

/**
 * Plans stoichiometric Dean-Stark reflux water removal or rotary-evaporator azeotropic
 * co-evaporation drying for a target water load or condensation reaction scale.
 */
export function planDeanStarkWaterRemoval(
  input: DeanStarkWaterRemovalInput
): DeanStarkWaterRemovalPlan {
  const entrainer = getRotavapSolventOrThrow(input.entrainerSolvent);
  if (entrainer.id === "water") {
    throw new Error("Entrainer solvent cannot be water itself.");
  }

  const waterEntry = getRotavapSolventOrThrow("water");
  const trapSideArmVolumeMl = input.trapSideArmVolumeMl ?? 10;
  if (!Number.isFinite(trapSideArmVolumeMl) || trapSideArmVolumeMl <= 0) {
    throw new RangeError("trapSideArmVolumeMl must be finite and > 0.");
  }

  let waterMassGrams: number;
  if (input.waterToRemoveGrams !== undefined) {
    if (!Number.isFinite(input.waterToRemoveGrams) || input.waterToRemoveGrams <= 0) {
      throw new RangeError("waterToRemoveGrams must be finite and > 0.");
    }
    waterMassGrams = input.waterToRemoveGrams;
  } else if (input.waterToRemoveMl !== undefined) {
    if (!Number.isFinite(input.waterToRemoveMl) || input.waterToRemoveMl <= 0) {
      throw new RangeError("waterToRemoveMl must be finite and > 0.");
    }
    waterMassGrams = input.waterToRemoveMl * waterEntry.densityGPerMlAt20C;
  } else if (input.reactionScaleMmol !== undefined) {
    const equiv = input.equivalentsWaterFormed ?? 1;
    if (
      !Number.isFinite(input.reactionScaleMmol) ||
      input.reactionScaleMmol <= 0 ||
      !Number.isFinite(equiv) ||
      equiv <= 0
    ) {
      throw new RangeError("reactionScaleMmol and equivalentsWaterFormed must be finite and > 0.");
    }
    const waterMmol = input.reactionScaleMmol * equiv;
    waterMassGrams = (waterMmol / 1000) * waterEntry.molarMassGPerMol;
  } else {
    throw new Error(
      "Specify one of waterToRemoveGrams, waterToRemoveMl, or reactionScaleMmol."
    );
  }

  const waterVolumeMl = waterMassGrams / waterEntry.densityGPerMlAt20C;
  const waterMoles = waterMassGrams / waterEntry.molarMassGPerMol;

  const azeo = lookupBinaryAzeotrope(entrainer.id, "water");
  const warnings: string[] = [];

  if (!azeo.formsAzeotrope || !azeo.componentA || !azeo.componentB || !azeo.deanStarkTrapType) {
    const waterMoreVolatile = entrainer.normalBoilingPointC > waterEntry.normalBoilingPointC;
    return {
      entrainer,
      formsWaterAzeotrope: false,
      suitableForContinuousDeanStarkTrap: false,
      suitableForRotavapCoevaporation: waterMoreVolatile,
      trapType: "not_applicable_zeotropic",
      azeotropeBoilingPointC: null,
      waterWeightPercentInAzeotrope: null,
      entrainerWeightPercentInAzeotrope: null,
      waterMoleFractionInAzeotrope: null,
      waterMassGrams,
      waterVolumeMl,
      waterMoles,
      singlePassDistillateGrams: null,
      singlePassEntrainerCoDistilledGrams: null,
      singlePassEntrainerCoDistilledMl: null,
      deanStarkTrapPrimeVolumeMl: null,
      warnings: [
        `${entrainer.name} + water is zeotropic at 1 atm (no binary azeotrope).`,
      ],
      recommendation: waterMoreVolatile
        ? `Water (bp 100.0 °C) is more volatile than ${entrainer.name} (bp ${entrainer.normalBoilingPointC.toFixed(1)} °C) and distills directly without forming an azeotrope.`
        : `${entrainer.name} (bp ${entrainer.normalBoilingPointC.toFixed(1)} °C) boils off first leaving water behind; switch to toluene, cyclohexane, or acetonitrile.`,
    };
  }

  const entrainerShare = azeo.componentA;
  const waterShare = azeo.componentB;
  const waterFractionByMass = waterShare.weightPercent / 100;

  const singlePassDistillateGrams = waterMassGrams / waterFractionByMass;
  const singlePassEntrainerCoDistilledGrams = singlePassDistillateGrams - waterMassGrams;
  const singlePassEntrainerCoDistilledMl =
    singlePassEntrainerCoDistilledGrams / entrainer.densityGPerMlAt20C;

  const suitableForContinuousDeanStarkTrap = azeo.heterogeneous === true;
  const suitableForRotavapCoevaporation = true;

  if (azeo.deanStarkTrapType === "heavy_solvent_bottom_return") {
    warnings.push(
      `Dense solvent warning: ${entrainer.name} (rho = ${entrainer.densityGPerMlAt20C.toFixed(3)} g/mL) sinks below water; a standard top-return Dean-Stark trap will return water to the flask! Use a modified bottom-return heavy-solvent trap.`
    );
  }
  if (!suitableForContinuousDeanStarkTrap) {
    warnings.push(
      `Homogeneous condensate: ${entrainer.name} + water does not split into two layers upon cooling; use molecular sieves in a Soxhlet/thimble or single-pass rotavap co-evaporation.`
    );
  }
  if (entrainer.id === "benzene") {
    warnings.push("Carcinogen warning: consider replacing benzene with cyclohexane (bp 69.5 °C azeotrope) or toluene (bp 84.1 °C azeotrope).");
  }
  if (entrainer.id === "ethyl_acetate") {
    warnings.push("Hydrolysis risk: ethyl acetate can hydrolyze to AcOH + EtOH during prolonged strongly acidic or basic reflux.");
  }

  const deanStarkTrapPrimeVolumeMl = suitableForContinuousDeanStarkTrap
    ? trapSideArmVolumeMl
    : null;

  const recommendation = suitableForContinuousDeanStarkTrap
    ? `Reflux with ${entrainer.name} (azeotrope bp ${azeo.azeotropeBoilingPointC!.toFixed(1)} °C, ${waterShare.weightPercent.toFixed(1)} wt% H2O) using a ${
        azeo.deanStarkTrapType === "standard_top_return"
          ? "standard top-return"
          : "heavy-solvent bottom-return"
      } Dean-Stark trap primed with >= ${trapSideArmVolumeMl.toFixed(1)} mL extra ${entrainer.name} to collect ${waterVolumeMl.toFixed(2)} mL water.`
    : `Co-evaporate on rotavap with at least ${singlePassEntrainerCoDistilledMl.toFixed(1)} mL ${entrainer.name} (ideally split into 2-3 portions) to remove ${waterVolumeMl.toFixed(2)} mL water as the ${azeo.azeotropeBoilingPointC!.toFixed(1)} °C homogeneous azeotrope.`;

  return {
    entrainer,
    formsWaterAzeotrope: true,
    suitableForContinuousDeanStarkTrap,
    suitableForRotavapCoevaporation,
    trapType: azeo.deanStarkTrapType,
    azeotropeBoilingPointC: azeo.azeotropeBoilingPointC,
    waterWeightPercentInAzeotrope: waterShare.weightPercent,
    entrainerWeightPercentInAzeotrope: entrainerShare.weightPercent,
    waterMoleFractionInAzeotrope: waterShare.moleFraction,
    waterMassGrams,
    waterVolumeMl,
    waterMoles,
    singlePassDistillateGrams,
    singlePassEntrainerCoDistilledGrams,
    singlePassEntrainerCoDistilledMl,
    deanStarkTrapPrimeVolumeMl,
    warnings,
    recommendation,
  };
}
