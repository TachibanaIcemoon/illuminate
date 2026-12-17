import { describe, expect, it } from "vitest";
import {
  BOLTZMANN_CONSTANT_KB_J_PER_K,
  celsiusToKelvin,
  DEFAULT_REF_TEMPERATURE_K,
  evaluateKineticIsotopeEffect,
  fitArrheniusEquation,
  fitEyringEquation,
  GAS_CONSTANT_R_J_PER_MOL_K,
  kelvinToCelsius,
  PLANCK_CONSTANT_H_J_S,
  predictArrheniusRateConstant,
  predictEyringRateConstant,
  studentTCritical95TwoTailed,
} from "./kineticsThermodynamics.js";

describe("kineticsThermodynamics physical-chemistry engine", () => {
  it("converts Celsius <-> Kelvin accurately and rejects unphysical temperatures <= 0 K", () => {
    expect(celsiusToKelvin(25)).toBeCloseTo(298.15, 10);
    expect(celsiusToKelvin(0)).toBeCloseTo(273.15, 10);
    expect(celsiusToKelvin(-78)).toBeCloseTo(195.15, 10);
    expect(kelvinToCelsius(373.15)).toBeCloseTo(100.0, 10);

    expect(() => celsiusToKelvin(-273.15)).toThrow(RangeError);
    expect(() => celsiusToKelvin(-300)).toThrow(RangeError);
    expect(() => celsiusToKelvin(Number.NaN)).toThrow(RangeError);
    expect(() => kelvinToCelsius(0)).toThrow(RangeError);
    expect(() => kelvinToCelsius(-10)).toThrow(RangeError);
  });

  it("recovers exact textbook Arrhenius Ea, lnA, preExponentialA, R²=1, and 1000/T vs ln(k) points", () => {
    const trueEaKJPerMol = 64.5;
    const truePreExponentialA = 2.5e9;
    const trueLnA = Math.log(truePreExponentialA);
    const temperaturesC = [25, 35, 45, 55, 65, 75];

    const points = temperaturesC.map((tC) => {
      const temperatureK = celsiusToKelvin(tC);
      const rateConstant = predictArrheniusRateConstant(
        { lnA: trueLnA, activationEnergyKJPerMol: trueEaKJPerMol },
        temperatureK,
      );
      return { temperatureK, rateConstant };
    });

    const fit = fitArrheniusEquation(points);

    expect(fit.isWeighted).toBe(false);
    expect(fit.degreesOfFreedom).toBe(4);
    expect(fit.activationEnergyKJPerMol).toBeCloseTo(trueEaKJPerMol, 10);
    expect(fit.activationEnergyJPerMol).toBeCloseTo(trueEaKJPerMol * 1000, 7);
    expect(fit.lnA).toBeCloseTo(trueLnA, 10);
    expect(fit.preExponentialA).toBeCloseTo(truePreExponentialA, 1);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseLnK).toBeCloseTo(0.0, 12);
    expect(fit.activationEnergyStdErrKJPerMol).toBeCloseTo(0.0, 10);
    expect(fit.eaCi95).toBeDefined();
    expect(fit.eaCi95Low).toBeCloseTo(trueEaKJPerMol, 9);
    expect(fit.eaCi95High).toBeCloseTo(trueEaKJPerMol, 9);

    expect(fit.predictedPoints).toHaveLength(6);
    expect(fit.predictedPoints[0]!.invTemperature1000PerK).toBeCloseTo(1000 / 298.15, 10);
    expect(fit.predictedPoints[0]!.predictedLnK).toBeCloseTo(
      fit.predictedPoints[0]!.observedLnK,
      11,
    );
    expect(fit.predictedPoints[5]!.predictedRateConstant).toBeCloseTo(
      points[5]!.rateConstant,
      10,
    );
  });

  it("supports direct temperatureC input points identically to celsiusToKelvin(T_C)", () => {
    const celsiusPoints = [
      { temperatureC: 60, rateConstant: 1.12e-4 },
      { temperatureC: 80, rateConstant: 5.41e-4 },
      { temperatureC: 100, rateConstant: 2.18e-3 },
      { temperatureC: 120, rateConstant: 7.65e-3 },
    ];
    const kelvinPoints = celsiusPoints.map((p) => ({
      temperatureK: celsiusToKelvin(p.temperatureC),
      rateConstant: p.rateConstant,
    }));

    const fitC = fitArrheniusEquation(celsiusPoints);
    const fitK = fitArrheniusEquation(kelvinPoints);

    expect(fitC.activationEnergyKJPerMol).toBeCloseTo(fitK.activationEnergyKJPerMol, 12);
    expect(fitC.lnA).toBeCloseTo(fitK.lnA, 12);
    expect(fitC.eaCi95Low!).toBeCloseTo(fitK.eaCi95Low!, 12);
    expect(fitC.eaCi95High!).toBeCloseTo(fitK.eaCi95High!, 12);
  });

  it("applies WLS weights w_i = (k_i / sigma_k,i)^2 to suppress high-uncertainty kinetic outliers and propagate sigmaK", () => {
    const trueEaKJ = 72.0;
    const trueLnA = 22.0;
    const tempsK = [300, 315, 330, 345, 360];

    // First point at 300 K is a slow run perturbed by +45% with known 45% experimental uncertainty;
    // remaining 4 points are clean triplicate runs with 1.5% uncertainty.
    const points = tempsK.map((temperatureK, index) => {
      const exactK = Math.exp(
        trueLnA - (trueEaKJ * 1000) / (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK),
      );
      if (index === 0) {
        const perturbedK = exactK * 1.45;
        return { temperatureK, rateConstant: perturbedK, sigmaK: 0.45 * perturbedK };
      }
      return { temperatureK, rateConstant: exactK, sigmaK: 0.015 * exactK };
    });

    const wlsFit = fitArrheniusEquation(points);
    const olsFit = fitArrheniusEquation(
      points.map(({ temperatureK, rateConstant }) => ({ temperatureK, rateConstant })),
    );

    expect(wlsFit.isWeighted).toBe(true);
    expect(olsFit.isWeighted).toBe(false);

    // Check exact weight formula w_i = (k_i / sigma_{k,i})^2
    expect(wlsFit.predictedPoints[0]!.weight).toBeCloseTo(1 / (0.45 * 0.45), 8);
    expect(wlsFit.predictedPoints[1]!.weight).toBeCloseTo(1 / (0.015 * 0.015), 6);

    const wlsError = Math.abs(wlsFit.activationEnergyKJPerMol - trueEaKJ);
    const olsError = Math.abs(olsFit.activationEnergyKJPerMol - trueEaKJ);
    expect(wlsError).toBeLessThan(0.15);
    expect(olsError).toBeGreaterThan(2.5);
    expect(wlsError).toBeLessThan(olsError / 15);

    // Doubling all sigmaK values doubles the propagated measurement uncertainty
    const doubledSigmaFit = fitArrheniusEquation(
      points.map((p) => ({ ...p, sigmaK: p.sigmaK * 2 })),
    );
    expect(doubledSigmaFit.propagatedActivationEnergyStdErrKJPerMol!).toBeCloseTo(
      2 * wlsFit.propagatedActivationEnergyStdErrKJPerMol!,
      10,
    );
  });

  it("computes exact two-tailed 95% Student-t critical quantiles matching NIST reference tables", () => {
    expect(studentTCritical95TwoTailed(0)).toBeUndefined();
    expect(studentTCritical95TwoTailed(-2)).toBeUndefined();

    // Exact analytical and NIST-tabulated t_{0.975, df} benchmarks
    expect(studentTCritical95TwoTailed(1)!).toBeCloseTo(12.706204736175, 10);
    expect(studentTCritical95TwoTailed(2)!).toBeCloseTo(Math.sqrt(722 / 39), 11);
    expect(studentTCritical95TwoTailed(3)!).toBeCloseTo(3.182446305284, 10);
    expect(studentTCritical95TwoTailed(4)!).toBeCloseTo(2.776445105198, 10);
    expect(studentTCritical95TwoTailed(10)!).toBeCloseTo(2.228138851986, 10);
    expect(studentTCritical95TwoTailed(30)!).toBeCloseTo(2.042272456301, 10);
    expect(studentTCritical95TwoTailed(120)!).toBeCloseTo(1.979930405082, 9);
    expect(studentTCritical95TwoTailed(100_000)!).toBeCloseTo(1.959987704, 6);
  });

  it("matches hand-calculated OLS standard error and 95% Student-t CI on scattered Arrhenius data", () => {
    const points = [
      { temperatureK: 298.15, rateConstant: 1.04e-3 },
      { temperatureK: 308.15, rateConstant: 2.35e-3 },
      { temperatureK: 318.15, rateConstant: 5.55e-3 },
      { temperatureK: 328.15, rateConstant: 1.16e-2 },
      { temperatureK: 338.15, rateConstant: 2.52e-2 },
    ];

    const fit = fitArrheniusEquation(points);

    // Independent manual OLS derivation in (x = 1/T, y = ln k)
    const n = points.length;
    const xs = points.map((p) => 1 / p.temperatureK);
    const ys = points.map((p) => Math.log(p.rateConstant));
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;
    const sxx = xs.reduce((acc, x) => acc + (x - meanX) ** 2, 0);
    const sxy = xs.reduce((acc, x, i) => acc + (x - meanX) * (ys[i]! - meanY), 0);
    const slope = sxy / sxx;
    const intercept = meanY - slope * meanX;
    const rss = xs.reduce((acc, x, i) => acc + (ys[i]! - (intercept + slope * x)) ** 2, 0);
    const slopeSe = Math.sqrt(rss / (n - 2) / sxx);
    const expectedEa = (-slope * GAS_CONSTANT_R_J_PER_MOL_K) / 1000;
    const expectedEaSe = (slopeSe * GAS_CONSTANT_R_J_PER_MOL_K) / 1000;
    const tCrit3 = 3.182446305284263;

    expect(fit.degreesOfFreedom).toBe(3);
    expect(fit.activationEnergyKJPerMol).toBeCloseTo(expectedEa, 11);
    expect(fit.activationEnergyStdErrKJPerMol!).toBeCloseTo(expectedEaSe, 11);
    expect(fit.eaCi95Low!).toBeCloseTo(expectedEa - tCrit3 * expectedEaSe, 10);
    expect(fit.eaCi95High!).toBeCloseTo(expectedEa + tCrit3 * expectedEaSe, 10);
    expect(fit.eaCi95).toEqual([fit.eaCi95Low, fit.eaCi95High]);
  });

  it("returns undefined 95% confidence intervals when degrees of freedom df = 0 (2-point fit)", () => {
    const t1 = 300;
    const t2 = 350;
    const k1 = 1.5e-3;
    const k2 = 2.4e-2;

    const arrhenius2Pt = fitArrheniusEquation([
      { temperatureK: t1, rateConstant: k1 },
      { temperatureK: t2, rateConstant: k2 },
    ]);
    const analyticalEaKJ =
      (GAS_CONSTANT_R_J_PER_MOL_K * Math.log(k2 / k1)) / (1 / t1 - 1 / t2) / 1000;

    expect(arrhenius2Pt.degreesOfFreedom).toBe(0);
    expect(arrhenius2Pt.activationEnergyKJPerMol).toBeCloseTo(analyticalEaKJ, 10);
    expect(arrhenius2Pt.activationEnergyStdErrKJPerMol).toBeUndefined();
    expect(arrhenius2Pt.eaCi95).toBeUndefined();
    expect(arrhenius2Pt.eaCi95Low).toBeUndefined();
    expect(arrhenius2Pt.eaCi95High).toBeUndefined();
    expect(arrhenius2Pt.tCritical95).toBeUndefined();

    const eyring2Pt = fitEyringEquation([
      { temperatureK: t1, rateConstant: k1 },
      { temperatureK: t2, rateConstant: k2 },
    ]);
    expect(eyring2Pt.degreesOfFreedom).toBe(0);
    expect(eyring2Pt.deltaHDaggerCi95KJPerMol).toBeUndefined();
    expect(eyring2Pt.deltaSDaggerCi95JPerMolK).toBeUndefined();
    expect(eyring2Pt.deltaGDaggerCi95KJPerMolAtRefT).toBeUndefined();
  });

  it("recovers exact Eyring ΔH‡, ΔS‡, and ΔG‡(298.15 K) from Transition-State Theory kinetics", () => {
    const trueDeltaHKJ = 58.2;
    const trueDeltaSJ = -42.5;
    const tempsK = [288.15, 298.15, 308.15, 318.15, 328.15];

    const points = tempsK.map((temperatureK) => ({
      temperatureK,
      rateConstant: predictEyringRateConstant(
        { deltaHDaggerKJPerMol: trueDeltaHKJ, deltaSDaggerJPerMolK: trueDeltaSJ, kappa: 1 },
        temperatureK,
      ),
    }));

    const fit = fitEyringEquation(points);
    const expectedDeltaG298 = trueDeltaHKJ - (DEFAULT_REF_TEMPERATURE_K * trueDeltaSJ) / 1000;

    expect(fit.deltaHDaggerKJPerMol).toBeCloseTo(trueDeltaHKJ, 10);
    expect(fit.deltaHaggerKJPerMol).toBeCloseTo(trueDeltaHKJ, 10);
    expect(fit.deltaSDaggerJPerMolK).toBeCloseTo(trueDeltaSJ, 9);
    expect(fit.refTemperatureK).toBe(298.15);
    expect(fit.deltaGDaggerKJPerMolAtRefT).toBeCloseTo(expectedDeltaG298, 10);
    expect(fit.deltaGDaggerKJPerMolAtRefT).toBeCloseTo(70.871375, 6);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseLnKOverT).toBeCloseTo(0.0, 12);
  });

  it("accounts for non-unity Eyring transmission coefficient κ and custom refTemperatureK", () => {
    const trueDeltaHKJ = 49.0;
    const trueDeltaSJ = -65.0;
    const kappa = 0.25;
    const customRefT = 353.15; // 80 °C

    const points = [323.15, 338.15, 353.15, 368.15, 383.15].map((temperatureK) => ({
      temperatureK,
      rateConstant: predictEyringRateConstant(
        { deltaHDaggerKJPerMol: trueDeltaHKJ, deltaSDaggerJPerMolK: trueDeltaSJ, kappa },
        temperatureK,
      ),
    }));

    const fitWithKappa = fitEyringEquation(points, {
      transmissionCoefficientKappa: kappa,
      refTemperatureK: customRefT,
    });
    const fitAssumingUnitKappa = fitEyringEquation(points, {
      transmissionCoefficientKappa: 1,
      refTemperatureK: customRefT,
    });

    expect(fitWithKappa.transmissionCoefficientKappa).toBe(0.25);
    expect(fitWithKappa.deltaHDaggerKJPerMol).toBeCloseTo(trueDeltaHKJ, 10);
    expect(fitWithKappa.deltaSDaggerJPerMolK).toBeCloseTo(trueDeltaSJ, 9);
    expect(fitWithKappa.deltaGDaggerKJPerMolAtRefT).toBeCloseTo(
      trueDeltaHKJ - (customRefT * trueDeltaSJ) / 1000,
      10,
    );

    // Ignoring κ < 1 absorbs R * ln(κ) into apparent ΔS‡ while leaving ΔH‡ unchanged
    expect(fitAssumingUnitKappa.deltaHDaggerKJPerMol).toBeCloseTo(trueDeltaHKJ, 10);
    expect(fitAssumingUnitKappa.deltaSDaggerJPerMolK).toBeCloseTo(
      trueDeltaSJ + GAS_CONSTANT_R_J_PER_MOL_K * Math.log(kappa),
      9,
    );
  });

  it("propagates negative slope-intercept covariance into tighter Eyring ΔG‡(T_ref) confidence intervals", () => {
    // Experimental points centered right around 298.15 K with realistic scatter
    const points = [
      { temperatureK: 283.15, rateConstant: 2.15e-4 },
      { temperatureK: 293.15, rateConstant: 5.95e-4 },
      { temperatureK: 298.15, rateConstant: 9.15e-4 },
      { temperatureK: 303.15, rateConstant: 1.54e-3 },
      { temperatureK: 313.15, rateConstant: 3.88e-3 },
    ];

    const fit = fitEyringEquation(points, { refTemperatureK: 298.15 });

    const seH = fit.deltaHDaggerStdErrKJPerMol!;
    const seSKJPerK = fit.deltaSDaggerStdErrJPerMolK! / 1000;
    const naiveUncorrelatedSeG = Math.hypot(seH, 298.15 * seSKJPerK);

    expect(seH).toBeGreaterThan(0.5);
    expect(fit.deltaGDaggerStdErrKJPerMolAtRefT!).toBeGreaterThan(0);
    // Because 1/T_ref ≈ mean(1/T), covariance cancels the 1/T -> 0 lever-arm extrapolation error!
    expect(fit.deltaGDaggerStdErrKJPerMolAtRefT!).toBeLessThan(naiveUncorrelatedSeG / 10);

    // Verify exact thermodynamic rate-to-barrier relation at T_ref near centroid
    const kAt298FromFit = predictEyringRateConstant(
      {
        deltaHDaggerKJPerMol: fit.deltaHDaggerKJPerMol,
        deltaSDaggerJPerMolK: fit.deltaSDaggerJPerMolK,
      },
      298.15,
    );
    const directDeltaG298 =
      -(GAS_CONSTANT_R_J_PER_MOL_K * 298.15) /
      1000 *
      Math.log((kAt298FromFit * PLANCK_CONSTANT_H_J_S) / (BOLTZMANN_CONSTANT_KB_J_PER_K * 298.15));
    expect(fit.deltaGDaggerKJPerMolAtRefT).toBeCloseTo(directDeltaG298, 10);
  });

  it("satisfies the thermodynamic identity Ea ≈ ΔH‡ + R * T_mean across Arrhenius and Eyring fits", () => {
    const trueDeltaHKJ = 62.0;
    const trueDeltaSJ = -25.0;
    const tempsK = [295, 305, 315, 325, 335];

    const points = tempsK.map((temperatureK) => ({
      temperatureK,
      rateConstant: predictEyringRateConstant(
        { deltaHDaggerKJPerMol: trueDeltaHKJ, deltaSDaggerJPerMolK: trueDeltaSJ },
        temperatureK,
      ),
    }));

    const arrhenius = fitArrheniusEquation(points);
    const eyring = fitEyringEquation(points);

    const harmonicMeanT = tempsK.length / tempsK.reduce((acc, t) => acc + 1 / t, 0);
    const expectedEaMinusDeltaH = (GAS_CONSTANT_R_J_PER_MOL_K * harmonicMeanT) / 1000;

    expect(arrhenius.activationEnergyKJPerMol - eyring.deltaHDaggerKJPerMol).toBeCloseTo(
      expectedEaMinusDeltaH,
      2,
    );
  });

  it("evaluates primary classical KIE, Gaussian error propagation, and ΔΔG‡ in kJ/mol", () => {
    const result = evaluateKineticIsotopeEffect({
      kH: 4.8,
      kD: 1.0,
      sigmaKH: 0.12,
      sigmaKD: 0.04,
      temperatureK: 298.15,
    });

    const expectedKie = 4.8;
    const expectedRelSigma = Math.hypot(0.12 / 4.8, 0.04 / 1.0);
    const expectedKieSigma = expectedKie * expectedRelSigma;
    const expectedDeltaDeltaG = ((GAS_CONSTANT_R_J_PER_MOL_K * 298.15) / 1000) * Math.log(4.8);

    expect(result.kie).toBeCloseTo(expectedKie, 12);
    expect(result.kieSigma!).toBeCloseTo(expectedKieSigma, 12);
    expect(result.deltaDeltaGDaggerKJPerMol).toBeCloseTo(expectedDeltaDeltaG, 10);
    expect(result.deltaDeltaGDaggerSigmaKJPerMol!).toBeCloseTo(
      ((GAS_CONSTANT_R_J_PER_MOL_K * 298.15) / 1000) * expectedRelSigma,
      10,
    );
    expect(result.regime).toBe("primary_classical_kie");
    expect(result.classification).toBe("primary_classical_kie");
  });

  it("classifies kH/kD > 7.5 at ~298 K as quantum_tunneling_suspected and 7.5 as primary_classical_kie", () => {
    const atBoundary = evaluateKineticIsotopeEffect({
      kH: 7.5,
      kD: 1.0,
      temperatureK: 298.15,
    });
    expect(atBoundary.regime).toBe("primary_classical_kie");
    expect(atBoundary.semiclassicalPrimaryUpperLimit).toBe(7.5);

    const tunneling = evaluateKineticIsotopeEffect({
      kH: 14.2,
      kD: 1.0,
      sigmaKH: 0.5,
      sigmaKD: 0.04,
      temperatureC: 25,
    });
    expect(tunneling.kie).toBeCloseTo(14.2, 10);
    expect(tunneling.regime).toBe("quantum_tunneling_suspected");
    expect(tunneling.deltaDeltaGDaggerKJPerMol).toBeGreaterThan(6.5);

    const slightlyAbove75 = evaluateKineticIsotopeEffect({
      kH: 7.52,
      kD: 1.0,
      temperatureK: 298,
    });
    expect(slightlyAbove75.regime).toBe("quantum_tunneling_suspected");
  });

  it("classifies inverse_or_equilibrium (< 1.0) and secondary_kie (1.0..1.8) accurately", () => {
    const inverse = evaluateKineticIsotopeEffect({
      kH: 0.78,
      kD: 1.0,
      temperatureK: 298.15,
    });
    expect(inverse.kie).toBeCloseTo(0.78, 12);
    expect(inverse.kieSigma).toBeUndefined();
    expect(inverse.deltaDeltaGDaggerSigmaKJPerMol).toBeUndefined();
    expect(inverse.deltaDeltaGDaggerKJPerMol).toBeLessThan(0);
    expect(inverse.regime).toBe("inverse_or_equilibrium");

    const secondary = evaluateKineticIsotopeEffect({
      kH: 1.24,
      kD: 1.0,
      temperatureK: 298.15,
    });
    expect(secondary.kie).toBeCloseTo(1.24, 12);
    expect(secondary.deltaDeltaGDaggerKJPerMol).toBeGreaterThan(0);
    expect(secondary.regime).toBe("secondary_kie");
  });

  it("adjusts the semiclassical KIE tunneling threshold physically at elevated temperatures", () => {
    // At 393.15 K (120 °C), semiclassical ZPE ceiling drops to 7.5^(298.15 / 393.15) ≈ 4.61
    const highTempTunneling = evaluateKineticIsotopeEffect({
      kH: 6.2,
      kD: 1.0,
      temperatureC: 120,
    });
    expect(highTempTunneling.temperatureK).toBeCloseTo(393.15, 10);
    expect(highTempTunneling.semiclassicalPrimaryUpperLimit).toBeCloseTo(
      Math.pow(7.5, 298.15 / 393.15),
      8,
    );
    expect(highTempTunneling.regime).toBe("quantum_tunneling_suspected");
  });

  it("enforces strict domain validation against invalid kinetic inputs", () => {
    // Fewer than 2 points
    expect(() => fitArrheniusEquation([{ temperatureK: 300, rateConstant: 0.1 }])).toThrow(
      RangeError,
    );
    // Identical temperatures (zero S_xx)
    expect(() =>
      fitArrheniusEquation([
        { temperatureK: 300, rateConstant: 0.1 },
        { temperatureK: 300, rateConstant: 0.2 },
      ]),
    ).toThrow(RangeError);
    // Non-positive rateConstant or temperatureK
    expect(() =>
      fitArrheniusEquation([
        { temperatureK: 300, rateConstant: 0 },
        { temperatureK: 320, rateConstant: 0.2 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitArrheniusEquation([
        { temperatureK: -10, rateConstant: 0.1 },
        { temperatureK: 320, rateConstant: 0.2 },
      ]),
    ).toThrow(RangeError);
    // Negative uncertainty sigmaK
    expect(() =>
      fitArrheniusEquation([
        { temperatureK: 300, rateConstant: 0.1, sigmaK: -0.01 },
        { temperatureK: 320, rateConstant: 0.2, sigmaK: 0.01 },
      ]),
    ).toThrow(RangeError);
    // Invalid Eyring transmission coefficient
    expect(() =>
      fitEyringEquation(
        [
          { temperatureK: 300, rateConstant: 0.1 },
          { temperatureK: 320, rateConstant: 0.2 },
        ],
        { kappa: 0 },
      ),
    ).toThrow(RangeError);
    // Invalid KIE rates
    expect(() => evaluateKineticIsotopeEffect({ kH: -1, kD: 1 })).toThrow(RangeError);
    expect(() => evaluateKineticIsotopeEffect({ kH: 2, kD: 0 })).toThrow(RangeError);
    expect(() => evaluateKineticIsotopeEffect({ kH: 2, kD: 1, sigmaKH: -0.1 })).toThrow(
      RangeError,
    );
  });
});
