/**
 * Peptide Monoisotopic/Average Mass, Isoelectric Point (pI), Pace A280 Extinction
 * Coefficient, GRAVY Hydropathy & MS/MS b/y Fragment Ion Ladder Engine.
 *
 * Pure deterministic biochemistry and tandem mass-spectrometry engine supporting:
 * - All 20 standard proteinogenic amino acids (1-letter IUPAC notation)
 * - N-terminal acetylation (`Ac-`) and C-terminal amidation (`-NH2`)
 * - Side-chain phosphorylation (`pS`/`pT`/`pY`, `S(Phospho)`), oxidation (`M(Ox)`, `oxM`),
 *   and Cys carbamidomethylation (`C(Cam)`)
 * - Exact monoisotopic (NIST/Unimod) and IUPAC standard average masses + `[M + zH]^z+` precursors
 * - Exact isoelectric point (`pI`) via Henderson-Hasselbalch charge-balance bisection
 *   across EMBOSS, Lehninger, and Bjellqvist (ExPASy) pKa scales
 * - Pace et al. (1995) molar extinction coefficient `epsilon_280` (reduced & cystine-oxidized)
 *   and specific absorbance `A280 (1 mg/mL)`
 * - Kyte & Doolittle (1982) GRAVY hydropathy and Ikai (1980) aliphatic index
 * - Complete `1+` and `2+` `b_i` and `y_j` MS/MS fragment ion `m/z` table and cleavage ladder
 */

export type StandardAminoAcid =
  | 'A'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'K'
  | 'L'
  | 'M'
  | 'N'
  | 'P'
  | 'Q'
  | 'R'
  | 'S'
  | 'T'
  | 'V'
  | 'W'
  | 'Y';

export type NTerminalModification = 'H' | 'Ac';
export type CTerminalModification = 'OH' | 'NH2';
export type ResidueModificationType = 'Phospho' | 'Oxidation' | 'Carbamidomethyl';
export type PkaScale = 'emboss' | 'lehninger' | 'bjellqvist';

export interface ElementalComposition {
  C: number;
  H: number;
  N: number;
  O: number;
  S: number;
  P: number;
}

export interface AminoAcidProperties {
  code: StandardAminoAcid;
  threeLetter: string;
  name: string;
  /** Elemental composition of the internal peptide residue (-NH-CH(R)-CO-, i.e., AA - H2O). */
  residueFormula: ElementalComposition;
  /** Kyte & Doolittle (1982) hydropathy index. */
  hydropathy: number;
}

export interface SiteModificationInput {
  /** 1-based residue position in the peptide sequence (1..L). */
  position: number;
  type: ResidueModificationType;
}

export interface ParsedResidue {
  /** 1-based position along the peptide backbone (1..L). */
  position: number;
  code: StandardAminoAcid;
  threeLetter: string;
  name: string;
  modifications: ResidueModificationType[];
  formula: ElementalComposition;
  monoisotopicMass: number;
  averageMass: number;
  hydropathy: number;
}

export interface ParsedPeptideSequence {
  rawInput: string;
  /** Unmodified 1-letter amino acid sequence of length L. */
  canonicalSequence: string;
  /** Standardized sequence string preserving N/C-terminal and side-chain PTM tags. */
  annotatedSequence: string;
  length: number;
  nTerminal: NTerminalModification;
  cTerminal: CTerminalModification;
  residues: ParsedResidue[];
  aminoAcidCounts: Record<StandardAminoAcid, number>;
}

export interface PrecursorIonMz {
  charge: number;
  label: string;
  monoisotopicMz: number;
  averageMz: number;
}

export interface FragmentSeriesIon {
  ion: string;
  series: 'b' | 'y';
  /** Fragment length in residues (1..L-1). */
  index: number;
  /** Cleaved internal amide bond index counted from the N-terminus (1..L-1). */
  cleavageBondIndex: number;
  /** Annotated subsequence carried by this fragment ion (including terminal/PTM tags). */
  sequence: string;
  /** Unmodified 1-letter subsequence carried by this fragment ion. */
  plainSequence: string;
  /** Neutral equivalent composition prior to adding z protons. */
  formulaNeutralEquivalent: ElementalComposition;
  monoisotopicMz1Plus: number;
  monoisotopicMz2Plus: number;
  averageMz1Plus: number;
  averageMz2Plus: number;
}

export interface FragmentIonTableRow {
  label: string;
  series: 'b' | 'y';
  index: number;
  charge: 1 | 2;
  cleavageBondIndex: number;
  sequence: string;
  monoisotopicMz: number;
  averageMz: number;
}

export interface CleavageLadderRow {
  cleavageBondIndex: number;
  nTerminalResidue: string;
  cTerminalResidue: string;
  bIndex: number;
  b1PlusMz: number;
  b2PlusMz: number;
  yIndex: number;
  y1PlusMz: number;
  y2PlusMz: number;
}

export interface Extinction280Result {
  /** Primary molar extinction coefficient at 280 nm (M^-1 cm^-1). */
  epsilon280: number;
  /** Pace (1995) reduced extinction coefficient: 5500*nW + 1490*nY (M^-1 cm^-1). */
  epsilon280Reduced: number;
  /** Pace (1995) cystine-oxidized extinction coefficient: 5500*nW + 1490*nY + 125*floor(freeCys/2). */
  epsilon280Oxidized: number;
  /** Specific absorbance A280 of a 1 mg/mL (0.1% w/v) solution in a 1 cm pathlength cuvette. */
  a280PerMgMl: number;
  a280PerMgMlReduced: number;
  a280PerMgMlOxidized: number;
  trpCount: number;
  tyrCount: number;
  freeCysCount: number;
  potentialDisulfideBonds: number;
}

export interface PeptideAnalysisOptions {
  /** Override or set N-terminal group ('H' free amine or 'Ac' N-acetylated). */
  nTerminal?: NTerminalModification;
  /** Override or set C-terminal group ('OH' free carboxylic acid or 'NH2' C-amidated). */
  cTerminal?: CTerminalModification;
  /** Additional 1-based residue modifications. */
  modifications?: SiteModificationInput[];
  /** pKa parameter set for Henderson-Hasselbalch charge balance and bisection pI (default: 'emboss'). */
  pKaScale?: PkaScale;
  /** Reference physiological/buffer pH for netChargeAtReferencePh (default: 7.4). */
  referencePh?: number;
  /** If true, primary epsilon280 includes cystine disulfide contribution (+125 per Cys pair). */
  assumeDisulfidesForExtinction?: boolean;
  /** Positive precursor charge states [M + zH]^z+ to report (default: [1, 2, 3, 4]). */
  precursorCharges?: number[];
}

export interface PeptideAnalysisResult {
  parsed: ParsedPeptideSequence;
  formula: ElementalComposition;
  formulaString: string;
  monoisotopicMass: number;
  averageMass: number;
  precursorIons: PrecursorIonMz[];
  isoelectricPoint: number;
  pKaScale: PkaScale;
  netChargeAtPh7: number;
  netChargeAtReferencePh: number;
  referencePh: number;
  extinction280: Extinction280Result;
  gravy: number;
  aliphaticIndex: number;
  bIons: FragmentSeriesIon[];
  yIons: FragmentSeriesIon[];
  fragmentTable: FragmentIonTableRow[];
  cleavageLadder: CleavageLadderRow[];
}

/** NIST monoisotopic (most abundant isotope) and IUPAC standard average atomic weights (Da). */
export const ELEMENT_MASSES: Readonly<
  Record<keyof ElementalComposition, { readonly mono: number; readonly avg: number }>
> = {
  C: { mono: 12.0, avg: 12.0107 },
  H: { mono: 1.00782503223, avg: 1.00794 },
  N: { mono: 14.00307400443, avg: 14.0067 },
  O: { mono: 15.99491461957, avg: 15.9994 },
  S: { mono: 31.9720711744, avg: 32.065 },
  P: { mono: 30.97376199842, avg: 30.973762 },
};

/** CODATA proton rest mass (Da) for exact monoisotopic positive-ion m/z computation. */
export const PROTON_MASS_MONO = 1.00727646688;
/** Electron-corrected average proton mass (H_avg - m_e, Da). */
export const PROTON_MASS_AVG = 1.00739142;

const ZERO_FORMULA: ElementalComposition = { C: 0, H: 0, N: 0, O: 0, S: 0, P: 0 };
const H2O_FORMULA: ElementalComposition = { C: 0, H: 2, N: 0, O: 1, S: 0, P: 0 };

const N_TERM_DELTAS: Readonly<Record<NTerminalModification, ElementalComposition>> = {
  H: ZERO_FORMULA,
  Ac: { C: 2, H: 2, N: 0, O: 1, S: 0, P: 0 }, // +42.010565 Da (CH3CO- replacing H-)
};

const C_TERM_DELTAS: Readonly<Record<CTerminalModification, ElementalComposition>> = {
  OH: ZERO_FORMULA,
  NH2: { C: 0, H: 1, N: 1, O: -1, S: 0, P: 0 }, // -0.984016 Da (-NH2 replacing -OH)
};

const RESIDUE_MOD_DELTAS: Readonly<Record<ResidueModificationType, ElementalComposition>> = {
  Phospho: { C: 0, H: 1, N: 0, O: 3, S: 0, P: 1 }, // +79.966331 Da (+HPO3)
  Oxidation: { C: 0, H: 0, N: 0, O: 1, S: 0, P: 0 }, // +15.994915 Da (+O)
  Carbamidomethyl: { C: 2, H: 3, N: 1, O: 1, S: 0, P: 0 }, // +57.021464 Da (+C2H3NO)
};

export const ALL_STANDARD_AMINO_ACIDS: readonly StandardAminoAcid[] = [
  'A',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'K',
  'L',
  'M',
  'N',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'V',
  'W',
  'Y',
];

export const AMINO_ACID_DATA: Readonly<Record<StandardAminoAcid, AminoAcidProperties>> = {
  A: {
    code: 'A',
    threeLetter: 'Ala',
    name: 'Alanine',
    residueFormula: { C: 3, H: 5, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: 1.8,
  },
  C: {
    code: 'C',
    threeLetter: 'Cys',
    name: 'Cysteine',
    residueFormula: { C: 3, H: 5, N: 1, O: 1, S: 1, P: 0 },
    hydropathy: 2.5,
  },
  D: {
    code: 'D',
    threeLetter: 'Asp',
    name: 'Aspartic acid',
    residueFormula: { C: 4, H: 5, N: 1, O: 3, S: 0, P: 0 },
    hydropathy: -3.5,
  },
  E: {
    code: 'E',
    threeLetter: 'Glu',
    name: 'Glutamic acid',
    residueFormula: { C: 5, H: 7, N: 1, O: 3, S: 0, P: 0 },
    hydropathy: -3.5,
  },
  F: {
    code: 'F',
    threeLetter: 'Phe',
    name: 'Phenylalanine',
    residueFormula: { C: 9, H: 9, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: 2.8,
  },
  G: {
    code: 'G',
    threeLetter: 'Gly',
    name: 'Glycine',
    residueFormula: { C: 2, H: 3, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: -0.4,
  },
  H: {
    code: 'H',
    threeLetter: 'His',
    name: 'Histidine',
    residueFormula: { C: 6, H: 7, N: 3, O: 1, S: 0, P: 0 },
    hydropathy: -3.2,
  },
  I: {
    code: 'I',
    threeLetter: 'Ile',
    name: 'Isoleucine',
    residueFormula: { C: 6, H: 11, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: 4.5,
  },
  K: {
    code: 'K',
    threeLetter: 'Lys',
    name: 'Lysine',
    residueFormula: { C: 6, H: 12, N: 2, O: 1, S: 0, P: 0 },
    hydropathy: -3.9,
  },
  L: {
    code: 'L',
    threeLetter: 'Leu',
    name: 'Leucine',
    residueFormula: { C: 6, H: 11, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: 3.8,
  },
  M: {
    code: 'M',
    threeLetter: 'Met',
    name: 'Methionine',
    residueFormula: { C: 5, H: 9, N: 1, O: 1, S: 1, P: 0 },
    hydropathy: 1.9,
  },
  N: {
    code: 'N',
    threeLetter: 'Asn',
    name: 'Asparagine',
    residueFormula: { C: 4, H: 6, N: 2, O: 2, S: 0, P: 0 },
    hydropathy: -3.5,
  },
  P: {
    code: 'P',
    threeLetter: 'Pro',
    name: 'Proline',
    residueFormula: { C: 5, H: 7, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: -1.6,
  },
  Q: {
    code: 'Q',
    threeLetter: 'Gln',
    name: 'Glutamine',
    residueFormula: { C: 5, H: 8, N: 2, O: 2, S: 0, P: 0 },
    hydropathy: -3.5,
  },
  R: {
    code: 'R',
    threeLetter: 'Arg',
    name: 'Arginine',
    residueFormula: { C: 6, H: 12, N: 4, O: 1, S: 0, P: 0 },
    hydropathy: -4.5,
  },
  S: {
    code: 'S',
    threeLetter: 'Ser',
    name: 'Serine',
    residueFormula: { C: 3, H: 5, N: 1, O: 2, S: 0, P: 0 },
    hydropathy: -0.8,
  },
  T: {
    code: 'T',
    threeLetter: 'Thr',
    name: 'Threonine',
    residueFormula: { C: 4, H: 7, N: 1, O: 2, S: 0, P: 0 },
    hydropathy: -0.7,
  },
  V: {
    code: 'V',
    threeLetter: 'Val',
    name: 'Valine',
    residueFormula: { C: 5, H: 9, N: 1, O: 1, S: 0, P: 0 },
    hydropathy: 4.2,
  },
  W: {
    code: 'W',
    threeLetter: 'Trp',
    name: 'Tryptophan',
    residueFormula: { C: 11, H: 10, N: 2, O: 1, S: 0, P: 0 },
    hydropathy: -0.9,
  },
  Y: {
    code: 'Y',
    threeLetter: 'Tyr',
    name: 'Tyrosine',
    residueFormula: { C: 9, H: 9, N: 1, O: 2, S: 0, P: 0 },
    hydropathy: -1.3,
  },
};

export interface PkaParameterSet {
  nTermDefault: number;
  cTermDefault: number;
  nTermByResidue?: Partial<Record<StandardAminoAcid, number>>;
  cTermByResidue?: Partial<Record<StandardAminoAcid, number>>;
  D: number;
  E: number;
  C: number;
  Y: number;
  H: number;
  K: number;
  R: number;
  phospho1: number;
  phospho2: number;
}

export const PKA_SCALES: Readonly<Record<PkaScale, PkaParameterSet>> = {
  emboss: {
    nTermDefault: 8.6,
    cTermDefault: 3.6,
    D: 3.9,
    E: 4.1,
    C: 8.5,
    Y: 10.1,
    H: 6.5,
    K: 10.8,
    R: 12.5,
    phospho1: 1.2,
    phospho2: 6.5,
  },
  lehninger: {
    nTermDefault: 9.6,
    cTermDefault: 2.34,
    D: 3.65,
    E: 4.25,
    C: 8.18,
    Y: 10.07,
    H: 6.0,
    K: 10.53,
    R: 12.48,
    phospho1: 1.2,
    phospho2: 6.5,
  },
  bjellqvist: {
    nTermDefault: 7.5,
    cTermDefault: 3.55,
    nTermByResidue: {
      A: 7.59,
      E: 7.7,
      M: 7.0,
      P: 8.36,
      S: 6.93,
      T: 6.82,
      V: 7.44,
    },
    cTermByResidue: {
      D: 4.55,
      E: 4.75,
    },
    D: 4.05,
    E: 4.45,
    C: 9.0,
    Y: 10.0,
    H: 5.98,
    K: 10.0,
    R: 12.0,
    phospho1: 1.2,
    phospho2: 6.5,
  },
};

function addFormulas(a: ElementalComposition, b: ElementalComposition): ElementalComposition {
  return {
    C: a.C + b.C,
    H: a.H + b.H,
    N: a.N + b.N,
    O: a.O + b.O,
    S: a.S + b.S,
    P: a.P + b.P,
  };
}

export function computeFormulaMasses(formula: ElementalComposition): {
  monoisotopicMass: number;
  averageMass: number;
} {
  const monoisotopicMass =
    formula.C * ELEMENT_MASSES.C.mono +
    formula.H * ELEMENT_MASSES.H.mono +
    formula.N * ELEMENT_MASSES.N.mono +
    formula.O * ELEMENT_MASSES.O.mono +
    formula.S * ELEMENT_MASSES.S.mono +
    formula.P * ELEMENT_MASSES.P.mono;

  const averageMass =
    formula.C * ELEMENT_MASSES.C.avg +
    formula.H * ELEMENT_MASSES.H.avg +
    formula.N * ELEMENT_MASSES.N.avg +
    formula.O * ELEMENT_MASSES.O.avg +
    formula.S * ELEMENT_MASSES.S.avg +
    formula.P * ELEMENT_MASSES.P.avg;

  return { monoisotopicMass, averageMass };
}

/** Formats an elemental composition in standard Hill notation (C, H, then alphabetical N, O, P, S). */
export function formatHillFormula(formula: ElementalComposition): string {
  const order: Array<keyof ElementalComposition> = ['C', 'H', 'N', 'O', 'P', 'S'];
  let out = '';
  for (const el of order) {
    const count = formula[el];
    if (count < 0) {
      throw new Error(`Invalid negative atom count for element ${el}: ${count}`);
    }
    if (count > 0) {
      out += count === 1 ? el : `${el}${count}`;
    }
  }
  return out;
}

function isStandardAminoAcid(ch: string): ch is StandardAminoAcid {
  return Object.prototype.hasOwnProperty.call(AMINO_ACID_DATA, ch);
}

function classifyInlineModificationTag(rawTag: string): ResidueModificationType {
  const normalized = rawTag.trim().toLowerCase();
  if (
    normalized === 'phospho' ||
    normalized === 'phosphorylation' ||
    normalized === 'p' ||
    normalized === 'po3h' ||
    normalized === 'hpo3' ||
    normalized === '+79.9663' ||
    normalized === '+79.97' ||
    normalized === '+80'
  ) {
    return 'Phospho';
  }
  if (
    normalized === 'ox' ||
    normalized === 'oxid' ||
    normalized === 'oxidation' ||
    normalized === 'o' ||
    normalized === '+15.9949' ||
    normalized === '+15.99' ||
    normalized === '+16'
  ) {
    return 'Oxidation';
  }
  if (
    normalized === 'cam' ||
    normalized === 'carbamidomethyl' ||
    normalized === 'iam' ||
    normalized === '+57.0215' ||
    normalized === '+57.02' ||
    normalized === '+57'
  ) {
    return 'Carbamidomethyl';
  }
  throw new Error(`Unsupported inline residue modification tag: "${rawTag}"`);
}

function formatAnnotatedResidue(residue: ParsedResidue): string {
  if (residue.modifications.length === 0) {
    return residue.code;
  }
  const suffix = residue.modifications
    .map((m) => (m === 'Phospho' ? '(Phospho)' : m === 'Oxidation' ? '(Ox)' : '(Cam)'))
    .join('');
  return `${residue.code}${suffix}`;
}

/**
 * Parses a 1-letter peptide sequence containing optional N-terminal (`Ac-`, `H-`),
 * C-terminal (`-NH2`, `-OH`), and inline post-translational modifications
 * (`pS`, `pT`, `pY`, `oxM`, `S(Phospho)`, `M[Oxidation]`, `C(Cam)`).
 */
export function parsePeptideSequence(
  sequence: string,
  options?: Pick<PeptideAnalysisOptions, 'nTerminal' | 'cTerminal' | 'modifications'>,
): ParsedPeptideSequence {
  if (typeof sequence !== 'string') {
    throw new Error('Peptide sequence must be a string.');
  }

  let working = sequence.replace(/\s+/g, '');
  if (working.length === 0) {
    throw new Error('Peptide sequence cannot be empty.');
  }

  let nTerminal: NTerminalModification = 'H';
  let cTerminal: CTerminalModification = 'OH';
  let explicitNTerm = false;
  let explicitCTerm = false;

  const acPrefix = /^(?:Ac|Acetyl|\[Acetyl\])-/i.exec(working);
  if (acPrefix) {
    nTerminal = 'Ac';
    explicitNTerm = true;
    working = working.slice(acPrefix[0].length);
  } else {
    const hPrefix = /^H-/i.exec(working);
    if (hPrefix) {
      nTerminal = 'H';
      explicitNTerm = true;
      working = working.slice(hPrefix[0].length);
    }
  }

  const nh2Suffix = /-(?:NH2|Amide|\[Amidated\])$/i.exec(working);
  if (nh2Suffix) {
    cTerminal = 'NH2';
    explicitCTerm = true;
    working = working.slice(0, working.length - nh2Suffix[0].length);
  } else {
    const ohSuffix = /-OH$/i.exec(working);
    if (ohSuffix) {
      cTerminal = 'OH';
      explicitCTerm = true;
      working = working.slice(0, working.length - ohSuffix[0].length);
    }
  }

  if (options?.nTerminal !== undefined) {
    if (explicitNTerm && options.nTerminal !== nTerminal) {
      throw new Error(
        `Conflicting N-terminal modification: sequence specifies "${nTerminal}" but options specify "${options.nTerminal}".`,
      );
    }
    nTerminal = options.nTerminal;
  }

  if (options?.cTerminal !== undefined) {
    if (explicitCTerm && options.cTerminal !== cTerminal) {
      throw new Error(
        `Conflicting C-terminal modification: sequence specifies "${cTerminal}" but options specify "${options.cTerminal}".`,
      );
    }
    cTerminal = options.cTerminal;
  }

  if (working.length === 0) {
    throw new Error('Peptide sequence contains no amino acid residues.');
  }

  // If the entire core sequence contains no uppercase letters (e.g. "yggfl"), normalize to uppercase.
  if (!/[A-Z]/.test(working)) {
    working = working.toUpperCase();
  }

  const rawTokens: Array<{ code: StandardAminoAcid; mods: ResidueModificationType[] }> = [];
  let cursor = 0;

  while (cursor < working.length) {
    const mods: ResidueModificationType[] = [];

    // Prefix shorthand: pS / pT / pY / pH / pD or oxM / oxW / oxC / oxH
    if (
      working[cursor] === 'p' &&
      cursor + 1 < working.length &&
      /[STYHD]/.test(working[cursor + 1])
    ) {
      mods.push('Phospho');
      cursor += 1;
    } else if (
      working.slice(cursor, cursor + 2) === 'ox' &&
      cursor + 2 < working.length &&
      /[MWCH]/.test(working[cursor + 2])
    ) {
      mods.push('Oxidation');
      cursor += 2;
    }

    const ch = working[cursor];
    if (!isStandardAminoAcid(ch)) {
      throw new Error(
        `Invalid or unsupported amino acid symbol "${ch}" at core sequence index ${cursor + 1}.`,
      );
    }
    cursor += 1;

    // Optional bracketed or parenthesized PTM tags immediately following the residue: S(Phospho), M[Ox]
    while (cursor < working.length && (working[cursor] === '(' || working[cursor] === '[')) {
      const openChar = working[cursor];
      const closeChar = openChar === '(' ? ')' : ']';
      const closeIdx = working.indexOf(closeChar, cursor + 1);
      if (closeIdx === -1) {
        throw new Error(`Unclosed modification bracket "${openChar}" after residue "${ch}".`);
      }
      const tagContent = working.slice(cursor + 1, closeIdx);
      mods.push(classifyInlineModificationTag(tagContent));
      cursor = closeIdx + 1;
    }

    rawTokens.push({ code: ch, mods });
  }

  if (options?.modifications) {
    for (const siteMod of options.modifications) {
      if (
        !Number.isInteger(siteMod.position) ||
        siteMod.position < 1 ||
        siteMod.position > rawTokens.length
      ) {
        throw new RangeError(
          `Modification position ${siteMod.position} is out of bounds for peptide length ${rawTokens.length}.`,
        );
      }
      if (!Object.prototype.hasOwnProperty.call(RESIDUE_MOD_DELTAS, siteMod.type)) {
        throw new Error(`Unsupported modification type: "${String(siteMod.type)}"`);
      }
      const target = rawTokens[siteMod.position - 1];
      if (!target.mods.includes(siteMod.type)) {
        target.mods.push(siteMod.type);
      }
    }
  }

  const aminoAcidCounts = Object.fromEntries(
    ALL_STANDARD_AMINO_ACIDS.map((aa) => [aa, 0]),
  ) as Record<StandardAminoAcid, number>;

  const residues: ParsedResidue[] = rawTokens.map((token, idx) => {
    const props = AMINO_ACID_DATA[token.code];
    aminoAcidCounts[token.code] += 1;

    let formula = { ...props.residueFormula };
    for (const mod of token.mods) {
      formula = addFormulas(formula, RESIDUE_MOD_DELTAS[mod]);
    }
    const { monoisotopicMass, averageMass } = computeFormulaMasses(formula);

    return {
      position: idx + 1,
      code: token.code,
      threeLetter: props.threeLetter,
      name: props.name,
      modifications: [...token.mods],
      formula,
      monoisotopicMass,
      averageMass,
      hydropathy: props.hydropathy,
    };
  });

  const canonicalSequence = residues.map((r) => r.code).join('');
  const coreAnnotated = residues.map(formatAnnotatedResidue).join('');
  const prefixStr = nTerminal === 'Ac' ? 'Ac-' : '';
  const suffixStr = cTerminal === 'NH2' ? '-NH2' : '';
  const annotatedSequence = `${prefixStr}${coreAnnotated}${suffixStr}`;

  return {
    rawInput: sequence,
    canonicalSequence,
    annotatedSequence,
    length: residues.length,
    nTerminal,
    cTerminal,
    residues,
    aminoAcidCounts,
  };
}

function collectIonizablePkas(
  parsed: ParsedPeptideSequence,
  pKaScale: PkaScale,
): { basicPkas: number[]; acidicPkas: number[] } {
  const params = PKA_SCALES[pKaScale];
  const basicPkas: number[] = [];
  const acidicPkas: number[] = [];

  // Free N-terminus carries an ionizable alpha-ammonium group (+1 -> 0); Ac- blocks it.
  if (parsed.nTerminal === 'H' && parsed.length > 0) {
    const firstCode = parsed.residues[0].code;
    const nTermPka = params.nTermByResidue?.[firstCode] ?? params.nTermDefault;
    basicPkas.push(nTermPka);
  }

  // Free C-terminus carries an ionizable alpha-carboxyl group (0 -> -1); -NH2 blocks it.
  if (parsed.cTerminal === 'OH' && parsed.length > 0) {
    const lastCode = parsed.residues[parsed.length - 1].code;
    const cTermPka = params.cTermByResidue?.[lastCode] ?? params.cTermDefault;
    acidicPkas.push(cTermPka);
  }

  for (const res of parsed.residues) {
    const isPhosphorylated = res.modifications.includes('Phospho');
    const isCarbamidomethylated = res.modifications.includes('Carbamidomethyl');

    switch (res.code) {
      case 'K':
        basicPkas.push(params.K);
        break;
      case 'R':
        basicPkas.push(params.R);
        break;
      case 'H':
        if (!isPhosphorylated) {
          basicPkas.push(params.H);
        }
        break;
      case 'D':
        if (!isPhosphorylated) {
          acidicPkas.push(params.D);
        }
        break;
      case 'E':
        if (!isPhosphorylated) {
          acidicPkas.push(params.E);
        }
        break;
      case 'C':
        if (!isCarbamidomethylated && !isPhosphorylated) {
          acidicPkas.push(params.C);
        }
        break;
      case 'Y':
        // O-phosphorylation on Tyr esterifies the phenolic -OH, replacing its pKa with phosphate pKa1/pKa2.
        if (!isPhosphorylated) {
          acidicPkas.push(params.Y);
        }
        break;
      default:
        break;
    }

    if (isPhosphorylated) {
      acidicPkas.push(params.phospho1, params.phospho2);
    }
  }

  return { basicPkas, acidicPkas };
}

function evaluateNetChargeFromPkas(
  basicPkas: readonly number[],
  acidicPkas: readonly number[],
  pH: number,
): number {
  let charge = 0;
  for (const pKa of basicPkas) {
    charge += 1 / (1 + Math.pow(10, pH - pKa));
  }
  for (const pKa of acidicPkas) {
    charge -= 1 / (1 + Math.pow(10, pKa - pH));
  }
  return charge;
}

/**
 * Evaluates exact Henderson-Hasselbalch net peptide charge Z(pH) accounting for
 * terminal blocking (`Ac-`, `-NH2`) and phosphorylated / alkylated side chains.
 */
export function computePeptideNetCharge(
  parsed: ParsedPeptideSequence,
  pH: number,
  pKaScale: PkaScale = 'emboss',
): number {
  if (!Number.isFinite(pH)) {
    throw new Error(`pH must be a finite number, received ${String(pH)}.`);
  }
  const { basicPkas, acidicPkas } = collectIonizablePkas(parsed, pKaScale);
  return evaluateNetChargeFromPkas(basicPkas, acidicPkas, pH);
}

/**
 * Computes exact peptide isoelectric point (pI) by bisection root-finding on the
 * strictly monotonic charge-balance function Z(pH) = 0.
 */
export function computeIsoelectricPoint(
  parsed: ParsedPeptideSequence,
  pKaScale: PkaScale = 'emboss',
): number {
  const { basicPkas, acidicPkas } = collectIonizablePkas(parsed, pKaScale);

  if (basicPkas.length === 0 && acidicPkas.length === 0) {
    return 7.0;
  }
  if (basicPkas.length === 0) {
    return 0.0;
  }
  if (acidicPkas.length === 0) {
    return 14.0;
  }

  let low = 0.0;
  let high = 14.0;
  const zLow = evaluateNetChargeFromPkas(basicPkas, acidicPkas, low);
  const zHigh = evaluateNetChargeFromPkas(basicPkas, acidicPkas, high);

  if (zLow <= 0) {
    return 0.0;
  }
  if (zHigh >= 0) {
    return 14.0;
  }

  // 80 bisection iterations converge interval width 14 * 2^-80 (~1.16e-23), exceeding IEEE-754 precision.
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = 0.5 * (low + high);
    const zMid = evaluateNetChargeFromPkas(basicPkas, acidicPkas, mid);
    if (zMid === 0) {
      return mid;
    }
    if (zMid > 0) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return 0.5 * (low + high);
}

/**
 * Computes Pace et al. (1995) molar extinction coefficient at 280 nm in water:
 *   epsilon_280 = 5500 * n_Trp + 1490 * n_Tyr + 125 * n_Cystine
 * along with 1 mg/mL (0.1%) absorbance A280 = epsilon_280 / M_avg.
 */
export function computePaceEpsilon280(
  parsed: ParsedPeptideSequence,
  averageMass: number,
  assumeDisulfides = false,
): Extinction280Result {
  const trpCount = parsed.aminoAcidCounts.W;
  const tyrCount = parsed.aminoAcidCounts.Y;
  const freeCysCount = parsed.residues.filter(
    (r) => r.code === 'C' && r.modifications.length === 0,
  ).length;
  const potentialDisulfideBonds = Math.floor(freeCysCount / 2);

  const epsilon280Reduced = trpCount * 5500 + tyrCount * 1490;
  const epsilon280Oxidized = epsilon280Reduced + potentialDisulfideBonds * 125;
  const epsilon280 = assumeDisulfides ? epsilon280Oxidized : epsilon280Reduced;

  const a280PerMgMlReduced = averageMass > 0 ? epsilon280Reduced / averageMass : 0;
  const a280PerMgMlOxidized = averageMass > 0 ? epsilon280Oxidized / averageMass : 0;
  const a280PerMgMl = assumeDisulfides ? a280PerMgMlOxidized : a280PerMgMlReduced;

  return {
    epsilon280,
    epsilon280Reduced,
    epsilon280Oxidized,
    a280PerMgMl,
    a280PerMgMlReduced,
    a280PerMgMlOxidized,
    trpCount,
    tyrCount,
    freeCysCount,
    potentialDisulfideBonds,
  };
}

/** Computes Kyte & Doolittle (1982) Grand Average of Hydropathicity (GRAVY). */
export function computeGravyHydropathy(parsed: ParsedPeptideSequence): number {
  if (parsed.length === 0) {
    return 0;
  }
  const total = parsed.residues.reduce((sum, r) => sum + r.hydropathy, 0);
  return total / parsed.length;
}

/** Computes Ikai (1980) aliphatic index: 100 * (X_Ala + 2.9 * X_Val + 3.9 * (X_Ile + X_Leu)). */
export function computeAliphaticIndex(parsed: ParsedPeptideSequence): number {
  if (parsed.length === 0) {
    return 0;
  }
  const c = parsed.aminoAcidCounts;
  return (100 * (c.A + 2.9 * c.V + 3.9 * (c.I + c.L))) / parsed.length;
}

/**
 * Generates complete 1+ and 2+ MS/MS b_i and y_j fragment ion m/z series and cleavage ladder
 * across all L - 1 internal peptide amide bonds.
 */
export function generateByFragmentLadder(parsed: ParsedPeptideSequence): {
  bIons: FragmentSeriesIon[];
  yIons: FragmentSeriesIon[];
  fragmentTable: FragmentIonTableRow[];
  cleavageLadder: CleavageLadderRow[];
} {
  const L = parsed.length;
  const bIons: FragmentSeriesIon[] = [];
  const yIons: FragmentSeriesIon[] = [];
  const fragmentTable: FragmentIonTableRow[] = [];
  const cleavageLadder: CleavageLadderRow[] = [];

  if (L <= 1) {
    return { bIons, yIons, fragmentTable, cleavageLadder };
  }

  // Prefix cumulative compositions for b_i (i = 1..L-1)
  let bRunningFormula = { ...N_TERM_DELTAS[parsed.nTerminal] };
  for (let i = 1; i <= L - 1; i += 1) {
    bRunningFormula = addFormulas(bRunningFormula, parsed.residues[i - 1].formula);
    const { monoisotopicMass, averageMass } = computeFormulaMasses(bRunningFormula);

    const monoisotopicMz1Plus = monoisotopicMass + PROTON_MASS_MONO;
    const monoisotopicMz2Plus = (monoisotopicMass + 2 * PROTON_MASS_MONO) / 2;
    const averageMz1Plus = averageMass + PROTON_MASS_AVG;
    const averageMz2Plus = (averageMass + 2 * PROTON_MASS_AVG) / 2;

    const sliceResidues = parsed.residues.slice(0, i);
    const plainSequence = sliceResidues.map((r) => r.code).join('');
    const prefix = parsed.nTerminal === 'Ac' ? 'Ac-' : '';
    const sequence = `${prefix}${sliceResidues.map(formatAnnotatedResidue).join('')}`;

    bIons.push({
      ion: `b${i}`,
      series: 'b',
      index: i,
      cleavageBondIndex: i,
      sequence,
      plainSequence,
      formulaNeutralEquivalent: { ...bRunningFormula },
      monoisotopicMz1Plus,
      monoisotopicMz2Plus,
      averageMz1Plus,
      averageMz2Plus,
    });
  }

  // Suffix cumulative compositions for y_j (j = 1..L-1, covering residues L-j+1 .. L)
  let yRunningFormula = addFormulas(H2O_FORMULA, C_TERM_DELTAS[parsed.cTerminal]);
  for (let j = 1; j <= L - 1; j += 1) {
    const resIdx = L - j;
    yRunningFormula = addFormulas(yRunningFormula, parsed.residues[resIdx].formula);
    const { monoisotopicMass, averageMass } = computeFormulaMasses(yRunningFormula);

    const monoisotopicMz1Plus = monoisotopicMass + PROTON_MASS_MONO;
    const monoisotopicMz2Plus = (monoisotopicMass + 2 * PROTON_MASS_MONO) / 2;
    const averageMz1Plus = averageMass + PROTON_MASS_AVG;
    const averageMz2Plus = (averageMass + 2 * PROTON_MASS_AVG) / 2;

    const sliceResidues = parsed.residues.slice(L - j);
    const plainSequence = sliceResidues.map((r) => r.code).join('');
    const suffix = parsed.cTerminal === 'NH2' ? '-NH2' : '';
    const sequence = `${sliceResidues.map(formatAnnotatedResidue).join('')}${suffix}`;

    yIons.push({
      ion: `y${j}`,
      series: 'y',
      index: j,
      cleavageBondIndex: L - j,
      sequence,
      plainSequence,
      formulaNeutralEquivalent: { ...yRunningFormula },
      monoisotopicMz1Plus,
      monoisotopicMz2Plus,
      averageMz1Plus,
      averageMz2Plus,
    });
  }

  for (const b of bIons) {
    fragmentTable.push(
      {
        label: `${b.ion}+`,
        series: 'b',
        index: b.index,
        charge: 1,
        cleavageBondIndex: b.cleavageBondIndex,
        sequence: b.sequence,
        monoisotopicMz: b.monoisotopicMz1Plus,
        averageMz: b.averageMz1Plus,
      },
      {
        label: `${b.ion}2+`,
        series: 'b',
        index: b.index,
        charge: 2,
        cleavageBondIndex: b.cleavageBondIndex,
        sequence: b.sequence,
        monoisotopicMz: b.monoisotopicMz2Plus,
        averageMz: b.averageMz2Plus,
      },
    );
  }

  for (const y of yIons) {
    fragmentTable.push(
      {
        label: `${y.ion}+`,
        series: 'y',
        index: y.index,
        charge: 1,
        cleavageBondIndex: y.cleavageBondIndex,
        sequence: y.sequence,
        monoisotopicMz: y.monoisotopicMz1Plus,
        averageMz: y.averageMz1Plus,
      },
      {
        label: `${y.ion}2+`,
        series: 'y',
        index: y.index,
        charge: 2,
        cleavageBondIndex: y.cleavageBondIndex,
        sequence: y.sequence,
        monoisotopicMz: y.monoisotopicMz2Plus,
        averageMz: y.averageMz2Plus,
      },
    );
  }

  for (let bond = 1; bond <= L - 1; bond += 1) {
    const b = bIons[bond - 1];
    const y = yIons[L - bond - 1];
    cleavageLadder.push({
      cleavageBondIndex: bond,
      nTerminalResidue: formatAnnotatedResidue(parsed.residues[bond - 1]),
      cTerminalResidue: formatAnnotatedResidue(parsed.residues[bond]),
      bIndex: b.index,
      b1PlusMz: b.monoisotopicMz1Plus,
      b2PlusMz: b.monoisotopicMz2Plus,
      yIndex: y.index,
      y1PlusMz: y.monoisotopicMz1Plus,
      y2PlusMz: y.monoisotopicMz2Plus,
    });
  }

  return { bIons, yIons, fragmentTable, cleavageLadder };
}

/**
 * Full end-to-end peptide physicochemical & MS/MS b/y fragment ion analyzer.
 */
export function analyzePeptideByFragmentIons(
  sequence: string,
  options?: PeptideAnalysisOptions,
): PeptideAnalysisResult {
  const parsed = parsePeptideSequence(sequence, options);
  const pKaScale: PkaScale = options?.pKaScale ?? 'emboss';
  const referencePh = options?.referencePh ?? 7.4;
  const precursorCharges = options?.precursorCharges ?? [1, 2, 3, 4];

  for (const z of precursorCharges) {
    if (!Number.isInteger(z) || z < 1) {
      throw new Error(`Precursor charge states must be positive integers, received ${String(z)}.`);
    }
  }

  let formula = addFormulas(
    addFormulas(H2O_FORMULA, N_TERM_DELTAS[parsed.nTerminal]),
    C_TERM_DELTAS[parsed.cTerminal],
  );
  for (const res of parsed.residues) {
    formula = addFormulas(formula, res.formula);
  }

  const { monoisotopicMass, averageMass } = computeFormulaMasses(formula);
  const formulaString = formatHillFormula(formula);

  const precursorIons: PrecursorIonMz[] = precursorCharges.map((z) => ({
    charge: z,
    label: z === 1 ? '[M+H]+' : `[M+${z}H]${z}+`,
    monoisotopicMz: (monoisotopicMass + z * PROTON_MASS_MONO) / z,
    averageMz: (averageMass + z * PROTON_MASS_AVG) / z,
  }));

  const isoelectricPoint = computeIsoelectricPoint(parsed, pKaScale);
  const netChargeAtPh7 = computePeptideNetCharge(parsed, 7.0, pKaScale);
  const netChargeAtReferencePh = computePeptideNetCharge(parsed, referencePh, pKaScale);
  const extinction280 = computePaceEpsilon280(
    parsed,
    averageMass,
    options?.assumeDisulfidesForExtinction ?? false,
  );
  const gravy = computeGravyHydropathy(parsed);
  const aliphaticIndex = computeAliphaticIndex(parsed);
  const { bIons, yIons, fragmentTable, cleavageLadder } = generateByFragmentLadder(parsed);

  return {
    parsed,
    formula,
    formulaString,
    monoisotopicMass,
    averageMass,
    precursorIons,
    isoelectricPoint,
    pKaScale,
    netChargeAtPh7,
    netChargeAtReferencePh,
    referencePh,
    extinction280,
    gravy,
    aliphaticIndex,
    bIons,
    yIons,
    fragmentTable,
    cleavageLadder,
  };
}
