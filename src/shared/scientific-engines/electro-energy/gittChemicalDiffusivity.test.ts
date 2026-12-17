import { describe, expect, it } from "vitest";
import {
  FARADAY_CONSTANT_C_PER_MOL,
  GAS_CONSTANT_J_PER_MOL_K,
  analyzeGittPulseStep,
  analyzeMultiPulseGittTitration,
  computeThinFilmGittDiffusivity,
  computeWeppnerHugginsDiffusivity,
  evaluateSqrtTimeLinearity,
  resolveGittCharacteristicLengthCm,
  type GittMassMolarVolumeGeometry,
  type GittPulseInput,
  type GittThinFilmGeometry,
  type GittTransientPoint,
} from "./gittChemicalDiffusivity.js";

describe("gittChemicalDiffusivity numerical engine", () => {
  it("evaluates the exact Weppner-Huggins molar-volume diffusivity equation and crystal-density equivalence", () => {
    // L_eff = (m_B * V_M) / (M_B * S) = (0.020 * 20.0) / (100.0 * 4.0) = 1.0e-3 cm
    // D = (4 / (pi * 600)) * (1e-3)^2 * (0.012 / 0.040)^2 = 6.0e-10 / pi cm^2/s
    const dDirect = computeWeppnerHugginsDiffusivity({
      pulseDurationSec: 600,
      activeMassG: 0.02,
      molarVolumeCm3PerMol: 20.0,
      molarMassGPerMol: 100.0,
      electrodeAreaCm2: 4.0,
      deltaEsV: 0.012,
      deltaETauV: 0.04,
    });

    const expectedD = 6.0e-10 / Math.PI;
    expect(dDirect).toBeCloseTo(expectedD, 18);

    // Equivalent specification via crystal density rho_B = M_B / V_M = 100 / 20 = 5.0 g cm^-3
    const densityGeometry: GittMassMolarVolumeGeometry = {
      mode: "mass_molar_volume",
      activeMassG: 0.02,
      molarMassGPerMol: 100.0,
      crystalDensityGPerCm3: 5.0,
      electrodeAreaCm2: 4.0,
    };
    expect(resolveGittCharacteristicLengthCm(densityGeometry)).toBeCloseTo(1.0e-3, 12);

    const stepResult = analyzeGittPulseStep(
      {
        pulseDurationSec: 600,
        deltaEsV: 0.012,
        deltaETauV: 0.04,
      },
      densityGeometry,
    );
    expect(stepResult.diffusivityCm2PerSec).toBeCloseTo(expectedD, 18);
    expect(stepResult.diffusivityM2PerSec).toBeCloseTo(expectedD * 1.0e-4, 22);
    expect(stepResult.fourierNumber).toBeCloseTo((4 / Math.PI) * 0.09, 12);
    expect(stepResult.satisfiesSemiInfiniteCondition).toBe(true);
    expect(stepResult.warnings).toEqual([]);
  });

  it("matches thin-film L^2 variant identically to Weppner-Huggins mass-volume and spherical R_p/3 geometry", () => {
    const thicknessCm = 5.0e-5; // 500 nm sputtered LiCoO2 thin film
    const areaCm2 = 1.13;
    const molarMass = 97.87;
    const molarVolume = 19.38;
    // Active mass of dense film: m_B = (M_B / V_M) * S * L
    const filmActiveMassG = (molarMass / molarVolume) * areaCm2 * thicknessCm;

    const dThinFilm = computeThinFilmGittDiffusivity({
      pulseDurationSec: 120,
      thicknessCm,
      deltaEsV: -0.015,
      deltaETauV: -0.06,
    });

    const dWeppner = computeWeppnerHugginsDiffusivity({
      pulseDurationSec: 120,
      activeMassG: filmActiveMassG,
      molarVolumeCm3PerMol: molarVolume,
      molarMassGPerMol: molarMass,
      electrodeAreaCm2: areaCm2,
      deltaEsV: -0.015,
      deltaETauV: -0.06,
    });

    expect(dThinFilm).toBeCloseTo(dWeppner, 20);

    // Spherical particle of radius R_p = thicknessCm has L_eff = R_p / 3 => D_sphere = D_film / 9
    const sphereStep = analyzeGittPulseStep(
      {
        pulseDurationSec: 120,
        deltaEsV: -0.015,
        deltaETauV: -0.06,
      },
      {
        mode: "spherical_particle",
        particleRadiusCm: thicknessCm,
      },
    );
    expect(sphereStep.characteristicLengthCm).toBeCloseTo(thicknessCm / 3, 14);
    expect(sphereStep.diffusivityCm2PerSec).toBeCloseTo(dThinFilm / 9, 20);
  });

  it("recovers exact D_ion, R^2 = 1.0, and internal iR resistance from a synthetic semi-infinite sqrt(t) pulse trace", () => {
    const trueDCm2PerSec = 2.5e-11;
    const thicknessCm = 5.0e-4; // 5 um characteristic diffusion length
    const tauSec = 400;
    const currentA = -2.0e-4; // -0.20 mA cathodic discharge pulse
    const trueInternalROhm = 35.0; // -> DeltaE_IR = -7.0 mV
    const eSteadyStartV = 3.92;
    const deltaEsV = -0.015;
    const eSteadyEndV = eSteadyStartV + deltaEsV;

    // From D = (4 * L^2 / (pi * tau^2)) * (DeltaE_s / k)^2 => k = -2 * L * |DeltaE_s| / (tau * sqrt(pi * D))
    const trueSlopeVPerSqrtSec =
      -(2 * thicknessCm * Math.abs(deltaEsV)) /
      (tauSec * Math.sqrt(Math.PI * trueDCm2PerSec));
    const postIrStartV = eSteadyStartV + currentA * trueInternalROhm;

    // Include t = 0 pre-pulse rested OCV plus 12 post-iR transient timestamps
    const timestamps = [1, 4, 9, 16, 25, 49, 81, 121, 169, 225, 324, 400];
    const pulseTransientPoints: GittTransientPoint[] = [
      { timeSec: 0, potentialV: eSteadyStartV },
      ...timestamps.map((t) => ({
        timeSec: t,
        potentialV: postIrStartV + trueSlopeVPerSqrtSec * Math.sqrt(t),
      })),
    ];

    const thinFilmGeo: GittThinFilmGeometry = {
      mode: "thin_film",
      thicknessCm,
      electrodeAreaCm2: 1.5,
    };

    const result = analyzeGittPulseStep(
      {
        pulseDurationSec: tauSec,
        currentA,
        steadyStateEndV: eSteadyEndV,
        pulseTransientPoints,
      },
      thinFilmGeo,
    );

    expect(result.sqrtTimeLinearity).not.toBeNull();
    expect(result.sqrtTimeLinearity!.rSquared).toBeCloseTo(1.0, 12);
    expect(result.sqrtTimeLinearity!.isLinear).toBe(true);
    expect(result.sqrtTimeLinearity!.fittedPointCount).toBe(12); // t=0 excluded automatically
    expect(result.sqrtTimeLinearity!.interceptPostIrV).toBeCloseTo(postIrStartV, 12);
    expect(result.sqrtTimeLinearity!.slopeVPerSqrtSec).toBeCloseTo(trueSlopeVPerSqrtSec, 12);

    expect(result.irDropV).toBeCloseTo(-0.007, 12);
    expect(result.internalResistanceOhm).toBeCloseTo(35.0, 10);
    expect(result.arealResistanceOhmCm2).toBeCloseTo(52.5, 10);
    expect(result.diffusivityCm2PerSec).toBeCloseTo(trueDCm2PerSec, 22);
    expect(result.slopeBasedDiffusivityCm2PerSec).toBeCloseTo(trueDCm2PerSec, 22);
    expect(result.warnings).toEqual([]);
  });

  it("isolates linear sqrt(t) kinetic window via fitWindowSec while flagging full-span non-linearity", () => {
    const e0Plus = 3.65;
    const trueSlope = 0.0025; // +2.5 mV / s^0.5 charging slope
    const times = [0.25, 0.5, 1, 2, 9, 16, 25, 49, 81, 121, 169, 196, 300, 450, 600];

    const distortedPoints: GittTransientPoint[] = times.map((t) => {
      if (t < 5) {
        // Early capacitive double-layer lag
        return {
          timeSec: t,
          potentialV: e0Plus - 0.025 * Math.exp(-t / 0.8) + trueSlope * Math.sqrt(t),
        };
      }
      if (t <= 200) {
        // Pure semi-infinite Fickian sqrt(t) window
        return {
          timeSec: t,
          potentialV: e0Plus + trueSlope * Math.sqrt(t),
        };
      }
      // Late finite-boundary saturation bending steeply linear/quadratic in t
      const dt = t - 200;
      return {
        timeSec: t,
        potentialV: e0Plus + trueSlope * Math.sqrt(t) + 1.8e-4 * dt + 4.5e-7 * dt * dt,
      };
    });

    const unwindowed = evaluateSqrtTimeLinearity(distortedPoints);
    expect(unwindowed.rSquared).toBeLessThan(0.95);
    expect(unwindowed.isLinear).toBe(false);

    const windowed = evaluateSqrtTimeLinearity(distortedPoints, {
      fitWindowSec: [9, 196],
      minRSquared: 0.999,
    });
    expect(windowed.fittedPointCount).toBe(8);
    expect(windowed.rSquared).toBeCloseTo(1.0, 12);
    expect(windowed.isLinear).toBe(true);
    expect(windowed.slopeVPerSqrtSec).toBeCloseTo(trueSlope, 12);
    expect(windowed.interceptPostIrV).toBeCloseTo(e0Plus, 12);
  });

  it("flags semi-infinite Fourier violation (tau not << L^2/D) and incomplete OCV relaxation drift", () => {
    // Ratio |DeltaE_s / DeltaE_tau| = 0.035 / 0.050 = 0.7 => Fo = (4/pi) * 0.49 = 0.62389 > 0.3
    // Relaxation tail drifting at 18 mV/h = 5.0e-6 V/s (> 5 mV/h threshold)
    const relaxationPoints: GittTransientPoint[] = [
      { timeSec: 0, potentialV: 4.08 },
      { timeSec: 600, potentialV: 4.045 },
      { timeSec: 1200, potentialV: 4.038 },
      { timeSec: 1500, potentialV: 4.0365 },
      { timeSec: 1800, potentialV: 4.035 }, // last 300 s drops 1.5 mV => 5e-6 V/s = 18 mV/h
    ];

    const step = analyzeGittPulseStep(
      {
        pulseDurationSec: 900,
        steadyStateStartV: 4.0,
        pulseStartPostIrV: 4.01,
        pulseEndV: 4.06, // DeltaE_tau = +0.050 V
        relaxationPoints, // final = 4.035 V => DeltaE_s = +0.035 V
      },
      {
        mode: "thin_film",
        thicknessCm: 1.0e-4,
      },
    );

    expect(step.deltaEsV).toBeCloseTo(0.035, 10);
    expect(step.deltaETauV).toBeCloseTo(0.05, 10);
    expect(step.fourierNumber).toBeCloseTo((4 / Math.PI) * 0.49, 10);
    expect(step.satisfiesSemiInfiniteCondition).toBe(false);
    expect(step.relaxationEndDriftMvPerHour).toBeCloseTo(18.0, 8);
    expect(step.warnings).toContain("semi_infinite_condition_violated");
    expect(step.warnings).toContain("incomplete_ocv_relaxation");
  });

  it("tracks multi-pulse SOC charge sweep and pinpoints a two-phase coexistence plateau D_ion minimum", () => {
    const geometry: GittMassMolarVolumeGeometry = {
      mode: "mass_molar_volume",
      activeMassG: 0.015,
      molarMassGPerMol: 157.76, // LiFePO4 host
      molarVolumeCm3PerMol: 43.8,
      electrodeAreaCm2: 12.0,
    };

    // 8 equal charge pulses: solid-solution wings at low/high SOC, sharp two-phase plateau at pulse index 3 (4th step)
    const deltaEsProfileV = [0.022, 0.016, 0.008, 0.0004, 0.003, 0.011, 0.019, 0.025];
    const pulses: GittPulseInput[] = deltaEsProfileV.map((dEs, idx) => ({
      stepIndex: idx + 1,
      pulseDurationSec: 300,
      currentA: 3.0e-4, // +0.30 mA anodic delithiation
      deltaEsV: dEs,
      deltaETauV: 0.065,
      irDropMagnitudeV: 0.006, // 20 Ohm internal resistance
      steadyStateStartV: 3.35 + idx * 0.01,
      steadyStateEndV: 3.35 + idx * 0.01 + dEs,
    }));

    const summary = analyzeMultiPulseGittTitration({
      geometry,
      pulses,
    });

    expect(summary.titrationPolarity).toBe("charge");
    expect(summary.stepCount).toBe(8);
    expect(summary.steps[0].socStart).toBeCloseTo(0.0, 10);
    expect(summary.steps[0].socMid).toBeCloseTo(0.0625, 10);
    expect(summary.steps[7].socEnd).toBeCloseTo(1.0, 10);

    // 4th step (index 3) has socMid = (0.375 + 0.500)/2 = 0.4375 and minimum D_ion
    expect(summary.minDiffusivitySocMid).toBeCloseTo(0.4375, 10);
    expect(summary.maxDiffusivitySocMid).toBeCloseTo(0.9375, 10);
    expect(summary.steps[3].warnings).toContain("two_phase_plateau_near_zero_delta_es");
    expect(summary.geometricMeanDiffusivityCm2PerSec).not.toBeNull();
    expect(summary.geometricMeanDiffusivityCm2PerSec!).toBeLessThan(
      summary.arithmeticMeanDiffusivityCm2PerSec,
    );
    expect(summary.meanInternalResistanceOhm).toBeCloseTo(20.0, 10);
    // Total charge = 8 * (0.3e-3 A * 300 s / 3.6) = 0.20 mAh => specific = 0.20 / 0.015 = 13.3333 mAh/g
    expect(summary.totalTitratedCapacityMah).toBeCloseTo(0.2, 10);
    expect(summary.totalSpecificCapacityMahPerG).toBeCloseTo(0.2 / 0.015, 10);
  });

  it("computes Faraday stoichiometry increments, Darken thermodynamic factor W, and jump diffusivity D_J = D / W", () => {
    const activeMassG = 0.019574; // n_B = 0.019574 / 97.87 = 2.0e-4 mol CoO2
    const molarMassGPerMol = 97.87;
    const geometry: GittMassMolarVolumeGeometry = {
      mode: "mass_molar_volume",
      activeMassG,
      molarMassGPerMol,
      molarVolumeCm3PerMol: 19.38,
      electrodeAreaCm2: 8.0,
    };

    const currentA = -4.0e-4; // -0.40 mA cathodic lithiation (inserts Li+)
    const tauSec = 482.4266606; // |I|*tau / F = 2.0e-6 mol Li+ => Delta_delta = +0.010 per step!
    const temperatureK = 298.15;

    const result = analyzeMultiPulseGittTitration({
      geometry,
      initialStoichiometryDelta: 0.5,
      options: { temperatureK, ionValenceZ: 1 },
      pulses: [
        {
          pulseDurationSec: tauSec,
          currentA,
          deltaEsV: -0.018,
          deltaETauV: -0.054,
        },
        {
          pulseDurationSec: tauSec,
          currentA,
          deltaEsV: -0.015,
          deltaETauV: -0.05,
        },
      ],
    });

    expect(result.titrationPolarity).toBe("discharge");
    const step1 = result.steps[0];
    expect(step1.socStart).toBeCloseTo(1.0, 10);
    expect(step1.socEnd).toBeCloseTo(0.5, 10);
    expect(step1.deltaStoichiometry).toBeCloseTo(0.01, 8);
    expect(step1.stoichiometryStart).toBeCloseTo(0.5, 10);
    expect(step1.stoichiometryMid).toBeCloseTo(0.505, 8);
    expect(step1.stoichiometryEnd).toBeCloseTo(0.51, 8);
    expect(step1.dEsDStoichiometryV).toBeCloseTo(-1.8, 6);

    const expectedW1 =
      ((FARADAY_CONSTANT_C_PER_MOL * 0.505) / (GAS_CONSTANT_J_PER_MOL_K * temperatureK)) *
      1.8;
    expect(step1.thermodynamicFactorW).toBeCloseTo(expectedW1, 6);
    expect(step1.componentDiffusivityCm2PerSec).not.toBeNull();
    expect(
      step1.componentDiffusivityCm2PerSec! * step1.thermodynamicFactorW!,
    ).toBeCloseTo(step1.diffusivityCm2PerSec, 22);
  });

  it("subtracts unsigned irDropMagnitudeV symmetrically for charge/discharge and flags polarity mismatches", () => {
    const geo: GittThinFilmGeometry = { mode: "thin_film", thicknessCm: 2.0e-4 };

    // Discharge step: E_s,start = 3.80 V, |DeltaE_IR| = 0.010 V => E(0+) = 3.790 V, E(tau) = 3.740 V => DeltaE_tau = -0.050 V
    const dischargeStep = analyzeGittPulseStep(
      {
        pulseDurationSec: 200,
        currentA: -1.0e-4,
        steadyStateStartV: 3.8,
        irDropMagnitudeV: 0.01,
        pulseEndV: 3.74,
        steadyStateEndV: 3.785,
      },
      geo,
    );
    expect(dischargeStep.irDropV).toBeCloseTo(-0.01, 10);
    expect(dischargeStep.deltaETauV).toBeCloseTo(-0.05, 10);
    expect(dischargeStep.deltaEsV).toBeCloseTo(-0.015, 10);
    expect(dischargeStep.warnings).toEqual([]);

    // Opposite signs between DeltaE_s and DeltaE_tau triggers polarity mismatch warning
    const mismatched = analyzeGittPulseStep(
      {
        pulseDurationSec: 200,
        deltaEsV: 0.012,
        deltaETauV: -0.045,
      },
      geo,
    );
    expect(mismatched.warnings).toContain("polarity_mismatch_delta_es_delta_etau");
  });

  it("enforces strict numerical validation on invalid pulse durations, zero DeltaE_tau, and geometry inputs", () => {
    expect(() =>
      computeWeppnerHugginsDiffusivity({
        pulseDurationSec: 300,
        activeMassG: 0.01,
        molarVolumeCm3PerMol: 20,
        molarMassGPerMol: 100,
        electrodeAreaCm2: 1.5,
        deltaEsV: 0.01,
        deltaETauV: 0,
      }),
    ).toThrow(/deltaETauV/i);

    expect(() =>
      computeThinFilmGittDiffusivity({
        pulseDurationSec: -10,
        thicknessCm: 1.0e-4,
        deltaEsV: 0.01,
        deltaETauV: 0.03,
      }),
    ).toThrow(/pulseDurationSec/i);

    expect(() =>
      evaluateSqrtTimeLinearity([{ timeSec: 0, potentialV: 3.8 }, { timeSec: 5, potentialV: 3.82 }]),
    ).toThrow(/at least 2 valid transient points/i);

    expect(() =>
      analyzeMultiPulseGittTitration({
        geometry: { mode: "thin_film", thicknessCm: 1.0e-4 },
        initialSoc: 1.2,
        pulses: [{ pulseDurationSec: 100, deltaEsV: 0.01, deltaETauV: 0.04 }],
      }),
    ).toThrow(/initialSoc/i);
  });
});
