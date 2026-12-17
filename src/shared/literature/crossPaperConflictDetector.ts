import type {
  ExtractedReactionConditionRow,
  PublicEditorialAlert,
  PublicLookupPaperItem,
} from "./publicLookupTypes.js";

// ============================================================================
// Public Contracts
// ============================================================================

export interface CrossPaperEvidenceInput {
  readonly sourceRef: string;
  readonly title: string;
  readonly doi?: string;
  readonly year?: number;
  readonly text: string;
  readonly isRetracted?: boolean;
}

export interface CrossPaperConflictOptions {
  /**
   * Minimum absolute Iglewicz-Hoaglin modified z-score (`0.6745 * |x - median| / MAD`)
   * required to flag a quantitative condition row as a statistical outlier.
   * Defaults to `3.0`.
   */
  readonly robustZThreshold?: number;
  /**
   * Minimum absolute deviation from the group median yield (in percentage points, `0..100`)
   * required so tight inter-lab reproducibility clusters (e.g. `88.0–91.0%`) are never
   * false-flagged. Defaults to `15`.
   */
  readonly minYieldAbsDeviationPercent?: number;
  /**
   * Minimum absolute deviation from the group median temperature (in `°C`)
   * required to flag a temperature regime anomaly. Defaults to `25`.
   */
  readonly minTemperatureAbsDeviationC?: number;
}

export interface CrossPaperConflictCallInput {
  readonly papers: readonly CrossPaperEvidenceInput[];
  readonly conditions?: readonly ExtractedReactionConditionRow[];
  readonly options?: CrossPaperConflictOptions;
}

export type MechanisticConflictDimensionId =
  | "reactive_oxygen_species"
  | "rate_determining_step"
  | "solvent_role"
  | "retraction_contamination";

export type DimensionConsensusClassification =
  | "consensus"
  | "contested"
  | "single_report";

export interface MechanisticEvidenceCitation {
  readonly sourceRef: string;
  readonly bracketedRef: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly year?: number;
  readonly isRetracted: boolean;
  readonly matchedTerm: string;
  readonly evidenceSnippet: string;
}

export interface MechanisticStanceClaimGroup {
  readonly stanceId: string;
  readonly stanceLabel: string;
  readonly supportingRefs: readonly string[];
  readonly retractedRefs: readonly string[];
  readonly solelyBackedByRetracted: boolean;
  readonly citations: readonly MechanisticEvidenceCitation[];
}

export interface ExcludedMechanisticMention {
  readonly stanceId: string;
  readonly stanceLabel: string;
  readonly sourceRef: string;
  readonly bracketedRef: string;
  readonly evidenceSnippet: string;
}

export interface MechanisticDimensionReport {
  readonly dimension: MechanisticConflictDimensionId;
  readonly dimensionLabel: string;
  readonly classification: DimensionConsensusClassification;
  readonly totalMentioningPapers: number;
  readonly stances: readonly MechanisticStanceClaimGroup[];
  readonly excludedMentions: readonly ExcludedMechanisticMention[];
  readonly taintedByRetraction: boolean;
  readonly retractedRefs: readonly string[];
  readonly summary: string;
}

export interface RobustDistributionStats {
  readonly count: number;
  readonly distinctPaperCount: number;
  readonly min: number;
  readonly max: number;
  readonly median: number;
  readonly q1: number;
  readonly q3: number;
  readonly iqr: number;
  readonly mad: number;
  readonly tukeyLowerFence: number;
  readonly tukeyUpperFence: number;
}

export type QuantitativeOutlierMetric = "yield_percent" | "temperature_c";

export type QuantitativeOutlierDirection = "high" | "low";

export interface QuantitativeConditionOutlier {
  readonly groupKey: string;
  readonly groupLabel: string;
  readonly metric: QuantitativeOutlierMetric;
  readonly direction: QuantitativeOutlierDirection;
  readonly sourceRef: string;
  readonly bracketedRef: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly isRetracted: boolean;
  readonly value: number;
  readonly unit: "%" | "°C";
  readonly groupMedian: number;
  readonly peerMedian: number;
  readonly q1: number;
  readonly q3: number;
  readonly iqr: number;
  readonly mad: number;
  readonly deviationFromMedian: number;
  readonly robustZScore: number;
  readonly exceedsTukeyFence: boolean;
  /**
   * True when the same condition row simultaneously exhibits an outlier in both
   * yield and temperature (e.g., claiming `98%` at `25 °C` when peers report
   * `45–62%` at `100–120 °C`, or vice versa).
   */
  readonly coupledYieldTemperatureAnomaly: boolean;
  readonly peerRefs: readonly string[];
  readonly peerRangeText: string;
  readonly evidenceSnippet: string;
  readonly summary: string;
}

export interface QuantitativeConditionGroupAnalysis {
  readonly groupKey: string;
  readonly groupLabel: string;
  readonly rowCount: number;
  readonly distinctPaperCount: number;
  readonly yieldStats?: RobustDistributionStats;
  readonly temperatureStats?: RobustDistributionStats;
  readonly outliers: readonly QuantitativeConditionOutlier[];
}

export interface RetractionContaminationAlert {
  readonly sourceRef: string;
  readonly bracketedRef: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly year?: number;
  readonly severity: "critical";
  readonly affectedDimensions: readonly MechanisticConflictDimensionId[];
  readonly affectedStanceLabels: readonly string[];
  readonly soleSupportStanceLabels: readonly string[];
  readonly affectedConditionCount: number;
  readonly message: string;
}

export interface CrossPaperConflictReport {
  readonly analyzedPaperCount: number;
  readonly analyzedConditionCount: number;
  readonly overallVerdict:
    | "no_evidence"
    | "consensus_aligned"
    | "conflicts_detected"
    | "retraction_contaminated";
  readonly hasConflicts: boolean;
  readonly hasRetractionContamination: boolean;
  readonly consensusCount: number;
  readonly contestedCount: number;
  readonly singleReportCount: number;
  readonly outlierCount: number;
  readonly dimensions: readonly MechanisticDimensionReport[];
  readonly quantitativeGroups: readonly QuantitativeConditionGroupAnalysis[];
  readonly outliers: readonly QuantitativeConditionOutlier[];
  readonly retractionAlerts: readonly RetractionContaminationAlert[];
  readonly conflictSummaryMarkdown: string;
}

// ============================================================================
// Constants & Utility Helpers
// ============================================================================

const NORMAL_MAD_CONSISTENCY_FACTOR = 0.67448975;
const DEFAULT_ROBUST_Z_THRESHOLD = 3.0;
const DEFAULT_MIN_YIELD_ABS_DEVIATION = 15;
const DEFAULT_MIN_TEMP_ABS_DEVIATION_C = 25;
const FALLBACK_ZERO_MAD_YIELD = 2.0;
const FALLBACK_ZERO_MAD_TEMP_C = 3.0;

function roundTo(num: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function cleanWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeRefKey(rawRef: string): string {
  const trimmed = cleanWhitespace(rawRef);
  const unwrapped =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? cleanWhitespace(trimmed.slice(1, -1))
      : trimmed;
  return unwrapped.toLowerCase();
}

export function formatBracketedSourceRef(rawRef: string): string {
  const trimmed = cleanWhitespace(rawRef);
  if (!trimmed) {
    return "[unknown]";
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed;
  }
  return `[${trimmed}]`;
}

function normalizeDoi(doi: string | undefined): string | undefined {
  if (!doi) return undefined;
  const cleaned = cleanWhitespace(doi)
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .toLowerCase();
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeTitleKey(title: string | undefined): string | undefined {
  if (!title) return undefined;
  const cleaned = cleanWhitespace(title).toLowerCase();
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Deterministically converts `PublicLookupPaperItem[]` records into
 * `CrossPaperEvidenceInput[]` without fabricating missing fields.
 */
export function buildCrossPaperInputsFromLookupItems(
  items: readonly PublicLookupPaperItem[],
): CrossPaperEvidenceInput[] {
  if (!Array.isArray(items)) {
    return [];
  }
  return items.map((item, idx) => {
    const parts: string[] = [];
    if (item.abstract && cleanWhitespace(item.abstract).length > 0) {
      parts.push(cleanWhitespace(item.abstract));
    }
    if (Array.isArray(item.fullTextSnippets)) {
      for (const snippet of item.fullTextSnippets) {
        if (snippet?.text && cleanWhitespace(snippet.text).length > 0) {
          parts.push(cleanWhitespace(snippet.text));
        }
      }
    }
    const editorialAlerts: readonly PublicEditorialAlert[] | undefined =
      Array.isArray(item.editorialAlerts) ? item.editorialAlerts : undefined;
    const hasRetractedEditorialAlert = editorialAlerts
      ? editorialAlerts.some(
          (alert: PublicEditorialAlert) =>
            alert.kind === "retracted" || alert.kind === "withdrawn",
        )
      : false;
    return {
      sourceRef: `[#${idx + 1}]`,
      title: cleanWhitespace(item.title || ""),
      doi: item.doi,
      year: item.year,
      text: parts.join("\n"),
      isRetracted: Boolean(item.isRetracted || hasRetractedEditorialAlert),
    };
  });
}

// ============================================================================
// Paper Deduplication / Provenance Index
// ============================================================================

interface NormalizedPaperRecord {
  readonly refKey: string;
  readonly sourceRef: string;
  readonly bracketedRef: string;
  readonly title: string;
  readonly doi?: string;
  readonly normalizedDoi?: string;
  readonly normalizedTitle?: string;
  readonly year?: number;
  readonly texts: string[];
  isRetracted: boolean;
}

function buildNormalizedPaperIndex(
  papers: readonly CrossPaperEvidenceInput[],
): {
  readonly records: readonly NormalizedPaperRecord[];
  readonly byRefKey: ReadonlyMap<string, NormalizedPaperRecord>;
  readonly byDoi: ReadonlyMap<string, NormalizedPaperRecord>;
  readonly byTitle: ReadonlyMap<string, NormalizedPaperRecord>;
} {
  const records: NormalizedPaperRecord[] = [];
  const byRefKey = new Map<string, NormalizedPaperRecord>();
  const byDoi = new Map<string, NormalizedPaperRecord>();
  const byTitle = new Map<string, NormalizedPaperRecord>();

  for (let i = 0; i < papers.length; i++) {
    const raw = papers[i];
    if (!raw || typeof raw !== "object") continue;

    const rawSourceRef = cleanWhitespace(
      typeof raw.sourceRef === "string" && raw.sourceRef.trim().length > 0
        ? raw.sourceRef
        : `#${i + 1}`,
    );
    const refKey = normalizeRefKey(rawSourceRef);
    const text = typeof raw.text === "string" ? raw.text.trim() : "";
    const title =
      typeof raw.title === "string" ? cleanWhitespace(raw.title) : "";
    const normalizedDoi = normalizeDoi(raw.doi);
    const normalizedTitle = normalizeTitleKey(title);
    const isRetracted = raw.isRetracted === true;

    const existing = byRefKey.get(refKey);
    if (existing) {
      if (text.length > 0) {
        existing.texts.push(text);
      }
      if (isRetracted) {
        existing.isRetracted = true;
      }
      continue;
    }

    const record: NormalizedPaperRecord = {
      refKey,
      sourceRef: rawSourceRef,
      bracketedRef: formatBracketedSourceRef(rawSourceRef),
      title,
      doi: raw.doi ? cleanWhitespace(raw.doi) : undefined,
      normalizedDoi,
      normalizedTitle,
      year:
        typeof raw.year === "number" && Number.isFinite(raw.year)
          ? raw.year
          : undefined,
      texts: text.length > 0 ? [text] : [],
      isRetracted,
    };

    records.push(record);
    byRefKey.set(refKey, record);
    if (normalizedDoi && !byDoi.has(normalizedDoi)) {
      byDoi.set(normalizedDoi, record);
    }
    if (normalizedTitle && !byTitle.has(normalizedTitle)) {
      byTitle.set(normalizedTitle, record);
    }
  }

  return { records, byRefKey, byDoi, byTitle };
}

function matchConditionRowToPaper(
  row: ExtractedReactionConditionRow,
  index: ReturnType<typeof buildNormalizedPaperIndex>,
): NormalizedPaperRecord | undefined {
  if (row.sourceRef) {
    const refKey = normalizeRefKey(row.sourceRef);
    const exactRef = index.byRefKey.get(refKey);
    if (exactRef) return exactRef;

    // Match page-qualified refs such as "[#2 p.6]" -> "[#2]"
    const baseToken = refKey.split(/[\s,;:]+/)[0];
    if (baseToken) {
      const baseRef = index.byRefKey.get(baseToken);
      if (baseRef) return baseRef;
    }
  }
  const doiKey = normalizeDoi(row.doi);
  if (doiKey) {
    const byDoi = index.byDoi.get(doiKey);
    if (byDoi) return byDoi;
  }
  const titleKey = normalizeTitleKey(row.paperTitle);
  if (titleKey) {
    const byTitle = index.byTitle.get(titleKey);
    if (byTitle) return byTitle;
  }
  return undefined;
}

// ============================================================================
// Deterministic Yield & Temperature Extraction from Condition Rows
// ============================================================================

type PercentageMetricKind = "yield" | "conversion" | "selectivity" | "unknown";

function classifyPercentageKeyword(rawKeyword: string): PercentageMetricKind {
  const lower = rawKeyword.toLowerCase().trim();
  if (
    lower.startsWith("selectivit") ||
    lower === "sel" ||
    lower === "sel." ||
    lower === "ee" ||
    lower.includes("enantiomeric") ||
    lower === "de" ||
    lower.includes("diastereomeric") ||
    lower.includes("选择性")
  ) {
    return "selectivity";
  }
  if (
    lower.startsWith("conversion") ||
    lower === "conv" ||
    lower === "conv." ||
    lower.includes("转化率")
  ) {
    return "conversion";
  }
  if (
    lower.startsWith("yield") ||
    lower.includes("faradaic") ||
    lower === "fe" ||
    lower.includes("产率") ||
    lower.includes("收率") ||
    lower.includes("法拉第效率")
  ) {
    return "yield";
  }
  return "unknown";
}

const SUFFIX_METRIC_RE =
  /^\s*(?:isolated\s+|analytical\s+|gc(?:-ms)?\s+|hplc\s+|nmr\s+|lc(?:-ms)?\s+|crude\s+|molar\s+|target\s+)?(selectivit(?:y|ies)|enantiomeric\s+excess|diastereomeric\s+excess|faradaic\s+efficiency|conversions?|yields?|conv\.?|sel\.?|ee\b|de\b|fe\b|对映选择性|法拉第效率|转化率|选择性|产率|收率)(?=$|[\s,;，；/().])/i;

const PREFIX_METRIC_GLOBAL_RE =
  /(selectivit(?:y|ies)|enantiomeric\s+excess|diastereomeric\s+excess|faradaic\s+efficiency|conversions?|yields?|conv\.?|sel\.?|ee\b|de\b|fe\b|对映选择性|法拉第效率|转化率|选择性|产率|收率)/gi;

/**
 * Deterministically parses a reported yield (`0..100%`) from `row.yieldOrSelectivity`.
 * Strictly requires an explicit `%` / `％` symbol, stays within `[0, 100]`, and never
 * misclassifies pure selectivity / `% ee` strings as reaction yield.
 */
export function parseConditionYieldPercent(
  raw: string | undefined,
): number | undefined {
  if (!raw || typeof raw !== "string" || !/[%％]/.test(raw)) {
    return undefined;
  }

  const pctRegex =
    /(?<![0-9.])([+-]?\d{1,4}(?:\.\d+)?)(?:(?:\s*[%％])?\s*(?:±|\+\/-)\s*(\d{1,4}(?:\.\d+)?)|\s*\(\s*(?:±|\+\/-)\s*(\d{1,4}(?:\.\d+)?)\s*\)|\s*(?:[-–—~]|to)\s*([+-]?\d{1,4}(?:\.\d+)?))?\s*[%％](?:\s*\(\s*(?:±|\+\/-)\s*(\d{1,4}(?:\.\d+)?)\s*[%％]?\s*\))?/gi;

  const rawMatches: Array<{
    readonly start: number;
    readonly end: number;
    readonly value: number;
  }> = [];

  for (const match of raw.matchAll(pctRegex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const first = Number(match[1]);
    const errorBarRaw = match[2] ?? match[3] ?? match[5];
    const rangeSecondRaw = match[4];

    if (!Number.isFinite(first) || first < 0 || first > 100) {
      continue;
    }
    if (errorBarRaw !== undefined) {
      const errorBar = Number(errorBarRaw);
      if (!Number.isFinite(errorBar) || errorBar < 0 || errorBar > 100) {
        continue;
      }
      rawMatches.push({ start, end, value: roundTo(first, 2) });
    } else if (rangeSecondRaw !== undefined) {
      const second = Number(rangeSecondRaw);
      if (!Number.isFinite(second) || second < 0 || second > 100) {
        continue;
      }
      rawMatches.push({
        start,
        end,
        value: roundTo((first + second) / 2, 2),
      });
    } else {
      rawMatches.push({ start, end, value: roundTo(first, 2) });
    }
  }

  if (rawMatches.length === 0) {
    return undefined;
  }

  const tokens: Array<{ readonly value: number; readonly kind: PercentageMetricKind }> = [];
  let prevConsumedEnd = 0;

  for (let i = 0; i < rawMatches.length; i++) {
    const current = rawMatches[i]!;
    const nextStart =
      i + 1 < rawMatches.length ? rawMatches[i + 1]!.start : raw.length;
    const afterSlice = raw.slice(current.end, nextStart);

    const beforeWindow = raw.slice(prevConsumedEnd, current.start);
    const clauseParts = beforeWindow.split(/[,;，；/()]/);
    const localClause = clauseParts[clauseParts.length - 1] ?? beforeWindow;
    const prefixMatches = [...localClause.matchAll(PREFIX_METRIC_GLOBAL_RE)];
    const nearestPrefix = prefixMatches[prefixMatches.length - 1];

    let kind: PercentageMetricKind = "unknown";
    let consumedEnd = current.end;

    const suffixMatch = SUFFIX_METRIC_RE.exec(afterSlice);
    let treatAsSuffix = Boolean(suffixMatch?.[1]);

    if (treatAsSuffix && suffixMatch && i + 1 < rawMatches.length) {
      const remainderToNext = afterSlice.slice(suffixMatch[0].length);
      if (/^\s*(?:of|:|=|is|was|up\s+to|达|达到|为)\s*$/i.test(remainderToNext)) {
        treatAsSuffix = false;
      } else if (/^\s*$/.test(remainderToNext)) {
        const nextEnd = rawMatches[i + 1]!.end;
        const afterNextStart =
          i + 2 < rawMatches.length ? rawMatches[i + 2]!.start : raw.length;
        const nextHasOwnSuffix = SUFFIX_METRIC_RE.test(
          raw.slice(nextEnd, afterNextStart),
        );
        if (nearestPrefix?.[1] || !nextHasOwnSuffix) {
          treatAsSuffix = false;
        }
      }
    }

    if (treatAsSuffix && suffixMatch?.[1]) {
      kind = classifyPercentageKeyword(suffixMatch[1]);
      consumedEnd = current.end + suffixMatch[0].length;
    } else if (nearestPrefix?.[1]) {
      kind = classifyPercentageKeyword(nearestPrefix[1]);
    }

    prevConsumedEnd = consumedEnd;
    tokens.push({ value: current.value, kind });
  }

  const yieldTokens = tokens.filter((t) => t.kind === "yield");
  if (yieldTokens.length > 0) {
    return Math.max(...yieldTokens.map((t) => t.value));
  }

  const unknownTokens = tokens.filter((t) => t.kind === "unknown");
  if (unknownTokens.length > 0) {
    return Math.max(...unknownTokens.map((t) => t.value));
  }

  return undefined;
}

/**
 * Deterministically extracts reaction temperature in `°C` from `row.temperatureC`
 * or `row.temperatureRaw` (including `r.t.` / `室温` -> `25 °C` and Kelvin -> `°C`).
 */
export function parseConditionTemperatureC(
  row: Pick<ExtractedReactionConditionRow, "temperatureC" | "temperatureRaw">,
): number | undefined {
  if (
    typeof row.temperatureC === "number" &&
    Number.isFinite(row.temperatureC) &&
    row.temperatureC >= -200 &&
    row.temperatureC <= 2000
  ) {
    return roundTo(row.temperatureC, 2);
  }

  if (typeof row.temperatureRaw !== "string") {
    return undefined;
  }

  const trimmed = cleanWhitespace(row.temperatureRaw);
  if (!trimmed) {
    return undefined;
  }

  if (
    /^(?:r\.?\s*t\.?|room\s+temp(?:erature)?|ambient(?:\s+temp(?:erature)?)?|室温)$/i.test(
      trimmed,
    )
  ) {
    return 25;
  }

  const celsiusRangeMatch =
    /^([+-]?\d{1,4}(?:\.\d+)?)\s*(?:[-–—~]|to)\s*([+-]?\d{1,4}(?:\.\d+)?)\s*°?\s*C\b/i.exec(
      trimmed,
    );
  if (celsiusRangeMatch) {
    const low = Number(celsiusRangeMatch[1]);
    const high = Number(celsiusRangeMatch[2]);
    if (Number.isFinite(low) && Number.isFinite(high)) {
      const mid = (low + high) / 2;
      if (mid >= -200 && mid <= 2000) {
        return roundTo(mid, 2);
      }
    }
  }

  const celsiusSingleMatch =
    /^([+-]?\d{1,4}(?:\.\d+)?)\s*(?:°\s*C|℃|deg\s*C|\bC\b)/i.exec(trimmed);
  if (celsiusSingleMatch) {
    const val = Number(celsiusSingleMatch[1]);
    if (Number.isFinite(val) && val >= -200 && val <= 2000) {
      return roundTo(val, 2);
    }
  }

  const kelvinMatch = /^(\d{2,4}(?:\.\d+)?)\s*K\b/i.exec(trimmed);
  if (kelvinMatch) {
    const k = Number(kelvinMatch[1]);
    if (Number.isFinite(k) && k >= 73.15 && k <= 2273.15) {
      return roundTo(k - 273.15, 2);
    }
  }

  return undefined;
}

// ============================================================================
// Quantitative Statistical Outlier Engine (Median, IQR, MAD, Robust Z-Score)
// ============================================================================

function computeQuantileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = p * (sorted.length - 1);
  const lowerIdx = Math.floor(pos);
  const upperIdx = Math.ceil(pos);
  const weight = pos - lowerIdx;
  return sorted[lowerIdx]! + weight * (sorted[upperIdx]! - sorted[lowerIdx]!);
}

export function computeRobustDistributionStats(
  observations: ReadonlyArray<{ readonly value: number; readonly refKey: string }>,
): RobustDistributionStats | undefined {
  if (observations.length === 0) {
    return undefined;
  }

  const sorted = observations.map((o) => o.value).sort((a, b) => a - b);
  const distinctPaperCount = new Set(observations.map((o) => o.refKey)).size;

  const min = roundTo(sorted[0]!, 2);
  const max = roundTo(sorted[sorted.length - 1]!, 2);
  const medianRaw = computeQuantileSorted(sorted, 0.5);
  const q1Raw = computeQuantileSorted(sorted, 0.25);
  const q3Raw = computeQuantileSorted(sorted, 0.75);
  const iqrRaw = q3Raw - q1Raw;

  const absDevs = sorted
    .map((v) => Math.abs(v - medianRaw))
    .sort((a, b) => a - b);
  const madRaw = computeQuantileSorted(absDevs, 0.5);

  return {
    count: sorted.length,
    distinctPaperCount,
    min,
    max,
    median: roundTo(medianRaw, 2),
    q1: roundTo(q1Raw, 2),
    q3: roundTo(q3Raw, 2),
    iqr: roundTo(iqrRaw, 2),
    mad: roundTo(madRaw, 2),
    tukeyLowerFence: roundTo(q1Raw - 1.5 * iqrRaw, 2),
    tukeyUpperFence: roundTo(q3Raw + 1.5 * iqrRaw, 2),
  };
}

interface EnrichedConditionRow {
  readonly rowIndex: number;
  readonly row: ExtractedReactionConditionRow;
  readonly sourceRef: string;
  readonly bracketedRef: string;
  readonly refKey: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly isRetracted: boolean;
  readonly normalizedReactionKey?: string;
  readonly reactionDisplayLabel?: string;
  readonly yieldPercent?: number;
  readonly temperatureC?: number;
}

function normalizeReactionTransformationKey(
  raw: string | undefined,
): { readonly key: string; readonly label: string } | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const cleaned = cleanWhitespace(raw);
  if (!cleaned) return undefined;

  const normalizedArrow = cleaned
    .replace(/\s*(?:-->|->|=>|→|⟶|⇒|\bto\b)\s*/gi, " -> ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    key: normalizedArrow.toLowerCase(),
    label: normalizedArrow,
  };
}

function partitionComparableConditionGroups(
  rows: readonly EnrichedConditionRow[],
): ReadonlyArray<{
  readonly groupKey: string;
  readonly groupLabel: string;
  readonly rows: readonly EnrichedConditionRow[];
}> {
  if (rows.length === 0) {
    return [];
  }

  const byReactionKey = new Map<
    string,
    { label: string; rows: EnrichedConditionRow[] }
  >();
  const unlabeledRows: EnrichedConditionRow[] = [];

  for (const row of rows) {
    if (row.normalizedReactionKey && row.reactionDisplayLabel) {
      const existing = byReactionKey.get(row.normalizedReactionKey);
      if (existing) {
        existing.rows.push(row);
      } else {
        byReactionKey.set(row.normalizedReactionKey, {
          label: row.reactionDisplayLabel,
          rows: [row],
        });
      }
    } else {
      unlabeledRows.push(row);
    }
  }

  if (byReactionKey.size === 0) {
    return [
      {
        groupKey: "overall_system",
        groupLabel: "Overall Reaction System",
        rows,
      },
    ];
  }

  if (byReactionKey.size === 1) {
    const [onlyKey, onlyGroup] = [...byReactionKey.entries()][0]!;
    return [
      {
        groupKey: onlyKey,
        groupLabel: onlyGroup.label,
        rows:
          unlabeledRows.length > 0
            ? [...onlyGroup.rows, ...unlabeledRows]
            : onlyGroup.rows,
      },
    ];
  }

  const multiPaperNamedGroups = [...byReactionKey.entries()].filter(
    ([, group]) => new Set(group.rows.map((r) => r.refKey)).size >= 3,
  );

  if (multiPaperNamedGroups.length > 0) {
    const result: Array<{
      readonly groupKey: string;
      readonly groupLabel: string;
      readonly rows: readonly EnrichedConditionRow[];
    }> = multiPaperNamedGroups.map(([key, group]) => ({
      groupKey: key,
      groupLabel: group.label,
      rows: group.rows,
    }));

    if (
      unlabeledRows.length >= 3 &&
      new Set(unlabeledRows.map((r) => r.refKey)).size >= 3
    ) {
      result.push({
        groupKey: "unlabeled_system",
        groupLabel: "Unspecified Transformation Rows",
        rows: unlabeledRows,
      });
    }
    return result;
  }

  // Fallback when every paper used free-text variants for the same overall benchmark system
  return [
    {
      groupKey: "overall_system",
      groupLabel: "Overall Reaction System",
      rows,
    },
  ];
}

interface RawDetectedOutlier {
  readonly rowIndex: number;
  readonly groupKey: string;
  readonly groupLabel: string;
  readonly metric: QuantitativeOutlierMetric;
  readonly direction: QuantitativeOutlierDirection;
  readonly enrichedRow: EnrichedConditionRow;
  readonly value: number;
  readonly unit: "%" | "°C";
  readonly groupStats: RobustDistributionStats;
  readonly peerMedian: number;
  readonly peerRefs: readonly string[];
  readonly peerRangeText: string;
  readonly deviationFromMedian: number;
  readonly robustZScore: number;
  readonly exceedsTukeyFence: boolean;
}

function detectMetricOutliersInGroup(params: {
  readonly groupKey: string;
  readonly groupLabel: string;
  readonly rows: readonly EnrichedConditionRow[];
  readonly metric: QuantitativeOutlierMetric;
  readonly robustZThreshold: number;
  readonly minAbsDeviation: number;
}): {
  readonly stats?: RobustDistributionStats;
  readonly rawOutliers: readonly RawDetectedOutlier[];
} {
  const {
    groupKey,
    groupLabel,
    rows,
    metric,
    robustZThreshold,
    minAbsDeviation,
  } = params;

  const validEntries = rows
    .map((r) => ({
      row: r,
      value: metric === "yield_percent" ? r.yieldPercent : r.temperatureC,
    }))
    .filter(
      (entry): entry is { row: EnrichedConditionRow; value: number } =>
        typeof entry.value === "number" && Number.isFinite(entry.value),
    );

  const stats = computeRobustDistributionStats(
    validEntries.map((e) => ({ value: e.value, refKey: e.row.refKey })),
  );

  if (!stats || validEntries.length < 3 || stats.distinctPaperCount < 3) {
    return { stats, rawOutliers: [] };
  }

  const unit: "%" | "°C" = metric === "yield_percent" ? "%" : "°C";
  const fallbackZeroMad =
    metric === "yield_percent"
      ? FALLBACK_ZERO_MAD_YIELD
      : FALLBACK_ZERO_MAD_TEMP_C;
  const effectiveMad = stats.mad > 0 ? stats.mad : fallbackZeroMad;

  const rawOutliers: RawDetectedOutlier[] = [];

  for (const entry of validEntries) {
    const { row, value } = entry;
    const deviation = roundTo(value - stats.median, 2);
    if (Math.abs(deviation) < minAbsDeviation) {
      continue;
    }

    const peerEntries = validEntries.filter(
      (other) => other.row.refKey !== row.refKey,
    );
    const peerDistinctRefs = [
      ...new Set(peerEntries.map((p) => p.row.bracketedRef)),
    ];
    if (peerDistinctRefs.length < 2) {
      continue;
    }

    const robustZ = roundTo(
      (NORMAL_MAD_CONSISTENCY_FACTOR * (value - stats.median)) / effectiveMad,
      2,
    );
    const exceedsTukeyFence =
      value > stats.tukeyUpperFence || value < stats.tukeyLowerFence;

    if (Math.abs(robustZ) < robustZThreshold) {
      continue;
    }

    const sortedPeers = peerEntries.map((p) => p.value).sort((a, b) => a - b);
    const peerMedian = roundTo(computeQuantileSorted(sortedPeers, 0.5), 2);
    const peerMin = roundTo(sortedPeers[0]!, 2);
    const peerMax = roundTo(sortedPeers[sortedPeers.length - 1]!, 2);
    const peerRangeText =
      peerMin === peerMax
        ? `${peerMin}${unit === "°C" ? " °C" : "%"}`
        : `${peerMin}–${peerMax}${unit === "°C" ? " °C" : "%"}`;

    rawOutliers.push({
      rowIndex: row.rowIndex,
      groupKey,
      groupLabel,
      metric,
      direction: deviation > 0 ? "high" : "low",
      enrichedRow: row,
      value,
      unit,
      groupStats: stats,
      peerMedian,
      peerRefs: peerDistinctRefs,
      peerRangeText,
      deviationFromMedian: deviation,
      robustZScore: robustZ,
      exceedsTukeyFence,
    });
  }

  return { stats, rawOutliers };
}

function analyzeQuantitativeConditionGroups(
  conditions: readonly ExtractedReactionConditionRow[],
  paperIndex: ReturnType<typeof buildNormalizedPaperIndex>,
  options: Required<CrossPaperConflictOptions>,
): {
  readonly groups: readonly QuantitativeConditionGroupAnalysis[];
  readonly outliers: readonly QuantitativeConditionOutlier[];
  readonly conditionCountByRefKey: ReadonlyMap<string, number>;
} {
  const conditionCountByRefKey = new Map<string, number>();
  const enrichedRows: EnrichedConditionRow[] = [];

  for (let i = 0; i < conditions.length; i++) {
    const row = conditions[i];
    if (!row || typeof row !== "object") continue;

    const matchedPaper = matchConditionRowToPaper(row, paperIndex);
    const sourceRef = cleanWhitespace(
      row.sourceRef || matchedPaper?.sourceRef || `#row-${i + 1}`,
    );
    const refKey = matchedPaper?.refKey ?? normalizeRefKey(sourceRef);
    conditionCountByRefKey.set(
      refKey,
      (conditionCountByRefKey.get(refKey) ?? 0) + 1,
    );

    const reactionNorm = normalizeReactionTransformationKey(
      row.substrateToProduct,
    );

    enrichedRows.push({
      rowIndex: i,
      row,
      sourceRef,
      bracketedRef: formatBracketedSourceRef(sourceRef),
      refKey,
      paperTitle: cleanWhitespace(
        row.paperTitle || matchedPaper?.title || "Untitled Source",
      ),
      doi: row.doi ?? matchedPaper?.doi,
      isRetracted: Boolean(matchedPaper?.isRetracted),
      normalizedReactionKey: reactionNorm?.key,
      reactionDisplayLabel: reactionNorm?.label,
      yieldPercent: parseConditionYieldPercent(row.yieldOrSelectivity),
      temperatureC: parseConditionTemperatureC(row),
    });
  }

  if (enrichedRows.length === 0) {
    return {
      groups: [],
      outliers: [],
      conditionCountByRefKey,
    };
  }

  const partitioned = partitionComparableConditionGroups(enrichedRows);
  const groups: QuantitativeConditionGroupAnalysis[] = [];
  const allOutliers: QuantitativeConditionOutlier[] = [];

  for (const partition of partitioned) {
    const yieldResult = detectMetricOutliersInGroup({
      groupKey: partition.groupKey,
      groupLabel: partition.groupLabel,
      rows: partition.rows,
      metric: "yield_percent",
      robustZThreshold: options.robustZThreshold,
      minAbsDeviation: options.minYieldAbsDeviationPercent,
    });

    const tempResult = detectMetricOutliersInGroup({
      groupKey: partition.groupKey,
      groupLabel: partition.groupLabel,
      rows: partition.rows,
      metric: "temperature_c",
      robustZThreshold: options.robustZThreshold,
      minAbsDeviation: options.minTemperatureAbsDeviationC,
    });

    const yieldOutlierRowIndices = new Set(
      yieldResult.rawOutliers.map((o) => o.rowIndex),
    );
    const tempOutlierRowIndices = new Set(
      tempResult.rawOutliers.map((o) => o.rowIndex),
    );
    const yieldOutlierRefKeys = new Set(
      yieldResult.rawOutliers.map((o) => o.enrichedRow.refKey),
    );
    const tempOutlierRefKeys = new Set(
      tempResult.rawOutliers.map((o) => o.enrichedRow.refKey),
    );

    const combinedRaw = [
      ...yieldResult.rawOutliers,
      ...tempResult.rawOutliers,
    ];

    const finalizedGroupOutliers: QuantitativeConditionOutlier[] =
      combinedRaw.map((raw) => {
        const coupled =
          (yieldOutlierRowIndices.has(raw.rowIndex) &&
            tempOutlierRowIndices.has(raw.rowIndex)) ||
          (yieldOutlierRefKeys.has(raw.enrichedRow.refKey) &&
            tempOutlierRefKeys.has(raw.enrichedRow.refKey));

        const metricName =
          raw.metric === "yield_percent" ? "yield" : "temperature";
        const formattedValue =
          raw.unit === "°C" ? `${raw.value} °C` : `${raw.value}%`;
        const formattedMedian =
          raw.unit === "°C"
            ? `${raw.groupStats.median} °C`
            : `${raw.groupStats.median}%`;
        const signedZ =
          raw.robustZScore >= 0
            ? `+${raw.robustZScore}`
            : `${raw.robustZScore}`;
        const retractionSuffix = raw.enrichedRow.isRetracted
          ? " [RETRACTED SOURCE]"
          : "";
        const coupledSuffix = coupled
          ? " (coupled yield/temperature regime anomaly)"
          : "";

        const summary = `${raw.enrichedRow.bracketedRef} reports ${raw.direction} ${metricName} outlier ${formattedValue} vs peer range ${raw.peerRangeText} (${raw.peerRefs.join(", ")}; median ${formattedMedian}, IQR ${raw.groupStats.iqr}${raw.unit === "°C" ? " °C" : "%"}, MAD ${raw.groupStats.mad}${raw.unit === "°C" ? " °C" : "%"}, robust z = ${signedZ})${coupledSuffix}${retractionSuffix}.`;

        return {
          groupKey: raw.groupKey,
          groupLabel: raw.groupLabel,
          metric: raw.metric,
          direction: raw.direction,
          sourceRef: raw.enrichedRow.sourceRef,
          bracketedRef: raw.enrichedRow.bracketedRef,
          paperTitle: raw.enrichedRow.paperTitle,
          doi: raw.enrichedRow.doi,
          isRetracted: raw.enrichedRow.isRetracted,
          value: raw.value,
          unit: raw.unit,
          groupMedian: raw.groupStats.median,
          peerMedian: raw.peerMedian,
          q1: raw.groupStats.q1,
          q3: raw.groupStats.q3,
          iqr: raw.groupStats.iqr,
          mad: raw.groupStats.mad,
          deviationFromMedian: raw.deviationFromMedian,
          robustZScore: raw.robustZScore,
          exceedsTukeyFence: raw.exceedsTukeyFence,
          coupledYieldTemperatureAnomaly: coupled,
          peerRefs: raw.peerRefs,
          peerRangeText: raw.peerRangeText,
          evidenceSnippet: cleanWhitespace(
            raw.enrichedRow.row.evidenceSnippet || "",
          ),
          summary,
        };
      });

    groups.push({
      groupKey: partition.groupKey,
      groupLabel: partition.groupLabel,
      rowCount: partition.rows.length,
      distinctPaperCount: new Set(partition.rows.map((r) => r.refKey)).size,
      yieldStats: yieldResult.stats,
      temperatureStats: tempResult.stats,
      outliers: finalizedGroupOutliers,
    });

    allOutliers.push(...finalizedGroupOutliers);
  }

  return {
    groups,
    outliers: allOutliers,
    conditionCountByRefKey,
  };
}

// ============================================================================
// Mechanistic Consensus vs Divergence Matrix (4 Canonical Dimensions)
// ============================================================================

interface StancePatternSpec {
  readonly stanceId: string;
  readonly stanceLabel: string;
  readonly patterns: readonly RegExp[];
  readonly excludeWholeClauseIfMatches?: readonly RegExp[];
}

const ROS_STANCES: readonly StancePatternSpec[] = [
  {
    stanceId: "singlet_oxygen",
    stanceLabel: "Singlet Oxygen (¹O₂)",
    patterns: [
      /\bsinglet(?:[\s-]*state)?\s+oxygen\b/i,
      /(?<![A-Za-z0-9.¹²³⁴⁵⁶⁷⁸⁹⁰])(?:¹O₂|¹O2|\^1O_?2|1O₂|1O2)(?![A-Za-z0-9₂])/,
      /单线态氧/,
    ],
  },
  {
    stanceId: "superoxide_radical",
    stanceLabel: "Superoxide Radical (O₂•⁻)",
    patterns: [
      /\bsuperoxide(?:\s+radicals?|\s+anions?|\s+species)?\b/i,
      /(?<![A-Za-z0-9])(?:O₂•⁻|O₂·⁻|O₂⁻•|O₂·-|O₂•-|O2•⁻|O2·⁻|O2•-|O2·-|O2\.-|O2-\.|•O₂⁻|·O₂⁻|•O2-|·O2-)(?![A-Za-z0-9])/,
      /超氧(?:自由基|阴离子|根)/,
    ],
  },
  {
    stanceId: "hydroxyl_radical",
    stanceLabel: "Hydroxyl Radical (•OH)",
    patterns: [
      /\bhydroxyl\s+radicals?\b/i,
      /(?<![A-Za-z0-9-])(?:•OH|·OH|HO•|HO·)\b/,
      /(?:^|[\s(\[,])\.OH(?=\s+radicals?\b|[\s)\],.;:]|$)/,
      /羟基?自由基/,
    ],
  },
  {
    stanceId: "mars_van_krevelen",
    stanceLabel: "Lattice Oxygen / Mars-van Krevelen (MvK)",
    patterns: [
      /\bMars[\s-–—]+van\s+Krevelen\b/i,
      /\bMvK\b/,
      /\blattice\s+oxygen\b/i,
      /晶格氧/,
    ],
  },
];

const RDS_CONTEXT_CUE_RE =
  /\b(?:RDS|RLS|TLS|TDTS)\b|rate[\s-–—]*(?:determining|limiting|controlling|governing)|turnover[\s-–—]*(?:limiting|determining|controlling)|kinetically\s+relevant|(?:highest|largest|maximum|limiting|overall|dominant)\s+(?:activation\s+|free[\s-]*energy\s+|reaction\s+|energy\s+)?barrier|(?:kinetic|reaction|catalytic)\s+bottleneck|\bbottleneck\s+step\b|slow(?:est)?\s+(?:elementary\s+)?step|kinetic\s+isotope\s+effect|\bKIE\b|k_?H\s*\/\s*k_?D|决速步|速控步|限速步|速率决定步骤|速率控制步骤|最高能垒/i;

const RDS_STANCES: readonly StancePatternSpec[] = [
  {
    stanceId: "beta_hydride_elimination",
    stanceLabel: "β-Hydride Elimination",
    patterns: [
      /(?:β|\bbeta)[\s-–—]*(?:hydride|hydrogen|H)\s+elimination\b/i,
      /β[\s-–—]*氢消除/,
    ],
  },
  {
    stanceId: "ch_cleavage",
    stanceLabel: "C–H Bond Cleavage",
    patterns: [
      /\bC[\s-–—≡=]*H\s+(?:bond\s+)?(?:cleavage|activation|scission|breaking|abstraction|rupture)\b/i,
      /\b(?:cleavage|activation|scission|breaking|abstraction)\s+of\s+(?:the\s+)?(?:α[\s-]*|alpha[\s-]*|benzylic\s+|allylic\s+|aliphatic\s+)?C[\s-–—]*H(?:\s+bonds?)?\b/i,
      /C[\s-–—]*H\s*键?(?:断裂|活化)/,
    ],
  },
  {
    stanceId: "o2_activation",
    stanceLabel: "O₂ Activation",
    patterns: [
      /\b(?:O₂|O2|dioxygen|molecular\s+oxygen)\s+(?:activation|dissociation|splitting|reduction)\b/i,
      /\b(?:activation|dissociation|splitting)\s+of\s+(?:molecular\s+)?(?:O₂|O2|dioxygen)\b/i,
      /(?:氧气|分子氧|O₂|O2)(?:的)?活化/,
    ],
  },
  {
    stanceId: "desorption",
    stanceLabel: "Product Desorption",
    patterns: [
      /\b(?:product\s+|surface\s+|intermediate\s+)?desorption\b/i,
      /(?:产物)?脱附/,
    ],
    excludeWholeClauseIfMatches: [
      /\b(?:N2|N₂|Ar|Kr|CO2|CO₂|gas)\s+adsorption[\s/–—-]*desorption\b/i,
      /\badsorption[\s/–—-]*desorption\s+isotherms?\b/i,
    ],
  },
];

const SOLVENT_ROLE_STANCES: readonly StancePatternSpec[] = [
  {
    stanceId: "protic_water_promotion",
    stanceLabel: "Protic Water Promotion",
    patterns: [
      /\bprotic\s+water\s+promotion\b/i,
      /\b(?:protic\s+)?(?:water|H2O|H₂O|aqueous(?:\s+media|\s+phase|\s+solvent)?|protic\s+solvents?)\b[^.;!?]{0,85}\b(?:promot(?:es?|ed|ing|ion)|accelerat(?:es?|ed|ing|ion)|enhanc(?:es?|ed|ing|ement)|facilitat(?:es?|ed|ing)|assist(?:s|ed|ing|ance)?|boost(?:s|ed|ing)|beneficial|proton[\s-]*shuttle|proton[\s-]*relay|hydrogen[\s-]*bond(?:ing)?\s+network)\b/i,
      /\b(?:promot(?:ed|ing|ional)|beneficial|accelerating|enhancing|cooperative|proton[\s-]*shuttle|proton[\s-]*transfer|cocatalytic|co-catalytic)\s+(?:effect|role|participation|assistance|action)\s+of\s+(?:protic\s+)?(?:water|H2O|H₂O|protic\s+solvents?)\b/i,
      /\b(?:addition|presence|trace(?:s)?)\s+of\s+(?:water|H2O|H₂O)\b[^.;!?]{0,65}\b(?:promot(?:es?|ed)|increas(?:es?|ed)|enhanc(?:es?|ed)|accelerates?|accelerated|improv(?:es?|ed))\b/i,
      /(?:质子性)?(?:水|H2O|H₂O)[^。；！？]{0,30}(?:促进|加速|提升|增强|质子梭|氢键协同)|水促进(?:作用|机理|效应)/,
    ],
  },
  {
    stanceId: "water_deactivation_inhibition",
    stanceLabel: "Water-Induced Deactivation / Inhibition",
    patterns: [
      /\b(?:water|H2O|H₂O|moisture)[\s-–—]*(?:induced|mediated|driven|caused|triggered)\s+(?:catalyst\s+)?(?:deactivation|inhibition|poisoning|degradation|leaching|passivation|suppression)\b/i,
      /\b(?:trace\s+|excess\s+|adventitious\s+|added\s+|presence\s+of\s+)?(?:water|H2O|H₂O|moisture)\b[^.;!?]{0,85}\b(?:inhibit(?:s|ed|ing|ion)|deactivat(?:es?|ed|ing|ion)|poison(?:s|ed|ing)|suppress(?:es|ed|ing)|block(?:s|ed|ing)\s+(?:active\s+|Lewis\s+acid\s+|catalytic\s+)?sites?|detrimental|deleterious|severely\s+degrad(?:es?|ed)|hydrolyz(?:es?|ed)\s+active)\b/i,
      /\b(?:deactivation|inhibition|poisoning|competitive\s+adsorption|site\s+blocking)\s+(?:by|from|due\s+to|caused\s+by)\s+(?:trace\s+|excess\s+)?(?:water|H2O|H₂O|moisture)\b/i,
      /(?:水|H2O|H₂O|水分)(?:诱导|引起|导致)?(?:的)?(?:催化剂)?(?:失活|毒化|抑制)|(?:微量)?水[^。；！？]{0,25}(?:抑制|毒化|使催化剂失活)/,
    ],
  },
];

const ABBREVIATION_PLACEHOLDER = "\u0000";

function splitIntoSentences(text: string): string[] {
  if (!text) return [];
  const protectedText = text.replace(
    /\b(et\s+al|Fig|Figs|Eq|Eqs|Ref|Refs|vs|ca|e\.g|i\.e|r\.t|No|Dr|Prof)\./gi,
    `$1${ABBREVIATION_PLACEHOLDER}`,
  );

  return protectedText
    .split(/(?<=[.!?。！？])\s+|\r?\n+/)
    .map((s) =>
      cleanWhitespace(s.replaceAll(ABBREVIATION_PLACEHOLDER, ".")),
    )
    .filter((s) => s.length > 0);
}

interface SubClauseSegment {
  readonly text: string;
  readonly explicitlyContrastedAway: boolean;
}

const VP_COORDINATION_SPLIT_RE =
  /;|；|,?\s*(?=\b(?:whereas|while|although|though|but|yet|however|conversely)\b)|，\s*(?=(?:而|但|然而|却))|,\s*and\s+(?=[^,;]+?\b(?:is|are|was|were|acts?|serves?|drives?|mediates?|promotes?|confirms?|proceeds?|dominates?)\b)|,?\s*\band\s+(?=(?:rul(?:ed|es|ing)\s+out|exclud(?:ed|es|ing)|preclud(?:ed|es|ing)|disprov(?:ed|es|ing)|dismiss(?:ed|es|ing)|demonstrat(?:ed|es|ing)|confirm(?:ed|s|ing)|establish(?:ed|es|ing)|prov(?:ed|es|ing)|show(?:ed|s|n|ing)|reveal(?:ed|s|ing)|indicat(?:ed|es|ing)|verif(?:ied|ies|ying)|identif(?:ied|ies|ying)|support(?:ed|s|ing))\b)|，?\s*(?:并且|并|且)(?=(?:证实|证明|表明|显示|揭示|排除了?|否定了?))/i;

function splitSentenceIntoSubClauses(sentence: string): SubClauseSegment[] {
  const primaryClauses = sentence
    .split(VP_COORDINATION_SPLIT_RE)
    .map((c) => cleanWhitespace(c))
    .filter((c) => c.length > 0);

  const segments: SubClauseSegment[] = [];

  for (const clause of primaryClauses) {
    const contrastSplitter =
      /\b(?:rather\s+than|instead\s+of|as\s+opposed\s+to)\b|而非|而不是/i;
    const match = contrastSplitter.exec(clause);
    if (!match || match.index === undefined) {
      segments.push({ text: clause, explicitlyContrastedAway: false });
      continue;
    }

    const before = cleanWhitespace(clause.slice(0, match.index));
    const afterRest = cleanWhitespace(
      clause.slice(match.index + match[0].length),
    );
    if (before.length > 0) {
      segments.push({ text: before, explicitlyContrastedAway: false });
    }
    if (afterRest.length > 0) {
      // Only the phrase up to the next comma/clause break is governed by "rather than"
      const commaIdx = afterRest.search(/[,，]/);
      if (commaIdx > 0) {
        const negatedPart = cleanWhitespace(afterRest.slice(0, commaIdx));
        const trailingPart = cleanWhitespace(afterRest.slice(commaIdx + 1));
        if (negatedPart.length > 0) {
          segments.push({ text: negatedPart, explicitlyContrastedAway: true });
        }
        if (trailingPart.length > 0) {
          segments.push({
            text: trailingPart,
            explicitlyContrastedAway: false,
          });
        }
      } else {
        segments.push({ text: afterRest, explicitlyContrastedAway: true });
      }
    }
  }

  return segments;
}

const DOUBLE_NEGATION_RE =
  /\b(?:not|never|cannot|can't|could\s+not)\s+(?:be\s+)?(?:rul(?:ed|ing)\s+out|exclud(?:ed|ing)|preclud(?:ed|ing)|dismiss(?:ed|ing))\b/i;

const PASSIVE_AUX_PREFIX_RE = /\b(?:was|were|is|are|be|been)\s+$/i;

const EXCLUSION_BEFORE_RE =
  /\b(?:rul(?:ed|es|ing)\s+out|exclud(?:ed|es|ing)|preclud(?:ed|es|ing)|disprov(?:ed|es|ing)|dismiss(?:ed|es|ing)|without(?:\s+any|\s+involving)?|no\s+evidence\s+(?:for|of)|absence\s+of|neither|\bnor\b|not\s+(?:via|through|by|involving|the|rate[\s-]*(?:determining|limiting))|negligible\s+(?:contribution|role)\s+of)\b|排除了?|否定了?|并非|不是|无明显/i;

const EXCLUSION_AFTER_RE =
  /\b(?:was|were|is|are|can\s+be|could\s+be)?\s*(?:rul(?:ed|ing)\s+out|exclud(?:ed|ing)|preclud(?:ed|ing)|disprov(?:ed|ing)|dismiss(?:ed|ing)|not\s+(?:observed|detected|involved|operative|active|the\s+RDS|rate[\s-]*(?:determining|limiting))|plays?\s+(?:no|a\s+negligible)\s+role|is\s+negligible)\b|被排除|不参与|可忽略|并非决速步|不是决速步/i;

const SOLVENT_NEGATION_BEFORE_RE =
  /\b(?:no|not|never|without|prevent(?:s|ed|ing)?|avoid(?:s|ed|ing)?|resist(?:s|ant|ance)\s+to|immune\s+to|free\s+(?:of|from)|did\s+not|does\s+not|failed\s+to|eliminat(?:es?|ed|ing))\b|未观察到|没有|防止了?|避免了?|抗水/i;

const SOLVENT_NEGATION_AFTER_RE =
  /\b(?:was\s+not\s+observed|were\s+not\s+observed|was\s+prevented|was\s+avoided|was\s+ruled\s+out|did\s+not\s+occur)\b|未发生|被避免|被抑制/i;

const FAST_NON_RDS_STEP_BEFORE_RE =
  /\b(?:rapid|fast|facile|barrierless|quasi[\s-]*equilibrated|instantaneous)\s+$/i;

function isClauseMatchNegated(params: {
  readonly dimension:
    | "reactive_oxygen_species"
    | "rate_determining_step"
    | "solvent_role";
  readonly segment: SubClauseSegment;
  readonly matchStart: number;
  readonly matchEnd: number;
  readonly fullSentence: string;
}): boolean {
  const { dimension, segment, matchStart, matchEnd, fullSentence } = params;

  if (segment.explicitlyContrastedAway) {
    return true;
  }

  const beforeWindow = segment.text.slice(
    Math.max(0, matchStart - 70),
    matchStart,
  );
  const afterWindow = segment.text.slice(
    matchEnd,
    Math.min(segment.text.length, matchEnd + 60),
  );

  if (dimension === "solvent_role") {
    if (SOLVENT_NEGATION_BEFORE_RE.test(beforeWindow)) {
      return true;
    }
    if (SOLVENT_NEGATION_AFTER_RE.test(afterWindow)) {
      return true;
    }
    return false;
  }

  if (
    dimension === "rate_determining_step" &&
    FAST_NON_RDS_STEP_BEFORE_RE.test(beforeWindow) &&
    RDS_CONTEXT_CUE_RE.test(fullSentence)
  ) {
    return true;
  }

  if (!DOUBLE_NEGATION_RE.test(segment.text)) {
    const beforeMatch = EXCLUSION_BEFORE_RE.exec(beforeWindow);
    if (beforeMatch && beforeMatch.index !== undefined) {
      const prefixBeforeVerb = beforeWindow.slice(0, beforeMatch.index);
      // Passive voice ("X was ruled out and Y...") governs X on the left, not Y on the right
      if (!PASSIVE_AUX_PREFIX_RE.test(prefixBeforeVerb)) {
        return true;
      }
    }

    // Truncate afterWindow if an independent positive predicate precedes "and <NewSubject>"
    const independentAndIdx = afterWindow.search(
      /\b(?:is|are|was|were|acts?|serves?|drives?|mediates?|dominates?|proceeds?)\b[^,;]*?\band\b/i,
    );
    const effectiveAfterWindow =
      independentAndIdx >= 0
        ? afterWindow.slice(0, independentAndIdx)
        : afterWindow;

    if (EXCLUSION_AFTER_RE.test(effectiveAfterWindow)) {
      return true;
    }
  }

  return false;
}

function scanMechanisticDimension(params: {
  readonly dimension:
    | "reactive_oxygen_species"
    | "rate_determining_step"
    | "solvent_role";
  readonly dimensionLabel: string;
  readonly stanceSpecs: readonly StancePatternSpec[];
  readonly requireRdsCue: boolean;
  readonly papers: readonly NormalizedPaperRecord[];
}): MechanisticDimensionReport | undefined {
  const {
    dimension,
    dimensionLabel,
    stanceSpecs,
    requireRdsCue,
    papers,
  } = params;

  const citationsByStance = new Map<string, MechanisticEvidenceCitation[]>();
  const excludedMentions: ExcludedMechanisticMention[] = [];
  const mentioningRefKeys = new Set<string>();

  for (const spec of stanceSpecs) {
    citationsByStance.set(spec.stanceId, []);
  }

  for (const paper of papers) {
    if (paper.texts.length === 0) continue;

    const affirmedInPaper = new Map<
      string,
      { matchedTerm: string; snippet: string }
    >();
    const excludedInPaper = new Map<string, string>();

    for (const block of paper.texts) {
      const sentences = splitIntoSentences(block);

      for (const sentence of sentences) {
        if (requireRdsCue && !RDS_CONTEXT_CUE_RE.test(sentence)) {
          continue;
        }

        const subClauses = splitSentenceIntoSubClauses(sentence);

        for (const segment of subClauses) {
          for (const spec of stanceSpecs) {
            if (
              spec.excludeWholeClauseIfMatches?.some((re) =>
                re.test(segment.text),
              )
            ) {
              continue;
            }

            for (const pattern of spec.patterns) {
              const match = pattern.exec(segment.text);
              if (!match || match.index === undefined) {
                continue;
              }

              const matchStart = match.index;
              const matchEnd = matchStart + match[0].length;
              const negated = isClauseMatchNegated({
                dimension,
                segment,
                matchStart,
                matchEnd,
                fullSentence: sentence,
              });

              if (negated) {
                if (!excludedInPaper.has(spec.stanceId)) {
                  excludedInPaper.set(spec.stanceId, sentence);
                }
              } else if (!affirmedInPaper.has(spec.stanceId)) {
                affirmedInPaper.set(spec.stanceId, {
                  matchedTerm: cleanWhitespace(match[0]),
                  snippet: sentence,
                });
              }
              break;
            }
          }
        }
      }
    }

    for (const [stanceId, hit] of affirmedInPaper.entries()) {
      mentioningRefKeys.add(paper.refKey);
      citationsByStance.get(stanceId)?.push({
        sourceRef: paper.sourceRef,
        bracketedRef: paper.bracketedRef,
        paperTitle: paper.title,
        doi: paper.doi,
        year: paper.year,
        isRetracted: paper.isRetracted,
        matchedTerm: hit.matchedTerm,
        evidenceSnippet: hit.snippet,
      });
    }

    for (const [stanceId, snippet] of excludedInPaper.entries()) {
      // Only record as excluded if the same paper didn't explicitly affirm it elsewhere
      if (!affirmedInPaper.has(stanceId)) {
        const spec = stanceSpecs.find((s) => s.stanceId === stanceId);
        if (spec) {
          excludedMentions.push({
            stanceId,
            stanceLabel: spec.stanceLabel,
            sourceRef: paper.sourceRef,
            bracketedRef: paper.bracketedRef,
            evidenceSnippet: snippet,
          });
        }
      }
    }
  }

  if (mentioningRefKeys.size === 0) {
    return undefined;
  }

  const activeStances: MechanisticStanceClaimGroup[] = [];
  const allRetractedRefsSet = new Set<string>();

  for (const spec of stanceSpecs) {
    const citations = citationsByStance.get(spec.stanceId) ?? [];
    if (citations.length === 0) continue;

    const supportingRefs = citations.map((c) => c.bracketedRef);
    const retractedRefs = citations
      .filter((c) => c.isRetracted)
      .map((c) => c.bracketedRef);
    for (const ref of retractedRefs) {
      allRetractedRefsSet.add(ref);
    }

    activeStances.push({
      stanceId: spec.stanceId,
      stanceLabel: spec.stanceLabel,
      supportingRefs,
      retractedRefs,
      solelyBackedByRetracted:
        retractedRefs.length > 0 &&
        retractedRefs.length === supportingRefs.length,
      citations,
    });
  }

  if (activeStances.length === 0) {
    return undefined;
  }

  const totalMentioningPapers = mentioningRefKeys.size;
  let classification: DimensionConsensusClassification;
  if (totalMentioningPapers === 1) {
    classification = "single_report";
  } else if (activeStances.length === 1) {
    classification = "consensus";
  } else {
    classification = "contested";
  }

  const retractedRefs = [...allRetractedRefsSet];
  const taintedByRetraction = retractedRefs.length > 0;

  let summary: string;
  if (classification === "consensus") {
    const sole = activeStances[0]!;
    summary = `Consensus across ${totalMentioningPapers} papers on ${sole.stanceLabel} (${sole.supportingRefs.join(", ")})${taintedByRetraction ? ` — WARNING: includes retracted source(s) ${retractedRefs.join(", ")}` : ""}.`;
  } else if (classification === "contested") {
    const sideDescriptions = activeStances.map(
      (s) =>
        `${s.stanceLabel} (${s.supportingRefs.join(", ")}${s.solelyBackedByRetracted ? " — RETRACTED ONLY" : ""})`,
    );
    summary = `Contested across ${totalMentioningPapers} papers: ${sideDescriptions.join(" vs ")}.`;
  } else {
    const stanceNames = activeStances.map((s) => s.stanceLabel).join(" + ");
    const onlyRef = activeStances[0]!.supportingRefs[0]!;
    summary = `Single report (${onlyRef}) proposes ${stanceNames}${taintedByRetraction ? " — WARNING: source is RETRACTED" : ""}.`;
  }

  return {
    dimension,
    dimensionLabel,
    classification,
    totalMentioningPapers,
    stances: activeStances,
    excludedMentions,
    taintedByRetraction,
    retractedRefs,
    summary,
  };
}

function buildRetractionDimensionAndAlerts(params: {
  readonly papers: readonly NormalizedPaperRecord[];
  readonly mechanisticDimensions: readonly MechanisticDimensionReport[];
  readonly conditionCountByRefKey: ReadonlyMap<string, number>;
}): {
  readonly retractionDimension?: MechanisticDimensionReport;
  readonly alerts: readonly RetractionContaminationAlert[];
} {
  const { papers, mechanisticDimensions, conditionCountByRefKey } = params;

  const retractedPapers = papers.filter((p) => p.isRetracted);
  if (retractedPapers.length === 0) {
    return { retractionDimension: undefined, alerts: [] };
  }

  const activePapers = papers.filter((p) => !p.isRetracted);
  const alerts: RetractionContaminationAlert[] = [];

  for (const retractedPaper of retractedPapers) {
    const affectedDimensions: MechanisticConflictDimensionId[] = [
      "retraction_contamination",
    ];
    const affectedStanceLabels: string[] = [];
    const soleSupportStanceLabels: string[] = [];

    for (const dim of mechanisticDimensions) {
      let touchesDim = false;
      for (const stance of dim.stances) {
        const citedHere = stance.citations.some(
          (c) => normalizeRefKey(c.sourceRef) === retractedPaper.refKey,
        );
        if (citedHere) {
          touchesDim = true;
          affectedStanceLabels.push(
            `${dim.dimensionLabel}: ${stance.stanceLabel}`,
          );
          if (stance.solelyBackedByRetracted) {
            soleSupportStanceLabels.push(
              `${dim.dimensionLabel}: ${stance.stanceLabel}`,
            );
          }
        }
      }
      if (touchesDim) {
        affectedDimensions.push(dim.dimension);
      }
    }

    const affectedConditionCount =
      conditionCountByRefKey.get(retractedPaper.refKey) ?? 0;

    const detailParts: string[] = [];
    if (affectedStanceLabels.length > 0) {
      detailParts.push(`mechanistic claim(s) [${affectedStanceLabels.join("; ")}]`);
    }
    if (soleSupportStanceLabels.length > 0) {
      detailParts.push(
        `SOLE support for [${soleSupportStanceLabels.join("; ")}]`,
      );
    }
    if (affectedConditionCount > 0) {
      detailParts.push(
        `${affectedConditionCount} reaction condition row(s)`,
      );
    }
    if (detailParts.length === 0) {
      detailParts.push("corpus evidence passage");
    }

    const doiNote = retractedPaper.doi ? ` (DOI: ${retractedPaper.doi})` : "";
    const message = `CRITICAL RETRACTION CONTAMINATION: ${retractedPaper.bracketedRef} "${retractedPaper.title || "Untitled"}"${doiNote} is marked retracted and contaminates ${detailParts.join(", ")}.`;

    alerts.push({
      sourceRef: retractedPaper.sourceRef,
      bracketedRef: retractedPaper.bracketedRef,
      paperTitle: retractedPaper.title,
      doi: retractedPaper.doi,
      year: retractedPaper.year,
      severity: "critical",
      affectedDimensions,
      affectedStanceLabels,
      soleSupportStanceLabels,
      affectedConditionCount,
      message,
    });
  }

  const stances: MechanisticStanceClaimGroup[] = [];

  if (activePapers.length > 0) {
    stances.push({
      stanceId: "verified_active_literature",
      stanceLabel: "Active / Non-Retracted Evidence",
      supportingRefs: activePapers.map((p) => p.bracketedRef),
      retractedRefs: [],
      solelyBackedByRetracted: false,
      citations: activePapers.map((p) => ({
        sourceRef: p.sourceRef,
        bracketedRef: p.bracketedRef,
        paperTitle: p.title,
        doi: p.doi,
        year: p.year,
        isRetracted: false,
        matchedTerm: "active_publication",
        evidenceSnippet: cleanWhitespace(p.texts[0] ?? p.title),
      })),
    });
  }

  stances.push({
    stanceId: "retracted_contaminated_evidence",
    stanceLabel: "Retracted Paper Claim Contamination",
    supportingRefs: retractedPapers.map((p) => p.bracketedRef),
    retractedRefs: retractedPapers.map((p) => p.bracketedRef),
    solelyBackedByRetracted: true,
    citations: retractedPapers.map((p) => ({
      sourceRef: p.sourceRef,
      bracketedRef: p.bracketedRef,
      paperTitle: p.title,
      doi: p.doi,
      year: p.year,
      isRetracted: true,
      matchedTerm: "isRetracted=true",
      evidenceSnippet: cleanWhitespace(p.texts[0] ?? p.title),
    })),
  });

  const retractedRefList = retractedPapers.map((p) => p.bracketedRef);
  const retractionDimension: MechanisticDimensionReport = {
    dimension: "retraction_contamination",
    dimensionLabel: "Retraction Contamination Conflict",
    classification: "contested",
    totalMentioningPapers: papers.length,
    stances,
    excludedMentions: [],
    taintedByRetraction: true,
    retractedRefs: retractedRefList,
    summary: `Retraction contamination conflict: ${retractedRefList.join(", ")} is retracted and invalidates dependent claims${activePapers.length > 0 ? ` against active evidence (${activePapers.map((p) => p.bracketedRef).join(", ")})` : ""}.`,
  };

  return { retractionDimension, alerts };
}

// ============================================================================
// Grounded Markdown Summary Generator
// ============================================================================

function buildConflictSummaryMarkdown(params: {
  readonly analyzedPaperCount: number;
  readonly analyzedConditionCount: number;
  readonly overallVerdict: CrossPaperConflictReport["overallVerdict"];
  readonly dimensions: readonly MechanisticDimensionReport[];
  readonly quantitativeGroups: readonly QuantitativeConditionGroupAnalysis[];
  readonly outliers: readonly QuantitativeConditionOutlier[];
  readonly retractionAlerts: readonly RetractionContaminationAlert[];
}): string {
  const {
    analyzedPaperCount,
    analyzedConditionCount,
    overallVerdict,
    dimensions,
    quantitativeGroups,
    outliers,
    retractionAlerts,
  } = params;

  const lines: string[] = [
    "## Cross-Paper Scientific Consensus & Conflict Analysis",
    "",
    `- **Papers Analyzed**: ${analyzedPaperCount}`,
    `- **Condition Rows Analyzed**: ${analyzedConditionCount}`,
    `- **Overall Verdict**: \`${overallVerdict}\``,
  ];

  if (analyzedPaperCount === 0 && analyzedConditionCount === 0) {
    lines.push(
      "",
      "No literature passages or reaction condition rows were provided for analysis.",
    );
    return lines.join("\n");
  }

  if (retractionAlerts.length > 0) {
    lines.push("", "### Retraction Contamination Alerts");
    for (const alert of retractionAlerts) {
      lines.push(`- **${alert.bracketedRef}** — ${alert.message}`);
    }
  }

  lines.push("", "### Mechanistic Consensus vs Divergence Matrix");
  if (dimensions.length === 0) {
    lines.push(
      "No canonical mechanistic claims (reactive oxygen species, rate-determining step, solvent water role, or retraction contamination) were detected in the provided passages.",
    );
  } else {
    lines.push("| Dimension | Classification | Stances & Supporting Provenance |");
    lines.push("| :--- | :--- | :--- |");
    for (const dim of dimensions) {
      const stanceSummary = dim.stances
        .map((s) => {
          const retractBadge = s.solelyBackedByRetracted
            ? " *(RETRACTED ONLY)*"
            : s.retractedRefs.length > 0
              ? ` *(includes retracted ${s.retractedRefs.join(", ")})*`
              : "";
          return `**${s.stanceLabel}**: ${s.supportingRefs.join(", ")}${retractBadge}`;
        })
        .join(" vs ");
      lines.push(
        `| ${dim.dimensionLabel} | \`${dim.classification}\` | ${stanceSummary} |`,
      );
    }
  }

  if (quantitativeGroups.length > 0) {
    lines.push("", "### Quantitative Yield & Temperature Distribution");
    for (const group of quantitativeGroups) {
      lines.push(
        `- **${group.groupLabel}** (${group.rowCount} rows, ${group.distinctPaperCount} distinct papers):`,
      );
      if (group.yieldStats) {
        const ys = group.yieldStats;
        lines.push(
          `  - Yield: median **${ys.median}%**, IQR **${ys.iqr}%** (Q1 ${ys.q1}% – Q3 ${ys.q3}%), MAD **${ys.mad}%**, range ${ys.min}–${ys.max}%`,
        );
      }
      if (group.temperatureStats) {
        const ts = group.temperatureStats;
        lines.push(
          `  - Temperature: median **${ts.median} °C**, IQR **${ts.iqr} °C** (Q1 ${ts.q1} °C – Q3 ${ts.q3} °C), MAD **${ts.mad} °C**, range ${ts.min}–${ts.max} °C`,
        );
      }
    }
  }

  if (outliers.length > 0) {
    lines.push("", "### Flagged Quantitative Outliers");
    for (const outlier of outliers) {
      lines.push(`- ${outlier.summary}`);
    }
  } else if (analyzedConditionCount > 0) {
    lines.push(
      "",
      "No extreme quantitative yield or temperature outliers exceeded robust statistical thresholds.",
    );
  }

  return lines.join("\n");
}

// ============================================================================
// Main Entrypoint
// ============================================================================

/**
 * Performs 100% deterministic cross-paper mechanistic consensus/divergence
 * classification, robust statistical yield/temperature outlier detection
 * (median, IQR, MAD, modified z-score), and retraction contamination auditing.
 */
export function detectCrossPaperEvidenceConflicts(
  papers: readonly CrossPaperEvidenceInput[],
  conditions?: readonly ExtractedReactionConditionRow[],
  options?: CrossPaperConflictOptions,
): CrossPaperConflictReport;
export function detectCrossPaperEvidenceConflicts(
  input: CrossPaperConflictCallInput,
): CrossPaperConflictReport;
export function detectCrossPaperEvidenceConflicts(
  papersOrInput:
    | readonly CrossPaperEvidenceInput[]
    | CrossPaperConflictCallInput,
  maybeConditions?: readonly ExtractedReactionConditionRow[],
  maybeOptions?: CrossPaperConflictOptions,
): CrossPaperConflictReport {
  let rawPapers: readonly CrossPaperEvidenceInput[] = [];
  let rawConditions: readonly ExtractedReactionConditionRow[] = [];
  let rawOptions: CrossPaperConflictOptions | undefined;

  if (Array.isArray(papersOrInput)) {
    rawPapers = papersOrInput;
    rawConditions = Array.isArray(maybeConditions) ? maybeConditions : [];
    rawOptions = maybeOptions;
  } else if (papersOrInput && typeof papersOrInput === "object") {
    const callObj = papersOrInput as CrossPaperConflictCallInput;
    rawPapers = Array.isArray(callObj.papers) ? callObj.papers : [];
    rawConditions = Array.isArray(callObj.conditions) ? callObj.conditions : [];
    rawOptions = callObj.options;
  }

  const resolvedOptions: Required<CrossPaperConflictOptions> = {
    robustZThreshold:
      typeof rawOptions?.robustZThreshold === "number" &&
      Number.isFinite(rawOptions.robustZThreshold) &&
      rawOptions.robustZThreshold > 0
        ? rawOptions.robustZThreshold
        : DEFAULT_ROBUST_Z_THRESHOLD,
    minYieldAbsDeviationPercent:
      typeof rawOptions?.minYieldAbsDeviationPercent === "number" &&
      Number.isFinite(rawOptions.minYieldAbsDeviationPercent) &&
      rawOptions.minYieldAbsDeviationPercent >= 0
        ? rawOptions.minYieldAbsDeviationPercent
        : DEFAULT_MIN_YIELD_ABS_DEVIATION,
    minTemperatureAbsDeviationC:
      typeof rawOptions?.minTemperatureAbsDeviationC === "number" &&
      Number.isFinite(rawOptions.minTemperatureAbsDeviationC) &&
      rawOptions.minTemperatureAbsDeviationC >= 0
        ? rawOptions.minTemperatureAbsDeviationC
        : DEFAULT_MIN_TEMP_ABS_DEVIATION_C,
  };

  const paperIndex = buildNormalizedPaperIndex(rawPapers);

  const quantitative = analyzeQuantitativeConditionGroups(
    rawConditions,
    paperIndex,
    resolvedOptions,
  );

  const coreMechanisticDimensions: MechanisticDimensionReport[] = [];

  const rosDim = scanMechanisticDimension({
    dimension: "reactive_oxygen_species",
    dimensionLabel: "Active Reactive Oxygen / Radical Species",
    stanceSpecs: ROS_STANCES,
    requireRdsCue: false,
    papers: paperIndex.records,
  });
  if (rosDim) coreMechanisticDimensions.push(rosDim);

  const rdsDim = scanMechanisticDimension({
    dimension: "rate_determining_step",
    dimensionLabel: "Rate-Determining Step (RDS)",
    stanceSpecs: RDS_STANCES,
    requireRdsCue: true,
    papers: paperIndex.records,
  });
  if (rdsDim) coreMechanisticDimensions.push(rdsDim);

  const solventDim = scanMechanisticDimension({
    dimension: "solvent_role",
    dimensionLabel: "Solvent Role (Water Effect)",
    stanceSpecs: SOLVENT_ROLE_STANCES,
    requireRdsCue: false,
    papers: paperIndex.records,
  });
  if (solventDim) coreMechanisticDimensions.push(solventDim);

  const retractionAudit = buildRetractionDimensionAndAlerts({
    papers: paperIndex.records,
    mechanisticDimensions: coreMechanisticDimensions,
    conditionCountByRefKey: quantitative.conditionCountByRefKey,
  });

  const dimensions: MechanisticDimensionReport[] =
    retractionAudit.retractionDimension
      ? [...coreMechanisticDimensions, retractionAudit.retractionDimension]
      : coreMechanisticDimensions;

  const consensusCount = dimensions.filter(
    (d) => d.classification === "consensus",
  ).length;
  const contestedCount = dimensions.filter(
    (d) => d.classification === "contested",
  ).length;
  const singleReportCount = dimensions.filter(
    (d) => d.classification === "single_report",
  ).length;
  const outlierCount = quantitative.outliers.length;
  const hasRetractionContamination = retractionAudit.alerts.length > 0;
  const hasConflicts =
    contestedCount > 0 || outlierCount > 0 || hasRetractionContamination;

  let overallVerdict: CrossPaperConflictReport["overallVerdict"];
  if (paperIndex.records.length === 0 && rawConditions.length === 0) {
    overallVerdict = "no_evidence";
  } else if (hasRetractionContamination) {
    overallVerdict = "retraction_contaminated";
  } else if (hasConflicts) {
    overallVerdict = "conflicts_detected";
  } else {
    overallVerdict = "consensus_aligned";
  }

  const conflictSummaryMarkdown = buildConflictSummaryMarkdown({
    analyzedPaperCount: paperIndex.records.length,
    analyzedConditionCount: rawConditions.length,
    overallVerdict,
    dimensions,
    quantitativeGroups: quantitative.groups,
    outliers: quantitative.outliers,
    retractionAlerts: retractionAudit.alerts,
  });

  return {
    analyzedPaperCount: paperIndex.records.length,
    analyzedConditionCount: rawConditions.length,
    overallVerdict,
    hasConflicts,
    hasRetractionContamination,
    consensusCount,
    contestedCount,
    singleReportCount,
    outlierCount,
    dimensions,
    quantitativeGroups: quantitative.groups,
    outliers: quantitative.outliers,
    retractionAlerts: retractionAudit.alerts,
    conflictSummaryMarkdown,
  };
}
