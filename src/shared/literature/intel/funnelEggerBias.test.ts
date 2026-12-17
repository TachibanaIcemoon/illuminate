import { describe, expect, it } from "vitest";
import {
  evaluatePublicationBias,
  renderFunnelPlotSvg,
  type FunnelStudyInput,
} from "./funnelEggerBias.js";

const SYMMETRIC_STUDIES: readonly FunnelStudyInput[] = [
  { label: "Core-1", effect: 1.0, se: 0.05 },
  { label: "Large-L", effect: 0.9, se: 0.08 },
  { label: "Large-R", effect: 1.1, se: 0.08 },
  { label: "Mid-L", effect: 0.78, se: 0.14 },
  { label: "Mid-R", effect: 1.22, se: 0.14 },
  { label: "Mod-L", effect: 0.6, se: 0.22 },
  { label: "Mod-R", effect: 1.4, se: 0.22 },
  { label: "Small-L", effect: 0.35, se: 0.35 },
  { label: "Small-R", effect: 1.65, se: 0.35 },
  { label: "Pilot-L", effect: 0.1, se: 0.48 },
  { label: "Pilot-R", effect: 1.9, se: 0.48 },
];

const POSITIVE_BIAS_STUDIES: readonly FunnelStudyInput[] = [
  { label: "MegaTrial-1", effect: 0.5, se: 0.04 },
  { label: "LargeTrial-A", effect: 0.47, se: 0.06 },
  { label: "LargeTrial-B", effect: 0.54, se: 0.065 },
  { label: "MedTrial-A", effect: 0.43, se: 0.09 },
  { label: "MedTrial-B", effect: 0.59, se: 0.095 },
  { label: "MedTrial-C", effect: 0.39, se: 0.12 },
  { label: "MedTrial-D", effect: 0.64, se: 0.125 },
  // Suppressed negative small studies; only positive small studies published:
  { label: "SmallPos-1", effect: 0.96, se: 0.22 },
  { label: "SmallPos-2", effect: 1.18, se: 0.29 },
  { label: "SmallPos-3", effect: 1.42, se: 0.36 },
  { label: "SmallPos-4", effect: 1.68, se: 0.44 },
];

describe("Publication Bias & Funnel Plot Engine (funnelEggerBias)", () => {
  it("returns zero asymmetry and zero trim-and-fill imputations on a perfectly symmetric funnel", () => {
    const res = evaluatePublicationBias(SYMMETRIC_STUDIES);

    expect(res.studyCount).toBe(11);
    expect(res.fixedEffect.effect).toBeCloseTo(1.0, 12);
    expect(res.egger.intercept).toBeCloseTo(0, 12);
    expect(res.egger.slope).toBeCloseTo(1.0, 12);
    expect(res.egger.tStat).toBeCloseTo(0, 12);
    expect(res.egger.df).toBe(9);
    expect(res.egger.pValueTwoTailed).toBeCloseTo(1.0, 12);
    expect(res.egger.asymmetryDetected).toBe(false);

    expect(res.begg.scoreS).toBe(0);
    expect(res.begg.kendallTau).toBeCloseTo(0, 12);
    expect(res.begg.pValueTwoTailed).toBeCloseTo(1.0, 12);
    expect(res.begg.asymmetryDetected).toBe(false);

    expect(res.trimAndFill.k0).toBe(0);
    expect(res.trimAndFill.missingSide).toBe("none");
    expect(res.trimAndFill.imputedStudies).toHaveLength(0);
    expect(res.trimAndFill.adjustedFixedEffect.effect).toBeCloseTo(1.0, 12);
    expect(res.overallBiasDetected).toBe(false);
    expect(res.warnings).toHaveLength(0);
  });

  it("matches closed-form Egger WLS regression and exact df=3 Student-t two-tailed p-value", () => {
    const fiveStudies: readonly FunnelStudyInput[] = [
      { label: "S1", effect: 0.42, se: 0.05 },
      { label: "S2", effect: 0.55, se: 0.1 },
      { label: "S3", effect: 0.76, se: 0.2 },
      { label: "S4", effect: 0.95, se: 0.25 },
      { label: "S5", effect: 1.48, se: 0.4 },
    ];

    const res = evaluatePublicationBias(fiveStudies);

    // Direct OLS verification of z_i = effect_i / se_i on x_i = 1 / se_i
    const xs = fiveStudies.map((s) => 1 / s.se);
    const zs = fiveStudies.map((s) => s.effect / s.se);
    const meanX = xs.reduce((a, b) => a + b, 0) / 5;
    const meanZ = zs.reduce((a, b) => a + b, 0) / 5;
    const sxx = xs.reduce((acc, x) => acc + (x - meanX) ** 2, 0);
    const sxz = xs.reduce((acc, x, i) => acc + (x - meanX) * (zs[i] - meanZ), 0);
    const expectedSlope = sxz / sxx;
    const expectedIntercept = meanZ - expectedSlope * meanX;
    const rss = zs.reduce(
      (acc, z, i) => acc + (z - (expectedIntercept + expectedSlope * xs[i])) ** 2,
      0,
    );
    const mse = rss / 3;
    const expectedInterceptSe = Math.sqrt(mse * (1 / 5 + (meanX * meanX) / sxx));
    const expectedT = expectedIntercept / expectedInterceptSe;

    // Exact analytic CDF of Student's t with df = 3:
    const absT = Math.abs(expectedT);
    const exactPValueDf3 =
      1 -
      (2 / Math.PI) *
        (Math.atan(absT / Math.sqrt(3)) +
          (absT * Math.sqrt(3)) / (3 + absT * absT));

    expect(res.egger.df).toBe(3);
    expect(res.egger.slope).toBeCloseTo(expectedSlope, 12);
    expect(res.egger.intercept).toBeCloseTo(expectedIntercept, 12);
    expect(res.egger.interceptSe).toBeCloseTo(expectedInterceptSe, 12);
    expect(res.egger.tStat).toBeCloseTo(expectedT, 12);
    expect(res.egger.pValueTwoTailed).toBeCloseTo(exactPValueDf3, 11);
    expect(res.egger.interceptCi95[0]).toBeLessThan(res.egger.intercept);
    expect(res.egger.interceptCi95[1]).toBeGreaterThan(res.egger.intercept);
  });

  it("detects strong small-study positive bias across Egger, Begg, and Duval-Tweedie trim-and-fill", () => {
    const res = evaluatePublicationBias(POSITIVE_BIAS_STUDIES);

    expect(res.egger.intercept).toBeGreaterThan(2.0);
    expect(res.egger.tStat).toBeGreaterThan(3.9);
    expect(res.egger.pValueTwoTailed).toBeLessThan(0.005);
    expect(res.egger.asymmetryDetected).toBe(true);

    expect(res.begg.kendallTau).toBeGreaterThan(0.5);
    expect(res.begg.pValueTwoTailed).toBeLessThan(0.05);
    expect(res.begg.asymmetryDetected).toBe(true);

    expect(res.trimAndFill.missingSide).toBe("left");
    expect(res.trimAndFill.k0).toBeGreaterThanOrEqual(3);
    expect(res.trimAndFill.imputedStudies).toHaveLength(res.trimAndFill.k0);

    // Imputing suppressed left-side negative studies pulls both FE and RE estimates downward toward 0.50
    expect(res.trimAndFill.adjustedFixedEffect.effect).toBeLessThan(
      res.fixedEffect.effect,
    );
    expect(res.trimAndFill.adjustedRandomEffects.effect).toBeLessThan(
      res.randomEffects.effect,
    );
    expect(
      Math.abs(res.trimAndFill.adjustedRandomEffects.effect - 0.5),
    ).toBeLessThan(Math.abs(res.randomEffects.effect - 0.5));
    expect(res.overallBiasDetected).toBe(true);
  });

  it("preserves exact mirror anti-symmetry when study effects are negated (right-side missing studies)", () => {
    const posRes = evaluatePublicationBias(POSITIVE_BIAS_STUDIES);
    const negatedStudies = POSITIVE_BIAS_STUDIES.map((s) => ({
      ...s,
      effect: -s.effect,
    }));
    const negRes = evaluatePublicationBias(negatedStudies);

    expect(negRes.egger.intercept).toBeCloseTo(-posRes.egger.intercept, 11);
    expect(negRes.egger.slope).toBeCloseTo(-posRes.egger.slope, 11);
    expect(negRes.egger.tStat).toBeCloseTo(-posRes.egger.tStat, 11);
    expect(negRes.egger.pValueTwoTailed).toBeCloseTo(
      posRes.egger.pValueTwoTailed,
      11,
    );

    expect(negRes.begg.kendallTau).toBeCloseTo(-posRes.begg.kendallTau, 12);
    expect(negRes.begg.pValueTwoTailed).toBeCloseTo(
      posRes.begg.pValueTwoTailed,
      12,
    );

    expect(negRes.trimAndFill.missingSide).toBe("right");
    expect(negRes.trimAndFill.k0).toBe(posRes.trimAndFill.k0);
    expect(negRes.trimAndFill.adjustedFixedEffect.effect).toBeCloseTo(
      -posRes.trimAndFill.adjustedFixedEffect.effect,
      11,
    );
    expect(negRes.trimAndFill.adjustedRandomEffects.effect).toBeCloseTo(
      -posRes.trimAndFill.adjustedRandomEffects.effect,
      11,
    );
  });

  it("handles variance ties and Begg-Mazumdar continuity correction accurately", () => {
    const tiedStudies: readonly FunnelStudyInput[] = [
      { label: "T1", effect: 0.2, se: 0.1 },
      { label: "T2", effect: 0.22, se: 0.1 },
      { label: "T3", effect: 0.45, se: 0.2 },
      { label: "T4", effect: 0.5, se: 0.2 },
      { label: "T5", effect: 0.9, se: 0.35 },
      { label: "T6", effect: 1.2, se: 0.5 },
    ];

    const rawRes = evaluatePublicationBias(tiedStudies, {
      beggContinuityCorrection: false,
    });
    const ccRes = evaluatePublicationBias(tiedStudies, {
      beggContinuityCorrection: true,
    });

    // Ties in variance make |tau_b| strictly greater than |tau_a|
    expect(Math.abs(rawRes.begg.kendallTau)).toBeGreaterThan(
      Math.abs(rawRes.begg.kendallTauA),
    );
    // Unadjusted Var(S) for k=6 without ties is 6*5*17/18 = 28.3333; ties reduce Var(S)
    expect(rawRes.begg.varianceS).toBeLessThan((6 * 5 * 17) / 18);
    expect(Math.abs(ccRes.begg.zStat)).toBeLessThan(Math.abs(rawRes.begg.zStat));
    expect(ccRes.begg.pValueTwoTailed).toBeGreaterThan(
      rawRes.begg.pValueTwoTailed,
    );
    expect(ccRes.begg.zStat).toBeCloseTo(
      rawRes.begg.zStatContinuityCorrected,
      12,
    );
  });

  it("supports L0, R0, and Q0 Duval-Tweedie estimators and reflects imputed points symmetrically", () => {
    const l0 = evaluatePublicationBias(POSITIVE_BIAS_STUDIES, {
      trimFillEstimator: "L0",
    });
    const r0 = evaluatePublicationBias(POSITIVE_BIAS_STUDIES, {
      trimFillEstimator: "R0",
    });
    const q0 = evaluatePublicationBias(POSITIVE_BIAS_STUDIES, {
      trimFillEstimator: "Q0",
    });

    expect(l0.trimAndFill.k0).toBeGreaterThanOrEqual(3);
    expect(r0.trimAndFill.k0).toBeGreaterThanOrEqual(3);
    expect(q0.trimAndFill.k0).toBeGreaterThanOrEqual(3);

    for (const imp of l0.trimAndFill.imputedStudies) {
      const original = POSITIVE_BIAS_STUDIES.find(
        (s) => s.label === imp.mirroredFromLabel,
      );
      expect(original).toBeDefined();
      expect(imp.se).toBe(original!.se);
      const midpoint = 0.5 * (original!.effect + imp.effect);
      expect(midpoint).toBeCloseTo(l0.trimAndFill.mirrorCenterEffect, 12);
    }
  });

  it("degrades gracefully without NaN for k=2 studies or identical-SE studies", () => {
    const twoStudies = evaluatePublicationBias([
      { label: "A", effect: 0.4, se: 0.1 },
      { label: "B", effect: 0.8, se: 0.25 },
    ]);
    expect(twoStudies.egger.df).toBe(0);
    expect(Number.isFinite(twoStudies.egger.intercept)).toBe(true);
    expect(twoStudies.egger.pValueTwoTailed).toBe(1);
    expect(twoStudies.trimAndFill.k0).toBe(0);
    expect(twoStudies.warnings.length).toBeGreaterThanOrEqual(2);

    const equalSeStudies = evaluatePublicationBias([
      { label: "E1", effect: 0.3, se: 0.15 },
      { label: "E2", effect: 0.5, se: 0.15 },
      { label: "E3", effect: 0.7, se: 0.15 },
      { label: "E4", effect: 0.9, se: 0.15 },
    ]);
    expect(equalSeStudies.egger.intercept).toBe(0);
    expect(equalSeStudies.egger.pValueTwoTailed).toBe(1);
    expect(equalSeStudies.begg.kendallTau).toBe(0);
  });

  it("validates study inputs and throws descriptive errors on invalid parameters", () => {
    expect(() => evaluatePublicationBias([])).toThrow(/At least one study/i);
    expect(() =>
      evaluatePublicationBias([{ label: "BadSE", effect: 0.5, se: 0 }]),
    ).toThrow(/standard error/i);
    expect(() =>
      evaluatePublicationBias([{ label: "NegSE", effect: 0.5, se: -0.1 }]),
    ).toThrow(/standard error/i);
    expect(() =>
      evaluatePublicationBias([{ label: "NaNEff", effect: Number.NaN, se: 0.1 }]),
    ).toThrow(/non-finite/i);
    expect(() =>
      evaluatePublicationBias(SYMMETRIC_STUDIES, { alpha: 1.2 }),
    ).toThrow(/alpha/i);
  });

  it("renders a valid standalone Cochrane funnel plot SVG with inverted SE axis and XML escaping", () => {
    const studiesWithXmlChars: readonly FunnelStudyInput[] =
      POSITIVE_BIAS_STUDIES.map((s, idx) =>
        idx === 0 ? { ...s, label: `Pd/C <80°C> & "H2O"` } : s,
      );
    const evaluation = evaluatePublicationBias(studiesWithXmlChars);
    const svg = renderFunnelPlotSvg(evaluation, {
      title: `Funnel <Bias> & "Trim-Fill"`,
      showStudyLabels: true,
    });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("Funnel &lt;Bias&gt; &amp; &quot;Trim-Fill&quot;");
    expect(svg).toContain("Pd/C &lt;80°C&gt; &amp; &quot;H2O&quot;");
    expect(svg).not.toContain("<Bias>");

    const observedCircles =
      svg.match(/<circle class="study-point observed"[^>]*>/g) ?? [];
    const imputedCircles =
      svg.match(/<circle class="study-point imputed"[^>]*>/g) ?? [];
    expect(observedCircles).toHaveLength(studiesWithXmlChars.length);
    expect(imputedCircles).toHaveLength(evaluation.trimAndFill.k0);
    expect(svg).toContain('class="adjusted-effect-line"');

    // Verify inverted SE y-axis: MegaTrial (se=0.04) has smaller cy than SmallPos-4 (se=0.44)
    const extractCy = (circleTag: string | undefined): number => {
      const m = /cy="([0-9.]+)"/.exec(circleTag ?? "");
      return Number(m?.[1]);
    };
    expect(extractCy(observedCircles[0])).toBeLessThan(
      extractCy(observedCircles[observedCircles.length - 1]),
    );

    // Also supports passing raw FunnelStudyInput[] directly
    const directSvg = renderFunnelPlotSvg(SYMMETRIC_STUDIES);
    expect(directSvg).toContain('class="pooled-effect-line"');
    expect(directSvg).not.toContain('class="adjusted-effect-line"');
  });
});
