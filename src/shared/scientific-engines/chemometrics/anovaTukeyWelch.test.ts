import { describe, expect, it } from "vitest";
import {
  analyzeAnovaTukeyWelch,
  computeGamesHowell,
  computeOneWayAnova,
  computeTukeyKramer,
  computeWelchAnova,
  fDistributionPValue,
  fDistributionQuantile,
  regularizedIncompleteBeta,
  studentizedRangePValue,
  studentizedRangeQuantile,
  type AnovaGroupInput,
} from "./anovaTukeyWelch.js";

describe("anovaTukeyWelch — One-Way & Welch ANOVA + Tukey-Kramer / Games-Howell Post-Hoc Engine", () => {
  it("computes exact regularized incomplete beta I_x(a, b) identities and F-distribution quantiles", () => {
    // Analytical closed-form cases of I_x(a, b)
    expect(regularizedIncompleteBeta(0, 2.5, 3.5)).toBe(0);
    expect(regularizedIncompleteBeta(1, 2.5, 3.5)).toBe(1);
    expect(regularizedIncompleteBeta(0.37, 1, 1)).toBeCloseTo(0.37, 14);
    expect(regularizedIncompleteBeta(0.25, 1, 4.5)).toBeCloseTo(1 - Math.pow(0.75, 4.5), 14);
    expect(regularizedIncompleteBeta(0.6, 3.5, 1)).toBeCloseTo(Math.pow(0.6, 3.5), 14);

    // Midpoint symmetry I_0.5(a, a) = 0.5 and reflection I_x(a, b) + I_{1-x}(b, a) = 1
    expect(regularizedIncompleteBeta(0.5, 0.5, 0.5)).toBeCloseTo(0.5, 14);
    expect(regularizedIncompleteBeta(0.5, 25.5, 25.5)).toBeCloseTo(0.5, 14);
    const lhs = regularizedIncompleteBeta(0.19, 2.7, 11.3);
    const rhs = regularizedIncompleteBeta(0.81, 11.3, 2.7);
    expect(lhs + rhs).toBeCloseTo(1, 14);

    // Closed-form F(2, df2) survival function: P(F_{2, nu} >= f) = (1 + 2*f/nu)^(-nu/2)
    const nu = 7.43;
    const fVal = 5.2;
    expect(fDistributionPValue(fVal, 2, nu)).toBeCloseTo(
      Math.pow(1 + (2 * fVal) / nu, -0.5 * nu),
      13,
    );

    // Certified F critical values
    expect(fDistributionQuantile(0.95, 2, 12)).toBeCloseTo(3.885293834652393, 10);
    expect(fDistributionQuantile(0.99, 3, 20)).toBeCloseTo(4.938193382310539, 10);
  });

  it("matches Harter (1960) 5-digit certified Studentized Range quantiles and fractional-df p-values", () => {
    // At k = 2, q_{alpha, 2, df} = sqrt(2) * t_{1 - alpha/2, df}
    const tCrit10 = Math.sqrt(fDistributionQuantile(0.95, 1, 10));
    expect(studentizedRangeQuantile(0.05, 2, 10)).toBeCloseTo(Math.SQRT2 * tCrit10, 11);
    expect(studentizedRangeQuantile(0.05, 2, Number.POSITIVE_INFINITY)).toBeCloseTo(
      Math.SQRT2 * 1.959963984540054,
      10,
    );

    // Certified Harter (1960) / NIST Studentized Range critical values q_{alpha, k, df}
    expect(studentizedRangeQuantile(0.05, 3, 12)).toBeCloseTo(3.7729, 3);
    expect(studentizedRangeQuantile(0.01, 3, 12)).toBeCloseTo(5.0459, 3);
    expect(studentizedRangeQuantile(0.05, 4, 20)).toBeCloseTo(3.9583, 3);
    expect(studentizedRangeQuantile(0.05, 5, 15)).toBeCloseTo(4.367, 3);
    expect(studentizedRangeQuantile(0.05, 3, Number.POSITIVE_INFINITY)).toBeCloseTo(3.3145, 3);
    expect(studentizedRangeQuantile(0.05, 4, Number.POSITIVE_INFINITY)).toBeCloseTo(3.6332, 3);

    // Exact round-trip inversion on non-integer Welch-Satterthwaite degrees of freedom
    const qCritFractional = studentizedRangeQuantile(0.05, 4, 13.65);
    expect(studentizedRangePValue(qCritFractional, 4, 13.65)).toBeCloseTo(0.05, 9);
  });

  it("computes exact classic One-Way ANOVA F, p-value, eta2, omega2, and Cohen's f on rational benchmark", () => {
    const groups: AnovaGroupInput[] = [
      { name: "Catalyst_A", values: [80, 82, 84, 86] }, // mean = 83, SS = 20
      { name: "Catalyst_B", values: [85, 87, 89, 91] }, // mean = 88, SS = 20
      { name: "Catalyst_C", values: [93, 95, 97, 99] }, // mean = 96, SS = 20
    ];

    const res = computeOneWayAnova(groups, { alpha: 0.05 });

    expect(res.k).toBe(3);
    expect(res.totalN).toBe(12);
    expect(res.grandMean).toBeCloseTo(89, 13);
    expect(res.ssBetween).toBeCloseTo(344, 12);
    expect(res.ssWithin).toBeCloseTo(60, 12);
    expect(res.ssTotal).toBeCloseTo(404, 12);
    expect(res.dfBetween).toBe(2);
    expect(res.dfWithin).toBe(9);
    expect(res.dfTotal).toBe(11);
    expect(res.msBetween).toBeCloseTo(172, 12);
    expect(res.msWithin).toBeCloseTo(20 / 3, 12);
    expect(res.fStatistic).toBeCloseTo(25.8, 12);

    // Exact df1 = 2 analytical p-value: (1 + 2 * 25.8 / 9)^(-9/2) = (101 / 15)^(-4.5)
    const exactP = Math.pow(101 / 15, -4.5);
    expect(res.pValue).toBeCloseTo(exactP, 13);
    expect(res.significant).toBe(true);

    // Exact eta^2 = 344 / 404 = 86 / 101; omega^2 = (344 - 40/3) / (404 + 20/3) = 62 / 77
    expect(res.eta2).toBeCloseTo(86 / 101, 13);
    expect(res.omega2).toBeCloseTo(62 / 77, 13);
    expect(res.omega2Clamped).toBeCloseTo(62 / 77, 13);
    expect(res.cohensF).toBeCloseTo(Math.sqrt(86 / 15), 13);
  });

  it("preserves numerical shift invariance under large additive offsets (NIST cancellation check)", () => {
    // Part 1: Exact power-of-2 offset on dyadic rationals (zero IEEE-754 input rounding,
    // yet (2^26)^2 = 2^52 would completely destroy naive single-pass sum(x^2) - sum(x)^2/n)
    const dyadicGroups: AnovaGroupInput[] = [
      { name: "Lab_1", values: [1.125, 1.375, 1.25, 1.5] },
      { name: "Lab_2", values: [1.625, 1.875, 1.75, 2.0] },
      { name: "Lab_3", values: [2.125, 2.375, 2.25, 2.625] },
    ];
    const exactShift = Math.pow(2, 26); // 67,108,864
    const dyadicShifted = dyadicGroups.map((g) => ({
      name: g.name,
      values: g.values.map((v) => v + exactShift),
    }));
    const dyadicBaseRes = computeOneWayAnova(dyadicGroups);
    const dyadicShiftedRes = computeOneWayAnova(dyadicShifted);

    expect(dyadicShiftedRes.ssBetween).toBeCloseTo(dyadicBaseRes.ssBetween, 13);
    expect(dyadicShiftedRes.ssWithin).toBeCloseTo(dyadicBaseRes.ssWithin, 13);
    expect(dyadicShiftedRes.fStatistic).toBeCloseTo(dyadicBaseRes.fStatistic, 12);
    expect(dyadicShiftedRes.pValue).toBeCloseTo(dyadicBaseRes.pValue, 13);

    // Part 2: Decimal 1e8 offset retains full input-precision accuracy (~5e-7 relative)
    const baseGroups: AnovaGroupInput[] = [
      { name: "Lab_1", values: [1.01, 1.03, 1.02, 1.04] },
      { name: "Lab_2", values: [1.06, 1.08, 1.07, 1.09] },
      { name: "Lab_3", values: [1.11, 1.13, 1.12, 1.15] },
    ];
    const offset = 1e8;
    const shiftedGroups: AnovaGroupInput[] = baseGroups.map((g) => ({
      name: g.name,
      values: g.values.map((v) => v + offset),
    }));

    const baseRes = computeOneWayAnova(baseGroups);
    const shiftedRes = computeOneWayAnova(shiftedGroups);

    expect(shiftedRes.ssBetween).toBeCloseTo(baseRes.ssBetween, 8);
    expect(shiftedRes.ssWithin).toBeCloseTo(baseRes.ssWithin, 8);
    expect(shiftedRes.fStatistic).toBeCloseTo(baseRes.fStatistic, 4);
    expect(shiftedRes.pValue).toBeCloseTo(baseRes.pValue, 8);
    expect(shiftedRes.eta2).toBeCloseTo(baseRes.eta2, 5);
    expect(shiftedRes.omega2).toBeCloseTo(baseRes.omega2, 5);
  });

  it("reports negative unbiased omega2 and zero omega2Clamped when F < 1 under null effect", () => {
    const nullGroups: AnovaGroupInput[] = [
      { name: "Batch_1", values: [10.0, 12.0, 14.0] },
      { name: "Batch_2", values: [10.2, 11.8, 12.1, 13.9, 11.5] },
      { name: "Batch_3", values: [10.1, 11.9, 12.4, 13.8] },
    ];

    const res = computeOneWayAnova(nullGroups);
    expect(res.fStatistic).toBeLessThan(1);
    expect(res.significant).toBe(false);
    expect(res.eta2).toBeGreaterThanOrEqual(0);
    expect(res.omega2).toBeLessThan(0);
    expect(res.omega2Clamped).toBe(0);

    const expectedOmega2 =
      (res.dfBetween * (res.fStatistic - 1)) /
      (res.dfBetween * res.fStatistic + res.dfWithin + 1);
    expect(res.omega2).toBeCloseTo(expectedOmega2, 13);
  });

  it("reduces Welch ANOVA F' identically to Welch's two-sample t^2 at k=2 and solves k=3 unequal variances", () => {
    // Part A: k = 2 exact reduction to Welch two-sample t-test
    const twoGroups: AnovaGroupInput[] = [
      { name: "LowVar", values: [10.1, 10.3, 10.2, 10.4, 10.0] },
      { name: "HighVar", values: [11.5, 14.2, 9.8, 13.1, 12.9, 15.0, 11.2, 13.5] },
    ];

    const welch2 = computeWelchAnova(twoGroups);

    const n1 = 5;
    const n2 = 8;
    const mean1 = 10.2;
    const s1Sq = (0.01 + 0.01 + 0 + 0.04 + 0.04) / 4; // 0.025
    const mean2 = (11.5 + 14.2 + 9.8 + 13.1 + 12.9 + 15.0 + 11.2 + 13.5) / 8; // 12.65
    const s2Sq =
      twoGroups[1]!.values.reduce((acc, v) => acc + (v - mean2) * (v - mean2), 0) / (n2 - 1);

    const v1 = s1Sq / n1;
    const v2 = s2Sq / n2;
    const tSq = ((mean1 - mean2) * (mean1 - mean2)) / (v1 + v2);
    const dfWelch = ((v1 + v2) * (v1 + v2)) / ((v1 * v1) / (n1 - 1) + (v2 * v2) / (n2 - 1));

    expect(welch2.fPrime).toBeCloseTo(tSq, 12);
    expect(welch2.dfWithin).toBeCloseTo(dfWelch, 12);
    expect(welch2.pValue).toBeCloseTo(fDistributionPValue(tSq, 1, dfWelch), 13);

    // Part B: k = 3 Welch (1951) exact manual formula verification
    const threeGroups: AnovaGroupInput[] = [
      { name: "G1", values: [20.0, 20.4, 20.2, 20.6, 20.3] },
      { name: "G2", values: [21.5, 22.1, 21.8, 22.4, 21.7, 22.5] },
      { name: "G3", values: [24.0, 29.5, 21.0, 27.5] },
    ];
    const welch3 = computeWelchAnova(threeGroups);

    const summaries = analyzeAnovaTukeyWelch(threeGroups).groups;
    const w = summaries.map((g) => g.n / g.variance);
    const wSum = w.reduce((a, b) => a + b, 0);
    const yTilde = summaries.reduce((acc, g, i) => acc + w[i]! * g.mean, 0) / wSum;
    const lambda = summaries.reduce(
      (acc, g, i) => acc + Math.pow(1 - w[i]! / wSum, 2) / (g.n - 1),
      0,
    );
    const expectedDf2 = 8 / (3 * lambda);
    const expectedFPrime =
      summaries.reduce((acc, g, i) => acc + w[i]! * Math.pow(g.mean - yTilde, 2), 0) /
      2 /
      (1 + (2 / 8) * lambda);

    expect(welch3.weightedGrandMean).toBeCloseTo(yTilde, 12);
    expect(welch3.lambdaFactor).toBeCloseTo(lambda, 12);
    expect(welch3.dfWithin).toBeCloseTo(expectedDf2, 12);
    expect(welch3.fPrime).toBeCloseTo(expectedFPrime, 12);
  });

  it("computes Tukey-Kramer pairwise comparisons with exact unbalanced SEs and simultaneous CIs", () => {
    const groups: AnovaGroupInput[] = [
      { name: "Method_A", values: [98.2, 98.6, 98.4, 98.8] }, // n=4, mean=98.5
      { name: "Method_B", values: [98.4, 98.8, 98.6, 98.7, 98.5, 98.9] }, // n=6, mean=98.65 (within noise of A)
      { name: "Method_C", values: [100.4, 100.8, 100.6, 101.0, 100.7] }, // n=5, mean=100.7
      { name: "Method_D", values: [102.1, 102.5, 102.3] }, // n=3, mean=102.3
    ];

    const anova = computeOneWayAnova(groups, { alpha: 0.05 });
    const pairs = computeTukeyKramer(groups, { alpha: 0.05 });

    // C(4, 2) = 6 pairs
    expect(pairs).toHaveLength(6);

    const qCrit = studentizedRangeQuantile(0.05, 4, anova.dfWithin);
    for (const pair of pairs) {
      expect(pair.method).toBe("tukey-kramer");
      expect(pair.df).toBe(anova.dfWithin);
      expect(pair.qCritical).toBeCloseTo(qCrit, 11);
      expect(pair.qStatistic).toBeCloseTo(Math.SQRT2 * Math.abs(pair.tStatistic), 12);

      const expectedSeDiff = Math.sqrt(anova.msWithin * (1 / pair.nA + 1 / pair.nB));
      expect(pair.seDiff).toBeCloseTo(expectedSeDiff, 13);

      // Simultaneous CI zero-exclusion must agree strictly with FWER significance
      const excludesZero = pair.ciLower > 0 || pair.ciUpper < 0;
      expect(pair.significant).toBe(excludesZero);
    }

    // Method_A vs Method_B is subtle/close, whereas Method_A vs Method_D (~3.8% shift) is highly significant
    const ab = pairs.find((p) => p.groupA === "Method_A" && p.groupB === "Method_B")!;
    const ad = pairs.find((p) => p.groupA === "Method_A" && p.groupB === "Method_D")!;
    expect(ab.significant).toBe(false);
    expect(ad.significant).toBe(true);
    expect(ad.ciUpper).toBeLessThan(0);
  });

  it("distinguishes low-variance pairs via Games-Howell under severe heteroscedasticity and auto-recommends Welch/Games-Howell", () => {
    // Groups A and B have tight precision (SD ~ 0.15) and differ by 0.9 units,
    // while Group C has huge variance (SD ~ 4.5) that inflates pooled MS_within!
    const heteroGroups: AnovaGroupInput[] = [
      { name: "Instrument_A", values: [50.0, 50.15, 49.85, 50.1, 49.9, 50.05, 49.95] },
      { name: "Instrument_B", values: [50.9, 51.05, 50.75, 51.0, 50.8, 50.95, 50.85] },
      { name: "Instrument_C", values: [45.0, 56.5, 48.0, 58.0, 44.5, 53.5, 49.0] },
    ];

    const report = analyzeAnovaTukeyWelch(heteroGroups, { alpha: 0.05 });

    expect(report.homogeneity.heteroscedastic).toBe(true);
    expect(report.homogeneity.maxToMinVarianceRatio).toBeGreaterThan(500);
    expect(report.recommendedOmnibus).toBe("welch-anova");
    expect(report.recommendedPostHoc).toBe("games-howell");
    expect(report.welchAnova).not.toBeNull();
    expect(report.welchAnova!.significant).toBe(true);
    expect(report.gamesHowell).not.toBeNull();

    const tkAB = report.tukeyKramer.find(
      (p) => p.groupA === "Instrument_A" && p.groupB === "Instrument_B",
    )!;
    const ghAB = report.gamesHowell!.find(
      (p) => p.groupA === "Instrument_A" && p.groupB === "Instrument_B",
    )!;

    // Pooled Tukey-Kramer is blinded by Instrument_C's huge variance, whereas Games-Howell uses only A & B variances!
    expect(tkAB.significant).toBe(false);
    expect(ghAB.significant).toBe(true);
    expect(ghAB.pAdjusted).toBeLessThan(1e-5);
    expect(ghAB.ciUpper).toBeLessThan(0);

    // Pairwise df for A vs C (unequal variances) must be close to n_C - 1 = 6, much smaller than A vs B (df = 12)
    const ghAC = report.gamesHowell!.find(
      (p) => p.groupA === "Instrument_A" && p.groupB === "Instrument_C",
    )!;
    expect(ghAB.df).toBeCloseTo(12, 6);
    expect(ghAC.df).toBeGreaterThan(6);
    expect(ghAC.df).toBeLessThan(6.1);
  });

  it("enforces strict input validation and handles zero-variance degenerate groups cleanly", () => {
    expect(() => computeOneWayAnova([{ name: "OnlyOne", values: [1, 2, 3] }])).toThrow(RangeError);
    expect(() =>
      computeOneWayAnova([
        { name: "G1", values: [1] },
        { name: "G2", values: [2, 3] },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      computeOneWayAnova([
        { name: "G1", values: [1, Number.NaN] },
        { name: "G2", values: [2, 3] },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      computeOneWayAnova(
        [
          { name: "G1", values: [1, 2] },
          { name: "G2", values: [3, 4] },
        ],
        { alpha: 1.2 },
      ),
    ).toThrow(RangeError);

    const zeroVarGroups: AnovaGroupInput[] = [
      { name: "Constant", values: [5, 5, 5] },
      { name: "Variable", values: [6, 7, 8] },
    ];
    expect(() => computeWelchAnova(zeroVarGroups)).toThrow(RangeError);
    expect(() => computeGamesHowell(zeroVarGroups)).toThrow(RangeError);

    const fallbackReport = analyzeAnovaTukeyWelch(zeroVarGroups);
    expect(fallbackReport.classicAnova.significant).toBe(true);
    expect(fallbackReport.welchAnova).toBeNull();
    expect(fallbackReport.gamesHowell).toBeNull();
    expect(fallbackReport.recommendedOmnibus).toBe("classic-anova");
    expect(fallbackReport.recommendedPostHoc).toBe("tukey-kramer");
  });
});
