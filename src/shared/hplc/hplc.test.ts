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
