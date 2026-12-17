import { describe, expect, it } from "vitest";
import {
  compareCalibrationWeightings,
  evaluateCalibrationSuite,
  fDistributionCriticalValue,
  fDistributionUpperTailPValue,
  fitWeightedCalibration,
  predictInverseConcentration,
  runLackOfFitFTest,
  runMandelLinearityTest,
  studentTCriticalTwoTailed,
} from "./weightedCalibrationLackOfFit.js";

describe("weightedCalibrationLackOfFit chemometrics engine", () => {
  it("computes exact Snedecor F and Student-t critical values and upper-tail p-values matching NIST tables", () => {
    // NIST / textbook benchmarks
    const f1_5 = fDistributionCriticalValue(1, 5, 0.05);
    const f3_10 = fDistributionCriticalValue(3, 10, 0.05);
    const f4_12 = fDistributionCriticalValue(4, 12, 0.05);
    const f1_7_99 = fDistributionCriticalValue(1, 7, 0.01);

    expect(f1_5).toBeCloseTo(6.607890973703, 9);
    expect(f3_10).toBeCloseTo(3.708264819028, 9);
    expect(f4_12).toBeCloseTo(3.259166726901, 9);
    expect(f1_7_99).toBeCloseTo(12.246383350365, 8);

    // Exact inversion round-trip P(F >= F_crit) === alpha
    expect(fDistributionUpperTailPValue(f1_5, 1, 5)).toBeCloseTo(0.05, 12);
    expect(fDistributionUpperTailPValue(f3_10, 3, 10)).toBeCloseTo(0.05, 12);
    expect(fDistributionUpperTailPValue(f4_12, 4, 12)).toBeCloseTo(0.05, 12);
    expect(fDistributionUpperTailPValue(f1_7_99, 1, 7)).toBeCloseTo(0.01, 12);
    expect(fDistributionUpperTailPValue(0, 3, 10)).toBe(1);
    expect(fDistributionUpperTailPValue(Number.POSITIVE_INFINITY, 3, 10)).toBe(0);

    // Exact Student-t quantiles and F(1, df) = t^2 identity
    expect(studentTCriticalTwoTailed(1, 0.05)).toBeCloseTo(12.706204736175, 10);
    expect(studentTCriticalTwoTailed(2, 0.05)).toBeCloseTo(Math.sqrt(722 / 39), 11);
    expect(studentTCriticalTwoTailed(5, 0.05)).toBeCloseTo(Math.sqrt(f1_5), 11);
    expect(studentTCriticalTwoTailed(10, 0.05)).toBeCloseTo(2.228138851986, 10);
  });

  it("selects 1/x^2 weighting by minimum sum(|%RE|) on wide-range heteroscedastic LC-MS/MS bioanalytical data and enforces FDA/EMA limits", () => {
    // 1000-fold dynamic range (LLOQ = 0.5 ng/mL .. ULOQ = 500 ng/mL) with proportional ~4-6% CV error
    // True response: y = 0.10 + 2.50 * x; proportional drift at upper standards pulls "1" and "1/x" away from LLOQ
    const concentrations = [0.5, 1, 5, 10, 50, 100, 250, 500];
    const relNoise = [-0.015, 0.02, -0.01, 0.015, -0.025, 0.035, 0.055, 0.065];
    const points = concentrations.map((c, idx) => ({
      concentration: c,
      response: 0.1 + 2.5 * c * (1 + relNoise[idx]!),
    }));

    const comparison = compareCalibrationWeightings(points);

    expect(comparison.lloq).toBe(0.5);
    expect(comparison.uloq).toBe(500);
    expect(comparison.recommendedWeighting).toBe("1/x^2");
    expect(comparison.rankings[0]!.weighting).toBe("1/x^2");
    expect(comparison.rankings[2]!.weighting).toBe("1");

    const olsModel = comparison.modelsByWeighting["1"];
    const invXModel = comparison.modelsByWeighting["1/x"];
    const invX2Model = comparison.modelsByWeighting["1/x^2"];

    // Unweighted OLS lets high-concentration proportional residuals shift the intercept drastically,
    // causing >100% relative error at LLOQ (0.5 ng/mL), failing FDA/EMA <= 20%!
    expect(olsModel.maxAbsPercentReAtLloq).toBeGreaterThan(100);
    expect(olsModel.lloqPasses).toBe(false);
    expect(olsModel.allPointsPassFdaEma).toBe(false);
    expect(olsModel.passesIchM10SeventyFivePercentRule).toBe(false);

    // 1/x^2 weighting achieves strictly lower sum(|%RE|) than both 1/x and 1 and keeps all standards within FDA/EMA limits
    expect(invX2Model.sumAbsPercentRe).toBeLessThan(invXModel.sumAbsPercentRe);
    expect(invX2Model.sumAbsPercentRe).toBeLessThan(olsModel.sumAbsPercentRe / 10);
    expect(invX2Model.maxAbsPercentReAtLloq).toBeLessThanOrEqual(20);
    expect(invX2Model.maxAbsPercentReElsewhere).toBeLessThanOrEqual(15);
    expect(invX2Model.lloqPasses).toBe(true);
    expect(invX2Model.uloqPasses).toBe(true);
    expect(invX2Model.allPointsPassFdaEma).toBe(true);
    expect(invX2Model.passesIchM10SeventyFivePercentRule).toBe(true);
  });

  it("distinguishes FDA/EMA <=20% at LLOQ vs <=15% elsewhere, ICH M10 75% rule, and parsimony tie-breaking", () => {
    // 1. Noiseless linear curve: all three weightings achieve sum(|%RE|) = 0 -> parsimony prefers "1" > "1/x" > "1/x^2"
    const exactPoints = [1, 2, 5, 10, 20, 50, 100, 200].map((x) => ({
      x,
      y: 1.5 + 4.0 * x,
    }));
    const exactComp = compareCalibrationWeightings(exactPoints);
    expect(exactComp.recommendedWeighting).toBe("1");
    expect(exactComp.rankings.map((r) => r.weighting)).toEqual(["1", "1/x", "1/x^2"]);
    expect(exactComp.recommendedModel.sumAbsPercentRe).toBeCloseTo(0, 11);

    // 2. Construct an 8-level curve anchored by upper levels (unweighted "1") where LLOQ has ~+19% |%RE| (<= 20%, PASSES),
    // one non-LLOQ point (x = 2) has ~-17% %RE (|%RE| > 15%, FAILS), and all other points including ULOQ pass (<= 15%):
    // 7 of 8 points (87.5% >= 75%) pass including LLOQ & ULOQ -> allPointsPassFdaEma = false, passesIchM10SeventyFivePercentRule = true!
    const customPoints = [
      { concentration: 1, response: 1.0 + 10 * 1 * 1.15 }, // ~+18.5% at LLOQ (15% < |%RE| <= 20% -> passes!)
      { concentration: 2, response: 1.0 + 10 * 2 * 0.82 }, // ~-17% at non-LLOQ (|%RE| > 15% -> fails!)
      { concentration: 5, response: 1.0 + 10 * 5 * 1.0 },
      { concentration: 10, response: 1.0 + 10 * 10 * 1.0 },
      { concentration: 20, response: 1.0 + 10 * 20 * 1.0 },
      { concentration: 50, response: 1.0 + 10 * 50 * 1.0 },
      { concentration: 100, response: 1.0 + 10 * 100 * 1.0 },
      { concentration: 200, response: 1.0 + 10 * 200 * 1.0 },
    ];
    const auditedModel = fitWeightedCalibration(customPoints, { weighting: "1" });

    const lloqEval = auditedModel.evaluatedPoints[0]!;
    const midFailEval = auditedModel.evaluatedPoints[1]!;

    expect(lloqEval.isLloq).toBe(true);
    expect(lloqEval.maxAllowedAbsPercentRe).toBe(20);
    expect(lloqEval.absPercentRelativeError!).toBeGreaterThan(15);
    expect(lloqEval.absPercentRelativeError!).toBeLessThan(20);
    expect(lloqEval.passesFdaEmaCriterion).toBe(true);

    expect(midFailEval.isLloq).toBe(false);
    expect(midFailEval.maxAllowedAbsPercentRe).toBe(15);
    expect(midFailEval.absPercentRelativeError!).toBeGreaterThan(15);
    expect(midFailEval.passesFdaEmaCriterion).toBe(false);

    expect(auditedModel.passingPointCount).toBe(7);
    expect(auditedModel.passingFraction).toBeCloseTo(7 / 8, 12);
    expect(auditedModel.lloqPasses).toBe(true);
    expect(auditedModel.uloqPasses).toBe(true);
    expect(auditedModel.allPointsPassFdaEma).toBe(false);
    expect(auditedModel.passesIchM10SeventyFivePercentRule).toBe(true);
  });

  it("partitions replicate Pure-Error vs Lack-of-Fit sums of squares (SS_Res = SS_LOF + SS_PE) and retains linear model when adequate", () => {
    // 5 levels in triplicate (n = 15, m = 5 -> df_LOF = 3, df_PE = 10, df_Res = 13)
    const levels = [
      { c: 10, ys: [21.8, 22.1, 22.4] },
      { c: 20, ys: [41.7, 42.2, 42.0] },
      { c: 30, ys: [61.9, 62.5, 61.8] },
      { c: 40, ys: [82.3, 81.6, 82.1] },
      { c: 50, ys: [101.8, 102.4, 102.0] },
    ];
    const points = levels.flatMap((lvl) =>
      lvl.ys.map((response) => ({ concentration: lvl.c, response })),
    );

    const lofOls = runLackOfFitFTest(points, { weighting: "1" });
    const olsFit = fitWeightedCalibration(points, { weighting: "1" });

    expect(lofOls.totalObservations).toBe(15);
    expect(lofOls.distinctLevelCount).toBe(5);
    expect(lofOls.dfLackOfFit).toBe(3);
    expect(lofOls.dfPureError).toBe(10);
    expect(lofOls.dfResidual).toBe(13);

    // Exact orthogonal ANOVA decomposition SS_LOF + SS_PE === SS_Res
    expect(lofOls.ssLackOfFit + lofOls.ssPureError).toBeCloseTo(olsFit.weightedRss, 10);
    expect(lofOls.ssResidual).toBeCloseTo(olsFit.weightedRss, 10);
    expect(lofOls.fStatistic).toBeLessThan(1.0);
    expect(lofOls.pValue).toBeGreaterThan(0.5);
    expect(lofOls.hasSignificantLackOfFit).toBe(false);
    expect(lofOls.isLinearModelAdequate).toBe(true);

    // Verify orthogonal decomposition also holds identically under 1/x^2 weighting
    const lofWls = runLackOfFitFTest(points, { weighting: "1/x^2" });
    const wlsFit = fitWeightedCalibration(points, { weighting: "1/x^2" });
    expect(lofWls.ssLackOfFit + lofWls.ssPureError).toBeCloseTo(wlsFit.weightedRss, 12);
    expect(lofWls.isLinearModelAdequate).toBe(true);
  });

  it("detects statistically significant Lack-of-Fit via replicate pure-error ANOVA when detector saturation curves the response", () => {
    // 6 levels in triplicate (n = 18, m = 6 -> df_LOF = 4, df_PE = 12)
    // Quadratic detector roll-off: y = 2.0 + 12*x - 0.09*x^2 with tight +/-0.35 injection repeatability
    const offsets = [-0.35, 0.05, 0.3];
    const points = [5, 15, 25, 35, 45, 55].flatMap((c) =>
      offsets.map((eps) => ({
        concentration: c,
        response: 2.0 + 12.0 * c - 0.09 * c * c + eps,
      })),
    );

    const lof = runLackOfFitFTest(points);

    expect(lof.dfLackOfFit).toBe(4);
    expect(lof.dfPureError).toBe(12);
    expect(lof.fCritical).toBeCloseTo(3.259166726901, 8);
    expect(lof.msLackOfFit).toBeGreaterThan(500 * lof.msPureError);
    expect(lof.fStatistic).toBeGreaterThan(500);
    expect(lof.pValue).toBeLessThan(1e-10);
    expect(lof.hasSignificantLackOfFit).toBe(true);
    expect(lof.isLinearModelAdequate).toBe(false);
  });

  it("evaluates ISO 8466-1 Mandel quadratic curvature test accurately and resists extreme Vandermonde shift ill-conditioning", () => {
    // 1. Linear calibration curve with minor experimental noise -> Mandel accepts linearity
    const linearPts = [
      { x: 1, y: 5.04 },
      { x: 2, y: 9.95 },
      { x: 3, y: 15.06 },
      { x: 4, y: 19.94 },
      { x: 5, y: 25.05 },
      { x: 6, y: 29.96 },
      { x: 7, y: 35.03 },
    ];
    const mandelLinear = runMandelLinearityTest(linearPts);
    expect(mandelLinear.dfLinear).toBe(5);
    expect(mandelLinear.dfQuadratic).toBe(4);
    expect(mandelLinear.deltaRss).toBeCloseTo(
      mandelLinear.rssLinear - mandelLinear.rssQuadratic,
      11,
    );
    expect(mandelLinear.fStatistic).toBeCloseTo(
      mandelLinear.quadraticCoefficients.c2TStatistic ** 2,
      10,
    );
    expect(mandelLinear.isLinear).toBe(true);
    expect(mandelLinear.hasSignificantCurvature).toBe(false);

    // 2. Curved calibration y = 1.25 + 8.0*x - 0.35*x^2 + tiny noise -> Mandel rejects linearity and recovers (c0, c1, c2)
    const jitter = [0.02, -0.03, 0.01, 0.02, -0.02, 0.03, -0.01];
    const curvedPts = [1, 2, 3, 4, 5, 6, 7].map((x, idx) => ({
      x,
      y: 1.25 + 8.0 * x - 0.35 * x * x + jitter[idx]!,
    }));
    const mandelCurved = runMandelLinearityTest(curvedPts);
    expect(mandelCurved.hasSignificantCurvature).toBe(true);
    expect(mandelCurved.isLinear).toBe(false);
    expect(mandelCurved.pValue).toBeLessThan(1e-6);
    expect(mandelCurved.quadraticCoefficients.c0).toBeCloseTo(1.25, 1);
    expect(mandelCurved.quadraticCoefficients.c1).toBeCloseTo(8.0, 1);
    expect(mandelCurved.quadraticCoefficients.c2).toBeCloseTo(-0.35, 2);

    // 3. Extreme shifted abscissa x_shifted = x + 1_000_000 (where naive Vandermonde [1, x, x^2] has cond > 10^24!):
    // Centered w-orthogonal polynomial solver yields the exact same F-statistic, p-value, RSS_2, and curvature c2!
    const shiftedPts = curvedPts.map((pt) => ({ x: pt.x + 1_000_000, y: pt.y }));
    const mandelShifted = runMandelLinearityTest(shiftedPts);
    expect(mandelShifted.quadraticCoefficients.c2).toBeCloseTo(
      mandelCurved.quadraticCoefficients.c2,
      9,
    );
    expect(mandelShifted.rssQuadratic).toBeCloseTo(mandelCurved.rssQuadratic, 8);
    expect(mandelShifted.fStatistic).toBeCloseTo(mandelCurved.fStatistic, 3);
    expect(mandelShifted.pValue).toBeCloseTo(mandelCurved.pValue, 12);
  });

  it("computes exact ISO 8466-1 / Miller & Miller and Fieller 95% confidence intervals for inverse prediction", () => {
    // Classic Miller & Miller analytical calibration benchmark (6 standards)
    const standards = [
      { concentration: 0, response: 2.1 },
      { concentration: 2, response: 5.0 },
      { concentration: 4, response: 9.0 },
      { concentration: 6, response: 12.6 },
      { concentration: 8, response: 17.3 },
      { concentration: 10, response: 21.0 },
    ];
    const model = fitWeightedCalibration(standards, { weighting: "1" });

    // Independent manual derivation for y0 = 13.5 (single determination k = 1)
    const n = standards.length;
    const meanX = 5.0;
    const meanY = standards.reduce((acc, p) => acc + p.response, 0) / n;
    const sxx = standards.reduce((acc, p) => acc + (p.concentration - meanX) ** 2, 0); // 70
    const sxy = standards.reduce(
      (acc, p) => acc + (p.concentration - meanX) * (p.response - meanY),
      0,
    );
    const b1 = sxy / sxx;
    const b0 = meanY - b1 * meanX;
    const rss = standards.reduce(
      (acc, p) => acc + (p.response - (b0 + b1 * p.concentration)) ** 2,
      0,
    );
    const syx = Math.sqrt(rss / (n - 2));
    const tCrit4 = studentTCriticalTwoTailed(4, 0.05);

    const y0 = 13.5;
    const expectedXHat = (y0 - b0) / b1;
    const expectedSx0 = (syx / Math.abs(b1)) * Math.sqrt(1 + 1 / n + (y0 - meanY) ** 2 / (b1 * b1 * sxx));

    const predSingle = predictInverseConcentration(model, y0);
    expect(predSingle.predictedConcentration).toBeCloseTo(expectedXHat, 12);
    expect(predSingle.standardError!).toBeCloseTo(expectedSx0, 12);
    expect(predSingle.ci95![0]).toBeCloseTo(expectedXHat - tCrit4 * expectedSx0, 11);
    expect(predSingle.ci95![1]).toBeCloseTo(expectedXHat + tCrit4 * expectedSx0, 11);
    expect(predSingle.isWithinCalibrationRange).toBe(true);

    // Triplicate unknown measurement [13.4, 13.5, 13.6] (mean = 13.5, k = 3) matches scalar + replicateCount: 3
    // and shrinks prediction standard error
    const predTriplicateArr = predictInverseConcentration(model, [13.4, 13.5, 13.6]);
    const predTriplicateScalar = predictInverseConcentration(model, 13.5, { replicateCount: 3 });
    expect(predTriplicateArr.predictedConcentration).toBeCloseTo(expectedXHat, 12);
    expect(predTriplicateArr.standardError!).toBeCloseTo(predTriplicateScalar.standardError!, 12);
    expect(predTriplicateArr.standardError!).toBeLessThan(predSingle.standardError!);

    // Verify exact pivotal quadratic equation at both endpoints of Fieller's 95% confidence interval!
    const [fiellerLow, fiellerHigh] = predSingle.fiellerCi95!;
    for (const xBound of [fiellerLow, fiellerHigh]) {
      const lhs = (y0 - (b0 + b1 * xBound)) ** 2;
      const rhs =
        tCrit4 * tCrit4 * syx * syx * (1 + 1 / n + (xBound - meanX) ** 2 / sxx);
      expect(lhs).toBeCloseTo(rhs, 10);
    }

    // Verify leverage property: SE is minimized strictly at y_0 = meanY (x_hat = meanX)
    const predAtCentroid = predictInverseConcentration(model, meanY);
    const predNearEdge = predictInverseConcentration(model, 20.5);
    expect(predAtCentroid.standardError!).toBeLessThan(predNearEdge.standardError!);
  });

  it("scales heteroscedastic 1/x^2 inverse prediction uncertainty physically and runs evaluateCalibrationSuite end-to-end", () => {
    // Replicated heteroscedastic bioanalytical standards (5 levels x 3 replicates = 15 points)
    // Realistic asymmetric replicate proportional factors (~3-4% CV) so 1/x^2 strictly minimizes sum(|%RE|)
    const levelFactors: ReadonlyArray<{ readonly c: number; readonly fs: readonly [number, number, number] }> = [
      { c: 1, fs: [0.97, 1.005, 1.02] },
      { c: 5, fs: [0.98, 0.995, 1.03] },
      { c: 25, fs: [0.965, 1.00, 1.02] },
      { c: 100, fs: [0.99, 1.025, 1.045] },
      { c: 500, fs: [1.01, 1.04, 1.065] },
    ];
    const points = levelFactors.flatMap((lvl) =>
      lvl.fs.map((f) => ({
        concentration: lvl.c,
        response: 0.05 + 3.0 * lvl.c * f,
      })),
    );

    const suite = evaluateCalibrationSuite(points, {
      unknownResponses: [3.05, [75.1, 74.9, 75.15]], // ~1 ng/mL (single) and ~25 ng/mL (triplicate)
    });

    expect(suite.selectedWeighting).toBe("1/x^2");
    expect(suite.mandelTest).toBeDefined();
    expect(suite.mandelTest!.isLinear).toBe(true);
    expect(suite.lackOfFitTest).toBeDefined();
    expect(suite.lackOfFitTest!.isLinearModelAdequate).toBe(true);
    expect(suite.unknownPredictions).toHaveLength(2);

    const lowPredWls = suite.unknownPredictions[0]!;
    const olsModel = suite.weightingComparison.modelsByWeighting["1"];
    const lowPredOls = predictInverseConcentration(olsModel, 3.05);

    // Under 1/x^2, w_0 = 1 / x_hat^2 reflects true low-end precision (~3% RSD -> narrow CI around ~1.0 ng/mL),
    // whereas unweighted OLS produces an absurdly wide +/-12 ng/mL interval (>100x wider) at 1 ng/mL!
    expect(lowPredWls.predictedConcentration).toBeCloseTo(1.0, 1);
    expect(lowPredWls.observationWeight).toBeCloseTo(
      1 / (lowPredWls.predictedConcentration ** 2),
      10,
    );
    expect(lowPredWls.halfWidth95!).toBeLessThan(0.1);
    expect(lowPredOls.halfWidth95!).toBeGreaterThan(10);
    expect(lowPredOls.halfWidth95!).toBeGreaterThan(100 * lowPredWls.halfWidth95!);
  });

  it("enforces strict validation on degenerate or out-of-domain calibration inputs", () => {
    expect(() => fitWeightedCalibration([{ concentration: 1, response: 2 }])).toThrow(RangeError);
    expect(() =>
      fitWeightedCalibration([
        { concentration: 5, response: 10 },
        { concentration: 5, response: 12 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitWeightedCalibration([
        { concentration: 1, response: 10 },
        { concentration: 5, response: 10 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitWeightedCalibration(
        [
          { concentration: 0, response: 0.1 },
          { concentration: 10, response: 10.1 },
        ],
        { weighting: "1/x" },
      ),
    ).toThrow(RangeError);
    expect(() =>
      compareCalibrationWeightings([
        { concentration: 0, response: 0.1 },
        { concentration: 10, response: 10.1 },
      ]),
    ).toThrow(RangeError);

    // LOF without replicates (n === m) or fewer than 3 levels
    expect(() =>
      runLackOfFitFTest([
        { concentration: 1, response: 2 },
        { concentration: 2, response: 4 },
        { concentration: 3, response: 6 },
        { concentration: 4, response: 8 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      runLackOfFitFTest([
        { concentration: 1, response: 2.0 },
        { concentration: 1, response: 2.1 },
        { concentration: 2, response: 4.0 },
        { concentration: 2, response: 4.1 },
      ]),
    ).toThrow(RangeError);

    // Mandel with n < 4
    expect(() =>
      runMandelLinearityTest([
        { concentration: 1, response: 2 },
        { concentration: 2, response: 4 },
        { concentration: 3, response: 6 },
      ]),
    ).toThrow(RangeError);

    // Inverse prediction below intercept (x_hat <= 0) under 1/x^2 without explicit unknownWeight
    const wlsModel = fitWeightedCalibration(
      [
        { concentration: 1, response: 5 },
        { concentration: 10, response: 32 },
        { concentration: 100, response: 302 },
      ],
      { weighting: "1/x^2" },
    );
    expect(() => predictInverseConcentration(wlsModel, 0.1)).toThrow(RangeError);
  });
});
