import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  evaluateFedorovRank2Delta,
  expandModelTerms,
  generateCandidateGrid,
  selectFedorovDOptimalDesign,
} from "../../../shared/scientific-engines/chemometrics/fedorovDOptimalDesign";
import {
  analyzeRsmExperiment,
  decodeRsmPoint,
  encodeRsmPoint,
  generateBoxBehnkenDesign,
  generateCentralCompositeDesign,
} from "../../../shared/scientific-engines/chemometrics/rsmBoxBehnkenCcdContour";
import {
  compareYieldVarianceStabilizers,
  fitBoxCoxYieldTransform,
  fitSmithsonVerkuilenLogit,
  inverseBoxCoxTransform,
  inverseSmithsonVerkuilenLogit,
  smithsonVerkuilenLogitPoint,
} from "../../../shared/scientific-engines/chemometrics/logitBoxCoxYieldTransform";
import {
  OptimalDoeAndRsmPanel,
  renderBoxCoxProfileSvg,
  renderFedorovSpvDiagnosticSvg,
} from "./OptimalDoeAndRsmPanel";

describe("OptimalDoeAndRsmPanel SSR & Chemometrics Scientific Engines", () => {
  it("1. renders default Fedorov D-Optimal sub-tab SSR markup with Liquid Glass styling, D/A/G-efficiency & VIF cards, locked runs, and safe SVG data-URI <img>", () => {
    const html = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        projectTitle: "HMF Autoclave Campaign",
      }),
    );

    expect(html).toContain('data-testid="optimal-doe-and-rsm-panel"');
    expect(html).toContain("HMF Autoclave Campaign");
    expect(html).toContain("rgba(37, 99, 235, 0.16)");
    expect(html).toContain('data-testid="subtab-fedorov-panel"');
    expect(html).toContain('data-testid="fedorov-kpi-deff"');
    expect(html).toContain('data-testid="fedorov-kpi-aeff"');
    expect(html).toContain('data-testid="fedorov-kpi-geff"');
    expect(html).toContain('data-testid="fedorov-kpi-vif"');
    expect(html).toContain('data-testid="fedorov-selected-runs-table"');
    expect(html).toContain('data-testid="fedorov-vif-table"');
    expect(html).toContain("Locked");
    expect(html).toContain('data-testid="fedorov-spv-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    // Security & UI compliance: zero raw <svg> elements and zero <kbd> elements
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<kbd");
  });

  it("2. renders RSM sub-tab SSR across maximum (Box-Behnken), minimum (Rotatable CCD), and saddle (Face-Centered CCD) surfaces with encoded 2D contour SVG", () => {
    const maxHtml = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        initialTab: "rsm",
        initialRsmPresetId: "buchwald-bbd-max",
      }),
    );
    expect(maxHtml).toContain('data-testid="subtab-rsm-panel"');
    expect(maxHtml).toContain('data-classification="maximum"');
    expect(maxHtml).toContain('data-testid="rsm-contour-svg-img"');
    expect(maxHtml).toContain('data-testid="rsm-coefficients-table"');
    expect(maxHtml).not.toContain("<svg");
    expect(maxHtml).not.toContain("<kbd");

    // Extract and decode the data:image/svg+xml URI to verify Marching-Squares contour content
    const srcMatch = maxHtml.match(/src="(data:image\/svg\+xml;charset=utf-8,[^"]+)"/);
    expect(srcMatch).not.toBeNull();
    const decodedContourSvg = decodeURIComponent(
      srcMatch![1]!.replace("data:image/svg+xml;charset=utf-8,", ""),
    );
    expect(decodedContourSvg).toContain("<svg");
    expect(decodedContourSvg).toContain("rsm-heatmap");
    expect(decodedContourSvg).toContain("rsm-contour-lines");
    expect(decodedContourSvg).toContain("rsm-stationary-point");

    const minHtml = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        initialTab: "rsm",
        initialRsmPresetId: "hdo-ccd-min",
      }),
    );
    expect(minHtml).toContain('data-classification="minimum"');
    expect(minHtml).not.toContain("<kbd");

    const saddleHtml = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        initialTab: "rsm",
        initialRsmPresetId: "decarb-ccd-saddle",
      }),
    );
    expect(saddleHtml).toContain('data-classification="saddle"');
    expect(saddleHtml).toContain('data-testid="rsm-diagnostic-warning"');
    expect(saddleHtml).toContain("Canonical Ridge Ascent");
    expect(saddleHtml).not.toContain("<svg");
    expect(saddleHtml).not.toContain("<kbd");
  });

  it("3. renders Bounded-Yield Transform sub-tab SSR for dual [0%, 100%] boundary plate and right-skewed C-H activation yields", () => {
    const dualWallHtml = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        initialTab: "transform",
        initialTransformPresetId: "dual-wall-plate",
      }),
    );
    expect(dualWallHtml).toContain('data-testid="subtab-transform-panel"');
    expect(dualWallHtml).toContain('data-recommended="smithson-verkuilen-logit"');
    expect(dualWallHtml).toContain('data-testid="boxcox-autoshift-badge"');
    expect(dualWallHtml).toContain('data-testid="boxcox-profile-svg-img"');
    expect(dualWallHtml).toContain('data-testid="transform-normality-audit-table"');
    expect(dualWallHtml).not.toContain("<svg");
    expect(dualWallHtml).not.toContain("<kbd");

    const skewedHtml = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        initialTab: "transform",
        initialTransformPresetId: "skewed-ch-activation",
      }),
    );
    expect(skewedHtml).toContain('data-testid="transform-kpi-boxcox-lambda"');
    expect(skewedHtml).toContain("natural-log (ln y)");
    expect(skewedHtml).not.toContain("<svg");
    expect(skewedHtml).not.toContain("<kbd");
  });

  it("4. supports collapsed Liquid Glass card state cleanly via defaultExpanded=false", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(OptimalDoeAndRsmPanel, {
        defaultExpanded: false,
      }),
    );
    expect(collapsedHtml).toContain('data-testid="optimal-doe-collapse-toggle"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain('data-testid="subtab-fedorov-panel"');
    expect(collapsedHtml).not.toContain("<kbd");
  });

  it("5. verifies Safety-Constrained Fedorov D-Optimal engine invariants: forbidden high-T/high-P exclusions, locked historical runs, hat-leverage trace sum = p, and rank-2 determinant gain", () => {
    const factors = [
      { name: "Temp", unit: "°C", levels: [100, 140, 180] },
      { name: "Pressure", unit: "bar", levels: [5, 15, 30] },
      { name: "CatLoad", unit: "mol%", levels: [0.5, 1.5, 3.0] },
    ] as const;

    const candidates = generateCandidateGrid(factors);
    expect(candidates).toHaveLength(27);

    const { termSpecs } = expandModelTerms(factors, "quadratic", true);
    expect(termSpecs).toHaveLength(10);

    const design = selectFedorovDOptimalDesign({
      factors,
      candidates,
      nRuns: 12,
      model: "quadratic",
      forbiddenRules: [
        {
          kind: "zone",
          conditions: [
            { factor: "Temp", operator: ">=", value: 180 },
            { factor: "Pressure", operator: ">=", value: 30 },
          ],
          reason: "High-T / High-P autoclave runaway zone",
        },
      ],
      fixedCandidateIndices: [0, 13],
      nStarts: 4,
      seed: 20261218,
    });

    // 3 candidates with Temp=180 & Pressure=30 must be excluded, never selected
    expect(design.excludedCandidates).toHaveLength(3);
    expect(design.feasibleCandidateCount).toBe(24);
    for (const run of design.selectedRuns) {
      expect(run.values.Temp >= 180 && run.values.Pressure >= 30).toBe(false);
    }

    // Locked historical runs 0 and 13 must appear with locked === true
    const lockedIndices = design.selectedRuns
      .filter((r) => r.locked)
      .map((r) => r.candidateIndex)
      .sort((a, b) => a - b);
    expect(lockedIndices).toEqual([0, 13]);

    // Hat-matrix trace invariant: sum of leverages across selected N runs equals p = 10
    const leverageSum = design.selectedRuns.reduce((acc, r) => acc + r.leverage, 0);
    expect(leverageSum).toBeCloseTo(design.nParameters, 8);

    // Kiefer-Wolfowitz G-efficiency identity: gEfficiency = p / maxScaledPredictionVariance
    expect(design.gEfficiency).toBeCloseTo(
      design.nParameters / design.maxScaledPredictionVariance,
      10,
    );
    expect(design.dEfficiency).toBeGreaterThan(0.35);
    expect(design.aEfficiency).toBeGreaterThan(0.2);

    // Self-swap rank-2 determinant gain Delta(x_i, x_i) must equal 0 identically
    const row0 = design.selectedRuns[0]!.modelRow;
    expect(evaluateFedorovRank2Delta(design.dispersionMatrix, row0, row0)).toBeCloseTo(0, 12);

    const spvSvg = renderFedorovSpvDiagnosticSvg(design);
    expect(spvSvg).toContain("<svg");
    expect(spvSvg).toContain("G-Optimal Lower Bound p = 10");
  });

  it("6. verifies Box-Behnken & Central Composite RSM engine: factor coding round-trip, QR quadratic fit, Hessian eigen stationary point, and 5-factor Resolution-V CCD", () => {
    const factors = [
      { name: "Temperature", unit: "°C", low: 70, high: 110 },
      { name: "Catalyst", unit: "mol%", low: 0.5, high: 2.5 },
      { name: "Base", unit: "eq", low: 1.0, high: 2.0 },
    ];

    const naturalPt = [95, 2.0, 1.25];
    const codedPt = encodeRsmPoint(naturalPt, factors);
    expect(decodeRsmPoint(codedPt, factors)).toEqual(naturalPt);

    const bbd = generateBoxBehnkenDesign({ factors, centerPoints: 3 });
    expect(bbd.runs).toHaveLength(15);
    expect(bbd.quadraticParameterCount).toBe(10);

    // Exact concave quadratic surface with analytical maximum at coded (0.25, -0.2, 0.1)
    const targetStar = [0.25, -0.2, 0.1];
    const yExact = bbd.codedMatrix.map(([x1, x2, x3]) => {
      const dx1 = x1 - targetStar[0]!;
      const dx2 = x2 - targetStar[1]!;
      const dx3 = x3 - targetStar[2]!;
      return 94.5 - 6.0 * dx1 * dx1 - 4.5 * dx2 * dx2 - 3.0 * dx3 * dx3;
    });

    const analysis = analyzeRsmExperiment(bbd.codedMatrix, yExact, {
      factors,
      contour: { xFactorIndex: 0, yFactorIndex: 1, holdAtStationaryPoint: true },
    });

    expect(analysis.model.rSquared).toBeCloseTo(1, 10);
    expect(analysis.stationaryPoint.classification).toBe("maximum");
    expect(analysis.stationaryPoint.predictedResponse).toBeCloseTo(94.5, 8);
    expect(analysis.stationaryPoint.coded[0]).toBeCloseTo(0.25, 8);
    expect(analysis.stationaryPoint.coded[1]).toBeCloseTo(-0.2, 8);
    expect(analysis.stationaryPoint.coded[2]).toBeCloseTo(0.1, 8);
    expect(analysis.stationaryPoint.isWithinCubeBounds).toBe(true);
    expect(analysis.contourSvg).toContain("rsm-stationary-point");

    // 5-Factor Half-Fraction Resolution-V CCD: 16 cube + 10 axial + 6 center = 32 runs >= p=21
    const ccd5Half = generateCentralCompositeDesign({
      factorCount: 5,
      fraction: "half",
      alpha: "rotatable",
      centerPoints: 6,
    });
    expect(ccd5Half.runs).toHaveLength(32);
    expect(ccd5Half.alpha).toBeCloseTo(2.0, 8); // 16^(1/4) = 2
  });

  it("7. verifies Bounded-Yield [0, 100%] Smithson-Verkuilen Logit & Box-Cox variance stabilizers and Taylor / Duan smearing bias corrections", () => {
    // Exact 0% and 100% boundary round-trip via Smithson-Verkuilen squeeze/unsqueeze
    const zZero = smithsonVerkuilenLogitPoint(0, 10, { scale: "percent" });
    const zHundred = smithsonVerkuilenLogitPoint(100, 10, { scale: "percent" });
    expect(Number.isFinite(zZero)).toBe(true);
    expect(Number.isFinite(zHundred)).toBe(true);
    expect(
      inverseSmithsonVerkuilenLogit(zZero, { n: 10, scale: "percent", unsqueeze: true })
        .naiveMedian,
    ).toBeCloseTo(0, 10);
    expect(
      inverseSmithsonVerkuilenLogit(zHundred, { n: 10, scale: "percent", unsqueeze: true })
        .naiveMedian,
    ).toBeCloseTo(100, 10);

    // Dual-boundary dataset recommends Smithson-Verkuilen logit and triggers Box-Cox auto-shift
    const dualWallYields = [0, 0, 5.5, 22.0, 51.0, 79.5, 94.0, 100, 100];
    const dualCmp = compareYieldVarianceStabilizers(dualWallYields, { scale: "percent" });
    expect(dualCmp.recommendedTransform).toBe("smithson-verkuilen-logit");
    expect(dualCmp.logit.boundaryCountLower).toBe(2);
    expect(dualCmp.logit.boundaryCountUpper).toBe(2);
    expect(dualCmp.boxCox.autoShiftedForBoundary).toBe(true);
    expect(dualCmp.boxCox.appliedShift).toBeGreaterThan(0);

    // Log-normal right-skewed yields: Box-Cox optimal lambda near 0, Taylor & Duan > naive median
    const skewedYields = [0.8, 1.3, 1.9, 2.7, 4.1, 6.2, 9.8, 15.6, 26.4, 44.5];
    const bcFit = fitBoxCoxYieldTransform(skewedYields, { scale: "percent" });
    expect(bcFit.appliedShift).toBe(0);
    expect(Math.abs(bcFit.optimalLambda)).toBeLessThan(0.35);
    expect(bcFit.suggestedCanonicalLambda.lambda).toBe(0);
    expect(bcFit.normalityAudit.transformed.jarqueBeraStatistic).toBeLessThan(
      bcFit.normalityAudit.raw.jarqueBeraStatistic,
    );

    // For convex inverse exp(z) (lambda ~ 0), E[exp(Z)] > exp(E[Z]) by Jensen's inequality
    expect(bcFit.backTransformedMean.taylorSecondOrderUnbiased).toBeGreaterThan(
      bcFit.backTransformedMean.naiveMedian,
    );
    expect(bcFit.backTransformedMean.duanSmearingUnbiased!).toBeGreaterThan(
      bcFit.backTransformedMean.naiveMedian,
    );

    // Direct check of inverseBoxCoxTransform at lambda = 0: exp(mu) * (1 + 0.5 * sigma^2)
    const invLog = inverseBoxCoxTransform(2.0, {
      lambda: 0,
      varianceZ: 0.4,
      scale: "percent",
    });
    expect(invLog.naiveMedian).toBeCloseTo(Math.exp(2.0), 8);
    expect(invLog.taylorSecondOrderUnbiased).toBeCloseTo(Math.exp(2.0) * 1.2, 8);

    const svFit = fitSmithsonVerkuilenLogit(skewedYields, { scale: "percent" });
    expect(svFit.backTransformedMean.duanSmearingUnbiased).not.toBeNull();

    const profileSvg = renderBoxCoxProfileSvg(bcFit);
    expect(profileSvg).toContain("<svg");
    expect(profileSvg).toContain("Wilks LR Cutoff");
  });
});
