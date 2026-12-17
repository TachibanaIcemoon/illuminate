import { describe, expect, it } from "vitest";
import {
  boxCoxForwardPoint,
  boxCoxProfileLogLikelihood,
  compareYieldVarianceStabilizers,
  fitBoxCoxYieldTransform,
  fitSmithsonVerkuilenLogit,
  inverseBoxCoxTransform,
  inverseSmithsonVerkuilenLogit,
  smithsonVerkuilenLogitPoint,
  smithsonVerkuilenSqueeze,
} from "./logitBoxCoxYieldTransform.js";

describe("logitBoxCoxYieldTransform", () => {
  it("1. handles 0% and 100% yield boundaries via Smithson-Verkuilen squeeze with exact antisymmetry and round-trip", () => {
    const yields = [0, 12.5, 50, 87.5, 100];
    const n = yields.length; // 5
    const fit = fitSmithsonVerkuilenLogit(yields);

    expect(fit.n).toBe(5);
    expect(fit.boundaryCountLower).toBe(1);
    expect(fit.boundaryCountUpper).toBe(1);

    // Exact Smithson-Verkuilen squeeze: p* = (p * (5 - 1) + 0.5) / 5
    expect(fit.squeezedProportions[0]).toBeCloseTo(0.1, 14);
    expect(fit.squeezedProportions[1]).toBeCloseTo(0.2, 14);
    expect(fit.squeezedProportions[2]).toBeCloseTo(0.5, 14);
    expect(fit.squeezedProportions[3]).toBeCloseTo(0.8, 14);
    expect(fit.squeezedProportions[4]).toBeCloseTo(0.9, 14);

    // Exact logits & antisymmetry around 50%
    expect(fit.transformedValues[0]).toBeCloseTo(-Math.log(9), 14);
    expect(fit.transformedValues[1]).toBeCloseTo(-Math.log(4), 14);
    expect(fit.transformedValues[2]).toBeCloseTo(0, 14);
    expect(fit.transformedValues[3]).toBeCloseTo(Math.log(4), 14);
    expect(fit.transformedValues[4]).toBeCloseTo(Math.log(9), 14);
    expect(fit.meanTransformed).toBeCloseTo(0, 14);

    // Exact algebraic round-trip even at 0% and 100% boundaries when varianceZ = 0
    for (let i = 0; i < n; i++) {
      const z = smithsonVerkuilenLogitPoint(yields[i]!, n);
      const inv = inverseSmithsonVerkuilenLogit(z, { n, varianceZ: 0 });
      expect(inv.naiveMedian).toBeCloseTo(yields[i]!, 12);
      expect(inv.taylorSecondOrderUnbiased).toBeCloseTo(yields[i]!, 12);
    }
  });

  it("2. corrects Jensen curvature bias in high- and low-yield logit back-transformation via 2nd-order Taylor & Duan smearing", () => {
    // For n = 25, boundary logits are +-ln(49) ~= +-3.892, so mu +- 1.2 stays strictly inside (0, 100)%
    const offsets = [
      -1.2, -1.0, -0.85, -0.7, -0.58, -0.47, -0.37, -0.28, -0.2, -0.13, -0.06, -0.02,
      0,
      0.02, 0.06, 0.13, 0.2, 0.28, 0.37, 0.47, 0.58, 0.7, 0.85, 1.0, 1.2,
    ];
    const n = offsets.length; // 25

    // High-yield concave regime (mu_z = +2.0 -> ~89% yield)
    const muHigh = 2.0;
    const highYields = offsets.map(
      (e) => inverseSmithsonVerkuilenLogit(muHigh + e, { n, varianceZ: 0, clampToBounds: false }).naiveMedian,
    );
    const trueMeanHigh = highYields.reduce((a, b) => a + b, 0) / n;
    const fitHigh = fitSmithsonVerkuilenLogit(highYields, { clampToBounds: false });

    // Concave inverse sigmoid causes naive plug-in to overestimate E[Y]
    expect(fitHigh.backTransformedMean.naiveMedian).toBeGreaterThan(trueMeanHigh + 1.0);
    expect(fitHigh.backTransformedMean.taylorCorrectionTerm).toBeLessThan(0);
    expect(
      Math.abs(fitHigh.backTransformedMean.taylorSecondOrderUnbiased - trueMeanHigh),
    ).toBeLessThan(
      0.2 * Math.abs(fitHigh.backTransformedMean.naiveMedian - trueMeanHigh),
    );
    expect(fitHigh.backTransformedMean.duanSmearingUnbiased).toBeCloseTo(trueMeanHigh, 11);

    // Low-yield convex regime (mu_z = -2.0 -> ~11% yield)
    const muLow = -2.0;
    const lowYields = offsets.map(
      (e) => inverseSmithsonVerkuilenLogit(muLow + e, { n, varianceZ: 0, clampToBounds: false }).naiveMedian,
    );
    const trueMeanLow = lowYields.reduce((a, b) => a + b, 0) / n;
    const fitLow = fitSmithsonVerkuilenLogit(lowYields, { clampToBounds: false });

    expect(fitLow.backTransformedMean.naiveMedian).toBeLessThan(trueMeanLow - 1.0);
    expect(fitLow.backTransformedMean.taylorCorrectionTerm).toBeGreaterThan(0);
    expect(fitLow.backTransformedMean.duanSmearingUnbiased).toBeCloseTo(trueMeanLow, 11);
  });

  it("3. recovers optimal Box-Cox lambda ~= 0 on right-skewed lognormal reaction yields", () => {
    // Symmetric normal-like quantiles mapped via exp(2.4 + 0.55 * q) into (3%, 48%)
    const symmetricQuantiles = [
      -1.95, -1.55, -1.28, -1.04, -0.84, -0.67, -0.52, -0.38, -0.25, -0.12,
      0,
      0.12, 0.25, 0.38, 0.52, 0.67, 0.84, 1.04, 1.28, 1.55, 1.95,
    ];
    const yields = symmetricQuantiles.map((q) => Math.exp(2.4 + 0.55 * q));

    const fit = fitBoxCoxYieldTransform(yields);

    expect(fit.appliedShift).toBe(0);
    expect(fit.autoShiftedForBoundary).toBe(false);
    expect(Math.abs(fit.optimalLambda)).toBeLessThan(0.05);
    expect(fit.lambdaConfidenceInterval[0]).toBeLessThan(0);
    expect(fit.lambdaConfidenceInterval[1]).toBeGreaterThan(0);
    expect(fit.suggestedCanonicalLambda.lambda).toBe(0);
    expect(fit.suggestedCanonicalLambda.withinConfidenceInterval).toBe(true);

    // Raw right skewness is eliminated after optimal Box-Cox transform
    expect(fit.normalityAudit.raw.skewness).toBeGreaterThan(0.9);
    expect(Math.abs(fit.normalityAudit.transformed.skewness)).toBeLessThan(0.02);
  });

  it("4. recovers Box-Cox lambda ~= 0.5 on square-root variance-stabilized yields and satisfies exact quadratic Taylor identity", () => {
    // Construct Y_i = (1 + 0.5 * Z_i)^2 centered at Z = 12 (Y ~= 49%) with symmetric Gaussian quantiles
    const quantiles = [
      -1.95, -1.55, -1.28, -1.04, -0.84, -0.67, -0.52, -0.38, -0.25, -0.12,
      0,
      0.12, 0.25, 0.38, 0.52, 0.67, 0.84, 1.04, 1.28, 1.55, 1.95,
    ];
    const yields = quantiles.map((q) => {
      const z = 12 + 1.15 * q;
      return Math.pow(1 + 0.5 * z, 2); // within ~[34.5, 65.9]%
    });
    const arithmeticMean = yields.reduce((a, b) => a + b, 0) / yields.length;

    const mleFit = fitBoxCoxYieldTransform(yields);
    expect(Math.abs(mleFit.optimalLambda - 0.5)).toBeLessThan(0.05);
    expect(mleFit.lambdaConfidenceInterval[0]).toBeLessThanOrEqual(0.5);
    expect(mleFit.lambdaConfidenceInterval[1]).toBeGreaterThanOrEqual(0.5);

    // At exact lambda = 0.5 with ML variance sigma^2_ML, w(z) = (1 + 0.5*z)^2 has w'''(z) = 0,
    // so 2nd-order Taylor smearing equals Duan smearing and arithmetic mean identically!
    const exactSqrtFit = fitBoxCoxYieldTransform(yields, {
      fixedLambda: 0.5,
      varianceEstimator: "mle",
    });
    const expectedBias = 0.25 * exactSqrtFit.mlVarianceTransformed;

    expect(exactSqrtFit.backTransformedMean.taylorCorrectionTerm).toBeCloseTo(expectedBias, 12);
    expect(exactSqrtFit.backTransformedMean.naiveMedian).toBeCloseTo(
      arithmeticMean - expectedBias,
      12,
    );
    expect(exactSqrtFit.backTransformedMean.taylorSecondOrderUnbiased).toBeCloseTo(
      arithmeticMean,
      12,
    );
    expect(exactSqrtFit.backTransformedMean.duanSmearingUnbiased).toBeCloseTo(
      arithmeticMean,
      12,
    );
  });

  it("5. maintains C^infinity numerical continuity across the lambda = 0 Box-Cox singularity", () => {
    const w = 37.5;
    const h = 1e-10;
    const fNeg = boxCoxForwardPoint(w, -h);
    const fZero = boxCoxForwardPoint(w, 0);
    const fPos = boxCoxForwardPoint(w, h);

    expect(fZero).toBeCloseTo(Math.log(w), 15);
    expect(fNeg).toBeCloseTo(fZero, 8);
    expect(fPos).toBeCloseTo(fZero, 8);
    // Exact analytical derivative dz/dlambda at lambda = 0 is 0.5 * (ln w)^2
    const hDiff = 1e-6;
    expect(
      (boxCoxForwardPoint(w, hDiff) - boxCoxForwardPoint(w, -hDiff)) / (2 * hDiff),
    ).toBeCloseTo(0.5 * Math.pow(Math.log(w), 2), 10);

    // Inverse & Taylor back-transform continuity across lambda = 0
    const z = 3.4;
    const varianceZ = 0.18;
    const invNeg = inverseBoxCoxTransform(z, { lambda: -1e-10, varianceZ, clampToBounds: false });
    const invZero = inverseBoxCoxTransform(z, { lambda: 0, varianceZ, clampToBounds: false });
    const invPos = inverseBoxCoxTransform(z, { lambda: 1e-10, varianceZ, clampToBounds: false });

    expect(invZero.naiveMedian).toBeCloseTo(Math.exp(z), 12);
    expect(invZero.taylorSecondOrderUnbiased).toBeCloseTo(
      Math.exp(z) * (1 + 0.5 * varianceZ),
      12,
    );
    expect(invNeg.taylorSecondOrderUnbiased).toBeCloseTo(invZero.taylorSecondOrderUnbiased, 7);
    expect(invPos.taylorSecondOrderUnbiased).toBeCloseTo(invZero.taylorSecondOrderUnbiased, 7);
  });

  it("6. applies automatic boundary-safe positivity shift when 0% failed-reaction yields are present in Box-Cox", () => {
    const yieldsWithZeros = [0, 0, 3.5, 8.2, 16.4, 29.0, 47.5, 71.0];
    const fit = fitBoxCoxYieldTransform(yieldsWithZeros);

    // Default auto-shift for [0, 100]% with min = 0 and n = 8 is 100 / (2 * 8) = 6.25
    expect(fit.autoShiftedForBoundary).toBe(true);
    expect(fit.appliedShift).toBeCloseTo(6.25, 14);
    expect(fit.optimalLambda).toBeGreaterThanOrEqual(-2);
    expect(fit.optimalLambda).toBeLessThanOrEqual(2);
    expect(fit.transformedValues.every((v) => Number.isFinite(v))).toBe(true);
    expect(fit.backTransformedMean.taylorSecondOrderUnbiased).toBeGreaterThanOrEqual(0);
    expect(fit.backTransformedMean.taylorSecondOrderUnbiased).toBeLessThanOrEqual(100);
  });

  it("7. optimizes regression residual Box-Cox profile log-likelihood with designMatrix and handles collinear columns via pivoted QR", () => {
    // 2-factor DoE grid (4 x 4 = 16 runs) where ln(Y) = 2.9 + 0.5*x1 + 0.35*x2 + eps
    // Orthogonal symmetric zero-sum noise across the 4x4 factorial grid
    const levels = [-1.5, -0.5, 0.5, 1.5];
    const eps = [
      -0.10, 0.12, -0.12, 0.10,
      0.14, -0.08, 0.08, -0.14,
      -0.14, 0.08, -0.08, 0.14,
      0.10, -0.12, 0.12, -0.10,
    ];
    const designMatrix: number[][] = [];
    const yields: number[] = [];
    let idx = 0;
    for (const x1 of levels) {
      for (const x2 of levels) {
        designMatrix.push([x1, x2]);
        yields.push(Math.exp(2.9 + 0.5 * x1 + 0.35 * x2 + eps[idx]!));
        idx++;
      }
    }

    const regFit = fitBoxCoxYieldTransform(yields, { designMatrix });
    expect(regFit.degreesOfFreedom).toBe(16 - 3);
    expect(Math.abs(regFit.optimalLambda)).toBeLessThan(0.05);

    // Passing duplicate explicit intercept + collinear column x1 + x2 should preserve exact rank 3 & df = 13
    const collinearMatrix = designMatrix.map(([x1, x2]) => [1, x1!, x2!, x1! + x2!]);
    const collinearFit = fitBoxCoxYieldTransform(yields, {
      designMatrix: collinearMatrix,
      addIntercept: true,
    });
    expect(collinearFit.degreesOfFreedom).toBe(13);
    expect(collinearFit.optimalLambda).toBeCloseTo(regFit.optimalLambda, 9);
    expect(collinearFit.maxProfileLogLikelihood).toBeCloseTo(regFit.maxProfileLogLikelihood, 11);
  });

  it("8. satisfies exact Wilks chi-square profile likelihood-ratio confidence interval roots", () => {
    const yields = [6.2, 8.5, 11.4, 14.9, 18.2, 22.7, 28.4, 35.1, 43.8, 54.6, 67.9, 83.5];
    const fit = fitBoxCoxYieldTransform(yields, { confidenceLevel: 0.95 });

    // 0.5 * chi^2_{1, 0.95} = 0.5 * 1.95996398454^2 = 1.920729410347
    expect(fit.maxProfileLogLikelihood - fit.ciCutoffLogLikelihood).toBeCloseTo(1.92072941, 6);
    expect(fit.ciLowerClamped).toBe(false);
    expect(fit.ciUpperClamped).toBe(false);

    const llAtLower = boxCoxProfileLogLikelihood(yields, fit.lambdaConfidenceInterval[0]);
    const llAtUpper = boxCoxProfileLogLikelihood(yields, fit.lambdaConfidenceInterval[1]);
    expect(llAtLower).toBeCloseTo(fit.ciCutoffLogLikelihood, 7);
    expect(llAtUpper).toBeCloseTo(fit.ciCutoffLogLikelihood, 7);
  });

  it("9. selects appropriate variance stabilizer in compareYieldVarianceStabilizers and enforces domain validation", () => {
    // Case A: Already symmetric Gaussian around 50% -> recommends "none"
    const symmetricMid = [44, 46, 47.5, 48.8, 49.6, 50.0, 50.4, 51.2, 52.5, 54, 56];
    const compNone = compareYieldVarianceStabilizers(symmetricMid);
    expect(compNone.recommendedTransform).toBe("none");

    // Case B: Double-bounded screening spanning 0% and 100% walls -> recommends "smithson-verkuilen-logit"
    const dualWall = [0, 1.5, 8, 22, 50, 78, 92, 98.5, 100];
    const compLogit = compareYieldVarianceStabilizers(dualWall);
    expect(compLogit.recommendedTransform).toBe("smithson-verkuilen-logit");

    // Case C: Positive right-skewed low-to-moderate yields -> recommends "box-cox"
    const rightSkewed = [1.8, 2.4, 3.1, 4.0, 5.2, 6.8, 9.0, 12.1, 16.5, 23.0, 33.5, 51.0];
    const compBoxCox = compareYieldVarianceStabilizers(rightSkewed);
    expect(compBoxCox.recommendedTransform).toBe("box-cox");

    // Proportion [0, 1] scale & domain error guards
    expect(smithsonVerkuilenSqueeze(0, 10)).toBeCloseTo(0.05, 14);
    const propFit = fitSmithsonVerkuilenLogit([0, 0.25, 0.5, 0.75, 1], { scale: "proportion" });
    expect(propFit.backTransformedMean.naiveMedian).toBeCloseTo(0.5, 12);

    expect(() => fitSmithsonVerkuilenLogit([-0.5, 50, 80])).toThrow(RangeError);
    expect(() => fitSmithsonVerkuilenLogit([10, 102])).toThrow(RangeError);
    expect(() => fitBoxCoxYieldTransform([42])).toThrow(RangeError);
  });
});
