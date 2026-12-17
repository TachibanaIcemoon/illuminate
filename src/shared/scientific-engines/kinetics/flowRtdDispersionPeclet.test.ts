import { describe, expect, it } from "vitest";
import {
  analyzeFlowRtd,
  closedVesselSigmaTheta2FromPeclet,
  evaluateInverseGaussianRtdE,
  evaluateOpenAxialDispersionE,
  evaluateTanksInSeriesE,
  openVesselSigmaTheta2FromPeclet,
  solveClosedVesselPeclet,
  solveOpenVesselPeclet,
} from "./flowRtdDispersionPeclet.js";

describe("flowRtdDispersionPeclet reaction-engineering RTD engine", () => {
  it("normalizes an ideal CSTR pulse tracer response recovering E(t), F(t), tMean, sigma2, skewness=2, N=1, and mass balance", () => {
    const tau = 12.0; // s
    const reactorVolume = 0.6; // L
    const volumetricFlowRate = 0.05; // L/s => tau = 12 s
    const cInit = 4.5; // mol/L => total injected tracer = C_init * V = 2.7 mol
    const injectedTracerAmount = cInit * reactorVolume;

    // Fine sampling over [0, 16 * tau] = [0, 192 s] with dt = 0.05 s
    const dt = 0.05;
    const nSteps = Math.round((16 * tau) / dt);
    const pulsePoints = Array.from({ length: nSteps + 1 }, (_, idx) => {
      const t = idx * dt;
      return { t, concentration: cInit * Math.exp(-t / tau) };
    });

    const rtd = analyzeFlowRtd(pulsePoints, {
      mode: "pulse",
      reactorVolume,
      volumetricFlowRate,
      injectedTracerAmount,
    });

    // Check composite trapezoidal normalization integral(E(t) dt) === 1
    let trapCheck = 0;
    for (let i = 0; i < rtd.times.length - 1; i += 1) {
      trapCheck += 0.5 * (rtd.eValues[i]! + rtd.eValues[i + 1]!) * (rtd.times[i + 1]! - rtd.times[i]!);
    }
    expect(trapCheck).toBeCloseTo(1.0, 12);
    expect(rtd.fValues[0]).toBe(0);
    expect(rtd.fValues[rtd.fValues.length - 1]).toBe(1);

    // Check F(tau) = 1 - 1/e
    const idxAtTau = Math.round(tau / dt);
    expect(rtd.points[idxAtTau]!.e).toBeCloseTo(Math.exp(-1) / tau, 4);
    expect(rtd.points[idxAtTau]!.f).toBeCloseTo(1 - Math.exp(-1), 4);
    expect(rtd.points[idxAtTau]!.washout).toBeCloseTo(Math.exp(-1), 4);
    expect(rtd.points[idxAtTau]!.theta).toBeCloseTo(1.0, 3);
    expect(rtd.points[idxAtTau]!.eTheta).toBeCloseTo(Math.exp(-1), 4);

    // Exact CSTR moments: tMean = tau, sigma2 = tau^2, sigmaTheta2 = 1, skewness = 2, N = 1
    expect(rtd.tMean).toBeCloseTo(tau, 2);
    expect(rtd.sigma2).toBeCloseTo(tau * tau, 1);
    expect(rtd.sigmaTheta2).toBeCloseTo(1.0, 3);
    expect(rtd.skewness).toBeCloseTo(2.0, 2);
    expect(rtd.equivalentTanksN).toBeCloseTo(1.0, 2);
    expect(rtd.integerTanksN).toBe(1);
    expect(rtd.pecletClosed).toBeLessThan(0.01);
    expect(rtd.pecletOpen).toBeCloseTo(4.0, 2); // 2/4 + 8/16 = 1

    // Diagnostics: healthy ideal CSTR with 100% tracer mass recovery, 0% dead volume, 0% bypass
    expect(rtd.diagnostics.nominalSpaceTimeTau).toBeCloseTo(12.0, 10);
    expect(rtd.diagnostics.tracerMassRecovery!).toBeCloseTo(1.0, 3);
    expect(rtd.diagnostics.deadVolumeFraction!).toBeCloseTo(0.0, 3);
    expect(rtd.diagnostics.bypassFraction).toBe(0);
    expect(rtd.diagnostics.hasDeadVolume).toBe(false);
    expect(rtd.diagnostics.hasBypass).toBe(false);
    expect(rtd.diagnostics.hasSevereTailing).toBe(false);
    expect(rtd.diagnostics.flowRegime).toBe("near_ideal_cstr");
    expect(rtd.diagnostics.anomalies).toEqual([]);
  });

  it("normalizes positive-step and washout tracer curves (with baseline offset) identically to 3-CSTR pulse moments", () => {
    const tau = 15.0; // min (3 equal CSTRs of 5 min each)
    const baseline = 12.5; // mV detector baseline
    const detectorSpan = 240.0; // mV full step height
    const dt = 0.025;
    const nSteps = Math.round((10 * tau) / dt);

    // Analytical cumulative F(t) for N = 3 equal CSTRs: F(t) = 1 - (1 + u + u^2 / 2) * exp(-u), u = 3*t/tau
    const stepPoints = Array.from({ length: nSteps + 1 }, (_, idx) => {
      const t = idx * dt;
      const u = (3 * t) / tau;
      const exactF = 1 - (1 + u + 0.5 * u * u) * Math.exp(-u);
      return { time: t, concentration: baseline + detectorSpan * exactF };
    });

    const washoutPoints = Array.from({ length: nSteps + 1 }, (_, idx) => {
      const t = idx * dt;
      const u = (3 * t) / tau;
      const exactW = (1 + u + 0.5 * u * u) * Math.exp(-u);
      return { t, c: baseline + detectorSpan * exactW };
    });

    const stepRtd = analyzeFlowRtd(stepPoints, {
      mode: "step",
      baselineConcentration: baseline,
    });
    const washoutRtd = analyzeFlowRtd(washoutPoints, {
      mode: "washout",
      baselineConcentration: baseline,
      stepConcentrationC0: detectorSpan,
    });

    const expectedSigma2 = (tau * tau) / 3; // 75 min^2
    const expectedSkewness = 2 / Math.sqrt(3); // ~1.1547005

    for (const rtd of [stepRtd, washoutRtd]) {
      expect(rtd.tMean).toBeCloseTo(tau, 2);
      expect(rtd.sigma2).toBeCloseTo(expectedSigma2, 1);
      expect(rtd.sigmaTheta2).toBeCloseTo(1 / 3, 3);
      expect(rtd.skewness).toBeCloseTo(expectedSkewness, 2);
      expect(rtd.equivalentTanksN).toBeCloseTo(3.0, 2);
      expect(rtd.integerTanksN).toBe(3);
      expect(rtd.diagnostics.bypassFraction).toBe(0);
    }

    // Check pointwise parity of differentiated step E(t) against analytical Gamma(3, tau/3) at t = tau
    const idxAtTau = Math.round(tau / dt);
    const analyticalEAtTau = evaluateTanksInSeriesE(tau, tau, 3);
    expect(stepRtd.eValues[idxAtTau]!).toBeCloseTo(analyticalEAtTau, 4);
    expect(washoutRtd.eValues[idxAtTau]!).toBeCloseTo(analyticalEAtTau, 4);
  });

  it("recovers continuous and high-N Tanks-in-Series moments and skewness = 2/sqrt(N) on non-uniform time grids", () => {
    const tau = 8.0;

    for (const nTrue of [5.5, 25]) {
      // Non-uniform quadratically stretched grid dense near peak and extending into tail
      const nGrid = 1200;
      const tMax = 5 * tau;
      const nonUniformPoints = Array.from({ length: nGrid + 1 }, (_, i) => {
        const s = i / nGrid;
        const t = tMax * (0.35 * s + 0.65 * s * s);
        return { t, concentration: evaluateTanksInSeriesE(t, tau, nTrue) };
      });

      const rtd = analyzeFlowRtd(nonUniformPoints);
      expect(rtd.tMean).toBeCloseTo(tau, 3);
      expect(rtd.sigmaTheta2).toBeCloseTo(1 / nTrue, 3);
      expect(rtd.equivalentTanksN).toBeCloseTo(nTrue, 2);
      expect(rtd.skewness).toBeCloseTo(2 / Math.sqrt(nTrue), 2);
      if (nTrue === 25) {
        expect(rtd.diagnostics.flowRegime).toBe("near_plug_flow");
        // Asymptotic closed-vessel expansion: 1/N = 2/Pe - 2/Pe^2 => Pe ≈ 2*N - 1 = 49 (within 0.1)
        expect(Math.abs(rtd.pecletClosed - 48.98)).toBeLessThan(0.15);
      } else {
        expect(rtd.diagnostics.flowRegime).toBe("axial_dispersed_flow");
      }
    }
  });

  it("solves Danckwerts closed-closed and Levenspiel open-open Peclet numbers to machine accuracy and integrates axial dispersion curves", () => {
    // Round-trip closed-closed Pe across Maclaurin small-Pe, moderate-Pe, and plug-flow high-Pe regimes
    for (const truePe of [0.0015, 0.05, 1.0, 12.5, 150.0, 5000.0]) {
      const sigmaTheta2 = closedVesselSigmaTheta2FromPeclet(truePe);
      const recoveredPe = solveClosedVesselPeclet(sigmaTheta2);
      expect(Math.abs(recoveredPe - truePe) / truePe).toBeLessThan(1e-12);
    }

    // Boundary limits for closed-closed
    expect(closedVesselSigmaTheta2FromPeclet(0)).toBe(1);
    expect(closedVesselSigmaTheta2FromPeclet(Number.POSITIVE_INFINITY)).toBe(0);
    expect(solveClosedVesselPeclet(0)).toBe(Number.POSITIVE_INFINITY);
    expect(solveClosedVesselPeclet(1)).toBe(0);
    expect(solveClosedVesselPeclet(1.45)).toBe(0);

    // Round-trip open-open Pe
    for (const truePe of [0.02, 2.0, 20.0, 2000.0]) {
      const sigmaTheta2 = openVesselSigmaTheta2FromPeclet(truePe);
      const recoveredPe = solveOpenVesselPeclet(sigmaTheta2);
      expect(Math.abs(recoveredPe - truePe) / truePe).toBeLessThan(1e-12);
    }

    // Integrate Levenspiel open-open axial dispersion curve (Pe = 40, tau = 10 s):
    // Theoretical mean = tau * (1 + 2/Pe) = 10.5 s; theoretical variance = tau^2 * (2/Pe + 8/Pe^2) = 5.5 s^2
    const tau = 10.0;
    const peOpen = 40.0;
    const dt = 0.02;
    const openCurve = Array.from({ length: 1501 }, (_, i) => {
      const t = i * dt;
      return { t, concentration: evaluateOpenAxialDispersionE(t, tau, peOpen) };
    });
    const openRtd = analyzeFlowRtd(openCurve, { boundaryCondition: "open-open" });
    expect(openRtd.normalizationIntegral).toBeCloseTo(1.0, 4);
    expect(openRtd.tMean).toBeCloseTo(tau * (1 + 2 / peOpen), 3);
    expect(openRtd.sigma2).toBeCloseTo(tau * tau * (2 / peOpen + 8 / (peOpen * peOpen)), 3);

    // Integrate first-passage Inverse-Gaussian curve (exact tMean = 10 s, exact sigmaTheta2 = 2 / Pe)
    const peIg = 80.0;
    const igCurve = Array.from({ length: 1251 }, (_, i) => {
      const t = i * dt;
      return { t, concentration: evaluateInverseGaussianRtdE(t, tau, peIg) };
    });
    const igRtd = analyzeFlowRtd(igCurve);
    expect(igRtd.tMean).toBeCloseTo(tau, 3);
    expect(igRtd.sigmaTheta2).toBeCloseTo(2 / peIg, 4);
    expect(igRtd.Pe).toBe(igRtd.pecletClosed);
    expect(igRtd.dispersionNumber).toBeCloseTo(1 / igRtd.pecletClosed, 12);
  });

  it("quantifies stagnant dead volume in a fouled packed-bed reactor from reactorVolume and volumetricFlowRate", () => {
    const reactorVolume = 200.0; // mL
    const volumetricFlowRate = 20.0; // mL/min => nominal tau = 10.0 min
    const trueDeadFraction = 0.28; // 28% fouled/inaccessible dead volume => active tMean = 7.2 min
    const activeMeanTime = (1 - trueDeadFraction) * (reactorVolume / volumetricFlowRate);

    const dt = 0.02;
    const points = Array.from({ length: 1201 }, (_, i) => {
      const t = i * dt;
      return { t, concentration: evaluateTanksInSeriesE(t, activeMeanTime, 14) };
    });

    const rtd = analyzeFlowRtd(points, {
      reactorVolume,
      volumetricFlowRate,
    });

    expect(rtd.tMean).toBeCloseTo(7.2, 3);
    expect(rtd.diagnostics.nominalSpaceTimeTau).toBeCloseTo(10.0, 10);
    expect(rtd.diagnostics.effectiveVolumeRatio!).toBeCloseTo(0.72, 3);
    expect(rtd.diagnostics.deadVolumeFraction!).toBeCloseTo(0.28, 3);
    expect(rtd.diagnostics.deadVolume!).toBeCloseTo(56.0, 2);
    expect(rtd.diagnostics.activeVolume!).toBeCloseTo(144.0, 2);
    expect(rtd.diagnostics.bypassFraction).toBe(0);
    expect(rtd.diagnostics.hasDeadVolume).toBe(true);
    expect(rtd.diagnostics.hasBypass).toBe(false);
    expect(rtd.diagnostics.flowRegime).toBe("maldistributed_bypass_or_dead_zone");
    expect(rtd.diagnostics.anomalies).toContain("dead_volume_detected");
  });

  it("orthogonally separates bimodal early channeling bypass fraction from simultaneous dead volume", () => {
    // Nominal hydraulic tau = 100 s, 25% dead volume => overall effective tMean = 75 s.
    // 20% of flow short-circuits via an early channel centered at t_b = 10 s (sigma_b = 2.0 s),
    // while 80% traverses the active packed bed centered at t_a = (75 - 0.2 * 10) / 0.8 = 91.25 s (sigma_a = 7.5 s).
    const nominalTau = 100.0;
    const trueBypass = 0.2;
    const tBypass = 10.0;
    const sigmaBypass = 2.0;
    const tActive = 91.25;
    const sigmaActive = 7.5;

    const gaussian = (t: number, mu: number, s: number): number =>
      Math.exp(-0.5 * ((t - mu) / s) ** 2) / (s * Math.sqrt(2 * Math.PI));

    const dt = 0.25;
    const bimodalPoints = Array.from({ length: 641 }, (_, i) => {
      const t = i * dt;
      const c = trueBypass * gaussian(t, tBypass, sigmaBypass) + (1 - trueBypass) * gaussian(t, tActive, sigmaActive);
      return { t, concentration: c };
    });

    const rtd = analyzeFlowRtd(bimodalPoints, {
      nominalSpaceTimeTau: nominalTau,
    });

    expect(rtd.tMean).toBeCloseTo(75.0, 2);
    expect(rtd.diagnostics.deadVolumeFraction!).toBeCloseTo(0.25, 2);
    expect(rtd.diagnostics.bypassDetectionMethod).toBe("bimodal_early_peak");
    expect(rtd.diagnostics.bypassFraction).toBeCloseTo(0.2, 2);
    expect(rtd.diagnostics.hasBypass).toBe(true);
    expect(rtd.diagnostics.hasDeadVolume).toBe(true);
    expect(rtd.diagnostics.flowRegime).toBe("maldistributed_bypass_or_dead_zone");
    expect(rtd.diagnostics.anomalies).toEqual([
      "dead_volume_detected",
      "bypass_short_circuit_detected",
    ]);
  });

  it("recovers Fogler CSTR instantaneous short-circuiting bypass F(t) = 1 - (1 - beta) * exp(-(1 - beta) * t / tau)", () => {
    const tau = 20.0; // s
    const beta = 0.3; // 30% instantaneous short-circuit bypass
    const c0 = 10.0;
    const dt = 0.05;
    const nSteps = Math.round((14 * (tau / (1 - beta))) / dt);

    // At t = 0, C(0) = beta * C0 = 3.0 > 0 (instantaneous step jump at inlet-to-outlet short circuit)
    const stepPoints = Array.from({ length: nSteps + 1 }, (_, i) => {
      const t = i * dt;
      const fExact = 1 - (1 - beta) * Math.exp((-(1 - beta) * t) / tau);
      return { t, concentration: c0 * fExact };
    });

    const rtd = analyzeFlowRtd(stepPoints, {
      mode: "step",
      nominalSpaceTimeTau: tau,
    });

    // Exact Fogler CSTR-with-bypass identities: tMean = tau, sigmaTheta2 = (1 + beta) / (1 - beta)
    expect(rtd.tMean).toBeCloseTo(tau, 1);
    expect(rtd.sigmaTheta2).toBeCloseTo((1 + beta) / (1 - beta), 2);
    expect(rtd.pecletClosed).toBe(0);
    expect(rtd.diagnostics.deadVolumeFraction!).toBeLessThan(0.01);
    expect(rtd.diagnostics.bypassDetectionMethod).toBe("cstr_excess_early_exit");
    expect(rtd.diagnostics.bypassFraction).toBeCloseTo(beta, 2);
    expect(rtd.diagnostics.hasBypass).toBe(true);
    expect(rtd.diagnostics.anomalies).toContain("bypass_short_circuit_detected");
  });

  it("diagnoses reversible tracer adsorption holdup (tMean > tau) and slow-exchange stagnant tailing", () => {
    // 1. Porous catalyst reversible tracer adsorption delaying tMean to 14.5 min vs hydraulic tau = 10.0 min
    const adsorbedPoints = Array.from({ length: 801 }, (_, i) => {
      const t = i * 0.05;
      return { t, concentration: evaluateTanksInSeriesE(t, 14.5, 10) };
    });
    const adsorbedRtd = analyzeFlowRtd(adsorbedPoints, { nominalSpaceTimeTau: 10.0 });
    expect(adsorbedRtd.diagnostics.deadVolumeFraction).toBe(0);
    expect(adsorbedRtd.diagnostics.holdUpExcessRatio!).toBeCloseTo(0.45, 2);
    expect(adsorbedRtd.diagnostics.hasExcessHoldUp).toBe(true);
    expect(adsorbedRtd.diagnostics.anomalies).toContain("tracer_holdup_exceeds_nominal_tau");

    // 2. Main dispersed bed (82% exiting near t = 6 s) exchanging slowly with a stagnant pocket (18% long exponential bleed tau_stag = 28 s)
    const tailingPoints = Array.from({ length: 2001 }, (_, i) => {
      const t = i * 0.1;
      const mainCore = 0.82 * evaluateTanksInSeriesE(t, 6.0, 20);
      const stagnantBleed = t >= 6.0 ? (0.18 / 28.0) * Math.exp(-(t - 6.0) / 28.0) : 0;
      return { t, concentration: mainCore + stagnantBleed };
    });
    const tailingRtd = analyzeFlowRtd(tailingPoints);
    expect(tailingRtd.skewness).toBeGreaterThan(3.0);
    expect(tailingRtd.diagnostics.hasSevereTailing).toBe(true);
    expect(tailingRtd.diagnostics.anomalies).toContain("severe_stagnant_tailing");
  });

  it("sorts unsorted timestamps and enforces strict domain validation on invalid RTD inputs", () => {
    // Out-of-order timestamps should sort cleanly and match pre-sorted analysis
    const unsorted = [
      { t: 4, concentration: 0.2 },
      { t: 0, concentration: 0.0 },
      { t: 2, concentration: 1.0 },
      { t: 6, concentration: 0.0 },
    ];
    const sortedRtd = analyzeFlowRtd(unsorted);
    expect(sortedRtd.times).toEqual([0, 2, 4, 6]);
    expect(sortedRtd.tMean).toBeGreaterThan(2);

    // Fewer than 3 points
    expect(() =>
      analyzeFlowRtd([
        { t: 0, concentration: 0 },
        { t: 1, concentration: 1 },
      ]),
    ).toThrow(RangeError);

    // Duplicate timestamps
    expect(() =>
      analyzeFlowRtd([
        { t: 0, concentration: 0 },
        { t: 1, concentration: 2 },
        { t: 1, concentration: 3 },
      ]),
    ).toThrow(RangeError);

    // Negative timestamp
    expect(() =>
      analyzeFlowRtd([
        { t: -0.5, concentration: 0 },
        { t: 0, concentration: 1 },
        { t: 1, concentration: 0 },
      ]),
    ).toThrow(RangeError);

    // Negative concentration without baseline
    expect(() =>
      analyzeFlowRtd([
        { t: 0, concentration: 0 },
        { t: 1, concentration: -0.1 },
        { t: 2, concentration: 1 },
      ]),
    ).toThrow(RangeError);

    // Zero tracer integral
    expect(() =>
      analyzeFlowRtd([
        { t: 0, concentration: 0 },
        { t: 1, concentration: 0 },
        { t: 2, concentration: 0 },
      ]),
    ).toThrow(RangeError);

    // Invalid Peclet / Tanks parameters
    expect(() => closedVesselSigmaTheta2FromPeclet(-1)).toThrow(RangeError);
    expect(() => openVesselSigmaTheta2FromPeclet(-0.1)).toThrow(RangeError);
    expect(() => solveClosedVesselPeclet(-0.01)).toThrow(RangeError);
    expect(() => solveOpenVesselPeclet(Number.NaN)).toThrow(RangeError);
    expect(() => evaluateTanksInSeriesE(1, 5, 0)).toThrow(RangeError);
  });
});
