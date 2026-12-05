import {
  type AnalyticalResult, type CalibrationCurve, type CalibrationInput, type Measurement,
  type Peak, type QuantitationInput,
} from "./schema.js";

export function fitCalibration(input: CalibrationInput): Omit<CalibrationCurve, "id" | "createdAt"> {
  if (input.method === "internal" && (!input.internalStandard || input.internalStandard === input.analyte))
    throw new Error("内标方法需要与待测物不同的内标名称。");
  const points = input.points.map((point) => {
    if (input.method === "external") return { x: point.concentrationMm, y: point.area };
    if (!point.internalArea || !point.internalConcentrationMm)
      throw new Error("每个内标校准点都需要正的内标浓度和峰面积。");
    return { x: point.concentrationMm / point.internalConcentrationMm, y: point.area / point.internalArea };
  });
  if (new Set(points.map(({ x }) => x)).size < 3)
    throw new Error("校准需要至少三个不同的浓度水平。");
  const xMean = average(points.map(({ x }) => x));
  const yMean = average(points.map(({ y }) => y));
  const sxx = points.reduce((sum, { x }) => sum + (x - xMean) ** 2, 0);
  const sxy = points.reduce((sum, { x, y }) => sum + (x - xMean) * (y - yMean), 0);
  const slope = sxy / sxx;
  const intercept = yMean - slope * xMean;
  if (!(slope > 0) || !Number.isFinite(slope) || !Number.isFinite(intercept))
    throw new Error("校准斜率需为正且处于可计算范围内。");
  const residuals = points.map(({ x, y }) => ({ x, y, residual: y - (slope * x + intercept) }));
  const sse = residuals.reduce((sum, point) => sum + point.residual ** 2, 0);
  const sst = residuals.reduce((sum, { y }) => sum + (y - yMean) ** 2, 0);
  const r2 = Math.max(0, Math.min(1, 1 - sse / sst));
  const xs = points.map(({ x }) => x);
  return { ...input, slope, intercept, r2, xRange: [Math.min(...xs), Math.max(...xs)], residuals };
}

function matchPeak(
  peaks: Peak[], index: number | undefined, time: number | undefined, tolerance: number, label: string,
): number {
  if (index !== undefined) {
    const peak = peaks[index];
    if (!peak) throw new Error(label + "指定峰不存在。");
    if (time !== undefined && Math.abs(peak.retentionMin - time) > tolerance)
      throw new Error(label + "指定峰超出标准品保留时间窗口。");
    return index;
  }
  if (time === undefined) throw new Error(label + "需要填写保留时间或指定峰。");
  const matches = peaks.flatMap((peak, i) => Math.abs(peak.retentionMin - time) <= tolerance ? [i] : []);
  if (matches.length !== 1) throw new Error(label + "的保留时间窗口需要唯一匹配，请确认峰号。");
  return matches[0];
}

function quantifyPeak(
  input: QuantitationInput, sample: Measurement, curve: CalibrationCurve,
): AnalyticalResult["product"] {
  const label = curve.analyte;
  const peakIndex = matchPeak(input.peaks, sample.peakIndex, curve.retentionMin, curve.toleranceMin, label);
  let response = input.peaks[peakIndex].area;
  let internalPeakIndex: number | undefined;
  if (curve.method === "internal") {
    internalPeakIndex = matchPeak(input.peaks, sample.internalPeakIndex, curve.internalRetentionMin, curve.toleranceMin, "内标");
    const area = input.peaks[internalPeakIndex].area;
    if (peakIndex === internalPeakIndex || !sample.internalConcentrationMm || !(area > 0))
      throw new Error("内标法需要另一个有效的内标峰和正的进样内标浓度。");
    response /= area;
  }
  const calibratedInput = (response - curve.intercept) / curve.slope;
  if (!Number.isFinite(calibratedInput) || calibratedInput < 0)
    throw new Error(label + " 峰响应低于截距或超出可计算范围。");
  const sampleConcentrationMm = curve.method === "internal" ? calibratedInput * sample.internalConcentrationMm! : calibratedInput;
  const reactionConcentrationMm = sampleConcentrationMm * input.dilutionFactor;
  const amountMmol = input.reactionVolumeMl === undefined ? undefined : reactionConcentrationMm * input.reactionVolumeMl / 1_000;
  if (!Number.isFinite(reactionConcentrationMm) || (amountMmol !== undefined && !Number.isFinite(amountMmol)))
    throw new Error(label + " 的计量结果超出范围。");
  return {
    calibrationId: curve.id, analyte: label, peakIndex, internalPeakIndex, response, calibratedInput,
    sampleConcentrationMm, reactionConcentrationMm, amountMmol,
    extrapolated: calibratedInput < curve.xRange[0] - 1e-10 || calibratedInput > curve.xRange[1] + 1e-10,
  };
}

export function quantify(
  input: QuantitationInput, calibrations: readonly CalibrationCurve[],
): Omit<AnalyticalResult, "id" | "createdAt"> {
  if (input.raw.kind !== "manual" && !input.raw.text) throw new Error("导入记录需要保留原始文本。");
  if (input.raw.kind === "chromatogram" && !input.raw.integration) throw new Error("色谱积分缺少参数记录。");
  if (input.substrate && input.measuredSubstrate) throw new Error("请选择一种剩余底物测量来源。");
  const read = (sample: Measurement) => {
    const curve = calibrations.find((item) => item.id === sample.curveId);
    if (!curve) throw new Error("标准曲线不属于当前项目。");
    return quantifyPeak(input, sample, curve);
  };
  const product = read(input.product);
  const substrate = input.substrate ? read(input.substrate) : undefined;
  const byproducts = input.byproducts.map(read);
  const all = [product, ...byproducts, ...(substrate ? [substrate] : [])];
  const analytes = all.map((item) => item.analyte.toLowerCase());
  if (new Set(analytes).size !== all.length || new Set(all.map((item) => item.peakIndex)).size !== all.length)
    throw new Error("待测物的名称及其信号峰必须不同。");
  if (all.some((item) => item.internalPeakIndex !== undefined && all.some((other) => other.peakIndex === item.internalPeakIndex)))
    throw new Error("内标峰不能同时作为另一个待测物的信号峰。");

  const remainingSubstrateMmol = substrate?.amountMmol ?? input.measuredSubstrate?.mmol;
  const initial = input.initialSubstrateMmol;
  const consumed = initial !== undefined && remainingSubstrateMmol !== undefined ? initial - remainingSubstrateMmol : undefined;
  const equivalentMmol = product.amountMmol === undefined ? undefined : product.amountMmol / input.productPerSubstrate;
  const yieldPct = initial !== undefined && equivalentMmol !== undefined ? equivalentMmol / initial * 100 : undefined;
  const conversionPct = initial !== undefined && consumed !== undefined && consumed >= 0 ? consumed / initial * 100 : undefined;
  const selectivityPct = equivalentMmol !== undefined && consumed !== undefined && consumed > 0 ? equivalentMmol / consumed * 100 : undefined;
  const flags = all.filter((item) => item.extrapolated).map((item) => item.analyte + " 超过校准范围");
  if (consumed !== undefined && consumed < 0) flags.push("测得剩余底物超过初始投料，转化率待核对");
  if (yieldPct !== undefined && yieldPct > 100 + 1e-8) flags.push("产率超过 100%，请核对峰面积、稀释及投料");
  if (selectivityPct !== undefined && selectivityPct > 100 + 1e-8) flags.push("目标选择性超过 100%，请核对计量和底物测定");
  return { input, product, substrate, byproducts, remainingSubstrateMmol, yieldPct, conversionPct, selectivityPct, flags };
}

export function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function replicateStatistics(values: readonly number[]): { n: number; mean?: number; sd?: number } {
  if (!values.length) return { n: 0 };
  const mean = average(values);
  return {
    n: values.length, mean,
    sd: values.length > 1
      ? Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1))
      : undefined,
  };
}
