import { describe, expect, it } from "vitest";
import {
  NON_DEGENERATE_LORENZ_NUMBER_1E8_W_OHM_PER_K2,
  SOMMERFELD_LORENZ_NUMBER_1E8_W_OHM_PER_K2,
  computeKimLorenzNumber,
  computeLaserFlashThermalConductivity,
  computeThermoelectricDeviceEfficiency,
  evaluateEngineeringThermoelectricCurve,
  evaluateThermoelectricState,
  type ThermoelectricStateInput,
} from "./thermoelectricZtWiedemannFranz.js";

describe("thermoelectricZtWiedemannFranz scientific engine", () => {
  it("evaluates Kim empirical Lorenz number across degenerate, intermediate, and non-degenerate regimes", () => {
    // Degenerate metallic limit |S| -> 0: L_Kim = 2.50 x 10^-8 W Ohm K^-2 (~L_0 = 2.443)
    const metallic = computeKimLorenzNumber(0);
    expect(metallic.lorenzNumber1e8WOhmPerK2).toBeCloseTo(2.5, 12);
    expect(metallic.lorenzNumberWOhmPerK2).toBeCloseTo(2.5e-8, 20);
    expect(metallic.degeneracyRegime).toBe("degenerate_metallic");
    expect(SOMMERFELD_LORENZ_NUMBER_1E8_W_OHM_PER_K2).toBeCloseTo(2.44300455, 7);

    // Characteristic decay scale |S| = 116 uV/K (both p-type and n-type must match identically)
    const pIntermediate = computeKimLorenzNumber(116);
    const nIntermediate = computeKimLorenzNumber(-116);
    const expectedAt116 = 1.5 + Math.exp(-1);
    expect(pIntermediate.lorenzNumber1e8WOhmPerK2).toBeCloseTo(expectedAt116, 12);
    expect(nIntermediate.lorenzNumber1e8WOhmPerK2).toBeCloseTo(expectedAt116, 12);
    expect(pIntermediate.degeneracyRegime).toBe("intermediate_degenerate");

    // Non-degenerate high-Seebeck semiconductor |S| = 350 uV/K -> approaches ~1.50 (SPB limit ~1.485)
    const nonDegenerate = computeKimLorenzNumber(350);
    expect(nonDegenerate.lorenzNumber1e8WOhmPerK2).toBeCloseTo(
      1.5 + Math.exp(-350 / 116),
      12,
    );
    expect(nonDegenerate.degeneracyRegime).toBe("non_degenerate");
    expect(NON_DEGENERATE_LORENZ_NUMBER_1E8_W_OHM_PER_K2).toBeCloseTo(1.48516865, 7);
  });

  it("computes exact Wiedemann-Franz split, Seebeck power factor, and zT for 300 K p-type Bi2Te3", () => {
    // Benchmark Bi2Te3 at 300 K: S = +200 uV/K, sigma = 1000 S/cm (10^5 S/m), kappa_tot = 1.50 W/(m K)
    const state = evaluateThermoelectricState({
      temperatureK: 300,
      seebeckUvPerK: 200,
      electricalConductivitySPerCm: 1000,
      totalThermalConductivityWPerMK: 1.5,
    });

    const expectedL1e8 = 1.5 + Math.exp(-200 / 116);
    const expectedKappaE = expectedL1e8 * 1e-8 * 1e5 * 300;
    const expectedKappaL = 1.5 - expectedKappaE;

    expect(state.carrierType).toBe("p-type");
    expect(state.electricalConductivitySPerM).toBeCloseTo(1e5, 10);
    expect(state.powerFactorWPerMK2).toBeCloseTo(4.0e-3, 12);
    expect(state.powerFactorMwPerMK2).toBeCloseTo(4.0, 10);
    expect(state.powerFactorUwPerCmK2).toBeCloseTo(40.0, 9);
    expect(state.lorenzNumber1e8WOhmPerK2).toBeCloseTo(expectedL1e8, 12);
    expect(state.electronicThermalConductivityWPerMK).toBeCloseTo(expectedKappaE, 12);
    expect(state.latticeThermalConductivityWPerMK).toBeCloseTo(expectedKappaL, 12);
    expect(
      state.electronicThermalFraction + state.latticeThermalFraction,
    ).toBeCloseTo(1.0, 12);
    expect(state.unphysicalNegativeKappaL).toBe(false);
    expect(state.zT).toBeCloseTo(0.8, 12);
    expect(state.zPerK).toBeCloseTo(0.8 / 300, 12);
  });

  it("prevents Sommerfeld L0 overestimation artifacts in ultralow-kappa chalcogenides and flags negative kappa_L", () => {
    // Ultralow-kappa n-type chalcogenide at 700 K: S = -220 uV/K, sigma = 350 S/cm, kappa_tot = 0.52 W/(m K)
    const kimState = evaluateThermoelectricState({
      temperatureK: 700,
      seebeckUvPerK: -220,
      electricalConductivitySPerCm: 350,
      totalThermalConductivityWPerMK: 0.52,
      lorenzModel: "kim",
    });

    expect(kimState.carrierType).toBe("n-type");
    expect(kimState.unphysicalNegativeKappaL).toBe(false);
    expect(kimState.latticeThermalConductivityWPerMK).toBeGreaterThan(0.11);

    // Naive metallic Sommerfeld L0 = 2.443e-8 overestimates kappa_e (~0.5985 > 0.52), yielding negative kappa_L
    const sommerfeldState = evaluateThermoelectricState({
      temperatureK: 700,
      seebeckUvPerK: -220,
      electricalConductivitySPerCm: 350,
      totalThermalConductivityWPerMK: 0.52,
      lorenzModel: "sommerfeld",
    });

    expect(sommerfeldState.electronicThermalConductivityWPerMK).toBeGreaterThan(0.59);
    expect(sommerfeldState.latticeThermalConductivityWPerMK).toBeLessThan(0);
    expect(sommerfeldState.clampedLatticeThermalConductivityWPerMK).toBe(0);
    expect(sommerfeldState.unphysicalNegativeKappaL).toBe(true);
  });

  it("maintains strict unit equivalence across SI/CGS inputs, forward kappa_L synthesis, and LFA diffusivity", () => {
    const lfa = computeLaserFlashThermalConductivity({
      thermalDiffusivityMm2PerS: 0.8,
      densityGPerCm3: 7.7,
      specificHeatJPerGK: 0.165,
    });
    expect(lfa.totalThermalConductivityWPerMK).toBeCloseTo(1.0164, 12);

    // 1.25 mOhm cm = 1.25e-5 Ohm m -> sigma = 80,000 S/m = 800 S/cm
    const fromMOhmCm = evaluateThermoelectricState({
      temperatureK: 500,
      seebeckUvPerK: -175,
      electricalResistivityMOhmCm: 1.25,
      totalThermalConductivityWPerMK: lfa.totalThermalConductivityWPerMK,
    });

    const fromForwardKappaL = evaluateThermoelectricState({
      temperatureK: 500,
      seebeckVPerK: -175e-6,
      electricalResistivityOhmM: 1.25e-5,
      latticeThermalConductivityWPerMK: fromMOhmCm.latticeThermalConductivityWPerMK,
    });

    expect(fromMOhmCm.electricalConductivitySPerCm).toBeCloseTo(800, 10);
    expect(fromForwardKappaL.totalThermalConductivityWPerMK).toBeCloseTo(
      lfa.totalThermalConductivityWPerMK,
      12,
    );
    expect(fromForwardKappaL.powerFactorUwPerCmK2).toBeCloseTo(
      fromMOhmCm.powerFactorUwPerCmK2,
      12,
    );
    expect(fromForwardKappaL.zT).toBeCloseTo(fromMOhmCm.zT, 12);
  });

  it("computes Ioffe power-generation conversion efficiency eta_max and Peltier cooling COP_max limits", () => {
    // Power generation: T_c = 300 K, T_h = 800 K (eta_Carnot = 62.5%), Z*T_avg = 1.5
    const gen = computeThermoelectricDeviceEfficiency({
      coldSideTemperatureK: 300,
      hotSideTemperatureK: 800,
      zTAverage: 1.5,
    });
    const mOpt = Math.sqrt(2.5);
    const expectedEta = (500 / 800) * ((mOpt - 1) / (mOpt + 300 / 800));

    expect(gen.carnotEfficiencyPercent).toBeCloseTo(62.5, 10);
    expect(gen.optimalLoadResistanceRatio).toBeCloseTo(mOpt, 12);
    expect(gen.maxEfficiency).toBeCloseTo(expectedEta, 12);
    expect(gen.maxEfficiencyPercent).toBeCloseTo(18.567791, 5);

    // Zero figure of merit yields zero efficiency
    const zeroZt = computeThermoelectricDeviceEfficiency({
      coldSideTemperatureK: 300,
      hotSideTemperatureK: 600,
      zTAverage: 0,
    });
    expect(zeroZt.maxEfficiency).toBe(0);
    expect(zeroZt.optimalLoadResistanceRatio).toBe(1);

    // Peltier cooler: T_c = 275 K, T_h = 300 K (DeltaT = 25 K), Z*T_avg = 1.0 -> feasible cooling
    const coolerOk = computeThermoelectricDeviceEfficiency({
      coldSideTemperatureK: 275,
      hotSideTemperatureK: 300,
      zTAverage: 1.0,
    });
    expect(coolerOk.peltierCoolingFeasible).toBe(true);
    expect(coolerOk.peltierMaxDeltaTK).toBeCloseTo(
      0.5 * (1.0 / 287.5) * 275 * 275,
      10,
    );
    expect(coolerOk.peltierMaxCop).not.toBeNull();
    expect(coolerOk.peltierMaxCop as number).toBeGreaterThan(1.4);

    // When DeltaT = 500 K >> DeltaT_max, active Peltier cooling is thermodynamically infeasible
    expect(gen.peltierCoolingFeasible).toBe(false);
    expect(gen.peltierMaxCop).toBeNull();
  });

  it("matches Kim-Ren cumulative engineering eta_max,eng identically to Ioffe eta_max for constant properties", () => {
    // Temperature-independent n-type material across 300..800 K:
    // S = -180 uV/K, sigma = 800 S/cm (8e4 S/m), kappa_tot = 1.6 W/(m K), leg L = 2.5 mm
    const temperatures = [300, 400, 500, 600, 700, 800];
    const points: ThermoelectricStateInput[] = temperatures.map((temperatureK) => ({
      temperatureK,
      seebeckUvPerK: -180,
      electricalConductivitySPerCm: 800,
      totalThermalConductivityWPerMK: 1.6,
    }));

    const curve = evaluateEngineeringThermoelectricCurve({
      points,
      legLengthM: 2.5e-3,
    });

    const zConst = (180e-6 * 180e-6 * 8e4) / 1.6; // K^-1
    const expectedZtAvg = zConst * 550;
    const expectedZtEng = zConst * 500;
    const expectedVoc = -180e-6 * 500; // -0.09 V
    const expectedPdMaxWPerM2 = (expectedVoc * expectedVoc) / (4 * (1 / 8e4) * 2.5e-3);

    expect(curve.alphaHatWeight).toBeCloseTo(1.0, 12);
    expect(curve.jouleHeatWeightWj).toBeCloseTo(0.5, 12);
    expect(curve.averageZt).toBeCloseTo(expectedZtAvg, 12);
    expect(curve.zTEngineering).toBeCloseTo(expectedZtEng, 12);
    expect(curve.openCircuitVoltageV).toBeCloseTo(expectedVoc, 12);
    expect(curve.matchedLoadPowerDensityWPerM2).toBeCloseTo(expectedPdMaxWPerM2, 9);
    expect(curve.engineeringMaxEfficiency).toBeCloseTo(
      curve.ioffeMaxEfficiencyFromAverageZt,
      12,
    );
  });

  it("captures Kim-Ren PNAS 2015 cumulative resistance penalty and sub-window clipping on steep SnSe-like curves", () => {
    // Representative single-crystal SnSe-like curve: low sigma at 300-500 K, sharp zT surge at 700-800 K
    const snseCurve: ThermoelectricStateInput[] = [
      { temperatureK: 300, seebeckUvPerK: 510, electricalConductivitySPerCm: 12, totalThermalConductivityWPerMK: 1.45 },
      { temperatureK: 400, seebeckUvPerK: 540, electricalConductivitySPerCm: 18, totalThermalConductivityWPerMK: 1.12 },
      { temperatureK: 500, seebeckUvPerK: 555, electricalConductivitySPerCm: 32, totalThermalConductivityWPerMK: 0.88 },
      { temperatureK: 600, seebeckUvPerK: 520, electricalConductivitySPerCm: 75, totalThermalConductivityWPerMK: 0.68 },
      { temperatureK: 700, seebeckUvPerK: 410, electricalConductivitySPerCm: 190, totalThermalConductivityWPerMK: 0.54 },
      { temperatureK: 800, seebeckUvPerK: 345, electricalConductivitySPerCm: 295, totalThermalConductivityWPerMK: 0.48 },
    ];

    const fullSpan = evaluateEngineeringThermoelectricCurve({ points: snseCurve });

    expect(fullSpan.peakZtTemperatureK).toBe(800);
    expect(fullSpan.peakZt).toBeGreaterThan(2.3);
    // High resistivity is concentrated near T_c = 300 K, so W_J < 0.5 (more Joule heat drains to cold sink)
    expect(fullSpan.jouleHeatWeightWj).toBeLessThan(0.3);
    // Cold-side parasitic resistance suppresses true cumulative (ZT)_eng efficiency well below naive average-zT Ioffe estimate
    expect(fullSpan.engineeringMaxEfficiencyPercent).toBeGreaterThan(4.0);
    expect(fullSpan.engineeringMaxEfficiencyPercent).toBeLessThan(
      fullSpan.ioffeMaxEfficiencyFromAverageZtPercent,
    );

    // Operating only across the high-temperature [550 K, 780 K] sub-window eliminates the resistive cold tail
    const hotSubWindow = evaluateEngineeringThermoelectricCurve({
      points: snseCurve,
      coldSideTemperatureK: 550,
      hotSideTemperatureK: 780,
    });
    expect(hotSubWindow.deltaTK).toBeCloseTo(230, 10);
    expect(hotSubWindow.zTEngineering).toBeGreaterThan(fullSpan.zTEngineering);
  });

  it("enforces physical validation guardrails on temperatures, transport inputs, and curve bounds", () => {
    expect(() =>
      evaluateThermoelectricState({
        temperatureK: 0,
        seebeckUvPerK: 150,
        electricalConductivitySPerCm: 500,
        totalThermalConductivityWPerMK: 1.2,
      }),
    ).toThrow(/temperatureK/);

    expect(() =>
      evaluateThermoelectricState({
        temperatureK: 300,
        seebeckUvPerK: 150,
        electricalConductivitySPerCm: 500,
        electricalConductivitySPerM: 50000,
        totalThermalConductivityWPerMK: 1.2,
      }),
    ).toThrow(/exactly one electrical transport/i);

    expect(() =>
      computeThermoelectricDeviceEfficiency({
        coldSideTemperatureK: 500,
        hotSideTemperatureK: 400,
        zTAverage: 1.0,
      }),
    ).toThrow(/strictly greater/i);

    expect(() =>
      evaluateEngineeringThermoelectricCurve({
        points: [
          { temperatureK: 300, seebeckUvPerK: 150, electricalConductivitySPerCm: 500, totalThermalConductivityWPerMK: 1.2 },
          { temperatureK: 600, seebeckUvPerK: 200, electricalConductivitySPerCm: 400, totalThermalConductivityWPerMK: 1.0 },
        ],
        coldSideTemperatureK: 250,
        hotSideTemperatureK: 600,
      }),
    ).toThrow(/within measured span/i);
  });

  it("supports custom and non-degenerate SPB Lorenz models as well as compensated bipolar zero-Seebeck states", () => {
    const customState = evaluateThermoelectricState({
      temperatureK: 400,
      seebeckUvPerK: 0,
      electricalConductivitySPerM: 5.0e4,
      totalThermalConductivityWPerMK: 1.2,
      lorenzModel: "custom",
      customLorenzNumber1e8WOhmPerK2: 1.85,
    });

    expect(customState.carrierType).toBe("compensated");
    expect(customState.powerFactorWPerMK2).toBe(0);
    expect(customState.zT).toBe(0);
    expect(customState.electronicThermalConductivityWPerMK).toBeCloseTo(
      1.85e-8 * 5.0e4 * 400,
      12,
    );
    expect(customState.latticeThermalConductivityWPerMK).toBeCloseTo(
      1.2 - 0.37,
      12,
    );

    const nonDegState = evaluateThermoelectricState({
      temperatureK: 400,
      seebeckUvPerK: 280,
      electricalConductivitySPerM: 2.0e4,
      totalThermalConductivityWPerMK: 1.0,
      lorenzModel: "non_degenerate",
    });
    expect(nonDegState.lorenzNumber1e8WOhmPerK2).toBeCloseTo(
      NON_DEGENERATE_LORENZ_NUMBER_1E8_W_OHM_PER_K2,
      12,
    );
  });
});
