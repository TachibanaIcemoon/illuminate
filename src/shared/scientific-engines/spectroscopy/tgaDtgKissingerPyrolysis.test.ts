import { describe, expect, it } from 'vitest';
import {
  CELSIUS_TO_KELVIN_OFFSET,
  R_GAS_J_MOL_K,
  analyzeTgaDtgCurve,
  computeSmoothedDtg,
  evaluateCoatsRedfernG,
  fitCoatsRedfernActivationEnergy,
  fitKissingerActivationEnergy,
  fitKissingerFromTgaCurves,
  screenCoatsRedfernMechanisms,
  simulateNonIsothermalTgaCurve,
  solveKissingerPeakTemperatureK,
  type TgaDataPoint,
} from './tgaDtgKissingerPyrolysis.js';

describe('tgaDtgKissingerPyrolysis scientific engine', () => {
  it('reproduces exact quadratic derivatives on non-uniform temperature grids and denoises ripple', () => {
    const nonUniformTemps = [
      40, 43.5, 48, 51.2, 55.9, 60.1, 66.4, 70.0, 74.8, 81.3, 86.0, 92.5, 100.0,
    ];
    // m(T) = 100 - 0.03*(T - 40) - 0.0008*(T - 40)^2
    // -dm/dT = 0.03 + 0.0016*(T - 40), d^2m/dT^2 = -0.0016
    const polyPoints: TgaDataPoint[] = nonUniformTemps.map((t) => {
      const d = t - 40;
      return {
        temperature: t,
        mass: 100 - 0.03 * d - 0.0008 * d * d,
      };
    });

    const dtgProfile = computeSmoothedDtg(polyPoints, {
      smoothingMethod: 'savitzky-golay',
      smoothingWindow: 7,
    });

    for (const pt of dtgProfile) {
      const d = pt.temperature - 40;
      const expectedMass = 100 - 0.03 * d - 0.0008 * d * d;
      const expectedDtg = 0.03 + 0.0016 * d;
      expect(pt.smoothedMassPercent).toBeCloseTo(expectedMass, 10);
      expect(pt.dtg).toBeCloseTo(expectedDtg, 10);
      expect(pt.d2mDt2).toBeCloseTo(-0.0016, 10);
    }

    // Add deterministic microbalance ripple on a logistic mass-loss step and check smoothing attenuation
    const noisyLogistic: TgaDataPoint[] = [];
    for (let i = 0; i <= 200; i++) {
      const temp = 200 + i * 1.5;
      const cleanMass = 20 + 80 / (1 + Math.exp((temp - 350) / 16));
      const ripple = 0.06 * Math.sin(1.9 * i);
      noisyLogistic.push({ temperature: temp, mass: cleanMass + ripple });
    }

    const unsmoothed = computeSmoothedDtg(noisyLogistic, { smoothingMethod: 'none' });
    const smoothed = computeSmoothedDtg(noisyLogistic, {
      smoothingMethod: 'savitzky-golay',
      smoothingWindow: 11,
    });

    // Baseline tail [470..500 °C] should have dramatically lower DTG noise after SG smoothing
    const rawTailRms = Math.sqrt(
      unsmoothed
        .slice(185, 200)
        .reduce((acc, p) => acc + p.dtg * p.dtg, 0) / 15,
    );
    const smoothTailRms = Math.sqrt(
      smoothed
        .slice(185, 200)
        .reduce((acc, p) => acc + p.dtg * p.dtg, 0) / 15,
    );
    expect(smoothTailRms).toBeLessThan(rawTailRms * 0.25);
  });

  it('extracts analytical ASTM E2550 T_onset, T_max, T_endset, deltaMassPercent, and ash % on a logistic step', () => {
    // Logistic step: m(T) = 25 + 75 / (1 + exp((T - 400) / 15))
    // Analytical peak: T_max = 400 °C, max(-dm/dT) = 75 / (4 * 15) = 1.25 %/K
    // Analytical inflection-tangent intercepts: T_onset = 400 - 2*15 = 370 °C, T_endset = 400 + 2*15 = 430 °C
    const curve: TgaDataPoint[] = [];
    for (let t = 100; t <= 700; t += 1) {
      curve.push({
        temperature: t,
        mass: 25 + 75 / (1 + Math.exp((t - 400) / 15)),
      });
    }

    const res = analyzeTgaDtgCurve(curve, {
      temperatureUnit: 'C',
      smoothingWindow: 5,
    });

    expect(res.steps).toHaveLength(1);
    const step = res.steps[0]!;
    expect(step.T_max).toBeCloseTo(400, 2);
    expect(step.maxDtgRatePercentPerK).toBeCloseTo(1.25, 2);
    expect(step.T_onset).toBeCloseTo(370, 0);
    expect(step.T_endset).toBeCloseTo(430, 0);
    expect(step.peakTemperatureK).toBeCloseTo(400 + CELSIUS_TO_KELVIN_OFFSET, 2);
    expect(step.deltaMassPercent).toBeCloseTo(75, 2);
    expect(res.residualAshPercent).toBeCloseTo(25, 2);
    expect(res.totalMassLossPercent).toBeCloseTo(75, 2);
  });

  it('segments 3-stage CaC2O4·H2O calibration curve from absolute mg readings with stoichiometric mass balance', () => {
    // CaC2O4·H2O (146.11 g/mol):
    // Stage 1 (-H2O): 12.33 wt%, Stage 2 (-CO): 19.17 wt%, Stage 3 (-CO2): 30.12 wt%, Residual CaO: 38.38 wt%
    const initialSampleMg = 14.611;
    const pctCurve = simulateNonIsothermalTgaCurve({
      startTemperature: 30,
      endTemperature: 900,
      temperatureStep: 2,
      temperatureUnit: 'C',
      heatingRateKPerMin: 10,
      initialMassPercent: 100,
      stages: [
        {
          massLossPercent: 12.33,
          activationEnergyKjPerMol: 85,
          preExponentialPerSecond: 1.1e8,
          reactionOrder: 1,
        },
        {
          massLossPercent: 19.17,
          activationEnergyKjPerMol: 165,
          preExponentialPerSecond: 1.5e9,
          reactionOrder: 1,
        },
        {
          massLossPercent: 30.12,
          activationEnergyKjPerMol: 215,
          preExponentialPerSecond: 5.5e8,
          reactionOrder: 1,
        },
      ],
    });

    // Convert wt% to raw microbalance mg readings and unsorted order to test sorting & normalization
    const mgCurve: TgaDataPoint[] = pctCurve
      .map((p) => ({
        temperature: p.temperature,
        mass: (p.mass / 100) * initialSampleMg,
      }))
      .reverse();

    const analysis = analyzeTgaDtgCurve(mgCurve, {
      temperatureUnit: 'C',
      massUnit: 'absolute',
      smoothingWindow: 7,
    });

    expect(analysis.steps).toHaveLength(3);
    const [s1, s2, s3] = analysis.steps;
    expect(s1!.T_onset).toBeLessThan(s1!.T_max);
    expect(s1!.T_max).toBeGreaterThan(140);
    expect(s1!.T_max).toBeLessThan(200);
    expect(Math.abs(s1!.deltaMassPercent - 12.33)).toBeLessThan(0.12);

    expect(s2!.T_onset).toBeLessThan(s2!.T_max);
    expect(s2!.T_max).toBeGreaterThan(450);
    expect(s2!.T_max).toBeLessThan(520);
    expect(Math.abs(s2!.deltaMassPercent - 19.17)).toBeLessThan(0.12);

    expect(s3!.T_onset).toBeLessThan(s3!.T_max);
    expect(s3!.T_max).toBeGreaterThan(700);
    expect(s3!.T_max).toBeLessThan(775);
    expect(Math.abs(s3!.deltaMassPercent - 30.12)).toBeLessThan(0.12);

    expect(Math.abs(analysis.residualAshPercent - 38.38)).toBeLessThan(0.12);

    const sumStepLoss = analysis.steps.reduce((acc, s) => acc + s.deltaMassPercent, 0);
    expect(sumStepLoss + analysis.residualAshPercent).toBeCloseTo(analysis.initialMassPercent, 6);
  });

  it('separates partially overlapping hemicellulose/cellulose steps while rejecting minor flank ripples', () => {
    const curve: TgaDataPoint[] = [];
    for (let t = 150; t <= 520; t += 1.5) {
      const stage1 = 28 / (1 + Math.exp((t - 285) / 13));
      const stage2 = 52 / (1 + Math.exp((t - 355) / 14));
      // Tiny high-temperature baseline wobble (< 0.15 wt%) that must not trigger a 3rd stage
      const tinyWobble = 0.12 / (1 + Math.exp((t - 455) / 5));
      curve.push({
        temperature: t,
        mass: 19.88 + stage1 + stage2 + tinyWobble,
      });
    }

    const res = analyzeTgaDtgCurve(curve, {
      temperatureUnit: 'C',
      smoothingWindow: 7,
      minStepMassLossPercent: 0.5,
    });

    expect(res.steps).toHaveLength(2);
    // Composite overlapping DTG peak 1 shifts slightly toward rising peak 2 (~286.25 °C)
    expect(Math.abs(res.steps[0]!.T_max - 286.25)).toBeLessThan(0.5);
    expect(Math.abs(res.steps[1]!.T_max - 354.6)).toBeLessThan(0.6);
    expect(res.steps[0]!.T_onset).toBeLessThan(res.steps[0]!.T_max);
    expect(res.steps[1]!.T_onset).toBeLessThan(res.steps[1]!.T_max);
    expect(res.steps[0]!.deltaMassPercent + res.steps[1]!.deltaMassPercent).toBeCloseTo(
      res.totalMassLossPercent,
      5,
    );
    expect(res.residualAshPercent).toBeCloseTo(19.88, 1);
  });

  it('recovers exact Kissinger activation energy E_a and pre-exponential factor A from Celsius peak inputs', () => {
    const trueEaKj = 148.5;
    const trueAPerSec = 2.5e10;
    const betas = [20, 5, 40, 2.5, 10]; // Intentionally unsorted

    const inputs = betas.map((beta) => {
      const tpK = solveKissingerPeakTemperatureK({
        activationEnergyKjPerMol: trueEaKj,
        preExponentialPerSecond: trueAPerSec,
        heatingRateKPerMin: beta,
      });
      return {
        heatingRateKPerMin: beta,
        peakTemperature: tpK - CELSIUS_TO_KELVIN_OFFSET,
        temperatureUnit: 'C' as const,
      };
    });

    const fit = fitKissingerActivationEnergy(inputs);

    expect(fit.activationEnergyKjPerMol).toBeCloseTo(trueEaKj, 5);
    expect(fit.preExponentialPerSecond / trueAPerSec).toBeCloseTo(1, 5);
    expect(fit.rSquared).toBeCloseTo(1, 10);
    expect(fit.activationEnergyStdErrKjPerMol).toBeLessThan(1e-6);
    expect(fit.points.map((p) => p.heatingRateKPerMin)).toEqual([2.5, 5, 10, 20, 40]);
  });

  it('performs end-to-end multi-heating-rate TGA simulation -> DTG segmentation -> Kissinger fitting', () => {
    const targetEaKj = 172.0;
    const targetAPerSec = 1.2e10;
    const heatingRates = [5, 10, 20, 40];

    const runs = heatingRates.map((beta) => ({
      heatingRateKPerMin: beta,
      curve: simulateNonIsothermalTgaCurve({
        startTemperature: 40,
        endTemperature: 620,
        temperatureStep: 1,
        temperatureUnit: 'C',
        heatingRateKPerMin: beta,
        stages: [
          {
            massLossPercent: 10,
            activationEnergyKjPerMol: 75,
            preExponentialPerSecond: 2.0e8,
          },
          {
            massLossPercent: 65,
            activationEnergyKjPerMol: targetEaKj,
            preExponentialPerSecond: targetAPerSec,
          },
        ],
      }),
    }));

    const result = fitKissingerFromTgaCurves(runs, {
      stepNumber: 2,
      smoothingWindow: 7,
    });

    // DTG T_max must shift monotonically upward as heating rate beta increases
    for (let i = 1; i < result.analyses.length; i++) {
      expect(result.analyses[i]!.selectedStep.T_max).toBeGreaterThan(
        result.analyses[i - 1]!.selectedStep.T_max,
      );
    }

    expect(result.kissinger.rSquared).toBeGreaterThan(0.9999);
    expect(Math.abs(result.kissinger.activationEnergyKjPerMol - targetEaKj)).toBeLessThan(0.6);
  });

  it('fits single-curve Coats-Redfern activation energy accurately for F1 and F2 pyrolysis kinetics', () => {
    // 1. Exact Coats-Redfern F1 theoretical relation verification
    const exactEaJ = 135_000;
    const exactAPerMin = 8.0e8 * 60;
    const beta = 10;
    const tempsK = [610, 620, 630, 640, 650, 660, 670];
    const meanTK = 640;
    const cFactor = 1 - (2 * R_GAS_J_MOL_K * meanTK) / exactEaJ;

    const conversionPoints = tempsK.map((tk) => {
      const g =
        ((exactAPerMin * R_GAS_J_MOL_K * tk * tk) / (beta * exactEaJ)) *
        cFactor *
        Math.exp(-exactEaJ / (R_GAS_J_MOL_K * tk));
      const alpha = 1 - Math.exp(-g);
      return { temperature: tk, alpha };
    });

    const exactFit = fitCoatsRedfernActivationEnergy({
      conversionPoints,
      temperatureUnit: 'K',
      heatingRateKPerMin: beta,
      mechanism: 'F1',
      alphaRange: [0.01, 0.99],
    });

    expect(exactFit.activationEnergyKjPerMol).toBeCloseTo(135.0, 6);
    expect(exactFit.preExponentialPerSecond / 8.0e8).toBeCloseTo(1, 5);
    expect(exactFit.rSquared).toBeCloseTo(1, 10);

    // 2. RK4-integrated second-order (n = 2, F2) single TGA curve
    const f2Curve = simulateNonIsothermalTgaCurve({
      startTemperature: 100,
      endTemperature: 720,
      temperatureStep: 1.5,
      temperatureUnit: 'C',
      heatingRateKPerMin: 10,
      stages: [
        {
          massLossPercent: 80,
          activationEnergyKjPerMol: 160,
          preExponentialPerSecond: 5.0e9,
          reactionOrder: 2,
        },
      ],
    });

    const fitF2 = fitCoatsRedfernActivationEnergy({
      curve: f2Curve,
      temperatureUnit: 'C',
      heatingRateKPerMin: 10,
      mechanism: 'F2',
      alphaRange: [0.1, 0.85],
    });
    const fitWrongF1 = fitCoatsRedfernActivationEnergy({
      curve: f2Curve,
      temperatureUnit: 'C',
      heatingRateKPerMin: 10,
      mechanism: 'F1',
      alphaRange: [0.1, 0.85],
    });

    expect(Math.abs(fitF2.activationEnergyKjPerMol - 160)).toBeLessThan(1.5);
    expect(fitF2.rSquared).toBeGreaterThan(0.9998);
    expect(fitF2.rSquared).toBeGreaterThan(fitWrongF1.rSquared);
  });

  it('identifies 3D Jander diffusion (D3) as the top solid-state mechanism via Coats-Redfern screening', () => {
    const trueEaJ = 190_000;
    const beta = 15;
    const aPerMin = 4.0e10 * 60;
    const alphas = [0.12, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.88];

    // Solve temperature T_K for each alpha along D3 Coats-Redfern locus: g_D3(alpha) = [1 - (1 - alpha)^(1/3)]^2
    const points = alphas.map((alpha) => {
      const gD3 = evaluateCoatsRedfernG(alpha, 'D3');
      let tk = 780;
      for (let iter = 0; iter < 40; iter++) {
        const corr = 1 - (2 * R_GAS_J_MOL_K * 780) / trueEaJ;
        const rhs = Math.log(((aPerMin * R_GAS_J_MOL_K) / (beta * trueEaJ)) * corr) - trueEaJ / (R_GAS_J_MOL_K * tk);
        const f = Math.log(gD3 / (tk * tk)) - rhs;
        const df = -2 / tk - trueEaJ / (R_GAS_J_MOL_K * tk * tk);
        tk -= f / df;
      }
      return { temperature: tk, alpha };
    });

    const ranked = screenCoatsRedfernMechanisms({
      conversionPoints: points,
      temperatureUnit: 'K',
      heatingRateKPerMin: beta,
      alphaRange: [0.1, 0.9],
    });

    expect(ranked[0]!.mechanism).toBe('D3');
    expect(ranked[0]!.rSquared).toBeGreaterThan(0.99999);
    expect(ranked[0]!.activationEnergyKjPerMol).toBeCloseTo(190.0, 2);
  });

  it('handles inert zero-mass-loss baselines cleanly and enforces physical input guardrails', () => {
    const inertAlumina: TgaDataPoint[] = [];
    for (let t = 30; t <= 800; t += 10) {
      inertAlumina.push({
        temperature: t,
        mass: 100 + 0.01 * Math.sin(t / 50),
      });
    }

    const inertRes = analyzeTgaDtgCurve(inertAlumina);
    expect(inertRes.steps).toHaveLength(0);
    expect(inertRes.residualAshPercent).toBeCloseTo(100, 1);
    expect(inertRes.totalMassLossPercent).toBeLessThan(0.05);

    expect(() => analyzeTgaDtgCurve(inertAlumina.slice(0, 3))).toThrow(/at least 5/i);
    expect(() =>
      fitKissingerActivationEnergy([{ heatingRateKPerMin: 10, peakTemperature: 650 }]),
    ).toThrow(/at least 2/i);
    expect(() =>
      fitKissingerActivationEnergy([
        { heatingRateKPerMin: 5, peakTemperature: 700 },
        { heatingRateKPerMin: 20, peakTemperature: 680 }, // Non-physical inverse shift -> negative E_a
      ]),
    ).toThrow(/negative apparent Kissinger activation energy/i);
    expect(() => evaluateCoatsRedfernG(1.0, 'F1')).toThrow(/strictly in \(0, 1\)/i);
  });
});
