/**
 * ACS GCI Pharmaceutical Roundtable & CHEM21 Quantitative Green Chemistry Engine.
 *
 * Implements:
 * 1. CHEM21 Solvent Selection Guide EHS database (Prat et al., Green Chem., 2016, 18, 288-296)
 *    covering 45+ laboratory solvents with Safety/Health/Environment (S, H, E) scores (1..10),
 *    4-tier CHEM21 classification ("recommended" | "problematic" | "hazardous" | "highly_hazardous"),
 *    alias/CAS/Chinese lookup, binary mixture worst-tier evaluation, and greener replacements.
 * 2. Quantitative Green Chemistry Metrics (Trost AE, Curzons RME, Sheldon Simple & Complete E-Factor,
 *    ACS GCI Process Mass Intensity PMI = cEF + 1, CHEM21 Optimum Efficiency OE = RME / AE * 100%).
 * 3. 5-Axis Normalized Green Chemistry Radar (0..100) and overall grade ("A+".."D") with Markdown export.
 *
 * Standalone pure TypeScript module — zero external or sibling runtime dependencies.
 */

export type Chem21SolventTier =
  | "recommended"
  | "problematic"
  | "hazardous"
  | "highly_hazardous";

export type GreenChemistryGrade = "A+" | "A" | "B" | "C" | "D";

export interface Chem21SolventEntry {
  readonly id: string;
  readonly canonicalName: string;
  readonly zhName: string;
  readonly casNumber: string;
  readonly chemicalFamily: string;
  readonly boilingPointC: number;
  readonly densityGPerMl: number;
  /** CHEM21 Safety hazard score (1 = lowest hazard, 10 = severe flammability/peroxide/explosive hazard). */
  readonly safetyScore: number;
  /** CHEM21 Health hazard score (1 = lowest hazard, 10 = CMR Cat 1A/1B carcinogen/mutagen/reprotoxin). */
  readonly healthScore: number;
  /** CHEM21 Environment hazard score (1 = lowest hazard, 10 = ozone depletion / severe aquatic persistence). */
  readonly environmentScore: number;
  readonly tier: Chem21SolventTier;
  readonly recommendedReplacement: string;
  readonly greenerAlternatives: readonly string[];
  readonly ehsNotes: string;
  readonly aliases: readonly string[];
}

export interface Chem21SolventClassification {
  readonly query: string;
  readonly matched: boolean;
  readonly id: string;
  readonly canonicalName: string;
  readonly zhName: string;
  readonly casNumber?: string;
  readonly chemicalFamily: string;
  readonly boilingPointC?: number;
  readonly densityGPerMl?: number;
  readonly safetyScore: number;
  readonly healthScore: number;
  readonly environmentScore: number;
  readonly sheScores: readonly [number, number, number];
  readonly tier: Chem21SolventTier;
  /** True when tier is "hazardous" or "highly_hazardous". */
  readonly isHazardousOrRestricted: boolean;
  /** Normalized 0..100 solvent safety & greenness score (100 = water / neat). */
  readonly greennessScore100: number;
  readonly recommendedReplacement: string;
  readonly greenerAlternatives: readonly string[];
  readonly ehsNotes: string;
  readonly mixtureComponents?: readonly string[];
}

export interface GreenReactantInput {
  readonly name: string;
  /** Molecular weight in g/mol (must be > 0). */
  readonly molecularWeightGPerMol: number;
  /** Stoichiometric coefficient ν_i in balanced reaction equation (default: 1). */
  readonly stoichiometricCoeff?: number;
  /** Actual mass of reactant charged in grams. */
  readonly massG?: number;
  /** Optional mass in milligrams (used as massMg / 1000 when massG is omitted). */
  readonly massMg?: number;
}

export type GreenAuxiliaryRole =
  | "solvent"
  | "catalyst"
  | "ligand"
  | "additive_base"
  | "workup_solvent"
  | "workup_aqueous"
  | "silica_adsorbent";

export type CatalystSustainabilityMode =
  | "catalyst_free"
  | "biocatalyst"
  | "earth_abundant_heterogeneous"
  | "organocatalyst"
  | "earth_abundant_homogeneous"
  | "precious_metal_heterogeneous"
  | "precious_metal_homogeneous"
  | "stoichiometric_activating_reagent";

export type ReactionHeatingMode =
  | "ambient"
  | "thermal"
  | "photochemical_led"
  | "electrochemical"
  | "microwave"
  | "flow"
  | "cryogenic"
  | "reflux";

export interface GreenAuxiliaryMassInput {
  readonly name: string;
  readonly role: GreenAuxiliaryRole;
  readonly massG?: number;
  readonly massMg?: number;
  /** Convenience volume (mL) converted to mass using densityGPerMl or CHEM21 catalog density. */
  readonly volumeMl?: number;
  readonly densityGPerMl?: number;
  /** Explicit water flag (excluded from Simple E-Factor per Sheldon's convention). */
  readonly isWater?: boolean;
}

export interface GreenChemistryEvaluationInput {
  readonly reactionTitle?: string;
  readonly reactants: readonly GreenReactantInput[];
  readonly product: {
    readonly name?: string;
    readonly molecularWeightGPerMol: number;
    /** Stoichiometric coefficient of target product in balanced equation (default: 1). */
    readonly stoichiometricCoeff?: number;
    readonly isolatedMassG?: number;
    readonly isolatedMassMg?: number;
  };
  /** Primary reaction solvent name for CHEM21 EHS classification (e.g. "EtOAc", "water", "DMF"). */
  readonly primarySolvent?: string;
  /** Optional primary reaction solvent mass in grams (or use solventMassMg / solventVolumeMl). */
  readonly solventMassG?: number;
  readonly solventMassMg?: number;
  readonly solventVolumeMl?: number;
  /** Optional water mass in grams/mg used in reaction or aqueous workup. */
  readonly waterMassG?: number;
  readonly waterMassMg?: number;
  /** Additional catalysts, additives, workup solvents, silica gel, etc. */
  readonly auxiliaries?: readonly GreenAuxiliaryMassInput[];
  /**
   * When true (default, ACS GCI simple E-Factor sEF convention), excludes both water and solvents
   * from `eFactorSimple`. When false, excludes only water while keeping organic solvents in `eFactorSimple`.
   */
  readonly excludeSolventsFromSimpleEFactor?: boolean;
  readonly conditions?: {
    readonly temperatureC?: number;
    readonly timeHours?: number;
    readonly pressureBar?: number;
    readonly heatingMode?: ReactionHeatingMode;
  };
  readonly catalystProfile?: {
    readonly mode: CatalystSustainabilityMode;
    readonly loadingMolPercent?: number;
    readonly recyclable?: boolean;
  };
}

export interface GreenChemistryRadarScores {
  readonly atomEconomy: number;
  readonly wasteMinimization: number;
  readonly solventSafety: number;
  readonly energyMildness: number;
  readonly catalystSustainability: number;
}

export interface GreenMassBreakdown {
  readonly reactantMassG: number;
  readonly catalystAndAdditiveMassG: number;
  readonly organicSolventMassG: number;
  readonly waterMassG: number;
  readonly totalInputMassG: number;
  readonly simpleInputMassG: number;
  readonly isolatedProductMassG: number;
  readonly totalWasteMassG: number;
}

export interface GreenChemistryEvaluationResult {
  readonly reactionTitle: string;
  /** AE = (ν_prod * MW_prod / Σ ν_i * MW_i) * 100% */
  readonly atomEconomyPercent: number;
  /** RME = (m_isolated_product / Σ m_reactants) * 100% */
  readonly reactionMassEfficiencyPercent: number;
  /** Simple E-Factor (sEF): excludes water (and organic solvents when excludeSolventsFromSimpleEFactor !== false). */
  readonly eFactorSimple: number;
  /** Complete E-Factor (cEF): (m_total_inputs - m_product) / m_product */
  readonly eFactorComplete: number;
  /** Process Mass Intensity: PMI = m_total_inputs / m_product = eFactorComplete + 1 */
  readonly processMassIntensity: number;
  /** Optimum Efficiency: OE = (RME / AE) * 100% */
  readonly optimumEfficiencyPercent: number;
  readonly solventAssessment: Chem21SolventClassification;
  readonly massBreakdown: GreenMassBreakdown;
  readonly radarScores: GreenChemistryRadarScores;
  readonly overallScore100: number;
  readonly grade: GreenChemistryGrade;
  readonly recommendations: readonly string[];
  readonly warnings: readonly string[];
}

// ============================================================================
// CHEM21 Solvent EHS Database (46 Solvents + Neat / Solvent-Free)
// Reference: Prat et al., Green Chem., 2016, 18, 288-296 (CHEM21 Selection Guide)
// ============================================================================

export const CHEM21_SOLVENT_CATALOG: readonly Chem21SolventEntry[] = [
  // --- TIER 1: RECOMMENDED ---
  {
    id: "water",
    canonicalName: "Water",
    zhName: "水",
    casNumber: "7732-18-5",
    chemicalFamily: "Aqueous",
    boilingPointC: 100,
    densityGPerMl: 0.998,
    safetyScore: 1,
    healthScore: 1,
    environmentScore: 1,
    tier: "recommended",
    recommendedReplacement: "Water (optimal green medium; no replacement required)",
    greenerAlternatives: ["Water", "EtOH / H2O"],
    ehsNotes: "Non-flammable, non-toxic, abundant green benchmark medium (S=1, H=1, E=1).",
    aliases: ["water", "h2o", "aqueous", "deionized water", "di water", "distilled water", "水", "去离子水", "纯水"],
  },
  {
    id: "etoh",
    canonicalName: "EtOH",
    zhName: "乙醇",
    casNumber: "64-17-5",
    chemicalFamily: "Alcohol",
    boilingPointC: 78,
    densityGPerMl: 0.789,
    safetyScore: 4,
    healthScore: 3,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "EtOH or Water (already CHEM21 recommended)",
    greenerAlternatives: ["Water", "EtOH", "iPrOH"],
    ehsNotes: "Bio-renewable protic alcohol with low toxicity and clean biodegradation.",
    aliases: ["etoh", "ethanol", "ethyl alcohol", "c2h5oh", "ch3ch2oh", "乙醇", "无水乙醇"],
  },
  {
    id: "iproh",
    canonicalName: "iPrOH",
    zhName: "异丙醇",
    casNumber: "67-63-0",
    chemicalFamily: "Alcohol",
    boilingPointC: 82,
    densityGPerMl: 0.786,
    safetyScore: 4,
    healthScore: 3,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "iPrOH or EtOH (already CHEM21 recommended)",
    greenerAlternatives: ["EtOH", "iPrOH", "Water"],
    ehsNotes: "Low-toxicity secondary alcohol widely favored for transfer hydrogenation and recrystallization.",
    aliases: ["iproh", "i-proh", "ipa", "isopropanol", "2-propanol", "isopropyl alcohol", "异丙醇"],
  },
  {
    id: "nbuoh",
    canonicalName: "n-BuOH",
    zhName: "正丁醇",
    casNumber: "71-36-3",
    chemicalFamily: "Alcohol",
    boilingPointC: 118,
    densityGPerMl: 0.81,
    safetyScore: 3,
    healthScore: 4,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "n-BuOH or EtOH (already CHEM21 recommended)",
    greenerAlternatives: ["EtOH", "iPrOH", "n-BuOH"],
    ehsNotes: "Bio-fermentation accessible higher-boiling alcohol with favorable flash point (35 °C).",
    aliases: ["n-buoh", "nbuoh", "1-butanol", "n-butanol", "butanol", "butyl alcohol", "正丁醇"],
  },
  {
    id: "tbuoh",
    canonicalName: "t-BuOH",
    zhName: "叔丁醇",
    casNumber: "75-65-0",
    chemicalFamily: "Alcohol",
    boilingPointC: 82,
    densityGPerMl: 0.781,
    safetyScore: 4,
    healthScore: 3,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "iPrOH or EtOH (note mp 25 °C freezing handling)",
    greenerAlternatives: ["iPrOH", "t-amyl alcohol", "EtOH"],
    ehsNotes: "Sterically hindered non-nucleophilic alcohol; freezes near room temperature (25 °C).",
    aliases: ["t-buoh", "tbuoh", "tert-butanol", "tert-butyl alcohol", "2-methyl-2-propanol", "叔丁醇"],
  },
  {
    id: "etoac",
    canonicalName: "EtOAc",
    zhName: "乙酸乙酯",
    casNumber: "141-78-6",
    chemicalFamily: "Ester",
    boilingPointC: 77,
    densityGPerMl: 0.902,
    safetyScore: 5,
    healthScore: 3,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "EtOAc or iPrOAc (already CHEM21 recommended)",
    greenerAlternatives: ["EtOAc", "iPrOAc", "DMC"],
    ehsNotes: "Primary CHEM21 recommended extraction, chromatography, and reaction ester replacing DCM.",
    aliases: ["etoac", "ea", "ethyl acetate", "acetic acid ethyl ester", "乙酸乙酯"],
  },
  {
    id: "iproac",
    canonicalName: "iPrOAc",
    zhName: "乙酸异丙酯",
    casNumber: "108-21-4",
    chemicalFamily: "Ester",
    boilingPointC: 89,
    densityGPerMl: 0.872,
    safetyScore: 4,
    healthScore: 2,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "iPrOAc (already CHEM21 recommended)",
    greenerAlternatives: ["iPrOAc", "EtOAc"],
    ehsNotes: "Higher hydrolysis resistance and higher flash point than EtOAc for process workups.",
    aliases: ["iproac", "i-proac", "isopropyl acetate", "乙酸异丙酯"],
  },
  {
    id: "nbuoac",
    canonicalName: "n-BuOAc",
    zhName: "乙酸正丁酯",
    casNumber: "123-86-4",
    chemicalFamily: "Ester",
    boilingPointC: 126,
    densityGPerMl: 0.882,
    safetyScore: 4,
    healthScore: 2,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "n-BuOAc or iPrOAc (already CHEM21 recommended)",
    greenerAlternatives: ["iPrOAc", "EtOAc", "n-BuOAc"],
    ehsNotes: "Recommended elevated-temperature ester solvent with low acute toxicity.",
    aliases: ["n-buoac", "nbuoac", "butyl acetate", "n-butyl acetate", "乙酸正丁酯", "乙酸丁酯"],
  },
  {
    id: "anisole",
    canonicalName: "Anisole",
    zhName: "苯甲醚",
    casNumber: "100-66-3",
    chemicalFamily: "Aromatic Ether",
    boilingPointC: 154,
    densityGPerMl: 0.995,
    safetyScore: 4,
    healthScore: 1,
    environmentScore: 5,
    tier: "recommended",
    recommendedReplacement: "Anisole (already CHEM21 recommended aromatic medium)",
    greenerAlternatives: ["Anisole", "iPrOAc", "DMC"],
    ehsNotes: "Top CHEM21 recommended replacement for toluene, benzene, chlorobenzene, and DCE at elevated temperatures.",
    aliases: ["anisole", "methoxybenzene", "phome", "苯甲醚", "茴香醚"],
  },
  {
    id: "acetone",
    canonicalName: "Acetone",
    zhName: "丙酮",
    casNumber: "67-64-1",
    chemicalFamily: "Ketone",
    boilingPointC: 56,
    densityGPerMl: 0.784,
    safetyScore: 5,
    healthScore: 3,
    environmentScore: 5,
    tier: "recommended",
    recommendedReplacement: "EtOAc, MEK, or EtOH (mitigate low-bp VOC loss at scale)",
    greenerAlternatives: ["MEK", "EtOAc", "EtOH"],
    ehsNotes: "Low health toxicity polar aprotic ketone; high volatility (bp 56 °C) warrants condenser recovery.",
    aliases: ["acetone", "2-propanone", "propanone", "me2co", "丙酮"],
  },
  {
    id: "mek",
    canonicalName: "MEK",
    zhName: "丁酮",
    casNumber: "78-93-3",
    chemicalFamily: "Ketone",
    boilingPointC: 80,
    densityGPerMl: 0.805,
    safetyScore: 5,
    healthScore: 3,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "MEK or EtOAc (already CHEM21 recommended)",
    greenerAlternatives: ["MEK", "EtOAc", "MIBK"],
    ehsNotes: "Higher-boiling ketone alternative to acetone with reduced VOC emissions.",
    aliases: ["mek", "2-butanone", "butanone", "methyl ethyl ketone", "丁酮", "甲乙酮"],
  },
  {
    id: "mibk",
    canonicalName: "MIBK",
    zhName: "甲基异丁基酮",
    casNumber: "108-10-1",
    chemicalFamily: "Ketone",
    boilingPointC: 117,
    densityGPerMl: 0.802,
    safetyScore: 4,
    healthScore: 2,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "MIBK or iPrOAc (already CHEM21 recommended)",
    greenerAlternatives: ["MIBK", "iPrOAc", "Anisole"],
    ehsNotes: "Water-immiscible ketone suitable for biphasic extractions and elevated-temperature catalysis.",
    aliases: ["mibk", "4-methyl-2-pentanone", "methyl isobutyl ketone", "甲基异丁基酮"],
  },
  {
    id: "cyrene",
    canonicalName: "Cyrene",
    zhName: "二氢左旋葡聚糖酮 (Cyrene)",
    casNumber: "53716-82-8",
    chemicalFamily: "Bio-based Dipolar Aprotic",
    boilingPointC: 227,
    densityGPerMl: 1.25,
    safetyScore: 1,
    healthScore: 2,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "Cyrene (already CHEM21 recommended bio-derived DMF/NMP replacement)",
    greenerAlternatives: ["Cyrene", "Propylene carbonate", "Anisole"],
    ehsNotes: "Cellulose-derived non-mutagenic, non-reprotoxic dipolar aprotic replacement for DMF, DMAc, and NMP.",
    aliases: ["cyrene", "dihydrolevoglucosenone", "二氢左旋葡聚糖酮"],
  },
  {
    id: "dmc",
    canonicalName: "DMC",
    zhName: "碳酸二甲酯",
    casNumber: "616-38-6",
    chemicalFamily: "Carbonate Ester",
    boilingPointC: 90,
    densityGPerMl: 1.069,
    safetyScore: 4,
    healthScore: 1,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "DMC or EtOAc (already CHEM21 recommended)",
    greenerAlternatives: ["DMC", "Propylene carbonate", "EtOAc"],
    ehsNotes: "CO2-derived biodegradable aprotic carbonate ester replacing DCM and alkyl halides.",
    aliases: ["dmc", "dimethyl carbonate", "碳酸二甲酯"],
  },
  {
    id: "propylene-carbonate",
    canonicalName: "Propylene carbonate",
    zhName: "碳酸丙烯酯",
    casNumber: "108-32-7",
    chemicalFamily: "Carbonate Ester",
    boilingPointC: 242,
    densityGPerMl: 1.205,
    safetyScore: 1,
    healthScore: 2,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "Propylene carbonate or Cyrene (already CHEM21 recommended)",
    greenerAlternatives: ["Propylene carbonate", "Cyrene", "DMC"],
    ehsNotes: "High-boiling, high-dielectric polar aprotic carbonate ester ideal for electro- and cross-coupling catalysis.",
    aliases: ["propylene carbonate", "pc", "4-methyl-1,3-dioxolan-2-one", "碳酸丙烯酯"],
  },
  {
    id: "ethyl-lactate",
    canonicalName: "Ethyl lactate",
    zhName: "乳酸乙酯",
    casNumber: "97-64-3",
    chemicalFamily: "Bio-based Ester",
    boilingPointC: 154,
    densityGPerMl: 1.031,
    safetyScore: 3,
    healthScore: 4,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "Ethyl lactate or EtOAc (already CHEM21 recommended)",
    greenerAlternatives: ["Ethyl lactate", "EtOAc", "EtOH"],
    ehsNotes: "100% biodegradable bio-based hydroxyester solvent.",
    aliases: ["ethyl lactate", "乳酸乙酯"],
  },
  {
    id: "glycerol",
    canonicalName: "Glycerol",
    zhName: "甘油 (丙三醇)",
    casNumber: "56-81-5",
    chemicalFamily: "Polyol",
    boilingPointC: 290,
    densityGPerMl: 1.261,
    safetyScore: 1,
    healthScore: 1,
    environmentScore: 3,
    tier: "recommended",
    recommendedReplacement: "Glycerol or Water (already CHEM21 recommended)",
    greenerAlternatives: ["Water", "Glycerol", "EtOH"],
    ehsNotes: "Biodiesel co-product green polyol medium with negligible vapor pressure and toxicity.",
    aliases: ["glycerol", "glycerin", "propane-1,2,3-triol", "甘油", "丙三醇"],
  },

  // --- TIER 2: PROBLEMATIC ---
  {
    id: "meoh",
    canonicalName: "MeOH",
    zhName: "甲醇",
    casNumber: "67-56-1",
    chemicalFamily: "Alcohol",
    boilingPointC: 65,
    densityGPerMl: 0.792,
    safetyScore: 4,
    healthScore: 7,
    environmentScore: 5,
    tier: "problematic",
    recommendedReplacement: "EtOH or iPrOH",
    greenerAlternatives: ["EtOH", "iPrOH", "Water"],
    ehsNotes: "Acute specific target organ toxicity (H370 optic nerve/CNS) elevates health score to 7; replace with EtOH.",
    aliases: ["meoh", "methanol", "ch3oh", "methyl alcohol", "甲醇"],
  },
  {
    id: "2-methf",
    canonicalName: "2-MeTHF",
    zhName: "2-甲基四氢呋喃",
    casNumber: "96-47-9",
    chemicalFamily: "Bio-based Ether",
    boilingPointC: 80,
    densityGPerMl: 0.854,
    safetyScore: 6,
    healthScore: 5,
    environmentScore: 3,
    tier: "problematic",
    recommendedReplacement: "CPME, Anisole, or iPrOAc (use BHT-stabilized 2-MeTHF if ethereal coordination required)",
    greenerAlternatives: ["Anisole", "iPrOAc", "CPME"],
    ehsNotes: "Furfural-derived bio-ether preferred over THF/Et2O for Grignard/organometallics, but still forms peroxides and is flammable (S=6).",
    aliases: ["2-methf", "2methf", "methf", "2-methyltetrahydrofuran", "2-甲基四氢呋喃"],
  },
  {
    id: "cpme",
    canonicalName: "CPME",
    zhName: "环戊基甲醚",
    casNumber: "5614-37-9",
    chemicalFamily: "Ether",
    boilingPointC: 106,
    densityGPerMl: 0.86,
    safetyScore: 5,
    healthScore: 2,
    environmentScore: 5,
    tier: "problematic",
    recommendedReplacement: "Anisole or iPrOAc",
    greenerAlternatives: ["Anisole", "iPrOAc", "2-MeTHF"],
    ehsNotes: "Hydrophobic ether resisting peroxide formation much better than THF or Et2O.",
    aliases: ["cpme", "cyclopentyl methyl ether", "环戊基甲醚"],
  },
  {
    id: "dmso",
    canonicalName: "DMSO",
    zhName: "二甲基亚砜",
    casNumber: "67-68-5",
    chemicalFamily: "Sulfoxide",
    boilingPointC: 189,
    densityGPerMl: 1.1,
    safetyScore: 1,
    healthScore: 2,
    environmentScore: 5,
    tier: "problematic",
    recommendedReplacement: "Cyrene, Propylene carbonate, or EtOH / H2O",
    greenerAlternatives: ["Cyrene", "Propylene carbonate", "EtOH"],
    ehsNotes: "Low intrinsic toxicity, but rapid transdermal carrier of dissolved toxins, high bp energy cost, and autocatalytic thermal decomposition risk above 150 °C.",
    aliases: ["dmso", "dimethyl sulfoxide", "me2so", "二甲基亚砜"],
  },
  {
    id: "mecn",
    canonicalName: "MeCN",
    zhName: "乙腈",
    casNumber: "75-05-8",
    chemicalFamily: "Nitrile",
    boilingPointC: 82,
    densityGPerMl: 0.786,
    safetyScore: 4,
    healthScore: 3,
    environmentScore: 3,
    tier: "problematic",
    recommendedReplacement: "EtOH, Acetone, or EtOAc",
    greenerAlternatives: ["EtOH", "Acetone", "EtOAc", "Propylene carbonate"],
    ehsNotes: "Placed in CHEM21 Problematic tier due to acrylonitrile byproduct supply-chain footprint and NOx/HCN waste incineration treatment.",
    aliases: ["mecn", "acn", "ch3cn", "acetonitrile", "乙腈"],
  },
  {
    id: "toluene",
    canonicalName: "Toluene",
    zhName: "甲苯",
    casNumber: "108-88-3",
    chemicalFamily: "Aromatic Hydrocarbon",
    boilingPointC: 111,
    densityGPerMl: 0.867,
    safetyScore: 5,
    healthScore: 6,
    environmentScore: 3,
    tier: "problematic",
    recommendedReplacement: "Anisole, p-Cymene, or iPrOAc",
    greenerAlternatives: ["Anisole", "iPrOAc", "n-BuOAc"],
    ehsNotes: "Suspected developmental toxicity (H361d, H=6) and aspiration hazard; far safer than benzene, yet replaceable by anisole.",
    aliases: ["toluene", "phme", "methylbenzene", "甲苯"],
  },
  {
    id: "p-cymene",
    canonicalName: "p-Cymene",
    zhName: "对伞花烃",
    casNumber: "99-87-6",
    chemicalFamily: "Bio-based Aromatic",
    boilingPointC: 177,
    densityGPerMl: 0.857,
    safetyScore: 4,
    healthScore: 2,
    environmentScore: 5,
    tier: "problematic",
    recommendedReplacement: "Anisole or iPrOAc",
    greenerAlternatives: ["Anisole", "n-BuOAc"],
    ehsNotes: "Terpene-derived renewable aromatic hydrocarbon; aquatic toxicity keeps E=5.",
    aliases: ["p-cymene", "cymene", "4-isopropyltoluene", "对伞花烃", "对异丙基甲苯"],
  },
  {
    id: "thf",
    canonicalName: "THF",
    zhName: "四氢呋喃",
    casNumber: "109-99-9",
    chemicalFamily: "Cyclic Ether",
    boilingPointC: 66,
    densityGPerMl: 0.889,
    safetyScore: 6,
    healthScore: 7,
    environmentScore: 5,
    tier: "problematic",
    recommendedReplacement: "2-MeTHF, CPME, or Anisole",
    greenerAlternatives: ["2-MeTHF", "CPME", "Anisole"],
    ehsNotes: "Peroxide-forming ether (EUH019, S=6) and suspected carcinogen (H351, H=7); water miscibility complicates solvent recovery.",
    aliases: ["thf", "tetrahydrofuran", "四氢呋喃"],
  },
  {
    id: "cyclohexane",
    canonicalName: "Cyclohexane",
    zhName: "环己烷",
    casNumber: "110-82-7",
    chemicalFamily: "Aliphatic Hydrocarbon",
    boilingPointC: 81,
    densityGPerMl: 0.779,
    safetyScore: 6,
    healthScore: 2,
    environmentScore: 7,
    tier: "problematic",
    recommendedReplacement: "EtOAc, iPrOAc, or Heptane",
    greenerAlternatives: ["iPrOAc", "EtOAc", "Heptane"],
    ehsNotes: "High flammability (S=6) and chronic aquatic toxicity (H410, E=7), though free of n-hexane peripheral neurotoxicity.",
    aliases: ["cyclohexane", "cyh", "环己烷"],
  },
  {
    id: "heptane",
    canonicalName: "Heptane",
    zhName: "正庚烷",
    casNumber: "142-82-5",
    chemicalFamily: "Aliphatic Hydrocarbon",
    boilingPointC: 98,
    densityGPerMl: 0.684,
    safetyScore: 6,
    healthScore: 2,
    environmentScore: 7,
    tier: "problematic",
    recommendedReplacement: "EtOAc or iPrOAc (standard alkane replacement for hexane)",
    greenerAlternatives: ["EtOAc", "iPrOAc"],
    ehsNotes: "Standard non-neurotoxic alkane replacement for n-hexane in chromatography and crystallizations; aquatic hazard E=7.",
    aliases: ["heptane", "n-heptane", "heptanes", "正庚烷", "庚烷"],
  },
  {
    id: "acoh",
    canonicalName: "AcOH",
    zhName: "乙酸",
    casNumber: "64-19-7",
    chemicalFamily: "Carboxylic Acid",
    boilingPointC: 118,
    densityGPerMl: 1.049,
    safetyScore: 3,
    healthScore: 7,
    environmentScore: 3,
    tier: "problematic",
    recommendedReplacement: "Aqueous citric/phosphate buffer or catalytic acid in EtOH",
    greenerAlternatives: ["EtOH", "Water"],
    ehsNotes: "Glacial acetic acid causes severe skin/eye corrosion (H314, H=7) despite low environmental persistence.",
    aliases: ["acoh", "hoac", "acetic acid", "glacial acetic acid", "乙酸", "醋酸", "冰醋酸"],
  },
  {
    id: "ethylene-glycol",
    canonicalName: "Ethylene glycol",
    zhName: "乙二醇",
    casNumber: "107-21-1",
    chemicalFamily: "Diol",
    boilingPointC: 197,
    densityGPerMl: 1.113,
    safetyScore: 1,
    healthScore: 4,
    environmentScore: 3,
    tier: "problematic",
    recommendedReplacement: "Glycerol, Propylene glycol, or EtOH",
    greenerAlternatives: ["Glycerol", "EtOH", "Water"],
    ehsNotes: "Renal oxalate metabolite toxicity (H373) and high distillation energy footprint.",
    aliases: ["ethylene glycol", "1,2-ethanediol", "eg", "乙二醇"],
  },
  {
    id: "chlorobenzene",
    canonicalName: "Chlorobenzene",
    zhName: "氯苯",
    casNumber: "108-90-7",
    chemicalFamily: "Halogenated Aromatic",
    boilingPointC: 132,
    densityGPerMl: 1.106,
    safetyScore: 3,
    healthScore: 2,
    environmentScore: 7,
    tier: "problematic",
    recommendedReplacement: "Anisole",
    greenerAlternatives: ["Anisole", "n-BuOAc"],
    ehsNotes: "Halogenated aromatic requiring specialized HCl/dioxin-abatement incineration and carrying aquatic toxicity (E=7).",
    aliases: ["chlorobenzene", "phcl", "mcb", "氯苯"],
  },

  // --- TIER 3: HAZARDOUS ---
  {
    id: "1,4-dioxane",
    canonicalName: "1,4-Dioxane",
    zhName: "1,4-二氧六环",
    casNumber: "123-91-1",
    chemicalFamily: "Cyclic Ether",
    boilingPointC: 101,
    densityGPerMl: 1.033,
    safetyScore: 7,
    healthScore: 6,
    environmentScore: 3,
    tier: "hazardous",
    recommendedReplacement: "2-MeTHF, CPME, Anisole, or t-Amyl alcohol",
    greenerAlternatives: ["Anisole", "2-MeTHF", "CPME", "n-BuOH"],
    ehsNotes: "Peroxide hazard (S=7), suspected carcinogen (H351, REACH SVHC), and persistent groundwater contaminant.",
    aliases: ["1,4-dioxane", "dioxane", "p-dioxane", "1,4-二氧六环", "二氧六环"],
  },
  {
    id: "dcm",
    canonicalName: "DCM",
    zhName: "二氯甲烷",
    casNumber: "75-09-2",
    chemicalFamily: "Chlorinated Alkane",
    boilingPointC: 40,
    densityGPerMl: 1.326,
    safetyScore: 1,
    healthScore: 7,
    environmentScore: 7,
    tier: "hazardous",
    recommendedReplacement: "EtOAc, EtOAc / EtOH (3:1), iPrOAc, DMC, or 2-MeTHF",
    greenerAlternatives: ["EtOAc", "iPrOAc", "DMC", "2-MeTHF"],
    ehsNotes: "Suspected carcinogen (H351, H=7), extremely volatile (bp 40 °C) chlorinated emission (E=7), restricted under EPA TSCA.",
    aliases: ["dcm", "ch2cl2", "dichloromethane", "methylene chloride", "二氯甲烷"],
  },
  {
    id: "dmf",
    canonicalName: "DMF",
    zhName: "N,N-二甲基甲酰胺",
    casNumber: "68-12-2",
    chemicalFamily: "Dipolar Aprotic Amide",
    boilingPointC: 153,
    densityGPerMl: 0.944,
    safetyScore: 3,
    healthScore: 9,
    environmentScore: 5,
    tier: "hazardous",
    recommendedReplacement: "Cyrene, Propylene carbonate, DMSO, or Anisole",
    greenerAlternatives: ["Cyrene", "Propylene carbonate", "DMSO", "Anisole"],
    ehsNotes: "CMR Cat 1B reproductive toxin (H360D, H=9), EU REACH restricted substance; incompatible with NaH/strong bases at heat.",
    aliases: ["dmf", "n,n-dimethylformamide", "dimethylformamide", "n,n-二甲基甲酰胺", "二甲基甲酰胺"],
  },
  {
    id: "dmac",
    canonicalName: "DMAc",
    zhName: "N,N-二甲基乙酰胺",
    casNumber: "127-19-5",
    chemicalFamily: "Dipolar Aprotic Amide",
    boilingPointC: 165,
    densityGPerMl: 0.937,
    safetyScore: 2,
    healthScore: 9,
    environmentScore: 5,
    tier: "hazardous",
    recommendedReplacement: "Cyrene, Propylene carbonate, or Anisole",
    greenerAlternatives: ["Cyrene", "Propylene carbonate", "Anisole"],
    ehsNotes: "CMR Cat 1B developmental toxin (H360D, H=9), REACH SVHC candidate for authorization.",
    aliases: ["dmac", "dma", "n,n-dimethylacetamide", "dimethylacetamide", "n,n-二甲基乙酰胺", "二甲基乙酰胺"],
  },
  {
    id: "nmp",
    canonicalName: "NMP",
    zhName: "N-甲基吡咯烷酮",
    casNumber: "872-50-4",
    chemicalFamily: "Dipolar Aprotic Lactam",
    boilingPointC: 202,
    densityGPerMl: 1.028,
    safetyScore: 1,
    healthScore: 9,
    environmentScore: 3,
    tier: "hazardous",
    recommendedReplacement: "Cyrene, Propylene carbonate, or DMSO",
    greenerAlternatives: ["Cyrene", "Propylene carbonate", "DMSO"],
    ehsNotes: "CMR Cat 1B reproductive toxin (H360D, H=9) subject to strict EU REACH Annex XVII exposure limits.",
    aliases: ["nmp", "n-methyl-2-pyrrolidone", "n-methylpyrrolidone", "1-methyl-2-pyrrolidinone", "n-甲基吡咯烷酮"],
  },
  {
    id: "mtbe",
    canonicalName: "MTBE",
    zhName: "甲基叔丁基醚",
    casNumber: "1634-04-4",
    chemicalFamily: "Ether",
    boilingPointC: 55,
    densityGPerMl: 0.74,
    safetyScore: 8,
    healthScore: 3,
    environmentScore: 5,
    tier: "hazardous",
    recommendedReplacement: "CPME, iPrOAc, or 2-MeTHF",
    greenerAlternatives: ["CPME", "iPrOAc", "EtOAc"],
    ehsNotes: "Very low flash point (-28 °C, S=8) and persistent taste/odor groundwater pollutant.",
    aliases: ["mtbe", "tbme", "tert-butyl methyl ether", "methyl tert-butyl ether", "甲基叔丁基醚"],
  },
  {
    id: "pentane",
    canonicalName: "Pentane",
    zhName: "正戊烷",
    casNumber: "109-66-0",
    chemicalFamily: "Aliphatic Hydrocarbon",
    boilingPointC: 36,
    densityGPerMl: 0.626,
    safetyScore: 8,
    healthScore: 3,
    environmentScore: 7,
    tier: "hazardous",
    recommendedReplacement: "Heptane or EtOAc",
    greenerAlternatives: ["Heptane", "EtOAc", "iPrOAc"],
    ehsNotes: "Extreme volatility (bp 36 °C), flash point -49 °C static ignition hazard (S=8), and aquatic toxicity (E=7).",
    aliases: ["pentane", "n-pentane", "pentanes", "正戊烷", "戊烷"],
  },
  {
    id: "pyridine",
    canonicalName: "Pyridine",
    zhName: "吡啶",
    casNumber: "110-86-1",
    chemicalFamily: "Heteroaromatic Base",
    boilingPointC: 115,
    densityGPerMl: 0.982,
    safetyScore: 4,
    healthScore: 7,
    environmentScore: 7,
    tier: "hazardous",
    recommendedReplacement: "Catalytic DMAP / 2,6-lutidine or inorganic K2CO3 in EtOAc",
    greenerAlternatives: ["EtOAc", "2-MeTHF"],
    ehsNotes: "Acute toxicity, noxious odor, and high NOx waste burden when used as bulk reaction solvent.",
    aliases: ["pyridine", "py", "吡啶"],
  },
  {
    id: "triethylamine",
    canonicalName: "Triethylamine",
    zhName: "三乙胺",
    casNumber: "121-44-8",
    chemicalFamily: "Aliphatic Amine",
    boilingPointC: 89,
    densityGPerMl: 0.726,
    safetyScore: 6,
    healthScore: 7,
    environmentScore: 7,
    tier: "hazardous",
    recommendedReplacement: "Stoichiometric K2CO3 / K3PO4 in EtOAc or iPrOAc (avoid bulk amine solvent)",
    greenerAlternatives: ["EtOAc", "iPrOAc"],
    ehsNotes: "Corrosive/toxic inhalation vapor (H314/H331, H=7) and flammable (S=6); avoid as bulk solvent.",
    aliases: ["triethylamine", "tea", "et3n", "net3", "三乙胺"],
  },
  {
    id: "sulfolane",
    canonicalName: "Sulfolane",
    zhName: "环丁砜",
    casNumber: "126-33-0",
    chemicalFamily: "Sulfone",
    boilingPointC: 285,
    densityGPerMl: 1.261,
    safetyScore: 1,
    healthScore: 9,
    environmentScore: 7,
    tier: "hazardous",
    recommendedReplacement: "Cyrene or Propylene carbonate",
    greenerAlternatives: ["Cyrene", "Propylene carbonate"],
    ehsNotes: "Reclassified to Hazardous in CHEM21 final ranking following H360 reproductive toxicity notification (H=9).",
    aliases: ["sulfolane", "tetramethylene sulfone", "环丁砜"],
  },

  // --- TIER 4: HIGHLY HAZARDOUS ---
  {
    id: "dce",
    canonicalName: "DCE",
    zhName: "1,2-二氯乙烷",
    casNumber: "107-06-2",
    chemicalFamily: "Chlorinated Alkane",
    boilingPointC: 84,
    densityGPerMl: 1.253,
    safetyScore: 4,
    healthScore: 10,
    environmentScore: 5,
    tier: "highly_hazardous",
    recommendedReplacement: "DMC, Anisole, EtOAc, or 2-MeTHF",
    greenerAlternatives: ["DMC", "Anisole", "EtOAc", "2-MeTHF"],
    ehsNotes: "CMR Cat 1B human carcinogen (H350, H=10) listed on EU REACH Annex XIV authorization list — eliminate immediately.",
    aliases: ["dce", "1,2-dce", "1,2-dichloroethane", "ethylene dichloride", "1,2-二氯乙烷", "二氯乙烷"],
  },
  {
    id: "chcl3",
    canonicalName: "CHCl3",
    zhName: "三氯甲烷 (氯仿)",
    casNumber: "67-66-3",
    chemicalFamily: "Chlorinated Alkane",
    boilingPointC: 61,
    densityGPerMl: 1.489,
    safetyScore: 2,
    healthScore: 7,
    environmentScore: 7,
    tier: "highly_hazardous",
    recommendedReplacement: "EtOAc, iPrOAc, or 2-MeTHF",
    greenerAlternatives: ["EtOAc", "iPrOAc", "2-MeTHF", "DMC"],
    ehsNotes: "Suspected carcinogen & severe hepatotoxin/nephrotoxin (H351/H372) generating phosgene upon air/light oxidation.",
    aliases: ["chcl3", "chloroform", "trichloromethane", "三氯甲烷", "氯仿"],
  },
  {
    id: "ccl4",
    canonicalName: "CCl4",
    zhName: "四氯化碳",
    casNumber: "56-23-5",
    chemicalFamily: "Chlorinated Alkane",
    boilingPointC: 77,
    densityGPerMl: 1.594,
    safetyScore: 2,
    healthScore: 7,
    environmentScore: 10,
    tier: "highly_hazardous",
    recommendedReplacement: "EtOAc, DMC, or Cyclohexane (CCl4 is banned under Montreal Protocol)",
    greenerAlternatives: ["EtOAc", "DMC", "Cyclohexane"],
    ehsNotes: "Montreal Protocol banned ozone-depleting substance (H420, E=10) and severe hepatotoxin (H372).",
    aliases: ["ccl4", "carbon tetrachloride", "tetrachloromethane", "四氯化碳"],
  },
  {
    id: "benzene",
    canonicalName: "Benzene",
    zhName: "苯",
    casNumber: "71-43-2",
    chemicalFamily: "Aromatic Hydrocarbon",
    boilingPointC: 80,
    densityGPerMl: 0.879,
    safetyScore: 6,
    healthScore: 10,
    environmentScore: 5,
    tier: "highly_hazardous",
    recommendedReplacement: "Anisole, Toluene, or iPrOAc",
    greenerAlternatives: ["Anisole", "iPrOAc", "Toluene"],
    ehsNotes: "IARC Group 1 human leukemogen and mutagen (H350/H340, H=10); strictly prohibited in modern synthesis.",
    aliases: ["benzene", "phh", "c6h6", "苯"],
  },
  {
    id: "diethyl-ether",
    canonicalName: "Diethyl ether",
    zhName: "乙醚",
    casNumber: "60-29-7",
    chemicalFamily: "Ether",
    boilingPointC: 35,
    densityGPerMl: 0.713,
    safetyScore: 10,
    healthScore: 3,
    environmentScore: 7,
    tier: "highly_hazardous",
    recommendedReplacement: "2-MeTHF, CPME, or iPrOAc",
    greenerAlternatives: ["2-MeTHF", "CPME", "iPrOAc"],
    ehsNotes: "Extreme flash point (-45 °C), bp 34.6 °C, autoignition 160 °C, and explosive peroxide formation give maximum Safety hazard S=10.",
    aliases: ["diethyl ether", "et2o", "ether", "ethoxyethane", "ethyl ether", "乙醚"],
  },
  {
    id: "hexane",
    canonicalName: "Hexane",
    zhName: "正己烷",
    casNumber: "110-54-3",
    chemicalFamily: "Aliphatic Hydrocarbon",
    boilingPointC: 69,
    densityGPerMl: 0.659,
    safetyScore: 8,
    healthScore: 7,
    environmentScore: 7,
    tier: "highly_hazardous",
    recommendedReplacement: "Heptane or EtOAc",
    greenerAlternatives: ["Heptane", "EtOAc", "iPrOAc"],
    ehsNotes: "Metabolized to neurotoxic 2,5-hexanedione causing peripheral neuropathy (H373/H361f, H=7) alongside S=8 flammability and E=7 aquatic toxicity; elevated to Highly Hazardous in CHEM21 consensus.",
    aliases: ["hexane", "n-hexane", "hexanes", "正己烷", "己烷"],
  },
  {
    id: "hmpa",
    canonicalName: "HMPA",
    zhName: "六甲基磷酰胺",
    casNumber: "680-31-9",
    chemicalFamily: "Phosphoramide",
    boilingPointC: 232,
    densityGPerMl: 1.03,
    safetyScore: 1,
    healthScore: 10,
    environmentScore: 7,
    tier: "highly_hazardous",
    recommendedReplacement: "Propylene carbonate, Cyrene, or DMSO",
    greenerAlternatives: ["Propylene carbonate", "Cyrene", "DMSO"],
    ehsNotes: "CMR Cat 1B carcinogen and mutagen (H350/H340, H=10).",
    aliases: ["hmpa", "hexamethylphosphoramide", "六甲基磷酰胺"],
  },
  {
    id: "nitromethane",
    canonicalName: "Nitromethane",
    zhName: "硝基甲烷",
    casNumber: "75-52-5",
    chemicalFamily: "Nitroalkane",
    boilingPointC: 101,
    densityGPerMl: 1.137,
    safetyScore: 10,
    healthScore: 6,
    environmentScore: 3,
    tier: "highly_hazardous",
    recommendedReplacement: "Propylene carbonate, MeCN, or EtOAc",
    greenerAlternatives: ["Propylene carbonate", "MeCN", "EtOAc"],
    ehsNotes: "Shock/thermal detonation sensitivity in presence of amines/bases/acids (S=10) and suspected carcinogen (H351).",
    aliases: ["nitromethane", "ch3no2", "meno2", "硝基甲烷"],
  },
];

const TIER_SEVERITY_RANK: Readonly<Record<Chem21SolventTier, number>> = {
  recommended: 1,
  problematic: 2,
  hazardous: 3,
  highly_hazardous: 4,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeSolventToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^anhy\.?\s+|^anhydrous\s+|^dry\s+/i, "");
}

function computeSolventGreennessScore100(
  tier: Chem21SolventTier,
  safetyScore: number,
  healthScore: number,
  environmentScore: number,
): number {
  const s = clamp(safetyScore, 1, 10);
  const h = clamp(healthScore, 1, 10);
  const e = clamp(environmentScore, 1, 10);
  const maxShe = Math.max(s, h, e);
  const meanShe = (s + h + e) / 3;
  // Raw EHS deduction in 0..1: 0 for (1,1,1), 1 for (10,10,10)
  const hazardIndex = (0.58 * (maxShe - 1) + 0.42 * (meanShe - 1)) / 9;

  switch (tier) {
    case "recommended":
      return round2(clamp(100 - hazardIndex * 46, 76, 100));
    case "problematic":
      return round2(clamp(73 - hazardIndex * 38, 48, 72));
    case "hazardous":
      return round2(clamp(45 - hazardIndex * 28, 22, 44));
    case "highly_hazardous":
      return round2(clamp(22 - hazardIndex * 20, 4, 18));
  }
}

const SOLVENT_LOOKUP_MAP: ReadonlyMap<string, Chem21SolventEntry> = (() => {
  const map = new Map<string, Chem21SolventEntry>();
  for (const entry of CHEM21_SOLVENT_CATALOG) {
    map.set(normalizeSolventToken(entry.id), entry);
    map.set(normalizeSolventToken(entry.canonicalName), entry);
    map.set(normalizeSolventToken(entry.zhName), entry);
    map.set(normalizeSolventToken(entry.casNumber), entry);
    for (const alias of entry.aliases) {
      map.set(normalizeSolventToken(alias), entry);
    }
  }
  return map;
})();

function entryToClassification(
  query: string,
  entry: Chem21SolventEntry,
): Chem21SolventClassification {
  const greennessScore100 = computeSolventGreennessScore100(
    entry.tier,
    entry.safetyScore,
    entry.healthScore,
    entry.environmentScore,
  );
  return {
    query,
    matched: true,
    id: entry.id,
    canonicalName: entry.canonicalName,
    zhName: entry.zhName,
    casNumber: entry.casNumber,
    chemicalFamily: entry.chemicalFamily,
    boilingPointC: entry.boilingPointC,
    densityGPerMl: entry.densityGPerMl,
    safetyScore: entry.safetyScore,
    healthScore: entry.healthScore,
    environmentScore: entry.environmentScore,
    sheScores: [entry.safetyScore, entry.healthScore, entry.environmentScore],
    tier: entry.tier,
    isHazardousOrRestricted:
      entry.tier === "hazardous" || entry.tier === "highly_hazardous",
    greennessScore100,
    recommendedReplacement: entry.recommendedReplacement,
    greenerAlternatives: entry.greenerAlternatives,
    ehsNotes: entry.ehsNotes,
  };
}

const NEAT_ALIASES = new Set([
  "neat",
  "solvent-free",
  "solvent free",
  "none",
  "bulk",
  "无溶剂",
  "纯态",
]);

/**
 * Classifies a laboratory solvent (or mixed solvent string such as "EtOAc / EtOH (3:1)")
 * according to the CHEM21 Solvent Selection Guide (Prat et al., Green Chem., 2016, 18, 288-296).
 */
export function classifyChem21Solvent(solventQuery: string): Chem21SolventClassification {
  const trimmed = (solventQuery ?? "").trim();
  const normalized = normalizeSolventToken(trimmed);

  if (!normalized || NEAT_ALIASES.has(normalized)) {
    return {
      query: trimmed || "solvent-free",
      matched: true,
      id: "solvent-free",
      canonicalName: "Solvent-free (Neat)",
      zhName: "无溶剂体系 (Neat)",
      chemicalFamily: "Solvent-free",
      safetyScore: 1,
      healthScore: 1,
      environmentScore: 1,
      sheScores: [1, 1, 1],
      tier: "recommended",
      isHazardousOrRestricted: false,
      greennessScore100: 100,
      recommendedReplacement: "Solvent-free (already optimal Principle #5 green design)",
      greenerAlternatives: ["Water", "EtOAc", "EtOH"],
      ehsNotes: "Solvent-free reaction eliminates auxiliary solvent mass and VOC emissions.",
    };
  }

  // Strip trailing ratio parentheses such as "DMF (0.2 M)" when matching a single solvent
  const withoutParens = normalizeSolventToken(normalized.replace(/\([^)]*\)/g, " "));
  const direct =
    SOLVENT_LOOKUP_MAP.get(normalized) ?? SOLVENT_LOOKUP_MAP.get(withoutParens);
  if (direct) {
    return entryToClassification(trimmed, direct);
  }

  // Check binary/ternary solvent mixtures like "EtOAc / Hexane (1:4)", "DCM:MeOH 10:1", "THF + H2O"
  if (/[/:+]|\svs\s|\sand\s/.test(withoutParens)) {
    const rawParts = withoutParens
      .split(/[/:+]|(?:\s+and\s+)/)
      .map((part) => part.replace(/\b\d+(\.\d+)?\b%/g, "").trim())
      .filter((part) => part.length > 0 && !/^\d+(\.\d+)?$/.test(part));

    const matchedEntries: Chem21SolventEntry[] = [];
    for (const part of rawParts) {
      const hit = SOLVENT_LOOKUP_MAP.get(normalizeSolventToken(part));
      if (hit && !matchedEntries.some((item) => item.id === hit.id)) {
        matchedEntries.push(hit);
      }
    }

    if (matchedEntries.length === 1) {
      return entryToClassification(trimmed, matchedEntries[0]);
    }

    if (matchedEntries.length >= 2) {
      // CHEM21 mixture rule: worst-case tier and max (S, H, E) hazard govern EHS classification
      let worst = matchedEntries[0];
      let maxS = 1;
      let maxH = 1;
      let maxE = 1;
      for (const item of matchedEntries) {
        maxS = Math.max(maxS, item.safetyScore);
        maxH = Math.max(maxH, item.healthScore);
        maxE = Math.max(maxE, item.environmentScore);
        if (
          TIER_SEVERITY_RANK[item.tier] > TIER_SEVERITY_RANK[worst.tier] ||
          (TIER_SEVERITY_RANK[item.tier] === TIER_SEVERITY_RANK[worst.tier] &&
            Math.max(item.safetyScore, item.healthScore, item.environmentScore) >
              Math.max(worst.safetyScore, worst.healthScore, worst.environmentScore))
        ) {
          worst = item;
        }
      }

      const greennessScore100 = computeSolventGreennessScore100(
        worst.tier,
        maxS,
        maxH,
        maxE,
      );
      const componentNames = matchedEntries.map((item) => item.canonicalName);

      return {
        query: trimmed,
        matched: true,
        id: `mixture:${matchedEntries.map((item) => item.id).join("+")}`,
        canonicalName: componentNames.join(" / "),
        zhName: matchedEntries.map((item) => item.zhName).join(" / "),
        chemicalFamily: "Mixed Solvent System",
        safetyScore: maxS,
        healthScore: maxH,
        environmentScore: maxE,
        sheScores: [maxS, maxH, maxE],
        tier: worst.tier,
        isHazardousOrRestricted:
          worst.tier === "hazardous" || worst.tier === "highly_hazardous",
        greennessScore100,
        recommendedReplacement:
          worst.tier === "recommended"
            ? `${componentNames.join(" / ")} (all mixture components are CHEM21 recommended)`
            : `Replace ${worst.canonicalName} with ${worst.recommendedReplacement}`,
        greenerAlternatives: worst.greenerAlternatives,
        ehsNotes: `Mixed solvent governed by limiting component ${worst.canonicalName} (${worst.tier}): ${worst.ehsNotes}`,
        mixtureComponents: componentNames,
      };
    }
  }

  return {
    query: trimmed,
    matched: false,
    id: "unclassified",
    canonicalName: trimmed,
    zhName: trimmed,
    chemicalFamily: "Unclassified Solvent",
    safetyScore: 5,
    healthScore: 5,
    environmentScore: 5,
    sheScores: [5, 5, 5],
    tier: "problematic",
    isHazardousOrRestricted: false,
    greennessScore100: 55,
    recommendedReplacement: "EtOAc, EtOH, Anisole, or Water (verify SDS for custom solvent)",
    greenerAlternatives: ["EtOAc", "EtOH", "Anisole", "Water"],
    ehsNotes:
      "Solvent not found in standard CHEM21 46-solvent catalog; conservative Problematic (5, 5, 5) default applied pending SDS verification.",
  };
}

// ============================================================================
// Quantitative Green Metrics & 5-Axis Sustainability Radar
// ============================================================================

function resolveMassG(
  massG: number | undefined,
  massMg: number | undefined,
  volumeMl?: number,
  densityGPerMl?: number,
): number {
  if (typeof massG === "number" && Number.isFinite(massG) && massG >= 0) {
    return massG;
  }
  if (typeof massMg === "number" && Number.isFinite(massMg) && massMg >= 0) {
    return massMg / 1000;
  }
  if (
    typeof volumeMl === "number" &&
    Number.isFinite(volumeMl) &&
    volumeMl >= 0 &&
    typeof densityGPerMl === "number" &&
    Number.isFinite(densityGPerMl) &&
    densityGPerMl > 0
  ) {
    return volumeMl * densityGPerMl;
  }
  return 0;
}

function isWaterName(name: string): boolean {
  const token = normalizeSolventToken(name);
  return (
    token === "water" ||
    token === "h2o" ||
    token === "aqueous" ||
    token === "di water" ||
    token === "deionized water" ||
    token === "水" ||
    token === "去离子水"
  );
}

function computeEnergyMildnessScore100(
  conditions: GreenChemistryEvaluationInput["conditions"],
): number {
  const tempC = conditions?.temperatureC ?? 25;
  const timeH = Math.max(0, conditions?.timeHours ?? 4);
  const pressureBar = Math.max(0.1, conditions?.pressureBar ?? 1);
  const mode = conditions?.heatingMode ?? "ambient";

  let score = 96;

  // Temperature window penalty (CHEM21 green energy zone: 0..70 °C, optimal 15..40 °C)
  if (tempC >= 15 && tempC <= 40) {
    score -= 0;
  } else if (tempC > 40 && tempC <= 70) {
    score -= (tempC - 40) * 0.35;
  } else if (tempC > 70 && tempC <= 140) {
    score -= 10.5 + (tempC - 70) * 0.55;
  } else if (tempC > 140) {
    score -= 49 + (tempC - 140) * 0.65;
  } else if (tempC >= 0 && tempC < 15) {
    score -= (15 - tempC) * 0.55;
  } else if (tempC >= -20 && tempC < 0) {
    score -= 8.25 + (0 - tempC) * 0.7;
  } else {
    // Cryogenic (e.g. -78 °C dry-ice / liquid N2 bath carries severe compressor/cryogen energy demand)
    score -= 22.25 + (-20 - tempC) * 0.75;
  }

  // Duration penalty
  if (timeH > 4 && timeH <= 24) {
    score -= (timeH - 4) * 0.6;
  } else if (timeH > 24) {
    score -= 12 + (timeH - 24) * 0.45;
  }

  // Elevated pressure penalty
  if (pressureBar > 1.5) {
    score -= Math.min(25, (pressureBar - 1) * 1.4);
  }

  // Energy delivery mode adjustment
  if (mode === "photochemical_led" || mode === "electrochemical" || mode === "flow") {
    score += 4;
  } else if (mode === "reflux") {
    score -= 6;
  } else if (mode === "cryogenic") {
    score -= 8;
  }

  return round2(clamp(score, 0, 100));
}

function computeCatalystSustainabilityScore100(
  catalystProfile: GreenChemistryEvaluationInput["catalystProfile"],
  auxiliaries: readonly GreenAuxiliaryMassInput[] | undefined,
): number {
  if (!catalystProfile) {
    const hasCatalystAux = (auxiliaries ?? []).some((item) => item.role === "catalyst");
    return hasCatalystAux ? 78 : 75;
  }

  const baseByMode: Readonly<Record<CatalystSustainabilityMode, number>> = {
    biocatalyst: 95,
    catalyst_free: 92,
    earth_abundant_heterogeneous: 90,
    organocatalyst: 84,
    earth_abundant_homogeneous: 78,
    precious_metal_heterogeneous: 68,
    precious_metal_homogeneous: 50,
    stoichiometric_activating_reagent: 20,
  };

  let score = baseByMode[catalystProfile.mode];
  if (catalystProfile.recyclable) {
    score += 6;
  }
  const loading = catalystProfile.loadingMolPercent;
  if (typeof loading === "number" && Number.isFinite(loading) && loading >= 0) {
    if (loading > 0 && loading <= 0.5) {
      score += 4;
    } else if (loading > 10 && loading <= 30) {
      score -= 8;
    } else if (loading > 30) {
      score -= 18;
    }
  }

  return round2(clamp(score, 0, 100));
}

function assignOverallGrade(
  overallScore100: number,
  solventTier: Chem21SolventTier,
): GreenChemistryGrade {
  let rawGrade: GreenChemistryGrade;
  if (overallScore100 >= 86) {
    rawGrade = "A+";
  } else if (overallScore100 >= 75) {
    rawGrade = "A";
  } else if (overallScore100 >= 60) {
    rawGrade = "B";
  } else if (overallScore100 >= 42) {
    rawGrade = "C";
  } else {
    rawGrade = "D";
  }

  // CHEM21 EHS guardrail: CMR / ozone-depleting / S=10 highly hazardous solvents cap grade at C;
  // hazardous solvents (DMF, DCM, NMP, 1,4-dioxane) cap grade at B.
  const rankOrder: readonly GreenChemistryGrade[] = ["A+", "A", "B", "C", "D"];
  let rankIdx = rankOrder.indexOf(rawGrade);
  if (solventTier === "highly_hazardous") {
    rankIdx = Math.max(rankIdx, rankOrder.indexOf("C"));
  } else if (solventTier === "hazardous") {
    rankIdx = Math.max(rankIdx, rankOrder.indexOf("B"));
  }

  return rankOrder[rankIdx];
}

/**
 * Evaluates quantitative ACS GCI & CHEM21 green chemistry metrics, 5-axis radar scores,
 * and overall sustainability grade ("A+".."D").
 */
export function evaluateGreenChemistryMetrics(
  input: GreenChemistryEvaluationInput,
): GreenChemistryEvaluationResult {
  const warnings: string[] = [];
  const recommendations: string[] = [];
  const reactionTitle = (input.reactionTitle ?? "").trim() || "Synthetic Protocol Green Assessment";

  // 1. Primary Solvent CHEM21 Classification
  const primarySolventQuery =
    input.primarySolvent ??
    input.auxiliaries?.find((item) => item.role === "solvent")?.name ??
    "solvent-free";
  const solventAssessment = classifyChem21Solvent(primarySolventQuery);

  // 2. Stoichiometric Reactants MW & Charged Mass
  let sumStoichReactantMw = 0;
  let reactantMassG = 0;

  for (const reactant of input.reactants) {
    const coeff =
      typeof reactant.stoichiometricCoeff === "number" &&
      Number.isFinite(reactant.stoichiometricCoeff) &&
      reactant.stoichiometricCoeff > 0
        ? reactant.stoichiometricCoeff
        : 1;
    const mw =
      typeof reactant.molecularWeightGPerMol === "number" &&
      Number.isFinite(reactant.molecularWeightGPerMol) &&
      reactant.molecularWeightGPerMol > 0
        ? reactant.molecularWeightGPerMol
        : 0;
    if (mw <= 0) {
      warnings.push(`Reactant "${reactant.name}" is missing a positive molecular weight (g/mol).`);
    }
    sumStoichReactantMw += coeff * mw;
    reactantMassG += resolveMassG(reactant.massG, reactant.massMg);
  }

  const productCoeff =
    typeof input.product.stoichiometricCoeff === "number" &&
    Number.isFinite(input.product.stoichiometricCoeff) &&
    input.product.stoichiometricCoeff > 0
      ? input.product.stoichiometricCoeff
      : 1;
  const productMw =
    typeof input.product.molecularWeightGPerMol === "number" &&
    Number.isFinite(input.product.molecularWeightGPerMol) &&
    input.product.molecularWeightGPerMol > 0
      ? input.product.molecularWeightGPerMol
      : 0;

  const isolatedProductMassG = resolveMassG(
    input.product.isolatedMassG,
    input.product.isolatedMassMg,
  );

  // 3. Auxiliary Masses (Solvents, Water, Catalysts, Additives, Workup)
  let organicSolventMassG = 0;
  let waterMassG = resolveMassG(input.waterMassG, input.waterMassMg);
  let catalystAndAdditiveMassG = 0;

  const topLevelSolventMassG = resolveMassG(
    input.solventMassG,
    input.solventMassMg,
    input.solventVolumeMl,
    solventAssessment.densityGPerMl ?? 1.0,
  );
  if (topLevelSolventMassG > 0) {
    if (solventAssessment.id === "water" || isWaterName(primarySolventQuery)) {
      waterMassG += topLevelSolventMassG;
    } else {
      organicSolventMassG += topLevelSolventMassG;
    }
  }

  for (const aux of input.auxiliaries ?? []) {
    const auxSolventClass =
      aux.role === "solvent" || aux.role === "workup_solvent"
        ? classifyChem21Solvent(aux.name)
        : undefined;
    const inferredDensity =
      aux.densityGPerMl ??
      auxSolventClass?.densityGPerMl ??
      (aux.isWater || aux.role === "workup_aqueous" || isWaterName(aux.name) ? 0.998 : undefined);
    const auxMassG = resolveMassG(aux.massG, aux.massMg, aux.volumeMl, inferredDensity);
    if (auxMassG <= 0) continue;

    if (aux.isWater || aux.role === "workup_aqueous" || isWaterName(aux.name)) {
      waterMassG += auxMassG;
    } else if (aux.role === "solvent" || aux.role === "workup_solvent") {
      organicSolventMassG += auxMassG;
    } else {
      catalystAndAdditiveMassG += auxMassG;
    }
  }

  // 4. Core Quantitative Green Chemistry Equations
  const atomEconomyPercent =
    sumStoichReactantMw > 0 && productMw > 0
      ? ((productCoeff * productMw) / sumStoichReactantMw) * 100
      : 0;

  if (atomEconomyPercent > 100.05) {
    warnings.push(
      `Calculated Atom Economy (${round2(atomEconomyPercent)}%) exceeds 100%; verify that co-reactants (e.g. O2, oxidant, coupling partner) and stoichiometric coefficients ν_i are balanced.`,
    );
  }

  const reactionMassEfficiencyPercent =
    reactantMassG > 0 && isolatedProductMassG > 0
      ? (isolatedProductMassG / reactantMassG) * 100
      : 0;

  if (reactionMassEfficiencyPercent > 100.05) {
    warnings.push(
      `Isolated product mass (${round2(isolatedProductMassG * 1000)} mg) exceeds charged reactant mass (${round2(reactantMassG * 1000)} mg); verify co-reactant mass entry or solvent residual drying.`,
    );
  }

  const totalInputMassG =
    reactantMassG + catalystAndAdditiveMassG + organicSolventMassG + waterMassG;

  const excludeSolvents = input.excludeSolventsFromSimpleEFactor !== false;
  const simpleInputMassG = excludeSolvents
    ? reactantMassG + catalystAndAdditiveMassG
    : reactantMassG + catalystAndAdditiveMassG + organicSolventMassG;

  let eFactorComplete = 0;
  let processMassIntensity = 1;
  let eFactorSimple = 0;

  if (isolatedProductMassG > 0) {
    if (totalInputMassG < isolatedProductMassG) {
      warnings.push(
        "Total input mass is less than isolated product mass; clamping Complete E-Factor to 0 (PMI = 1).",
      );
      eFactorComplete = 0;
      processMassIntensity = 1;
    } else {
      eFactorComplete = (totalInputMassG - isolatedProductMassG) / isolatedProductMassG;
      // Strict identity: PMI = m_total_inputs / m_product = eFactorComplete + 1
      processMassIntensity = eFactorComplete + 1;
    }

    eFactorSimple =
      simpleInputMassG > isolatedProductMassG
        ? (simpleInputMassG - isolatedProductMassG) / isolatedProductMassG
        : 0;
  } else {
    warnings.push(
      "Isolated product mass is 0; E-Factor and Process Mass Intensity require a positive isolated product mass.",
    );
  }

  const optimumEfficiencyPercent =
    atomEconomyPercent > 0
      ? (reactionMassEfficiencyPercent / atomEconomyPercent) * 100
      : 0;

  const totalWasteMassG = Math.max(0, totalInputMassG - isolatedProductMassG);

  // 5. 5-Axis Normalized Green Chemistry Radar (0..100)
  const atomEconomyRadar = round2(clamp(atomEconomyPercent, 0, 100));

  const pmiComponent =
    isolatedProductMassG > 0
      ? 100 / (1 + Math.pow(Math.max(0, eFactorComplete) / 25, 0.75))
      : 0;
  const wasteMinimizationRadar =
    isolatedProductMassG > 0
      ? round2(
          clamp(
            0.75 * pmiComponent + 0.25 * clamp(reactionMassEfficiencyPercent, 0, 100),
            0,
            100,
          ),
        )
      : 0;

  const solventSafetyRadar = solventAssessment.greennessScore100;
  const energyMildnessRadar = computeEnergyMildnessScore100(input.conditions);
  const catalystSustainabilityRadar = computeCatalystSustainabilityScore100(
    input.catalystProfile,
    input.auxiliaries,
  );

  const radarScores: GreenChemistryRadarScores = {
    atomEconomy: atomEconomyRadar,
    wasteMinimization: wasteMinimizationRadar,
    solventSafety: solventSafetyRadar,
    energyMildness: energyMildnessRadar,
    catalystSustainability: catalystSustainabilityRadar,
  };

  const overallScore100 = round2(
    clamp(
      0.22 * radarScores.atomEconomy +
        0.28 * radarScores.wasteMinimization +
        0.24 * radarScores.solventSafety +
        0.13 * radarScores.energyMildness +
        0.13 * radarScores.catalystSustainability,
      0,
      100,
    ),
  );

  const grade = assignOverallGrade(overallScore100, solventAssessment.tier);

  // 6. Actionable ACS GCI / CHEM21 Optimization Recommendations
  if (solventAssessment.tier === "highly_hazardous") {
    warnings.push(
      `CHEM21 Highly Hazardous Solvent Alert: ${solventAssessment.canonicalName} (S=${solventAssessment.safetyScore}, H=${solventAssessment.healthScore}, E=${solventAssessment.environmentScore}) caps overall green grade at C or below.`,
    );
    recommendations.push(
      `Eliminate ${solventAssessment.canonicalName} immediately; substitute with CHEM21 greener alternative: ${solventAssessment.recommendedReplacement}.`,
    );
  } else if (solventAssessment.tier === "hazardous") {
    recommendations.push(
      `Replace CHEM21 Hazardous solvent ${solventAssessment.canonicalName} (S=${solventAssessment.safetyScore}, H=${solventAssessment.healthScore}, E=${solventAssessment.environmentScore}) with ${solventAssessment.recommendedReplacement}.`,
    );
  } else if (solventAssessment.tier === "problematic") {
    recommendations.push(
      `Consider upgrading CHEM21 Problematic solvent ${solventAssessment.canonicalName} to ${solventAssessment.recommendedReplacement} for scale-up.`,
    );
  }

  if (isolatedProductMassG > 0 && processMassIntensity > 30) {
    const solventSharePct =
      totalInputMassG > 0
        ? round2(((organicSolventMassG + waterMassG) / totalInputMassG) * 100)
        : 0;
    recommendations.push(
      `High Process Mass Intensity (PMI = ${round2(processMassIntensity)} g/g; solvents/water account for ${solventSharePct}% of mass): increase substrate molarity (e.g. 0.5-1.0 M) or recycle distillation solvent.`,
    );
  }

  if (atomEconomyPercent > 0 && atomEconomyPercent < 60) {
    recommendations.push(
      `Low Atom Economy (${round2(atomEconomyPercent)}%): replace stoichiometric leaving groups or coupling reagents with catalytic C-H / aerobic / atom-economic pathways.`,
    );
  }

  if (optimumEfficiencyPercent > 0 && optimumEfficiencyPercent < 55) {
    recommendations.push(
      `Optimum Efficiency (OE = ${round2(optimumEfficiencyPercent)}%) indicates significant yield loss or excess reagent loading relative to theoretical Atom Economy.`,
    );
  }

  if (energyMildnessRadar < 65) {
    recommendations.push(
      "High thermal/cryogenic energy penalty: explore ambient catalytic activation, LED photocatalysis, or continuous-flow heat transfer.",
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(
      "Protocol aligns well with ACS GCI & CHEM21 green synthesis benchmarks; document solvent recovery rate for pilot scale-up.",
    );
  }

  return {
    reactionTitle,
    atomEconomyPercent,
    reactionMassEfficiencyPercent,
    eFactorSimple,
    eFactorComplete,
    processMassIntensity,
    optimumEfficiencyPercent,
    solventAssessment,
    massBreakdown: {
      reactantMassG,
      catalystAndAdditiveMassG,
      organicSolventMassG,
      waterMassG,
      totalInputMassG,
      simpleInputMassG,
      isolatedProductMassG,
      totalWasteMassG,
    },
    radarScores,
    overallScore100,
    grade,
    recommendations,
    warnings,
  };
}

const TIER_DISPLAY_LABEL: Readonly<Record<Chem21SolventTier, string>> = {
  recommended: "Recommended (推荐绿色溶剂)",
  problematic: "Problematic (需谨慎评估)",
  hazardous: "Hazardous (高危溶剂)",
  highly_hazardous: "Highly Hazardous (极高危 / 严禁放大)",
};

/**
 * Generates a complete ACS GCI & CHEM21 Green Chemistry Markdown Assessment Report.
 */
export function formatGreenChemistryReportMarkdown(
  result: GreenChemistryEvaluationResult,
): string {
  const { solventAssessment: sol, massBreakdown: mb, radarScores: radar } = result;
  const lines: string[] = [
    `# ACS GCI / CHEM21 Green Chemistry Assessment Report`,
    ``,
    `- **Protocol**: ${result.reactionTitle}`,
    `- **Overall Sustainability Grade**: **${result.grade}** (${result.overallScore100.toFixed(1)} / 100)`,
    `- **Primary Solvent**: ${sol.canonicalName} (${sol.zhName}) — **${TIER_DISPLAY_LABEL[sol.tier]}**`,
    ``,
    `## 1. Quantitative Green Metrics`,
    ``,
    `| Metric | Formula | Value | Unit |`,
    `| :--- | :--- | :---: | :---: |`,
    `| **Atom Economy (AE)** | $\\text{MW}_{\\text{prod}} / \\sum \\nu_i \\text{MW}_i \\times 100\\%$ | **${result.atomEconomyPercent.toFixed(2)}%** | % |`,
    `| **Reaction Mass Efficiency (RME)** | $m_{\\text{prod}} / \\sum m_{\\text{reactants}} \\times 100\\%$ | **${result.reactionMassEfficiencyPercent.toFixed(2)}%** | % |`,
    `| **Optimum Efficiency (OE)** | $(\\text{RME} / \\text{AE}) \\times 100\\%$ | **${result.optimumEfficiencyPercent.toFixed(2)}%** | % |`,
    `| **Process Mass Intensity (PMI)** | $m_{\\text{total inputs}} / m_{\\text{prod}} = \\text{cEF} + 1$ | **${result.processMassIntensity.toFixed(2)}** | g / g |`,
    `| **Complete E-Factor (cEF)** | $(m_{\\text{total inputs}} - m_{\\text{prod}}) / m_{\\text{prod}}$ | **${result.eFactorComplete.toFixed(2)}** | g waste / g prod |`,
    `| **Simple E-Factor (sEF)** | $(m_{\\text{simple inputs}} - m_{\\text{prod}}) / m_{\\text{prod}}$ | **${result.eFactorSimple.toFixed(2)}** | g waste / g prod |`,
    ``,
    `## 2. CHEM21 Solvent EHS Classification`,
    ``,
    `- **Solvent**: ${sol.canonicalName}${sol.casNumber ? ` (CAS ${sol.casNumber})` : ""}`,
    `- **CHEM21 Tier**: \`${sol.tier}\` — ${TIER_DISPLAY_LABEL[sol.tier]}`,
    `- **Safety / Health / Environment (1..10)**: \`S = ${sol.safetyScore}\`, \`H = ${sol.healthScore}\`, \`E = ${sol.environmentScore}\``,
    `- **Recommended Greener Replacement**: ${sol.recommendedReplacement}`,
    `- **EHS Rationale**: ${sol.ehsNotes}`,
    ``,
    `## 3. 5-Axis Green Chemistry Radar Scores (0..100)`,
    ``,
    `| Dimension | Score (0..100) |`,
    `| :--- | :---: |`,
    `| Atom Economy | ${radar.atomEconomy.toFixed(1)} |`,
    `| Waste Minimization (PMI / RME) | ${radar.wasteMinimization.toFixed(1)} |`,
    `| Solvent EHS Safety (CHEM21) | ${radar.solventSafety.toFixed(1)} |`,
    `| Energy Mildness | ${radar.energyMildness.toFixed(1)} |`,
    `| Catalyst Sustainability | ${radar.catalystSustainability.toFixed(1)} |`,
    ``,
    `## 4. Mass Balance Inventory`,
    ``,
    `- **Stoichiometric Reactants**: ${(mb.reactantMassG * 1000).toFixed(1)} mg (${mb.reactantMassG.toFixed(4)} g)`,
    `- **Catalysts & Additives**: ${(mb.catalystAndAdditiveMassG * 1000).toFixed(1)} mg (${mb.catalystAndAdditiveMassG.toFixed(4)} g)`,
    `- **Organic Solvents**: ${(mb.organicSolventMassG * 1000).toFixed(1)} mg (${mb.organicSolventMassG.toFixed(4)} g)`,
    `- **Aqueous / Water Inputs**: ${(mb.waterMassG * 1000).toFixed(1)} mg (${mb.waterMassG.toFixed(4)} g)`,
    `- **Total Process Input Mass**: ${(mb.totalInputMassG * 1000).toFixed(1)} mg (${mb.totalInputMassG.toFixed(4)} g)`,
    `- **Isolated Product Mass**: ${(mb.isolatedProductMassG * 1000).toFixed(1)} mg (${mb.isolatedProductMassG.toFixed(4)} g)`,
    ``,
    `## 5. Green Process Recommendations`,
    ``,
    ...result.recommendations.map((rec) => `- ${rec}`),
  ];

  if (result.warnings.length > 0) {
    lines.push(``, `## 6. Diagnostic Warnings`, ``);
    for (const warning of result.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return lines.join("\n") + "\n";
}
