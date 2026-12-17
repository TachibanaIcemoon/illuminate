import { describe, expect, it } from 'vitest';
import {
  FARADAY_CONSTANT_C_PER_MOL,
  GAS_CONSTANT_J_PER_MOL_K,
  computeCvRedoxMetrics,
  extractCvPeaksFromCycle,
  fitDunnPowerLawBValue,
  fitLavironSurfaceKinetics,
  fitRandlesSevcikDiffusivity,
  predictRandlesSevcikPeakCurrent,
  separateDunnCurrentAtPotential,
  separateDunnVoltammogramProfile,
  simulateLavironDimensionlessDeltaEp,
  solveLavironKsAtScanRate,
} from './cvRandlesSevcikLaviron.js';

describe('cvRandlesSevcikLaviron scientific engine', () => {
  it('computes redox couple metrics (E_1/2, DeltaE_p, |i_pa/i_pc|) and extracts baseline-corrected CV peaks', () => {
    const fcMetrics = computeCvRedoxMetrics({
      epaV: 0.429,
      epcV: 0.371,
      ipaA: 2.45e-5,
      ipcA: -2.42e-5,
      electrons: 1,
      temperatureK: 298.15,
    });

    expect(fcMetrics.eHalfV).toBeCloseTo(0.4, 8);
    expect(fcMetrics.deltaEpV).toBeCloseTo(0.058, 8);
    expect(fcMetrics.deltaEpMv).toBeCloseTo(58.0, 5);
    expect(fcMetrics.theoreticalReversibleDeltaEpV * 1000).toBeCloseTo(56.99, 1);
    expect(fcMetrics.nernstSlopeV * 1000).toBeCloseTo(59.16, 2);
    expect(fcMetrics.peakCurrentRatio).not.toBeNull();
    expect(fcMetrics.peakCurrentRatio!).toBeCloseTo(2.45 / 2.42, 6);
    expect(fcMetrics.reversibilityRegime).toBe('diffusion-reversible');

    // Construct synthetic CV sweeps (1 mV step) with linear capacitive baseline + Gaussian Faradaic peaks
    const anodicSweep = [];
    const cathodicSweep = [];
    for (let k = 0; k <= 700; k++) {
      const e = -0.1 + 0.001 * k;
      const anodicBg = 4.0e-5 + 1.1e-4 * e;
      const anodicFaradaic =
        e > 0.12 ? 3.6e-4 * Math.exp(-Math.pow((e - 0.28) / 0.042, 2)) : 0;
      anodicSweep.push({ potentialV: e, currentA: anodicBg + anodicFaradaic });

      const eRev = 0.6 - 0.001 * k;
      const cathodicBg = -4.0e-5 + 1.1e-4 * eRev;
      const cathodicFaradaic =
        eRev < 0.38 ? -3.6e-4 * Math.exp(-Math.pow((eRev - 0.22) / 0.042, 2)) : 0;
      cathodicSweep.push({ potentialV: eRev, currentA: cathodicBg + cathodicFaradaic });
    }

    const extracted = extractCvPeaksFromCycle({
      anodicSweep,
      cathodicSweep,
      anodicBaselineWindowV: [-0.08, 0.08],
      cathodicBaselineWindowV: [0.44, 0.58],
      electrons: 1,
      temperatureK: 298.15,
    });

    expect(extracted.epaV).toBeCloseTo(0.28, 3);
    expect(extracted.epcV).toBeCloseTo(0.22, 3);
    expect(extracted.eHalfV).toBeCloseTo(0.25, 3);
    expect(extracted.deltaEpMv).toBeCloseTo(60.0, 1);
    expect(extracted.ipaA).toBeCloseTo(3.6e-4, 6);
    expect(extracted.ipcA).toBeCloseTo(-3.6e-4, 6);
    expect(extracted.peakCurrentRatio!).toBeCloseTo(1.0, 4);
  });

  it('recovers reversible Randles-Sevcik ferri/ferrocyanide diffusivity D (cm^2/s) across scan rates', () => {
    const trueDiffusivity = 7.26e-6; // cm^2/s for [Fe(CN)6]3- in 0.1 M KCl at 25 C
    const areaCm2 = Math.PI * Math.pow(0.15, 2); // 3.0 mm diameter glassy carbon disk
    const concentrationMolPerCm3 = 5.0e-6; // 5.0 mM = 5.0e-6 mol/cm^3
    const scanRatesVs = [0.01, 0.025, 0.05, 0.1, 0.2, 0.4];

    const scans = scanRatesVs.map((v) => ({
      scanRateVs: v,
      peakCurrentA:
        predictRandlesSevcikPeakCurrent({
          electrons: 1,
          areaCm2,
          concentrationMolPerCm3,
          diffusivityCm2PerS: trueDiffusivity,
          scanRateVs: v,
          temperatureK: 298.15,
        }) + 1.5e-7, // constant minor offset absorbed by OLS intercept
      epaV: 0.239,
      epcV: 0.181,
    }));

    const fit = fitRandlesSevcikDiffusivity({
      scans,
      electrons: 1,
      areaCm2,
      concentrationMolPerCm3,
      temperatureK: 298.15,
    });

    expect(fit.randlesSevcikConstant / 1e5).toBeCloseTo(2.68643, 4);
    expect(fit.diffusivityCm2PerS).toBeCloseTo(trueDiffusivity, 10);
    expect(fit.diffusivityM2PerS).toBeCloseTo(trueDiffusivity * 1e-4, 14);
    expect(fit.interceptA).toBeCloseTo(1.5e-7, 11);
    expect(fit.rSquared).toBeCloseTo(1.0, 10);
    expect(fit.meanEHalfV).toBeCloseTo(0.21, 6);
    expect(fit.meanDeltaEpV).toBeCloseTo(0.058, 6);
    expect(fit.deltaEpDriftV).toBeCloseTo(0, 10);
  });

  it('handles totally irreversible Randles-Sevcik regression and temperature scaling', () => {
    const trueD = 1.15e-5; // cm^2/s
    const areaCm2 = 0.125;
    const concentrationMolar = 0.002; // 2 mM -> 2e-6 mol/cm^3
    const alpha = 0.42;
    const nAlpha = 1;
    const electrons = 2;

    const ip298 = predictRandlesSevcikPeakCurrent({
      electrons,
      areaCm2,
      concentrationMolar,
      diffusivityCm2PerS: trueD,
      scanRateVs: 0.1,
      temperatureK: 298.15,
      mechanism: 'irreversible',
      alpha,
      nAlpha,
    });
    const ip333 = predictRandlesSevcikPeakCurrent({
      electrons,
      areaCm2,
      concentrationMolar,
      diffusivityCm2PerS: trueD,
      scanRateVs: 0.1,
      temperatureK: 333.15,
      mechanism: 'irreversible',
      alpha,
      nAlpha,
    });
    expect(ip333 / ip298).toBeCloseTo(Math.sqrt(298.15 / 333.15), 8);

    const scans = [0.02, 0.05, 0.1, 0.25, 0.5].map((v) => ({
      scanRateVs: v,
      peakCurrentA: -predictRandlesSevcikPeakCurrent({
        electrons,
        areaCm2,
        concentrationMolar,
        diffusivityCm2PerS: trueD,
        scanRateVs: v,
        temperatureK: 333.15,
        mechanism: 'irreversible',
        alpha,
        nAlpha,
      }),
    }));

    const fit = fitRandlesSevcikDiffusivity({
      scans,
      electrons,
      areaCm2,
      concentrationMolar,
      temperatureK: 333.15,
      mechanism: 'irreversible',
      alpha,
      nAlpha,
      forceThroughOrigin: true,
    });

    expect(fit.diffusivityCm2PerS).toBeCloseTo(trueD, 10);
    expect(fit.concentrationMolPerCm3).toBeCloseTo(2e-6, 12);
    expect(fit.interceptA).toBe(0);
    expect(fit.rSquared).toBeCloseTo(1.0, 10);
  });

  it('classifies Dunn power-law log10(i) = a + b log10(v) across diffusion, mixed, and capacitive regimes', () => {
    const scanRates = [0.001, 0.002, 0.005, 0.01, 0.02];

    const diffusive = fitDunnPowerLawBValue(
      scanRates.map((v) => ({ scanRateVs: v, currentA: 3.2e-3 * Math.pow(v, 0.5) })),
    );
    expect(diffusive.bValue).toBeCloseTo(0.5, 8);
    expect(diffusive.prefactor).toBeCloseTo(3.2e-3, 8);
    expect(diffusive.interceptLog10).toBeCloseTo(Math.log10(3.2e-3), 8);
    expect(diffusive.rSquared).toBeCloseTo(1.0, 10);
    expect(diffusive.storageRegime).toBe('diffusion-controlled');

    const mixed = fitDunnPowerLawBValue(
      scanRates.map((v) => ({ scanRateVs: v, currentA: -8.5e-3 * Math.pow(v, 0.74) })),
    );
    expect(mixed.bValue).toBeCloseTo(0.74, 8);
    expect(mixed.storageRegime).toBe('mixed-control');

    const capacitive = fitDunnPowerLawBValue(
      scanRates.map((v) => ({ scanRateVs: v, currentA: 1.8e-2 * v })),
    );
    expect(capacitive.bValue).toBeCloseTo(1.0, 8);
    expect(capacitive.storageRegime).toBe('capacitive-controlled');
  });

  it('separates capacitive (k1*v) and diffusive (k2*v^0.5) currents via i(V)/v^0.5 = k1*v^0.5 + k2', () => {
    const k1True = 0.015; // A / (V/s)
    const k2True = 0.0035; // A / (V/s)^0.5
    const scanRates = [0.01, 0.04, 0.09, 0.49, 1.0];

    const points = scanRates.map((v) => ({
      scanRateVs: v,
      currentA: k1True * v + k2True * Math.sqrt(v),
    }));

    const result = separateDunnCurrentAtPotential({
      points,
      potentialV: 0.45,
      evaluateAtScanRateVs: 0.25,
    });

    expect(result.potentialV).toBe(0.45);
    expect(result.k1Capacitive).toBeCloseTo(k1True, 10);
    expect(result.k2Diffusive).toBeCloseTo(k2True, 10);
    expect(result.rSquared).toBeCloseTo(1.0, 10);
    expect(result.bValue).toBeGreaterThan(0.5);
    expect(result.bValue).toBeLessThan(1.0);

    // At v = 0.01 V/s (sqrt(v) = 0.1): i_cap = 1.5e-4, i_diff = 3.5e-4 => 30% capacitive / 70% diffusive
    const lowRate = result.breakdownByScanRate[0]!;
    expect(lowRate.capacitiveCurrentA).toBeCloseTo(1.5e-4, 10);
    expect(lowRate.diffusiveCurrentA).toBeCloseTo(3.5e-4, 10);
    expect(lowRate.capacitiveFraction).toBeCloseTo(0.3, 8);
    expect(lowRate.diffusiveFraction).toBeCloseTo(0.7, 8);

    // At v = 1.0 V/s: i_cap = 0.015, i_diff = 0.0035 => 150 / 185 capacitive
    const highRate = result.breakdownByScanRate[4]!;
    expect(highRate.capacitiveFraction).toBeCloseTo(0.015 / 0.0185, 8);
    expect(highRate.diffusiveFraction).toBeCloseTo(0.0035 / 0.0185, 8);

    // Evaluated at v = 0.25 V/s (sqrt(v) = 0.5): i_cap = 0.00375, i_diff = 0.00175 => 15 / 22 capacitive
    expect(result.evaluatedPoint).not.toBeNull();
    expect(result.evaluatedPoint!.capacitiveFraction).toBeCloseTo(15 / 22, 8);
    expect(result.evaluatedPoint!.diffusiveFraction).toBeCloseTo(7 / 22, 8);
  });

  it('integrates multi-potential Dunn capacitive and diffusive charge fractions across a CV profile', () => {
    const potentialsV = [0.0, 0.25, 0.5, 0.75, 1.0];
    // Linear functions of V are integrated exactly by trapezoidal rule:
    // int_0^1 k1(V) dV = 0.020, int_0^1 k2(V) dV = 0.010
    const k1OfV = (vPot: number) => 0.015 + 0.01 * vPot;
    const k2OfV = (vPot: number) => 0.02 * vPot;

    const scanRates = [0.01, 0.04, 0.25];
    const series = scanRates.map((rate) => ({
      scanRateVs: rate,
      currentsA: potentialsV.map((vPot) => k1OfV(vPot) * rate + k2OfV(vPot) * Math.sqrt(rate)),
    }));

    const profile = separateDunnVoltammogramProfile({ potentialsV, series });
    expect(profile.perPotential).toHaveLength(5);
    expect(profile.integratedByScanRate).toHaveLength(3);

    for (let i = 0; i < scanRates.length; i++) {
      const rate = scanRates[i]!;
      const expectedCapArea = 0.02 * rate;
      const expectedDiffArea = 0.01 * Math.sqrt(rate);
      const summary = profile.integratedByScanRate[i]!;
      expect(summary.integratedCapacitiveAreaAV).toBeCloseTo(expectedCapArea, 9);
      expect(summary.integratedDiffusiveAreaAV).toBeCloseTo(expectedDiffArea, 9);
      expect(summary.integratedCapacitiveFraction).toBeCloseTo(
        expectedCapArea / (expectedCapArea + expectedDiffArea),
        8,
      );
      expect(summary.integratedDiffusiveFraction).toBeCloseTo(
        expectedDiffArea / (expectedCapArea + expectedDiffArea),
        8,
      );
    }
  });

  it('reproduces Laviron (1979) Table 1 quasi-reversible working curve and inverts k_s accurately', () => {
    const rtOverFMv = ((GAS_CONSTANT_J_PER_MOL_K * 298.15) / FARADAY_CONSTANT_C_PER_MOL) * 1000;

    // Reversible Nernstian surface limit (m >> 1): DeltaE_p -> 0, dimensionless peak current -> 1/4 = 0.25
    const revLimit = simulateLavironDimensionlessDeltaEp(500, 0.5);
    expect(revLimit.deltaEtaP * rtOverFMv).toBeLessThan(0.2);
    expect(revLimit.psiPa).toBeCloseTo(0.25, 3);
    expect(revLimit.psiPc).toBeCloseTo(0.25, 3);

    // Laviron (1979) Table 1 benchmarks at alpha = 0.5, 25 C:
    // 1/m = 1 => ~34.4 mV; 1/m = 2 => ~61.2 mV; 1/m = 5 => ~116.0 mV; 1/m = 10 => ~172.8 mV
    const simInvM1 = simulateLavironDimensionlessDeltaEp(1.0, 0.5);
    const simInvM2 = simulateLavironDimensionlessDeltaEp(0.5, 0.5);
    const simInvM5 = simulateLavironDimensionlessDeltaEp(0.2, 0.5);
    const simInvM10 = simulateLavironDimensionlessDeltaEp(0.1, 0.5);

    expect(simInvM1.etaPa).toBeCloseTo(-simInvM1.etaPc, 6);
    expect(simInvM1.deltaEtaP * rtOverFMv).toBeCloseTo(34.4, 0);
    expect(simInvM2.deltaEtaP * rtOverFMv).toBeCloseTo(61.2, 0);
    expect(simInvM5.deltaEtaP * rtOverFMv).toBeCloseTo(116.0, 0);
    expect(Math.abs(simInvM10.deltaEtaP * rtOverFMv - 172.8)).toBeLessThan(1.0);

    // Verify exact inverse recovery of k_s in the quasi-reversible regime (DeltaE_p ~ 61.2 mV < 200 mV)
    const trueKs = 1.946; // s^-1
    const scanRateVs = 0.1; // V/s => m = (RT/F) * ks / v = 0.0256926 * 1.946 / 0.1 = 0.5
    const trueM = ((GAS_CONSTANT_J_PER_MOL_K * 298.15) / FARADAY_CONSTANT_C_PER_MOL) * (trueKs / scanRateVs);
    const forwardSim = simulateLavironDimensionlessDeltaEp(trueM, 0.5);
    const deltaEpV = (forwardSim.deltaEtaP * GAS_CONSTANT_J_PER_MOL_K * 298.15) / FARADAY_CONSTANT_C_PER_MOL;

    const inverted = solveLavironKsAtScanRate({
      deltaEpV,
      scanRateVs,
      electrons: 1,
      alpha: 0.5,
      temperatureK: 298.15,
      method: 'general-ode',
    });

    expect(inverted.ksPerS).toBeCloseTo(trueKs, 3);
    expect(inverted.usedAsymptoticFormula).toBe(false);
    expect(inverted.asymptoticEq16KsPerS).toBeNull();
  });

  it('extracts asymmetric transfer coefficient alpha, rate constant k_s, and coverage Gamma from a Laviron Trumpet plot', () => {
    const trueFormalE = -0.15; // V
    const trueAlpha = 0.38;
    const trueKs = 4.5; // s^-1
    const electrons = 1;
    const temperatureK = 298.15;
    const areaCm2 = 0.19635;
    const trueGamma = 1.2e-10; // mol/cm^2
    const rtOverNf = (GAS_CONSTANT_J_PER_MOL_K * temperatureK) / (electrons * FARADAY_CONSTANT_C_PER_MOL);

    // Reversible surface peak current slope factor: n^2 * F^2 * A * Gamma / (4 * R * T)
    const revCurrentPerVs =
      (electrons *
        electrons *
        FARADAY_CONSTANT_C_PER_MOL *
        FARADAY_CONSTANT_C_PER_MOL *
        areaCm2 *
        trueGamma) /
      (4 * GAS_CONSTANT_J_PER_MOL_K * temperatureK);

    const scanRates = [0.05, 0.1, 4.0, 8.0, 16.0, 32.0, 64.0];
    const scans = scanRates.map((v, idx) => {
      const m = (rtOverNf * trueKs) / v;
      const sim = simulateLavironDimensionlessDeltaEp(m, trueAlpha);
      return {
        scanRateVs: v,
        epaV: trueFormalE + sim.etaPa * rtOverNf,
        epcV: trueFormalE + sim.etaPc * rtOverNf,
        // Provide reversible peak currents on the two slow Nernstian scans for Gamma determination
        peakCurrentA: idx < 2 ? revCurrentPerVs * v : undefined,
      };
    });

    const fit = fitLavironSurfaceKinetics({
      scans,
      electrons,
      temperatureK,
      areaCm2,
    });

    expect(fit.formalPotentialV).toBeCloseTo(trueFormalE, 2);
    expect(fit.alpha).toBeCloseTo(trueAlpha, 2);
    expect(fit.alphaCathodicFromSlope!).toBeCloseTo(trueAlpha, 2);
    expect(fit.alphaAnodicFromSlope!).toBeCloseTo(1 - trueAlpha, 2);
    expect(fit.apparentElectronsFromSlopes!).toBeCloseTo(1.0, 2);
    expect(fit.anodicRSquared!).toBeGreaterThan(0.9999);
    expect(fit.cathodicRSquared!).toBeGreaterThan(0.9999);
    expect(fit.ksPerS).toBeCloseTo(trueKs, 1);
    expect(fit.ksAsymptoticMeanPerS!).toBeCloseTo(trueKs, 1);
    expect(fit.surfaceCoverageMolPerCm2!).toBeCloseTo(trueGamma, 12);
  });

  it('enforces physical input guardrails on invalid concentrations, alpha bounds, and degenerate datasets', () => {
    expect(() =>
      predictRandlesSevcikPeakCurrent({
        electrons: 1,
        areaCm2: 0.1,
        concentrationMolPerCm3: 1e-6,
        concentrationMolar: 0.005, // conflicts with 1e-6 mol/cm^3 (= 0.001 M)
        diffusivityCm2PerS: 5e-6,
        scanRateVs: 0.1,
      }),
    ).toThrow(/conflicting/i);

    expect(() =>
      predictRandlesSevcikPeakCurrent({
        electrons: 1,
        areaCm2: 0.1,
        concentrationMolar: 0.001,
        diffusivityCm2PerS: 5e-6,
        scanRateVs: 0.1,
        mechanism: 'irreversible',
        alpha: 1.05,
      }),
    ).toThrow(/alpha/i);

    expect(() =>
      fitDunnPowerLawBValue([
        { scanRateVs: 0.01, currentA: 0 },
        { scanRateVs: 0.1, currentA: 1e-4 },
      ]),
    ).toThrow(/non-zero/i);

    expect(() =>
      solveLavironKsAtScanRate({
        deltaEpV: 0,
        scanRateVs: 0.1,
      }),
    ).toThrow(/deltaEpV/i);
  });
});
