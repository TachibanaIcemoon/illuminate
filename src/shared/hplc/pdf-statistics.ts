import {
  compoundKey, sampleNameFromPath, type HplcAnalyte, type HplcBatch, type HplcMeasurement, type HplcPeak,
  type HplcReport, type HplcResult, type ReportFormat,
} from "./types.js";

/* ------------------------------------------------------------------------------------------------
 * 单 PDF 色谱与统计深度分析
 * 每一份 PDF 报告 → 峰统计（面积占比、理论塔板数 N、分离度 Rs）、定量与物料衡算、组内/全批统计位置、自动诊断。
 * 本模块只读取 HplcBatch（含 analyzeHplc 的结果），不修改任何输入。
 * ---------------------------------------------------------------------------------------------- */

export type HplcPdfDiagnosisLevel = "ok" | "info" | "warning" | "error";

export interface HplcPdfDiagnosis {
  level: HplcPdfDiagnosisLevel;
  code: string;
  title: string;
  detail: string;
}

export interface HplcPdfPeakStatistic {
  id: string;
  number: number;
  retentionMin: number;
  widthMin?: number;
  area: number;
  height?: number;
  type?: string;
  /** 峰面积 / 总峰面积 × 100 */
  areaSharePct?: number;
  /** N = 16 (tR / W)²，W 为峰宽（min） */
  theoreticalPlates?: number;
  /** Rs = 2 (tR2 − tR1) / (W1 + W2)，与按保留时间排序的前一峰比较 */
  resolutionFromPrev?: number;
  /** 匹配到的目标物名称（来自定量结果） */
  matchedAnalyte?: string;
  matchedRole?: HplcAnalyte["role"];
  /** RT − 目标 RT（min） */
  rtDeltaMin?: number;
  /** 报告原文中的物质名 */
  compound?: string;
}

export interface HplcPdfAnalyteStatistic {
  analyteID: string;
  compound: string;
  role: HplcAnalyte["role"];
  state: HplcMeasurement["state"];
  peakID?: string;
  retentionMin?: number;
  targetRetentionMin?: number;
  rtDeltaMin?: number;
  area?: number;
  areaSharePct?: number;
  concentrationMgMl?: number;
  massMg?: number;
  amountMmol?: number;
  equivalentMmol?: number;
  yieldPct?: number;
  selectivityPct?: number;
  /** 仅底物：剩余率 % */
  remainingPct?: number;
  calibrationRangeMgMl?: [number, number];
  outsideCalibration?: boolean;
}

export type HplcPdfMetricKey = "yield" | "conversion" | "totalArea" | "massBalance";

export interface HplcPdfMetricPosition {
  metric: HplcPdfMetricKey;
  label: string;
  unit: string;
  value?: number;
  group: {
    label: string;
    n: number;
    mean?: number;
    sd?: number;
    rsdPct?: number;
    zScore?: number;
    rankInGroup?: number;
  };
  batch: {
    n: number;
    batchMean?: number;
    batchSD?: number;
    batchZScore?: number;
    percentile?: number;
  };
}

export interface HplcPdfStatisticalReport {
  // Identity & metadata
  fileID: string;
  reportID: string;
  path: string;
  fileName: string;
  fileSampleID: string;
  internalSampleName?: string;
  effectiveSampleName: string;
  mismatched: boolean;
  identityConfirmed: boolean;
  group: string;
  groupInferred: boolean;
  format: ReportFormat;
  injectionDate?: string;
  injectionVolumeUl?: number;
  wavelengthNm?: number;
  excluded: boolean;
  noPeaks: boolean;
  // Chromatographic statistics
  peakCount: number;
  totalArea?: number;
  totalHeight?: number;
  retentionSpanMin?: [number, number];
  dominantPeak?: { peakID: string; retentionMin: number; area: number; areaSharePct?: number; compound?: string };
  matchedPeakCount: number;
  matchedAreaSharePct?: number;
  unidentifiedPeakCount: number;
  impurityAreaSharePct?: number;
  meanTheoreticalPlates?: number;
  minResolution?: number;
  peaks: HplcPdfPeakStatistic[];
  // Quantitative metrics
  analytes: HplcPdfAnalyteStatistic[];
  primaryProduct?: string;
  primaryYieldPct?: number;
  initialMmol?: number;
  remainingMmol?: number;
  conversionPct?: number;
  remainingPct?: number;
  productEquivalentMmol?: number;
  massBalancePct?: number;
  // Statistical position
  comparisons: HplcPdfMetricPosition[];
  // Diagnoses
  diagnoses: HplcPdfDiagnosis[];
  qcLevel: HplcPdfDiagnosisLevel;
}

export interface HplcPdfBatchSummary {
  total: number;
  valid: number;
  excluded: number;
  quantifiedOk: number;
  anomalies: number;
  errors: number;
  outliers: number;
  blanks: number;
  mismatched: number;
  primaryProduct?: string;
  meanMassBalancePct?: number;
  sdMassBalancePct?: number;
  meanPrimaryYieldPct?: number;
  sdPrimaryYieldPct?: number;
  meanConversionPct?: number;
  meanImpurityAreaSharePct?: number;
  groups: {
    group: string;
    n: number;
    meanYieldPct?: number;
    sdYieldPct?: number;
    rsdYieldPct?: number;
    meanConversionPct?: number;
    meanMassBalancePct?: number;
    anomalies: number;
  }[];
}

/* ------------------------------------------------------------------------------------------------ */

export const HPLC_PDF_THRESHOLDS = {
  massBalanceHighPct: 108,
  massBalanceLowPct: 75,
  impurityHighPct: 25,
  outlierZ: 2,
  minResolution: 1.5,
  lowPlates: 2000,
  defaultSigmaMin: 0.035,
} as const;

export const hplcPdfMetricLabels: Record<HplcPdfMetricKey, { label: string; unit: string }> = {
  yield: { label: "主产物产率", unit: "%" },
  conversion: { label: "转化率", unit: "%" },
  totalArea: { label: "总峰面积", unit: "mAU·s" },
  massBalance: { label: "物料衡算闭合度", unit: "%" },
};

const levelRank: Record<HplcPdfDiagnosisLevel, number> = { ok: 0, info: 1, warning: 2, error: 3 };
const finite = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value);
const positive = (value: number | undefined): value is number => finite(value) && value > 0;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function describeValues(values: readonly number[]): { n: number; mean?: number; sd?: number; rsdPct?: number } {
  const clean = values.filter(Number.isFinite);
  if (!clean.length) return { n: 0 };
  const mean = sum(clean) / clean.length;
  const sd = clean.length > 1 ? Math.sqrt(sum(clean.map((value) => (value - mean) ** 2)) / (clean.length - 1)) : undefined;
  const rsdPct = sd !== undefined && Math.abs(mean) > 1e-12 ? Math.abs(sd / mean) * 100 : undefined;
  return { n: clean.length, mean, sd, rsdPct };
}

/** 由样品编号推断实验组前缀，例如 325B-A-1 → 325B-A，S12 → S。 */
export function inferHplcGroupPrefix(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "未分组";
  const replicate = /[\s_\-–—.#]*[(（]\s*\d+\s*[)）]$/;
  const stripped = (replicate.test(trimmed) ? trimmed.replace(replicate, "") : trimmed.replace(/[\s_\-–—.#]*\d+$/, ""))
    .replace(/[\s_\-–—.#]+$/, "");
  return stripped || trimmed;
}

/** 理论塔板数 N = 16 (tR / W)² */
export function theoreticalPlates(retentionMin: number, widthMin: number | undefined): number | undefined {
  if (!positive(widthMin) || !positive(retentionMin)) return undefined;
  return 16 * (retentionMin / widthMin) ** 2;
}

/** 分离度 Rs = 2 (tR2 − tR1) / (W1 + W2) */
export function peakResolution(first: Pick<HplcPeak, "retentionMin" | "widthMin">, second: Pick<HplcPeak, "retentionMin" | "widthMin">): number | undefined {
  if (!positive(first.widthMin) || !positive(second.widthMin)) return undefined;
  return 2 * Math.abs(second.retentionMin - first.retentionMin) / (first.widthMin + second.widthMin);
}

function zScore(value: number | undefined, mean: number | undefined, sd: number | undefined) {
  return finite(value) && finite(mean) && positive(sd) ? (value - mean) / sd : undefined;
}

function percentRank(value: number | undefined, values: readonly number[]) {
  if (!finite(value) || !values.length) return undefined;
  const below = values.filter((item) => item < value).length;
  const equal = values.filter((item) => item === value).length;
  return (below + 0.5 * equal) / values.length * 100;
}

/* ------------------------------------------------------------------------------------------------ */

interface Base extends Omit<HplcPdfStatisticalReport, "comparisons" | "diagnoses" | "qcLevel"> {
  report: HplcReport;
  result?: HplcResult;
}

function pickPrimaryProduct(batch: HplcBatch): string | undefined {
  const products = batch.config.analytes.filter((analyte) => analyte.role === "product");
  if (!products.length) return undefined;
  let best: { name: string; mean: number } | undefined;
  for (const product of products) {
    const key = compoundKey(product.name);
    const values = batch.analysis.results.filter((result) => !result.excluded).flatMap((result) => {
      const value = result.measurements.find((item) => item.role === "product" && compoundKey(item.compound) === key)?.yieldPct;
      return finite(value) ? [value] : [];
    });
    const { mean } = describeValues(values);
    if (finite(mean) && (!best || mean > best.mean)) best = { name: product.name, mean };
  }
  return best?.name ?? products[0].name;
}

function buildBase(batch: HplcBatch, report: HplcReport, primaryProduct: string | undefined): Base {
  const result = batch.analysis.results.find((item) => item.id === report.id)
    ?? batch.analysis.results.find((item) => item.fileID === report.fileID && item.path === report.path);
  const review = batch.config.reviews[report.id];
  const fileName = report.path.split(/[/\\]/).at(-1) ?? report.path;
  const fileSampleID = sampleNameFromPath(report.path);
  const effectiveSampleName = result?.sample ?? (review?.correctedName?.trim() || report.sampleName || fileSampleID);
  const assigned = result?.group?.trim();
  const groupInferred = !assigned || assigned === "未分组";
  const group = groupInferred ? inferHplcGroupPrefix(effectiveSampleName) : assigned;
  const excluded = result?.excluded ?? (!!review?.excluded || (report.mismatched && !review?.identityConfirmed) || !report.peaks.length);

  const peaks = report.peaks;
  const totalArea = peaks.length ? sum(peaks.map((peak) => peak.area)) : undefined;
  const heights = peaks.map((peak) => peak.height).filter(finite);
  const totalHeight = heights.length ? sum(heights) : undefined;
  const share = (area: number | undefined) => finite(area) && positive(totalArea) ? area / totalArea * 100 : undefined;

  const analyteByID = new Map(batch.config.analytes.map((analyte) => [analyte.id, analyte]));
  const curveByID = new Map(batch.curves.map((curve) => [curve.id, curve]));
  const measurements = result?.measurements ?? [];
  const targetFor = (item: HplcMeasurement) => analyteByID.get(item.analyteID)?.retentionMin
    ?? (item.curveID ? curveByID.get(item.curveID)?.retentionMin : undefined);

  const analytes = measurements.map((item): HplcPdfAnalyteStatistic => {
    const target = targetFor(item);
    const curve = item.curveID ? curveByID.get(item.curveID) : undefined;
    const concentration = item.concentrationMgMl ?? item.calculatedMgMl;
    const range = curve?.rangeMgMl;
    return {
      analyteID: item.analyteID, compound: item.compound, role: item.role, state: item.state, peakID: item.peakID,
      retentionMin: item.retentionMin, targetRetentionMin: target,
      rtDeltaMin: finite(item.retentionMin) && finite(target) ? item.retentionMin - target : undefined,
      area: item.area, areaSharePct: share(item.area), concentrationMgMl: item.concentrationMgMl, massMg: item.massMg,
      amountMmol: item.amountMmol, equivalentMmol: item.equivalentMmol, yieldPct: item.yieldPct, selectivityPct: item.selectivityPct,
      remainingPct: item.role === "substrate" ? result?.remainingPct : undefined,
      calibrationRangeMgMl: range,
      outsideCalibration: range && finite(concentration) ? concentration < range[0] - 1e-12 || concentration > range[1] + 1e-12 : undefined,
    };
  });

  const matchedByPeak = new Map<string, HplcPdfAnalyteStatistic>();
  for (const item of analytes) if (item.state === "matched" && item.peakID) matchedByPeak.set(item.peakID, item);

  const sorted = [...peaks].sort((a, b) => a.retentionMin - b.retentionMin);
  const peakStats = sorted.map((peak, index): HplcPdfPeakStatistic => {
    const matched = matchedByPeak.get(peak.id);
    return {
      id: peak.id, number: peak.number, retentionMin: peak.retentionMin, widthMin: peak.widthMin, area: peak.area,
      height: peak.height, type: peak.type, areaSharePct: share(peak.area),
      theoreticalPlates: theoreticalPlates(peak.retentionMin, peak.widthMin),
      resolutionFromPrev: index > 0 ? peakResolution(sorted[index - 1], peak) : undefined,
      matchedAnalyte: matched?.compound, matchedRole: matched?.role, rtDeltaMin: matched?.rtDeltaMin, compound: peak.compound,
    };
  });

  const dominant = peaks.reduce<HplcPeak | undefined>((current, peak) => !current || peak.area > current.area ? peak : current, undefined);
  const matchedPeaks = peakStats.filter((peak) => peak.matchedAnalyte);
  const matchedArea = sum(matchedPeaks.map((peak) => peak.area));
  const hasTargets = batch.config.analytes.length > 0;
  const matchedAreaSharePct = positive(totalArea) && hasTargets ? matchedArea / totalArea * 100 : undefined;
  const plates = peakStats.map((peak) => peak.theoreticalPlates).filter(finite);
  const resolutions = peakStats.map((peak) => peak.resolutionFromPrev).filter(finite);

  // 物料衡算：剩余底物 + Σ产物底物当量（equivalentMmol = amountMmol / productPerSubstrate）
  const initialMmol = result?.initialMmol;
  const remainingMmol = result?.remainingMmol;
  let incomplete = false, quantified = 0;
  const substrate = analytes.filter((item) => item.role === "substrate");
  const products = analytes.filter((item) => item.role === "product");
  let substrateMmol = 0;
  for (const item of substrate) {
    if (item.state === "not-detected") continue;
    if (item.state === "matched" && finite(item.amountMmol)) { substrateMmol += item.amountMmol; quantified++; } else incomplete = true;
  }
  let productEquivalent = 0;
  for (const item of products) {
    if (item.state === "not-detected") continue;
    if (item.state === "matched" && finite(item.equivalentMmol)) { productEquivalent += item.equivalentMmol; quantified++; } else incomplete = true;
  }
  const massBalancePct = positive(initialMmol) && !incomplete && quantified > 0 && peaks.length > 0
    ? (substrateMmol + productEquivalent) / initialMmol * 100 : undefined;
  const productEquivalentMmol = products.some((item) => finite(item.equivalentMmol)) ? productEquivalent : undefined;

  const primary = primaryProduct ? analytes.find((item) => item.role === "product" && compoundKey(item.compound) === compoundKey(primaryProduct)) : undefined;

  return {
    report, result,
    fileID: report.fileID, reportID: report.id, path: report.path, fileName, fileSampleID,
    internalSampleName: report.sampleName, effectiveSampleName, mismatched: report.mismatched,
    identityConfirmed: !!review?.identityConfirmed, group, groupInferred, format: report.format,
    injectionDate: report.injectionDate, injectionVolumeUl: report.injectionVolumeUl, wavelengthNm: report.wavelengthNm,
    excluded, noPeaks: !!report.noPeaks || !peaks.length,
    peakCount: peaks.length, totalArea, totalHeight,
    retentionSpanMin: sorted.length ? [sorted[0].retentionMin, sorted.at(-1)!.retentionMin] : undefined,
    dominantPeak: dominant ? {
      peakID: dominant.id, retentionMin: dominant.retentionMin, area: dominant.area, areaSharePct: share(dominant.area),
      compound: matchedByPeak.get(dominant.id)?.compound ?? dominant.compound,
    } : undefined,
    matchedPeakCount: matchedPeaks.length,
    matchedAreaSharePct,
    unidentifiedPeakCount: peaks.length - matchedPeaks.length,
    impurityAreaSharePct: matchedAreaSharePct === undefined ? undefined : Math.max(0, 100 - matchedAreaSharePct),
    meanTheoreticalPlates: plates.length ? sum(plates) / plates.length : undefined,
    minResolution: resolutions.length ? Math.min(...resolutions) : undefined,
    peaks: peakStats,
    analytes, primaryProduct, primaryYieldPct: primary?.yieldPct,
    initialMmol, remainingMmol, conversionPct: result?.conversionPct, remainingPct: result?.remainingPct,
    productEquivalentMmol, massBalancePct,
  };
}

function metricOf(base: Base, metric: HplcPdfMetricKey): number | undefined {
  switch (metric) {
    case "yield": return base.primaryYieldPct;
    case "conversion": return base.conversionPct;
    case "totalArea": return base.totalArea;
    case "massBalance": return base.massBalancePct;
  }
}

function comparisonsFor(base: Base, all: readonly Base[]): HplcPdfMetricPosition[] {
  const valid = all.filter((item) => !item.excluded);
  const groupMembers = valid.filter((item) => item.group === base.group);
  return (Object.keys(hplcPdfMetricLabels) as HplcPdfMetricKey[]).map((metric) => {
    const value = metricOf(base, metric);
    const groupValues = groupMembers.map((item) => metricOf(item, metric)).filter(finite);
    const batchValues = valid.map((item) => metricOf(item, metric)).filter(finite);
    const group = describeValues(groupValues), batch = describeValues(batchValues);
    const rank = finite(value) && groupValues.length ? groupValues.filter((item) => item > value).length + 1 : undefined;
    return {
      metric, ...hplcPdfMetricLabels[metric], value,
      group: { label: base.group, n: group.n, mean: group.mean, sd: group.sd, rsdPct: group.rsdPct,
        zScore: zScore(value, group.mean, group.sd), rankInGroup: rank },
      batch: { n: batch.n, batchMean: batch.mean, batchSD: batch.sd, batchZScore: zScore(value, batch.mean, batch.sd),
        percentile: percentRank(value, batchValues) },
    };
  });
}

const fmt = (value: number | undefined, digits = 2) => finite(value) ? Number(value.toFixed(digits)).toString() : "—";

function diagnose(batch: HplcBatch, base: Base, comparisons: readonly HplcPdfMetricPosition[]): HplcPdfDiagnosis[] {
  const list: HplcPdfDiagnosis[] = [];
  const push = (level: HplcPdfDiagnosisLevel, code: string, title: string, detail: string) => list.push({ level, code, title, detail });
  const T = HPLC_PDF_THRESHOLDS;
  const tolerance = batch.config.toleranceMin;
  const review = batch.config.reviews[base.reportID];

  if (base.mismatched) {
    if (base.identityConfirmed) push("info", "name-mismatch-reviewed", "编号错位（已人工确认）",
      `文件名 ${base.fileSampleID} 与报告内部 Sample Name ${base.internalSampleName ?? "—"} 不一致，已确认按 ${base.effectiveSampleName} 统计。`);
    else push("error", "name-mismatch", "编号错位",
      `文件名 ${base.fileSampleID} 与报告内部 Sample Name ${base.internalSampleName ?? "—"} 不一致；确认样品身份前该 PDF 不纳入统计。请比对原始 PDF 后在「报告解析」中确认。`);
  }
  if (review?.excluded) push("info", "excluded", "已人工排除", "该 PDF 已在人工复核中标记为排除，不参与组内与全批统计。");

  if (base.noPeaks) {
    push("warning", "blank", "空白或未检出峰", base.report.noPeaks
      ? "报告原文标记 No peaks found：可能为溶剂空白、进样失败或浓度低于检出限。"
      : "峰表为空：可能为溶剂空白、积分失败或解析不完整，请打开原 PDF 复核。");
  } else if (batch.config.analytes.length && base.matchedPeakCount === 0) {
    push("warning", "no-target", "未匹配到目标物峰", `共 ${base.peakCount} 个峰，但没有峰匹配到已设定的底物/产物，请核对保留时间窗口（±${fmt(tolerance, 3)} min）。`);
  }

  const overYield = base.analytes.filter((item) => (item.yieldPct ?? 0) > 100);
  if ((base.massBalancePct ?? 0) > T.massBalanceHighPct || overYield.length) {
    const parts = [
      ...(finite(base.massBalancePct) && base.massBalancePct > T.massBalanceHighPct ? [`物料衡算闭合度 ${fmt(base.massBalancePct, 1)}% > ${T.massBalanceHighPct}%`] : []),
      ...overYield.map((item) => `${item.compound} 产率 ${fmt(item.yieldPct, 1)}% > 100%`),
    ];
    push("warning", "evaporation", "疑似溶剂挥发 / 样品浓缩",
      `${parts.join("；")}。常见原因：储存期间乙腈等溶剂挥发导致样品浓缩、稀释倍数或反应体积录入偏小、峰归属错误。建议核对稀释与体积，必要时重新进样。`);
  }
  if (finite(base.massBalancePct) && base.massBalancePct < T.massBalanceLowPct) {
    push("warning", "low-mass-balance", "物料衡算偏低",
      `闭合度仅 ${fmt(base.massBalancePct, 1)}% (< ${T.massBalanceLowPct}%)：可能存在副反应、未定量的副产物峰、产物沉淀/吸附或挥发损失。`);
  }
  if (finite(base.impurityAreaSharePct) && base.impurityAreaSharePct > T.impurityHighPct && base.peakCount > 0) {
    push("warning", "high-impurity", "杂质峰面积占比偏高",
      `未归属峰占总峰面积 ${fmt(base.impurityAreaSharePct, 1)}% (> ${T.impurityHighPct}%)，共 ${base.unidentifiedPeakCount} 个未识别峰；建议鉴定主要杂质或补充标准品。`);
  }

  for (const position of comparisons) {
    const z = position.group.zScore;
    if (finite(z) && Math.abs(z) >= T.outlierZ && position.group.n >= 3) {
      push("warning", "group-outlier-" + position.metric, `组内统计离群：${position.label}`,
        `${position.label} ${fmt(position.value)}${position.unit === "%" ? "%" : ""} 相对组「${position.group.label}」均值 ${fmt(position.group.mean)} ± ${fmt(position.group.sd)} 的 Z = ${fmt(z)}（n = ${position.group.n}）；请复核进样、称量或积分。`);
    }
  }

  for (const item of base.analytes) {
    if (item.outsideCalibration && item.calibrationRangeMgMl) {
      push("warning", "outside-calibration", `${item.compound} 超出校准范围`,
        `浓度 ${fmt(item.concentrationMgMl, 4)} mg/mL 不在校准范围 ${fmt(item.calibrationRangeMgMl[0], 4)}–${fmt(item.calibrationRangeMgMl[1], 4)} mg/mL 内，外推结果不确定度增大；建议调整稀释倍数后复测。`);
    }
    if (finite(item.rtDeltaMin) && tolerance > 0 && Math.abs(item.rtDeltaMin) > tolerance * 0.5) {
      const severe = Math.abs(item.rtDeltaMin) > tolerance;
      push(severe ? "warning" : "info", "rt-drift", `${item.compound} 保留时间漂移`,
        `ΔRT = ${item.rtDeltaMin >= 0 ? "+" : ""}${fmt(item.rtDeltaMin, 3)} min（窗口 ±${fmt(tolerance, 3)} min）；可能由流动相组成、柱温或色谱柱老化引起。`);
    }
    if (item.state === "review") push("warning", "analyte-review", `${item.compound} 待复核`, "峰归属不确定（多个候选峰、共用峰或人工峰无效），请在「报告解析」中指定峰。");
  }

  for (const peak of base.peaks) {
    if (!peak.matchedAnalyte) continue;
    const index = base.peaks.indexOf(peak);
    const neighbours = [peak.resolutionFromPrev, base.peaks[index + 1]?.resolutionFromPrev].filter(finite);
    const worst = neighbours.length ? Math.min(...neighbours) : undefined;
    if (finite(worst) && worst < T.minResolution) {
      push("info", "low-resolution", `${peak.matchedAnalyte} 峰分离不足`,
        `与相邻峰的分离度 Rs = ${fmt(worst)} (< ${T.minResolution})，积分可能互相干扰。`);
    }
  }

  const codes = new Set(batch.analysis.warnings.filter((warning) => warning.file === base.path).map((warning) => warning.code));
  if (codes.has("low-correlation")) push("warning", "low-correlation", "校准曲线相关性不足", "所用标准曲线相关系数低于批次阈值，定量结果需谨慎使用。");
  if (codes.has("duplicate-sample")) push("info", "duplicate-sample", "样品编号重复", "本批中存在相同样品编号的 PDF，请确认是否为重复进样。");
  if (codes.has("concentration-disagreement")) push("info", "concentration-disagreement", "报告与复算浓度不一致", "原报告 Amount 与按标准曲线重算的浓度差异超过 5%。");

  if (!list.length) push("ok", "ok", "未发现异常", "峰表、定量、物料衡算与组内统计均在正常范围内。");
  return list;
}

/* ------------------------------------------------------------------------------------------------ */

const cache = new WeakMap<HplcBatch, HplcPdfStatisticalReport[]>();

export function analyzeAllHplcPdfReports(batch: HplcBatch): HplcPdfStatisticalReport[] {
  const cached = cache.get(batch);
  if (cached) return cached;
  const primary = pickPrimaryProduct(batch);
  const bases = batch.reports.map((report) => buildBase(batch, report, primary));
  const reports = bases.map((base): HplcPdfStatisticalReport => {
    const comparisons = comparisonsFor(base, bases);
    const diagnoses = diagnose(batch, base, comparisons);
    const qcLevel = diagnoses.reduce<HplcPdfDiagnosisLevel>((worst, item) => levelRank[item.level] > levelRank[worst] ? item.level : worst, "ok");
    const { report: _report, result: _result, ...rest } = base;
    return { ...rest, comparisons, diagnoses, qcLevel };
  });
  cache.set(batch, reports);
  return reports;
}

export function analyzeHplcPdfReport(batch: HplcBatch, fileOrReportID: string): HplcPdfStatisticalReport | undefined {
  const all = analyzeAllHplcPdfReports(batch);
  return all.find((item) => item.reportID === fileOrReportID) ?? all.find((item) => item.fileID === fileOrReportID);
}

export const isHplcPdfOutlier = (report: HplcPdfStatisticalReport) => report.diagnoses.some((item) => item.code.startsWith("group-outlier"));
export const isHplcPdfAnomaly = (report: HplcPdfStatisticalReport) => levelRank[report.qcLevel] >= levelRank.warning;
export const isHplcPdfQuantifiedOk = (report: HplcPdfStatisticalReport) => !report.excluded && !isHplcPdfAnomaly(report) &&
  report.analytes.some((item) => item.state === "matched" && finite(item.concentrationMgMl));

export function summarizeBatchPdfStatistics(reports: readonly HplcPdfStatisticalReport[]): HplcPdfBatchSummary {
  const valid = reports.filter((item) => !item.excluded);
  const pick = (items: readonly HplcPdfStatisticalReport[], key: "massBalancePct" | "primaryYieldPct" | "conversionPct" | "impurityAreaSharePct") =>
    describeValues(items.map((item) => item[key]).filter(finite));
  const massBalance = pick(valid, "massBalancePct"), yields = pick(valid, "primaryYieldPct");
  const groups = new Map<string, HplcPdfStatisticalReport[]>();
  for (const item of valid) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  return {
    total: reports.length, valid: valid.length, excluded: reports.length - valid.length,
    quantifiedOk: reports.filter(isHplcPdfQuantifiedOk).length,
    anomalies: reports.filter(isHplcPdfAnomaly).length,
    errors: reports.filter((item) => item.qcLevel === "error").length,
    outliers: reports.filter(isHplcPdfOutlier).length,
    blanks: reports.filter((item) => item.noPeaks).length,
    mismatched: reports.filter((item) => item.mismatched).length,
    primaryProduct: reports.find((item) => item.primaryProduct)?.primaryProduct,
    meanMassBalancePct: massBalance.mean, sdMassBalancePct: massBalance.sd,
    meanPrimaryYieldPct: yields.mean, sdPrimaryYieldPct: yields.sd,
    meanConversionPct: pick(valid, "conversionPct").mean,
    meanImpurityAreaSharePct: pick(valid, "impurityAreaSharePct").mean,
    groups: [...groups].map(([group, items]) => {
      const y = pick(items, "primaryYieldPct");
      return { group, n: items.length, meanYieldPct: y.mean, sdYieldPct: y.sd, rsdYieldPct: y.rsdPct,
        meanConversionPct: pick(items, "conversionPct").mean, meanMassBalancePct: pick(items, "massBalancePct").mean,
        anomalies: items.filter(isHplcPdfAnomaly).length };
    }).sort((a, b) => a.group.localeCompare(b.group, "zh-CN", { numeric: true })),
  };
}

/* ------------------------------------------------------------------------------------------------
 * 重构色谱峰形：h(t) = H · exp(−(t − tR)² / (2σ²))，σ = W / 2.355
 * ---------------------------------------------------------------------------------------------- */

export interface HplcReconstructedPeak {
  id: string;
  retentionMin: number;
  sigmaMin: number;
  height: number;
  area: number;
  kind: "substrate" | "product" | "reference" | "unidentified";
  label: string;
}

export interface HplcReconstructedChromatogram {
  tMax: number;
  yMax: number;
  peaks: HplcReconstructedPeak[];
  trace: [number, number][];
  heightEstimated: boolean;
}

export function reconstructChromatogram(report: Pick<HplcPdfStatisticalReport, "peaks">, samples = 900): HplcReconstructedChromatogram {
  let estimated = false;
  const peaks = report.peaks.map((peak): HplcReconstructedPeak => {
    const sigmaMin = positive(peak.widthMin) ? peak.widthMin / 2.355 : HPLC_PDF_THRESHOLDS.defaultSigmaMin;
    let height = peak.height;
    if (!positive(height)) {
      estimated = true;
      // 面积单位 mAU·s：H = A / (σ[s] · √(2π))
      height = Math.max(0, peak.area) / (sigmaMin * 60 * Math.sqrt(2 * Math.PI));
    }
    return {
      id: peak.id, retentionMin: peak.retentionMin, sigmaMin, height, area: peak.area,
      kind: peak.matchedRole ?? "unidentified",
      label: peak.matchedAnalyte ?? peak.compound ?? "未识别峰 #" + peak.number,
    };
  });
  const maxRT = peaks.length ? Math.max(...peaks.map((peak) => peak.retentionMin)) : 0;
  const tMax = Math.max(7, maxRT + 0.6);
  const times = new Set<number>();
  for (let i = 0; i <= samples; i++) times.add(tMax * i / samples);
  for (const peak of peaks) if (peak.retentionMin >= 0 && peak.retentionMin <= tMax) times.add(peak.retentionMin);
  const trace = [...times].sort((a, b) => a - b).map((t): [number, number] => [t, gaussianSum(peaks, t)]);
  const yMax = Math.max(0, ...trace.map(([, y]) => y), ...peaks.map((peak) => peak.height));
  return { tMax, yMax, peaks, trace, heightEstimated: estimated };
}

export function gaussianSum(peaks: readonly Pick<HplcReconstructedPeak, "retentionMin" | "sigmaMin" | "height">[], t: number): number {
  let total = 0;
  for (const peak of peaks) {
    const d = (t - peak.retentionMin) / peak.sigmaMin;
    if (Math.abs(d) < 8) total += peak.height * Math.exp(-0.5 * d * d);
  }
  return total;
}

/* ------------------------------------------------------------------------------------------------
 * 导出
 * ---------------------------------------------------------------------------------------------- */

const csvCell = (value: string | number | undefined) => {
  if (value === undefined) return "";
  const text = typeof value === "number" ? (Number.isFinite(value) ? Number(value.toPrecision(10)).toString() : "") : value;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};

const levelLabels: Record<HplcPdfDiagnosisLevel, string> = { ok: "正常", info: "提示", warning: "警告", error: "错误" };
export const hplcPdfLevelLabels = levelLabels;

export function formatPdfStatisticsCsv(reports: readonly HplcPdfStatisticalReport[]): string {
  const compounds: { compound: string; role: HplcAnalyte["role"] }[] = [];
  for (const report of reports) for (const item of report.analytes) {
    if (!compounds.some((entry) => compoundKey(entry.compound) === compoundKey(item.compound) && entry.role === item.role)) {
      compounds.push({ compound: item.compound, role: item.role });
    }
  }
  const header = [
    "文件名", "文件编号", "报告内部编号", "统计样品名", "实验组", "编号错位", "是否排除", "报告类型", "进样日期", "进样量 (µL)", "波长 (nm)",
    "峰数", "总峰面积", "保留时间范围 (min)", "主峰 RT (min)", "主峰面积占比 (%)", "主峰归属",
    "匹配峰数", "目标物面积占比 (%)", "未识别峰数", "杂质面积占比 (%)", "平均理论塔板数 N", "最小分离度 Rs",
    ...compounds.flatMap(({ compound, role }) => [
      `${compound} RT (min)`, `${compound} ΔRT (min)`, `${compound} 峰面积`, `${compound} 浓度 (mg/mL)`, `${compound} 质量 (mg)`,
      `${compound} 物质的量 (mmol)`, role === "substrate" ? `${compound} 剩余率 (%)` : `${compound} 产率 (%)`,
      ...(role === "product" ? [`${compound} 选择性 (%)`] : []),
    ]),
    "转化率 (%)", "物料衡算闭合度 (%)", "主产物", "主产物产率 (%)",
    "组内 n", "组内均值 (产率)", "组内 SD (产率)", "组内 RSD (%)", "组内 Z (产率)", "组内排名 (产率)", "全批 Z (产率)", "全批百分位 (产率)",
    "QC 等级", "诊断",
  ];
  const rows = reports.map((report) => {
    const yieldPosition = report.comparisons.find((item) => item.metric === "yield");
    return [
      report.fileName, report.fileSampleID, report.internalSampleName, report.effectiveSampleName, report.group,
      report.mismatched ? (report.identityConfirmed ? "已确认" : "是") : "否", report.excluded ? "是" : "否", report.format,
      report.injectionDate, report.injectionVolumeUl, report.wavelengthNm,
      report.peakCount, report.totalArea, report.retentionSpanMin ? `${report.retentionSpanMin[0]}–${report.retentionSpanMin[1]}` : undefined,
      report.dominantPeak?.retentionMin, report.dominantPeak?.areaSharePct, report.dominantPeak?.compound,
      report.matchedPeakCount, report.matchedAreaSharePct, report.unidentifiedPeakCount, report.impurityAreaSharePct,
      report.meanTheoreticalPlates, report.minResolution,
      ...compounds.flatMap(({ compound, role }) => {
        const item = report.analytes.find((entry) => compoundKey(entry.compound) === compoundKey(compound) && entry.role === role);
        return [item?.retentionMin, item?.rtDeltaMin, item?.area, item?.concentrationMgMl, item?.massMg, item?.amountMmol,
          role === "substrate" ? item?.remainingPct : item?.yieldPct, ...(role === "product" ? [item?.selectivityPct] : [])];
      }),
      report.conversionPct, report.massBalancePct, report.primaryProduct, report.primaryYieldPct,
      yieldPosition?.group.n, yieldPosition?.group.mean, yieldPosition?.group.sd, yieldPosition?.group.rsdPct,
      yieldPosition?.group.zScore, yieldPosition?.group.rankInGroup, yieldPosition?.batch.batchZScore, yieldPosition?.batch.percentile,
      levelLabels[report.qcLevel], report.diagnoses.filter((item) => item.level !== "ok").map((item) => item.title).join("；"),
    ];
  });
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function formatSinglePdfReportMarkdown(report: HplcPdfStatisticalReport): string {
  const pct = (value: number | undefined) => finite(value) ? fmt(value, 2) + "%" : "—";
  const lines: string[] = [
    `## 单 PDF 统计分析：${report.fileName}`,
    "",
    `- 统计样品名：**${report.effectiveSampleName}**（报告内部：${report.internalSampleName ?? "—"}；文件编号：${report.fileSampleID}）`,
    `- 实验组：${report.group}${report.groupInferred ? "（按编号前缀推断）" : ""}；状态：${report.excluded ? "未纳入统计" : "纳入统计"}；QC：${levelLabels[report.qcLevel]}`,
    `- 报告类型：${report.format}；进样日期：${report.injectionDate ?? "—"}；进样量：${fmt(report.injectionVolumeUl)} µL；波长：${fmt(report.wavelengthNm)} nm`,
    "",
    "### 色谱峰统计",
    `- 峰数 ${report.peakCount}（匹配 ${report.matchedPeakCount}，未识别 ${report.unidentifiedPeakCount}）；总峰面积 ${fmt(report.totalArea, 3)}`,
    `- 目标物面积占比 ${pct(report.matchedAreaSharePct)}；杂质面积占比 ${pct(report.impurityAreaSharePct)}`,
    `- 主峰：RT ${fmt(report.dominantPeak?.retentionMin, 3)} min，面积占比 ${pct(report.dominantPeak?.areaSharePct)}，归属 ${report.dominantPeak?.compound ?? "未识别"}`,
    `- 平均理论塔板数 N ≈ ${fmt(report.meanTheoreticalPlates, 0)}；最小分离度 Rs = ${fmt(report.minResolution)}`,
    "",
    "### 定量与物料衡算",
  ];
  if (report.analytes.length) {
    lines.push("| 物质 | 角色 | RT | ΔRT | 峰面积 | 面积% | 浓度 mg/mL | 质量 mg | mmol | 产率/剩余% | 选择性% |",
      "|---|---|---|---|---|---|---|---|---|---|---|");
    for (const item of report.analytes) {
      lines.push(`| ${item.compound} | ${{ substrate: "底物", product: "产物", reference: "参比" }[item.role]} | ${fmt(item.retentionMin, 3)} | ${fmt(item.rtDeltaMin, 3)} | ${fmt(item.area, 3)} | ${fmt(item.areaSharePct)} | ${fmt(item.concentrationMgMl, 4)} | ${fmt(item.massMg, 3)} | ${fmt(item.amountMmol, 4)} | ${fmt(item.role === "substrate" ? item.remainingPct : item.yieldPct)} | ${fmt(item.selectivityPct)} |`);
    }
  } else lines.push("- 未设置目标物。");
  lines.push("", `- 转化率 ${pct(report.conversionPct)}；物料衡算闭合度 ${pct(report.massBalancePct)}；主产物 ${report.primaryProduct ?? "—"} 产率 ${pct(report.primaryYieldPct)}`,
    "", "### 组内与全批统计位置", "| 指标 | 本 PDF | 组均值 ± SD (n) | RSD% | 组内 Z | 组内排名 | 全批均值 ± SD (n) | 全批 Z | 百分位 |", "|---|---|---|---|---|---|---|---|---|");
  for (const item of report.comparisons) {
    lines.push(`| ${item.label} | ${fmt(item.value)} | ${fmt(item.group.mean)} ± ${fmt(item.group.sd)} (${item.group.n}) | ${fmt(item.group.rsdPct)} | ${fmt(item.group.zScore)} | ${item.group.rankInGroup ?? "—"}/${item.group.n} | ${fmt(item.batch.batchMean)} ± ${fmt(item.batch.batchSD)} (${item.batch.n}) | ${fmt(item.batch.batchZScore)} | ${fmt(item.batch.percentile, 0)} |`);
  }
  lines.push("", "### 诊断结论");
  for (const item of report.diagnoses) lines.push(`- **[${levelLabels[item.level]}] ${item.title}**：${item.detail}`);
  return lines.join("\n") + "\n";
}
