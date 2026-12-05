import { describe, expect, it } from "vitest";
import { agentRequest, validateAgentResponse } from "./agents.js";
import { demoProject, demoTemplate } from "./demo.js";
import { calculateCharge } from "./experiments.js";
import { optimizeReaction, type Observation } from "./optimizer.js";
import { applyReactionCommand, createProjectInput, newProject } from "./project.js";
import { fitCalibration, quantify, replicateStatistics } from "./quantitation.js";
import { reagent, type CalibrationCurve, type Candidate, type ChemicalSpace, type QuantitationInput } from "./schema.js";
import { conditionKey, screenSpace } from "./space.js";

const now = "2026-12-04T01:00:00.000Z";
const design = { design: "cartesian", sampleSize: 12, repeats: 1 } as const;
const rx = createProjectInput.parse({ name: "Reaction A", reaction: { name: "Example" } });

function compound(code: string, ready = true) {
  return reagent.parse({ code, name: code, category: "fixture", molarMass: 100, charge: { basis: "amountMmol", value: 0.5 }, available: ready });
}

describe("reaction workspace and design", () => {
  it("creates independent reaction projects and initializes the audit version", () => {
    const first = newProject(rx, now), second = newProject(rx, now);
    expect(first.id).not.toBe(second.id);
    applyReactionCommand(first, { type: "edit", name: "Renamed", reaction: first.reaction }, now);
    expect(first.audit.at(-1)).toMatchObject({ revision: 1, action: "edit" });
    expect(second.name).toBe("Reaction A");
    expect(second.audit).toHaveLength(1);
  });

  it("creates all 4,896 unique conditions from 144 × 2 × 17 user levels", () => {
    const categories = [144, 2, 17].map((count, i) => Array.from({ length: count }, (_, j) => "G" + i + "-" + j));
    const space: ChemicalSpace = {
      reagents: categories.flat().map((code) => compound(code)),
      factors: categories.map((levels, i) => ({ key: "factor" + i, label: "Factor " + i, kind: "reagent", levels })),
      rules: [],
    };
    const generated = screenSpace(space, design, new Set(), 1);
    expect(generated).toMatchObject({ theoretical: 4896, generated: 4896, filtered: [] });
    expect(new Set(generated.selected.map((item) => item.key)).size).toBe(4896);
  });

  it("records duplicate, unavailable, safety and prior-experiment filters", () => {
    const space: ChemicalSpace = {
      reagents: [compound("A"), compound("B", false), compound("C")],
      factors: [
        { key: "solvent", label: "Solvent", kind: "reagent", levels: ["A", "A", "B", "C"] },
        { key: "temperatureC", label: "Temperature", kind: "numeric", levels: [25, 35] },
      ],
      rules: [{ type: "safety", label: "Fixture restriction", when: { solvent: "C", temperatureC: 35 } }],
    };
    const prev = new Set([conditionKey({ solvent: "A", temperatureC: 25 })]);
    const result = screenSpace(space, design, prev, 1);
    expect(result.selected).toHaveLength(2);
    expect(result.filtered.map((item) => item.reason).sort()).toEqual(["duplicate", "duplicate", "previous", "safety", "unavailable", "unavailable"]);
    expect(() => screenSpace({ ...space, reagents: [] }, design, prev, 1)).toThrow("不存在的试剂");
  });

  it("generates orthogonal and one-factor matrices and records DOE sampling", () => {
    const levels = (n: number): ChemicalSpace => ({
      reagents: [], rules: [],
      factors: ["a", "b", "c"].map((key) => ({ key, label: key, kind: "numeric", levels: Array.from({ length: n }, (_, i) => i) })),
    });
    const make = (method: "oneFactor" | "orthogonal" | "doe", n: number) =>
      screenSpace(levels(n), { ...design, design: method, sampleSize: 3 }, new Set(), 0);
    expect(make("oneFactor", 3).selected).toHaveLength(7);
    expect(make("orthogonal", 2).selected).toHaveLength(4);
    const l9 = make("orthogonal", 3);
    expect(new Set(l9.selected.map(({ values }) => String(values.a) + ":" + values.c)).size).toBe(9);
    expect(make("doe", 3).filtered.filter((item) => item.reason === "sample")).toHaveLength(24);
  });

  it("calculates mmol, units, mass, and stock volume, refusing unknown properties", () => {
    const solid = compound("A");
    expect(calculateCharge(solid, 0.25)).toMatchObject({ amountMmol: 0.5, massMg: 50, equivalents: 2 });
    const stock = { ...solid, stockMolL: 0.1, charge: { basis: "equivalents", value: 2 } } as const;
    expect(calculateCharge(stock, 0.25)).toMatchObject({ massMg: 50, amountMmol: 0.5, volumeMl: 5, concentrationMolL: 0.1 });
    expect(() => calculateCharge({ ...solid, molarMass: undefined }, 1)).toThrow("缺少分子量");
  });

  it("requires human approval before running and yields unique, correctly assigned repeats", () => {
    const project = newProject(rx, now);
    const apply = (command: Parameters<typeof applyReactionCommand>[1]) => applyReactionCommand(project, command, now);
    apply({ type: "space", confirmRemoval: false, space: {
      reagents: [compound("A")], factors: [{ key: "solvent", label: "Solvent", kind: "reagent", levels: ["A"] }], rules: [],
    } });
    apply({ type: "screen", request: design });
    const screen = project.screenings[0];
    apply({ type: "batch", request: {
      name: "batch", source: "screening", sourceId: screen.id, keys: [screen.selected[0].key], repeats: 2, mode: "manual",
      placement: "wells", fixedCodes: [], referenceMmol: 0.5, operator: "Analyst", protocol: "Record fixture charges.",
    } });
    const batch = project.batches[0];
    expect(batch.conditions.map((c) => c.position)).toEqual(["P1 A1", "P1 A2"]);
    expect(new Set(batch.conditions.map((c) => c.number)).size).toBe(2);
    expect(() => apply({ type: "startBatch", batchId: batch.id })).toThrow("先通过人工审核");
    apply({ type: "approveBatch", batchId: batch.id, reviewer: "Reviewer" });
    apply({ type: "startBatch", batchId: batch.id });
    expect(() => apply({ type: "finishBatch", batchId: batch.id })).toThrow("所有实验记录");
    const actualCharges = [{ code: "A", value: 50, unit: "mg" as const }];
    for (const condition of batch.conditions) apply({ type: "saveRecord", batchId: batch.id, conditionId: condition.id,
      record: { operator: "Analyst", observations: "", actualCharges } });
    apply({ type: "finishBatch", batchId: batch.id });
    expect(batch.status).toBe("completed");
  });
});

describe("UPLC calibration and independent reaction metrics", () => {
  const demo = demoProject(demoTemplate, now);
  const calibration = demo.curves[0];
  const sample = demo.results[0].input;

  it("fits FFCA / FA concentration and response ratios", () => {
    expect(calibration.slope).toBeCloseTo(1);
    expect(calibration.intercept).toBeCloseTo(0.05);
    expect(calibration.r2).toBeCloseTo(1);
    expect(calibration.residuals.every(({ residual }) => Math.abs(residual) < 1e-14)).toBe(true);
    const { product } = quantify(sample, demo.curves);
    expect(product.sampleConcentrationMm).toBeCloseTo(0.5);
    expect(product.reactionConcentrationMm).toBeCloseTo(50);
    expect(product.amountMmol).toBeCloseTo(0.05);
  });

  it("computes yield independently and requires a substrate measurement for conversion and selectivity", () => {
    const without = quantify(sample, demo.curves);
    expect(without.yieldPct).toBeCloseTo(50);
    expect(without.conversionPct).toBeUndefined();
    expect(without.selectivityPct).toBeUndefined();
    const withEvidence = quantify({ ...sample, measuredSubstrate: { mmol: 0.025, evidence: "Independent assay" } }, demo.curves);
    expect(withEvidence.conversionPct).toBeCloseTo(75);
    expect(withEvidence.selectivityPct).toBeCloseTo(100 * 0.05 / 0.075);
    expect(quantify({ ...sample, reactionVolumeMl: undefined }, demo.curves).yieldPct).toBeUndefined();
    expect(quantify({ ...sample, peaks: [sample.peaks[0], { ...sample.peaks[1], area: 250 }] }, demo.curves).flags).not.toHaveLength(0);
  });

  it("checks external curves, unique peaks, and invalid calibration series", () => {
    const external: CalibrationCurve = {
      ...fitCalibration({
        name: "External", analyte: "FFCA", method: "external", toleranceMin: 0.05, source: "synthetic",
        retentionMin: 4, points: [0.2, 0.4, 0.6].map((concentrationMm) => ({ concentrationMm, area: 100 * concentrationMm + 5 })),
      }),
      id: crypto.randomUUID(), createdAt: now,
    };
    const input: QuantitationInput = { ...sample, product: { curveId: external.id } };
    expect(quantify(input, [external]).product.sampleConcentrationMm).toBeCloseTo(0.5);
    expect(() => quantify({ ...input, peaks: [...input.peaks, { retentionMin: 4.02, area: 55 }] }, [external])).toThrow("唯一匹配");
    expect(() => fitCalibration({ ...external, points: external.points.map((p) => ({ ...p, area: 1 })) })).toThrow("斜率");
  });

  it("reports sample standard deviation and missing single-replicate uncertainty", () => {
    expect(replicateStatistics([49, 51, 53])).toEqual({ n: 3, mean: 51, sd: 2 });
    expect(replicateStatistics([70])).toEqual({ n: 1, mean: 70, sd: undefined });
    expect(replicateStatistics([])).toEqual({ n: 0 });
  });
});

describe("research agent validation and next-round optimization", () => {
  it("validates strict JSON, keys, and literal citations within the selected source page", () => {
    const request = agentRequest.parse({ kind: "literature", question: "", source: {
      title: "Local fixture", reference: "fixture.pdf", pages: [{ page: 2, text: "The reaction in water gave 56% yield." }],
    } });
    const output = { summary: "One sourced outcome", findings: [], candidateKeys: [], literature: [
      { page: 2, fields: [{ field: "yield", value: "56%", quote: "water gave 56% yield." }] },
    ] };
    expect(validateAgentResponse(JSON.stringify(output), request, new Set(), new Set()).literature).toHaveLength(1);
    expect(() => validateAgentResponse(JSON.stringify(output).replaceAll("56%", "76%"), request, new Set(), new Set())).toThrow("原文不一致");
    expect(() => validateAgentResponse(JSON.stringify(output).replace('"value":"56%"', '"value":"6%"'), request, new Set(), new Set()))
      .toThrow("原文不一致");
    const designRequest = agentRequest.parse({ kind: "design", question: "" });
    expect(() => validateAgentResponse(JSON.stringify({ ...output, literature: [], candidateKeys: ["UNLISTED"] }), designRequest, new Set(), new Set())).toThrow("未授权");
    expect(() => validateAgentResponse("invalid", request, new Set(), new Set())).toThrow("JSON");
  });

  it("uses exploration with no invented predictions and finite EI with real input observations", () => {
    const candidate = (n: number): Candidate => ({ key: conditionKey({ timeMin: n }), values: { timeMin: n } });
    const candidates = [6, 8, 10, 12].map(candidate);
    const input = { screeningId: crypto.randomUUID(), count: 3, objectives: [
      { metric: "yieldPct", direction: "maximize", weight: 1 },
      { metric: "cost", direction: "minimize", weight: 0.3 },
    ] } as const;
    const objectives = [...input.objectives];
    const exploration = optimizeReaction({ ...input, objectives }, candidates, []);
    expect(exploration).toMatchObject({ strategy: "initial-exploration", trainingConditions: 0 });
    expect(exploration.recommendations.every((item) => item.expectedImprovement === undefined)).toBe(true);
    const observations: Observation[] = [1, 2, 3, 4, 5, 7].map((n) => ({
      id: crypto.randomUUID(), condition: { timeMin: n }, metrics: { yieldPct: n * 11, cost: n === 5 ? 1 : n },
    }));
    const result = optimizeReaction({ ...input, objectives }, candidates, observations);
    expect(result).toMatchObject({ strategy: "matern-ei", trainingConditions: 6, modelConditions: 6 });
    expect(result.recommendations.every((item) => Number.isFinite(item.expectedImprovement) && candidates.some((c) => c.key === item.key))).toBe(true);
    expect(result.paretoKeys).toContain(conditionKey({ timeMin: 5 }));
  });
});
