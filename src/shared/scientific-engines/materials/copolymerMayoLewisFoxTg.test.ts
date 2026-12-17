import { describe, expect, it } from "vitest";
import {
  celsiusToKelvin,
  classifyCopolymerizationTendency,
  computeFloryFoxTg,
  computeFoxTg,
  computeGordonTaylorTg,
  computeMultiComponentGordonTaylorTg,
  evaluateMayoLewisComposition,
  fitFinemanRoss,
  fitFloryFoxEquation,
  fitGordonTaylorK,
  fitKelenTudos,
  fitMayoLewisReactivityRatios,
  kelvinToCelsius,
  predictCopolymerCompositionAndTg,
  solveAzeotropicFeed,
  solveBinaryFoxWeightFraction,
} from "./copolymerMayoLewisFoxTg.js";

describe("copolymerMayoLewisFoxTg polymer glass-transition & copolymerization engine", () => {
  it("computes multi-component Fox 1/Tg = sum(w_i / Tg,i) strictly in Kelvin and inverts binary targets", () => {
    // Ternary acrylic/styrenic copolymer: 50 wt% PMMA (105 degC), 35 wt% PBA (-54 degC), 15 wt% PS (100 degC)
    const pmmaK = 378.15;
    const pbaK = 219.15;
    const psK = 373.15;

    const unitResult = computeFoxTg([
      { name: "PMMA", weightFraction: 0.5, tgC: 105 },
      { name: "PBA", weightFraction: 0.35, tgC: -54 },
      { name: "PS", weightFraction: 0.15, tgC: 100 },
    ]);

    const expectedInvTg = 0.5 / pmmaK + 0.35 / pbaK + 0.15 / psK;
    const expectedTgK = 1 / expectedInvTg;

    expect(unitResult.wasNormalized).toBe(false);
    expect(unitResult.invTgPerK).toBeCloseTo(expectedInvTg, 14);
    expect(unitResult.tgK).toBeCloseTo(expectedTgK, 10);
    expect(unitResult.tgC).toBeCloseTo(expectedTgK - 273.15, 10);
    // Harmonic average must be strictly lower than linear weight-average rule of mixtures
    expect(unitResult.tgK).toBeLessThan(unitResult.linearRuleOfMixturesTgK);

    // Passing unnormalized wt% [50, 35, 15] auto-normalizes to identical T_g
    const wtPercentResult = computeFoxTg([
      { name: "PMMA", weightFraction: 50, tgK: pmmaK },
      { name: "PBA", weightFraction: 35, tgK: pbaK },
      { name: "PS", weightFraction: 15, tgK: psK },
    ]);
    expect(wtPercentResult.wasNormalized).toBe(true);
    expect(wtPercentResult.tgK).toBeCloseTo(unitResult.tgK, 12);

    // Exact round-trip binary Fox target solver (target 25 degC coating T_g from PMMA + PBA)
    const invSolve = solveBinaryFoxWeightFraction({
      tg1C: 105,
      tg2C: -54,
      targetTgC: 25,
    });
    const checkBinary = computeFoxTg([
      { weightFraction: invSolve.w1, tgC: 105 },
      { weightFraction: invSolve.w2, tgC: -54 },
    ]);
    expect(checkBinary.tgC).toBeCloseTo(25.0, 10);
  });

  it("evaluates Gordon-Taylor T_g, verifies Simha-Boyer equivalence to Fox, and fits k nonlinearly", () => {
    const tg1K = 373.15; // PS (100 degC)
    const tg2K = 483.15; // PPO (210 degC)

    // Equal-density Simha-Boyer limit (rho1 = rho2 => k = Tg1 / Tg2) reduces identically to Fox!
    const simhaEqualRho = computeGordonTaylorTg({
      w1: 0.4,
      tg1K,
      tg2K,
      density1: 1.05,
      density2: 1.05,
    });
    expect(simhaEqualRho.kSource).toBe("simha_boyer_density");
    expect(simhaEqualRho.k).toBeCloseTo(tg1K / tg2K, 12);
    expect(simhaEqualRho.tgK).toBeCloseTo(simhaEqualRho.foxTgK, 11);
    expect(simhaEqualRho.deviationFromFoxK).toBeCloseTo(0, 11);

    // k = 1 reduces identically to linear weight-average rule of mixtures
    const linearLimit = computeGordonTaylorTg({
      w1: 0.4,
      tg1K,
      tg2K,
      k: 1.0,
    });
    expect(linearLimit.tgK).toBeCloseTo(0.4 * tg1K + 0.6 * tg2K, 11);

    // Couchman-Karasz DeltaCp ratio matches multi-component Couchman-Karasz
    const ckBinary = computeGordonTaylorTg({
      w1: 0.65,
      tg1K,
      tg2K,
      deltaCp1: 0.30,
      deltaCp2: 0.21,
    });
    const ckMulti = computeMultiComponentGordonTaylorTg([
      { weightFraction: 0.65, tgK: tg1K, kFactor: 0.30 },
      { weightFraction: 0.35, tgK: tg2K, kFactor: 0.21 },
    ]);
    expect(ckBinary.k).toBeCloseTo(0.7, 12);
    expect(ckBinary.tgK).toBeCloseTo(ckMulti.tgK, 11);

    // Fit Gordon-Taylor parameter k from synthetic blend series
    const trueK = 0.42;
    const blendPoints = [0.15, 0.3, 0.5, 0.7, 0.85].map((w1) => ({
      w1,
      tgK: computeGordonTaylorTg({ w1, tg1K, tg2K, k: trueK }).tgK,
    }));
    const fittedGt = fitGordonTaylorK(blendPoints, { tgK: tg1K }, { tgK: tg2K });
    expect(fittedGt.k).toBeCloseTo(trueK, 10);
    expect(fittedGt.rSquared).toBeCloseTo(1.0, 12);
    expect(fittedGt.rmseK).toBeCloseTo(0.0, 10);
  });

  it("computes Flory-Fox Tg(Mn) = Tg_inf - K/Mn and fits (Tg_inf, K) from molar-mass fractions", () => {
    // Classic polystyrene constants: Tg_inf = 373.15 K (100 degC), K = 1.0e5 K*g/mol
    const tgInfK = 373.15;
    const K = 1.0e5;

    const oligomericPs = computeFloryFoxTg({ tgInfinityC: 100, floryFoxK: K, mn: 2500 });
    expect(oligomericPs.depressionK).toBeCloseTo(40.0, 10);
    expect(oligomericPs.tgK).toBeCloseTo(333.15, 10);
    expect(oligomericPs.tgC).toBeCloseTo(60.0, 10);

    const highMwPs = computeFloryFoxTg({ tgInfinityK: tgInfK, floryFoxK: K, mn: 1.0e6 });
    expect(highMwPs.tgC).toBeCloseTo(99.9, 10);

    const mns = [3000, 5000, 10_000, 25_000, 100_000, 500_000];
    const series = mns.map((mn) => ({
      mn,
      tgK: computeFloryFoxTg({ tgInfinityK: tgInfK, floryFoxK: K, mn }).tgK,
    }));

    const fit = fitFloryFoxEquation(series);
    expect(fit.tgInfinityK).toBeCloseTo(tgInfK, 10);
    expect(fit.tgInfinityC).toBeCloseTo(100.0, 10);
    expect(fit.floryFoxK).toBeCloseTo(K, 7);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseK).toBeCloseTo(0.0, 11);

    // Breakdown below critical M_n <= K / Tg_inf where predicted Tg <= 0 K
    expect(() => computeFloryFoxTg({ tgInfinityK: tgInfK, floryFoxK: K, mn: 200 })).toThrow(
      RangeError,
    );
  });

  it("evaluates forward Mayo-Lewis composition, dyads, Harwood run number, and (nBar1-1)*(nBar2-1) = r1*r2", () => {
    // Styrene (M1) / Methyl Methacrylate (M2) radical copolymerization at 60 degC: r1 = 0.52, r2 = 0.46
    const r1 = 0.52;
    const r2 = 0.46;

    for (const f1 of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const res = evaluateMayoLewisComposition({ f1, r1, r2 });
      const f2 = 1 - f1;
      const expectedF1 = (r1 * f1 * f1 + f1 * f2) / (r1 * f1 * f1 + 2 * f1 * f2 + r2 * f2 * f2);

      expect(res.F1).toBeCloseTo(expectedF1, 13);
      expect(res.F1 + res.F2).toBeCloseTo(1.0, 14);
      expect(res.p11! + res.p12!).toBeCloseTo(1.0, 14);
      expect(res.p22! + res.p21!).toBeCloseTo(1.0, 14);

      // Dyad conservation and mole-fraction consistency: F1 = F11 + 0.5 * (F12 + F21)
      const { f11, f12PlusF21, f22 } = res.dyadFractions;
      expect(f11 + f12PlusF21 + f22).toBeCloseTo(1.0, 14);
      expect(f11 + 0.5 * f12PlusF21).toBeCloseTo(res.F1, 14);

      // Exact Markov sequence-length product invariant: (nBar1 - 1) * (nBar2 - 1) === r1 * r2
      const seqProduct = (res.meanSequenceLength1! - 1) * (res.meanSequenceLength2! - 1);
      expect(seqProduct).toBeCloseTo(r1 * r2, 13);
      expect(res.harwoodRunNumber).toBeCloseTo(
        200 / (res.meanSequenceLength1! + res.meanSequenceLength2!),
        12,
      );
    }

    // Strictly alternating limit (r1 = 0, r2 = 0) yields F1 = 0.5 and Harwood R = 100 at any interior feed
    const strictAlt = evaluateMayoLewisComposition({ f1: 0.2, r1: 0, r2: 0 });
    expect(strictAlt.F1).toBeCloseTo(0.5, 14);
    expect(strictAlt.meanSequenceLength1).toBeCloseTo(1.0, 14);
    expect(strictAlt.meanSequenceLength2).toBeCloseTo(1.0, 14);
    expect(strictAlt.harwoodRunNumber).toBeCloseTo(100.0, 14);
  });

  it("recovers exact (r1, r2) via Fineman-Ross, Kelen-Tudos (with xi_min + xi_max = 1), and nonlinear refinement", () => {
    const trueR1 = 0.52;
    const trueR2 = 0.46;
    const feeds = [0.12, 0.25, 0.4, 0.55, 0.7, 0.85];

    const data = feeds.map((f1) => ({
      f1,
      F1: evaluateMayoLewisComposition({ f1, r1: trueR1, r2: trueR2 }).F1,
    }));

    const fit = fitMayoLewisReactivityRatios(data);

    // Fineman-Ross, Kelen-Tudos, and Nonlinear all recover exact reactivity ratios
    expect(fit.finemanRoss.r1).toBeCloseTo(trueR1, 11);
    expect(fit.finemanRoss.r2).toBeCloseTo(trueR2, 11);
    expect(fit.finemanRoss.rSquaredLinear).toBeCloseTo(1.0, 12);

    expect(fit.kelenTudos.r1).toBeCloseTo(trueR1, 11);
    expect(fit.kelenTudos.r2).toBeCloseTo(trueR2, 11);
    expect(fit.kelenTudos.rSquaredLinear).toBeCloseTo(1.0, 12);

    // Kelen-Tudos symmetry theorem: xi_min + xi_max === 1 for alpha = sqrt(H_min * H_max)
    const xis = fit.kelenTudos.points.map((p) => p.xi);
    const xiMin = Math.min(...xis);
    const xiMax = Math.max(...xis);
    expect(xiMin + xiMax).toBeCloseTo(1.0, 12);

    expect(fit.nonlinear.converged).toBe(true);
    expect(fit.r1).toBeCloseTo(trueR1, 11);
    expect(fit.r2).toBeCloseTo(trueR2, 11);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseF1).toBeCloseTo(0.0, 12);
    expect(fit.classification.tendency).toBe("alternating");
    expect(fit.azeotrope.f1Azeotropic!).toBeCloseTo(9 / 17, 11);
  });

  it("outperforms skewed Fineman-Ross on noisy F1 measurements and enforces r >= 0 on near-alternating data", () => {
    const trueR1 = 0.52;
    const trueR2 = 0.46;
    const feeds = [0.08, 0.18, 0.32, 0.48, 0.64, 0.78, 0.9];
    // Deterministic realistic NMR integration perturbations in F1
    const perturbations = [0.014, -0.011, 0.008, -0.009, 0.01, -0.007, -0.012];

    const noisyData = feeds.map((f1, i) => ({
      f1,
      F1: evaluateMayoLewisComposition({ f1, r1: trueR1, r2: trueR2 }).F1 + perturbations[i]!,
    }));

    const fit = fitMayoLewisReactivityRatios(noisyData);
    const fitKtPrimary = fitMayoLewisReactivityRatios(noisyData, { primaryMethod: "kelen-tudos" });
    const fitFrPrimary = fitMayoLewisReactivityRatios(noisyData, { primaryMethod: "fineman-ross" });

    // Nonlinear least squares minimizes SSE directly in F1 mole-fraction space
    expect(fit.nonlinear.converged).toBe(true);
    expect(fit.sseF1).toBeLessThanOrEqual(fitKtPrimary.sseF1 + 1e-15);
    expect(fit.sseF1).toBeLessThan(fitFrPrimary.sseF1);
    expect(fitKtPrimary.sseF1).toBeLessThan(fitFrPrimary.sseF1);
    expect(fit.r1StdErr!).toBeGreaterThan(0);
    expect(fit.r2StdErr!).toBeGreaterThan(0);

    // Near-alternating styrene-maleic anhydride style data where true r2 = 0 and noise would make raw linear r2 < 0
    const maFeeds = [0.2, 0.35, 0.5, 0.65, 0.8];
    const maNoise = [-0.006, 0.005, -0.004, 0.006, 0.004];
    const maData = maFeeds.map((f1, i) => ({
      f1,
      F1: evaluateMayoLewisComposition({ f1, r1: 0.04, r2: 0.0 }).F1 + maNoise[i]!,
    }));
    const maFit = fitMayoLewisReactivityRatios(maData);
    expect(maFit.r1).toBeGreaterThanOrEqual(0);
    expect(maFit.r2).toBeGreaterThanOrEqual(0);
    expect(maFit.r1).toBeLessThan(0.12);
    expect(maFit.r2).toBeLessThan(0.05);
    expect(maFit.classification.tendency).toBe("alternating");
  });

  it("classifies alternating, ideal random, and blocky sequence tendencies from r1 * r2", () => {
    // Strictly alternating (Styrene / Maleic Anhydride: r1 = 0.005, r2 = 0)
    const strictAlt = classifyCopolymerizationTendency(0.005, 0);
    expect(strictAlt.productR1R2).toBe(0);
    expect(strictAlt.tendency).toBe("alternating");
    expect(strictAlt.detailedRegime).toBe("strictly_alternating");

    // Moderately alternating with crossover azeotrope (Styrene / MMA: r1 = 0.52, r2 = 0.46)
    const styMma = classifyCopolymerizationTendency(0.52, 0.46);
    expect(styMma.productR1R2).toBeCloseTo(0.2392, 10);
    expect(styMma.tendency).toBe("alternating");
    expect(styMma.detailedRegime).toBe("alternating_with_azeotrope");

    // Ideal gradient random (Styrene / 1,3-Butadiene: r1 = 0.78, r2 = 1.39 => r1*r2 = 1.0842 ~ 1)
    const styBd = classifyCopolymerizationTendency(0.78, 1.39);
    expect(styBd.productR1R2).toBeCloseTo(1.0842, 10);
    expect(styBd.tendency).toBe("random");
    expect(styBd.detailedRegime).toBe("ideal_gradient_random");

    // Ideal symmetric random (TFE / CTFE: r1 = 1.0, r2 = 1.0 => r1*r2 = 1.0)
    const symIdeal = classifyCopolymerizationTendency(1.0, 1.0);
    expect(symIdeal.tendency).toBe("random");
    expect(symIdeal.detailedRegime).toBe("ideal_symmetric_random");

    // Blocky micro-distribution (r1 = 2.2, r2 = 1.6 => r1*r2 = 3.52 > 1)
    const blocky = classifyCopolymerizationTendency(2.2, 1.6);
    expect(blocky.productR1R2).toBeCloseTo(3.52, 10);
    expect(blocky.tendency).toBe("blocky");
    expect(blocky.detailedRegime).toBe("blocky_crossover_azeotrope");
  });

  it("solves azeotropic feed f1 = (1 - r2) / (2 - r1 - r2) and distinguishes non-azeotropic & unity regimes", () => {
    // Sub-unity crossover azeotrope: Styrene / MMA (r1 = 0.52, r2 = 0.46) -> f1 = 0.54 / 1.02 = 9 / 17
    const subUnity = solveAzeotropicFeed(0.52, 0.46);
    expect(subUnity.hasInteriorAzeotrope).toBe(true);
    expect(subUnity.azeotropeRegime).toBe("sub_unity_crossover");
    expect(subUnity.f1Azeotropic!).toBeCloseTo(9 / 17, 13);
    expect(subUnity.f2Azeotropic!).toBeCloseTo(8 / 17, 13);
    expect(subUnity.molarRatioM1ToM2!).toBeCloseTo(9 / 8, 13);
    expect(subUnity.slopeDF1Df1AtAzeotrope!).toBeLessThan(1);

    const checkAtSubAzeo = evaluateMayoLewisComposition({
      f1: subUnity.f1Azeotropic!,
      r1: 0.52,
      r2: 0.46,
    });
    expect(checkAtSubAzeo.F1).toBeCloseTo(subUnity.f1Azeotropic!, 13);

    // Super-unity crossover azeotrope: r1 = 1.5, r2 = 2.0 -> f1 = (1 - 2) / (2 - 3.5) = 2 / 3
    const superUnity = solveAzeotropicFeed(1.5, 2.0);
    expect(superUnity.hasInteriorAzeotrope).toBe(true);
    expect(superUnity.azeotropeRegime).toBe("super_unity_crossover");
    expect(superUnity.f1Azeotropic!).toBeCloseTo(2 / 3, 13);
    expect(superUnity.slopeDF1Df1AtAzeotrope!).toBeGreaterThan(1);
    expect(
      evaluateMayoLewisComposition({ f1: superUnity.f1Azeotropic!, r1: 1.5, r2: 2.0 }).F1,
    ).toBeCloseTo(2 / 3, 13);

    // No interior azeotrope when r1 < 1 < r2 or when 2 - r1 - r2 === 0 (r1 = 1.5, r2 = 0.5)
    const noAzeo1 = solveAzeotropicFeed(0.78, 1.39);
    expect(noAzeo1.hasInteriorAzeotrope).toBe(false);
    expect(noAzeo1.f1Azeotropic).toBeUndefined();
    expect(noAzeo1.azeotropeRegime).toBe("none");

    const zeroDenom = solveAzeotropicFeed(1.5, 0.5);
    expect(zeroDenom.hasInteriorAzeotrope).toBe(false);
    expect(zeroDenom.f1Azeotropic).toBeUndefined();
    expect(zeroDenom.azeotropeRegime).toBe("none");

    // Degenerate ideal unity (r1 = 1, r2 = 1): every feed is azeotropic
    const allAzeo = solveAzeotropicFeed(1.0, 1.0);
    expect(allAzeo.hasInteriorAzeotrope).toBe(false);
    expect(allAzeo.isAllFeedsAzeotropic).toBe(true);
    expect(allAzeo.azeotropeRegime).toBe("all_feeds_ideal_unity");
  });

  it("couples Mayo-Lewis mole fraction -> mass fraction -> Fox/Gordon-Taylor T_g and enforces domain guards", () => {
    // Styrene (M1 = 104.15 g/mol, Tg1 = 100 degC) + n-Butyl Acrylate (M2 = 128.17 g/mol, Tg2 = -54 degC)
    const coupled = predictCopolymerCompositionAndTg({
      f1: 0.5,
      r1: 0.75,
      r2: 0.20,
      molarMass1: 104.15,
      molarMass2: 128.17,
      tg1C: 100,
      tg2C: -54,
      gordonTaylorK: 0.85,
    });

    const expectedF1 = (0.75 * 0.25 + 0.25) / (0.75 * 0.25 + 0.5 + 0.2 * 0.25);
    const expectedW1 = (expectedF1 * 104.15) / (expectedF1 * 104.15 + (1 - expectedF1) * 128.17);
    const expectedFoxK = 1 / (expectedW1 / 373.15 + (1 - expectedW1) / 219.15);
    const expectedGtK =
      (expectedW1 * 373.15 + 0.85 * (1 - expectedW1) * 219.15) /
      (expectedW1 + 0.85 * (1 - expectedW1));

    expect(coupled.F1).toBeCloseTo(expectedF1, 13);
    expect(coupled.w1).toBeCloseTo(expectedW1, 13);
    expect(coupled.foxTgK).toBeCloseTo(expectedFoxK, 10);
    expect(coupled.gordonTaylorTgK!).toBeCloseTo(expectedGtK, 10);
    expect(coupled.tgK).toBeCloseTo(expectedGtK, 10);
    expect(kelvinToCelsius(celsiusToKelvin(-54))).toBeCloseTo(-54, 10);

    // Strict input validation guards
    expect(() => celsiusToKelvin(-273.15)).toThrow(RangeError);
    expect(() => kelvinToCelsius(0)).toThrow(RangeError);
    expect(() => computeFoxTg([])).toThrow(RangeError);
    expect(() => computeFoxTg([{ weightFraction: -0.1, tgC: 50 }])).toThrow(RangeError);
    expect(() =>
      computeFoxTg(
        [
          { weightFraction: 0.4, tgC: 50 },
          { weightFraction: 0.4, tgC: 100 },
        ],
        { strictUnitSum: true },
      ),
    ).toThrow(RangeError);
    expect(() => evaluateMayoLewisComposition({ f1: 1.05, r1: 0.5, r2: 0.5 })).toThrow(RangeError);
    expect(() => evaluateMayoLewisComposition({ f1: 0.5, r1: -0.1, r2: 0.5 })).toThrow(RangeError);
    expect(() =>
      fitFinemanRoss([
        { f1: 0, F1: 0 },
        { f1: 0.5, F1: 0.5 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitKelenTudos([
        { f1: 0.5, F1: 0.5 },
        { f1: 0.5, F1: 0.5 },
      ]),
    ).toThrow(RangeError);
  });
});
