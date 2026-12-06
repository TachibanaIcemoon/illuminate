import { replicateStatistics } from "../reaction/quantitation.js";
import {
  compoundKey, sampleNameFromPath, type CalibrationPoint, type HplcAnalysis, type HplcAnalyte, type HplcConfig,
  type HplcCurve, type HplcMeasurement, type HplcPeak, type HplcReport, type HplcResult, type HplcWarning,
} from "./types.js";

const positive = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const mean = (numbers: number[]) => numbers.reduce((sum, value) => sum + value, 0) / numbers.length;

export function fitExternalCalibration(points: CalibrationPoint[]): Pick<HplcCurve,
  "slope" | "intercept" | "correlation" | "r2" | "residualSD" | "rangeMgMl" | "points"> {
  if (points.some(({ concentrationMgMl, area }) => !Number.isFinite(concentrationMgMl) ||
    concentrationMgMl < 0 || !Number.isFinite(area) || area < 0)) throw new Error("校准点须为非负浓度与峰面积。");
  if (new Set(points.map((point) => point.concentrationMgMl)).size < 3) throw new Error("线性校准需要至少三个不同浓度。");
  const xs = points.map((point) => point.concentrationMgMl), ys = points.map((point) => point.area);
  const xMean = mean(xs), yMean = mean(ys);
  const sxx = xs.reduce((sum, x) => sum + (x - xMean) ** 2, 0);
  const syy = ys.reduce((sum, y) => sum + (y - yMean) ** 2, 0);
  const sxy = xs.reduce((sum, x, i) => sum + (x - xMean) * (ys[i] - yMean), 0);
  const slope = sxy / sxx;
  const intercept = yMean - slope * xMean;
  if (!positive(slope) || !Number.isFinite(intercept) || !positive(syy)) throw new Error("数据无法拟合斜率为正的线性曲线。");
  const fitted = points.map((point) => ({ ...point, residual: point.area - slope * point.concentrationMgMl - intercept }));
  const sse = fitted.reduce((sum, point) => sum + point.residual ** 2, 0);
  const correlation = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  return {
    slope, intercept, correlation, r2: Math.max(0, Math.min(1, 1 - sse / syy)),
    residualSD: Math.sqrt(sse / (points.length - 2)),
    rangeMgMl: [Math.min(...xs), Math.max(...xs)], points: fitted,
  };
}

const sampleLabel = (report: HplcReport, config: HplcConfig) =>
  config.reviews[report.id]?.correctedName?.trim() || report.sampleName || "样品名缺失";

function qc(code: string, report: HplcReport, reason: string, action: string, severity: HplcWarning["severity"] = "warning"): HplcWarning {
  return { code, file: report.path, sample: report.sampleName, reason, action, severity };
}

function defaultGroup(report: HplcReport, config: HplcConfig, sample: string): string {
  if (config.reviews[report.id]?.group?.trim()) return config.reviews[report.id].group!.trim();
  const key = compoundKey(sample);
  // The longest matching prefix wins, so "329A-A" never swallows a more specific "329A-AB" rule.
  const rule = [...config.groupRules].sort((a, b) => b.prefix.trim().length - a.prefix.trim().length)
    .find(({ prefix }) => prefix.trim() && key.startsWith(compoundKey(prefix)));
  return rule?.group.trim() || "未分组";
}

function selectCalibration(analyte: HplcAnalyte, report: HplcReport, curves: readonly HplcCurve[]) {
  const key = compoundKey(analyte.name);
  const matching = curves.filter((curve) => compoundKey(curve.compound) === key && curve.review !== "pending");
  if (analyte.curveID) return matching.find((curve) => curve.id === analyte.curveID);
  return matching.find((curve) => curveBoundTo(curve, report))
    ?? (matching.filter(sharedCurve).length === 1 ? matching.find(sharedCurve) : undefined);
}

const curveBoundTo = (curve: HplcCurve, report: HplcReport) => curve.reportID === report.id || !!curve.reportIDs?.includes(report.id);
const sharedCurve = (curve: HplcCurve) => !curve.reportID && !curve.reportIDs?.length;

/** Fraction of the target RT used as the automatic window for late-eluting peaks (5.776 min → ±0.124 min). */
export const RETENTION_WINDOW_FRACTION = 0.0215;

/** Effective RT window: an explicit analyte window, otherwise max(batch tolerance, RT × 2.15%). */
export function retentionWindow(targetMin: number, toleranceMin: number, analyteToleranceMin?: number): number {
  if (analyteToleranceMin !== undefined && Number.isFinite(analyteToleranceMin) && analyteToleranceMin > 0) return analyteToleranceMin;
  return Math.max(toleranceMin, Math.abs(targetMin) * RETENTION_WINDOW_FRACTION);
}

interface PeakChoice { peak?: HplcPeak; state: HplcMeasurement["state"]; warning?: HplcWarning }

function choosePeak(report: HplcReport, analyte: HplcAnalyte, config: HplcConfig, curve?: HplcCurve): PeakChoice {
  const manual = config.reviews[report.id]?.peakIDs?.[analyte.id];
  const label = analyte.name;
  const key = compoundKey(label);
  // A calibration recorded with this very report (or its acquisition series) carries the most specific RT.
  const target = (curve && curveBoundTo(curve, report) ? curve.retentionMin : undefined) ?? analyte.retentionMin ?? curve?.retentionMin;
  const window = target === undefined ? 0 : retentionWindow(target, config.toleranceMin, analyte.toleranceMin);
  const inside = (item: HplcPeak) => target === undefined || Math.abs(item.retentionMin - target) <= window + 1e-10;
  if (manual) {
    const peak = report.peaks.find((p) => p.id === manual);
    if (!peak) return { state: "review", warning: qc("invalid-peak", report, label + " 的人工指定峰已不存在。", "重新选择报告中的峰。") };
    return {
      peak, state: "matched", warning: inside(peak) ? undefined : qc("rt-outside", report,
        label + " 的人工指定峰超出保留时间窗口。", "复核标准品保留时间、检测通道及人工指定峰。"),
    };
  }
  if (report.noPeaks || report.notDetected?.some((entry) => compoundKey(entry.compound) === key)) {
    return { state: "not-detected", warning: qc("not-detected", report, label + " 在原报告标记为未检出。", "原报告未提供数值，按需复核检出限。") };
  }
  const named = report.peaks.filter((peak) => peak.compound && compoundKey(peak.compound) === key);
  if (target === undefined && !named.length && report.format === "area-percent") {
    return { state: "review", warning: qc("rt-missing", report, label + " 的标准保留时间缺失。", "录入本批标准保留时间，或人工指定峰。") };
  }
  const candidates = target === undefined ? named
    : report.peaks.filter((peak) => inside(peak) && (!peak.compound || compoundKey(peak.compound) === key));
  if (candidates.length === 1) return { peak: candidates[0], state: "matched" };
  if (candidates.length > 1) {
    return { state: "review", warning: qc("ambiguous-peak", report, label + " 的保留时间窗口命中多个候选峰。", "按峰号人工核对，保留未知峰。") };
  }
  if (named.length) return { state: "review", warning: qc("rt-outside", report, label + " 的命名峰超出保留时间窗口。", "核对标准或人工确认实际峰。") };
  return { state: "not-detected", warning: qc("not-detected", report, label + " 无匹配峰。", "复核保留时间和检出限，按需重测。") };
}

function sampleFactors(reaction: HplcConfig["reaction"], substrateMW: number | undefined, report: HplcReport, warnings: HplcWarning[]) {
  const converted = positive(reaction.initialMassMg) && positive(substrateMW) ? reaction.initialMassMg / substrateMW : undefined;
  let initialMmol = positive(reaction.initialMmol) ? reaction.initialMmol : converted;
  if (positive(reaction.initialMmol) && converted !== undefined &&
      Math.abs(reaction.initialMmol - converted) / reaction.initialMmol > 0.01) {
    warnings.push(qc("initial-conflict", report, "初始底物质量与摩尔量换算不一致。", "核对质量、分子量和初始摩尔量。"));
    initialMmol = undefined;
  }
  const calculated = positive(reaction.sampleVolumeUl) && typeof reaction.solventVolumeUl === "number" && reaction.solventVolumeUl >= 0
    ? (reaction.sampleVolumeUl + reaction.solventVolumeUl) / reaction.sampleVolumeUl : undefined;
  let dilutionFactor = positive(reaction.dilutionFactor) && reaction.dilutionFactor >= 1 ? reaction.dilutionFactor : calculated;
  if (positive(reaction.dilutionFactor) && calculated !== undefined && Math.abs(calculated - reaction.dilutionFactor) / calculated > 0.01) {
    warnings.push(qc("dilution-conflict", report, "稀释倍数与取样、加溶剂体积不一致。", "核对体积或保留一种稀释来源。"));
    dilutionFactor = undefined;
  }
  return {
    initialMmol: positive(initialMmol) ? initialMmol : undefined,
    dilutionFactor: positive(dilutionFactor) ? dilutionFactor : undefined,
    volumeMl: positive(reaction.volumeMl) ? reaction.volumeMl : undefined,
  };
}

function calibrationWarnings(curve: HplcCurve, concentration: number | undefined, config: HplcConfig, report: HplcReport): HplcWarning[] {
  const all: HplcWarning[] = [];
  if (curve.correlation !== undefined && curve.correlation < config.minCorrelation) {
    all.push(qc("low-correlation", report, curve.compound + " 的校准相关系数低于本批阈值。", "检查离群点和标准品，复核校准。"));
  }
  if (curve.points.length > 0 && positive(curve.residualSD) &&
      curve.points.some((point) => Math.abs(point.residual ?? 0) > 2 * curve.residualSD!)) {
    all.push(qc("high-residual", report, curve.compound + " 有超过两倍残差标准差的校准点。", "检查校准残差与原始积分。"));
  }
  if (concentration !== undefined && curve.rangeMgMl &&
      (concentration < curve.rangeMgMl[0] - 1e-12 || concentration > curve.rangeMgMl[1] + 1e-12)) {
    all.push(qc("outside-calibration", report, curve.compound + " 的浓度超出校准范围。", "重新稀释或在核准范围内复测。"));
  }
  if (!curve.rangeMgMl) {
    all.push(qc("unknown-calibration-range", report, curve.compound + " 的校准浓度范围未登记。", "查阅标准品校准记录并填写适用范围。"));
  }
  return all;
}

export function analyzeHplc(
  reports: readonly HplcReport[], curves: readonly HplcCurve[], config: HplcConfig, imported: readonly HplcWarning[] = [],
): HplcAnalysis {
  const warnings = [...imported];
  const duplicateCounts = new Map<string, number>();
  for (const report of reports) {
    const sample = report.sampleName || config.reviews[report.id]?.correctedName;
    if (sample) {
      const key = compoundKey(sampleLabel(report, config));
      duplicateCounts.set(key, (duplicateCounts.get(key) ?? 0) + 1);
    }
  }
  const results = reports.map((report): HplcResult => {
    const review = config.reviews[report.id];
    const sample = sampleLabel(report, config);
    const excluded = !!review?.excluded || (report.mismatched && !review?.identityConfirmed) ||
      !report.peaks.length || (!report.sampleName && !review?.correctedName);
    if (report.mismatched) {
      const mismatch = "文件名 " + sampleNameFromPath(report.path) + " 与报告内部样品名 " + report.sampleName + " 不一致。";
      warnings.push(review?.identityConfirmed
        ? qc("name-mismatch-reviewed", report, mismatch, "已确认当前样品身份为 " + sample + "，见人工修改记录。")
        : qc("name-mismatch", report, mismatch, "比对原始报告后确认样品身份。", "error"));
    }
    if ((duplicateCounts.get(compoundKey(sample)) ?? 0) > 1) warnings.push(qc("duplicate-sample", report,
      "本批包含重复的样品编号。", "核查是否为有意的重复进样或重复文件。"));
    if (report.noPeaks) warnings.push(qc("no-peaks", report, "原报告明确标记 No peaks found。", "核对是否为空白样或无峰进样。"));
    else if ((!report.peaks.length && !report.notDetected?.length) || !report.sampleName) {
      warnings.push(qc("incomplete-sample", report, "样品身份或峰表不完整。", "核对报告或重新导入。", "error"));
    }
    for (const entry of report.notDetected ?? []) if (!config.analytes.some((analyte) => compoundKey(analyte.name) === compoundKey(entry.compound))) {
      warnings.push(qc("not-detected", report, entry.compound + " 在原报告标记为未检出。", "原报告未提供数值。"));
    }
    const factors = sampleFactors(config.reaction, config.analytes.find((item) => item.role === "substrate")?.molecularWeight, report, warnings);
    if (factors.dilutionFactor === undefined) warnings.push(qc("missing-dilution", report, "未设置有效稀释倍数。", "录入稀释倍数或取样与加溶剂体积。"));
    if (factors.volumeMl === undefined) warnings.push(qc("missing-volume", report, "未设置反应体积。", "录入当前批次的反应体积。"));
    if (factors.initialMmol === undefined) warnings.push(qc("missing-initial", report, "未设置初始底物摩尔量。", "录入摩尔量，或底物质量与分子量。"));
    const selected = config.analytes.map((analyte) => {
      const curve = selectCalibration(analyte, report, curves);
      return { analyte, curve, choice: choosePeak(report, analyte, config, curve) };
    });
    const used = new Map<string, number>();
    for (const { choice } of selected) if (choice.peak) used.set(choice.peak.id, (used.get(choice.peak.id) ?? 0) + 1);
    const measurements = selected.map(({ analyte, choice, curve }): HplcMeasurement => {
      const { peak } = choice;
      const base = { analyteID: analyte.id, compound: analyte.name, role: analyte.role };
      if (choice.warning) warnings.push(choice.warning);
      if (!peak) return { ...base, state: choice.state };
      if ((used.get(peak.id) ?? 0) > 1) {
        warnings.push(qc("shared-peak", report, analyte.name + " 与另一待测物匹配至同一峰。", "分别核对不同待测物的真实峰号。"));
        return { ...base, state: "review" };
      }
      if (!curve) warnings.push(qc("missing-curve", report, analyte.name + " 缺少适用的受确认标准曲线。", "指定同物质的曲线版本并核验来源。"));
      const rawCalc = curve && positive(curve.slope) && curve.intercept !== undefined
        ? (peak.area - curve.intercept) / curve.slope : undefined;
      let calculatedMgMl = rawCalc !== undefined && Number.isFinite(rawCalc) ? rawCalc : undefined;
      const reportedMgMl = peak.amountMgMl;
      if ((calculatedMgMl ?? 0) < 0 || (reportedMgMl ?? 0) < 0) {
        // A trace peak smaller than a positive intercept back-calculates slightly below zero. When the magnitude is
        // below the lowest calibration level it is indistinguishable from zero, so it is reported as 0 (flagged).
        const lowest = curve?.rangeMgMl?.[0];
        const trace = calculatedMgMl !== undefined && calculatedMgMl < 0 && peak.area >= 0 && positive(lowest) && -calculatedMgMl < lowest;
        warnings.push(qc("negative-concentration", report, analyte.name + (trace
          ? " 的峰面积低于校准截距，重算浓度为微小负值，已按 0 计。" : " 的报告或重算浓度为负。"),
          trace ? "低于最低校准浓度，按未定量处理；如需数值请浓缩或复测。" : "核对截距、空白和积分，原值保留。"));
        if (trace) calculatedMgMl = 0;
      }
      const usableReported = report.format === "external-standard" || report.format === "peak-table" ? reportedMgMl : undefined;
      const selectedValue = usableReported ?? calculatedMgMl;
      const concentrationMgMl = selectedValue !== undefined && selectedValue >= 0 ? selectedValue : undefined;
      const differenceMgMl = reportedMgMl !== undefined && calculatedMgMl !== undefined ? calculatedMgMl - reportedMgMl : undefined;
      if (curve) warnings.push(...calibrationWarnings(curve, concentrationMgMl ?? calculatedMgMl, config, report));
      if (differenceMgMl !== undefined && Math.abs(differenceMgMl) > Math.max(0.001, Math.abs(reportedMgMl!) * 0.05)) {
        warnings.push(qc("concentration-disagreement", report, analyte.name + " 的外标重算值与原报告存在明显差异。", "检查曲线、积分和报告采用的校准设置。"));
      }
      const reactionConcentrationMgMl = concentrationMgMl === undefined || !positive(factors.dilutionFactor) ? undefined : concentrationMgMl * factors.dilutionFactor;
      const massMg = reactionConcentrationMgMl === undefined || !positive(factors.volumeMl) ? undefined : reactionConcentrationMgMl * factors.volumeMl;
      if (massMg !== undefined && !positive(analyte.molecularWeight)) warnings.push(qc("missing-mw", report,
        analyte.name + " 缺少分子量。", "输入对应物质的分子量，再换算摩尔数。"));
      const amountMmol = massMg === undefined || !positive(analyte.molecularWeight) ? undefined : massMg / analyte.molecularWeight;
      if (amountMmol !== undefined && analyte.role === "product" && !positive(analyte.productPerSubstrate)) warnings.push(qc("missing-stoichiometry",
        report, analyte.name + " 缺少反应化学计量。", "填写每摩尔底物对应的理论产物摩尔数。"));
      const equivalentMmol = analyte.role === "product" && amountMmol !== undefined && positive(analyte.productPerSubstrate)
        ? amountMmol / analyte.productPerSubstrate : undefined;
      return {
        ...base, state: "matched", peakID: peak.id, retentionMin: peak.retentionMin, area: peak.area, curveID: curve?.id,
        reportedMgMl, calculatedMgMl, differenceMgMl, concentrationMgMl, reactionConcentrationMgMl, massMg, amountMmol, equivalentMmol,
      };
    });
    const remainingMmol = measurements.find((item) => item.role === "substrate")?.amountMmol;
    const remainingPct = remainingMmol !== undefined && positive(factors.initialMmol) ? remainingMmol / factors.initialMmol * 100 : undefined;
    const consumed = remainingMmol !== undefined && positive(factors.initialMmol) ? factors.initialMmol - remainingMmol : undefined;
    if (consumed !== undefined && consumed < 0) warnings.push(qc("mass-balance", report, "测得的剩余底物超过初始投料。", "核对稀释、体积、峰与初始量。"));
    const consumedMmol = consumed !== undefined && consumed >= 0 ? consumed : undefined;
    const conversionPct = consumedMmol !== undefined && positive(factors.initialMmol) ? consumedMmol / factors.initialMmol * 100 : undefined;
    for (const item of measurements) {
      if (item.equivalentMmol === undefined) continue;
      if (positive(factors.initialMmol)) item.yieldPct = item.equivalentMmol / factors.initialMmol * 100;
      if (positive(consumedMmol)) item.selectivityPct = item.equivalentMmol / consumedMmol * 100;
      if ((item.yieldPct ?? 0) > 100 || (item.selectivityPct ?? 0) > 100) warnings.push(qc("mass-balance", report,
        item.compound + " 的摩尔产率或选择性超过 100%。", "保留实算结果并复核计量、峰归属与稀释。"));
    }
    return {
      id: report.id, fileID: report.fileID, path: report.path, sample, group: defaultGroup(report, config, sample), excluded,
      totalPeakArea: report.peaks.length ? report.peaks.reduce((sum, peak) => sum + peak.area, 0) : undefined,
      initialMmol: factors.initialMmol, dilutionFactor: factors.dilutionFactor, remainingMmol, remainingPct, consumedMmol, conversionPct, measurements,
    };
  });
  return { results, warnings };
}

const curveNumber = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? "" : Number(value.toPrecision(10)).toString();

/**
 * Collapses identical report-embedded calibrations (same compound, slope, intercept and RT, as printed on every
 * ChemStation External Standard Report of one sequence) into a single shared curve listing all its reports.
 */
export function dedupeHplcCurves(curves: readonly HplcCurve[]): { curves: HplcCurve[]; merged: number } {
  const groups = new Map<string, HplcCurve[]>();
  const result: (HplcCurve | string)[] = [];
  for (const curve of curves) {
    if (curve.review !== "embedded" || !positive(curve.slope) || curve.intercept === undefined) { result.push(curve); continue; }
    const key = [compoundKey(curve.compound), curveNumber(curve.slope), curveNumber(curve.intercept), curveNumber(curve.retentionMin)].join("\u0000");
    const group = groups.get(key);
    if (group) group.push(curve);
    else { groups.set(key, [curve]); result.push(key); }
  }
  let merged = 0;
  const output = result.map((item): HplcCurve => {
    if (typeof item !== "string") return item;
    const group = groups.get(item)!;
    if (group.length === 1) return group[0];
    merged += group.length - 1;
    const [first] = group;
    const reportIDs = [...new Set(group.flatMap((curve) => [...curve.reportIDs ?? [], ...curve.reportID ? [curve.reportID] : []]))];
    const pick = <K extends "correlation" | "r2" | "residualSD" | "rangeMgMl">(name: K) => group.find((curve) => curve[name] !== undefined)?.[name];
    return {
      ...first, reportID: undefined, reportIDs,
      source: first.source + "（与另外 " + (group.length - 1) + " 份报告内嵌曲线完全一致，已合并）",
      correlation: pick("correlation"), r2: pick("r2"), residualSD: pick("residualSD"), rangeMgMl: pick("rangeMgMl"),
      points: group.find((curve) => curve.points.length)?.points ?? [],
    };
  });
  return { curves: output, merged };
}

/** Sample-number stem: trailing replicate numbers are removed (325B-A-1 / 325B-A02 / 330A-B10 → 325B-A / 330A-B). */
export function hplcSampleStem(sample: string): string | undefined {
  const text = sample.normalize("NFKC").trim();
  const stem = text.replace(/(?:[-_\s.#]+\d+|(?<=\p{L})\d{1,3})$/u, "").replace(/[-_\s.#]+$/u, "");
  return stem && stem !== text && /\p{L}|\d/u.test(stem) ? stem : undefined;
}

/** Infers group rules from shared sample stems; a stem is a group only when ≥2 samples share it. */
export function inferHplcGroupRules(samples: readonly string[], limit = 200): HplcConfig["groupRules"] {
  const counts = new Map<string, { stem: string; count: number }>();
  for (const sample of new Set(samples.map((item) => item.trim()).filter(Boolean))) {
    const stem = hplcSampleStem(sample);
    if (!stem) continue;
    const key = compoundKey(stem);
    const entry = counts.get(key) ?? { stem, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  return [...counts.values()].filter(({ count }) => count >= 2)
    .sort((a, b) => b.stem.length - a.stem.length || a.stem.localeCompare(b.stem, "zh-CN", { numeric: true }))
    .slice(0, limit).map(({ stem }) => ({ prefix: stem.slice(0, 240), group: stem.slice(0, 240) }));
}

export type HplcMetric = "yield" | "conversion" | "selectivity" | "area" | "concentration" | "mass" | "remaining";
export const hplcMetricLabels: Record<HplcMetric, string> = {
  yield: "摩尔产率 (%)", conversion: "转化率 (%)", selectivity: "选择性 (%)", area: "峰面积", concentration: "进样浓度 (mg/mL)",
  mass: "反应液质量 (mg)", remaining: "底物剩余率 (%)",
};
export type HplcGroupKey = "group" | "sample" | "batch";
export const HPLC_TOTAL_PEAKS = "(total-peaks)";
export interface HplcStatistic { label: string; n: number; mean?: number; sd?: number }

export function metricValue(result: HplcResult, metric: HplcMetric, compound: string): number | undefined {
  if (metric === "conversion") return result.conversionPct;
  if (metric === "remaining") return result.remainingPct;
  if (metric === "area" && compound === HPLC_TOTAL_PEAKS) return result.totalPeakArea;
  const item = result.measurements.find((m) => compoundKey(m.compound) === compoundKey(compound));
  return item?.[{ yield: "yieldPct", selectivity: "selectivityPct", area: "area", concentration: "concentrationMgMl", mass: "massMg" }[metric] as
    "yieldPct" | "selectivityPct" | "area" | "concentrationMgMl" | "massMg"];
}

export function groupStatistics(
  batches: readonly { name: string; results: readonly HplcResult[] }[], metric: HplcMetric, compound: string, key: HplcGroupKey,
): HplcStatistic[] {
  const groups = new Map<string, number[]>();
  for (const batch of batches) for (const result of batch.results) {
    if (result.excluded) continue;
    if (key === "group" && result.group === "未分组") continue;
    const label = key === "batch" ? batch.name : result[key];
    const value = metricValue(result, metric, compound);
    if (value === undefined || !Number.isFinite(value)) continue;
    const group = groups.get(label) ?? [];
    group.push(value);
    groups.set(label, group);
  }
  return [...groups].map(([label, values]) => ({ label, ...replicateStatistics(values) }));
}
