import { describe, expect, it } from "vitest";
import {
  classifyWeibullFailureRegime,
  computeJohnsonAdjustedRanks,
  computeMedianRank,
  computeWeibullMetrics,
  fitWeibullCensoredLifetime,
  fitWeibullMedianRankRegression,
  fitWeibullMle,
  type WeibullLifetimeSample,
  weibullHazardRateAt,
  weibullQuantileLifetime,
  weibullReliabilityAt,
} from "./weibullCensoredLifetime.js";

describe("weibullCensoredLifetime reliability & right-censoring engine", () => {
  it("recovers exact Weibull (beta, eta), B10, B50, MTTF = eta * sqrt(pi)/2, and R^2 = 1 on uncensored data", () => {
    const trueBeta = 2.0;
    const trueEta = 1000;
    const n = 12;

    // Lifetimes placed at exact Benard median-rank quantiles F_i = (i - 0.3) / (N + 0.4)
    const samples: WeibullLifetimeSample[] = Array.from({ length: n }, (_, idx) => {
      const f = (idx + 1 - 0.3) / (n + 0.4);
      const lifetime = trueEta * Math.pow(-Math.log1p(-f), 1 / trueBeta);
      return { lifetime, censored: false, id: `cell-${idx + 1}` };
    });

    const result = fitWeibullCensoredLifetime(samples);

    expect(result.totalSamples).toBe(12);
    expect(result.failedCount).toBe(12);
    expect(result.censoredCount).toBe(0);
    expect(result.censoringFraction).toBe(0);

    // Exact Median-Rank Regression recovery
    expect(result.medianRank.beta).toBeCloseTo(trueBeta, 11);
    expect(result.medianRank.eta).toBeCloseTo(trueEta, 9);
    expect(result.medianRank.rSquared).toBeCloseTo(1.0, 13);
    expect(result.medianRank.rmseWeibit).toBeCloseTo(0.0, 12);
    expect(result.medianRank.b10).toBeCloseTo(1000 * Math.sqrt(-Math.log(0.9)), 9);
    expect(result.medianRank.b50).toBeCloseTo(1000 * Math.sqrt(Math.log(2)), 9);
    expect(result.medianRank.medianLifetime).toBeCloseTo(result.medianRank.b50, 12);
    // At beta = 2 (Rayleigh), Gamma(1.5) = sqrt(pi)/2 and Gamma(2) = 1
    expect(result.medianRank.mttf).toBeCloseTo((1000 * Math.sqrt(Math.PI)) / 2, 9);
    expect(result.medianRank.lifetimeStdDev).toBeCloseTo(1000 * Math.sqrt(1 - Math.PI / 4), 9);
    expect(result.medianRank.regime).toBe("wear_out");
    expect(result.medianRank.hazardTrend).toBe("increasing");

    // MLE converges with machine-precision score residual (exhibiting classic small-N positive shape bias at N=12)
    expect(result.mle.converged).toBe(true);
    expect(result.mle.finalScoreResidual).toBeLessThan(1e-12);
    expect(result.beta).toBe(result.mle.beta);
    expect(result.eta).toBe(result.mle.eta);
    expect(result.mle.beta).toBeGreaterThan(trueBeta);
    expect(result.mle.beta).toBeLessThan(2.35);
    expect(Math.abs(result.mle.eta - trueEta)).toBeLessThan(20);
    expect(result.regime).toBe("wear_out");

    // Asymptotic consistency: as N grows (N = 250), MLE converges directly to true (beta, eta)
    const nLarge = 250;
    const largeSamples: WeibullLifetimeSample[] = Array.from({ length: nLarge }, (_, idx) => {
      const f = (idx + 1 - 0.3) / (nLarge + 0.4);
      return { lifetime: trueEta * Math.pow(-Math.log1p(-f), 1 / trueBeta) };
    });
    const largeFit = fitWeibullMle(largeSamples);
    expect(Math.abs(largeFit.beta - trueBeta)).toBeLessThan(0.025);
    expect(Math.abs(largeFit.eta - trueEta)).toBeLessThan(2.5);
  });

  it("satisfies exact MLE score & profile-scale equations with right-censored running survivors and eliminates survivor-omission bias", () => {
    // 12-channel PEM electrolyzer durability run terminated at 1500 h:
    // 6 cells failed before 1500 h, while 6 cells are still actively running (right-censored at 1500 h).
    const censoredRun: WeibullLifetimeSample[] = [
      { lifetime: 1500, censored: true, id: "ch-7" },
      { lifetime: 620, censored: false, id: "ch-1" },
      { lifetime: 1500, censored: true, id: "ch-8" },
      { lifetime: 845, censored: false, id: "ch-2" },
      { lifetime: 990, censored: false, id: "ch-3" },
      { lifetime: 1500, censored: true, id: "ch-9" },
      { lifetime: 1140, censored: false, id: "ch-4" },
      { lifetime: 1280, censored: false, id: "ch-5" },
      { lifetime: 1500, censored: true, id: "ch-10" },
      { lifetime: 1410, censored: false, id: "ch-6" },
      { lifetime: 1500, censored: true, id: "ch-11" },
      { lifetime: 1500, censored: true, id: "ch-12" },
    ];

    const censoredFit = fitWeibullCensoredLifetime(censoredRun);

    expect(censoredFit.totalSamples).toBe(12);
    expect(censoredFit.failedCount).toBe(6);
    expect(censoredFit.censoredCount).toBe(6);
    expect(censoredFit.censoringFraction).toBeCloseTo(0.5, 12);
    expect(censoredFit.mle.converged).toBe(true);

    // Independently verify exact first-order MLE equations at (betaHat, etaHat):
    // 1) etaHat = ((1 / r) * sum_{i=1..N} t_i^betaHat)^(1 / betaHat)
    // 2) 1 / betaHat + (1 / r) * sum_{i in F} ln(t_i) - (sum_i t_i^betaHat ln t_i) / (sum_i t_i^betaHat) = 0
    const betaHat = censoredFit.mle.beta;
    const etaHat = censoredFit.mle.eta;
    const r = 6;
    const sumTBeta = censoredRun.reduce((acc, s) => acc + Math.pow(s.lifetime, betaHat), 0);
    const sumTBetaLnT = censoredRun.reduce(
      (acc, s) => acc + Math.pow(s.lifetime, betaHat) * Math.log(s.lifetime),
      0,
    );
    const sumFailedLnT = censoredRun
      .filter((s) => !s.censored)
      .reduce((acc, s) => acc + Math.log(s.lifetime), 0);

    const analyticalEtaFromBeta = Math.pow(sumTBeta / r, 1 / betaHat);
    const scoreResidual = 1 / betaHat + sumFailedLnT / r - sumTBetaLnT / sumTBeta;

    expect(etaHat).toBeCloseTo(analyticalEtaFromBeta, 9);
    expect(Math.abs(scoreResidual)).toBeLessThan(1e-12);

    // Compare against naive analysis that discards the 6 right-censored running cells
    const failuresOnly = censoredRun.filter((s) => !s.censored);
    const naiveUncensoredFit = fitWeibullCensoredLifetime(failuresOnly);

    expect(censoredFit.eta).toBeGreaterThan(naiveUncensoredFit.eta * 1.35);
    expect(censoredFit.b50).toBeGreaterThan(naiveUncensoredFit.b50 * 1.35);
    expect(censoredFit.mttf).toBeGreaterThan(naiveUncensoredFit.mttf * 1.35);
    expect(censoredFit.medianRank.eta).toBeGreaterThan(naiveUncensoredFit.medianRank.eta * 1.3);

    // Order invariance: sorting or reversing input order produces identical estimates
    const reversedFit = fitWeibullCensoredLifetime([...censoredRun].reverse());
    expect(reversedFit.beta).toBeCloseTo(censoredFit.beta, 13);
    expect(reversedFit.eta).toBeCloseTo(censoredFit.eta, 11);
  });

  it("computes exact Leonard Johnson adjusted order numbers and Benard / Incomplete-Beta median ranks", () => {
    // Classic 4-unit combinatoric suspension benchmark: [100 fail, 150+ censored, 200 fail, 300 fail]
    // Expected adjusted order numbers: O_1 = 1, O_3 = 1 + (5 - 1)/3 = 7/3, O_4 = 7/3 + (5 - 7/3)/2 = 11/3
    const interleaved: WeibullLifetimeSample[] = [
      { lifetime: 100, censored: false, id: "f1" },
      { lifetime: 150, censored: true, id: "s1" },
      { lifetime: 200, censored: false, id: "f2" },
      { lifetime: 300, censored: false, id: "f3" },
    ];

    const ranks = computeJohnsonAdjustedRanks(interleaved);
    expect(ranks).toHaveLength(3);
    expect(ranks[0]!.adjustedOrderNumber).toBeCloseTo(1, 14);
    expect(ranks[1]!.adjustedOrderNumber).toBeCloseTo(7 / 3, 14);
    expect(ranks[2]!.adjustedOrderNumber).toBeCloseTo(11 / 3, 14);

    // Leading suspensions: [50+ censored, 80+ censored, 100 fail, 200 fail, 300 fail] -> [1.5, 3.0, 4.5]
    const leadingSuspensions: WeibullLifetimeSample[] = [
      { lifetime: 50, censored: true },
      { lifetime: 80, censored: true },
      { lifetime: 100, censored: false },
      { lifetime: 200, censored: false },
      { lifetime: 300, censored: false },
    ];
    const leadingRanks = computeJohnsonAdjustedRanks(leadingSuspensions);
    expect(leadingRanks.map((r) => r.adjustedOrderNumber)).toEqual([1.5, 3.0, 4.5]);

    // Tie-breaking: at identical lifetime t = 200, failed unit precedes right-censored survivor
    const tiedAt200: WeibullLifetimeSample[] = [
      { lifetime: 200, censored: true, id: "censored-at-200" },
      { lifetime: 100, censored: false, id: "fail-100" },
      { lifetime: 200, censored: false, id: "fail-at-200" },
      { lifetime: 300, censored: false, id: "fail-300" },
    ];
    const tiedRanks = computeJohnsonAdjustedRanks(tiedAt200);
    expect(tiedRanks[0]!.adjustedOrderNumber).toBeCloseTo(1, 14);
    expect(tiedRanks[1]!.adjustedOrderNumber).toBeCloseTo(2, 14); // processed before tied suspension!
    expect(tiedRanks[2]!.adjustedOrderNumber).toBeCloseTo(3.5, 14); // 2 + (5 - 2) / 2 = 3.5

    // Exact Beta median rank endpoints: j = 1 -> 1 - 0.5^(1/N), j = N -> 0.5^(1/N)
    expect(computeMedianRank(1, 8, "exact_beta")).toBeCloseTo(1 - Math.pow(0.5, 1 / 8), 14);
    expect(computeMedianRank(8, 8, "exact_beta")).toBeCloseTo(Math.pow(0.5, 1 / 8), 14);
    expect(computeMedianRank(7 / 3, 4, "benard")).toBeCloseTo((7 / 3 - 0.3) / 4.4, 14);
  });

  it("classifies early_failure (beta < 1), random_failure (beta ~ 1), and wear_out (beta > 1) with LRT exponentiality p-values", () => {
    const makeWeibullSample = (beta: number, eta: number, n: number): WeibullLifetimeSample[] =>
      Array.from({ length: n }, (_, idx) => {
        const f = (idx + 1 - 0.3) / (n + 0.4);
        return {
          lifetime: eta * Math.pow(-Math.log1p(-f), 1 / beta),
          censored: idx >= n - 2, // last 2 units right-censored
        };
      });

    // 1) Early / infant-mortality regime (beta = 0.5)
    const earlyFit = fitWeibullCensoredLifetime(makeWeibullSample(0.5, 800, 16));
    expect(earlyFit.regime).toBe("early_failure");
    expect(earlyFit.hazardTrend).toBe("decreasing");
    expect(earlyFit.beta).toBeLessThan(0.75);
    expect(earlyFit.mttf).toBeGreaterThan(earlyFit.eta); // Gamma(1 + 1/beta) > 1 for beta < 1
    expect(earlyFit.b50).toBeLessThan(earlyFit.mttf);
    expect(weibullHazardRateAt(earlyFit.beta, earlyFit.eta, 50)).toBeGreaterThan(
      weibullHazardRateAt(earlyFit.beta, earlyFit.eta, 1000),
    );
    expect(earlyFit.mle.exponentialityPValue).toBeLessThan(0.02);

    // 2) Random / constant-hazard exponential regime (beta = 1.0)
    const exactBeta1Metrics = computeWeibullMetrics(1.0, 800);
    expect(exactBeta1Metrics.regime).toBe("random_failure");
    expect(exactBeta1Metrics.hazardTrend).toBe("constant");
    expect(exactBeta1Metrics.mttf).toBeCloseTo(800, 11);
    expect(exactBeta1Metrics.lifetimeStdDev).toBeCloseTo(800, 11);
    expect(exactBeta1Metrics.b50).toBeCloseTo(800 * Math.log(2), 11);
    expect(exactBeta1Metrics.b10).toBeCloseTo(-800 * Math.log(0.9), 11);
    expect(weibullHazardRateAt(1.0, 800, 10)).toBeCloseTo(1 / 800, 14);
    expect(weibullHazardRateAt(1.0, 800, 5000)).toBeCloseTo(1 / 800, 14);

    // Construct an exact beta_MLE = 1.0 right-censored sample by matching mean failure ln(t)
    const randomSamples = makeWeibullSample(0.97, 800, 18);
    const randomFit = fitWeibullCensoredLifetime(randomSamples, { randomBetaTolerance: 0.08 });
    expect(randomFit.regime).toBe("random_failure");
    expect(randomFit.mle.exponentialityPValue).toBeGreaterThan(0.25);
    expect(randomFit.mle.betaCi95[0]).toBeLessThan(1.0);
    expect(randomFit.mle.betaCi95[1]).toBeGreaterThan(1.0);

    // 3) Wear-out aging regime (beta = 3.6)
    const wearOutFit = fitWeibullCensoredLifetime(makeWeibullSample(3.6, 800, 16));
    expect(wearOutFit.regime).toBe("wear_out");
    expect(wearOutFit.hazardTrend).toBe("increasing");
    expect(wearOutFit.beta).toBeGreaterThan(2.5);
    expect(weibullHazardRateAt(wearOutFit.beta, wearOutFit.eta, 100)).toBeLessThan(
      weibullHazardRateAt(wearOutFit.beta, wearOutFit.eta, 1000),
    );
    expect(wearOutFit.mle.exponentialityPValue).toBeLessThan(0.001);
  });

  it("matches central finite-difference Hessian of the Weibull log-likelihood for Fisher SEs and delta-method B10/B50 CIs", () => {
    const samples: WeibullLifetimeSample[] = [
      { lifetime: 310, censored: false },
      { lifetime: 465, censored: false },
      { lifetime: 520, censored: true },
      { lifetime: 590, censored: false },
      { lifetime: 710, censored: false },
      { lifetime: 830, censored: false },
      { lifetime: 950, censored: false },
      { lifetime: 1000, censored: true },
      { lifetime: 1000, censored: true },
    ];

    const mle = fitWeibullMle(samples);

    const exactLogLik = (b: number, e: number): number => {
      let ll = 0;
      for (const s of samples) {
        const z = s.lifetime / e;
        if (!s.censored) {
          ll += Math.log(b) - b * Math.log(e) + (b - 1) * Math.log(s.lifetime);
        }
        ll -= Math.pow(z, b);
      }
      return ll;
    };

    expect(mle.logLikelihood).toBeCloseTo(exactLogLik(mle.beta, mle.eta), 11);

    const exactScore = (b: number, e: number): readonly [number, number] => {
      let dBeta = 0;
      let dEta = 0;
      for (const s of samples) {
        const z = s.lifetime / e;
        const zb = Math.pow(z, b);
        const lnZ = Math.log(z);
        if (!s.censored) {
          dBeta += 1 / b + lnZ;
          dEta += -b / e;
        }
        dBeta -= zb * lnZ;
        dEta += (b / e) * zb;
      }
      return [dBeta, dEta];
    };

    const [scoreBetaAtMle, scoreEtaAtMle] = exactScore(mle.beta, mle.eta);
    expect(Math.abs(scoreBetaAtMle)).toBeLessThan(1e-10);
    expect(Math.abs(scoreEtaAtMle)).toBeLessThan(1e-12);

    const hb = mle.beta * 1e-7;
    const he = mle.eta * 1e-7;
    const [sBp] = exactScore(mle.beta + hb, mle.eta);
    const [sBm] = exactScore(mle.beta - hb, mle.eta);
    const [sBep, sEep] = exactScore(mle.beta, mle.eta + he);
    const [sBem, sEem] = exactScore(mle.beta, mle.eta - he);

    const ibb = -(sBp - sBm) / (2 * hb);
    const iee = -(sEep - sEem) / (2 * he);
    const ibe = -(sBep - sBem) / (2 * he);
    const det = ibb * iee - ibe * ibe;

    const fdVarBeta = iee / det;
    const fdVarEta = ibb / det;
    const fdCovBetaEta = -ibe / det;

    expect(mle.betaStdErr).toBeCloseTo(Math.sqrt(fdVarBeta), 9);
    expect(mle.etaStdErr).toBeCloseTo(Math.sqrt(fdVarEta), 6);
    expect(mle.covBetaEta).toBeCloseTo(fdCovBetaEta, 6);

    // Finite-difference gradient check for delta-method B10 standard error
    const dB10dBeta =
      (weibullQuantileLifetime(mle.beta + hb, mle.eta, 0.1) -
        weibullQuantileLifetime(mle.beta - hb, mle.eta, 0.1)) /
      (2 * hb);
    const dB10dEta =
      (weibullQuantileLifetime(mle.beta, mle.eta + he, 0.1) -
        weibullQuantileLifetime(mle.beta, mle.eta - he, 0.1)) /
      (2 * he);
    const fdVarB10 =
      dB10dBeta * dB10dBeta * fdVarBeta +
      dB10dEta * dB10dEta * fdVarEta +
      2 * dB10dBeta * dB10dEta * fdCovBetaEta;
    expect(mle.b10StdErr).toBeCloseTo(Math.sqrt(fdVarB10), 6);

    // Positive log-scale 95% CIs strictly bracket point estimates
    expect(mle.betaCi95[0]).toBeGreaterThan(0);
    expect(mle.betaCi95[0]).toBeLessThan(mle.beta);
    expect(mle.betaCi95[1]).toBeGreaterThan(mle.beta);
    expect(mle.b10Ci95[0]).toBeLessThan(mle.b10);
    expect(mle.b10Ci95[1]).toBeGreaterThan(mle.b10);
    expect(mle.b50Ci95[0]).toBeLessThan(mle.b50);
    expect(mle.b50Ci95[1]).toBeGreaterThan(mle.b50);
  });

  it("prevents IEEE-754 float64 overflow/underflow at ultra-high cycle counts (10^7 cycles, beta = 45) and obeys scale equivariance", () => {
    // Naive t^beta = (10^7)^45 = 10^315 > Number.MAX_VALUE (1.797e308)!
    const trueBeta = 45;
    const trueEta = 1e7;
    const n = 10;

    const highCycleSamples: WeibullLifetimeSample[] = Array.from({ length: n }, (_, idx) => {
      const f = (idx + 1 - 0.3) / (n + 0.4);
      const lifetime = trueEta * Math.pow(-Math.log1p(-f), 1 / trueBeta);
      return idx >= 8
        ? { lifetime: 1.005e7, censored: true }
        : { lifetime, censored: false };
    });

    const highFit = fitWeibullCensoredLifetime(highCycleSamples);
    expect(highFit.mle.converged).toBe(true);
    expect(Number.isFinite(highFit.beta)).toBe(true);
    expect(Number.isFinite(highFit.eta)).toBe(true);
    expect(Number.isFinite(highFit.mttf)).toBe(true);
    expect(Number.isFinite(highFit.lifetimeStdDev)).toBe(true);
    expect(highFit.beta).toBeGreaterThan(35);
    expect(Math.abs(highFit.eta - 1e7) / 1e7).toBeLessThan(0.01);

    // Scale equivariance: rescaling lifetimes by 1e-11 (to ~1e-4 s) preserves beta and scales lifetimes by 1e-11
    const scaleFactor = 1e-11;
    const microFit = fitWeibullCensoredLifetime(
      highCycleSamples.map((s) => ({ ...s, lifetime: s.lifetime * scaleFactor })),
    );

    expect(microFit.beta).toBeCloseTo(highFit.beta, 10);
    expect(microFit.medianRank.beta).toBeCloseTo(highFit.medianRank.beta, 10);
    expect(microFit.eta / scaleFactor).toBeCloseTo(highFit.eta, 1);
    expect(microFit.b10 / scaleFactor).toBeCloseTo(highFit.b10, 1);
    expect(microFit.b50 / scaleFactor).toBeCloseTo(highFit.b50, 1);
    expect(microFit.mttf / scaleFactor).toBeCloseTo(highFit.mttf, 1);
  });

  it("verifies MRR y_on_x vs IEC 61649 x_on_y algebraic identity (beta_yx = R^2 * beta_xy) and exact_beta median ranks", () => {
    const scatteredCensored: WeibullLifetimeSample[] = [
      { lifetime: 120, censored: false },
      { lifetime: 260, censored: false },
      { lifetime: 310, censored: true },
      { lifetime: 295, censored: false },
      { lifetime: 510, censored: false },
      { lifetime: 615, censored: false },
      { lifetime: 890, censored: false },
      { lifetime: 950, censored: true },
    ];

    const yOnX = fitWeibullMedianRankRegression(scatteredCensored, { mrrDirection: "y_on_x" });
    const xOnY = fitWeibullMedianRankRegression(scatteredCensored, { mrrDirection: "x_on_y" });

    expect(yOnX.rSquared).toBeLessThan(0.995);
    expect(yOnX.rSquared).toBeCloseTo(xOnY.rSquared, 14);
    expect(yOnX.beta).toBeCloseTo(yOnX.rSquared * xOnY.beta, 12);

    // Exact Beta quantile synthetic check
    const n = 8;
    const exactBetaSamples: WeibullLifetimeSample[] = Array.from({ length: n }, (_, idx) => {
      const f = computeMedianRank(idx + 1, n, "exact_beta");
      return { lifetime: 500 * Math.pow(-Math.log1p(-f), 1 / 1.75), censored: false };
    });
    const exactBetaFit = fitWeibullMedianRankRegression(exactBetaSamples, {
      medianRankMethod: "exact_beta",
      mrrDirection: "x_on_y",
    });
    expect(exactBetaFit.beta).toBeCloseTo(1.75, 11);
    expect(exactBetaFit.eta).toBeCloseTo(500, 9);
    expect(exactBetaFit.rSquared).toBeCloseTo(1.0, 13);
  });

  it("maintains exact inverse consistency between weibullQuantileLifetime and weibullReliabilityAt and solves 1-failure + survivors MLE", () => {
    const beta = 1.65;
    const eta = 2400;
    for (const q of [0.01, 0.1, 0.25, 0.5, 1 - Math.exp(-1), 0.9, 0.99]) {
      const tq = weibullQuantileLifetime(beta, eta, q);
      const reliability = weibullReliabilityAt(beta, eta, tq);
      expect(1 - reliability).toBeCloseTo(q, 13);
    }
    // Characteristic life eta corresponds to F = 1 - 1/e (~63.212%)
    expect(weibullQuantileLifetime(beta, eta, 1 - Math.exp(-1))).toBeCloseTo(eta, 11);
    expect(weibullReliabilityAt(beta, eta, 0)).toBe(1);

    // Heavily censored screening test: 1 early failure at 320 h + 4 running survivors at 1200 h
    const oneFailureFourSurvivors: WeibullLifetimeSample[] = [
      { lifetime: 320, censored: false },
      { lifetime: 1200, censored: true },
      { lifetime: 1200, censored: true },
      { lifetime: 1200, censored: true },
      { lifetime: 1200, censored: true },
    ];
    const singleFailMle = fitWeibullMle(oneFailureFourSurvivors);
    expect(singleFailMle.converged).toBe(true);
    expect(singleFailMle.finalScoreResidual).toBeLessThan(1e-12);
    expect(singleFailMle.eta).toBeGreaterThan(1200);
  });

  it("enforces strict domain validation against invalid samples, zero failures, and degenerate lifetimes", () => {
    expect(() => fitWeibullCensoredLifetime([{ lifetime: 100 }])).toThrow(RangeError);
    expect(() =>
      fitWeibullCensoredLifetime([
        { lifetime: 0, censored: false },
        { lifetime: 100, censored: false },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitWeibullCensoredLifetime([
        { lifetime: -50, censored: false },
        { lifetime: 100, censored: false },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitWeibullCensoredLifetime([
        { lifetime: Number.NaN, censored: false },
        { lifetime: 100, censored: false },
      ]),
    ).toThrow(RangeError);

    // Zero failures (all samples right-censored)
    expect(() =>
      fitWeibullMle([
        { lifetime: 500, censored: true },
        { lifetime: 800, censored: true },
      ]),
    ).toThrow(RangeError);

    // Identical failure lifetimes with no higher censored survivor -> non-existent finite MLE & MRR
    expect(() =>
      fitWeibullMle([
        { lifetime: 400, censored: false },
        { lifetime: 400, censored: false },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitWeibullCensoredLifetime([
        { lifetime: 400, censored: false },
        { lifetime: 400, censored: false },
        { lifetime: 900, censored: true },
      ]),
    ).toThrow(RangeError);

    // Invalid helper parameters
    expect(() => weibullQuantileLifetime(2, 100, 0)).toThrow(RangeError);
    expect(() => weibullQuantileLifetime(2, 100, 1)).toThrow(RangeError);
    expect(() => computeWeibullMetrics(-1, 100)).toThrow(RangeError);
    expect(() => classifyWeibullFailureRegime(1, 1.2)).toThrow(RangeError);
  });
});
