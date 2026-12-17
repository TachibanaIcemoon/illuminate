import { describe, expect, it } from "vitest";
import {
  celsiusToKelvin,
  classifyStoesselCriticality,
  computeAdiabaticTemperatureRise,
  computeAdiabaticTmr,
  computeMTSR,
  computeTd24,
  computeThermalInertiaPhiFactor,
  evaluateReactionRunawaySafety,
  GAS_CONSTANT_R_J_PER_MOL_K,
  integrateCalorimetryHeatFlow,
  kelvinToCelsius,
  SECONDS_IN_8_HOURS,
  SECONDS_IN_24_HOURS,
  solveTemperatureForTargetTmr,
} from "./calorimetryRunawaySafety.js";

describe("calorimetryRunawaySafety reaction calorimetry & Stoessel criticality engine", () => {
  it("computes adiabatic temperature rise deltaTAdK across batch molar, volumetric, specific-heat, and Phi-factor modes", () => {
    const phi = computeThermalInertiaPhiFactor({
      sampleMassKg: 0.005,
      sampleSpecificHeatJPerKgK: 2000,
      vesselMassKg: 0.015,
      vesselSpecificHeatJPerKgK: 500,
    });
    // C_sample = 10 J/K, C_vessel = 7.5 J/K => Phi = 1.75
    expect(phi.sampleHeatCapacityJPerK).toBeCloseTo(10, 12);
    expect(phi.vesselHeatCapacityJPerK).toBeCloseTo(7.5, 12);
    expect(phi.phiFactor).toBeCloseTo(1.75, 12);

    // Batch molar basis: -ΔH_rxn = 140 kJ/mol, n_lim = 10 mol, m_tot = 5 kg, c_p = 2000 J/(kg·K)
    // q_rxn = 1,400,000 J / 5 kg = 280,000 J/kg => ΔT_ad = 280,000 / 2000 = 140 K
    const batchRise = computeAdiabaticTemperatureRise({
      reactionEnthalpyKJPerMol: -140,
      limitingMoles: 10,
      totalMassKg: 5,
      specificHeatCapacityJPerKgK: 2000,
      phiFactor: phi.phiFactor,
    });
    expect(batchRise.deltaTAdK).toBeCloseTo(140, 10);
    expect(batchRise.apparentDeltaTAdK).toBeCloseTo(140 / 1.75, 10);
    expect(batchRise.specificHeatReleaseKJPerKg).toBeCloseTo(280, 10);
    expect(batchRise.severity).toBe("medium");

    // Equivalent volumetric basis: C_0 = 2.0 mol/L, rho = 1.0 kg/L => 2.0 mol/kg => ΔT_ad = 140 K
    const volumetricRise = computeAdiabaticTemperatureRise({
      exothermicHeatKJPerMol: 140,
      concentrationMolPerL: 2.0,
      densityKgPerL: 1.0,
      specificHeatCapacityJPerKgK: 2000,
    });
    expect(volumetricRise.deltaTAdK).toBeCloseTo(140, 10);

    // Stoessel ΔT_ad severity thresholds (< 50 K low, 50..200 K medium, > 200 K high)
    const lowRise = computeAdiabaticTemperatureRise({
      specificHeatReleaseKJPerKg: 72,
      specificHeatCapacityJPerKgK: 1800,
    });
    expect(lowRise.deltaTAdK).toBeCloseTo(40, 10);
    expect(lowRise.severity).toBe("low");

    const highRise = computeAdiabaticTemperatureRise({
      totalHeatReleaseKJ: 900,
      totalMassKg: 2.0,
      specificHeatCapacityJPerKgK: 1800,
    });
    expect(highRise.deltaTAdK).toBeCloseTo(250, 10);
    expect(highRise.severity).toBe("high");
  });

  it("integrates RC1 semi-batch calorimetry heat flow q(t) to extract ΔH_rxn, deltaTAdK, and peak thermal accumulation", () => {
    // Triangular reaction power trace over [0, 2000 s] peaking at q = 200 W at t = 1000 s:
    // Total heat Q_tot = 0.5 * 2000 s * 200 W = 200,000 J = 200 kJ.
    // Constant semi-batch feed finishes at t_dose = 1000 s (X_feed = 1.0 at t = 1000 s, while X_conv = 0.5 at t = 1000 s).
    // Thus at t = 1000 s, X_ac = 1.0 - 0.5 = 0.50 (exact maximum unreacted thermal accumulation!).
    const samples = [
      { timeS: 0, heatFlowW: 0 },
      { timeS: 500, heatFlowW: 100 },
      { timeS: 1000, heatFlowW: 200 },
      { timeS: 1500, heatFlowW: 100 },
      { timeS: 2000, heatFlowW: 0 },
    ];

    const rc1 = integrateCalorimetryHeatFlow({
      samples,
      totalMassKg: 2.0,
      specificHeatCapacityJPerKgK: 2000,
      limitingMoles: 2.5,
      dosingDurationS: 1000,
    });

    expect(rc1.totalHeatReleaseJ).toBeCloseTo(200_000, 8);
    expect(rc1.totalHeatReleaseKJ).toBeCloseTo(200, 10);
    expect(rc1.deltaTAdK).toBeCloseTo(200_000 / (2.0 * 2000), 10); // 50 K
    expect(rc1.reactionEnthalpyKJPerMol).toBeCloseTo(-80, 10); // -200 kJ / 2.5 mol
    expect(rc1.peakHeatFlowW).toBeCloseTo(200, 12);
    expect(rc1.peakSpecificPowerWPerKg).toBeCloseTo(100, 12);
    expect(rc1.maxThermalAccumulationFraction!).toBeCloseTo(0.5, 10);
    expect(rc1.timeAtMaxAccumulationS).toBe(1000);
    expect(rc1.maxAccumulatedDeltaTAdK!).toBeCloseTo(25, 10); // 0.5 * 50 K
    expect(rc1.profile[1]!.thermalConversionFraction).toBeCloseTo(0.125, 10); // 25 kJ / 200 kJ
    expect(rc1.profile[1]!.thermalAccumulationFraction!).toBeCloseTo(0.5 - 0.125, 10);
  });

  it("computes MTSR accurately for batch (X_ac = 1) and semi-batch (X_ac = X_feed - X_conv) operations", () => {
    const batchMtsr = computeMTSR({
      processTemperatureC: 65,
      deltaTAdK: 110,
    });
    expect(batchMtsr.thermalAccumulationFraction).toBe(1);
    expect(batchMtsr.mtsrC).toBeCloseTo(175, 10);
    expect(batchMtsr.mtsrK).toBeCloseTo(celsiusToKelvin(175), 10);

    const semiBatchMtsr = computeMTSR({
      processTemperatureC: 65,
      deltaTAdK: 110,
      dosedFraction: 0.6,
      thermalConversionFraction: 0.35,
    });
    expect(semiBatchMtsr.thermalAccumulationFraction).toBeCloseTo(0.25, 12);
    expect(semiBatchMtsr.accumulatedDeltaTAdK).toBeCloseTo(27.5, 10);
    expect(semiBatchMtsr.mtsrC).toBeCloseTo(92.5, 10);
    expect(kelvinToCelsius(semiBatchMtsr.mtsrK)).toBeCloseTo(92.5, 10);
  });

  it("evaluates Frank-Kamenetskii adiabatic TMR_ad(T) identically across direct, reference-power, and Arrhenius formulations", () => {
    // Decomposition reaction at T = 373.15 K (100 °C):
    // E_a = 95 kJ/mol, c_p = 1850 J/(kg·K), ΔT_ad,decomp = 220 K => q_decomp = 407,000 J/kg
    // Let A = 1.2e7 s^-1 => k(373.15 K) = 1.2e7 * exp(-95000 / (R * 373.15))
    const tK = 373.15;
    const eaKJ = 95;
    const cp = 1850;
    const deltaTDecomp = 220;
    const preExpA = 1.2e7;

    const kAt100C = preExpA * Math.exp(-(eaKJ * 1000) / (GAS_CONSTANT_R_J_PER_MOL_K * tK));
    const qAt100C = cp * deltaTDecomp * kAt100C;
    const expectedFkDeltaT = (GAS_CONSTANT_R_J_PER_MOL_K * tK * tK) / (eaKJ * 1000);
    const expectedTmrS = (cp * expectedFkDeltaT) / qAt100C;

    // 1. Direct q(T) mode
    const direct = computeAdiabaticTmr({
      temperatureC: 100,
      activationEnergyKJPerMol: eaKJ,
      specificHeatCapacityJPerKgK: cp,
      specificPowerAtTempWPerKg: qAt100C,
      phiFactor: 1.4,
    });

    // 2. Arrhenius mode (notice Townsend-Tou identity: TMR_ad = R * T^2 / (ΔT_ad,decomp * E_a * k(T)))
    const arrhenius = computeAdiabaticTmr({
      temperatureK: tK,
      activationEnergyKJPerMol: eaKJ,
      specificHeatCapacityJPerKgK: cp,
      preExponentialPerS: preExpA,
      deltaTAdDecompK: deltaTDecomp,
    });

    // 3. Reference specific power mode calibrated at 80 °C (353.15 K)
    const tRefK = 353.15;
    const qAt80C =
      cp *
      deltaTDecomp *
      preExpA *
      Math.exp(-(eaKJ * 1000) / (GAS_CONSTANT_R_J_PER_MOL_K * tRefK));
    const refMode = computeAdiabaticTmr({
      temperatureC: 100,
      activationEnergyKJPerMol: eaKJ,
      specificHeatCapacityJPerKgK: cp,
      refSpecificPowerWPerKg: qAt80C,
      refTemperatureC: 80,
    });

    const townsendTouS = expectedFkDeltaT / (deltaTDecomp * kAt100C);
    expect(direct.tmrAdSeconds).toBeCloseTo(expectedTmrS, 8);
    expect(direct.tmrAdSeconds).toBeCloseTo(townsendTouS, 8);
    expect(arrhenius.tmrAdSeconds).toBeCloseTo(direct.tmrAdSeconds, 8);
    expect(refMode.tmrAdSeconds).toBeCloseTo(direct.tmrAdSeconds, 8);

    expect(direct.frankKamenetskiiDeltaTK).toBeCloseTo(expectedFkDeltaT, 10);
    expect(direct.rateDoublingDeltaTK).toBeCloseTo(Math.LN2 * expectedFkDeltaT, 10);
    expect(direct.phiCorrectedTmrAdSeconds).toBeCloseTo(1.4 * expectedTmrS, 8);
  });

  it("solves T_D24 and T_D8 with machine-precision round-trip consistency and high-Ea overflow safety", () => {
    const kinetics = {
      activationEnergyKJPerMol: 110,
      specificHeatCapacityJPerKgK: 1900,
      refSpecificPowerWPerKg: 5.0,
      refTemperatureC: 160,
    };

    const td24 = computeTd24(kinetics);
    const td8 = solveTemperatureForTargetTmr(kinetics, SECONDS_IN_8_HOURS);

    // Shorter target TMR requires strictly higher onset temperature
    expect(td8.temperatureK).toBeGreaterThan(td24.temperatureK);
    expect(td24.targetTmrHours).toBe(24);
    expect(td8.targetTmrHours).toBe(8);
    expect(td24.verifiedTmrAdSeconds).toBeCloseTo(SECONDS_IN_24_HOURS, 6);
    expect(td8.verifiedTmrAdSeconds).toBeCloseTo(SECONDS_IN_8_HOURS, 6);

    // Forward evaluation via computeAdiabaticTmr at solved T_D24 recovers 24.000000 hours
    const forwardAtTd24 = computeAdiabaticTmr({
      ...kinetics,
      temperatureK: td24.temperatureK,
    });
    expect(forwardAtTd24.tmrAdHours).toBeCloseTo(24.0, 9);

    // Overflow-safe high activation energy test (E_a = 280 kJ/mol, ln(A) = 72)
    const highEaTd24 = computeTd24({
      activationEnergyKJPerMol: 280,
      specificHeatCapacityJPerKgK: 2000,
      lnPreExponentialPerS: 72,
      specificDecompositionHeatKJPerKg: 500,
    });
    expect(Number.isFinite(highEaTd24.temperatureK)).toBe(true);
    expect(highEaTd24.verifiedTmrAdSeconds).toBeCloseTo(SECONDS_IN_24_HOURS, 6);
  });

  it("classifies all 5 canonical Stoessel Criticality Classes (1..5) and computes exact safety margins", () => {
    // Class 1: Tp (50 °C) < MTSR (80 °C) < MTT (110 °C) < TD24 (145 °C)
    const c1 = classifyStoesselCriticality({
      processTemperatureC: 50,
      mtsrC: 80,
      mttC: 110,
      td24C: 145,
    });
    expect(c1.hazardClass).toBe(1);
    expect(c1.riskLevel).toBe("low");
    expect(c1.temperatureHierarchy).toBe("Tp < MTSR < MTT < TD24");
    expect(c1.reachesTechnicalLimitMtt).toBe(false);
    expect(c1.triggersSecondaryDecomposition).toBe(false);
    expect(c1.evaporativeBarrierProtectsDecomposition).toBe(true);
    expect(c1.marginsK.mtsrToTd24K).toBeCloseTo(65, 10);

    // Class 2: Tp (50 °C) < MTSR (80 °C) < TD24 (110 °C) < MTT (145 °C)
    const c2 = classifyStoesselCriticality({
      processTemperatureC: 50,
      mtsrC: 80,
      td24C: 110,
      mttC: 145,
    });
    expect(c2.hazardClass).toBe(2);
    expect(c2.riskLevel).toBe("low_with_accumulation_limit");
    expect(c2.temperatureHierarchy).toBe("Tp < MTSR < TD24 < MTT");
    expect(c2.triggersSecondaryDecomposition).toBe(false);
    expect(c2.evaporativeBarrierProtectsDecomposition).toBe(false);

    // Class 3: Tp (50 °C) < MTT (80 °C) < MTSR (110 °C) < TD24 (145 °C)
    const c3 = classifyStoesselCriticality({
      processTemperatureC: 50,
      mttC: 80,
      mtsrC: 110,
      td24C: 145,
    });
    expect(c3.hazardClass).toBe(3);
    expect(c3.riskLevel).toBe("moderate_technical_boiloff");
    expect(c3.temperatureHierarchy).toBe("Tp < MTT < MTSR < TD24");
    expect(c3.reachesTechnicalLimitMtt).toBe(true);
    expect(c3.triggersSecondaryDecomposition).toBe(false);

    // Class 4: Tp (50 °C) < MTT (80 °C) < TD24 (110 °C) < MTSR (145 °C)
    const c4 = classifyStoesselCriticality({
      processTemperatureC: 50,
      mttC: 80,
      td24C: 110,
      mtsrC: 145,
    });
    expect(c4.hazardClass).toBe(4);
    expect(c4.riskLevel).toBe("high_evaporative_barrier_dependent");
    expect(c4.temperatureHierarchy).toBe("Tp < MTT < TD24 < MTSR");
    expect(c4.reachesTechnicalLimitMtt).toBe(true);
    expect(c4.triggersSecondaryDecomposition).toBe(true);
    expect(c4.evaporativeBarrierProtectsDecomposition).toBe(true);

    // Class 5a: Tp (50 °C) < TD24 (80 °C) < MTT (110 °C) < MTSR (145 °C)
    const c5a = classifyStoesselCriticality({
      processTemperatureC: 50,
      td24C: 80,
      mttC: 110,
      mtsrC: 145,
    });
    expect(c5a.hazardClass).toBe(5);
    expect(c5a.riskLevel).toBe("critical_runaway");
    expect(c5a.unstableAtProcessTemperature).toBe(false);

    // Class 5b: Tp (50 °C) < TD24 (80 °C) < MTSR (110 °C) < MTT (145 °C)
    const c5b = classifyStoesselCriticality({
      processTemperatureC: 50,
      td24C: 80,
      mtsrC: 110,
      mttC: 145,
    });
    expect(c5b.hazardClass).toBe(5);

    // Class 5c: TD24 (40 °C) < Tp (50 °C) < MTSR (80 °C) < MTT (110 °C) (unstable even at Tp!)
    const c5c = classifyStoesselCriticality({
      processTemperatureC: 50,
      td24C: 40,
      mtsrC: 80,
      mttC: 110,
    });
    expect(c5c.hazardClass).toBe(5);
    expect(c5c.unstableAtProcessTemperature).toBe(true);
  });

  it("demonstrates semi-batch accumulation redesign de-escalating a Class 5 batch runaway to Class 2", () => {
    // Exothermic nitration in high-boiling solvent (MTT = 160 °C) operated at Tp = 50 °C:
    // Synthesis: -ΔH_rxn = 150 kJ/mol, C_0 = 2.4 mol/L, rho = 1.2 kg/L, c_p = 2000 J/(kg·K) => ΔT_ad = 150 K.
    // Secondary nitro-decomposition kinetics calibrated so T_D24 ≈ 110 °C:
    // At 110 °C (383.15 K), with E_a = 100 kJ/mol, c_p = 2000 J/(kg·K):
    // q(383.15 K) for TMR_ad = 86,400 s is (2000 * R * 383.15^2) / (86,400 * 100,000) ≈ 0.282588 W/kg.
    const t110K = celsiusToKelvin(110);
    const qAt110For24h =
      (2000 * GAS_CONSTANT_R_J_PER_MOL_K * t110K * t110K) / (SECONDS_IN_24_HOURS * 100_000);

    const commonConfig = {
      processTemperatureC: 50,
      mttC: 160,
      synthesisCalorimetry: {
        reactionEnthalpyKJPerMol: -150,
        concentrationMolPerL: 2.4,
        densityKgPerL: 1.2,
        specificHeatCapacityJPerKgK: 2000,
      },
      decompositionKinetics: {
        activationEnergyKJPerMol: 100,
        specificHeatCapacityJPerKgK: 2000,
        refSpecificPowerWPerKg: qAt110For24h,
        refTemperatureC: 110,
      },
    };

    // 1. All-in batch reactor (X_ac = 1.0): MTSR = 50 + 150 = 200 °C > MTT (160 °C) > TD24 (110 °C) => Class 5!
    const batchAssessment = evaluateReactionRunawaySafety({
      ...commonConfig,
      thermalAccumulationFraction: 1.0,
    });

    expect(batchAssessment.deltaTAdK).toBeCloseTo(150, 10);
    expect(batchAssessment.td24C).toBeCloseTo(110, 8);
    expect(batchAssessment.mtsr.mtsrC).toBeCloseTo(200, 10);
    expect(batchAssessment.hazardClass).toBe(5);
    expect(batchAssessment.tmrAdAtMtsr!.tmrAdHours).toBeLessThan(0.2); // rapid runaway in minutes!
    // Max safe accumulation for MTSR <= TD24: (110 - 50) / 150 = 0.40
    expect(batchAssessment.criticality.maxSafeAccumulationFractionForTd24!).toBeCloseTo(0.4, 8);

    // 2. Feed-controlled semi-batch reactor keeping X_ac = 0.20 (< 0.40):
    // MTSR = 50 + 0.20 * 150 = 80 °C < TD24 (110 °C) < MTT (160 °C) => Class 2!
    const semiBatchAssessment = evaluateReactionRunawaySafety({
      ...commonConfig,
      thermalAccumulationFraction: 0.2,
    });

    expect(semiBatchAssessment.mtsr.mtsrC).toBeCloseTo(80, 10);
    expect(semiBatchAssessment.hazardClass).toBe(2);
    expect(semiBatchAssessment.tmrAdAtMtsr!.tmrAdHours).toBeGreaterThan(240); // > 10 days adiabatic margin!
  });

  it("handles reflux operation (Tp = MTT) and exact threshold equalities conservatively", () => {
    // Synthesis conducted at solvent reflux (Tp = MTT = 78 °C) with MTSR = 105 °C < TD24 = 140 °C => Class 3
    const refluxSafeDecomp = classifyStoesselCriticality({
      processTemperatureC: 78,
      mttC: 78,
      mtsrC: 105,
      td24C: 140,
    });
    expect(refluxSafeDecomp.hazardClass).toBe(3);

    // Synthesis at reflux (Tp = MTT = 78 °C) where MTSR hits TD24 = 120 °C exactly => Class 4 (evaporative barrier at 78 °C < 120 °C)
    const refluxEvaporativeProtected = classifyStoesselCriticality({
      processTemperatureC: 78,
      mttC: 78,
      mtsrC: 120,
      td24C: 120,
    });
    expect(refluxEvaporativeProtected.hazardClass).toBe(4);

    // Boiling point equals TD24 (MTT = TD24 = 110 °C) while MTSR = 130 °C => boiling does not keep T < TD24 => Class 5
    const mttEqualsTd24 = classifyStoesselCriticality({
      processTemperatureC: 60,
      mttC: 110,
      td24C: 110,
      mtsrC: 130,
    });
    expect(mttEqualsTd24.hazardClass).toBe(5);
  });

  it("enforces strict domain validation against unphysical calorimetric, kinetic, and temperature inputs", () => {
    // Absolute zero / non-finite temperatures & mismatched K/C pairs
    expect(() => celsiusToKelvin(-273.15)).toThrow(RangeError);
    expect(() => kelvinToCelsius(0)).toThrow(RangeError);
    expect(() =>
      computeMTSR({ processTemperatureK: 300, processTemperatureC: 50, deltaTAdK: 20 }),
    ).toThrow(RangeError);

    // Endothermic enthalpy (> 0 kJ/mol) rejected in exothermic runaway ΔT_ad calculator
    expect(() =>
      computeAdiabaticTemperatureRise({
        reactionEnthalpyKJPerMol: 45,
        limitingMoles: 1,
        totalMassKg: 1,
        specificHeatCapacityJPerKgK: 2000,
      }),
    ).toThrow(RangeError);

    // Phi-factor < 1 or conversion > dosed fraction
    expect(() =>
      computeAdiabaticTemperatureRise({
        specificHeatReleaseKJPerKg: 100,
        specificHeatCapacityJPerKgK: 2000,
        phiFactor: 0.9,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeMTSR({
        processTemperatureC: 50,
        deltaTAdK: 100,
        dosedFraction: 0.3,
        thermalConversionFraction: 0.5,
      }),
    ).toThrow(RangeError);

    // Unphysical operating state Tp > MTT or MTSR < Tp
    expect(() =>
      classifyStoesselCriticality({
        processTemperatureC: 90,
        mttC: 80,
        mtsrC: 120,
        td24C: 150,
      }),
    ).toThrow(RangeError);
    expect(() =>
      classifyStoesselCriticality({
        processTemperatureC: 90,
        mttC: 110,
        mtsrC: 85,
        td24C: 150,
      }),
    ).toThrow(RangeError);

    // Non-increasing calorimetry timestamps
    expect(() =>
      integrateCalorimetryHeatFlow({
        samples: [
          { timeS: 10, heatFlowW: 5 },
          { timeS: 10, heatFlowW: 8 },
        ],
        totalMassKg: 1,
        specificHeatCapacityJPerKgK: 2000,
      }),
    ).toThrow(RangeError);

    // Frank-Kamenetskii breakdown when E_a <= 2 * R * T
    expect(() =>
      computeAdiabaticTmr({
        temperatureK: 400,
        activationEnergyKJPerMol: 5.0, // 2*R*T ≈ 6.65 kJ/mol > 5.0 kJ/mol
        specificHeatCapacityJPerKgK: 2000,
        specificPowerAtTempWPerKg: 10,
      }),
    ).toThrow(RangeError);
  });
});
