import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT_PER_MOL,
  FARADAY_CONSTANT_C_PER_MOL,
  analyzeAnsonChronocoulometry,
  analyzeCottrellChronoamperometry,
  analyzeDoubleStepAnsonChronocoulometry,
  evaluateAnsonChargeCoulombs,
  evaluateCottrellCurrentAmp,
  type AnsonChronoPoint,
  type CottrellChronoPoint,
} from "./cottrellAnsonChrono.js";

describe("cottrellAnsonChrono electrochemical engines", () => {
  it("recovers exact planar diffusion coefficient D and constant i * t^(1/2) product from anodic Cottrell chronoamperometry", () => {
    // 1-electron oxidation of 2.0 mM K4[Fe(CN)6] on a 3.0 mm diameter glassy carbon disk (A = 0.0706858 cm^2)
    const n = 1;
    const areaCm2 = Math.PI * Math.pow(0.15, 2); // ~0.07068583 cm^2
    const bulkConcentrationMm = 2.0; // 2.0e-6 mol cm^-3
    const trueDCm2PerSec = 6.5e-6;
    const timesSec = [0.05, 0.1, 0.2, 0.4, 0.8, 1.5, 3.0, 5.0];

    const points: CottrellChronoPoint[] = timesSec.map((t) => {
      const theo = evaluateCottrellCurrentAmp({
        timeSec: t,
        electronsTransferred: n,
        areaCm2,
        diffusionCoefficientCm2PerSec: trueDCm2PerSec,
        bulkConcentrationMm,
      });
      return {
        timeSec: t,
        currentAmp: theo.totalCurrentAmp,
      };
    });

    const result = analyzeCottrellChronoamperometry({
      points,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
    });

    const expectedSlope =
      (n *
        FARADAY_CONSTANT_C_PER_MOL *
        areaCm2 *
        Math.sqrt(trueDCm2PerSec) *
        (bulkConcentrationMm * 1e-6)) /
      Math.sqrt(Math.PI);

    expect(result.solvedParameter).toBe("diffusion_coefficient");
    expect(result.polarity).toBe("anodic");
    expect(result.cottrellSlopeAmpSqrtSec).toBeCloseTo(expectedSlope, 12);
    expect(result.meanCottrellProductAmpSqrtSec).toBeCloseTo(expectedSlope, 12);
    expect(result.cottrellProductRsdPercent).toBeCloseTo(0, 10);
    expect(result.interceptCurrentAmp).toBeCloseTo(0, 12);
    expect(result.rSquared).toBeCloseTo(1.0, 12);
    expect(result.diffusionCoefficientCm2PerSec).toBeCloseTo(trueDCm2PerSec, 13);
    expect(result.zeroOffsetProductDiffusionCm2PerSec).toBeCloseTo(
      trueDCm2PerSec,
      13,
    );
  });

  it("calibrates electroactive area A and roughness factor from cathodic [Ru(NH3)6]3+ reduction with steady-state offset", () => {
    // Cathodic reduction of 5.0 mM [Ru(NH3)6]3+ (D = 8.43e-6 cm^2/s) on nanoporous Au
    const n = 1;
    const benchmarkDCm2PerSec = 8.43e-6;
    const trueElectroactiveAreaCm2 = 0.245;
    const geometricAreaCm2 = 0.07; // Roughness factor R_f = 3.50
    const bulkConcentrationMolPerL = 5.0e-3; // 5 mM = 5e-6 mol cm^-3
    const backgroundCurrentUa = -4.2; // Steady-state cathodic edge/background leakage (-4.2 uA)

    // Unsorted timestamps to verify deterministic time-ordering
    const timesSec = [4.0, 0.08, 1.6, 0.25, 0.6, 2.5, 0.12];
    const cottrellSlopeAmpSqrtSec =
      (n *
        FARADAY_CONSTANT_C_PER_MOL *
        trueElectroactiveAreaCm2 *
        Math.sqrt(benchmarkDCm2PerSec) *
        (bulkConcentrationMolPerL * 1e-3)) /
      Math.sqrt(Math.PI);

    const points: CottrellChronoPoint[] = timesSec.map((t) => ({
      timeSec: t,
      currentUa:
        -(cottrellSlopeAmpSqrtSec / Math.sqrt(t)) * 1e6 + backgroundCurrentUa,
    }));

    const result = analyzeCottrellChronoamperometry({
      points,
      electronsTransferred: n,
      diffusionCoefficientCm2PerSec: benchmarkDCm2PerSec,
      geometricAreaCm2,
      bulkConcentrationMolPerL,
    });

    expect(result.solvedParameter).toBe("electroactive_area");
    expect(result.polarity).toBe("cathodic");
    expect(result.signedSlopeAmpSqrtSec).toBeCloseTo(
      -cottrellSlopeAmpSqrtSec,
      11,
    );
    expect(result.interceptCurrentAmp).toBeCloseTo(
      backgroundCurrentUa * 1e-6,
      11,
    );
    expect(result.electroactiveAreaCm2).toBeCloseTo(trueElectroactiveAreaCm2, 9);
    expect(result.roughnessFactor).toBeCloseTo(3.5, 9);
    expect(result.rSquared).toBeCloseTo(1.0, 12);
  });

  it("automatically isolates the pure Cottrell diffusion plateau while rejecting early Ru*Cdl spikes and late convection", () => {
    const n = 1;
    const areaCm2 = 0.196;
    const c0MolPerCm3 = 1.5e-6; // 1.5 mM
    const trueDCm2PerSec = 7.2e-6;
    const trueK =
      (n *
        FARADAY_CONSTANT_C_PER_MOL *
        areaCm2 *
        Math.sqrt(trueDCm2PerSec) *
        c0MolPerCm3) /
      Math.sqrt(Math.PI);

    // Early times (1-5 ms): distorted by Ru*Cdl double-layer charging spike (tau_RC = 2.2 ms)
    // Mid times (0.05-4.0 s, 7 points): pure planar Cottrell diffusion
    // Late times (15-40 s): natural convection upward current enhancement
    const allTimesSec = [
      0.001, 0.0025, 0.005, // Ru*Cdl spike
      0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 4.0, // 7-point pure Cottrell plateau
      15.0, 25.0, 40.0, // convective roll-up
    ];

    const points: CottrellChronoPoint[] = allTimesSec.map((t) => {
      let iAmp = trueK / Math.sqrt(t);
      if (t < 0.02) {
        iAmp += 0.018 * Math.exp(-t / 0.0022);
      } else if (t > 10.0) {
        iAmp += 3.5e-5 * Math.pow(t - 10.0, 0.35);
      }
      return { timeSec: t, currentMa: iAmp * 1e3 };
    });

    const result = analyzeCottrellChronoamperometry({
      points,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMolPerCm3: c0MolPerCm3,
      autoSelectPlateauWindow: true,
      minWindowPoints: 5,
    });

    expect(result.windowTimeRangeSec).toEqual([0.05, 4.0]);
    expect(result.fittedPointCount).toBe(7);
    expect(result.diffusionCoefficientCm2PerSec).toBeCloseTo(trueDCm2PerSec, 11);
    expect(result.cottrellProductRsdPercent).toBeLessThan(1e-6);
  });

  it("extracts surface-adsorbed monolayer coverage Gamma (mol/cm2) and diffusivity D from single-step Anson chronocoulometry", () => {
    // 2-electron anthraquinone-2,6-disulfonate adsorbed + dissolved on pyrolytic graphite
    const n = 2;
    const areaCm2 = 0.196;
    const bulkConcentrationMm = 1.0; // 1.0e-6 mol cm^-3
    const trueDCm2PerSec = 5.2e-6;
    const trueGammaMolPerCm2 = 3.8e-10; // 380 pmol cm^-2
    const referenceMonolayerMolPerCm2 = 5.0e-10; // theta = 0.76
    const qdlCoulombs = 4.5e-6; // 4.5 uC

    const timesSec = [0.01, 0.04, 0.09, 0.16, 0.25, 0.36, 0.49];
    const points: AnsonChronoPoint[] = timesSec.map((t) => {
      const theo = evaluateAnsonChargeCoulombs({
        timeSec: t,
        electronsTransferred: n,
        areaCm2,
        diffusionCoefficientCm2PerSec: trueDCm2PerSec,
        bulkConcentrationMm,
        doubleLayerChargeCoulombs: qdlCoulombs,
        surfaceCoverageMolPerCm2: trueGammaMolPerCm2,
      });
      return {
        timeSec: t,
        chargeUc: theo.totalChargeCoulombs * 1e6,
      };
    });

    const result = analyzeAnsonChronocoulometry({
      points,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
      doubleLayerChargeUc: 4.5,
      referenceMonolayerMolPerCm2,
    });

    const expectedQads =
      n * FARADAY_CONSTANT_C_PER_MOL * areaCm2 * trueGammaMolPerCm2;
    const expectedCottrellK =
      (n *
        FARADAY_CONSTANT_C_PER_MOL *
        areaCm2 *
        Math.sqrt(trueDCm2PerSec) *
        1e-6) /
      Math.sqrt(Math.PI);

    expect(result.qdlSource).toBe("direct_uc");
    expect(result.ansonSlopeCoulombsPerSqrtSec).toBeCloseTo(
      2 * expectedCottrellK,
      11,
    );
    expect(result.equivalentCottrellSlopeAmpSqrtSec).toBeCloseTo(
      expectedCottrellK,
      11,
    );
    expect(result.totalInterceptChargeCoulombs).toBeCloseTo(
      qdlCoulombs + expectedQads,
      11,
    );
    expect(result.adsorbedChargeCoulombs).toBeCloseTo(expectedQads, 11);
    expect(result.surfaceCoverageMolPerCm2).toBeCloseTo(trueGammaMolPerCm2, 16);
    expect(result.surfaceCoveragePmolPerCm2).toBeCloseTo(380.0, 7);
    expect(result.fractionalMonolayerCoverage).toBeCloseTo(0.76, 9);
    expect(result.moleculesPerCm2 / 1e14).toBeCloseTo(
      (trueGammaMolPerCm2 * AVOGADRO_CONSTANT_PER_MOL) / 1e14,
      12,
    );
    expect(result.diffusionCoefficientCm2PerSec).toBeCloseTo(trueDCm2PerSec, 12);
    expect(result.rSquared).toBeCloseTo(1.0, 12);
  });

  it("determines Q_dl experimentally from blank electrolyte chronocoulometry and cross-checks C_dl * |DeltaE| on cathodic DNA-Ru3+ films", () => {
    // Electrostatic [Ru(NH3)6]3+ counterion quantitation on DNA-modified Au electrode (Steel et al., Anal. Chem. 1998)
    const n = 1;
    const areaCm2 = 0.0314159; // 2 mm diameter Au disk
    const arealCapacitanceUfPerCm2 = 24.0;
    const potentialStepVolts = -0.5; // Cathodic 0.0 V -> -0.5 V step
    const trueQdlCoulombs =
      arealCapacitanceUfPerCm2 * 1e-6 * areaCm2 * Math.abs(potentialStepVolts);
    const trueGammaMolPerCm2 = 6.25e-11; // 62.5 pmol cm^-2
    const bulkConcentrationMm = 0.05; // 50 uM = 0.05 mM
    const trueDCm2PerSec = 7.8e-6;

    const timesSec = [0.02, 0.05, 0.1, 0.2, 0.35, 0.5];

    // Cathodic blank trace in pure Tris buffer (small residual O2 background slope -0.15 uC/s^0.5)
    const blankPoints: AnsonChronoPoint[] = timesSec.map((t) => ({
      timeSec: t,
      chargeUc: -(trueQdlCoulombs * 1e6 + 0.15 * Math.sqrt(t)),
    }));

    const ansonSlope =
      (2 *
        n *
        FARADAY_CONSTANT_C_PER_MOL *
        areaCm2 *
        Math.sqrt(trueDCm2PerSec) *
        (bulkConcentrationMm * 1e-6)) /
      Math.sqrt(Math.PI);
    const qAds = n * FARADAY_CONSTANT_C_PER_MOL * areaCm2 * trueGammaMolPerCm2;

    const samplePoints: AnsonChronoPoint[] = timesSec.map((t) => ({
      timeSec: t,
      chargeCoulombs: -(trueQdlCoulombs + qAds + ansonSlope * Math.sqrt(t)),
    }));

    const fromBlank = analyzeAnsonChronocoulometry({
      points: samplePoints,
      blankPoints,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
    });

    const fromCapacitance = analyzeAnsonChronocoulometry({
      points: samplePoints,
      arealCapacitanceUfPerCm2,
      potentialStepVolts,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
    });

    expect(fromBlank.polarity).toBe("cathodic");
    expect(fromBlank.qdlSource).toBe("blank_intercept");
    expect(fromBlank.doubleLayerChargeCoulombs).toBeCloseTo(trueQdlCoulombs, 12);
    expect(fromBlank.surfaceCoverageMolPerCm2).toBeCloseTo(
      trueGammaMolPerCm2,
      16,
    );

    expect(fromCapacitance.qdlSource).toBe("capacitance_step");
    expect(fromCapacitance.surfaceCoverageMolPerCm2).toBeCloseTo(
      trueGammaMolPerCm2,
      16,
    );
  });

  it("quantifies pure surface-confined ferrocene-alkanethiol SAM coverage and molecular footprint when bulk C0* = 0", () => {
    // Packed ferrocene-undecanethiol SAM on Au(111) in blank 0.1 M HClO4 (zero solution redox species)
    const n = 1;
    const areaCm2 = 0.1;
    const trueGammaMolPerCm2 = 4.5e-10; // ~36.90 A^2 / molecule close-packed ferrocene headgroup
    const qdlCoulombs = 1.2e-6;
    const totalConstantCharge =
      qdlCoulombs + n * FARADAY_CONSTANT_C_PER_MOL * areaCm2 * trueGammaMolPerCm2;

    const points: AnsonChronoPoint[] = [0.01, 0.03, 0.08, 0.15, 0.3].map((t) => ({
      timeSec: t,
      chargeCoulombs: totalConstantCharge,
    }));

    const result = analyzeAnsonChronocoulometry({
      points,
      electronsTransferred: n,
      areaCm2,
      doubleLayerChargeCoulombs: qdlCoulombs,
      bulkConcentrationMolPerCm3: 0,
    });

    const expectedFootprintAngstrom2 =
      1e16 / (trueGammaMolPerCm2 * AVOGADRO_CONSTANT_PER_MOL);

    expect(result.ansonSlopeCoulombsPerSqrtSec).toBeCloseTo(0, 14);
    expect(result.diffusionCoefficientCm2PerSec).toBeNull();
    expect(result.surfaceCoverageMolPerCm2).toBeCloseTo(trueGammaMolPerCm2, 16);
    expect(result.surfaceCoverageNmolPerCm2).toBeCloseTo(0.45, 9);
    expect(result.areaPerMoleculeAngstrom2).toBeCloseTo(
      expectedFootprintAngstrom2,
      8,
    );
    expect(result.areaPerMoleculeAngstrom2).toBeCloseTo(36.9, 1);
    expect(result.rSquared).toBe(1);
  });

  it("deconvolves Q_dl, Gamma, and D from a single double-potential-step chronocoulometry trace via Christie-Osteryoung & linear Anson models", () => {
    // Cathodic forward step (0 < t <= tau) followed by anodic reverse step (tau < t <= 2*tau)
    // Reactant O is adsorbed (Gamma_O = 3.2e-10 mol/cm^2) while product R desorbs and diffuses (Bard & Faulkner eq. 14.3.25-26)
    const tauSec = 0.25;
    const n = 1;
    const areaCm2 = 0.15;
    const bulkConcentrationMm = 1.2; // 1.2e-6 mol cm^-3
    const trueDCm2PerSec = 6.0e-6;
    const trueQdl = 3.0e-6;
    const trueGamma = 3.2e-10;
    const trueQads = n * FARADAY_CONSTANT_C_PER_MOL * areaCm2 * trueGamma;
    const trueSlope =
      (2 *
        n *
        FARADAY_CONSTANT_C_PER_MOL *
        areaCm2 *
        Math.sqrt(trueDCm2PerSec) *
        1.2e-6) /
      Math.sqrt(Math.PI);

    const forwardTimes = [0.02, 0.05, 0.1, 0.16, 0.22, 0.25];
    const reverseTimes = [0.27, 0.3, 0.35, 0.4, 0.45, 0.5];

    const trace: AnsonChronoPoint[] = [
      ...forwardTimes.map((t) => ({
        timeSec: t,
        chargeCoulombs: -(trueQdl + trueQads + trueSlope * Math.sqrt(t)),
      })),
      ...reverseTimes.map((t) => {
        // Exact cumulative integrator charge for t > tau (Christie, Lauer & Osteryoung 1967):
        // Q_net(t > tau) = S * (sqrt(t) - sqrt(t - tau)) + Q_ads * (2 / pi) * arcsin(sqrt(tau / t))
        const netMag =
          trueSlope * (Math.sqrt(t) - Math.sqrt(t - tauSec)) +
          trueQads * (2 / Math.PI) * Math.asin(Math.sqrt(tauSec / t));
        return {
          timeSec: t,
          chargeCoulombs: -netMag,
        };
      }),
    ];

    const exactChristie = analyzeDoubleStepAnsonChronocoulometry({
      points: trace,
      stepDurationTauSec: tauSec,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
      reverseModel: "christie_osteryoung",
    });

    const linearApprox = analyzeDoubleStepAnsonChronocoulometry({
      points: trace,
      stepDurationTauSec: tauSec,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
      reverseModel: "linear_anson",
    });

    expect(exactChristie.forwardPolarity).toBe("cathodic");
    expect(exactChristie.doubleLayerChargeCoulombs).toBeCloseTo(trueQdl, 12);
    expect(exactChristie.adsorbedChargeCoulombs).toBeCloseTo(trueQads, 12);
    expect(exactChristie.surfaceCoverageMolPerCm2).toBeCloseTo(trueGamma, 16);
    expect(exactChristie.diffusionCoefficientCm2PerSec).toBeCloseTo(
      trueDCm2PerSec,
      12,
    );

    // Classic textbook verification: uncorrected linear Q_r vs theta extrapolation slightly overestimates Q_ads (~6-7%)
    expect(linearApprox.surfaceCoverageMolPerCm2).toBeGreaterThan(trueGamma);
    expect(
      (linearApprox.surfaceCoverageMolPerCm2 - trueGamma) / trueGamma,
    ).toBeLessThan(0.09);
  });

  it("quantifies regression standard errors and recovers accurate parameters under experimental measurement jitter", () => {
    const n = 1;
    const areaCm2 = 0.1;
    const bulkConcentrationMm = 2.5;
    const trueD = 5.8e-6;
    const trueGamma = 2.5e-10;
    const trueQdl = 2.0e-6;

    const cottrellPoints: CottrellChronoPoint[] = Array.from(
      { length: 15 },
      (_, idx) => {
        const t = 0.04 + idx * 0.15;
        const ideal = evaluateCottrellCurrentAmp({
          timeSec: t,
          electronsTransferred: n,
          areaCm2,
          diffusionCoefficientCm2PerSec: trueD,
          bulkConcentrationMm,
        }).totalCurrentAmp;
        const jitterAmp = 1.2e-7 * Math.sin((idx + 1) * 2.1);
        return { timeSec: t, currentAmp: ideal + jitterAmp };
      },
    );

    const cottrellFit = analyzeCottrellChronoamperometry({
      points: cottrellPoints,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
    });

    expect(
      Math.abs(cottrellFit.diffusionCoefficientCm2PerSec - trueD) / trueD,
    ).toBeLessThan(0.01);
    expect(cottrellFit.slopeStdErrAmpSqrtSec).toBeGreaterThan(0);
    expect(cottrellFit.rSquared).toBeGreaterThan(0.999);

    const ansonPoints: AnsonChronoPoint[] = Array.from(
      { length: 15 },
      (_, idx) => {
        const t = 0.02 + idx * 0.04;
        const idealQ = evaluateAnsonChargeCoulombs({
          timeSec: t,
          electronsTransferred: n,
          areaCm2,
          diffusionCoefficientCm2PerSec: trueD,
          bulkConcentrationMm,
          doubleLayerChargeCoulombs: trueQdl,
          surfaceCoverageMolPerCm2: trueGamma,
        }).totalChargeCoulombs;
        const jitterC = 3.0e-8 * Math.cos((idx + 1) * 1.7);
        return { timeSec: t, chargeCoulombs: idealQ + jitterC };
      },
    );

    const ansonFit = analyzeAnsonChronocoulometry({
      points: ansonPoints,
      electronsTransferred: n,
      areaCm2,
      bulkConcentrationMm,
      doubleLayerChargeCoulombs: trueQdl,
    });

    expect(
      Math.abs(ansonFit.surfaceCoverageMolPerCm2 - trueGamma) / trueGamma,
    ).toBeLessThan(0.015);
    expect(ansonFit.interceptStdErrCoulombs).toBeGreaterThan(0);
    expect(ansonFit.rSquared).toBeGreaterThan(0.9995);
  });

  it("enforces strict electrochemical validation guardrails on malformed Cottrell and Anson inputs", () => {
    // Rejects t <= 0 singularity in Cottrell
    expect(() =>
      analyzeCottrellChronoamperometry({
        points: [
          { timeSec: 0, currentAmp: 1e-3 },
          { timeSec: 0.5, currentAmp: 1e-4 },
        ],
        electronsTransferred: 1,
        areaCm2: 0.1,
        bulkConcentrationMm: 1.0,
      }),
    ).toThrow(/positive timeSec > 0/i);

    // Rejects unphysical non-decaying current magnitude (current increasing with time)
    expect(() =>
      analyzeCottrellChronoamperometry({
        points: [
          { timeSec: 0.1, currentAmp: 1e-5 },
          { timeSec: 1.0, currentAmp: 5e-5 },
          { timeSec: 4.0, currentAmp: 9e-5 },
        ],
        electronsTransferred: 1,
        areaCm2: 0.1,
        bulkConcentrationMm: 1.0,
      }),
    ).toThrow(/decay with time/i);

    // Rejects ambiguous multiple concentration unit fields
    expect(() =>
      analyzeCottrellChronoamperometry({
        points: [
          { timeSec: 0.1, currentAmp: 5e-5 },
          { timeSec: 1.0, currentAmp: 1.5e-5 },
        ],
        electronsTransferred: 1,
        areaCm2: 0.1,
        bulkConcentrationMm: 1.0,
        bulkConcentrationMolPerL: 1e-3,
      }),
    ).toThrow(/only one bulk concentration/i);

    // Rejects missing both areaCm2 and diffusionCoefficientCm2PerSec
    expect(() =>
      analyzeCottrellChronoamperometry({
        points: [
          { timeSec: 0.1, currentAmp: 5e-5 },
          { timeSec: 1.0, currentAmp: 1.5e-5 },
        ],
        electronsTransferred: 1,
        bulkConcentrationMm: 1.0,
      }),
    ).toThrow(/areaCm2.*diffusionCoefficientCm2PerSec/i);

    // Rejects conflicting Q_dl sources in Anson chronocoulometry
    expect(() =>
      analyzeAnsonChronocoulometry({
        points: [
          { timeSec: 0.05, chargeUc: 5.0 },
          { timeSec: 0.2, chargeUc: 8.0 },
        ],
        electronsTransferred: 1,
        areaCm2: 0.1,
        doubleLayerChargeCoulombs: 1e-6,
        doubleLayerChargeUc: 1.0,
      }),
    ).toThrow(/at most one double-layer charge/i);

    // Rejects DPSCC without points after stepDurationTauSec
    expect(() =>
      analyzeDoubleStepAnsonChronocoulometry({
        points: [
          { timeSec: 0.05, chargeUc: 4 },
          { timeSec: 0.1, chargeUc: 5 },
          { timeSec: 0.15, chargeUc: 6 },
          { timeSec: 0.2, chargeUc: 7 },
        ],
        stepDurationTauSec: 0.25,
        electronsTransferred: 1,
        areaCm2: 0.1,
      }),
    ).toThrow(/2 forward points.*2 reverse points/i);
  });
});
