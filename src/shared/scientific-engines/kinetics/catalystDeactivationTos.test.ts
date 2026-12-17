import { describe, expect, it } from "vitest";
import {
  comparePowerLawDeactivationModels,
  computeCumulativePowerLawTon,
  evaluateVoorhiesFromentActivity,
  fitConversionCorrectedStability,
  fitPowerLawDeactivation,
  fitVoorhiesCokingLaw,
  predictDeactivatingReactorConversion,
  predictPowerLawActivity,
  predictVoorhiesCokeContent,
} from "./catalystDeactivationTos.js";

describe("catalystDeactivationTos — Time-on-Stream Deactivation & Intrinsic Stability Engine", () => {
  it("recovers exact 1st-order deactivation k_d, half-life t_1/2, regeneration time, and cumulative TON", () => {
    const trueTof0 = 480; // h^-1
    const trueKd = 0.04; // h^-1
    const regenThreshold = 0.25;
    const times = [0, 5, 10, 20, 35, 50, 75];

    const points = times.map((time) => ({
      time,
      tof: trueTof0 * Math.exp(-trueKd * time),
    }));

    const fit = fitPowerLawDeactivation(points, {
      order: 1,
      regenerationActivityThreshold: regenThreshold,
    });

    const expectedHalfLife = Math.LN2 / trueKd;
    const expectedRegenTime = -Math.log(regenThreshold) / trueKd;
    const expectedTonHalf = (trueTof0 * 0.5) / trueKd;
    const expectedTonRegen = (trueTof0 * (1 - regenThreshold)) / trueKd;
    const expectedMaxLifetimeTon = trueTof0 / trueKd;

    expect(fit.converged).toBe(true);
    expect(fit.order).toBe(1);
    expect(fit.initialValue).toBeCloseTo(trueTof0, 10);
    expect(fit.kd).toBeCloseTo(trueKd, 11);
    expect(fit.halfLife).toBeCloseTo(expectedHalfLife, 10);
    expect(fit.timeToRegeneration).toBeCloseTo(expectedRegenTime, 10);
    expect(fit.tonAtHalfLife).toBeCloseTo(expectedTonHalf, 9);
    expect(fit.totalTonBeforeRegeneration).toBeCloseTo(expectedTonRegen, 9);
    expect(fit.maxTheoreticalTotalTon).toBeCloseTo(expectedMaxLifetimeTon, 9);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.mechanismClassification).toBe("first_order_uniform_poisoning_or_parallel_coking");
  });

  it("recovers exact 2nd-order hyperbolic sintering k_d, t_1/2 = 1/k_d, and logarithmic cumulative TON", () => {
    const trueKd = 0.08; // h^-1
    const initialTof = 1200; // h^-1
    const regenThreshold = 0.2;
    const times = [0, 2, 5, 10, 20, 40, 60];

    const points = times.map((time) => ({
      time,
      activity: 1 / (1 + trueKd * time),
    }));

    const fit = fitPowerLawDeactivation(points, {
      order: 2,
      initialTof,
      regenerationActivityThreshold: regenThreshold,
    });

    const expectedHalfLife = 1 / trueKd; // 12.5 h
    const expectedRegenTime = (1 / regenThreshold - 1) / trueKd; // 50.0 h
    const expectedTonRegen = (initialTof / trueKd) * Math.log(1 / regenThreshold);

    expect(fit.converged).toBe(true);
    expect(fit.initialValue).toBeCloseTo(1.0, 11);
    expect(fit.kd).toBeCloseTo(trueKd, 11);
    expect(fit.halfLife).toBeCloseTo(expectedHalfLife, 10);
    expect(fit.timeToRegeneration).toBeCloseTo(expectedRegenTime, 10);
    expect(fit.totalTonBeforeRegeneration).toBeCloseTo(expectedTonRegen, 8);
    // For d >= 2, ∫_0^∞ (1 + k_d t)^(-1/(d-1)) dt diverges, so infinite-horizon TON is undefined
    expect(fit.maxTheoreticalTotalTon).toBeUndefined();
    expect(fit.mechanismClassification).toBe("second_order_sintering_or_coalescence");
  });

  it("identifies fractional d = 1.5 power-law deactivation via order='auto' and discriminates 2nd vs 1st order by AICc", () => {
    const trueOrder = 1.5;
    const trueKd = 0.06;
    const initialTof = 600;
    const regenThreshold = 0.25;
    const times = [0, 4, 8, 15, 25, 40, 65, 100];

    const fractionalPoints = times.map((time) => ({
      time,
      activity: predictPowerLawActivity({ kd: trueKd, order: trueOrder }, time),
    }));

    const autoFit = fitPowerLawDeactivation(fractionalPoints, {
      order: "auto",
      initialTof,
      regenerationActivityThreshold: regenThreshold,
    });

    const expectedHalfLife = (Math.pow(2, trueOrder - 1) - 1) / ((trueOrder - 1) * trueKd);
    const expectedTonRegen =
      (initialTof * (1 - Math.pow(regenThreshold, 2 - trueOrder))) /
      ((2 - trueOrder) * trueKd);
    const expectedMaxTon = initialTof / ((2 - trueOrder) * trueKd);

    expect(autoFit.converged).toBe(true);
    expect(autoFit.order).toBeCloseTo(trueOrder, 8);
    expect(autoFit.kd).toBeCloseTo(trueKd, 9);
    expect(autoFit.halfLife).toBeCloseTo(expectedHalfLife, 8);
    expect(autoFit.totalTonBeforeRegeneration).toBeCloseTo(expectedTonRegen, 7);
    expect(autoFit.maxTheoreticalTotalTon).toBeCloseTo(expectedMaxTon, 7);

    // Model discrimination: pure 2nd-order sintering trajectory must rank second_order ahead of first_order by AICc
    const sinteringPoints = times.map((time) => ({
      time,
      activity: 1 / (1 + 0.1 * time),
    }));
    const comparison = comparePowerLawDeactivationModels(sinteringPoints);
    expect(comparison.bestModelName).toBe("second_order");
    expect(comparison.secondOrder.rss).toBeLessThan(1e-24);
    expect(comparison.firstOrder.rss).toBeGreaterThan(1e-2);
    expect(comparison.secondOrder.aicc!).toBeLessThan(comparison.firstOrder.aicc! - 50);

    // Verify smooth Taylor continuity & exact analytical d(TON)/dd perturbation near d = 1 and d = 2
    const deltaD = 1e-8;
    const tonAt1 = computeCumulativePowerLawTon({
      initialTof: 100,
      kd: 0.05,
      order: 1.0,
      horizonTime: 20,
    });
    const tonNear1 = computeCumulativePowerLawTon({
      initialTof: 100,
      kd: 0.05,
      order: 1.0 + deltaD,
      horizonTime: 20,
    });
    // Exact ∂TON/∂d|_{d=1} = (TOF_0 / (2 * kd)) * ∫_0^1 u^2 e^(-u) du = 1000 * (2 - 5/e)
    const exactSlopeAt1 = 1000 * (2 - 5 * Math.exp(-1));
    expect(tonNear1).toBeCloseTo(tonAt1 + exactSlopeAt1 * deltaD, 11);

    const tonAt2 = computeCumulativePowerLawTon({
      initialTof: 100,
      kd: 0.05,
      order: 2.0,
      horizonTime: 20,
    });
    const tonNear2 = computeCumulativePowerLawTon({
      initialTof: 100,
      kd: 0.05,
      order: 2.0 - deltaD,
      horizonTime: 20,
    });
    expect(tonNear2).toBeCloseTo(tonAt2, 5);
  });

  it("handles Fuentes steady-state residual activity plateau a_inf in half-life and TON calculations", () => {
    const aInf = 0.3;
    const kd = 0.05;
    const tof0 = 300;
    const times = [0, 5, 15, 30, 60, 100];

    const points = times.map((time) => ({
      time,
      tof: predictPowerLawActivity(
        { kd, order: 1, initialValue: tof0, residualActivityFraction: aInf },
        time,
      ),
    }));

    // With regenerationActivityThreshold = 0.20 < aInf (0.30), activity never falls to 0.20,
    // whereas half-life (a = 0.50 > 0.30) is finite: 0.3 + 0.7 * exp(-kd * t_half) = 0.5 => exp(-kd * t_half) = 2/7
    const fit = fitPowerLawDeactivation(points, {
      order: 1,
      residualActivityFraction: aInf,
      regenerationActivityThreshold: 0.2,
    });

    const expectedHalfLife = -Math.log((0.5 - aInf) / (1 - aInf)) / kd;
    const expectedTonHalf =
      tof0 * (aInf * expectedHalfLife + ((1 - aInf) * (1 - Math.exp(-kd * expectedHalfLife))) / kd);

    expect(fit.kd).toBeCloseTo(kd, 10);
    expect(fit.halfLife).toBeCloseTo(expectedHalfLife, 9);
    expect(fit.tonAtHalfLife).toBeCloseTo(expectedTonHalf, 8);
    expect(fit.timeToRegeneration).toBeUndefined();
    expect(fit.totalTonBeforeRegeneration).toBeUndefined();
    expect(fit.maxTheoreticalTotalTon).toBeUndefined();
  });

  it("fits Voorhies coking law C_c(t) = A * t^n, regeneration coke limit time, and Froment-Bischoff activity coupling", () => {
    const trueA = 1.45; // wt% * h^(-0.52)
    const trueN = 0.52; // classic Voorhies parabolic cracking exponent
    const maxCokeLimit = 5.8; // wt% ceiling before air burn-off regeneration
    const times = [0, 0.5, 1, 2, 4, 8, 16, 24];

    const points = times.map((time) => ({
      time,
      cokeContent: predictVoorhiesCokeContent(
        { voorhiesConstantA: trueA, voorhiesExponentN: trueN },
        time,
      ),
    }));

    const fit = fitVoorhiesCokingLaw(points, { maxCokeLimit });
    const expectedRegenTime = Math.pow(maxCokeLimit / trueA, 1 / trueN);

    expect(fit.voorhiesConstantA).toBeCloseTo(trueA, 10);
    expect(fit.voorhiesExponentN).toBeCloseTo(trueN, 10);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.logLinearRSquared).toBeCloseTo(1.0, 12);
    expect(fit.cokingRegime).toBe("classic_voorhies_parabolic_coking");
    expect(fit.timeToRegenerationByCoke).toBeCloseTo(expectedRegenTime, 9);

    // Verify Froment-Bischoff exponential, hyperbolic, and linear coke-activity relationships at t = 4 h
    const cokeAt4 = trueA * Math.pow(4, trueN);
    const alpha = 0.35;
    expect(
      evaluateVoorhiesFromentActivity(
        {
          voorhiesConstantA: trueA,
          voorhiesExponentN: trueN,
          cokeSensitivityAlpha: alpha,
          model: "exponential",
        },
        4,
      ),
    ).toBeCloseTo(Math.exp(-alpha * cokeAt4), 12);
    expect(
      evaluateVoorhiesFromentActivity(
        {
          voorhiesConstantA: trueA,
          voorhiesExponentN: trueN,
          cokeSensitivityAlpha: alpha,
          model: "hyperbolic",
        },
        4,
      ),
    ).toBeCloseTo(1 / (1 + alpha * cokeAt4), 12);
    expect(
      evaluateVoorhiesFromentActivity(
        {
          voorhiesConstantA: trueA,
          voorhiesExponentN: trueN,
          cokeSensitivityAlpha: alpha,
          model: "linear",
        },
        4,
      ),
    ).toBeCloseTo(Math.max(0, 1 - alpha * cokeAt4), 12);
  });

  it("unmasks severe high-conversion deactivation via Scott/Schüth ln((X_eq - X)/X) vs TOS regression", () => {
    // Reversible reaction with equilibrium ceiling X_eq = 0.85, tested at high initial conversion X_0 = 0.80 (Da_0 = 16)
    const xEq = 0.85;
    const x0 = 0.8;
    const trueDa0 = x0 / (xEq - x0); // 16.0
    const trueKd = 0.05; // h^-1 (true intrinsic half-life = 13.86 h!)
    const molarFeedRate = 0.2; // mol / h
    const activeSitesMol = 5e-4; // mol active sites
    const regenThreshold = 0.2;
    const times = [0, 4, 8, 12, 16, 20, 24];

    const points = times.map((time) => ({
      time,
      conversion: predictDeactivatingReactorConversion(
        {
          initialDamkohlerNumber: trueDa0,
          kd: trueKd,
          equilibriumConversion: xEq,
          reactorModel: "cstr",
        },
        time,
      ),
    }));

    // Notice at t = 24 h: 70% of catalyst has died (a = e^-1.2 = 0.301), yet exit conversion only slipped from 0.800 to 0.704!
    expect(points[points.length - 1]!.conversion).toBeGreaterThan(0.7);

    const stability = fitConversionCorrectedStability(points, {
      equilibriumConversion: xEq,
      reactorModel: "cstr",
      regenerationActivityThreshold: regenThreshold,
      molarFeedRate,
      activeSitesMol,
    });

    const expectedIntrinsicTof0 = (molarFeedRate * xEq * trueDa0) / activeSitesMol; // 5440 h^-1
    const expectedRegenTime = -Math.log(regenThreshold) / trueKd;
    const expectedIntrinsicTon = (expectedIntrinsicTof0 * (1 - regenThreshold)) / trueKd;
    const expectedReactorTon =
      ((molarFeedRate * xEq) / (activeSitesMol * trueKd)) *
      Math.log((1 + trueDa0) / (1 + trueDa0 * regenThreshold));

    expect(stability.isHighConversionMasked).toBe(true);
    expect(stability.stabilitySlope).toBeCloseTo(trueKd, 11);
    expect(stability.kd).toBeCloseTo(trueKd, 11);
    expect(stability.fittedInitialConversion).toBeCloseTo(x0, 11);
    expect(stability.initialDamkohlerNumber).toBeCloseTo(trueDa0, 10);
    expect(stability.halfLife).toBeCloseTo(Math.LN2 / trueKd, 10);
    expect(stability.apparentConversionHalfTime).toBeCloseTo(Math.log(2 + trueDa0) / trueKd, 10);
    // Apparent conversion half-time (57.8 h) is >4.1x longer than true intrinsic catalyst half-life (13.86 h)!
    expect(stability.apparentConversionHalfTime!).toBeGreaterThan(4.1 * stability.halfLife!);
    // Naive ln(X) slope underestimates true k_d by >9x!
    expect(stability.deactivationMaskingFactor!).toBeGreaterThan(9.0);

    expect(stability.initialTof).toBeCloseTo(expectedIntrinsicTof0, 8);
    expect(stability.timeToRegeneration).toBeCloseTo(expectedRegenTime, 10);
    expect(stability.totalTonBeforeRegeneration).toBeCloseTo(expectedIntrinsicTon, 7);
    expect(stability.reactorCumulativeTonBeforeRegeneration).toBeCloseTo(expectedReactorTon, 7);
    expect(stability.maxTheoreticalTotalTon).toBeCloseTo(expectedIntrinsicTof0 / trueKd, 7);
    expect(stability.rSquared).toBeCloseTo(1.0, 12);
    expect(stability.rmseConversion).toBeCloseTo(0.0, 12);
  });

  it("recovers exact integral PFR conversion-corrected stability and converges to intrinsic TON in the differential limit", () => {
    const xEq = 0.92;
    const trueDa0 = 3.5;
    const trueKd = 0.035;
    const times = [0, 5, 10, 20, 30, 45];

    const pfrPoints = times.map((time) => ({
      time,
      conversion: predictDeactivatingReactorConversion(
        {
          initialDamkohlerNumber: trueDa0,
          kd: trueKd,
          equilibriumConversion: xEq,
          reactorModel: "pfr",
        },
        time,
      ),
    }));

    const pfrFit = fitConversionCorrectedStability(pfrPoints, {
      equilibriumConversion: xEq,
      reactorModel: "pfr",
      regenerationConversionThreshold: 0.5,
      molarFeedRate: 0.1,
      activeSitesMol: 2e-4,
    });

    expect(pfrFit.kd).toBeCloseTo(trueKd, 11);
    expect(pfrFit.initialDamkohlerNumber).toBeCloseTo(trueDa0, 10);
    expect(pfrFit.halfLife).toBeCloseTo(Math.LN2 / trueKd, 10);
    expect(pfrFit.rSquared).toBeCloseTo(1.0, 12);
    // At t = timeToRegeneration, predicted PFR conversion equals exact regenerationConversionThreshold = 0.50
    expect(
      predictDeactivatingReactorConversion(
        {
          initialDamkohlerNumber: pfrFit.initialDamkohlerNumber,
          kd: pfrFit.kd,
          equilibriumConversion: xEq,
          reactorModel: "pfr",
        },
        pfrFit.timeToRegeneration!,
      ),
    ).toBeCloseTo(0.5, 10);

    // Differential conversion limit (Da_0 = 1e-5 << 1): reactor-integrated TON converges to intrinsic kinetic TON
    const diffDa0 = 1e-5;
    const diffPoints = times.map((time) => ({
      time,
      conversion: predictDeactivatingReactorConversion(
        {
          initialDamkohlerNumber: diffDa0,
          kd: trueKd,
          equilibriumConversion: 1.0,
          reactorModel: "pfr",
        },
        time,
      ),
    }));
    const diffFit = fitConversionCorrectedStability(diffPoints, {
      reactorModel: "pfr",
      molarFeedRate: 1.0,
      activeSitesMol: 1e-5,
    });
    expect(diffFit.isHighConversionMasked).toBe(false);
    expect(diffFit.reactorCumulativeTonBeforeRegeneration!).toBeCloseTo(
      diffFit.totalTonBeforeRegeneration!,
      2,
    );
  });

  it("applies Jacobian-propagated inverse-variance WLS on sigmaConversion to suppress near-equilibrium GC noise", () => {
    const xEq = 1.0;
    const trueDa0 = 99; // X_0 = 0.990 (99.0% conversion!)
    const trueKd = 0.08;
    const times = [0, 10, 20, 30, 40, 50];

    // At t = 0 (X_exact = 0.990), a tiny +0.007 GC integration error pushes X_obs to 0.997 (huge logit distortion!),
    // whereas constant sigma_X = 0.005 automatically assigns tiny logit weight w_0 = [X(1-X)/sigma_X]^2.
    const points = times.map((time, idx) => {
      const exactX = predictDeactivatingReactorConversion(
        { initialDamkohlerNumber: trueDa0, kd: trueKd, equilibriumConversion: xEq },
        time,
      );
      const observedX = idx === 0 ? 0.997 : exactX;
      return {
        time,
        conversion: observedX,
        sigmaConversion: 0.005,
      };
    });

    const wlsFit = fitConversionCorrectedStability(points, { equilibriumConversion: xEq });
    const olsFit = fitConversionCorrectedStability(
      points.map(({ time, conversion }) => ({ time, conversion })),
      { equilibriumConversion: xEq },
    );

    expect(wlsFit.isWeighted).toBe(true);
    expect(olsFit.isWeighted).toBe(false);

    const wlsError = Math.abs(wlsFit.kd - trueKd);
    const olsError = Math.abs(olsFit.kd - trueKd);
    expect(wlsError).toBeLessThan(0.0015);
    expect(olsError).toBeGreaterThan(0.015);
    expect(wlsError).toBeLessThan(olsError / 15);
  });

  it("enforces strict domain validation across power-law, Voorhies, and Scott/Schüth stability solvers", () => {
    // Conversion >= X_eq or <= 0 cannot be logit-transformed
    expect(() =>
      fitConversionCorrectedStability(
        [
          { time: 0, conversion: 0.85 },
          { time: 10, conversion: 0.7 },
        ],
        { equilibriumConversion: 0.85 },
      ),
    ).toThrow(RangeError);
    expect(() =>
      fitConversionCorrectedStability([
        { time: 0, conversion: 0 },
        { time: 10, conversion: 0.5 },
      ]),
    ).toThrow(RangeError);

    // Voorhies non-zero coke at t = 0 violates C_c(0) = 0
    expect(() =>
      fitVoorhiesCokingLaw([
        { time: 0, cokeContent: 0.4 },
        { time: 2, cokeContent: 1.2 },
        { time: 4, cokeContent: 1.8 },
      ]),
    ).toThrow(RangeError);

    // Power-law deactivation with negative time, non-positive order, or out-of-range regeneration threshold
    expect(() =>
      fitPowerLawDeactivation([
        { time: -1, activity: 1.0 },
        { time: 5, activity: 0.8 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitPowerLawDeactivation(
        [
          { time: 0, activity: 1.0 },
          { time: 5, activity: 0.8 },
        ],
        { order: 0 },
      ),
    ).toThrow(RangeError);
    expect(() =>
      fitPowerLawDeactivation(
        [
          { time: 0, activity: 1.0 },
          { time: 5, activity: 0.8 },
        ],
        { regenerationActivityThreshold: 1.0 },
      ),
    ).toThrow(RangeError);
  });
});
