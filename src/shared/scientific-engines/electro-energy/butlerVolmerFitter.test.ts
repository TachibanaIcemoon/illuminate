import { describe, expect, it } from 'vitest';
import {
  FARADAY_CONSTANT,
  MOLAR_GAS_CONSTANT,
  STANDARD_TEMPERATURE_K,
  computePolarizationResistance,
  evaluateButlerVolmerBranches,
  evaluateButlerVolmerCurrent,
  fitButlerVolmer,
  fitMicropolarization,
  thermalVoltage,
  type ButlerVolmerDataPoint,
} from './butlerVolmerFitter.js';

describe('butlerVolmerFitter — Full Nonlinear Butler-Volmer & Micropolarization Engine', () => {
  it('recovers asymmetric (j0, alpha_a, alpha_c) to machine precision where intermediate-eta Tafel extrapolation fails', () => {
    const trueJ0 = 2.5e-3; // A/cm^2
    const trueAlphaA = 0.65;
    const trueAlphaC = 0.35;
    const T = STANDARD_TEMPERATURE_K; // 298.15 K

    // Sample intermediate & micropolarization overpotentials [-110 mV, +110 mV]
    // where reverse-branch current is still 1.4% to 100% of forward-branch current!
    const etas: number[] = [];
    for (let mv = -110; mv <= 110; mv += 10) {
      etas.push(mv / 1000);
    }

    const points: ButlerVolmerDataPoint[] = etas.map((etaV) => ({
      etaV,
      currentDensity: evaluateButlerVolmerCurrent(etaV, {
        j0: trueJ0,
        alphaA: trueAlphaA,
        alphaC: trueAlphaC,
        temperatureK: T,
      }),
    }));

    // Verify naive anodic Tafel regression on [40 mV, 110 mV] suffers large systematic bias (> 7% on j0)
    const anodicMid = points.filter((p) => (p.etaV ?? 0) >= 0.04 && (p.etaV ?? 0) <= 0.11);
    const nT = anodicMid.length;
    const meanEta = anodicMid.reduce((s, p) => s + p.etaV!, 0) / nT;
    const meanLnJ = anodicMid.reduce((s, p) => s + Math.log(p.currentDensity), 0) / nT;
    let sxx = 0;
    let sxy = 0;
    for (const p of anodicMid) {
      sxx += (p.etaV! - meanEta) ** 2;
      sxy += (p.etaV! - meanEta) * (Math.log(p.currentDensity) - meanLnJ);
    }
    const naiveTafelSlope = sxy / sxx;
    const naiveTafelJ0 = Math.exp(meanLnJ - naiveTafelSlope * meanEta);
    expect(Math.abs(naiveTafelJ0 - trueJ0) / trueJ0).toBeGreaterThan(0.07);

    // Full damped Gauss-Newton recovers exact kinetic parameters without high-overpotential approximation
    const fit = fitButlerVolmer(points, { temperatureK: T, electronsTransferred: 1 });

    expect(fit.converged).toBe(true);
    expect(Math.abs(fit.j0 - trueJ0) / trueJ0).toBeLessThan(1e-11);
    expect(Math.abs(fit.alphaA - trueAlphaA)).toBeLessThan(1e-11);
    expect(Math.abs(fit.alphaC - trueAlphaC)).toBeLessThan(1e-11);
    expect(fit.rSquared).toBeCloseTo(1, 14);
    expect(fit.rmse).toBeLessThan(1e-16);

    const vt = (MOLAR_GAS_CONSTANT * T) / FARADAY_CONSTANT;
    expect(fit.anodicTafelSlopeMvPerDec).toBeCloseTo((1000 * Math.LN10 * vt) / trueAlphaA, 8);
    expect(fit.cathodicTafelSlopeMvPerDec).toBeCloseTo((1000 * Math.LN10 * vt) / trueAlphaC, 8);
  });

  it('converges across ultra-low exchange current density (j0 = 1.2e-8 A/cm^2) and multistep alpha_a + alpha_c = 2.0 at 333.15 K', () => {
    const trueJ0 = 1.2e-8; // Sluggish electrocatalyst (A/cm^2)
    const trueAlphaA = 1.45;
    const trueAlphaC = 0.55;
    const T = 333.15; // 60 degC
    const n = 2;

    const points: ButlerVolmerDataPoint[] = [];
    for (let mv = -180; mv <= 180; mv += 12) {
      const etaV = mv / 1000;
      points.push({
        etaV,
        currentDensity: evaluateButlerVolmerCurrent(etaV, {
          j0: trueJ0,
          alphaA: trueAlphaA,
          alphaC: trueAlphaC,
          temperatureK: T,
        }),
      });
    }

    const fit = fitButlerVolmer(points, {
      temperatureK: T,
      electronsTransferred: n,
    });

    expect(fit.converged).toBe(true);
    expect(Math.abs(fit.j0 - trueJ0) / trueJ0).toBeLessThan(1e-10);
    expect(fit.alphaA).toBeCloseTo(trueAlphaA, 10);
    expect(fit.alphaC).toBeCloseTo(trueAlphaC, 10);
    expect(fit.alphaSum).toBeCloseTo(2.0, 10);
    expect(fit.stoichiometricNumberNu).toBeCloseTo(1.0, 10);

    const expectedRp = (MOLAR_GAS_CONSTANT * T) / (n * FARADAY_CONSTANT * trueJ0);
    expect(fit.micropolarization.rpTheoreticalStoichiometricOhmCm2).toBeCloseTo(expectedRp, 4);
    expect(fit.micropolarization.rpTheoreticalGeneralOhmCm2).toBeCloseTo(expectedRp, 4);
  });

  it('cross-checks linear micropolarization resistance R_p = R*T / (n * F * j0) against empirical low-eta slope', () => {
    const trueJ0 = 5.0e-4; // A/cm^2
    const n = 2;
    const trueAlphaA = 1.15;
    const trueAlphaC = 0.85; // alpha_a + alpha_c = 2 = n
    const T = 298.15;

    const etasMv = [
      -150, -120, -90, -60, -35, -20, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 20, 35, 60, 90, 120,
      150,
    ];
    const points: ButlerVolmerDataPoint[] = etasMv.map((mv) => {
      const etaV = mv / 1000;
      return {
        etaV,
        currentDensity: evaluateButlerVolmerCurrent(etaV, {
          j0: trueJ0,
          alphaA: trueAlphaA,
          alphaC: trueAlphaC,
          temperatureK: T,
        }),
      };
    });

    const fit = fitButlerVolmer(points, {
      temperatureK: T,
      electronsTransferred: n,
      micropolarizationWindowV: 0.005, // |eta| <= 5 mV (< R*T / (2*F) = 12.85 mV)
      micropolarizationConsistencyTolerance: 0.01,
    });

    const expectedRp = (MOLAR_GAS_CONSTANT * T) / (n * FARADAY_CONSTANT * trueJ0); // ~25.6926 Ohm*cm^2
    expect(fit.micropolarization.rpTheoreticalStoichiometricOhmCm2).toBeCloseTo(expectedRp, 8);
    expect(fit.micropolarization.empirical).not.toBeNull();
    expect(fit.micropolarization.empirical!.pointCount).toBe(11);
    expect(fit.micropolarization.empirical!.rSquared).toBeGreaterThan(0.9995);

    // Within +/- 5 mV, cubic Taylor curvature shifts slope by < 0.4%, so empirical R_p closely matches R*T/(n*F*j0)
    expect(fit.micropolarization.relativeDiscrepancyStoichiometric!).toBeLessThan(0.005);
    expect(fit.micropolarization.isConsistentStoichiometric).toBe(true);
    expect(fit.micropolarization.isConsistentGeneral).toBe(true);

    const standaloneMicro = fitMicropolarization(points, {
      temperatureK: T,
      electronsTransferred: n,
      windowV: 0.005,
    });
    expect(standaloneMicro.rpEmpiricalOhmCm2).toBeCloseTo(
      fit.micropolarization.empirical!.rpEmpiricalOhmCm2,
      10,
    );
    expect(Math.abs(standaloneMicro.j0Stoichiometric - trueJ0) / trueJ0).toBeLessThan(0.005);
  });

  it('distinguishes stoichiometric R_p = R*T/(n*F*j0) from Stern-Geary R_p when Horiuti stoichiometric number nu != 1', () => {
    // 2-electron overall reaction (n = 2) with 1e- RDS where alpha_a = 0.5, alpha_c = 0.5 (alpha_sum = 1, nu = 2)
    const trueJ0 = 1.0e-3;
    const n = 2;
    const trueAlphaA = 0.5;
    const trueAlphaC = 0.5;
    const T = 298.15;

    const points: ButlerVolmerDataPoint[] = [];
    for (let mv = -120; mv <= 120; mv += 2) {
      const etaV = mv / 1000;
      points.push({
        etaV,
        currentDensity: evaluateButlerVolmerCurrent(etaV, {
          j0: trueJ0,
          alphaA: trueAlphaA,
          alphaC: trueAlphaC,
          temperatureK: T,
        }),
      });
    }

    const fit = fitButlerVolmer(points, {
      temperatureK: T,
      electronsTransferred: n,
      micropolarizationWindowV: 0.008,
    });

    expect(fit.stoichiometricNumberNu).toBeCloseTo(2.0, 8);
    expect(fit.micropolarization.rpTheoreticalGeneralOhmCm2).toBeCloseTo(
      2 * fit.micropolarization.rpTheoreticalStoichiometricOhmCm2,
      8,
    );
    // Empirical micropolarization slope follows actual (alpha_a + alpha_c) = 1, not stoichiometric n = 2
    expect(fit.micropolarization.isConsistentGeneral).toBe(true);
    expect(fit.micropolarization.isConsistentStoichiometric).toBe(false);
    expect(fit.warnings.some((w) => w.includes('Apparent transfer coefficient sum'))).toBe(true);
  });

  it('supports constrained-sum (alpha_a + alpha_c = n) and symmetric (alpha_a = alpha_c) modes under measurement noise', () => {
    const trueJ0 = 4.0e-3;
    const T = 298.15;

    // 1) Constrained-sum dataset: alpha_a = 0.58, alpha_c = 0.42 (sum = 1.0) with deterministic noise
    const constrainedPoints: ButlerVolmerDataPoint[] = [];
    for (let i = 0; i <= 40; i++) {
      const etaV = -0.12 + (0.24 * i) / 40;
      const cleanJ = evaluateButlerVolmerCurrent(etaV, {
        j0: trueJ0,
        alphaA: 0.58,
        alphaC: 0.42,
        temperatureK: T,
      });
      const noise = 1.5e-5 * Math.sin(17.3 * i + 0.4);
      constrainedPoints.push({ etaV, currentDensity: cleanJ + noise });
    }

    const fitConstrained = fitButlerVolmer(constrainedPoints, {
      temperatureK: T,
      electronsTransferred: 1,
      mode: 'constrained-sum',
      alphaSumTarget: 1.0,
    });

    expect(fitConstrained.converged).toBe(true);
    expect(fitConstrained.alphaA + fitConstrained.alphaC).toBeCloseTo(1.0, 14);
    expect(fitConstrained.alphaA).toBeCloseTo(0.58, 2);
    expect(fitConstrained.alphaC).toBeCloseTo(0.42, 2);
    expect(Math.abs(fitConstrained.j0 - trueJ0) / trueJ0).toBeLessThan(0.01);
    expect(fitConstrained.standardErrors.j0).toBeGreaterThan(0);
    expect(fitConstrained.standardErrors.alphaA).toBeCloseTo(
      fitConstrained.standardErrors.alphaC,
      14,
    );
    expect(fitConstrained.rSquared).toBeGreaterThan(0.9999);

    // 2) Symmetric dataset: alpha_a = alpha_c = 0.52
    const symPoints: ButlerVolmerDataPoint[] = [];
    for (let i = 0; i <= 36; i++) {
      const etaV = -0.14 + (0.28 * i) / 36;
      const cleanJ = evaluateButlerVolmerCurrent(etaV, {
        j0: trueJ0,
        alphaA: 0.52,
        alphaC: 0.52,
        temperatureK: T,
      });
      symPoints.push({
        etaV,
        currentDensity: cleanJ + 2e-5 * Math.cos(11.1 * i),
      });
    }

    const fitSymmetric = fitButlerVolmer(symPoints, {
      temperatureK: T,
      mode: 'symmetric',
    });

    expect(fitSymmetric.converged).toBe(true);
    expect(fitSymmetric.alphaA).toBe(fitSymmetric.alphaC);
    expect(fitSymmetric.alphaA).toBeCloseTo(0.52, 2);
    expect(Math.abs(fitSymmetric.j0 - trueJ0) / trueJ0).toBeLessThan(0.01);
  });

  it('recovers intrinsic kinetics from raw electrode potential E (vs reference), uncompensated iR drop R_u, and mA/cm2 units', () => {
    const eEqV = 0.245; // V vs Ag/AgCl
    const ruOhmCm2 = 3.5; // Ohm*cm^2 uncompensated electrolyte resistance
    const trueJ0mA = 1.8; // mA/cm^2 (= 1.8e-3 A/cm^2)
    const trueAlphaA = 0.55;
    const trueAlphaC = 0.45;
    const T = 298.15;

    const rawMeasuredPoints: ButlerVolmerDataPoint[] = [];
    for (let mv = -130; mv <= 130; mv += 10) {
      const etaTrueV = mv / 1000;
      const jMaCm2 = evaluateButlerVolmerCurrent(etaTrueV, {
        j0: trueJ0mA,
        alphaA: trueAlphaA,
        alphaC: trueAlphaC,
        temperatureK: T,
      });
      const jACm2 = jMaCm2 * 1e-3;
      const appliedPotentialV = eEqV + etaTrueV + jACm2 * ruOhmCm2;
      rawMeasuredPoints.push({
        potentialV: appliedPotentialV,
        currentDensity: jMaCm2,
      });
    }

    // Without iR compensation, apparent transfer coefficients are distorted downward by ohmic drop
    const fitUncompensated = fitButlerVolmer(rawMeasuredPoints, {
      temperatureK: T,
      equilibriumPotentialV: eEqV,
      currentDensityUnit: 'mA/cm2',
    });
    expect(fitUncompensated.alphaA).toBeLessThan(trueAlphaA - 0.05);

    // With iR compensation (R_u = 3.5 Ohm*cm^2), intrinsic parameters and Ohm*cm^2 R_p are recovered exactly
    const fitCompensated = fitButlerVolmer(rawMeasuredPoints, {
      temperatureK: T,
      equilibriumPotentialV: eEqV,
      uncompensatedResistanceOhmCm2: ruOhmCm2,
      currentDensityUnit: 'mA/cm2',
      electronsTransferred: 1,
    });

    expect(fitCompensated.converged).toBe(true);
    expect(fitCompensated.j0).toBeCloseTo(trueJ0mA, 9);
    expect(fitCompensated.j0ACm2).toBeCloseTo(trueJ0mA * 1e-3, 12);
    expect(fitCompensated.alphaA).toBeCloseTo(trueAlphaA, 9);
    expect(fitCompensated.alphaC).toBeCloseTo(trueAlphaC, 9);

    const expectedRpOhmCm2 =
      (MOLAR_GAS_CONSTANT * T) / (FARADAY_CONSTANT * (trueJ0mA * 1e-3));
    expect(fitCompensated.micropolarization.rpTheoreticalStoichiometricOhmCm2).toBeCloseTo(
      expectedRpOhmCm2,
      8,
    );
    expect(fitCompensated.micropolarization.isConsistentStoichiometric).toBe(true);
  });

  it('preserves low-current exchange density j0 accuracy across 4+ orders of magnitude using relative weighting', () => {
    const trueJ0 = 1.0e-5; // A/cm^2
    const trueAlphaA = 0.6;
    const trueAlphaC = 0.5;
    const T = 298.15;

    const points: ButlerVolmerDataPoint[] = [];
    for (let mv = -280; mv <= 280; mv += 20) {
      if (mv === 0) continue;
      const etaV = mv / 1000;
      const cleanJ = evaluateButlerVolmerCurrent(etaV, {
        j0: trueJ0,
        alphaA: trueAlphaA,
        alphaC: trueAlphaC,
        temperatureK: T,
      });
      // Proportional 0.5% instrument scatter across 4 decades of current
      const relJitter = 1 + 0.005 * Math.sin(97 * etaV);
      points.push({
        etaV,
        currentDensity: cleanJ * relJitter,
      });
    }

    const fitRelative = fitButlerVolmer(points, {
      temperatureK: T,
      weighting: 'relative',
    });

    expect(fitRelative.converged).toBe(true);
    expect(Math.abs(fitRelative.j0 - trueJ0) / trueJ0).toBeLessThan(0.01);
    expect(Math.abs(fitRelative.alphaA - trueAlphaA)).toBeLessThan(0.005);
    expect(Math.abs(fitRelative.alphaC - trueAlphaC)).toBeLessThan(0.005);
  });

  it('prevents floating-point cancellation near eta = 0 via expm1 and verifies exact thermodynamic identities', () => {
    const j0 = 3.2e-3;
    const alphaA = 0.72;
    const alphaC = 0.38;
    const T = 310.15;
    const vt = thermalVoltage(T);

    // At eta = 0: j_a = +j0, j_c = -j0, j_net = 0, reverseBranchFraction = 1
    const eqBranch = evaluateButlerVolmerBranches(0, { j0, alphaA, alphaC, temperatureK: T });
    expect(eqBranch.totalCurrentDensity).toBe(0);
    expect(eqBranch.anodicCurrentDensity).toBe(j0);
    expect(eqBranch.cathodicCurrentDensity).toBe(-j0);
    expect(eqBranch.reverseBranchFraction).toBe(1);

    // At ultra-tiny overpotential eta = 1e-13 V, naive exp(uA) - exp(-uC) loses ~11 digits,
    // whereas expm1(uA) - expm1(-uC) matches exact analytical slope j0 * (alpha_a + alpha_c) / V_T to < 1e-13!
    const tinyEta = 1e-13;
    const jTiny = evaluateButlerVolmerCurrent(tinyEta, { j0, alphaA, alphaC, temperatureK: T });
    const exactDifferentialSlope = (j0 * (alphaA + alphaC)) / vt;
    const numericalSlope = jTiny / tinyEta;
    expect(Math.abs(numericalSlope - exactDifferentialSlope) / exactDifferentialSlope).toBeLessThan(
      1e-12,
    );

    // Verify Stern-Geary identity B = b_a * b_c / (ln(10) * (b_a + b_c)) === R*T / ((alpha_a + alpha_c) * F)
    const rp = computePolarizationResistance({
      j0,
      temperatureK: T,
      electronsTransferred: 1,
      alphaA,
      alphaC,
    });
    const bA = rp.anodicTafelSlopeVPerDec!;
    const bC = rp.cathodicTafelSlopeVPerDec!;
    const sternGearyFromTafel = (bA * bC) / (Math.LN10 * (bA + bC));
    expect(rp.sternGearyConstantV).toBeCloseTo(sternGearyFromTafel, 14);
    expect(rp.rpGeneralOhmCm2).toBeCloseTo( 1 / exactDifferentialSlope, 12);
  });

  it('validates invalid physical inputs and emits single-branch identifiability warning in unconstrained mode', () => {
    expect(() => thermalVoltage(0)).toThrow(/temperatureK/);
    expect(() => thermalVoltage(-273)).toThrow(/temperatureK/);
    expect(() =>
      evaluateButlerVolmerCurrent(0.05, { j0: -1e-3, alphaA: 0.5, alphaC: 0.5 }),
    ).toThrow(/j0/);
    expect(() =>
      fitButlerVolmer([
        { etaV: -0.05, currentDensity: -1e-3 },
        { etaV: 0.05, currentDensity: 1e-3 },
      ]),
    ).toThrow(/At least 3 data points/);
    expect(() =>
      fitButlerVolmer([
        { potentialV: 0.1, currentDensity: -1e-3 },
        { potentialV: 0.2, currentDensity: 0 },
        { potentialV: 0.3, currentDensity: 1e-3 },
      ]),
    ).toThrow(/equilibriumPotentialV/);

    // Purely anodic data in unconstrained mode should converge cleanly via safeguard and emit single-branch warning
    const anodicOnly: ButlerVolmerDataPoint[] = [0.06, 0.09, 0.12, 0.15, 0.18, 0.21].map(
      (etaV) => ({
        etaV,
        currentDensity: evaluateButlerVolmerCurrent(etaV, {
          j0: 1e-3,
          alphaA: 0.5,
          alphaC: 0.5,
        }),
      }),
    );
    const singleBranchFit = fitButlerVolmer(anodicOnly);
    expect(Number.isFinite(singleBranchFit.j0)).toBe(true);
    expect(singleBranchFit.alphaA).toBeCloseTo(0.5, 1);
    expect(
      singleBranchFit.warnings.some((w) => w.includes('Single-branch polarization dataset')),
    ).toBe(true);
  });
});
