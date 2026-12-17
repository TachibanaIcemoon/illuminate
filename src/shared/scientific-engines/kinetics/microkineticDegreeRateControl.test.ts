import { describe, expect, it } from 'vitest';
import {
  GAS_CONSTANT_KJ_PER_MOL_K,
  analyzeMicrokineticDegreeOfRateControl,
  analyzeThreeStepAbCatalyticCycle,
  solveSteadyStateCoverages,
} from './microkineticDegreeRateControl.js';

describe('microkineticDegreeRateControl', () => {
  it('matches exact closed-form coverages, TOF, X_RC, reaction order, and X_TRC for co-controlled 3-step cycle', () => {
    // A + * <-> A* -> B* -> B + *
    const k1 = 2.5;
    const kMinus1 = 1.2;
    const k2 = 0.8;
    const k3 = 1.6;
    const pA = 1.5;

    // Exact denominator D = k3*(k_-1 + k2) + k1*P_A*(k2 + k3) = 1.6*2.0 + 3.75*2.4 = 3.2 + 9.0 = 12.2
    const denom = k3 * (kMinus1 + k2) + k1 * pA * (k2 + k3);
    const expectedThetaStar = (k3 * (kMinus1 + k2)) / denom; // 16/61
    const expectedThetaA = (k1 * k3 * pA) / denom; // 30/61
    const expectedThetaB = (k1 * k2 * pA) / denom; // 15/61
    const expectedTof = (k1 * k2 * k3 * pA) / denom; // 24/61
    const expectedXRc1 = (k2 * k3) / denom; // 32/305
    const expectedXRc2 = (k3 * kMinus1 + k1 * k3 * pA) / denom; // 198/305
    const expectedXRc3 = (k1 * k2 * pA) / denom; // 75/305

    const res = analyzeThreeStepAbCatalyticCycle({
      k1Forward: k1,
      k1Reverse: kMinus1,
      k2Forward: k2,
      k3Forward: k3,
      pressureA: pA,
    });

    expect(res.steadyState.converged).toBe(true);
    expect(res.steadyState.totalSiteSum).toBeCloseTo(1, 13);
    expect(res.steadyState.freeSiteCoverage).toBeCloseTo(expectedThetaStar, 11);
    expect(res.steadyState.adsorbateCoverages['A*']).toBeCloseTo(expectedThetaA, 11);
    expect(res.steadyState.adsorbateCoverages['B*']).toBeCloseTo(expectedThetaB, 11);
    expect(res.steadyState.mariSpeciesId).toBe('A*');

    expect(res.tof).toBeCloseTo(expectedTof, 11);
    expect(res.xRcByStep['step1_adsorption_A']).toBeCloseTo(expectedXRc1, 8);
    expect(res.xRcByStep['step2_surface_reaction']).toBeCloseTo(expectedXRc2, 8);
    expect(res.xRcByStep['step3_desorption_B']).toBeCloseTo(expectedXRc3, 8);

    expect(res.sumXRc).toBeCloseTo(1, 9);
    expect(res.sumRuleSatisfied).toBe(true);
    expect(res.hasSingleRds).toBe(false);

    // Apparent order in A equals theta_* for this mechanism, and X_TRC,m = -theta_m
    expect(res.apparentReactionOrders['A']).toBeCloseTo(expectedThetaStar, 8);
    expect(res.thermodynamicRateControl['A*']).toBeCloseTo(-expectedThetaA, 8);
    expect(res.thermodynamicRateControl['B*']).toBeCloseTo(-expectedThetaB, 8);
  });

  it('identifies sole rate-determining step across adsorption-, surface-, and desorption-controlled regimes', () => {
    // 1. Adsorption-controlled regime (vacant surface MARI = *)
    const adsRds = analyzeThreeStepAbCatalyticCycle({
      k1Forward: 0.01,
      k1Reverse: 0.005,
      k2Forward: 500,
      k3Forward: 800,
      pressureA: 1.0,
    });
    expect(adsRds.rateDeterminingStepId).toBe('step1_adsorption_A');
    expect(adsRds.hasSingleRds).toBe(true);
    expect(adsRds.xRcByStep['step1_adsorption_A']).toBeGreaterThan(0.999);
    expect(adsRds.steadyState.mariSpeciesId).toBe('*');
    expect(adsRds.apparentReactionOrders['A']).toBeCloseTo(1.0, 3);
    expect(adsRds.sumXRc).toBeCloseTo(1, 8);

    // 2. Surface-reaction RDS with quasi-equilibrated Langmuir adsorption (K1 = 2, P_A = 1.5 => K1*P_A = 3)
    const surfRds = analyzeThreeStepAbCatalyticCycle({
      k1Forward: 2000,
      k1Reverse: 1000,
      k2Forward: 0.05,
      k3Forward: 3000,
      k3Reverse: 1500,
      pressureA: 1.5,
      pressureB: 0,
    });
    expect(surfRds.rateDeterminingStepId).toBe('step2_surface_reaction');
    expect(surfRds.hasSingleRds).toBe(true);
    expect(surfRds.xRcByStep['step2_surface_reaction']).toBeGreaterThan(0.999);
    expect(surfRds.steps[0].reversibility).toBeGreaterThan(0.999);
    expect(surfRds.steps[0].role).toBe('quasi-equilibrated');
    expect(surfRds.steadyState.adsorbateCoverages['A*']).toBeCloseTo(0.75, 4);
    expect(surfRds.steadyState.freeSiteCoverage).toBeCloseTo(0.25, 4);
    expect(surfRds.apparentReactionOrders['A']).toBeCloseTo(0.25, 4);
    expect(surfRds.sumXRc).toBeCloseTo(1, 8);

    // 3. Desorption-controlled (product-poisoned MARI = B*, zero-order in A)
    const desRds = analyzeThreeStepAbCatalyticCycle({
      k1Forward: 500,
      k1Reverse: 50,
      k2Forward: 500,
      k3Forward: 0.01,
      k3Reverse: 0.001,
      pressureA: 2.0,
      pressureB: 0,
    });
    expect(desRds.rateDeterminingStepId).toBe('step3_desorption_B');
    expect(desRds.hasSingleRds).toBe(true);
    expect(desRds.xRcByStep['step3_desorption_B']).toBeGreaterThan(0.999);
    expect(desRds.steadyState.mariSpeciesId).toBe('B*');
    expect(desRds.steadyState.adsorbateCoverages['B*']).toBeGreaterThan(0.999);
    expect(Math.abs(desRds.apparentReactionOrders['A'])).toBeLessThan(1e-3);
    expect(desRds.sumXRc).toBeCloseTo(1, 8);
  });

  it('satisfies Campbell sum rule, De Donder affinity sum, and elasticity split on a fully reversible cycle', () => {
    // K1 = 2, K2 = 3, K3 = 2 => K_overall = 12; P_A = 2, P_B = 3 => Q = 1.5 < 12
    const res = analyzeThreeStepAbCatalyticCycle({
      k1Forward: 4.0,
      k1Reverse: 2.0,
      k2Forward: 1.5,
      k2Reverse: 0.5,
      k3Forward: 3.0,
      k3Reverse: 1.5,
      pressureA: 2.0,
      pressureB: 3.0,
    });

    expect(res.steadyState.converged).toBe(true);
    expect(res.tof).toBeGreaterThan(0);

    // Steady-state flux continuity: r1 = r2 = r3 = TOF
    for (const step of res.steps) {
      expect(step.netRate).toBeCloseTo(res.tof, 11);
      expect(step.xRc).toBeCloseTo(
        step.forwardRateConstantElasticity + step.reverseRateConstantElasticity,
        7
      );
    }

    // Sum of elementary De Donder affinities equals overall reaction affinity ln(K_eq * P_A / P_B) = ln(8)
    const totalAffinityOverRt = res.steps.reduce((acc, s) => acc + s.affinityOverRt, 0);
    expect(totalAffinityOverRt).toBeCloseTo(Math.log(8), 10);

    expect(res.sumXRc).toBeCloseTo(1, 8);
    expect(res.sumRuleSatisfied).toBe(true);
    expect(res.apparentReactionOrders['A']).toBeGreaterThan(0);
    expect(res.apparentReactionOrders['B']).toBeLessThan(0);
  });

  it('verifies dead-end spectator poisoning has X_RC = 0 while X_TRC,m = -theta_m and alpha_I = -theta_I*', () => {
    const res = analyzeMicrokineticDegreeOfRateControl({
      adsorbedSpecies: ['A*', 'B*', 'I*'],
      fluidActivities: { A: 1.2, B: 0, I: 0.8 },
      targetProductId: 'B',
      steps: [
        {
          id: 'ads_A',
          reactants: { A: 1, '*': 1 },
          products: { 'A*': 1 },
          kForward: 5.0,
          kReverse: 2.0,
        },
        {
          id: 'surf_AB',
          reactants: { 'A*': 1 },
          products: { 'B*': 1 },
          kForward: 1.0,
          kReverse: 0.2,
        },
        {
          id: 'des_B',
          reactants: { 'B*': 1 },
          products: { B: 1, '*': 1 },
          kForward: 4.0,
          kReverse: 0,
        },
        {
          id: 'ads_inhibitor_I',
          reactants: { I: 1, '*': 1 },
          products: { 'I*': 1 },
          kForward: 50.0,
          kReverse: 10.0, // K_I = 5 => theta_I* / theta_* = K_I * P_I = 4
        },
      ],
    });

    expect(res.steadyState.converged).toBe(true);
    const inhibStep = res.steps.find((s) => s.id === 'ads_inhibitor_I')!;
    expect(Math.abs(inhibStep.netRate)).toBeLessThan(1e-12);
    expect(inhibStep.reversibility).toBeCloseTo(1, 11);
    expect(Math.abs(inhibStep.xRc)).toBeLessThan(1e-8);
    expect(inhibStep.role).toBe('quasi-equilibrated');

    // Equilibrium relation for dead-end poison: theta_I* = K_I * P_I * theta_* = 4 * theta_*
    const thetaStar = res.steadyState.freeSiteCoverage;
    const thetaI = res.steadyState.adsorbateCoverages['I*'];
    expect(thetaI).toBeCloseTo(4 * thetaStar, 10);

    // Single-site Stegelmann-Andreasen-Campbell identity: X_TRC,m = -theta_m for all adsorbates
    for (const sp of ['A*', 'B*', 'I*']) {
      expect(res.thermodynamicRateControl[sp]).toBeCloseTo(
        -res.steadyState.adsorbateCoverages[sp],
        7
      );
    }
    expect(res.apparentReactionOrders['I']).toBeCloseTo(-thetaI, 7);
    expect(res.sumXRc).toBeCloseTo(1, 8);
  });

  it('solves nonlinear dual-site Langmuir-Hinshelwood CO oxidation and satisfies multi-site X_TRC theorem', () => {
    // Step 1 (1 site): CO + * <-> CO*
    // Step 2 (2 sites): O2 + 2* <-> 2 O*
    // Step 3 (2 sites): CO* + O* -> CO2 + 2*
    const res = analyzeMicrokineticDegreeOfRateControl({
      adsorbedSpecies: ['CO*', 'O*'],
      fluidActivities: { CO: 1.0, O2: 0.5, CO2: 0 },
      targetProductId: 'CO2',
      steps: [
        {
          id: 'co_ads',
          reactants: { CO: 1, '*': 1 },
          products: { 'CO*': 1 },
          kForward: 40.0,
          kReverse: 2.0, // K_CO = 20 (strong CO binding => CO-poisoned regime)
        },
        {
          id: 'o2_dissoc_ads',
          reactants: { O2: 1, '*': 2 },
          products: { 'O*': 2 },
          kForward: 12.0,
          kReverse: 1.0,
        },
        {
          id: 'lh_oxidation',
          reactants: { 'CO*': 1, 'O*': 1 },
          products: { CO2: 1, '*': 2 },
          kForward: 25.0,
          kReverse: 0,
        },
      ],
    });

    expect(res.steadyState.converged).toBe(true);
    expect(res.steadyState.totalSiteSum).toBeCloseTo(1, 13);
    expect(res.steadyState.mariSpeciesId).toBe('CO*');
    expect(res.steadyState.adsorbateCoverages['CO*']).toBeGreaterThan(0.8);

    // Stoichiometric flux balance: r(co_ads) = 2 * r(o2_dissoc_ads) = r(lh_oxidation) = TOF
    const rCo = res.steps[0].netRate;
    const rO2 = res.steps[1].netRate;
    const rLh = res.steps[2].netRate;
    expect(rCo).toBeCloseTo(res.tof, 11);
    expect(2 * rO2).toBeCloseTo(res.tof, 11);
    expect(rLh).toBeCloseTo(res.tof, 11);

    // Self-poisoning by CO gives negative apparent CO order and positive O2 order
    expect(res.apparentReactionOrders['CO']).toBeLessThan(-0.5);
    expect(res.apparentReactionOrders['O2']).toBeGreaterThan(0.4);
    expect(res.sumXRc).toBeCloseTo(1, 8);

    // Exact multi-site Stegelmann-Andreasen-Campbell identity:
    // X_TRC,m = -theta_m * sum_i (S_i * X_RC,i), with S = [1, 2, 2]
    const weightedTransitionStateSites =
      1 * res.xRcByStep['co_ads'] +
      2 * res.xRcByStep['o2_dissoc_ads'] +
      2 * res.xRcByStep['lh_oxidation'];
    expect(res.thermodynamicRateControl['CO*']).toBeCloseTo(
      -res.steadyState.adsorbateCoverages['CO*'] * weightedTransitionStateSites,
      7
    );
    expect(res.thermodynamicRateControl['O*']).toBeCloseTo(
      -res.steadyState.adsorbateCoverages['O*'] * weightedTransitionStateSites,
      7
    );
  });

  it('detects negative X_RC (rate-inhibiting role) for a competing parallel side reaction while preserving sum(X_RC) = 1', () => {
    // A + * <-> A* (k1=2, k-1=1, P_A=1.5 => k1*P_A = 3)
    // A* -> P1 + * (k2=4, desired target product)
    // A* -> P2 + * (k3=2, competing side product)
    // Analytical D = 3 + 1 + 4 + 2 = 10 => theta_A* = 0.3, TOF_P1 = 1.2
    // X_RC,1 = (4+2)/10 = 0.6; X_RC,2 = (3+1+2)/10 = 0.6; X_RC,3 = -2/10 = -0.2
    const res = analyzeMicrokineticDegreeOfRateControl({
      adsorbedSpecies: ['A*'],
      fluidActivities: { A: 1.5 },
      targetProductId: 'P1',
      steps: [
        {
          id: 'ads_A',
          reactants: { A: 1, '*': 1 },
          products: { 'A*': 1 },
          kForward: 2.0,
          kReverse: 1.0,
        },
        {
          id: 'to_desired_P1',
          reactants: { 'A*': 1 },
          products: { P1: 1, '*': 1 },
          kForward: 4.0,
        },
        {
          id: 'to_side_P2',
          reactants: { 'A*': 1 },
          products: { P2: 1, '*': 1 },
          kForward: 2.0,
        },
      ],
    });

    expect(res.steadyState.adsorbateCoverages['A*']).toBeCloseTo(0.3, 12);
    expect(res.tof).toBeCloseTo(1.2, 12);
    expect(res.steps[0].netRate).toBeCloseTo(res.steps[1].netRate + res.steps[2].netRate, 12);

    expect(res.xRcByStep['ads_A']).toBeCloseTo(0.6, 8);
    expect(res.xRcByStep['to_desired_P1']).toBeCloseTo(0.6, 8);
    expect(res.xRcByStep['to_side_P2']).toBeCloseTo(-0.2, 8);
    expect(res.steps[2].role).toBe('rate-inhibiting');
    expect(res.sumXRc).toBeCloseTo(1.0, 9);
  });

  it('computes Mao-Campbell / Temkin apparent activation energy matching direct Arrhenius temperature differentiation', () => {
    const t0 = 500; // K
    const dT = 0.05; // K
    const ea1Fwd = 10; // kJ/mol
    const ea1Rev = 60; // kJ/mol => Delta H_ads = -50 kJ/mol (exothermic adsorption)
    const ea2Fwd = 85; // kJ/mol (surface RDS)
    const ea3Fwd = 25; // kJ/mol

    const k1Fwd0 = 5000;
    const k1Rev0 = 2500; // K1(500 K) = 2.0
    const k2Fwd0 = 0.02;
    const k3Fwd0 = 8000;
    const pA = 1.0;

    const base = analyzeThreeStepAbCatalyticCycle({
      k1Forward: k1Fwd0,
      k1Reverse: k1Rev0,
      k2Forward: k2Fwd0,
      k3Forward: k3Fwd0,
      pressureA: pA,
      ea1ForwardKjPerMol: ea1Fwd,
      ea1ReverseKjPerMol: ea1Rev,
      ea2ForwardKjPerMol: ea2Fwd,
      ea3ForwardKjPerMol: ea3Fwd,
    });

    const scaleK = (k0: number, eaKj: number, tempK: number): number =>
      k0 * Math.exp((-eaKj / GAS_CONSTANT_KJ_PER_MOL_K) * (1 / tempK - 1 / t0));

    const evalTofAtT = (tempK: number): number =>
      analyzeThreeStepAbCatalyticCycle({
        k1Forward: scaleK(k1Fwd0, ea1Fwd, tempK),
        k1Reverse: scaleK(k1Rev0, ea1Rev, tempK),
        k2Forward: scaleK(k2Fwd0, ea2Fwd, tempK),
        k3Forward: scaleK(k3Fwd0, ea3Fwd, tempK),
        pressureA: pA,
      }).tof;

    const tofPlus = evalTofAtT(t0 + dT);
    const tofMinus = evalTofAtT(t0 - dT);
    const invTPlus = 1 / (t0 + dT);
    const invTMinus = 1 / (t0 - dT);
    const numericalEApp =
      -GAS_CONSTANT_KJ_PER_MOL_K * ((Math.log(tofPlus) - Math.log(tofMinus)) / (invTPlus - invTMinus));

    // Temkin limit: E_app approx E_{a,2} + theta_* * Delta H_ads = 85 + (1/3)*(-50) = 68.333 kJ/mol
    const temkinApprox = ea2Fwd + base.steadyState.freeSiteCoverage * (ea1Fwd - ea1Rev);

    expect(base.apparentActivationEnergyKjPerMol).not.toBeNull();
    expect(base.apparentActivationEnergyKjPerMol!).toBeCloseTo(numericalEApp, 4);
    expect(base.apparentActivationEnergyKjPerMol!).toBeCloseTo(temkinApprox, 2);
  });

  it('converges accurately on a stiff 4-step catalytic cycle with 1e11 rate-constant span', () => {
    const res = analyzeMicrokineticDegreeOfRateControl({
      adsorbedSpecies: ['A*', 'B*', 'C*'],
      fluidActivities: { A: 2.0, C: 0.1 },
      targetProductId: 'C',
      steps: [
        {
          id: 'step1_fast_ads',
          reactants: { A: 1, '*': 1 },
          products: { 'A*': 1 },
          kForward: 1e8,
          kReverse: 5e7,
        },
        {
          id: 'step2_fast_isom',
          reactants: { 'A*': 1 },
          products: { 'B*': 1 },
          kForward: 4e7,
          kReverse: 8e7,
        },
        {
          id: 'step3_slow_rds',
          reactants: { 'B*': 1 },
          products: { 'C*': 1 },
          kForward: 1e-3,
          kReverse: 2e-4,
        },
        {
          id: 'step4_fast_des',
          reactants: { 'C*': 1 },
          products: { C: 1, '*': 1 },
          kForward: 2e8,
          kReverse: 1e7,
        },
      ],
    });

    expect(res.steadyState.converged).toBe(true);
    expect(res.steadyState.siteBalanceError).toBeLessThan(1e-13);
    expect(res.rateDeterminingStepId).toBe('step3_slow_rds');
    expect(res.xRcByStep['step3_slow_rds']).toBeGreaterThan(0.9999);
    expect(res.sumXRc).toBeCloseTo(1, 8);

    // For fast quasi-equilibrated steps with r_fwd ~ 5.7e7 s^-1, 1 IEEE-754 ULP is ~7.5e-9 s^-1
    for (const s of res.steps) {
      expect(s.netRate).toBeCloseTo(res.tof, 8);
    }
  });

  it('handles exact thermodynamic equilibrium gracefully and rejects invalid stoichiometry or parameters', () => {
    // K1 = 2, K2 = 3, K3 = 2 => K_eq = 12; P_A = 1, P_B = 12 => exact equilibrium (TOF = 0)
    const eqRes = analyzeThreeStepAbCatalyticCycle({
      k1Forward: 4,
      k1Reverse: 2,
      k2Forward: 3,
      k2Reverse: 1,
      k3Forward: 6,
      k3Reverse: 3,
      pressureA: 1,
      pressureB: 12,
    });
    expect(eqRes.steadyState.converged).toBe(true);
    expect(Math.abs(eqRes.tof)).toBeLessThan(1e-13);
    // Equilibrium coverages: theta_A/theta_* = 2, theta_B/theta_* = 6 => theta_* = 1/9, theta_A = 2/9, theta_B = 6/9
    expect(eqRes.steadyState.freeSiteCoverage).toBeCloseTo(1 / 9, 11);
    expect(eqRes.steadyState.adsorbateCoverages['A*']).toBeCloseTo(2 / 9, 11);
    expect(eqRes.steadyState.adsorbateCoverages['B*']).toBeCloseTo(6 / 9, 11);
    expect(eqRes.sumRuleSatisfied).toBe(false);
    expect(eqRes.warnings.length).toBeGreaterThan(0);

    // Site-conservation violation
    expect(() =>
      solveSteadyStateCoverages({
        adsorbedSpecies: ['A*'],
        fluidActivities: { A: 1 },
        steps: [
          {
            id: 'bad_step',
            reactants: { A: 1, '*': 1 },
            products: { 'A*': 1, '*': 1 }, // 1 site -> 2 sites!
            kForward: 1,
          },
        ],
      })
    ).toThrow(/active-site conservation/i);

    // Non-positive kForward
    expect(() =>
      solveSteadyStateCoverages({
        adsorbedSpecies: ['A*'],
        fluidActivities: { A: 1 },
        steps: [
          {
            id: 'bad_k',
            reactants: { A: 1, '*': 1 },
            products: { 'A*': 1 },
            kForward: 0,
          },
        ],
      })
    ).toThrow(/kForward/i);

    // Missing fluid reactant in fluidActivities
    expect(() =>
      solveSteadyStateCoverages({
        adsorbedSpecies: ['A*'],
        fluidActivities: {},
        steps: [
          {
            id: 'missing_fluid',
            reactants: { A: 1, '*': 1 },
            products: { 'A*': 1 },
            kForward: 1,
          },
        ],
      })
    ).toThrow(/fluidActivities/i);
  });
});
