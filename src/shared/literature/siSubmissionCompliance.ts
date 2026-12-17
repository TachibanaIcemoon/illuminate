import { parseBlindReviewTerms } from "../anonymize.js";
import type { CompoundSpectralFingerprint } from "./advancedLookupContracts.js";
import type { PublicLookupPaperItem } from "./publicLookupTypes.js";

export type SiComplianceGateId =
  | "nmr_completeness"
  | "hrms_5ppm_accuracy"
  | "zero_retracted_citations"
  | "chromatography_purity_ee"
  | "double_blind_anonymity";

export type SiComplianceCheckStatus =
  | "pass"
  | "warning"
  | "fail"
  | "not_applicable";

export type SiComplianceVerdict =
  | "ready_to_submit"
  | "minor_revisions_needed"
  | "critical_blockers";

export interface ComplianceCitedPaperInput {
  readonly title: string;
  readonly doi?: string;
  readonly year?: number;
  readonly authors?: readonly string[];
  readonly isRetracted?: boolean;
  readonly editorialAlertCount?: number;
}

export interface PreSubmissionSiComplianceInput {
  readonly fingerprints: readonly CompoundSpectralFingerprint[];
  readonly citedPapers: readonly ComplianceCitedPaperInput[];
  readonly manuscriptSnippets?: readonly string[];
  readonly hrmsMaxPpmTolerance?: number;
  readonly checkDoubleBlindTerms?: readonly string[];
}

export interface SiComplianceCheckResult {
  readonly id: SiComplianceGateId;
  readonly label: string;
  readonly guidelineRef: string;
  readonly status: SiComplianceCheckStatus;
  readonly scorePercent: number;
  readonly summary: string;
  readonly findings: readonly string[];
  readonly remediation?: string;
}

export interface CompoundComplianceDiagnostic {
  readonly fingerprintId: string;
  readonly compoundName: string;
  readonly sourceRef: string;
  readonly paperTitle: string;
  readonly nmrStatus: "pass" | "warning" | "fail";
  readonly hasH1Nmr: boolean;
  readonly hasH1Frequency: boolean;
  readonly hasH1Solvent: boolean;
  readonly hasH1Integration: boolean;
  readonly h1ShiftCount: number;
  readonly hasC13Nmr: boolean;
  readonly c13ShiftCount: number;
  readonly nmrIssues: readonly string[];
  readonly hrmsStatus: "pass" | "warning" | "fail";
  readonly calcMz?: number;
  readonly foundMz?: number;
  readonly ppmError?: number;
  readonly absPpmError?: number;
  readonly hrmsTolerancePpm: number;
  readonly hrmsIssue?: string;
  readonly chromatographyStatus: "pass" | "warning" | "not_applicable";
  readonly isChiralOrChromatographed: boolean;
  readonly retentionTimeMin?: number;
  readonly eePercent?: number;
  readonly wavelengthNm?: number;
  readonly chromatographyIssues: readonly string[];
}

export interface FailingHrmsCompoundEntry {
  readonly fingerprintId: string;
  readonly compoundName: string;
  readonly sourceRef: string;
  readonly formula?: string;
  readonly ionMode?: string;
  readonly calcd?: number;
  readonly found?: number;
  readonly ppmError: number;
  readonly absPpmError: number;
  readonly tolerancePpm: number;
}

export interface RetractedCitationBlockerEntry {
  readonly index: number;
  readonly title: string;
  readonly doi?: string;
  readonly year?: number;
}

export type DoubleBlindLeakCategory =
  | "custom_term"
  | "institution"
  | "funding_grant"
  | "research_group"
  | "identifier_or_path";

export interface DoubleBlindLeakMatch {
  readonly snippetIndex: number;
  readonly category: DoubleBlindLeakCategory;
  readonly matchedToken: string;
  readonly excerpt: string;
}

export interface PreSubmissionSiComplianceReport {
  readonly readinessScore: number;
  readonly verdict: SiComplianceVerdict;
  readonly verdictLabel: string;
  readonly hrmsMaxPpmTolerance: number;
  readonly doiCoveragePercent: number;
  readonly retractedCitationCount: number;
  readonly missingDoiCount: number;
  readonly doubleBlindLeakCount: number;
  readonly checks: readonly SiComplianceCheckResult[];
  readonly compoundDiagnostics: readonly CompoundComplianceDiagnostic[];
  readonly failingHrmsCompounds: readonly FailingHrmsCompoundEntry[];
  readonly retractedCitations: readonly RetractedCitationBlockerEntry[];
  readonly doubleBlindLeaks: readonly DoubleBlindLeakMatch[];
  readonly complianceReportMarkdown: string;
}

export const DEFAULT_HRMS_MAX_PPM_TOLERANCE = 5.0;

const GATE_WEIGHTS: Readonly<Record<SiComplianceGateId, number>> = {
  nmr_completeness: 25,
  hrms_5ppm_accuracy: 25,
  zero_retracted_citations: 25,
  chromatography_purity_ee: 10,
  double_blind_anonymity: 15,
};

const VERDICT_LABELS: Readonly<Record<SiComplianceVerdict, string>> = {
  ready_to_submit: "满足投稿规范 (Ready to Submit)",
  minor_revisions_needed: "需补充细节修订 (Minor Revisions Needed)",
  critical_blockers: "存在投稿红线阻断项 (Critical Blockers)",
};

const CHIRAL_NAME_RE =
  /(?:^|[\s[{])\(\s*(?:\+|-|±|\d*[RS](?:\s*,\s*\d*[RS])*)\s*\)\s*-|\b(?:rac-|chiral|enantio(?:mer|enriched|selective|pure)?|asymmetric)\b/i;

const CHIRAL_CHROMATOGRAPHY_RE =
  /\b(?:chiral(?:pak|cel)?|lux\b|od-h|ad-h|as-h|oj-h|ob-h|ia\b|ib\b|ic\b|id\b|ie\b|if\b|ee\b|e\.e\.|e\.r\.|enantiomer(?:s|ic)?)\b/i;

const DOI_SYNTAX_RE = /^10\.\d{4,9}\/\S+$/i;

function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function formatExactMass(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const raw = String(value);
  const decimalPart = raw.split(".")[1];
  const decimals = decimalPart ? decimalPart.length : 0;
  return decimals < 4 ? value.toFixed(4) : raw;
}

export function formatPpmValue(value: number): string {
  const rounded = roundTo(value, 2);
  return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
}

export function normalizeDoiIdentifier(rawDoi: string | undefined): string | undefined {
  if (!rawDoi || typeof rawDoi !== "string") return undefined;
  const cleaned = rawDoi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi\s*:\s*/i, "")
    .trim();
  if (!cleaned || !DOI_SYNTAX_RE.test(cleaned)) return undefined;
  return cleaned;
}

/**
 * Converts `PublicLookupPaperItem[]` retrieved from the lookup workspace into
 * compliance citation inputs while preserving retraction and editorial alert flags.
 */
export function toComplianceCitedPapers(
  items: readonly PublicLookupPaperItem[],
): ComplianceCitedPaperInput[] {
  return items.map((item) => {
    const hasRetractedAlert = Boolean(
      item.editorialAlerts?.some(
        (alert) => alert.kind === "retracted" || alert.kind === "withdrawn",
      ),
    );
    const nonRetractedAlerts =
      item.editorialAlerts?.filter(
        (alert) => alert.kind !== "retracted" && alert.kind !== "withdrawn",
      ).length ?? 0;
    return {
      title: item.title,
      doi: item.doi,
      year: item.year,
      authors: item.authors,
      isRetracted: Boolean(item.isRetracted || hasRetractedAlert),
      editorialAlertCount: nonRetractedAlerts,
    };
  });
}

function buildSnippetExcerpt(text: string, index: number, matchLen: number): string {
  const clean = text.replace(/\s+/g, " ");
  const start = Math.max(0, index - 24);
  const end = Math.min(clean.length, index + matchLen + 28);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

function scanSnippetForDoubleBlindLeaks(
  rawSnippet: string,
  snippetIndex: number,
  normalizedCustomTerms: readonly string[],
): DoubleBlindLeakMatch[] {
  const normalizedText = rawSnippet.replace(/\s+/g, " ").trim();
  if (!normalizedText) return [];

  const matches: DoubleBlindLeakMatch[] = [];
  const seenKeys = new Set<string>();

  const recordLeak = (
    category: DoubleBlindLeakCategory,
    token: string,
    offset: number,
  ): void => {
    const trimmed = token.trim();
    if (!trimmed) return;
    const dedupKey = `${category}::${trimmed.toLowerCase()}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    matches.push({
      snippetIndex,
      category,
      matchedToken: trimmed,
      excerpt: buildSnippetExcerpt(normalizedText, offset, trimmed.length),
    });
  };

  // 1. Custom blind-review terms (author names, PI names, lab aliases, custom project codes)
  const sortedTerms = [...normalizedCustomTerms].sort(
    (a, b) => b.length - a.length,
  );
  for (const term of sortedTerms) {
    if (!term) continue;
    const escaped = escapeRegExp(term);
    const pattern = /^[A-Za-z0-9_-]+$/.test(term)
      ? new RegExp(
          `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`,
          /^[A-Za-z]{1,2}$/.test(term) ? "g" : "gi",
        )
      : new RegExp(escaped, "gi");
    const found = pattern.exec(normalizedText);
    if (found?.[0]) {
      recordLeak("custom_term", found[0], found.index);
    }
  }

  // 2. Institutional patterns (English & Chinese universities / institutes)
  const institutionPatterns: readonly RegExp[] = [
    /\b(?:(?:(?!In\b|At\b|On\b|Of\b|To\b|By\b|For\b|From\b|With\b|The\b)[A-Z][A-Za-z&.-]*\s+){1,5}(?:University|Institute)(?:\s+of\s+[A-Z][A-Za-z&.-]+(?:\s+(?:and\s+|of\s+)?[A-Z][A-Za-z&.-]+){0,4})?|(?:University|Institute)\s+of\s+[A-Z][A-Za-z&.-]+(?:\s+(?:and\s+|of\s+)?[A-Z][A-Za-z&.-]+){0,4})\b/g,
    /\b(?:University|Institute)\b/g,
    /(?:(?![的了着过在于由与及为从是和或])[\u4e00-\u9fff]){2,12}大学(?!生)(?:[\u4e00-\u9fff]{0,10}(?:学院|系|实验室|中心))?/g,
    /大学(?!生)/g,
    /(?:(?![的了着过在于由与及为从是和或])[\u4e00-\u9fff]){2,12}(?:研究所|研究院|重点实验室)/g,
  ];

  const coveredInstSpans: Array<{ start: number; end: number }> = [];
  for (const re of institutionPatterns) {
    for (const m of normalizedText.matchAll(re)) {
      const token = m[0];
      const start = m.index ?? 0;
      const end = start + token.length;
      const overlapsLonger = coveredInstSpans.some(
        (span) => start >= span.start && end <= span.end,
      );
      if (overlapsLonger) continue;
      coveredInstSpans.push({ start, end });
      recordLeak("institution", token, start);
    }
  }

  // 3. Research group & self-identifying collective references (课题组 / our group)
  const groupPatterns: readonly RegExp[] = [
    /(?:(?![的了着过在于由与及为从是和或])[\u4e00-\u9fffA-Za-z]){0,10}课题组/g,
    /\b(?:our\s+research\s+group|our\s+group(?:'s)?|our\s+laboratory)\b/gi,
  ];
  const coveredGroupSpans: Array<{ start: number; end: number }> = [];
  for (const re of groupPatterns) {
    for (const m of normalizedText.matchAll(re)) {
      const token = m[0];
      const start = m.index ?? 0;
      const end = start + token.length;
      if (coveredGroupSpans.some((s) => start >= s.start && end <= s.end)) {
        continue;
      }
      coveredGroupSpans.push({ start, end });
      recordLeak("research_group", token, start);
    }
  }

  // 4. Funding & grant disclosures (Grant No., NSFC, 基金)
  const fundingPatterns: readonly RegExp[] = [
    /\bGrant\s*(?:No\.?|Number|#)(?:\s*[:=]?\s*[A-Za-z0-9-]+)?/gi,
    /\b(?:NSFC|National\s+Natural\s+Science\s+Foundation(?:\s+of\s+China)?)(?:\s*\(?\s*(?:No\.?\s*)?[A-Za-z0-9-]{4,20}\s*\)?)?/gi,
    /(?:国家自然科学基金|省自然科学基金|国家重点研发计划|博士后科学基金|自然科学基金)(?:\s*[（(]?\s*(?:No\.?|编号|项目号)?\s*[:：]?\s*[A-Za-z0-9-]{3,20}\s*[）)]?)?/g,
    /(?:(?![的了着过在于由与及为从是和或受获])[\u4e00-\u9fff]){0,6}(?<![甲乙丙丁戊己庚辛壬癸苯芳烷烯炔苄酰硅硼羰膦氨羟氰硝])基金(?!\s*(?:\([I1V]+\)|配合物|中间体|催化剂|物种|纳米|簇))(?:项目|资助|编号|号)?/g,
  ];
  const coveredFundingSpans: Array<{ start: number; end: number }> = [];
  for (const re of fundingPatterns) {
    for (const m of normalizedText.matchAll(re)) {
      const token = m[0];
      const start = m.index ?? 0;
      const end = start + token.length;
      if (coveredFundingSpans.some((s) => start >= s.start && end <= s.end)) {
        continue;
      }
      coveredFundingSpans.push({ start, end });
      recordLeak("funding_grant", token, start);
    }
  }

  // 5. Self-identifying local user paths, institutional emails, or ORCID identifiers
  const idOrPathPatterns: readonly RegExp[] = [
    /[A-Za-z]:[\\/]Users[\\/][^\s\\/:*?"<>|]+/gi,
    /\/(?:Users|home)\/[^\s/]+/g,
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:edu|ac)(?:\.[A-Za-z]{2,3})?\b/gi,
    /\bORCID\s*[:=]?\s*\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/gi,
  ];
  for (const re of idOrPathPatterns) {
    for (const m of normalizedText.matchAll(re)) {
      recordLeak("identifier_or_path", m[0], m.index ?? 0);
    }
  }

  return matches;
}

function diagnoseCompoundFingerprint(
  fp: CompoundSpectralFingerprint,
  hrmsTolerancePpm: number,
): CompoundComplianceDiagnostic {
  // 1. NMR Completeness evaluation
  const h1ShiftCount = fp.h1Nmr?.shifts.length ?? 0;
  const hasH1Nmr = h1ShiftCount >= 1;
  const hasH1Frequency = Boolean(
    fp.h1Nmr &&
      typeof fp.h1Nmr.frequencyMhz === "number" &&
      Number.isFinite(fp.h1Nmr.frequencyMhz) &&
      fp.h1Nmr.frequencyMhz > 0,
  );
  const hasH1Solvent = Boolean(
    fp.h1Nmr &&
      typeof fp.h1Nmr.solvent === "string" &&
      fp.h1Nmr.solvent.trim().length > 0,
  );
  const hasH1Integration = Boolean(
    fp.h1Nmr &&
      (fp.h1Nmr.shifts.some(
        (s) =>
          typeof s.integrationH === "number" &&
          Number.isFinite(s.integrationH) &&
          s.integrationH > 0,
      ) ||
        /\([^()]*?\b\d+(?:\.\d+)?\s*H\b(?!\s*[-\s]?NMR\b)[^()]*?\)/i.test(
          fp.h1Nmr.rawText ?? "",
        )),
  );

  const c13ShiftCount = fp.c13Nmr?.shiftsPpm.length ?? 0;
  const hasC13Nmr = c13ShiftCount >= 1;

  const nmrIssues: string[] = [];
  if (!hasH1Nmr) {
    nmrIssues.push("缺少 ¹H NMR 化学位移表征");
  } else {
    if (!hasH1Frequency) {
      nmrIssues.push("¹H NMR 未注明核磁谱仪频率 (MHz)");
    }
    if (!hasH1Solvent) {
      nmrIssues.push("¹H NMR 未注明氘代溶剂 (如 CDCl3 / DMSO-d6)");
    }
    if (!hasH1Integration) {
      nmrIssues.push("¹H NMR 缺少质子积分氢数 (nH)");
    }
  }

  if (!hasC13Nmr) {
    nmrIssues.push("缺少 ¹³C NMR 谱学表征 (要求 ≥ 1 个 δC 位移)");
  }

  const nmrStatus: "pass" | "warning" | "fail" =
    !hasH1Nmr && !hasC13Nmr
      ? "fail"
      : nmrIssues.length > 0
        ? "warning"
        : "pass";

  // 2. HRMS 5-ppm Accuracy evaluation
  const calcMz =
    typeof fp.hrms?.calcMz === "number" && Number.isFinite(fp.hrms.calcMz)
      ? fp.hrms.calcMz
      : undefined;
  const foundMz =
    typeof fp.hrms?.foundMz === "number" && Number.isFinite(fp.hrms.foundMz)
      ? fp.hrms.foundMz
      : undefined;

  let resolvedPpmError: number | undefined;
  if (
    typeof fp.hrms?.ppmError === "number" &&
    Number.isFinite(fp.hrms.ppmError)
  ) {
    resolvedPpmError = roundTo(fp.hrms.ppmError, 2);
  } else if (
    calcMz !== undefined &&
    calcMz > 0 &&
    foundMz !== undefined
  ) {
    resolvedPpmError = roundTo(
      Math.abs(((foundMz - calcMz) / calcMz) * 1e6),
      2,
    );
  }

  const absPpmError =
    resolvedPpmError !== undefined
      ? roundTo(Math.abs(resolvedPpmError), 2)
      : undefined;

  let hrmsStatus: "pass" | "warning" | "fail";
  let hrmsIssue: string | undefined;
  if (!fp.hrms) {
    hrmsStatus = "warning";
    hrmsIssue = "缺少 HRMS 高分辨质谱精确质量数据";
  } else if (absPpmError === undefined) {
    hrmsStatus = "warning";
    hrmsIssue =
      "HRMS 缺少理论精确质量 (calcd) 或实测质量 (found)，无法核验 ppm 质量误差";
  } else if (absPpmError > hrmsTolerancePpm + 1e-9) {
    hrmsStatus = "fail";
    hrmsIssue = `HRMS 质量误差超标：calcd ${formatExactMass(calcMz)}, found ${formatExactMass(foundMz)}, ppmError = ${formatPpmValue(absPpmError)} ppm (> ${formatPpmValue(hrmsTolerancePpm)} ppm 限值)`;
  } else {
    hrmsStatus = "pass";
  }

  // 3. Chromatography purity & % ee completeness evaluation
  const hasExplicitChiralStructure =
    CHIRAL_NAME_RE.test(fp.compoundName) ||
    Boolean(fp.smiles && /@/.test(fp.smiles));
  const hasChiralChromContext =
    hasExplicitChiralStructure ||
    typeof fp.hplcRetention?.eePercent === "number" ||
    CHIRAL_CHROMATOGRAPHY_RE.test(fp.hplcRetention?.column ?? "") ||
    CHIRAL_CHROMATOGRAPHY_RE.test(fp.hplcRetention?.rawText ?? "");

  const isChiralOrChromatographed =
    hasExplicitChiralStructure || Boolean(fp.hplcRetention);

  const chromatographyIssues: string[] = [];
  let chromatographyStatus: "pass" | "warning" | "not_applicable" =
    "not_applicable";

  const retentionTimeMin =
    typeof fp.hplcRetention?.retentionTimeMin === "number" &&
    Number.isFinite(fp.hplcRetention.retentionTimeMin) &&
    fp.hplcRetention.retentionTimeMin > 0
      ? fp.hplcRetention.retentionTimeMin
      : undefined;
  const eePercent =
    typeof fp.hplcRetention?.eePercent === "number" &&
    Number.isFinite(fp.hplcRetention.eePercent)
      ? fp.hplcRetention.eePercent
      : undefined;
  const wavelengthNm =
    typeof fp.hplcRetention?.wavelengthNm === "number" &&
    Number.isFinite(fp.hplcRetention.wavelengthNm) &&
    fp.hplcRetention.wavelengthNm > 0
      ? fp.hplcRetention.wavelengthNm
      : undefined;

  if (fp.hplcRetention) {
    const rawHplc = fp.hplcRetention.rawText ?? "";
    const isGcMethod = /\bGC(?:-?(?:MS|FID|TCD))?\b/i.test(rawHplc);
    const hasEnantiomerRatioInRaw =
      /\b\d+(?:\.\d+)?\s*[:/]\s*\d+(?:\.\d+)?\s*e\.?r\.?\b/i.test(rawHplc);
    const hasColumnOrPhase = Boolean(
      fp.hplcRetention.column?.trim() || fp.hplcRetention.mobilePhase?.trim(),
    );

    if (retentionTimeMin === undefined) {
      chromatographyIssues.push("色谱记录缺少有效保留时间 tR (min)");
    }
    if (!isGcMethod && wavelengthNm === undefined) {
      chromatographyIssues.push("液相色谱缺少紫外检测器波长 UV λ (nm)");
    }
    if (
      hasChiralChromContext &&
      eePercent === undefined &&
      !hasEnantiomerRatioInRaw
    ) {
      chromatographyIssues.push("手性催化产物缺少对映体过量值 (% ee / e.r.)");
    }
    if (!hasColumnOrPhase) {
      chromatographyIssues.push("缺少色谱柱型号或流动相洗脱比例说明");
    }

    chromatographyStatus =
      chromatographyIssues.length > 0 ? "warning" : "pass";
  } else if (hasExplicitChiralStructure) {
    chromatographyIssues.push(
      "手性产物未提供手性 HPLC / GC 保留时间 (tR)、检测波长及 % ee 纯度表征",
    );
    chromatographyStatus = "warning";
  }

  return {
    fingerprintId: fp.id,
    compoundName: fp.compoundName,
    sourceRef: fp.sourceRef,
    paperTitle: fp.paperTitle,
    nmrStatus,
    hasH1Nmr,
    hasH1Frequency,
    hasH1Solvent,
    hasH1Integration,
    h1ShiftCount,
    hasC13Nmr,
    c13ShiftCount,
    nmrIssues,
    hrmsStatus,
    ...(calcMz !== undefined ? { calcMz } : {}),
    ...(foundMz !== undefined ? { foundMz } : {}),
    ...(resolvedPpmError !== undefined ? { ppmError: resolvedPpmError } : {}),
    ...(absPpmError !== undefined ? { absPpmError } : {}),
    hrmsTolerancePpm,
    ...(hrmsIssue ? { hrmsIssue } : {}),
    chromatographyStatus,
    isChiralOrChromatographed,
    ...(retentionTimeMin !== undefined ? { retentionTimeMin } : {}),
    ...(eePercent !== undefined ? { eePercent } : {}),
    ...(wavelengthNm !== undefined ? { wavelengthNm } : {}),
    chromatographyIssues,
  };
}

function formatStatusIcon(status: SiComplianceCheckStatus): string {
  switch (status) {
    case "pass":
      return "✅ PASS";
    case "warning":
      return "⚠️ WARNING";
    case "fail":
      return "🚫 FAIL";
    case "not_applicable":
      return "➖ N/A";
  }
}

function buildComplianceReportMarkdown(params: {
  readonly readinessScore: number;
  readonly verdict: SiComplianceVerdict;
  readonly verdictLabel: string;
  readonly hrmsMaxPpmTolerance: number;
  readonly doiCoveragePercent: number;
  readonly citedTotal: number;
  readonly checks: readonly SiComplianceCheckResult[];
  readonly compoundDiagnostics: readonly CompoundComplianceDiagnostic[];
  readonly failingHrmsCompounds: readonly FailingHrmsCompoundEntry[];
  readonly retractedCitations: readonly RetractedCitationBlockerEntry[];
  readonly doubleBlindLeaks: readonly DoubleBlindLeakMatch[];
}): string {
  const lines: string[] = [
    "# 投稿前 SI 谱学与参考文献合规自检报告",
    "",
    `> **适用期刊规范**：ACS (*JACS* / *Org. Lett.* / *ACS Catal.*) · RSC (*Chem. Sci.*) · Wiley (*Angew. Chem.*) · Nature Portfolio`,
    `> **综合就绪度评分**：**${params.readinessScore} / 100** · **结论**：**${params.verdictLabel}** (\`${params.verdict}\`)`,
    `> **核心指标**：表征化合物 **${params.compoundDiagnostics.length}** 个 · 引文核验 **${params.citedTotal}** 篇 (DOI 覆盖率 **${params.doiCoveragePercent}%** · 撤稿引文 **${params.retractedCitations.length}** 篇) · HRMS 容差阈值 **≤ ${formatPpmValue(params.hrmsMaxPpmTolerance)} ppm**`,
    "",
    "## 一、五维期刊合规门禁总览 (5-Gate Compliance Checklist)",
    "",
    "| 门禁编号 | 核验维度 | 期刊规范基准 | 状态 | 单项得分 | 核验摘要 |",
    "| :--- | :--- | :--- | :---: | :---: | :--- |",
  ];

  for (const check of params.checks) {
    const scoreCell =
      check.status === "not_applicable" ? "—" : `${check.scorePercent}%`;
    lines.push(
      `| \`${check.id}\` | ${check.label} | ${check.guidelineRef} | ${formatStatusIcon(check.status)} | ${scoreCell} | ${check.summary.replace(/\|/g, "\\|")} |`,
    );
  }

  if (params.compoundDiagnostics.length > 0) {
    lines.push(
      "",
      "## 二、逐化合物 SI 谱学表征明细 (NMR / HRMS ≤ 5.0 ppm / 色谱纯度)",
      "",
      "| 化合物 | 来源标记 | ¹H / ¹³C NMR 状态 | HRMS 理论值 (calcd) | HRMS 实测值 (found) | 质量偏差 (ppm) | 色谱 / % ee |",
      "| :--- | :--- | :--- | :---: | :---: | :---: | :--- |",
    );

    for (const diag of params.compoundDiagnostics) {
      const nmrCell =
        diag.nmrStatus === "pass"
          ? `✅ ¹H (${diag.h1ShiftCount} 峰) + ¹³C (${diag.c13ShiftCount} 峰)`
          : `${diag.nmrStatus === "fail" ? "🚫" : "⚠️"} ${diag.nmrIssues.join("；")}`;
      const ppmCell =
        diag.absPpmError !== undefined
          ? `${diag.hrmsStatus === "pass" ? "✅" : "🚫"} ${formatPpmValue(diag.absPpmError)} ppm`
          : "⚠️ 未核算";
      const chromCell =
        diag.chromatographyStatus === "not_applicable"
          ? "—"
          : diag.chromatographyStatus === "pass"
            ? `✅ tR ${diag.retentionTimeMin} min${diag.eePercent !== undefined ? ` (${diag.eePercent}% ee)` : ""}${diag.wavelengthNm !== undefined ? ` @ ${diag.wavelengthNm} nm` : ""}`
            : `⚠️ ${diag.chromatographyIssues.join("；")}`;

      lines.push(
        `| ${diag.compoundName.replace(/\|/g, "\\|")} | ${diag.sourceRef.replace(/\|/g, "\\|")} | ${nmrCell.replace(/\|/g, "\\|")} | ${formatExactMass(diag.calcMz)} | ${formatExactMass(diag.foundMz)} | ${ppmCell} | ${chromCell.replace(/\|/g, "\\|")} |`,
      );
    }
  }

  if (params.failingHrmsCompounds.length > 0) {
    lines.push(
      "",
      `## 三、HRMS 质量精度超限告警 (> ${formatPpmValue(params.hrmsMaxPpmTolerance)} ppm)`,
      "",
    );
    for (const fail of params.failingHrmsCompounds) {
      lines.push(
        `- 🚫 **${fail.compoundName}** (${fail.sourceRef})${fail.formula ? ` [${fail.formula}${fail.ionMode ? `, ${fail.ionMode}` : ""}]` : ""}：calcd **${formatExactMass(fail.calcd)}**, found **${formatExactMass(fail.found)}**, ppmError = **${formatPpmValue(fail.absPpmError)} ppm**（超出 ≤ ${formatPpmValue(fail.tolerancePpm)} ppm 规范上限，请重新校准内标复测 HRMS 或核查分子式加合离子态）。`,
      );
    }
  }

  if (params.retractedCitations.length > 0) {
    lines.push(
      "",
      "## 四、🔴 撤稿参考文献红线阻断清单 (Retracted References Alert)",
      "",
    );
    for (const ret of params.retractedCitations) {
      lines.push(
        `- 🚫 **[Ref #${ret.index + 1}]** 《${ret.title}》${ret.year ? ` (${ret.year})` : ""}${ret.doi ? ` · DOI: \`${ret.doi}\`` : ""} — **该文献已被正式撤稿 (Retracted)，投稿前必须从正文中移除并替换为可靠原始证据！**`,
      );
    }
  }

  if (params.doubleBlindLeaks.length > 0) {
    lines.push(
      "",
      "## 五、双盲审稿潜在身份泄露扫描命中项 (Double-Blind Anonymity Leaks)",
      "",
    );
    for (const leak of params.doubleBlindLeaks) {
      lines.push(
        `- 🚫 **[片段 #${leak.snippetIndex + 1} · ${leak.category}]** 检出敏感标识 \`${leak.matchedToken}\` — 上下文：「${leak.excerpt}」`,
      );
    }
  }

  const actionableChecks = params.checks.filter(
    (c) => (c.status === "fail" || c.status === "warning") && c.remediation,
  );
  if (actionableChecks.length > 0) {
    lines.push("", "## 六、投稿前整改行动建议", "");
    for (const check of actionableChecks) {
      lines.push(`- **${check.label}**：${check.remediation}`);
    }
  }

  return lines.join("\n");
}

/**
 * Deterministically audits SI compound characterization fingerprints, cited
 * bibliography records, and optional manuscript prose snippets against 5
 * concrete ACS / RSC / Wiley / Nature Portfolio pre-submission compliance gates.
 */
export function auditPreSubmissionSiCompliance(
  input: PreSubmissionSiComplianceInput,
): PreSubmissionSiComplianceReport {
  const hrmsMaxPpmTolerance =
    typeof input.hrmsMaxPpmTolerance === "number" &&
    Number.isFinite(input.hrmsMaxPpmTolerance) &&
    input.hrmsMaxPpmTolerance > 0
      ? roundTo(input.hrmsMaxPpmTolerance, 2)
      : DEFAULT_HRMS_MAX_PPM_TOLERANCE;

  const fingerprints = input.fingerprints ?? [];
  const citedPapers = input.citedPapers ?? [];
  const rawSnippets = (input.manuscriptSnippets ?? []).filter(
    (s) => typeof s === "string" && s.trim().length > 0,
  );
  const normalizedBlindTerms = parseBlindReviewTerms(
    (input.checkDoubleBlindTerms ?? []).join("\n"),
  );

  const compoundDiagnostics = fingerprints.map((fp) =>
    diagnoseCompoundFingerprint(fp, hrmsMaxPpmTolerance),
  );

  // -------------------------------------------------------------------------
  // Gate 1: nmr_completeness
  // -------------------------------------------------------------------------
  let nmrCheck: SiComplianceCheckResult;
  if (compoundDiagnostics.length === 0) {
    nmrCheck = {
      id: "nmr_completeness",
      label: "¹H / ¹³C NMR 谱学表征完整性",
      guidelineRef: "ACS / RSC / Wiley 新化合物双核磁表征规范",
      status: "not_applicable",
      scorePercent: 100,
      summary: "当前尚未载入 SI 化合物谱学指纹。",
      findings: [],
    };
  } else {
    const nmrFindings: string[] = [];
    let nmrPointSum = 0;
    let hasNmrFail = false;
    let hasNmrWarn = false;

    for (const diag of compoundDiagnostics) {
      if (diag.nmrStatus === "pass") {
        nmrPointSum += 1;
      } else if (diag.nmrStatus === "warning") {
        hasNmrWarn = true;
        nmrPointSum += 0.55;
        nmrFindings.push(
          `${diag.compoundName} (${diag.sourceRef})：${diag.nmrIssues.join("；")}`,
        );
      } else {
        hasNmrFail = true;
        nmrFindings.push(
          `${diag.compoundName} (${diag.sourceRef})：未检出任何 ¹H NMR 与 ¹³C NMR 位移数据`,
        );
      }
    }

    const nmrStatus: SiComplianceCheckStatus = hasNmrFail
      ? "fail"
      : hasNmrWarn
        ? "warning"
        : "pass";
    const rawPct = Math.round((nmrPointSum / compoundDiagnostics.length) * 100);
    const scorePercent =
      nmrStatus === "pass"
        ? 100
        : nmrStatus === "warning"
          ? Math.min(88, Math.max(45, rawPct))
          : Math.min(35, rawPct);

    const passedCount = compoundDiagnostics.filter(
      (d) => d.nmrStatus === "pass",
    ).length;

    nmrCheck = {
      id: "nmr_completeness",
      label: "¹H / ¹³C NMR 谱学表征完整性",
      guidelineRef: "ACS / RSC / Wiley 新化合物双核磁表征规范",
      status: nmrStatus,
      scorePercent,
      summary:
        nmrStatus === "pass"
          ? `全部 ${compoundDiagnostics.length} 个化合物均具备完整 ¹H NMR（含谱仪频率、氘代溶剂、积分）与 ¹³C NMR 表征。`
          : `${passedCount} / ${compoundDiagnostics.length} 个化合物核磁表征完整；检出 ${nmrFindings.length} 项缺失要素。`,
      findings: nmrFindings,
      ...(nmrStatus !== "pass"
        ? {
            remediation:
              "请为每个表征产物补齐 ¹H NMR（注明 MHz 频率、氘代溶剂与各峰 nH 积分）及 ¹³C{¹H} NMR 化学位移列表。",
          }
        : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Gate 2: hrms_5ppm_accuracy
  // -------------------------------------------------------------------------
  const failingHrmsCompounds: FailingHrmsCompoundEntry[] = [];
  let hrmsCheck: SiComplianceCheckResult;

  if (compoundDiagnostics.length === 0) {
    hrmsCheck = {
      id: "hrms_5ppm_accuracy",
      label: `HRMS 高分辨质谱质量精度 (≤ ${formatPpmValue(hrmsMaxPpmTolerance)} ppm)`,
      guidelineRef: `JACS / Angew. Chem. / Org. Lett. ≤ ${formatPpmValue(hrmsMaxPpmTolerance)} ppm 红线`,
      status: "not_applicable",
      scorePercent: 100,
      summary: "当前尚未载入 SI 化合物 HRMS 数据。",
      findings: [],
    };
  } else {
    const hrmsFindings: string[] = [];
    let hrmsPointSum = 0;
    let hasHrmsFail = false;
    let hasHrmsWarn = false;

    compoundDiagnostics.forEach((diag, idx) => {
      const fp = fingerprints[idx]!;
      if (diag.hrmsStatus === "pass") {
        hrmsPointSum += 1;
      } else if (diag.hrmsStatus === "warning") {
        hasHrmsWarn = true;
        hrmsPointSum += 0.5;
        hrmsFindings.push(
          `${diag.compoundName} (${diag.sourceRef})：${diag.hrmsIssue ?? "缺少完整 HRMS 数据"}`,
        );
      } else {
        hasHrmsFail = true;
        const absErr = diag.absPpmError ?? 0;
        failingHrmsCompounds.push({
          fingerprintId: diag.fingerprintId,
          compoundName: diag.compoundName,
          sourceRef: diag.sourceRef,
          ...(fp.hrms?.formula ? { formula: fp.hrms.formula } : {}),
          ...(fp.hrms?.ionMode ? { ionMode: fp.hrms.ionMode } : {}),
          ...(diag.calcMz !== undefined ? { calcd: diag.calcMz } : {}),
          ...(diag.foundMz !== undefined ? { found: diag.foundMz } : {}),
          ppmError: diag.ppmError ?? absErr,
          absPpmError: absErr,
          tolerancePpm: hrmsMaxPpmTolerance,
        });
        hrmsFindings.push(
          `${diag.compoundName} (${diag.sourceRef})：calcd ${formatExactMass(diag.calcMz)}, found ${formatExactMass(diag.foundMz)}, ppmError = ${formatPpmValue(absErr)} ppm (> ${formatPpmValue(hrmsMaxPpmTolerance)} ppm)`,
        );
      }
    });

    const hrmsStatus: SiComplianceCheckStatus = hasHrmsFail
      ? "fail"
      : hasHrmsWarn
        ? "warning"
        : "pass";
    const rawPct = Math.round((hrmsPointSum / compoundDiagnostics.length) * 100);
    const scorePercent =
      hrmsStatus === "pass"
        ? 100
        : hrmsStatus === "warning"
          ? Math.min(85, Math.max(45, rawPct))
          : Math.min(35, rawPct);

    const passedCount = compoundDiagnostics.filter(
      (d) => d.hrmsStatus === "pass",
    ).length;

    hrmsCheck = {
      id: "hrms_5ppm_accuracy",
      label: `HRMS 高分辨质谱质量精度 (≤ ${formatPpmValue(hrmsMaxPpmTolerance)} ppm)`,
      guidelineRef: `JACS / Angew. Chem. / Org. Lett. ≤ ${formatPpmValue(hrmsMaxPpmTolerance)} ppm 红线`,
      status: hrmsStatus,
      scorePercent,
      summary:
        hrmsStatus === "pass"
          ? `全部 ${compoundDiagnostics.length} 个化合物 HRMS 实测与理论精确质量误差均控制在 ≤ ${formatPpmValue(hrmsMaxPpmTolerance)} ppm 内。`
          : hasHrmsFail
            ? `检出 ${failingHrmsCompounds.length} 个化合物 HRMS 质量误差超出 ${formatPpmValue(hrmsMaxPpmTolerance)} ppm 期刊上限（通过 ${passedCount} / ${compoundDiagnostics.length}）。`
            : `${passedCount} / ${compoundDiagnostics.length} 个化合物已核验 HRMS 精度，部分条目缺少 calcd/found 精确质量。`,
      findings: hrmsFindings,
      ...(hrmsStatus !== "pass"
        ? {
            remediation: `请核对分子式与加合离子态（如 [M + H]+ vs [M + Na]+）单同位素精确质量，或使用内标重新采集高分辨质谱确保 |ppmError| ≤ ${formatPpmValue(hrmsMaxPpmTolerance)} ppm。`,
          }
        : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Gate 3: zero_retracted_citations
  // -------------------------------------------------------------------------
  const retractedCitations: RetractedCitationBlockerEntry[] = [];
  const missingDoiTitles: string[] = [];
  const editorialAlertTitles: string[] = [];
  let validDoiCount = 0;

  citedPapers.forEach((paper, index) => {
    const normalizedDoi = normalizeDoiIdentifier(paper.doi);
    if (normalizedDoi) {
      validDoiCount += 1;
    } else {
      missingDoiTitles.push(`[Ref #${index + 1}] 《${paper.title}》`);
    }

    if (paper.isRetracted === true) {
      retractedCitations.push({
        index,
        title: paper.title,
        ...(normalizedDoi
          ? { doi: normalizedDoi }
          : paper.doi?.trim()
            ? { doi: paper.doi.trim() }
            : {}),
        ...(paper.year !== undefined ? { year: paper.year } : {}),
      });
    } else if ((paper.editorialAlertCount ?? 0) > 0) {
      editorialAlertTitles.push(
        `[Ref #${index + 1}] 《${paper.title}》 (${paper.editorialAlertCount} 条勘误/关注声明)`,
      );
    }
  });

  const doiCoveragePercent =
    citedPapers.length > 0
      ? roundTo((validDoiCount / citedPapers.length) * 100, 1)
      : 0;

  let citationCheck: SiComplianceCheckResult;
  if (citedPapers.length === 0) {
    citationCheck = {
      id: "zero_retracted_citations",
      label: "零撤稿引文红线与 DOI 覆盖率核验",
      guidelineRef: "Crossref / Retraction Watch 投稿引文零撤稿要求",
      status: "not_applicable",
      scorePercent: 100,
      summary: "当前尚未导入待核验参考文献列表。",
      findings: [],
    };
  } else if (retractedCitations.length > 0) {
    const findings = [
      ...retractedCitations.map(
        (r) =>
          `🔴 已撤稿文献阻断 [Ref #${r.index + 1}]：《${r.title}》${r.doi ? ` (DOI: ${r.doi})` : ""}`,
      ),
      ...missingDoiTitles.map((t) => `缺少有效 DOI：${t}`),
      ...editorialAlertTitles.map((t) => `编辑部声明提醒：${t}`),
    ];
    citationCheck = {
      id: "zero_retracted_citations",
      label: "零撤稿引文红线与 DOI 覆盖率核验",
      guidelineRef: "Crossref / Retraction Watch 投稿引文零撤稿要求",
      status: "fail",
      scorePercent: 0,
      summary: `🔴 红线警报：参考文献中存在 ${retractedCitations.length} 篇已撤稿论文 (Retracted)！当前 DOI 覆盖率 ${doiCoveragePercent}% (${validDoiCount}/${citedPapers.length})。`,
      findings,
      remediation:
        "必须立即从正文与参考文献列表中剔除所有已撤稿文献，并核查相关论点是否依赖被撤稿结论；同时补齐缺失 DOI。",
    };
  } else if (missingDoiTitles.length > 0 || editorialAlertTitles.length > 0) {
    const findings = [
      ...missingDoiTitles.map((t) => `缺少标准 DOI 标识符：${t}`),
      ...editorialAlertTitles.map((t) => `存在勘误或编辑部关注：${t}`),
    ];
    const scorePercent = Math.min(
      88,
      Math.max(50, Math.round(doiCoveragePercent * 0.9)),
    );
    citationCheck = {
      id: "zero_retracted_citations",
      label: "零撤稿引文红线与 DOI 覆盖率核验",
      guidelineRef: "Crossref / Retraction Watch 投稿引文零撤稿要求",
      status: "warning",
      scorePercent,
      summary: `0 篇撤稿文献；DOI 覆盖率 ${doiCoveragePercent}% (${validDoiCount}/${citedPapers.length})，另有 ${missingDoiTitles.length} 篇缺省 DOI、${editorialAlertTitles.length} 篇含勘误提醒。`,
      findings,
      remediation:
        "建议通过 Crossref / OpenAlex 补齐所有期刊引文的标准 DOI 链接，并确认勘误文献不影响所引实验数据。",
    };
  } else {
    citationCheck = {
      id: "zero_retracted_citations",
      label: "零撤稿引文红线与 DOI 覆盖率核验",
      guidelineRef: "Crossref / Retraction Watch 投稿引文零撤稿要求",
      status: "pass",
      scorePercent: 100,
      summary: `全部 ${citedPapers.length} 篇参考文献均通过零撤稿核验，DOI 覆盖率 100%。`,
      findings: [],
    };
  }

  // -------------------------------------------------------------------------
  // Gate 4: chromatography_purity_ee
  // -------------------------------------------------------------------------
  const applicableChromCompounds = compoundDiagnostics.filter(
    (d) => d.chromatographyStatus !== "not_applicable",
  );
  let chromatographyCheck: SiComplianceCheckResult;

  if (applicableChromCompounds.length === 0) {
    chromatographyCheck = {
      id: "chromatography_purity_ee",
      label: "手性/催化产物色谱保留时间与 % ee 完整性",
      guidelineRef: "不对称催化 / 色谱纯度 SI 报告准则 (tR · % ee · UV λ)",
      status: "not_applicable",
      scorePercent: 100,
      summary: "当前表征列表中未检出手性产物或 HPLC/GC 色谱条目。",
      findings: [],
    };
  } else {
    const chromFindings: string[] = [];
    let chromPassed = 0;
    for (const diag of applicableChromCompounds) {
      if (diag.chromatographyStatus === "pass") {
        chromPassed += 1;
      } else {
        chromFindings.push(
          `${diag.compoundName} (${diag.sourceRef})：${diag.chromatographyIssues.join("；")}`,
        );
      }
    }

    const chromStatus: SiComplianceCheckStatus =
      chromFindings.length > 0 ? "warning" : "pass";
    const rawPct = Math.round(
      (chromPassed / applicableChromCompounds.length) * 100,
    );
    const scorePercent =
      chromStatus === "pass" ? 100 : Math.min(85, Math.max(50, rawPct));

    chromatographyCheck = {
      id: "chromatography_purity_ee",
      label: "手性/催化产物色谱保留时间与 % ee 完整性",
      guidelineRef: "不对称催化 / 色谱纯度 SI 报告准则 (tR · % ee · UV λ)",
      status: chromStatus,
      scorePercent,
      summary:
        chromStatus === "pass"
          ? `全部 ${applicableChromCompounds.length} 个色谱/手性产物均完整记录保留时间 tR、检测波长及 % ee。`
          : `${chromPassed} / ${applicableChromCompounds.length} 个色谱/手性产物记录完整；检出 ${chromFindings.length} 项待补全色谱参数。`,
      findings: chromFindings,
      ...(chromStatus !== "pass"
        ? {
            remediation:
              "请在 SI 中注明手性色谱柱型号、流动相比例、UV 检测波长 (nm)、主/次对映体保留时间 tR (min) 与 % ee 值（并附外消旋体对照谱图）。",
          }
        : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Gate 5: double_blind_anonymity
  // -------------------------------------------------------------------------
  const doubleBlindLeaks: DoubleBlindLeakMatch[] = [];
  rawSnippets.forEach((snippet, idx) => {
    const snippetLeaks = scanSnippetForDoubleBlindLeaks(
      snippet,
      idx,
      normalizedBlindTerms,
    );
    for (const leak of snippetLeaks) {
      doubleBlindLeaks.push(leak);
    }
  });

  let anonymityCheck: SiComplianceCheckResult;
  if (rawSnippets.length === 0) {
    anonymityCheck = {
      id: "double_blind_anonymity",
      label: "双盲审稿匿名脱敏扫描",
      guidelineRef: "Nature Portfolio / 双盲同行评审零自指署名规范",
      status: "not_applicable",
      scorePercent: 100,
      summary: "未提供稿件正文/致谢文本片段进行双盲脱敏扫描。",
      findings: [],
    };
  } else if (doubleBlindLeaks.length > 0) {
    const findings = doubleBlindLeaks.map(
      (leak) =>
        `[片段 #${leak.snippetIndex + 1}] 检出敏感词「${leak.matchedToken}」(${leak.category})：${leak.excerpt}`,
    );
    anonymityCheck = {
      id: "double_blind_anonymity",
      label: "双盲审稿匿名脱敏扫描",
      guidelineRef: "Nature Portfolio / 双盲同行评审零自指署名规范",
      status: "fail",
      scorePercent: Math.max(0, 40 - doubleBlindLeaks.length * 15),
      summary: `在 ${rawSnippets.length} 段稿件文本中检出 ${doubleBlindLeaks.length} 处高校/研究所、基金编号或课题组身份泄露风险！`,
      findings,
      remediation:
        "双盲投稿版本中请将高校/研究所名称、国家自然科学基金/Grant No. 致谢、课题组自称及作者姓名移至单独的 Title Page 文件，正文中用 [Blinded for Review] 替代。",
    };
  } else {
    anonymityCheck = {
      id: "double_blind_anonymity",
      label: "双盲审稿匿名脱敏扫描",
      guidelineRef: "Nature Portfolio / 双盲同行评审零自指署名规范",
      status: "pass",
      scorePercent: 100,
      summary: `已扫描 ${rawSnippets.length} 段稿件片段（含 ${normalizedBlindTerms.length} 个自定义敏感词与机构/基金规则），未发现身份泄露。`,
      findings: [],
    };
  }

  const checks: readonly SiComplianceCheckResult[] = [
    nmrCheck,
    hrmsCheck,
    citationCheck,
    chromatographyCheck,
    anonymityCheck,
  ];

  // -------------------------------------------------------------------------
  // Aggregate Readiness Score (0..100) & Overall Verdict
  // -------------------------------------------------------------------------
  const applicableChecks = checks.filter((c) => c.status !== "not_applicable");
  const hasAnyFail = applicableChecks.some((c) => c.status === "fail");
  const hasAnyWarning = applicableChecks.some((c) => c.status === "warning");

  let verdict: SiComplianceVerdict;
  let readinessScore: number;

  if (applicableChecks.length === 0) {
    verdict = "minor_revisions_needed";
    readinessScore = 0;
  } else {
    let weightedSum = 0;
    let totalWeight = 0;
    for (const check of applicableChecks) {
      const weight = GATE_WEIGHTS[check.id];
      weightedSum += weight * check.scorePercent;
      totalWeight += weight;
    }
    const rawScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;

    if (hasAnyFail) {
      verdict = "critical_blockers";
      const blockerCap = retractedCitations.length > 0 ? 55 : 68;
      readinessScore = Math.max(0, Math.min(blockerCap, rawScore));
    } else if (hasAnyWarning) {
      verdict = "minor_revisions_needed";
      readinessScore = Math.max(40, Math.min(94, rawScore));
    } else {
      verdict = "ready_to_submit";
      readinessScore = 100;
    }
  }

  const verdictLabel = VERDICT_LABELS[verdict];

  const complianceReportMarkdown = buildComplianceReportMarkdown({
    readinessScore,
    verdict,
    verdictLabel,
    hrmsMaxPpmTolerance,
    doiCoveragePercent,
    citedTotal: citedPapers.length,
    checks,
    compoundDiagnostics,
    failingHrmsCompounds,
    retractedCitations,
    doubleBlindLeaks,
  });

  return {
    readinessScore,
    verdict,
    verdictLabel,
    hrmsMaxPpmTolerance,
    doiCoveragePercent,
    retractedCitationCount: retractedCitations.length,
    missingDoiCount: missingDoiTitles.length,
    doubleBlindLeakCount: doubleBlindLeaks.length,
    checks,
    compoundDiagnostics,
    failingHrmsCompounds,
    retractedCitations,
    doubleBlindLeaks,
    complianceReportMarkdown,
  };
}
