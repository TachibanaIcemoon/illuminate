import { describe, expect, it } from "vitest";
import {
  computeFractionalLife,
  computeHalfLife,
  evaluateIntegratedConcentration,
  fitDifferentialRateOrder,
  fitFractionalLifeOrder,
  fitIntegratedRateLaws,
  fitPowerLawInitialRates,
  fitSingleIntegratedOrder,
  type ConcentrationTimePoint,
  type InitialRateExperiment,
} from "./reactionOrderPowerLaw.js";

describe("reactionOrderPowerLaw kinetics engine", () => {
  it("recovers exact 0th-order integrated decay including post-extinction C = 0 plateau", () => {
    const c0True = 1.2;
    const kTrue = 0.04; // extinction at t = 30 s, half-life at t = 15 s
    const times = [0, 5, 10, 15, 20, 25, 30, 35];
    const points: ConcentrationTimePoint[] = times.map((t) => ({
      time: t,
      concentration: evaluateIntegratedConcentration(t, 0, kTrue, c0True),
    }));

    expect(points[6].concentration).toBe(0);
    expect(points[7].concentration).toBe(0);

    const cmp = fitIntegratedRateLaws(points);
    expect(cmp.recommendedModel.modelId).toBe("0th");
    expect(cmp.bestFixedOrderModel.modelId).toBe("0th");
    expect(cmp.zerothOrder.rateConstant).toBeCloseTo(kTrue, 10);
    expect(cmp.zerothOrder.initialConcentration).toBeCloseTo(c0True, 10);
    expect(cmp.zerothOrder.halfLife).toBeCloseTo(15, 10);
    expect(cmp.zerothOrder.extinctionTime).toBeCloseTo(30, 10);
    expect(cmp.zerothOrder.rateConstantUnits).toBe("M s^-1");
    expect(cmp.zerothOrder.rSquared).toBeGreaterThan(0.999999999);
    expect(cmp.warnings.length).toBeGreaterThan(0);
  });

  it("selects 1st-order integrated decay by AICc parsimony and applies stoichiometric scaling", () => {
    const c0True = 0.8;
    const kAppTrue = 0.05;
    const nuA = 2; // 2 A -> P => k_intrinsic = k_app / 2 = 0.025 s^-1
    const times = [0, 4, 8, 14, 20, 30, 45, 60];
    const points: ConcentrationTimePoint[] = times.map((t) => ({
      time: t,
      concentration: c0True * Math.exp(-kAppTrue * t),
    }));

    const cmp = fitIntegratedRateLaws(points, { stoichiometricCoefficient: nuA });

    expect(cmp.recommendedModel.modelId).toBe("1st");
    expect(cmp.firstOrder.rateConstant).toBeCloseTo(kAppTrue, 10);
    expect(cmp.firstOrder.intrinsicRateConstant).toBeCloseTo(0.025, 10);
    expect(cmp.firstOrder.initialConcentration).toBeCloseTo(c0True, 10);
    expect(cmp.firstOrder.halfLife).toBeCloseTo(Math.LN2 / kAppTrue, 10);
    expect(cmp.firstOrder.extinctionTime).toBeNull();
    expect(cmp.firstOrder.rateConstantUnits).toBe("s^-1");
    expect(cmp.firstOrder.linearized.slope).toBeCloseTo(-kAppTrue, 10);
    // 2-parameter 1st order beats 3-parameter general-nth on AICc when both fit noiseless n=1 data
    expect(cmp.firstOrder.aicc).toBeLessThan(cmp.generalNthOrder.aicc);
    expect(cmp.generalNthOrder.order).toBeCloseTo(1, 5);
  });

  it("identifies 2nd-order decay under concentration noise and improves RSS over raw 1/C linearization", () => {
    const c0True = 0.5;
    const kTrue = 0.2; // M^-1 min^-1, t_1/2 = 10 min
    const times = [0, 3, 6, 10, 15, 22, 30, 45, 60];
    const noise = [0.0012, -0.0015, 0.001, -0.0008, 0.0014, -0.0011, 0.0009, -0.0013, 0.0011];

    const points: ConcentrationTimePoint[] = times.map((t, idx) => ({
      time: t,
      concentration: c0True / (1 + c0True * kTrue * t) + noise[idx],
    }));

    const cmp = fitIntegratedRateLaws(points, { timeUnit: "min" });
    const unrefinedSecond = fitSingleIntegratedOrder(points, 2, {
      refineNonlinear: false,
      timeUnit: "min",
    });

    expect(cmp.bestFixedOrderModel.modelId).toBe("2nd");
    expect(cmp.recommendedModel.modelId).toBe("2nd");
    expect(cmp.secondOrder.rateConstant).toBeCloseTo(kTrue, 2);
    expect(cmp.secondOrder.initialConcentration).toBeCloseTo(c0True, 2);
    expect(cmp.secondOrder.halfLife).toBeCloseTo(10, 0);
    expect(cmp.secondOrder.rateConstantUnits).toBe("M^-1 min^-1");
    // Concentration-space LM refinement avoids 1/C^2 tail distortion and achieves strictly lower RSS
    expect(cmp.secondOrder.rss).toBeLessThan(unrefinedSecond.rss);
    expect(cmp.secondOrder.aicc).toBeLessThan(cmp.firstOrder.aicc);
    expect(cmp.secondOrder.aicc).toBeLessThan(cmp.zerothOrder.aicc);
  });

  it("fits continuous fractional 3/2-order kinetics and maintains smooth q-exponential continuity across n = 1", () => {
    // Acetaldehyde pyrolysis archetype: -dC/dt = k * C^1.5
    const nTrue = 1.5;
    const c0True = 0.64;
    const kTrue = 0.08;
    const times = [0, 5, 10, 20, 35, 55, 80, 110, 150];
    const points: ConcentrationTimePoint[] = times.map((t) => ({
      time: t,
      concentration: evaluateIntegratedConcentration(t, nTrue, kTrue, c0True),
    }));

    const cmp = fitIntegratedRateLaws(points);
    expect(cmp.recommendedModel.modelId).toBe("general-nth");
    expect(cmp.generalNthOrder.order).toBeCloseTo(1.5, 5);
    expect(cmp.generalNthOrder.rateConstant).toBeCloseTo(kTrue, 5);
    expect(cmp.generalNthOrder.initialConcentration).toBeCloseTo(c0True, 5);
    expect(cmp.generalNthOrder.rateConstantUnits).toBe("M^-0.5 s^-1");
    const expectedHalfLife = (2 * (Math.SQRT2 - 1)) / (kTrue * Math.sqrt(c0True));
    expect(cmp.generalNthOrder.halfLife).toBeCloseTo(expectedHalfLife, 6);
    expect(cmp.generalNthOrder.aicc + 40).toBeLessThan(cmp.bestFixedOrderModel.aicc);

    // Continuity & exact analytical sensitivity dC/dn across n = 1 +/- 1e-8
    const tProbe = 12;
    const kProbe = 0.07;
    const c0Probe = 0.9;
    const cAtOne = evaluateIntegratedConcentration(tProbe, 1, kProbe, c0Probe);
    const cBelowOne = evaluateIntegratedConcentration(tProbe, 1 - 1e-8, kProbe, c0Probe);
    const cAboveOne = evaluateIntegratedConcentration(tProbe, 1 + 1e-8, kProbe, c0Probe);
    // Symmetric midpoint matches C(n=1) to machine precision, and central difference matches exact dC/dn|_{n=1}
    expect(0.5 * (cBelowOne + cAboveOne)).toBeCloseTo(cAtOne, 13);
    const exactDcDnAtOne =
      cAtOne * (0.5 * Math.pow(kProbe * tProbe, 2) - kProbe * tProbe * Math.log(c0Probe));
    expect((cAboveOne - cBelowOne) / 2e-8).toBeCloseTo(exactDcDnAtOne, 6);

    const hlAtOne = computeHalfLife(1, kProbe, c0Probe);
    expect(0.5 * (computeHalfLife(1 - 1e-8, kProbe, c0Probe) + computeHalfLife(1 + 1e-8, kProbe, c0Probe))).toBeCloseTo(
      hlAtOne,
      12,
    );
  });

  it("extracts reaction order and initial rate via van 't Hoff 3-point Lagrange differential method on unequal grids", () => {
    const c0True = 1.0;
    const kTrue = 0.12;
    const nTrue = 2.0;
    // Deliberately non-uniform timestamps (quadratic spacing) across >1.5 half-lives
    const times = [0, 0.2, 0.5, 0.9, 1.4, 2.0, 2.7, 3.5, 4.4, 5.4, 6.5, 7.7, 9.0, 10.5, 12.2];
    const points: ConcentrationTimePoint[] = times.map((t) => ({
      time: t,
      concentration: evaluateIntegratedConcentration(t, nTrue, kTrue, c0True),
    }));

    const diffFit = fitDifferentialRateOrder(points, { stencil: "three-point-lagrange" });

    expect(diffFit.order).toBeCloseTo(nTrue, 2);
    expect(diffFit.rateConstant).toBeCloseTo(kTrue, 2);
    expect(diffFit.estimatedInitialRate).toBeCloseTo(kTrue * Math.pow(c0True, nTrue), 2);
    expect(diffFit.rSquared).toBeGreaterThan(0.9995);
    expect(diffFit.orderCi95[0]).toBeLessThan(nTrue + 0.02);
    expect(diffFit.orderCi95[1]).toBeGreaterThan(nTrue - 0.02);
  });

  it("determines order and rate constant from multi-C0 fractional-life experiments", () => {
    const nTrue = 1.5;
    const kTrue = 0.25;
    const fraction = 0.75; // three-quarter depletion time t_0.75
    const c0List = [0.05, 0.1, 0.2, 0.4, 0.8];

    const experiments = c0List.map((c0) => ({
      initialConcentration: c0,
      fractionalLifeTime: computeFractionalLife(nTrue, kTrue, c0, fraction),
    }));

    const result = fitFractionalLifeOrder(experiments, fraction);
    expect(result.order).toBeCloseTo(nTrue, 10);
    expect(result.slope).toBeCloseTo(1 - nTrue, 10);
    expect(result.rateConstant).toBeCloseTo(kTrue, 10);
    expect(result.rSquared).toBeCloseTo(1, 12);
  });

  it("solves multi-experiment multivariate OLS log-log partial orders including fractional & negative inhibitor orders", () => {
    // True rate law: r0 = 0.045 * [A]^1.0 * [B]^0.5 * [Cat]^1.0 * [Inh]^-1.0 (with constant [Solvent] = 10 M)
    const kAppTrue = 0.045;
    const design: Array<[number, number, number, number]> = [
      [0.1, 0.1, 0.005, 0.02],
      [0.4, 0.1, 0.005, 0.02],
      [0.1, 0.4, 0.005, 0.02],
      [0.4, 0.4, 0.005, 0.02],
      [0.1, 0.1, 0.02, 0.02],
      [0.4, 0.4, 0.02, 0.02],
      [0.2, 0.1, 0.01, 0.08],
      [0.2, 0.4, 0.02, 0.08],
      [0.5, 0.25, 0.015, 0.04],
    ];

    const experiments: InitialRateExperiment[] = design.map(([A, B, Cat, Inh], idx) => ({
      experimentId: `Run-${idx + 1}`,
      concentrations: { A, B, Cat, Inh, Solvent: 10.0 },
      initialRate: kAppTrue * Math.pow(A, 1.0) * Math.pow(B, 0.5) * Math.pow(Cat, 1.0) * Math.pow(Inh, -1.0),
    }));

    const fit = fitPowerLawInitialRates(experiments);

    expect(fit.heldConstantSpecies).toEqual(["Solvent"]);
    expect(fit.rateConstant).toBeCloseTo(kAppTrue, 11);
    expect(fit.partialOrders.A).toBeCloseTo(1.0, 11);
    expect(fit.partialOrders.B).toBeCloseTo(0.5, 11);
    expect(fit.partialOrders.Cat).toBeCloseTo(1.0, 11);
    expect(fit.partialOrders.Inh).toBeCloseTo(-1.0, 11);
    expect(fit.overallOrder).toBeCloseTo(1.5, 11);
    expect(fit.logSpaceRSquared).toBeCloseTo(1, 12);
    expect(fit.rateSpaceRSquared).toBeCloseTo(1, 12);
    expect(fit.meanAbsolutePercentageError).toBeLessThan(1e-9);
    expect(fit.designConditionNumber).toBeLessThan(30);
    expect(fit.rateConstantUnits).toBe("M^-0.5 s^-1");

    const inhEst = fit.speciesEstimates.find((s) => s.species === "Inh");
    expect(inhEst?.nearestCanonicalOrder).toBe(-1);
    const bEst = fit.speciesEstimates.find((s) => s.species === "B");
    expect(bEst?.nearestCanonicalOrder).toBe(0.5);
  });

  it("computes exact Student-t 95% CIs, p-values, and joint Arrhenius activation energy on noisy multi-T experiments", () => {
    const preExpTrue = 2.5e8;
    const eaTrueJ = 52000; // 52.0 kJ/mol
    const R = 8.31446261815324;

    const runs: Array<{ A: number; B: number; T: number; logNoise: number }> = [
      { A: 0.1, B: 0.1, T: 300, logNoise: 0.012 },
      { A: 0.3, B: 0.1, T: 300, logNoise: -0.014 },
      { A: 0.1, B: 0.3, T: 300, logNoise: 0.009 },
      { A: 0.3, B: 0.3, T: 315, logNoise: -0.011 },
      { A: 0.2, B: 0.1, T: 315, logNoise: 0.015 },
      { A: 0.1, B: 0.4, T: 315, logNoise: -0.008 },
      { A: 0.4, B: 0.2, T: 330, logNoise: -0.013 },
      { A: 0.1, B: 0.2, T: 330, logNoise: 0.011 },
      { A: 0.3, B: 0.4, T: 330, logNoise: 0.007 },
      { A: 0.2, B: 0.3, T: 345, logNoise: -0.012 },
      { A: 0.4, B: 0.1, T: 345, logNoise: 0.010 },
      { A: 0.4, B: 0.4, T: 345, logNoise: -0.006 },
    ];

    const experiments: InitialRateExperiment[] = runs.map((r, i) => ({
      experimentId: `T-${i + 1}`,
      concentrations: { A: r.A, B: r.B },
      temperatureK: r.T,
      initialRate:
        preExpTrue *
        Math.exp(-eaTrueJ / (R * r.T)) *
        Math.pow(r.A, 1.0) *
        Math.pow(r.B, 2.0) *
        Math.exp(r.logNoise),
    }));

    const fit = fitPowerLawInitialRates(experiments, { includeArrheniusTemperature: true });

    expect(fit.degreesOfFreedom).toBe(8); // 12 runs - 4 params (lnA, alpha_A, alpha_B, Ea)
    expect(fit.partialOrders.A).toBeCloseTo(1.0, 1);
    expect(fit.partialOrders.B).toBeCloseTo(2.0, 1);
    expect(fit.overallOrder).toBeCloseTo(3.0, 1);
    expect(fit.overallOrderStandardError).toBeGreaterThan(0);
    expect(fit.overallOrderCi95[0]).toBeLessThan(3.0);
    expect(fit.overallOrderCi95[1]).toBeGreaterThan(3.0);

    expect(fit.arrhenius).toBeDefined();
    expect(fit.arrhenius!.activationEnergyKJPerMol).toBeCloseTo(52.0, 0);
    expect(fit.arrhenius!.activationEnergyCi95KJPerMol[0]).toBeLessThan(52.0);
    expect(fit.arrhenius!.activationEnergyCi95KJPerMol[1]).toBeGreaterThan(52.0);
    expect(fit.smearingAdjustedRateConstant).toBeGreaterThanOrEqual(fit.rateConstant);

    for (const est of fit.speciesEstimates) {
      expect(est.pValue).toBeLessThan(1e-6);
      expect(est.ci95[0]).toBeLessThan(est.order);
      expect(est.ci95[1]).toBeGreaterThan(est.order);
    }
  });

  it("rejects rank-deficient collinear initial-rate designs and invalid physical inputs", () => {
    // [B] = 2.5 * [A] in every experiment -> strictly collinear in log-space (ln B = ln 2.5 + ln A)
    const collinearExperiments: InitialRateExperiment[] = [
      { concentrations: { A: 0.1, B: 0.25 }, initialRate: 0.01 },
      { concentrations: { A: 0.2, B: 0.5 }, initialRate: 0.04 },
      { concentrations: { A: 0.4, B: 1.0 }, initialRate: 0.16 },
      { concentrations: { A: 0.8, B: 2.0 }, initialRate: 0.64 },
    ];

    expect(() => fitPowerLawInitialRates(collinearExperiments)).toThrow(/Rank-deficient|Singular/i);

    // Underdetermined: 2 runs for 2 varying species (requires >= 3 runs)
    const underdetermined: InitialRateExperiment[] = [
      { concentrations: { A: 0.1, B: 0.2 }, initialRate: 0.01 },
      { concentrations: { A: 0.3, B: 0.5 }, initialRate: 0.09 },
    ];
    expect(() => fitPowerLawInitialRates(underdetermined)).toThrow(/Insufficient experiments/i);

    // Negative concentration in integrated rate law
    expect(() =>
      fitIntegratedRateLaws([
        { time: 0, concentration: 1.0 },
        { time: 5, concentration: -0.1 },
        { time: 10, concentration: 0.2 },
      ]),
    ).toThrow(/Invalid concentration/i);
  });
});
