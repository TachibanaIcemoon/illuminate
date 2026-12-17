import { describe, expect, it } from "vitest";
import {
  auditAnalyticalReplicates,
  computeHuberMadRobustStats,
  computeReplicatePrecision,
  concentrationToMassFraction,
  dixonCriticalValue,
  dixonQTest,
  evaluateHorwitzPrecision,
  grubbsCriticalValue,
  grubbsOutlierTest,
  huberScaleConsistencyFactor,
  regularizedIncompleteBeta,
  studentTCdf,
  studentTQuantile,
} from "./grubbsDixonOutlierHorwitz.js";

describe("grubbsDixonOutlierHorwitz — Analytical Replicate Outlier & Horwitz Precision Auditor", () => {
  it("computes exact Student-t quantiles/CDFs and NIST two-sided Grubbs critical values at alpha=0.05 and 0.01", () => {
    expect(regularizedIncompleteBeta(0, 2.5, 0.5)).toBe(0);
    expect(regularizedIncompleteBeta(1, 2.5, 0.5)).toBe(1);

    // Exact Student-t reference quantiles (df = 1 Cauchy, df = 2 closed-form, df = 9 standard table)
    expect(studentTQuantile(0.975, 1)).toBeCloseTo(12.7062047361747, 11);
    expect(studentTQuantile(0.975, 2)).toBeCloseTo(4.302652729749462, 12);
    expect(studentTQuantile(0.975, 9)).toBeCloseTo(2.262157162798205, 11);
    expect(studentTQuantile(0.995, 9)).toBeCloseTo(3.2498355415921254, 9);

    // Inverse round-trip precision check across degrees of freedom
    for (const df of [1, 2, 5, 14, 28]) {
      for (const p of [0.001, 0.025, 0.25, 0.5, 0.975, 0.999]) {
        const t = studentTQuantile(p, df);
        expect(studentTCdf(t, df)).toBeCloseTo(p, 12);
      }
    }

    // Exact two-sided Grubbs critical values (ASTM E178 / NIST 1.3.5.17.1)
    expect(grubbsCriticalValue(3, 0.05)).toBeCloseTo(1.154305, 5);
    expect(grubbsCriticalValue(3, 0.01)).toBeCloseTo(1.154684, 5);
    expect(grubbsCriticalValue(4, 0.05)).toBeCloseTo(1.48125, 8);
    expect(grubbsCriticalValue(4, 0.01)).toBeCloseTo(1.49625, 8);
    expect(grubbsCriticalValue(8, 0.05)).toBeCloseTo(2.126645, 5);
    expect(grubbsCriticalValue(8, 0.01)).toBeCloseTo(2.274365, 5);
    expect(grubbsCriticalValue(10, 0.05)).toBeCloseTo(2.289954, 4);
    expect(grubbsCriticalValue(10, 0.01)).toBeCloseTo(2.482075, 4);
  });

  it("matches the NIST Engineering Statistics Handbook mass-spectrometer Grubbs outlier benchmark (n = 8)", () => {
    const nistMassSpec = [199.31, 199.53, 200.19, 200.82, 201.92, 201.95, 202.18, 245.57];
    const res = grubbsOutlierTest(nistMassSpec);

    expect(res.n).toBe(8);
    expect(res.mean).toBeCloseTo(206.43375, 8);
    expect(res.sd).toBeCloseTo(15.852564405, 6);
    expect(res.gStatistic).toBeCloseTo(2.468765, 5);
    expect(res.gCriticalAlpha05).toBeCloseTo(2.126645, 5);
    expect(res.gCriticalAlpha01).toBeCloseTo(2.274365, 5);
    expect(res.isOutlierAlpha05).toBe(true);
    expect(res.isOutlierAlpha01).toBe(true);
    expect(res.pValue).toBeLessThan(0.002);
    expect(res.suspectIndex).toBe(7);
    expect(res.suspectValue).toBe(245.57);
    expect(res.direction).toBe("high");
    expect(res.cleanedValues).toEqual([199.31, 199.53, 200.19, 200.82, 201.92, 201.95, 202.18]);
  });

  it("distinguishes borderline low-side Grubbs outliers between alpha=0.05 and alpha=0.01", () => {
    // n = 6: G_crit(0.05) = 1.887145, G_crit(0.01) = 1.972817; here G = 1.917725
    const replicates = [98.1, 99.6, 99.8, 100.0, 100.2, 100.4];
    const res05 = grubbsOutlierTest(replicates, { alpha: 0.05 });
    const res01 = grubbsOutlierTest(replicates, { alpha: 0.01 });

    expect(res05.direction).toBe("low");
    expect(res05.suspectIndex).toBe(0);
    expect(res05.suspectValue).toBe(98.1);
    expect(res05.gStatistic).toBeCloseTo(1.917725, 5);
    expect(res05.gStatistic).toBeGreaterThan(res05.gCriticalAlpha05);
    expect(res05.gStatistic).toBeLessThan(res05.gCriticalAlpha01);
    expect(res05.isOutlierAlpha05).toBe(true);
    expect(res05.isOutlierAlpha01).toBe(false);
    expect(res05.isOutlier).toBe(true);
    expect(res01.isOutlier).toBe(false);
    expect(res05.pValue).toBeGreaterThan(0.01);
    expect(res05.pValue).toBeLessThan(0.05);
  });

  it("executes Dixon Q test for r10 and adaptive r11/r21/r22 ratios across n = 3..30", () => {
    // Classic n = 5 analytical titration dataset
    const titration = [10.02, 10.05, 10.01, 10.04, 10.42];
    const q5 = dixonQTest(titration);
    expect(q5.ratioSymbol).toBe("r10");
    expect(q5.qStatistic).toBeCloseTo((10.42 - 10.05) / (10.42 - 10.01), 10);
    expect(q5.qCriticalAlpha05).toBeCloseTo(0.71024, 4);
    expect(q5.qCriticalAlpha01).toBeCloseTo(0.8232, 4);
    expect(q5.isOutlierAlpha05).toBe(true);
    expect(q5.isOutlierAlpha01).toBe(true);
    expect(q5.suspectIndex).toBe(4);
    expect(q5.direction).toBe("high");
    expect(q5.pValue).toBeLessThan(0.01);

    // Masking scenario at n = 9: secondary low point (-4.0) inflates total range, masking high outlier (8.5) under r10,
    // whereas adaptive r11 excludes the opposite extreme from the denominator!
    const masked9 = [-4.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 8.5];
    const r10Res = dixonQTest(masked9, { variant: "r10" });
    const r11Res = dixonQTest(masked9, { variant: "adaptive" });
    expect(r10Res.ratioSymbol).toBe("r10");
    expect(r11Res.ratioSymbol).toBe("r11");
    // Under r11: qHigh = (8.5 - 0.7) / (8.5 - 0.1) = 7.8 / 8.4 = 0.92857 > 0.67518 (alpha=0.01)
    expect(r11Res.qHigh).toBeCloseTo(7.8 / 8.4, 10);
    expect(r11Res.isOutlierAlpha01).toBe(true);
    expect(r11Res.qStatistic).toBeGreaterThan(r10Res.qStatistic);

    // Check n = 12 (r21) and n = 30 (r22) ratio selection and strictly decreasing r10 critical values for n = 3..30
    const sample12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    expect(dixonQTest(sample12, { variant: "adaptive" }).ratioSymbol).toBe("r21");
    const sample30 = Array.from({ length: 30 }, (_, idx) => 50 + idx * 0.1);
    const d30 = dixonQTest(sample30, { variant: "adaptive" });
    expect(d30.ratioSymbol).toBe("r22");
    expect(d30.isOutlier).toBe(false);

    for (let n = 3; n < 30; n++) {
      expect(dixonCriticalValue(n, 0.05, "r10")).toBeGreaterThan(dixonCriticalValue(n + 1, 0.05, "r10"));
      expect(dixonCriticalValue(n, 0.01, "r10")).toBeGreaterThan(dixonCriticalValue(n, 0.05, "r10"));
    }

    expect(() => dixonQTest([1, 2])).toThrow(RangeError);
    expect(() => dixonQTest(new Array(31).fill(1))).toThrow(RangeError);
  });

  it("resists gross dilution blunders using Huber Proposal 2 / ISO 13528 Algorithm A and MAD scale", () => {
    // ISO 13528 H15 theoretical factor 1/sqrt(beta(1.5)) = 1.1333926557... (~1.134)
    expect(huberScaleConsistencyFactor(1.5)).toBeCloseTo(1.1333926557, 6);

    // 6 clean HPLC replicates around 10.005 mg/L + 1 gross 4x dilution error (42.50 mg/L)
    const contaminated = [10.01, 9.98, 10.03, 10.0, 9.99, 10.02, 42.5];
    const parametric = computeReplicatePrecision(contaminated);
    const robust = computeHuberMadRobustStats(contaminated);

    expect(parametric.mean).toBeGreaterThan(14.6);
    expect(parametric.rsdPercent).toBeGreaterThan(80);

    expect(robust.median).toBeCloseTo(10.01, 10);
    expect(robust.mad).toBeCloseTo(0.02, 10);
    expect(robust.madScale).toBeCloseTo(0.029652044, 8);
    expect(robust.madOutlierIndices).toEqual([6]);
    expect(robust.converged).toBe(true);
    expect(robust.huberLocation).toBeGreaterThan(9.99);
    expect(robust.huberLocation).toBeLessThan(10.03);
    expect(robust.huberScale).toBeLessThan(0.04);
    expect(robust.huberRsdPercent).toBeLessThan(0.4);
  });

  it("evaluates exact Horwitz trumpet doubling and Thompson 3-regime modifications across concentrations", () => {
    expect(concentrationToMassFraction(25, "percent")).toBeCloseTo(0.25, 12);
    expect(concentrationToMassFraction(10, "ppm")).toBeCloseTo(1e-5, 15);
    expect(concentrationToMassFraction(50, "ppb")).toBeCloseTo(5e-8, 17);

    // Pure substance C = 1.0 (100%): Classic Horwitz = 2.0%, Thompson major (>13.8%) = 1.0%
    const pure = evaluateHorwitzPrecision({
      observedRsdPercent: 0.9,
      concentration: 100,
      unit: "percent",
    });
    expect(pure.horwitzPrsdRPercent).toBeCloseTo(2.0, 12);
    expect(pure.thompsonPrsdRPercent).toBeCloseTo(1.0, 12);
    expect(pure.thompsonRegime).toBe("major_above_13_8pct");
    expect(pure.horRat).toBeCloseTo(0.9, 12);

    // Intermediate regime exact powers of 2: 1% -> 4%, 100 ppm -> 8%, 1 ppm -> 16%
    const onePct = evaluateHorwitzPrecision({ observedRsdPercent: 4, concentration: 1, unit: "percent" });
    const hundredPpm = evaluateHorwitzPrecision({ observedRsdPercent: 8, concentration: 100, unit: "ppm" });
    const onePpm = evaluateHorwitzPrecision({ observedRsdPercent: 16, concentration: 1, unit: "mg/kg" });

    expect(onePct.thompsonRegime).toBe("horwitz_intermediate");
    expect(onePct.targetPrsdRPercent).toBeCloseTo(4.0, 12);
    expect(hundredPpm.targetPrsdRPercent).toBeCloseTo(8.0, 12);
    expect(onePpm.targetPrsdRPercent).toBeCloseTo(16.0, 12);
    expect(onePpm.horRat).toBeCloseTo(1.0, 12);

    // Trace regime (< 120 ppb): 10 ppb (C = 1e-8) => Classic Horwitz = 32%, Thompson = 22% ceiling
    const tenPpb = evaluateHorwitzPrecision({
      observedRsdPercent: 22.0,
      concentration: 10,
      unit: "ppb",
    });
    expect(tenPpb.thompsonRegime).toBe("trace_sub_120ppb");
    expect(tenPpb.horwitzPrsdRPercent).toBeCloseTo(32.0, 10);
    expect(tenPpb.thompsonPrsdRPercent).toBeCloseTo(22.0, 10);
    expect(tenPpb.horRatThompson).toBeCloseTo(1.0, 10);
    expect(tenPpb.horRatClassic).toBeCloseTo(22 / 32, 10);
  });

  it("applies AOAC HorRat acceptability criteria for inter-lab reproducibility and intra-lab repeatability", () => {
    // At 1 ppm, target PRSD_R = 16.0%
    // 1) RSD = 24% => HorRat = 1.50: acceptable for inter-lab (<= 2.0), unacceptable for single-lab repeatability (> 1.3)
    const interLabOk = evaluateHorwitzPrecision({
      observedRsdPercent: 24.0,
      concentration: 1,
      unit: "ppm",
      context: "interlab_reproducibility",
    });
    const intraLabFail = evaluateHorwitzPrecision({
      observedRsdPercent: 24.0,
      concentration: 1,
      unit: "ppm",
      context: "intralab_repeatability",
    });
    expect(interLabOk.horRat).toBeCloseTo(1.5, 12);
    expect(interLabOk.isAcceptable).toBe(true);
    expect(interLabOk.classification).toBe("optimal");
    expect(intraLabFail.isAcceptable).toBe(false);
    expect(intraLabFail.classification).toBe("unacceptable");

    // 2) RSD = 36% => HorRat = 2.25: fails inter-lab reproducibility (> 2.0)
    const interLabFail = evaluateHorwitzPrecision({
      observedRsdPercent: 36.0,
      concentration: 1,
      unit: "ppm",
    });
    expect(interLabFail.horRat).toBeCloseTo(2.25, 12);
    expect(interLabFail.isAcceptable).toBe(false);
    expect(interLabFail.withinAoacRange).toBe(false);
    expect(interLabFail.classification).toBe("unacceptable");

    // 3) RSD = 4% => HorRat = 0.25 (< 0.5): flagged as better_than_expected; enforceLowerBound toggles collaborative audit strictness
    const tightLoose = evaluateHorwitzPrecision({
      observedRsdPercent: 4.0,
      concentration: 1,
      unit: "ppm",
      enforceLowerBound: false,
    });
    const tightStrict = evaluateHorwitzPrecision({
      observedRsdPercent: 4.0,
      concentration: 1,
      unit: "ppm",
      enforceLowerBound: true,
    });
    expect(tightLoose.classification).toBe("better_than_expected");
    expect(tightLoose.passesUpperLimit).toBe(true);
    expect(tightLoose.withinAoacRange).toBe(false);
    expect(tightLoose.isAcceptable).toBe(true);
    expect(tightStrict.isAcceptable).toBe(false);
  });

  it("handles zero-variance and tied-majority edge cases safely and rejects invalid inputs", () => {
    const identical = [12.5, 12.5, 12.5, 12.5];
    const prec = computeReplicatePrecision(identical);
    const grubbs = grubbsOutlierTest(identical);
    const dixon = dixonQTest(identical);
    const huber = computeHuberMadRobustStats(identical);

    expect(prec.sd).toBe(0);
    expect(prec.rsdPercent).toBe(0);
    expect(grubbs.gStatistic).toBe(0);
    expect(grubbs.pValue).toBe(1);
    expect(grubbs.isOutlier).toBe(false);
    expect(grubbs.direction).toBe("none");
    expect(dixon.qStatistic).toBe(0);
    expect(dixon.pValue).toBe(1);
    expect(dixon.isOutlier).toBe(false);
    expect(huber.mad).toBe(0);
    expect(huber.huberScale).toBe(0);
    expect(huber.converged).toBe(true);

    // Tied majority (MAD = 0) with one extreme value: Huber fallback scale avoids 0/0 NaN
    const tiedMajority = [5.0, 5.0, 5.0, 5.0, 9.0];
    const tiedRobust = computeHuberMadRobustStats(tiedMajority);
    expect(tiedRobust.mad).toBe(0);
    expect(tiedRobust.madOutlierIndices).toEqual([4]);
    expect(Number.isFinite(tiedRobust.huberLocation)).toBe(true);
    expect(Number.isFinite(tiedRobust.huberScale)).toBe(true);

    expect(() => grubbsOutlierTest([1, 2, Number.NaN])).toThrow(RangeError);
    expect(() => grubbsCriticalValue(5, 1.2)).toThrow(RangeError);
    expect(() => concentrationToMassFraction(150, "percent")).toThrow(RangeError);
  });

  it("runs end-to-end auditAnalyticalReplicates to rescue inter-lab HorRat precision from a single lab outlier", () => {
    // 8 laboratories analyzing a 10 ppm (mg/kg) residue reference material; Lab #8 has a 2x calibration error
    const interLabPpm = [9.42, 9.85, 10.12, 10.48, 9.67, 10.31, 9.96, 19.85];
    const report = auditAnalyticalReplicates(interLabPpm, {
      concentration: 10,
      unit: "ppm",
      precisionContext: "interlab_reproducibility",
    });

    expect(report.consensusOutlierIndices).toEqual([7]);
    expect(report.grubbs.isOutlierAlpha01).toBe(true);
    expect(report.dixon?.isOutlierAlpha01).toBe(true);

    // Raw inter-lab %RSD fails HorRat (> 2.0), whereas Huber robust %RSD and outlier-cleaned %RSD pass easily
    expect(report.horwitzRaw).not.toBeNull();
    expect(report.horwitzRobust).not.toBeNull();
    expect(report.horwitzRaw!.targetPrsdRPercent).toBeCloseTo(Math.pow(2, 1 - 0.5 * (-5)), 10); // ~11.3137%
    expect(report.horwitzRaw!.isAcceptable).toBe(false);
    expect(report.horwitzRaw!.horRat).toBeGreaterThan(2.0);

    expect(report.horwitzRobust!.isAcceptable).toBe(true);
    expect(report.horwitzRobust!.horRat).toBeLessThan(1.0);
    expect(report.cleanedParametric.rsdPercent).toBeLessThan(5.0);
    expect(report.recommendation).toContain("Consensus outlier detected at index 7");
  });
});
