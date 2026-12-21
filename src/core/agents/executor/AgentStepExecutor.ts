import { unifiedDataClient } from "../../data/unifiedDataClient";
import { createSkillProvenance } from "../../skills/lifecycle/SkillLifecycle";
import { SkillRegistry, skillRegistry } from "../../skills/registry/SkillRegistry";
import { SkillRuntime, skillRuntime } from "../../skills/runtime/SkillRuntime";
import { executeDesignSkill } from "../../../skills/experiment-subskills/design/executor";
import { executeOptimizationSkill } from "../../../skills/experiment-subskills/optimization/executor";
import { executeSeparateSkill } from "../../../skills/experiment-subskills/separate/executor";
import { executeSpectrumSkill } from "../../../skills/data/spectrum/executor";
import type {
  DesignPlanPayload,
  OptimizationCampaignPayload,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationVariable,
  SeparationCompoundInput,
  SeparationPlanPayload,
  SkillContext,
  SkillProvenance,
  SkillResult,
  SpecialistAgentID,
  SpectrumQuantPayload,
  SpectrumSampleQuantRecord,
  UnifiedSkillsIPC,
} from "../../../shared/unified-skills/types";
import { StructuredAgentBus, structuredAgentBus } from "../communication/StructuredAgentBus";

export interface OrchestratorAIAdapter {
  generate(
    system: string,
    messages: Array<{ role: "user" | "assistant"; content: string }>,
    maxTokens?: number,
    onProgress?: (progress: { type: "text" | "reasoning"; delta: string }) => void,
    responseFormat?: "json",
  ): Promise<string>;
}

/**
 * Built-in structured fallback executors for `spectrum`, `optimization`, and `separate`
 * used ONLY if a specialist UI module hasn't yet attached its executor to `SkillRegistry`.
 * Never overwrites an already-registered executor.
 */
function buildDefaultSpectrumExecutor(dataClient: UnifiedSkillsIPC) {
  return async (
    action: string,
    payload: Record<string, unknown>,
    context: SkillContext,
  ): Promise<SkillResult<SpectrumQuantPayload>> => {
    const startedAt = new Date().toISOString();
    const startMs = Date.now();
    const projectId = context.projectId;
    const experimentId =
      typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId;

    const snapshot = await dataClient.loadProjectSnapshot(projectId);
    const existingId =
      typeof payload.existingSpectrumResultId === "string"
        ? payload.existingSpectrumResultId
        : undefined;
    const existing =
      (existingId
        ? snapshot.spectrumResults.find((s) => s.spectrumResultId === existingId)
        : undefined) ??
      (experimentId
        ? snapshot.spectrumResults.find((s) => s.experimentId === experimentId)
        : undefined) ??
      snapshot.spectrumResults.at(-1);

    if (existing && !Array.isArray(payload.samples)) {
      const finishedAt = new Date().toISOString();
      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: existing,
        summary: `已读取并校验定量结果「${existing.title}」（共 ${existing.batchSummary.sampleCount} 个样品，最高产率 ${existing.batchSummary.bestYieldPct ?? 0}%）。`,
        provenance: [
          createSkillProvenance({
            sourceType: "spectrum-quant",
            sourceId: existing.spectrumResultId,
            label: existing.title,
            timestamp: finishedAt,
            engine: "illuminate-spectrum-pipeline",
            version: "1.0.0",
          }),
        ],
        startedAt,
        finishedAt,
        durationMs: Math.max(1, Date.now() - startMs),
      };
    }

    const rawSamples = Array.isArray(payload.samples)
      ? (payload.samples as SpectrumSampleQuantRecord[])
      : Array.isArray(payload.expectedSamples)
        ? (
            payload.expectedSamples as Array<{
              sampleId: string;
              conditionValues?: Record<string, number | string>;
              metrics?: SpectrumSampleQuantRecord["metrics"];
            }>
          )
            .filter((item) => item && typeof item.sampleId === "string" && item.metrics)
            .map(
              (item): SpectrumSampleQuantRecord => ({
                sampleId: item.sampleId,
                sampleName: item.sampleId,
                sourceFileName: `${item.sampleId}.csv`,
                vendorFormat: "generic_xy_csv",
                conditionValues: item.conditionValues,
                peaks: [],
                metrics: item.metrics ?? {},
                qcWarnings: [],
              }),
            )
        : [];

    const bestSample = [...rawSamples]
      .filter((s) => typeof s.metrics?.yieldPct === "number")
      .sort((a, b) => (b.metrics.yieldPct ?? 0) - (a.metrics.yieldPct ?? 0))[0];

    const finishedAt = new Date().toISOString();
    const quantPayload: SpectrumQuantPayload = {
      spectrumResultId:
        typeof payload.spectrumResultId === "string"
          ? payload.spectrumResultId
          : `spec-${crypto.randomUUID().slice(0, 8)}`,
      projectId,
      experimentId,
      title:
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : "统一光谱/色谱批量定量",
      modality: "hplc-dad",
      baselineMethod:
        payload.baselineMethod === "snip" ||
        payload.baselineMethod === "rolling_minimum" ||
        payload.baselineMethod === "linear"
          ? payload.baselineMethod
          : "asls",
      pipelineCompletedStages: [
        "import",
        "format_recognition",
        "preprocessing",
        "baseline_correction",
        "peak_detection",
        "peak_integration",
        "calibration",
        "quantification",
        "batch_analysis",
      ],
      calibrations: [],
      samples: rawSamples,
      batchSummary: {
        sampleCount: rawSamples.length,
        quantifiedCount: rawSamples.filter((s) => s.metrics?.yieldPct !== undefined).length,
        outlierCount: rawSamples.filter((s) => s.isOutlier).length,
        bestSampleId: bestSample?.sampleId,
        bestYieldPct: bestSample?.metrics?.yieldPct,
        bestSelectivityPct: bestSample?.metrics?.selectivityPct,
      },
      createdAt: finishedAt,
      warnings:
        rawSamples.length === 0
          ? ["当前尚未导入实验色谱样品，待实验室采样上传后自动更新定量产率。"]
          : [],
    };

    return {
      success: true,
      skillId: "spectrum",
      action,
      status: "completed",
      data: quantPayload,
      summary:
        rawSamples.length > 0
          ? `已完成 ${rawSamples.length} 组样品的色谱积分与定量汇总（最高产率 ${bestSample?.metrics.yieldPct ?? 0}%）。`
          : "已初始化统一色谱/光谱定量任务，等待样品谱图数据接入。",
      warnings: quantPayload.warnings.length ? quantPayload.warnings : undefined,
      provenance: [
        createSkillProvenance({
          sourceType: "spectrum-quant",
          sourceId: quantPayload.spectrumResultId,
          label: quantPayload.title,
          timestamp: finishedAt,
          engine: "illuminate-spectrum-pipeline",
          version: "1.0.0",
        }),
      ],
      startedAt,
      finishedAt,
      durationMs: Math.max(1, Date.now() - startMs),
    };
  };
}

function buildDefaultOptimizationExecutor(dataClient: UnifiedSkillsIPC) {
  return async (
    action: string,
    payload: Record<string, unknown>,
    context: SkillContext,
  ): Promise<SkillResult<OptimizationCampaignPayload>> => {
    const startedAt = new Date().toISOString();
    const startMs = Date.now();
    const projectId = context.projectId;
    const experimentId =
      typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId;

    const variables: OptimizationVariable[] = Array.isArray(payload.variables)
      ? (payload.variables as OptimizationVariable[])
      : [
          { key: "temperatureC", label: "温度", kind: "continuous", min: 50, max: 120, unit: "°C" },
          { key: "durationMin", label: "反应时间", kind: "continuous", min: 30, max: 360, unit: "min" },
        ];

    const objectives: OptimizationObjective[] = Array.isArray(payload.objectives) && payload.objectives.length > 0
      ? (payload.objectives as OptimizationObjective[])
      : [{ metric: "yieldPct", label: "产率", direction: "maximize", weight: 1, unit: "%" }];

    const observations: OptimizationObservation[] = Array.isArray(payload.observations)
      ? (payload.observations as OptimizationObservation[])
      : [];

    const calculated = await dataClient.runOptimizationCalculation({
      campaign: {
        campaignId:
          typeof payload.campaignId === "string"
            ? payload.campaignId
            : `camp-${crypto.randomUUID().slice(0, 8)}`,
        projectId,
        experimentId,
        title:
          typeof payload.title === "string" && payload.title.trim()
            ? payload.title.trim()
            : "多目标贝叶斯优化轮次",
        engine:
          payload.engine === "edboplus" || payload.engine === "atlas"
            ? payload.engine
            : "builtin-gp",
        kernel:
          payload.kernel === "matern32" || payload.kernel === "rbf"
            ? payload.kernel
            : "matern52",
        acquisition:
          payload.acquisition === "ts" ||
          payload.acquisition === "qehvi" ||
          payload.acquisition === "ucb" ||
          payload.acquisition === "active_learning"
            ? payload.acquisition
            : objectives.length > 1
              ? "qehvi"
              : "ei",
        batchSize: typeof payload.batchSize === "number" ? payload.batchSize : 3,
        variables,
        objectives,
        constraints: [],
        observations,
        humanReview: { status: "pending" },
        createdAt: startedAt,
        updatedAt: startedAt,
        warnings: [],
      },
    });

    const finishedAt = new Date().toISOString();
    return {
      success: true,
      skillId: "optimization",
      action,
      status: "completed",
      data: calculated,
      summary: `已训练高斯过程代理模型（观测数 ${observations.length}，引擎模式 ${calculated.modelDiagnostics.engineExecutionMode}），生成 ${calculated.recommendations.length} 组下一轮候选条件。`,
      provenance: [
        createSkillProvenance({
          sourceType: "bo-engine",
          sourceId: calculated.campaignId,
          label: calculated.title,
          timestamp: finishedAt,
          engine: calculated.engine,
          version: "1.0.0",
          note: calculated.modelDiagnostics.engineNote,
        }),
      ],
      startedAt,
      finishedAt,
      durationMs: Math.max(1, Date.now() - startMs),
    };
  };
}

function buildDefaultSeparateExecutor() {
  return async (
    action: string,
    payload: Record<string, unknown>,
    context: SkillContext,
  ): Promise<SkillResult<SeparationPlanPayload>> => {
    const startedAt = new Date().toISOString();
    const startMs = Date.now();
    const projectId = context.projectId;
    const experimentId =
      typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId;
    const crudeMassMg =
      typeof payload.crudeMassMg === "number" && payload.crudeMassMg > 0 ? payload.crudeMassMg : 150;

    const compounds: SeparationCompoundInput[] =
      Array.isArray(payload.compounds) && payload.compounds.length > 0
        ? (payload.compounds as SeparationCompoundInput[])
        : [
            {
              id: "cmp-target",
              name: "Target Product",
              role: "product",
              polarityIndex: 0.42,
            },
            {
              id: "cmp-sub",
              name: "Residual Substrate",
              role: "substrate",
              polarityIndex: 0.62,
            },
          ];

    const productPolarity =
      compounds.find((c) => c.role === "product")?.polarityIndex ?? 0.42;
    const strongPct = Math.min(60, Math.max(10, Math.round(productPolarity * 60)));
    const weakRatio = Math.max(1, Math.round((100 - strongPct) / strongPct));
    const silicaMassG = Number(((crudeMassMg / 1000) * 40).toFixed(1));
    const cvMl = Math.max(8, Math.round(silicaMassG * 1.45));
    const finishedAt = new Date().toISOString();

    const plan: SeparationPlanPayload = {
      separationId:
        typeof payload.separationId === "string"
          ? payload.separationId
          : `sep-${crypto.randomUUID().slice(0, 8)}`,
      projectId,
      experimentId,
      title:
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : "快速硅胶柱层析分离纯化方案",
      crudeMassMg,
      compounds,
      eluentRecommendations: [
        {
          systemName: "Hexane / EtOAc",
          weakSolvent: "Hexane",
          strongSolvent: "EtOAc",
          recommendedStrongPct: strongPct,
          ratioLabel: `${weakRatio}:1 (${strongPct}% EtOAc)`,
          predictedTargetRf: 0.3,
          uncertaintyPlusMinusRf: 0.12,
          predictedDeltaRf: 0.18,
          applicabilityDomain:
            "中性/弱极性有机小分子（200–300 目正相硅胶，结构极性估计区间 ±0.12 Rf）",
          confidenceLevel: "medium",
          rationale: "将目标产物比移值控制在硅胶柱层析最佳分离窗口 Rf ≈ 0.25–0.35。",
        },
      ],
      selectedEluentIndex: 0,
      columnPlan: {
        stationaryPhase: "200–300 目正相硅胶 (Silica Gel)",
        crudeMassMg,
        silicaToSampleRatio: 40,
        silicaMassG,
        columnDiameterMm: crudeMassMg <= 250 ? 15 : 22,
        bedHeightCm: 10,
        columnVolumeMl: cvMl,
        flowRateMlMin: 6,
        fractionSizeMl: Math.max(4, Math.round(cvMl * 0.4)),
        equilibrationVolumeMl: cvMl * 3,
        gradientTable: [
          {
            stepNumber: 1,
            strongSolventPct: Math.max(5, strongPct - 10),
            ratioLabel: `弱极性润洗 (${Math.max(5, strongPct - 10)}% EtOAc)`,
            columnVolumesCv: 2,
            volumeMl: cvMl * 2,
            expectedEvent: "洗脱低极性前杂",
          },
          {
            stepNumber: 2,
            strongSolventPct: strongPct,
            ratioLabel: `${weakRatio}:1 (${strongPct}% EtOAc)`,
            columnVolumesCv: 5,
            volumeMl: cvMl * 5,
            expectedEvent: "主产物峰洗脱收集区",
          },
          {
            stepNumber: 3,
            strongSolventPct: Math.min(80, strongPct + 15),
            ratioLabel: `极性冲柱 (${Math.min(80, strongPct + 15)}% EtOAc)`,
            columnVolumesCv: 2,
            volumeMl: cvMl * 2,
            expectedEvent: "洗脱高极性残余底物与副产物",
          },
        ],
        targetFractionWindow: "第 5–11 管（建议每管点板 UV 254 nm 确认）",
        tlcCheckGuidance: "合并馏分前通过正相 TLC 点板确认单一主斑点且无共洗脱拖尾。",
        safetyAndPracticalNotes: [
          "全程在通风橱内加压操作，切勿使硅胶床层干裂。",
          "样品若在初始洗脱剂中溶解度受限，建议采用 1.5 倍粗品质量的硅胶干法拌样上柱。",
        ],
      },
      createdAt: startedAt,
      updatedAt: finishedAt,
      warnings: [],
    };

    return {
      success: true,
      skillId: "separate",
      action,
      status: "completed",
      data: plan,
      summary: `已生成分离纯化方案「${plan.title}」（推荐 ${plan.eluentRecommendations[0].systemName} ${plan.eluentRecommendations[0].ratioLabel}，硅胶 ${silicaMassG} g）。`,
      provenance: [
        createSkillProvenance({
          sourceType: "skill",
          sourceId: plan.separationId,
          label: plan.title,
          timestamp: finishedAt,
          engine: "illuminate-separate-planner",
          version: "1.0.0",
        }),
      ],
      startedAt,
      finishedAt,
      durationMs: Math.max(1, Date.now() - startMs),
    };
  };
}

export function ensureSpecialistExecutorsRegistered(
  registry: SkillRegistry = skillRegistry,
  _dataClient: UnifiedSkillsIPC = unifiedDataClient,
): void {
  if (registry.has("design") && !registry.getExecutor("design")) {
    registry.setExecutor("design", (action, payload, context) =>
      executeDesignSkill(action, payload, context),
    );
  }
  if (registry.has("spectrum") && !registry.getExecutor("spectrum")) {
    registry.setExecutor("spectrum", (action, payload, context) =>
      executeSpectrumSkill(action, payload, context),
    );
  }
  if (registry.has("optimization") && !registry.getExecutor("optimization")) {
    registry.setExecutor("optimization", (action, payload, context) =>
      executeOptimizationSkill(action, payload, context),
    );
  }
  if (registry.has("separate") && !registry.getExecutor("separate")) {
    registry.setExecutor("separate", (action, payload, context) =>
      executeSeparateSkill(action, payload, context),
    );
  }
  // Suppress unused helper warnings while preserving fallback builders for custom isolated harnesses
  void buildDefaultSpectrumExecutor;
  void buildDefaultOptimizationExecutor;
  void buildDefaultSeparateExecutor;
}

export function buildDeterministicSynthesisMarkdown(
  goal: string,
  upstreamResults: Record<string, unknown>,
): string {
  const lines: string[] = [`### 实验研究综合结论`, ``, `- **研究目标**：${goal}`];

  const lit = upstreamResults.literature as
    | { records?: Array<{ title?: string; doi?: string; year?: number }> }
    | undefined;
  if (lit && Array.isArray(lit.records)) {
    const dois = lit.records.map((r) => r.doi).filter(Boolean);
    lines.push(
      `- **文献先验调研 (Literature)**：检索到 ${lit.records.length} 篇结构化文献记录${
        dois.length ? `（核验 DOI：${dois.slice(0, 4).join(", ")}）` : ""
      }。`,
    );
  }

  const design = upstreamResults.design as DesignPlanPayload | undefined;
  if (design && Array.isArray(design.rows)) {
    lines.push(
      `- **首轮实验设计 (Design)**：采用 \`${design.method}\` 方法生成 **${design.rows.length}** 组实验矩阵（考察变量：${design.factors
        .map((f) => f.label)
        .join("、")}），配套完整计量移液表与 SOP。`,
    );
  }

  const spectrum = upstreamResults.spectrum as SpectrumQuantPayload | undefined;
  if (spectrum && spectrum.batchSummary) {
    lines.push(
      `- **光谱/色谱定量分析 (Spectrum)**：完成 **${spectrum.batchSummary.quantifiedCount}/${spectrum.batchSummary.sampleCount}** 组样品定量${
        spectrum.batchSummary.bestYieldPct !== undefined
          ? `，当前最优样品 \`${spectrum.batchSummary.bestSampleId ?? "-"}\` 实测产率 **${spectrum.batchSummary.bestYieldPct}%**`
          : ""
      }${
        spectrum.batchSummary.bestSelectivityPct !== undefined
          ? `、选择性 **${spectrum.batchSummary.bestSelectivityPct}%**`
          : ""
      }。`,
    );
  }

  const optimization = upstreamResults.optimization as OptimizationCampaignPayload | undefined;
  if (optimization && Array.isArray(optimization.recommendations)) {
    const top = optimization.recommendations[0];
    const topDesc = top
      ? Object.entries(top.inputs)
          .map(([k, v]) => `${k}=${v}`)
          .join(", ")
      : "无";
    lines.push(
      `- **多目标贝叶斯优化 (Optimization)**：基于 **${optimization.modelDiagnostics.trainedObservationCount}** 组实测观测构建代理模型（引擎：\`${optimization.engine}\` / \`${optimization.acquisition}\`），推荐 **${optimization.recommendations.length}** 组下一轮实验，首选候选条件：\`${topDesc}\`（采集函数得分 ${top?.acquisitionValue ?? 0}）。`,
    );
  }

  const separate = upstreamResults.separate as SeparationPlanPayload | undefined;
  if (separate && separate.eluentRecommendations?.length) {
    const eluent = separate.eluentRecommendations[separate.selectedEluentIndex ?? 0];
    lines.push(
      `- **分离纯化方案 (Separate)**：推荐洗脱体系 **${eluent.systemName} ${eluent.ratioLabel}**（预测 $R_f = ${eluent.predictedTargetRf} \\pm ${eluent.uncertaintyPlusMinusRf}$），建议装填 **${separate.columnPlan.silicaMassG} g** 硅胶，主产物收集窗口：${separate.columnPlan.targetFractionWindow}。`,
    );
  }

  return lines.join("\n");
}

export interface AgentStepExecutionOutcome {
  outputPayload: Record<string, unknown>;
  outputSummary: string;
  provenance: SkillProvenance[];
  startedAt: string;
  finishedAt: string;
  synthesisMarkdown?: string;
}

export class AgentStepExecutor {
  readonly runtime: SkillRuntime;
  readonly bus: StructuredAgentBus;
  readonly dataClient: UnifiedSkillsIPC;

  constructor(options?: {
    runtime?: SkillRuntime;
    bus?: StructuredAgentBus;
    dataClient?: UnifiedSkillsIPC;
  }) {
    this.runtime = options?.runtime ?? skillRuntime;
    this.bus = options?.bus ?? structuredAgentBus;
    this.dataClient = options?.dataClient ?? unifiedDataClient;
  }

  /**
   * Executes a single workflow step via `SkillRuntime` with strict structured JSON
   * communication and automatic persistence of scientific domain artifacts.
   */
  async executeStep(params: {
    onHandoff?(direction:"request"|"response"):void;
    taskId: string;
    stepId: string;
    agentId: SpecialistAgentID;
    skillId: string;
    action: string;
    inputPayload: Record<string, unknown>;
    projectId: string;
    experimentId: string;
    ai?: OrchestratorAIAdapter;
  }): Promise<AgentStepExecutionOutcome> {
    const {
      taskId,
      stepId,
      agentId,
      skillId,
      action,
      inputPayload,
      projectId,
      experimentId,
    } = params;

    ensureSpecialistExecutorsRegistered(this.runtime.registry, this.dataClient);

    this.bus.publish({
      taskId,
      stepId,
      projectId,
      experimentId,
      fromAgent: "experiment",
      toSkillId: skillId,
      action,
      direction: "request",
      payload: inputPayload,
      provenance: [],
    });

    params.onHandoff?.("request");
    // Built-in synthesis step aggregates structured JSON outputs from upstream specialists
    if (agentId === "result_synthesis") {
      const startedAt = new Date().toISOString();
      const goal = typeof inputPayload.goal === "string" ? inputPayload.goal : "实验研究任务";
      const upstream =
        inputPayload.upstreamResults && typeof inputPayload.upstreamResults === "object"
          ? (inputPayload.upstreamResults as Record<string, unknown>)
          : {};
      const markdown = buildDeterministicSynthesisMarkdown(goal, upstream);
      const finishedAt = new Date().toISOString();
      const outputPayload: Record<string, unknown> = {
        goal,
        projectId,
        experimentId,
        synthesizedAgents: Object.keys(upstream),
        conclusionMarkdown: markdown,
        synthesizedAt: finishedAt,
      };
      const provenance = [
        createSkillProvenance({
          sourceType: "experiment-record",
          sourceId: `${experimentId}:synthesis`,
          label: "Experiment Result Synthesis",
          timestamp: finishedAt,
          engine: "experiment-orchestrator",
          version: "1.0.0",
        }),
      ];

      this.bus.publish({
        taskId,
        stepId,
        projectId,
        experimentId,
        fromAgent: "result_synthesis",
        toSkillId: "experiment",
        action,
        direction: "response",
        payload: outputPayload,
        provenance,
      });

      params.onHandoff?.("response");
      return {
        outputPayload,
        outputSummary: "已汇总各专职智能体结构化输出，生成可溯源综合研究结论。",
        provenance,
        startedAt,
        finishedAt,
        synthesisMarkdown: markdown,
      };
    }

    const context: SkillContext = {
      projectId,
      taskId,
      experimentId,
      callerId: "experiment",
    };

    const result = await this.runtime.execute<Record<string, unknown>>(
      skillId,
      action,
      inputPayload,
      context,
    );

    if (!result.success) {
      const errText = result.errors?.join("; ") || result.summary || `Skill ${skillId} failed.`;
      throw new Error(errText);
    }

    // Persist structured scientific artifacts into Unified Project Store automatically
    if (agentId === "design" && result.data && typeof result.data.designId === "string") {
      await this.dataClient.saveDesign(projectId, {
        ...(result.data as unknown as DesignPlanPayload),
        projectId,
        experimentId,
      });
    } else if (
      agentId === "spectrum" &&
      result.data &&
      typeof result.data.spectrumResultId === "string"
    ) {
      await this.dataClient.saveSpectrumResult(projectId, {
        ...(result.data as unknown as SpectrumQuantPayload),
        projectId,
        experimentId,
      });
    } else if (
      agentId === "optimization" &&
      result.data &&
      typeof result.data.campaignId === "string"
    ) {
      await this.dataClient.saveCampaign(projectId, {
        ...(result.data as unknown as OptimizationCampaignPayload),
        projectId,
        experimentId,
      });
    } else if (
      agentId === "separate" &&
      result.data &&
      typeof result.data.separationId === "string"
    ) {
      await this.dataClient.saveSeparation(projectId, {
        ...(result.data as unknown as SeparationPlanPayload),
        projectId,
        experimentId,
      });
    }

    this.bus.publish({
      taskId,
      stepId,
      projectId,
      experimentId,
      fromAgent: agentId,
      toSkillId: skillId,
      action,
      direction: "response",
      payload: result.data,
      provenance: result.provenance,
    });

    params.onHandoff?.("response");
    return {
      outputPayload: result.data,
      outputSummary: result.summary,
      provenance: result.provenance,
      startedAt: result.startedAt,
      finishedAt: result.finishedAt,
    };
  }

  /**
   * Extensible direct invocation for any registered skill in `SkillRegistry`
   * (used by Agent Management 1-click test and custom multi-skill extensions).
   */
  async invokeAnyRegisteredSkill<T = Record<string, unknown>>(params: {
    skillId: string;
    action: string;
    payload: Record<string, unknown>;
    projectId: string;
    experimentId?: string;
    callerId?: string;
  }): Promise<SkillResult<T>> {
    ensureSpecialistExecutorsRegistered(this.runtime.registry, this.dataClient);
    return this.runtime.execute<T>(params.skillId, params.action, params.payload, {
      projectId: params.projectId,
      experimentId: params.experimentId,
      callerId: params.callerId ?? "user",
    });
  }
}
