import {
  detectPhotoreactionSignature,
  matchPhotoreactionCurve,
  photoreactionAnalyteKey,
  type PhotoreactionCalibrationProfile,
} from "../hplc/photoreaction-presets.js";
import type { HplcBatch, HplcMeasurement, HplcReport, HplcResult } from "../hplc/types.js";
import { photoreactionCalibrationInputs } from "./photoreaction-bo.js";
import { applyReactionCommand, type ReactionCommand, type ReactionProject } from "./project.js";
import type {
  CalibrationCurve,
  CalibrationInput,
  ExperimentBatch,
  ExperimentCondition,
  Measurement,
  Peak,
  QuantitationInput,
} from "./schema.js";

type ExecutionCharge = { code: string; value: number; unit: "mg" | "mL" | "mmol" };

export interface HplcConditionMatch {
  conditionId: string;
  conditionNumber: string;
  position: string;
  hplcResultId: string;
  sampleName: string;
  benzopinacoleYieldPct?: number;
  benzhydrolYieldPct?: number;
  conversionPct?: number;
  massBalancePct?: number;
  warnings: string[];
}

const SOLVENT_BLANK_PATTERN = /^(?:acn|mecn)|blank|空白/i;

function isPureSolventBlank(result: HplcResult): boolean {
  if (!SOLVENT_BLANK_PATTERN.test(result.sample.trim())) return false;
  const matchedAnalytes = result.measurements.filter(
    (measurement) => measurement.state === "matched" && (measurement.area ?? 0) > 0,
  );
  return matchedAnalytes.length === 0;
}

function findMeasurement(
  result: HplcResult,
  target: "benzopinacole" | "benzhydrol" | "benzophenone",
): HplcMeasurement | undefined {
  return result.measurements.find((item) => photoreactionAnalyteKey(item.compound) === target);
}

function evaluateConditionMatch(
  condition: ExperimentCondition,
  result: HplcResult,
  report: HplcReport | undefined,
  reactionBatch: ExperimentBatch,
): HplcConditionMatch {
  const initialMmol =
    result.initialMmol && result.initialMmol > 0
      ? result.initialMmol
      : reactionBatch.request.referenceMmol > 0
        ? reactionBatch.request.referenceMmol
        : undefined;

  const bpin = findMeasurement(result, "benzopinacole");
  const bh = findMeasurement(result, "benzhydrol");
  const bp =
    findMeasurement(result, "benzophenone") ??
    result.measurements.find((item) => item.role === "substrate");

  const bpinMmol = bpin?.state === "matched" ? bpin.amountMmol : undefined;
  const bhMmol = bh?.state === "matched" ? bh.amountMmol : undefined;

  const benzopinacoleYieldPct =
    bpin?.yieldPct ??
    (bpinMmol !== undefined && initialMmol ? (bpinMmol / 0.5 / initialMmol) * 100 : undefined);
  const benzhydrolYieldPct =
    bh?.yieldPct ??
    (bhMmol !== undefined && initialMmol ? (bhMmol / initialMmol) * 100 : undefined);

  const mainProductDetected = bpin
    ? bpin.state === "matched" && (bpin.area ?? 0) > 0
    : result.measurements.some(
        (item) => item.role === "product" && item.state === "matched" && (item.area ?? 0) > 0,
      );

  const effectiveRemainingMmol =
    result.remainingMmol ??
    (bp?.state === "matched"
      ? bp.amountMmol
      : bp?.state === "not-detected" && mainProductDetected
        ? 0
        : undefined);

  const effectiveRemainingPct =
    result.remainingPct ??
    (effectiveRemainingMmol !== undefined && initialMmol
      ? (effectiveRemainingMmol / initialMmol) * 100
      : undefined);

  const conversionPct =
    result.conversionPct ??
    (effectiveRemainingMmol !== undefined && initialMmol && initialMmol >= effectiveRemainingMmol
      ? ((initialMmol - effectiveRemainingMmol) / initialMmol) * 100
      : undefined);

  let massBalancePct: number | undefined;
  if (
    effectiveRemainingPct !== undefined &&
    (benzopinacoleYieldPct !== undefined || benzhydrolYieldPct !== undefined)
  ) {
    massBalancePct =
      effectiveRemainingPct + (benzopinacoleYieldPct ?? 0) + (benzhydrolYieldPct ?? 0);
  } else if (
    initialMmol &&
    effectiveRemainingMmol !== undefined &&
    (bpinMmol !== undefined || bhMmol !== undefined)
  ) {
    massBalancePct =
      ((effectiveRemainingMmol + (bhMmol ?? 0) + 2 * (bpinMmol ?? 0)) / initialMmol) * 100;
  }

  const warnings: string[] = [];
  if (massBalancePct !== undefined && massBalancePct > 105) {
    warnings.push("表观物料衡算偏高（疑似溶剂挥发浓缩）");
  }
  if (report?.mismatched) {
    warnings.push("PDF 内外样品编号不一致");
  }
  if (!mainProductDetected) {
    warnings.push("主产物未检出");
  }

  return {
    conditionId: condition.id,
    conditionNumber: condition.number,
    position: condition.position,
    hplcResultId: result.id,
    sampleName: result.sample,
    benzopinacoleYieldPct,
    benzhydrolYieldPct,
    conversionPct,
    massBalancePct,
    warnings,
  };
}

function matchesPosition(sample: string, position: string, singlePlate: boolean): boolean {
  const tubeMatch = /^Tube\s+(\d+)$/i.exec(position.trim());
  if (tubeMatch) {
    const num = Number(tubeMatch[1]);
    const tubeRegex = new RegExp(`(?:\\btube|试管)[\\s_#-]*0*${num}(?!\\d)`, "i");
    return tubeRegex.test(sample);
  }
  const wellMatch = /^P(\d+)\s+([A-H])(\d{1,2})$/i.exec(position.trim());
  if (wellMatch) {
    const plate = Number(wellMatch[1]);
    const row = wellMatch[2].toUpperCase();
    const col = Number(wellMatch[3]);
    const pattern = singlePlate
      ? `(?:\\bp0*${plate}[\\s_#-]*)?\\b${row}0*${col}(?!\\d)`
      : `\\bp0*${plate}[\\s_#-]*${row}0*${col}(?!\\d)`;
    return new RegExp(pattern, "i").test(sample);
  }
  return false;
}

function extractTrailingIndex(sample: string): number | undefined {
  const cleaned = sample.trim();
  const match = /(?:^|[^0-9])0*(\d{1,3})\s*$/.exec(cleaned);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function matchHplcBatchToReactionBatch(
  hplcBatch: HplcBatch,
  reactionBatch: ExperimentBatch,
): {
  matches: HplcConditionMatch[];
  unmatchedSamples: string[];
  summary: string;
} {
  const reportsById = new Map(hplcBatch.reports.map((report) => [report.id, report]));
  const eligibleResults = hplcBatch.analysis.results.filter(
    (result) => !result.excluded && !isPureSolventBlank(result),
  );

  const pairedResultByCondition = new Map<string, HplcResult>();
  const usedResultIds = new Set<string>();
  const conditions = reactionBatch.conditions;
  const singlePlate = conditions.length <= 96;

  // Pass 1: exact or substring condition number (e.g., RX-1234abcd-001)
  for (const condition of conditions) {
    const numberRegex = new RegExp(`${escapeRegExp(condition.number)}(?!\\d)`, "i");
    const hit = eligibleResults.find(
      (result) => !usedResultIds.has(result.id) && numberRegex.test(result.sample),
    );
    if (hit) {
      pairedResultByCondition.set(condition.id, hit);
      usedResultIds.add(hit.id);
    }
  }

  // Pass 2: tube or plate/well position (e.g., Tube 1, P1 A1, A1)
  for (const condition of conditions) {
    if (pairedResultByCondition.has(condition.id)) continue;
    const hit = eligibleResults.find(
      (result) =>
        !usedResultIds.has(result.id) && matchesPosition(result.sample, condition.position, singlePlate),
    );
    if (hit) {
      pairedResultByCondition.set(condition.id, hit);
      usedResultIds.add(hit.id);
    }
  }

  // Pass 3: trailing numeric index (1-based condition index or condition number suffix)
  for (const [index, condition] of conditions.entries()) {
    if (pairedResultByCondition.has(condition.id)) continue;
    const suffixMatch = /-0*(\d+)$/.exec(condition.number);
    const ordinal = suffixMatch ? Number(suffixMatch[1]) : index + 1;
    const hit = eligibleResults.find(
      (result) => !usedResultIds.has(result.id) && extractTrailingIndex(result.sample) === ordinal,
    );
    if (hit) {
      pairedResultByCondition.set(condition.id, hit);
      usedResultIds.add(hit.id);
    }
  }

  // Pass 4: sequential fallback for remaining conditions & samples
  const remainingResults = eligibleResults.filter((result) => !usedResultIds.has(result.id));
  let cursor = 0;
  for (const condition of conditions) {
    if (pairedResultByCondition.has(condition.id)) continue;
    const next = remainingResults[cursor++];
    if (!next) break;
    pairedResultByCondition.set(condition.id, next);
    usedResultIds.add(next.id);
  }

  const matches: HplcConditionMatch[] = [];
  for (const condition of conditions) {
    const result = pairedResultByCondition.get(condition.id);
    if (!result) continue;
    matches.push(
      evaluateConditionMatch(condition, result, reportsById.get(result.id), reactionBatch),
    );
  }

  const unmatchedSamples = eligibleResults
    .filter((result) => !usedResultIds.has(result.id))
    .map((result) => result.sample);

  const warningCount = matches.reduce((sum, match) => sum + match.warnings.length, 0);
  const summaryParts = [`已匹配 ${matches.length}/${conditions.length} 组反应实验条件`];
  if (unmatchedSamples.length > 0) {
    summaryParts.push(`未匹配样品 ${unmatchedSamples.length} 个`);
  }
  if (warningCount > 0) {
    summaryParts.push(`质控提示 ${warningCount} 项`);
  }

  return {
    matches,
    unmatchedSamples,
    summary: summaryParts.join(" · "),
  };
}

function detectCalibrationProfile(
  hplcBatch?: HplcBatch,
): PhotoreactionCalibrationProfile["id"] {
  if (!hplcBatch) return "photoreaction-2025";
  for (const curve of hplcBatch.curves) {
    if (curve.id.includes("photoreaction-2024")) return "photoreaction-2024";
    if (curve.id.includes("photoreaction-2025")) return "photoreaction-2025";
    const matched = matchPhotoreactionCurve(curve);
    if (matched) return matched.profile.id;
  }
  const signature = detectPhotoreactionSignature(hplcBatch.reports, hplcBatch.config.toleranceMin);
  return signature?.profileID ?? "photoreaction-2025";
}

export function ensurePhotoreactionCalibrations(
  project: ReactionProject,
  hplcBatch?: HplcBatch,
): CalibrationInput[] {
  const profileId = detectCalibrationProfile(hplcBatch);
  const candidates = photoreactionCalibrationInputs(profileId);
  return candidates.filter((candidate) => {
    const targetKey = photoreactionAnalyteKey(candidate.analyte);
    return !project.curves.some((existing) => {
      const existingKey = photoreactionAnalyteKey(existing.analyte);
      if (targetKey && existingKey) return targetKey === existingKey;
      return existing.analyte.trim().toLowerCase() === candidate.analyte.trim().toLowerCase();
    });
  });
}

function defaultActualCharges(condition: ExperimentCondition): ExecutionCharge[] {
  return condition.charges.map((charge) => {
    if (charge.volumeMl !== undefined) {
      return { code: charge.code, value: Number(charge.volumeMl.toFixed(4)), unit: "mL" };
    }
    if (charge.massMg !== undefined) {
      return { code: charge.code, value: Number(charge.massMg.toFixed(2)), unit: "mg" };
    }
    if (charge.amountMmol !== undefined) {
      return { code: charge.code, value: Number(charge.amountMmol.toFixed(4)), unit: "mmol" };
    }
    const unit =
      charge.input.basis === "massMg"
        ? "mg"
        : charge.input.basis === "amountMmol" || charge.input.basis === "equivalents"
          ? "mmol"
          : "mL";
    return { code: charge.code, value: charge.input.value, unit };
  });
}

function extractReportPeaks(
  result: HplcResult,
  report: HplcReport | undefined,
): { peaks: Peak[]; peakIds: (string | undefined)[] } {
  if (report && report.peaks.length > 0) {
    return {
      peaks: report.peaks.map((peak) => ({
        retentionMin: peak.retentionMin,
        area: peak.area,
        ...(peak.height !== undefined ? { height: peak.height } : {}),
      })),
      peakIds: report.peaks.map((peak) => peak.id),
    };
  }
  const matched = result.measurements.filter(
    (item) => item.state === "matched" && item.retentionMin !== undefined && item.area !== undefined,
  );
  return {
    peaks: matched.map((item) => ({ retentionMin: item.retentionMin!, area: item.area! })),
    peakIds: matched.map((item) => item.peakID),
  };
}

function matchPeakIndexForCurve(
  peaks: readonly Peak[],
  peakIds: readonly (string | undefined)[],
  curve: CalibrationCurve,
  measurement: HplcMeasurement | undefined,
  usedIndices: ReadonlySet<number>,
): number | undefined {
  const withinWindow = (peak: Peak) =>
    curve.retentionMin === undefined ||
    Math.abs(peak.retentionMin - curve.retentionMin) <= curve.toleranceMin + 1e-9;

  if (measurement?.peakID) {
    const directIndex = peakIds.indexOf(measurement.peakID);
    if (directIndex >= 0 && !usedIndices.has(directIndex) && withinWindow(peaks[directIndex])) {
      return directIndex;
    }
  }

  const candidates = peaks
    .map((peak, index) => ({ peak, index }))
    .filter(({ peak, index }) => !usedIndices.has(index) && withinWindow(peak));
  if (!candidates.length) return undefined;

  candidates.sort((a, b) => {
    if (curve.retentionMin !== undefined) {
      const da = Math.abs(a.peak.retentionMin - curve.retentionMin);
      const db = Math.abs(b.peak.retentionMin - curve.retentionMin);
      if (Math.abs(da - db) > 1e-6) return da - db;
    }
    return b.peak.area - a.peak.area;
  });
  return candidates[0].index;
}

function resolveDilutionFactor(result: HplcResult, hplcBatch: HplcBatch): number {
  if (result.dilutionFactor && result.dilutionFactor >= 1) return result.dilutionFactor;
  const rxn = hplcBatch.config.reaction;
  if (rxn.dilutionFactor && rxn.dilutionFactor >= 1) return rxn.dilutionFactor;
  if (rxn.sampleVolumeUl && rxn.sampleVolumeUl > 0 && typeof rxn.solventVolumeUl === "number" && rxn.solventVolumeUl >= 0) {
    return (rxn.sampleVolumeUl + rxn.solventVolumeUl) / rxn.sampleVolumeUl;
  }
  return 100;
}

export function buildHplcBackfillCommands(
  project: ReactionProject,
  reactionBatchId: string,
  hplcBatch: HplcBatch,
  matches?: readonly Pick<HplcConditionMatch, "conditionId" | "hplcResultId">[],
  options?: { operator?: string; reviewer?: string },
): {
  commands: ReactionCommand[];
  matchedCount: number;
  skippedSamples: string[];
  qcWarnings: string[];
} {
  const reactionBatch = project.batches.find((batch) => batch.id === reactionBatchId);
  if (!reactionBatch) {
    throw new Error("找不到目标反应实验批次。");
  }
  if (reactionBatch.status === "cancelled") {
    throw new Error("已取消的反应批次不支持回填 HPLC 定量结果。");
  }

  const autoMatched = matchHplcBatchToReactionBatch(hplcBatch, reactionBatch);
  const activePairs = matches ?? autoMatched.matches.map(({ conditionId, hplcResultId }) => ({ conditionId, hplcResultId }));

  const resultsById = new Map(hplcBatch.analysis.results.map((result) => [result.id, result]));
  const reportsById = new Map(hplcBatch.reports.map((report) => [report.id, report]));
  const conditionsById = new Map(reactionBatch.conditions.map((condition) => [condition.id, condition]));

  const usedResultIds = new Set<string>();
  const resolvedMatches: Array<{
    condition: ExperimentCondition;
    result: HplcResult;
    report: HplcReport | undefined;
    evaluation: HplcConditionMatch;
  }> = [];

  for (const pair of activePairs) {
    if (!pair.conditionId || !pair.hplcResultId) continue;
    const condition = conditionsById.get(pair.conditionId);
    const result = resultsById.get(pair.hplcResultId);
    if (!condition || !result) continue;
    usedResultIds.add(result.id);
    const report = reportsById.get(result.id);
    resolvedMatches.push({
      condition,
      result,
      report,
      evaluation: evaluateConditionMatch(condition, result, report, reactionBatch),
    });
  }

  const skippedSamples = hplcBatch.analysis.results
    .filter((result) => !usedResultIds.has(result.id))
    .map((result) => result.sample);

  if (resolvedMatches.length === 0) {
    return { commands: [], matchedCount: 0, skippedSamples, qcWarnings: [] };
  }

  const bpinCurve = project.curves.find(
    (curve) => photoreactionAnalyteKey(curve.analyte) === "benzopinacole",
  );
  const bpCurve = project.curves.find(
    (curve) => photoreactionAnalyteKey(curve.analyte) === "benzophenone",
  );
  const bhCurve = project.curves.find(
    (curve) => photoreactionAnalyteKey(curve.analyte) === "benzhydrol",
  );

  const requestedProductKey = photoreactionAnalyteKey(project.reaction.product);
  const fallbackProductCurve = project.curves.find(
    (curve) => curve.analyte.trim().toLowerCase() === project.reaction.product.trim().toLowerCase(),
  ) ?? project.curves[0];

  if (!bpinCurve && !bhCurve && !fallbackProductCurve) {
    throw new Error("当前项目尚未建立外标校准曲线，请先生成校准曲线后再回填定量结果。");
  }

  const operator = (options?.operator?.trim() || reactionBatch.request.operator || "HPLC 自动回填").slice(0, 180);
  const reviewer = (options?.reviewer?.trim() || "HPLC 质控复核").slice(0, 180);

  const commands: ReactionCommand[] = [];
  const qcWarnings: string[] = [];

  let effectiveStatus = reactionBatch.status;
  if (effectiveStatus === "draft") {
    commands.push({ type: "approveBatch", batchId: reactionBatch.id, reviewer });
    commands.push({ type: "startBatch", batchId: reactionBatch.id });
    effectiveStatus = "running";
  } else if (effectiveStatus === "approved") {
    commands.push({ type: "startBatch", batchId: reactionBatch.id });
    effectiveStatus = "running";
  }

  const recordedIds = new Set(reactionBatch.records.map((record) => record.conditionId));
  if (effectiveStatus === "running") {
    for (const { condition, result } of resolvedMatches) {
      if (recordedIds.has(condition.id)) continue;
      const durationMin =
        typeof condition.values.timeMin === "number" && condition.values.timeMin > 0
          ? condition.values.timeMin
          : undefined;
      commands.push({
        type: "saveRecord",
        batchId: reactionBatch.id,
        conditionId: condition.id,
        record: {
          operator,
          observations: `HPLC 批次「${hplcBatch.name}」样品「${result.sample}」实验执行与取样登记`,
          actualCharges: defaultActualCharges(condition),
          ...(durationMin !== undefined ? { durationMin } : {}),
        },
      });
      recordedIds.add(condition.id);
    }
  }

  let matchedCount = 0;
  for (const { condition, result, report, evaluation } of resolvedMatches) {
    for (const warning of evaluation.warnings) {
      qcWarnings.push(`${condition.number} (${result.sample})：${warning}`);
    }

    const { peaks, peakIds } = extractReportPeaks(result, report);
    if (!peaks.length) {
      qcWarnings.push(`${condition.number} (${result.sample})：无可用色谱峰数据，已跳过定量指令`);
      continue;
    }

    const bpinMeas = findMeasurement(result, "benzopinacole");
    const bhMeas = findMeasurement(result, "benzhydrol");
    const bpMeas =
      findMeasurement(result, "benzophenone") ??
      result.measurements.find((item) => item.role === "substrate");

    const usedPeakIndices = new Set<number>();

    const preferBhAsPrimary = requestedProductKey === "benzhydrol" && bhCurve !== undefined;
    const primaryCandidateCurves: Array<{
      curve: CalibrationCurve;
      measurement: HplcMeasurement | undefined;
      stoichiometry: number;
    }> = [];

    if (preferBhAsPrimary && bhCurve) {
      primaryCandidateCurves.push({ curve: bhCurve, measurement: bhMeas, stoichiometry: 1.0 });
      if (bpinCurve) {
        primaryCandidateCurves.push({ curve: bpinCurve, measurement: bpinMeas, stoichiometry: 0.5 });
      }
    } else {
      if (bpinCurve) {
        primaryCandidateCurves.push({ curve: bpinCurve, measurement: bpinMeas, stoichiometry: 0.5 });
      }
      if (bhCurve) {
        primaryCandidateCurves.push({ curve: bhCurve, measurement: bhMeas, stoichiometry: 1.0 });
      }
      if (!primaryCandidateCurves.length && fallbackProductCurve) {
        const key = photoreactionAnalyteKey(fallbackProductCurve.analyte);
        primaryCandidateCurves.push({
          curve: fallbackProductCurve,
          measurement: result.measurements.find((item) => item.role === "product"),
          stoichiometry: key === "benzopinacole" ? 0.5 : 1.0,
        });
      }
    }

    let chosenPrimary:
      | { curve: CalibrationCurve; peakIndex: number; stoichiometry: number }
      | undefined;

    for (const candidate of primaryCandidateCurves) {
      const idx = matchPeakIndexForCurve(
        peaks,
        peakIds,
        candidate.curve,
        candidate.measurement,
        usedPeakIndices,
      );
      if (idx === undefined) continue;
      const calibrated = (peaks[idx].area - candidate.curve.intercept) / candidate.curve.slope;
      if (Number.isFinite(calibrated) && calibrated >= 0) {
        chosenPrimary = {
          curve: candidate.curve,
          peakIndex: idx,
          stoichiometry: candidate.stoichiometry,
        };
        usedPeakIndices.add(idx);
        break;
      }
    }

    if (!chosenPrimary) {
      qcWarnings.push(`${condition.number} (${result.sample})：目标产物无高于校准截距的有效峰，已跳过定量`);
      continue;
    }

    // Substrate: use measuredSubstrate when remainingMmol is known (or substrate is confirmed not-detected at 100% conversion)
    // and substrate peak is either not detected, below curve intercept, or outside curve xRange.
    let substrate: Measurement | undefined;
    let measuredSubstrate: QuantitationInput["measuredSubstrate"];

    const bpPeakIndex = bpCurve
      ? matchPeakIndexForCurve(peaks, peakIds, bpCurve, bpMeas, usedPeakIndices)
      : undefined;
    const bpDetected = bpCurve !== undefined && bpPeakIndex !== undefined;
    const bpCalibratedMm = bpDetected
      ? (peaks[bpPeakIndex!].area - bpCurve!.intercept) / bpCurve!.slope
      : undefined;
    const bpBelowIntercept =
      bpCalibratedMm === undefined || !Number.isFinite(bpCalibratedMm) || bpCalibratedMm < 0;
    const bpOutsideRange =
      bpCalibratedMm !== undefined &&
      (bpCalibratedMm < bpCurve!.xRange[0] - 1e-10 || bpCalibratedMm > bpCurve!.xRange[1] + 1e-10);

    const effectiveRemainingMmol =
      result.remainingMmol ??
      (!bpDetected && bpMeas?.state === "not-detected"
        ? 0
        : bpDetected && bpBelowIntercept
          ? 0
          : undefined);

    if (!bpDetected || bpBelowIntercept || bpOutsideRange) {
      if (effectiveRemainingMmol !== undefined) {
        measuredSubstrate = {
          mmol: Math.max(0, effectiveRemainingMmol),
          evidence: `HPLC 批次 ${hplcBatch.name} · ${result.sample}`.slice(0, 180),
        };
      } else if (bpDetected && !bpBelowIntercept) {
        substrate = { curveId: bpCurve!.id, peakIndex: bpPeakIndex! };
        usedPeakIndices.add(bpPeakIndex!);
      }
    } else {
      substrate = { curveId: bpCurve!.id, peakIndex: bpPeakIndex! };
      usedPeakIndices.add(bpPeakIndex!);
    }

    // Byproducts: attach 二苯甲醇 (or secondary product) ONLY when detected AND area > curve.intercept
    const byproducts: Measurement[] = [];
    const secondaryCurve =
      chosenPrimary.curve.id === bhCurve?.id ? bpinCurve : bhCurve;
    const secondaryMeas =
      chosenPrimary.curve.id === bhCurve?.id ? bpinMeas : bhMeas;
    if (secondaryCurve) {
      const secIdx = matchPeakIndexForCurve(
        peaks,
        peakIds,
        secondaryCurve,
        secondaryMeas,
        usedPeakIndices,
      );
      if (secIdx !== undefined && peaks[secIdx].area > secondaryCurve.intercept) {
        const secCalibrated = (peaks[secIdx].area - secondaryCurve.intercept) / secondaryCurve.slope;
        if (Number.isFinite(secCalibrated) && secCalibrated >= 0) {
          byproducts.push({ curveId: secondaryCurve.id, peakIndex: secIdx });
          usedPeakIndices.add(secIdx);
        }
      }
    }

    const initialSubstrateMmol =
      result.initialMmol && result.initialMmol > 0
        ? result.initialMmol
        : hplcBatch.config.reaction.initialMmol && hplcBatch.config.reaction.initialMmol > 0
          ? hplcBatch.config.reaction.initialMmol
          : reactionBatch.request.referenceMmol;

    const reactionVolumeMl =
      hplcBatch.config.reaction.volumeMl && hplcBatch.config.reaction.volumeMl > 0
        ? hplcBatch.config.reaction.volumeMl
        : condition.volumeMl > 0
          ? condition.volumeMl
          : 2;

    const dilutionFactor = resolveDilutionFactor(result, hplcBatch);
    const peakText = [
      "RT(min)\tArea",
      ...peaks.map((peak) => `${peak.retentionMin}\t${peak.area}`),
    ].join("\n");

    commands.push({
      type: "quantify",
      input: {
        conditionId: condition.id,
        raw: {
          kind: "peakTable",
          name: `HPLC · ${hplcBatch.name} · ${result.sample}`.slice(0, 180),
          text: peakText,
        },
        peaks,
        product: { curveId: chosenPrimary.curve.id, peakIndex: chosenPrimary.peakIndex },
        ...(substrate ? { substrate } : {}),
        ...(measuredSubstrate ? { measuredSubstrate } : {}),
        byproducts,
        initialSubstrateMmol,
        reactionVolumeMl,
        dilutionFactor,
        productPerSubstrate: chosenPrimary.stoichiometry,
        samplePreparation: `从 HPLC 批次「${hplcBatch.name}」样品「${result.sample}」自动回填（体积 ${reactionVolumeMl} mL，DF = ${dilutionFactor}）`,
      },
    });
    matchedCount++;
  }

  if (
    effectiveStatus === "running" &&
    recordedIds.size === reactionBatch.conditions.length
  ) {
    commands.push({ type: "finishBatch", batchId: reactionBatch.id });
  }

  if (matchedCount === 0) {
    return { commands: [], matchedCount: 0, skippedSamples, qcWarnings };
  }

  // Dry-run against a clone of project to guarantee every generated command is 100% valid
  const simulated = structuredClone(project);
  const previousResultCount = simulated.results.length;
  const simAt = new Date().toISOString();
  for (const command of commands) {
    applyReactionCommand(simulated, command, simAt);
  }
  for (const newResult of simulated.results.slice(previousResultCount)) {
    if (newResult.flags.length > 0) {
      const cond = conditionsById.get(newResult.input.conditionId);
      const prefix = cond ? cond.number : newResult.input.conditionId;
      for (const flag of newResult.flags) {
        const message = `${prefix}：${flag}`;
        if (!qcWarnings.includes(message)) qcWarnings.push(message);
      }
    }
  }

  return {
    commands,
    matchedCount,
    skippedSamples,
    qcWarnings,
  };
}
