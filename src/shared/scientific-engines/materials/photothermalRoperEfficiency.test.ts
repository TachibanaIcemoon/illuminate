import { describe, expect, it } from "vitest";
import {
  computeEffectiveHydrogelEnthalpyKJPerKg,
  computePhotothermalRoperEfficiency,
  computeSolarEvaporationEfficiency,
  computeWaterLatentHeatVapKJPerKg,
  fitGravimetricEvaporationRate,
  fitRoperCoolingTimeConstant,
  ONE_SUN_IRRADIANCE_W_PER_M2,
  QUARTZ_SPECIFIC_HEAT_J_PER_G_K,
  renderPhotothermalRoperSvg,
  WATER_LATENT_HEAT_25C_KJ_PER_KG,
  WATER_LATENT_HEAT_100C_KJ_PER_KG,
  WATER_SPECIFIC_HEAT_J_PER_G_K,
} from "./photothermalRoperEfficiency.js";

describe("photothermalRoperEfficiency scientific engine", () => {
  it("recovers exact cooling time constant tau_s and R^2 = 1 from analytical Newtonian cooling decay", () => {
    const ambientTempC = 25.0;
    const maxTempC = 52.0; // ΔT_max = 27.0 K
    const trueTauSec = 240.0;
    const t0 = 600;

    const coolingTimes = [0, 45, 90, 135, 180, 240, 300, 360, 450, 540];
    const coolingCurve = coolingTimes.map((dt) => ({
      timeSec: t0 + dt,
      tempC: ambientTempC + (maxTempC - ambientTempC) * Math.exp(-dt / trueTauSec),
    }));
    // Append an asymptotic equilibrium tail point at T = T_amb (theta = 0 -> excluded from -ln(theta) fit)
    coolingCurve.push({ timeSec: t0 + 2400, tempC: ambientTempC });

    const fit = fitRoperCoolingTimeConstant({
      coolingCurve,
      ambientTempC,
      minTheta: 0.05,
    });

    expect(fit.maxTempC).toBeCloseTo(52.0, 8);
    expect(fit.deltaTMaxK).toBeCloseTo(27.0, 8);
    expect(fit.coolingOnsetTimeSec).toBe(600);
    expect(fit.tauSec).toBeCloseTo(240.0, 8);
    expect(fit.interceptSec).toBeCloseTo(0, 8);
    expect(fit.rSquared).toBeCloseTo(1.0, 10);
    expect(fit.rmseSec).toBeCloseTo(0, 8);
    expect(fit.tempRmseC).toBeCloseTo(0, 8);
    expect(fit.usedPointCount).toBe(10);
    expect(fit.excludedPointCount).toBe(1);
    expect(fit.points[10].includedInFit).toBe(false);
    expect(fit.points[10].negLnTheta).toBeNull();
    expect(fit.fitQualityWarning).toBeUndefined();
  });

  it("computes exact 808 nm Roper photothermal conversion efficiency eta_PT% from full heating-cooling cycle", () => {
    // System: 1.000 g aqueous dispersion (Cp = 4.184 J g^-1 K^-1) -> C_total = 4.184 J/K
    // tau_s = 250.0 s -> hS = 4.184 / 250.0 = 0.016736 W/K = 16.736 mW/K
    // T_amb = 24.0 °C, T_max = 49.0 °C -> ΔT_max = 25.0 K -> Q_total = 0.4184 W
    // Q_0 = 25.0 mW = 0.025 W -> Q_NP = 0.3934 W
    // I = 1.000 W @ 808 nm, A_808 = 1.000 -> 1 - 10^-1 = 0.90 -> P_abs = 0.90 W
    // eta_PT = 0.3934 / 0.90 = 43.711111...%
    const ambientTempC = 24.0;
    const maxTempC = 49.0;
    const tauSec = 250.0;
    const laserOffTimeSec = 600;

    const fullCycle = [
      // Heating branch (0..600 s)
      { timeSec: 0, tempC: 24.0 },
      { timeSec: 150, tempC: 36.2 },
      { timeSec: 300, tempC: 43.5 },
      { timeSec: 450, tempC: 47.2 },
      // Laser turned off at 600 s -> Newtonian cooling branch
      ...[0, 50, 100, 150, 200, 250, 320, 400, 500].map((dt) => ({
        timeSec: laserOffTimeSec + dt,
        tempC: ambientTempC + (maxTempC - ambientTempC) * Math.exp(-dt / tauSec),
      })),
    ];

    const res = computePhotothermalRoperEfficiency({
      sampleName: "Au-Nanorods",
      wavelengthNm: 808,
      ambientTempC,
      coolingCurve: fullCycle,
      laserOffTimeSec,
      solutionMassGrams: 1.0,
      laserPowerWatts: 1.0,
      absorbanceAtWavelength: 1.0,
      baselineHeatMw: 25.0,
    });

    expect(res.totalHeatCapacityJPerK).toBeCloseTo(WATER_SPECIFIC_HEAT_J_PER_G_K, 8);
    expect(res.tauSec).toBeCloseTo(250.0, 8);
    expect(res.hSWattsPerK).toBeCloseTo(0.016736, 8);
    expect(res.hSMwPerK).toBeCloseTo(16.736, 6);
    expect(res.deltaTMaxK).toBeCloseTo(25.0, 8);
    expect(res.absorptanceFraction).toBeCloseTo(0.9, 10);
    expect(res.absorbedOpticalPowerWatts).toBeCloseTo(0.9, 10);
    expect(res.totalSteadyStateHeatWatts).toBeCloseTo(0.4184, 8);
    expect(res.baselineHeatWatts).toBeCloseTo(0.025, 8);
    expect(res.netPhotothermalHeatWatts).toBeCloseTo(0.3934, 8);
    expect(res.etaPtPercent).toBeCloseTo((0.3934 / 0.9) * 100, 6);
    expect(res.externalHeatingEfficiencyPercent).toBeCloseTo(39.34, 6);
    expect(res.specificTempRiseKPerWatt).toBeCloseTo(25.0, 8);
    expect(res.warnings).toHaveLength(0);
  });

  it("accounts for quartz cuvette thermal inertia and derives Q_0 automatically from blank solvent control", () => {
    // 1.0 g water (4.184 J/K) + 3.2 g fused quartz cuvette (3.2 * 0.739 = 2.3648 J/K) = 6.5488 J/K
    // tau_s = 327.44 s -> hS = 6.5488 / 327.44 = 0.020000 W/K = 20.0 mW/K
    // Sample ΔT_max = 22.0 K -> Q_total = 0.440 W
    // Blank pure water + cuvette ΔT_max,0 = 2.5 K (with blank tau_s,0 = 327.44 s) -> Q_0 = 0.050 W
    // Net Q_NP = 0.390 W
    // Irradiance = 1.5 W/cm^2 over 0.8 cm^2 spot -> I = 1.20 W; integrating-sphere absorptance f_abs = 0.975
    // P_abs = 1.17 W -> eta_PT = 0.390 / 1.17 = 33.333333...%
    const blankTau = 327.44;
    const blankCooling = [0, 80, 160, 240, 320].map((t) => ({
      timeSec: t,
      tempC: 25.0 + 2.5 * Math.exp(-t / blankTau),
    }));

    const res = computePhotothermalRoperEfficiency({
      ambientTempC: 25.0,
      maxTempC: 47.0,
      tauSec: 327.44,
      solutionMassGrams: 1.0,
      containerMassGrams: 3.2,
      irradianceWPerCm2: 1.5,
      beamAreaCm2: 0.8,
      absorptanceFraction: 0.975,
      blankControl: {
        ambientTempC: 25.0,
        coolingCurve: blankCooling,
      },
    });

    const expectedC = 1.0 * WATER_SPECIFIC_HEAT_J_PER_G_K + 3.2 * QUARTZ_SPECIFIC_HEAT_J_PER_G_K;
    expect(res.totalHeatCapacityJPerK).toBeCloseTo(expectedC, 8);
    expect(res.thermalComponents).toHaveLength(2);
    expect(res.hSWattsPerK).toBeCloseTo(0.02, 8);
    expect(res.incidentLaserPowerWatts).toBeCloseTo(1.2, 8);
    expect(res.baselineHeatWatts).toBeCloseTo(0.05, 6);
    expect(res.netPhotothermalHeatWatts).toBeCloseTo(0.39, 6);
    expect(res.etaPtPercent).toBeCloseTo((0.39 / 1.17) * 100, 5);
  });

  it("emits diagnostic physical warnings for non-exponential cooling (R^2 < 0.98), A_lambda > 3, and eta_PT > 100%", () => {
    const distortedCooling = [
      { timeSec: 0, tempC: 55.0 },
      { timeSec: 60, tempC: 42.0 },
      { timeSec: 120, tempC: 40.5 }, // convective stall distortion
      { timeSec: 180, tempC: 31.0 },
      { timeSec: 240, tempC: 29.8 },
    ];

    const res = computePhotothermalRoperEfficiency({
      ambientTempC: 25.0,
      coolingCurve: distortedCooling,
      totalHeatCapacityJPerK: 8.5, // intentionally over-counted thermal mass -> pushes eta_PT > 100%
      laserPowerMw: 500,
      absorbanceAtWavelength: 3.5,
      baselineHeatWatts: 0,
    });

    expect(res.coolingFit!.rSquared).toBeLessThan(0.98);
    expect(res.etaPtPercent).toBeGreaterThan(100);
    expect(res.warnings.some((w) => w.includes("R^2"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("exceeds 100%"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("A_λ = 3.50"))).toBe(true);
  });

  it("matches IAPWS-IF97 pure water latent heat across 0..100 °C and computes hydrogel cluster-reduced E_equ", () => {
    expect(ONE_SUN_IRRADIANCE_W_PER_M2).toBe(1000);
    expect(computeWaterLatentHeatVapKJPerKg(0)).toBeCloseTo(2500.9, 1);
    expect(computeWaterLatentHeatVapKJPerKg(25)).toBeCloseTo(WATER_LATENT_HEAT_25C_KJ_PER_KG, 1);
    expect(computeWaterLatentHeatVapKJPerKg(40)).toBeCloseTo(2406.0, 0);
    expect(computeWaterLatentHeatVapKJPerKg(100)).toBeCloseTo(WATER_LATENT_HEAT_100C_KJ_PER_KG, 1);

    // Zhao & Yu (Nat. Nanotechnol. 2018) dark evaporation assay: hydrogel evaporates 1.45x pure water in dark
    const equEnthalpy = computeEffectiveHydrogelEnthalpyKJPerKg({
      referenceWaterDarkRateKgPerM2H: 0.12,
      sampleDarkRateKgPerM2H: 0.174,
      darkTempC: 25,
    });
    expect(equEnthalpy).toBeCloseTo(computeWaterLatentHeatVapKJPerKg(25) * (0.12 / 0.174), 6);
    expect(equEnthalpy).toBeLessThan(1700);
  });

  it("computes interfacial solar steam generation efficiency with dark subtraction, sensible heat, and C_opt scaling", () => {
    // 1 Sun = 100 mW/cm^2 = 1000 W/m^2
    // m_light = 1.52 kg m^-2 h^-1, m_dark = 0.12 kg m^-2 h^-1 -> m_net = 1.40 kg m^-2 h^-1
    // T_0 = 25 °C, T_vap = 40 °C -> q_sensible = 4.184 * 15 = 62.76 kJ/kg
    const oneSun = computeSolarEvaporationEfficiency({
      sampleName: "Ti3C2Tx MXene Aerogel",
      lightEvaporationRateKgPerM2H: 1.52,
      darkEvaporationRateKgPerM2H: 0.12,
      initialWaterTempC: 25,
      vaporizationTempC: 40,
      solarIrradianceMwPerCm2: 100,
      opticalConcentration: 1,
    });

    const expectedLatent40 = computeWaterLatentHeatVapKJPerKg(40);
    const expectedSensible = 4.184 * 15;
    const expectedTotalH = expectedSensible + expectedLatent40;
    const expectedHeatFluxWPerM2 = (1.4 / 3600) * (expectedTotalH * 1000);

    expect(oneSun.netEvaporationRateKgPerM2H).toBeCloseTo(1.4, 8);
    expect(oneSun.sensibleEnthalpyKJPerKg).toBeCloseTo(62.76, 6);
    expect(oneSun.bulkWaterLatentHeatKJPerKg).toBeCloseTo(expectedLatent40, 6);
    expect(oneSun.totalPhaseChangeEnthalpyKJPerKg).toBeCloseTo(expectedTotalH, 6);
    expect(oneSun.totalIncidentSolarFluxWPerM2).toBeCloseTo(1000, 8);
    expect(oneSun.evaporativeHeatFluxWPerM2).toBeCloseTo(expectedHeatFluxWPerM2, 6);
    expect(oneSun.solarToVaporEfficiencyPercent).toBeCloseTo(expectedHeatFluxWPerM2 / 10, 6);
    expect(oneSun.solarToVaporEfficiencyPercent).toBeGreaterThan(95);
    expect(oneSun.solarToVaporEfficiencyPercent).toBeLessThan(97);
    expect(oneSun.latentOnlyEfficiencyPercent).toBeLessThan(oneSun.solarToVaporEfficiencyPercent);
    expect(oneSun.exceedsSingleEffectLimit).toBe(false);

    // At 5 suns (5000 W/m^2) with 5x net evaporation rate (7.0 kg m^-2 h^-1), efficiency must be identical
    const fiveSun = computeSolarEvaporationEfficiency({
      lightEvaporationRateKgPerM2H: 7.12,
      darkEvaporationRateKgPerM2H: 0.12,
      initialWaterTempC: 25,
      vaporizationTempC: 40,
      solarIrradianceWPerM2: 1000,
      opticalConcentration: 5,
    });
    expect(fiveSun.solarToVaporEfficiencyPercent).toBeCloseTo(
      oneSun.solarToVaporEfficiencyPercent,
      6,
    );
  });

  it("regresses balance mass-loss time series and calibrates super-flux hydrogel efficiency below 100%", () => {
    // 4.0 cm^2 hydrogel disk losing 0.90 g over 3600 s (1 h) -> gross rate = 10 * 0.90 / 4.0 = 2.25 kg m^-2 h^-1
    // Dark loss = 0.06 g over 3600 s -> dark rate = 0.15 kg m^-2 h^-1 -> net rate = 2.10 kg m^-2 h^-1
    const massLossSeries = [0, 600, 1200, 1800, 2400, 3000, 3600].map((t) => ({
      timeSec: t,
      massGrams: 45.0 - (0.9 * t) / 3600,
    }));

    const fitCheck = fitGravimetricEvaporationRate({
      massSeries: massLossSeries,
      absorberAreaCm2: 4.0,
    });
    expect(fitCheck.evaporationRateKgPerM2H).toBeCloseTo(2.25, 8);
    expect(fitCheck.rSquared).toBeCloseTo(1.0, 10);

    // 1) Uncalibrated bulk-water enthalpy calculation flags > 100% single-effect limit
    const uncalibrated = computeSolarEvaporationEfficiency({
      massLossSeries,
      absorberAreaCm2: 4.0,
      darkMassLossGrams: 0.06,
      darkDurationSec: 3600,
      initialWaterTempC: 25,
      vaporizationTempC: 36,
    });
    expect(uncalibrated.netEvaporationRateKgPerM2H).toBeCloseTo(2.1, 8);
    expect(uncalibrated.solarToVaporEfficiencyPercent).toBeGreaterThan(140);
    expect(uncalibrated.exceedsSingleEffectLimit).toBe(true);

    // 2) Calibrated with DSC equivalent vaporization enthalpy E_equ = 1500 kJ/kg
    const calibrated = computeSolarEvaporationEfficiency({
      massLossSeries,
      absorberAreaCm2: 4.0,
      darkMassLossGrams: 0.06,
      darkDurationSec: 3600,
      initialWaterTempC: 25,
      vaporizationTempC: 36,
      customVaporizationEnthalpyKJPerKg: 1500,
    });
    const expectedCalibratedH = 4.184 * (36 - 25) + 1500; // 1546.024 kJ/kg
    const expectedEff = ((2.1 * expectedCalibratedH) / (3.6 * 1000)) * 100;
    expect(calibrated.solarToVaporEfficiencyPercent).toBeCloseTo(expectedEff, 6);
    expect(calibrated.solarToVaporEfficiencyPercent).toBeLessThan(100);
    expect(calibrated.exceedsSingleEffectLimit).toBe(false);
    expect(calibrated.bulkWaterReferenceEfficiencyPercent).toBeCloseTo(
      uncalibrated.solarToVaporEfficiencyPercent,
      6,
    );
  });

  it("renders a valid dual-panel standalone SVG with XML entity escaping", () => {
    const coolingCurve = [0, 60, 120, 180, 240, 300].map((t) => ({
      timeSec: t,
      tempC: 25 + 20 * Math.exp(-t / 200),
    }));

    const res = computePhotothermalRoperEfficiency({
      sampleName: 'CuS/PDA <Core&Shell> "NIR"',
      wavelengthNm: 1064,
      ambientTempC: 25,
      coolingCurve,
      solutionMassGrams: 1.0,
      laserPowerWatts: 0.8,
      absorbanceAtWavelength: 1.2,
      baselineHeatMw: 15,
    });

    expect(res.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(res.svg.endsWith("</svg>")).toBe(true);
    expect(res.svg).toContain('data-series="cooling-exp-curve"');
    expect(res.svg).toContain('data-series="cooling-point"');
    expect(res.svg).toContain('data-series="roper-fit-line"');
    expect(res.svg).toContain('data-series="roper-point"');
    expect(res.svg).toContain("&lt;Core&amp;Shell&gt; &quot;NIR&quot;");

    const customSvg = renderPhotothermalRoperSvg(res, {
      width: 860,
      height: 420,
      title: "Custom Roper Figure",
    });
    expect(customSvg).toContain('viewBox="0 0 860 420"');
    expect(customSvg).toContain("Custom Roper Figure");
  });

  it("enforces strict thermodynamic & physical positivity guards via RangeError", () => {
    // T_max <= T_amb
    expect(() =>
      computePhotothermalRoperEfficiency({
        ambientTempC: 30,
        maxTempC: 28,
        tauSec: 200,
        solutionMassGrams: 1.0,
        laserPowerWatts: 1.0,
        absorbanceAtWavelength: 1.0,
      }),
    ).toThrow(RangeError);

    // Rising temperature during supposed dark cooling -> negative tau_s
    expect(() =>
      fitRoperCoolingTimeConstant({
        ambientTempC: 25,
        maxTempC: 45,
        coolingCurve: [
          { timeSec: 0, tempC: 30 },
          { timeSec: 60, tempC: 35 },
          { timeSec: 120, tempC: 40 },
        ],
      }),
    ).toThrow(RangeError);

    // Missing thermal mass
    expect(() =>
      computePhotothermalRoperEfficiency({
        ambientTempC: 25,
        maxTempC: 45,
        tauSec: 200,
        laserPowerWatts: 1.0,
        absorbanceAtWavelength: 1.0,
      }),
    ).toThrow(RangeError);

    // Zero optical absorbance
    expect(() =>
      computePhotothermalRoperEfficiency({
        ambientTempC: 25,
        maxTempC: 45,
        tauSec: 200,
        solutionMassGrams: 1.0,
        laserPowerWatts: 1.0,
        absorbanceAtWavelength: 0,
      }),
    ).toThrow(RangeError);

    // Dark evaporation rate exceeding light evaporation rate
    expect(() =>
      computeSolarEvaporationEfficiency({
        lightEvaporationRateKgPerM2H: 0.15,
        darkEvaporationRateKgPerM2H: 0.25,
      }),
    ).toThrow(RangeError);
  });
});
