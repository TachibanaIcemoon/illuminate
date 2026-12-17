import { describe, expect, it } from "vitest";
import {
  computeAlsBaseline,
  computeAnalyticalPeakArea,
  deconvolveOverlappingPeaks,
  evaluatePeakProfile,
  evaluateSignalToNoiseLodLoq,
} from "./spectralDeconvolutionAls.js";

function deterministicNoise(length: number, seed: number, sigma: number): number[] {
  let state = seed >>> 0;
  const nextU = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Array<number>(length);
  for (let i = 0; i < length; i += 2) {
    const u1 = Math.max(nextU(), 1e-12);
    const u2 = nextU();
    const r = sigma * Math.sqrt(-2 * Math.log(u1));
    out[i] = r * Math.cos(2 * Math.PI * u2);
    if (i + 1 < length) {
      out[i + 1] = r * Math.sin(2 * Math.PI * u2);
    }
  }
  return out;
}

describe("spectralDeconvolutionAls numerical engine", () => {
  it("1. solves the exact pentadiagonal Whittaker-ALS linear system (W + λ DᵀD) z = W y and preserves exact linear baselines", () => {
    // Part A: Any pure straight line y_i = a + b*i satisfies D y = 0, so z must equal y to machine precision
    const linearY = Array.from({ length: 80 }, (_, i) => 12.5 - 0.37 * i);
    const linearAls = computeAlsBaseline(linearY, {
      lambda: 1e4,
      asymmetryP: 0.01,
      iterations: 10,
    });
    for (let i = 0; i < linearY.length; i += 1) {
      expect(Math.abs(linearAls.baseline[i]! - linearY[i]!)).toBeLessThan(1e-9);
      expect(Math.abs(linearAls.correctedY[i]!)).toBeLessThan(1e-9);
    }

    // Part B: Verify final z and w satisfy (W + λ DᵀD) z = W y directly against dense DᵀD multiplication
    const n = 60;
    const lambda = 2500;
    const y = Array.from({ length: n }, (_, i) => {
      const base = 5 + 0.01 * i * i;
      const peak = 40 * Math.exp(-Math.pow((i - 30) / 3.2, 2));
      return base + peak;
    });
    const res = computeAlsBaseline(y, { lambda, asymmetryP: 0.01, iterations: 12 });
    const z = res.baseline;
    const w = res.weights;

    // Multiply (W + λ DᵀD) z explicitly via D = [1, -2, 1]
    const dz = new Array<number>(n - 2);
    for (let r = 0; r < n - 2; r += 1) {
      dz[r] = z[r]! - 2 * z[r + 1]! + z[r + 2]!;
    }
    const dtdz = new Array<number>(n).fill(0);
    for (let r = 0; r < n - 2; r += 1) {
      dtdz[r] = dtdz[r]! + dz[r]!;
      dtdz[r + 1] = dtdz[r + 1]! - 2 * dz[r]!;
      dtdz[r + 2] = dtdz[r + 2]! + dz[r]!;
    }

    for (let i = 0; i < n; i += 1) {
      const lhs = w[i]! * z[i]! + lambda * dtdz[i]!;
      const rhs = w[i]! * y[i]!;
      expect(Math.abs(lhs - rhs)).toBeLessThan(1e-7);
    }
  });

  it("2. recovers nonlinear curved baseline drift underneath sharp positive chromatographic peaks via ALS", () => {
    const n = 300;
    const x = Array.from({ length: n }, (_, i) => i * 0.05); // 0 .. 14.95 min
    const trueBaseline = x.map(
      (t) => 18.0 + 2.2 * t + 4.5 * Math.sin((Math.PI * t) / 14.95),
    );
    const trueSignal = x.map(
      (t) =>
        evaluatePeakProfile(t, { center: 5.2, amplitude: 135, fwhm: 0.36, eta: 0 }) +
        evaluatePeakProfile(t, { center: 10.4, amplitude: 92, fwhm: 0.42, eta: 0.3 }),
    );
    const rawY = x.map((_, i) => trueBaseline[i]! + trueSignal[i]!);

    const als = computeAlsBaseline(rawY, {
      lambda: 2.5e4,
      asymmetryP: 0.001,
      iterations: 12,
    });

    // Baseline RMSE across the entire spectrum (including underneath peaks) should be < 0.6 mAU
    let sumSqBaseErr = 0;
    for (let i = 0; i < n; i += 1) {
      const err = als.baseline[i]! - trueBaseline[i]!;
      sumSqBaseErr += err * err;
    }
    const baselineRmse = Math.sqrt(sumSqBaseErr / n);
    expect(baselineRmse).toBeLessThan(0.6);

    // Recovered peak apex heights in correctedY must be within 1% of true peak heights
    const maxPeak1 = Math.max(...als.correctedY.slice(90, 120));
    const maxPeak2 = Math.max(...als.correctedY.slice(195, 225));
    expect(Math.abs(maxPeak1 - 135) / 135).toBeLessThan(0.01);
    expect(Math.abs(maxPeak2 - 92) / 92).toBeLessThan(0.01);
  });

  it("3. matches analytical peak area formulas against fine numerical trapezoidal quadrature for Gaussian, Lorentzian, and Pseudo-Voigt profiles", () => {
    const cases = [
      { amplitude: 84.5, fwhm: 0.48, eta: 0.0 }, // Gaussian
      { amplitude: 62.0, fwhm: 0.35, eta: 1.0 }, // Lorentzian
      { amplitude: 110.0, fwhm: 0.52, eta: 0.42 }, // Pseudo-Voigt
    ];

    for (const c of cases) {
      const analytical = computeAnalyticalPeakArea(c.amplitude, c.fwhm, c.eta);
      // Integrate over [-250 * FWHM, +250 * FWHM] so Lorentzian 1/x² wing truncation is < 0.08%
      const halfSpan = 250 * c.fwhm;
      const steps = 80000;
      const dx = (2 * halfSpan) / steps;
      let numerical = 0;
      for (let i = 0; i <= steps; i += 1) {
        const xv = -halfSpan + i * dx;
        const yv = evaluatePeakProfile(xv, { center: 0, ...c });
        numerical += i === 0 || i === steps ? 0.5 * yv * dx : yv * dx;
      }
      const relErr = Math.abs(analytical - numerical) / analytical;
      expect(relErr).toBeLessThan(0.0015);
    }
  });

  it("4. auto-detects and deconvolves two overlapping Gaussian peaks (Δx = 0.95 FWHM < 1.2 FWHM) with < 1% area error when initialCenters is omitted", () => {
    const x = Array.from({ length: 241 }, (_, i) => 2.0 + i * 0.02); // 2.0 .. 6.8
    const p1 = { center: 4.0, amplitude: 120.0, fwhm: 0.6, eta: 0 };
    const p2 = { center: 4.57, amplitude: 82.0, fwhm: 0.6, eta: 0 }; // Δx = 0.57 = 0.95 * FWHM!
    const trueArea1 = computeAnalyticalPeakArea(p1.amplitude, p1.fwhm, 0);
    const trueArea2 = computeAnalyticalPeakArea(p2.amplitude, p2.fwhm, 0);

    const y = x.map((xv) => evaluatePeakProfile(xv, p1) + evaluatePeakProfile(xv, p2));

    const result = deconvolveOverlappingPeaks(x, y, {
      profile: "gaussian",
    });

    expect(result.peaks).toHaveLength(2);
    expect(result.rSquared).toBeGreaterThan(0.9999);

    const [fit1, fit2] = result.peaks;
    expect(Math.abs(fit1!.center - p1.center)).toBeLessThan(0.005);
    expect(Math.abs(fit2!.center - p2.center)).toBeLessThan(0.005);

    const areaErr1 = Math.abs(fit1!.area - trueArea1) / trueArea1;
    const areaErr2 = Math.abs(fit2!.area - trueArea2) / trueArea2;
    expect(areaErr1).toBeLessThan(0.01); // < 1% (strictly < 3% target)
    expect(areaErr2).toBeLessThan(0.01);
    expect(fit1!.areaPercent + fit2!.areaPercent).toBeCloseTo(100, 6);
  });

  it("5. deconvolves two overlapping Pseudo-Voigt peaks (Δx = 0.93 FWHM < 1.2 FWHM) with distinct Lorentzian fractions η and < 3% area error", () => {
    const x = Array.from({ length: 241 }, (_, i) => 928.0 + i * 0.05); // 928 .. 940 eV
    const p1 = { center: 932.4, amplitude: 850.0, fwhm: 1.4, eta: 0.25 };
    const p2 = { center: 933.72, amplitude: 560.0, fwhm: 1.44, eta: 0.58 }; // Δx = 1.32 ≈ 0.93 FWHM
    const trueArea1 = computeAnalyticalPeakArea(p1.amplitude, p1.fwhm, p1.eta);
    const trueArea2 = computeAnalyticalPeakArea(p2.amplitude, p2.fwhm, p2.eta);

    const y = x.map((xv) => evaluatePeakProfile(xv, p1) + evaluatePeakProfile(xv, p2));

    const result = deconvolveOverlappingPeaks(x, y, {
      profile: "pseudo-voigt",
    });

    expect(result.peaks).toHaveLength(2);
    expect(result.rSquared).toBeGreaterThan(0.9999);

    const [fit1, fit2] = result.peaks;
    const areaErr1 = Math.abs(fit1!.area - trueArea1) / trueArea1;
    const areaErr2 = Math.abs(fit2!.area - trueArea2) / trueArea2;
    expect(areaErr1).toBeLessThan(0.025);
    expect(areaErr2).toBeLessThan(0.025);
    expect(Math.abs(fit1!.eta - p1.eta)).toBeLessThan(0.04);
    expect(Math.abs(fit2!.eta - p2.eta)).toBeLessThan(0.04);
  });

  it("6. auto-detects a pure hidden shoulder inflection (Δx = 0.88 FWHM with ONLY ONE local maximum in y) via -d²y/dx² and recovers both peak areas within < 3%", () => {
    const x = Array.from({ length: 241 }, (_, i) => 1640 + i * 0.5); // 1640 .. 1760 cm-1
    const p1 = { center: 1685.0, amplitude: 1.0, fwhm: 12.0, eta: 0.2 };
    const p2 = { center: 1695.56, amplitude: 0.54, fwhm: 12.0, eta: 0.2 }; // Δx = 10.56 = 0.88 * FWHM!
    const y = x.map((xv) => evaluatePeakProfile(xv, p1) + evaluatePeakProfile(xv, p2));

    // Confirm y(x) genuinely has ONLY ONE local maximum (monotonic shoulder on the right!)
    let rawLocalMaxima = 0;
    for (let i = 1; i < y.length - 1; i += 1) {
      if (y[i]! > y[i - 1]! && y[i]! > y[i + 1]!) {
        rawLocalMaxima += 1;
      }
    }
    expect(rawLocalMaxima).toBe(1);

    // Despite zero valley in y(x), auto-seeding must discover the hidden shoulder!
    const result = deconvolveOverlappingPeaks(x, y, {
      profile: "pseudo-voigt",
    });

    expect(result.peaks).toHaveLength(2);
    const trueArea1 = computeAnalyticalPeakArea(p1.amplitude, p1.fwhm, p1.eta);
    const trueArea2 = computeAnalyticalPeakArea(p2.amplitude, p2.fwhm, p2.eta);

    expect(Math.abs(result.peaks[0]!.area - trueArea1) / trueArea1).toBeLessThan(0.025);
    expect(Math.abs(result.peaks[1]!.area - trueArea2) / trueArea2).toBeLessThan(0.025);
  });

  it("7. recovers overlapping Pseudo-Voigt peak areas within < 3% on a drifted + noisy chromatogram via integrated ALS + deconvolution", () => {
    const n = 401;
    const x = Array.from({ length: n }, (_, i) => 2.0 + i * 0.03); // 2.0 .. 14.0 min
    const noise = deterministicNoise(n, 9918273, 0.035);
    const p1 = { center: 7.4, amplitude: 110.0, fwhm: 0.36, eta: 0.22 };
    const p2 = { center: 7.78, amplitude: 74.0, fwhm: 0.36, eta: 0.28 }; // Δx = 0.38 = 1.055 FWHM < 1.2 FWHM

    const rawY = x.map((t, i) => {
      const dt = t - 2.0;
      const drift = 10.0 + 1.4 * dt + 2.5 * Math.sin((Math.PI * dt) / 12.0);
      return drift + evaluatePeakProfile(t, p1) + evaluatePeakProfile(t, p2) + noise[i]!;
    });

    const result = deconvolveOverlappingPeaks(x, rawY, {
      profile: "pseudo-voigt",
      subtractAlsBaseline: true,
      alsOptions: { lambda: 3e5, asymmetryP: 0.0006, iterations: 12 },
    });

    expect(result.baseline).toBeDefined();
    expect(result.peaks).toHaveLength(2);
    expect(result.rSquared).toBeGreaterThan(0.998);

    const trueArea1 = computeAnalyticalPeakArea(p1.amplitude, p1.fwhm, p1.eta);
    const trueArea2 = computeAnalyticalPeakArea(p2.amplitude, p2.fwhm, p2.eta);
    expect(Math.abs(result.peaks[0]!.area - trueArea1) / trueArea1).toBeLessThan(0.03);
    expect(Math.abs(result.peaks[1]!.area - trueArea2) / trueArea2).toBeLessThan(0.03);
  });

  it("8. handles pure Lorentzian profile on descending spectroscopy x-grids (e.g. FTIR / NMR) while preserving input point order", () => {
    // Descending wavenumber axis: 1760 -> 1640 cm-1
    const x = Array.from({ length: 241 }, (_, i) => 1760 - i * 0.5);
    const p1 = { center: 1682.0, amplitude: 0.9, fwhm: 10.0, eta: 1.0 };
    const p2 = { center: 1712.0, amplitude: 0.65, fwhm: 12.0, eta: 1.0 };
    const y = x.map((wn) => evaluatePeakProfile(wn, p1) + evaluatePeakProfile(wn, p2));

    const result = deconvolveOverlappingPeaks(x, y, {
      profile: "lorentzian",
    });

    expect(result.peaks).toHaveLength(2);
    expect(result.peaks[0]!.eta).toBe(1);
    expect(result.peaks[1]!.eta).toBe(1);
    expect(result.rSquared).toBeGreaterThan(0.9999);

    // Verify reconstructedY aligns with descending x (index 0 is 1760 cm-1, near baseline)
    expect(result.reconstructedY[0]!).toBeCloseTo(y[0]!, 4);
    const idxAt1682 = x.findIndex((wn) => wn === 1682.0);
    expect(result.reconstructedY[idxAt1682]!).toBeCloseTo(y[idxAt1682]!, 4);
  });

  it("9. computes exact baseline RMS noise, peak SNR, and ICH Q2 LOD (3.3σ/S) & LOQ (10σ/S) over a specified noise window", () => {
    const n = 200;
    const x = Array.from({ length: n }, (_, i) => i * 0.05); // 0 .. 9.95 min
    const noise = deterministicNoise(n, 424242, 0.25);
    const y = x.map(
      (t, i) =>
        noise[i]! +
        evaluatePeakProfile(t, { center: 6.0, amplitude: 50.0, fwhm: 0.35, eta: 0 }) +
        evaluatePeakProfile(t, { center: 7.8, amplitude: 1.35, fwhm: 0.35, eta: 0 }),
    );

    const calibrationSlope = 165.0; // mAU / mM
    const evalRes = evaluateSignalToNoiseLodLoq({
      x,
      y,
      noiseWindow: [0.2, 3.5],
      calibrationSlope,
      peaks: [
        { center: 6.0, amplitude: 50.0, label: "Main Product" },
        { center: 7.8, amplitude: 1.35, label: "Trace Impurity" },
      ],
    });

    expect(evalRes.noiseMethod).toBe("window");
    expect(evalRes.sigmaNoise).toBeGreaterThan(0.2);
    expect(evalRes.sigmaNoise).toBeLessThan(0.31);

    // Exact ICH Q2 identities
    expect(evalRes.snr).toBeCloseTo(50.0 / evalRes.sigmaNoise, 8);
    expect(evalRes.signalLod).toBeCloseTo(3.3 * evalRes.sigmaNoise, 8);
    expect(evalRes.signalLoq).toBeCloseTo(10.0 * evalRes.sigmaNoise, 8);
    expect(evalRes.lod).toBeCloseTo((3.3 * evalRes.sigmaNoise) / calibrationSlope, 8);
    expect(evalRes.loq).toBeCloseTo((10.0 * evalRes.sigmaNoise) / calibrationSlope, 8);

    // Main peak (SNR ~ 200) is quantifiable (>= LOQ); trace impurity (SNR ~ 5.4) is detectable (>= LOD) but < LOQ
    expect(evalRes.peakEvaluations[0]!.aboveLod).toBe(true);
    expect(evalRes.peakEvaluations[0]!.aboveLoq).toBe(true);
    expect(evalRes.peakEvaluations[1]!.aboveLod).toBe(true);
    expect(evalRes.peakEvaluations[1]!.aboveLoq).toBe(false);
  });

  it("10. estimates unbiased baseline RMS noise from quietest 15% quantile segments when noiseWindow is omitted and returns null LOD/LOQ without slope", () => {
    const n = 320;
    const x = Array.from({ length: n }, (_, i) => i * 0.04);
    const trueSigma = 0.4;
    const noise = deterministicNoise(n, 777123, trueSigma);
    const y = x.map(
      (t, i) =>
        noise[i]! +
        evaluatePeakProfile(t, { center: 3.2, amplitude: 180.0, fwhm: 0.65, eta: 0.4 }) +
        evaluatePeakProfile(t, { center: 6.5, amplitude: 240.0, fwhm: 0.75, eta: 0.3 }) +
        evaluatePeakProfile(t, { center: 9.8, amplitude: 130.0, fwhm: 0.55, eta: 0.2 }),
    );

    const autoNoise = evaluateSignalToNoiseLodLoq({ x, y });
    expect(autoNoise.noiseMethod).toBe("quietest_quantile_segments");
    // Uncontaminated by the 3 huge peaks (heights 130..240), estimated σ stays close to 0.40
    expect(autoNoise.sigmaNoise).toBeGreaterThan(0.28);
    expect(autoNoise.sigmaNoise).toBeLessThan(0.52);
    expect(autoNoise.lod).toBeNull();
    expect(autoNoise.loq).toBeNull();
  });
});
