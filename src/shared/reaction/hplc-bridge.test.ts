import { describe, expect, it } from "vitest";
import { analyzeHplc } from "../hplc/analysis.js";
import { applyPhotoreactionPreset, photoreactionCurves } from "../hplc/photoreaction-presets.js";
import { defaultHplcConfig, type HplcBatch, type HplcReport } from "../hplc/types.js";
import {
  buildHplcBackfillCommands,
  ensurePhotoreactionCalibrations,
  matchHplcBatchToReactionBatch,
} from "./hplc-bridge.js";
import { photoreactionProject, photoreactionSpace, photoreactionTemplate } from "./photoreaction-bo.js";
import {
  applyReactionCommand,
  createProjectInput,
  newProject,
  projectSchema,
  validateProjectReferences,
} from "./project.js";

const fixedAt = "2026-12-08T12:00:00.000Z";

function makePhotoreactionHplcBatch(reports: HplcReport[], name = "2025-光还原实测序列"): HplcBatch {
  const batch: HplcBatch = {
    schema: 1,
    id: crypto.randomUUID(),
    name,
    createdAt: fixedAt,
    revision: 1,
    files: reports.map((report) => ({
      id: report.fileID,
      path: report.path,
      format: report.format,
      state: "parsed",
    })),
    reports,
    curves: photoreactionCurves("photoreaction-2025"),
    references: [],
    config: defaultHplcConfig(),
    importWarnings: [],
    analysis: { results: [], warnings: [] },
    audit: [],
  };
  applyPhotoreactionPreset(batch, fixedAt);
  batch.analysis = analyzeHplc(batch.reports, batch.curves, batch.config, batch.importWarnings);
  return batch;
}

// Helper computing 2025 ChemStation peak area for target mg/mL concentration
function area2025(analyte: "bh" | "bp" | "bpin", mgMl: number): number {
  const equations = {
    bh: { m: 10792.75122, b: -18.73928 },
    bp: { m: 10231.14245, b: -13.89691 },
    bpin: { m: 14514.23175, b: -49.43065 },
  };
  const { m, b } = equations[analyte];
  return Number((m * mgMl + b).toFixed(2));
}

describe("HPLC-to-Reaction quantitative HITL backfill bridge", () => {
  it("skips ACN blanks, matches by condition number/tube/index, and flags evaporation & mismatches", () => {
    const project = photoreactionProject(undefined, fixedAt);
    const opt = project.optimizationRuns[0];
    applyReactionCommand(
      project,
      { type: "reviewOptimization", runId: opt.id, decision: "accepted", reviewer: "审核员", note: "执行前 3 组推荐条件" },
      fixedAt,
    );
    applyReactionCommand(
      project,
      {
        type: "batch",
        request: {
          name: "第 2 轮 · HITL 实测批次",
          source: "optimization",
          sourceId: opt.id,
          keys: opt.recommendations.slice(0, 3).map((item) => item.key),
          repeats: 1,
          mode: "manual",
          placement: "tubes",
          fixedCodes: ["BP"],
          referenceMmol: 0.2,
          operator: "实验员",
          protocol: "2000 µL 定容旋盖照射后取 10 µL + 990 µL ACN 进行 HPLC 定量。",
        },
      },
      fixedAt,
    );
    const rxBatch = project.batches[1];
    const [c1, c2, c3] = rxBatch.conditions;

    const reports: HplcReport[] = [
      // Pure solvent blank (ACN) with only a tiny solvent-front noise peak at 0.65 min -> should be skipped
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "ACN-blank.pdf",
        format: "area-percent",
        sampleName: "ACN",
        mismatched: false,
        peaks: [{ id: "p-blank", number: 1, retentionMin: 0.65, area: 12.4 }],
      },
      // Out-of-order match by condition number (c3): 100% conversion (no BP peak at 2.982 min!)
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: `${c3.number}.pdf`,
        format: "area-percent",
        sampleName: `Run_${c3.number}`,
        mismatched: false,
        peaks: [
          { id: "p3-bh", number: 1, retentionMin: 2.001, area: area2025("bh", 0.015) },
          { id: "p3-bpin", number: 2, retentionMin: 5.834, area: area2025("bpin", 0.165) },
        ],
      },
      // Match by tube position ("Tube 2" -> c2): solvent evaporation (>105% apparent mass balance!)
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "Tube-2.pdf",
        format: "area-percent",
        sampleName: "Sample Tube 2",
        mismatched: false,
        peaks: [
          { id: "p2-bh", number: 1, retentionMin: 2.001, area: area2025("bh", 0.03) },
          { id: "p2-bp", number: 2, retentionMin: 2.982, area: area2025("bp", 0.05) },
          { id: "p2-bpin", number: 3, retentionMin: 5.834, area: area2025("bpin", 0.145) },
        ],
      },
      // Match by trailing numeric index ("Photochem-01" -> c1): normal clean mass balance
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "Photochem-01.pdf",
        format: "area-percent",
        sampleName: "Photochem-01",
        mismatched: false,
        peaks: [
          { id: "p1-bh", number: 1, retentionMin: 2.001, area: area2025("bh", 0.014) },
          { id: "p1-bp", number: 2, retentionMin: 2.982, area: area2025("bp", 0.02) },
          { id: "p1-bpin", number: 3, retentionMin: 5.834, area: area2025("bpin", 0.142) },
        ],
      },
    ];

    const hplcBatch = makePhotoreactionHplcBatch(reports);
    const matching = matchHplcBatchToReactionBatch(hplcBatch, rxBatch);

    expect(matching.unmatchedSamples).toEqual([]);
    expect(matching.matches).toHaveLength(3);
    expect(matching.matches.map((m) => m.sampleName)).toEqual([
      "Photochem-01",
      "Sample Tube 2",
      `Run_${c3.number}`,
    ]);

    // Tube 2 has ~27% BP + ~16% BH + ~79% BPIN => ~122% mass balance -> evaporation warning
    expect(matching.matches[1].massBalancePct).toBeGreaterThan(105);
    expect(matching.matches[1].warnings).toContain("表观物料衡算偏高（疑似溶剂挥发浓缩）");

    // c3 has 100% conversion (no BP peak)
    expect(matching.matches[2].conversionPct).toBeCloseTo(100, 5);
    expect(matching.matches[2].warnings).toEqual([]);
  });

  it("ensures missing calibrations on blank projects and executes backfill commands end-to-end including 100% conversion", () => {
    const project = newProject(
      createProjectInput.parse({
        ...photoreactionTemplate,
        name: "空白新建光反应回填测试",
        isDemo: false,
      }),
      fixedAt,
    );
    const apply = (cmd: Parameters<typeof applyReactionCommand>[1]) =>
      applyReactionCommand(project, cmd, fixedAt);

    apply({ type: "space", confirmRemoval: false, space: photoreactionSpace });
    apply({ type: "screen", request: { design: "doe", sampleSize: 2, repeats: 1 } });
    const screen = project.screenings[0];
    apply({
      type: "batch",
      request: {
        name: "实测批次 1",
        source: "screening",
        sourceId: screen.id,
        keys: screen.selected.map((item) => item.key),
        repeats: 1,
        mode: "manual",
        placement: "tubes",
        fixedCodes: ["BP"],
        referenceMmol: 0.2,
        operator: "实验组",
        protocol: "2000 µL 定容配液，光照后 DF = 100 稀释进样。",
      },
    });
    const rxBatch = project.batches[0];

    const reports: HplcReport[] = [
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "空白对照.pdf",
        format: "area-percent",
        sampleName: "空白对照",
        mismatched: false,
        noPeaks: true,
        peaks: [],
      },
      // Sample 1: standard partial conversion
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "Sample-1.pdf",
        format: "area-percent",
        sampleName: "Sample-1",
        mismatched: false,
        peaks: [
          { id: "s1-bh", number: 1, retentionMin: 2.001, area: area2025("bh", 0.016) },
          { id: "s1-bp", number: 2, retentionMin: 2.982, area: area2025("bp", 0.025) },
          { id: "s1-bpin", number: 3, retentionMin: 5.834, area: area2025("bpin", 0.135) },
        ],
      },
      // Sample 2: 100% conversion with trace substrate below lowest calibration range (0.002 mg/mL < 0.01 mg/mL)
      // and no detectable benzhydrol byproduct
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "Sample-2.pdf",
        format: "area-percent",
        sampleName: "Sample-2",
        mismatched: false,
        peaks: [
          { id: "s2-bp-trace", number: 1, retentionMin: 2.982, area: area2025("bp", 0.002) },
          { id: "s2-bpin", number: 2, retentionMin: 5.834, area: area2025("bpin", 0.168) },
        ],
      },
    ];
    const hplcBatch = makePhotoreactionHplcBatch(reports);

    // Step 1: ensure calibrations on a blank project
    const missingCurves = ensurePhotoreactionCalibrations(project, hplcBatch);
    expect(missingCurves).toHaveLength(3);
    for (const input of missingCurves) {
      apply({ type: "calibration", input });
    }
    expect(ensurePhotoreactionCalibrations(project, hplcBatch)).toEqual([]);

    // Step 2: build & apply backfill commands on draft batch
    const plan = buildHplcBackfillCommands(project, rxBatch.id, hplcBatch);
    expect(plan.matchedCount).toBe(2);
    expect(plan.skippedSamples).toContain("空白对照");

    for (const command of plan.commands) {
      apply(command);
    }

    expect(() => projectSchema.parse(project)).not.toThrow();
    expect(() => validateProjectReferences(project)).not.toThrow();
    expect(project.batches[0].status).toBe("completed");
    expect(project.results).toHaveLength(2);

    const [res1, res2] = project.results;
    expect(res1.flags).toEqual([]);
    expect(res1.substrate).toBeDefined();
    expect(res1.byproducts).toHaveLength(1);
    expect(res1.yieldPct).toBeCloseTo((0.135 * 100 * 2) / 366.46 / 0.5 / 0.2 * 100, 1);

    // Sample 2 used measuredSubstrate instead of extrapolating trace BP below calibration xRange!
    expect(res2.flags).toEqual([]);
    expect(res2.substrate).toBeUndefined();
    expect(res2.input.measuredSubstrate?.evidence).toContain("Sample-2");
    expect(res2.conversionPct).toBeGreaterThan(98);
    expect(res2.byproducts).toEqual([]);
  });

  it("flags mismatched report filenames and closes a full Round-2 GP-EI HITL optimization loop", () => {
    const project = photoreactionProject(undefined, fixedAt);
    const round1Opt = project.optimizationRuns[0];
    const apply = (cmd: Parameters<typeof applyReactionCommand>[1]) =>
      applyReactionCommand(project, cmd, fixedAt);

    apply({
      type: "reviewOptimization",
      runId: round1Opt.id,
      decision: "accepted",
      reviewer: "教学审核",
      note: "采纳前 2 组建议进入实测回环",
    });
    apply({
      type: "batch",
      request: {
        name: "第 2 轮 · 闭环验证",
        source: "optimization",
        sourceId: round1Opt.id,
        keys: round1Opt.recommendations.slice(0, 2).map((item) => item.key),
        repeats: 1,
        mode: "manual",
        placement: "tubes",
        fixedCodes: ["BP"],
        referenceMmol: 0.2,
        operator: "实验员",
        protocol: "2000 µL 恒定体积旋盖反应后 HPLC 定量。",
      },
    });
    const round2Batch = project.batches[1];

    const mismatchedReportId = crypto.randomUUID();
    const reports: HplcReport[] = [
      {
        id: mismatchedReportId,
        fileID: crypto.randomUUID(),
        path: "WrongOuterFile.pdf",
        format: "area-percent",
        sampleName: round2Batch.conditions[0].number,
        mismatched: true,
        peaks: [
          { id: "m1-bh", number: 1, retentionMin: 2.001, area: area2025("bh", 0.012) },
          { id: "m1-bp", number: 2, retentionMin: 2.982, area: area2025("bp", 0.015) },
          { id: "m1-bpin", number: 3, retentionMin: 5.834, area: area2025("bpin", 0.155) },
        ],
      },
      {
        id: crypto.randomUUID(),
        fileID: crypto.randomUUID(),
        path: "Tube-2.pdf",
        format: "area-percent",
        sampleName: round2Batch.conditions[1].number,
        mismatched: false,
        peaks: [
          { id: "m2-bh", number: 1, retentionMin: 2.001, area: area2025("bh", 0.011) },
          { id: "m2-bpin", number: 2, retentionMin: 5.834, area: area2025("bpin", 0.162) },
        ],
      },
    ];
    const hplcBatch = makePhotoreactionHplcBatch(reports);
    // Confirm identity on mismatched report so it is eligible for HITL backfill while retaining mismatch QC warning
    hplcBatch.config.reviews[mismatchedReportId] = { identityConfirmed: true };
    hplcBatch.analysis = analyzeHplc(hplcBatch.reports, hplcBatch.curves, hplcBatch.config);

    expect(ensurePhotoreactionCalibrations(project, hplcBatch)).toEqual([]);
    const backfill = buildHplcBackfillCommands(project, round2Batch.id, hplcBatch);
    expect(backfill.matchedCount).toBe(2);
    expect(backfill.qcWarnings.some((w) => w.includes("PDF 内外样品编号不一致"))).toBe(true);

    for (const cmd of backfill.commands) apply(cmd);
    expect(project.batches[1].status).toBe("completed");

    apply({
      type: "optimize",
      input: {
        screeningId: project.screenings[0].id,
        count: 6,
        analyte: "苯频哪醇",
        objectives: [
          { metric: "yieldPct", direction: "maximize", weight: 1 },
          { metric: "selectivityPct", direction: "maximize", weight: 0.8 },
          { metric: "durationMin", direction: "minimize", weight: 0.2 },
        ],
      },
    });
    const round2Opt = project.optimizationRuns[1];
    expect(round2Opt.strategy).toBe("matern-ei");
    expect(round2Opt.modelConditions).toBe(10);
  });
});
