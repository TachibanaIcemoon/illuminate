import { describe, expect, it } from "vitest";
import { demoProject, demoTemplate } from "./demo.js";
import {
  buildPhotoreactionDispensingRows,
  isPhotoreactionProject,
  PHOTOREACTION_OPTIMIZATION_PRESETS,
  photoreactionCalibrationInputs,
  photoreactionDispensingTable,
  photoreactionProject,
  photoreactionSpace,
  photoreactionTemplate,
} from "./photoreaction-bo.js";
import {
  applyReactionCommand,
  createProjectInput,
  newProject,
  previewProjectRound,
  projectSchema,
  validateProjectReferences,
} from "./project.js";
import { fitCalibration } from "./quantitation.js";
import { screenSpace } from "./space.js";

const fixedAt = "2026-12-08T10:00:00.000Z";

describe("benzophenone photoreduction multi-objective BO template", () => {
  it("supports template field on createProjectInput without leaking template onto strict ReactionProject", () => {
    const parsed = createProjectInput.parse(photoreactionTemplate);
    expect(parsed.template).toBe("photoreaction-bo");
    const blank = newProject(parsed, fixedAt);
    expect("template" in blank).toBe(false);
    expect(() => projectSchema.parse(blank)).not.toThrow();
  });

  it("converts verified 2025 and 2024 mg/mL external calibrations into mmol/L curves", () => {
    const curves2025 = photoreactionCalibrationInputs("photoreaction-2025");
    expect(curves2025.map((c) => c.analyte)).toEqual(["苯频哪醇", "二苯甲酮", "二苯甲醇"]);
    expect(curves2025.map((c) => c.retentionMin)).toEqual([5.834, 2.982, 2.001]);
    expect(curves2025.map((c) => c.toleranceMin)).toEqual([0.15, 0.12, 0.10]);

    for (const input of curves2025) {
      const fitted = fitCalibration(input);
      expect(fitted.points).toHaveLength(6);
      expect(fitted.r2).toBeGreaterThan(0.999);
      expect(fitted.slope).toBeGreaterThan(0);
    }

    // 0.50 mg/mL benzopinacole (MW 366.46) => 1.364405 mmol/L
    expect(curves2025[0].points.at(-1)?.concentrationMm).toBeCloseTo(500 / 366.46, 5);

    const curves2024 = photoreactionCalibrationInputs("photoreaction-2024");
    expect(curves2024.map((c) => c.retentionMin)).toEqual([5.776, 2.942, 1.978]);
    expect(curves2024[0].points).toHaveLength(5);
  });

  it("defines the 6-factor photoreaction chemical space with safety and feasibility rules", () => {
    const screen = screenSpace(
      photoreactionSpace,
      { design: "cartesian", sampleSize: 24, repeats: 1 },
      new Set(),
      1,
    );
    // 2 * 4 * 5 * 4 * 5 * 5 = 4,000 theoretical; 160 (safety) + 200 (feasibility) - 8 (overlap) = 352 excluded
    expect(screen.theoretical).toBe(4000);
    expect(screen.generated).toBe(4000);
    expect(screen.filtered).toHaveLength(352);
    expect(screen.selected).toHaveLength(3648);
  });

  it("initializes photoreactionProject with 8 clean observations and active matern-ei GP recommendations", () => {
    const project = photoreactionProject(undefined, fixedAt);
    expect(() => projectSchema.parse(project)).not.toThrow();
    expect(() => validateProjectReferences(project)).not.toThrow();
    expect(isPhotoreactionProject(project)).toBe(true);
    expect(isPhotoreactionProject(demoProject(demoTemplate, fixedAt))).toBe(false);

    expect(project.curves).toHaveLength(3);
    expect(project.batches).toHaveLength(1);
    const batch = project.batches[0];
    expect(batch.status).toBe("completed");
    expect(batch.conditions).toHaveLength(8);
    expect(batch.conditions[0].values).toEqual({
      solventCode: "MECN",
      dipeaEquiv: 2,
      hoacEquiv: 8,
      sensitizerMg: 2,
      lightIntensityPct: 30,
      timeMin: 120,
    });

    expect(project.results).toHaveLength(8);
    for (const result of project.results) {
      expect(result.flags).toEqual([]);
      expect(result.yieldPct).toBeGreaterThan(10);
      expect(result.yieldPct).toBeLessThanOrEqual(100);
      expect(result.conversionPct).toBeGreaterThan(15);
      expect(result.selectivityPct).toBeGreaterThan(40);
      expect(result.byproducts).toHaveLength(1);
    }

    expect(project.optimizationRuns).toHaveLength(1);
    const opt = project.optimizationRuns[0];
    expect(opt.strategy).toBe("matern-ei");
    expect(opt.trainingConditions).toBe(8);
    expect(opt.modelConditions).toBe(8);
    expect(opt.recommendations).toHaveLength(6);
    expect(opt.recommendations.every((rec) => Number.isFinite(rec.expectedImprovement))).toBe(true);
    expect(opt.paretoKeys.length).toBeGreaterThanOrEqual(1);

    for (const preset of PHOTOREACTION_OPTIMIZATION_PRESETS) {
      const preview = previewProjectRound(project, {
        count: preset.count,
        analyte: preset.analyte,
        objectives: preset.objectives.map((item) => ({ ...item })),
      });
      expect(preview.recommendations).toHaveLength(preset.count);
    }
  });

  it("maintains the 2000 uL constant-volume dispensing invariant and neat equivalents across all conditions", () => {
    const project = photoreactionProject({ name: "自定义光还原项目" }, fixedAt);
    expect(project.name).toBe("自定义光还原项目");
    const batch = project.batches[0];
    const rows = buildPhotoreactionDispensingRows(batch);
    expect(rows).toHaveLength(8);

    // Condition 1: standard baseline (0.2 mmol BP, 2 eq DIPEA, 8 eq HOAc, 2 mg PS)
    expect(rows[0]).toMatchObject({
      bpStockUl: 400,
      psStockUl: 100,
      dipeaStockUl: 200,
      hoacStockUl: 400,
      pureSolventTopUpUl: 900,
      totalVolumeUl: 2000,
      bpSolidMg: 36.4,
      dipeaNeatUl: 69.7,
      hoacNeatUl: 91.6,
    });

    for (const row of rows) {
      const sum =
        row.bpStockUl +
        row.psStockUl +
        row.dipeaStockUl +
        row.hoacStockUl +
        row.pureSolventTopUpUl;
      expect(sum).toBeCloseTo(2000, 6);
      expect(row.pureSolventTopUpUl).toBeGreaterThanOrEqual(400);
    }

    // Verify dispensing table structure and accepted-optimization Batch #2 constant-volume invariant
    const table = photoreactionDispensingTable(batch);
    expect(table).toHaveLength(9);
    expect(table[0]).toContain("纯溶剂补足 (µL)");

    const opt = project.optimizationRuns[0];
    applyReactionCommand(
      project,
      { type: "reviewOptimization", runId: opt.id, decision: "accepted", reviewer: "实验审核", note: "进入第 2 轮验证" },
      fixedAt,
    );
    applyReactionCommand(
      project,
      {
        type: "batch",
        request: {
          name: "第 2 轮 · GP-EI 推荐验证批次",
          source: "optimization",
          sourceId: opt.id,
          keys: opt.recommendations.map((item) => item.key),
          repeats: 1,
          mode: "manual",
          placement: "tubes",
          fixedCodes: ["BP"],
          referenceMmol: 0.2,
          operator: "实验教学组",
          protocol: "2000 µL 恒定体积自动分液与旋盖密封光照。",
        },
      },
      fixedAt,
    );
    const round2Rows = buildPhotoreactionDispensingRows(project.batches[1]);
    expect(round2Rows).toHaveLength(6);
    for (const row of round2Rows) {
      expect(
        row.bpStockUl + row.psStockUl + row.dipeaStockUl + row.hoacStockUl + row.pureSolventTopUpUl,
      ).toBeCloseTo(2000, 6);
      expect(row.pureSolventTopUpUl).toBeGreaterThanOrEqual(400);
    }
  });
});
