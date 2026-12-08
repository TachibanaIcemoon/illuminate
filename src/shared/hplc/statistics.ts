import { findHplcStatisticsTemplate, statisticsCompoundKey } from "./statistics-template.js";
import { BENZOPHENONE_PHOTOREACTION_PRESET, photoreactionAnalyteKey } from "./photoreaction-presets.js";
import { compoundKey, sampleNameFromPath, type HplcBatch, type HplcMeasurement, type HplcPeak, type HplcResult } from "./types.js";
import {
  hplcStatisticsMetrics, type HplcStatisticGroup, type HplcStatisticMetric,
  type HplcStatisticsPresetInput, type HplcStatisticsSettings,
} from "./statistics-layout.js";

export type HplcStatisticValue = string | number | undefined;

interface CompoundGroup extends HplcStatisticGroup {
  key: string;
  role?: HplcMeasurement["role"];
  headers: string[];
}

interface NumberDisplay { digits: number; percentage?: boolean }

export interface HplcStatisticsRow {
  key: string;
  batchID: string;
  sample: HplcResult;
  values: HplcStatisticValue[];
}

const groupKey = (name: string, role: HplcMeasurement["role"]) => statisticsCompoundKey(name) + "\u0000" + role;
const resultMetric = { product: "yield", substrate: "remaining", reference: "area" } as const;
export const qualityLabels: Record<string, string> = {
  "outside-calibration": "超出校准范围",
  "unknown-calibration-range": "校准范围未登记",
  "mass-balance": "物料衡算待复核",
  "concentration-disagreement": "报告与重算浓度有差异",
  "duplicate-sample": "样品编号重复",
  "negative-concentration": "负浓度待复核",
  "invalid-peak": "人工指定峰无效",
  "shared-peak": "待测物共用峰",
  "low-correlation": "校准相关系数偏低",
  "high-residual": "校准残差偏大",
  "missing-curve": "缺少标准曲线",
  "ambiguous-peak": "RT 窗口内多峰待指定",
  "rt-outside": "峰超出 RT 窗口",
  "rt-missing": "缺少标准保留时间",
  "missing-dilution": "缺少稀释倍数",
  "missing-volume": "缺少反应体积",
  "missing-initial": "缺少初始底物量",
  "missing-mw": "缺少分子量",
  "missing-stoichiometry": "缺少化学计量",
  "name-mismatch": "文件名与报告样品名不一致",
  "name-mismatch-reviewed": "样品身份已人工确认",
  "initial-conflict": "初始量换算冲突",
  "dilution-conflict": "稀释倍数冲突",
  "incomplete-sample": "报告不完整",
};

export function resolveHplcStatisticsPreset(batch: HplcBatch, settings: HplcStatisticsSettings) {
  const explicitlySelected = settings.presets.find((preset) => preset.id === settings.selectedPresetId);
  if (explicitlySelected) return explicitlySelected;
  if (findHplcStatisticsTemplate(batch.references)) return;
  const names = new Set(batch.config.analytes.map((analyte) => statisticsCompoundKey(analyte.name)));
  const matches = settings.presets.filter((preset) => preset.autoMatch && preset.groups.length === names.size &&
    preset.groups.every((group) => names.has(statisticsCompoundKey(group.compound))));
  return matches.length === 1 ? matches[0] : undefined;
}

export function hplcStatisticsAnomaly(value: number, percentage?: boolean): boolean {
  return percentage === true && (value < 0 || value > 100);
}

export const compareHplcResults = (a: HplcResult, b: HplcResult) =>
  a.sample.localeCompare(b.sample, "zh-CN", { numeric: true }) ||
  a.path.localeCompare(b.path, "zh-CN", { numeric: true });

export const largestHplcPeak = (peaks: readonly HplcPeak[]) =>
  peaks.reduce<HplcPeak | undefined>((current, peak) => !current || peak.area > current.area ? peak : current, undefined);

export function statisticMeasurementValue(metric: HplcStatisticMetric, item: HplcMeasurement | undefined, sample: HplcResult): number | undefined {
  if (!item) return;
  switch (metric) {
    case "concentration": return item.concentrationMgMl;
    case "mass": return item.massMg;
    case "yield": return item.yieldPct;
    case "remaining": return item.role === "substrate" ? sample.remainingPct : undefined;
    case "conversion": return item.role === "substrate" ? sample.conversionPct : undefined;
    case "selectivity": return item.selectivityPct;
    case "area": return item.area;
    case "retention": return item.retentionMin;
    case "amount": return item.amountMmol;
  }
}

export function hplcSampleStatistics(batches: readonly HplcBatch[], preset?: HplcStatisticsPresetInput) {
  const template = batches.length === 1 ? findHplcStatisticsTemplate(batches[0].references) : undefined;
  const groups = new Map<string, Omit<CompoundGroup, "headers">>();
  for (const batch of batches) {
    for (const analyte of batch.config.analytes) {
      const key = groupKey(analyte.name, analyte.role);
      if (!groups.has(key)) groups.set(key, {
        key, compound: analyte.name, title: analyte.name, role: analyte.role,
        columns: [{ metric: "concentration" }, { metric: "mass" }, { metric: resultMetric[analyte.role] }],
      });
    }
  }
  const available = [...groups.values()];
  const photoreaction = !preset && !template && batches.length > 0 && batches.every((batch) =>
    BENZOPHENONE_PHOTOREACTION_PRESET.analytes.every((item) => batch.config.analytes.some((analyte) =>
      photoreactionAnalyteKey(analyte.name) === item.key)));
  const configured: Omit<CompoundGroup, "headers">[] = preset
    ? preset.groups.map((group, index) => ({ ...group, key: "preset:" + index }))
    : template ? template.groups.map((heading, index) => {
      const matches = available.filter((group) => statisticsCompoundKey(group.compound) === statisticsCompoundKey(heading.label));
      const existing = matches.length === 1 ? matches[0] : matches.find((group) => group.role === heading.role);
      return { key: existing?.key ?? "template:" + index, compound: existing?.compound ?? heading.label,
        role: existing?.role, title: heading.label, columns: heading.columns };
    }) : photoreaction ? BENZOPHENONE_PHOTOREACTION_PRESET.analytes.flatMap((item) => {
      // Built-in layout of the photoreaction statistics workbook (same headings as 光反应结果统计数据.xlsx).
      const matches = available.filter((group) => photoreactionAnalyteKey(group.compound) === item.key);
      const existing = matches.length === 1 ? matches[0] : matches.find((group) => group.role === item.role);
      if (!existing) return [];
      return [{ key: existing.key, compound: existing.compound, role: existing.role, title: item.label, columns: [
        { metric: "concentration" as const, label: "HPLC (mg/mL)" }, { metric: "mass" as const, label: "折算为反应液里总质量" },
        existing.role === "substrate" ? { metric: "remaining" as const, label: "剩余量（%）" }
          : existing.role === "product" ? { metric: "yield" as const, label: "产率（%）" } : { metric: "area" as const }] }];
    }) : [];
  const assigned = new Set(configured.map((group) => group.key));
  const ordered = [...configured, ...(preset ? [] : available.filter((group) => !assigned.has(group.key)))]
    .map((group) => ({ ...group, columns: [...group.columns] }));
  const conversion = available.some((group) => group.role === "substrate") &&
    !ordered.some((group) => group.columns.some((column) => column.metric === "conversion"));
  // Conversion belongs next to the substrate's remaining amount (剩余量（%） + 转化率 (%)).
  const substrateGroup = conversion ? ordered.find((group) => group.role === "substrate" &&
    group.columns.some((column) => column.metric === "remaining")) : undefined;
  if (substrateGroup) {
    const at = substrateGroup.columns.findIndex((column) => column.metric === "remaining");
    substrateGroup.columns.splice(at + 1, 0, { metric: "conversion", label: "转化率 (%)" });
  }
  const trailingConversion = conversion && !substrateGroup;
  const compounds: CompoundGroup[] = ordered
    .map((group) => ({ ...group, headers: group.columns.map((column) => column.label || hplcStatisticsMetrics[column.metric].label) }));
  const leading = [template?.idHeading || "编号"];
  const trailing = [
    ...(trailingConversion ? ["转化率 (%)"] : []),
    "峰数", "总峰面积", "最大峰 RT (min)", "最大峰面积", "样品状态", "定量及质量提示",
    ...(batches.length > 1 ? ["批次"] : []), "实验组", "报告原编号", "文件名编号", "来源文件",
  ];
  const headers = [...leading, ...compounds.flatMap((group) => group.headers), ...trailing];
  const formats: (NumberDisplay | undefined)[] = [undefined,
    ...compounds.flatMap((group) => group.columns.map(({ metric }) => hplcStatisticsMetrics[metric])),
    ...(trailingConversion ? [hplcStatisticsMetrics.conversion] : []),
    { digits: 0 }, { digits: 4 }, { digits: 3 }, { digits: 4 },
  ];
  const sheetNotes = template?.notes || (batches.length === 1 ? batches[0].config.reaction.conditionNotes?.split(/\r?\n/u)[0] : undefined);
  const batchNote = template?.batchNote;
  const rows: HplcStatisticsRow[] = [];
  for (const batch of batches) {
    const reports = new Map(batch.reports.map((report) => [report.id, report]));
    const warningIndex = new Map<string, Set<string>>();
    for (const warning of batch.analysis.warnings) {
      const label = qualityLabels[warning.code];
      if (!label) continue;
      const key = JSON.stringify([warning.file, warning.sample ?? ""]);
      const list = warningIndex.get(key) ?? new Set<string>();
      list.add(label);
      warningIndex.set(key, list);
    }
    for (const sample of batch.analysis.results) {
      const report = reports.get(sample.id);
      const review = batch.config.reviews[sample.id];
      const notes = new Set(warningIndex.get(JSON.stringify([sample.path, report?.sampleName ?? ""])));
      const largest = report && largestHplcPeak(report.peaks);
      const values = new Map<string, HplcMeasurement[]>();
      for (const item of sample.measurements) {
        const key = statisticsCompoundKey(item.compound);
        const matches = values.get(key);
        if (matches) matches.push(item);
        else values.set(key, [item]);
      }
      const groupMeasurements = compounds.map((group) => {
        const matches = values.get(statisticsCompoundKey(group.compound)) ?? [];
        const eligible = group.role ? matches.filter((item) => item.role === group.role) : matches;
        return eligible.length === 1 ? eligible[0] : undefined;
      });
      const explicitAbsent = new Set(report?.notDetected?.map((item) => compoundKey(item.compound)));
      for (const [index, group] of compounds.entries()) {
        const item = groupMeasurements[index];
        if (!item) continue;
        if (explicitAbsent.has(compoundKey(item.compound))) notes.add(group.title + "未检出");
        else if (item.state === "review") notes.add(group.title + "待复核");
        else if (item.state === "not-detected" && !report?.noPeaks) notes.add(group.title + "无匹配峰");
      }
      const status = review?.excluded ? "已排除" : report?.mismatched && !review?.identityConfirmed ? "编号待核对"
        : report?.noPeaks ? "报告无峰" : sample.excluded ? "待复核" : "纳入统计";
      const fileSample = sampleNameFromPath(sample.path);
      if (report?.mismatched) {
        notes.delete(qualityLabels["name-mismatch"]);
        notes.add("文件名编号 " + fileSample + " ≠ 报告内 Sample Name " + (report.sampleName ?? "—") +
          (review?.identityConfirmed ? "（已确认为 " + sample.sample + "）" : "（待核对）"));
      }
      rows.push({
        key: batch.id + ":" + sample.id, batchID: batch.id, sample,
        values: [
          sample.sample,
          ...compounds.flatMap((group, index) => group.columns.map((column) =>
            statisticMeasurementValue(column.metric, groupMeasurements[index], sample))),
          ...(trailingConversion ? [sample.conversionPct] : []),
          report?.peaks.length, sample.totalPeakArea, largest?.retentionMin, largest?.area, status,
          [...notes].join("；") || undefined, ...(batches.length > 1 ? [batch.name] : []),
          sample.group, report?.sampleName, fileSample, sample.path,
        ],
      });
    }
  }
  rows.sort((a, b) => compareHplcResults(a.sample, b.sample));
  return { leading, compounds, trailing, headers, formats, rows, template, notes: sheetNotes, batchNote };
}
