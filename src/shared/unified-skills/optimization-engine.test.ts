import { describe, expect, it } from "vitest";
import {
  applyCampaignHumanReview,
  computeExact2DBoxEhvi,
  computeParetoFrontAndHypervolume,
  createBenzophenonePhotoreductionBenchmarkCampaign,
  createSuzukiMiyauraBenchmarkCampaign,
  encodeSearchSpace,
  ingestDesignPlanToCampaign,
  ingestSpectrumPayloadToCampaign,
  runBayesianOptimizationCampaign,
  satisfiesKnownInputConstraints,
} from "./optimization-engine.js";
import type {
  DesignPlanPayload,
  OptimizationConstraint,
  OptimizationObjective,
  OptimizationObservation,
  OptimizationVariable,
  SpectrumQuantPayload,
} from "./types.js";

/**
 * Synthetic bimodal 2D Suzuki-like yield landscape with global optimum ~96.5% at (temp=88°C, cat=2.8 mol%).
 */
function syntheticSuzukiYieldSurface(tempC: number, catMolPct: number): number {
  const peak1 =
    78 *
    Math.exp(
      -Math.pow((tempC - 88) / 14, 2) -
        Math.pow((catMolPct - 2.8) / 0.95, 2) +
        0.35 * ((tempC - 88) / 14) * ((catMolPct - 2.8) / 0.95),
    );
  const peak2 =
    42 *
    Math.exp(-Math.pow((tempC - 62) / 16, 2) - Math.pow((catMolPct - 1.2) / 0.9, 2));
  return Math.max(5, Math.min(98, 18.5 + peak1 + peak2 * 0.15));
}

describe("Unified Bayesian Optimization Engine", () => {
  it("converges rapidly on a synthetic 2D continuous reaction yield surface using Matérn 5/2 + EI", () => {
    const variables: OptimizationVariable[] = [
      { key: "tempC", label: "Temperature", kind: "continuous", unit: "°C", min: 50, max: 110 },
      { key: "catMolPct", label: "Catalyst", kind: "continuous", unit: "mol%", min: 0.5, max: 4.0 },
    ];
    const objectives: OptimizationObjective[] = [
      { metric: "yieldPct", label: "Yield", direction: "maximize", weight: 1, unit: "%" },
    ];

    // Start from 5 peripheral corner/edge DoE points (max initial yield < 56%)
    const initialCoords: Array<[number, number]> = [
      [52, 0.6],
      [55, 3.8],
      [108, 0.7],
      [106, 3.9],
      [68, 1.5],
    ];
    const observations: OptimizationObservation[] = initialCoords.map(([t, c], idx) => ({
      observationId: `init-${idx + 1}`,
      roundNumber: 1,
      inputs: { tempC: t, catMolPct: c },
      outputs: { yieldPct: Number(syntheticSuzukiYieldSurface(t, c).toFixed(2)) },
      feasible: true,
      source: "design",
      recordedAt: "2026-12-10T00:00:00.000Z",
    }));

    const initialBest = Math.max(...observations.map((o) => o.outputs.yieldPct!));
    expect(initialBest).toBeLessThan(60);

    // Execute 4 closed-loop Ask-Tell rounds (batchSize = 2)
    let latestCampaign = runBayesianOptimizationCampaign({
      campaignId: "camp-2d-conv",
      projectId: "proj-test",
      title: "2D Yield Convergence Test",
      engine: "builtin-gp",
      kernel: "matern52",
      acquisition: "ei",
      batchSize: 2,
      seed: 42,
      variables,
      objectives,
      constraints: [],
      observations,
      humanReview: { status: "pending" },
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      warnings: [],
    });

    for (let round = 2; round <= 5; round++) {
      for (const rec of latestCampaign.recommendations) {
        const t = Number(rec.inputs.tempC);
        const c = Number(rec.inputs.catMolPct);
        observations.push({
          observationId: `r${round}-${rec.rank}`,
          roundNumber: round,
          inputs: { tempC: t, catMolPct: c },
          outputs: { yieldPct: Number(syntheticSuzukiYieldSurface(t, c).toFixed(2)) },
          feasible: true,
          source: "manual",
          recordedAt: "2026-12-10T00:00:00.000Z",
        });
      }
      latestCampaign = runBayesianOptimizationCampaign({
        ...latestCampaign,
        observations,
      });
    }

    const finalBest = Math.max(...observations.map((o) => o.outputs.yieldPct!));
    expect(finalBest).toBeGreaterThan(88);
    expect(latestCampaign.modelDiagnostics.leaveOneOutR2.yieldPct).toBeGreaterThan(0.35);
    expect(latestCampaign.interactionSurface).toBeDefined();
    expect(latestCampaign.interactionSurface?.factorX).toBeDefined();
    expect(latestCampaign.interactionSurface?.meanMatrix.length).toBeGreaterThanOrEqual(5);
  });

  it("computes exact Pareto fronts and grows 3-objective hypervolume (Yield ↑, Selectivity ↑, Time ↓) under q-EHVI", () => {
    const variables: OptimizationVariable[] = [
      { key: "intensity", label: "Light Power", kind: "continuous", unit: "%", min: 20, max: 100 },
      { key: "acidEq", label: "HOAc Equiv", kind: "continuous", unit: "eq", min: 0, max: 12 },
      { key: "timeMin", label: "Time", kind: "continuous", unit: "min", min: 30, max: 180 },
    ];
    const objectives: OptimizationObjective[] = [
      { metric: "yieldPct", label: "Yield", direction: "maximize", weight: 1.0, unit: "%", referenceThreshold: 10 },
      { metric: "selectivityPct", label: "Selectivity", direction: "maximize", weight: 0.8, unit: "%", referenceThreshold: 40 },
      { metric: "durationMin", label: "Time", direction: "minimize", weight: 0.5, unit: "min", referenceThreshold: 200 },
    ];

    const eval3Obj = (intensity: number, acidEq: number, timeMin: number) => {
      const rate = (0.35 + 0.65 * (intensity / 100)) * (0.5 + 0.5 * Math.exp(-Math.pow((acidEq - 8) / 5, 2)));
      const conversion = 1 - Math.exp(-rate * (timeMin / 55));
      const selectivity = 52 + 43 * (1 / (1 + Math.exp(-(acidEq - 3.5) / 1.6))) - 8 * Math.max(0, (intensity - 80) / 20);
      const yieldPct = Math.min(96, 98 * conversion * (selectivity / 100));
      return {
        yieldPct: Number(yieldPct.toFixed(2)),
        selectivityPct: Number(selectivity.toFixed(2)),
        durationMin: Number(timeMin.toFixed(1)),
      };
    };

    const seedInputs: Array<[number, number, number]> = [
      [25, 1, 160],
      [35, 2, 150],
      [95, 0.5, 140],
      [40, 11, 170],
      [30, 4, 130],
    ];
    const observations: OptimizationObservation[] = seedInputs.map(([p, a, t], i) => ({
      observationId: `mo-seed-${i + 1}`,
      roundNumber: 1,
      inputs: { intensity: p, acidEq: a, timeMin: t },
      outputs: eval3Obj(p, a, t),
      feasible: true,
      source: "design",
      recordedAt: "2026-12-10T00:00:00.000Z",
    }));

    const initialPareto = computeParetoFrontAndHypervolume(observations, objectives);
    expect(initialPareto.paretoObservationIds.length).toBeGreaterThanOrEqual(1);
    const hvRound1 = initialPareto.hypervolume;
    expect(hvRound1).toBeGreaterThan(0);

    let campaign = runBayesianOptimizationCampaign({
      campaignId: "camp-3obj-qehvi",
      projectId: "proj-mo",
      title: "3-Objective q-EHVI Campaign",
      engine: "builtin-gp",
      kernel: "matern52",
      acquisition: "qehvi",
      batchSize: 3,
      seed: 101,
      variables,
      objectives,
      constraints: [],
      observations,
      humanReview: { status: "pending" },
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      warnings: [],
    });

    for (let round = 2; round <= 4; round++) {
      expect(campaign.recommendations.length).toBe(3);
      for (const rec of campaign.recommendations) {
        expect(rec.paretoImprovementScore).toBeDefined();
        observations.push({
          observationId: `mo-r${round}-${rec.rank}`,
          roundNumber: round,
          inputs: rec.inputs,
          outputs: eval3Obj(
            Number(rec.inputs.intensity),
            Number(rec.inputs.acidEq),
            Number(rec.inputs.timeMin),
          ),
          feasible: true,
          source: "manual",
          recordedAt: "2026-12-10T00:00:00.000Z",
        });
      }
      campaign = runBayesianOptimizationCampaign({
        ...campaign,
        observations,
      });
    }

    expect(campaign.hypervolume).toBeGreaterThan(hvRound1 * 1.25);
    expect(campaign.paretoObservationIds.length).toBeGreaterThanOrEqual(2);

    // Verify exact 2D box-decomposition EHVI matches deterministic rectangle limit when sigma -> 0
    const exactDetGain = computeExact2DBoxEhvi(
      [
        [4, 2],
        [2, 5],
      ],
      [0, 0],
      [3, 7],
      [1e-9, 1e-9],
    );
    // Existing HV = 4*2 + 2*(5-2) = 14; adding (3, 7) -> 4*2 + 3*(7-2) = 23 -> gain = 9
    expect(exactDetGain).toBeCloseTo(9.0, 5);
  }, 30_000);

  it("featurizes mixed continuous + EDBO+ physicochemical descriptors vs Gower categorical variables", () => {
    const suzuki = createSuzukiMiyauraBenchmarkCampaign("proj-suzuki");
    expect(suzuki.recommendations.length).toBe(4);
    expect(suzuki.hypervolume).toBeGreaterThan(0);

    const space = encodeSearchSpace(suzuki.variables);
    const ligandBlock = space.blocks.find((b) => b.variable.key === "ligand");
    expect(ligandBlock?.encodingMode).toBe("edbo-descriptors");
    expect(ligandBlock?.dimension).toBe(4);

    // SPhos and XPhos are electronically/sterically closer than PPh3 and XPhos
    const vPPh3 = space.encode({ ligand: "PPh3", base: "K3PO4", solvent: "THF/H2O", temperatureC: 80, pdMolPct: 1.5 });
    const vSPhos = space.encode({ ligand: "SPhos", base: "K3PO4", solvent: "THF/H2O", temperatureC: 80, pdMolPct: 1.5 });
    const vXPhos = space.encode({ ligand: "XPhos", base: "K3PO4", solvent: "THF/H2O", temperatureC: 80, pdMolPct: 1.5 });

    const dist = (a: number[], b: number[]) =>
      Math.sqrt(a.reduce((acc, val, i) => acc + Math.pow(val - b[i]!, 2), 0));
    expect(dist(vSPhos, vXPhos)).toBeLessThan(dist(vPPh3, vXPhos));

    // Also test Gower fallback when categoryDescriptors is omitted
    const gowerSpace = encodeSearchSpace([
      { key: "cat", label: "Catalyst", kind: "categorical", categories: ["CatA", "CatB", "CatC"] },
      { key: "temp", label: "Temp", kind: "continuous", min: 20, max: 120 },
    ]);
    expect(gowerSpace.blocks[0]?.encodingMode).toBe("gower-onehot");
    const gA = gowerSpace.encode({ cat: "CatA", temp: 70 });
    const gB = gowerSpace.encode({ cat: "CatB", temp: 70 });
    expect(dist(gA, gB)).toBeCloseTo(1.0, 6);
  });

  it("avoids both known forbidden/sum constraints and unknown feasible:false regions via Probit GP classification", () => {
    const variables: OptimizationVariable[] = [
      { key: "x1", label: "Reagent A", kind: "discrete", min: 1, max: 5, step: 1 },
      { key: "x2", label: "Reagent B", kind: "discrete", min: 1, max: 5, step: 1 },
    ];
    const constraints: OptimizationConstraint[] = [
      {
        id: "sum-cap",
        label: "A + B <= 8",
        kind: "bound_sum",
        expression: "x1 + x2 <= 8",
      },
      {
        id: "forbid-5-1",
        label: "Forbidden (5, 1)",
        kind: "forbidden_combination",
        expression: "x1 == 5 && x2 == 1",
        whenEquals: { x1: 5, x2: 1 },
      },
    ];

    expect(satisfiesKnownInputConstraints({ x1: 5, x2: 4 }, constraints)).toBe(false);
    expect(satisfiesKnownInputConstraints({ x1: 5, x2: 1 }, constraints)).toBe(false);
    expect(satisfiesKnownInputConstraints({ x1: 3, x2: 4 }, constraints)).toBe(true);

    // Place infeasible precipitation zone around (x1 >= 4, x2 >= 3) and high yield around (x1 = 2, x2 = 3)
    const observations: OptimizationObservation[] = [
      { observationId: "o1", roundNumber: 1, inputs: { x1: 1, x2: 1 }, outputs: { yieldPct: 35 }, feasible: true, source: "design", recordedAt: "2026-12-10T00:00:00Z" },
      { observationId: "o2", roundNumber: 1, inputs: { x1: 2, x2: 2 }, outputs: { yieldPct: 72 }, feasible: true, source: "design", recordedAt: "2026-12-10T00:00:00Z" },
      { observationId: "o3", roundNumber: 1, inputs: { x1: 2, x2: 4 }, outputs: { yieldPct: 81 }, feasible: true, source: "design", recordedAt: "2026-12-10T00:00:00Z" },
      { observationId: "o4", roundNumber: 1, inputs: { x1: 4, x2: 3 }, outputs: { yieldPct: 0 }, feasible: false, infeasibilityReason: "Tar formation", source: "manual", recordedAt: "2026-12-10T00:00:00Z" },
      { observationId: "o5", roundNumber: 1, inputs: { x1: 4, x2: 4 }, outputs: { yieldPct: 0 }, feasible: false, infeasibilityReason: "Precipitation", source: "manual", recordedAt: "2026-12-10T00:00:00Z" },
      { observationId: "o6", roundNumber: 1, inputs: { x1: 5, x2: 3 }, outputs: { yieldPct: 0 }, feasible: false, infeasibilityReason: "Precipitation", source: "manual", recordedAt: "2026-12-10T00:00:00Z" },
    ];

    const result = runBayesianOptimizationCampaign({
      campaignId: "camp-feas",
      projectId: "proj-feas",
      title: "Feasibility Avoidance",
      engine: "builtin-gp",
      kernel: "matern32",
      acquisition: "ei",
      batchSize: 3,
      seed: 99,
      variables,
      objectives: [{ metric: "yieldPct", label: "Yield", direction: "maximize", weight: 1, unit: "%" }],
      constraints,
      observations,
      humanReview: { status: "pending" },
      createdAt: "2026-12-10T00:00:00Z",
      updatedAt: "2026-12-10T00:00:00Z",
      warnings: [],
    });

    expect(result.recommendations.length).toBe(3);
    for (const rec of result.recommendations) {
      const sum = Number(rec.inputs.x1) + Number(rec.inputs.x2);
      expect(sum).toBeLessThanOrEqual(8);
      expect(rec.inputs.x1 === 5 && rec.inputs.x2 === 1).toBe(false);
    }
    // Top recommendation should strongly prefer the feasible productive region
    expect(result.recommendations[0]!.feasibilityProbability).toBeGreaterThan(0.65);
    expect(Number(result.recommendations[0]!.inputs.x1)).toBeLessThanOrEqual(3);
  });

  it("generates diverse parallel batches via Thompson Sampling (ts), UCB, and Active Learning", () => {
    const bp = createBenzophenonePhotoreductionBenchmarkCampaign("proj-bp");

    const tsRunA = runBayesianOptimizationCampaign({
      ...bp,
      kernel: "rbf",
      acquisition: "ts",
      batchSize: 5,
      seed: 777,
    });
    const tsRunASameSeed = runBayesianOptimizationCampaign({
      ...bp,
      kernel: "rbf",
      acquisition: "ts",
      batchSize: 5,
      seed: 777,
    });
    const tsRunDiffSeed = runBayesianOptimizationCampaign({
      ...bp,
      kernel: "rbf",
      acquisition: "ts",
      batchSize: 5,
      seed: 888,
    });

    expect(tsRunA.recommendations.length).toBe(5);
    // All 5 batch candidates in a single batch must be distinct conditions
    const keysA = new Set(tsRunA.recommendations.map((r) => JSON.stringify(r.inputs)));
    expect(keysA.size).toBe(5);
    // Deterministic for identical seed
    expect(tsRunA.recommendations.map((r) => r.inputs)).toEqual(
      tsRunASameSeed.recommendations.map((r) => r.inputs),
    );
    // Shifted seed explores alternative posterior realizations
    expect(tsRunA.recommendations.map((r) => r.inputs)).not.toEqual(
      tsRunDiffSeed.recommendations.map((r) => r.inputs),
    );

    // Also verify UCB and Active Learning modes
    const ucbRun = runBayesianOptimizationCampaign({ ...bp, acquisition: "ucb", batchSize: 3 });
    const alRun = runBayesianOptimizationCampaign({ ...bp, acquisition: "active_learning", batchSize: 3 });
    expect(ucbRun.recommendations.length).toBe(3);
    expect(alRun.recommendations.length).toBe(3);

    // Human review rejection with recalculateOnReject shifts seed and produces fresh pending review
    const rejectedRecalc = applyCampaignHumanReview(tsRunA, {
      status: "rejected",
      reviewer: "Dr. Chen",
      note: "Increase exploration diversity",
      recalculateOnReject: true,
    });
    expect(rejectedRecalc.humanReview.status).toBe("pending");
    expect(rejectedRecalc.seed).not.toBe(tsRunA.seed);
  });

  it("ingests DesignPlanPayload and SpectrumQuantPayload directly by sampleId with provenance", () => {
    const design: DesignPlanPayload = {
      designId: "doe-hmf-001",
      projectId: "proj-hmf",
      experimentId: "exp-hmf-1",
      title: "HMF Selective Oxidation Initial DoE",
      objectiveSummary: "Maximize DFF yield and selectivity",
      method: "latin_hypercube",
      factors: [
        { key: "tempC", label: "Temperature", kind: "continuous", unit: "°C", min: 60, max: 110 },
        { key: "timeMin", label: "Reaction Time", kind: "continuous", unit: "min", min: 60, max: 360 },
        { key: "solvent", label: "Solvent", kind: "categorical", levels: ["MeCN", "DMSO"] },
      ],
      fixedConditions: [{ key: "substrateMmol", label: "HMF", value: 0.5, unit: "mmol" }],
      reagents: [],
      referenceScaleMmol: 0.5,
      rows: [
        { runId: "R1", sampleId: "EXP-R1-001", runOrder: 1, standardOrder: 1, isCenterPoint: false, replicateIndex: 1, factorValues: { tempC: 70, timeMin: 120, solvent: "MeCN" }, dispensing: [] },
        { runId: "R2", sampleId: "EXP-R1-002", runOrder: 2, standardOrder: 2, isCenterPoint: false, replicateIndex: 1, factorValues: { tempC: 90, timeMin: 180, solvent: "DMSO" }, dispensing: [] },
        { runId: "R3", sampleId: "EXP-R1-003", runOrder: 3, standardOrder: 3, isCenterPoint: false, replicateIndex: 1, factorValues: { tempC: 105, timeMin: 240, solvent: "DMSO" }, dispensing: [] },
        { runId: "R4", sampleId: "EXP-R1-004", runOrder: 4, standardOrder: 4, isCenterPoint: false, replicateIndex: 1, factorValues: { tempC: 80, timeMin: 300, solvent: "MeCN" }, dispensing: [] },
        { runId: "R5", sampleId: "EXP-R1-005", runOrder: 5, standardOrder: 5, isCenterPoint: false, replicateIndex: 1, factorValues: { tempC: 110, timeMin: 360, solvent: "MeCN" }, dispensing: [] },
      ],
      sopMarkdown: "# SOP",
      createdAt: "2026-12-10T01:00:00Z",
      updatedAt: "2026-12-10T01:00:00Z",
      warnings: [],
    };

    const designIngested = ingestDesignPlanToCampaign(design);
    expect(designIngested.variables.length).toBe(3);
    // Solvent MeCN & DMSO auto-matched built-in physicochemical descriptors!
    const solventVar = designIngested.variables.find((v) => v.key === "solvent");
    expect(solventVar?.categoryDescriptors?.MeCN?.dielectric).toBeCloseTo(37.5, 1);
    expect(designIngested.provenance.sourceType).toBe("doe-matrix");

    const spectrum: SpectrumQuantPayload = {
      spectrumResultId: "spec-hmf-batch1",
      projectId: "proj-hmf",
      experimentId: "exp-hmf-1",
      title: "HPLC Batch 1 Quantification",
      modality: "hplc-dad",
      baselineMethod: "asls",
      pipelineCompletedStages: ["import", "quantification", "batch_analysis"],
      calibrations: [],
      samples: [
        {
          sampleId: "EXP-R1-001",
          sampleName: "HMF-Run1",
          sourceFileName: "EXP-R1-001.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 48.2, selectivityPct: 86.5 },
          qcWarnings: [],
        },
        {
          sampleId: "EXP-R1-002",
          sampleName: "HMF-Run2",
          sourceFileName: "EXP-R1-002.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 79.4, selectivityPct: 92.8 },
          qcWarnings: [],
        },
        {
          sampleId: "EXP-R1-003",
          sampleName: "HMF-Run3",
          sourceFileName: "EXP-R1-003.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 84.1, selectivityPct: 88.0 },
          qcWarnings: [],
        },
        {
          sampleId: "EXP-R1-004",
          sampleName: "HMF-Run4",
          sourceFileName: "EXP-R1-004.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 62.0, selectivityPct: 90.1 },
          qcWarnings: [],
        },
        {
          sampleId: "EXP-R1-005",
          sampleName: "HMF-Run5-Outlier",
          sourceFileName: "EXP-R1-005.csv",
          vendorFormat: "agilent_ch_csv",
          peaks: [],
          metrics: { yieldPct: 8.5, selectivityPct: 22.0 },
          isOutlier: true,
          outlierZScore: 3.4,
          qcWarnings: ["Humin char formation"],
        },
      ],
      batchSummary: {
        sampleCount: 5,
        quantifiedCount: 5,
        outlierCount: 1,
        bestSampleId: "EXP-R1-003",
        bestYieldPct: 84.1,
      },
      createdAt: "2026-12-10T02:00:00Z",
      warnings: [],
    };

    const specIngested = ingestSpectrumPayloadToCampaign(spectrum, {
      campaign: designIngested.campaign,
      design,
    });

    expect(specIngested.observations.length).toBe(5);
    const feasibleCount = specIngested.observations.filter((o) => o.feasible).length;
    const infeasibleOutlier = specIngested.observations.find((o) => o.sampleId === "EXP-R1-005");
    expect(feasibleCount).toBe(4);
    expect(infeasibleOutlier?.feasible).toBe(false);
    expect(specIngested.provenance.map((p) => p.sourceType)).toEqual(["doe-matrix", "spectrum-quant"]);
    expect(specIngested.campaign.recommendations.length).toBe(4);
    expect(specIngested.campaign.hypervolume).toBeGreaterThan(0);
  });
});
