import React, { useCallback, useMemo, useState } from "react";
import {
  PHOTOREDOX_CATALYST_ATLAS,
  evaluateDirectHatCatalysts,
  matchPhotoredoxCatalysts,
  matchTripletEnergySensitizers,
  type DirectHatAssessment,
  type PhotocatalystFamily,
  type PhotoredoxMatchReport,
  type QuenchingCycleMode,
  type ReferenceElectrode,
  type TripletSensitizerMatch,
} from "../../shared/scientific-engines/cheminfo/photoredoxCatalystMatcher";
import {
  DEPROTONATION_BASE_CATALOG,
  ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG,
  SOLVENT_LEVELING_LIMITS,
  compareSolventPkaShift,
  evaluateDeprotonation,
  findFunctionalGroupPka,
  recommendBasesForSubstrate,
  type BaseSelectionReport,
  type BaseSelectionTarget,
  type DeprotonationEvaluationResult,
  type ElectrophileContext,
  type PkaSolvent,
  type SolventPkaShiftReport,
} from "../../shared/scientific-engines/cheminfo/organicPkaBaseMatcher";
import {
  balanceChemicalEquation,
  type BalancedRedoxEquationResult,
  type ReactionMedium,
} from "../../shared/scientific-engines/cheminfo/algebraicRedoxBalancer";
import {
  formatExperimentalParagraph,
  type ExperimentalProcedureInput,
  type ExperimentalReagentInput,
  type FormattedExperimentalResult,
  type H1NmrPeak,
} from "../../shared/scientific-engines/bio-manuscript/acsExperimentalProseFormatter";
import {
  exportPublicationTable,
  type BestHighlightDirection,
  type LatexFootnoteLayout,
  type LatexFormulaStyle,
  type PublicationColumnSpec,
  type PublicationTableExportResult,
  type PublicationTableSpec,
} from "../../shared/scientific-engines/bio-manuscript/publicationTableBooktabsExporter";

export type DrawSynthesisSubTab =
  | "photoredox"
  | "pka-base"
  | "redox-balancer"
  | "manuscript-prose";

export interface DrawSynthesisAndProsePanelProps {
  readonly defaultExpanded?: boolean;
  readonly defaultOpen?: boolean;
  readonly initialTab?: DrawSynthesisSubTab;
  readonly title?: string;
}

export interface PhotoredoxBatchRow {
  readonly label: string;
  readonly eOxV?: number;
  readonly eRedV?: number;
  readonly eTKcalMol?: number;
}

export interface PolyfunctionalPkaSiteRow {
  readonly siteLabel: string;
  readonly groupOrPka: string;
}

export interface BatchRedoxRow {
  readonly equation: string;
  readonly medium: ReactionMedium;
}

// ============================================================================
// Pure Deterministic Parsers & SVG Visual Generators
// ============================================================================

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

/**
 * Generates an excited-state & ground-state redox window SVG diagram (V vs SCE)
 * for the top evaluated photocatalysts alongside dashed query substrate lines.
 */
export function buildPhotoredoxWindowSvg(
  report: PhotoredoxMatchReport,
  maxCatalysts = 8,
): string {
  const items = report.allEvaluated.slice(0, Math.max(1, maxCatalysts));
  const width = 760;
  const rowHeight = 28;
  const topPad = 40;
  const bottomPad = 36;
  const leftPad = 178;
  const rightPad = 76;
  const plotW = width - leftPad - rightPad;
  const height = topPad + items.length * rowHeight + bottomPad;

  const minV = -3.0;
  const maxV = 2.8;
  const xForV = (v: number): number => {
    const clamped = Math.max(minV, Math.min(maxV, v));
    return leftPad + ((clamped - minV) / (maxV - minV)) * plotW;
  };

  const ticks = [-2.5, -2.0, -1.5, -1.0, -0.5, 0, 0.5, 1.0, 1.5, 2.0, 2.5];
  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  lines.push(
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
  );
  lines.push(
    `<text x="${leftPad}" y="22" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="#0f172a">Excited-State (*PC) &amp; Ground-State Redox Envelope (V vs SCE)</text>`,
  );

  for (const t of ticks) {
    const x = xForV(t).toFixed(1);
    lines.push(
      `<line x1="${x}" y1="${topPad - 6}" x2="${x}" y2="${height - bottomPad + 4}" stroke="${
        t === 0 ? "#94a3b8" : "#e2e8f0"
      }" stroke-width="${t === 0 ? "1.2" : "1"}" stroke-dasharray="${t === 0 ? "" : "3,3"}"/>`,
    );
    lines.push(
      `<text x="${x}" y="${height - 12}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#475569">${
        t > 0 ? `+${t.toFixed(1)}` : t.toFixed(1)
      }</text>`,
    );
  }

  items.forEach((match, idx) => {
    const yCenter = topPad + idx * rowHeight + rowHeight * 0.5;
    const cat = match.catalyst;
    const win = match.redoxWindow;
    const envX1 = xForV(win.envelopeMinRedV);
    const envX2 = xForV(win.envelopeMaxOxV);
    const exX1 = xForV(Math.min(cat.eExcitedOxV, cat.eExcitedRedV));
    const exX2 = xForV(Math.max(cat.eExcitedOxV, cat.eExcitedRedV));
    const barFill = match.isFeasible ? "#2563eb" : "#94a3b8";
    const envFill = match.isFeasible ? "#dbeafe" : "#e2e8f0";

    lines.push(
      `<text x="${leftPad - 10}" y="${(yCenter + 4).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11" font-weight="${
        match.isFeasible ? "600" : "500"
      }" fill="${match.isFeasible ? "#0f172a" : "#64748b"}">${escapeXml(cat.id)}</text>`,
    );
    lines.push(
      `<rect x="${envX1.toFixed(1)}" y="${(yCenter - 7).toFixed(1)}" width="${Math.max(
        4,
        envX2 - envX1,
      ).toFixed(1)}" height="14" rx="4" fill="${envFill}" stroke="${barFill}" stroke-opacity="0.35"/>`,
    );
    lines.push(
      `<rect x="${exX1.toFixed(1)}" y="${(yCenter - 4).toFixed(1)}" width="${Math.max(
        3,
        exX2 - exX1,
      ).toFixed(1)}" height="8" rx="3" fill="${barFill}"/>`,
    );
    lines.push(
      `<text x="${(width - rightPad + 8).toFixed(1)}" y="${(yCenter + 4).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10" fill="#1e40af">${cat.tripletEnergyKcalMol.toFixed(
        1,
      )} kcal</text>`,
    );
  });

  const qOx = report.queryNormalizedVsSce.substrateEOxVsSceV;
  if (qOx !== undefined) {
    const xOx = xForV(qOx).toFixed(1);
    lines.push(
      `<line x1="${xOx}" y1="${topPad - 8}" x2="${xOx}" y2="${height - bottomPad + 4}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4,3"/>`,
    );
    lines.push(
      `<text x="${xOx}" y="${topPad - 11}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="#dc2626">Eox ${
        qOx >= 0 ? `+${qOx.toFixed(2)}` : qOx.toFixed(2)
      }V</text>`,
    );
  }

  const qRed = report.queryNormalizedVsSce.substrateERedVsSceV;
  if (qRed !== undefined) {
    const xRed = xForV(qRed).toFixed(1);
    lines.push(
      `<line x1="${xRed}" y1="${topPad - 8}" x2="${xRed}" y2="${height - bottomPad + 4}" stroke="#059669" stroke-width="1.8" stroke-dasharray="4,3"/>`,
    );
    lines.push(
      `<text x="${xRed}" y="${topPad - 11}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="#059669">Ered ${
        qRed >= 0 ? `+${qRed.toFixed(2)}` : qRed.toFixed(2)
      }V</text>`,
    );
  }

  lines.push("</svg>");
  return lines.join("");
}

/**
 * Generates a 3-lane Cross-Solvent (H2O / DMSO / MeCN) pKa & Leveling Window SVG ladder.
 */
export function buildCrossSolventPkaSvg(shiftReport: SolventPkaShiftReport): string {
  const width = 760;
  const height = 178;
  const leftPad = 94;
  const rightPad = 44;
  const plotW = width - leftPad - rightPad;
  const minPka = -4;
  const maxPka = 52;
  const xForPka = (val: number): number => {
    const clamped = Math.max(minPka, Math.min(maxPka, val));
    return leftPad + ((clamped - minPka) / (maxPka - minPka)) * plotW;
  };

  const solvents: readonly PkaSolvent[] = ["H2O", "DMSO", "MeCN"];
  const ticks = [-4, 0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  lines.push(
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
  );
  lines.push(
    `<text x="${leftPad}" y="22" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="#0f172a">Cross-Solvent Leveling Window &amp; Substrate (● red) vs Base BH+ (◆ blue) pKa Ladder</text>`,
  );

  for (const t of ticks) {
    const x = xForPka(t).toFixed(1);
    lines.push(
      `<line x1="${x}" y1="32" x2="${x}" y2="146" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="3,3"/>`,
    );
    lines.push(
      `<text x="${x}" y="164" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#475569">${t}</text>`,
    );
  }

  solvents.forEach((solv, idx) => {
    const y = 52 + idx * 36;
    const meta = SOLVENT_LEVELING_LIMITS[solv];
    const wx1 = xForPka(meta.lyoniumFloorPka);
    const wx2 = xForPka(meta.lyateCeilingPka);
    const subPka = shiftReport.pkaBySolvent[solv];
    const subX = xForPka(subPka);
    const baseEval = shiftReport.baseComparisonBySolvent?.[solv];

    lines.push(
      `<text x="${leftPad - 12}" y="${y + 4}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">${solv}</text>`,
    );
    lines.push(
      `<rect x="${wx1.toFixed(1)}" y="${y - 8}" width="${Math.max(4, wx2 - wx1).toFixed(
        1,
      )}" height="16" rx="5" fill="#dbeafe" stroke="#60a5fa" stroke-width="1"/>`,
    );
    lines.push(
      `<circle cx="${subX.toFixed(1)}" cy="${y}" r="5.5" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/>`,
    );
    lines.push(
      `<text x="${subX.toFixed(1)}" y="${y - 11}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" font-weight="600" fill="#b91c1c">${subPka.toFixed(
        1,
      )}</text>`,
    );

    if (baseEval) {
      const bX = xForPka(baseEval.baseConjugateAcidPka);
      lines.push(
        `<rect x="${(bX - 4.5).toFixed(1)}" y="${(y - 4.5).toFixed(
          1,
        )}" width="9" height="9" rx="1.5" transform="rotate(45 ${bX.toFixed(1)} ${y})" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.2"/>`,
      );
      lines.push(
        `<text x="${bX.toFixed(1)}" y="${y + 18}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" font-weight="600" fill="#1d4ed8">${baseEval.baseConjugateAcidPka.toFixed(
          1,
        )}</text>`,
      );
    }
  });

  lines.push("</svg>");
  return lines.join("");
}

/**
 * Parses multi-row CSV/TSV batch substrate redox / Dexter E_T queries.
 * Format per line: `SubstrateName, E_ox_V, E_red_V, E_T_kcal`
 */
export function parseBatchPhotoredoxCsv(rawText: string): PhotoredoxBatchRow[] {
  const rows: PhotoredoxBatchRow[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const cols = trimmed.includes("\t")
      ? trimmed.split("\t").map((s) => s.trim())
      : trimmed.split(",").map((s) => s.trim());
    if (cols.length < 2) continue;
    if (/^substrate|name|label$/i.test(cols[0]) && /ox|red/i.test(cols[1])) continue;
    const parseOptNum = (s?: string): number | undefined => {
      if (!s || s === "-" || s === "—") return undefined;
      const n = Number(s);
      return Number.isFinite(n) ? n : undefined;
    };
    const eOxV = parseOptNum(cols[1]);
    const eRedV = parseOptNum(cols[2]);
    const eTKcalMol = parseOptNum(cols[3]);
    if (eOxV === undefined && eRedV === undefined && eTKcalMol === undefined) continue;
    rows.push({
      label: cols[0] || `Substrate ${rows.length + 1}`,
      eOxV,
      eRedV,
      eTKcalMol,
    });
  }
  return rows;
}

/**
 * Parses multi-row CSV/TSV functional-group site records for site-selectivity ranking.
 * Format per line: `SiteLabel, GroupIdOrCustomPka`
 */
export function parsePolyfunctionalPkaSites(rawText: string): PolyfunctionalPkaSiteRow[] {
  const out: PolyfunctionalPkaSiteRow[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.includes("\t")
      ? trimmed.split("\t").map((s) => s.trim())
      : trimmed.split(",").map((s) => s.trim());
    if (parts.length < 2) continue;
    if (/^site|label$/i.test(parts[0]) && /^group|pka$/i.test(parts[1])) continue;
    if (!parts[1]) continue;
    out.push({ siteLabel: parts[0] || `Site ${out.length + 1}`, groupOrPka: parts[1] });
  }
  return out;
}

/**
 * Parses multi-row CSV/TSV reaction equations (`Equation | Medium`) for batch redox balancing.
 */
export function parseBatchRedoxEquations(
  rawText: string,
  fallbackMedium: ReactionMedium = "acidic",
): BatchRedoxRow[] {
  const rows: BatchRedoxRow[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.includes("\t")
      ? trimmed.split("\t").map((s) => s.trim())
      : trimmed.includes("|")
        ? trimmed.split("|").map((s) => s.trim())
        : [trimmed];
    if (!parts[0]) continue;
    const medRaw = (parts[1] ?? "").toLowerCase();
    const medium: ReactionMedium =
      medRaw === "acidic" || medRaw === "basic" || medRaw === "as_written"
        ? medRaw
        : fallbackMedium;
    rows.push({ equation: parts[0], medium });
  }
  return rows;
}

/**
 * Parses multi-row TSV/CSV/pipe 1H NMR peak list:
 * `shift_or_range | multiplicity | jHz_slash_or_comma | integration | assignment`
 */
export function parseH1NmrPeaksTsv(rawText: string): H1NmrPeak[] {
  const peaks: H1NmrPeak[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const delimiter = trimmed.includes("|")
      ? "|"
      : trimmed.includes("\t")
        ? "\t"
        : ",";
    const cols = trimmed.split(delimiter).map((c) => c.trim());
    const shiftRaw = cols[0] ?? "";
    if (!shiftRaw || /^shift|delta/i.test(shiftRaw)) continue;

    let shift: number | readonly [number, number];
    const rangeMatch = /^(-?\d+(?:\.\d+)?)\s*(?:–|-|\.\.)\s*(-?\d+(?:\.\d+)?)$/.exec(shiftRaw);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      shift = [a, b] as const;
    } else {
      const val = Number(shiftRaw);
      if (!Number.isFinite(val)) continue;
      shift = val;
    }

    const multiplicity = cols[1] && cols[1] !== "-" ? cols[1] : undefined;
    const jRaw = cols[2] && cols[2] !== "-" ? cols[2] : "";
    const jHz = jRaw
      ? jRaw
          .split(/[\/;,\s]+/)
          .map((tok) => Number(tok))
          .filter((n) => Number.isFinite(n) && n > 0)
      : undefined;
    const intRaw = (cols[3] ?? "").replace(/H$/i, "").trim();
    const intVal = intRaw ? Number(intRaw) : Number.NaN;
    const integration = Number.isFinite(intVal) && intVal > 0 ? intVal : undefined;
    const assignment = cols[4] && cols[4] !== "-" ? cols[4] : undefined;

    peaks.push({
      shift,
      ...(multiplicity ? { multiplicity } : {}),
      ...(jHz && jHz.length > 0 ? { jHz } : {}),
      ...(integration !== undefined ? { integration } : {}),
      ...(assignment ? { assignment } : {}),
    });
  }
  return peaks;
}

/**
 * Parses multi-row TSV/pipe reagent entries:
 * `Name | Role | Mass_mg | mmol | equiv_or_mol% | isLimiting`
 */
export function parseReagentsTsv(rawText: string): ExperimentalReagentInput[] {
  const validRoles = new Set([
    "substrate",
    "reagent",
    "catalyst",
    "ligand",
    "base",
    "additive",
    "oxidant",
    "reductant",
  ]);
  const out: ExperimentalReagentInput[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const sep = trimmed.includes("|") ? "|" : "\t";
    const cols = trimmed.split(sep).map((s) => s.trim());
    if (!cols[0] || /^name|reagent$/i.test(cols[0])) continue;
    const roleRaw = (cols[1] ?? "").toLowerCase();
    const role = validRoles.has(roleRaw)
      ? (roleRaw as ExperimentalReagentInput["role"])
      : undefined;
    const massMg = cols[2] && Number.isFinite(Number(cols[2])) ? Number(cols[2]) : undefined;
    const mmol = cols[3] && Number.isFinite(Number(cols[3])) ? Number(cols[3]) : undefined;
    const eqRaw = cols[4] ?? "";
    let equivalents: number | undefined;
    let molPercent: number | undefined;
    if (eqRaw.endsWith("%")) {
      const mp = Number(eqRaw.replace(/%$/, "").trim());
      if (Number.isFinite(mp)) molPercent = mp;
    } else if (eqRaw && Number.isFinite(Number(eqRaw))) {
      equivalents = Number(eqRaw);
    }
    const isLimiting = /^true|yes|1|limiting$/i.test(cols[5] ?? "");
    out.push({
      name: cols[0],
      ...(role ? { role } : {}),
      ...(massMg !== undefined ? { massMg } : {}),
      ...(mmol !== undefined ? { mmol } : {}),
      ...(equivalents !== undefined ? { equivalents } : {}),
      ...(molPercent !== undefined ? { molPercent } : {}),
      ...(isLimiting ? { isLimiting: true } : {}),
    });
  }
  return out;
}

function parseNumericArray(raw: string): number[] {
  return raw
    .split(/[,;\r\n\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
}

/**
 * Parses a multi-row CSV/TSV screening table into a `PublicationTableSpec`.
 * Header cells may include optional `(unit)` and `[max]` / `[min]` highlight tags,
 * e.g. `Entry | Photocatalyst | Base | Yield (%) [max] | E-Factor [min]`.
 */
export function parseDelimitedPublicationTable(
  rawDelimited: string,
  meta: {
    readonly caption?: string;
    readonly tableNumber?: string | number;
    readonly label?: string;
    readonly footnotesRaw?: string;
    readonly latexFormulaStyle?: LatexFormulaStyle;
    readonly latexFootnoteLayout?: LatexFootnoteLayout;
    readonly highlightSecondBest?: boolean;
  } = {},
): PublicationTableSpec {
  const lines = rawDelimited
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (lines.length === 0) {
    return {
      caption: meta.caption,
      columns: [{ key: "col_0", header: "Entry" }],
      rows: [],
    };
  }

  const delimiter = lines[0].includes("|")
    ? "|"
    : lines[0].includes("\t")
      ? "\t"
      : ",";

  const splitRow = (line: string): string[] =>
    line.split(delimiter).map((cell) => cell.trim());

  const headerTokens = splitRow(lines[0]);
  const columns: PublicationColumnSpec[] = headerTokens.map((rawHdr, idx) => {
    let working = rawHdr;
    let highlightBest: BestHighlightDirection = "none";
    const hlMatch = /\[(max|min|none)\]\s*$/i.exec(working);
    if (hlMatch) {
      highlightBest = hlMatch[1].toLowerCase() as BestHighlightDirection;
      working = working.slice(0, hlMatch.index).trim();
    }
    let unit: string | undefined;
    const unitMatch = /\(([^()]+)\)\s*$/.exec(working);
    if (unitMatch) {
      unit = unitMatch[1].trim();
      working = working.slice(0, unitMatch.index).trim();
    }
    return {
      key: `col_${idx}`,
      header: working || `Col ${idx + 1}`,
      ...(unit ? { unit } : {}),
      ...(highlightBest !== "none" ? { highlightBest } : {}),
    };
  });

  const rows = lines.slice(1).map((line) => {
    const values = splitRow(line);
    const rowRecord: Record<string, string> = {};
    columns.forEach((col, cIdx) => {
      rowRecord[col.key] = values[cIdx] ?? "";
    });
    return rowRecord;
  });

  const footnotes: Record<string, string> = {};
  if (meta.footnotesRaw) {
    for (const fnLine of meta.footnotesRaw.split(/\r?\n/)) {
      const trimmed = fnLine.trim();
      if (!trimmed) continue;
      const m = /^([a-z]+)\s*[:.)]\s*(.+)$/i.exec(trimmed);
      if (m) {
        footnotes[m[1]] = m[2].trim();
      }
    }
  }

  return {
    caption: meta.caption,
    tableNumber: meta.tableNumber,
    label: meta.label,
    columns,
    rows,
    ...(Object.keys(footnotes).length > 0 ? { footnotes } : {}),
    options: {
      autoDetectFormulas: true,
      parseStringMetrics: true,
      highlightSecondBest: meta.highlightSecondBest ?? true,
      latexFormulaStyle: meta.latexFormulaStyle ?? "textsubscript",
      latexFootnoteLayout: meta.latexFootnoteLayout ?? "lines",
    },
  };
}

// ============================================================================
// Curated Scientific Presets Across All 4 Sub-Tabs
// ============================================================================

interface PhotoredoxPreset {
  readonly id: string;
  readonly label: string;
  readonly eOxV: string;
  readonly eRedV: string;
  readonly turnoverERedV: string;
  readonly turnoverEOxV: string;
  readonly referenceElectrode: ReferenceElectrode;
  readonly preferredCycle: QuenchingCycleMode | "any";
  readonly ledNm: string;
  readonly metalFreeOnly: boolean;
  readonly targetEtKcal: string;
  readonly chBdeKcal: string;
  readonly chPolarity: "hydridic" | "neutral" | "protic";
}

const PHOTOREDOX_PRESETS: readonly PhotoredoxPreset[] = [
  {
    id: "ni-decarboxylative",
    label: "Dual Ni/Ir Decarboxylative Coupling (427 nm)",
    eOxV: "0.95",
    eRedV: "",
    turnoverERedV: "-1.10",
    turnoverEOxV: "",
    referenceElectrode: "SCE",
    preferredCycle: "reductive",
    ledNm: "427",
    metalFreeOnly: false,
    targetEtKcal: "55.0",
    chBdeKcal: "93.5",
    chPolarity: "hydridic",
  },
  {
    id: "aryl-halide-ptz",
    label: "Metal-Free Aryl Halide Photoreduction (390 nm)",
    eOxV: "",
    eRedV: "-1.95",
    turnoverERedV: "",
    turnoverEOxV: "0.62",
    referenceElectrode: "SCE",
    preferredCycle: "oxidative",
    ledNm: "390",
    metalFreeOnly: true,
    targetEtKcal: "56.0",
    chBdeKcal: "96.0",
    chPolarity: "neutral",
  },
  {
    id: "acridinium-alkene",
    label: "Nicewicz Acridinium Alkene Oxidation (450 nm)",
    eOxV: "1.85",
    eRedV: "",
    turnoverERedV: "-0.45",
    turnoverEOxV: "",
    referenceElectrode: "SCE",
    preferredCycle: "reductive",
    ledNm: "450",
    metalFreeOnly: true,
    targetEtKcal: "53.0",
    chBdeKcal: "94.0",
    chPolarity: "hydridic",
  },
  {
    id: "dexter-tbadt-hat",
    label: "Dexter [2+2] Sensitization & TBADT C(sp3)-H HAT",
    eOxV: "1.40",
    eRedV: "-1.15",
    turnoverERedV: "",
    turnoverEOxV: "",
    referenceElectrode: "SCE",
    preferredCycle: "any",
    ledNm: "390",
    metalFreeOnly: false,
    targetEtKcal: "58.5",
    chBdeKcal: "92.0",
    chPolarity: "hydridic",
  },
];

interface PkaBasePreset {
  readonly id: string;
  readonly label: string;
  readonly substrateId: string;
  readonly baseId: string;
  readonly solvent: PkaSolvent;
  readonly target: BaseSelectionTarget;
  readonly electrophile: ElectrophileContext;
  readonly hasEsterGroup: boolean;
  readonly hasBaseSensitiveChiralCenter: boolean;
  readonly requireNonNucleophilic: boolean;
}

const PKA_BASE_PRESETS: readonly PkaBasePreset[] = [
  {
    id: "phenol-williamson",
    label: "Williamson Phenol O-Alkylation (MeCN / Cs2CO3)",
    substrateId: "phenol",
    baseId: "cs2co3",
    solvent: "MeCN",
    target: "quantitative",
    electrophile: "primary_alkyl_halide",
    hasEsterGroup: false,
    hasBaseSensitiveChiralCenter: false,
    requireNonNucleophilic: false,
  },
  {
    id: "malonate-ester-safe",
    label: "Malonate Diester Alkylation (Ester Selectivity)",
    substrateId: "malonate_diester",
    baseId: "k2co3",
    solvent: "DMSO",
    target: "mild_selective",
    electrophile: "primary_alkyl_halide",
    hasEsterGroup: true,
    hasBaseSensitiveChiralCenter: false,
    requireNonNucleophilic: true,
  },
  {
    id: "nah-dmso-runaway",
    label: "Safety Audit: NaH + DMSO Runaway Hazard",
    substrateId: "indole_nh",
    baseId: "nah",
    solvent: "DMSO",
    target: "quantitative",
    electrophile: "primary_alkyl_halide",
    hasEsterGroup: false,
    hasBaseSensitiveChiralCenter: false,
    requireNonNucleophilic: true,
  },
  {
    id: "hoac-et3n-inversion",
    label: "HOAc + Et3N Protic-to-Aprotic Inversion",
    substrateId: "aliphatic_carboxylic_acid",
    baseId: "et3n",
    solvent: "H2O",
    target: "quantitative",
    electrophile: "none",
    hasEsterGroup: false,
    hasBaseSensitiveChiralCenter: false,
    requireNonNucleophilic: false,
  },
];

interface RedoxEquationPreset {
  readonly id: string;
  readonly label: string;
  readonly equation: string;
  readonly medium: ReactionMedium;
}

const REDOX_PRESETS: readonly RedoxEquationPreset[] = [
  {
    id: "permanganate-oxalate-acidic",
    label: "Acidic Permanganate + Oxalate (10 e-)",
    equation: "MnO4- + C2O4^2- -> Mn2+ + CO2",
    medium: "acidic",
  },
  {
    id: "permanganate-iodide-basic",
    label: "Basic Permanganate + Iodide -> MnO2 + IO3-",
    equation: "MnO4- + I- -> MnO2 + IO3-",
    medium: "basic",
  },
  {
    id: "jones-dichromate-ethanol",
    label: "Acidic Dichromate + Ethanol Oxidation (12 e-)",
    equation: "Cr2O7^2- + C2H6O -> Cr3+ + C2H4O2",
    medium: "acidic",
  },
  {
    id: "chlorine-disproportionation",
    label: "Alkaline Cl2 Disproportionation -> Cl- + ClO3-",
    equation: "Cl2 -> Cl- + ClO3-",
    medium: "basic",
  },
  {
    id: "high-coeff-coordination",
    label: "1176-e- BigInt Coordination Complex Stress Test",
    equation:
      "[Cr(N2H4CO)6]4[Cr(CN)6]3 + KMnO4 + H2SO4 -> K2Cr2O7 + MnSO4 + CO2 + KNO3 + K2SO4 + H2O",
    medium: "as_written",
  },
];

const DEFAULT_REAGENTS_TSV = [
  "N-Boc-proline | substrate | 107.6 | 0.50 | 1.0 | limiting",
  "4-Fluoroiodobenzene | reagent | 133.2 | 0.60 | 1.2 | false",
  "4CzIPN | catalyst | 3.9 | 0.005 | 1.0% | false",
  "NiCl2·glyme | catalyst | 5.5 | 0.025 | 5.0% | false",
  "Cs2CO3 | base | 244.4 | 0.75 | 1.5 | false",
].join("\n");

const DEFAULT_H1_NMR_TSV = [
  "7.38 | dd | 8.6/5.4 | 2 | ArH",
  "7.01 | t | 8.7 | 2 | ArH",
  "4.82 | dd | 8.1/3.4 | 1 | NCH",
  "3.60-3.44 | m | - | 2 | NCH2",
  "2.31-2.15 | m | - | 1 | CH2",
  "1.98-1.84 | m | - | 3 | CH2",
  "1.41 | s | - | 9 | Boc-tBu",
].join("\n");

const DEFAULT_PUBLICATION_TABLE_TSV = [
  "Entry | Photocatalyst | Base / Solvent | Yield (%) [max] | E-Factor [min]",
  "1 | [Ru(bpy)3]Cl2 | K2CO3 / MeCN | 54.2 ± 2.1 | 18.4",
  "2 | [Ir(dF(CF3)ppy)2(dtbbpy)]PF6 | Cs2CO3 / DMF | 91.6 ± 1.1^a | 7.2",
  "3 | 4CzIPN | Cs2CO3 / DMSO | 94.8 ± 0.9^a | 5.8",
  "4 | Mes-Acr-Me+ | DIPEA / MeCN | 31.0 ± 2.5^b | 29.1",
  "5 | Eosin Y | K2CO3 / DMSO | 68.5 ± 1.6 | 11.3",
].join("\n");

const DEFAULT_PUBLICATION_FOOTNOTES = [
  "a: Reaction scale 0.50 mmol under 450 nm blue LED irradiation (25 °C, 16 h); isolated yield after flash SiO2 chromatography.",
  "b: Incomplete conversion accompanied by competitive hydrodehalogenation observed by 19F NMR.",
].join("\n");

// ============================================================================
// Shared macOS 26 Blue-and-White Liquid Glass Style Helpers
// ============================================================================

const CARD_SURFACE_STYLE: React.CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "rgba(255, 255, 255, 0.86)",
  padding: "10px 12px",
};

const KPI_CARD_STYLE: React.CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background: "linear-gradient(180deg, rgba(255,255,255,0.96), rgba(239,246,255,0.72))",
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "6px 8px",
  borderRadius: 8,
  border: "1px solid rgba(148, 163, 184, 0.45)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
};

const LABEL_TITLE_STYLE: React.CSSProperties = {
  fontSize: 11.5,
  fontWeight: 600,
  color: "#334155",
  marginBottom: 4,
  display: "block",
};

const PRESET_BTN_STYLE: React.CSSProperties = {
  padding: "4px 10px",
  borderRadius: 8,
  border: "1px solid rgba(37, 99, 235, 0.24)",
  background: "#ffffff",
  color: "#1d4ed8",
  fontSize: 11.5,
  fontWeight: 600,
  cursor: "pointer",
};

// ============================================================================
// Main Component
// ============================================================================

export function DrawSynthesisAndProsePanel({
  defaultExpanded,
  defaultOpen,
  initialTab = "photoredox",
  title = "Synthesis Condition Matcher & ACS Manuscript Prose / Booktabs Table Drafter",
}: DrawSynthesisAndProsePanelProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded ?? defaultOpen ?? true);
  const [activeTab, setActiveTab] = useState<DrawSynthesisSubTab>(initialTab);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopyText = useCallback((key: string, content: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(content);
    }
    setCopiedKey(key);
  }, []);

  // --------------------------------------------------------------------------
  // Tab 1 State: 24-Photocatalyst Redox Window & Dexter E_T Matcher
  // --------------------------------------------------------------------------
  const [eOxStr, setEOxStr] = useState<string>("0.95");
  const [eRedStr, setERedStr] = useState<string>("");
  const [turnoverERedStr, setTurnoverERedStr] = useState<string>("-1.10");
  const [turnoverEOxStr, setTurnoverEOxStr] = useState<string>("");
  const [refElectrode, setRefElectrode] = useState<ReferenceElectrode>("SCE");
  const [preferredCycle, setPreferredCycle] = useState<QuenchingCycleMode | "any">("reductive");
  const [ledNmStr, setLedNmStr] = useState<string>("427");
  const [strictLed, setStrictLed] = useState<boolean>(false);
  const [metalFreeOnly, setMetalFreeOnly] = useState<boolean>(false);
  const [requireClosedCycle, setRequireClosedCycle] = useState<boolean>(true);
  const [familyFilter, setFamilyFilter] = useState<PhotocatalystFamily | "all">("all");
  const [quencherConcStr, setQuencherConcStr] = useState<string>("0.10");
  const [targetEtStr, setTargetEtStr] = useState<string>("55.0");
  const [chBdeStr, setChBdeStr] = useState<string>("93.5");
  const [chPolarity, setChPolarity] = useState<"hydridic" | "neutral" | "protic">("hydridic");
  const [batchPhotoCsv, setBatchPhotoCsv] = useState<string>(
    "Boc-Pro-OCs, 0.95, -, 58.0\n4-Bromoanisole, -, -1.95, 62.0\nStyrene, 1.85, -, 53.5",
  );

  const applyPhotoredoxPreset = useCallback((p: PhotoredoxPreset) => {
    setEOxStr(p.eOxV);
    setERedStr(p.eRedV);
    setTurnoverERedStr(p.turnoverERedV);
    setTurnoverEOxStr(p.turnoverEOxV);
    setRefElectrode(p.referenceElectrode);
    setPreferredCycle(p.preferredCycle);
    setLedNmStr(p.ledNm);
    setMetalFreeOnly(p.metalFreeOnly);
    setTargetEtStr(p.targetEtKcal);
    setChBdeStr(p.chBdeKcal);
    setChPolarity(p.chPolarity);
    setFamilyFilter("all");
  }, []);

  const photoredoxEval = useMemo((): {
    report: PhotoredoxMatchReport | null;
    tripletMatches: readonly TripletSensitizerMatch[];
    hatAssessments: readonly DirectHatAssessment[];
    svgUri: string | null;
    error: string | null;
  } => {
    try {
      const parseOpt = (s: string): number | undefined => {
        const t = s.trim();
        if (!t) return undefined;
        const n = Number(t);
        return Number.isFinite(n) ? n : undefined;
      };
      const substrateEOxV = parseOpt(eOxStr);
      const substrateERedV = parseOpt(eRedStr);
      const turnoverERedV = parseOpt(turnoverERedStr);
      const turnoverEOxV = parseOpt(turnoverEOxStr);
      const irradiationWavelengthNm = parseOpt(ledNmStr);
      const quencherConcentrationM = Math.max(0.001, parseOpt(quencherConcStr) ?? 0.1);

      const report =
        substrateEOxV !== undefined || substrateERedV !== undefined
          ? matchPhotoredoxCatalysts({
              substrateEOxV,
              substrateERedV,
              turnoverERedV,
              turnoverEOxV,
              referenceElectrode: refElectrode,
              preferredCycle,
              requireClosedCycle,
              irradiationWavelengthNm,
              strictWavelengthFilter: strictLed,
              metalFreeOnly,
              ...(familyFilter !== "all" ? { families: [familyFilter] } : {}),
              quencherConcentrationM,
            })
          : null;

      const etVal = parseOpt(targetEtStr);
      const tripletMatches =
        etVal !== undefined && etVal > 0
          ? matchTripletEnergySensitizers(etVal, {
              metalFreeOnly,
              irradiationWavelengthNm,
            })
          : [];

      const bdeVal = parseOpt(chBdeStr);
      const hatAssessments =
        bdeVal !== undefined && bdeVal > 0
          ? evaluateDirectHatCatalysts(bdeVal, chPolarity)
          : [];

      const svgUri = report ? toSvgDataUri(buildPhotoredoxWindowSvg(report, 8)) : null;

      return {
        report,
        tripletMatches,
        hatAssessments,
        svgUri,
        error:
          report === null
            ? "Enter at least one of Substrate E_ox (V) or Substrate E_red (V) to rank SET photocatalysts."
            : null,
      };
    } catch (err) {
      return {
        report: null,
        tripletMatches: [],
        hatAssessments: [],
        svgUri: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    eOxStr,
    eRedStr,
    turnoverERedStr,
    turnoverEOxStr,
    refElectrode,
    preferredCycle,
    requireClosedCycle,
    ledNmStr,
    strictLed,
    metalFreeOnly,
    familyFilter,
    quencherConcStr,
    targetEtStr,
    chBdeStr,
    chPolarity,
  ]);

  const batchPhotoResults = useMemo(() => {
    const parsedRows = parseBatchPhotoredoxCsv(batchPhotoCsv);
    return parsedRows.map((row) => {
      let topSet = "—";
      if (row.eOxV !== undefined || row.eRedV !== undefined) {
        const rep = matchPhotoredoxCatalysts({
          substrateEOxV: row.eOxV,
          substrateERedV: row.eRedV,
          referenceElectrode: refElectrode,
          metalFreeOnly,
        });
        const best = rep.feasibleMatches[0];
        topSet = best
          ? `${best.catalyst.id} (${best.bestCycleMode}, ${best.suitabilityScore.toFixed(0)} pts)`
          : "No feasible SET match";
      }
      let topEnT = "—";
      if (row.eTKcalMol !== undefined && row.eTKcalMol > 0) {
        const ent = matchTripletEnergySensitizers(row.eTKcalMol, { metalFreeOnly }).find(
          (m) => m.isFeasible,
        );
        topEnT = ent
          ? `${ent.catalyst.id} (E_T ${ent.catalyst.tripletEnergyKcalMol.toFixed(1)}, ΔG ${ent.deltaGEnTKcalMol.toFixed(1)})`
          : "No feasible EnT";
      }
      return { row, topSet, topEnT };
    });
  }, [batchPhotoCsv, refElectrode, metalFreeOnly]);

  // --------------------------------------------------------------------------
  // Tab 2 State: H2O / DMSO / MeCN Cross-Solvent pKa & Base Advisor
  // --------------------------------------------------------------------------
  const [substrateId, setSubstrateId] = useState<string>("phenol");
  const [useCustomPka, setUseCustomPka] = useState<boolean>(false);
  const [customPkaStr, setCustomPkaStr] = useState<string>("18.0");
  const [baseId, setBaseId] = useState<string>("cs2co3");
  const [pkaSolvent, setPkaSolvent] = useState<PkaSolvent>("MeCN");
  const [baseTarget, setBaseTarget] = useState<BaseSelectionTarget>("quantitative");
  const [baseEquivStr, setBaseEquivStr] = useState<string>("1.20");
  const [electrophileCtx, setElectrophileCtx] = useState<ElectrophileContext>(
    "primary_alkyl_halide",
  );
  const [hasEsterGroup, setHasEsterGroup] = useState<boolean>(false);
  const [isMethylEster, setIsMethylEster] = useState<boolean>(false);
  const [hasNitrileGroup, setHasNitrileGroup] = useState<boolean>(false);
  const [hasChiralCenter, setHasChiralCenter] = useState<boolean>(false);
  const [requireNonNucleophilic, setRequireNonNucleophilic] = useState<boolean>(false);
  const [multiSiteCsv, setMultiSiteCsv] = useState<string>(
    "C4-Phenolic OH, phenol\nN1-Indole NH, indole_nh\nCarboxylic Acid, aromatic_carboxylic_acid",
  );

  const applyPkaPreset = useCallback((p: PkaBasePreset) => {
    setUseCustomPka(false);
    setSubstrateId(p.substrateId);
    setBaseId(p.baseId);
    setPkaSolvent(p.solvent);
    setBaseTarget(p.target);
    setElectrophileCtx(p.electrophile);
    setHasEsterGroup(p.hasEsterGroup);
    setHasChiralCenter(p.hasBaseSensitiveChiralCenter);
    setRequireNonNucleophilic(p.requireNonNucleophilic);
  }, []);

  const pkaAnalysis = useMemo((): {
    pairEval: DeprotonationEvaluationResult | null;
    recommendations: BaseSelectionReport | null;
    shiftReport: SolventPkaShiftReport | null;
    svgUri: string | null;
    error: string | null;
  } => {
    try {
      const substrateParam = useCustomPka
        ? {
            customPka: Number.isFinite(Number(customPkaStr)) ? Number(customPkaStr) : 18.0,
            name: `Custom Functional Group (pKa ${customPkaStr})`,
          }
        : substrateId;

      const eqNum = Number(baseEquivStr);
      const baseEquivalents = Number.isFinite(eqNum) && eqNum > 0 ? eqNum : 1.0;

      const pairEval = evaluateDeprotonation({
        substrate: substrateParam,
        base: baseId,
        solvent: pkaSolvent,
        baseEquivalents,
        electrophilePresent: electrophileCtx,
        hasEsterGroup,
        isMethylEster,
        hasNitrileGroup,
        hasBaseSensitiveChiralCenter: hasChiralCenter,
      });

      const recommendations = recommendBasesForSubstrate({
        substrate: substrateParam,
        solvent: pkaSolvent,
        target: baseTarget,
        requireNonNucleophilic,
        electrophilePresent: electrophileCtx,
        hasEsterGroup,
        isMethylEster,
        hasNitrileGroup,
        hasBaseSensitiveChiralCenter: hasChiralCenter,
        maxResults: 6,
      });

      const shiftReport = !useCustomPka ? compareSolventPkaShift(substrateId, baseId) : null;
      const svgUri = shiftReport ? toSvgDataUri(buildCrossSolventPkaSvg(shiftReport)) : null;

      return { pairEval, recommendations, shiftReport, svgUri, error: null };
    } catch (err) {
      return {
        pairEval: null,
        recommendations: null,
        shiftReport: null,
        svgUri: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    useCustomPka,
    customPkaStr,
    substrateId,
    baseId,
    pkaSolvent,
    baseEquivStr,
    electrophileCtx,
    hasEsterGroup,
    isMethylEster,
    hasNitrileGroup,
    hasChiralCenter,
    baseTarget,
    requireNonNucleophilic,
  ]);

  const multiSiteRanked = useMemo(() => {
    const sites = parsePolyfunctionalPkaSites(multiSiteCsv);
    const evaluated = sites
      .map((site) => {
        const asNum = Number(site.groupOrPka);
        const found = Number.isFinite(asNum) ? undefined : findFunctionalGroupPka(site.groupOrPka);
        const resolvedPka = Number.isFinite(asNum)
          ? asNum
          : found
            ? found.pka[pkaSolvent]
            : undefined;
        if (resolvedPka === undefined) return null;
        const ev = evaluateDeprotonation({
          substrate: found ? found.id : { customPka: resolvedPka, name: site.siteLabel },
          base: baseId,
          solvent: pkaSolvent,
        });
        return {
          siteLabel: site.siteLabel,
          groupName: found ? found.name : `Custom (${resolvedPka.toFixed(1)})`,
          pka: resolvedPka,
          deprotPct: ev.deprotonationPercent,
          regime: ev.regime,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.pka - b.pka);
    return evaluated;
  }, [multiSiteCsv, pkaSolvent, baseId]);

  // --------------------------------------------------------------------------
  // Tab 3 State: Exact BigInt Nullspace Acidic/Basic Redox Equation Balancer
  // --------------------------------------------------------------------------
  const [redoxEquation, setRedoxEquation] = useState<string>("MnO4- + C2O4^2- -> Mn2+ + CO2");
  const [redoxMedium, setRedoxMedium] = useState<ReactionMedium>("acidic");
  const [batchRedoxText, setBatchRedoxText] = useState<string>(
    [
      "MnO4- + Fe2+ -> Mn2+ + Fe3+ | acidic",
      "CrO4^2- + S2- -> Cr(OH)3 + S | basic",
      "Cu + HNO3 -> Cu(NO3)2 + NO + H2O | as_written",
    ].join("\n"),
  );

  const redoxOutcome = useMemo((): {
    result: BalancedRedoxEquationResult | null;
    error: string | null;
  } => {
    try {
      const res = balanceChemicalEquation(redoxEquation, { medium: redoxMedium });
      return { result: res, error: null };
    } catch (err) {
      return { result: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [redoxEquation, redoxMedium]);

  const batchRedoxResults = useMemo(() => {
    return parseBatchRedoxEquations(batchRedoxText, redoxMedium).map((item) => {
      try {
        const balanced = balanceChemicalEquation(item.equation, { medium: item.medium });
        return {
          input: item.equation,
          medium: item.medium,
          balancedEquation: balanced.balancedEquation,
          electrons: balanced.electronsTransferred,
          error: null as string | null,
        };
      } catch (err) {
        return {
          input: item.equation,
          medium: item.medium,
          balancedEquation: "",
          electrons: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    });
  }, [batchRedoxText, redoxMedium]);

  // --------------------------------------------------------------------------
  // Tab 4 State: Zero-Fabrication JOC/RSC Paragraph Drafter & Booktabs Exporter
  // --------------------------------------------------------------------------
  const [titleCompound, setTitleCompound] = useState<string>(
    "tert-Butyl 2-(4-fluorophenyl)pyrrolidine-1-carboxylate",
  );
  const [compoundLabel, setCompoundLabel] = useState<string>("3a");
  const [molecularFormula, setMolecularFormula] = useState<string>("C15H20FNO2");
  const [physicalState, setPhysicalState] =
    useState<NonNullable<ExperimentalProcedureInput["physicalState"]>>("solid");
  const [appearance, setAppearance] = useState<string>("white crystalline solid");
  const [scaleMmolStr, setScaleMmolStr] = useState<string>("0.50");
  const [vessel, setVessel] = useState<string>("an oven-dried 15 mL Schlenk tube");
  const [atmosphere, setAtmosphere] = useState<string>("N2");
  const [solventName, setSolventName] = useState<string>("DMF");
  const [solventVolMlStr, setSolventVolMlStr] = useState<string>("5.0");
  const [tempStr, setTempStr] = useState<string>("25");
  const [timeHoursStr, setTimeHoursStr] = useState<string>("16");
  const [purifMethod, setPurifMethod] = useState<string>("flash column chromatography");
  const [purifEluent, setPurifEluent] = useState<string>("hexanes/EtOAc 4:1");
  const [yieldMassMgStr, setYieldMassMgStr] = useState<string>("122.0");
  const [yieldPctStr, setYieldPctStr] = useState<string>("92");
  const [mpLowStr, setMpLowStr] = useState<string>("78");
  const [mpHighStr, setMpHighStr] = useState<string>("79");
  const [rfValStr, setRfValStr] = useState<string>("0.42");
  const [reagentsTsv, setReagentsTsv] = useState<string>(DEFAULT_REAGENTS_TSV);
  const [nmrSolvent, setNmrSolvent] = useState<string>("CDCl3");
  const [h1FreqStr, setH1FreqStr] = useState<string>("400");
  const [h1PeaksTsv, setH1PeaksTsv] = useState<string>(DEFAULT_H1_NMR_TSV);
  const [c13FreqStr, setC13FreqStr] = useState<string>("101");
  const [c13PeaksStr, setC13PeaksStr] = useState<string>(
    "161.6, 154.6, 140.5, 127.1, 115.1, 79.4, 60.6, 46.9, 36.0, 28.5, 23.3",
  );
  const [f19PeaksStr, setF19PeaksStr] = useState<string>("-116.8");
  const [irBandsStr, setIrBandsStr] = useState<string>("2975, 1692, 1510, 1391, 1162, 834");
  const [hrmsIonization, setHrmsIonization] = useState<string>("ESI-TOF");
  const [hrmsAdduct, setHrmsAdduct] = useState<string>("[M + Na]+");
  const [hrmsFoundStr, setHrmsFoundStr] = useState<string>("288.1372");
  const [proseStyleTarget, setProseStyleTarget] = useState<
    "jocText" | "jocLatex" | "rscText" | "rscLatex"
  >("jocText");

  const loadProsePreset = useCallback((mode: "pass" | "audit-drift") => {
    if (mode === "pass") {
      setTitleCompound("tert-Butyl 2-(4-fluorophenyl)pyrrolidine-1-carboxylate");
      setCompoundLabel("3a");
      setMolecularFormula("C15H20FNO2");
      setPhysicalState("solid");
      setAppearance("white crystalline solid");
      setScaleMmolStr("0.50");
      setYieldMassMgStr("122.0");
      setYieldPctStr("92");
      setMpLowStr("78");
      setMpHighStr("79");
      setRfValStr("0.42");
      setH1PeaksTsv(DEFAULT_H1_NMR_TSV);
      setC13PeaksStr("161.6, 154.6, 140.5, 127.1, 115.1, 79.4, 60.6, 46.9, 36.0, 28.5, 23.3");
      setF19PeaksStr("-116.8");
      setIrBandsStr("2975, 1692, 1510, 1391, 1162, 834");
      setHrmsAdduct("[M + Na]+");
      setHrmsFoundStr("288.1372");
    } else {
      // Zero-fabrication partial entry + >5 ppm HRMS mass drift + 1H proton delta
      setTitleCompound("Methyl 4-acetylbenzoate");
      setCompoundLabel("4b");
      setMolecularFormula("C10H10O3");
      setPhysicalState("oil");
      setAppearance("pale yellow oil");
      setScaleMmolStr("0.40");
      setYieldMassMgStr("61.3");
      setYieldPctStr("86");
      setMpLowStr("");
      setMpHighStr("");
      setRfValStr("");
      setH1PeaksTsv("8.12 | d | 8.4 | 2 | ArH\n8.01 | d | 8.4 | 2 | ArH\n3.95 | s | - | 3 | OMe");
      setC13PeaksStr("197.6, 166.3, 140.2, 133.9, 129.8, 128.2, 52.5, 26.9");
      setF19PeaksStr("");
      setIrBandsStr("");
      setHrmsAdduct("[M + H]+");
      setHrmsFoundStr("179.0735");
    }
  }, []);

  const proseResult = useMemo((): {
    formatted: FormattedExperimentalResult | null;
    error: string | null;
  } => {
    try {
      const optNum = (s: string): number | undefined => {
        const t = s.trim();
        if (!t) return undefined;
        const n = Number(t);
        return Number.isFinite(n) ? n : undefined;
      };

      const scaleMmol = optNum(scaleMmolStr);
      const solventVol = optNum(solventVolMlStr);
      const tempNum = optNum(tempStr);
      const timeH = optNum(timeHoursStr);
      const massMg = optNum(yieldMassMgStr);
      const pct = optNum(yieldPctStr);
      const mpLow = optNum(mpLowStr);
      const mpHigh = optNum(mpHighStr);
      const rfVal = optNum(rfValStr);
      const h1Peaks = parseH1NmrPeaksTsv(h1PeaksTsv);
      const c13Peaks = parseNumericArray(c13PeaksStr);
      const f19Peaks = parseNumericArray(f19PeaksStr);
      const irBands = parseNumericArray(irBandsStr);
      const reagents = parseReagentsTsv(reagentsTsv);
      const foundMz = optNum(hrmsFoundStr);

      const input: ExperimentalProcedureInput = {
        titleCompound,
        ...(compoundLabel.trim() ? { compoundLabel: compoundLabel.trim() } : {}),
        ...(molecularFormula.trim() ? { molecularFormula: molecularFormula.trim() } : {}),
        physicalState,
        ...(appearance.trim() ? { appearance: appearance.trim() } : {}),
        ...(vessel.trim() ? { reactionVessel: vessel.trim() } : {}),
        ...(atmosphere.trim() ? { atmosphere: atmosphere.trim() } : {}),
        ...(scaleMmol !== undefined ? { scale: { mmol: scaleMmol } } : {}),
        ...(reagents.length > 0 ? { reagents } : {}),
        ...(solventName.trim()
          ? {
              solvent: {
                name: solventName.trim(),
                ...(solventVol !== undefined ? { volumeMl: solventVol } : {}),
                anhydrous: true,
                degassed: true,
              },
            }
          : {}),
        ...(tempStr.trim()
          ? { temperature: tempNum !== undefined ? tempNum : tempStr.trim() }
          : {}),
        ...(timeH !== undefined ? { time: { hours: timeH } } : {}),
        ...(purifMethod.trim()
          ? {
              purification: {
                method: purifMethod.trim(),
                stationaryPhase: "silica gel",
                ...(purifEluent.trim() ? { eluent: purifEluent.trim() } : {}),
              },
            }
          : {}),
        ...(rfVal !== undefined
          ? { rf: { value: rfVal, ...(purifEluent.trim() ? { eluent: purifEluent.trim() } : {}) } }
          : {}),
        ...(massMg !== undefined || pct !== undefined
          ? {
              yield: {
                ...(massMg !== undefined ? { massMg } : {}),
                ...(pct !== undefined ? { percent: pct } : {}),
                derivePercentFromStoichiometry: true,
              },
            }
          : {}),
        ...(mpLow !== undefined
          ? { mp: { lowC: mpLow, ...(mpHigh !== undefined ? { highC: mpHigh } : {}) } }
          : {}),
        ...(h1Peaks.length > 0
          ? {
              h1Nmr: {
                frequencyMhz: optNum(h1FreqStr) ?? 400,
                solvent: nmrSolvent.trim() || "CDCl3",
                peaks: h1Peaks,
              },
            }
          : {}),
        ...(c13Peaks.length > 0
          ? {
              c13Nmr: {
                frequencyMhz: optNum(c13FreqStr) ?? 101,
                solvent: nmrSolvent.trim() || "CDCl3",
                protonDecoupled: true,
                peaks: c13Peaks,
              },
            }
          : {}),
        ...(f19Peaks.length > 0
          ? {
              f19Nmr: {
                frequencyMhz: 376,
                solvent: nmrSolvent.trim() || "CDCl3",
                peaks: f19Peaks,
              },
            }
          : {}),
        ...(irBands.length > 0
          ? { ir: { technique: "ATR", bandsCm1: irBands } }
          : {}),
        ...(foundMz !== undefined && hrmsAdduct.trim()
          ? {
              hrms: {
                ionization: hrmsIonization.trim() || "ESI-TOF",
                adduct: hrmsAdduct.trim(),
                foundMz,
              },
            }
          : {}),
      };

      return { formatted: formatExperimentalParagraph(input), error: null };
    } catch (err) {
      return { formatted: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    titleCompound,
    compoundLabel,
    molecularFormula,
    physicalState,
    appearance,
    scaleMmolStr,
    vessel,
    atmosphere,
    solventName,
    solventVolMlStr,
    tempStr,
    timeHoursStr,
    purifMethod,
    purifEluent,
    yieldMassMgStr,
    yieldPctStr,
    mpLowStr,
    mpHighStr,
    rfValStr,
    reagentsTsv,
    nmrSolvent,
    h1FreqStr,
    h1PeaksTsv,
    c13FreqStr,
    c13PeaksStr,
    f19PeaksStr,
    irBandsStr,
    hrmsIonization,
    hrmsAdduct,
    hrmsFoundStr,
  ]);

  // Publication Table Exporter state
  const [tableCaption, setTableCaption] = useState<string>(
    "Photoredox Catalyst and Base Optimization for Decarboxylative Arylation of N-Boc-Proline",
  );
  const [tableLabel, setTableLabel] = useState<string>("tab:photoredox-opt");
  const [tableTsv, setTableTsv] = useState<string>(DEFAULT_PUBLICATION_TABLE_TSV);
  const [tableFootnotesRaw, setTableFootnotesRaw] = useState<string>(DEFAULT_PUBLICATION_FOOTNOTES);
  const [latexFormulaStyle, setLatexFormulaStyle] = useState<LatexFormulaStyle>("textsubscript");
  const [latexFootnoteLayout, setLatexFootnoteLayout] = useState<LatexFootnoteLayout>("lines");
  const [highlightSecondBest, setHighlightSecondBest] = useState<boolean>(true);
  const [tableExportTarget, setTableExportTarget] = useState<"latex" | "wordHtml" | "markdown">(
    "latex",
  );

  const loadTablePreset = useCallback((preset: "catalysis" | "bioassay") => {
    if (preset === "catalysis") {
      setTableCaption(
        "Photoredox Catalyst and Base Optimization for Decarboxylative Arylation of N-Boc-Proline",
      );
      setTableLabel("tab:photoredox-opt");
      setTableTsv(DEFAULT_PUBLICATION_TABLE_TSV);
      setTableFootnotesRaw(DEFAULT_PUBLICATION_FOOTNOTES);
    } else {
      setTableCaption("Structure-Activity Relationship and Kinase IC50 Selectivity Profile");
      setTableLabel("tab:sar-ic50");
      setTableTsv(
        [
          "Compound | R1 Substituent | Formula | IC50 (nM) [min] | Microsomal t1/2 (min) [max]",
          "3a | 4-F-C6H4 | C15H20FNO2 | 12.4 ± 1.1^a | 84 ± 5",
          "3b | 4-CF3-C6H4 | C16H20F3NO2 | 4.8 ± 0.6^a | 112 ± 7",
          "3c | 2-Pyridyl | C14H20N2O2 | 29.5 ± 2.4 | 96 ± 6",
          "3d | H (control) | C9H17NO2 | > 1000^b | 45 ± 4",
        ].join("\n"),
      );
      setTableFootnotesRaw(
        [
          "a: Mean ± SD of triplicate TR-FRET dose-response assays (10-point 3-fold dilution).",
          "b: Less than 20% inhibition at 1000 nM highest tested concentration.",
        ].join("\n"),
      );
    }
  }, []);

  const tableBundle = useMemo((): {
    spec: PublicationTableSpec;
    exported: PublicationTableExportResult | null;
    error: string | null;
  } => {
    const spec = parseDelimitedPublicationTable(tableTsv, {
      caption: tableCaption,
      tableNumber: 1,
      label: tableLabel,
      footnotesRaw: tableFootnotesRaw,
      latexFormulaStyle,
      latexFootnoteLayout,
      highlightSecondBest,
    });
    try {
      return { spec, exported: exportPublicationTable(spec), error: null };
    } catch (err) {
      return { spec, exported: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    tableTsv,
    tableCaption,
    tableLabel,
    tableFootnotesRaw,
    latexFormulaStyle,
    latexFootnoteLayout,
    highlightSecondBest,
  ]);

  const subTabs: ReadonlyArray<{ readonly id: DrawSynthesisSubTab; readonly label: string }> = [
    { id: "photoredox", label: "1. 24-Photocatalyst Redox & Dexter E_T" },
    { id: "pka-base", label: "2. H2O / DMSO / MeCN pKa & Base Advisor" },
    { id: "redox-balancer", label: "3. Exact BigInt Redox Balancer" },
    { id: "manuscript-prose", label: "4. ACS/RSC Prose & Booktabs Exporter" },
  ];

  const topPhotoMatch = photoredoxEval.report?.feasibleMatches[0] ?? null;
  const topPhotoCycle = topPhotoMatch
    ? topPhotoMatch.bestCycleMode === "reductive"
      ? topPhotoMatch.reductiveCycle
      : topPhotoMatch.oxidativeCycle
    : null;
  const feasibleTriplets = photoredoxEval.tripletMatches.filter((t) => t.isFeasible);
  const topTriplet = feasibleTriplets[0] ?? null;
  const topHat = photoredoxEval.hatAssessments[0] ?? null;

  return (
    <section
      aria-label={title}
      data-testid="draw-synthesis-prose-panel"
      style={{
        borderRadius: 16,
        border: "1px solid rgba(37,99,235,0.16)",
        background:
          "linear-gradient(180deg, rgba(255,255,255,0.95), rgba(244,248,255,0.90))",
        boxShadow: "0 10px 28px rgba(37, 99, 235, 0.07)",
        backdropFilter: "blur(16px)",
        padding: "14px 16px",
        marginTop: 12,
        color: "#0f172a",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      {/* Collapsible Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            aria-hidden="true"
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(37, 99, 235, 0.12)",
              color: "#1d4ed8",
              fontWeight: 700,
              fontSize: 15,
            }}
          >
            ✦
          </span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 650, color: "#0f172a" }}>{title}</div>
            <div style={{ fontSize: 12, color: "#475569" }}>
              24-Photocatalyst SET/Dexter Atlas · 42-Group Cross-Solvent pKa &amp; 22-Base
              Advisor · Exact BigInt ker(A) Redox · Zero-Fabrication JOC/RSC &amp; Booktabs
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="toggle-draw-synthesis-prose-panel"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          style={{
            padding: "6px 12px",
            borderRadius: 10,
            border: "1px solid rgba(37, 99, 235, 0.25)",
            background: expanded ? "rgba(239, 246, 255, 0.9)" : "#2563eb",
            color: expanded ? "#1e3a8a" : "#ffffff",
            fontSize: 12.5,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {expanded ? "▾ Collapse Workbench" : "▸ Expand Workbench"}
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 12 }}>
          {/* 4 Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="Synthesis and Manuscript Sub-Tabs"
            style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
          >
            {subTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`subtab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "6px 13px",
                    borderRadius: 999,
                    border: isActive
                      ? "1px solid #2563eb"
                      : "1px solid rgba(148, 163, 184, 0.36)",
                    background: isActive ? "rgba(37, 99, 235, 0.11)" : "#ffffff",
                    color: isActive ? "#1d4ed8" : "#334155",
                    fontSize: 12.5,
                    fontWeight: isActive ? 650 : 500,
                    cursor: "pointer",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: PHOTOREDOX CATALYST & DEXTER E_T MATCHER
             ================================================================ */}
          {activeTab === "photoredox" && (
            <div
              data-testid="tab-panel-photoredox"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* 1-Click Presets */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 10,
                  background: "rgba(239, 246, 255, 0.72)",
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#1e3a8a" }}>
                  1-Click Photoredox Presets:
                </span>
                {PHOTOREDOX_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`photoredox-preset-${p.id}`}
                    onClick={() => applyPhotoredoxPreset(p)}
                    style={PRESET_BTN_STYLE}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* KPI Summary Cards */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                  gap: 10,
                }}
              >
                <div data-testid="kpi-photoredox-feasible-count" style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                    FEASIBLE SET CATALYSTS
                  </span>
                  <span style={{ fontSize: 18, fontWeight: 700, color: "#1d4ed8" }}>
                    {photoredoxEval.report
                      ? `${photoredoxEval.report.feasibleMatches.length} / ${PHOTOREDOX_CATALYST_ATLAS.length}`
                      : "0 / 24"}
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    Ref: {refElectrode} · Cycle: {preferredCycle}
                  </span>
                </div>

                <div data-testid="kpi-photoredox-top-catalyst" style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                    TOP SET PHOTOCATALYST
                  </span>
                  <span style={{ fontSize: 16, fontWeight: 700, color: "#0f172a" }}>
                    {topPhotoMatch ? topPhotoMatch.catalyst.id : "None Feasible"}
                  </span>
                  <span style={{ fontSize: 11, color: "#1e40af" }}>
                    {topPhotoMatch
                      ? `Score ${topPhotoMatch.suitabilityScore.toFixed(1)}/100 · ${topPhotoMatch.bestCycleMode} · ${topPhotoMatch.catalyst.recommendedLedNm} nm LED`
                      : "Adjust potentials or LED filter"}
                  </span>
                </div>

                <div data-testid="kpi-photoredox-kinetics" style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                    REHM-WELLER ΔG_PET &amp; η_q
                  </span>
                  <span style={{ fontSize: 16, fontWeight: 700, color: "#059669" }}>
                    {topPhotoCycle
                      ? `${topPhotoCycle.deltaGEv.toFixed(2)} eV (${(
                          topPhotoCycle.kinetics.quenchingFraction * 100
                        ).toFixed(1)}%)`
                      : "—"}
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>
                    {topPhotoCycle
                      ? `${topPhotoCycle.deltaGKcalMol.toFixed(1)} kcal/mol · K_SV = ${topPhotoCycle.kinetics.ksvM1.toExponential(
                          2,
                        )} M⁻¹`
                      : "Stern-Volmer interception"}
                  </span>
                </div>

                <div data-testid="kpi-photoredox-dexter-hat" style={KPI_CARD_STYLE}>
                  <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                    DEXTER E_T &amp; DIRECT HAT
                  </span>
                  <span style={{ fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
                    {topTriplet
                      ? `${topTriplet.catalyst.id} (${topTriplet.catalyst.tripletEnergyKcalMol.toFixed(1)} kcal)`
                      : "No EnT Match"}
                  </span>
                  <span style={{ fontSize: 11, color: topHat?.isFeasible ? "#059669" : "#b45309" }}>
                    {topHat
                      ? `TBADT HAT: ${topHat.isFeasible ? "Feasible" : "Infeasible"} (margin ${
                          topHat.bdeMarginKcalMol >= 0 ? "+" : ""
                        }${topHat.bdeMarginKcalMol.toFixed(1)} kcal)`
                      : `${feasibleTriplets.length} sensitizers feasible`}
                  </span>
                </div>
              </div>

              {/* Structured Form Inputs */}
              <div
                style={{
                  ...CARD_SURFACE_STYLE,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 10,
                }}
              >
                <label>
                  <span style={LABEL_TITLE_STYLE}>Substrate E_1/2(ox) (V)</span>
                  <input
                    type="text"
                    aria-label="Substrate E_ox (V)"
                    value={eOxStr}
                    onChange={(e) => setEOxStr(e.target.value)}
                    placeholder="e.g. 0.95"
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Substrate E_1/2(red) (V)</span>
                  <input
                    type="text"
                    aria-label="Substrate E_red (V)"
                    value={eRedStr}
                    onChange={(e) => setERedStr(e.target.value)}
                    placeholder="e.g. -1.95"
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Turnover E_red (V, opt.)</span>
                  <input
                    type="text"
                    aria-label="Turnover E_red (V)"
                    value={turnoverERedStr}
                    onChange={(e) => setTurnoverERedStr(e.target.value)}
                    placeholder="e.g. -1.10"
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Turnover E_ox (V, opt.)</span>
                  <input
                    type="text"
                    aria-label="Turnover E_ox (V)"
                    value={turnoverEOxStr}
                    onChange={(e) => setTurnoverEOxStr(e.target.value)}
                    placeholder="e.g. 0.62"
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Reference Electrode</span>
                  <select
                    aria-label="Reference Electrode"
                    value={refElectrode}
                    onChange={(e) => setRefElectrode(e.target.value as ReferenceElectrode)}
                    style={INPUT_STYLE}
                  >
                    <option value="SCE">SCE</option>
                    <option value="Fc+/Fc">Fc+/Fc (MeCN)</option>
                    <option value="Ag/AgCl">Ag/AgCl (sat. KCl)</option>
                    <option value="Ag/AgNO3">Ag/AgNO3 (MeCN)</option>
                    <option value="NHE">NHE</option>
                  </select>
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Quenching Manifold</span>
                  <select
                    aria-label="Quenching Manifold"
                    value={preferredCycle}
                    onChange={(e) =>
                      setPreferredCycle(e.target.value as QuenchingCycleMode | "any")
                    }
                    style={INPUT_STYLE}
                  >
                    <option value="any">Any (Reductive or Oxidative)</option>
                    <option value="reductive">Reductive Quenching (*PC oxidizes)</option>
                    <option value="oxidative">Oxidative Quenching (*PC reduces)</option>
                  </select>
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>LED Wavelength (nm)</span>
                  <input
                    type="text"
                    aria-label="LED Wavelength (nm)"
                    value={ledNmStr}
                    onChange={(e) => setLedNmStr(e.target.value)}
                    placeholder="390, 427, 450, 530..."
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Quencher [Q] (mol/L)</span>
                  <input
                    type="text"
                    aria-label="Quencher Concentration (M)"
                    value={quencherConcStr}
                    onChange={(e) => setQuencherConcStr(e.target.value)}
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Catalyst Family</span>
                  <select
                    aria-label="Catalyst Family"
                    value={familyFilter}
                    onChange={(e) =>
                      setFamilyFilter(e.target.value as PhotocatalystFamily | "all")
                    }
                    style={INPUT_STYLE}
                  >
                    <option value="all">All 9 Families (24)</option>
                    <option value="Ru-polypyridyl">Ru-polypyridyl</option>
                    <option value="Ir-cyclometalated">Ir-cyclometalated</option>
                    <option value="Earth-Abundant-Metal">Earth-Abundant Cu(I)</option>
                    <option value="Cyanoarene-TADF">Cyanoarene-TADF</option>
                    <option value="Acridinium">Acridinium</option>
                    <option value="Pyrylium-Photooxidant">Pyrylium</option>
                    <option value="Xanthene-Organic">Xanthene / Thiazine</option>
                    <option value="Phenothiazine-Photoreductant">Phenothiazine / Phenoxazine</option>
                    <option value="Polyoxometalate-HAT">Polyoxometalate-HAT</option>
                  </select>
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Dexter Substrate E_T (kcal/mol)</span>
                  <input
                    type="text"
                    aria-label="Dexter Substrate E_T (kcal/mol)"
                    value={targetEtStr}
                    onChange={(e) => setTargetEtStr(e.target.value)}
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Direct-HAT C-H BDE (kcal/mol)</span>
                  <input
                    type="text"
                    aria-label="Direct-HAT C-H BDE (kcal/mol)"
                    value={chBdeStr}
                    onChange={(e) => setChBdeStr(e.target.value)}
                    style={INPUT_STYLE}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>C(sp3)-H Radical Polarity</span>
                  <select
                    aria-label="C-H Polarity"
                    value={chPolarity}
                    onChange={(e) =>
                      setChPolarity(e.target.value as "hydridic" | "neutral" | "protic")
                    }
                    style={INPUT_STYLE}
                  >
                    <option value="hydridic">Hydridic (alpha-O/N, tertiary)</option>
                    <option value="neutral">Neutral unactivated alkyl</option>
                    <option value="protic">Electron-deficient / protic</option>
                  </select>
                </label>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 16, fontSize: 12 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={metalFreeOnly}
                    onChange={(e) => setMetalFreeOnly(e.target.checked)}
                  />
                  <span>Metal-free organic photocatalysts only</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={requireClosedCycle}
                    onChange={(e) => setRequireClosedCycle(e.target.checked)}
                  />
                  <span>Require closed ground-state catalyst regeneration</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={strictLed}
                    onChange={(e) => setStrictLed(e.target.checked)}
                  />
                  <span>Strict LED excitation window filter</span>
                </label>
              </div>

              {photoredoxEval.error && (
                <div
                  role="alert"
                  style={{
                    padding: "8px 12px",
                    borderRadius: 10,
                    background: "rgba(254, 242, 242, 0.9)",
                    border: "1px solid rgba(220, 38, 38, 0.3)",
                    color: "#991b1b",
                    fontSize: 12,
                  }}
                >
                  {photoredoxEval.error}
                </div>
              )}

              {/* Redox Window SVG via <img src="data:image/svg+xml;charset=utf-8,..." /> */}
              {photoredoxEval.svgUri && (
                <div style={CARD_SURFACE_STYLE}>
                  <img
                    data-testid="photoredox-window-svg-img"
                    alt="Photocatalyst excited-state and ground-state redox window chart vs SCE"
                    src={photoredoxEval.svgUri}
                    style={{ width: "100%", maxWidth: 760, height: "auto", display: "block" }}
                  />
                </div>
              )}

              {/* Ranked SET Photocatalyst Table */}
              {photoredoxEval.report && (
                <div style={{ ...CARD_SURFACE_STYLE, overflowX: "auto" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>
                    Ranked Photocatalyst SET &amp; Triplet Evaluation (Top 8 of{" "}
                    {photoredoxEval.report.allEvaluated.length})
                  </div>
                  <table
                    data-testid="photoredox-matches-table"
                    style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}
                  >
                    <thead>
                      <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                        <th style={{ padding: "5px 6px" }}>Catalyst</th>
                        <th style={{ padding: "5px 6px" }}>Family</th>
                        <th style={{ padding: "5px 6px" }}>LED (nm)</th>
                        <th style={{ padding: "5px 6px" }}>E(*PC/PC⁻)</th>
                        <th style={{ padding: "5px 6px" }}>E(PC⁺/*PC)</th>
                        <th style={{ padding: "5px 6px" }}>E_T (kcal)</th>
                        <th style={{ padding: "5px 6px" }}>Cycle / ΔG_PET</th>
                        <th style={{ padding: "5px 6px" }}>η_q</th>
                        <th style={{ padding: "5px 6px" }}>Score</th>
                      </tr>
                    </thead>
                    <tbody>
                      {photoredoxEval.report.allEvaluated.slice(0, 8).map((m) => {
                        const cyc =
                          m.bestCycleMode === "reductive" ? m.reductiveCycle : m.oxidativeCycle;
                        return (
                          <tr
                            key={m.catalyst.id}
                            style={{
                              borderBottom: "1px solid #f1f5f9",
                              background: m.isFeasible ? "rgba(239,246,255,0.45)" : "transparent",
                            }}
                          >
                            <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                              {m.catalyst.id}{" "}
                              {m.catalyst.metalFree && (
                                <span
                                  style={{
                                    fontSize: 10,
                                    padding: "1px 5px",
                                    borderRadius: 999,
                                    background: "#dcfce7",
                                    color: "#166534",
                                  }}
                                >
                                  Organic
                                </span>
                              )}
                            </td>
                            <td style={{ padding: "5px 6px", color: "#475569" }}>
                              {m.catalyst.family}
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {m.catalyst.recommendedLedNm} ({m.catalyst.excitationWindowNm[0]}–
                              {m.catalyst.excitationWindowNm[1]})
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {m.catalyst.eExcitedRedV >= 0 ? "+" : ""}
                              {m.catalyst.eExcitedRedV.toFixed(2)} V
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {m.catalyst.eExcitedOxV >= 0 ? "+" : ""}
                              {m.catalyst.eExcitedOxV.toFixed(2)} V
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {m.catalyst.tripletEnergyKcalMol.toFixed(1)}
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {m.bestCycleMode} /{" "}
                              {cyc ? `${cyc.deltaGEv.toFixed(2)} eV` : "—"}
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {cyc ? `${(cyc.kinetics.quenchingFraction * 100).toFixed(1)}%` : "—"}
                            </td>
                            <td
                              style={{
                                padding: "5px 6px",
                                fontWeight: 700,
                                color: m.isFeasible ? "#1d4ed8" : "#64748b",
                              }}
                            >
                              {m.suitabilityScore.toFixed(1)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Multi-Row CSV/TSV Batch Substrate Scope Matcher */}
              <div style={CARD_SURFACE_STYLE}>
                <label>
                  <span style={LABEL_TITLE_STYLE}>
                    Batch Substrate Scope CSV/TSV Paste (Name, E_ox_V, E_red_V, E_T_kcal):
                  </span>
                  <textarea
                    aria-label="Batch Photoredox CSV"
                    rows={3}
                    value={batchPhotoCsv}
                    onChange={(e) => setBatchPhotoCsv(e.target.value)}
                    style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                  />
                </label>
                {batchPhotoResults.length > 0 && (
                  <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
                    {batchPhotoResults.map((b, idx) => (
                      <div
                        key={`${b.row.label}-${idx}`}
                        style={{
                          fontSize: 11.5,
                          display: "flex",
                          justifyContent: "space-between",
                          gap: 8,
                          flexWrap: "wrap",
                          padding: "4px 8px",
                          borderRadius: 6,
                          background: "rgba(241, 245, 249, 0.7)",
                        }}
                      >
                        <strong>{b.row.label}</strong>
                        <span>SET: {b.topSet}</span>
                        <span>Dexter EnT: {b.topEnT}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: H2O / DMSO / MeCN CROSS-SOLVENT pKa & BASE ADVISOR
             ================================================================ */}
          {activeTab === "pka-base" && (
            <div
              data-testid="tab-panel-pka-base"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* 1-Click Presets */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 10,
                  background: "rgba(239, 246, 255, 0.72)",
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#1e3a8a" }}>
                  1-Click Deprotonation Presets:
                </span>
                {PKA_BASE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`pka-preset-${p.id}`}
                    onClick={() => applyPkaPreset(p)}
                    style={PRESET_BTN_STYLE}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* KPI Cards */}
              {pkaAnalysis.pairEval && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                    gap: 10,
                  }}
                >
                  <div data-testid="kpi-pka-substrate" style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                      SUBSTRATE pKa ({pkaAnalysis.pairEval.solvent})
                    </span>
                    <span style={{ fontSize: 18, fontWeight: 700, color: "#0f172a" }}>
                      {pkaAnalysis.pairEval.substratePka.toFixed(2)} ({pkaAnalysis.pairEval.acidicProton})
                    </span>
                    <span style={{ fontSize: 11, color: "#64748b" }}>
                      {pkaAnalysis.shiftReport
                        ? `Δ(DMSO−H2O) ${
                            pkaAnalysis.shiftReport.dmsoMinusH2OShift >= 0 ? "+" : ""
                          }${pkaAnalysis.shiftReport.dmsoMinusH2OShift.toFixed(1)} · Δ(MeCN−DMSO) +${pkaAnalysis.shiftReport.mecnMinusDmsoShift.toFixed(1)}`
                        : pkaAnalysis.pairEval.substrateName}
                    </span>
                  </div>

                  <div data-testid="kpi-pka-advantage" style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                      ΔpKa ADVANTAGE &amp; ΔG°
                    </span>
                    <span
                      style={{
                        fontSize: 18,
                        fontWeight: 700,
                        color:
                          pkaAnalysis.pairEval.basePkaAdvantage >= 2
                            ? "#059669"
                            : pkaAnalysis.pairEval.basePkaAdvantage >= 0
                              ? "#1d4ed8"
                              : "#b45309",
                      }}
                    >
                      {pkaAnalysis.pairEval.basePkaAdvantage >= 0 ? "+" : ""}
                      {pkaAnalysis.pairEval.basePkaAdvantage.toFixed(2)} pKa units
                    </span>
                    <span style={{ fontSize: 11, color: "#64748b" }}>
                      ΔG° = {pkaAnalysis.pairEval.deltaGkJPerMol.toFixed(1)} kJ/mol · pKa(BH⁺) ={" "}
                      {pkaAnalysis.pairEval.baseConjugateAcidPka.toFixed(2)}
                    </span>
                  </div>

                  <div data-testid="kpi-pka-conversion" style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                      EQUILIBRIUM &amp; CLOSED-SYSTEM
                    </span>
                    <span style={{ fontSize: 17, fontWeight: 700, color: "#1d4ed8" }}>
                      {pkaAnalysis.pairEval.deprotonationPercent >= 99.99
                        ? ">99.99%"
                        : `${pkaAnalysis.pairEval.deprotonationPercent.toFixed(2)}%`}{" "}
                      ({pkaAnalysis.pairEval.regime})
                    </span>
                    <span style={{ fontSize: 11, color: "#64748b" }}>
                      Closed-system ({baseEquivStr} eq):{" "}
                      {(pkaAnalysis.pairEval.stoichiometricClosedSystemFraction * 100).toFixed(2)}%
                    </span>
                  </div>

                  <div data-testid="kpi-pka-leveling-safety" style={KPI_CARD_STYLE}>
                    <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                      LEVELING &amp; PROCESS SAFETY
                    </span>
                    <span
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: pkaAnalysis.pairEval.hasCriticalHazard ? "#dc2626" : "#059669",
                      }}
                    >
                      {pkaAnalysis.pairEval.hasCriticalHazard
                        ? "CRITICAL HAZARD"
                        : pkaAnalysis.pairEval.isSolventLeveled
                          ? "Solvent Leveled"
                          : "Compatible"}
                    </span>
                    <span style={{ fontSize: 11, color: "#64748b" }}>
                      {pkaSolvent} ceiling:{" "}
                      {SOLVENT_LEVELING_LIMITS[pkaSolvent].lyateCeilingPka.toFixed(1)} (
                      {SOLVENT_LEVELING_LIMITS[pkaSolvent].lyateSpecies})
                    </span>
                  </div>
                </div>
              )}

              {/* Form Controls */}
              <div
                style={{
                  ...CARD_SURFACE_STYLE,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 10,
                }}
              >
                <label>
                  <span style={LABEL_TITLE_STYLE}>Organic Functional Group (42)</span>
                  <select
                    aria-label="Organic Functional Group"
                    value={substrateId}
                    disabled={useCustomPka}
                    onChange={(e) => setSubstrateId(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG.map((fg) => (
                      <option key={fg.id} value={fg.id}>
                        {fg.name} [{fg.pka[pkaSolvent].toFixed(1)}]
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span style={LABEL_TITLE_STYLE}>Pairwise Base Audit (22)</span>
                  <select
                    aria-label="Laboratory Base"
                    value={baseId}
                    onChange={(e) => setBaseId(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {DEPROTONATION_BASE_CATALOG.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} [BH⁺ {b.pkaBHPlus[pkaSolvent].toFixed(1)}]
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span style={LABEL_TITLE_STYLE}>Solvent Scale</span>
                  <select
                    aria-label="Solvent Scale"
                    value={pkaSolvent}
                    onChange={(e) => setPkaSolvent(e.target.value as PkaSolvent)}
                    style={INPUT_STYLE}
                  >
                    <option value="H2O">H2O (Protic, ε = 78.4)</option>
                    <option value="DMSO">DMSO (Bordwell scale, ε = 46.7)</option>
                    <option value="MeCN">MeCN (Kütt/Leito scale, ε = 37.5)</option>
                  </select>
                </label>

                <label>
                  <span style={LABEL_TITLE_STYLE}>Base Advisor Strategy</span>
                  <select
                    aria-label="Base Advisor Strategy"
                    value={baseTarget}
                    onChange={(e) => setBaseTarget(e.target.value as BaseSelectionTarget)}
                    style={INPUT_STYLE}
                  >
                    <option value="quantitative">Quantitative (&gt;99%, ΔpKa ≥ +2)</option>
                    <option value="mild_selective">Mild &amp; Chemoselective</option>
                    <option value="catalytic_reversible">Catalytic Reversible Enolization</option>
                  </select>
                </label>

                <label>
                  <span style={LABEL_TITLE_STYLE}>In-Situ Electrophile</span>
                  <select
                    aria-label="In-Situ Electrophile"
                    value={electrophileCtx}
                    onChange={(e) => setElectrophileCtx(e.target.value as ElectrophileContext)}
                    style={INPUT_STYLE}
                  >
                    <option value="none">None (Pre-deprotonation)</option>
                    <option value="primary_alkyl_halide">Primary Alkyl Halide (SN2)</option>
                    <option value="secondary_alkyl_halide">Secondary Alkyl Halide (E2 risk)</option>
                    <option value="acyl_chloride_anhydride">Acyl Chloride / Anhydride</option>
                    <option value="michael_acceptor">Michael Acceptor</option>
                    <option value="aldehyde_ketone">Aldehyde / Ketone</option>
                    <option value="epoxide">Epoxide</option>
                  </select>
                </label>

                <label>
                  <span style={LABEL_TITLE_STYLE}>Base Equivalents (E)</span>
                  <input
                    type="text"
                    aria-label="Base Equivalents"
                    value={baseEquivStr}
                    onChange={(e) => setBaseEquivStr(e.target.value)}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 12 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={hasEsterGroup}
                    onChange={(e) => setHasEsterGroup(e.target.checked)}
                  />
                  <span>Has Ester (-CO2R)</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={isMethylEster}
                    onChange={(e) => setIsMethylEster(e.target.checked)}
                  />
                  <span>Methyl Ester (-CO2Me)</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={hasNitrileGroup}
                    onChange={(e) => setHasNitrileGroup(e.target.checked)}
                  />
                  <span>Has Nitrile (-CN)</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={hasChiralCenter}
                    onChange={(e) => setHasChiralCenter(e.target.checked)}
                  />
                  <span>Epimerizable α-Chiral Center</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={requireNonNucleophilic}
                    onChange={(e) => setRequireNonNucleophilic(e.target.checked)}
                  />
                  <span>Require Non-Nucleophilic Base</span>
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={useCustomPka}
                    onChange={(e) => setUseCustomPka(e.target.checked)}
                  />
                  <span>Custom pKa:</span>
                  {useCustomPka && (
                    <input
                      type="text"
                      aria-label="Custom Substrate pKa"
                      value={customPkaStr}
                      onChange={(e) => setCustomPkaStr(e.target.value)}
                      style={{ ...INPUT_STYLE, width: 70, padding: "3px 6px" }}
                    />
                  )}
                </label>
              </div>

              {/* Safety & Chemoselectivity Warnings */}
              {pkaAnalysis.pairEval && pkaAnalysis.pairEval.warnings.length > 0 && (
                <div
                  data-testid="pka-warnings-box"
                  style={{ display: "flex", flexDirection: "column", gap: 6 }}
                >
                  {pkaAnalysis.pairEval.warnings.map((w) => (
                    <div
                      key={w.code}
                      style={{
                        padding: "8px 12px",
                        borderRadius: 10,
                        border:
                          w.severity === "critical"
                            ? "1px solid rgba(220,38,38,0.45)"
                            : "1px solid rgba(217,119,6,0.35)",
                        background:
                          w.severity === "critical"
                            ? "rgba(254,242,242,0.95)"
                            : "rgba(255,251,235,0.92)",
                        fontSize: 12,
                        color: w.severity === "critical" ? "#991b1b" : "#92400e",
                      }}
                    >
                      <div>
                        <strong>
                          [{w.severity.toUpperCase()} · {w.code}]
                        </strong>{" "}
                        {w.message}
                      </div>
                      <div style={{ marginTop: 2, color: "#334155" }}>
                        Mitigation: {w.mitigation}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Cross-Solvent pKa Ladder SVG via <img src="data:image/svg+xml;charset=utf-8,..." /> */}
              {pkaAnalysis.svgUri && (
                <div style={CARD_SURFACE_STYLE}>
                  <img
                    data-testid="cross-solvent-pka-svg-img"
                    alt="H2O, DMSO, and MeCN cross-solvent leveling window and pKa shift ladder"
                    src={pkaAnalysis.svgUri}
                    style={{ width: "100%", maxWidth: 760, height: "auto", display: "block" }}
                  />
                </div>
              )}

              {/* Top Recommended Bases Table */}
              {pkaAnalysis.recommendations && (
                <div style={{ ...CARD_SURFACE_STYLE, overflowX: "auto" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>
                    Optimal Base Advisor Ranking in {pkaSolvent} (Top{" "}
                    {pkaAnalysis.recommendations.topRecommendations.length} of 22)
                  </div>
                  <table
                    data-testid="pka-recommended-bases-table"
                    style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}
                  >
                    <thead>
                      <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                        <th style={{ padding: "5px 6px" }}>#</th>
                        <th style={{ padding: "5px 6px" }}>Base</th>
                        <th style={{ padding: "5px 6px" }}>pKa(BH⁺)</th>
                        <th style={{ padding: "5px 6px" }}>ΔpKa Adv.</th>
                        <th style={{ padding: "5px 6px" }}>Eq. Deprot.</th>
                        <th style={{ padding: "5px 6px" }}>Nucleophilicity / Bulk</th>
                        <th style={{ padding: "5px 6px" }}>Score</th>
                        <th style={{ padding: "5px 6px" }}>Rationale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pkaAnalysis.recommendations.topRecommendations.map((rec) => (
                        <tr
                          key={rec.evaluation.baseId}
                          style={{
                            borderBottom: "1px solid #f1f5f9",
                            background: rec.isRecommended
                              ? "rgba(239,246,255,0.45)"
                              : "transparent",
                          }}
                        >
                          <td style={{ padding: "5px 6px", fontWeight: 600 }}>{rec.rank}</td>
                          <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                            {rec.evaluation.baseName}
                          </td>
                          <td style={{ padding: "5px 6px" }}>
                            {rec.evaluation.baseConjugateAcidPka.toFixed(2)}
                          </td>
                          <td style={{ padding: "5px 6px" }}>
                            {rec.evaluation.basePkaAdvantage >= 0 ? "+" : ""}
                            {rec.evaluation.basePkaAdvantage.toFixed(2)}
                          </td>
                          <td style={{ padding: "5px 6px" }}>
                            {rec.evaluation.deprotonationPercent >= 99.99
                              ? ">99.99%"
                              : `${rec.evaluation.deprotonationPercent.toFixed(2)}%`}
                          </td>
                          <td style={{ padding: "5px 6px" }}>
                            {rec.evaluation.nucleophilicity} / {rec.evaluation.stericBulk}
                          </td>
                          <td style={{ padding: "5px 6px", fontWeight: 700, color: "#1d4ed8" }}>
                            {rec.suitabilityScore.toFixed(1)}
                          </td>
                          <td style={{ padding: "5px 6px", color: "#475569" }}>{rec.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Multi-Site Polyfunctional Substrate CSV/TSV Paste */}
              <div style={CARD_SURFACE_STYLE}>
                <label>
                  <span style={LABEL_TITLE_STYLE}>
                    Polyfunctional Molecule Multi-Site Selectivity CSV/TSV (SiteLabel,
                    GroupIdOrCustomPka):
                  </span>
                  <textarea
                    aria-label="Polyfunctional Site Selectivity CSV"
                    rows={3}
                    value={multiSiteCsv}
                    onChange={(e) => setMultiSiteCsv(e.target.value)}
                    style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                  />
                </label>
                {multiSiteRanked.length > 0 && (
                  <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {multiSiteRanked.map((site, idx) => (
                      <div
                        key={`${site.siteLabel}-${idx}`}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 8,
                          border: "1px solid rgba(37,99,235,0.2)",
                          background: idx === 0 ? "rgba(219,234,254,0.65)" : "#f8fafc",
                          fontSize: 11.5,
                        }}
                      >
                        <strong>
                          #{idx + 1} {site.siteLabel}
                        </strong>{" "}
                        (pKa {site.pka.toFixed(1)} in {pkaSolvent}) →{" "}
                        {site.deprotPct >= 99.99 ? ">99.99%" : `${site.deprotPct.toFixed(1)}%`}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: EXACT BIGINT NULLSPACE REDOX EQUATION BALANCER
             ================================================================ */}
          {activeTab === "redox-balancer" && (
            <div
              data-testid="tab-panel-redox-balancer"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* 1-Click Presets */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 10,
                  background: "rgba(239, 246, 255, 0.72)",
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#1e3a8a" }}>
                  1-Click Redox Presets:
                </span>
                {REDOX_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`redox-preset-${p.id}`}
                    onClick={() => {
                      setRedoxEquation(p.equation);
                      setRedoxMedium(p.medium);
                    }}
                    style={PRESET_BTN_STYLE}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Equation & Medium Inputs */}
              <div
                style={{
                  ...CARD_SURFACE_STYLE,
                  display: "grid",
                  gridTemplateColumns: "minmax(260px, 1fr) 230px",
                  gap: 10,
                }}
              >
                <label>
                  <span style={LABEL_TITLE_STYLE}>
                    Skeletal or Full Reaction Equation (ions, hydrates, complexes):
                  </span>
                  <input
                    type="text"
                    aria-label="Reaction Equation"
                    value={redoxEquation}
                    onChange={(e) => setRedoxEquation(e.target.value)}
                    style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 13 }}
                  />
                </label>
                <label>
                  <span style={LABEL_TITLE_STYLE}>Aqueous Medium Completion</span>
                  <select
                    aria-label="Reaction Medium"
                    value={redoxMedium}
                    onChange={(e) => setRedoxMedium(e.target.value as ReactionMedium)}
                    style={INPUT_STYLE}
                  >
                    <option value="acidic">Acidic (auto H⁺ / H2O)</option>
                    <option value="basic">Basic (auto OH⁻ / H2O)</option>
                    <option value="as_written">As Written (strict ker(A))</option>
                  </select>
                </label>
              </div>

              {redoxOutcome.error && (
                <div
                  role="alert"
                  data-testid="redox-error-banner"
                  style={{
                    padding: "8px 12px",
                    borderRadius: 10,
                    background: "rgba(254, 242, 242, 0.92)",
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    color: "#991b1b",
                    fontSize: 12,
                  }}
                >
                  {redoxOutcome.error}
                </div>
              )}

              {redoxOutcome.result && (
                <>
                  {/* Balanced Equation Banner */}
                  <div
                    data-testid="redox-balanced-equation-card"
                    style={{
                      padding: "12px 14px",
                      borderRadius: 12,
                      border: "1px solid rgba(37, 99, 235, 0.28)",
                      background:
                        "linear-gradient(90deg, rgba(239,246,255,0.95), rgba(255,255,255,0.95))",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 600, color: "#1d4ed8" }}>
                        EXACT BIGINT GCD-NORMALIZED BALANCED EQUATION ({redoxOutcome.result.medium})
                      </div>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          fontFamily: "monospace",
                          color: "#0f172a",
                          marginTop: 3,
                        }}
                      >
                        {redoxOutcome.result.balancedEquation}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText("redox-eq", redoxOutcome.result!.balancedEquation)
                      }
                      style={PRESET_BTN_STYLE}
                    >
                      {copiedKey === "redox-eq" ? "Copied" : "Copy Equation"}
                    </button>
                  </div>

                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div data-testid="kpi-redox-electrons" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        ELECTRONS TRANSFERRED
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 700, color: "#1d4ed8" }}>
                        {redoxOutcome.result.electronsTransferred} e⁻
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {redoxOutcome.result.isDisproportionation
                          ? "Disproportionation"
                          : redoxOutcome.result.isComproportionation
                            ? "Comproportionation"
                            : redoxOutcome.result.isRedox
                              ? "Standard Redox"
                              : "Non-Redox Metathesis"}
                      </span>
                    </div>

                    <div data-testid="kpi-redox-agents" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        OXIDANT / REDUCTANT
                      </span>
                      <span style={{ fontSize: 13.5, fontWeight: 700, color: "#0f172a" }}>
                        Ox: {redoxOutcome.result.oxidizingAgents.join(", ") || "—"}
                      </span>
                      <span style={{ fontSize: 12, color: "#059669", fontWeight: 600 }}>
                        Red: {redoxOutcome.result.reducingAgents.join(", ") || "—"}
                      </span>
                    </div>

                    <div data-testid="kpi-redox-nullspace" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        MATRIX RANK &amp; NULLITY
                      </span>
                      <span style={{ fontSize: 17, fontWeight: 700, color: "#0f172a" }}>
                        rank = {redoxOutcome.result.stoichiometryMatrix.rank}, dim ker(A) ={" "}
                        {redoxOutcome.result.stoichiometryMatrix.nullity}
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {redoxOutcome.result.stoichiometryMatrix.rowLabels.length} rows ×{" "}
                        {redoxOutcome.result.stoichiometryMatrix.columnLabels.length} species
                      </span>
                    </div>

                    <div data-testid="kpi-redox-charge-audit" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        ATOM &amp; CHARGE AUDIT
                      </span>
                      <span
                        style={{
                          fontSize: 16,
                          fontWeight: 700,
                          color: redoxOutcome.result.isChargeBalanced ? "#059669" : "#dc2626",
                        }}
                      >
                        Net Charge:{" "}
                        {redoxOutcome.result.netReactantCharge >= 0
                          ? `+${redoxOutcome.result.netReactantCharge}`
                          : redoxOutcome.result.netReactantCharge}{" "}
                        →{" "}
                        {redoxOutcome.result.netProductCharge >= 0
                          ? `+${redoxOutcome.result.netProductCharge}`
                          : redoxOutcome.result.netProductCharge}
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {Object.values(redoxOutcome.result.elementBalanceCheck).every(
                          (a) => a.balanced,
                        )
                          ? "All elements 100% conserved"
                          : "Element imbalance"}
                      </span>
                    </div>
                  </div>

                  {/* Electron-Transfer Table */}
                  {redoxOutcome.result.redoxTransfers.length > 0 && (
                    <div style={{ ...CARD_SURFACE_STYLE, overflowX: "auto" }}>
                      <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>
                        Rational Oxidation-State Electron Transfers
                      </div>
                      <table
                        data-testid="redox-transfers-table"
                        style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}
                      >
                        <thead>
                          <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                            <th style={{ padding: "5px 6px" }}>Element</th>
                            <th style={{ padding: "5px 6px" }}>Process</th>
                            <th style={{ padding: "5px 6px" }}>From Species (Exact OS)</th>
                            <th style={{ padding: "5px 6px" }}>To Species (Exact OS)</th>
                            <th style={{ padding: "5px 6px" }}>Atoms</th>
                            <th style={{ padding: "5px 6px" }}>Electrons</th>
                          </tr>
                        </thead>
                        <tbody>
                          {redoxOutcome.result.redoxTransfers.map((tr, i) => (
                            <tr key={i} style={{ borderBottom: "1px solid #f1f5f9" }}>
                              <td style={{ padding: "5px 6px", fontWeight: 700 }}>{tr.element}</td>
                              <td
                                style={{
                                  padding: "5px 6px",
                                  fontWeight: 600,
                                  color: tr.process === "oxidation" ? "#b45309" : "#1d4ed8",
                                }}
                              >
                                {tr.process}
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {tr.fromSpecies} ({tr.fromOxidationStateExact})
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {tr.toSpecies} ({tr.toOxidationStateExact})
                              </td>
                              <td style={{ padding: "5px 6px" }}>{tr.atomsTransferred}</td>
                              <td style={{ padding: "5px 6px", fontWeight: 700 }}>
                                {tr.electronsTransferred} e⁻
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Stoichiometry Conservation Matrix A */}
                  <div style={{ ...CARD_SURFACE_STYLE, overflowX: "auto" }}>
                    <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>
                      Conservation Matrix A (+Reactants / −Products) &amp; Nullspace Basis v (A·v =
                      0)
                    </div>
                    <table
                      data-testid="redox-stoichiometry-matrix"
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: 11.5,
                        fontFamily: "monospace",
                      }}
                    >
                      <thead>
                        <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "right" }}>
                          <th style={{ padding: "4px 6px", textAlign: "left" }}>Row \ Species</th>
                          {redoxOutcome.result.stoichiometryMatrix.columnLabels.map((col, idx) => (
                            <th key={`${col}-${idx}`} style={{ padding: "4px 6px" }}>
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {redoxOutcome.result.stoichiometryMatrix.rowLabels.map((rLabel, rIdx) => (
                          <tr key={rLabel} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "4px 6px", fontWeight: 700 }}>{rLabel}</td>
                            {redoxOutcome.result!.stoichiometryMatrix.matrix[rIdx].map(
                              (entry, cIdx) => (
                                <td
                                  key={cIdx}
                                  style={{
                                    padding: "4px 6px",
                                    textAlign: "right",
                                    color:
                                      entry > 0 ? "#1d4ed8" : entry < 0 ? "#b91c1c" : "#94a3b8",
                                  }}
                                >
                                  {entry}
                                </td>
                              ),
                            )}
                          </tr>
                        ))}
                        <tr style={{ background: "rgba(219, 234, 254, 0.5)", fontWeight: 700 }}>
                          <td style={{ padding: "5px 6px" }}>v ∈ ker(A)</td>
                          {redoxOutcome.result.allCoefficients.map((coeff, idx) => (
                            <td
                              key={idx}
                              style={{ padding: "5px 6px", textAlign: "right", color: "#0f172a" }}
                            >
                              {coeff}
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* Multi-Row Batch Redox Paste Box */}
              <div style={CARD_SURFACE_STYLE}>
                <label>
                  <span style={LABEL_TITLE_STYLE}>
                    Batch Redox Equations Paste (Equation | acidic/basic/as_written):
                  </span>
                  <textarea
                    aria-label="Batch Redox Equations"
                    rows={3}
                    value={batchRedoxText}
                    onChange={(e) => setBatchRedoxText(e.target.value)}
                    style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                  />
                </label>
                <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
                  {batchRedoxResults.map((br, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: "5px 8px",
                        borderRadius: 6,
                        background: br.error
                          ? "rgba(254,242,242,0.85)"
                          : "rgba(241,245,249,0.75)",
                        fontSize: 11.5,
                        fontFamily: "monospace",
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span>{br.error ? `Error: ${br.error}` : br.balancedEquation}</span>
                      {!br.error && (
                        <span style={{ color: "#1d4ed8", fontWeight: 600 }}>
                          [{br.medium} · {br.electrons} e⁻]
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: ZERO-FABRICATION JOC/RSC PROSE & BOOKTABS EXPORTER
             ================================================================ */}
          {activeTab === "manuscript-prose" && (
            <div
              data-testid="tab-panel-manuscript-prose"
              style={{ display: "flex", flexDirection: "column", gap: 14 }}
            >
              {/* Section A: Experimental Characterization Paragraph Drafter */}
              <div style={{ ...CARD_SURFACE_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                    A. Zero-Fabrication ACS (J. Org. Chem.) &amp; RSC Experimental Paragraph Drafter
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      data-testid="prose-preset-pass"
                      onClick={() => loadProsePreset("pass")}
                      style={PRESET_BTN_STYLE}
                    >
                      Preset: Publication-Ready Compound 3a (≤ 5 ppm)
                    </button>
                    <button
                      type="button"
                      data-testid="prose-preset-audit-drift"
                      onClick={() => loadProsePreset("audit-drift")}
                      style={PRESET_BTN_STYLE}
                    >
                      Preset: HRMS &gt; 5 ppm &amp; ¹H Delta Audit
                    </button>
                  </div>
                </div>

                {/* Audit KPI Cards */}
                {proseResult.formatted && (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div data-testid="kpi-prose-readiness" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        PUBLICATION AUDIT
                      </span>
                      <span
                        style={{
                          fontSize: 16,
                          fontWeight: 700,
                          color: proseResult.formatted.audit.isPublicationReady
                            ? "#059669"
                            : "#dc2626",
                        }}
                      >
                        {proseResult.formatted.audit.isPublicationReady
                          ? "Publication Ready"
                          : "Needs Review"}
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Zero-fabrication: {proseResult.formatted.includedFields.length} included /{" "}
                        {proseResult.formatted.omittedFields.length} omitted
                      </span>
                    </div>

                    <div data-testid="kpi-prose-hrms" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        HRMS 5.0 PPM AUDIT
                      </span>
                      <span
                        style={{
                          fontSize: 16,
                          fontWeight: 700,
                          color: proseResult.formatted.audit.hrmsAudit?.within5Ppm
                            ? "#059669"
                            : "#dc2626",
                        }}
                      >
                        {proseResult.formatted.audit.hrmsAudit
                          ? `${proseResult.formatted.audit.hrmsAudit.ppmError >= 0 ? "+" : ""}${proseResult.formatted.audit.hrmsAudit.ppmError.toFixed(2)} ppm`
                          : "Omitted"}
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {proseResult.formatted.audit.hrmsAudit
                          ? `Calcd ${proseResult.formatted.audit.hrmsAudit.calcdMz.toFixed(4)} (${proseResult.formatted.audit.hrmsAudit.ionHillFormula ?? "ion"})`
                          : "No HRMS entered"}
                      </span>
                    </div>

                    <div data-testid="kpi-prose-yield" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        STOICHIOMETRIC YIELD
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 700, color: "#1d4ed8" }}>
                        {proseResult.formatted.audit.yieldAudit
                          ? `${proseResult.formatted.audit.yieldAudit.calculatedPercent.toFixed(1)}% calcd`
                          : "—"}
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {proseResult.formatted.audit.yieldAudit
                          ? `MW ${proseResult.formatted.audit.yieldAudit.molarMassGPerMol.toFixed(2)} · Max ${proseResult.formatted.audit.yieldAudit.theoreticalMassMg.toFixed(1)} mg`
                          : "Supply formula + scale + mass"}
                      </span>
                    </div>

                    <div data-testid="kpi-prose-nmr" style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
                        ¹H / ¹³C FORMULA CHECK
                      </span>
                      <span
                        style={{
                          fontSize: 16,
                          fontWeight: 700,
                          color:
                            proseResult.formatted.audit.nmrAudit?.protonDelta === 0
                              ? "#059669"
                              : "#b45309",
                        }}
                      >
                        {proseResult.formatted.audit.nmrAudit
                          ? `∫¹H ${proseResult.formatted.audit.nmrAudit.reportedH1IntegrationSum ?? 0}H / ${proseResult.formatted.audit.nmrAudit.formulaHydrogenCount ?? 0}H`
                          : "—"}
                      </span>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        {proseResult.formatted.audit.nmrAudit
                          ? `¹³C signals: ${proseResult.formatted.audit.nmrAudit.reportedC13SignalCount ?? 0} / ${proseResult.formatted.audit.nmrAudit.formulaCarbonCount ?? 0}C`
                          : "Formula consistency"}
                      </span>
                    </div>
                  </div>
                )}

                {/* Form Grid */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={{ gridColumn: "span 2" }}>
                    <span style={LABEL_TITLE_STYLE}>Title Compound IUPAC Name</span>
                    <input
                      type="text"
                      aria-label="Title Compound"
                      value={titleCompound}
                      onChange={(e) => setTitleCompound(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Compound Label</span>
                    <input
                      type="text"
                      aria-label="Compound Label"
                      value={compoundLabel}
                      onChange={(e) => setCompoundLabel(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Molecular Formula</span>
                    <input
                      type="text"
                      aria-label="Molecular Formula"
                      value={molecularFormula}
                      onChange={(e) => setMolecularFormula(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Physical State</span>
                    <select
                      aria-label="Physical State"
                      value={physicalState}
                      onChange={(e) =>
                        setPhysicalState(
                          e.target.value as NonNullable<
                            ExperimentalProcedureInput["physicalState"]
                          >,
                        )
                      }
                      style={INPUT_STYLE}
                    >
                      <option value="solid">solid</option>
                      <option value="oil">oil</option>
                      <option value="foam">foam</option>
                      <option value="liquid">liquid</option>
                      <option value="gum">gum</option>
                      <option value="wax">wax</option>
                    </select>
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Appearance</span>
                    <input
                      type="text"
                      aria-label="Appearance"
                      value={appearance}
                      onChange={(e) => setAppearance(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Scale (mmol)</span>
                    <input
                      type="text"
                      aria-label="Scale (mmol)"
                      value={scaleMmolStr}
                      onChange={(e) => setScaleMmolStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Isolated Mass (mg)</span>
                    <input
                      type="text"
                      aria-label="Isolated Mass (mg)"
                      value={yieldMassMgStr}
                      onChange={(e) => setYieldMassMgStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Reported Yield (%)</span>
                    <input
                      type="text"
                      aria-label="Reported Yield (%)"
                      value={yieldPctStr}
                      onChange={(e) => setYieldPctStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>mp Low (°C, blank=omit)</span>
                    <input
                      type="text"
                      aria-label="mp Low"
                      value={mpLowStr}
                      onChange={(e) => setMpLowStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>mp High (°C)</span>
                    <input
                      type="text"
                      aria-label="mp High"
                      value={mpHighStr}
                      onChange={(e) => setMpHighStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>TLC Rf (blank=omit)</span>
                    <input
                      type="text"
                      aria-label="TLC Rf"
                      value={rfValStr}
                      onChange={(e) => setRfValStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Solvent &amp; Vol (mL)</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <input
                        type="text"
                        aria-label="Reaction Solvent"
                        value={solventName}
                        onChange={(e) => setSolventName(e.target.value)}
                        style={INPUT_STYLE}
                      />
                      <input
                        type="text"
                        aria-label="Solvent Volume (mL)"
                        value={solventVolMlStr}
                        onChange={(e) => setSolventVolMlStr(e.target.value)}
                        style={{ ...INPUT_STYLE, width: 64 }}
                      />
                    </div>
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Temp (°C) / Time (h)</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <input
                        type="text"
                        aria-label="Reaction Temperature"
                        value={tempStr}
                        onChange={(e) => setTempStr(e.target.value)}
                        style={INPUT_STYLE}
                      />
                      <input
                        type="text"
                        aria-label="Reaction Time (h)"
                        value={timeHoursStr}
                        onChange={(e) => setTimeHoursStr(e.target.value)}
                        style={INPUT_STYLE}
                      />
                    </div>
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Purification Eluent</span>
                    <input
                      type="text"
                      aria-label="Purification Eluent"
                      value={purifEluent}
                      onChange={(e) => setPurifEluent(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>NMR Solvent / ¹H MHz</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <input
                        type="text"
                        aria-label="NMR Solvent"
                        value={nmrSolvent}
                        onChange={(e) => setNmrSolvent(e.target.value)}
                        style={INPUT_STYLE}
                      />
                      <input
                        type="text"
                        aria-label="1H NMR Frequency (MHz)"
                        value={h1FreqStr}
                        onChange={(e) => setH1FreqStr(e.target.value)}
                        style={{ ...INPUT_STYLE, width: 68 }}
                      />
                    </div>
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>HRMS Mode &amp; Adduct</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <input
                        type="text"
                        aria-label="HRMS Ionization"
                        value={hrmsIonization}
                        onChange={(e) => setHrmsIonization(e.target.value)}
                        style={{ ...INPUT_STYLE, width: 82 }}
                      />
                      <input
                        type="text"
                        aria-label="HRMS Adduct"
                        value={hrmsAdduct}
                        onChange={(e) => setHrmsAdduct(e.target.value)}
                        style={INPUT_STYLE}
                      />
                    </div>
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>HRMS Found m/z</span>
                    <input
                      type="text"
                      aria-label="HRMS Found m/z"
                      value={hrmsFoundStr}
                      onChange={(e) => setHrmsFoundStr(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                </div>

                {/* Multi-row Reagent & NMR Peak Paste Editors */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: 10,
                  }}
                >
                  <label>
                    <span style={LABEL_TITLE_STYLE}>
                      Reagents Paste (Name | Role | mg | mmol | eq_or_% | limiting):
                    </span>
                    <textarea
                      aria-label="Reagents TSV"
                      rows={4}
                      value={reagentsTsv}
                      onChange={(e) => setReagentsTsv(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>
                      ¹H NMR Peaks Paste (shift | mult | J_Hz | integration | assignment):
                    </span>
                    <textarea
                      aria-label="1H NMR Peaks TSV"
                      rows={4}
                      value={h1PeaksTsv}
                      onChange={(e) => setH1PeaksTsv(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label>
                    <span style={LABEL_TITLE_STYLE}>
                      ¹³C{"{"}¹H{"}"} NMR Shifts ({c13FreqStr} MHz, comma-separated):
                    </span>
                    <input
                      type="text"
                      aria-label="13C NMR Shifts"
                      value={c13PeaksStr}
                      onChange={(e) => setC13PeaksStr(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>¹⁹F NMR Shifts (blank=omit):</span>
                    <input
                      type="text"
                      aria-label="19F NMR Shifts"
                      value={f19PeaksStr}
                      onChange={(e) => setF19PeaksStr(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>IR (ATR) Bands cm⁻¹ (blank=omit):</span>
                    <input
                      type="text"
                      aria-label="IR Bands"
                      value={irBandsStr}
                      onChange={(e) => setIrBandsStr(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                </div>

                {/* Audit Errors / Warnings */}
                {proseResult.formatted &&
                  (proseResult.formatted.audit.errors.length > 0 ||
                    proseResult.formatted.audit.warnings.length > 0) && (
                    <div
                      data-testid="prose-audit-messages"
                      style={{ display: "flex", flexDirection: "column", gap: 4 }}
                    >
                      {proseResult.formatted.audit.errors.map((eMsg, idx) => (
                        <div
                          key={`err-${idx}`}
                          style={{
                            padding: "6px 10px",
                            borderRadius: 8,
                            background: "rgba(254,242,242,0.94)",
                            border: "1px solid rgba(220,38,38,0.35)",
                            color: "#991b1b",
                            fontSize: 11.5,
                          }}
                        >
                          <strong>[Audit Error]</strong> {eMsg}
                        </div>
                      ))}
                      {proseResult.formatted.audit.warnings.map((wMsg, idx) => (
                        <div
                          key={`warn-${idx}`}
                          style={{
                            padding: "6px 10px",
                            borderRadius: 8,
                            background: "rgba(255,251,235,0.92)",
                            border: "1px solid rgba(217,119,6,0.3)",
                            color: "#92400e",
                            fontSize: 11.5,
                          }}
                        >
                          <strong>[Audit Warning]</strong> {wMsg}
                        </div>
                      ))}
                    </div>
                  )}

                {/* 4-Style Paragraph Output Switcher */}
                {proseResult.formatted && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {(
                          [
                            ["jocText", "ACS J. Org. Chem. (Plain)"],
                            ["jocLatex", "ACS J. Org. Chem. (LaTeX)"],
                            ["rscText", "RSC Style (Plain)"],
                            ["rscLatex", "RSC Style (LaTeX)"],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            data-testid={`prose-target-${key}`}
                            onClick={() => setProseStyleTarget(key)}
                            style={{
                              ...PRESET_BTN_STYLE,
                              background:
                                proseStyleTarget === key ? "#2563eb" : "rgba(255,255,255,0.95)",
                              color: proseStyleTarget === key ? "#ffffff" : "#1d4ed8",
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            "prose-out",
                            proseResult.formatted![proseStyleTarget],
                          )
                        }
                        style={PRESET_BTN_STYLE}
                      >
                        {copiedKey === "prose-out" ? "Copied Paragraph" : "Copy Paragraph"}
                      </button>
                    </div>
                    <pre
                      data-testid="prose-formatted-output"
                      style={{
                        margin: 0,
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(37,99,235,0.2)",
                        background: "#f8fbff",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        fontSize: 12,
                        lineHeight: 1.55,
                        color: "#0f172a",
                      }}
                    >
                      {proseResult.formatted[proseStyleTarget]}
                    </pre>
                  </div>
                )}
              </div>

              {/* Section B: Multi-Target LaTeX booktabs / Word Three-Line HTML Table Exporter */}
              <div style={{ ...CARD_SURFACE_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                    B. LaTeX booktabs / Word Three-Line HTML / GFM Publication Table Exporter
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      data-testid="table-preset-catalysis"
                      onClick={() => loadTablePreset("catalysis")}
                      style={PRESET_BTN_STYLE}
                    >
                      Preset: Photoredox Screening Table
                    </button>
                    <button
                      type="button"
                      data-testid="table-preset-bioassay"
                      onClick={() => loadTablePreset("bioassay")}
                      style={PRESET_BTN_STYLE}
                    >
                      Preset: SAR &amp; Kinase IC50 Table
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(220px, 2fr) minmax(140px, 1fr) minmax(140px, 1fr) minmax(140px, 1fr)",
                    gap: 8,
                  }}
                >
                  <label>
                    <span style={LABEL_TITLE_STYLE}>Table Caption</span>
                    <input
                      type="text"
                      aria-label="Table Caption"
                      value={tableCaption}
                      onChange={(e) => setTableCaption(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>LaTeX Label</span>
                    <input
                      type="text"
                      aria-label="Table Label"
                      value={tableLabel}
                      onChange={(e) => setTableLabel(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>LaTeX Formula Style</span>
                    <select
                      aria-label="LaTeX Formula Style"
                      value={latexFormulaStyle}
                      onChange={(e) => setLatexFormulaStyle(e.target.value as LatexFormulaStyle)}
                      style={INPUT_STYLE}
                    >
                      <option value="textsubscript">\textsubscript / \textsuperscript</option>
                      <option value="math">Math Mode ($_\mathrm$)</option>
                      <option value="mhchem">mhchem Compatible</option>
                    </select>
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>LaTeX Footnote Layout</span>
                    <select
                      aria-label="LaTeX Footnote Layout"
                      value={latexFootnoteLayout}
                      onChange={(e) =>
                        setLatexFootnoteLayout(e.target.value as LatexFootnoteLayout)
                      }
                      style={INPUT_STYLE}
                    >
                      <option value="lines">Stacked Footnote Lines</option>
                      <option value="threeparttable">threeparttable / tablenotes</option>
                      <option value="inline">Inline Run-In</option>
                    </select>
                  </label>
                </div>

                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={highlightSecondBest}
                    onChange={(e) => setHighlightSecondBest(e.target.checked)}
                  />
                  <span>Underline second-best metric values alongside bold best-in-column</span>
                </label>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: 10,
                  }}
                >
                  <label>
                    <span style={LABEL_TITLE_STYLE}>
                      Multi-Row Table CSV/TSV/Pipe Paste (append [max] or [min] to headers):
                    </span>
                    <textarea
                      aria-label="Publication Table Delimited Input"
                      rows={6}
                      value={tableTsv}
                      onChange={(e) => setTableTsv(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                  <label>
                    <span style={LABEL_TITLE_STYLE}>
                      Footnotes (marker: explanation, one per line):
                    </span>
                    <textarea
                      aria-label="Publication Table Footnotes"
                      rows={6}
                      value={tableFootnotesRaw}
                      onChange={(e) => setTableFootnotesRaw(e.target.value)}
                      style={{ ...INPUT_STYLE, fontFamily: "monospace", fontSize: 11.5 }}
                    />
                  </label>
                </div>

                {/* Live Three-Line Academic Table JSX Preview */}
                {tableBundle.exported && (
                  <div
                    data-testid="booktabs-live-preview"
                    style={{
                      padding: "10px 14px",
                      borderRadius: 10,
                      border: "1px solid #e2e8f0",
                      background: "#ffffff",
                      overflowX: "auto",
                    }}
                  >
                    <div
                      style={{
                        fontFamily: "'Times New Roman', Times, serif",
                        fontSize: 13,
                        marginBottom: 6,
                        color: "#0f172a",
                      }}
                    >
                      <strong>Table 1.</strong> {tableBundle.spec.caption}
                    </div>
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontFamily: "'Times New Roman', Times, serif",
                        fontSize: 13,
                        color: "#000000",
                      }}
                    >
                      <thead>
                        <tr>
                          {tableBundle.spec.columns.map((col) => (
                            <th
                              key={col.key}
                              style={{
                                borderTop: "2px solid #0f172a",
                                borderBottom: "1px solid #0f172a",
                                padding: "5px 8px",
                                textAlign: col.highlightBest ? "center" : "left",
                                fontWeight: 700,
                              }}
                            >
                              {col.unit ? `${col.header} (${col.unit})` : col.header}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {tableBundle.spec.rows.map((row, rIdx) => {
                          const isLast = rIdx === tableBundle.spec.rows.length - 1;
                          const rec =
                            "cells" in row && typeof row.cells === "object" && row.cells !== null
                              ? (row.cells as Record<string, unknown>)
                              : (row as Record<string, unknown>);
                          return (
                            <tr key={rIdx}>
                              {tableBundle.spec.columns.map((col) => {
                                const stats = tableBundle.exported!.columnStats[col.key];
                                const isBest = stats?.bestRowIndices.includes(rIdx) ?? false;
                                const isSecond =
                                  stats?.secondBestRowIndices.includes(rIdx) ?? false;
                                const rawVal = String(rec[col.key] ?? "—");
                                return (
                                  <td
                                    key={col.key}
                                    style={{
                                      borderBottom: isLast ? "2px solid #0f172a" : "none",
                                      padding: "4px 8px",
                                      textAlign: col.highlightBest ? "center" : "left",
                                      fontWeight: isBest ? 700 : 400,
                                      textDecoration: isSecond ? "underline" : "none",
                                    }}
                                  >
                                    {rawVal}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {tableBundle.exported.footnotes.length > 0 && (
                      <div
                        style={{
                          marginTop: 6,
                          fontSize: 11.5,
                          fontFamily: "'Times New Roman', Times, serif",
                          color: "#334155",
                        }}
                      >
                        {tableBundle.exported.footnotes.map((fn) => (
                          <div key={fn.marker}>
                            <sup>{fn.marker}</sup> {fn.text}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Export Code Switcher: LaTeX booktabs / Word HTML / GFM Markdown */}
                {tableBundle.exported && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {(
                          [
                            ["latex", "LaTeX booktabs"],
                            ["wordHtml", "Word Three-Line HTML"],
                            ["markdown", "GFM Markdown"],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            data-testid={`table-export-tab-${key}`}
                            onClick={() => setTableExportTarget(key)}
                            style={{
                              ...PRESET_BTN_STYLE,
                              background:
                                tableExportTarget === key ? "#2563eb" : "rgba(255,255,255,0.95)",
                              color: tableExportTarget === key ? "#ffffff" : "#1d4ed8",
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            "table-out",
                            tableBundle.exported![tableExportTarget],
                          )
                        }
                        style={PRESET_BTN_STYLE}
                      >
                        {copiedKey === "table-out" ? "Copied Table Code" : "Copy Export Code"}
                      </button>
                    </div>
                    <pre
                      data-testid="table-exported-code"
                      style={{
                        margin: 0,
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(37,99,235,0.2)",
                        background: "#f8fbff",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        fontFamily: "monospace",
                        fontSize: 11.5,
                        maxHeight: 260,
                        overflowY: "auto",
                      }}
                    >
                      {tableBundle.exported[tableExportTarget]}
                    </pre>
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

export default DrawSynthesisAndProsePanel;
