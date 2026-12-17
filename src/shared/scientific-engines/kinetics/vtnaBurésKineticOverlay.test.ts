import { describe, expect, it } from "vitest";
import {
  analyzeRpkaSameExcess,
  computeGeneralizedVtnaTimeScale,
  computeRpkaGraphicalRateProfile,
  computeVtnaNormalizedTimeAxis,
  evaluateVtnaCollapseOverlap,
  optimizeVtnaReactionOrders,
  type VtnaKineticRunInput,
} from "./vtnaBurésKineticOverlay.js";

/**
 * Deterministic RK4 ODE integrator for generating exact reference kinetic trajectories
 * dξ/dt = rateFn([A], [B], [P], [cat], t) for ν_A A + ν_B B -> ν_P P.
 */
function simulateBatchReactionRk4(params: {
  readonly runId: string;
  readonly initialAM: number;
  readonly initialBM?: number;
  readonly initialCatM?: number;
  readonly initialPM?: number;
  readonly nuA?: number;
  readonly nuB?: number;
  readonly nuP?: number;
  readonly tEnd: number;
  readonly sampleCount: number;
  readonly subStepsPerInterval?: number;
  readonly catAtTime?: (t: number) => number;
  readonly rateExtentPerTime: (state: {
    readonly aM: number;
    readonly bM: number;
    readonly pM: number;
    readonly catM: number;
    readonly t: number;
    readonly extentM: number;
  }) => number;
}): VtnaKineticRunInput {
  const nuA = params.nuA ?? 1;
  const nuB = params.nuB ?? 1;
  const nuP = params.nuP ?? 1;
  const a0 = params.initialAM;
  const b0 = params.initialBM ?? 0;
  const p0 = params.initialPM ?? 0;
  const cat0 = params.initialCatM ?? 1;
  const subSteps = params.subStepsPerInterval ?? 30;

  const time: number[] = [0];
  const substrateAM: number[] = [a0];
  const productPM: number[] = [p0];
  const catProfileM: number[] = [params.catAtTime ? params.catAtTime(0) : cat0];

  let xi = 0;
  let t = 0;
  const dtSample = params.tEnd / (params.sampleCount - 1);
  const h = dtSample / subSteps;

  const evalRate = (xiVal: number, tVal: number): number => {
    const aM = Math.max(0, a0 - nuA * xiVal);
    const bM = params.initialBM !== undefined ? Math.max(0, b0 - nuB * xiVal) : 1;
    const pM = p0 + nuP * xiVal;
    const catM = params.catAtTime ? params.catAtTime(tVal) : cat0;
    if (aM <= 0 || (params.initialBM !== undefined && bM <= 0)) {
      return 0;
    }
    return params.rateExtentPerTime({ aM, bM, pM, catM, t: tVal, extentM: xiVal });
  };

  for (let s = 1; s < params.sampleCount; s++) {
    for (let m = 0; m < subSteps; m++) {
      const k1 = evalRate(xi, t);
      const k2 = evalRate(xi + 0.5 * h * k1, t + 0.5 * h);
      const k3 = evalRate(xi + 0.5 * h * k2, t + 0.5 * h);
      const k4 = evalRate(xi + h * k3, t + h);
      xi += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      t += h;
    }
    const tExact = s * dtSample;
    const aM = Math.max(0, a0 - nuA * xi);
    const pM = p0 + nuP * xi;
    time.push(tExact);
    substrateAM.push(aM);
    productPM.push(pM);
    catProfileM.push(params.catAtTime ? params.catAtTime(tExact) : cat0);
  }

  return {
    runId: params.runId,
    time,
    substrateAM,
    productPM,
    initialAM: a0,
    initialBM: params.initialBM,
    initialCatM: params.catAtTime ? undefined : params.initialCatM,
    catProfileM: params.catAtTime ? catProfileM : undefined,
    initialPM: p0,
    stoichiometry: { nuA, nuB, nuP },
  };
}

describe("vtnaBurésKineticOverlay — Burés VTNA & Blackmond RPKA engine", () => {
  it("computes exact trapezoidal Burés normalized time τ_n, non-unit stoichiometry mass balance, and generalized N-species integrals", () => {
    // 2 A + 1 B -> 2 P with exact hand-checkable 3-point profile
    const time = [0, 2, 6];
    const substrateAM = [1.0, 0.8, 0.4]; // Δ[A] = 0, 0.2, 0.6 => ξ = 0, 0.1, 0.3 => [B] = 0.9, 0.8, 0.6
    const res = computeVtnaNormalizedTimeAxis({
      runId: "HandCheck",
      time,
      substrateAM,
      initialBM: 0.9,
      initialCatM: 0.04,
      stoichiometry: { nuA: 2, nuB: 1, nuP: 2 },
      orders: { alpha: 2, beta: 1, gamma: 0.5 },
    });

    // Excess e = [B]_0 - (nuB/nuA)*[A]_0 = 0.9 - 0.5 * 1.0 = 0.4 M
    expect(res.excessM).toBeCloseTo(0.4, 12);
    expect(res.points[1]!.substrateBM).toBeCloseTo(0.8, 12);
    expect(res.points[2]!.substrateBM).toBeCloseTo(0.6, 12);
    expect(res.points[2]!.productPM).toBeCloseTo(0.6, 12);
    expect(res.points[2]!.extentM).toBeCloseTo(0.3, 12);

    // Step 1 (dt = 2): A_mid = 0.9, B_mid = 0.85, cat^0.5 = 0.2 => 0.9^2 * 0.85 * 0.2 * 2 = 0.2754
    const tau1 = 0.9 * 0.9 * 0.85 * 0.2 * 2;
    // Step 2 (dt = 4): A_mid = 0.6, B_mid = 0.70, cat^0.5 = 0.2 => 0.6^2 * 0.70 * 0.2 * 4 = 0.2016
    const tau2 = tau1 + 0.6 * 0.6 * 0.7 * 0.2 * 4;
    expect(res.points[0]!.normalizedTimeTau).toBe(0);
    expect(res.points[1]!.normalizedTimeTau).toBeCloseTo(tau1, 12);
    expect(res.points[2]!.normalizedTimeTau).toBeCloseTo(tau2, 12);

    // Generalized N-species integrator with an inhibiting ligand [L]^-1 matches identically when [L]=1
    const genTau = computeGeneralizedVtnaTimeScale(time, [
      { name: "A", concentrationM: substrateAM, order: 2 },
      { name: "B", concentrationM: [0.9, 0.8, 0.6], order: 1 },
      { name: "cat", concentrationM: 0.04, order: 0.5 },
      { name: "ligand", concentrationM: [0.2, 0.2, 0.2], order: 0 },
    ]);
    expect(genTau[2]).toBeCloseTo(tau2, 12);

    // Input validation
    expect(() =>
      computeVtnaNormalizedTimeAxis({
        time: [0, 2, 2],
        substrateAM: [1.0, 0.8, 0.6],
        orders: { alpha: 1 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeVtnaNormalizedTimeAxis({
        time: [0, 1, 2],
        productPM: [0, 0.6, 1.2], // exceeds initialAM = 1.0
        initialAM: 1.0,
        orders: { alpha: 1 },
      }),
    ).toThrow(RangeError);
  });

  it("recovers 3D reaction orders (α=1, β=1, γ=1) and intrinsic k_obs across 4 different-excess & catalyst runs", () => {
    const trueK = 0.35; // M^-2 min^-1
    const configs = [
      { id: "Run-Std", a0: 1.0, b0: 1.2, cat0: 0.02, tEnd: 120 },
      { id: "Run-LowA", a0: 0.55, b0: 1.2, cat0: 0.02, tEnd: 120 },
      { id: "Run-HighB", a0: 1.0, b0: 2.0, cat0: 0.02, tEnd: 85 },
      { id: "Run-HighCat", a0: 1.0, b0: 1.2, cat0: 0.045, tEnd: 60 },
    ];

    const runs = configs.map((cfg) =>
      simulateBatchReactionRk4({
        runId: cfg.id,
        initialAM: cfg.a0,
        initialBM: cfg.b0,
        initialCatM: cfg.cat0,
        tEnd: cfg.tEnd,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, bM, catM }) => trueK * aM * bM * catM,
      }),
    );

    // Wrong orders fail to overlay
    const wrongEval = evaluateVtnaCollapseOverlap(runs, { alpha: 2, beta: 0, gamma: 1 });
    expect(wrongEval.collapseRSquared).toBeLessThan(0.8);

    const opt = optimizeVtnaReactionOrders(runs);
    expect(opt.canonicalOrders).toEqual({ alpha: 1, beta: 1, gamma: 1 });
    expect(opt.optimalOrders.alpha).toBeCloseTo(1.0, 2);
    expect(opt.optimalOrders.beta).toBeCloseTo(1.0, 2);
    expect(opt.optimalOrders.gamma).toBeCloseTo(1.0, 2);
    expect(opt.collapseRSquared).toBeGreaterThan(0.99995);
    expect(opt.observedRateConstant).toBeCloseTo(trueK, 3);
    expect(opt.optimalEvaluation.rateConstantRsdPercent).toBeLessThan(0.15);
  });

  it("identifies off-cycle catalyst dimer resting state (γ=0.5), 2nd-order substrate (α=2), and zero-order co-reagent (β=0)", () => {
    const trueK = 0.8;
    const runs = [
      simulateBatchReactionRk4({
        runId: "Dimer-1",
        initialAM: 1.0,
        initialBM: 1.2,
        initialCatM: 0.01,
        tEnd: 30,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, catM }) => trueK * aM * aM * Math.sqrt(catM),
      }),
      simulateBatchReactionRk4({
        runId: "Dimer-2-4xCat",
        initialAM: 1.0,
        initialBM: 1.2,
        initialCatM: 0.04,
        tEnd: 16,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, catM }) => trueK * aM * aM * Math.sqrt(catM),
      }),
      simulateBatchReactionRk4({
        runId: "Dimer-3-LowA",
        initialAM: 0.6,
        initialBM: 1.2,
        initialCatM: 0.01,
        tEnd: 45,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, catM }) => trueK * aM * aM * Math.sqrt(catM),
      }),
      simulateBatchReactionRk4({
        runId: "Dimer-4-HighB",
        initialAM: 1.0,
        initialBM: 2.4,
        initialCatM: 0.01,
        tEnd: 30,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, catM }) => trueK * aM * aM * Math.sqrt(catM),
      }),
    ];

    const opt = optimizeVtnaReactionOrders(runs);
    expect(opt.canonicalOrders).toEqual({ alpha: 2, beta: 0, gamma: 0.5 });
    expect(opt.optimalOrders.alpha).toBeCloseTo(2.0, 2);
    expect(opt.optimalOrders.beta).toBeCloseTo(0.0, 2);
    expect(opt.optimalOrders.gamma).toBeCloseTo(0.5, 2);
    expect(opt.collapseRSquared).toBeGreaterThan(0.9999);
    expect(opt.observedRateConstant).toBeCloseTo(trueK, 2);

    // Monomeric catalyst hypothesis (γ = 1) must show markedly inferior collapse R²
    const monomerEval = evaluateVtnaCollapseOverlap(runs, { alpha: 2, beta: 0, gamma: 1 });
    expect(monomerEval.collapseRSquared).toBeLessThan(0.93);
  });

  it("collapses profiles with in-situ time-decaying active catalyst concentration [cat](t) (Burés 2016 time-resolved catalyst VTNA)", () => {
    const trueK = 1.2;
    const runSlowDecay = simulateBatchReactionRk4({
      runId: "InSituCat-SlowDecay",
      initialAM: 1.0,
      tEnd: 40,
      sampleCount: 45,
      catAtTime: (t) => 0.015 * Math.exp(-0.02 * t),
      rateExtentPerTime: ({ aM, catM }) => trueK * aM * catM,
    });
    const runFastDecay = simulateBatchReactionRk4({
      runId: "InSituCat-FastDecay",
      initialAM: 0.7,
      tEnd: 25,
      sampleCount: 45,
      catAtTime: (t) => 0.06 * Math.exp(-0.08 * t),
      rateExtentPerTime: ({ aM, catM }) => trueK * aM * catM,
    });

    // Ignoring catalyst normalization (γ = 0) fails completely
    const unnormalizedCat = evaluateVtnaCollapseOverlap(
      [runSlowDecay, runFastDecay],
      { alpha: 1, beta: 0, gamma: 0 },
    );
    expect(unnormalizedCat.collapseRSquared).toBeLessThan(0.6);

    const opt = optimizeVtnaReactionOrders([runSlowDecay, runFastDecay]);
    expect(opt.identifiability.hasSubstrateB).toBe(false);
    expect(opt.canonicalOrders).toEqual({ alpha: 1, beta: 0, gamma: 1 });
    expect(opt.optimalOrders.alpha).toBeCloseTo(1.0, 2);
    expect(opt.optimalOrders.gamma).toBeCloseTo(1.0, 2);
    expect(opt.collapseRSquared).toBeGreaterThan(0.9999);
    expect(opt.observedRateConstant).toBeCloseTo(trueK, 2);
  });

  it("succeeds on partial 1D nonlinear master-curve VTNA for Michaelis–Menten saturation kinetics without power-law linearity", () => {
    const kCat = 2.4;
    const kM = 0.18;
    const run1 = simulateBatchReactionRk4({
      runId: "MM-Cat-5mM",
      initialAM: 1.0,
      initialCatM: 0.005,
      tEnd: 170,
      sampleCount: 45,
      rateExtentPerTime: ({ aM, catM }) => (kCat * catM * aM) / (kM + aM),
    });
    const run2 = simulateBatchReactionRk4({
      runId: "MM-Cat-15mM",
      initialAM: 1.0,
      initialCatM: 0.015,
      tEnd: 56,
      sampleCount: 45,
      rateExtentPerTime: ({ aM, catM }) => (kCat * catM * aM) / (kM + aM),
    });

    // Optimize ONLY catalyst order γ while keeping α = 0, β = 0 so ξ(τ_cat) is genuinely curved
    const opt = optimizeVtnaReactionOrders([run1, run2], {
      fixedOrders: { alpha: 0, beta: 0 },
    });

    expect(opt.canonicalOrders.gamma).toBe(1);
    expect(opt.optimalOrders.gamma).toBeCloseTo(1.0, 2);
    expect(opt.collapseRSquared).toBeGreaterThan(0.9999);
    // Confirm the collapsed master curve is genuinely nonlinear (bends into completion asymptote)
    expect(opt.optimalEvaluation.masterLinearRSquared).toBeLessThan(0.92);
  });

  it("maintains order accuracy on sparse noisy HPLC aliquot profiles without numerical-derivative blow-up", () => {
    const trueK = 0.42;
    const baseConfigs = [
      { id: "Noisy-1", a0: 1.0, b0: 1.2, cat0: 0.02, tEnd: 100, phase: 0.3 },
      { id: "Noisy-2", a0: 0.6, b0: 1.2, cat0: 0.02, tEnd: 100, phase: 1.4 },
      { id: "Noisy-3", a0: 1.0, b0: 1.9, cat0: 0.02, tEnd: 75, phase: 2.5 },
      { id: "Noisy-4", a0: 1.0, b0: 1.2, cat0: 0.04, tEnd: 55, phase: 3.7 },
    ];

    const noisyRuns: VtnaKineticRunInput[] = baseConfigs.map((cfg) => {
      const clean = simulateBatchReactionRk4({
        runId: cfg.id,
        initialAM: cfg.a0,
        initialBM: cfg.b0,
        initialCatM: cfg.cat0,
        tEnd: cfg.tEnd,
        sampleCount: 18,
        rateExtentPerTime: ({ aM, bM, catM }) => trueK * aM * bM * catM,
      });

      // Add deterministic zero-mean ±1.8% aliquot measurement jitter on interior points
      const noisyA = clean.substrateAM!.map((aVal, idx) => {
        if (idx === 0) return aVal;
        const relNoise = 0.018 * Math.sin(idx * 2.39996 + cfg.phase);
        return Math.min(cfg.a0, Math.max(1e-4, aVal * (1 + relNoise)));
      });

      return {
        runId: cfg.id,
        time: clean.time,
        substrateAM: noisyA,
        initialAM: cfg.a0,
        initialBM: cfg.b0,
        initialCatM: cfg.cat0,
      };
    });

    const opt = optimizeVtnaReactionOrders(noisyRuns);
    expect(opt.canonicalOrders).toEqual({ alpha: 1, beta: 1, gamma: 1 });
    expect(Math.abs(opt.optimalOrders.alpha - 1.0)).toBeLessThan(0.08);
    expect(Math.abs(opt.optimalOrders.beta - 1.0)).toBeLessThan(0.08);
    expect(Math.abs(opt.optimalOrders.gamma - 1.0)).toBeLessThan(0.08);
    expect(opt.collapseRSquared).toBeGreaterThan(0.99);
    expect(Math.abs(opt.observedRateConstant - trueK) / trueK).toBeLessThan(0.03);
  });

  it("recovers negative reaction order (β = -1) under inhibiting co-substrate / ligand excess", () => {
    const trueK = 0.5;
    const runs = [
      simulateBatchReactionRk4({
        runId: "Inhib-LowB",
        initialAM: 0.6,
        initialBM: 0.9,
        initialCatM: 0.02,
        tEnd: 110,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, bM, catM }) => (trueK * aM * catM) / bM,
      }),
      simulateBatchReactionRk4({
        runId: "Inhib-HighB",
        initialAM: 0.6,
        initialBM: 1.8,
        initialCatM: 0.02,
        tEnd: 220,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, bM, catM }) => (trueK * aM * catM) / bM,
      }),
      simulateBatchReactionRk4({
        runId: "Inhib-HighA-HighCat",
        initialAM: 1.0,
        initialBM: 1.5,
        initialCatM: 0.04,
        tEnd: 85,
        sampleCount: 45,
        rateExtentPerTime: ({ aM, bM, catM }) => (trueK * aM * catM) / bM,
      }),
    ];

    const opt = optimizeVtnaReactionOrders(runs);
    expect(opt.canonicalOrders).toEqual({ alpha: 1, beta: -1, gamma: 1 });
    expect(opt.optimalOrders.alpha).toBeCloseTo(1.0, 2);
    expect(opt.optimalOrders.beta).toBeCloseTo(-1.0, 2);
    expect(opt.optimalOrders.gamma).toBeCloseTo(1.0, 2);
    expect(opt.collapseRSquared).toBeGreaterThan(0.9998);
    expect(opt.observedRateConstant).toBeCloseTo(trueK, 2);
  });

  it("disambiguates robust catalysis, product inhibition, catalyst deactivation, and autocatalysis via Blackmond RPKA Same-Excess protocol", () => {
    // Shared excess e = [B]_0 - [A]_0 = 0.25 M:
    // High run: [A]_0 = 1.00 M, [B]_0 = 1.25 M, [cat]_0 = 0.01 M
    // Low run:  [A]_0 = 0.60 M, [B]_0 = 0.85 M, [cat]_0 = 0.01 M (40 pre-match turnovers, [P]_match = 0.40 M)
    const kIntrinsic = 1.5;

    // (a) Ideal robust catalyst & kinetically innocent product
    const idealHigh = simulateBatchReactionRk4({
      runId: "SE-Ideal-High",
      initialAM: 1.0,
      initialBM: 1.25,
      initialCatM: 0.01,
      tEnd: 140,
      sampleCount: 50,
      rateExtentPerTime: ({ aM, bM, catM }) => kIntrinsic * catM * aM * bM,
    });
    const idealLow = simulateBatchReactionRk4({
      runId: "SE-Ideal-Low",
      initialAM: 0.6,
      initialBM: 0.85,
      initialCatM: 0.01,
      tEnd: 120,
      sampleCount: 50,
      rateExtentPerTime: ({ aM, bM, catM }) => kIntrinsic * catM * aM * bM,
    });

    const idealDiag = analyzeRpkaSameExcess({ run1: idealHigh, run2: idealLow });
    expect(idealDiag.excessHighRunM).toBeCloseTo(0.25, 10);
    expect(idealDiag.excessLowRunM).toBeCloseTo(0.25, 10);
    expect(idealDiag.preMatchTurnovers).toBeCloseTo(40, 10);
    expect(idealDiag.productAccumulatedAtMatchM).toBeCloseTo(0.4, 10);
    expect(idealDiag.overlayRSquared).toBeGreaterThan(0.9998);
    expect(idealDiag.diagnosis).toBe("catalyst_robust_no_product_effect");

    // (b) Competitive product inhibition: rate = k * [cat] * [A] * [B] / (1 + K_P * [P]), K_P = 4.5 M^-1
    const kProdInhib = 4.5;
    const inhibHigh = simulateBatchReactionRk4({
      runId: "SE-ProdInhib-High",
      initialAM: 1.0,
      initialBM: 1.25,
      initialCatM: 0.01,
      tEnd: 260,
      sampleCount: 55,
      rateExtentPerTime: ({ aM, bM, pM, catM }) =>
        (kIntrinsic * catM * aM * bM) / (1 + kProdInhib * pM),
    });
    const inhibLow = simulateBatchReactionRk4({
      runId: "SE-ProdInhib-Low",
      initialAM: 0.6,
      initialBM: 0.85,
      initialCatM: 0.01,
      tEnd: 220,
      sampleCount: 55,
      rateExtentPerTime: ({ aM, bM, pM, catM }) =>
        (kIntrinsic * catM * aM * bM) / (1 + kProdInhib * pM),
    });
    const inhibProductSpiked = simulateBatchReactionRk4({
      runId: "SE-ProdInhib-Spiked",
      initialAM: 0.6,
      initialBM: 0.85,
      initialPM: 0.4, // spiked with exact [P] accumulated at match!
      initialCatM: 0.01,
      tEnd: 220,
      sampleCount: 55,
      rateExtentPerTime: ({ aM, bM, pM, catM }) =>
        (kIntrinsic * catM * aM * bM) / (1 + kProdInhib * pM),
    });

    const inhibDisambiguated = analyzeRpkaSameExcess({
      run1: inhibHigh,
      run2: inhibLow,
      productSpikedRun: inhibProductSpiked,
    });
    expect(inhibDisambiguated.overlayRSquared).toBeLessThan(0.88);
    expect(inhibDisambiguated.meanSignedSubstrateDiffM).toBeGreaterThan(0);
    expect(inhibDisambiguated.spikedVsAgedOverlayRSquared!).toBeGreaterThan(0.999);
    expect(inhibDisambiguated.diagnosis).toBe("product_inhibition");

    // (c) Turnover-induced catalyst deactivation (product innocent: adding [P]_0 = 0.4 M does not slow fresh catalyst)
    const deactHigh = simulateBatchReactionRk4({
      runId: "SE-Deact-High",
      initialAM: 1.0,
      initialBM: 1.25,
      initialCatM: 0.01,
      tEnd: 260,
      sampleCount: 55,
      rateExtentPerTime: ({ aM, bM, catM, extentM }) =>
        kIntrinsic * catM * Math.exp(-1.8 * extentM) * aM * bM,
    });
    const deactLow = simulateBatchReactionRk4({
      runId: "SE-Deact-Low",
      initialAM: 0.6,
      initialBM: 0.85,
      initialCatM: 0.01,
      tEnd: 220,
      sampleCount: 55,
      rateExtentPerTime: ({ aM, bM, catM, extentM }) =>
        kIntrinsic * catM * Math.exp(-1.8 * extentM) * aM * bM,
    });
    const deactProductSpiked = simulateBatchReactionRk4({
      runId: "SE-Deact-Spiked",
      initialAM: 0.6,
      initialBM: 0.85,
      initialPM: 0.4,
      initialCatM: 0.01,
      tEnd: 220,
      sampleCount: 55,
      rateExtentPerTime: ({ aM, bM, catM, extentM }) =>
        kIntrinsic * catM * Math.exp(-1.8 * extentM) * aM * bM,
    });

    const deactDisambiguated = analyzeRpkaSameExcess({
      run1: deactHigh,
      run2: deactLow,
      productSpikedRun: deactProductSpiked,
    });
    expect(deactDisambiguated.spikedVsFreshOverlayRSquared!).toBeGreaterThan(0.999);
    expect(deactDisambiguated.diagnosis).toBe("catalyst_deactivation");

    // (d) Product-promoted autocatalytic acceleration + mismatched excess rejection
    const autocatHigh = simulateBatchReactionRk4({
      runId: "SE-Autocat-High",
      initialAM: 1.0,
      initialBM: 1.25,
      initialCatM: 0.01,
      tEnd: 110,
      sampleCount: 50,
      rateExtentPerTime: ({ aM, bM, pM, catM }) => kIntrinsic * catM * (1 + 3.0 * pM) * aM * bM,
    });
    const autocatLow = simulateBatchReactionRk4({
      runId: "SE-Autocat-Low",
      initialAM: 0.6,
      initialBM: 0.85,
      initialCatM: 0.01,
      tEnd: 110,
      sampleCount: 50,
      rateExtentPerTime: ({ aM, bM, pM, catM }) => kIntrinsic * catM * (1 + 3.0 * pM) * aM * bM,
    });
    const autocatDiag = analyzeRpkaSameExcess({ run1: autocatHigh, run2: autocatLow });
    expect(autocatDiag.meanSignedSubstrateDiffM).toBeLessThan(0);
    expect(autocatDiag.diagnosis).toBe("catalyst_activation_or_autocatalysis");

    expect(() =>
      analyzeRpkaSameExcess({
        run1: idealHigh,
        run2: { ...idealLow, initialBM: 1.1 }, // e = 0.50 M != 0.25 M
      }),
    ).toThrow(RangeError);
  });

  it("recovers instantaneous reaction rate and TOF vs [A] via Savitzky–Golay RPKA graphical rate equation on non-uniform grids", () => {
    // Non-uniform aliquot sampling times for 1st-order decay [A](t) = [A]_0 * exp(-k_eff * t)
    const kIntrinsic = 2.5; // M^-1 min^-1 => TOF([A]) = kIntrinsic * [A]
    const cat0 = 0.02;
    const kEff = kIntrinsic * cat0; // 0.05 min^-1
    const a0 = 1.0;
    const time = [0, 1, 2, 3.2, 4.5, 6, 7.8, 9.8, 12, 14.5, 17, 19.8, 22.8, 26, 29.5];
    const substrateAM = time.map((t) => a0 * Math.exp(-kEff * t));

    const profile = computeRpkaGraphicalRateProfile(
      {
        runId: "RPKA-SavGol",
        time,
        substrateAM,
        initialCatM: cat0,
      },
      { windowSize: 3, catalystOrderGamma: 1 },
    );

    expect(profile.points).toHaveLength(time.length);
    // Check interior points against analytical TOF = kIntrinsic * [A](t) (< 0.5% truncation error)
    for (let i = 1; i < time.length - 1; i++) {
      const pt = profile.points[i]!;
      const exactTof = kIntrinsic * pt.substrateAM;
      expect(Math.abs(pt.normalizedRateOverCat! - exactTof) / exactTof).toBeLessThan(0.005);
    }

    // Exact polynomial reproduction: quadratic [A](t) = 1.0 - 0.025*t + 0.00015*t^2 on non-uniform times
    const quadA = time.map((t) => 1.0 - 0.025 * t + 0.00015 * t * t);
    const quadProfile = computeRpkaGraphicalRateProfile(
      { runId: "RPKA-ExactQuad", time, substrateAM: quadA, initialCatM: 0.01 },
      { windowSize: 5, catalystOrderGamma: 1 },
    );
    for (let i = 0; i < time.length; i++) {
      const t = time[i]!;
      const exactRate = 0.025 - 0.0003 * t;
      expect(quadProfile.points[i]!.rateMPerTime).toBeCloseTo(exactRate, 11);
    }
  });
});
