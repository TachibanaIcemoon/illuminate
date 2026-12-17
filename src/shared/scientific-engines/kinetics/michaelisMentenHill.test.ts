import { describe, expect, it } from "vitest";
import {
  classifyInhibitionMode,
  evaluateHillEquation,
  evaluateInhibitedVelocity,
  evaluateMichaelisMenten,
  fitHillEquation,
  fitMichaelisMenten,
  type InhibitionCurve,
  type KineticRatePoint,
} from "./michaelisMentenHill.js";

describe("michaelisMentenHill enzyme & saturation kinetics engine", () => {
  it("recovers exact Michaelis-Menten parameters, kcat, and kcat/Km catalytic efficiency", () => {
    const trueVmax = 120; // uM/s
    const trueKm = 45; // uM
    const enzymeConc = 0.015; // uM -> kcat = 8000 s^-1
    const substrates = [0, 4, 10, 22.5, 45, 90, 180, 450, 900];
    const points: KineticRatePoint[] = substrates.map((s) => ({
      substrateConcentration: s,
      velocity: evaluateMichaelisMenten(s, trueVmax, trueKm),
    }));

    const fit = fitMichaelisMenten(points, { enzymeConcentration: enzymeConc });
    expect(fit.converged).toBe(true);
    expect(fit.vmax).toBeCloseTo(trueVmax, 8);
    expect(fit.km).toBeCloseTo(trueKm, 8);
    expect(fit.vmaxOverKm).toBeCloseTo(trueVmax / trueKm, 8);
    expect(fit.kcat).not.toBeNull();
    expect(fit.kcat!).toBeCloseTo(8000, 6);
    expect(fit.kcatOverKm).not.toBeNull();
    expect(fit.kcatOverKm!).toBeCloseTo(8000 / 45, 6);
    expect(fit.rSquared).toBeGreaterThan(0.999999999);

    const fitWithoutEnzyme = fitMichaelisMenten(points);
    expect(fitWithoutEnzyme.kcat).toBeNull();
    expect(fitWithoutEnzyme.kcatOverKm).toBeNull();
    expect(fitWithoutEnzyme.vmax).toBeCloseTo(trueVmax, 8);
  });

  it("outperforms double-reciprocal Lineweaver-Burk OLS under homoscedastic experimental noise", () => {
    const trueVmax = 100;
    const trueKm = 30;
    // Realistic homoscedastic experimental perturbations (+/- 1.2 rate units)
    const substrates = [2, 4, 8, 15, 30, 60, 120, 240, 360];
    const noise = [1.1, -0.9, 1.2, -1.0, 0.8, -1.1, 0.9, -0.7, 0.6];
    const points: KineticRatePoint[] = substrates.map((s, idx) => ({
      substrateConcentration: s,
      velocity: evaluateMichaelisMenten(s, trueVmax, trueKm) + noise[idx],
    }));

    // Classic Lineweaver-Burk OLS: 1/v = (Km/Vmax)*(1/[S]) + 1/Vmax
    const n = points.length;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (const pt of points) {
      const x = 1 / pt.substrateConcentration;
      const y = 1 / pt.velocity;
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const lbSlope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const lbIntercept = (sy - lbSlope * sx) / n;
    const lbVmax = 1 / lbIntercept;
    const lbKm = lbSlope * lbVmax;
    const lbRss = points.reduce((acc, pt) => {
      const err =
        pt.velocity - evaluateMichaelisMenten(pt.substrateConcentration, lbVmax, lbKm);
      return acc + err * err;
    }, 0);

    const gnFit = fitMichaelisMenten(points);
    expect(gnFit.converged).toBe(true);
    expect(gnFit.rss).toBeLessThan(lbRss);
    expect(Math.abs(gnFit.km - trueKm)).toBeLessThan(Math.abs(lbKm - trueKm));
    expect(gnFit.vmax).toBeCloseTo(trueVmax, 0);
    expect(gnFit.vmaxStdErr).toBeGreaterThan(0);
    expect(gnFit.kmStdErr).toBeGreaterThan(0);
    expect(gnFit.rSquared).toBeGreaterThan(0.998);
  });

  it("fits positive cooperativity sigmoidal Hill kinetics (hemoglobin-like nHill = 2.8)", () => {
    const trueVmax = 85;
    const trueKHalf = 26;
    const trueNHill = 2.8;
    const substrates = [0, 5, 10, 16, 22, 26, 32, 45, 70, 120, 250];
    const points: KineticRatePoint[] = substrates.map((s) => ({
      substrateConcentration: s,
      velocity: evaluateHillEquation(s, trueVmax, trueKHalf, trueNHill),
    }));

    const hill = fitHillEquation(points, { enzymeConcentration: 0.5 });
    expect(hill.converged).toBe(true);
    expect(hill.vmax).toBeCloseTo(trueVmax, 7);
    expect(hill.kHalf).toBeCloseTo(trueKHalf, 7);
    expect(hill.nHill).toBeCloseTo(trueNHill, 7);
    expect(hill.kdApparent).toBeCloseTo(Math.pow(trueKHalf, trueNHill), 3);
    expect(hill.cooperativity).toBe("positive");
    expect(hill.kcat).toBeCloseTo(170, 6);
    expect(hill.rSquared).toBeGreaterThan(0.99999999);
  });

  it("distinguishes negative cooperativity (nHill < 1) from non-cooperative hyperbolic saturation (nHill = 1)", () => {
    const negSubstrates = [0.5, 2, 5, 15, 45, 135, 400, 1200, 3600];
    const negPoints: KineticRatePoint[] = negSubstrates.map((s) => ({
      substrateConcentration: s,
      velocity: evaluateHillEquation(s, 60, 15, 0.55),
    }));

    const negFit = fitHillEquation(negPoints);
    expect(negFit.converged).toBe(true);
    expect(negFit.nHill).toBeCloseTo(0.55, 6);
    expect(negFit.kHalf).toBeCloseTo(15, 5);
    expect(negFit.vmax).toBeCloseTo(60, 5);
    expect(negFit.cooperativity).toBe("negative");

    const nonCoopSubstrates = [3, 10, 20, 30, 60, 120, 300];
    const nonCoopPoints: KineticRatePoint[] = nonCoopSubstrates.map((s) => ({
      substrateConcentration: s,
      velocity: evaluateMichaelisMenten(s, 95, 30),
    }));

    const nonCoopFit = fitHillEquation(nonCoopPoints);
    expect(nonCoopFit.converged).toBe(true);
    expect(nonCoopFit.nHill).toBeCloseTo(1.0, 6);
    expect(nonCoopFit.kHalf).toBeCloseTo(30, 6);
    expect(nonCoopFit.vmax).toBeCloseTo(95, 6);
    expect(nonCoopFit.cooperativity).toBe("non-cooperative");
  });

  it("classifies competitive inhibition and recovers Vmax, Km, and Ki", () => {
    const vmax = 200;
    const km = 25;
    const ki = 12;
    const substrates = [5, 12.5, 25, 50, 100, 250, 500];
    const inhibitorLevels = [0, 15, 45];

    const curves: InhibitionCurve[] = inhibitorLevels.map((inh) => ({
      inhibitorConcentration: inh,
      points: substrates.map((s) => ({
        substrateConcentration: s,
        velocity: evaluateInhibitedVelocity(s, inh, { vmax, km, ki, kiPrime: null }),
      })),
    }));

    const result = classifyInhibitionMode(curves);
    expect(result.mode).toBe("competitive");
    expect(result.vmax).toBeCloseTo(vmax, 6);
    expect(result.km).toBeCloseTo(km, 6);
    expect(result.ki).not.toBeNull();
    expect(result.ki!).toBeCloseTo(ki, 6);
    expect(result.kiPrime).toBeNull();
    expect(result.alpha).toBeNull();
    expect(result.rSquared).toBeGreaterThan(0.9999999);

    // Apparent Vmax stays constant while apparent Km increases linearly as Km*(1 + [I]/Ki)
    expect(result.diagnostics.vmaxRatioAtMaxInhibitor).toBeCloseTo(1.0, 5);
    expect(result.diagnostics.kmRatioAtMaxInhibitor).toBeCloseTo(1 + 45 / 12, 5);
  });

  it("classifies uncompetitive inhibition with proportional decrease in apparent Vmax and Km", () => {
    const vmax = 150;
    const km = 40;
    const kiPrime = 25;
    const substrates = [5, 15, 40, 80, 160, 320, 640];

    const control: KineticRatePoint[] = substrates.map((s) => ({
      substrateConcentration: s,
      velocity: evaluateInhibitedVelocity(s, 0, { vmax, km, ki: null, kiPrime }),
    }));
    const inhibited: InhibitionCurve[] = [20, 60].map((inh) => ({
      inhibitorConcentration: inh,
      points: substrates.map((s) => ({
        substrateConcentration: s,
        velocity: evaluateInhibitedVelocity(s, inh, { vmax, km, ki: null, kiPrime }),
      })),
    }));

    const result = classifyInhibitionMode({ control, inhibited });
    expect(result.mode).toBe("uncompetitive");
    expect(result.vmax).toBeCloseTo(vmax, 6);
    expect(result.km).toBeCloseTo(km, 6);
    expect(result.ki).toBeNull();
    expect(result.kiPrime).not.toBeNull();
    expect(result.kiPrime!).toBeCloseTo(kiPrime, 6);
    expect(result.alpha).toBeNull();

    // Parallel Lineweaver-Burk signature: Vmax_app / Km_app is invariant across [I]
    const controlSlopeInv = result.apparentCurves[0].vmaxOverKmApparent;
    for (const curve of result.apparentCurves) {
      expect(curve.vmaxOverKmApparent).toBeCloseTo(controlSlopeInv, 5);
    }
  });

  it("classifies pure noncompetitive inhibition (Ki = Ki', alpha = 1) over 4-parameter mixed model via AICc", () => {
    const vmax = 100;
    const km = 18;
    const ki = 20;
    const substrates = [3, 9, 18, 36, 90, 180, 360];

    const curves: InhibitionCurve[] = [0, 10, 30].map((inh) => ({
      inhibitorConcentration: inh,
      points: substrates.map((s) => ({
        substrateConcentration: s,
        velocity: evaluateInhibitedVelocity(s, inh, {
          vmax,
          km,
          ki,
          kiPrime: ki,
        }),
      })),
    }));

    const result = classifyInhibitionMode(curves);
    expect(result.mode).toBe("noncompetitive");
    expect(result.vmax).toBeCloseTo(vmax, 6);
    expect(result.km).toBeCloseTo(km, 6);
    expect(result.ki).toBeCloseTo(ki, 6);
    expect(result.kiPrime).toBeCloseTo(ki, 6);
    expect(result.alpha).toBe(1);
    expect(result.diagnostics.kmRatioAtMaxInhibitor).toBeCloseTo(1.0, 5);
    expect(result.diagnostics.vmaxRatioAtMaxInhibitor).toBeCloseTo(
      1 / (1 + 30 / 20),
      5,
    );
  });

  it("classifies mixed inhibition for both alpha > 1 (E-favoring) and alpha < 1 (ES-favoring) regimes", () => {
    const substrates = [4, 10, 20, 40, 80, 160, 320];

    // Regime A: alpha = Ki'/Ki = 32/8 = 4.0 (preferential binding to free enzyme E)
    const controlA = substrates.map((s) => ({
      substrateConcentration: s,
      velocity: evaluateInhibitedVelocity(s, 0, {
        vmax: 180,
        km: 20,
        ki: 8,
        kiPrime: 32,
      }),
    }));
    const inhibitedA: InhibitionCurve[] = [12, 36].map((inh) => ({
      inhibitorConcentration: inh,
      points: substrates.map((s) => ({
        substrateConcentration: s,
        velocity: evaluateInhibitedVelocity(s, inh, {
          vmax: 180,
          km: 20,
          ki: 8,
          kiPrime: 32,
        }),
      })),
    }));

    const resA = classifyInhibitionMode({ control: controlA, inhibited: inhibitedA });
    expect(resA.mode).toBe("mixed");
    expect(resA.vmax).toBeCloseTo(180, 5);
    expect(resA.km).toBeCloseTo(20, 5);
    expect(resA.ki!).toBeCloseTo(8, 5);
    expect(resA.kiPrime!).toBeCloseTo(32, 5);
    expect(resA.alpha!).toBeCloseTo(4.0, 5);

    // Regime B: alpha = Ki'/Ki = 15/60 = 0.25 (preferential binding to ES complex)
    const curvesB: InhibitionCurve[] = [0, 15, 45].map((inh) => ({
      inhibitorConcentration: inh,
      points: substrates.map((s) => ({
        substrateConcentration: s,
        velocity: evaluateInhibitedVelocity(s, inh, {
          vmax: 140,
          km: 35,
          ki: 60,
          kiPrime: 15,
        }),
      })),
    }));

    const resB = classifyInhibitionMode(curvesB);
    expect(resB.mode).toBe("mixed");
    expect(resB.ki!).toBeCloseTo(60, 5);
    expect(resB.kiPrime!).toBeCloseTo(15, 5);
    expect(resB.alpha!).toBeCloseTo(0.25, 5);

    const totalAkaikeWeight = resB.modelRankings.reduce(
      (sum, m) => sum + m.akaikeWeight,
      0,
    );
    expect(totalAkaikeWeight).toBeCloseTo(1.0, 10);
  });

  it("enforces physical domain bounds and parameter identifiability guards", () => {
    expect(() =>
      fitMichaelisMenten([{ substrateConcentration: 10, velocity: 5 }]),
    ).toThrow(/at least 2/);

    expect(() =>
      fitMichaelisMenten([
        { substrateConcentration: -1, velocity: 5 },
        { substrateConcentration: 10, velocity: 15 },
      ]),
    ).toThrow(/substrateConcentration/);

    expect(() =>
      fitMichaelisMenten(
        [
          { substrateConcentration: 5, velocity: 10 },
          { substrateConcentration: 20, velocity: 25 },
        ],
        { enzymeConcentration: 0 },
      ),
    ).toThrow(/enzymeConcentration/);

    expect(() =>
      fitHillEquation([
        { substrateConcentration: 5, velocity: 10 },
        { substrateConcentration: 20, velocity: 25 },
      ]),
    ).toThrow(/at least 3/);

    expect(() =>
      classifyInhibitionMode([
        {
          inhibitorConcentration: 10,
          points: [
            { substrateConcentration: 5, velocity: 10 },
            { substrateConcentration: 20, velocity: 25 },
            { substrateConcentration: 50, velocity: 35 },
          ],
        },
      ]),
    ).toThrow(/control curve/);
  });
});
