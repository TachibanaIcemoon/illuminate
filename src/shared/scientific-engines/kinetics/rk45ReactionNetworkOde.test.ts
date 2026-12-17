import { describe, expect, it } from "vitest";
import {
  UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K,
  buildStoichiometricMatrix,
  computeReactionRates,
  findOptimalReactionTime,
  integrateReactionNetwork,
  type ReactionStep,
} from "./rk45ReactionNetworkOde.js";

describe("rk45ReactionNetworkOde — Adaptive Dormand-Prince RK45 Batch Reaction Network Integrator", () => {
  it("1. matches exact analytical concentration profiles and tOpt for consecutive A -> B -> C (k1 != k2)", () => {
    const cA0 = 1.5;
    const k1 = 0.8;
    const k2 = 0.25;
    const sampleTimes = [0, 0.2, 0.5, 1.0, 2.0, 4.0, 8.0, 15.0];

    const sol = integrateReactionNetwork({
      species: ["A", "B", "C"],
      initialConcentrations: { A: cA0 },
      reactions: [
        { id: "A_to_B", reactants: { A: 1 }, products: { B: 1 }, kForward: k1 },
        { id: "B_to_C", reactants: { B: 1 }, products: { C: 1 }, kForward: k2 },
      ],
      tEnd: 15.0,
      solver: { rtol: 1e-10, atol: 1e-13, sampleTimes },
      optimization: { targetSpecies: "B", reactantSpecies: "A" },
    });

    for (const pt of sol.profile) {
      const exactA = cA0 * Math.exp(-k1 * pt.t);
      const exactB =
        (cA0 * k1 * (Math.exp(-k1 * pt.t) - Math.exp(-k2 * pt.t))) / (k2 - k1);
      const exactC = cA0 - exactA - exactB;

      expect(pt.concentrations.A).toBeCloseTo(exactA, 9);
      expect(pt.concentrations.B).toBeCloseTo(exactB, 9);
      expect(pt.concentrations.C).toBeCloseTo(exactC, 9);
      expect(
        pt.concentrations.A! + pt.concentrations.B! + pt.concentrations.C!
      ).toBeCloseTo(cA0, 12);
    }

    const exactTOpt = Math.log(k2 / k1) / (k2 - k1);
    const exactMaxYield = Math.pow(k1 / k2, k2 / (k2 - k1));
    const opt = sol.optimization!;

    expect(opt.tOpt).toBeCloseTo(exactTOpt, 8);
    expect(opt.yieldOptimum.yield).toBeCloseTo(exactMaxYield, 9);
    expect(opt.yieldOptimum.targetConcentration).toBeCloseTo(
      cA0 * exactMaxYield,
      9
    );
    // At interior yield peak, dC_B/dt = k1*C_A - k2*C_B = 0
    expect(Math.abs(opt.yieldOptimum.targetNetRate)).toBeLessThan(1e-8);
    // Fundamental identity: Yield = Conversion * Selectivity
    expect(
      opt.yieldOptimum.conversion * opt.yieldOptimum.selectivity
    ).toBeCloseTo(opt.yieldOptimum.yield, 10);
  });

  it("2. handles degenerate equal-rate series reaction A -> B -> C (k1 == k2) without singularity", () => {
    const cA0 = 2.0;
    const k = 0.6;

    const sol = integrateReactionNetwork({
      initialConcentrations: { A: cA0, B: 0, C: 0 },
      reactions: [
        { reactants: { A: 1 }, products: { B: 1 }, kForward: k },
        { reactants: { B: 1 }, products: { C: 1 }, kForward: k },
      ],
      tEnd: 12.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
      optimization: { targetSpecies: "B" },
    });

    const tProbe = 2.5;
    const probe = sol.evaluateAt(tProbe);
    const exactA = cA0 * Math.exp(-k * tProbe);
    const exactB = cA0 * k * tProbe * Math.exp(-k * tProbe);
    const exactC = cA0 - exactA - exactB;

    expect(probe.concentrations.A).toBeCloseTo(exactA, 8);
    expect(probe.concentrations.B).toBeCloseTo(exactB, 8);
    expect(probe.concentrations.C).toBeCloseTo(exactC, 8);

    // Confluent limit: t_opt = 1/k, Y_max = exp(-1), X(t_opt) = 1 - exp(-1)
    const opt = sol.optimization!;
    expect(opt.tOpt).toBeCloseTo(1 / k, 8);
    expect(opt.yieldOptimum.yield).toBeCloseTo(Math.exp(-1), 9);
    expect(opt.yieldOptimum.conversion).toBeCloseTo(1 - Math.exp(-1), 8);
    expect(opt.yieldOptimum.selectivity).toBeCloseTo(
      Math.exp(-1) / (1 - Math.exp(-1)),
      8
    );
  });

  it("3. integrates 4-species HMF -> DFF -> FFCA -> FDCA oxidation cascade matching Bateman equations and optimizes DFF & FFCA", () => {
    const c0 = 0.1; // mol/L HMF
    const k1 = 1.2; // HMF -> DFF (h^-1)
    const k2 = 0.7; // DFF -> FFCA (h^-1)
    const k3 = 0.25; // FFCA -> FDCA (h^-1)

    const sol = integrateReactionNetwork({
      species: ["HMF", "DFF", "FFCA", "FDCA"],
      initialConcentrations: { HMF: c0 },
      reactions: [
        { id: "HMF_ox", reactants: { HMF: 1 }, products: { DFF: 1 }, kForward: k1 },
        { id: "DFF_ox", reactants: { DFF: 1 }, products: { FFCA: 1 }, kForward: k2 },
        { id: "FFCA_ox", reactants: { FFCA: 1 }, products: { FDCA: 1 }, kForward: k3 },
      ],
      tEnd: 20.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
    });

    // Verify 4-species Bateman analytical solution across multiple timestamps
    for (const t of [0.1, 0.8, 1.8, 3.5, 8.0, 16.0]) {
      const pt = sol.evaluateAt(t);
      const cHmf = c0 * Math.exp(-k1 * t);
      const cDff =
        (c0 * k1 * (Math.exp(-k1 * t) - Math.exp(-k2 * t))) / (k2 - k1);
      const cFfca =
        c0 *
        k1 *
        k2 *
        (Math.exp(-k1 * t) / ((k2 - k1) * (k3 - k1)) +
          Math.exp(-k2 * t) / ((k1 - k2) * (k3 - k2)) +
          Math.exp(-k3 * t) / ((k1 - k3) * (k2 - k3)));
      const cFdca = c0 - cHmf - cDff - cFfca;

      expect(pt.concentrations.HMF).toBeCloseTo(cHmf, 9);
      expect(pt.concentrations.DFF).toBeCloseTo(cDff, 9);
      expect(pt.concentrations.FFCA).toBeCloseTo(cFfca, 9);
      expect(pt.concentrations.FDCA).toBeCloseTo(cFdca, 9);

      const totalCarbonMoles =
        pt.concentrations.HMF! +
        pt.concentrations.DFF! +
        pt.concentrations.FFCA! +
        pt.concentrations.FDCA!;
      expect(totalCarbonMoles).toBeCloseTo(c0, 13);
    }

    // Optimize both intermediates from the single integrated trajectory
    const dffOpt = findOptimalReactionTime(sol, {
      targetSpecies: "DFF",
      reactantSpecies: "HMF",
    });
    const ffcaOpt = findOptimalReactionTime(sol, {
      targetSpecies: "FFCA",
      reactantSpecies: "HMF",
    });

    const exactDffTOpt = Math.log(k2 / k1) / (k2 - k1);
    expect(dffOpt.tOpt).toBeCloseTo(exactDffTOpt, 8);
    expect(dffOpt.tOpt).toBeLessThan(ffcaOpt.tOpt);

    // At FFCA yield peak: k2 * [DFF] == k3 * [FFCA] (net rate = 0)
    expect(
      k2 * ffcaOpt.yieldOptimum.concentrations.DFF! -
        k3 * ffcaOpt.yieldOptimum.concentrations.FFCA!
    ).toBeCloseTo(0, 9);

    // Secondary intermediate FFCA has S(0+) = 0 and a strict interior selectivity peak
    // occurring strictly earlier than its yield peak (0 < tOpt_S < tOpt_Y)
    expect(ffcaOpt.selectivityOptimum.tOpt).toBeGreaterThan(0.1);
    expect(ffcaOpt.selectivityOptimum.tOpt).toBeLessThan(
      ffcaOpt.yieldOptimum.tOpt
    );
    // At interior selectivity maximum, instantaneous selectivity == integral selectivity
    expect(ffcaOpt.selectivityOptimum.instantaneousSelectivity).toBeCloseTo(
      ffcaOpt.selectivityOptimum.selectivity,
      7
    );
    // Combined Y*S optimum lies strictly between selectivity optimum and yield optimum
    expect(ffcaOpt.yieldSelectivityProductOptimum.tOpt).toBeGreaterThan(
      ffcaOpt.selectivityOptimum.tOpt
    );
    expect(ffcaOpt.yieldSelectivityProductOptimum.tOpt).toBeLessThan(
      ffcaOpt.yieldOptimum.tOpt
    );
  });

  it("4. solves 6-species branched dual-pathway HMF network with parallel humins side reaction", () => {
    const c0 = 0.25;
    const kDff = 0.9; // HMF -> DFF
    const kHmfca = 0.5; // HMF -> HMFCA
    const kHumins = 0.2; // HMF -> Humins (dead-end byproduct)
    const kDffToFfca = 0.6; // DFF -> FFCA
    const kHmfcaToFfca = 0.4; // HMFCA -> FFCA
    const kFfcaToFdca = 0.3; // FFCA -> FDCA
    const kTotalHmf = kDff + kHmfca + kHumins;

    const sol = integrateReactionNetwork({
      species: ["HMF", "DFF", "HMFCA", "FFCA", "FDCA", "Humins"],
      initialConcentrations: { HMF: c0 },
      reactions: [
        { reactants: { HMF: 1 }, products: { DFF: 1 }, kForward: kDff },
        { reactants: { HMF: 1 }, products: { HMFCA: 1 }, kForward: kHmfca },
        { reactants: { HMF: 1 }, products: { Humins: 1 }, kForward: kHumins },
        { reactants: { DFF: 1 }, products: { FFCA: 1 }, kForward: kDffToFfca },
        { reactants: { HMFCA: 1 }, products: { FFCA: 1 }, kForward: kHmfcaToFfca },
        { reactants: { FFCA: 1 }, products: { FDCA: 1 }, kForward: kFfcaToFdca },
      ],
      tEnd: 45.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
      optimization: { targetSpecies: "FFCA", reactantSpecies: "HMF" },
    });

    // Early branching selectivity at t = 0 matches k_branch / k_total
    const dffOpt = findOptimalReactionTime(sol, {
      targetSpecies: "DFF",
      reactantSpecies: "HMF",
      primaryObjective: "selectivity",
    });
    expect(dffOpt.tOpt).toBe(0);
    expect(dffOpt.selectivityOptimum.selectivity).toBeCloseTo(
      kDff / kTotalHmf,
      10
    );

    // Convergent FFCA peak stationarity: formation from both branches equals oxidation to FDCA
    const ffcaYieldOpt = sol.optimization!.yieldOptimum;
    const formationRate =
      kDffToFfca * ffcaYieldOpt.concentrations.DFF! +
      kHmfcaToFfca * ffcaYieldOpt.concentrations.HMFCA!;
    const consumptionRate = kFfcaToFdca * ffcaYieldOpt.concentrations.FFCA!;
    expect(formationRate).toBeCloseTo(consumptionRate, 9);

    // Asymptotic terminal yield partitioning between FDCA and Humins
    const finalC = sol.finalConcentrations;
    const sumAll = Object.values(finalC).reduce((acc, v) => acc + v, 0);
    expect(sumAll).toBeCloseTo(c0, 12);
    expect(finalC.Humins! / c0).toBeCloseTo(kHumins / kTotalHmf, 5);
    expect(finalC.FDCA! / c0).toBeCloseTo((kDff + kHmfca) / kTotalHmf, 4);
  });

  it("5. converges reversible elementary & bimolecular reactions to exact thermodynamic equilibrium", () => {
    // Part A: 1st-order reversible isomerization A <-> B
    const cA0 = 1.2;
    const cB0 = 0.3;
    const kf = 0.75;
    const kr = 0.25;
    const cAEq = ((cA0 + cB0) * kr) / (kf + kr);

    const rev1 = integrateReactionNetwork({
      initialConcentrations: { A: cA0, B: cB0 },
      reactions: [
        { reactants: { A: 1 }, products: { B: 1 }, kForward: kf, kReverse: kr },
      ],
      tEnd: 20.0,
    });

    for (const t of [0.3, 1.0, 2.5, 10.0]) {
      const pt = rev1.evaluateAt(t);
      const exactCA = cAEq + (cA0 - cAEq) * Math.exp(-(kf + kr) * t);
      expect(pt.concentrations.A).toBeCloseTo(exactCA, 8);
      expect(pt.concentrations.B).toBeCloseTo(cA0 + cB0 - exactCA, 8);
    }

    // Part B: Bimolecular esterification-type reversible A + B <-> C + D specified via K_eq
    const kForward = 0.4;
    const kEq = 4.0;
    const rev2 = integrateReactionNetwork({
      initialConcentrations: { A: 2.0, B: 1.5, C: 0.2, D: 0.1 },
      reactions: [
        {
          id: "esterification",
          reactants: { A: 1, B: 1 },
          products: { C: 1, D: 1 },
          kForward,
          equilibriumConstant: kEq,
        },
      ],
      tEnd: 40.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
    });

    const eq = rev2.finalConcentrations;
    const reactionQuotient = (eq.C! * eq.D!) / (eq.A! * eq.B!);
    expect(reactionQuotient).toBeCloseTo(kEq, 7);
    // Elemental / moiety conservation
    expect(eq.A! + eq.C!).toBeCloseTo(2.2, 12);
    expect(eq.B! + eq.D!).toBeCloseTo(1.6, 12);
  });

  it("6. matches closed-form nonlinear kinetics and locates interior selectivity peak in mixed-order parallel-series network", () => {
    const cA0 = 2.0;
    const k1 = 1.0; // A -> P (desired 1st-order)
    const k2 = 1.0; // 2 A -> U (undesired 2nd-order dimerization, -r_A2 = 2*k2*C_A^2)

    // Subcase 1: Pure parallel (k3 = 0) compared to exact Bernoulli closed-form solution
    const parallelSol = integrateReactionNetwork({
      species: ["A", "P", "U"],
      initialConcentrations: { A: cA0 },
      reactions: [
        { reactants: { A: 1 }, products: { P: 1 }, kForward: k1 },
        { reactants: { A: 2 }, products: { U: 1 }, kForward: k2 },
      ],
      tEnd: 5.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
    });

    for (const t of [0.1, 0.4, 1.0, 2.5, 5.0]) {
      const pt = parallelSol.evaluateAt(t);
      const exactCA =
        (k1 * cA0) /
        ((k1 + 2 * k2 * cA0) * Math.exp(k1 * t) - 2 * k2 * cA0);
      const exactCP =
        (k1 / (2 * k2)) *
        Math.log((k1 + 2 * k2 * cA0) / (k1 + 2 * k2 * exactCA));
      const exactCU = 0.5 * (cA0 - exactCA - exactCP);

      expect(pt.concentrations.A).toBeCloseTo(exactCA, 8);
      expect(pt.concentrations.P).toBeCloseTo(exactCP, 8);
      expect(pt.concentrations.U).toBeCloseTo(exactCU, 8);
    }

    // Verify stoichiometricFactor = 2 for dimer U so Y_P + Y_U == X_A
    const optP = findOptimalReactionTime(parallelSol, {
      targetSpecies: "P",
      reactantSpecies: "A",
    });
    const optU = findOptimalReactionTime(parallelSol, {
      targetSpecies: "U",
      reactantSpecies: "A",
      stoichiometricFactor: 2,
    });
    expect(optP.yieldOptimum.yield + optU.yieldOptimum.yield).toBeCloseTo(
      optP.yieldOptimum.conversion,
      9
    );

    // Subcase 2: Add slow degradation P -> W (k3 = 0.05) -> creates strict interior selectivity peak for P!
    const k3 = 0.05;
    const seriesParallelSol = integrateReactionNetwork({
      species: ["A", "P", "U", "W"],
      initialConcentrations: { A: cA0 },
      reactions: [
        { reactants: { A: 1 }, products: { P: 1 }, kForward: k1 },
        { reactants: { A: 2 }, products: { U: 1 }, kForward: k2 },
        { reactants: { P: 1 }, products: { W: 1 }, kForward: k3 },
      ],
      tEnd: 15.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
      optimization: {
        targetSpecies: "P",
        reactantSpecies: "A",
        primaryObjective: "selectivity",
      },
    });

    const sOpt = seriesParallelSol.optimization!;
    const initialSelectivity = k1 / (k1 + 2 * k2 * cA0); // 1 / (1 + 4) = 0.20
    expect(sOpt.tOpt).toBeGreaterThan(0.5);
    expect(sOpt.selectivityOptimum.selectivity).toBeGreaterThan(
      initialSelectivity + 0.1
    );
    expect(sOpt.selectivityOptimum.tOpt).toBeLessThan(sOpt.yieldOptimum.tOpt);
    expect(sOpt.selectivityOptimum.instantaneousSelectivity).toBeCloseTo(
      sOpt.selectivityOptimum.selectivity,
      7
    );
  });

  it("7. supports non-integer empirical power-law orders, catalytic modifiers, and Arrhenius temperature effects", () => {
    // Part A: Fractional 1.5-order decay catalyzed by non-consumed Cat^0.8
    const cA0 = 1.6;
    const cCat0 = 0.25;
    const k = 0.9;
    const kEff = k * Math.pow(cCat0, 0.8);

    const fracSol = integrateReactionNetwork({
      species: ["A", "P", "Cat"],
      initialConcentrations: { A: cA0, Cat: cCat0 },
      reactions: [
        {
          reactants: { A: 1 },
          products: { P: 1 },
          kForward: k,
          forwardOrders: { A: 1.5, Cat: 0.8 },
        },
      ],
      tEnd: 6.0,
      solver: { rtol: 1e-10, atol: 1e-13 },
    });

    for (const t of [0.5, 2.0, 6.0]) {
      const pt = fracSol.evaluateAt(t);
      const exactCA = Math.pow(Math.pow(cA0, -0.5) + 0.5 * kEff * t, -2);
      expect(pt.concentrations.A).toBeCloseTo(exactCA, 8);
      expect(pt.concentrations.P).toBeCloseTo(cA0 - exactCA, 8);
      expect(pt.concentrations.Cat).toBeCloseTo(cCat0, 13);
    }

    // Part B: Arrhenius temperature shift on A -> B -> C where Ea2 > Ea1
    const arrheniusSteps: readonly ReactionStep[] = [
      {
        id: "step1",
        reactants: { A: 1 },
        products: { B: 1 },
        arrheniusForward: {
          preExponential: 1e6,
          activationEnergyJPerMol: 45_000,
        },
      },
      {
        id: "step2",
        reactants: { B: 1 },
        products: { C: 1 },
        arrheniusForward: {
          preExponential: 5e8,
          activationEnergyJPerMol: 68_000,
        },
      },
    ];

    const lowT = integrateReactionNetwork({
      initialConcentrations: { A: 1.0, B: 0, C: 0 },
      reactions: arrheniusSteps,
      temperatureK: 350,
      tEnd: 50.0,
      optimization: { targetSpecies: "B" },
    });
    const highT = integrateReactionNetwork({
      initialConcentrations: { A: 1.0, B: 0, C: 0 },
      reactions: arrheniusSteps,
      temperatureK: 400,
      tEnd: 20.0,
      optimization: { targetSpecies: "B" },
    });

    const expectedK1At350 =
      1e6 * Math.exp(-45_000 / (UNIVERSAL_GAS_CONSTANT_J_PER_MOL_K * 350));
    expect(lowT.resolvedRateConstants[0]!.kForward).toBeCloseTo(
      expectedK1At350,
      10
    );
    // Higher T accelerates reactions (shorter tOpt) and favors higher-barrier over-oxidation (lower B peak yield)
    expect(highT.optimization!.tOpt).toBeLessThan(lowT.optimization!.tOpt);
    expect(highT.optimization!.yieldOptimum.yield).toBeLessThan(
      lowT.optimization!.yieldOptimum.yield
    );
  });

  it("8. enforces minConversionForSelectivity accurately and preserves adaptive stepping under custom sampleTimes", () => {
    const k1 = 0.5;
    const k2 = 0.2;
    const baseConfig = {
      initialConcentrations: { A: 1.0, B: 0, C: 0 },
      reactions: [
        { reactants: { A: 1 }, products: { B: 1 }, kForward: k1 },
        { reactants: { B: 1 }, products: { C: 1 }, kForward: k2 },
      ],
      tEnd: 10.0,
    };

    const nativeSol = integrateReactionNetwork(baseConfig);
    const sampledSol = integrateReactionNetwork({
      ...baseConfig,
      solver: { sampleTimes: [0, 0.37, 1.13, 2.71, 5.55, 10.0] },
    });

    // Dense output sampling does not alter the adaptive Dormand-Prince step sequence
    expect(sampledSol.diagnostics.acceptedSteps).toBe(
      nativeSol.diagnostics.acceptedSteps
    );
    expect(sampledSol.times).toEqual([0, 0.37, 1.13, 2.71, 5.55, 10.0]);
    expect(sampledSol.diagnostics.maxAcceptedStepSize).toBeGreaterThan(
      sampledSol.diagnostics.minAcceptedStepSize
    );

    // Since S_B(t) decreases monotonically with conversion in A -> B -> C,
    // optimizing selectivity subject to X_A >= 0.6 locates exact crossing X_A(t) = 0.6
    const minConv = 0.6;
    const constrainedOpt = findOptimalReactionTime(nativeSol, {
      targetSpecies: "B",
      reactantSpecies: "A",
      minConversionForSelectivity: minConv,
      primaryObjective: "selectivity",
    });

    const exactCrossingT = -Math.log(1 - minConv) / k1;
    expect(constrainedOpt.tOpt).toBeCloseTo(exactCrossingT, 8);
    expect(constrainedOpt.selectivityOptimum.conversion).toBeCloseTo(minConv, 8);
  });

  it("9. validates stoichiometry/rate utilities, zero-duration edge case, and rejects invalid inputs", () => {
    const species = ["HMF", "DFF", "FDCA"];
    const reactions: readonly ReactionStep[] = [
      { id: "r1", reactants: { HMF: 1 }, products: { DFF: 1 }, kForward: 2.0 },
      { id: "r2", reactants: { DFF: 1 }, products: { FDCA: 1 }, kForward: 0.5 },
    ];

    const nu = buildStoichiometricMatrix(species, reactions);
    expect(nu).toEqual([
      [-1, 0],
      [1, -1],
      [0, 1],
    ]);

    const rates = computeReactionRates(
      species,
      { HMF: 0.4, DFF: 0.2, FDCA: 0.1 },
      reactions
    );
    expect(rates.stepRates).toEqual([0.8, 0.1]);
    expect(rates.speciesRates.HMF).toBeCloseTo(-0.8, 12);
    expect(rates.speciesRates.DFF).toBeCloseTo(0.7, 12);
    expect(rates.speciesRates.FDCA).toBeCloseTo(0.1, 12);

    // Zero-duration integration tStart === tEnd
    const zeroSpan = integrateReactionNetwork({
      initialConcentrations: { HMF: 0.5, DFF: 0 },
      reactions,
      tStart: 2.0,
      tEnd: 2.0,
      optimization: { targetSpecies: "DFF", reactantSpecies: "HMF" },
    });
    expect(zeroSpan.diagnostics.acceptedSteps).toBe(0);
    expect(zeroSpan.optimization!.tOpt).toBe(2.0);

    // Invalid input rejections
    expect(() =>
      integrateReactionNetwork({
        initialConcentrations: { HMF: -0.1 },
        reactions,
        tEnd: 1,
      })
    ).toThrow(RangeError);

    expect(() =>
      integrateReactionNetwork({
        initialConcentrations: { HMF: 1 },
        reactions: [{ reactants: { HMF: 1 }, products: { DFF: 1 }, kForward: -1 }],
        tEnd: 1,
      })
    ).toThrow(RangeError);

    expect(() =>
      integrateReactionNetwork({
        initialConcentrations: { HMF: 1 },
        reactions,
        tStart: 5,
        tEnd: 2,
      })
    ).toThrow(RangeError);

    expect(() =>
      integrateReactionNetwork({
        initialConcentrations: { HMF: 1 },
        reactions: [
          {
            reactants: { HMF: 1 },
            products: { DFF: 1 },
            arrheniusForward: { preExponential: 10, activationEnergyJPerMol: 1000 },
          },
        ],
        tEnd: 1,
      })
    ).toThrow(RangeError);
  });
});
