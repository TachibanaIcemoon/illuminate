import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { useUnifiedProjectData } from "../../../core/data/unifiedDataClient";
import {
  SKILL_ROUTE_NAV_EVENT,
  dispatchSkillRouteNavigate,
  type SkillRouteDetail,
} from "../../../core/navigation";
import { Icon, type IconName } from "../../../renderer/components/Icon";
import { useSelectionMotion } from "../../../renderer/app/useSelectionMotion";
import { HplcWorkspace } from "../../../renderer/hplc/HplcWorkspace";
import { DEFAULT_PROJECT_ID } from "../../../renderer/projects/types";
import { SpectroscopyWorkspace } from "../../../renderer/spectroscopy/SpectroscopyWorkspace";
import type { HplcAPI } from "../../../shared/hplc/ipc";
import type { HplcBatch, HplcBatchSummary } from "../../../shared/hplc/types";
import type { IlluminateAPI } from "../../../shared/ipc";
import type { Preferences } from "../../../shared/models";
import {
  SPECTRUM_PIPELINE_STAGES,
  convertHplcBatchToSpectrumPayload,
  convertInstrumentFile,
  fitCalibrationModel,
  generateSpectrumReportMarkdown,
  getBuiltinSpectrumBenchmarks,
  getHmfOxidationCalibrationModels,
  getPhotoreactionCalibrationModels,
  recognizeInstrumentFormat,
  runUnifiedSpectrumPipeline,
  type CalibrationWeighting,
  type DeconvolutionShapeModel,
  type ManualIntegrationOverride,
  type PeakDeconvolutionRequest,
  type RawInstrumentFileInput,
  type ReactionQuantContext,
} from "../../../shared/unified-skills/spectrum-pipeline";
import {
  SPECTRUM_SUBPAGE_IDS,
  type BaselineMethod,
  type CalibrationModelRecord,
  type SpectrumPipelineStage,
  type SpectrumQuantPayload,
  type SpectrumSubpageID,
} from "../../../shared/unified-skills/types";
import {
  ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
  type CompoundSpectralFingerprint,
  type LiteratureSpectrumHandoffPayload,
  type MeasuredPeakComparisonInput,
} from "../../../shared/literature/advancedLookupContracts";
import { consumeLiteratureSpectrumHandoff } from "../../../shared/literature/siSpectrumFingerprints";
import { IsotopeAndDeconvPanel } from "./IsotopeAndDeconvPanel";
import { LiteratureFingerprintPanel } from "./LiteratureFingerprintPanel";
import { ChromatographyAndElementalPanel } from "./ChromatographyAndElementalPanel";
import { MolecularSpectroscopyAssayPanel } from "./MolecularSpectroscopyAssayPanel";
import { SolidStateCharacterizationPanel } from "./SolidStateCharacterizationPanel";
import "./spectrum-unified.css";

const SUBPAGE_META: ReadonlyArray<{
  readonly id: SpectrumSubpageID;
  readonly label: string;
  readonly zhLabel: string;
  readonly icon: IconName;
}> = [
  { id: "overview", label: "Overview", zhLabel: "谱图总览", icon: "home" },
  { id: "hplc-analysis", label: "HPLC Analysis", zhLabel: "HPLC 定量", icon: "chart" },
  { id: "data-import", label: "Data Import", zhLabel: "多厂商导入", icon: "import" },
  { id: "chromatogram", label: "Chromatogram", zhLabel: "色谱与基线", icon: "spectrum" },
  { id: "peak-integration", label: "Peak Integration", zhLabel: "峰积分与解卷积", icon: "spark" },
  { id: "calibration", label: "Calibration", zhLabel: "内外标校准", icon: "chart" },
  { id: "batch-analysis", label: "Batch Analysis", zhLabel: "批量定量质控", icon: "document" },
  { id: "reports", label: "Reports", zhLabel: "分析报告", icon: "note" },
] as const;

const STAGE_LABELS: Record<SpectrumPipelineStage, string> = {
  import: "1. 数据导入",
  format_recognition: "2. 厂商识别",
  preprocessing: "3. 平滑去噪",
  baseline_correction: "4. 基线校正",
  peak_detection: "5. 自动寻峰",
  peak_integration: "6. 峰积分",
  peak_identification: "7. 峰归属",
  calibration: "8. 标准曲线",
  quantification: "9. 样品定量",
  batch_analysis: "10. 批量质控",
  report: "11. 分析报告",
};

const SUBPEAK_COLORS = ["#2563eb", "#059669", "#d97706", "#db2777"] as const;

function isValidSpectrumSubpage(value: unknown): value is SpectrumSubpageID {
  return (
    typeof value === "string" &&
    (SPECTRUM_SUBPAGE_IDS as readonly string[]).includes(value)
  );
}

function normalizeSpectrumSubpageAlias(value?: string): SpectrumSubpageID | undefined {
  if (!value) return undefined;
  if (value === "hplc") return "hplc-analysis";
  return isValidSpectrumSubpage(value) ? value : undefined;
}

function downloadTextBlob(filename: string, content: string, mimeType: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function formatConditionsInline(conds?: Record<string, number | string>): string {
  if (!conds) return "";
  return Object.entries(conds)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

function parseConditionsInline(raw: string): Record<string, number | string> | undefined {
  const entries: Array<[string, number | string]> = [];
  for (const token of raw.split(/[,;]+/)) {
    const eq = token.indexOf("=");
    if (eq <= 0) continue;
    const key = token.slice(0, eq).trim();
    const valStr = token.slice(eq + 1).trim();
    if (!key || !valStr) continue;
    const num = Number(valStr);
    entries.push([key, Number.isFinite(num) ? num : valStr]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export interface SpectrumUnifiedWorkspaceProps {
  projectID?: string;
  projectId?: string;
  experimentID?: string;
  experimentId?: string;
  /** Controlled Level-3 subpage ID. */
  subpage?: SpectrumSubpageID;
  activeSubpage?: SpectrumSubpageID;
  /** Uncontrolled initial Level-3 subpage ID (e.g. "hplc-analysis" from /hplc redirect shim). */
  initialSubpage?: SpectrumSubpageID;
  onSubpageChange?: (subpage: SpectrumSubpageID) => void;
  api?: HplcAPI;
  hplcApi?: HplcAPI;
  hplc?: HplcAPI;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  preferences?: Preferences;
  onOpenSettings?: () => void;
  onOpenReaction?: () => void;
  requestedBatchID?: string;
  requestedSpectrumID?: string;
  className?: string;
}

export function SpectrumUnifiedWorkspace({
  projectID,
  projectId,
  experimentID,
  experimentId,
  subpage,
  activeSubpage,
  initialSubpage,
  onSubpageChange,
  api,
  hplcApi,
  hplc,
  ai,
  preferences,
  onOpenSettings,
  onOpenReaction,
  requestedBatchID,
  requestedSpectrumID,
  className = "",
}: SpectrumUnifiedWorkspaceProps) {
  const effectiveProjectId = projectId ?? projectID ?? DEFAULT_PROJECT_ID;
  const effectiveExperimentId = experimentId ?? experimentID;

  const effectiveHplcApi: HplcAPI | undefined =
    api ??
    hplcApi ??
    hplc ??
    (typeof window !== "undefined" ? window.illuminate?.hplc : undefined);

  const effectiveAi =
    ai ?? (typeof window !== "undefined" ? window.illuminate?.ai : undefined);

  const controlledSubpage = normalizeSpectrumSubpageAlias(subpage ?? activeSubpage);
  const [internalSubpage, setInternalSubpage] = useState<SpectrumSubpageID>(
    () => controlledSubpage ?? normalizeSpectrumSubpageAlias(initialSubpage) ?? "overview",
  );
  const currentSubpage = controlledSubpage ?? internalSubpage;
  const selectionRef = useSelectionMotion("x");
  const dispatchingSelfRef = useRef(false);

  const selectSubpage = useCallback(
    (next: SpectrumSubpageID, emitGlobalEvent = true) => {
      setInternalSubpage(next);
      onSubpageChange?.(next);
      if (emitGlobalEvent && typeof window !== "undefined") {
        dispatchingSelfRef.current = true;
        try {
          dispatchSkillRouteNavigate({ skillId: "spectrum", subpageId: next });
        } finally {
          dispatchingSelfRef.current = false;
        }
      }
    },
    [onSubpageChange],
  );

  // Listen to global 3-Level Sidebar / Command Router CustomEvent
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleNavigate = (event: Event) => {
      if (dispatchingSelfRef.current) return;
      const detail = (event as CustomEvent<SkillRouteDetail | undefined>).detail;
      if (!detail) return;
      if (detail.skillId === "hplc" || detail.skillId === "/hplc") {
        setInternalSubpage("hplc-analysis");
        onSubpageChange?.("hplc-analysis");
        return;
      }
      if (detail.skillId === "spectrum" || detail.skillId === "/spectrum") {
        const next = normalizeSpectrumSubpageAlias(detail.subpageId) ?? "overview";
        setInternalSubpage(next);
        onSubpageChange?.(next);
      }
    };
    window.addEventListener(SKILL_ROUTE_NAV_EVENT, handleNavigate);
    return () => {
      window.removeEventListener(SKILL_ROUTE_NAV_EVENT, handleNavigate);
    };
  }, [onSubpageChange]);

  // Unified Project Store Client
  const unifiedData = useUnifiedProjectData(effectiveProjectId);

  // Built-in multi-vendor benchmarks
  const benchmarks = useMemo(() => getBuiltinSpectrumBenchmarks(), []);

  // Pipeline Working State (preloaded with 2D DAD + Agilent Photoreduction benchmarks so every subpage is live)
  const [activeBenchmarkId, setActiveBenchmarkId] = useState<string>(benchmarks[0].id);
  const [files, setFiles] = useState<RawInstrumentFileInput[]>(() => [
    ...benchmarks[0].files,
    ...benchmarks[1].files,
  ]);
  const [selectedSampleIndex, setSelectedSampleIndex] = useState<number>(0);
  const [batchTitle, setBatchTitle] = useState<string>("二苯甲酮光还原 HPLC-DAD 与多条件定量分析");

  // Preprocessing & MOCCA2 Baseline State
  const [baselineMethod, setBaselineMethod] = useState<BaselineMethod>("asls");
  const [aslsLogLambda, setAslsLogLambda] = useState<number>(5);
  const [aslsAsymmetry, setAslsAsymmetry] = useState<number>(0.01);
  const [snipHalfWindow, setSnipHalfWindow] = useState<number>(26);
  const [rollingWindow, setRollingWindow] = useState<number>(28);
  const [sgWindowPoints, setSgWindowPoints] = useState<number>(9);
  const [minSnr, setMinSnr] = useState<number>(5);
  const [dadPurityThreshold, setDadPurityThreshold] = useState<number>(0.985);
  const [targetWavelengthNm, setTargetWavelengthNm] = useState<number | undefined>(undefined);

  // Manual Peak Integration & Deconvolution State
  const [manualOverrides, setManualOverrides] = useState<ManualIntegrationOverride[]>([]);
  const [deconvRequests, setDeconvRequests] = useState<PeakDeconvolutionRequest[]>([]);
  const [selectedPeakId, setSelectedPeakId] = useState<string>("");
  const [manualStartInput, setManualStartInput] = useState<string>("");
  const [manualEndInput, setManualEndInput] = useState<string>("");
  const [manualCompoundInput, setManualCompoundInput] = useState<string>("");
  const [manualRoleInput, setManualRoleInput] =
    useState<NonNullable<ManualIntegrationOverride["compoundRole"]>>("product");
  const [deconvModel, setDeconvModel] = useState<DeconvolutionShapeModel>("gaussian");
  const [deconvComponents, setDeconvComponents] = useState<number>(2);

  // Calibration State
  const [calibrations, setCalibrations] = useState<CalibrationModelRecord[]>(() =>
    getPhotoreactionCalibrationModels("photoreaction-2025"),
  );
  const [selectedCalibrationIdx, setSelectedCalibrationIdx] = useState<number>(0);
  const [calDraftName, setCalDraftName] = useState<string>("benzhydrol");
  const [calDraftMode, setCalDraftMode] = useState<"external_standard" | "internal_standard">(
    "external_standard",
  );
  const [calDraftIsName, setCalDraftIsName] = useState<string>("Biphenyl-IS");
  const [calDraftWeighting, setCalDraftWeighting] = useState<CalibrationWeighting>("ordinary");
  const [calDraftRt, setCalDraftRt] = useState<string>("2.001");
  const [calDraftTol, setCalDraftTol] = useState<string>("0.12");
  const [calDraftUnit, setCalDraftUnit] = useState<"mg/mL" | "mmol/L">("mg/mL");
  const [calDraftMw, setCalDraftMw] = useState<string>("184.23");
  const [calDraftStoich, setCalDraftStoich] = useState<string>("1");
  const [calDraftPoints, setCalDraftPoints] = useState<
    Array<{ concentration: string; response: string }>
  >([
    { concentration: "0.01", response: "106.18" },
    { concentration: "0.05", response: "544.13" },
    { concentration: "0.10", response: "1063.0" },
    { concentration: "0.25", response: "2623.8" },
    { concentration: "0.50", response: "5407.3" },
  ]);

  // Reaction Stoichiometry & Batch Source State
  const [reactionContext, setReactionContext] = useState<ReactionQuantContext>({
    initialSubstrateMmol: 0.2,
    reactionVolumeMl: 2.0,
    dilutionFactor: 100,
    internalStandardConcentration: 1.0,
    internalStandardRetentionMin: 2.45,
  });
  const [outlierZThreshold, setOutlierZThreshold] = useState<number>(2.0);
  const [batchSourceMode, setBatchSourceMode] = useState<"pipeline" | "hplc-batch">("pipeline");

  // Data Import Sub-mode & Paste / Converter State
  const [importSubMode, setImportSubMode] = useState<"openreadout" | "spectroscopy">(requestedSpectrumID?"spectroscopy":"openreadout");
  useEffect(()=>{ if(requestedSpectrumID) setImportSubMode("spectroscopy"); },[requestedSpectrumID]);
  const [pasteFileName, setPasteFileName] = useState<string>("instrument_paste.txt");
  const [pasteContent, setPasteContent] = useState<string>("");
  const [converterPreview, setConverterPreview] = useState<string>("");

  // Saved Electron HPLC Batches Bridge
  const [hplcBatches, setHplcBatches] = useState<HplcBatchSummary[]>([]);
  // The embedded workbench owns the selection. Sync exactly the visible batch.
  const embeddedHplc = currentSubpage === "hplc-analysis";
  const [loadedHplcBatch, setLoadedHplcBatch] = useState<HplcBatch | undefined>(undefined);

  // UI Feedback Banner
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | undefined>(undefined);
  const [syncing, setSyncing] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Direction 2: SI Literature Spectral Fingerprint Handoff & Panel State
  const [handoffFingerprints, setHandoffFingerprints] = useState<
    readonly CompoundSpectralFingerprint[]
  >([]);
  const [handoffSourceSummary, setHandoffSourceSummary] = useState<string | undefined>(
    undefined,
  );
  const [fingerprintPanelOpen, setFingerprintPanelOpen] = useState<boolean>(false);
  const [deconvPanelOpen, setDeconvPanelOpen] = useState<boolean>(false);

  const applySpectrumHandoff = useCallback(
    (payload?: LiteratureSpectrumHandoffPayload) => {
      if (!payload || !Array.isArray(payload.fingerprints)) return;
      setHandoffFingerprints(payload.fingerprints);
      setHandoffSourceSummary(payload.sourceSummary);
      if (payload.fingerprints.length > 0) {
        setFingerprintPanelOpen(true);
      }
    },
    [],
  );

  useEffect(() => {
    const initial = consumeLiteratureSpectrumHandoff();
    if (initial) {
      applySpectrumHandoff(initial);
    }
    if (typeof window === "undefined") return;
    const handleLiteratureHandoff = (event: Event) => {
      const consumed = consumeLiteratureSpectrumHandoff();
      const detail = (
        event as CustomEvent<LiteratureSpectrumHandoffPayload | undefined>
      ).detail;
      applySpectrumHandoff(consumed ?? detail);
    };
    window.addEventListener(
      ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
      handleLiteratureHandoff,
    );
    return () => {
      window.removeEventListener(
        ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
        handleLiteratureHandoff,
      );
    };
  }, [applySpectrumHandoff]);

  // Load saved Electron HPLC batches when available
  useEffect(() => {
    if (!effectiveHplcApi || embeddedHplc || loadedHplcBatch) return;
    let active = true;
    void effectiveHplcApi
      .list()
      .then(async (items) => {
        if (!active) return;
        setHplcBatches(items);
        const targetId = requestedBatchID ?? items[0]?.id;
        if (targetId) {
          const full = await effectiveHplcApi.get(targetId);
          if (active && full) setLoadedHplcBatch(full);
        }
      })
      .catch(() => {
        // Non-fatal in browser preview
      });
    return () => {
      active = false;
    };
  }, [effectiveHplcApi, requestedBatchID, embeddedHplc, loadedHplcBatch]);

  const updateHplcSelection = useCallback((batch: HplcBatch, batches: HplcBatchSummary[]) => {
    setLoadedHplcBatch(batch);
    setHplcBatches(batches);
  }, []);

  // Prepare files with optional DAD wavelength slice override
  const effectiveFiles = useMemo(
    () =>
      files.map((f) => ({
        ...f,
        targetWavelengthNm: targetWavelengthNm ?? f.targetWavelengthNm,
      })),
    [files, targetWavelengthNm],
  );

  // Execute Live 11-Stage Scientific Pipeline
  const pipelineResult = useMemo(() => {
    try {
      return runUnifiedSpectrumPipeline({
        projectId: effectiveProjectId,
        experimentId: effectiveExperimentId,
        title: batchTitle,
        files: effectiveFiles,
        baselineMethod,
        baselineOptions: {
          aslsLambda: 10 ** aslsLogLambda,
          aslsAsymmetry,
          snipHalfWindow,
          rollingWindowPoints: rollingWindow,
        },
        preprocessingOptions: {
          sgWindowPoints,
          sgPolyOrder: 3,
        },
        peakDetectionOptions: {
          minSnr,
          dadPurityThreshold,
        },
        manualOverrides,
        deconvolutionRequests: deconvRequests,
        calibrations,
        reactionContext,
        outlierZThreshold,
      });
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        output: undefined,
      };
    }
  }, [
    effectiveProjectId,
    effectiveExperimentId,
    batchTitle,
    effectiveFiles,
    baselineMethod,
    aslsLogLambda,
    aslsAsymmetry,
    snipHalfWindow,
    rollingWindow,
    sgWindowPoints,
    minSnr,
    dadPurityThreshold,
    manualOverrides,
    deconvRequests,
    calibrations,
    reactionContext,
    outlierZThreshold,
  ]);

  const pipelineOutput = "output" in pipelineResult ? pipelineResult.output : pipelineResult;

  // Active SpectrumQuantPayload (either MOCCA2 pipeline output or converted saved HplcBatch)
  const activePayload: SpectrumQuantPayload | undefined = useMemo(() => {
    if (batchSourceMode === "hplc-batch" && loadedHplcBatch) {
      return convertHplcBatchToSpectrumPayload(
        loadedHplcBatch,
        effectiveProjectId,
        effectiveExperimentId,
      );
    }
    return pipelineOutput?.payload;
  }, [batchSourceMode, loadedHplcBatch, effectiveProjectId, effectiveExperimentId, pipelineOutput]);

  const activeReportMarkdown = useMemo(() => {
    if (!activePayload) return "";
    if (batchSourceMode === "pipeline" && pipelineOutput) {
      return pipelineOutput.reportMarkdown;
    }
    return generateSpectrumReportMarkdown(activePayload);
  }, [activePayload, batchSourceMode, pipelineOutput]);

  const safeSampleIdx = Math.min(
    Math.max(0, selectedSampleIndex),
    Math.max(0, (pipelineOutput?.processedRuns.length ?? 1) - 1),
  );
  const currentRun = pipelineOutput?.processedRuns[safeSampleIdx];
  const currentQuantSample = pipelineOutput?.payload.samples[safeSampleIdx];

  const activeSampleForComparison =
    batchSourceMode === "hplc-batch"
      ? activePayload?.samples[safeSampleIdx] ?? activePayload?.samples[0]
      : currentQuantSample ??
        activePayload?.samples[safeSampleIdx] ??
        activePayload?.samples[0];

  const activeMeasuredPeaks = useMemo<MeasuredPeakComparisonInput[]>(() => {
    const modality = activePayload?.modality ?? "hplc-dad";
    const unit: MeasuredPeakComparisonInput["unit"] =
      modality === "nmr"
        ? "ppm"
        : modality === "ir" || modality === "raman"
          ? "cm-1"
          : modality === "ms"
            ? "m/z"
            : "min";

    const rawPeaks =
      batchSourceMode === "hplc-batch" && activeSampleForComparison
        ? activeSampleForComparison.peaks
        : currentQuantSample?.peaks ??
          currentRun?.peaks ??
          activeSampleForComparison?.peaks ??
          [];

    return rawPeaks
      .filter((pk) => Number.isFinite(pk.retentionTimeMin))
      .map((pk) => ({
        position: Number(pk.retentionTimeMin.toFixed(4)),
        unit,
        label: pk.compoundName ? `${pk.peakId} · ${pk.compoundName}` : pk.peakId,
        areaPercent: Number.isFinite(pk.areaPct) ? Number(pk.areaPct.toFixed(2)) : undefined,
      }));
  }, [
    activePayload,
    activeSampleForComparison,
    batchSourceMode,
    currentQuantSample,
    currentRun,
  ]);

  const activeComparisonSampleLabel =
    activeSampleForComparison?.sampleId ?? currentRun?.parsed.sampleId;

  // Auto-select peak when switching sample
  useEffect(() => {
    if (!currentRun || currentRun.peaks.length === 0) {
      setSelectedPeakId("");
      return;
    }
    const existing = currentRun.peaks.find((p) => p.peakId === selectedPeakId);
    if (existing) return;
    // Prefer an impure / co-eluting peak first so DAD purity & deconvolution are immediately highlighted
    const impure = currentRun.peaks.find((p) => p.peakPurityPure === false);
    const chosen = impure ?? currentRun.peaks[0];
    setSelectedPeakId(chosen.peakId);
    setManualStartInput(chosen.startMin.toFixed(3));
    setManualEndInput(chosen.endMin.toFixed(3));
    setManualCompoundInput(chosen.compoundName ?? "");
    setManualRoleInput(chosen.compoundRole ?? "product");
  }, [currentRun, selectedPeakId]);

  const selectedPeak = useMemo(
    () => currentRun?.peaks.find((p) => p.peakId === selectedPeakId) ?? currentRun?.peaks[0],
    [currentRun, selectedPeakId],
  );

  const handleLoadBenchmark = (benchmarkId: string) => {
    const found = benchmarks.find((b) => b.id === benchmarkId);
    if (!found) return;
    setActiveBenchmarkId(found.id);
    setFiles(found.files.map((f) => ({ ...f })));
    setCalibrations(found.calibrations.map((c) => ({ ...c, points: [...c.points] })));
    setReactionContext({ ...found.reactionContext });
    setBatchTitle(found.label);
    setManualOverrides([]);
    setDeconvRequests([]);
    setSelectedSampleIndex(0);
    setTargetWavelengthNm(undefined);
    setBatchSourceMode("pipeline");
    setNotice({ text: `已加载基准样板「${found.label}」（${found.files.length} 个样品）。` });
  };

  const handleUploadInstrumentFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    const nextInputs: RawInstrumentFileInput[] = [];
    const failed: string[] = [];

    for (const file of incoming) {
      try {
        const text = await file.text();
        recognizeInstrumentFormat(text, file.name);
        nextInputs.push({
          fileName: file.name,
          content: text,
        });
      } catch (err) {
        failed.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (nextInputs.length > 0) {
      setFiles((prev) => [...prev, ...nextInputs]);
      setSelectedSampleIndex(files.length);
      setBatchSourceMode("pipeline");
      setNotice({
        text: `已通过 OpenReadout 导入 ${nextInputs.length} 个仪器数据文件。${failed.length ? `（${failed.length} 个失败）` : ""}`,
        error: failed.length > 0,
      });
    } else if (failed.length > 0) {
      setNotice({ text: `文件解析失败：${failed.join("；")}`, error: true });
    }
  };

  const handleImportPastedText = () => {
    if (!pasteContent.trim()) {
      setNotice({ text: "请先粘贴仪器导出的 ASCII / CSV / JCAMP-DX 文本内容。", error: true });
      return;
    }
    try {
      const converted = convertInstrumentFile(
        { fileName: pasteFileName.trim() || "pasted_trace.txt", content: pasteContent },
        "json",
      );
      setFiles((prev) => [
        ...prev,
        {
          fileName: pasteFileName.trim() || "pasted_trace.txt",
          content: pasteContent,
          sampleId: converted.parsed.sampleId,
          sampleName: converted.parsed.sampleName,
        },
      ]);
      setSelectedSampleIndex(files.length);
      setConverterPreview(converted.serialized.slice(0, 3200));
      setPasteContent("");
      setNotice({
        text: `已识别为 ${converted.parsed.vendorFormat}（${converted.parsed.timeMin.length} 个采样点）并加入当前批次。`,
      });
    } catch (err) {
      setNotice({
        text: `粘贴文本解析失败：${err instanceof Error ? err.message : String(err)}`,
        error: true,
      });
    }
  };

  const handleConvertSelectedFile = (format: "json" | "csv", download = false) => {
    const raw = effectiveFiles[safeSampleIdx];
    if (!raw) return;
    try {
      const converted = convertInstrumentFile(raw, format);
      setConverterPreview(converted.serialized.slice(0, 4000));
      if (download) {
        downloadTextBlob(converted.suggestedFileName, converted.serialized, converted.mimeType);
      }
      setNotice({
        text: `已将 ${converted.parsed.sourceFileName} (${converted.parsed.vendorFormat}) 转换为标准 ${format.toUpperCase()} 格式。`,
      });
    } catch (err) {
      setNotice({
        text: `格式转换失败：${err instanceof Error ? err.message : String(err)}`,
        error: true,
      });
    }
  };

  const handleApplyManualIntegration = () => {
    if (!currentRun) return;
    const startVal = Number(manualStartInput);
    const endVal = Number(manualEndInput);
    if (!Number.isFinite(startVal) || !Number.isFinite(endVal) || endVal <= startVal) {
      setNotice({ text: "手动积分终止时间必须大于起始时间（单位 min）。", error: true });
      return;
    }
    const nextOverride: ManualIntegrationOverride = {
      sampleId: currentRun.parsed.sampleId,
      peakId: selectedPeak?.peakId,
      startMin: startVal,
      endMin: endVal,
      compoundName: manualCompoundInput.trim() || undefined,
      compoundRole: manualRoleInput,
    };
    setManualOverrides((prev) => [
      ...prev.filter(
        (item) =>
          !(item.sampleId === nextOverride.sampleId && item.peakId === nextOverride.peakId),
      ),
      nextOverride,
    ]);
    setNotice({
      text: `已更新 ${selectedPeak?.peakId ?? "自定义区间"} 的积分边界 [${startVal.toFixed(3)}, ${endVal.toFixed(3)}] min。`,
    });
  };

  const handleResetManualIntegration = () => {
    if (!currentRun) return;
    setManualOverrides((prev) =>
      prev.filter((item) => item.sampleId !== currentRun.parsed.sampleId),
    );
    setNotice({ text: `已恢复样品 ${currentRun.parsed.sampleId} 的自动峰积分边界。` });
  };

  const handleRunPeakDeconvolution = (targetPeak = selectedPeak) => {
    if (!currentRun || !targetPeak) return;
    const req: PeakDeconvolutionRequest = {
      sampleId: currentRun.parsed.sampleId,
      peakId: targetPeak.peakId,
      startMin: targetPeak.startMin,
      endMin: targetPeak.endMin,
      model: deconvModel,
      componentCount: deconvComponents,
    };
    setDeconvRequests((prev) => [
      ...prev.filter(
        (item) => !(item.sampleId === req.sampleId && item.peakId === req.peakId),
      ),
      req,
    ]);
    setSelectedPeakId(targetPeak.peakId);
    setNotice({
      text: `已完成峰 ${targetPeak.peakId} (${targetPeak.retentionTimeMin.toFixed(3)} min) 的 ${deconvModel.toUpperCase()} ${deconvComponents} 组分重叠峰解卷积。`,
    });
  };

  const handleFitAndSaveCalibration = () => {
    try {
      const parsedPts = calDraftPoints
        .map((pt) => ({
          concentration: Number(pt.concentration),
          response: Number(pt.response),
        }))
        .filter((pt) => Number.isFinite(pt.concentration) && Number.isFinite(pt.response));

      const fitted = fitCalibrationModel({
        analyteName: calDraftName,
        mode: calDraftMode,
        internalStandardName:
          calDraftMode === "internal_standard" ? calDraftIsName : undefined,
        retentionTimeTargetMin: Number(calDraftRt) || 2.0,
        toleranceMin: Number(calDraftTol) || 0.12,
        unit: calDraftUnit,
        molecularWeight: Number(calDraftMw) > 0 ? Number(calDraftMw) : undefined,
        stoichiometricCoeff: Number(calDraftStoich) > 0 ? Number(calDraftStoich) : 1,
        weighting: calDraftWeighting,
        points: parsedPts,
      });

      setCalibrations((prev) => {
        const idx = prev.findIndex(
          (c) => c.analyteName.toLowerCase() === fitted.analyteName.toLowerCase(),
        );
        if (idx === -1) {
          setSelectedCalibrationIdx(prev.length);
          return [...prev, fitted];
        }
        const copy = [...prev];
        copy[idx] = fitted;
        setSelectedCalibrationIdx(idx);
        return copy;
      });
      setNotice({
        text: `已拟合并保存 ${fitted.analyteName} 标准曲线（R² = ${fitted.rSquared.toFixed(5)}，LOD = ${fitted.lodMgMl?.toFixed(4)} ${fitted.unit}）。`,
      });
    } catch (err) {
      setNotice({
        text: `标准曲线拟合失败：${err instanceof Error ? err.message : String(err)}`,
        error: true,
      });
    }
  };

  const handlePushToUnifiedStore = async (selectedBatch?: HplcBatch) => {
    const mode = selectedBatch ? "hplc-batch" : batchSourceMode;
    let payloadToSave: SpectrumQuantPayload | undefined;
    if (mode === "hplc-batch") {
      const batch = selectedBatch ?? loadedHplcBatch;
      if (!batch) {
        setNotice({ text: "当前尚无已加载的 HPLC 批次可供同步。", error: true });
        return;
      }
      payloadToSave = convertHplcBatchToSpectrumPayload(
        batch,
        effectiveProjectId,
        effectiveExperimentId,
      );
    } else {
      payloadToSave = activePayload;
    }

    if (!payloadToSave) {
      setNotice({ text: "当前尚无有效定量结果可供同步。", error: true });
      return;
    }

    setSyncing(true);
    try {
      await unifiedData.saveSpectrumResult(payloadToSave);
      setNotice({
        text: `已同步「${payloadToSave.title}」的 ${payloadToSave.batchSummary.sampleCount} 个样品。`,
      });
    } catch (err) {
      setNotice({
        text: `同步至项目统一数据层失败：${err instanceof Error ? err.message : String(err)}`,
        error: true,
      });
    } finally {
      setSyncing(false);
    }
  };

  // Summary metrics for Overview
  const totalPeaksAcrossBatch = useMemo(
    () =>
      activePayload?.samples.reduce((sum, s) => sum + s.peaks.length, 0) ?? 0,
    [activePayload],
  );
  const impurePeakCount = useMemo(
    () =>
      activePayload?.samples.reduce(
        (sum, s) => sum + s.peaks.filter((p) => p.peakPurityPure === false).length,
        0,
      ) ?? 0,
    [activePayload],
  );
  const meanCalibrationR2 = useMemo(() => {
    if (!activePayload || activePayload.calibrations.length === 0) return undefined;
    const sum = activePayload.calibrations.reduce((s, c) => s + c.rSquared, 0);
    return sum / activePayload.calibrations.length;
  }, [activePayload]);

  const syncedCount = unifiedData.snapshot.spectrumResults.length;
  const includesExamples = batchSourceMode === "pipeline" && files.some((file) =>
    benchmarks.some((example) => example.files.some((item) => item.content === file.content)),
  );

  return (
    <section
      className={`spec-unified-workspace ${className}`.trim()}
      aria-label="Unified Spectrum & Chromatography Workspace"
    >
      {/* Level-3 Subpage Liquid Glass Navigation Bar */}
      <header className="spec-unified-header glass-surface">
        <h1 className="focus-page-name">{SUBPAGE_META.find((item) => item.id === currentSubpage)?.zhLabel}</h1>
        <nav className="spec-subpage-tabs" aria-label="Spectrum 三级功能导航">
          {SUBPAGE_META.map((item) => {
            const isActive = currentSubpage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="spec-subpage-tab"
                ref={isActive ? selectionRef : undefined}
                data-active={isActive}
                aria-current={isActive ? "page" : undefined}
                onClick={() => selectSubpage(item.id)}
              >
                <Icon name={item.icon} size={14} />
                <span>{item.zhLabel}</span>
              </button>
            );
          })}
        </nav>

        <div className="spec-header-tools">
          {includesExamples && !embeddedHplc && (
            <span className="focus-example-flag" title="当前谱图批次包括内置示例，结果仅用于演示">含示例数据</span>
          )}
          <button
            type="button"
            className={`spec-btn ${fingerprintPanelOpen ? "spec-btn-soft" : ""}`.trim()}
            data-testid="spectrum-toggle-fingerprint-panel"
            aria-pressed={fingerprintPanelOpen}
            onClick={() => setFingerprintPanelOpen((prev) => !prev)}
            title="打开或收起 SI 文献谱图指纹 (1H/13C NMR · HRMS · HPLC tR) 实测峰比对面板"
          >
            <Icon name="book" size={13} />
            <span>SI 文献谱图指纹比对</span>
            {handoffFingerprints.length > 0 && (
              <span className="spec-fp-count-pill">{handoffFingerprints.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`spec-btn ${deconvPanelOpen ? "spec-btn-soft" : ""}`.trim()}
            data-testid="spectrum-toggle-deconv-panel"
            aria-pressed={deconvPanelOpen}
            onClick={() => setDeconvPanelOpen((prev) => !prev)}
            title="打开或收起 IUPAC 高分辨质谱同位素包络 (5 ppm 核验) 与 ALS 重叠峰 Pseudo-Voigt 解卷积工作台"
          >
            <Icon name="spectrum" size={13} />
            <span>同位素包络与多峰解卷积</span>
          </button>
          {syncedCount > 0 && <span
            className="spec-status-pill"
            data-synced={syncedCount > 0}
            title="当前项目统一数据层已保存的 Spectrum/HPLC 定量结果集数量"
          >
            <Icon name={syncedCount > 0 ? "check" : "spectrum"} size={13} />
            <span>
              已同步 {syncedCount} 组
            </span>
          </span>}
          {embeddedHplc && onOpenReaction && (
            <button type="button" className="spec-btn" onClick={onOpenReaction}>打开优化工作台</button>
          )}
          {!embeddedHplc && currentSubpage !== "batch-analysis" && <button
            type="button"
            className="spec-btn"
            disabled={syncing || !activePayload}
            onClick={() => void handlePushToUnifiedStore()}
          >
            <Icon name="spark" size={13} />
            <span>{syncing ? "正在同步…" : "同步至优化"}</span>
          </button>}
        </div>
      </header>

      {notice && (
        <div
          className="spec-notice-bar"
          data-error={Boolean(notice.error)}
          role={notice.error ? "alert" : "status"}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            className="spec-btn"
            onClick={() => setNotice(undefined)}
          >
            关闭
          </button>
        </div>
      )}

      {fingerprintPanelOpen &&
        (currentSubpage === "hplc-analysis" ||
          (currentSubpage === "data-import" && importSubMode === "spectroscopy")) && (
          <div className="spec-fp-embedded-dock">
            <LiteratureFingerprintPanel
              fingerprints={handoffFingerprints}
              measuredPeaks={activeMeasuredPeaks}
              sourceSummary={handoffSourceSummary}
              activeSampleName={activeComparisonSampleLabel}
              onDismiss={() => setFingerprintPanelOpen(false)}
              onAppendFingerprints={(added, sourceLabel) => {
                setHandoffFingerprints((prev) => {
                  const map = new Map(prev.map((item) => [item.id, item]));
                  for (const fp of added) map.set(fp.id, fp);
                  return Array.from(map.values());
                });
                setHandoffSourceSummary(sourceLabel);
              }}
              onClearFingerprints={() => {
                setHandoffFingerprints([]);
                setHandoffSourceSummary(undefined);
              }}
            />
          </div>
        )}

      {deconvPanelOpen &&
        (currentSubpage === "hplc-analysis" ||
          (currentSubpage === "data-import" && importSubMode === "spectroscopy")) && (
          <div className="spec-fp-embedded-dock">
            <IsotopeAndDeconvPanel
              initialX={currentRun?.parsed.timeMin}
              initialY={currentRun?.parsed.rawIntensity}
              activeSampleName={activeComparisonSampleLabel}
              xUnitLabel={currentRun?.parsed.xUnit}
              yUnitLabel={currentRun?.parsed.yUnit}
              defaultToPreset
              onDismiss={() => setDeconvPanelOpen(false)}
            />
          </div>
        )}

      {/* Subpage 2: Full Embedded HPLC Workspace (100% Zero Feature Loss) */}
      {currentSubpage === "hplc-analysis" ? (
        <div className="spec-embedded-full">
          <div className="spec-embedded-stage">
            <HplcWorkspace
              api={effectiveHplcApi}
              ai={effectiveAi}
              preferences={preferences}
              onOpenSettings={onOpenSettings}
              requestedBatchID={requestedBatchID}
              onBatchChange={updateHplcSelection}
              onSyncBatch={(batch) => void handlePushToUnifiedStore(batch)}
              syncing={syncing}
              projectID={effectiveProjectId}
            />
          </div>
        </div>
      ) : currentSubpage === "data-import" && importSubMode === "spectroscopy" ? (
        /* Subpage 3 Mode B: Full UV-Vis / IR / Raman / NMR / MS Spectroscopy Workbench */
        <div className="spec-embedded-full">
          <div className="spec-embedded-toolbar">
            <div className="spec-btn-row">
              <button
                type="button"
                className="spec-btn"
                onClick={() => setImportSubMode("openreadout")}
              >
                <Icon name="import" size={13} />
                <span>OpenReadout 多厂商色谱导入与格式转换</span>
              </button>
              <button
                type="button"
                className="spec-btn spec-btn-primary"
                onClick={() => setImportSubMode("spectroscopy")}
              >
                <Icon name="spectrum" size={13} />
                <span>UV / IR / Raman / NMR / MS 光谱工作台</span>
              </button>
            </div>
            <span className="spec-badge spec-badge-green">
              支持 OMNIC .spa / JCAMP-DX / mzML / MGF / MSP / 多谱叠加与 AI 谱图助手
            </span>
          </div>
          <div className="spec-embedded-stage">
            <SpectroscopyWorkspace
              projectID={effectiveProjectId}
              ai={effectiveAi}
            />
          </div>
        </div>
      ) : (
        <div className="spec-unified-body">
          {fingerprintPanelOpen && (
            <div className="spec-fp-body-dock">
              <LiteratureFingerprintPanel
                fingerprints={handoffFingerprints}
                measuredPeaks={activeMeasuredPeaks}
                sourceSummary={handoffSourceSummary}
                activeSampleName={activeComparisonSampleLabel}
                onDismiss={() => setFingerprintPanelOpen(false)}
                onAppendFingerprints={(added, sourceLabel) => {
                  setHandoffFingerprints((prev) => {
                    const map = new Map(prev.map((item) => [item.id, item]));
                    for (const fp of added) map.set(fp.id, fp);
                    return Array.from(map.values());
                  });
                  setHandoffSourceSummary(sourceLabel);
                }}
                onClearFingerprints={() => {
                  setHandoffFingerprints([]);
                  setHandoffSourceSummary(undefined);
                }}
              />
            </div>
          )}

          {deconvPanelOpen && (
            <div className="spec-fp-body-dock">
              <IsotopeAndDeconvPanel
                initialX={currentRun?.parsed.timeMin}
                initialY={currentRun?.parsed.rawIntensity}
                activeSampleName={activeComparisonSampleLabel}
                xUnitLabel={currentRun?.parsed.xUnit}
                yUnitLabel={currentRun?.parsed.yUnit}
                defaultToPreset
                onDismiss={() => setDeconvPanelOpen(false)}
              />
            </div>
          )}

          {/* Subpage 1: OVERVIEW */}
          {currentSubpage === "overview" && (
            <div className="spec-stack focus-spectrum">
              <h2>要分析哪类数据？</h2>
              <div className="spec-jump-grid">
                <button type="button" className="spec-jump-card" onClick={() => selectSubpage("hplc-analysis")}>
                  <div className="spec-jump-card-head"><Icon name="chart" />HPLC 批量定量</div>
                  <p className="spec-jump-card-desc">导入 PDF、压缩包或 Excel，查看标准曲线和样品统计。</p>
                </button>
                <button type="button" className="spec-jump-card" onClick={() => {
                  setImportSubMode("openreadout");
                  selectSubpage("data-import");
                }}>
                  <div className="spec-jump-card-head"><Icon name="import" />色谱原始数据</div>
                  <p className="spec-jump-card-desc">导入仪器文件，校正基线、积分并检查峰纯度。</p>
                </button>
                <button type="button" className="spec-jump-card" onClick={() => {
                  setImportSubMode("spectroscopy");
                  selectSubpage("data-import");
                }}>
                  <div className="spec-jump-card-head"><Icon name="wave" />光谱与质谱</div>
                  <p className="spec-jump-card-desc">处理 UV-Vis、IR、Raman、NMR 或 MS 数据。</p>
                </button>
              </div>
              <details className="focus-details spec-summary">
                <summary>处理进度与定量结果{includesExamples && " · 含示例数据"}</summary>
                <div className="spec-pipeline-strip" aria-label="11 阶段谱图处理流水线状态">
                  {SPECTRUM_PIPELINE_STAGES.map((stage) => {
                    const done =
                      activePayload?.pipelineCompletedStages.includes(stage) ?? false;
                    return (
                      <span
                        key={stage}
                        className="spec-stage-chip"
                        data-done={done}
                      >
                        <Icon name={done ? "check" : "chevron"} size={12} />
                        <span>{STAGE_LABELS[stage]}</span>
                      </span>
                    );
                  })}
                </div>

              <div className="spec-kpi-grid">
                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">当前多厂商谱图样品</div>
                  <div className="spec-kpi-value">
                    {activePayload?.batchSummary.sampleCount ?? 0}
                  </div>
                  <div className="spec-kpi-note">
                    已定量 {activePayload?.batchSummary.quantifiedCount ?? 0} 个 · 模态{" "}
                    {activePayload?.modality.toUpperCase() ?? "HPLC-DAD"}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">已保存 HPLC 历史批次</div>
                  <div className="spec-kpi-value">{hplcBatches.length}</div>
                  <div className="spec-kpi-note">
                    {loadedHplcBatch
                      ? `最近: ${loadedHplcBatch.name} (${loadedHplcBatch.reports.length} 份报告)`
                      : "可在 HPLC 定量页导入 RAR/ZIP/PDF/XLSX"}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">检出峰与 DAD 峰纯度</div>
                  <div className="spec-kpi-value">{totalPeaksAcrossBatch}</div>
                  <div className="spec-kpi-note">
                    {impurePeakCount > 0
                      ? `检出 ${impurePeakCount} 个共洗脱峰 (<0.985)，可一键解卷积`
                      : "全部色谱峰纯度均达标 (≥0.985)"}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">激活标准曲线模型</div>
                  <div className="spec-kpi-value">
                    {activePayload?.calibrations.length ?? 0}
                  </div>
                  <div className="spec-kpi-note">
                    平均 R² = {meanCalibrationR2 ? meanCalibrationR2.toFixed(5) : "—"}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">最高定量主产物产率</div>
                  <div className="spec-kpi-value">
                    {activePayload?.batchSummary.bestYieldPct !== undefined
                      ? `${activePayload.batchSummary.bestYieldPct.toFixed(1)}%`
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    最优样品: {activePayload?.batchSummary.bestSampleId ?? "—"}
                    {activePayload?.batchSummary.bestSelectivityPct !== undefined
                      ? ` · 选择性 ${activePayload.batchSummary.bestSelectivityPct.toFixed(1)}%`
                      : ""}
                  </div>
                </div>
              </div>
                <div className="spec-btn-row">
                  <button type="button" className="spec-btn" onClick={() => selectSubpage("chromatogram")}>基线校正</button>
                  <button type="button" className="spec-btn" onClick={() => selectSubpage("peak-integration")}>峰积分</button>
                  <button type="button" className="spec-btn" onClick={() => selectSubpage("batch-analysis")}>批量质控</button>
                  <button type="button" className="spec-btn" onClick={() => dispatchSkillRouteNavigate({
                    skillId: "experiment", subpageId: "optimization",
                  })}>打开优化工作台</button>
                </div>
              </details>

              <SolidStateCharacterizationPanel
                defaultExpanded={false}
                activeSampleName={activeComparisonSampleLabel}
              />
              <MolecularSpectroscopyAssayPanel
                defaultCollapsed
                activeSampleName={activeComparisonSampleLabel}
              />
              <ChromatographyAndElementalPanel
                defaultExpanded={false}
                activeSampleName={activeComparisonSampleLabel}
              />
            </div>
          )}

          {/* Subpage 3 Mode A: DATA IMPORT (OpenReadout Multi-Vendor Importer & Converter) */}
          {currentSubpage === "data-import" && importSubMode === "openreadout" && (
            <div className="spec-stack">
              <div className="spec-card">
                <div className="spec-card-header">
                  <div>
                    <h2 className="spec-card-title">
                      <Icon name="import" size={17} />
                      <span>OpenReadout 多厂商仪器文件识别与标准格式转换器</span>
                    </h2>
                    <p className="spec-card-subtitle">
                      自动识别 Agilent (.ch/.csv)、Waters Empower (.arw)、Shimadzu (.txt/.lcd)、Thermo Chromeleon (.txt)、JCAMP-DX (.jdx/.dx)、ANDI/NetCDF 与二维 DAD 波长矩阵
                    </p>
                  </div>
                  <div className="spec-btn-row">
                    <button
                      type="button"
                      className="spec-btn spec-btn-primary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Icon name="import" size={14} />
                      <span>上传仪器原始文件…</span>
                    </button>
                    <button
                      type="button"
                      className="spec-btn spec-btn-soft"
                      onClick={() => setImportSubMode("spectroscopy")}
                    >
                      <Icon name="spectrum" size={14} />
                      <span>切换至 UV / IR / Raman / NMR 光谱工作台</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".csv,.tsv,.txt,.arw,.ch,.lcd,.jdx,.dx,.cdf,.nc"
                      style={{ display: "none" }}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        if (e.target.files) void handleUploadInstrumentFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </div>
                </div>

                <div
                  className="spec-card"
                  style={{
                    borderStyle: "dashed",
                    background: "color-mix(in srgb, var(--spec-accent) 4%, var(--paper))",
                  }}
                  onDragOver={(e: DragEvent<HTMLDivElement>) => e.preventDefault()}
                  onDrop={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault();
                    if (e.dataTransfer.files?.length) {
                      void handleUploadInstrumentFiles(e.dataTransfer.files);
                    }
                  }}
                >
                  <div className="spec-form-grid">
                    <label className="spec-field">
                      <span>内置多品牌色谱/DAD 基准数据集 (参考样板)</span>
                      <select
                        className="spec-select"
                        value={activeBenchmarkId}
                        onChange={(e) => handleLoadBenchmark(e.target.value)}
                      >
                        {benchmarks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="spec-field">
                      <span>基准说明</span>
                      <div style={{ fontSize: "12px", color: "var(--graphite)", lineHeight: 1.45 }}>
                        {benchmarks.find((b) => b.id === activeBenchmarkId)?.description}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="spec-two-col">
                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">已导入运行列表 ({files.length})</h3>
                    <div className="spec-btn-row">
                      <button
                        type="button"
                        className="spec-btn"
                        disabled={!currentRun}
                        onClick={() => handleConvertSelectedFile("csv", true)}
                      >
                        导出标准 CSV
                      </button>
                      <button
                        type="button"
                        className="spec-btn spec-btn-soft"
                        disabled={!currentRun}
                        onClick={() => handleConvertSelectedFile("json", true)}
                      >
                        导出 OpenReadout JSON
                      </button>
                    </div>
                  </div>

                  <div className="spec-table-wrap">
                    <table className="spec-table">
                      <thead>
                        <tr>
                          <th>样品 ID</th>
                          <th>识别厂商格式</th>
                          <th>模态</th>
                          <th>采样点</th>
                          <th>波长 / 维度</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(pipelineOutput?.processedRuns ?? []).map((run, idx) => (
                          <tr
                            key={`${run.parsed.sampleId}-${idx}`}
                            data-selected={idx === safeSampleIdx}
                            onClick={() => setSelectedSampleIndex(idx)}
                            style={{ cursor: "pointer" }}
                          >
                            <td>
                              <strong>{run.parsed.sampleId}</strong>
                            </td>
                            <td>
                              <span className="spec-badge spec-badge-blue">
                                {run.parsed.vendorFormat}
                              </span>
                            </td>
                            <td>{run.parsed.modality.toUpperCase()}</td>
                            <td>{run.parsed.timeMin.length}</td>
                            <td>
                              {run.parsed.dad2d
                                ? `2D (${run.parsed.dad2d.wavelengthsNm[0]}–${run.parsed.dad2d.wavelengthsNm.at(-1)} nm)`
                                : run.parsed.wavelengthNm
                                  ? `${run.parsed.wavelengthNm} nm`
                                  : `${run.parsed.xUnit} / ${run.parsed.yUnit}`}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="spec-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedSampleIndex(idx);
                                  selectSubpage("chromatogram");
                                }}
                              >
                                查看色谱图
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {converterPreview && (
                    <div style={{ marginTop: "10px" }}>
                      <div className="spec-kpi-label" style={{ marginBottom: "5px" }}>
                        OpenReadout 标准格式转换预览
                      </div>
                      <pre className="spec-code-preview">{converterPreview}</pre>
                    </div>
                  )}
                </div>

                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">粘贴原始仪器文本快速导入</h3>
                    {pasteContent.trim() && (
                      <span className="spec-badge spec-badge-green">
                        实时识别: {recognizeInstrumentFormat(pasteContent, pasteFileName).vendorFormat}
                      </span>
                    )}
                  </div>
                  <div className="spec-stack">
                    <label className="spec-field">
                      <span>虚拟文件名 / 扩展名提示</span>
                      <input
                        className="spec-input"
                        value={pasteFileName}
                        onChange={(e) => setPasteFileName(e.target.value)}
                        placeholder="如 sample01.arw / shimadzu.txt / trace.jdx"
                      />
                    </label>
                    <label className="spec-field">
                      <span>粘贴 Agilent / Waters / Shimadzu / Chromeleon / JCAMP-DX / XY 文本</span>
                      <textarea
                        className="spec-textarea"
                        value={pasteContent}
                        onChange={(e) => setPasteContent(e.target.value)}
                        placeholder={
                          "[Header]\nSample Name\tRXN-01\n[Chromatogram]\nR.Time\tIntensity\n0.00\t12.4\n1.00\t540.2\n2.00\t14.1"
                        }
                      />
                    </label>
                    <div className="spec-btn-row">
                      <button
                        type="button"
                        className="spec-btn spec-btn-primary"
                        onClick={handleImportPastedText}
                      >
                        <Icon name="check" size={13} />
                        <span>解析并加入批次</span>
                      </button>
                      <button
                        type="button"
                        className="spec-btn"
                        onClick={() => handleConvertSelectedFile("json", false)}
                      >
                        预览当前样品 JSON
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Subpage 4: CHROMATOGRAM & 2D DAD PEAK PURITY */}
          {currentSubpage === "chromatogram" && (
            <div className="spec-stack">
              <div className="spec-card">
                <div className="spec-card-header">
                  <div>
                    <h2 className="spec-card-title">
                      <Icon name="spectrum" size={17} />
                      <span>MOCCA2 交互式色谱基线校正与二维 DAD 峰纯度工作台</span>
                    </h2>
                    <p className="spec-card-subtitle">
                      实时对比原始信号、估计基线与基线扣除曲线，自动标注保留时间与 UV-DAD 上坡/峰顶/下坡光谱余弦纯度
                    </p>
                  </div>
                  <div className="spec-btn-row">
                    <select
                      aria-label="当前查看样品"
                      className="spec-select"
                      value={safeSampleIdx}
                      onChange={(e) => setSelectedSampleIndex(Number(e.target.value))}
                    >
                      {(pipelineOutput?.processedRuns ?? []).map((r, idx) => (
                        <option key={`${r.parsed.sampleId}-${idx}`} value={idx}>
                          {r.parsed.sampleId} ({r.parsed.vendorFormat})
                        </option>
                      ))}
                    </select>
                    {!currentRun?.parsed.dad2d && (
                      <button
                        type="button"
                        className="spec-btn spec-btn-soft"
                        onClick={() => handleLoadBenchmark("dad-2d-photoreduction-coelution")}
                      >
                        加载 2D DAD 峰纯度基准
                      </button>
                    )}
                  </div>
                </div>

                <div className="spec-form-grid" style={{ marginBottom: "12px" }}>
                  <label className="spec-field">
                    <span>基线校正算法 (Baseline Method)</span>
                    <select
                      className="spec-select"
                      value={baselineMethod}
                      onChange={(e) => setBaselineMethod(e.target.value as BaselineMethod)}
                    >
                      <option value="asls">AsLS (非对称最小二乘 Whittaker)</option>
                      <option value="snip">SNIP (四阶保曲率迭代削峰)</option>
                      <option value="rolling_minimum">Rolling Minimum (形态学开运算)</option>
                      <option value="linear">Linear (首尾稳健线性基线)</option>
                      <option value="none">None (不扣除基线)</option>
                    </select>
                  </label>

                  {baselineMethod === "asls" && (
                    <>
                      <label className="spec-field">
                        <span>AsLS 平滑度 log₁₀(λ) = {aslsLogLambda.toFixed(1)}</span>
                        <input
                          type="range"
                          min={2}
                          max={8}
                          step={0.5}
                          value={aslsLogLambda}
                          onChange={(e) => setAslsLogLambda(Number(e.target.value))}
                        />
                      </label>
                      <label className="spec-field">
                        <span>AsLS 非对称权重 p = {aslsAsymmetry}</span>
                        <input
                          type="number"
                          className="spec-input"
                          min={0.0005}
                          max={0.2}
                          step={0.005}
                          value={aslsAsymmetry}
                          onChange={(e) => setAslsAsymmetry(Number(e.target.value) || 0.01)}
                        />
                      </label>
                    </>
                  )}

                  {baselineMethod === "snip" && (
                    <label className="spec-field">
                      <span>SNIP 削峰半窗口 (点数: {snipHalfWindow})</span>
                      <input
                        type="range"
                        min={6}
                        max={60}
                        step={2}
                        value={snipHalfWindow}
                        onChange={(e) => setSnipHalfWindow(Number(e.target.value))}
                      />
                    </label>
                  )}

                  {baselineMethod === "rolling_minimum" && (
                    <label className="spec-field">
                      <span>Rolling Min 窗口 (点数: {rollingWindow})</span>
                      <input
                        type="range"
                        min={6}
                        max={60}
                        step={2}
                        value={rollingWindow}
                        onChange={(e) => setRollingWindow(Number(e.target.value))}
                      />
                    </label>
                  )}

                  <label className="spec-field">
                    <span>Savitzky-Golay 平滑窗口 ({sgWindowPoints} 点)</span>
                    <select
                      className="spec-select"
                      value={sgWindowPoints}
                      onChange={(e) => setSgWindowPoints(Number(e.target.value))}
                    >
                      <option value={1}>关闭平滑 (1)</option>
                      <option value={5}>5 点三次多项式</option>
                      <option value={9}>9 点三次多项式</option>
                      <option value={13}>13 点三次多项式</option>
                      <option value={17}>17 点三次多项式</option>
                    </select>
                  </label>

                  <label className="spec-field">
                    <span>最小信噪比阈值 (SNR ≥ {minSnr})</span>
                    <input
                      type="number"
                      className="spec-input"
                      min={2}
                      max={50}
                      step={1}
                      value={minSnr}
                      onChange={(e) => setMinSnr(Math.max(1, Number(e.target.value) || 5))}
                    />
                  </label>

                  {currentRun?.parsed.dad2d && (
                    <label className="spec-field">
                      <span>2D DAD 提取波长通道</span>
                      <select
                        className="spec-select"
                        value={targetWavelengthNm ?? "max"}
                        onChange={(e) =>
                          setTargetWavelengthNm(
                            e.target.value === "max" ? undefined : Number(e.target.value),
                          )
                        }
                      >
                        <option value="max">UV Max-Plot (全波长包络最大响应)</option>
                        {currentRun.parsed.dad2d.wavelengthsNm.map((wl) => (
                          <option key={wl} value={wl}>
                            {wl} nm 单波长切片
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {/* Overlaid Raw vs Baseline vs Corrected SVG Chromatogram */}
                {currentRun && (
                  <ChromatogramTraceSvg
                    run={currentRun}
                    selectedPeakId={selectedPeak?.peakId}
                    onSelectPeak={(pkId) => {
                      setSelectedPeakId(pkId);
                      const pk = currentRun.peaks.find((p) => p.peakId === pkId);
                      if (pk) {
                        setManualStartInput(pk.startMin.toFixed(3));
                        setManualEndInput(pk.endMin.toFixed(3));
                        setManualCompoundInput(pk.compoundName ?? "");
                        setManualRoleInput(pk.compoundRole ?? "product");
                      }
                    }}
                  />
                )}
              </div>

              {/* 2D DAD Contour Heatmap & Upslope-Apex-Downslope UV Purity Comparison */}
              {currentRun?.parsed.dad2d && (
                <div className="spec-two-col">
                  <div className="spec-card">
                    <div className="spec-card-header">
                      <h3 className="spec-card-title">
                        2D UV-DAD 波长 × 保留时间等高吸收热图
                      </h3>
                      <span className="spec-badge spec-badge-blue">
                        {currentRun.parsed.dad2d.wavelengthsNm[0]}–
                        {currentRun.parsed.dad2d.wavelengthsNm.at(-1)} nm
                      </span>
                    </div>
                    <DadContourHeatmapSvg run={currentRun} />
                  </div>

                  <div className="spec-card">
                    <div className="spec-card-header">
                      <div>
                        <h3 className="spec-card-title">
                          DAD 上坡 / 峰顶 / 下坡归一化紫外光谱与峰纯度
                        </h3>
                        <p className="spec-card-subtitle">
                          点击上方色谱峰或切换下拉框：余弦相似度 &lt; {dadPurityThreshold} 自动标记共洗脱不纯峰
                        </p>
                      </div>
                      <select
                        aria-label="选择检验纯度的色谱峰"
                        className="spec-select"
                        value={selectedPeak?.peakId ?? ""}
                        onChange={(e) => setSelectedPeakId(e.target.value)}
                      >
                        {currentRun.peaks.map((pk) => (
                          <option key={pk.peakId} value={pk.peakId}>
                            {pk.peakId} · {pk.retentionTimeMin.toFixed(2)} min (纯度{" "}
                            {pk.peakPurityIndex?.toFixed(3) ?? "—"})
                          </option>
                        ))}
                      </select>
                    </div>
                    {selectedPeak && currentRun.dadComparisons[selectedPeak.peakId] && (
                      <>
                        <DadPuritySpectraSvg
                          comparison={currentRun.dadComparisons[selectedPeak.peakId]}
                        />
                        {selectedPeak.peakPurityPure === false && (
                          <div
                            className="spec-btn-row"
                            style={{ marginTop: "10px", justifyContent: "space-between" }}
                          >
                            <span className="spec-badge spec-badge-warn">
                              检测到上下坡吸收光谱偏移（共洗脱双峰），建议解卷积分离定量
                            </span>
                            <button
                              type="button"
                              className="spec-btn spec-btn-primary"
                              onClick={() => {
                                handleRunPeakDeconvolution(selectedPeak);
                                selectSubpage("peak-integration");
                              }}
                            >
                              <Icon name="spark" size={13} />
                              <span>一键解卷积此共洗脱峰</span>
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Subpage 5: PEAK INTEGRATION & OVERLAPPING PEAK DECONVOLUTION */}
          {currentSubpage === "peak-integration" && currentRun && (
            <div className="spec-stack">
              <div className="spec-card">
                <div className="spec-card-header">
                  <div>
                    <h2 className="spec-card-title">
                      <Icon name="spark" size={17} />
                      <span>色谱峰积分表、手动边界校正与 Gaussian/EMG 重叠峰解卷积</span>
                    </h2>
                    <p className="spec-card-subtitle">
                      样品 {currentRun.parsed.sampleId} · 检出 {currentRun.peaks.length} 个色谱峰 · 基线方法{" "}
                      {baselineMethod.toUpperCase()}
                    </p>
                  </div>
                  <div className="spec-btn-row">
                    <select
                      aria-label="峰积分当前样品"
                      className="spec-select"
                      value={safeSampleIdx}
                      onChange={(e) => setSelectedSampleIndex(Number(e.target.value))}
                    >
                      {(pipelineOutput?.processedRuns ?? []).map((r, idx) => (
                        <option key={`${r.parsed.sampleId}-${idx}`} value={idx}>
                          {r.parsed.sampleId} ({r.peaks.length} 峰)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="spec-btn"
                      onClick={handleResetManualIntegration}
                    >
                      恢复自动积分
                    </button>
                  </div>
                </div>

                <div className="spec-table-wrap">
                  <table className="spec-table">
                    <thead>
                      <tr>
                        <th>峰 ID</th>
                        <th>化合物 / 角色</th>
                        <th>t_R (min)</th>
                        <th>积分窗口 [起, 止]</th>
                        <th>峰面积</th>
                        <th>面积 %</th>
                        <th>峰高</th>
                        <th>FWHM</th>
                        <th>拖尾因子</th>
                        <th>塔板数 N</th>
                        <th>分离度 Rs</th>
                        <th>DAD 纯度</th>
                        <th>模式</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(currentQuantSample?.peaks ?? currentRun.peaks).map((pk) => (
                        <tr
                          key={pk.peakId}
                          data-selected={pk.peakId === selectedPeak?.peakId}
                          onClick={() => {
                            setSelectedPeakId(pk.peakId);
                            setManualStartInput(pk.startMin.toFixed(3));
                            setManualEndInput(pk.endMin.toFixed(3));
                            setManualCompoundInput(pk.compoundName ?? "");
                            setManualRoleInput(pk.compoundRole ?? "product");
                          }}
                          style={{ cursor: "pointer" }}
                        >
                          <td>
                            <strong>{pk.peakId}</strong>
                          </td>
                          <td>
                            {pk.compoundName ? (
                              <span>
                                {pk.compoundName}{" "}
                                {pk.compoundRole ? `(${pk.compoundRole})` : ""}
                              </span>
                            ) : (
                              <span style={{ color: "var(--graphite)" }}>未归属</span>
                            )}
                          </td>
                          <td>{pk.retentionTimeMin.toFixed(3)}</td>
                          <td>
                            [{pk.startMin.toFixed(2)}, {pk.endMin.toFixed(2)}]
                          </td>
                          <td>{pk.area.toFixed(2)}</td>
                          <td>{pk.areaPct.toFixed(2)}%</td>
                          <td>{pk.heightAboveBaseline.toFixed(1)}</td>
                          <td>{pk.fwhmMin.toFixed(3)}</td>
                          <td>{pk.asymmetryFactor.toFixed(2)}</td>
                          <td>{pk.theoreticalPlatesN.toLocaleString()}</td>
                          <td>{pk.resolutionRs?.toFixed(2) ?? "—"}</td>
                          <td>
                            {pk.peakPurityIndex !== undefined ? (
                              <span
                                className={`spec-badge ${pk.peakPurityPure ? "spec-badge-green" : "spec-badge-warn"}`}
                              >
                                {pk.peakPurityIndex.toFixed(3)}{" "}
                                {pk.peakPurityPure ? "纯峰" : "共洗脱"}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <span
                              className={`spec-badge ${pk.manualIntegration ? "spec-badge-blue" : "spec-badge-green"}`}
                            >
                              {pk.manualIntegration ? "手动" : "自动"}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="spec-btn spec-btn-soft"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRunPeakDeconvolution(pk);
                              }}
                            >
                              解卷积
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="spec-two-col">
                {/* Manual Integration Start/End Adjustment */}
                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">
                      手动积分边界微调与峰归属 ({selectedPeak?.peakId ?? "新建区间"})
                    </h3>
                  </div>
                  <div className="spec-form-grid">
                    <label className="spec-field">
                      <span>积分起始时间 startMin (min)</span>
                      <input
                        type="number"
                        step={0.01}
                        className="spec-input"
                        value={manualStartInput}
                        onChange={(e) => setManualStartInput(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>积分终止时间 endMin (min)</span>
                      <input
                        type="number"
                        step={0.01}
                        className="spec-input"
                        value={manualEndInput}
                        onChange={(e) => setManualEndInput(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>指定化合物名称</span>
                      <input
                        className="spec-input"
                        value={manualCompoundInput}
                        onChange={(e) => setManualCompoundInput(e.target.value)}
                        placeholder="如 benzhydrol / DFF"
                      />
                    </label>
                    <label className="spec-field">
                      <span>反应组分角色</span>
                      <select
                        className="spec-select"
                        value={manualRoleInput}
                        onChange={(e) =>
                          setManualRoleInput(
                            e.target.value as NonNullable<
                              ManualIntegrationOverride["compoundRole"]
                            >,
                          )
                        }
                      >
                        <option value="product">主产物 (product)</option>
                        <option value="substrate">反应底物 (substrate)</option>
                        <option value="byproduct">副产物 (byproduct)</option>
                        <option value="internal_standard">内标物 (internal_standard)</option>
                        <option value="impurity">杂质 (impurity)</option>
                      </select>
                    </label>
                  </div>
                  <div className="spec-btn-row" style={{ marginTop: "12px" }}>
                    <button
                      type="button"
                      className="spec-btn spec-btn-primary"
                      onClick={handleApplyManualIntegration}
                    >
                      <Icon name="check" size={13} />
                      <span>应用手动积分边界</span>
                    </button>
                    <button
                      type="button"
                      className="spec-btn"
                      onClick={() => {
                        setManualStartInput(
                          (Number(manualStartInput || 0) - 0.03).toFixed(3),
                        );
                        setManualEndInput(
                          (Number(manualEndInput || 0) + 0.03).toFixed(3),
                        );
                      }}
                    >
                      放宽窗口 ±0.03 min
                    </button>
                  </div>
                </div>

                {/* 1-Click Gaussian / EMG Peak Deconvolution */}
                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">
                      重叠峰非线性解卷积 ({selectedPeak?.peakId ?? "未选峰"})
                    </h3>
                    <div className="spec-btn-row">
                      <select
                        aria-label="解卷积峰形模型"
                        className="spec-select"
                        value={deconvModel}
                        onChange={(e) =>
                          setDeconvModel(e.target.value as DeconvolutionShapeModel)
                        }
                      >
                        <option value="gaussian">Gaussian (对称高斯多峰)</option>
                        <option value="emg">EMG (指数修正高斯拖尾峰)</option>
                      </select>
                      <select
                        aria-label="解卷积子峰个数"
                        className="spec-select"
                        value={deconvComponents}
                        onChange={(e) => setDeconvComponents(Number(e.target.value))}
                      >
                        <option value={2}>2 组分</option>
                        <option value={3}>3 组分</option>
                        <option value={4}>4 组分</option>
                      </select>
                      <button
                        type="button"
                        className="spec-btn spec-btn-primary"
                        disabled={!selectedPeak}
                        onClick={() => handleRunPeakDeconvolution(selectedPeak)}
                      >
                        <Icon name="spark" size={13} />
                        <span>执行重叠峰解卷积</span>
                      </button>
                    </div>
                  </div>

                  {selectedPeak && currentRun.deconvolutions[selectedPeak.peakId] ? (
                    <>
                      <DeconvolutionZoomSvg
                        result={currentRun.deconvolutions[selectedPeak.peakId]}
                      />
                      <div className="spec-table-wrap" style={{ marginTop: "8px" }}>
                        <table className="spec-table">
                          <thead>
                            <tr>
                              <th>子峰 #</th>
                              <th>中心 t_R (min)</th>
                              <th>峰高幅值</th>
                              <th>宽度 σ</th>
                              <th>拖尾 τ</th>
                              <th>子峰面积</th>
                              <th>相对占比 %</th>
                            </tr>
                          </thead>
                          <tbody>
                            {currentRun.deconvolutions[
                              selectedPeak.peakId
                            ].components.map((comp) => (
                              <tr key={comp.componentIndex}>
                                <td>
                                  <span
                                    className="spec-badge"
                                    style={{
                                      background: `${SUBPEAK_COLORS[(comp.componentIndex - 1) % SUBPEAK_COLORS.length]}20`,
                                      color:
                                        SUBPEAK_COLORS[
                                          (comp.componentIndex - 1) %
                                            SUBPEAK_COLORS.length
                                        ],
                                    }}
                                  >
                                    组分 {comp.componentIndex}
                                  </span>
                                </td>
                                <td>{comp.center.toFixed(4)}</td>
                                <td>{comp.amplitude.toFixed(2)}</td>
                                <td>{comp.sigma.toFixed(4)}</td>
                                <td>{comp.tau !== undefined ? comp.tau.toFixed(4) : "—"}</td>
                                <td>{comp.area.toFixed(2)}</td>
                                <td>
                                  <strong>{comp.relativeSharePct.toFixed(2)}%</strong>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <p style={{ margin: "10px 0 0", fontSize: "12.2px", color: "var(--graphite)" }}>
                      点击上方表格任意共洗脱或肩峰并点击「执行重叠峰解卷积」，即可通过二阶导数初值与阻尼 Levenberg-Marquardt 拟合拆分各子峰面积与占比。
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Subpage 6: CALIBRATION */}
          {currentSubpage === "calibration" && (
            <div className="spec-stack">
              <div className="spec-card">
                <div className="spec-card-header">
                  <div>
                    <h2 className="spec-card-title">
                      <Icon name="chart" size={17} />
                      <span>外标法与内标法标准曲线建模工作台 (R² / LOD / LOQ)</span>
                    </h2>
                    <p className="spec-card-subtitle">
                      支持普通最小二乘与 1/x、1/x² 加权回归，自动计算检出限 LOD = 3.3σ/S 与定量限 LOQ = 10σ/S
                    </p>
                  </div>
                  <div className="spec-btn-row">
                    <button
                      type="button"
                      className="spec-btn spec-btn-soft"
                      onClick={() => {
                        setCalibrations(getPhotoreactionCalibrationModels("photoreaction-2025"));
                        setSelectedCalibrationIdx(0);
                        setNotice({ text: "已加载 2025 二苯甲酮光还原 6 点核验外标曲线组。" });
                      }}
                    >
                      2025 光还原 6 点预设
                    </button>
                    <button
                      type="button"
                      className="spec-btn"
                      onClick={() => {
                        setCalibrations(getPhotoreactionCalibrationModels("photoreaction-2024"));
                        setSelectedCalibrationIdx(0);
                        setNotice({ text: "已加载 2024 二苯甲酮光还原 5 点核验外标曲线组。" });
                      }}
                    >
                      2024 光还原 5 点预设
                    </button>
                    <button
                      type="button"
                      className="spec-btn"
                      onClick={() => {
                        setCalibrations(getHmfOxidationCalibrationModels());
                        setSelectedCalibrationIdx(0);
                        setNotice({ text: "已加载 HMF → DFF 选择性氧化标准曲线组。" });
                      }}
                    >
                      HMF → DFF 氧化预设
                    </button>
                    {loadedHplcBatch && (
                      <button
                        type="button"
                        className="spec-btn"
                        onClick={() => {
                          const converted = convertHplcBatchToSpectrumPayload(
                            loadedHplcBatch,
                            effectiveProjectId,
                          );
                          if (converted.calibrations.length > 0) {
                            setCalibrations(converted.calibrations);
                            setSelectedCalibrationIdx(0);
                            setNotice({
                              text: `已从 HPLC 批次「${loadedHplcBatch.name}」导入 ${converted.calibrations.length} 条标准曲线。`,
                            });
                          }
                        }}
                      >
                        从已存 HPLC 批次导入
                      </button>
                    )}
                  </div>
                </div>

                <div className="spec-table-wrap">
                  <table className="spec-table">
                    <thead>
                      <tr>
                        <th>待测物</th>
                        <th>定量模式</th>
                        <th>目标 t_R (min)</th>
                        <th>回归方程</th>
                        <th>R²</th>
                        <th>LOD</th>
                        <th>LOQ</th>
                        <th>分子量</th>
                        <th>化学计量</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calibrations.map((cal, idx) => (
                        <tr
                          key={`${cal.analyteName}-${idx}`}
                          data-selected={idx === selectedCalibrationIdx}
                          onClick={() => setSelectedCalibrationIdx(idx)}
                          style={{ cursor: "pointer" }}
                        >
                          <td>
                            <strong>{cal.analyteName}</strong>
                          </td>
                          <td>
                            <span className="spec-badge spec-badge-blue">
                              {cal.mode === "internal_standard"
                                ? `内标 (${cal.internalStandardName ?? "IS"})`
                                : "外标法"}
                            </span>
                          </td>
                          <td>
                            {cal.retentionTimeTargetMin.toFixed(3)} ±{" "}
                            {cal.toleranceMin.toFixed(2)}
                          </td>
                          <td>
                            y = {cal.slope.toFixed(2)}x{" "}
                            {cal.intercept >= 0 ? "+" : "-"}{" "}
                            {Math.abs(cal.intercept).toFixed(2)}
                          </td>
                          <td>{cal.rSquared.toFixed(5)}</td>
                          <td>
                            {cal.lodMgMl?.toFixed(4) ?? "—"} {cal.unit}
                          </td>
                          <td>
                            {cal.loqMgMl?.toFixed(4) ?? "—"} {cal.unit}
                          </td>
                          <td>{cal.molecularWeight ?? "—"}</td>
                          <td>{cal.stoichiometricCoeff ?? 1}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="spec-two-col">
                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">
                      标准曲线拟合图 ·{" "}
                      {calibrations[selectedCalibrationIdx]?.analyteName ?? "未选择"}
                    </h3>
                  </div>
                  {calibrations[selectedCalibrationIdx] && (
                    <CalibrationFitSvg model={calibrations[selectedCalibrationIdx]} />
                  )}
                </div>

                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">新建 / 更新标准曲线模型</h3>
                    <button
                      type="button"
                      className="spec-btn spec-btn-primary"
                      onClick={handleFitAndSaveCalibration}
                    >
                      <Icon name="check" size={13} />
                      <span>拟合并保存曲线</span>
                    </button>
                  </div>

                  <div className="spec-form-grid">
                    <label className="spec-field">
                      <span>待测物名称</span>
                      <input
                        className="spec-input"
                        value={calDraftName}
                        onChange={(e) => setCalDraftName(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>校准模式</span>
                      <select
                        className="spec-select"
                        value={calDraftMode}
                        onChange={(e) =>
                          setCalDraftMode(
                            e.target.value as "external_standard" | "internal_standard",
                          )
                        }
                      >
                        <option value="external_standard">外标法 (External Standard)</option>
                        <option value="internal_standard">内标法 (Internal Standard)</option>
                      </select>
                    </label>
                    {calDraftMode === "internal_standard" && (
                      <label className="spec-field">
                        <span>内标物名称</span>
                        <input
                          className="spec-input"
                          value={calDraftIsName}
                          onChange={(e) => setCalDraftIsName(e.target.value)}
                        />
                      </label>
                    )}
                    <label className="spec-field">
                      <span>回归加权权重</span>
                      <select
                        className="spec-select"
                        value={calDraftWeighting}
                        onChange={(e) =>
                          setCalDraftWeighting(e.target.value as CalibrationWeighting)
                        }
                      >
                        <option value="ordinary">等权最小二乘 (1)</option>
                        <option value="1/x">1/x 加权回归</option>
                        <option value="1/x2">1/x² 加权回归</option>
                      </select>
                    </label>
                    <label className="spec-field">
                      <span>目标保留时间 (min)</span>
                      <input
                        type="number"
                        step={0.01}
                        className="spec-input"
                        value={calDraftRt}
                        onChange={(e) => setCalDraftRt(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>匹配时间容差 (±min)</span>
                      <input
                        type="number"
                        step={0.01}
                        className="spec-input"
                        value={calDraftTol}
                        onChange={(e) => setCalDraftTol(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>浓度单位</span>
                      <select
                        className="spec-select"
                        value={calDraftUnit}
                        onChange={(e) =>
                          setCalDraftUnit(e.target.value as "mg/mL" | "mmol/L")
                        }
                      >
                        <option value="mg/mL">mg/mL</option>
                        <option value="mmol/L">mmol/L</option>
                      </select>
                    </label>
                    <label className="spec-field">
                      <span>分子量 MW (g/mol)</span>
                      <input
                        type="number"
                        step={0.01}
                        className="spec-input"
                        value={calDraftMw}
                        onChange={(e) => setCalDraftMw(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>产物/底物化学计量比</span>
                      <input
                        type="number"
                        step={0.5}
                        className="spec-input"
                        value={calDraftStoich}
                        onChange={(e) => setCalDraftStoich(e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ marginTop: "10px" }}>
                    <div
                      className="spec-btn-row"
                      style={{ justifyContent: "space-between", marginBottom: "6px" }}
                    >
                      <span className="spec-kpi-label">
                        标准梯度点 ({calDraftUnit} vs{" "}
                        {calDraftMode === "internal_standard" ? "Area/Area_IS" : "峰面积"})
                      </span>
                      <button
                        type="button"
                        className="spec-btn"
                        onClick={() =>
                          setCalDraftPoints((prev) => [
                            ...prev,
                            { concentration: "", response: "" },
                          ])
                        }
                      >
                        + 添加标准点
                      </button>
                    </div>
                    {calDraftPoints.map((pt, idx) => (
                      <div
                        key={idx}
                        className="spec-btn-row"
                        style={{ marginBottom: "5px" }}
                      >
                        <input
                          className="spec-input"
                          style={{ flex: 1 }}
                          placeholder="浓度"
                          value={pt.concentration}
                          onChange={(e) =>
                            setCalDraftPoints((prev) =>
                              prev.map((row, rIdx) =>
                                rIdx === idx
                                  ? { ...row, concentration: e.target.value }
                                  : row,
                              ),
                            )
                          }
                        />
                        <input
                          className="spec-input"
                          style={{ flex: 1 }}
                          placeholder="响应面积 / 内标比"
                          value={pt.response}
                          onChange={(e) =>
                            setCalDraftPoints((prev) =>
                              prev.map((row, rIdx) =>
                                rIdx === idx ? { ...row, response: e.target.value } : row,
                              ),
                            )
                          }
                        />
                        {calDraftPoints.length > 3 && (
                          <button
                            type="button"
                            className="spec-btn"
                            onClick={() =>
                              setCalDraftPoints((prev) =>
                                prev.filter((_, rIdx) => rIdx !== idx),
                              )
                            }
                          >
                            删除
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Subpage 7: BATCH ANALYSIS & UNIFIED PROJECT STORE SYNC */}
          {currentSubpage === "batch-analysis" && (
            <div className="spec-stack">
              <div className="spec-card">
                <div className="spec-card-header">
                  <div>
                    <h2 className="spec-card-title">
                      <Icon name="document" size={17} />
                      <span>多样品批量定量、平行样 RSD% 质控与离群检测</span>
                    </h2>
                    <p className="spec-card-subtitle">
                      结构化输出转化率、产率、选择性、平行组 RSD% 与 Z-score/Grubbs 离群标记，直接供 Optimization 贝叶斯优化读取
                    </p>
                  </div>
                  <div className="spec-btn-row">
                    <select
                      aria-label="批量定量数据来源"
                      className="spec-select"
                      value={batchSourceMode}
                      onChange={(e) =>
                        setBatchSourceMode(e.target.value as "pipeline" | "hplc-batch")
                      }
                    >
                      <option value="pipeline">来源: 当前 OpenReadout / MOCCA2 流水线</option>
                      {loadedHplcBatch && (
                        <option value="hplc-batch">
                          来源: 已保存 HPLC 批次 ({loadedHplcBatch.name})
                        </option>
                      )}
                    </select>
                    <button
                      type="button"
                      className="spec-btn spec-btn-primary"
                      disabled={syncing || !activePayload}
                      onClick={() => void handlePushToUnifiedStore()}
                    >
                      <Icon name="spark" size={14} />
                      <span>同步至项目统一数据层 (Optimization 直读)</span>
                    </button>
                  </div>
                </div>

                {batchSourceMode === "pipeline" && (
                  <div className="spec-form-grid">
                    <label className="spec-field">
                      <span>批次标题</span>
                      <input
                        className="spec-input"
                        value={batchTitle}
                        onChange={(e) => setBatchTitle(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>初始底物量 (mmol)</span>
                      <input
                        type="number"
                        step={0.05}
                        className="spec-input"
                        value={reactionContext.initialSubstrateMmol ?? ""}
                        onChange={(e) =>
                          setReactionContext((prev) => ({
                            ...prev,
                            initialSubstrateMmol:
                              Number(e.target.value) > 0 ? Number(e.target.value) : undefined,
                          }))
                        }
                      />
                    </label>
                    <label className="spec-field">
                      <span>反应液总体积 (mL)</span>
                      <input
                        type="number"
                        step={0.5}
                        className="spec-input"
                        value={reactionContext.reactionVolumeMl ?? ""}
                        onChange={(e) =>
                          setReactionContext((prev) => ({
                            ...prev,
                            reactionVolumeMl:
                              Number(e.target.value) > 0 ? Number(e.target.value) : undefined,
                          }))
                        }
                      />
                    </label>
                    <label className="spec-field">
                      <span>进样前稀释倍数 (×)</span>
                      <input
                        type="number"
                        step={1}
                        className="spec-input"
                        value={reactionContext.dilutionFactor ?? 1}
                        onChange={(e) =>
                          setReactionContext((prev) => ({
                            ...prev,
                            dilutionFactor: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                      />
                    </label>
                    <label className="spec-field">
                      <span>离群检测 |Z-score| 阈值</span>
                      <input
                        type="number"
                        step={0.1}
                        className="spec-input"
                        value={outlierZThreshold}
                        onChange={(e) =>
                          setOutlierZThreshold(Math.max(1.1, Number(e.target.value) || 2.0))
                        }
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="spec-card">
                <div className="spec-card-header">
                  <h3 className="spec-card-title">
                    样品定量结果与实验条件绑定表 ({activePayload?.samples.length ?? 0})
                  </h3>
                  <span className="spec-badge spec-badge-green">
                    最优产率样品: {activePayload?.batchSummary.bestSampleId ?? "—"}{" "}
                    {activePayload?.batchSummary.bestYieldPct !== undefined
                      ? `(${activePayload.batchSummary.bestYieldPct.toFixed(2)}%)`
                      : ""}
                  </span>
                </div>

                <div className="spec-table-wrap">
                  <table className="spec-table">
                    <thead>
                      <tr>
                        <th>样品 ID</th>
                        <th>厂商格式</th>
                        <th>平行样分组</th>
                        <th>关联实验条件 (k=v)</th>
                        <th>转化率 %</th>
                        <th>主产物产率 %</th>
                        <th>选择性 %</th>
                        <th>色谱纯度 %</th>
                        <th>物料平衡 %</th>
                        <th>Z-Score</th>
                        <th>质控状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(activePayload?.samples ?? []).map((s, idx) => (
                        <tr key={`${s.sampleId}-${idx}`}>
                          <td>
                            <strong>{s.sampleId}</strong>
                          </td>
                          <td>{s.vendorFormat}</td>
                          <td>
                            {batchSourceMode === "pipeline" ? (
                              <input
                                aria-label={`${s.sampleId} 平行样分组`}
                                className="spec-input"
                                style={{ width: "110px", height: "27px" }}
                                value={files[idx]?.replicateGroup ?? s.replicateGroup ?? ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setFiles((prev) =>
                                    prev.map((f, fIdx) =>
                                      fIdx === idx ? { ...f, replicateGroup: val } : f,
                                    ),
                                  );
                                }}
                              />
                            ) : (
                              s.replicateGroup ?? "—"
                            )}
                          </td>
                          <td>
                            {batchSourceMode === "pipeline" ? (
                              <input
                                aria-label={`${s.sampleId} 实验条件`}
                                className="spec-input"
                                style={{ width: "220px", height: "27px" }}
                                defaultValue={formatConditionsInline(s.conditionValues)}
                                placeholder="temperature_C=80, time_min=120"
                                onBlur={(e) => {
                                  const parsedConds = parseConditionsInline(e.target.value);
                                  setFiles((prev) =>
                                    prev.map((f, fIdx) =>
                                      fIdx === idx
                                        ? { ...f, conditionValues: parsedConds }
                                        : f,
                                    ),
                                  );
                                }}
                              />
                            ) : (
                              formatConditionsInline(s.conditionValues) || "—"
                            )}
                          </td>
                          <td>{s.metrics.conversionPct?.toFixed(2) ?? "—"}</td>
                          <td>
                            <strong>{s.metrics.yieldPct?.toFixed(2) ?? "—"}</strong>
                          </td>
                          <td>{s.metrics.selectivityPct?.toFixed(2) ?? "—"}</td>
                          <td>{s.metrics.purityPct?.toFixed(2) ?? "—"}</td>
                          <td>{s.metrics.massBalancePct?.toFixed(1) ?? "—"}</td>
                          <td>{s.outlierZScore?.toFixed(2) ?? "—"}</td>
                          <td>
                            {s.isOutlier ? (
                              <span className="spec-badge spec-badge-danger">
                                离群值 Outlier
                              </span>
                            ) : s.qcWarnings.length > 0 ? (
                              <span
                                className="spec-badge spec-badge-warn"
                                title={s.qcWarnings.join("\n")}
                              >
                                需复核 ({s.qcWarnings.length})
                              </span>
                            ) : (
                              <span className="spec-badge spec-badge-green">正常</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {pipelineOutput && pipelineOutput.replicateSummaries.length > 0 && (
                <div className="spec-card">
                  <div className="spec-card-header">
                    <h3 className="spec-card-title">平行样重复组精密度汇总 (RSD%)</h3>
                  </div>
                  <div className="spec-table-wrap">
                    <table className="spec-table">
                      <thead>
                        <tr>
                          <th>平行组名称</th>
                          <th>平行次数 n</th>
                          <th>包含样品</th>
                          <th>平均产率 (%)</th>
                          <th>标准差 SD (%)</th>
                          <th>相对标准偏差 RSD (%)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pipelineOutput.replicateSummaries.map((g) => (
                          <tr key={g.groupName}>
                            <td>
                              <strong>{g.groupName}</strong>
                            </td>
                            <td>{g.n}</td>
                            <td>{g.sampleIds.join(", ")}</td>
                            <td>{g.meanYieldPct?.toFixed(2) ?? "—"}</td>
                            <td>{g.sdYieldPct?.toFixed(2) ?? "—"}</td>
                            <td>
                              <span
                                className={`spec-badge ${(g.rsdYieldPct ?? 0) <= 5 ? "spec-badge-green" : "spec-badge-warn"}`}
                              >
                                {g.rsdYieldPct !== undefined
                                  ? `${g.rsdYieldPct.toFixed(2)}%`
                                  : "—"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Subpage 8: REPORTS & EXPORTS */}
          {currentSubpage === "reports" && activePayload && (
            <div className="spec-stack">
              <div className="spec-card">
                <div className="spec-card-header">
                  <div>
                    <h2 className="spec-card-title">
                      <Icon name="note" size={17} />
                      <span>结构化谱图与色谱分析报告导出与数据溯源</span>
                    </h2>
                    <p className="spec-card-subtitle">
                      Result ID: {activePayload.spectrumResultId} · 项目: {activePayload.projectId} · 创建时间:{" "}
                      {new Date(activePayload.createdAt).toLocaleString("zh-CN")}
                    </p>
                  </div>
                  <div className="spec-btn-row">
                    <button
                      type="button"
                      className="spec-btn spec-btn-primary"
                      onClick={() => {
                        downloadTextBlob(
                          `${activePayload.spectrumResultId}-report.md`,
                          activeReportMarkdown,
                          "text/markdown;charset=utf-8",
                        );
                        setNotice({ text: "已导出 Markdown 分析报告。" });
                      }}
                    >
                      导出 Markdown (.md)
                    </button>
                    <button
                      type="button"
                      className="spec-btn"
                      onClick={() => {
                        const csvRows = [
                          "sample_id,vendor_format,replicate_group,conversion_pct,yield_pct,selectivity_pct,purity_pct,mass_balance_pct,z_score,is_outlier",
                          ...activePayload.samples.map((s) =>
                            [
                              s.sampleId,
                              s.vendorFormat,
                              s.replicateGroup ?? "",
                              s.metrics.conversionPct ?? "",
                              s.metrics.yieldPct ?? "",
                              s.metrics.selectivityPct ?? "",
                              s.metrics.purityPct ?? "",
                              s.metrics.massBalancePct ?? "",
                              s.outlierZScore ?? "",
                              s.isOutlier ? "true" : "false",
                            ].join(","),
                          ),
                        ].join("\n");
                        downloadTextBlob(
                          `${activePayload.spectrumResultId}-quantification.csv`,
                          csvRows,
                          "text/csv;charset=utf-8",
                        );
                        setNotice({ text: "已导出定量汇总 CSV 表格。" });
                      }}
                    >
                      导出 CSV (.csv)
                    </button>
                    <button
                      type="button"
                      className="spec-btn"
                      onClick={() => {
                        const tsvRows = [
                          "SampleID\tVendorFormat\tGroup\tConversion(%)\tYield(%)\tSelectivity(%)\tPurity(%)\tMassBalance(%)\tOutlier",
                          ...activePayload.samples.map((s) =>
                            [
                              s.sampleId,
                              s.vendorFormat,
                              s.replicateGroup ?? "",
                              s.metrics.conversionPct ?? "",
                              s.metrics.yieldPct ?? "",
                              s.metrics.selectivityPct ?? "",
                              s.metrics.purityPct ?? "",
                              s.metrics.massBalancePct ?? "",
                              s.isOutlier ? "Outlier" : "OK",
                            ].join("\t"),
                          ),
                        ].join("\n");
                        downloadTextBlob(
                          `${activePayload.spectrumResultId}-workbook.xls`,
                          tsvRows,
                          "application/vnd.ms-excel;charset=utf-8",
                        );
                        setNotice({ text: "已导出 Excel 兼容工作表文件。" });
                      }}
                    >
                      导出 Excel (.xls)
                    </button>
                    {loadedHplcBatch && effectiveHplcApi && (
                      <button
                        type="button"
                        className="spec-btn spec-btn-soft"
                        onClick={() => {
                          void effectiveHplcApi
                            .export([loadedHplcBatch.id], "xlsx")
                            .then((savedPath) => {
                              if (savedPath) {
                                setNotice({ text: `已导出原生多表头 HPLC Excel 至 ${savedPath}` });
                              }
                            });
                        }}
                      >
                        导出原生 HPLC 多表头 (.xlsx)
                      </button>
                    )}
                    <button
                      type="button"
                      className="spec-btn spec-btn-soft"
                      onClick={() => {
                        downloadTextBlob(
                          `${activePayload.spectrumResultId}.payload.json`,
                          JSON.stringify(activePayload, null, 2),
                          "application/json;charset=utf-8",
                        );
                        setNotice({ text: "已导出结构化 SpectrumQuantPayload JSON。" });
                      }}
                    >
                      导出 JSON (.json)
                    </button>
                  </div>
                </div>

                <pre className="spec-code-preview" style={{ maxHeight: "520px" }}>
                  {activeReportMarkdown}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ============================================================================
// Pure SVG Scientific Visualizations (Zero External Charting Dependency)
// ============================================================================

function ChromatogramTraceSvg({
  run,
  selectedPeakId,
  onSelectPeak,
}: {
  run: NonNullable<ReturnType<typeof runUnifiedSpectrumPipeline>["processedRuns"][number]>;
  selectedPeakId?: string;
  onSelectPeak: (peakId: string) => void;
}) {
  const width = 880;
  const height = 270;
  const padL = 58;
  const padR = 22;
  const padT = 26;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const times = run.parsed.timeMin;
  const raw = run.parsed.rawIntensity;
  const base = run.baseline;
  const corr = run.correctedIntensity;

  const tMin = times[0] ?? 0;
  const tMax = Math.max(tMin + 1e-3, times.at(-1) ?? 1);
  let yMin = 0;
  let yMax = 1;
  for (let i = 0; i < raw.length; i++) {
    yMin = Math.min(yMin, raw[i], base[i], corr[i]);
    yMax = Math.max(yMax, raw[i], base[i], corr[i]);
  }
  const ySpan = Math.max(1e-6, (yMax - yMin) * 1.12);

  const sx = (t: number) => padL + ((t - tMin) / (tMax - tMin)) * plotW;
  const sy = (y: number) => padT + plotH - ((y - yMin) / ySpan) * plotH;

  // Decimate display polyline cleanly if > 600 points
  const step = Math.max(1, Math.floor(times.length / 500));
  const buildPath = (ys: readonly number[]) => {
    const parts: string[] = [];
    for (let i = 0; i < times.length; i += step) {
      parts.push(`${i === 0 ? "M" : "L"}${sx(times[i]).toFixed(1)},${sy(ys[i]).toFixed(1)}`);
    }
    const last = times.length - 1;
    if (last % step !== 0) {
      parts.push(`L${sx(times[last]).toFixed(1)},${sy(ys[last]).toFixed(1)}`);
    }
    return parts.join(" ");
  };

  return (
    <div className="spec-svg-frame">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="MOCCA2 色谱图与基线校正对比">
        {/* Axes */}
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="currentColor" strokeOpacity={0.22} />
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke="currentColor"
          strokeOpacity={0.22}
        />

        {/* Shaded Integrated Peak Regions */}
        {run.peaks.map((pk, pIdx) => {
          const isSelected = pk.peakId === selectedPeakId;
          const pts: string[] = [`M${sx(pk.startMin).toFixed(1)},${sy(0).toFixed(1)}`];
          for (let i = 0; i < times.length; i++) {
            if (times[i] >= pk.startMin && times[i] <= pk.endMin) {
              pts.push(`L${sx(times[i]).toFixed(1)},${sy(corr[i]).toFixed(1)}`);
            }
          }
          pts.push(`L${sx(pk.endMin).toFixed(1)},${sy(0).toFixed(1)} Z`);
          const color = SUBPEAK_COLORS[pIdx % SUBPEAK_COLORS.length];
          return (
            <path
              key={pk.peakId}
              d={pts.join(" ")}
              fill={color}
              fillOpacity={isSelected ? 0.28 : 0.13}
              stroke={isSelected ? color : "none"}
              strokeWidth={1.2}
              style={{ cursor: "pointer" }}
              onClick={() => onSelectPeak(pk.peakId)}
            />
          );
        })}

        {/* Raw Trace */}
        <path d={buildPath(raw)} fill="none" stroke="#94a3b8" strokeWidth={1.2} opacity={0.75} />
        {/* Estimated Baseline */}
        <path
          d={buildPath(base)}
          fill="none"
          stroke="#d97706"
          strokeWidth={1.4}
          strokeDasharray="5 3"
        />
        {/* Baseline-Corrected Trace */}
        <path d={buildPath(corr)} fill="none" stroke="#1769e0" strokeWidth={1.85} />

        {/* Peak Apex Callouts & DAD Purity Badges */}
        {run.peaks.map((pk) => {
          const cx = sx(pk.retentionTimeMin);
          const cy = Math.max(padT + 14, sy(pk.heightAboveBaseline) - 6);
          const impure = pk.peakPurityPure === false;
          return (
            <g
              key={`label-${pk.peakId}`}
              style={{ cursor: "pointer" }}
              onClick={() => onSelectPeak(pk.peakId)}
            >
              <circle
                cx={cx}
                cy={sy(pk.heightAboveBaseline)}
                r={3.2}
                fill={impure ? "#d97706" : "#1769e0"}
              />
              <text
                x={cx}
                y={cy}
                textAnchor="middle"
                fontSize={10.5}
                fontWeight={620}
                fill={impure ? "#b45309" : "currentColor"}
              >
                {pk.compoundName ? `${pk.compoundName} ` : ""}
                {pk.retentionTimeMin.toFixed(2)}m
                {pk.peakPurityIndex !== undefined
                  ? ` [${impure ? "共洗脱 " : ""}${pk.peakPurityIndex.toFixed(3)}]`
                  : ""}
              </text>
            </g>
          );
        })}

        {/* X Ticks */}
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => {
          const tVal = tMin + f * (tMax - tMin);
          const x = sx(tVal);
          return (
            <text
              key={f}
              x={x}
              y={height - 10}
              textAnchor="middle"
              fontSize={10.5}
              fill="currentColor"
              opacity={0.72}
            >
              {tVal.toFixed(2)} {run.parsed.xUnit}
            </text>
          );
        })}

        {/* Legend */}
        <g transform={`translate(${padL + 10}, 14)`} fontSize={10.5}>
          <line x1={0} y1={0} x2={16} y2={0} stroke="#94a3b8" strokeWidth={1.5} />
          <text x={20} y={3.5} fill="currentColor" opacity={0.8}>
            原始信号
          </text>
          <line
            x1={78}
            y1={0}
            x2={94}
            y2={0}
            stroke="#d97706"
            strokeWidth={1.5}
            strokeDasharray="4 2"
          />
          <text x={98} y={3.5} fill="currentColor" opacity={0.8}>
            估计基线
          </text>
          <line x1={156} y1={0} x2={172} y2={0} stroke="#1769e0" strokeWidth={2} />
          <text x={176} y={3.5} fill="currentColor" opacity={0.8}>
            校正信号 ({run.parsed.yUnit})
          </text>
        </g>
      </svg>
    </div>
  );
}

function DadContourHeatmapSvg({
  run,
}: {
  run: NonNullable<ReturnType<typeof runUnifiedSpectrumPipeline>["processedRuns"][number]>;
}) {
  const dad = run.parsed.dad2d!;
  const width = 460;
  const height = 220;
  const padL = 46;
  const padR = 14;
  const padT = 14;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const nTime = run.parsed.timeMin.length;
  const nWl = dad.wavelengthsNm.length;
  const colStep = Math.max(1, Math.floor(nTime / 84));
  const sampledIndices: number[] = [];
  for (let i = 0; i < nTime; i += colStep) sampledIndices.push(i);

  let maxAbs = 1e-6;
  for (const idx of sampledIndices) {
    for (let w = 0; w < nWl; w++) {
      if (dad.absorbanceMatrix[idx][w] > maxAbs) maxAbs = dad.absorbanceMatrix[idx][w];
    }
  }

  const cellW = plotW / Math.max(1, sampledIndices.length);
  const cellH = plotH / Math.max(1, nWl);

  const heatColor = (norm: number): string => {
    const v = Math.max(0, Math.min(1, Math.sqrt(norm)));
    if (v < 0.35) {
      const t = v / 0.35;
      return `rgb(${Math.round(240 - t * 180)}, ${Math.round(247 - t * 90)}, 255)`;
    }
    if (v < 0.72) {
      const t = (v - 0.35) / 0.37;
      return `rgb(${Math.round(60 - t * 35)}, ${Math.round(157 - t * 55)}, ${Math.round(255 - t * 35)})`;
    }
    const t = (v - 0.72) / 0.28;
    return `rgb(${Math.round(25 + t * 205)}, ${Math.round(102 - t * 30)}, ${Math.round(220 - t * 170)})`;
  };

  const tMin = run.parsed.timeMin[0] ?? 0;
  const tMax = Math.max(tMin + 1e-3, run.parsed.timeMin.at(-1) ?? 1);

  return (
    <div className="spec-svg-frame">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="2D DAD 吸收光谱热图">
        {sampledIndices.map((tIdx, cIdx) =>
          dad.wavelengthsNm.map((wl, wIdx) => {
            const val = dad.absorbanceMatrix[tIdx][wIdx] / maxAbs;
            return (
              <rect
                key={`${tIdx}-${wl}`}
                x={padL + cIdx * cellW}
                y={padT + (nWl - 1 - wIdx) * cellH}
                width={cellW + 0.6}
                height={cellH + 0.6}
                fill={heatColor(val)}
              />
            );
          }),
        )}

        {dad.wavelengthsNm
          .filter((_, idx) => idx % 2 === 0)
          .map((wl) => {
            const wIdx = dad.wavelengthsNm.indexOf(wl);
            const y = padT + (nWl - 1 - wIdx + 0.5) * cellH;
            return (
              <text
                key={wl}
                x={padL - 5}
                y={y + 3}
                textAnchor="end"
                fontSize={9.5}
                fill="currentColor"
                opacity={0.75}
              >
                {wl}nm
              </text>
            );
          })}

        {[0, 0.5, 1].map((f) => {
          const t = tMin + f * (tMax - tMin);
          return (
            <text
              key={f}
              x={padL + f * plotW}
              y={height - 9}
              textAnchor="middle"
              fontSize={9.8}
              fill="currentColor"
              opacity={0.75}
            >
              {t.toFixed(1)} min
            </text>
          );
        })}
      </svg>
    </div>
  );
}

function DadPuritySpectraSvg({
  comparison,
}: {
  comparison: NonNullable<
    ReturnType<typeof runUnifiedSpectrumPipeline>["processedRuns"][number]["dadComparisons"][string]
  >;
}) {
  const width = 460;
  const height = 195;
  const padL = 40;
  const padR = 16;
  const padT = 22;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const wls = comparison.wavelengthsNm;
  const wlMin = wls[0] ?? 200;
  const wlMax = Math.max(wlMin + 1, wls.at(-1) ?? 350);

  const sx = (wl: number) => padL + ((wl - wlMin) / (wlMax - wlMin)) * plotW;
  const sy = (v: number) => padT + plotH - Math.max(0, Math.min(1, v)) * plotH;

  const toPath = (ys: readonly number[]) =>
    wls
      .map((w, i) => `${i === 0 ? "M" : "L"}${sx(w).toFixed(1)},${sy(ys[i] ?? 0).toFixed(1)}`)
      .join(" ");

  return (
    <div className="spec-svg-frame">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="DAD 上坡峰顶下坡归一化紫外光谱对比">
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="currentColor" strokeOpacity={0.22} />
        <path d={toPath(comparison.upslopeNormalized)} fill="none" stroke="#2563eb" strokeWidth={1.8} />
        <path d={toPath(comparison.apexNormalized)} fill="none" stroke="#059669" strokeWidth={1.8} />
        <path
          d={toPath(comparison.downslopeNormalized)}
          fill="none"
          stroke="#dc2626"
          strokeWidth={1.8}
          strokeDasharray="4 2.5"
        />

        {wls
          .filter((_, idx) => idx % 2 === 0)
          .map((w) => (
            <text
              key={w}
              x={sx(w)}
              y={height - 9}
              textAnchor="middle"
              fontSize={9.5}
              fill="currentColor"
              opacity={0.75}
            >
              {w} nm
            </text>
          ))}

        <text x={padL + 6} y={14} fontSize={10.2} fontWeight={620} fill="currentColor">
          蓝: 上坡 · 绿: 峰顶 · 红虚线: 下坡 | 余弦峰纯度 = {comparison.purityIndex.toFixed(4)} (
          {comparison.isPure ? "纯峰" : "共洗脱不纯"})
        </text>
      </svg>
    </div>
  );
}

function DeconvolutionZoomSvg({
  result,
}: {
  result: NonNullable<
    ReturnType<typeof runUnifiedSpectrumPipeline>["processedRuns"][number]["deconvolutions"][string]
  >;
}) {
  const width = 500;
  const height = 205;
  const padL = 44;
  const padR = 16;
  const padT = 22;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xs = result.timeGrid;
  const xMin = xs[0] ?? result.windowStartMin;
  const xMax = Math.max(xMin + 1e-4, xs.at(-1) ?? result.windowEndMin);
  const yMax = Math.max(1e-6, ...result.observedProfile, ...result.fittedEnvelope) * 1.1;

  const sx = (t: number) => padL + ((t - xMin) / (xMax - xMin)) * plotW;
  const sy = (y: number) => padT + plotH - (Math.max(0, y) / yMax) * plotH;

  const linePath = (ys: readonly number[]) =>
    xs.map((t, i) => `${i === 0 ? "M" : "L"}${sx(t).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join(" ");

  return (
    <div className="spec-svg-frame">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="重叠峰解卷积子峰拟合图">
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="currentColor" strokeOpacity={0.22} />

        {result.componentProfiles.map((compYs, idx) => {
          const color = SUBPEAK_COLORS[idx % SUBPEAK_COLORS.length];
          const areaPath = `${linePath(compYs)} L${sx(xMax).toFixed(1)},${sy(0).toFixed(1)} L${sx(xMin).toFixed(1)},${sy(0).toFixed(1)} Z`;
          return (
            <g key={idx}>
              <path d={areaPath} fill={color} fillOpacity={0.2} />
              <path d={linePath(compYs)} fill="none" stroke={color} strokeWidth={1.6} strokeDasharray="4 2" />
            </g>
          );
        })}

        <path d={linePath(result.observedProfile)} fill="none" stroke="#64748b" strokeWidth={1.5} />
        <path d={linePath(result.fittedEnvelope)} fill="none" stroke="#0f56c0" strokeWidth={2} />

        <text x={padL + 6} y={14} fontSize={10.2} fontWeight={630} fill="currentColor">
          模型: {result.model.toUpperCase()} · 拟合 R² = {result.rSquared.toFixed(5)} · RMSE ={" "}
          {result.rmse.toFixed(2)}
        </text>
        {[0, 0.5, 1].map((f) => {
          const t = xMin + f * (xMax - xMin);
          return (
            <text
              key={f}
              x={sx(t)}
              y={height - 8}
              textAnchor="middle"
              fontSize={9.8}
              fill="currentColor"
              opacity={0.75}
            >
              {t.toFixed(3)} min
            </text>
          );
        })}
      </svg>
    </div>
  );
}

function CalibrationFitSvg({ model }: { model: CalibrationModelRecord }) {
  const width = 480;
  const height = 225;
  const padL = 54;
  const padR = 18;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const pts = model.points;
  const xMax = Math.max(0.1, ...pts.map((p) => p.concentration)) * 1.08;
  const yMax =
    Math.max(
      1,
      ...pts.map((p) => p.response),
      model.slope * xMax + model.intercept,
    ) * 1.1;

  const sx = (x: number) => padL + (x / xMax) * plotW;
  const sy = (y: number) => padT + plotH - (Math.max(0, y) / yMax) * plotH;

  return (
    <div className="spec-svg-frame">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="标准曲线线性回归拟合图">
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="currentColor" strokeOpacity={0.22} />
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="currentColor" strokeOpacity={0.22} />

        {/* Fitted Line */}
        <line
          x1={sx(0)}
          y1={sy(model.intercept)}
          x2={sx(xMax)}
          y2={sy(model.slope * xMax + model.intercept)}
          stroke="#1769e0"
          strokeWidth={2}
        />

        {/* Calibration Standard Points */}
        {pts.map((pt, idx) => (
          <circle
            key={idx}
            cx={sx(pt.concentration)}
            cy={sy(pt.response)}
            r={4.2}
            fill="#059669"
            stroke="#fff"
            strokeWidth={1.2}
          />
        ))}

        <text x={padL + 8} y={16} fontSize={10.5} fontWeight={630} fill="currentColor">
          {model.analyteName}: y = {model.slope.toFixed(2)}x {model.intercept >= 0 ? "+" : "-"}{" "}
          {Math.abs(model.intercept).toFixed(2)} · R² = {model.rSquared.toFixed(5)} · LOD ={" "}
          {model.lodMgMl?.toFixed(4) ?? "—"} {model.unit}
        </text>

        {[0, 0.5, 1].map((f) => {
          const xVal = f * xMax;
          return (
            <text
              key={f}
              x={sx(xVal)}
              y={height - 10}
              textAnchor="middle"
              fontSize={9.8}
              fill="currentColor"
              opacity={0.75}
            >
              {xVal.toFixed(3)} {model.unit}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

export default SpectrumUnifiedWorkspace;
