import { describe, expect, it } from 'vitest';
import {
  analyzeChromatogramSuitability,
  computeEffectivePlates,
  computePlateHeight,
  computePurnellResolution,
  computeRequiredPlatesForResolution,
  computeResolution,
  computeRetentionFactor,
  computeSelectivity,
  computeSelectivityFromRetentionTimes,
  computeTheoreticalPlates,
  computeUspTailingFactor,
  convertFlowRateMlMinToLinearVelocityMmPerSec,
  convertLinearVelocityMmPerSecToFlowRateMlMin,
  evaluateVanDeemter,
  fitVanDeemter,
  type VanDeemterPoint,
} from './hplcResolutionVanDeemter.js';

describe('hplcResolutionVanDeemter engine', () => {
  it('computes retention factor k\' and order-invariant selectivity alpha accurately', () => {
    const deadTime = 1.25;
    const kUnretained = computeRetentionFactor(1.25, deadTime);
    const k1 = computeRetentionFactor(3.75, deadTime);
    const k2 = computeRetentionFactor(7.5, deadTime);

    expect(kUnretained).toBe(0);
    expect(k1).toBeCloseTo(2.0, 12);
    expect(k2).toBeCloseTo(5.0, 12);

    expect(computeSelectivity(k1, k2)).toBeCloseTo(2.5, 12);
    expect(computeSelectivity(k2, k1)).toBeCloseTo(2.5, 12);
    expect(computeSelectivityFromRetentionTimes(7.5, 3.75, deadTime)).toBeCloseTo(2.5, 12);
  });

  it('computes USP tangent, EP half-height, and exact Gaussian theoretical plates, effective plates, and HETP', () => {
    const tR = 6.0;
    const sigma = 0.05;
    const wb = 4 * sigma; // 0.20 min
    const wHalf = 2 * Math.sqrt(2 * Math.LN2) * sigma;

    const nUsp = computeTheoreticalPlates(tR, wb, 'usp-tangent');
    const nGaussian = computeTheoreticalPlates(tR, wHalf, 'gaussian-exact');
    const nEp = computeTheoreticalPlates(tR, wHalf, 'ep-half-height');

    expect(nUsp).toBeCloseTo(14400, 10);
    expect(nGaussian).toBeCloseTo(14400, 10);
    expect(nEp).toBeCloseTo(14400 * (5.54 / (8 * Math.LN2)), 8);

    const kPrime = computeRetentionFactor(tR, 1.5); // k' = 3.0
    const nEff = computeEffectivePlates(nUsp, kPrime);
    expect(nEff).toBeCloseTo(14400 * (3 / 4) ** 2, 10); // 8100

    const hetpUm = computePlateHeight(150_000, nUsp);
    expect(hetpUm).toBeCloseTo(10.4166666667, 8);
  });

  it('computes USP/EP peak resolution R_s and inverts the Purnell fundamental resolution equation', () => {
    const rsUsp = computeResolution(4.2, 5.1, 0.28, 0.32, 'usp-tangent');
    expect(rsUsp).toBeCloseTo((2 * 0.9) / 0.6, 12); // 3.0

    const rsEp = computeResolution(4.2, 5.1, 0.165, 0.189, 'ep-half-height');
    expect(rsEp).toBeCloseTo((1.18 * 0.9) / 0.354, 12); // 3.0

    const alpha = 1.15;
    const kPrime2 = 4.0;
    const targetRs = 2.0;
    const nRequired = computeRequiredPlatesForResolution(targetRs, alpha, kPrime2);
    const rsRecovered = computePurnellResolution(nRequired, alpha, kPrime2);

    expect(nRequired).toBeCloseTo(52900 / 9, 10);
    expect(rsRecovered).toBeCloseTo(targetRs, 12);
  });

  it('evaluates USP tailing factor T_f and classifies fronting, symmetric, moderate, and severe tailing', () => {
    const symmetric = computeUspTailingFactor({
      frontHalfWidthAt5Percent: 0.08,
      widthAt5PercentHeight: 0.16,
    });
    expect(symmetric.tailingFactor).toBeCloseTo(1.0, 12);
    expect(symmetric.asymmetryRatioAt5Percent).toBeCloseTo(1.0, 12);
    expect(symmetric.classification).toBe('symmetric');
    expect(symmetric.meetsUspSuitability).toBe(true);
    expect(symmetric.meetsEpSymmetryRange).toBe(true);

    const fronting = computeUspTailingFactor({
      frontHalfWidthAt5Percent: 0.1,
      backHalfWidthAt5Percent: 0.064,
    });
    expect(fronting.tailingFactor).toBeCloseTo(0.82, 12);
    expect(fronting.classification).toBe('fronting');
    expect(fronting.meetsUspSuitability).toBe(true);

    const moderate = computeUspTailingFactor({
      frontHalfWidthAt5Percent: 0.05,
      widthAt5PercentHeight: 0.145,
    });
    expect(moderate.tailingFactor).toBeCloseTo(1.45, 12);
    expect(moderate.classification).toBe('moderate-tailing');
    expect(moderate.meetsUspSuitability).toBe(true);
    expect(moderate.meetsEpSymmetryRange).toBe(true);

    const severe = computeUspTailingFactor({
      frontHalfWidthAt5Percent: 0.04,
      widthAt5PercentHeight: 0.18,
    });
    expect(severe.tailingFactor).toBeCloseTo(2.25, 12);
    expect(severe.classification).toBe('severe-tailing');
    expect(severe.meetsUspSuitability).toBe(false);
    expect(severe.meetsEpSymmetryRange).toBe(false);
  });

  it('recovers exact Van Deemter A, B, C, optimal linear velocity u_opt = sqrt(B/C), and H_min', () => {
    const trueParams = { A: 1.8, B: 3.2, C: 0.5 };
    const velocities = [0.4, 0.8, 1.5, 2.5, 4.0, 6.0, 8.5];
    const points: VanDeemterPoint[] = velocities.map((u) => ({
      linearVelocity: u,
      plateHeight: evaluateVanDeemter(u, trueParams),
    }));

    const fit = fitVanDeemter(points, { columnLengthInPlateHeightUnits: 100_000 });
    const expectedUOpt = Math.sqrt(3.2 / 0.5); // sqrt(6.4) = 2.5298221281347035
    const expectedHMin = 1.8 + 2 * Math.sqrt(3.2 * 0.5); // 1.8 + 2.5298221281347035

    expect(fit.A).toBeCloseTo(1.8, 11);
    expect(fit.B).toBeCloseTo(3.2, 11);
    expect(fit.C).toBeCloseTo(0.5, 11);
    expect(fit.uOpt).toBeCloseTo(expectedUOpt, 11);
    expect(fit.hMin).toBeCloseTo(expectedHMin, 11);
    expect(fit.rSquared).toBeCloseTo(1.0, 14);
    expect(fit.rmse).toBeLessThan(1e-12);
    expect(fit.eddyFractionAtOptimum + fit.kineticFractionAtOptimum).toBeCloseTo(1.0, 12);
    expect(fit.maxTheoreticalPlates).toBeCloseTo(100_000 / expectedHMin, 8);

    // Verify true global minimum property on u > 0
    expect(evaluateVanDeemter(fit.uOpt * 0.95, fit)).toBeGreaterThan(fit.hMin);
    expect(evaluateVanDeemter(fit.uOpt * 1.05, fit)).toBeGreaterThan(fit.hMin);
  });

  it('fits noisy Van Deemter measurements accurately and supports Golay A >= 0 clamping', () => {
    const base = { A: 3.5, B: 4.5, C: 0.8 };
    const perturbations = [0.04, -0.05, 0.03, -0.02, 0.04, -0.04, 0.01];
    const velocities = [0.5, 0.9, 1.4, 2.2, 3.2, 4.8, 6.5];
    const noisyPoints: VanDeemterPoint[] = velocities.map((u, idx) => ({
      linearVelocity: u,
      plateHeight: evaluateVanDeemter(u, base) + perturbations[idx]!,
    }));

    const fit = fitVanDeemter(noisyPoints);
    expect(fit.rSquared).toBeGreaterThan(0.998);
    expect(fit.uOpt).toBeCloseTo(Math.sqrt(4.5 / 0.8), 1);
    expect(fit.hMin).toBeCloseTo(3.5 + 2 * Math.sqrt(4.5 * 0.8), 1);

    // Open-tubular Golay curve (true A = 0) with slight downward perturbation near minimum
    const golayPoints: VanDeemterPoint[] = [0.5, 1.0, 2.0, 4.0, 8.0].map((u, idx) => ({
      linearVelocity: u,
      plateHeight: 4.0 / u + 0.5 * u + (idx === 2 ? -0.08 : 0.01),
    }));
    const clampedFit = fitVanDeemter(golayPoints, { clampNonNegativeEddyTerm: true });
    expect(clampedFit.A).toBe(0);
    expect(clampedFit.uOpt).toBeCloseTo(Math.sqrt(4.0 / 0.5), 1);
  });

  it('analyzes an unsorted multi-peak HPLC chromatogram end-to-end for system suitability', () => {
    const report = analyzeChromatogramSuitability(
      [
        {
          name: 'Furfural',
          retentionTime: 8.4,
          widthAtBaseline: 0.34,
          widthAtHalfHeight: 0.2,
          frontHalfWidthAt5Percent: 0.14,
          widthAt5PercentHeight: 0.322, // T_f = 1.15
        },
        {
          name: '5-HMF',
          retentionTime: 4.2,
          widthAtBaseline: 0.22,
          widthAtHalfHeight: 0.13,
          frontHalfWidthAt5Percent: 0.09,
          widthAt5PercentHeight: 0.189, // T_f = 1.05
        },
        {
          name: 'Furfuryl alcohol',
          retentionTime: 6.0,
          widthAtBaseline: 0.28,
          widthAtHalfHeight: 0.165,
          frontHalfWidthAt5Percent: 0.11,
          widthAt5PercentHeight: 0.286, // T_f = 1.30
        },
      ],
      {
        deadTime: 1.5,
        columnLengthMm: 250,
        particleDiameterUm: 5,
        preferredMethod: 'usp-tangent',
      },
    );

    expect(report.peaks.map((p) => p.name)).toEqual(['5-HMF', 'Furfuryl alcohol', 'Furfural']);
    expect(report.peaks[0]!.retentionFactor).toBeCloseTo(1.8, 10);
    expect(report.peaks[1]!.retentionFactor).toBeCloseTo(3.0, 10);
    expect(report.peaks[2]!.retentionFactor).toBeCloseTo(4.6, 10);

    expect(report.peaks[1]!.uspTailingFactor).toBeCloseTo(1.3, 10);
    expect(report.peaks[1]!.symmetryClassification).toBe('moderate-tailing');
    expect(report.peaks[1]!.reducedPlateHeight).toBeCloseTo(
      (250_000 / (16 * (6.0 / 0.28) ** 2)) / 5,
      8,
    );

    expect(report.adjacentPairs).toHaveLength(2);
    expect(report.adjacentPairs[0]!.selectivityAlpha).toBeCloseTo(3.0 / 1.8, 10);
    expect(report.adjacentPairs[0]!.resolutionPrimary).toBeCloseTo((2 * 1.8) / 0.5, 10); // 7.2
    expect(report.adjacentPairs[1]!.resolutionPrimary).toBeCloseTo((2 * 2.4) / 0.62, 10);
    expect(report.allBaselineResolved).toBe(true);
    expect(report.minimumResolution).toBeCloseTo(7.2, 10);
  });

  it('converts volumetric flow rate (mL/min) and chromatographic linear velocity (mm/s) consistently', () => {
    const column = { columnInnerDiameterMm: 4.6, totalPorosity: 0.68 };
    const u = convertFlowRateMlMinToLinearVelocityMmPerSec(1.0, column);
    // Cross-section = pi * 2.3^2 * 0.68 = 11.300937... mm^2; Q = 1000/60 = 16.666667 mm^3/s
    expect(u).toBeCloseTo(16.6666666667 / (Math.PI * 2.3 * 2.3 * 0.68), 10);

    const flowBack = convertLinearVelocityMmPerSecToFlowRateMlMin(u, column);
    expect(flowBack).toBeCloseTo(1.0, 12);
  });

  it('rejects unphysical inputs and degenerate Van Deemter datasets with descriptive RangeErrors', () => {
    expect(() => computeRetentionFactor(1.1, 1.5)).toThrow(RangeError);
    expect(() => computeRetentionFactor(2.0, 0)).toThrow(RangeError);
    expect(() =>
      computeUspTailingFactor({
        frontHalfWidthAt5Percent: 0.12,
        widthAt5PercentHeight: 0.1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeUspTailingFactor({
        frontHalfWidthAt5Percent: 0.1,
        backHalfWidthAt5Percent: 0.15,
        widthAt5PercentHeight: 0.3,
      }),
    ).toThrow(RangeError);

    // Fewer than 3 distinct velocities
    expect(() =>
      fitVanDeemter([
        { linearVelocity: 1.0, plateHeight: 10 },
        { linearVelocity: 1.0, plateHeight: 10.1 },
        { linearVelocity: 2.0, plateHeight: 8 },
      ]),
    ).toThrow(RangeError);

    // Non-convex decreasing curve (C < 0) has no interior Van Deemter optimum
    expect(() =>
      fitVanDeemter([
        { linearVelocity: 1.0, plateHeight: 12 },
        { linearVelocity: 2.0, plateHeight: 10 },
        { linearVelocity: 4.0, plateHeight: 6 },
      ]),
    ).toThrow(RangeError);
  });
});
