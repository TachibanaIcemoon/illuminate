import { describe, expect, it } from "vitest";
import {
  analyzeTwoSampleBootstrapPermutation,
  binomialCoefficient,
  computeHedgesGEffectSize,
  createMulberry32Prng,
  createSeededPrng,
  createXoshiro128StarStarPrng,
  EXACT_PERMUTATION_MAX_COMBINATIONS,
  hashSeedToUint32,
  hedgesJCorrection,
  lnGamma,
  seededBcaBootstrap,
  seededTwoSampleBcaBootstrap,
  standardNormalCdf,
  standardNormalQuantile,
  twoSamplePermutationTest,
} from "./seededBootstrapPermutation.js";

describe("seededBootstrapPermutation chemometrics engine", () => {
  it("1. produces bit-identical deterministic sequences, clones cleanly, and distributes uniformly across xoshiro128** and mulberry32", () => {
    const xoshA = createXoshiro128StarStarPrng("catalyst-run-2026");
    const xoshB = createXoshiro128StarStarPrng("catalyst-run-2026");
    const mulA = createMulberry32Prng(123456789);
    const mulB = createSeededPrng({ seed: 123456789, algorithm: "mulberry32" });

    for (let i = 0; i < 64; i++) {
      expect(xoshA.nextUint32()).toBe(xoshB.nextUint32());
      expect(mulA.nextUint32()).toBe(mulB.nextUint32());
    }

    // State fork via .clone() must match future trajectory bit-for-bit without mutating source
    const xoshFork = xoshA.clone();
    const mulFork = mulA.clone();
    for (let i = 0; i < 32; i++) {
      expect(xoshFork.nextFloat()).toBe(xoshA.nextFloat());
      expect(mulFork.nextFloat()).toBe(mulA.nextFloat());
    }

    // Distinct algorithms & seeds produce distinct streams
    expect(
      createXoshiro128StarStarPrng(42).nextUint32(),
    ).not.toBe(createMulberry32Prng(42).nextUint32());
    expect(hashSeedToUint32("batch-A")).not.toBe(hashSeedToUint32("batch-B"));

    // Empirical mean (~0.5), variance (~1/12 = 0.08333), and unbiased nextInt(7) frequencies
    const nDraws = 21_000;
    const rng = createXoshiro128StarStarPrng(98765);
    let sum = 0;
    let sumSq = 0;
    const bins = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < nDraws; i++) {
      const u = rng.nextFloat();
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      sum += u;
      sumSq += u * u;
      bins[rng.nextInt(7)]!++;
    }
    const mean = sum / nDraws;
    const variance = sumSq / nDraws - mean * mean;
    expect(mean).toBeCloseTo(0.5, 2);
    expect(variance).toBeCloseTo(1 / 12, 2);
    for (const count of bins) {
      expect(count / nDraws).toBeCloseTo(1 / 7, 2);
    }
  });

  it("2. evaluates Φ(z), Φ⁻¹(p), ln Γ(x), exact Hedges' J(ν), and C(n, k) to high numerical precision", () => {
    expect(standardNormalCdf(0)).toBeCloseTo(0.5, 15);
    expect(standardNormalCdf(1.959963984540054)).toBeCloseTo(0.975, 14);
    expect(standardNormalCdf(-1.959963984540054)).toBeCloseTo(0.025, 14);
    expect(standardNormalQuantile(0.975)).toBeCloseTo(1.959963984540054, 13);
    expect(standardNormalQuantile(0.025)).toBeCloseTo(-1.959963984540054, 13);

    const testProbs = [1e-9, 1e-5, 0.005, 0.025, 0.1, 0.5, 0.9, 0.975, 0.995, 1 - 1e-7];
    for (const p of testProbs) {
      const z = standardNormalQuantile(p);
      expect(standardNormalCdf(z)).toBeCloseTo(p, 13);
    }

    // Exact Gamma & Hedges' J identities: J(2)=1/sqrt(pi), J(3)=sqrt(pi/6), J(4)=sqrt(2/pi), J(5)=(3/4)*sqrt(2*pi/5)
    expect(lnGamma(0.5)).toBeCloseTo(0.5 * Math.log(Math.PI), 13);
    expect(lnGamma(6)).toBeCloseTo(Math.log(120), 13);
    expect(hedgesJCorrection(2)).toBeCloseTo(1 / Math.sqrt(Math.PI), 13);
    expect(hedgesJCorrection(3)).toBeCloseTo(Math.sqrt(Math.PI / 6), 13);
    expect(hedgesJCorrection(4)).toBeCloseTo(Math.sqrt(2 / Math.PI), 13);
    expect(hedgesJCorrection(5)).toBeCloseTo(0.75 * Math.sqrt((2 * Math.PI) / 5), 13);

    // Combinatorial boundary values around 50,000
    expect(binomialCoefficient(6, 3)).toBe(20);
    expect(binomialCoefficient(18, 9)).toBe(48_620);
    expect(binomialCoefficient(20, 10)).toBe(184_756);
  });

  it("3. computes exact jackknife acceleration â in 1-sample BCa bootstrap and shifts right-skewed CIs upward vs percentile CI", () => {
    // Symmetric replicate sample centered at 50.0 -> zero skewness => exact acceleration â = 0
    const symmetricSample = [46, 48, 49, 50, 51, 52, 54];
    const symBca = seededBcaBootstrap(symmetricSample, {
      statistic: "mean",
      nResamples: 6_000,
      seed: 2026,
    });
    expect(symBca.pointEstimate).toBeCloseTo(50.0, 12);
    expect(symBca.acceleration).toBeCloseTo(0.0, 14);
    expect(symBca.ciLow).toBeLessThan(50.0);
    expect(symBca.ciHigh).toBeGreaterThan(50.0);

    // Strongly right-skewed trace impurity readings (ppb): analytic jackknife â for sample mean equals m3 / (6 * m2^(3/2))
    const skewedPpb = [1.1, 1.25, 1.4, 1.55, 1.8, 2.1, 2.5, 3.4, 6.8, 19.6];
    const meanPpb = skewedPpb.reduce((a, b) => a + b, 0) / skewedPpb.length;
    let m2 = 0;
    let m3 = 0;
    for (const x of skewedPpb) {
      const d = x - meanPpb;
      m2 += d * d;
      m3 += d * d * d;
    }
    const analyticalJackknifeAcceleration = m3 / (6 * Math.pow(m2, 1.5));

    const skewBca = seededBcaBootstrap(skewedPpb, {
      statistic: "mean",
      nResamples: 10_000,
      seed: 777,
      prng: "xoshiro128ss",
    });

    expect(skewBca.acceleration).toBeCloseTo(analyticalJackknifeAcceleration, 12);
    expect(skewBca.acceleration).toBeGreaterThan(0.12);
    // Positive skewness acceleration shifts upper quantile α₂ above 0.975 and raises BCa upper limit above naive percentile CI
    expect(skewBca.adjustedAlphaHigh).toBeGreaterThan(0.975);
    expect(skewBca.ciHigh).toBeGreaterThan(skewBca.percentileCiHigh);
    expect(skewBca.ciLow).toBeGreaterThan(skewBca.percentileCiLow);

    // Deterministic repeatability across identical seeds
    const skewBcaRepeat = seededBcaBootstrap(skewedPpb, {
      statistic: "mean",
      nResamples: 10_000,
      seed: 777,
      prng: "xoshiro128ss",
    });
    expect(skewBcaRepeat.ciLow).toBe(skewBca.ciLow);
    expect(skewBcaRepeat.ciHigh).toBe(skewBca.ciHigh);
  });

  it("4. handles median tie-symmetry, %RSD, custom chemometric estimators, and degenerate constant samples in 1-sample BCa", () => {
    // Odd-sized symmetric sample with discrete median ties at 30: mid-rank tie handling keeps z0 ≈ 0
    const oddSymmetric = [10, 20, 30, 40, 50];
    const medianBca = seededBcaBootstrap(oddSymmetric, {
      statistic: "median",
      nResamples: 8_000,
      seed: 31415,
      prng: "mulberry32",
    });
    expect(medianBca.pointEstimate).toBe(30);
    expect(medianBca.acceleration).toBeCloseTo(0, 14);
    expect(Math.abs(medianBca.z0)).toBeLessThan(0.05);
    expect(medianBca.ciLow).toBeLessThanOrEqual(30);
    expect(medianBca.ciHigh).toBeGreaterThanOrEqual(30);

    // HPLC peak-area %RSD bootstrap CI + custom log-mean estimator
    const hplcAreas = [101.2, 99.4, 100.5, 98.9, 102.1, 99.8, 100.7];
    const rsdBca = seededBcaBootstrap(hplcAreas, {
      statistic: "rsd_percent",
      nResamples: 4_000,
      seed: 99,
    });
    expect(rsdBca.pointEstimate).toBeGreaterThan(0.8);
    expect(rsdBca.pointEstimate).toBeLessThan(1.5);
    expect(rsdBca.ciLow).toBeLessThan(rsdBca.pointEstimate);
    expect(rsdBca.ciHigh).toBeGreaterThan(rsdBca.pointEstimate);

    const geometricMeanBca = seededBcaBootstrap(hplcAreas, {
      statistic: (xs) =>
        Math.exp(xs.reduce((acc, v) => acc + Math.log(v), 0) / xs.length),
      nResamples: 4_000,
      seed: 99,
    });
    expect(geometricMeanBca.pointEstimate).toBeCloseTo(100.366, 2);
    expect(geometricMeanBca.ciLow).toBeLessThan(geometricMeanBca.pointEstimate);
    expect(geometricMeanBca.ciHigh).toBeGreaterThan(geometricMeanBca.pointEstimate);

    // Constant zero-variance sample degrades gracefully to [c, c] with z0 = 0 and â = 0
    const constantSample = [4.25, 4.25, 4.25, 4.25];
    const constBca = seededBcaBootstrap(constantSample, { seed: 1 });
    expect(constBca.ciLow).toBe(4.25);
    expect(constBca.ciHigh).toBe(4.25);
    expect(constBca.z0).toBe(0);
    expect(constBca.acceleration).toBe(0);
    expect(constBca.bootstrapStdErr).toBe(0);
  });

  it("5. computes exact multi-sample influence-weighted jackknife acceleration in unbalanced 2-sample BCa bootstrap", () => {
    const group1 = [10.0, 10.4, 10.9, 12.0, 19.2]; // n1 = 5, strongly right-skewed
    const group2 = [8.1, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 9.0, 9.1, 9.2, 9.4]; // n2 = 12, nearly symmetric

    const mean1 = group1.reduce((a, b) => a + b, 0) / group1.length;
    const mean2 = group2.reduce((a, b) => a + b, 0) / group2.length;

    // Exact multi-sample empirical influence skewness for T(X, Y) = mean(X) - mean(Y):
    // w_{1,i} = (x_i - mean1)/n1, w_{2,j} = -(y_j - mean2)/n2
    const weights: number[] = [
      ...group1.map((x) => (x - mean1) / group1.length),
      ...group2.map((y) => -(y - mean2) / group2.length),
    ];
    const sumW2 = weights.reduce((acc, w) => acc + w * w, 0);
    const sumW3 = weights.reduce((acc, w) => acc + w * w * w, 0);
    const expectedTwoSampleAcceleration = sumW3 / (6 * Math.pow(sumW2, 1.5));

    const twoSampleBca = seededTwoSampleBcaBootstrap(group1, group2, {
      statistic: "mean_diff",
      nResamples: 8_000,
      seed: "unbalanced-doe",
    });

    expect(twoSampleBca.pointEstimate).toBeCloseTo(mean1 - mean2, 12);
    expect(twoSampleBca.acceleration).toBeCloseTo(expectedTwoSampleAcceleration, 12);
    expect(twoSampleBca.acceleration).toBeGreaterThan(0.1);
    expect(twoSampleBca.ciLow).toBeGreaterThan(0);
    expect(twoSampleBca.ciHigh).toBeGreaterThan(twoSampleBca.percentileCiHigh);
  });

  it("6. computes exact combinatorial two-sample permutation p-values matching hand-enumerated subset partitions", () => {
    // Non-overlapping catalytic yield triplicates: n1 = 3, n2 = 3 => C(6, 3) = 20 partitions.
    // Only {0,1,2} achieves max positive mean difference (+15.367%), and only {3,4,5} achieves -15.367%.
    const catalystNew = [88.2, 90.1, 91.4];
    const catalystRef = [72.0, 74.5, 76.1];

    const exactGreater = twoSamplePermutationTest(catalystNew, catalystRef, {
      alternative: "greater",
    });
    expect(exactGreater.mode).toBe("exact");
    expect(exactGreater.totalCombinations).toBe(20);
    expect(exactGreater.totalEvaluated).toBe(20);
    expect(exactGreater.extremeCount).toBe(1);
    expect(exactGreater.pValue).toBeCloseTo(1 / 20, 15);

    const exactTwoSided = twoSamplePermutationTest(catalystNew, catalystRef, {
      alternative: "two-sided",
    });
    expect(exactTwoSided.mode).toBe("exact");
    expect(exactTwoSided.extremeCount).toBe(2);
    expect(exactTwoSided.pValue).toBeCloseTo(2 / 20, 15);

    const exactLess = twoSamplePermutationTest(catalystNew, catalystRef, {
      alternative: "less",
    });
    expect(exactLess.extremeCount).toBe(20);
    expect(exactLess.pValue).toBeCloseTo(1.0, 15);

    // Floating-point addition-order tie check: both groups sum to 1.0 ([0.1, 0.2, 0.7] vs [0.3, 0.4, 0.3]) -> observed diff = 0 -> p = 1
    const fpTie = twoSamplePermutationTest([0.1, 0.2, 0.7], [0.3, 0.4, 0.3]);
    expect(fpTie.mode).toBe("exact");
    expect(fpTie.observedStatistic).toBeCloseTo(0, 15);
    expect(fpTie.extremeCount).toBe(20);
    expect(fpTie.pValue).toBe(1);
  });

  it("7. switches automatically from Exact (C(18,9) = 48,620 <= 50,000) to seeded Monte-Carlo (C(20,10) = 184,756 > 50,000) and converges to exact p-value", () => {
    expect(EXACT_PERMUTATION_MAX_COMBINATIONS).toBe(50_000);

    // n1 = 9, n2 = 9 => C(18, 9) = 48,620 <= 50,000 -> auto selects "exact"
    const s9a = [51.2, 52.4, 50.8, 53.1, 51.9, 52.7, 50.5, 52.0, 51.6];
    const s9b = [49.1, 50.3, 48.8, 51.0, 49.7, 50.1, 48.5, 49.9, 50.4];
    const res18 = twoSamplePermutationTest(s9a, s9b);
    expect(res18.mode).toBe("exact");
    expect(res18.totalCombinations).toBe(48_620);
    expect(res18.totalEvaluated).toBe(48_620);
    expect(res18.pValue).toBeLessThan(0.01);

    // n1 = 10, n2 = 10 => C(20, 10) = 184,756 > 50,000 -> auto selects "monte-carlo"
    const s10a = [...s9a, 52.2];
    const s10b = [...s9b, 49.4];
    const mcA = twoSamplePermutationTest(s10a, s10b, {
      nPermutations: 5_000,
      seed: 20261217,
      prng: "xoshiro128ss",
    });
    const mcB = twoSamplePermutationTest(s10a, s10b, {
      nPermutations: 5_000,
      seed: 20261217,
      prng: "xoshiro128ss",
    });
    expect(mcA.mode).toBe("monte-carlo");
    expect(mcA.totalCombinations).toBe(184_756);
    expect(mcA.totalEvaluated).toBe(5_000);
    expect(mcA.pValue).toBe((mcA.extremeCount + 1) / 5_001);
    expect(mcA.pValue).toBe(mcB.pValue);

    // Cross-validate Monte-Carlo (mulberry32, B=25,000) against Exact on moderate overlap n1=6, n2=6 (C(12,6)=924)
    const modA = [12.1, 13.4, 11.8, 14.2, 12.9, 13.0];
    const modB = [11.2, 12.5, 10.9, 13.1, 11.7, 12.8];
    const modExact = twoSamplePermutationTest(modA, modB, { mode: "exact" });
    const modMc = twoSamplePermutationTest(modA, modB, {
      mode: "monte-carlo",
      nPermutations: 25_000,
      seed: 8675309,
      prng: "mulberry32",
    });
    expect(modExact.totalCombinations).toBe(924);
    expect(Math.abs(modMc.pValue - modExact.pValue)).toBeLessThan(0.008);
  });

  it("8. computes textbook Cohen's d, exact Gamma-corrected Hedges' g (|g| < |d|), SE(g), and magnitude bands", () => {
    // Group 1: mean = 20, sample variance s1^2 = 4.0 (n1 = 3: [18, 20, 22])
    // Group 2: mean = 16, sample variance s2^2 = 4.0 (n2 = 3: [14, 16, 18])
    // df = 4, pooledSd = 2.0, Cohen's d = (20 - 16) / 2.0 = 2.0
    // Exact J(4) = sqrt(2 / pi) ≈ 0.7978845608028654 => Hedges' g = 2 * sqrt(2 / pi) ≈ 1.5957691216057308
    const eff = computeHedgesGEffectSize([18, 20, 22], [14, 16, 18]);
    const expectedJ4 = Math.sqrt(2 / Math.PI);
    const expectedG = 2.0 * expectedJ4;
    const expectedSe = Math.sqrt(6 / 9 + (expectedG * expectedG) / 12);

    expect(eff.degreesOfFreedom).toBe(4);
    expect(eff.pooledSd).toBeCloseTo(2.0, 14);
    expect(eff.cohensD).toBeCloseTo(2.0, 14);
    expect(eff.hedgesJ).toBeCloseTo(expectedJ4, 13);
    expect(eff.hedgesG).toBeCloseTo(expectedG, 13);
    expect(Math.abs(eff.hedgesG)).toBeLessThan(Math.abs(eff.cohensD));
    expect(eff.hedgesGStdErr).toBeCloseTo(expectedSe, 13);
    expect(eff.magnitude).toBe("large");

    // Negligible effect check
    const negEff = computeHedgesGEffectSize([10.0, 10.2, 9.8, 10.1], [9.95, 10.15, 9.85, 10.05]);
    expect(Math.abs(negEff.hedgesG)).toBeLessThan(0.2);
    expect(negEff.magnitude).toBe("negligible");
  });

  it("9. executes unified analyzeTwoSampleBootstrapPermutation report on small replicates and enforces strict input validation", () => {
    const methodA = [94.2, 95.1, 93.8, 96.0];
    const methodB = [89.5, 90.4, 88.9, 91.0];

    const report = analyzeTwoSampleBootstrapPermutation(methodA, methodB, {
      confidenceLevel: 0.95,
      nBootstrapResamples: 4_000,
      seed: "chemometrics-slice-16",
    });

    expect(report.permutationTest.mode).toBe("exact");
    expect(report.permutationTest.totalCombinations).toBe(70);
    expect(report.permutationTest.pValue).toBeCloseTo(2 / 70, 14);
    expect(report.meanDifferenceBca.pointEstimate).toBeCloseTo(4.825, 10);
    expect(report.meanDifferenceBca.ciLow).toBeGreaterThan(3.5);
    expect(report.meanDifferenceBca.ciHigh).toBeLessThan(6.2);
    expect(report.hedgesGBca.pointEstimate).toBeCloseTo(report.effectSize.hedgesG, 12);
    expect(report.hedgesGBca.ciLow).toBeGreaterThan(1.0);
    expect(report.effectSize.magnitude).toBe("large");

    // Input validation guards
    expect(() => seededBcaBootstrap([42])).toThrow(RangeError);
    expect(() => seededBcaBootstrap([1, Number.NaN, 3])).toThrow(RangeError);
    expect(() =>
      seededBcaBootstrap([1, 2, 3], { confidenceLevel: 1.0 }),
    ).toThrow(RangeError);
    expect(() =>
      seededBcaBootstrap([1, 2, 3], { nResamples: 5 }),
    ).toThrow(RangeError);
    expect(() =>
      twoSamplePermutationTest([1], [2, 3]),
    ).toThrow(RangeError);
    expect(() =>
      createXoshiro128StarStarPrng([0, 0, 0, 0]),
    ).toThrow(RangeError);
  });
});
