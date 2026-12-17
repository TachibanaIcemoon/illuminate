/**
 * High-Resolution Mass Spectrometry (HRMS) Kendrick Mass Defect (KMD)
 * Homologous Polymer / PFAS / Surfactant / Siloxane Series Clustering Engine.
 *
 * Implements exact IUPAC-to-Kendrick mass rescaling (`KM`, `NKM`, `KMD`, `KMD (ppt)`),
 * chemical-formula & custom repeat-unit resolution, homologous oligomer chain
 * extraction `(endGroupMass, degreeOfPolymerization n)`, MS polymer molecular-weight
 * distribution averages (`Mn`, `Mw`, `PDI`, `DPn`, `DPw`), and deterministic
 * publication-ready `<svg>` KMD bubble plot rendering.
 */

export type PresetKendrickBaseUnitKey =
  | 'CH2'
  | 'CF2'
  | 'C2H4O'
  | 'O'
  | 'Si(CH3)2O'
  | 'C3H6O'
  | 'C2F4'
  | 'CF2O'
  | 'C3H4O2'
  | 'C8H8';

export interface KendrickBaseUnit {
  /** Identifier or formula of the repeating subunit (e.g. 'CH2', 'CF2', 'C2H4O'). */
  readonly key: string;
  /** Human-readable description of the repeat unit and polymer/chemical family. */
  readonly label: string;
  /** Chemical formula string when defined from a preset or formula. */
  readonly formula?: string;
  /** Exact IUPAC monoisotopic mass of the repeat unit in Daltons (Da). */
  readonly exactMass: number;
  /** Integer (or custom) nominal Kendrick mass assigned to the repeat unit. */
  readonly nominalMass: number;
}

export interface CustomKendrickBaseUnitInput {
  readonly name?: string;
  readonly label?: string;
  readonly formula?: string;
  readonly exactMass: number;
  readonly nominalMass?: number;
}

export type KendrickBaseUnitInput =
  | PresetKendrickBaseUnitKey
  | string
  | CustomKendrickBaseUnitInput;

export type KmdSignConvention = 'NKM-KM' | 'KM-NKM';

export interface KmdPeakInput {
  /** Observed mass-to-charge ratio (m/z > 0). */
  readonly mz: number;
  /** Signal abundance / peak intensity (>= 0). */
  readonly intensity: number;
  /** Optional ion charge state (defaults to 1; effectiveMass = mz * |charge|). */
  readonly charge?: number;
  /** Optional peak identifier. */
  readonly id?: string;
  /** Optional peak annotation label. */
  readonly label?: string;
  /** Optional chromatographic retention time in minutes. */
  readonly retentionTimeMin?: number;
}

export interface KmdComputeOptions {
  /**
   * Sign convention for KMD:
   * - `'NKM-KM'` (default, Kendrick 1963 / Hughey 2001 / JEOL standard): `KMD = NKM - KM`
   * - `'KM-NKM'`: `KMD = KM - NKM`
   */
  readonly signConvention?: KmdSignConvention;
}

export interface KendrickPeakPoint {
  readonly index: number;
  readonly id: string;
  readonly label?: string;
  readonly mz: number;
  readonly intensity: number;
  /** Base-peak normalized intensity (0..100). */
  readonly relativeIntensity: number;
  readonly charge: number;
  /** Charge-multiplied ionic mass (`mz * |charge|`). Equals `mz` for `|charge| === 1`. */
  readonly effectiveMass: number;
  /** Kendrick Mass: `effectiveMass * (nominalMass / exactMass)`. */
  readonly km: number;
  /** Nominal Kendrick Mass: `Math.round(km)`. */
  readonly nkm: number;
  /** Kendrick Mass Defect in Kendrick Da (`NKM - KM` by default). */
  readonly kmd: number;
  /** Kendrick Mass Defect in parts per thousand (`kmd * 1000`, milli-Kendrick units). */
  readonly kmdPpt: number;
  /** Remainder `(NKM mod nominalBaseMass)` in `[0, nominalBaseMass - 1]`. */
  readonly nkmMod: number;
  /** Hughey nominal series parameter `Z* = nkmMod - nominalBaseMass`. */
  readonly zStar: number;
  readonly retentionTimeMin?: number;
}

export interface HomologousOligomerMember extends KendrickPeakPoint {
  /** Integer degree of polymerization `n` in `m = n * R_exact + endGroupMass (+ adductMass)`. */
  readonly degreeOfPolymerization: number;
  /** Shorthand alias for `degreeOfPolymerization`. */
  readonly n: number;
  /** Member residual end-group mass in Da (adduct-subtracted when `adductMass` is set). */
  readonly endGroupMass: number;
  /** Raw ionic residual `effectiveMass - n * R_exact` before adduct subtraction. */
  readonly ionicResidualMass: number;
  /** Mass deviation from the series mean end-group mass in Da. */
  readonly massErrorDa: number;
  /** Relative mass deviation from the series model in ppm. */
  readonly massErrorPpm: number;
}

export interface HomologousPolymerSeries {
  readonly seriesId: string;
  readonly baseUnit: KendrickBaseUnit;
  readonly members: readonly HomologousOligomerMember[];
  readonly memberCount: number;
  /** Intensity-weighted mean end-group mass (Da) across oligomers in this series. */
  readonly endGroupMass: number;
  /** Intensity-weighted raw ionic residual mass `effectiveMass - n * R_exact` (Da). */
  readonly ionicResidualMass: number;
  /** Standard deviation of oligomer end-group masses in Da. */
  readonly endGroupStdDevDa: number;
  /** Circular-unwrapped mean Kendrick Mass Defect (Kendrick Da). */
  readonly meanKmd: number;
  /** Circular-unwrapped mean Kendrick Mass Defect in parts per thousand (ppt). */
  readonly meanKmdPpt: number;
  /** Standard deviation of KMD across series members in ppt. */
  readonly kmdStdDevPpt: number;
  readonly nkmMod: number;
  readonly zStar: number;
  readonly minDegreeOfPolymerization: number;
  readonly maxDegreeOfPolymerization: number;
  /** Greatest common divisor of Δn steps (e.g. 1 for consecutive, 2 for even-only chains). */
  readonly stepIncrement: number;
  /** Missing intermediate degrees of polymerization on the `stepIncrement` lattice. */
  readonly missingDegreesOfPolymerization: readonly number[];
  readonly totalIntensity: number;
  readonly dominantMember: HomologousOligomerMember;
  /** Number-average molecular mass `M_n = sum(I_k * M_k) / sum(I_k)`. */
  readonly mn: number;
  /** Weight-average molecular mass `M_w = sum(I_k * M_k^2) / sum(I_k * M_k)`. */
  readonly mw: number;
  /** Dispersity / polydispersity index `PDI = M_w / M_n >= 1`. */
  readonly pdi: number;
  /** Number-average degree of polymerization `DP_n`. */
  readonly dpN: number;
  /** Weight-average degree of polymerization `DP_w`. */
  readonly dpW: number;
}

export interface KmdSvgRenderOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly showLegend?: boolean;
  readonly showTrendlines?: boolean;
}

export interface KendrickPolymerAnalysisOptions extends KmdComputeOptions {
  /** Repeat base unit preset (`'CH2'`, `'CF2'`, `'C2H4O'`, `'O'`, `'Si(CH3)2O'`), formula, or custom unit. */
  readonly baseUnit: KendrickBaseUnitInput;
  /** Maximum KMD spread (in ppt) allowed between members and series mean. Default: `5.0`. */
  readonly kmdTolerancePpt?: number;
  /**
   * Optional explicit exact-mass step tolerance in Da.
   * Defaults to `(kmdTolerancePpt / 1000) * (exactBaseMass / nominalBaseMass)`.
   */
  readonly massToleranceDa?: number;
  /** Optional relative mass step tolerance in ppm (combined as max with `massToleranceDa` if both given). */
  readonly massTolerancePpm?: number;
  /** Minimum number of homologous oligomers required to form a series. Default: `3`. */
  readonly minSeriesLength?: number;
  /**
   * Maximum number of missing intermediate monomer steps allowed between consecutive
   * observed peaks (`maxDeltaN = maxMissingSteps + 1`). Default: `2`.
   */
  readonly maxMissingSteps?: number;
  /** Optional minimum relative intensity threshold (0..100) to pre-filter baseline noise. Default: `0`. */
  readonly minRelativeIntensityPct?: number;
  /**
   * Optional ionizing adduct mass in Da (e.g. `22.98922` for `[M+Na]+`, `1.00728` for `[M+H]+`,
   * `-1.00728` for `[M-H]-`). Subtracted when computing neutral `endGroupMass`, `Mn`, and `Mw`.
   * Default: `0` (reports total residual `endGroup + adduct` mass).
   */
  readonly adductMass?: number;
  /**
   * Optional target end-group mass (Da) used to anchor `degreeOfPolymerization n` when the
   * true end-group exceeds one repeat unit mass `R_exact`.
   */
  readonly referenceEndGroupMass?: number;
  /** Optional SVG plot customization options. */
  readonly svgOptions?: KmdSvgRenderOptions;
}

export interface KendrickAnalysisSummary {
  readonly totalPeaks: number;
  readonly clusteredPeaks: number;
  readonly unassignedPeaks: number;
  readonly seriesCount: number;
  readonly clusteredIntensityFraction: number;
}

export interface KendrickPolymerAnalysisResult {
  readonly baseUnit: KendrickBaseUnit;
  readonly kendrickFactor: number;
  readonly points: readonly KendrickPeakPoint[];
  readonly series: readonly HomologousPolymerSeries[];
  readonly unassignedPoints: readonly KendrickPeakPoint[];
  readonly summary: KendrickAnalysisSummary;
  readonly svg: string;
}

interface MonoisotopicElement {
  readonly exact: number;
  readonly nominal: number;
}

const MONOISOTOPIC_ELEMENTS: Readonly<Record<string, MonoisotopicElement>> = {
  H: { exact: 1.0078250322, nominal: 1 },
  D: { exact: 2.0141017781, nominal: 2 },
  Li: { exact: 7.0160034366, nominal: 7 },
  B: { exact: 11.00930536, nominal: 11 },
  C: { exact: 12.0, nominal: 12 },
  N: { exact: 14.0030740044, nominal: 14 },
  O: { exact: 15.9949146196, nominal: 16 },
  F: { exact: 18.9984031627, nominal: 19 },
  Na: { exact: 22.989769282, nominal: 23 },
  Mg: { exact: 23.985041697, nominal: 24 },
  Al: { exact: 26.98153853, nominal: 27 },
  Si: { exact: 27.976926535, nominal: 28 },
  P: { exact: 30.9737619984, nominal: 31 },
  S: { exact: 31.9720711744, nominal: 32 },
  Cl: { exact: 34.968852682, nominal: 35 },
  K: { exact: 38.9637064864, nominal: 39 },
  Ca: { exact: 39.962590863, nominal: 40 },
  Ti: { exact: 47.94794198, nominal: 48 },
  Fe: { exact: 55.93493633, nominal: 56 },
  Cu: { exact: 62.92959772, nominal: 63 },
  Zn: { exact: 63.92914201, nominal: 64 },
  Br: { exact: 78.9183376, nominal: 79 },
  Ag: { exact: 106.9050916, nominal: 107 },
  Sn: { exact: 119.90220163, nominal: 120 },
  I: { exact: 126.9044719, nominal: 127 },
};

/**
 * Canonical HRMS Kendrick repeat base units for polymers, PFAS, surfactants,
 * oxidation series, and siloxanes.
 */
export const KENDRICK_BASE_UNITS: Readonly<Record<PresetKendrickBaseUnitKey, KendrickBaseUnit>> = {
  CH2: {
    key: 'CH2',
    label: 'CH2 (Alkyl / Polyolefin / Lipid Homologues)',
    formula: 'CH2',
    exactMass: 14.01565,
    nominalMass: 14,
  },
  CF2: {
    key: 'CF2',
    label: 'CF2 (PFAS / Perfluoroalkyl Homologues)',
    formula: 'CF2',
    exactMass: 49.99681,
    nominalMass: 50,
  },
  C2H4O: {
    key: 'C2H4O',
    label: 'C2H4O (PEG / PEO / Ethoxylated Surfactant)',
    formula: 'C2H4O',
    exactMass: 44.02621,
    nominalMass: 44,
  },
  O: {
    key: 'O',
    label: 'O (Oxidation / Polyether Oxygen Series)',
    formula: 'O',
    exactMass: 15.99491,
    nominalMass: 16,
  },
  'Si(CH3)2O': {
    key: 'Si(CH3)2O',
    label: 'Si(CH3)2O (PDMS / Dimethylsiloxane)',
    formula: 'Si(CH3)2O',
    exactMass: 74.01879,
    nominalMass: 74,
  },
  C3H6O: {
    key: 'C3H6O',
    label: 'C3H6O (PPG / PPO / Propoxylated Surfactant)',
    formula: 'C3H6O',
    exactMass: 58.04186,
    nominalMass: 58,
  },
  C2F4: {
    key: 'C2F4',
    label: 'C2F4 (PTFE / Fluorotelomer Repeat)',
    formula: 'C2F4',
    exactMass: 99.99361,
    nominalMass: 100,
  },
  CF2O: {
    key: 'CF2O',
    label: 'CF2O (Perfluoropolyether PFPE)',
    formula: 'CF2O',
    exactMass: 65.99172,
    nominalMass: 66,
  },
  C3H4O2: {
    key: 'C3H4O2',
    label: 'C3H4O2 (Polylactic Acid PLA)',
    formula: 'C3H4O2',
    exactMass: 72.02113,
    nominalMass: 72,
  },
  C8H8: {
    key: 'C8H8',
    label: 'C8H8 (Polystyrene PS)',
    formula: 'C8H8',
    exactMass: 104.0626,
    nominalMass: 104,
  },
};

const BASE_UNIT_ALIASES: Readonly<Record<string, PresetKendrickBaseUnitKey>> = {
  PEG: 'C2H4O',
  PEO: 'C2H4O',
  EO: 'C2H4O',
  PPG: 'C3H6O',
  PPO: 'C3H6O',
  PO: 'C3H6O',
  PDMS: 'Si(CH3)2O',
  DMS: 'Si(CH3)2O',
  PTFE: 'C2F4',
  PFPE: 'CF2O',
  PLA: 'C3H4O2',
  PS: 'C8H8',
};

const SERIES_PALETTE = [
  '#0072B2',
  '#D55E00',
  '#009E73',
  '#CC79A7',
  '#E69F00',
  '#56B4E9',
  '#332288',
  '#882255',
] as const;

/**
 * Parses a chemical formula (supporting nested parentheses such as `Si(CH3)2O`)
 * into its exact IUPAC monoisotopic mass (rounded to 5 decimal places for standard
 * HRMS repeat-unit consistency, plus full-precision `rawExactMass`) and nominal mass.
 */
export function parseFormulaExactMass(formula: string): {
  readonly exactMass: number;
  readonly rawExactMass: number;
  readonly nominalMass: number;
  readonly composition: Readonly<Record<string, number>>;
} {
  const trimmed = formula.trim();
  if (trimmed.length === 0) {
    throw new Error('Chemical formula must not be empty.');
  }

  const stack: Array<Record<string, number>> = [{}];
  let idx = 0;

  const readCount = (): number => {
    const start = idx;
    while (idx < trimmed.length && trimmed.charCodeAt(idx) >= 48 && trimmed.charCodeAt(idx) <= 57) {
      idx += 1;
    }
    if (idx === start) {
      return 1;
    }
    const parsed = Number.parseInt(trimmed.slice(start, idx), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(`Invalid stoichiometric count in formula "${formula}".`);
    }
    return parsed;
  };

  while (idx < trimmed.length) {
    const ch = trimmed[idx]!;
    if (ch === '(') {
      stack.push({});
      idx += 1;
    } else if (ch === ')') {
      if (stack.length <= 1) {
        throw new Error(`Unmatched closing parenthesis in formula "${formula}".`);
      }
      idx += 1;
      const mult = readCount();
      const group = stack.pop()!;
      const parent = stack[stack.length - 1]!;
      for (const [el, count] of Object.entries(group)) {
        parent[el] = (parent[el] ?? 0) + count * mult;
      }
    } else if (ch >= 'A' && ch <= 'Z') {
      let symbol = ch;
      idx += 1;
      if (idx < trimmed.length && trimmed[idx]! >= 'a' && trimmed[idx]! <= 'z') {
        symbol += trimmed[idx]!;
        idx += 1;
      }
      if (!(symbol in MONOISOTOPIC_ELEMENTS)) {
        throw new Error(`Unsupported element "${symbol}" in formula "${formula}".`);
      }
      const count = readCount();
      const top = stack[stack.length - 1]!;
      top[symbol] = (top[symbol] ?? 0) + count;
    } else {
      throw new Error(`Unexpected character "${ch}" at position ${idx} in formula "${formula}".`);
    }
  }

  if (stack.length !== 1) {
    throw new Error(`Unclosed opening parenthesis in formula "${formula}".`);
  }

  const composition = stack[0]!;
  let rawExactMass = 0;
  let nominalMass = 0;
  for (const [symbol, count] of Object.entries(composition)) {
    const el = MONOISOTOPIC_ELEMENTS[symbol]!;
    rawExactMass += el.exact * count;
    nominalMass += el.nominal * count;
  }

  if (rawExactMass <= 0 || nominalMass <= 0) {
    throw new Error(`Formula "${formula}" resolved to non-positive mass.`);
  }

  return {
    exactMass: Math.round(rawExactMass * 1e5) / 1e5,
    rawExactMass,
    nominalMass,
    composition,
  };
}

/**
 * Resolves a preset base-unit key (`'CH2'`, `'CF2'`, `'C2H4O'`, `'O'`, `'Si(CH3)2O'`),
 * alias (`'PEG'`, `'PDMS'`, etc.), arbitrary chemical formula, or custom `{ exactMass, nominalMass }`
 * specification into a validated `KendrickBaseUnit`.
 */
export function resolveKendrickBaseUnit(input: KendrickBaseUnitInput): KendrickBaseUnit {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed in KENDRICK_BASE_UNITS) {
      return KENDRICK_BASE_UNITS[trimmed as PresetKendrickBaseUnitKey];
    }
    const upper = trimmed.toUpperCase();
    if (upper in BASE_UNIT_ALIASES) {
      return KENDRICK_BASE_UNITS[BASE_UNIT_ALIASES[upper]!];
    }
    const parsed = parseFormulaExactMass(trimmed);
    return {
      key: trimmed,
      label: `${trimmed} (Formula Base Unit)`,
      formula: trimmed,
      exactMass: parsed.exactMass,
      nominalMass: parsed.nominalMass,
    };
  }

  if (!Number.isFinite(input.exactMass) || input.exactMass <= 0) {
    throw new RangeError(`Custom Kendrick base unit exactMass must be finite and > 0 (got ${input.exactMass}).`);
  }
  const nominalMass = input.nominalMass ?? Math.round(input.exactMass);
  if (!Number.isFinite(nominalMass) || nominalMass <= 0) {
    throw new RangeError(`Custom Kendrick base unit nominalMass must be finite and > 0 (got ${nominalMass}).`);
  }
  const key = input.name?.trim() || input.formula?.trim() || `custom-${input.exactMass.toFixed(5)}`;
  return {
    key,
    label: input.label?.trim() || `${key} (${input.exactMass.toFixed(5)} Da)`,
    formula: input.formula?.trim(),
    exactMass: input.exactMass,
    nominalMass,
  };
}

/**
 * Computes `KM`, `NKM`, `KMD`, `KMD (ppt)`, `nkmMod`, and `Z*` for a single mass value.
 */
export function computeKendrickMassMetrics(
  mass: number,
  baseUnitInput: KendrickBaseUnitInput,
  options?: KmdComputeOptions,
): {
  readonly km: number;
  readonly nkm: number;
  readonly kmd: number;
  readonly kmdPpt: number;
  readonly nkmMod: number;
  readonly zStar: number;
} {
  if (!Number.isFinite(mass) || mass <= 0) {
    throw new RangeError(`Mass must be finite and > 0 (got ${mass}).`);
  }
  const base = resolveKendrickBaseUnit(baseUnitInput);
  const km = mass * (base.nominalMass / base.exactMass);
  const nkm = Math.round(km);
  const sign = options?.signConvention ?? 'NKM-KM';
  const kmd = sign === 'KM-NKM' ? km - nkm : nkm - km;
  const kmdPpt = kmd * 1000;
  const nomRound = Math.max(1, Math.round(base.nominalMass));
  const nkmMod = ((nkm % nomRound) + nomRound) % nomRound;
  const zStar = nkmMod - nomRound;
  return { km, nkm, kmd, kmdPpt, nkmMod, zStar };
}

/**
 * Transforms an observed MS peak `(mz, intensity, charge?)` into a `KendrickPeakPoint`.
 */
export function computeKendrickPoint(
  peak: KmdPeakInput,
  baseUnitInput: KendrickBaseUnitInput,
  options?: KmdComputeOptions & { readonly index?: number; readonly basePeakIntensity?: number },
): KendrickPeakPoint {
  if (!Number.isFinite(peak.mz) || peak.mz <= 0) {
    throw new RangeError(`Peak m/z must be finite and > 0 (got ${peak.mz}).`);
  }
  if (!Number.isFinite(peak.intensity) || peak.intensity < 0) {
    throw new RangeError(`Peak intensity must be finite and >= 0 (got ${peak.intensity}).`);
  }
  const rawCharge = peak.charge ?? 1;
  if (!Number.isFinite(rawCharge) || rawCharge === 0 || !Number.isInteger(rawCharge)) {
    throw new RangeError(`Peak charge must be a non-zero integer (got ${rawCharge}).`);
  }
  const effectiveMass = peak.mz * Math.abs(rawCharge);
  const metrics = computeKendrickMassMetrics(effectiveMass, baseUnitInput, options);
  const index = options?.index ?? 0;
  const maxIntensity = options?.basePeakIntensity ?? (peak.intensity > 0 ? peak.intensity : 1);
  const relativeIntensity = maxIntensity > 0 ? (peak.intensity / maxIntensity) * 100 : 0;

  return {
    index,
    id: peak.id ?? `peak-${index + 1}`,
    label: peak.label,
    mz: peak.mz,
    intensity: peak.intensity,
    relativeIntensity,
    charge: rawCharge,
    effectiveMass,
    km: metrics.km,
    nkm: metrics.nkm,
    kmd: metrics.kmd,
    kmdPpt: metrics.kmdPpt,
    nkmMod: metrics.nkmMod,
    zStar: metrics.zStar,
    retentionTimeMin: peak.retentionTimeMin,
  };
}

/** Signed circular difference `(a - b)` wrapped to `[-500, +500)` ppt. */
function signedCircularDiffPpt(aPpt: number, bPpt: number): number {
  const mod = (((aPpt - bPpt) % 1000) + 1500) % 1000 - 500;
  return mod;
}

function circularKmdDistancePpt(aPpt: number, bPpt: number): number {
  return Math.abs(signedCircularDiffPpt(aPpt, bPpt));
}

function wrapPpt(ppt: number): number {
  const wrapped = (((ppt % 1000) + 1500) % 1000) - 500;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function lowerBoundMass(
  sorted: readonly KendrickPeakPoint[],
  targetMass: number,
  startIdx: number,
): number {
  let lo = startIdx;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.effectiveMass < targetMass) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Performs complete HRMS Kendrick Mass Defect analysis, clustering homologous polymer /
 * PFAS / surfactant / siloxane series `(endGroupMass, degreeOfPolymerization n)`,
 * computing `Mn`, `Mw`, `PDI`, and rendering an `<svg>` KMD plot.
 */
export function analyzeKendrickPolymerSeries(
  peaks: readonly KmdPeakInput[],
  options: KendrickPolymerAnalysisOptions,
): KendrickPolymerAnalysisResult {
  const baseUnit = resolveKendrickBaseUnit(options.baseUnit);
  const kendrickFactor = baseUnit.nominalMass / baseUnit.exactMass;

  const kmdTolerancePpt = options.kmdTolerancePpt ?? 5.0;
  if (!Number.isFinite(kmdTolerancePpt) || kmdTolerancePpt <= 0) {
    throw new RangeError(`kmdTolerancePpt must be > 0 (got ${kmdTolerancePpt}).`);
  }

  const defaultMassTolDa = (kmdTolerancePpt / 1000) * (baseUnit.exactMass / baseUnit.nominalMass);
  const baseMassTolDa = options.massToleranceDa ?? defaultMassTolDa;
  if (!Number.isFinite(baseMassTolDa) || baseMassTolDa <= 0) {
    throw new RangeError(`massToleranceDa must be > 0 (got ${baseMassTolDa}).`);
  }
  const massTolerancePpm = options.massTolerancePpm ?? 0;
  if (!Number.isFinite(massTolerancePpm) || massTolerancePpm < 0) {
    throw new RangeError(`massTolerancePpm must be >= 0 (got ${massTolerancePpm}).`);
  }

  const minSeriesLength = options.minSeriesLength ?? 3;
  if (!Number.isInteger(minSeriesLength) || minSeriesLength < 2) {
    throw new RangeError(`minSeriesLength must be an integer >= 2 (got ${minSeriesLength}).`);
  }

  const maxMissingSteps = options.maxMissingSteps ?? 2;
  if (!Number.isInteger(maxMissingSteps) || maxMissingSteps < 0) {
    throw new RangeError(`maxMissingSteps must be an integer >= 0 (got ${maxMissingSteps}).`);
  }
  const maxStepGap = maxMissingSteps + 1;

  const minRelPct = options.minRelativeIntensityPct ?? 0;
  const adductMass = options.adductMass ?? 0;
  if (!Number.isFinite(adductMass)) {
    throw new RangeError(`adductMass must be finite (got ${adductMass}).`);
  }

  let basePeakIntensity = 0;
  for (const p of peaks) {
    if (p.intensity > basePeakIntensity) {
      basePeakIntensity = p.intensity;
    }
  }

  const allPoints: KendrickPeakPoint[] = peaks.map((p, idx) =>
    computeKendrickPoint(p, baseUnit, {
      signConvention: options.signConvention,
      index: idx,
      basePeakIntensity: basePeakIntensity > 0 ? basePeakIntensity : 1,
    }),
  );

  const eligiblePoints = allPoints
    .filter((pt) => pt.relativeIntensity >= minRelPct)
    .slice()
    .sort((a, b) => a.effectiveMass - b.effectiveMass || b.intensity - a.intensity);

  const tolDaForMass = (mass: number): number => {
    const ppmDa = massTolerancePpm > 0 ? (mass * massTolerancePpm) / 1e6 : 0;
    return Math.max(baseMassTolDa, ppmDa);
  };

  const assignedIds = new Set<number>();
  const extractedChains: Array<KendrickPeakPoint[]> = [];

  // Iteratively extract the strongest globally consistent homologous oligomer chain.
  while (true) {
    let bestChain: KendrickPeakPoint[] | null = null;
    let bestLength = minSeriesLength - 1;
    let bestIntensity = -1;
    let bestResidualScore = Number.POSITIVE_INFINITY;

    for (let s = 0; s < eligiblePoints.length; s += 1) {
      const seed = eligiblePoints[s]!;
      if (assignedIds.has(seed.index)) {
        continue;
      }

      // Upper bound pruning: even if every remaining point joined, could we beat bestLength?
      if (eligiblePoints.length - s < minSeriesLength) {
        break;
      }

      const chain: KendrickPeakPoint[] = [seed];
      let lastIdx = s;
      let lastStepFromSeed = 0;
      let sumBaseMass = seed.effectiveMass;
      let sumUnwrappedKmdOffsetPpt = 0;
      let totalChainIntensity = seed.intensity;
      let sumAbsMassErr = 0;

      while (true) {
        const lastPt = eligiblePoints[lastIdx]!;
        let chosenIdx = -1;
        let chosenStepFromSeed = 0;
        let chosenErrDa = Number.POSITIVE_INFINITY;

        for (let step = 1; step <= maxStepGap; step += 1) {
          const targetMass = lastPt.effectiveMass + step * baseUnit.exactMass;
          const localTol = tolDaForMass(targetMass);
          const startSearch = lowerBoundMass(eligiblePoints, targetMass - localTol, lastIdx + 1);

          let bestInStepIdx = -1;
          let bestInStepErr = Number.POSITIVE_INFINITY;
          let bestInStepIntensity = -1;

          for (let candIdx = startSearch; candIdx < eligiblePoints.length; candIdx += 1) {
            const cand = eligiblePoints[candIdx]!;
            if (cand.effectiveMass > targetMass + localTol) {
              break;
            }
            if (assignedIds.has(cand.index)) {
              continue;
            }

            const stepFromSeed = lastStepFromSeed + step;
            const localMassErr = Math.abs(
              cand.effectiveMass - lastPt.effectiveMass - step * baseUnit.exactMass,
            );
            if (localMassErr > localTol) {
              continue;
            }

            // Global zero-drift check against running mean base mass & circular KMD mean
            const meanBaseMass = sumBaseMass / chain.length;
            const candImpliedBase = cand.effectiveMass - stepFromSeed * baseUnit.exactMass;
            const globalMassErr = Math.abs(candImpliedBase - meanBaseMass);
            if (globalMassErr > localTol) {
              continue;
            }

            const meanUnwrappedKmdPpt = seed.kmdPpt + sumUnwrappedKmdOffsetPpt / chain.length;
            if (circularKmdDistancePpt(cand.kmdPpt, meanUnwrappedKmdPpt) > kmdTolerancePpt) {
              continue;
            }

            if (
              globalMassErr < bestInStepErr - 1e-9 ||
              (Math.abs(globalMassErr - bestInStepErr) <= 1e-9 && cand.intensity > bestInStepIntensity)
            ) {
              bestInStepIdx = candIdx;
              bestInStepErr = globalMassErr;
              bestInStepIntensity = cand.intensity;
            }
          }

          if (bestInStepIdx !== -1) {
            chosenIdx = bestInStepIdx;
            chosenStepFromSeed = lastStepFromSeed + step;
            chosenErrDa = bestInStepErr;
            break; // Prefer smallest valid step increment (consecutive oligomer before gapped step)
          }
        }

        if (chosenIdx === -1) {
          break;
        }

        const nextPt = eligiblePoints[chosenIdx]!;
        chain.push(nextPt);
        lastIdx = chosenIdx;
        lastStepFromSeed = chosenStepFromSeed;
        sumBaseMass += nextPt.effectiveMass - chosenStepFromSeed * baseUnit.exactMass;
        sumUnwrappedKmdOffsetPpt += signedCircularDiffPpt(nextPt.kmdPpt, seed.kmdPpt);
        totalChainIntensity += nextPt.intensity;
        sumAbsMassErr += chosenErrDa;
      }

      if (chain.length >= minSeriesLength) {
        const meanErr = sumAbsMassErr / Math.max(1, chain.length - 1);
        const isBetter =
          chain.length > bestLength ||
          (chain.length === bestLength && totalChainIntensity > bestIntensity + 1e-9) ||
          (chain.length === bestLength &&
            Math.abs(totalChainIntensity - bestIntensity) <= 1e-9 &&
            meanErr < bestResidualScore);

        if (isBetter) {
          bestChain = chain;
          bestLength = chain.length;
          bestIntensity = totalChainIntensity;
          bestResidualScore = meanErr;
        }
      }
    }

    if (!bestChain) {
      break;
    }

    for (const pt of bestChain) {
      assignedIds.add(pt.index);
    }
    extractedChains.push(bestChain);
  }

  // Sort discovered series deterministically by descending totalIntensity, then ascending first m/z
  extractedChains.sort((a, b) => {
    const intA = a.reduce((acc, p) => acc + p.intensity, 0);
    const intB = b.reduce((acc, p) => acc + p.intensity, 0);
    if (Math.abs(intB - intA) > 1e-9) {
      return intB - intA;
    }
    return a[0]!.effectiveMass - b[0]!.effectiveMass;
  });

  const seriesList: HomologousPolymerSeries[] = extractedChains.map((chain, sIdx) =>
    buildPolymerSeriesRecord(`series-${sIdx + 1}`, chain, baseUnit, {
      adductMass,
      referenceEndGroupMass: options.referenceEndGroupMass,
      boundaryToleranceDa: tolDaForMass(chain[0]!.effectiveMass),
    }),
  );

  const unassignedPoints = allPoints.filter((pt) => !assignedIds.has(pt.index));
  const totalSpectrumIntensity = allPoints.reduce((acc, p) => acc + p.intensity, 0);
  const clusteredIntensity = seriesList.reduce((acc, s) => acc + s.totalIntensity, 0);

  const summary: KendrickAnalysisSummary = {
    totalPeaks: allPoints.length,
    clusteredPeaks: allPoints.length - unassignedPoints.length,
    unassignedPeaks: unassignedPoints.length,
    seriesCount: seriesList.length,
    clusteredIntensityFraction:
      totalSpectrumIntensity > 0 ? clusteredIntensity / totalSpectrumIntensity : 0,
  };

  const svg = renderKendrickMassDefectSvg(
    {
      baseUnit,
      points: allPoints,
      series: seriesList,
      unassignedPoints,
    },
    options.svgOptions,
  );

  return {
    baseUnit,
    kendrickFactor,
    points: allPoints,
    series: seriesList,
    unassignedPoints,
    summary,
    svg,
  };
}

function buildPolymerSeriesRecord(
  seriesId: string,
  chain: readonly KendrickPeakPoint[],
  baseUnit: KendrickBaseUnit,
  params: {
    readonly adductMass: number;
    readonly referenceEndGroupMass?: number;
    readonly boundaryToleranceDa: number;
  },
): HomologousPolymerSeries {
  const first = chain[0]!;
  const relativeSteps = chain.map((pt) =>
    Math.round((pt.effectiveMass - first.effectiveMass) / baseUnit.exactMass),
  );

  // Compute anchor degree of polymerization n_0 consistently across the entire series
  const impliedBaseChainMasses = chain.map(
    (pt, i) => pt.effectiveMass - params.adductMass - relativeSteps[i]! * baseUnit.exactMass,
  );
  const meanImpliedBaseChainMass =
    impliedBaseChainMasses.reduce((a, b) => a + b, 0) / impliedBaseChainMasses.length;

  let n0: number;
  if (params.referenceEndGroupMass !== undefined && Number.isFinite(params.referenceEndGroupMass)) {
    n0 = Math.max(
      0,
      Math.round((meanImpliedBaseChainMass - params.referenceEndGroupMass) / baseUnit.exactMass),
    );
  } else {
    const q0 = meanImpliedBaseChainMass / baseUnit.exactMass;
    const eps = params.boundaryToleranceDa / baseUnit.exactMass;
    n0 = Math.max(0, Math.floor(q0 + eps));
  }

  let totalIntensity = 0;
  for (const pt of chain) {
    totalIntensity += pt.intensity;
  }
  const useUniformWeights = totalIntensity <= 0;
  const weightDenominator = useUniformWeights ? chain.length : totalIntensity;

  const rawEndGroups: number[] = [];
  const rawIonicResiduals: number[] = [];
  const degrees: number[] = [];

  let weightedEndGroupSum = 0;
  let weightedIonicResidualSum = 0;

  for (let i = 0; i < chain.length; i += 1) {
    const pt = chain[i]!;
    const n = n0 + relativeSteps[i]!;
    degrees.push(n);
    const ionicRes = pt.effectiveMass - n * baseUnit.exactMass;
    const rawEg = ionicRes - params.adductMass;
    const cleanEg = Math.abs(rawEg) < 1e-12 ? 0 : rawEg;
    const cleanIonic = Math.abs(ionicRes) < 1e-12 ? 0 : ionicRes;
    rawEndGroups.push(cleanEg);
    rawIonicResiduals.push(cleanIonic);

    const w = useUniformWeights ? 1 : pt.intensity;
    weightedEndGroupSum += w * cleanEg;
    weightedIonicResidualSum += w * cleanIonic;
  }

  const seriesEndGroupMass = weightedEndGroupSum / weightDenominator;
  const seriesIonicResidualMass = weightedIonicResidualSum / weightDenominator;

  const members: HomologousOligomerMember[] = chain.map((pt, i) => {
    const n = degrees[i]!;
    const endGroupMass = rawEndGroups[i]!;
    const ionicResidualMass = rawIonicResiduals[i]!;
    const massErrorDa = endGroupMass - seriesEndGroupMass;
    const massErrorPpm = (massErrorDa / pt.effectiveMass) * 1e6;
    return {
      ...pt,
      degreeOfPolymerization: n,
      n,
      endGroupMass,
      ionicResidualMass,
      massErrorDa,
      massErrorPpm,
    };
  });

  // End-group & KMD dispersion statistics
  let egVarSum = 0;
  const anchorKmdPpt = members[0]!.kmdPpt;
  const unwrappedOffsets = members.map((m) => signedCircularDiffPpt(m.kmdPpt, anchorKmdPpt));
  const meanOffsetPpt = unwrappedOffsets.reduce((a, b) => a + b, 0) / members.length;
  let kmdVarSum = 0;

  for (let i = 0; i < members.length; i += 1) {
    const diffEg = members[i]!.endGroupMass - seriesEndGroupMass;
    egVarSum += diffEg * diffEg;
    const diffKmd = unwrappedOffsets[i]! - meanOffsetPpt;
    kmdVarSum += diffKmd * diffKmd;
  }

  const denomVar = members.length > 1 ? members.length - 1 : 1;
  const endGroupStdDevDa = members.length > 1 ? Math.sqrt(egVarSum / denomVar) : 0;
  const kmdStdDevPpt = members.length > 1 ? Math.sqrt(kmdVarSum / denomVar) : 0;
  const meanKmdPpt = wrapPpt(anchorKmdPpt + meanOffsetPpt);
  const meanKmd = meanKmdPpt / 1000;

  // Step increment & missing oligomers along lattice
  let stepGcd = 0;
  for (let i = 1; i < degrees.length; i += 1) {
    const delta = degrees[i]! - degrees[i - 1]!;
    stepGcd = stepGcd === 0 ? delta : gcdInt(stepGcd, delta);
  }
  const stepIncrement = Math.max(1, stepGcd);
  const minN = degrees[0]!;
  const maxN = degrees[degrees.length - 1]!;
  const observedN = new Set(degrees);
  const missingDegrees: number[] = [];
  for (let n = minN + stepIncrement; n < maxN; n += stepIncrement) {
    if (!observedN.has(n)) {
      missingDegrees.push(n);
    }
  }

  // Polymer molecular weight distribution averages (Mn, Mw, PDI, DPn, DPw)
  let sumWM = 0;
  let sumWM2 = 0;
  let sumWN = 0;
  let sumWN2 = 0;
  let dominantMember = members[0]!;

  for (const m of members) {
    if (m.intensity > dominantMember.intensity) {
      dominantMember = m;
    }
    const w = useUniformWeights ? 1 : m.intensity;
    const polymerMass = Math.max(0, m.effectiveMass - params.adductMass);
    sumWM += w * polymerMass;
    sumWM2 += w * polymerMass * polymerMass;
    sumWN += w * m.degreeOfPolymerization;
    sumWN2 += w * m.degreeOfPolymerization * m.degreeOfPolymerization;
  }

  const mn = sumWM / weightDenominator;
  const mw = sumWM > 0 ? sumWM2 / sumWM : 0;
  const pdi = mn > 0 ? Math.max(1, mw / mn) : 1;
  const dpN = sumWN / weightDenominator;
  const dpW = sumWN > 0 ? sumWN2 / sumWN : 0;

  return {
    seriesId,
    baseUnit,
    members,
    memberCount: members.length,
    endGroupMass: seriesEndGroupMass,
    ionicResidualMass: seriesIonicResidualMass,
    endGroupStdDevDa,
    meanKmd,
    meanKmdPpt,
    kmdStdDevPpt,
    nkmMod: dominantMember.nkmMod,
    zStar: dominantMember.zStar,
    minDegreeOfPolymerization: minN,
    maxDegreeOfPolymerization: maxN,
    stepIncrement,
    missingDegreesOfPolymerization: missingDegrees,
    totalIntensity,
    dominantMember,
    mn,
    mw,
    pdi,
    dpN,
    dpW,
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function computeNiceTicks(minVal: number, maxVal: number, targetTickCount = 6): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    return [0, 1];
  }
  if (Math.abs(maxVal - minVal) < 1e-9) {
    const center = minVal;
    return [center - 1, center, center + 1];
  }
  const span = maxVal - minVal;
  const rawStep = span / Math.max(2, targetTickCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const residual = rawStep / mag;
  let stepMult = 1;
  if (residual > 5) {
    stepMult = 10;
  } else if (residual > 2) {
    stepMult = 5;
  } else if (residual > 1) {
    stepMult = 2;
  }
  const step = stepMult * mag;
  const firstTick = Math.ceil(minVal / step) * step;
  const ticks: number[] = [];
  for (let t = firstTick; t <= maxVal + step * 1e-6; t += step) {
    ticks.push(Math.abs(t) < 1e-10 ? 0 : Number(t.toPrecision(10)));
    if (ticks.length > 20) {
      break;
    }
  }
  return ticks.length > 0 ? ticks : [minVal, maxVal];
}

/**
 * Renders a deterministic, publication-ready `<svg>` Kendrick Mass Defect bubble plot
 * (`KMD (ppt)` vs `Nominal Kendrick Mass (NKM)`), highlighting clustered homologous
 * oligomer chains with horizontal alignment trendlines and relative-abundance bubble radii.
 */
export function renderKendrickMassDefectSvg(
  analysis: Pick<
    KendrickPolymerAnalysisResult,
    'baseUnit' | 'points' | 'series' | 'unassignedPoints'
  >,
  options?: KmdSvgRenderOptions,
): string {
  const width = Math.max(360, options?.width ?? 760);
  const height = Math.max(260, options?.height ?? 460);
  const showLegend = options?.showLegend ?? true;
  const showTrendlines = options?.showTrendlines ?? true;

  const title =
    options?.title ??
    `Kendrick Mass Defect Plot — Base: ${analysis.baseUnit.key} (${analysis.baseUnit.exactMass.toFixed(5)} Da)`;

  const marginLeft = 72;
  const marginRight = showLegend && analysis.series.length > 0 ? 210 : 32;
  const marginTop = 52;
  const marginBottom = 56;
  const plotW = Math.max(120, width - marginLeft - marginRight);
  const plotH = Math.max(100, height - marginTop - marginBottom);

  const elements: string[] = [];
  elements.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
  );
  elements.push(
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#FFFFFF" rx="6" />`,
  );
  elements.push(
    `<text x="${marginLeft}" y="28" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="600" fill="#0F172A">${escapeXml(title)}</text>`,
  );

  if (analysis.points.length === 0) {
    elements.push(
      `<rect x="${marginLeft}" y="${marginTop}" width="${plotW}" height="${plotH}" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1" />`,
    );
    elements.push(
      `<text x="${(marginLeft + plotW / 2).toFixed(1)}" y="${(marginTop + plotH / 2).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">No peaks to display</text>`,
    );
    elements.push('</svg>');
    return elements.join('\n');
  }

  let rawMinX = Number.POSITIVE_INFINITY;
  let rawMaxX = Number.NEGATIVE_INFINITY;
  let rawMinY = Number.POSITIVE_INFINITY;
  let rawMaxY = Number.NEGATIVE_INFINITY;

  for (const pt of analysis.points) {
    if (pt.nkm < rawMinX) rawMinX = pt.nkm;
    if (pt.nkm > rawMaxX) rawMaxX = pt.nkm;
    if (pt.kmdPpt < rawMinY) rawMinY = pt.kmdPpt;
    if (pt.kmdPpt > rawMaxY) rawMaxY = pt.kmdPpt;
  }

  const spanX = rawMaxX - rawMinX;
  const padX = spanX > 0 ? spanX * 0.08 : Math.max(10, analysis.baseUnit.nominalMass);
  const minX = Math.max(0, rawMinX - padX);
  const maxX = rawMaxX + padX;

  const spanY = rawMaxY - rawMinY;
  const padY = spanY > 0 ? Math.max(5, spanY * 0.14) : 25;
  const minY = rawMinY - padY;
  const maxY = rawMaxY + padY;

  const mapX = (nkm: number): number => marginLeft + ((nkm - minX) / (maxX - minX)) * plotW;
  const mapY = (kmdPpt: number): number =>
    marginTop + plotH - ((kmdPpt - minY) / (maxY - minY)) * plotH;
  const mapR = (relInt: number): number =>
    3.2 + 7.3 * Math.sqrt(Math.max(0, Math.min(100, relInt)) / 100);

  // Plot frame
  elements.push(
    `<rect x="${marginLeft}" y="${marginTop}" width="${plotW}" height="${plotH}" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1" />`,
  );

  // Gridlines & ticks
  const xTicks = computeNiceTicks(minX, maxX, 6);
  for (const xt of xTicks) {
    const px = mapX(xt);
    if (px < marginLeft - 0.5 || px > marginLeft + plotW + 0.5) continue;
    elements.push(
      `<line x1="${px.toFixed(2)}" y1="${marginTop}" x2="${px.toFixed(2)}" y2="${marginTop + plotH}" stroke="#E2E8F0" stroke-width="1" />`,
    );
    elements.push(
      `<text x="${px.toFixed(2)}" y="${marginTop + plotH + 18}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${Math.round(xt)}</text>`,
    );
  }

  const yTicks = computeNiceTicks(minY, maxY, 6);
  for (const yt of yTicks) {
    const py = mapY(yt);
    if (py < marginTop - 0.5 || py > marginTop + plotH + 0.5) continue;
    const isZero = Math.abs(yt) < 1e-9;
    elements.push(
      `<line x1="${marginLeft}" y1="${py.toFixed(2)}" x2="${marginLeft + plotW}" y2="${py.toFixed(2)}" stroke="${isZero ? '#94A3B8' : '#E2E8F0'}" stroke-width="${isZero ? '1.2' : '1'}" ${isZero ? 'stroke-dasharray="4 3"' : ''} />`,
    );
    elements.push(
      `<text x="${marginLeft - 8}" y="${(py + 4).toFixed(2)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${Number(yt.toFixed(1))}</text>`,
    );
  }

  // Axis titles
  elements.push(
    `<text x="${(marginLeft + plotW / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="#1E293B">Nominal Kendrick Mass (NKM)</text>`,
  );
  const yLabelX = 20;
  const yLabelY = marginTop + plotH / 2;
  elements.push(
    `<text x="${yLabelX}" y="${yLabelY.toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="#1E293B" transform="rotate(-90 ${yLabelX} ${yLabelY.toFixed(1)})">KMD (ppt)</text>`,
  );

  // Unassigned / background peaks
  for (const pt of analysis.unassignedPoints) {
    const cx = mapX(pt.nkm);
    const cy = mapY(pt.kmdPpt);
    const r = Math.max(2.6, mapR(pt.relativeIntensity) * 0.75);
    const tip = `Unassigned | m/z ${pt.mz.toFixed(4)} | NKM ${pt.nkm} | KMD ${pt.kmdPpt.toFixed(2)} ppt`;
    elements.push(
      `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="#94A3B8" fill-opacity="0.45" stroke="#64748B" stroke-width="0.7" data-series="unassigned"><title>${escapeXml(tip)}</title></circle>`,
    );
  }

  // Clustered homologous oligomer series
  analysis.series.forEach((ser, sIdx) => {
    const color = SERIES_PALETTE[sIdx % SERIES_PALETTE.length]!;
    if (showTrendlines && ser.members.length >= 2) {
      const polyPoints = ser.members
        .map((m) => `${mapX(m.nkm).toFixed(2)},${mapY(m.kmdPpt).toFixed(2)}`)
        .join(' ');
      elements.push(
        `<polyline points="${polyPoints}" fill="none" stroke="${color}" stroke-width="1.5" stroke-dasharray="5 3" stroke-opacity="0.75" data-series-line="${escapeXml(ser.seriesId)}" />`,
      );
    }

    for (const m of ser.members) {
      const cx = mapX(m.nkm);
      const cy = mapY(m.kmdPpt);
      const r = mapR(m.relativeIntensity);
      const tip = `${ser.seriesId} (n=${m.degreeOfPolymerization}) | m/z ${m.mz.toFixed(4)} | NKM ${m.nkm} | KMD ${m.kmdPpt.toFixed(2)} ppt | EndGroup ${ser.endGroupMass.toFixed(4)} Da`;
      elements.push(
        `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${color}" fill-opacity="0.78" stroke="${color}" stroke-width="1.2" data-series="${escapeXml(ser.seriesId)}" data-n="${m.degreeOfPolymerization}"><title>${escapeXml(tip)}</title></circle>`,
      );
    }
  });

  // Series legend
  if (showLegend && analysis.series.length > 0) {
    const legX = marginLeft + plotW + 14;
    let legY = marginTop + 14;
    elements.push(
      `<text x="${legX}" y="${legY}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#0F172A">Homologous Series</text>`,
    );
    legY += 18;

    const maxLegendItems = Math.min(analysis.series.length, 7);
    for (let i = 0; i < maxLegendItems; i += 1) {
      const ser = analysis.series[i]!;
      const color = SERIES_PALETTE[i % SERIES_PALETTE.length]!;
      elements.push(
        `<circle cx="${legX + 6}" cy="${legY - 4}" r="4.5" fill="${color}" fill-opacity="0.85" />`,
      );
      const line1 = `${ser.seriesId}: n=${ser.minDegreeOfPolymerization}..${ser.maxDegreeOfPolymerization} (${ser.memberCount})`;
      const line2 = `KMD ${ser.meanKmdPpt.toFixed(1)} ppt | EG ${ser.endGroupMass.toFixed(2)} Da`;
      elements.push(
        `<text x="${legX + 16}" y="${legY}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#1E293B">${escapeXml(line1)}</text>`,
      );
      elements.push(
        `<text x="${legX + 16}" y="${legY + 13}" font-family="system-ui, sans-serif" font-size="9.5" fill="#475569">${escapeXml(line2)}</text>`,
      );
      legY += 32;
    }

    if (analysis.unassignedPoints.length > 0) {
      elements.push(
        `<circle cx="${legX + 6}" cy="${legY - 4}" r="4" fill="#94A3B8" fill-opacity="0.55" stroke="#64748B" stroke-width="0.7" />`,
      );
      elements.push(
        `<text x="${legX + 16}" y="${legY}" font-family="system-ui, sans-serif" font-size="10" fill="#64748B">Unassigned (${analysis.unassignedPoints.length})</text>`,
      );
    }
  }

  elements.push('</svg>');
  return elements.join('\n');
}
