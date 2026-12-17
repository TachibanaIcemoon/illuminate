import { describe, expect, it } from 'vitest';
import {
  GAS_CONSTANT_J_MOL_K,
  KELVIN_OFFSET,
  calculateCoolingRecrystallization,
  evaluateBinaryAntiSolventSupersaturation,
  fitVantHoffSolubility,
  generateSolubilityCurve,
  optimizeAntiSolventRatio,
  predictBinaryMixtureSolubility,
  predictVantHoffSolubility,
  solveSaturationTemperatureC,
} from './recrystallizationSolubility.js';

describe('recrystallizationSolubility engine', () => {
  it('fits exact two-point Van t Hoff curve and extracts dissolution enthalpy & 1M entropy', () => {
    // Classic benzoic acid in water benchmark: ~2.9 mg/mL at 20 °C, ~68.0 mg/mL at 95 °C (Mw = 122.12 g/mol)
    const model = fitVantHoffSolubility(
      [
        { temperatureC: 20, solubilityMgPerMl: 2.9 },
        { temperatureC: 95, solubilityMgPerMl: 68.0 },
      ],
      { molarMassGPerMol: 122.12 }
    );

    expect(model.pointCount).toBe(2);
    expect(model.rSquared).toBeCloseTo(1.0, 12);
    expect(model.rmseLnS).toBeCloseTo(0, 12);
    expect(model.isEndothermicNormalSolubility).toBe(true);
    expect(model.calibratedRangeC).toEqual([20, 95]);

    const expectedB =
      Math.log(68.0 / 2.9) / (1 / (20 + KELVIN_OFFSET) - 1 / (95 + KELVIN_OFFSET));
    expect(model.parameterB).toBeCloseTo(expectedB, 10);
    expect(model.apparentDissolutionEnthalpyJPerMol).toBeCloseTo(
      expectedB * GAS_CONSTANT_J_MOL_K,
      8
    );
    expect(model.apparentDissolutionEnthalpyKjPerMol).toBeCloseTo(
      (expectedB * GAS_CONSTANT_J_MOL_K) / 1000,
      10
    );
    expect(model.apparentDissolutionEntropy1MJPerMolK).toBeCloseTo(
      GAS_CONSTANT_J_MOL_K * (model.parameterA - Math.log(122.12)),
      10
    );

    expect(predictVantHoffSolubility(model, 20)).toBeCloseTo(2.9, 10);
    expect(predictVantHoffSolubility(model, 95)).toBeCloseTo(68.0, 10);
    expect(solveSaturationTemperatureC(model, 68.0)).toBeCloseTo(95, 9);
    expect(solveSaturationTemperatureC(model, 2.9)).toBeCloseTo(20, 9);
  });

  it('performs multi-point OLS regression and generates monotonic discrete solubility curves', () => {
    const trueA = 14.5;
    const trueB = 4100;
    const tempsC = [0, 20, 40, 60, 80];
    const points = tempsC.map((tC, idx) => {
      const jitter = idx % 2 === 0 ? 1.005 : 0.995;
      return {
        temperatureC: tC,
        solubilityMgPerMl: Math.exp(trueA - trueB / (tC + KELVIN_OFFSET)) * jitter,
      };
    });

    const model = fitVantHoffSolubility(points);
    expect(model.pointCount).toBe(5);
    expect(model.rSquared).toBeGreaterThan(0.9999);
    expect(model.parameterA).toBeCloseTo(trueA, 1);
    expect(model.parameterB).toBeCloseTo(trueB, -2);

    const curve = generateSolubilityCurve(model, 0, 75, 25);
    expect(curve).toHaveLength(4);
    expect(curve.map((p) => p.temperatureC)).toEqual([0, 25, 50, 75]);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i].solubilityMgPerMl).toBeGreaterThan(curve[i - 1].solubilityMgPerMl);
    }
  });

  it('calculates minimum boiling solvent volume, theoretical recovery %, and mother-liquor loss', () => {
    // 5.00 g (5000 mg) solute; S(80 °C) = 50 mg/mL, S(0 °C) = 2.5 mg/mL
    const result = calculateCoolingRecrystallization({
      soluteMassMg: 5000,
      hotTemperatureC: 80,
      coldTemperatureC: 0,
      solubilityPoints: [
        { temperatureC: 0, solubilityMgPerMl: 2.5 },
        { temperatureC: 80, solubilityMgPerMl: 50.0 },
      ],
    });

    expect(result.minimumBoilingSolventMl).toBeCloseTo(100.0, 9);
    expect(result.operatingSolventMl).toBeCloseTo(100.0, 9);
    expect(result.dissolvedHotMassMg).toBeCloseTo(5000.0, 9);
    expect(result.undissolvedHotLossMg).toBeCloseTo(0, 9);
    expect(result.temperatureSolubilityRatio).toBeCloseTo(20.0, 9);
    expect(result.coolingSupersaturationRatio).toBeCloseTo(20.0, 9);
    expect(result.saturationOnsetTemperatureC).toBeCloseTo(80.0, 8);

    // Mother liquor retains 100 mL * 2.5 mg/mL = 250 mg (5.0%); crystals = 4750 mg (95.0%)
    expect(result.motherLiquorRetentionLossMg).toBeCloseTo(250.0, 8);
    expect(result.motherLiquorRetentionLossPct).toBeCloseTo(5.0, 8);
    expect(result.theoreticalCrystalMassMg).toBeCloseTo(4750.0, 8);
    expect(result.theoreticalRecoveryPct).toBeCloseTo(95.0, 8);
    expect(result.netIsolatedCrystalMassMg).toBeCloseTo(4750.0, 8);
    expect(result.suitabilityRating).toBe('excellent');
  });

  it('closes exact mass balance with hot-solvent excess, cold wash loss, and wet-cake occlusion', () => {
    const result = calculateCoolingRecrystallization({
      soluteMassMg: 5000,
      hotTemperatureC: 80,
      coldTemperatureC: 0,
      solubilityPoints: [
        { temperatureC: 0, solubilityMgPerMl: 2.5 },
        { temperatureC: 80, solubilityMgPerMl: 50.0 },
      ],
      hotSolventExcessFraction: 0.1, // V_op = 110 mL
      coldWashVolumeMl: 15, // Wash dissolves 15 * 2.5 = 37.5 mg
      wetCakeHoldupMlPerGram: 0.2, // 0.2 mL/g on 4.6875 g dry cake = 0.9375 mL holdup
    });

    expect(result.operatingSolventMl).toBeCloseTo(110.0, 9);
    expect(result.saturationOnsetTemperatureC).not.toBeNull();
    expect(result.saturationOnsetTemperatureC!).toBeLessThan(80);
    expect(result.motherLiquorRetentionLossMg).toBeCloseTo(275.0, 8);
    expect(result.theoreticalCrystalMassMg).toBeCloseTo(4725.0, 8);
    expect(result.coldWashDissolutionLossMg).toBeCloseTo(37.5, 8);
    expect(result.netIsolatedCrystalMassMg).toBeCloseTo(4687.5, 8);
    expect(result.netIsolatedRecoveryPct).toBeCloseTo(93.75, 8);
    expect(result.wetCakeRetainedMotherLiquorMl).toBeCloseTo(0.9375, 8);
    expect(result.occludedMotherLiquorSoluteMg).toBeCloseTo(0.9375 * 2.5, 8);

    const massSum =
      result.undissolvedHotLossMg +
      result.netIsolatedCrystalMassMg +
      result.motherLiquorRetentionLossMg +
      result.coldWashDissolutionLossMg;
    expect(massSum).toBeCloseTo(5000.0, 9);
  });

  it('flags partial hot dissolution and retrograde temperature solubility cleanly', () => {
    const underSolvent = calculateCoolingRecrystallization({
      soluteMassMg: 1000,
      hotTemperatureC: 78,
      coldTemperatureC: 0,
      solubilityPoints: [
        { temperatureC: 0, solubilityMgPerMl: 5.0 },
        { temperatureC: 78, solubilityMgPerMl: 50.0 },
      ],
      operatingSolventVolumeMl: 15, // V_min = 20 mL -> only 750 mg dissolves hot!
    });

    expect(underSolvent.minimumBoilingSolventMl).toBeCloseTo(20, 9);
    expect(underSolvent.dissolvedHotMassMg).toBeCloseTo(750, 8);
    expect(underSolvent.undissolvedHotLossMg).toBeCloseTo(250, 8);
    expect(underSolvent.motherLiquorRetentionLossMg).toBeCloseTo(75, 8);
    expect(underSolvent.theoreticalCrystalMassMg).toBeCloseTo(675, 8);
    expect(underSolvent.warnings.some((w) => w.includes('below minimum boiling volume'))).toBe(
      true
    );

    // Retrograde solubility: more soluble cold than hot (e.g. anhydrous Na2SO4 / Li2CO3 behavior)
    const retrograde = calculateCoolingRecrystallization({
      soluteMassMg: 1000,
      hotTemperatureC: 80,
      coldTemperatureC: 10,
      solubilityPoints: [
        { temperatureC: 10, solubilityMgPerMl: 40.0 },
        { temperatureC: 80, solubilityMgPerMl: 20.0 },
      ],
    });

    expect(retrograde.model.isEndothermicNormalSolubility).toBe(false);
    expect(retrograde.theoreticalCrystalMassMg).toBe(0);
    expect(retrograde.theoreticalRecoveryPct).toBe(0);
    expect(retrograde.suitabilityRating).toBe('unsuitable');
    expect(retrograde.warnings.some((w) => w.includes('Retrograde'))).toBe(true);
  });

  it('computes binary log-linear cosolvency and exact supersaturation-yield identity', () => {
    // 1:1 v/v binary mixture of S_good = 100 mg/mL and S_anti = 1 mg/mL -> geometric mean = 10 mg/mL
    expect(predictBinaryMixtureSolubility(100, 1, 0.5)).toBeCloseTo(10.0, 10);

    const evalRes = evaluateBinaryAntiSolventSupersaturation({
      soluteMassMg: 800,
      goodSolventVolumeMl: 10,
      antiSolventVolumeMl: 10, // V_tot = 20 mL, phi_anti = 0.5, S_mix = 10 mg/mL, C_nom = 40 mg/mL
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 1,
    });

    expect(evalRes.totalVolumeMl).toBe(20);
    expect(evalRes.antiSolventVolumeFraction).toBeCloseTo(0.5, 12);
    expect(evalRes.mixtureSolubilityMgPerMl).toBeCloseTo(10.0, 10);
    expect(evalRes.nominalConcentrationMgPerMl).toBeCloseTo(40.0, 10);
    expect(evalRes.supersaturationRatio).toBeCloseTo(4.0, 10);
    expect(evalRes.relativeSupersaturation).toBeCloseTo(3.0, 10);
    expect(evalRes.dimensionlessDrivingForceLnSr).toBeCloseTo(Math.log(4.0), 10);
    // Thermodynamic identity: recovery % = 100 * (1 - 1 / S_R) = 75.0%
    expect(evalRes.theoreticalRecoveryPct).toBeCloseTo(75.0, 10);
    expect(evalRes.theoreticalCrystalMassMg).toBeCloseTo(600.0, 10);
    expect(evalRes.motherLiquorRetentionLossMg).toBeCloseTo(200.0, 10);
    expect(evalRes.regime).toBe('metastable_controlled');
  });

  it('locates exact analytical anti-solvent dilution crossover optimum r* = ln(S_good/S_anti) - 1', () => {
    // S_good = 100 mg/mL, S_anti = 0.5 mg/mL -> sigma = ln(200) ≈ 5.298317, r* = ln(200) - 1 ≈ 4.298317
    const opt = optimizeAntiSolventRatio({
      soluteMassMg: 1000,
      goodSolventVolumeMl: 12,
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 0.5,
      maxAntiSolventRatio: 20,
    });

    const expectedRStar = Math.log(200) - 1;
    expect(opt.hasInteriorDilutionOptimum).toBe(true);
    expect(opt.unconstrainedAnalyticalOptimumRatio).toBeCloseTo(expectedRStar, 10);
    expect(opt.optimalYieldPoint.antiSolventToSolventRatio).toBeCloseTo(expectedRStar, 10);

    // Verify excessive anti-solvent (r = 12 > r*) redissolves crystals and yields lower recovery
    const overDiluted = evaluateBinaryAntiSolventSupersaturation({
      soluteMassMg: 1000,
      goodSolventVolumeMl: 12,
      antiSolventVolumeMl: 12 * 12,
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 0.5,
    });
    expect(opt.optimalYieldPoint.theoreticalRecoveryPct).toBeGreaterThan(
      overDiluted.theoreticalRecoveryPct
    );
  });

  it('solves exact cloud-point saturation onset (S_R = 1) and minimum target-recovery volume', () => {
    // Initial solution: 800 mg in 10 mL good solvent (C_0 = 80 mg/mL < S_good = 100 mg/mL -> undersaturated!)
    const opt = optimizeAntiSolventRatio({
      soluteMassMg: 800,
      goodSolventVolumeMl: 10,
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 0.25,
      targetRecoveryPct: 85,
    });

    expect(opt.cloudPointAntiSolventMl).not.toBeNull();
    expect(opt.cloudPointRatio).not.toBeNull();
    expect(opt.cloudPointRatio!).toBeGreaterThan(0);

    const atCloud = evaluateBinaryAntiSolventSupersaturation({
      soluteMassMg: 800,
      goodSolventVolumeMl: 10,
      antiSolventVolumeMl: opt.cloudPointAntiSolventMl!,
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 0.25,
    });
    expect(atCloud.supersaturationRatio).toBeCloseTo(1.0, 9);
    expect(atCloud.theoreticalCrystalMassMg).toBeCloseTo(0, 6);

    expect(opt.targetRecoveryPoint).not.toBeNull();
    expect(opt.targetRecoveryPoint!.theoreticalRecoveryPct).toBeCloseTo(85.0, 8);
    expect(opt.targetRecoveryPoint!.antiSolventToSolventRatio).toBeLessThan(
      opt.optimalYieldPoint.antiSolventToSolventRatio
    );
  });

  it('handles Jouyban-Acree beta_12 excess interaction, weak anti-solvents, and invalid input guards', () => {
    // Negative beta_12 enhances desolubilization relative to ideal log-linear mixing
    const idealOpt = optimizeAntiSolventRatio({
      soluteMassMg: 900,
      goodSolventVolumeMl: 10,
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 2,
      interactionParameterBeta12: 0,
    });
    const synergisticOpt = optimizeAntiSolventRatio({
      soluteMassMg: 900,
      goodSolventVolumeMl: 10,
      goodSolventSolubilityMgPerMl: 100,
      antiSolventSolubilityMgPerMl: 2,
      interactionParameterBeta12: -1.5,
    });
    expect(synergisticOpt.optimalYieldPoint.theoreticalRecoveryPct).toBeGreaterThan(
      idealOpt.optimalYieldPoint.theoreticalRecoveryPct
    );

    // Weak anti-solvent (S_good / S_anti = 2.0 < e => sigma <= 1): dilution always dominates
    const weakOpt = optimizeAntiSolventRatio({
      soluteMassMg: 180,
      goodSolventVolumeMl: 10,
      goodSolventSolubilityMgPerMl: 20,
      antiSolventSolubilityMgPerMl: 10,
    });
    expect(weakOpt.optimalYieldPoint.antiSolventToSolventRatio).toBe(0);
    expect(weakOpt.hasInteriorDilutionOptimum).toBe(false);

    // Input validation guards
    expect(() =>
      fitVantHoffSolubility([{ temperatureC: 25, solubilityMgPerMl: 10 }])
    ).toThrow();
    expect(() =>
      fitVantHoffSolubility([
        { temperatureC: 25, solubilityMgPerMl: 10 },
        { temperatureC: 25, solubilityMgPerMl: 12 },
      ])
    ).toThrow();
    expect(() =>
      fitVantHoffSolubility([
        { temperatureC: -280, solubilityMgPerMl: 10 },
        { temperatureC: 25, solubilityMgPerMl: 20 },
      ])
    ).toThrow(RangeError);
    expect(() =>
      fitVantHoffSolubility([
        { temperatureC: 0, solubilityMgPerMl: 0 },
        { temperatureC: 50, solubilityMgPerMl: 20 },
      ])
    ).toThrow(RangeError);
  });
});
