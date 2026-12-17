import { describe, expect, it } from "vitest";
import {
  analyzeSternVolmerQuenching,
  computeBiExponentialLifetimeMetrics,
  fitMonoExponentialTcspcTail,
} from "./plSternVolmerTcspcDecay.js";

describe("plSternVolmerTcspcDecay", () => {
  it("extracts K_SV and bimolecular k_q for purely dynamic collisional quenching", () => {
    // K_SV = 50 M^-1, tau0 = 10 ns -> k_q = 5.0e9 M^-1 s^-1
    const res = analyzeSternVolmerQuenching({
      tau0Ns: 10,
      points: [
        { quencherM: 0, intensity: 1000, lifetimeNs: 10 },
        { quencherM: 0.01, intensity: 1000 / 1.5, lifetimeNs: 10 / 1.5 },
        { quencherM: 0.02, intensity: 1000 / 2.0, lifetimeNs: 10 / 2.0 },
        { quencherM: 0.04, intensity: 1000 / 3.0, lifetimeNs: 10 / 3.0 },
      ],
    });
    expect(res.kSvPerM).toBeCloseTo(50, 6);
    expect(res.kqPerMPerSec).toBeCloseTo(5.0e9, -3);
    expect(res.rSquared).toBeCloseTo(1, 8);
    expect(res.mechanism).toBe("dynamic_collisional");
  });

  it("identifies static ground-state complexation when tau0/tau stays constant (~1)", () => {
    const res = analyzeSternVolmerQuenching({
      points: [
        { quencherM: 0, intensity: 500, lifetimeNs: 8.0 },
        { quencherM: 0.005, intensity: 500 / 1.4, lifetimeNs: 8.0 },
        { quencherM: 0.01, intensity: 500 / 1.8, lifetimeNs: 7.99 },
        { quencherM: 0.02, intensity: 500 / 2.6, lifetimeNs: 8.01 },
      ],
    });
    expect(res.kSvPerM).toBeCloseTo(80, 4);
    expect(res.lifetimeSlopeKDPerM ?? 0).toBeLessThan(1);
    expect(res.mechanism).toBe("static_ground_state");
  });

  it("detects combined dynamic + static upward curvature and recovers K_S", () => {
    // K_D = 20 M^-1, K_S = 30 M^-1 -> I0/I = (1 + 20[Q])(1 + 30[Q])
    const concs = [0, 0.01, 0.02, 0.04, 0.06];
    const points = concs.map((q) => ({
      quencherM: q,
      intensity: 1000 / ((1 + 20 * q) * (1 + 30 * q)),
      lifetimeNs: 12 / (1 + 20 * q),
    }));
    const res = analyzeSternVolmerQuenching({ points });
    expect(res.lifetimeSlopeKDPerM).toBeCloseTo(20, 5);
    expect(res.staticKSPerM).toBeCloseTo(30, 5);
    expect(res.mechanism).toBe("combined_upward_curvature");
  });

  it("flags apparent super-diffusional k_q > 2e10 M^-1 s^-1 when steady-state only data are supplied", () => {
    // K_SV = 500 M^-1 with tau0 = 2 ns -> apparent k_q = 2.5e11 M^-1 s^-1
    const res = analyzeSternVolmerQuenching({
      tau0Ns: 2,
      points: [
        { quencherM: 0, intensity: 800 },
        { quencherM: 0.002, intensity: 400 },
        { quencherM: 0.004, intensity: 800 / 3 },
      ],
    });
    expect(res.kqPerMPerSec).toBeCloseTo(2.5e11, -5);
    expect(res.mechanism).toBe("apparent_super_diffusional_static");
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("computes amplitude-weighted vs intensity-weighted bi-exponential lifetimes and k_r / k_nr", () => {
    // A1 = 0.8, tau1 = 2 ns (area 1.6); A2 = 0.2, tau2 = 10 ns (area 2.0)
    // tau_amp = 3.6 / 1.0 = 3.6 ns; tau_int = (1.6*2 + 2.0*10) / 3.6 = 23.2 / 3.6 = 6.4444 ns
    const res = computeBiExponentialLifetimeMetrics({
      a1: 0.8,
      tau1Ns: 2,
      a2: 0.2,
      tau2Ns: 10,
      quantumYield: 0.72,
    });
    expect(res.amplitudeAverageTauNs).toBeCloseTo(3.6, 8);
    expect(res.intensityAverageTauNs).toBeCloseTo(23.2 / 3.6, 8);
    expect(res.fractionalIntensity2).toBeCloseTo(2.0 / 3.6, 8);
    // k_r = 0.72 / 3.6e-9 = 2.0e8 s^-1; k_nr = 0.28 / 3.6e-9 = 7.7778e7 s^-1
    expect(res.radiativeRatePerSec).toBeCloseTo(2.0e8, -2);
    expect(res.nonRadiativeRatePerSec).toBeCloseTo(0.28 / 3.6e-9, -2);
  });

  it("reduces to identical amplitude and intensity lifetimes when tau1 === tau2", () => {
    const res = computeBiExponentialLifetimeMetrics({
      a1: 3,
      tau1Ns: 5.5,
      a2: 7,
      tau2Ns: 5.5,
    });
    expect(res.amplitudeAverageTauNs).toBeCloseTo(5.5, 10);
    expect(res.intensityAverageTauNs).toBeCloseTo(5.5, 10);
  });

  it("fits mono-exponential TCSPC photon decay with background subtraction", () => {
    const trace = [0, 2, 4, 6, 8, 10, 12].map((t) => ({
      timeNs: t,
      counts: 4000 * Math.exp(-t / 4.5) + 25,
    }));
    const fit = fitMonoExponentialTcspcTail(trace, 25);
    expect(fit.tauNs).toBeCloseTo(4.5, 6);
    expect(fit.amplitude).toBeCloseTo(4000, 3);
    expect(fit.rSquared).toBeCloseTo(1, 8);
  });

  it("rejects invalid inputs deterministically", () => {
    expect(() =>
      analyzeSternVolmerQuenching({
        points: [
          { quencherM: 0, intensity: 100 },
          { quencherM: 0.1, intensity: 50 },
        ],
      })
    ).toThrow(/at least 3/);
    expect(() =>
      computeBiExponentialLifetimeMetrics({
        a1: 1,
        tau1Ns: 4,
        a2: 1,
        tau2Ns: 8,
        quantumYield: 1.2,
      })
    ).toThrow(/Quantum yield/);
  });
});
