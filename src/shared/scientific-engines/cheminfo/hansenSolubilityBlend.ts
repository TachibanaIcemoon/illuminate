/**
 * Hansen Solubility Parameters (HSP) Co-Solvent & Green Replacement Optimizer
 *
 * Implements Charles M. Hansen's 3D solubility parameter model (deltaD, deltaP, deltaH in MPa^0.5):
 * - Curated 40-solvent HSP database with authentic literature parameters (Hansen 2007; Sherwood 2014),
 *   CAS registry numbers, molar volumes, boiling points, proticity, and CHEM21 green safety tiers.
 * - Binary, ternary, and arbitrary N-component volume-fraction mixing:
 *     delta_mix = sum_i (phi_i * delta_i)
 * - Weighted Hansen distance:
 *     R_a = sqrt(4 * (dD_1 - dD_2)^2 + (dP_1 - dP_2)^2 + (dH_1 - dH_2)^2)
 * - Relative Energy Difference against a solute solubility sphere radius R_0:
 *     RED = R_a / R_0   (RED <= 1 inside solubility sphere)
 * - Exact closed-form quadratic binary & 2-simplex ternary volume-fraction optimization, plus
 *   automated green binary co-solvent blend search replacing hazardous DCM, DMF, or NMP.
 */

export interface HansenCoordinates {
  /** Dispersion cohesion parameter delta_D (MPa^0.5). */
  readonly deltaD: number;
  /** Polar dipolar cohesion parameter delta_P (MPa^0.5). */
  readonly deltaP: number;
  /** Hydrogen-bonding / electron-exchange parameter delta_H (MPa^0.5). */
  readonly deltaH: number;
}

export type SolventSafetyTier = "recommended" | "problematic" | "hazardous";

export type SolventChemicalClass =
  | "halogenated"
  | "dipolar_aprotic"
  | "ether"
  | "hydrocarbon"
  | "aromatic"
  | "amine"
  | "nitrile"
  | "alcohol"
  | "diol"
  | "ketone"
  | "ester"
  | "carbonate"
  | "acid"
  | "aqueous";

export interface HansenSolvent extends HansenCoordinates {
  readonly id: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly casNumber: string;
  readonly aliases: readonly string[];
  /** Liquid molar volume V_m at 25 C (mL/mol). */
  readonly molarVolumeMlPerMol: number;
  /** Normal boiling point at 1 atm (deg C). */
  readonly boilingPointC: number;
  readonly chemicalClass: SolventChemicalClass;
  readonly safetyTier: SolventSafetyTier;
  /** True if the solvent bears labile O-H / N-H hydrogen-bond donor protons. */
  readonly protic: boolean;
}

export interface HansenSphereTarget extends HansenCoordinates {
  /** Solute interaction sphere radius R_0 (MPa^0.5); must be strictly positive. */
  readonly r0: number;
  readonly label?: string;
}

export interface RelativeEnergyDifferenceResult {
  readonly ra: number;
  readonly r0: number;
  readonly red: number;
  readonly isInsideSphere: boolean;
}

export interface BlendComponentInput {
  readonly solvent: string | HansenCoordinates;
  readonly volumeFraction: number;
}

export interface VolumeFractionBlendOptions {
  /**
   * When true (default), positive volume fractions (e.g. 70 and 30, or 0.7 and 0.3) are
   * normalized to sum to 1. When false, inputs must already sum to 1 within `sumTolerance`.
   */
  readonly normalize?: boolean;
  /** Allowed deviation from 1.0 when `normalize` is false. Defaults to 1e-6. */
  readonly sumTolerance?: number;
}

export interface HansenBlendResult {
  readonly deltaMix: HansenCoordinates;
  /** Total Hildebrand solubility parameter sqrt(dD^2 + dP^2 + dH^2) (MPa^0.5). */
  readonly deltaTotal: number;
  readonly normalizedFractions: readonly number[];
  /**
   * Effective mixture molar volume V_m,mix = 1 / sum_i(phi_i / V_m,i) (mL/mol),
   * populated when every component provides `molarVolumeMlPerMol`.
   */
  readonly effectiveMolarVolumeMlPerMol?: number;
}

export interface TernaryOptimizationResult {
  readonly phi1: number;
  readonly phi2: number;
  readonly phi3: number;
  readonly deltaMix: HansenCoordinates;
  readonly deltaTotal: number;
  readonly ra: number;
}

export type HazardousTargetPreset = "DCM" | "DMF" | "NMP";

export interface GreenBlendSearchOptions {
  /** Solute interaction radius R_0 (MPa^0.5) for RED calculation. Defaults to 4.0 MPa^0.5. */
  readonly r0?: number;
  /**
   * Allowed CHEM21 safety tiers for candidate co-solvents.
   * Defaults to `["recommended"]`. Passing `"hazardous"` throws a RangeError.
   */
  readonly allowedSafetyTiers?: readonly SolventSafetyTier[];
  /** Require candidate solvent pairs to be mutually miscible at 25 C. Defaults to true. */
  readonly requireMiscible?: boolean;
  /** Restrict candidates to aprotic solvents (`protic === false`). Defaults to false. */
  readonly aproticOnly?: boolean;
  /** Optional upper limit on each candidate solvent's normal boiling point (deg C). */
  readonly maxBoilingPointC?: number;
  /**
   * Minimum volume fraction required for the minor component so genuinely binary blends
   * are returned. Must lie in [0, 0.5]. Defaults to 0.05 (5% v/v).
   */
  readonly minMinorVolumeFraction?: number;
  /**
   * Optional volume-fraction quantization increment in (0, 0.5] (e.g. 0.01 for 1% v/v steps).
   * Omit for the exact continuous analytical optimum.
   */
  readonly volumeFractionStep?: number;
  /** Maximum number of top-ranked binary blends to return. Defaults to 5. */
  readonly topK?: number;
  /** Optional list of solvent IDs or aliases to exclude from candidate pools. */
  readonly excludeSolvents?: readonly string[];
}

export interface GreenBinaryBlendCandidate {
  readonly solvent1: HansenSolvent;
  readonly solvent2: HansenSolvent;
  readonly phi1: number;
  readonly phi2: number;
  readonly volumePercent1: number;
  readonly volumePercent2: number;
  readonly deltaMix: HansenCoordinates;
  readonly deltaTotal: number;
  readonly ra: number;
  readonly r0: number;
  readonly red: number;
  readonly isInsideSphere: boolean;
  readonly miscible: boolean;
  readonly maxBoilingPointC: number;
}

/**
 * Curated 40-solvent Hansen Solubility Parameters database (units: MPa^0.5 at 25 C).
 * Sources: C. M. Hansen, "Hansen Solubility Parameters: A User's Handbook", 2nd Ed. (2007);
 * J. Sherwood et al., Chem. Commun. 2014, 50, 9650 (Cyrene); D. Prat et al., Green Chem. 2016 (CHEM21).
 */
export const HANSEN_SOLVENT_DATABASE: readonly HansenSolvent[] = [
  // --- Hazardous / Restricted Solvents (11) ---
  {
    id: "dcm",
    name: "Dichloromethane",
    abbreviation: "DCM",
    casNumber: "75-09-2",
    aliases: ["methylene chloride", "methylene dichloride", "ch2cl2"],
    deltaD: 18.2,
    deltaP: 6.3,
    deltaH: 6.1,
    molarVolumeMlPerMol: 63.9,
    boilingPointC: 39.6,
    chemicalClass: "halogenated",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "chloroform",
    name: "Chloroform",
    abbreviation: "CHCl3",
    casNumber: "67-66-3",
    aliases: ["trichloromethane"],
    deltaD: 17.8,
    deltaP: 3.1,
    deltaH: 5.7,
    molarVolumeMlPerMol: 80.7,
    boilingPointC: 61.2,
    chemicalClass: "halogenated",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "chlorobenzene",
    name: "Chlorobenzene",
    abbreviation: "PhCl",
    casNumber: "108-90-7",
    aliases: ["monochlorobenzene", "mcb", "c6h5cl"],
    deltaD: 19.0,
    deltaP: 4.3,
    deltaH: 2.0,
    molarVolumeMlPerMol: 102.1,
    boilingPointC: 131.7,
    chemicalClass: "halogenated",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "dmf",
    name: "N,N-Dimethylformamide",
    abbreviation: "DMF",
    casNumber: "68-12-2",
    aliases: ["dimethylformamide", "n,n-dmf"],
    deltaD: 17.4,
    deltaP: 13.7,
    deltaH: 11.3,
    molarVolumeMlPerMol: 77.0,
    boilingPointC: 153.0,
    chemicalClass: "dipolar_aprotic",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "dmac",
    name: "N,N-Dimethylacetamide",
    abbreviation: "DMAc",
    casNumber: "127-19-5",
    aliases: ["dimethylacetamide", "dma"],
    deltaD: 16.8,
    deltaP: 11.5,
    deltaH: 10.2,
    molarVolumeMlPerMol: 92.5,
    boilingPointC: 165.0,
    chemicalClass: "dipolar_aprotic",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "nmp",
    name: "N-Methyl-2-pyrrolidone",
    abbreviation: "NMP",
    casNumber: "872-50-4",
    aliases: ["n-methylpyrrolidone", "1-methyl-2-pyrrolidinone"],
    deltaD: 18.0,
    deltaP: 12.3,
    deltaH: 7.2,
    molarVolumeMlPerMol: 96.5,
    boilingPointC: 202.0,
    chemicalClass: "dipolar_aprotic",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "1_4_dioxane",
    name: "1,4-Dioxane",
    abbreviation: "Dioxane",
    casNumber: "123-91-1",
    aliases: ["p-dioxane", "1,4-dioxan"],
    deltaD: 19.0,
    deltaP: 1.8,
    deltaH: 7.4,
    molarVolumeMlPerMol: 85.7,
    boilingPointC: 101.1,
    chemicalClass: "ether",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "diethyl_ether",
    name: "Diethyl ether",
    abbreviation: "Et2O",
    casNumber: "60-29-7",
    aliases: ["ethyl ether", "ether"],
    deltaD: 14.5,
    deltaP: 2.9,
    deltaH: 5.1,
    molarVolumeMlPerMol: 104.8,
    boilingPointC: 34.6,
    chemicalClass: "ether",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "hexane",
    name: "n-Hexane",
    abbreviation: "Hexane",
    casNumber: "110-54-3",
    aliases: ["hexanes", "c6h14"],
    deltaD: 14.9,
    deltaP: 0.0,
    deltaH: 0.0,
    molarVolumeMlPerMol: 131.6,
    boilingPointC: 68.7,
    chemicalClass: "hydrocarbon",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "pyridine",
    name: "Pyridine",
    abbreviation: "Py",
    casNumber: "110-86-1",
    aliases: ["c5h5n"],
    deltaD: 19.0,
    deltaP: 8.8,
    deltaH: 5.9,
    molarVolumeMlPerMol: 80.9,
    boilingPointC: 115.2,
    chemicalClass: "amine",
    safetyTier: "hazardous",
    protic: false,
  },
  {
    id: "triethylamine",
    name: "Triethylamine",
    abbreviation: "Et3N",
    casNumber: "121-44-8",
    aliases: ["tea", "n,n-diethylethanamine"],
    deltaD: 17.8,
    deltaP: 0.4,
    deltaH: 1.0,
    molarVolumeMlPerMol: 138.6,
    boilingPointC: 89.3,
    chemicalClass: "amine",
    safetyTier: "hazardous",
    protic: false,
  },

  // --- Problematic / Caution Solvents (11) ---
  {
    id: "thf",
    name: "Tetrahydrofuran",
    abbreviation: "THF",
    casNumber: "109-99-9",
    aliases: ["oxolane"],
    deltaD: 16.8,
    deltaP: 5.7,
    deltaH: 8.0,
    molarVolumeMlPerMol: 81.7,
    boilingPointC: 66.0,
    chemicalClass: "ether",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "2_methf",
    name: "2-Methyltetrahydrofuran",
    abbreviation: "2-MeTHF",
    casNumber: "96-47-9",
    aliases: ["2-methyl-thf", "methf"],
    deltaD: 16.9,
    deltaP: 5.0,
    deltaH: 4.6,
    molarVolumeMlPerMol: 100.2,
    boilingPointC: 80.2,
    chemicalClass: "ether",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "cpme",
    name: "Cyclopentyl methyl ether",
    abbreviation: "CPME",
    casNumber: "5614-37-9",
    aliases: ["methoxycyclopentane"],
    deltaD: 16.7,
    deltaP: 4.3,
    deltaH: 4.3,
    molarVolumeMlPerMol: 116.5,
    boilingPointC: 106.0,
    chemicalClass: "ether",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "mtbe",
    name: "Methyl tert-butyl ether",
    abbreviation: "MTBE",
    casNumber: "1634-04-4",
    aliases: ["tbme", "tert-butyl methyl ether"],
    deltaD: 14.8,
    deltaP: 4.3,
    deltaH: 5.0,
    molarVolumeMlPerMol: 119.0,
    boilingPointC: 55.2,
    chemicalClass: "ether",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "toluene",
    name: "Toluene",
    abbreviation: "PhMe",
    casNumber: "108-88-3",
    aliases: ["methylbenzene", "toluol"],
    deltaD: 18.0,
    deltaP: 1.4,
    deltaH: 2.0,
    molarVolumeMlPerMol: 106.8,
    boilingPointC: 110.6,
    chemicalClass: "aromatic",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "heptane",
    name: "n-Heptane",
    abbreviation: "Heptane",
    casNumber: "142-82-5",
    aliases: ["heptanes", "c7h16"],
    deltaD: 15.3,
    deltaP: 0.0,
    deltaH: 0.0,
    molarVolumeMlPerMol: 147.4,
    boilingPointC: 98.4,
    chemicalClass: "hydrocarbon",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "cyclohexane",
    name: "Cyclohexane",
    abbreviation: "CyH",
    casNumber: "110-82-7",
    aliases: ["c6h12"],
    deltaD: 16.8,
    deltaP: 0.0,
    deltaH: 0.2,
    molarVolumeMlPerMol: 108.7,
    boilingPointC: 80.7,
    chemicalClass: "hydrocarbon",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "acetonitrile",
    name: "Acetonitrile",
    abbreviation: "MeCN",
    casNumber: "75-05-8",
    aliases: ["acn", "ch3cn", "methyl cyanide"],
    deltaD: 15.3,
    deltaP: 18.0,
    deltaH: 6.1,
    molarVolumeMlPerMol: 52.6,
    boilingPointC: 81.6,
    chemicalClass: "nitrile",
    safetyTier: "problematic",
    protic: false,
  },
  {
    id: "methanol",
    name: "Methanol",
    abbreviation: "MeOH",
    casNumber: "67-56-1",
    aliases: ["methyl alcohol", "ch3oh"],
    deltaD: 15.1,
    deltaP: 12.3,
    deltaH: 22.3,
    molarVolumeMlPerMol: 40.7,
    boilingPointC: 64.7,
    chemicalClass: "alcohol",
    safetyTier: "problematic",
    protic: true,
  },
  {
    id: "acetic_acid",
    name: "Acetic acid",
    abbreviation: "AcOH",
    casNumber: "64-19-7",
    aliases: ["ethanoic acid", "hoac", "glacial acetic acid"],
    deltaD: 14.5,
    deltaP: 8.0,
    deltaH: 13.5,
    molarVolumeMlPerMol: 57.1,
    boilingPointC: 117.9,
    chemicalClass: "acid",
    safetyTier: "problematic",
    protic: true,
  },
  {
    id: "dmso",
    name: "Dimethyl sulfoxide",
    abbreviation: "DMSO",
    casNumber: "67-68-5",
    aliases: ["methyl sulfoxide", "me2so"],
    deltaD: 18.4,
    deltaP: 16.4,
    deltaH: 10.2,
    molarVolumeMlPerMol: 71.3,
    boilingPointC: 189.0,
    chemicalClass: "dipolar_aprotic",
    safetyTier: "problematic",
    protic: false,
  },

  // --- Recommended / Green Safe Solvents (18) ---
  {
    id: "water",
    name: "Water",
    abbreviation: "H2O",
    casNumber: "7732-18-5",
    aliases: ["deionized water", "distilled water"],
    deltaD: 15.5,
    deltaP: 16.0,
    deltaH: 42.3,
    molarVolumeMlPerMol: 18.0,
    boilingPointC: 100.0,
    chemicalClass: "aqueous",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "ethanol",
    name: "Ethanol",
    abbreviation: "EtOH",
    casNumber: "64-17-5",
    aliases: ["ethyl alcohol", "c2h5oh"],
    deltaD: 15.8,
    deltaP: 8.8,
    deltaH: 19.4,
    molarVolumeMlPerMol: 58.5,
    boilingPointC: 78.4,
    chemicalClass: "alcohol",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "isopropanol",
    name: "Isopropanol",
    abbreviation: "iPrOH",
    casNumber: "67-63-0",
    aliases: ["2-propanol", "ipa", "isopropyl alcohol"],
    deltaD: 15.8,
    deltaP: 6.1,
    deltaH: 16.4,
    molarVolumeMlPerMol: 76.8,
    boilingPointC: 82.6,
    chemicalClass: "alcohol",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "1_butanol",
    name: "1-Butanol",
    abbreviation: "n-BuOH",
    casNumber: "71-36-3",
    aliases: ["n-butanol", "butan-1-ol", "butyl alcohol"],
    deltaD: 16.0,
    deltaP: 5.7,
    deltaH: 15.8,
    molarVolumeMlPerMol: 91.5,
    boilingPointC: 117.7,
    chemicalClass: "alcohol",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "ethylene_glycol",
    name: "Ethylene glycol",
    abbreviation: "EG",
    casNumber: "107-21-1",
    aliases: ["1,2-ethanediol", "monoethylene glycol"],
    deltaD: 17.0,
    deltaP: 11.0,
    deltaH: 26.0,
    molarVolumeMlPerMol: 55.8,
    boilingPointC: 197.3,
    chemicalClass: "diol",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "propylene_glycol",
    name: "Propylene glycol",
    abbreviation: "PG",
    casNumber: "57-55-6",
    aliases: ["1,2-propanediol", "propane-1,2-diol"],
    deltaD: 16.8,
    deltaP: 9.4,
    deltaH: 23.3,
    molarVolumeMlPerMol: 73.6,
    boilingPointC: 188.2,
    chemicalClass: "diol",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "acetone",
    name: "Acetone",
    abbreviation: "Me2CO",
    casNumber: "67-64-1",
    aliases: ["2-propanone", "propanone"],
    deltaD: 15.5,
    deltaP: 10.4,
    deltaH: 7.0,
    molarVolumeMlPerMol: 74.0,
    boilingPointC: 56.1,
    chemicalClass: "ketone",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "mek",
    name: "Methyl ethyl ketone",
    abbreviation: "MEK",
    casNumber: "78-93-3",
    aliases: ["2-butanone", "butanone"],
    deltaD: 16.0,
    deltaP: 9.0,
    deltaH: 5.1,
    molarVolumeMlPerMol: 90.1,
    boilingPointC: 79.6,
    chemicalClass: "ketone",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "diacetone_alcohol",
    name: "Diacetone alcohol",
    abbreviation: "DAA",
    casNumber: "123-42-2",
    aliases: ["4-hydroxy-4-methylpentan-2-one"],
    deltaD: 15.8,
    deltaP: 8.2,
    deltaH: 10.8,
    molarVolumeMlPerMol: 124.2,
    boilingPointC: 167.9,
    chemicalClass: "ketone",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "ethyl_acetate",
    name: "Ethyl acetate",
    abbreviation: "EtOAc",
    casNumber: "141-78-6",
    aliases: ["ea", "ethyl ethanoate"],
    deltaD: 15.8,
    deltaP: 5.3,
    deltaH: 7.2,
    molarVolumeMlPerMol: 98.5,
    boilingPointC: 77.1,
    chemicalClass: "ester",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "isopropyl_acetate",
    name: "Isopropyl acetate",
    abbreviation: "iPrOAc",
    casNumber: "108-21-4",
    aliases: ["2-propyl acetate", "ipac"],
    deltaD: 14.9,
    deltaP: 4.5,
    deltaH: 8.2,
    molarVolumeMlPerMol: 117.1,
    boilingPointC: 88.6,
    chemicalClass: "ester",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "butyl_acetate",
    name: "n-Butyl acetate",
    abbreviation: "BuOAc",
    casNumber: "123-86-4",
    aliases: ["butyl acetate", "n-buoac"],
    deltaD: 15.8,
    deltaP: 3.7,
    deltaH: 6.3,
    molarVolumeMlPerMol: 132.5,
    boilingPointC: 126.1,
    chemicalClass: "ester",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "ethyl_lactate",
    name: "Ethyl lactate",
    abbreviation: "EtLac",
    casNumber: "97-64-3",
    aliases: ["ethyl 2-hydroxypropanoate"],
    deltaD: 16.0,
    deltaP: 7.6,
    deltaH: 12.5,
    molarVolumeMlPerMol: 115.0,
    boilingPointC: 154.0,
    chemicalClass: "ester",
    safetyTier: "recommended",
    protic: true,
  },
  {
    id: "dimethyl_carbonate",
    name: "Dimethyl carbonate",
    abbreviation: "DMC",
    casNumber: "616-38-6",
    aliases: ["carbonic acid dimethyl ester"],
    deltaD: 15.5,
    deltaP: 3.9,
    deltaH: 9.7,
    molarVolumeMlPerMol: 84.2,
    boilingPointC: 90.0,
    chemicalClass: "carbonate",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "propylene_carbonate",
    name: "Propylene carbonate",
    abbreviation: "PC",
    casNumber: "108-32-7",
    aliases: ["4-methyl-1,3-dioxolan-2-one"],
    deltaD: 20.0,
    deltaP: 18.0,
    deltaH: 4.1,
    molarVolumeMlPerMol: 85.2,
    boilingPointC: 242.0,
    chemicalClass: "carbonate",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "anisole",
    name: "Anisole",
    abbreviation: "PhOMe",
    casNumber: "100-66-3",
    aliases: ["methoxybenzene", "methyl phenyl ether"],
    deltaD: 17.8,
    deltaP: 4.1,
    deltaH: 6.7,
    molarVolumeMlPerMol: 109.1,
    boilingPointC: 153.8,
    chemicalClass: "aromatic",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "cyrene",
    name: "Cyrene",
    abbreviation: "Cyrene",
    casNumber: "53716-82-8",
    aliases: ["dihydrolevoglucosenone"],
    deltaD: 18.8,
    deltaP: 10.6,
    deltaH: 7.0,
    molarVolumeMlPerMol: 102.4,
    boilingPointC: 227.0,
    chemicalClass: "dipolar_aprotic",
    safetyTier: "recommended",
    protic: false,
  },
  {
    id: "gamma_valerolactone",
    name: "gamma-Valerolactone",
    abbreviation: "GVL",
    casNumber: "108-29-2",
    aliases: ["5-methyloxolan-2-one", "g-valerolactone"],
    deltaD: 17.5,
    deltaP: 11.8,
    deltaH: 6.6,
    molarVolumeMlPerMol: 95.3,
    boilingPointC: 207.0,
    chemicalClass: "ester",
    safetyTier: "recommended",
    protic: false,
  },
];

function normalizeLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "_");
}

const SOLVENT_LOOKUP_MAP: ReadonlyMap<string, HansenSolvent> = (() => {
  const map = new Map<string, HansenSolvent>();
  for (const solvent of HANSEN_SOLVENT_DATABASE) {
    const keys = [
      solvent.id,
      solvent.name,
      solvent.abbreviation,
      solvent.casNumber,
      ...solvent.aliases,
    ];
    for (const key of keys) {
      map.set(normalizeLookupKey(key), solvent);
      // Also index stripped alphanumeric form (e.g. "1,4-dioxane" -> "14dioxane", "2-MeTHF" -> "2methf")
      const compact = key.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      if (compact.length > 0 && !map.has(compact)) {
        map.set(compact, solvent);
      }
    }
  }
  return map;
})();

/**
 * Looks up a solvent from the 40-solvent database by ID, IUPAC/common name,
 * abbreviation, CAS number, or alias (case-insensitive).
 */
export function getHansenSolvent(query: string): HansenSolvent | undefined {
  if (typeof query !== "string" || query.trim().length === 0) {
    return undefined;
  }
  const normalized = normalizeLookupKey(query);
  const direct = SOLVENT_LOOKUP_MAP.get(normalized);
  if (direct !== undefined) {
    return direct;
  }
  const compact = query.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return SOLVENT_LOOKUP_MAP.get(compact);
}

/**
 * Looks up a solvent in the curated database, throwing an Error if unknown.
 */
export function requireHansenSolvent(query: string): HansenSolvent {
  const found = getHansenSolvent(query);
  if (found === undefined) {
    throw new Error(`Unknown Hansen solvent "${query}".`);
  }
  return found;
}

/**
 * Filters the 40-solvent database by safety tier, proticity, or chemical class.
 */
export function listHansenSolvents(filter?: {
  readonly safetyTier?: SolventSafetyTier | readonly SolventSafetyTier[];
  readonly protic?: boolean;
  readonly chemicalClass?: SolventChemicalClass;
}): readonly HansenSolvent[] {
  if (filter === undefined) {
    return HANSEN_SOLVENT_DATABASE;
  }
  const allowedTiers =
    filter.safetyTier === undefined
      ? undefined
      : typeof filter.safetyTier === "string"
        ? new Set<SolventSafetyTier>([filter.safetyTier])
        : new Set<SolventSafetyTier>(filter.safetyTier);

  return HANSEN_SOLVENT_DATABASE.filter((solvent) => {
    if (allowedTiers !== undefined && !allowedTiers.has(solvent.safetyTier)) {
      return false;
    }
    if (filter.protic !== undefined && solvent.protic !== filter.protic) {
      return false;
    }
    if (filter.chemicalClass !== undefined && solvent.chemicalClass !== filter.chemicalClass) {
      return false;
    }
    return true;
  });
}

function validateCoordinates(coords: HansenCoordinates, label = "HSP"): HansenCoordinates {
  if (
    !Number.isFinite(coords.deltaD) ||
    !Number.isFinite(coords.deltaP) ||
    !Number.isFinite(coords.deltaH)
  ) {
    throw new RangeError(`${label} coordinates must be finite numbers.`);
  }
  if (coords.deltaD < 0 || coords.deltaP < 0 || coords.deltaH < 0) {
    throw new RangeError(`${label} coordinates (deltaD, deltaP, deltaH) must be non-negative.`);
  }
  return {
    deltaD: coords.deltaD,
    deltaP: coords.deltaP,
    deltaH: coords.deltaH,
  };
}

function resolveCoordinates(
  input: string | HansenCoordinates,
  label = "Solvent",
): { readonly coords: HansenCoordinates; readonly molarVolumeMlPerMol?: number } {
  if (typeof input === "string") {
    const solvent = requireHansenSolvent(input);
    return {
      coords: {
        deltaD: solvent.deltaD,
        deltaP: solvent.deltaP,
        deltaH: solvent.deltaH,
      },
      molarVolumeMlPerMol: solvent.molarVolumeMlPerMol,
    };
  }
  const coords = validateCoordinates(input, label);
  const maybeVolume = (input as Partial<HansenSolvent>).molarVolumeMlPerMol;
  if (typeof maybeVolume === "number" && Number.isFinite(maybeVolume) && maybeVolume > 0) {
    return { coords, molarVolumeMlPerMol: maybeVolume };
  }
  return { coords };
}

/**
 * Total Hildebrand solubility parameter:
 *   delta_t = sqrt(deltaD^2 + deltaP^2 + deltaH^2)
 */
export function computeTotalHildebrandDelta(input: string | HansenCoordinates): number {
  const { coords } = resolveCoordinates(input);
  return Math.hypot(coords.deltaD, coords.deltaP, coords.deltaH);
}

/**
 * Hansen weighted inner product: <u, v>_H = 4 * u_D * v_D + u_P * v_P + u_H * v_H.
 */
function hansenInnerProduct(u: HansenCoordinates, v: HansenCoordinates): number {
  return 4 * u.deltaD * v.deltaD + u.deltaP * v.deltaP + u.deltaH * v.deltaH;
}

/**
 * Computes the Hansen solubility parameter distance R_a (MPa^0.5):
 *   R_a = sqrt(4 * (dD_1 - dD_2)^2 + (dP_1 - dP_2)^2 + (dH_1 - dH_2)^2)
 */
export function computeHansenDistance(
  first: string | HansenCoordinates,
  second: string | HansenCoordinates,
): number {
  const a = resolveCoordinates(first, "First HSP").coords;
  const b = resolveCoordinates(second, "Second HSP").coords;
  const dD = a.deltaD - b.deltaD;
  const dP = a.deltaP - b.deltaP;
  const dH = a.deltaH - b.deltaH;
  return Math.sqrt(4 * dD * dD + dP * dP + dH * dH);
}

/**
 * Computes the Relative Energy Difference RED = R_a / R_0 against a solute solubility sphere.
 * - RED < 1: good solvent / blend (inside Hansen solubility sphere)
 * - RED = 1: boundary condition
 * - RED > 1: poor solvent / non-solvent (outside Hansen sphere)
 */
export function computeRelativeEnergyDifference(
  solventOrBlend: string | HansenCoordinates,
  target: HansenSphereTarget,
): RelativeEnergyDifferenceResult {
  if (!Number.isFinite(target.r0) || target.r0 <= 0) {
    throw new RangeError(`Solute interaction radius r0 must be > 0 (received ${target.r0}).`);
  }
  const ra = computeHansenDistance(solventOrBlend, target);
  const red = ra / target.r0;
  return {
    ra,
    r0: target.r0,
    red,
    isInsideSphere: red <= 1,
  };
}

/**
 * Computes the volume-fraction linear HSP blend delta_mix = sum_i (phi_i * delta_i)
 * for an arbitrary N-component mixture (binary, ternary, or higher).
 */
export function computeVolumeFractionBlend(
  components: readonly BlendComponentInput[],
  options?: VolumeFractionBlendOptions,
): HansenBlendResult {
  if (components.length === 0) {
    throw new RangeError("At least one blend component is required.");
  }

  let fractionSum = 0;
  for (let i = 0; i < components.length; i++) {
    const phi = components[i].volumeFraction;
    if (!Number.isFinite(phi) || phi < 0) {
      throw new RangeError(
        `Component ${i} volumeFraction must be a finite non-negative number (received ${phi}).`,
      );
    }
    fractionSum += phi;
  }

  if (fractionSum <= 0) {
    throw new RangeError("Sum of volume fractions must be strictly positive.");
  }

  const shouldNormalize = options?.normalize ?? true;
  const sumTolerance = options?.sumTolerance ?? 1e-6;
  if (!shouldNormalize && Math.abs(fractionSum - 1) > sumTolerance) {
    throw new RangeError(
      `Volume fractions sum to ${fractionSum}, outside 1 +/- ${sumTolerance}.`,
    );
  }

  const normalizedFractions: number[] = [];
  let deltaD = 0;
  let deltaP = 0;
  let deltaH = 0;
  let inverseMolarVolumeSum = 0;
  let allHaveMolarVolume = true;

  for (const component of components) {
    const phi = shouldNormalize ? component.volumeFraction / fractionSum : component.volumeFraction;
    normalizedFractions.push(phi);
    const resolved = resolveCoordinates(component.solvent);
    deltaD += phi * resolved.coords.deltaD;
    deltaP += phi * resolved.coords.deltaP;
    deltaH += phi * resolved.coords.deltaH;

    if (resolved.molarVolumeMlPerMol !== undefined && resolved.molarVolumeMlPerMol > 0) {
      inverseMolarVolumeSum += phi / resolved.molarVolumeMlPerMol;
    } else {
      allHaveMolarVolume = false;
    }
  }

  const deltaMix: HansenCoordinates = { deltaD, deltaP, deltaH };
  const deltaTotal = Math.hypot(deltaD, deltaP, deltaH);

  if (allHaveMolarVolume && inverseMolarVolumeSum > 0) {
    return {
      deltaMix,
      deltaTotal,
      normalizedFractions,
      effectiveMolarVolumeMlPerMol: 1 / inverseMolarVolumeSum,
    };
  }

  return {
    deltaMix,
    deltaTotal,
    normalizedFractions,
  };
}

/**
 * Convenience helper for binary volume-fraction blends:
 *   delta_mix = phi1 * delta_1 + phi2 * delta_2
 * When `phi2` is omitted, `phi2 = 1 - phi1` is used (requiring `0 <= phi1 <= 1`).
 */
export function computeBinaryBlend(
  solvent1: string | HansenCoordinates,
  phi1: number,
  solvent2: string | HansenCoordinates,
  phi2?: number,
): HansenBlendResult {
  if (!Number.isFinite(phi1) || phi1 < 0) {
    throw new RangeError(`phi1 must be a finite non-negative number (received ${phi1}).`);
  }
  if (phi2 === undefined) {
    if (phi1 > 1) {
      throw new RangeError(`When phi2 is omitted, phi1 must be <= 1 (received ${phi1}).`);
    }
    return computeVolumeFractionBlend(
      [
        { solvent: solvent1, volumeFraction: phi1 },
        { solvent: solvent2, volumeFraction: 1 - phi1 },
      ],
      { normalize: false },
    );
  }
  return computeVolumeFractionBlend([
    { solvent: solvent1, volumeFraction: phi1 },
    { solvent: solvent2, volumeFraction: phi2 },
  ]);
}

/**
 * Convenience helper for ternary volume-fraction blends:
 *   delta_mix = phi1 * delta_1 + phi2 * delta_2 + phi3 * delta_3
 * When `phi3` is omitted, `phi3 = 1 - phi1 - phi2` is used (requiring `phi1 + phi2 <= 1`).
 */
export function computeTernaryBlend(
  solvent1: string | HansenCoordinates,
  phi1: number,
  solvent2: string | HansenCoordinates,
  phi2: number,
  solvent3: string | HansenCoordinates,
  phi3?: number,
): HansenBlendResult {
  if (!Number.isFinite(phi1) || phi1 < 0 || !Number.isFinite(phi2) || phi2 < 0) {
    throw new RangeError("Ternary volume fractions phi1 and phi2 must be finite and non-negative.");
  }
  if (phi3 === undefined) {
    const remaining = 1 - phi1 - phi2;
    if (remaining < -1e-12) {
      throw new RangeError(
        `When phi3 is omitted, phi1 + phi2 must be <= 1 (received ${phi1 + phi2}).`,
      );
    }
    return computeVolumeFractionBlend(
      [
        { solvent: solvent1, volumeFraction: phi1 },
        { solvent: solvent2, volumeFraction: phi2 },
        { solvent: solvent3, volumeFraction: Math.max(0, remaining) },
      ],
      { normalize: true },
    );
  }
  return computeVolumeFractionBlend([
    { solvent: solvent1, volumeFraction: phi1 },
    { solvent: solvent2, volumeFraction: phi2 },
    { solvent: solvent3, volumeFraction: phi3 },
  ]);
}

/**
 * Closed-form optimal volume fraction phi1 in [minPhi1, maxPhi1] minimizing R_a(phi1 * A + (1 - phi1) * B, target).
 */
export function optimizeBinaryVolumeFraction(
  solvent1: string | HansenCoordinates,
  solvent2: string | HansenCoordinates,
  target: string | HansenCoordinates,
  bounds?: {
    readonly minPhi1?: number;
    readonly maxPhi1?: number;
    readonly step?: number;
  },
): {
  readonly phi1: number;
  readonly phi2: number;
  readonly deltaMix: HansenCoordinates;
  readonly deltaTotal: number;
  readonly ra: number;
} {
  const a = resolveCoordinates(solvent1, "Solvent 1").coords;
  const b = resolveCoordinates(solvent2, "Solvent 2").coords;
  const t = resolveCoordinates(target, "Target").coords;

  const minPhi1 = bounds?.minPhi1 ?? 0;
  const maxPhi1 = bounds?.maxPhi1 ?? 1;
  if (
    !Number.isFinite(minPhi1) ||
    !Number.isFinite(maxPhi1) ||
    minPhi1 < 0 ||
    maxPhi1 > 1 ||
    minPhi1 > maxPhi1
  ) {
    throw new RangeError(`Invalid phi1 bounds [${minPhi1}, ${maxPhi1}].`);
  }

  const diffAB: HansenCoordinates = {
    deltaD: a.deltaD - b.deltaD,
    deltaP: a.deltaP - b.deltaP,
    deltaH: a.deltaH - b.deltaH,
  };
  const diffTB: HansenCoordinates = {
    deltaD: t.deltaD - b.deltaD,
    deltaP: t.deltaP - b.deltaP,
    deltaH: t.deltaH - b.deltaH,
  };

  const denom = hansenInnerProduct(diffAB, diffAB);
  const unconstrained = denom > 1e-15 ? hansenInnerProduct(diffTB, diffAB) / denom : 0.5;
  let phi1 = Math.min(maxPhi1, Math.max(minPhi1, unconstrained));

  const step = bounds?.step;
  if (step !== undefined) {
    if (!Number.isFinite(step) || step <= 0 || step > 0.5) {
      throw new RangeError(`Quantization step must lie in (0, 0.5] (received ${step}).`);
    }
    const lowerGrid = Math.ceil((minPhi1 - 1e-12) / step) * step;
    const upperGrid = Math.floor((maxPhi1 + 1e-12) / step) * step;
    if (lowerGrid <= upperGrid + 1e-12) {
      const candLow = Math.min(maxPhi1, Math.max(minPhi1, Math.floor(phi1 / step) * step));
      const candHigh = Math.min(maxPhi1, Math.max(minPhi1, Math.ceil(phi1 / step) * step));
      const candidates = [candLow, candHigh].filter(
        (c) => c >= minPhi1 - 1e-12 && c <= maxPhi1 + 1e-12,
      );
      let bestPhi = candidates[0] ?? phi1;
      let bestRa = Number.POSITIVE_INFINITY;
      for (const c of candidates) {
        const clamped = Number(Math.min(maxPhi1, Math.max(minPhi1, c)).toFixed(10));
        const mix: HansenCoordinates = {
          deltaD: clamped * a.deltaD + (1 - clamped) * b.deltaD,
          deltaP: clamped * a.deltaP + (1 - clamped) * b.deltaP,
          deltaH: clamped * a.deltaH + (1 - clamped) * b.deltaH,
        };
        const ra = computeHansenDistance(mix, t);
        if (ra < bestRa) {
          bestRa = ra;
          bestPhi = clamped;
        }
      }
      phi1 = bestPhi;
    }
  }

  const phi2 = Math.max(0, 1 - phi1);
  const deltaMix: HansenCoordinates = {
    deltaD: phi1 * a.deltaD + phi2 * b.deltaD,
    deltaP: phi1 * a.deltaP + phi2 * b.deltaP,
    deltaH: phi1 * a.deltaH + phi2 * b.deltaH,
  };
  const deltaTotal = Math.hypot(deltaMix.deltaD, deltaMix.deltaP, deltaMix.deltaH);
  const ra = computeHansenDistance(deltaMix, t);

  return { phi1, phi2, deltaMix, deltaTotal, ra };
}

/**
 * Exact closed-form 2-simplex optimizer finding non-negative volume fractions
 * (phi1 + phi2 + phi3 = 1) minimizing R_a against a target HSP coordinate.
 */
export function optimizeTernaryVolumeFractions(
  solvent1: string | HansenCoordinates,
  solvent2: string | HansenCoordinates,
  solvent3: string | HansenCoordinates,
  target: string | HansenCoordinates,
): TernaryOptimizationResult {
  const s1 = resolveCoordinates(solvent1, "Solvent 1").coords;
  const s2 = resolveCoordinates(solvent2, "Solvent 2").coords;
  const s3 = resolveCoordinates(solvent3, "Solvent 3").coords;
  const t = resolveCoordinates(target, "Target").coords;

  const u: HansenCoordinates = {
    deltaD: s1.deltaD - s3.deltaD,
    deltaP: s1.deltaP - s3.deltaP,
    deltaH: s1.deltaH - s3.deltaH,
  };
  const v: HansenCoordinates = {
    deltaD: s2.deltaD - s3.deltaD,
    deltaP: s2.deltaP - s3.deltaP,
    deltaH: s2.deltaH - s3.deltaH,
  };
  const w: HansenCoordinates = {
    deltaD: t.deltaD - s3.deltaD,
    deltaP: t.deltaP - s3.deltaP,
    deltaH: t.deltaH - s3.deltaH,
  };

  const uu = hansenInnerProduct(u, u);
  const uv = hansenInnerProduct(u, v);
  const vv = hansenInnerProduct(v, v);
  const uw = hansenInnerProduct(u, w);
  const vw = hansenInnerProduct(v, w);

  const det = uu * vv - uv * uv;
  if (det > 1e-12) {
    const phi1 = (uw * vv - vw * uv) / det;
    const phi2 = (uu * vw - uv * uw) / det;
    const phi3 = 1 - phi1 - phi2;
    if (phi1 >= 0 && phi2 >= 0 && phi3 >= 0) {
      const deltaMix: HansenCoordinates = {
        deltaD: phi1 * s1.deltaD + phi2 * s2.deltaD + phi3 * s3.deltaD,
        deltaP: phi1 * s1.deltaP + phi2 * s2.deltaP + phi3 * s3.deltaP,
        deltaH: phi1 * s1.deltaH + phi2 * s2.deltaH + phi3 * s3.deltaH,
      };
      return {
        phi1,
        phi2,
        phi3,
        deltaMix,
        deltaTotal: Math.hypot(deltaMix.deltaD, deltaMix.deltaP, deltaMix.deltaH),
        ra: computeHansenDistance(deltaMix, t),
      };
    }
  }

  // Global minimum lies on one of the three simplex boundary edges.
  const edge12 = optimizeBinaryVolumeFraction(s1, s2, t);
  const edge13 = optimizeBinaryVolumeFraction(s1, s3, t);
  const edge23 = optimizeBinaryVolumeFraction(s2, s3, t);

  const edgeCandidates: TernaryOptimizationResult[] = [
    {
      phi1: edge12.phi1,
      phi2: edge12.phi2,
      phi3: 0,
      deltaMix: edge12.deltaMix,
      deltaTotal: edge12.deltaTotal,
      ra: edge12.ra,
    },
    {
      phi1: edge13.phi1,
      phi2: 0,
      phi3: edge13.phi2,
      deltaMix: edge13.deltaMix,
      deltaTotal: edge13.deltaTotal,
      ra: edge13.ra,
    },
    {
      phi1: 0,
      phi2: edge23.phi1,
      phi3: edge23.phi2,
      deltaMix: edge23.deltaMix,
      deltaTotal: edge23.deltaTotal,
      ra: edge23.ra,
    },
  ];

  edgeCandidates.sort((lhs, rhs) => lhs.ra - rhs.ra);
  return edgeCandidates[0];
}

const WATER_MISCIBLE_SOLVENT_IDS: ReadonlySet<string> = new Set([
  "water",
  "methanol",
  "ethanol",
  "isopropanol",
  "ethylene_glycol",
  "propylene_glycol",
  "acetone",
  "diacetone_alcohol",
  "ethyl_lactate",
  "acetonitrile",
  "thf",
  "1_4_dioxane",
  "dmf",
  "dmac",
  "nmp",
  "dmso",
  "cyrene",
  "gamma_valerolactone",
  "acetic_acid",
  "pyridine",
]);

const ALIPHATIC_ALKANE_IDS: ReadonlySet<string> = new Set([
  "hexane",
  "heptane",
  "cyclohexane",
]);

const ALKANE_IMMISCIBLE_POLAR_IDS: ReadonlySet<string> = new Set([
  "water",
  "methanol",
  "ethylene_glycol",
  "propylene_glycol",
  "acetonitrile",
  "dmf",
  "dmac",
  "nmp",
  "dmso",
  "cyrene",
  "propylene_carbonate",
  "gamma_valerolactone",
]);

const ETHYLENE_GLYCOL_IMMISCIBLE_IDS: ReadonlySet<string> = new Set([
  "hexane",
  "heptane",
  "cyclohexane",
  "toluene",
  "chlorobenzene",
  "dcm",
  "chloroform",
  "diethyl_ether",
  "mtbe",
  "cpme",
  "2_methf",
  "anisole",
  "butyl_acetate",
  "isopropyl_acetate",
]);

/**
 * Evaluates room-temperature (25 C) mutual liquid-liquid miscibility for two solvents
 * in the curated 40-solvent catalog, preventing phase-separated biphasic co-solvent blends.
 */
export function areSolventsMiscible(
  first: string | HansenSolvent,
  second: string | HansenSolvent,
): boolean {
  const a = typeof first === "string" ? requireHansenSolvent(first) : first;
  const b = typeof second === "string" ? requireHansenSolvent(second) : second;
  if (a.id === b.id) {
    return true;
  }
  if (a.id === "water") {
    return WATER_MISCIBLE_SOLVENT_IDS.has(b.id);
  }
  if (b.id === "water") {
    return WATER_MISCIBLE_SOLVENT_IDS.has(a.id);
  }
  if (
    (ALIPHATIC_ALKANE_IDS.has(a.id) && ALKANE_IMMISCIBLE_POLAR_IDS.has(b.id)) ||
    (ALIPHATIC_ALKANE_IDS.has(b.id) && ALKANE_IMMISCIBLE_POLAR_IDS.has(a.id))
  ) {
    return false;
  }
  if (
    (a.id === "ethylene_glycol" && ETHYLENE_GLYCOL_IMMISCIBLE_IDS.has(b.id)) ||
    (b.id === "ethylene_glycol" && ETHYLENE_GLYCOL_IMMISCIBLE_IDS.has(a.id))
  ) {
    return false;
  }
  return true;
}

/**
 * Automated green binary co-solvent blend search.
 *
 * Scans safe solvent pairs in the curated 40-solvent catalog and solves the exact optimal
 * binary volume ratio matching a hazardous solvent (`"DCM"`, `"DMF"`, `"NMP"`, etc.) or
 * arbitrary target HSP coordinates `(deltaD, deltaP, deltaH)`.
 */
export function findGreenBinaryBlends(
  target: HazardousTargetPreset | string | HansenCoordinates,
  options?: GreenBlendSearchOptions,
): readonly GreenBinaryBlendCandidate[] {
  const targetCoords = resolveCoordinates(target, "Target").coords;
  const targetSolventId = typeof target === "string" ? getHansenSolvent(target)?.id : undefined;

  const r0 = options?.r0 ?? 4.0;
  if (!Number.isFinite(r0) || r0 <= 0) {
    throw new RangeError(`Solute interaction radius r0 must be > 0 (received ${r0}).`);
  }

  const allowedTiers = options?.allowedSafetyTiers ?? ["recommended"];
  if (allowedTiers.length === 0) {
    throw new RangeError("allowedSafetyTiers must include at least one non-hazardous tier.");
  }
  for (const tier of allowedTiers) {
    if (tier === "hazardous") {
      throw new RangeError(
        'findGreenBinaryBlends cannot include "hazardous" solvents in green replacement candidates.',
      );
    }
  }
  const allowedTierSet = new Set<SolventSafetyTier>(allowedTiers);

  const minMinor = options?.minMinorVolumeFraction ?? 0.05;
  if (!Number.isFinite(minMinor) || minMinor < 0 || minMinor > 0.5) {
    throw new RangeError(
      `minMinorVolumeFraction must lie in [0, 0.5] (received ${minMinor}).`,
    );
  }

  const topK = options?.topK ?? 5;
  if (!Number.isInteger(topK) || topK < 1) {
    throw new RangeError(`topK must be a positive integer (received ${topK}).`);
  }

  const requireMiscible = options?.requireMiscible ?? true;
  const aproticOnly = options?.aproticOnly ?? false;
  const maxBp = options?.maxBoilingPointC;
  if (maxBp !== undefined && !Number.isFinite(maxBp)) {
    throw new RangeError(`maxBoilingPointC must be a finite number (received ${maxBp}).`);
  }

  const excludedIds = new Set<string>();
  if (targetSolventId !== undefined) {
    excludedIds.add(targetSolventId);
  }
  if (options?.excludeSolvents !== undefined) {
    for (const raw of options.excludeSolvents) {
      const resolved = getHansenSolvent(raw);
      if (resolved !== undefined) {
        excludedIds.add(resolved.id);
      } else {
        excludedIds.add(normalizeLookupKey(raw));
      }
    }
  }

  const pool = HANSEN_SOLVENT_DATABASE.filter((solvent) => {
    if (!allowedTierSet.has(solvent.safetyTier)) {
      return false;
    }
    if (excludedIds.has(solvent.id)) {
      return false;
    }
    if (aproticOnly && solvent.protic) {
      return false;
    }
    if (maxBp !== undefined && solvent.boilingPointC > maxBp) {
      return false;
    }
    return true;
  });

  const results: GreenBinaryBlendCandidate[] = [];

  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const first = pool[i];
      const second = pool[j];
      const miscible = areSolventsMiscible(first, second);
      if (requireMiscible && !miscible) {
        continue;
      }

      const opt = optimizeBinaryVolumeFraction(first, second, targetCoords, {
        minPhi1: minMinor,
        maxPhi1: 1 - minMinor,
        step: options?.volumeFractionStep,
      });

      // Canonicalize order so solvent1 is always the major component (phi1 >= phi2).
      const swapOrder =
        opt.phi2 > opt.phi1 + 1e-12 ||
        (Math.abs(opt.phi1 - opt.phi2) <= 1e-12 && second.id < first.id);

      const solvent1 = swapOrder ? second : first;
      const solvent2 = swapOrder ? first : second;
      const phi1 = swapOrder ? opt.phi2 : opt.phi1;
      const phi2 = swapOrder ? opt.phi1 : opt.phi2;
      const red = opt.ra / r0;

      results.push({
        solvent1,
        solvent2,
        phi1,
        phi2,
        volumePercent1: phi1 * 100,
        volumePercent2: phi2 * 100,
        deltaMix: opt.deltaMix,
        deltaTotal: opt.deltaTotal,
        ra: opt.ra,
        r0,
        red,
        isInsideSphere: red <= 1,
        miscible,
        maxBoilingPointC: Math.max(solvent1.boilingPointC, solvent2.boilingPointC),
      });
    }
  }

  results.sort((a, b) => {
    if (Math.abs(a.ra - b.ra) > 1e-12) {
      return a.ra - b.ra;
    }
    if (Math.abs(a.maxBoilingPointC - b.maxBoilingPointC) > 1e-9) {
      return a.maxBoilingPointC - b.maxBoilingPointC;
    }
    const idCmp = a.solvent1.id.localeCompare(b.solvent1.id);
    return idCmp !== 0 ? idCmp : a.solvent2.id.localeCompare(b.solvent2.id);
  });

  return results.slice(0, topK);
}
