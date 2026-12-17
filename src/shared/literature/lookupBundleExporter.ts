import type {
  CompoundSpectralFingerprint,
  LiteratureSotaPoint,
  LiteratureVsMeasuredDiagnosis,
  MeasuredExperimentPoint,
  NmrPeakShift,
} from "./advancedLookupContracts.js";
import {
  buildPrismaLookupReviewMarkdown,
  cleanDoiString,
  formatAcademicCitationBatch,
  type CitationSourceInput,
  type CitationStyle,
} from "./citationFormatter.js";
import type {
  ExtractedReactionConditionRow,
  PublicEditorialAlert,
  PublicPaperLookupResponse,
  PublicSourceTraceEntry,
} from "./publicLookupTypes.js";

export interface LookupEvidenceBundleFile {
  readonly filename: string;
  readonly mimeType: string;
  readonly content: string;
}

export const LOOKUP_EVIDENCE_BUNDLE_FILENAMES = {
  prismaReport: "01-PRISMA-Retrieval-Report.md",
  reactionConditionsCsv: "02-Reaction-Conditions.csv",
  spectralFingerprints: "03-SI-Spectral-Fingerprints.md",
  sotaDiagnosis: "04-SOTA-vs-Measured-Diagnosis.md",
  referencesBibtex: "05-Verified-References.bib",
  referencesRis: "06-Verified-References.ris",
  referencesCslJson: "07-Verified-References.csl.json",
} as const;

export const UTF8_BOM = "\uFEFF";

export const REACTION_CONDITIONS_CSV_HEADERS = [
  "Provenance",
  "SourceRef",
  "Page",
  "PaperTitle",
  "DOI",
  "PaperId",
  "SubstrateToProduct",
  "Catalyst",
  "CatalystLoading",
  "CatalystLoadingMolPercent",
  "Solvent",
  "TemperatureC",
  "TemperatureRaw",
  "TimeHours",
  "TimeRaw",
  "LightWavelengthNm",
  "LightOrOxidant",
  "AnalyticalMethod",
  "YieldOrSelectivity",
  "EvidenceSnippet",
] as const;

export type LookupBundlePaperInput = CitationSourceInput & {
  readonly isOpenAccess?: boolean;
  readonly isRetracted?: boolean;
  readonly editorialAlerts?: readonly PublicEditorialAlert[];
  readonly citationCount?: number;
  readonly matchedSources?: readonly string[];
  readonly summaryPoint?: string;
};

export interface LookupResearchEvidenceBundleInput {
  /** Research topic or primary query string. Falls back to `lookupResponse?.query`. */
  readonly query?: string;
  /** Expanded queries executed across public academic sources. */
  readonly executedQueries?: readonly string[];
  /** Optional ISO-8601 timestamp (`YYYY-MM-DD...`) for deterministic PRISMA report dating. */
  readonly retrievedAtIso?: string;
  /** Optional raw public lookup response used to populate PRISMA statistics & traces. */
  readonly lookupResponse?: PublicPaperLookupResponse;
  /** Explicit per-source trace entries (overrides `lookupResponse?.traces` when provided). */
  readonly traces?: readonly PublicSourceTraceEntry[];
  readonly totalRawHits?: number;
  readonly deduplicatedCount?: number;
  readonly openAccessCount?: number;
  readonly retractedOrAlertCount?: number;
  /** Papers included in the PRISMA synthesis & verified reference exports. */
  readonly selectedPapers?: readonly LookupBundlePaperInput[];
  /** Alias for `selectedPapers` when callers pass a flat `papers` array. */
  readonly papers?: readonly LookupBundlePaperInput[];
  /** Optional AI or deterministic evidence synthesis Markdown body for Section II of PRISMA report. */
  readonly synthesisMarkdown?: string;
  /** Optional Markdown comparison matrix table for Section III of PRISMA report. */
  readonly comparisonMarkdownTable?: string;
  /** Citation style rendered inside `01-PRISMA-Retrieval-Report.md` (defaults to `"gbt7714"`). */
  readonly citationStyle?: CitationStyle;
  /** Grounded reaction condition rows exported to `02-Reaction-Conditions.csv`. */
  readonly reactionConditions?: readonly ExtractedReactionConditionRow[];
  /** Grounded SI compound spectral fingerprints exported to `03-SI-Spectral-Fingerprints.md`. */
  readonly spectralFingerprints?: readonly CompoundSpectralFingerprint[];
  /** Optional SOTA vs measured benchmark diagnosis; when provided, emits `04-SOTA-vs-Measured-Diagnosis.md`. */
  readonly sotaDiagnosis?: LiteratureVsMeasuredDiagnosis;
  /** Optional explicit list of verified bibliography records for `05..07` reference files. */
  readonly verifiedReferences?: readonly CitationSourceInput[];
  /** When true, omits papers flagged with `isRetracted: true` from `05..07-Verified-References.*`. */
  readonly excludeRetractedReferences?: boolean;
}

const SOTA_STATUS_LABELS: Readonly<
  Record<LiteratureVsMeasuredDiagnosis["status"], string>
> = {
  surpassed_sota: "已超越文献 SOTA (surpassed_sota)",
  approaching_sota: "逼近文献 SOTA (approaching_sota)",
  gap_identified: "存在产率差距待优化 (gap_identified)",
  no_measured_data: "暂无本地实测数据 (no_measured_data)",
};

const MEASURED_SOURCE_LABELS: Readonly<
  Record<MeasuredExperimentPoint["source"], string>
> = {
  optimization: "贝叶斯/优化战役 (optimization)",
  spectrum: "谱学定量 (spectrum)",
  design: "实验设计矩阵 (design)",
  hplc: "色谱分析 (hplc)",
};

function cleanInlineText(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function escapeMarkdownTableCell(value: string | undefined): string {
  const cleaned = cleanInlineText(value);
  if (!cleaned) return "—";
  return cleaned.replace(/\|/g, "\\|");
}

function isPositivePageNumber(value: number | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * Formats a normalized `[#N]` / `[p.X]` provenance tag without duplicating page
 * markers when `sourceRef` already embeds `[p.X]`.
 */
export function formatLookupProvenanceTag(
  sourceRef: string | undefined,
  pageNumber?: number,
  fallbackIndex = 1,
): string {
  const raw = cleanInlineText(sourceRef);
  let normalizedRef: string;
  if (!raw) {
    normalizedRef = `[#${fallbackIndex}]`;
  } else if (/^\d+$/.test(raw)) {
    normalizedRef = `[#${raw}]`;
  } else if (/^#\d+$/.test(raw)) {
    normalizedRef = `[${raw}]`;
  } else {
    normalizedRef = raw;
  }

  if (isPositivePageNumber(pageNumber)) {
    const alreadyHasPageRe = new RegExp(
      `\\[\\s*p\\.?\\s*s?${pageNumber}\\s*\\]`,
      "i",
    );
    if (!alreadyHasPageRe.test(normalizedRef)) {
      return `${normalizedRef} [p.${pageNumber}]`;
    }
  }

  return normalizedRef;
}

/**
 * Escapes a single cell according to RFC 4180.
 * Never fabricates missing numbers (`undefined`, `null`, `NaN` -> `""`), while
 * preserving numeric `0` and negative temperatures (e.g. `-78`).
 */
export function escapeRfc4180CsvCell(
  value: string | number | boolean | null | undefined,
): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  const text = String(value);
  if (text.length === 0) {
    return "";
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serializes `ExtractedReactionConditionRow[]` into an RFC 4180 CSV (`\r\n` line
 * endings) prefixed by default with UTF-8 BOM (`\uFEFF`) for direct Excel opening
 * on Windows without CJK or symbol mojibake.
 */
export function formatReactionConditionsCsv(
  rows: readonly ExtractedReactionConditionRow[],
  options?: { readonly includeBom?: boolean },
): string {
  const includeBom = options?.includeBom ?? true;
  const csvRecords: string[] = [
    REACTION_CONDITIONS_CSV_HEADERS.map((h) => escapeRfc4180CsvCell(h)).join(","),
  ];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const normalizedSourceRef = cleanInlineText(row.sourceRef) || `[#${i + 1}]`;
    const provenance = formatLookupProvenanceTag(
      normalizedSourceRef,
      row.pageNumber,
      i + 1,
    );
    const pageVal = isPositivePageNumber(row.pageNumber)
      ? row.pageNumber
      : undefined;
    const cleanedDoi = cleanDoiString(row.doi);

    const cells: ReadonlyArray<string | number | undefined> = [
      provenance,
      normalizedSourceRef,
      pageVal,
      cleanInlineText(row.paperTitle),
      cleanedDoi,
      cleanInlineText(row.paperId) || undefined,
      cleanInlineText(row.substrateToProduct) || undefined,
      cleanInlineText(row.catalyst) || undefined,
      cleanInlineText(row.catalystLoading) || undefined,
      row.catalystLoadingMolPercent,
      cleanInlineText(row.solvent) || undefined,
      row.temperatureC,
      cleanInlineText(row.temperatureRaw) || undefined,
      row.timeHours,
      cleanInlineText(row.timeRaw) || undefined,
      row.lightWavelengthNm,
      cleanInlineText(row.lightOrOxidant) || undefined,
      cleanInlineText(row.analyticalMethod) || undefined,
      cleanInlineText(row.yieldOrSelectivity) || undefined,
      row.evidenceSnippet ? row.evidenceSnippet.trim() : undefined,
    ];

    csvRecords.push(cells.map((cell) => escapeRfc4180CsvCell(cell)).join(","));
  }

  return `${includeBom ? UTF8_BOM : ""}${csvRecords.join("\r\n")}\r\n`;
}

function formatNmrHeaderMeta(
  frequencyMhz: number | undefined,
  solvent: string | undefined,
): string {
  const parts: string[] = [];
  if (typeof frequencyMhz === "number" && Number.isFinite(frequencyMhz)) {
    parts.push(`${frequencyMhz} MHz`);
  }
  const cleanSolvent = cleanInlineText(solvent);
  if (cleanSolvent) {
    parts.push(cleanSolvent);
  }
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

function formatH1PeakShift(shift: NmrPeakShift): string | undefined {
  if (typeof shift.deltaPpm !== "number" || !Number.isFinite(shift.deltaPpm)) {
    return undefined;
  }
  const details: string[] = [];
  const mult = cleanInlineText(shift.multiplicity);
  if (mult) {
    details.push(mult);
  }
  if (Array.isArray(shift.couplingHz)) {
    const validJ = shift.couplingHz.filter(
      (j): j is number => typeof j === "number" && Number.isFinite(j),
    );
    if (validJ.length > 0) {
      details.push(`J = ${validJ.join(", ")} Hz`);
    }
  }
  if (
    typeof shift.integrationH === "number" &&
    Number.isFinite(shift.integrationH)
  ) {
    details.push(`${shift.integrationH}H`);
  }
  const assignment = cleanInlineText(shift.assignment);
  if (assignment) {
    details.push(assignment);
  }

  return details.length > 0
    ? `${shift.deltaPpm} (${details.join(", ")})`
    : String(shift.deltaPpm);
}

function summarizeH1ForTable(
  h1: CompoundSpectralFingerprint["h1Nmr"],
): string {
  if (!h1) return "—";
  const validShifts = h1.shifts.filter(
    (s) => typeof s.deltaPpm === "number" && Number.isFinite(s.deltaPpm),
  );
  const meta = formatNmrHeaderMeta(h1.frequencyMhz, h1.solvent);
  if (validShifts.length > 0) {
    return `${validShifts.length} 组峰${meta}`;
  }
  return cleanInlineText(h1.rawText) ? `原文记录${meta}` : "—";
}

function summarizeC13ForTable(
  c13: CompoundSpectralFingerprint["c13Nmr"],
): string {
  if (!c13) return "—";
  const validShifts = c13.shiftsPpm.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const meta = formatNmrHeaderMeta(c13.frequencyMhz, c13.solvent);
  if (validShifts.length > 0) {
    return `${validShifts.length} 组峰${meta}`;
  }
  return cleanInlineText(c13.rawText) ? `原文记录${meta}` : "—";
}

function summarizeHrmsForTable(
  hrms: CompoundSpectralFingerprint["hrms"],
): string {
  if (!hrms) return "—";
  const parts: string[] = [];
  const ionMode = cleanInlineText(hrms.ionMode);
  const formula = cleanInlineText(hrms.formula);
  if (ionMode) parts.push(ionMode);
  if (formula) parts.push(formula);
  if (typeof hrms.foundMz === "number" && Number.isFinite(hrms.foundMz)) {
    parts.push(`found ${hrms.foundMz}`);
  }
  if (typeof hrms.calcMz === "number" && Number.isFinite(hrms.calcMz)) {
    parts.push(`calcd ${hrms.calcMz}`);
  }
  if (parts.length > 0) {
    return parts.join("; ");
  }
  return cleanInlineText(hrms.rawText) || "—";
}

function summarizeIrForTable(
  irCm1: CompoundSpectralFingerprint["irCm1"],
): string {
  if (!Array.isArray(irCm1)) return "—";
  const valid = irCm1.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  return valid.length > 0 ? `${valid.join(", ")} cm⁻¹` : "—";
}

function summarizeHplcForTable(
  hplc: CompoundSpectralFingerprint["hplcRetention"],
): string {
  if (
    !hplc ||
    typeof hplc.retentionTimeMin !== "number" ||
    !Number.isFinite(hplc.retentionTimeMin)
  ) {
    return "—";
  }
  const parts = [`tR = ${hplc.retentionTimeMin} min`];
  if (typeof hplc.eePercent === "number" && Number.isFinite(hplc.eePercent)) {
    parts.push(`${hplc.eePercent}% ee`);
  }
  return parts.join(", ");
}

/**
 * Formats grounded SI `CompoundSpectralFingerprint[]` into a Markdown overview
 * table + per-compound characterization cards (`1H NMR`, `13C NMR`, `HRMS`, `IR`,
 * `HPLC tR`). Strictly never fabricates missing modalities, peak shifts, or SMILES.
 */
export function formatSpectralFingerprintsMarkdown(
  fingerprints: readonly CompoundSpectralFingerprint[],
  options?: { readonly topicTitle?: string },
): string {
  const topicSuffix = cleanInlineText(options?.topicTitle)
    ? `：${cleanInlineText(options?.topicTitle)}`
    : "";
  const lines: string[] = [
    `# SI 化合物谱学指纹图谱汇总${topicSuffix}`,
    "",
    `- **提取化合物总数**：${fingerprints.length}`,
    "- **数据真实性策略**：严格忠于原文 SI 表征文本，缺失谱学模态或未报道峰位以 `—` 标记，绝不虚构任何位移或质荷比。",
    "",
  ];

  if (fingerprints.length === 0) {
    lines.push("_当前会话未检出结构化 SI 化合物谱学指纹条目。_");
    return `${lines.join("\n").trim()}\n`;
  }

  lines.push(
    "## 一、谱学指纹总览表",
    "",
    "| # | 化合物 (Compound) | 溯源 | 1H NMR | 13C NMR | HRMS | IR (cm⁻¹) | HPLC tR |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (let i = 0; i < fingerprints.length; i += 1) {
    const fp = fingerprints[i];
    const compoundName = cleanInlineText(fp.compoundName) || `未命名化合物 #${i + 1}`;
    const provenance = formatLookupProvenanceTag(
      fp.sourceRef,
      fp.pageNumber,
      i + 1,
    );
    lines.push(
      `| ${i + 1} | ${escapeMarkdownTableCell(compoundName)} | ${escapeMarkdownTableCell(provenance)} | ${escapeMarkdownTableCell(summarizeH1ForTable(fp.h1Nmr))} | ${escapeMarkdownTableCell(summarizeC13ForTable(fp.c13Nmr))} | ${escapeMarkdownTableCell(summarizeHrmsForTable(fp.hrms))} | ${escapeMarkdownTableCell(summarizeIrForTable(fp.irCm1))} | ${escapeMarkdownTableCell(summarizeHplcForTable(fp.hplcRetention))} |`,
    );
  }

  lines.push("", "## 二、分化合物详细谱学卡片", "");

  for (let i = 0; i < fingerprints.length; i += 1) {
    const fp = fingerprints[i];
    const compoundName = cleanInlineText(fp.compoundName) || `未命名化合物 #${i + 1}`;
    const paperTitle = cleanInlineText(fp.paperTitle) || "未命名文献";
    const provenance = formatLookupProvenanceTag(
      fp.sourceRef,
      fp.pageNumber,
      i + 1,
    );

    lines.push(`### ${i + 1}. ${compoundName} (${provenance})`, "");
    lines.push(`- **来源文献**：${paperTitle} (${provenance})`);

    const cleanSmiles = cleanInlineText(fp.smiles);
    if (cleanSmiles) {
      lines.push(`- **SMILES**：\`${cleanSmiles}\``);
    }

    let renderedModalities = 0;

    if (fp.h1Nmr) {
      renderedModalities += 1;
      const meta = formatNmrHeaderMeta(
        fp.h1Nmr.frequencyMhz,
        fp.h1Nmr.solvent,
      );
      const formattedShifts = fp.h1Nmr.shifts
        .map(formatH1PeakShift)
        .filter((s): s is string => Boolean(s));
      const rawText = cleanInlineText(fp.h1Nmr.rawText);
      if (formattedShifts.length > 0) {
        lines.push(
          `- **1H NMR${meta}**：δ ${formattedShifts.join(", ")}`,
        );
      } else if (rawText) {
        lines.push(`- **1H NMR${meta}**：\`${rawText}\``);
      }
      if (formattedShifts.length > 0 && rawText) {
        lines.push(`  - 原文摘录：\`${rawText}\``);
      }
    }

    if (fp.c13Nmr) {
      renderedModalities += 1;
      const meta = formatNmrHeaderMeta(
        fp.c13Nmr.frequencyMhz,
        fp.c13Nmr.solvent,
      );
      const validShifts = fp.c13Nmr.shiftsPpm.filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v),
      );
      const rawText = cleanInlineText(fp.c13Nmr.rawText);
      if (validShifts.length > 0) {
        lines.push(`- **13C NMR${meta}**：δ ${validShifts.join(", ")}`);
      } else if (rawText) {
        lines.push(`- **13C NMR${meta}**：\`${rawText}\``);
      }
      if (validShifts.length > 0 && rawText) {
        lines.push(`  - 原文摘录：\`${rawText}\``);
      }
    }

    if (fp.hrms) {
      renderedModalities += 1;
      const hrmsDetails: string[] = [];
      const ionMode = cleanInlineText(fp.hrms.ionMode);
      const formula = cleanInlineText(fp.hrms.formula);
      if (ionMode) hrmsDetails.push(`离子模式: ${ionMode}`);
      if (formula) hrmsDetails.push(`分子式: ${formula}`);
      if (
        typeof fp.hrms.calcMz === "number" &&
        Number.isFinite(fp.hrms.calcMz)
      ) {
        hrmsDetails.push(`理论值 calcd m/z = ${fp.hrms.calcMz}`);
      }
      if (
        typeof fp.hrms.foundMz === "number" &&
        Number.isFinite(fp.hrms.foundMz)
      ) {
        hrmsDetails.push(`实测值 found m/z = ${fp.hrms.foundMz}`);
      }
      if (
        typeof fp.hrms.ppmError === "number" &&
        Number.isFinite(fp.hrms.ppmError)
      ) {
        const signedPpm =
          fp.hrms.ppmError > 0
            ? `+${fp.hrms.ppmError}`
            : String(fp.hrms.ppmError);
        hrmsDetails.push(`误差 = ${signedPpm} ppm`);
      }
      const rawText = cleanInlineText(fp.hrms.rawText);
      if (hrmsDetails.length > 0) {
        lines.push(`- **HRMS**：${hrmsDetails.join(" · ")}`);
        if (rawText) {
          lines.push(`  - 原文摘录：\`${rawText}\``);
        }
      } else if (rawText) {
        lines.push(`- **HRMS**：\`${rawText}\``);
      }
    }

    if (Array.isArray(fp.irCm1)) {
      const validIr = fp.irCm1.filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v),
      );
      if (validIr.length > 0) {
        renderedModalities += 1;
        lines.push(`- **IR**：νmax ${validIr.join(", ")} cm⁻¹`);
      }
    }

    if (
      fp.hplcRetention &&
      typeof fp.hplcRetention.retentionTimeMin === "number" &&
      Number.isFinite(fp.hplcRetention.retentionTimeMin)
    ) {
      renderedModalities += 1;
      const hplcParts: string[] = [
        `tR = ${fp.hplcRetention.retentionTimeMin} min`,
      ];
      if (
        typeof fp.hplcRetention.wavelengthNm === "number" &&
        Number.isFinite(fp.hplcRetention.wavelengthNm)
      ) {
        hplcParts.push(`检测波长 ${fp.hplcRetention.wavelengthNm} nm`);
      }
      const column = cleanInlineText(fp.hplcRetention.column);
      if (column) {
        hplcParts.push(`色谱柱 ${column}`);
      }
      const mobilePhase = cleanInlineText(fp.hplcRetention.mobilePhase);
      if (mobilePhase) {
        hplcParts.push(`流动相 ${mobilePhase}`);
      }
      if (
        typeof fp.hplcRetention.eePercent === "number" &&
        Number.isFinite(fp.hplcRetention.eePercent)
      ) {
        hplcParts.push(`${fp.hplcRetention.eePercent}% ee`);
      }
      const rawText = cleanInlineText(fp.hplcRetention.rawText);
      lines.push(`- **HPLC tR**：${hplcParts.join(" · ")}`);
      if (rawText) {
        lines.push(`  - 原文摘录：\`${rawText}\``);
      }
    }

    if (renderedModalities === 0) {
      lines.push("- _该化合物条目未附带可解析的结构化谱学峰位。_");
    }

    lines.push("");
  }

  return `${lines.join("\n").trim()}\n`;
}

function formatOptionalNumberWithUnit(
  value: number | undefined,
  unit: string,
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "—";
  }
  return `${value}${unit}`;
}

function formatSignedYieldDelta(delta: number | undefined): string {
  if (typeof delta !== "number" || !Number.isFinite(delta)) {
    return "—（暂无实测对比值）";
  }
  if (delta > 0) {
    return `+${delta}%`;
  }
  return `${delta}%`;
}

function formatLiteraturePointsTable(
  points: readonly LiteratureSotaPoint[],
): string[] {
  if (points.length === 0) {
    return ["_暂无文献 SOTA 数值基准点。_"];
  }
  const lines = [
    "| 溯源 | 文献标题 | DOI | 催化剂 | 溶剂 | 温度 | 时间 | 产率 | 选择性 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const pt of points) {
    lines.push(
      `| ${escapeMarkdownTableCell(pt.sourceRef)} | ${escapeMarkdownTableCell(pt.paperTitle)} | ${escapeMarkdownTableCell(cleanDoiString(pt.doi))} | ${escapeMarkdownTableCell(pt.catalyst)} | ${escapeMarkdownTableCell(pt.solvent)} | ${formatOptionalNumberWithUnit(pt.temperatureC, " °C")} | ${formatOptionalNumberWithUnit(pt.timeHours, " h")} | ${formatOptionalNumberWithUnit(pt.yieldPercent, "%")} | ${formatOptionalNumberWithUnit(pt.selectivityPercent, "%")} |`,
    );
  }
  return lines;
}

function formatMeasuredPointsTable(
  points: readonly MeasuredExperimentPoint[],
): string[] {
  if (points.length === 0) {
    return ["_当前项目快照暂无本地实测数据点。_"];
  }
  const lines = [
    "| 实验编号 (Run ID) | 批次标签 | 数据来源 | 催化剂 | 溶剂 | 温度 | 时间 | 实测产率 | 选择性 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const pt of points) {
    const sourceLabel = MEASURED_SOURCE_LABELS[pt.source] ?? pt.source;
    lines.push(
      `| ${escapeMarkdownTableCell(pt.runId)} | ${escapeMarkdownTableCell(pt.label)} | ${escapeMarkdownTableCell(sourceLabel)} | ${escapeMarkdownTableCell(pt.catalyst)} | ${escapeMarkdownTableCell(pt.solvent)} | ${formatOptionalNumberWithUnit(pt.temperatureC, " °C")} | ${formatOptionalNumberWithUnit(pt.timeHours, " h")} | ${formatOptionalNumberWithUnit(pt.yieldPercent, "%")} | ${formatOptionalNumberWithUnit(pt.selectivityPercent, "%")} |`,
    );
  }
  return lines;
}

/**
 * Formats a `LiteratureVsMeasuredDiagnosis` record into a comprehensive Markdown
 * report covering SOTA benchmark vs measured best yield, signed yield delta,
 * diagnostic condition insights, citable Discussion draft paragraph, and full point tables.
 */
export function formatSotaVsMeasuredDiagnosisMarkdown(
  diagnosis: LiteratureVsMeasuredDiagnosis,
): string {
  const topic = cleanInlineText(diagnosis.topicTitle) || "未命名研究课题";
  const statusLabel =
    SOTA_STATUS_LABELS[diagnosis.status] ?? diagnosis.status;
  const litBestRef = cleanInlineText(diagnosis.literatureBestRef) || "[#1]";
  const litBestSummary =
    cleanInlineText(diagnosis.literatureBestConditionSummary) || "未注明详细条件";

  const hasMeasuredBest =
    typeof diagnosis.measuredBestYield === "number" &&
    Number.isFinite(diagnosis.measuredBestYield);
  const measuredRunTag = cleanInlineText(diagnosis.measuredBestRunId);
  const measuredCondSummary = cleanInlineText(
    diagnosis.measuredBestConditionSummary,
  );
  const measuredBestLine = hasMeasuredBest
    ? `${diagnosis.measuredBestYield}%${measuredRunTag ? `（实验批次 \`${measuredRunTag}\`）` : ""}${measuredCondSummary ? ` — ${measuredCondSummary}` : ""}`
    : "—（暂无本地实测记录）";

  const lines: string[] = [
    `# 文献 SOTA 基准与实测结果对标诊断报告：${topic}`,
    "",
    "## 一、核心对标指标汇总",
    "",
    `- **诊断结论状态**：${statusLabel}`,
    `- **文献最优 SOTA 产率**：${diagnosis.literatureBestYield}% (${litBestRef}) — ${litBestSummary}`,
    `- **本地实测最优产率**：${measuredBestLine}`,
    `- **产率差值 (Yield Delta, 实测 − 文献 SOTA)**：${formatSignedYieldDelta(diagnosis.yieldDeltaPercent)}`,
    "",
    "## 二、条件差异与诊断洞察",
    "",
  ];

  if (diagnosis.diagnosticInsights.length > 0) {
    for (const insight of diagnosis.diagnosticInsights) {
      const cleaned = cleanInlineText(insight);
      if (cleaned) {
        lines.push(`- ${cleaned}`);
      }
    }
  } else {
    lines.push("_暂无诊断洞察条目。_");
  }

  lines.push("", "## 三、可引用论文 Discussion 初稿段落", "");
  const draftParagraph = (diagnosis.discussionDraftParagraph ?? "").trim();
  if (draftParagraph) {
    lines.push(
      ...draftParagraph
        .split(/\r?\n/)
        .map((line) => (line.trim() ? `> ${line.trim()}` : ">")),
    );
  } else {
    lines.push("_暂无可引用讨论段落草稿。_");
  }

  lines.push(
    "",
    "## 四、文献 SOTA 数据点与本地实测明细",
    "",
    `### 4.1 文献 SOTA 基准点（${diagnosis.literaturePoints.length} 条）`,
    "",
    ...formatLiteraturePointsTable(diagnosis.literaturePoints),
    "",
    `### 4.2 本地实测数据点（${diagnosis.measuredPoints.length} 条）`,
    "",
    ...formatMeasuredPointsTable(diagnosis.measuredPoints),
  );

  return `${lines.join("\n").trim()}\n`;
}

function toCitationSourceInput(paper: LookupBundlePaperInput): CitationSourceInput {
  return {
    ...(paper.id ? { id: paper.id } : {}),
    title: paper.title,
    ...(paper.authors ? { authors: paper.authors } : {}),
    ...(paper.journal ? { journal: paper.journal } : {}),
    ...(typeof paper.year === "number" ? { year: paper.year } : {}),
    ...(paper.doi ? { doi: paper.doi } : {}),
    ...(paper.url ? { url: paper.url } : {}),
    ...(paper.volume ? { volume: paper.volume } : {}),
    ...(paper.issue ? { issue: paper.issue } : {}),
    ...(paper.pages ? { pages: paper.pages } : {}),
  };
}

/**
 * Pure, deterministic multi-artifact research evidence bundle generator for `/lookup`.
 *
 * Packages a Paper Lookup session into downloadable text artifacts:
 * 1. `01-PRISMA-Retrieval-Report.md`
 * 2. `02-Reaction-Conditions.csv` (RFC 4180 + `\uFEFF` UTF-8 BOM)
 * 3. `03-SI-Spectral-Fingerprints.md`
 * 4. `04-SOTA-vs-Measured-Diagnosis.md` (included when `sotaDiagnosis` is provided)
 * 5. `05-Verified-References.bib`
 * 6. `06-Verified-References.ris`
 * 7. `07-Verified-References.csl.json`
 */
export function buildLookupResearchEvidenceBundle(
  input: LookupResearchEvidenceBundleInput,
): LookupEvidenceBundleFile[] {
  const resolvedQuery =
    cleanInlineText(input.query ?? input.lookupResponse?.query) || "未命名课题";
  const resolvedPapers: readonly LookupBundlePaperInput[] =
    input.selectedPapers ??
    input.papers ??
    input.lookupResponse?.items ??
    [];

  const executedQueries =
    input.executedQueries && input.executedQueries.length > 0
      ? [...input.executedQueries]
      : input.lookupResponse?.executedQueries &&
          input.lookupResponse.executedQueries.length > 0
        ? [...input.lookupResponse.executedQueries]
        : [resolvedQuery];

  const traces = input.traces ?? input.lookupResponse?.traces ?? [];
  const totalRawHits =
    input.totalRawHits ??
    input.lookupResponse?.totalRawHits ??
    resolvedPapers.length;
  const deduplicatedCount =
    input.deduplicatedCount ??
    input.lookupResponse?.deduplicatedCount ??
    resolvedPapers.length;
  const openAccessCount =
    input.openAccessCount ??
    input.lookupResponse?.openAccessCount ??
    resolvedPapers.filter((p) => Boolean(p.isOpenAccess)).length;
  const retractedOrAlertCount =
    input.retractedOrAlertCount ??
    input.lookupResponse?.retractedOrAlertCount ??
    resolvedPapers.filter(
      (p) => Boolean(p.isRetracted) || (p.editorialAlerts?.length ?? 0) > 0,
    ).length;

  const prismaMarkdown = buildPrismaLookupReviewMarkdown({
    query: resolvedQuery,
    executedQueries,
    retrievedAtIso: input.retrievedAtIso,
    traces,
    totalRawHits,
    deduplicatedCount,
    openAccessCount,
    retractedOrAlertCount,
    selectedPapers: resolvedPapers,
    synthesisMarkdown: input.synthesisMarkdown,
    comparisonMarkdownTable: input.comparisonMarkdownTable,
    citationStyle: input.citationStyle ?? "gbt7714",
  });

  const reactionConditionsCsv = formatReactionConditionsCsv(
    input.reactionConditions ?? [],
    { includeBom: true },
  );

  const spectralFingerprintsMarkdown = formatSpectralFingerprintsMarkdown(
    input.spectralFingerprints ?? [],
    { topicTitle: resolvedQuery },
  );

  const referenceInputs: readonly CitationSourceInput[] =
    input.verifiedReferences ??
    resolvedPapers
      .filter((p) => !(input.excludeRetractedReferences && p.isRetracted))
      .map(toCitationSourceInput);

  const files: LookupEvidenceBundleFile[] = [
    {
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.prismaReport,
      mimeType: "text/markdown;charset=utf-8",
      content: prismaMarkdown,
    },
    {
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.reactionConditionsCsv,
      mimeType: "text/csv;charset=utf-8",
      content: reactionConditionsCsv,
    },
    {
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.spectralFingerprints,
      mimeType: "text/markdown;charset=utf-8",
      content: spectralFingerprintsMarkdown,
    },
  ];

  if (input.sotaDiagnosis) {
    files.push({
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.sotaDiagnosis,
      mimeType: "text/markdown;charset=utf-8",
      content: formatSotaVsMeasuredDiagnosisMarkdown(input.sotaDiagnosis),
    });
  }

  files.push(
    {
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.referencesBibtex,
      mimeType: "application/x-bibtex;charset=utf-8",
      content: formatAcademicCitationBatch(referenceInputs, "bibtex"),
    },
    {
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.referencesRis,
      mimeType: "application/x-research-info-systems;charset=utf-8",
      content: formatAcademicCitationBatch(referenceInputs, "ris"),
    },
    {
      filename: LOOKUP_EVIDENCE_BUNDLE_FILENAMES.referencesCslJson,
      mimeType: "application/json;charset=utf-8",
      content: formatAcademicCitationBatch(referenceInputs, "csljson"),
    },
  );

  return files;
}
