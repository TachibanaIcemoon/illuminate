import type { ReactNode } from "react";
import { tokenizeScientificRichText } from "../../shared/literature/chemicalFormulaTypography";
import {
  CITATION_STYLE_LABELS,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import type {
  PublicAcademicSourceID,
  PublicEditorialAlert,
  PublicLookupPaperItem,
  PublicPaperLookupResponse,
  PublicSourceTraceEntry,
  PublicVenueMetrics,
} from "../../shared/literature/publicLookupTypes";
import type { PaperPassageSourceKind } from "./paperLookupEngine";

export type PaperLookupTabID =
  | "web-lookup"
  | "lookup"
  | "matrix"
  | "citations";

export type WebLookupSortMode = "relevance" | "citations" | "year" | "oa";

export type SourceTraceLiveStatus =
  | PublicSourceTraceEntry["status"]
  | "idle"
  | "pending";

export interface SourceTraceSummaryItem {
  readonly id: PublicAcademicSourceID;
  readonly label: string;
  readonly shortLabel: string;
  readonly endpoint: string;
  readonly requiresApiKey: false;
  readonly isEnabled: boolean;
  readonly callCount: number;
  readonly totalHits: number;
  readonly maxDurationMs: number;
  readonly status: SourceTraceLiveStatus;
}

export interface ProgressiveLookupProgressSnapshot {
  readonly response: PublicPaperLookupResponse;
  readonly completedSources: readonly PublicAcademicSourceID[];
  readonly pendingSources: readonly PublicAcademicSourceID[];
  readonly completedCount: number;
  readonly totalSources: number;
  readonly isComplete: boolean;
  readonly firstPaintMs?: number;
}

export interface InlineCitationPolishOptions {
  readonly autoUpgradePreprints: boolean;
  readonly useIso4Abbrev: boolean;
  readonly cleanLatexAndFormulas: boolean;
}

export interface InlineCitationPolishResult {
  readonly formattedText: string;
  readonly perRowCitations: readonly string[];
  readonly upgradedPreprintsCount: number;
  readonly iso4NormalizedCount: number;
  readonly latexCleanedCount: number;
  readonly summaryBadgeText: string;
}

export const DEFAULT_INLINE_CITATION_POLISH_OPTIONS: InlineCitationPolishOptions =
  {
    autoUpgradePreprints: true,
    useIso4Abbrev: false,
    cleanLatexAndFormulas: true,
  };

export const PUBLIC_WEB_EXAMPLE_TOPICS: ReadonlyArray<{
  readonly label: string;
  readonly query: string;
}> = [
  {
    label: "HMF 选择性氧化 → DFF 催化剂与机理",
    query: "查阅 HMF 选择性氧化制备 DFF 的催化剂体系与反应机理最新进展",
  },
  {
    label: "二苯甲酮光催化还原 ketyl radical",
    query:
      "benzophenone photocatalytic reduction ketyl radical mechanism quantum yield",
  },
  {
    label: "有机合成多目标贝叶斯优化",
    query:
      "multi-objective Bayesian optimization reaction condition screening organic synthesis",
  },
  {
    label: "固态电解质界面传输机器学习势",
    query:
      "machine learning interatomic potential solid-state electrolyte Li-ion transport",
  },
];

export const QUICK_ACADEMIC_CHIPS: ReadonlyArray<{
  readonly label: string;
  readonly query: string;
}> = [
  { label: "产率 / Yield", query: "产率|收率|yield" },
  { label: "实验条件 / Experimental", query: "°C|℃|experimental|mol%|equiv" },
  {
    label: "机理 / Mechanism",
    query: "机理|自由基|过渡态|mechanism|radical|intermediate",
  },
  {
    label: "催化剂 / Catalyst",
    query: "催化剂|配体|catalyst|ligand|photocatalyst",
  },
  {
    label: "局限 / Limitation",
    query: "局限|挑战|副反应|limitation|drawback|challenge",
  },
];

export const CITATION_STYLES: readonly CitationStyle[] = [
  "gbt7714",
  "acs",
  "apa",
  "bibtex",
  "ris",
  "csljson",
];

export { CITATION_STYLE_LABELS };

export const SOURCE_KIND_LABELS: Readonly<
  Record<PaperPassageSourceKind, string>
> = {
  "pdf-page": "PDF 原文",
  analysis: "AI 导读与概念",
  notes: "研究笔记",
  "literature-record": "Literature 题录",
};

export const TRACE_STATUS_LABELS: Readonly<
  Record<PublicSourceTraceEntry["status"], string>
> = {
  ok: "正常",
  rate_limited: "限流降级",
  timeout: "超时跳过",
  error: "连接受限",
};

export function buildSafeExternalPaperUrl(
  item: Pick<PublicLookupPaperItem, "doi" | "url">,
): string | undefined {
  if (item.doi?.trim()) {
    const clean = item.doi
      .trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .trim();
    if (clean) {
      return `https://doi.org/${encodeURI(clean)}`;
    }
  }
  if (item.url && /^https:\/\/[^\s]+$/i.test(item.url.trim())) {
    return item.url.trim();
  }
  return undefined;
}

export function renderKeywordHighlightedText(
  text: string,
  keywords: readonly string[],
): ReactNode {
  if (!text || keywords.length === 0) return text;
  const escaped = keywords
    .map((k) => k.trim())
    .filter((k) => k.length >= 2)
    .slice(0, 10)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (escaped.length === 0) return text;

  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;
  const lowerSet = new Set(keywords.map((k) => k.trim().toLowerCase()));

  return parts.map((part, idx) =>
    lowerSet.has(part.toLowerCase()) ? (
      <mark key={idx} className="paper-lookup-hit-mark">
        {renderScientificTokens(part, `m-${idx}`)}
      </mark>
    ) : (
      <span key={idx}>{renderScientificTokens(part, `t-${idx}`)}</span>
    ),
  );
}

function renderScientificTokens(text: string, keyPrefix: string): ReactNode {
  if (!text) return text;
  const tokens = tokenizeScientificRichText(text);
  if (tokens.length === 1 && tokens[0]?.kind === "text") {
    return tokens[0].value;
  }
  return tokens.map((tok, i) =>
    tok.kind === "sub" ? (
      <sub key={`${keyPrefix}-sub-${i}`}>{tok.value}</sub>
    ) : tok.kind === "sup" ? (
      <sup key={`${keyPrefix}-sup-${i}`}>{tok.value}</sup>
    ) : (
      <span key={`${keyPrefix}-txt-${i}`}>{tok.value}</span>
    ),
  );
}

export function renderScientificText(
  text: string,
  keywords?: readonly string[],
): ReactNode {
  if (!text) return text;
  if (keywords && keywords.length > 0) {
    return renderKeywordHighlightedText(text, keywords);
  }
  return renderScientificTokens(text, "sci");
}

export function EditorialAlertBadge({
  isRetracted,
  editorialAlerts,
}: {
  readonly isRetracted?: boolean;
  readonly editorialAlerts?: readonly PublicEditorialAlert[];
}): ReactNode {
  const retracted =
    Boolean(isRetracted) ||
    Boolean(
      editorialAlerts?.some(
        (a) => a.kind === "retracted" || a.kind === "withdrawn",
      ),
    );
  if (retracted) {
    const tip =
      editorialAlerts?.map((a) => a.label).join("；") ||
      "官方公开文献库标记该论文已被撤稿";
    return (
      <span
        data-testid="paper-editorial-alert"
        className="paper-lookup-badge paper-lookup-badge--retracted"
        title={tip}
      >
        ⚠️ 已撤稿
      </span>
    );
  }
  if (editorialAlerts && editorialAlerts.length > 0) {
    const tip = editorialAlerts.map((a) => a.label).join("；");
    return (
      <span
        data-testid="paper-editorial-alert"
        className="paper-lookup-badge paper-lookup-badge--erratum"
        title={tip}
      >
        含勘误/关注声明
      </span>
    );
  }
  return null;
}

export function VenueMetricsBadge({
  venueMetrics,
}: {
  readonly venueMetrics?: PublicVenueMetrics;
}): ReactNode {
  if (!venueMetrics) return null;
  const parts: string[] = [];
  if (typeof venueMetrics.twoYearMeanCitedness === "number") {
    parts.push(`2yr 篇均被引 ${venueMetrics.twoYearMeanCitedness.toFixed(2)}`);
  }
  if (typeof venueMetrics.hIndex === "number") {
    parts.push(`h-index ${venueMetrics.hIndex}`);
  }
  parts.push("OpenAlex 公开统计（非 JIF）");
  return (
    <span
      className="paper-lookup-badge paper-lookup-badge--venue"
      title={venueMetrics.sourceLabel}
    >
      {parts.join(" · ")}
    </span>
  );
}

export function normalizeLookupSyncDoi(doi?: string): string {
  if (!doi) return "";
  return doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/, "")
    .trim();
}

export function normalizeLookupSyncTitle(title?: string): string {
  if (!title) return "";
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function formatVenueMetricNote(
  venueMetrics?: PublicVenueMetrics,
): string | undefined {
  if (!venueMetrics) return undefined;
  const parts: string[] = [];
  if (venueMetrics.displayName) {
    parts.push(venueMetrics.displayName);
  }
  if (typeof venueMetrics.twoYearMeanCitedness === "number") {
    parts.push(`2yr 篇均被引 ${venueMetrics.twoYearMeanCitedness.toFixed(2)}`);
  }
  if (typeof venueMetrics.hIndex === "number") {
    parts.push(`h-index ${venueMetrics.hIndex}`);
  }
  if (parts.length === 0) return undefined;
  return `${parts.join(" · ")}（${venueMetrics.sourceLabel}）`;
}
