/**
 * Lab Safety Binary Chemical Incompatibility & Safe Quench Matrix
 *
 * Classifies laboratory reagents into 18 EPA-600/2-80-076 / NOAA CAMEO reactive
 * hazard groups, evaluates symmetric binary & multi-component chemical
 * incompatibilities (combining documented Bretherick / process-safety pair rules
 * with the 18x18 EPA/NOAA reactive group matrix), audits peroxide-forming ethers,
 * and generates deterministic safe quench and waste-segregation protocols.
 */

export type ReactiveHazardGroupId =
  | "ACIDS_STRONG_NON_OXIDIZING"
  | "ACIDS_OXIDIZING"
  | "ACIDS_WEAK_CARBOXYLIC"
  | "BASES_CAUSTICS_ALKALI"
  | "AMINES_ORGANIC_BASES"
  | "STRONG_OXIDIZERS_PEROXIDES"
  | "STRONG_REDUCING_HYDRIDES"
  | "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS"
  | "PYROPHORIC_HYDROGENATION_CATALYSTS"
  | "CYANIDES_NITRILES_TOXIC_GAS_SALTS"
  | "AZIDES_DIAZO_HIGH_ENERGY"
  | "POLAR_APROTIC_AMIDES_SULFOXIDES"
  | "ALCOHOLS_POLYOLS_PROTIC"
  | "ETHERS_PEROXIDE_FORMERS"
  | "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS"
  | "HALOGENATED_SOLVENTS"
  | "ACYL_SULFONYL_PHOSPHORUS_HALIDES"
  | "WATER_AIR_AQUEOUS_OXIDANTS";

export type IncompatibilitySeverity =
  | "SAFE"
  | "CAUTION"
  | "INCOMPATIBLE"
  | "CRITICAL";

export type PeroxideFormerClass =
  | "NONE"
  | "CLASS_A_SEVERE_STORAGE"
  | "CLASS_B_CONCENTRATION"
  | "CLASS_C_POLYMERIZABLE";

export type HazardConsequenceTag =
  | "THERMAL_RUNAWAY"
  | "EXPLOSION_DETONATION"
  | "PYROPHORIC_FIRE"
  | "TOXIC_GAS_HCN"
  | "TOXIC_EXPLOSIVE_GAS_HN3"
  | "TOXIC_GAS_CL2"
  | "TOXIC_GAS_CHLORAMINE"
  | "TOXIC_GAS_NO2"
  | "CORROSIVE_GAS_HCL_SO2"
  | "FLAMMABLE_GAS_H2"
  | "FLAMMABLE_GAS_ALKANE"
  | "PEROXIDE_AUTOOXIDATION"
  | "CARBENE_SHOCK_EXPLOSION"
  | "EXOTHERMIC_NEUTRALIZATION"
  | "EXOTHERMIC_HYDROLYSIS"
  | "PRESSURE_RUPTURE";

export type WasteStreamCategory =
  | "AQUEOUS_INORGANIC_ACID"
  | "AQUEOUS_ALKALINE_INORGANIC"
  | "AQUEOUS_ALKALINE_CYANIDE_AZIDE"
  | "AQUEOUS_OXIDIZER_INORGANIC"
  | "HALOGENATED_ORGANIC"
  | "NON_HALOGENATED_ORGANIC"
  | "SUBMERGED_CATALYST_SOLID";

export interface ReactiveHazardGroupMetadata {
  id: ReactiveHazardGroupId;
  epaGroupNumber: number;
  name: string;
  ghsCodes: string[];
  ghsPictograms: string[];
  examples: string[];
  primaryHazards: string;
}

export interface ClassifiedReagent {
  input: string;
  canonicalName: string;
  formulaOrAbbrev: string;
  reagentKey: string;
  primaryGroup: ReactiveHazardGroupId;
  secondaryGroups: ReactiveHazardGroupId[];
  ghsHazardStatements: string[];
  peroxideFormerClass: PeroxideFormerClass;
  peroxideNotes?: string;
  isRecognized: boolean;
}

export interface SafeQuenchProcedure {
  reagentName: string;
  formulaOrAbbrev: string;
  groupId: ReactiveHazardGroupId;
  inertAtmosphereRequired: boolean;
  recommendedTemperatureC: string;
  quenchReagentSequence: string[];
  forbiddenQuenchAgents: string[];
  stepByStepProtocol: string[];
  wasteStreamCategory: WasteStreamCategory;
  gasEvolutionAndScrubber: string;
}

export interface BinaryIncompatibilityEvaluation {
  reagentA: ClassifiedReagent;
  reagentB: ClassifiedReagent;
  severity: IncompatibilitySeverity;
  isCompatible: boolean;
  consequences: HazardConsequenceTag[];
  onsetTemperatureC?: number;
  hazardousProducts: string[];
  mechanismSummary: string;
  emergencyAndEngineeringControls: string[];
  safeAlternativesOrMitigation: string[];
  ruleSource: string;
}

export interface PeroxideAuditWarning {
  reagent: ClassifiedReagent;
  peroxideClass: Exclude<PeroxideFormerClass, "NONE">;
  maxOpenedStorageMonths: number;
  safeDistillationThresholdPpm: number;
  testAndQuenchProtocol: string;
}

export interface MixtureSafetyAuditReport {
  reagents: ClassifiedReagent[];
  overallSeverity: IncompatibilitySeverity;
  isSafeToMix: boolean;
  pairwiseFlags: BinaryIncompatibilityEvaluation[];
  allPairwiseEvaluations: BinaryIncompatibilityEvaluation[];
  peroxideWarnings: PeroxideAuditWarning[];
  quenchProcedures: SafeQuenchProcedure[];
  wasteSegregationWarnings: string[];
}

export const REACTIVE_HAZARD_GROUPS: readonly ReactiveHazardGroupMetadata[] = [
  {
    id: "ACIDS_STRONG_NON_OXIDIZING",
    epaGroupNumber: 1,
    name: "Strong Non-Oxidizing Mineral & Sulfonic Acids",
    ghsCodes: ["H290", "H314", "H335"],
    ghsPictograms: ["GHS05", "GHS07"],
    examples: ["HCl", "H2SO4", "HBr", "H3PO4", "TFA", "TsOH", "TfOH"],
    primaryHazards:
      "Severe skin/eye corrosion, violent neutralization exotherm, liberates HCN/HN3/Cl2/H2 from salts and hydrides.",
  },
  {
    id: "ACIDS_OXIDIZING",
    epaGroupNumber: 2,
    name: "Strong Oxidizing Mineral Acids",
    ghsCodes: ["H272", "H290", "H314", "H330"],
    ghsPictograms: ["GHS03", "GHS05", "GHS06"],
    examples: ["HNO3", "fuming HNO3", "HClO4", "aqua regia", "chromic acid"],
    primaryHazards:
      "Autocatalytic oxidation and explosive nitration/perchlorate ester formation with alcohols, ketones, amines, and organics.",
  },
  {
    id: "ACIDS_WEAK_CARBOXYLIC",
    epaGroupNumber: 3,
    name: "Weak Carboxylic & Lewis Acids",
    ghsCodes: ["H226", "H314"],
    ghsPictograms: ["GHS02", "GHS05"],
    examples: ["AcOH", "formic acid", "citric acid", "BF3·OEt2"],
    primaryHazards:
      "Sufficiently acidic (pKa < 5) to protonate cyanides, azides, and bleach into lethal HCN, HN3, and Cl2 gases.",
  },
  {
    id: "BASES_CAUSTICS_ALKALI",
    epaGroupNumber: 4,
    name: "Caustics, Inorganic Hydroxides & Alkali Alkoxides",
    ghsCodes: ["H290", "H314", "H228"],
    ghsPictograms: ["GHS05", "GHS02"],
    examples: ["NaOH", "KOH", "LiOH", "KOtBu", "NaOtBu", "NaOMe", "Cs2CO3"],
    primaryHazards:
      "Corrosive neutralization exotherms; strong alkoxides (KOtBu) undergo severe thermal runaway with DMSO/DMF and carbene formation with CHCl3.",
  },
  {
    id: "AMINES_ORGANIC_BASES",
    epaGroupNumber: 5,
    name: "Amines, Ammonia & Nitrogenous Organic Bases",
    ghsCodes: ["H225", "H314", "H331"],
    ghsPictograms: ["GHS02", "GHS05", "GHS06"],
    examples: ["Et3N", "DIPEA", "pyridine", "DMAP", "DBU", "NH3", "hydrazine"],
    primaryHazards:
      "Exothermic reaction with acids/oxidizers/acyl halides; forms toxic chloramines and explosive NCl3 with bleach.",
  },
  {
    id: "STRONG_OXIDIZERS_PEROXIDES",
    epaGroupNumber: 6,
    name: "Strong Oxidizers, Peroxides & Hypochlorites",
    ghsCodes: ["H271", "H272", "H314"],
    ghsPictograms: ["GHS03", "GHS05"],
    examples: ["piranha", "H2O2", "bleach (NaOCl)", "KMnO4", "CrO3", "mCPBA"],
    primaryHazards:
      "Explosive oxidation and organic peroxide detonation with organic solvents (especially piranha + acetone/alcohols); Cl2 evolution from bleach + acid.",
  },
  {
    id: "STRONG_REDUCING_HYDRIDES",
    epaGroupNumber: 7,
    name: "Metal Hydrides & Strong Reducing Agents",
    ghsCodes: ["H260", "H228", "H314"],
    ghsPictograms: ["GHS02", "GHS05"],
    examples: ["NaH", "KH", "CaH2", "LiAlH4", "DIBAL-H", "NaBH4", "BH3·THF"],
    primaryHazards:
      "Water-reactive H2 ignition; low-onset autocatalytic thermal runaway of NaH/KH/LiAlH4 with DMF, DMSO, and DMAc.",
  },
  {
    id: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    epaGroupNumber: 8,
    name: "Pyrophoric Organometallics, Grignards & Alkali Metals",
    ghsCodes: ["H250", "H260", "H314"],
    ghsPictograms: ["GHS02", "GHS05"],
    examples: ["n-BuLi", "t-BuLi", "RLi", "MeMgBr", "Grignard", "Me3Al", "Na", "K"],
    primaryHazards:
      "Spontaneous ignition in air, explosive protolysis with water/MeOH, shock detonation with halogenated solvents (DCM/CHCl3/CCl4).",
  },
  {
    id: "PYROPHORIC_HYDROGENATION_CATALYSTS",
    epaGroupNumber: 9,
    name: "Pyrophoric Finely Divided Hydrogenation Catalysts",
    ghsCodes: ["H250", "H228"],
    ghsPictograms: ["GHS02"],
    examples: ["Pd/C", "Pt/C", "Raney Ni"],
    primaryHazards:
      "Catalytic surface ignition of adsorbed H2 and low-flashpoint alcohol vapors (MeOH/EtOH) upon air exposure.",
  },
  {
    id: "CYANIDES_NITRILES_TOXIC_GAS_SALTS",
    epaGroupNumber: 10,
    name: "Inorganic Cyanides & Toxic-Gas-Forming Salts",
    ghsCodes: ["H300", "H310", "H330", "EUH032"],
    ghsPictograms: ["GHS06", "GHS09"],
    examples: ["NaCN", "KCN", "TMSCN", "CuCN", "Na2S"],
    primaryHazards:
      "Contact with any acid (even weak carboxylic acids or CO2/pH < 10) releases rapidly fatal hydrogen cyanide (HCN) or H2S gas.",
  },
  {
    id: "AZIDES_DIAZO_HIGH_ENERGY",
    epaGroupNumber: 11,
    name: "Inorganic/Organic Azides & High-Energy Diazo Reagents",
    ghsCodes: ["H200", "H300", "H330", "EUH032"],
    ghsPictograms: ["GHS01", "GHS06"],
    examples: ["NaN3", "TMSN3", "DPPA", "CH2N2", "TMSCHN2", "picric acid"],
    primaryHazards:
      "Forms toxic/explosive HN3 with acids, shock-explosive diazidomethane with DCM/CHCl3, explosive ClN3 with bleach, and heavy-metal azides.",
  },
  {
    id: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    epaGroupNumber: 12,
    name: "Polar Aprotic Amide & Sulfoxide Solvents",
    ghsCodes: ["H226", "H360D", "H312"],
    ghsPictograms: ["GHS02", "GHS08"],
    examples: ["DMF", "DMSO", "DMAc", "NMP", "DMPU"],
    primaryHazards:
      "Severe exothermic runaway with NaH, KH, and KOtBu; explosive Pummerer/Swern runaway of DMSO with acyl/phosphorus halides at ambient temperature.",
  },
  {
    id: "ALCOHOLS_POLYOLS_PROTIC",
    epaGroupNumber: 13,
    name: "Alcohols, Glycols & Protic Organic Solvents",
    ghsCodes: ["H225", "H301", "H370"],
    ghsPictograms: ["GHS02", "GHS06", "GHS08"],
    examples: ["MeOH", "EtOH", "iPrOH", "t-BuOH", "ethylene glycol", "glycerol"],
    primaryHazards:
      "Explosive nitration/oxidation with HNO3 and piranha; flash fire with Pd/C + air; violent gas evolution with RLi/Grignards/hydrides.",
  },
  {
    id: "ETHERS_PEROXIDE_FORMERS",
    epaGroupNumber: 14,
    name: "Peroxide-Forming Ethers & Acetal Solvents",
    ghsCodes: ["H225", "EUH019", "H351"],
    ghsPictograms: ["GHS02", "GHS07"],
    examples: ["THF", "Et2O", "1,4-dioxane", "DME", "iPr2O", "2-MeTHF"],
    primaryHazards:
      "Radical autoxidation in air/O2 yields shock- and heat-sensitive organic hydroperoxides/polyperoxides that detonate upon concentration.",
  },
  {
    id: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    epaGroupNumber: 15,
    name: "Flammable Carbonyls, Esters, Nitriles & Hydrocarbons",
    ghsCodes: ["H225", "H319", "H336"],
    ghsPictograms: ["GHS02", "GHS07"],
    examples: ["acetone", "EtOAc", "MeCN", "hexane", "pentane", "toluene"],
    primaryHazards:
      "Highly flammable vapors; acetone forms shock-explosive TATP with piranha/acidic H2O2 and undergoes violent oxidation with conc. HNO3.",
  },
  {
    id: "HALOGENATED_SOLVENTS",
    epaGroupNumber: 16,
    name: "Halogenated Organic Solvents",
    ghsCodes: ["H351", "H373", "H315"],
    ghsPictograms: ["GHS08", "GHS07"],
    examples: ["DCM", "CHCl3", "CCl4", "DCE"],
    primaryHazards:
      "Detonates with alkali metals (Na/K) and RLi; forms shock-explosive diazidomethane with NaN3; CHCl3 + strong base forms dichlorocarbene.",
  },
  {
    id: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    epaGroupNumber: 17,
    name: "Water-Reactive Acyl, Sulfonyl, Silicon & Phosphorus Halides",
    ghsCodes: ["H314", "H331", "EUH014"],
    ghsPictograms: ["GHS05", "GHS06"],
    examples: ["SOCl2", "(COCl)2", "POCl3", "PCl3", "AcCl", "TMSCl", "TiCl4"],
    primaryHazards:
      "Violent exothermic hydrolysis releasing corrosive HCl and SO2/CO gas; explosive runaway with DMSO above -40 °C.",
  },
  {
    id: "WATER_AIR_AQUEOUS_OXIDANTS",
    epaGroupNumber: 18,
    name: "Water, Aqueous Media & Atmospheric Air / Oxygen",
    ghsCodes: [],
    ghsPictograms: [],
    examples: ["H2O", "air", "O2", "ice", "brine"],
    primaryHazards:
      "Triggers pyrophoric ignition (air/O2 with RLi, Pd/C), ether autoxidation (air/O2 with THF/Et2O/iPr2O), and violent hydride/halide hydrolysis (H2O).",
  },
];

interface ReagentCatalogEntry {
  reagentKey: string;
  canonicalName: string;
  formulaOrAbbrev: string;
  aliases: string[];
  primaryGroup: ReactiveHazardGroupId;
  secondaryGroups?: ReactiveHazardGroupId[];
  ghsHazardStatements: string[];
  peroxideFormerClass?: PeroxideFormerClass;
  peroxideNotes?: string;
}

const REAGENT_CATALOG: readonly ReagentCatalogEntry[] = [
  // Group 1: Strong Non-Oxidizing Acids
  {
    reagentKey: "hcl",
    canonicalName: "Hydrochloric acid",
    formulaOrAbbrev: "HCl",
    aliases: ["hcl", "hydrochloric acid", "muriatic acid", "hydrogen chloride"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H290", "H314", "H335"],
  },
  {
    reagentKey: "h2so4",
    canonicalName: "Sulfuric acid",
    formulaOrAbbrev: "H2SO4",
    aliases: ["h2so4", "sulfuric acid", "sulphuric acid", "oleum"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H290", "H314"],
  },
  {
    reagentKey: "hbr",
    canonicalName: "Hydrobromic acid",
    formulaOrAbbrev: "HBr",
    aliases: ["hbr", "hydrobromic acid"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H290", "H314", "H335"],
  },
  {
    reagentKey: "h3po4",
    canonicalName: "Phosphoric acid",
    formulaOrAbbrev: "H3PO4",
    aliases: ["h3po4", "phosphoric acid"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H290", "H314"],
  },
  {
    reagentKey: "tfa",
    canonicalName: "Trifluoroacetic acid",
    formulaOrAbbrev: "TFA",
    aliases: ["tfa", "trifluoroacetic acid", "cf3cooh", "cf3co2h"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H314", "H332"],
  },
  {
    reagentKey: "tsoh",
    canonicalName: "p-Toluenesulfonic acid",
    formulaOrAbbrev: "TsOH",
    aliases: ["tsoh", "ptsoh", "p-tsoh", "p-toluenesulfonic acid", "tosic acid"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H314", "H335"],
  },
  {
    reagentKey: "tfoh",
    canonicalName: "Trifluoromethanesulfonic acid",
    formulaOrAbbrev: "TfOH",
    aliases: ["tfoh", "triflic acid", "trifluoromethanesulfonic acid", "cf3so3h"],
    primaryGroup: "ACIDS_STRONG_NON_OXIDIZING",
    ghsHazardStatements: ["H290", "H314"],
  },

  // Group 2: Strong Oxidizing Mineral Acids
  {
    reagentKey: "hno3",
    canonicalName: "Nitric acid",
    formulaOrAbbrev: "HNO3",
    aliases: ["hno3", "nitric acid", "fuming hno3", "fuming nitric acid", "rfna", "wfna"],
    primaryGroup: "ACIDS_OXIDIZING",
    ghsHazardStatements: ["H272", "H290", "H314", "H330"],
  },
  {
    reagentKey: "hclo4",
    canonicalName: "Perchloric acid",
    formulaOrAbbrev: "HClO4",
    aliases: ["hclo4", "perchloric acid"],
    primaryGroup: "ACIDS_OXIDIZING",
    ghsHazardStatements: ["H271", "H290", "H314"],
  },
  {
    reagentKey: "aqua_regia",
    canonicalName: "Aqua regia (HNO3 + 3 HCl)",
    formulaOrAbbrev: "HNO3/3HCl",
    aliases: ["aqua regia", "hno3 + hcl", "hcl + hno3"],
    primaryGroup: "ACIDS_OXIDIZING",
    secondaryGroups: ["ACIDS_STRONG_NON_OXIDIZING"],
    ghsHazardStatements: ["H272", "H290", "H314", "H330"],
  },
  {
    reagentKey: "chromic_acid",
    canonicalName: "Chromic acid",
    formulaOrAbbrev: "H2CrO4",
    aliases: ["chromic acid", "h2cro4"],
    primaryGroup: "ACIDS_OXIDIZING",
    secondaryGroups: ["STRONG_OXIDIZERS_PEROXIDES"],
    ghsHazardStatements: ["H272", "H314", "H350"],
  },

  // Group 3: Weak Carboxylic & Lewis Acids
  {
    reagentKey: "acoh",
    canonicalName: "Acetic acid",
    formulaOrAbbrev: "AcOH",
    aliases: ["acoh", "hoac", "acetic acid", "ch3cooh", "ch3co2h", "ethanoic acid"],
    primaryGroup: "ACIDS_WEAK_CARBOXYLIC",
    ghsHazardStatements: ["H226", "H314"],
  },
  {
    reagentKey: "formic_acid",
    canonicalName: "Formic acid",
    formulaOrAbbrev: "HCOOH",
    aliases: ["formic acid", "hcooh", "hco2h", "methanoic acid"],
    primaryGroup: "ACIDS_WEAK_CARBOXYLIC",
    ghsHazardStatements: ["H226", "H314", "H331"],
  },
  {
    reagentKey: "citric_acid",
    canonicalName: "Citric acid",
    formulaOrAbbrev: "Citric acid",
    aliases: ["citric acid"],
    primaryGroup: "ACIDS_WEAK_CARBOXYLIC",
    ghsHazardStatements: ["H319", "H335"],
  },
  {
    reagentKey: "bf3_oet2",
    canonicalName: "Boron trifluoride diethyl etherate",
    formulaOrAbbrev: "BF3·OEt2",
    aliases: ["bf3 oet2", "bf3.oet2", "bf3·oet2", "bf3-oet2", "boron trifluoride etherate"],
    primaryGroup: "ACIDS_WEAK_CARBOXYLIC",
    secondaryGroups: ["ETHERS_PEROXIDE_FORMERS"],
    ghsHazardStatements: ["H226", "H314", "H330"],
  },

  // Group 4: Bases, Caustics & Alkoxides
  {
    reagentKey: "kotbu",
    canonicalName: "Potassium tert-butoxide",
    formulaOrAbbrev: "KOtBu",
    aliases: [
      "kotbu",
      "tbuok",
      "t-buok",
      "potassium tert-butoxide",
      "potassium t-butoxide",
      "potassium tert butoxide",
    ],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H228", "H314", "EUH014"],
  },
  {
    reagentKey: "naotbu",
    canonicalName: "Sodium tert-butoxide",
    formulaOrAbbrev: "NaOtBu",
    aliases: [
      "naotbu",
      "tbuona",
      "t-buona",
      "sodium tert-butoxide",
      "sodium t-butoxide",
      "sodium tert butoxide",
    ],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H228", "H314"],
  },
  {
    reagentKey: "naome",
    canonicalName: "Sodium methoxide",
    formulaOrAbbrev: "NaOMe",
    aliases: ["naome", "meona", "ch3ona", "sodium methoxide"],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H228", "H251", "H314"],
  },
  {
    reagentKey: "naoh",
    canonicalName: "Sodium hydroxide",
    formulaOrAbbrev: "NaOH",
    aliases: ["naoh", "sodium hydroxide", "caustic soda"],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H290", "H314"],
  },
  {
    reagentKey: "koh",
    canonicalName: "Potassium hydroxide",
    formulaOrAbbrev: "KOH",
    aliases: ["koh", "potassium hydroxide", "caustic potash"],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H290", "H302", "H314"],
  },
  {
    reagentKey: "lioh",
    canonicalName: "Lithium hydroxide",
    formulaOrAbbrev: "LiOH",
    aliases: ["lioh", "lithium hydroxide"],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H302", "H314"],
  },
  {
    reagentKey: "cs2co3",
    canonicalName: "Cesium carbonate",
    formulaOrAbbrev: "Cs2CO3",
    aliases: ["cs2co3", "cesium carbonate", "caesium carbonate", "k2co3", "potassium carbonate"],
    primaryGroup: "BASES_CAUSTICS_ALKALI",
    ghsHazardStatements: ["H318", "H335"],
  },

  // Group 5: Amines & Nitrogenous Organic Bases
  {
    reagentKey: "et3n",
    canonicalName: "Triethylamine",
    formulaOrAbbrev: "Et3N",
    aliases: ["et3n", "tea", "triethylamine"],
    primaryGroup: "AMINES_ORGANIC_BASES",
    ghsHazardStatements: ["H225", "H302", "H311", "H314", "H331"],
  },
  {
    reagentKey: "dipea",
    canonicalName: "N,N-Diisopropylethylamine",
    formulaOrAbbrev: "DIPEA",
    aliases: ["dipea", "ipr2net", "hunigs base", "hunig's base", "n,n-diisopropylethylamine"],
    primaryGroup: "AMINES_ORGANIC_BASES",
    ghsHazardStatements: ["H225", "H302", "H318", "H331"],
  },
  {
    reagentKey: "pyridine",
    canonicalName: "Pyridine",
    formulaOrAbbrev: "Pyridine",
    aliases: ["pyridine", "py", "dmap", "4-dimethylaminopyridine", "dbu"],
    primaryGroup: "AMINES_ORGANIC_BASES",
    ghsHazardStatements: ["H225", "H302", "H312", "H332"],
  },
  {
    reagentKey: "ammonia",
    canonicalName: "Ammonia / Ammonium hydroxide",
    formulaOrAbbrev: "NH3 / NH4OH",
    aliases: ["nh3", "ammonia", "nh4oh", "ammonium hydroxide", "aqueous ammonia"],
    primaryGroup: "AMINES_ORGANIC_BASES",
    ghsHazardStatements: ["H314", "H331", "H400"],
  },
  {
    reagentKey: "hydrazine",
    canonicalName: "Hydrazine",
    formulaOrAbbrev: "N2H4",
    aliases: ["hydrazine", "n2h4", "hydrazine hydrate", "ethylenediamine"],
    primaryGroup: "AMINES_ORGANIC_BASES",
    ghsHazardStatements: ["H226", "H301", "H311", "H314", "H330", "H350"],
  },

  // Group 6: Strong Oxidizers, Peroxides & Bleach
  {
    reagentKey: "piranha",
    canonicalName: "Piranha solution (H2SO4 / H2O2)",
    formulaOrAbbrev: "H2SO4 + H2O2",
    aliases: [
      "piranha",
      "piranha solution",
      "acid piranha",
      "h2so4/h2o2",
      "h2so4 + h2o2",
      "caro's acid",
      "caros acid",
      "h2so5",
    ],
    primaryGroup: "STRONG_OXIDIZERS_PEROXIDES",
    secondaryGroups: ["ACIDS_STRONG_NON_OXIDIZING"],
    ghsHazardStatements: ["H271", "H290", "H314"],
  },
  {
    reagentKey: "bleach",
    canonicalName: "Sodium hypochlorite (Bleach)",
    formulaOrAbbrev: "NaOCl",
    aliases: [
      "bleach",
      "household bleach",
      "naocl",
      "sodium hypochlorite",
      "hypochlorite",
      "ca(ocl)2",
      "calcium hypochlorite",
    ],
    primaryGroup: "STRONG_OXIDIZERS_PEROXIDES",
    ghsHazardStatements: ["H290", "H314", "H400", "EUH031"],
  },
  {
    reagentKey: "h2o2",
    canonicalName: "Hydrogen peroxide",
    formulaOrAbbrev: "H2O2",
    aliases: ["h2o2", "hydrogen peroxide"],
    primaryGroup: "STRONG_OXIDIZERS_PEROXIDES",
    ghsHazardStatements: ["H271", "H302", "H314", "H332"],
  },
  {
    reagentKey: "kmno4",
    canonicalName: "Potassium permanganate",
    formulaOrAbbrev: "KMnO4",
    aliases: ["kmno4", "potassium permanganate", "permanganate"],
    primaryGroup: "STRONG_OXIDIZERS_PEROXIDES",
    ghsHazardStatements: ["H272", "H302", "H314", "H410"],
  },
  {
    reagentKey: "cro3",
    canonicalName: "Chromium trioxide / Jones reagent",
    formulaOrAbbrev: "CrO3",
    aliases: ["cro3", "chromium trioxide", "jones reagent"],
    primaryGroup: "STRONG_OXIDIZERS_PEROXIDES",
    ghsHazardStatements: ["H271", "H301", "H314", "H330", "H350"],
  },
  {
    reagentKey: "mcpba",
    canonicalName: "meta-Chloroperoxybenzoic acid",
    formulaOrAbbrev: "mCPBA",
    aliases: ["mcpba", "m-cpba", "meta-chloroperoxybenzoic acid", "oxone", "naclo3", "kclo3"],
    primaryGroup: "STRONG_OXIDIZERS_PEROXIDES",
    ghsHazardStatements: ["H242", "H315", "H319"],
  },

  // Group 7: Strong Reducing Hydrides
  {
    reagentKey: "nah",
    canonicalName: "Sodium hydride",
    formulaOrAbbrev: "NaH",
    aliases: ["nah", "sodium hydride"],
    primaryGroup: "STRONG_REDUCING_HYDRIDES",
    ghsHazardStatements: ["H260", "H314"],
  },
  {
    reagentKey: "kh",
    canonicalName: "Potassium hydride",
    formulaOrAbbrev: "KH",
    aliases: ["kh", "potassium hydride"],
    primaryGroup: "STRONG_REDUCING_HYDRIDES",
    ghsHazardStatements: ["H260", "H314"],
  },
  {
    reagentKey: "cah2",
    canonicalName: "Calcium hydride",
    formulaOrAbbrev: "CaH2",
    aliases: ["cah2", "calcium hydride"],
    primaryGroup: "STRONG_REDUCING_HYDRIDES",
    ghsHazardStatements: ["H260", "H315", "H319"],
  },
  {
    reagentKey: "lialh4",
    canonicalName: "Lithium aluminum hydride",
    formulaOrAbbrev: "LiAlH4",
    aliases: [
      "lialh4",
      "lah",
      "lithium aluminum hydride",
      "lithium aluminium hydride",
      "red-al",
      "redal",
    ],
    primaryGroup: "STRONG_REDUCING_HYDRIDES",
    ghsHazardStatements: ["H260", "H314"],
  },
  {
    reagentKey: "dibal",
    canonicalName: "Diisobutylaluminum hydride",
    formulaOrAbbrev: "DIBAL-H",
    aliases: ["dibal", "dibal-h", "dibalh", "diisobutylaluminum hydride"],
    primaryGroup: "STRONG_REDUCING_HYDRIDES",
    ghsHazardStatements: ["H250", "H260", "H314"],
  },
  {
    reagentKey: "nabh4",
    canonicalName: "Sodium borohydride",
    formulaOrAbbrev: "NaBH4",
    aliases: ["nabh4", "sodium borohydride", "bh3 thf", "bh3·thf", "bh3-thf", "borane-thf"],
    primaryGroup: "STRONG_REDUCING_HYDRIDES",
    ghsHazardStatements: ["H260", "H301", "H314"],
  },

  // Group 8: Pyrophoric Organometallics, Grignards & Alkali Metals
  {
    reagentKey: "rli",
    canonicalName: "Organolithium reagent (n-BuLi / sec-BuLi / t-BuLi / RLi)",
    formulaOrAbbrev: "RLi",
    aliases: [
      "rli",
      "organolithium",
      "alkyllithium",
      "n-buli",
      "nbuli",
      "n-butyllithium",
      "butyllithium",
      "sec-buli",
      "s-buli",
      "sec-butyllithium",
      "t-buli",
      "tbuli",
      "tert-butyllithium",
      "meli",
      "methyllithium",
      "phli",
      "phenyllithium",
      "lda",
      "lithium diisopropylamide",
    ],
    primaryGroup: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    ghsHazardStatements: ["H250", "H260", "H314"],
  },
  {
    reagentKey: "grignard",
    canonicalName: "Grignard reagent (RMgX)",
    formulaOrAbbrev: "RMgX",
    aliases: [
      "grignard",
      "grignard reagent",
      "rmgx",
      "rmgbr",
      "rmgcl",
      "memgbr",
      "methylmagnesium bromide",
      "etmgbr",
      "ethylmagnesium bromide",
      "phmgbr",
      "phenylmagnesium bromide",
      "iprmgcl",
      "isopropylmagnesium chloride",
    ],
    primaryGroup: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    ghsHazardStatements: ["H225", "H260", "H314", "EUH014"],
  },
  {
    reagentKey: "pyrophoric_alkylmetal",
    canonicalName: "Pyrophoric trialkylaluminum / dialkylzinc",
    formulaOrAbbrev: "Me3Al / Et2Zn",
    aliases: ["me3al", "trimethylaluminum", "et2zn", "diethylzinc"],
    primaryGroup: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    ghsHazardStatements: ["H250", "H260", "H314"],
  },
  {
    reagentKey: "alkali_metal",
    canonicalName: "Alkali metal (Na / K / Li)",
    formulaOrAbbrev: "Na / K / Li",
    aliases: [
      "na",
      "na metal",
      "sodium metal",
      "metallic sodium",
      "k",
      "k metal",
      "potassium metal",
      "li",
      "li metal",
      "lithium metal",
    ],
    primaryGroup: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    ghsHazardStatements: ["H260", "H314", "EUH014"],
    peroxideFormerClass: "CLASS_A_SEVERE_STORAGE",
    peroxideNotes:
      "Metallic potassium oxidizes under mineral oil if air leaks in, forming shock-explosive yellow/orange potassium superoxide (KO2) crust that detonates on cutting.",
  },

  // Group 9: Pyrophoric Finely Divided Hydrogenation Catalysts
  {
    reagentKey: "pdc",
    canonicalName: "Palladium on carbon (Pd/C)",
    formulaOrAbbrev: "Pd/C",
    aliases: [
      "pd/c",
      "pd-c",
      "pdc",
      "palladium on carbon",
      "pd on carbon",
      "palladium/carbon",
      "pt/c",
      "pt-c",
      "platinum on carbon",
      "pto2",
      "adams catalyst",
      "adams' catalyst",
    ],
    primaryGroup: "PYROPHORIC_HYDROGENATION_CATALYSTS",
    ghsHazardStatements: ["H250", "H228"],
  },
  {
    reagentKey: "raney_ni",
    canonicalName: "Raney nickel",
    formulaOrAbbrev: "Raney Ni",
    aliases: ["raney ni", "raney nickel", "raney-ni"],
    primaryGroup: "PYROPHORIC_HYDROGENATION_CATALYSTS",
    ghsHazardStatements: ["H250", "H317", "H351"],
  },

  // Group 10: Inorganic Cyanides & Sulfides
  {
    reagentKey: "nacn",
    canonicalName: "Sodium / Potassium cyanide",
    formulaOrAbbrev: "NaCN / KCN",
    aliases: [
      "nacn",
      "sodium cyanide",
      "kcn",
      "potassium cyanide",
      "tmscn",
      "trimethylsilyl cyanide",
      "cucn",
      "copper cyanide",
      "copper(i) cyanide",
    ],
    primaryGroup: "CYANIDES_NITRILES_TOXIC_GAS_SALTS",
    ghsHazardStatements: ["H300", "H310", "H330", "EUH032", "H410"],
  },
  {
    reagentKey: "na2s",
    canonicalName: "Sodium sulfide",
    formulaOrAbbrev: "Na2S",
    aliases: ["na2s", "sodium sulfide", "nahs", "sodium hydrosulfide"],
    primaryGroup: "CYANIDES_NITRILES_TOXIC_GAS_SALTS",
    ghsHazardStatements: ["H290", "H301", "H311", "H314", "EUH031"],
  },

  // Group 11: Azides & Diazo High-Energy Reagents
  {
    reagentKey: "nan3",
    canonicalName: "Sodium azide",
    formulaOrAbbrev: "NaN3",
    aliases: [
      "nan3",
      "sodium azide",
      "tmsn3",
      "trimethylsilyl azide",
      "dppa",
      "diphenylphosphoryl azide",
    ],
    primaryGroup: "AZIDES_DIAZO_HIGH_ENERGY",
    ghsHazardStatements: ["H300", "H310", "H330", "EUH032", "H410"],
  },
  {
    reagentKey: "diazomethane",
    canonicalName: "Diazomethane / High-energy diazo",
    formulaOrAbbrev: "CH2N2",
    aliases: ["ch2n2", "diazomethane", "tmschn2", "trimethylsilyldiazomethane", "picric acid"],
    primaryGroup: "AZIDES_DIAZO_HIGH_ENERGY",
    ghsHazardStatements: ["H200", "H330", "H350"],
  },

  // Group 12: Polar Aprotic Amide & Sulfoxide Solvents
  {
    reagentKey: "dmf",
    canonicalName: "N,N-Dimethylformamide",
    formulaOrAbbrev: "DMF",
    aliases: ["dmf", "n,n-dimethylformamide", "dimethylformamide"],
    primaryGroup: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    ghsHazardStatements: ["H226", "H312", "H319", "H332", "H360D"],
  },
  {
    reagentKey: "dmso",
    canonicalName: "Dimethyl sulfoxide",
    formulaOrAbbrev: "DMSO",
    aliases: ["dmso", "dimethyl sulfoxide", "dimethylsulfoxide"],
    primaryGroup: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    ghsHazardStatements: ["H227", "H315", "H319"],
  },
  {
    reagentKey: "dmac",
    canonicalName: "N,N-Dimethylacetamide",
    formulaOrAbbrev: "DMAc",
    aliases: ["dmac", "dma", "n,n-dimethylacetamide", "dimethylacetamide"],
    primaryGroup: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    ghsHazardStatements: ["H312", "H332", "H360D"],
  },
  {
    reagentKey: "nmp",
    canonicalName: "N-Methyl-2-pyrrolidone",
    formulaOrAbbrev: "NMP",
    aliases: ["nmp", "n-methyl-2-pyrrolidone", "n-methylpyrrolidone", "dmpu"],
    primaryGroup: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    ghsHazardStatements: ["H315", "H319", "H335", "H360D"],
  },

  // Group 13: Alcohols, Polyols & Protic Solvents
  {
    reagentKey: "meoh",
    canonicalName: "Methanol",
    formulaOrAbbrev: "MeOH",
    aliases: ["meoh", "ch3oh", "methanol", "methyl alcohol"],
    primaryGroup: "ALCOHOLS_POLYOLS_PROTIC",
    ghsHazardStatements: ["H225", "H301", "H311", "H331", "H370"],
  },
  {
    reagentKey: "etoh",
    canonicalName: "Ethanol",
    formulaOrAbbrev: "EtOH",
    aliases: ["etoh", "c2h5oh", "ch3ch2oh", "ethanol", "ethyl alcohol"],
    primaryGroup: "ALCOHOLS_POLYOLS_PROTIC",
    ghsHazardStatements: ["H225", "H319"],
  },
  {
    reagentKey: "iproh",
    canonicalName: "2-Propanol (Isopropanol)",
    formulaOrAbbrev: "iPrOH",
    aliases: ["iproh", "ipa", "2-propanol", "isopropanol", "isopropyl alcohol"],
    primaryGroup: "ALCOHOLS_POLYOLS_PROTIC",
    ghsHazardStatements: ["H225", "H319", "H336"],
    peroxideFormerClass: "CLASS_B_CONCENTRATION",
    peroxideNotes:
      "Secondary alcohol (2-propanol) can slowly accumulate acetone peroxide / H2O2 upon multi-year light/air exposure and distillation to dryness.",
  },
  {
    reagentKey: "tbuoh",
    canonicalName: "tert-Butanol",
    formulaOrAbbrev: "t-BuOH",
    aliases: ["t-buoh", "tbuoh", "tert-butanol", "tert-butyl alcohol", "n-buoh", "1-butanol"],
    primaryGroup: "ALCOHOLS_POLYOLS_PROTIC",
    ghsHazardStatements: ["H225", "H319", "H332", "H335"],
  },
  {
    reagentKey: "polyol",
    canonicalName: "Ethylene glycol / Glycerol",
    formulaOrAbbrev: "HOCH2CH2OH",
    aliases: ["ethylene glycol", "glycerol", "glycerin", "bnoh", "benzyl alcohol"],
    primaryGroup: "ALCOHOLS_POLYOLS_PROTIC",
    ghsHazardStatements: ["H302", "H373"],
  },

  // Group 14: Peroxide-Forming Ethers
  {
    reagentKey: "thf",
    canonicalName: "Tetrahydrofuran",
    formulaOrAbbrev: "THF",
    aliases: ["thf", "tetrahydrofuran", "2-methf", "2-methyltetrahydrofuran"],
    primaryGroup: "ETHERS_PEROXIDE_FORMERS",
    ghsHazardStatements: ["H225", "EUH019", "H302", "H319", "H335", "H351"],
    peroxideFormerClass: "CLASS_B_CONCENTRATION",
    peroxideNotes:
      "Class B peroxide former: uninhibited THF rapidly forms 2-hydroperoxytetrahydrofuran in air; detonates when concentrated above ~100 ppm or distilled to dryness.",
  },
  {
    reagentKey: "et2o",
    canonicalName: "Diethyl ether",
    formulaOrAbbrev: "Et2O",
    aliases: ["et2o", "diethyl ether", "ethyl ether", "ether", "ethoxyethane"],
    primaryGroup: "ETHERS_PEROXIDE_FORMERS",
    ghsHazardStatements: ["H224", "EUH019", "H302", "H336"],
    peroxideFormerClass: "CLASS_B_CONCENTRATION",
    peroxideNotes:
      "Class B peroxide former (bp 34.6 °C, flash point -45 °C): forms 1-ethoxyethyl hydroperoxide and shock-sensitive polymeric ethylidene peroxides concentrated during evaporation.",
  },
  {
    reagentKey: "ipr2o",
    canonicalName: "Diisopropyl ether",
    formulaOrAbbrev: "iPr2O",
    aliases: ["ipr2o", "diisopropyl ether", "isopropyl ether"],
    primaryGroup: "ETHERS_PEROXIDE_FORMERS",
    ghsHazardStatements: ["H225", "EUH019", "H336"],
    peroxideFormerClass: "CLASS_A_SEVERE_STORAGE",
    peroxideNotes:
      "Class A SEVERE peroxide former: precipitates shock- and friction-explosive crystalline dimeric/trimeric acetone peroxides on standing WITHOUT concentration (max 3-month shelf life).",
  },
  {
    reagentKey: "dioxane",
    canonicalName: "1,4-Dioxane / 1,2-Dimethoxyethane",
    formulaOrAbbrev: "1,4-Dioxane / DME",
    aliases: [
      "1,4-dioxane",
      "dioxane",
      "dme",
      "1,2-dimethoxyethane",
      "dimethoxyethane",
      "glyme",
      "diglyme",
    ],
    primaryGroup: "ETHERS_PEROXIDE_FORMERS",
    ghsHazardStatements: ["H225", "EUH019", "H319", "H350"],
    peroxideFormerClass: "CLASS_B_CONCENTRATION",
    peroxideNotes:
      "Class B peroxide former: forms shock-sensitive hydroperoxides in air; test (< 20–30 ppm) prior to heating or rotary evaporation.",
  },
  {
    reagentKey: "mtbe",
    canonicalName: "tert-Butyl methyl ether",
    formulaOrAbbrev: "MTBE",
    aliases: ["mtbe", "tert-butyl methyl ether", "tbme"],
    primaryGroup: "ETHERS_PEROXIDE_FORMERS",
    ghsHazardStatements: ["H225", "H315"],
  },

  // Group 15: Flammable Carbonyls, Esters, Nitriles & Hydrocarbons
  {
    reagentKey: "acetone",
    canonicalName: "Acetone",
    formulaOrAbbrev: "Acetone",
    aliases: ["acetone", "2-propanone", "propanone", "mek", "2-butanone"],
    primaryGroup: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    ghsHazardStatements: ["H225", "H319", "H336"],
  },
  {
    reagentKey: "etoac",
    canonicalName: "Ethyl acetate",
    formulaOrAbbrev: "EtOAc",
    aliases: ["etoac", "ea", "ethyl acetate"],
    primaryGroup: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    ghsHazardStatements: ["H225", "H319", "H336"],
  },
  {
    reagentKey: "mecn",
    canonicalName: "Acetonitrile",
    formulaOrAbbrev: "MeCN",
    aliases: ["mecn", "acn", "ch3cn", "acetonitrile"],
    primaryGroup: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    ghsHazardStatements: ["H225", "H302", "H312", "H319", "H332"],
  },
  {
    reagentKey: "hydrocarbon",
    canonicalName: "Hydrocarbon solvent (Hexane / Pentane / Toluene)",
    formulaOrAbbrev: "Hexane / PhMe",
    aliases: [
      "hexane",
      "n-hexane",
      "hexanes",
      "pentane",
      "heptane",
      "cyclohexane",
      "toluene",
      "phme",
      "benzene",
      "xylenes",
    ],
    primaryGroup: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    ghsHazardStatements: ["H225", "H304", "H315", "H336", "H361f"],
  },

  // Group 16: Halogenated Solvents
  {
    reagentKey: "dcm",
    canonicalName: "Dichloromethane",
    formulaOrAbbrev: "DCM",
    aliases: ["dcm", "ch2cl2", "dichloromethane", "methylene chloride", "dce", "1,2-dichloroethane"],
    primaryGroup: "HALOGENATED_SOLVENTS",
    ghsHazardStatements: ["H315", "H319", "H336", "H351"],
  },
  {
    reagentKey: "chcl3",
    canonicalName: "Chloroform",
    formulaOrAbbrev: "CHCl3",
    aliases: ["chcl3", "chloroform"],
    primaryGroup: "HALOGENATED_SOLVENTS",
    ghsHazardStatements: ["H302", "H315", "H319", "H331", "H351", "H372"],
  },
  {
    reagentKey: "ccl4",
    canonicalName: "Carbon tetrachloride",
    formulaOrAbbrev: "CCl4",
    aliases: ["ccl4", "carbon tetrachloride"],
    primaryGroup: "HALOGENATED_SOLVENTS",
    ghsHazardStatements: ["H301", "H311", "H331", "H351", "H372"],
  },

  // Group 17: Water-Reactive Acyl, Sulfonyl, Silicon & Phosphorus Halides
  {
    reagentKey: "socl2",
    canonicalName: "Thionyl chloride",
    formulaOrAbbrev: "SOCl2",
    aliases: ["socl2", "thionyl chloride"],
    primaryGroup: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    ghsHazardStatements: ["H302", "H314", "H331", "EUH014", "EUH029"],
  },
  {
    reagentKey: "cocl2_oxalyl",
    canonicalName: "Oxalyl chloride",
    formulaOrAbbrev: "(COCl)2",
    aliases: ["(cocl)2", "cocl2", "oxalyl chloride"],
    primaryGroup: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    ghsHazardStatements: ["H314", "H331", "EUH014", "EUH029"],
  },
  {
    reagentKey: "pocl3",
    canonicalName: "Phosphorus oxychloride / Phosphorus halides",
    formulaOrAbbrev: "POCl3",
    aliases: [
      "pocl3",
      "phosphorus oxychloride",
      "phosphoryl chloride",
      "pcl3",
      "phosphorus trichloride",
      "pcl5",
      "phosphorus pentachloride",
      "ticl4",
      "titanium tetrachloride",
    ],
    primaryGroup: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    ghsHazardStatements: ["H302", "H314", "H330", "EUH014"],
  },
  {
    reagentKey: "acyl_halide",
    canonicalName: "Acyl / Sulfonyl / Silyl chloride",
    formulaOrAbbrev: "AcCl / TMSCl",
    aliases: [
      "accl",
      "acetyl chloride",
      "bzcl",
      "benzoyl chloride",
      "tmscl",
      "trimethylsilyl chloride",
      "tscl",
      "tosyl chloride",
      "mscl",
      "mesyl chloride",
    ],
    primaryGroup: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    ghsHazardStatements: ["H225", "H314", "EUH014"],
  },

  // Group 18: Water, Aqueous Media & Atmospheric Air / Oxygen
  {
    reagentKey: "h2o",
    canonicalName: "Water / Aqueous medium",
    formulaOrAbbrev: "H2O",
    aliases: ["h2o", "water", "di water", "deionized water", "ice", "brine", "aqueous buffer"],
    primaryGroup: "WATER_AIR_AQUEOUS_OXIDANTS",
    ghsHazardStatements: [],
  },
  {
    reagentKey: "air_o2",
    canonicalName: "Atmospheric air / Oxygen",
    formulaOrAbbrev: "Air / O2",
    aliases: ["air", "ambient air", "atmospheric air", "o2", "oxygen", "oxygen gas"],
    primaryGroup: "WATER_AIR_AQUEOUS_OXIDANTS",
    ghsHazardStatements: ["H270"],
  },
];

const SEVERITY_RANK: Record<IncompatibilitySeverity, number> = {
  SAFE: 0,
  CAUTION: 1,
  INCOMPATIBLE: 2,
  CRITICAL: 3,
};

function normalizeLookupToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[·•]/g, " ")
    .replace(/\s+/g, " ");
}

function stripLeadingModifiers(normalized: string): string {
  let cleaned = normalized
    .replace(/\s*\([^)]*(?:mineral oil|hexanes|thf|water|aq)[^)]*\)\s*/gi, " ")
    .replace(/\s+in\s+(?:mineral oil|hexanes|hexane|thf|water|ether)\b.*$/i, "")
    .replace(/\s+solution\b$/i, "")
    .trim();

  for (let i = 0; i < 3; i++) {
    const next = cleaned
      .replace(
        /^(?:conc\.?|concentrated|dil\.?|dilute|aq\.?|aqueous|dry|anhydrous|neat|uninhibited|inhibited|spent|fresh|glacial|saturated|sat\.?|fuming|\d+(?:\.\d+)?\s*(?:%|wt%|v\/v%|m|mm|n))\s+/i,
        ""
      )
      .trim();
    if (next === cleaned) {
      break;
    }
    cleaned = next;
  }
  return cleaned;
}

const ALIAS_MAP: Map<string, ReagentCatalogEntry> = (() => {
  const map = new Map<string, ReagentCatalogEntry>();
  for (const entry of REAGENT_CATALOG) {
    for (const alias of entry.aliases) {
      map.set(normalizeLookupToken(alias), entry);
    }
  }
  return map;
})();

function buildClassifiedFromEntry(
  rawInput: string,
  entry: ReagentCatalogEntry,
  isRecognized = true
): ClassifiedReagent {
  return {
    input: rawInput,
    canonicalName: entry.canonicalName,
    formulaOrAbbrev: entry.formulaOrAbbrev,
    reagentKey: entry.reagentKey,
    primaryGroup: entry.primaryGroup,
    secondaryGroups: entry.secondaryGroups ? [...entry.secondaryGroups] : [],
    ghsHazardStatements: [...entry.ghsHazardStatements],
    peroxideFormerClass: entry.peroxideFormerClass ?? "NONE",
    ...(entry.peroxideNotes ? { peroxideNotes: entry.peroxideNotes } : {}),
    isRecognized,
  };
}

function findEntryByKey(key: string): ReagentCatalogEntry {
  const found = REAGENT_CATALOG.find((e) => e.reagentKey === key);
  if (!found) {
    throw new Error(`Internal catalog entry missing: ${key}`);
  }
  return found;
}

/**
 * Returns the 18 EPA/NOAA reactive hazard groups metadata definitions.
 */
export function listReactiveHazardGroups(): ReactiveHazardGroupMetadata[] {
  return REACTIVE_HAZARD_GROUPS.map((group) => ({
    ...group,
    ghsCodes: [...group.ghsCodes],
    ghsPictograms: [...group.ghsPictograms],
    examples: [...group.examples],
  }));
}

/**
 * Classifies a chemical name, formula, or common laboratory abbreviation into
 * its primary and secondary EPA/NOAA reactive hazard groups and peroxide class.
 */
export function classifyReagentHazardGroup(reagentInput: string): ClassifiedReagent {
  const normalized = normalizeLookupToken(reagentInput);
  const direct = ALIAS_MAP.get(normalized);
  if (direct) {
    return buildClassifiedFromEntry(reagentInput, direct, true);
  }

  const stripped = stripLeadingModifiers(normalized);
  const strippedMatch = ALIAS_MAP.get(stripped);
  if (strippedMatch) {
    return buildClassifiedFromEntry(reagentInput, strippedMatch, true);
  }

  // Deterministic chemical-family pattern matching
  if (/piranha|caro'?s\s+acid|h2so4\s*[+/&]\s*h2o2/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("piranha"), true);
  }
  if (/bleach|hypochlorite|\bnaocl\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("bleach"), true);
  }
  if (/\b(?:pd|pt)\s*[/\-]\s*c\b|palladium\s+on\s+carbon|platinum\s+on\s+carbon/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("pdc"), true);
  }
  if (/raney\s*ni/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("raney_ni"), true);
  }
  if (
    /butyllithium|methyllithium|phenyllithium|alkyllithium|organolithium|\b(?:n-|s-|sec-|t-|tert-)?bu\s*li\b|\b(?:me|et|ph|r)li\b/.test(
      normalized
    )
  ) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("rli"), true);
  }
  if (
    /grignard|magnesium\s+(?:bromide|chloride|iodide)|\b[a-z0-9\-]+mg(?:br|cl|i|x)\b/.test(
      normalized
    )
  ) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("grignard"), true);
  }
  if (/azide|\bnan3\b|\btmsn3\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("nan3"), true);
  }
  if (/cyanide|\bnacn\b|\bkcn\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("nacn"), true);
  }
  if (/nitric\s+acid|\bhno3\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("hno3"), true);
  }
  if (/perchloric\s+acid|\bhclo4\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("hclo4"), true);
  }
  if (/butoxide|\bkotbu\b|\bt-?buok\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("kotbu"), true);
  }
  if (/hydride|\bnah\b|\blialh4\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("nah"), true);
  }
  if (/diisopropyl\s+ether|\bipr2o\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("ipr2o"), true);
  }
  if (/tetrahydrofuran|\bthf\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("thf"), true);
  }
  if (/diethyl\s+ether|\bet2o\b|\bether\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("et2o"), true);
  }
  if (/sulfuric\s+acid|hydrochloric\s+acid|trifluoroacetic|sulfonic\s+acid/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("hcl"), true);
  }
  if (/\bacid\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("acoh"), true);
  }
  if (/alcohol\b|[a-z]+anol\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("etoh"), true);
  }
  if (/hydroxide\b|methoxide\b|ethoxide\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("naoh"), true);
  }
  if (/amine\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("et3n"), true);
  }
  if (/peroxide\b|permanganate\b|chlorate\b/.test(normalized)) {
    return buildClassifiedFromEntry(reagentInput, findEntryByKey("h2o2"), true);
  }

  // Fallback unrecognized organic compound into Group 15 (flammable organic)
  return {
    input: reagentInput,
    canonicalName: reagentInput.trim() || "Unknown reagent",
    formulaOrAbbrev: reagentInput.trim() || "Unknown",
    reagentKey: "unrecognized_organic",
    primaryGroup: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    secondaryGroups: [],
    ghsHazardStatements: ["H225"],
    peroxideFormerClass: "NONE",
    isRecognized: false,
  };
}

interface RuleOutcome {
  severity: IncompatibilitySeverity;
  consequences: HazardConsequenceTag[];
  onsetTemperatureC?: number;
  hazardousProducts: string[];
  mechanismSummary: string;
  emergencyAndEngineeringControls: string[];
  safeAlternativesOrMitigation: string[];
  ruleSource: string;
}

function isAcidGroup(group: ReactiveHazardGroupId): boolean {
  return (
    group === "ACIDS_STRONG_NON_OXIDIZING" ||
    group === "ACIDS_OXIDIZING" ||
    group === "ACIDS_WEAK_CARBOXYLIC"
  );
}

function reagentHasAcidGroup(r: ClassifiedReagent): boolean {
  return isAcidGroup(r.primaryGroup) || r.secondaryGroups.some(isAcidGroup);
}

function isOrganicSolventOrBaseGroup(group: ReactiveHazardGroupId): boolean {
  return (
    group === "AMINES_ORGANIC_BASES" ||
    group === "POLAR_APROTIC_AMIDES_SULFOXIDES" ||
    group === "ALCOHOLS_POLYOLS_PROTIC" ||
    group === "ETHERS_PEROXIDE_FORMERS" ||
    group === "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS" ||
    group === "HALOGENATED_SOLVENTS"
  );
}

function evaluateOrderedSpecificPair(
  first: ClassifiedReagent,
  second: ClassifiedReagent
): RuleOutcome | null {
  // 1. NaH / KH / LiAlH4 / KOtBu / NaOtBu + DMF / DMSO / DMAc thermal runaway!
  const isRunawayBaseOrHydride =
    first.reagentKey === "nah" ||
    first.reagentKey === "kh" ||
    first.reagentKey === "lialh4" ||
    first.reagentKey === "kotbu" ||
    first.reagentKey === "naotbu";
  const isRunawayPolarAprotic =
    second.reagentKey === "dmf" ||
    second.reagentKey === "dmso" ||
    second.reagentKey === "dmac";

  if (isRunawayBaseOrHydride && isRunawayPolarAprotic) {
    const isHydride =
      first.reagentKey === "nah" ||
      first.reagentKey === "kh" ||
      first.reagentKey === "lialh4";
    const onset =
      first.reagentKey === "nah" && second.reagentKey === "dmf"
        ? 26
        : first.reagentKey === "nah" && second.reagentKey === "dmso"
          ? 40
          : first.reagentKey === "kotbu" && second.reagentKey === "dmso"
            ? 50
            : first.reagentKey === "kotbu" && second.reagentKey === "dmf"
              ? 55
              : 35;

    const consequences: HazardConsequenceTag[] = isHydride
      ? ["THERMAL_RUNAWAY", "FLAMMABLE_GAS_H2", "PRESSURE_RUPTURE", "EXPLOSION_DETONATION"]
      : ["THERMAL_RUNAWAY", "PRESSURE_RUPTURE", "EXPLOSION_DETONATION"];

    const products =
      second.reagentKey === "dmso"
        ? isHydride
          ? ["H2(g)", "Dimsyl anion decomposition radicals", "Dimethyl sulfide", "Formaldehyde polymers"]
          : ["Dimsyl anion radical decomposition products", "Dimethyl sulfide", "Flammable Hydrocarbon Gases"]
        : isHydride
          ? ["H2(g)", "CO(g)", "Dimethylamine", "Exothermic N,N-dimethylformamide polymerization products"]
          : ["CO(g)", "Carbamoyl/amide radical decomposition gases", "Dimethylamine"];

    return {
      severity: "CRITICAL",
      consequences,
      onsetTemperatureC: onset,
      hazardousProducts: products,
      mechanismSummary: `${first.formulaOrAbbrev} + ${second.formulaOrAbbrev} undergoes low-onset autocatalytic thermal runaway (ARC/DSC exotherm onset ~${onset} °C), causing uncontrollable self-heating, rapid gas surge, and reactor overpressure explosion.`,
      emergencyAndEngineeringControls: [
        "DO NOT heat or scale up this combination; keep strictly below 0–10 °C if trace contact occurs.",
        "Maintain oversized pressure relief / open inert N2 vent to fume hood behind blast shield.",
        "If self-heating begins, lower blast sash immediately, cut heating, apply external ice-water cooling only if safe without opening vessel, and evacuate bay.",
      ],
      safeAlternativesOrMitigation: [
        `Replace ${second.formulaOrAbbrev} with THF or 2-MeTHF, or replace ${first.formulaOrAbbrev} with milder inorganic carbonates (Cs2CO3 / K2CO3).`,
        "Consult Yang et al., Org. Process Res. Dev. 2019, 23, 2210–2217 before any strong base + polar aprotic solvent reaction.",
      ],
      ruleSource: "Bretherick / OPRD 2019 (Yang et al.) Polar Aprotic Thermal Runaway Rule",
    };
  }

  // 2. Acid + Cyanide (NaCN / KCN / TMSCN) -> lethal HCN(g)
  if (reagentHasAcidGroup(first) && second.reagentKey === "nacn") {
    return {
      severity: "CRITICAL",
      consequences: ["TOXIC_GAS_HCN"],
      hazardousProducts: ["HCN(g) (hydrogen cyanide gas, bp 25.6 °C)"],
      mechanismSummary: `Protonation of ${second.formulaOrAbbrev} by ${first.formulaOrAbbrev} (even weak acids, since pKa of HCN is 9.21) rapidly liberates volatile, acutely lethal hydrogen cyanide (HCN) gas.`,
      emergencyAndEngineeringControls: [
        "NEVER acidify cyanide-containing reaction mixtures or waste streams; maintain strict pH >= 12 with NaOH.",
        "Conduct all cyanide operations inside certified high-flow fume hood with alkaline scrubber and calibrated HCN monitor / emergency antidote kit protocol.",
      ],
      safeAlternativesOrMitigation: [
        "Adjust aqueous workup to pH >= 12 prior to phase separation.",
        "Destroy residual CN- only at pH >= 12 with alkaline NaOCl (forming OCN-), never below pH 10 (which generates toxic ClCN).",
      ],
      ruleSource: "EPA-600/2-80-076 / Prudent Practices Acid + Cyanide Rule",
    };
  }

  // 3. Acid + Azide (NaN3 / TMSN3 / DPPA) -> toxic & shock-explosive HN3(g)
  if (reagentHasAcidGroup(first) && second.reagentKey === "nan3") {
    return {
      severity: "CRITICAL",
      consequences: ["TOXIC_EXPLOSIVE_GAS_HN3", "EXPLOSION_DETONATION"],
      hazardousProducts: ["HN3(g) (hydrazoic acid, bp 35.7 °C — acutely toxic and shock-explosive)"],
      mechanismSummary: `Acidification of ${second.formulaOrAbbrev} by ${first.formulaOrAbbrev} (HN3 pKa ~4.65) generates volatile hydrazoic acid (HN3), which causes severe hypotension/lethality and detonates violently upon condensation or shock.`,
      emergencyAndEngineeringControls: [
        "Maintain azide reaction workups and aqueous azide waste carboys buffered alkaline (pH 9–11).",
        "Never concentrate or distill acidified azide mixtures; condensed HN3 in rotary evaporator traps detonates without warning.",
      ],
      safeAlternativesOrMitigation: [
        "Neutralize excess acid BEFORE adding azide, or keep aqueous workup basic with NaHCO3/NaOH.",
        "Segregate spent aqueous azide into dedicated heavy-metal-free alkaline azide waste.",
      ],
      ruleSource: "Bretherick / Prudent Practices Acid + Azide Rule",
    };
  }

  // 4. Acid + Bleach (NaOCl) -> toxic Cl2(g)
  if (reagentHasAcidGroup(first) && second.reagentKey === "bleach") {
    return {
      severity: "CRITICAL",
      consequences: ["TOXIC_GAS_CL2"],
      hazardousProducts: ["Cl2(g) (chlorine gas)", "HOCl"],
      mechanismSummary: `Acidification of ${second.formulaOrAbbrev} by ${first.formulaOrAbbrev} drives OCl- + Cl- + 2 H+ -> Cl2(g) + H2O, immediately evolving corrosive, choking chlorine gas.`,
      emergencyAndEngineeringControls: [
        "Keep bleach / hypochlorite solutions strictly alkaline (pH > 11) inside a ventilated fume hood.",
        "Never mix bleach decontamination baths with acidic glassware rinses or acidic waste containers.",
      ],
      safeAlternativesOrMitigation: [
        "Use alkaline sodium thiosulfate (Na2S2O3) or sodium bisulfite in excess NaHCO3/NaOH to quench active hypochlorite without acidification.",
      ],
      ruleSource: "EPA / NOAA CAMEO Acid + Hypochlorite Chlorine Evolution Rule",
    };
  }

  // 5. Bleach (NaOCl) + Azide (NaN3) -> shock-explosive chloroazide ClN3!
  if (first.reagentKey === "bleach" && second.reagentKey === "nan3") {
    return {
      severity: "CRITICAL",
      consequences: ["EXPLOSION_DETONATION", "TOXIC_EXPLOSIVE_GAS_HN3"],
      hazardousProducts: ["ClN3(g) (chloroazide — spontaneously explosive gas)"],
      mechanismSummary:
        "Mixing sodium hypochlorite (bleach) with sodium azide generates gaseous chloroazide (ClN3), which detonates spontaneously even at low concentrations.",
      emergencyAndEngineeringControls: [
        "NEVER use bleach to decontaminate sodium azide spills, biological buffers preserved with NaN3, or azide glassware.",
      ],
      safeAlternativesOrMitigation: [
        "Flush trace biological buffer NaN3 only per EHS protocol or segregate into dedicated alkaline azide waste.",
      ],
      ruleSource: "Bretherick Hypochlorite + Azide Chloroazide Detonation Rule",
    };
  }

  // 6. Bleach (NaOCl) + Ammonia / Amines -> toxic chloramines & explosive NCl3
  if (first.reagentKey === "bleach" && second.primaryGroup === "AMINES_ORGANIC_BASES") {
    return {
      severity: "CRITICAL",
      consequences: ["TOXIC_GAS_CHLORAMINE", "EXPLOSION_DETONATION"],
      hazardousProducts: ["NH2Cl (monochloramine)", "NHCl2", "NCl3 (explosive nitrogen trichloride)"],
      mechanismSummary: `Reaction of ${first.formulaOrAbbrev} with ${second.formulaOrAbbrev} rapidly generates toxic respiratory-irritant chloramines and shock-explosive nitrogen trichloride (NCl3).`,
      emergencyAndEngineeringControls: [
        "Keep bleach strictly segregated from ammonia, ammonium salts (NH4Cl), and amine waste streams.",
      ],
      safeAlternativesOrMitigation: [
        "Rinse amine-contaminated glassware thoroughly with water/organic solvent into amine waste rather than bleach baths.",
      ],
      ruleSource: "NOAA CAMEO Hypochlorite + Ammonia/Amine Chloramine Rule",
    };
  }

  // 7. Piranha solution (H2SO4 + H2O2) + ANY organic solvent/reagent!
  if (first.reagentKey === "piranha" && isOrganicSolventOrBaseGroup(second.primaryGroup)) {
    const isAcetone = second.reagentKey === "acetone";
    return {
      severity: "CRITICAL",
      consequences: ["EXPLOSION_DETONATION", "THERMAL_RUNAWAY", "PRESSURE_RUPTURE"],
      hazardousProducts: isAcetone
        ? ["TATP (triacetone triperoxide — primary high explosive)", "CO2(g)", "O2(g)", "Boiling H2SO4 aerosol"]
        : ["Organic peroxides / peresters", "CO2(g)", "O2(g)", "Superheated steam & boiling H2SO4 spray"],
      mechanismSummary: isAcetone
        ? "Piranha solution (H2SO4 + H2O2 / Caro's acid) mixed with acetone instantaneously forms shock-detonating triacetone triperoxide (TATP) alongside violent exothermic oxidation, causing catastrophic vessel detonation."
        : `Piranha solution (${first.formulaOrAbbrev}) oxidizes organic solvent ${second.formulaOrAbbrev} violently and autocatalytically, causing instantaneous boiling sulfuric acid ejection and gas-pressure explosion.`,
      emergencyAndEngineeringControls: [
        "NEVER pour piranha into organic solvent waste carboys, and NEVER rinse piranha-wet glassware with acetone, iPrOH, or EtOH.",
        "Remove all organic squeeze bottles from the fume hood before preparing or using piranha solution.",
        "Wear full face shield, acid apron, and heavy neoprene gloves behind a lowered fume-hood sash.",
      ],
      safeAlternativesOrMitigation: [
        "Pre-clean and dry substrates completely of organic rinse solvents (water rinse thoroughly after acetone/iPrOH) BEFORE immersion in piranha.",
        "Dispose of cooled diluted piranha strictly as dedicated vented inorganic aqueous oxidizer/acid waste.",
      ],
      ruleSource: "ACS / University EHS Piranha + Organic Solvent Detonation Rule",
    };
  }

  // 8. Oxidizing Acid (HNO3 / HClO4 / aqua regia) + Alcohols (MeOH, EtOH, iPrOH, polyols)
  if (
    first.primaryGroup === "ACIDS_OXIDIZING" &&
    second.primaryGroup === "ALCOHOLS_POLYOLS_PROTIC"
  ) {
    return {
      severity: "CRITICAL",
      consequences: ["EXPLOSION_DETONATION", "THERMAL_RUNAWAY", "TOXIC_GAS_NO2", "PRESSURE_RUPTURE"],
      hazardousProducts: [
        "Shock-sensitive alkyl nitrates / perchlorate esters (RONO2 / ROClO3)",
        "NO2 / N2O4 (toxic brown nitrogen dioxide gas)",
        "CO2(g)",
      ],
      mechanismSummary: `${first.formulaOrAbbrev} + ${second.formulaOrAbbrev} undergoes autocatalytic oxidation and esterification (e.g., >5% HNO3 in ethanol 'nital' or nitric acid waste mixed with alcohols), often exhibiting a deceptive induction period followed by violent gas/detonation explosion.`,
      emergencyAndEngineeringControls: [
        "NEVER mix nitric acid or perchloric acid waste with alcohol/organic waste bottles.",
        "Never prepare >5% v/v HNO3 in ethanol (nital) or >3% in methanol, and never store nitric-alcohol mixtures in sealed containers.",
      ],
      safeAlternativesOrMitigation: [
        "Segregate spent HNO3 / HClO4 strictly into dedicated vented inorganic oxidizing acid waste.",
      ],
      ruleSource: "Bretherick Oxidizing Acid + Alcohol Explosion Rule",
    };
  }

  // 9. Oxidizing Acid (HNO3 / HClO4) + Acetone / Polar Aprotics / Ethers
  if (
    first.primaryGroup === "ACIDS_OXIDIZING" &&
    (second.reagentKey === "acetone" ||
      second.primaryGroup === "POLAR_APROTIC_AMIDES_SULFOXIDES" ||
      second.primaryGroup === "ETHERS_PEROXIDE_FORMERS")
  ) {
    return {
      severity: "CRITICAL",
      consequences: ["THERMAL_RUNAWAY", "EXPLOSION_DETONATION", "TOXIC_GAS_NO2", "PRESSURE_RUPTURE"],
      hazardousProducts: ["NO2 / N2O4(g)", "CO2(g)", "Unstable nitrated/oxidized intermediates"],
      mechanismSummary: `Concentrated ${first.formulaOrAbbrev} reacts violently (often after a short induction delay) with ${second.formulaOrAbbrev}, producing dense toxic NO2 fumes, rapid thermal runaway, and sealed-bottle explosion.`,
      emergencyAndEngineeringControls: [
        "Segregate nitric/perchloric acid strictly from acetone rinses, DMF/DMSO, and ether solvents.",
      ],
      safeAlternativesOrMitigation: [
        "Rinse organic-wet glassware thoroughly with water before nitric acid cleaning baths.",
      ],
      ruleSource: "Bretherick / EPA Group 2 Oxidizing Acid + Organic Solvent Rule",
    };
  }

  // 10. Peroxide-forming ethers (THF / Et2O / iPr2O / dioxane / DME) + Air / O2
  if (
    first.primaryGroup === "ETHERS_PEROXIDE_FORMERS" &&
    second.reagentKey === "air_o2" &&
    first.peroxideFormerClass !== "NONE"
  ) {
    const isClassA = first.peroxideFormerClass === "CLASS_A_SEVERE_STORAGE";
    return {
      severity: isClassA ? "CRITICAL" : "INCOMPATIBLE",
      consequences: ["PEROXIDE_AUTOOXIDATION", "EXPLOSION_DETONATION"],
      hazardousProducts: [
        "Alpha-ethereal hydroperoxides (ROOH)",
        "Shock- and heat-sensitive polymeric alkylidene/acetone peroxides",
      ],
      mechanismSummary: isClassA
        ? `${first.formulaOrAbbrev} is a Class A SEVERE peroxide former: exposure to atmospheric O2 generates insoluble crystalline peroxides that detonate from cap friction or mechanical shock WITHOUT distillation.`
        : `${first.formulaOrAbbrev} undergoes free-radical alpha-C–H autoxidation with O2/air (accelerated by light and absence of BHT inhibitor) to form high-boiling hydroperoxides/polyperoxides that concentrate and detonate violently during rotary evaporation or distillation to dryness.`,
      emergencyAndEngineeringControls: [
        "Date all ether containers upon receipt and opening; store under dry N2/Ar in amber/metal cans away from light.",
        "Test peroxide concentration (< 20–30 ppm) with peroxide test strips or 10% KI/AcOH BEFORE every distillation or rotary evaporation, and NEVER distill to dryness.",
        "If crystals, precipitate, or viscous oily layers are visible in an ether bottle, DO NOT open or move — contact EHS hazmat immediately.",
      ],
      safeAlternativesOrMitigation: [
        isClassA
          ? "Replace diisopropyl ether (iPr2O) with MTBE or 2-MeTHF."
          : "Use BHT-stabilized THF/Et2O, dry via solvent purification column (alumina) rather than Na/benzophenone stills, or substitute MTBE / CPME where feasible.",
      ],
      ruleSource: "Prudent Practices / Kelly (1996) Peroxide-Forming Ether Autoxidation Rule",
    };
  }

  // 11. Ethers (THF / Et2O / dioxane) + Pure H2O -> SAFE!
  if (first.primaryGroup === "ETHERS_PEROXIDE_FORMERS" && second.reagentKey === "h2o") {
    return {
      severity: "SAFE",
      consequences: [],
      hazardousProducts: [],
      mechanismSummary: `${first.formulaOrAbbrev} and liquid ${second.formulaOrAbbrev} are chemically compatible (standard aqueous-ether extraction or THF/H2O co-solvent medium). Ensure ether is pre-tested peroxide-free prior to subsequent organic-phase concentration.`,
      emergencyAndEngineeringControls: [
        "Verify ether phase < 30 ppm peroxides before evaporating organic extract.",
      ],
      safeAlternativesOrMitigation: [],
      ruleSource: "EPA/NOAA Ether + Water Compatibility Rule",
    };
  }

  // 12. RLi / Grignard / Pyrophoric Alkylmetals / Alkali Metals + Air/O2, H2O, or Alcohols (MeOH/EtOH)!
  if (
    first.primaryGroup === "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS" &&
    (second.primaryGroup === "WATER_AIR_AQUEOUS_OXIDANTS" ||
      second.primaryGroup === "ALCOHOLS_POLYOLS_PROTIC")
  ) {
    const isAir = second.reagentKey === "air_o2";
    const isAlkaliMetal = first.reagentKey === "alkali_metal";
    const isGrignard = first.reagentKey === "grignard";

    const gasTag: HazardConsequenceTag = isAlkaliMetal
      ? "FLAMMABLE_GAS_H2"
      : "FLAMMABLE_GAS_ALKANE";

    const gasName = isAlkaliMetal
      ? "H2(g) (hydrogen gas)"
      : isGrignard
        ? "Flammable alkane gas (CH4 / C2H6) + boiling ether vapor"
        : "Flammable alkane gas (butane / isobutane / methane) + LiOH/LiOR";

    return {
      severity: "CRITICAL",
      consequences: isAir
        ? ["PYROPHORIC_FIRE", "THERMAL_RUNAWAY"]
        : ["PYROPHORIC_FIRE", gasTag, "THERMAL_RUNAWAY"],
      hazardousProducts: isAir
        ? ["Spontaneous pyrophoric flame", "Corrosive metal oxide smoke (Li2O / MgO / Al2O3)"]
        : [gasName, "Autoignition flame in presence of air"],
      mechanismSummary: isAir
        ? `${first.formulaOrAbbrev} reacts exothermically and pyrophorically with atmospheric O2/moisture (spontaneous flame ignition in air for t-BuLi/RLi/R3Al; rapid peroxide/fire hazard for concentrated Grignards and K metal).`
        : `Uncontrolled contact of ${first.formulaOrAbbrev} with ${second.formulaOrAbbrev} causes instantaneous, intensely exothermic protolysis releasing ${gasName} above autoignition temperature.`,
      emergencyAndEngineeringControls: [
        "Transfer strictly via gas-tight syringe or cannula under dry N2 or Ar positive pressure; never pour in open air.",
        "Wear flame-resistant Nomex/100% cotton lab coat (never synthetic polyester underneath), face shield, and keep Class D (dry powder / Met-L-X / dry sand) extinguisher at hand.",
      ],
      safeAlternativesOrMitigation: [
        "Quench excess reagent ONLY under inert N2/Ar blanket at 0 °C (or -78 °C for t-BuLi) using dropwise hindered alcohol (iPrOH or t-BuOH) diluted in hydrocarbon/THF prior to MeOH or aq. NH4Cl.",
      ],
      ruleSource: "Prudent Practices / ACS Pyrophoric Organometallic Handling & Quench Rule",
    };
  }

  // 13. Pyrophoric Hydrogenation Catalysts (Pd/C, Pt/C, Raney Ni) + Air/O2 or Alcohols (MeOH/EtOH/iPrOH)!
  if (first.primaryGroup === "PYROPHORIC_HYDROGENATION_CATALYSTS") {
    if (second.reagentKey === "h2o") {
      return {
        severity: "SAFE",
        consequences: [],
        hazardousProducts: [],
        mechanismSummary: `Water (${second.formulaOrAbbrev}) safely wets and passivates ${first.formulaOrAbbrev} against air contact, suppressing pyrophoric ignition.`,
        emergencyAndEngineeringControls: [
          "Keep spent Pd/C or Raney Ni continuously submerged under water until disposal.",
        ],
        safeAlternativesOrMitigation: [],
        ruleSource: "Catalytic Hydrogenation Safety Wet-Passivation Rule",
      };
    }

    if (
      second.reagentKey === "air_o2" ||
      second.primaryGroup === "ALCOHOLS_POLYOLS_PROTIC"
    ) {
      return {
        severity: "CRITICAL",
        consequences: ["PYROPHORIC_FIRE"],
        hazardousProducts: [
          "Catalytic flash fire (nearly invisible blue MeOH flame)",
          "H2 / alcohol vapor deflagration",
        ],
        mechanismSummary:
          second.reagentKey === "air_o2"
            ? `Finely divided ${first.formulaOrAbbrev} (especially bearing adsorbed H2) rapidly oxidizes upon air exposure, glowing incandescently and igniting any residual organic solvent or filter paper.`
            : `Combining dry ${first.formulaOrAbbrev} with ${second.formulaOrAbbrev} in the presence of air—or pulling air through a ${first.formulaOrAbbrev} + ${second.formulaOrAbbrev} Celite filter cake—catalytically ignites alcohol vapor and adsorbed H2 immediately (#1 cause of academic synthetic lab fires).`,
        emergencyAndEngineeringControls: [
          "NEVER add dry Pd/C powder into a flask already containing MeOH/EtOH vapor in air: purge the empty flask with N2 first, charge Pd/C (or use 50% water-wet Pd/C), re-purge with N2, and introduce solvent down the flask wall under N2.",
          "During post-hydrogenation filtration, purge H2 3x with N2 first and NEVER pull air through the Celite/Pd-C cake until dry; keep cake submerged and displace MeOH with H2O.",
        ],
        safeAlternativesOrMitigation: [
          "Purchase 50% water-wet Pd/C paste instead of dry powder whenever trace water is tolerated.",
          "Submerge spent catalyst/Celite immediately in a dedicated water-filled 'Spent Pd/C' waste jar.",
        ],
        ruleSource: "ACS / Process Safety Pyrophoric Pd/C + Air/Methanol Flash-Fire Rule",
      };
    }
  }

  // 14. Organolithium (RLi) + Ether (THF / Et2O) -> CAUTION above 0 °C (alpha-lithiation cleavage), SAFE in hexane!
  if (first.reagentKey === "rli" && second.primaryGroup === "ETHERS_PEROXIDE_FORMERS") {
    return {
      severity: "CAUTION",
      consequences: ["FLAMMABLE_GAS_ALKANE"],
      onsetTemperatureC: 0,
      hazardousProducts: ["Ethylene gas (CH2=CH2)", "Lithium enolate of acetaldehyde"],
      mechanismSummary: `${first.formulaOrAbbrev} is routinely used in ${second.formulaOrAbbrev} at -78 °C under N2/Ar, but warming above 0 °C causes exothermic alpha-deprotonation and reverse-[3+2] cleavage of THF/ether releasing ethylene gas (t1/2 ~8–40 min at 20 °C for s-BuLi/t-BuLi).`,
      emergencyAndEngineeringControls: [
        "Maintain cryogenic bath (-78 °C to -40 °C) under N2/Ar when using RLi in THF; never store RLi solutions in THF at ambient temperature.",
      ],
      safeAlternativesOrMitigation: [
        "Store bulk organolithiums only in dry hydrocarbon solvents (hexanes/pentane/cyclohexane).",
      ],
      ruleSource: "Organolithium-THF Cryogenic Stability Rule",
    };
  }
  if (first.reagentKey === "rli" && second.reagentKey === "hydrocarbon") {
    return {
      severity: "SAFE",
      consequences: [],
      hazardousProducts: [],
      mechanismSummary:
        "Dry saturated hydrocarbon solvents (hexanes/pentane/toluene under inert N2/Ar) are the standard inert carrier media for organolithium reagents.",
      emergencyAndEngineeringControls: [
        "Maintain dry inert N2/Ar atmosphere to exclude air and moisture.",
      ],
      safeAlternativesOrMitigation: [],
      ruleSource: "Organolithium Hydrocarbon Carrier Compatibility Rule",
    };
  }
  if (
    first.reagentKey === "grignard" &&
    (second.primaryGroup === "ETHERS_PEROXIDE_FORMERS" || second.reagentKey === "hydrocarbon")
  ) {
    return {
      severity: "SAFE",
      consequences: [],
      hazardousProducts: [],
      mechanismSummary: `Anhydrous peroxide-free ${second.formulaOrAbbrev} under inert N2/Ar is the standard coordinating solvent medium for Grignard reagents.`,
      emergencyAndEngineeringControls: [
        "Ensure ether solvent is strictly anhydrous and < 20 ppm peroxides under N2.",
      ],
      safeAlternativesOrMitigation: [],
      ruleSource: "Grignard Ether Solvent Compatibility Rule",
    };
  }

  // 15. Azides (NaN3 / TMSN3) + Halogenated Solvents (DCM / CHCl3) -> explosive diazidomethane!
  if (
    first.reagentKey === "nan3" &&
    second.primaryGroup === "HALOGENATED_SOLVENTS"
  ) {
    return {
      severity: "CRITICAL",
      consequences: ["EXPLOSION_DETONATION"],
      hazardousProducts: ["CH2(N3)2 (diazidomethane) / CH(N3)3 — shock-sensitive high explosives"],
      mechanismSummary: `Azide ion (${first.formulaOrAbbrev}) reacts with ${second.formulaOrAbbrev} (especially DCM and CHCl3 in biphasic or polar media) to form volatile, shock-explosive diazidomethane CH2(N3)2, which detonates violently in rotary evaporators.`,
      emergencyAndEngineeringControls: [
        "NEVER run sodium azide reactions in DCM/CHCl3, and NEVER extract unquenched azide reaction mixtures with DCM without removing excess N3- in the aqueous phase first.",
      ],
      safeAlternativesOrMitigation: [
        "Use EtOAc, MTBE, or toluene instead of DCM for organic extractions of azide-containing mixtures.",
      ],
      ruleSource: "Bretherick / OPRD Azide + Dichloromethane Diazidomethane Detonation Rule",
    };
  }

  // 16. Alkali Metals / RLi / LiAlH4 + Halogenated Solvents (DCM / CHCl3 / CCl4) -> shock detonation!
  if (
    (first.primaryGroup === "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS" ||
      first.reagentKey === "lialh4" ||
      first.reagentKey === "nah" ||
      first.reagentKey === "kh") &&
    second.primaryGroup === "HALOGENATED_SOLVENTS"
  ) {
    return {
      severity: "CRITICAL",
      consequences: ["CARBENE_SHOCK_EXPLOSION", "EXPLOSION_DETONATION"],
      hazardousProducts: ["Carbene / radical intermediates", "Metal halides + carbon soot detonation wave"],
      mechanismSummary: `${first.formulaOrAbbrev} + ${second.formulaOrAbbrev} forms shock-sensitive halomethylmetal/carbene species and undergoes violent radical dehalogenation detonation (NEVER dry DCM, CHCl3, or CCl4 over Na/K metal!).`,
      emergencyAndEngineeringControls: [
        "Never bring alkali metals, RLi, or LiAlH4 into contact with DCM, CHCl3, or CCl4.",
      ],
      safeAlternativesOrMitigation: [
        "Dry halogenated solvents strictly over activated 3Å/4Å molecular sieves or CaH2 (never Na/benzophenone).",
      ],
      ruleSource: "Bretherick Alkali Metal / Organometallic + Halocarbon Detonation Rule",
    };
  }

  // 17. DMSO + Acyl / Sulfonyl / Phosphorus / Silyl Halides (SOCl2, (COCl)2, POCl3, AcCl) -> Swern thermal runaway!
  if (
    first.reagentKey === "dmso" &&
    second.primaryGroup === "ACYL_SULFONYL_PHOSPHORUS_HALIDES"
  ) {
    return {
      severity: "CRITICAL",
      consequences: ["THERMAL_RUNAWAY", "EXPLOSION_DETONATION", "CORROSIVE_GAS_HCL_SO2", "PRESSURE_RUPTURE"],
      onsetTemperatureC: -40,
      hazardousProducts: ["CO(g)", "CO2(g)", "HCl(g)", "Chloromethyl methyl sulfide", "Dimethyl sulfide"],
      mechanismSummary: `DMSO reacts explosively with ${second.formulaOrAbbrev} above -40 °C via violently exothermic alkoxysulfonium / Pummerer decomposition.`,
      emergencyAndEngineeringControls: [
        "NEVER mix neat DMSO with SOCl2, (COCl)2, POCl3, or AcCl at ambient temperature.",
        "For intentional Swern oxidations, pre-dilute both reagents in DCM and maintain internal temperature strictly <= -60 °C (-78 °C bath) with active temperature monitoring.",
      ],
      safeAlternativesOrMitigation: [
        "Consider Dess-Martin periodinane (DMP) or TEMPO/BAIB oxidation at 0–25 °C when cryogenic control is impractical.",
      ],
      ruleSource: "Bretherick / Swern Oxidation Cryogenic Runaway Rule",
    };
  }

  // 18. CHCl3 + Strong Caustic Bases (NaOH / KOH / KOtBu) -> exothermic dichlorocarbene runaway!
  if (
    first.reagentKey === "chcl3" &&
    second.primaryGroup === "BASES_CAUSTICS_ALKALI"
  ) {
    return {
      severity: "INCOMPATIBLE",
      consequences: ["CARBENE_SHOCK_EXPLOSION", "THERMAL_RUNAWAY", "PRESSURE_RUPTURE"],
      hazardousProducts: ["Dichlorocarbene (:CCl2)", "CO(g) (carbon monoxide)", "Phosgene / trichloromethyl anions"],
      mechanismSummary: `Chloroform (${first.formulaOrAbbrev}) + strong base (${second.formulaOrAbbrev}) undergoes exothermic alpha-elimination to dichlorocarbene (and violent runaway condensation if acetone is co-present in mixed waste).`,
      emergencyAndEngineeringControls: [
        "Keep chloroform waste segregated from strong caustic bases and acetone + base mixtures.",
      ],
      safeAlternativesOrMitigation: [
        "Neutralize basic aqueous phases or avoid combining strong alkali with CHCl3 in closed containers.",
      ],
      ruleSource: "Bretherick Chloroform + Strong Base Dichlorocarbene / Waste Runaway Rule",
    };
  }

  return null;
}

interface GroupPairRule {
  g1: ReactiveHazardGroupId;
  g2: ReactiveHazardGroupId;
  severity: IncompatibilitySeverity;
  consequences: HazardConsequenceTag[];
  hazardousProducts: string[];
  mechanismSummary: string;
  controls: string[];
  mitigation: string[];
}

const GROUP_MATRIX_RULES: readonly GroupPairRule[] = [
  // Group 1 (Strong non-oxidizing acids) interactions
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "BASES_CAUSTICS_ALKALI",
    severity: "INCOMPATIBLE",
    consequences: ["EXOTHERMIC_NEUTRALIZATION", "PRESSURE_RUPTURE"],
    hazardousProducts: ["Superheated steam / boiling corrosive splatter"],
    mechanismSummary:
      "Rapid strong acid–strong base neutralization releases ~57 kJ/mol H2O formed, causing localized boiling and corrosive liquid ejection.",
    controls: ["Perform neutralizations only after 5–10x aqueous dilution at 0 °C with slow addition."],
    mitigation: ["Use dilute NaHCO3 or ice-cooled dilute NaOH for controlled pH adjustment."],
  },
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "AMINES_ORGANIC_BASES",
    severity: "INCOMPATIBLE",
    consequences: ["EXOTHERMIC_NEUTRALIZATION"],
    hazardousProducts: ["Dense ammonium salt fumes", "Localized boiling splatter"],
    mechanismSummary: "Concentrated mineral acids protonate neat organic amines with intense exotherm and corrosive mist.",
    controls: ["Cool to 0 °C and dilute both acid and amine before neutralizing."],
    mitigation: ["Use ice-cold dilute aqueous HCl for amine extraction washes."],
  },
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "STRONG_OXIDIZERS_PEROXIDES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "TOXIC_GAS_CL2"],
    hazardousProducts: ["Unstable peracids / ClO2 / Cl2 / O2 surge"],
    mechanismSummary:
      "Strong acids destabilize peroxides, chlorates, and permanganates into shock-sensitive or toxic oxidizing anhydrides/gases (e.g., Mn2O7, ClO2, Cl2).",
    controls: ["Never mix concentrated mineral acids with chlorates, solid KMnO4, or unstabilized peroxides."],
    mitigation: ["Segregate acid waste from oxidizer waste streams."],
  },
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "STRONG_REDUCING_HYDRIDES",
    severity: "CRITICAL",
    consequences: ["FLAMMABLE_GAS_H2", "THERMAL_RUNAWAY", "PYROPHORIC_FIRE"],
    hazardousProducts: ["H2(g) (flammable hydrogen gas)", "Ignition flame"],
    mechanismSummary: "Acids protonate metal hydrides violently, releasing stoichiometric H2 gas and heat sufficient to autoignite.",
    controls: ["Quench excess hydride completely with hindered alcohol/water BEFORE any acidic workup."],
    mitigation: ["Verify cessation of H2 bubbling prior to acidifying workup mixtures."],
  },
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    severity: "CRITICAL",
    consequences: ["PYROPHORIC_FIRE", "FLAMMABLE_GAS_ALKANE", "EXPLOSION_DETONATION"],
    hazardousProducts: ["Flammable alkane / H2 gas", "Violent fire/explosion"],
    mechanismSummary: "Strong acids react explosively with organometallics and alkali metals.",
    controls: ["Never add strong acid to unquenched organometallic or alkali-metal mixtures."],
    mitigation: ["Quench slowly at 0 °C under N2 with iPrOH followed by sat. aq. NH4Cl first."],
  },
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "CYANIDES_NITRILES_TOXIC_GAS_SALTS",
    severity: "CRITICAL",
    consequences: ["TOXIC_GAS_HCN"],
    hazardousProducts: ["HCN(g) or H2S(g) — acutely lethal toxic gas"],
    mechanismSummary: "Acids liberate lethal HCN or H2S gas from inorganic cyanides and sulfides.",
    controls: ["Maintain strict alkaline pH >= 12; never acidify."],
    mitigation: ["Segregate cyanides/sulfides into dedicated alkaline inorganic waste."],
  },
  {
    g1: "ACIDS_STRONG_NON_OXIDIZING",
    g2: "AZIDES_DIAZO_HIGH_ENERGY",
    severity: "CRITICAL",
    consequences: ["TOXIC_EXPLOSIVE_GAS_HN3", "EXPLOSION_DETONATION"],
    hazardousProducts: ["HN3(g) / N2 surge / explosive decomposition"],
    mechanismSummary: "Strong acids convert azides/diazo compounds into toxic, shock-explosive HN3 or violent gas surge.",
    controls: ["Keep azide solutions alkaline (pH 9–11); handle diazo reagents behind blast shield."],
    mitigation: ["Quench diazomethane only cautiously with dilute AcOH in Et2O at 0 °C; never acidify bulk NaN3."],
  },

  // Group 2 (Oxidizing acids) additional group interactions
  {
    g1: "ACIDS_OXIDIZING",
    g2: "ACIDS_WEAK_CARBOXYLIC",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "TOXIC_GAS_NO2", "PRESSURE_RUPTURE"],
    hazardousProducts: ["NO2(g)", "CO2(g)", "Shock-sensitive acyl nitrates (with anhydrides)"],
    mechanismSummary: "Oxidizing acids (HNO3) oxidize formic/carboxylic acids autocatalytically with gas surge.",
    controls: ["Do not store nitric acid mixtures with formic or acetic acid in closed vessels."],
    mitigation: ["Segregate oxidizing inorganic acids from organic carboxylic acid waste."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "BASES_CAUSTICS_ALKALI",
    severity: "INCOMPATIBLE",
    consequences: ["EXOTHERMIC_NEUTRALIZATION", "PRESSURE_RUPTURE"],
    hazardousProducts: ["Boiling acid/alkali splatter", "NOx mist"],
    mechanismSummary: "Violent exothermic neutralization of concentrated oxidizing mineral acids.",
    controls: ["Dilute onto crushed ice first before slow neutralization."],
    mitigation: ["Neutralize only highly diluted (< 1 M) solutions at 0 °C."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "AMINES_ORGANIC_BASES",
    severity: "CRITICAL",
    consequences: ["EXPLOSION_DETONATION", "THERMAL_RUNAWAY", "TOXIC_GAS_NO2"],
    hazardousProducts: ["NO2(g)", "Hypergolic flame / explosive ammonium nitrate/perchlorate salts"],
    mechanismSummary: "Fuming/conc. HNO3 and HClO4 react hypergolically or form shock-explosive salts with amines and hydrazine.",
    controls: ["Never combine concentrated HNO3 or HClO4 with neat organic amines or hydrazine."],
    mitigation: ["Segregate amine waste strictly from oxidizing mineral acids."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "STRONG_REDUCING_HYDRIDES",
    severity: "CRITICAL",
    consequences: ["EXPLOSION_DETONATION", "PYROPHORIC_FIRE", "FLAMMABLE_GAS_H2"],
    hazardousProducts: ["H2(g)", "NO2(g)", "Detonation"],
    mechanismSummary: "Oxidizing acids + metal hydrides cause instantaneous ignition and detonation.",
    controls: ["Absolute physical and procedural segregation required."],
    mitigation: ["Quench hydrides fully with alcohol/water before any inorganic acid contact."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    severity: "CRITICAL",
    consequences: ["EXPLOSION_DETONATION", "PYROPHORIC_FIRE"],
    hazardousProducts: ["Detonation", "NO2(g)"],
    mechanismSummary: "Hypergolic detonation upon contact of oxidizing acids with organometallics or alkali metals.",
    controls: ["Absolute segregation required."],
    mitigation: ["Quench organometallics under N2 with iPrOH first."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "PYROPHORIC_HYDROGENATION_CATALYSTS",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "TOXIC_GAS_NO2"],
    hazardousProducts: ["NO2(g)", "Catalytic ignition of carbon support"],
    mechanismSummary: "Concentrated oxidizing acids oxidize activated carbon catalyst supports with exothermic NO2 evolution.",
    controls: ["Do not add conc. HNO3/HClO4 directly onto dry Pd/C carbon supports."],
    mitigation: ["Keep spent Pd/C wet with water for precious-metal refining."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "CYANIDES_NITRILES_TOXIC_GAS_SALTS",
    severity: "CRITICAL",
    consequences: ["TOXIC_GAS_HCN", "TOXIC_GAS_NO2"],
    hazardousProducts: ["HCN(g)", "NO2(g)"],
    mechanismSummary: "Evolves lethal HCN and NO2 gases simultaneously.",
    controls: ["Never acidify cyanides/sulfides."],
    mitigation: ["Maintain cyanides at pH >= 12."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "AZIDES_DIAZO_HIGH_ENERGY",
    severity: "CRITICAL",
    consequences: ["TOXIC_EXPLOSIVE_GAS_HN3", "EXPLOSION_DETONATION"],
    hazardousProducts: ["HN3(g)", "NO2(g)", "Detonation"],
    mechanismSummary: "Forms toxic, shock-explosive HN3 and oxidizing mixtures.",
    controls: ["Never mix oxidizing acids with azides."],
    mitigation: ["Segregate azides into alkaline heavy-metal-free waste."],
  },
  {
    g1: "ACIDS_OXIDIZING",
    g2: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "TOXIC_GAS_NO2", "PRESSURE_RUPTURE"],
    hazardousProducts: ["NO2(g)", "CO2(g)", "Nitrated organics"],
    mechanismSummary: "Oxidizing mineral acids oxidize ketones, aldehydes, and unsaturated hydrocarbons exothermically.",
    controls: ["Never dispose of HNO3/HClO4 into organic solvent waste carboys."],
    mitigation: ["Collect oxidizing acids in dedicated vented inorganic acid waste."],
  },

  // Group 3 (Weak carboxylic acids) interactions
  {
    g1: "ACIDS_WEAK_CARBOXYLIC",
    g2: "BASES_CAUSTICS_ALKALI",
    severity: "CAUTION",
    consequences: ["EXOTHERMIC_NEUTRALIZATION"],
    hazardousProducts: ["Neutralization heat"],
    mechanismSummary: "Moderate neutralization exotherm between carboxylic acids and strong bases.",
    controls: ["Add slowly with cooling when neat or concentrated."],
    mitigation: ["Dilute with water or cool in an ice bath."],
  },
  {
    g1: "ACIDS_WEAK_CARBOXYLIC",
    g2: "STRONG_REDUCING_HYDRIDES",
    severity: "CRITICAL",
    consequences: ["FLAMMABLE_GAS_H2", "THERMAL_RUNAWAY"],
    hazardousProducts: ["H2(g) surge"],
    mechanismSummary: "Carboxylic acids react rapidly with NaH/LiAlH4 to evolve flammable H2 gas.",
    controls: ["Cool to 0 °C under N2 with active fume-hood venting if intentionally reducing acids."],
    mitigation: ["Add substrate dropwise to cooled hydride suspension under N2."],
  },
  {
    g1: "ACIDS_WEAK_CARBOXYLIC",
    g2: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    severity: "CRITICAL",
    consequences: ["PYROPHORIC_FIRE", "FLAMMABLE_GAS_ALKANE", "THERMAL_RUNAWAY"],
    hazardousProducts: ["Flammable alkane/H2 gas", "Ignition"],
    mechanismSummary: "Rapid exothermic protolysis of pyrophoric organometallics or alkali metals by carboxylic acids.",
    controls: ["Never quench neat RLi/alkali metal with acetic acid."],
    mitigation: ["Quench with hindered alcohol (iPrOH/t-BuOH) under N2 at 0 °C first."],
  },
  {
    g1: "ACIDS_WEAK_CARBOXYLIC",
    g2: "CYANIDES_NITRILES_TOXIC_GAS_SALTS",
    severity: "CRITICAL",
    consequences: ["TOXIC_GAS_HCN"],
    hazardousProducts: ["HCN(g) or H2S(g)"],
    mechanismSummary: "Even weak carboxylic acids (pKa ~3.7–4.8) quantitatively protonate CN- (HCN pKa 9.21) into lethal HCN gas.",
    controls: ["Never add AcOH, formic acid, or citric acid to cyanide solutions unless inside engineered HCN-trapped reactor."],
    mitigation: ["Maintain cyanide waste strictly at pH >= 12."],
  },
  {
    g1: "ACIDS_WEAK_CARBOXYLIC",
    g2: "AZIDES_DIAZO_HIGH_ENERGY",
    severity: "CRITICAL",
    consequences: ["TOXIC_EXPLOSIVE_GAS_HN3"],
    hazardousProducts: ["HN3(g) (hydrazoic acid)"],
    mechanismSummary: "Carboxylic acids (pKa <= 4.76) protonate NaN3 (HN3 pKa ~4.65) to release toxic, explosive HN3 vapor.",
    controls: ["Do not acidify aqueous sodium azide mixtures with acetic or formic acid in unvented/rotovapped systems."],
    mitigation: ["Keep aqueous azide workups basic (pH >= 9)."],
  },

  // Group 6 (Strong oxidizers & peroxides) interactions
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "AMINES_ORGANIC_BASES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "EXPLOSION_DETONATION"],
    hazardousProducts: ["Violent oxidation gases", "Nitrogen oxides / chloramines"],
    mechanismSummary: "Strong oxidizers (CrO3, KMnO4, conc. H2O2, bleach) violently oxidize or ignite amines and hydrazine.",
    controls: ["Never add neat amines to strong oxidizers; note CrO3 added directly to dry pyridine ignites (Collins order-of-addition hazard!)."],
    mitigation: ["For Collins reagent, add CrO3 slowly to ice-cold DCM/pyridine with vigorous stirring under N2, or use DMP/Swern."],
  },
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "STRONG_REDUCING_HYDRIDES",
    severity: "CRITICAL",
    consequences: ["EXPLOSION_DETONATION", "PYROPHORIC_FIRE"],
    hazardousProducts: ["Redox detonation / flame"],
    mechanismSummary: "Direct mixing of strong oxidizers/peroxides with metal hydrides causes violent redox detonation.",
    controls: ["Keep hydrides and oxidizers strictly separated during storage, quench, and disposal."],
    mitigation: ["Quench hydrides and peroxides separately before disposal."],
  },
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    severity: "CRITICAL",
    consequences: ["EXPLOSION_DETONATION", "PYROPHORIC_FIRE"],
    hazardousProducts: ["Redox detonation / pyrophoric flame"],
    mechanismSummary: "Explosive reaction between strong oxidizers/peroxides and organometallics or alkali metals.",
    controls: ["Never expose organometallics to peroxides at ambient temperature."],
    mitigation: ["Destroy ether peroxides completely before preparing Grignards or organolithium solutions."],
  },
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "PYROPHORIC_HYDROGENATION_CATALYSTS",
    severity: "CRITICAL",
    consequences: ["THERMAL_RUNAWAY", "PYROPHORIC_FIRE", "PRESSURE_RUPTURE"],
    hazardousProducts: ["Rapid catalytic O2 evolution", "Ignition"],
    mechanismSummary: "Pd/C, Pt/C, and Raney Ni catalytically decompose peroxides (H2O2/mCPBA) with violent O2 surge and ignition.",
    controls: ["Never mix hydrogenation catalysts with peroxides or oxidizer waste."],
    mitigation: ["Dispose of spent catalysts separately submerged in water."],
  },
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "ALCOHOLS_POLYOLS_PROTIC",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "PYROPHORIC_FIRE"],
    hazardousProducts: ["Ignition flame (e.g., CrO3 + EtOH or KMnO4 + glycerol)", "Organic peroxides"],
    mechanismSummary: "Solid/concentrated strong oxidizers (CrO3, KMnO4, piranha, NaClO3) ignite alcohols and polyols spontaneously.",
    controls: ["Never add solid CrO3 or KMnO4 directly to neat alcohols or polyols."],
    mitigation: ["Pre-dissolve or suspend oxidizers in appropriate inert media with cooling."],
  },
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "ETHERS_PEROXIDE_FORMERS",
    severity: "INCOMPATIBLE",
    consequences: ["PEROXIDE_AUTOOXIDATION", "EXPLOSION_DETONATION"],
    hazardousProducts: ["Concentrated ether peroxides", "Fire/explosion"],
    mechanismSummary: "Strong oxidizers accelerate ether peroxidation and risk violent oxidative ignition.",
    controls: ["Segregate strong inorganic oxidizers from ethereal solvents."],
    mitigation: ["Quench excess mCPBA/H2O2 with aq. Na2SO3/Na2S2O3 before concentrating organic ether extracts!"],
  },
  {
    g1: "STRONG_OXIDIZERS_PEROXIDES",
    g2: "KETONES_ALDEHYDES_ESTERS_HYDROCARBONS",
    severity: "INCOMPATIBLE",
    consequences: ["EXPLOSION_DETONATION", "THERMAL_RUNAWAY"],
    hazardousProducts: ["Cyclic ketone peroxides (from H2O2 + acetone)", "Fire/explosion"],
    mechanismSummary: "Concentrated peroxides + ketones (especially acetone) form shock-detonating cyclic organic peroxides; strong oxidizers ignite organics.",
    controls: ["NEVER mix H2O2 or oxidizer solutions with acetone waste!"],
    mitigation: ["Keep inorganic oxidizer waste strictly free of acetone and organic solvents."],
  },

  // Group 7 (Strong reducing hydrides) remaining interactions
  {
    g1: "STRONG_REDUCING_HYDRIDES",
    g2: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "FLAMMABLE_GAS_H2"],
    hazardousProducts: ["H2(g)", "Exothermic decomposition gases"],
    mechanismSummary: "Strong metal hydrides can undergo exothermic runaway decomposition in polar aprotic amide/sulfoxide solvents upon heating.",
    controls: ["Perform calorimetry before combining hydrides with polar aprotic solvents; never heat NaH/KH in DMF/DMSO/DMAc."],
    mitigation: ["Use THF or 2-MeTHF as solvent medium for hydride deprotonations."],
  },
  {
    g1: "STRONG_REDUCING_HYDRIDES",
    g2: "ALCOHOLS_POLYOLS_PROTIC",
    severity: "INCOMPATIBLE",
    consequences: ["FLAMMABLE_GAS_H2", "THERMAL_RUNAWAY"],
    hazardousProducts: ["H2(g) (flammable hydrogen gas)", "Metal alkoxides"],
    mechanismSummary: "Rapid alcoholysis of reactive metal hydrides (NaH, KH, LiAlH4) releases large volumes of flammable H2 and heat.",
    controls: ["Cool to 0 °C under N2/Ar blanket and add hindered alcohol (iPrOH) dropwise when intentionally quenching."],
    mitigation: ["Never dump bulk MeOH onto uncooled NaH or LiAlH4 in open air."],
  },
  {
    g1: "STRONG_REDUCING_HYDRIDES",
    g2: "WATER_AIR_AQUEOUS_OXIDANTS",
    severity: "CRITICAL",
    consequences: ["FLAMMABLE_GAS_H2", "PYROPHORIC_FIRE"],
    hazardousProducts: ["H2(g)", "Spontaneous hydrogen flame"],
    mechanismSummary: "Reactive metal hydrides (NaH, KH, LiAlH4, DIBAL-H) react violently with water, igniting evolved H2 gas.",
    controls: ["Exclude moisture during storage/reaction; follow Fieser or dropwise iPrOH under N2 quench at 0 °C."],
    mitigation: ["Keep dry sand / Class D fire extinguisher accessible; never use water on a metal hydride fire."],
  },
  {
    g1: "STRONG_REDUCING_HYDRIDES",
    g2: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "FLAMMABLE_GAS_H2"],
    hazardousProducts: ["H2(g)", "Volatile hydrides (PH3 / HCl)"],
    mechanismSummary: "Violent exothermic reduction of neat acyl or phosphorus halides by strong metal hydrides (can evolve pyrophoric PH3 from PCl3/POCl3).",
    controls: ["Never mix neat acyl/phosphorus halides with metal hydrides."],
    mitigation: ["Convert acyl halides to esters first or run highly diluted at -78 to 0 °C under N2."],
  },

  // Group 8 (Organometallics / Alkali metals) remaining interactions
  {
    g1: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    g2: "AZIDES_DIAZO_HIGH_ENERGY",
    severity: "CRITICAL",
    consequences: ["EXPLOSION_DETONATION"],
    hazardousProducts: ["Shock-sensitive metal azides / triazenes"],
    mechanismSummary: "Organometallics and alkali metals form shock-sensitive explosive intermediates with azides/diazo compounds at ambient temperature.",
    controls: ["Keep strictly cryogenic and diluted only if following validated literature protocol behind blast shield."],
    mitigation: ["Avoid combining unstabilized azides with pyrophoric organometallics."],
  },
  {
    g1: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    g2: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY"],
    hazardousProducts: ["Exothermic nucleophilic addition / dimsyl decomposition products"],
    mechanismSummary: "Neat or ambient addition of RLi/Grignards to DMF or DMSO is strongly exothermic (controlled Bouveault formylation with DMF requires <= 0 °C in THF/Et2O).",
    controls: ["Never use DMF or DMSO as bulk solvent for RLi or Grignard reagents."],
    mitigation: ["Add stoichiometric DMF dropwise at -78 °C to 0 °C in THF/Et2O when formylating."],
  },
  {
    g1: "PYROPHORIC_ORGANOMETALLICS_ALKALI_METALS",
    g2: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY"],
    hazardousProducts: ["Violent exothermic substitution / radical coupling"],
    mechanismSummary: "Uncontrolled mixing of RLi/alkali metals with neat acyl or phosphorus halides causes violent thermal runaway.",
    controls: ["Run diluted in anhydrous THF/Et2O at -78 °C under N2."],
    mitigation: ["Use Weinreb amides + RMgX/RLi at 0 °C for controlled ketone synthesis."],
  },

  // Group 17 (Acyl / Sulfonyl / Phosphorus halides) interactions
  {
    g1: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    g2: "WATER_AIR_AQUEOUS_OXIDANTS",
    severity: "INCOMPATIBLE",
    consequences: ["EXOTHERMIC_HYDROLYSIS", "CORROSIVE_GAS_HCL_SO2", "PRESSURE_RUPTURE"],
    hazardousProducts: ["HCl(g)", "SO2(g) (from SOCl2)", "CO(g) + CO2(g) (from (COCl)2)"],
    mechanismSummary:
      "Water-reactive acyl/phosphorus/thionyl halides hydrolyze violently (often after a brief biphasic induction lag), ejecting corrosive HCl and SO2/CO gas.",
    controls: ["NEVER add small amounts of water into bulk neat SOCl2, (COCl)2, or POCl3; pour/drip halide slowly onto large excess crushed ice/aq. NaHCO3 in fume hood."],
    mitigation: ["Destructive alcoholysis with iPrOH at 0 °C under N2 followed by cold aq. NaHCO3 provides smoother gas control."],
  },
  {
    g1: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    g2: "BASES_CAUSTICS_ALKALI",
    severity: "INCOMPATIBLE",
    consequences: ["EXOTHERMIC_HYDROLYSIS", "EXOTHERMIC_NEUTRALIZATION", "PRESSURE_RUPTURE"],
    hazardousProducts: ["Boiling corrosive splatter", "CO / SO2 gas"],
    mechanismSummary: "Direct mixing of neat acyl/phosphorus halides with concentrated caustic bases causes violent boiling exotherm.",
    controls: ["Quench halides only into ice-cold dilute aqueous NaHCO3/Na2CO3."],
    mitigation: ["Pre-dilute in inert organic solvent (DCM/toluene) and cool to 0 °C."],
  },
  {
    g1: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    g2: "AMINES_ORGANIC_BASES",
    severity: "INCOMPATIBLE",
    consequences: ["EXOTHERMIC_NEUTRALIZATION"],
    hazardousProducts: ["Intense acylation exotherm", "Corrosive HCl/amine hydrochloride smoke"],
    mechanismSummary: "Neat mixing of acyl/sulfonyl/phosphorus halides with amines causes violent boiling acylation.",
    controls: ["Run in inert solvent (DCM/THF) at 0 °C with dropwise halide addition."],
    mitigation: ["Control addition rate to keep internal temperature < 10 °C."],
  },
  {
    g1: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    g2: "POLAR_APROTIC_AMIDES_SULFOXIDES",
    severity: "INCOMPATIBLE",
    consequences: ["THERMAL_RUNAWAY", "CORROSIVE_GAS_HCL_SO2"],
    hazardousProducts: ["Vilsmeier iminium exotherm", "SO2 / CO(g)", "Trace carcinogenic dimethylcarbamoyl chloride (DMF + SOCl2)"],
    mechanismSummary:
      "Bulk DMF/DMAc reacts exothermically with SOCl2/(COCl)2/POCl3 (Vilsmeier-Haack activation; DMF + SOCl2 also forms trace carcinogenic dimethylcarbamoyl chloride).",
    controls: ["Use only catalytic DMF (1–2 drops) in inert DCM/toluene for acid chloride synthesis; never use neat DMF with bulk SOCl2 without cooling."],
    mitigation: ["Use (COCl)2 in DCM with 1 mol% DMF at 0 °C."],
  },
  {
    g1: "ACYL_SULFONYL_PHOSPHORUS_HALIDES",
    g2: "ALCOHOLS_POLYOLS_PROTIC",
    severity: "CAUTION",
    consequences: ["EXOTHERMIC_HYDROLYSIS", "CORROSIVE_GAS_HCL_SO2"],
    hazardousProducts: ["HCl(g)", "SO2(g) / CO(g)"],
    mechanismSummary: "Alcoholysis of SOCl2, (COCl)2, or AcCl is exothermic and evolves corrosive HCl/SO2 gas.",
    controls: ["Cool alcohol to 0 °C in a vented fume hood and add halide dropwise."],
    mitigation: ["Scrub evolved HCl/SO2 gas through an alkaline trap on scale."],
  },
];

function lookupGroupPairRule(
  groupA: ReactiveHazardGroupId,
  groupB: ReactiveHazardGroupId
): RuleOutcome | null {
  for (const rule of GROUP_MATRIX_RULES) {
    if (
      (rule.g1 === groupA && rule.g2 === groupB) ||
      (rule.g1 === groupB && rule.g2 === groupA)
    ) {
      return {
        severity: rule.severity,
        consequences: [...rule.consequences],
        hazardousProducts: [...rule.hazardousProducts],
        mechanismSummary: rule.mechanismSummary,
        emergencyAndEngineeringControls: [...rule.controls],
        safeAlternativesOrMitigation: [...rule.mitigation],
        ruleSource: "EPA-600/2-80-076 / NOAA CAMEO 18-Group Reactive Matrix",
      };
    }
  }
  return null;
}

function toClassified(reagent: string | ClassifiedReagent): ClassifiedReagent {
  return typeof reagent === "string" ? classifyReagentHazardGroup(reagent) : reagent;
}

function mergeUniqueStrings(a: string[], b: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of [...a, ...b]) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

function mergeUniqueTags(
  a: HazardConsequenceTag[],
  b: HazardConsequenceTag[]
): HazardConsequenceTag[] {
  const seen = new Set<HazardConsequenceTag>();
  const result: HazardConsequenceTag[] = [];
  for (const item of [...a, ...b]) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

/**
 * Evaluates binary chemical incompatibility between two reagents symmetrically.
 * Checks documented high-consequence Bretherick/process-safety rules first, then
 * evaluates all primary & secondary EPA/NOAA reactive hazard group pairs.
 */
export function evaluateBinaryIncompatibility(
  reagentAInput: string | ClassifiedReagent,
  reagentBInput: string | ClassifiedReagent
): BinaryIncompatibilityEvaluation {
  const reagentA = toClassified(reagentAInput);
  const reagentB = toClassified(reagentBInput);

  if (reagentA.reagentKey === reagentB.reagentKey && reagentA.reagentKey !== "unrecognized_organic") {
    return {
      reagentA,
      reagentB,
      severity: "SAFE",
      isCompatible: true,
      consequences: [],
      hazardousProducts: [],
      mechanismSummary: `Identical reagent (${reagentA.canonicalName}); no binary cross-reactivity.`,
      emergencyAndEngineeringControls: [],
      safeAlternativesOrMitigation: [],
      ruleSource: "Identity Compatibility Check",
    };
  }

  // Evaluate specific pair rules in canonical reagentKey order so (A, B) and (B, A) are 100% symmetric
  const [canonicalFirst, canonicalSecond] =
    reagentA.reagentKey <= reagentB.reagentKey ? [reagentA, reagentB] : [reagentB, reagentA];

  const specificForward = evaluateOrderedSpecificPair(canonicalFirst, canonicalSecond);
  const specificReverse = evaluateOrderedSpecificPair(canonicalSecond, canonicalFirst);
  const specificHit =
    specificForward && specificReverse
      ? SEVERITY_RANK[specificForward.severity] >= SEVERITY_RANK[specificReverse.severity]
        ? specificForward
        : specificReverse
      : specificForward ?? specificReverse;

  if (specificHit) {
    return {
      reagentA,
      reagentB,
      severity: specificHit.severity,
      isCompatible: specificHit.severity === "SAFE",
      consequences: specificHit.consequences,
      ...(specificHit.onsetTemperatureC !== undefined
        ? { onsetTemperatureC: specificHit.onsetTemperatureC }
        : {}),
      hazardousProducts: specificHit.hazardousProducts,
      mechanismSummary: specificHit.mechanismSummary,
      emergencyAndEngineeringControls: specificHit.emergencyAndEngineeringControls,
      safeAlternativesOrMitigation: specificHit.safeAlternativesOrMitigation,
      ruleSource: specificHit.ruleSource,
    };
  }

  // Evaluate all primary + secondary group combinations symmetrically and aggregate worst-case
  const groupsA = [reagentA.primaryGroup, ...reagentA.secondaryGroups];
  const groupsB = [reagentB.primaryGroup, ...reagentB.secondaryGroups];

  let worstOutcome: RuleOutcome | null = null;
  for (const gA of groupsA) {
    for (const gB of groupsB) {
      const candidate = lookupGroupPairRule(gA, gB);
      if (!candidate) {
        continue;
      }
      if (!worstOutcome) {
        worstOutcome = candidate;
      } else if (SEVERITY_RANK[candidate.severity] > SEVERITY_RANK[worstOutcome.severity]) {
        worstOutcome = {
          ...candidate,
          consequences: mergeUniqueTags(candidate.consequences, worstOutcome.consequences),
          hazardousProducts: mergeUniqueStrings(
            candidate.hazardousProducts,
            worstOutcome.hazardousProducts
          ),
        };
      } else if (SEVERITY_RANK[candidate.severity] === SEVERITY_RANK[worstOutcome.severity]) {
        const currentWorst: RuleOutcome = worstOutcome;
        worstOutcome = {
          ...currentWorst,
          consequences: mergeUniqueTags(currentWorst.consequences, candidate.consequences),
          hazardousProducts: mergeUniqueStrings(
            currentWorst.hazardousProducts,
            candidate.hazardousProducts
          ),
        };
      }
    }
  }

  if (worstOutcome) {
    return {
      reagentA,
      reagentB,
      severity: worstOutcome.severity,
      isCompatible: worstOutcome.severity === "SAFE",
      consequences: worstOutcome.consequences,
      hazardousProducts: worstOutcome.hazardousProducts,
      mechanismSummary: worstOutcome.mechanismSummary,
      emergencyAndEngineeringControls: worstOutcome.emergencyAndEngineeringControls,
      safeAlternativesOrMitigation: worstOutcome.safeAlternativesOrMitigation,
      ruleSource: worstOutcome.ruleSource,
    };
  }

  return {
    reagentA,
    reagentB,
    severity: "SAFE",
    isCompatible: true,
    consequences: [],
    hazardousProducts: [],
    mechanismSummary: `No binary reactive hazard flagged between ${reagentA.formulaOrAbbrev} (${reagentA.primaryGroup}) and ${reagentB.formulaOrAbbrev} (${reagentB.primaryGroup}) under standard ambient laboratory handling.`,
    emergencyAndEngineeringControls: [
      "Observe standard PPE and fume-hood ventilation for volatile or toxic components.",
    ],
    safeAlternativesOrMitigation: [],
    ruleSource: "EPA-600/2-80-076 / NOAA CAMEO 18-Group Reactive Matrix",
  };
}

/**
 * Generates a deterministic, reagent-specific safe quench and waste-disposal
 * protocol tailored for synthetic and biochemical laboratory reagents.
 */
export function getSafeQuenchProcedure(
  reagentInput: string | ClassifiedReagent
): SafeQuenchProcedure {
  const reagent = toClassified(reagentInput);

  switch (reagent.reagentKey) {
    case "nah":
    case "kh":
    case "cah2":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "0 °C (ice-water bath)",
        quenchReagentSequence: [
          "Dry THF or hexanes (dilute slurry to <= 5 wt%; NEVER use DMF or DMSO)",
          "Dry 2-propanol (iPrOH) dropwise slowly under N2/Ar",
          "Ethanol (EtOH) dropwise",
          "Methanol (MeOH) dropwise",
          "Cold water or sat. aq. NH4Cl slowly after H2 bubbling completely stops",
        ],
        forbiddenQuenchAgents: [
          "Direct liquid H2O onto dry hydride",
          "Neat MeOH in open air",
          "DMF, DMSO, or DMAc",
          "Mineral acid before complete hydride consumption",
        ],
        stepByStepProtocol: [
          "Place reaction flask under positive N2/Ar blanket vented into fume hood and cool in an ice-water bath (0 °C).",
          "Suspend/dilute residual hydride in dry THF or hydrocarbon solvent.",
          "Add 2-propanol (iPrOH) dropwise via syringe/addition funnel while monitoring H2 gas evolution and internal temperature (< 15 °C).",
          "Once bubbling subsides with iPrOH, add EtOH then MeOH slowly, followed by cold water to dissolve alkoxide salts.",
        ],
        wasteStreamCategory: "AQUEOUS_ALKALINE_INORGANIC",
        gasEvolutionAndScrubber:
          "Evolves stoichiometric flammable H2(g); maintain inert N2 purge to prevent H2/air ignition.",
      };

    case "lialh4":
    case "dibal":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "0 °C (ice-water bath)",
        quenchReagentSequence: [
          "Anhydrous Et2O or THF dilution",
          "Fieser Step 1: 1.0 mL H2O per 1.0 g LiAlH4 dropwise VERY slowly under N2 (or cautious dropwise EtOAc / iPrOH pretreatment; for DIBAL-H use dropwise MeOH then sat. aq. Rochelle salt)",
          "Fieser Step 2: 1.0 mL 15% aq. NaOH per 1.0 g LiAlH4",
          "Fieser Step 3: 3.0 mL H2O per 1.0 g LiAlH4, stir 15 min until white granular aluminate forms",
        ],
        forbiddenQuenchAgents: [
          "Rapid bulk H2O dump",
          "Concentrated aqueous mineral acid directly into unquenched LAH",
          "CHCl3 / CCl4 / DCM",
        ],
        stepByStepProtocol: [
          "Cool reaction in Et2O or THF to 0 °C under active N2/Ar blanket.",
          "Apply the Fieser workup per X grams of LiAlH4 charged: add X mL H2O dropwise keeping T < 10 °C, then X mL 15% aq. NaOH, then 3X mL H2O.",
          "Warm to ambient temperature and stir 15 min with anhydrous MgSO4 until gray slurry turns snow-white and filterable.",
        ],
        wasteStreamCategory: "NON_HALOGENATED_ORGANIC",
        gasEvolutionAndScrubber:
          "Evolves 4 equiv flammable H2(g) per mole LiAlH4; strictly exclude air/sparks during dropwise quench.",
      };

    case "rli":
    case "pyrophoric_alkylmetal":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "-78 °C to 0 °C (-78 °C mandatory for t-BuLi / sec-BuLi / Me3Al)",
        quenchReagentSequence: [
          "Dry hexanes or THF (dilute concentrated reagent < 0.3–0.5 M under N2/Ar)",
          "Dry 2-propanol (iPrOH) or tert-butanol (t-BuOH) pre-diluted in hexanes/THF, added dropwise via syringe",
          "Methanol (MeOH) slowly once initial exotherm ceases",
          "Saturated aq. NH4Cl or cold water after warming to 0 °C",
        ],
        forbiddenQuenchAgents: [
          "Open-air pouring or syringe ejection into air",
          "Direct H2O or neat MeOH addition at ambient temperature",
          "DCM, CHCl3, or CCl4",
        ],
        stepByStepProtocol: [
          "Keep reagent strictly sealed under dry N2/Ar positive pressure; wear flame-resistant lab coat and face shield.",
          "Dilute concentrated organometallic in dry hexanes and cool to -78 °C (t-BuLi/s-BuLi) or 0 °C (n-BuLi).",
          "Add dry iPrOH (20% v/v in hexanes/THF) dropwise down the cold flask wall while venting alkane gas safely to hood exhaust.",
          "Follow sequentially with MeOH and sat. aq. NH4Cl once no further exotherm occurs.",
        ],
        wasteStreamCategory: "NON_HALOGENATED_ORGANIC",
        gasEvolutionAndScrubber:
          "Evolves flammable alkane gas (butane, isobutane, methane); maintain N2 head purge.",
      };

    case "grignard":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "0 °C (ice-water bath)",
        quenchReagentSequence: [
          "2-Propanol (iPrOH) dropwise under N2 at 0 °C",
          "Saturated aq. NH4Cl dropwise with vigorous stirring",
        ],
        forbiddenQuenchAgents: [
          "Rapid bulk H2O dump into uncooled Et2O solution (causes Et2O flash boil-over)",
          "Concentrated mineral acids directly into unquenched RMgX",
        ],
        stepByStepProtocol: [
          "Cool the ethereal Grignard mixture to 0 °C under N2.",
          "Add 2-propanol dropwise to consume excess RMgX smoothly without boiling Et2O (bp 34.6 °C).",
          "Add saturated aqueous NH4Cl slowly to dissolve magnesium alkoxide/hydroxide salts cleanly.",
        ],
        wasteStreamCategory: "NON_HALOGENATED_ORGANIC",
        gasEvolutionAndScrubber:
          "Evolves flammable alkane gas (e.g., methane from MeMgBr); vent through N2 bubbler into fume hood.",
      };

    case "alkali_metal":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "0 °C (ice-water bath)",
        quenchReagentSequence: [
          "Dry hydrocarbon (hexanes/toluene) or peroxide-free THF blanket under N2/Ar",
          "Dry tert-butanol (t-BuOH) dropwise (mandatory first alcohol for potassium; dry iPrOH acceptable for sodium)",
          "Dry 2-propanol (iPrOH) then ethanol (EtOH)",
          "Methanol (MeOH) slowly, then cold water ONLY after 100% of shiny metal pieces have dissolved",
        ],
        forbiddenQuenchAgents: [
          "Liquid H2O or ice (explosive H2 ignition!)",
          "Neat MeOH onto Na or K metal",
          "Cutting yellowed/crusted potassium metal (KO2 superoxide detonation hazard!)",
          "DCM / CHCl3 / CCl4",
        ],
        stepByStepProtocol: [
          "Inspect potassium first: if yellow/orange KO2 crust is present, DO NOT cut or quench — call EHS hazmat.",
          "Submerge clean Na/Li/K clippings in dry toluene/THF under N2/Ar at 0 °C.",
          "Add t-BuOH (for K) or iPrOH (for Na) dropwise until H2 evolution slows, then step through EtOH -> MeOH -> H2O only after zero metallic specks remain.",
        ],
        wasteStreamCategory: "AQUEOUS_ALKALINE_INORGANIC",
        gasEvolutionAndScrubber: "Evolves flammable H2(g); maintain N2 blanket throughout.",
      };

    case "pdc":
    case "raney_ni":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "20–25 °C (ambient, after full H2 evacuation/N2 purge)",
        quenchReagentSequence: [
          "3x Vacuum / N2 (or Ar) backfill cycles to remove all headspace and dissolved H2",
          "Pre-wetted Celite filter pad under N2 cone/inverted funnel",
          "Reaction solvent rinse while keeping catalyst cake CONTINUOUSLY submerged under liquid",
          "Deionized water wash to displace flammable MeOH/EtOH before breaking vacuum",
        ],
        forbiddenQuenchAgents: [
          "Pulling air through the Celite/catalyst filter cake until dry",
          "Disposing catalyst-contaminated filter paper into dry trash cans",
          "Adding dry Pd/C directly into air-filled vessels containing MeOH/EtOH vapor",
        ],
        stepByStepProtocol: [
          "Evacuate H2 and backfill 3x with N2/Ar before opening the hydrogenation vessel.",
          "Filter slurry over water/solvent-prewetted Celite using gentle suction under an inverted funnel flowing N2.",
          "STOP suction before the liquid meniscus reaches the top of the dark catalyst layer; rinse with water to displace low-flashpoint alcohol.",
          "Transfer the wet catalyst/Celite cake immediately into a dedicated water-filled 'Spent Pd/C / Raney Ni' bottle.",
        ],
        wasteStreamCategory: "SUBMERGED_CATALYST_SOLID",
        gasEvolutionAndScrubber:
          "Desorbs residual H2; keep N2 blanket over filtration funnel to prevent catalytic O2+H2 ignition.",
      };

    case "piranha":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: false,
        recommendedTemperatureC: "Cool to < 25 °C overnight in open hood, then dilute onto 0 °C crushed ice",
        quenchReagentSequence: [
          "Overnight cooling in an UNSEALED / vented glass beaker behind fume-hood sash",
          "Crushed ice / cold water (>= 5–10x volume; pour cooled piranha SLOWLY onto ice, NEVER water into piranha)",
          "Dilute aq. NaHSO3 or Na2SO3 slowly with cooling until peroxide test strip / KI-starch reads 0 ppm",
          "Optional slow neutralization with dilute aq. Na2CO3 / NaHCO3 if authorized by institutional EHS SOP",
        ],
        forbiddenQuenchAgents: [
          "ANY organic solvent (acetone, iPrOH, EtOH, MeOH, THF)",
          "Tightly sealed screw-cap waste bottle (continuous O2 outgassing bursts glass bottles!)",
          "Organic solvent waste carboy",
          "Adding water into hot concentrated piranha",
        ],
        stepByStepProtocol: [
          "Leave freshly used hot piranha in a labeled open glass vessel inside the fume hood behind a blast shield until completely cool (< 25 °C).",
          "Wearing acid apron, full face shield, and heavy neoprene gloves, pour cooled piranha slowly down a glass rod onto >= 5–10x volume of crushed ice/water.",
          "Quench residual peroxide cautiously with dilute aqueous sodium bisulfite until KI-starch test is negative, or transfer into an EHS-supplied vented PTFE-membrane inorganic piranha waste carboy.",
        ],
        wasteStreamCategory: "AQUEOUS_OXIDIZER_INORGANIC",
        gasEvolutionAndScrubber:
          "Evolves O2(g) continuously during self-decomposition (plus SO2 trace if over-titrated with bisulfite); NEVER cap tightly.",
      };

    case "thf":
    case "et2o":
    case "ipr2o":
    case "dioxane":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "0–20 °C (NEVER heat or concentrate until peroxides < 20 ppm)",
        quenchReagentSequence: [
          "Peroxide test strip or 10% aq. KI in glacial AcOH screen first (STOP and call EHS hazmat if crystals exist or > 250 ppm!)",
          "Acidic aqueous ferrous sulfate (6 g FeSO4·7H2O + 6 mL conc. H2SO4 + 11 mL H2O per L ether) OR 10% aq. NaHSO3 / Na2S2O5 vigorous wash (or percolation through activated basic alumina column for < 100 ppm)",
          "Re-test organic layer with peroxide strip to confirm 0 ppm peroxides",
        ],
        forbiddenQuenchAgents: [
          "Rotary evaporation or distillation to dryness while peroxides > 20–30 ppm",
          "Twisting crusted caps or moving aged Class A diisopropyl ether bottles",
          "Adding Na/K metal directly to high-peroxide ether",
        ],
        stepByStepProtocol: [
          "Inspect closed bottle visually through glass without moving it if aged > 6–12 months (or > 3 months for iPr2O): if crystals, cloudiness, or oily phase exist, quarantine and call EHS.",
          "If liquid is clear and peroxide test reads 20–100 ppm, stir vigorously under N2 with aqueous FeSO4/H2SO4 or 10% aq. NaHSO3 until peroxide test strip reads 0 ppm.",
          "Separate layers, dry over MgSO4 or activated alumina, and add 250 ppm BHT stabilizer if storing.",
        ],
        wasteStreamCategory: "NON_HALOGENATED_ORGANIC",
        gasEvolutionAndScrubber: "Minimal gas evolution during FeSO4 reduction; keep under N2.",
      };

    case "nacn":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: false,
        recommendedTemperatureC: "0–20 °C in certified fume hood (strictly pH >= 12)",
        quenchReagentSequence: [
          "1–2 M aq. NaOH to adjust and lock solution at pH >= 12",
          "Excess 5–10% aq. NaOCl (alkaline bleach) dropwise at 0–20 °C while verifying pH stays >= 12",
          "Cyanide test strip / Prussian blue verification of 0 ppm CN- after 2–4 h stirring",
        ],
        forbiddenQuenchAgents: [
          "ANY acid or buffer below pH 10 (evolves fatal HCN below pH 10 or toxic ClCN with bleach at pH < 10!)",
          "Sink drain disposal",
        ],
        stepByStepProtocol: [
          "Verify solution pH >= 12 using pH meter/strips and add aq. NaOH as needed inside a high-flow fume hood.",
          "Add excess aqueous NaOCl slowly while keeping T < 25 °C and pH >= 12 to oxidize CN- cleanly to cyanate (OCN-).",
          "Confirm complete cyanide destruction via cyanide test kit and transfer to labeled alkaline inorganic waste.",
        ],
        wasteStreamCategory: "AQUEOUS_ALKALINE_CYANIDE_AZIDE",
        gasEvolutionAndScrubber:
          "Zero HCN/ClCN evolution ONLY when pH >= 12 is strictly maintained; vent through alkaline NaOH trap.",
      };

    case "nan3":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: false,
        recommendedTemperatureC: "0–20 °C in certified fume hood",
        quenchReagentSequence: [
          "Dilute in water (>= 20 mL/g NaN3) buffered alkaline (pH 9–11) for dedicated heavy-metal-free azide waste collection",
          "Optional small-scale (< 5 g) nitrous acid destruction per EHS SOP: 1.5 equiv aq. NaNO2 at 0 °C followed by VERY slow dropwise 20% aq. H2SO4 in high-flow hood until starch-iodide positive",
        ],
        forbiddenQuenchAgents: [
          "Bleach / NaOCl (forms spontaneously explosive chloroazide ClN3!)",
          "Uncontrolled acidification (evolves toxic & explosive HN3 gas!)",
          "DCM or CHCl3 extraction/evaporation (forms explosive diazidomethane CH2(N3)2!)",
          "Copper, brass, or lead sink drains (forms shock-explosive heavy-metal azides!)",
        ],
        stepByStepProtocol: [
          "Keep aqueous azide workups slightly alkaline (pH 9–11) and extract organics with EtOAc or MTBE (never DCM).",
          "Collect spent aqueous azide directly in a dedicated labeled plastic 'Alkaline Aqueous Azide Waste (No Heavy Metals / No Acid / No Bleach)' container.",
        ],
        wasteStreamCategory: "AQUEOUS_ALKALINE_CYANIDE_AZIDE",
        gasEvolutionAndScrubber:
          "Nitrous acid destruction evolves N2 and N2O (plus trace NOx/HN3 if added too fast); run strictly in high-flow fume hood.",
      };

    case "kotbu":
    case "naotbu":
    case "naome":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: true,
        recommendedTemperatureC: "0 °C (ice-water bath)",
        quenchReagentSequence: [
          "THF or tert-butanol dilution (NEVER DMF or DMSO)",
          "2-Propanol (iPrOH) or tert-butanol dropwise at 0 °C",
          "Cold water or saturated aq. NH4Cl slowly to pH 8–9",
        ],
        forbiddenQuenchAgents: ["DMF or DMSO", "CHCl3 + acetone", "Concentrated strong mineral acid"],
        stepByStepProtocol: [
          "Cool alkoxide suspension/solution in THF to 0 °C under N2.",
          "Add iPrOH slowly, followed by cold saturated aq. NH4Cl or cold water to hydrolyze alkoxide smoothly.",
        ],
        wasteStreamCategory: "AQUEOUS_ALKALINE_INORGANIC",
        gasEvolutionAndScrubber: "No flammable gas evolved from pure alkoxides; exothermic hydrolysis.",
      };

    case "socl2":
    case "cocl2_oxalyl":
    case "pocl3":
    case "acyl_halide":
      return {
        reagentName: reagent.canonicalName,
        formulaOrAbbrev: reagent.formulaOrAbbrev,
        groupId: reagent.primaryGroup,
        inertAtmosphereRequired: false,
        recommendedTemperatureC: "0 °C (crushed ice bath in high-flow fume hood)",
        quenchReagentSequence: [
          "Inert DCM or toluene dilution (NEVER DMSO or neat DMF)",
          "Pour/drip diluted halide SLOWLY onto stirred crushed ice + excess cold sat. aq. NaHCO3 / Na2CO3 (or cautious dropwise iPrOH at 0 °C first, then cold aq. NaHCO3)",
        ],
        forbiddenQuenchAgents: [
          "Adding small amounts of water into bulk neat SOCl2 / POCl3 (delayed violent gas eruption!)",
          "DMSO (explosive runaway!)",
          "Tightly sealed quench vessel",
        ],
        stepByStepProtocol: [
          "Pre-dilute residual reagent in dry toluene or DCM.",
          "Add dropwise with vigorous stirring onto a large excess of crushed ice and cold aqueous NaHCO3 inside a fume hood, pausing for any induction lag to clear.",
          "Confirm neutral-to-weakly basic pH (7–8) and cessation of CO2/SO2 bubbling before phase separation.",
        ],
        wasteStreamCategory: "AQUEOUS_ALKALINE_INORGANIC",
        gasEvolutionAndScrubber:
          "Evolves corrosive HCl, SO2 (from SOCl2), CO + CO2 (from (COCl)2); scrub off-gas through aq. NaOH on > 10 g scale.",
      };

    default:
      break;
  }

  // Group-level fallback protocols for all remaining reagents across the 18 groups
  if (isAcidGroup(reagent.primaryGroup)) {
    return {
      reagentName: reagent.canonicalName,
      formulaOrAbbrev: reagent.formulaOrAbbrev,
      groupId: reagent.primaryGroup,
      inertAtmosphereRequired: false,
      recommendedTemperatureC: "0 °C (crushed ice / cold water)",
      quenchReagentSequence: [
        "Crushed ice / cold water (>= 5–10x dilution; ALWAYS add acid slowly to ice-water, never water to concentrated acid)",
        "Cold dilute aq. NaHCO3 or Na2CO3 slowly (monitor CO2 foaming) to pH 6–8",
      ],
      forbiddenQuenchAgents: [
        "Cyanides (NaCN), azides (NaN3), or bleach (NaOCl)",
        "Organic solvent waste carboys (especially for HNO3 / HClO4)",
        "Solid NaOH/KOH pellets added directly to concentrated acid",
      ],
      stepByStepProtocol: [
        "Pour concentrated acid slowly down a glass rod onto crushed ice/cold water with stirring.",
        "Neutralize cautiously with dilute aqueous sodium bicarbonate if quenching, or segregate directly into dedicated inorganic acid waste (keep HNO3/HClO4 strictly separate from organics).",
      ],
      wasteStreamCategory:
        reagent.primaryGroup === "ACIDS_OXIDIZING"
          ? "AQUEOUS_OXIDIZER_INORGANIC"
          : "AQUEOUS_INORGANIC_ACID",
      gasEvolutionAndScrubber: "CO2 foaming during bicarbonate neutralization; NOx fumes for conc. HNO3.",
    };
  }

  if (reagent.primaryGroup === "STRONG_OXIDIZERS_PEROXIDES") {
    return {
      reagentName: reagent.canonicalName,
      formulaOrAbbrev: reagent.formulaOrAbbrev,
      groupId: reagent.primaryGroup,
      inertAtmosphereRequired: false,
      recommendedTemperatureC: "0–15 °C (ice-cooled aqueous medium)",
      quenchReagentSequence: [
        "Cold water dilution (keep alkaline pH > 10 for bleach)",
        "10–20% aq. sodium thiosulfate (Na2S2O3) or sodium sulfite/bisulfite added dropwise with temperature monitoring",
        "KI-starch paper test confirming zero active oxidant",
      ],
      forbiddenQuenchAgents: [
        "Acidification of bleach (evolves Cl2 gas!)",
        "Acetone or flammable organic waste carboys",
        "Metal hydrides or Pd/C catalysts",
      ],
      stepByStepProtocol: [
        "Cool diluted aqueous oxidizer in an ice bath inside a fume hood.",
        "Add aqueous Na2S2O3 or Na2SO3 slowly while keeping internal T < 25 °C until KI-starch paper remains colorless.",
      ],
      wasteStreamCategory: "AQUEOUS_OXIDIZER_INORGANIC",
      gasEvolutionAndScrubber: "Keep bleach basic (pH > 10) during thiosulfate reduction to prevent Cl2 release.",
    };
  }

  if (reagent.primaryGroup === "BASES_CAUSTICS_ALKALI") {
    return {
      reagentName: reagent.canonicalName,
      formulaOrAbbrev: reagent.formulaOrAbbrev,
      groupId: reagent.primaryGroup,
      inertAtmosphereRequired: false,
      recommendedTemperatureC: "0–15 °C",
      quenchReagentSequence: [
        "Cold water dilution (5–10x)",
        "Dilute (1 M) aq. HCl or citric acid added slowly with cooling to pH 7–8",
      ],
      forbiddenQuenchAgents: ["Concentrated mineral acids", "Chloroform + acetone mixtures"],
      stepByStepProtocol: [
        "Dilute base in cold water with ice-bath cooling.",
        "Neutralize slowly with 1 M aq. HCl or segregate directly into inorganic alkaline waste.",
      ],
      wasteStreamCategory: "AQUEOUS_ALKALINE_INORGANIC",
      gasEvolutionAndScrubber: "CO2 evolution if neutralizing carbonate salts.",
    };
  }

  if (reagent.primaryGroup === "HALOGENATED_SOLVENTS") {
    return {
      reagentName: reagent.canonicalName,
      formulaOrAbbrev: reagent.formulaOrAbbrev,
      groupId: reagent.primaryGroup,
      inertAtmosphereRequired: false,
      recommendedTemperatureC: "20–25 °C",
      quenchReagentSequence: [
        "Segregate directly into labeled Halogenated Organic Solvent Waste (> 1–5% halogens)",
      ],
      forbiddenQuenchAgents: [
        "Alkali metals (Na, K, Li) or RLi",
        "Sodium azide (NaN3)",
        "Non-halogenated solvent incinerator stream",
      ],
      stepByStepProtocol: [
        "Wash out any reactive acidic/basic water-soluble reagents first, dry if needed, and collect strictly in Halogenated Organic Solvent Waste.",
      ],
      wasteStreamCategory: "HALOGENATED_ORGANIC",
      gasEvolutionAndScrubber: "Handle volatile vapors inside fume hood (avoid open flames — phosgene thermal hazard).",
    };
  }

  return {
    reagentName: reagent.canonicalName,
    formulaOrAbbrev: reagent.formulaOrAbbrev,
    groupId: reagent.primaryGroup,
    inertAtmosphereRequired: false,
    recommendedTemperatureC: "20–25 °C",
    quenchReagentSequence: [
      "Ensure all dissolved reactive hydrides, oxidizers, or pyrophorics are fully quenched first",
      "Segregate into labeled Non-Halogenated Organic Waste (or aqueous waste if pure water/buffer)",
    ],
    forbiddenQuenchAgents: [
      "Piranha solution or concentrated HNO3 / HClO4",
      "Unquenched pyrophoric solids",
    ],
    stepByStepProtocol: [
      "Collect compatible neutral organic solvents in a grounded Non-Halogenated Organic Waste container inside a ventilated cabinet.",
    ],
    wasteStreamCategory:
      reagent.primaryGroup === "WATER_AIR_AQUEOUS_OXIDANTS"
        ? "AQUEOUS_ALKALINE_INORGANIC"
        : "NON_HALOGENATED_ORGANIC",
    gasEvolutionAndScrubber: "Vent flammable solvent vapors in fume hood away from ignition sources.",
  };
}

/**
 * Audits an N-component reaction setup, workup sequence, or mixed waste stream.
 * Evaluates all N*(N-1)/2 pairs, flags peroxide-forming ethers, compiles safe
 * quench procedures, and identifies waste-stream segregation violations.
 */
export function auditReactionOrWasteMixture(reagentInputs: string[]): MixtureSafetyAuditReport {
  const reagents = reagentInputs.map((input) => classifyReagentHazardGroup(input));
  const allPairwiseEvaluations: BinaryIncompatibilityEvaluation[] = [];

  for (let i = 0; i < reagents.length; i++) {
    const rA = reagents[i];
    if (!rA) continue;
    for (let j = i + 1; j < reagents.length; j++) {
      const rB = reagents[j];
      if (!rB) continue;
      allPairwiseEvaluations.push(evaluateBinaryIncompatibility(rA, rB));
    }
  }

  const pairwiseFlags = allPairwiseEvaluations
    .filter((ev) => ev.severity !== "SAFE")
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  let overallSeverity: IncompatibilitySeverity = "SAFE";
  for (const flag of pairwiseFlags) {
    if (SEVERITY_RANK[flag.severity] > SEVERITY_RANK[overallSeverity]) {
      overallSeverity = flag.severity;
    }
  }

  const peroxideWarnings: PeroxideAuditWarning[] = [];
  const seenPeroxideKeys = new Set<string>();
  for (const r of reagents) {
    if (r.peroxideFormerClass !== "NONE" && !seenPeroxideKeys.has(r.reagentKey)) {
      seenPeroxideKeys.add(r.reagentKey);
      const isClassA = r.peroxideFormerClass === "CLASS_A_SEVERE_STORAGE";
      peroxideWarnings.push({
        reagent: r,
        peroxideClass: r.peroxideFormerClass,
        maxOpenedStorageMonths: isClassA ? 3 : 6,
        safeDistillationThresholdPpm: 20,
        testAndQuenchProtocol:
          r.peroxideNotes ??
          "Test peroxide concentration (< 20 ppm) with peroxide test strips or 10% KI/AcOH before concentrating; quench dissolved peroxides (< 100 ppm, no crystals) with acidic FeSO4 or basic alumina.",
      });
    }
  }

  const quenchProcedures: SafeQuenchProcedure[] = [];
  const seenQuenchKeys = new Set<string>();
  for (const r of reagents) {
    if (r.reagentKey === "h2o" || r.reagentKey === "air_o2") {
      continue;
    }
    if (!seenQuenchKeys.has(r.reagentKey)) {
      seenQuenchKeys.add(r.reagentKey);
      quenchProcedures.push(getSafeQuenchProcedure(r));
    }
  }

  const wasteCategories = new Set<WasteStreamCategory>(
    quenchProcedures.map((q) => q.wasteStreamCategory)
  );
  const wasteSegregationWarnings: string[] = [];

  if (
    wasteCategories.has("HALOGENATED_ORGANIC") &&
    wasteCategories.has("NON_HALOGENATED_ORGANIC")
  ) {
    wasteSegregationWarnings.push(
      "Halogenated solvent present alongside non-halogenated organics: combined organic waste must be classified and disposed of as HALOGENATED organic waste (requires HCl-scrubbed incineration)."
    );
  }
  if (
    wasteCategories.has("AQUEOUS_OXIDIZER_INORGANIC") &&
    (wasteCategories.has("NON_HALOGENATED_ORGANIC") ||
      wasteCategories.has("HALOGENATED_ORGANIC"))
  ) {
    wasteSegregationWarnings.push(
      "CRITICAL WASTE VIOLATION: Inorganic oxidizer/piranha/HNO3 stream MUST NEVER be combined with organic solvent waste containers (explosion hazard)."
    );
  }
  if (
    wasteCategories.has("AQUEOUS_ALKALINE_CYANIDE_AZIDE") &&
    (wasteCategories.has("AQUEOUS_INORGANIC_ACID") ||
      wasteCategories.has("AQUEOUS_OXIDIZER_INORGANIC"))
  ) {
    wasteSegregationWarnings.push(
      "CRITICAL WASTE VIOLATION: Cyanide/azide waste MUST remain strictly segregated at alkaline pH away from all acid and bleach/oxidizer streams (lethal HCN / explosive HN3 / ClN3 hazard)."
    );
  }
  if (wasteCategories.has("SUBMERGED_CATALYST_SOLID")) {
    wasteSegregationWarnings.push(
      "Pyrophoric hydrogenation catalyst (Pd/C or Raney Ni) must be collected separately as a water-submerged solid paste — never in liquid solvent carboys or dry solid trash."
    );
  }

  return {
    reagents,
    overallSeverity,
    isSafeToMix: overallSeverity === "SAFE",
    pairwiseFlags,
    allPairwiseEvaluations,
    peroxideWarnings,
    quenchProcedures,
    wasteSegregationWarnings,
  };
}
