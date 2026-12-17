import { describe, expect, it } from "vitest";
import {
  BLAND_ALTMAN_DEFAULT_LOA_MULTIPLIER_95,
  compareAnalyticalMethods,
  computeBlandAltmanAgreement,
  fitDemingRegression,
  normalQuantile,
  regularizedIncompleteBeta,
  STANDARD_NORMAL_Z_0975,
  studentTCriticalTwoTailed,
  studentTPValueTwoTailed,
  unpackMethodComparisonPairs,
} from "./demingBlandAltmanMethodComp.js";

describe("demingBlandAltmanMethodComp chemometrics analytical method-comparison engine", () => {
  it("recovers exact noiseless lines for any delta, enforces weighted orthogonality, and matches OLS / inverse-OLS limits", () => {
    const xClean = [2.0, 5.0, 8.5, 12.0, 16.5, 21.0, 27.5];
    const yClean = xClean.map((x) => 2.75 + 1.35 * x);

    for (const delta of [0.2, 1.0, 4.5, 25.0]) {
      const exactFit = fitDemingRegression(xClean, yClean, { delta });
      expect(exactFit.slope).toBeCloseTo(1.35, 12);
      expect(exactFit.intercept).toBeCloseTo(2.75, 12);
      expect(exactFit.slopeStdErr).toBe(0);
      expect(exactFit.interceptStdErr).toBe(0);
      expect(exactFit.orthogonalRmse).toBeCloseTo(0, 13);
      expect(exactFit.estimatedSigmaX).toBe(0);
      expect(exactFit.estimatedSigmaY).toBe(0);
      expect(exactFit.unitSlopeInCi).toBe(false);
      expect(exactFit.zeroInterceptInCi).toBe(false);
    }

    // Exact y = x identity line with ugly non-integer delta = 2.3 must preserve 1 in CI_slope & 0 in CI_intercept
    const identityFit = fitDemingRegression(xClean, xClean, { delta: 2.3 });
    expect(identityFit.slope).toBeCloseTo(1.0, 12);
    expect(identityFit.intercept).toBeCloseTo(0.0, 12);
    expect(identityFit.unitSlopeInCi).toBe(true);
    expect(identityFit.zeroInterceptInCi).toBe(true);
    expect(identityFit.methodsEquivalentByDeming).toBe(true);

    // Noisy dataset: verify geometric orthogonality & asymptotic OLS / inverse-OLS limits
    const xNoisy = [10.2, 14.8, 19.5, 25.4, 30.1, 34.7, 40.3, 45.6];
    const yNoisy = [11.0, 14.2, 20.4, 24.9, 31.3, 33.9, 41.1, 44.8];

    const ortho = fitDemingRegression(xNoisy, yNoisy, { delta: 1.0 });
    for (const pt of ortho.points) {
      // At delta = 1, residual vector (x - xHat, y - yHat) is strictly perpendicular to line direction (1, slope)
      const dotProduct = pt.xResidual * 1 + pt.yResidual * ortho.slope;
      expect(dotProduct).toBeCloseTo(0, 12);
      expect(pt.yHat).toBeCloseTo(ortho.intercept + ortho.slope * pt.xHat, 12);
    }

    const genDeming = fitDemingRegression(xNoisy, yNoisy, { delta: 3.5 });
    for (const pt of genDeming.points) {
      // General Deming stationarity condition: delta * (x_i - xHat_i) + slope * (y_i - yHat_i) = 0
      expect(3.5 * pt.xResidual + genDeming.slope * pt.yResidual).toBeCloseTo(0, 11);
      expect(pt.yHat).toBeCloseTo(genDeming.intercept + genDeming.slope * pt.xHat, 12);
    }

    // Limit delta -> +Infinity (sigma_x -> 0): Deming converges to OLS Y-on-X (s_xy / s_xx)
    const highDelta = fitDemingRegression(xNoisy, yNoisy, { delta: 1e12 });
    expect(highDelta.slope).toBeCloseTo(ortho.olsSlope, 10);
    expect(highDelta.intercept).toBeCloseTo(ortho.olsIntercept, 9);

    // Limit delta -> 0+ (sigma_y -> 0): Deming converges to inverse OLS X-on-Y (s_yy / s_xy)
    const lowDelta = fitDemingRegression(xNoisy, yNoisy, { delta: 1e-12 });
    const invOlsSlope = ortho.varY / ortho.covXY;
    const invOlsIntercept = ortho.meanY - invOlsSlope * ortho.meanX;
    expect(lowDelta.slope).toBeCloseTo(invOlsSlope, 9);
    expect(lowDelta.intercept).toBeCloseTo(invOlsIntercept, 8);
  });

  it("derives delta = (sigmaY / sigmaX)^2 accurately and corrects OLS attenuation bias when reference X is noisy", () => {
    // True latent concentrations t_i with noisy reference X (sigma_x = 1.8) and precise candidate Y (sigma_y = 0.6 => delta = 1/9)
    const latentT = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
    const errX = [2.1, -1.9, 1.5, -2.2, 1.7, -1.4, 2.0, -1.8, 1.6, -2.0, 1.8, -1.4];
    const errY = [-0.4, 0.5, 0.3, -0.5, -0.2, 0.6, -0.4, 0.3, 0.5, -0.4, -0.3, 0.2];

    const x = latentT.map((t, i) => t + errX[i]!);
    const y = latentT.map((t, i) => t + errY[i]!);

    const viaSigmas = fitDemingRegression(x, y, { sigmaX: 1.8, sigmaY: 0.6 });
    const viaDelta = fitDemingRegression(x, y, { delta: (0.6 * 0.6) / (1.8 * 1.8) });

    expect(viaSigmas.delta).toBeCloseTo(1 / 9, 14);
    expect(viaSigmas.slope).toBeCloseTo(viaDelta.slope, 14);
    expect(viaSigmas.intercept).toBeCloseTo(viaDelta.intercept, 14);
    expect(viaSigmas.slopeStdErr).toBeCloseTo(viaDelta.slopeStdErr, 14);

    // OLS slope is severely attenuated below 1 (~0.79) due to substantial noise in X, whereas Deming corrects attenuation (~1.0)
    expect(viaSigmas.olsSlope).toBeLessThan(0.85);
    expect(Math.abs(viaSigmas.slope - 1.0)).toBeLessThan(Math.abs(viaSigmas.olsSlope - 1.0));
    expect(viaSigmas.unitSlopeInCi).toBe(true);
    expect(viaSigmas.zeroInterceptInCi).toBe(true);
  });

  it("matches independent delete-1 Tukey jackknife SEs, slope-intercept covariance, and decision-level CIs", () => {
    const x = [4.1, 7.8, 11.3, 15.9, 19.4, 24.2, 28.7, 33.5, 38.1, 42.6];
    const y = [4.5, 8.1, 12.2, 16.4, 20.8, 25.1, 30.2, 35.0, 39.4, 44.5];
    const delta = 1.44;
    const decisionLevels = [10.0, 25.0, 40.0];

    const fit = fitDemingRegression(x, y, { delta, decisionLevels });
    const n = x.length;

    // Independently solve each leave-one-out Deming regression from scratch
    const manualLooSlopes: number[] = [];
    const manualLooIntercepts: number[] = [];
    for (let omit = 0; omit < n; omit++) {
      const subX = x.filter((_, idx) => idx !== omit);
      const subY = y.filter((_, idx) => idx !== omit);
      const subFit = fitDemingRegression(subX, subY, { delta });
      manualLooSlopes.push(subFit.slope);
      manualLooIntercepts.push(subFit.intercept);

      expect(fit.points[omit]!.leaveOneOutSlope).toBeCloseTo(subFit.slope, 13);
      expect(fit.points[omit]!.leaveOneOutIntercept).toBeCloseTo(subFit.intercept, 13);
      expect(fit.points[omit]!.jackknifePseudoSlope).toBeCloseTo(
        n * fit.slope - (n - 1) * subFit.slope,
        12,
      );
    }

    const meanSlopeLoo = manualLooSlopes.reduce((a, b) => a + b, 0) / n;
    const meanInterceptLoo = manualLooIntercepts.reduce((a, b) => a + b, 0) / n;
    let sqSlope = 0;
    let sqIntercept = 0;
    let cross = 0;
    for (let i = 0; i < n; i++) {
      const ds = manualLooSlopes[i]! - meanSlopeLoo;
      const di = manualLooIntercepts[i]! - meanInterceptLoo;
      sqSlope += ds * ds;
      sqIntercept += di * di;
      cross += ds * di;
    }

    const expectedSeSlope = Math.sqrt(((n - 1) / n) * sqSlope);
    const expectedSeIntercept = Math.sqrt(((n - 1) / n) * sqIntercept);
    const expectedCov = ((n - 1) / n) * cross;
    const tCrit = studentTCriticalTwoTailed(0.05, n - 2);

    expect(fit.slopeStdErr).toBeCloseTo(expectedSeSlope, 13);
    expect(fit.interceptStdErr).toBeCloseTo(expectedSeIntercept, 13);
    expect(fit.slopeInterceptCovariance).toBeCloseTo(expectedCov, 13);
    expect(fit.tCritical).toBeCloseTo(tCrit, 13);
    expect(fit.slopeCi95[0]).toBeCloseTo(fit.slope - tCrit * expectedSeSlope, 13);
    expect(fit.slopeCi95[1]).toBeCloseTo(fit.slope + tCrit * expectedSeSlope, 13);
    expect(fit.interceptCi95[0]).toBeCloseTo(fit.intercept - tCrit * expectedSeIntercept, 13);
    expect(fit.interceptCi95[1]).toBeCloseTo(fit.intercept + tCrit * expectedSeIntercept, 13);

    // Decision-level jackknife SE must match exact quadratic covariance propagation Var(b0) + 2*Xc*Cov(b1,b0) + Xc^2*Var(b1)
    expect(fit.decisionLevelEstimates).toHaveLength(3);
    for (const est of fit.decisionLevelEstimates) {
      const propagatedVar =
        expectedSeIntercept ** 2 +
        2 * est.xLevel * expectedCov +
        est.xLevel ** 2 * expectedSeSlope ** 2;
      expect(est.jackknifeStdErr).toBeCloseTo(Math.sqrt(propagatedVar), 12);
      expect(est.predictedY).toBeCloseTo(fit.intercept + fit.slope * est.xLevel, 13);
      expect(est.systematicBias).toBeCloseTo(est.predictedY - est.xLevel, 13);
    }
  });

  it("distinguishes equivalent methods, pure constant bias, pure proportional bias, and combined bias via jackknife 95% CIs", () => {
    const baseT = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60];
    const jitterX = [0.12, -0.15, 0.08, -0.11, 0.14, -0.09, 0.11, -0.13, 0.07, -0.1, 0.13, -0.07];
    const jitterY = [-0.1, 0.13, -0.11, 0.09, -0.12, 0.14, -0.08, 0.11, -0.09, 0.12, -0.11, 0.02];

    const xRef = baseT.map((t, i) => t + jitterX[i]!);

    // 1. Equivalent methods (Y ≈ X)
    const yEquiv = baseT.map((t, i) => t + jitterY[i]!);
    const compEquiv = compareAnalyticalMethods(xRef, yEquiv);
    expect(compEquiv.deming.unitSlopeInCi).toBe(true);
    expect(compEquiv.deming.zeroInterceptInCi).toBe(true);
    expect(compEquiv.deming.methodsEquivalentByDeming).toBe(true);
    expect(compEquiv.classification).toBe("equivalent");

    // 2. Constant systematic offset only (Y ≈ 3.2 + 1.0 * X)
    const yConst = baseT.map((t, i) => 3.2 + t + jitterY[i]!);
    const compConst = compareAnalyticalMethods(xRef, yConst);
    expect(compConst.deming.unitSlopeInCi).toBe(true);
    expect(compConst.deming.zeroInterceptInCi).toBe(false);
    expect(compConst.deming.hasConstantBias).toBe(true);
    expect(compConst.deming.hasProportionalBias).toBe(false);
    expect(compConst.classification).toBe("constant_bias_only");

    // 3. Proportional calibration slope bias only (Y ≈ 0.0 + 1.16 * X)
    const yProp = baseT.map((t, i) => 1.16 * t + jitterY[i]!);
    const compProp = compareAnalyticalMethods(xRef, yProp);
    expect(compProp.deming.unitSlopeInCi).toBe(false);
    expect(compProp.deming.zeroInterceptInCi).toBe(true);
    expect(compProp.deming.hasProportionalBias).toBe(true);
    expect(compProp.deming.hasConstantBias).toBe(false);
    expect(compProp.classification).toBe("proportional_bias_only");

    // 4. Both constant and proportional bias (Y ≈ -2.8 + 1.18 * X)
    const yBoth = baseT.map((t, i) => -2.8 + 1.18 * t + jitterY[i]!);
    const compBoth = compareAnalyticalMethods(xRef, yBoth);
    expect(compBoth.deming.unitSlopeInCi).toBe(false);
    expect(compBoth.deming.zeroInterceptInCi).toBe(false);
    expect(compBoth.classification).toBe("constant_and_proportional_bias");
  });

  it("computes exact Bland-Altman mean bias, ±1.96 SD Limits of Agreement, finite-sample LoA CIs, and direction symmetry", () => {
    const x = [100, 120, 140, 160, 180, 200, 220, 240, 260, 280];
    // Differences d = y - x = [+4, -2, +6, 0, +2, +8, -4, +4, +2, +0] => meanBias = 2.0
    const diffs = [4, -2, 6, 0, 2, 8, -4, 4, 2, 0];
    const y = x.map((xi, i) => xi + diffs[i]!);

    const ba = computeBlandAltmanAgreement(x, y);
    const n = x.length;
    const expectedMeanBias = 2.0;
    // sum((d_i - 2)^2) = 4 + 16 + 16 + 4 + 0 + 36 + 36 + 4 + 0 + 4 = 120 => s_d = sqrt(120 / 9)
    const expectedSd = Math.sqrt(120 / 9);
    const expectedLowerLoA = expectedMeanBias - 1.96 * expectedSd;
    const expectedUpperLoA = expectedMeanBias + 1.96 * expectedSd;
    const tCrit9 = studentTCriticalTwoTailed(0.05, 9);
    const expectedLoaSe = expectedSd * Math.sqrt(1 / n + (1.96 * 1.96) / (2 * (n - 1)));

    expect(ba.loaMultiplier).toBe(BLAND_ALTMAN_DEFAULT_LOA_MULTIPLIER_95);
    expect(ba.differenceFormula).toBe("y - x");
    expect(ba.meanBias).toBeCloseTo(expectedMeanBias, 13);
    expect(ba.sdDifferences).toBeCloseTo(expectedSd, 13);
    expect(ba.lowerLoA).toBeCloseTo(expectedLowerLoA, 13);
    expect(ba.upperLoA).toBeCloseTo(expectedUpperLoA, 13);
    expect(ba.limitsOfAgreement[0]).toBeCloseTo(expectedLowerLoA, 13);
    expect(ba.limitsOfAgreement[1]).toBeCloseTo(expectedUpperLoA, 13);
    expect(ba.loaSpan).toBeCloseTo(2 * 1.96 * expectedSd, 13);
    expect(ba.meanBiasStdErr).toBeCloseTo(expectedSd / Math.sqrt(n), 13);
    expect(ba.meanBiasCi95[0]).toBeCloseTo(
      expectedMeanBias - tCrit9 * (expectedSd / Math.sqrt(n)),
      13,
    );
    expect(ba.loaStdErr).toBeCloseTo(expectedLoaSe, 13);
    expect(ba.lowerLoACi[0]).toBeCloseTo(expectedLowerLoA - tCrit9 * expectedLoaSe, 13);
    expect(ba.upperLoACi[1]).toBeCloseTo(expectedUpperLoA + tCrit9 * expectedLoaSe, 13);
    expect(ba.withinLoACount).toBe(10);
    expect(ba.outsideLoACount).toBe(0);

    // Exact normal quantile option uses Φ⁻¹(0.975) = 1.959963984540054
    const baExactZ = computeBlandAltmanAgreement(x, y, { useExactNormalZ: true });
    expect(baExactZ.loaMultiplier).toBeCloseTo(STANDARD_NORMAL_Z_0975, 13);
    expect(baExactZ.upperLoA).toBeCloseTo(
      expectedMeanBias + STANDARD_NORMAL_Z_0975 * expectedSd,
      13,
    );

    // Reversing direction to x - y flips meanBias and negates/swaps LoA bounds
    const baRev = computeBlandAltmanAgreement(x, y, { differenceDirection: "x-minus-y" });
    expect(baRev.differenceFormula).toBe("x - y");
    expect(baRev.meanBias).toBeCloseTo(-expectedMeanBias, 13);
    expect(baRev.lowerLoA).toBeCloseTo(-expectedUpperLoA, 13);
    expect(baRev.upperLoA).toBeCloseTo(-expectedLowerLoA, 13);
  });

  it("flags Bland-Altman proportional magnitude trends and excessive random scatter beyond maxAllowableDifference", () => {
    // 1. Magnitude-dependent difference trend (Y = 1.25 * X + small noise)
    const xTrend = [10, 20, 30, 40, 50, 60, 70, 80];
    const yTrend = [12.4, 25.1, 37.3, 50.2, 62.4, 75.1, 87.6, 99.9];
    const baTrend = computeBlandAltmanAgreement(xTrend, yTrend);

    expect(baTrend.trend.slope).toBeGreaterThan(0.2);
    expect(baTrend.trend.correlationR).toBeGreaterThan(0.99);
    expect(baTrend.trend.pValue).toBeLessThan(1e-6);
    expect(baTrend.trend.hasProportionalTrend).toBe(true);

    // 2. Unbiased Deming line (slope ≈ 1, intercept ≈ 0) but huge random analytical noise exceeding ±2.5 mg/L allowable error
    const xScatter = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
    const bigNoise = [4.2, -4.5, 3.8, -3.9, 4.4, -4.1, 3.7, -4.0, 4.1, -3.7];
    const yScatter = xScatter.map((v, i) => v + bigNoise[i]!);

    const compScatter = compareAnalyticalMethods(xScatter, yScatter, {
      maxAllowableDifference: 2.5,
    });
    expect(compScatter.deming.methodsEquivalentByDeming).toBe(true);
    expect(compScatter.blandAltman.loaWithinAllowableDifference).toBe(false);
    expect(compScatter.blandAltman.loaCiWithinAllowableDifference).toBe(false);
    expect(compScatter.classification).toBe("excessive_random_scatter");
  });

  it("evaluates Student-t quantiles, Student-t p-values, normal quantiles, and incomplete beta to NIST precision", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959963984540054, 13);
    expect(normalQuantile(0.995)).toBeCloseTo(2.5758293035489004, 13);
    expect(normalQuantile(0.5)).toBe(0);

    // Reference two-tailed Student-t critical values (exact tan(0.475*pi), sqrt(722/39), and NIST quantiles)
    expect(studentTCriticalTwoTailed(0.05, 1)).toBeCloseTo(12.706204736174698, 12);
    expect(studentTCriticalTwoTailed(0.05, 2)).toBeCloseTo(Math.sqrt(722 / 39), 14);
    expect(studentTCriticalTwoTailed(0.05, 5)).toBeCloseTo(2.5705818356363146, 12);
    expect(studentTCriticalTwoTailed(0.05, 10)).toBeCloseTo(2.228138851986273, 12);

    // Exact finite integration-by-parts identity for even df = 20 (m = 10):
    // P(|T_20| >= t) = 1 - u * sum_{k=0}^{9} C(2k, k) * ((1 - u^2) / 4)^k, u = t / sqrt(20 + t^2)
    const t20 = studentTCriticalTwoTailed(0.01, 20);
    expect(t20).toBeCloseTo(2.8453397098, 10);
    const u = t20 / Math.sqrt(20 + t20 * t20);
    const oneMinusU2 = 20 / (20 + t20 * t20);
    let term = 1;
    let exactSeriesSum = 1;
    for (let k = 1; k < 10; k++) {
      term *= ((2 * k - 1) / (2 * k)) * oneMinusU2;
      exactSeriesSum += term;
    }
    const exactP20 = 1 - u * exactSeriesSum;
    expect(exactP20).toBeCloseTo(0.01, 14);

    for (const df of [1, 2, 3, 7, 18, 60, 250]) {
      for (const alpha of [0.1, 0.05, 0.01, 0.001]) {
        const tCrit = studentTCriticalTwoTailed(alpha, df);
        expect(studentTPValueTwoTailed(tCrit, df)).toBeCloseTo(alpha, 13);
      }
    }

    expect(regularizedIncompleteBeta(0.5, 3.5, 3.5)).toBeCloseTo(0.5, 14);
    expect(regularizedIncompleteBeta(0, 2, 3)).toBe(0);
    expect(regularizedIncompleteBeta(1, 2, 3)).toBe(1);
  });

  it("preserves sampleId records via unpackMethodComparisonPairs and handles negative-slope & flat-response models", () => {
    const pairs = [
      { sampleId: "QC-L1", x: 1.0, y: 18.5 },
      { sampleId: "QC-L2", x: 3.0, y: 15.5 },
      { sampleId: "QC-L3", x: 5.0, y: 12.5 },
      { sampleId: "QC-L4", x: 7.0, y: 9.5 },
      { sampleId: "QC-L5", x: 9.0, y: 6.5 },
    ];
    const { x, y, sampleIds } = unpackMethodComparisonPairs(pairs);
    const comp = compareAnalyticalMethods(x, y, { sampleIds, delta: 1.5 });

    // Exact negative-slope line Y = 20.0 - 1.5 * X
    expect(comp.deming.slope).toBeCloseTo(-1.5, 12);
    expect(comp.deming.intercept).toBeCloseTo(20.0, 12);
    expect(comp.deming.points[2]!.sampleId).toBe("QC-L3");
    expect(comp.blandAltman.points[4]!.sampleId).toBe("QC-L5");

    // Flat constant response Y = 7.25 across varying X => slope = 0, intercept = 7.25
    const yFlat = [7.25, 7.25, 7.25, 7.25, 7.25];
    const flatFit = fitDemingRegression(x, yFlat, { delta: 1.0 });
    expect(flatFit.slope).toBeCloseTo(0, 13);
    expect(flatFit.intercept).toBeCloseTo(7.25, 13);
  });

  it("validates inputs strictly and throws descriptive errors on invalid or degenerate configurations", () => {
    expect(() => fitDemingRegression([1, 2], [1, 2])).toThrow(RangeError);
    expect(() => fitDemingRegression([1, 2, 3], [1, 2])).toThrow(RangeError);
    expect(() => fitDemingRegression([1, Number.NaN, 3], [1, 2, 3])).toThrow(RangeError);
    expect(() => fitDemingRegression([1, 2, 3], [1, Number.POSITIVE_INFINITY, 3])).toThrow(
      RangeError,
    );
    expect(() => fitDemingRegression([5, 5, 5, 5], [1, 2, 3, 4])).toThrow(RangeError);
    // Leave-one-out zero-variance degeneracy in X when omitting index 2
    expect(() => fitDemingRegression([4, 4, 9], [4, 4.2, 9.1])).toThrow(RangeError);
    expect(() => fitDemingRegression([1, 2, 3], [1, 2, 3], { delta: 0 })).toThrow(
      RangeError,
    );
    expect(() => fitDemingRegression([1, 2, 3], [1, 2, 3], { delta: -1 })).toThrow(
      RangeError,
    );
    expect(() => fitDemingRegression([1, 2, 3], [1, 2, 3], { sigmaX: 0.5 })).toThrow(
      RangeError,
    );
    expect(() =>
      fitDemingRegression([1, 2, 3], [1, 2, 3], { sigmaX: 1, sigmaY: 2, delta: 2 }),
    ).toThrow(RangeError);
    expect(() =>
      computeBlandAltmanAgreement([1, 2, 3], [1, 2, 3], { alpha: 1.0 }),
    ).toThrow(RangeError);
    expect(() =>
      computeBlandAltmanAgreement([1, 2, 3], [1, 2, 3], { maxAllowableDifference: 0 }),
    ).toThrow(RangeError);
  });
});
