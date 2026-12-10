import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import type { HplcBatch } from "../src/shared/hplc/types.js";
import { unifiedSkillsChannels } from "../src/shared/ipc.js";
import type {
  DesignPlanPayload,
  OptimizationCampaignPayload,
  ResearchWorkflowTaskRecord,
  SeparationPlanPayload,
  SpectrumQuantPayload,
} from "../src/shared/unified-skills/types.js";
import type { ApplicationServices } from "./application-startup.js";
import { ReactionStore } from "./reaction-store.js";
import { registerUnifiedExperimentHandlers } from "./unified-experiment-ipc.js";
import { UnifiedExperimentStore } from "./unified-experiment-store.js";

const ipcMock = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
      ipcMock.handlers.set(channel, handler),
  },
}));

describe("UnifiedExperimentStore & UnifiedExperimentIPC", () => {
  let rootDir: string;

  beforeEach(async () => {
    ipcMock.handlers.clear();
    rootDir = await mkdtemp(join(tmpdir(), "illuminate-unified-exp-test-"));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("persists v2 snapshots atomically, rejects path traversal, and links Design -> Sample -> Spectrum -> Optimization -> Separation", async () => {
    const store = new UnifiedExperimentStore(rootDir, {
      timestamp: () => "2026-12-10T07:00:00.000Z",
    });

    await expect(store.loadProjectSnapshot("../escape")).rejects.toThrow();
    await expect(store.loadProjectSnapshot("bad/id")).rejects.toThrow();

    const empty = await store.loadProjectSnapshot("default-workspace");
    expect(empty.schemaVersion).toBe(2);
    expect(empty.projectId).toBe("default-workspace");
    expect(empty.experiments).toEqual([]);

    const design: DesignPlanPayload = {
      designId: "design-hmf-1",
      projectId: "default-workspace",
      experimentId: "exp-hmf-1",
      title: "HMF → DFF 首轮因子设计",
      objectiveSummary: "考察温度与时间对 DFF 产率及选择性的影响",
      method: "latin_hypercube",
      factors: [
        { key: "temperatureC", label: "温度", kind: "continuous", min: 60, max: 110, unit: "°C" },
        { key: "durationMin", label: "反应时间", kind: "continuous", min: 60, max: 360, unit: "min" },
      ],
      fixedConditions: [{ key: "solvent", label: "溶剂", value: "MeCN" }],
      reagents: [
        { code: "HMF", name: "5-Hydroxymethylfurfural", equivalents: 1, isLimiting: true, role: "substrate" },
      ],
      referenceScaleMmol: 0.2,
      rows: [
        {
          runId: "run-1",
          sampleId: "EXP-R1-001",
          runOrder: 1,
          standardOrder: 1,
          isCenterPoint: false,
          replicateIndex: 1,
          factorValues: { temperatureC: 80, durationMin: 120 },
          dispensing: [{ reagentCode: "HMF", reagentName: "5-Hydroxymethylfurfural", amountMmol: 0.2, massMg: 25.2 }],
        },
        {
          runId: "run-2",
          sampleId: "EXP-R1-002",
          runOrder: 2,
          standardOrder: 2,
          isCenterPoint: false,
          replicateIndex: 1,
          factorValues: { temperatureC: 100, durationMin: 240 },
          dispensing: [{ reagentCode: "HMF", reagentName: "5-Hydroxymethylfurfural", amountMmol: 0.2, massMg: 25.2 }],
        },
      ],
      sopMarkdown: "# HMF → DFF 首轮 SOP\n1. 称取 25.2 mg HMF。",
      createdAt: "2026-12-10T07:00:00.000Z",
      updatedAt: "2026-12-10T07:00:00.000Z",
      warnings: [],
    };

    const spectrum: SpectrumQuantPayload = {
      spectrumResultId: "spec-hmf-1",
      projectId: "default-workspace",
      experimentId: "exp-hmf-1",
      title: "HMF → DFF 首轮 HPLC 定量",
      modality: "hplc-dad",
      baselineMethod: "asls",
      pipelineCompletedStages: [
        "import",
        "baseline_correction",
        "peak_detection",
        "peak_integration",
        "calibration",
        "quantification",
        "batch_analysis",
      ],
      calibrations: [
        {
          analyteName: "DFF",
          mode: "external_standard",
          retentionTimeTargetMin: 3.42,
          toleranceMin: 0.08,
          slope: 12540,
          intercept: 8.2,
          rSquared: 0.9994,
          unit: "mg/mL",
          points: [
            { concentration: 0.05, response: 635 },
            { concentration: 0.2, response: 2516 },
          ],
        },
      ],
      samples: [
        {
          sampleId: "EXP-R1-001",
          sampleName: "EXP-R1-001",
          sourceFileName: "EXP-R1-001.ch.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 64.5, selectivityPct: 91.2, conversionPct: 70.8 },
          qcWarnings: [],
        },
        {
          sampleId: "EXP-R1-002",
          sampleName: "EXP-R1-002",
          sourceFileName: "EXP-R1-002.ch.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 86.4, selectivityPct: 94.8, conversionPct: 91.1 },
          qcWarnings: [],
        },
      ],
      batchSummary: {
        sampleCount: 2,
        quantifiedCount: 2,
        outlierCount: 0,
        bestSampleId: "EXP-R1-002",
        bestYieldPct: 86.4,
        bestSelectivityPct: 94.8,
      },
      createdAt: "2026-12-10T07:00:00.000Z",
      warnings: [],
    };

    // Execute concurrent writes to verify per-project serialization without lost updates
    await Promise.all([
      store.saveDesign("default-workspace", design),
      store.saveSpectrumResult("default-workspace", spectrum),
    ]);

    const calculatedCampaign = await store.runOptimizationCalculation({
      campaign: {
        campaignId: "camp-hmf-1",
        projectId: "default-workspace",
        experimentId: "exp-hmf-1",
        title: "HMF → DFF 多目标贝叶斯优化",
        engine: "builtin-gp",
        kernel: "matern52",
        acquisition: "qehvi",
        batchSize: 2,
        variables: [
          { key: "temperatureC", label: "温度", kind: "continuous", min: 60, max: 110, unit: "°C" },
          { key: "durationMin", label: "反应时间", kind: "continuous", min: 60, max: 360, unit: "min" },
        ],
        objectives: [
          { metric: "yieldPct", label: "DFF 产率", direction: "maximize", weight: 1, unit: "%" },
          { metric: "selectivityPct", label: "DFF 选择性", direction: "maximize", weight: 1, unit: "%" },
        ],
        constraints: [],
        observations: [
          {
            observationId: "obs-1",
            sampleId: "EXP-R1-001",
            roundNumber: 1,
            inputs: { temperatureC: 80, durationMin: 120 },
            outputs: { yieldPct: 64.5, selectivityPct: 91.2 },
            feasible: true,
            source: "spectrum",
            sourceRecordId: "spec-hmf-1",
            recordedAt: "2026-12-10T07:00:00.000Z",
          },
          {
            observationId: "obs-2",
            sampleId: "EXP-R1-002",
            roundNumber: 1,
            inputs: { temperatureC: 100, durationMin: 240 },
            outputs: { yieldPct: 86.4, selectivityPct: 94.8 },
            feasible: true,
            source: "spectrum",
            sourceRecordId: "spec-hmf-1",
            recordedAt: "2026-12-10T07:00:00.000Z",
          },
        ],
        humanReview: { status: "approved", reviewer: "Dr. Chen", reviewedAt: "2026-12-10T07:00:00.000Z" },
        createdAt: "2026-12-10T07:00:00.000Z",
        updatedAt: "2026-12-10T07:00:00.000Z",
        warnings: [],
      },
    });
    expect(calculatedCampaign.recommendations.length).toBe(2);
    expect(calculatedCampaign.paretoObservationIds).toContain("obs-2");

    await store.saveCampaign("default-workspace", calculatedCampaign);

    const separation: SeparationPlanPayload = {
      separationId: "sep-hmf-1",
      projectId: "default-workspace",
      experimentId: "exp-hmf-1",
      title: "DFF 柱层析分离纯化方案",
      crudeMassMg: 180,
      compounds: [
        { id: "c-dff", name: "DFF", role: "product", smiles: "O=CC1=CC=C(C=O)O1", polarityIndex: 0.42 },
        { id: "c-hmf", name: "HMF", role: "substrate", smiles: "OCC1=CC=C(C=O)O1", polarityIndex: 0.63 },
      ],
      eluentRecommendations: [
        {
          systemName: "Hexane / EtOAc",
          weakSolvent: "Hexane",
          strongSolvent: "EtOAc",
          recommendedStrongPct: 25,
          ratioLabel: "3:1 (25% EtOAc)",
          predictedTargetRf: 0.31,
          uncertaintyPlusMinusRf: 0.08,
          predictedDeltaRf: 0.21,
          applicabilityDomain: "Neutral furan aldehydes on 200-300 mesh silica",
          confidenceLevel: "high",
          rationale: "ΔRf >= 0.20 allows rapid flash separation.",
        },
      ],
      selectedEluentIndex: 0,
      columnPlan: {
        stationaryPhase: "Silica Gel 200-300 mesh",
        crudeMassMg: 180,
        silicaToSampleRatio: 30,
        silicaMassG: 5.4,
        columnDiameterMm: 15,
        bedHeightCm: 8.2,
        columnVolumeMl: 11,
        flowRateMlMin: 6,
        fractionSizeMl: 5,
        equilibrationVolumeMl: 33,
        gradientTable: [
          {
            stepNumber: 1,
            strongSolventPct: 20,
            ratioLabel: "4:1",
            columnVolumesCv: 4,
            volumeMl: 44,
            expectedEvent: "DFF target elution",
          },
        ],
        targetFractionWindow: "Fractions 5–9",
        tlcCheckGuidance: "UV 254 nm + KMnO4 stain",
        safetyAndPracticalNotes: ["Use fume hood."],
      },
      createdAt: "2026-12-10T07:00:00.000Z",
      updatedAt: "2026-12-10T07:00:00.000Z",
      warnings: [],
    };
    await store.saveSeparation("default-workspace", separation);

    const task: ResearchWorkflowTaskRecord = {
      taskId: "task-hmf-1",
      projectId: "default-workspace",
      experimentId: "exp-hmf-1",
      goal: "帮我研究 HMF 到 DFF 的选择性氧化",
      status: "completed",
      selectedAgents: ["design", "spectrum", "optimization", "separate", "result_synthesis"],
      currentStepIndex: 4,
      steps: [],
      finalConclusionMarkdown: "最佳条件 100°C / 240 min 产率 86.4%。",
      version: 1,
      createdAt: "2026-12-10T07:00:00.000Z",
      updatedAt: "2026-12-10T07:00:00.000Z",
    };
    const finalSnapshot = await store.saveTask("default-workspace", task);

    // Verify atomic file on disk
    const onDiskRaw = await readFile(
      join(rootDir, "UnifiedExperiments", "default-workspace.v2.json"),
      "utf8",
    );
    const parsedOnDisk = JSON.parse(onDiskRaw);
    expect(parsedOnDisk.schemaVersion).toBe(2);
    expect(finalSnapshot.designs).toHaveLength(1);
    expect(finalSnapshot.spectrumResults).toHaveLength(1);
    expect(finalSnapshot.campaigns).toHaveLength(1);
    expect(finalSnapshot.separations).toHaveLength(1);
    expect(finalSnapshot.tasks).toHaveLength(1);

    // Verify full cross-entity linkage on UnifiedExperimentRecord
    expect(finalSnapshot.experiments).toHaveLength(1);
    const linkedExp = finalSnapshot.experiments[0];
    expect(linkedExp.experimentId).toBe("exp-hmf-1");
    expect(linkedExp.taskId).toBe("task-hmf-1");
    expect(linkedExp.designIds).toEqual(["design-hmf-1"]);
    expect(linkedExp.spectrumResultIds).toEqual(["spec-hmf-1"]);
    expect(linkedExp.campaignIds).toEqual(["camp-hmf-1"]);
    expect(linkedExp.separationIds).toEqual(["sep-hmf-1"]);
    expect(linkedExp.samples).toHaveLength(2);

    const sample2 = linkedExp.samples.find((s) => s.sampleId === "EXP-R1-002")!;
    expect(sample2.conditionValues).toEqual({ temperatureC: 100, durationMin: 240 });
    expect(sample2.spectrumResultId).toBe("spec-hmf-1");
    expect(sample2.measuredMetrics).toEqual({
      yieldPct: 86.4,
      selectivityPct: 94.8,
      conversionPct: 91.1,
    });
    expect(sample2.instrumentFileRefs).toEqual(["EXP-R1-002.ch.csv"]);
  });

  it("migrates legacy ReactionStore and HplcStore data non-destructively without altering original files", async () => {
    const reactionStore = new ReactionStore(rootDir, () => "2026-12-09T10:00:00.000Z");
    const legacyReaction = await reactionStore.create({
      name: "HMF 历史氧化项目",
      reaction: {
        name: "HMF Selective Oxidation",
        reactants: "HMF",
        product: "DFF",
        catalyst: "CuBr2/TEMPO",
        solvent: "MeCN",
        oxidant: "O2",
        otherVariables: "",
        goal: "Maximize DFF yield",
      },
      isDemo: true,
      template: "hmf-demo",
    });

    const reactionFilePath = join(rootDir, "ReactionResearch", `${legacyReaction.id}.json`);
    const reactionBytesBefore = await readFile(reactionFilePath, "utf8");

    // Seed a legacy HPLC v1 batch file on disk
    const hplcBatchId = "11111111-2222-4333-8444-555555555555";
    const hplcBatchDir = join(rootDir, "HPLC", "batches");
    await mkdir(hplcBatchDir, { recursive: true });
    const legacyHplcBatch: HplcBatch = {
      schema: 1,
      id: hplcBatchId,
      name: "2025秋季二苯甲酮光反应",
      createdAt: "2026-12-08T08:00:00.000Z",
      revision: 1,
      files: [{ id: "f1", path: "325B-A-1.pdf", format: "external-standard", state: "parsed" }],
      reports: [
        {
          id: "rep-1",
          fileID: "f1",
          path: "325B-A-1.pdf",
          format: "external-standard",
          sampleName: "325B-A-1",
          peaks: [
            {
              id: "pk-1",
              number: 1,
              retentionMin: 2.001,
              widthMin: 0.07,
              area: 482.5,
              areaPercent: 62.4,
              compound: "二苯甲醇",
            },
          ],
          mismatched: false,
        },
      ],
      curves: [
        {
          id: "curve-1",
          compound: "二苯甲醇",
          source: "embedded",
          slope: 10792.75,
          intercept: -18.74,
          retentionMin: 2.001,
          r2: 0.9996,
          points: [],
          method: "reported",
          review: "embedded",
        },
      ],
      references: [],
      config: {
        analytes: [
          {
            id: "a-1",
            name: "二苯甲醇",
            role: "product",
            retentionMin: 2.001,
            molecularWeight: 184.23,
            productPerSubstrate: 1,
          },
        ],
        toleranceMin: 0.1,
        minCorrelation: 0.99,
        reaction: { initialMassMg: 36.4, initialMmol: 0.2, volumeMl: 2, dilutionFactor: 100 },
        groupRules: [],
        reviews: {},
      },
      importWarnings: [],
      analysis: {
        warnings: [],
        results: [
          {
            id: "res-1",
            fileID: "f1",
            path: "325B-A-1.pdf",
            sample: "325B-A-1",
            group: "325B-A",
            excluded: false,
            conversionPct: 84.2,
            measurements: [
              {
                analyteID: "a-1",
                compound: "二苯甲醇",
                role: "product",
                state: "matched",
                peakID: "pk-1",
                retentionMin: 2.001,
                area: 482.5,
                concentrationMgMl: 0.046,
                yieldPct: 25.1,
                selectivityPct: 29.8,
              },
            ],
          },
        ],
      },
      audit: [],
    };
    const hplcFilePath = join(hplcBatchDir, `${hplcBatchId}.json`);
    const hplcBytesBefore = JSON.stringify(legacyHplcBatch, null, 2);
    await writeFile(hplcFilePath, hplcBytesBefore, "utf8");

    const store = new UnifiedExperimentStore(rootDir, {
      reactionStore,
      timestamp: () => "2026-12-10T08:00:00.000Z",
    });

    // First load auto-migrates legacy ReactionStore + HplcStore data
    const autoLoaded = await store.loadProjectSnapshot("proj-migration");
    expect(autoLoaded.migratedFromV1At).toBe("2026-12-10T08:00:00.000Z");
    expect(autoLoaded.experiments.length).toBeGreaterThanOrEqual(1);
    expect(autoLoaded.designs.length).toBeGreaterThanOrEqual(1);
    expect(autoLoaded.spectrumResults.length).toBeGreaterThanOrEqual(2);

    // Explicit migration is idempotent (no duplicate records)
    const explicit = await store.migrateLegacyProjectData("proj-migration");
    expect(explicit.migratedExperiments).toBe(1);
    expect(explicit.migratedSpectrumBatches).toBe(2);
    expect(explicit.snapshot.experiments.length).toBe(autoLoaded.experiments.length);
    expect(explicit.snapshot.designs.length).toBe(autoLoaded.designs.length);
    expect(explicit.snapshot.spectrumResults.length).toBe(autoLoaded.spectrumResults.length);

    const migratedHplc = explicit.snapshot.spectrumResults.find(
      (s) => s.linkedHplcBatchId === hplcBatchId,
    );
    expect(migratedHplc).toBeDefined();
    expect(migratedHplc?.samples[0]?.metrics.yieldPct).toBe(25.1);

    // Verify 100% zero mutation of legacy files
    expect(await readFile(reactionFilePath, "utf8")).toBe(reactionBytesBefore);
    expect(await readFile(hplcFilePath, "utf8")).toBe(hplcBytesBefore);
  });

  it("enforces main-window sender & mainFrame security in registerUnifiedExperimentHandlers", async () => {
    const store = new UnifiedExperimentStore(rootDir, {
      autoMigrateOnFirstLoad: false,
      timestamp: () => "2026-12-10T08:30:00.000Z",
    });
    const frame = {};
    const contents = { mainFrame: frame };
    const mainWindow = {
      webContents: contents,
      isDestroyed: () => false,
    } as unknown as BrowserWindow;

    const registration = registerUnifiedExperimentHandlers({
      getMainWindow: () => mainWindow,
      services: () =>
        ({
          store: { root: rootDir },
          unifiedExperiments: store,
        }) as unknown as ApplicationServices,
    });

    const trustedEvent = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
    const untrustedSender = { sender: {}, senderFrame: frame } as unknown as IpcMainInvokeEvent;
    const untrustedFrame = { sender: contents, senderFrame: {} } as unknown as IpcMainInvokeEvent;

    const loadHandler = ipcMock.handlers.get(unifiedSkillsChannels.loadProjectSnapshot)!;
    await expect(
      Promise.resolve().then(() => loadHandler(untrustedSender, "default-workspace")),
    ).rejects.toThrow("未知页面");
    await expect(
      Promise.resolve().then(() => loadHandler(untrustedFrame, "default-workspace")),
    ).rejects.toThrow("未知页面");

    const snapshot = (await loadHandler(trustedEvent, "default-workspace")) as Awaited<
      ReturnType<UnifiedExperimentStore["loadProjectSnapshot"]>
    >;
    expect(snapshot.schemaVersion).toBe(2);

    const enginesHandler = ipcMock.handlers.get(unifiedSkillsChannels.probeOptimizationEngines)!;
    const engines = (await enginesHandler(trustedEvent)) as Awaited<
      ReturnType<UnifiedExperimentStore["probeOptimizationEngines"]>
    >;
    expect(engines.map((e) => e.engine)).toEqual(["builtin-gp", "edboplus", "atlas"]);

    registration.dispose();
  });
});
