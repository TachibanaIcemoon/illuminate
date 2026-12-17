import { describe, expect, it } from "vitest";
import {
  ALL_SURFACE_MECHANISMS,
  DEFAULT_SURFACE_MECHANISMS,
  computeInformationCriteria,
  evaluateSurfaceCoverages,
  evaluateSurfaceRateLaw,
  fitSurfaceRateLaw,
  selectSurfaceRateLawModel,
  suggestDiscriminatingConditions,
  type SurfaceMechanismId,
  type SurfaceRateDataPoint,
  type SurfaceRateParameters,
} from "./surfaceRateLawModelSelect.js";

function generateGridDataset(
  mechanism: SurfaceMechanismId,
  params: SurfaceRateParameters,
  pAGrid: readonly number[],
  pBGrid: readonly number[],
  relativeNoiseAmplitude = 0,
): SurfaceRateDataPoint[] {
  const points: SurfaceRateDataPoint[] = [];
  let idx = 0;
  for (const pA of pAGrid) {
    for (const pB of pBGrid) {
      const exact = evaluateSurfaceRateLaw(mechanism, pA, pB, params);
      // Deterministic zero-mean quasi-orthogonal perturbation sequence
      const wave =
        Math.sin(2.17 * (idx + 1)) * 0.65 +
        Math.cos(5.31 * (idx + 1)) * 0.35;
      const rate = Math.max(0, exact * (1 + relativeNoiseAmplitude * wave));
      points.push({ pA, pB, rate });
      idx++;
    }
  }
  return points;
}

describe("Heterogeneous Surface Rate Law Discriminator", () => {
  it("identifies dual-site competitive Langmuir-Hinshelwood kinetics and recovers k, K_A, K_B across the self-inhibition peak", () => {
    const trueParams: SurfaceRateParameters = { k: 12.0, KA: 1.8, KB: 0.9 };
    const grid = [0.15, 0.4, 1.0, 2.5, 6.0];
    const data = generateGridDataset("lh-dual-site-competitive", trueParams, grid, grid, 0.008);

    const selection = selectSurfaceRateLawModel(data);

    expect(selection.rankedModels).toHaveLength(DEFAULT_SURFACE_MECHANISMS.length);
    expect(selection.bestModel.mechanism).toBe("lh-dual-site-competitive");
    expect(selection.rankingByRss[0]).toBe("lh-dual-site-competitive");
    expect(selection.rankingByAic[0]).toBe("lh-dual-site-competitive");
    expect(selection.rankingByAicc[0]).toBe("lh-dual-site-competitive");
    expect(selection.rankingByBic[0]).toBe("lh-dual-site-competitive");

    expect(selection.bestModel.converged).toBe(true);
    expect(selection.bestModel.rSquared).toBeGreaterThan(0.999);
    expect(selection.bestModel.akaikeWeight).toBeGreaterThan(0.99);
    expect(selection.discriminationStrength).toBe("decisive");

    expect(selection.bestModel.parameters.k!).toBeCloseTo(12.0, 1);
    expect(selection.bestModel.parameters.KA!).toBeCloseTo(1.8, 1);
    expect(selection.bestModel.parameters.KB!).toBeCloseTo(0.9, 1);
    expect(selection.bestModel.parameterStandardErrors.k).toBeGreaterThan(0);
    expect(selection.bestModel.parameterStandardErrors.KA).toBeGreaterThan(0);
    expect(selection.bestModel.parameterStandardErrors.KB).toBeGreaterThan(0);
  });

  it("identifies single-site Langmuir-Hinshelwood kinetics and separates exponent-1 saturation from dual-site inhibition", () => {
    const trueParams: SurfaceRateParameters = { k: 8.5, KA: 1.4, KB: 2.2 };
    const grid = [0.2, 0.6, 1.5, 3.5, 8.0];
    const data = generateGridDataset("lh-single-site", trueParams, grid, grid, 0.006);

    const selection = selectSurfaceRateLawModel(data);

    expect(selection.bestModel.mechanism).toBe("lh-single-site");
    expect(selection.rankingByRss[0]).toBe("lh-single-site");
    expect(selection.rankingByAic[0]).toBe("lh-single-site");
    expect(selection.rankingByAicc[0]).toBe("lh-single-site");
    expect(selection.rankingByBic[0]).toBe("lh-single-site");
    expect(selection.bestModel.akaikeWeight).toBeGreaterThan(0.99);

    expect(selection.bestModel.parameters.k!).toBeCloseTo(8.5, 0);
    expect(
      Math.abs(selection.bestModel.parameters.k! - 8.5),
    ).toBeLessThan(2.5 * selection.bestModel.parameterStandardErrors.k!);
    expect(selection.bestModel.parameters.KA!).toBeCloseTo(1.4, 1);
    expect(selection.bestModel.parameters.KB!).toBeCloseTo(2.2, 1);

    // Exact recovery on noiseless single-site LH data
    const exactFit = fitSurfaceRateLaw(
      "lh-single-site",
      generateGridDataset("lh-single-site", trueParams, grid, grid, 0),
    );
    expect(exactFit.parameters.k!).toBeCloseTo(8.5, 7);
    expect(exactFit.parameters.KA!).toBeCloseTo(1.4, 7);
    expect(exactFit.parameters.KB!).toBeCloseTo(2.2, 7);
  });

  it("penalizes over-parameterized nested LH single-site (p=3) in favor of Eley-Rideal (p=2) via AIC, AICc, and BIC", () => {
    const trueEr: SurfaceRateParameters = { k: 6.0, KA: 2.5 };
    const grid = [0.2, 0.5, 1.0, 2.0, 4.0];
    const noisyData: SurfaceRateDataPoint[] = [];
    const aWave = [-1, 1, 0, -1, 1];
    const bWave = [-1, 1, -1, 1, 0];
    for (let ia = 0; ia < grid.length; ia++) {
      for (let ib = 0; ib < grid.length; ib++) {
        const pA = grid[ia];
        const pB = grid[ib];
        const exact = evaluateSurfaceRateLaw("eley-rideal", pA, pB, trueEr);
        // Zero-sum orthogonal tensor noise + tiny spurious P_B drift so p=3 LH single-site
        // achieves strictly lower RSS, while AIC/AICc/BIC penalize the superfluous K_B parameter.
        const orthoNoise = 0.12 * aWave[ia] * bWave[ib];
        const tinySpuriousBInhibition = -0.002 * exact * (pB / 4.0);
        noisyData.push({
          pA,
          pB,
          rate: Math.max(0, exact + orthoNoise + tinySpuriousBInhibition),
        });
      }
    }

    const selection = selectSurfaceRateLawModel(noisyData);
    const erFit = selection.rankedModels.find((m) => m.mechanism === "eley-rideal")!;
    const lh1Fit = selection.rankedModels.find((m) => m.mechanism === "lh-single-site")!;

    // Over-parameterized nested super-model achieves strictly smaller RSS by overfitting K_B > 0
    expect(lh1Fit.rss).toBeLessThan(erFit.rss);
    expect(selection.rankingByRss[0]).toBe("lh-single-site");
    // Information criteria properly apply Occam's razor and select 2-parameter Eley-Rideal
    expect(selection.rankingByAic[0]).toBe("eley-rideal");
    expect(selection.rankingByAicc[0]).toBe("eley-rideal");
    expect(selection.rankingByBic[0]).toBe("eley-rideal");
    expect(selection.bestModel.mechanism).toBe("eley-rideal");
    expect(erFit.parameters.k!).toBeCloseTo(6.0, 1);
    expect(erFit.parameters.KA!).toBeCloseTo(2.5, 1);

    // Also verify noiseless Eley-Rideal dataset yields finite criteria and ranks Eley-Rideal #1
    const noiseless = generateGridDataset("eley-rideal", trueEr, grid, grid, 0);
    const noiselessSelection = selectSurfaceRateLawModel(noiseless);
    expect(Number.isFinite(noiselessSelection.bestModel.aicc)).toBe(true);
    expect(noiselessSelection.rankingByAicc[0]).toBe("eley-rideal");
    expect(noiselessSelection.rankingByBic[0]).toBe("eley-rideal");
  });

  it("discriminates Mars-van Krevelen redox kinetics for both molecular (m=1) and dissociative (m=0.5) oxidant orders", () => {
    const mvkMolecular: SurfaceRateParameters = { kRed: 4.2, kOx: 7.5, mvkStoichNu: 1, mvkOxidantOrder: 1 };
    const grid = [0.25, 0.75, 1.5, 3.0, 6.0];
    const dataMolecular = generateGridDataset("mars-van-krevelen", mvkMolecular, grid, grid, 0.007);

    const selection = selectSurfaceRateLawModel(dataMolecular);
    expect(selection.bestModel.mechanism).toBe("mars-van-krevelen");
    expect(selection.rankingByRss[0]).toBe("mars-van-krevelen");
    expect(selection.rankingByAic[0]).toBe("mars-van-krevelen");
    expect(selection.rankingByAicc[0]).toBe("mars-van-krevelen");
    expect(selection.rankingByBic[0]).toBe("mars-van-krevelen");
    expect(selection.bestModel.parameters.kRed!).toBeCloseTo(4.2, 1);
    expect(selection.bestModel.parameters.kOx!).toBeCloseTo(7.5, 1);

    // Dissociative O2 reoxidation (m = 0.5, nu = 2.0)
    const mvkDissoc: SurfaceRateParameters = { kRed: 3.1, kOx: 9.4, mvkStoichNu: 2.0, mvkOxidantOrder: 0.5 };
    const dataDissoc = generateGridDataset("mars-van-krevelen", mvkDissoc, grid, grid, 0);
    const fitDissoc = fitSurfaceRateLaw("mars-van-krevelen", dataDissoc, {
      mvkStoichNu: 2.0,
      mvkOxidantOrder: 0.5,
    });
    expect(fitDissoc.parameters.kRed!).toBeCloseTo(3.1, 5);
    expect(fitDissoc.parameters.kOx!).toBeCloseTo(9.4, 5);
    expect(fitDissoc.rSquared).toBeCloseTo(1, 10);
  });

  it("matches analytical Hurvich-Tsai AIC, AICc, Schwarz BIC, Akaike weights, and BIC weights to machine precision", () => {
    const grid = [0.3, 0.8, 2.0, 4.5];
    const data = generateGridDataset(
      "lh-dual-site-competitive",
      { k: 10, KA: 1.5, KB: 1.2 },
      grid,
      grid,
      0.015,
    );
    const n = data.length; // 16

    const selection = selectSurfaceRateLawModel(data, { includeVarianceParameter: true });

    let weightSumAicc = 0;
    let weightSumBic = 0;
    for (const m of selection.rankedModels) {
      // Verify round-trip consistency between public parameters and RSS
      let manualRss = 0;
      for (let i = 0; i < n; i++) {
        const pred = evaluateSurfaceRateLaw(m.mechanism, data[i].pA, data[i].pB, m.parameters);
        expect(pred).toBeCloseTo(m.predictions[i], 12);
        const res = data[i].rate - pred;
        expect(res).toBeCloseTo(m.residuals[i], 12);
        manualRss += res * res;
      }
      expect(m.rss).toBeCloseTo(manualRss, 12);

      const K = m.numParameters + 1;
      expect(m.likelihoodParameters).toBe(K);
      const expectedAic = n * Math.log(m.rss / n) + 2 * K;
      const expectedAicc = expectedAic + (2 * K * (K + 1)) / (n - K - 1);
      const expectedBic = n * Math.log(m.rss / n) + K * Math.log(n);

      expect(m.aic).toBeCloseTo(expectedAic, 10);
      expect(m.aicc).toBeCloseTo(expectedAicc, 10);
      expect(m.bic).toBeCloseTo(expectedBic, 10);

      weightSumAicc += m.akaikeWeight;
      weightSumBic += m.bicWeight;
    }

    expect(weightSumAicc).toBeCloseTo(1.0, 12);
    expect(weightSumBic).toBeCloseTo(1.0, 12);
    expect(selection.bestModel.deltaAicc).toBe(0);

    // Check K = p option (includeVarianceParameter: false)
    const icNoVar = computeInformationCriteria({
      rss: 0.32,
      numObservations: 16,
      numParameters: 3,
      includeVarianceParameter: false,
    });
    expect(icNoVar.likelihoodParameters).toBe(3);
    expect(icNoVar.aic).toBeCloseTo(16 * Math.log(0.32 / 16) + 6, 12);
    expect(icNoVar.aicc).toBeCloseTo(icNoVar.aic + (2 * 3 * 4) / (16 - 3 - 1), 12);
    expect(icNoVar.bic).toBeCloseTo(16 * Math.log(0.32 / 16) + 3 * Math.log(16), 12);
  });

  it("maintains full physical scale invariance across SI units (Pa & mol m^-2 s^-1 vs bar) and handles zero-pressure points", () => {
    const barParams: SurfaceRateParameters = { k: 15.0, KA: 2.0, KB: 0.8 };
    const barGrid = [0.2, 0.6, 1.5, 4.0];
    const barData = generateGridDataset("lh-dual-site-competitive", barParams, barGrid, barGrid, 0.01);
    // Include zero-pressure boundary measurements where physical rate is identically 0
    barData.push({ pA: 0, pB: 1.5, rate: 0 }, { pA: 1.5, pB: 0, rate: 0 }, { pA: 0, pB: 0, rate: 0 });

    const pressureScale = 1e5; // 1 bar = 1e5 Pa
    const rateScale = 1e-6; // e.g. mmol -> nmol or m^-2 scaling
    const siData: SurfaceRateDataPoint[] = barData.map((d) => ({
      pA: d.pA * pressureScale,
      pB: d.pB * pressureScale,
      rate: d.rate * rateScale,
    }));

    const barResult = selectSurfaceRateLawModel(barData);
    const siResult = selectSurfaceRateLawModel(siData);

    expect(siResult.bestModel.mechanism).toBe(barResult.bestModel.mechanism);
    expect(siResult.rankingByAicc).toEqual(barResult.rankingByAicc);
    expect(siResult.bestModel.rSquared).toBeCloseTo(barResult.bestModel.rSquared, 8);
    expect(siResult.bestModel.akaikeWeight).toBeCloseTo(barResult.bestModel.akaikeWeight, 6);

    // Physical dimensional scaling: K [pressure^-1] scales as 1/pressureScale, k [rate] scales as rateScale
    expect(siResult.bestModel.parameters.KA! * pressureScale).toBeCloseTo(
      barResult.bestModel.parameters.KA!,
      4,
    );
    expect(siResult.bestModel.parameters.KB! * pressureScale).toBeCloseTo(
      barResult.bestModel.parameters.KB!,
      4,
    );
    expect(siResult.bestModel.parameters.k! / rateScale).toBeCloseTo(
      barResult.bestModel.parameters.k!,
      4,
    );

    // Verify all mechanisms evaluate (0, 0) cleanly to 0 without NaN
    for (const mech of ALL_SURFACE_MECHANISMS) {
      const mFit = fitSurfaceRateLaw(mech, barData);
      expect(evaluateSurfaceRateLaw(mech, 0, 0, mFit.parameters)).toBe(0);
      expect(evaluateSurfaceRateLaw(mech, 0, 2.0, mFit.parameters)).toBe(0);
      expect(evaluateSurfaceRateLaw(mech, 2.0, 0, mFit.parameters)).toBe(0);
    }
  });

  it("obeys surface site-balance conservation and analytical dual-site competitive rate-maximum theory", () => {
    const lhParams: SurfaceRateParameters = { k: 20.0, KA: 2.0, KB: 1.5 };
    for (const pA of [0, 0.4, 2.5, 10]) {
      for (const pB of [0, 0.3, 1.8, 8]) {
        const covComp = evaluateSurfaceCoverages("lh-dual-site-competitive", pA, pB, lhParams);
        expect(covComp.thetaA! + covComp.thetaB! + covComp.thetaVacant!).toBeCloseTo(1.0, 14);

        const covNonComp = evaluateSurfaceCoverages("lh-dual-site-noncompetitive", pA, pB, lhParams);
        expect(covNonComp.thetaA! + covNonComp.thetaVacantSiteA!).toBeCloseTo(1.0, 14);
        expect(covNonComp.thetaB! + covNonComp.thetaVacantSiteB!).toBeCloseTo(1.0, 14);

        const covEr = evaluateSurfaceCoverages("eley-rideal", pA, pB, { k: 5, KA: 2.0 });
        expect(covEr.thetaA! + covEr.thetaB! + covEr.thetaVacant!).toBeCloseTo(1.0, 14);

        const covMvk = evaluateSurfaceCoverages("mars-van-krevelen", pA, pB, { kRed: 3, kOx: 6 });
        expect(covMvk.thetaOx! + covMvk.thetaRed!).toBeCloseTo(1.0, 14);
      }
    }

    // Analytical optimum of r = k*KA*KB*pA*pB / (1 + KA*pA + KB*pB)^2 at fixed pB occurs at KA*pA* = 1 + KB*pB
    const fixedPB = 2.0;
    const pAOpt = (1 + lhParams.KB! * fixedPB) / lhParams.KA!; // (1 + 3) / 2 = 2.0
    const rMaxAnalytical =
      (lhParams.k! * lhParams.KB! * fixedPB) / (4 * (1 + lhParams.KB! * fixedPB));
    const rAtOpt = evaluateSurfaceRateLaw("lh-dual-site-competitive", pAOpt, fixedPB, lhParams);
    const rBelow = evaluateSurfaceRateLaw("lh-dual-site-competitive", pAOpt * 0.6, fixedPB, lhParams);
    const rAbove = evaluateSurfaceRateLaw("lh-dual-site-competitive", pAOpt * 1.8, fixedPB, lhParams);

    expect(rAtOpt).toBeCloseTo(rMaxAnalytical, 12);
    expect(rBelow).toBeLessThan(rAtOpt);
    expect(rAbove).toBeLessThan(rAtOpt);
  });

  it("discriminates extended dual-site non-competitive LH and proposes high-divergence experimental conditions", () => {
    const nonCompParams: SurfaceRateParameters = { k: 14.0, KA: 1.6, KB: 2.4 };
    const grid = [0.2, 0.6, 1.5, 4.0, 9.0];
    const data = generateGridDataset("lh-dual-site-noncompetitive", nonCompParams, grid, grid, 0.005);

    const selection = selectSurfaceRateLawModel(data, {
      mechanisms: ALL_SURFACE_MECHANISMS,
    });

    expect(selection.bestModel.mechanism).toBe("lh-dual-site-noncompetitive");
    expect(selection.bestModel.parameters.k!).toBeCloseTo(14.0, 1);
    expect(selection.bestModel.parameters.KA!).toBeCloseTo(1.6, 1);
    expect(selection.bestModel.parameters.KB!).toBeCloseTo(2.4, 1);

    const nextExp = suggestDiscriminatingConditions(selection, {
      pAMin: 0.2,
      pAMax: 12.0,
      pBMin: 0.2,
      pBMax: 12.0,
      gridSteps: 21,
    });

    expect(nextExp.pA).toBeGreaterThanOrEqual(0.2);
    expect(nextExp.pA).toBeLessThanOrEqual(12.0);
    expect(nextExp.pB).toBeGreaterThanOrEqual(0.2);
    expect(nextExp.pB).toBeLessThanOrEqual(12.0);
    expect(nextExp.weightedDivergence).toBeGreaterThan(0);
    expect(Object.keys(nextExp.predictedRatesByMechanism)).toHaveLength(ALL_SURFACE_MECHANISMS.length);
  });

  it("enforces input validation and guards small-sample Hurvich-Tsai AICc when n <= K + 1", () => {
    expect(() => selectSurfaceRateLawModel([])).toThrow(RangeError);
    expect(() =>
      selectSurfaceRateLawModel([
        { pA: 1, pB: 1, rate: 1 },
        { pA: 2, pB: 1, rate: 2 },
        { pA: 1, pB: 2, rate: 2 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      selectSurfaceRateLawModel([
        { pA: -0.5, pB: 1, rate: 1 },
        { pA: 1, pB: 1, rate: 1 },
        { pA: 2, pB: 1, rate: 2 },
        { pA: 1, pB: 2, rate: 2 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      selectSurfaceRateLawModel([
        { pA: 1, pB: 1, rate: 0 },
        { pA: 2, pB: 1, rate: 0 },
        { pA: 1, pB: 2, rate: 0 },
        { pA: 2, pB: 2, rate: 0 },
      ]),
    ).toThrow(RangeError);

    // For n = 5 and includeVarianceParameter = true:
    // p = 3 => K = 4 => n - K - 1 = 0 => AICc must be +Infinity (cannot become negative!)
    // p = 2 => K = 3 => n - K - 1 = 1 => AICc is finite
    const fivePoints: SurfaceRateDataPoint[] = [
      { pA: 0.3, pB: 0.5, rate: 0.9 },
      { pA: 1.0, pB: 0.5, rate: 1.8 },
      { pA: 3.0, pB: 0.5, rate: 2.4 },
      { pA: 1.0, pB: 2.0, rate: 7.1 },
      { pA: 3.0, pB: 2.0, rate: 9.5 },
    ];
    const smallSampleSelection = selectSurfaceRateLawModel(fivePoints);
    for (const m of smallSampleSelection.rankedModels) {
      if (m.numParameters === 3) {
        expect(m.aicc).toBe(Number.POSITIVE_INFINITY);
      } else {
        expect(Number.isFinite(m.aicc)).toBe(true);
      }
    }
    expect(smallSampleSelection.bestModel.numParameters).toBe(2);
  });
});
