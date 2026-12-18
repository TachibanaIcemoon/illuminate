import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  parseSmilesMolecularGraph,
  validateMolecularValence,
  type SmilesMolecularGraph,
} from "../../shared/scientific-engines/cheminfo/smilesMolecularGraph";
import {
  analyzeFormulaDbeMassPct,
  verifyCombustionAnalysis,
  type CombustionVerificationResult,
  type FormulaDbeMassPctResult,
} from "../../shared/scientific-engines/cheminfo/unsaturationDbeMassPct";
import {
  evaluateAdmeFromSmiles,
  type AdmeProfile,
  type QedDesirabilityComponents,
} from "../../shared/scientific-engines/cheminfo/admeLipinskiTpsaLogp";
import {
  butinaCluster,
  type ButinaClusteringResult,
  type CompoundInput,
} from "../../shared/scientific-engines/cheminfo/morganTanimotoSimilarity";
import {
  ALTONA_SUBSTITUENT_CATALOG,
  KARPLUS_PARAMETER_PRESETS,
  classifyAlkeneCoupling,
  classifyCyclohexaneCoupling,
  classifyKlynePrelogRegion,
  computeKarplusCoupling,
  deriveKarplusParameters,
  solveKarplusDihedral,
  type AlkeneClassificationResult,
  type AltonaSubstituentKey,
  type CyclohexaneClassificationResult,
  type KarplusInverseResult,
  type KarplusModelOptions,
  type KarplusPresetName,
} from "../../shared/scientific-engines/cheminfo/karplusVicinalDihedral";

export type DrawCheminfoTabId = "graph" | "adme" | "similarity" | "karplus";

export interface CheminfoMoleculePreset {
  readonly id: string;
  readonly label: string;
  readonly category: "drug" | "ligand" | "benchmark";
  readonly smiles: string;
  readonly note: string;
}

export const CHEMINFO_MOLECULE_PRESETS: readonly CheminfoMoleculePreset[] = [
  {
    id: "aspirin",
    label: "Aspirin",
    category: "drug",
    smiles: "CC(=O)Oc1ccccc1C(=O)O",
    note: "Acetylsalicylic acid · COX-1/2 inhibitor (C9H8O4, DBE 6)",
  },
  {
    id: "ibuprofen",
    label: "Ibuprofen",
    category: "drug",
    smiles: "CC(C)Cc1ccc(cc1)[C@@H](C)C(=O)O",
    note: "(S)-Ibuprofen · NSAID propionic acid (C13H18O2, DBE 5)",
  },
  {
    id: "sphos",
    label: "SPhos Catalyst Ligand",
    category: "ligand",
    smiles: "COc1cccc(OC)c1c2ccccc2P(C3CCCCC3)C4CCCCC4",
    note: "Buchwald SPhos biaryl dialkylphosphine Pd cross-coupling ligand",
  },
  {
    id: "xphos",
    label: "XPhos Catalyst Ligand",
    category: "ligand",
    smiles: "CC(C)c1cc(C(C)C)c(c2ccccc2P(C3CCCCC3)C4CCCCC4)c(C(C)C)c1",
    note: "Buchwald XPhos triisopropyl biaryl phosphine ligand (beyond-Ro5)",
  },
  {
    id: "caffeine",
    label: "Caffeine",
    category: "benchmark",
    smiles: "Cn1cnc2c1c(=O)n(C)c(=O)n2C",
    note: "Xanthine alkaloid · Even N=4 Nitrogen-Rule benchmark (194 Da)",
  },
  {
    id: "paracetamol",
    label: "Paracetamol",
    category: "benchmark",
    smiles: "CC(=O)Nc1ccc(O)cc1",
    note: "Acetaminophen · Odd N=1 Nitrogen-Rule benchmark (151 Da)",
  },
] as const;

export interface BatchLibraryPreset {
  readonly id: string;
  readonly label: string;
  readonly csvText: string;
  readonly defaultCutoff: number;
}

export const SIMILARITY_LIBRARY_PRESETS: readonly BatchLibraryPreset[] = [
  {
    id: "nsaids",
    label: "NSAID & Analgesic Panel (6)",
    defaultCutoff: 0.35,
    csvText: [
      "Aspirin, CC(=O)Oc1ccccc1C(=O)O",
      "SalicylicAcid, Oc1ccccc1C(=O)O",
      "MethylSalicylate, COC(=O)c1ccccc1O",
      "Ibuprofen, CC(C)Cc1ccc(cc1)[C@@H](C)C(=O)O",
      "Naproxen, COc1ccc2cc([C@@H](C)C(=O)O)ccc2c1",
      "Paracetamol, CC(=O)Nc1ccc(O)cc1",
    ].join("\n"),
  },
  {
    id: "ligands",
    label: "Buchwald Phosphine Ligands (5)",
    defaultCutoff: 0.45,
    csvText: [
      "SPhos, COc1cccc(OC)c1c2ccccc2P(C3CCCCC3)C4CCCCC4",
      "RuPhos, CC(C)Oc1cccc(OC(C)C)c1c2ccccc2P(C3CCCCC3)C4CCCCC4",
      "XPhos, CC(C)c1cc(C(C)C)c(c2ccccc2P(C3CCCCC3)C4CCCCC4)c(C(C)C)c1",
      "CyJohnPhos, c1ccc(c(c1)c2ccccc2)P(C3CCCCC3)C4CCCCC4",
      "PPh3, c1ccc(cc1)P(c2ccccc2)c3ccccc3",
    ].join("\n"),
  },
] as const;

export interface KarplusQuickPreset {
  readonly id: string;
  readonly label: string;
  readonly modelPreset: KarplusPresetName;
  readonly observedJHz: number;
  readonly forwardPhiDeg: number;
  readonly substituents: readonly (AltonaSubstituentKey | "none")[];
  readonly includeEndocyclic: boolean;
  readonly batchCsv: string;
}

export const KARPLUS_QUICK_PRESETS: readonly KarplusQuickPreset[] = [
  {
    id: "pyranose-ax-ax",
    label: "Pyranose trans-Diaxial (10.2 Hz)",
    modelPreset: "altona1980",
    observedJHz: 10.2,
    forwardPhiDeg: 176,
    substituents: ["OH", "OR", "none", "none"],
    includeEndocyclic: true,
    batchCsv: "H1-H2_ax_ax, 10.2\nH2-H3_ax_eq, 3.8\nH3-H4_eq_eq, 1.9",
  },
  {
    id: "chair-ax-eq",
    label: "Cyclohexane cis-Ax-Eq (3.8 Hz)",
    modelPreset: "altona1980",
    observedJHz: 3.8,
    forwardPhiDeg: 58,
    substituents: ["OH", "Me", "none", "none"],
    includeEndocyclic: true,
    batchCsv: "H2ax-H3eq, 3.8\nH3eq-H4ax, 4.1\nH4ax-H5ax, 11.1",
  },
  {
    id: "alkene-trans",
    label: "(E)-Disubstituted Alkene (15.8 Hz)",
    modelPreset: "alkeneSp2",
    observedJHz: 15.8,
    forwardPhiDeg: 180,
    substituents: ["aryl", "carbonyl", "none", "none"],
    includeEndocyclic: false,
    batchCsv: "Cinnamate_E, 15.8\nStilbene_Z, 11.2\nEnolEther_Z, 6.6",
  },
  {
    id: "enol-cis",
    label: "(Z)-Vinyl Ether (6.8 Hz)",
    modelPreset: "alkeneSp2",
    observedJHz: 6.8,
    forwardPhiDeg: 0,
    substituents: ["OMe", "alkyl", "none", "none"],
    includeEndocyclic: false,
    batchCsv: "VinylEther_Z, 6.8\nVinylEther_E, 14.1",
  },
  {
    id: "peptide-hn-ha",
    label: "Peptide HN-Hα β-Sheet (8.9 Hz)",
    modelPreset: "pardiPeptide1984",
    observedJHz: 8.9,
    forwardPhiDeg: 155,
    substituents: ["none", "none", "none", "none"],
    includeEndocyclic: false,
    batchCsv: "Val3_beta, 8.9\nAla7_alpha, 4.4\nGly10_loop, 6.7",
  },
] as const;

export interface DrawCheminfoInspectorPanelProps {
  readonly initialSmiles?: string;
  readonly initialTab?: DrawCheminfoTabId;
  readonly defaultCollapsed?: boolean;
  readonly initialLibraryText?: string;
  readonly initialObservedJHz?: number;
  readonly onSelectSmiles?: (smiles: string) => void;
}

export interface ParsedBatchCouplingRow {
  readonly label: string;
  readonly observedJHz: number;
  readonly inverse: KarplusInverseResult;
  readonly cyclohexane: CyclohexaneClassificationResult;
  readonly alkene: AlkeneClassificationResult;
}

/**
 * Parses multi-row CSV, TSV, or line-delimited compound rows (`ID, SMILES` | `ID\tSMILES` | `SMILES`).
 */
export function parseMultiRowSmilesLibrary(rawText: string): CompoundInput[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const items: CompoundInput[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let id = `Mol_${i + 1}`;
    let smiles = line;

    if (line.includes("\t")) {
      const parts = line.split("\t").map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        // Detect header row like "ID\tSMILES"
        if (
          i === 0 &&
          /^id|name|compound|label$/i.test(parts[0]!) &&
          /^smiles$/i.test(parts[1]!)
        ) {
          continue;
        }
        id = parts[0]!;
        smiles = parts[1]!;
      }
    } else if (line.includes(",")) {
      const commaIdx = line.indexOf(",");
      const left = line.slice(0, commaIdx).trim();
      const right = line.slice(commaIdx + 1).trim();
      if (
        i === 0 &&
        /^id|name|compound|label$/i.test(left) &&
        /^smiles$/i.test(right)
      ) {
        continue;
      }
      if (left && right) {
        id = left;
        smiles = right;
      }
    } else if (/\s+/.test(line)) {
      const tokens = line.split(/\s+/);
      if (tokens.length >= 2) {
        smiles = tokens[0]!;
        id = tokens.slice(1).join("_");
      }
    }

    if (smiles.length > 0) {
      items.push({ id, smiles });
    }
  }
  return items;
}

/**
 * Parses CSV/TSV combustion microanalysis text such as `C, 60.00\nH, 4.48` or `C=60.00, H=4.48`.
 */
export function parseCombustionCsv(rawText: string): Record<string, number> {
  const result: Record<string, number> = {};
  const trimmed = rawText.trim();
  if (!trimmed) return result;

  const segments = trimmed.split(/[\r\n;]+/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    // Support "C: 60.00, H: 4.48" on single line or "C, 60.00" per row
    if (/[=:]/.test(seg)) {
      const pairs = seg.split(/[,\t]+/).map((p) => p.trim()).filter(Boolean);
      for (const pair of pairs) {
        const m = /^([A-Z][a-z]?)\s*[=:]\s*([+-]?\d+(?:\.\d+)?)$/.exec(pair);
        if (m && m[1] && m[2]) {
          result[m[1]] = Number.parseFloat(m[2]);
        }
      }
    } else {
      const parts = seg.split(/[,\t\s]+/).map((p) => p.trim()).filter(Boolean);
      if (parts.length === 2 && /^[A-Z][a-z]?$/.test(parts[0]!)) {
        const val = Number.parseFloat(parts[1]!);
        if (Number.isFinite(val)) {
          result[parts[0]!] = val;
        }
      }
    }
  }
  return result;
}

/**
 * Parses multi-row CSV/TSV vicinal coupling table (`ProtonPair, J_Hz`).
 */
export function parseCouplingBatchCsv(
  rawText: string,
  karplusOptions: KarplusModelOptions,
  cyclohexaneSubs: readonly AltonaSubstituentKey[],
  includeEndocyclicCarbons: boolean,
  alkeneSubs: readonly AltonaSubstituentKey[],
): ParsedBatchCouplingRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  const rows: ParsedBatchCouplingRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const parts = line.split(/[,\t]+/).map((p) => p.trim()).filter(Boolean);
    let label = `Pair_${i + 1}`;
    let jVal = Number.NaN;

    if (parts.length >= 2) {
      if (i === 0 && /j|hz/i.test(parts[1]!) && Number.isNaN(Number.parseFloat(parts[1]!))) {
        continue;
      }
      label = parts[0]!;
      jVal = Number.parseFloat(parts[1]!);
    } else if (parts.length === 1) {
      jVal = Number.parseFloat(parts[0]!);
    }

    if (!Number.isFinite(jVal)) continue;

    rows.push({
      label,
      observedJHz: jVal,
      inverse: solveKarplusDihedral(jVal, karplusOptions),
      cyclohexane: classifyCyclohexaneCoupling(jVal, {
        substituents: cyclohexaneSubs,
        includeEndocyclicCarbons,
      }),
      alkene: classifyAlkeneCoupling(jVal, {
        substituents: alkeneSubs,
      }),
    });
  }
  return rows;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

/**
 * Generates an SVG horizontal composition chart for Elemental Mass-% (`%C, %H, %N, %O, ...`).
 */
export function buildElementalMassPctSvg(analysis: FormulaDbeMassPctResult): string {
  const items = analysis.composition;
  const width = 520;
  const rowH = 28;
  const topPad = 28;
  const height = Math.max(90, topPad + items.length * rowH + 16);
  const palette = ["#2563eb", "#0ea5e9", "#3b82f6", "#6366f1", "#14b8a6", "#0284c7"];

  const bars = items
    .map((entry, idx) => {
      const y = topPad + idx * rowH;
      const maxBarW = 300;
      const barW = Math.max(2, (Math.min(100, entry.massPercent) / 100) * maxBarW);
      const color = palette[idx % palette.length]!;
      return [
        `<text x="14" y="${y + 16}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="12" font-weight="600" fill="#1e3a8a">${escapeXml(entry.symbol)} (${entry.count})</text>`,
        `<rect x="92" y="${y + 4}" width="${maxBarW}" height="16" rx="6" fill="#eff6ff" stroke="#bfdbfe" stroke-width="1"/>`,
        `<rect x="92" y="${y + 4}" width="${barW.toFixed(1)}" height="16" rx="6" fill="${color}"/>`,
        `<text x="404" y="${y + 16}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="12" fill="#0f172a">${entry.massPercent.toFixed(2)}% (${entry.molarMassContribution.toFixed(2)} g/mol)</text>`,
      ].join("");
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>
    <text x="14" y="19" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11" font-weight="700" fill="#1d4ed8">Elemental Mass-% Composition · ${escapeXml(analysis.hillFormula)}</text>
    ${bars}
  </svg>`;
}

/**
 * Generates an 8-axis Bickerton QED desirability bar chart SVG (`0..1`).
 */
export function buildQedDesirabilitySvg(profile: AdmeProfile): string {
  const entries: ReadonlyArray<{ label: string; key: keyof QedDesirabilityComponents; raw: string }> = [
    { label: "MW", key: "mw", raw: `${profile.mw.toFixed(1)} Da` },
    { label: "cLogP", key: "cLogP", raw: profile.cLogP.toFixed(2) },
    { label: "TPSA", key: "tpsa", raw: `${profile.tpsa.toFixed(1)} Å²` },
    { label: "HBD", key: "hbd", raw: `${profile.donorAtomCount} ctr` },
    { label: "HBA", key: "hba", raw: `${profile.acceptorAtomCount} ctr` },
    { label: "RotBonds", key: "rotatableBonds", raw: `${profile.rotatableBonds}` },
    { label: "AromRings", key: "aromaticRings", raw: `${profile.aromaticRingCount}` },
    { label: "Alerts", key: "structuralAlerts", raw: `${profile.structuralAlerts.length}` },
  ];

  const width = 540;
  const height = 248;
  const barStart = 90;
  const maxW = 290;

  const rows = entries
    .map((item, idx) => {
      const y = 32 + idx * 25;
      const score = profile.qedComponents[item.key];
      const w = Math.max(3, score * maxW);
      const fill = score >= 0.67 ? "#2563eb" : score >= 0.45 ? "#0284c7" : "#f59e0b";
      return [
        `<text x="14" y="${y + 13}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11.5" font-weight="600" fill="#1e3a8a">${escapeXml(item.label)}</text>`,
        `<rect x="${barStart}" y="${y + 2}" width="${maxW}" height="14" rx="5" fill="#eff6ff" stroke="#dbeafe" stroke-width="1"/>`,
        `<rect x="${barStart}" y="${y + 2}" width="${w.toFixed(1)}" height="14" rx="5" fill="${fill}"/>`,
        `<text x="${barStart + maxW + 10}" y="${y + 13}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11" fill="#0f172a">d=${score.toFixed(3)} (${escapeXml(item.raw)})</text>`,
      ].join("");
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>
    <text x="14" y="20" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11.5" font-weight="700" fill="#1d4ed8">Bickerton QED Desirability Profile · Weighted QED = ${profile.qed.toFixed(3)} (${escapeXml(profile.qedClass)})</text>
    ${rows}
  </svg>`;
}

/**
 * Generates an N x N Tanimoto / Dice Similarity Heatmap SVG.
 */
export function buildSimilarityHeatmapSvg(
  clustering: ButinaClusteringResult,
  metric: "tanimoto" | "dice",
): string {
  const ids = clustering.matrix.ids;
  const mat = metric === "tanimoto" ? clustering.matrix.tanimotoMatrix : clustering.matrix.diceMatrix;
  const n = Math.min(ids.length, 10);
  const cell = n <= 6 ? 44 : 34;
  const leftPad = 108;
  const topPad = 56;
  const width = Math.max(360, leftPad + n * cell + 36);
  const height = Math.max(180, topPad + n * cell + 26);

  const cells: string[] = [];
  for (let r = 0; r < n; r++) {
    const rowLabel = ids[r]!.slice(0, 13);
    cells.push(
      `<text x="${leftPad - 8}" y="${topPad + r * cell + cell * 0.62}" text-anchor="end" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10.5" font-weight="600" fill="#1e3a8a">${escapeXml(rowLabel)}</text>`,
    );
    cells.push(
      `<text x="${leftPad + r * cell + cell * 0.5}" y="${topPad - 8}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" font-weight="600" fill="#1e3a8a">${escapeXml(ids[r]!.slice(0, 6))}</text>`,
    );
    for (let c = 0; c < n; c++) {
      const v = mat[r]?.[c] ?? 0;
      const alpha = (0.1 + 0.85 * Math.max(0, Math.min(1, v))).toFixed(2);
      const textFill = v >= 0.58 ? "#ffffff" : "#0f172a";
      const x = leftPad + c * cell;
      const y = topPad + r * cell;
      cells.push(
        `<rect x="${x}" y="${y}" width="${cell - 2}" height="${cell - 2}" rx="5" fill="rgba(37,99,235,${alpha})" stroke="#dbeafe" stroke-width="0.8"/>`,
      );
      cells.push(
        `<text x="${x + (cell - 2) / 2}" y="${y + (cell - 2) * 0.6}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" font-weight="600" fill="${textFill}">${v.toFixed(2)}</text>`,
      );
    }
  }

  const titleMetric = metric === "tanimoto" ? "Tanimoto" : "Sørensen-Dice";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>
    <text x="14" y="20" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11.5" font-weight="700" fill="#1d4ed8">1024-Bit Morgan ECFP ${titleMetric} Matrix (Cutoff = ${clustering.similarityCutoff.toFixed(2)})</text>
    ${cells.join("")}
  </svg>`;
}

/**
 * Generates the Karplus-Altona 3J_HH(phi) vs Dihedral Angle [0..180 deg] SVG curve with solved torsion roots.
 */
export function buildKarplusCurveSvg(
  inverse: KarplusInverseResult,
  forwardPhiDeg: number,
  forwardJHz: number,
): string {
  const width = 540;
  const height = 240;
  const padL = 48;
  const padR = 22;
  const padT = 30;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const params = inverse.parameters;
  const yMax = Math.max(18, Math.ceil(Math.max(params.jMaxHz, inverse.observedJHz) + 2));
  const yMin = Math.min(0, Math.floor(params.jMinHz - 0.5));
  const ySpan = Math.max(1, yMax - yMin);

  const xOf = (phi: number) => padL + (Math.max(0, Math.min(180, phi)) / 180) * plotW;
  const yOf = (j: number) => padT + plotH - ((j - yMin) / ySpan) * plotH;

  const pts: string[] = [];
  for (let phi = 0; phi <= 180; phi += 2) {
    const rad = (phi * Math.PI) / 180;
    const c = Math.cos(rad);
    const j = params.A * c * c + params.B * c + params.C;
    pts.push(`${xOf(phi).toFixed(1)},${yOf(j).toFixed(1)}`);
  }

  const obsY = yOf(Math.max(yMin, Math.min(yMax, inverse.observedJHz)));
  const branchMarkers = inverse.branches
    .map((b) => {
      const bx = xOf(b.phiDeg);
      const by = yOf(b.predictedJHz);
      return [
        `<line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#1d4ed8" stroke-width="1.3" stroke-dasharray="3,3"/>`,
        `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4.5" fill="#2563eb" stroke="#ffffff" stroke-width="1.5"/>`,
        `<text x="${bx.toFixed(1)}" y="${Math.max(padT + 12, by - 8).toFixed(1)}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" font-weight="700" fill="#1e40af">${b.phiDeg.toFixed(1)}°</text>`,
      ].join("");
    })
    .join("");

  const fx = xOf(forwardPhiDeg);
  const fy = yOf(forwardJHz);

  const xTicks = [0, 30, 60, 90, 120, 150, 180]
    .map((deg) => {
      const tx = xOf(deg);
      return [
        `<line x1="${tx.toFixed(1)}" y1="${padT}" x2="${tx.toFixed(1)}" y2="${padT + plotH}" stroke="#e2e8f0" stroke-width="0.8"/>`,
        `<text x="${tx.toFixed(1)}" y="${padT + plotH + 15}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" fill="#475569">${deg}°</text>`,
      ].join("");
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>
    <text x="14" y="19" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11.5" font-weight="700" fill="#1d4ed8">Karplus-Altona ³J_HH(φ) Curve · A=${params.A.toFixed(2)}, B=${params.B.toFixed(2)}, C=${params.C.toFixed(2)} Hz</text>
    ${xTicks}
    <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1.2"/>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1.2"/>
    <line x1="${padL}" y1="${obsY.toFixed(1)}" x2="${padL + plotW}" y2="${obsY.toFixed(1)}" stroke="#0ea5e9" stroke-width="1.3" stroke-dasharray="5,3"/>
    <text x="${padL + 6}" y="${Math.max(padT + 11, obsY - 4).toFixed(1)}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" font-weight="600" fill="#0284c7">Obs J = ${inverse.observedJHz.toFixed(2)} Hz</text>
    <polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${pts.join(" ")}"/>
    <circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="4" fill="#0ea5e9" stroke="#ffffff" stroke-width="1.3"/>
    ${branchMarkers}
    <text x="${padL + plotW / 2}" y="${height - 5}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10.5" font-weight="600" fill="#334155">Dihedral Torsion Angle φ (sp · sc · ac · ap)</text>
  </svg>`;
}

const CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  background: "linear-gradient(180deg, rgba(255,255,255,0.94) 0%, rgba(241,247,255,0.92) 100%)",
  boxShadow: "0 10px 28px rgba(37,99,235,0.08), inset 0 1px 0 rgba(255,255,255,0.85)",
  backdropFilter: "blur(18px)",
  padding: 16,
  color: "#0f172a",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif",
  marginTop: 12,
};

const KPI_CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  background: "rgba(255,255,255,0.86)",
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const INPUT_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.24)",
  borderRadius: 8,
  padding: "6px 10px",
  fontSize: 12.5,
  background: "#ffffff",
  color: "#0f172a",
  width: "100%",
  boxSizing: "border-box",
};

const SUB_PANEL_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.13)",
  borderRadius: 12,
  background: "rgba(255,255,255,0.82)",
  padding: 12,
};

export function DrawCheminfoInspectorPanel({
  initialSmiles,
  initialTab = "graph",
  defaultCollapsed = false,
  initialLibraryText,
  initialObservedJHz = 10.2,
  onSelectSmiles,
}: DrawCheminfoInspectorPanelProps) {
  const defaultSmiles =
    initialSmiles && initialSmiles.trim().length > 0
      ? initialSmiles.trim()
      : CHEMINFO_MOLECULE_PRESETS[0]!.smiles;

  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<DrawCheminfoTabId>(initialTab);
  const [smiles, setSmiles] = useState<string>(defaultSmiles);

  useEffect(() => {
    if (initialSmiles && initialSmiles.trim().length > 0) {
      setSmiles(initialSmiles.trim());
    }
  }, [initialSmiles]);

  // Sub-tab 1 state: OpenSMILES Graph, DBE & Mass-%
  const [allowRadicals, setAllowRadicals] = useState<boolean>(false);
  const [formulaOverride, setFormulaOverride] = useState<string>("");
  const [combustionCsv, setCombustionCsv] = useState<string>("C, 60.00\nH, 4.48");
  const [combustionTolerance, setCombustionTolerance] = useState<number>(0.4);

  // Sub-tab 2 state: ADME, Ro5, Veber, TPSA, cLogP & QED
  const [desalt, setDesalt] = useState<boolean>(true);
  const [includeSpTpsa, setIncludeSpTpsa] = useState<boolean>(false);

  // Sub-tab 3 state: Multi-SMILES Morgan ECFP4 Tanimoto & Butina Clustering
  const [libraryText, setLibraryText] = useState<string>(
    initialLibraryText ?? SIMILARITY_LIBRARY_PRESETS[0]!.csvText,
  );
  const [morganRadius, setMorganRadius] = useState<number>(2);
  const [morganNBits, setMorganNBits] = useState<number>(1024);
  const [butinaCutoff, setButinaCutoff] = useState<number>(0.35);
  const [matrixMetric, setMatrixMetric] = useState<"tanimoto" | "dice">("tanimoto");

  // Sub-tab 4 state: Karplus-Altona Vicinal 3J_HH <-> Dihedral & Stereo Solver
  const [karplusPreset, setKarplusPreset] = useState<KarplusPresetName>("altona1980");
  const [observedJHz, setObservedJHz] = useState<number>(initialObservedJHz);
  const [forwardPhiDeg, setForwardPhiDeg] = useState<number>(176);
  const [sub1, setSub1] = useState<AltonaSubstituentKey | "none">("OH");
  const [sub2, setSub2] = useState<AltonaSubstituentKey | "none">("OR");
  const [sub3, setSub3] = useState<AltonaSubstituentKey | "none">("none");
  const [sub4, setSub4] = useState<AltonaSubstituentKey | "none">("none");
  const [includeEndocyclic, setIncludeEndocyclic] = useState<boolean>(true);
  const [couplingBatchCsv, setCouplingBatchCsv] = useState<string>(
    KARPLUS_QUICK_PRESETS[0]!.batchCsv,
  );

  const handleLoadMoleculePreset = (presetSmiles: string) => {
    setSmiles(presetSmiles);
    setFormulaOverride("");
    onSelectSmiles?.(presetSmiles);
  };

  // 1. OpenSMILES Graph & Formula DBE / Mass-% calculation
  const graphEvaluation = useMemo((): {
    graph: SmilesMolecularGraph | null;
    valenceAudit: { isValid: boolean; violationCount: number };
    formulaResult: FormulaDbeMassPctResult | null;
    combustionResult: CombustionVerificationResult | null;
    error: string | null;
  } => {
    try {
      const parsedGraph = parseSmilesMolecularGraph(smiles, { allowRadicals });
      const audit = validateMolecularValence(parsedGraph);
      const targetFormula =
        formulaOverride.trim().length > 0 ? formulaOverride.trim() : parsedGraph.hillFormula;
      const formulaRes = analyzeFormulaDbeMassPct(targetFormula);

      let combRes: CombustionVerificationResult | null = null;
      const measuredMap = parseCombustionCsv(combustionCsv);
      if (Object.keys(measuredMap).length > 0) {
        try {
          combRes = verifyCombustionAnalysis(
            targetFormula,
            measuredMap,
            combustionTolerance > 0 ? combustionTolerance : 0.4,
          );
        } catch {
          combRes = null;
        }
      }

      return {
        graph: parsedGraph,
        valenceAudit: {
          isValid: audit.isValid,
          violationCount: audit.violations.length,
        },
        formulaResult: formulaRes,
        combustionResult: combRes,
        error: null,
      };
    } catch (err) {
      return {
        graph: null,
        valenceAudit: { isValid: false, violationCount: 0 },
        formulaResult: null,
        combustionResult: null,
        error: err instanceof Error ? err.message : "Failed to parse SMILES string.",
      };
    }
  }, [smiles, allowRadicals, formulaOverride, combustionCsv, combustionTolerance]);

  // 2. ADME Drug-Likeness calculation
  const admeEvaluation = useMemo((): {
    profile: AdmeProfile | null;
    error: string | null;
  } => {
    try {
      const profile = evaluateAdmeFromSmiles(smiles, {
        desalt,
        includeSulfurPhosphorusInTpsa: includeSpTpsa,
      });
      return { profile, error: null };
    } catch (err) {
      return {
        profile: null,
        error: err instanceof Error ? err.message : "ADME evaluation failed.",
      };
    }
  }, [smiles, desalt, includeSpTpsa]);

  // 3. Multi-SMILES Morgan ECFP4 & Butina Clustering calculation
  const similarityEvaluation = useMemo((): {
    compounds: CompoundInput[];
    clustering: ButinaClusteringResult | null;
    error: string | null;
  } => {
    try {
      const compounds = parseMultiRowSmilesLibrary(libraryText);
      if (compounds.length === 0) {
        return {
          compounds: [],
          clustering: null,
          error: "Paste at least one SMILES row (CSV, TSV, or one SMILES per line).",
        };
      }
      const safeCutoff = Math.max(0, Math.min(1, Number.isFinite(butinaCutoff) ? butinaCutoff : 0.5));
      const clustering = butinaCluster(compounds, {
        radius: morganRadius,
        nBits: morganNBits,
        similarityCutoff: safeCutoff,
        deduplicateSubstructures: true,
      });
      return { compounds, clustering, error: null };
    } catch (err) {
      return {
        compounds: [],
        clustering: null,
        error: err instanceof Error ? err.message : "Morgan fingerprint / Butina clustering error.",
      };
    }
  }, [libraryText, morganRadius, morganNBits, butinaCutoff]);

  // 4. Karplus-Altona Vicinal 3J_HH & Stereochemistry calculation
  const karplusEvaluation = useMemo(() => {
    const activeSubs: AltonaSubstituentKey[] = [sub1, sub2, sub3, sub4].filter(
      (s): s is AltonaSubstituentKey => s !== "none",
    );
    const safeJ = Number.isFinite(observedJHz) ? observedJHz : 7.0;
    const safePhi = Number.isFinite(forwardPhiDeg) ? forwardPhiDeg : 60.0;

    const modelOptions: KarplusModelOptions = {
      preset: karplusPreset,
      ...(activeSubs.length > 0 ? { substituents: activeSubs } : {}),
    };

    const parameters = deriveKarplusParameters(modelOptions);
    const forwardJHz = computeKarplusCoupling(safePhi, modelOptions);
    const forwardRegion = classifyKlynePrelogRegion(safePhi);
    const inverse = solveKarplusDihedral(safeJ, modelOptions);

    // Note: cyclohexane allows up to 4 substituents (auto-padded with up to 2 endocyclic carbons if enabled)
    const chairSubs = includeEndocyclic ? activeSubs.slice(0, 2) : activeSubs.slice(0, 4);
    const cyclohexane = classifyCyclohexaneCoupling(safeJ, {
      substituents: chairSubs,
      includeEndocyclicCarbons: includeEndocyclic,
    });

    // Note: sp2 HC=CH alkene carries at most 2 non-H substituents
    const alkeneSubs = activeSubs.filter((s) => s !== "H").slice(0, 2);
    const alkene = classifyAlkeneCoupling(safeJ, {
      ...(alkeneSubs.length > 0 ? { substituents: alkeneSubs } : {}),
    });

    const batchRows = parseCouplingBatchCsv(
      couplingBatchCsv,
      modelOptions,
      chairSubs,
      includeEndocyclic,
      alkeneSubs,
    );

    return {
      activeSubs,
      parameters,
      forwardJHz,
      forwardRegion,
      inverse,
      cyclohexane,
      alkene,
      batchRows,
    };
  }, [
    karplusPreset,
    observedJHz,
    forwardPhiDeg,
    sub1,
    sub2,
    sub3,
    sub4,
    includeEndocyclic,
    couplingBatchCsv,
  ]);

  const tabDefinitions: ReadonlyArray<{ id: DrawCheminfoTabId; label: string }> = [
    { id: "graph", label: "1. OpenSMILES, DBE & Mass-%" },
    { id: "adme", label: "2. ADME, Ro5, TPSA & QED" },
    { id: "similarity", label: "3. Morgan ECFP4 & Butina" },
    { id: "karplus", label: "4. Karplus ³J_HH & Stereo" },
  ];

  const substituentKeys = Object.keys(ALTONA_SUBSTITUENT_CATALOG) as AltonaSubstituentKey[];

  const headerBadgeText = graphEvaluation.graph
    ? `${graphEvaluation.graph.hillFormula} · ${
        graphEvaluation.graph.isValidValence ? "Valence OK" : "Valence Alert"
      }${
        graphEvaluation.formulaResult
          ? ` · DBE ${graphEvaluation.formulaResult.dbe} · ${graphEvaluation.formulaResult.molarMass.toFixed(2)} g/mol`
          : ""
      }`
    : "SMILES Parse Alert";

  return (
    <section
      aria-label="SMILES Cheminformatics, ADME & Karplus Inspector"
      style={CARD_STYLE}
    >
      {/* Collapsible Liquid Glass Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "3px 9px",
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 700,
              background: "rgba(37,99,235,0.12)",
              color: "#1d4ed8",
              letterSpacing: 0.2,
            }}
          >
            /draw Cheminfo
          </span>
          <strong style={{ fontSize: 14.5, color: "#0f172a" }}>
            SMILES Molecular Graph, ADME Drug-Likeness &amp; Karplus Conformational Inspector
          </strong>
          <span
            style={{
              fontSize: 11.5,
              padding: "2px 9px",
              borderRadius: 999,
              background: graphEvaluation.graph?.isValidValence
                ? "rgba(22,163,74,0.12)"
                : "rgba(220,38,38,0.12)",
              color: graphEvaluation.graph?.isValidValence ? "#15803d" : "#b91c1c",
              fontWeight: 600,
            }}
          >
            {headerBadgeText}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-expanded={!collapsed}
          style={{
            border: "1px solid rgba(37,99,235,0.22)",
            borderRadius: 999,
            background: "#ffffff",
            color: "#1d4ed8",
            fontSize: 12,
            fontWeight: 600,
            padding: "5px 12px",
            cursor: "pointer",
          }}
        >
          {collapsed ? "Expand Workbench" : "Collapse"}
        </button>
      </div>

      {!collapsed && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Global SMILES Bar + 1-Click Scientific Presets */}
          <div style={SUB_PANEL_STYLE}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(240px, 1fr)",
                gap: 8,
              }}
            >
              <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                Active OpenSMILES Structure
                <input
                  type="text"
                  aria-label="Active OpenSMILES Input"
                  value={smiles}
                  onChange={(e) => setSmiles(e.target.value)}
                  placeholder="Enter OpenSMILES (e.g. CC(=O)Oc1ccccc1C(=O)O)"
                  style={{ ...INPUT_STYLE, marginTop: 4, fontFamily: "monospace" }}
                />
              </label>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>
                  1-Click Presets:
                </span>
                {CHEMINFO_MOLECULE_PRESETS.map((preset) => {
                  const isCurrent = smiles.trim() === preset.smiles;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.note}
                      onClick={() => handleLoadMoleculePreset(preset.smiles)}
                      style={{
                        border: isCurrent
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.2)",
                        borderRadius: 999,
                        padding: "3px 10px",
                        fontSize: 11.5,
                        fontWeight: 600,
                        background: isCurrent ? "#2563eb" : "rgba(239,246,255,0.9)",
                        color: isCurrent ? "#ffffff" : "#1e40af",
                        cursor: "pointer",
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="Cheminformatics Inspector Tabs"
            style={{
              display: "flex",
              gap: 6,
              flexWrap: "wrap",
              padding: 4,
              borderRadius: 12,
              background: "rgba(37,99,235,0.07)",
              border: "1px solid rgba(37,99,235,0.12)",
            }}
          >
            {tabDefinitions.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    border: selected ? "1px solid rgba(37,99,235,0.3)" : "1px solid transparent",
                    borderRadius: 9,
                    padding: "6px 12px",
                    fontSize: 12,
                    fontWeight: 600,
                    background: selected ? "#2563eb" : "transparent",
                    color: selected ? "#ffffff" : "#1e3a8a",
                    cursor: "pointer",
                    boxShadow: selected ? "0 2px 8px rgba(37,99,235,0.22)" : "none",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* SUB-TAB 1: OpenSMILES Graph, Valence Audit, Hill Formula, DBE, Nitrogen Rule & Elemental Mass-% */}
          {activeTab === "graph" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  ...SUB_PANEL_STYLE,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: 10,
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                  Optional Formula / Adduct Override
                  <input
                    type="text"
                    aria-label="Formula Override"
                    value={formulaOverride}
                    onChange={(e) => setFormulaOverride(e.target.value)}
                    placeholder="Blank = SMILES Hill formula (or e.g. C9H8O4·0.5H2O)"
                    style={{ ...INPUT_STYLE, marginTop: 4 }}
                  />
                </label>

                <label
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#1e3a8a",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    paddingTop: 18,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={allowRadicals}
                    onChange={(e) => setAllowRadicals(e.target.checked)}
                  />
                  Allow Bracket Radicals / Sub-Valence
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                  ACS Microanalysis Tolerance (±%)
                  <input
                    type="number"
                    step="0.05"
                    min="0.05"
                    max="2.0"
                    aria-label="Combustion Tolerance"
                    value={combustionTolerance}
                    onChange={(e) => setCombustionTolerance(Number.parseFloat(e.target.value) || 0.4)}
                    style={{ ...INPUT_STYLE, marginTop: 4 }}
                  />
                </label>
              </div>

              {graphEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(220,38,38,0.08)",
                    border: "1px solid rgba(220,38,38,0.25)",
                    color: "#b91c1c",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  {graphEvaluation.error}
                </div>
              )}

              {graphEvaluation.graph && graphEvaluation.formulaResult && (
                <>
                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        IUPAC Hill Formula
                      </span>
                      <strong style={{ fontSize: 16, color: "#1d4ed8" }}>
                        {graphEvaluation.formulaResult.hillFormula}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Charge: {graphEvaluation.graph.netCharge} · Components:{" "}
                        {graphEvaluation.graph.connectedComponents}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Valence &amp; Kekulé Audit
                      </span>
                      <strong
                        style={{
                          fontSize: 15,
                          color: graphEvaluation.valenceAudit.isValid ? "#15803d" : "#b91c1c",
                        }}
                      >
                        {graphEvaluation.valenceAudit.isValid
                          ? "PASS (0 Violations)"
                          : `ALERT (${graphEvaluation.valenceAudit.violationCount} Violation)`}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {graphEvaluation.graph.atoms.length} explicit nodes ·{" "}
                        {graphEvaluation.graph.bonds.length} bonds
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Unsaturation (DBE / IHD)
                      </span>
                      <strong style={{ fontSize: 16, color: "#0f172a" }}>
                        DBE = {graphEvaluation.formulaResult.dbe}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Rings: {graphEvaluation.graph.ringCount} ·{" "}
                        {graphEvaluation.formulaResult.unsaturation.electronParityClassification}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Exact &amp; Molar Mass
                      </span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        {graphEvaluation.formulaResult.molarMass.toFixed(3)} g/mol
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Exact: {graphEvaluation.formulaResult.monoisotopicMass.toFixed(5)} Da
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        MS Nitrogen Rule
                      </span>
                      <strong
                        style={{
                          fontSize: 14.5,
                          color: graphEvaluation.formulaResult.nitrogenRule.obeysClassicNitrogenRule
                            ? "#1d4ed8"
                            : "#b45309",
                        }}
                      >
                        N={graphEvaluation.formulaResult.nitrogenRule.nitrogenCount} (
                        {graphEvaluation.formulaResult.nitrogenRule.nitrogenParity}) ·{" "}
                        {graphEvaluation.formulaResult.nominalMass} Da (
                        {graphEvaluation.formulaResult.nitrogenRule.nominalMassParity})
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        [M+H]+ m/z{" "}
                        {graphEvaluation.formulaResult.nitrogenRule.expectedProtonatedAdductNominalMz}{" "}
                        · [M-H]- m/z{" "}
                        {
                          graphEvaluation.formulaResult.nitrogenRule
                            .expectedDeprotonatedAdductNominalMz
                        }
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Hydrogen Inventory
                      </span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        {graphEvaluation.graph.totalHydrogens} Total H
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Implicit: {graphEvaluation.graph.implicitHydrogens} · Bracket:{" "}
                        {graphEvaluation.graph.bracketHydrogens}
                      </span>
                    </div>
                  </div>

                  {/* Valence Violations Banner if any */}
                  {graphEvaluation.graph.valenceViolations.length > 0 && (
                    <div
                      style={{
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "rgba(245,158,11,0.12)",
                        border: "1px solid rgba(245,158,11,0.35)",
                        fontSize: 12,
                        color: "#92400e",
                      }}
                    >
                      <strong>Valence / Kekulization Violations Detected:</strong>
                      <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                        {graphEvaluation.graph.valenceViolations.map((v, idx) => (
                          <li key={`${v.atomIndex}-${idx}`}>
                            [{v.kind}] {v.message} (actual={v.actualValence}, allowed=[
                            {v.allowedValences.join(", ")}])
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Nitrogen Rule Diagnostic & ACS Anal. Calcd */}
                  <div style={{ ...SUB_PANEL_STYLE, fontSize: 12, lineHeight: 1.55 }}>
                    <div>
                      <strong style={{ color: "#1e3a8a" }}>Nitrogen Rule Diagnostic: </strong>
                      {graphEvaluation.formulaResult.nitrogenRule.diagnostic}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <strong style={{ color: "#1e3a8a" }}>ACS Theoretical String: </strong>
                      <span style={{ fontFamily: "monospace" }}>
                        {graphEvaluation.formulaResult.acsAnalCalcdText}
                      </span>
                    </div>
                  </div>

                  {/* Elemental Mass-% SVG via <img src="data:image/svg+xml..." /> + Combustion CSV Verifier */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                      gap: 12,
                    }}
                  >
                    <div style={SUB_PANEL_STYLE}>
                      <img
                        alt={`Elemental mass percentage chart for ${graphEvaluation.formulaResult.hillFormula}`}
                        src={toSvgDataUri(buildElementalMassPctSvg(graphEvaluation.formulaResult))}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>

                    <div style={{ ...SUB_PANEL_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <strong style={{ fontSize: 12.5, color: "#1e3a8a" }}>
                          Combustion CHNS Paste Verifier (CSV / TSV)
                        </strong>
                        <button
                          type="button"
                          onClick={() => {
                            const lines = graphEvaluation.formulaResult!.composition
                              .filter((c) => ["C", "H", "N", "S"].includes(c.symbol))
                              .map((c) => `${c.symbol}, ${c.massPercent.toFixed(2)}`);
                            setCombustionCsv(lines.join("\n"));
                          }}
                          style={{
                            border: "1px solid rgba(37,99,235,0.22)",
                            borderRadius: 6,
                            padding: "2px 8px",
                            fontSize: 11,
                            fontWeight: 600,
                            background: "#eff6ff",
                            color: "#1d4ed8",
                            cursor: "pointer",
                          }}
                        >
                          Fill Calcd CHNS
                        </button>
                      </div>
                      <textarea
                        aria-label="Combustion CHNS CSV Paste"
                        rows={3}
                        value={combustionCsv}
                        onChange={(e) => setCombustionCsv(e.target.value)}
                        placeholder={"C, 60.00\nH, 4.48\nN, 0.00"}
                        style={{ ...INPUT_STYLE, fontFamily: "monospace" }}
                      />
                      {graphEvaluation.combustionResult && (
                        <div
                          style={{
                            fontSize: 11.5,
                            padding: "8px 10px",
                            borderRadius: 8,
                            background: graphEvaluation.combustionResult.passesPurityCriterion
                              ? "rgba(22,163,74,0.1)"
                              : "rgba(220,38,38,0.1)",
                            color: graphEvaluation.combustionResult.passesPurityCriterion
                              ? "#166534"
                              : "#991b1b",
                          }}
                        >
                          <strong>
                            {graphEvaluation.combustionResult.passesPurityCriterion
                              ? `PASS (±${graphEvaluation.combustionResult.tolerancePct.toFixed(2)}% Purity Criterion)`
                              : `OUT OF TOLERANCE (Max |Δ| = ${graphEvaluation.combustionResult.maxAbsErrorPct.toFixed(2)}%)`}
                          </strong>
                          <div style={{ marginTop: 3, fontFamily: "monospace" }}>
                            {graphEvaluation.combustionResult.acsReportText}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Atom-by-Atom Valence Table (first 16 atoms for crisp layout) */}
                  <div style={{ ...SUB_PANEL_STYLE, overflowX: "auto" }}>
                    <strong style={{ fontSize: 12.5, color: "#1e3a8a", display: "block", marginBottom: 6 }}>
                      Molecular Graph Atom &amp; Valence Audit ({graphEvaluation.graph.atoms.length} nodes)
                    </strong>
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: 11.5,
                        textAlign: "left",
                      }}
                    >
                      <thead>
                        <tr style={{ borderBottom: "1px solid #dbeafe", color: "#1e40af" }}>
                          <th style={{ padding: "4px 6px" }}>#</th>
                          <th style={{ padding: "4px 6px" }}>Atom</th>
                          <th style={{ padding: "4px 6px" }}>Aromatic</th>
                          <th style={{ padding: "4px 6px" }}>Degree</th>
                          <th style={{ padding: "4px 6px" }}>Total H</th>
                          <th style={{ padding: "4px 6px" }}>Charge</th>
                          <th style={{ padding: "4px 6px" }}>Kekulé Valence</th>
                          <th style={{ padding: "4px 6px" }}>Allowed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {graphEvaluation.graph.atoms.slice(0, 16).map((atom) => (
                          <tr key={atom.index} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "4px 6px" }}>{atom.index}</td>
                            <td style={{ padding: "4px 6px", fontWeight: 600 }}>{atom.symbol}</td>
                            <td style={{ padding: "4px 6px" }}>{atom.isAromatic ? "Yes" : "No"}</td>
                            <td style={{ padding: "4px 6px" }}>{atom.degree}</td>
                            <td style={{ padding: "4px 6px" }}>{atom.totalHydrogens}</td>
                            <td style={{ padding: "4px 6px" }}>{atom.formalCharge}</td>
                            <td style={{ padding: "4px 6px", fontWeight: 600 }}>{atom.valence}</td>
                            <td style={{ padding: "4px 6px" }}>[{atom.allowedValences.join(", ")}]</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-TAB 2: Lipinski Ro5, Veber, Ertl TPSA, Wildman-Crippen cLogP & Bickerton QED */}
          {activeTab === "adme" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  ...SUB_PANEL_STYLE,
                  display: "flex",
                  gap: 18,
                  flexWrap: "wrap",
                  alignItems: "center",
                }}
              >
                <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a", display: "flex", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={desalt}
                    onChange={(e) => setDesalt(e.target.checked)}
                  />
                  Desalt (Keep Largest Heavy-Atom Component)
                </label>

                <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a", display: "flex", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={includeSpTpsa}
                    onChange={(e) => setIncludeSpTpsa(e.target.checked)}
                  />
                  Include Sulfur &amp; Phosphorus in Primary Ertl TPSA
                </label>
              </div>

              {admeEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(220,38,38,0.08)",
                    border: "1px solid rgba(220,38,38,0.25)",
                    color: "#b91c1c",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  {admeEvaluation.error}
                </div>
              )}

              {admeEvaluation.profile && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Bickerton QED (0..1)
                      </span>
                      <strong style={{ fontSize: 16, color: "#1d4ed8" }}>
                        {admeEvaluation.profile.qed.toFixed(3)} ({admeEvaluation.profile.qedClass})
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Unweighted QED: {admeEvaluation.profile.qedUnweighted.toFixed(3)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Wildman-Crippen cLogP
                      </span>
                      <strong
                        style={{
                          fontSize: 16,
                          color: admeEvaluation.profile.cLogP <= 5 ? "#0f172a" : "#b45309",
                        }}
                      >
                        {admeEvaluation.profile.cLogP.toFixed(2)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Lipinski threshold: ≤ 5.00
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Ertl TPSA (Å²)
                      </span>
                      <strong
                        style={{
                          fontSize: 16,
                          color: admeEvaluation.profile.tpsa <= 140 ? "#0f172a" : "#b45309",
                        }}
                      >
                        {admeEvaluation.profile.tpsa.toFixed(2)} Å²
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        TPSA(N,O,S,P): {admeEvaluation.profile.tpsaWithSP.toFixed(2)} Å²
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Lipinski Rule of Five
                      </span>
                      <strong
                        style={{
                          fontSize: 15,
                          color: admeEvaluation.profile.lipinski.passes ? "#15803d" : "#b91c1c",
                        }}
                      >
                        {admeEvaluation.profile.lipinski.passes ? "PASS" : "FAIL"} (
                        {admeEvaluation.profile.lipinski.violations} viol.)
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        HBD {admeEvaluation.profile.hbd} (≤5) · HBA {admeEvaluation.profile.hba} (≤10)
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Veber Oral Rules
                      </span>
                      <strong
                        style={{
                          fontSize: 15,
                          color: admeEvaluation.profile.veber.passes ? "#15803d" : "#b91c1c",
                        }}
                      >
                        {admeEvaluation.profile.veber.passes ? "PASS" : "FAIL"} (
                        {admeEvaluation.profile.veber.violations} viol.)
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        RotBonds: {admeEvaluation.profile.rotatableBonds} (≤10) · TPSA ≤140 Å²
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        3D Escape &amp; Rings
                      </span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        Fsp³ = {admeEvaluation.profile.fractionCsp3.toFixed(2)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Aromatic Rings: {admeEvaluation.profile.aromaticRingCount} /{" "}
                        {admeEvaluation.profile.ringCount}
                      </span>
                    </div>
                  </div>

                  {/* Bickerton QED Desirability SVG via <img src="data:image/svg+xml..." /> */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                      gap: 12,
                    }}
                  >
                    <div style={SUB_PANEL_STYLE}>
                      <img
                        alt={`Bickerton QED desirability breakdown for ${admeEvaluation.profile.formula}`}
                        src={toSvgDataUri(buildQedDesirabilitySvg(admeEvaluation.profile))}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>

                    <div style={{ ...SUB_PANEL_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                      <strong style={{ fontSize: 12.5, color: "#1e3a8a" }}>
                        Rule Criteria &amp; Structural Alerts Audit
                      </strong>
                      <div style={{ fontSize: 12, color: "#334155", lineHeight: 1.5 }}>
                        <div>
                          <strong>Formula / MW:</strong> {admeEvaluation.profile.formula} ·{" "}
                          {admeEvaluation.profile.mw.toFixed(2)} g/mol (Exact:{" "}
                          {admeEvaluation.profile.exactMass.toFixed(4)} Da)
                        </div>
                        <div>
                          <strong>Heavy / Hetero Atoms:</strong> {admeEvaluation.profile.heavyAtomCount} heavy ·{" "}
                          {admeEvaluation.profile.heteroAtomCount} heteroatoms
                        </div>
                        <div>
                          <strong>Lipinski Violations:</strong>{" "}
                          {admeEvaluation.profile.lipinski.violatedCriteria.length > 0
                            ? admeEvaluation.profile.lipinski.violatedCriteria.join(", ")
                            : "None (Strict 4/4 Pass)"}
                        </div>
                        <div>
                          <strong>Veber Violations:</strong>{" "}
                          {admeEvaluation.profile.veber.violatedCriteria.length > 0
                            ? admeEvaluation.profile.veber.violatedCriteria.join(", ")
                            : "None (2/2 Pass)"}
                        </div>
                        <div style={{ marginTop: 6 }}>
                          <strong>Reactive / Toxicophore Alerts:</strong>{" "}
                          {admeEvaluation.profile.structuralAlerts.length === 0 ? (
                            <span style={{ color: "#15803d", fontWeight: 600 }}>
                              0 Alerts Detected (Clean)
                            </span>
                          ) : (
                            <span style={{ color: "#b91c1c", fontWeight: 600 }}>
                              {admeEvaluation.profile.structuralAlerts.join(", ")}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-TAB 3: Multi-SMILES 1024-Bit Morgan ECFP4 Tanimoto Similarity Matrix & Butina Clustering */}
          {activeTab === "similarity" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ ...SUB_PANEL_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 12.5, color: "#1e3a8a" }}>
                    Multi-SMILES Library Paste (CSV `ID, SMILES` / TSV / Line-per-Molecule)
                  </strong>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {SIMILARITY_LIBRARY_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setLibraryText(preset.csvText);
                          setButinaCutoff(preset.defaultCutoff);
                        }}
                        style={{
                          border: "1px solid rgba(37,99,235,0.22)",
                          borderRadius: 999,
                          padding: "3px 10px",
                          fontSize: 11,
                          fontWeight: 600,
                          background: "#eff6ff",
                          color: "#1d4ed8",
                          cursor: "pointer",
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setLibraryText((prev) => `ActiveDraw, ${smiles.trim()}\n${prev}`)
                      }
                      style={{
                        border: "1px solid rgba(37,99,235,0.3)",
                        borderRadius: 999,
                        padding: "3px 10px",
                        fontSize: 11,
                        fontWeight: 600,
                        background: "#2563eb",
                        color: "#ffffff",
                        cursor: "pointer",
                      }}
                    >
                      + Append Active SMILES
                    </button>
                  </div>
                </div>

                <textarea
                  aria-label="Multi-SMILES CSV TSV Library"
                  rows={5}
                  value={libraryText}
                  onChange={(e) => setLibraryText(e.target.value)}
                  style={{ ...INPUT_STYLE, fontFamily: "monospace" }}
                />

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                    gap: 10,
                  }}
                >
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Morgan Radius
                    <select
                      aria-label="Morgan Radius"
                      value={morganRadius}
                      onChange={(e) => setMorganRadius(Number.parseInt(e.target.value, 10))}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    >
                      <option value={1}>r = 1 (ECFP2)</option>
                      <option value={2}>r = 2 (ECFP4 Standard)</option>
                      <option value={3}>r = 3 (ECFP6)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Folded Bit Length
                    <select
                      aria-label="Morgan Bit Length"
                      value={morganNBits}
                      onChange={(e) => setMorganNBits(Number.parseInt(e.target.value, 10))}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    >
                      <option value={512}>512 bits</option>
                      <option value={1024}>1024 bits (Default)</option>
                      <option value={2048}>2048 bits</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Butina Similarity Cutoff
                    <input
                      type="number"
                      step="0.05"
                      min="0.05"
                      max="0.95"
                      aria-label="Butina Similarity Cutoff"
                      value={butinaCutoff}
                      onChange={(e) => setButinaCutoff(Number.parseFloat(e.target.value) || 0.4)}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    />
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Matrix Metric
                    <select
                      aria-label="Similarity Matrix Metric"
                      value={matrixMetric}
                      onChange={(e) => setMatrixMetric(e.target.value as "tanimoto" | "dice")}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    >
                      <option value="tanimoto">Tanimoto (Jaccard)</option>
                      <option value="dice">Sørensen-Dice</option>
                    </select>
                  </label>
                </div>
              </div>

              {similarityEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(220,38,38,0.08)",
                    border: "1px solid rgba(220,38,38,0.25)",
                    color: "#b91c1c",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                >
                  {similarityEvaluation.error}
                </div>
              )}

              {similarityEvaluation.clustering && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Compound Library
                      </span>
                      <strong style={{ fontSize: 16, color: "#1d4ed8" }}>
                        {similarityEvaluation.clustering.matrix.ids.length} Molecules
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        r={morganRadius} · {morganNBits}-bit ECFP
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Mean Pairwise Tanimoto
                      </span>
                      <strong style={{ fontSize: 16, color: "#0f172a" }}>
                        {similarityEvaluation.clustering.matrix.meanPairwiseTanimoto.toFixed(3)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Range: [
                        {similarityEvaluation.clustering.matrix.minPairwiseTanimoto.toFixed(2)},{" "}
                        {similarityEvaluation.clustering.matrix.maxPairwiseTanimoto.toFixed(2)}]
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Taylor-Butina Clusters
                      </span>
                      <strong style={{ fontSize: 16, color: "#15803d" }}>
                        {similarityEvaluation.clustering.clusterCount} Clusters
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Cutoff ≥ {similarityEvaluation.clustering.similarityCutoff.toFixed(2)} (dist ≤{" "}
                        {similarityEvaluation.clustering.distanceCutoff.toFixed(2)})
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Singletons
                      </span>
                      <strong style={{ fontSize: 16, color: "#0f172a" }}>
                        {similarityEvaluation.clustering.singletonCount} Singletons
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        True isolated: {similarityEvaluation.clustering.trueSingletonCount}
                      </span>
                    </div>
                  </div>

                  {/* Heatmap SVG via <img src="data:image/svg+xml..." /> + Butina Cluster Table */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))",
                      gap: 12,
                    }}
                  >
                    <div style={{ ...SUB_PANEL_STYLE, overflowX: "auto" }}>
                      <img
                        alt={`Morgan ECFP ${matrixMetric} similarity matrix heatmap`}
                        src={toSvgDataUri(
                          buildSimilarityHeatmapSvg(similarityEvaluation.clustering, matrixMetric),
                        )}
                        style={{ maxWidth: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>

                    <div style={{ ...SUB_PANEL_STYLE, overflowX: "auto" }}>
                      <strong style={{ fontSize: 12.5, color: "#1e3a8a", display: "block", marginBottom: 6 }}>
                        Taylor-Butina Sphere-Exclusion Clusters
                      </strong>
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                          fontSize: 11.5,
                          textAlign: "left",
                        }}
                      >
                        <thead>
                          <tr style={{ borderBottom: "1px solid #dbeafe", color: "#1e40af" }}>
                            <th style={{ padding: "4px 6px" }}>Cluster</th>
                            <th style={{ padding: "4px 6px" }}>Centroid Leader</th>
                            <th style={{ padding: "4px 6px" }}>Size</th>
                            <th style={{ padding: "4px 6px" }}>Members</th>
                            <th style={{ padding: "4px 6px" }}>Mean Sim</th>
                          </tr>
                        </thead>
                        <tbody>
                          {similarityEvaluation.clustering.clusters.map((cluster) => (
                            <tr key={cluster.clusterId} style={{ borderBottom: "1px solid #f1f5f9" }}>
                              <td style={{ padding: "4px 6px", fontWeight: 700 }}>
                                #{cluster.clusterId + 1}
                              </td>
                              <td style={{ padding: "4px 6px", fontWeight: 600 }}>
                                {cluster.centroidId}
                              </td>
                              <td style={{ padding: "4px 6px" }}>{cluster.size}</td>
                              <td style={{ padding: "4px 6px" }}>{cluster.memberIds.join(", ")}</td>
                              <td style={{ padding: "4px 6px" }}>
                                {cluster.meanSimilarityToCentroid.toFixed(3)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      <strong
                        style={{
                          fontSize: 12,
                          color: "#1e3a8a",
                          display: "block",
                          marginTop: 10,
                          marginBottom: 4,
                        }}
                      >
                        Fingerprint On-Bit Summary
                      </strong>
                      <div style={{ fontSize: 11.5, color: "#334155", lineHeight: 1.5 }}>
                        {similarityEvaluation.clustering.matrix.fingerprints.map((fp, idx) => (
                          <div key={`${similarityEvaluation.clustering!.matrix.ids[idx]}-${idx}`}>
                            <strong>{similarityEvaluation.clustering!.matrix.ids[idx]}:</strong>{" "}
                            {fp.onBitCount}/{fp.nBits} on-bits ({(fp.density * 100).toFixed(1)}%
                            density, {fp.uniqueFeatureHashes.length} unique circular features)
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUB-TAB 4: Karplus-Altona Vicinal 3J_HH <-> Dihedral Angle & Cyclohexane/Alkene Stereochemistry Solver */}
          {activeTab === "karplus" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ ...SUB_PANEL_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>
                    NMR Coupling Presets:
                  </span>
                  {KARPLUS_QUICK_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setKarplusPreset(preset.modelPreset);
                        setObservedJHz(preset.observedJHz);
                        setForwardPhiDeg(preset.forwardPhiDeg);
                        setSub1(preset.substituents[0] ?? "none");
                        setSub2(preset.substituents[1] ?? "none");
                        setSub3(preset.substituents[2] ?? "none");
                        setSub4(preset.substituents[3] ?? "none");
                        setIncludeEndocyclic(preset.includeEndocyclic);
                        setCouplingBatchCsv(preset.batchCsv);
                      }}
                      style={{
                        border: "1px solid rgba(37,99,235,0.22)",
                        borderRadius: 999,
                        padding: "3px 10px",
                        fontSize: 11,
                        fontWeight: 600,
                        background: "#eff6ff",
                        color: "#1d4ed8",
                        cursor: "pointer",
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                    gap: 10,
                  }}
                >
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Karplus Parameterization
                    <select
                      aria-label="Karplus Parameter Preset"
                      value={karplusPreset}
                      onChange={(e) => setKarplusPreset(e.target.value as KarplusPresetName)}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    >
                      {(Object.keys(KARPLUS_PARAMETER_PRESETS) as KarplusPresetName[]).map((key) => (
                        <option key={key} value={key}>
                          {key}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Observed Vicinal ³J_HH (Hz)
                    <input
                      type="number"
                      step="0.1"
                      aria-label="Observed 3J_HH Hz"
                      value={observedJHz}
                      onChange={(e) => setObservedJHz(Number.parseFloat(e.target.value) || 0)}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    />
                  </label>

                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                    Forward Dihedral φ (deg)
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="180"
                      aria-label="Forward Dihedral Angle"
                      value={forwardPhiDeg}
                      onChange={(e) => setForwardPhiDeg(Number.parseFloat(e.target.value) || 0)}
                      style={{ ...INPUT_STYLE, marginTop: 4 }}
                    />
                  </label>

                  <label
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: "#1e3a8a",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      paddingTop: 18,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={includeEndocyclic}
                      onChange={(e) => setIncludeEndocyclic(e.target.checked)}
                    />
                    Include 2 Endocyclic Ring Carbons
                  </label>
                </div>

                {/* Up to 4 Altona Electronegativity Substituent Slots */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                    gap: 8,
                  }}
                >
                  {(
                    [
                      ["Substituent R1", sub1, setSub1],
                      ["Substituent R2", sub2, setSub2],
                      ["Substituent R3", sub3, setSub3],
                      ["Substituent R4", sub4, setSub4],
                    ] as const
                  ).map(([label, val, setter]) => (
                    <label key={label} style={{ fontSize: 11.5, fontWeight: 600, color: "#1e3a8a" }}>
                      {label}
                      <select
                        aria-label={label}
                        value={val}
                        onChange={(e) =>
                          setter(e.target.value as AltonaSubstituentKey | "none")
                        }
                        style={{ ...INPUT_STYLE, marginTop: 3 }}
                      >
                        <option value="none">(None / -H)</option>
                        {substituentKeys.map((k) => (
                          <option key={k} value={k}>
                            {ALTONA_SUBSTITUENT_CATALOG[k].label} (Δχ=
                            {ALTONA_SUBSTITUENT_CATALOG[k].deltaChi.toFixed(2)})
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>

              {/* Karplus KPI Cards */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                  gap: 10,
                }}
              >
                <div style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    Inverse Torsion Branches
                  </span>
                  <strong style={{ fontSize: 15.5, color: "#1d4ed8" }}>
                    {karplusEvaluation.inverse.withinModelRange
                      ? karplusEvaluation.inverse.branches
                          .map((b) => `${b.phiDeg.toFixed(1)}°`)
                          .join(" / ")
                      : `Clamped ${karplusEvaluation.inverse.nearestBoundaryPhiDeg.toFixed(0)}°`}
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    Range: [{karplusEvaluation.parameters.jMinHz.toFixed(2)},{" "}
                    {karplusEvaluation.parameters.jMaxHz.toFixed(2)}] Hz · ΣΔχ=
                    {karplusEvaluation.parameters.deltaChiSum.toFixed(2)}
                  </span>
                </div>

                <div style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    Forward ³J_HH @ φ = {forwardPhiDeg}°
                  </span>
                  <strong style={{ fontSize: 16, color: "#0f172a" }}>
                    {karplusEvaluation.forwardJHz.toFixed(2)} Hz
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    Klyne-Prelog: {karplusEvaluation.forwardRegion}
                  </span>
                </div>

                <div style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    Cyclohexane / Pyranose Chair
                  </span>
                  <strong style={{ fontSize: 15.5, color: "#15803d" }}>
                    {karplusEvaluation.cyclohexane.relationship} (
                    {karplusEvaluation.cyclohexane.confidence})
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    Est. ax-ax conformer:{" "}
                    {(karplusEvaluation.cyclohexane.estimatedDiaxialProtonFraction * 100).toFixed(0)}
                    %
                  </span>
                </div>

                <div style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                    Alkene (sp² HC=CH) Stereo
                  </span>
                  <strong style={{ fontSize: 15.5, color: "#1e40af" }}>
                    {karplusEvaluation.alkene.stereochemistry} ({karplusEvaluation.alkene.geometry})
                  </strong>
                  <span style={{ fontSize: 11, color: "#475569" }}>
                    Boundary: {karplusEvaluation.alkene.decisionBoundaryHz.toFixed(1)} Hz (cis{" "}
                    {karplusEvaluation.alkene.expectedJCisHz.toFixed(1)} / trans{" "}
                    {karplusEvaluation.alkene.expectedJTransHz.toFixed(1)})
                  </span>
                </div>
              </div>

              {/* Karplus Curve SVG via <img src="data:image/svg+xml..." /> + Detailed Stereochemistry Rationales */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(265px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={SUB_PANEL_STYLE}>
                  <img
                    alt={`Karplus vicinal coupling curve for observed J = ${observedJHz} Hz`}
                    src={toSvgDataUri(
                      buildKarplusCurveSvg(
                        karplusEvaluation.inverse,
                        forwardPhiDeg,
                        karplusEvaluation.forwardJHz,
                      ),
                    )}
                    style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                  />
                </div>

                <div style={{ ...SUB_PANEL_STYLE, fontSize: 12, lineHeight: 1.5 }}>
                  <strong style={{ color: "#1e3a8a", display: "block", marginBottom: 4 }}>
                    Solved Torsion Roots &amp; Stereochemical Rationales
                  </strong>
                  {karplusEvaluation.inverse.branches.length > 0 ? (
                    <ul style={{ margin: "0 0 8px 18px", padding: 0 }}>
                      {karplusEvaluation.inverse.branches.map((b, idx) => (
                        <li key={idx}>
                          <strong>φ = {b.phiDeg.toFixed(2)}°</strong> ({b.klynePrelogRegion}, cos φ ={" "}
                          {b.cosPhi.toFixed(3)}, dJ/dφ = {b.dJdPhiHzPerDeg.toFixed(3)} Hz/deg)
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div style={{ color: "#b45309", marginBottom: 8 }}>
                      Observed J lies outside [{karplusEvaluation.parameters.jMinHz.toFixed(2)},{" "}
                      {karplusEvaluation.parameters.jMaxHz.toFixed(2)}] Hz by{" "}
                      {karplusEvaluation.inverse.clampedResidualHz.toFixed(2)} Hz.
                    </div>
                  )}
                  <div style={{ marginBottom: 6 }}>
                    <strong style={{ color: "#1e3a8a" }}>Chair Assignment: </strong>
                    {karplusEvaluation.cyclohexane.rationale}
                  </div>
                  <div>
                    <strong style={{ color: "#1e3a8a" }}>Alkene E/Z Assignment: </strong>
                    {karplusEvaluation.alkene.rationale}
                  </div>
                </div>
              </div>

              {/* Multi-row CSV/TSV Coupling Batch Paste Solver */}
              <div style={{ ...SUB_PANEL_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                <strong style={{ fontSize: 12.5, color: "#1e3a8a" }}>
                  Multi-Row Vicinal ³J_HH Batch Paste Solver (CSV / TSV `Label, J_Hz`)
                </strong>
                <textarea
                  aria-label="Karplus Coupling Batch CSV"
                  rows={3}
                  value={couplingBatchCsv}
                  onChange={(e) => setCouplingBatchCsv(e.target.value)}
                  style={{ ...INPUT_STYLE, fontFamily: "monospace" }}
                />
                {karplusEvaluation.batchRows.length > 0 && (
                  <div style={{ overflowX: "auto" }}>
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: 11.5,
                        textAlign: "left",
                      }}
                    >
                      <thead>
                        <tr style={{ borderBottom: "1px solid #dbeafe", color: "#1e40af" }}>
                          <th style={{ padding: "4px 6px" }}>Proton Pair</th>
                          <th style={{ padding: "4px 6px" }}>³J_HH (Hz)</th>
                          <th style={{ padding: "4px 6px" }}>Solved φ Branches</th>
                          <th style={{ padding: "4px 6px" }}>Chair Stereo</th>
                          <th style={{ padding: "4px 6px" }}>Alkene E/Z</th>
                        </tr>
                      </thead>
                      <tbody>
                        {karplusEvaluation.batchRows.map((row, idx) => (
                          <tr key={`${row.label}-${idx}`} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "4px 6px", fontWeight: 600 }}>{row.label}</td>
                            <td style={{ padding: "4px 6px" }}>{row.observedJHz.toFixed(2)}</td>
                            <td style={{ padding: "4px 6px" }}>
                              {row.inverse.branches.length > 0
                                ? row.inverse.branches.map((b) => `${b.phiDeg.toFixed(1)}°`).join(", ")
                                : `Clamped (${row.inverse.nearestBoundaryPhiDeg.toFixed(0)}°)`}
                            </td>
                            <td style={{ padding: "4px 6px" }}>{row.cyclohexane.relationship}</td>
                            <td style={{ padding: "4px 6px" }}>
                              {row.alkene.stereochemistry} ({row.alkene.geometry})
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default DrawCheminfoInspectorPanel;
