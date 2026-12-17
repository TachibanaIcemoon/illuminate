import { describe, expect, it } from "vitest";
import {
  barrerToGpu,
  barrerToSiPermeability,
  computeMembranePermeabilityFromFlux,
  decomposePermselectivity,
  evaluateRobesonUpperBound,
  evaluateSingleUpperBound,
  fitConstantVolumeTimeLagCurve,
  gpuToBarrer,
  gpuToSiPermeance,
  MOLAR_VOLUME_STP_CM3_PER_MOL,
  PA_PER_CMHG,
  parseRobesonGasPair,
  predictFreemanTheoreticalSlope,
  ROBESON_UPPER_BOUNDS,
  type RobesonGasPair,
  separateTimeLagDiffusivitySolubility,
  SI_PERMEABILITY_MOL_PER_M_S_PA_PER_BARRER,
  SI_PERMEANCE_MOL_PER_M2_S_PA_PER_GPU,
  siPermeabilityToBarrer,
  siPermeanceToGpu,
} from "./membranePermeabilityRobeson.js";

describe("membranePermeabilityRobeson materials & transport-phenomena engine", () => {
  it("verifies exact SI <-> CGS dimensional constants and Barrer <-> GPU <-> SI round-trips", () => {
    expect(MOLAR_VOLUME_STP_CM3_PER_MOL).toBeCloseTo(22413.969545, 5);
    expect(PA_PER_CMHG).toBeCloseTo(1333.2236842105, 8);
    const exactSiPerBarrer = 76e-14 / (8.314462618 * 273.15);
    expect(SI_PERMEABILITY_MOL_PER_M_S_PA_PER_BARRER).toBeCloseTo(
      exactSiPerBarrer,
      26,
    );
    expect(SI_PERMEANCE_MOL_PER_M2_S_PA_PER_GPU).toBeCloseTo(
      exactSiPerBarrer * 1e6,
      20,
    );

    // 1000 Barrer selective layer of 100 nm (0.1 um) thickness => 10,000 GPU
    expect(barrerToGpu(1000, 0.1)).toBeCloseTo(10_000, 10);
    expect(gpuToBarrer(10_000, 0.1)).toBeCloseTo(1000, 10);

    const pSi = barrerToSiPermeability(250);
    expect(siPermeabilityToBarrer(pSi)).toBeCloseTo(250, 10);

    const qSi = gpuToSiPermeance(1250);
    expect(siPermeanceToGpu(qSi)).toBeCloseTo(1250, 10);
    // Q_SI * L_m === P_SI for L = 0.2 um = 2e-7 m (250 Barrer / 0.2 um = 1250 GPU)
    expect(qSi * 2e-7).toBeCloseTo(pSi, 24);
  });

  it("converts steady-state gas flux, thickness, and pressure drop across CGS, SI, and industrial units to Barrer and GPU", () => {
    // Reference test: J = 7.6e-7 cm^3(STP)/(cm^2*s), L = 50 um, Delta_p = 1 atm = 76 cmHg
    // => Permeance Q = 10^6 * 7.6e-7 / 76 = 0.01 GPU; Permeability P = 0.01 * 50 = 0.50 Barrer
    const cgsResult = computeMembranePermeabilityFromFlux({
      flux: 7.6e-7,
      fluxUnit: "cm3_stp_per_cm2_s",
      thickness: 50,
      thicknessUnit: "um",
      deltaPressure: 1,
      pressureUnit: "atm",
    });

    expect(cgsResult.permeanceGpu).toBeCloseTo(0.01, 12);
    expect(cgsResult.permeabilityBarrer).toBeCloseTo(0.5, 12);
    expect(cgsResult.deltaPressureCmHg).toBeCloseTo(76, 10);

    // Equivalent specification via SI molar flux, thickness in nm, and upstream - downstream pressure in kPa
    const siResult = computeMembranePermeabilityFromFlux({
      flux: cgsResult.fluxMolPerM2S,
      fluxUnit: "mol_per_m2_s",
      thickness: 50_000,
      thicknessUnit: "nm",
      upstreamPressure: 202.65,
      downstreamPressure: 101.325,
      pressureUnit: "kPa",
    });
    expect(siResult.permeabilityBarrer).toBeCloseTo(0.5, 10);
    expect(siResult.permeanceGpu).toBeCloseTo(0.01, 10);

    // Equivalent specification via industrial module flux m^3(STP)/(m^2*h) and raw flow + area
    const m3PerM2H = 7.6e-7 * 36;
    const indResult = computeMembranePermeabilityFromFlux({
      flux: m3PerM2H,
      fluxUnit: "m3_stp_per_m2_h",
      thickness: 0.05,
      thicknessUnit: "mm",
      deltaPressure: 760,
      pressureUnit: "Torr",
    });
    expect(indResult.permeabilityBarrer).toBeCloseTo(0.5, 10);

    const flowAreaResult = computeMembranePermeabilityFromFlux({
      volumetricFlowCm3StpPerS: 7.6e-7 * 12.5,
      areaCm2: 12.5,
      thickness: 50,
      thicknessUnit: "um",
      deltaPressure: 76,
      pressureUnit: "cmHg",
    });
    expect(flowAreaResult.permeabilityBarrer).toBeCloseTo(0.5, 10);
  });

  it("separates diffusivity D and solubility S from Daynes-Barrer time-lag theta = L^2 / (6D) and constant-volume chamber dp/dt", () => {
    // Dense film L = 100 um = 0.01 cm, time-lag theta = 100/0.6 = 166.6666666667 s
    // => D = (0.01)^2 / (6 * 166.6666666667) = 1.0e-7 cm^2/s = 1.0e-11 m^2/s
    // With P = 25 Barrer = 2.5e-9 CGS => S = 2.5e-9 / 1.0e-7 = 0.025 cm^3(STP)/(cm^3*cmHg)
    const thetaS = 1e-4 / (6 * 1e-7);
    const direct = separateTimeLagDiffusivitySolubility({
      thickness: 100,
      thicknessUnit: "um",
      timeLagSeconds: thetaS,
      permeabilityBarrer: 25,
    });

    expect(direct.diffusivityCm2PerS).toBeCloseTo(1e-7, 14);
    expect(direct.diffusivityM2PerS).toBeCloseTo(1e-11, 18);
    expect(direct.solubilityCm3StpPerCm3CmHg).toBeCloseTo(0.025, 12);
    expect(direct.solubilityCm3StpPerCm3Atm).toBeCloseTo(0.025 * 76, 10);
    // Exact SI solution-diffusion identity: P_SI === D_SI * S_SI
    expect(direct.diffusivityM2PerS * direct.solubilityMolPerM3Pa).toBeCloseTo(
      direct.permeabilitySiMolPerMSPa,
      24,
    );

    // Verify raw constant-volume permeate receiver dp/dt calculation yields identical P, D, S
    const volumeCm3 = 35;
    const tempK = 308.15; // 35 degC permeation oven
    const areaCm2 = 10;
    const upstreamBar = 2;
    // Back-compute exact dp/dt (Pa/s) corresponding to P = 25 Barrer
    const dnDt =
      (direct.permeabilitySiMolPerMSPa * (areaCm2 * 1e-4) * (upstreamBar * 1e5)) /
      (100 * 1e-6);
    const dpdtPaPerS = (dnDt * 8.314462618 * tempK) / (volumeCm3 * 1e-6);

    const fromChamber = separateTimeLagDiffusivitySolubility({
      thickness: 100,
      thicknessUnit: "um",
      timeLagSeconds: thetaS,
      chamberSteadyState: {
        dpdt: dpdtPaPerS,
        dpdtPressureUnit: "Pa",
        downstreamVolumeCm3: volumeCm3,
        downstreamTemperatureK: tempK,
        areaCm2,
        upstreamPressure: upstreamBar,
        upstreamPressureUnit: "bar",
      },
    });

    expect(fromChamber.permeabilityBarrer).toBeCloseTo(25, 10);
    expect(fromChamber.solubilityCm3StpPerCm3CmHg).toBeCloseTo(0.025, 11);
  });

  it("extracts accurate theta, D, S, and P from a full analytical Daynes-Barrer transient pressure curve with leak subtraction", () => {
    // True parameters: L = 120 um = 0.012 cm, D = 4.0e-8 cm^2/s => theta = 0.000144 / (2.4e-7) = 600 s
    // True P = 80 Barrer, V_d = 40 cm^3, T_d = 308.15 K, A = 12 cm^2, p_1 = 3 bar
    const L_um = 120;
    const L_cm = L_um * 1e-4;
    const D_true = 4.0e-8;
    const thetaTrue = (L_cm * L_cm) / (6 * D_true); // 600 s
    const P_trueBarrer = 80;

    const pSi = barrerToSiPermeability(P_trueBarrer);
    const areaM2 = 12 * 1e-4;
    const upstreamPa = 3e5;
    const volumeM3 = 40 * 1e-6;
    const tempK = 308.15;
    const steadySlopePaPerS =
      ((pSi * areaM2 * upstreamPa) / (L_um * 1e-6)) *
      ((8.314462618 * tempK) / volumeM3);

    const leakPaPerS = 1.5e-3;
    const pBaselinePa = 12.0;

    // Exact Daynes-Barrer Fourier series for constant-volume receiver pressure p_2(t)
    const timesS = [
      0, 60, 150, 300, 500, 800, 1200, 1800, 2100, 2400, 2700, 3000, 3300, 3600,
    ];
    const points = timesS.map((t) => {
      let seriesSum = 0;
      if (t > 0) {
        for (let k = 1; k <= 15; k++) {
          const sign = k % 2 === 0 ? 1 : -1;
          const exponent = -(k * k * Math.PI * Math.PI * D_true * t) / (L_cm * L_cm);
          seriesSum += (sign / (k * k)) * Math.exp(exponent);
        }
      }
      const permeatedTerm =
        t === 0
          ? 0
          : steadySlopePaPerS *
            (t - thetaTrue - ((12 * thetaTrue) / (Math.PI * Math.PI)) * seriesSum);
      return {
        timeS: t,
        downstreamPressure: pBaselinePa + leakPaPerS * t + Math.max(0, permeatedTerm),
      };
    });

    const fit = fitConstantVolumeTimeLagCurve({
      points,
      downstreamPressureUnit: "Pa",
      backgroundLeakRatePerS: leakPaPerS,
      thickness: L_um,
      thicknessUnit: "um",
      downstreamVolumeCm3: 40,
      downstreamTemperatureK: tempK,
      areaCm2: 12,
      upstreamPressure: 3,
      upstreamPressureUnit: "bar",
    });

    expect(fit.satisfiesThreeThetaCriterion).toBe(true);
    expect(fit.steadyStateRSquared).toBeGreaterThan(0.99999);
    // At t = [3*theta, 6*theta], Daynes-Barrer exponential tail e^(-pi^2/2) ~ 0.7% yields < 0.5% asymptotic bias
    expect(Math.abs(fit.timeLagSeconds - thetaTrue) / thetaTrue).toBeLessThan(
      0.006,
    );
    expect(Math.abs(fit.diffusivityCm2PerS - D_true) / D_true).toBeLessThan(
      0.006,
    );
    expect(
      Math.abs(fit.permeabilityBarrer - P_trueBarrer) / P_trueBarrer,
    ).toBeLessThan(0.002);
    expect(
      Math.abs(
        fit.solubilityCm3StpPerCm3CmHg - (P_trueBarrer * 1e-10) / D_true,
      ) /
        ((P_trueBarrer * 1e-10) / D_true),
    ).toBeLessThan(0.008);
  });

  it("decomposes ideal permselectivity into diffusivity vs. solubility selectivity and classifies transport regimes", () => {
    // 1. Size-sieving glassy polyimide O2/N2: alpha_D = 4.5, alpha_S = 1.2 => alpha = 5.4
    const sizeSieving = decomposePermselectivity(
      { permeabilityBarrer: 54, diffusivityCm2PerS: 4.5e-8 },
      { permeabilityBarrer: 10, diffusivityCm2PerS: 1.0e-8 },
    );
    expect(sizeSieving.idealPermselectivity).toBeCloseTo(5.4, 10);
    expect(sizeSieving.diffusivitySelectivity).toBeCloseTo(4.5, 10);
    expect(sizeSieving.solubilitySelectivity).toBeCloseTo(1.2, 10);
    expect(sizeSieving.dominantMechanism).toBe("diffusivity-selective");
    expect(
      sizeSieving.logDiffusivityContributionFraction! +
        sizeSieving.logSolubilityContributionFraction!,
    ).toBeCloseTo(1.0, 12);

    // 2. Sorption-selective PEO rubbery CO2/N2 membrane: alpha_D = 0.85, alpha_S = 50 => alpha = 42.5
    const sorptionDriven = decomposePermselectivity(
      { permeabilityBarrer: 425, diffusivityCm2PerS: 8.5e-7 },
      { permeabilityBarrer: 10, diffusivityCm2PerS: 1.0e-6 },
    );
    expect(sorptionDriven.diffusivitySelectivity).toBeCloseTo(0.85, 10);
    expect(sorptionDriven.solubilitySelectivity).toBeCloseTo(50, 10);
    expect(sorptionDriven.dominantMechanism).toBe("solubility-selective");

    // 3. Synergistic balanced separation: alpha_D = 3.2, alpha_S = 3.0 => alpha = 9.6
    const synergistic = decomposePermselectivity(
      { permeabilityBarrer: 96, diffusivityCm2PerS: 3.2e-8 },
      { permeabilityBarrer: 10, diffusivityCm2PerS: 1.0e-8 },
    );
    expect(synergistic.dominantMechanism).toBe("synergistic-balanced");
  });

  it("evaluates benchmark polymers (Matrimid, PIM-1, PIM-BTrip) accurately against 2008 and 2019 CO2/N2 & CO2/CH4 upper bounds", () => {
    // 1. Matrimid 5218 (P_CO2 = 10 Barrer, alpha_CO2/CH4 = 36): well below 2008 Robeson bound
    const matrimid = evaluateRobesonUpperBound({
      gasPair: "CO2/CH4",
      fastGasPermeabilityBarrer: 10,
      idealSelectivity: 36,
    });
    expect(matrimid.bound2008.surpassesUpperBound).toBe(false);
    expect(matrimid.bound2019.surpassesUpperBound).toBe(false);
    expect(matrimid.performanceTier).toBe("conventional_below_2008_upper_bound");

    // 2. First-generation PIM-1 (P_CO2 = 3500 Barrer, alpha_CO2/N2 = 25):
    // 2008 UB at alpha=25 is 30,967,000 * 25^-2.888 = 2842.159 Barrer (< 3500 -> surpasses 2008!)
    // 2019 UB at alpha=25 is 755,580,000 * 25^-3.409 = 13,001.2 Barrer (> 3500 -> below 2019!)
    const pim1 = evaluateRobesonUpperBound({
      gasPair: "CO2/N2",
      fastGasPermeabilityBarrer: 3500,
      slowGasPermeabilityBarrer: 140, // alpha = 25
    });
    expect(pim1.idealSelectivity).toBeCloseTo(25, 10);
    expect(pim1.bound2008.upperBoundPermeabilityAtAlphaBarrer).toBeCloseTo(
      30_967_000 * Math.pow(25, -2.888),
      8,
    );
    expect(pim1.bound2008.surpassesUpperBound).toBe(true);
    expect(pim1.bound2019.surpassesUpperBound).toBe(false);
    expect(pim1.performanceTier).toBe("between_2008_and_2019_upper_bounds");

    // 3. Benzotriptycene PIM-BTrip (P_CO2 = 21500 Barrer, alpha_CO2/N2 = 23): surpasses 2019 McKeown bound
    const pimBtrip = evaluateRobesonUpperBound({
      gasPair: "CO2/N2",
      fastGasPermeabilityBarrer: 21_500,
      idealSelectivity: 23,
    });
    expect(pimBtrip.bound2008.surpassesUpperBound).toBe(true);
    expect(pimBtrip.bound2019.surpassesUpperBound).toBe(true);
    expect(pimBtrip.performanceTier).toBe("surpasses_2019_upper_bound");
  });

  it("verifies zero-distance on-bound points and orthogonal log10 projection geometry across all 6 gas pairs", () => {
    const allPairs: readonly RobesonGasPair[] = [
      "CO2/N2",
      "CO2/CH4",
      "O2/N2",
      "H2/N2",
      "H2/CO2",
      "C3H6/C3H8",
    ];

    for (const pair of allPairs) {
      const pTest = 120;
      const params2008 = ROBESON_UPPER_BOUNDS[pair]["2008"];
      const alphaExact2008 = Math.pow(
        pTest / params2008.kFrontFactorBarrer,
        1 / params2008.nSlope,
      );

      // Point lying strictly on the 2008 upper-bound line
      const onBound = evaluateRobesonUpperBound({
        gasPair: pair,
        fastGasPermeabilityBarrer: pTest,
        idealSelectivity: alphaExact2008,
      });
      expect(onBound.bound2008.signedOrthogonalLog10Distance).toBeCloseTo(0, 12);
      expect(onBound.bound2008.verticalLog10Distance).toBeCloseTo(0, 12);
      expect(onBound.bound2008.horizontalLog10Distance).toBeCloseTo(0, 12);
      expect(onBound.bound2008.selectivityRatioToUpperBound).toBeCloseTo(1, 12);
      expect(onBound.bound2008.permeabilityRatioToUpperBound).toBeCloseTo(1, 12);

      // Off-bound point: verify orthogonal projection lands strictly on the 2019 bound with exact Euclidean distance
      const params2019 = ROBESON_UPPER_BOUNDS[pair]["2019"];
      const offEval = evaluateSingleUpperBound(450, 14, params2019);
      const projCheck = evaluateSingleUpperBound(
        offEval.projectedPermeabilityOnBoundBarrer,
        offEval.projectedSelectivityOnBound,
        params2019,
      );
      expect(projCheck.signedOrthogonalLog10Distance).toBeCloseTo(0, 11);

      const euclideanDist = Math.hypot(
        Math.log10(450) - Math.log10(offEval.projectedPermeabilityOnBoundBarrer),
        Math.log10(14) - Math.log10(offEval.projectedSelectivityOnBound),
      );
      expect(euclideanDist).toBeCloseTo(
        Math.abs(offEval.signedOrthogonalLog10Distance),
        11,
      );
    }

    // Specific C3H6/C3H8 check: KAUST-PI-1 (P = 817 Barrer, alpha = 16) vs PIM-PI-1 (P = 393 Barrer, alpha = 6)
    const kaustPi1 = evaluateRobesonUpperBound({
      gasPair: "C3H6/C3H8",
      fastGasPermeabilityBarrer: 817,
      idealSelectivity: 16,
    });
    const pimPi1 = evaluateRobesonUpperBound({
      gasPair: "C3H6/C3H8",
      fastGasPermeabilityBarrer: 393,
      idealSelectivity: 6,
    });
    expect(kaustPi1.bound2008.surpassesUpperBound).toBe(true);
    expect(kaustPi1.bound2019.signedOrthogonalLog10Distance).toBeCloseTo(0, 3);
    expect(pimPi1.bound2008.surpassesUpperBound).toBe(true);
    expect(pimPi1.bound2019.surpassesUpperBound).toBe(false);
  });

  it("predicts Freeman (1999) theoretical size-sieving slopes from kinetic diameters and normalizes gas-pair labels", () => {
    expect(parseRobesonGasPair(" co2 - n2 ")).toBe("CO2/N2");
    expect(parseRobesonGasPair("c3h6_c3h8")).toBe("C3H6/C3H8");

    const h2N2 = predictFreemanTheoreticalSlope("H2/N2");
    const o2N2 = predictFreemanTheoreticalSlope("O2/N2");
    const c3 = predictFreemanTheoreticalSlope("C3H6/C3H8");

    // (3.64 / 2.89)^2 - 1 = 0.58638
    expect(h2N2.theoreticalLambdaSlope).toBeCloseTo(
      (3.64 / 2.89) ** 2 - 1,
      10,
    );
    // H2/N2 has much larger kinetic diameter ratio than closely matched O2/N2 and C3H6/C3H8
    expect(h2N2.theoreticalLambdaSlope).toBeGreaterThan(
      o2N2.theoreticalLambdaSlope,
    );
    expect(h2N2.theoreticalLambdaSlope).toBeGreaterThan(
      c3.theoreticalLambdaSlope,
    );
  });

  it("enforces strict physical RangeError validation on non-positive or malformed inputs", () => {
    expect(() => barrerToGpu(0, 10)).toThrow(RangeError);
    expect(() => barrerToGpu(10, -1)).toThrow(RangeError);
    expect(() =>
      computeMembranePermeabilityFromFlux({
        flux: 1e-5,
        thickness: 20,
        upstreamPressure: 2,
        downstreamPressure: 2.5,
      }),
    ).toThrow(RangeError);
    expect(() =>
      separateTimeLagDiffusivitySolubility({
        thickness: 50,
        timeLagSeconds: -10,
        permeabilityBarrer: 100,
      }),
    ).toThrow(RangeError);
    expect(() => parseRobesonGasPair("Xe/Kr")).toThrow(RangeError);
    expect(() =>
      evaluateRobesonUpperBound({
        gasPair: "O2/N2",
        fastGasPermeabilityBarrer: 100,
      }),
    ).toThrow(RangeError);
  });
});
