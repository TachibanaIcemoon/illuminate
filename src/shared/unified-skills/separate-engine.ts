/**
 * Phase 5 (`Separate` / `/separate`): Molecular Polarity, Clean-Room TLC Computer Vision,
 * Snyder Eluent Translation (with Applicability Domain & Uncertainty Bounds), and
 * Still Flash Column Chromatography Planning Engine.
 *
 * LICENSE & PROVENANCE NOTICE:
 * - 100% clean-room first-principles implementation. Zero code from `boxuan-zhao/TLC2.0` (unlicensed).
 * - Cheminformatics principles: OpenSMILES specification, Ertl et al. (2000) TPSA fragment model,
 *   Wildman & Crippen (1999) atomic LogP model (RDKit BSD-3-Clause literature constants).
 * - Chromatography physics: Snyder (1968) solvent-strength parameter epsilon^0 & Still, Kahn & Mitra
 *   (1978, J. Org. Chem. 43, 2923) rapid flash column chromatography guidelines
 *   (`Discovery_of_column_chromatography`, Apache-2.0 conceptual principles).
 */

import type {
  ColumnChromatographyPlan,
  ColumnGradientStep,
  EluentRecommendation,
  SeparationCompoundInput,
  SeparationOutcomeFeedback,
  SeparationPlanPayload,
  TlcPlateAnalysis,
  TlcSpotMeasurement,
} from "./types.js";

export interface ParsedSmilesProperties {
  smiles: string;
  valid: boolean;
  formula: string;
  molecularWeight: number;
  exactMass: number;
  heavyAtomCount: number;
  hbd: number;
  hba: number;
  tpsa: number;
  estimatedLogP: number;
  polarityIndex: number;
  functionalGroups: string[];
  hasBasicAmine: boolean;
  hasCarboxylicAcid: boolean;
}

export interface RawRgbaImageInput {
  width: number;
  height: number;
  rgba: Uint8ClampedArray | number[];
}

export interface CalibrationTlcSpotSpec {
  laneIndex: number;
  laneLabel: string;
  xNorm: number;
  rf: number;
  radiusNorm?: number;
  darkness?: number;
}

export interface SeparationPresetSystem {
  id: string;
  label: string;
  badge: string;
  title: string;
  crudeMassMg: number;
  defaultTlcEluentSystem: string;
  defaultTlcEluentRatio: string;
  compounds: Array<Pick<SeparationCompoundInput, "id" | "name" | "role" | "smiles">>;
  calibrationSpots: CalibrationTlcSpotSpec[];
}

export const SEPARATION_PRESET_SYSTEMS: readonly SeparationPresetSystem[] = [
  {
    id: "hmf_dff_oxidation_workup",
    label: "HMF → DFF 选择性氧化粗产物分离",
    badge: "呋喃醛氧化体系",
    title: "HMF 有氧氧化制备 2,5-甲酰基呋喃 (DFF) 柱层析纯化方案",
    crudeMassMg: 320,
    defaultTlcEluentSystem: "Hexane / EtOAc",
    defaultTlcEluentRatio: "2 : 1 (33% EtOAc)",
    compounds: [
      {
        id: "cmp-dff",
        name: "DFF (2,5-二甲酰基呋喃 · 目标产物)",
        role: "product",
        smiles: "O=CC1=CC=C(C=O)O1",
      },
      {
        id: "cmp-hmf",
        name: "HMF (5-羟甲基糠醛 · 残余底物)",
        role: "substrate",
        smiles: "OCC1=CC=C(C=O)O1",
      },
      {
        id: "cmp-ffca",
        name: "FFCA (5-甲酰基-2-呋喃甲酸 · 过氧化副产物)",
        role: "byproduct",
        smiles: "O=CC1=CC=C(C(=O)O)O1",
      },
    ],
    calibrationSpots: [
      { laneIndex: 1, laneLabel: "Lane 1 (HMF 对照)", xNorm: 0.25, rf: 0.27, radiusNorm: 0.032, darkness: 0.72 },
      { laneIndex: 2, laneLabel: "Lane 2 (反应粗品)", xNorm: 0.5, rf: 0.56, radiusNorm: 0.036, darkness: 0.85 },
      { laneIndex: 2, laneLabel: "Lane 2 (反应粗品)", xNorm: 0.5, rf: 0.27, radiusNorm: 0.028, darkness: 0.58 },
      { laneIndex: 2, laneLabel: "Lane 2 (反应粗品)", xNorm: 0.5, rf: 0.09, radiusNorm: 0.026, darkness: 0.52 },
      { laneIndex: 3, laneLabel: "Lane 3 (DFF 对照)", xNorm: 0.75, rf: 0.56, radiusNorm: 0.033, darkness: 0.78 },
    ],
  },
  {
    id: "benzophenone_photoreduction_workup",
    label: "二苯甲酮光还原粗产物分离",
    badge: "芳香酮光化学体系",
    title: "二苯甲酮光还原制备二苯甲醇 (Benzhydrol) 柱层析纯化方案",
    crudeMassMg: 250,
    defaultTlcEluentSystem: "Hexane / EtOAc",
    defaultTlcEluentRatio: "5 : 1 (17% EtOAc)",
    compounds: [
      {
        id: "cmp-bh",
        name: "二苯甲醇 (Benzhydrol · 目标产物)",
        role: "product",
        smiles: "OC(c1ccccc1)c2ccccc2",
      },
      {
        id: "cmp-bp",
        name: "二苯甲酮 (Benzophenone · 残余底物)",
        role: "substrate",
        smiles: "O=C(c1ccccc1)c2ccccc2",
      },
      {
        id: "cmp-pinacol",
        name: "苯频哪醇 (Benzopinacol · 偶联副产物)",
        role: "byproduct",
        smiles: "OC(c1ccccc1)(c2ccccc2)C(O)(c3ccccc3)c4ccccc4",
      },
    ],
    calibrationSpots: [
      { laneIndex: 1, laneLabel: "Lane 1 (底物 BP)", xNorm: 0.25, rf: 0.54, radiusNorm: 0.032, darkness: 0.8 },
      { laneIndex: 2, laneLabel: "Lane 2 (光反应粗品)", xNorm: 0.5, rf: 0.54, radiusNorm: 0.027, darkness: 0.55 },
      { laneIndex: 2, laneLabel: "Lane 2 (光反应粗品)", xNorm: 0.5, rf: 0.31, radiusNorm: 0.036, darkness: 0.84 },
      { laneIndex: 2, laneLabel: "Lane 2 (光反应粗品)", xNorm: 0.5, rf: 0.19, radiusNorm: 0.028, darkness: 0.6 },
      { laneIndex: 3, laneLabel: "Lane 3 (产物 BH)", xNorm: 0.75, rf: 0.31, radiusNorm: 0.033, darkness: 0.78 },
    ],
  },
  {
    id: "buchwald_aryl_amine_workup",
    label: "Buchwald 芳基吗啉偶联纯化",
    badge: "碱性芳胺体系",
    title: "4-吗啉基苯甲醚交叉偶联粗产物防拖尾纯化方案",
    crudeMassMg: 400,
    defaultTlcEluentSystem: "Hexane / EtOAc",
    defaultTlcEluentRatio: "4 : 1 (20% EtOAc)",
    compounds: [
      {
        id: "cmp-arylamine",
        name: "4-吗啉基苯甲醚 (目标产物)",
        role: "product",
        smiles: "COc1ccc(N2CCOCC2)cc1",
      },
      {
        id: "cmp-arylbr",
        name: "4-溴苯甲醚 (残余底物)",
        role: "substrate",
        smiles: "COc1ccc(Br)cc1",
      },
      {
        id: "cmp-morph",
        name: "吗啉 (过量脂肪胺)",
        role: "impurity",
        smiles: "C1COCCN1",
      },
    ],
    calibrationSpots: [
      { laneIndex: 1, laneLabel: "Lane 1 (4-Br-Anisole)", xNorm: 0.25, rf: 0.68, radiusNorm: 0.032, darkness: 0.76 },
      { laneIndex: 2, laneLabel: "Lane 2 (偶联粗品)", xNorm: 0.5, rf: 0.68, radiusNorm: 0.026, darkness: 0.52 },
      { laneIndex: 2, laneLabel: "Lane 2 (偶联粗品)", xNorm: 0.5, rf: 0.33, radiusNorm: 0.037, darkness: 0.86 },
      { laneIndex: 2, laneLabel: "Lane 2 (偶联粗品)", xNorm: 0.5, rf: 0.06, radiusNorm: 0.03, darkness: 0.58 },
      { laneIndex: 3, laneLabel: "Lane 3 (偶联产物)", xNorm: 0.75, rf: 0.33, radiusNorm: 0.034, darkness: 0.8 },
    ],
  },
];

// ============================================================================
// 1. Pure-TypeScript SMILES Graph Parser & Molecular Polarity Engine
// ============================================================================

interface AtomicConstant {
  readonly avgMass: number;
  readonly exactMass: number;
  readonly valences: readonly number[];
}

const ATOMIC_TABLE: Readonly<Record<string, AtomicConstant>> = {
  H: { avgMass: 1.00794, exactMass: 1.007825, valences: [1] },
  B: { avgMass: 10.811, exactMass: 11.009305, valences: [3] },
  C: { avgMass: 12.0107, exactMass: 12.0, valences: [4] },
  N: { avgMass: 14.0067, exactMass: 14.003074, valences: [3, 5] },
  O: { avgMass: 15.9994, exactMass: 15.994915, valences: [2] },
  F: { avgMass: 18.9984, exactMass: 18.998403, valences: [1] },
  Si: { avgMass: 28.0855, exactMass: 27.976927, valences: [4] },
  P: { avgMass: 30.9738, exactMass: 30.973762, valences: [3, 5] },
  S: { avgMass: 32.065, exactMass: 31.972071, valences: [2, 4, 6] },
  Cl: { avgMass: 35.453, exactMass: 34.968853, valences: [1] },
  Br: { avgMass: 79.904, exactMass: 78.918338, valences: [1] },
  I: { avgMass: 126.9045, exactMass: 126.904473, valences: [1] },
  Na: { avgMass: 22.9898, exactMass: 22.98977, valences: [1] },
  K: { avgMass: 39.0983, exactMass: 38.963707, valences: [1] },
  Cu: { avgMass: 63.546, exactMass: 62.929598, valences: [1, 2] },
  Fe: { avgMass: 55.845, exactMass: 55.934937, valences: [2, 3] },
  Pd: { avgMass: 106.42, exactMass: 105.903486, valences: [2, 4] },
};

interface SmilesBondEdge {
  to: number;
  order: 1 | 1.5 | 2 | 3;
}

interface SmilesAtomNode {
  index: number;
  element: string;
  aromatic: boolean;
  charge: number;
  explicitH: number | null;
  implicitH: number;
  totalH: number;
  inRing: boolean;
  inFiveRing: boolean;
  bonds: SmilesBondEdge[];
}

function parseBracketAtom(
  content: string,
): { element: string; aromatic: boolean; charge: number; explicitH: number } | null {
  // Strip leading isotope digits if any, e.g. [13CH3], [NH3+], [nH], [O-], [C@@H]
  const stripped = content.replace(/^\d+/, "");
  const elemMatch = stripped.match(/^([A-Z][a-z]?|[bcnops])/);
  if (!elemMatch) return null;
  const rawSym = elemMatch[1];
  const aromatic = rawSym === rawSym.toLowerCase();
  const element = aromatic ? rawSym.toUpperCase() : rawSym;

  let rest = stripped.slice(rawSym.length);
  // Remove stereochemistry @ or @@
  rest = rest.replace(/@+/g, "");

  let explicitH = 0;
  const hMatch = rest.match(/H(\d*)/);
  if (hMatch) {
    explicitH = hMatch[1] ? Number(hMatch[1]) : 1;
    rest = rest.replace(/H\d*/, "");
  }

  let charge = 0;
  const plusNum = rest.match(/\+(\d+)/);
  const minusNum = rest.match(/-(\d+)/);
  if (plusNum) {
    charge = Number(plusNum[1]);
  } else if (minusNum) {
    charge = -Number(minusNum[1]);
  } else {
    for (const ch of rest) {
      if (ch === "+") charge += 1;
      if (ch === "-") charge -= 1;
    }
  }

  return { element, aromatic, charge, explicitH };
}

function parseSmilesGraph(rawSmiles: string): SmilesAtomNode[] | null {
  const s = rawSmiles.trim();
  if (!s) return null;

  const atoms: SmilesAtomNode[] = [];
  const branchStack: number[] = [];
  const openRings = new Map<number, { atomIdx: number; pendingBond: 1 | 1.5 | 2 | 3 | null }>();

  let currentAtomIdx: number | null = null;
  let pendingBond: 1 | 1.5 | 2 | 3 | null = null;
  let disconnected = false;

  const addBond = (a: number, b: number, explicitOrder: 1 | 1.5 | 2 | 3 | null): void => {
    if (a === b) return;
    if (atoms[a].bonds.some((edge) => edge.to === b)) return;
    const order: 1 | 1.5 | 2 | 3 =
      explicitOrder !== null
        ? explicitOrder
        : atoms[a].aromatic && atoms[b].aromatic
          ? 1.5
          : 1;
    atoms[a].bonds.push({ to: b, order });
    atoms[b].bonds.push({ to: a, order });
  };

  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === " " || ch === "\t") {
      break; // Ignore trailing name comments after whitespace
    }
    if (ch === ".") {
      disconnected = true;
      currentAtomIdx = null;
      pendingBond = null;
      i += 1;
      continue;
    }
    if (ch === "(") {
      if (currentAtomIdx !== null) {
        branchStack.push(currentAtomIdx);
      }
      i += 1;
      continue;
    }
    if (ch === ")") {
      currentAtomIdx = branchStack.pop() ?? currentAtomIdx;
      pendingBond = null;
      i += 1;
      continue;
    }
    if (ch === "-") {
      pendingBond = 1;
      i += 1;
      continue;
    }
    if (ch === "=") {
      pendingBond = 2;
      i += 1;
      continue;
    }
    if (ch === "#") {
      pendingBond = 3;
      i += 1;
      continue;
    }
    if (ch === ":") {
      pendingBond = 1.5;
      i += 1;
      continue;
    }
    if (ch === "/" || ch === "\\") {
      // Cis/trans directional single bond
      pendingBond = 1;
      i += 1;
      continue;
    }

    // Ring closure digits or %dd
    if ((ch >= "0" && ch <= "9") || ch === "%") {
      let ringId = 0;
      if (ch === "%") {
        const digits = s.slice(i + 1, i + 3);
        if (!/^\d{2}$/.test(digits)) return null;
        ringId = Number(digits);
        i += 3;
      } else {
        ringId = Number(ch);
        i += 1;
      }
      if (currentAtomIdx === null) return null;
      const existing = openRings.get(ringId);
      if (!existing) {
        openRings.set(ringId, { atomIdx: currentAtomIdx, pendingBond });
      } else {
        openRings.delete(ringId);
        addBond(existing.atomIdx, currentAtomIdx, pendingBond ?? existing.pendingBond);
      }
      pendingBond = null;
      continue;
    }

    // Bracket atom [...]
    if (ch === "[") {
      const closeIdx = s.indexOf("]", i + 1);
      if (closeIdx < 0) return null;
      const parsed = parseBracketAtom(s.slice(i + 1, closeIdx));
      if (!parsed) return null;
      const newIdx = atoms.length;
      atoms.push({
        index: newIdx,
        element: parsed.element,
        aromatic: parsed.aromatic,
        charge: parsed.charge,
        explicitH: parsed.explicitH,
        implicitH: 0,
        totalH: parsed.explicitH,
        inRing: false,
        inFiveRing: false,
        bonds: [],
      });
      if (currentAtomIdx !== null && !disconnected) {
        addBond(currentAtomIdx, newIdx, pendingBond);
      }
      disconnected = false;
      pendingBond = null;
      currentAtomIdx = newIdx;
      i = closeIdx + 1;
      continue;
    }

    // Two-letter organic subset Cl, Br
    const twoChar = s.slice(i, i + 2);
    if (twoChar === "Cl" || twoChar === "Br") {
      const newIdx = atoms.length;
      atoms.push({
        index: newIdx,
        element: twoChar,
        aromatic: false,
        charge: 0,
        explicitH: null,
        implicitH: 0,
        totalH: 0,
        inRing: false,
        inFiveRing: false,
        bonds: [],
      });
      if (currentAtomIdx !== null && !disconnected) {
        addBond(currentAtomIdx, newIdx, pendingBond);
      }
      disconnected = false;
      pendingBond = null;
      currentAtomIdx = newIdx;
      i += 2;
      continue;
    }

    // Single-letter organic or aromatic subset
    if (/^[BCNOPSFIbcnops]$/.test(ch)) {
      const aromatic = ch === ch.toLowerCase();
      const element = aromatic ? ch.toUpperCase() : ch;
      const newIdx = atoms.length;
      atoms.push({
        index: newIdx,
        element,
        aromatic,
        charge: 0,
        explicitH: null,
        implicitH: 0,
        totalH: 0,
        inRing: false,
        inFiveRing: false,
        bonds: [],
      });
      if (currentAtomIdx !== null && !disconnected) {
        addBond(currentAtomIdx, newIdx, pendingBond);
      }
      disconnected = false;
      pendingBond = null;
      currentAtomIdx = newIdx;
      i += 1;
      continue;
    }

    // Unrecognized character
    return null;
  }

  if (atoms.length === 0 || openRings.size > 0) {
    return null;
  }

  // Compute implicit hydrogens for unbracketed organic atoms
  for (const atom of atoms) {
    if (atom.explicitH !== null) {
      atom.implicitH = 0;
      atom.totalH = atom.explicitH;
      continue;
    }
    const bondSum = atom.bonds.reduce((acc, b) => acc + b.order, 0);
    if (atom.aromatic) {
      // Unbracketed aromatic c has valence 4; unbracketed aromatic n/o/s have 0 implicit H in OpenSMILES ([nH] uses brackets)
      if (atom.element === "C") {
        atom.implicitH = Math.max(0, Math.round(4 - bondSum));
      } else {
        atom.implicitH = 0;
      }
    } else {
      const spec = ATOMIC_TABLE[atom.element];
      const valences = spec?.valences ?? [4];
      const roundedBondSum = Math.round(bondSum);
      const targetValence = valences.find((v) => v >= roundedBondSum) ?? roundedBondSum;
      atom.implicitH = Math.max(0, targetValence - roundedBondSum);
    }
    atom.totalH = atom.implicitH;
  }

  // Detect ring membership and 5-membered ring membership via shortest cycle per bond
  for (const atom of atoms) {
    for (const edge of atom.bonds) {
      if (edge.to < atom.index) continue;
      // BFS shortest path from atom.index to edge.to without using direct edge (atom.index, edge.to)
      const dist = new Int16Array(atoms.length).fill(-1);
      const prev = new Int16Array(atoms.length).fill(-1);
      const queue: number[] = [atom.index];
      dist[atom.index] = 0;
      while (queue.length > 0) {
        const u = queue.shift()!;
        if (u === edge.to) break;
        if (dist[u] >= 8) continue;
        for (const nextEdge of atoms[u].bonds) {
          if (u === atom.index && nextEdge.to === edge.to) continue;
          if (dist[nextEdge.to] === -1) {
            dist[nextEdge.to] = dist[u] + 1;
            prev[nextEdge.to] = u;
            queue.push(nextEdge.to);
          }
        }
      }
      if (dist[edge.to] > 0) {
        const cycleLen = dist[edge.to] + 1;
        let cur = edge.to;
        while (cur !== -1) {
          atoms[cur].inRing = true;
          if (cycleLen === 5) {
            atoms[cur].inFiveRing = true;
          }
          cur = prev[cur];
        }
      }
    }
  }

  return atoms;
}

function formatHillFormula(elementCounts: Map<string, number>): string {
  const parts: string[] = [];
  const cCount = elementCounts.get("C") ?? 0;
  if (cCount > 0) {
    parts.push(cCount === 1 ? "C" : `C${cCount}`);
    const hCount = elementCounts.get("H") ?? 0;
    if (hCount > 0) {
      parts.push(hCount === 1 ? "H" : `H${hCount}`);
    }
  }
  const others = Array.from(elementCounts.keys())
    .filter((el) => (cCount > 0 ? el !== "C" && el !== "H" : true))
    .sort();
  for (const el of others) {
    const count = elementCounts.get(el) ?? 0;
    if (count > 0) {
      parts.push(count === 1 ? el : `${el}${count}`);
    }
  }
  return parts.join("");
}

function isCarbonylCarbon(atom: SmilesAtomNode, atoms: readonly SmilesAtomNode[]): boolean {
  if (atom.element !== "C") return false;
  return atom.bonds.some((b) => b.order === 2 && atoms[b.to].element === "O");
}

function isConjugatedFiveRingHetero(atom: SmilesAtomNode, atoms: readonly SmilesAtomNode[]): boolean {
  if (atom.aromatic) return true;
  if (!atom.inFiveRing) return false;
  // Check if both neighbors in ring are sp2 carbons (e.g. Kekule furan C1=CC=CO1)
  const sp2Neighbors = atom.bonds.filter((b) => {
    const nb = atoms[b.to];
    return nb.element === "C" && nb.bonds.some((nbBond) => nbBond.order === 2 || nbBond.order === 1.5);
  });
  return sp2Neighbors.length >= 2;
}

/**
 * Pure-TypeScript SMILES parser computing molecular formula, MW, HBD, HBA,
 * Ertl (2000) TPSA, Wildman-Crippen estimated LogP, functional groups, and
 * normal-phase silica adsorption polarityIndex in [0, 1].
 */
export function analyzeCompoundSmiles(smiles: string): ParsedSmilesProperties {
  const atoms = parseSmilesGraph(smiles);
  if (!atoms) {
    return {
      smiles: smiles.trim(),
      valid: false,
      formula: "Unknown",
      molecularWeight: 0,
      exactMass: 0,
      heavyAtomCount: 0,
      hbd: 0,
      hba: 0,
      tpsa: 0,
      estimatedLogP: 0,
      polarityIndex: 0.45,
      functionalGroups: [],
      hasBasicAmine: false,
      hasCarboxylicAcid: false,
    };
  }

  const elementCounts = new Map<string, number>();
  let totalExplicitImplicitH = 0;
  let heavyAtomCount = 0;

  for (const atom of atoms) {
    if (atom.element === "H") {
      totalExplicitImplicitH += 1 + atom.totalH;
      continue;
    }
    heavyAtomCount += 1;
    elementCounts.set(atom.element, (elementCounts.get(atom.element) ?? 0) + 1);
    totalExplicitImplicitH += atom.totalH;
  }
  if (totalExplicitImplicitH > 0) {
    elementCounts.set("H", (elementCounts.get("H") ?? 0) + totalExplicitImplicitH);
  }

  let avgMw = 0;
  let exactMass = 0;
  for (const [el, count] of elementCounts.entries()) {
    const spec = ATOMIC_TABLE[el] ?? { avgMass: 12, exactMass: 12 };
    avgMw += spec.avgMass * count;
    exactMass += spec.exactMass * count;
  }

  // Compute HBD, HBA, Ertl (2000) TPSA, Wildman-Crippen LogP, and functional groups
  let hbd = 0;
  let hba = 0;
  let tpsa = 0;
  let logP = 0;
  const fgSet = new Set<string>();
  let hasBasicAmine = false;
  let hasCarboxylicAcid = false;
  let carboxylCount = 0;
  let alcoholPhenolCount = 0;

  // Detect aromatic / furan rings
  if (atoms.some((a) => a.aromatic && a.element === "C")) {
    fgSet.add("芳香环 (Aromatic)");
  }
  if (
    atoms.some(
      (a) => a.element === "O" && a.inFiveRing && isConjugatedFiveRingHetero(a, atoms),
    )
  ) {
    fgSet.add("呋喃环 (Furan)");
  }

  for (const atom of atoms) {
    // Hydrogen count contributions for LogP are folded per heavy atom below
    const el = atom.element;

    if (el === "O") {
      hbd += atom.totalH;
      hba += 1;

      const hasDoubleBond = atom.bonds.some((b) => b.order === 2);
      if (atom.charge < 0) {
        tpsa += 23.06;
        logP -= 1.25;
      } else if (atom.totalH >= 1) {
        // -OH (alcohol, phenol, or carboxylic acid OH)
        tpsa += 20.23;
        const neighborC = atom.bonds.map((b) => atoms[b.to]).find((n) => n.element === "C");
        if (neighborC && isCarbonylCarbon(neighborC, atoms)) {
          fgSet.add("羧基 (-COOH)");
          hasCarboxylicAcid = true;
          carboxylCount += 1;
          logP -= 0.32;
        } else if (neighborC?.aromatic) {
          fgSet.add("酚羟基 (Ar-OH)");
          alcoholPhenolCount += 1;
          logP -= 0.28;
        } else {
          fgSet.add("醇羟基 (-OH)");
          alcoholPhenolCount += 1;
          logP -= 0.68;
        }
      } else if (hasDoubleBond) {
        // =O (carbonyl, nitro, sulfonyl)
        tpsa += 17.07;
        const neighbor = atom.bonds[0] ? atoms[atom.bonds[0].to] : undefined;
        if (neighbor?.element === "C") {
          const hasOh = neighbor.bonds.some(
            (b) => atoms[b.to].element === "O" && (atoms[b.to].totalH >= 1 || atoms[b.to].charge < 0),
          );
          const hasEtherO = neighbor.bonds.some(
            (b) => b.to !== atom.index && atoms[b.to].element === "O" && atoms[b.to].totalH === 0 && b.order === 1,
          );
          const hasAmideN = neighbor.bonds.some(
            (b) => atoms[b.to].element === "N" && b.order === 1,
          );
          if (hasOh) {
            fgSet.add("羧基 (-COOH)");
            hasCarboxylicAcid = true;
          } else if (hasEtherO) {
            fgSet.add("酯基 (Ester)");
          } else if (hasAmideN) {
            fgSet.add("酰胺 (Amide)");
          } else if (neighbor.totalH >= 1) {
            fgSet.add("醛基 (-CHO)");
          } else {
            fgSet.add("酮羰基 (C=O)");
          }
          logP -= 0.36;
        } else {
          logP -= 0.25;
        }
      } else if (isConjugatedFiveRingHetero(atom, atoms)) {
        // Furan / oxazole conjugated ring oxygen (Ertl: 13.14 A^2)
        tpsa += 13.14;
        logP += 0.08;
      } else {
        // Aliphatic or aryl ether / ester -O- (Ertl: 9.23 A^2)
        tpsa += 9.23;
        fgSet.add("醚/酯氧 (-O-)");
        logP -= 0.14;
      }
      continue;
    }

    if (el === "N") {
      hbd += atom.totalH;
      const hasTriple = atom.bonds.some((b) => b.order === 3);
      const hasDouble = atom.bonds.some((b) => b.order === 2);
      const adjacentToCarbonyl = atom.bonds.some((b) => isCarbonylCarbon(atoms[b.to], atoms));

      if (atom.charge > 0) {
        // Nitro [N+](=O)[O-] or ammonium
        const oxyDouble = atom.bonds.some((b) => atoms[b.to].element === "O");
        if (oxyDouble) {
          fgSet.add("硝基 (-NO2)");
          tpsa += 11.68;
          logP -= 0.18;
        } else {
          tpsa += 16.61;
          logP -= 1.5;
        }
      } else if (hasTriple) {
        fgSet.add("氰基 (-C≡N)");
        hba += 1;
        tpsa += 23.79;
        logP -= 0.12;
      } else if (atom.aromatic || isConjugatedFiveRingHetero(atom, atoms)) {
        if (atom.totalH >= 1) {
          // Pyrrole / indole [nH]
          fgSet.add("芳杂环 NH");
          tpsa += 15.79;
          logP += 0.15;
        } else {
          // Pyridine / imidazole =n-
          fgSet.add("吡啶型芳氮");
          hba += 1;
          hasBasicAmine = true;
          tpsa += 12.89;
          logP -= 0.32;
        }
      } else if (hasDouble) {
        fgSet.add("亚胺 (C=N)");
        hba += 1;
        hasBasicAmine = true;
        tpsa += atom.totalH >= 1 ? 23.85 : 12.36;
        logP -= 0.22;
      } else {
        // sp3 / amide nitrogen
        if (!adjacentToCarbonyl) {
          hba += 1;
          hasBasicAmine = true;
          fgSet.add(
            atom.totalH === 2 ? "伯胺 (-NH2)" : atom.totalH === 1 ? "仲胺 (-NH-)" : "叔胺 (>N-)",
          );
        }
        if (atom.totalH >= 2) {
          tpsa += 26.02;
          logP -= 0.85;
        } else if (atom.totalH === 1) {
          tpsa += 12.03;
          logP -= 0.52;
        } else {
          tpsa += 3.24;
          logP -= 0.25;
        }
      }
      continue;
    }

    if (el === "S") {
      if (atom.totalH >= 1) {
        fgSet.add("巯基 (-SH)");
        hbd += atom.totalH;
        tpsa += 38.8;
        logP += 0.22;
      } else if (atom.bonds.some((b) => b.order === 2 && atoms[b.to].element === "O")) {
        fgSet.add("砜/亚砜 (S=O)");
        tpsa += 17.07;
        logP -= 0.55;
      } else {
        tpsa += 25.3;
        logP += 0.45;
      }
      continue;
    }

    if (el === "F" || el === "Cl" || el === "Br" || el === "I") {
      fgSet.add(`卤素 (-${el})`);
      if (el === "F") {
        hba += 1;
        logP += 0.2;
      } else if (el === "Cl") {
        logP += 0.62;
      } else if (el === "Br") {
        logP += 0.84;
      } else {
        logP += 1.12;
      }
      continue;
    }

    if (el === "C") {
      const attachedHetero = atom.bonds.some((b) => atoms[b.to].element !== "C");
      const hasDouble = atom.bonds.some((b) => b.order === 2);
      const hasTriple = atom.bonds.some((b) => b.order === 3);

      if (atom.aromatic || (atom.inFiveRing && hasDouble)) {
        // Aromatic / conjugated ring carbon (+ attached H)
        logP += (attachedHetero ? 0.13 : 0.295) + atom.totalH * 0.155;
      } else if (isCarbonylCarbon(atom, atoms)) {
        logP -= 0.18;
      } else if (hasTriple) {
        if (!attachedHetero) fgSet.add("炔基 (C≡C)");
        logP += 0.18 + atom.totalH * 0.12;
      } else if (hasDouble) {
        if (!attachedHetero) fgSet.add("烯基 (C=C)");
        logP += 0.24 + atom.totalH * 0.14;
      } else {
        // Aliphatic sp3 carbon
        logP += (attachedHetero ? -0.05 : 0.22) + atom.totalH * 0.123;
      }
      continue;
    }

    // Default minor element contribution
    logP += 0.1;
  }

  // Normal-phase silica gel adsorption polarityIndex in [0, 1]:
  // Silanol (Si-OH) retention responds strongly to TPSA density, H-bond donors (OH/NH/COOH),
  // basic amine silanol interaction, and inversely to hydrocarbon lipophilicity (LogP).
  const tpsaPerHeavy = tpsa / Math.max(4, heavyAtomCount);
  const rawSilicaScore =
    0.16 +
    0.0042 * Math.min(140, tpsa) +
    0.0095 * Math.min(25, tpsaPerHeavy) +
    0.14 * Math.min(3, hbd) +
    0.14 * Math.min(2, carboxylCount) +
    0.05 * Math.min(2, alcoholPhenolCount) +
    (hasBasicAmine ? 0.1 : 0) -
    0.048 * Math.max(-2.5, Math.min(6.0, logP));

  const polarityIndex = Math.round(Math.max(0.03, Math.min(0.97, rawSilicaScore)) * 1000) / 1000;

  return {
    smiles: smiles.trim(),
    valid: true,
    formula: formatHillFormula(elementCounts),
    molecularWeight: Math.round(avgMw * 100) / 100,
    exactMass: Math.round(exactMass * 10000) / 10000,
    heavyAtomCount,
    hbd,
    hba,
    tpsa: Math.round(tpsa * 100) / 100,
    estimatedLogP: Math.round(logP * 100) / 100,
    polarityIndex,
    functionalGroups: Array.from(fgSet),
    hasBasicAmine,
    hasCarboxylicAcid,
  };
}

export function enrichCompoundWithSmilesAnalysis(
  input: SeparationCompoundInput,
): SeparationCompoundInput {
  if (!input.smiles || !input.smiles.trim()) {
    return {
      ...input,
      polarityIndex:
        input.polarityIndex ??
        (input.role === "product" ? 0.42 : input.role === "substrate" ? 0.35 : 0.62),
    };
  }
  const parsed = analyzeCompoundSmiles(input.smiles);
  if (!parsed.valid) {
    return {
      ...input,
      polarityIndex: input.polarityIndex ?? 0.45,
    };
  }
  return {
    ...input,
    formula: parsed.formula,
    molecularWeight: parsed.molecularWeight,
    estimatedLogP: parsed.estimatedLogP,
    tpsa: parsed.tpsa,
    hbd: parsed.hbd,
    hba: parsed.hba,
    polarityIndex: parsed.polarityIndex,
  };
}

// ============================================================================
// 2. Clean-Room First-Principles Pixel TLC Plate Analyzer & Calibration Fixture
// ============================================================================

export interface CreateCalibrationTlcOptions {
  width?: number;
  height?: number;
  baselineYNorm?: number;
  solventFrontYNorm?: number;
  spots?: readonly CalibrationTlcSpotSpec[];
}

/**
 * Generates an explicitly labeled SYNTHETIC calibration UV-254 nm TLC plate RGBA fixture.
 * Used strictly for algorithm verification and interactive UI calibration testing —
 * NEVER labeled or passed off as real experimental TLC imagery.
 */
export function createCalibrationTlcPlatePixels(
  options?: CreateCalibrationTlcOptions,
): RawRgbaImageInput & { readonly isSyntheticCalibration: true; readonly label: string } {
  const width = Math.max(80, Math.trunc(options?.width ?? 240));
  const height = Math.max(120, Math.trunc(options?.height ?? 360));
  const baselineYNorm = options?.baselineYNorm ?? 0.86;
  const solventFrontYNorm = options?.solventFrontYNorm ?? 0.14;
  const spots = options?.spots ?? SEPARATION_PRESET_SYSTEMS[0].calibrationSpots;

  const rgba = new Uint8ClampedArray(width * height * 4);
  const baselineY = baselineYNorm * height;
  const frontY = solventFrontYNorm * height;

  // Render UV-254 nm F254 green-fluorescent silica gel background with subtle deterministic texture
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inPlateMargin =
        x >= width * 0.04 && x <= width * 0.96 && y >= height * 0.03 && y <= height * 0.97;
      if (!inPlateMargin) {
        rgba[idx] = 34;
        rgba[idx + 1] = 40;
        rgba[idx + 2] = 48;
        rgba[idx + 3] = 255;
        continue;
      }
      const grain = (((x * 73 + y * 137) % 11) - 5) * 0.9;
      let r = 178 + grain;
      let g = 232 + grain;
      let b = 166 + grain;

      // Full-width pencil baseline (gray-graphite horizontal line spanning 10%..90% width)
      if (x >= width * 0.09 && x <= width * 0.91 && Math.abs(y - baselineY) <= 1.25) {
        const lineWeight = Math.max(0, 1 - Math.abs(y - baselineY) / 1.6);
        r -= 78 * lineWeight;
        g -= 88 * lineWeight;
        b -= 72 * lineWeight;
      }

      // Full-width solvent front meniscus / pencil mark
      if (x >= width * 0.09 && x <= width * 0.91 && Math.abs(y - frontY) <= 1.25) {
        const frontWeight = Math.max(0, 1 - Math.abs(y - frontY) / 1.6);
        r -= 62 * frontWeight;
        g -= 72 * frontWeight;
        b -= 58 * frontWeight;
      }

      rgba[idx] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[idx + 3] = 255;
    }
  }

  // Superimpose UV-quenching dark purple-gray Gaussian spots at exact Rf positions
  const minDim = Math.min(width, height);
  for (const spot of spots) {
    const cx = spot.xNorm * width;
    const cy = baselineY - spot.rf * (baselineY - frontY);
    const sigmaPx = Math.max(3.5, (spot.radiusNorm ?? 0.033) * minDim * 0.68);
    const darkness = Math.max(0.25, Math.min(0.95, spot.darkness ?? 0.78));
    const boxHalf = Math.ceil(sigmaPx * 3.1);

    const x0 = Math.max(0, Math.floor(cx - boxHalf));
    const x1 = Math.min(width - 1, Math.ceil(cx + boxHalf));
    const y0 = Math.max(0, Math.floor(cy - boxHalf));
    const y1 = Math.min(height - 1, Math.ceil(cy + boxHalf));

    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x - cx;
        const dy = (y - cy) * 0.92; // slight chromatographic oval aspect
        const gauss = Math.exp(-(dx * dx + dy * dy) / (2 * sigmaPx * sigmaPx));
        if (gauss < 0.03) continue;
        const atten = darkness * gauss;
        const idx = (y * width + x) * 4;
        rgba[idx] = Math.max(18, Math.round(rgba[idx] * (1 - 0.62 * atten)));
        rgba[idx + 1] = Math.max(20, Math.round(rgba[idx + 1] * (1 - 0.82 * atten)));
        rgba[idx + 2] = Math.max(28, Math.round(rgba[idx + 2] * (1 - 0.56 * atten)));
      }
    }
  }

  return {
    width,
    height,
    rgba,
    isSyntheticCalibration: true,
    label: "合成校准 TLC 样板 (Synthetic Calibration Fixture - 非真实实验图)",
  };
}

export function computeSpotRf(
  yNorm: number,
  baselineYNorm: number,
  solventFrontYNorm: number,
): number {
  const denom = baselineYNorm - solventFrontYNorm;
  if (denom <= 0.02) return 0;
  const raw = (baselineYNorm - yNorm) / denom;
  return Math.round(Math.max(0, Math.min(1, raw)) * 1000) / 1000;
}

/**
 * Chromatographic selectivity alpha = (1 / Rf2 - 1) / (1 / Rf1 - 1), ordered with Rf1 >= Rf2
 * so capacity factors satisfy k2 >= k1 and alpha >= 1.0.
 */
export function computeSelectivityAlpha(rfA: number, rfB: number): number {
  const rfHigh = Math.min(0.98, Math.max(0.02, Math.max(rfA, rfB)));
  const rfLow = Math.min(0.98, Math.max(0.02, Math.min(rfA, rfB)));
  const k1 = 1 / rfHigh - 1;
  const k2 = 1 / rfLow - 1;
  if (k1 <= 1e-4) return 10;
  return Math.round((k2 / k1) * 100) / 100;
}

function classifySeparationDifficulty(
  deltaRf: number | undefined,
): TlcPlateAnalysis["separationDifficulty"] {
  if (deltaRf === undefined) return "moderate";
  if (deltaRf >= 0.2) return "easy";
  if (deltaRf >= 0.1) return "moderate";
  if (deltaRf >= 0.04) return "challenging";
  return "co_eluting";
}

function computeTlcSeparationMetrics(
  spots: readonly TlcSpotMeasurement[],
  compounds: readonly SeparationCompoundInput[],
  preferredTargetSpotId?: string,
): {
  targetSpotId?: string;
  nearestImpurityDeltaRf?: number;
  chromatographicSelectivityAlpha?: number;
  separationDifficulty: TlcPlateAnalysis["separationDifficulty"];
} {
  if (spots.length === 0) {
    return { separationDifficulty: "moderate" };
  }

  const productCompounds = new Set(
    compounds.filter((c) => c.role === "product").map((c) => c.id),
  );

  // Pick target spot: explicit preferredTargetSpotId -> spot assigned to product in multi-spot mixture lane -> any product spot -> highest-intensity middle spot
  let targetSpot =
    (preferredTargetSpotId ? spots.find((s) => s.spotId === preferredTargetSpotId) : undefined) ??
    spots.find(
      (s) =>
        s.assignedCompoundId &&
        productCompounds.has(s.assignedCompoundId) &&
        spots.filter((other) => other.laneIndex === s.laneIndex).length >= 2,
    ) ??
    spots.find((s) => s.assignedCompoundId && productCompounds.has(s.assignedCompoundId));

  if (!targetSpot) {
    const sortedByIntensity = [...spots].sort((a, b) => b.intensityScore - a.intensityScore);
    targetSpot = sortedByIntensity[0];
  }

  // Compare target spot against non-identical spots in the same mixture lane first, or distinct-Rf spots across plate
  const sameLaneCompetitors = spots.filter(
    (s) =>
      s.spotId !== targetSpot!.spotId &&
      s.laneIndex === targetSpot!.laneIndex &&
      (!s.assignedCompoundId || s.assignedCompoundId !== targetSpot!.assignedCompoundId),
  );
  const crossPlateCompetitors = spots.filter(
    (s) =>
      s.spotId !== targetSpot!.spotId &&
      Math.abs(s.rf - targetSpot!.rf) > 0.015 &&
      (!s.assignedCompoundId || s.assignedCompoundId !== targetSpot!.assignedCompoundId),
  );
  const competitors =
    sameLaneCompetitors.length > 0 ? sameLaneCompetitors : crossPlateCompetitors;

  if (competitors.length === 0) {
    return {
      targetSpotId: targetSpot.spotId,
      separationDifficulty: "easy",
    };
  }

  let nearest = competitors[0];
  let minDelta = Math.abs(targetSpot.rf - nearest.rf);
  for (const comp of competitors.slice(1)) {
    const d = Math.abs(targetSpot.rf - comp.rf);
    if (d < minDelta) {
      minDelta = d;
      nearest = comp;
    }
  }

  const nearestImpurityDeltaRf = Math.round(minDelta * 1000) / 1000;
  const chromatographicSelectivityAlpha = computeSelectivityAlpha(targetSpot.rf, nearest.rf);

  return {
    targetSpotId: targetSpot.spotId,
    nearestImpurityDeltaRf,
    chromatographicSelectivityAlpha,
    separationDifficulty: classifySeparationDifficulty(nearestImpurityDeltaRf),
  };
}

export interface AnalyzeTlcPixelsOptions {
  plateId?: string;
  imageName?: string;
  eluentSystem?: string;
  eluentRatio?: string;
  compounds?: readonly SeparationCompoundInput[];
  overrideBaselineYNorm?: number;
  overrideSolventFrontYNorm?: number;
}

/**
 * Clean-room first-principles TLC plate pixel detector:
 * 1. Estimates silica background median color in the central developing zone.
 * 2. Detects horizontal pencil baseline (bottom 74..94%) and solvent front (top 6..28%)
 *    from full-width horizontal line-coverage contrast profiles.
 * 3. Segments UV-dark / stained spots via smoothed local color-distance thresholding +
 *    8-connected BFS flood-fill centroids, grouping spots into vertical lanes and computing Rf.
 */
export function analyzeTlcImagePixels(
  image: RawRgbaImageInput,
  options?: AnalyzeTlcPixelsOptions,
): TlcPlateAnalysis {
  const width = Math.max(16, Math.trunc(image.width));
  const height = Math.max(16, Math.trunc(image.height));
  const rgba = image.rgba;
  const compounds = (options?.compounds ?? []).map(enrichCompoundWithSmilesAnalysis);

  const xLeft = Math.floor(width * 0.11);
  const xRight = Math.max(xLeft + 1, Math.ceil(width * 0.89));
  const yMidTop = Math.floor(height * 0.3);
  const yMidBot = Math.max(yMidTop + 1, Math.ceil(height * 0.7));

  // 1. Estimate silica background RGB using trimmed samples from central plate region
  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];
  const stepY = Math.max(1, Math.floor((yMidBot - yMidTop) / 28));
  const stepX = Math.max(1, Math.floor((xRight - xLeft) / 28));
  for (let y = yMidTop; y < yMidBot; y += stepY) {
    for (let x = xLeft; x < xRight; x += stepX) {
      const p = (y * width + x) * 4;
      rSamples.push(rgba[p] ?? 200);
      gSamples.push(rgba[p + 1] ?? 220);
      bSamples.push(rgba[p + 2] ?? 200);
    }
  }
  rSamples.sort((a, b) => a - b);
  gSamples.sort((a, b) => a - b);
  bSamples.sort((a, b) => a - b);
  // Use 65th percentile so dark spots in the middle don't bias bright background downward
  const qIdx = Math.min(rSamples.length - 1, Math.floor(rSamples.length * 0.65));
  const bgR = rSamples[qIdx] ?? 180;
  const bgG = gSamples[qIdx] ?? 230;
  const bgB = bSamples[qIdx] ?? 168;

  // Compute raw pixel contrast map against silica plate background
  const contrast = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const dr = (rgba[p] ?? bgR) - bgR;
      const dg = (rgba[p + 1] ?? bgG) - bgG;
      const db = (rgba[p + 2] ?? bgB) - bgB;
      contrast[y * width + x] = Math.sqrt(dr * dr + 1.25 * dg * dg + db * db);
    }
  }

  // 2. Detect horizontal pencil baseline & solvent front by horizontal span consistency
  const detectHorizontalLineYNorm = (
    yStartNorm: number,
    yEndNorm: number,
    fallbackNorm: number,
  ): number => {
    const y0 = Math.max(2, Math.floor(height * yStartNorm));
    const y1 = Math.min(height - 3, Math.ceil(height * yEndNorm));
    const spanW = Math.max(1, xRight - xLeft);

    let bestScore = 0;
    let bestY = Math.round(height * fallbackNorm);

    for (let y = y0; y <= y1; y += 1) {
      let sumRow = 0;
      let sumFlank = 0;
      let activeCols = 0;
      for (let x = xLeft; x < xRight; x += 1) {
        const cHere = contrast[y * width + x];
        const cAbove = contrast[Math.max(0, y - 3) * width + x];
        const cBelow = contrast[Math.min(height - 1, y + 3) * width + x];
        const localLinePeak = cHere - 0.5 * (cAbove + cBelow);
        sumRow += cHere;
        sumFlank += 0.5 * (cAbove + cBelow);
        if (localLinePeak > 10 || cHere > 24) {
          activeCols += 1;
        }
      }
      const coverage = activeCols / spanW;
      const ridge = (sumRow - sumFlank) / spanW;
      // Require genuine horizontal continuity (> 50% width coverage) so circular spots aren't mistaken for lines
      if (coverage >= 0.5 && ridge > 6) {
        const score = ridge * coverage;
        if (score > bestScore) {
          bestScore = score;
          bestY = y;
        }
      }
    }
    return Math.round(((bestScore > 0 ? bestY : height * fallbackNorm) / height) * 1000) / 1000;
  };

  const solventFrontYNorm =
    options?.overrideSolventFrontYNorm ?? detectHorizontalLineYNorm(0.06, 0.28, 0.14);
  const baselineYNorm =
    options?.overrideBaselineYNorm ?? detectHorizontalLineYNorm(0.74, 0.94, 0.86);

  // 3. 3x3 smoothing + adaptive connected-component spot segmentation inside developing region
  const smoothed = new Float32Array(width * height);
  const scanTop = Math.max(2, Math.floor((solventFrontYNorm + 0.018) * height));
  const scanBot = Math.min(height - 3, Math.ceil((baselineYNorm - 0.015) * height));
  const scanLeft = Math.max(2, Math.floor(width * 0.07));
  const scanRight = Math.min(width - 3, Math.ceil(width * 0.93));

  let sumC = 0;
  let sumCSq = 0;
  let countC = 0;

  for (let y = scanTop; y <= scanBot; y += 1) {
    for (let x = scanLeft; x <= scanRight; x += 1) {
      let acc = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          acc += contrast[(y + dy) * width + (x + dx)];
        }
      }
      const val = acc / 9;
      smoothed[y * width + x] = val;
      sumC += val;
      sumCSq += val * val;
      countC += 1;
    }
  }

  const meanC = countC > 0 ? sumC / countC : 0;
  const stdC = countC > 0 ? Math.sqrt(Math.max(0, sumCSq / countC - meanC * meanC)) : 0;
  const threshold = Math.max(24, meanC + 2.25 * stdC);

  const visited = new Uint8Array(width * height);
  const minSpotPixels = Math.max(6, Math.round(width * height * 0.00018));
  const maxSpotPixels = Math.round(width * height * 0.18);

  interface RawBlob {
    xNorm: number;
    yNorm: number;
    radiusNorm: number;
    peakContrast: number;
  }

  const rawBlobs: RawBlob[] = [];
  const minDim = Math.min(width, height);

  for (let y = scanTop; y <= scanBot; y += 1) {
    for (let x = scanLeft; x <= scanRight; x += 1) {
      const startIdx = y * width + x;
      if (visited[startIdx] || smoothed[startIdx] < threshold) continue;

      const queue: number[] = [startIdx];
      visited[startIdx] = 1;

      let pixelCount = 0;
      let weightSum = 0;
      let wx = 0;
      let wy = 0;
      let peak = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;

      while (queue.length > 0) {
        const curr = queue.pop()!;
        const cy = Math.floor(curr / width);
        const cx = curr - cy * width;
        const w = smoothed[curr] - threshold * 0.65;

        pixelCount += 1;
        weightSum += w;
        wx += cx * w;
        wy += cy * w;
        if (smoothed[curr] > peak) peak = smoothed[curr];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < scanTop || ny > scanBot) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < scanLeft || nx > scanRight) continue;
            const nIdx = ny * width + nx;
            if (!visited[nIdx] && smoothed[nIdx] >= threshold) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      const bboxW = maxX - minX + 1;
      const bboxH = maxY - minY + 1;
      const isHorizontalArtifact = bboxW > width * 0.42 && bboxW / Math.max(1, bboxH) > 4.2;

      if (
        pixelCount >= minSpotPixels &&
        pixelCount <= maxSpotPixels &&
        !isHorizontalArtifact &&
        weightSum > 0
      ) {
        const centroidX = wx / weightSum;
        const centroidY = wy / weightSum;
        const eqRadiusPx = Math.sqrt(pixelCount / Math.PI) * 1.22;
        rawBlobs.push({
          xNorm: Math.round((centroidX / width) * 1000) / 1000,
          yNorm: Math.round((centroidY / height) * 1000) / 1000,
          radiusNorm: Math.round(Math.max(0.018, Math.min(0.12, eqRadiusPx / minDim)) * 1000) / 1000,
          peakContrast: peak,
        });
      }
    }
  }

  // Group detected spots horizontally into TLC lanes (tolerance 0.08 xNorm)
  const sortedByX = [...rawBlobs].sort((a, b) => a.xNorm - b.xNorm);
  const laneCenters: number[] = [];
  for (const blob of sortedByX) {
    const existingLane = laneCenters.findIndex((cx) => Math.abs(cx - blob.xNorm) <= 0.08);
    if (existingLane < 0) {
      laneCenters.push(blob.xNorm);
    } else {
      laneCenters[existingLane] = 0.5 * (laneCenters[existingLane] + blob.xNorm);
    }
  }
  laneCenters.sort((a, b) => a - b);

  const maxPeak = rawBlobs.reduce((m, b) => Math.max(m, b.peakContrast), 1);

  // Order spots cleanly by laneIndex ASC, then Rf DESC (top to bottom)
  const spots: TlcSpotMeasurement[] = rawBlobs
    .map((blob) => {
      let bestLane = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      laneCenters.forEach((cx, idx) => {
        const d = Math.abs(cx - blob.xNorm);
        if (d < bestDist) {
          bestDist = d;
          bestLane = idx;
        }
      });
      const laneIndex = bestLane + 1;
      return {
        spotId: "",
        laneIndex,
        laneLabel: `Lane ${laneIndex}`,
        xNorm: blob.xNorm,
        yNorm: blob.yNorm,
        radiusNorm: blob.radiusNorm,
        intensityScore: Math.round(Math.min(1, blob.peakContrast / maxPeak) * 100) / 100,
        rf: computeSpotRf(blob.yNorm, baselineYNorm, solventFrontYNorm),
      };
    })
    .sort((a, b) => a.laneIndex - b.laneIndex || b.rf - a.rf)
    .map((spot, idx) => ({
      ...spot,
      spotId: `spot-${idx + 1}`,
    }));

  // Auto-assign spots to compounds based on normal-phase silica polarity inverse rank (low polarityIndex -> high Rf)
  if (compounds.length > 0 && spots.length > 0) {
    const sortedCompoundsByRfDesc = [...compounds].sort(
      (a, b) => (a.polarityIndex ?? 0.5) - (b.polarityIndex ?? 0.5),
    );

    // Find main mixture lane (lane with the most spots)
    const laneSpotCounts = new Map<number, TlcSpotMeasurement[]>();
    for (const s of spots) {
      const arr = laneSpotCounts.get(s.laneIndex) ?? [];
      arr.push(s);
      laneSpotCounts.set(s.laneIndex, arr);
    }

    let mixtureLaneSpots: TlcSpotMeasurement[] = [];
    for (const group of laneSpotCounts.values()) {
      if (group.length > mixtureLaneSpots.length) {
        mixtureLaneSpots = group;
      }
    }

    // Assign mixture lane spots in Rf descending order
    const anchorRfByCompoundId = new Map<string, number>();
    mixtureLaneSpots.forEach((spot, idx) => {
      const cmp = sortedCompoundsByRfDesc[Math.min(idx, sortedCompoundsByRfDesc.length - 1)];
      if (cmp) {
        spot.assignedCompoundId = cmp.id;
        spot.assignedCompoundName = cmp.name;
        if (!anchorRfByCompoundId.has(cmp.id)) {
          anchorRfByCompoundId.set(cmp.id, spot.rf);
        }
      }
    });

    // Match reference standard spots in other lanes to closest anchored Rf (or polarity-estimated Rf)
    for (const spot of spots) {
      if (spot.assignedCompoundId) continue;
      let bestCmp = sortedCompoundsByRfDesc[0];
      let bestDiff = Number.POSITIVE_INFINITY;
      for (const cmp of sortedCompoundsByRfDesc) {
        const refRf = anchorRfByCompoundId.get(cmp.id) ?? Math.max(0.05, 0.85 - (cmp.polarityIndex ?? 0.5) * 0.8);
        const diff = Math.abs(spot.rf - refRf);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestCmp = cmp;
        }
      }
      if (bestCmp) {
        spot.assignedCompoundId = bestCmp.id;
        spot.assignedCompoundName = bestCmp.name;
      }
    }
  }

  const metrics = computeTlcSeparationMetrics(spots, compounds);

  return {
    plateId: options?.plateId ?? `tlc-${Date.now().toString(36)}`,
    imageName: options?.imageName ?? "Uploaded TLC Plate",
    imageWidthPx: width,
    imageHeightPx: height,
    baselineYNorm,
    solventFrontYNorm,
    eluentSystem: options?.eluentSystem ?? "Hexane / EtOAc",
    eluentRatio: options?.eluentRatio ?? "2 : 1",
    manuallyCalibrated: Boolean(
      options?.overrideBaselineYNorm !== undefined ||
        options?.overrideSolventFrontYNorm !== undefined,
    ),
    spots,
    ...metrics,
  };
}

/**
 * Recomputes exact Rf, Delta-Rf, chromatographic selectivity alpha, and separationDifficulty
 * whenever the user manually adjusts baseline, solvent front, or spot positions/assignments.
 */
export function recalculateTlcFromManualCalibration(
  tlc: TlcPlateAnalysis,
  compounds: readonly SeparationCompoundInput[] = [],
): TlcPlateAnalysis {
  const safeFront = Math.max(0.02, Math.min(0.75, tlc.solventFrontYNorm));
  const safeBaseline = Math.max(safeFront + 0.1, Math.min(0.98, tlc.baselineYNorm));
  const compoundMap = new Map(compounds.map((c) => [c.id, c]));

  const updatedSpots: TlcSpotMeasurement[] = tlc.spots.map((spot, idx) => {
    const matchedCompound = spot.assignedCompoundId
      ? compoundMap.get(spot.assignedCompoundId)
      : undefined;
    return {
      ...spot,
      spotId: spot.spotId || `spot-${idx + 1}`,
      xNorm: Math.max(0.01, Math.min(0.99, spot.xNorm)),
      yNorm: Math.max(0.01, Math.min(0.99, spot.yNorm)),
      rf: computeSpotRf(spot.yNorm, safeBaseline, safeFront),
      assignedCompoundName: matchedCompound?.name ?? spot.assignedCompoundName,
    };
  });

  const metrics = computeTlcSeparationMetrics(updatedSpots, compounds, tlc.targetSpotId);

  return {
    ...tlc,
    baselineYNorm: Math.round(safeBaseline * 1000) / 1000,
    solventFrontYNorm: Math.round(safeFront * 1000) / 1000,
    manuallyCalibrated: true,
    spots: updatedSpots,
    ...metrics,
  };
}

// ============================================================================
// 3. Snyder Eluent System Recommender (with Applicability Domain & +-sigma_Rf)
// ============================================================================

function parseStrongSolventPctFromRatio(ratioText: string): number | null {
  const pctMatch = ratioText.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return Math.max(0, Math.min(100, Number(pctMatch[1])));
  }
  const ratioMatch = ratioText.match(/(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)/);
  if (ratioMatch) {
    const weak = Number(ratioMatch[1]);
    const strong = Number(ratioMatch[2]);
    if (weak + strong > 0) {
      return Math.round((strong / (weak + strong)) * 100);
    }
  }
  return null;
}

function formatSolventRatioLabel(
  weak: string,
  strong: string,
  strongPct: number,
  modifier?: string,
): string {
  const clamped = Math.max(1, Math.min(99, Math.round(strongPct)));
  const weakPct = 100 - clamped;

  // Express common laboratory ratios cleanly when near integer proportions
  const simplePairs: Array<[number, string]> = [
    [5, "19 : 1"],
    [10, "9 : 1"],
    [14, "6 : 1"],
    [17, "5 : 1"],
    [20, "4 : 1"],
    [25, "3 : 1"],
    [33, "2 : 1"],
    [40, "3 : 2"],
    [50, "1 : 1"],
    [67, "1 : 2"],
  ];
  let approxRatio = `${weakPct} : ${clamped}`;
  for (const [pct, label] of simplePairs) {
    if (Math.abs(clamped - pct) <= 1.6) {
      approxRatio = label;
      break;
    }
  }

  return `${weak} / ${strong} = ${approxRatio} (v/v, ${clamped}% ${strong}${modifier ? ` + ${modifier}` : ""})`;
}

/**
 * Recommends normal-phase and reversed-phase eluent systems targeting flash column
 * Rf ~ 0.28–0.32, anchored to observed TLC via Snyder solvent-strength translation
 * when TLC is available, or SMILES polarity when pre-TLC.
 *
 * ALWAYS reports `applicabilityDomain` and `uncertaintyPlusMinusRf`!
 */
export function recommendEluentSystems(
  compoundsInput: readonly SeparationCompoundInput[],
  tlc?: TlcPlateAnalysis,
): EluentRecommendation[] {
  const compounds = compoundsInput.map(enrichCompoundWithSmilesAnalysis);
  const parsedProfiles = compounds
    .map((c) => (c.smiles ? analyzeCompoundSmiles(c.smiles) : null))
    .filter((p): p is ParsedSmilesProperties => Boolean(p && p.valid));

  const hasBasicAmine = parsedProfiles.some((p) => p.hasBasicAmine);
  const hasCarboxylicAcid = parsedProfiles.some((p) => p.hasCarboxylicAcid);

  const normalPhaseModifier = hasBasicAmine
    ? "0.5% Et3N (TEA 碱性防拖尾改性剂)"
    : hasCarboxylicAcid && !hasBasicAmine
      ? "0.5% AcOH (冰醋酸抑制羧酸电离拖尾)"
      : undefined;

  const targetCompound =
    compounds.find((c) => c.role === "product") ?? compounds[0];
  const targetPolarity = targetCompound?.polarityIndex ?? 0.45;

  // Estimate baseline polarity separation between target and nearest competitor
  const competitorPolarities = compounds
    .filter((c) => c.id !== targetCompound?.id)
    .map((c) => c.polarityIndex ?? 0.55);
  const minPolarityGap =
    competitorPolarities.length > 0
      ? Math.min(...competitorPolarities.map((p) => Math.abs(p - targetPolarity)))
      : 0.18;

  const targetTlcSpot = tlc?.targetSpotId
    ? tlc.spots.find((s) => s.spotId === tlc.targetSpotId)
    : undefined;
  const hasAnchoredTlc = Boolean(tlc && targetTlcSpot);

  // Target flash column loading/isocratic Rf (Still 1978 golden zone: 0.28 - 0.32)
  const desiredRf = 0.3;

  // Estimate required EtOAc % in Hexane/EtOAc
  let etoacStrongPct: number;
  if (hasAnchoredTlc && tlc && targetTlcSpot) {
    const obsStrongPct = parseStrongSolventPctFromRatio(tlc.eluentRatio) ?? 25;
    const obsRf = Math.max(0.03, Math.min(0.95, targetTlcSpot.rf));
    const sysLower = tlc.eluentSystem.toLowerCase();
    // Convert observed system strength into equivalent EtOAc% on Snyder silica scale (epsilon^0: Hexane 0.01, EtOAc 0.58, Acetone 0.56, DCM 0.42, MeOH 0.95)
    let equivEtoacObs = obsStrongPct;
    if (sysLower.includes("meoh") || sysLower.includes("甲醇")) {
      equivEtoacObs = Math.min(95, 35 + obsStrongPct * 6.5);
    } else if (sysLower.includes("acetone") || sysLower.includes("丙酮")) {
      equivEtoacObs = obsStrongPct * 1.12;
    }

    // Snyder power-law Rf translation: shifting Rf from obsRf -> desiredRf (0.30)
    // Higher obsRf (> 0.30) requires LOWER strong solvent %; lower obsRf (< 0.30) requires HIGHER strong solvent %
    const kObs = (1 - obsRf) / obsRf;
    const kTarget = (1 - desiredRf) / desiredRf; // 2.333
    const strengthScale = Math.pow(kObs / kTarget, 0.52);
    etoacStrongPct = Math.round(Math.max(4, Math.min(85, equivEtoacObs * strengthScale)));
  } else {
    // Structure-only polarity mapping: polarity 0.20 -> ~10% EtOAc, 0.45 -> ~24% EtOAc, 0.65 -> ~45% EtOAc, 0.82 -> ~70% EtOAc
    etoacStrongPct = Math.round(
      Math.max(5, Math.min(85, 4 + Math.pow(targetPolarity, 1.35) * 86)),
    );
  }

  const baseDeltaRf =
    hasAnchoredTlc && tlc?.nearestImpurityDeltaRf !== undefined
      ? Math.max(0.03, Math.round(tlc.nearestImpurityDeltaRf * 0.94 * 100) / 100)
      : Math.round(Math.max(0.05, Math.min(0.38, minPolarityGap * 1.25)) * 100) / 100;

  const tlcDomainLabel =
    "适用域：正相 200–300 目硅胶 (40–63 μm)，已锚定实测 TLC Rf 经 Snyder ε⁰ 溶剂强度方程迁移校准（非极性至中等极性有机小分子 MW 80–750，TPSA ≤ 130 Å²）";
  const smilesOnlyDomainLabel =
    "适用域：仅基于 SMILES 拓扑极性表面积 (Ertl TPSA)、氢键供受体与 Wildman-Crippen LogP 经验外推（尚未经实测 TLC 锚定，上柱前必须点板验证；对配位金属配合物或强离子对误差可能超出区间）";

  // System 1: Hexane / EtOAc (Primary Normal-Phase Flash System)
  const hexEtoac: EluentRecommendation = {
    systemName: "Hexane / EtOAc (正相硅胶主力体系)",
    weakSolvent: "n-Hexane",
    strongSolvent: "EtOAc",
    modifier: normalPhaseModifier,
    recommendedStrongPct: etoacStrongPct,
    ratioLabel: formatSolventRatioLabel("Hexane", "EtOAc", etoacStrongPct, normalPhaseModifier),
    predictedTargetRf: desiredRf,
    uncertaintyPlusMinusRf: hasAnchoredTlc ? 0.06 : 0.14,
    predictedDeltaRf: baseDeltaRf,
    applicabilityDomain: hasAnchoredTlc ? tlcDomainLabel : smilesOnlyDomainLabel,
    confidenceLevel: hasAnchoredTlc && targetPolarity <= 0.75 ? "high" : hasAnchoredTlc ? "medium" : "exploratory",
    rationale: hasAnchoredTlc
      ? `基于实测 TLC (目标斑点 Rf = ${targetTlcSpot!.rf.toFixed(2)}) 按 Snyder 溶剂强度法则换算至 Still 柱层析最佳载样区 Rf ≈ 0.30${normalPhaseModifier ? `；检出酸/碱敏感官能团，建议添加 ${normalPhaseModifier}` : ""}。`
      : `基于目标产物结构极性指数 (${targetPolarity.toFixed(2)}, TPSA = ${targetCompound?.tpsa ?? "-"} Å²) 预估正相硅胶洗脱强度${normalPhaseModifier ? `，并加入 ${normalPhaseModifier} 抑制硅羟基拖尾` : ""}。`,
  };

  // System 2: Petroleum Ether / Acetone (H-Bond Acceptor Orthogonal Selectivity, ideal for Aldehyde vs Alcohol like DFF vs HMF)
  const acetonePct = Math.max(4, Math.min(75, Math.round(etoacStrongPct * 0.84)));
  const peAcetone: EluentRecommendation = {
    systemName: "Petroleum Ether / Acetone (羰基/羟基正交选择性体系)",
    weakSolvent: "Petroleum Ether (60–90 °C)",
    strongSolvent: "Acetone",
    modifier: normalPhaseModifier,
    recommendedStrongPct: acetonePct,
    ratioLabel: formatSolventRatioLabel("PE", "Acetone", acetonePct, normalPhaseModifier),
    predictedTargetRf: 0.31,
    uncertaintyPlusMinusRf: hasAnchoredTlc ? 0.08 : 0.15,
    predictedDeltaRf: Math.round(Math.min(0.45, baseDeltaRf * 1.1) * 100) / 100,
    applicabilityDomain: hasAnchoredTlc
      ? "适用域：正相硅胶跨溶剂族 Snyder 选择性转换（丙酮具强氢键受体选择性，对醛/酮 vs 醇如 DFF/HMF 分辨率更优，跨溶剂族迁移不确定度 ±0.08 Rf）"
      : smilesOnlyDomainLabel,
    confidenceLevel: hasAnchoredTlc ? "medium" : "exploratory",
    rationale:
      "丙酮属于 Snyder VI 族强偶极/氢键受体溶剂，在分离醛酮与醇类副产物（如 DFF 与残余 HMF、二苯甲酮与二苯甲醇）时常提供比乙酸乙酯更尖锐的谱带对称性。",
  };

  // System 3: DCM / MeOH (High-Polarity Normal-Phase System)
  const meohPct = Math.max(1, Math.min(18, Math.round(Math.max(1, (targetPolarity - 0.25) * 16))));
  const dcmMeoh: EluentRecommendation = {
    systemName: "DCM / MeOH (中高极性/强氢键洗脱体系)",
    weakSolvent: "DCM",
    strongSolvent: "MeOH",
    modifier: normalPhaseModifier,
    recommendedStrongPct: meohPct,
    ratioLabel: formatSolventRatioLabel("DCM", "MeOH", meohPct, normalPhaseModifier),
    predictedTargetRf: targetPolarity >= 0.55 ? 0.32 : 0.44,
    uncertaintyPlusMinusRf: hasAnchoredTlc ? 0.09 : 0.16,
    predictedDeltaRf: Math.round(Math.max(0.04, baseDeltaRf * 0.92) * 100) / 100,
    applicabilityDomain:
      "适用域：极性杂环、多羟基化合物、羧酸与有机胺正相硅胶洗脱（TPSA 50–160 Å²；注意 MeOH > 10% 会部分溶解硅胶微粉，洗脱后需过滤）",
    confidenceLevel: targetPolarity >= 0.6 && hasAnchoredTlc ? "high" : targetPolarity >= 0.55 ? "medium" : "exploratory",
    rationale:
      targetPolarity >= 0.55
        ? "体系含有较高极性基团，DCM 提供优良溶解度防止干法/湿法上样析出，微量 MeOH 竞争解吸硅羟基强氢键位点。"
        : "备选高溶解度体系：当粗产物在己烷/乙酸乙酯中溶解度不佳易柱头结晶时选用。",
  };

  // System 4: Reversed-Phase C18 MeCN / H2O (Orthogonal Prep/Flash C18 Reference)
  const mecnPct = Math.max(15, Math.min(90, Math.round(82 - targetPolarity * 68)));
  const rpC18: EluentRecommendation = {
    systemName: "MeCN / H2O (反相 C18 Flash / 制备色谱正交体系)",
    weakSolvent: "H2O (0.1% HCOOH)",
    strongSolvent: "MeCN",
    modifier: "0.1% Formic Acid",
    recommendedStrongPct: mecnPct,
    ratioLabel: `H2O (0.1% HCOOH) / MeCN = ${100 - mecnPct} : ${mecnPct} (v/v, ${mecnPct}% MeCN)`,
    predictedTargetRf: 0.35,
    uncertaintyPlusMinusRf: 0.14,
    predictedDeltaRf: Math.round(Math.max(0.08, minPolarityGap * 1.3) * 100) / 100,
    applicabilityDomain:
      "适用域：反相 C18 键合硅胶柱 / 制备液相（基于疏水性 LogP 反相保留外推，等效薄层参数不确定度 ±0.14，适用于正相共洗脱 ΔRf < 0.08 或强极性水溶体系）",
    confidenceLevel: baseDeltaRf < 0.08 || targetPolarity > 0.78 ? "medium" : "exploratory",
    rationale:
      "反相 C18 按疏水性 (LogP) 洗脱：极性副产物（如 FFCA / HMF）先出峰，目标低极性产物后出峰，与正相硅胶完全正交，适合正相难分离样品。",
  };

  // Rank best system first: if very polar (> 0.68), put DCM/MeOH first, otherwise Hexane/EtOAc first
  if (targetPolarity > 0.68 && !hasAnchoredTlc) {
    return [dcmMeoh, hexEtoac, peAcetone, rpC18];
  }
  return [hexEtoac, peAcetone, dcmMeoh, rpC18];
}

// ============================================================================
// 4. Still Flash Column Chromatography, Gradient & Fraction Planner + Feedback
// ============================================================================

const STANDARD_COLUMN_DIAMETERS_MM = [10, 15, 20, 26, 32, 40, 50, 65, 80] as const;
const STANDARD_FRACTION_TUBE_SIZES_ML = [3, 5, 8, 10, 15, 20, 25, 50] as const;

export function buildColumnChromatographyPlan(params: {
  crudeMassMg: number;
  eluent: EluentRecommendation;
  deltaRf?: number;
  compounds?: readonly SeparationCompoundInput[];
  silicaRatioOverride?: number;
}): ColumnChromatographyPlan {
  const crudeMassMg = Math.max(5, params.crudeMassMg);
  const effectiveDeltaRf = params.deltaRf ?? params.eluent.predictedDeltaRf ?? 0.18;

  // Still (1978) silica-to-sample mass ratio scaling by separation difficulty (Delta Rf)
  const autoRatio =
    effectiveDeltaRf >= 0.2 ? 30 : effectiveDeltaRf >= 0.1 ? 50 : 80;
  const silicaToSampleRatio = params.silicaRatioOverride ?? autoRatio;

  // Silica mass (g) for 200-300 mesh flash silica (minimum 4 g micro-column)
  const silicaMassG = Math.round(Math.max(4, (crudeMassMg / 1000) * silicaToSampleRatio) * 10) / 10;

  // Packed dry bulk density ~0.50 g/mL -> total bed geometric volume = silicaMassG / 0.50 mL
  const bedGeometricVolumeMl = silicaMassG / 0.5;

  // Pick standard column inner diameter (mm) targeting Still optimal bed height 13-18 cm
  let chosenDiameterMm: number = STANDARD_COLUMN_DIAMETERS_MM[0];
  let bestHeightScore = Number.POSITIVE_INFINITY;
  for (const dMm of STANDARD_COLUMN_DIAMETERS_MM) {
    const radiusCm = dMm / 20;
    const areaCm2 = Math.PI * radiusCm * radiusCm;
    const heightCm = bedGeometricVolumeMl / areaCm2;
    // Target 15.5 cm bed height
    const score = Math.abs(heightCm - 15.5) + (heightCm < 9 || heightCm > 24 ? 20 : 0);
    if (score < bestHeightScore) {
      bestHeightScore = score;
      chosenDiameterMm = dMm;
    }
  }

  const radiusCm = chosenDiameterMm / 20;
  const areaCm2 = Math.PI * radiusCm * radiusCm;
  const bedHeightCm = Math.round((bedGeometricVolumeMl / areaCm2) * 10) / 10;

  // 1 Column Volume (CV, mobile-phase dead volume in packed silica ~ 0.72 * bedGeometricVolumeMl = 1.44 mL/g)
  const columnVolumeMl = Math.max(4, Math.round(bedGeometricVolumeMl * 0.72 * 2) / 2);

  // Still rapid flash linear velocity ~ 5.0 cm/min (2.0 in/min) -> volumetric flow = areaCm2 * 5.0 mL/min
  const flowRateMlMin = Math.max(2, Math.round(areaCm2 * 5.0 * 10) / 10);

  // Choose standard fraction test-tube size (~0.25 CV per tube so main peak spans ~5-8 tubes)
  const idealTubeMl = columnVolumeMl * 0.25;
  let fractionSizeMl: number = STANDARD_FRACTION_TUBE_SIZES_ML[0];
  let minTubeDiff = Number.POSITIVE_INFINITY;
  for (const size of STANDARD_FRACTION_TUBE_SIZES_ML) {
    const diff = Math.abs(size - idealTubeMl);
    if (diff < minTubeDiff) {
      minTubeDiff = diff;
      fractionSizeMl = size;
    }
  }

  const equilibrationVolumeMl = Math.round(columnVolumeMl * 2.5 * 10) / 10;

  // Construct 4-step flash elution gradient table in CV and mL
  const basePct = params.eluent.recommendedStrongPct;
  const weakName = params.eluent.weakSolvent.replace(/\s*\(.*\)/, "");
  const strongName = params.eluent.strongSolvent;
  const mod = params.eluent.modifier;

  const step1Pct = Math.max(1, Math.round(basePct * 0.65));
  const step2Pct = basePct;
  const step3Pct = Math.min(100, Math.round(basePct + Math.max(8, basePct * 0.45)));
  const step4Pct = Math.min(100, Math.round(step3Pct + 20));

  const stepSpecs: Array<{ pct: number; cv: number; event: string }> = [
    {
      pct: step1Pct,
      cv: 1.5,
      event: "柱头窄带聚焦上样 & 快移非极性前杂洗脱",
    },
    {
      pct: step2Pct,
      cv: 3.5,
      event: "主洗脱平台（目标产物主峰预计在此区间集中流出，约 2.8–4.6 CV）",
    },
    {
      pct: step3Pct,
      cv: 2.5,
      event: "极性阶跃推进（收尽目标产物拖尾并分离中等极性副产物）",
    },
    {
      pct: step4Pct,
      cv: 2.0,
      event: "高极性冲柱清洗（洗脱强吸附残余底物/极性酸醇副产物以核算物料衡算）",
    },
  ];

  const gradientTable: ColumnGradientStep[] = stepSpecs.map((st, idx) => ({
    stepNumber: idx + 1,
    strongSolventPct: st.pct,
    ratioLabel: formatSolventRatioLabel(weakName, strongName, st.pct, mod),
    columnVolumesCv: st.cv,
    volumeMl: Math.round(st.cv * columnVolumeMl * 10) / 10,
    expectedEvent: st.event,
  }));

  // Estimate target fraction collection window from predicted Target Rf (~0.30 -> retention 1/Rf = 3.33 CV)
  const predRf = Math.max(0.12, Math.min(0.65, params.eluent.predictedTargetRf));
  const centerCv = 1 / predRf;
  const startCv = Math.max(1.4, Math.round((centerCv - 0.75) * 10) / 10);
  const endCv = Math.round((centerCv + 1.15) * 10) / 10;
  const startMl = Math.round(startCv * columnVolumeMl);
  const endMl = Math.round(endCv * columnVolumeMl);
  const startTube = Math.max(1, Math.floor(startMl / fractionSizeMl));
  const endTube = Math.max(startTube + 2, Math.ceil(endMl / fractionSizeMl));

  const targetFractionWindow = `预计目标产物集中于第 ${startTube} – ${endTube} 管（累计洗脱约 ${startCv} – ${endCv} CV / ${startMl} – ${endMl} mL，单管收集 ${fractionSizeMl} mL）`;

  const tlcCheckGuidance = `每收集 2 管在 UV 254 nm（及高锰酸钾/磷钼酸显色）点板追踪；第 ${Math.max(1, startTube - 1)} – ${endTube + 1} 管需逐管点板合并单点纯馏分，边缘交叉管单独旋蒸或并入次批复纯。`;

  const safetyAndPracticalNotes: string[] = [
    `装柱与润湿：称取 ${silicaMassG} g (200–300 目) 硅胶湿法装入 Φ${chosenDiameterMm} mm 层析柱（硅胶床高约 ${bedHeightCm} cm），以 ${equilibrationVolumeMl} mL (2.5 CV) 起始弱洗脱剂加压润湿排尽气泡。`,
    "上样方式：若粗产物在起始低极性展开剂中易析出（如含 HMF/FFCA 或芳胺体系），请采用 1.5–2.0 倍粗品质量的硅藻土或粗硅胶旋干『干法上样』铺成平整薄层，上覆 0.5 cm 石英砂保护层。",
    `气源流速控制：调节加压球或稳压氮气/空气流速至约 ${flowRateMlMin} mL/min（液面下降线速度约 5.0 cm/min），切忌压干硅胶床面。`,
  ];
  if (mod) {
    safetyAndPracticalNotes.push(
      `改性剂预处理：装柱润湿液中即需加入 ${mod} 预先钝化酸性硅羟基，旋蒸合并纯品后可用少量甲苯带蒸或弱碱/水洗除去痕量改性剂。`,
    );
  }

  return {
    stationaryPhase: "正相快速柱层析硅胶 (200–300 目, 40–63 μm, 孔径 60 Å)",
    crudeMassMg,
    silicaToSampleRatio,
    silicaMassG,
    columnDiameterMm: chosenDiameterMm,
    bedHeightCm,
    columnVolumeMl,
    flowRateMlMin,
    fractionSizeMl,
    equilibrationVolumeMl,
    gradientTable,
    targetFractionWindow,
    tlcCheckGuidance,
    safetyAndPracticalNotes,
  };
}

/**
 * Closed-loop Separation Outcome Feedback evaluator: diagnoses tailing, streaking,
 * co-elution, low recovery, or late elution and generates actionable next-batch adjustments.
 */
export function evaluateSeparationFeedback(input: {
  crudeMassMg: number;
  isolatedMassMg?: number;
  isolatedPurityPct?: number;
  observedTargetFractionRange?: string;
  issueEncountered?: SeparationOutcomeFeedback["issueEncountered"];
  notes?: string;
  currentEluent?: EluentRecommendation;
  currentSilicaRatio?: number;
}): SeparationOutcomeFeedback {
  const issue = input.issueEncountered ?? "none";
  const isolatedYieldPct =
    input.isolatedMassMg !== undefined && input.crudeMassMg > 0
      ? Math.round((input.isolatedMassMg / input.crudeMassMg) * 1000) / 10
      : undefined;

  let adjustmentSuggestion: string;
  switch (issue) {
    case "tailing":
      adjustmentSuggestion =
        "检出谱带拖尾 (Tailing)：建议在装柱平衡液与洗脱剂中全程添加 0.5% Et3N（针对碱性胺类）或 0.5% AcOH（针对羧酸/酚类）钝化硅羟基活性位点，并改用硅藻土干法窄带上样。";
      break;
    case "streaking":
      adjustmentSuggestion =
        "检出柱上条带弥散 (Streaking)：通常因上样液极性过强或样品在起始流动相中局部过饱和析出所致；建议改用硅藻土干法上样，降低单柱载样量（硅胶比提升至 ≥ 60:1）并加入 0.5% 极性改性剂。";
      break;
    case "co_elution": {
      const nextRatio = Math.min(100, (input.currentSilicaRatio ?? 50) + 30);
      const nextStrong = Math.max(2, (input.currentEluent?.recommendedStrongPct ?? 25) - 7);
      adjustmentSuggestion = `检出邻近杂质共洗脱 (Co-elution)：建议将硅胶/粗品质量比提高至 ${nextRatio}:1，起始强溶剂比例下调至 ${nextStrong}% 拉长等度保留窗口（目标 Rf 压低至 0.20–0.25），或切换至正交选择性体系（如 PE/Acetone 或反相 C18 MeCN/H2O）。`;
      break;
    }
    case "low_recovery":
      adjustmentSuggestion =
        "检出回收率偏低 (Low Recovery)：目标物可能死吸附于硅胶或发生硅胶弱酸催化分解；建议用 15% MeOH/DCM 追冲 3 CV 核查残留，下次装柱前先用 1% Et3N 预中和硅胶或改用中性氧化铝/C18 反相柱。";
      break;
    case "late_elution": {
      const raised = Math.min(95, (input.currentEluent?.recommendedStrongPct ?? 20) + 12);
      adjustmentSuggestion = `检出出峰过晚/溶剂消耗过大 (Late Elution)：建议将主洗脱平台强溶剂比例上调至 ${raised}%（或改用洗脱能力更强的 DCM/MeOH 体系），缩短保留体积至 3–4 CV。`;
      break;
    }
    case "none":
    default:
      adjustmentSuggestion =
        "分离效果良好：谱带对称且无明显交叉共洗脱，当前洗脱梯度与硅胶配比可直接固化为该反应体系的标准放大纯化规程。";
      break;
  }

  return {
    recordedAt: new Date().toISOString(),
    isolatedMassMg: input.isolatedMassMg,
    isolatedYieldPct,
    isolatedPurityPct: input.isolatedPurityPct,
    observedTargetFractionRange: input.observedTargetFractionRange,
    issueEncountered: issue,
    adjustmentSuggestion,
    notes: input.notes,
  };
}

// ============================================================================
// 5. Complete Separation Plan Builder & Closed-Loop Plan Updater
// ============================================================================

export function buildSeparationPlanPayload(params: {
  separationId?: string;
  projectId: string;
  experimentId?: string;
  title: string;
  crudeMassMg: number;
  compounds: readonly SeparationCompoundInput[];
  tlc?: TlcPlateAnalysis;
  selectedEluentIndex?: number;
  feedback?: SeparationOutcomeFeedback;
  isSyntheticTlc?: boolean;
}): SeparationPlanPayload {
  const warnings: string[] = [];
  const enrichedCompounds = params.compounds.map(enrichCompoundWithSmilesAnalysis);

  for (const c of params.compounds) {
    if (c.smiles && !analyzeCompoundSmiles(c.smiles).valid) {
      warnings.push(`化合物「${c.name}」的 SMILES (${c.smiles}) 未能完整解析，已使用角色默认极性先验。`);
    }
  }

  const calibratedTlc = params.tlc
    ? recalculateTlcFromManualCalibration(params.tlc, enrichedCompounds)
    : undefined;

  if (params.isSyntheticTlc || calibratedTlc?.imageName?.includes("合成校准")) {
    warnings.push(
      "当前 TLC 分析使用的是系统内置『合成校准 TLC 样板 (Synthetic Calibration Fixture)』，仅用于算法校准与流程演示；正式上柱前请上传真实点板照片或实测输入 Rf。",
    );
  }

  if (!calibratedTlc) {
    warnings.push(
      "当前尚未导入实测 TLC 点板数据，洗脱剂推荐仅基于 SMILES 结构极性外推 (±0.14 Rf)，正式装柱前请先用推荐比例进行微板核验。",
    );
  } else if (
    calibratedTlc.nearestImpurityDeltaRf !== undefined &&
    calibratedTlc.nearestImpurityDeltaRf < 0.08
  ) {
    warnings.push(
      `实测最邻近杂质 ΔRf = ${calibratedTlc.nearestImpurityDeltaRf.toFixed(2)} (< 0.08)，常压快速硅胶柱一次完全基线分离难度较高，已自动提高硅胶配比至 80:1 并建议评估正交洗脱体系。`,
    );
  }

  const eluentRecommendations = recommendEluentSystems(enrichedCompounds, calibratedTlc);
  const selectedEluentIndex = Math.max(
    0,
    Math.min(eluentRecommendations.length - 1, params.selectedEluentIndex ?? 0),
  );
  const chosenEluent = eluentRecommendations[selectedEluentIndex];

  const silicaOverride =
    params.feedback?.issueEncountered === "co_elution" ? 80 : undefined;

  const columnPlan = buildColumnChromatographyPlan({
    crudeMassMg: params.crudeMassMg,
    eluent: chosenEluent,
    deltaRf: calibratedTlc?.nearestImpurityDeltaRf ?? chosenEluent.predictedDeltaRf,
    compounds: enrichedCompounds,
    silicaRatioOverride: silicaOverride,
  });

  const now = new Date().toISOString();

  return {
    separationId: params.separationId ?? `sep-${Date.now().toString(36)}`,
    projectId: params.projectId,
    experimentId: params.experimentId,
    title: params.title.trim() || "薄层分析与快速硅胶柱层析纯化方案",
    crudeMassMg: params.crudeMassMg,
    compounds: enrichedCompounds,
    tlc: calibratedTlc,
    eluentRecommendations,
    selectedEluentIndex,
    columnPlan,
    feedback: params.feedback,
    createdAt: now,
    updatedAt: now,
    warnings,
  };
}
