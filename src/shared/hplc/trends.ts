import { compareHplcResults, largestHplcPeak, statisticMeasurementValue } from "./statistics.js";
import { hplcStatisticsMetrics, type HplcStatisticsPresetInput } from "./statistics-layout.js";
import { findHplcStatisticsTemplate, statisticsCompoundKey } from "./statistics-template.js";
import type { HplcBatch } from "./types.js";

const compoundMetrics = ["concentration", "mass", "amount", "yield", "selectivity", "area", "retention"] as const;
const definitions = {
  ...hplcStatisticsMetrics,
  concentration: { ...hplcStatisticsMetrics.concentration, label: "进样浓度 (mg/mL)" },
  totalArea: { label: "总峰面积", digits: 4 },
  peakCount: { label: "峰数", digits: 0 },
  largestArea: { label: "最大峰面积", digits: 4 },
  largestRetention: { label: "最大峰 RT (min)", digits: 3 },
};
export type HplcTrendMetric = keyof typeof definitions;
const displayOrder: readonly HplcTrendMetric[] = [
  "concentration", "mass", "yield", "remaining", "conversion", "selectivity", "amount",
  "area", "retention", "totalArea", "peakCount", "largestArea", "largestRetention",
];

export interface HplcTrendSeries {
  id: string;
  title: string;
  values: (number | undefined)[];
  displayValues?: (string | undefined)[];
}

export interface HplcTrendIndicator {
  id: string;
  label: string;
  digits: number;
  percentage?: boolean;
  series: HplcTrendSeries[];
}

export interface HplcTrendSample {
  id: string;
  label: string;
  path: string;
  group?: string;
  excluded?: boolean;
  detail?: string;
  review?: string;
}

export function hplcTrendData(batch: HplcBatch, preset?: HplcStatisticsPresetInput) {
  const samples = batch.analysis.results.slice().sort(compareHplcResults);
  const reports = new Map(batch.reports.map((item) => [item.id, item]));
  const template = findHplcStatisticsTemplate(batch.references);
  const aliases = new Map(template?.groups.map(({ label }) => [statisticsCompoundKey(label), label]));
  for (const { compound, title } of preset?.groups ?? []) aliases.set(statisticsCompoundKey(compound), title);
  const titleFor = (name: string) => aliases.get(statisticsCompoundKey(name)) ?? name;
  const substrate = batch.config.analytes.find((analyte) => analyte.role === "substrate");
  const trends = new Map<HplcTrendMetric, Map<string, HplcTrendSeries>>();
  const record = (metric: HplcTrendMetric, id: string, title: string, index: number, value: number | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    let indicator = trends.get(metric);
    if (!indicator) trends.set(metric, indicator = new Map());
    let series = indicator.get(id);
    if (!series) indicator.set(id, series = { id, title, values: Array(samples.length).fill(undefined) });
    series.values[index] = value;
  };
  samples.forEach((sample, index) => {
    const report = reports.get(sample.id);
    const largest = report && largestHplcPeak(report.peaks);
    record("remaining", "sample", substrate ? titleFor(substrate.name) : definitions.remaining.label, index, sample.remainingPct);
    record("conversion", "sample", substrate ? titleFor(substrate.name) : definitions.conversion.label, index, sample.conversionPct);
    record("totalArea", "sample", definitions.totalArea.label, index, sample.totalPeakArea);
    record("peakCount", "sample", definitions.peakCount.label, index, report?.peaks.length);
    record("largestArea", "sample", definitions.largestArea.label, index, largest?.area);
    record("largestRetention", "sample", definitions.largestRetention.label, index, largest?.retentionMin);
    for (const measurement of sample.measurements) {
      const id = measurement.analyteID;
      const title = titleFor(measurement.compound);
      for (const metric of compoundMetrics)
        record(metric, id, title, index, statisticMeasurementValue(metric, measurement, sample));
    }
  });
  const indicators = displayOrder.flatMap((id): HplcTrendIndicator[] => {
    const series = trends.get(id);
    return series ? [{ id, ...definitions[id], series: [...series.values()] }] : [];
  });
  return { samples, indicators };
}

export function hplcTrendSegments(values: readonly (number | undefined)[]) {
  const segments: { index: number; value: number }[][] = [];
  let current: { index: number; value: number }[] | undefined;
  values.forEach((value, index) => {
    if (value === undefined || !Number.isFinite(value)) {
      current = undefined;
      return;
    }
    if (!current) {
      current = [];
      segments.push(current);
    }
    current.push({ index, value });
  });
  return segments;
}
