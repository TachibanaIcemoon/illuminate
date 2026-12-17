/**
 * Medicinal Chemistry ADME Engine:
 * - Self-contained OpenSMILES & Kekule/Huckel molecular graph normalizer
 * - Lipinski Rule of Five (MW, cLogP, OH/NH H-bond donors, N/O H-bond acceptors)
 * - Veber Oral Bioavailability Rules (Rotatable bonds <= 10, Ertl TPSA <= 140 A^2)
 * - Ertl, Rohde & Selzer (2000) Topological Polar Surface Area (TPSA, A^2)
 * - Wildman & Crippen (1999) Additive Atom-Type Lipophilicity (cLogP)
 * - Bickerton et al. (2012) Asymmetric Double-Sigmoidal Quantitative Estimate of Drug-Likeness (QED, 0..1)
 */

export interface AdmeGraphAtomInput {
  id?: number;
  symbol: string;
  formalCharge?: number;
  isAromatic?: boolean;
  implicitHydrogens?: number;
  isotope?: number;
}

export interface AdmeGraphBondInput {
  from: number;
  to: number;
  order?: number;
  isAromatic?: boolean;
}

export interface AdmeMolecularGraphInput {
  atoms: readonly AdmeGraphAtomInput[];
  bonds: readonly AdmeGraphBondInput[];
}

export interface NormalizedAdmeAtom {
  index: number;
  symbol: string;
  atomicNumber: number;
  formalCharge: number;
  isAromatic: boolean;
  implicitHydrogens: number;
  explicitHydrogenNeighbors: number;
  totalHydrogens: number;
  heavyDegree: number;
  inRing: boolean;
  inThreeMemberedRing: boolean;
  isotope?: number;
}

export interface NormalizedAdmeBond {
  index: number;
  from: number;
  to: number;
  order: number;
  isAromatic: boolean;
  inRing: boolean;
  minRingSize: number;
  isRotatable: boolean;
}

export interface NormalizedAdmeGraph {
  atoms: NormalizedAdmeAtom[];
  bonds: NormalizedAdmeBond[];
  formula: string;
  mw: number;
  exactMass: number;
  ringCount: number;
  aromaticRingCount: number;
}

export interface AdmeEvaluationOptions {
  /** Keep only the largest heavy-atom connected component when salts/counterions are present (default: false). */
  desalt?: boolean;
  /** Include Ertl (2000) Sulfur & Phosphorus contributions in primary `tpsa` (default: false, standard N+O TPSA). */
  includeSulfurPhosphorusInTpsa?: boolean;
}

export interface LipinskiAssessment {
  /** True when <= 1 Rule-of-Five threshold is exceeded (canonical Lipinski rule). */
  passes: boolean;
  /** True when all 4 Rule-of-Five thresholds pass with 0 violations. */
  strictPasses: boolean;
  violations: number;
  violatedCriteria: string[];
}

export interface VeberAssessment {
  /** True when rotatableBonds <= 10 and tpsa <= 140 A^2. */
  passes: boolean;
  violations: number;
  violatedCriteria: string[];
}

export interface QedDesirabilityComponents {
  mw: number;
  cLogP: number;
  hba: number;
  hbd: number;
  tpsa: number;
  rotatableBonds: number;
  aromaticRings: number;
  structuralAlerts: number;
}

export interface AdmeProfile {
  formula: string;
  /** IUPAC standard atomic-weight molar mass (g/mol). */
  mw: number;
  /** Monoisotopic exact mass (Da). */
  exactMass: number;
  heavyAtomCount: number;
  heteroAtomCount: number;
  ringCount: number;
  aromaticRingCount: number;
  /** Fraction of sp3 carbons among total carbons (0..1). */
  fractionCsp3: number;
  /** Lipinski H-bond donors: sum of OH and NH hydrogens. */
  hbd: number;
  /** Lipinski H-bond acceptors: sum of N and O atoms. */
  hba: number;
  /** Pharmacophore H-bond donor centers: count of N/O heavy atoms carrying >= 1 H. */
  donorAtomCount: number;
  /** Pharmacophore H-bond acceptor centers: count of N/O heavy atoms with an available lone pair. */
  acceptorAtomCount: number;
  /** Non-terminal acyclic single bonds between non-sp heavy atoms, excluding amide C-N bonds (Veber 2002). */
  rotatableBonds: number;
  /** Ertl (2000) topological polar surface area (A^2). */
  tpsa: number;
  /** Ertl (2000) TPSA including Sulfur & Phosphorus polar fragments (A^2). */
  tpsaWithSP: number;
  /** Wildman-Crippen (1999) additive atom-type partition coefficient (cLogP). */
  cLogP: number;
  /** Bickerton et al. (2012) weighted Quantitative Estimate of Drug-Likeness (0..1). */
  qed: number;
  /** Bickerton et al. (2012) unweighted geometric-mean QED (0..1). */
  qedUnweighted: number;
  /** Individual 0..1 Bickerton asymmetric double-sigmoidal desirability scores. */
  qedComponents: QedDesirabilityComponents;
  /** Bickerton 2012 drug-likeness class tier. */
  qedClass: "attractive" | "moderate" | "unattractive";
  /** Detected reactive or toxicophore structural alert identifiers. */
  structuralAlerts: string[];
  lipinski: LipinskiAssessment;
  veber: VeberAssessment;
}

interface ElementInfo {
  z: number;
  standardMass: number;
  exactMass: number;
  defaultValences: readonly number[];
}

const ELEMENT_TABLE: Readonly<Record<string, ElementInfo>> = {
  H: { z: 1, standardMass: 1.008, exactMass: 1.007825032, defaultValences: [1] },
  He: { z: 2, standardMass: 4.0026, exactMass: 4.002603254, defaultValences: [0] },
  Li: { z: 3, standardMass: 6.94, exactMass: 7.016003437, defaultValences: [1] },
  Be: { z: 4, standardMass: 9.0122, exactMass: 9.01218307, defaultValences: [2] },
  B: { z: 5, standardMass: 10.81, exactMass: 11.00930536, defaultValences: [3] },
  C: { z: 6, standardMass: 12.011, exactMass: 12.0, defaultValences: [4] },
  N: { z: 7, standardMass: 14.007, exactMass: 14.003074004, defaultValences: [3, 5] },
  O: { z: 8, standardMass: 15.999, exactMass: 15.99491462, defaultValences: [2] },
  F: { z: 9, standardMass: 18.9984, exactMass: 18.998403163, defaultValences: [1] },
  Na: { z: 11, standardMass: 22.9898, exactMass: 22.98976928, defaultValences: [1] },
  Mg: { z: 12, standardMass: 24.305, exactMass: 23.9850417, defaultValences: [2] },
  Al: { z: 13, standardMass: 26.9815, exactMass: 26.9815385, defaultValences: [3] },
  Si: { z: 14, standardMass: 28.085, exactMass: 27.976926535, defaultValences: [4] },
  P: { z: 15, standardMass: 30.9738, exactMass: 30.973761998, defaultValences: [3, 5] },
  S: { z: 16, standardMass: 32.06, exactMass: 31.972071174, defaultValences: [2, 4, 6] },
  Cl: { z: 17, standardMass: 35.45, exactMass: 34.968852682, defaultValences: [1] },
  K: { z: 19, standardMass: 39.0983, exactMass: 38.963706487, defaultValences: [1] },
  Ca: { z: 20, standardMass: 40.078, exactMass: 39.96259086, defaultValences: [2] },
  Fe: { z: 26, standardMass: 55.845, exactMass: 55.9349375, defaultValences: [2, 3] },
  Co: { z: 27, standardMass: 58.933, exactMass: 58.93319429, defaultValences: [2, 3] },
  Cu: { z: 29, standardMass: 63.546, exactMass: 62.9295975, defaultValences: [1, 2] },
  Zn: { z: 30, standardMass: 65.38, exactMass: 63.9291422, defaultValences: [2] },
  As: { z: 33, standardMass: 74.9216, exactMass: 74.92159457, defaultValences: [3, 5] },
  Se: { z: 34, standardMass: 78.971, exactMass: 79.9165218, defaultValences: [2, 4, 6] },
  Br: { z: 35, standardMass: 79.904, exactMass: 78.9183376, defaultValences: [1] },
  Ag: { z: 47, standardMass: 107.8682, exactMass: 106.905097, defaultValences: [1] },
  Cd: { z: 48, standardMass: 112.414, exactMass: 113.903365, defaultValences: [2] },
  Sn: { z: 50, standardMass: 118.71, exactMass: 119.9022016, defaultValences: [2, 4] },
  I: { z: 53, standardMass: 126.9045, exactMass: 126.9044719, defaultValences: [1] },
  Pt: { z: 78, standardMass: 195.084, exactMass: 194.964791, defaultValences: [2, 4] },
  Au: { z: 79, standardMass: 196.9666, exactMass: 196.9665688, defaultValences: [1, 3] },
  Hg: { z: 80, standardMass: 200.592, exactMass: 201.970643, defaultValences: [1, 2] },
  Tl: { z: 81, standardMass: 204.38, exactMass: 204.9744278, defaultValences: [1, 3] },
  Pb: { z: 82, standardMass: 207.2, exactMass: 207.9766525, defaultValences: [2, 4] },
};

const ISOTOPE_EXACT_MASS: Readonly<Record<string, number>> = {
  "1H": 1.007825032,
  "2H": 2.014101778,
  "3H": 3.016049281,
  "12C": 12.0,
  "13C": 13.003354835,
  "14C": 14.003241988,
  "14N": 14.003074004,
  "15N": 15.000108899,
  "16O": 15.99491462,
  "18O": 17.999159613,
  "19F": 18.998403163,
  "32S": 31.972071174,
  "34S": 33.96786701,
  "35Cl": 34.968852682,
  "37Cl": 36.9659026,
  "79Br": 78.9183376,
  "81Br": 80.9162897,
};

interface RawAtom {
  symbol: string;
  formalCharge: number;
  isAromatic: boolean;
  hasExplicitHSpec: boolean;
  specifiedHCount: number;
  isotope?: number;
}

interface RawBond {
  from: number;
  to: number;
  order: number;
  isAromatic: boolean;
  wasImplicitAromatic: boolean;
}

interface PendingBond {
  token: string | null;
}

function normalizeSymbol(rawSymbol: string): { symbol: string; isLowerAromatic: boolean } {
  const trimmed = rawSymbol.trim();
  if (trimmed.length === 0) {
    throw new Error("Atom symbol cannot be empty.");
  }
  const aromaticSymbols = new Set(["b", "c", "n", "o", "p", "s", "se", "as"]);
  const isLowerAromatic = aromaticSymbols.has(trimmed);
  const canonical =
    trimmed.length === 1
      ? trimmed.toUpperCase()
      : trimmed[0].toUpperCase() + trimmed.slice(1).toLowerCase();
  if (!(canonical in ELEMENT_TABLE)) {
    throw new Error(`Unsupported chemical element symbol: "${rawSymbol}".`);
  }
  return { symbol: canonical, isLowerAromatic };
}

function resolveBondToken(
  token: string | null,
  fromAromatic: boolean,
  toAromatic: boolean
): { order: number; isAromatic: boolean; wasImplicitAromatic: boolean } {
  if (token === null) {
    if (fromAromatic && toAromatic) {
      return { order: 1.5, isAromatic: true, wasImplicitAromatic: true };
    }
    return { order: 1, isAromatic: false, wasImplicitAromatic: false };
  }
  switch (token) {
    case "-":
    case "/":
    case "\\":
      return { order: 1, isAromatic: false, wasImplicitAromatic: false };
    case "=":
      return { order: 2, isAromatic: false, wasImplicitAromatic: false };
    case "#":
      return { order: 3, isAromatic: false, wasImplicitAromatic: false };
    case ":":
      return { order: 1.5, isAromatic: true, wasImplicitAromatic: false };
    default:
      throw new Error(`Unsupported SMILES bond token: "${token}".`);
  }
}

function parseBracketAtom(content: string): RawAtom {
  if (content.length === 0) {
    throw new Error("Empty bracket atom [] in SMILES.");
  }
  let pos = 0;

  // 1. Optional isotope digits
  let isotopeStr = "";
  while (pos < content.length && content[pos] >= "0" && content[pos] <= "9") {
    isotopeStr += content[pos];
    pos++;
  }
  const isotope = isotopeStr.length > 0 ? Number.parseInt(isotopeStr, 10) : undefined;

  // 2. Element symbol (1 or 2 letters; watch [nH], [OH], [CH3] where H is hydrogen count, not second char of symbol!)
  if (pos >= content.length) {
    throw new Error(`Missing element symbol in bracket atom "[${content}]".`);
  }
  const first = content[pos];
  let symRaw = first;
  pos++;
  if (
    pos < content.length &&
    content[pos] >= "a" &&
    content[pos] <= "z"
  ) {
    const candidate2 = symRaw + content[pos];
    const candidateCanonical = candidate2[0].toUpperCase() + candidate2.slice(1).toLowerCase();
    if (candidateCanonical in ELEMENT_TABLE) {
      symRaw = candidate2;
      pos++;
    }
  }
  const { symbol, isLowerAromatic } = normalizeSymbol(symRaw);

  // 3. Optional chirality (@, @@, @TH1..2, @AL1..2, @SP1..3, @TB1..20, @OH1..30)
  if (pos < content.length && content[pos] === "@") {
    const chiralMatch = /^@(?:@|TH[12]|AL[12]|SP[1-3]|TB\d{1,2}|OH\d{1,2})/.exec(
      content.slice(pos)
    );
    pos += chiralMatch ? chiralMatch[0].length : 1;
  }

  // 4. Optional explicit hydrogen count (H or H<digits>)
  let specifiedHCount = 0;
  if (pos < content.length && content[pos] === "H") {
    pos++;
    let hDigits = "";
    while (pos < content.length && content[pos] >= "0" && content[pos] <= "9") {
      hDigits += content[pos];
      pos++;
    }
    specifiedHCount = hDigits.length > 0 ? Number.parseInt(hDigits, 10) : 1;
  }

  // 5. Optional formal charge (+, ++, +2, -, --, -2)
  let formalCharge = 0;
  if (pos < content.length && (content[pos] === "+" || content[pos] === "-")) {
    const sign = content[pos] === "+" ? 1 : -1;
    const ch = content[pos];
    pos++;
    let cDigits = "";
    while (pos < content.length && content[pos] >= "0" && content[pos] <= "9") {
      cDigits += content[pos];
      pos++;
    }
    if (cDigits.length > 0) {
      formalCharge = sign * Number.parseInt(cDigits, 10);
    } else {
      let count = 1;
      while (pos < content.length && content[pos] === ch) {
        count++;
        pos++;
      }
      formalCharge = sign * count;
    }
  }

  // 6. Optional atom class (:digits)
  if (pos < content.length && content[pos] === ":") {
    pos++;
    while (pos < content.length && content[pos] >= "0" && content[pos] <= "9") {
      pos++;
    }
  }

  if (pos !== content.length) {
    throw new Error(
      `Invalid trailing characters "${content.slice(pos)}" in bracket atom "[${content}]".`
    );
  }

  return {
    symbol,
    formalCharge,
    isAromatic: isLowerAromatic,
    hasExplicitHSpec: true,
    specifiedHCount,
    isotope,
  };
}

function parseRawSmiles(smiles: string): { atoms: RawAtom[]; bonds: RawBond[] } {
  const cleaned = smiles.trim();
  if (cleaned.length === 0) {
    throw new Error("SMILES string cannot be empty.");
  }

  const atoms: RawAtom[] = [];
  const bonds: RawBond[] = [];
  const edgeSet = new Set<string>();
  const branchStack: number[] = [];
  const openRings = new Map<number, { atomIndex: number; bondToken: string | null }>();

  let currentAtom: number | null = null;
  let pendingBond: PendingBond = { token: null };
  let hasPendingBondToken = false;

  const addBond = (u: number, v: number, token: string | null): void => {
    if (u === v) {
      throw new Error(`Self-loop bond detected on atom index ${u} in SMILES.`);
    }
    const key = u < v ? `${u}-${v}` : `${v}-${u}`;
    if (edgeSet.has(key)) {
      throw new Error(`Duplicate bond between atoms ${u} and ${v} in SMILES.`);
    }
    edgeSet.add(key);
    const resolved = resolveBondToken(token, atoms[u].isAromatic, atoms[v].isAromatic);
    bonds.push({
      from: u,
      to: v,
      order: resolved.order,
      isAromatic: resolved.isAromatic,
      wasImplicitAromatic: resolved.wasImplicitAromatic,
    });
  };

  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];

    // Whitespace terminates SMILES if followed by name/title, or reject mid-token garbage
    if (ch === " " || ch === "\t") {
      break;
    }

    if (ch === ".") {
      if (hasPendingBondToken) {
        throw new Error("Dangling bond token before '.' component separator in SMILES.");
      }
      currentAtom = null;
      pendingBond = { token: null };
      i++;
      continue;
    }

    if (ch === "(") {
      if (currentAtom === null) {
        throw new Error("Unexpected '(' at start of component in SMILES.");
      }
      if (hasPendingBondToken) {
        throw new Error("Bond token must appear inside '(' branch, not before '('.");
      }
      branchStack.push(currentAtom);
      i++;
      continue;
    }

    if (ch === ")") {
      if (branchStack.length === 0) {
        throw new Error("Unmatched ')' in SMILES.");
      }
      if (hasPendingBondToken) {
        throw new Error("Dangling bond token before ')' in SMILES.");
      }
      currentAtom = branchStack.pop() ?? null;
      i++;
      continue;
    }

    if (ch === "-" || ch === "=" || ch === "#" || ch === ":" || ch === "/" || ch === "\\") {
      if (currentAtom === null) {
        throw new Error(`Unexpected leading bond token "${ch}" in SMILES.`);
      }
      if (hasPendingBondToken) {
        throw new Error(`Consecutive bond tokens near "${ch}" in SMILES.`);
      }
      pendingBond = { token: ch };
      hasPendingBondToken = true;
      i++;
      continue;
    }

    // Ring closures: single digit 0-9 or %dd
    if ((ch >= "0" && ch <= "9") || ch === "%") {
      if (currentAtom === null) {
        throw new Error("Ring closure digit cannot appear before an atom in SMILES.");
      }
      let ringId: number;
      if (ch === "%") {
        if (
          i + 2 >= cleaned.length ||
          cleaned[i + 1] < "0" ||
          cleaned[i + 1] > "9" ||
          cleaned[i + 2] < "0" ||
          cleaned[i + 2] > "9"
        ) {
          throw new Error(`Invalid two-digit ring closure near "${cleaned.slice(i, i + 3)}".`);
        }
        ringId = Number.parseInt(cleaned.slice(i + 1, i + 3), 10);
        i += 3;
      } else {
        ringId = Number.parseInt(ch, 10);
        i += 1;
      }

      const ringToken = hasPendingBondToken ? pendingBond.token : null;
      pendingBond = { token: null };
      hasPendingBondToken = false;

      const existing = openRings.get(ringId);
      if (existing === undefined) {
        openRings.set(ringId, { atomIndex: currentAtom, bondToken: ringToken });
      } else {
        openRings.delete(ringId);
        let mergedToken = existing.bondToken ?? ringToken;
        if (
          existing.bondToken !== null &&
          ringToken !== null &&
          existing.bondToken !== ringToken &&
          !(
            (existing.bondToken === "/" || existing.bondToken === "\\") &&
            (ringToken === "/" || ringToken === "\\")
          )
        ) {
          throw new Error(
            `Conflicting bond tokens "${existing.bondToken}" and "${ringToken}" on ring closure ${ringId}.`
          );
        }
        addBond(existing.atomIndex, currentAtom, mergedToken);
      }
      continue;
    }

    // Bracket atom [...]
    let newAtom: RawAtom | null = null;
    if (ch === "[") {
      const closeIdx = cleaned.indexOf("]", i + 1);
      if (closeIdx === -1) {
        throw new Error("Unclosed '[' bracket atom in SMILES.");
      }
      newAtom = parseBracketAtom(cleaned.slice(i + 1, closeIdx));
      i = closeIdx + 1;
    } else {
      // Unbracketed organic subset: Cl, Br, B, C, N, O, P, S, F, I and aromatic b, c, n, o, p, s
      const twoChar = cleaned.slice(i, i + 2);
      if (twoChar === "Cl" || twoChar === "Br") {
        newAtom = {
          symbol: twoChar,
          formalCharge: 0,
          isAromatic: false,
          hasExplicitHSpec: false,
          specifiedHCount: 0,
        };
        i += 2;
      } else if ("BCNOPSFI".includes(ch)) {
        newAtom = {
          symbol: ch,
          formalCharge: 0,
          isAromatic: false,
          hasExplicitHSpec: false,
          specifiedHCount: 0,
        };
        i += 1;
      } else if ("bcnops".includes(ch)) {
        newAtom = {
          symbol: ch.toUpperCase(),
          formalCharge: 0,
          isAromatic: true,
          hasExplicitHSpec: false,
          specifiedHCount: 0,
        };
        i += 1;
      } else {
        throw new Error(`Unrecognized SMILES token "${ch}" at position ${i}.`);
      }
    }

    const newIndex = atoms.length;
    atoms.push(newAtom);
    if (currentAtom !== null) {
      addBond(currentAtom, newIndex, hasPendingBondToken ? pendingBond.token : null);
    }
    pendingBond = { token: null };
    hasPendingBondToken = false;
    currentAtom = newIndex;
  }

  if (branchStack.length > 0) {
    throw new Error("Unclosed '(' branch in SMILES.");
  }
  if (openRings.size > 0) {
    const dangling = Array.from(openRings.keys()).join(", ");
    throw new Error(`Unclosed ring closure(s) [${dangling}] in SMILES.`);
  }
  if (hasPendingBondToken) {
    throw new Error("Dangling bond token at end of SMILES.");
  }
  if (atoms.length === 0) {
    throw new Error("No atoms parsed from SMILES.");
  }

  return { atoms, bonds };
}

function filterLargestComponent(
  rawAtoms: RawAtom[],
  rawBonds: RawBond[]
): { atoms: RawAtom[]; bonds: RawBond[] } {
  const n = rawAtoms.length;
  if (n <= 1) {
    return { atoms: rawAtoms, bonds: rawBonds };
  }
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const b of rawBonds) {
    adj[b.from].push(b.to);
    adj[b.to].push(b.from);
  }
  const visited = new Uint8Array(n);
  const components: number[][] = [];
  for (let start = 0; start < n; start++) {
    if (visited[start]) continue;
    const comp: number[] = [];
    const queue = [start];
    visited[start] = 1;
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      comp.push(u);
      for (const v of adj[u]) {
        if (!visited[v]) {
          visited[v] = 1;
          queue.push(v);
        }
      }
    }
    components.push(comp);
  }
  if (components.length <= 1) {
    return { atoms: rawAtoms, bonds: rawBonds };
  }

  let bestComp = components[0];
  let bestHeavy = -1;
  let bestMass = -1;
  for (const comp of components) {
    let heavy = 0;
    let mass = 0;
    for (const idx of comp) {
      const a = rawAtoms[idx];
      if (a.symbol !== "H") heavy++;
      mass += ELEMENT_TABLE[a.symbol]?.standardMass ?? 0;
    }
    if (heavy > bestHeavy || (heavy === bestHeavy && mass > bestMass)) {
      bestHeavy = heavy;
      bestMass = mass;
      bestComp = comp;
    }
  }

  const oldToNew = new Map<number, number>();
  const keptAtoms: RawAtom[] = [];
  for (const oldIdx of bestComp) {
    oldToNew.set(oldIdx, keptAtoms.length);
    keptAtoms.push({ ...rawAtoms[oldIdx] });
  }
  const keptBonds: RawBond[] = [];
  for (const b of rawBonds) {
    const nf = oldToNew.get(b.from);
    const nt = oldToNew.get(b.to);
    if (nf !== undefined && nt !== undefined) {
      keptBonds.push({ ...b, from: nf, to: nt });
    }
  }
  return { atoms: keptAtoms, bonds: keptBonds };
}

function shortestCycleLengthForEdge(
  numNodes: number,
  adj: ReadonlyArray<ReadonlyArray<{ to: number; bondIdx: number }>>,
  excludedBondIdx: number,
  source: number,
  target: number
): number {
  const dist = new Int32Array(numNodes).fill(-1);
  const queue: number[] = [source];
  dist[source] = 0;
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    if (u === target) {
      return dist[u] + 1;
    }
    for (const edge of adj[u]) {
      if (edge.bondIdx === excludedBondIdx) continue;
      if (dist[edge.to] === -1) {
        dist[edge.to] = dist[u] + 1;
        queue.push(edge.to);
      }
    }
  }
  return 0;
}

/**
 * Enumerates simple cycles of size 5..7 on ring atoms for deterministic
 * Huckel (4n + 2) aromaticity perception on both Kekule and aromatic graphs.
 */
function findSmallSimpleCycles(
  numNodes: number,
  adj: ReadonlyArray<ReadonlyArray<{ to: number; bondIdx: number }>>,
  atomInRing: ReadonlyArray<boolean>,
  bondInRing: ReadonlyArray<boolean>
): Array<{ atoms: number[]; bonds: number[] }> {
  const cycles: Array<{ atoms: number[]; bonds: number[] }> = [];
  const seenEdgeSets = new Set<string>();
  const maxLen = 10;

  for (let start = 0; start < numNodes; start++) {
    if (!atomInRing[start]) continue;

    const pathAtoms: number[] = [start];
    const pathBonds: number[] = [];
    const onPath = new Uint8Array(numNodes);
    onPath[start] = 1;

    const dfs = (u: number): void => {
      for (const edge of adj[u]) {
        if (!bondInRing[edge.bondIdx]) continue;
        const v = edge.to;
        if (v < start) continue; // canonical start = smallest index in cycle

        if (v === start && pathAtoms.length >= 5) {
          const allBonds = [...pathBonds, edge.bondIdx];
          const sig = [...allBonds].sort((a, b) => a - b).join(",");
          if (!seenEdgeSets.has(sig)) {
            seenEdgeSets.add(sig);
            cycles.push({ atoms: [...pathAtoms], bonds: allBonds });
          }
          continue;
        }

        if (!onPath[v] && pathAtoms.length < maxLen) {
          onPath[v] = 1;
          pathAtoms.push(v);
          pathBonds.push(edge.bondIdx);
          dfs(v);
          pathBonds.pop();
          pathAtoms.pop();
          onPath[v] = 0;
        }
      }
    };

    dfs(start);
  }

  return cycles;
}

function computeUnbracketedImplicitH(
  atom: RawAtom,
  incidentBonds: ReadonlyArray<{ order: number; isAromatic: boolean }>
): number {
  if (atom.hasExplicitHSpec) {
    return atom.specifiedHCount;
  }
  const info = ELEMENT_TABLE[atom.symbol];
  if (!info || info.defaultValences[0] === 0) {
    return 0;
  }

  if (atom.isAromatic) {
    // OpenSMILES unbracketed aromatic organic subset rules
    if (atom.symbol === "N" || atom.symbol === "O" || atom.symbol === "S" || atom.symbol === "P") {
      return 0;
    }
    let sigmaAndExo = 0;
    let hasDouble = false;
    for (const b of incidentBonds) {
      if (b.isAromatic) {
        sigmaAndExo += 1;
      } else {
        sigmaAndExo += b.order;
        if (b.order === 2) hasDouble = true;
      }
    }
    if (atom.symbol === "C") {
      const usedValence = sigmaAndExo + (hasDouble ? 0 : 1);
      return Math.max(0, Math.round(4 - usedValence));
    }
    if (atom.symbol === "B") {
      return Math.max(0, Math.round(3 - sigmaAndExo));
    }
    return 0;
  }

  let orderSum = 0;
  for (const b of incidentBonds) {
    orderSum += b.isAromatic ? 1.5 : b.order;
  }
  const rounded = Math.round(orderSum * 2) / 2;
  for (const targetValence of info.defaultValences) {
    const adjusted = targetValence + (atom.symbol === "N" || atom.symbol === "P" ? atom.formalCharge : 0);
    if (adjusted >= rounded) {
      return Math.max(0, Math.floor(adjusted - rounded));
    }
  }
  return 0;
}

function formatHillFormula(
  elementCounts: Map<string, number>,
  netCharge: number
): string {
  const parts: string[] = [];
  const appendEl = (sym: string, count: number): void => {
    if (count <= 0) return;
    parts.push(count === 1 ? sym : `${sym}${count}`);
  };

  if (elementCounts.has("C")) {
    appendEl("C", elementCounts.get("C") ?? 0);
    elementCounts.delete("C");
    if (elementCounts.has("H")) {
      appendEl("H", elementCounts.get("H") ?? 0);
      elementCounts.delete("H");
    }
  }

  const remaining = Array.from(elementCounts.keys()).sort();
  for (const sym of remaining) {
    appendEl(sym, elementCounts.get(sym) ?? 0);
  }

  let base = parts.join("");
  if (netCharge !== 0) {
    const absQ = Math.abs(netCharge);
    const sign = netCharge > 0 ? "+" : "-";
    base += absQ === 1 ? sign : `${sign}${absQ}`;
  }
  return base;
}

function normalizeRawGraph(
  inputAtoms: RawAtom[],
  inputBonds: RawBond[],
  desalt: boolean
): NormalizedAdmeGraph {
  const { atoms: rawAtoms, bonds: rawBonds } = desalt
    ? filterLargestComponent(inputAtoms, inputBonds)
    : { atoms: inputAtoms.map((a) => ({ ...a })), bonds: inputBonds.map((b) => ({ ...b })) };

  // Step 1: Identify preliminary heavy-atom ring membership so non-ring implicit aromatic bonds
  // (e.g. biphenyl c1ccccc1c2ccccc2) are downgraded to order=1 before valence calculation.
  const nRaw = rawAtoms.length;
  const rawAdj: Array<Array<{ to: number; bondIdx: number }>> = Array.from(
    { length: nRaw },
    () => []
  );
  for (let bi = 0; bi < rawBonds.length; bi++) {
    const b = rawBonds[bi];
    rawAdj[b.from].push({ to: b.to, bondIdx: bi });
    rawAdj[b.to].push({ to: b.from, bondIdx: bi });
  }

  for (let bi = 0; bi < rawBonds.length; bi++) {
    const b = rawBonds[bi];
    if (b.wasImplicitAromatic) {
      const ringLen = shortestCycleLengthForEdge(nRaw, rawAdj, bi, b.from, b.to);
      if (ringLen === 0) {
        b.order = 1;
        b.isAromatic = false;
      }
    }
  }

  // Step 2: Compute implicit hydrogens on every raw atom (explicit H bonds already contribute order=1)
  const rawImplicitH = new Int32Array(nRaw);
  const explicitHNeighbors = new Int32Array(nRaw);
  for (let ai = 0; ai < nRaw; ai++) {
    const incident = rawAdj[ai].map((e) => rawBonds[e.bondIdx]);
    rawImplicitH[ai] = computeUnbracketedImplicitH(rawAtoms[ai], incident);
    for (const e of rawAdj[ai]) {
      if (rawAtoms[e.to].symbol === "H") {
        explicitHNeighbors[ai]++;
      }
    }
  }

  // Step 3: Exact formula, molar mass (MW), and monoisotopic exactMass across all raw atoms + implicit H
  const elementCounts = new Map<string, number>();
  let mw = 0;
  let exactMass = 0;
  let netCharge = 0;

  for (let ai = 0; ai < nRaw; ai++) {
    const a = rawAtoms[ai];
    const info = ELEMENT_TABLE[a.symbol];
    netCharge += a.formalCharge;
    elementCounts.set(a.symbol, (elementCounts.get(a.symbol) ?? 0) + 1);

    if (a.isotope !== undefined) {
      const isoKey = `${a.isotope}${a.symbol}`;
      const isoMass = ISOTOPE_EXACT_MASS[isoKey] ?? a.isotope;
      mw += isoMass;
      exactMass += isoMass;
    } else {
      mw += info.standardMass;
      exactMass += info.exactMass;
    }

    const impH = rawImplicitH[ai];
    if (impH > 0) {
      elementCounts.set("H", (elementCounts.get("H") ?? 0) + impH);
      mw += impH * ELEMENT_TABLE.H.standardMass;
      exactMass += impH * ELEMENT_TABLE.H.exactMass;
    }
  }

  const formula = formatHillFormula(elementCounts, netCharge);

  // Step 4: Project onto heavy-atom graph (non-H atoms) for topological & ADME descriptors
  const rawToHeavy = new Int32Array(nRaw).fill(-1);
  const heavyAtoms: NormalizedAdmeAtom[] = [];
  for (let ai = 0; ai < nRaw; ai++) {
    const a = rawAtoms[ai];
    if (a.symbol === "H") continue;
    const hIdx = heavyAtoms.length;
    rawToHeavy[ai] = hIdx;
    const impH = rawImplicitH[ai];
    const expH = explicitHNeighbors[ai];
    heavyAtoms.push({
      index: hIdx,
      symbol: a.symbol,
      atomicNumber: ELEMENT_TABLE[a.symbol].z,
      formalCharge: a.formalCharge,
      isAromatic: a.isAromatic,
      implicitHydrogens: impH,
      explicitHydrogenNeighbors: expH,
      totalHydrogens: impH + expH,
      heavyDegree: 0,
      inRing: false,
      inThreeMemberedRing: false,
      isotope: a.isotope,
    });
  }

  const heavyBonds: NormalizedAdmeBond[] = [];
  for (const b of rawBonds) {
    const hf = rawToHeavy[b.from];
    const ht = rawToHeavy[b.to];
    if (hf === -1 || ht === -1) continue;
    const bIdx = heavyBonds.length;
    heavyBonds.push({
      index: bIdx,
      from: hf,
      to: ht,
      order: b.order,
      isAromatic: b.isAromatic,
      inRing: false,
      minRingSize: 0,
      isRotatable: false,
    });
  }

  const nHeavy = heavyAtoms.length;
  const heavyAdj: Array<Array<{ to: number; bondIdx: number }>> = Array.from(
    { length: nHeavy },
    () => []
  );
  for (const hb of heavyBonds) {
    heavyAdj[hb.from].push({ to: hb.to, bondIdx: hb.index });
    heavyAdj[hb.to].push({ to: hb.from, bondIdx: hb.index });
    heavyAtoms[hb.from].heavyDegree++;
    heavyAtoms[hb.to].heavyDegree++;
  }

  // Step 5: Exact ring perception on heavy-atom graph
  for (const hb of heavyBonds) {
    const minLen = shortestCycleLengthForEdge(nHeavy, heavyAdj, hb.index, hb.from, hb.to);
    hb.minRingSize = minLen;
    hb.inRing = minLen > 0;
    if (hb.inRing) {
      heavyAtoms[hb.from].inRing = true;
      heavyAtoms[hb.to].inRing = true;
      if (minLen === 3) {
        heavyAtoms[hb.from].inThreeMemberedRing = true;
        heavyAtoms[hb.to].inThreeMemberedRing = true;
      }
    } else if (hb.isAromatic) {
      hb.isAromatic = false;
      if (hb.order === 1.5) hb.order = 1;
    }
  }

  // Step 6: Huckel (4n + 2) cycle perception for Kekule & fused aromatic rings (e.g. Kekule benzene, fluorene vs carbazole)
  const smallCycles = findSmallSimpleCycles(
    nHeavy,
    heavyAdj,
    heavyAtoms.map((a) => a.inRing),
    heavyBonds.map((b) => b.inRing)
  );

  const validAromaticBondIds = new Set<number>();
  const validAromaticAtomIds = new Set<number>();

  let changed = true;
  const acceptedCycles = new Set<number>();
  while (changed) {
    changed = false;
    for (let ci = 0; ci < smallCycles.length; ci++) {
      if (acceptedCycles.has(ci)) continue;
      const cyc = smallCycles[ci];
      const cycBondSet = new Set<number>(cyc.bonds);

      let piSum = 0;
      let cycleValid = true;
      for (const atomIdx of cyc.atoms) {
        const atom = heavyAtoms[atomIdx];
        const totalConn = atom.heavyDegree + atom.totalHydrogens;
        const incEdges = heavyAdj[atomIdx];

        let hasTriple = false;
        let inCycleDouble = 0;
        let inCycleAromatic = 0;
        let knownAromaticDouble = 0;
        let exoHeteroDouble = false;
        let exoCarbonDouble = false;

        for (const e of incEdges) {
          const bond = heavyBonds[e.bondIdx];
          if (bond.order === 3) hasTriple = true;
          if (cycBondSet.has(e.bondIdx)) {
            if (bond.order === 2) inCycleDouble++;
            if (bond.isAromatic || validAromaticBondIds.has(e.bondIdx)) inCycleAromatic++;
          } else {
            if (validAromaticBondIds.has(e.bondIdx)) {
              knownAromaticDouble++;
            } else if (bond.order === 2) {
              const other = heavyAtoms[e.to];
              if (other.symbol === "O" || other.symbol === "S" || other.symbol === "N") {
                exoHeteroDouble = true;
              } else {
                exoCarbonDouble = true;
              }
            }
          }
        }

        if (hasTriple || exoCarbonDouble) {
          cycleValid = false;
          break;
        }

        const hasRingPiBond = inCycleDouble === 1 || inCycleAromatic >= 1 || knownAromaticDouble >= 1;

        if (atom.symbol === "C") {
          if (totalConn !== 3) {
            cycleValid = false;
            break;
          }
          if (atom.formalCharge === 0) {
            if (exoHeteroDouble && inCycleDouble === 0) {
              piSum += 0; // ring carbonyl e.g. pyridone / coumarin / xanthine
            } else if (hasRingPiBond) {
              piSum += 1;
            } else {
              cycleValid = false;
              break;
            }
          } else if (atom.formalCharge === -1 && inCycleDouble === 0 && !exoHeteroDouble) {
            piSum += 2; // cyclopentadienyl anion
          } else if (atom.formalCharge === 1 && inCycleDouble === 0 && !exoHeteroDouble) {
            piSum += 0; // tropylium cation
          } else {
            cycleValid = false;
            break;
          }
        } else if (atom.symbol === "N" || atom.symbol === "P") {
          if (atom.formalCharge === 0 && totalConn === 2 && hasRingPiBond) {
            piSum += 1; // pyridine-like =N-
          } else if (atom.formalCharge === 0 && totalConn === 3 && inCycleDouble === 0 && !exoHeteroDouble) {
            piSum += 2; // pyrrole-like -NH- / -NR-
          } else if (atom.formalCharge === 0 && totalConn === 3 && exoHeteroDouble && hasRingPiBond) {
            piSum += 1; // O=n1ccccc1
          } else if (atom.formalCharge === 1 && totalConn === 3 && hasRingPiBond) {
            piSum += 1; // pyridinium [n+]
          } else if (atom.formalCharge === -1 && totalConn === 2 && inCycleDouble === 0) {
            piSum += 2;
          } else {
            cycleValid = false;
            break;
          }
        } else if (atom.symbol === "O" || atom.symbol === "S" || atom.symbol === "Se") {
          if (atom.formalCharge === 0 && atom.heavyDegree === 2 && atom.totalHydrogens === 0 && inCycleDouble === 0) {
            piSum += 2; // furan / thiophene
          } else if (atom.formalCharge === 1 && atom.heavyDegree === 2 && atom.totalHydrogens === 0 && hasRingPiBond) {
            piSum += 1; // pyrylium
          } else {
            cycleValid = false;
            break;
          }
        } else if (atom.symbol === "B") {
          if (atom.formalCharge === 0 && totalConn === 3 && inCycleDouble === 0) {
            piSum += 0;
          } else {
            cycleValid = false;
            break;
          }
        } else {
          cycleValid = false;
          break;
        }
      }

      if (cycleValid && piSum >= 2 && (piSum - 2) % 4 === 0) {
        acceptedCycles.add(ci);
        changed = true;
        for (const aIdx of cyc.atoms) validAromaticAtomIds.add(aIdx);
        for (const bIdx of cyc.bonds) validAromaticBondIds.add(bIdx);
      }
    }
  }

  for (const hb of heavyBonds) {
    if (validAromaticBondIds.has(hb.index)) {
      hb.isAromatic = true;
      hb.order = 1.5;
    } else if (hb.isAromatic && hb.minRingSize > 0 && hb.minRingSize <= 7) {
      // Implicit bond between two aromatic rings inside a non-aromatic ring (e.g. fluorene central 5-ring)
      hb.isAromatic = false;
      hb.order = 1;
    }
  }
  for (const ha of heavyAtoms) {
    if (validAromaticAtomIds.has(ha.index)) {
      ha.isAromatic = true;
    }
  }

  // Step 7: Topological ring count (E - V + C) and aromatic ring count on aromatic-bond subgraph
  let heavyComponents = 0;
  const seenHeavy = new Uint8Array(nHeavy);
  for (let i = 0; i < nHeavy; i++) {
    if (seenHeavy[i]) continue;
    heavyComponents++;
    const q = [i];
    seenHeavy[i] = 1;
    let h = 0;
    while (h < q.length) {
      const u = q[h++];
      for (const e of heavyAdj[u]) {
        if (!seenHeavy[e.to]) {
          seenHeavy[e.to] = 1;
          q.push(e.to);
        }
      }
    }
  }
  const ringCount = nHeavy > 0 ? Math.max(0, heavyBonds.length - nHeavy + heavyComponents) : 0;

  const aromNodes = new Set<number>();
  let aromEdgeCount = 0;
  const aromAdj = new Map<number, number[]>();
  for (const hb of heavyBonds) {
    if (!hb.isAromatic) continue;
    aromEdgeCount++;
    aromNodes.add(hb.from);
    aromNodes.add(hb.to);
    if (!aromAdj.has(hb.from)) aromAdj.set(hb.from, []);
    if (!aromAdj.has(hb.to)) aromAdj.set(hb.to, []);
    aromAdj.get(hb.from)!.push(hb.to);
    aromAdj.get(hb.to)!.push(hb.from);
  }
  let aromComponents = 0;
  const seenArom = new Set<number>();
  for (const node of aromNodes) {
    if (seenArom.has(node)) continue;
    aromComponents++;
    const q = [node];
    seenArom.add(node);
    let h = 0;
    while (h < q.length) {
      const u = q[h++];
      for (const v of aromAdj.get(u) ?? []) {
        if (!seenArom.has(v)) {
          seenArom.add(v);
          q.push(v);
        }
      }
    }
  }
  const aromaticRingCount =
    aromNodes.size > 0 ? Math.max(0, aromEdgeCount - aromNodes.size + aromComponents) : 0;

  // Step 8: Veber (2002) / RDKit rotatable bond classification
  const hasTripleBond = new Uint8Array(nHeavy);
  const isCarbonylOrThiocarbonylCarbon = new Uint8Array(nHeavy);
  for (const hb of heavyBonds) {
    if (hb.order === 3) {
      hasTripleBond[hb.from] = 1;
      hasTripleBond[hb.to] = 1;
    }
    if (hb.order === 2 && !hb.isAromatic) {
      const af = heavyAtoms[hb.from];
      const at = heavyAtoms[hb.to];
      if (af.symbol === "C" && (at.symbol === "O" || at.symbol === "S" || at.symbol === "N")) {
        isCarbonylOrThiocarbonylCarbon[hb.from] = 1;
      }
      if (at.symbol === "C" && (af.symbol === "O" || af.symbol === "S" || af.symbol === "N")) {
        isCarbonylOrThiocarbonylCarbon[hb.to] = 1;
      }
    }
  }

  for (const hb of heavyBonds) {
    if (hb.inRing || hb.isAromatic || hb.order !== 1) {
      hb.isRotatable = false;
      continue;
    }
    const u = heavyAtoms[hb.from];
    const v = heavyAtoms[hb.to];
    if (u.heavyDegree <= 1 || v.heavyDegree <= 1) {
      hb.isRotatable = false;
      continue;
    }
    if (hasTripleBond[u.index] || hasTripleBond[v.index]) {
      hb.isRotatable = false;
      continue;
    }
    // Exclude amide / thioamide / amidine C(=X)-N single bonds (high rotational barrier, Veber 2002)
    const isAmideCN =
      (u.symbol === "C" &&
        isCarbonylOrThiocarbonylCarbon[u.index] === 1 &&
        v.symbol === "N" &&
        v.formalCharge === 0) ||
      (v.symbol === "C" &&
        isCarbonylOrThiocarbonylCarbon[v.index] === 1 &&
        u.symbol === "N" &&
        u.formalCharge === 0);
    hb.isRotatable = !isAmideCN;
  }

  return {
    atoms: heavyAtoms,
    bonds: heavyBonds,
    formula,
    mw,
    exactMass,
    ringCount,
    aromaticRingCount,
  };
}

/**
 * Parses a SMILES string into a normalized heavy-atom molecular graph with exact implicit
 * hydrogens, Huckel aromaticity perception, SSSR ring counts, and rotatable bond flags.
 */
export function parseSmilesToAdmeGraph(
  smiles: string,
  options?: Pick<AdmeEvaluationOptions, "desalt">
): NormalizedAdmeGraph {
  const { atoms, bonds } = parseRawSmiles(smiles);
  return normalizeRawGraph(atoms, bonds, options?.desalt ?? false);
}

/**
 * Normalizes a caller-supplied `{ atoms, bonds }` molecular graph into a `NormalizedAdmeGraph`.
 */
export function normalizeMolecularGraph(
  graph: AdmeMolecularGraphInput,
  options?: Pick<AdmeEvaluationOptions, "desalt">
): NormalizedAdmeGraph {
  if (!graph || !Array.isArray(graph.atoms) || graph.atoms.length === 0) {
    throw new Error("Molecular graph must contain at least one atom.");
  }

  const idToIndex = new Map<number, number>();
  const rawAtoms: RawAtom[] = graph.atoms.map((a, idx) => {
    const atomId = a.id ?? idx;
    if (idToIndex.has(atomId)) {
      throw new Error(`Duplicate atom id ${atomId} in molecular graph input.`);
    }
    idToIndex.set(atomId, idx);
    const { symbol, isLowerAromatic } = normalizeSymbol(a.symbol);
    const hasExplicitH = a.implicitHydrogens !== undefined;
    return {
      symbol,
      formalCharge: a.formalCharge ?? 0,
      isAromatic: a.isAromatic ?? isLowerAromatic,
      hasExplicitHSpec: hasExplicitH,
      specifiedHCount: a.implicitHydrogens ?? 0,
      isotope: a.isotope,
    };
  });

  const edgeSet = new Set<string>();
  const rawBonds: RawBond[] = (graph.bonds ?? []).map((b) => {
    const from = idToIndex.get(b.from);
    const to = idToIndex.get(b.to);
    if (from === undefined || to === undefined) {
      throw new Error(`Bond endpoints (${b.from}, ${b.to}) do not match valid atom indices/ids.`);
    }
    if (from === to) {
      throw new Error(`Self-loop bond on atom ${b.from} is not allowed.`);
    }
    const key = from < to ? `${from}-${to}` : `${to}-${from}`;
    if (edgeSet.has(key)) {
      throw new Error(`Duplicate bond between atoms ${b.from} and ${b.to}.`);
    }
    edgeSet.add(key);

    const isArom = b.isAromatic ?? b.order === 1.5;
    const order = isArom ? 1.5 : (b.order ?? 1);
    return {
      from,
      to,
      order,
      isAromatic: isArom,
      wasImplicitAromatic: false,
    };
  });

  return normalizeRawGraph(rawAtoms, rawBonds, options?.desalt ?? false);
}

/**
 * Ertl, Rohde & Selzer (J. Med. Chem. 2000, 43, 3714-3717) Table 1 atomic polar surface area.
 */
function computeErtlTpsa(
  graph: NormalizedAdmeGraph
): { tpsaNO: number; tpsaNOSP: number } {
  const n = graph.atoms.length;
  const incident: NormalizedAdmeBond[][] = Array.from({ length: n }, () => []);
  for (const b of graph.bonds) {
    incident[b.from].push(b);
    incident[b.to].push(b);
  }

  let tpsaNO = 0;
  let tpsaSP = 0;

  for (const atom of graph.atoms) {
    const sym = atom.symbol;
    if (sym !== "N" && sym !== "O" && sym !== "S" && sym !== "P") continue;

    let nSingle = 0;
    let nDouble = 0;
    let nTriple = 0;
    let nArom = 0;
    for (const b of incident[atom.index]) {
      if (b.isAromatic || b.order === 1.5) nArom++;
      else if (b.order === 1) nSingle++;
      else if (b.order === 2) nDouble++;
      else if (b.order === 3) nTriple++;
    }

    const nHeavy = atom.heavyDegree;
    const nH = atom.totalHydrogens;
    const q = atom.formalCharge;
    const in3 = atom.inThreeMemberedRing;

    if (sym === "N") {
      let contrib = -1;
      if (atom.isAromatic || nArom >= 2) {
        if (nHeavy === 2 && nH === 0 && q === 0 && nArom === 2) contrib = 12.89;
        else if (nHeavy === 3 && nH === 0 && q === 0 && nArom === 3) contrib = 4.41;
        else if (nHeavy === 3 && nH === 0 && q === 0 && nSingle === 1 && nArom === 2) contrib = 4.93;
        else if (nHeavy === 3 && nH === 0 && q === 0 && nDouble === 1 && nArom === 2) contrib = 8.39;
        else if (nHeavy === 2 && nH === 1 && q === 0 && nArom === 2) contrib = 15.79;
        else if (nHeavy === 3 && nH === 0 && q === 1 && nArom === 3) contrib = 4.1;
        else if (nHeavy === 3 && nH === 0 && q === 1 && nSingle === 1 && nArom === 2) contrib = 3.88;
        else if (nHeavy === 2 && nH === 1 && q === 1 && nArom === 2) contrib = 14.14;
      } else {
        if (nHeavy === 1) {
          if (nH === 0 && q === 0 && nTriple === 1) contrib = 23.79;
          else if (nH === 1 && q === 0 && nDouble === 1) contrib = 23.85;
          else if (nH === 2 && q === 0 && nSingle === 1) contrib = 26.02;
          else if (nH === 2 && q === 1 && nDouble === 1) contrib = 25.59;
          else if (nH === 3 && q === 1 && nSingle === 1) contrib = 27.64;
        } else if (nHeavy === 2) {
          if (nH === 0 && q === 0 && nSingle === 1 && nDouble === 1) contrib = 12.36;
          else if (nH === 0 && q === 0 && nDouble === 1 && nTriple === 1) contrib = 13.6;
          else if (nH === 1 && q === 0 && nSingle === 2) contrib = in3 ? 21.94 : 12.03;
          else if (nH === 0 && q === 1 && nSingle === 1 && nTriple === 1) contrib = 4.36;
          else if (nH === 1 && q === 1 && nSingle === 1 && nDouble === 1) contrib = 13.97;
          else if (nH === 2 && q === 1 && nSingle === 2) contrib = 16.61;
          else if (nH === 0 && q === 1 && nDouble === 2) contrib = 13.6;
        } else if (nHeavy === 3) {
          if (nH === 0 && q === 0 && nSingle === 3) contrib = in3 ? 3.01 : 3.24;
          else if (nH === 0 && q === 0 && nSingle === 1 && nDouble === 2) contrib = 11.68;
          else if (nH === 0 && q === 1 && nSingle === 2 && nDouble === 1) contrib = 3.01;
          else if (nH === 1 && q === 1 && nSingle === 3) contrib = 4.44;
        } else if (nHeavy === 4) {
          if (nH === 0 && q === 1 && nSingle === 4) contrib = 0.0;
        }
      }
      if (contrib < 0) {
        // Ertl / RDKit fallback regression for out-of-table N environments (e.g. NH3, [N-])
        contrib = Math.max(0, 30.5 - nHeavy * 8.2 + nH * 1.5);
      }
      tpsaNO += contrib;
    } else if (sym === "O") {
      let contrib = -1;
      if (atom.isAromatic || nArom >= 2) {
        if (nHeavy === 2 && nH === 0) contrib = 13.14;
      } else {
        if (nHeavy === 1 && nH === 0 && q === 0 && nDouble === 1) contrib = 17.07;
        else if (nHeavy === 1 && nH === 1 && q === 0 && nSingle === 1) contrib = 20.23;
        else if (nHeavy === 1 && nH === 0 && q === -1 && nSingle === 1) contrib = 23.06;
        else if (nHeavy === 2 && nH === 0 && q === 0 && nSingle === 2) contrib = in3 ? 12.53 : 9.23;
      }
      if (contrib < 0) {
        contrib = Math.max(0, 28.5 - nHeavy * 8.6 + nH * 1.5);
      }
      tpsaNO += contrib;
    } else if (sym === "S") {
      let contrib = 0;
      if (atom.isAromatic || nArom >= 2) {
        if (nHeavy === 2 && nH === 0 && q === 0) contrib = 28.24;
        else if (nHeavy === 3 && nH === 0 && q === 0 && nDouble === 1) contrib = 21.7;
      } else {
        if (nHeavy === 2 && nH === 0 && q === 0 && nSingle === 2) contrib = 25.3;
        else if (nHeavy === 1 && nH === 0 && q === 0 && nDouble === 1) contrib = 32.09;
        else if (nHeavy === 3 && nH === 0 && q === 0 && nSingle === 2 && nDouble === 1) contrib = 19.21;
        else if (nHeavy === 4 && nH === 0 && q === 0 && nSingle === 2 && nDouble === 2) contrib = 8.38;
        else if (nHeavy === 1 && nH === 1 && q === 0 && nSingle === 1) contrib = 38.8;
      }
      tpsaSP += contrib;
    } else if (sym === "P") {
      let contrib = 0;
      if (nHeavy === 3 && nH === 0 && q === 0 && nSingle === 3) contrib = 13.59;
      else if (nHeavy === 2 && nH === 0 && q === 0 && nSingle === 1 && nDouble === 1) contrib = 34.14;
      else if (nHeavy === 4 && nH === 0 && q === 0 && nSingle === 3 && nDouble === 1) contrib = 9.81;
      else if (nHeavy === 3 && nH === 1 && q === 0 && nSingle === 2 && nDouble === 1) contrib = 23.47;
      tpsaSP += contrib;
    }
  }

  return {
    tpsaNO,
    tpsaNOSP: tpsaNO + tpsaSP,
  };
}

const HETEROATOM_SET = new Set(["N", "O", "S", "P", "F", "Cl", "Br", "I", "Se", "As"]);

/**
 * Wildman & Crippen (J. Chem. Inf. Comput. Sci. 1999, 39, 868-873) additive atom-type cLogP.
 */
function computeWildmanCrippenLogP(graph: NormalizedAdmeGraph): number {
  const n = graph.atoms.length;
  if (n === 0) {
    // Pure H2 fallback if no heavy atoms
    return graph.formula.startsWith("H2") ? 2 * 0.123 : 0;
  }

  const adj: Array<Array<{ neighbor: NormalizedAdmeAtom; bond: NormalizedAdmeBond }>> = Array.from(
    { length: n },
    () => []
  );
  for (const b of graph.bonds) {
    adj[b.from].push({ neighbor: graph.atoms[b.to], bond: b });
    adj[b.to].push({ neighbor: graph.atoms[b.from], bond: b });
  }

  // Identify acyl/sulfonyl/phosphoryl carbons & heteroatoms for H4/amide/ester context
  const isAcylOrSulfonylCenter = new Uint8Array(n);
  for (const atom of graph.atoms) {
    if (atom.symbol === "C" || atom.symbol === "S" || atom.symbol === "P" || atom.symbol === "N") {
      for (const { neighbor, bond } of adj[atom.index]) {
        if (
          bond.order === 2 &&
          !bond.isAromatic &&
          (neighbor.symbol === "O" || neighbor.symbol === "S")
        ) {
          isAcylOrSulfonylCenter[atom.index] = 1;
        }
      }
    }
  }

  let logP = 0;

  for (const atom of graph.atoms) {
    const sym = atom.symbol;
    const neighbors = adj[atom.index];
    const nH = atom.totalHydrogens;
    const q = atom.formalCharge;

    let hasDouble = false;
    let hasTriple = false;
    let doubleCount = 0;
    let heteroNeighbors = 0;
    let aromNeighbors = 0;
    let doubleToHetero = false;
    let singleToHetero = false;
    let adjacentToAcyl = false;

    for (const { neighbor, bond } of neighbors) {
      if (!bond.isAromatic && bond.order === 2) {
        hasDouble = true;
        doubleCount++;
        if (HETEROATOM_SET.has(neighbor.symbol)) doubleToHetero = true;
      }
      if (bond.order === 3) hasTriple = true;
      if (HETEROATOM_SET.has(neighbor.symbol)) {
        heteroNeighbors++;
        if (bond.order === 1 && !bond.isAromatic) singleToHetero = true;
      }
      if (neighbor.isAromatic) aromNeighbors++;
      if (isAcylOrSulfonylCenter[neighbor.index] === 1) adjacentToAcyl = true;
    }

    if (sym === "C") {
      if (q !== 0) {
        logP += -0.54;
      } else if (atom.isAromatic) {
        if (doubleToHetero) {
          logP += -0.2783; // aromatic ring carbonyl c(=O)
        } else if (nH >= 1) {
          logP += 0.1581; // C18 unsubstituted aromatic cH
        } else {
          const aromBonds = neighbors.filter((e) => e.bond.isAromatic).length;
          if (aromBonds >= 3) {
            logP += 0.2955; // C19 bridgehead aromatic c
          } else {
            const exo = neighbors.find((e) => !e.bond.isAromatic)?.neighbor;
            if (!exo || exo.symbol === "C") {
              logP += 0.2713; // C20 c-C
            } else if (exo.symbol === "N" || exo.symbol === "O" || exo.symbol === "F") {
              logP += 0.136; // C21 c-[N,O,F]
            } else {
              logP += 0.1915; // C22 c-[Cl,Br,I,S,P]
            }
          }
        }
      } else if (hasTriple || doubleCount >= 2) {
        // sp carbon
        logP += heteroNeighbors > 0 ? -0.3301 : 0.245;
      } else if (hasDouble) {
        // sp2 aliphatic carbon
        if (doubleToHetero) {
          logP += singleToHetero || aromNeighbors > 0 ? -0.2783 : -0.0303;
        } else if (heteroNeighbors > 0) {
          logP += 0.0017;
        } else if (nH === 2) {
          logP += 0.1551;
        } else if (nH === 1) {
          logP += 0.1991;
        } else {
          logP += 0.1743;
        }
      } else {
        // sp3 aliphatic carbon
        if (aromNeighbors > 0) {
          if (heteroNeighbors > 0) {
            logP += -0.0516;
          } else {
            logP += atom.heavyDegree <= 2 ? 0.0845 : -0.1444;
          }
        } else if (adjacentToAcyl && heteroNeighbors === 0 && atom.heavyDegree <= 2) {
          logP += 0.026; // alpha-carbonyl alkyl C
        } else if (heteroNeighbors === 0) {
          logP += atom.heavyDegree <= 2 ? 0.1441 : 0.0;
        } else if (heteroNeighbors === 1 && atom.heavyDegree <= 2) {
          logP += -0.2035;
        } else {
          logP += -0.2051;
        }
      }

      // Hydrogen contributions on Carbon
      if (nH > 0) {
        const hContrib = hasTriple ? 0.2142 : 0.123;
        logP += nH * hContrib;
      }
    } else if (sym === "N") {
      if (q > 0) {
        const isNitro =
          neighbors.some((e) => e.neighbor.symbol === "O" && e.bond.order === 2) &&
          neighbors.some((e) => e.neighbor.symbol === "O" && e.neighbor.formalCharge < 0);
        if (isNitro) {
          logP += -0.3396;
        } else if (atom.isAromatic) {
          logP += -1.154;
        } else {
          logP += -1.653;
        }
      } else if (q < 0) {
        logP += -1.2;
      } else if (atom.isAromatic) {
        if (nH === 0 && atom.heavyDegree === 2) {
          logP += -0.3239; // N11 pyridine n
        } else if (nH >= 1) {
          logP += -0.5456; // pyrrole [nH]
        } else {
          logP += -0.4458; // substituted / bridgehead aromatic n
        }
      } else if (hasTriple) {
        logP += 0.0933; // N8 nitrile
      } else if (doubleCount >= 2) {
        logP += -0.3396; // pentavalent nitro -N(=O)=O
      } else if (hasDouble) {
        logP += nH >= 1 ? -0.0958 : 0.1836; // imine
      } else if (adjacentToAcyl) {
        if (nH >= 2) logP += -1.019;
        else if (nH === 1) logP += -0.7096;
        else logP += -0.5224;
      } else if (aromNeighbors > 0) {
        if (nH >= 2) logP += -0.7011;
        else if (nH === 1) logP += -0.4195;
        else logP += -0.195;
      } else {
        if (nH >= 2) logP += -1.019;
        else if (nH === 1) logP += -0.7096;
        else logP += -0.3187;
      }

      if (nH > 0) {
        logP += nH * 0.2142; // H3 amine/amide H
      }
    } else if (sym === "O") {
      if (atom.isAromatic) {
        logP += 0.1552; // O1 furan o
      } else if (q < 0) {
        const bondedToCationicN = neighbors.some(
          (e) => e.neighbor.symbol === "N" && e.neighbor.formalCharge > 0
        );
        logP += bondedToCationicN ? 0.345 : -1.189;
      } else if (q > 0) {
        logP += -1.0;
      } else if (nH >= 1) {
        if (adjacentToAcyl) {
          logP += -0.1526 + nH * 0.298; // O6 + H4 acidic OH
        } else {
          const onSp2OrArom = neighbors.some(
            ({ neighbor }) =>
              neighbor.isAromatic ||
              adj[neighbor.index].some((eb) => !eb.bond.isAromatic && eb.bond.order === 2)
          );
          logP += (onSp2OrArom ? 0.1188 : -0.2893) + nH * -0.2677; // O2 + H2
        }
      } else if (hasDouble) {
        const partner = neighbors[0]?.neighbor;
        if (partner && partner.symbol === "S") {
          logP += -0.435; // O12 sulfonyl =O
        } else if (partner && (partner.symbol === "N" || partner.symbol === "P")) {
          logP += 0.1788; // nitro / phosphoryl =O
        } else {
          logP += -0.1591; // carbonyl =O
        }
      } else {
        // Ether / Ester -O-
        const hasSp2OrAromNeighbor = neighbors.some(
          ({ neighbor }) =>
            neighbor.isAromatic || isAcylOrSulfonylCenter[neighbor.index] === 1
        );
        logP += hasSp2OrAromNeighbor ? 0.1129 : -0.0684;
      }
    } else if (sym === "F") {
      logP += q === 0 ? 0.4202 : -1.5;
    } else if (sym === "Cl") {
      logP += q === 0 ? 0.6895 : -1.5;
    } else if (sym === "Br") {
      logP += q === 0 ? 0.8456 : -1.5;
    } else if (sym === "I") {
      logP += q === 0 ? 0.8857 : -1.5;
    } else if (sym === "S") {
      if (q !== 0) {
        logP += -0.7946;
      } else if (atom.isAromatic) {
        logP += 0.6237;
      } else if (isAcylOrSulfonylCenter[atom.index] === 1) {
        logP += -0.0024;
      } else {
        logP += 0.6482;
      }
      if (nH > 0) {
        logP += nH * 0.32;
      }
    } else if (sym === "P") {
      logP += 0.8612 + nH * 0.123;
    } else if (sym === "B") {
      logP += 0.16 + nH * 0.123;
    } else if (sym === "Si") {
      logP += 0.68 + nH * 0.123;
    } else {
      logP += q !== 0 ? -1.0 : 0.1;
    }
  }

  return logP;
}

function detectStructuralAlerts(graph: NormalizedAdmeGraph): string[] {
  const alerts = new Set<string>();
  const n = graph.atoms.length;
  const adj: Array<Array<{ neighbor: NormalizedAdmeAtom; bond: NormalizedAdmeBond }>> = Array.from(
    { length: n },
    () => []
  );
  for (const b of graph.bonds) {
    adj[b.from].push({ neighbor: graph.atoms[b.to], bond: b });
    adj[b.to].push({ neighbor: graph.atoms[b.from], bond: b });
  }

  const toxicMetals = new Set(["Hg", "Pb", "As", "Cd", "Tl"]);
  const halogens = new Set(["F", "Cl", "Br", "I"]);

  for (const atom of graph.atoms) {
    if (toxicMetals.has(atom.symbol)) {
      alerts.add("heavy_toxic_element");
    }
    if ((atom.symbol === "O" || atom.symbol === "N") && atom.inThreeMemberedRing) {
      alerts.add("epoxide_aziridine");
    }
    if (atom.symbol === "S" && atom.heavyDegree === 1 && atom.totalHydrogens >= 1 && atom.formalCharge === 0) {
      alerts.add("free_thiol");
    }

    const nbrs = adj[atom.index];

    if (atom.symbol === "C" && !atom.isAromatic) {
      const hasCarbonylO = nbrs.some(
        (e) => e.bond.order === 2 && (e.neighbor.symbol === "O" || e.neighbor.symbol === "S")
      );
      if (hasCarbonylO) {
        if (nbrs.some((e) => e.bond.order === 1 && halogens.has(e.neighbor.symbol))) {
          alerts.add("acyl_halide");
        }
        if (atom.totalHydrogens >= 1 && !nbrs.some((e) => e.bond.order === 1 && (e.neighbor.symbol === "O" || e.neighbor.symbol === "N"))) {
          alerts.add("aldehyde");
        }
      }

      // Isocyanate / isothiocyanate: -N=C=O / -N=C=S
      const hasDoubleN = nbrs.some((e) => e.bond.order === 2 && e.neighbor.symbol === "N");
      if (hasCarbonylO && hasDoubleN) {
        alerts.add("isocyanate_isothiocyanate");
      }

      // Reactive aliphatic alkyl Br / I (sp3 carbon singly bonded to Br or I with <= 1 halogen on that C)
      const hasDoubleOrTriple = nbrs.some((e) => e.bond.order > 1 || e.bond.isAromatic);
      if (!hasDoubleOrTriple) {
        const attachedHalogens = nbrs.filter((e) => halogens.has(e.neighbor.symbol));
        if (
          attachedHalogens.length === 1 &&
          (attachedHalogens[0].neighbor.symbol === "Br" || attachedHalogens[0].neighbor.symbol === "I")
        ) {
          alerts.add("reactive_alkyl_halide");
        }
      }

      // Unhindered terminal Michael acceptor: CH2=CH-C(=O) or CH2=CH-S(=O)2
      if (atom.totalHydrogens === 2) {
        const doubleC = nbrs.find(
          (e) => !e.bond.isAromatic && e.bond.order === 2 && e.neighbor.symbol === "C"
        );
        if (doubleC) {
          const betaNbrs = adj[doubleC.neighbor.index];
          const ewg = betaNbrs.some(({ neighbor, bond }) => {
            if (bond.order !== 1) return false;
            if (neighbor.symbol === "C" || neighbor.symbol === "S") {
              return adj[neighbor.index].some(
                (eb) => eb.bond.order === 2 && eb.neighbor.symbol === "O"
              );
            }
            return false;
          });
          if (ewg) {
            alerts.add("michael_acceptor");
          }
        }
      }
    }

    if (atom.symbol === "S") {
      const oxoCount = nbrs.filter((e) => e.bond.order === 2 && e.neighbor.symbol === "O").length;
      if (oxoCount >= 1 && nbrs.some((e) => e.bond.order === 1 && halogens.has(e.neighbor.symbol))) {
        alerts.add("sulfonyl_halide");
      }
    }

    if (atom.symbol === "N" && !atom.isAromatic) {
      const doubleO = nbrs.filter((e) => e.bond.order === 2 && e.neighbor.symbol === "O").length;
      const singleAnionO = nbrs.filter(
        (e) => e.bond.order === 1 && e.neighbor.symbol === "O" && e.neighbor.formalCharge < 0
      ).length;
      if ((doubleO >= 1 && singleAnionO >= 1) || doubleO >= 2) {
        alerts.add("nitro_group");
      } else if (doubleO === 1 && atom.heavyDegree === 2 && atom.formalCharge === 0) {
        alerts.add("nitroso_group");
      }
    }
  }

  for (const b of graph.bonds) {
    const u = graph.atoms[b.from];
    const v = graph.atoms[b.to];
    if (!b.isAromatic && b.order === 1 && u.symbol === "O" && v.symbol === "O") {
      alerts.add("peroxide");
    }
    if (!b.inRing && !b.isAromatic && u.symbol === "N" && v.symbol === "N") {
      if (b.order === 2) {
        alerts.add("azo_group");
      } else if (b.order === 1 && u.totalHydrogens + v.totalHydrogens >= 1) {
        alerts.add("hydrazine");
      }
    }
  }

  return Array.from(alerts).sort();
}

interface BickertonAdsParams {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  dMax: number;
  weight: number;
}

/**
 * Published Bickerton, Paolini, Besnard, Muresan & Hopkins (Nature Chemistry 2012, 4, 90-98)
 * Asymmetric Double-Sigmoidal (ADS) parameters and QED_{w,mo} maximum-information weights.
 */
const BICKERTON_ADS: Readonly<Record<keyof QedDesirabilityComponents, BickertonAdsParams>> = {
  mw: {
    a: 2.817065973,
    b: 392.5754953,
    c: 290.7489764,
    d: 2.419764353,
    e: 49.22325677,
    f: 65.37051707,
    dMax: 104.9805561,
    weight: 0.66,
  },
  cLogP: {
    a: 3.172690585,
    b: 137.8624751,
    c: 2.534937431,
    d: 4.581497897,
    e: 0.822739154,
    f: 0.576295591,
    dMax: 131.3186604,
    weight: 0.46,
  },
  hba: {
    a: 2.948620388,
    b: 160.4605972,
    c: 3.615294657,
    d: 4.435986202,
    e: 0.290141953,
    f: 1.300669958,
    dMax: 148.7763046,
    weight: 0.05,
  },
  hbd: {
    a: 1.618662227,
    b: 1010.051101,
    c: 0.985094388,
    d: 0.000001,
    e: 0.713820843,
    f: 0.920922555,
    dMax: 258.1632616,
    weight: 0.61,
  },
  tpsa: {
    a: 1.876861559,
    b: 125.2232657,
    c: 62.90773554,
    d: 87.83366614,
    e: 12.01999824,
    f: 28.51324732,
    dMax: 104.5686167,
    weight: 0.06,
  },
  rotatableBonds: {
    a: 0.01,
    b: 272.4121427,
    c: 2.55837997,
    d: 1.565547684,
    e: 1.271567166,
    f: 2.758063707,
    dMax: 105.4420403,
    weight: 0.65,
  },
  aromaticRings: {
    a: 3.21778897,
    b: 957.7374108,
    c: 2.274627939,
    d: 0.000001,
    e: 1.317690384,
    f: 0.375760881,
    dMax: 312.337261,
    weight: 0.48,
  },
  structuralAlerts: {
    a: 0.01,
    b: 1199.094025,
    c: -0.09002883,
    d: 0.000001,
    e: 0.185904477,
    f: 0.875193782,
    dMax: 417.725314,
    weight: 0.95,
  },
};

function evaluateAds(x: number, p: BickertonAdsParams): number {
  const arg1 = -(x - p.c + p.d / 2) / p.e;
  const arg2 = -(x - p.c - p.d / 2) / p.f;
  const sig1 = arg1 > 500 ? 0 : arg1 < -500 ? 1 : 1 / (1 + Math.exp(arg1));
  const sig2 = arg2 > 500 ? 0 : arg2 < -500 ? 1 : 1 / (1 + Math.exp(arg2));
  const raw = (p.a + p.b * sig1 * (1 - sig2)) / p.dMax;
  return Math.min(1, Math.max(1e-6, raw));
}

function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function evaluateNormalizedGraph(
  graph: NormalizedAdmeGraph,
  options?: AdmeEvaluationOptions
): AdmeProfile {
  const n = graph.atoms.length;
  const adj: Array<Array<{ neighbor: NormalizedAdmeAtom; bond: NormalizedAdmeBond }>> = Array.from(
    { length: n },
    () => []
  );
  for (const b of graph.bonds) {
    adj[b.from].push({ neighbor: graph.atoms[b.to], bond: b });
    adj[b.to].push({ neighbor: graph.atoms[b.from], bond: b });
  }

  let heteroAtomCount = 0;
  let totalCarbons = 0;
  let sp3Carbons = 0;
  let lipinskiHbd = 0; // Sum of OH and NH hydrogens
  let lipinskiHba = 0; // Sum of N and O atoms
  let donorAtomCount = 0;
  let acceptorAtomCount = 0;

  for (const atom of graph.atoms) {
    if (atom.symbol !== "C" && atom.symbol !== "H") {
      heteroAtomCount++;
    }

    if (atom.symbol === "C") {
      totalCarbons++;
      const hasMultipleOrArom =
        atom.isAromatic ||
        adj[atom.index].some((e) => e.bond.isAromatic || e.bond.order > 1);
      if (!hasMultipleOrArom && atom.formalCharge === 0) {
        sp3Carbons++;
      }
    }

    if (atom.symbol === "N" || atom.symbol === "O") {
      lipinskiHba++;
      if (atom.totalHydrogens > 0) {
        lipinskiHbd += atom.totalHydrogens;
        if (atom.formalCharge >= 0) {
          donorAtomCount++;
        }
      }

      // Lone-pair H-bond acceptor check
      if (atom.symbol === "O") {
        if (atom.formalCharge <= 0) {
          acceptorAtomCount++;
        }
      } else {
        // Nitrogen acceptor: uncharged/anionic, non-pentavalent, non-pyrrole, non-amide/sulfonamide
        const bondOrderSum =
          atom.totalHydrogens +
          adj[atom.index].reduce((s, e) => s + (e.bond.isAromatic ? 1.5 : e.bond.order), 0);
        const isPyrroleLike =
          atom.isAromatic && (atom.totalHydrogens > 0 || atom.heavyDegree >= 3);
        const isAmideOrSulfonamide =
          !atom.isAromatic &&
          adj[atom.index].some(({ neighbor, bond }) => {
            if (bond.order !== 1) return false;
            if (neighbor.symbol !== "C" && neighbor.symbol !== "S") return false;
            return adj[neighbor.index].some(
              (eb) =>
                !eb.bond.isAromatic &&
                eb.bond.order === 2 &&
                (eb.neighbor.symbol === "O" || eb.neighbor.symbol === "S")
            );
          });

        if (
          atom.formalCharge <= 0 &&
          bondOrderSum <= 3.5 &&
          !isPyrroleLike &&
          !isAmideOrSulfonamide
        ) {
          acceptorAtomCount++;
        }
      }
    }
  }

  const rotatableBonds = graph.bonds.filter((b) => b.isRotatable).length;
  const { tpsaNO, tpsaNOSP } = computeErtlTpsa(graph);
  const tpsaPrimary = options?.includeSulfurPhosphorusInTpsa ? tpsaNOSP : tpsaNO;
  const cLogPRaw = computeWildmanCrippenLogP(graph);
  const structuralAlerts = detectStructuralAlerts(graph);

  // Bickerton QED desirability components (using standard N+O PSA and pharmacophore HBA/HBD)
  const qedComponentsRaw: QedDesirabilityComponents = {
    mw: evaluateAds(graph.mw, BICKERTON_ADS.mw),
    cLogP: evaluateAds(cLogPRaw, BICKERTON_ADS.cLogP),
    hba: evaluateAds(acceptorAtomCount, BICKERTON_ADS.hba),
    hbd: evaluateAds(donorAtomCount, BICKERTON_ADS.hbd),
    tpsa: evaluateAds(tpsaNO, BICKERTON_ADS.tpsa),
    rotatableBonds: evaluateAds(rotatableBonds, BICKERTON_ADS.rotatableBonds),
    aromaticRings: evaluateAds(graph.aromaticRingCount, BICKERTON_ADS.aromaticRings),
    structuralAlerts: evaluateAds(structuralAlerts.length, BICKERTON_ADS.structuralAlerts),
  };

  let weightedLogSum = 0;
  let weightSum = 0;
  let unweightedLogSum = 0;
  const componentKeys = Object.keys(BICKERTON_ADS) as Array<keyof QedDesirabilityComponents>;
  for (const key of componentKeys) {
    const dVal = qedComponentsRaw[key];
    const w = BICKERTON_ADS[key].weight;
    weightedLogSum += w * Math.log(dVal);
    weightSum += w;
    unweightedLogSum += Math.log(dVal);
  }

  const qedWeighted = Math.min(1, Math.max(0, Math.exp(weightedLogSum / weightSum)));
  const qedUnweighted = Math.min(
    1,
    Math.max(0, Math.exp(unweightedLogSum / componentKeys.length))
  );

  const mwRounded = roundTo(graph.mw, 4);
  const exactMassRounded = roundTo(graph.exactMass, 6);
  const tpsaRounded = roundTo(tpsaPrimary, 2);
  const tpsaWithSPRounded = roundTo(tpsaNOSP, 2);
  const cLogPRounded = roundTo(cLogPRaw, 4);

  // Lipinski Rule of Five
  const lipinskiViolations: string[] = [];
  if (mwRounded > 500) lipinskiViolations.push("MW > 500");
  if (cLogPRounded > 5) lipinskiViolations.push("cLogP > 5");
  if (lipinskiHbd > 5) lipinskiViolations.push("HBD > 5");
  if (lipinskiHba > 10) lipinskiViolations.push("HBA > 10");

  // Veber Oral Bioavailability Rules
  const veberViolations: string[] = [];
  if (rotatableBonds > 10) veberViolations.push("RotatableBonds > 10");
  if (tpsaRounded > 140) veberViolations.push("TPSA > 140");

  const qedRounded = roundTo(qedWeighted, 4);
  const qedClass: "attractive" | "moderate" | "unattractive" =
    qedRounded >= 0.67 ? "attractive" : qedRounded >= 0.49 ? "moderate" : "unattractive";

  return {
    formula: graph.formula,
    mw: mwRounded,
    exactMass: exactMassRounded,
    heavyAtomCount: n,
    heteroAtomCount,
    ringCount: graph.ringCount,
    aromaticRingCount: graph.aromaticRingCount,
    fractionCsp3: totalCarbons > 0 ? roundTo(sp3Carbons / totalCarbons, 4) : 0,
    hbd: lipinskiHbd,
    hba: lipinskiHba,
    donorAtomCount,
    acceptorAtomCount,
    rotatableBonds,
    tpsa: tpsaRounded,
    tpsaWithSP: tpsaWithSPRounded,
    cLogP: cLogPRounded,
    qed: qedRounded,
    qedUnweighted: roundTo(qedUnweighted, 4),
    qedComponents: {
      mw: roundTo(qedComponentsRaw.mw, 4),
      cLogP: roundTo(qedComponentsRaw.cLogP, 4),
      hba: roundTo(qedComponentsRaw.hba, 4),
      hbd: roundTo(qedComponentsRaw.hbd, 4),
      tpsa: roundTo(qedComponentsRaw.tpsa, 4),
      rotatableBonds: roundTo(qedComponentsRaw.rotatableBonds, 4),
      aromaticRings: roundTo(qedComponentsRaw.aromaticRings, 4),
      structuralAlerts: roundTo(qedComponentsRaw.structuralAlerts, 4),
    },
    qedClass,
    structuralAlerts,
    lipinski: {
      passes: lipinskiViolations.length <= 1,
      strictPasses: lipinskiViolations.length === 0,
      violations: lipinskiViolations.length,
      violatedCriteria: lipinskiViolations,
    },
    veber: {
      passes: veberViolations.length === 0,
      violations: veberViolations.length,
      violatedCriteria: veberViolations,
    },
  };
}

/**
 * Evaluates medicinal-chemistry ADME descriptors, Lipinski Ro5, Veber rules, Ertl TPSA,
 * Wildman-Crippen cLogP, and Bickerton QED (0..1) from a SMILES string.
 */
export function evaluateAdmeFromSmiles(
  smiles: string,
  options?: AdmeEvaluationOptions
): AdmeProfile {
  const graph = parseSmilesToAdmeGraph(smiles, options);
  return evaluateNormalizedGraph(graph, options);
}

/**
 * Evaluates medicinal-chemistry ADME descriptors, Lipinski Ro5, Veber rules, Ertl TPSA,
 * Wildman-Crippen cLogP, and Bickerton QED (0..1) from a pre-parsed molecular graph.
 */
export function evaluateAdmeFromGraph(
  graph: AdmeMolecularGraphInput,
  options?: AdmeEvaluationOptions
): AdmeProfile {
  const normalized = normalizeMolecularGraph(graph, options);
  return evaluateNormalizedGraph(normalized, options);
}

/**
 * Unified ADME evaluator accepting either a SMILES string or a molecular graph object.
 */
export function evaluateAdme(
  input: string | AdmeMolecularGraphInput,
  options?: AdmeEvaluationOptions
): AdmeProfile {
  if (typeof input === "string") {
    return evaluateAdmeFromSmiles(input, options);
  }
  return evaluateAdmeFromGraph(input, options);
}
