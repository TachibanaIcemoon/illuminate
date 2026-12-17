/**
 * Spectral Baseline Correction (Asymmetric Least Squares), Multi-Peak Overlapping
 * Deconvolution (Gaussian / Lorentzian / Pseudo-Voigt), and Quantitative ICH Q2
 * Signal-to-Noise (SNR / LOD / LOQ) Engine.
 *
 * Pure deterministic numerical algorithms — zero external dependencies, zero mocks.
 */

export type PeakProfileType = "gaussian" | "lorentzian" | "pseudo-voigt";

export interface AlsBaselineOptions {
  /** Smoothness penalty parameter λ on second-order differences (default: 1e4). */
  readonly lambda?: number;
  /** Asymmetry weight p in (0, 1) penalizing positive residuals less than negative ones (default: 0.01). */
  readonly asymmetryP?: number;
  /** Number of iteratively reweighted Whittaker solver passes (default: 10, typical 8–12). */
  readonly iterations?: number;
}

export interface AlsBaselineResult {
  /** Smooth estimated baseline vector z solving (W + λ DᵀD) z = W y. */
  readonly baseline: number[];
  /** Baseline-subtracted signal y - z. */
  readonly correctedY: number[];
  /** Final asymmetric weight vector w_i in {p, 1 - p}. */
  readonly weights: number[];
  /** Number of ALS reweighting iterations executed. */
  readonly iterations: number;
}

export interface PeakSeedInput {
  readonly center: number;
  readonly amplitude?: number;
  readonly fwhm?: number;
  readonly eta?: number;
}

export interface DeconvolutionOptions {
  /** Peak shape basis: "gaussian" (η=0), "lorentzian" (η=1), or "pseudo-voigt" (η∈[0,1]). Default: "pseudo-voigt". */
  readonly profile?: PeakProfileType;
  /** Optional explicit initial peak centers (or full seed objects). When omitted, auto-detects local maxima & shoulder inflections. */
  readonly initialCenters?: readonly number[];
  /** Optional detailed peak seeds overriding initialCenters when supplied. */
  readonly initialSeeds?: readonly PeakSeedInput[];
  /** Maximum number of auto-detected peaks when initialCenters is omitted (default: 6). */
  readonly maxPeaks?: number;
  /** Minimum relative signal height (fraction of max Y) required for auto-detected peak/shoulder seeds (default: 0.05). */
  readonly minPeakHeightRatio?: number;
  /** Maximum damped Gauss-Newton / Levenberg-Marquardt iterations (default: 240). */
  readonly maxIterations?: number;
  /** Relative SSE convergence tolerance (default: 1e-11). */
  readonly tolerance?: number;
  /** Optional pre-deconvolution ALS baseline subtraction flag (default: false). */
  readonly subtractAlsBaseline?: boolean;
  /** Optional ALS configuration when subtractAlsBaseline is true. */
  readonly alsOptions?: AlsBaselineOptions;
}

export interface DeconvolvedPeak {
  /** Zero-based index sorted by ascending peak center. */
  readonly index: number;
  /** Fitted peak center position x₀. */
  readonly center: number;
  /** Fitted peak apex height A ≥ 0 at x = center. */
  readonly amplitude: number;
  /** Fitted Full Width at Half Maximum (FWHM) γ > 0. */
  readonly fwhm: number;
  /** Lorentzian mixing fraction η ∈ [0, 1] (0 = pure Gaussian, 1 = pure Lorentzian). */
  readonly eta: number;
  /** Profile model used during optimization. */
  readonly profile: PeakProfileType;
  /** Exact analytical integral over (-∞, +∞) of this sub-peak component. */
  readonly area: number;
  /** Percentage of total analytical peak area (0..100). */
  readonly areaPercent: number;
  /** Individual sub-peak component curve evaluated across the input x grid. */
  readonly curve: number[];
}

export interface DeconvolutionResult {
  /** Fitted sub-peaks sorted by ascending center x₀. */
  readonly peaks: DeconvolvedPeak[];
  /** Composite reconstructed spectrum ŷ(x_i) = ∑_k V_p(x_i; θ_k). */
  readonly reconstructedY: number[];
  /** Fit residuals r_i = y_target(x_i) - ŷ(x_i). */
  readonly residuals: number[];
  /** Sum of analytical areas across all fitted sub-peaks. */
  readonly totalArea: number;
  /** Final sum of squared errors ∑ r_i². */
  readonly sse: number;
  /** Root-mean-square error √(SSE / N). */
  readonly rmse: number;
  /** Coefficient of determination R² = 1 - SSE / SST. */
  readonly rSquared: number;
  /** Optimization iterations performed. */
  readonly iterations: number;
  /** Whether optimization satisfied step/SSE convergence criteria. */
  readonly converged: boolean;
  /** Optional ALS baseline if subtractAlsBaseline was requested. */
  readonly baseline?: number[];
}

export type NoiseWindowSpec =
  | readonly [number, number]
  | {
      readonly startX: number;
      readonly endX: number;
    };

export interface PeakSnrInput {
  readonly center?: number;
  readonly amplitude: number;
  readonly label?: string;
}

export interface SignalToNoiseOptions {
  /** Spectral abscissa vector x. */
  readonly x: readonly number[];
  /** Spectral intensity vector y (typically baseline-corrected). */
  readonly y: readonly number[];
  /** Optional explicit baseline noise region [startX, endX]. When omitted, uses quietest 15% quantile segments. */
  readonly noiseWindow?: NoiseWindowSpec;
  /** Quantile fraction in (0, 0.9] of quietest baseline segments used when noiseWindow is omitted (default: 0.15). */
  readonly quietQuantile?: number;
  /** Optional explicit primary peak height. When omitted, inferred from peaks[] max amplitude or max(y) - baselineMean. */
  readonly peakHeight?: number;
  /** Optional list of deconvolved or detected peaks for per-peak SNR evaluation. */
  readonly peaks?: readonly PeakSnrInput[];
  /** Optional linear calibration sensitivity slope S (response / concentration) for ICH Q2 LOD & LOQ calculation. */
  readonly calibrationSlope?: number;
}

export interface PeakSnrEvaluation {
  readonly index: number;
  readonly label?: string;
  readonly center?: number;
  readonly height: number;
  readonly snr: number;
  /** True when SNR ≥ 3.3 (ICH Q2 detection threshold). */
  readonly aboveLod: boolean;
  /** True when SNR ≥ 10.0 (ICH Q2 quantification threshold). */
  readonly aboveLoq: boolean;
}

export interface SignalToNoiseResult {
  /** Estimated RMS baseline noise σ_noise. */
  readonly sigmaNoise: number;
  /** Number of baseline points contributing to σ_noise. */
  readonly noisePointCount: number;
  /** Strategy used to isolate baseline noise. */
  readonly noiseMethod: "window" | "quietest_quantile_segments";
  /** Effective [minX, maxX] span of the noise window when noiseMethod === "window". */
  readonly effectiveNoiseRange?: readonly [number, number];
  /** Primary evaluated peak height H. */
  readonly peakHeight: number;
  /** Primary peak signal-to-noise ratio H / σ_noise. */
  readonly snr: number;
  /** Minimum detectable signal threshold 3.3 · σ_noise (in intensity units). */
  readonly signalLod: number;
  /** Minimum quantifiable signal threshold 10 · σ_noise (in intensity units). */
  readonly signalLoq: number;
  /** ICH Q2 concentration Limit of Detection: 3.3 · σ_noise / slope (null when calibrationSlope not provided). */
  readonly lod: number | null;
  /** ICH Q2 concentration Limit of Quantification: 10 · σ_noise / slope (null when calibrationSlope not provided). */
  readonly loq: number | null;
  /** Calibration slope S used for LOD/LOQ when supplied. */
  readonly calibrationSlope?: number;
  /** Per-peak SNR & detection/quantification status. */
  readonly peakEvaluations: PeakSnrEvaluation[];
}

const FOUR_LN_2 = 4 * Math.LN2;
const GAUSSIAN_AREA_FACTOR = 0.5 * Math.sqrt(Math.PI / Math.LN2); // ≈ 1.0644670194312262
const LORENTZIAN_AREA_FACTOR = 0.5 * Math.PI; // ≈ 1.5707963267948966

/**
 * Solves the symmetric positive-definite pentadiagonal system:
 *   (W + λ DᵀD) z = W y
 * where D is the (N - 2) × N second-order finite difference matrix [1, -2, 1],
 * using banded LDLᵀ Cholesky-family factorization in strictly O(N) time and space.
 */
function solvePentadiagonalWhittaker(
  y: readonly number[],
  weights: Float64Array,
  lambda: number,
  outZ: Float64Array,
  diagD: Float64Array,
  subL1: Float64Array,
  subL2: Float64Array,
  rhsU: Float64Array,
): void {
  const n = y.length;
  if (n === 0) return;
  if (n === 1) {
    outZ[0] = y[0] ?? 0;
    return;
  }
  if (n === 2) {
    outZ[0] = y[0] ?? 0;
    outZ[1] = y[1] ?? 0;
    return;
  }

  // Banded LDLᵀ factorization of A = W + λ DᵀD
  // For general N >= 3:
  //   (DᵀD)_{i,i}   = [i <= N-3 ? 1 : 0] + [1 <= i <= N-2 ? 4 : 0] + [i >= 2 ? 1 : 0]
  //   (DᵀD)_{i,i-1} = [i - 1 <= N-3 ? -2 : 0] + [i - 1 >= 1 ? -2 : 0]  (for i >= 1)
  //   (DᵀD)_{i,i-2} = 1                                                (for i >= 2)
  for (let i = 0; i < n; i += 1) {
    const p0 =
      (i <= n - 3 ? 1 : 0) +
      (i >= 1 && i <= n - 2 ? 4 : 0) +
      (i >= 2 ? 1 : 0);
    const a0 = weights[i]! + lambda * p0;

    if (i === 0) {
      diagD[0] = Math.max(a0, 1e-18);
    } else if (i === 1) {
      const p1 = (0 <= n - 3 ? -2 : 0);
      const a1 = lambda * p1;
      const d0 = diagD[0]!;
      const l1 = a1 / d0;
      subL1[1] = l1;
      diagD[1] = Math.max(a0 - l1 * l1 * d0, 1e-18);
    } else {
      const im1 = i - 1;
      const p1 = (im1 <= n - 3 ? -2 : 0) + (im1 >= 1 ? -2 : 0);
      const a1 = lambda * p1;
      const a2 = lambda; // (DᵀD)_{i, i-2} === 1 for all i >= 2

      const dm2 = diagD[i - 2]!;
      const dm1 = diagD[i - 1]!;
      const l2 = a2 / dm2;
      const l1 = (a1 - a2 * subL1[i - 1]!) / dm1;
      subL2[i] = l2;
      subL1[i] = l1;
      diagD[i] = Math.max(a0 - l1 * l1 * dm1 - l2 * l2 * dm2, 1e-18);
    }
  }

  // Forward substitution: L u = W y
  rhsU[0] = weights[0]! * (y[0] ?? 0);
  rhsU[1] = weights[1]! * (y[1] ?? 0) - subL1[1]! * rhsU[0]!;
  for (let i = 2; i < n; i += 1) {
    const bi = weights[i]! * (y[i] ?? 0);
    rhsU[i] = bi - subL1[i]! * rhsU[i - 1]! - subL2[i]! * rhsU[i - 2]!;
  }

  // Diagonal scaling + Backward substitution: Lᵀ z = D⁻¹ u
  outZ[n - 1] = rhsU[n - 1]! / diagD[n - 1]!;
  outZ[n - 2] = rhsU[n - 2]! / diagD[n - 2]! - subL1[n - 1]! * outZ[n - 1]!;
  for (let i = n - 3; i >= 0; i -= 1) {
    outZ[i] =
      rhsU[i]! / diagD[i]! -
      subL1[i + 1]! * outZ[i + 1]! -
      subL2[i + 2]! * outZ[i + 2]!;
  }
}

/**
 * Eilers & Boelens Asymmetric Least Squares (ALS) baseline estimator.
 * Iteratively solves (W + λ DᵀD) z = W y in O(N) per pass via banded pentadiagonal LDLᵀ factorization.
 */
export function computeAlsBaseline(
  y: readonly number[],
  options: AlsBaselineOptions = {},
): AlsBaselineResult {
  const n = y.length;
  if (n === 0) {
    return { baseline: [], correctedY: [], weights: [], iterations: 0 };
  }

  const lambda = Math.max(0, options.lambda ?? 1e4);
  const p = Math.min(Math.max(options.asymmetryP ?? 0.01, 1e-6), 1 - 1e-6);
  const iterations = Math.min(Math.max(Math.round(options.iterations ?? 10), 1), 100);

  if (n <= 2) {
    const baseline = y.map((v) => (Number.isFinite(v) ? v : 0));
    return {
      baseline,
      correctedY: new Array<number>(n).fill(0),
      weights: new Array<number>(n).fill(1),
      iterations: 1,
    };
  }

  const cleanY = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    const val = y[i] ?? 0;
    cleanY[i] = Number.isFinite(val) ? val : 0;
  }

  const weights = new Float64Array(n);
  weights.fill(1.0);

  const z = new Float64Array(n);
  const diagD = new Float64Array(n);
  const subL1 = new Float64Array(n);
  const subL2 = new Float64Array(n);
  const rhsU = new Float64Array(n);

  // Initial unweighted Whittaker pass followed by `iterations` asymmetric reweighted passes
  solvePentadiagonalWhittaker(cleanY, weights, lambda, z, diagD, subL1, subL2, rhsU);

  let completedIterations = 0;
  for (let iter = 0; iter < iterations; iter += 1) {
    let changed = 0;
    for (let i = 0; i < n; i += 1) {
      const nextW = cleanY[i]! > z[i]! ? p : 1 - p;
      if (Math.abs(nextW - weights[i]!) > 1e-12) {
        changed += 1;
      }
      weights[i] = nextW;
    }
    solvePentadiagonalWhittaker(cleanY, weights, lambda, z, diagD, subL1, subL2, rhsU);
    completedIterations = iter + 1;
    if (iter >= 2 && changed === 0) {
      break;
    }
  }

  const baseline = new Array<number>(n);
  const correctedY = new Array<number>(n);
  const weightOut = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    const b = z[i]!;
    baseline[i] = b;
    correctedY[i] = cleanY[i]! - b;
    weightOut[i] = weights[i]!;
  }

  return {
    baseline,
    correctedY,
    weights: weightOut,
    iterations: completedIterations,
  };
}

/**
 * Computes exact analytical integral over (-∞, +∞) of a Pseudo-Voigt / Gaussian / Lorentzian peak:
 *   Area = A · γ · [ η · (π / 2) + (1 - η) · 0.5 · √(π / ln 2) ]
 */
export function computeAnalyticalPeakArea(
  amplitude: number,
  fwhm: number,
  eta: number,
): number {
  if (amplitude <= 0 || fwhm <= 0) return 0;
  const clampedEta = Math.min(Math.max(eta, 0), 1);
  return (
    amplitude *
    fwhm *
    (clampedEta * LORENTZIAN_AREA_FACTOR + (1 - clampedEta) * GAUSSIAN_AREA_FACTOR)
  );
}

/**
 * Evaluates a single peak profile V_p(x; center, amplitude, fwhm, eta) = A · [η L(x) + (1 - η) G(x)].
 */
export function evaluatePeakProfile(
  x: number,
  peak: {
    readonly center: number;
    readonly amplitude: number;
    readonly fwhm: number;
    readonly eta: number;
  },
): number {
  const gamma = Math.max(peak.fwhm, 1e-12);
  const u = (x - peak.center) / gamma;
  const u2 = u * u;
  const eta = Math.min(Math.max(peak.eta, 0), 1);
  const g = eta < 1 ? Math.exp(-FOUR_LN_2 * u2) : 0;
  const l = eta > 0 ? 1 / (1 + 4 * u2) : 0;
  return peak.amplitude * (eta * l + (1 - eta) * g);
}

/**
 * Solves a dense linear system A x = b in-place using Gaussian elimination with partial pivoting.
 * Returns false if matrix is numerically singular.
 */
function solveDenseLinearSystem(a: Float64Array, b: Float64Array, n: number, outX: Float64Array): boolean {
  const mat = new Float64Array(a);
  const rhs = new Float64Array(b);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(mat[col * n + col]!);
    for (let row = col + 1; row < n; row += 1) {
      const cand = Math.abs(mat[row * n + col]!);
      if (cand > maxAbs) {
        maxAbs = cand;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-15 || !Number.isFinite(maxAbs)) {
      return false;
    }

    if (pivotRow !== col) {
      for (let k = col; k < n; k += 1) {
        const tmp = mat[col * n + k]!;
        mat[col * n + k] = mat[pivotRow * n + k]!;
        mat[pivotRow * n + k] = tmp;
      }
      const tmpRhs = rhs[col]!;
      rhs[col] = rhs[pivotRow]!;
      rhs[pivotRow] = tmpRhs;
    }

    const pivotVal = mat[col * n + col]!;
    for (let row = col + 1; row < n; row += 1) {
      const factor = mat[row * n + col]! / pivotVal;
      if (factor === 0) continue;
      mat[row * n + col] = 0;
      for (let k = col + 1; k < n; k += 1) {
        mat[row * n + k] = mat[row * n + k]! - factor * mat[col * n + k]!;
      }
      rhs[row] = rhs[row]! - factor * rhs[col]!;
    }
  }

  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = rhs[row]!;
    for (let k = row + 1; k < n; k += 1) {
      sum -= mat[row * n + k]! * outX[k]!;
    }
    outX[row] = sum / mat[row * n + row]!;
  }

  return true;
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

/**
 * Applies symmetric Gaussian convolution smoothing on a 1D uniform-index array (reflective boundaries).
 */
function gaussianSmooth1D(values: readonly number[], sigmaPoints: number): number[] {
  const n = values.length;
  if (n <= 2 || sigmaPoints <= 0.25) {
    return [...values];
  }
  const radius = Math.min(Math.max(1, Math.ceil(3 * sigmaPoints)), Math.floor(n / 2));
  const kernel = new Float64Array(2 * radius + 1);
  let sumK = 0;
  for (let d = -radius; d <= radius; d += 1) {
    const w = Math.exp(-(d * d) / (2 * sigmaPoints * sigmaPoints));
    kernel[d + radius] = w;
    sumK += w;
  }
  for (let k = 0; k < kernel.length; k += 1) {
    kernel[k] = kernel[k]! / sumK;
  }

  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    let acc = 0;
    for (let d = -radius; d <= radius; d += 1) {
      let idx = i + d;
      if (idx < 0) idx = -idx;
      if (idx >= n) idx = 2 * n - 2 - idx;
      idx = Math.min(Math.max(idx, 0), n - 1);
      acc += (values[idx] ?? 0) * kernel[d + radius]!;
    }
    out[i] = acc;
  }
  return out;
}

/**
 * Estimates point-to-point white noise standard deviation using second-difference MAD:
 *   σ ≈ MAD(Δ²y) / (√6 · 0.67448975)
 * Smooth peaks and baselines cancel in Δ²y, yielding a fast robust noise floor estimate.
 */
function estimateHighFrequencyNoiseMad(ascY: readonly number[]): number {
  const n = ascY.length;
  if (n < 5) return 0;
  const diffs: number[] = [];
  for (let i = 1; i < n - 1; i += 1) {
    const d2 = (ascY[i + 1] ?? 0) - 2 * (ascY[i] ?? 0) + (ascY[i - 1] ?? 0);
    diffs.push(Math.abs(d2));
  }
  const mad = computeMedian(diffs);
  return mad / (Math.sqrt(6) * 0.6744897501960817);
}

/**
 * Auto-detects peak and hidden shoulder inflection centers using smoothed signal maxima
 * combined with noise-adaptive second-derivative spectroscopy (-d²y/dx²).
 */
function detectAutoSeedCenters(
  ascX: readonly number[],
  ascY: readonly number[],
  maxPeaks: number,
  minPeakHeightRatio: number,
): number[] {
  const n = ascX.length;
  if (n === 0) return [];
  if (n <= 2) {
    let bestIdx = 0;
    for (let i = 1; i < n; i += 1) {
      if ((ascY[i] ?? 0) > (ascY[bestIdx] ?? 0)) bestIdx = i;
    }
    return [ascX[bestIdx]!];
  }

  let yMax = -Infinity;
  let yMaxIdx = 0;
  for (let i = 0; i < n; i += 1) {
    const v = ascY[i] ?? 0;
    if (v > yMax) {
      yMax = v;
      yMaxIdx = i;
    }
  }
  if (yMax <= 0) {
    return [ascX[yMaxIdx]!];
  }

  const noiseSigma = estimateHighFrequencyNoiseMad(ascY);
  const noisyRatio = noiseSigma / Math.max(yMax, 1e-12);
  const baseSmoothSigma =
    n < 45 ? 0.75 : n <= 260 ? 1.25 : Math.min(2.8, n / 180);
  const smoothSigma = noisyRatio > 0.01 ? Math.max(baseSmoothSigma, 2.0) : baseSmoothSigma;

  const ySmooth = gaussianSmooth1D(ascY, smoothSigma);

  // Compute negative second derivative c(x) = -d²y/dx² on non-uniform ascending grid
  const rawNegD2 = new Array<number>(n).fill(0);
  let sumDx = 0;
  for (let i = 1; i < n - 1; i += 1) {
    const h1 = Math.max((ascX[i] ?? 0) - (ascX[i - 1] ?? 0), 1e-12);
    const h2 = Math.max((ascX[i + 1] ?? 0) - (ascX[i] ?? 0), 1e-12);
    sumDx += h1;
    const slope1 = ((ySmooth[i] ?? 0) - (ySmooth[i - 1] ?? 0)) / h1;
    const slope2 = ((ySmooth[i + 1] ?? 0) - (ySmooth[i] ?? 0)) / h2;
    const d2 = (2 / (h1 + h2)) * (slope2 - slope1);
    rawNegD2[i] = -d2;
  }
  const avgDx = n > 2 ? Math.max(sumDx / (n - 2), 1e-12) : 1;
  const negD2 = gaussianSmooth1D(rawNegD2, Math.max(0.8, 0.65 * smoothSigma));

  let maxNegD2 = 0;
  for (let i = 1; i < n - 1; i += 1) {
    if (negD2[i]! > maxNegD2) {
      maxNegD2 = negD2[i]!;
    }
  }

  // Noise floor propagated into smoothed second derivative
  const sigmaFactor = 1 / Math.pow(Math.max(smoothSigma, 1), 2.5);
  const approxNegD2Noise = (noiseSigma / (avgDx * avgDx)) * sigmaFactor;
  const minProminence = Math.max(0.015 * maxNegD2, 4.2 * approxNegD2Noise);
  const minCurvature = Math.max(0.035 * maxNegD2, 3.5 * approxNegD2Noise);
  const minHeight = minPeakHeightRatio * yMax;

  // Locate local maxima in -y''(x)
  const localMaxIndices: number[] = [];
  for (let i = 1; i < n - 1; i += 1) {
    const ci = negD2[i]!;
    if (
      ci > 0 &&
      ci >= minCurvature &&
      (ySmooth[i] ?? 0) >= minHeight &&
      ci >= negD2[i - 1]! &&
      ci >= negD2[i + 1]! &&
      (ci > negD2[i - 1]! || ci > negD2[i + 1]!)
    ) {
      localMaxIndices.push(i);
    }
  }

  // Filter by topographic prominence in -y''(x)
  interface SeedCandidate {
    readonly idx: number;
    readonly center: number;
    readonly score: number;
  }
  const candidates: SeedCandidate[] = [];

  for (const idx of localMaxIndices) {
    const peakVal = negD2[idx]!;
    // Walk left until finding a strictly higher value in negD2 (or boundary)
    let leftMin = peakVal;
    let foundHigherLeft = false;
    for (let l = idx - 1; l >= 0; l -= 1) {
      const v = Math.max(0, negD2[l]!);
      if (v < leftMin) leftMin = v;
      if (negD2[l]! > peakVal) {
        foundHigherLeft = true;
        break;
      }
    }
    if (!foundHigherLeft) leftMin = 0;

    // Walk right until finding a strictly higher value in negD2 (or boundary)
    let rightMin = peakVal;
    let foundHigherRight = false;
    for (let r = idx + 1; r < n; r += 1) {
      const v = Math.max(0, negD2[r]!);
      if (v < rightMin) rightMin = v;
      if (negD2[r]! > peakVal) {
        foundHigherRight = true;
        break;
      }
    }
    if (!foundHigherRight) rightMin = 0;

    const referenceSaddle = Math.max(leftMin, rightMin);
    const prominence = peakVal - referenceSaddle;
    if (prominence < minProminence) {
      continue;
    }

    // Sub-grid parabolic refinement around idx
    const cLeft = negD2[idx - 1]!;
    const cMid = negD2[idx]!;
    const cRight = negD2[idx + 1]!;
    const denom = cLeft - 2 * cMid + cRight;
    let refinedCenter = ascX[idx]!;
    if (Math.abs(denom) > 1e-14) {
      const delta = Math.min(Math.max((0.5 * (cLeft - cRight)) / denom, -0.5), 0.5);
      const neighborIdx = delta >= 0 ? idx + 1 : idx - 1;
      refinedCenter =
        ascX[idx]! + Math.abs(delta) * ((ascX[neighborIdx] ?? ascX[idx]!) - ascX[idx]!);
    }

    candidates.push({
      idx,
      center: refinedCenter,
      score: prominence * Math.sqrt(Math.max(ySmooth[idx] ?? 0, 1e-12)),
    });
  }

  // Also ensure direct local maxima of ySmooth are represented if broad/flat-topped,
  // provided they possess genuine topographic prominence and positive downward concavity.
  const minYProminence = Math.max(0.1 * yMax, 6.0 * noiseSigma);
  for (let i = 1; i < n - 1; i += 1) {
    const yi = ySmooth[i]!;
    if (
      yi >= Math.max(minHeight, 5.0 * noiseSigma) &&
      negD2[i]! >= 0.015 * maxNegD2 &&
      yi >= ySmooth[i - 1]! &&
      yi >= ySmooth[i + 1]! &&
      (yi > ySmooth[i - 1]! || yi > ySmooth[i + 1]!)
    ) {
      let leftMinY = yi;
      let higherLeft = false;
      for (let l = i - 1; l >= 0; l -= 1) {
        if (ySmooth[l]! < leftMinY) leftMinY = ySmooth[l]!;
        if (ySmooth[l]! > yi) {
          higherLeft = true;
          break;
        }
      }
      if (!higherLeft) leftMinY = Math.min(leftMinY, 0);

      let rightMinY = yi;
      let higherRight = false;
      for (let r = i + 1; r < n; r += 1) {
        if (ySmooth[r]! < rightMinY) rightMinY = ySmooth[r]!;
        if (ySmooth[r]! > yi) {
          higherRight = true;
          break;
        }
      }
      if (!higherRight) rightMinY = Math.min(rightMinY, 0);

      const yProm = yi - Math.max(leftMinY, rightMinY);
      if (yProm < minYProminence) {
        continue;
      }

      const minSepGrid = Math.max(3, Math.round(2.5 * smoothSigma));
      const alreadyCovered = candidates.some((c) => Math.abs(c.idx - i) <= minSepGrid);
      if (!alreadyCovered) {
        candidates.push({
          idx: i,
          center: ascX[i]!,
          score: 0.5 * maxNegD2 * Math.sqrt(yi),
        });
      }
    }
  }

  if (candidates.length === 0) {
    return [ascX[yMaxIdx]!];
  }

  // Merge candidates closer than minimum grid resolution (~2 grid steps)
  const minSepX = 2.0 * avgDx;
  const ranked = [...candidates].sort((a, b) => b.score - a.score);
  const kept: SeedCandidate[] = [];
  for (const cand of ranked) {
    if (kept.length >= maxPeaks) break;
    if (kept.some((existing) => Math.abs(existing.center - cand.center) < minSepX)) {
      continue;
    }
    kept.push(cand);
  }

  return kept.map((c) => c.center).sort((a, b) => a - b);
}

/**
 * Estimates characteristic envelope FWHM around a seed center on ascending (x, y).
 */
function estimateEnvelopeFwhmAtCenter(
  ascX: readonly number[],
  ascY: readonly number[],
  center: number,
): number {
  const n = ascX.length;
  const span = Math.max((ascX[n - 1] ?? 1) - (ascX[0] ?? 0), 1e-6);
  if (n < 3) return 0.1 * span;

  // Closest index to center
  let centerIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < n; i += 1) {
    const d = Math.abs((ascX[i] ?? 0) - center);
    if (d < bestDist) {
      bestDist = d;
      centerIdx = i;
    }
  }

  const peakY = Math.max(ascY[centerIdx] ?? 0, 1e-12);
  const halfY = 0.5 * peakY;

  let leftX = ascX[0]!;
  for (let i = centerIdx; i > 0; i -= 1) {
    if ((ascY[i - 1] ?? 0) <= halfY && (ascY[i] ?? 0) >= halfY) {
      const dy = (ascY[i] ?? 0) - (ascY[i - 1] ?? 0);
      const frac = dy > 1e-12 ? (halfY - (ascY[i - 1] ?? 0)) / dy : 0.5;
      leftX = (ascX[i - 1] ?? 0) + frac * ((ascX[i] ?? 0) - (ascX[i - 1] ?? 0));
      break;
    }
  }

  let rightX = ascX[n - 1]!;
  for (let i = centerIdx; i < n - 1; i += 1) {
    if ((ascY[i + 1] ?? 0) <= halfY && (ascY[i] ?? 0) >= halfY) {
      const dy = (ascY[i] ?? 0) - (ascY[i + 1] ?? 0);
      const frac = dy > 1e-12 ? ((ascY[i] ?? 0) - halfY) / dy : 0.5;
      rightX = (ascX[i] ?? 0) + frac * ((ascX[i + 1] ?? 0) - (ascX[i] ?? 0));
      break;
    }
  }

  const rawWidth = rightX - leftX;
  return Math.min(Math.max(rawWidth, span / n), 0.75 * span);
}

/**
 * Given fixed centers, FWHMs, and etas, solves positive linear least squares for optimal initial amplitudes A_m.
 */
function projectOptimalAmplitudes(
  x: readonly number[],
  y: readonly number[],
  centers: readonly number[],
  fwhms: readonly number[],
  etas: readonly number[],
  yMax: number,
): { readonly amplitudes: number[]; readonly sse: number } {
  const n = x.length;
  const m = centers.length;
  const ata = new Float64Array(m * m);
  const aty = new Float64Array(m);
  const basisRow = new Float64Array(m);

  for (let i = 0; i < n; i += 1) {
    const xi = x[i]!;
    const yi = y[i]!;
    for (let k = 0; k < m; k += 1) {
      basisRow[k] = evaluatePeakProfile(xi, {
        center: centers[k]!,
        amplitude: 1,
        fwhm: fwhms[k]!,
        eta: etas[k]!,
      });
    }
    for (let r = 0; r < m; r += 1) {
      const br = basisRow[r]!;
      aty[r] = aty[r]! + br * yi;
      for (let c = r; c < m; c += 1) {
        ata[r * m + c] = ata[r * m + c]! + br * basisRow[c]!;
      }
    }
  }

  for (let r = 0; r < m; r += 1) {
    ata[r * m + r] = ata[r * m + r]! + 1e-8;
    for (let c = 0; c < r; c += 1) {
      ata[r * m + c] = ata[c * m + r]!;
    }
  }

  const sol = new Float64Array(m);
  const solved = solveDenseLinearSystem(ata, aty, m, sol);
  const minAmp = Math.max(1e-6 * yMax, 1e-9);
  const maxAmp = Math.max(3.0 * yMax, 1);

  const amplitudes = new Array<number>(m);
  for (let k = 0; k < m; k += 1) {
    const raw = solved && Number.isFinite(sol[k]!) ? sol[k]! : yMax / m;
    amplitudes[k] = Math.min(Math.max(raw, minAmp), maxAmp);
  }

  let sse = 0;
  for (let i = 0; i < n; i += 1) {
    const xi = x[i]!;
    let pred = 0;
    for (let k = 0; k < m; k += 1) {
      pred += evaluatePeakProfile(xi, {
        center: centers[k]!,
        amplitude: amplitudes[k]!,
        fwhm: fwhms[k]!,
        eta: etas[k]!,
      });
    }
    const r = y[i]! - pred;
    sse += r * r;
  }

  return { amplitudes, sse };
}

/**
 * Multi-peak overlapping spectral deconvolution supporting Gaussian, Lorentzian, and Pseudo-Voigt
 * profiles via variable-projection warm-started Active-Set Levenberg-Marquardt (damped Gauss-Newton).
 */
export function deconvolveOverlappingPeaks(
  x: readonly number[],
  y: readonly number[],
  options: DeconvolutionOptions = {},
): DeconvolutionResult {
  const n = Math.min(x.length, y.length);
  if (n === 0) {
    return {
      peaks: [],
      reconstructedY: [],
      residuals: [],
      totalArea: 0,
      sse: 0,
      rmse: 0,
      rSquared: 1,
      iterations: 0,
      converged: true,
    };
  }

  const profile: PeakProfileType = options.profile ?? "pseudo-voigt";
  const maxPeaks = Math.min(Math.max(Math.round(options.maxPeaks ?? 6), 1), 16);
  const minPeakHeightRatio = Math.min(
    Math.max(options.minPeakHeightRatio ?? 0.05, 0.002),
    0.8,
  );
  const maxIterations = Math.min(Math.max(Math.round(options.maxIterations ?? 240), 1), 2000);
  const tolerance = Math.max(options.tolerance ?? 1e-11, 1e-15);

  const cleanX = new Array<number>(n);
  const rawY = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    const xv = x[i] ?? i;
    const yv = y[i] ?? 0;
    cleanX[i] = Number.isFinite(xv) ? xv : i;
    rawY[i] = Number.isFinite(yv) ? yv : 0;
  }

  let baseline: number[] | undefined;
  let targetY = rawY;
  if (options.subtractAlsBaseline) {
    const als = computeAlsBaseline(rawY, options.alsOptions);
    baseline = als.baseline;
    targetY = als.correctedY;
  }

  // Build ascending-x view for grid statistics & automatic seed detection
  const sortedIndices = Array.from({ length: n }, (_, idx) => idx).sort(
    (a, b) => cleanX[a]! - cleanX[b]!,
  );
  const ascX = sortedIndices.map((idx) => cleanX[idx]!);
  const ascY = sortedIndices.map((idx) => targetY[idx]!);

  const xMin = ascX[0]!;
  const xMax = ascX[n - 1]!;
  const xSpan = Math.max(xMax - xMin, 1e-9);

  let minDx = xSpan;
  for (let i = 1; i < n; i += 1) {
    const d = ascX[i]! - ascX[i - 1]!;
    if (d > 1e-12 && d < minDx) {
      minDx = d;
    }
  }
  if (!Number.isFinite(minDx) || minDx <= 0) {
    minDx = 1e-3;
  }

  let yMax = 0;
  let yMean = 0;
  for (let i = 0; i < n; i += 1) {
    const v = targetY[i]!;
    if (v > yMax) yMax = v;
    yMean += v;
  }
  yMean /= n;

  let sst = 0;
  for (let i = 0; i < n; i += 1) {
    const d = targetY[i]! - yMean;
    sst += d * d;
  }

  if (yMax <= 0) {
    return {
      peaks: [],
      reconstructedY: new Array<number>(n).fill(0),
      residuals: [...targetY],
      totalArea: 0,
      sse: sst,
      rmse: Math.sqrt(sst / n),
      rSquared: sst === 0 ? 1 : 0,
      iterations: 0,
      converged: true,
      ...(baseline !== undefined ? { baseline } : {}),
    };
  }

  // Determine initial seeds
  const explicitSeeds: PeakSeedInput[] =
    options.initialSeeds && options.initialSeeds.length > 0
      ? [...options.initialSeeds]
      : options.initialCenters && options.initialCenters.length > 0
        ? options.initialCenters.map((c) => ({ center: c }))
        : detectAutoSeedCenters(ascX, ascY, maxPeaks, minPeakHeightRatio).map((c) => ({
            center: c,
          }));

  const userProvidedSeeds = Boolean(
    (options.initialSeeds && options.initialSeeds.length > 0) ||
      (options.initialCenters && options.initialCenters.length > 0),
  );

  const peakCount = explicitSeeds.length;
  if (peakCount === 0) {
    return {
      peaks: [],
      reconstructedY: new Array<number>(n).fill(0),
      residuals: [...targetY],
      totalArea: 0,
      sse: sst,
      rmse: Math.sqrt(sst / n),
      rSquared: 0,
      iterations: 0,
      converged: true,
      ...(baseline !== undefined ? { baseline } : {}),
    };
  }

  const fixedEta =
    profile === "gaussian" ? 0 : profile === "lorentzian" ? 1 : undefined;
  const paramsPerPeak = profile === "pseudo-voigt" ? 4 : 3;
  const totalParams = peakCount * paramsPerPeak;

  const fwhmMin = Math.max(0.65 * minDx, 1e-7);
  const fwhmMax = Math.max(2.0 * xSpan, 10 * fwhmMin);
  const ampMax = Math.max(5.0 * yMax, 1);
  const centerPad = 0.08 * xSpan;
  const centerMin = xMin - centerPad;
  const centerMax = xMax + centerPad;

  // Estimate per-peak characteristic width scale
  const baseCenters = explicitSeeds.map((s) =>
    Math.min(Math.max(s.center, centerMin), centerMax),
  );
  const baseWidths = explicitSeeds.map((s, idx) => {
    if (s.fwhm !== undefined && s.fwhm > 0) {
      return Math.min(Math.max(s.fwhm, fwhmMin), fwhmMax);
    }
    const envWidth = estimateEnvelopeFwhmAtCenter(ascX, ascY, baseCenters[idx]!);
    let nearestDist = Infinity;
    for (let j = 0; j < peakCount; j += 1) {
      if (j !== idx) {
        const dist = Math.abs(baseCenters[j]! - baseCenters[idx]!);
        if (dist > 1e-9 && dist < nearestDist) {
          nearestDist = dist;
        }
      }
    }
    const widthGuess = Number.isFinite(nearestDist)
      ? Math.min(envWidth, 1.05 * nearestDist)
      : envWidth;
    return Math.min(Math.max(widthGuess, 2 * fwhmMin), 0.6 * xSpan);
  });

  // Variable-projection warm start over width multipliers & eta seeds
  const widthMultipliers = [0.45, 0.72, 1.0, 1.35];
  const etaCandidates =
    profile === "pseudo-voigt" ? [0.2, 0.5, 0.8] : [fixedEta ?? 0];

  let bestInitTheta = new Float64Array(totalParams);
  let bestInitSse = Infinity;

  for (const wMult of widthMultipliers) {
    const trialFwhms = explicitSeeds.map((s, idx) =>
      s.fwhm !== undefined && s.fwhm > 0
        ? Math.min(Math.max(s.fwhm, fwhmMin), fwhmMax)
        : Math.min(Math.max(baseWidths[idx]! * wMult, fwhmMin), fwhmMax),
    );
    for (const etaSeed of etaCandidates) {
      const trialEtas = explicitSeeds.map((s) =>
        fixedEta !== undefined
          ? fixedEta
          : s.eta !== undefined
            ? Math.min(Math.max(s.eta, 0), 1)
            : etaSeed,
      );
      const proj = projectOptimalAmplitudes(
        cleanX,
        targetY,
        baseCenters,
        trialFwhms,
        trialEtas,
        yMax,
      );
      const amplitudes = explicitSeeds.map((s, idx) =>
        s.amplitude !== undefined && s.amplitude > 0 ? s.amplitude : proj.amplitudes[idx]!,
      );

      let candidateSse = proj.sse;
      if (explicitSeeds.some((s) => s.amplitude !== undefined && s.amplitude > 0)) {
        candidateSse = 0;
        for (let i = 0; i < n; i += 1) {
          let pred = 0;
          for (let k = 0; k < peakCount; k += 1) {
            pred += evaluatePeakProfile(cleanX[i]!, {
              center: baseCenters[k]!,
              amplitude: amplitudes[k]!,
              fwhm: trialFwhms[k]!,
              eta: trialEtas[k]!,
            });
          }
          const r = targetY[i]! - pred;
          candidateSse += r * r;
        }
      }

      if (candidateSse < bestInitSse) {
        bestInitSse = candidateSse;
        const theta = new Float64Array(totalParams);
        for (let k = 0; k < peakCount; k += 1) {
          const offset = k * paramsPerPeak;
          theta[offset] = baseCenters[k]!;
          theta[offset + 1] = amplitudes[k]!;
          theta[offset + 2] = trialFwhms[k]!;
          if (paramsPerPeak === 4) {
            theta[offset + 3] = trialEtas[k]!;
          }
        }
        bestInitTheta = theta;
      }
    }
  }

  // Parameter box bounds arrays
  const lowerBounds = new Float64Array(totalParams);
  const upperBounds = new Float64Array(totalParams);
  for (let k = 0; k < peakCount; k += 1) {
    const offset = k * paramsPerPeak;
    lowerBounds[offset] = centerMin;
    upperBounds[offset] = centerMax;
    lowerBounds[offset + 1] = 0;
    upperBounds[offset + 1] = ampMax;
    lowerBounds[offset + 2] = fwhmMin;
    upperBounds[offset + 2] = fwhmMax;
    if (paramsPerPeak === 4) {
      lowerBounds[offset + 3] = 0;
      upperBounds[offset + 3] = 1;
    }
  }

  // Helper evaluating residuals, SSE, gradient Jᵀr, and Gauss-Newton Hessian JᵀJ analytically
  const evaluateState = (
    theta: Float64Array,
    outPred: Float64Array,
    outGrad?: Float64Array,
    outHess?: Float64Array,
  ): number => {
    if (outGrad) outGrad.fill(0);
    if (outHess) outHess.fill(0);
    const jacRow = outGrad && outHess ? new Float64Array(totalParams) : undefined;

    let sse = 0;
    for (let i = 0; i < n; i += 1) {
      const xi = cleanX[i]!;
      let pred = 0;

      for (let k = 0; k < peakCount; k += 1) {
        const offset = k * paramsPerPeak;
        const c = theta[offset]!;
        const amp = theta[offset + 1]!;
        const gamma = theta[offset + 2]!;
        const eta = paramsPerPeak === 4 ? theta[offset + 3]! : (fixedEta ?? 0);

        const u = (xi - c) / gamma;
        const u2 = u * u;
        const g = eta < 1 || paramsPerPeak === 4 ? Math.exp(-FOUR_LN_2 * u2) : 0;
        const l = eta > 0 || paramsPerPeak === 4 ? 1 / (1 + 4 * u2) : 0;
        const phi = eta * l + (1 - eta) * g;
        pred += amp * phi;

        if (jacRow) {
          const dGdc = ((2 * FOUR_LN_2 * u) / gamma) * g;
          const dLdc = ((8 * u) / gamma) * l * l;
          const dGdGamma = u * dGdc;
          const dLdGamma = u * dLdc;

          jacRow[offset] = amp * (eta * dLdc + (1 - eta) * dGdc);
          jacRow[offset + 1] = phi;
          jacRow[offset + 2] = amp * (eta * dLdGamma + (1 - eta) * dGdGamma);
          if (paramsPerPeak === 4) {
            jacRow[offset + 3] = amp * (l - g);
          }
        }
      }

      outPred[i] = pred;
      const resid = targetY[i]! - pred;
      sse += resid * resid;

      if (jacRow && outGrad && outHess) {
        for (let p = 0; p < totalParams; p += 1) {
          const jp = jacRow[p]!;
          outGrad[p] = outGrad[p]! + jp * resid;
          const rowOff = p * totalParams;
          for (let q = p; q < totalParams; q += 1) {
            outHess[rowOff + q] = outHess[rowOff + q]! + jp * jacRow[q]!;
          }
        }
      }
    }

    if (outHess) {
      for (let p = 0; p < totalParams; p += 1) {
        for (let q = 0; q < p; q += 1) {
          outHess[p * totalParams + q] = outHess[q * totalParams + p]!;
        }
      }
    }

    return sse;
  };

  // Active-Set Projected Levenberg-Marquardt loop
  let theta = bestInitTheta;
  const predBuf = new Float64Array(n);
  const candPredBuf = new Float64Array(n);
  const grad = new Float64Array(totalParams);
  const hess = new Float64Array(totalParams * totalParams);
  const dampedHess = new Float64Array(totalParams * totalParams);
  const activeRhs = new Float64Array(totalParams);
  const stepDelta = new Float64Array(totalParams);
  const candTheta = new Float64Array(totalParams);

  let currentSse = evaluateState(theta, predBuf, grad, hess);
  let dampingMu = 1e-3;
  let converged = false;
  let iterCount = 0;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    iterCount = iter + 1;

    // Check projected gradient norm
    let maxProjGrad = 0;
    for (let p = 0; p < totalParams; p += 1) {
      const val = theta[p]!;
      const gp = grad[p]!;
      const atLower = val <= lowerBounds[p]! + 1e-12 && gp < 0;
      const atUpper = val >= upperBounds[p]! - 1e-12 && gp > 0;
      if (!atLower && !atUpper) {
        const absG = Math.abs(gp);
        if (absG > maxProjGrad) maxProjGrad = absG;
      }
    }
    if (maxProjGrad < 1e-11 * Math.max(1, yMax * n) && currentSse <= 1e-22 * Math.max(1, sst)) {
      converged = true;
      break;
    }

    let stepAccepted = false;
    for (let subTry = 0; subTry < 10; subTry += 1) {
      dampedHess.set(hess);
      activeRhs.set(grad);

      for (let p = 0; p < totalParams; p += 1) {
        const val = theta[p]!;
        const gp = grad[p]!;
        const locked =
          (val <= lowerBounds[p]! + 1e-12 && gp <= 0) ||
          (val >= upperBounds[p]! - 1e-12 && gp >= 0);

        if (locked) {
          for (let q = 0; q < totalParams; q += 1) {
            dampedHess[p * totalParams + q] = 0;
            dampedHess[q * totalParams + p] = 0;
          }
          dampedHess[p * totalParams + p] = 1;
          activeRhs[p] = 0;
        } else {
          const diag = dampedHess[p * totalParams + p]!;
          dampedHess[p * totalParams + p] =
            diag + dampingMu * Math.max(diag, 1e-6) + 1e-12;
        }
      }

      const solved = solveDenseLinearSystem(dampedHess, activeRhs, totalParams, stepDelta);
      if (!solved) {
        dampingMu *= 4;
        continue;
      }

      let maxParamChange = 0;
      for (let p = 0; p < totalParams; p += 1) {
        const nextVal = Math.min(
          Math.max(theta[p]! + stepDelta[p]!, lowerBounds[p]!),
          upperBounds[p]!,
        );
        candTheta[p] = nextVal;
        const diff = Math.abs(nextVal - theta[p]!);
        if (diff > maxParamChange) maxParamChange = diff;
      }

      if (maxParamChange < 1e-13) {
        converged = true;
        stepAccepted = true;
        break;
      }

      const candSse = evaluateState(candTheta, candPredBuf);
      if (candSse < currentSse) {
        const relImprovement = (currentSse - candSse) / Math.max(currentSse, 1e-18);
        theta = new Float64Array(candTheta);
        currentSse = evaluateState(theta, predBuf, grad, hess);
        dampingMu = Math.max(dampingMu * 0.33, 1e-11);
        stepAccepted = true;
        if (relImprovement < tolerance && maxParamChange < 1e-8 * Math.max(1, xSpan)) {
          converged = true;
        }
        break;
      }

      // Try damped half-step along projected direction before inflating μ
      let halfMaxChange = 0;
      for (let p = 0; p < totalParams; p += 1) {
        const nextVal = Math.min(
          Math.max(theta[p]! + 0.35 * stepDelta[p]!, lowerBounds[p]!),
          upperBounds[p]!,
        );
        candTheta[p] = nextVal;
        const diff = Math.abs(nextVal - theta[p]!);
        if (diff > halfMaxChange) halfMaxChange = diff;
      }
      const halfSse = evaluateState(candTheta, candPredBuf);
      if (halfSse < currentSse) {
        const relImprovement = (currentSse - halfSse) / Math.max(currentSse, 1e-18);
        theta = new Float64Array(candTheta);
        currentSse = evaluateState(theta, predBuf, grad, hess);
        dampingMu = Math.max(dampingMu * 0.7, 1e-11);
        stepAccepted = true;
        if (relImprovement < tolerance && halfMaxChange < 1e-8 * Math.max(1, xSpan)) {
          converged = true;
        }
        break;
      }

      dampingMu = Math.min(dampingMu * 3.5, 1e11);
    }

    if (converged || !stepAccepted) {
      if (!stepAccepted && dampingMu >= 1e10) {
        converged = true;
      }
      break;
    }
  }

  // Extract fitted peaks, filter negligible auto-seeded ghosts, sort by center
  interface RawFittedPeak {
    readonly center: number;
    readonly amplitude: number;
    readonly fwhm: number;
    readonly eta: number;
    readonly area: number;
  }

  const rawPeaks: RawFittedPeak[] = [];
  for (let k = 0; k < peakCount; k += 1) {
    const offset = k * paramsPerPeak;
    const center = theta[offset]!;
    const amplitude = theta[offset + 1]!;
    const fwhm = theta[offset + 2]!;
    const eta = paramsPerPeak === 4 ? theta[offset + 3]! : (fixedEta ?? 0);
    if (!userProvidedSeeds && amplitude < 1e-4 * yMax) {
      continue;
    }
    rawPeaks.push({
      center,
      amplitude,
      fwhm,
      eta,
      area: computeAnalyticalPeakArea(amplitude, fwhm, eta),
    });
  }

  rawPeaks.sort((a, b) => a.center - b.center);

  const totalArea = rawPeaks.reduce((acc, pk) => acc + pk.area, 0);
  const reconstructedY = new Array<number>(n).fill(0);

  const peaks: DeconvolvedPeak[] = rawPeaks.map((pk, index) => {
    const curve = new Array<number>(n);
    for (let i = 0; i < n; i += 1) {
      const val = evaluatePeakProfile(cleanX[i]!, pk);
      curve[i] = val;
      reconstructedY[i] = reconstructedY[i]! + val;
    }
    return {
      index,
      center: pk.center,
      amplitude: pk.amplitude,
      fwhm: pk.fwhm,
      eta: pk.eta,
      profile,
      area: pk.area,
      areaPercent: totalArea > 0 ? (pk.area / totalArea) * 100 : 0,
      curve,
    };
  });

  const residuals = new Array<number>(n);
  let finalSse = 0;
  for (let i = 0; i < n; i += 1) {
    const r = targetY[i]! - reconstructedY[i]!;
    residuals[i] = r;
    finalSse += r * r;
  }

  const rmse = Math.sqrt(finalSse / n);
  const rSquared = sst > 1e-24 ? Math.max(0, 1 - finalSse / sst) : finalSse <= 1e-24 ? 1 : 0;

  return {
    peaks,
    reconstructedY,
    residuals,
    totalArea,
    sse: finalSse,
    rmse,
    rSquared,
    iterations: iterCount,
    converged,
    ...(baseline !== undefined ? { baseline } : {}),
  };
}

/**
 * Computes linear regression residual variance and slope over a contiguous segment.
 */
function analyzeSegmentLinearDetrended(
  segX: readonly number[],
  segY: readonly number[],
): {
  readonly meanY: number;
  readonly slopeSpan: number;
  readonly residualSumSq: number;
  readonly dof: number;
  readonly residualRms: number;
} {
  const len = segX.length;
  if (len === 0) {
    return { meanY: 0, slopeSpan: 0, residualSumSq: 0, dof: 0, residualRms: 0 };
  }
  if (len === 1) {
    return {
      meanY: segY[0]!,
      slopeSpan: 0,
      residualSumSq: 0,
      dof: 1,
      residualRms: Math.abs(segY[0]!),
    };
  }

  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < len; i += 1) {
    meanX += segX[i]!;
    meanY += segY[i]!;
  }
  meanX /= len;
  meanY /= len;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < len; i += 1) {
    const dx = segX[i]! - meanX;
    const dy = segY[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
  }

  const slope = sxx > 1e-18 ? sxy / sxx : 0;
  let residualSumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const pred = meanY + slope * (segX[i]! - meanX);
    const r = segY[i]! - pred;
    residualSumSq += r * r;
  }

  const dof = Math.max(1, len - (len >= 4 ? 2 : 1));
  const spanX = Math.abs(segX[len - 1]! - segX[0]!);
  return {
    meanY,
    slopeSpan: Math.abs(slope) * spanX,
    residualSumSq,
    dof,
    residualRms: Math.sqrt(residualSumSq / dof),
  };
}

/**
 * Evaluates baseline RMS noise σ_noise (over an explicit noise window or the quietest 15% quantile
 * baseline segments), peak Signal-to-Noise Ratio (SNR = height / σ_noise), and ICH Q2(R2)
 * quantitative Limit of Detection (LOD = 3.3 σ / S) & Limit of Quantification (LOQ = 10 σ / S).
 */
export function evaluateSignalToNoiseLodLoq(
  options: SignalToNoiseOptions,
): SignalToNoiseResult {
  const n = Math.min(options.x.length, options.y.length);
  if (n === 0) {
    return {
      sigmaNoise: 0,
      noisePointCount: 0,
      noiseMethod: options.noiseWindow ? "window" : "quietest_quantile_segments",
      peakHeight: 0,
      snr: 0,
      signalLod: 0,
      signalLoq: 0,
      lod: null,
      loq: null,
      peakEvaluations: [],
    };
  }

  const cleanX = new Array<number>(n);
  const cleanY = new Array<number>(n);
  for (let i = 0; i < n; i += 1) {
    cleanX[i] = Number.isFinite(options.x[i]!) ? options.x[i]! : i;
    cleanY[i] = Number.isFinite(options.y[i]!) ? options.y[i]! : 0;
  }

  let sigmaNoise = 0;
  let noisePointCount = 0;
  let baselineMeanInNoise = 0;
  let noiseMethod: "window" | "quietest_quantile_segments" = "quietest_quantile_segments";
  let effectiveNoiseRange: readonly [number, number] | undefined;

  if (options.noiseWindow !== undefined) {
    const rawStart = Array.isArray(options.noiseWindow)
      ? options.noiseWindow[0]
      : (options.noiseWindow as { readonly startX: number; readonly endX: number }).startX;
    const rawEnd = Array.isArray(options.noiseWindow)
      ? options.noiseWindow[1]
      : (options.noiseWindow as { readonly startX: number; readonly endX: number }).endX;
    const lo = Math.min(rawStart, rawEnd);
    const hi = Math.max(rawStart, rawEnd);

    const winY: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const xi = cleanX[i]!;
      if (xi >= lo && xi <= hi) {
        winY.push(cleanY[i]!);
      }
    }

    if (winY.length >= 2) {
      noiseMethod = "window";
      effectiveNoiseRange = [lo, hi];
      noisePointCount = winY.length;
      const mean = winY.reduce((acc, v) => acc + v, 0) / winY.length;
      baselineMeanInNoise = mean;
      let sumSq = 0;
      for (const v of winY) {
        const d = v - mean;
        sumSq += d * d;
      }
      sigmaNoise = Math.sqrt(sumSq / (winY.length - 1));
    }
  }

  // Fallback or primary quietest-quantile-segments baseline noise estimation
  if (noisePointCount === 0) {
    noiseMethod = "quietest_quantile_segments";
    const quietQuantile = Math.min(Math.max(options.quietQuantile ?? 0.15, 0.05), 0.9);

    const sortedIndices = Array.from({ length: n }, (_, idx) => idx).sort(
      (a, b) => cleanX[a]! - cleanX[b]!,
    );
    const ascX = sortedIndices.map((idx) => cleanX[idx]!);
    const ascY = sortedIndices.map((idx) => cleanY[idx]!);

    if (n < 6) {
      const mean = ascY.reduce((acc, v) => acc + v, 0) / n;
      baselineMeanInNoise = mean;
      let sumSq = 0;
      for (const v of ascY) {
        const d = v - mean;
        sumSq += d * d;
      }
      sigmaNoise = n > 1 ? Math.sqrt(sumSq / (n - 1)) : Math.abs(ascY[0]!);
      noisePointCount = n;
    } else {
      // Partition into contiguous baseline candidate segments
      const segLen = Math.max(6, Math.min(28, Math.floor(n / 12)));
      const step = Math.max(3, Math.floor(segLen / 2));

      // Lower-quantile reference level representing peak-free baseline floor
      const sortedY = [...ascY].sort((a, b) => a - b);
      const baselineRef = sortedY[Math.floor(0.15 * (n - 1))]!;

      interface SegmentRecord {
        readonly score: number;
        readonly meanY: number;
        readonly residualSumSq: number;
        readonly dof: number;
        readonly count: number;
      }

      const segments: SegmentRecord[] = [];
      for (let start = 0; start + segLen <= n; start += step) {
        const segX = ascX.slice(start, start + segLen);
        const segY = ascY.slice(start, start + segLen);
        const stats = analyzeSegmentLinearDetrended(segX, segY);
        // Cochran-orthogonal peak-exclusion score: penalizes elevated signal (peaks/tails)
        // and steep flanks (slopes) plus spike artifacts while preserving unbiased noise variance.
        const score =
          Math.abs(stats.meanY - baselineRef) +
          0.65 * stats.slopeSpan +
          0.25 * stats.residualRms;
        segments.push({
          score,
          meanY: stats.meanY,
          residualSumSq: stats.residualSumSq,
          dof: stats.dof,
          count: segLen,
        });
      }

      if (segments.length === 0) {
        const stats = analyzeSegmentLinearDetrended(ascX, ascY);
        sigmaNoise = stats.residualRms;
        baselineMeanInNoise = stats.meanY;
        noisePointCount = n;
      } else {
        segments.sort((a, b) => a.score - b.score);
        const keepCount = Math.max(1, Math.ceil(segments.length * quietQuantile));
        const chosen = segments.slice(0, keepCount);

        let pooledSumSq = 0;
        let pooledDof = 0;
        let meanAcc = 0;
        let pts = 0;
        for (const seg of chosen) {
          pooledSumSq += seg.residualSumSq;
          pooledDof += seg.dof;
          meanAcc += seg.meanY;
          pts += seg.count;
        }
        sigmaNoise = Math.sqrt(pooledSumSq / Math.max(1, pooledDof));
        baselineMeanInNoise = meanAcc / chosen.length;
        noisePointCount = Math.min(n, pts);
      }
    }
  }

  const signalLod = 3.3 * sigmaNoise;
  const signalLoq = 10.0 * sigmaNoise;

  const peakInputs: PeakSnrInput[] =
    options.peaks && options.peaks.length > 0
      ? [...options.peaks]
      : [
          {
            amplitude:
              options.peakHeight !== undefined
                ? options.peakHeight
                : Math.max(0, Math.max(...cleanY) - baselineMeanInNoise),
            label: "Primary Peak",
          },
        ];

  const computeSnr = (height: number): number => {
    if (height <= 0) return 0;
    if (sigmaNoise <= 0) return Number.POSITIVE_INFINITY;
    return height / sigmaNoise;
  };

  const peakEvaluations: PeakSnrEvaluation[] = peakInputs.map((pk, index) => {
    const snr = computeSnr(pk.amplitude);
    return {
      index,
      ...(pk.label !== undefined ? { label: pk.label } : {}),
      ...(pk.center !== undefined ? { center: pk.center } : {}),
      height: pk.amplitude,
      snr,
      aboveLod: snr >= 3.3,
      aboveLoq: snr >= 10.0,
    };
  });

  const primaryPeakHeight =
    options.peakHeight !== undefined
      ? options.peakHeight
      : peakEvaluations.reduce((maxH, item) => Math.max(maxH, item.height), 0);
  const primarySnr = computeSnr(primaryPeakHeight);

  const hasValidSlope =
    options.calibrationSlope !== undefined &&
    Number.isFinite(options.calibrationSlope) &&
    options.calibrationSlope > 0;

  const lod = hasValidSlope ? (3.3 * sigmaNoise) / options.calibrationSlope! : null;
  const loq = hasValidSlope ? (10.0 * sigmaNoise) / options.calibrationSlope! : null;

  return {
    sigmaNoise,
    noisePointCount,
    noiseMethod,
    ...(effectiveNoiseRange !== undefined ? { effectiveNoiseRange } : {}),
    peakHeight: primaryPeakHeight,
    snr: primarySnr,
    signalLod,
    signalLoq,
    lod,
    loq,
    ...(hasValidSlope ? { calibrationSlope: options.calibrationSlope } : {}),
    peakEvaluations,
  };
}
