import { describe, expect, it } from 'vitest';
import {
  compareSolidStateKineticModels,
  evaluateAvramiErofeev,
  evaluateAvramiErofeevRate,
  evaluateCombinedShrinkingCore3D,
  evaluateProutTompkins,
  evaluateProutTompkinsRate,
  evaluateShrinkingCore3D,
  evaluateShrinkingCore3DIntegral,
  fitAvramiErofeev,
  fitCombinedShrinkingCore3D,
  fitProutTompkins,
  fitShrinkingCore3D,
  interpretAvramiExponent,
  normalizeObservableToConversion,
  type ConversionTimePoint,
} from './solidStateAvramiAutocat.js';

describe('solidStateAvramiAutocat — Autocatalytic & Solid-State Topochemical Kinetics', () => {
  it('recovers exact Prout-Tompkins autocatalytic parameters, induction time t_ind, and peak rate at t_max', () => {
    const trueK = 0.4; // min^-1
    const trueTMax = 18.0; // min -> true t_ind = 18 - 2 / 0.4 = 13.0 min
    const times = [2, 5, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32];
    const points: ConversionTimePoint[] = times.map((t) => ({
      time: t,
      alpha: evaluateProutTompkins(t, trueK, trueTMax),
    }));

    const fit = fitProutTompkins(points);

    expect(fit.converged).toBe(true);
    expect(fit.k).toBeCloseTo(trueK, 10);
    expect(fit.tMax).toBeCloseTo(trueTMax, 10);
    expect(fit.tInd).toBeCloseTo(13.0, 10);
    expect(fit.maxRate).toBeCloseTo(trueK / 4, 10);
    expect(evaluateProutTompkinsRate(trueTMax, fit.k, fit.tMax)).toBeCloseTo(fit.maxRate, 12);
    expect(fit.alpha0).toBeCloseTo(1 / (1 + Math.exp(trueK * trueTMax)), 12);
    expect(fit.integrationConstantC).toBeCloseTo(trueK * trueTMax, 10);
    expect(fit.rSquared).toBeGreaterThan(0.9999999999);
    expect(fit.linearizedRSquared).toBeGreaterThan(0.9999999999);
  });

  it('fits noisy Prout-Tompkins data safely even when boundary points alpha=0 and alpha=1 are present', () => {
    const trueK = 0.25;
    const trueTMax = 24.0; // t_ind = 24 - 8 = 16.0
    const deterministicNoise = [0, 1e-3, -1.2e-3, 1.5e-3, -1.1e-3, 9e-4, -1.4e-3, 8e-4, -6e-4, 0];
    const times = [0, 6, 10, 14, 18, 22, 26, 30, 36, 60];

    const points: ConversionTimePoint[] = times.map((t, idx) => {
      if (idx === 0) return { time: t, alpha: 0 };
      if (idx === times.length - 1) return { time: t, alpha: 1 };
      const clean = evaluateProutTompkins(t, trueK, trueTMax);
      return {
        time: t,
        alpha: Math.min(1, Math.max(0, clean + deterministicNoise[idx])),
      };
    });

    // Pass unsorted order to verify non-mutating internal sort
    const shuffled = [...points].reverse();
    const fit = fitProutTompkins(shuffled);

    expect(fit.converged).toBe(true);
    expect(fit.k).toBeCloseTo(trueK, 2);
    expect(fit.tMax).toBeCloseTo(trueTMax, 1);
    expect(fit.tInd).toBeCloseTo(16.0, 1);
    expect(fit.rSquared).toBeGreaterThan(0.9998);
    expect(shuffled[0].time).toBe(60);
  });

  it('recovers Avrami-Erofeev nucleation-growth dimension n, half-life, and max-rate locus across JMAK regimes', () => {
    const cases: {
      k: number;
      n: number;
      expectedRegime: ReturnType<typeof interpretAvramiExponent>['regime'];
    }[] = [
      { k: 0.08, n: 0.6, expectedRegime: 'sublinear_diffusion_or_restricted' },
      { k: 0.12, n: 1.0, expectedRegime: 'first_order_or_low_dim_growth' },
      { k: 0.15, n: 2.0, expectedRegime: 'two_dim_interface_or_constant_nucleation_diffusion' },
      { k: 0.1, n: 3.0, expectedRegime: 'three_dim_interface_instantaneous_or_two_dim_sporadic' },
      { k: 0.09, n: 4.0, expectedRegime: 'three_dim_interface_sporadic_or_accelerating_nucleation' },
    ];

    for (const testCase of cases) {
      const times = [0, 1, 2, 3.5, 5, 7, 9, 11, 13.5, 16, 20];
      const pts: ConversionTimePoint[] = times.map((t) => ({
        time: t,
        alpha: evaluateAvramiErofeev(t, testCase.k, testCase.n),
      }));

      const fit = fitAvramiErofeev(pts);
      expect(fit.converged).toBe(true);
      expect(fit.k).toBeCloseTo(testCase.k, 8);
      expect(fit.n).toBeCloseTo(testCase.n, 8);
      expect(fit.kComposite).toBeCloseTo(Math.pow(testCase.k, testCase.n), 8);
      expect(evaluateAvramiErofeev(fit.tHalf, fit.k, fit.n)).toBeCloseTo(0.5, 10);
      expect(fit.interpretation.regime).toBe(testCase.expectedRegime);
      expect(fit.rSquared).toBeGreaterThan(0.9999999999);

      if (testCase.n > 1) {
        const expectedAlphaMax = 1 - Math.exp(-(testCase.n - 1) / testCase.n);
        expect(fit.alphaAtMaxRate).toBeCloseTo(expectedAlphaMax, 8);
        expect(evaluateAvramiErofeevRate(fit.tMax, fit.k, fit.n)).toBeCloseTo(fit.maxRate, 8);
      }
    }
  });

  it('fits 3D shrinking-core chemical surface reaction control (R3) with post-completion plateau and extracts k_s', () => {
    const trueTau = 50.0; // s
    const trueK = 1 / trueTau; // 0.02 s^-1
    // Include post-completion points at t = 55 s and 65 s where alpha === 1
    const times = [0, 5, 10, 18, 25, 34, 42, 48, 55, 65];
    const points: ConversionTimePoint[] = times.map((t) => ({
      time: t,
      alpha: evaluateShrinkingCore3D(t, trueK, 'reaction_3d'),
    }));

    const phys = {
      particleRadiusM: 5e-4, // 0.5 mm sphere
      solidMolarDensityMolPerM3: 24000,
      bulkFluidConcentrationMolPerM3: 15,
      stoichiometricCoeffB: 2,
    };

    const fit = fitShrinkingCore3D(points, 'reaction_3d', phys);

    expect(fit.k).toBeCloseTo(trueK, 10);
    expect(fit.tauComplete).toBeCloseTo(trueTau, 8);
    expect(fit.rSquared).toBeGreaterThan(0.9999999999);
    expect(fit.integralLinearRSquared).toBeGreaterThan(0.9999999999);
    // k_s = (rho_B * R_0) / (b * C_Ab * tau) = (24000 * 5e-4) / (2 * 15 * 50) = 12 / 1500 = 0.008 m/s
    expect(fit.physicalParameters?.surfaceRateConstantMPerTime).toBeCloseTo(0.008, 10);
    expect(fit.physicalParameters?.radiusScalingExponent).toBe(1);
  });

  it('inverts and fits 3D spherical ash-layer diffusion (Levenspiel / Ginstling-Brounshtein D4) and extracts D_e', () => {
    const trueTauAsh = 120.0; // s
    const trueKAsh = 1 / trueTauAsh;

    // Verify exact analytical cubic trigonometric round-trip across [0, 1]
    for (const u of [0, 1e-5, 0.02, 0.15, 0.5, 0.85, 0.999, 1]) {
      const alpha = evaluateShrinkingCore3D(u * trueTauAsh, trueKAsh, 'ash_diffusion_3d');
      const uRecovered = evaluateShrinkingCore3DIntegral(alpha, 'ash_diffusion_3d');
      expect(uRecovered).toBeCloseTo(u, 13);
    }

    const times = [0, 4, 12, 24, 40, 60, 84, 105, 118, 130];
    const points: ConversionTimePoint[] = times.map((t) => ({
      time: t,
      alpha: evaluateShrinkingCore3D(t, trueKAsh, 'ash_diffusion_3d'),
    }));

    const phys = {
      particleRadiusM: 6e-4,
      solidMolarDensityMolPerM3: 20000,
      bulkFluidConcentrationMolPerM3: 10,
      stoichiometricCoeffB: 1,
    };

    const fit = fitShrinkingCore3D(points, 'ash_diffusion_3d', phys);

    expect(fit.k).toBeCloseTo(trueKAsh, 10);
    expect(fit.tauComplete).toBeCloseTo(trueTauAsh, 8);
    expect(fit.kGinstlingBrounshtein).toBeCloseTo(trueKAsh / 3, 11);
    expect(fit.rSquared).toBeGreaterThan(0.9999999999);
    // D_e = (rho_B * R_0^2) / (6 * b * C_Ab * tau_ash) = (20000 * 3.6e-7) / (6 * 1 * 10 * 120) = 7.2e-3 / 7200 = 1e-6 m^2/s
    expect(fit.physicalParameters?.effectiveAshDiffusivityM2PerTime).toBeCloseTo(1e-6, 12);
    expect(fit.physicalParameters?.radiusScalingExponent).toBe(2);
  });

  it('distinguishes 3D Jander diffusion (D3) from spherical Ginstling-Brounshtein ash diffusion (D4) at high conversion', () => {
    const kJander = 0.0125; // min^-1 (tau = 80 min)
    const times = [2, 8, 16, 28, 42, 56, 68, 76, 80];
    const janderPoints: ConversionTimePoint[] = times.map((t) => ({
      time: t,
      alpha: evaluateShrinkingCore3D(t, kJander, 'jander_diffusion_3d'),
    }));

    const janderFit = fitShrinkingCore3D(janderPoints, 'jander_diffusion_3d');
    const ashFit = fitShrinkingCore3D(janderPoints, 'ash_diffusion_3d');

    expect(janderFit.k).toBeCloseTo(kJander, 10);
    expect(janderFit.rss).toBeLessThan(1e-22);
    expect(ashFit.rss).toBeGreaterThan(1e-3);
  });

  it('deconvolves additive surface-reaction and ash-diffusion resistances in combined 3D shrinking-core kinetics', () => {
    const trueTauRxn = 40.0; // s (40% of total resistance)
    const trueTauAsh = 60.0; // s (60% of total resistance)
    const times = [0, 5, 12, 22, 35, 50, 65, 80, 92, 98, 105];
    const points: ConversionTimePoint[] = times.map((t) => ({
      time: t,
      alpha: evaluateCombinedShrinkingCore3D(t, trueTauRxn, trueTauAsh),
    }));

    const phys = {
      particleRadiusM: 1e-3,
      solidMolarDensityMolPerM3: 18000,
      bulkFluidConcentrationMolPerM3: 15,
      stoichiometricCoeffB: 1,
    };

    const fit = fitCombinedShrinkingCore3D(points, phys);

    expect(fit.converged).toBe(true);
    expect(fit.tauReaction).toBeCloseTo(trueTauRxn, 6);
    expect(fit.tauAshDiffusion).toBeCloseTo(trueTauAsh, 6);
    expect(fit.tauTotal).toBeCloseTo(100.0, 6);
    expect(fit.reactionResistanceFraction).toBeCloseTo(0.4, 6);
    expect(fit.ashDiffusionResistanceFraction).toBeCloseTo(0.6, 6);
    expect(fit.controllingRegime).toBe('mixed_control');
    expect(fit.rSquared).toBeGreaterThan(0.9999999999);
    // k_s = (18000 * 1e-3) / (15 * 40) = 18 / 600 = 0.03 m/s
    // D_e = (18000 * 1e-6) / (6 * 15 * 60) = 0.018 / 5400 = 3.3333333e-6 m^2/s
    expect(fit.physicalParameters?.surfaceRateConstantMPerTime).toBeCloseTo(0.03, 7);
    expect(fit.physicalParameters?.effectiveAshDiffusivityM2PerTime).toBeCloseTo(1 / 300000, 10);
    expect(fit.physicalParameters?.damkohlerAshToReactionRatio).toBeCloseTo(1.5, 6);
  });

  it('accurately selects the true topochemical mechanism via AICc and Akaike weights across distinct kinetic families', () => {
    const sampleGrid = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23];
    const microJitter = [1e-4, -1e-4, 8e-5, -9e-5, 1.1e-4, -7e-5, 9e-5, -1e-4, 6e-5, -8e-5, 5e-5, -4e-5];

    // 1. Prout-Tompkins dataset (symmetric autocatalytic sigmoid with nonzero seed)
    const ptDataset = sampleGrid.map((t, i) => ({
      time: t,
      alpha: Math.min(1, Math.max(0, evaluateProutTompkins(t, 0.45, 12.0) + microJitter[i])),
    }));
    const ptComp = compareSolidStateKineticModels(ptDataset);
    expect(ptComp.bestModel).toBe('prout_tompkins');
    expect(ptComp.rankings[0].deltaAicc).toBe(0);
    const weightSumPt = ptComp.rankings.reduce((acc, r) => acc + r.akaikeWeight, 0);
    expect(weightSumPt).toBeCloseTo(1, 10);

    // 2. Avrami-Erofeev A3 dataset (alpha(0)=0, asymmetric nucleation-growth sigmoid)
    const avramiDataset = sampleGrid.map((t, i) => ({
      time: t,
      alpha: Math.min(1, Math.max(0, evaluateAvramiErofeev(t, 0.085, 3.0) + microJitter[i])),
    }));
    const avramiComp = compareSolidStateKineticModels(avramiDataset);
    expect(avramiComp.bestModel).toBe('avrami_erofeev');

    // 3. 3D Spherical Ash-Layer Diffusion dataset (1-parameter SCM favored over 2-parameter combined SCM by AICc!)
    const ashDataset = sampleGrid.map((t, i) => ({
      time: t,
      alpha: Math.min(1, Math.max(0, evaluateShrinkingCore3D(t, 1 / 25, 'ash_diffusion_3d') + microJitter[i])),
    }));
    const ashComp = compareSolidStateKineticModels(ashDataset);
    expect(ashComp.bestModel).toBe('ash_diffusion_3d');
  });

  it('normalizes raw TGA/concentration observables into conversions and rejects physically invalid inputs', () => {
    const rawTgaMassMg = [
      { time: 0, value: 120.0002 }, // slight baseline overshoot within tolerance 1e-4 * 48 = 0.0048
      { time: 10, value: 96.0 },
      { time: 25, value: 71.9998 },
    ];
    const normalized = normalizeObservableToConversion(rawTgaMassMg, 120.0, 72.0, 1e-4);
    expect(normalized[0].alpha).toBe(0);
    expect(normalized[1].alpha).toBeCloseTo(0.5, 10);
    expect(normalized[2].alpha).toBe(1);

    expect(() => normalizeObservableToConversion(rawTgaMassMg, 120.0, 72.0, 1e-7)).toThrow();
    expect(() =>
      fitProutTompkins([
        { time: 0, alpha: 0.1 },
        { time: 5, alpha: 0.5 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitAvramiErofeev([
        { time: -1, alpha: 0.1 },
        { time: 2, alpha: 0.4 },
        { time: 5, alpha: 0.8 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitShrinkingCore3D(
        [
          { time: 1, alpha: 0.2 },
          { time: 5, alpha: 1.05 },
        ],
        'reaction_3d',
      ),
    ).toThrow(RangeError);
  });
});
