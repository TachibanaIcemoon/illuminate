/**
 * CHNS Elemental Microanalysis Auditor & Residual Solvate Solver
 *
 * Deterministic analytical chemistry engine for combustion microanalysis (%C, %H, %N, %S):
 * 1. Parses chemical formulas (including nested coordination brackets and adduct/hydrate notation)
 *    using IUPAC 2021 standard atomic weights (bulk natural-abundance molar masses).
 * 2. Audits measured %C, %H, %N, %S against theoretical anhydrous composition within the
 *    American Chemical Society (ACS) ±0.40% absolute mass-percent tolerance criterion.
 * 3. Performs a bounded stoichiometric grid search (default 0..3 equivalents in 0.25 or 0.5 steps
 *    across H2O, EtOAc, DCM, MeOH, THF, and hexane, plus optional co-solvates or custom solvents)
 *    to identify residual crystal solvates/hydrates minimizing max |delta%|.
 */

export const CHNS_ELEMENTS = ["C", "H", "N", "S"] as const;
export type ChnsElement = (typeof CHNS_ELEMENTS)[number];

/** Standard ACS publication acceptance threshold for elemental combustion microanalysis (±0.40 wt%). */
export const ACS_CHNS_TOLERANCE_PERCENT = 0.4;

const FLOAT_TOLERANCE_EPSILON = 1e-9;

/**
 * IUPAC 2021 standard atomic weights (g/mol) for bulk elemental composition calculations.
 */
export const IUPAC_ATOMIC_WEIGHTS: Readonly<Record<string, number>> = Object.freeze({
  H: 1.008,
  He: 4.0026,
  Li: 6.94,
  Be: 9.0122,
  B: 10.81,
  C: 12.011,
  N: 14.007,
  O: 15.999,
  F: 18.998,
  Ne: 20.18,
  Na: 22.99,
  Mg: 24.305,
  Al: 26.982,
  Si: 28.085,
  P: 30.974,
  S: 32.06,
  Cl: 35.45,
  Ar: 39.95,
  K: 39.098,
  Ca: 40.078,
  Sc: 44.956,
  Ti: 47.867,
  V: 50.942,
  Cr: 51.996,
  Mn: 54.938,
  Fe: 55.845,
  Co: 58.933,
  Ni: 58.693,
  Cu: 63.546,
  Zn: 65.38,
  Ga: 69.723,
  Ge: 72.63,
  As: 74.922,
  Se: 78.971,
  Br: 79.904,
  Kr: 83.798,
  Rb: 85.468,
  Sr: 87.62,
  Y: 88.906,
  Zr: 91.224,
  Nb: 92.906,
  Mo: 95.95,
  Tc: 98.0,
  Ru: 101.07,
  Rh: 102.91,
  Pd: 106.42,
  Ag: 107.87,
  Cd: 112.41,
  In: 114.82,
  Sn: 118.71,
  Sb: 121.76,
  Te: 127.6,
  I: 126.9,
  Xe: 131.29,
  Cs: 132.91,
  Ba: 137.33,
  La: 138.91,
  Ce: 140.12,
  Pr: 140.91,
  Nd: 144.24,
  Sm: 150.36,
  Eu: 151.96,
  Gd: 157.25,
  Tb: 158.93,
  Dy: 162.5,
  Ho: 164.93,
  Er: 167.26,
  Tm: 168.93,
  Yb: 173.05,
  Lu: 174.97,
  Hf: 178.49,
  Ta: 180.95,
  W: 183.84,
  Re: 186.21,
  Os: 190.23,
  Ir: 192.22,
  Pt: 195.08,
  Au: 196.97,
  Hg: 200.59,
  Tl: 204.38,
  Pb: 207.2,
  Bi: 208.98,
  Th: 232.04,
  U: 238.03,
});

export type ElementComposition = Record<string, number>;

export interface MeasuredChns {
  C?: number;
  H?: number;
  N?: number;
  S?: number;
}

export type CanonicalSolventId = "H2O" | "EtOAc" | "DCM" | "MeOH" | "THF" | "hexane";

export interface SolventDefinition {
  id: string;
  name: string;
  formula: string;
  molarMass: number;
  composition: Readonly<ElementComposition>;
}

export interface TheoreticalCompositionResult {
  hillFormula: string;
  molarMass: number;
  composition: ElementComposition;
  chnsPercent: Record<ChnsElement, number>;
  allElementPercents: Record<string, number>;
}

export interface ChnsAuditOptions {
  /** Absolute wt% acceptance bound for each measured channel (defaults to ACS ±0.40%). */
  tolerancePercent?: number;
  /** Optional display formula override for reporting (e.g. "C15H14N2O2S · 0.5 EtOAc"). */
  displayFormula?: string;
}

export interface ElementDeltaAudit {
  element: ChnsElement;
  calculated: number;
  measured: number;
  /** Signed deviation: measured - calculated (wt%). */
  delta: number;
  /** Absolute deviation: |measured - calculated| (wt%). */
  absDelta: number;
  withinTolerance: boolean;
}

export interface ChnsAuditEvaluation {
  formula: string;
  hillFormula: string;
  molarMass: number;
  composition: ElementComposition;
  calculatedPercent: Record<ChnsElement, number>;
  auditedElements: ChnsElement[];
  elementAudits: Partial<Record<ChnsElement, ElementDeltaAudit>>;
  elementAuditList: ElementDeltaAudit[];
  tolerancePercent: number;
  /** Maximum |measured - calculated| across all measured CHNS channels (Chebyshev L_inf error). */
  maxAbsDelta: number;
  /** Mean absolute error across measured CHNS channels. */
  mae: number;
  /** Root-mean-square error across measured CHNS channels. */
  rmse: number;
  passesTolerance: boolean;
  failingElements: ChnsElement[];
  /** Publication-formatted ACS microanalysis report string. */
  acsReportText: string;
}

export interface SolvateComponent {
  solventId: string;
  solventName: string;
  solventFormula: string;
  equivalents: number;
  /** Weight percentage of this solvent in the solvated crystal (useful for TGA cross-validation). */
  massFractionPercent: number;
}

export interface SolvateCandidateResult {
  rank: number;
  solvateFormula: string;
  solvents: SolvateComponent[];
  totalEquivalents: number;
  totalSolventWeightPercent: number;
  evaluation: ChnsAuditEvaluation;
}

export interface SolvateGridSearchOptions {
  /** Absolute wt% acceptance bound per measured element (default 0.40). */
  tolerancePercent?: number;
  /** Minimum stoichiometric equivalents per solvent (default 0). */
  minEquivalents?: number;
  /** Maximum stoichiometric equivalents per solvent (default 3). */
  maxEquivalents?: number;
  /** Grid step size in equivalents, e.g. 0.25 or 0.5 (default 0.25). */
  step?: number;
  /** Candidate solvents to search (defaults to H2O, EtOAc, DCM, MeOH, THF, hexane). */
  solvents?: readonly (CanonicalSolventId | SolventDefinition)[];
  /** Maximum simultaneous co-solvents in a crystal adduct: 1 (default) or 2 (binary hydrates/co-solvates). */
  maxCoSolvents?: 1 | 2;
  /** Upper bound on summed equivalents when maxCoSolvents = 2 (defaults to maxEquivalents). */
  maxTotalEquivalents?: number;
  /** Maximum number of top-ranked candidates returned in topCandidates (default 10). */
  topK?: number;
}

export type ChnsAuditDiagnosis =
  | "anhydrous_pass"
  | "solvate_resolved"
  | "unresolved_discrepancy";

export interface ChnsSolvateAuditReport {
  anhydrous: ChnsAuditEvaluation;
  bestMatch: SolvateCandidateResult;
  bestNonAnhydrousSolvate: SolvateCandidateResult | null;
  passingCandidates: SolvateCandidateResult[];
  topCandidates: SolvateCandidateResult[];
  searchedCandidateCount: number;
  tolerancePercent: number;
  diagnosis: ChnsAuditDiagnosis;
  /** Reduction in max |delta%| achieved by bestMatch relative to anhydrous. */
  maxAbsDeltaImprovement: number;
  summary: string;
}

const MATCHING_CLOSE_TO_OPEN: Readonly<Record<string, string>> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

function computeMolarMassFromComposition(composition: Readonly<ElementComposition>): number {
  let mass = 0;
  for (const [symbol, count] of Object.entries(composition)) {
    if (!Object.prototype.hasOwnProperty.call(IUPAC_ATOMIC_WEIGHTS, symbol)) {
      throw new Error(`Unknown chemical element symbol "${symbol}".`);
    }
    if (!Number.isFinite(count) || count < 0) {
      throw new Error(`Invalid stoichiometric count ${String(count)} for element "${symbol}".`);
    }
    mass += count * IUPAC_ATOMIC_WEIGHTS[symbol];
  }
  return mass;
}

function readOptionalMultiplier(segment: string, startIndex: number): { value: number; nextIndex: number } {
  const slice = segment.slice(startIndex);
  const match = /^(\d+(?:\.\d+)?|\.\d+)/.exec(slice);
  if (!match) {
    return { value: 1, nextIndex: startIndex };
  }
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid numeric stoichiometry "${match[1]}" in chemical formula.`);
  }
  return { value: parsed, nextIndex: startIndex + match[1].length };
}

function parseSingleAdductTerm(rawTerm: string, originalFormula: string): ElementComposition {
  const cleaned = rawTerm.replace(/\s+/g, "");
  if (cleaned.length === 0) {
    throw new Error(`Empty adduct segment in chemical formula "${originalFormula}".`);
  }

  let leadingMultiplier = 1;
  let body = cleaned;
  const leadingMatch = /^(\d+(?:\.\d+)?|\.\d+)(.+)$/.exec(cleaned);
  if (leadingMatch) {
    leadingMultiplier = Number(leadingMatch[1]);
    if (!Number.isFinite(leadingMultiplier) || leadingMultiplier <= 0) {
      throw new Error(`Leading stoichiometric multiplier must be positive in "${originalFormula}".`);
    }
    body = leadingMatch[2];
  } else if (/^(\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) {
    throw new Error(`Numeric segment "${cleaned}" lacks chemical elements in "${originalFormula}".`);
  }

  const stack: Array<{ map: ElementComposition; openChar: string }> = [{ map: {}, openChar: "" }];
  let i = 0;

  while (i < body.length) {
    const ch = body[i];
    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push({ map: {}, openChar: ch });
      i += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      const expectedOpen = MATCHING_CLOSE_TO_OPEN[ch];
      if (stack.length <= 1 || stack[stack.length - 1].openChar !== expectedOpen) {
        throw new Error(`Unbalanced bracket "${ch}" in chemical formula "${originalFormula}".`);
      }
      const popped = stack.pop()!;
      i += 1;
      const { value: groupCount, nextIndex } = readOptionalMultiplier(body, i);
      i = nextIndex;
      if (groupCount > 0) {
        const parent = stack[stack.length - 1].map;
        for (const [el, count] of Object.entries(popped.map)) {
          parent[el] = (parent[el] ?? 0) + count * groupCount;
        }
      }
    } else if (ch >= "A" && ch <= "Z") {
      let symbol = ch;
      i += 1;
      while (i < body.length && body[i] >= "a" && body[i] <= "z") {
        symbol += body[i];
        i += 1;
      }
      if (!Object.prototype.hasOwnProperty.call(IUPAC_ATOMIC_WEIGHTS, symbol)) {
        throw new Error(`Unknown chemical element symbol "${symbol}" in formula "${originalFormula}".`);
      }
      const { value: atomCount, nextIndex } = readOptionalMultiplier(body, i);
      i = nextIndex;
      if (atomCount > 0) {
        const current = stack[stack.length - 1].map;
        current[symbol] = (current[symbol] ?? 0) + atomCount;
      }
    } else {
      throw new Error(`Unexpected character "${ch}" at "${body.slice(i)}" in formula "${originalFormula}".`);
    }
  }

  if (stack.length !== 1) {
    throw new Error(`Unclosed bracket "${stack[stack.length - 1].openChar}" in formula "${originalFormula}".`);
  }

  const result: ElementComposition = {};
  for (const [el, count] of Object.entries(stack[0].map)) {
    const scaled = count * leadingMultiplier;
    if (scaled > 0) {
      result[el] = scaled;
    }
  }
  return result;
}

/**
 * Parses a chemical formula into an elemental atom-count map.
 * Supports nested brackets `()[]{}`, fractional stoichiometries (`C10H12O0.5`),
 * and adduct/hydrate separators (`·`, `•`, `*`, ` . `, e.g. `C15H14N2O2S·0.5CH2Cl2`).
 */
export function parseChemicalFormula(formula: string): ElementComposition {
  const trimmed = formula.trim();
  if (trimmed.length === 0) {
    throw new Error("Chemical formula must not be empty.");
  }

  const normalizedSeparators = trimmed
    .replace(/[·•⋅*]/g, "·")
    .replace(/\s+\.\s+/g, "·")
    .replace(/([A-Za-z)\]}])\.([0-9A-Z(\[{])/g, "$1·$2")
    .replace(/(\d)\.(\d+\.\d+[A-Z(\[{])/g, "$1·$2");

  const terms = normalizedSeparators.split("·");
  const total: ElementComposition = {};

  for (const term of terms) {
    const parsedTerm = parseSingleAdductTerm(term, formula);
    for (const [el, count] of Object.entries(parsedTerm)) {
      total[el] = (total[el] ?? 0) + count;
    }
  }

  if (Object.keys(total).length === 0 || computeMolarMassFromComposition(total) <= 0) {
    throw new Error(`Chemical formula "${formula}" contains zero positive atomic mass.`);
  }

  return total;
}

function normalizeCompositionInput(formulaOrComposition: string | Readonly<ElementComposition>): {
  composition: ElementComposition;
  inputLabel: string;
} {
  if (typeof formulaOrComposition === "string") {
    const composition = parseChemicalFormula(formulaOrComposition);
    return { composition, inputLabel: formulaOrComposition.trim() };
  }

  const cleaned: ElementComposition = {};
  for (const [el, count] of Object.entries(formulaOrComposition)) {
    if (!Object.prototype.hasOwnProperty.call(IUPAC_ATOMIC_WEIGHTS, el)) {
      throw new Error(`Unknown chemical element symbol "${el}".`);
    }
    if (!Number.isFinite(count) || count < 0) {
      throw new Error(`Invalid stoichiometric count ${String(count)} for element "${el}".`);
    }
    if (count > 0) {
      cleaned[el] = count;
    }
  }
  if (Object.keys(cleaned).length === 0 || computeMolarMassFromComposition(cleaned) <= 0) {
    throw new Error("Elemental composition must contain at least one element with positive count.");
  }
  return { composition: cleaned, inputLabel: formatHillFormula(cleaned) };
}

function formatStoichiometricNumber(value: number): string {
  const roundedInt = Math.round(value);
  if (Math.abs(value - roundedInt) < 1e-9) {
    return String(roundedInt);
  }
  return Number(value.toFixed(4)).toString();
}

/**
 * Formats an elemental composition in canonical Hill system order:
 * C first, H second (when C is present), then remaining elements alphabetically.
 */
export function formatHillFormula(composition: Readonly<ElementComposition>): string {
  const activeElements = Object.keys(composition).filter((el) => (composition[el] ?? 0) > 1e-12);
  const hasCarbon = activeElements.includes("C");

  const ordered: string[] = [];
  if (hasCarbon) {
    ordered.push("C");
    if (activeElements.includes("H")) {
      ordered.push("H");
    }
    const rest = activeElements.filter((el) => el !== "C" && el !== "H").sort();
    ordered.push(...rest);
  } else {
    ordered.push(...activeElements.sort());
  }

  return ordered
    .map((el) => {
      const count = composition[el];
      const formatted = formatStoichiometricNumber(count);
      return formatted === "1" ? el : `${el}${formatted}`;
    })
    .join("");
}

function createSolventDefinition(
  id: CanonicalSolventId,
  name: string,
  formula: string
): SolventDefinition {
  const composition = Object.freeze(parseChemicalFormula(formula));
  const molarMass = computeMolarMassFromComposition(composition);
  return Object.freeze({
    id,
    name,
    formula,
    molarMass,
    composition,
  });
}

export const RESIDUAL_SOLVENT_LIBRARY: Readonly<Record<CanonicalSolventId, SolventDefinition>> =
  Object.freeze({
    H2O: createSolventDefinition("H2O", "Water", "H2O"),
    EtOAc: createSolventDefinition("EtOAc", "Ethyl acetate", "C4H8O2"),
    DCM: createSolventDefinition("DCM", "Dichloromethane", "CH2Cl2"),
    MeOH: createSolventDefinition("MeOH", "Methanol", "CH4O"),
    THF: createSolventDefinition("THF", "Tetrahydrofuran", "C4H8O"),
    hexane: createSolventDefinition("hexane", "n-Hexane", "C6H14"),
  });

export const DEFAULT_RESIDUAL_SOLVENTS: readonly SolventDefinition[] = Object.freeze([
  RESIDUAL_SOLVENT_LIBRARY.H2O,
  RESIDUAL_SOLVENT_LIBRARY.EtOAc,
  RESIDUAL_SOLVENT_LIBRARY.DCM,
  RESIDUAL_SOLVENT_LIBRARY.MeOH,
  RESIDUAL_SOLVENT_LIBRARY.THF,
  RESIDUAL_SOLVENT_LIBRARY.hexane,
]);

/**
 * Computes theoretical molar mass, Hill formula, and elemental mass percentages (%C, %H, %N, %S, and all elements).
 */
export function computeTheoreticalChns(
  formulaOrComposition: string | Readonly<ElementComposition>
): TheoreticalCompositionResult {
  const { composition } = normalizeCompositionInput(formulaOrComposition);
  const molarMass = computeMolarMassFromComposition(composition);
  const hillFormula = formatHillFormula(composition);

  const allElementPercents: Record<string, number> = {};
  for (const [el, count] of Object.entries(composition)) {
    allElementPercents[el] = ((count * IUPAC_ATOMIC_WEIGHTS[el]) / molarMass) * 100;
  }

  const chnsPercent: Record<ChnsElement, number> = {
    C: allElementPercents.C ?? 0,
    H: allElementPercents.H ?? 0,
    N: allElementPercents.N ?? 0,
    S: allElementPercents.S ?? 0,
  };

  return {
    hillFormula,
    molarMass,
    composition,
    chnsPercent,
    allElementPercents,
  };
}

function validateMeasuredChns(measured: MeasuredChns): ChnsElement[] {
  const audited: ChnsElement[] = [];
  let sum = 0;

  for (const el of CHNS_ELEMENTS) {
    const val = measured[el];
    if (val !== undefined) {
      if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 100) {
        throw new Error(
          `Measured %${el} must be a finite number between 0 and 100 (received ${String(val)}).`
        );
      }
      audited.push(el);
      sum += val;
    }
  }

  if (audited.length === 0) {
    throw new Error("At least one measured CHNS percentage (C, H, N, or S) must be provided.");
  }

  if (sum > 105) {
    throw new Error(
      `Sum of measured CHNS percentages (${sum.toFixed(2)}%) exceeds physically plausible combustion bounds.`
    );
  }

  return audited;
}

function formatAcsMicroanalysisText(
  displayFormula: string,
  hillFormula: string,
  auditedElements: readonly ChnsElement[],
  calculatedPercent: Readonly<Record<ChnsElement, number>>,
  measured: MeasuredChns
): string {
  const formulaHeader =
    displayFormula === hillFormula ? hillFormula : `${displayFormula} (${hillFormula})`;
  const calcdParts = auditedElements.map((el) => `${el}, ${calculatedPercent[el].toFixed(2)}`);
  const foundParts = auditedElements.map((el) => `${el}, ${(measured[el] ?? 0).toFixed(2)}`);
  return `Anal. Calcd for ${formulaHeader}: ${calcdParts.join("; ")}. Found: ${foundParts.join("; ")}.`;
}

/**
 * Audits measured %C, %H, %N, %S values against a target formula within ACS ±0.40% (or custom) tolerance.
 */
export function auditElementalAnalysis(
  formulaOrComposition: string | Readonly<ElementComposition>,
  measured: MeasuredChns,
  options: ChnsAuditOptions = {}
): ChnsAuditEvaluation {
  const tolerancePercent = options.tolerancePercent ?? ACS_CHNS_TOLERANCE_PERCENT;
  if (!Number.isFinite(tolerancePercent) || tolerancePercent <= 0) {
    throw new Error(`Tolerance percent must be a positive number (received ${String(tolerancePercent)}).`);
  }

  const auditedElements = validateMeasuredChns(measured);
  const { composition, inputLabel } = normalizeCompositionInput(formulaOrComposition);
  const theoretical = computeTheoreticalChns(composition);
  const displayFormula = options.displayFormula ?? inputLabel;

  const elementAudits: Partial<Record<ChnsElement, ElementDeltaAudit>> = {};
  const elementAuditList: ElementDeltaAudit[] = [];
  const failingElements: ChnsElement[] = [];

  let maxAbsDelta = 0;
  let sumAbs = 0;
  let sumSq = 0;

  for (const el of auditedElements) {
    const calculated = theoretical.chnsPercent[el];
    const measuredVal = measured[el]!;
    const delta = measuredVal - calculated;
    const absDelta = Math.abs(delta);
    const withinTolerance = absDelta <= tolerancePercent + FLOAT_TOLERANCE_EPSILON;

    if (!withinTolerance) {
      failingElements.push(el);
    }
    if (absDelta > maxAbsDelta) {
      maxAbsDelta = absDelta;
    }
    sumAbs += absDelta;
    sumSq += delta * delta;

    const entry: ElementDeltaAudit = {
      element: el,
      calculated,
      measured: measuredVal,
      delta,
      absDelta,
      withinTolerance,
    };
    elementAudits[el] = entry;
    elementAuditList.push(entry);
  }

  const mae = sumAbs / auditedElements.length;
  const rmse = Math.sqrt(sumSq / auditedElements.length);
  const passesTolerance = failingElements.length === 0;
  const acsReportText = formatAcsMicroanalysisText(
    displayFormula,
    theoretical.hillFormula,
    auditedElements,
    theoretical.chnsPercent,
    measured
  );

  return {
    formula: displayFormula,
    hillFormula: theoretical.hillFormula,
    molarMass: theoretical.molarMass,
    composition: theoretical.composition,
    calculatedPercent: theoretical.chnsPercent,
    auditedElements,
    elementAudits,
    elementAuditList,
    tolerancePercent,
    maxAbsDelta,
    mae,
    rmse,
    passesTolerance,
    failingElements,
    acsReportText,
  };
}

function resolveSolventCatalog(
  solvents?: readonly (CanonicalSolventId | SolventDefinition)[]
): SolventDefinition[] {
  if (!solvents) {
    return [...DEFAULT_RESIDUAL_SOLVENTS];
  }
  if (solvents.length === 0) {
    throw new Error("Solvent search list must contain at least one solvent definition.");
  }

  return solvents.map((item) => {
    if (typeof item === "string") {
      const preset = RESIDUAL_SOLVENT_LIBRARY[item];
      if (!preset) {
        throw new Error(`Unknown canonical solvent ID "${item}".`);
      }
      return preset;
    }
    const composition = parseChemicalFormula(item.formula);
    const molarMass = computeMolarMassFromComposition(composition);
    return {
      id: item.id,
      name: item.name,
      formula: item.formula,
      molarMass,
      composition,
    };
  });
}

function buildGridEquivalents(minEq: number, maxEq: number, step: number): number[] {
  const values: number[] = [];
  const maxSteps = Math.floor((maxEq - minEq) / step + 1e-9);
  for (let idx = 0; idx <= maxSteps; idx += 1) {
    const val = Math.round((minEq + idx * step) * 1_000_000) / 1_000_000;
    if (val <= maxEq + 1e-9) {
      values.push(val);
    }
  }
  return values;
}

function isHalfOrIntegerMultiple(equivalents: number): boolean {
  return Math.abs(equivalents * 2 - Math.round(equivalents * 2)) < 1e-6;
}

function buildSolvatedCandidate(
  baseComposition: Readonly<ElementComposition>,
  baseLabel: string,
  baseMolarMass: number,
  components: ReadonlyArray<{ solvent: SolventDefinition; equivalents: number }>,
  measured: MeasuredChns,
  tolerancePercent: number
): Omit<SolvateCandidateResult, "rank"> {
  const activeComponents = components.filter((c) => c.equivalents > 1e-9);
  const combinedComposition: ElementComposition = { ...baseComposition };

  let totalSolventMass = 0;
  let totalEquivalents = 0;

  for (const { solvent, equivalents } of activeComponents) {
    totalEquivalents = Math.round((totalEquivalents + equivalents) * 1_000_000) / 1_000_000;
    totalSolventMass += equivalents * solvent.molarMass;
    for (const [el, count] of Object.entries(solvent.composition)) {
      combinedComposition[el] = (combinedComposition[el] ?? 0) + count * equivalents;
    }
  }

  const totalMass = baseMolarMass + totalSolventMass;
  const solvateFormula =
    activeComponents.length === 0
      ? baseLabel
      : [
          baseLabel,
          ...activeComponents.map(
            ({ solvent, equivalents }) => `${formatStoichiometricNumber(equivalents)} ${solvent.id}`
          ),
        ].join(" · ");

  const evaluation = auditElementalAnalysis(combinedComposition, measured, {
    tolerancePercent,
    displayFormula: solvateFormula,
  });

  const solvents: SolvateComponent[] = activeComponents.map(({ solvent, equivalents }) => ({
    solventId: solvent.id,
    solventName: solvent.name,
    solventFormula: solvent.formula,
    equivalents,
    massFractionPercent: ((equivalents * solvent.molarMass) / totalMass) * 100,
  }));

  const totalSolventWeightPercent = (totalSolventMass / totalMass) * 100;

  return {
    solvateFormula,
    solvents,
    totalEquivalents,
    totalSolventWeightPercent,
    evaluation,
  };
}

function compareSolvateCandidates(
  a: Omit<SolvateCandidateResult, "rank">,
  b: Omit<SolvateCandidateResult, "rank">
): number {
  const maxDeltaDiff = a.evaluation.maxAbsDelta - b.evaluation.maxAbsDelta;
  if (Math.abs(maxDeltaDiff) > 1e-12) {
    return maxDeltaDiff;
  }

  const rmseDiff = a.evaluation.rmse - b.evaluation.rmse;
  if (Math.abs(rmseDiff) > 1e-12) {
    return rmseDiff;
  }

  if (a.solvents.length !== b.solvents.length) {
    return a.solvents.length - b.solvents.length;
  }

  if (Math.abs(a.totalEquivalents - b.totalEquivalents) > 1e-9) {
    return a.totalEquivalents - b.totalEquivalents;
  }

  const aCleanHalf = a.solvents.every((s) => isHalfOrIntegerMultiple(s.equivalents)) ? 0 : 1;
  const bCleanHalf = b.solvents.every((s) => isHalfOrIntegerMultiple(s.equivalents)) ? 0 : 1;
  if (aCleanHalf !== bCleanHalf) {
    return aCleanHalf - bCleanHalf;
  }

  return a.solvateFormula.localeCompare(b.solvateFormula);
}

/**
 * Performs a bounded stoichiometric grid search (default 0..3 equivalents, step 0.25)
 * across canonical residual crystallization solvents to rank solvates minimizing max |delta%|.
 */
export function findResidualSolvates(
  formulaOrComposition: string | Readonly<ElementComposition>,
  measured: MeasuredChns,
  options: SolvateGridSearchOptions = {}
): SolvateCandidateResult[] {
  const tolerancePercent = options.tolerancePercent ?? ACS_CHNS_TOLERANCE_PERCENT;
  const minEquivalents = options.minEquivalents ?? 0;
  const maxEquivalents = options.maxEquivalents ?? 3;
  const step = options.step ?? 0.25;
  const maxCoSolvents = options.maxCoSolvents ?? 1;
  const maxTotalEquivalents = options.maxTotalEquivalents ?? maxEquivalents;

  if (!Number.isFinite(tolerancePercent) || tolerancePercent <= 0) {
    throw new Error(`tolerancePercent must be positive (received ${String(tolerancePercent)}).`);
  }
  if (!Number.isFinite(minEquivalents) || minEquivalents < 0) {
    throw new Error(`minEquivalents must be >= 0 (received ${String(minEquivalents)}).`);
  }
  if (!Number.isFinite(maxEquivalents) || maxEquivalents < minEquivalents) {
    throw new Error(
      `maxEquivalents (${String(maxEquivalents)}) must be >= minEquivalents (${String(minEquivalents)}).`
    );
  }
  if (!Number.isFinite(step) || step <= 0) {
    throw new Error(`step must be positive (received ${String(step)}).`);
  }

  validateMeasuredChns(measured);
  const { composition: baseComposition, inputLabel: baseLabel } =
    normalizeCompositionInput(formulaOrComposition);
  const baseMolarMass = computeMolarMassFromComposition(baseComposition);
  const solventCatalog = resolveSolventCatalog(options.solvents);

  const gridValues = buildGridEquivalents(minEquivalents, maxEquivalents, step);
  const nonZeroValues = gridValues.filter((v) => v > 1e-9);

  const rawCandidates: Array<Omit<SolvateCandidateResult, "rank">> = [];

  if (minEquivalents <= 1e-9) {
    rawCandidates.push(
      buildSolvatedCandidate(baseComposition, baseLabel, baseMolarMass, [], measured, tolerancePercent)
    );
  }

  for (const solvent of solventCatalog) {
    for (const eq of nonZeroValues) {
      rawCandidates.push(
        buildSolvatedCandidate(
          baseComposition,
          baseLabel,
          baseMolarMass,
          [{ solvent, equivalents: eq }],
          measured,
          tolerancePercent
        )
      );
    }
  }

  if (maxCoSolvents === 2) {
    for (let i = 0; i < solventCatalog.length; i += 1) {
      for (let j = i + 1; j < solventCatalog.length; j += 1) {
        for (const eq1 of nonZeroValues) {
          for (const eq2 of nonZeroValues) {
            if (eq1 + eq2 <= maxTotalEquivalents + 1e-9) {
              rawCandidates.push(
                buildSolvatedCandidate(
                  baseComposition,
                  baseLabel,
                  baseMolarMass,
                  [
                    { solvent: solventCatalog[i], equivalents: eq1 },
                    { solvent: solventCatalog[j], equivalents: eq2 },
                  ],
                  measured,
                  tolerancePercent
                )
              );
            }
          }
        }
      }
    }
  }

  rawCandidates.sort(compareSolvateCandidates);

  return rawCandidates.map((candidate, index) => ({
    ...candidate,
    rank: index + 1,
  }));
}

/**
 * Full CHNS combustion microanalysis auditor & bounded residual crystal solvate/hydrate solver.
 * Evaluates anhydrous compliance against ACS ±0.40% tolerance and searches 0..3 equivalents
 * (step 0.25/0.5) of H2O, EtOAc, DCM, MeOH, THF, and hexane to minimize max |delta%|.
 */
export function auditChnsAndFindSolvates(
  formulaOrComposition: string | Readonly<ElementComposition>,
  measured: MeasuredChns,
  options: SolvateGridSearchOptions = {}
): ChnsSolvateAuditReport {
  const tolerancePercent = options.tolerancePercent ?? ACS_CHNS_TOLERANCE_PERCENT;
  const topK = options.topK ?? 10;
  if (!Number.isInteger(topK) || topK < 1) {
    throw new Error(`topK must be a positive integer (received ${String(topK)}).`);
  }

  const { composition: baseComposition, inputLabel: baseLabel } =
    normalizeCompositionInput(formulaOrComposition);

  const anhydrous = auditElementalAnalysis(baseComposition, measured, {
    tolerancePercent,
    displayFormula: baseLabel,
  });

  const rankedCandidates = findResidualSolvates(formulaOrComposition, measured, {
    ...options,
    tolerancePercent,
  });

  if (rankedCandidates.length === 0) {
    throw new Error("Bounded solvate grid search produced zero candidate points.");
  }

  const bestMatch = rankedCandidates[0];
  const bestNonAnhydrousSolvate =
    rankedCandidates.find((cand) => cand.totalEquivalents > 1e-9) ?? null;
  const passingCandidates = rankedCandidates.filter((cand) => cand.evaluation.passesTolerance);
  const topCandidates = rankedCandidates.slice(0, topK);

  let diagnosis: ChnsAuditDiagnosis;
  let summary: string;

  if (anhydrous.passesTolerance) {
    diagnosis = "anhydrous_pass";
    summary = `Anhydrous ${baseLabel} passes ACS ±${tolerancePercent.toFixed(2)}% CHNS tolerance (max |delta| = ${anhydrous.maxAbsDelta.toFixed(2)}%).`;
  } else if (bestMatch.evaluation.passesTolerance) {
    diagnosis = "solvate_resolved";
    summary = `Anhydrous ${baseLabel} failed ±${tolerancePercent.toFixed(2)}% tolerance (max |delta| = ${anhydrous.maxAbsDelta.toFixed(2)}%), resolved by ${bestMatch.solvateFormula} (max |delta| = ${bestMatch.evaluation.maxAbsDelta.toFixed(2)}%, ${bestMatch.totalSolventWeightPercent.toFixed(2)} wt% solvent).`;
  } else {
    diagnosis = "unresolved_discrepancy";
    summary = `Neither anhydrous ${baseLabel} (max |delta| = ${anhydrous.maxAbsDelta.toFixed(2)}%) nor best solvate ${bestMatch.solvateFormula} (max |delta| = ${bestMatch.evaluation.maxAbsDelta.toFixed(2)}%) satisfies ±${tolerancePercent.toFixed(2)}% tolerance.`;
  }

  const maxAbsDeltaImprovement = Math.max(0, anhydrous.maxAbsDelta - bestMatch.evaluation.maxAbsDelta);

  return {
    anhydrous,
    bestMatch,
    bestNonAnhydrousSolvate,
    passingCandidates,
    topCandidates,
    searchedCandidateCount: rankedCandidates.length,
    tolerancePercent,
    diagnosis,
    maxAbsDeltaImprovement,
    summary,
  };
}
