import {
  generateDesignPlan,
  parseNaturalLanguageDesignGoal,
  parseNaturalLanguageDesignGoalWithAI,
  recalculateDesignPlan,
  type DesignAIAdapter,
} from "../../../shared/unified-skills/doe-engine";
import type {
  DesignFactor,
  DesignPlanPayload,
  DesignPlanRequest,
  DoEMethod,
  FixedConditionItem,
  ReagentSpec,
  SkillContext,
  SkillResult,
  UnifiedProjectScientificSnapshot,
  UnifiedSkillsIPC,
} from "../../../shared/unified-skills/types";

const LOCAL_STORAGE_PREFIX = "illuminate:unified-project:v2:";

function getWindowUnifiedSkills(): UnifiedSkillsIPC | undefined {
  if (typeof window === "undefined") return undefined;
  const win = window as unknown as {
    illuminate?: { unifiedSkills?: UnifiedSkillsIPC };
  };
  return win.illuminate?.unifiedSkills;
}

function readLocalSnapshot(projectId: string): UnifiedProjectScientificSnapshot {
  const empty: UnifiedProjectScientificSnapshot = {
    schemaVersion: 2,
    projectId,
    tasks: [],
    experiments: [],
    designs: [],
    spectrumResults: [],
    separations: [],
    campaigns: [],
    updatedAt: new Date().toISOString(),
  };
  if (typeof window === "undefined" || !window.localStorage) return empty;
  try {
    const raw = window.localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${projectId}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<UnifiedProjectScientificSnapshot>;
    return {
      ...empty,
      ...parsed,
      schemaVersion: 2,
      projectId,
      designs: Array.isArray(parsed.designs) ? parsed.designs : [],
      separations: Array.isArray(parsed.separations) ? parsed.separations : [],
      spectrumResults: Array.isArray(parsed.spectrumResults) ? parsed.spectrumResults : [],
      campaigns: Array.isArray(parsed.campaigns) ? parsed.campaigns : [],
      experiments: Array.isArray(parsed.experiments) ? parsed.experiments : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    };
  } catch {
    return empty;
  }
}

function writeLocalSnapshot(snapshot: UnifiedProjectScientificSnapshot): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_STORAGE_PREFIX}${snapshot.projectId}`,
      JSON.stringify(snapshot),
    );
  } catch {
    // Ignore storage quota errors in ephemeral preview environments
  }
}

export async function persistDesignToProjectStore(
  projectId: string,
  design: DesignPlanPayload,
): Promise<UnifiedProjectScientificSnapshot> {
  const effectiveProjectId = projectId.trim() || design.projectId || "default";
  const normalizedDesign: DesignPlanPayload = {
    ...design,
    projectId: effectiveProjectId,
    updatedAt: new Date().toISOString(),
  };

  const ipc = getWindowUnifiedSkills();
  let snapshot: UnifiedProjectScientificSnapshot;
  if (ipc?.saveDesign) {
    snapshot = await ipc.saveDesign(effectiveProjectId, normalizedDesign);
    writeLocalSnapshot(snapshot);
  } else {
    const current = readLocalSnapshot(effectiveProjectId);
    const idx = current.designs.findIndex((item) => item.designId === normalizedDesign.designId);
    const nextDesigns =
      idx >= 0
        ? current.designs.map((item, i) => (i === idx ? normalizedDesign : item))
        : [normalizedDesign, ...current.designs];
    snapshot = {
      ...current,
      designs: nextDesigns,
      updatedAt: normalizedDesign.updatedAt,
    };
    writeLocalSnapshot(snapshot);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:unified-data-changed", {
        detail: {
          projectId: effectiveProjectId,
          kind: "design",
          designId: normalizedDesign.designId,
          experimentId: normalizedDesign.experimentId,
        },
      }),
    );
  }

  return snapshot;
}

export async function loadProjectDesigns(projectId: string): Promise<DesignPlanPayload[]> {
  const effectiveProjectId = projectId.trim() || "default";
  const ipc = getWindowUnifiedSkills();
  if (ipc?.loadProjectSnapshot) {
    try {
      const snap = await ipc.loadProjectSnapshot(effectiveProjectId);
      return snap.designs ?? [];
    } catch {
      return readLocalSnapshot(effectiveProjectId).designs;
    }
  }
  return readLocalSnapshot(effectiveProjectId).designs;
}

const VALID_METHODS: ReadonlySet<string> = new Set([
  "full_factorial",
  "fractional_factorial",
  "plackett_burman",
  "latin_hypercube",
  "sobol",
]);

export async function executeDesignSkill(
  action: string,
  payload: Record<string, unknown>,
  context: SkillContext,
  options?: { ai?: DesignAIAdapter; persist?: boolean },
): Promise<SkillResult<DesignPlanPayload>> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const projectId =
    (typeof payload.projectId === "string" && payload.projectId.trim()) ||
    context.projectId ||
    "default";

  try {
    let plan: DesignPlanPayload;

    if (action === "recalculate" && payload.plan && typeof payload.plan === "object") {
      plan = recalculateDesignPlan(payload.plan as DesignPlanPayload);
    } else {
      const promptText =
        typeof payload.objectiveText === "string"
          ? payload.objectiveText
          : typeof payload.goal === "string"
            ? payload.goal
            : typeof payload.prompt === "string"
              ? payload.prompt
              : "";

      const providedFactors = Array.isArray(payload.factors)
        ? (payload.factors as DesignFactor[])
        : [];

      let baseRequest: DesignPlanRequest;
      if (providedFactors.length > 0) {
        const method: DoEMethod =
          typeof payload.method === "string" && VALID_METHODS.has(payload.method)
            ? (payload.method as DoEMethod)
            : "latin_hypercube";
        baseRequest = {
          projectId,
          experimentId:
            typeof payload.experimentId === "string"
              ? payload.experimentId
              : context.experimentId,
          title:
            typeof payload.title === "string" && payload.title.trim()
              ? payload.title.trim()
              : promptText || "首轮实验设计 (Initial DoE)",
          objectiveText: promptText || undefined,
          reactionSmilesOrSummary:
            typeof payload.reactionSmilesOrSummary === "string"
              ? payload.reactionSmilesOrSummary
              : undefined,
          method,
          factors: providedFactors,
          fixedConditions: Array.isArray(payload.fixedConditions)
            ? (payload.fixedConditions as FixedConditionItem[])
            : [],
          reagents: Array.isArray(payload.reagents)
            ? (payload.reagents as ReagentSpec[])
            : undefined,
          referenceScaleMmol:
            typeof payload.referenceScaleMmol === "number" ? payload.referenceScaleMmol : 0.2,
          totalVolumeUl:
            typeof payload.totalVolumeUl === "number" ? payload.totalVolumeUl : 2000,
          sampleCount: typeof payload.sampleCount === "number" ? payload.sampleCount : undefined,
          fractionPower:
            typeof payload.fractionPower === "number" ? payload.fractionPower : undefined,
          centerPoints:
            typeof payload.centerPoints === "number" ? payload.centerPoints : undefined,
          replicates: typeof payload.replicates === "number" ? payload.replicates : undefined,
          randomize: typeof payload.randomize === "boolean" ? payload.randomize : true,
          seed: typeof payload.seed === "number" ? payload.seed : 42,
        };
      } else {
        const nlSource = promptText || (typeof payload.title === "string" ? payload.title : "首轮条件探索");
        baseRequest = options?.ai
          ? await parseNaturalLanguageDesignGoalWithAI(nlSource, options.ai, projectId)
          : parseNaturalLanguageDesignGoal(nlSource, projectId);

        if (typeof payload.experimentId === "string" || context.experimentId) {
          baseRequest.experimentId =
            (typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId);
        }
        if (typeof payload.method === "string" && VALID_METHODS.has(payload.method)) {
          baseRequest.method = payload.method as DoEMethod;
        }
        if (typeof payload.sampleCount === "number") {
          baseRequest.sampleCount = payload.sampleCount;
        }
        if (typeof payload.centerPoints === "number") {
          baseRequest.centerPoints = payload.centerPoints;
        }
        if (typeof payload.replicates === "number") {
          baseRequest.replicates = payload.replicates;
        }
        if (typeof payload.seed === "number") {
          baseRequest.seed = payload.seed;
        }
      }

      plan = generateDesignPlan(baseRequest);
    }

    if (options?.persist) {
      await persistDesignToProjectStore(projectId, plan);
    }

    const finishedAtMs = Date.now();
    return {
      success: true,
      skillId: "design",
      action: action || "generate_plan",
      status: "completed",
      data: plan,
      summary: `已生成首轮实验设计「${plan.title}」（方法：${plan.method}，共 ${plan.rows.length} 组运行，含完整移液配比与 SOP）。`,
      warnings: plan.warnings.length > 0 ? plan.warnings : undefined,
      provenance: [
        {
          sourceType: "doe-matrix",
          sourceId: plan.designId,
          label: plan.title,
          timestamp: plan.updatedAt,
          engine: "illuminate-doe-engine",
          version: "2.0.0",
          note: plan.resolutionNote,
        },
      ],
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
    };
  } catch (err) {
    const finishedAtMs = Date.now();
    const message = err instanceof Error ? err.message : String(err);
    const fallback = generateDesignPlan(parseNaturalLanguageDesignGoal("默认首轮实验", projectId));
    return {
      success: false,
      skillId: "design",
      action: action || "generate_plan",
      status: "failed",
      data: fallback,
      summary: `首轮实验设计生成失败：${message}`,
      errors: [message],
      provenance: [],
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
    };
  }
}
