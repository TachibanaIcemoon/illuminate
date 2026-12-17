import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPECIFIC_CAPACITANCE_MF_PER_CM2,
  FARADAY_CONSTANT_C_PER_MOL,
  HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
  OER_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
  analyzeElectrocatalysisPolarization,
  computeCdlAndEcsa,
  computeFaradaicEfficiency,
  fitRandlesNyquistImpedance,
  type ChronoamperometryPoint,
  type NyquistImpedancePoint,
  type PolarizationPoint,
} from "./electrocatalysisMetrics.js";

describe("electrocatalysisMetrics numerical engines", () => {
  it("recovers 60 mV/dec OER Tafel slope, j0, and iR-corrected eta10/eta50/eta100", () => {
    const trueSlopeMvPerDec = 60.0;
    const trueJ0MaPerCm2 = 1.0e-3; // 0.001 mA cm^-2
    const rsOhmCm2 = 4.5;
    const currentDensities = [
      0.2, 0.5, 0.8, 1.2, 2.0, 3.5, 5.0, 8.0, 10.0, 15.0, 22.0, 30.0, 50.0, 80.0,
      100.0, 130.0,
    ];

    const points: PolarizationPoint[] = currentDensities.map((j) => {
      const trueEtaV = (trueSlopeMvPerDec * 1e-3) * Math.log10(j / trueJ0MaPerCm2);
      const uncompensatedIrV = j * 1e-3 * rsOhmCm2;
      return {
        potentialVvsRHE:
          OER_EQUILIBRIUM_POTENTIAL_V_VS_RHE + trueEtaV + uncompensatedIrV,
        currentDensityMaPerCm2: j,
      };
    });

    const result = analyzeElectrocatalysisPolarization({
      points,
      equilibriumPotentialVvsRHE: OER_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      solutionResistanceOhmCm2: rsOhmCm2,
    });

    expect(result.reactionPolarity).toBe("anodic");
    expect(result.tafelSlopeMvPerDec).toBeCloseTo(60.0, 8);
    expect(result.exchangeCurrentDensityMaPerCm2).toBeCloseTo(1.0e-3, 10);
    expect(result.tafelRSquared).toBeCloseTo(1.0, 10);
    expect(result.eta10Mv).toBeCloseTo(240.0, 8);
    expect(result.eta50Mv).toBeCloseTo(60.0 * Math.log10(50.0 / 1.0e-3), 8);
    expect(result.eta100Mv).toBeCloseTo(300.0, 8);
    expect(result.linearWindowStartJ).toBeCloseTo(0.5, 8);
    expect(result.linearWindowEndJ).toBeCloseTo(30.0, 8);
    expect(result.linearWindowPointCount).toBeGreaterThanOrEqual(5);
  });

  it("recovers 120 mV/dec cathodic HER Tafel slope and interpolates unsampled eta10/eta50/eta100", () => {
    const trueSlopeMvPerDec = 120.0;
    const trueJ0MaPerCm2 = 0.02; // mA cm^-2
    const rsOhmCm2 = 2.0;
    // Deliberately omit exact 10, 50, and 100 mA/cm^2 to test exact log-linear interpolation
    const absCurrents = [
      0.3, 0.6, 1.0, 1.8, 3.2, 6.0, 8.5, 12.5, 18.0, 26.0, 42.0, 64.0, 85.0, 120.0,
    ];

    const points: PolarizationPoint[] = absCurrents.map((absJ) => {
      const signedJ = -absJ; // Cathodic HER signed convention
      const trueEtaV =
        (trueSlopeMvPerDec * 1e-3) * Math.log10(absJ / trueJ0MaPerCm2);
      // Cathodic measured potential includes ohmic drop j * 10^-3 * R_s (< 0)
      const measuredV =
        HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE - trueEtaV + signedJ * 1e-3 * rsOhmCm2;
      return {
        potentialVvsRHE: measuredV,
        currentDensityMaPerCm2: signedJ,
      };
    });

    const result = analyzeElectrocatalysisPolarization({
      points,
      equilibriumPotentialVvsRHE: HER_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      solutionResistanceOhmCm2: rsOhmCm2,
    });

    expect(result.reactionPolarity).toBe("cathodic");
    expect(result.tafelSlopeMvPerDec).toBeCloseTo(120.0, 8);
    expect(result.exchangeCurrentDensityMaPerCm2).toBeCloseTo(0.02, 8);
    expect(result.tafelRSquared).toBeCloseTo(1.0, 10);
    expect(result.eta10Mv).toBeCloseTo(120.0 * Math.log10(10.0 / 0.02), 8);
    expect(result.eta50Mv).toBeCloseTo(120.0 * Math.log10(50.0 / 0.02), 8);
    expect(result.eta100Mv).toBeCloseTo(120.0 * Math.log10(100.0 / 0.02), 8);
  });

  it("automatically isolates the linear kinetic Tafel window while rejecting pre-onset and mass-transport bends", () => {
    const customOrganicEquilibriumV = 0.30; // e.g., organic aldehyde electrooxidation E°
    const kineticSlopeMvPerDec = 60.0;
    const j0MaPerCm2 = 5.0e-3;
    const currentGrid = [
      0.5, 0.7, // low-current capacitive distortion region
      1.0, 1.5, 2.2, 3.3, 5.0, 8.0, 12.0, // 7-point pure kinetic Tafel region
      16.0, 22.0, 29.0, 55.0, 105.0, // high-current mass-transport concentration polarization
    ];

    const points: PolarizationPoint[] = currentGrid.map((j) => {
      let etaMv = kineticSlopeMvPerDec * Math.log10(j / j0MaPerCm2);
      if (j < 1.0) {
        // Pre-catalytic double-layer charging depresses apparent overpotential
        etaMv -= 28 * Math.pow(1.0 - j, 1.2);
      } else if (j > 12.0) {
        // Mass-transport diffusion penalty bends overpotential steeply upward
        etaMv += 4.2 * Math.pow(j - 12.0, 1.45);
      }
      return {
        potentialVvsRHE: customOrganicEquilibriumV + etaMv * 1e-3,
        currentDensityMaPerCm2: j,
      };
    });

    const result = analyzeElectrocatalysisPolarization(
      points,
      customOrganicEquilibriumV,
      0,
    );

    expect(result.tafelSlopeMvPerDec).toBeCloseTo(60.0, 6);
    expect(result.exchangeCurrentDensityMaPerCm2).toBeCloseTo(5.0e-3, 6);
    expect(result.tafelRSquared).toBeGreaterThan(0.999999);
    expect(result.linearWindowJ).toEqual([1.0, 12.0]);
    expect(result.linearWindowPointCount).toBe(7);
  });

  it("returns null for eta50Mv and eta100Mv when maximum current density stays below 50 mA/cm^2", () => {
    const currents = [0.6, 1.2, 2.5, 5.0, 10.0, 18.0, 28.0];
    const points: PolarizationPoint[] = currents.map((j) => ({
      potentialVvsRHE: 1.229 + 0.06 * Math.log10(j / 1e-3),
      currentDensityMaPerCm2: j,
    }));

    const result = analyzeElectrocatalysisPolarization(points, 1.229);
    expect(result.eta10Mv).toBeCloseTo(240.0, 8);
    expect(result.eta50Mv).toBeNull();
    expect(result.eta100Mv).toBeNull();
  });

  it("computes 96.5% Faradaic efficiency from trapezoidal chronoamperometry current-time integration", () => {
    // Piecewise linear chronoamperometry trace over 1800 s (30 min):
    // [0..600 s]: 24 mA -> 20 mA => avg 22 mA * 600 s = 13.2 C
    // [600..1800 s]: 20 mA -> 16 mA => avg 18 mA * 1200 s = 21.6 C
    // Total analytical integrated charge Q_total = 34.8 C
    const caPoints: ChronoamperometryPoint[] = [
      { timeSec: 0, currentMa: 24.0 },
      { timeSec: 300, currentMa: 22.0 },
      { timeSec: 600, currentMa: 20.0 },
      { timeSec: 1200, currentMa: 18.0 },
      { timeSec: 1800, currentMa: 16.0 },
    ];
    const expectedChargeCoulombs = 34.8;
    const electronsTransferred = 2; // e.g., HMF -> DFF or CO2 -> CO (2e^-)
    const targetFeFraction = 0.965;
    const productMol =
      (targetFeFraction * expectedChargeCoulombs) /
      (electronsTransferred * FARADAY_CONSTANT_C_PER_MOL);

    const feResult = computeFaradaicEfficiency({
      electronsTransferred,
      productMol,
      chronoamperometryPoints: caPoints,
    });

    expect(feResult.chargeSource).toBe("trapezoidal_chronoamperometry");
    expect(feResult.totalChargeCoulombs).toBeCloseTo(34.8, 10);
    expect(feResult.durationSec).toBe(1800);
    expect(feResult.averageCurrentMa).toBeCloseTo((34.8 * 1000) / 1800, 10);
    expect(feResult.faradaicEfficiencyPercent).toBeCloseTo(96.5, 9);
    expect(feResult.exceedsTheoreticalLimit).toBe(false);
  });

  it("supports direct totalChargeCoulombs, cathodic CA traces, productMmol, and >100% calibration flags", () => {
    // 6-electron oxidation HMF -> FDCA using direct charge & productMmol
    const directChargeC = 57.891199272; // ~0.6 mmol e^-
    const fdcaResult = computeFaradaicEfficiency({
      electronsTransferred: 6,
      productMmol: 0.092, // 0.552 mmol e^- => 92.0% FE
      totalChargeCoulombs: directChargeC,
    });
    expect(fdcaResult.chargeSource).toBe("direct");
    expect(fdcaResult.faradaicEfficiencyPercent).toBeCloseTo(92.0, 6);
    expect(fdcaResult.exceedsTheoreticalLimit).toBe(false);

    // Unsorted cathodic (-currentMa) trace with over-100% analytical calibration warning
    const cathodicResult = computeFaradaicEfficiency({
      electronsTransferred: 2,
      productMol: (1.035 * 20.0) / (2 * FARADAY_CONSTANT_C_PER_MOL),
      chronoamperometryPoints: [
        { timeSec: 1000, currentMa: -20.0 },
        { timeSec: 0, currentMa: -20.0 },
      ],
    });
    expect(cathodicResult.totalChargeCoulombs).toBeCloseTo(20.0, 10);
    expect(cathodicResult.netSignedChargeCoulombs).toBeCloseTo(-20.0, 10);
    expect(cathodicResult.faradaicEfficiencyPercent).toBeCloseTo(103.5, 8);
    expect(cathodicResult.exceedsTheoreticalLimit).toBe(true);
  });

  it("computes double-layer capacitance C_dl and ECSA from non-Faradaic CV scan rates", () => {
    // True C_dl = 2.40 mF cm^-2 on glassy carbon electrode A_geo = 0.196 cm^2
    const trueCdlMfPerCm2 = 2.4;
    const geometricAreaCm2 = 0.196;
    const baselineOffsetMaPerCm2 = 0.012;
    const scanRatesMvPerSec = [10, 20, 40, 60, 80, 100, 120];

    const cvPoints = scanRatesMvPerSec.map((nuMvPerSec) => {
      const capCurrentMaPerCm2 = trueCdlMfPerCm2 * (nuMvPerSec * 1e-3);
      return {
        scanRateMvPerSec: nuMvPerSec,
        jAnodicMaPerCm2: baselineOffsetMaPerCm2 + capCurrentMaPerCm2,
        jCathodicMaPerCm2: baselineOffsetMaPerCm2 - capCurrentMaPerCm2,
      };
    });

    const result = computeCdlAndEcsa({
      points: cvPoints,
      geometricAreaCm2,
    });

    expect(result.specificCsMfPerCm2).toBe(
      DEFAULT_SPECIFIC_CAPACITANCE_MF_PER_CM2,
    );
    expect(result.cdlMfPerCm2).toBeCloseTo(2.4, 10);
    expect(result.cdlTotalMf).toBeCloseTo(2.4 * 0.196, 10);
    expect(result.ecsaCm2).toBeCloseTo((2.4 * 0.196) / 0.04, 10);
    expect(result.roughnessFactor).toBeCloseTo(60.0, 10);
    expect(result.rSquared).toBeCloseTo(1.0, 10);
  });

  it("supports custom acidic C_s and noisy halfDeltaJMaPerCm2 scan-rate regressions", () => {
    // Acidic benchmark C_s = 0.035 mF cm^-2, 1.0 cm^2 normalized electrode, true C_dl ~ 1.75 mF cm^-2
    const noisyPoints = [
      { scanRateMvPerSec: 20, halfDeltaJMaPerCm2: 0.0355 },
      { scanRateMvPerSec: 40, halfDeltaJMaPerCm2: 0.0695 },
      { scanRateMvPerSec: 60, halfDeltaJMaPerCm2: 0.1052 },
      { scanRateMvPerSec: 80, halfDeltaJMaPerCm2: 0.1398 },
      { scanRateMvPerSec: 100, halfDeltaJMaPerCm2: 0.1753 },
    ];

    const result = computeCdlAndEcsa(noisyPoints, {
      specificCsMfPerCm2: 0.035,
    });

    expect(result.cdlMfPerCm2).toBeCloseTo(1.75, 2);
    expect(result.ecsaCm2).toBeCloseTo(50.0, 0);
    expect(result.rSquared).toBeGreaterThan(0.9995);
  });

  it("recovers exact Randles circuit parameters (Rs, Rct, Cdl) from synthetic EIS Nyquist spectrum", () => {
    const trueRsOhm = 8.4;
    const trueRctOhm = 64.0;
    const trueCdlFarad = 3.2e-5; // 32 uF

    // 25 logarithmically spaced frequencies from 0.1 Hz to 100 kHz
    const points: NyquistImpedancePoint[] = Array.from(
      { length: 25 },
      (_, idx) => {
        const logF = -1 + (idx * 6) / 24;
        const frequencyHz = Math.pow(10, logF);
        const omega = 2 * Math.PI * frequencyHz;
        const u = omega * trueRctOhm * trueCdlFarad;
        const denom = 1 + u * u;
        return {
          frequencyHz,
          zRealOhm: trueRsOhm + trueRctOhm / denom,
          zImagNegOhm: (trueRctOhm * u) / denom,
        };
      },
    );

    const fit = fitRandlesNyquistImpedance(points);

    expect(fit.converged).toBe(true);
    expect(fit.rsOhm).toBeCloseTo(trueRsOhm, 8);
    expect(fit.rctOhm).toBeCloseTo(trueRctOhm, 8);
    expect(fit.cdlFarad).toBeCloseTo(trueCdlFarad, 11);
    expect(fit.omegaMaxRadPerSec).toBeCloseTo(
      1 / (trueRctOhm * trueCdlFarad),
      6,
    );
    expect(fit.rmseOhm).toBeLessThan(1e-11);
  });

  it("recovers porous-electrode millifarad Randles parameters from a partial Nyquist semicircle arc", () => {
    const trueRsOhm = 1.75;
    const trueRctOhm = 18.5;
    const trueCdlFarad = 4.5e-3; // 4.5 mF high-ECSA porous electrode
    const fApexHz = 1 / (2 * Math.PI * trueRctOhm * trueCdlFarad);

    // Only sample partial mid-frequency arc u in [0.3, 3.0]
    const multipliers = [0.3, 0.45, 0.7, 1.0, 1.4, 2.0, 3.0];
    const partialArc: NyquistImpedancePoint[] = multipliers.map((mult) => {
      const frequencyHz = fApexHz * mult;
      const omega = 2 * Math.PI * frequencyHz;
      const u = omega * trueRctOhm * trueCdlFarad;
      return {
        frequencyHz,
        zRealOhm: trueRsOhm + trueRctOhm / (1 + u * u),
        zImagNegOhm: (trueRctOhm * u) / (1 + u * u),
      };
    });

    const fit = fitRandlesNyquistImpedance({ points: partialArc });

    expect(fit.converged).toBe(true);
    expect(fit.rsOhm).toBeCloseTo(trueRsOhm, 8);
    expect(fit.rctOhm).toBeCloseTo(trueRctOhm, 8);
    expect(fit.cdlFarad).toBeCloseTo(trueCdlFarad, 8);
    expect(fit.rmseOhm).toBeLessThan(1e-11);
  });

  it("refines noisy Nyquist impedance measurements accurately via nonlinear Gauss-Newton", () => {
    const trueRsOhm = 15.0;
    const trueRctOhm = 120.0;
    const trueCdlFarad = 1.5e-5; // 15 uF

    const noisySpectrum: NyquistImpedancePoint[] = Array.from(
      { length: 31 },
      (_, idx) => {
        const frequencyHz = Math.pow(10, -0.5 + (idx * 5.5) / 30);
        const omega = 2 * Math.PI * frequencyHz;
        const u = omega * trueRctOhm * trueCdlFarad;
        const denom = 1 + u * u;
        // Deterministic zero-mean trigonometric jitter (~0.20 Ohm amplitude)
        const noiseRe = 0.2 * Math.sin(idx * 1.9);
        const noiseIm = 0.2 * Math.cos(idx * 2.3);
        return {
          frequencyHz,
          zRealOhm: trueRsOhm + trueRctOhm / denom + noiseRe,
          zImagNegOhm: Math.max(1e-4, (trueRctOhm * u) / denom + noiseIm),
        };
      },
    );

    const fit = fitRandlesNyquistImpedance(noisySpectrum);

    expect(fit.converged).toBe(true);
    expect(Math.abs(fit.rsOhm - trueRsOhm)).toBeLessThan(0.25);
    expect(Math.abs(fit.rctOhm - trueRctOhm)).toBeLessThan(0.5);
    expect(Math.abs(fit.cdlFarad - trueCdlFarad) / trueCdlFarad).toBeLessThan(
      0.015,
    );
    expect(fit.rmseOhm).toBeGreaterThan(0.05);
    expect(fit.rmseOhm).toBeLessThan(0.4);
  });

  it("enforces strict validation guardrails on malformed electrochemical inputs", () => {
    expect(() =>
      analyzeElectrocatalysisPolarization(
        [{ potentialVvsRHE: 1.5, currentDensityMaPerCm2: 10 }],
        1.229,
      ),
    ).toThrow(/at least 2/i);

    expect(() =>
      analyzeElectrocatalysisPolarization(
        [
          { potentialVvsRHE: 1.45, currentDensityMaPerCm2: 1 },
          { potentialVvsRHE: 1.51, currentDensityMaPerCm2: 10 },
        ],
        1.229,
        -1.5,
      ),
    ).toThrow(/non-negative/i);

    expect(() =>
      computeFaradaicEfficiency({
        electronsTransferred: 0,
        productMol: 1e-5,
        totalChargeCoulombs: 10,
      }),
    ).toThrow(/positive/i);

    expect(() =>
      computeFaradaicEfficiency({
        electronsTransferred: 2,
        productMol: 1e-5,
      }),
    ).toThrow(/totalChargeCoulombs or chronoamperometryPoints/i);

    expect(() =>
      computeCdlAndEcsa([
        { scanRateMvPerSec: 20, halfDeltaJMaPerCm2: 0.2 },
        { scanRateMvPerSec: 60, halfDeltaJMaPerCm2: 0.1 },
      ]),
    ).toThrow(/strictly positive/i);

    expect(() =>
      fitRandlesNyquistImpedance([
        { frequencyHz: 10, zRealOhm: 20, zImagNegOhm: 5 },
        { frequencyHz: 100, zRealOhm: 12, zImagNegOhm: 4 },
      ]),
    ).toThrow(/at least 3/i);

    expect(() =>
      fitRandlesNyquistImpedance([
        { frequencyHz: -10, zRealOhm: 20, zImagNegOhm: 5 },
        { frequencyHz: 100, zRealOhm: 12, zImagNegOhm: 4 },
        { frequencyHz: 1000, zRealOhm: 10, zImagNegOhm: 1 },
      ]),
    ).toThrow(/Invalid Nyquist/i);
  });
});
