import { validateStructuredPayload } from "../../skills/schemas/skillSchemas";
import type {
  DesignPlanPayload,
  ExperimentWorkflowStep,
  OptimizationCampaignPayload,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationVariable,
  SeparationCompoundInput,
  SeparationPlanPayload,
  SkillProvenance,
  SpecialistAgentID,
  SpectrumQuantPayload,
  UnifiedProjectScientificSnapshot,
} from "../../../shared/unified-skills/types";

export interface StructuredAgentMessage {
  readonly messageId: string;
  readonly taskId: string;
  readonly stepId: string;
  readonly projectId: string;
  readonly experimentId: string;
  readonly fromAgent: "experiment" | SpecialistAgentID;
  readonly toSkillId: string;
  readonly action: string;
  readonly direction: "request" | "response";
  readonly payload: Record<string, unknown>;
  readonly provenance: SkillProvenance[];
  readonly timestamp: string;
}

type AgentBusListener = (message: StructuredAgentMessage) => void;

/**
 * Strictly typed JSON communication bus for Multi-Agent Experiment Orchestration.
 * Rejects raw natural-language string concatenation payloads and preserves audit provenance.
 */
export class StructuredAgentBus {
  private readonly history: StructuredAgentMessage[] = [];
  private readonly listeners = new Set<AgentBusListener>();
  private readonly maxHistory: number;

  constructor(options: { maxHistory?: number } = {}) {
    this.maxHistory = options.maxHistory ?? 500;
  }

  publish(input: Omit<StructuredAgentMessage, "messageId" | "timestamp"> & { timestamp?: string }): StructuredAgentMessage {
    const validatedPayload = validateStructuredPayload(input.payload, {
      direction: input.direction === "request" ? "input" : "output",
      skillId: input.toSkillId,
    });

    const envelope: StructuredAgentMessage = {
      messageId: crypto.randomUUID(),
      taskId: input.taskId,
      stepId: input.stepId,
      projectId: input.projectId,
      experimentId: input.experimentId,
      fromAgent: input.fromAgent,
      toSkillId: input.toSkillId,
      action: input.action,
      direction: input.direction,
      payload: structuredClone(validatedPayload),
      provenance: [...input.provenance],
      timestamp: input.timestamp ?? new Date().toISOString(),
    };

    this.history.push(envelope);
    if (this.history.length > this.maxHistory) {
      this.history.splice(0, this.history.length - this.maxHistory);
    }

    for (const listener of this.listeners) {
      try {
        listener(envelope);
      } catch {
        // Keep bus resilient to observer errors
      }
    }

    return envelope;
  }

  listMessages(filter?: { taskId?: string; projectId?: string }): StructuredAgentMessage[] {
    return this.history.filter((msg) => {
      if (filter?.taskId && msg.taskId !== filter.taskId) return false;
      if (filter?.projectId && msg.projectId !== filter.projectId) return false;
      return true;
    });
  }

  subscribe(listener: AgentBusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.history.length = 0;
  }
}

export const structuredAgentBus = new StructuredAgentBus();

/**
 * Builds strictly structured JSON input payloads for each specialist agent
 * from completed upstream steps and the project's `UnifiedProjectScientificSnapshot`.
 */
export function buildStructuredStepInput(params: {
  agentId: SpecialistAgentID;
  goal: string;
  projectId: string;
  experimentId: string;
  completedSteps: readonly ExperimentWorkflowStep[];
  snapshot: UnifiedProjectScientificSnapshot;
  seedInput?: Record<string, unknown>;
}): { skillId: string; action: string; payload: Record<string, unknown> } {
  const { agentId, goal, projectId, experimentId, completedSteps, snapshot, seedInput } = params;

  const findUpstreamOutput = (targetAgent: SpecialistAgentID): Record<string, unknown> | undefined => {
    for (let i = completedSteps.length - 1; i >= 0; i--) {
      const step = completedSteps[i];
      if (step.agentId === targetAgent && step.status === "completed" && step.outputPayload) {
        return step.outputPayload;
      }
    }
    return undefined;
  };

  const literatureOut = findUpstreamOutput("literature");
  const designOut =
    (findUpstreamOutput("design") as DesignPlanPayload | undefined) ??
    snapshot.designs.find((d) => d.experimentId === experimentId) ??
    snapshot.designs.at(-1);
  const spectrumOut =
    (findUpstreamOutput("spectrum") as SpectrumQuantPayload | undefined) ??
    snapshot.spectrumResults.find((s) => s.experimentId === experimentId) ??
    snapshot.spectrumResults.at(-1);
  const optimizationOut =
    (findUpstreamOutput("optimization") as OptimizationCampaignPayload | undefined) ??
    snapshot.campaigns.find((c) => c.experimentId === experimentId) ??
    snapshot.campaigns.at(-1);
  const separateOut =
    (findUpstreamOutput("separate") as SeparationPlanPayload | undefined) ??
    snapshot.separations.find((s) => s.experimentId === experimentId) ??
    snapshot.separations.at(-1);

  switch (agentId) {
    case "literature": {
      return {
        skillId: "literature",
        action: "search_reaction_context",
        payload: {
          projectId,
          experimentId,
          query: goal,
          limit: 6,
          verifyDois: true,
          ...(seedInput ?? {}),
        },
      };
    }

    case "design": {
      const litRecords = Array.isArray(literatureOut?.records) ? literatureOut.records : [];
      const litDois = litRecords
        .map((item) => (item && typeof item === "object" ? (item as { doi?: unknown }).doi : undefined))
        .filter((doi): doi is string => typeof doi === "string" && doi.length > 0);
      return {
        skillId: "design",
        action: "generate_plan",
        payload: {
          projectId,
          experimentId,
          objectiveText: goal,
          method: "latin_hypercube",
          sampleCount: 8,
          centerPoints: 1,
          randomize: true,
          seed: 42,
          literatureContext: {
            recordCount: litRecords.length,
            verifiedDois: litDois,
            records: litRecords,
          },
          ...(seedInput ?? {}),
        },
      };
    }

    case "spectrum": {
      const conditionMap = Object.fromEntries(
        (designOut?.rows ?? []).map((row) => [row.sampleId, row.factorValues]),
      );
      return {
        skillId: "spectrum",
        action: "quantify_for_optimization",
        payload: {
          projectId,
          experimentId,
          title: `${designOut?.title ?? "实验批次"} · 色谱/光谱定量`,
          ...(designOut?.designId ? { designId: designOut.designId } : {}),
          ...(Object.keys(conditionMap).length > 0 ? { conditionMap } : {}),
          ...(spectrumOut?.spectrumResultId
            ? { existingSpectrumResultId: spectrumOut.spectrumResultId }
            : {}),
          baselineMethod: "asls",
          ...(seedInput ?? {}),
        },
      };
    }

    case "optimization": {
      // Join Design factor definitions + Spectrum quantified yields/selectivities by sampleId!
      const variables: OptimizationVariable[] = (designOut?.factors ?? []).map((factor) => ({
        key: factor.key,
        label: factor.label,
        kind: factor.kind,
        unit: factor.unit,
        min: factor.min,
        max: factor.max,
        ...(factor.kind === "categorical" && factor.levels
          ? { categories: factor.levels.map(String) }
          : {}),
      }));

      const designRowBySample = new Map(
        (designOut?.rows ?? []).map((row) => [row.sampleId, row.factorValues]),
      );

      const observations: OptimizationObservation[] = [];
      if (spectrumOut?.samples?.length) {
        for (const sample of spectrumOut.samples) {
          const conditionValues = {
            ...(designRowBySample.get(sample.sampleId) ?? {}),
            ...(sample.conditionValues ?? {}),
          };
          const outputs: Record<string, number> = {};
          if (typeof sample.metrics.yieldPct === "number") {
            outputs.yieldPct = sample.metrics.yieldPct;
          }
          if (typeof sample.metrics.selectivityPct === "number") {
            outputs.selectivityPct = sample.metrics.selectivityPct;
          }
          if (typeof sample.metrics.conversionPct === "number") {
            outputs.conversionPct = sample.metrics.conversionPct;
          }
          if (typeof sample.metrics.durationMin === "number") {
            outputs.durationMin = sample.metrics.durationMin;
          }
          if (Object.keys(outputs).length > 0) {
            observations.push({
              observationId: `obs-${sample.sampleId}`,
              sampleId: sample.sampleId,
              roundNumber: 1,
              inputs: conditionValues,
              outputs,
              feasible: !sample.isOutlier,
              source: "spectrum",
              sourceRecordId: spectrumOut.spectrumResultId,
              recordedAt: spectrumOut.createdAt,
            });
          }
        }
      } else {
        const exp = snapshot.experiments.find((e) => e.experimentId === experimentId);
        for (const sample of exp?.samples ?? []) {
          if (sample.measuredMetrics && Object.keys(sample.measuredMetrics).length > 0) {
            observations.push({
              observationId: `obs-${sample.sampleId}`,
              sampleId: sample.sampleId,
              roundNumber: sample.roundNumber,
              inputs: { ...sample.conditionValues },
              outputs: { ...sample.measuredMetrics },
              feasible: true,
              source: "spectrum",
              sourceRecordId: sample.spectrumResultId,
              recordedAt: sample.updatedAt,
            });
          }
        }
      }

      const hasSelectivity = observations.some((o) => typeof o.outputs.selectivityPct === "number");
      const objectives: OptimizationObjective[] = [
        { metric: "yieldPct", label: "目标产物产率", direction: "maximize", weight: 1, unit: "%" },
        ...(hasSelectivity
          ? [
              {
                metric: "selectivityPct",
                label: "反应选择性",
                direction: "maximize" as const,
                weight: 0.8,
                unit: "%",
              },
            ]
          : []),
      ];

      return {
        skillId: "optimization",
        action: "recommend_next_round",
        payload: {
          projectId,
          experimentId,
          title: `${designOut?.title ?? "实验项目"} · 多目标贝叶斯优化`,
          engine: "builtin-gp",
          kernel: "matern52",
          acquisition: objectives.length > 1 ? "qehvi" : "ei",
          batchSize: 3,
          designId: designOut?.designId,
          spectrumResultId: spectrumOut?.spectrumResultId,
          variables,
          objectives,
          observations,
          ...(seedInput ?? {}),
        },
      };
    }

    case "separate": {
      const isHmfGoal = /(hmf|dff|羟甲基糠醛|甲酰基呋喃)/i.test(goal);
      const isBenzophenoneGoal = /(二苯甲酮|二苯甲醇|benzophenone|benzhydrol)/i.test(goal);
      const defaultCompounds: SeparationCompoundInput[] = isHmfGoal
        ? [
            {
              id: "cmp-dff",
              name: "2,5-Diformylfuran (DFF)",
              role: "product",
              smiles: "O=CC1=CC=C(C=O)O1",
              molecularWeight: 124.09,
              polarityIndex: 0.41,
            },
            {
              id: "cmp-hmf",
              name: "5-Hydroxymethylfurfural (HMF)",
              role: "substrate",
              smiles: "OCC1=CC=C(C=O)O1",
              molecularWeight: 126.11,
              polarityIndex: 0.64,
            },
          ]
        : isBenzophenoneGoal
          ? [
              {
                id: "cmp-bzh",
                name: "Benzhydrol (二苯甲醇)",
                role: "product",
                smiles: "OC(C1=CC=CC=C1)C2=CC=CC=C2",
                molecularWeight: 184.23,
                polarityIndex: 0.38,
              },
              {
                id: "cmp-bzp",
                name: "Benzophenone (二苯甲酮)",
                role: "substrate",
                smiles: "O=C(C1=CC=CC=C1)C2=CC=CC=C2",
                molecularWeight: 182.22,
                polarityIndex: 0.24,
              },
            ]
          : (designOut?.reagents ?? [])
              .filter((r) => r.role === "substrate" || r.role === "reagent")
              .slice(0, 3)
              .map((r, idx) => ({
                id: `cmp-${r.code}-${idx}`,
                name: r.name,
                role: idx === 0 ? ("substrate" as const) : ("impurity" as const),
                smiles: r.smiles,
                molecularWeight: r.molecularWeight,
              }));

      return {
        skillId: "separate",
        action: "plan_purification",
        payload: {
          projectId,
          experimentId,
          title: `${designOut?.title ?? "反应粗产物"} · 分离纯化方案`,
          crudeMassMg: 150,
          compounds: defaultCompounds,
          bestObservedYieldPct: spectrumOut?.batchSummary?.bestYieldPct,
          topRecommendedCandidate: optimizationOut?.recommendations?.[0] ?? null,
          ...(seedInput ?? {}),
        },
      };
    }

    case "result_synthesis": {
      return {
        skillId: "experiment",
        action: "synthesize_results",
        payload: {
          projectId,
          experimentId,
          goal,
          upstreamResults: {
            ...(literatureOut ? { literature: literatureOut } : {}),
            ...(designOut ? { design: designOut } : {}),
            ...(spectrumOut ? { spectrum: spectrumOut } : {}),
            ...(optimizationOut ? { optimization: optimizationOut } : {}),
            ...(separateOut ? { separate: separateOut } : {}),
          },
          ...(seedInput ?? {}),
        },
      };
    }
  }
}
