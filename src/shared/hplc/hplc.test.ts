import { describe, expect, it } from "vitest";
import { analyzeHplc, fitExternalCalibration, groupStatistics } from "./analysis.js";
import { parseChemStation } from "./chemstation.js";
import { defaultHplcConfig, type HplcCurve, type HplcReport } from "./types.js";

const compound = { id: "b", name: "B", role: "product", retentionMin: 2.01, molecularWeight: 200, productPerSubstrate: .5 } as const;
const report: HplcReport = {
  id: "sample", fileID: "input", path: "folder/Run-2.pdf", sampleName: "Run-1", format: "area-percent",
  mismatched: true, peaks: [
    { id: "p1", number: 1, retentionMin: 2, area: 40 },
    { id: "p2", number: 2, retentionMin: 2.04, area: 50 },
    { id: "p3", number: 3, retentionMin: 12, area: 600 },
  ],
};
const curve: HplcCurve = {
  id: "c", compound: "B", source: "standard", method: "fitted", review: "reviewed",
  ...fitExternalCalibration([0, .1, .2, .3].map((concentrationMgMl) => ({ concentrationMgMl, area: concentrationMgMl * 100 + 10 }))),
};

describe("HPLC interpretation and quantitative QC", () => {
  it("preserves original units, genuine amounts, and explicitly undetected compounds", () => {
    const parsed = parseChemStation([{ page: 1, lines: [
      "Sample Name: sample-1", "External Standard Report (Sample Amount is 0!)",
      "RetTime Type Area Amt/Area Amount Grp Name", "[min] [mAU*s] [µg/mL]",
      "2.002 BV 55.3 0.005 125.67 B", "2.982 - - - A", "Totals : 125.67",
      "Area B at exp. RT: 2.002", "Correlation: 0.9999", "Residual Std. Dev.: 1.187",
      "m: 330.4", "b: -3", "Calibration Range: 0.01–0.25 mg/mL",
    ] }], { fileID: "original", path: "sample-1.pdf" });
    expect(parsed.issues).toEqual([]);
    expect(parsed.report?.peaks[0]).toMatchObject({ reportedAmount: 125.67, amountMgMl: .12567, reportedAmountUnit: "µg/mL" });
    expect(parsed.report?.notDetected?.[0]).toMatchObject({ compound: "A", retentionMin: 2.982, page: 1 });
    expect(parsed.curves[0]).toMatchObject({ correlation: .9999, residualSD: 1.187, rangeMgMl: [.01, .25] });
    expect(parsed.curves[0].r2).toBeUndefined();
  });

  it("keeps overlapping candidates unresolved and preserves excluded identities", () => {
    const config = defaultHplcConfig([compound]);
    const initial = analyzeHplc([report], [curve], config);
    expect(initial.results[0].excluded).toBe(true);
    expect(initial.results[0].measurements[0]).toMatchObject({ state: "review" });
    expect(initial.warnings.map((issue) => issue.code)).toContain("ambiguous-peak");
    expect(initial.warnings.map((issue) => issue.code)).toContain("name-mismatch");
    config.reviews["sample"] = { identityConfirmed: true, group: "bench", peakIDs: { b: "p1" } };
    config.reaction = { sampleVolumeUl: 50, solventVolumeUl: 450, volumeMl: 2, initialMmol: .2 };
    const reviewed = analyzeHplc([report], [curve], config);
    expect(reviewed.results[0].excluded).toBe(false);
    expect(reviewed.warnings.map((issue) => issue.code)).toContain("name-mismatch-reviewed");
    const result = reviewed.results[0].measurements[0];
    expect(result.concentrationMgMl).toBeCloseTo(.3);
    expect(result.massMg).toBeCloseTo(6);
    expect(result.yieldPct).toBeCloseTo(30);
    expect(result.selectivityPct).toBeUndefined();
    expect(groupStatistics([{ name: "test", results: reviewed.results }], "yield", "B", "group"))
      .toEqual([{ label: "bench", n: 1, mean: result.yieldPct, sd: undefined }]);
  });

  it("flags negative concentrations and unknown calibrations without filling missing values", () => {
    const input = { ...report, mismatched: false, peaks: [{ id: "p1", number: 1, retentionMin: 2, area: 1 }] };
    const config = defaultHplcConfig([compound]);
    const negative = analyzeHplc([input], [curve], config);
    expect(negative.results[0].measurements[0].calculatedMgMl).toBeLessThan(0);
    expect(negative.results[0].measurements[0].concentrationMgMl).toBeUndefined();
    expect(negative.warnings.map((issue) => issue.code)).toEqual(expect.arrayContaining(["negative-concentration", "outside-calibration"]));
    const pending = analyzeHplc([input], [{ ...curve, review: "pending" }], config);
    expect(pending.results[0].measurements[0].calculatedMgMl).toBeUndefined();
    expect(pending.warnings.map((issue) => issue.code)).toContain("missing-curve");
  });
});

import { dedupeHplcCurves, hplcSampleStem, inferHplcGroupRules, retentionWindow } from "./analysis.js";
import {
  applyPhotoreactionPreset, BENZOPHENONE_PHOTOREACTION_PRESET, detectPhotoreactionSignature, enrichPhotoreactionCurve,
  normalizeOcrCompound, photoreactionCurves,
} from "./photoreaction-presets.js";
import type { HplcBatch, HplcPeak } from "./types.js";

const areaReport = (id: string, sampleName: string, peaks: [number, number][]): HplcReport => ({
  id, fileID: id + "-file", path: "20241211/" + sampleName + ".pdf", format: "area-percent", sampleName, mismatched: false,
  peaks: peaks.map(([retentionMin, area], index): HplcPeak => ({ id: "peak-" + (index + 1), number: index + 1, retentionMin, area })),
});

const presetBatch = (reports: HplcReport[], curves: HplcCurve[] = [], analytes: HplcBatch["config"]["analytes"] = []): HplcBatch => ({
  schema: 1, id: "b", name: "b", createdAt: "", revision: 0, files: [], reports, curves, references: [],
  config: defaultHplcConfig(analytes), importWarnings: [], analysis: { results: [], warnings: [] }, audit: [],
});

describe("verified benzophenone photoreaction preset", () => {
  it("reproduces the ChemStation equations from the verified calibration levels", () => {
    for (const profile of BENZOPHENONE_PHOTOREACTION_PRESET.profiles) for (const entry of profile.curves) {
      const fitted = fitExternalCalibration([...entry.points]);
      expect(fitted.slope! / entry.slope).toBeCloseTo(1, 4);
      // Table areas are printed to 0.01 mAU·s, so the refit intercept agrees to a few hundredths.
      expect(Math.abs(fitted.intercept! - entry.intercept)).toBeLessThan(0.05);
      expect(fitted.rangeMgMl).toEqual(profile.rangeMgMl);
    }
    expect(BENZOPHENONE_PHOTOREACTION_PRESET.reaction).toMatchObject({ initialMassMg: 36.4, initialMmol: .2, volumeMl: 2, sampleVolumeUl: 10, solventVolumeUl: 990 });
    expect(photoreactionCurves("photoreaction-2024").map((curve) => curve.retentionMin)).toEqual([1.978, 2.942, 5.776]);
  });

  it("uses a retention-proportional window: 2.942 stays ±0.10 min, 5.776 widens to ±0.124 min", () => {
    expect(retentionWindow(2.942, .1)).toBe(.1);
    expect(retentionWindow(5.776, .1)).toBeCloseTo(.1242, 4);
    expect(retentionWindow(5.776, .1, .05)).toBe(.05);
  });

  it("matches drifted 2024 area-percent peaks without capturing the 3.068 min impurity", () => {
    const reports = [
      areaReport("a02", "325B-A02", [[1.026, 49.4], [1.951, 21.9], [2.607, 30.6], [5.669, 2009.8], [8.361, 28.6]]),
      areaReport("a03", "325B-A03", [[1.978, 400], [2.942, 300], [3.068, 40], [5.675, 1500]]),
    ];
    const batch = presetBatch(reports);
    const audits = applyPhotoreactionPreset(batch, "t");
    expect(audits.map((item) => item.operation)).toContain("calibration");
    expect(batch.curves).toHaveLength(3);
    expect(batch.config.reaction).toMatchObject(BENZOPHENONE_PHOTOREACTION_PRESET.reaction);
    expect(batch.config.analytes.map((item) => [item.name, item.role, item.retentionMin])).toEqual([
      ["benzhydrol", "product", 1.978], ["benzophenone", "substrate", 2.942], ["benzopinacole", "product", 5.776]]);
    const analysis = analyzeHplc(batch.reports, batch.curves, batch.config);
    const codes = analysis.warnings.map((item) => item.code);
    expect(codes).not.toContain("ambiguous-peak");
    expect(codes).not.toContain("missing-curve");
    const [a02, a03] = analysis.results;
    expect(a02.measurements.find((item) => item.compound === "benzopinacole")).toMatchObject({ state: "matched", retentionMin: 5.669 });
    expect(a03.measurements.find((item) => item.compound === "benzophenone")).toMatchObject({ state: "matched", retentionMin: 2.942 });
    expect(a03.measurements.find((item) => item.compound === "benzopinacole")?.yieldPct).toBeGreaterThan(0);
    // 2.607 min is outside benzophenone's ±0.10 min window, so the substrate is not detected in 325B-A02.
    expect(a02.measurements.find((item) => item.compound === "benzophenone")?.state).toBe("not-detected");
  });

  it("clamps trace peaks below a positive intercept to zero while keeping the warning", () => {
    const batch = presetBatch([areaReport("t", "325B-A05", [[1.98, 5], [2.94, 900], [5.78, 1200]])]);
    applyPhotoreactionPreset(batch, "t");
    const analysis = analyzeHplc(batch.reports, batch.curves, batch.config);
    const trace = analysis.results[0].measurements.find((item) => item.compound === "benzhydrol")!;
    expect(trace.calculatedMgMl).toBe(0);
    expect(trace.concentrationMgMl).toBe(0);
    expect(trace.yieldPct).toBe(0);
    expect(analysis.warnings.map((item) => item.code)).toEqual(expect.arrayContaining(["negative-concentration", "outside-calibration"]));
  });

  it("deduplicates identical embedded curves and enriches them with the verified 2025 range", () => {
    const embedded = (report: string): HplcCurve => ({ id: report + "-curve-1", compound: "benzhydrol", reportID: report, fileID: report,
      source: report + ".pdf", slope: 10792.75122, intercept: -18.73928, correlation: .99986, residualSD: 35.67306, retentionMin: 2.001,
      points: [], method: "reported", review: "embedded" });
    const { curves, merged } = dedupeHplcCurves([embedded("r1"), embedded("r2"), embedded("r3"), { ...embedded("r4"), slope: 10000 }]);
    expect(merged).toBe(2);
    expect(curves).toHaveLength(2);
    expect(curves[0]).toMatchObject({ reportID: undefined, reportIDs: ["r1", "r2", "r3"] });
    const enriched = enrichPhotoreactionCurve(curves[0])!;
    expect(enriched.rangeMgMl).toEqual([.01, .5]);
    expect(enriched.points).toHaveLength(6);
    expect(enrichPhotoreactionCurve(curves[1])).toBeUndefined();
    const report: HplcReport = { id: "r2", fileID: "r2", path: "325B-A-2.pdf", sampleName: "325B-A-2", format: "external-standard", mismatched: false,
      peaks: [{ id: "p", number: 1, retentionMin: 2.004, area: 55.5, amountMgMl: 6.87949e-3, compound: "benzhydrol" }] };
    const analysis = analyzeHplc([report], [enriched, curves[1]], defaultHplcConfig([{ id: "h", name: "benzhydrol", role: "product", retentionMin: 2.001 }]));
    expect(analysis.results[0].measurements[0]).toMatchObject({ state: "matched", curveID: enriched.id });
    expect(analysis.warnings.map((item) => item.code)).not.toContain("missing-curve");
  });

  it("detects the RT signature and normalises OCR compound misreadings", () => {
    expect(detectPhotoreactionSignature([areaReport("x", "330A-A01", [[2.003, 50], [2.984, 30], [5.83, 900]])])?.profileID).toBe("photoreaction-2025");
    expect(detectPhotoreactionSignature([areaReport("y", "ACN", [[1.02, 50], [8.3, 30]])])).toBeUndefined();
    expect(["benzophanons", "banzopinacale", "penzpnaoe", "penayao", "Tennyarl", "benzhydro"].map(normalizeOcrCompound))
      .toEqual(["benzophenone", "benzopinacole", "benzopinacole", "benzhydrol", "benzhydrol", "benzhydrol"]);
    expect(normalizeOcrCompound("caffeine")).toBe("caffeine");
  });

  it("infers groups from shared sample prefixes", () => {
    expect(["325B-A-1", "325B-A02", "330A-B10", "ACN"].map(hplcSampleStem)).toEqual(["325B-A", "325B-A", "330A-B", undefined]);
    expect(inferHplcGroupRules(["325B-A-1", "325B-A-2", "329A-A01", "329A-A02", "329B-F-1", "ACN"]).map((rule) => rule.group))
      .toEqual(["325B-A", "329A-A"]);
  });
});
