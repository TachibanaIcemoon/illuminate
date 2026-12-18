import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  findOptimalReactionTime,
  integrateReactionNetwork,
} from "../../../shared/scientific-engines/kinetics/rk45ReactionNetworkOde";
import {
  analyzeRpkaSameExcess,
  optimizeVtnaReactionOrders,
  type VtnaKineticRunInput,
} from "../../../shared/scientific-engines/kinetics/vtnaBurésKineticOverlay";
import {
  fitHammettCorrelation,
  fitTaftCorrelation,
  getSubstituentSigma,
  predictHammettResponse,
} from "../../../shared/scientific-engines/kinetics/hammettLferBreakpoint";
import {
  analyzePhotoredoxMarcusEt,
  computeMarcusLevichJortnerRate,
  scanMarcusParabola,
} from "../../../shared/scientific-engines/kinetics/marcusPhotoredoxEt";
import {
  evaluateSurfaceRateLaw,
  selectSurfaceRateLawModel,
  suggestDiscriminatingConditions,
} from "../../../shared/scientific-engines/kinetics/surfaceRateLawModelSelect";
import {
  analyzeThreeStepAbCatalyticCycle,
} from "../../../shared/scientific-engines/kinetics/microkineticDegreeRateControl";
import {
  classifyInhibitionMode,
  fitHillEquation,
  fitMichaelisMenten,
} from "../../../shared/scientific-engines/kinetics/michaelisMentenHill";
import {
  evaluateIntegratedConcentration,
  fitIntegratedRateLaws,
  fitPowerLawInitialRates,
} from "../../../shared/scientific-engines/kinetics/reactionOrderPowerLaw";
import {
  computeEquilibriumConversion,
  fitVanTHoff,
} from "../../../shared/scientific-engines/kinetics/vanTHoffEquilibrium";
import {
  compareSolidStateKineticModels,
  evaluateProutTompkins,
} from "../../../shared/scientific-engines/kinetics/solidStateAvramiAutocat";
import {
  AdvancedKineticsMechanismPanel,
  type AdvancedKineticsSubTab,
} from "./AdvancedKineticsMechanismPanel";

function assertCleanLiquidGlassSecurity(html: string): void {
  const lower = html.toLowerCase();
  expect(lower).not.toContain("<kbd");
  expect(lower).not.toContain("<svg");
  expect(html).toContain("rgba(37,99,235,0.16)");
}

describe("AdvancedKineticsMechanismPanel — 5-Sub-Tab SSR & 10-Engine Kinetics Suite", () => {
  it("1. renders Sub-Tab 1 (RK45 Reaction Network & Optimal Quench t_opt) in SSR with data-URI SVG and collapsible mode", () => {
    const html = renderToStaticMarkup(createElement(AdvancedKineticsMechanismPanel, {}));
    assertCleanLiquidGlassSecurity(html);

    expect(html).toContain('data-testid="advanced-kinetics-mechanism-panel"');
    expect(html).toContain('data-testid="panel-rk45-network"');
    expect(html).toContain('data-testid="rk45-topt-value"');
    expect(html).toContain('data-testid="rk45-trajectory-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("HMF");
    expect(html).toContain("DFF");

    const collapsedHtml = renderToStaticMarkup(
      createElement(AdvancedKineticsMechanismPanel, { defaultCollapsed: true }),
    );
    assertCleanLiquidGlassSecurity(collapsedHtml);
    expect(collapsedHtml).toContain("Expand Workbench");
    expect(collapsedHtml).not.toContain('data-testid="panel-rk45-network"');
  });

  it("2. renders Sub-Tab 2 (Burés VTNA & Blackmond RPKA Same-Excess) in SSR with order optimizer & saturation companion", () => {
    const html = renderToStaticMarkup(
      createElement(AdvancedKineticsMechanismPanel, { initialTab: "vtna-rpka" }),
    );
    assertCleanLiquidGlassSecurity(html);

    expect(html).toContain('data-testid="panel-vtna-rpka"');
    expect(html).toContain('data-testid="vtna-optimal-orders"');
    expect(html).toContain('data-testid="rpka-overlay-r2"');
    expect(html).toContain('data-testid="rpka-diagnosis-banner"');
    expect(html).toContain('data-testid="vtna-overlay-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("Catalyst Robust");
    expect(html).toContain("competitive");
  });

  it("3. renders Sub-Tab 3 (Hammett / Taft LFER & van 't Hoff Equilibrium X_eq) in SSR with V-shaped breakpoint detection", () => {
    const html = renderToStaticMarkup(
      createElement(AdvancedKineticsMechanismPanel, { initialTab: "hammett-vanthoff" }),
    );
    assertCleanLiquidGlassSecurity(html);

    expect(html).toContain('data-testid="panel-hammett-vanthoff"');
    expect(html).toContain('data-testid="hammett-rho-value"');
    expect(html).toContain('data-testid="hammett-breakpoint-status"');
    expect(html).toContain("Break at σ =");
    expect(html).toContain('data-testid="vanthoff-xeq-value"');
    expect(html).toContain('data-testid="hammett-lfer-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
  });

  it("4. renders Sub-Tab 4 (Marcus Photoredox Electron-Transfer & Inverted-Region Analyzer) in SSR with parabola data-URI SVG", () => {
    const html = renderToStaticMarkup(
      createElement(AdvancedKineticsMechanismPanel, { initialTab: "marcus-photoredox" }),
    );
    assertCleanLiquidGlassSecurity(html);

    expect(html).toContain('data-testid="panel-marcus-photoredox"');
    expect(html).toContain('data-testid="marcus-dgp-value"');
    expect(html).toContain('data-testid="marcus-regime-badge"');
    expect(html).toContain("NORMAL");
    expect(html).toContain('data-testid="marcus-parabola-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
  });

  it("5. renders Sub-Tab 5 (LH/ER/MvK AICc Selector & Campbell Microkinetic DRC X_RC) in SSR across all 5 sub-tab IDs", () => {
    const allTabs: readonly AdvancedKineticsSubTab[] = [
      "rk45-network",
      "vtna-rpka",
      "hammett-vanthoff",
      "marcus-photoredox",
      "surface-drc",
    ];
    for (const tab of allTabs) {
      const tabHtml = renderToStaticMarkup(
        createElement(AdvancedKineticsMechanismPanel, { initialTab: tab }),
      );
      assertCleanLiquidGlassSecurity(tabHtml);
      expect(tabHtml).toContain(`data-testid="panel-${tab}"`);
    }

    const drcHtml = renderToStaticMarkup(
      createElement(AdvancedKineticsMechanismPanel, { initialTab: "surface-drc" }),
    );
    expect(drcHtml).toContain('data-testid="surface-best-model"');
    expect(drcHtml).toContain("Langmuir-Hinshelwood (Dual-Site Competitive)");
    expect(drcHtml).toContain('data-testid="drc-tof-value"');
    expect(drcHtml).toContain('data-testid="drc-sum-xrc"');
    expect(drcHtml).toContain("Σ X_RC = 1.0000");
    expect(drcHtml).toContain('data-testid="drc-coverage-svg-img"');
  });

  it("6. executes RK45 optimal quench t_opt, integrated reaction-order comparison, and solid-state topochemical discrimination", () => {
    const sol = integrateReactionNetwork({
      species: ["A", "B", "C"],
      initialConcentrations: { A: 1.0, B: 0, C: 0 },
      reactions: [
        { id: "A_to_B", reactants: { A: 1 }, products: { B: 1 }, kForward: 0.2 },
        { id: "B_to_C", reactants: { B: 1 }, products: { C: 1 }, kForward: 0.05 },
      ],
      tEnd: 40,
      optimization: { targetSpecies: "B", reactantSpecies: "A", primaryObjective: "yield" },
    });

    // Exact analytical t_opt for A -k1-> B -k2-> C: ln(k1 / k2) / (k1 - k2)
    const analyticalTOpt = Math.log(0.2 / 0.05) / (0.2 - 0.05);
    expect(sol.optimization?.tOpt).toBeCloseTo(analyticalTOpt, 4);

    const reusedOpt = findOptimalReactionTime(sol, {
      targetSpecies: "B",
      primaryObjective: "yield_selectivity_product",
    });
    expect(reusedOpt.tOpt).toBeLessThan(analyticalTOpt);

    // 2nd-order decay integrated rate-law selector
    const decayPts = [0, 5, 10, 20, 40, 80].map((t) => ({
      time: t,
      concentration: evaluateIntegratedConcentration(t, 2, 0.08, 0.5),
    }));
    const orderCmp = fitIntegratedRateLaws(decayPts, { fixedC0: 0.5 });
    expect(orderCmp.bestFixedOrderModel.modelId).toBe("2nd");
    expect(orderCmp.secondOrder.rateConstant).toBeCloseTo(0.08, 4);

    // Prout-Tompkins autocatalytic solid-state discriminator
    const ptCurve = [0, 8, 16, 24, 32, 40, 50, 65].map((t) => ({
      time: t,
      alpha: evaluateProutTompkins(t, 0.16, 28),
    }));
    const solidCmp = compareSolidStateKineticModels(ptCurve);
    expect(solidCmp.bestModel).toBe("prout_tompkins");
    expect(solidCmp.proutTompkins.tMax).toBeCloseTo(28, 2);
  });

  it("7. executes Burés VTNA half-order dimer discovery, Blackmond RPKA same-excess, power-law initial rates, enzyme inhibition, Hammett/Taft LFER, and van 't Hoff X_eq", () => {
    // 1. Half-order dimer catalyst VTNA (r = k * [A]^1 * [cat]^0.5 => [A](t) = [A]0 * exp(-k * [cat]^0.5 * t))
    const kTrue = 0.25;
    const buildHalfCatRun = (id: string, a0: number, cat0: number): VtnaKineticRunInput => {
      const time = [0, 4, 8, 14, 22, 32, 45, 60];
      return {
        runId: id,
        time,
        substrateAM: time.map((t) => a0 * Math.exp(-kTrue * Math.sqrt(cat0) * t)),
        initialCatM: cat0,
      };
    };
    const vtna = optimizeVtnaReactionOrders([
      buildHalfCatRun("Cat-8mM", 0.2, 0.008),
      buildHalfCatRun("Cat-2mM", 0.14, 0.002),
      buildHalfCatRun("Cat-0.5mM", 0.2, 0.0005),
    ]);
    expect(vtna.canonicalOrders.alpha).toBe(1);
    expect(vtna.canonicalOrders.gamma).toBe(0.5);
    expect(vtna.collapseRSquared).toBeGreaterThan(0.999);

    // 2. Blackmond RPKA Same-Excess (robust catalyst invariance)
    const timeGrid = [0, 3, 6, 10, 15, 22, 30, 40];
    const simulateBimol = (a0: number, b0: number): number[] => {
      const e = b0 - a0;
      const kEff = 0.35;
      return timeGrid.map((t) => (e * a0) / ((a0 + e) * Math.exp(kEff * e * t) - a0));
    };
    const rpka = analyzeRpkaSameExcess({
      run1: { runId: "High", time: timeGrid, substrateAM: simulateBimol(0.2, 0.3), initialBM: 0.3, initialCatM: 0.005 },
      run2: { runId: "Low", time: timeGrid, substrateAM: simulateBimol(0.12, 0.22), initialBM: 0.22, initialCatM: 0.005 },
    });
    expect(rpka.diagnosis).toBe("catalyst_robust_no_product_effect");
    expect(rpka.overlayRSquared).toBeGreaterThan(0.999);

    // 3. Initial-rate multivariate power-law & enzyme inhibition
    const pLaw = fitPowerLawInitialRates([
      { concentrations: { A: 0.1, B: 0.1 }, initialRate: 0.02 * 0.1 * 0.01 },
      { concentrations: { A: 0.2, B: 0.1 }, initialRate: 0.02 * 0.2 * 0.01 },
      { concentrations: { A: 0.1, B: 0.3 }, initialRate: 0.02 * 0.1 * 0.09 },
      { concentrations: { A: 0.3, B: 0.2 }, initialRate: 0.02 * 0.3 * 0.04 },
    ]);
    expect(pLaw.partialOrders.A).toBeCloseTo(1.0, 4);
    expect(pLaw.partialOrders.B).toBeCloseTo(2.0, 4);

    const sGrid = [10, 25, 50, 100, 200];
    const mm = fitMichaelisMenten(
      sGrid.map((s) => ({ substrateConcentration: s, velocity: (80 * s) / (25 + s) })),
      { enzymeConcentration: 0.04 },
    );
    expect(mm.vmax).toBeCloseTo(80, 3);
    expect(mm.km).toBeCloseTo(25, 3);
    expect(mm.kcat).toBeCloseTo(2000, 2);

    const hill = fitHillEquation(
      sGrid.map((s) => ({ substrateConcentration: s, velocity: (90 * s * s) / (900 + s * s) })),
    );
    expect(hill.nHill).toBeCloseTo(2.0, 2);
    expect(hill.cooperativity).toBe("positive");

    const inh = classifyInhibitionMode({
      control: sGrid.map((s) => ({ substrateConcentration: s, velocity: (80 * s) / (25 + s) })),
      inhibited: [
        {
          inhibitorConcentration: 25,
          points: sGrid.map((s) => ({
            substrateConcentration: s,
            velocity: (80 * s) / (25 * (1 + 25 / 12.5) + s),
          })),
        },
      ],
    });
    expect(inh.mode).toBe("competitive");
    expect(inh.ki!).toBeCloseTo(12.5, 2);

    // 4. Hammett V-shaped breakpoint + Brown-Okamoto sigma_plus + Taft + van 't Hoff X_eq
    const subs = ["NMe2", "NH2", "OMe", "Me", "H", "Cl", "CF3", "CN", "NO2"];
    const sigmaPlusFit = fitHammettCorrelation(
      subs.map((sub) => ({
        substituent: sub,
        log10K: -4.2 * getSubstituentSigma(sub, "sigma_plus") - 1.0,
      })),
      { sigmaScale: "auto" },
    );
    expect(sigmaPlusFit.selectedScale).toBe("sigma_plus");
    expect(sigmaPlusFit.rho).toBeCloseTo(-4.2, 3);
    expect(predictHammettResponse(sigmaPlusFit, "H").predictedLog10K).toBeCloseTo(-1.0, 3);

    const taft = fitTaftCorrelation([
      { substituent: "H", log10K: 2.0 * 0.49 + 0.8 * 1.24 },
      { substituent: "Me", log10K: 0 },
      { substituent: "iPr", log10K: 2.0 * -0.19 + 0.8 * -0.47 },
      { substituent: "tBu", log10K: 2.0 * -0.3 + 0.8 * -1.54 },
      { substituent: "CH2Cl", log10K: 2.0 * 1.05 + 0.8 * -0.24 },
    ]);
    expect(taft.rhoStar).toBeCloseTo(2.0, 3);
    expect(taft.deltaSteric).toBeCloseTo(0.8, 3);

    const vanFit = fitVanTHoff([
      { temperatureK: 300, lnKeq: 4.2 },
      { temperatureK: 350, lnKeq: 1.8 },
      { temperatureK: 400, lnKeq: 0.0 },
    ]);
    expect(vanFit.deltaH0KJPerMol).toBeLessThan(-35);
    const xEq = computeEquilibriumConversion({
      temperatureK: 400,
      pressureBar: 1.0,
      thermo: vanFit,
      species: [
        { symbol: "A", nu: -1, initialMoles: 1, phase: "gas" },
        { symbol: "B", nu: 1, initialMoles: 0, phase: "gas" },
      ],
    });
    expect(xEq.conversion).toBeCloseTo(0.5, 2);
  });

  it("8. executes Marcus inverted-region MLJ vibronic tunneling, surface rate-law AICc selection, and Campbell microkinetic DRC sum rule", () => {
    // 1. Deep Marcus inverted region in THF
    const pet = analyzePhotoredoxMarcusEt({
      donorOxidationPotentialV: 0.35,
      acceptorReductionPotentialV: -0.25,
      excitationEnergyEv: 2.35,
      donorRadiusAngstrom: 4.2,
      acceptorRadiusAngstrom: 4.2,
      separationAngstrom: 8.6,
      solvent: "THF",
      lambdaInnerEv: 0.28,
      electronicCouplingEv: 0.008,
      excitedLifetimeNs: 24,
      quencherConcentrationM: 0.1,
    });
    expect(pet.marcusEt.isInvertedRegion).toBe(true);
    expect(pet.marcusEt.marcusRegime).toBe("inverted");

    const mlj = computeMarcusLevichJortnerRate({
      deltaGEv: pet.rehmWeller.deltaGPetEv,
      lambdaOuterEv: pet.reorganization.lambdaOuterEv,
      lambdaInnerEv: pet.reorganization.lambdaInnerEv,
      vibrationalQuantumEv: 0.18,
      electronicCouplingEv: 0.008,
    });
    expect(mlj.quantumEnhancementRatio).toBeGreaterThan(20);
    expect(mlj.dominantVibrationalQuantumN).toBeGreaterThanOrEqual(2);

    const scan = scanMarcusParabola({
      lambdaEv: pet.reorganization.lambdaEv,
      electronicCouplingEv: 0.008,
      minDeltaGEv: -2.0,
      maxDeltaGEv: 0.2,
      numPoints: 25,
    });
    expect(scan.optimalDeltaGEv).toBeCloseTo(-pet.reorganization.lambdaEv, 5);

    // 2. Mars-van Krevelen AICc surface rate-law model selection & Box-Hill discriminating suggestion
    const mvkData = [0.2, 0.6, 1.5, 3.2].flatMap((pA) =>
      [0.25, 1.0, 3.0].map((pB) => ({
        pA,
        pB,
        rate: evaluateSurfaceRateLaw("mars-van-krevelen", pA, pB, { kRed: 2.5, kOx: 4.0 }),
      })),
    );
    const surfSel = selectSurfaceRateLawModel(mvkData);
    expect(surfSel.bestModel.mechanism).toBe("mars-van-krevelen");
    expect(surfSel.bestModel.rSquared).toBeGreaterThan(0.9999);

    const nextDesign = suggestDiscriminatingConditions(surfSel, {
      pAMin: 0.1,
      pAMax: 4.0,
      pBMin: 0.1,
      pBMax: 4.0,
      gridSteps: 11,
    });
    expect(nextDesign.weightedDivergence).toBeGreaterThanOrEqual(0);

    // 3. Campbell Microkinetic Degree of Rate Control sum rule
    const drc = analyzeThreeStepAbCatalyticCycle({
      k1Forward: 30,
      k1Reverse: 10,
      k2Forward: 1.8,
      k2Reverse: 0.3,
      k3Forward: 2.2,
      k3Reverse: 0.2,
      pressureA: 1.0,
      pressureB: 0.08,
      ea1ForwardKjPerMol: 16,
      ea1ReverseKjPerMol: 44,
      ea2ForwardKjPerMol: 65,
      ea2ReverseKjPerMol: 75,
      ea3ForwardKjPerMol: 62,
      ea3ReverseKjPerMol: 24,
    });
    expect(drc.steadyState.converged).toBe(true);
    expect(drc.sumRuleSatisfied).toBe(true);
    expect(drc.sumXRc).toBeCloseTo(1.0, 4);
    expect(drc.apparentActivationEnergyKjPerMol).not.toBeNull();
  });
});
