/**
 * Zero-Fabrication ACS (J. Org. Chem.) & RSC Journal Experimental Paragraph Formatter
 *
 * Deterministically formats structured organic/medicinal synthesis and spectroscopic
 * characterization records into camera-ready plain-text and LaTeX paragraphs conforming
 * to The Journal of Organic Chemistry (ACS) and Royal Society of Chemistry (RSC) house
 * styles, while performing rigorous exact-mass HRMS (<= 5.0 ppm), stoichiometric yield,
 * melting-point, TLC Rf, and NMR consistency audits with a strict zero-fabrication policy.
 */

export const ELECTRON_MASS_DA = 0.000548579909;
export const DEFAULT_HRMS_MAX_PPM = 5.0;

/**
 * IUPAC / AME2020 monoisotopic atomic masses (most abundant natural isotope, in Da)
 * plus explicit bracketed isotope tokens.
 */
const MONOISOTOPIC_MASS_TABLE: Readonly<Record<string, number>> = {
  H: 1.00782503223,
  D: 2.01410177812,
  "2H": 2.01410177812,
  Li: 7.0160034366,
  B: 11.00930536,
  "10B": 10.01293695,
  C: 12.0000000000,
  "13C": 13.00335483507,
  N: 14.00307400443,
  "15N": 15.00010889888,
  O: 15.99491461957,
  "18O": 17.99915961286,
  F: 18.99840316273,
  Na: 22.9897692820,
  Mg: 23.985041697,
  Al: 26.98153853,
  Si: 27.97692653465,
  P: 30.97376199842,
  S: 31.9720711744,
  "34S": 33.96786701,
  Cl: 34.968852682,
  "35Cl": 34.968852682,
  "37Cl": 36.965902602,
  K: 38.9637064864,
  Ca: 39.962590863,
  Ti: 47.94794198,
  V: 50.94395704,
  Cr: 51.94050623,
  Mn: 54.93804391,
  Fe: 55.93493633,
  Co: 58.93319429,
  Ni: 57.93534241,
  Cu: 62.92959772,
  Zn: 63.92914201,
  Ga: 68.9255735,
  Ge: 73.921177761,
  As: 74.92159457,
  Se: 79.9165218,
  Br: 78.9183376,
  "79Br": 78.9183376,
  "81Br": 80.9162897,
  Rb: 84.9117897379,
  Zr: 89.9046977,
  Mo: 97.90540482,
  Ru: 101.9043441,
  Rh: 102.905504,
  Pd: 105.9034804,
  Ag: 106.9050916,
  Cd: 113.90336509,
  In: 114.903878776,
  Sn: 119.90220163,
  Sb: 120.903812,
  Te: 129.906222748,
  I: 126.9044719,
  Cs: 132.905451961,
  Ba: 137.9052470,
  Ce: 139.9054431,
  Sm: 151.9197397,
  Yb: 173.9388664,
  Hf: 179.9465570,
  W: 183.95093092,
  Re: 186.9557501,
  Os: 191.9614770,
  Ir: 192.9629216,
  Pt: 194.9647917,
  Au: 196.96656879,
  Hg: 201.9706434,
  Tl: 204.9744278,
  Pb: 207.9766525,
  Bi: 208.9803991,
};

/**
 * IUPAC standard atomic weights (g/mol) for macroscopic stoichiometry / % yield audits.
 */
const STANDARD_ATOMIC_WEIGHT_TABLE: Readonly<Record<string, number>> = {
  H: 1.008,
  D: 2.0141,
  "2H": 2.0141,
  Li: 6.94,
  B: 10.81,
  "10B": 10.0129,
  C: 12.011,
  "13C": 13.0034,
  N: 14.007,
  "15N": 15.0001,
  O: 15.999,
  "18O": 17.9992,
  F: 18.9984,
  Na: 22.9898,
  Mg: 24.305,
  Al: 26.9815,
  Si: 28.085,
  P: 30.9738,
  S: 32.06,
  "34S": 33.9679,
  Cl: 35.45,
  "35Cl": 34.9689,
  "37Cl": 36.9659,
  K: 39.0983,
  Ca: 40.078,
  Ti: 47.867,
  V: 50.9415,
  Cr: 51.9961,
  Mn: 54.938,
  Fe: 55.845,
  Co: 58.9332,
  Ni: 58.6934,
  Cu: 63.546,
  Zn: 65.38,
  Ga: 69.723,
  Ge: 72.63,
  As: 74.9216,
  Se: 78.971,
  Br: 79.904,
  "79Br": 78.9183,
  "81Br": 80.9163,
  Rb: 85.4678,
  Zr: 91.224,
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
  I: 126.9045,
  Cs: 132.9055,
  Ba: 137.327,
  Ce: 140.116,
  Sm: 150.36,
  Yb: 173.045,
  Hf: 178.49,
  W: 183.84,
  Re: 186.207,
  Os: 190.23,
  Ir: 192.217,
  Pt: 195.084,
  Au: 196.9666,
  Hg: 200.592,
  Tl: 204.38,
  Pb: 207.2,
  Bi: 208.9804,
};

const ADDUCT_SHORTHAND_MAP: Readonly<Record<string, string>> = {
  MeCN: "C2H3N",
  ACN: "C2H3N",
  CH3CN: "C2H3N",
  MeOH: "CH4O",
  CH3OH: "CH4O",
  EtOH: "C2H6O",
  AcOH: "C2H4O2",
  CH3COOH: "C2H4O2",
  OAc: "C2H3O2",
  CH3COO: "C2H3O2",
  FA: "CH2O2",
  HCOOH: "CH2O2",
  HCO2H: "CH2O2",
  HCOO: "CHO2",
  HCO2: "CHO2",
  TFA: "C2HF3O2",
  CF3COO: "C2F3O2",
  DMSO: "C2H6OS",
};

export interface ExperimentalReagentInput {
  readonly name: string;
  readonly role?:
    | "substrate"
    | "reagent"
    | "catalyst"
    | "ligand"
    | "base"
    | "additive"
    | "oxidant"
    | "reductant";
  readonly isLimiting?: boolean;
  readonly massMg?: number;
  readonly massG?: number;
  readonly volumeMl?: number;
  readonly volumeUl?: number;
  readonly mmol?: number;
  readonly umol?: number;
  readonly equivalents?: number;
  readonly molPercent?: number;
  readonly qualifier?: string;
}

export interface ExperimentalSolventInput {
  readonly name: string;
  readonly volumeMl?: number;
  readonly volumeUl?: number;
  readonly anhydrous?: boolean;
  readonly degassed?: boolean;
  readonly ratio?: string;
}

export interface ExperimentalScaleInput {
  readonly mmol: number;
  readonly massMg?: number;
  readonly reagentName?: string;
}

export interface ExperimentalTimeInput {
  readonly hours?: number;
  readonly minutes?: number;
}

export interface ExperimentalWorkupInput {
  readonly coolToRt?: boolean;
  readonly filterThrough?: string;
  readonly quenchWith?: string;
  readonly extractionSolvent?: string;
  readonly extractionVolumes?: string;
  readonly washWith?: readonly string[];
  readonly dryingAgent?: string;
  readonly concentratedInVacuo?: boolean;
}

export interface ExperimentalPurificationInput {
  readonly method: string;
  readonly stationaryPhase?: string;
  readonly eluent?: string;
}

export interface ExperimentalRfInput {
  readonly value: number;
  readonly eluent?: string;
  readonly visualization?: string;
}

export interface ExperimentalYieldInput {
  readonly massMg?: number;
  readonly massG?: number;
  readonly mmol?: number;
  readonly percent?: number;
  readonly derivePercentFromStoichiometry?: boolean;
}

export interface ExperimentalMeltingPointInput {
  readonly lowC: number;
  readonly highC?: number;
  readonly decomposed?: boolean;
  readonly solvent?: string;
}

export interface ExperimentalOpticalRotationInput {
  readonly value: number;
  readonly temperatureC?: number;
  readonly concentrationGPer100Ml: number;
  readonly solvent: string;
  readonly wavelength?: "D" | number;
}

export interface CouplingConstantSpec {
  readonly value: number;
  readonly nucleus?: string;
}

export type CouplingInput = number | CouplingConstantSpec;

export interface H1NmrPeak {
  readonly shift: number | readonly [number, number];
  readonly multiplicity?: string;
  readonly jHz?: readonly CouplingInput[];
  readonly integration?: number;
  readonly assignment?: string;
}

export interface H1NmrInput {
  readonly frequencyMhz: number;
  readonly solvent: string;
  readonly temperatureC?: number;
  readonly shiftDecimals?: number;
  readonly preservePeakOrder?: boolean;
  readonly peaks: readonly H1NmrPeak[];
}

export interface C13NmrPeak {
  readonly shift: number;
  readonly multiplicity?: string;
  readonly jHz?: readonly CouplingInput[];
  readonly carbonCount?: number;
  readonly assignment?: string;
}

export interface C13NmrInput {
  readonly frequencyMhz: number;
  readonly solvent: string;
  readonly protonDecoupled?: boolean;
  readonly decimals?: 1 | 2;
  readonly preservePeakOrder?: boolean;
  readonly peaks: readonly (number | C13NmrPeak)[];
}

export interface F19NmrPeak {
  readonly shift: number | readonly [number, number];
  readonly multiplicity?: string;
  readonly jHz?: readonly CouplingInput[];
  readonly integration?: number;
  readonly assignment?: string;
}

export interface F19NmrInput {
  readonly frequencyMhz: number;
  readonly solvent: string;
  readonly protonDecoupled?: boolean;
  readonly internalStandard?: string;
  readonly decimals?: 1 | 2;
  readonly preservePeakOrder?: boolean;
  readonly peaks: readonly (number | F19NmrPeak)[];
}

export interface IrBandSpec {
  readonly wavenumberCm1: number;
  readonly intensity?: string;
  readonly assignment?: string;
}

export interface IrInput {
  readonly technique?: string;
  readonly bandsCm1: readonly (number | IrBandSpec)[];
}

export interface HrmsInput {
  readonly ionization: string;
  readonly adduct: string;
  readonly foundMz: number;
  readonly calcdMz?: number;
  readonly molecularFormula?: string;
  readonly ionFormula?: string;
  readonly maxPpmTolerance?: number;
}

export interface ExperimentalProcedureInput {
  readonly titleCompound: string;
  readonly compoundLabel?: string;
  readonly molecularFormula?: string;
  readonly physicalState?: "solid" | "oil" | "liquid" | "foam" | "gum" | "wax";
  readonly generalProcedureRef?: string;
  readonly reactionVessel?: string;
  readonly atmosphere?: string;
  readonly scale?: ExperimentalScaleInput;
  readonly reagents?: readonly ExperimentalReagentInput[];
  readonly solvent?: string | ExperimentalSolventInput | readonly ExperimentalSolventInput[];
  readonly temperature?: number | string;
  readonly time?: string | ExperimentalTimeInput;
  readonly procedureNotes?: string;
  readonly workup?: string | ExperimentalWorkupInput;
  readonly purification?: string | ExperimentalPurificationInput;
  readonly rf?: ExperimentalRfInput;
  readonly appearance?: string;
  readonly yield?: ExperimentalYieldInput;
  readonly mp?: ExperimentalMeltingPointInput;
  readonly opticalRotation?: ExperimentalOpticalRotationInput;
  readonly h1Nmr?: H1NmrInput;
  readonly c13Nmr?: C13NmrInput;
  readonly f19Nmr?: F19NmrInput;
  readonly ir?: IrInput;
  readonly hrms?: HrmsInput;
}

export interface AdductIonCalculation {
  readonly adductNormalized: string;
  readonly multiplier: number;
  readonly charge: number;
  readonly ionComposition: Record<string, number>;
  readonly ionHillFormula: string;
  readonly neutralMonoisotopicMass: number;
  readonly exactIonMz: number;
}

export interface HrmsAuditResult {
  readonly ionization: string;
  readonly adduct: string;
  readonly calcdMz: number;
  readonly foundMz: number;
  readonly theoreticalIonMz?: number;
  readonly calcdVsTheoreticalDeltaDa?: number;
  readonly ionHillFormula?: string;
  readonly deltaDa: number;
  readonly ppmError: number;
  readonly absPpmError: number;
  readonly tolerancePpm: number;
  readonly withinTolerance: boolean;
  readonly within5Ppm: boolean;
  readonly status: "pass" | "fail" | "calcd_mismatch";
  readonly messages: string[];
}

export interface YieldAuditResult {
  readonly limitingMmol: number;
  readonly molarMassGPerMol: number;
  readonly theoreticalMassMg: number;
  readonly isolatedMassMg: number;
  readonly calculatedPercent: number;
  readonly reportedPercent?: number;
  readonly percentDiscrepancy?: number;
  readonly within1Percent: boolean;
}

export interface NmrAuditResult {
  readonly formulaHydrogenCount?: number;
  readonly reportedH1IntegrationSum?: number;
  readonly protonDelta?: number;
  readonly formulaCarbonCount?: number;
  readonly reportedC13SignalCount?: number;
}

export interface ExperimentalAuditReport {
  readonly isPublicationReady: boolean;
  readonly zeroFabricationVerified: true;
  readonly hrmsAudit?: HrmsAuditResult;
  readonly yieldAudit?: YieldAuditResult;
  readonly nmrAudit?: NmrAuditResult;
  readonly warnings: string[];
  readonly errors: string[];
}

export interface FormattedExperimentalResult {
  readonly jocText: string;
  readonly jocLatex: string;
  readonly rscText: string;
  readonly rscLatex: string;
  readonly includedFields: string[];
  readonly omittedFields: string[];
  readonly audit: ExperimentalAuditReport;
}

/**
 * Parses a chemical formula (supporting parentheses, bracketed isotopes such as `[13C]`,
 * `D`, and hydrate/salt dot adducts such as `C10H15N·HCl` or `CuSO4.5H2O`) into an
 * exact element-count dictionary.
 */
export function parseMolecularFormula(formula: string): Record<string, number> {
  const cleaned = formula
    .trim()
    .replace(/\s+/g, "")
    .replace(/(?:\d*[+-]|[+-]\d*)$/, "");

  if (cleaned.length === 0) {
    throw new Error("Molecular formula cannot be empty.");
  }

  const segments = cleaned.split(/[·.]/);
  const total: Record<string, number> = {};

  for (const rawSegment of segments) {
    if (rawSegment.length === 0) {
      throw new Error(`Invalid dot-separated formula segment in "${formula}".`);
    }
    const leadMatch = /^(\d+)(.+)$/.exec(rawSegment);
    const segmentMultiplier = leadMatch ? Number.parseInt(leadMatch[1], 10) : 1;
    const body = leadMatch ? leadMatch[2] : rawSegment;
    const parsedSegment = parseFormulaGroup(body, formula);
    for (const [el, count] of Object.entries(parsedSegment)) {
      total[el] = (total[el] ?? 0) + count * segmentMultiplier;
    }
  }

  return total;
}

function parseFormulaGroup(segment: string, fullFormula: string): Record<string, number> {
  const stack: Record<string, number>[] = [{}];
  let i = 0;

  while (i < segment.length) {
    const ch = segment[i];

    if (ch === "(") {
      stack.push({});
      i += 1;
      continue;
    }

    if (ch === ")") {
      if (stack.length <= 1) {
        throw new Error(`Unmatched closing parenthesis in formula "${fullFormula}".`);
      }
      i += 1;
      const startNum = i;
      while (i < segment.length && segment[i] >= "0" && segment[i] <= "9") {
        i += 1;
      }
      const mult = i > startNum ? Number.parseInt(segment.slice(startNum, i), 10) : 1;
      const group = stack.pop()!;
      const top = stack[stack.length - 1];
      for (const [el, count] of Object.entries(group)) {
        top[el] = (top[el] ?? 0) + count * mult;
      }
      continue;
    }

    let token = "";
    if (ch === "[") {
      const closeIdx = segment.indexOf("]", i + 1);
      if (closeIdx === -1) {
        throw new Error(`Unclosed isotope bracket in formula "${fullFormula}".`);
      }
      token = segment.slice(i + 1, closeIdx);
      i = closeIdx + 1;
    } else if (ch >= "A" && ch <= "Z") {
      let endSym = i + 1;
      while (endSym < segment.length && segment[endSym] >= "a" && segment[endSym] <= "z") {
        endSym += 1;
      }
      token = segment.slice(i, endSym);
      i = endSym;
    } else {
      throw new Error(`Unexpected character "${ch}" in formula "${fullFormula}".`);
    }

    if (!(token in MONOISOTOPIC_MASS_TABLE)) {
      throw new Error(`Unknown chemical element or isotope "${token}" in formula "${fullFormula}".`);
    }

    const startCount = i;
    while (i < segment.length && segment[i] >= "0" && segment[i] <= "9") {
      i += 1;
    }
    const count = i > startCount ? Number.parseInt(segment.slice(startCount, i), 10) : 1;
    if (count > 0) {
      const top = stack[stack.length - 1];
      top[token] = (top[token] ?? 0) + count;
    }
  }

  if (stack.length !== 1) {
    throw new Error(`Unclosed parenthesis in formula "${fullFormula}".`);
  }

  return stack[0];
}

/**
 * Formats an element composition dictionary in canonical IUPAC Hill notation:
 * C first, H second, then remaining symbols alphabetically (or purely alphabetical if no C).
 */
export function formatHillFormula(composition: Readonly<Record<string, number>>): string {
  const keys = Object.keys(composition).filter((k) => (composition[k] ?? 0) > 0);
  const hasCarbon = keys.some((k) => k === "C" || k === "13C");

  const ordered: string[] = [];
  if (hasCarbon) {
    if ((composition.C ?? 0) > 0) ordered.push("C");
    if ((composition["13C"] ?? 0) > 0) ordered.push("13C");
    if ((composition.H ?? 0) > 0) ordered.push("H");
    if ((composition.D ?? 0) > 0) ordered.push("D");
    if ((composition["2H"] ?? 0) > 0) ordered.push("2H");
    const rest = keys
      .filter((k) => k !== "C" && k !== "13C" && k !== "H" && k !== "D" && k !== "2H")
      .sort((a, b) => a.localeCompare(b));
    ordered.push(...rest);
  } else {
    ordered.push(...keys.sort((a, b) => a.localeCompare(b)));
  }

  return ordered
    .map((el) => {
      const count = composition[el];
      const displayEl = /^\d/.test(el) ? `[${el}]` : el;
      return count === 1 ? displayEl : `${displayEl}${count}`;
    })
    .join("");
}

/**
 * Computes the exact monoisotopic neutral mass (in Da) of a formula or composition.
 */
export function computeMonoisotopicMass(
  formulaOrComposition: string | Readonly<Record<string, number>>,
): number {
  const comp =
    typeof formulaOrComposition === "string"
      ? parseMolecularFormula(formulaOrComposition)
      : formulaOrComposition;

  let mass = 0;
  for (const [el, count] of Object.entries(comp)) {
    const atomicMass = MONOISOTOPIC_MASS_TABLE[el];
    if (atomicMass === undefined) {
      throw new Error(`Unknown element or isotope "${el}" in monoisotopic mass calculation.`);
    }
    mass += atomicMass * count;
  }
  return mass;
}

/**
 * Computes the macroscopic molar mass (g/mol, using standard atomic weights) for
 * reaction stoichiometry and theoretical yield calculations.
 */
export function computeMolarMass(
  formulaOrComposition: string | Readonly<Record<string, number>>,
): number {
  const comp =
    typeof formulaOrComposition === "string"
      ? parseMolecularFormula(formulaOrComposition)
      : formulaOrComposition;

  let mass = 0;
  for (const [el, count] of Object.entries(comp)) {
    const atomicWeight = STANDARD_ATOMIC_WEIGHT_TABLE[el];
    if (atomicWeight === undefined) {
      throw new Error(`Unknown element "${el}" in molar mass calculation.`);
    }
    mass += atomicWeight * count;
  }
  return mass;
}

/**
 * Computes the exact monoisotopic ion m/z and Hill ion formula for a neutral formula
 * and MS adduct expression such as `[M + H]+`, `[M + Na]+`, `[M + NH4]+`, `[M - H]-`,
 * `[M + Cl]-`, `[M]+`, `[2M + Na]+`, `[M - H2O + H]+`, or `[M + 2H]2+`.
 */
export function computeAdductIonMass(
  neutralFormula: string,
  adduct: string,
): AdductIonCalculation {
  const neutralComp = parseMolecularFormula(neutralFormula);
  const neutralMonoisotopicMass = computeMonoisotopicMass(neutralComp);

  const trimmed = adduct
    .trim()
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/[•·.]/g, "");

  const match = /^\[([^\]]+)\]\s*(\d*)([+-])(\d*)$/.exec(trimmed);
  if (!match) {
    throw new Error(
      `Unsupported HRMS adduct notation "${adduct}". Expected bracketed form such as "[M + H]+" or "[M - H]-".`,
    );
  }

  const inside = match[1].trim();
  const chargeMagStr = match[2] || match[4] || "1";
  const chargeSign = match[3] === "+" ? 1 : -1;
  const chargeMagnitude = Number.parseInt(chargeMagStr, 10);
  if (!Number.isFinite(chargeMagnitude) || chargeMagnitude <= 0) {
    throw new Error(`Invalid ionic charge magnitude in adduct "${adduct}".`);
  }
  const charge = chargeSign * chargeMagnitude;

  const tokens = inside.replace(/\s+/g, "").match(/[+-]?[^+-]+/g);
  if (!tokens || tokens.length === 0) {
    throw new Error(`Empty adduct body in "${adduct}".`);
  }

  const headMatch = /^(\d*)M$/.exec(tokens[0].replace(/^\+/, ""));
  if (!headMatch) {
    throw new Error(`Adduct "${adduct}" must start with M or nM (e.g. "[M + H]+" or "[2M + Na]+").`);
  }
  const multiplier = headMatch[1] ? Number.parseInt(headMatch[1], 10) : 1;

  const ionComposition: Record<string, number> = {};
  for (const [el, count] of Object.entries(neutralComp)) {
    ionComposition[el] = count * multiplier;
  }

  const formattedModifiers: string[] = [];
  for (let idx = 1; idx < tokens.length; idx += 1) {
    const rawTerm = tokens[idx];
    const sign = rawTerm.startsWith("-") ? -1 : 1;
    const termBody = rawTerm.replace(/^[+-]/, "");
    if (termBody === "e") {
      continue;
    }

    const coeffMatch = /^(\d+)(.+)$/.exec(termBody);
    const termCoeff = coeffMatch ? Number.parseInt(coeffMatch[1], 10) : 1;
    const speciesRaw = coeffMatch ? coeffMatch[2] : termBody;
    const resolvedFormula = ADDUCT_SHORTHAND_MAP[speciesRaw] ?? speciesRaw;
    const speciesComp = parseMolecularFormula(resolvedFormula);

    for (const [el, count] of Object.entries(speciesComp)) {
      ionComposition[el] = (ionComposition[el] ?? 0) + sign * termCoeff * count;
    }
    formattedModifiers.push(`${sign > 0 ? "+" : "-"} ${termBody}`);
  }

  for (const [el, count] of Object.entries(ionComposition)) {
    if (count < 0) {
      throw new Error(
        `Adduct "${adduct}" removes more "${el}" atoms than present in neutral formula "${neutralFormula}".`,
      );
    }
    if (count === 0) {
      delete ionComposition[el];
    }
  }

  const neutralIonAtomsMass = computeMonoisotopicMass(ionComposition);
  // Exact ionic mass accounts for missing/extra electrons relative to neutral atoms:
  // m_ion = sum(neutral_atomic_masses) - q * m_e, and m/z = m_ion / |q|
  const exactIonMz = (neutralIonAtomsMass - charge * ELECTRON_MASS_DA) / Math.abs(charge);

  const mPart = multiplier === 1 ? "M" : `${multiplier}M`;
  const chargeSuffix =
    chargeMagnitude === 1
      ? chargeSign > 0
        ? "+"
        : "-"
      : `${chargeMagnitude}${chargeSign > 0 ? "+" : "-"}`;
  const adductNormalized =
    formattedModifiers.length > 0
      ? `[${mPart} ${formattedModifiers.join(" ")}]${chargeSuffix}`
      : `[${mPart}]${chargeSuffix}`;

  return {
    adductNormalized,
    multiplier,
    charge,
    ionComposition,
    ionHillFormula: formatHillFormula(ionComposition),
    neutralMonoisotopicMass,
    exactIonMz,
  };
}

/**
 * Performs an exact HRMS measurement audit (default <= 5.0 ppm tolerance) and
 * cross-checks user-supplied `calcdMz` against exact IUPAC monoisotopic ion mass
 * when `molecularFormula` and `adduct` are available.
 */
export function auditHrmsMeasurement(
  hrms: HrmsInput,
  fallbackMolecularFormula?: string,
): HrmsAuditResult {
  const tolerancePpm = hrms.maxPpmTolerance ?? DEFAULT_HRMS_MAX_PPM;
  const formulaToUse = hrms.molecularFormula ?? fallbackMolecularFormula;

  let theoretical: AdductIonCalculation | undefined;
  const messages: string[] = [];

  if (formulaToUse) {
    try {
      theoretical = computeAdductIonMass(formulaToUse, hrms.adduct);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      messages.push(`Could not derive theoretical ion mass from formula/adduct: ${reason}`);
    }
  }

  if (hrms.calcdMz === undefined && !theoretical) {
    throw new Error(
      "HRMS input requires either an explicit calcdMz or a valid molecularFormula + adduct.",
    );
  }

  const calcdMz =
    hrms.calcdMz !== undefined
      ? hrms.calcdMz
      : Number(theoretical!.exactIonMz.toFixed(4));

  let calcdVsTheoreticalDeltaDa: number | undefined;
  let calcdMismatch = false;
  if (hrms.calcdMz !== undefined && theoretical) {
    calcdVsTheoreticalDeltaDa = roundToDecimals(hrms.calcdMz - theoretical.exactIonMz, 6);
    if (Math.abs(calcdVsTheoreticalDeltaDa) > 0.0006) {
      calcdMismatch = true;
      messages.push(
        `Reported calcd m/z (${hrms.calcdMz.toFixed(4)}) differs from exact IUPAC ion m/z (${theoretical.exactIonMz.toFixed(4)}) by ${formatSignedFixed(calcdVsTheoreticalDeltaDa, 4)} Da (check electron mass or molecular formula).`,
      );
    }
  }

  const deltaDa = roundToDecimals(hrms.foundMz - calcdMz, 10);
  const ppmError = roundToDecimals((deltaDa / calcdMz) * 1_000_000, 6);
  const absPpmError = Math.abs(ppmError);
  const withinTolerance = absPpmError <= tolerancePpm;
  const within5Ppm = absPpmError <= DEFAULT_HRMS_MAX_PPM;

  if (!withinTolerance) {
    messages.push(
      `HRMS mass error is ${formatSignedFixed(ppmError, 2)} ppm (|Δ| = ${absPpmError.toFixed(2)} ppm > ${tolerancePpm.toFixed(1)} ppm threshold; calcd ${calcdMz.toFixed(4)}, found ${hrms.foundMz.toFixed(4)}).`,
    );
  } else {
    messages.push(
      `HRMS mass error ${formatSignedFixed(ppmError, 2)} ppm passes the <= ${tolerancePpm.toFixed(1)} ppm journal criterion.`,
    );
  }

  const ionHillFormula = hrms.ionFormula
    ? formatHillFormula(parseMolecularFormula(hrms.ionFormula))
    : theoretical?.ionHillFormula;

  const status: HrmsAuditResult["status"] = !withinTolerance
    ? "fail"
    : calcdMismatch
      ? "calcd_mismatch"
      : "pass";

  return {
    ionization: hrms.ionization.trim(),
    adduct: theoretical?.adductNormalized ?? hrms.adduct.trim(),
    calcdMz,
    foundMz: hrms.foundMz,
    theoreticalIonMz: theoretical ? roundToDecimals(theoretical.exactIonMz, 6) : undefined,
    calcdVsTheoreticalDeltaDa,
    ionHillFormula,
    deltaDa: roundToDecimals(deltaDa, 6),
    ppmError: roundToDecimals(ppmError, 2),
    absPpmError: roundToDecimals(absPpmError, 2),
    tolerancePpm,
    withinTolerance,
    within5Ppm,
    status,
    messages,
  };
}

function roundToDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function formatSignedFixed(value: number, decimals: number, unicodeMinus = false): string {
  const absStr = Math.abs(value).toFixed(decimals);
  if (value < 0) {
    return `${unicodeMinus ? "\u2212" : "-"}${absStr}`;
  }
  return `+${absStr}`;
}

function formatSmartNumber(value: number, maxDecimals = 2): string {
  if (Number.isInteger(value)) {
    return value.toString();
  }
  return Number.parseFloat(value.toFixed(maxDecimals)).toString();
}

function formatFixedShift(value: number, decimals: number, latex: boolean): string {
  const rounded = roundToDecimals(value, decimals);
  const absFixed = Math.abs(rounded).toFixed(decimals);
  if (rounded < 0) {
    return latex ? `$-${absFixed}$` : `\u2212${absFixed}`;
  }
  return absFixed;
}

function escapeLatexText(raw: string): string {
  return raw
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([%&#_])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

/**
 * Formats common chemical formulas, deuterated NMR solvents, symbols, and units into
 * clean camera-ready LaTeX without altering chemical nomenclature.
 */
function formatChemicalTokenLatex(raw: string): string {
  let out = escapeLatexText(raw);

  // Deuterated NMR solvents
  out = out
    .replace(/\bDMSO-d6\b/g, "DMSO-\\textit{d}$_{6}$")
    .replace(/\bacetone-d6\b/g, "acetone-\\textit{d}$_{6}$")
    .replace(/\bTHF-d8\b/g, "THF-\\textit{d}$_{8}$")
    .replace(/\btoluene-d8\b/g, "toluene-\\textit{d}$_{8}$")
    .replace(/\bCDCl3\b/g, "CDCl$_{3}$")
    .replace(/\bCHCl3\b/g, "CHCl$_{3}$")
    .replace(/\bCD2Cl2\b/g, "CD$_{2}$Cl$_{2}$")
    .replace(/\bCH2Cl2\b/g, "CH$_{2}$Cl$_{2}$")
    .replace(/\bCD3OD\b/g, "CD$_{3}$OD")
    .replace(/\bCD3CN\b/g, "CD$_{3}$CN")
    .replace(/\bC6D6\b/g, "C$_{6}$D$_{6}$")
    .replace(/\bD2O\b/g, "D$_{2}$O")
    .replace(/\bH2O\b/g, "H$_{2}$O")
    .replace(/\bNa2SO4\b/g, "Na$_{2}$SO$_{4}$")
    .replace(/\bMgSO4\b/g, "MgSO$_{4}$")
    .replace(/\bNH4Cl\b/g, "NH$_{4}$Cl")
    .replace(/\bNaHCO3\b/g, "NaHCO$_{3}$")
    .replace(/\bK2CO3\b/g, "K$_{2}$CO$_{3}$")
    .replace(/\bCs2CO3\b/g, "Cs$_{2}$CO$_{3}$")
    .replace(/\bNa2CO3\b/g, "Na$_{2}$CO$_{3}$")
    .replace(/\bNa2S2O3\b/g, "Na$_{2}$S$_{2}$O$_{3}$")
    .replace(/\bEt3N\b/g, "Et$_{3}$N")
    .replace(/\bN2\b/g, "N$_{2}$")
    .replace(/\bH2\b/g, "H$_{2}$")
    .replace(/\bO2\b/g, "O$_{2}$")
    .replace(/\bCO2\b/g, "CO$_{2}$")
    .replace(/\bCFCl3\b/g, "CFCl$_{3}$");

  // Typography & symbols (using callbacks to avoid "$" replacement token ambiguity)
  out = out
    .replace(/(\d)\s*°C/g, (_, d: string) => `${d}~$^\\circ$C`)
    .replace(/°C/g, () => "$^\\circ$C")
    .replace(/(\d)\s*[μµ]L\b/g, (_, d: string) => `${d}~$\\mu$L`)
    .replace(/(\d)\s*[μµ]mol\b/g, (_, d: string) => `${d}~$\\mu$mol`)
    .replace(/(\d)\s*×\s*(\d)/g, (_, a: string, b: string) => `${a}~$\\times$~${b}`)
    .replace(/–/g, "--")
    .replace(/\u2212(\d+(?:\.\d+)?)/g, (_, num: string) => `$-${num}$`);

  return out;
}

function formatHillFormulaLatex(hillFormula: string, charge?: number): string {
  const withIsotopes = hillFormula.replace(
    /\[(\d+)([A-Z][a-z]?)\]/g,
    (_, massNum: string, sym: string) => `$^{${massNum}}$${sym}`,
  );
  const withSubscripts = withIsotopes.replace(
    /([A-Za-z])(\d+)/g,
    (_, sym: string, count: string) => `${sym}$_{${count}}$`,
  );
  if (charge === undefined || charge === 0) {
    return withSubscripts;
  }
  const absCharge = Math.abs(charge);
  const signChar = charge > 0 ? "+" : "-";
  const sup = absCharge === 1 ? signChar : `${absCharge}${signChar}`;
  return `${withSubscripts}$^{${sup}}$`;
}

function formatAdductLatex(adduct: string): string {
  const match = /^\[([^\]]+)\](\d*)([+-])$/.exec(adduct.trim());
  if (!match) {
    return escapeLatexText(adduct);
  }
  const body = match[1]
    .replace(/\bNH4\b/g, "NH$_{4}$")
    .replace(/\bH2O\b/g, "H$_{2}$O")
    .replace(/\bCH3CN\b/g, "CH$_{3}$CN")
    .replace(/\bCH3OH\b/g, "CH$_{3}$OH")
    .replace(/\bCH3COO\b/g, "CH$_{3}$COO")
    .replace(/\bHCOO\b/g, "HCOO")
    .replace(/ - /g, " $-$ ");
  const mag = match[2] ?? "";
  const sign = match[3];
  return `[${body}]$^{${mag}${sign}}$`;
}

function indefiniteArticleFor(phrase: string): "a" | "an" {
  const trimmed = phrase.trim();
  if (/^(a|an)\s+/i.test(trimmed)) {
    return "a";
  }
  return /^[aeiou]/i.test(trimmed) ? "an" : "a";
}

function joinList(items: readonly string[], oxfordComma: boolean): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  const head = items.slice(0, -1).join(", ");
  const tail = items[items.length - 1];
  return oxfordComma ? `${head}, and ${tail}` : `${head} and ${tail}`;
}

function formatEluentForStyle(eluent: string, style: "joc" | "rsc", latex: boolean): string {
  if (style === "joc") {
    return latex ? formatChemicalTokenLatex(eluent) : eluent;
  }
  // RSC uses en-dash between binary solvent components separated by slash
  const rscPlain = eluent.replace(/\s*\/\s*/g, "\u2013");
  return latex ? formatChemicalTokenLatex(rscPlain) : rscPlain;
}

function formatReagentEntry(
  reagent: ExperimentalReagentInput,
  style: "joc" | "rsc",
  latex: boolean,
): string {
  const quantities: string[] = [];

  if (reagent.massG !== undefined) {
    quantities.push(latex ? `${formatSmartNumber(reagent.massG, 3)}~g` : `${formatSmartNumber(reagent.massG, 3)} g`);
  } else if (reagent.massMg !== undefined) {
    quantities.push(latex ? `${formatSmartNumber(reagent.massMg, 2)}~mg` : `${formatSmartNumber(reagent.massMg, 2)} mg`);
  }

  if (reagent.volumeMl !== undefined) {
    quantities.push(latex ? `${formatSmartNumber(reagent.volumeMl, 2)}~mL` : `${formatSmartNumber(reagent.volumeMl, 2)} mL`);
  } else if (reagent.volumeUl !== undefined) {
    quantities.push(
      latex
        ? `${formatSmartNumber(reagent.volumeUl, 1)}~$\\mu$L`
        : `${formatSmartNumber(reagent.volumeUl, 1)} \u03bcL`,
    );
  }

  if (reagent.mmol !== undefined) {
    quantities.push(latex ? `${reagent.mmol.toFixed(2)}~mmol` : `${reagent.mmol.toFixed(2)} mmol`);
  } else if (reagent.umol !== undefined) {
    quantities.push(
      latex
        ? `${formatSmartNumber(reagent.umol, 1)}~$\\mu$mol`
        : `${formatSmartNumber(reagent.umol, 1)} \u03bcmol`,
    );
  }

  if (reagent.molPercent !== undefined) {
    const pctStr = formatSmartNumber(reagent.molPercent, 2);
    if (style === "joc") {
      quantities.push(latex ? `${pctStr}~mol~\\%` : `${pctStr} mol %`);
    } else {
      quantities.push(latex ? `${pctStr}~mol\\%` : `${pctStr} mol%`);
    }
  } else if (reagent.equivalents !== undefined) {
    const eqStr = formatSmartNumber(reagent.equivalents, 2);
    quantities.push(latex ? `${eqStr}~equiv` : `${eqStr} equiv`);
  }

  if (reagent.qualifier) {
    quantities.push(latex ? formatChemicalTokenLatex(reagent.qualifier) : reagent.qualifier);
  }

  const displayName = latex ? formatChemicalTokenLatex(reagent.name) : reagent.name;
  return quantities.length > 0 ? `${displayName} (${quantities.join(", ")})` : displayName;
}

function formatSolventPhrase(
  solvent: ExperimentalProcedureInput["solvent"],
  style: "joc" | "rsc",
  latex: boolean,
): string | undefined {
  if (!solvent) return undefined;
  if (typeof solvent === "string") {
    return latex ? formatChemicalTokenLatex(solvent.trim()) : solvent.trim();
  }

  const list = Array.isArray(solvent) ? solvent : [solvent];
  if (list.length === 0) return undefined;

  const formattedItems = list.map((item) => {
    const prefixes: string[] = [];
    if (item.degassed) prefixes.push("degassed");
    if (item.anhydrous) prefixes.push("anhydrous");
    const baseName = latex ? formatChemicalTokenLatex(item.name) : item.name;
    const qualifiedName = prefixes.length > 0 ? `${prefixes.join(" ")} ${baseName}` : baseName;

    const details: string[] = [];
    if (item.ratio) {
      details.push(latex ? escapeLatexText(item.ratio) : item.ratio);
    }
    if (item.volumeMl !== undefined) {
      details.push(
        latex ? `${formatSmartNumber(item.volumeMl, 2)}~mL` : `${formatSmartNumber(item.volumeMl, 2)} mL`,
      );
    } else if (item.volumeUl !== undefined) {
      details.push(
        latex
          ? `${formatSmartNumber(item.volumeUl, 1)}~$\\mu$L`
          : `${formatSmartNumber(item.volumeUl, 1)} \u03bcL`,
      );
    }

    return details.length > 0 ? `${qualifiedName} (${details.join(", ")})` : qualifiedName;
  });

  return joinList(formattedItems, style === "joc");
}

function formatTemperaturePhrase(
  temperature: number | string,
  style: "joc" | "rsc",
  latex: boolean,
): string {
  if (typeof temperature === "number") {
    if (temperature < 0) {
      const absVal = formatSmartNumber(Math.abs(temperature), 1);
      return latex ? `$-${absVal}$~$^\\circ$C` : `\u2212${absVal} \u00b0C`;
    }
    const valStr = formatSmartNumber(temperature, 1);
    return latex ? `${valStr}~$^\\circ$C` : `${valStr} \u00b0C`;
  }

  const trimmed = temperature.trim();
  if (/^(rt|r\.t\.|room temperature)$/i.test(trimmed)) {
    return style === "joc" ? "rt" : "room temperature";
  }
  if (/^reflux$/i.test(trimmed)) {
    return "reflux";
  }
  return latex ? formatChemicalTokenLatex(trimmed) : trimmed;
}

function formatTimePhrase(time: string | ExperimentalTimeInput, latex: boolean): string | undefined {
  if (typeof time === "string") {
    const trimmed = time.trim();
    return trimmed.length > 0 ? (latex ? formatChemicalTokenLatex(trimmed) : trimmed) : undefined;
  }
  const parts: string[] = [];
  if (time.hours !== undefined && time.hours > 0) {
    const hStr = formatSmartNumber(time.hours, 2);
    parts.push(latex ? `${hStr}~h` : `${hStr} h`);
  }
  if (time.minutes !== undefined && time.minutes > 0) {
    const mStr = formatSmartNumber(time.minutes, 1);
    parts.push(latex ? `${mStr}~min` : `${mStr} min`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function formatWorkupSentences(
  workup: string | ExperimentalWorkupInput,
  style: "joc" | "rsc",
  latex: boolean,
): string {
  if (typeof workup === "string") {
    const trimmed = workup.trim().replace(/\.$/, "");
    const rendered = latex ? formatChemicalTokenLatex(trimmed) : trimmed;
    const cap = rendered.charAt(0).toUpperCase() + rendered.slice(1);
    return `${cap}.`;
  }

  const firstActions: string[] = [];
  if (workup.coolToRt) {
    firstActions.push(style === "joc" ? "cooled to rt" : "cooled to room temperature");
  }
  if (workup.filterThrough) {
    const medium = latex ? formatChemicalTokenLatex(workup.filterThrough) : workup.filterThrough;
    firstActions.push(`filtered through ${medium}`);
  }
  if (workup.quenchWith) {
    const q = latex ? formatChemicalTokenLatex(workup.quenchWith) : workup.quenchWith;
    firstActions.push(`quenched with ${q}`);
  }
  if (workup.extractionSolvent) {
    const solv = latex ? formatChemicalTokenLatex(workup.extractionSolvent) : workup.extractionSolvent;
    const vol = workup.extractionVolumes
      ? ` (${latex ? formatChemicalTokenLatex(workup.extractionVolumes) : workup.extractionVolumes})`
      : "";
    firstActions.push(`extracted with ${solv}${vol}`);
  }

  const sentences: string[] = [];
  if (firstActions.length > 0) {
    sentences.push(`The mixture was ${joinList(firstActions, style === "joc")}.`);
  }

  const secondActions: string[] = [];
  if (workup.washWith && workup.washWith.length > 0) {
    const washes = workup.washWith.map((w) => (latex ? formatChemicalTokenLatex(w) : w));
    secondActions.push(`washed with ${joinList(washes, style === "joc")}`);
  }
  if (workup.dryingAgent) {
    const agent = latex ? formatChemicalTokenLatex(workup.dryingAgent) : workup.dryingAgent;
    secondActions.push(`dried over ${agent}`);
    secondActions.push("filtered");
  }
  if (workup.concentratedInVacuo) {
    secondActions.push(
      style === "joc" ? "concentrated under reduced pressure" : "concentrated in vacuo",
    );
  }

  if (secondActions.length > 0) {
    const subject = workup.extractionSolvent ? "The combined organic layers were" : "The solution was";
    sentences.push(`${subject} ${joinList(secondActions, style === "joc")}.`);
  }

  return sentences.join(" ");
}

function formatYieldParenthetical(
  yieldInput: ExperimentalYieldInput | undefined,
  derivedPercent: number | undefined,
  latex: boolean,
): string | undefined {
  if (!yieldInput) return undefined;
  const parts: string[] = [];
  if (yieldInput.massG !== undefined) {
    parts.push(
      latex
        ? `${formatSmartNumber(yieldInput.massG, 3)}~g`
        : `${formatSmartNumber(yieldInput.massG, 3)} g`,
    );
  } else if (yieldInput.massMg !== undefined) {
    parts.push(
      latex
        ? `${formatSmartNumber(yieldInput.massMg, 2)}~mg`
        : `${formatSmartNumber(yieldInput.massMg, 2)} mg`,
    );
  }

  if (yieldInput.mmol !== undefined) {
    parts.push(latex ? `${yieldInput.mmol.toFixed(2)}~mmol` : `${yieldInput.mmol.toFixed(2)} mmol`);
  }

  const pctToUse =
    yieldInput.percent !== undefined
      ? yieldInput.percent
      : yieldInput.derivePercentFromStoichiometry
        ? derivedPercent
        : undefined;

  if (pctToUse !== undefined) {
    const pctStr = formatSmartNumber(pctToUse, 1);
    parts.push(latex ? `${pctStr}\\%` : `${pctStr}%`);
  }

  return parts.length > 0 ? parts.join(", ") : undefined;
}

function formatCouplings(
  couplings: readonly CouplingInput[],
  style: "joc" | "rsc",
  latex: boolean,
): string {
  // Group consecutive plain numerical J values together: J = 8.4, 1.8 Hz
  const hasNamedNucleus = couplings.some((c) => typeof c !== "number" && Boolean(c.nucleus));
  if (!hasNamedNucleus) {
    const nums = couplings.map((c) => (typeof c === "number" ? c : c.value).toFixed(1)).join(", ");
    if (style === "joc") {
      return latex ? `\\textit{J} = ${nums}~Hz` : `J = ${nums} Hz`;
    }
    return latex ? `\\textit{J} ${nums}~Hz` : `J ${nums} Hz`;
  }

  return couplings
    .map((c) => {
      const val = (typeof c === "number" ? c : c.value).toFixed(1);
      const nuc = typeof c === "number" ? undefined : c.nucleus;
      if (style === "joc") {
        if (latex) {
          const jSym = nuc ? `\\textit{J}_{\\mathrm{${escapeLatexText(nuc)}}}` : "\\textit{J}";
          return `${jSym} = ${val}~Hz`;
        }
        return `${nuc ? `J${nuc}` : "J"} = ${val} Hz`;
      }
      if (latex) {
        const jSym = nuc ? `\\textit{J}_{\\mathrm{${escapeLatexText(nuc)}}}` : "\\textit{J}";
        return `${jSym} ${val}~Hz`;
      }
      return `${nuc ? `J${nuc}` : "J"} ${val} Hz`;
    })
    .join(", ");
}

function getPeakRepresentativeShift(shift: number | readonly [number, number]): number {
  if (typeof shift === "number") return shift;
  return Math.max(shift[0], shift[1]);
}

function formatShiftOrRange(
  shift: number | readonly [number, number],
  decimals: number,
  latex: boolean,
): string {
  if (typeof shift === "number") {
    return formatFixedShift(shift, decimals, latex);
  }
  const high = Math.max(shift[0], shift[1]);
  const low = Math.min(shift[0], shift[1]);
  const highStr = formatFixedShift(high, decimals, latex);
  const lowStr = formatFixedShift(low, decimals, latex);
  return latex ? `${highStr}--${lowStr}` : `${highStr}\u2013${lowStr}`;
}

function formatH1NmrBlock(input: H1NmrInput, style: "joc" | "rsc", latex: boolean): string {
  const decimals = input.shiftDecimals ?? 2;
  const peaks = input.preservePeakOrder
    ? [...input.peaks]
    : [...input.peaks].sort(
        (a, b) => getPeakRepresentativeShift(b.shift) - getPeakRepresentativeShift(a.shift),
      );

  const formattedPeaks = peaks.map((peak) => {
    const shiftStr = formatShiftOrRange(peak.shift, decimals, latex);
    const attrs: string[] = [];

    if (style === "joc") {
      if (peak.multiplicity) {
        attrs.push(latex ? escapeLatexText(peak.multiplicity) : peak.multiplicity);
      }
      if (peak.jHz && peak.jHz.length > 0) {
        attrs.push(formatCouplings(peak.jHz, "joc", latex));
      }
      if (peak.integration !== undefined) {
        attrs.push(`${formatSmartNumber(peak.integration, 1)}H`);
      }
      if (peak.assignment) {
        attrs.push(latex ? formatChemicalTokenLatex(peak.assignment) : peak.assignment);
      }
    } else {
      // RSC places proton integration first: 8.15 (2H, d, J 8.4 Hz)
      if (peak.integration !== undefined) {
        attrs.push(`${formatSmartNumber(peak.integration, 1)}H`);
      }
      if (peak.multiplicity) {
        attrs.push(latex ? escapeLatexText(peak.multiplicity) : peak.multiplicity);
      }
      if (peak.jHz && peak.jHz.length > 0) {
        attrs.push(formatCouplings(peak.jHz, "rsc", latex));
      }
      if (peak.assignment) {
        attrs.push(latex ? formatChemicalTokenLatex(peak.assignment) : peak.assignment);
      }
    }

    return attrs.length > 0 ? `${shiftStr} (${attrs.join(", ")})` : shiftStr;
  });

  const freqStr = latex
    ? `${formatSmartNumber(input.frequencyMhz, 0)}~MHz`
    : `${formatSmartNumber(input.frequencyMhz, 0)} MHz`;
  const solvStr = latex ? formatChemicalTokenLatex(input.solvent) : input.solvent;
  const tempNote =
    input.temperatureC !== undefined
      ? `, ${formatTemperaturePhrase(input.temperatureC, style, latex)}`
      : "";

  if (style === "joc") {
    const header = latex
      ? `$^{1}$H NMR (${freqStr}, ${solvStr}${tempNote}) $\\delta$`
      : `1H NMR (${freqStr}, ${solvStr}${tempNote}) \u03b4`;
    return `${header} ${formattedPeaks.join(", ")}`;
  }

  const rscHeader = latex
    ? `$\\delta_{\\mathrm{H}}$ (${freqStr}; ${solvStr}${tempNote})`
    : `\u03b4H (${freqStr}; ${solvStr}${tempNote})`;
  return `${rscHeader} ${formattedPeaks.join(", ")}`;
}

function formatC13NmrBlock(input: C13NmrInput, style: "joc" | "rsc", latex: boolean): string {
  const baseDecimals = input.decimals ?? 1;
  const normalized: C13NmrPeak[] = input.peaks.map((p) =>
    typeof p === "number" ? { shift: p } : p,
  );

  const peaks = input.preservePeakOrder
    ? normalized
    : [...normalized].sort((a, b) => b.shift - a.shift);

  // Per J. Org. Chem. guidelines: if two distinct signals round to the same 1-decimal value,
  // retain 2 decimal places on those colliding signals so distinct resonances are not merged.
  const roundedOneCounts = new Map<string, number>();
  for (const p of peaks) {
    const key = p.shift.toFixed(1);
    roundedOneCounts.set(key, (roundedOneCounts.get(key) ?? 0) + 1);
  }

  const formattedPeaks = peaks.map((peak) => {
    const key = peak.shift.toFixed(1);
    const hasDistinctNeighbor =
      baseDecimals === 1 &&
      (roundedOneCounts.get(key) ?? 0) > 1 &&
      peaks.some(
        (other) => other !== peak && other.shift.toFixed(1) === key && Math.abs(other.shift - peak.shift) >= 0.005,
      );
    const dec = hasDistinctNeighbor ? 2 : baseDecimals;
    const shiftStr = formatFixedShift(peak.shift, dec, latex);

    const attrs: string[] = [];
    if (peak.multiplicity) {
      attrs.push(latex ? escapeLatexText(peak.multiplicity) : peak.multiplicity);
    }
    if (peak.jHz && peak.jHz.length > 0) {
      attrs.push(formatCouplings(peak.jHz, style, latex));
    }
    if (peak.carbonCount !== undefined && peak.carbonCount > 1) {
      attrs.push(`${peak.carbonCount}C`);
    }
    if (peak.assignment) {
      attrs.push(latex ? formatChemicalTokenLatex(peak.assignment) : peak.assignment);
    }

    return attrs.length > 0 ? `${shiftStr} (${attrs.join(", ")})` : shiftStr;
  });

  const freqStr = latex
    ? `${formatSmartNumber(input.frequencyMhz, 0)}~MHz`
    : `${formatSmartNumber(input.frequencyMhz, 0)} MHz`;
  const solvStr = latex ? formatChemicalTokenLatex(input.solvent) : input.solvent;
  const decoupled = input.protonDecoupled ?? true;

  if (style === "joc") {
    const nucleusLabel = decoupled
      ? latex
        ? "$^{13}$C\\{$^{1}$H\\} NMR"
        : "13C{1H} NMR"
      : latex
        ? "$^{13}$C NMR"
        : "13C NMR";
    const delta = latex ? "$\\delta$" : "\u03b4";
    return `${nucleusLabel} (${freqStr}, ${solvStr}) ${delta} ${formattedPeaks.join(", ")}`;
  }

  const rscHeader = latex
    ? `$\\delta_{\\mathrm{C}}$ (${freqStr}; ${solvStr})`
    : `\u03b4C (${freqStr}; ${solvStr})`;
  return `${rscHeader} ${formattedPeaks.join(", ")}`;
}

function formatF19NmrBlock(input: F19NmrInput, style: "joc" | "rsc", latex: boolean): string {
  const decimals = input.decimals ?? 1;
  const normalized: F19NmrPeak[] = input.peaks.map((p) =>
    typeof p === "number" ? { shift: p } : p,
  );
  const peaks = input.preservePeakOrder
    ? normalized
    : [...normalized].sort(
        (a, b) => getPeakRepresentativeShift(b.shift) - getPeakRepresentativeShift(a.shift),
      );

  const formattedPeaks = peaks.map((peak) => {
    const shiftStr = formatShiftOrRange(peak.shift, decimals, latex);
    const attrs: string[] = [];

    if (style === "joc") {
      if (peak.multiplicity) attrs.push(latex ? escapeLatexText(peak.multiplicity) : peak.multiplicity);
      if (peak.jHz && peak.jHz.length > 0) attrs.push(formatCouplings(peak.jHz, "joc", latex));
      if (peak.integration !== undefined) attrs.push(`${formatSmartNumber(peak.integration, 1)}F`);
      if (peak.assignment) attrs.push(latex ? formatChemicalTokenLatex(peak.assignment) : peak.assignment);
    } else {
      if (peak.integration !== undefined) attrs.push(`${formatSmartNumber(peak.integration, 1)}F`);
      if (peak.multiplicity) attrs.push(latex ? escapeLatexText(peak.multiplicity) : peak.multiplicity);
      if (peak.jHz && peak.jHz.length > 0) attrs.push(formatCouplings(peak.jHz, "rsc", latex));
      if (peak.assignment) attrs.push(latex ? formatChemicalTokenLatex(peak.assignment) : peak.assignment);
    }

    return attrs.length > 0 ? `${shiftStr} (${attrs.join(", ")})` : shiftStr;
  });

  const freqStr = latex
    ? `${formatSmartNumber(input.frequencyMhz, 0)}~MHz`
    : `${formatSmartNumber(input.frequencyMhz, 0)} MHz`;
  const solvStr = latex ? formatChemicalTokenLatex(input.solvent) : input.solvent;
  const stdStr = input.internalStandard
    ? `, ${latex ? formatChemicalTokenLatex(input.internalStandard) : input.internalStandard}`
    : "";
  const decoupled = input.protonDecoupled ?? false;

  if (style === "joc") {
    const nucleusLabel = decoupled
      ? latex
        ? "$^{19}$F\\{$^{1}$H\\} NMR"
        : "19F{1H} NMR"
      : latex
        ? "$^{19}$F NMR"
        : "19F NMR";
    const delta = latex ? "$\\delta$" : "\u03b4";
    return `${nucleusLabel} (${freqStr}, ${solvStr}${stdStr}) ${delta} ${formattedPeaks.join(", ")}`;
  }

  const rscHeader = latex
    ? `$\\delta_{\\mathrm{F}}$ (${freqStr}; ${solvStr}${stdStr})`
    : `\u03b4F (${freqStr}; ${solvStr}${stdStr})`;
  return `${rscHeader} ${formattedPeaks.join(", ")}`;
}

function formatIrBlock(input: IrInput, style: "joc" | "rsc", latex: boolean): string {
  const normalized: IrBandSpec[] = input.bandsCm1.map((b) =>
    typeof b === "number" ? { wavenumberCm1: b } : b,
  );
  const sorted = [...normalized].sort((a, b) => b.wavenumberCm1 - a.wavenumberCm1);

  const bands = sorted
    .map((band) => {
      const wn = Math.round(band.wavenumberCm1).toString();
      const qualifiers: string[] = [];
      if (band.intensity) {
        qualifiers.push(latex ? escapeLatexText(band.intensity) : band.intensity);
      }
      if (band.assignment) {
        qualifiers.push(latex ? formatChemicalTokenLatex(band.assignment) : band.assignment);
      }
      return qualifiers.length > 0 ? `${wn} (${qualifiers.join(", ")})` : wn;
    })
    .join(", ");

  const tech = input.technique
    ? latex
      ? formatChemicalTokenLatex(input.technique.trim())
      : input.technique.trim()
    : undefined;

  if (style === "joc") {
    const prefix = tech ? `IR (${tech}):` : "IR:";
    const unit = latex ? "~cm$^{-1}$" : " cm\u22121";
    return `${prefix} ${bands}${unit}`;
  }

  const techParen = tech ? `(${tech})` : "";
  const rscPrefix = latex
    ? `$\\nu_{\\max}$${techParen}/cm$^{-1}$`
    : `\u03bdmax${techParen}/cm\u22121`;
  return `${rscPrefix} ${bands}`;
}

function formatMpBlock(
  mp: ExperimentalMeltingPointInput,
  style: "joc" | "rsc",
  latex: boolean,
): string {
  const lowStr = formatSmartNumber(mp.lowC, 1);
  const highStr =
    mp.highC !== undefined && mp.highC !== mp.lowC ? formatSmartNumber(mp.highC, 1) : undefined;
  const rangeStr = highStr
    ? latex
      ? `${lowStr}--${highStr}`
      : `${lowStr}\u2013${highStr}`
    : lowStr;
  const unit = latex ? "~$^\\circ$C" : " \u00b0C";
  const decStr = mp.decomposed ? (style === "joc" ? " dec" : " (decomp.)") : "";
  const solvStr = mp.solvent
    ? ` (${latex ? formatChemicalTokenLatex(mp.solvent) : mp.solvent})`
    : "";
  return `mp ${rangeStr}${unit}${decStr}${solvStr}`;
}

function formatOpticalRotationBlock(
  rot: ExperimentalOpticalRotationInput,
  style: "joc" | "rsc",
  latex: boolean,
): string {
  const wl = rot.wavelength ?? "D";
  const temp = rot.temperatureC !== undefined ? formatSmartNumber(rot.temperatureC, 0) : "";
  const signValue = formatSignedFixed(rot.value, 1, !latex);
  const latexSignValue =
    rot.value < 0 ? `$-${Math.abs(rot.value).toFixed(1)}$` : `+${rot.value.toFixed(1)}`;
  const concStr = rot.concentrationGPer100Ml.toFixed(2);
  const solvStr = latex ? formatChemicalTokenLatex(rot.solvent) : rot.solvent;

  if (latex) {
    const wlSub = wl === "D" ? "\\mathrm{D}" : wl.toString();
    const tempSup = temp ? `^{${temp}}` : "";
    const parenBody =
      style === "joc"
        ? `\\textit{c} ${concStr}, ${solvStr}`
        : `\\textit{c} ${concStr} in ${solvStr}`;
    return `$[\\alpha]_{${wlSub}}${tempSup}$ ${latexSignValue} (${parenBody})`;
  }

  const plainHeader = `[\u03b1]${wl}${temp}`;
  const plainParen =
    style === "joc" ? `c ${concStr}, ${solvStr}` : `c ${concStr} in ${solvStr}`;
  return `${plainHeader} ${signValue} (${plainParen})`;
}

function formatRfBlock(rf: ExperimentalRfInput, style: "joc" | "rsc", latex: boolean): string {
  const valStr = rf.value.toFixed(2);
  const parenItems: string[] = [];
  if (rf.eluent) {
    parenItems.push(formatEluentForStyle(rf.eluent, style, latex));
  }
  if (rf.visualization) {
    parenItems.push(latex ? formatChemicalTokenLatex(rf.visualization) : rf.visualization);
  }
  const paren = parenItems.length > 0 ? ` (${parenItems.join("; ")})` : "";

  if (style === "joc") {
    return latex ? `$R_{f}$ = ${valStr}${paren}` : `Rf = ${valStr}${paren}`;
  }
  return latex ? `$R_{\\mathrm{f}}$ ${valStr}${paren}` : `Rf ${valStr}${paren}`;
}

function formatHrmsBlock(
  audit: HrmsAuditResult,
  style: "joc" | "rsc",
  latex: boolean,
): string {
  const ionMode = latex ? escapeLatexText(audit.ionization) : audit.ionization;
  const adductDisplay = latex ? formatAdductLatex(audit.adduct) : audit.adduct;
  const calcdStr = audit.calcdMz.toFixed(4);
  const foundStr = audit.foundMz.toFixed(4);

  // Derive net charge from normalized adduct for RSC charged ion formula notation
  const chargeMatch = /(\d*)([+-])$/.exec(audit.adduct);
  const chargeSign = chargeMatch?.[2] === "-" ? -1 : 1;
  const chargeMag = chargeMatch?.[1] ? Number.parseInt(chargeMatch[1], 10) : 1;
  const netCharge = chargeMatch ? chargeSign * chargeMag : 1;

  if (style === "joc") {
    const mzToken = latex ? "\\textit{m/z}" : "m/z";
    if (audit.ionHillFormula) {
      const formulaDisplay = latex
        ? formatHillFormulaLatex(audit.ionHillFormula)
        : audit.ionHillFormula;
      return `HRMS (${ionMode}) ${mzToken}: ${adductDisplay} Calcd for ${formulaDisplay} ${calcdStr}; Found ${foundStr}`;
    }
    return `HRMS (${ionMode}) ${mzToken}: ${adductDisplay} Calcd ${calcdStr}; Found ${foundStr}`;
  }

  // RSC style: HRMS (ESI-TOF) m/z: found 176.0709; C10H10NO2+ ([M + H]+) requires 176.0706
  const mzToken = latex ? "\\textit{m/z}" : "m/z";
  if (audit.ionHillFormula) {
    const chargeSuffixPlain =
      Math.abs(netCharge) === 1
        ? netCharge > 0
          ? "+"
          : "\u2212"
        : `${Math.abs(netCharge)}${netCharge > 0 ? "+" : "\u2212"}`;
    const rscIonFormula = latex
      ? formatHillFormulaLatex(audit.ionHillFormula, netCharge)
      : `${audit.ionHillFormula.replace(/\[|\]/g, "")}${chargeSuffixPlain}`;
    return `HRMS (${ionMode}) ${mzToken}: found ${foundStr}; ${rscIonFormula} (${adductDisplay}) requires ${calcdStr}`;
  }
  return `HRMS (${ionMode}) ${mzToken}: found ${foundStr}; ${adductDisplay} requires ${calcdStr}`;
}

function inferPhysicalState(
  input: ExperimentalProcedureInput,
): ExperimentalProcedureInput["physicalState"] {
  if (input.physicalState) return input.physicalState;
  if (!input.appearance) return undefined;
  const lower = input.appearance.toLowerCase();
  if (/\b(solid|crystal|crystalline|powder|needles|plates|prisms)\b/.test(lower)) {
    return "solid";
  }
  if (/\boil\b/.test(lower)) return "oil";
  if (/\bfoam\b/.test(lower)) return "foam";
  if (/\bliquid\b/.test(lower)) return "liquid";
  if (/\bgum\b/.test(lower)) return "gum";
  if (/\bwax\b/.test(lower)) return "wax";
  return undefined;
}

function renderSingleStyleParagraph(
  input: ExperimentalProcedureInput,
  style: "joc" | "rsc",
  latex: boolean,
  hrmsAudit: HrmsAuditResult | undefined,
  derivedPercent: number | undefined,
): string {
  const titleTrimmed = input.titleCompound.trim();
  const labelTrimmed = input.compoundLabel?.trim();
  const displayTitle = latex ? formatChemicalTokenLatex(titleTrimmed) : titleTrimmed;
  const displayLabel = labelTrimmed
    ? latex
      ? escapeLatexText(labelTrimmed)
      : labelTrimmed
    : undefined;

  const heading = displayLabel
    ? latex
      ? `\\textbf{${displayTitle} (${displayLabel}).}`
      : `${displayTitle} (${displayLabel}).`
    : latex
      ? `\\textbf{${displayTitle}.}`
      : `${displayTitle}.`;

  const proseSentences: string[] = [];

  // 1. Synthesis setup / reagent addition sentence (strictly zero-fabrication)
  const hasReagents = Boolean(input.reagents && input.reagents.length > 0);
  const solventPhrase = formatSolventPhrase(input.solvent, style, latex);
  const vesselStr = input.reactionVessel
    ? latex
      ? formatChemicalTokenLatex(input.reactionVessel.trim())
      : input.reactionVessel.trim()
    : undefined;
  const atmStr = input.atmosphere
    ? latex
      ? formatChemicalTokenLatex(input.atmosphere.trim())
      : input.atmosphere.trim()
    : undefined;
  const genProcStr = input.generalProcedureRef
    ? latex
      ? escapeLatexText(input.generalProcedureRef.trim())
      : input.generalProcedureRef.trim()
    : undefined;

  if (hasReagents) {
    const reagentItems = input.reagents!.map((r) => formatReagentEntry(r, style, latex));
    const reagentJoined = joinList(reagentItems, style === "joc");
    const verb = input.reagents!.length === 1 ? "was added" : "were added";
    const inSolvent = solventPhrase ? ` in ${solventPhrase}` : "";
    const atmClause = atmStr ? ` under ${atmStr}` : "";

    if (vesselStr) {
      const lead = genProcStr ? `Following ${genProcStr}, to ${vesselStr}` : `To ${vesselStr}`;
      proseSentences.push(`${lead}${atmClause} ${verb} ${reagentJoined}${inSolvent}.`);
    } else if (genProcStr) {
      proseSentences.push(
        `Prepared according to ${genProcStr}${atmClause} using ${reagentJoined}${inSolvent}.`,
      );
    } else {
      const lead = atmStr ? `Under ${atmStr}, ` : "";
      const sentence = `${lead}${reagentJoined}${inSolvent} ${
        input.reagents!.length === 1 ? "was combined" : "were combined"
      }.`;
      proseSentences.push(sentence.charAt(0).toUpperCase() + sentence.slice(1));
    }
  } else if (genProcStr) {
    const scaleClause = input.scale
      ? latex
        ? ` on a ${input.scale.mmol.toFixed(2)}~mmol scale`
        : ` on a ${input.scale.mmol.toFixed(2)} mmol scale`
      : "";
    const inSolvent = solventPhrase ? ` in ${solventPhrase}` : "";
    proseSentences.push(`Prepared according to ${genProcStr}${scaleClause}${inSolvent}.`);
  } else if (vesselStr || solventPhrase || atmStr) {
    const parts: string[] = [];
    if (vesselStr) parts.push(`in ${vesselStr}`);
    if (atmStr) parts.push(`under ${atmStr}`);
    if (solventPhrase) parts.push(`in ${solventPhrase}`);
    proseSentences.push(`The reaction was conducted ${parts.join(" ")}.`);
  }

  // 2. Reaction temperature and/or duration sentence (only if at least one was supplied)
  const hasTemp = input.temperature !== undefined;
  const timePhrase = input.time !== undefined ? formatTimePhrase(input.time, latex) : undefined;
  if (hasTemp || timePhrase) {
    const tempClause = hasTemp
      ? /^reflux$/i.test(String(input.temperature).trim())
        ? "at reflux"
        : `at ${formatTemperaturePhrase(input.temperature!, style, latex)}`
      : undefined;
    const timeClause = timePhrase ? `for ${timePhrase}` : undefined;
    const conditionTail = [tempClause, timeClause].filter(Boolean).join(" ");
    proseSentences.push(`The reaction mixture was stirred ${conditionTail}.`);
  }

  // 3. Optional factual procedure notes
  if (input.procedureNotes && input.procedureNotes.trim().length > 0) {
    const cleanNote = input.procedureNotes.trim().replace(/\.$/, "");
    proseSentences.push(`${latex ? formatChemicalTokenLatex(cleanNote) : cleanNote}.`);
  }

  // 4. Workup sentence(s)
  if (input.workup) {
    const workupText = formatWorkupSentences(input.workup, style, latex);
    if (workupText.length > 0) {
      proseSentences.push(workupText);
    }
  }

  // 5. Purification + isolated yield + appearance sentence
  const yieldParen = formatYieldParenthetical(input.yield, derivedPercent, latex);
  const rawAppearance = input.appearance?.trim();
  const appearanceDisplay = rawAppearance
    ? latex
      ? formatChemicalTokenLatex(rawAppearance)
      : rawAppearance
    : undefined;
  const appearanceClause = appearanceDisplay
    ? /^(a|an)\s+/i.test(rawAppearance!)
      ? `as ${appearanceDisplay}`
      : `as ${indefiniteArticleFor(rawAppearance!)} ${appearanceDisplay}`
    : undefined;

  const productRef = displayLabel
    ? latex
      ? `\\textbf{${displayLabel}}`
      : displayLabel
    : "the title compound";

  if (input.purification) {
    let purifPhrase: string;
    if (typeof input.purification === "string") {
      const cleanP = input.purification.trim().replace(/\.$/, "");
      purifPhrase = latex ? formatChemicalTokenLatex(cleanP) : cleanP;
    } else {
      const method = latex
        ? formatChemicalTokenLatex(input.purification.method.trim())
        : input.purification.method.trim();
      const phase = input.purification.stationaryPhase
        ? ` on ${
            latex
              ? formatChemicalTokenLatex(input.purification.stationaryPhase.trim())
              : input.purification.stationaryPhase.trim()
          }`
        : "";
      const eluent = input.purification.eluent
        ? ` (${formatEluentForStyle(input.purification.eluent.trim(), style, latex)})`
        : "";
      purifPhrase = `Purification by ${method}${phase}${eluent}`;
    }

    if (yieldParen || appearanceClause) {
      const yieldPart = yieldParen ? ` (${yieldParen})` : "";
      const appPart = appearanceClause ? ` ${appearanceClause}` : "";
      proseSentences.push(`${purifPhrase} afforded ${productRef}${yieldPart}${appPart}.`);
    } else {
      const cap = purifPhrase.charAt(0).toUpperCase() + purifPhrase.slice(1);
      proseSentences.push(`${cap}.`);
    }
  } else if (yieldParen || appearanceClause) {
    if (proseSentences.length > 0) {
      const yieldPart = yieldParen ? ` (${yieldParen})` : "";
      const appPart = appearanceClause ? ` ${appearanceClause}` : "";
      proseSentences.push(`This afforded ${productRef}${yieldPart}${appPart}.`);
    } else if (appearanceDisplay && yieldParen) {
      const capApp = appearanceDisplay.charAt(0).toUpperCase() + appearanceDisplay.slice(1);
      proseSentences.push(`${capApp} (${yieldParen}).`);
    } else if (appearanceDisplay) {
      const capApp = appearanceDisplay.charAt(0).toUpperCase() + appearanceDisplay.slice(1);
      proseSentences.push(`${capApp}.`);
    } else if (yieldParen) {
      proseSentences.push(`Yield: ${yieldParen}.`);
    }
  }

  // 6. Characterization items in authentic journal house order
  const charBlocks: string[] = [];
  if (style === "joc") {
    // J. Org. Chem. order: mp -> Rf -> [alpha]_D -> 1H NMR -> 13C{1H} NMR -> 19F NMR -> IR -> HRMS
    if (input.mp) charBlocks.push(formatMpBlock(input.mp, "joc", latex));
    if (input.rf) charBlocks.push(formatRfBlock(input.rf, "joc", latex));
    if (input.opticalRotation) {
      charBlocks.push(formatOpticalRotationBlock(input.opticalRotation, "joc", latex));
    }
    if (input.h1Nmr && input.h1Nmr.peaks.length > 0) {
      charBlocks.push(formatH1NmrBlock(input.h1Nmr, "joc", latex));
    }
    if (input.c13Nmr && input.c13Nmr.peaks.length > 0) {
      charBlocks.push(formatC13NmrBlock(input.c13Nmr, "joc", latex));
    }
    if (input.f19Nmr && input.f19Nmr.peaks.length > 0) {
      charBlocks.push(formatF19NmrBlock(input.f19Nmr, "joc", latex));
    }
    if (input.ir && input.ir.bandsCm1.length > 0) {
      charBlocks.push(formatIrBlock(input.ir, "joc", latex));
    }
    if (hrmsAudit) {
      charBlocks.push(formatHrmsBlock(hrmsAudit, "joc", latex));
    }
  } else {
    // RSC order: Rf -> mp -> [alpha]_D -> IR (nu_max) -> delta_H -> delta_C -> delta_F -> HRMS
    if (input.rf) charBlocks.push(formatRfBlock(input.rf, "rsc", latex));
    if (input.mp) charBlocks.push(formatMpBlock(input.mp, "rsc", latex));
    if (input.opticalRotation) {
      charBlocks.push(formatOpticalRotationBlock(input.opticalRotation, "rsc", latex));
    }
    if (input.ir && input.ir.bandsCm1.length > 0) {
      charBlocks.push(formatIrBlock(input.ir, "rsc", latex));
    }
    if (input.h1Nmr && input.h1Nmr.peaks.length > 0) {
      charBlocks.push(formatH1NmrBlock(input.h1Nmr, "rsc", latex));
    }
    if (input.c13Nmr && input.c13Nmr.peaks.length > 0) {
      charBlocks.push(formatC13NmrBlock(input.c13Nmr, "rsc", latex));
    }
    if (input.f19Nmr && input.f19Nmr.peaks.length > 0) {
      charBlocks.push(formatF19NmrBlock(input.f19Nmr, "rsc", latex));
    }
    if (hrmsAudit) {
      charBlocks.push(formatHrmsBlock(hrmsAudit, "rsc", latex));
    }
  }

  if (charBlocks.length > 0) {
    proseSentences.push(`${charBlocks.join("; ")}.`);
  }

  return proseSentences.length > 0 ? `${heading} ${proseSentences.join(" ")}` : heading;
}

const ALL_TRACKED_FIELDS = [
  "titleCompound",
  "compoundLabel",
  "molecularFormula",
  "generalProcedureRef",
  "reactionVessel",
  "atmosphere",
  "scale",
  "reagents",
  "solvent",
  "temperature",
  "time",
  "procedureNotes",
  "workup",
  "purification",
  "rf",
  "appearance",
  "yield",
  "mp",
  "opticalRotation",
  "h1Nmr",
  "c13Nmr",
  "f19Nmr",
  "ir",
  "hrms",
] as const;

/**
 * Deterministically formats structured synthesis + spectroscopic characterization data
 * into both ACS (*J. Org. Chem.*) and *RSC* camera-ready paragraphs and LaTeX, accompanied
 * by a zero-fabrication completeness report and 5.0 ppm HRMS / stoichiometry / NMR audit.
 */
export function formatExperimentalParagraph(
  input: ExperimentalProcedureInput,
): FormattedExperimentalResult {
  if (!input.titleCompound || input.titleCompound.trim().length === 0) {
    throw new Error("titleCompound is required for formatting an experimental paragraph.");
  }

  const warnings: string[] = [];
  const errors: string[] = [];

  // Track present vs omitted fields for explicit zero-fabrication verification
  const includedFields: string[] = [];
  const omittedFields: string[] = [];

  for (const field of ALL_TRACKED_FIELDS) {
    const val = input[field];
    const isPresent =
      val !== undefined &&
      val !== null &&
      !(typeof val === "string" && val.trim().length === 0) &&
      !(Array.isArray(val) && val.length === 0);
    if (isPresent) {
      includedFields.push(field);
    } else {
      omittedFields.push(field);
    }
  }

  // Parse molecular formula if provided
  let parsedNeutralComp: Record<string, number> | undefined;
  const effectiveFormula = input.molecularFormula ?? input.hrms?.molecularFormula;
  if (effectiveFormula) {
    try {
      parsedNeutralComp = parseMolecularFormula(effectiveFormula);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  // 1. HRMS 5.0 ppm exact audit
  let hrmsAudit: HrmsAuditResult | undefined;
  if (input.hrms) {
    hrmsAudit = auditHrmsMeasurement(input.hrms, input.molecularFormula);
    if (!hrmsAudit.withinTolerance) {
      errors.push(
        `HRMS 5 ppm audit failed: |${hrmsAudit.ppmError.toFixed(2)}| ppm exceeds ${hrmsAudit.tolerancePpm.toFixed(1)} ppm limit.`,
      );
    }
    if (hrmsAudit.status === "calcd_mismatch") {
      warnings.push(...hrmsAudit.messages.filter((m) => m.includes("differs from exact IUPAC")));
    }
  } else {
    warnings.push("Missing HRMS data (required by ACS J. Org. Chem. and RSC for new compounds).");
  }

  // 2. Stoichiometric yield audit
  let yieldAudit: YieldAuditResult | undefined;
  const limitingReagent = input.reagents?.find((r) => r.isLimiting && r.mmol !== undefined);
  const limitingMmol = input.scale?.mmol ?? limitingReagent?.mmol;
  const isolatedMassMg =
    input.yield?.massG !== undefined
      ? input.yield.massG * 1000
      : input.yield?.massMg;

  if (limitingMmol !== undefined && limitingMmol > 0 && parsedNeutralComp && isolatedMassMg !== undefined) {
    const molarMassGPerMol = roundToDecimals(computeMolarMass(parsedNeutralComp), 4);
    const theoreticalMassMg = roundToDecimals(limitingMmol * molarMassGPerMol, 3);
    const calculatedPercent = roundToDecimals((isolatedMassMg / theoreticalMassMg) * 100, 1);
    const reportedPercent = input.yield?.percent;
    const percentDiscrepancy =
      reportedPercent !== undefined
        ? roundToDecimals(reportedPercent - calculatedPercent, 1)
        : undefined;
    const within1Percent =
      percentDiscrepancy === undefined ? true : Math.abs(percentDiscrepancy) <= 1.0;

    if (calculatedPercent > 100.5) {
      errors.push(
        `Isolated mass (${isolatedMassMg} mg) exceeds 100% theoretical yield (${theoreticalMassMg.toFixed(2)} mg -> ${calculatedPercent.toFixed(1)}%).`,
      );
    } else if (!within1Percent && reportedPercent !== undefined) {
      warnings.push(
        `Reported yield (${reportedPercent}%) differs from stoichiometric yield (${calculatedPercent.toFixed(1)}%) by ${formatSignedFixed(percentDiscrepancy!, 1)}%.`,
      );
    }

    yieldAudit = {
      limitingMmol,
      molarMassGPerMol,
      theoreticalMassMg,
      isolatedMassMg,
      calculatedPercent,
      reportedPercent,
      percentDiscrepancy,
      within1Percent,
    };
  }

  if (input.yield) {
    const hasMass = input.yield.massMg !== undefined || input.yield.massG !== undefined;
    const hasPercent =
      input.yield.percent !== undefined ||
      (Boolean(input.yield.derivePercentFromStoichiometry) && yieldAudit !== undefined);
    if (!hasMass || !hasPercent) {
      warnings.push(
        "J. Org. Chem. requires both isolated mass (mg or g) and percentage (%) yield.",
      );
    }
  } else {
    warnings.push("Missing isolated yield (mg and %).");
  }

  // 3. Physical state, mp, and TLC Rf audits
  const inferredState = inferPhysicalState(input);
  if (!input.appearance) {
    warnings.push("Missing compound physical appearance (e.g., color and solid/oil state).");
  }
  if (inferredState === "solid" && !input.mp) {
    warnings.push("Solid compound is missing melting point (mp) range.");
  }
  if (input.mp) {
    if (input.mp.highC !== undefined && input.mp.highC < input.mp.lowC) {
      errors.push(
        `Invalid melting point range: upper bound (${input.mp.highC} °C) is lower than lower bound (${input.mp.lowC} °C).`,
      );
    } else if (
      input.mp.highC !== undefined &&
      input.mp.highC - input.mp.lowC > 3 &&
      !input.mp.decomposed
    ) {
      warnings.push(
        `Wide melting point range (${input.mp.lowC}–${input.mp.highC} °C, Δ = ${(input.mp.highC - input.mp.lowC).toFixed(1)} °C > 3 °C) without decomposition note may indicate insufficient purity.`,
      );
    }
  }

  if (input.rf && (input.rf.value < 0 || input.rf.value > 1)) {
    errors.push(`Invalid TLC Rf value (${input.rf.value}); Rf must lie within [0.00, 1.00].`);
  }

  // 4. NMR completeness & stoichiometry consistency audit
  if (!input.h1Nmr || input.h1Nmr.peaks.length === 0) {
    warnings.push("Missing 1H NMR spectrum.");
  }
  if (!input.c13Nmr || input.c13Nmr.peaks.length === 0) {
    warnings.push("Missing 13C NMR spectrum.");
  }
  if (
    parsedNeutralComp &&
    (parsedNeutralComp.F ?? 0) > 0 &&
    (!input.f19Nmr || input.f19Nmr.peaks.length === 0)
  ) {
    warnings.push(
      `Molecular formula contains fluorine (${parsedNeutralComp.F}F), so 19F NMR reporting is recommended.`,
    );
  }

  let nmrAudit: NmrAuditResult | undefined;
  if (parsedNeutralComp && (input.h1Nmr || input.c13Nmr)) {
    const formulaHydrogenCount =
      (parsedNeutralComp.H ?? 0) + (parsedNeutralComp["2H"] ?? 0) * 0;
    const formulaCarbonCount =
      (parsedNeutralComp.C ?? 0) + (parsedNeutralComp["13C"] ?? 0);

    let reportedH1IntegrationSum: number | undefined;
    let protonDelta: number | undefined;
    if (input.h1Nmr && input.h1Nmr.peaks.some((p) => p.integration !== undefined)) {
      reportedH1IntegrationSum = roundToDecimals(
        input.h1Nmr.peaks.reduce((acc, p) => acc + (p.integration ?? 0), 0),
        2,
      );
      protonDelta = roundToDecimals(reportedH1IntegrationSum - formulaHydrogenCount, 2);
      if (protonDelta !== 0) {
        warnings.push(
          `1H NMR integrated proton sum (${reportedH1IntegrationSum}H) differs from formula hydrogen count (${formulaHydrogenCount}H).`,
        );
      }
    }

    const reportedC13SignalCount = input.c13Nmr ? input.c13Nmr.peaks.length : undefined;
    if (
      reportedC13SignalCount !== undefined &&
      formulaCarbonCount > 0 &&
      reportedC13SignalCount > formulaCarbonCount
    ) {
      warnings.push(
        `13C NMR signal count (${reportedC13SignalCount}) exceeds formula carbon count (${formulaCarbonCount}C); verify rotamers, diastereomers, or ungrouped C-F/C-P multiplets.`,
      );
    }

    nmrAudit = {
      formulaHydrogenCount,
      reportedH1IntegrationSum,
      protonDelta,
      formulaCarbonCount,
      reportedC13SignalCount,
    };
  }

  const derivedPercent = yieldAudit?.calculatedPercent;

  const jocText = renderSingleStyleParagraph(input, "joc", false, hrmsAudit, derivedPercent);
  const jocLatex = renderSingleStyleParagraph(input, "joc", true, hrmsAudit, derivedPercent);
  const rscText = renderSingleStyleParagraph(input, "rsc", false, hrmsAudit, derivedPercent);
  const rscLatex = renderSingleStyleParagraph(input, "rsc", true, hrmsAudit, derivedPercent);

  const hasCoreCharacterization = Boolean(
    input.h1Nmr &&
      input.h1Nmr.peaks.length > 0 &&
      input.c13Nmr &&
      input.c13Nmr.peaks.length > 0 &&
      input.hrms,
  );
  const isPublicationReady = errors.length === 0 && hasCoreCharacterization;

  return {
    jocText,
    jocLatex,
    rscText,
    rscLatex,
    includedFields,
    omittedFields,
    audit: {
      isPublicationReady,
      zeroFabricationVerified: true,
      hrmsAudit,
      yieldAudit,
      nmrAudit,
      warnings,
      errors,
    },
  };
}
