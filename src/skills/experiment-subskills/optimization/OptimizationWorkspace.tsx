import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  normalizeProjectId,
  useUnifiedProjectData,
} from "../../../core/data/unifiedDataClient";
import {
  ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
  consumeLiteratureBenchmarkHandoff,
  type LiteratureBenchmarkHandoffPayload,
} from "../../../shared/literature/sotaBenchmarkDiagnosis";
import {
  applyCampaignHumanReview,
  createBenzophenonePhotoreductionBenchmarkCampaign,
  createSuzukiMiyauraBenchmarkCampaign,
  ingestDesignPlanToCampaign,
  ingestSpectrumPayloadToCampaign,
} from "../../../shared/unified-skills/optimization-engine";
import type {
  AcquisitionFunctionID,
  DesignPlanPayload,
  FactorVariableKind,
  KernelKind,
  OptimizationCampaignPayload,
  OptimizationConstraint,
  OptimizationEngineID,
  OptimizationEngineRuntimeStatus,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationRecommendation,
  OptimizationVariable,
  SpectrumQuantPayload,
} from "../../../shared/unified-skills/types";
import {
  persistCampaignToProjectStore,
  probeAvailableOptimizationEngines,
  runCampaignViaPreferredRuntime,
} from "./executor";
import { factorBounds } from "./factorBounds";
import {
  LiteratureSotaOverlayCard,
  mapCampaignObservationsToMeasuredPoints,
} from "./LiteratureSotaOverlayCard";
import "./optimization.css";

export interface OptimizationWorkspaceProps {
  projectId?: string;
  experimentId?: string;
  campaignId?: string;
  initialCampaign?: OptimizationCampaignPayload;
  designs?: DesignPlanPayload[];
  spectrumResults?: SpectrumQuantPayload[];
  campaigns?: OptimizationCampaignPayload[];
  onSaveCampaign?: (campaign: OptimizationCampaignPayload) => void;
  onCampaignSaved?: (campaign: OptimizationCampaignPayload) => void;
  onNavigateToSkill?: (skillId: string, subpageId?: string) => void;
  embedded?: boolean;
}

const ENGINE_OPTIONS: ReadonlyArray<{ id: OptimizationEngineID; label: string }> = [
  { id: "builtin-gp", label: "Built-in ARD-GP (内置确定性引擎)" },
  { id: "edboplus", label: "EDBO+ Adapter (Doyle 描述符隔离引擎)" },
  { id: "atlas", label: "Atlas Adapter (Matter Lab 混合核隔离引擎)" },
];

const KERNEL_OPTIONS: ReadonlyArray<{ id: KernelKind; label: string }> = [
  { id: "matern52", label: "Matérn 5/2 (化学响应面标准)" },
  { id: "matern32", label: "Matérn 3/2 (陡峭相变容错)" },
  { id: "rbf", label: "RBF / Squared Exponential (平滑曲面)" },
];

const ACQUISITION_OPTIONS: ReadonlyArray<{
  id: AcquisitionFunctionID;
  label: string;
  hint: string;
}> = [
  { id: "qehvi", label: "Batch q-EHVI (多目标帕累托超体积期望改进)", hint: "真正多目标帕累托前沿扩展" },
  { id: "ei", label: "Expected Improvement (EI · 期望改进)", hint: "单目标/加权组合快速收敛" },
  { id: "ts", label: "Thompson Sampling (TS · 后验协方差并行采样)", hint: "多孔板并行批次天然多样性" },
  { id: "ucb", label: "Upper Confidence Bound (UCB · μ + 1.96σ)", hint: "显式平衡均值利用与探索" },
  { id: "active_learning", label: "Active Learning (全局不确定度消减 max Σσ)", hint: "首轮后快速摸清未知空间" },
];

function interpolateHeatmapColor(norm01: number, mode: "mean" | "std"): string {
  const t = Math.max(0, Math.min(1, Number.isFinite(norm01) ? norm01 : 0));
  if (mode === "std") {
    // Soft ice blue -> amber/coral for epistemic uncertainty
    const r = Math.round(230 + (222 - 230) * t);
    const g = Math.round(240 + (112 - 240) * t);
    const b = Math.round(255 + (68 - 255) * t);
    return `rgb(${r}, ${g}, ${b})`;
  }
  // Cool light blue -> vivid royal blue -> emerald green for high predicted response
  if (t < 0.5) {
    const u = t * 2;
    const r = Math.round(234 + (62 - 234) * u);
    const g = Math.round(243 + (136 - 243) * u);
    const b = Math.round(255 + (232 - 255) * u);
    return `rgb(${r}, ${g}, ${b})`;
  }
  const u = (t - 0.5) * 2;
  const r = Math.round(62 + (29 - 62) * u);
  const g = Math.round(136 + (162 - 136) * u);
  const b = Math.round(232 + (116 - 232) * u);
  return `rgb(${r}, ${g}, ${b})`;
}

function createBlankCampaign(projectId: string, experimentId?: string): OptimizationCampaignPayload {
  return createSuzukiMiyauraBenchmarkCampaign(projectId, experimentId);
}

export const OptimizationWorkspace: React.FC<OptimizationWorkspaceProps> = ({
  projectId: propProjectId,
  experimentId,
  campaignId: propCampaignId,
  initialCampaign,
  designs: propDesigns,
  spectrumResults: propSpectrumResults,
  campaigns: propCampaigns,
  onSaveCampaign,
  onCampaignSaved,
  onNavigateToSkill,
  embedded = false,
}) => {
  const safeProjectId = normalizeProjectId(propProjectId);
  const unified = useUnifiedProjectData(safeProjectId);

  const availableDesigns = useMemo(() => {
    const base = propDesigns && propDesigns.length > 0 ? propDesigns : unified.snapshot.designs;
    if (!experimentId) return base;
    const filtered = base.filter((d) => d.experimentId === experimentId);
    return filtered.length > 0 ? filtered : base;
  }, [propDesigns, unified.snapshot.designs, experimentId]);

  const availableSpectra = useMemo(() => {
    const base =
      propSpectrumResults && propSpectrumResults.length > 0
        ? propSpectrumResults
        : unified.snapshot.spectrumResults;
    if (!experimentId) return base;
    const filtered = base.filter((s) => s.experimentId === experimentId);
    return filtered.length > 0 ? filtered : base;
  }, [propSpectrumResults, unified.snapshot.spectrumResults, experimentId]);

  const storedCampaigns = useMemo(() => {
    return propCampaigns && propCampaigns.length > 0 ? propCampaigns : unified.snapshot.campaigns;
  }, [propCampaigns, unified.snapshot.campaigns]);

  const [campaign, setCampaign] = useState<OptimizationCampaignPayload>(() => {
    if (initialCampaign) return initialCampaign;
    if (propCampaignId) {
      const hit = storedCampaigns.find((c) => c.campaignId === propCampaignId);
      if (hit) return hit;
    }
    if (experimentId) {
      const expHit = storedCampaigns.find((c) => c.experimentId === experimentId);
      if (expHit) return expHit;
    }
    return storedCampaigns.at(-1) ?? createBlankCampaign(safeProjectId, experimentId);
  });

  const [engineStatuses, setEngineStatuses] = useState<OptimizationEngineRuntimeStatus[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    tone: "info" | "success" | "warning";
  } | null>(null);

  // Visualization selectors
  const [paretoAxisX, setParetoAxisX] = useState<string>("");
  const [paretoAxisY, setParetoAxisY] = useState<string>("");
  const [surfaceFactorX, setSurfaceFactorX] = useState<string>("");
  const [surfaceFactorY, setSurfaceFactorY] = useState<string>("");
  const [surfaceMode, setSurfaceMode] = useState<"mean" | "std">("mean");
  const [hoverCell, setHoverCell] = useState<{
    x: string | number;
    y: string | number;
    mean: number;
    std: number;
  } | null>(null);

  // Inline Variable / Objective / Constraint builders
  const [showAddVar, setShowAddVar] = useState(false);
  const [newVarKey, setNewVarKey] = useState("");
  const [newVarLabel, setNewVarLabel] = useState("");
  const [newVarKind, setNewVarKind] = useState<FactorVariableKind>("continuous");
  const [newVarUnit, setNewVarUnit] = useState("");
  const [newVarMin, setNewVarMin] = useState("20");
  const [newVarMax, setNewVarMax] = useState("100");
  const [newVarStep, setNewVarStep] = useState("5");
  const [boundsError, setBoundsError] = useState("");
  const [newVarCats, setNewVarCats] = useState("MeCN, DMF, THF");

  const [showAddObj, setShowAddObj] = useState(false);
  const [newObjMetric, setNewObjMetric] = useState("conversionPct");
  const [newObjLabel, setNewObjLabel] = useState("底物转化率 (Conversion)");
  const [newObjDir, setNewObjDir] = useState<"maximize" | "minimize">("maximize");
  const [newObjWeight, setNewObjWeight] = useState("0.6");
  const [newObjUnit, setNewObjUnit] = useState("%");

  const [showAddConstraint, setShowAddConstraint] = useState(false);
  const [newConstKind, setNewConstKind] =
    useState<OptimizationConstraint["kind"]>("bound_sum");
  const [newConstLabel, setNewConstLabel] = useState("总浓度或试剂上限约束");
  const [newConstExpr, setNewConstExpr] = useState("");

  // Inline Tell (Round k+1 lab measurement input)
  const [tellInputs, setTellInputs] = useState<Record<string, string>>({});
  const [tellOutputs, setTellOutputs] = useState<Record<string, string>>({});
  const [tellFeasible, setTellFeasible] = useState(true);
  const [tellInfeasibleReason, setTellInfeasibleReason] = useState("");
  const [tellSampleId, setTellSampleId] = useState("");

  // Human Review state
  const [selectedRanks, setSelectedRanks] = useState<number[]>([1, 2, 3, 4]);
  const [reviewerName, setReviewerName] = useState("实验研究员");
  const [reviewNote, setReviewNote] = useState("");

  // On-demand Literature SOTA Benchmark Handoff (strict anti-clutter: null unless handoff received)
  const [sotaHandoff, setSotaHandoff] =
    useState<LiteratureBenchmarkHandoffPayload | null>(() => {
      const initial = consumeLiteratureBenchmarkHandoff();
      return initial && Array.isArray(initial.sotaPoints) && initial.sotaPoints.length > 0
        ? initial
        : null;
    });

  useEffect(() => {
    const pending = consumeLiteratureBenchmarkHandoff();
    if (pending && Array.isArray(pending.sotaPoints) && pending.sotaPoints.length > 0) {
      setSotaHandoff(pending);
    }
    if (typeof window === "undefined") return;
    const handleLiteratureBenchmarkHandoff = (event: Event) => {
      const detail = (
        event as CustomEvent<LiteratureBenchmarkHandoffPayload | undefined>
      ).detail;
      const consumed = consumeLiteratureBenchmarkHandoff() ?? detail;
      if (consumed && Array.isArray(consumed.sotaPoints) && consumed.sotaPoints.length > 0) {
        setSotaHandoff(consumed);
      }
    };
    window.addEventListener(
      ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
      handleLiteratureBenchmarkHandoff,
    );
    return () => {
      window.removeEventListener(
        ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
        handleLiteratureBenchmarkHandoff,
      );
    };
  }, []);

  const measuredPointsForSota = useMemo(
    () => mapCampaignObservationsToMeasuredPoints(campaign),
    [campaign.observations, campaign.variables, campaign.objectives],
  );

  useEffect(() => {
    let mounted = true;
    void probeAvailableOptimizationEngines().then((list) => {
      if (mounted) setEngineStatuses(list);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Sync default stored campaign when project switches and current campaign belongs to a different project
  useEffect(() => {
    if (initialCampaign) {
      setCampaign(initialCampaign);
      return;
    }
    if (campaign.projectId !== safeProjectId) {
      const candidate =
        (experimentId
          ? storedCampaigns.find((c) => c.experimentId === experimentId)
          : undefined) ??
        storedCampaigns.at(-1) ??
        createBlankCampaign(safeProjectId, experimentId);
      setCampaign(candidate);
    }
  }, [safeProjectId, experimentId, initialCampaign, storedCampaigns, campaign.projectId]);

  // Keep Tell form keys & selectedRanks aligned with active campaign
  useEffect(() => {
    const firstRec = campaign.recommendations[0];
    const nextTellIn: Record<string, string> = {};
    for (const v of campaign.variables) {
      const defVal =
        firstRec?.inputs[v.key] ??
        (v.kind === "categorical" ? (v.categories?.[0] ?? "") : (v.min ?? 0));
      nextTellIn[v.key] = String(defVal);
    }
    setTellInputs(nextTellIn);

    const nextTellOut: Record<string, string> = {};
    for (const o of campaign.objectives) {
      const pred = firstRec?.predictedMeans[o.metric];
      nextTellOut[o.metric] = pred !== undefined ? String(Number(pred.toFixed(1))) : "75.0";
    }
    setTellOutputs(nextTellOut);

    setSelectedRanks(
      campaign.humanReview.selectedRanks ?? campaign.recommendations.map((r) => r.rank),
    );
    if (campaign.objectives[0] && !campaign.objectives.some((o) => o.metric === paretoAxisX)) {
      setParetoAxisX(campaign.objectives[0].metric);
    }
    if (campaign.objectives.length >= 2 && !campaign.objectives.some((o) => o.metric === paretoAxisY)) {
      setParetoAxisY(campaign.objectives[1]!.metric);
    } else if (campaign.objectives.length === 1) {
      setParetoAxisY(campaign.objectives[0]!.metric);
    }
    if (campaign.interactionSurface) {
      setSurfaceFactorX(campaign.interactionSurface.factorX);
      setSurfaceFactorY(campaign.interactionSurface.factorY);
    }
  }, [campaign.campaignId, campaign.variables.length, campaign.objectives.length]);

  const notifyAndPersist = useCallback(
    async (nextCampaign: OptimizationCampaignPayload, message?: string) => {
      const stamped: OptimizationCampaignPayload = {
        ...nextCampaign,
        projectId: safeProjectId,
        ...(experimentId && !nextCampaign.experimentId ? { experimentId } : {}),
      };
      setCampaign(stamped);
      await persistCampaignToProjectStore(safeProjectId, stamped);
      onSaveCampaign?.(stamped);
      onCampaignSaved?.(stamped);
      if (message) {
        setStatusMessage({ text: message, tone: "success" });
      }
    },
    [safeProjectId, experimentId, onSaveCampaign, onCampaignSaved],
  );

  const handleRecalculate = useCallback(
    async (overrides?: Partial<OptimizationCampaignPayload> & { factorX?: string; factorY?: string }) => {
      setBusy(true);
      try {
        const next = await runCampaignViaPreferredRuntime({
          ...campaign,
          ...overrides,
          projectId: safeProjectId,
          ...(experimentId ? { experimentId } : {}),
          interactionFactorX: overrides?.factorX ?? (surfaceFactorX || undefined),
          interactionFactorY: overrides?.factorY ?? (surfaceFactorY || undefined),
          humanReview: overrides?.humanReview ?? { status: "pending" },
        });
        await notifyAndPersist(
          next,
          `已完成 GP 建模与 ${next.acquisition.toUpperCase()} 寻优：生成 ${next.recommendations.length} 组下一轮推荐条件（HV = ${next.hypervolume.toFixed(2)}）。`,
        );
      } catch (err) {
        setStatusMessage({
          text: err instanceof Error ? err.message : String(err),
          tone: "warning",
        });
      } finally {
        setBusy(false);
      }
    },
    [campaign, safeProjectId, experimentId, surfaceFactorX, surfaceFactorY, notifyAndPersist],
  );

  const handleImportFromDesign = useCallback(async () => {
    const targetDesign = availableDesigns.at(-1);
    if (!targetDesign) {
      setStatusMessage({
        text: "当前项目尚无已保存的 Design 首轮实验矩阵。请先在 Design 生成并保存首轮设计，或载入合成基准验证。",
        tone: "warning",
      });
      return;
    }
    setBusy(true);
    try {
      const { campaign: ingested } = ingestDesignPlanToCampaign(targetDesign, {
        ...campaign,
        projectId: safeProjectId,
        experimentId: experimentId ?? targetDesign.experimentId,
      });
      const calculated = await runCampaignViaPreferredRuntime(ingested);
      await notifyAndPersist(
        calculated,
        `已从 Design「${targetDesign.title}」导入 ${calculated.variables.length} 个实验因子与 ${targetDesign.rows.length} 组样品矩阵映射。`,
      );
    } catch (err) {
      setStatusMessage({
        text: err instanceof Error ? err.message : String(err),
        tone: "warning",
      });
    } finally {
      setBusy(false);
    }
  }, [availableDesigns, campaign, safeProjectId, experimentId, notifyAndPersist]);

  const handleImportFromSpectrum = useCallback(async () => {
    const targetSpectrum = availableSpectra.at(-1);
    if (!targetSpectrum) {
      setStatusMessage({
        text: "当前项目尚无已保存的 Spectrum (HPLC) 定量结果。请先在 Spectrum 推送批量定量数据，或手动录入实测 (Tell)。",
        tone: "warning",
      });
      return;
    }
    setBusy(true);
    try {
      const matchedDesign =
        (targetSpectrum.experimentId
          ? availableDesigns.find((d) => d.experimentId === targetSpectrum.experimentId)
          : undefined) ?? availableDesigns.at(-1);
      const ingested = ingestSpectrumPayloadToCampaign(targetSpectrum, {
        campaign,
        design: matchedDesign,
      });
      const calculated =
        ingested.campaign.variables.length > 0
          ? await runCampaignViaPreferredRuntime(ingested.campaign)
          : ingested.campaign;
      await notifyAndPersist(
        calculated,
        `已从 Spectrum「${targetSpectrum.title}」关联导入 ${ingested.importedObservations.length} 组定量结果并更新帕累托前沿！`,
      );
    } catch (err) {
      setStatusMessage({
        text: err instanceof Error ? err.message : String(err),
        tone: "warning",
      });
    } finally {
      setBusy(false);
    }
  }, [availableSpectra, availableDesigns, campaign, notifyAndPersist]);

  const handleLoadBenchmark = useCallback(
    async (kind: "suzuki" | "benzophenone") => {
      setBusy(true);
      try {
        const base =
          kind === "suzuki"
            ? createSuzukiMiyauraBenchmarkCampaign(safeProjectId, experimentId, campaign.engine)
            : createBenzophenonePhotoreductionBenchmarkCampaign(
                safeProjectId,
                experimentId,
                campaign.engine,
              );
        const calculated = await runCampaignViaPreferredRuntime(base);
        await notifyAndPersist(
          calculated,
          `已载入明确标记的合成基准数据集：${calculated.title}`,
        );
      } finally {
        setBusy(false);
      }
    },
    [safeProjectId, experimentId, campaign.engine, notifyAndPersist],
  );

  const handleCreateNewBlankCampaign = useCallback(async () => {
    const now = new Date().toISOString();
    const freshDraft: OptimizationCampaignPayload = {
      campaignId: `camp-${Date.now().toString(36)}`,
      projectId: safeProjectId,
      ...(experimentId ? { experimentId } : {}),
      title: `新贝叶斯优化轮次 #${storedCampaigns.length + 1}`,
      engine: campaign.engine,
      kernel: "matern52",
      acquisition: "qehvi",
      batchSize: 4,
      seed: 20260601,
      variables: [
        { key: "temperatureC", label: "反应温度", kind: "continuous", unit: "°C", min: 40, max: 120, step: 5 },
        { key: "durationMin", label: "反应时间", kind: "continuous", unit: "min", min: 30, max: 240, step: 15 },
        { key: "solvent", label: "溶剂体系", kind: "categorical", categories: ["MeCN", "DMF", "THF"] },
      ],
      objectives: [
        { metric: "yieldPct", label: "产率 (Yield)", direction: "maximize", weight: 1.0, unit: "%", referenceThreshold: 0 },
        { metric: "selectivityPct", label: "选择性 (Selectivity)", direction: "maximize", weight: 0.8, unit: "%", referenceThreshold: 0 },
      ],
      constraints: [],
      observations: [],
      paretoObservationIds: [],
      hypervolume: 0,
      modelDiagnostics: {
        trainedObservationCount: 0,
        effectiveLengthscales: {},
        leaveOneOutR2: {},
        noiseVariance: 0.01,
        engineExecutionMode: "typescript-gp",
        engineNote: "冷启动空间填充初始化",
      },
      recommendations: [],
      humanReview: { status: "pending" },
      createdAt: now,
      updatedAt: now,
      warnings: [],
    };
    const calculated = await runCampaignViaPreferredRuntime(freshDraft);
    await notifyAndPersist(calculated, `已创建并初始化空白优化轮次「${calculated.title}」。`);
  }, [safeProjectId, experimentId, campaign.engine, storedCampaigns.length, notifyAndPersist]);

  const handlePrefillTellFromRec = (rec: OptimizationRecommendation) => {
    const nextIn: Record<string, string> = {};
    for (const v of campaign.variables) {
      nextIn[v.key] = String(rec.inputs[v.key] ?? "");
    }
    setTellInputs(nextIn);
    const nextOut: Record<string, string> = {};
    for (const o of campaign.objectives) {
      const val = rec.predictedMeans[o.metric];
      nextOut[o.metric] = val !== undefined ? String(Number(val.toFixed(1))) : "";
    }
    setTellOutputs(nextOut);
    setTellSampleId(`EXP-R${maxRound + 1}-${String(rec.rank).padStart(2, "0")}`);
    setTellFeasible(true);
    setStatusMessage({
      text: `已将推荐候选 #${rec.rank} (${rec.candidateId}) 填入下方「Tell 录入实测结果」表单。`,
      tone: "info",
    });
  };

  const maxRound = useMemo(
    () => campaign.observations.reduce((mx, o) => Math.max(mx, o.roundNumber), 0),
    [campaign.observations],
  );

  const handleSubmitTellObservation = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsedInputs: Record<string, number | string> = {};
    for (const v of campaign.variables) {
      const raw = tellInputs[v.key] ?? "";
      if (v.kind === "categorical") {
        parsedInputs[v.key] = raw || (v.categories?.[0] ?? "");
      } else {
        const num = Number(raw);
        parsedInputs[v.key] = Number.isFinite(num) ? num : (v.min ?? 0);
      }
    }

    const parsedOutputs: Record<string, number> = {};
    for (const o of campaign.objectives) {
      const num = Number(tellOutputs[o.metric]);
      parsedOutputs[o.metric] = tellFeasible ? (Number.isFinite(num) ? num : 0) : 0;
    }

    const nextRoundNum = Math.max(1, maxRound + 1);
    const newObs: OptimizationObservation = {
      observationId: `obs-manual-${Date.now().toString(36)}`,
      sampleId:
        tellSampleId.trim() ||
        `EXP-R${nextRoundNum}-${String(campaign.observations.length + 1).padStart(2, "0")}`,
      roundNumber: nextRoundNum,
      inputs: parsedInputs,
      outputs: parsedOutputs,
      feasible: tellFeasible,
      ...(!tellFeasible && tellInfeasibleReason.trim()
        ? { infeasibilityReason: tellInfeasibleReason.trim() }
        : !tellFeasible
          ? { infeasibilityReason: "实验现象异常/不可行条件" }
          : {}),
      source: "manual",
      recordedAt: new Date().toISOString(),
    };

    await handleRecalculate({
      observations: [...campaign.observations, newObs],
      humanReview: { status: "pending" },
    });
    setTellSampleId("");
    setTellInfeasibleReason("");
  };

  const handleHumanReviewAction = async (decision: "approved" | "rejected") => {
    setBusy(true);
    try {
      if (decision === "approved") {
        const reviewed = applyCampaignHumanReview(campaign, {
          status: "approved",
          selectedRanks,
          reviewer: reviewerName.trim() || "实验负责人",
          note: reviewNote.trim() || undefined,
        });
        await notifyAndPersist(
          reviewed,
          `已批准 ${selectedRanks.length} 组下一轮推荐实验条件并归档至统一项目库！`,
        );
      } else {
        const rejectedDraft = applyCampaignHumanReview(campaign, {
          status: "rejected",
          reviewer: reviewerName.trim() || "实验负责人",
          note: reviewNote.trim() || "驳回并切换随机种子重算",
          recalculateOnReject: true,
        });
        const recalculated = await runCampaignViaPreferredRuntime(rejectedDraft);
        await notifyAndPersist(
          recalculated,
          `已驳回原推荐并切换探索种子 (seed=${recalculated.seed}) 重新生成 ${recalculated.recommendations.length} 组候选条件。`,
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddVariable = async () => {
    const key = newVarKey.trim() || `var_${campaign.variables.length + 1}`;
    const label = newVarLabel.trim() || key;
    if (campaign.variables.some((v) => v.key === key)) {
      setStatusMessage({ text: `变量标识符 ${key} 已存在。`, tone: "warning" });
      return;
    }
    let bounds:ReturnType<typeof factorBounds>|undefined;
    if (newVarKind !== "categorical") {
      try {
        bounds = factorBounds(newVarMin, newVarMax, newVarStep, newVarKind === "discrete");
      } catch (error) {
        setBoundsError(error instanceof Error ? error.message : "请检查上下界和步长。");
        return;
      }
    }
    const categories = [...new Set(newVarCats.split(/[,，;；]/).map(value=>value.trim()).filter(Boolean))];
    if(newVarKind==="categorical"&&!categories.length){
      setBoundsError("请至少填写一个候选类别。");
      return;
    }
    setBoundsError("");
    const nextVar: OptimizationVariable =
      newVarKind === "categorical"
        ? {
            key,
            label,
            kind: "categorical",
            categories,
          }
        : {
            key,
            label,
            kind: newVarKind,
            ...(newVarUnit.trim() ? { unit: newVarUnit.trim() } : {}),
            ...bounds,
          };

    setShowAddVar(false);
    setNewVarKey("");
    setNewVarLabel("");
    await handleRecalculate({
      variables: [...campaign.variables, nextVar],
    });
  };

  const handleAddObjective = async () => {
    const metric = newObjMetric.trim() || `metric_${campaign.objectives.length + 1}`;
    if (campaign.objectives.some((o) => o.metric === metric)) {
      setStatusMessage({ text: `优化指标 ${metric} 已存在。`, tone: "warning" });
      return;
    }
    const nextObj: OptimizationObjective = {
      metric,
      label: newObjLabel.trim() || metric,
      direction: newObjDir,
      weight: Math.max(0.05, Number(newObjWeight) || 1),
      ...(newObjUnit.trim() ? { unit: newObjUnit.trim() } : {}),
    };
    setShowAddObj(false);
    await handleRecalculate({
      objectives: [...campaign.objectives, nextObj],
      acquisition: "qehvi",
    });
  };

  const handleAddConstraint = async () => {
    if (!newConstExpr.trim() && newConstKind !== "unknown_feasibility") {
      setStatusMessage({ text: "请输入约束表达式（例如 dipeaEquiv + hoacEquiv <= 14）。", tone: "warning" });
      return;
    }
    const nextConst: OptimizationConstraint = {
      id: `cst-${Date.now().toString(36)}`,
      label: newConstLabel.trim() || newConstExpr.trim() || "可行域约束",
      kind: newConstKind,
      expression:
        newConstExpr.trim() || "P(feasible | x) learned via Probit GP Classifier",
    };
    setShowAddConstraint(false);
    setNewConstExpr("");
    await handleRecalculate({
      constraints: [...campaign.constraints, nextConst],
    });
  };

  const handleExportCsv = () => {
    const varKeys = campaign.variables.map((v) => v.key);
    const objKeys = campaign.objectives.map((o) => o.metric);
    const headers = [
      "rank",
      "candidateId",
      ...varKeys,
      ...objKeys.flatMap((m) => [`${m}_predMean`, `${m}_predStd`]),
      "feasibilityProbability",
      "acquisitionValue",
      "expectedImprovement",
      "explorationRatio",
      "reviewStatus",
    ];
    const rows = campaign.recommendations.map((rec) => [
      rec.rank,
      rec.candidateId,
      ...varKeys.map((k) => rec.inputs[k] ?? ""),
      ...objKeys.flatMap<string | number>((m) => campaign.modelDiagnostics.trainedObservationCount
        ? [rec.predictedMeans[m] ?? "", rec.predictedStds[m] ?? ""] : ["",""]),
      rec.feasibilityProbability,
      rec.acquisitionValue,
      rec.expectedImprovement,
      rec.explorationRatio,
      campaign.humanReview.status,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    if (typeof window !== "undefined" && typeof Blob !== "undefined") {
      const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${campaign.campaignId}-recommendations.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const activeEngineStatus = engineStatuses.find((s) => s.engine === campaign.engine);
  const isSyntheticBenchmark =
    campaign.title.includes("合成基准") ||
    campaign.warnings.some((w) => w.includes("合成基准"));
  const paretoSet = useMemo(
    () => new Set(campaign.paretoObservationIds),
    [campaign.paretoObservationIds],
  );

  // Pareto Front SVG Plot Geometry
  const xObj =
    campaign.objectives.find((o) => o.metric === paretoAxisX) ?? campaign.objectives[0];
  const yObj =
    campaign.objectives.find((o) => o.metric === paretoAxisY) ??
    campaign.objectives[1] ??
    campaign.objectives[0];

  const paretoPlotData = useMemo(() => {
    if (!xObj || !yObj) return null;
    const isSingleObj = xObj.metric === yObj.metric;
    const obsPoints = campaign.observations.map((obs, idx) => {
      const xv = isSingleObj ? idx + 1 : (obs.outputs[xObj.metric] ?? 0);
      const yv = obs.outputs[yObj.metric] ?? 0;
      return {
        id: obs.observationId,
        label: obs.sampleId || `#${idx + 1}`,
        x: xv,
        y: yv,
        feasible: obs.feasible,
        isPareto: paretoSet.has(obs.observationId),
      };
    });
    const recPoints = campaign.recommendations.map((rec) => {
      const xv = isSingleObj
        ? campaign.observations.length + rec.rank
        : (rec.predictedMeans[xObj.metric] ?? 0);
      const yv = rec.predictedMeans[yObj.metric] ?? 0;
      const xs = isSingleObj ? 0 : (rec.predictedStds[xObj.metric] ?? 0);
      const ys = rec.predictedStds[yObj.metric] ?? 0;
      return {
        rank: rec.rank,
        x: xv,
        y: yv,
        xStd: xs,
        yStd: ys,
      };
    });

    const allX = [
      ...obsPoints.filter((p) => p.feasible).map((p) => p.x),
      ...recPoints.flatMap((r) => [r.x - r.xStd, r.x + r.xStd]),
    ];
    const allY = [
      ...obsPoints.filter((p) => p.feasible).map((p) => p.y),
      ...recPoints.flatMap((r) => [r.y - r.yStd, r.y + r.yStd]),
    ];
    const minX = allX.length ? Math.min(...allX) : 0;
    const maxX = allX.length ? Math.max(...allX) : 100;
    const minY = allY.length ? Math.min(...allY) : 0;
    const maxY = allY.length ? Math.max(...allY) : 100;
    const padX = Math.max(1, (maxX - minX) * 0.12);
    const padY = Math.max(1, (maxY - minY) * 0.14);

    return {
      isSingleObj,
      obsPoints,
      recPoints,
      loX: minX - padX,
      hiX: maxX + padX,
      loY: minY - padY,
      hiY: maxY + padY,
    };
  }, [campaign.observations, campaign.recommendations, xObj, yObj, paretoSet]);

  return (
    <div className="opt-workspace" data-embedded={embedded ? "true" : "false"}>
      {/* 1. Campaign Manager & Upstream Data Import Bar */}
      <header className="opt-top-bar">
        <div className="opt-title-group">
          <select
            aria-label="切换优化轮次"
            className="opt-campaign-select"
            value={campaign.campaignId}
            onChange={(e) => {
              const found = storedCampaigns.find((c) => c.campaignId === e.target.value);
              if (found) setCampaign(found);
            }}
          >
            {!storedCampaigns.some((c) => c.campaignId === campaign.campaignId) && (
              <option value={campaign.campaignId}>{campaign.title}</option>
            )}
            {storedCampaigns.map((item) => (
              <option key={item.campaignId} value={item.campaignId}>
                {item.title} ({item.observations.length} 观测 · HV {item.hypervolume.toFixed(1)})
              </option>
            ))}
          </select>
          <input
            aria-label="优化任务标题"
            className="opt-input"
            style={{ minWidth: 210 }}
            value={campaign.title}
            onChange={(e) => setCampaign({ ...campaign, title: e.target.value })}
          />
          <button
            type="button"
            className="opt-btn opt-btn-xs"
            disabled={busy}
            onClick={() => void handleCreateNewBlankCampaign()}
          >
            ＋ 新建空白轮次
          </button>
        </div>

        <div className="opt-import-actions">
          <button
            type="button"
            className="opt-btn opt-btn-soft"
            disabled={busy}
            onClick={() => void handleImportFromDesign()}
            title="从项目统一数据存储一键读取 Design 首轮实验因子与样品矩阵"
          >
            导入实验矩阵 ({availableDesigns.length})
          </button>
          <button
            type="button"
            className="opt-btn opt-btn-soft"
            disabled={busy}
            onClick={() => void handleImportFromSpectrum()}
            title="从项目统一数据存储一键关联 Spectrum / HPLC 批量定量产率与选择性"
          >
            导入定量结果 ({availableSpectra.length})
          </button>
          <details className="focus-details opt-examples">
            <summary>示例数据</summary>
          <button
            type="button"
            className="opt-btn"
            disabled={busy}
            onClick={() => void handleLoadBenchmark("suzuki")}
          >
            合成基准: Suzuki (EDBO+)
          </button>
          <button
            type="button"
            className="opt-btn"
            disabled={busy}
            onClick={() => void handleLoadBenchmark("benzophenone")}
          >
            合成基准: 光还原 (q-EHVI)
          </button>
          </details>
          {onNavigateToSkill && (
            <button
              type="button"
              className="opt-btn opt-btn-xs"
              onClick={() => onNavigateToSkill("separate", "separate")}
            >
              分离纯化
            </button>
          )}
        </div>
      </header>

      {isSyntheticBenchmark && (
        <div className="opt-banner" data-tone="warning" role="status">
          <span>
            <strong>当前使用合成示例。</strong> 请导入实验矩阵和定量结果后再分析实际课题。
          </span>
        </div>
      )}

      {statusMessage && (
        <div
          className="opt-banner"
          data-tone={statusMessage.tone === "info" ? undefined : statusMessage.tone}
          role="status"
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            className="opt-btn opt-btn-xs"
            onClick={() => setStatusMessage(null)}
          >
            关闭
          </button>
        </div>
      )}

      {sotaHandoff !== null && (
        <LiteratureSotaOverlayCard
          topicTitle={sotaHandoff.topicQuery || campaign.title}
          sotaPoints={sotaHandoff.sotaPoints}
          measuredPoints={measuredPointsForSota}
          onDismiss={() => setSotaHandoff(null)}
        />
      )}

      {/* 2. Engine & Acquisition Configurator */}
      <section className="opt-card">
        <div className="opt-card-header">
          <h3 className="opt-card-title">第 {maxRound + 1} 轮 · 推荐 {campaign.batchSize} 组</h3>
          <button type="button" className="opt-btn opt-btn-primary" disabled={busy}
            onClick={() => void handleRecalculate()}>
            {busy ? "正在计算…" : "运行贝叶斯优化"}
          </button>
        </div>
        <details className="focus-details opt-config">
          <summary>模型与采集参数 · {ENGINE_OPTIONS.find((engine) => engine.id === campaign.engine)?.label}</summary>
          <div className="opt-runtime-badges">
            <span
              className="opt-badge"
              data-tone={
                campaign.modelDiagnostics.engineExecutionMode === "isolated-python-package"
                  ? "green"
                  : campaign.modelDiagnostics.engineExecutionMode === "isolated-python-scipy-torch"
                    ? "blue"
                    : undefined
              }
            >
              当前执行模式: {campaign.modelDiagnostics.engineExecutionMode}
            </span>
            {activeEngineStatus && (
              <span className="opt-badge" title={activeEngineStatus.detail}>
                {activeEngineStatus.license}
                {activeEngineStatus.packageVersion ? ` · ${activeEngineStatus.packageVersion}` : ""}
              </span>
            )}
          </div>

        <div className="opt-config-grid">
          <label className="opt-field">
            <span className="opt-field-label">优化引擎 (Engine)</span>
            <select
              className="opt-select"
              value={campaign.engine}
              disabled={busy}
              onChange={(e) =>
                void handleRecalculate({ engine: e.target.value as OptimizationEngineID })
              }
            >
              {ENGINE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="opt-field">
            <span className="opt-field-label">协方差核函数 (GP Kernel)</span>
            <select
              className="opt-select"
              value={campaign.kernel}
              disabled={busy}
              onChange={(e) =>
                void handleRecalculate({ kernel: e.target.value as KernelKind })
              }
            >
              {KERNEL_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="opt-field">
            <span className="opt-field-label">采集函数 (Acquisition)</span>
            <select
              className="opt-select"
              value={campaign.acquisition}
              disabled={busy}
              onChange={(e) =>
                void handleRecalculate({
                  acquisition: e.target.value as AcquisitionFunctionID,
                })
              }
            >
              {ACQUISITION_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="opt-field">
            <span className="opt-field-label">并行推荐批大小 (Batch q)</span>
            <input
              type="number"
              className="opt-input"
              min={1}
              max={16}
              value={campaign.batchSize}
              disabled={busy}
              onChange={(e) =>
                setCampaign({
                  ...campaign,
                  batchSize: Math.max(1, Math.min(16, Number(e.target.value) || 1)),
                })
              }
            />
          </label>

          <label className="opt-field">
            <span className="opt-field-label">随机种子 (Seed)</span>
            <input
              type="number"
              className="opt-input"
              value={campaign.seed ?? 20260601}
              disabled={busy}
              onChange={(e) =>
                setCampaign({
                  ...campaign,
                  seed: Math.trunc(Number(e.target.value) || 20260601),
                })
              }
            />
          </label>

        </div>
        </details>

        {/* KPI Overview Row */}
        <div className="opt-kpi-row">
          <div className="opt-kpi-box">
            <span className="opt-kpi-label">已测实验总观测 / 有效建模点</span>
            <span className="opt-kpi-val">
              {campaign.observations.length} / {campaign.modelDiagnostics.trainedObservationCount}
            </span>
            <span className="opt-kpi-hint">
              含不可行点 {campaign.observations.filter((o) => !o.feasible).length} 组 (Probit 分类)
            </span>
          </div>
          <div className="opt-kpi-box">
            <span className="opt-kpi-label">帕累托非支配前沿 (Pareto Front)</span>
            <span className="opt-kpi-val">{campaign.paretoObservationIds.length} 点</span>
            <span className="opt-kpi-hint">多目标无偏权衡最优集合</span>
          </div>
          <div className="opt-kpi-box">
            <span className="opt-kpi-label">支配超体积 (Hypervolume)</span>
            <span className="opt-kpi-val">{campaign.hypervolume.toFixed(2)}</span>
            <span className="opt-kpi-hint">相对参考阈值精确积分体积</span>
          </div>
          <div className="opt-kpi-box">
            <span className="opt-kpi-label">主目标留一交叉验证 (LOO-R²)</span>
            <span className="opt-kpi-val">
              {campaign.objectives[0]
                ? (
                    campaign.modelDiagnostics.leaveOneOutR2[campaign.objectives[0].metric] ?? 0
                  ).toFixed(3)
                : "0.000"}
            </span>
            <span className="opt-kpi-hint">
              噪声方差 σ² = {campaign.modelDiagnostics.noiseVariance}
            </span>
          </div>
          <div className="opt-kpi-box">
            <span className="opt-kpi-label">人工复核状态 (HITL Gate)</span>
            <span className="opt-kpi-val">
              {campaign.humanReview.status === "approved"
                ? "已批准"
                : campaign.humanReview.status === "rejected"
                  ? "已驳回"
                  : "待审核"}
            </span>
            <span className="opt-kpi-hint">
              {campaign.humanReview.reviewer
                ? `审核人: ${campaign.humanReview.reviewer}`
                : "等待实验员确认下一轮条件"}
            </span>
          </div>
        </div>
      </section>

      <details className="focus-details opt-card">
        <summary data-testid="factor-settings">实验变量 {campaign.variables.length} · 优化目标 {campaign.objectives.length} · 约束 {campaign.constraints.length}</summary>
      <div className="opt-grid-2">
        {/* Input Experimental Factors Card */}
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">
                实验输入变量 · {campaign.variables.length}
              </h3>
              <p className="opt-card-subtitle">
                连续、离散与分类变量，可使用 EDBO+ 描述符
              </p>
            </div>
            <button
              type="button"
              className="opt-btn opt-btn-xs"
              onClick={() => {setBoundsError("");setShowAddVar(v=>!v);}}
            >
              {showAddVar ? "收起" : "＋ 添加输入因子"}
            </button>
          </div>

          {showAddVar && (
            <div className="opt-inline-form opt-factor-form" onChange={() => setBoundsError("")}>
              <label className="opt-field">
                <span className="opt-field-label">变量键名</span>
                <input
                  className="opt-input"
                  aria-label="变量键名" placeholder="如 catalystMolPct"
                  value={newVarKey}
                  onChange={(e) => setNewVarKey(e.target.value)}
                />
              </label>
              <label className="opt-field">
                <span className="opt-field-label">显示名称</span>
                <input
                  className="opt-input"
                  placeholder="如 催化剂用量"
                  value={newVarLabel}
                  onChange={(e) => setNewVarLabel(e.target.value)}
                />
              </label>
              <label className="opt-field">
                <span className="opt-field-label">类型</span>
                <select
                  className="opt-select"
                  aria-label="新增因子类型" value={newVarKind}
                  onChange={(e) => setNewVarKind(e.target.value as FactorVariableKind)}
                >
                  <option value="continuous">连续 (Continuous)</option>
                  <option value="discrete">离散 (Discrete)</option>
                  <option value="categorical">分类 (Categorical)</option>
                </select>
              </label>
              {newVarKind === "categorical" ? (
                <label className="opt-field" style={{ flex: "1 1 200px" }}>
                  <span className="opt-field-label">候选类别 (逗号分隔)</span>
                  <input
                    className="opt-input"
                    value={newVarCats}
                    onChange={(e) => setNewVarCats(e.target.value)}
                  />
                </label>
              ) : (
                <>
                  <label className="opt-field">
                    <span className="opt-field-label">下界</span>
                    <input
                      type="number"
                      className="opt-input"
                      step="any" aria-label="因子下界" value={newVarMin}
                      onChange={(e) => setNewVarMin(e.target.value)}
                    />
                  </label>
                  <label className="opt-field">
                    <span className="opt-field-label">上界</span>
                    <input
                      type="number"
                      className="opt-input"
                      step="any" aria-label="因子上界" value={newVarMax}
                      onChange={(e) => setNewVarMax(e.target.value)}
                    />
                  </label>
                  <label className="opt-field">
                    <span className="opt-field-label">步长</span>
                    <input className="opt-input" type="number" min="0" step="any"
                      aria-label="因子步长" placeholder={newVarKind === "continuous" ? "可留空" : "正数"}
                      value={newVarStep} onChange={e => setNewVarStep(e.currentTarget.value)} />
                  </label>
                  <label className="opt-field">
                    <span className="opt-field-label">单位</span>
                    <input
                      className="opt-input"
                      placeholder="°C / mol%"
                      aria-label="因子单位" value={newVarUnit}
                      onChange={(e) => setNewVarUnit(e.target.value)}
                    />
                  </label>
                </>
              )}
              <button
                type="button"
                className="opt-btn opt-btn-primary opt-btn-xs"
                disabled={busy} onClick={() => void handleAddVariable()}
              >
                确认添加
              </button>
              {boundsError && <small role="alert">{boundsError}</small>}
            </div>
          )}

          <div className="opt-list">
            {campaign.variables.map((v) => {
              const descKeys = v.categoryDescriptors
                ? Object.keys(Object.values(v.categoryDescriptors)[0] ?? {})
                : [];
              const ell = campaign.modelDiagnostics.effectiveLengthscales[v.key];
              return (
                <div key={v.key} className="opt-item-row">
                  <div className="opt-item-meta">
                    <strong>{v.label}</strong>
                    <span className="opt-badge">{v.key}</span>
                    <span className="opt-badge" data-tone="blue">
                      {v.kind === "categorical"
                        ? `分类 (${(v.categories ?? []).join(" / ")})`
                        : `${v.kind === "discrete" ? "离散" : "连续"} [${v.min ?? 0} – ${v.max ?? 1}] ${v.unit ?? ""}`}
                    </span>
                    {v.kind !== "categorical" && v.step !== undefined && <span className="opt-badge">步长 {v.step}</span>}
                    {descKeys.length > 0 && (
                      <span
                        className="opt-badge"
                        data-tone="green"
                        title={`EDBO+ 理化描述符: ${descKeys.join(", ")}`}
                      >
                        EDBO+ 描述符 ×{descKeys.length} ({descKeys.slice(0, 2).join(", ")})
                      </span>
                    )}
                  </div>
                  <div className="opt-item-meta">
                    {ell !== undefined && (
                      <span className="opt-badge" title="ARD 有效长度尺度（越小代表该因子对输出越敏感）">
                        ARD ℓ = {ell.toFixed(3)}
                      </span>
                    )}
                    {campaign.variables.length > 1 && (
                      <button
                        type="button"
                        className="opt-btn opt-btn-xs"
                        disabled={busy}
                        onClick={() =>
                          void handleRecalculate({
                            variables: campaign.variables.filter((item) => item.key !== v.key),
                          })
                        }
                      >
                        移除
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Output Objectives & Constraints Card */}
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">
                优化输出目标 (Objectives · {campaign.objectives.length}) 与约束 ({campaign.constraints.length})
              </h3>
              <p className="opt-card-subtitle">
                严格区分可控实验输入与待测响应输出（产率↑、选择性↑、时间↓）及未知可行域约束
              </p>
            </div>
            <div className="opt-item-meta">
              <button
                type="button"
                className="opt-btn opt-btn-xs"
                onClick={() => setShowAddObj((v) => !v)}
              >
                {showAddObj ? "收起目标" : "＋ 添加目标"}
              </button>
              <button
                type="button"
                className="opt-btn opt-btn-xs"
                onClick={() => setShowAddConstraint((v) => !v)}
              >
                {showAddConstraint ? "收起约束" : "＋ 添加约束"}
              </button>
            </div>
          </div>

          {showAddObj && (
            <div className="opt-inline-form">
              <label className="opt-field">
                <span className="opt-field-label">指标键 (metric)</span>
                <input
                  className="opt-input"
                  value={newObjMetric}
                  onChange={(e) => setNewObjMetric(e.target.value)}
                />
              </label>
              <label className="opt-field">
                <span className="opt-field-label">目标名称</span>
                <input
                  className="opt-input"
                  value={newObjLabel}
                  onChange={(e) => setNewObjLabel(e.target.value)}
                />
              </label>
              <label className="opt-field">
                <span className="opt-field-label">方向</span>
                <select
                  className="opt-select"
                  value={newObjDir}
                  onChange={(e) => setNewObjDir(e.target.value as "maximize" | "minimize")}
                >
                  <option value="maximize">最大化 (Maximize ↑)</option>
                  <option value="minimize">最小化 (Minimize ↓)</option>
                </select>
              </label>
              <label className="opt-field">
                <span className="opt-field-label">权重 / 单位</span>
                <div style={{ display: "flex", gap: 4 }}>
                  <input
                    type="number"
                    step="0.1"
                    className="opt-input"
                    style={{ width: 65 }}
                    value={newObjWeight}
                    onChange={(e) => setNewObjWeight(e.target.value)}
                  />
                  <input
                    className="opt-input"
                    style={{ width: 55 }}
                    value={newObjUnit}
                    onChange={(e) => setNewObjUnit(e.target.value)}
                  />
                </div>
              </label>
              <button
                type="button"
                className="opt-btn opt-btn-primary opt-btn-xs"
                onClick={() => void handleAddObjective()}
              >
                添加目标
              </button>
            </div>
          )}

          {showAddConstraint && (
            <div className="opt-inline-form">
              <label className="opt-field">
                <span className="opt-field-label">约束类型</span>
                <select
                  className="opt-select"
                  value={newConstKind}
                  onChange={(e) =>
                    setNewConstKind(e.target.value as OptimizationConstraint["kind"])
                  }
                >
                  <option value="bound_sum">线性边界和 (bound_sum)</option>
                  <option value="forbidden_combination">禁止条件组合 (forbidden_combination)</option>
                  <option value="unknown_feasibility">未知可行域学习 (unknown_feasibility)</option>
                </select>
              </label>
              <label className="opt-field">
                <span className="opt-field-label">约束说明</span>
                <input
                  className="opt-input"
                  value={newConstLabel}
                  onChange={(e) => setNewConstLabel(e.target.value)}
                />
              </label>
              <label className="opt-field" style={{ flex: "1 1 180px" }}>
                <span className="opt-field-label">约束表达式</span>
                <input
                  className="opt-input"
                  placeholder="如 dipeaEquiv + hoacEquiv <= 15"
                  value={newConstExpr}
                  onChange={(e) => setNewConstExpr(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="opt-btn opt-btn-primary opt-btn-xs"
                onClick={() => void handleAddConstraint()}
              >
                添加约束
              </button>
            </div>
          )}

          <div className="opt-list">
            {campaign.objectives.map((obj) => {
              const r2 = campaign.modelDiagnostics.leaveOneOutR2[obj.metric];
              return (
                <div key={obj.metric} className="opt-item-row">
                  <div className="opt-item-meta">
                    <strong>{obj.label}</strong>
                    <span
                      className="opt-badge"
                      data-tone={obj.direction === "maximize" ? "green" : "blue"}
                    >
                      {obj.direction === "maximize" ? "最大化 ↑" : "最小化 ↓"} · 权重 {obj.weight}
                    </span>
                    {obj.referenceThreshold !== undefined && (
                      <span className="opt-badge">
                        HV 参考阈值: {obj.referenceThreshold}
                        {obj.unit ?? ""}
                      </span>
                    )}
                  </div>
                  <div className="opt-item-meta">
                    {r2 !== undefined && (
                      <span className="opt-badge" data-tone={r2 >= 0.4 ? "green" : undefined}>
                        LOO-R² = {r2.toFixed(3)}
                      </span>
                    )}
                    {campaign.objectives.length > 1 && (
                      <button
                        type="button"
                        className="opt-btn opt-btn-xs"
                        disabled={busy}
                        onClick={() =>
                          void handleRecalculate({
                            objectives: campaign.objectives.filter((o) => o.metric !== obj.metric),
                          })
                        }
                      >
                        移除
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {campaign.constraints.map((cst) => (
              <div key={cst.id} className="opt-item-row">
                <div className="opt-item-meta">
                  <span className="opt-badge" data-tone="warn">
                    约束 · {cst.kind}
                  </span>
                  <span>{cst.label}</span>
                  <code style={{ fontSize: 11.5, color: "var(--graphite)" }}>{cst.expression}</code>
                </div>
                <button
                  type="button"
                  className="opt-btn opt-btn-xs"
                  disabled={busy}
                  onClick={() =>
                    void handleRecalculate({
                      constraints: campaign.constraints.filter((c) => c.id !== cst.id),
                    })
                  }
                >
                  移除
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      </details>

      <details className="focus-details opt-card">
        <summary>帕累托前沿、响应曲面与模型诊断</summary>
      <div className="opt-grid-3">
        {/* Pareto Front Scatter SVG */}
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">帕累托前沿与预测不确定度分布</h3>
              <p className="opt-card-subtitle">
                蓝圆=已测可行点 · 星标=Pareto 前沿 · 红叉=不可行点 · 绿菱形=下一轮推荐 (μ±σ)
              </p>
            </div>
            {campaign.objectives.length >= 2 && (
              <div className="opt-item-meta">
                <select
                  aria-label="X 轴目标"
                  className="opt-select"
                  style={{ minHeight: 26, fontSize: 11.5, padding: "2px 6px" }}
                  value={xObj?.metric ?? ""}
                  onChange={(e) => setParetoAxisX(e.target.value)}
                >
                  {campaign.objectives.map((o) => (
                    <option key={o.metric} value={o.metric}>
                      X: {o.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Y 轴目标"
                  className="opt-select"
                  style={{ minHeight: 26, fontSize: 11.5, padding: "2px 6px" }}
                  value={yObj?.metric ?? ""}
                  onChange={(e) => setParetoAxisY(e.target.value)}
                >
                  {campaign.objectives.map((o) => (
                    <option key={o.metric} value={o.metric}>
                      Y: {o.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="opt-svg-frame">
            {paretoPlotData && xObj && yObj ? (
              <svg viewBox="0 0 380 245" className="opt-svg" role="img" aria-label="帕累托前沿散点图">
                {(() => {
                  const padL = 46;
                  const padR = 18;
                  const padT = 16;
                  const padB = 36;
                  const W = 380 - padL - padR;
                  const H = 245 - padT - padB;
                  const spanX = Math.max(1e-6, paretoPlotData.hiX - paretoPlotData.loX);
                  const spanY = Math.max(1e-6, paretoPlotData.hiY - paretoPlotData.loY);
                  const sx = (v: number) => padL + ((v - paretoPlotData.loX) / spanX) * W;
                  const sy = (v: number) => padT + H - ((v - paretoPlotData.loY) / spanY) * H;

                  const paretoSorted = paretoPlotData.obsPoints
                    .filter((p) => p.feasible && p.isPareto)
                    .sort((a, b) => a.x - b.x);

                  return (
                    <>
                      {/* Grid lines */}
                      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                        const yPos = padT + H * (1 - t);
                        const yVal = paretoPlotData.loY + spanY * t;
                        const xPos = padL + W * t;
                        const xVal = paretoPlotData.loX + spanX * t;
                        return (
                          <g key={t}>
                            <line
                              x1={padL}
                              y1={yPos}
                              x2={padL + W}
                              y2={yPos}
                              stroke="currentColor"
                              strokeOpacity={0.1}
                            />
                            <text
                              x={padL - 5}
                              y={yPos + 3}
                              textAnchor="end"
                              fontSize="9.5"
                              fill="currentColor"
                              opacity={0.65}
                            >
                              {yVal.toFixed(0)}
                            </text>
                            <text
                              x={xPos}
                              y={padT + H + 14}
                              textAnchor="middle"
                              fontSize="9.5"
                              fill="currentColor"
                              opacity={0.65}
                            >
                              {xVal.toFixed(0)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Axes */}
                      <line
                        x1={padL}
                        y1={padT}
                        x2={padL}
                        y2={padT + H}
                        stroke="currentColor"
                        strokeOpacity={0.35}
                      />
                      <line
                        x1={padL}
                        y1={padT + H}
                        x2={padL + W}
                        y2={padT + H}
                        stroke="currentColor"
                        strokeOpacity={0.35}
                      />

                      {/* Pareto Frontier Polyline */}
                      {paretoSorted.length >= 2 && (
                        <polyline
                          fill="none"
                          stroke="#1769e0"
                          strokeWidth={2}
                          strokeDasharray="4 2"
                          points={paretoSorted.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")}
                        />
                      )}

                      {/* Observed Points */}
                      {paretoPlotData.obsPoints.map((pt) => {
                        const cx = Math.max(padL, Math.min(padL + W, sx(pt.x)));
                        const cy = Math.max(padT, Math.min(padT + H, sy(pt.y)));
                        if (!pt.feasible) {
                          return (
                            <g key={pt.id}>
                              <title>{`${pt.label} (不可行观测)`}</title>
                              <line x1={cx - 4} y1={cy - 4} x2={cx + 4} y2={cy + 4} stroke="#c0392b" strokeWidth={2} />
                              <line x1={cx - 4} y1={cy + 4} x2={cx + 4} y2={cy - 4} stroke="#c0392b" strokeWidth={2} />
                            </g>
                          );
                        }
                        return (
                          <g key={pt.id}>
                            <title>{`${pt.label}: (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})${pt.isPareto ? " · Pareto 前沿" : ""}`}</title>
                            {pt.isPareto && (
                              <circle cx={cx} cy={cy} r={7.5} fill="#1769e0" fillOpacity={0.22} />
                            )}
                            <circle
                              cx={cx}
                              cy={cy}
                              r={pt.isPareto ? 4.8 : 3.6}
                              fill={pt.isPareto ? "#1769e0" : "#7d8794"}
                              stroke="#ffffff"
                              strokeWidth={1.2}
                            />
                          </g>
                        );
                      })}

                      {/* Recommended Next-Round Candidates with ±1σ Crosshairs */}
                      {paretoPlotData.recPoints.map((rec) => {
                        const cx = Math.max(padL, Math.min(padL + W, sx(rec.x)));
                        const cy = Math.max(padT, Math.min(padT + H, sy(rec.y)));
                        const x1 = Math.max(padL, sx(rec.x - rec.xStd));
                        const x2 = Math.min(padL + W, sx(rec.x + rec.xStd));
                        const y1 = Math.max(padT, sy(rec.y + rec.yStd));
                        const y2 = Math.min(padT + H, sy(rec.y - rec.yStd));
                        return (
                          <g key={`rec-${rec.rank}`}>
                            <title>{`推荐 #${rec.rank}: 预测 (${rec.x.toFixed(1)}±${rec.xStd.toFixed(1)}, ${rec.y.toFixed(1)}±${rec.yStd.toFixed(1)})`}</title>
                            <line x1={x1} y1={cy} x2={x2} y2={cy} stroke="#1d8a68" strokeWidth={1.3} strokeOpacity={0.75} />
                            <line x1={cx} y1={y1} x2={cx} y2={y2} stroke="#1d8a68" strokeWidth={1.3} strokeOpacity={0.75} />
                            <polygon
                              points={`${cx},${cy - 5.5} ${cx + 5.5},${cy} ${cx},${cy + 5.5} ${cx - 5.5},${cy}`}
                              fill="#1d8a68"
                              stroke="#ffffff"
                              strokeWidth={1.2}
                            />
                            <text x={cx + 6} y={cy - 5} fontSize="9.5" fontWeight="700" fill="#1d8a68">
                              #{rec.rank}
                            </text>
                          </g>
                        );
                      })}

                      {/* Axis Labels */}
                      <text
                        x={padL + W / 2}
                        y={239}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="600"
                        fill="currentColor"
                      >
                        {paretoPlotData.isSingleObj
                          ? "实验序号 (Observation Index)"
                          : `${xObj.label} (${xObj.direction === "maximize" ? "↑" : "↓"} ${xObj.unit ?? ""})`}
                      </text>
                      <text
                        x={13}
                        y={padT + H / 2}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="600"
                        fill="currentColor"
                        transform={`rotate(-90 13 ${padT + H / 2})`}
                      >
                        {`${yObj.label} (${yObj.direction === "maximize" ? "↑" : "↓"} ${yObj.unit ?? ""})`}
                      </text>
                    </>
                  );
                })()}
              </svg>
            ) : (
              <p className="opt-card-subtitle">请至少配置 1 个优化目标以绘制帕累托分布。</p>
            )}
          </div>
        </section>

        {/* 2D Factor Interaction Response Surface SVG Heatmap */}
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">双因子交互响应曲面 (2D GP Surface)</h3>
              <p className="opt-card-subtitle">
                固定其余因子于当前最优锚点，解析因子协同效应与认知盲区
              </p>
            </div>
            <div className="opt-item-meta">
              <button
                type="button"
                className="opt-btn opt-btn-xs"
                data-active={surfaceMode === "mean"}
                onClick={() => setSurfaceMode(surfaceMode === "mean" ? "std" : "mean")}
              >
                {surfaceMode === "mean" ? "当前: 后验均值 μ" : "当前: 不确定度 σ"}
              </button>
            </div>
          </div>

          {campaign.variables.length >= 2 && (
            <div className="opt-item-meta">
              <select
                aria-label="交互图 X 因子"
                className="opt-select"
                style={{ minHeight: 26, fontSize: 11.5, padding: "2px 6px", flex: 1 }}
                value={surfaceFactorX || campaign.interactionSurface?.factorX || ""}
                onChange={(e) => {
                  setSurfaceFactorX(e.target.value);
                  void handleRecalculate({ factorX: e.target.value });
                }}
              >
                {campaign.variables.map((v) => (
                  <option key={v.key} value={v.key}>
                    X: {v.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="交互图 Y 因子"
                className="opt-select"
                style={{ minHeight: 26, fontSize: 11.5, padding: "2px 6px", flex: 1 }}
                value={surfaceFactorY || campaign.interactionSurface?.factorY || ""}
                onChange={(e) => {
                  setSurfaceFactorY(e.target.value);
                  void handleRecalculate({ factorY: e.target.value });
                }}
              >
                {campaign.variables.map((v) => (
                  <option key={v.key} value={v.key}>
                    Y: {v.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="opt-svg-frame">
            {campaign.interactionSurface ? (
              (() => {
                const surf = campaign.interactionSurface;
                const mat = surfaceMode === "mean" ? surf.meanMatrix : surf.stdMatrix;
                const flat = mat.flat();
                const lo = flat.length ? Math.min(...flat) : 0;
                const hi = flat.length ? Math.max(...flat) : 1;
                const span = Math.max(1e-6, hi - lo);
                const cols = Math.max(1, surf.xGrid.length);
                const rows = Math.max(1, surf.yGrid.length);
                const padL = 52;
                const padB = 34;
                const padT = 10;
                const padR = 12;
                const W = 380 - padL - padR;
                const H = 205 - padT - padB;
                const cw = W / cols;
                const ch = H / rows;

                return (
                  <>
                    <svg viewBox="0 0 380 205" className="opt-svg" role="img" aria-label="双因子交互热图">
                      {surf.yGrid.map((yv, yi) => {
                        const rowIdx = rows - 1 - yi; // bottom-up Y axis
                        return surf.xGrid.map((xv, xi) => {
                          const val = mat[yi]?.[xi] ?? 0;
                          const norm = (val - lo) / span;
                          return (
                            <rect
                              key={`${xi}-${yi}`}
                              x={padL + xi * cw}
                              y={padT + rowIdx * ch}
                              width={cw + 0.4}
                              height={ch + 0.4}
                              fill={interpolateHeatmapColor(norm, surfaceMode)}
                              onMouseEnter={() =>
                                setHoverCell({
                                  x: xv,
                                  y: yv,
                                  mean: surf.meanMatrix[yi]?.[xi] ?? 0,
                                  std: surf.stdMatrix[yi]?.[xi] ?? 0,
                                })
                              }
                            >
                              <title>{`(${surf.factorX}=${xv}, ${surf.factorY}=${yv}) → μ=${(surf.meanMatrix[yi]?.[xi] ?? 0).toFixed(2)}, σ=${(surf.stdMatrix[yi]?.[xi] ?? 0).toFixed(2)}`}</title>
                            </rect>
                          );
                        });
                      })}

                      {/* X Tick Labels */}
                      {surf.xGrid.map((xv, xi) => {
                        if (cols > 7 && xi % Math.ceil(cols / 5) !== 0 && xi !== cols - 1) return null;
                        return (
                          <text
                            key={`xt-${xi}`}
                            x={padL + (xi + 0.5) * cw}
                            y={padT + H + 13}
                            textAnchor="middle"
                            fontSize="9"
                            fill="currentColor"
                            opacity={0.75}
                          >
                            {typeof xv === "number" ? Number(xv.toFixed(1)) : String(xv).slice(0, 7)}
                          </text>
                        );
                      })}

                      {/* Y Tick Labels */}
                      {surf.yGrid.map((yv, yi) => {
                        if (rows > 7 && yi % Math.ceil(rows / 5) !== 0 && yi !== rows - 1) return null;
                        const rowIdx = rows - 1 - yi;
                        return (
                          <text
                            key={`yt-${yi}`}
                            x={padL - 5}
                            y={padT + (rowIdx + 0.5) * ch + 3}
                            textAnchor="end"
                            fontSize="9"
                            fill="currentColor"
                            opacity={0.75}
                          >
                            {typeof yv === "number" ? Number(yv.toFixed(1)) : String(yv).slice(0, 7)}
                          </text>
                        );
                      })}

                      <text
                        x={padL + W / 2}
                        y={199}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="600"
                        fill="currentColor"
                      >
                        {surf.factorX} · 范围 [{lo.toFixed(1)} – {hi.toFixed(1)}]
                      </text>
                    </svg>
                    <div style={{ fontSize: 11, color: "var(--graphite)", marginTop: 4 }}>
                      {hoverCell
                        ? `悬停探针: ${surf.factorX}=${hoverCell.x}, ${surf.factorY}=${hoverCell.y} → 预测 μ=${hoverCell.mean.toFixed(2)} ± σ=${hoverCell.std.toFixed(2)}`
                        : `提示: 移动鼠标至热图网格查看局部 GP 后验均值 μ 与标准差 σ（目标: ${surf.objectiveMetric}）`}
                    </div>
                  </>
                );
              })()
            ) : (
              <p className="opt-card-subtitle">至少需要 2 个实验输入因子以生成二维交互响应面。</p>
            )}
          </div>
        </section>

        {/* GP Surrogate LOO-R² & ARD Relevance Diagnostics */}
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">GP 代理模型诊断 (LOO-R² & ARD 敏感度)</h3>
              <p className="opt-card-subtitle">{campaign.modelDiagnostics.engineNote}</p>
            </div>
          </div>

          <div className="opt-diag-list">
            <strong style={{ fontSize: 11.5, color: "var(--graphite)" }}>
              各目标解析留一交叉验证决定系数 (Analytic LOO-CV R²)
            </strong>
            {campaign.objectives.map((obj) => {
              const r2 = campaign.modelDiagnostics.leaveOneOutR2[obj.metric] ?? 0;
              const pct = Math.max(4, Math.min(100, Math.round(((r2 + 1) / 2) * 100)));
              return (
                <div key={obj.metric} className="opt-bar-row">
                  <div className="opt-bar-header">
                    <span>{obj.label}</span>
                    <span>R² = {r2.toFixed(3)}</span>
                  </div>
                  <div className="opt-bar-track">
                    <div className="opt-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}

            <strong style={{ fontSize: 11.5, color: "var(--graphite)", marginTop: 6 }}>
              ARD 因子相关性敏感度 (1 / ℓ_d · 越长影响越显著)
            </strong>
            {campaign.variables.map((v) => {
              const ell = campaign.modelDiagnostics.effectiveLengthscales[v.key] ?? 1.0;
              const inv = 1 / Math.max(0.12, ell);
              const pct = Math.max(8, Math.min(100, Math.round((inv / 3.2) * 100)));
              return (
                <div key={v.key} className="opt-bar-row">
                  <div className="opt-bar-header">
                    <span>{v.label}</span>
                    <span>ℓ = {ell.toFixed(3)}</span>
                  </div>
                  <div className="opt-bar-track">
                    <div className="opt-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      </details>

      {/* Ask-Tell Ranked Recommendations & Human Review Gate */}
      <section className="opt-card opt-candidates">
        <div className="opt-card-header">
          <div>
            <h3 className="opt-card-title">
              推荐条件 · {campaign.recommendations.length} 组
            </h3>
            <p className="opt-card-subtitle">
              {campaign.modelDiagnostics.trainedObservationCount
                ? "预测值附带不确定度。核对条件后可批准归档或填写实测结果。"
                : "暂无有效训练数据。以下仅为探索点，不能作为已验证的最优条件。"}
            </p>
          </div>
          <div className="opt-item-meta">
            <button type="button" className="opt-btn opt-btn-xs" onClick={handleExportCsv}>
              导出推荐表 CSV
            </button>
          </div>
        </div>

        <div className="opt-table-wrap">
          <table className="opt-table">
            <thead>
              <tr>
                <th>采用</th>
                <th>排名</th>
                <th>推荐实验输入条件 (Inputs)</th>
                {campaign.objectives.map((obj) => (
                  <th key={obj.metric}>
                    预测 {obj.label} ({obj.direction === "maximize" ? "↑" : "↓"})
                  </th>
                ))}
                <th>可行概率</th>
                <th>{campaign.acquisition.toUpperCase()} 得分 / EI</th>
                <th>探索占比</th>
                <th>科学依据与操作</th>
              </tr>
            </thead>
            <tbody>
              {campaign.recommendations.map((rec) => {
                const checked = selectedRanks.includes(rec.rank);
                return (
                  <tr key={rec.candidateId}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择推荐 #${rec.rank}`}
                        checked={checked}
                        onChange={(e) => {
                          setSelectedRanks((prev) =>
                            e.target.checked
                              ? [...new Set([...prev, rec.rank])].sort((a, b) => a - b)
                              : prev.filter((r) => r !== rec.rank),
                          );
                        }}
                      />
                    </td>
                    <td>
                      <strong>#{rec.rank}</strong>
                      <div style={{ fontSize: 10.5, color: "var(--muted)" }}>{rec.candidateId}</div>
                    </td>
                    <td>
                      <div className="opt-cond-chips">
                        {campaign.variables.map((v) => (
                          <span key={v.key} className="opt-cond-chip">
                            {v.label}: <strong>{String(rec.inputs[v.key] ?? "")}</strong>
                            {v.unit ? ` ${v.unit}` : ""}
                          </span>
                        ))}
                      </div>
                    </td>
                    {campaign.objectives.map((obj) => (
                      <td key={obj.metric}>
                        {campaign.modelDiagnostics.trainedObservationCount && rec.predictedMeans[obj.metric] != null
                          ? <><strong>{rec.predictedMeans[obj.metric]!.toFixed(2)}</strong>
                            {rec.predictedStds[obj.metric]!=null && " ± "+rec.predictedStds[obj.metric]!.toFixed(2)}{obj.unit ?? ""}</>
                          : "—"}
                      </td>
                    ))}
                    <td>
                      <span
                        className="opt-badge"
                        data-tone={
                          rec.feasibilityProbability >= 0.8
                            ? "green"
                            : rec.feasibilityProbability >= 0.5
                              ? "blue"
                              : "warn"
                        }
                      >
                        {(rec.feasibilityProbability * 100).toFixed(1)}%
                      </span>
                    </td>
                    <td>
                      <div>{rec.acquisitionValue.toFixed(4)}</div>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>
                        EI {rec.expectedImprovement.toFixed(4)}
                      </div>
                    </td>
                    <td>{(rec.explorationRatio * 100).toFixed(0)}%</td>
                    <td style={{ maxWidth: 280 }}>
                      <div style={{ fontSize: 11.5, color: "var(--graphite)", marginBottom: 4 }}>
                        {campaign.modelDiagnostics.trainedObservationCount ? rec.rationale : "在约束范围内补充观察点，等待实测反馈。"}
                      </div>
                      <button
                        type="button"
                        className="opt-btn opt-btn-soft opt-btn-xs"
                        onClick={() => handlePrefillTellFromRec(rec)}
                      >
                        填入实测 (Tell)
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Human-in-the-Loop Review Approval Bar */}
        <div className="opt-review-box">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
            <label className="opt-field">
              <span className="opt-field-label">人工审核人 (Reviewer)</span>
              <input
                className="opt-input"
                value={reviewerName}
                onChange={(e) => setReviewerName(e.target.value)}
              />
            </label>
            <label className="opt-field" style={{ minWidth: 240 }}>
              <span className="opt-field-label">审核意见 / 实验室安全备注</span>
              <input
                className="opt-input"
                placeholder="如：确认溶剂沸点与投料配比无误，进入第 2 轮合成"
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
              />
            </label>
          </div>

          <div className="opt-item-meta">
            <button
              type="button"
              className="opt-btn opt-btn-warn"
              disabled={busy}
              onClick={() => void handleHumanReviewAction("rejected")}
            >
              驳回重算 (切换种子)
            </button>
            <button
              type="button"
              className="opt-btn opt-btn-success"
              disabled={busy || selectedRanks.length === 0}
              onClick={() => void handleHumanReviewAction("approved")}
            >
              批准推荐条件 ({selectedRanks.length} 组) 并保存至项目库
            </button>
          </div>
        </div>
      </section>

      {/* 6. Inline "Tell (录入新一轮实测结果)" & Observed History */}
      <div className="opt-grid-2">
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">Tell · 录入新一轮实验实测结果 (闭环回传)</h3>
              <p className="opt-card-subtitle">
                支持录入定量产率/选择性或标记「不可行反应（析盐沉淀/失活/副反应失控）」以自动训练可行域分类器
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleSubmitTellObservation(e)} className="opt-list">
            <div className="opt-config-grid">
              <label className="opt-field">
                <span className="opt-field-label">样品编号 (Sample ID)</span>
                <input
                  className="opt-input"
                  placeholder={`EXP-R${maxRound + 1}-01`}
                  value={tellSampleId}
                  onChange={(e) => setTellSampleId(e.target.value)}
                />
              </label>

              {campaign.variables.map((v) => (
                <label key={v.key} className="opt-field">
                  <span className="opt-field-label">
                    输入: {v.label} {v.unit ? `(${v.unit})` : ""}
                  </span>
                  {v.kind === "categorical" ? (
                    <select
                      className="opt-select"
                      value={tellInputs[v.key] ?? ""}
                      onChange={(e) =>
                        setTellInputs({ ...tellInputs, [v.key]: e.target.value })
                      }
                    >
                      {(v.categories ?? []).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      step="any"
                      className="opt-input"
                      value={tellInputs[v.key] ?? ""}
                      onChange={(e) =>
                        setTellInputs({ ...tellInputs, [v.key]: e.target.value })
                      }
                    />
                  )}
                </label>
              ))}
            </div>

            <div className="opt-item-row">
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={tellFeasible}
                  onChange={(e) => setTellFeasible(e.target.checked)}
                />
                <strong>实验体系可行 (未发生严重析盐沉淀、暴沸或完全失活)</strong>
              </label>
            </div>

            {tellFeasible ? (
              <div className="opt-config-grid">
                {campaign.objectives.map((o) => (
                  <label key={o.metric} className="opt-field">
                    <span className="opt-field-label">
                      实测 {o.label} {o.unit ? `(${o.unit})` : ""}
                    </span>
                    <input
                      type="number"
                      step="any"
                      required
                      className="opt-input"
                      value={tellOutputs[o.metric] ?? ""}
                      onChange={(e) =>
                        setTellOutputs({ ...tellOutputs, [o.metric]: e.target.value })
                      }
                    />
                  </label>
                ))}
              </div>
            ) : (
              <label className="opt-field">
                <span className="opt-field-label">不可行原因记录 (训练未知可行域 GP 分类器)</span>
                <input
                  className="opt-input"
                  placeholder="如：高浓度碱与溶剂发生相分离 / 钯黑析出失活"
                  value={tellInfeasibleReason}
                  onChange={(e) => setTellInfeasibleReason(e.target.value)}
                />
              </label>
            )}

            <div>
              <button type="submit" className="opt-btn opt-btn-primary" disabled={busy}>
                提交实测数据并重训代理模型 (Tell & Update GP)
              </button>
            </div>
          </form>
        </section>

        {/* Historical Observations & Pareto Audit Table */}
        <section className="opt-card">
          <div className="opt-card-header">
            <div>
              <h3 className="opt-card-title">
                已测观测记录与帕累托谱系 ({campaign.observations.length} 组)
              </h3>
              <p className="opt-card-subtitle">
                完整保留轮次、样品 ID、数据来源 (Design / Spectrum / Manual) 与可行性标记
              </p>
            </div>
          </div>

          <div className="opt-table-wrap" style={{ maxHeight: 310, overflowY: "auto" }}>
            <table className="opt-table">
              <thead>
                <tr>
                  <th>轮次 / 样品</th>
                  <th>输入条件</th>
                  {campaign.objectives.map((o) => (
                    <th key={o.metric}>
                      {o.label} ({o.unit ?? ""})
                    </th>
                  ))}
                  <th>状态 / 来源</th>
                </tr>
              </thead>
              <tbody>
                {campaign.observations.map((obs) => {
                  const isP = paretoSet.has(obs.observationId);
                  return (
                    <tr
                      key={obs.observationId}
                      data-pareto={isP ? "true" : "false"}
                      data-infeasible={!obs.feasible ? "true" : "false"}
                    >
                      <td>
                        <strong>R{obs.roundNumber}</strong> · {obs.sampleId || obs.observationId}
                      </td>
                      <td>
                        <div className="opt-cond-chips">
                          {campaign.variables.map((v) => (
                            <span key={v.key} className="opt-cond-chip">
                              {v.key}={String(obs.inputs[v.key] ?? "")}
                            </span>
                          ))}
                        </div>
                      </td>
                      {campaign.objectives.map((o) => (
                        <td key={o.metric}>
                          {obs.feasible ? (obs.outputs[o.metric] ?? "-") : "—"}
                        </td>
                      ))}
                      <td>
                        {!obs.feasible ? (
                          <span className="opt-badge" data-tone="warn" title={obs.infeasibilityReason}>
                            不可行 ({obs.infeasibilityReason ?? "异常"})
                          </span>
                        ) : isP ? (
                          <span className="opt-badge" data-tone="blue">
                            ★ Pareto · {obs.source}
                          </span>
                        ) : (
                          <span className="opt-badge">{obs.source}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
