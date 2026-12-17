/**
 * HRMS Isotope Envelope Simulator & Exact Mass Verification Engine
 *
 * Implements deterministic IUPAC / NIST exact isotopic physics, nested molecular
 * formula parsing, binary-exponentiated discrete polynomial convolution with
 * abundance-weighted centroid merging, and journal-grade (5.0 ppm + cosine
 * similarity) HRMS verification.
 */

export const ELECTRON_MASS_DA = 0.000548579909;
export const DEFAULT_RESOLUTION_MERGE_DA = 0.002;
export const RELATIVE_ABUNDANCE_PRUNE_THRESHOLD = 1e-6;
export const INTERMEDIATE_PRUNE_RELATIVE_THRESHOLD = 1e-10;
export const INTERMEDIATE_EXACT_MERGE_DA = 1e-7;
export const HRMS_JOURNAL_5PPM_LIMIT = 5.0;
export const DEFAULT_HRMS_MATCH_TOLERANCE_PPM = 10.0;

export type HrmsAdduct =
  | "[M+H]+"
  | "[M+Na]+"
  | "[M+K]+"
  | "[M+NH4]+"
  | "[M-H]-"
  | "[M+Cl]-"
  | "[M]+."
  | "[M]-.";

export const SUPPORTED_HRMS_ADDUCTS: readonly HrmsAdduct[] = [
  "[M+H]+",
  "[M+Na]+",
  "[M+K]+",
  "[M+NH4]+",
  "[M-H]-",
  "[M+Cl]-",
  "[M]+.",
  "[M]-.",
] as const;

export interface IsotopeEntry {
  readonly massNumber: number;
  readonly mass: number;
  readonly abundance: number;
}

export interface ElementIsotopeDefinition {
  readonly symbol: string;
  readonly atomicNumber: number;
  readonly name: string;
  readonly isotopes: readonly IsotopeEntry[];
}

export interface IsotopeEnvelopePeak {
  readonly mz: number;
  readonly relativeIntensity: number;
  readonly probability: number;
}

export interface SimulateIsotopeEnvelopeOptions {
  readonly formula: string;
  readonly adduct?: HrmsAdduct;
  readonly charge?: number;
  readonly resolutionMergeDa?: number;
}

export interface SimulatedIsotopeEnvelope {
  readonly formula: string;
  readonly ionFormula: string;
  readonly elementCounts: Readonly<Record<string, number>>;
  readonly ionElementCounts: Readonly<Record<string, number>>;
  readonly adduct?: HrmsAdduct;
  readonly charge: number;
  readonly monoisotopicMz: number;
  readonly mostAbundantMz: number;
  readonly molecularWeightAverage: number;
  readonly ionAverageMz: number;
  readonly lightestIsotopologueMz: number;
  readonly peaks: ReadonlyArray<IsotopeEnvelopePeak>;
}

export interface MeasuredHrmsPeak {
  readonly mz: number;
  readonly intensity: number;
}

export interface VerifyMeasuredHrmsOptions {
  readonly formula: string;
  readonly adduct?: HrmsAdduct;
  readonly charge?: number;
  readonly resolutionMergeDa?: number;
  readonly measuredPeaks: ReadonlyArray<MeasuredHrmsPeak>;
  readonly tolerancePpm?: number;
}

export interface HrmsIsotopologueMatch {
  readonly calcMz: number;
  readonly calcRelativeIntensity: number;
  readonly probability: number;
  readonly foundMz: number | null;
  readonly foundRawIntensity: number;
  readonly foundNormalizedIntensity: number;
  readonly ppmError: number | null;
  readonly matched: boolean;
}

export type HrmsVerificationVerdict =
  | "verified"
  | "mass_drift_warning"
  | "isotope_pattern_mismatch"
  | "rejected";

export interface HrmsFormulaVerificationResult {
  readonly formula: string;
  readonly ionFormula: string;
  readonly adduct?: HrmsAdduct;
  readonly charge: number;
  readonly calcMz: number;
  readonly monoisotopicMz: number;
  readonly foundMz: number | null;
  readonly monoisotopicMatched: boolean;
  readonly monoisotopicPpmError: number;
  readonly cosineSimilarity: number;
  readonly passesJournal5PpmRule: boolean;
  readonly withinTolerance: boolean;
  readonly tolerancePpm: number;
  readonly matchedPeakCount: number;
  readonly theoreticalPeakCount: number;
  readonly matchedClusterPeaks: ReadonlyArray<HrmsIsotopologueMatch>;
  readonly simulatedEnvelope: SimulatedIsotopeEnvelope;
  readonly verdict: HrmsVerificationVerdict;
  readonly diagnosticSummary: string;
  readonly summary: string;
}

/**
 * Authoritative IUPAC CIAAW / NIST Physical Measurement Laboratory (AME2020)
 * exact isotopic masses (in Da, unified atomic mass units where 12C = 12) and
 * representative natural isotopic abundances (summing to 1.000000).
 */
export const IUPAC_ISOTOPE_TABLE: Readonly<
  Record<string, ElementIsotopeDefinition>
> = {
  H: {
    symbol: "H",
    atomicNumber: 1,
    name: "Hydrogen",
    isotopes: [
      { massNumber: 1, mass: 1.00782503223, abundance: 0.999885 },
      { massNumber: 2, mass: 2.01410177812, abundance: 0.000115 },
    ],
  },
  D: {
    symbol: "D",
    atomicNumber: 1,
    name: "Deuterium",
    isotopes: [{ massNumber: 2, mass: 2.01410177812, abundance: 1.0 }],
  },
  Li: {
    symbol: "Li",
    atomicNumber: 3,
    name: "Lithium",
    isotopes: [
      { massNumber: 6, mass: 6.0151228874, abundance: 0.0759 },
      { massNumber: 7, mass: 7.0160034366, abundance: 0.9241 },
    ],
  },
  B: {
    symbol: "B",
    atomicNumber: 5,
    name: "Boron",
    isotopes: [
      { massNumber: 10, mass: 10.01293695, abundance: 0.199 },
      { massNumber: 11, mass: 11.00930536, abundance: 0.801 },
    ],
  },
  C: {
    symbol: "C",
    atomicNumber: 6,
    name: "Carbon",
    isotopes: [
      { massNumber: 12, mass: 12.0, abundance: 0.9893 },
      { massNumber: 13, mass: 13.00335483507, abundance: 0.0107 },
    ],
  },
  N: {
    symbol: "N",
    atomicNumber: 7,
    name: "Nitrogen",
    isotopes: [
      { massNumber: 14, mass: 14.00307400443, abundance: 0.99636 },
      { massNumber: 15, mass: 15.00010889888, abundance: 0.00364 },
    ],
  },
  O: {
    symbol: "O",
    atomicNumber: 8,
    name: "Oxygen",
    isotopes: [
      { massNumber: 16, mass: 15.99491461957, abundance: 0.99757 },
      { massNumber: 17, mass: 16.9991317565, abundance: 0.00038 },
      { massNumber: 18, mass: 17.99915961286, abundance: 0.00205 },
    ],
  },
  F: {
    symbol: "F",
    atomicNumber: 9,
    name: "Fluorine",
    isotopes: [{ massNumber: 19, mass: 18.99840316273, abundance: 1.0 }],
  },
  Na: {
    symbol: "Na",
    atomicNumber: 11,
    name: "Sodium",
    isotopes: [{ massNumber: 23, mass: 22.989769282, abundance: 1.0 }],
  },
  Mg: {
    symbol: "Mg",
    atomicNumber: 12,
    name: "Magnesium",
    isotopes: [
      { massNumber: 24, mass: 23.985041697, abundance: 0.7899 },
      { massNumber: 25, mass: 24.985836976, abundance: 0.1 },
      { massNumber: 26, mass: 25.982592968, abundance: 0.1101 },
    ],
  },
  Al: {
    symbol: "Al",
    atomicNumber: 13,
    name: "Aluminium",
    isotopes: [{ massNumber: 27, mass: 26.98153853, abundance: 1.0 }],
  },
  Si: {
    symbol: "Si",
    atomicNumber: 14,
    name: "Silicon",
    isotopes: [
      { massNumber: 28, mass: 27.97692653465, abundance: 0.92223 },
      { massNumber: 29, mass: 28.9764946649, abundance: 0.04685 },
      { massNumber: 30, mass: 29.973770136, abundance: 0.03092 },
    ],
  },
  P: {
    symbol: "P",
    atomicNumber: 15,
    name: "Phosphorus",
    isotopes: [{ massNumber: 31, mass: 30.97376199842, abundance: 1.0 }],
  },
  S: {
    symbol: "S",
    atomicNumber: 16,
    name: "Sulfur",
    isotopes: [
      { massNumber: 32, mass: 31.9720711744, abundance: 0.9499 },
      { massNumber: 33, mass: 32.9714589098, abundance: 0.0075 },
      { massNumber: 34, mass: 33.967867004, abundance: 0.0425 },
      { massNumber: 36, mass: 35.96708071, abundance: 0.0001 },
    ],
  },
  Cl: {
    symbol: "Cl",
    atomicNumber: 17,
    name: "Chlorine",
    isotopes: [
      { massNumber: 35, mass: 34.968852682, abundance: 0.7576 },
      { massNumber: 37, mass: 36.965902602, abundance: 0.2424 },
    ],
  },
  K: {
    symbol: "K",
    atomicNumber: 19,
    name: "Potassium",
    isotopes: [
      { massNumber: 39, mass: 38.9637064864, abundance: 0.932581 },
      { massNumber: 40, mass: 39.963998166, abundance: 0.000117 },
      { massNumber: 41, mass: 40.9618252579, abundance: 0.067302 },
    ],
  },
  Ca: {
    symbol: "Ca",
    atomicNumber: 20,
    name: "Calcium",
    isotopes: [
      { massNumber: 40, mass: 39.962590863, abundance: 0.96941 },
      { massNumber: 42, mass: 41.95861783, abundance: 0.00647 },
      { massNumber: 43, mass: 42.95876644, abundance: 0.00135 },
      { massNumber: 44, mass: 43.95548156, abundance: 0.02086 },
      { massNumber: 46, mass: 45.953689, abundance: 0.00004 },
      { massNumber: 48, mass: 47.95252276, abundance: 0.00187 },
    ],
  },
  Ti: {
    symbol: "Ti",
    atomicNumber: 22,
    name: "Titanium",
    isotopes: [
      { massNumber: 46, mass: 45.95262772, abundance: 0.0825 },
      { massNumber: 47, mass: 46.95175879, abundance: 0.0744 },
      { massNumber: 48, mass: 47.94794198, abundance: 0.7372 },
      { massNumber: 49, mass: 48.94786568, abundance: 0.0541 },
      { massNumber: 50, mass: 49.94478689, abundance: 0.0518 },
    ],
  },
  V: {
    symbol: "V",
    atomicNumber: 23,
    name: "Vanadium",
    isotopes: [
      { massNumber: 50, mass: 49.94715601, abundance: 0.0025 },
      { massNumber: 51, mass: 50.94395704, abundance: 0.9975 },
    ],
  },
  Cr: {
    symbol: "Cr",
    atomicNumber: 24,
    name: "Chromium",
    isotopes: [
      { massNumber: 50, mass: 49.94604183, abundance: 0.04345 },
      { massNumber: 52, mass: 51.94050623, abundance: 0.83789 },
      { massNumber: 53, mass: 52.94064815, abundance: 0.09501 },
      { massNumber: 54, mass: 53.93887916, abundance: 0.02365 },
    ],
  },
  Mn: {
    symbol: "Mn",
    atomicNumber: 25,
    name: "Manganese",
    isotopes: [{ massNumber: 55, mass: 54.93804391, abundance: 1.0 }],
  },
  Fe: {
    symbol: "Fe",
    atomicNumber: 26,
    name: "Iron",
    isotopes: [
      { massNumber: 54, mass: 53.93960899, abundance: 0.05845 },
      { massNumber: 56, mass: 55.93493633, abundance: 0.91754 },
      { massNumber: 57, mass: 56.93539284, abundance: 0.02119 },
      { massNumber: 58, mass: 57.93327443, abundance: 0.00282 },
    ],
  },
  Co: {
    symbol: "Co",
    atomicNumber: 27,
    name: "Cobalt",
    isotopes: [{ massNumber: 59, mass: 58.93319429, abundance: 1.0 }],
  },
  Ni: {
    symbol: "Ni",
    atomicNumber: 28,
    name: "Nickel",
    isotopes: [
      { massNumber: 58, mass: 57.93534241, abundance: 0.680769 },
      { massNumber: 60, mass: 59.93078588, abundance: 0.262231 },
      { massNumber: 61, mass: 60.93105557, abundance: 0.011399 },
      { massNumber: 62, mass: 61.92834537, abundance: 0.036345 },
      { massNumber: 64, mass: 63.92796682, abundance: 0.009256 },
    ],
  },
  Cu: {
    symbol: "Cu",
    atomicNumber: 29,
    name: "Copper",
    isotopes: [
      { massNumber: 63, mass: 62.92959772, abundance: 0.6915 },
      { massNumber: 65, mass: 64.9277897, abundance: 0.3085 },
    ],
  },
  Zn: {
    symbol: "Zn",
    atomicNumber: 30,
    name: "Zinc",
    isotopes: [
      { massNumber: 64, mass: 63.92914201, abundance: 0.4917 },
      { massNumber: 66, mass: 65.92603381, abundance: 0.2773 },
      { massNumber: 67, mass: 66.92712775, abundance: 0.0404 },
      { massNumber: 68, mass: 67.92484455, abundance: 0.1845 },
      { massNumber: 70, mass: 69.9253192, abundance: 0.0061 },
    ],
  },
  Ga: {
    symbol: "Ga",
    atomicNumber: 31,
    name: "Gallium",
    isotopes: [
      { massNumber: 69, mass: 68.9255735, abundance: 0.60108 },
      { massNumber: 71, mass: 70.92470258, abundance: 0.39892 },
    ],
  },
  Ge: {
    symbol: "Ge",
    atomicNumber: 32,
    name: "Germanium",
    isotopes: [
      { massNumber: 70, mass: 69.92424875, abundance: 0.2057 },
      { massNumber: 72, mass: 71.922075826, abundance: 0.2745 },
      { massNumber: 73, mass: 72.923458956, abundance: 0.0775 },
      { massNumber: 74, mass: 73.921177761, abundance: 0.365 },
      { massNumber: 76, mass: 75.921402726, abundance: 0.0773 },
    ],
  },
  As: {
    symbol: "As",
    atomicNumber: 33,
    name: "Arsenic",
    isotopes: [{ massNumber: 75, mass: 74.92159457, abundance: 1.0 }],
  },
  Se: {
    symbol: "Se",
    atomicNumber: 34,
    name: "Selenium",
    isotopes: [
      { massNumber: 74, mass: 73.922475934, abundance: 0.0089 },
      { massNumber: 76, mass: 75.919213704, abundance: 0.0937 },
      { massNumber: 77, mass: 76.919914154, abundance: 0.0763 },
      { massNumber: 78, mass: 77.91730928, abundance: 0.2377 },
      { massNumber: 80, mass: 79.9165218, abundance: 0.4961 },
      { massNumber: 82, mass: 81.9166995, abundance: 0.0873 },
    ],
  },
  Br: {
    symbol: "Br",
    atomicNumber: 35,
    name: "Bromine",
    isotopes: [
      { massNumber: 79, mass: 78.9183376, abundance: 0.5069 },
      { massNumber: 81, mass: 80.9162897, abundance: 0.4931 },
    ],
  },
  Zr: {
    symbol: "Zr",
    atomicNumber: 40,
    name: "Zirconium",
    isotopes: [
      { massNumber: 90, mass: 89.9046977, abundance: 0.5145 },
      { massNumber: 91, mass: 90.9056396, abundance: 0.1122 },
      { massNumber: 92, mass: 91.9050347, abundance: 0.1715 },
      { massNumber: 94, mass: 93.9063108, abundance: 0.1738 },
      { massNumber: 96, mass: 95.9082714, abundance: 0.028 },
    ],
  },
  Mo: {
    symbol: "Mo",
    atomicNumber: 42,
    name: "Molybdenum",
    isotopes: [
      { massNumber: 92, mass: 91.90680796, abundance: 0.1477 },
      { massNumber: 94, mass: 93.9050849, abundance: 0.0923 },
      { massNumber: 95, mass: 94.90583877, abundance: 0.159 },
      { massNumber: 96, mass: 95.90467612, abundance: 0.1668 },
      { massNumber: 97, mass: 96.90601812, abundance: 0.0956 },
      { massNumber: 98, mass: 97.90540482, abundance: 0.2419 },
      { massNumber: 100, mass: 99.9074718, abundance: 0.0967 },
    ],
  },
  Ru: {
    symbol: "Ru",
    atomicNumber: 44,
    name: "Ruthenium",
    isotopes: [
      { massNumber: 96, mass: 95.90759025, abundance: 0.0554 },
      { massNumber: 98, mass: 97.9052868, abundance: 0.0187 },
      { massNumber: 99, mass: 98.9059341, abundance: 0.1276 },
      { massNumber: 100, mass: 99.9042143, abundance: 0.126 },
      { massNumber: 101, mass: 100.9055769, abundance: 0.1706 },
      { massNumber: 102, mass: 101.9043441, abundance: 0.3155 },
      { massNumber: 104, mass: 103.9054275, abundance: 0.1862 },
    ],
  },
  Rh: {
    symbol: "Rh",
    atomicNumber: 45,
    name: "Rhodium",
    isotopes: [{ massNumber: 103, mass: 102.905498, abundance: 1.0 }],
  },
  Pd: {
    symbol: "Pd",
    atomicNumber: 46,
    name: "Palladium",
    isotopes: [
      { massNumber: 102, mass: 101.9056022, abundance: 0.0102 },
      { massNumber: 104, mass: 103.9040305, abundance: 0.1114 },
      { massNumber: 105, mass: 104.9050796, abundance: 0.2233 },
      { massNumber: 106, mass: 105.9034804, abundance: 0.2733 },
      { massNumber: 108, mass: 107.9038916, abundance: 0.2646 },
      { massNumber: 110, mass: 109.9051722, abundance: 0.1172 },
    ],
  },
  Ag: {
    symbol: "Ag",
    atomicNumber: 47,
    name: "Silver",
    isotopes: [
      { massNumber: 107, mass: 106.9050916, abundance: 0.51839 },
      { massNumber: 109, mass: 108.9047553, abundance: 0.48161 },
    ],
  },
  Cd: {
    symbol: "Cd",
    atomicNumber: 48,
    name: "Cadmium",
    isotopes: [
      { massNumber: 106, mass: 105.9064599, abundance: 0.0125 },
      { massNumber: 108, mass: 107.9041834, abundance: 0.0089 },
      { massNumber: 110, mass: 109.90300661, abundance: 0.1249 },
      { massNumber: 111, mass: 110.90418287, abundance: 0.128 },
      { massNumber: 112, mass: 111.90276287, abundance: 0.2413 },
      { massNumber: 113, mass: 112.90440813, abundance: 0.1222 },
      { massNumber: 114, mass: 113.90336509, abundance: 0.2873 },
      { massNumber: 116, mass: 115.90476315, abundance: 0.0749 },
    ],
  },
  In: {
    symbol: "In",
    atomicNumber: 49,
    name: "Indium",
    isotopes: [
      { massNumber: 113, mass: 112.90406184, abundance: 0.0429 },
      { massNumber: 115, mass: 114.903878776, abundance: 0.9571 },
    ],
  },
  Sn: {
    symbol: "Sn",
    atomicNumber: 50,
    name: "Tin",
    isotopes: [
      { massNumber: 112, mass: 111.90482387, abundance: 0.0097 },
      { massNumber: 114, mass: 113.9027827, abundance: 0.0066 },
      { massNumber: 115, mass: 114.903344699, abundance: 0.0034 },
      { massNumber: 116, mass: 115.9017428, abundance: 0.1454 },
      { massNumber: 117, mass: 116.90295398, abundance: 0.0768 },
      { massNumber: 118, mass: 117.90160657, abundance: 0.2422 },
      { massNumber: 119, mass: 118.90331117, abundance: 0.0859 },
      { massNumber: 120, mass: 119.90220163, abundance: 0.3258 },
      { massNumber: 122, mass: 121.9034438, abundance: 0.0463 },
      { massNumber: 124, mass: 123.9052766, abundance: 0.0579 },
    ],
  },
  Sb: {
    symbol: "Sb",
    atomicNumber: 51,
    name: "Antimony",
    isotopes: [
      { massNumber: 121, mass: 120.903812, abundance: 0.5721 },
      { massNumber: 123, mass: 122.9042132, abundance: 0.4279 },
    ],
  },
  Te: {
    symbol: "Te",
    atomicNumber: 52,
    name: "Tellurium",
    isotopes: [
      { massNumber: 120, mass: 119.9040593, abundance: 0.0009 },
      { massNumber: 122, mass: 121.9030435, abundance: 0.0255 },
      { massNumber: 123, mass: 122.9042698, abundance: 0.0089 },
      { massNumber: 124, mass: 123.9028171, abundance: 0.0474 },
      { massNumber: 125, mass: 124.9044299, abundance: 0.0707 },
      { massNumber: 126, mass: 125.9033109, abundance: 0.1884 },
      { massNumber: 128, mass: 127.90446128, abundance: 0.3174 },
      { massNumber: 130, mass: 129.906222748, abundance: 0.3408 },
    ],
  },
  I: {
    symbol: "I",
    atomicNumber: 53,
    name: "Iodine",
    isotopes: [{ massNumber: 127, mass: 126.9044719, abundance: 1.0 }],
  },
  Cs: {
    symbol: "Cs",
    atomicNumber: 55,
    name: "Cesium",
    isotopes: [{ massNumber: 133, mass: 132.905451961, abundance: 1.0 }],
  },
  Ba: {
    symbol: "Ba",
    atomicNumber: 56,
    name: "Barium",
    isotopes: [
      { massNumber: 130, mass: 129.9063208, abundance: 0.00106 },
      { massNumber: 132, mass: 131.9050613, abundance: 0.00101 },
      { massNumber: 134, mass: 133.90450838, abundance: 0.02417 },
      { massNumber: 135, mass: 134.90568859, abundance: 0.06592 },
      { massNumber: 136, mass: 135.90457594, abundance: 0.07854 },
      { massNumber: 137, mass: 136.90582738, abundance: 0.11232 },
      { massNumber: 138, mass: 137.9052472, abundance: 0.71698 },
    ],
  },
  La: {
    symbol: "La",
    atomicNumber: 57,
    name: "Lanthanum",
    isotopes: [
      { massNumber: 138, mass: 137.9071149, abundance: 0.0008881 },
      { massNumber: 139, mass: 138.9063563, abundance: 0.9991119 },
    ],
  },
  Ce: {
    symbol: "Ce",
    atomicNumber: 58,
    name: "Cerium",
    isotopes: [
      { massNumber: 136, mass: 135.90712921, abundance: 0.00185 },
      { massNumber: 138, mass: 137.905991, abundance: 0.00251 },
      { massNumber: 140, mass: 139.9054431, abundance: 0.8845 },
      { massNumber: 142, mass: 141.9092504, abundance: 0.11114 },
    ],
  },
  W: {
    symbol: "W",
    atomicNumber: 74,
    name: "Tungsten",
    isotopes: [
      { massNumber: 180, mass: 179.9467108, abundance: 0.0012 },
      { massNumber: 182, mass: 181.94820394, abundance: 0.265 },
      { massNumber: 183, mass: 182.95022275, abundance: 0.1431 },
      { massNumber: 184, mass: 183.95093092, abundance: 0.3064 },
      { massNumber: 186, mass: 185.9543628, abundance: 0.2843 },
    ],
  },
  Re: {
    symbol: "Re",
    atomicNumber: 75,
    name: "Rhenium",
    isotopes: [
      { massNumber: 185, mass: 184.9529545, abundance: 0.374 },
      { massNumber: 187, mass: 186.9557501, abundance: 0.626 },
    ],
  },
  Os: {
    symbol: "Os",
    atomicNumber: 76,
    name: "Osmium",
    isotopes: [
      { massNumber: 184, mass: 183.9524885, abundance: 0.0002 },
      { massNumber: 186, mass: 185.953835, abundance: 0.0159 },
      { massNumber: 187, mass: 186.9557474, abundance: 0.0196 },
      { massNumber: 188, mass: 187.9558352, abundance: 0.1324 },
      { massNumber: 189, mass: 188.9581442, abundance: 0.1615 },
      { massNumber: 190, mass: 189.9584437, abundance: 0.2626 },
      { massNumber: 192, mass: 191.961477, abundance: 0.4078 },
    ],
  },
  Ir: {
    symbol: "Ir",
    atomicNumber: 77,
    name: "Iridium",
    isotopes: [
      { massNumber: 191, mass: 190.960594, abundance: 0.373 },
      { massNumber: 193, mass: 192.9629264, abundance: 0.627 },
    ],
  },
  Pt: {
    symbol: "Pt",
    atomicNumber: 78,
    name: "Platinum",
    isotopes: [
      { massNumber: 190, mass: 189.9599498, abundance: 0.00014 },
      { massNumber: 192, mass: 191.961038, abundance: 0.00782 },
      { massNumber: 194, mass: 193.9626809, abundance: 0.32967 },
      { massNumber: 195, mass: 194.9647917, abundance: 0.33832 },
      { massNumber: 196, mass: 195.96495209, abundance: 0.25242 },
      { massNumber: 198, mass: 197.9678949, abundance: 0.07163 },
    ],
  },
  Au: {
    symbol: "Au",
    atomicNumber: 79,
    name: "Gold",
    isotopes: [{ massNumber: 197, mass: 196.96656879, abundance: 1.0 }],
  },
  Hg: {
    symbol: "Hg",
    atomicNumber: 80,
    name: "Mercury",
    isotopes: [
      { massNumber: 196, mass: 195.9658326, abundance: 0.0015 },
      { massNumber: 198, mass: 197.9667686, abundance: 0.0997 },
      { massNumber: 199, mass: 198.9682806, abundance: 0.1687 },
      { massNumber: 200, mass: 199.9683266, abundance: 0.231 },
      { massNumber: 201, mass: 200.9703028, abundance: 0.1318 },
      { massNumber: 202, mass: 201.9706434, abundance: 0.2986 },
      { massNumber: 204, mass: 203.973494, abundance: 0.0687 },
    ],
  },
  Pb: {
    symbol: "Pb",
    atomicNumber: 82,
    name: "Lead",
    isotopes: [
      { massNumber: 204, mass: 203.973044, abundance: 0.014 },
      { massNumber: 206, mass: 205.9744657, abundance: 0.241 },
      { massNumber: 207, mass: 206.9758973, abundance: 0.221 },
      { massNumber: 208, mass: 207.9766525, abundance: 0.524 },
    ],
  },
  Bi: {
    symbol: "Bi",
    atomicNumber: 83,
    name: "Bismuth",
    isotopes: [{ massNumber: 209, mass: 208.9803987, abundance: 1.0 }],
  },
};

interface AdductSpec {
  readonly atomDelta: Readonly<Record<string, number>>;
  readonly signedCharge: number;
}

const ADDUCT_SPECS: Readonly<Record<HrmsAdduct, AdductSpec>> = {
  "[M+H]+": { atomDelta: { H: 1 }, signedCharge: 1 },
  "[M+Na]+": { atomDelta: { Na: 1 }, signedCharge: 1 },
  "[M+K]+": { atomDelta: { K: 1 }, signedCharge: 1 },
  "[M+NH4]+": { atomDelta: { N: 1, H: 4 }, signedCharge: 1 },
  "[M-H]-": { atomDelta: { H: -1 }, signedCharge: -1 },
  "[M+Cl]-": { atomDelta: { Cl: 1 }, signedCharge: -1 },
  "[M]+.": { atomDelta: {}, signedCharge: 1 },
  "[M]-.": { atomDelta: {}, signedCharge: -1 },
};

const SUBSCRIPT_DIGIT_MAP: Readonly<Record<string, string>> = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
};

const SUPERSCRIPT_CHAR_MAP: Readonly<Record<string, string>> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
};

const MATCHING_CLOSER_FOR_OPENER: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

function normalizeFormulaCharacters(raw: string): string {
  return raw
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (ch) => SUBSCRIPT_DIGIT_MAP[ch] ?? ch)
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/g, (ch) => SUPERSCRIPT_CHAR_MAP[ch] ?? ch)
    .replace(/[−]/g, "-")
    .replace(/\s+/g, "");
}

function parseFormulaBodyAndOptionalTrailingCharge(rawFormula: string): {
  body: string;
  explicitCharge?: number;
} {
  if (typeof rawFormula !== "string") {
    throw new Error("Molecular formula must be a string.");
  }
  const normalized = normalizeFormulaCharacters(rawFormula);
  if (!normalized) {
    throw new Error("Molecular formula cannot be empty.");
  }

  // Strip optional trailing radical dot and ionic charge notation such as:
  // `[Ru(C10H8N2)3]2+`, `[Fe(CN)6]4-`, `C6H5O3+`, `C6H3O3-`, `SO4^2-`, `C14H10+.`
  // Note: multi-digit charge without `^` is only valid immediately after `]`, `)`, or `}`
  // so element stoichiometries like `C6H5O3+` keep `O3` intact (`charge = +1`).
  const caretChargeRe = /\^(?:(\d+)([+-])|([+-])(\d+)|([+-]))[•.]?$/;
  const caretMatch = caretChargeRe.exec(normalized);
  if (caretMatch && caretMatch.index > 0) {
    let explicitCharge: number;
    if (caretMatch[1] && caretMatch[2]) {
      const mag = Number(caretMatch[1]);
      explicitCharge = caretMatch[2] === "+" ? mag : -mag;
    } else if (caretMatch[3] && caretMatch[4]) {
      const mag = Number(caretMatch[4]);
      explicitCharge = caretMatch[3] === "+" ? mag : -mag;
    } else {
      explicitCharge = caretMatch[5] === "+" ? 1 : -1;
    }
    return {
      body: normalized.slice(0, caretMatch.index),
      ...(explicitCharge !== 0 ? { explicitCharge } : {}),
    };
  }

  const bracketMultiChargeRe = /(?<=[)\]}])(?:(\d+)([+-])|([+-])(\d+))[•.]?$/;
  const bracketMatch = bracketMultiChargeRe.exec(normalized);
  if (bracketMatch && bracketMatch.index > 0) {
    const mag = Number(bracketMatch[1] ?? bracketMatch[4]);
    const sign = (bracketMatch[2] ?? bracketMatch[3]) === "+" ? 1 : -1;
    const explicitCharge = sign * mag;
    return {
      body: normalized.slice(0, bracketMatch.index),
      ...(explicitCharge !== 0 ? { explicitCharge } : {}),
    };
  }

  const singleChargeRe = /([+-])[•.]?$/;
  const singleMatch = singleChargeRe.exec(normalized);
  if (singleMatch && singleMatch.index > 0) {
    const explicitCharge = singleMatch[1] === "+" ? 1 : -1;
    return {
      body: normalized.slice(0, singleMatch.index),
      explicitCharge,
    };
  }

  return { body: normalized };
}

function splitHydrateSegments(body: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth -= 1;
      if (depth < 0) {
        throw new Error(
          `Unmatched closing bracket "${ch}" in molecular formula "${body}".`,
        );
      }
    } else if (depth === 0 && (ch === "·" || ch === "•" || ch === "∙" || ch === ".")) {
      const slice = body.slice(start, i);
      if (!slice) {
        throw new Error(`Empty hydrate/adduct segment in molecular formula "${body}".`);
      }
      segments.push(slice);
      start = i + 1;
    }
  }
  if (depth !== 0) {
    throw new Error(`Unclosed bracket in molecular formula "${body}".`);
  }
  const last = body.slice(start);
  if (!last) {
    throw new Error(`Empty trailing segment in molecular formula "${body}".`);
  }
  segments.push(last);
  return segments;
}

function parseSingleSegmentIntoCounts(
  segment: string,
  target: Map<string, number>,
): void {
  let cursor = 0;
  let segmentMultiplier = 1;

  // Support leading stoichiometric integer on hydrate/salt segments (e.g. `5H2O` in `CuSO4·5H2O`)
  const leadingDigits = /^(\d+)/.exec(segment);
  if (leadingDigits?.[1]) {
    segmentMultiplier = Number(leadingDigits[1]);
    if (!Number.isSafeInteger(segmentMultiplier) || segmentMultiplier <= 0) {
      throw new Error(`Invalid leading stoichiometric multiplier in "${segment}".`);
    }
    cursor = leadingDigits[1].length;
    if (cursor >= segment.length) {
      throw new Error(`Formula segment "${segment}" contains no chemical elements.`);
    }
  }

  const frames: Array<{ counts: Map<string, number>; expectedCloser: string }> = [
    { counts: new Map<string, number>(), expectedCloser: "" },
  ];

  while (cursor < segment.length) {
    const ch = segment[cursor]!;

    if (ch === "(" || ch === "[" || ch === "{") {
      frames.push({
        counts: new Map<string, number>(),
        expectedCloser: MATCHING_CLOSER_FOR_OPENER[ch]!,
      });
      cursor += 1;
      continue;
    }

    if (ch === ")" || ch === "]" || ch === "}") {
      if (frames.length <= 1) {
        throw new Error(`Unmatched closing bracket "${ch}" in "${segment}".`);
      }
      const top = frames.pop()!;
      if (top.expectedCloser !== ch) {
        throw new Error(
          `Mismatched bracket "${ch}" (expected "${top.expectedCloser}") in "${segment}".`,
        );
      }
      if (top.counts.size === 0) {
        throw new Error(`Empty parenthetical group in "${segment}".`);
      }
      cursor += 1;
      let numStart = cursor;
      while (cursor < segment.length && /[0-9]/.test(segment[cursor]!)) {
        cursor += 1;
      }
      const groupMult =
        cursor > numStart ? Number(segment.slice(numStart, cursor)) : 1;
      if (!Number.isSafeInteger(groupMult) || groupMult < 0) {
        throw new Error(`Invalid group multiplier in "${segment}".`);
      }
      if (groupMult > 0) {
        const parent = frames[frames.length - 1]!.counts;
        for (const [el, cnt] of top.counts.entries()) {
          parent.set(el, (parent.get(el) ?? 0) + cnt * groupMult);
        }
      }
      continue;
    }

    if (/[A-Z]/.test(ch)) {
      let symEnd = cursor + 1;
      if (symEnd < segment.length && /[a-z]/.test(segment[symEnd]!)) {
        symEnd += 1;
      }
      const symbol = segment.slice(cursor, symEnd);
      if (!Object.prototype.hasOwnProperty.call(IUPAC_ISOTOPE_TABLE, symbol)) {
        throw new Error(
          `Unsupported or unknown element symbol "${symbol}" in formula "${segment}".`,
        );
      }
      cursor = symEnd;
      const numStart = cursor;
      while (cursor < segment.length && /[0-9]/.test(segment[cursor]!)) {
        cursor += 1;
      }
      const count =
        cursor > numStart ? Number(segment.slice(numStart, cursor)) : 1;
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error(`Invalid atom count for "${symbol}" in "${segment}".`);
      }
      if (count > 0) {
        const currentMap = frames[frames.length - 1]!.counts;
        currentMap.set(symbol, (currentMap.get(symbol) ?? 0) + count);
      }
      continue;
    }

    throw new Error(
      `Unexpected character "${ch}" at position ${cursor} in formula "${segment}".`,
    );
  }

  if (frames.length !== 1) {
    throw new Error(`Unclosed bracket in formula "${segment}".`);
  }

  const rootCounts = frames[0]!.counts;
  for (const [el, cnt] of rootCounts.entries()) {
    if (cnt > 0) {
      target.set(el, (target.get(el) ?? 0) + cnt * segmentMultiplier);
    }
  }
}

/**
 * Parses nested parenthetical & bracketed chemical formulas such as `C6H4O3`,
 * `[Ru(C10H8N2)3]Cl2`, `CuC12H8N2O4`, and `C15H11BrClNO2` into exact element counts.
 */
export function parseMolecularFormula(formula: string): Record<string, number> {
  const { body } = parseFormulaBodyAndOptionalTrailingCharge(formula);
  const segments = splitHydrateSegments(body);
  const combined = new Map<string, number>();

  for (const segment of segments) {
    parseSingleSegmentIntoCounts(segment, combined);
  }

  if (combined.size === 0) {
    throw new Error(`Formula "${formula}" resolved to zero atoms.`);
  }

  const out: Record<string, number> = {};
  for (const [el, count] of combined.entries()) {
    if (count > 0) {
      out[el] = count;
    }
  }
  return out;
}

/**
 * Formats an element count dictionary into canonical Hill-system order
 * (`C` first, then `H`/`D` if carbon is present, then alphabetical).
 */
export function formatHillFormula(
  counts: Readonly<Record<string, number>>,
): string {
  const keys = Object.keys(counts).filter((k) => (counts[k] ?? 0) > 0);
  const hasCarbon = keys.includes("C");
  const ordered: string[] = [];

  if (hasCarbon) {
    ordered.push("C");
    if (keys.includes("H")) ordered.push("H");
    if (keys.includes("D")) ordered.push("D");
  }

  const remaining = keys
    .filter((k) => !ordered.includes(k))
    .sort((a, b) => a.localeCompare(b));
  ordered.push(...remaining);

  return ordered
    .map((el) => {
      const n = counts[el]!;
      return n === 1 ? el : `${el}${n}`;
    })
    .join("");
}

function getPrincipalIsotope(def: ElementIsotopeDefinition): IsotopeEntry {
  let best = def.isotopes[0]!;
  for (let i = 1; i < def.isotopes.length; i += 1) {
    const candidate = def.isotopes[i]!;
    if (candidate.abundance > best.abundance) {
      best = candidate;
    }
  }
  return best;
}

function getLightestIsotope(def: ElementIsotopeDefinition): IsotopeEntry {
  let lightest = def.isotopes[0]!;
  for (let i = 1; i < def.isotopes.length; i += 1) {
    const candidate = def.isotopes[i]!;
    if (candidate.mass < lightest.mass) {
      lightest = candidate;
    }
  }
  return lightest;
}

function getElementAverageAtomicWeight(def: ElementIsotopeDefinition): number {
  let sum = 0;
  for (const iso of def.isotopes) {
    sum += iso.mass * iso.abundance;
  }
  return sum;
}

interface RawMassPeak {
  mass: number;
  prob: number;
}

/**
 * Merges sorted discrete mass/mz peaks within `mergeWidth` by abundance-weighted
 * centroid (`sum(p_i * m_i) / sum(p_i)`), iterating until every adjacent pair of
 * peaks is separated by strictly more than `mergeWidth`.
 */
function mergeSortedPeaksByCentroid(
  sortedPeaks: readonly RawMassPeak[],
  mergeWidth: number,
): RawMassPeak[] {
  if (sortedPeaks.length <= 1) {
    return sortedPeaks.map((p) => ({ mass: p.mass, prob: p.prob }));
  }

  let current = sortedPeaks.slice();

  // At most a few linear passes until adjacent centroids exceed mergeWidth
  for (let pass = 0; pass < 6; pass += 1) {
    const next: RawMassPeak[] = [];
    let clusterProb = current[0]!.prob;
    let clusterWeightedMass = current[0]!.mass * current[0]!.prob;

    for (let i = 1; i < current.length; i += 1) {
      const item = current[i]!;
      const centroid = clusterWeightedMass / clusterProb;
      if (item.mass - centroid <= mergeWidth) {
        clusterProb += item.prob;
        clusterWeightedMass += item.mass * item.prob;
      } else {
        next.push({
          mass: clusterWeightedMass / clusterProb,
          prob: clusterProb,
        });
        clusterProb = item.prob;
        clusterWeightedMass = item.mass * item.prob;
      }
    }
    next.push({
      mass: clusterWeightedMass / clusterProb,
      prob: clusterProb,
    });

    let hasClosePair = false;
    for (let i = 1; i < next.length; i += 1) {
      if (next[i]!.mass - next[i - 1]!.mass <= mergeWidth) {
        hasClosePair = true;
        break;
      }
    }
    current = next;
    if (!hasClosePair) {
      break;
    }
  }

  return current;
}

function pruneRelativePeaks(
  peaks: readonly RawMassPeak[],
  relativeThreshold: number,
): RawMassPeak[] {
  if (peaks.length === 0) return [];
  let maxProb = 0;
  for (const p of peaks) {
    if (p.prob > maxProb) maxProb = p.prob;
  }
  if (maxProb <= 0) return [];
  const cutoff = maxProb * relativeThreshold;
  return peaks.filter((p) => p.prob >= cutoff);
}

/**
 * Discrete polynomial convolution of two mass distributions with sub-microdalton
 * degeneracy collapsing and deep tail pruning.
 */
function convolveMassDistributions(
  distA: readonly RawMassPeak[],
  distB: readonly RawMassPeak[],
  intermediateMergeDa: number,
): RawMassPeak[] {
  const product: RawMassPeak[] = [];
  let maxA = 0;
  for (const a of distA) {
    if (a.prob > maxA) maxA = a.prob;
  }
  let maxB = 0;
  for (const b of distB) {
    if (b.prob > maxB) maxB = b.prob;
  }
  const pairFloor = maxA * maxB * (INTERMEDIATE_PRUNE_RELATIVE_THRESHOLD * 0.01);

  for (let i = 0; i < distA.length; i += 1) {
    const a = distA[i]!;
    for (let j = 0; j < distB.length; j += 1) {
      const b = distB[j]!;
      const prob = a.prob * b.prob;
      if (prob >= pairFloor) {
        product.push({
          mass: a.mass + b.mass,
          prob,
        });
      }
    }
  }

  product.sort((x, y) => x.mass - y.mass);
  const merged = mergeSortedPeaksByCentroid(product, intermediateMergeDa);
  return pruneRelativePeaks(merged, INTERMEDIATE_PRUNE_RELATIVE_THRESHOLD);
}

/**
 * Computes the exact N-atom isotopic distribution for a single element via
 * binary exponentiation (repeated squaring of discrete polynomials).
 */
function computeElementPowerDistribution(
  def: ElementIsotopeDefinition,
  count: number,
  intermediateMergeDa: number,
): RawMassPeak[] {
  if (def.isotopes.length === 1) {
    const iso = def.isotopes[0]!;
    return [{ mass: iso.mass * count, prob: 1.0 }];
  }

  // Exact closed-form binomial expansion for 2-isotope elements (H, B, C, N, Cl, Br, Cu, Ag, Ir, etc.)
  if (def.isotopes.length === 2) {
    const iso0 = def.isotopes[0]!;
    const iso1 = def.isotopes[1]!;
    const logP0 = Math.log(iso0.abundance);
    const logP1 = Math.log(iso1.abundance);

    // Precompute log-factorials for exact log-binomial probabilities without overflow
    const logFact = new Float64Array(count + 1);
    for (let k = 1; k <= count; k += 1) {
      logFact[k] = logFact[k - 1]! + Math.log(k);
    }

    const raw: RawMassPeak[] = [];
    for (let k = 0; k <= count; k += 1) {
      const logComb = logFact[count]! - logFact[k]! - logFact[count - k]!;
      const prob = Math.exp(logComb + (count - k) * logP0 + k * logP1);
      if (prob > 0) {
        raw.push({
          mass: (count - k) * iso0.mass + k * iso1.mass,
          prob,
        });
      }
    }
    raw.sort((a, b) => a.mass - b.mass);
    return pruneRelativePeaks(raw, INTERMEDIATE_PRUNE_RELATIVE_THRESHOLD);
  }

  // Binary exponentiation for elements with >= 3 isotopes (O, Si, S, Fe, Ru, Pd, Sn, Pt, etc.)
  let base: RawMassPeak[] = def.isotopes
    .map((iso) => ({ mass: iso.mass, prob: iso.abundance }))
    .sort((a, b) => a.mass - b.mass);

  let result: RawMassPeak[] | null = null;
  let remaining = count;

  while (remaining > 0) {
    if ((remaining & 1) === 1) {
      result =
        result === null
          ? base
          : convolveMassDistributions(result, base, intermediateMergeDa);
    }
    remaining >>= 1;
    if (remaining > 0) {
      base = convolveMassDistributions(base, base, intermediateMergeDa);
    }
  }

  return result ?? [{ mass: 0, prob: 1.0 }];
}

function resolveSignedChargeAndIonCounts(
  baseCounts: Readonly<Record<string, number>>,
  explicitFormulaCharge: number | undefined,
  adduct: HrmsAdduct | undefined,
  chargeOption: number | undefined,
): {
  ionCounts: Record<string, number>;
  signedCharge: number;
} {
  if (
    chargeOption !== undefined &&
    (!Number.isFinite(chargeOption) || !Number.isInteger(chargeOption))
  ) {
    throw new Error(
      `Ionic charge must be an integer, received ${String(chargeOption)}.`,
    );
  }

  const ionCounts: Record<string, number> = { ...baseCounts };

  if (adduct !== undefined) {
    if (!Object.prototype.hasOwnProperty.call(ADDUCT_SPECS, adduct)) {
      throw new Error(`Unsupported HRMS adduct "${String(adduct)}".`);
    }
    const spec = ADDUCT_SPECS[adduct];
    for (const [el, delta] of Object.entries(spec.atomDelta)) {
      const updated = (ionCounts[el] ?? 0) + delta;
      if (updated < 0) {
        throw new Error(
          `Cannot apply adduct "${adduct}": formula lacks sufficient "${el}" atoms.`,
        );
      }
      if (updated === 0) {
        delete ionCounts[el];
      } else {
        ionCounts[el] = updated;
      }
    }

    if (Object.keys(ionCounts).length === 0) {
      throw new Error(
        `Applying adduct "${adduct}" left zero remaining atoms.`,
      );
    }

    let signedCharge = spec.signedCharge;
    if (chargeOption !== undefined) {
      if (chargeOption === 0) {
        throw new Error(
          `Charged adduct "${adduct}" cannot be combined with charge = 0.`,
        );
      }
      // Preserve adduct polarity if caller passed positive magnitude (e.g. `charge: 1` with `[M-H]-`)
      signedCharge =
        spec.signedCharge < 0
          ? -Math.abs(chargeOption)
          : Math.abs(chargeOption);
    }

    return { ionCounts, signedCharge };
  }

  const signedCharge =
    chargeOption !== undefined ? chargeOption : (explicitFormulaCharge ?? 1);

  return { ionCounts, signedCharge };
}

function neutralMassToMz(neutralMass: number, signedCharge: number): number {
  if (signedCharge === 0) {
    return neutralMass;
  }
  const absZ = Math.abs(signedCharge);
  return (neutralMass - signedCharge * ELECTRON_MASS_DA) / absZ;
}

/**
 * Simulates the exact HRMS isotopic fine-structure / centroided envelope for a
 * molecular formula and optional ionization adduct (`[M+H]+`, `[M+Na]+`, `[M-H]-`, etc.).
 */
export function simulateIsotopeEnvelope(
  options: SimulateIsotopeEnvelopeOptions,
): SimulatedIsotopeEnvelope {
  const resolutionMergeDa =
    options.resolutionMergeDa ?? DEFAULT_RESOLUTION_MERGE_DA;
  if (!Number.isFinite(resolutionMergeDa) || resolutionMergeDa < 0) {
    throw new Error(
      `resolutionMergeDa must be a non-negative finite number, received ${String(
        resolutionMergeDa,
      )}.`,
    );
  }

  const { explicitCharge } = parseFormulaBodyAndOptionalTrailingCharge(
    options.formula,
  );
  const neutralCounts = parseMolecularFormula(options.formula);

  // Average molecular weight of the input neutral molecular formula (g/mol / Da)
  let molecularWeightAverage = 0;
  for (const [el, count] of Object.entries(neutralCounts)) {
    const def = IUPAC_ISOTOPE_TABLE[el]!;
    molecularWeightAverage += count * getElementAverageAtomicWeight(def);
  }

  const { ionCounts, signedCharge } = resolveSignedChargeAndIonCounts(
    neutralCounts,
    explicitCharge,
    options.adduct,
    options.charge,
  );

  // Analytical principal-isotope monoisotopic m/z & lightest isotopologue m/z
  let principalNeutralMass = 0;
  let lightestNeutralMass = 0;
  let ionNeutralAverageMass = 0;
  for (const [el, count] of Object.entries(ionCounts)) {
    const def = IUPAC_ISOTOPE_TABLE[el]!;
    principalNeutralMass += count * getPrincipalIsotope(def).mass;
    lightestNeutralMass += count * getLightestIsotope(def).mass;
    ionNeutralAverageMass += count * getElementAverageAtomicWeight(def);
  }

  const monoisotopicMz = neutralMassToMz(principalNeutralMass, signedCharge);
  const lightestIsotopologueMz = neutralMassToMz(
    lightestNeutralMass,
    signedCharge,
  );
  const ionAverageMz = neutralMassToMz(ionNeutralAverageMass, signedCharge);

  const absZ = signedCharge === 0 ? 1 : Math.abs(signedCharge);
  const intermediateMergeDa = Math.min(
    INTERMEDIATE_EXACT_MERGE_DA,
    resolutionMergeDa > 0 ? resolutionMergeDa * absZ * 0.01 : 1e-12,
  );

  // Convolve across all elements in the ion (starting from fewest-peak distributions for speed)
  const elementDistributions: RawMassPeak[][] = Object.entries(ionCounts)
    .map(([el, count]) =>
      computeElementPowerDistribution(
        IUPAC_ISOTOPE_TABLE[el]!,
        count,
        intermediateMergeDa,
      ),
    )
    .sort((a, b) => a.length - b.length);

  let combinedDist: RawMassPeak[] = elementDistributions[0]!;
  for (let i = 1; i < elementDistributions.length; i += 1) {
    combinedDist = convolveMassDistributions(
      combinedDist,
      elementDistributions[i]!,
      intermediateMergeDa,
    );
  }

  // Convert neutral isotopologue masses to exact ionic m/z
  const rawMzPeaks: RawMassPeak[] = combinedDist
    .map((p) => ({
      mass: neutralMassToMz(p.mass, signedCharge),
      prob: p.prob,
    }))
    .sort((a, b) => a.mass - b.mass);

  // Merge isotopologues within resolutionMergeDa (default 0.002 Da) by abundance-weighted centroid m/z
  const mergedMzPeaks = mergeSortedPeaksByCentroid(
    rawMzPeaks,
    resolutionMergeDa,
  );

  // Prune peaks < 1e-6 relative abundance and normalize base peak to 100%
  let maxProb = 0;
  for (const p of mergedMzPeaks) {
    if (p.prob > maxProb) {
      maxProb = p.prob;
    }
  }

  const keptPeaks = mergedMzPeaks.filter(
    (p) => maxProb > 0 && p.prob / maxProb >= RELATIVE_ABUNDANCE_PRUNE_THRESHOLD,
  );

  let mostAbundantMz = monoisotopicMz;
  let bestPeakProb = -1;
  const peaks: IsotopeEnvelopePeak[] = keptPeaks.map((p) => {
    if (p.prob > bestPeakProb) {
      bestPeakProb = p.prob;
      mostAbundantMz = p.mass;
    }
    return {
      mz: p.mass,
      relativeIntensity: (p.prob / maxProb) * 100,
      probability: p.prob,
    };
  });

  return {
    formula: options.formula.trim(),
    ionFormula: formatHillFormula(ionCounts),
    elementCounts: neutralCounts,
    ionElementCounts: ionCounts,
    ...(options.adduct !== undefined ? { adduct: options.adduct } : {}),
    charge: signedCharge,
    monoisotopicMz,
    mostAbundantMz,
    molecularWeightAverage,
    ionAverageMz,
    lightestIsotopologueMz,
    peaks,
  };
}

/**
 * Verifies measured HRMS peaks against a target molecular formula and adduct:
 * - Matches monoisotopic & isotopologue cluster peaks,
 * - Computes exact signed `monoisotopicPpmError = ((foundMz - calcMz) / calcMz) * 1e6`,
 * - Computes scale-invariant isotope envelope cosine similarity (`0..1`),
 * - Evaluates the ACS / RSC / Wiley / Nature `passesJournal5PpmRule` (`|ppmError| <= 5.0`),
 * - Generates a grounded diagnostic summary.
 */
export function verifyMeasuredHrmsAgainstFormula(
  options: VerifyMeasuredHrmsOptions,
): HrmsFormulaVerificationResult {
  const tolerancePpm = options.tolerancePpm ?? DEFAULT_HRMS_MATCH_TOLERANCE_PPM;
  if (!Number.isFinite(tolerancePpm) || tolerancePpm <= 0) {
    throw new Error(
      `tolerancePpm must be a positive finite number, received ${String(
        tolerancePpm,
      )}.`,
    );
  }

  const simulated = simulateIsotopeEnvelope({
    formula: options.formula,
    ...(options.adduct !== undefined ? { adduct: options.adduct } : {}),
    ...(options.charge !== undefined ? { charge: options.charge } : {}),
    ...(options.resolutionMergeDa !== undefined
      ? { resolutionMergeDa: options.resolutionMergeDa }
      : {}),
  });

  const validMeasured = options.measuredPeaks
    .filter(
      (p) =>
        Number.isFinite(p.mz) &&
        p.mz > 0 &&
        Number.isFinite(p.intensity) &&
        p.intensity > 0,
    )
    .sort((a, b) => a.mz - b.mz);

  const calcMz = simulated.monoisotopicMz;
  const adductLabel =
    options.adduct ??
    (simulated.charge > 0
      ? `[M]${simulated.charge > 1 ? simulated.charge : ""}+`
      : simulated.charge < 0
        ? `[M]${Math.abs(simulated.charge) > 1 ? Math.abs(simulated.charge) : ""}-`
        : "[M]");

  if (validMeasured.length === 0) {
    const emptyMatches: HrmsIsotopologueMatch[] = simulated.peaks.map((tp) => ({
      calcMz: tp.mz,
      calcRelativeIntensity: tp.relativeIntensity,
      probability: tp.probability,
      foundMz: null,
      foundRawIntensity: 0,
      foundNormalizedIntensity: 0,
      ppmError: null,
      matched: false,
    }));
    const summary = `HRMS 校验未通过：未提供有效的实测质谱峰（目标离子 ${simulated.ionFormula} ${adductLabel}，理论单同位素 m/z ${calcMz.toFixed(5)}）。`;
    return {
      formula: simulated.formula,
      ionFormula: simulated.ionFormula,
      ...(options.adduct !== undefined ? { adduct: options.adduct } : {}),
      charge: simulated.charge,
      calcMz,
      monoisotopicMz: calcMz,
      foundMz: null,
      monoisotopicMatched: false,
      monoisotopicPpmError: Number.NaN,
      cosineSimilarity: 0,
      passesJournal5PpmRule: false,
      withinTolerance: false,
      tolerancePpm,
      matchedPeakCount: 0,
      theoreticalPeakCount: simulated.peaks.length,
      matchedClusterPeaks: emptyMatches,
      simulatedEnvelope: simulated,
      verdict: "rejected",
      diagnosticSummary: summary,
      summary,
    };
  }

  // 1. Locate measured monoisotopic m/z candidate:
  // First search within `tolerancePpm`, then within nominal-mass capture window (`0.25 Da / |z|`)
  // so calibration drift (> 5 ppm) still reports exact signed ppm error cleanly.
  const absZ = simulated.charge === 0 ? 1 : Math.abs(simulated.charge);
  const nominalCaptureWindowDa = 0.25 / absZ;

  let bestWithinTol: MeasuredHrmsPeak | null = null;
  let bestWithinTolDiff = Infinity;
  let nearestNominal: MeasuredHrmsPeak | null = null;
  let nearestNominalDiff = Infinity;
  let globalNearest: MeasuredHrmsPeak = validMeasured[0]!;
  let globalNearestDiff = Math.abs(validMeasured[0]!.mz - calcMz);

  for (const mp of validMeasured) {
    const absDiff = Math.abs(mp.mz - calcMz);
    const absPpm = (absDiff / calcMz) * 1e6;
    if (absPpm <= tolerancePpm && absDiff < bestWithinTolDiff) {
      bestWithinTol = mp;
      bestWithinTolDiff = absDiff;
    }
    if (absDiff <= nominalCaptureWindowDa && absDiff < nearestNominalDiff) {
      nearestNominal = mp;
      nearestNominalDiff = absDiff;
    }
    if (absDiff < globalNearestDiff) {
      globalNearest = mp;
      globalNearestDiff = absDiff;
    }
  }

  const chosenMonoisotopicPeak =
    bestWithinTol ?? nearestNominal ?? globalNearest;
  const monoisotopicMatched =
    bestWithinTol !== null || nearestNominal !== null;
  const foundMz = chosenMonoisotopicPeak.mz;
  const monoisotopicPpmError = ((foundMz - calcMz) / calcMz) * 1e6;
  const absPpmError = Math.abs(monoisotopicPpmError);
  const passesJournal5PpmRule =
    monoisotopicMatched && absPpmError <= HRMS_JOURNAL_5PPM_LIMIT;
  const withinTolerance = monoisotopicMatched && absPpmError <= tolerancePpm;

  // 2. Match full isotopologue cluster (assigning each measured peak to at most one
  //    closest theoretical isotopologue peak within `tolerancePpm`)
  const assignedTheoIndexForMeasured = new Int32Array(validMeasured.length).fill(
    -1,
  );
  for (let j = 0; j < validMeasured.length; j += 1) {
    const mp = validMeasured[j]!;
    let bestTheoIdx = -1;
    let bestPpm = Infinity;
    for (let k = 0; k < simulated.peaks.length; k += 1) {
      const tp = simulated.peaks[k]!;
      const ppm = (Math.abs(mp.mz - tp.mz) / tp.mz) * 1e6;
      if (ppm <= tolerancePpm && ppm < bestPpm) {
        bestPpm = ppm;
        bestTheoIdx = k;
      }
    }
    assignedTheoIndexForMeasured[j] = bestTheoIdx;
  }

  const matchedRawIntensityByTheo = new Float64Array(simulated.peaks.length);
  const weightedMzSumByTheo = new Float64Array(simulated.peaks.length);
  for (let j = 0; j < validMeasured.length; j += 1) {
    const k = assignedTheoIndexForMeasured[j]!;
    if (k >= 0) {
      const mp = validMeasured[j]!;
      matchedRawIntensityByTheo[k] += mp.intensity;
      weightedMzSumByTheo[k] += mp.mz * mp.intensity;
    }
  }

  // Determine cluster m/z span to include any unexpected in-cluster measured peaks
  // (e.g. an unexpected M+2 halogen peak) in the measured norm denominator
  const minTheoMz = simulated.peaks[0]!.mz;
  const maxTheoMz = simulated.peaks[simulated.peaks.length - 1]!.mz;
  const clusterWindowLow = minTheoMz - 0.5 / absZ;
  const clusterWindowHigh = maxTheoMz + 2.5 / absZ;

  let maxInClusterRawIntensity = 0;
  for (let k = 0; k < simulated.peaks.length; k += 1) {
    if (matchedRawIntensityByTheo[k]! > maxInClusterRawIntensity) {
      maxInClusterRawIntensity = matchedRawIntensityByTheo[k]!;
    }
  }
  const unmatchedInClusterIntensities: number[] = [];
  for (let j = 0; j < validMeasured.length; j += 1) {
    if (assignedTheoIndexForMeasured[j] === -1) {
      const mp = validMeasured[j]!;
      if (mp.mz >= clusterWindowLow && mp.mz <= clusterWindowHigh) {
        unmatchedInClusterIntensities.push(mp.intensity);
        if (mp.intensity > maxInClusterRawIntensity) {
          maxInClusterRawIntensity = mp.intensity;
        }
      }
    }
  }

  // Compute cosine similarity in [0, 1]
  let dotProduct = 0;
  let normTheoSq = 0;
  let normMeasSq = 0;
  let matchedPeakCount = 0;

  const matchedClusterPeaks: HrmsIsotopologueMatch[] = simulated.peaks.map(
    (tp, k) => {
      const rawInt = matchedRawIntensityByTheo[k]!;
      const matched = rawInt > 0;
      if (matched) {
        matchedPeakCount += 1;
      }
      const centroidFoundMz = matched
        ? weightedMzSumByTheo[k]! / rawInt
        : null;
      const ppmErr =
        centroidFoundMz !== null
          ? ((centroidFoundMz - tp.mz) / tp.mz) * 1e6
          : null;
      const normInt =
        maxInClusterRawIntensity > 0
          ? (rawInt / maxInClusterRawIntensity) * 100
          : 0;

      const u = tp.relativeIntensity;
      const v = rawInt;
      dotProduct += u * v;
      normTheoSq += u * u;
      normMeasSq += v * v;

      return {
        calcMz: tp.mz,
        calcRelativeIntensity: tp.relativeIntensity,
        probability: tp.probability,
        foundMz: centroidFoundMz,
        foundRawIntensity: rawInt,
        foundNormalizedIntensity: normInt,
        ppmError: ppmErr,
        matched,
      };
    },
  );

  for (const extraInt of unmatchedInClusterIntensities) {
    normMeasSq += extraInt * extraInt;
  }

  const rawCosine =
    normTheoSq > 0 && normMeasSq > 0
      ? dotProduct / (Math.sqrt(normTheoSq) * Math.sqrt(normMeasSq))
      : 0;
  const cosineSimilarity = Math.max(0, Math.min(1, rawCosine));

  // 3. Classify verdict & build human-readable diagnostic summary
  let verdict: HrmsVerificationVerdict;
  if (passesJournal5PpmRule && cosineSimilarity >= 0.9) {
    verdict = "verified";
  } else if (passesJournal5PpmRule && cosineSimilarity < 0.9) {
    verdict = "isotope_pattern_mismatch";
  } else if (
    monoisotopicMatched &&
    absPpmError <= Math.max(25, tolerancePpm) &&
    cosineSimilarity >= 0.85
  ) {
    verdict = "mass_drift_warning";
  } else {
    verdict = "rejected";
  }

  const signedPpmStr = `${monoisotopicPpmError >= 0 ? "+" : ""}${monoisotopicPpmError.toFixed(2)} ppm`;
  let diagnosticSummary: string;
  if (verdict === "verified") {
    diagnosticSummary = `HRMS 校验通过 (${adductLabel}, 离子式 ${simulated.ionFormula})：理论单同位素 m/z ${calcMz.toFixed(5)}，实测 m/z ${foundMz.toFixed(5)}，质量误差 ${signedPpmStr} (满足 ≤ 5.0 ppm 期刊准则)，同位素包络余弦相似度 ${cosineSimilarity.toFixed(4)}（匹配 ${matchedPeakCount}/${simulated.peaks.length} 个理论峰）。`;
  } else if (verdict === "isotope_pattern_mismatch") {
    diagnosticSummary = `单同位素质量满足 5 ppm 准则 (${signedPpmStr})，但同位素簇包络余弦相似度偏低 (${cosineSimilarity.toFixed(4)} < 0.9000)：请核查是否存在卤素/过渡金属同位素丰度不符、共洗脱干扰峰或仅录入了单峰数据。`;
  } else if (verdict === "mass_drift_warning") {
    diagnosticSummary = `HRMS 质量偏差超标警告 (${adductLabel}, ${simulated.ionFormula})：理论 m/z ${calcMz.toFixed(5)}，实测 m/z ${foundMz.toFixed(5)}，误差 ${signedPpmStr} 超出 5.0 ppm 期刊投稿阈值（同位素包络余弦相似度 ${cosineSimilarity.toFixed(4)}），建议检查内标锁质量校正 (lock-mass calibration)。`;
  } else {
    diagnosticSummary = `HRMS 校验未通过 (${adductLabel}, ${simulated.ionFormula})：理论单同位素 m/z ${calcMz.toFixed(5)}，最接近实测峰 m/z ${foundMz.toFixed(5)}（质量误差 ${signedPpmStr}，超出 ±5.0 ppm 期刊标准；同位素包络余弦相似度 ${cosineSimilarity.toFixed(4)}）。`;
  }

  return {
    formula: simulated.formula,
    ionFormula: simulated.ionFormula,
    ...(options.adduct !== undefined ? { adduct: options.adduct } : {}),
    charge: simulated.charge,
    calcMz,
    monoisotopicMz: calcMz,
    foundMz,
    monoisotopicMatched,
    monoisotopicPpmError,
    cosineSimilarity,
    passesJournal5PpmRule,
    withinTolerance,
    tolerancePpm,
    matchedPeakCount,
    theoreticalPeakCount: simulated.peaks.length,
    matchedClusterPeaks,
    simulatedEnvelope: simulated,
    verdict,
    diagnosticSummary,
    summary: diagnosticSummary,
  };
}
