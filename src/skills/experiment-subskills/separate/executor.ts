import {
  analyzeTlcImagePixels,
  buildSeparationPlanPayload,
  createCalibrationTlcPlatePixels,
  enrichCompoundWithSmilesAnalysis,
  evaluateSeparationFeedback,
  SEPARATION_PRESET_SYSTEMS,
  type RawRgbaImageInput,
} from "../../../shared/unified-skills/separate-engine";
import type {
  SeparationCompoundInput,
  SeparationOutcomeFeedback,
  SeparationPlanPayload,
  SkillContext,
  SkillResult,
  TlcPlateAnalysis,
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
    // Ignore storage quota limitations in preview contexts
  }
}

export async function persistSeparationToProjectStore(
  projectId: string,
  separation: SeparationPlanPayload,
): Promise<UnifiedProjectScientificSnapshot> {
  const effectiveProjectId = projectId.trim() || separation.projectId || "default";
  const normalized: SeparationPlanPayload = {
    ...separation,
    projectId: effectiveProjectId,
    updatedAt: new Date().toISOString(),
  };

  const ipc = getWindowUnifiedSkills();
  let snapshot: UnifiedProjectScientificSnapshot;
  if (ipc?.saveSeparation) {
    snapshot = await ipc.saveSeparation(effectiveProjectId, normalized);
    writeLocalSnapshot(snapshot);
  } else {
    const current = readLocalSnapshot(effectiveProjectId);
    const idx = current.separations.findIndex((s) => s.separationId === normalized.separationId);
    const nextSeparations =
      idx >= 0
        ? current.separations.map((s, i) => (i === idx ? normalized : s))
        : [normalized, ...current.separations];
    snapshot = {
      ...current,
      separations: nextSeparations,
      updatedAt: normalized.updatedAt,
    };
    writeLocalSnapshot(snapshot);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:unified-data-changed", {
        detail: {
          projectId: effectiveProjectId,
          kind: "separation",
          separationId: normalized.separationId,
          experimentId: normalized.experimentId,
        },
      }),
    );
  }

  return snapshot;
}

export async function loadProjectSeparations(projectId: string): Promise<SeparationPlanPayload[]> {
  const effectiveProjectId = projectId.trim() || "default";
  const ipc = getWindowUnifiedSkills();
  if (ipc?.loadProjectSnapshot) {
    try {
      const snap = await ipc.loadProjectSnapshot(effectiveProjectId);
      return snap.separations ?? [];
    } catch {
      return readLocalSnapshot(effectiveProjectId).separations;
    }
  }
  return readLocalSnapshot(effectiveProjectId).separations;
}

function inferCompoundsFromPromptText(promptText: string): {
  title: string;
  crudeMassMg: number;
  compounds: SeparationCompoundInput[];
} {
  const massMatch = promptText.match(/(\d+(?:\.\d+)?)\s*(g|mg|毫克|克)/i);
  let crudeMassMg = 300;
  if (massMatch) {
    const val = Number(massMatch[1]);
    const unit = massMatch[2].toLowerCase();
    crudeMassMg = unit === "g" || unit === "克" ? Math.round(val * 1000) : Math.round(val);
  }

  if (/二苯甲酮|二苯甲醇|benzophenone|benzhydrol|光还原/i.test(promptText)) {
    const p = SEPARATION_PRESET_SYSTEMS[1];
    return {
      title: p.title,
      crudeMassMg: massMatch ? crudeMassMg : p.crudeMassMg,
      compounds: p.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c })),
    };
  }
  if (/buchwald|吗啉|芳胺|偶联|morpholine/i.test(promptText)) {
    const p = SEPARATION_PRESET_SYSTEMS[2];
    return {
      title: p.title,
      crudeMassMg: massMatch ? crudeMassMg : p.crudeMassMg,
      compounds: p.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c })),
    };
  }
  const p = SEPARATION_PRESET_SYSTEMS[0];
  return {
    title: p.title,
    crudeMassMg: massMatch ? crudeMassMg : p.crudeMassMg,
    compounds: p.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c })),
  };
}

export async function executeSeparateSkill(
  action: string,
  payload: Record<string, unknown>,
  context: SkillContext,
  options?: { persist?: boolean },
): Promise<SkillResult<SeparationPlanPayload>> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const projectId =
    (typeof payload.projectId === "string" && payload.projectId.trim()) ||
    context.projectId ||
    "default";

  try {
    const promptText =
      typeof payload.goal === "string"
        ? payload.goal
        : typeof payload.prompt === "string"
          ? payload.prompt
          : typeof payload.title === "string"
            ? payload.title
            : "";

    const inferred = inferCompoundsFromPromptText(promptText);
    const compounds =
      Array.isArray(payload.compounds) && payload.compounds.length > 0
        ? (payload.compounds as SeparationCompoundInput[]).map(enrichCompoundWithSmilesAnalysis)
        : inferred.compounds;

    const crudeMassMg =
      typeof payload.crudeMassMg === "number" && payload.crudeMassMg > 0
        ? payload.crudeMassMg
        : inferred.crudeMassMg;

    let tlc: TlcPlateAnalysis | undefined =
      payload.tlc && typeof payload.tlc === "object"
        ? (payload.tlc as TlcPlateAnalysis)
        : undefined;
    let isSyntheticTlc = false;

    if (
      !tlc &&
      payload.tlcImagePixels &&
      typeof payload.tlcImagePixels === "object"
    ) {
      tlc = analyzeTlcImagePixels(payload.tlcImagePixels as RawRgbaImageInput, {
        imageName:
          typeof payload.imageName === "string" ? payload.imageName : "Uploaded TLC Plate",
        eluentSystem:
          typeof payload.eluentSystem === "string" ? payload.eluentSystem : "Hexane / EtOAc",
        eluentRatio: typeof payload.eluentRatio === "string" ? payload.eluentRatio : "2 : 1",
        compounds,
      });
    } else if (!tlc && payload.useCalibrationFixture === true) {
      const fixture = createCalibrationTlcPlatePixels();
      isSyntheticTlc = true;
      tlc = analyzeTlcImagePixels(fixture, {
        imageName: fixture.label,
        eluentSystem: "Hexane / EtOAc",
        eluentRatio: "2 : 1 (33% EtOAc)",
        compounds,
      });
    }

    let feedback: SeparationOutcomeFeedback | undefined =
      payload.feedback && typeof payload.feedback === "object"
        ? (payload.feedback as SeparationOutcomeFeedback)
        : undefined;

    if (action === "record_feedback" && typeof payload.issueEncountered === "string") {
      feedback = evaluateSeparationFeedback({
        crudeMassMg,
        isolatedMassMg:
          typeof payload.isolatedMassMg === "number" ? payload.isolatedMassMg : undefined,
        isolatedPurityPct:
          typeof payload.isolatedPurityPct === "number" ? payload.isolatedPurityPct : undefined,
        observedTargetFractionRange:
          typeof payload.observedTargetFractionRange === "string"
            ? payload.observedTargetFractionRange
            : undefined,
        issueEncountered: payload.issueEncountered as SeparationOutcomeFeedback["issueEncountered"],
        notes: typeof payload.notes === "string" ? payload.notes : undefined,
      });
    }

    const separation = buildSeparationPlanPayload({
      separationId: typeof payload.separationId === "string" ? payload.separationId : undefined,
      projectId,
      experimentId:
        typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId,
      title:
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : inferred.title,
      crudeMassMg,
      compounds,
      tlc,
      selectedEluentIndex:
        typeof payload.selectedEluentIndex === "number" ? payload.selectedEluentIndex : 0,
      feedback,
      isSyntheticTlc,
    });

    if (options?.persist) {
      await persistSeparationToProjectStore(projectId, separation);
    }

    const primaryEluent =
      separation.eluentRecommendations[separation.selectedEluentIndex] ??
      separation.eluentRecommendations[0];

    const finishedAtMs = Date.now();
    return {
      success: true,
      skillId: "separate",
      action: action || "plan_separation",
      status: "completed",
      data: separation,
      summary: `已生成分离纯化方案「${separation.title}」：推荐 ${primaryEluent.ratioLabel}（目标 Rf ≈ ${primaryEluent.predictedTargetRf.toFixed(2)} ± ${primaryEluent.uncertaintyPlusMinusRf.toFixed(2)}），硅胶 ${separation.columnPlan.silicaMassG} g (${separation.columnPlan.silicaToSampleRatio}:1, Φ${separation.columnPlan.columnDiameterMm} mm)。`,
      warnings: separation.warnings.length > 0 ? separation.warnings : undefined,
      provenance: [
        {
          sourceType: tlc ? "tlc-image" : "skill",
          sourceId: separation.separationId,
          label: separation.title,
          timestamp: separation.updatedAt,
          engine: "illuminate-separate-engine",
          version: "2.0.0",
          note: primaryEluent.applicabilityDomain,
        },
      ],
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
    };
  } catch (err) {
    const finishedAtMs = Date.now();
    const message = err instanceof Error ? err.message : String(err);
    const fallback = buildSeparationPlanPayload({
      projectId,
      title: "默认柱层析分离方案",
      crudeMassMg: 200,
      compounds: SEPARATION_PRESET_SYSTEMS[0].compounds.map((c) =>
        enrichCompoundWithSmilesAnalysis({ ...c }),
      ),
    });
    return {
      success: false,
      skillId: "separate",
      action: action || "plan_separation",
      status: "failed",
      data: fallback,
      summary: `分离纯化方案生成失败：${message}`,
      errors: [message],
      provenance: [],
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
    };
  }
}
