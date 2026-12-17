/**
 * Pure-TS Circular Topological Fingerprint (ECFP4-like Morgan Algorithm),
 * Pairwise Tanimoto / Dice Similarity Matrix & Taylor-Butina Leader-Follower Clustering.
 *
 * References:
 * - Rogers, D.; Hahn, M. Extended-Connectivity Fingerprints. J. Chem. Inf. Model. 2010, 50, 742-754.
 * - Butina, D. Unsupervised Data Base Clustering Based on Daylight's Fingerprint and Tanimoto
 *   Similarity: A Fast and Automated Way To Cluster Small and Large Data Sets.
 *   J. Chem. Inf. Comput. Sci. 1999, 39, 747-750.
 */

export interface MorganAtom {
  index: number;
  symbol: string;
  atomicNumber: number;
  degree: number;
  totalHydrogens: number;
  formalCharge: number;
  isotope: number | null;
  isAromatic: boolean;
  inRing: boolean;
}

export interface MorganBond {
  index: number;
  source: number;
  target: number;
  order: 1 | 1.5 | 2 | 3;
  isAromatic: boolean;
  inRing: boolean;
}

export interface MorganMolecularGraph {
  smiles: string;
  atoms: MorganAtom[];
  bonds: MorganBond[];
  ringCount: number;
}

export interface MorganFingerprintOptions {
  /** Maximum circular neighborhood radius (default: 2, i.e. r = 0..2, ECFP4). */
  radius?: number;
  /** Folded bitvector length, must be a positive multiple of 32 (default: 1024). */
  nBits?: number;
  /** Deduplicate structurally redundant bond-set neighborhoods per Rogers & Hahn (default: true). */
  deduplicateSubstructures?: boolean;
}

export interface MorganFeature {
  hash: number;
  bitIndex: number;
  radius: number;
  centerAtomIndex: number;
}

export interface MorganFingerprint {
  smiles: string;
  radius: number;
  nBits: number;
  /** Folded bitvector stored as 32-bit unsigned words (32 words = 1024 bits by default). */
  bits: Uint32Array;
  /** Count of set bits ('1' bits) in `bits`. */
  onBitCount: number;
  /** Sorted bit positions (0 .. nBits - 1) set to 1. */
  onBits: number[];
  /** Fraction of set bits (onBitCount / nBits). */
  density: number;
  /** Sorted unique un-folded 32-bit unsigned feature hashes across r = 0..radius. */
  uniqueFeatureHashes: number[];
  /** Emitted circular neighborhood features prior to folding. */
  features: MorganFeature[];
  /** Parsed heavy-atom molecular graph. */
  graph: MorganMolecularGraph;
}

export interface CompoundInput {
  id?: string;
  label?: string;
  smiles: string;
}

export interface PairwiseSimilarityResult {
  tanimoto: number;
  tanimotoDistance: number;
  dice: number;
  commonOnBits: number;
  unionOnBits: number;
  bitsA: number;
  bitsB: number;
}

export interface SimilarityMatrixResult {
  ids: string[];
  smilesList: string[];
  fingerprints: MorganFingerprint[];
  tanimotoMatrix: number[][];
  diceMatrix: number[][];
  meanPairwiseTanimoto: number;
  minPairwiseTanimoto: number;
  maxPairwiseTanimoto: number;
}

export interface ButinaClusterOptions extends MorganFingerprintOptions {
  /** Minimum Tanimoto similarity [0, 1] required for a follower to join a leader's sphere (default: 0.6). */
  similarityCutoff?: number;
}

export interface ButinaCluster {
  clusterId: number;
  centroidIndex: number;
  centroidId: string;
  centroidSmiles: string;
  memberIndices: number[];
  memberIds: string[];
  size: number;
  isSingleton: boolean;
  /** True when the centroid had zero neighbors >= similarityCutoff across the full dataset. */
  isTrueSingleton: boolean;
  /** Mean Tanimoto similarity of all members in this cluster to its centroid. */
  meanSimilarityToCentroid: number;
}

export interface ButinaClusteringResult {
  similarityCutoff: number;
  distanceCutoff: number;
  clusters: ButinaCluster[];
  /** Maps each input compound index (0..N-1) to its assigned clusterId. */
  clusterAssignments: number[];
  clusterCount: number;
  singletonCount: number;
  trueSingletonCount: number;
  matrix: SimilarityMatrixResult;
}

// ============================================================================
// Periodic Table & OpenSMILES Valence Metadata
// ============================================================================

const ATOMIC_NUMBERS: Readonly<Record<string, number>> = {
  "*": 0,
  H: 1, He: 2, Li: 3, Be: 4, B: 5, C: 6, N: 7, O: 8, F: 9, Ne: 10,
  Na: 11, Mg: 12, Al: 13, Si: 14, P: 15, S: 16, Cl: 17, Ar: 18,
  K: 19, Ca: 20, Sc: 21, Ti: 22, V: 23, Cr: 24, Mn: 25, Fe: 26, Co: 27, Ni: 28, Cu: 29, Zn: 30,
  Ga: 31, Ge: 32, As: 33, Se: 34, Br: 35, Kr: 36,
  Rb: 37, Sr: 38, Y: 39, Zr: 40, Nb: 41, Mo: 42, Tc: 43, Ru: 44, Rh: 45, Pd: 46, Ag: 47, Cd: 48,
  In: 49, Sn: 50, Sb: 51, Te: 52, I: 53, Xe: 54,
  Cs: 55, Ba: 56, La: 57, Ce: 58, Pr: 59, Nd: 60, Pm: 61, Sm: 62, Eu: 63, Gd: 64, Tb: 65, Dy: 66,
  Ho: 67, Er: 68, Tm: 69, Yb: 70, Lu: 71,
  Hf: 72, Ta: 73, W: 74, Re: 75, Os: 76, Ir: 77, Pt: 78, Au: 79, Hg: 80,
  Tl: 81, Pb: 82, Bi: 83, Po: 84, At: 85, Rn: 86,
  Fr: 87, Ra: 88, Ac: 89, Th: 90, Pa: 91, U: 92, Np: 93, Pu: 94, Am: 95, Cm: 96, Bk: 97, Cf: 98,
  Es: 99, Fm: 100, Md: 101, No: 102, Lr: 103,
  Rf: 104, Db: 105, Sg: 106, Bh: 107, Hs: 108, Mt: 109, Ds: 110, Rg: 111, Cn: 112,
  Nh: 113, Fl: 114, Mc: 115, Lv: 116, Ts: 117, Og: 118,
};

const ORGANIC_SUBSET_VALENCES: Readonly<Record<string, readonly number[]>> = {
  B: [3],
  C: [4],
  N: [3, 5],
  O: [2],
  P: [3, 5],
  S: [2, 4, 6],
  F: [1],
  Cl: [1],
  Br: [1],
  I: [1],
};

const AROMATIC_BRACKET_SYMBOLS: Readonly<Record<string, string>> = {
  b: "B",
  c: "C",
  n: "N",
  o: "O",
  p: "P",
  s: "S",
  se: "Se",
  as: "As",
};

// ============================================================================
// 32-Bit FNV-1a + MurmurHash3 Avalanche Finalizer & Bitwise Utilities
// ============================================================================

/**
 * Deterministic 32-bit hash combining FNV-1a byte streaming over 32-bit integer words
 * with MurmurHash3's `fmix32` full-avalanche finalizer.
 */
export function fnv1aMurmur32(words: readonly number[]): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] >>> 0;
    h = Math.imul(h ^ (w & 0xff), 0x01000193);
    h = Math.imul(h ^ ((w >>> 8) & 0xff), 0x01000193);
    h = Math.imul(h ^ ((w >>> 16) & 0xff), 0x01000193);
    h = Math.imul(h ^ ((w >>> 24) & 0xff), 0x01000193);
  }
  // MurmurHash3 32-bit finalizer (fmix32) for uniform bit folding
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Fast SWAR 32-bit Hamming weight (population count).
 */
export function popcount32(word: number): number {
  let v = word >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function countBitvectorOnBits(bits: Uint32Array): number {
  let total = 0;
  for (let i = 0; i < bits.length; i++) {
    total += popcount32(bits[i]);
  }
  return total;
}

// ============================================================================
// Self-Contained SMILES Parser & Hückel Aromaticity Normalizer
// ============================================================================

interface RawParsedAtom {
  symbol: string;
  atomicNumber: number;
  isAromatic: boolean;
  isBracket: boolean;
  explicitH: number;
  formalCharge: number;
  isotope: number | null;
  totalH: number;
  inRing: boolean;
}

interface RawParsedBond {
  source: number;
  target: number;
  symbol: string | null; // '-', '=', '#', ':', '/', '\\', or null (implicit)
  order: 1 | 1.5 | 2 | 3;
  isAromatic: boolean;
  inRing: boolean;
}

function parseBracketAtom(content: string): Omit<RawParsedAtom, "totalH" | "inRing"> {
  let pos = 0;
  const len = content.length;
  if (len === 0) {
    throw new Error("Empty bracket atom [] in SMILES");
  }

  // 1. Optional isotope digits
  let isotopeStr = "";
  while (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
    isotopeStr += content[pos];
    pos++;
  }
  const isotope = isotopeStr.length > 0 ? Number.parseInt(isotopeStr, 10) : null;

  if (pos >= len) {
    throw new Error(`Missing element symbol in bracket atom [${content}]`);
  }

  // 2. Element symbol (uppercase + optional lowercase, aromatic lowercase, or '*')
  let symbol = "";
  let isAromatic = false;
  const first = content[pos];

  if (first === "*") {
    symbol = "*";
    pos++;
  } else if (first >= "A" && first <= "Z") {
    if (pos + 1 < len && content[pos + 1] >= "a" && content[pos + 1] <= "z") {
      const twoChar = first + content[pos + 1];
      // Avoid consuming lowercase 'h' if not a valid 2-letter element (e.g. [CH3] vs [CoH] vs [Rh])
      // Note: 'H' in SMILES explicit hydrogen count is ALWAYS uppercase 'H', so lowercase a-z is always part of symbol!
      if (ATOMIC_NUMBERS[twoChar] !== undefined) {
        symbol = twoChar;
        pos += 2;
      } else {
        symbol = first;
        pos += 1;
      }
    } else {
      symbol = first;
      pos += 1;
    }
    if (symbol === "D" && isotope === null) {
      symbol = "H";
      return parseBracketTail(content, pos, symbol, 1, false, 2);
    }
    if (symbol === "T" && isotope === null) {
      symbol = "H";
      return parseBracketTail(content, pos, symbol, 1, false, 3);
    }
  } else if (first >= "a" && first <= "z") {
    const twoChar = pos + 1 < len ? content.slice(pos, pos + 2) : "";
    if (twoChar.length === 2 && AROMATIC_BRACKET_SYMBOLS[twoChar] !== undefined) {
      symbol = AROMATIC_BRACKET_SYMBOLS[twoChar];
      isAromatic = true;
      pos += 2;
    } else if (AROMATIC_BRACKET_SYMBOLS[first] !== undefined) {
      symbol = AROMATIC_BRACKET_SYMBOLS[first];
      isAromatic = true;
      pos += 1;
    } else {
      throw new Error(`Unknown aromatic element '${first}' in bracket atom [${content}]`);
    }
  } else {
    throw new Error(`Invalid element character '${first}' in bracket atom [${content}]`);
  }

  const atomicNumber = ATOMIC_NUMBERS[symbol];
  if (atomicNumber === undefined) {
    throw new Error(`Unknown element symbol '${symbol}' in bracket atom [${content}]`);
  }

  return parseBracketTail(content, pos, symbol, atomicNumber, isAromatic, isotope);
}

function parseBracketTail(
  content: string,
  startPos: number,
  symbol: string,
  atomicNumber: number,
  isAromatic: boolean,
  isotope: number | null,
): Omit<RawParsedAtom, "totalH" | "inRing"> {
  let pos = startPos;
  const len = content.length;

  // 3. Optional chirality: '@', '@@', or extended '@TH1', '@AL2', '@SP1', '@TB12', '@OH20'
  if (pos < len && content[pos] === "@") {
    pos++;
    if (pos < len && content[pos] === "@") {
      pos++;
    } else if (pos + 1 < len && content[pos] >= "A" && content[pos] <= "Z" && content[pos + 1] >= "A" && content[pos + 1] <= "Z") {
      const tag = content.slice(pos, pos + 2);
      if (tag === "TH" || tag === "AL" || tag === "SP" || tag === "TB" || tag === "OH") {
        pos += 2;
        while (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
          pos++;
        }
      }
    }
  }

  // 4. Optional explicit hydrogen count: 'H' or 'H<digits>'
  let explicitH = 0;
  if (pos < len && content[pos] === "H") {
    pos++;
    let hDigits = "";
    while (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
      hDigits += content[pos];
      pos++;
    }
    explicitH = hDigits.length > 0 ? Number.parseInt(hDigits, 10) : 1;
  }

  // 5. Optional formal charge: '+2', '++', '2+', '-1', '--', '2-'
  let formalCharge = 0;
  if (pos < len && (content[pos] === "+" || content[pos] === "-")) {
    const sign = content[pos] === "+" ? 1 : -1;
    const signChar = content[pos];
    pos++;
    let count = 1;
    if (pos < len && content[pos] === signChar) {
      while (pos < len && content[pos] === signChar) {
        count++;
        pos++;
      }
    } else {
      let cDigits = "";
      while (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
        cDigits += content[pos];
        pos++;
      }
      if (cDigits.length > 0) {
        count = Number.parseInt(cDigits, 10);
      }
    }
    formalCharge = sign * count;
  } else if (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
    // Also accept digits-before-sign notation e.g. [Fe3+], [Ca2+]
    let cDigits = "";
    while (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
      cDigits += content[pos];
      pos++;
    }
    if (pos < len && (content[pos] === "+" || content[pos] === "-")) {
      const sign = content[pos] === "+" ? 1 : -1;
      pos++;
      formalCharge = sign * Number.parseInt(cDigits, 10);
    } else {
      throw new Error(`Unexpected digits '${cDigits}' in bracket atom [${content}]`);
    }
  }

  // 6. Optional atom map class ':digits'
  if (pos < len && content[pos] === ":") {
    pos++;
    if (pos >= len) {
      throw new Error(`Missing atom class digits in [${content}]`);
    }
    while (pos < len && content.charCodeAt(pos) >= 48 && content.charCodeAt(pos) <= 57) {
      pos++;
    }
  }

  if (pos !== len) {
    throw new Error(`Unrecognized trailing specification '${content.slice(pos)}' in bracket atom [${content}]`);
  }

  return {
    symbol,
    atomicNumber,
    isAromatic,
    isBracket: true,
    explicitH,
    formalCharge,
    isotope,
  };
}

function resolveBondOrderFromSymbol(
  symbol: string | null,
  atomA: RawParsedAtom,
  atomB: RawParsedAtom,
): { order: 1 | 1.5 | 2 | 3; isAromatic: boolean } {
  if (symbol === "=") return { order: 2, isAromatic: false };
  if (symbol === "#") return { order: 3, isAromatic: false };
  if (symbol === ":") return { order: 1.5, isAromatic: true };
  if (symbol === "-" || symbol === "/" || symbol === "\\") {
    return { order: 1, isAromatic: false };
  }
  if (atomA.isAromatic && atomB.isAromatic) {
    return { order: 1.5, isAromatic: true };
  }
  return { order: 1, isAromatic: false };
}

/**
 * Tarjan's DFS bridge-finding algorithm in O(V + E).
 * Marks every non-bridge edge `bond.inRing = true`, every atom incident to a non-bridge edge
 * `atom.inRing = true`, and returns the exact cyclomatic ring count `E - V + C`.
 */
function detectRingMembership(
  atoms: RawParsedAtom[],
  bonds: RawParsedBond[],
  adj: { neighbor: number; bondIdx: number }[][],
): number {
  const n = atoms.length;
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n).fill(-1);
  let timer = 0;
  let components = 0;

  const dfs = (u: number, parentBondIdx: number): void => {
    disc[u] = timer;
    low[u] = timer;
    timer++;

    for (const edge of adj[u]) {
      if (edge.bondIdx === parentBondIdx) continue;
      const v = edge.neighbor;
      if (disc[v] === -1) {
        dfs(v, edge.bondIdx);
        if (low[v] < low[u]) low[u] = low[v];
        if (low[v] <= disc[u]) {
          bonds[edge.bondIdx].inRing = true;
        }
      } else {
        if (disc[v] < low[u]) low[u] = disc[v];
        bonds[edge.bondIdx].inRing = true;
      }
    }
  };

  for (let i = 0; i < n; i++) {
    if (disc[i] === -1) {
      components++;
      dfs(i, -1);
    }
  }

  for (const bond of bonds) {
    if (bond.inRing) {
      atoms[bond.source].inRing = true;
      atoms[bond.target].inRing = true;
    }
  }

  return Math.max(0, bonds.length - n + components);
}

/**
 * Demotes implicit candidate aromatic bonds (between two lowercase atoms without explicit ':')
 * that do NOT lie inside an all-aromatic cycle of size >= 5 (e.g. central single bond of biphenyl
 * `c1ccccc1c2ccccc2` or fluorene `c1ccc2c(c1)Cc3ccccc23`).
 */
function validateImplicitAromaticBonds(
  atoms: RawParsedAtom[],
  bonds: RawParsedBond[],
  adj: { neighbor: number; bondIdx: number }[][],
): void {
  const n = atoms.length;
  const dist = new Int32Array(n);
  const queue = new Int32Array(n);

  for (let bIdx = 0; bIdx < bonds.length; bIdx++) {
    const bond = bonds[bIdx];
    if (!bond.isAromatic || bond.symbol === ":") continue;

    if (!bond.inRing) {
      bond.isAromatic = false;
      bond.order = 1;
      continue;
    }

    // BFS from bond.source to bond.target skipping bond bIdx, using only aromatic atoms & aromatic bonds
    dist.fill(-1);
    let head = 0;
    let tail = 0;
    dist[bond.source] = 0;
    queue[tail++] = bond.source;

    let shortestAltPath = -1;
    while (head < tail) {
      const u = queue[head++];
      if (u === bond.target) {
        shortestAltPath = dist[u];
        break;
      }
      for (const edge of adj[u]) {
        if (edge.bondIdx === bIdx) continue;
        const candidateBond = bonds[edge.bondIdx];
        if (!candidateBond.isAromatic) continue;
        const v = edge.neighbor;
        if (!atoms[v].isAromatic || dist[v] !== -1) continue;
        dist[v] = dist[u] + 1;
        queue[tail++] = v;
      }
    }

    // Cycle length = shortestAltPath + 1; 4-membered cyclobutadiene-like bridges are anti-aromatic
    if (shortestAltPath === -1 || shortestAltPath + 1 < 5) {
      bond.isAromatic = false;
      bond.order = 1;
    }
  }
}

function computeTotalHydrogens(
  atoms: RawParsedAtom[],
  bonds: RawParsedBond[],
  adj: { neighbor: number; bondIdx: number }[][],
): void {
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (atom.isBracket) {
      atom.totalH = atom.explicitH;
      continue;
    }

    let bondOrderSum = 0;
    for (const edge of adj[i]) {
      bondOrderSum += bonds[edge.bondIdx].order;
    }

    if (atom.isAromatic) {
      // OpenSMILES rule: unbracketed lowercase 'c' has 1 implicit H iff 2 aromatic bonds & 0 other bonds;
      // unbracketed lowercase heteroatoms (n, o, s, p, b) carry 0 implicit H (any H must be bracketed e.g. [nH]).
      if (atom.symbol === "C") {
        atom.totalH = Math.max(0, 4 - Math.ceil(bondOrderSum - 1e-9));
      } else {
        atom.totalH = 0;
      }
      continue;
    }

    const valences = ORGANIC_SUBSET_VALENCES[atom.symbol];
    if (!valences) {
      atom.totalH = 0;
      continue;
    }

    const intBondSum = Math.round(bondOrderSum);
    let targetValence: number | null = null;
    for (const v of valences) {
      if (v >= intBondSum) {
        targetValence = v;
        break;
      }
    }
    atom.totalH = targetValence !== null ? targetValence - intBondSum : 0;
  }
}

/**
 * Enumerates all chordless elementary cycles of length 5 and 6 among `inRing` atoms.
 */
function findChordlessSmallRings(
  atomCount: number,
  bonds: RawParsedBond[],
  adj: { neighbor: number; bondIdx: number }[][],
): number[][] {
  const ringAdj: number[][] = Array.from({ length: atomCount }, () => []);
  const edgeLookup = new Set<number>();

  for (let i = 0; i < atomCount; i++) {
    for (const edge of adj[i]) {
      if (bonds[edge.bondIdx].inRing) {
        ringAdj[i].push(edge.neighbor);
        const lo = Math.min(i, edge.neighbor);
        const hi = Math.max(i, edge.neighbor);
        edgeLookup.add(lo * atomCount + hi);
      }
    }
  }

  const hasEdge = (a: number, b: number): boolean => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    return edgeLookup.has(lo * atomCount + hi);
  };

  const seenKeys = new Set<string>();
  const cycles: number[][] = [];
  const path: number[] = [];
  const inPath = new Uint8Array(atomCount);

  const dfs = (start: number, current: number): void => {
    const depth = path.length;
    for (const next of ringAdj[current]) {
      if (next === start && depth >= 5 && depth <= 6) {
        // Verify chordlessness
        let hasChord = false;
        for (let a = 0; a < depth && !hasChord; a++) {
          for (let b = a + 2; b < depth; b++) {
            if (a === 0 && b === depth - 1) continue;
            if (hasEdge(path[a], path[b])) {
              hasChord = true;
              break;
            }
          }
        }
        if (!hasChord) {
          const sortedKey = [...path].sort((x, y) => x - y).join(",");
          if (!seenKeys.has(sortedKey)) {
            seenKeys.add(sortedKey);
            cycles.push([...path]);
          }
        }
      } else if (next > start && !inPath[next] && depth < 6) {
        inPath[next] = 1;
        path.push(next);
        dfs(start, next);
        path.pop();
        inPath[next] = 0;
      }
    }
  };

  for (let s = 0; s < atomCount; s++) {
    if (ringAdj[s].length < 2) continue;
    inPath[s] = 1;
    path.push(s);
    dfs(s, s);
    path.pop();
    inPath[s] = 0;
  }

  return cycles;
}

const HUCKEL_CAPABLE_ELEMENTS = new Set(["C", "N", "O", "S", "P", "Se", "As", "B"]);
const ELECTRONEGATIVE_EXO_ACCEPTORS = new Set(["O", "S", "Se", "N"]);

/**
 * Iterative Hückel 4n+2 (6 pi-electron) Kekulé-to-aromatic perception on 5- and 6-membered rings.
 * Ensures Kekulé SMILES (`C1=CC=CC=C1`, `C1=CC2=CC=CC=C2C=C1`, `C1=CNC=C1`) produce identical
 * molecular graphs and fingerprints to aromatic SMILES (`c1ccccc1`, `c1ccc2ccccc2c1`, `c1cc[nH]c1`).
 */
function perceiveKekuleAromaticity(
  atoms: RawParsedAtom[],
  bonds: RawParsedBond[],
  adj: { neighbor: number; bondIdx: number }[][],
): void {
  const rings = findChordlessSmallRings(atoms.length, bonds, adj);
  if (rings.length === 0) return;

  const findBondIdx = (u: number, v: number): number => {
    for (const edge of adj[u]) {
      if (edge.neighbor === v) return edge.bondIdx;
    }
    return -1;
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (const ring of rings) {
      const ringSet = new Set<number>(ring);
      const ringBondIndices: number[] = [];
      let allBondsAlreadyAromatic = true;

      for (let i = 0; i < ring.length; i++) {
        const u = ring[i];
        const v = ring[(i + 1) % ring.length];
        const bIdx = findBondIdx(u, v);
        ringBondIndices.push(bIdx);
        if (!bonds[bIdx].isAromatic) {
          allBondsAlreadyAromatic = false;
        }
      }
      if (allBondsAlreadyAromatic) continue;

      let piElectrons = 0;
      let ringValid = true;

      for (const u of ring) {
        const atom = atoms[u];
        if (!HUCKEL_CAPABLE_ELEMENTS.has(atom.symbol)) {
          ringValid = false;
          break;
        }

        const totalConnections = adj[u].length + atom.totalH;
        if (totalConnections > 3) {
          // sp3 center (e.g. CH2 in cyclopentadiene) breaks ring conjugation
          ringValid = false;
          break;
        }

        let endoDoubleCount = 0;
        let endoAromaticCount = 0;
        let exoDoubleNeighbor: number | null = null;
        let exoDoubleCount = 0;
        let hasTripleBond = false;

        for (const edge of adj[u]) {
          const b = bonds[edge.bondIdx];
          if (b.order === 3) {
            hasTripleBond = true;
            break;
          }
          if (ringSet.has(edge.neighbor)) {
            if (b.order === 2) endoDoubleCount++;
            else if (b.isAromatic) endoAromaticCount++;
          } else if (b.order === 2) {
            exoDoubleCount++;
            exoDoubleNeighbor = edge.neighbor;
          }
        }

        if (hasTripleBond || endoDoubleCount + exoDoubleCount > 1) {
          ringValid = false;
          break;
        }

        if (endoDoubleCount === 1) {
          piElectrons += 1;
        } else if (endoAromaticCount >= 1) {
          // Atom already aromatic from adjacent fused ring or lowercase input
          if (
            (atom.symbol === "O" || atom.symbol === "S" || atom.symbol === "Se") &&
            atom.formalCharge === 0
          ) {
            piElectrons += 2;
          } else if (atom.symbol === "N" && atom.formalCharge === 0 && totalConnections === 3) {
            piElectrons += 2;
          } else if (atom.symbol === "C" && atom.formalCharge === -1) {
            piElectrons += 2;
          } else {
            piElectrons += 1;
          }
        } else if (exoDoubleCount === 1 && exoDoubleNeighbor !== null) {
          // Carbonyl-like exocyclic C=O / C=S (e.g. 2-pyridone, coumarin) contributes 0 pi e-;
          // exocyclic =CH2 (e.g. p-xylylene, fulvene) is non-aromatic quinodimethane
          const exoSym = atoms[exoDoubleNeighbor].symbol;
          if (atom.symbol === "C" && atom.formalCharge === 0 && ELECTRONEGATIVE_EXO_ACCEPTORS.has(exoSym)) {
            piElectrons += 0;
          } else {
            ringValid = false;
            break;
          }
        } else {
          // Only single bonds around u
          if (
            (atom.symbol === "O" || atom.symbol === "S" || atom.symbol === "Se") &&
            atom.formalCharge === 0 &&
            adj[u].length === 2 &&
            atom.totalH === 0
          ) {
            piElectrons += 2;
          } else if (atom.symbol === "N" && atom.formalCharge === 0 && totalConnections === 3) {
            piElectrons += 2;
          } else if (atom.symbol === "C" && atom.formalCharge === -1 && totalConnections === 3) {
            piElectrons += 2;
          } else if (
            (atom.symbol === "B" && atom.formalCharge === 0 && totalConnections === 3) ||
            (atom.symbol === "C" && atom.formalCharge === 1 && totalConnections === 3)
          ) {
            piElectrons += 0;
          } else {
            ringValid = false;
            break;
          }
        }
      }

      if (ringValid && piElectrons === 6) {
        for (const u of ring) {
          atoms[u].isAromatic = true;
        }
        for (const bIdx of ringBondIndices) {
          bonds[bIdx].isAromatic = true;
          bonds[bIdx].order = 1.5;
        }
        changed = true;
      }
    }
  }
}

/**
 * Parses a SMILES string into a canonicalized heavy-atom molecular graph with
 * OpenSMILES valence hydrogens, Tarjan ring membership, and Hückel aromaticity perception.
 */
export function parseSmilesGraph(smiles: string): MorganMolecularGraph {
  const trimmed = smiles.trim();
  if (trimmed.length === 0) {
    throw new Error("SMILES string cannot be empty");
  }

  const rawAtoms: RawParsedAtom[] = [];
  const rawBonds: RawParsedBond[] = [];
  const branchStack: number[] = [];
  const openRings = new Map<number, { atomIndex: number; bondSymbol: string | null }>();
  const existingEdges = new Set<string>();

  let currentAtom: number | null = null;
  let pendingBond: string | null = null;
  let pos = 0;
  const len = trimmed.length;

  const addBond = (u: number, v: number, symbol: string | null): void => {
    if (u === v) {
      throw new Error(`Self-loop ring closure on atom ${u} in SMILES '${trimmed}'`);
    }
    const key = u < v ? `${u}:${v}` : `${v}:${u}`;
    if (existingEdges.has(key)) {
      throw new Error(`Duplicate parallel bond between atoms ${u} and ${v} in SMILES '${trimmed}'`);
    }
    existingEdges.add(key);
    const { order, isAromatic } = resolveBondOrderFromSymbol(symbol, rawAtoms[u], rawAtoms[v]);
    rawBonds.push({
      source: u,
      target: v,
      symbol,
      order,
      isAromatic,
      inRing: false,
    });
  };

  while (pos < len) {
    const ch = trimmed[pos];

    // Branch open
    if (ch === "(") {
      if (currentAtom === null) {
        throw new Error(`Unexpected '(' at start of fragment at index ${pos} in SMILES '${trimmed}'`);
      }
      if (pendingBond !== null) {
        throw new Error(`Dangling bond '${pendingBond}' before '(' at index ${pos} in SMILES '${trimmed}'`);
      }
      branchStack.push(currentAtom);
      pos++;
      continue;
    }

    // Branch close
    if (ch === ")") {
      if (branchStack.length === 0) {
        throw new Error(`Unmatched ')' at index ${pos} in SMILES '${trimmed}'`);
      }
      if (pendingBond !== null) {
        throw new Error(`Dangling bond '${pendingBond}' before ')' at index ${pos} in SMILES '${trimmed}'`);
      }
      currentAtom = branchStack.pop()!;
      pos++;
      continue;
    }

    // Disconnected fragment separator
    if (ch === ".") {
      if (pendingBond !== null) {
        throw new Error(`Dangling bond '${pendingBond}' before '.' at index ${pos} in SMILES '${trimmed}'`);
      }
      currentAtom = null;
      pos++;
      continue;
    }

    // Explicit bond symbol
    if (ch === "-" || ch === "=" || ch === "#" || ch === ":" || ch === "/" || ch === "\\") {
      if (currentAtom === null || pendingBond !== null) {
        throw new Error(`Invalid bond symbol '${ch}' at index ${pos} in SMILES '${trimmed}'`);
      }
      pendingBond = ch;
      pos++;
      continue;
    }

    // Ring closure: single digit 0..9 or two-digit %10..%99
    if ((ch >= "0" && ch <= "9") || ch === "%") {
      if (currentAtom === null) {
        throw new Error(`Ring closure without preceding atom at index ${pos} in SMILES '${trimmed}'`);
      }
      let ringNum: number;
      if (ch === "%") {
        if (
          pos + 2 >= len ||
          trimmed[pos + 1] < "0" ||
          trimmed[pos + 1] > "9" ||
          trimmed[pos + 2] < "0" ||
          trimmed[pos + 2] > "9"
        ) {
          throw new Error(`Malformed two-digit ring closure at index ${pos} in SMILES '${trimmed}'`);
        }
        ringNum = Number.parseInt(trimmed.slice(pos + 1, pos + 3), 10);
        pos += 3;
      } else {
        ringNum = ch.charCodeAt(0) - 48;
        pos += 1;
      }

      const existing = openRings.get(ringNum);
      if (!existing) {
        openRings.set(ringNum, { atomIndex: currentAtom, bondSymbol: pendingBond });
      } else {
        openRings.delete(ringNum);
        let mergedBondSymbol = existing.bondSymbol ?? pendingBond;
        if (
          existing.bondSymbol !== null &&
          pendingBond !== null &&
          existing.bondSymbol !== pendingBond &&
          // Directional bonds '/' and '\\' on opposite ends of ring closure are both single bonds
          !((existing.bondSymbol === "/" || existing.bondSymbol === "\\") &&
            (pendingBond === "/" || pendingBond === "\\"))
        ) {
          throw new Error(
            `Conflicting bond symbols '${existing.bondSymbol}' and '${pendingBond}' on ring ${ringNum}`,
          );
        }
        if (existing.bondSymbol !== null && pendingBond !== null) {
          mergedBondSymbol = existing.bondSymbol;
        }
        addBond(existing.atomIndex, currentAtom, mergedBondSymbol);
      }
      pendingBond = null;
      continue;
    }

    // Bracket atom [...]
    let newAtom: RawParsedAtom;
    if (ch === "[") {
      const closeIdx = trimmed.indexOf("]", pos + 1);
      if (closeIdx === -1) {
        throw new Error(`Unclosed '[' at index ${pos} in SMILES '${trimmed}'`);
      }
      const parsed = parseBracketAtom(trimmed.slice(pos + 1, closeIdx));
      newAtom = { ...parsed, totalH: parsed.explicitH, inRing: false };
      pos = closeIdx + 1;
    } else {
      // Unbracketed organic subset or aromatic subset
      let symbol = "";
      let isAromatic = false;
      const twoChar = pos + 1 < len ? trimmed.slice(pos, pos + 2) : "";

      if (twoChar === "Cl" || twoChar === "Br") {
        symbol = twoChar;
        pos += 2;
      } else if ("BCNOPSFI".includes(ch)) {
        symbol = ch;
        pos += 1;
      } else if ("bcnops".includes(ch)) {
        symbol = ch.toUpperCase();
        isAromatic = true;
        pos += 1;
      } else if (ch === "*") {
        symbol = "*";
        pos += 1;
      } else {
        throw new Error(`Unexpected character '${ch}' at index ${pos} in SMILES '${trimmed}'`);
      }

      newAtom = {
        symbol,
        atomicNumber: ATOMIC_NUMBERS[symbol] ?? 0,
        isAromatic,
        isBracket: false,
        explicitH: 0,
        formalCharge: 0,
        isotope: null,
        totalH: 0,
        inRing: false,
      };
    }

    const newIdx = rawAtoms.length;
    rawAtoms.push(newAtom);

    if (currentAtom !== null) {
      addBond(currentAtom, newIdx, pendingBond);
    }
    pendingBond = null;
    currentAtom = newIdx;
  }

  if (pendingBond !== null) {
    throw new Error(`Trailing bond '${pendingBond}' at end of SMILES '${trimmed}'`);
  }
  if (branchStack.length > 0) {
    throw new Error(`Unclosed '(' in SMILES '${trimmed}'`);
  }
  if (openRings.size > 0) {
    const unclosed = [...openRings.keys()].join(", ");
    throw new Error(`Unclosed ring closure(s) [${unclosed}] in SMILES '${trimmed}'`);
  }

  // Build adjacency list
  const buildAdjacency = (atomCount: number, bondsList: RawParsedBond[]) => {
    const adj: { neighbor: number; bondIdx: number }[][] = Array.from({ length: atomCount }, () => []);
    for (let bIdx = 0; bIdx < bondsList.length; bIdx++) {
      const b = bondsList[bIdx];
      adj[b.source].push({ neighbor: b.target, bondIdx: bIdx });
      adj[b.target].push({ neighbor: b.source, bondIdx: bIdx });
    }
    return adj;
  };

  const rawAdj = buildAdjacency(rawAtoms.length, rawBonds);

  // 1. Detect ring membership via Tarjan bridge analysis
  detectRingMembership(rawAtoms, rawBonds, rawAdj);

  // 2. Demote implicit aromatic bonds that are acyclic bridges (e.g. biphenyl, fluorene)
  validateImplicitAromaticBonds(rawAtoms, rawBonds, rawAdj);

  // 3. Compute implicit + explicit hydrogens on every atom
  computeTotalHydrogens(rawAtoms, rawBonds, rawAdj);

  // 4. Absorb non-isotopic, uncharged terminal explicit [H] atoms attached to heavy atoms
  //    so `[H]OCC` and `CCO` yield identical heavy-atom graphs (standard ECFP heavy-atom suppression)
  const suppressMask = new Uint8Array(rawAtoms.length);
  for (let i = 0; i < rawAtoms.length; i++) {
    const a = rawAtoms[i];
    if (
      a.atomicNumber === 1 &&
      a.isotope === null &&
      a.formalCharge === 0 &&
      a.explicitH === 0 &&
      rawAdj[i].length === 1
    ) {
      const edge = rawAdj[i][0];
      const neighbor = rawAtoms[edge.neighbor];
      if (neighbor.atomicNumber > 1 && rawBonds[edge.bondIdx].order === 1) {
        neighbor.totalH += 1;
        suppressMask[i] = 1;
      }
    }
  }

  const oldToNew = new Int32Array(rawAtoms.length).fill(-1);
  const heavyAtoms: RawParsedAtom[] = [];
  for (let i = 0; i < rawAtoms.length; i++) {
    if (!suppressMask[i]) {
      oldToNew[i] = heavyAtoms.length;
      heavyAtoms.push({ ...rawAtoms[i], inRing: false });
    }
  }

  const heavyBonds: RawParsedBond[] = [];
  for (const b of rawBonds) {
    if (suppressMask[b.source] || suppressMask[b.target]) continue;
    heavyBonds.push({
      ...b,
      source: oldToNew[b.source],
      target: oldToNew[b.target],
      inRing: false,
    });
  }

  const heavyAdj = buildAdjacency(heavyAtoms.length, heavyBonds);
  const ringCount = detectRingMembership(heavyAtoms, heavyBonds, heavyAdj);

  // 5. Perceive Hückel aromaticity on Kekulé 5- and 6-membered rings
  perceiveKekuleAromaticity(heavyAtoms, heavyBonds, heavyAdj);

  const atoms: MorganAtom[] = heavyAtoms.map((a, idx) => ({
    index: idx,
    symbol: a.symbol,
    atomicNumber: a.atomicNumber,
    degree: heavyAdj[idx].length,
    totalHydrogens: a.totalH,
    formalCharge: a.formalCharge,
    isotope: a.isotope,
    isAromatic: a.isAromatic,
    inRing: a.inRing,
  }));

  const bonds: MorganBond[] = heavyBonds.map((b, idx) => ({
    index: idx,
    source: b.source,
    target: b.target,
    order: b.order,
    isAromatic: b.isAromatic,
    inRing: b.inRing,
  }));

  return {
    smiles: trimmed,
    atoms,
    bonds,
    ringCount,
  };
}

// ============================================================================
// Circular Topological Fingerprint (ECFP / Morgan Radius r = 0..radius)
// ============================================================================

function bondTypeCode(bond: MorganBond): number {
  if (bond.isAromatic || bond.order === 1.5) return 4;
  if (bond.order === 1) return 1;
  if (bond.order === 2) return 2;
  if (bond.order === 3) return 3;
  return 1;
}

/**
 * Computes Daylight / ECFP initial atom invariant (r = 0) using topological local properties.
 */
function initialAtomInvariant(atom: MorganAtom): number {
  return fnv1aMurmur32([
    0xecf00000,
    atom.atomicNumber,
    atom.degree,
    atom.totalHydrogens,
    (atom.formalCharge + 64) >>> 0,
    atom.isotope ?? 0,
    atom.inRing ? 1 : 0,
    atom.isAromatic ? 1 : 0,
  ]);
}

/**
 * Computes an ECFP-like circular topological fingerprint (`r = 0..2` / 1024-bit `Uint32Array(32)` by default).
 */
export function computeMorganFingerprint(
  smilesOrGraph: string | MorganMolecularGraph,
  options: MorganFingerprintOptions = {},
): MorganFingerprint {
  const radius = options.radius ?? 2;
  const nBits = options.nBits ?? 1024;
  const deduplicateSubstructures = options.deduplicateSubstructures ?? true;

  if (!Number.isInteger(radius) || radius < 0 || radius > 16) {
    throw new Error(`Invalid Morgan radius ${radius}: expected an integer in [0, 16]`);
  }
  if (!Number.isInteger(nBits) || nBits < 32 || nBits % 32 !== 0) {
    throw new Error(`Invalid nBits ${nBits}: expected a positive multiple of 32 (e.g. 1024, 2048)`);
  }

  const graph = typeof smilesOrGraph === "string" ? parseSmilesGraph(smilesOrGraph) : smilesOrGraph;
  const atomCount = graph.atoms.length;
  const adj: { neighbor: number; bond: MorganBond }[][] = Array.from({ length: atomCount }, () => []);

  for (const bond of graph.bonds) {
    adj[bond.source].push({ neighbor: bond.target, bond });
    adj[bond.target].push({ neighbor: bond.source, bond });
  }

  const features: MorganFeature[] = [];
  const prevIds = new Uint32Array(atomCount);
  let prevBondSets: Set<number>[] = Array.from({ length: atomCount }, () => new Set<number>());

  // Track bond-sets discovered at earlier radii to remove structurally duplicate neighborhoods (Rogers & Hahn 2010)
  const seenBondSets = new Set<string>();

  // Iteration r = 0: initial atom invariants
  for (let i = 0; i < atomCount; i++) {
    const h0 = initialAtomInvariant(graph.atoms[i]);
    prevIds[i] = h0;
    features.push({
      hash: h0,
      bitIndex: h0 % nBits,
      radius: 0,
      centerAtomIndex: i,
    });
  }

  // Iterations r = 1 .. radius: circular neighborhood expansion
  for (let r = 1; r <= radius; r++) {
    const nextIds = new Uint32Array(atomCount);
    const nextBondSets: Set<number>[] = Array.from({ length: atomCount }, () => new Set<number>());

    // Group candidate features at current radius r by canonical bond-set key
    const currentLayerByBondSet = new Map<
      string,
      { hash: number; centerAtomIndex: number }
    >();

    for (let i = 0; i < atomCount; i++) {
      const neighbors = adj[i];
      if (neighbors.length === 0) {
        // Isolated single-atom fragment has no r >= 1 shell expansion
        nextIds[i] = prevIds[i];
        continue;
      }

      // Collect and canonically sort (bondTypeCode, neighborPrevId) tuples
      const neighborPairs: { bCode: number; nHash: number }[] = new Array(neighbors.length);
      const bondSet = nextBondSets[i];

      for (let k = 0; k < neighbors.length; k++) {
        const { neighbor, bond } = neighbors[k];
        neighborPairs[k] = {
          bCode: bondTypeCode(bond),
          nHash: prevIds[neighbor],
        };
        bondSet.add(bond.index);
        for (const prevBondIdx of prevBondSets[neighbor]) {
          bondSet.add(prevBondIdx);
        }
      }

      neighborPairs.sort((a, b) => (a.bCode !== b.bCode ? a.bCode - b.bCode : a.nHash - b.nHash));

      const tupleWords: number[] = new Array(2 + neighborPairs.length * 2);
      tupleWords[0] = r;
      tupleWords[1] = prevIds[i];
      for (let k = 0; k < neighborPairs.length; k++) {
        tupleWords[2 + k * 2] = neighborPairs[k].bCode;
        tupleWords[2 + k * 2 + 1] = neighborPairs[k].nHash;
      }

      const nextHash = fnv1aMurmur32(tupleWords);
      nextIds[i] = nextHash;

      if (!deduplicateSubstructures) {
        features.push({
          hash: nextHash,
          bitIndex: nextHash % nBits,
          radius: r,
          centerAtomIndex: i,
        });
      } else {
        const bondKey = [...bondSet].sort((a, b) => a - b).join(",");
        if (!seenBondSets.has(bondKey)) {
          const existing = currentLayerByBondSet.get(bondKey);
          // Tie-break identical bond sets discovered at the SAME radius r by smallest unsigned 32-bit hash
          if (!existing || nextHash < existing.hash) {
            currentLayerByBondSet.set(bondKey, { hash: nextHash, centerAtomIndex: i });
          }
        }
      }
    }

    if (deduplicateSubstructures) {
      for (const [bondKey, chosen] of currentLayerByBondSet.entries()) {
        seenBondSets.add(bondKey);
        features.push({
          hash: chosen.hash,
          bitIndex: chosen.hash % nBits,
          radius: r,
          centerAtomIndex: chosen.centerAtomIndex,
        });
      }
    }

    prevIds.set(nextIds);
    prevBondSets = nextBondSets;
  }

  // Fold emitted 32-bit hashes into packed Uint32Array bitvector
  const bits = new Uint32Array(nBits >>> 5);
  const uniqueHashesSet = new Set<number>();
  for (const feat of features) {
    uniqueHashesSet.add(feat.hash);
    const b = feat.bitIndex;
    bits[b >>> 5] = (bits[b >>> 5] | (1 << (b & 31))) >>> 0;
  }

  const onBits: number[] = [];
  for (let w = 0; w < bits.length; w++) {
    let word = bits[w];
    while (word !== 0) {
      const lsb = word & -word;
      const bitOffset = 31 - Math.clz32(lsb);
      onBits.push((w << 5) + bitOffset);
      word ^= lsb;
    }
  }

  const uniqueFeatureHashes = [...uniqueHashesSet].sort((a, b) => a - b);
  const onBitCount = onBits.length;

  return {
    smiles: graph.smiles,
    radius,
    nBits,
    bits,
    onBitCount,
    onBits,
    density: onBitCount / nBits,
    uniqueFeatureHashes,
    features,
    graph,
  };
}

// ============================================================================
// Pairwise Tanimoto & Dice Similarity + Similarity Matrix
// ============================================================================

function unwrapBits(fp: Uint32Array | MorganFingerprint): Uint32Array {
  return fp instanceof Uint32Array ? fp : fp.bits;
}

/**
 * Computes detailed pairwise bitvector overlap metrics, Tanimoto (Jaccard), and Sørensen-Dice similarity.
 */
export function compareFingerprints(
  fpA: Uint32Array | MorganFingerprint,
  fpB: Uint32Array | MorganFingerprint,
): PairwiseSimilarityResult {
  const a = unwrapBits(fpA);
  const b = unwrapBits(fpB);
  if (a.length !== b.length) {
    throw new Error(
      `Bitvector length mismatch: ${a.length * 32} bits vs ${b.length * 32} bits`,
    );
  }

  let bitsA = 0;
  let bitsB = 0;
  let commonOnBits = 0;

  for (let i = 0; i < a.length; i++) {
    const wa = a[i];
    const wb = b[i];
    bitsA += popcount32(wa);
    bitsB += popcount32(wb);
    commonOnBits += popcount32(wa & wb);
  }

  const unionOnBits = bitsA + bitsB - commonOnBits;
  const tanimoto = unionOnBits === 0 ? 1 : commonOnBits / unionOnBits;
  const diceSum = bitsA + bitsB;
  const dice = diceSum === 0 ? 1 : (2 * commonOnBits) / diceSum;

  return {
    tanimoto,
    tanimotoDistance: 1 - tanimoto,
    dice,
    commonOnBits,
    unionOnBits,
    bitsA,
    bitsB,
  };
}

/**
 * Computes the Tanimoto (Jaccard) similarity coefficient `|A ∩ B| / |A ∪ B|` in `[0, 1]`.
 */
export function tanimotoSimilarity(
  fpA: Uint32Array | MorganFingerprint,
  fpB: Uint32Array | MorganFingerprint,
): number {
  return compareFingerprints(fpA, fpB).tanimoto;
}

/**
 * Computes the Sørensen-Dice similarity coefficient `2 |A ∩ B| / (|A| + |B|)` in `[0, 1]`.
 */
export function diceSimilarity(
  fpA: Uint32Array | MorganFingerprint,
  fpB: Uint32Array | MorganFingerprint,
): number {
  return compareFingerprints(fpA, fpB).dice;
}

function isMorganFingerprint(
  item: string | CompoundInput | MorganFingerprint,
): item is MorganFingerprint {
  return typeof item === "object" && item !== null && "bits" in item && item.bits instanceof Uint32Array;
}

/**
 * Builds symmetric `N x N` Tanimoto and Dice similarity matrices across a compound library.
 */
export function computeSimilarityMatrix(
  inputs: readonly (string | CompoundInput | MorganFingerprint)[],
  options: MorganFingerprintOptions = {},
): SimilarityMatrixResult {
  const n = inputs.length;
  const ids: string[] = new Array(n);
  const smilesList: string[] = new Array(n);
  const fingerprints: MorganFingerprint[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const item = inputs[i];
    if (typeof item === "string") {
      ids[i] = `mol_${i + 1}`;
      smilesList[i] = item.trim();
      fingerprints[i] = computeMorganFingerprint(item, options);
    } else if (isMorganFingerprint(item)) {
      ids[i] = `mol_${i + 1}`;
      smilesList[i] = item.smiles;
      fingerprints[i] = item;
    } else {
      ids[i] = item.id ?? item.label ?? `mol_${i + 1}`;
      smilesList[i] = item.smiles.trim();
      fingerprints[i] = computeMorganFingerprint(item.smiles, options);
    }
    if (i > 0 && fingerprints[i].nBits !== fingerprints[0].nBits) {
      throw new Error(
        `Inconsistent fingerprint length at index ${i}: ${fingerprints[i].nBits} vs ${fingerprints[0].nBits}`,
      );
    }
  }

  const tanimotoMatrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const diceMatrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  const bitCounts = fingerprints.map((fp) => countBitvectorOnBits(fp.bits));

  let pairCount = 0;
  let sumTanimoto = 0;
  let minTanimoto = n >= 2 ? Number.POSITIVE_INFINITY : 1;
  let maxTanimoto = n >= 2 ? Number.NEGATIVE_INFINITY : 1;

  for (let i = 0; i < n; i++) {
    tanimotoMatrix[i][i] = 1;
    diceMatrix[i][i] = 1;
    const bitsI = fingerprints[i].bits;
    const countI = bitCounts[i];

    for (let j = i + 1; j < n; j++) {
      const bitsJ = fingerprints[j].bits;
      const countJ = bitCounts[j];

      let common = 0;
      for (let w = 0; w < bitsI.length; w++) {
        common += popcount32(bitsI[w] & bitsJ[w]);
      }

      const union = countI + countJ - common;
      const tanimoto = union === 0 ? 1 : common / union;
      const denomDice = countI + countJ;
      const dice = denomDice === 0 ? 1 : (2 * common) / denomDice;

      tanimotoMatrix[i][j] = tanimoto;
      tanimotoMatrix[j][i] = tanimoto;
      diceMatrix[i][j] = dice;
      diceMatrix[j][i] = dice;

      pairCount++;
      sumTanimoto += tanimoto;
      if (tanimoto < minTanimoto) minTanimoto = tanimoto;
      if (tanimoto > maxTanimoto) maxTanimoto = tanimoto;
    }
  }

  return {
    ids,
    smilesList,
    fingerprints,
    tanimotoMatrix,
    diceMatrix,
    meanPairwiseTanimoto: pairCount > 0 ? sumTanimoto / pairCount : n === 1 ? 1 : 0,
    minPairwiseTanimoto: pairCount > 0 ? minTanimoto : n === 1 ? 1 : 0,
    maxPairwiseTanimoto: pairCount > 0 ? maxTanimoto : n === 1 ? 1 : 0,
  };
}

// ============================================================================
// Taylor-Butina Leader-Follower Sphere-Exclusion Clustering (Butina 1999)
// ============================================================================

/**
 * Groups molecules using Darko Butina's (1999) unsupervised leader-follower sphere-exclusion
 * clustering algorithm over pairwise Tanimoto similarities:
 * 1. For each compound `i`, list all neighbors `j != i` with `Tanimoto(i, j) >= similarityCutoff`.
 * 2. Sort candidate centroids descending by neighbor count (deterministic tie-break: lower index).
 * 3. Greedily form sphere clusters: skip any compound already claimed as a follower so claimed
 *    compounds cannot act as secondary leaders (eliminating single-linkage chaining).
 */
export function butinaCluster(
  inputs: readonly (string | CompoundInput | MorganFingerprint)[],
  options: ButinaClusterOptions = {},
): ButinaClusteringResult {
  const similarityCutoff = options.similarityCutoff ?? 0.6;
  if (!Number.isFinite(similarityCutoff) || similarityCutoff < 0 || similarityCutoff > 1) {
    throw new Error(`Invalid similarityCutoff ${similarityCutoff}: expected a number in [0, 1]`);
  }

  const matrix = computeSimilarityMatrix(inputs, options);
  const n = matrix.fingerprints.length;
  const tMat = matrix.tanimotoMatrix;

  if (n === 0) {
    return {
      similarityCutoff,
      distanceCutoff: 1 - similarityCutoff,
      clusters: [],
      clusterAssignments: [],
      clusterCount: 0,
      singletonCount: 0,
      trueSingletonCount: 0,
      matrix,
    };
  }

  // 1. Build neighbor lists for each compound
  const neighbors: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (tMat[i][j] + 1e-12 >= similarityCutoff) {
        neighbors[i].push(j);
        neighbors[j].push(i);
      }
    }
  }

  // 2. Sort potential leaders by descending neighbor count, tie-breaking by original index ascending
  const candidateOrder = Array.from({ length: n }, (_, i) => i).sort((a, b) => {
    const diff = neighbors[b].length - neighbors[a].length;
    return diff !== 0 ? diff : a - b;
  });

  // 3. Greedy leader-follower assignment (claimed followers cannot become future leaders)
  const claimed = new Uint8Array(n);
  const rawClusters: Omit<ButinaCluster, "clusterId">[] = [];

  for (const leader of candidateOrder) {
    if (claimed[leader]) continue;

    claimed[leader] = 1;
    const followers: number[] = [];
    for (const nb of neighbors[leader]) {
      if (!claimed[nb]) {
        claimed[nb] = 1;
        followers.push(nb);
      }
    }

    // Sort followers by descending similarity to leader (tie-break by ascending index)
    followers.sort((a, b) => {
      const simDiff = tMat[leader][b] - tMat[leader][a];
      return Math.abs(simDiff) > 1e-12 ? simDiff : a - b;
    });

    const memberIndices = [leader, ...followers];
    let simSum = 1; // leader to itself
    for (const f of followers) {
      simSum += tMat[leader][f];
    }

    rawClusters.push({
      centroidIndex: leader,
      centroidId: matrix.ids[leader],
      centroidSmiles: matrix.smilesList[leader],
      memberIndices,
      memberIds: memberIndices.map((idx) => matrix.ids[idx]),
      size: memberIndices.length,
      isSingleton: memberIndices.length === 1,
      isTrueSingleton: neighbors[leader].length === 0,
      meanSimilarityToCentroid: simSum / memberIndices.length,
    });
  }

  // 4. Order final clusters by descending cluster size (tie-break by ascending centroidIndex)
  rawClusters.sort((a, b) => (b.size !== a.size ? b.size - a.size : a.centroidIndex - b.centroidIndex));

  const clusterAssignments = new Array<number>(n).fill(-1);
  let singletonCount = 0;
  let trueSingletonCount = 0;

  const clusters: ButinaCluster[] = rawClusters.map((c, clusterId) => {
    if (c.isSingleton) singletonCount++;
    if (c.isTrueSingleton) trueSingletonCount++;
    for (const memberIdx of c.memberIndices) {
      clusterAssignments[memberIdx] = clusterId;
    }
    return {
      clusterId,
      ...c,
    };
  });

  return {
    similarityCutoff,
    distanceCutoff: 1 - similarityCutoff,
    clusters,
    clusterAssignments,
    clusterCount: clusters.length,
    singletonCount,
    trueSingletonCount,
    matrix,
  };
}
