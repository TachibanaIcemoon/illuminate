import { unifiedDataClient } from "../../../core/data/unifiedDataClient";
import { createSkillProvenance } from "../../../core/skills/lifecycle/SkillLifecycle";
import type { HplcBatch } from "../../../shared/hplc/types";
import {
  convertHplcBatchToSpectrumPayload,
  convertInstrumentFile,
  evaluateBatchOutliersAndReplicates,
  getBuiltinSpectrumBenchmarks,
  runUnifiedSpectrumPipeline,
  type CalibrationFitInput,
  type DeconvolutionShapeModel,
  type ManualIntegrationOverride,
  type PeakDeconvolutionRequest,
  type RawInstrumentFileInput,
  type ReactionQuantContext,
} from "../../../shared/unified-skills/spectrum-pipeline";
import type {
  BaselineMethod,
  CalibrationModelRecord,
  SkillContext,
  SkillProvenance,
  SkillResult,
  SpectrumQuantPayload,
  SpectrumSampleQuantRecord,
} from "../../../shared/unified-skills/types";

export type SpectrumSkillAction =
  | "run_pipeline"
  | "convert_vendor_file"
  | "deconvolve_peak"
  | "quantify_for_optimization";

function asBaselineMethod(value: unknown): BaselineMethod {
  if (
    value === "asls" ||
    value === "snip" ||
    value === "rolling_minimum" ||
    value === "linear" ||
    value === "none"
  ) {
    return value;
  }
  return "asls";
}

function asRawFiles(raw: unknown): RawInstrumentFileInput[] {
  if (!Array.isArray(raw)) return [];
  const out: RawInstrumentFileInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.content !== "string" || !obj.content.trim()) continue;
    const fileName =
      typeof obj.fileName === "string" && obj.fileName.trim()
        ? obj.fileName.trim()
        : `sample-${out.length + 1}.csv`;
    out.push({
      sampleId: typeof obj.sampleId === "string" ? obj.sampleId : undefined,
      sampleName: typeof obj.sampleName === "string" ? obj.sampleName : undefined,
      fileName,
      content: obj.content,
      replicateGroup: typeof obj.replicateGroup === "string" ? obj.replicateGroup : undefined,
      conditionValues:
        obj.conditionValues && typeof obj.conditionValues === "object" && !Array.isArray(obj.conditionValues)
          ? (obj.conditionValues as Record<string, number | string>)
          : undefined,
      targetWavelengthNm: typeof obj.targetWavelengthNm === "number" ? obj.targetWavelengthNm : undefined,
      durationMin: typeof obj.durationMin === "number" ? obj.durationMin : undefined,
    });
  }
  return out;
}

function createEmptySpectrumPayload(
  projectId: string,
  experimentId: string | undefined,
  title: string,
  warning?: string,
): SpectrumQuantPayload {
  return {
    spectrumResultId: `spec-empty-${Date.now().toString(36)}`,
    projectId,
    ...(experimentId ? { experimentId } : {}),
    title,
    modality: "hplc-dad",
    baselineMethod: "asls",
    pipelineCompletedStages: ["import"],
    calibrations: [],
    samples: [],
    batchSummary: {
      sampleCount: 0,
      quantifiedCount: 0,
      outlierCount: 0,
    },
    createdAt: new Date().toISOString(),
    warnings: warning ? [warning] : [],
  };
}

export async function executeSpectrumSkill(
  action: string,
  payload: Record<string, unknown>,
  context: SkillContext,
): Promise<SkillResult<SpectrumQuantPayload>> {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const projectId = context.projectId || "default-workspace";
  const experimentId =
    typeof payload.experimentId === "string" && payload.experimentId.trim()
      ? payload.experimentId.trim()
      : context.experimentId;
  const shouldPersist = payload.persist !== false;

  try {
    const baselineMethod = asBaselineMethod(payload.baselineMethod);
    const benchmarks = getBuiltinSpectrumBenchmarks();
    const benchmarkId = typeof payload.benchmarkId === "string" ? payload.benchmarkId : undefined;
    const selectedBenchmark = benchmarkId
      ? benchmarks.find((b) => b.id === benchmarkId)
      : undefined;

    // Action 1: OpenReadout Vendor File Recognition & Conversion
    if (action === "convert_vendor_file") {
      const singleFile: RawInstrumentFileInput | undefined =
        typeof payload.content === "string" && payload.content.trim()
          ? {
              fileName:
                typeof payload.fileName === "string" && payload.fileName.trim()
                  ? payload.fileName.trim()
                  : "vendor_input.txt",
              content: payload.content,
              sampleId: typeof payload.sampleId === "string" ? payload.sampleId : undefined,
              sampleName: typeof payload.sampleName === "string" ? payload.sampleName : undefined,
            }
          : asRawFiles(payload.files)[0] ?? selectedBenchmark?.files[0];

      if (!singleFile) {
        const finishedAt = new Date().toISOString();
        return {
          success: false,
          skillId: "spectrum",
          action,
          status: "failed",
          data: createEmptySpectrumPayload(
            projectId,
            experimentId,
            "Vendor Conversion Failed",
            "Missing raw instrument file content or files[0].",
          ),
          summary: "未提供可转换的仪器原始文本内容（content 或 files）。",
          errors: ["convert_vendor_file requires payload.content or payload.files[0]."],
          provenance: [],
          startedAt,
          finishedAt,
          durationMs: Math.max(1, Date.now() - startMs),
        };
      }

      const targetFormat = payload.targetFormat === "csv" ? "csv" : "json";
      const converted = convertInstrumentFile(singleFile, targetFormat);
      const pipelineOut = runUnifiedSpectrumPipeline({
        projectId,
        experimentId,
        title:
          typeof payload.title === "string" && payload.title.trim()
            ? payload.title.trim()
            : `OpenReadout 转换与解析 · ${converted.parsed.sampleName}`,
        parsedRuns: [converted.parsed],
        baselineMethod,
      });

      const enrichedPayload: SpectrumQuantPayload = {
        ...pipelineOut.payload,
        warnings: [
          ...pipelineOut.payload.warnings,
          `Converted ${converted.parsed.vendorFormat} -> ${converted.suggestedFileName} (${converted.serialized.length} chars).`,
        ],
      };

      if (shouldPersist) {
        await unifiedDataClient.saveSpectrumResult(projectId, enrichedPayload);
      }

      const finishedAt = new Date().toISOString();
      const provenance: SkillProvenance[] = [
        createSkillProvenance({
          sourceType: "instrument-file",
          sourceId: converted.parsed.sourceFileName,
          label: `${converted.parsed.vendorFormat} (${converted.parsed.timeMin.length} pts)`,
          timestamp: finishedAt,
          engine: "openreadout-multivendor-converter",
          version: "2.0.0",
          note: `Converted to ${targetFormat.toUpperCase()} (${converted.suggestedFileName})`,
        }),
      ];

      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: enrichedPayload,
        summary: `已识别厂商格式 ${converted.parsed.vendorFormat} 并转换为标准 ${targetFormat.toUpperCase()}（${converted.parsed.timeMin.length} 个采样点，检出 ${pipelineOut.processedRuns[0]?.peaks.length ?? 0} 个色谱峰）。`,
        provenance,
        startedAt,
        finishedAt,
        durationMs: Math.max(1, Date.now() - startMs),
      };
    }

    // Action 2: MOCCA2 Overlapping Peak Deconvolution
    if (action === "deconvolve_peak") {
      const files = asRawFiles(payload.files);
      const effectiveFiles =
        files.length > 0
          ? files
          : (selectedBenchmark ?? benchmarks[0]).files;

      const startMin = typeof payload.startMin === "number" ? payload.startMin : 4.1;
      const endMin = typeof payload.endMin === "number" ? payload.endMin : 4.75;
      const model: DeconvolutionShapeModel = payload.model === "emg" ? "emg" : "gaussian";
      const componentCount =
        typeof payload.componentCount === "number" ? payload.componentCount : 2;

      const deconvReq: PeakDeconvolutionRequest = {
        sampleId: typeof payload.sampleId === "string" ? payload.sampleId : undefined,
        peakId: typeof payload.peakId === "string" ? payload.peakId : undefined,
        startMin,
        endMin,
        model,
        componentCount,
      };

      const pipelineOut = runUnifiedSpectrumPipeline({
        projectId,
        experimentId,
        title:
          typeof payload.title === "string" && payload.title.trim()
            ? payload.title.trim()
            : `MOCCA2 重叠峰解卷积 (${model.toUpperCase()})`,
        files: effectiveFiles,
        baselineMethod,
        deconvolutionRequests: [deconvReq],
        calibrations: Array.isArray(payload.calibrations)
          ? (payload.calibrations as CalibrationModelRecord[])
          : selectedBenchmark?.calibrations,
        reactionContext:
          payload.reactionContext && typeof payload.reactionContext === "object"
            ? (payload.reactionContext as ReactionQuantContext)
            : selectedBenchmark?.reactionContext,
      });

      if (shouldPersist) {
        await unifiedDataClient.saveSpectrumResult(projectId, pipelineOut.payload);
      }

      const deconvolvedPeaks = pipelineOut.payload.samples.flatMap((s) =>
        s.peaks.filter((p) => p.deconvolvedComponents && p.deconvolvedComponents.length > 0),
      );
      const compCount = deconvolvedPeaks[0]?.deconvolvedComponents?.length ?? componentCount;
      const finishedAt = new Date().toISOString();

      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: pipelineOut.payload,
        summary: `已在 [${startMin.toFixed(2)}, ${endMin.toFixed(2)}] min 区间完成 ${model.toUpperCase()} ${compCount} 组分重叠峰解卷积并更新峰面积占比。`,
        warnings: pipelineOut.payload.warnings.length ? pipelineOut.payload.warnings : undefined,
        provenance: [
          createSkillProvenance({
            sourceType: "spectrum-quant",
            sourceId: pipelineOut.payload.spectrumResultId,
            label: pipelineOut.payload.title,
            timestamp: finishedAt,
            engine: `mocca2-${model}-deconvolution`,
            version: "2.0.0",
          }),
        ],
        startedAt,
        finishedAt,
        durationMs: Math.max(1, Date.now() - startMs),
      };
    }

    // Action 3 & 4 (plus orchestrator invocations):
    // - Direct HplcBatch conversion
    if (payload.hplcBatch && typeof payload.hplcBatch === "object") {
      const batch = payload.hplcBatch as HplcBatch;
      const conditionMap =
        payload.conditionMap && typeof payload.conditionMap === "object"
          ? (payload.conditionMap as Record<string, Record<string, number | string>>)
          : undefined;
      const convertedPayload = convertHplcBatchToSpectrumPayload(
        batch,
        projectId,
        experimentId,
        conditionMap,
      );
      if (shouldPersist) {
        await unifiedDataClient.saveSpectrumResult(projectId, convertedPayload);
      }
      const finishedAt = new Date().toISOString();
      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: convertedPayload,
        summary: `已将 HPLC 批次「${batch.name}」（${convertedPayload.batchSummary.sampleCount} 个样品，最高产率 ${convertedPayload.batchSummary.bestYieldPct ?? 0}%）转换为结构化定量载荷并同步至项目存储。`,
        warnings: convertedPayload.warnings.length ? convertedPayload.warnings : undefined,
        provenance: [
          createSkillProvenance({
            sourceType: "spectrum-quant",
            sourceId: convertedPayload.spectrumResultId,
            label: convertedPayload.title,
            timestamp: finishedAt,
            engine: "hplc-to-spectrum-bridge",
            version: "2.0.0",
            note: `Linked HplcBatch ${batch.id}`,
          }),
        ],
        startedAt,
        finishedAt,
        durationMs: Math.max(1, Date.now() - startMs),
      };
    }

    // - Raw instrument files or explicit benchmarkId -> full 11-stage pipeline
    const rawFiles = asRawFiles(payload.files);
    if (rawFiles.length > 0 || selectedBenchmark) {
      const chosenBench = selectedBenchmark;
      const conditionMap =
        payload.conditionMap && typeof payload.conditionMap === "object"
          ? (payload.conditionMap as Record<string, Record<string, number | string>>)
          : undefined;
      const filesToRun = (rawFiles.length > 0 ? rawFiles : chosenBench!.files).map((f) => ({
        ...f,
        conditionValues:
          f.conditionValues ??
          (f.sampleId && conditionMap ? conditionMap[f.sampleId] : undefined),
      }));

      const pipelineOut = runUnifiedSpectrumPipeline({
        projectId,
        experimentId,
        title:
          typeof payload.title === "string" && payload.title.trim()
            ? payload.title.trim()
            : chosenBench?.label ?? `Spectrum 11 阶段统一分析 (${filesToRun.length} 样品)`,
        files: filesToRun,
        baselineMethod,
        manualOverrides: Array.isArray(payload.manualOverrides)
          ? (payload.manualOverrides as ManualIntegrationOverride[])
          : undefined,
        deconvolutionRequests: Array.isArray(payload.deconvolutionRequests)
          ? (payload.deconvolutionRequests as PeakDeconvolutionRequest[])
          : undefined,
        autoDeconvolveImpurePeaks: payload.autoDeconvolveImpurePeaks === true,
        calibrations: Array.isArray(payload.calibrations)
          ? (payload.calibrations as CalibrationModelRecord[])
          : chosenBench?.calibrations,
        calibrationInputs: Array.isArray(payload.calibrationInputs)
          ? (payload.calibrationInputs as CalibrationFitInput[])
          : undefined,
        reactionContext:
          payload.reactionContext && typeof payload.reactionContext === "object"
            ? (payload.reactionContext as ReactionQuantContext)
            : chosenBench?.reactionContext,
      });

      if (shouldPersist) {
        await unifiedDataClient.saveSpectrumResult(projectId, pipelineOut.payload);
      }

      const finishedAt = new Date().toISOString();
      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: pipelineOut.payload,
        summary: `已完成 ${pipelineOut.payload.batchSummary.sampleCount} 个样品的 11 阶段谱图/色谱定量流水线（定量 ${pipelineOut.payload.batchSummary.quantifiedCount} 个，最高产率 ${pipelineOut.payload.batchSummary.bestYieldPct ?? 0}%）。`,
        warnings: pipelineOut.payload.warnings.length ? pipelineOut.payload.warnings : undefined,
        provenance: [
          createSkillProvenance({
            sourceType: "spectrum-quant",
            sourceId: pipelineOut.payload.spectrumResultId,
            label: pipelineOut.payload.title,
            timestamp: finishedAt,
            engine: "unified-spectrum-11stage-pipeline",
            version: "2.0.0",
          }),
        ],
        startedAt,
        finishedAt,
        durationMs: Math.max(1, Date.now() - startMs),
      };
    }

    // - Pre-saved project snapshot SpectrumQuantPayload or pre-quantified samples array (e.g. from ExperimentOrchestrator / Optimization)
    const snapshot = await unifiedDataClient.loadProjectSnapshot(projectId);
    const existingId =
      typeof payload.existingSpectrumResultId === "string"
        ? payload.existingSpectrumResultId
        : typeof payload.spectrumResultId === "string"
          ? payload.spectrumResultId
          : undefined;
    const existing =
      (existingId
        ? snapshot.spectrumResults.find((s) => s.spectrumResultId === existingId)
        : undefined) ??
      (experimentId
        ? snapshot.spectrumResults.find((s) => s.experimentId === experimentId)
        : undefined) ??
      snapshot.spectrumResults.at(-1);

    if (existing && !Array.isArray(payload.samples) && !Array.isArray(payload.expectedSamples)) {
      const finishedAt = new Date().toISOString();
      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: existing,
        summary: `已读取项目定量结果「${existing.title}」（共 ${existing.batchSummary.sampleCount} 个样品，最高产率 ${existing.batchSummary.bestYieldPct ?? 0}%）供下游模块使用。`,
        warnings: existing.warnings.length ? existing.warnings : undefined,
        provenance: [
          createSkillProvenance({
            sourceType: "spectrum-quant",
            sourceId: existing.spectrumResultId,
            label: existing.title,
            timestamp: finishedAt,
            engine: "unified-spectrum-store",
            version: "2.0.0",
          }),
        ],
        startedAt,
        finishedAt,
        durationMs: Math.max(1, Date.now() - startMs),
      };
    }

    // Structured samples / expectedSamples handoff
    const providedSamples: SpectrumSampleQuantRecord[] = Array.isArray(payload.samples)
      ? (payload.samples as SpectrumSampleQuantRecord[])
      : Array.isArray(payload.expectedSamples)
        ? (
            payload.expectedSamples as Array<{
              sampleId?: string;
              conditionValues?: Record<string, number | string>;
              metrics?: SpectrumSampleQuantRecord["metrics"];
            }>
          )
            .filter((item) => item && typeof item.sampleId === "string" && item.metrics)
            .map((item) => ({
              sampleId: item.sampleId!,
              sampleName: item.sampleId!,
              sourceFileName: `${item.sampleId}.csv`,
              vendorFormat: "generic_xy_csv",
              conditionValues: item.conditionValues,
              peaks: [],
              metrics: item.metrics ?? {},
              qcWarnings: [],
            }))
        : [];

    const checked = evaluateBatchOutliersAndReplicates(providedSamples);
    const bestSample = [...checked.samples]
      .filter((s) => typeof s.metrics.yieldPct === "number")
      .sort((a, b) => (b.metrics.yieldPct ?? 0) - (a.metrics.yieldPct ?? 0))[0];
    const finishedAt = new Date().toISOString();

    const structuredPayload: SpectrumQuantPayload = {
      spectrumResultId:
        typeof payload.spectrumResultId === "string"
          ? payload.spectrumResultId
          : `spec-${Date.now().toString(36)}`,
      projectId,
      ...(experimentId ? { experimentId } : {}),
      title:
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : "统一光谱/色谱批量定量",
      modality: "hplc-dad",
      baselineMethod,
      pipelineCompletedStages:
        checked.samples.length > 0
          ? [
              "import",
              "format_recognition",
              "preprocessing",
              "baseline_correction",
              "peak_detection",
              "peak_integration",
              "calibration",
              "quantification",
              "batch_analysis",
              "report",
            ]
          : ["import"],
      calibrations: Array.isArray(payload.calibrations)
        ? (payload.calibrations as CalibrationModelRecord[])
        : [],
      samples: checked.samples,
      batchSummary: {
        sampleCount: checked.samples.length,
        quantifiedCount: checked.samples.filter((s) => s.metrics.yieldPct !== undefined).length,
        outlierCount: checked.samples.filter((s) => s.isOutlier).length,
        ...(bestSample
          ? {
              bestSampleId: bestSample.sampleId,
              bestYieldPct: bestSample.metrics.yieldPct,
              bestSelectivityPct: bestSample.metrics.selectivityPct,
            }
          : {}),
      },
      createdAt: finishedAt,
      warnings:
        checked.samples.length === 0
          ? ["当前尚未导入实验色谱样品，待实验室采样上传后自动更新定量产率。"]
          : checked.batchWarnings,
    };

    if (shouldPersist && checked.samples.length > 0) {
      await unifiedDataClient.saveSpectrumResult(projectId, structuredPayload);
    }

    return {
      success: true,
      skillId: "spectrum",
      action,
      status: "completed",
      data: structuredPayload,
      summary:
        checked.samples.length > 0
          ? `已完成 ${checked.samples.length} 组样品定量质控汇总（最高产率 ${bestSample?.metrics.yieldPct ?? 0}%）。`
          : "已初始化统一色谱/光谱定量任务，等待样品谱图数据接入。",
      warnings: structuredPayload.warnings.length ? structuredPayload.warnings : undefined,
      provenance: [
        createSkillProvenance({
          sourceType: "spectrum-quant",
          sourceId: structuredPayload.spectrumResultId,
          label: structuredPayload.title,
          timestamp: finishedAt,
          engine: "unified-spectrum-11stage-pipeline",
          version: "2.0.0",
        }),
      ],
      startedAt,
      finishedAt,
      durationMs: Math.max(1, Date.now() - startMs),
    };
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const errMsg = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      skillId: "spectrum",
      action,
      status: "failed",
      data: createEmptySpectrumPayload(projectId, experimentId, "Spectrum Execution Error", errMsg),
      summary: `Spectrum 执行失败：${errMsg}`,
      errors: [errMsg],
      provenance: [],
      startedAt,
      finishedAt,
      durationMs: Math.max(1, Date.now() - startMs),
    };
  }
}
