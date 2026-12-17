import { describe, expect, it } from "vitest";
import {
  renderForestPlotSvg,
  runMetaAnalysis,
  type MetaAnalysisStudyInput,
} from "./metaAnalysisForestPlot.js";

describe("metaAnalysisForestPlot", () => {
  const heterogeneousStudies: MetaAnalysisStudyInput[] = [
    { label: "Catalyst Trial A (2021)", effect: 0.2, se: 0.1 },
    { label: "Catalyst Trial B (2022)", effect: 0.5, se: 0.2 },
    { label: "Catalyst Trial C (2023)", effect: 0.8, se: 0.2 },
    { label: "Catalyst Trial D (2024)", effect: 1.0, se: 0.25 },
  ];

  it("computes exact inverse-variance fixed-effect and DerSimonian-Laird random-effects estimates", () => {
    const res = runMetaAnalysis(heterogeneousStudies);

    expect(res.k).toBe(4);
    expect(res.df).toBe(3);
    expect(res.zCritical).toBeCloseTo(1.959963984540054, 12);

    // Exact rational checks: W = 100 + 25 + 25 + 16 = 166; sum(w*y) = 68.5 => FE = 137/332
    expect(res.fixedEffect.totalWeight).toBeCloseTo(166, 12);
    expect(res.fixedEffect.estimate).toBeCloseTo(137 / 332, 12);
    expect(res.fixedEffect.se).toBeCloseTo(1 / Math.sqrt(166), 12);
    expect(res.fixedEffect.ciLower).toBeCloseTo(
      137 / 332 - res.zCritical / Math.sqrt(166),
      12,
    );
    expect(res.fixedEffect.ciUpper).toBeCloseTo(
      137 / 332 + res.zCritical / Math.sqrt(166),
      12,
    );

    // Exact Cochran Q = 9285 / 664, I2 = (7293 / 9285) * 100, DL tau2 = 2431 / 21400
    expect(res.cochranQ).toBeCloseTo(9285 / 664, 11);
    expect(res.i2).toBeCloseTo((7293 / 9285) * 100, 10);
    expect(res.tau2).toBeCloseTo(2431 / 21400, 12);
    expect(res.heterogeneity.pValue).toBeCloseTo(0.0029278, 5);

    // Random-effects weights shrink dominance of the smallest-SE study and widen pooled SE
    const tau2 = 2431 / 21400;
    const expectedRandomW = [0.01, 0.04, 0.04, 0.0625].map((v) => 1 / (v + tau2));
    const totalRandomW = expectedRandomW.reduce((a, b) => a + b, 0);
    const expectedRandomEst =
      (expectedRandomW[0]! * 0.2 +
        expectedRandomW[1]! * 0.5 +
        expectedRandomW[2]! * 0.8 +
        expectedRandomW[3]! * 1.0) /
      totalRandomW;

    expect(res.randomEffects.estimate).toBeCloseTo(expectedRandomEst, 12);
    expect(res.randomEffects.se).toBeCloseTo(1 / Math.sqrt(totalRandomW), 12);
    expect(res.randomEffects.se).toBeGreaterThan(res.fixedEffect.se);

    const fixedPctSum = res.studies.reduce((acc, s) => acc + s.fixedWeightPct, 0);
    const randomPctSum = res.studies.reduce((acc, s) => acc + s.randomWeightPct, 0);
    expect(fixedPctSum).toBeCloseTo(100, 10);
    expect(randomPctSum).toBeCloseTo(100, 10);
    expect(res.studies[0]!.randomWeightPct).toBeLessThan(res.studies[0]!.fixedWeightPct);
  });

  it("clamps tau2 and I2 to zero when Q <= df so random-effects equals fixed-effect", () => {
    const lowDispersionStudies: MetaAnalysisStudyInput[] = [
      { label: "S1", effect: 0.48, se: 0.2 },
      { label: "S2", effect: 0.52, se: 0.2 },
      { label: "S3", effect: 0.55, se: 0.25 },
      { label: "S4", effect: 0.45, se: 0.25 },
    ];

    const res = runMetaAnalysis(lowDispersionStudies);
    expect(res.cochranQ).toBeGreaterThan(0);
    expect(res.cochranQ).toBeLessThan(res.df);
    expect(res.tau2).toBe(0);
    expect(res.i2).toBe(0);
    expect(res.heterogeneity.h2).toBe(1);
    expect(res.randomEffects.estimate).toBeCloseTo(res.fixedEffect.estimate, 12);
    expect(res.randomEffects.se).toBeCloseTo(res.fixedEffect.se, 12);
    expect(res.randomEffects.ci[0]).toBeCloseTo(res.fixedEffect.ci[0], 12);
    expect(res.randomEffects.ci[1]).toBeCloseTo(res.fixedEffect.ci[1], 12);
  });

  it("handles zero-dispersion identical study effects cleanly with Q = 0 and p = 1", () => {
    const identical: MetaAnalysisStudyInput[] = [
      { label: "Lab 1", effect: 0.75, se: 0.1 },
      { label: "Lab 2", effect: 0.75, se: 0.25 },
      { label: "Lab 3", effect: 0.75, se: 0.5 },
    ];
    const res = runMetaAnalysis(identical);
    expect(res.cochranQ).toBe(0);
    expect(res.heterogeneity.pValue).toBe(1);
    expect(res.i2).toBe(0);
    expect(res.tau2).toBe(0);
    expect(res.fixedEffect.estimate).toBeCloseTo(0.75, 12);
    expect(res.randomEffects.estimate).toBeCloseTo(0.75, 12);
  });

  it("supports single-study (k = 1, df = 0) boundary without NaN or division by zero", () => {
    const res = runMetaAnalysis([{ label: "Single Study 2025", effect: -0.35, se: 0.12 }]);
    expect(res.k).toBe(1);
    expect(res.df).toBe(0);
    expect(res.cochranQ).toBe(0);
    expect(res.tau2).toBe(0);
    expect(res.i2).toBe(0);
    expect(res.heterogeneity.pValue).toBe(1);
    expect(res.fixedEffect.estimate).toBeCloseTo(-0.35, 12);
    expect(res.fixedEffect.se).toBeCloseTo(0.12, 12);
    expect(res.randomEffects.estimate).toBeCloseTo(-0.35, 12);
    expect(res.studies[0]!.fixedWeightPct).toBeCloseTo(100, 12);
    expect(res.studies[0]!.randomWeightPct).toBeCloseTo(100, 12);
  });

  it("respects custom confidenceLevel (99% CI) and custom nullEffect", () => {
    const studies: MetaAnalysisStudyInput[] = [
      { label: "Cohort 1", effect: 1.0, se: 0.2 },
      { label: "Cohort 2", effect: 1.0, se: 0.2 },
    ];
    const ci95 = runMetaAnalysis(studies, { confidenceLevel: 0.95, nullEffect: 1.0 });
    const ci99 = runMetaAnalysis(studies, { confidenceLevel: 0.99, nullEffect: 1.0 });

    expect(ci99.zCritical).toBeCloseTo(2.5758293035489004, 11);
    expect(ci99.fixedEffect.ciUpper - ci99.fixedEffect.ciLower).toBeGreaterThan(
      ci95.fixedEffect.ciUpper - ci95.fixedEffect.ciLower,
    );
    expect(ci95.fixedEffect.z).toBe(0);
    expect(ci95.fixedEffect.pValue).toBe(1);
  });

  it("rejects malformed inputs with descriptive errors", () => {
    expect(() => runMetaAnalysis([])).toThrow(/at least one study/i);
    expect(() => runMetaAnalysis([{ label: "   ", effect: 0.1, se: 0.2 }])).toThrow(/label/i);
    expect(() => runMetaAnalysis([{ label: "Bad SE", effect: 0.1, se: 0 }])).toThrow(
      /standard error/i,
    );
    expect(() => runMetaAnalysis([{ label: "Neg SE", effect: 0.1, se: -0.3 }])).toThrow(
      /standard error/i,
    );
    expect(() => runMetaAnalysis([{ label: "NaN Effect", effect: Number.NaN, se: 0.1 }])).toThrow(
      /non-finite/i,
    );
    expect(() =>
      runMetaAnalysis([{ label: "Valid", effect: 0.1, se: 0.1 }], { confidenceLevel: 1 }),
    ).toThrow(/confidenceLevel/i);
  });

  it("renders a valid standalone forest plot <svg> with study squares, pooled diamonds, and stats", () => {
    const res = runMetaAnalysis(heterogeneousStudies);
    const svg = renderForestPlotSvg(res, {
      title: "Pd-Catalyzed Cross-Coupling Yield Gain",
      effectLabel: "Standardized Mean Difference",
    });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("Pd-Catalyzed Cross-Coupling Yield Gain");
    expect(svg).toContain("Standardized Mean Difference");
    expect(svg).toContain("Fixed-Effect (IV)");
    expect(svg).toContain("Random-Effects (DL)");
    expect(svg).toContain("I² = 78.5%");
    expect(svg).toContain("τ² = 0.1136");

    const studyRows = svg.match(/class="forest-study-row"/g) ?? [];
    expect(studyRows).toHaveLength(4);

    // Verify weight-proportional square markers shrink monotonically from Study A (smallest SE) to Study D
    const markerWidths = Array.from(
      svg.matchAll(/class="forest-study-marker"[^>]*width="([0-9.]+)"/g),
      (m) => Number(m[1]),
    );
    expect(markerWidths).toHaveLength(4);
    expect(markerWidths[0]!).toBeGreaterThan(markerWidths[1]!);
    expect(markerWidths[1]!).toBeCloseTo(markerWidths[2]!, 2);
    expect(markerWidths[2]!).toBeGreaterThan(markerWidths[3]!);

    // Verify both summary diamonds have 4 ordered x-coordinates (xLow < xEst < xHigh)
    const diamondPoints = Array.from(
      svg.matchAll(/class="forest-pooled-diamond"\s+points="([^"]+)"/g),
      (m) => m[1]!,
    );
    expect(diamondPoints).toHaveLength(2);
    for (const pts of diamondPoints) {
      const coords = pts.split(" ").map((pair) => pair.split(",").map(Number));
      expect(coords).toHaveLength(4);
      const [left, top, right, bottom] = coords;
      expect(left![0]!).toBeLessThan(top![0]!);
      expect(top![0]!).toBeLessThan(right![0]!);
      expect(top![0]!).toBeCloseTo(bottom![0]!, 5);
    }
  });

  it("escapes XML special characters and honors model visibility options in SVG output", () => {
    const res = runMetaAnalysis([
      { label: `Pd/C <5 mol%> & H2 ("Run '1'")`, effect: 0.32, se: 0.11 },
      { label: `Ni/SiO2 >10% & Ar`, effect: 0.44, se: 0.15 },
    ]);
    const svg = renderForestPlotSvg(res, {
      title: `Meta <Plot> & "Summary"`,
      showFixedEffect: false,
      showRandomEffects: true,
      weightDisplay: "fixed",
    });

    expect(svg).toContain("Meta &lt;Plot&gt; &amp; &quot;Summary&quot;");
    expect(svg).toContain("Pd/C &lt;5 mol%&gt; &amp; H2 (&quot;Run &apos;1&apos;&quot;)");
    expect(svg).not.toContain("<5 mol%>");
    expect(svg).not.toContain("Fixed-Effect (IV)");
    expect(svg).toContain("Random-Effects (DL)");
    expect(svg).toContain("Weight FE");
  });
});
