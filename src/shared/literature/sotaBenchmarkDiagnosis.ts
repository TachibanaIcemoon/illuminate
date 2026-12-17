import {
  ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
  type LiteratureBenchmarkHandoffPayload,
  type LiteratureSotaPoint,
  type LiteratureVsMeasuredDiagnosis,
  type MeasuredExperimentPoint,
} from "./advancedLookupContracts.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";

export {
  ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
  type LiteratureBenchmarkHandoffPayload,
  type LiteratureSotaPoint,
  type LiteratureVsMeasuredDiagnosis,
  type MeasuredExperimentPoint,
};

const SESSION_STORAGE_KEY = "illuminate:pending-literature-benchmark-handoff";
const HANDOFF_TTL_MS = 120_000;

function roundTo(num: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function cleanWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = cleanWhitespace(value);
  return trimmed.length > 0 ? trimmed : undefined;
}

type PercentageMetricKind = "yield" | "conversion" | "selectivity" | "unknown";

interface ParsedPercentageToken {
  readonly value: number;
  readonly kind: PercentageMetricKind;
}

function classifyMetricKeyword(rawKeyword: string): PercentageMetricKind {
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
 * Deterministically parses yield/conversion vs selectivity numeric percentages (`0..100`)
 * from `row.yieldOrSelectivity`. Strictly requires an explicit `%` / `％` symbol and never
 * fabricates numbers when `%` is absent or out of `[0, 100]`.
 */
function parseYieldOrSelectivityPercentages(raw: string | undefined):
  | {
      readonly yieldPercent: number;
      readonly selectivityPercent?: number;
    }
  | undefined {
  if (!raw || !/[%％]/.test(raw)) {
    return undefined;
  }

  const pctRegex =
    /(?<![0-9.])([+-]?\d{1,4}(?:\.\d+)?)(?:(?:\s*[%％])?\s*(?:±|\+\/-)\s*(\d{1,4}(?:\.\d+)?)|\s*\(\s*(?:±|\+\/-)\s*(\d{1,4}(?:\.\d+)?)\s*\)|\s*(?:[-–~]|to)\s*([+-]?\d{1,4}(?:\.\d+)?))?\s*[%％](?:\s*\(\s*(?:±|\+\/-)\s*(\d{1,4}(?:\.\d+)?)\s*[%％]?\s*\))?/gi;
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
      rawMatches.push({
        start,
        end,
        value: roundTo(first, 2),
      });
    } else if (rangeSecondRaw !== undefined) {
      const second = Number(rangeSecondRaw);
      if (!Number.isFinite(second) || second < 0 || second > 100) {
        continue;
      }
      rawMatches.push({
        start,
        end,
        value: roundTo(Math.max(first, second), 2),
      });
    } else {
      rawMatches.push({
        start,
        end,
        value: roundTo(first, 2),
      });
    }
  }

  if (rawMatches.length === 0) {
    return undefined;
  }

  const tokens: ParsedPercentageToken[] = [];
  let prevConsumedEnd = 0;

  for (let i = 0; i < rawMatches.length; i++) {
    const current = rawMatches[i];
    const nextStart =
      i + 1 < rawMatches.length ? rawMatches[i + 1].start : raw.length;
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
        // Explicit prefix connector ("selectivity of 95%", "selectivity: 95%") belongs to next number
        treatAsSuffix = false;
      } else if (/^\s*$/.test(remainderToNext)) {
        // Pure whitespace between keyword and next number ("yield 84% selectivity 95%" vs "84% yield 95% selectivity")
        const nextEnd = rawMatches[i + 1].end;
        const afterNextStart =
          i + 2 < rawMatches.length ? rawMatches[i + 2].start : raw.length;
        const nextHasOwnSuffix = SUFFIX_METRIC_RE.test(
          raw.slice(nextEnd, afterNextStart),
        );
        if (nearestPrefix?.[1] || !nextHasOwnSuffix) {
          treatAsSuffix = false;
        }
      }
    }

    if (treatAsSuffix && suffixMatch?.[1]) {
      kind = classifyMetricKeyword(suffixMatch[1]);
      consumedEnd = current.end + suffixMatch[0].length;
    } else if (nearestPrefix?.[1]) {
      kind = classifyMetricKeyword(nearestPrefix[1]);
    }

    prevConsumedEnd = consumedEnd;
    tokens.push({ value: current.value, kind });
  }

  const yieldTokens = tokens.filter((t) => t.kind === "yield");
  const conversionTokens = tokens.filter((t) => t.kind === "conversion");
  const selectivityTokens = tokens.filter((t) => t.kind === "selectivity");
  const unknownTokens = tokens.filter((t) => t.kind === "unknown");

  const selectivityPercent =
    selectivityTokens.length > 0
      ? Math.max(...selectivityTokens.map((t) => t.value))
      : undefined;

  if (yieldTokens.length > 0) {
    return {
      yieldPercent: Math.max(...yieldTokens.map((t) => t.value)),
      selectivityPercent,
    };
  }
  if (conversionTokens.length > 0) {
    return {
      yieldPercent: Math.max(...conversionTokens.map((t) => t.value)),
      selectivityPercent,
    };
  }
  if (unknownTokens.length > 0) {
    return {
      yieldPercent: Math.max(...unknownTokens.map((t) => t.value)),
      selectivityPercent,
    };
  }
  if (selectivityPercent !== undefined) {
    return {
      yieldPercent: selectivityPercent,
      selectivityPercent,
    };
  }
  return undefined;
}

function parseOptionalTemperatureC(value: unknown, unitHint?: string): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (unitHint && /^k(?:elvin)?$/i.test(unitHint.trim()) && value >= 150) {
      return roundTo(value - 273.15, 1);
    }
    return value >= -150 && value <= 1500 ? roundTo(value, 1) : undefined;
  }
  if (typeof value === "string") {
    const trimmed = cleanWhitespace(value);
    if (!trimmed) return undefined;
    if (/^(?:r\.?t\.?|room\s+temp(?:erature)?|室温)$/i.test(trimmed)) {
      return 25;
    }
    const kelvinMatch = /^(\d{2,4}(?:\.\d+)?)\s*K$/i.exec(trimmed);
    if (kelvinMatch) {
      const k = Number(kelvinMatch[1]);
      return Number.isFinite(k) ? roundTo(k - 273.15, 1) : undefined;
    }
    const celsiusMatch =
      /^([+-]?\d{1,4}(?:\.\d+)?)\s*(?:°\s*C|℃|deg\s*C|C)?$/i.exec(trimmed);
    if (celsiusMatch) {
      const c = Number(celsiusMatch[1]);
      return Number.isFinite(c) && c >= -150 && c <= 1500
        ? roundTo(c, 1)
        : undefined;
    }
  }
  return undefined;
}

function parseOptionalTimeHours(value: unknown, unitHint?: string): number | undefined {
  const hintIsMinutes =
    typeof unitHint === "string" &&
    /^(?:min|mins|minutes?|分钟)$/i.test(unitHint.trim());

  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return hintIsMinutes ? roundTo(value / 60, 2) : roundTo(value, 2);
  }
  if (typeof value === "string") {
    const trimmed = cleanWhitespace(value);
    if (!trimmed) return undefined;
    const minMatch =
      /^(\d+(?:\.\d+)?)\s*(?:min|mins|minutes?|分钟)$/i.exec(trimmed);
    if (minMatch) {
      const mins = Number(minMatch[1]);
      return Number.isFinite(mins) && mins > 0 ? roundTo(mins / 60, 2) : undefined;
    }
    const hrMatch =
      /^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?|小时)?$/i.exec(trimmed);
    if (hrMatch) {
      const num = Number(hrMatch[1]);
      if (!Number.isFinite(num) || num <= 0) return undefined;
      return hintIsMinutes ? roundTo(num / 60, 2) : roundTo(num, 2);
    }
  }
  return undefined;
}

function parseBoundedPercentNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    if (Number.isFinite(value) && value >= 0 && value <= 100) {
      return roundTo(value, 2);
    }
    return undefined;
  }
  if (typeof value === "string") {
    const trimmed = cleanWhitespace(value);
    const match =
      /^([+-]?\d+(?:\.\d+)?)(?:\s*[%％]?\s*(?:±|\+\/-)\s*\d+(?:\.\d+)?)?\s*[%％]?$/.exec(
        trimmed,
      );
    if (match) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num >= 0 && num <= 100) {
        return roundTo(num, 2);
      }
    }
  }
  return undefined;
}

/**
 * 1. Extracts numeric literature SOTA benchmark points from grounded
 * `ExtractedReactionConditionRow[]` without fabricating percentages when `%` is absent.
 */
export function extractLiteratureSotaPoints(
  conditions: readonly ExtractedReactionConditionRow[],
): LiteratureSotaPoint[] {
  if (!Array.isArray(conditions)) {
    return [];
  }

  const points: LiteratureSotaPoint[] = [];

  for (let i = 0; i < conditions.length; i++) {
    const row = conditions[i];
    if (!row || typeof row !== "object") continue;

    const parsed = parseYieldOrSelectivityPercentages(row.yieldOrSelectivity);
    if (!parsed) continue;

    const sourceRef = asNonEmptyString(row.sourceRef) ?? `[#${i + 1}]`;
    const paperTitle = asNonEmptyString(row.paperTitle) ?? "Untitled Paper";
    const temperatureC =
      typeof row.temperatureC === "number" && Number.isFinite(row.temperatureC)
        ? roundTo(row.temperatureC, 1)
        : parseOptionalTemperatureC(row.temperatureRaw);
    const timeHours =
      typeof row.timeHours === "number" &&
      Number.isFinite(row.timeHours) &&
      row.timeHours > 0
        ? roundTo(row.timeHours, 2)
        : parseOptionalTimeHours(row.timeRaw);

    points.push({
      id: `lit-sota-${i + 1}`,
      sourceRef,
      paperTitle,
      ...(asNonEmptyString(row.doi) ? { doi: asNonEmptyString(row.doi) } : {}),
      ...(asNonEmptyString(row.catalyst)
        ? { catalyst: asNonEmptyString(row.catalyst) }
        : {}),
      ...(asNonEmptyString(row.solvent)
        ? { solvent: asNonEmptyString(row.solvent) }
        : {}),
      ...(temperatureC !== undefined ? { temperatureC } : {}),
      ...(timeHours !== undefined ? { timeHours } : {}),
      yieldPercent: parsed.yieldPercent,
      ...(parsed.selectivityPercent !== undefined
        ? { selectivityPercent: parsed.selectivityPercent }
        : {}),
    });
  }

  return points;
}

interface ExtractedFactors {
  readonly temperatureC?: number;
  readonly timeHours?: number;
  readonly solvent?: string;
  readonly catalyst?: string;
}

function extractFactorsFromMap(
  factorMap: Record<string, unknown> | undefined,
  variableUnits?: ReadonlyMap<string, string>,
): ExtractedFactors {
  if (!factorMap) return {};

  let temperatureC: number | undefined;
  let timeHours: number | undefined;
  let solvent: string | undefined;
  let catalyst: string | undefined;

  for (const [rawKey, rawVal] of Object.entries(factorMap)) {
    if (rawVal === undefined || rawVal === null || rawVal === "") continue;
    const key = rawKey.trim();
    const norm = key.toLowerCase().replace(/[\s_-]+/g, "");
    const unitHint = variableUnits?.get(key) ?? variableUnits?.get(key.toLowerCase());

    if (
      temperatureC === undefined &&
      (norm === "temperature" ||
        norm === "temperaturec" ||
        norm === "temp" ||
        norm === "tempc" ||
        norm === "reactiontemperature" ||
        norm === "reactiontemp" ||
        key === "T" ||
        key.includes("温度"))
    ) {
      temperatureC = parseOptionalTemperatureC(rawVal, unitHint);
      continue;
    }

    if (
      temperatureC === undefined &&
      (norm === "temperaturek" || norm === "tempk")
    ) {
      temperatureC = parseOptionalTemperatureC(rawVal, "K");
      continue;
    }

    if (
      timeHours === undefined &&
      (norm === "time" ||
        norm === "timehours" ||
        norm === "timeh" ||
        norm === "timehr" ||
        norm === "reactiontime" ||
        norm === "duration" ||
        norm === "durationhours" ||
        norm === "durationh" ||
        key.includes("时间"))
    ) {
      timeHours = parseOptionalTimeHours(rawVal, unitHint);
      continue;
    }

    if (
      timeHours === undefined &&
      (norm === "timemin" ||
        norm === "timemins" ||
        norm === "timeminutes" ||
        norm === "durationmin")
    ) {
      timeHours = parseOptionalTimeHours(rawVal, "min");
      continue;
    }

    if (
      solvent === undefined &&
      (norm === "solvent" ||
        norm === "solventtype" ||
        norm === "reactionsolvent" ||
        norm === "solventsystem" ||
        key.includes("溶剂"))
    ) {
      solvent = asNonEmptyString(String(rawVal));
      continue;
    }

    if (
      catalyst === undefined &&
      (norm === "catalyst" ||
        norm === "catalysttype" ||
        norm === "cat" ||
        norm === "photocatalyst" ||
        norm === "electrocatalyst" ||
        (key.includes("催化剂") && !key.includes("负载") && !key.includes("用量")))
    ) {
      catalyst = asNonEmptyString(String(rawVal));
      continue;
    }
  }

  return {
    ...(temperatureC !== undefined ? { temperatureC } : {}),
    ...(timeHours !== undefined ? { timeHours } : {}),
    ...(solvent !== undefined ? { solvent } : {}),
    ...(catalyst !== undefined ? { catalyst } : {}),
  };
}

function mergeFactors(
  primary: ExtractedFactors,
  fallback: ExtractedFactors,
): ExtractedFactors {
  const temperatureC = primary.temperatureC ?? fallback.temperatureC;
  const timeHours = primary.timeHours ?? fallback.timeHours;
  const solvent = primary.solvent ?? fallback.solvent;
  const catalyst = primary.catalyst ?? fallback.catalyst;
  return {
    ...(temperatureC !== undefined ? { temperatureC } : {}),
    ...(timeHours !== undefined ? { timeHours } : {}),
    ...(solvent !== undefined ? { solvent } : {}),
    ...(catalyst !== undefined ? { catalyst } : {}),
  };
}

function extractObjectivesFromMap(
  objectiveMap: Record<string, unknown> | undefined,
  campaignObjectives?: readonly unknown[],
): { yieldPercent?: number; selectivityPercent?: number } {
  if (!objectiveMap) return {};

  const entries = Object.entries(objectiveMap);
  let selectivityPercent: number | undefined;

  for (const [key, val] of entries) {
    const lower = key.toLowerCase();
    if (
      lower === "selectivity" ||
      lower === "selectivitypct" ||
      lower === "selectivitypercent" ||
      lower === "selectivity_pct" ||
      lower === "selectivity_percent" ||
      lower === "ee" ||
      lower === "eepct" ||
      lower.includes("selectivity") ||
      key.includes("选择性")
    ) {
      const parsed = parseBoundedPercentNumber(val);
      if (parsed !== undefined) {
        selectivityPercent = parsed;
        break;
      }
    }
  }

  // Priority 1: explicit yield / target_yield keys
  const priorityYieldKeys = [
    "yield",
    "target_yield",
    "targetyield",
    "yieldpct",
    "yieldpercent",
    "yield_pct",
    "yield_percent",
    "isolated_yield",
    "isolatedyield",
    "product_yield",
    "productyield",
  ];
  for (const targetKey of priorityYieldKeys) {
    const hit = entries.find(
      ([k]) => k.toLowerCase().replace(/[\s-]+/g, "_") === targetKey || k.toLowerCase().replace(/[\s_-]+/g, "") === targetKey.replace(/_/g, ""),
    );
    if (hit) {
      const parsed = parseBoundedPercentNumber(hit[1]);
      if (parsed !== undefined) {
        return { yieldPercent: parsed, selectivityPercent };
      }
    }
  }

  for (const [key, val] of entries) {
    if (/yield|产率|收率/i.test(key)) {
      const parsed = parseBoundedPercentNumber(val);
      if (parsed !== undefined) {
        return { yieldPercent: parsed, selectivityPercent };
      }
    }
  }

  // Priority 2: conversion keys
  for (const [key, val] of entries) {
    if (/^(?:conversion|conversion_?pct|conversion_?percent|conv)$/i.test(key) || /conversion|转化率/i.test(key)) {
      const parsed = parseBoundedPercentNumber(val);
      if (parsed !== undefined) {
        return { yieldPercent: parsed, selectivityPercent };
      }
    }
  }

  // Priority 3: first percentage objective declared on campaign.objectives
  if (Array.isArray(campaignObjectives)) {
    for (const rawObj of campaignObjectives) {
      const obj = asRecord(rawObj);
      if (!obj) continue;
      const metricKey =
        asNonEmptyString(obj.metric) ??
        asNonEmptyString(obj.key) ??
        asNonEmptyString(obj.name);
      if (!metricKey) continue;
      const unit = asNonEmptyString(obj.unit) ?? "";
      const label = asNonEmptyString(obj.label) ?? "";
      const isPercentObjective =
        /[%％]|pct|percent/i.test(unit) ||
        /[%％]|pct|percent|yield|conversion|efficiency|产率|收率|转化率|效率/i.test(
          `${metricKey} ${label}`,
        );
      if (isPercentObjective && metricKey in objectiveMap) {
        const parsed = parseBoundedPercentNumber(objectiveMap[metricKey]);
        if (parsed !== undefined) {
          return { yieldPercent: parsed, selectivityPercent };
        }
      }
    }
  }

  // Priority 4: first percentage-named objective key in objectiveValues (excluding impurity/byproduct/massBalance)
  for (const [key, val] of entries) {
    if (/impurity|byproduct|mass_?balance|outlier|std|error/i.test(key)) {
      continue;
    }
    if (/[%％]|pct|percent|efficiency|purity|ee/i.test(key)) {
      const parsed = parseBoundedPercentNumber(val);
      if (parsed !== undefined) {
        return { yieldPercent: parsed, selectivityPercent };
      }
    }
  }

  return { selectivityPercent };
}

/**
 * 2. Safely inspects a `UnifiedProjectSnapshot` (duck-typed across `campaigns`,
 * `spectrumResults`, `designs`, and `experiments`) and extracts real measured
 * experiment points deduplicated by `sampleId`.
 */
export function extractMeasuredPointsFromUnifiedSnapshot(
  snapshot: unknown,
): MeasuredExperimentPoint[] {
  const root = asRecord(snapshot);
  if (!root) {
    return [];
  }

  const points: MeasuredExperimentPoint[] = [];
  const seenSampleIds = new Set<string>();
  const conditionBySampleId = new Map<string, ExtractedFactors>();

  const registerSampleId = (id: string | undefined): void => {
    if (id) seenSampleIds.add(id.trim());
  };
  const isDuplicateSampleId = (...ids: Array<string | undefined>): boolean =>
    ids.some((id) => Boolean(id && seenSampleIds.has(id.trim())));

  // Pre-index factor conditions from designs[] and experiments[] so spectrum samples can inherit conditions
  const designs = Array.isArray(root.designs) ? root.designs : [];
  const designMeasuredCandidates: MeasuredExperimentPoint[] = [];

  for (let dIdx = 0; dIdx < designs.length; dIdx++) {
    const design = asRecord(designs[dIdx]);
    if (!design) continue;

    const unitMap = new Map<string, string>();
    if (Array.isArray(design.factors)) {
      for (const f of design.factors) {
        const rec = asRecord(f);
        const key = asNonEmptyString(rec?.key);
        const unit = asNonEmptyString(rec?.unit);
        if (key && unit) {
          unitMap.set(key, unit);
          unitMap.set(key.toLowerCase(), unit);
        }
      }
    }

    const fixedRecord: Record<string, unknown> = {};
    if (Array.isArray(design.fixedConditions)) {
      for (const fc of design.fixedConditions) {
        const rec = asRecord(fc);
        const key = asNonEmptyString(rec?.key);
        if (key && rec?.value !== undefined) {
          fixedRecord[key] = rec.value;
        }
      }
    }
    const fixedFactors = extractFactorsFromMap(fixedRecord, unitMap);

    const rows = Array.isArray(design.rows) ? design.rows : [];
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = asRecord(rows[rIdx]);
      if (!row) continue;
      const sampleId = asNonEmptyString(row.sampleId);
      const runId = asNonEmptyString(row.runId);
      const rowFactors = mergeFactors(
        extractFactorsFromMap(
          asRecord(row.factorValues) ?? asRecord(row.conditionValues),
          unitMap,
        ),
        fixedFactors,
      );
      if (sampleId) conditionBySampleId.set(sampleId, rowFactors);
      if (runId) conditionBySampleId.set(runId, rowFactors);

      // If a design row explicitly records a measured yield, hold as fallback if not in campaigns/spectrum
      const rowObj = extractObjectivesFromMap(
        asRecord(row.objectiveValues) ??
          asRecord(row.outputs) ??
          asRecord(row.measuredMetrics) ?? {
            yield:
              row.measuredYield ??
              row.yieldPercent ??
              row.yieldPct ??
              row.targetYieldPercent,
            selectivity: row.selectivityPercent ?? row.selectivityPct,
          },
      );
      if (rowObj.yieldPercent !== undefined) {
        const resolvedId = sampleId ?? runId ?? `design-${dIdx + 1}-row-${rIdx + 1}`;
        designMeasuredCandidates.push({
          runId: runId ?? resolvedId,
          label: asNonEmptyString(row.label) ?? resolvedId,
          source: "design",
          ...rowFactors,
          yieldPercent: rowObj.yieldPercent,
          ...(rowObj.selectivityPercent !== undefined
            ? { selectivityPercent: rowObj.selectivityPercent }
            : {}),
        });
      }
    }
  }

  const experiments = Array.isArray(root.experiments) ? root.experiments : [];
  for (const rawExp of experiments) {
    const exp = asRecord(rawExp);
    if (!exp || !Array.isArray(exp.samples)) continue;
    for (const rawSample of exp.samples) {
      const sample = asRecord(rawSample);
      if (!sample) continue;
      const sampleId = asNonEmptyString(sample.sampleId);
      if (sampleId && !conditionBySampleId.has(sampleId)) {
        conditionBySampleId.set(
          sampleId,
          extractFactorsFromMap(asRecord(sample.conditionValues)),
        );
      }
    }
  }

  // A. Extract measured observations from campaigns[].observations[]
  const campaigns = Array.isArray(root.campaigns) ? root.campaigns : [];
  for (let cIdx = 0; cIdx < campaigns.length; cIdx++) {
    const campaign = asRecord(campaigns[cIdx]);
    if (!campaign) continue;

    const campaignId =
      asNonEmptyString(campaign.campaignId) ??
      asNonEmptyString(campaign.id) ??
      `campaign-${cIdx + 1}`;
    const campaignObjectives = Array.isArray(campaign.objectives)
      ? campaign.objectives
      : undefined;

    const unitMap = new Map<string, string>();
    if (Array.isArray(campaign.variables)) {
      for (const v of campaign.variables) {
        const rec = asRecord(v);
        const key = asNonEmptyString(rec?.key);
        const unit = asNonEmptyString(rec?.unit);
        if (key && unit) {
          unitMap.set(key, unit);
          unitMap.set(key.toLowerCase(), unit);
        }
      }
    }

    const observations = Array.isArray(campaign.observations)
      ? campaign.observations
      : [];
    for (let oIdx = 0; oIdx < observations.length; oIdx++) {
      const obs = asRecord(observations[oIdx]);
      if (!obs) continue;

      // Exclude synthetic literature priors stored inside an optimization campaign
      if (obs.source === "literature") continue;

      const mergedObjMap: Record<string, unknown> = {
        ...(asRecord(obs.metrics) ?? {}),
        ...(asRecord(obs.outputs) ?? {}),
        ...(asRecord(obs.objectiveValues) ?? {}),
      };
      if (
        Object.keys(mergedObjMap).length === 0 &&
        (obs.yield !== undefined ||
          obs.yieldPercent !== undefined ||
          obs.yieldPct !== undefined ||
          obs.conversion !== undefined)
      ) {
        if (obs.yield !== undefined) mergedObjMap.yield = obs.yield;
        if (obs.yieldPercent !== undefined) mergedObjMap.yieldPercent = obs.yieldPercent;
        if (obs.yieldPct !== undefined) mergedObjMap.yieldPct = obs.yieldPct;
        if (obs.conversion !== undefined) mergedObjMap.conversion = obs.conversion;
      }

      const extractedObj = extractObjectivesFromMap(mergedObjMap, campaignObjectives);
      if (extractedObj.yieldPercent === undefined) continue;

      const sampleId = asNonEmptyString(obs.sampleId);
      const explicitRunId = asNonEmptyString(obs.runId);
      const observationId =
        asNonEmptyString(obs.observationId) ?? asNonEmptyString(obs.id);
      const resolvedRunId =
        explicitRunId ??
        sampleId ??
        observationId ??
        `${campaignId}-obs-${oIdx + 1}`;

      if (isDuplicateSampleId(sampleId, explicitRunId)) {
        continue;
      }
      registerSampleId(sampleId);
      registerSampleId(explicitRunId);
      registerSampleId(resolvedRunId);

      const mergedFactorRecord: Record<string, unknown> = {
        ...(asRecord(obs.conditionValues) ?? {}),
        ...(asRecord(obs.inputs) ?? {}),
        ...(asRecord(obs.factorValues) ?? {}),
      };
      const directFactors = extractFactorsFromMap(mergedFactorRecord, unitMap);
      const inheritedFactors =
        (sampleId ? conditionBySampleId.get(sampleId) : undefined) ??
        (explicitRunId ? conditionBySampleId.get(explicitRunId) : undefined) ??
        {};
      const factors = mergeFactors(directFactors, inheritedFactors);

      const label =
        asNonEmptyString(obs.label) ??
        asNonEmptyString(obs.sampleName) ??
        sampleId ??
        explicitRunId ??
        (typeof obs.roundNumber === "number"
          ? `Round ${obs.roundNumber} (${resolvedRunId})`
          : resolvedRunId);

      points.push({
        runId: resolvedRunId,
        label,
        source: "optimization",
        ...factors,
        yieldPercent: extractedObj.yieldPercent,
        ...(extractedObj.selectivityPercent !== undefined
          ? { selectivityPercent: extractedObj.selectivityPercent }
          : {}),
      });
    }
  }

  // B. Extract quantified yields from spectrumResults[] (samples[], quantifiedPeaks[], or targetYieldPercent)
  const spectrumResults = Array.isArray(root.spectrumResults)
    ? root.spectrumResults
    : [];
  for (let sIdx = 0; sIdx < spectrumResults.length; sIdx++) {
    const result = asRecord(spectrumResults[sIdx]);
    if (!result) continue;

    const resultId =
      asNonEmptyString(result.spectrumResultId) ??
      asNonEmptyString(result.id) ??
      `spectrum-${sIdx + 1}`;
    const pointSource: MeasuredExperimentPoint["source"] =
      result.source === "hplc" ? "hplc" : "spectrum";
    const resultFactors = extractFactorsFromMap(
      asRecord(result.conditionValues) ??
        asRecord(result.factorValues) ??
        result,
    );

    let addedFromResult = 0;

    // B1. samples[]
    if (Array.isArray(result.samples)) {
      for (let idx = 0; idx < result.samples.length; idx++) {
        const sample = asRecord(result.samples[idx]);
        if (!sample) continue;

        const sampleId =
          asNonEmptyString(sample.sampleId) ??
          asNonEmptyString(sample.runId) ??
          asNonEmptyString(sample.id) ??
          `${resultId}-sample-${idx + 1}`;

        if (isDuplicateSampleId(sampleId)) continue;

        const metricsRec = asRecord(sample.metrics);
        let yieldPercent =
          parseBoundedPercentNumber(sample.targetYieldPercent) ??
          parseBoundedPercentNumber(sample.yieldPercent) ??
          parseBoundedPercentNumber(sample.yieldPct) ??
          parseBoundedPercentNumber(sample.yield) ??
          parseBoundedPercentNumber(metricsRec?.yieldPct) ??
          parseBoundedPercentNumber(metricsRec?.yieldPercent) ??
          parseBoundedPercentNumber(metricsRec?.yield) ??
          parseBoundedPercentNumber(metricsRec?.conversionPct) ??
          parseBoundedPercentNumber(sample.conversion);

        let selectivityPercent =
          parseBoundedPercentNumber(sample.selectivityPercent) ??
          parseBoundedPercentNumber(sample.selectivityPct) ??
          parseBoundedPercentNumber(metricsRec?.selectivityPct) ??
          parseBoundedPercentNumber(metricsRec?.selectivityPercent);

        // Fallback to product peak yield inside sample.peaks[]
        if (yieldPercent === undefined && Array.isArray(sample.peaks)) {
          const productPeaks = sample.peaks
            .map(asRecord)
            .filter((p): p is Record<string, unknown> => Boolean(p))
            .filter(
              (p) =>
                p.compoundRole === "product" ||
                p.role === "product" ||
                p.isTarget === true ||
                p.yieldPct !== undefined ||
                p.yieldPercent !== undefined,
            );
          for (const peak of productPeaks) {
            const pYield =
              parseBoundedPercentNumber(peak.yieldPercent) ??
              parseBoundedPercentNumber(peak.yieldPct) ??
              parseBoundedPercentNumber(peak.targetYieldPercent);
            if (pYield !== undefined) {
              yieldPercent = pYield;
              selectivityPercent ??=
                parseBoundedPercentNumber(peak.selectivityPercent) ??
                parseBoundedPercentNumber(peak.selectivityPct);
              break;
            }
          }
        }

        if (yieldPercent === undefined) continue;

        registerSampleId(sampleId);
        const sampleFactors = mergeFactors(
          extractFactorsFromMap(
            asRecord(sample.conditionValues) ??
              asRecord(sample.factorValues) ??
              asRecord(sample.inputs) ??
              sample,
          ),
          mergeFactors(resultFactors, conditionBySampleId.get(sampleId) ?? {}),
        );

        points.push({
          runId: sampleId,
          label:
            asNonEmptyString(sample.sampleName) ??
            asNonEmptyString(sample.label) ??
            sampleId,
          source: pointSource,
          ...sampleFactors,
          yieldPercent,
          ...(selectivityPercent !== undefined ? { selectivityPercent } : {}),
        });
        addedFromResult++;
      }
    }

    // B2. quantifiedPeaks[]
    if (Array.isArray(result.quantifiedPeaks) && result.quantifiedPeaks.length > 0) {
      const validPeaks = result.quantifiedPeaks
        .map(asRecord)
        .filter((p): p is Record<string, unknown> => Boolean(p));

      const hasPerPeakSampleIds = validPeaks.some((p) =>
        Boolean(asNonEmptyString(p.sampleId) ?? asNonEmptyString(p.runId)),
      );

      if (hasPerPeakSampleIds) {
        for (let idx = 0; idx < validPeaks.length; idx++) {
          const peak = validPeaks[idx];
          if (
            peak.compoundRole &&
            peak.compoundRole !== "product" &&
            peak.role !== "product"
          ) {
            continue;
          }
          const peakSampleId =
            asNonEmptyString(peak.sampleId) ??
            asNonEmptyString(peak.runId) ??
            `${resultId}-peak-${idx + 1}`;
          if (isDuplicateSampleId(peakSampleId)) continue;

          const yieldPercent =
            parseBoundedPercentNumber(peak.targetYieldPercent) ??
            parseBoundedPercentNumber(peak.yieldPercent) ??
            parseBoundedPercentNumber(peak.yieldPct) ??
            parseBoundedPercentNumber(peak.yield);
          if (yieldPercent === undefined) continue;

          const selectivityPercent =
            parseBoundedPercentNumber(peak.selectivityPercent) ??
            parseBoundedPercentNumber(peak.selectivityPct);

          registerSampleId(peakSampleId);
          const peakFactors = mergeFactors(
            extractFactorsFromMap(
              asRecord(peak.conditionValues) ??
                asRecord(peak.factorValues) ??
                peak,
            ),
            mergeFactors(
              resultFactors,
              conditionBySampleId.get(peakSampleId) ?? {},
            ),
          );

          points.push({
            runId: peakSampleId,
            label:
              asNonEmptyString(peak.sampleName) ??
              asNonEmptyString(peak.label) ??
              asNonEmptyString(peak.compoundName) ??
              peakSampleId,
            source: pointSource,
            ...peakFactors,
            yieldPercent,
            ...(selectivityPercent !== undefined ? { selectivityPercent } : {}),
          });
          addedFromResult++;
        }
      } else {
        const parentSampleId =
          asNonEmptyString(result.sampleId) ??
          asNonEmptyString(result.runId) ??
          resultId;
        if (!isDuplicateSampleId(parentSampleId)) {
          const prioritized = [
            ...validPeaks.filter(
              (p) =>
                p.compoundRole === "product" ||
                p.role === "product" ||
                p.isTarget === true,
            ),
            ...validPeaks,
          ];
          for (const peak of prioritized) {
            const yieldPercent =
              parseBoundedPercentNumber(peak.targetYieldPercent) ??
              parseBoundedPercentNumber(peak.yieldPercent) ??
              parseBoundedPercentNumber(peak.yieldPct) ??
              parseBoundedPercentNumber(peak.yield);
            if (yieldPercent === undefined) continue;

            const selectivityPercent =
              parseBoundedPercentNumber(peak.selectivityPercent) ??
              parseBoundedPercentNumber(peak.selectivityPct);

            registerSampleId(parentSampleId);
            const factors = mergeFactors(
              extractFactorsFromMap(
                asRecord(peak.conditionValues) ??
                  asRecord(peak.factorValues) ??
                  peak,
              ),
              mergeFactors(
                resultFactors,
                conditionBySampleId.get(parentSampleId) ?? {},
              ),
            );
            points.push({
              runId: parentSampleId,
              label:
                asNonEmptyString(result.sampleName) ??
                asNonEmptyString(result.title) ??
                parentSampleId,
              source: pointSource,
              ...factors,
              yieldPercent,
              ...(selectivityPercent !== undefined
                ? { selectivityPercent }
                : {}),
            });
            addedFromResult++;
            break;
          }
        }
      }
    }

    // B3. Top-level targetYieldPercent (or direct yieldPercent on spectrumResult)
    if (addedFromResult === 0) {
      const directYield =
        parseBoundedPercentNumber(result.targetYieldPercent) ??
        parseBoundedPercentNumber(result.yieldPercent) ??
        parseBoundedPercentNumber(result.yieldPct);
      if (directYield !== undefined) {
        const sampleKey =
          asNonEmptyString(result.sampleId) ??
          asNonEmptyString(result.runId) ??
          resultId;
        if (!isDuplicateSampleId(sampleKey)) {
          registerSampleId(sampleKey);
          const selectivityPercent =
            parseBoundedPercentNumber(result.selectivityPercent) ??
            parseBoundedPercentNumber(result.selectivityPct);
          const factors = mergeFactors(
            resultFactors,
            conditionBySampleId.get(sampleKey) ?? {},
          );
          points.push({
            runId: sampleKey,
            label:
              asNonEmptyString(result.sampleName) ??
              asNonEmptyString(result.title) ??
              sampleKey,
            source: pointSource,
            ...factors,
            yieldPercent: directYield,
            ...(selectivityPercent !== undefined ? { selectivityPercent } : {}),
          });
        }
      }
    }
  }

  // C. Include any non-duplicate design rows that carried explicit measured yields
  for (const candidate of designMeasuredCandidates) {
    if (!isDuplicateSampleId(candidate.runId)) {
      registerSampleId(candidate.runId);
      points.push(candidate);
    }
  }

  return points;
}

function formatCitationBracket(sourceRef: string): string {
  const trimmed = cleanWhitespace(sourceRef);
  if (!trimmed) return "[文献基准]";
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed;
  }
  return `[${trimmed}]`;
}

function formatConditionSummary(point: {
  readonly catalyst?: string;
  readonly solvent?: string;
  readonly temperatureC?: number;
  readonly timeHours?: number;
  readonly selectivityPercent?: number;
}): string {
  const parts: string[] = [];
  if (point.catalyst) parts.push(point.catalyst);
  if (point.solvent) parts.push(point.solvent);
  if (point.temperatureC !== undefined) parts.push(`${point.temperatureC} °C`);
  if (point.timeHours !== undefined) parts.push(`${point.timeHours} h`);
  if (point.selectivityPercent !== undefined) {
    parts.push(`选择性 ${point.selectivityPercent}%`);
  }
  return parts.length > 0 ? parts.join(", ") : "未注明详细反应条件";
}

/**
 * CHEM21 / GSK Green Solvent Guide tier:
 * 3 = Recommended / Green, 2 = Problematic / Usable, 1 = Hazardous / Restricted, 0 = Unknown
 */
function classifySolventGreenTier(solvent: string): 0 | 1 | 2 | 3 {
  const s = solvent.toLowerCase();
  if (
    /\b(?:dmf|dimethylformamide|dmac|dimethylacetamide|nmp|dcm|ch2cl2|dichloromethane|dce|dichloroethane|dioxane|chcl3|chloroform|benzene|ccl4|hexane|thf\s*\/\s*dmf)\b|二氯甲烷|二氯乙烷|二氧六环|氯仿|苯/.test(
      s,
    )
  ) {
    return 1;
  }
  if (
    /\b(?:h2o|water|aqueous|etoh|ethanol|iproh|i-proh|isopropanol|2-propanol|etoac|ethyl\s+acetate|acetone|solvent-free|neat|dmc|dimethyl\s+carbonate)\b|水|乙醇|异丙醇|乙酸乙酯|丙酮|无溶剂|碳酸二甲酯/.test(
      s,
    )
  ) {
    return 3;
  }
  if (
    /\b(?:mecn|ch3cn|acetonitrile|meoh|ch3oh|methanol|thf|2-methf|tetrahydrofuran|toluene|dmso|acoh|acetic\s+acid)\b|乙腈|甲醇|四氢呋喃|甲苯|二甲基亚砜/.test(
      s,
    )
  ) {
    return 2;
  }
  return 0;
}

function normalizeSolventKey(solvent: string): string {
  const s = solvent.toLowerCase().trim();
  if (/\b(?:h2o|water|aqueous)\b|^水$|去离子水|纯水/.test(s)) return "h2o";
  if (/\b(?:mecn|ch3cn|acetonitrile)\b|乙腈/.test(s)) return "mecn";
  if (/\b(?:etoh|ethanol)\b|乙醇/.test(s)) return "etoh";
  if (/\b(?:meoh|ch3oh|methanol)\b|甲醇/.test(s)) return "meoh";
  if (/\b(?:iproh|i-proh|isopropanol|2-propanol)\b|异丙醇/.test(s)) return "iproh";
  if (/\b(?:dcm|ch2cl2|dichloromethane)\b|二氯甲烷/.test(s)) return "dcm";
  if (/\b(?:thf|tetrahydrofuran)\b|四氢呋喃/.test(s)) return "thf";
  if (/\btoluene\b|甲苯/.test(s)) return "toluene";
  return s.replace(/\s+/g, "");
}

function hasNobleMetal(catalyst: string): boolean {
  return /\b(?:Pd|Pt|Au|Rh|Ir|Ru|Ag)\b|Pd\(|Pt\(|RuCl|Rh\(|Ir\(/i.test(catalyst);
}

function hasEarthAbundantCatalyst(catalyst: string): boolean {
  return /\b(?:Fe|Cu|Ni|Co|Mn|Zn|TiO2|g-C3N4|CeO2|TEMPO)\b|FeCl|CuBr|CuCl|CuI|Cu\(|NiCl|Ni\(/i.test(
    catalyst,
  );
}

function pickBestPoint<
  T extends {
    readonly yieldPercent: number;
    readonly selectivityPercent?: number;
    readonly temperatureC?: number;
    readonly timeHours?: number;
  },
>(points: readonly T[]): T | undefined {
  if (points.length === 0) return undefined;
  return [...points].sort((a, b) => {
    if (b.yieldPercent !== a.yieldPercent) {
      return b.yieldPercent - a.yieldPercent;
    }
    const selDiff = (b.selectivityPercent ?? -1) - (a.selectivityPercent ?? -1);
    if (selDiff !== 0) return selDiff;
    const tempDiff = (a.temperatureC ?? Infinity) - (b.temperatureC ?? Infinity);
    if (tempDiff !== 0) return tempDiff;
    return (a.timeHours ?? Infinity) - (b.timeHours ?? Infinity);
  })[0];
}

/**
 * 3. Compares project measured observations against extracted literature SOTA
 * benchmark points, classifies SOTA gap status, generates actionable multi-axis
 * mildness/efficiency/greenness diagnostic insights, and drafts a publication-ready
 * manuscript Discussion comparison paragraph with `[sourceRef]` citations.
 */
export function diagnoseMeasuredVsLiteratureSota(options: {
  readonly topicTitle: string;
  readonly literaturePoints: readonly LiteratureSotaPoint[];
  readonly measuredPoints: readonly MeasuredExperimentPoint[];
}): LiteratureVsMeasuredDiagnosis {
  const topicTitle = cleanWhitespace(options.topicTitle || "") || "目标反应体系";
  const literaturePoints = Array.isArray(options.literaturePoints)
    ? options.literaturePoints
    : [];
  const measuredPoints = Array.isArray(options.measuredPoints)
    ? options.measuredPoints
    : [];

  const bestLit = pickBestPoint(literaturePoints);
  const bestMeasured = pickBestPoint(measuredPoints);

  const literatureBestYield = bestLit ? roundTo(bestLit.yieldPercent, 2) : 0;
  const literatureBestRef = bestLit ? bestLit.sourceRef : "";
  const literatureBestConditionSummary = bestLit
    ? formatConditionSummary(bestLit)
    : "暂无已提取的文献 SOTA 条件";

  const bestCite = bestLit ? formatCitationBracket(bestLit.sourceRef) : "[文献基准]";
  const allUniqueCites = [
    ...new Set(literaturePoints.map((p) => formatCitationBracket(p.sourceRef))),
  ];

  if (!bestMeasured) {
    const insights: string[] = [];
    if (bestLit) {
      insights.push(
        `已检索提炼 ${literaturePoints.length} 条文献 SOTA 基准点，最高报道产率为 ${literatureBestYield}% ${bestCite}（条件：${literatureBestConditionSummary}）。`,
      );
      insights.push(
        `当前项目尚未录入实测产率数据（/optimization 或 /spectrum），建议点击推送 SOTA 基准至条件优化以启动首轮实验对标。`,
      );
    } else {
      insights.push(
        "当前尚未检出包含明确产率百分比的文献 SOTA 数据，也暂无项目实测产率记录。",
      );
    }

    const litYieldValues = literaturePoints.map((p) => roundTo(p.yieldPercent, 2));
    const minLitYield =
      litYieldValues.length > 0 ? Math.min(...litYieldValues) : 0;
    const rangeClause =
      litYieldValues.length > 1 && minLitYield < literatureBestYield
        ? `介于 ${minLitYield}%–${literatureBestYield}%（${allUniqueCites.join(", ")}）`
        : `达到 ${literatureBestYield}% ${bestCite}`;

    const discussionDraftParagraph = bestLit
      ? `针对「${topicTitle}」，代表性文献报道的目标产率${rangeClause}，其中当前文献最优 SOTA 基准在 ${literatureBestConditionSummary} 条件下取得 ${literatureBestYield}% 产率 ${bestCite}。上述文献基准条件已确立了关键温度、时间与催化溶剂窗口，可作为本研究实验设计与多目标贝叶斯条件优化的对标基线。`
      : `针对「${topicTitle}」，当前检索集合中尚未提取到明确的定量产率基准，后续补充全文或支撑信息（SI）实验表后可生成文献 SOTA 对标讨论段落。`;

    return {
      topicTitle,
      literatureBestYield,
      literatureBestRef,
      literatureBestConditionSummary,
      status: "no_measured_data",
      diagnosticInsights: insights,
      discussionDraftParagraph,
      literaturePoints,
      measuredPoints,
    };
  }

  const measuredBestYield = roundTo(bestMeasured.yieldPercent, 2);
  const measuredBestRunId = bestMeasured.runId;
  const measuredBestConditionSummary = formatConditionSummary(bestMeasured);
  const yieldDeltaPercent = roundTo(measuredBestYield - literatureBestYield, 2);

  let status: LiteratureVsMeasuredDiagnosis["status"];
  if (!bestLit) {
    status = "approaching_sota";
  } else if (yieldDeltaPercent >= 0.5) {
    status = "surpassed_sota";
  } else if (yieldDeltaPercent >= -5) {
    status = "approaching_sota";
  } else {
    status = "gap_identified";
  }

  const signedDelta =
    yieldDeltaPercent >= 0 ? `+${yieldDeltaPercent}%` : `${yieldDeltaPercent}%`;
  const insights: string[] = [];

  if (!bestLit) {
    insights.push(
      `本项目实测最优产率达 ${measuredBestYield}%（实验 ${measuredBestRunId}：${measuredBestConditionSummary}）；当前尚未导入文献定量产率基准点，导入后即可自动计算 SOTA 差值。`,
    );
  } else if (status === "surpassed_sota") {
    insights.push(
      `产率超越文献 SOTA：实测最优产率 ${measuredBestYield}%（实验 ${measuredBestRunId}）较文献最高基准 ${literatureBestYield}% ${bestCite} 提升 ${signedDelta}。`,
    );
  } else if (status === "approaching_sota") {
    insights.push(
      `产率逼近文献 SOTA：实测最优产率 ${measuredBestYield}%（实验 ${measuredBestRunId}）与文献最高基准 ${literatureBestYield}% ${bestCite} 差值为 ${signedDelta}，已进入高水平窗口，建议在最优邻域加密采样确认重现性。`,
    );
  } else {
    insights.push(
      `识别到产率差距：实测最优产率 ${measuredBestYield}%（实验 ${measuredBestRunId}）较文献 SOTA 基准 ${literatureBestYield}% ${bestCite} 相差 ${signedDelta}，建议针对转化不完全或副反应路径开展因子排查。`,
    );
  }

  const conditionHighlightsForDiscussion: string[] = [];

  // Temperature mildness comparison
  if (
    bestLit?.temperatureC !== undefined &&
    bestMeasured.temperatureC !== undefined
  ) {
    const tempDiff = roundTo(bestMeasured.temperatureC - bestLit.temperatureC, 1);
    if (tempDiff < 0) {
      insights.push(
        `实测在更温和温度 (${bestMeasured.temperatureC} °C vs 文献 ${bestLit.temperatureC} °C) 下运行（降低 ${Math.abs(tempDiff)} °C），有利于降低能耗与热诱导副反应${
          status === "gap_identified"
            ? `；若受动力学活化限制，可尝试向 ${bestLit.temperatureC} °C 梯度升温以弥合产率差距`
            : ""
        }。`,
      );
      conditionHighlightsForDiscussion.push(
        `更温和的反应温度（${bestMeasured.temperatureC} °C vs ${bestLit.temperatureC} °C）`,
      );
    } else if (tempDiff > 0) {
      insights.push(
        `实测反应温度高于文献基准 (${bestMeasured.temperatureC} °C vs 文献 ${bestLit.temperatureC} °C，高出 ${tempDiff} °C)，建议考察高活性配体或催化剂负载以降低反应温度需求。`,
      );
    } else {
      insights.push(
        `实测反应温度与文献 SOTA 保持一致 (${bestMeasured.temperatureC} °C vs 文献 ${bestLit.temperatureC} °C)。`,
      );
    }
  }

  // Reaction time efficiency comparison
  if (bestLit?.timeHours !== undefined && bestMeasured.timeHours !== undefined) {
    const timeDiff = roundTo(bestMeasured.timeHours - bestLit.timeHours, 2);
    if (timeDiff < 0 && bestMeasured.timeHours > 0) {
      const speedup = roundTo(bestLit.timeHours / bestMeasured.timeHours, 1);
      insights.push(
        `反应时间效率提升：实测仅需 ${bestMeasured.timeHours} h（vs 文献 ${bestLit.timeHours} h，效率提升约 ${speedup}×）${
          status === "gap_identified"
            ? `；建议补充延长反应时间至 ${bestLit.timeHours} h 的对照实验以区分动力学未达平衡与选择性损失`
            : ""
        }。`,
      );
      conditionHighlightsForDiscussion.push(
        `更短的反应时间（${bestMeasured.timeHours} h vs ${bestLit.timeHours} h）`,
      );
    } else if (timeDiff > 0) {
      insights.push(
        `实测反应时间较文献延长 (${bestMeasured.timeHours} h vs 文献 ${bestLit.timeHours} h)，建议优化传质搅拌、底物浓度或催化剂当量以缩短反应周期。`,
      );
    } else {
      insights.push(
        `反应时间与文献基准一致 (${bestMeasured.timeHours} h vs 文献 ${bestLit.timeHours} h)。`,
      );
    }
  }

  // Space-time productivity (%/h hourly yield rate) comparison
  if (
    bestLit &&
    bestLit.timeHours !== undefined &&
    Number.isFinite(bestLit.timeHours) &&
    bestLit.timeHours > 0 &&
    bestMeasured.timeHours !== undefined &&
    Number.isFinite(bestMeasured.timeHours) &&
    bestMeasured.timeHours > 0
  ) {
    const measuredHourlyRate =
      bestMeasured.yieldPercent / bestMeasured.timeHours;
    const litHourlyRate = bestLit.yieldPercent / bestLit.timeHours;
    if (
      litHourlyRate > 0 &&
      measuredHourlyRate > 0 &&
      measuredHourlyRate >= litHourlyRate * (1.15 - 1e-9)
    ) {
      const productivityRatio = measuredHourlyRate / litHourlyRate;
      insights.push(
        `时空产率优势：实测单位时间效率达 ${roundTo(measuredHourlyRate, 1).toFixed(1)} %/h，为文献 SOTA 基准（${roundTo(litHourlyRate, 1).toFixed(1)} %/h）的 ${roundTo(productivityRatio, 1).toFixed(1)}× 倍。`,
      );
    }
  }

  // Solvent sustainability comparison
  if (bestLit?.solvent && bestMeasured.solvent) {
    const measuredTier = classifySolventGreenTier(bestMeasured.solvent);
    const litTier = classifySolventGreenTier(bestLit.solvent);
    const sameSolvent =
      normalizeSolventKey(bestMeasured.solvent) ===
      normalizeSolventKey(bestLit.solvent);

    if (!sameSolvent) {
      if (measuredTier > litTier && measuredTier >= 2 && litTier > 0) {
        insights.push(
          `溶剂可持续性更优：实测采用绿色优选溶剂 ${bestMeasured.solvent} 替代文献中的 ${bestLit.solvent}，显著降低挥发性有机溶剂毒性与环境负担。`,
        );
        conditionHighlightsForDiscussion.push(
          `更具绿色可持续性的溶剂体系（${bestMeasured.solvent} 替代 ${bestLit.solvent}）`,
        );
      } else if (measuredTier > 0 && litTier > measuredTier) {
        insights.push(
          `溶剂可持续性改进空间：实测当前采用 ${bestMeasured.solvent}，而文献已在更绿色溶剂 ${bestLit.solvent} 中实现高产率 ${bestCite}，建议纳入绿色溶剂替换筛选。`,
        );
      } else {
        insights.push(
          `溶剂体系差异：实测使用 ${bestMeasured.solvent}（vs 文献 ${bestLit.solvent}），介电常数与溶解度差异可能影响关键中间体稳定性。`,
        );
      }
    } else if (measuredTier === 3) {
      insights.push(
        `溶剂体系与文献一致采用绿色溶剂 (${bestMeasured.solvent})，兼具良好的合成可持续性。`,
      );
    }
  }

  // Catalyst differences comparison
  if (bestLit?.catalyst && bestMeasured.catalyst) {
    if (
      bestMeasured.catalyst.trim().toLowerCase() !==
      bestLit.catalyst.trim().toLowerCase()
    ) {
      if (
        hasEarthAbundantCatalyst(bestMeasured.catalyst) &&
        !hasNobleMetal(bestMeasured.catalyst) &&
        hasNobleMetal(bestLit.catalyst)
      ) {
        insights.push(
          `催化剂成本与资源优势：实测采用丰产非贵金属催化体系 (${bestMeasured.catalyst}) 对标文献贵金属催化剂 (${bestLit.catalyst})。`,
        );
        conditionHighlightsForDiscussion.push(
          `丰产非贵金属催化体系（${bestMeasured.catalyst} vs ${bestLit.catalyst}）`,
        );
      } else {
        insights.push(
          `催化剂体系差异：实测采用 ${bestMeasured.catalyst}（文献 SOTA 为 ${bestLit.catalyst} ${bestCite}），可进一步考察配体电子效应与活性位点转化频率。`,
        );
      }
    }
  }

  // Selectivity parity / advantage comparison if both have selectivityPercent
  if (
    bestLit?.selectivityPercent !== undefined &&
    bestMeasured.selectivityPercent !== undefined
  ) {
    const selDelta = roundTo(
      bestMeasured.selectivityPercent - bestLit.selectivityPercent,
      2,
    );
    const selSign = selDelta >= 0 ? `+${selDelta}%` : `${selDelta}%`;
    if (selDelta >= 0.5) {
      insights.push(
        `选择性对标：实测选择性 ${bestMeasured.selectivityPercent}% vs 文献 ${bestLit.selectivityPercent}%（Δ = ${selSign}），兼具选择性优势（ΔSelectivity = ${selSign}），有效抑制竞争副反应。`,
      );
    } else if (selDelta > -0.5) {
      insights.push(
        `选择性对标：实测选择性 ${bestMeasured.selectivityPercent}% vs 文献 ${bestLit.selectivityPercent}%（Δ = ${selSign}），与文献 SOTA 选择性持平（ΔSelectivity = ${selSign}），主产物路径专一性稳健。`,
      );
    } else {
      insights.push(
        `选择性对标：实测选择性 ${bestMeasured.selectivityPercent}% vs 文献 ${bestLit.selectivityPercent}%（Δ = ${selSign}），存在选择性优化空间（ΔSelectivity = ${selSign}），建议调控温度或停留时间以抑制过度反应。`,
      );
    }
  }

  // Build publication-grade manuscript Discussion draft paragraph
  let discussionDraftParagraph: string;
  if (!bestLit) {
    discussionDraftParagraph = `在「${topicTitle}」的条件筛选中，本研究共完成 ${measuredPoints.length} 组实测实验，其中最优实验 ${measuredBestRunId} 在 ${measuredBestConditionSummary} 条件下获得 ${measuredBestYield}% 的目标产率，为后续深入机理分析与文献对标提供了可靠的实验基线。`;
  } else {
    const litYieldValues = literaturePoints.map((p) => roundTo(p.yieldPercent, 2));
    const minLitYield = Math.min(...litYieldValues);
    const litLandscapeSentence =
      literaturePoints.length > 1 && minLitYield < literatureBestYield
        ? `围绕「${topicTitle}」，既往文献报道的代表性产率分布于 ${minLitYield}%–${literatureBestYield}%（${allUniqueCites.join(", ")}），其中文献最优 SOTA 基准在 ${literatureBestConditionSummary} 条件下达到 ${literatureBestYield}% ${bestCite}。`
        : `围绕「${topicTitle}」，文献已报道的代表性 SOTA 基准在 ${literatureBestConditionSummary} 条件下取得 ${literatureBestYield}% 产率 ${bestCite}。`;

    const mildnessClause =
      conditionHighlightsForDiscussion.length > 0
        ? `尤为重要的是，本体系在${conditionHighlightsForDiscussion.join("、")}下运行，兼具温和操作窗口与绿色合成优势。`
        : "";

    if (status === "surpassed_sota") {
      discussionDraftParagraph = `${litLandscapeSentence}相比之下，本研究在优选条件（${measuredBestRunId}：${measuredBestConditionSummary}）下实现了 ${measuredBestYield}% 的实测产率，较文献 SOTA 基准提升 ${signedDelta} ${bestCite}。${
        mildnessClause ||
        "上述结果验证了本研究优化反应窗口在提升目标产物收率与抑制竞争副反应方面的有效性。"
      }`;
    } else if (status === "approaching_sota") {
      discussionDraftParagraph = `${litLandscapeSentence}本研究在当前最优实验条件（${measuredBestRunId}：${measuredBestConditionSummary}）下获得了 ${measuredBestYield}% 的实测产率（与文献最优值差值为 ${signedDelta} ${bestCite}），整体转化水平已达到或逼近文献 SOTA 基准。${
        mildnessClause ||
        "这表明当前催化与溶剂参数空间具有稳健的重现性与进一步精细寻优潜力。"
      }`;
    } else {
      discussionDraftParagraph = `${litLandscapeSentence}目前本研究在实验 ${measuredBestRunId}（${measuredBestConditionSummary}）中测得最高产率为 ${measuredBestYield}%，较文献 SOTA 基准尚存 ${Math.abs(yieldDeltaPercent)}% 的提升空间（Δ = ${signedDelta}）${bestCite}。${
        conditionHighlightsForDiscussion.length > 0
          ? `考虑到本实验采用了${conditionHighlightsForDiscussion.join("及")}，上述差距主要源于温和条件下的动力学转化阈值，后续可通过贝叶斯条件优化针对温度、停留时间与催化活性位点配比开展系统寻优。`
          : "对比双方反应参数可知，催化体系活性、溶剂化环境及传质动力学差异是潜在限制因素，后续将在文献 SOTA 窗口附近开展多变量贝叶斯条件优化以弥合产率差距。"
      }`;
    }
  }

  return {
    topicTitle,
    literatureBestYield,
    literatureBestRef,
    literatureBestConditionSummary,
    measuredBestYield,
    measuredBestRunId,
    measuredBestConditionSummary,
    ...(bestLit ? { yieldDeltaPercent } : {}),
    status,
    diagnosticInsights: insights,
    discussionDraftParagraph,
    literaturePoints,
    measuredPoints,
  };
}

let pendingBenchmarkHandoff: LiteratureBenchmarkHandoffPayload | undefined;

function isFreshHandoffPayload(
  payload: LiteratureBenchmarkHandoffPayload | undefined,
): payload is LiteratureBenchmarkHandoffPayload {
  if (!payload || typeof payload !== "object") return false;
  if (
    typeof payload.createdAt !== "number" ||
    !Number.isFinite(payload.createdAt)
  ) {
    return false;
  }
  return Date.now() - payload.createdAt < HANDOFF_TTL_MS;
}

/**
 * 4a. Stores a `LiteratureBenchmarkHandoffPayload` in memory + `sessionStorage`
 * (`"illuminate:pending-literature-benchmark-handoff"`, 120s TTL) and dispatches
 * `CustomEvent(ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT, { detail: payload })`.
 */
export function requestLiteratureBenchmarkHandoff(
  payload: LiteratureBenchmarkHandoffPayload,
): void {
  pendingBenchmarkHandoff = payload;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage?.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify(payload),
      );
    } catch {
      /* sessionStorage optional in restricted contexts */
    }
    try {
      if (
        typeof window.dispatchEvent === "function" &&
        typeof CustomEvent !== "undefined"
      ) {
        window.dispatchEvent(
          new CustomEvent<LiteratureBenchmarkHandoffPayload>(
            ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
            { detail: payload },
          ),
        );
      }
    } catch {
      /* ignore synthetic environment event dispatch errors */
    }
  }
}

/**
 * 4b. Consumes and clears the pending `LiteratureBenchmarkHandoffPayload` from
 * memory or `sessionStorage` if still within its 120-second TTL.
 */
export function consumeLiteratureBenchmarkHandoff():
  | LiteratureBenchmarkHandoffPayload
  | undefined {
  let candidate = pendingBenchmarkHandoff;
  pendingBenchmarkHandoff = undefined;

  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage?.getItem(SESSION_STORAGE_KEY);
      window.sessionStorage?.removeItem(SESSION_STORAGE_KEY);
      if (!candidate && raw) {
        candidate = JSON.parse(raw) as LiteratureBenchmarkHandoffPayload;
      }
    } catch {
      /* ignore malformed sessionStorage */
    }
  }

  return isFreshHandoffPayload(candidate) ? candidate : undefined;
}
