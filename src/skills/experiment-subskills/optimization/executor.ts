import { normalizeProjectId, unifiedDataClient } from "../../../core/data/unifiedDataClient";
import {
  applyCampaignHumanReview,
  createBenzophenonePhotoreductionBenchmarkCampaign,
  createSuzukiMiyauraBenchmarkCampaign,
  ingestDesignPlanToCampaign,
  ingestSpectrumPayloadToCampaign,
  runBayesianOptimizationCampaign,
  type OptimizationCampaignDraft,
} from "../../../shared/unified-skills/optimization-engine";
import type {
  AcquisitionFunctionID,
  DesignPlanPayload,
  KernelKind,
  OptimizationCampaignPayload,
  OptimizationConstraint,
  OptimizationEngineID,
  OptimizationEngineRuntimeStatus,
  OptimizationHumanReview,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationVariable,
  SkillContext,
  SkillProvenance,
  SkillResult,
  SpectrumQuantPayload,
  UnifiedProjectScientificSnapshot,
  UnifiedSkillsIPC,
} from "../../../shared/unified-skills/types";

function getElectronBridge(): UnifiedSkillsIPC | undefined {
  if (typeof window === "undefined") return undefined;
  return window.illuminate?.unifiedSkills;
}

export async function probeAvailableOptimizationEngines(): Promise<
  OptimizationEngineRuntimeStatus[]
> {
  const bridge = getElectronBridge();
  if (bridge?.probeOptimizationEngines) {
    try {
      return await bridge.probeOptimizationEngines();
    } catch {
      // Fallback below
    }
  }
  return unifiedDataClient.probeOptimizationEngines();
}

export async function runCampaignViaPreferredRuntime(
  draft: OptimizationCampaignDraft,
): Promise<OptimizationCampaignPayload> {
  const bridge = getElectronBridge();
  if (bridge?.runOptimizationCalculation && draft.engine !== "builtin-gp") {
    try {
      return await bridge.runOptimizationCalculation({ campaign: draft });
    } catch {
      return runBayesianOptimizationCampaign(draft);
    }
  }
  return runBayesianOptimizationCampaign(draft);
}

export async function persistCampaignToProjectStore(
  projectId: string,
  campaign: OptimizationCampaignPayload,
): Promise<UnifiedProjectScientificSnapshot> {
  const safeProjectId = normalizeProjectId(projectId || campaign.projectId);
  return unifiedDataClient.saveCampaign(safeProjectId, {
    ...campaign,
    projectId: safeProjectId,
    updatedAt: new Date().toISOString(),
  });
}

export async function loadProjectOptimizationContext(projectId: string): Promise<{
  snapshot: UnifiedProjectScientificSnapshot;
  campaigns: OptimizationCampaignPayload[];
  designs: DesignPlanPayload[];
  spectrumResults: SpectrumQuantPayload[];
}> {
  const safeProjectId = normalizeProjectId(projectId);
  const snapshot = await unifiedDataClient.loadProjectSnapshot(safeProjectId);
  return {
    snapshot,
    campaigns: snapshot.campaigns ?? [],
    designs: snapshot.designs ?? [],
    spectrumResults: snapshot.spectrumResults ?? [],
  };
}

function parseEngine(raw: unknown, fallback: OptimizationEngineID = "builtin-gp"): OptimizationEngineID {
  if (raw === "builtin-gp" || raw === "edboplus" || raw === "atlas") return raw;
  return fallback;
}

function parseKernel(raw: unknown, fallback: KernelKind = "matern52"): KernelKind {
  if (raw === "matern52" || raw === "matern32" || raw === "rbf") return raw;
  return fallback;
}

function parseAcquisition(
  raw: unknown,
  objectiveCount: number,
  fallback?: AcquisitionFunctionID,
): AcquisitionFunctionID {
  if (
    raw === "ei" ||
    raw === "ts" ||
    raw === "qehvi" ||
    raw === "ucb" ||
    raw === "active_learning"
  ) {
    return raw;
  }
  if (fallback) return fallback;
  return objectiveCount >= 2 ? "qehvi" : "ei";
}

export async function executeOptimizationSkill(
  action: string,
  payload: Record<string, unknown>,
  context: SkillContext,
  options?: { persist?: boolean },
): Promise<SkillResult<OptimizationCampaignPayload>> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const projectId = normalizeProjectId(
    (typeof payload.projectId === "string" && payload.projectId) || context.projectId,
  );
  const experimentId =
    (typeof payload.experimentId === "string" && payload.experimentId.trim()) ||
    context.experimentId;
  const shouldPersist = options?.persist !== false;

  try {
    const { snapshot } = await loadProjectOptimizationContext(projectId);
    const provenance: SkillProvenance[] = [];
    const now = new Date().toISOString();

    const requestedCampaignId =
      typeof payload.campaignId === "string" ? payload.campaignId : context.campaignId;
    const existingCampaign =
      (payload.campaign && typeof payload.campaign === "object"
        ? (payload.campaign as OptimizationCampaignPayload)
        : undefined) ??
      (requestedCampaignId
        ? snapshot.campaigns.find((c) => c.campaignId === requestedCampaignId)
        : undefined) ??
      (experimentId
        ? snapshot.campaigns.find((c) => c.experimentId === experimentId)
        : undefined) ??
      snapshot.campaigns.at(-1);

    let resultCampaign: OptimizationCampaignPayload;

    if (action === "load_benchmark" || typeof payload.benchmark === "string") {
      const bench = payload.benchmark === "benzophenone" ? "benzophenone" : "suzuki";
      const engine = parseEngine(payload.engine, "builtin-gp");
      const baseBench =
        bench === "benzophenone"
          ? createBenzophenonePhotoreductionBenchmarkCampaign(projectId, experimentId, engine)
          : createSuzukiMiyauraBenchmarkCampaign(projectId, experimentId, engine);
      resultCampaign = await runCampaignViaPreferredRuntime(baseBench);
      provenance.push({
        sourceType: "bo-engine",
        sourceId: resultCampaign.campaignId,
        label: resultCampaign.title,
        timestamp: now,
        engine: resultCampaign.engine,
        version: "2.0.0",
        note: "Synthetic benchmark dataset explicitly labeled for validation",
      });
    } else if (action === "ingest_design") {
      const design =
        (payload.design && typeof payload.design === "object"
          ? (payload.design as DesignPlanPayload)
          : undefined) ??
        (typeof payload.designId === "string"
          ? snapshot.designs.find((d) => d.designId === payload.designId)
          : undefined) ??
        (experimentId ? snapshot.designs.find((d) => d.experimentId === experimentId) : undefined) ??
        snapshot.designs.at(-1);

      if (!design) {
        throw new Error("未找到可导入的 Design 首轮实验设计矩阵。");
      }
      const ingested = ingestDesignPlanToCampaign(design, existingCampaign);
      provenance.push(ingested.provenance);
      resultCampaign = await runCampaignViaPreferredRuntime({
        ...ingested.campaign,
        engine: parseEngine(payload.engine, ingested.campaign.engine),
        kernel: parseKernel(payload.kernel, ingested.campaign.kernel),
      });
    } else if (action === "ingest_spectrum") {
      const spectrum =
        (payload.spectrum && typeof payload.spectrum === "object"
          ? (payload.spectrum as SpectrumQuantPayload)
          : undefined) ??
        (typeof payload.spectrumResultId === "string"
          ? snapshot.spectrumResults.find((s) => s.spectrumResultId === payload.spectrumResultId)
          : undefined) ??
        (experimentId
          ? snapshot.spectrumResults.find((s) => s.experimentId === experimentId)
          : undefined) ??
        snapshot.spectrumResults.at(-1);

      if (!spectrum) {
        throw new Error("未找到可导入的 Spectrum 定量谱图结果。");
      }
      const matchedDesign =
        (payload.design && typeof payload.design === "object"
          ? (payload.design as DesignPlanPayload)
          : undefined) ??
        (spectrum.experimentId
          ? snapshot.designs.find((d) => d.experimentId === spectrum.experimentId)
          : undefined) ??
        (experimentId ? snapshot.designs.find((d) => d.experimentId === experimentId) : undefined) ??
        snapshot.designs.at(-1);

      const ingested = ingestSpectrumPayloadToCampaign(spectrum, {
        campaign: existingCampaign,
        design: matchedDesign,
        roundNumber: typeof payload.roundNumber === "number" ? payload.roundNumber : undefined,
      });
      provenance.push(...ingested.provenance);
      resultCampaign =
        ingested.campaign.variables.length > 0
          ? await runCampaignViaPreferredRuntime({
              ...ingested.campaign,
              engine: parseEngine(payload.engine, ingested.campaign.engine),
              kernel: parseKernel(payload.kernel, ingested.campaign.kernel),
            })
          : ingested.campaign;
    } else if (action === "tell_observations" || action === "tell") {
      if (!existingCampaign) {
        throw new Error("录入新一轮实测数据 (Tell) 需要已存在的优化轮次。");
      }
      const newObs = Array.isArray(payload.newObservations)
        ? (payload.newObservations as OptimizationObservation[])
        : payload.observation && typeof payload.observation === "object"
          ? [payload.observation as OptimizationObservation]
          : [];
      const combinedObservations = [...existingCampaign.observations, ...newObs];
      resultCampaign = await runCampaignViaPreferredRuntime({
        ...existingCampaign,
        observations: combinedObservations,
        humanReview: { status: "pending" },
        updatedAt: now,
      });
      provenance.push({
        sourceType: "experiment-record",
        sourceId: resultCampaign.campaignId,
        label: `Ask-Tell 实验结果反馈 (+${newObs.length} 组观测)`,
        timestamp: now,
        engine: resultCampaign.engine,
      });
    } else if (action === "review" || action === "review_recommendations") {
      if (!existingCampaign) {
        throw new Error("审核推荐条件需要已存在的优化轮次。");
      }
      const reviewInput = (payload.review && typeof payload.review === "object"
        ? payload.review
        : payload) as Partial<OptimizationHumanReview> & { recalculateOnReject?: boolean };
      const status: OptimizationHumanReview["status"] =
        reviewInput.status === "approved" || reviewInput.status === "rejected"
          ? reviewInput.status
          : "approved";
      const updated = applyCampaignHumanReview(existingCampaign, {
        status,
        selectedRanks: Array.isArray(reviewInput.selectedRanks)
          ? reviewInput.selectedRanks
          : existingCampaign.recommendations.map((r) => r.rank),
        reviewer: typeof reviewInput.reviewer === "string" ? reviewInput.reviewer : "实验负责人",
        note: typeof reviewInput.note === "string" ? reviewInput.note : undefined,
        recalculateOnReject: Boolean(reviewInput.recalculateOnReject ?? status === "rejected"),
      });
      resultCampaign =
        status === "rejected" && (reviewInput.recalculateOnReject ?? true)
          ? await runCampaignViaPreferredRuntime(updated)
          : updated;
      provenance.push({
        sourceType: "user-edit",
        sourceId: resultCampaign.campaignId,
        label: `人工审核 (${status === "approved" ? "已批准" : "驳回重算"})`,
        timestamp: now,
        note: reviewInput.note,
      });
    } else {
      // Default action: "run_campaign" | "optimize" | "recommend" | "ask"
      const matchedDesign =
        (payload.design && typeof payload.design === "object"
          ? (payload.design as DesignPlanPayload)
          : undefined) ??
        (experimentId ? snapshot.designs.find((d) => d.experimentId === experimentId) : undefined) ??
        snapshot.designs.at(-1);

      const matchedSpectrum =
        (payload.spectrum && typeof payload.spectrum === "object"
          ? (payload.spectrum as SpectrumQuantPayload)
          : undefined) ??
        (experimentId
          ? snapshot.spectrumResults.find((s) => s.experimentId === experimentId)
          : undefined) ??
        snapshot.spectrumResults.at(-1);

      let workingBase = existingCampaign;
      if (!workingBase && (matchedDesign || matchedSpectrum)) {
        if (matchedDesign) {
          const dIngest = ingestDesignPlanToCampaign(matchedDesign);
          workingBase = dIngest.campaign;
          provenance.push(dIngest.provenance);
        }
        if (matchedSpectrum) {
          const sIngest = ingestSpectrumPayloadToCampaign(matchedSpectrum, {
            campaign: workingBase,
            design: matchedDesign,
          });
          workingBase = sIngest.campaign;
          provenance.push(...sIngest.provenance);
        }
      }

      const variables: OptimizationVariable[] =
        Array.isArray(payload.variables) && payload.variables.length > 0
          ? (payload.variables as OptimizationVariable[])
          : workingBase?.variables && workingBase.variables.length > 0
            ? workingBase.variables
            : [
                { key: "temperatureC", label: "反应温度", kind: "continuous", unit: "°C", min: 50, max: 110 },
                { key: "durationMin", label: "反应时间", kind: "continuous", unit: "min", min: 30, max: 240 },
              ];

      const objectives: OptimizationObjective[] =
        Array.isArray(payload.objectives) && payload.objectives.length > 0
          ? (payload.objectives as OptimizationObjective[])
          : workingBase?.objectives && workingBase.objectives.length > 0
            ? workingBase.objectives
            : [
                { metric: "yieldPct", label: "目标产物产率 (Yield)", direction: "maximize", weight: 1.0, unit: "%" },
                { metric: "selectivityPct", label: "反应选择性 (Selectivity)", direction: "maximize", weight: 0.75, unit: "%" },
              ];

      const constraints: OptimizationConstraint[] = Array.isArray(payload.constraints)
        ? (payload.constraints as OptimizationConstraint[])
        : (workingBase?.constraints ?? []);

      const observations: OptimizationObservation[] = Array.isArray(payload.observations)
        ? (payload.observations as OptimizationObservation[])
        : (workingBase?.observations ?? []);

      const draft: OptimizationCampaignDraft = {
        campaignId:
          (typeof payload.campaignId === "string" && payload.campaignId.trim()) ||
          workingBase?.campaignId ||
          `camp-${experimentId || projectId}-${Date.now().toString(36)}`,
        projectId,
        ...(experimentId ? { experimentId } : {}),
        title:
          (typeof payload.title === "string" && payload.title.trim()) ||
          workingBase?.title ||
          "多目标贝叶斯优化轮次",
        engine: parseEngine(payload.engine, workingBase?.engine ?? "builtin-gp"),
        kernel: parseKernel(payload.kernel, workingBase?.kernel ?? "matern52"),
        acquisition: parseAcquisition(
          payload.acquisition,
          objectives.length,
          workingBase?.acquisition,
        ),
        batchSize:
          typeof payload.batchSize === "number" && payload.batchSize >= 1
            ? Math.trunc(payload.batchSize)
            : (workingBase?.batchSize ?? 4),
        seed:
          typeof payload.seed === "number"
            ? Math.trunc(payload.seed)
            : (workingBase?.seed ?? 20260601),
        variables,
        objectives,
        constraints,
        observations,
        humanReview: workingBase?.humanReview ?? { status: "pending" },
        createdAt: workingBase?.createdAt ?? now,
        updatedAt: now,
        warnings: [],
        ...(typeof payload.interactionFactorX === "string"
          ? { interactionFactorX: payload.interactionFactorX }
          : {}),
        ...(typeof payload.interactionFactorY === "string"
          ? { interactionFactorY: payload.interactionFactorY }
          : {}),
        ...(typeof payload.interactionObjectiveMetric === "string"
          ? { interactionObjectiveMetric: payload.interactionObjectiveMetric }
          : {}),
      };

      resultCampaign = await runCampaignViaPreferredRuntime(draft);
    }

    provenance.push({
      sourceType: "bo-engine",
      sourceId: resultCampaign.campaignId,
      label: resultCampaign.title,
      timestamp: resultCampaign.updatedAt,
      engine: `${resultCampaign.engine} (${resultCampaign.modelDiagnostics.engineExecutionMode})`,
      version: "2.0.0",
      note: resultCampaign.modelDiagnostics.engineNote,
    });

    if (shouldPersist) {
      await persistCampaignToProjectStore(projectId, resultCampaign);
    }

    const finishedAtMs = Date.now();
    const topRec = resultCampaign.recommendations[0];
    const topSummary = topRec
      ? `首选推荐 #1: ${Object.entries(topRec.inputs)
          .map(([k, v]) => `${k}=${v}`)
          .join(", ")}`
      : "暂无可用候选点";

    return {
      success: true,
      skillId: "optimization",
      action: action || "run_campaign",
      status:
        payload.requireHumanApproval === true && resultCampaign.humanReview.status === "pending"
          ? "waiting_approval"
          : "completed",
      data: resultCampaign,
      summary: `已完成贝叶斯寻优「${resultCampaign.title}」：训练样本 ${resultCampaign.modelDiagnostics.trainedObservationCount} 组，帕累托前沿 ${resultCampaign.paretoObservationIds.length} 点（HV=${resultCampaign.hypervolume.toFixed(2)}），生成 ${resultCampaign.recommendations.length} 组候选条件（${topSummary}）。`,
      warnings: resultCampaign.warnings.length > 0 ? resultCampaign.warnings : undefined,
      provenance,
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
    };
  } catch (err) {
    const finishedAtMs = Date.now();
    const message = err instanceof Error ? err.message : String(err);
    const fallback = createSuzukiMiyauraBenchmarkCampaign(projectId, experimentId);
    return {
      success: false,
      skillId: "optimization",
      action: action || "run_campaign",
      status: "failed",
      data: fallback,
      summary: `贝叶斯优化执行失败：${message}`,
      errors: [message],
      provenance: [],
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
    };
  }
}
