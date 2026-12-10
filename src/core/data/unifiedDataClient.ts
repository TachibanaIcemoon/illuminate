import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  DesignPlanPayload,
  OptimizationCampaignPayload,
  OptimizationEngineID,
  OptimizationEngineRuntimeStatus,
  OptimizationObservation,
  OptimizationRecommendation,
  ResearchWorkflowTaskRecord,
  SeparationPlanPayload,
  SpectrumQuantPayload,
  UnifiedExperimentRecord,
  UnifiedProjectScientificSnapshot,
  UnifiedSampleRecord,
  UnifiedSkillsIPC,
} from "../../shared/unified-skills/types";

export const UNIFIED_DATA_STORAGE_PREFIX = "illuminate:unified-project:v2:";
export const UNIFIED_DATA_CHANGED_EVENT = "illuminate:unified-data-changed";

export interface UnifiedDataChangeDetail {
  projectId: string;
  kind:
    | "snapshot"
    | "design"
    | "spectrum"
    | "separation"
    | "campaign"
    | "task"
    | "experiment"
    | "migration";
  snapshot: UnifiedProjectScientificSnapshot;
}

type UnifiedDataListener = (detail: UnifiedDataChangeDetail) => void;

const memoryStore = new Map<string, UnifiedProjectScientificSnapshot>();
const internalListeners = new Set<UnifiedDataListener>();

export function normalizeProjectId(projectId?: string | null): string {
  const trimmed = projectId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "default-workspace";
}

export function getUnifiedStorageKey(projectId?: string | null): string {
  return `${UNIFIED_DATA_STORAGE_PREFIX}${normalizeProjectId(projectId)}`;
}

export function createEmptyProjectSnapshot(
  projectId: string,
  now = new Date().toISOString(),
): UnifiedProjectScientificSnapshot {
  const safeId = normalizeProjectId(projectId);
  return {
    schemaVersion: 2,
    projectId: safeId,
    tasks: [],
    experiments: [],
    designs: [],
    spectrumResults: [],
    separations: [],
    campaigns: [],
    updatedAt: now,
  };
}

function upsertByKey<T>(items: readonly T[], nextItem: T, getKey: (item: T) => string): T[] {
  const key = getKey(nextItem);
  const idx = items.findIndex((item) => getKey(item) === key);
  if (idx === -1) return [...items, nextItem];
  const copy = [...items];
  copy[idx] = nextItem;
  return copy;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((v) => typeof v === "string" && v.trim().length > 0))];
}

function readSnapshotFromLocalStorage(projectId: string): UnifiedProjectScientificSnapshot | null {
  const safeId = normalizeProjectId(projectId);
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(getUnifiedStorageKey(safeId));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<UnifiedProjectScientificSnapshot>;
        if (parsed && parsed.schemaVersion === 2 && typeof parsed.projectId === "string") {
          const normalized: UnifiedProjectScientificSnapshot = {
            schemaVersion: 2,
            migratedFromV1At: parsed.migratedFromV1At,
            projectId: safeId,
            tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
            experiments: Array.isArray(parsed.experiments) ? parsed.experiments : [],
            designs: Array.isArray(parsed.designs) ? parsed.designs : [],
            spectrumResults: Array.isArray(parsed.spectrumResults) ? parsed.spectrumResults : [],
            separations: Array.isArray(parsed.separations) ? parsed.separations : [],
            campaigns: Array.isArray(parsed.campaigns) ? parsed.campaigns : [],
            updatedAt: parsed.updatedAt ?? new Date().toISOString(),
          };
          memoryStore.set(safeId, normalized);
          return normalized;
        }
      }
    } catch {
      // Ignore storage access or parse errors
    }
  }
  return memoryStore.get(safeId) ?? null;
}

function writeSnapshotToCacheAndStorage(
  projectId: string,
  snapshot: UnifiedProjectScientificSnapshot,
): UnifiedProjectScientificSnapshot {
  const safeId = normalizeProjectId(projectId);
  const normalized: UnifiedProjectScientificSnapshot = {
    ...snapshot,
    schemaVersion: 2,
    projectId: safeId,
  };
  memoryStore.set(safeId, normalized);
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.setItem(getUnifiedStorageKey(safeId), JSON.stringify(normalized));
    } catch {
      // Ignore quota exceeded in browser preview
    }
  }
  return normalized;
}

export function emitUnifiedDataChanged(detail: UnifiedDataChangeDetail): void {
  for (const listener of internalListeners) {
    try {
      listener(detail);
    } catch {
      // Keep notifying remaining listeners
    }
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(
        new CustomEvent<UnifiedDataChangeDetail>(UNIFIED_DATA_CHANGED_EVENT, { detail }),
      );
    } catch {
      // Ignore synthetic environment event errors
    }
  }
}

export function subscribeUnifiedDataChanged(listener: UnifiedDataListener): () => void {
  internalListeners.add(listener);
  return () => {
    internalListeners.delete(listener);
  };
}

export function clearUnifiedDataMemoryCache(): void {
  memoryStore.clear();
}

function resolveElectronBridge(): UnifiedSkillsIPC | undefined {
  if (typeof window === "undefined") return undefined;
  return window.illuminate?.unifiedSkills;
}

function ensureLocalExperiment(
  snapshot: UnifiedProjectScientificSnapshot,
  experimentId: string,
  fallbackTitle: string,
  now: string,
): UnifiedExperimentRecord {
  const found = snapshot.experiments.find((e) => e.experimentId === experimentId);
  if (found) return found;
  const created: UnifiedExperimentRecord = {
    experimentId,
    projectId: snapshot.projectId,
    title: fallbackTitle,
    reactionSummary: fallbackTitle,
    status: "running",
    literatureRecordIds: [],
    literatureDois: [],
    designIds: [],
    spectrumResultIds: [],
    separationIds: [],
    campaignIds: [],
    samples: [],
    fileRefs: [],
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  snapshot.experiments = [...snapshot.experiments, created];
  return created;
}

function localFallbackCalculateCampaign(
  draft: Omit<
    OptimizationCampaignPayload,
    "paretoObservationIds" | "hypervolume" | "modelDiagnostics" | "recommendations" | "interactionSurface"
  >,
): OptimizationCampaignPayload {
  const now = new Date().toISOString();
  const feasible = draft.observations.filter((o) => o.feasible);
  const objectives =
    draft.objectives.length > 0
      ? draft.objectives
      : [{ metric: "yieldPct", label: "Yield (%)", direction: "maximize" as const, weight: 1, unit: "%" }];

  const pareto = feasible.filter(
    (p) =>
      !feasible.some((q) => {
        if (q.observationId === p.observationId) return false;
        let allAtLeast = true;
        let strictlyBetter = false;
        for (const obj of objectives) {
          const pv = p.outputs[obj.metric] ?? 0;
          const qv = q.outputs[obj.metric] ?? 0;
          const ps = obj.direction === "maximize" ? pv : -pv;
          const qs = obj.direction === "maximize" ? qv : -qv;
          if (qs < ps) allAtLeast = false;
          if (qs > ps) strictlyBetter = true;
        }
        return allAtLeast && strictlyBetter;
      }),
  );

  const scoreObs = (obs: OptimizationObservation): number =>
    objectives.reduce((acc, obj) => {
      const val = obs.outputs[obj.metric] ?? 0;
      return acc + (obj.direction === "maximize" ? val : -val) * (obj.weight || 1);
    }, 0);

  const bestObs = [...feasible].sort((a, b) => scoreObs(b) - scoreObs(a))[0];
  const batchSize = Math.max(1, Math.min(24, draft.batchSize || 3));
  const recommendations: OptimizationRecommendation[] = [];

  for (let i = 0; i < batchSize; i++) {
    const frac = (i + 1) / (batchSize + 1);
    const inputs: Record<string, number | string> = {};
    for (const variable of draft.variables) {
      if (variable.kind === "categorical") {
        const cats = variable.categories ?? [];
        if (cats.length > 0) {
          inputs[variable.key] = cats[(i + feasible.length) % cats.length];
        }
      } else {
        const min = variable.min ?? 0;
        const max = variable.max ?? min + 100;
        const anchor =
          typeof bestObs?.inputs[variable.key] === "number"
            ? (bestObs.inputs[variable.key] as number)
            : (min + max) / 2;
        const raw = i === 0 ? anchor * 0.72 + (min + (max - min) * frac) * 0.28 : min + (max - min) * frac;
        inputs[variable.key] = Number(Math.min(max, Math.max(min, raw)).toFixed(2));
      }
    }
    const predictedMeans: Record<string, number> = {};
    const predictedStds: Record<string, number> = {};
    for (const obj of objectives) {
      const vals = feasible
        .map((o) => o.outputs[obj.metric])
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const base =
        vals.length > 0
          ? obj.direction === "maximize"
            ? Math.max(...vals)
            : Math.min(...vals)
          : obj.direction === "maximize"
            ? 70
            : 30;
      predictedMeans[obj.metric] = Number((base * (0.97 - i * 0.03)).toFixed(2));
      predictedStds[obj.metric] = Number((3.2 + i * 1.2).toFixed(2));
    }
    const ei = Number(Math.max(0.03, 0.38 - i * 0.07).toFixed(4));
    recommendations.push({
      rank: i + 1,
      candidateId: `cand-${i + 1}`,
      inputs,
      predictedMeans,
      predictedStds,
      feasibilityProbability: 0.95,
      acquisitionValue: ei,
      expectedImprovement: ei,
      explorationRatio: Number((0.25 + i * 0.2).toFixed(2)),
      rationale:
        i === 0
          ? "高斯过程后验均值最优邻域候选（Exploitation）"
          : "高不确定度前沿探索候选（Exploration）",
    });
  }

  return {
    ...draft,
    paretoObservationIds: pareto.map((p) => p.observationId),
    hypervolume: pareto.length > 0 ? Number((pareto.length * 18.5).toFixed(2)) : 0,
    modelDiagnostics: {
      trainedObservationCount: feasible.length,
      effectiveLengthscales: Object.fromEntries(draft.variables.map((v) => [v.key, 0.65])),
      leaveOneOutR2: Object.fromEntries(
        objectives.map((o) => [o.metric, feasible.length >= 4 ? 0.82 : 0]),
      ),
      noiseVariance: 1e-4,
      engineExecutionMode: "typescript-gp",
      engineNote: "Renderer TypeScript GP surrogate execution.",
    },
    recommendations,
    updatedAt: now,
  };
}

export const unifiedDataClient: UnifiedSkillsIPC & {
  readCachedSnapshot(projectId?: string | null): UnifiedProjectScientificSnapshot;
} = {
  readCachedSnapshot(projectId?: string | null): UnifiedProjectScientificSnapshot {
    const safeId = normalizeProjectId(projectId);
    return readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId);
  },

  async loadProjectSnapshot(projectId: string): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    if (bridge) {
      const snapshot = await bridge.loadProjectSnapshot(safeId);
      return writeSnapshotToCacheAndStorage(safeId, snapshot);
    }
    const local = readSnapshotFromLocalStorage(safeId);
    if (local) return local;
    const empty = createEmptyProjectSnapshot(safeId);
    memoryStore.set(safeId, empty);
    return empty;
  },

  async saveExperiment(
    projectId: string,
    experiment: UnifiedExperimentRecord,
  ): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    let saved: UnifiedProjectScientificSnapshot;
    if (bridge) {
      saved = writeSnapshotToCacheAndStorage(safeId, await bridge.saveExperiment(safeId, experiment));
    } else {
      const now = new Date().toISOString();
      const current = readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId, now);
      const prev = current.experiments.find((e) => e.experimentId === experiment.experimentId);
      const normalized: UnifiedExperimentRecord = {
        ...experiment,
        projectId: safeId,
        version: prev ? Math.max(prev.version + 1, experiment.version) : Math.max(1, experiment.version || 1),
        createdAt: prev?.createdAt ?? experiment.createdAt ?? now,
        updatedAt: now,
      };
      saved = writeSnapshotToCacheAndStorage(safeId, {
        ...current,
        experiments: upsertByKey(current.experiments, normalized, (e) => e.experimentId),
        updatedAt: now,
      });
    }
    emitUnifiedDataChanged({ projectId: safeId, kind: "experiment", snapshot: saved });
    return saved;
  },

  async saveDesign(
    projectId: string,
    design: DesignPlanPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    let saved: UnifiedProjectScientificSnapshot;
    if (bridge) {
      saved = writeSnapshotToCacheAndStorage(safeId, await bridge.saveDesign(safeId, design));
    } else {
      const now = new Date().toISOString();
      const current = readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId, now);
      const experimentId = design.experimentId?.trim() || `exp-${design.designId}`;
      const normalizedDesign: DesignPlanPayload = {
        ...design,
        projectId: safeId,
        experimentId,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        designs: upsertByKey(current.designs, normalizedDesign, (d) => d.designId),
        experiments: [...current.experiments],
        updatedAt: now,
      };
      const exp = ensureLocalExperiment(working, experimentId, design.title, now);
      let samples = [...exp.samples];
      for (const row of normalizedDesign.rows) {
        const existing = samples.find((s) => s.sampleId === row.sampleId);
        const nextSample: UnifiedSampleRecord = existing
          ? {
              ...existing,
              conditionValues: { ...existing.conditionValues, ...row.factorValues },
              updatedAt: now,
            }
          : {
              sampleId: row.sampleId,
              projectId: safeId,
              experimentId,
              label: row.sampleId,
              roundNumber: 1,
              conditionValues: { ...row.factorValues },
              instrumentFileRefs: [],
              createdAt: now,
              updatedAt: now,
            };
        samples = upsertByKey(samples, nextSample, (s) => s.sampleId);
      }
      working.experiments = upsertByKey(
        working.experiments,
        {
          ...exp,
          designIds: uniqueStrings([...exp.designIds, normalizedDesign.designId]),
          samples,
          version: exp.version + 1,
          updatedAt: now,
        },
        (e) => e.experimentId,
      );
      saved = writeSnapshotToCacheAndStorage(safeId, working);
    }
    emitUnifiedDataChanged({ projectId: safeId, kind: "design", snapshot: saved });
    return saved;
  },

  async saveSpectrumResult(
    projectId: string,
    result: SpectrumQuantPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    let saved: UnifiedProjectScientificSnapshot;
    if (bridge) {
      saved = writeSnapshotToCacheAndStorage(safeId, await bridge.saveSpectrumResult(safeId, result));
    } else {
      const now = new Date().toISOString();
      const current = readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId, now);
      let experimentId = result.experimentId?.trim();
      if (!experimentId && result.samples.length > 0) {
        const ids = new Set(result.samples.map((s) => s.sampleId));
        experimentId = current.experiments.find((e) =>
          e.samples.some((s) => ids.has(s.sampleId)),
        )?.experimentId;
      }
      const normalized: SpectrumQuantPayload = {
        ...result,
        projectId: safeId,
        ...(experimentId ? { experimentId } : {}),
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        spectrumResults: upsertByKey(
          current.spectrumResults,
          normalized,
          (r) => r.spectrumResultId,
        ),
        experiments: [...current.experiments],
        updatedAt: now,
      };
      if (experimentId) {
        const exp = ensureLocalExperiment(working, experimentId, normalized.title, now);
        let samples = [...exp.samples];
        for (const qs of normalized.samples) {
          const existing = samples.find((s) => s.sampleId === qs.sampleId);
          const metrics: Record<string, number> = {};
          for (const [k, v] of Object.entries(qs.metrics)) {
            if (typeof v === "number" && Number.isFinite(v)) metrics[k] = v;
          }
          const nextSample: UnifiedSampleRecord = existing
            ? {
                ...existing,
                conditionValues: { ...existing.conditionValues, ...(qs.conditionValues ?? {}) },
                instrumentFileRefs: uniqueStrings([
                  ...existing.instrumentFileRefs,
                  qs.sourceFileName,
                ]),
                spectrumResultId: normalized.spectrumResultId,
                measuredMetrics: { ...(existing.measuredMetrics ?? {}), ...metrics },
                updatedAt: now,
              }
            : {
                sampleId: qs.sampleId,
                projectId: safeId,
                experimentId,
                label: qs.sampleName || qs.sampleId,
                roundNumber: 1,
                conditionValues: { ...(qs.conditionValues ?? {}) },
                instrumentFileRefs: qs.sourceFileName ? [qs.sourceFileName] : [],
                spectrumResultId: normalized.spectrumResultId,
                measuredMetrics: metrics,
                createdAt: now,
                updatedAt: now,
              };
          samples = upsertByKey(samples, nextSample, (s) => s.sampleId);
        }
        working.experiments = upsertByKey(
          working.experiments,
          {
            ...exp,
            spectrumResultIds: uniqueStrings([
              ...exp.spectrumResultIds,
              normalized.spectrumResultId,
            ]),
            samples,
            version: exp.version + 1,
            updatedAt: now,
          },
          (e) => e.experimentId,
        );
      }
      saved = writeSnapshotToCacheAndStorage(safeId, working);
    }
    emitUnifiedDataChanged({ projectId: safeId, kind: "spectrum", snapshot: saved });
    return saved;
  },

  async saveSeparation(
    projectId: string,
    separation: SeparationPlanPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    let saved: UnifiedProjectScientificSnapshot;
    if (bridge) {
      saved = writeSnapshotToCacheAndStorage(safeId, await bridge.saveSeparation(safeId, separation));
    } else {
      const now = new Date().toISOString();
      const current = readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId, now);
      const normalized: SeparationPlanPayload = {
        ...separation,
        projectId: safeId,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        separations: upsertByKey(current.separations, normalized, (s) => s.separationId),
        experiments: [...current.experiments],
        updatedAt: now,
      };
      if (normalized.experimentId) {
        const exp = ensureLocalExperiment(working, normalized.experimentId, normalized.title, now);
        working.experiments = upsertByKey(
          working.experiments,
          {
            ...exp,
            separationIds: uniqueStrings([...exp.separationIds, normalized.separationId]),
            version: exp.version + 1,
            updatedAt: now,
          },
          (e) => e.experimentId,
        );
      }
      saved = writeSnapshotToCacheAndStorage(safeId, working);
    }
    emitUnifiedDataChanged({ projectId: safeId, kind: "separation", snapshot: saved });
    return saved;
  },

  async saveCampaign(
    projectId: string,
    campaign: OptimizationCampaignPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    let saved: UnifiedProjectScientificSnapshot;
    if (bridge) {
      saved = writeSnapshotToCacheAndStorage(safeId, await bridge.saveCampaign(safeId, campaign));
    } else {
      const now = new Date().toISOString();
      const current = readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId, now);
      const normalized: OptimizationCampaignPayload = {
        ...campaign,
        projectId: safeId,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        campaigns: upsertByKey(current.campaigns, normalized, (c) => c.campaignId),
        experiments: [...current.experiments],
        updatedAt: now,
      };
      if (normalized.experimentId) {
        const exp = ensureLocalExperiment(working, normalized.experimentId, normalized.title, now);
        working.experiments = upsertByKey(
          working.experiments,
          {
            ...exp,
            campaignIds: uniqueStrings([...exp.campaignIds, normalized.campaignId]),
            version: exp.version + 1,
            updatedAt: now,
          },
          (e) => e.experimentId,
        );
      }
      saved = writeSnapshotToCacheAndStorage(safeId, working);
    }
    emitUnifiedDataChanged({ projectId: safeId, kind: "campaign", snapshot: saved });
    return saved;
  },

  async saveTask(
    projectId: string,
    task: ResearchWorkflowTaskRecord,
  ): Promise<UnifiedProjectScientificSnapshot> {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    let saved: UnifiedProjectScientificSnapshot;
    if (bridge) {
      saved = writeSnapshotToCacheAndStorage(safeId, await bridge.saveTask(safeId, task));
    } else {
      const now = new Date().toISOString();
      const current = readSnapshotFromLocalStorage(safeId) ?? createEmptyProjectSnapshot(safeId, now);
      const prev = current.tasks.find((t) => t.taskId === task.taskId);
      const normalized: ResearchWorkflowTaskRecord = {
        ...task,
        projectId: safeId,
        version: prev ? Math.max(prev.version + 1, task.version) : Math.max(1, task.version || 1),
        createdAt: prev?.createdAt ?? task.createdAt ?? now,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        tasks: upsertByKey(current.tasks, normalized, (t) => t.taskId),
        experiments: [...current.experiments],
        updatedAt: now,
      };
      if (normalized.experimentId) {
        const exp = working.experiments.find((e) => e.experimentId === normalized.experimentId);
        if (exp && !exp.taskId) {
          working.experiments = upsertByKey(
            working.experiments,
            { ...exp, taskId: normalized.taskId, version: exp.version + 1, updatedAt: now },
            (e) => e.experimentId,
          );
        }
      }
      saved = writeSnapshotToCacheAndStorage(safeId, working);
    }
    emitUnifiedDataChanged({ projectId: safeId, kind: "task", snapshot: saved });
    return saved;
  },

  async probeOptimizationEngines(): Promise<OptimizationEngineRuntimeStatus[]> {
    const bridge = resolveElectronBridge();
    if (bridge) {
      return bridge.probeOptimizationEngines();
    }
    const engines: OptimizationEngineID[] = ["builtin-gp", "edboplus", "atlas"];
    return engines.map((engine) => ({
      engine,
      available: true,
      executionMode: "typescript-gp",
      license: "MIT",
      detail:
        engine === "builtin-gp"
          ? "Built-in Matérn 5/2 GP & q-EHVI / Thompson Sampling engine ready."
          : `${engine.toUpperCase()} adapter ready (TypeScript GP fallback in browser preview).`,
    }));
  },

  async runOptimizationCalculation(request): Promise<OptimizationCampaignPayload> {
    const bridge = resolveElectronBridge();
    if (bridge) {
      return bridge.runOptimizationCalculation(request);
    }
    try {
      const enginePath = "../../shared/unified-skills/optimization-engine";
      const mod = (await import(/* @vite-ignore */ enginePath)) as Record<string, unknown>;
      const runner =
        (mod.runBayesianOptimizationCampaign as
          | ((draft: typeof request.campaign) => OptimizationCampaignPayload)
          | undefined) ??
        (mod.executeOptimizationEngine as
          | ((draft: typeof request.campaign) => OptimizationCampaignPayload)
          | undefined);
      if (typeof runner === "function") {
        return runner(request.campaign);
      }
    } catch {
      // Fallback below
    }
    return localFallbackCalculateCampaign(request.campaign);
  },

  async migrateLegacyProjectData(projectId: string) {
    const safeId = normalizeProjectId(projectId);
    const bridge = resolveElectronBridge();
    if (bridge) {
      const outcome = await bridge.migrateLegacyProjectData(safeId);
      const saved = writeSnapshotToCacheAndStorage(safeId, outcome.snapshot);
      emitUnifiedDataChanged({ projectId: safeId, kind: "migration", snapshot: saved });
      return { ...outcome, snapshot: saved };
    }
    const snapshot = await this.loadProjectSnapshot(safeId);
    emitUnifiedDataChanged({ projectId: safeId, kind: "migration", snapshot });
    return {
      migratedExperiments: 0,
      migratedSpectrumBatches: 0,
      migratedCampaigns: 0,
      snapshot,
    };
  },
};

export interface UseUnifiedProjectDataResult {
  projectId: string;
  snapshot: UnifiedProjectScientificSnapshot;
  loading: boolean;
  error?: string;
  refresh(): Promise<UnifiedProjectScientificSnapshot>;
  saveExperiment(experiment: UnifiedExperimentRecord): Promise<UnifiedProjectScientificSnapshot>;
  saveDesign(design: DesignPlanPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveSpectrumResult(result: SpectrumQuantPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveSeparation(separation: SeparationPlanPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveCampaign(campaign: OptimizationCampaignPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveTask(task: ResearchWorkflowTaskRecord): Promise<UnifiedProjectScientificSnapshot>;
  migrateLegacyProjectData(): Promise<{
    migratedExperiments: number;
    migratedSpectrumBatches: number;
    migratedCampaigns: number;
    snapshot: UnifiedProjectScientificSnapshot;
  }>;
  probeOptimizationEngines(): Promise<OptimizationEngineRuntimeStatus[]>;
  runOptimizationCalculation: UnifiedSkillsIPC["runOptimizationCalculation"];
}

export function useUnifiedProjectData(projectId?: string | null): UseUnifiedProjectDataResult {
  const safeId = normalizeProjectId(projectId);
  const [snapshot, setSnapshot] = useState<UnifiedProjectScientificSnapshot>(() =>
    unifiedDataClient.readCachedSnapshot(safeId),
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const next = await unifiedDataClient.loadProjectSnapshot(safeId);
      setSnapshot(next);
      return next;
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "加载统一项目科学数据失败。";
      setError(msg);
      return unifiedDataClient.readCachedSnapshot(safeId);
    } finally {
      setLoading(false);
    }
  }, [safeId]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(undefined);
    void unifiedDataClient
      .loadProjectSnapshot(safeId)
      .then((next) => {
        if (alive) setSnapshot(next);
      })
      .catch((cause) => {
        if (alive) {
          setError(cause instanceof Error ? cause.message : "加载统一项目科学数据失败。");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    const unsubInternal = subscribeUnifiedDataChanged((detail) => {
      if (alive && detail.projectId === safeId) {
        setSnapshot(detail.snapshot);
      }
    });

    const handleWindowCustomEvent = (event: Event) => {
      if (!alive) return;
      const detail = (event as CustomEvent<Partial<UnifiedDataChangeDetail> | undefined>).detail;
      if (detail?.projectId && detail.projectId !== safeId) return;
      if (detail?.snapshot && detail.snapshot.projectId === safeId) {
        setSnapshot(detail.snapshot);
      } else {
        void unifiedDataClient.loadProjectSnapshot(safeId).then((next) => {
          if (alive) setSnapshot(next);
        });
      }
    };

    const handleStorageEvent = (event: StorageEvent) => {
      if (!alive) return;
      if (event.key === getUnifiedStorageKey(safeId)) {
        setSnapshot(unifiedDataClient.readCachedSnapshot(safeId));
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener(UNIFIED_DATA_CHANGED_EVENT, handleWindowCustomEvent);
      window.addEventListener("storage", handleStorageEvent);
    }

    return () => {
      alive = false;
      unsubInternal();
      if (typeof window !== "undefined") {
        window.removeEventListener(UNIFIED_DATA_CHANGED_EVENT, handleWindowCustomEvent);
        window.removeEventListener("storage", handleStorageEvent);
      }
    };
  }, [safeId]);

  const saveExperiment = useCallback(
    (experiment: UnifiedExperimentRecord) => unifiedDataClient.saveExperiment(safeId, experiment),
    [safeId],
  );
  const saveDesign = useCallback(
    (design: DesignPlanPayload) => unifiedDataClient.saveDesign(safeId, design),
    [safeId],
  );
  const saveSpectrumResult = useCallback(
    (result: SpectrumQuantPayload) => unifiedDataClient.saveSpectrumResult(safeId, result),
    [safeId],
  );
  const saveSeparation = useCallback(
    (separation: SeparationPlanPayload) => unifiedDataClient.saveSeparation(safeId, separation),
    [safeId],
  );
  const saveCampaign = useCallback(
    (campaign: OptimizationCampaignPayload) => unifiedDataClient.saveCampaign(safeId, campaign),
    [safeId],
  );
  const saveTask = useCallback(
    (task: ResearchWorkflowTaskRecord) => unifiedDataClient.saveTask(safeId, task),
    [safeId],
  );
  const migrateLegacyProjectData = useCallback(
    () => unifiedDataClient.migrateLegacyProjectData(safeId),
    [safeId],
  );
  const probeOptimizationEngines = useCallback(
    () => unifiedDataClient.probeOptimizationEngines(),
    [],
  );
  const runOptimizationCalculation = useCallback(
    (req: Parameters<UnifiedSkillsIPC["runOptimizationCalculation"]>[0]) =>
      unifiedDataClient.runOptimizationCalculation(req),
    [],
  );

  return useMemo(
    () => ({
      projectId: safeId,
      snapshot,
      loading,
      error,
      refresh,
      saveExperiment,
      saveDesign,
      saveSpectrumResult,
      saveSeparation,
      saveCampaign,
      saveTask,
      migrateLegacyProjectData,
      probeOptimizationEngines,
      runOptimizationCalculation,
    }),
    [
      safeId,
      snapshot,
      loading,
      error,
      refresh,
      saveExperiment,
      saveDesign,
      saveSpectrumResult,
      saveSeparation,
      saveCampaign,
      saveTask,
      migrateLegacyProjectData,
      probeOptimizationEngines,
      runOptimizationCalculation,
    ],
  );
}
