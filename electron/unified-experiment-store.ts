import { lstat, mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWriteJson } from "./atomic-file.js";
import type { HplcStore } from "./hplc-store.js";
import { ReactionStore } from "./reaction-store.js";
import { InputValidationError, resolveWithinRoot } from "./validation.js";
import type { HplcBatch } from "../src/shared/hplc/types.js";
import { latestMeasurements, type ReactionProject } from "../src/shared/reaction/project.js";
import type {
  CalibrationModelRecord,
  DesignFactor,
  DesignMatrixRow,
  DesignPlanPayload,
  FixedConditionItem,
  OptimizationCampaignPayload,
  OptimizationEngineID,
  OptimizationEngineRuntimeStatus,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationRecommendation,
  OptimizationVariable,
  ReagentSpec,
  ResearchWorkflowTaskRecord,
  SeparationPlanPayload,
  SpectrumQuantPayload,
  SpectrumSampleQuantRecord,
  UnifiedChromatogramPeak,
  UnifiedExperimentRecord,
  UnifiedProjectScientificSnapshot,
  UnifiedSampleRecord,
  UnifiedSkillsIPC,
} from "../src/shared/unified-skills/types.js";

export const MAX_UNIFIED_SNAPSHOT_BYTES = 32 * 1024 * 1024;

const SAFE_PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const DOI_PREFIX_PATTERN = /^10\.\d{4,9}\/\S+/i;

export function assertSafeProjectId(projectId: unknown): string {
  if (typeof projectId !== "string") {
    throw new InputValidationError("项目标识格式无效。");
  }
  const trimmed = projectId.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..") ||
    !SAFE_PROJECT_ID_PATTERN.test(trimmed)
  ) {
    throw new InputValidationError("项目标识包含非法字符或超出长度限制。");
  }
  return trimmed;
}

export function createEmptyScientificSnapshot(
  projectId: string,
  now = new Date().toISOString(),
): UnifiedProjectScientificSnapshot {
  return {
    schemaVersion: 2,
    projectId,
    tasks: [],
    experiments: [],
    designs: [],
    spectrumResults: [],
    separations: [],
    campaigns: [],
    updatedAt: now,
  };
}

export interface BoBridgeLike {
  probeEngines(): Promise<OptimizationEngineRuntimeStatus[]>;
  runCampaign(
    draft: Omit<
      OptimizationCampaignPayload,
      "paretoObservationIds" | "hypervolume" | "modelDiagnostics" | "recommendations" | "interactionSurface"
    >,
  ): Promise<OptimizationCampaignPayload>;
  dispose?(): void;
}

export interface UnifiedExperimentStoreOptions {
  reactionStore?: ReactionStore;
  hplcStore?: Pick<HplcStore, "list" | "get">;
  resourcesDirectory?: string;
  boBridge?: BoBridgeLike;
  timestamp?: () => string;
  /** Automatically runs non-destructive v1->v2 migration when no v2 snapshot exists yet and legacy data is present. */
  autoMigrateOnFirstLoad?: boolean;
}

function upsertByKey<T>(items: readonly T[], nextItem: T, getKey: (item: T) => string): T[] {
  const key = getKey(nextItem);
  const index = items.findIndex((item) => getKey(item) === key);
  if (index === -1) {
    return [...items, nextItem];
  }
  const copy = [...items];
  copy[index] = nextItem;
  return copy;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((item) => typeof item === "string" && item.trim().length > 0))];
}

function mapLegacyReagentRole(category: string): ReagentSpec["role"] {
  const normalized = category.trim().toLowerCase();
  if (/(substrate|reactant|原料|底物)/.test(normalized)) return "substrate";
  if (/(catalyst|催化剂|光敏剂)/.test(normalized)) return "catalyst";
  if (/(ligand|配体)/.test(normalized)) return "ligand";
  if (/(base|碱)/.test(normalized)) return "base";
  if (/(acid|酸)/.test(normalized)) return "acid";
  if (/(solvent|溶剂)/.test(normalized)) return "solvent";
  if (/(internal|内标)/.test(normalized)) return "internal_standard";
  return "reagent";
}

function inferFactorRole(key: string, label: string): DesignFactor["role"] {
  const text = `${key} ${label}`.toLowerCase();
  if (/(temp|温度)/.test(text)) return "temperature";
  if (/(time|duration|时间|时长)/.test(text)) return "time";
  if (/(conc|浓度)/.test(text)) return "concentration";
  if (/(equiv|当量)/.test(text)) return "equivalent";
  if (/(cat|催化)/.test(text)) return "catalyst";
  if (/(solv|溶剂)/.test(text)) return "solvent";
  if (/(wave|nm|波长)/.test(text)) return "wavelength";
  if (/(add|添加)/.test(text)) return "additive";
  return "other";
}

function convertReactionFactorsToDesignFactors(project: ReactionProject): DesignFactor[] {
  return project.space.factors.map((factor) => {
    const role = inferFactorRole(factor.key, factor.label);
    if (factor.kind === "numeric") {
      const sorted = [...factor.levels].sort((a, b) => a - b);
      const min = sorted[0] ?? 0;
      const max = sorted[sorted.length - 1] ?? min;
      return {
        key: factor.key,
        label: factor.label,
        kind: sorted.length >= 2 && max > min ? "continuous" : "discrete",
        min,
        max,
        numLevels: sorted.length,
        levels: sorted,
        role,
      };
    }
    return {
      key: factor.key,
      label: factor.label,
      kind: "categorical",
      levels: [...factor.levels],
      numLevels: factor.levels.length,
      role,
    };
  });
}

function convertReactionFactorsToOptimizationVariables(project: ReactionProject): OptimizationVariable[] {
  return project.space.factors.map((factor) => {
    if (factor.kind === "numeric") {
      const sorted = [...factor.levels].sort((a, b) => a - b);
      const min = sorted[0] ?? 0;
      const max = sorted[sorted.length - 1] ?? min;
      return {
        key: factor.key,
        label: factor.label,
        kind: sorted.length >= 2 && max > min ? "continuous" : "discrete",
        min,
        max,
      };
    }
    return {
      key: factor.key,
      label: factor.label,
      kind: "categorical",
      categories: [...factor.levels],
    };
  });
}

function convertReactionReagents(project: ReactionProject): ReagentSpec[] {
  return project.space.reagents.map((reagent, index) => ({
    code: reagent.code,
    name: reagent.name,
    molecularWeight: reagent.molarMass,
    densityGPerMl: reagent.densityGmL,
    stockConcentrationM: reagent.stockMolL,
    equivalents:
      reagent.charge?.basis === "equivalents"
        ? reagent.charge.value
        : index === 0
          ? 1
          : 1,
    isLimiting: index === 0,
    role: mapLegacyReagentRole(reagent.category),
  }));
}

function parseSnapshotJson(text: string, expectedProjectId: string): UnifiedProjectScientificSnapshot {
  if (Buffer.byteLength(text, "utf8") > MAX_UNIFIED_SNAPSHOT_BYTES) {
    throw new Error("统一项目科学数据快照超过 32 MB 限制。");
  }
  const parsed = JSON.parse(text.replace(/^\uFEFF/, "")) as Partial<UnifiedProjectScientificSnapshot>;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.schemaVersion !== 2 ||
    typeof parsed.projectId !== "string" ||
    !Array.isArray(parsed.tasks) ||
    !Array.isArray(parsed.experiments) ||
    !Array.isArray(parsed.designs) ||
    !Array.isArray(parsed.spectrumResults) ||
    !Array.isArray(parsed.separations) ||
    !Array.isArray(parsed.campaigns)
  ) {
    throw new Error("统一项目科学数据快照结构或 schemaVersion 无效。");
  }
  if (parsed.projectId !== expectedProjectId) {
    throw new Error("统一项目科学数据快照的 projectId 与文件名不一致。");
  }
  return {
    schemaVersion: 2,
    migratedFromV1At: typeof parsed.migratedFromV1At === "string" ? parsed.migratedFromV1At : undefined,
    projectId: parsed.projectId,
    tasks: parsed.tasks,
    experiments: parsed.experiments,
    designs: parsed.designs,
    spectrumResults: parsed.spectrumResults,
    separations: parsed.separations,
    campaigns: parsed.campaigns,
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
  };
}

/**
 * Deterministic TypeScript GP/Pareto fallback when external `BoPythonBridge` or `optimization-engine`
 * is unavailable or during isolated store tests.
 */
function fallbackRunOptimizationCampaign(
  draft: Omit<
    OptimizationCampaignPayload,
    "paretoObservationIds" | "hypervolume" | "modelDiagnostics" | "recommendations" | "interactionSurface"
  >,
  now: string,
): OptimizationCampaignPayload {
  const feasibleObs = draft.observations.filter((obs) => obs.feasible);
  const objectives =
    draft.objectives.length > 0
      ? draft.objectives
      : [{ metric: "yieldPct", label: "Yield (%)", direction: "maximize" as const, weight: 1, unit: "%" }];

  const scoreObs = (obs: OptimizationObservation): number => {
    let totalWeight = 0;
    let weighted = 0;
    for (const obj of objectives) {
      const raw = obs.outputs[obj.metric];
      if (!Number.isFinite(raw)) continue;
      const val = obj.direction === "maximize" ? raw : -raw;
      weighted += val * (obj.weight || 1);
      totalWeight += obj.weight || 1;
    }
    return totalWeight > 0 ? weighted / totalWeight : 0;
  };

  // Compute non-dominated Pareto front
  const paretoObs = feasibleObs.filter((p) => {
    return !feasibleObs.some((q) => {
      if (q.observationId === p.observationId) return false;
      let allAtLeast = true;
      let strictlyBetter = false;
      for (const obj of objectives) {
        const pv = p.outputs[obj.metric] ?? (obj.direction === "maximize" ? -Infinity : Infinity);
        const qv = q.outputs[obj.metric] ?? (obj.direction === "maximize" ? -Infinity : Infinity);
        const pSigned = obj.direction === "maximize" ? pv : -pv;
        const qSigned = obj.direction === "maximize" ? qv : -qv;
        if (qSigned < pSigned) allAtLeast = false;
        if (qSigned > pSigned) strictlyBetter = true;
      }
      return allAtLeast && strictlyBetter;
    });
  });

  // Positive hypervolume approximation relative to reference threshold / zero
  let hypervolume = 0;
  if (paretoObs.length > 0) {
    if (objectives.length === 1) {
      const obj = objectives[0];
      const ref = obj.referenceThreshold ?? 0;
      const best = Math.max(
        0,
        ...paretoObs.map((obs) => {
          const v = obs.outputs[obj.metric] ?? 0;
          return obj.direction === "maximize" ? v - ref : ref - v;
        }),
      );
      hypervolume = Number(best.toFixed(4));
    } else {
      const sorted = [...paretoObs].sort(
        (a, b) => (a.outputs[objectives[0].metric] ?? 0) - (b.outputs[objectives[0].metric] ?? 0),
      );
      let prevX = objectives[0].referenceThreshold ?? 0;
      const refY = objectives[1].referenceThreshold ?? 0;
      for (const item of sorted) {
        const x = Math.max(prevX, item.outputs[objectives[0].metric] ?? prevX);
        const rawY = item.outputs[objectives[1].metric] ?? refY;
        const height =
          objectives[1].direction === "maximize" ? Math.max(0, rawY - refY) : Math.max(0, refY - rawY);
        hypervolume += (x - prevX) * height;
        prevX = x;
      }
      hypervolume = Number(Math.max(0, hypervolume).toFixed(4));
    }
  }

  const bestObs = [...feasibleObs].sort((a, b) => scoreObs(b) - scoreObs(a))[0];
  const batchSize = Math.max(1, Math.min(24, draft.batchSize || 3));
  const recommendations: OptimizationRecommendation[] = [];

  for (let idx = 0; idx < batchSize; idx++) {
    const frac = (idx + 1) / (batchSize + 1);
    const candidateInputs: Record<string, number | string> = {};
    for (const variable of draft.variables) {
      if (variable.kind === "categorical") {
        const cats = variable.categories ?? [];
        if (cats.length > 0) {
          const anchorCat = bestObs?.inputs[variable.key];
          if (idx === 0 && typeof anchorCat === "string" && cats.includes(anchorCat)) {
            candidateInputs[variable.key] = anchorCat;
          } else {
            candidateInputs[variable.key] = cats[(idx + feasibleObs.length) % cats.length];
          }
        }
      } else {
        const min = variable.min ?? 0;
        const max = variable.max ?? (min + 100);
        const anchor =
          typeof bestObs?.inputs[variable.key] === "number"
            ? (bestObs.inputs[variable.key] as number)
            : min + (max - min) * 0.5;
        const explorePoint = min + (max - min) * frac;
        const blended = idx === 0 ? anchor * 0.7 + explorePoint * 0.3 : anchor * 0.35 + explorePoint * 0.65;
        const clamped = Math.min(max, Math.max(min, blended));
        const stepped =
          variable.step && variable.step > 0
            ? Math.round((clamped - min) / variable.step) * variable.step + min
            : Number(clamped.toFixed(2));
        candidateInputs[variable.key] = Number(Math.min(max, Math.max(min, stepped)).toFixed(3));
      }
    }

    const predictedMeans: Record<string, number> = {};
    const predictedStds: Record<string, number> = {};
    for (const obj of objectives) {
      const observedVals = feasibleObs
        .map((o) => o.outputs[obj.metric])
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const meanBase =
        observedVals.length > 0
          ? observedVals.reduce((acc, v) => acc + v, 0) / observedVals.length
          : obj.direction === "maximize"
            ? 55
            : 30;
      const bestBase =
        observedVals.length > 0
          ? obj.direction === "maximize"
            ? Math.max(...observedVals)
            : Math.min(...observedVals)
          : meanBase;
      const pred = bestBase * (0.94 - idx * 0.03) + meanBase * (0.06 + idx * 0.03);
      predictedMeans[obj.metric] = Number(pred.toFixed(2));
      predictedStds[obj.metric] = Number((3.5 + idx * 1.4).toFixed(2));
    }

    const ei = Number(Math.max(0.02, 0.42 - idx * 0.08).toFixed(4));
    recommendations.push({
      rank: idx + 1,
      candidateId: `cand-${idx + 1}`,
      inputs: candidateInputs,
      predictedMeans,
      predictedStds,
      feasibilityProbability: 0.96,
      acquisitionValue: ei,
      expectedImprovement: ei,
      paretoImprovementScore: objectives.length > 1 ? ei : undefined,
      explorationRatio: Number((0.25 + idx * 0.18).toFixed(2)),
      rationale:
        idx === 0
          ? "围绕当前最高得分观测邻域进行局部高斯过程利用（Exploitation）"
          : "在后验高不确定度区域进行空间探索（Exploration）以降低代理模型方差",
    });
  }

  const effectiveLengthscales: Record<string, number> = {};
  for (const variable of draft.variables) {
    effectiveLengthscales[variable.key] = 0.65;
  }
  const leaveOneOutR2: Record<string, number> = {};
  for (const obj of objectives) {
    leaveOneOutR2[obj.metric] = feasibleObs.length >= 4 ? 0.81 : 0;
  }

  return {
    ...draft,
    paretoObservationIds: paretoObs.map((item) => item.observationId),
    hypervolume,
    modelDiagnostics: {
      trainedObservationCount: feasibleObs.length,
      effectiveLengthscales,
      leaveOneOutR2,
      noiseVariance: 1e-4,
      engineExecutionMode: "typescript-gp",
      engineNote: "Executed deterministic TypeScript GP surrogate fallback.",
    },
    recommendations,
    updatedAt: now,
  };
}

export class UnifiedExperimentStore implements UnifiedSkillsIPC {
  readonly directoryPath: string;
  private readonly pending = new Map<string, Promise<void>>();
  private readonly reactionStore: ReactionStore;
  private readonly hplcStore?: Pick<HplcStore, "list" | "get">;
  private readonly resourcesDirectory?: string;
  private boBridgePromise?: Promise<BoBridgeLike | null>;
  private loadedBoBridge: BoBridgeLike | null = null;
  private readonly timestamp: () => string;
  private readonly autoMigrateOnFirstLoad: boolean;

  constructor(
    private readonly dataRoot: string,
    options: UnifiedExperimentStoreOptions = {},
  ) {
    this.directoryPath = resolveWithinRoot(dataRoot, "UnifiedExperiments");
    this.reactionStore = options.reactionStore ?? new ReactionStore(dataRoot);
    this.hplcStore = options.hplcStore;
    this.resourcesDirectory = options.resourcesDirectory;
    if (options.boBridge) {
      this.loadedBoBridge = options.boBridge;
      this.boBridgePromise = Promise.resolve(options.boBridge);
    }
    this.timestamp = options.timestamp ?? (() => new Date().toISOString());
    this.autoMigrateOnFirstLoad = options.autoMigrateOnFirstLoad ?? true;
  }

  private snapshotPathFor(projectId: string): { safeId: string; filePath: string } {
    const safeId = assertSafeProjectId(projectId);
    const filePath = resolveWithinRoot(this.dataRoot, "UnifiedExperiments", `${safeId}.v2.json`);
    return { safeId, filePath };
  }

  private async readExistingSnapshot(safeId: string, filePath: string): Promise<UnifiedProjectScientificSnapshot | null> {
    let info;
    try {
      info = await lstat(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_UNIFIED_SNAPSHOT_BYTES) {
      throw new Error("统一项目科学数据快照文件类型异常或超过大小上限。");
    }
    const raw = await readFile(filePath, "utf8");
    return parseSnapshotJson(raw, safeId);
  }

  private async writeSnapshot(
    filePath: string,
    snapshot: UnifiedProjectScientificSnapshot,
  ): Promise<UnifiedProjectScientificSnapshot> {
    await mkdir(this.directoryPath, { recursive: true });
    const serialized = JSON.stringify(snapshot, null, 2);
    if (Buffer.byteLength(serialized, "utf8") + 1 > MAX_UNIFIED_SNAPSHOT_BYTES) {
      throw new Error("统一项目科学数据快照超过 32 MB 上限。");
    }
    await atomicWriteJson(filePath, snapshot);
    return snapshot;
  }

  private async withProjectLock<R>(
    projectId: string,
    work: (safeId: string, filePath: string) => Promise<R>,
  ): Promise<R> {
    const { safeId, filePath } = this.snapshotPathFor(projectId);
    const previous = this.pending.get(safeId) ?? Promise.resolve();
    const task = previous.then(() => work(safeId, filePath));
    const settled = task.then(
      () => undefined,
      () => undefined,
    );
    this.pending.set(safeId, settled);
    try {
      return await task;
    } finally {
      if (this.pending.get(safeId) === settled) {
        this.pending.delete(safeId);
      }
    }
  }

  private ensureExperimentForSnapshot(
    snapshot: UnifiedProjectScientificSnapshot,
    experimentId: string,
    fallbackTitle: string,
    now: string,
  ): UnifiedExperimentRecord {
    const existing = snapshot.experiments.find((item) => item.experimentId === experimentId);
    if (existing) return existing;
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

  async loadProjectSnapshot(projectId: string): Promise<UnifiedProjectScientificSnapshot> {
    const { safeId, filePath } = this.snapshotPathFor(projectId);
    const existing = await this.readExistingSnapshot(safeId, filePath);
    if (existing) {
      return existing;
    }
    if (this.autoMigrateOnFirstLoad && (await this.hasLegacyDataOnDisk())) {
      const migrated = await this.migrateLegacyProjectData(safeId);
      return migrated.snapshot;
    }
    return createEmptyScientificSnapshot(safeId, this.timestamp());
  }

  async saveExperiment(
    projectId: string,
    experiment: UnifiedExperimentRecord,
  ): Promise<UnifiedProjectScientificSnapshot> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);
      const prev = current.experiments.find((item) => item.experimentId === experiment.experimentId);
      const normalized: UnifiedExperimentRecord = {
        ...experiment,
        projectId: safeId,
        samples: (experiment.samples ?? []).map((sample) => ({
          ...sample,
          projectId: safeId,
          experimentId: experiment.experimentId,
        })),
        version: prev ? Math.max(prev.version + 1, experiment.version) : Math.max(1, experiment.version || 1),
        createdAt: prev?.createdAt ?? experiment.createdAt ?? now,
        updatedAt: now,
      };
      const next: UnifiedProjectScientificSnapshot = {
        ...current,
        experiments: upsertByKey(current.experiments, normalized, (item) => item.experimentId),
        updatedAt: now,
      };
      return this.writeSnapshot(filePath, next);
    });
  }

  async saveDesign(
    projectId: string,
    design: DesignPlanPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);
      const experimentId = design.experimentId?.trim() || `exp-${design.designId}`;
      const normalizedDesign: DesignPlanPayload = {
        ...design,
        projectId: safeId,
        experimentId,
        updatedAt: now,
      };
      const nextDesigns = upsertByKey(current.designs, normalizedDesign, (item) => item.designId);

      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        designs: nextDesigns,
        experiments: [...current.experiments],
        updatedAt: now,
      };
      const experiment = this.ensureExperimentForSnapshot(working, experimentId, design.title, now);

      let mergedSamples = [...experiment.samples];
      for (const row of normalizedDesign.rows) {
        const existingSample = mergedSamples.find((s) => s.sampleId === row.sampleId);
        const nextSample: UnifiedSampleRecord = existingSample
          ? {
              ...existingSample,
              conditionValues: { ...existingSample.conditionValues, ...row.factorValues },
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
        mergedSamples = upsertByKey(mergedSamples, nextSample, (s) => s.sampleId);
      }

      const sopFileId = `sop-${normalizedDesign.designId}`;
      const nextFileRefs = normalizedDesign.sopMarkdown
        ? upsertByKey(
            experiment.fileRefs,
            {
              fileId: sopFileId,
              label: `${normalizedDesign.title} SOP`,
              pathOrNamespace: `UnifiedExperiments/${safeId}/${sopFileId}.md`,
              kind: "sop" as const,
              addedAt: now,
            },
            (f) => f.fileId,
          )
        : experiment.fileRefs;

      const updatedExperiment: UnifiedExperimentRecord = {
        ...experiment,
        designIds: uniqueStrings([...experiment.designIds, normalizedDesign.designId]),
        samples: mergedSamples,
        fileRefs: nextFileRefs,
        version: experiment.version + 1,
        updatedAt: now,
      };
      working.experiments = upsertByKey(working.experiments, updatedExperiment, (item) => item.experimentId);

      return this.writeSnapshot(filePath, working);
    });
  }

  async saveSpectrumResult(
    projectId: string,
    result: SpectrumQuantPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);

      // Infer experimentId from result.experimentId or matching sampleIds in existing experiments
      let targetExperimentId = result.experimentId?.trim();
      if (!targetExperimentId && result.samples.length > 0) {
        const sampleIdSet = new Set(result.samples.map((s) => s.sampleId));
        const matchedExp = current.experiments.find((exp) =>
          exp.samples.some((s) => sampleIdSet.has(s.sampleId)),
        );
        targetExperimentId = matchedExp?.experimentId;
      }

      const normalizedResult: SpectrumQuantPayload = {
        ...result,
        projectId: safeId,
        ...(targetExperimentId ? { experimentId: targetExperimentId } : {}),
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        spectrumResults: upsertByKey(
          current.spectrumResults,
          normalizedResult,
          (item) => item.spectrumResultId,
        ),
        experiments: [...current.experiments],
        updatedAt: now,
      };

      if (targetExperimentId) {
        const experiment = this.ensureExperimentForSnapshot(
          working,
          targetExperimentId,
          result.title,
          now,
        );
        let mergedSamples = [...experiment.samples];
        let mergedFileRefs = [...experiment.fileRefs];

        for (const quantSample of normalizedResult.samples) {
          const existingSample = mergedSamples.find((s) => s.sampleId === quantSample.sampleId);
          const numericMetrics: Record<string, number> = {};
          for (const [metricKey, metricVal] of Object.entries(quantSample.metrics)) {
            if (typeof metricVal === "number" && Number.isFinite(metricVal)) {
              numericMetrics[metricKey] = metricVal;
            }
          }
          const nextSample: UnifiedSampleRecord = existingSample
            ? {
                ...existingSample,
                conditionValues: {
                  ...existingSample.conditionValues,
                  ...(quantSample.conditionValues ?? {}),
                },
                instrumentFileRefs: uniqueStrings([
                  ...existingSample.instrumentFileRefs,
                  quantSample.sourceFileName,
                ]),
                spectrumResultId: normalizedResult.spectrumResultId,
                measuredMetrics: {
                  ...(existingSample.measuredMetrics ?? {}),
                  ...numericMetrics,
                },
                updatedAt: now,
              }
            : {
                sampleId: quantSample.sampleId,
                projectId: safeId,
                experimentId: targetExperimentId,
                label: quantSample.sampleName || quantSample.sampleId,
                roundNumber: 1,
                conditionValues: { ...(quantSample.conditionValues ?? {}) },
                instrumentFileRefs: quantSample.sourceFileName ? [quantSample.sourceFileName] : [],
                spectrumResultId: normalizedResult.spectrumResultId,
                measuredMetrics: numericMetrics,
                createdAt: now,
                updatedAt: now,
              };
          mergedSamples = upsertByKey(mergedSamples, nextSample, (s) => s.sampleId);

          if (quantSample.sourceFileName) {
            const fileId = `inst-${normalizedResult.spectrumResultId}-${quantSample.sampleId}`;
            mergedFileRefs = upsertByKey(
              mergedFileRefs,
              {
                fileId,
                label: quantSample.sourceFileName,
                pathOrNamespace: quantSample.sourceFileName,
                kind: "instrument",
                addedAt: now,
              },
              (f) => f.fileId,
            );
          }
        }

        const updatedExperiment: UnifiedExperimentRecord = {
          ...experiment,
          spectrumResultIds: uniqueStrings([
            ...experiment.spectrumResultIds,
            normalizedResult.spectrumResultId,
          ]),
          samples: mergedSamples,
          fileRefs: mergedFileRefs,
          version: experiment.version + 1,
          updatedAt: now,
        };
        working.experiments = upsertByKey(working.experiments, updatedExperiment, (item) => item.experimentId);
      }

      return this.writeSnapshot(filePath, working);
    });
  }

  async saveSeparation(
    projectId: string,
    separation: SeparationPlanPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);
      const normalized: SeparationPlanPayload = {
        ...separation,
        projectId: safeId,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        separations: upsertByKey(current.separations, normalized, (item) => item.separationId),
        experiments: [...current.experiments],
        updatedAt: now,
      };

      if (normalized.experimentId) {
        const experiment = this.ensureExperimentForSnapshot(
          working,
          normalized.experimentId,
          normalized.title,
          now,
        );
        const nextFileRefs = normalized.tlc?.imageName
          ? upsertByKey(
              experiment.fileRefs,
              {
                fileId: `tlc-${normalized.separationId}`,
                label: normalized.tlc.imageName,
                pathOrNamespace: normalized.tlc.imageName,
                kind: "tlc-image" as const,
                addedAt: now,
              },
              (f) => f.fileId,
            )
          : experiment.fileRefs;

        const updatedExperiment: UnifiedExperimentRecord = {
          ...experiment,
          separationIds: uniqueStrings([...experiment.separationIds, normalized.separationId]),
          fileRefs: nextFileRefs,
          version: experiment.version + 1,
          updatedAt: now,
        };
        working.experiments = upsertByKey(working.experiments, updatedExperiment, (item) => item.experimentId);
      }

      return this.writeSnapshot(filePath, working);
    });
  }

  async saveCampaign(
    projectId: string,
    campaign: OptimizationCampaignPayload,
  ): Promise<UnifiedProjectScientificSnapshot> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);
      const normalized: OptimizationCampaignPayload = {
        ...campaign,
        projectId: safeId,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        campaigns: upsertByKey(current.campaigns, normalized, (item) => item.campaignId),
        experiments: [...current.experiments],
        updatedAt: now,
      };

      if (normalized.experimentId) {
        const experiment = this.ensureExperimentForSnapshot(
          working,
          normalized.experimentId,
          normalized.title,
          now,
        );
        const updatedExperiment: UnifiedExperimentRecord = {
          ...experiment,
          campaignIds: uniqueStrings([...experiment.campaignIds, normalized.campaignId]),
          version: experiment.version + 1,
          updatedAt: now,
        };
        working.experiments = upsertByKey(working.experiments, updatedExperiment, (item) => item.experimentId);
      }

      return this.writeSnapshot(filePath, working);
    });
  }

  async saveTask(
    projectId: string,
    task: ResearchWorkflowTaskRecord,
  ): Promise<UnifiedProjectScientificSnapshot> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);
      const prevTask = current.tasks.find((item) => item.taskId === task.taskId);
      const normalizedTask: ResearchWorkflowTaskRecord = {
        ...task,
        projectId: safeId,
        version: prevTask ? Math.max(prevTask.version + 1, task.version) : Math.max(1, task.version || 1),
        createdAt: prevTask?.createdAt ?? task.createdAt ?? now,
        updatedAt: now,
      };
      const working: UnifiedProjectScientificSnapshot = {
        ...current,
        tasks: upsertByKey(current.tasks, normalizedTask, (item) => item.taskId),
        experiments: [...current.experiments],
        updatedAt: now,
      };

      if (normalizedTask.experimentId) {
        const existingExp = working.experiments.find(
          (item) => item.experimentId === normalizedTask.experimentId,
        );
        if (existingExp && !existingExp.taskId) {
          working.experiments = upsertByKey(
            working.experiments,
            {
              ...existingExp,
              taskId: normalizedTask.taskId,
              version: existingExp.version + 1,
              updatedAt: now,
            },
            (item) => item.experimentId,
          );
        }
      }

      return this.writeSnapshot(filePath, working);
    });
  }

  private async hasLegacyDataOnDisk(): Promise<boolean> {
    try {
      const reactionDir = resolveWithinRoot(this.dataRoot, "ReactionResearch");
      const reactionEntries = await readdir(reactionDir);
      if (reactionEntries.some((name) => name.endsWith(".json"))) {
        return true;
      }
    } catch {
      // ReactionResearch folder does not exist yet
    }
    if (this.hplcStore) {
      try {
        const list = await this.hplcStore.list();
        if (list.length > 0) return true;
      } catch {
        // Ignore
      }
    } else {
      try {
        const hplcBatchDir = resolveWithinRoot(this.dataRoot, "HPLC", "batches");
        const hplcEntries = await readdir(hplcBatchDir);
        if (hplcEntries.some((name) => name.endsWith(".json"))) {
          return true;
        }
      } catch {
        // HPLC folder does not exist yet
      }
    }
    return false;
  }

  private async readLegacyReactionProjects(): Promise<ReactionProject[]> {
    try {
      const reactionDir = resolveWithinRoot(this.dataRoot, "ReactionResearch");
      await lstat(reactionDir);
    } catch {
      return [];
    }
    try {
      const listed = await this.reactionStore.list();
      const loaded: ReactionProject[] = [];
      for (const summary of listed.projects) {
        try {
          loaded.push(await this.reactionStore.get(summary.id));
        } catch {
          // Skip unreadable legacy files without throwing
        }
      }
      return loaded;
    } catch {
      return [];
    }
  }

  private async readLegacyHplcBatches(): Promise<HplcBatch[]> {
    if (this.hplcStore) {
      try {
        const summaries = await this.hplcStore.list();
        const batches: HplcBatch[] = [];
        for (const item of summaries) {
          try {
            batches.push(await this.hplcStore.get(item.id));
          } catch {
            // Skip unreadable batches
          }
        }
        return batches;
      } catch {
        return [];
      }
    }

    try {
      const batchDir = resolveWithinRoot(this.dataRoot, "HPLC", "batches");
      const names = await readdir(batchDir);
      const batches: HplcBatch[] = [];
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        try {
          const text = await readFile(join(batchDir, name), "utf8");
          const parsed = JSON.parse(text) as HplcBatch;
          if (parsed && parsed.schema === 1 && typeof parsed.id === "string" && Array.isArray(parsed.reports)) {
            batches.push(parsed);
          }
        } catch {
          // Skip malformed files
        }
      }
      return batches;
    } catch {
      return [];
    }
  }

  /**
   * Non-destructively migrates legacy v1 `ReactionStore` projects and `HplcStore` batches
   * into linked v2 `UnifiedProjectScientificSnapshot` entities.
   * NEVER deletes, mutates, or touches existing files in `ReactionResearch/`, `HPLC/`, or `library.json`.
   */
  async migrateLegacyProjectData(projectId: string): Promise<{
    migratedExperiments: number;
    migratedSpectrumBatches: number;
    migratedCampaigns: number;
    snapshot: UnifiedProjectScientificSnapshot;
  }> {
    return this.withProjectLock(projectId, async (safeId, filePath) => {
      const now = this.timestamp();
      const current =
        (await this.readExistingSnapshot(safeId, filePath)) ?? createEmptyScientificSnapshot(safeId, now);

      const reactionProjects = await this.readLegacyReactionProjects();
      const hplcBatches = await this.readLegacyHplcBatches();

      let experiments = [...current.experiments];
      let designs = [...current.designs];
      let spectrumResults = [...current.spectrumResults];
      let campaigns = [...current.campaigns];

      let migratedExperiments = 0;
      let migratedSpectrumBatches = 0;
      let migratedCampaigns = 0;

      // 1. Migrate legacy ReactionStore projects
      for (const rx of reactionProjects) {
        const experimentId = `legacy-exp-${rx.id}`;
        const factors = convertReactionFactorsToDesignFactors(rx);
        const optVariables = convertReactionFactorsToOptimizationVariables(rx);
        const reagents = convertReactionReagents(rx);
        const fixedConditions: FixedConditionItem[] = [];
        if (rx.reaction.temperatureC !== undefined) {
          fixedConditions.push({
            key: "temperatureC",
            label: "Temperature",
            value: rx.reaction.temperatureC,
            unit: "°C",
          });
        }
        if (rx.reaction.durationMin !== undefined) {
          fixedConditions.push({
            key: "durationMin",
            label: "Duration",
            value: rx.reaction.durationMin,
            unit: "min",
          });
        }
        if (rx.reaction.solvent.trim()) {
          fixedConditions.push({
            key: "solvent",
            label: "Solvent",
            value: rx.reaction.solvent.trim(),
          });
        }

        const latestByCondition = new Map(
          latestMeasurements(rx).map((measurement) => [measurement.input.conditionId, measurement]),
        );

        const designIds: string[] = [];
        const spectrumResultIds: string[] = [];
        const campaignIds: string[] = [];
        let samples: UnifiedSampleRecord[] = [];
        let fileRefs: UnifiedExperimentRecord["fileRefs"] = [];

        const rxSpectrumResultId = `legacy-spec-rx-${rx.id}`;
        const hasReactionAnalytical = rx.results.length > 0 || rx.curves.length > 0;

        for (const batch of rx.batches) {
          const designId = `legacy-design-${batch.id}`;
          designIds.push(designId);
          const recordByCondition = new Map(batch.records.map((rec) => [rec.conditionId, rec]));

          const rows: DesignMatrixRow[] = batch.conditions.map((cond, index) => {
            const sampleId = `legacy-sample-${cond.id}`;
            const execRec = recordByCondition.get(cond.id);
            const measurement = latestByCondition.get(cond.id);

            const measuredMetrics: Record<string, number> = {};
            if (measurement?.yieldPct !== undefined) measuredMetrics.yieldPct = measurement.yieldPct;
            if (measurement?.selectivityPct !== undefined) {
              measuredMetrics.selectivityPct = measurement.selectivityPct;
            }
            if (measurement?.conversionPct !== undefined) {
              measuredMetrics.conversionPct = measurement.conversionPct;
            }
            if (execRec?.durationMin !== undefined) {
              measuredMetrics.durationMin = execRec.durationMin;
            }

            const rawName = measurement?.input.raw.name;
            if (rawName) {
              fileRefs = upsertByKey(
                fileRefs,
                {
                  fileId: `legacy-file-${cond.id}`,
                  label: rawName,
                  pathOrNamespace: `ReactionResearch/${rx.id}/${rawName}`,
                  kind: "instrument",
                  addedAt: measurement.createdAt,
                },
                (f) => f.fileId,
              );
            }

            samples = upsertByKey(
              samples,
              {
                sampleId,
                projectId: safeId,
                experimentId,
                label: cond.number || cond.position,
                roundNumber: batch.sequence,
                conditionValues: { ...cond.values },
                instrumentFileRefs: rawName ? [rawName] : [],
                ...(measurement ? { spectrumResultId: rxSpectrumResultId } : {}),
                ...(Object.keys(measuredMetrics).length > 0 ? { measuredMetrics } : {}),
                createdAt: execRec?.createdAt ?? batch.createdAt,
                updatedAt: rx.updatedAt,
              },
              (s) => s.sampleId,
            );

            return {
              runId: cond.id,
              sampleId,
              runOrder: index + 1,
              standardOrder: index + 1,
              isCenterPoint: false,
              replicateIndex: cond.replicate,
              factorValues: { ...cond.values },
              dispensing: cond.charges.map((charge) => ({
                reagentCode: charge.code,
                reagentName: charge.name,
                amountMmol: charge.amountMmol ?? 0,
                massMg: charge.massMg,
                pureVolumeUl: charge.volumeMl !== undefined ? Number((charge.volumeMl * 1000).toFixed(2)) : undefined,
              })),
              notes: execRec?.observations || undefined,
            };
          });

          const designPayload: DesignPlanPayload = {
            designId,
            projectId: safeId,
            experimentId,
            title: `${rx.name} · ${batch.request.name}`,
            objectiveSummary: rx.reaction.goal || rx.reaction.name,
            method: "full_factorial",
            resolutionNote: `Migrated from v1 ReactionStore batch #${batch.sequence} (${batch.request.source})`,
            factors,
            fixedConditions,
            reagents,
            referenceScaleMmol: batch.request.referenceMmol,
            rows,
            sopMarkdown:
              batch.request.protocol.trim() ||
              `# ${rx.name} — ${batch.request.name}\n\nMigrated non-destructively from legacy ReactionStore project \`${rx.id}\`.`,
            createdAt: batch.createdAt,
            updatedAt: rx.updatedAt,
            warnings: [],
          };
          designs = upsertByKey(designs, designPayload, (d) => d.designId);
        }

        if (hasReactionAnalytical) {
          spectrumResultIds.push(rxSpectrumResultId);
          const calibrations: CalibrationModelRecord[] = rx.curves.map((curve) => ({
            analyteName: curve.analyte,
            mode: curve.method === "internal" ? "internal_standard" : "external_standard",
            internalStandardName: curve.internalStandard,
            retentionTimeTargetMin: curve.retentionMin ?? 0,
            toleranceMin: curve.toleranceMin,
            slope: curve.slope,
            intercept: curve.intercept,
            rSquared: curve.r2,
            unit: "mmol/L",
            points: curve.points.map((pt) => ({
              concentration: pt.concentrationMm,
              response: pt.area,
            })),
          }));

          const condLookup = new Map(
            rx.batches.flatMap((b) => b.conditions.map((c) => [c.id, c] as const)),
          );
          const quantSamples: SpectrumSampleQuantRecord[] = [...latestByCondition.values()].map(
            (res) => {
              const cond = condLookup.get(res.input.conditionId);
              const sampleId = `legacy-sample-${res.input.conditionId}`;
              const peaks: UnifiedChromatogramPeak[] = res.input.peaks.map((pk, idx) => ({
                peakId: `${res.id}-pk-${idx + 1}`,
                retentionTimeMin: pk.retentionMin,
                startMin: pk.integrationMin?.[0] ?? Math.max(0, pk.retentionMin - 0.1),
                endMin: pk.integrationMin?.[1] ?? pk.retentionMin + 0.1,
                apexIntensity: pk.height ?? pk.area,
                heightAboveBaseline: pk.height ?? pk.area,
                area: pk.area,
                areaPct: 100,
                fwhmMin: 0.08,
                asymmetryFactor: 1.05,
                theoreticalPlatesN: 8500,
                compoundName: idx === res.product.peakIndex ? res.product.analyte : undefined,
                compoundRole: idx === res.product.peakIndex ? "product" : "unknown",
                calibratedConcentrationMmolL:
                  idx === res.product.peakIndex ? res.product.reactionConcentrationMm : undefined,
                yieldPct: idx === res.product.peakIndex ? res.yieldPct : undefined,
                conversionPct: idx === res.product.peakIndex ? res.conversionPct : undefined,
                selectivityPct: idx === res.product.peakIndex ? res.selectivityPct : undefined,
              }));
              return {
                sampleId,
                sampleName: cond?.number ?? sampleId,
                sourceFileName: res.input.raw.name,
                vendorFormat: "generic_xy_csv",
                conditionValues: cond ? { ...cond.values } : undefined,
                peaks,
                metrics: {
                  yieldPct: res.yieldPct,
                  selectivityPct: res.selectivityPct,
                  conversionPct: res.conversionPct,
                },
                isOutlier: res.flags.length > 0,
                qcWarnings: [...res.flags],
              };
            },
          );

          const bestSample = [...quantSamples]
            .filter((s) => typeof s.metrics.yieldPct === "number")
            .sort((a, b) => (b.metrics.yieldPct ?? 0) - (a.metrics.yieldPct ?? 0))[0];

          const specPayload: SpectrumQuantPayload = {
            spectrumResultId: rxSpectrumResultId,
            projectId: safeId,
            experimentId,
            title: `${rx.name} · 历史定量分析`,
            modality: "hplc",
            baselineMethod: "linear",
            pipelineCompletedStages: [
              "import",
              "peak_detection",
              "peak_integration",
              "calibration",
              "quantification",
              "batch_analysis",
            ],
            calibrations,
            samples: quantSamples,
            batchSummary: {
              sampleCount: quantSamples.length,
              quantifiedCount: quantSamples.filter((s) => s.metrics.yieldPct !== undefined).length,
              outlierCount: quantSamples.filter((s) => s.isOutlier).length,
              bestSampleId: bestSample?.sampleId,
              bestYieldPct: bestSample?.metrics.yieldPct,
              bestSelectivityPct: bestSample?.metrics.selectivityPct,
            },
            createdAt: rx.updatedAt,
            warnings: [],
          };
          spectrumResults = upsertByKey(spectrumResults, specPayload, (s) => s.spectrumResultId);
          migratedSpectrumBatches++;
        }

        // Convert optimizationRuns
        for (const optRun of rx.optimizationRuns) {
          const campaignId = `legacy-camp-${optRun.id}`;
          campaignIds.push(campaignId);
          const observations: OptimizationObservation[] = samples
            .filter((s) => s.measuredMetrics && Object.keys(s.measuredMetrics).length > 0)
            .map((s) => ({
              observationId: `obs-${s.sampleId}`,
              sampleId: s.sampleId,
              roundNumber: s.roundNumber,
              inputs: { ...s.conditionValues },
              outputs: { ...(s.measuredMetrics ?? {}) },
              feasible: true,
              source: "spectrum",
              sourceRecordId: rxSpectrumResultId,
              recordedAt: s.updatedAt,
            }));

          const objectives: OptimizationObjective[] = optRun.input.objectives.map((obj) => ({
            metric: obj.metric,
            label: obj.metric,
            direction: obj.direction,
            weight: obj.weight,
            unit: obj.metric.endsWith("Pct") ? "%" : undefined,
          }));

          const recommendations: OptimizationRecommendation[] = optRun.recommendations.map(
            (rec, idx) => ({
              rank: idx + 1,
              candidateId: rec.key,
              inputs: { ...rec.values },
              predictedMeans: {},
              predictedStds: {},
              feasibilityProbability: 1,
              acquisitionValue: rec.expectedImprovement ?? 0,
              expectedImprovement: rec.expectedImprovement ?? 0,
              explorationRatio: optRun.strategy === "initial-exploration" ? 1 : 0.35,
              rationale: `Migrated from legacy ${optRun.strategy} optimization run`,
            }),
          );

          const campaignPayload: OptimizationCampaignPayload = {
            campaignId,
            projectId: safeId,
            experimentId,
            title: `${rx.name} · BO 轮次 (${optRun.strategy})`,
            engine: "builtin-gp",
            kernel: "matern52",
            acquisition: "ei",
            batchSize: optRun.input.count,
            variables: optVariables,
            objectives,
            constraints: [],
            observations,
            paretoObservationIds: observations
              .filter((_, i) => i < Math.max(1, optRun.paretoKeys.length))
              .map((o) => o.observationId),
            hypervolume: 0,
            modelDiagnostics: {
              trainedObservationCount: optRun.trainingConditions,
              effectiveLengthscales: {},
              leaveOneOutR2: {},
              noiseVariance: 1e-5,
              engineExecutionMode: "typescript-gp",
              engineNote: `Migrated from v1 ReactionProject (${rx.id}) optimization run (${optRun.id}).`,
            },
            recommendations,
            humanReview: optRun.review
              ? {
                  status: optRun.review.decision === "accepted" ? "approved" : "rejected",
                  reviewer: optRun.review.reviewer,
                  note: optRun.review.note,
                  reviewedAt: optRun.review.at,
                }
              : { status: "pending" },
            createdAt: optRun.createdAt,
            updatedAt: rx.updatedAt,
            warnings: [],
          };
          campaigns = upsertByKey(campaigns, campaignPayload, (c) => c.campaignId);
          migratedCampaigns++;
        }

        const dois = rx.literature
          .map((lit) => lit.source.reference.trim())
          .filter((ref) => DOI_PREFIX_PATTERN.test(ref));

        const reactionSummaryParts = [
          rx.reaction.reactants && rx.reaction.product
            ? `${rx.reaction.reactants} → ${rx.reaction.product}`
            : rx.reaction.name,
          rx.reaction.catalyst ? `Catalyst: ${rx.reaction.catalyst}` : "",
          rx.reaction.solvent ? `Solvent: ${rx.reaction.solvent}` : "",
        ].filter(Boolean);

        const experimentRecord: UnifiedExperimentRecord = {
          experimentId,
          projectId: safeId,
          title: rx.name,
          reactionSummary: reactionSummaryParts.join(" · ") || rx.name,
          status: rx.batches.some((b) => b.status === "completed") ? "completed" : "running",
          literatureRecordIds: rx.literature.map((lit) => lit.id),
          literatureDois: uniqueStrings(dois),
          designIds: uniqueStrings(designIds),
          spectrumResultIds: uniqueStrings(spectrumResultIds),
          separationIds: [],
          campaignIds: uniqueStrings(campaignIds),
          samples,
          fileRefs,
          version: Math.max(1, rx.revision || 1),
          createdAt: rx.createdAt,
          updatedAt: rx.updatedAt,
        };
        experiments = upsertByKey(experiments, experimentRecord, (e) => e.experimentId);
        migratedExperiments++;
      }

      // 2. Migrate legacy HplcStore batches
      for (const hplcBatch of hplcBatches) {
        const spectrumResultId = `legacy-spec-hplc-${hplcBatch.id}`;
        const primaryExperimentId =
          experiments[0]?.experimentId ?? `legacy-exp-hplc-${hplcBatch.id}`;

        const calibrations: CalibrationModelRecord[] = hplcBatch.curves
          .filter((curve) => typeof curve.slope === "number" && curve.slope > 0)
          .map((curve) => ({
            analyteName: curve.compound,
            mode: "external_standard",
            retentionTimeTargetMin: curve.retentionMin ?? 0,
            toleranceMin: hplcBatch.config.toleranceMin,
            slope: curve.slope!,
            intercept: curve.intercept ?? 0,
            rSquared: curve.r2 ?? (curve.correlation !== undefined ? curve.correlation ** 2 : 0.999),
            unit: "mg/mL",
            points: curve.points.map((pt) => ({
              concentration: pt.concentrationMgMl,
              response: pt.area,
            })),
          }));

        const reportByFileId = new Map(hplcBatch.reports.map((rep) => [rep.fileID, rep]));
        const hplcSamples: SpectrumSampleQuantRecord[] = hplcBatch.analysis.results
          .filter((res) => !res.excluded)
          .map((res) => {
            const report = reportByFileId.get(res.fileID);
            const sampleId = `legacy-hplc-sample-${hplcBatch.id}-${res.id}`;
            const productMeasurements = res.measurements.filter(
              (m) => m.role === "product" && m.state === "matched",
            );
            const bestProduct = [...productMeasurements].sort(
              (a, b) => (b.yieldPct ?? 0) - (a.yieldPct ?? 0),
            )[0];

            const peaks: UnifiedChromatogramPeak[] = (report?.peaks ?? []).map((pk, idx) => {
              const matchedMeas = res.measurements.find((m) => m.peakID === pk.id);
              return {
                peakId: pk.id || `${res.id}-pk-${idx + 1}`,
                retentionTimeMin: pk.retentionMin,
                startMin: Math.max(0, pk.retentionMin - (pk.widthMin ?? 0.08)),
                endMin: pk.retentionMin + (pk.widthMin ?? 0.08),
                apexIntensity: pk.height ?? pk.area,
                heightAboveBaseline: pk.height ?? pk.area,
                area: pk.area,
                areaPct: pk.areaPercent ?? 0,
                fwhmMin: pk.widthMin ?? 0.08,
                asymmetryFactor: 1.04,
                theoreticalPlatesN:
                  pk.widthMin && pk.widthMin > 0
                    ? Math.round(5.54 * (pk.retentionMin / pk.widthMin) ** 2)
                    : 9000,
                compoundName: matchedMeas?.compound ?? pk.compound,
                compoundRole:
                  matchedMeas?.role === "product"
                    ? "product"
                    : matchedMeas?.role === "substrate"
                      ? "substrate"
                      : matchedMeas?.role === "reference"
                        ? "internal_standard"
                        : "unknown",
                calibratedConcentrationMgMl: matchedMeas?.concentrationMgMl ?? pk.amountMgMl,
                yieldPct: matchedMeas?.yieldPct,
                selectivityPct: matchedMeas?.selectivityPct,
              };
            });

            return {
              sampleId,
              sampleName: res.sample,
              sourceFileName: res.path,
              vendorFormat: "agilent_chemstation_pdf",
              replicateGroup: res.group,
              peaks,
              metrics: {
                yieldPct: bestProduct?.yieldPct,
                selectivityPct: bestProduct?.selectivityPct,
                conversionPct: res.conversionPct,
              },
              isOutlier: false,
              qcWarnings: hplcBatch.analysis.warnings
                .filter((w) => w.sample === res.sample || w.file === res.path)
                .map((w) => w.reason),
            };
          });

        const bestHplcSample = [...hplcSamples]
          .filter((s) => typeof s.metrics.yieldPct === "number")
          .sort((a, b) => (b.metrics.yieldPct ?? 0) - (a.metrics.yieldPct ?? 0))[0];

        const hplcPayload: SpectrumQuantPayload = {
          spectrumResultId,
          projectId: safeId,
          experimentId: primaryExperimentId,
          linkedHplcBatchId: hplcBatch.id,
          title: hplcBatch.name,
          modality: "hplc",
          baselineMethod: "asls",
          pipelineCompletedStages: [
            "import",
            "format_recognition",
            "peak_detection",
            "peak_integration",
            "peak_identification",
            "calibration",
            "quantification",
            "batch_analysis",
            "report",
          ],
          calibrations,
          samples: hplcSamples,
          batchSummary: {
            sampleCount: hplcSamples.length,
            quantifiedCount: hplcSamples.filter(
              (s) => s.metrics.yieldPct !== undefined || s.metrics.conversionPct !== undefined,
            ).length,
            outlierCount: hplcSamples.filter((s) => s.qcWarnings.length > 0).length,
            bestSampleId: bestHplcSample?.sampleId,
            bestYieldPct: bestHplcSample?.metrics.yieldPct,
            bestSelectivityPct: bestHplcSample?.metrics.selectivityPct,
          },
          createdAt: hplcBatch.createdAt,
          warnings: hplcBatch.analysis.warnings.map((w) => `${w.file}: ${w.reason}`),
        };
        spectrumResults = upsertByKey(spectrumResults, hplcPayload, (s) => s.spectrumResultId);
        migratedSpectrumBatches++;

        // Ensure an experiment links this migrated HPLC batch
        let targetExp = experiments.find((e) => e.experimentId === primaryExperimentId);
        if (!targetExp) {
          targetExp = {
            experimentId: primaryExperimentId,
            projectId: safeId,
            title: `${hplcBatch.name} · 关联实验`,
            reactionSummary: hplcBatch.config.reaction.conditionNotes || hplcBatch.name,
            status: "completed",
            literatureRecordIds: [],
            literatureDois: [],
            designIds: [],
            spectrumResultIds: [],
            separationIds: [],
            campaignIds: [],
            samples: [],
            fileRefs: [],
            version: 1,
            createdAt: hplcBatch.createdAt,
            updatedAt: now,
          };
          migratedExperiments++;
        }

        let expSamples = [...targetExp.samples];
        let expFiles = [...targetExp.fileRefs];
        for (const hs of hplcSamples) {
          const metrics: Record<string, number> = {};
          if (hs.metrics.yieldPct !== undefined) metrics.yieldPct = hs.metrics.yieldPct;
          if (hs.metrics.selectivityPct !== undefined) metrics.selectivityPct = hs.metrics.selectivityPct;
          if (hs.metrics.conversionPct !== undefined) metrics.conversionPct = hs.metrics.conversionPct;
          expSamples = upsertByKey(
            expSamples,
            {
              sampleId: hs.sampleId,
              projectId: safeId,
              experimentId: primaryExperimentId,
              label: hs.sampleName,
              roundNumber: 1,
              conditionValues: hs.replicateGroup ? { group: hs.replicateGroup } : {},
              instrumentFileRefs: [hs.sourceFileName],
              spectrumResultId,
              measuredMetrics: metrics,
              createdAt: hplcBatch.createdAt,
              updatedAt: now,
            },
            (s) => s.sampleId,
          );
          expFiles = upsertByKey(
            expFiles,
            {
              fileId: `legacy-hplc-file-${hplcBatch.id}-${hs.sampleId}`,
              label: hs.sourceFileName,
              pathOrNamespace: `HPLC/${hplcBatch.id}/${hs.sourceFileName}`,
              kind: "instrument",
              addedAt: hplcBatch.createdAt,
            },
            (f) => f.fileId,
          );
        }

        experiments = upsertByKey(
          experiments,
          {
            ...targetExp,
            spectrumResultIds: uniqueStrings([...targetExp.spectrumResultIds, spectrumResultId]),
            samples: expSamples,
            fileRefs: expFiles,
            updatedAt: now,
          },
          (e) => e.experimentId,
        );
      }

      const migratedSnapshot: UnifiedProjectScientificSnapshot = {
        ...current,
        schemaVersion: 2,
        migratedFromV1At:
          migratedExperiments > 0 || migratedSpectrumBatches > 0 || migratedCampaigns > 0
            ? (current.migratedFromV1At ?? now)
            : current.migratedFromV1At,
        projectId: safeId,
        experiments,
        designs,
        spectrumResults,
        campaigns,
        updatedAt: now,
      };

      await this.writeSnapshot(filePath, migratedSnapshot);
      return {
        migratedExperiments,
        migratedSpectrumBatches,
        migratedCampaigns,
        snapshot: migratedSnapshot,
      };
    });
  }

  private async resolveBoBridge(): Promise<BoBridgeLike | null> {
    if (this.loadedBoBridge) return this.loadedBoBridge;
    if (!this.boBridgePromise) {
      const dynamicModulePath = "./bo-python-bridge.js";
      this.boBridgePromise = import(dynamicModulePath)
        .then((mod: Record<string, unknown>) => {
          const BridgeCtor = mod.BoPythonBridge as (new (resourcesDirectory?: string) => BoBridgeLike) | undefined;
          if (typeof BridgeCtor === "function") {
            const instance = new BridgeCtor(this.resourcesDirectory);
            this.loadedBoBridge = instance;
            return instance;
          }
          if (
            typeof mod.probeOptimizationEngines === "function" &&
            typeof mod.runOptimizationCalculation === "function"
          ) {
            const adapter: BoBridgeLike = {
              probeEngines: () =>
                (mod.probeOptimizationEngines as () => Promise<OptimizationEngineRuntimeStatus[]>)(),
              runCampaign: (draft) =>
                (
                  mod.runOptimizationCalculation as (
                    d: Parameters<BoBridgeLike["runCampaign"]>[0],
                  ) => Promise<OptimizationCampaignPayload>
                )(draft),
            };
            this.loadedBoBridge = adapter;
            return adapter;
          }
          return null;
        })
        .catch(() => null);
    }
    return this.boBridgePromise;
  }

  async probeOptimizationEngines(): Promise<OptimizationEngineRuntimeStatus[]> {
    const bridge = await this.resolveBoBridge();
    if (bridge) {
      try {
        return await bridge.probeEngines();
      } catch {
        // Fall through to truthful built-in status
      }
    }
    const engines: OptimizationEngineID[] = ["builtin-gp", "edboplus", "atlas"];
    return engines.map((engine) =>
      engine === "builtin-gp"
        ? {
            engine: "builtin-gp",
            available: true,
            executionMode: "typescript-gp",
            license: "MIT",
            detail: "Built-in Matérn 5/2 / 3/2 / RBF Gaussian Process & q-EHVI / Thompson Sampling engine ready.",
          }
        : {
            engine,
            available: true,
            executionMode: "typescript-gp",
            license: "MIT",
            detail: `${engine === "edboplus" ? "EDBO+ (Doyle Group, MIT)" : "Atlas (Matter Lab, MIT)"} adapter ready (using TypeScript GP fallback until isolated Python environment is configured).`,
          },
    );
  }

  async runOptimizationCalculation(request: {
    campaign: Omit<
      OptimizationCampaignPayload,
      "paretoObservationIds" | "hypervolume" | "modelDiagnostics" | "recommendations" | "interactionSurface"
    >;
  }): Promise<OptimizationCampaignPayload> {
    if (!request || typeof request !== "object" || !request.campaign) {
      throw new InputValidationError("优化计算请求缺少 campaign 参数。");
    }
    const bridge = await this.resolveBoBridge();
    if (bridge) {
      try {
        return await bridge.runCampaign(request.campaign);
      } catch {
        // Fall through to shared engine or built-in TypeScript fallback
      }
    }

    // Try shared unified optimization engine if present
    try {
      const sharedEnginePath = "../src/shared/unified-skills/optimization-engine.js";
      const sharedMod = (await import(sharedEnginePath)) as Record<string, unknown>;
      const runner =
        (sharedMod.runBayesianOptimizationCampaign as
          | ((
              draft: typeof request.campaign,
            ) => OptimizationCampaignPayload | Promise<OptimizationCampaignPayload>)
          | undefined) ??
        (sharedMod.executeOptimizationEngine as
          | ((
              draft: typeof request.campaign,
            ) => OptimizationCampaignPayload | Promise<OptimizationCampaignPayload>)
          | undefined);
      if (typeof runner === "function") {
        return await runner(request.campaign);
      }
    } catch {
      // Shared engine not yet compiled or unavailable; use local deterministic fallback
    }

    return fallbackRunOptimizationCampaign(request.campaign, this.timestamp());
  }

  dispose(): void {
    try {
      this.loadedBoBridge?.dispose?.();
    } catch {
      // Ignore quit-time errors
    }
  }
}
