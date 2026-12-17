import { describe, expect, it } from "vitest";
import {
  computeFiniteDifferenceGradient,
  normalCriticalTwoSided,
  propagateIsoGumUncertainty,
  regularizedIncompleteBeta,
  studentTCriticalTwoSided,
} from "./isoGumUncertaintyPropagator.js";

describe("isoGumUncertaintyPropagator scientific engine", () => {
  it("propagates mixed Gaussian, rectangular, and triangular uncertainties for standard solution preparation (C = m * P / V)", () => {
    const model = ([m, p, v]: ReadonlyArray<number>): number => (m * p) / v;
    const components = [
      {
        name: "weighing_mass",
        value: 100.0,
        unit: "mg",
        distribution: "gaussian" as const,
        standardUncertainty: 0.1,
        df: 9,
      },
      {
        name: "purity",
        value: 0.995,
        distribution: "rectangular" as const,
        halfWidth: 0.005, // u = 0.005 / sqrt(3), df = Infinity
      },
      {
        name: "flask_volume",
        value: 100.0,
        unit: "mL",
        distribution: "triangular" as const,
        halfWidth: 0.12, // u = 0.12 / sqrt(6), df = Infinity
      },
    ];

    const fdResult = propagateIsoGumUncertainty({
      components,
      model,
      monteCarlo: { trials: 40_000, seed: 42 },
    });

    const analyticalResult = propagateIsoGumUncertainty({
      components,
      model,
      analyticalGradient: ([m, p, v]) => [p / v, m / v, -(m * p) / (v * v)],
      monteCarlo: { enabled: false },
    });

    // Exact nominal concentration: 100.0 * 0.995 / 100.0 = 0.995 mg/mL
    expect(fdResult.measurandValue).toBeCloseTo(0.995, 12);

    // Exact sensitivities: c_m = 0.00995, c_P = 1.0, c_V = -0.00995
    expect(fdResult.budget[0].sensitivityCoefficient).toBeCloseTo(0.00995, 11);
    expect(fdResult.budget[1].sensitivityCoefficient).toBeCloseTo(1.0, 11);
    expect(fdResult.budget[2].sensitivityCoefficient).toBeCloseTo(-0.00995, 11);
    expect(fdResult.budget[0].sensitivitySource).toBe("finite_difference");
    expect(analyticalResult.budget[0].sensitivitySource).toBe("analytical");

    // Component variances
    const vMass = (0.00995 * 0.1) ** 2;
    const vPurity = (1.0 * (0.005 / Math.sqrt(3))) ** 2;
    const vVol = (-0.00995 * (0.12 / Math.sqrt(6))) ** 2;
    const expectedUcSq = vMass + vPurity + vVol;
    const expectedUc = Math.sqrt(expectedUcSq);
    const expectedDfEff = (expectedUcSq * expectedUcSq) / ((vMass * vMass) / 9);

    expect(fdResult.uc).toBeCloseTo(expectedUc, 11);
    expect(fdResult.uc).toBeCloseTo(analyticalResult.uc, 11);
    expect(fdResult.dfEff).toBeCloseTo(expectedDfEff, 6);
    expect(fdResult.U95).toBeCloseTo(
      studentTCriticalTwoSided(expectedDfEff, 0.95) * expectedUc,
      11,
    );

    // Variance contribution budget sums to 100% and identifies purity as dominant
    const pctSum = fdResult.budget.reduce(
      (acc, row) => acc + row.percentVarianceContribution,
      0,
    );
    expect(pctSum).toBeCloseTo(100.0, 10);
    expect(fdResult.budget[1].percentVarianceContribution).toBeCloseTo(
      (vPurity / expectedUcSq) * 100,
      8,
    );
    expect(fdResult.dominantContributor).toBe("purity");
    expect(fdResult.monteCarlo?.standardUncertainty).toBeCloseTo(expectedUc, 4);
  });

  it("evaluates exact two-sided Student-t quantiles and Welch-Satterthwaite effective degrees of freedom", () => {
    expect(regularizedIncompleteBeta(0.36, 1.0, 0.5)).toBeCloseTo(0.2, 14);
    expect(normalCriticalTwoSided(0.95)).toBeCloseTo(1.959963984540054, 12);
    expect(normalCriticalTwoSided(0.99)).toBeCloseTo(2.5758293035489004, 12);

    // Canonical NIST two-sided 95% Student-t critical values (df=1: cot(pi/40))
    expect(studentTCriticalTwoSided(1, 0.95)).toBeCloseTo(12.706204736174696, 11);
    expect(studentTCriticalTwoSided(2, 0.95)).toBeCloseTo(
      Math.sqrt(722 / 39),
      11,
    );
    expect(studentTCriticalTwoSided(4, 0.95)).toBeCloseTo(2.7764451051977987, 11);
    expect(studentTCriticalTwoSided(10, 0.95)).toBeCloseTo(2.2281388519862757, 11);
    expect(studentTCriticalTwoSided(60, 0.95)).toBeCloseTo(2.000297822014254, 11);
    expect(studentTCriticalTwoSided(Infinity, 0.95)).toBeCloseTo(
      1.959963984540054,
      12,
    );

    // Two equal-variance Gaussian inputs with df = 4 each -> Welch-Satterthwaite df_eff = 8 exactly
    const equalPair = propagateIsoGumUncertainty({
      components: [
        { name: "x1", value: 10, standardUncertainty: 1.0, df: 4 },
        { name: "x2", value: 20, standardUncertainty: 1.0, df: 4 },
      ],
      model: ([x1, x2]) => x1 + x2,
      monteCarlo: { enabled: false },
    });

    expect(equalPair.uc).toBeCloseTo(Math.SQRT2, 12);
    expect(equalPair.dfEff).toBeCloseTo(8.0, 10);
    expect(equalPair.k95).toBeCloseTo(2.306004135204166, 11);
    expect(equalPair.U95).toBeCloseTo(Math.SQRT2 * 2.306004135204166, 11);

    // Non-integer df_eff truncation option check (df_eff = 2.6896 / (1/3 + 0.4096/5) = 6.47701 -> floor 6)
    const truncated = propagateIsoGumUncertainty({
      components: [
        { name: "a", value: 1, standardUncertainty: 1.0, df: 3 },
        { name: "b", value: 1, standardUncertainty: 0.8, df: 5 },
      ],
      sensitivityCoefficients: [1, 1],
      truncateDfEffForCoverageFactor: true,
      monteCarlo: { enabled: false },
    });
    expect(truncated.dfEff).toBeCloseTo(2.6896 / (1 / 3 + 0.4096 / 5), 8);
    expect(truncated.dfEffTruncated).toBe(6);
    expect(truncated.k95).toBeCloseTo(studentTCriticalTwoSided(6, 0.95), 11);
  });

  it("handles positive, negative, and singular r = +1 correlations in ratiometric measurements y = x1 / x2", () => {
    const baseComponents = [
      { name: "analyte_signal", value: 10.0, standardUncertainty: 0.2 },
      { name: "internal_std_signal", value: 10.0, standardUncertainty: 0.2 },
    ];
    const ratioModel = ([x1, x2]: ReadonlyArray<number>): number => x1 / x2;

    // 1. Uncorrelated: c1 = 0.1, c2 = -0.1 -> u_c = sqrt(0.02^2 + 0.02^2) = 0.02 * sqrt(2)
    const uncorr = propagateIsoGumUncertainty({
      components: baseComponents,
      model: ratioModel,
      monteCarlo: { enabled: false },
    });
    expect(uncorr.uc).toBeCloseTo(0.02 * Math.SQRT2, 11);
    expect(uncorr.isCorrelated).toBe(false);

    // 2. Perfectly correlated r_12 = +1.0 (rank-deficient PSD matrix): shared drift cancels to 0
    const cancelled = propagateIsoGumUncertainty({
      components: baseComponents,
      model: ratioModel,
      correlationMatrix: [
        [1.0, 1.0],
        [1.0, 1.0],
      ],
      monteCarlo: { trials: 10_000, seed: 11 },
    });
    expect(cancelled.isCorrelated).toBe(true);
    expect(cancelled.uc).toBeCloseTo(0.0, 11);
    expect(cancelled.U95).toBeCloseTo(0.0, 11);

    // 3. Negatively correlated r_12 = -0.5: u_c^2 = 0.0004 + 0.0004 + 2*(0.02)*(-0.02)*(-0.5) = 0.0012
    const negCorr = propagateIsoGumUncertainty({
      components: baseComponents,
      model: ratioModel,
      correlationMatrix: [
        [1.0, -0.5],
        [-0.5, 1.0],
      ],
      monteCarlo: { trials: 50_000, seed: 123 },
    });
    expect(negCorr.combinedVariance).toBeCloseTo(0.0012, 11);
    expect(negCorr.covarianceTerm).toBeCloseTo(0.0004, 11);
    expect(negCorr.uc).toBeCloseTo(Math.sqrt(0.0012), 11);
    const totalPct =
      negCorr.budget[0].percentVarianceContribution +
      negCorr.budget[1].percentVarianceContribution;
    expect(totalPct).toBeCloseTo(100.0, 10);
    expect(negCorr.monteCarlo!.standardUncertainty).toBeCloseTo(
      Math.sqrt(0.0012),
      3,
    );
  });

  it("captures JCGM 101 rectangular dominance over-coverage and flags GUM validation failure", () => {
    // Dominant rectangular input [-1, +1] plus negligible Gaussian noise (u = 0.001)
    const result = propagateIsoGumUncertainty({
      components: [
        {
          name: "digital_readout",
          value: 0.0,
          distribution: "rectangular",
          halfWidth: 1.0,
        },
        {
          name: "electronic_noise",
          value: 0.0,
          distribution: "gaussian",
          standardUncertainty: 0.001,
        },
      ],
      model: ([x1, x2]) => x1 + x2,
      monteCarlo: { trials: 80_000, seed: 101 },
    });

    // Analytical GUM assumes normal k_95 = 1.96 -> U_95 = 1.96 / sqrt(3) ≈ 1.1316 (> 1.0 hard bound!)
    expect(result.uc).toBeCloseTo(Math.sqrt(1 / 3 + 1e-6), 8);
    expect(result.U95).toBeCloseTo(1.959963984540054 * result.uc, 8);
    expect(result.U95).toBeGreaterThan(1.13);

    // Monte Carlo recovers the true uniform 95% half-width ≈ 0.95 and kurtosis ≈ -1.2
    const mc = result.monteCarlo!;
    expect(mc.equalTailedHalfWidth).toBeGreaterThan(0.94);
    expect(mc.equalTailedHalfWidth).toBeLessThan(0.96);
    expect(mc.excessKurtosis).toBeGreaterThan(-1.25);
    expect(mc.excessKurtosis).toBeLessThan(-1.15);
    expect(mc.isGumValidatedByMonteCarlo).toBe(false);
  });

  it("matches theoretical triangular variance and 95% quantile for both direct triangular and sum of two rectangular inputs", () => {
    // Exact 95% half-width of symmetric triangular distribution on [-2, 2]: 2 * (1 - sqrt(0.05))
    const exactTriangular95 = 2.0 * (1.0 - Math.sqrt(0.05));
    const exactUc = Math.sqrt(2.0 / 3.0);

    const directTri = propagateIsoGumUncertainty({
      components: [
        {
          name: "triangular_flask",
          value: 50.0,
          distribution: "triangular",
          halfWidth: 2.0,
        },
      ],
      model: ([x]) => x,
      monteCarlo: { trials: 80_000, seed: 2026 },
    });

    const sumTwoRect = propagateIsoGumUncertainty({
      components: [
        { name: "r1", value: 25.0, distribution: "rectangular", halfWidth: 1.0 },
        { name: "r2", value: 25.0, distribution: "rectangular", halfWidth: 1.0 },
      ],
      model: ([r1, r2]) => r1 + r2,
      monteCarlo: { trials: 80_000, seed: 2026 },
    });

    expect(directTri.uc).toBeCloseTo(exactUc, 12);
    expect(sumTwoRect.uc).toBeCloseTo(exactUc, 12);
    expect(Math.abs(directTri.monteCarlo!.equalTailedHalfWidth - exactTriangular95)).toBeLessThan(
      0.015,
    );
    expect(Math.abs(sumTwoRect.monteCarlo!.equalTailedHalfWidth - exactTriangular95)).toBeLessThan(
      0.015,
    );
  });

  it("propagates nonlinear Arrhenius rate constant k = A * exp(-Ea / (R * T)) with skewness, nonlinearity bias, and shortest interval", () => {
    const R = 8.314462618;
    const Ea = 75_000; // J/mol
    const arrhenius = ([A, T]: ReadonlyArray<number>): number =>
      A * Math.exp(-Ea / (R * T));

    const nominalA = 1.0e11;
    const nominalT = 300.0;
    const uT = 4.0;
    const k0 = arrhenius([nominalA, nominalT]);

    const result = propagateIsoGumUncertainty({
      components: [
        { name: "pre_exponential_A", value: nominalA, standardUncertainty: 1.0e9 },
        { name: "temperature_K", value: nominalT, standardUncertainty: uT },
      ],
      model: arrhenius,
      monteCarlo: { trials: 60_000, seed: 77 },
    });

    // Exact partial derivatives: dk/dA = exp(-Ea/(R*T)), dk/dT = k * Ea / (R * T^2)
    const exactDkDa = Math.exp(-Ea / (R * nominalT));
    const exactDkDt = (k0 * Ea) / (R * nominalT * nominalT);
    expect(
      Math.abs(result.budget[0].sensitivityCoefficient - exactDkDa) / exactDkDa,
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(result.budget[1].sensitivityCoefficient - exactDkDt) / exactDkDt,
    ).toBeLessThan(1e-10);

    // 2nd-order Taylor bias: 0.5 * d2k/dT2 * u_T^2 > 0
    const alphaT = Ea / (R * nominalT);
    const d2kDt2 = (k0 * alphaT * (alphaT - 2.0)) / (nominalT * nominalT);
    const expectedSecondOrderBias = 0.5 * d2kDt2 * uT * uT;

    const mc = result.monteCarlo!;
    expect(mc.skewness).toBeGreaterThan(0.8);
    expect(mc.nonlinearityBias).toBeGreaterThan(0);
    expect(
      Math.abs(mc.nonlinearityBias - expectedSecondOrderBias) /
        expectedSecondOrderBias,
    ).toBeLessThan(0.15);
    // Asymmetric log-normal-like tail makes shortest 95% interval narrower than equal-tailed
    expect(mc.shortestHalfWidth).toBeLessThan(mc.equalTailedHalfWidth);
    expect(mc.isGumValidatedByMonteCarlo).toBe(false);
  });

  it("guarantees bit-for-bit deterministic Monte Carlo reproducibility for identical seeds", () => {
    const spec = {
      components: [
        { name: "x1", value: 12.5, distribution: "gaussian" as const, standardUncertainty: 0.3 },
        { name: "x2", value: 4.0, distribution: "triangular" as const, halfWidth: 0.2 },
      ],
      model: ([x1, x2]: ReadonlyArray<number>) => x1 * x1 / x2,
      monteCarlo: { trials: 15_000, seed: 20261217 },
    };

    const runA = propagateIsoGumUncertainty(spec);
    const runB = propagateIsoGumUncertainty(spec);
    const runDifferentSeed = propagateIsoGumUncertainty({
      ...spec,
      monteCarlo: { trials: 15_000, seed: 99 },
    });

    expect(runA.monteCarlo).toEqual(runB.monteCarlo);
    expect(runA.monteCarlo!.mean).not.toBe(runDifferentSeed.monteCarlo!.mean);
    expect(runA.monteCarlo!.standardUncertainty).toBeCloseTo(
      runDifferentSeed.monteCarlo!.standardUncertainty,
      1,
    );
  });

  it("supports scale-invariant nanomolar/zero-origin finite differences, explicit sensitivity mode, and U-shaped distributions", () => {
    // Scale-invariant derivative at x1 = 1e-9 M (must not cross <= 0 in ln(x1)) and x2 = 0
    const grad = computeFiniteDifferenceGradient(
      ([c, phase]) => Math.log(c) + Math.sin(phase),
      [1e-9, 0.0],
      { standardUncertainties: [1e-11, 0.005] },
    );
    expect(Math.abs(grad[0] - 1e9) / 1e9).toBeLessThan(1e-10);
    expect(grad[1]).toBeCloseTo(1.0, 10);

    // Explicit sensitivity mode (no model callback) with certificate expandedUncertainty and u_shaped thermostat
    const linearBudget = propagateIsoGumUncertainty({
      measurandValue: 25.0,
      sensitivityCoefficients: [1.0, 2.0],
      components: [
        {
          name: "reference_cert",
          value: 10.0,
          distribution: "gaussian",
          expandedUncertainty: 0.4,
          coverageFactor: 2.0, // u = 0.2
        },
        {
          name: "thermostat_cycle",
          value: 7.5,
          distribution: "u_shaped",
          halfWidth: 0.5, // u = 0.5 / sqrt(2)
        },
      ],
      monteCarlo: { trials: 30_000, seed: 55 },
    });

    // u_c^2 = (1 * 0.2)^2 + (2 * 0.5 / sqrt(2))^2 = 0.04 + 0.5 = 0.54
    expect(linearBudget.combinedVariance).toBeCloseTo(0.54, 12);
    expect(linearBudget.uc).toBeCloseTo(Math.sqrt(0.54), 12);
    expect(linearBudget.monteCarlo!.standardUncertainty).toBeCloseTo(
      Math.sqrt(0.54),
      2,
    );
  });

  it("rejects invalid component specs and non-positive-semi-definite correlation matrices", () => {
    expect(() =>
      propagateIsoGumUncertainty({ components: [], model: () => 0 }),
    ).toThrow(/At least one/);

    expect(() =>
      propagateIsoGumUncertainty({
        components: [{ name: "bad_u", value: 1, standardUncertainty: -0.1 }],
        model: ([x]) => x,
      }),
    ).toThrow(/standardUncertainty/);

    expect(() =>
      propagateIsoGumUncertainty({
        components: [{ name: "bad_df", value: 1, standardUncertainty: 0.1, df: 0 }],
        model: ([x]) => x,
      }),
    ).toThrow(/df/);

    expect(() =>
      propagateIsoGumUncertainty({
        components: [
          {
            name: "contradictory_rect",
            value: 1,
            distribution: "rectangular",
            halfWidth: 1.0,
            standardUncertainty: 0.9,
          },
        ],
        model: ([x]) => x,
      }),
    ).toThrow(/inconsistent/);

    // Symmetric with unit diagonal and entries in [-1, 1], yet non-PSD (min eigenvalue = -0.8 < 0)
    expect(() =>
      propagateIsoGumUncertainty({
        components: [
          { name: "x1", value: 1, standardUncertainty: 0.1 },
          { name: "x2", value: 1, standardUncertainty: 0.1 },
          { name: "x3", value: 1, standardUncertainty: 0.1 },
        ],
        sensitivityCoefficients: [1, 1, 1],
        correlationMatrix: [
          [1.0, 0.9, -0.9],
          [0.9, 1.0, 0.9],
          [-0.9, 0.9, 1.0],
        ],
      }),
    ).toThrow(/positive semi-definite/);
  });
});
