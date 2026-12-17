/**
 * Pure-TypeScript OpenSMILES Molecular Graph Parser, Kekulizer & Valence Validator.
 *
 * Supports:
 * - Aliphatic & aromatic organic subset (`B, C, N, O, P, S, F, Cl, Br, I`, `b, c, n, o, p, s`)
 * - Full IUPAC 118-element bracket atoms `[isotope Symbol chirality Hcount +/-charge :class]`
 *   plus aromatic bracket symbols (`b, c, n, o, p, s, se, as`)
 * - Arbitrary nested & stacked branches `(...)` and disconnected salt/mixture components `.`
 * - Ring closures `0..9` and `%00..%99` (including ring-number reuse & multi-closures per atom)
 * - Explicit & directional bond orders `-`, `=`, `#`, `$`, `:`, `/`, `\`
 * - Exact Kekulization of fused/heteroaromatic systems (including non-bipartite rings like azulene)
 * - Exact IUPAC Hill system molecular formula computation & valence violation auditing
 */

export type SmilesBondType =
  | 'single'
  | 'double'
  | 'triple'
  | 'quadruple'
  | 'aromatic'
  | 'up'
  | 'down';

export interface SmilesAtom {
  index: number;
  symbol: string;
  rawToken: string;
  atomicNumber: number;
  isAromatic: boolean;
  inBrackets: boolean;
  isotope: number | null;
  chirality: string | null;
  formalCharge: number;
  atomClass: number | null;
  /** Explicit H count written inside `[...]` brackets (`0` for unbracketed atoms). */
  bracketHydrogens: number;
  /** OpenSMILES implicit hydrogens inferred for unbracketed organic-subset atoms (`0` for bracket atoms). */
  implicitHydrogens: number;
  /** Count of explicit `[H]` (e.g. `[2H]`) atom nodes directly bonded to this atom. */
  explicitNeighborHydrogens: number;
  /** Total attached hydrogens (`implicitHydrogens + bracketHydrogens + explicitNeighborHydrogens`). */
  totalHydrogens: number;
  /** Number of explicit neighbor nodes in `atoms`. */
  degree: number;
  /** Sum of graph `bond.order` incident to this atom (`1.5` per aromatic bond). */
  explicitBondOrderSum: number;
  /** Resolved integer chemical valence (using Kekulé bond orders + implicit & bracket hydrogens). */
  valence: number;
  /** Standard closed-shell valences permitted for `(symbol, formalCharge)`. */
  allowedValences: number[];
}

export interface SmilesBond {
  index: number;
  source: number;
  target: number;
  type: SmilesBondType;
  order: 1 | 1.5 | 2 | 3 | 4;
  kekuleOrder: 1 | 2 | 3 | 4;
  stereo: '/' | '\\' | null;
  isRingClosure: boolean;
  ringNumber: number | null;
}

export type ValenceViolationKind =
  | 'over_valence'
  | 'under_valence'
  | 'invalid_valence'
  | 'kekulization_failed'
  | 'invalid_aromatic_bond';

export interface ValenceViolation {
  atomIndex: number;
  symbol: string;
  kind: ValenceViolationKind;
  actualValence: number;
  allowedValences: number[];
  message: string;
}

export interface SmilesParseOptions {
  /** When true, sub-valent bracket radicals/carbenes (e.g. `[CH3]`) do not trigger `under_valence`. */
  allowRadicals?: boolean;
}

export interface SmilesMolecularGraph {
  smiles: string;
  atoms: SmilesAtom[];
  bonds: SmilesBond[];
  /** Total implicit hydrogens inferred on unbracketed organic-subset atoms. */
  implicitHydrogens: number;
  /** Total hydrogens declared via `Hcount` inside `[...]` bracket atoms. */
  bracketHydrogens: number;
  /** Total hydrogen atoms in the molecule (implicit + bracket + explicit `[H]` nodes). */
  totalHydrogens: number;
  /** Exact cyclomatic circuit rank (`bonds.length - atoms.length + connectedComponents`). */
  ringCount: number;
  /** Number of SMILES ring-closure pairs opened and closed during parsing. */
  ringClosureCount: number;
  /** Number of connected molecular components (`1` for single connected molecule, `>1` for salts/mixtures). */
  connectedComponents: number;
  /** Exact Hill system molecular formula (with net ionic charge suffix if `netCharge !== 0`). */
  hillFormula: string;
  /** Pure elemental Hill formula without charge suffix. */
  elementalHillFormula: string;
  /** Exact atom counts by canonical IUPAC element symbol (including all hydrogens). */
  elementCounts: Record<string, number>;
  /** Sum of formal charges across all atoms. */
  netCharge: number;
  /** True iff all atoms satisfy closed-shell valence rules and all aromatic rings Kekulize cleanly. */
  isValidValence: boolean;
  /** Detailed list of any valence or aromaticity/Kekulization violations. */
  valenceViolations: ValenceViolation[];
}

export class SmilesParseError extends Error {
  public readonly position: number;

  constructor(message: string, position: number) {
    super(`SMILES parse error at index ${position}: ${message}`);
    this.name = 'SmilesParseError';
    this.position = position;
  }
}

/** Complete IUPAC 118-element periodic table indexed by atomic number (1..118). */
const IUPAC_ELEMENTS_BY_Z: readonly string[] = [
  '',
  'H', 'He',
  'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne',
  'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
  'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr',
  'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe',
  'Cs', 'Ba', 'La', 'Ce', 'Pr', 'Nd', 'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu',
  'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po', 'At', 'Rn',
  'Fr', 'Ra', 'Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm', 'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr',
  'Rf', 'Db', 'Sg', 'Bh', 'Hs', 'Mt', 'Ds', 'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og',
];

const ATOMIC_NUMBER_BY_SYMBOL = new Map<string, number>();
for (let z = 1; z < IUPAC_ELEMENTS_BY_Z.length; z++) {
  ATOMIC_NUMBER_BY_SYMBOL.set(IUPAC_ELEMENTS_BY_Z[z]!, z);
}

const BRACKET_AROMATIC_TO_CANONICAL: Readonly<Record<string, string>> = {
  b: 'B',
  c: 'C',
  n: 'N',
  o: 'O',
  p: 'P',
  s: 'S',
  se: 'Se',
  as: 'As',
};

const UNBRACKETED_AROMATIC_TO_CANONICAL: Readonly<Record<string, string>> = {
  b: 'B',
  c: 'C',
  n: 'N',
  o: 'O',
  p: 'P',
  s: 'S',
};

const NOBLE_GAS_Z = new Set<number>([2, 10, 18, 36, 54, 86, 118]);

const NON_METAL_MAIN_GROUP_Z = new Set<number>([
  1, // H
  5, 6, 7, 8, 9, // B, C, N, O, F
  14, 15, 16, 17, // Si, P, S, Cl
  33, 34, 35, // As, Se, Br
  52, 53, // Te, I
]);

type RawBondToken = '-' | '=' | '#' | '$' | ':' | '/' | '\\';

interface OpenRingEntry {
  atomIndex: number;
  bondToken: RawBondToken | null;
  position: number;
}

interface InternalBond {
  index: number;
  source: number;
  target: number;
  explicitToken: RawBondToken | null;
  type: SmilesBondType;
  order: 1 | 1.5 | 2 | 3 | 4;
  kekuleOrder: 1 | 2 | 3 | 4;
  stereo: '/' | '\\' | null;
  isRingClosure: boolean;
  ringNumber: number | null;
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

function isBondChar(ch: string | undefined): ch is RawBondToken {
  return (
    ch === '-' ||
    ch === '=' ||
    ch === '#' ||
    ch === '$' ||
    ch === ':' ||
    ch === '/' ||
    ch === '\\'
  );
}

function bondTokenToProps(token: RawBondToken): {
  type: SmilesBondType;
  order: 1 | 1.5 | 2 | 3 | 4;
  kekuleOrder: 1 | 2 | 3 | 4;
  stereo: '/' | '\\' | null;
} {
  switch (token) {
    case '-':
      return { type: 'single', order: 1, kekuleOrder: 1, stereo: null };
    case '=':
      return { type: 'double', order: 2, kekuleOrder: 2, stereo: null };
    case '#':
      return { type: 'triple', order: 3, kekuleOrder: 3, stereo: null };
    case '$':
      return { type: 'quadruple', order: 4, kekuleOrder: 4, stereo: null };
    case ':':
      return { type: 'aromatic', order: 1.5, kekuleOrder: 1, stereo: null };
    case '/':
      return { type: 'up', order: 1, kekuleOrder: 1, stereo: '/' };
    case '\\':
      return { type: 'down', order: 1, kekuleOrder: 1, stereo: '\\' };
  }
}

/**
 * Computes standard closed-shell valences for `(atomicNumber, formalCharge, inBrackets)`.
 */
function getAllowedValences(
  atomicNumber: number,
  formalCharge: number,
  inBrackets: boolean
): number[] {
  if (NOBLE_GAS_Z.has(atomicNumber)) {
    return formalCharge === 0 ? [0] : [];
  }

  // Hydrogen: H (1), H+ (0), H- (0)
  if (atomicNumber === 1) {
    if (formalCharge === 0) return [1];
    if (formalCharge === 1 || formalCharge === -1) return [0];
    return [];
  }

  // Second-row main-group non-metals/metalloids (B, C, N, O, F) obey exact isoelectronic octet rule
  if (atomicNumber >= 5 && atomicNumber <= 9) {
    const ve = atomicNumber - 2 - formalCharge;
    if (ve < 0 || ve > 8) return [];
    const baseOctetValence = ve <= 4 ? ve : 8 - ve;
    // Neutral nitrogen also permits Daylight pentavalent N(V) (e.g. CN(=O)=O) when conjugated, checked during audit
    if (atomicNumber === 7 && formalCharge === 0) {
      return [3, 5];
    }
    return [baseOctetValence];
  }

  // Group 14 heavier non-metal: Si
  if (atomicNumber === 14) {
    if (formalCharge === 0) return [4];
    if (formalCharge === 1) return [3];
    if (formalCharge === -1) return [3, 5];
    if (formalCharge === -2) return [6];
    return [];
  }

  // Group 15 heavier pnictogens: P (15), As (33)
  if (atomicNumber === 15 || atomicNumber === 33) {
    if (formalCharge === 0) return [3, 5];
    if (formalCharge === 1) return [4];
    if (formalCharge === -1) return [2, 6];
    if (formalCharge === -3) return [0];
    return [];
  }

  // Group 16 heavier chalcogens: S (16), Se (34), Te (52)
  if (atomicNumber === 16 || atomicNumber === 34 || atomicNumber === 52) {
    if (formalCharge === 0) return [2, 4, 6];
    if (formalCharge === 1) return [3, 5];
    if (formalCharge === 2) return [4];
    if (formalCharge === -1) return [1];
    if (formalCharge === -2) return [0];
    return [];
  }

  // Group 17 heavier halogens: Cl (17), Br (35), I (53)
  if (atomicNumber === 17 || atomicNumber === 35 || atomicNumber === 53) {
    if (!inBrackets) {
      // Unbracketed organic-subset Cl, Br, I is strictly monovalent
      return [1];
    }
    if (formalCharge === 0) return [1, 3, 5, 7];
    if (formalCharge === -1) return [0];
    if (formalCharge === 1) return [2, 4, 6];
    if (formalCharge === 2) return [3, 5];
    if (formalCharge === 3) return [4];
    return [];
  }

  // Metals, alkali/alkaline-earth ions, transition metals, lanthanides/actinides: allow coordination 0..8
  return [0, 1, 2, 3, 4, 5, 6, 7, 8];
}

/**
 * Formats an exact IUPAC Hill system molecular formula from element counts and optional net charge.
 * - If Carbon (`C`) is present: `C`, then `H` (if present), then all remaining elements alphabetically.
 * - If Carbon (`C`) is absent: all elements (including `H`) strictly alphabetically.
 */
export function computeHillFormula(
  elementCounts: Record<string, number>,
  netCharge = 0
): string {
  const keys = Object.keys(elementCounts).filter((el) => (elementCounts[el] ?? 0) > 0);
  if (keys.length === 0) {
    return '';
  }

  const ordered: string[] = [];
  if ((elementCounts['C'] ?? 0) > 0) {
    ordered.push('C');
    if ((elementCounts['H'] ?? 0) > 0) {
      ordered.push('H');
    }
    const rest = keys.filter((k) => k !== 'C' && k !== 'H').sort();
    ordered.push(...rest);
  } else {
    ordered.push(...keys.sort());
  }

  let formula = '';
  for (const el of ordered) {
    const count = elementCounts[el]!;
    formula += count === 1 ? el : `${el}${count}`;
  }

  if (netCharge > 0) {
    formula += netCharge === 1 ? '+' : `+${netCharge}`;
  } else if (netCharge < 0) {
    const absCharge = Math.abs(netCharge);
    formula += absCharge === 1 ? '-' : `-${absCharge}`;
  }

  return formula;
}

function parseBracketAtom(
  input: string,
  startPos: number,
  atomIndex: number
): { atom: SmilesAtom; nextPos: number } {
  const closePos = input.indexOf(']', startPos + 1);
  if (closePos === -1) {
    throw new SmilesParseError('Unclosed bracket atom "["', startPos);
  }

  const rawToken = input.slice(startPos, closePos + 1);
  let i = startPos + 1;
  if (i >= closePos) {
    throw new SmilesParseError('Empty bracket atom "[]"', startPos);
  }

  // 1. Optional isotope (1..3 digits)
  let isotope: number | null = null;
  const isoStart = i;
  while (i < closePos && isDigit(input[i])) {
    i++;
  }
  if (i > isoStart) {
    if (i - isoStart > 3) {
      throw new SmilesParseError('Isotope mass number exceeds 3 digits', isoStart);
    }
    isotope = Number.parseInt(input.slice(isoStart, i), 10);
  }

  if (i >= closePos) {
    throw new SmilesParseError('Missing element symbol inside brackets', i);
  }

  // 2. Element symbol (aromatic lowercase `b,c,n,o,p,s,se,as` or IUPAC uppercase `A` / `Ab`)
  let symbol = '';
  let isAromatic = false;
  const firstChar = input[i]!;

  if (firstChar >= 'a' && firstChar <= 'z') {
    const twoChar = i + 1 < closePos ? input.slice(i, i + 2) : '';
    if (twoChar === 'se' || twoChar === 'as') {
      symbol = BRACKET_AROMATIC_TO_CANONICAL[twoChar]!;
      isAromatic = true;
      i += 2;
    } else if (firstChar in BRACKET_AROMATIC_TO_CANONICAL) {
      symbol = BRACKET_AROMATIC_TO_CANONICAL[firstChar]!;
      isAromatic = true;
      i += 1;
    } else {
      throw new SmilesParseError(`Invalid aromatic symbol "${firstChar}" in brackets`, i);
    }
  } else if (firstChar >= 'A' && firstChar <= 'Z') {
    const nextChar = i + 1 < closePos ? input[i + 1] : undefined;
    if (nextChar !== undefined && nextChar >= 'a' && nextChar <= 'z') {
      const candidate = input.slice(i, i + 2);
      if (!ATOMIC_NUMBER_BY_SYMBOL.has(candidate)) {
        throw new SmilesParseError(`Unknown chemical element "${candidate}"`, i);
      }
      symbol = candidate;
      i += 2;
    } else {
      if (!ATOMIC_NUMBER_BY_SYMBOL.has(firstChar)) {
        throw new SmilesParseError(`Unknown chemical element "${firstChar}"`, i);
      }
      symbol = firstChar;
      i += 1;
    }
  } else {
    throw new SmilesParseError(`Expected element symbol in brackets, got "${firstChar}"`, i);
  }

  const atomicNumber = ATOMIC_NUMBER_BY_SYMBOL.get(symbol)!;

  // 3. Optional chirality (`@`, `@@`, `@TH1..2`, `@AL1..2`, `@SP1..3`, `@TB1..20`, `@OH1..30`)
  let chirality: string | null = null;
  if (i < closePos && input[i] === '@') {
    const chirStart = i;
    i++;
    if (i < closePos && input[i] === '@') {
      i++;
    } else if (i + 1 < closePos) {
      const tag = input.slice(i, i + 2);
      if (tag === 'TH' || tag === 'AL' || tag === 'SP' || tag === 'TB' || tag === 'OH') {
        i += 2;
        const numStart = i;
        while (i < closePos && isDigit(input[i])) {
          i++;
        }
        if (i === numStart) {
          throw new SmilesParseError(`Missing chirality class index after "@${tag}"`, chirStart);
        }
      }
    }
    chirality = input.slice(chirStart, i);
  }

  // 4. Optional explicit hydrogen count (`H` or `H0..H9`)
  let bracketHydrogens = 0;
  if (i < closePos && input[i] === 'H') {
    i++;
    if (i < closePos && isDigit(input[i])) {
      bracketHydrogens = Number.parseInt(input[i]!, 10);
      i++;
    } else {
      bracketHydrogens = 1;
    }
  }

  // 5. Optional formal charge (`+`, `-`, `+2`, `-3`, `++`, `--`, etc.)
  let formalCharge = 0;
  if (i < closePos && (input[i] === '+' || input[i] === '-')) {
    const signChar = input[i]!;
    const sign = signChar === '+' ? 1 : -1;
    i++;
    if (i < closePos && isDigit(input[i])) {
      const chargeStart = i;
      while (i < closePos && isDigit(input[i])) {
        i++;
      }
      formalCharge = sign * Number.parseInt(input.slice(chargeStart, i), 10);
    } else {
      let count = 1;
      while (i < closePos && input[i] === signChar) {
        count++;
        i++;
      }
      formalCharge = sign * count;
    }
  }

  // 6. Optional atom class (`:digits`)
  let atomClass: number | null = null;
  if (i < closePos && input[i] === ':') {
    i++;
    const classStart = i;
    while (i < closePos && isDigit(input[i])) {
      i++;
    }
    if (i === classStart) {
      throw new SmilesParseError('Expected digits after ":" atom class', classStart - 1);
    }
    atomClass = Number.parseInt(input.slice(classStart, i), 10);
  }

  if (i !== closePos) {
    throw new SmilesParseError(
      `Unexpected characters "${input.slice(i, closePos)}" inside bracket atom`,
      i
    );
  }

  const allowedValences = getAllowedValences(atomicNumber, formalCharge, true);

  return {
    atom: {
      index: atomIndex,
      symbol,
      rawToken,
      atomicNumber,
      isAromatic,
      inBrackets: true,
      isotope,
      chirality,
      formalCharge,
      atomClass,
      bracketHydrogens,
      implicitHydrogens: 0,
      explicitNeighborHydrogens: 0,
      totalHydrogens: bracketHydrogens,
      degree: 0,
      explicitBondOrderSum: 0,
      valence: 0,
      allowedValences,
    },
    nextPos: closePos + 1,
  };
}

function parseOrganicSubsetAtom(
  input: string,
  pos: number,
  atomIndex: number
): { atom: SmilesAtom; nextPos: number } | null {
  const ch = input[pos]!;
  const next = pos + 1 < input.length ? input[pos + 1] : undefined;

  let rawToken = '';
  let symbol = '';
  let isAromatic = false;

  if (ch === 'C' && next === 'l') {
    rawToken = 'Cl';
    symbol = 'Cl';
  } else if (ch === 'B' && next === 'r') {
    rawToken = 'Br';
    symbol = 'Br';
  } else if (
    ch === 'B' ||
    ch === 'C' ||
    ch === 'N' ||
    ch === 'O' ||
    ch === 'P' ||
    ch === 'S' ||
    ch === 'F' ||
    ch === 'I'
  ) {
    rawToken = ch;
    symbol = ch;
  } else if (ch in UNBRACKETED_AROMATIC_TO_CANONICAL) {
    rawToken = ch;
    symbol = UNBRACKETED_AROMATIC_TO_CANONICAL[ch]!;
    isAromatic = true;
  } else {
    return null;
  }

  const atomicNumber = ATOMIC_NUMBER_BY_SYMBOL.get(symbol)!;
  const allowedValences = getAllowedValences(atomicNumber, 0, false);

  return {
    atom: {
      index: atomIndex,
      symbol,
      rawToken,
      atomicNumber,
      isAromatic,
      inBrackets: false,
      isotope: null,
      chirality: null,
      formalCharge: 0,
      atomClass: null,
      bracketHydrogens: 0,
      implicitHydrogens: 0,
      explicitNeighborHydrogens: 0,
      totalHydrogens: 0,
      degree: 0,
      explicitBondOrderSum: 0,
      valence: 0,
      allowedValences,
    },
    nextPos: pos + rawToken.length,
  };
}

/**
 * Checks whether an alternate path of purely aromatic atoms exists between `u` and `v`
 * without traversing `excludedBondIndex`. Used to distinguish true aromatic ring edges
 * from inter-ring single bonds such as the bridge in biphenyl `c1ccccc1c2ccccc2` or fluorene.
 */
function isEdgeInAromaticCycle(
  u: number,
  v: number,
  excludedBondIndex: number,
  atoms: readonly SmilesAtom[],
  adj: readonly { neighbor: number; bondIndex: number }[][]
): boolean {
  const visited = new Uint8Array(atoms.length);
  const queue: number[] = [u];
  visited[u] = 1;

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++]!;
    if (curr === v) {
      return true;
    }
    for (const edge of adj[curr]!) {
      if (edge.bondIndex === excludedBondIndex) continue;
      if (!atoms[edge.neighbor]!.isAromatic) continue;
      if (visited[edge.neighbor] === 0) {
        visited[edge.neighbor] = 1;
        queue.push(edge.neighbor);
      }
    }
  }
  return false;
}

/**
 * Finds a perfect matching on an induced subgraph of aromatic atoms requiring a Kekulé double bond.
 * Uses connected-component decomposition + degree-1 unit propagation + MRV backtracking,
 * handling both bipartite (naphthalene, indole, caffeine) and non-bipartite (azulene, fullerenes) graphs.
 */
function findKekulePerfectMatching(
  candidateAtoms: readonly number[],
  aromaticBonds: readonly InternalBond[]
): Set<number> | null {
  if (candidateAtoms.length === 0) {
    return new Set<number>();
  }
  if (candidateAtoms.length % 2 !== 0) {
    return null;
  }

  const inCandidate = new Set<number>(candidateAtoms);
  const localAdj = new Map<number, { neighbor: number; bondIndex: number }[]>();
  for (const u of candidateAtoms) {
    localAdj.set(u, []);
  }
  for (const b of aromaticBonds) {
    if (inCandidate.has(b.source) && inCandidate.has(b.target)) {
      localAdj.get(b.source)!.push({ neighbor: b.target, bondIndex: b.index });
      localAdj.get(b.target)!.push({ neighbor: b.source, bondIndex: b.index });
    }
  }

  // Decompose into connected components
  const visited = new Set<number>();
  const matchedBonds = new Set<number>();

  for (const root of candidateAtoms) {
    if (visited.has(root)) continue;
    const component: number[] = [];
    const queue = [root];
    visited.add(root);
    while (queue.length > 0) {
      const curr = queue.pop()!;
      component.push(curr);
      for (const edge of localAdj.get(curr)!) {
        if (!visited.has(edge.neighbor)) {
          visited.add(edge.neighbor);
          queue.push(edge.neighbor);
        }
      }
    }

    if (component.length % 2 !== 0) {
      return null;
    }

    const unmatched = new Set<number>(component);
    let steps = 0;
    const maxSteps = 50_000;

    const solve = (): boolean => {
      if (unmatched.size === 0) return true;
      if (++steps > maxSteps) return false;

      // Pick unmatched vertex with minimum remaining available neighbors (MRV)
      let bestVertex = -1;
      let bestEdges: { neighbor: number; bondIndex: number }[] | null = null;

      for (const u of unmatched) {
        const avail: { neighbor: number; bondIndex: number }[] = [];
        for (const edge of localAdj.get(u)!) {
          if (unmatched.has(edge.neighbor)) {
            avail.push(edge);
          }
        }
        if (avail.length === 0) {
          return false; // Isolated unmatched vertex: dead end
        }
        if (bestEdges === null || avail.length < bestEdges.length) {
          bestVertex = u;
          bestEdges = avail;
          if (avail.length === 1) break; // Forced degree-1 move
        }
      }

      unmatched.delete(bestVertex);
      for (const edge of bestEdges!) {
        unmatched.delete(edge.neighbor);
        matchedBonds.add(edge.bondIndex);
        if (solve()) {
          return true;
        }
        matchedBonds.delete(edge.bondIndex);
        unmatched.add(edge.neighbor);
      }
      unmatched.add(bestVertex);
      return false;
    };

    if (!solve()) {
      return null;
    }
  }

  return matchedBonds;
}

/**
 * Computes implicit hydrogens for unbracketed aliphatic organic-subset atoms.
 */
function inferAliphaticImplicitHydrogens(symbol: string, bondOrderSum: number): number {
  let targets: readonly number[];
  switch (symbol) {
    case 'B':
      targets = [3];
      break;
    case 'C':
      targets = [4];
      break;
    case 'N':
      // Neutral trivalent N adds implicit H up to 3; neutral N never adds implicit H to jump from 4 -> 5
      targets = [3];
      break;
    case 'O':
      targets = [2];
      break;
    case 'P':
      targets = [3, 5];
      break;
    case 'S':
      targets = [2, 4, 6];
      break;
    case 'F':
    case 'Cl':
    case 'Br':
    case 'I':
      targets = [1];
      break;
    default:
      return 0;
  }

  for (const target of targets) {
    if (target >= bondOrderSum) {
      const diff = target - bondOrderSum;
      return Number.isInteger(diff) ? diff : 0;
    }
  }
  return 0;
}

/**
 * Re-validates the valence of an already parsed `SmilesMolecularGraph`.
 */
export function validateMolecularValence(
  graph: Pick<SmilesMolecularGraph, 'atoms' | 'valenceViolations'>
): { isValid: boolean; violations: ValenceViolation[] } {
  return {
    isValid: graph.valenceViolations.length === 0,
    violations: [...graph.valenceViolations],
  };
}

/**
 * Parses a SMILES string into an exact molecular graph (`atoms`, `bonds`, `implicitHydrogens`,
 * `ringCount`), computes the IUPAC Hill formula, Kekulizes aromatic rings, and audits chemical valences.
 */
export function parseSmilesMolecularGraph(
  smilesInput: string,
  options: SmilesParseOptions = {}
): SmilesMolecularGraph {
  const smiles = smilesInput.trim();
  if (smiles.length === 0) {
    throw new SmilesParseError('SMILES string cannot be empty', 0);
  }

  const allowRadicals = options.allowRadicals ?? false;
  const atoms: SmilesAtom[] = [];
  const bonds: InternalBond[] = [];
  const adj: { neighbor: number; bondIndex: number }[][] = [];
  const edgePairSet = new Set<string>();

  const branchStack: number[] = [];
  const openRings = new Map<number, OpenRingEntry>();

  let currentAtom: number | null = null;
  let pendingBond: RawBondToken | null = null;
  let pendingDisconnect = false;
  let ringClosureCount = 0;

  const addBond = (
    u: number,
    v: number,
    explicitToken: RawBondToken | null,
    isRingClosure: boolean,
    ringNumber: number | null,
    stereoOverride: '/' | '\\' | null,
    pos: number
  ): void => {
    if (u === v) {
      throw new SmilesParseError(`Self-loop bond on atom ${u}`, pos);
    }
    const lo = Math.min(u, v);
    const hi = Math.max(u, v);
    const key = `${lo}:${hi}`;
    if (edgePairSet.has(key)) {
      throw new SmilesParseError(`Duplicate parallel bond between atoms ${u} and ${v}`, pos);
    }
    edgePairSet.add(key);

    let type: SmilesBondType;
    let order: 1 | 1.5 | 2 | 3 | 4;
    let kekuleOrder: 1 | 2 | 3 | 4;
    let stereo: '/' | '\\' | null = null;

    if (explicitToken !== null) {
      const props = bondTokenToProps(explicitToken);
      type = props.type;
      order = props.order;
      kekuleOrder = props.kekuleOrder;
      stereo = stereoOverride ?? props.stereo;
      if (stereo !== null) {
        type = stereo === '/' ? 'up' : 'down';
      }
    } else if (atoms[u]!.isAromatic && atoms[v]!.isAromatic) {
      type = 'aromatic';
      order = 1.5;
      kekuleOrder = 1;
    } else {
      type = 'single';
      order = 1;
      kekuleOrder = 1;
    }

    const bondIndex = bonds.length;
    bonds.push({
      index: bondIndex,
      source: u,
      target: v,
      explicitToken,
      type,
      order,
      kekuleOrder,
      stereo,
      isRingClosure,
      ringNumber,
    });
    adj[u]!.push({ neighbor: v, bondIndex });
    adj[v]!.push({ neighbor: u, bondIndex });
  };

  let pos = 0;
  while (pos < smiles.length) {
    const ch = smiles[pos]!;

    // Disconnected fragment separator `.`
    if (ch === '.') {
      if (currentAtom === null || pendingBond !== null || pendingDisconnect) {
        throw new SmilesParseError('Unexpected "." disconnection separator', pos);
      }
      pendingDisconnect = true;
      currentAtom = null;
      pos++;
      continue;
    }

    // Branch open `(`
    if (ch === '(') {
      if (currentAtom === null) {
        throw new SmilesParseError('Branch "(" cannot appear without a preceding atom', pos);
      }
      if (pendingBond !== null) {
        throw new SmilesParseError('Bond symbol must appear inside "(", not before "("', pos);
      }
      if (pos + 1 < smiles.length && smiles[pos + 1] === ')') {
        throw new SmilesParseError('Empty branch "()" is invalid', pos);
      }
      branchStack.push(currentAtom);
      pos++;
      continue;
    }

    // Branch close `)`
    if (ch === ')') {
      if (branchStack.length === 0) {
        throw new SmilesParseError('Unmatched closing parenthesis ")"', pos);
      }
      if (pendingBond !== null || pendingDisconnect) {
        throw new SmilesParseError('Dangling bond or "." before closing ")"', pos);
      }
      currentAtom = branchStack.pop()!;
      pos++;
      continue;
    }

    // Explicit bond token (`-`, `=`, `#`, `$`, `:`, `/`, `\`)
    if (isBondChar(ch)) {
      if (currentAtom === null || pendingDisconnect) {
        throw new SmilesParseError(`Bond symbol "${ch}" requires a preceding atom`, pos);
      }
      if (pendingBond !== null) {
        throw new SmilesParseError(`Consecutive bond symbols "${pendingBond}${ch}"`, pos);
      }
      pendingBond = ch;
      pos++;
      continue;
    }

    // Ring closure (`0..9` or `%00..%99`) attached to `currentAtom`
    if (isDigit(ch) || ch === '%') {
      if (currentAtom === null || pendingDisconnect) {
        throw new SmilesParseError('Ring closure requires an immediately preceding atom', pos);
      }
      const closurePos = pos;
      let ringNumber: number;
      if (ch === '%') {
        if (pos + 2 >= smiles.length || !isDigit(smiles[pos + 1]) || !isDigit(smiles[pos + 2])) {
          throw new SmilesParseError(' Expected two digits after "%" ring closure', pos);
        }
        ringNumber = Number.parseInt(smiles.slice(pos + 1, pos + 3), 10);
        pos += 3;
      } else {
        ringNumber = Number.parseInt(ch, 10);
        pos += 1;
      }

      const ringBondToken = pendingBond;
      pendingBond = null;

      const existing = openRings.get(ringNumber);
      if (existing === undefined) {
        openRings.set(ringNumber, {
          atomIndex: currentAtom,
          bondToken: ringBondToken,
          position: closurePos,
        });
      } else {
        openRings.delete(ringNumber);
        ringClosureCount++;

        // Reconcile ring opening and closing bond specifications
        let resolvedToken: RawBondToken | null = null;
        let stereoOverride: '/' | '\\' | null = null;

        if (existing.bondToken !== null && ringBondToken !== null) {
          const openProps = bondTokenToProps(existing.bondToken);
          const closeProps = bondTokenToProps(ringBondToken);
          if (openProps.order !== closeProps.order) {
            throw new SmilesParseError(
              `Conflicting bond orders "${existing.bondToken}" and "${ringBondToken}" on ring closure ${ringNumber}`,
              closurePos
            );
          }
          if (openProps.stereo !== null && closeProps.stereo !== null) {
            const invertedClose: '/' | '\\' = closeProps.stereo === '/' ? '\\' : '/';
            if (openProps.stereo !== invertedClose) {
              throw new SmilesParseError(
                `Conflicting directional stereo bonds on ring closure ${ringNumber}`,
                closurePos
              );
            }
            resolvedToken = existing.bondToken;
            stereoOverride = openProps.stereo;
          } else if (openProps.stereo !== null) {
            resolvedToken = existing.bondToken;
            stereoOverride = openProps.stereo;
          } else if (closeProps.stereo !== null) {
            const invertedClose: '/' | '\\' = closeProps.stereo === '/' ? '\\' : '/';
            resolvedToken = invertedClose;
            stereoOverride = invertedClose;
          } else {
            resolvedToken = existing.bondToken;
          }
        } else if (existing.bondToken !== null) {
          resolvedToken = existing.bondToken;
        } else if (ringBondToken !== null) {
          if (ringBondToken === '/' || ringBondToken === '\\') {
            const invertedClose: '/' | '\\' = ringBondToken === '/' ? '\\' : '/';
            resolvedToken = invertedClose;
            stereoOverride = invertedClose;
          } else {
            resolvedToken = ringBondToken;
          }
        }

        addBond(
          existing.atomIndex,
          currentAtom,
          resolvedToken,
          true,
          ringNumber,
          stereoOverride,
          closurePos
        );
      }
      continue;
    }

    // Atom (`[...]` bracket atom or organic subset atom)
    let parsedAtom: { atom: SmilesAtom; nextPos: number } | null = null;
    if (ch === '[') {
      parsedAtom = parseBracketAtom(smiles, pos, atoms.length);
    } else {
      parsedAtom = parseOrganicSubsetAtom(smiles, pos, atoms.length);
    }

    if (parsedAtom === null) {
      throw new SmilesParseError(`Unexpected character "${ch}"`, pos);
    }

    const newAtomIndex = atoms.length;
    atoms.push(parsedAtom.atom);
    adj.push([]);

    if (currentAtom !== null && !pendingDisconnect) {
      addBond(currentAtom, newAtomIndex, pendingBond, false, null, null, pos);
    }

    pendingBond = null;
    pendingDisconnect = false;
    currentAtom = newAtomIndex;
    pos = parsedAtom.nextPos;
  }

  if (pendingBond !== null) {
    throw new SmilesParseError(`Trailing bond symbol "${pendingBond}" at end of SMILES`, smiles.length - 1);
  }
  if (pendingDisconnect) {
    throw new SmilesParseError('Trailing "." separator at end of SMILES', smiles.length - 1);
  }
  if (branchStack.length > 0) {
    throw new SmilesParseError(`Unclosed "(" (${branchStack.length} remaining)`, smiles.length);
  }
  if (openRings.size > 0) {
    const [unclosedRing, entry] = openRings.entries().next().value as [number, OpenRingEntry];
    throw new SmilesParseError(`Unclosed ring closure ${unclosedRing}`, entry.position);
  }

  // Downgrade implicit aromatic-to-aromatic bonds that do not lie on any aromatic ring
  // (e.g. the inter-ring C-C single bond in biphenyl `c1ccccc1c2ccccc2` or fluorene)
  for (const bond of bonds) {
    if (bond.explicitToken === null && bond.type === 'aromatic') {
      if (!isEdgeInAromaticCycle(bond.source, bond.target, bond.index, atoms, adj)) {
        bond.type = 'single';
        bond.order = 1;
        bond.kekuleOrder = 1;
      }
    }
  }

  const valenceViolations: ValenceViolation[] = [];

  // Flag explicit `:` aromatic bonds attached to non-aromatic atoms
  for (const bond of bonds) {
    if (bond.type === 'aromatic') {
      const src = atoms[bond.source]!;
      const dst = atoms[bond.target]!;
      if (!src.isAromatic || !dst.isAromatic) {
        const offender = !src.isAromatic ? src : dst;
        valenceViolations.push({
          atomIndex: offender.index,
          symbol: offender.symbol,
          kind: 'invalid_aromatic_bond',
          actualValence: offender.valence,
          allowedValences: offender.allowedValences,
          message: `Aromatic bond ":" cannot attach to non-aromatic atom ${offender.symbol}[${offender.index}]`,
        });
      }
    }
  }

  // Compute degree, explicit neighbor H count, non-aromatic bond order sum, and aromatic degree
  const nonAromOrderSums = new Float64Array(atoms.length);
  const aromDegrees = new Int32Array(atoms.length);

  for (const atom of atoms) {
    const neighbors = adj[atom.index]!;
    atom.degree = neighbors.length;
    let explicitBondOrderSum = 0;
    let nonAromSum = 0;
    let aromDeg = 0;
    let neighborH = 0;

    for (const edge of neighbors) {
      const b = bonds[edge.bondIndex]!;
      explicitBondOrderSum += b.order;
      if (b.type === 'aromatic') {
        aromDeg++;
      } else {
        nonAromSum += b.order;
      }
      if (atoms[edge.neighbor]!.atomicNumber === 1) {
        neighborH++;
      }
    }

    atom.explicitBondOrderSum = explicitBondOrderSum;
    atom.explicitNeighborHydrogens = neighborH;
    nonAromOrderSums[atom.index] = nonAromSum;
    aromDegrees[atom.index] = aromDeg;
  }

  // Infer implicit hydrogens for unbracketed atoms
  for (const atom of atoms) {
    if (!atom.inBrackets) {
      if (!atom.isAromatic) {
        atom.implicitHydrogens = inferAliphaticImplicitHydrogens(
          atom.symbol,
          atom.explicitBondOrderSum
        );
      } else {
        const nonArom = nonAromOrderSums[atom.index]!;
        const aromDeg = aromDegrees[atom.index]!;
        // OpenSMILES: unbracketed `c` and `b` with 2 ring aromatic bonds and 0 non-aromatic bonds take 1 implicit H;
        // unbracketed `n, o, p, s` take 0 implicit H (pyrrole/phosphole H is written `[nH]`, `[pH]`).
        if ((atom.symbol === 'C' || atom.symbol === 'B') && nonArom === 0 && aromDeg === 2) {
          atom.implicitHydrogens = 1;
        } else {
          atom.implicitHydrogens = 0;
        }
      }
    }
    atom.totalHydrogens =
      atom.implicitHydrogens + atom.bracketHydrogens + atom.explicitNeighborHydrogens;
  }

  // Kekulize aromatic atoms & bonds
  const doubleBondCandidates: number[] = [];
  const invalidAromaticAtoms = new Set<number>();

  for (const atom of atoms) {
    if (!atom.isAromatic) continue;
    const aromDeg = aromDegrees[atom.index]!;
    const nonArom = nonAromOrderSums[atom.index]!;
    const sigmaValence = nonArom + atom.implicitHydrogens + atom.bracketHydrogens + aromDeg;
    const totalSubstituents = atom.degree + atom.implicitHydrogens + atom.bracketHydrogens;

    // Second-row elements (B, C, N, O) with >= 4 sigma neighbors are sp3 and cannot be aromatic
    const row2StericBlocked =
      atom.atomicNumber >= 5 && atom.atomicNumber <= 8 && totalSubstituents > 3;

    if (aromDeg < 2 || row2StericBlocked) {
      invalidAromaticAtoms.add(atom.index);
      valenceViolations.push({
        atomIndex: atom.index,
        symbol: atom.symbol,
        kind: 'kekulization_failed',
        actualValence: sigmaValence,
        allowedValences: atom.allowedValences,
        message: row2StericBlocked
          ? `Atom ${atom.symbol}[${atom.index}] has ${totalSubstituents} sigma attachments and cannot be sp2-aromatic`
          : `Aromatic atom ${atom.symbol}[${atom.index}] does not belong to a valid aromatic ring`,
      });
      continue;
    }

    const canTakeZeroPi = atom.allowedValences.includes(sigmaValence);
    const canTakeOnePi = atom.allowedValences.includes(sigmaValence + 1);

    if (canTakeOnePi) {
      doubleBondCandidates.push(atom.index);
    } else if (!canTakeZeroPi) {
      invalidAromaticAtoms.add(atom.index);
      valenceViolations.push({
        atomIndex: atom.index,
        symbol: atom.symbol,
        kind: 'kekulization_failed',
        actualValence: sigmaValence,
        allowedValences: atom.allowedValences,
        message: `Aromatic atom ${atom.symbol}[${atom.index}] cannot achieve a valid Kekulé valence (${sigmaValence} or ${sigmaValence + 1} not in [${atom.allowedValences.join(', ')}])`,
      });
    }
  }

  const aromaticBonds = bonds.filter(
    (b) =>
      b.type === 'aromatic' &&
      !invalidAromaticAtoms.has(b.source) &&
      !invalidAromaticAtoms.has(b.target)
  );

  const matchedDoubleBonds = findKekulePerfectMatching(doubleBondCandidates, aromaticBonds);
  if (matchedDoubleBonds === null) {
    // Identify first candidate atom to anchor the Kekulization error
    const anchorIdx = doubleBondCandidates[0] ?? 0;
    const anchor = atoms[anchorIdx]!;
    valenceViolations.push({
      atomIndex: anchor.index,
      symbol: anchor.symbol,
      kind: 'kekulization_failed',
      actualValence:
        nonAromOrderSums[anchor.index]! +
        aromDegrees[anchor.index]! +
        anchor.implicitHydrogens +
        anchor.bracketHydrogens,
      allowedValences: anchor.allowedValences,
      message: `Failed to Kekulize aromatic π-system around ${anchor.symbol}[${anchor.index}]`,
    });
  } else {
    for (const bond of aromaticBonds) {
      bond.kekuleOrder = matchedDoubleBonds.has(bond.index) ? 2 : 1;
    }
  }

  // Compute final integer valence and audit each atom for valence violations
  const alreadyFlaggedAtoms = new Set<number>(valenceViolations.map((v) => v.atomIndex));

  for (const atom of atoms) {
    let kekuleBondSum = 0;
    for (const edge of adj[atom.index]!) {
      kekuleBondSum += bonds[edge.bondIndex]!.kekuleOrder;
    }
    atom.valence = kekuleBondSum + atom.implicitHydrogens + atom.bracketHydrogens;

    if (alreadyFlaggedAtoms.has(atom.index)) {
      continue;
    }

    const allowed = atom.allowedValences;
    const totalSubstituents = atom.degree + atom.implicitHydrogens + atom.bracketHydrogens;

    // Special check for neutral pentavalent N(V): second-row N cannot form >4 sigma bonds (e.g. CN(C)(C)(C)C)
    if (
      atom.atomicNumber === 7 &&
      atom.formalCharge === 0 &&
      atom.valence === 5 &&
      totalSubstituents > 3
    ) {
      valenceViolations.push({
        atomIndex: atom.index,
        symbol: atom.symbol,
        kind: 'over_valence',
        actualValence: atom.valence,
        allowedValences: [3],
        message: `Nitrogen N[${atom.index}] exceeds second-row octet with ${totalSubstituents} sigma bonds`,
      });
      continue;
    }

    if (!allowed.includes(atom.valence)) {
      if (allowed.length === 0) {
        valenceViolations.push({
          atomIndex: atom.index,
          symbol: atom.symbol,
          kind: 'invalid_valence',
          actualValence: atom.valence,
          allowedValences: allowed,
          message: `Atom ${atom.symbol}[${atom.index}] has impossible formal charge ${atom.formalCharge}`,
        });
        continue;
      }

      const maxAllowed = Math.max(...allowed);
      const minAllowed = Math.min(...allowed);

      if (atom.valence > maxAllowed) {
        valenceViolations.push({
          atomIndex: atom.index,
          symbol: atom.symbol,
          kind: 'over_valence',
          actualValence: atom.valence,
          allowedValences: allowed,
          message: `Atom ${atom.symbol}[${atom.index}] valence ${atom.valence} exceeds maximum permitted (${maxAllowed})`,
        });
      } else if (atom.valence < minAllowed) {
        if (!allowRadicals && NON_METAL_MAIN_GROUP_Z.has(atom.atomicNumber)) {
          valenceViolations.push({
            atomIndex: atom.index,
            symbol: atom.symbol,
            kind: 'under_valence',
            actualValence: atom.valence,
            allowedValences: allowed,
            message: `Atom ${atom.symbol}[${atom.index}] has sub-valent/radical valence ${atom.valence} (expected [${allowed.join(', ')}])`,
          });
        }
      } else {
        // Intermediate forbidden valence (e.g. neutral N with valence 4, or neutral S with valence 3 in brackets)
        valenceViolations.push({
          atomIndex: atom.index,
          symbol: atom.symbol,
          kind: 'invalid_valence',
          actualValence: atom.valence,
          allowedValences: allowed,
          message: `Atom ${atom.symbol}[${atom.index}] valence ${atom.valence} is not in permitted [${allowed.join(', ')}]`,
        });
      }
    }
  }

  // Count connected components via BFS for exact cyclomatic ringCount = E - V + C
  const compVisited = new Uint8Array(atoms.length);
  let connectedComponents = 0;
  for (let i = 0; i < atoms.length; i++) {
    if (compVisited[i] !== 0) continue;
    connectedComponents++;
    const queue = [i];
    compVisited[i] = 1;
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++]!;
      for (const edge of adj[curr]!) {
        if (compVisited[edge.neighbor] === 0) {
          compVisited[edge.neighbor] = 1;
          queue.push(edge.neighbor);
        }
      }
    }
  }

  const ringCount = bonds.length - atoms.length + connectedComponents;

  // Aggregate exact element counts, hydrogens, and net charge
  const elementCounts: Record<string, number> = {};
  let totalImplicitHydrogens = 0;
  let totalBracketHydrogens = 0;
  let netCharge = 0;

  for (const atom of atoms) {
    elementCounts[atom.symbol] = (elementCounts[atom.symbol] ?? 0) + 1;
    const virtualH = atom.implicitHydrogens + atom.bracketHydrogens;
    if (virtualH > 0) {
      elementCounts['H'] = (elementCounts['H'] ?? 0) + virtualH;
    }
    totalImplicitHydrogens += atom.implicitHydrogens;
    totalBracketHydrogens += atom.bracketHydrogens;
    netCharge += atom.formalCharge;
  }

  const totalHydrogens = elementCounts['H'] ?? 0;
  const hillFormula = computeHillFormula(elementCounts, netCharge);
  const elementalHillFormula = computeHillFormula(elementCounts, 0);

  const publicBonds: SmilesBond[] = bonds.map((b) => ({
    index: b.index,
    source: b.source,
    target: b.target,
    type: b.type,
    order: b.order,
    kekuleOrder: b.kekuleOrder,
    stereo: b.stereo,
    isRingClosure: b.isRingClosure,
    ringNumber: b.ringNumber,
  }));

  return {
    smiles,
    atoms,
    bonds: publicBonds,
    implicitHydrogens: totalImplicitHydrogens,
    bracketHydrogens: totalBracketHydrogens,
    totalHydrogens,
    ringCount,
    ringClosureCount,
    connectedComponents,
    hillFormula,
    elementalHillFormula,
    elementCounts,
    netCharge,
    isValidValence: valenceViolations.length === 0,
    valenceViolations,
  };
}
