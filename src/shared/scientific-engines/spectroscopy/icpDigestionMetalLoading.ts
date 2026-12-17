/**
 * ICP-OES / ICP-MS Catalyst Metal Loading & Leaching Mass-Balance Engine
 *
 * Deterministically converts digested catalyst mass (mg), volumetric flask make-up
 * volume (mL), multi-step serial dilution factors, matrix/procedural blank readings,
 * internal standard drift ratios, and measured ppm/ppb/ppt concentrations into:
 *   - Exact dry-basis and as-received metal weight percent (wt%)
 *   - Molar metal site density (mmol/g and umol/g)
 *   - Multi-metallic atomic fractions, M1:M2 atomic stoichiometry, and small-integer ratios
 *   - Post-reaction filtrate % metal leached (direct dilution or aliquot evaporation/re-digestion)
 *   - Predicted dealloyed spent stoichiometry and 3-way fresh/filtrate/spent mass-balance closure
 */

export type IcpConcentrationUnit =
  | "ppm"
  | "mg/L"
  | "ug/mL"
  | "ppb"
  | "ug/L"
  | "ng/mL"
  | "ppt"
  | "ng/L"
  | "pg/mL";

export interface SerialDilutionStep {
  /** Pipetted aliquot volume in mL (must be > 0). */
  aliquotMl: number;
  /** Final diluted make-up volume in mL (must be >= aliquotMl). */
  finalVolumeMl: number;
}

export interface InternalStandardCorrection {
  /** Internal standard intensity/concentration in calibration reference (must be > 0). */
  referenceSignal: number;
  /** Internal standard intensity/concentration in measured sample (must be > 0). */
  sampleSignal: number;
}

export interface IcpAnalyteMeasurementInput {
  /** Element symbol, e.g. "Pd", "Pt", "Ru", "Cu", "Co", "Fe", "Ni". */
  element: string;
  /** Optional custom atomic weight in g/mol (e.g. isotopically enriched ICP-MS spike). */
  atomicMassGPerMol?: number;
  /** Single measured ICP concentration reading (required unless replicateReadings is non-empty). */
  measuredReading?: number;
  /** Optional replicate ICP concentration readings to compute mean, SD, and %RSD. */
  replicateReadings?: ReadonlyArray<number>;
  /** Concentration unit of measured reading(s) (default: "ppm"). */
  unit?: IcpConcentrationUnit;
  /** Matrix acid or procedural blank reading (default: 0). */
  blankReading?: number;
  /** Concentration unit of blankReading (defaults to `unit`). */
  blankUnit?: IcpConcentrationUnit;
  /**
   * Blank subtraction stage:
   * - "instrument_diluted" (default): blank is aspirated at the instrument in the diluted matrix,
   *   so net diluted concentration = (measured - blank), then scaled by total dilution factor.
   * - "procedural_flask": blank represents a procedural digestion blank scaled by `blankDilutionFactor`
   *   (default 1) and subtracted at the primary digestion volumetric flask level.
   */
  blankBasis?: "instrument_diluted" | "procedural_flask";
  /** Dilution factor applied to procedural blank when blankBasis === "procedural_flask" (default: 1). */
  blankDilutionFactor?: number;
  /** Analyte-specific dilution factor >= 1 (multiplied with sample-level dilution, default: 1). */
  dilutionFactor?: number;
  /** Analyte-specific serial dilution steps (multiplied with sample-level dilution). */
  serialDilutions?: ReadonlyArray<SerialDilutionStep>;
  /** Optional on-line internal standard matrix/transport drift correction (Y, In, Rh, Sc, Lu). */
  internalStandard?: InternalStandardCorrection;
  /** Optional instrument Limit of Quantification (LOQ) in `unit` for QC flagging. */
  instrumentLoq?: number;
  /** Optional target/nominal synthesis metal loading in wt% for incorporation efficiency calculation. */
  nominalWtPercent?: number;
}

export interface IcpDigestionInput {
  /** Mass of catalyst weighed into digestion vessel in mg (must be > 0). */
  digestedCatalystMassMg: number;
  /** Volumetric flask make-up volume of digested solution in mL (must be > 0). */
  volumetricFlaskVolumeMl: number;
  /** Optional moisture/volatiles loss in wt% (0 <= moistureLossPercent < 100) for dry-basis loading (default: 0). */
  moistureLossPercent?: number;
  /** Shared sample-level dilution factor >= 1 applied prior to ICP analysis (default: 1). */
  dilutionFactor?: number;
  /** Shared sample-level serial dilution steps applied prior to ICP analysis. */
  serialDilutions?: ReadonlyArray<SerialDilutionStep>;
  /** Measured metal channels (1 or more distinct elements). */
  analytes: ReadonlyArray<IcpAnalyteMeasurementInput>;
}

export interface SingleMetalLoadingInput extends IcpAnalyteMeasurementInput {
  /** Mass of catalyst weighed into digestion vessel in mg (must be > 0). */
  digestedCatalystMassMg: number;
  /** Volumetric flask make-up volume of digested solution in mL (must be > 0). */
  volumetricFlaskVolumeMl: number;
  /** Optional moisture/volatiles loss in wt% (0 <= moistureLossPercent < 100, default: 0). */
  moistureLossPercent?: number;
}

export interface IcpAnalyteLoadingResult {
  element: string;
  atomicMassGPerMol: number;
  unit: IcpConcentrationUnit;
  meanMeasuredReading: number;
  readingStdDev: number | null;
  readingRsdPercent: number | null;
  internalStandardFactor: number;
  correctedMeasuredMgPerL: number;
  blankMgPerL: number;
  totalDilutionFactor: number;
  rawBlankSubtractedFlaskMgPerL: number;
  flaskConcentrationMgPerL: number;
  digestedMetalMassMg: number;
  digestedMetalMassUg: number;
  digestedMetalMicromoles: number;
  /** Exact dry-basis metal loading in wt% (g metal / 100 g dry catalyst). */
  wtPercent: number;
  /** Propagated replicate standard deviation in wt%, or null if single reading. */
  wtPercentStdDev: number | null;
  /** Metal loading on as-weighed (wet) catalyst mass basis in wt%. */
  asReceivedWtPercent: number;
  /** Molar metal density on dry catalyst in mmol / g_cat. */
  molarLoadingMmolPerG: number;
  /** Molar metal density on dry catalyst in umol / g_cat. */
  molarLoadingUmolPerG: number;
  /** Atomic fraction among all measured metals in the sample (0..1). */
  atomicFraction: number;
  /** Atomic percentage among all measured metals in the sample (0..100 at%). */
  atomicPercent: number;
  /** Mass fraction among all measured metals in the sample (0..1). */
  metalMassFraction: number;
  /** Synthesis incorporation efficiency (wtPercent / nominalWtPercent * 100), if nominalWtPercent > 0. */
  incorporationEfficiencyPercent: number | null;
  isBelowBlank: boolean;
  isBelowLoq: boolean;
}

export interface IntegerStoichiometryApprox {
  m1Count: number;
  m2Count: number;
  relativeErrorPercent: number;
  label: string;
}

export interface PairwiseAtomicRatio {
  m1Element: string;
  m2Element: string;
  /** Exact molar ratio n(M1) / n(M2), or null if n(M2) === 0. */
  m1ToM2Ratio: number | null;
  /** Exact molar ratio n(M2) / n(M1), or null if n(M1) === 0. */
  m2ToM1Ratio: number | null;
  /** Atomic percentage of M1 within the binary {M1, M2} pair (0..100). */
  m1BinaryAtomicPercent: number;
  /** Atomic percentage of M2 within the binary {M1, M2} pair (0..100). */
  m2BinaryAtomicPercent: number;
  /** Coprime small-integer stoichiometric approximation (1..12) if within 10% relative error. */
  integerApprox: IntegerStoichiometryApprox | null;
  /** Formatted stoichiometry normalized to M1 = 1 (e.g. "Pt:Co = 1:0.333"). */
  formattedM1Normalized: string;
}

export interface AtomicStoichiometrySummary {
  /** Molar coefficients normalized so the first listed metal M1 equals 1.0 (when n(M1) > 0). */
  normalizedToFirstMetal: Record<string, number>;
  /** Molar coefficients normalized so the lowest-abundance positive metal equals 1.0. */
  normalizedToSmallestMetal: Record<string, number>;
  /** Atomic fractions summing to 1.0 across all positive-loading metals. */
  atomicFractions: Record<string, number>;
  /** Primary M1:M2 atomic stoichiometry for the first two metals when >= 2 metals are present. */
  primaryM1M2: PairwiseAtomicRatio | null;
  /** Pairwise atomic stoichiometry for all ordered pairs (Mi, Mj) with i < j. */
  allPairs: PairwiseAtomicRatio[];
  /** Empirical metallic formula from atomic fractions, e.g. "Pt0.750Co0.250". */
  empiricalAtomicFormula: string;
  /** Stoichiometric formula normalized to M1 = 1, e.g. "Pt1.000Co0.333". */
  m1NormalizedFormula: string;
}

export interface IcpDigestionResult {
  weighedCatalystMassMg: number;
  dryCatalystMassMg: number;
  moistureLossPercent: number;
  volumetricFlaskVolumeMl: number;
  sampleDilutionFactor: number;
  totalMetalWtPercent: number;
  totalMetalMolarLoadingMmolPerG: number;
  analytes: IcpAnalyteLoadingResult[];
  stoichiometry: AtomicStoichiometrySummary;
  warnings: string[];
}

export interface FiltrateAnalyteLeachingInput {
  element: string;
  atomicMassGPerMol?: number;
  /** Fresh catalyst dry-basis loading in wt% (overrides freshDigestion lookup if provided). */
  freshCatalystWtPercent?: number;
  measuredReading?: number;
  replicateReadings?: ReadonlyArray<number>;
  unit?: IcpConcentrationUnit;
  blankReading?: number;
  blankUnit?: IcpConcentrationUnit;
  dilutionFactor?: number;
  serialDilutions?: ReadonlyArray<SerialDilutionStep>;
  /**
   * Optional filtrate aliquot volume (mL) evaporated and acid-redigested into `redigestionFlaskVolumeMl`.
   * If omitted while `redigestionFlaskVolumeMl` is specified, defaults to `totalFiltrateVolumeMl`.
   */
  filtrateAliquotMl?: number;
  /**
   * Optional volumetric flask volume (mL) after evaporating a filtrate aliquot and redissolving in acid.
   */
  redigestionFlaskVolumeMl?: number;
  internalStandard?: InternalStandardCorrection;
  instrumentLoq?: number;
}

export interface SpentCatalystRecoveryInput {
  /** Dry mass of recovered spent catalyst in mg (defaults to reactor dry catalyst mass minus leached metals). */
  recoveredDryCatalystMassMg?: number;
  /** Direct measured spent catalyst wt% by element symbol. */
  measuredWtPercentByElement?: Readonly<Record<string, number>>;
  /** Or full ICP digestion input/result for the recovered spent catalyst. */
  digestion?: IcpDigestionInput | IcpDigestionResult;
}

export interface FiltrateLeachingInput {
  /** Mass of catalyst charged into the catalytic reaction in mg (must be > 0). */
  catalystMassInReactorMg: number;
  /** Optional moisture content of catalyst charged to reactor in wt% (default: 0). */
  catalystMoistureLossPercent?: number;
  /** Total post-reaction liquid filtrate volume in mL (must be > 0). */
  totalFiltrateVolumeMl: number;
  /** Optional fresh catalyst digestion input or result supplying fresh wt% values. */
  freshDigestion?: IcpDigestionInput | IcpDigestionResult;
  /** Shared dilution factor >= 1 applied to filtrate samples (default: 1). */
  dilutionFactor?: number;
  /** Shared serial dilution steps applied to filtrate samples. */
  serialDilutions?: ReadonlyArray<SerialDilutionStep>;
  /** Filtrate ICP measurements per metal analyte. */
  analytes: ReadonlyArray<FiltrateAnalyteLeachingInput>;
  /** Optional isolated/crude organic product mass in mg to estimate residual metal ppm (w/w) in product. */
  isolatedProductMassMg?: number;
  /** Optional recovered spent catalyst ICP data to audit 3-way solid-liquid mass-balance closure. */
  spentCatalyst?: SpentCatalystRecoveryInput;
}

export interface FiltrateAnalyteLeachingResult {
  element: string;
  atomicMassGPerMol: number;
  freshCatalystWtPercent: number;
  initialMetalMassMg: number;
  initialMetalMassUg: number;
  initialMetalMicromoles: number;
  totalDilutionFactor: number;
  workupVolumeFactor: number;
  undilutedFiltrateMgPerL: number;
  undilutedFiltrateUgPerL: number;
  leachedMetalMassMg: number;
  leachedMetalMassUg: number;
  leachedMetalMicromoles: number;
  /** Percentage of initial reactor metal inventory leached into the filtrate (0..100+%), or null if initialMetalMassMg === 0. */
  percentMetalLeached: number | null;
  /** Percentage of initial metal retained on solid phase (100 - percentMetalLeached, clamped >= 0), or null. */
  percentMetalRetainedEstimate: number | null;
  /** Predicted residual metal wt% on spent catalyst after accounting for leached metal mass. */
  predictedSpentCatalystWtPercent: number;
  /** Maximum residual metal contamination in product in ppm (ug metal / g product), if isolatedProductMassMg provided. */
  maxProductContaminationPpm: number | null;
  /** Measured spent catalyst wt% if spentCatalyst data was provided for this element. */
  measuredSpentWtPercent: number | null;
  /** Measured metal mass retained on recovered spent catalyst in mg, if spentCatalyst data was provided. */
  measuredSpentMetalMassMg: number | null;
  /** Three-way mass-balance closure: (spentMetal + filtrateMetal) / initialMetal * 100%. */
  massBalanceClosurePercent: number | null;
  isBelowBlank: boolean;
  isBelowLoq: boolean;
}

export interface FiltrateLeachingResult {
  weighedCatalystInReactorMg: number;
  dryCatalystInReactorMg: number;
  totalFiltrateVolumeMl: number;
  totalInitialMetalMassMg: number;
  totalLeachedMetalMassMg: number;
  overallPercentTotalMetalLeached: number | null;
  analytes: FiltrateAnalyteLeachingResult[];
  /** Predicted atomic stoichiometry of residual solid catalyst based on (n_initial - n_leached). */
  predictedResidualStoichiometry: AtomicStoichiometrySummary;
  warnings: string[];
}

export interface CatalystIcpMassBalanceInput {
  freshDigestion: IcpDigestionInput;
  catalystMassInReactorMg: number;
  catalystMoistureLossPercent?: number;
  totalFiltrateVolumeMl: number;
  filtrateDilutionFactor?: number;
  filtrateSerialDilutions?: ReadonlyArray<SerialDilutionStep>;
  filtrateAnalytes: ReadonlyArray<FiltrateAnalyteLeachingInput>;
  isolatedProductMassMg?: number;
  spentCatalyst?: SpentCatalystRecoveryInput;
}

export interface CatalystIcpMassBalanceResult {
  freshLoading: IcpDigestionResult;
  leaching: FiltrateLeachingResult;
  warnings: string[];
}

/**
 * Curated IUPAC standard atomic weights (g/mol) for catalytic, transition,
 * noble, lanthanide, alkali/alkaline-earth promoter, and support elements.
 */
export const IUPAC_ATOMIC_MASSES: Readonly<Record<string, number>> = {
  Li: 6.94,
  Be: 9.01218,
  B: 10.81,
  Na: 22.98977,
  Mg: 24.305,
  Al: 26.98154,
  Si: 28.085,
  P: 30.97376,
  S: 32.06,
  K: 39.0983,
  Ca: 40.078,
  Sc: 44.95591,
  Ti: 47.867,
  V: 50.9415,
  Cr: 51.9961,
  Mn: 54.93804,
  Fe: 55.845,
  Co: 58.93319,
  Ni: 58.6934,
  Cu: 63.546,
  Zn: 65.38,
  Ga: 69.723,
  Ge: 72.63,
  As: 74.92159,
  Se: 78.971,
  Rb: 85.4678,
  Sr: 87.62,
  Y: 88.90584,
  Zr: 91.224,
  Nb: 92.90637,
  Mo: 95.95,
  Ru: 101.07,
  Rh: 102.9055,
  Pd: 106.42,
  Ag: 107.8682,
  Cd: 112.414,
  In: 114.818,
  Sn: 118.71,
  Sb: 121.76,
  Te: 127.6,
  Cs: 132.90545,
  Ba: 137.327,
  La: 138.90547,
  Ce: 140.116,
  Pr: 140.90766,
  Nd: 144.242,
  Sm: 150.36,
  Eu: 151.964,
  Gd: 157.25,
  Tb: 158.92535,
  Dy: 162.5,
  Ho: 164.93033,
  Er: 167.259,
  Tm: 168.93422,
  Yb: 173.045,
  Lu: 174.9668,
  Hf: 178.486,
  Ta: 180.94788,
  W: 183.84,
  Re: 186.207,
  Os: 190.23,
  Ir: 192.217,
  Pt: 195.084,
  Au: 196.96657,
  Hg: 200.592,
  Tl: 204.38,
  Pb: 207.2,
  Bi: 208.9804,
  Th: 232.0377,
  U: 238.02891,
};

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite number > 0 (received ${String(value)}).`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite number >= 0 (received ${String(value)}).`);
  }
}

/**
 * Normalizes an element symbol to standard IUPAC Title Case (e.g. "pd" -> "Pd", "PT" -> "Pt").
 */
export function normalizeElementSymbol(symbol: string): string {
  const trimmed = symbol.trim();
  if (!/^[A-Za-z]{1,3}$/.test(trimmed)) {
    throw new RangeError(`Invalid chemical element symbol "${symbol}".`);
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

/**
 * Resolves the atomic weight (g/mol) for an element symbol, allowing custom isotopic overrides.
 */
export function resolveAtomicMass(
  symbol: string,
  overrideAtomicMassGPerMol?: number,
): number {
  const normalized = normalizeElementSymbol(symbol);
  if (overrideAtomicMassGPerMol !== undefined) {
    assertPositiveFinite(overrideAtomicMassGPerMol, `atomicMassGPerMol for ${normalized}`);
    return overrideAtomicMassGPerMol;
  }
  const mass = IUPAC_ATOMIC_MASSES[normalized];
  if (mass === undefined) {
    throw new RangeError(
      `Unknown atomic mass for element "${normalized}"; provide atomicMassGPerMol explicitly.`,
    );
  }
  return mass;
}

/**
 * Converts volumetric ICP concentration readings (ppm, ppb, ppt and SI equivalents) to mg/L (ug/mL).
 */
export function concentrationToMgPerL(
  value: number,
  unit: IcpConcentrationUnit = "ppm",
): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Concentration reading must be finite (received ${String(value)}).`);
  }
  switch (unit) {
    case "ppm":
    case "mg/L":
    case "ug/mL":
      return value;
    case "ppb":
    case "ug/L":
    case "ng/mL":
      return value * 1e-3;
    case "ppt":
    case "ng/L":
    case "pg/mL":
      return value * 1e-6;
  }
}

/**
 * Computes the cumulative dilution factor from a base dilution factor and an ordered chain of
 * volumetric pipetting steps (V_final / V_aliquot).
 */
export function computeSerialDilutionFactor(
  steps?: ReadonlyArray<SerialDilutionStep>,
  baseDilutionFactor = 1,
): number {
  if (!Number.isFinite(baseDilutionFactor) || baseDilutionFactor < 1) {
    throw new RangeError(
      `dilutionFactor must be a finite number >= 1 (received ${String(baseDilutionFactor)}).`,
    );
  }
  let factor = baseDilutionFactor;
  if (steps) {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      assertPositiveFinite(step.aliquotMl, `serialDilutions[${i}].aliquotMl`);
      assertPositiveFinite(step.finalVolumeMl, `serialDilutions[${i}].finalVolumeMl`);
      if (step.finalVolumeMl < step.aliquotMl) {
        throw new RangeError(
          `serialDilutions[${i}].finalVolumeMl (${step.finalVolumeMl}) cannot be smaller than aliquotMl (${step.aliquotMl}).`,
        );
      }
      factor *= step.finalVolumeMl / step.aliquotMl;
    }
  }
  return factor;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function approximateSmallIntegerRatio(
  ratio: number,
  maxInteger = 12,
  maxRelativeErrorPercent = 10,
): IntegerStoichiometryApprox | null {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return null;
  }
  let bestP = 1;
  let bestQ = 1;
  let bestRelErr = Infinity;

  for (let p = 1; p <= maxInteger; p++) {
    for (let q = 1; q <= maxInteger; q++) {
      if (gcd(p, q) !== 1) continue;
      const candidate = p / q;
      const relErr = (Math.abs(candidate - ratio) / ratio) * 100;
      if (
        relErr < bestRelErr - 1e-12 ||
        (Math.abs(relErr - bestRelErr) <= 1e-12 && p + q < bestP + bestQ)
      ) {
        bestRelErr = relErr;
        bestP = p;
        bestQ = q;
      }
    }
  }

  if (bestRelErr > maxRelativeErrorPercent) {
    return null;
  }
  return {
    m1Count: bestP,
    m2Count: bestQ,
    relativeErrorPercent: bestRelErr,
    label: `${bestP}:${bestQ}`,
  };
}

interface ReadingStats {
  mean: number;
  stdDev: number | null;
  rsdPercent: number | null;
}

function summarizeReadings(
  element: string,
  measuredReading?: number,
  replicateReadings?: ReadonlyArray<number>,
): ReadingStats {
  if (replicateReadings && replicateReadings.length > 0) {
    for (let i = 0; i < replicateReadings.length; i++) {
      assertNonNegativeFinite(
        replicateReadings[i],
        `replicateReadings[${i}] for ${element}`,
      );
    }
    const n = replicateReadings.length;
    let sum = 0;
    for (const val of replicateReadings) {
      sum += val;
    }
    const mean = sum / n;
    if (n < 2) {
      return { mean, stdDev: null, rsdPercent: null };
    }
    let sqDiffSum = 0;
    for (const val of replicateReadings) {
      const d = val - mean;
      sqDiffSum += d * d;
    }
    const stdDev = Math.sqrt(sqDiffSum / (n - 1));
    const rsdPercent = mean > 0 ? (stdDev / mean) * 100 : 0;
    return { mean, stdDev, rsdPercent };
  }

  if (measuredReading === undefined) {
    throw new RangeError(
      `Either measuredReading or non-empty replicateReadings must be provided for ${element}.`,
    );
  }
  assertNonNegativeFinite(measuredReading, `measuredReading for ${element}`);
  return { mean: measuredReading, stdDev: null, rsdPercent: null };
}

function resolveInternalStandardFactor(
  element: string,
  internalStandard: InternalStandardCorrection | undefined,
  warnings: string[],
): number {
  if (!internalStandard) {
    return 1;
  }
  assertPositiveFinite(
    internalStandard.referenceSignal,
    `internalStandard.referenceSignal for ${element}`,
  );
  assertPositiveFinite(
    internalStandard.sampleSignal,
    `internalStandard.sampleSignal for ${element}`,
  );
  const recoveryPercent =
    (internalStandard.sampleSignal / internalStandard.referenceSignal) * 100;
  if (recoveryPercent < 70 || recoveryPercent > 130) {
    warnings.push(
      `${element}: Internal standard recovery (${recoveryPercent.toFixed(1)}%) is outside the 70%-130% QC window; check matrix suppression or viscosity drift.`,
    );
  }
  return internalStandard.referenceSignal / internalStandard.sampleSignal;
}

function buildStoichiometrySummary(
  entries: ReadonlyArray<{ element: string; micromoles: number }>,
): AtomicStoichiometrySummary {
  const totalMicromoles = entries.reduce((acc, item) => acc + item.micromoles, 0);
  const positiveMicromoles = entries
    .map((item) => item.micromoles)
    .filter((n) => n > 0);
  const minPositive =
    positiveMicromoles.length > 0 ? Math.min(...positiveMicromoles) : 0;
  const firstMicromoles = entries.length > 0 ? entries[0].micromoles : 0;

  const normalizedToFirstMetal: Record<string, number> = {};
  const normalizedToSmallestMetal: Record<string, number> = {};
  const atomicFractions: Record<string, number> = {};

  for (const item of entries) {
    const frac = totalMicromoles > 0 ? item.micromoles / totalMicromoles : 0;
    atomicFractions[item.element] = frac;
    normalizedToFirstMetal[item.element] =
      firstMicromoles > 0 ? item.micromoles / firstMicromoles : 0;
    normalizedToSmallestMetal[item.element] =
      minPositive > 0 ? item.micromoles / minPositive : 0;
  }

  const allPairs: PairwiseAtomicRatio[] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const m1 = entries[i];
      const m2 = entries[j];
      const pairSum = m1.micromoles + m2.micromoles;
      const m1ToM2Ratio = m2.micromoles > 0 ? m1.micromoles / m2.micromoles : null;
      const m2ToM1Ratio = m1.micromoles > 0 ? m2.micromoles / m1.micromoles : null;
      const m1BinaryAtomicPercent = pairSum > 0 ? (m1.micromoles / pairSum) * 100 : 0;
      const m2BinaryAtomicPercent = pairSum > 0 ? (m2.micromoles / pairSum) * 100 : 0;
      const integerApprox =
        m1ToM2Ratio !== null ? approximateSmallIntegerRatio(m1ToM2Ratio) : null;
      const formattedM1Normalized =
        m2ToM1Ratio !== null
          ? `${m1.element}:${m2.element} = 1:${m2ToM1Ratio.toFixed(3)}`
          : m1.micromoles === 0 && m2.micromoles > 0
            ? `${m1.element}:${m2.element} = 0:1`
            : `${m1.element}:${m2.element} = 0:0`;

      allPairs.push({
        m1Element: m1.element,
        m2Element: m2.element,
        m1ToM2Ratio,
        m2ToM1Ratio,
        m1BinaryAtomicPercent,
        m2BinaryAtomicPercent,
        integerApprox,
        formattedM1Normalized,
      });
    }
  }

  const empiricalAtomicFormula =
    totalMicromoles > 0
      ? entries
          .filter((item) => item.micromoles > 0)
          .map((item) => `${item.element}${atomicFractions[item.element].toFixed(3)}`)
          .join("")
      : "";

  const m1NormalizedFormula =
    firstMicromoles > 0
      ? entries
          .filter((item) => item.micromoles > 0)
          .map(
            (item) =>
              `${item.element}${normalizedToFirstMetal[item.element].toFixed(3)}`,
          )
          .join("")
      : empiricalAtomicFormula;

  return {
    normalizedToFirstMetal,
    normalizedToSmallestMetal,
    atomicFractions,
    primaryM1M2: allPairs.length > 0 ? allPairs[0] : null,
    allPairs,
    empiricalAtomicFormula,
    m1NormalizedFormula,
  };
}

/**
 * Analyzes digested catalyst ICP-OES / ICP-MS measurements to compute exact dry-basis
 * and as-received wt% metal loadings, molar site densities (mmol/g, umol/g), and
 * multi-metallic atomic M1:M2 stoichiometry.
 */
export function analyzeCatalystDigestion(input: IcpDigestionInput): IcpDigestionResult {
  assertPositiveFinite(input.digestedCatalystMassMg, "digestedCatalystMassMg");
  assertPositiveFinite(input.volumetricFlaskVolumeMl, "volumetricFlaskVolumeMl");

  const moistureLossPercent = input.moistureLossPercent ?? 0;
  if (!Number.isFinite(moistureLossPercent) || moistureLossPercent < 0 || moistureLossPercent >= 100) {
    throw new RangeError(
      `moistureLossPercent must satisfy 0 <= moistureLossPercent < 100 (received ${String(moistureLossPercent)}).`,
    );
  }
  if (input.analytes.length === 0) {
    throw new RangeError("At least one analyte measurement must be provided in analytes.");
  }

  const dryCatalystMassMg =
    input.digestedCatalystMassMg * (1 - moistureLossPercent / 100);
  const sampleDilutionFactor = computeSerialDilutionFactor(
    input.serialDilutions,
    input.dilutionFactor ?? 1,
  );

  const warnings: string[] = [];
  const seenElements = new Set<string>();

  interface IntermediateAnalyte {
    element: string;
    atomicMassGPerMol: number;
    unit: IcpConcentrationUnit;
    stats: ReadingStats;
    internalStandardFactor: number;
    correctedMeasuredMgPerL: number;
    blankMgPerL: number;
    totalDilutionFactor: number;
    rawBlankSubtractedFlaskMgPerL: number;
    flaskConcentrationMgPerL: number;
    digestedMetalMassMg: number;
    digestedMetalMassUg: number;
    digestedMetalMicromoles: number;
    wtPercent: number;
    wtPercentStdDev: number | null;
    asReceivedWtPercent: number;
    molarLoadingMmolPerG: number;
    molarLoadingUmolPerG: number;
    incorporationEfficiencyPercent: number | null;
    isBelowBlank: boolean;
    isBelowLoq: boolean;
  }

  const intermediates: IntermediateAnalyte[] = [];

  for (const analyte of input.analytes) {
    const element = normalizeElementSymbol(analyte.element);
    if (seenElements.has(element)) {
      throw new RangeError(
        `Duplicate analyte element "${element}" in digestion input; combine replicates under replicateReadings.`,
      );
    }
    seenElements.add(element);

    const atomicMassGPerMol = resolveAtomicMass(element, analyte.atomicMassGPerMol);
    const unit = analyte.unit ?? "ppm";
    const blankUnit = analyte.blankUnit ?? unit;
    const blankReading = analyte.blankReading ?? 0;
    assertNonNegativeFinite(blankReading, `blankReading for ${element}`);

    const stats = summarizeReadings(
      element,
      analyte.measuredReading,
      analyte.replicateReadings,
    );
    if (stats.rsdPercent !== null && stats.rsdPercent > 5) {
      warnings.push(
        `${element}: Replicate ICP reading %RSD (${stats.rsdPercent.toFixed(2)}%) exceeds 5.0%; inspect nebulizer stability.`,
      );
    }

    const internalStandardFactor = resolveInternalStandardFactor(
      element,
      analyte.internalStandard,
      warnings,
    );

    const analyteDilutionFactor = computeSerialDilutionFactor(
      analyte.serialDilutions,
      analyte.dilutionFactor ?? 1,
    );
    const totalDilutionFactor = sampleDilutionFactor * analyteDilutionFactor;

    const rawMeasuredMgPerL = concentrationToMgPerL(stats.mean, unit);
    const correctedMeasuredMgPerL = rawMeasuredMgPerL * internalStandardFactor;
    const blankMgPerL = concentrationToMgPerL(blankReading, blankUnit);

    const blankBasis = analyte.blankBasis ?? "instrument_diluted";
    let rawBlankSubtractedFlaskMgPerL: number;
    if (blankBasis === "procedural_flask") {
      const blankDf = analyte.blankDilutionFactor ?? 1;
      if (!Number.isFinite(blankDf) || blankDf < 1) {
        throw new RangeError(
          `blankDilutionFactor for ${element} must be >= 1 (received ${String(blankDf)}).`,
        );
      }
      rawBlankSubtractedFlaskMgPerL =
        correctedMeasuredMgPerL * totalDilutionFactor - blankMgPerL * blankDf;
    } else {
      rawBlankSubtractedFlaskMgPerL =
        (correctedMeasuredMgPerL - blankMgPerL) * totalDilutionFactor;
    }

    const isBelowBlank = rawBlankSubtractedFlaskMgPerL < 0;
    if (isBelowBlank) {
      warnings.push(
        `${element}: Blank reading exceeds sample reading; net metal concentration clamped to 0.`,
      );
    }

    let isBelowLoq = false;
    if (analyte.instrumentLoq !== undefined) {
      assertNonNegativeFinite(analyte.instrumentLoq, `instrumentLoq for ${element}`);
      const loqMgPerL = concentrationToMgPerL(analyte.instrumentLoq, unit);
      const netDilutedMgPerL = rawBlankSubtractedFlaskMgPerL / totalDilutionFactor;
      if (netDilutedMgPerL < loqMgPerL) {
        isBelowLoq = true;
        warnings.push(
          `${element}: Net instrument reading is below method LOQ (${analyte.instrumentLoq} ${unit}).`,
        );
      }
    }

    const flaskConcentrationMgPerL = Math.max(0, rawBlankSubtractedFlaskMgPerL);
    const flaskVolumeL = input.volumetricFlaskVolumeMl / 1000;
    const digestedMetalMassMg = flaskConcentrationMgPerL * flaskVolumeL;
    const digestedMetalMassUg = digestedMetalMassMg * 1000;
    const digestedMetalMicromoles = digestedMetalMassUg / atomicMassGPerMol;

    const wtPercent = (digestedMetalMassMg / dryCatalystMassMg) * 100;
    const asReceivedWtPercent =
      (digestedMetalMassMg / input.digestedCatalystMassMg) * 100;

    let wtPercentStdDev: number | null = null;
    if (stats.stdDev !== null) {
      const stdDevMgPerL =
        concentrationToMgPerL(stats.stdDev, unit) * internalStandardFactor;
      const massStdDevMg = stdDevMgPerL * totalDilutionFactor * flaskVolumeL;
      wtPercentStdDev = (massStdDevMg / dryCatalystMassMg) * 100;
    }

    const molarLoadingMmolPerG = digestedMetalMicromoles / dryCatalystMassMg;
    const molarLoadingUmolPerG = molarLoadingMmolPerG * 1000;

    let incorporationEfficiencyPercent: number | null = null;
    if (analyte.nominalWtPercent !== undefined) {
      assertPositiveFinite(analyte.nominalWtPercent, `nominalWtPercent for ${element}`);
      incorporationEfficiencyPercent = (wtPercent / analyte.nominalWtPercent) * 100;
    }

    intermediates.push({
      element,
      atomicMassGPerMol,
      unit,
      stats,
      internalStandardFactor,
      correctedMeasuredMgPerL,
      blankMgPerL,
      totalDilutionFactor,
      rawBlankSubtractedFlaskMgPerL,
      flaskConcentrationMgPerL,
      digestedMetalMassMg,
      digestedMetalMassUg,
      digestedMetalMicromoles,
      wtPercent,
      wtPercentStdDev,
      asReceivedWtPercent,
      molarLoadingMmolPerG,
      molarLoadingUmolPerG,
      incorporationEfficiencyPercent,
      isBelowBlank,
      isBelowLoq,
    });
  }

  const totalDigestedMetalMassMg = intermediates.reduce(
    (sum, item) => sum + item.digestedMetalMassMg,
    0,
  );
  const totalMicromoles = intermediates.reduce(
    (sum, item) => sum + item.digestedMetalMicromoles,
    0,
  );
  const totalMetalWtPercent = intermediates.reduce(
    (sum, item) => sum + item.wtPercent,
    0,
  );
  const totalMetalMolarLoadingMmolPerG = intermediates.reduce(
    (sum, item) => sum + item.molarLoadingMmolPerG,
    0,
  );

  if (totalMetalWtPercent > 100.5) {
    warnings.push(
      `Total measured metal loading (${totalMetalWtPercent.toFixed(2)} wt%) exceeds 100 wt%; verify dilution factor, flask volume, or calibration units.`,
    );
  }

  const analytes: IcpAnalyteLoadingResult[] = intermediates.map((item) => {
    const atomicFraction =
      totalMicromoles > 0 ? item.digestedMetalMicromoles / totalMicromoles : 0;
    const metalMassFraction =
      totalDigestedMetalMassMg > 0
        ? item.digestedMetalMassMg / totalDigestedMetalMassMg
        : 0;
    return {
      element: item.element,
      atomicMassGPerMol: item.atomicMassGPerMol,
      unit: item.unit,
      meanMeasuredReading: item.stats.mean,
      readingStdDev: item.stats.stdDev,
      readingRsdPercent: item.stats.rsdPercent,
      internalStandardFactor: item.internalStandardFactor,
      correctedMeasuredMgPerL: item.correctedMeasuredMgPerL,
      blankMgPerL: item.blankMgPerL,
      totalDilutionFactor: item.totalDilutionFactor,
      rawBlankSubtractedFlaskMgPerL: item.rawBlankSubtractedFlaskMgPerL,
      flaskConcentrationMgPerL: item.flaskConcentrationMgPerL,
      digestedMetalMassMg: item.digestedMetalMassMg,
      digestedMetalMassUg: item.digestedMetalMassUg,
      digestedMetalMicromoles: item.digestedMetalMicromoles,
      wtPercent: item.wtPercent,
      wtPercentStdDev: item.wtPercentStdDev,
      asReceivedWtPercent: item.asReceivedWtPercent,
      molarLoadingMmolPerG: item.molarLoadingMmolPerG,
      molarLoadingUmolPerG: item.molarLoadingUmolPerG,
      atomicFraction,
      atomicPercent: atomicFraction * 100,
      metalMassFraction,
      incorporationEfficiencyPercent: item.incorporationEfficiencyPercent,
      isBelowBlank: item.isBelowBlank,
      isBelowLoq: item.isBelowLoq,
    };
  });

  const stoichiometry = buildStoichiometrySummary(
    analytes.map((a) => ({
      element: a.element,
      micromoles: a.digestedMetalMicromoles,
    })),
  );

  return {
    weighedCatalystMassMg: input.digestedCatalystMassMg,
    dryCatalystMassMg,
    moistureLossPercent,
    volumetricFlaskVolumeMl: input.volumetricFlaskVolumeMl,
    sampleDilutionFactor,
    totalMetalWtPercent,
    totalMetalMolarLoadingMmolPerG,
    analytes,
    stoichiometry,
    warnings,
  };
}

/**
 * Convenience single-metal ICP digestion loading calculator returning the analyte loading record directly.
 */
export function calculateSingleMetalLoading(
  params: SingleMetalLoadingInput,
): IcpAnalyteLoadingResult {
  const {
    digestedCatalystMassMg,
    volumetricFlaskVolumeMl,
    moistureLossPercent,
    ...analyte
  } = params;
  const result = analyzeCatalystDigestion({
    digestedCatalystMassMg,
    volumetricFlaskVolumeMl,
    moistureLossPercent,
    analytes: [analyte],
  });
  return result.analytes[0];
}

function isDigestionResult(
  value: IcpDigestionInput | IcpDigestionResult,
): value is IcpDigestionResult {
  return "stoichiometry" in value;
}

/**
 * Evaluates post-reaction filtrate ICP-OES / ICP-MS readings to quantify exact % metal leached,
 * leached mass (mg / ug / umol), product residual metal contamination (ppm w/w), dealloyed
 * residual solid stoichiometry, and optional 3-way fresh/filtrate/spent mass-balance closure.
 */
export function evaluateFiltrateLeaching(
  input: FiltrateLeachingInput,
): FiltrateLeachingResult {
  assertPositiveFinite(input.catalystMassInReactorMg, "catalystMassInReactorMg");
  assertPositiveFinite(input.totalFiltrateVolumeMl, "totalFiltrateVolumeMl");
  if (input.analytes.length === 0) {
    throw new RangeError("At least one filtrate analyte measurement must be provided.");
  }
  if (input.isolatedProductMassMg !== undefined) {
    assertPositiveFinite(input.isolatedProductMassMg, "isolatedProductMassMg");
  }

  const moistureLossPercent = input.catalystMoistureLossPercent ?? 0;
  if (!Number.isFinite(moistureLossPercent) || moistureLossPercent < 0 || moistureLossPercent >= 100) {
    throw new RangeError(
      `catalystMoistureLossPercent must satisfy 0 <= value < 100 (received ${String(moistureLossPercent)}).`,
    );
  }
  const dryCatalystInReactorMg =
    input.catalystMassInReactorMg * (1 - moistureLossPercent / 100);

  const warnings: string[] = [];

  const freshWtByElement = new Map<string, number>();
  if (input.freshDigestion) {
    const freshRes = isDigestionResult(input.freshDigestion)
      ? input.freshDigestion
      : analyzeCatalystDigestion(input.freshDigestion);
    for (const a of freshRes.analytes) {
      freshWtByElement.set(a.element, a.wtPercent);
    }
  }

  const spentWtByElement = new Map<string, number>();
  if (input.spentCatalyst) {
    if (input.spentCatalyst.digestion) {
      const spentRes = isDigestionResult(input.spentCatalyst.digestion)
        ? input.spentCatalyst.digestion
        : analyzeCatalystDigestion(input.spentCatalyst.digestion);
      for (const a of spentRes.analytes) {
        spentWtByElement.set(a.element, a.wtPercent);
      }
    }
    if (input.spentCatalyst.measuredWtPercentByElement) {
      for (const [rawSym, wt] of Object.entries(
        input.spentCatalyst.measuredWtPercentByElement,
      )) {
        assertNonNegativeFinite(wt, `spentCatalyst.measuredWtPercentByElement[${rawSym}]`);
        spentWtByElement.set(normalizeElementSymbol(rawSym), wt);
      }
    }
  }

  const sharedFiltrateDf = computeSerialDilutionFactor(
    input.serialDilutions,
    input.dilutionFactor ?? 1,
  );

  interface IntermediateLeach {
    element: string;
    atomicMassGPerMol: number;
    freshCatalystWtPercent: number;
    initialMetalMassMg: number;
    initialMetalMassUg: number;
    initialMetalMicromoles: number;
    totalDilutionFactor: number;
    workupVolumeFactor: number;
    undilutedFiltrateMgPerL: number;
    undilutedFiltrateUgPerL: number;
    leachedMetalMassMg: number;
    leachedMetalMassUg: number;
    leachedMetalMicromoles: number;
    percentMetalLeached: number | null;
    percentMetalRetainedEstimate: number | null;
    maxProductContaminationPpm: number | null;
    isBelowBlank: boolean;
    isBelowLoq: boolean;
  }

  const intermediates: IntermediateLeach[] = [];
  const seenElements = new Set<string>();

  for (const analyte of input.analytes) {
    const element = normalizeElementSymbol(analyte.element);
    if (seenElements.has(element)) {
      throw new RangeError(
        `Duplicate filtrate analyte element "${element}"; combine replicates under replicateReadings.`,
      );
    }
    seenElements.add(element);

    const atomicMassGPerMol = resolveAtomicMass(element, analyte.atomicMassGPerMol);
    const freshWt = analyte.freshCatalystWtPercent ?? freshWtByElement.get(element);
    if (freshWt === undefined) {
      throw new RangeError(
        `Missing freshCatalystWtPercent for "${element}"; provide freshCatalystWtPercent or freshDigestion.`,
      );
    }
    assertNonNegativeFinite(freshWt, `freshCatalystWtPercent for ${element}`);

    const unit = analyte.unit ?? "ppb";
    const blankUnit = analyte.blankUnit ?? unit;
    const blankReading = analyte.blankReading ?? 0;
    assertNonNegativeFinite(blankReading, `blankReading for ${element}`);

    const stats = summarizeReadings(
      element,
      analyte.measuredReading,
      analyte.replicateReadings,
    );
    const internalStandardFactor = resolveInternalStandardFactor(
      element,
      analyte.internalStandard,
      warnings,
    );

    const analyteDf = computeSerialDilutionFactor(
      analyte.serialDilutions,
      analyte.dilutionFactor ?? 1,
    );
    const totalDilutionFactor = sharedFiltrateDf * analyteDf;

    let workupVolumeFactor = 1;
    if (analyte.redigestionFlaskVolumeMl !== undefined) {
      assertPositiveFinite(
        analyte.redigestionFlaskVolumeMl,
        `redigestionFlaskVolumeMl for ${element}`,
      );
      const aliquotMl = analyte.filtrateAliquotMl ?? input.totalFiltrateVolumeMl;
      assertPositiveFinite(aliquotMl, `filtrateAliquotMl for ${element}`);
      if (aliquotMl > input.totalFiltrateVolumeMl + 1e-12) {
        throw new RangeError(
          `filtrateAliquotMl (${aliquotMl} mL) for ${element} cannot exceed totalFiltrateVolumeMl (${input.totalFiltrateVolumeMl} mL).`,
        );
      }
      workupVolumeFactor = analyte.redigestionFlaskVolumeMl / aliquotMl;
    } else if (analyte.filtrateAliquotMl !== undefined) {
      throw new RangeError(
        `redigestionFlaskVolumeMl is required when filtrateAliquotMl is specified for ${element}.`,
      );
    }

    const correctedMeasuredMgPerL =
      concentrationToMgPerL(stats.mean, unit) * internalStandardFactor;
    const blankMgPerL = concentrationToMgPerL(blankReading, blankUnit);
    const rawNetDilutedMgPerL = correctedMeasuredMgPerL - blankMgPerL;
    const isBelowBlank = rawNetDilutedMgPerL < 0;
    if (isBelowBlank) {
      warnings.push(
        `${element} (filtrate): Blank reading exceeds sample reading; leached concentration clamped to 0.`,
      );
    }

    let isBelowLoq = false;
    if (analyte.instrumentLoq !== undefined) {
      assertNonNegativeFinite(analyte.instrumentLoq, `instrumentLoq for ${element}`);
      const loqMgPerL = concentrationToMgPerL(analyte.instrumentLoq, unit);
      if (rawNetDilutedMgPerL < loqMgPerL) {
        isBelowLoq = true;
      }
    }

    const netDilutedMgPerL = Math.max(0, rawNetDilutedMgPerL);
    const undilutedFiltrateMgPerL =
      netDilutedMgPerL * totalDilutionFactor * workupVolumeFactor;
    const undilutedFiltrateUgPerL = undilutedFiltrateMgPerL * 1000;

    const leachedMetalMassMg =
      undilutedFiltrateMgPerL * (input.totalFiltrateVolumeMl / 1000);
    const leachedMetalMassUg = leachedMetalMassMg * 1000;
    const leachedMetalMicromoles = leachedMetalMassUg / atomicMassGPerMol;

    const initialMetalMassMg = dryCatalystInReactorMg * (freshWt / 100);
    const initialMetalMassUg = initialMetalMassMg * 1000;
    const initialMetalMicromoles = initialMetalMassUg / atomicMassGPerMol;

    const percentMetalLeached =
      initialMetalMassMg > 0 ? (leachedMetalMassMg / initialMetalMassMg) * 100 : null;
    if (percentMetalLeached !== null && percentMetalLeached > 100.5) {
      warnings.push(
        `${element}: Leached metal (${percentMetalLeached.toFixed(1)}%) exceeds 100% of initial catalyst inventory; inspect for contamination or fresh loading inhomogeneity.`,
      );
    }

    const percentMetalRetainedEstimate =
      percentMetalLeached !== null ? Math.max(0, 100 - percentMetalLeached) : null;

    const maxProductContaminationPpm =
      input.isolatedProductMassMg !== undefined
        ? (leachedMetalMassMg / input.isolatedProductMassMg) * 1e6
        : null;

    intermediates.push({
      element,
      atomicMassGPerMol,
      freshCatalystWtPercent: freshWt,
      initialMetalMassMg,
      initialMetalMassUg,
      initialMetalMicromoles,
      totalDilutionFactor,
      workupVolumeFactor,
      undilutedFiltrateMgPerL,
      undilutedFiltrateUgPerL,
      leachedMetalMassMg,
      leachedMetalMassUg,
      leachedMetalMicromoles,
      percentMetalLeached,
      percentMetalRetainedEstimate,
      maxProductContaminationPpm,
      isBelowBlank,
      isBelowLoq,
    });
  }

  const totalInitialMetalMassMg = intermediates.reduce(
    (sum, item) => sum + item.initialMetalMassMg,
    0,
  );
  const totalLeachedMetalMassMg = intermediates.reduce(
    (sum, item) => sum + item.leachedMetalMassMg,
    0,
  );
  const estimatedPostLeachSolidMassMg = Math.max(
    1e-9,
    dryCatalystInReactorMg - Math.min(dryCatalystInReactorMg * 0.999999, totalLeachedMetalMassMg),
  );

  let recoveredDryCatalystMassMg: number | null = null;
  if (input.spentCatalyst) {
    if (input.spentCatalyst.recoveredDryCatalystMassMg !== undefined) {
      assertPositiveFinite(
        input.spentCatalyst.recoveredDryCatalystMassMg,
        "spentCatalyst.recoveredDryCatalystMassMg",
      );
      recoveredDryCatalystMassMg = input.spentCatalyst.recoveredDryCatalystMassMg;
    } else {
      recoveredDryCatalystMassMg = estimatedPostLeachSolidMassMg;
    }
  }

  const analytes: FiltrateAnalyteLeachingResult[] = intermediates.map((item) => {
    const predictedRetainedMassMg = Math.max(
      0,
      item.initialMetalMassMg - item.leachedMetalMassMg,
    );
    const predictedSpentCatalystWtPercent =
      (predictedRetainedMassMg / estimatedPostLeachSolidMassMg) * 100;

    const measuredSpentWtPercent = spentWtByElement.get(item.element) ?? null;
    let measuredSpentMetalMassMg: number | null = null;
    let massBalanceClosurePercent: number | null = null;

    if (measuredSpentWtPercent !== null && recoveredDryCatalystMassMg !== null) {
      measuredSpentMetalMassMg =
        recoveredDryCatalystMassMg * (measuredSpentWtPercent / 100);
      if (item.initialMetalMassMg > 0) {
        massBalanceClosurePercent =
          ((measuredSpentMetalMassMg + item.leachedMetalMassMg) /
            item.initialMetalMassMg) *
          100;
        if (massBalanceClosurePercent < 90 || massBalanceClosurePercent > 110) {
          warnings.push(
            `${item.element}: Three-way mass-balance closure is ${massBalanceClosurePercent.toFixed(1)}% (outside 90%-110%); check mechanical catalyst recovery, reactor wall plating, or refractory oxide digestion.`,
          );
        }
      }
    }

    return {
      element: item.element,
      atomicMassGPerMol: item.atomicMassGPerMol,
      freshCatalystWtPercent: item.freshCatalystWtPercent,
      initialMetalMassMg: item.initialMetalMassMg,
      initialMetalMassUg: item.initialMetalMassUg,
      initialMetalMicromoles: item.initialMetalMicromoles,
      totalDilutionFactor: item.totalDilutionFactor,
      workupVolumeFactor: item.workupVolumeFactor,
      undilutedFiltrateMgPerL: item.undilutedFiltrateMgPerL,
      undilutedFiltrateUgPerL: item.undilutedFiltrateUgPerL,
      leachedMetalMassMg: item.leachedMetalMassMg,
      leachedMetalMassUg: item.leachedMetalMassUg,
      leachedMetalMicromoles: item.leachedMetalMicromoles,
      percentMetalLeached: item.percentMetalLeached,
      percentMetalRetainedEstimate: item.percentMetalRetainedEstimate,
      predictedSpentCatalystWtPercent,
      maxProductContaminationPpm: item.maxProductContaminationPpm,
      measuredSpentWtPercent,
      measuredSpentMetalMassMg,
      massBalanceClosurePercent,
      isBelowBlank: item.isBelowBlank,
      isBelowLoq: item.isBelowLoq,
    };
  });

  const predictedResidualStoichiometry = buildStoichiometrySummary(
    intermediates.map((item) => ({
      element: item.element,
      micromoles: Math.max(0, item.initialMetalMicromoles - item.leachedMetalMicromoles),
    })),
  );

  const overallPercentTotalMetalLeached =
    totalInitialMetalMassMg > 0
      ? (totalLeachedMetalMassMg / totalInitialMetalMassMg) * 100
      : null;

  return {
    weighedCatalystInReactorMg: input.catalystMassInReactorMg,
    dryCatalystInReactorMg,
    totalFiltrateVolumeMl: input.totalFiltrateVolumeMl,
    totalInitialMetalMassMg,
    totalLeachedMetalMassMg,
    overallPercentTotalMetalLeached,
    analytes,
    predictedResidualStoichiometry,
    warnings,
  };
}

/**
 * Runs a complete catalyst characterization & leaching mass-balance workflow combining
 * fresh catalyst ICP digestion (wt% & atomic M1:M2 stoichiometry) with post-reaction
 * filtrate leaching and optional spent catalyst mass-balance closure.
 */
export function runCatalystIcpMassBalance(
  input: CatalystIcpMassBalanceInput,
): CatalystIcpMassBalanceResult {
  const freshLoading = analyzeCatalystDigestion(input.freshDigestion);
  const leaching = evaluateFiltrateLeaching({
    catalystMassInReactorMg: input.catalystMassInReactorMg,
    catalystMoistureLossPercent:
      input.catalystMoistureLossPercent ?? input.freshDigestion.moistureLossPercent,
    totalFiltrateVolumeMl: input.totalFiltrateVolumeMl,
    freshDigestion: freshLoading,
    dilutionFactor: input.filtrateDilutionFactor,
    serialDilutions: input.filtrateSerialDilutions,
    analytes: input.filtrateAnalytes,
    isolatedProductMassMg: input.isolatedProductMassMg,
    spentCatalyst: input.spentCatalyst,
  });

  return {
    freshLoading,
    leaching,
    warnings: [...freshLoading.warnings, ...leaching.warnings],
  };
}
