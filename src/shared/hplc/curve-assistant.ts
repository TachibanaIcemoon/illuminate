/**
 * Natural-language HPLC curve assistant.
 *
 * Shared (renderer + chat skill) engine that turns a Chinese/English prompt such as
 * “生成二苯甲醇的产率随着各个pdf编号的曲线” into a verified, fully computed curve.
 * DeepSeek (or any LLM) only ever proposes a {@link HplcCurveSpec}; every number shown to
 * the user is recomputed here from the dataset so the model can never invent values.
 */
import type { HplcStatisticsPresetInput } from "./statistics-layout.js";
import { statisticsCompoundKey } from "./statistics-template.js";
import { hplcTrendData, type HplcTrendIndicator, type HplcTrendSample } from "./trends.js";
import type { HplcBatch } from "./types.js";

// ---------------------------------------------------------------------------
// Public contract
// ---------------------------------------------------------------------------

export interface HplcCurveSeriesSpec {
  /** "yieldPct" | "conversionPct" | "remainingPct" | "concentrationMgMl" | "massMg" | "area" | "retentionMin" | "selectivityPct" | workbook indicator id */
  metric: string;
  /** Matched via statisticsCompoundKey() + Chinese/English aliases. */
  compound?: string;
  label?: string;
}

export interface HplcCurveSpec {
  title?: string;
  chartKind: "line" | "bar" | "scatter";
  xAxis: "sample" | "file" | "group";
  /** 1..6 series (multi-compound & cross-percentage overlay). */
  series: HplcCurveSeriesSpec[];
  /** Matches sample.group OR inferred prefix (e.g. ["329A", "329A-A", "330A"]). */
  groups?: string[];
  /** Optional substring filter on sample/file ID. */
  sampleQuery?: string;
  includeExcluded?: boolean;
  /** Moving-average / linear regression overlay. */
  showTrendline?: boolean;
}

export interface HplcCurveCommentary {
  headline: string;
  findings: string[];
  anomalies: string[];
  limitations: string[];
  source: "ai" | "local";
  model?: string;
}

export const HPLC_CURVE_METRICS = {
  yieldPct: { label: "产率 (%)", short: "产率", percentage: true, digits: 2, unit: "%" },
  conversionPct: { label: "转化率 (%)", short: "转化率", percentage: true, digits: 2, unit: "%" },
  remainingPct: { label: "剩余量 (%)", short: "剩余量", percentage: true, digits: 2, unit: "%" },
  selectivityPct: { label: "选择性 (%)", short: "选择性", percentage: true, digits: 2, unit: "%" },
  concentrationMgMl: { label: "HPLC 浓度 (mg/mL)", short: "浓度", percentage: false, digits: 5, unit: "mg/mL" },
  massMg: { label: "反应液总质量 (mg)", short: "质量", percentage: false, digits: 4, unit: "mg" },
  amountMmol: { label: "物质的量 (mmol)", short: "物质的量", percentage: false, digits: 6, unit: "mmol" },
  area: { label: "峰面积", short: "峰面积", percentage: false, digits: 3, unit: "" },
  retentionMin: { label: "保留时间 (min)", short: "保留时间", percentage: false, digits: 3, unit: "min" },
  totalArea: { label: "总峰面积", short: "总峰面积", percentage: false, digits: 3, unit: "" },
  peakCount: { label: "峰数", short: "峰数", percentage: false, digits: 0, unit: "" },
  largestArea: { label: "最大峰面积", short: "最大峰面积", percentage: false, digits: 3, unit: "" },
  largestRetention: { label: "最大峰 RT (min)", short: "最大峰RT", percentage: false, digits: 3, unit: "min" },
} as const;

export type HplcCurveMetric = keyof typeof HPLC_CURVE_METRICS;

/** Metrics that belong to the whole sample (substrate based), not to a single product. */
const sampleLevelMetrics = new Set<string>(["conversionPct", "remainingPct", "totalArea", "peakCount", "largestArea", "largestRetention"]);

export interface HplcCurveDatasetSample {
  id: string;
  label: string;
  path: string;
  /** File name without directories (used for xAxis = "file"). */
  file: string;
  group?: string;
  inferredGroup?: string;
  excluded: boolean;
  review?: string;
  detail?: string;
}

export interface HplcCurveDatasetSeries {
  id: string;
  title: string;
  /** statisticsCompoundKey of the compound; undefined for compound-less (sample-level) series. */
  compound?: string;
  values: (number | undefined)[];
  displayValues?: (string | undefined)[];
}

export interface HplcCurveDatasetIndicator {
  id: string;
  /** Canonical metric (HplcCurveMetric) or the raw indicator id for unknown workbook columns. */
  metric: string;
  label: string;
  digits: number;
  percentage: boolean;
  series: HplcCurveDatasetSeries[];
}

export interface HplcCurveDatasetCompound {
  key: string;
  title: string;
  role?: "substrate" | "product" | "reference";
  aliases: string[];
}

export interface HplcCurveDataset {
  id: string;
  title: string;
  sourceKind: "batch" | "workbook";
  samples: HplcCurveDatasetSample[];
  indicators: HplcCurveDatasetIndicator[];
  compounds: HplcCurveDatasetCompound[];
  groups: { name: string; count: number }[];
}

export interface HplcCurveSeriesStats {
  n: number;
  mean?: number;
  sd?: number;
  min?: number;
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  /** Count of out-of-range percentages (<0 or >100) plus robust statistical outliers (|z| ≥ 2.5, n ≥ 5). */
  anomalies: number;
  anomalyPoints: { label: string; value: number; reason: string }[];
}

export interface HplcLinearFit {
  slope: number;
  intercept: number;
  r2: number;
  r: number;
  n: number;
}

export interface ResolvedHplcCurveSeries {
  id: string;
  label: string;
  metric: string;
  metricLabel: string;
  compound?: string;
  compoundTitle?: string;
  percentage: boolean;
  digits: number;
  unit: string;
  /** One value per category (group mean for xAxis = "group"). */
  values: (number | undefined)[];
  /** Standard deviation per category (xAxis = "group" only). */
  sd?: (number | undefined)[];
  /** Sample count per category (xAxis = "group" only). */
  counts?: number[];
  stats: HplcCurveSeriesStats;
  /** Linear trend versus category index (line/bar with showTrendline). */
  trend?: HplcLinearFit;
  movingAverage?: (number | undefined)[];
}

export interface ResolvedHplcCurveCategory {
  id: string;
  label: string;
  path?: string;
  group?: string;
  excluded?: boolean;
  count?: number;
}

export interface ResolvedHplcCurve {
  datasetId: string;
  datasetTitle: string;
  spec: HplcCurveSpec;
  title: string;
  chartKind: HplcCurveSpec["chartKind"];
  xAxis: HplcCurveSpec["xAxis"];
  xLabel: string;
  yLabel: string;
  categories: ResolvedHplcCurveCategory[];
  series: ResolvedHplcCurveSeries[];
  scatter?: {
    xSeries: number;
    ySeries: number;
    points: { id: string; label: string; x: number; y: number; group?: string }[];
    fit?: HplcLinearFit;
  };
  /** True when all series share percentage units (cross-percentage overlay). */
  percentage: boolean;
  mixedUnits: boolean;
  totalSamples: number;
  filteredSamples: number;
  excludedHidden: number;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const round = (value: number, digits = 4) => Number(value.toFixed(Math.min(12, Math.max(0, digits))));
const naturalCompare = (a: string, b: string) => a.localeCompare(b, "zh-CN", { numeric: true });

export function hplcMean(values: readonly number[]): number | undefined {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}

export function hplcStandardDeviation(values: readonly number[]): number | undefined {
  if (values.length < 2) return values.length ? 0 : undefined;
  const mean = hplcMean(values)!;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
}

export function hplcLinearFit(points: readonly { x: number; y: number }[]): HplcLinearFit | undefined {
  const usable = points.filter(({ x, y }) => finite(x) && finite(y));
  const n = usable.length;
  if (n < 2) return;
  const mx = usable.reduce((sum, { x }) => sum + x, 0) / n;
  const my = usable.reduce((sum, { y }) => sum + y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const { x, y } of usable) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
    syy += (y - my) ** 2;
  }
  if (sxx === 0) return;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r = syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
  return { slope, intercept, r, r2: r * r, n };
}

function movingAverage(values: readonly (number | undefined)[], window: number) {
  const half = Math.floor(window / 2);
  return values.map((value, index) => {
    if (!finite(value)) return undefined;
    const slice = values.slice(Math.max(0, index - half), index + half + 1).filter(finite);
    return hplcMean(slice);
  });
}

function fileName(path: string) {
  return path.split(/[/\\]/u).pop() || path;
}

/** Infer a sample prefix group such as 325B-A from 325B-A-1 / 325B-A02 / 329A01.pdf. */
export function inferHplcSampleGroup(label: string): string | undefined {
  const base = fileName(label).replace(/\.(?:pdf|txt|csv|xlsx?|d)$/iu, "").trim();
  const match = /^(.*?[a-z])[-_ ]?\d{1,3}$/iu.exec(base);
  const prefix = match?.[1].replace(/[-_ ]+$/u, "");
  return prefix && prefix.length >= 2 && /\d/u.test(prefix) ? prefix : undefined;
}

// ---------------------------------------------------------------------------
// Metric & compound vocabularies
// ---------------------------------------------------------------------------

/** Ordered: earlier entries win on overlapping matches of equal length. */
const metricPatterns: { metric: HplcCurveMetric; pattern: RegExp }[] = [
  { metric: "totalArea", pattern: /总峰面积|总面积|total\s*(?:peak\s*)?area/gu },
  { metric: "largestArea", pattern: /最大峰面积|largest\s*(?:peak\s*)?area/gu },
  { metric: "largestRetention", pattern: /最大峰\s*(?:rt|保留时间)|largest\s*peak\s*(?:rt|retention(?:\s*time)?)/gu },
  { metric: "peakCount", pattern: /峰数量?|峰个数|peak\s*count|number\s*of\s*peaks/gu },
  { metric: "selectivityPct", pattern: /选择性|selectivity/gu },
  { metric: "conversionPct", pattern: /转化率|转化|conversion/gu },
  { metric: "remainingPct", pattern: /剩余量|剩余率|剩余|残留|残余|remaining|residual/gu },
  { metric: "yieldPct", pattern: /产率|收率|得率|yields?/gu },
  { metric: "concentrationMgMl", pattern: /浓度|含量|mg\s*\/\s*ml|concentrations?/gu },
  { metric: "amountMmol", pattern: /物质的量|摩尔量|mmol|amount/gu },
  { metric: "massMg", pattern: /总质量|质量|mass|(?<![a-z])mg(?!\s*\/)/gu },
  { metric: "retentionMin", pattern: /保留时间|retention(?:\s*time)?|(?<![a-z])rt(?![a-z])/gu },
  { metric: "area", pattern: /峰面积|面积|peak\s*areas?|(?<![a-z])areas?(?![a-z])/gu },
];

const trendMetricIDs: Record<string, HplcCurveMetric> = {
  concentration: "concentrationMgMl", mass: "massMg", yield: "yieldPct", remaining: "remainingPct",
  conversion: "conversionPct", selectivity: "selectivityPct", amount: "amountMmol", area: "area",
  retention: "retentionMin", totalArea: "totalArea", peakCount: "peakCount", largestArea: "largestArea",
  largestRetention: "largestRetention",
};

const knownCompoundAliases: { key: string; role: HplcCurveDatasetCompound["role"]; aliases: string[] }[] = [
  { key: "benzhydrol", role: "product", aliases: ["benzhydrol", "diphenylmethanol", "diphenyl methanol", "二苯甲醇", "二苯基甲醇"] },
  { key: "benzophenone", role: "substrate", aliases: ["benzophenone", "二苯甲酮", "二苯酮"] },
  { key: "benzopinacole", role: "product", aliases: ["benzopinacole", "benzopinacol", "苯频哪醇", "苯嚬哪醇", "四苯基乙二醇", "频哪醇", "pinacole", "pinacol"] },
];

const substrateWords = ["底物", "原料", "反应物", "substrate", "starting material"];
const productWords = ["所有产物", "全部产物", "各产物", "两种产物", "产物", "products", "product"];

const normalizeText = (value: string) => value.normalize("NFKC").toLowerCase();

/** Map a free-form metric name (AI output, workbook heading, canonical id) to a canonical metric. */
export function canonicalHplcCurveMetric(input: string): HplcCurveMetric | undefined {
  const raw = input.normalize("NFKC").trim();
  if (!raw) return;
  const exact = (Object.keys(HPLC_CURVE_METRICS) as HplcCurveMetric[]).find((key) => key.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const trend = Object.entries(trendMetricIDs).find(([key]) => key.toLowerCase() === raw.toLowerCase());
  if (trend) return trend[1];
  const value = raw.toLowerCase().replace(/[_-]+/gu, " ");
  if (/^(?:yield ?pct|yield ?percent)$/u.test(value)) return "yieldPct";
  if (/剩余|remaining|残留/u.test(value)) {
    if (/\(\s*mmol\s*\)/u.test(value) && !value.includes("%")) return "amountMmol";
    if (/\(\s*mg\s*\)/u.test(value) && !value.includes("%")) return "massMg";
  }
  for (const { metric, pattern } of metricPatterns) {
    pattern.lastIndex = 0;
    const hit = pattern.test(value);
    pattern.lastIndex = 0;
    if (!hit) continue;
    if (metric === "massMg" && /mg\s*\/\s*ml|浓度|hplc/u.test(value)) return "concentrationMgMl";
    return metric;
  }
  if (/^hplc(?:\s*\(.*\))?$/u.test(value)) return "concentrationMgMl";
}

function metricInfo(metric: string, dataset?: HplcCurveDataset) {
  const known = (HPLC_CURVE_METRICS as Record<string, (typeof HPLC_CURVE_METRICS)[HplcCurveMetric] | undefined>)[metric];
  if (known) return { label: known.label, short: known.short, percentage: known.percentage as boolean, digits: known.digits as number, unit: known.unit as string };
  const indicator = dataset?.indicators.find((item) => item.metric === metric || item.id === metric);
  return {
    label: indicator?.label ?? metric, short: indicator?.label ?? metric, percentage: indicator?.percentage ?? false,
    digits: indicator?.digits ?? 4, unit: indicator?.percentage ? "%" : "",
  };
}

function compoundTitleClean(title: string) {
  return title.normalize("NFKC").replace(/\s*\(即[:：]?[^)]+\)\s*$/u, "").trim();
}

// ---------------------------------------------------------------------------
// Dataset construction
// ---------------------------------------------------------------------------

interface TrendInput {
  id: string;
  title: string;
  sourceKind: "batch" | "workbook";
  samples: readonly HplcTrendSample[];
  indicators: readonly HplcTrendIndicator[];
}

function buildDataset(input: TrendInput, options: {
  compoundFor?: (indicator: HplcTrendIndicator, seriesID: string, title: string) => string | undefined;
  roles?: Map<string, HplcCurveDatasetCompound["role"]>;
} = {}): HplcCurveDataset {
  const samples: HplcCurveDatasetSample[] = input.samples.map((sample) => {
    const explicit = sample.group?.trim();
    const group = explicit && !/^(?:未分组|ungrouped|none|-)$/iu.test(explicit) ? explicit : undefined;
    const label = sample.label || sample.id;
    return {
      id: sample.id, label, path: sample.path ?? "", file: sample.path ? fileName(sample.path) : label,
      group, inferredGroup: inferHplcSampleGroup(label) ?? (sample.path ? inferHplcSampleGroup(sample.path) : undefined),
      excluded: Boolean(sample.excluded), review: sample.review, detail: sample.detail,
    };
  });
  const compounds = new Map<string, HplcCurveDatasetCompound>();
  const indicators: HplcCurveDatasetIndicator[] = input.indicators.map((indicator) => {
    const metric = trendMetricIDs[indicator.id] ?? canonicalHplcCurveMetric(indicator.label) ?? indicator.id;
    const series = indicator.series.map((item): HplcCurveDatasetSeries => {
      const sameAsLabel = normalizeText(item.title).trim() === normalizeText(indicator.label).trim();
      const compound = options.compoundFor ? options.compoundFor(indicator, item.id, item.title)
        : sameAsLabel || !item.title.trim() ? undefined : statisticsCompoundKey(item.title);
      if (compound && !compounds.has(compound)) {
        const known = knownCompoundAliases.find((entry) => entry.key === compound);
        const cleaned = compoundTitleClean(item.title);
        const aliases = new Set([...(known?.aliases ?? []), normalizeText(item.title).trim(), normalizeText(cleaned)]);
        compounds.set(compound, { key: compound, title: item.title, role: options.roles?.get(compound) ?? known?.role, aliases: [...aliases].filter(Boolean) });
      }
      return { id: item.id, title: item.title, compound, values: item.values.slice(), displayValues: item.displayValues?.slice() };
    });
    return { id: indicator.id, metric, label: indicator.label, digits: indicator.digits, percentage: Boolean(indicator.percentage), series };
  });
  // Infer missing roles from the metrics available for each compound.
  for (const compound of compounds.values()) {
    if (compound.role) continue;
    const metrics = new Set(indicators.filter((item) => item.series.some((series) => series.compound === compound.key)).map((item) => item.metric));
    if (metrics.has("conversionPct") || metrics.has("remainingPct")) compound.role = "substrate";
    else if (metrics.has("yieldPct") || metrics.has("selectivityPct")) compound.role = "product";
  }
  const counts = new Map<string, number>();
  for (const sample of samples) {
    for (const name of new Set([sample.group, sample.inferredGroup].filter((value): value is string => Boolean(value))))
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const groups = [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => naturalCompare(a.name, b.name));
  return { id: input.id, title: input.title, sourceKind: input.sourceKind, samples, indicators, compounds: [...compounds.values()], groups };
}

/** Build a curve dataset from an analysed HPLC batch (sample rows sorted like the statistics table). */
export function datasetFromHplcBatch(batch: HplcBatch, preset?: HplcStatisticsPresetInput): HplcCurveDataset {
  const { samples, indicators } = hplcTrendData(batch, preset);
  const analytes = new Map(batch.config.analytes.map((analyte) => [analyte.id, analyte]));
  const substrate = batch.config.analytes.find((analyte) => analyte.role === "substrate");
  const roles = new Map(batch.config.analytes.map((analyte) => [statisticsCompoundKey(analyte.name), analyte.role] as const));
  const measurementCompounds = new Map<string, string>();
  for (const sample of batch.analysis.results) for (const item of sample.measurements)
    if (!measurementCompounds.has(item.analyteID)) measurementCompounds.set(item.analyteID, item.compound);
  return buildDataset({
    id: batch.id, title: batch.name, sourceKind: "batch",
    samples: samples.map((sample) => ({
      id: sample.id, label: sample.sample, path: sample.path, group: sample.group,
      excluded: sample.excluded || Boolean(batch.config.reviews[sample.id]?.excluded),
    })),
    indicators,
  }, {
    roles,
    compoundFor: (indicator, seriesID) => {
      if (seriesID === "sample") {
        return (indicator.id === "remaining" || indicator.id === "conversion") && substrate ? statisticsCompoundKey(substrate.name) : undefined;
      }
      const name = analytes.get(seriesID)?.name ?? measurementCompounds.get(seriesID);
      return name ? statisticsCompoundKey(name) : undefined;
    },
  });
}

/** Build a curve dataset from generic trend data (batch trends or Excel workbook statistics sheets). */
export function datasetFromTrendInput(input: TrendInput): HplcCurveDataset {
  return buildDataset(input);
}

// ---------------------------------------------------------------------------
// Series lookup
// ---------------------------------------------------------------------------

/** Resolve a free-form compound name (alias, Chinese/English, dataset title) to a dataset compound key. */
export function resolveHplcCompound(dataset: HplcCurveDataset, name: string | undefined): string | undefined {
  if (!name?.trim()) return;
  const text = normalizeText(name).trim();
  if (/^(?:底物|原料|反应物|substrate)$/u.test(text)) return dataset.compounds.find((item) => item.role === "substrate")?.key;
  const key = statisticsCompoundKey(name);
  if (dataset.compounds.some((item) => item.key === key)) return key;
  const cleaned = compoundTitleClean(text);
  const direct = dataset.compounds.find((item) => item.key === text || item.aliases.includes(text) || item.aliases.includes(cleaned));
  if (direct) return direct.key;
  const known = knownCompoundAliases.find((entry) => entry.key === text || entry.aliases.includes(text) || entry.aliases.includes(cleaned));
  if (known && dataset.compounds.some((item) => item.key === known.key)) return known.key;
  const fuzzy = dataset.compounds.find((item) => item.aliases.some((alias) => alias.length >= 2 && (alias.includes(cleaned) || cleaned.includes(alias))));
  return fuzzy?.key;
}

function indicatorsFor(dataset: HplcCurveDataset, metric: string) {
  const exact = dataset.indicators.filter((item) => item.metric === metric);
  if (exact.length) return exact;
  return dataset.indicators.filter((item) => item.id === metric);
}

/** Dataset series matching a spec series (expands compound-less specs to every matching series). */
export function findHplcCurveSeries(dataset: HplcCurveDataset, metric: string, compound?: string) {
  const found: { indicator: HplcCurveDatasetIndicator; series: HplcCurveDatasetSeries }[] = [];
  const indicators = indicatorsFor(dataset, metric);
  const all = indicators.flatMap((indicator) => indicator.series.map((series) => ({ indicator, series })));
  if (!compound) return all;
  const key = resolveHplcCompound(dataset, compound) ?? statisticsCompoundKey(compound);
  for (const entry of all) if (entry.series.compound === key) found.push(entry);
  if (found.length) return found;
  // A workbook "转化率" column without a compound heading still belongs to the substrate.
  if (sampleLevelMetrics.has(metric)) {
    const role = dataset.compounds.find((item) => item.key === key)?.role;
    const loose = all.filter((entry) => !entry.series.compound || !dataset.compounds.some((item) => item.key === entry.series.compound));
    if (loose.length === 1 && role !== "product") return loose;
  }
  return found;
}

// ---------------------------------------------------------------------------
// Digest for the LLM
// ---------------------------------------------------------------------------

function seriesStats(values: readonly (number | undefined)[], labels: readonly string[], percentage: boolean): HplcCurveSeriesStats {
  const points = values.flatMap((value, index) => finite(value) ? [{ value, label: labels[index] ?? String(index + 1) }] : []);
  const numbers = points.map(({ value }) => value);
  const mean = hplcMean(numbers);
  const sd = hplcStandardDeviation(numbers);
  let min: (typeof points)[number] | undefined, max: (typeof points)[number] | undefined;
  for (const point of points) {
    if (!min || point.value < min.value) min = point;
    if (!max || point.value > max.value) max = point;
  }
  const anomalyPoints: HplcCurveSeriesStats["anomalyPoints"] = [];
  for (const point of points) {
    if (percentage && (point.value < 0 || point.value > 100)) {
      anomalyPoints.push({ ...point, reason: point.value > 100 ? "百分比 > 100%" : "百分比 < 0%" });
      continue;
    }
    if (points.length >= 5 && sd && mean !== undefined && Math.abs((point.value - mean) / sd) >= 2.5)
      anomalyPoints.push({ ...point, reason: "统计离群 |z| ≥ 2.5" });
  }
  return {
    n: numbers.length, mean, sd, min: min?.value, max: max?.value, minLabel: min?.label, maxLabel: max?.label,
    anomalies: anomalyPoints.length, anomalyPoints,
  };
}

const compact = (value: number | undefined, digits = 4) => value === undefined ? null : Number(value.toPrecision(Math.max(3, Math.min(8, digits + 2))));

/** Compact (≤ 8 KB) JSON digest of the dataset: real names, metrics, groups and verified statistics. */
export function buildHplcDatasetDigest(dataset: HplcCurveDataset): string {
  const labels = dataset.samples.map((sample) => sample.label);
  const metrics = dataset.indicators.map((indicator) => ({
    metric: indicator.metric,
    label: indicator.label,
    percentage: indicator.percentage || undefined,
    series: indicator.series.map((series) => {
      const included = series.values.map((value, index) => dataset.samples[index]?.excluded ? undefined : value);
      const stats = seriesStats(included, labels, indicator.percentage);
      return {
        compound: series.compound ?? null, title: series.title, n: stats.n,
        min: compact(stats.min, indicator.digits), max: compact(stats.max, indicator.digits),
        mean: compact(stats.mean, indicator.digits), sd: compact(stats.sd, indicator.digits), anomalies: stats.anomalies,
      };
    }),
  }));
  const groups = dataset.groups.map(({ name, count }) => name + "(" + count + ")");
  const sampleLabels = labels.length <= 14 ? labels : [...labels.slice(0, 10), "…", ...labels.slice(-4)];
  const digest = {
    dataset: dataset.title, sourceKind: dataset.sourceKind,
    samples: dataset.samples.length, excluded: dataset.samples.filter((sample) => sample.excluded).length,
    xAxisOptions: ["sample", "file", "group"],
    compounds: dataset.compounds.map((item) => ({ key: item.key, title: item.title, role: item.role ?? null, aliases: item.aliases.slice(0, 6) })),
    groups, sampleLabels, metrics,
  };
  let text = JSON.stringify(digest);
  const limit = 8_000;
  if (text.length > limit) { digest.groups = groups.slice(0, 40); digest.sampleLabels = sampleLabels.slice(0, 8); text = JSON.stringify(digest); }
  if (text.length > limit) {
    for (const item of digest.compounds) item.aliases = item.aliases.slice(0, 3);
    for (const metric of digest.metrics) for (const series of metric.series) delete (series as Partial<typeof series>).title;
    text = JSON.stringify(digest);
  }
  while (text.length > limit && digest.metrics.length > 1) {
    digest.metrics.pop();
    text = JSON.stringify(digest);
  }
  if (text.length > limit) text = text.slice(0, limit);
  return text;
}

// ---------------------------------------------------------------------------
// Local deterministic natural-language parser
// ---------------------------------------------------------------------------

interface Mention { start: number; end: number; kind: "metric" | "compound"; value: string; priority: number }

function collectMentions(text: string, dataset: HplcCurveDataset): Mention[] {
  const candidates: Mention[] = [];
  metricPatterns.forEach(({ metric, pattern }, priority) => {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) candidates.push({ start: match.index!, end: match.index! + match[0].length, kind: "metric", value: metric, priority });
  });
  const aliasMap = new Map<string, string>();
  for (const compound of dataset.compounds) for (const alias of compound.aliases) if (alias.length >= 2) aliasMap.set(alias, compound.key);
  for (const entry of knownCompoundAliases) for (const alias of entry.aliases) if (!aliasMap.has(alias)) aliasMap.set(alias, entry.key);
  const substrate = dataset.compounds.find((item) => item.role === "substrate")?.key;
  if (substrate) for (const word of substrateWords) aliasMap.set(word, substrate);
  for (const word of productWords) aliasMap.set(word, "@products");
  for (const [alias, key] of aliasMap) {
    let from = 0;
    for (;;) {
      const index = text.indexOf(alias, from);
      if (index < 0) break;
      const before = text[index - 1] ?? " ", after = text[index + alias.length] ?? " ";
      const ascii = /^[a-z0-9 ]+$/u.test(alias);
      const plural = after === "s" && !/[a-z]/u.test(text[index + alias.length + 1] ?? " ");
      if (!ascii || (!/[a-z0-9]/u.test(before) && (!/[a-z]/u.test(after) || plural)))
        candidates.push({ start: index, end: index + alias.length, kind: "compound", value: key, priority: 0 });
      from = index + alias.length;
    }
  }
  candidates.sort((a, b) => (b.end - b.start) - (a.end - a.start) || (a.kind === b.kind ? 0 : a.kind === "compound" ? -1 : 1) || a.priority - b.priority || a.start - b.start);
  const accepted: Mention[] = [];
  for (const mention of candidates) if (!accepted.some((item) => mention.start < item.end && item.start < mention.end)) accepted.push(mention);
  return accepted.sort((a, b) => a.start - b.start);
}

function groupMatches(sample: HplcCurveDatasetSample, group: string) {
  const target = group.normalize("NFKC").toUpperCase();
  const values = [sample.group, sample.inferredGroup].filter((value): value is string => Boolean(value)).map((value) => value.toUpperCase());
  if (values.some((value) => value === target || value.startsWith(target + "-"))) return true;
  const label = sample.label.toUpperCase(), file = sample.file.toUpperCase();
  return [label, file].some((value) => value.startsWith(target) && !(/[0-9]$/u.test(target) && /[0-9]/u.test(value.charAt(target.length))));
}

function findGroups(text: string, dataset: HplcCurveDataset): string[] {
  const found: { start: number; end: number; name: string }[] = [];
  const sorted = dataset.groups.map(({ name }) => name).sort((a, b) => b.length - a.length);
  for (const name of sorted) {
    const needle = name.normalize("NFKC").toLowerCase();
    if (needle.length < 2) continue;
    let from = 0;
    for (;;) {
      const index = text.indexOf(needle, from);
      if (index < 0) break;
      const before = text[index - 1] ?? " ", after = text[index + needle.length] ?? " ";
      const boundary = !/[a-z0-9]/u.test(before) && !/[a-z0-9]/u.test(after) || (after === "-" && !/[a-z0-9]/u.test(text[index + needle.length + 1] ?? " "));
      if (boundary && !found.some((item) => index < item.end && item.start < index + needle.length)) found.push({ start: index, end: index + needle.length, name });
      from = index + needle.length;
    }
  }
  for (const match of text.matchAll(/(?<![a-z0-9])(\d{2,4}[a-z]{1,2}(?:-[a-z0-9]{1,3})?)(?![a-z0-9])/gu)) {
    const index = match.index!, token = match[1];
    if (found.some((item) => index < item.end && item.start < index + token.length)) continue;
    const upper = token.toUpperCase();
    if (dataset.samples.some((sample) => groupMatches(sample, upper))) found.push({ start: index, end: index + token.length, name: upper });
  }
  return [...new Set(found.sort((a, b) => a.start - b.start).map(({ name }) => name))];
}

function hasSeries(dataset: HplcCurveDataset, metric: string, compound?: string) {
  return findHplcCurveSeries(dataset, metric, compound).some(({ series }) => series.values.some(finite));
}

function axisLabel(xAxis: HplcCurveSpec["xAxis"], dataset?: HplcCurveDataset) {
  if (xAxis === "group") return "实验组";
  if (xAxis === "file") return dataset?.sourceKind === "workbook" ? "来源文件" : "PDF 文件";
  return "样品编号";
}

function seriesLabel(dataset: HplcCurveDataset, metric: string, compound?: string) {
  const info = metricInfo(metric, dataset);
  const title = compound ? dataset.compounds.find((item) => item.key === compound)?.title : undefined;
  return (title ? compoundTitleClean(title) + " " : "") + info.short;
}

function defaultTitle(dataset: HplcCurveDataset, spec: Pick<HplcCurveSpec, "series" | "chartKind" | "xAxis">) {
  const names = spec.series.map((item) => item.label || seriesLabel(dataset, item.metric, item.compound));
  if (spec.chartKind === "scatter" && names.length >= 2) return names[1] + " vs " + names[0] + " 相关性";
  const joined = names.slice(0, 3).join("、") + (names.length > 3 ? " 等" : "");
  return spec.chartKind === "bar" && spec.xAxis === "group" ? joined + " 组间对比" : joined + " 随" + axisLabel(spec.xAxis, dataset) + "变化";
}

/** Rich deterministic Chinese/English parser used offline and as the DeepSeek fallback. */
export function parseLocalHplcCurveQuery(query: string, dataset: HplcCurveDataset): HplcCurveSpec {
  const text = normalizeText(query).replace(/\s+/gu, " ").trim();
  const scatter = /散点|相关性|相关|关联|correlat|scatter|(?<![a-z])vs\.?(?![a-z])|versus/u.test(text);
  const bar = /柱状|柱形|条形|直方|柱图|bar/u.test(text);
  const chartKind: HplcCurveSpec["chartKind"] = scatter ? "scatter" : bar ? "bar" : "line";
  const groups = findGroups(text, dataset);
  const groupWords = /按组|各组|组间|分组|每组|组均值|组平均|各实验组|实验组之间|by group|per group|group mean|groups/u.test(text);
  const fileWords = /pdf|文件|报告|file|report/u.test(text);
  const xAxis: HplcCurveSpec["xAxis"] = chartKind !== "scatter" && (groupWords || (bar && groups.length >= 1)) ? "group" : fileWords ? "file" : "sample";

  // Tokenise into compound / metric mentions and split into clauses.
  const mentions = collectMentions(text, dataset);
  const clauseBreaks = [...text.matchAll(/以及|并且|同时|另外|还有|此外|[;；,，。]|\band also\b|\bas well as\b/gu)].map((match) => match.index!);
  const clauseOf = (position: number) => clauseBreaks.filter((index) => index < position).length;
  type Bucket = { clause: number; compounds: string[]; metrics: string[] };
  const buckets: Bucket[] = [];
  for (const mention of mentions) {
    const clause = clauseOf(mention.start);
    let current = buckets.at(-1);
    if (!current || current.clause !== clause || (mention.kind === "compound" && current.metrics.length > 0)) {
      current = { clause, compounds: [], metrics: [] };
      buckets.push(current);
    }
    const list = mention.kind === "compound" ? current.compounds : current.metrics;
    if (!list.includes(mention.value)) list.push(mention.value);
  }
  // “产率：二苯甲醇和苯频哪醇” → metric-only bucket followed by compound-only bucket.
  for (let index = 0; index < buckets.length - 1; index++) {
    const a = buckets[index], b = buckets[index + 1];
    if (a.metrics.length && !a.compounds.length && b.compounds.length && !b.metrics.length && a.clause === b.clause) {
      a.compounds = b.compounds;
      buckets.splice(index + 1, 1);
    }
  }
  buckets.forEach((bucket, index) => {
    if (bucket.compounds.length && !bucket.metrics.length)
      bucket.metrics = (buckets.slice(0, index).reverse().find((item) => item.metrics.length) ?? buckets.slice(index + 1).find((item) => item.metrics.length))?.metrics ?? [];
  });

  const products = dataset.compounds.filter((item) => item.role === "product").map((item) => item.key);
  const series: HplcCurveSeriesSpec[] = [];
  const add = (metric: string, compound?: string) => {
    if (series.length >= 6 || series.some((item) => item.metric === metric && item.compound === compound)) return;
    series.push(compound ? { metric, compound } : { metric });
  };
  for (const bucket of buckets) {
    const compounds = bucket.compounds.flatMap((key) => key === "@products" ? products : [key]);
    if (!compounds.length) {
      for (const metric of bucket.metrics) {
        if (!hasSeries(dataset, metric)) continue;
        const available = findHplcCurveSeries(dataset, metric).filter(({ series: item }) => item.values.some(finite));
        if (available.length === 1 || sampleLevelMetrics.has(metric)) add(metric, available[0]?.series.compound);
        else for (const { series: item } of available) add(metric, item.compound);
      }
      continue;
    }
    for (const compound of compounds) {
      let metrics = bucket.metrics;
      if (!metrics.length) {
        const role = dataset.compounds.find((item) => item.key === compound)?.role;
        metrics = role === "substrate" ? ["conversionPct", "remainingPct", "concentrationMgMl"] : ["yieldPct", "concentrationMgMl", "area"];
        metrics = metrics.filter((metric) => hasSeries(dataset, metric, compound)).slice(0, 1);
      }
      for (const metric of metrics) if (hasSeries(dataset, metric, compound)) add(metric, compound);
    }
  }
  if (!series.length) {
    const preferred = ["yieldPct", "conversionPct", "concentrationMgMl", "area"].find((metric) => hasSeries(dataset, metric))
      ?? dataset.indicators.find((item) => item.series.some((entry) => entry.values.some(finite)))?.metric;
    if (preferred) {
      const available = findHplcCurveSeries(dataset, preferred).filter(({ series: item }) => item.values.some(finite));
      for (const { series: item } of available.slice(0, 6)) add(preferred, item.compound);
      if (!available.length) add(preferred);
    }
  }

  const includeExcluded = /(?:包含|包括|含有?|显示|保留|加上|不要?排除|不剔除|include|including|show|with)[^，。,;；]{0,10}(?:已?排除|剔除|异常|excluded|outliers?)|全部样品(?:含|包括)|所有样品包括/u.test(text) || undefined;
  const showTrendline = chartKind === "scatter" || /趋势线|拟合|回归|移动平均|平滑|trend ?line|regression|fit|moving average/u.test(text) || undefined;
  const quoted = /["“'「『]([^"”'」』]{1,40})["”'」』]/u.exec(query.normalize("NFKC"))?.[1]?.trim();
  const finalKind = chartKind === "scatter" && series.length < 2 ? "line" : chartKind;
  const spec: HplcCurveSpec = {
    chartKind: finalKind, xAxis: finalKind === "scatter" ? "sample" : xAxis, series,
    ...(groups.length ? { groups } : {}),
    ...(quoted ? { sampleQuery: quoted } : {}),
    ...(includeExcluded ? { includeExcluded } : {}),
    ...(showTrendline ? { showTrendline } : {}),
  };
  spec.title = defaultTitle(dataset, spec);
  return spec;
}

// ---------------------------------------------------------------------------
// AI JSON validation
// ---------------------------------------------------------------------------

/** Extract the first balanced JSON object from model output (markdown fences, DSML, prose). */
export function extractHplcJsonObject(raw: string): unknown {
  const text = raw.replace(/<[｜|]?\/?[｜|]?(?:DSML|dsml)[^>]*>/gu, "").replace(/```(?:json|JSON)?/gu, "");
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0, inString = false, escaped = false;
    for (let index = start; index < text.length; index++) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === "\"") inString = false;
        continue;
      }
      if (char === "\"") inString = true;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) {
        const candidate = text.slice(start, index + 1);
        for (const attempt of [candidate, candidate.replace(/,\s*([}\]])/gu, "$1"), candidate.replace(/,\s*([}\]])/gu, "$1").replace(/[“”]/gu, "\"")]) {
          try { return JSON.parse(attempt); } catch { /* try next repair */ }
        }
        break;
      }
    }
  }
  throw new Error("DeepSeek 返回内容中没有可解析的 JSON 绘图方案。");
}

const textList = (value: unknown, limit = 8) => (Array.isArray(value) ? value : typeof value === "string" ? [value] : [])
  .filter((item): item is string | number => typeof item === "string" || typeof item === "number")
  .map((item) => String(item).trim().slice(0, 320)).filter(Boolean).slice(0, limit);

function normalizeChartKind(value: unknown): HplcCurveSpec["chartKind"] | undefined {
  const text = typeof value === "string" ? normalizeText(value) : "";
  if (/scatter|散点|相关/u.test(text)) return "scatter";
  if (/bar|column|柱|条形|直方/u.test(text)) return "bar";
  if (/line|折线|曲线|trend|趋势/u.test(text)) return "line";
}

function normalizeXAxis(value: unknown): HplcCurveSpec["xAxis"] | undefined {
  const text = typeof value === "string" ? normalizeText(value) : "";
  if (/group|组/u.test(text)) return "group";
  if (/file|pdf|文件|report|报告/u.test(text)) return "file";
  if (/sample|样品|编号|id|index/u.test(text)) return "sample";
}

/** Normalise a free-form series spec against the dataset; returns undefined when it cannot be plotted. */
function normalizeSeriesSpec(dataset: HplcCurveDataset, value: unknown): HplcCurveSeriesSpec | undefined {
  const item = typeof value === "string" ? { metric: value } : value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  if (!item) return;
  const rawMetric = [item.metric, item.indicator, item.y, item.field, item.measure].find((entry) => typeof entry === "string") as string | undefined;
  const rawCompound = [item.compound, item.analyte, item.name, item.substance].find((entry) => typeof entry === "string") as string | undefined;
  let metric = rawMetric ? canonicalHplcCurveMetric(rawMetric) as string | undefined : undefined;
  if (!metric && rawMetric) {
    const lowered = normalizeText(rawMetric);
    metric = dataset.indicators.find((indicator) => normalizeText(indicator.id) === lowered || normalizeText(indicator.label) === lowered)?.metric;
  }
  if (!metric && rawCompound) metric = canonicalHplcCurveMetric(rawCompound);
  if (!metric) return;
  const compound = rawCompound && !/^(?:all|全部|所有|none|null)$/iu.test(rawCompound.trim()) ? resolveHplcCompound(dataset, rawCompound) : undefined;
  if (rawCompound && !compound && !/^(?:all|全部|所有|none|null)$/iu.test(rawCompound.trim()) && !sampleLevelMetrics.has(metric)) {
    // Unknown compound: plot the metric for every compound rather than inventing one.
    if (!hasSeries(dataset, metric)) return;
    return { metric, ...(typeof item.label === "string" ? { label: item.label.slice(0, 60) } : {}) };
  }
  if (!hasSeries(dataset, metric, compound)) {
    if (compound && sampleLevelMetrics.has(metric) && hasSeries(dataset, metric)) return { metric };
    return;
  }
  return { metric, ...(compound ? { compound } : {}), ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim().slice(0, 60) } : {}) };
}

/** Validate a DeepSeek JSON plan and normalise it against the dataset. Throws when nothing can be plotted. */
export function validateAndNormalizeCurvePlan(rawJson: string, dataset: HplcCurveDataset): {
  spec: HplcCurveSpec;
  commentary: Omit<HplcCurveCommentary, "source" | "model">;
} {
  const parsed = extractHplcJsonObject(rawJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("DeepSeek 返回的绘图方案不是 JSON 对象。");
  const root = parsed as Record<string, unknown>;
  const rawSpec = (root.spec ?? root.curve ?? root.plan ?? root.chart ?? root) as Record<string, unknown>;
  const rawCommentary = (root.commentary ?? root.analysis ?? root.summary ?? rawSpec.commentary ??
    ("headline" in root || "findings" in root ? root : {})) as Record<string, unknown> | string;
  const seriesInput = Array.isArray(rawSpec.series) ? rawSpec.series : rawSpec.series ? [rawSpec.series]
    : Array.isArray(rawSpec.metrics) ? rawSpec.metrics : rawSpec.metric ? [{ metric: rawSpec.metric, compound: rawSpec.compound }] : [];
  const series: HplcCurveSeriesSpec[] = [];
  for (const entry of seriesInput) {
    const normalized = normalizeSeriesSpec(dataset, entry);
    if (normalized && !series.some((item) => item.metric === normalized.metric && item.compound === normalized.compound)) series.push(normalized);
    if (series.length >= 6) break;
  }
  if (!series.length) throw new Error("DeepSeek 方案中的指标或化合物在当前数据中不存在。");
  let chartKind = normalizeChartKind(rawSpec.chartKind ?? rawSpec.chart ?? rawSpec.type ?? rawSpec.kind) ?? "line";
  if (chartKind === "scatter" && series.length < 2) chartKind = "line";
  let xAxis = normalizeXAxis(rawSpec.xAxis ?? rawSpec.x ?? rawSpec.axis) ?? "sample";
  if (chartKind === "scatter") xAxis = "sample";
  const knownGroups = new Map(dataset.groups.map(({ name }) => [name.toUpperCase(), name]));
  const groups = textList(rawSpec.groups ?? rawSpec.group, 12)
    .map((name) => knownGroups.get(name.toUpperCase()) ?? name.toUpperCase())
    .filter((name) => dataset.samples.some((sample) => groupMatches(sample, name)));
  const sampleQuery = typeof rawSpec.sampleQuery === "string" && rawSpec.sampleQuery.trim() ? rawSpec.sampleQuery.trim().slice(0, 60) : undefined;
  const spec: HplcCurveSpec = {
    chartKind, xAxis, series,
    ...(groups.length ? { groups: [...new Set(groups)] } : {}),
    ...(sampleQuery ? { sampleQuery } : {}),
    ...(rawSpec.includeExcluded === true ? { includeExcluded: true } : {}),
    ...(rawSpec.showTrendline === true || chartKind === "scatter" ? { showTrendline: true } : {}),
  };
  spec.title = typeof rawSpec.title === "string" && rawSpec.title.trim() ? rawSpec.title.trim().slice(0, 80) : defaultTitle(dataset, spec);
  const commentarySource = typeof rawCommentary === "string" ? { headline: rawCommentary } : rawCommentary ?? {};
  const headline = typeof commentarySource.headline === "string" ? commentarySource.headline.trim().slice(0, 200)
    : typeof commentarySource.title === "string" ? commentarySource.title.trim().slice(0, 200) : "";
  return {
    spec,
    commentary: {
      headline: headline || spec.title,
      findings: textList(commentarySource.findings ?? commentarySource.insights),
      anomalies: textList(commentarySource.anomalies ?? commentarySource.outliers),
      limitations: textList(commentarySource.limitations ?? commentarySource.caveats),
    },
  };
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

function normalizeSpec(spec: HplcCurveSpec): HplcCurveSpec {
  const chartKind = spec.chartKind === "bar" || spec.chartKind === "scatter" ? spec.chartKind : "line";
  const xAxis = spec.xAxis === "group" || spec.xAxis === "file" ? spec.xAxis : "sample";
  return { ...spec, chartKind, xAxis, series: (spec.series ?? []).slice(0, 6), groups: spec.groups?.filter(Boolean) };
}

/** Compute coordinates, group means ± SD, scatter fit and verified summary statistics. */
export function resolveHplcCurve(dataset: HplcCurveDataset, input: HplcCurveSpec): ResolvedHplcCurve {
  const spec = normalizeSpec(input);
  const warnings: string[] = [];
  const query = spec.sampleQuery?.normalize("NFKC").toLowerCase();
  const groupFilters = spec.groups?.length ? spec.groups : undefined;
  let excludedHidden = 0;
  const indices = dataset.samples.flatMap((sample, index) => {
    if (groupFilters && !groupFilters.some((group) => groupMatches(sample, group))) return [];
    if (query && ![sample.label, sample.path, sample.file].some((value) => value.normalize("NFKC").toLowerCase().includes(query))) return [];
    if (sample.excluded && !spec.includeExcluded) { excludedHidden++; return []; }
    return [index];
  });
  if (groupFilters && !indices.length) warnings.push("指定实验组 " + groupFilters.join("、") + " 没有匹配样品。");
  if (excludedHidden) warnings.push("已隐藏 " + excludedHidden + " 个已排除/待复核样品；如需显示请勾选包含已排除样品。");

  // Expand spec series to dataset series.
  const picked: { spec: HplcCurveSeriesSpec; data: HplcCurveDatasetSeries; indicator: HplcCurveDatasetIndicator }[] = [];
  for (const item of spec.series) {
    const matches = findHplcCurveSeries(dataset, item.metric, item.compound).filter(({ series }) => series.values.some(finite));
    if (!matches.length) {
      warnings.push("数据中没有 " + seriesLabel(dataset, item.metric, resolveHplcCompound(dataset, item.compound)) + " 的数值。");
      continue;
    }
    for (const match of item.compound ? matches.slice(0, 1) : matches) {
      if (picked.length >= 6) break;
      if (!picked.some((entry) => entry.data === match.series)) picked.push({ spec: item, data: match.series, indicator: match.indicator });
    }
  }

  const labels = indices.map((index) => {
    const sample = dataset.samples[index];
    return spec.xAxis === "file" ? sample.file || sample.label : sample.label;
  });
  const groupKeyOf = (sample: HplcCurveDatasetSample) => groupFilters?.find((group) => groupMatches(sample, group))
    ?? sample.group ?? sample.inferredGroup ?? "未分组";

  let categories: ResolvedHplcCurveCategory[];
  let members: number[][] | undefined;
  if (spec.xAxis === "group") {
    const map = new Map<string, number[]>();
    for (const index of indices) {
      const key = groupKeyOf(dataset.samples[index]);
      map.set(key, [...map.get(key) ?? [], index]);
    }
    const order = groupFilters ? [...map.keys()].sort((a, b) => groupFilters.indexOf(a) - groupFilters.indexOf(b) || naturalCompare(a, b))
      : [...map.keys()].sort(naturalCompare);
    categories = order.map((key) => ({ id: key, label: key, group: key, count: map.get(key)!.length }));
    members = order.map((key) => map.get(key)!);
  } else {
    categories = indices.map((index, position) => {
      const sample = dataset.samples[index];
      return { id: sample.id, label: labels[position], path: sample.path || undefined, group: sample.group ?? sample.inferredGroup, excluded: sample.excluded || undefined };
    });
  }

  const series: ResolvedHplcCurveSeries[] = picked.map(({ spec: item, data, indicator }, position) => {
    const known = (HPLC_CURVE_METRICS as Record<string, unknown>)[indicator.metric] !== undefined;
    const info = known ? metricInfo(indicator.metric) : { label: indicator.label, short: indicator.label, percentage: indicator.percentage, digits: indicator.digits, unit: indicator.percentage ? "%" : "" };
    const percentage = info.percentage || indicator.percentage;
    const compoundTitle = data.compound ? dataset.compounds.find((entry) => entry.key === data.compound)?.title ?? data.title : undefined;
    const label = item.label && (item.compound || picked.filter((entry) => entry.spec === item).length === 1) ? item.label
      : (compoundTitle ? compoundTitleClean(compoundTitle) + " " : data.title && data.title !== indicator.label && !data.compound ? data.title + " " : "") + info.short;
    const raw = indices.map((index) => {
      const value = data.values[index];
      return finite(value) ? value : undefined;
    });
    const stats = seriesStats(raw, labels, percentage);
    const result: ResolvedHplcCurveSeries = {
      id: indicator.id + ":" + data.id + ":" + position, label, metric: indicator.metric, metricLabel: info.label,
      compound: data.compound, compoundTitle, percentage, digits: info.digits, unit: info.unit,
      values: raw, stats,
    };
    if (members) {
      const groupValues = members.map((list) => list.map((index) => data.values[index]).filter(finite));
      result.values = groupValues.map((values) => hplcMean(values));
      result.sd = groupValues.map((values) => values.length ? hplcStandardDeviation(values) : undefined);
      result.counts = groupValues.map((values) => values.length);
    }
    if (spec.showTrendline && spec.chartKind !== "scatter") {
      result.trend = hplcLinearFit(result.values.flatMap((value, index) => finite(value) ? [{ x: index, y: value }] : []));
      if (!members && result.values.filter(finite).length >= 8)
        result.movingAverage = movingAverage(result.values, Math.max(3, Math.round(result.values.length / 12) | 1));
    }
    return result;
  });

  let scatter: ResolvedHplcCurve["scatter"];
  if (spec.chartKind === "scatter") {
    if (series.length >= 2) {
      const [xs, ys] = series;
      const points = indices.flatMap((index, position) => {
        const x = xs.values[position], y = ys.values[position];
        const sample = dataset.samples[index];
        return finite(x) && finite(y) ? [{ id: sample.id, label: labels[position], x, y, group: sample.group ?? sample.inferredGroup }] : [];
      });
      scatter = { xSeries: 0, ySeries: 1, points, fit: hplcLinearFit(points) };
      if (series.length > 2) warnings.push("散点图仅使用前两个序列作为 X / Y 轴。");
      if (points.length < 3) warnings.push("可配对的样品少于 3 个，相关性结论不可靠。");
    } else warnings.push("散点相关性需要两个指标，已按折线图显示。");
  }

  const percentages = series.map((item) => item.percentage);
  const allPercentage = percentages.length > 0 && percentages.every(Boolean);
  const units = new Set(series.map((item) => item.unit || item.metric));
  const mixedUnits = units.size > 1 && !(spec.chartKind === "scatter" && series.length === 2);
  if (mixedUnits) warnings.push("所叠加的指标单位不同（" + [...units].join(" / ") + "），纵轴数值仅供形状对比。");
  const chartKind = spec.chartKind === "scatter" && !scatter ? "line" : spec.chartKind;
  const yLabel = chartKind === "scatter" && series[1] ? series[1].label + (series[1].unit ? " (" + series[1].unit + ")" : "")
    : allPercentage ? (series.length === 1 ? series[0].metricLabel : "百分比 (%)")
      : series.length === 1 || !mixedUnits ? series[0]?.metricLabel ?? "数值" : "数值（多指标）";
  const xLabel = chartKind === "scatter" && series[0] ? series[0].label + (series[0].unit ? " (" + series[0].unit + ")" : "") : axisLabel(spec.xAxis, dataset);
  if (!series.length) warnings.push("没有可绘制的序列。");
  const finalSpec: HplcCurveSpec = { ...spec, chartKind };
  return {
    datasetId: dataset.id, datasetTitle: dataset.title, spec: finalSpec,
    title: spec.title?.trim() || defaultTitle(dataset, finalSpec),
    chartKind, xAxis: spec.xAxis, xLabel, yLabel, categories, series, scatter,
    percentage: allPercentage, mixedUnits, totalSamples: dataset.samples.length, filteredSamples: indices.length,
    excludedHidden, warnings,
  };
}

// ---------------------------------------------------------------------------
// Commentary & export
// ---------------------------------------------------------------------------

function formatValue(value: number | undefined, digits: number, unit = "") {
  if (value === undefined) return "—";
  const text = Math.abs(value) >= 1e5 || (Math.abs(value) > 0 && Math.abs(value) < 1e-3) ? value.toExponential(3) : value.toFixed(Math.min(6, digits));
  return text + (unit === "%" ? "%" : unit ? " " + unit : "");
}

/** Deterministic, number-verified commentary for a resolved curve. */
export function buildLocalHplcCommentary(resolved: ResolvedHplcCurve): HplcCurveCommentary {
  const findings: string[] = [];
  const anomalies: string[] = [];
  const limitations = [...resolved.warnings];
  for (const item of resolved.series) {
    const { stats } = item;
    if (!stats.n) continue;
    findings.push(item.label + "：n = " + stats.n + "，均值 " + formatValue(stats.mean, item.digits, item.unit) +
      (stats.sd !== undefined && stats.n > 1 ? " ± " + formatValue(stats.sd, item.digits, item.unit) : "") +
      "，范围 " + formatValue(stats.min, item.digits, item.unit) + (stats.minLabel ? "（" + stats.minLabel + "）" : "") +
      " ~ " + formatValue(stats.max, item.digits, item.unit) + (stats.maxLabel ? "（" + stats.maxLabel + "）" : "") + "。");
    if (resolved.xAxis === "group" && item.counts) {
      const ranked = resolved.categories.map((category, index) => ({ label: category.label, value: item.values[index], sd: item.sd?.[index], n: item.counts![index] }))
        .filter((entry): entry is { label: string; value: number; sd: number | undefined; n: number } => finite(entry.value));
      if (ranked.length >= 2) {
        ranked.sort((a, b) => b.value - a.value);
        const best = ranked[0], worst = ranked.at(-1)!;
        findings.push(item.label + " 组均值最高为 " + best.label + "（" + formatValue(best.value, item.digits, item.unit) +
          (best.sd !== undefined && best.n > 1 ? " ± " + formatValue(best.sd, item.digits, item.unit) : "") + "，n = " + best.n + "），最低为 " +
          worst.label + "（" + formatValue(worst.value, item.digits, item.unit) + "，n = " + worst.n + "）。");
      }
    }
    if (item.trend && item.trend.n >= 3 && resolved.chartKind !== "scatter") {
      const direction = Math.abs(item.trend.r) < 0.3 ? "无明显线性趋势" : item.trend.slope > 0 ? "整体呈上升趋势" : "整体呈下降趋势";
      findings.push(item.label + " 沿横轴" + direction + "（线性 R² = " + item.trend.r2.toFixed(3) + "）。");
    }
    for (const point of stats.anomalyPoints.slice(0, 6))
      anomalies.push(item.label + " · " + point.label + "：" + formatValue(point.value, item.digits, item.unit) + "（" + point.reason + "）");
    if (stats.anomalyPoints.length > 6) anomalies.push(item.label + " 另有 " + (stats.anomalyPoints.length - 6) + " 个异常点。");
    const missing = resolved.xAxis === "group" ? 0 : item.values.length - stats.n;
    if (missing > 0) limitations.push(item.label + " 有 " + missing + " 个" + (resolved.xAxis === "file" ? "文件" : "样品") + "缺少数值（未检出或未定量）。");
    if (item.percentage && stats.max !== undefined && stats.max > 100)
      limitations.push(item.label + " 存在 > 100% 的值，可能与溶剂挥发、稀释倍数或校准范围有关，请复核。");
  }
  let headline: string;
  if (resolved.scatter?.fit && resolved.series.length >= 2) {
    const { fit } = resolved.scatter;
    const strength = Math.abs(fit.r) >= 0.8 ? "强" : Math.abs(fit.r) >= 0.5 ? "中等" : "弱";
    const sign = fit.r >= 0 ? "正" : "负";
    headline = resolved.series[1].label + " 与 " + resolved.series[0].label + " 呈" + strength + sign + "相关（r = " + fit.r.toFixed(3) + "，R² = " + fit.r2.toFixed(3) + "，n = " + fit.n + "）";
    findings.unshift("线性拟合：y = " + Number(fit.slope.toPrecision(4)) + " · x " + (fit.intercept >= 0 ? "+ " : "− ") + Number(Math.abs(fit.intercept).toPrecision(4)) + "。");
  } else if (resolved.series.length) {
    const first = resolved.series[0];
    headline = resolved.title + "：" + resolved.categories.length + " 个" + (resolved.xAxis === "group" ? "实验组" : resolved.xAxis === "file" ? "文件" : "样品") +
      (first.stats.mean !== undefined ? "，" + first.label + " 均值 " + formatValue(first.stats.mean, first.digits, first.unit) : "");
  } else headline = "当前筛选条件下没有可绘制的数据";
  return { headline, findings, anomalies, limitations: [...new Set(limitations)], source: "local" };
}

const csvCell = (value: string | number | undefined) => {
  if (value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/u.test(text) ? "\"" + text.replace(/"/gu, "\"\"") + "\"" : text;
};

/** CSV (UTF-8, with BOM-free header) of a resolved curve, one row per category. */
export function hplcCurveToCsv(resolved: ResolvedHplcCurve): string {
  const header = [resolved.xAxis === "group" ? "实验组" : resolved.xAxis === "file" ? "文件" : "样品编号",
    ...(resolved.xAxis === "group" ? [] : ["实验组", "来源文件"])];
  for (const item of resolved.series) {
    const name = item.label + (item.unit ? " (" + item.unit + ")" : "");
    header.push(resolved.xAxis === "group" ? name + " 均值" : name);
    if (resolved.xAxis === "group") header.push(name + " SD", name + " n");
  }
  const rows = resolved.categories.map((category, index) => {
    const cells: (string | number | undefined)[] = [category.label, ...(resolved.xAxis === "group" ? [] : [category.group, category.path])];
    for (const item of resolved.series) {
      const value = item.values[index];
      cells.push(value === undefined ? undefined : round(value, Math.max(item.digits, 4) + 2));
      if (resolved.xAxis === "group") cells.push(item.sd?.[index] === undefined ? undefined : round(item.sd[index]!, Math.max(item.digits, 4) + 2), item.counts?.[index]);
    }
    return cells.map(csvCell).join(",");
  });
  return [header.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
}

/** Example prompts tailored to the dataset (compounds / groups actually present). */
export function suggestHplcCurvePrompts(dataset: HplcCurveDataset): string[] {
  const title = (key?: string) => key ? compoundTitleClean(dataset.compounds.find((item) => item.key === key)?.title ?? key) : "";
  const product = dataset.compounds.find((item) => item.role === "product" && hasSeries(dataset, "yieldPct", item.key));
  const otherProduct = dataset.compounds.find((item) => item.role === "product" && item.key !== product?.key && hasSeries(dataset, "yieldPct", item.key));
  const substrate = dataset.compounds.find((item) => item.role === "substrate");
  const groups = dataset.groups.filter(({ count }) => count >= 2).map(({ name }) => name);
  const prompts: string[] = [];
  if (product) prompts.push("生成" + title(product.key) + "的产率随着各个pdf编号的曲线");
  if (product && otherProduct && substrate && hasSeries(dataset, "conversionPct", substrate.key))
    prompts.push("对比" + title(product.key) + "和" + title(otherProduct.key) + "的产率以及" + title(substrate.key) + "转化率随样品编号变化曲线");
  else if (product && otherProduct) prompts.push("对比" + title(product.key) + "和" + title(otherProduct.key) + "的产率曲线");
  if (groups.length >= 2) prompts.push("对比" + groups.slice(0, 2).join("和") + "组" + (otherProduct ? title(otherProduct.key) : product ? title(product.key) : "") + (product ? "产率" : "") + "柱状图");
  else if (groups.length || dataset.samples.length) prompts.push("按实验组比较" + (product ? title(product.key) + "产率" : "各指标") + "柱状图");
  if (substrate && (otherProduct ?? product) && hasSeries(dataset, "conversionPct", substrate.key))
    prompts.push("绘制底物转化率与" + title((otherProduct ?? product)!.key) + "产率的散点相关性图");
  if (substrate && hasSeries(dataset, "concentrationMgMl", substrate.key))
    prompts.push("查看所有样品" + title(substrate.key) + "HPLC浓度(mg/mL)随PDF文件的变化并包含异常排除样品");
  if (prompts.length < 5) {
    for (const indicator of dataset.indicators) {
      if (prompts.length >= 5) break;
      const label = indicator.label.replace(/\s*\(.*?\)\s*$/u, "");
      const prompt = "生成" + label + "随" + (dataset.sourceKind === "workbook" ? "文件" : "样品编号") + "变化曲线并显示趋势线";
      if (!prompts.includes(prompt)) prompts.push(prompt);
    }
  }
  return prompts.slice(0, 5);
}
