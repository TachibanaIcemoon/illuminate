/**
 * Multivariate Chemometrics Principal Component Analysis (PCA)
 * via Cyclic Rutishauser-Jacobi Eigen-Decomposition / Dual SVD.
 *
 * Capabilities:
 * - Preprocessing: none, mean-centering, Pareto scaling (1/sqrt(SD)), and unit-variance autoscaling (1/SD)
 * - Exact symmetric Rutishauser-Jacobi eigensolver (with dual Gram O(n^3) path when p > n)
 * - Deterministic loading/score sign convention, exact eigenvalues, singular values, % explained & cumulative %
 * - PC scores T (n x A), orthonormal loadings P (p x A), reconstructed matrices, and residual matrix E
 * - Hotelling's T^2 statistics + exact finite-sample F-distribution 95% (and custom alpha) thresholds
 * - Q-residuals (Squared Prediction Error, SPE) + Jackson-Mudholkar (1979) 95% threshold
 * - New-observation projection & publication-ready biplot <svg> with 95% Hotelling confidence ellipse
 */

export type PcaScalingMode =
  | "none"
  | "mean-center"
  | "pareto"
  | "unit-variance"
  | "autoscale";

export type HotellingT2Formula =
  | "hotelling-f"
  | "simca-predictive"
  | "chi-square";

export interface PcaBiplotSvgOptions {
  width?: number;
  height?: number;
  /** 1-based PC index for horizontal axis (default: 1). */
  pcX?: number;
  /** 1-based PC index for vertical axis (default: 2, falls back to 1 if numComponents === 1). */
  pcY?: number;
  title?: string;
  showEllipse?: boolean;
  showSampleLabels?: boolean;
  showLoadingVectors?: boolean;
}

export interface PcaOptions {
  /** Preprocessing scaling mode (default: "mean-center"). */
  scaling?: PcaScalingMode;
  /** Number of retained principal components A (default: min(n - 1, p), or min(n, p) if scaling === "none"). */
  numComponents?: number;
  /** Significance level alpha for Hotelling T^2 and Q-residual outlier thresholds (default: 0.05). */
  alpha?: number;
  /** Finite-sample Hotelling T^2 threshold formula (default: "hotelling-f"). */
  t2Formula?: HotellingT2Formula;
  sampleLabels?: readonly string[];
  variableLabels?: readonly string[];
  sampleGroups?: readonly string[];
  maxJacobiSweeps?: number;
  jacobiTolerance?: number;
  biplotOptions?: PcaBiplotSvgOptions;
}

export interface JacobiEigenResult {
  eigenvalues: number[];
  /** Orthonormal eigenvectors stored column-wise: eigenvectors[row][col] corresponds to eigenvalues[col]. */
  eigenvectors: number[][];
  sweeps: number;
  converged: boolean;
}

export interface PcaComponentSummary {
  /** 1-based component number (1..A). */
  component: number;
  eigenvalue: number;
  singularValue: number;
  explainedVariancePercent: number;
  cumulativeVariancePercent: number;
  scores: number[];
  loadings: number[];
}

export interface PcaSampleDiagnostics {
  sampleIndex: number;
  label: string;
  group?: string;
  scores: number[];
  hotellingT2: number;
  isHotellingOutlier: boolean;
  qResidualSpe: number;
  isQResidualOutlier: boolean;
}

export interface PcaProjectedSample extends PcaSampleDiagnostics {
  preprocessedSample: number[];
  reconstructedPreprocessed: number[];
  reconstructedOriginal: number[];
  residualPreprocessed: number[];
}

export interface PcaResult {
  nSamples: number;
  nVariables: number;
  numComponents: number;
  effectiveRank: number;
  scaling: PcaScalingMode;
  alpha: number;
  t2Formula: HotellingT2Formula;
  sampleLabels: string[];
  variableLabels: string[];
  sampleGroups?: string[];
  columnMeans: number[];
  columnStdDevs: number[];
  columnScales: number[];
  zeroVarianceColumns: number[];
  preprocessedMatrix: number[][];
  totalVariance: number;
  /** Retained A eigenvalues (PC1..PCA). */
  eigenvalues: number[];
  /** Full spectrum of min(n, p) eigenvalues sorted descending. */
  allEigenvalues: number[];
  /** Retained A singular values of preprocessed X: sigma_k = sqrt((n - 1) * lambda_k). */
  singularValues: number[];
  /** % variance explained by each retained component relative to total dataset variance. */
  explainedVariancePercent: number[];
  /** Cumulative % variance explained across retained components 1..A. */
  cumulativeVariancePercent: number[];
  /** % variance explained across the full eigenvalue spectrum. */
  allExplainedVariancePercent: number[];
  /** Cumulative % variance explained across the full eigenvalue spectrum. */
  allCumulativeVariancePercent: number[];
  /** Score matrix T of shape (nSamples x numComponents). */
  scores: number[][];
  /** Orthonormal loading matrix P of shape (nVariables x numComponents) such that X_hat = T * P^T. */
  loadings: number[][];
  reconstructedPreprocessed: number[][];
  reconstructedOriginal: number[][];
  residualMatrix: number[][];
  hotellingT2: number[];
  /** Exact 95% (alpha = 0.05) Hotelling T^2 threshold under t2Formula. */
  hotellingT2Threshold95: number;
  /** Hotelling T^2 threshold at configured alpha. */
  hotellingT2AlphaThreshold: number;
  /** Predictive SIMCA 95% Hotelling T^2 threshold: A*(n^2 - 1)/(n*(n - A)) * F_0.95(A, n - A). */
  hotellingT2PredictiveThreshold95: number;
  hotellingT2OutlierIndices: number[];
  /** Q-residuals (Squared Prediction Error, SPE) per sample. */
  qResiduals: number[];
  /** Alias for qResiduals (Squared Prediction Error, SPE). */
  spe: number[];
  /** Jackson-Mudholkar (1979) 95% (alpha = 0.05) Q-residual threshold. */
  qResidualThreshold95: number;
  /** Jackson-Mudholkar Q-residual threshold at configured alpha. */
  qResidualAlphaThreshold: number;
  qResidualOutlierIndices: number[];
  components: PcaComponentSummary[];
  sampleDiagnostics: PcaSampleDiagnostics[];
  jacobiSweeps: number;
  jacobiConverged: boolean;
  biplotSvg: string;
}

// ============================================================================
// Exact Statistical Special Functions (Lanczos lgamma, erf, Incomplete Beta, F)
// ============================================================================

const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const x = z - 1;
  let sum = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    sum += LANCZOS_COEFFS[i] / (x + i);
  }
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(sum);
}

function erfcApprox(x: number): number {
  // Abramowitz & Stegun / Chebyshev rational approximation for erfc(|x|), accuracy ~1.2e-7,
  // refined via series/continued-fraction to ~1e-15 using incomplete gamma / Taylor-CF.
  const z = Math.abs(x);
  if (z === 0) return 1;
  if (z > 27) return x > 0 ? 0 : 2;

  let result: number;
  if (z < 2.0) {
    // Power series for erf(z) = (2/sqrt(pi)) * exp(-z^2) * sum_{n=0}^inf (2^n z^(2n+1)) / (1*3*...*(2n+1))
    const z2 = 2 * z * z;
    let term = z;
    let sum = z;
    for (let n = 1; n <= 80; n++) {
      term *= z2 / (2 * n + 1);
      sum += term;
      if (Math.abs(term) <= 1e-16 * Math.abs(sum)) break;
    }
    const erfVal = (2 / Math.sqrt(Math.PI)) * Math.exp(-z * z) * sum;
    result = 1 - erfVal;
  } else {
    // Lentz continued fraction for erfc(z) = exp(-z^2)/sqrt(pi) * CF
    const tiny = 1e-30;
    let b = z;
    let c = 1 / tiny;
    let d = 1 / b;
    let h = d;
    for (let m = 1; m <= 120; m++) {
      const a = 0.5 * m;
      b = m % 2 === 1 ? 1 : z;
      d = b + a * d;
      if (Math.abs(d) < tiny) d = tiny;
      c = b + a / c;
      if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d;
      const delta = c * d;
      h *= delta;
      if (Math.abs(delta - 1) < 1e-15) break;
    }
    result = (Math.exp(-z * z) / Math.sqrt(Math.PI)) * h;
  }
  return x >= 0 ? result : 2 - result;
}

function standardNormalCdf(z: number): number {
  return 0.5 * erfcApprox(-z / Math.SQRT2);
}

/**
 * Exact standard normal quantile Phi^{-1}(p) using Acklam's rational seed + Halley step (~1e-15 precision).
 */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) {
    throw new RangeError(`normalQuantile requires p in (0, 1); got ${p}`);
  }

  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let x: number;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x =
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    x =
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x =
      -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }

  // One Halley refinement step for full machine accuracy
  const err = standardNormalCdf(x) - p;
  const pdf = Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  if (pdf > 0) {
    const u = err / pdf;
    x -= u / (1 + 0.5 * x * u);
  }
  return x;
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const maxIter = 200;
  const eps = 1e-15;
  const fpMin = 1e-30;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= eps) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const logBt =
    logGamma(a + b) -
    logGamma(a) -
    logGamma(b) +
    a * Math.log(x) +
    b * Math.log(1 - x);
  const bt = Math.exp(logBt);

  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (bt * betaContinuedFraction(1 - x, b, a)) / b;
}

function inverseRegularizedIncompleteBeta(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;

  let lo = 0;
  let hi = 1;
  let x = a / (a + b);
  const logBeta = logGamma(a) + logGamma(b) - logGamma(a + b);

  for (let iter = 0; iter < 80; iter++) {
    x = Math.min(Math.max(x, lo + 1e-15 * (hi - lo)), hi - 1e-15 * (hi - lo));
    const fx = regularizedIncompleteBeta(x, a, b) - p;
    if (Math.abs(fx) <= 1e-14 || hi - lo <= 1e-15) break;

    if (fx < 0) {
      lo = x;
    } else {
      hi = x;
    }

    const logPdf = (a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) - logBeta;
    const pdf = Math.exp(logPdf);
    const candidate = pdf > 1e-30 ? x - fx / pdf : 0.5 * (lo + hi);
    if (candidate > lo && candidate < hi) {
      x = candidate;
    } else {
      x = 0.5 * (lo + hi);
    }
  }
  return x;
}

/**
 * Exact quantile F_p(d1, d2) of the central F-distribution via regularized incomplete beta inversion.
 */
export function fDistributionQuantile(p: number, d1: number, d2: number): number {
  if (!(p > 0 && p < 1)) {
    throw new RangeError(`fDistributionQuantile requires p in (0, 1); got ${p}`);
  }
  if (!(d1 > 0 && d2 > 0)) {
    throw new RangeError(`fDistributionQuantile requires positive degrees of freedom; got (${d1}, ${d2})`);
  }
  const u = inverseRegularizedIncompleteBeta(p, 0.5 * d1, 0.5 * d2);
  return (d2 * u) / (d1 * (1 - u));
}

/**
 * Chi-square quantile chi^2_p(df) via Wilson-Hilferty seed + incomplete gamma / F(df, inf) limit.
 * Uses exact regularizedIncompleteBeta(u, df/2, M/2) -> limit via series/CF incomplete gamma.
 */
function regularizedLowerGamma(a: number, x: number): number {
  if (x <= 0) return 0;
  const logGa = logGamma(a);
  if (x < a + 1) {
    let ap = a;
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n <= 200; n++) {
      ap += 1;
      term *= x / ap;
      sum += term;
      if (Math.abs(term) <= 1e-15 * Math.abs(sum)) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGa);
  }
  // Upper continued fraction
  const fpMin = 1e-30;
  let b = x + 1 - a;
  let c = 1 / fpMin;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = b + an / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) <= 1e-15) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - logGa) * h;
}

export function chiSquareQuantile(p: number, df: number): number {
  if (!(p > 0 && p < 1)) {
    throw new RangeError(`chiSquareQuantile requires p in (0, 1); got ${p}`);
  }
  if (!(df > 0)) {
    throw new RangeError(`chiSquareQuantile requires df > 0; got ${df}`);
  }
  const z = normalQuantile(p);
  const wh = 1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df));
  let x = Math.max(1e-6, df * Math.pow(Math.max(0.05, wh), 3));
  let lo = 0;
  let hi = Math.max(df + 20 * Math.sqrt(2 * df), 4 * x, 20);
  while (regularizedLowerGamma(0.5 * df, 0.5 * hi) < p) {
    hi *= 2;
  }

  const a = 0.5 * df;
  const logGa = logGamma(a);
  for (let iter = 0; iter < 80; iter++) {
    const u = 0.5 * x;
    const fx = regularizedLowerGamma(a, u) - p;
    if (Math.abs(fx) <= 1e-14 || hi - lo <= 1e-14) break;
    if (fx < 0) lo = x;
    else hi = x;
    const pdf = 0.5 * Math.exp((a - 1) * Math.log(u) - u - logGa);
    const next = pdf > 1e-30 ? x - fx / pdf : 0.5 * (lo + hi);
    x = next > lo && next < hi ? next : 0.5 * (lo + hi);
  }
  return x;
}

// ============================================================================
// Cyclic Rutishauser-Jacobi Symmetric Eigen-Decomposition
// ============================================================================

/**
 * Computes exact eigenvalues (sorted descending) and orthonormal eigenvectors (columns)
 * of a real symmetric matrix using Cyclic Rutishauser-Jacobi plane rotations.
 */
export function jacobiSymmetricEigen(
  matrix: readonly (readonly number[])[],
  maxSweeps = 100,
  tolerance = 1e-13
): JacobiEigenResult {
  const m = matrix.length;
  if (m === 0) {
    throw new RangeError("jacobiSymmetricEigen requires a non-empty square matrix.");
  }
  for (let i = 0; i < m; i++) {
    if (matrix[i].length !== m) {
      throw new RangeError(`jacobiSymmetricEigen requires a square matrix; row ${i} has length ${matrix[i].length}, expected ${m}.`);
    }
  }

  if (m === 1) {
    const val = matrix[0][0];
    if (!Number.isFinite(val)) {
      throw new RangeError("jacobiSymmetricEigen input contains non-finite numbers.");
    }
    return {
      eigenvalues: [val],
      eigenvectors: [[1]],
      sweeps: 0,
      converged: true,
    };
  }

  // Symmetrized working copy D and identity eigenvector accumulator V
  const D: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (__, j) => {
      const v = 0.5 * (matrix[i][j] + matrix[j][i]);
      if (!Number.isFinite(v)) {
        throw new RangeError(`jacobiSymmetricEigen input contains non-finite value at (${i}, ${j}).`);
      }
      return v;
    })
  );

  const V: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (__, j) => (i === j ? 1 : 0))
  );

  let frobSq = 0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      frobSq += D[i][j] * D[i][j];
    }
  }
  const stopThreshold = tolerance * Math.max(1, Math.sqrt(frobSq));

  let converged = false;
  let sweepsDone = 0;

  for (let sweep = 1; sweep <= maxSweeps; sweep++) {
    let offDiagSq = 0;
    for (let p = 0; p < m - 1; p++) {
      for (let q = p + 1; q < m; q++) {
        offDiagSq += D[p][q] * D[p][q];
      }
    }
    const offDiagNorm = Math.sqrt(2 * offDiagSq);
    if (offDiagNorm <= stopThreshold) {
      converged = true;
      sweepsDone = sweep - 1;
      break;
    }

    const sweepPivotFloor = sweep <= 3 ? (0.2 * offDiagNorm) / (m * m) : 0;

    for (let p = 0; p < m - 1; p++) {
      for (let q = p + 1; q < m; q++) {
        const apq = D[p][q];
        const absApq = Math.abs(apq);
        if (absApq === 0) continue;

        const app = D[p][p];
        const aqq = D[q][q];

        if (sweep > 3 && absApq <= 1e-16 * (Math.abs(app) + Math.abs(aqq))) {
          D[p][q] = 0;
          D[q][p] = 0;
          continue;
        }
        if (absApq < sweepPivotFloor) continue;

        const diff = aqq - app;
        let t: number;
        if (absApq <= 1e-30 * Math.abs(diff)) {
          t = apq / diff;
        } else {
          const tau = diff / (2 * apq);
          t =
            tau >= 0
              ? 1 / (tau + Math.sqrt(1 + tau * tau))
              : -1 / (-tau + Math.sqrt(1 + tau * tau));
        }

        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;
        const tauRot = s / (1 + c);

        D[p][p] = app - t * apq;
        D[q][q] = aqq + t * apq;
        D[p][q] = 0;
        D[q][p] = 0;

        for (let k = 0; k < m; k++) {
          if (k === p || k === q) continue;
          const dkp = D[k][p];
          const dkq = D[k][q];
          const newKp = dkp - s * (dkq + tauRot * dkp);
          const newKq = dkq + s * (dkp - tauRot * dkq);
          D[k][p] = newKp;
          D[p][k] = newKp;
          D[k][q] = newKq;
          D[q][k] = newKq;
        }

        for (let r = 0; r < m; r++) {
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = vrp - s * (vrq + tauRot * vrp);
          V[r][q] = vrq + s * (vrp - tauRot * vrq);
        }
      }
    }
    sweepsDone = sweep;
  }

  if (!converged) {
    let offDiagSq = 0;
    for (let p = 0; p < m - 1; p++) {
      for (let q = p + 1; q < m; q++) {
        offDiagSq += D[p][q] * D[p][q];
      }
    }
    if (Math.sqrt(2 * offDiagSq) <= Math.max(stopThreshold * 10, 1e-10)) {
      converged = true;
    }
  }

  // Sort eigenvalues descending and permute eigenvector columns accordingly
  const order = Array.from({ length: m }, (_, idx) => idx).sort(
    (a, b) => D[b][b] - D[a][a]
  );

  const eigenvalues = order.map((col) => D[col][col]);
  const eigenvectors = Array.from({ length: m }, (_, row) =>
    order.map((col) => V[row][col])
  );

  return {
    eigenvalues,
    eigenvectors,
    sweeps: sweepsDone,
    converged,
  };
}

// ============================================================================
// Threshold Helpers: Hotelling's T^2 & Jackson-Mudholkar Q-Residuals (SPE)
// ============================================================================

export function computeHotellingT2Threshold(
  nSamples: number,
  effectiveRank: number,
  alpha = 0.05,
  formula: HotellingT2Formula = "hotelling-f"
): number {
  if (effectiveRank <= 0) return 0;
  const p = 1 - alpha;

  if (formula === "chi-square" || nSamples <= effectiveRank) {
    return chiSquareQuantile(p, effectiveRank);
  }

  const fCrit = fDistributionQuantile(p, effectiveRank, nSamples - effectiveRank);
  if (formula === "simca-predictive") {
    return ((effectiveRank * (nSamples * nSamples - 1)) / (nSamples * (nSamples - effectiveRank))) * fCrit;
  }
  return ((effectiveRank * (nSamples - 1)) / (nSamples - effectiveRank)) * fCrit;
}

/**
 * Jackson & Mudholkar (1979) critical threshold Q_alpha for PCA Squared Prediction Error (SPE).
 */
export function computeJacksonMudholkarQThreshold(
  unretainedEigenvalues: readonly number[],
  alpha = 0.05
): number {
  let theta1 = 0;
  let theta2 = 0;
  let theta3 = 0;
  for (const lam of unretainedEigenvalues) {
    if (lam > 0) {
      theta1 += lam;
      const lam2 = lam * lam;
      theta2 += lam2;
      theta3 += lam2 * lam;
    }
  }

  if (theta1 <= 1e-15 || theta2 <= 1e-30) {
    return 0;
  }

  const zAlpha = normalQuantile(1 - alpha);
  const h0 = 1 - (2 * theta1 * theta3) / (3 * theta2 * theta2);

  if (Math.abs(h0) < 1e-6) {
    return theta1 * Math.exp((zAlpha * Math.sqrt(2 * theta2)) / theta1 - theta2 / (theta1 * theta1));
  }

  const base =
    1 +
    (h0 * zAlpha * Math.sqrt(2 * theta2)) / theta1 +
    (theta2 * h0 * (h0 - 1)) / (theta1 * theta1);

  if (base <= 0) {
    return 0;
  }
  return theta1 * Math.pow(base, 1 / h0);
}

// ============================================================================
// Core Chemometrics PCA Engine
// ============================================================================

function enforceDeterministicLoadingSign(loadingVec: number[]): void {
  let maxAbs = -1;
  let pivotIdx = 0;
  for (let j = 0; j < loadingVec.length; j++) {
    const absVal = Math.abs(loadingVec[j]);
    if (absVal > maxAbs + 1e-12 * Math.max(1, maxAbs)) {
      maxAbs = absVal;
      pivotIdx = j;
    }
  }
  if (loadingVec[pivotIdx] < 0) {
    for (let j = 0; j < loadingVec.length; j++) {
      loadingVec[j] = -loadingVec[j];
    }
  }
}

function orthogonalizeAgainstBasis(vec: number[], basis: readonly (readonly number[])[]): number {
  // Two-pass Modified Gram-Schmidt (DGKS re-orthogonalization)
  for (let pass = 0; pass < 2; pass++) {
    for (const b of basis) {
      let dot = 0;
      for (let j = 0; j < vec.length; j++) dot += vec[j] * b[j];
      for (let j = 0; j < vec.length; j++) vec[j] -= dot * b[j];
    }
  }
  let normSq = 0;
  for (let j = 0; j < vec.length; j++) normSq += vec[j] * vec[j];
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let j = 0; j < vec.length; j++) vec[j] /= norm;
  }
  return norm;
}

export function computePcaJacobi(
  data: readonly (readonly number[])[],
  options: PcaOptions = {}
): PcaResult {
  const n = data.length;
  if (n < 2) {
    throw new RangeError(`PCA requires at least 2 observations (rows); received ${n}.`);
  }
  const p = data[0]?.length ?? 0;
  if (p < 1) {
    throw new RangeError("PCA requires at least 1 variable (column).");
  }
  for (let i = 0; i < n; i++) {
    if (data[i].length !== p) {
      throw new RangeError(
        `Ragged data matrix: row ${i} has ${data[i].length} columns, expected ${p}.`
      );
    }
    for (let j = 0; j < p; j++) {
      if (!Number.isFinite(data[i][j])) {
        throw new RangeError(`Data matrix contains non-finite entry at row ${i}, col ${j}.`);
      }
    }
  }

  const scaling: PcaScalingMode = options.scaling ?? "mean-center";
  const alpha = options.alpha ?? 0.05;
  if (!(alpha > 0 && alpha < 1)) {
    throw new RangeError(`PCA alpha must lie strictly in (0, 1); got ${alpha}.`);
  }
  const t2Formula: HotellingT2Formula = options.t2Formula ?? "hotelling-f";

  const maxRankBound = Math.min(n, p);
  const defaultNumComponents =
    scaling === "none" ? maxRankBound : Math.max(1, Math.min(n - 1, p));
  const numComponents = options.numComponents ?? defaultNumComponents;
  if (
    !Number.isInteger(numComponents) ||
    numComponents < 1 ||
    numComponents > maxRankBound
  ) {
    throw new RangeError(
      `numComponents must be an integer in [1, ${maxRankBound}]; got ${numComponents}.`
    );
  }

  const sampleLabels =
    options.sampleLabels && options.sampleLabels.length === n
      ? [...options.sampleLabels]
      : Array.from({ length: n }, (_, i) => `S${i + 1}`);
  const variableLabels =
    options.variableLabels && options.variableLabels.length === p
      ? [...options.variableLabels]
      : Array.from({ length: p }, (_, j) => `V${j + 1}`);
  const sampleGroups =
    options.sampleGroups && options.sampleGroups.length === n
      ? [...options.sampleGroups]
      : undefined;

  // 1. Compute column means, sample standard deviations, and preprocessing scale factors
  const columnMeans = new Array<number>(p).fill(0);
  const columnStdDevs = new Array<number>(p).fill(0);
  const columnScales = new Array<number>(p).fill(1);
  const zeroVarianceColumns: number[] = [];

  for (let j = 0; j < p; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += data[i][j];
    const mean = sum / n;

    let ssd = 0;
    for (let i = 0; i < n; i++) {
      const d = data[i][j] - mean;
      ssd += d * d;
    }
    const sd = Math.sqrt(ssd / (n - 1));
    columnStdDevs[j] = sd;

    if (sd <= 1e-15) {
      zeroVarianceColumns.push(j);
    }

    if (scaling === "none") {
      columnMeans[j] = 0;
      columnScales[j] = 1;
    } else if (scaling === "mean-center") {
      columnMeans[j] = mean;
      columnScales[j] = 1;
    } else if (scaling === "pareto") {
      columnMeans[j] = mean;
      columnScales[j] = sd > 1e-15 ? Math.sqrt(sd) : 1;
    } else {
      // "unit-variance" | "autoscale"
      columnMeans[j] = mean;
      columnScales[j] = sd > 1e-15 ? sd : 1;
    }
  }

  // 2. Build preprocessed matrix X_proc (n x p) and exact total variance
  let totalFrobSq = 0;
  const X: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: p }, (__, j) => {
      const val = (data[i][j] - columnMeans[j]) / columnScales[j];
      totalFrobSq += val * val;
      return val;
    })
  );
  const totalVariance = totalFrobSq / (n - 1);

  // 3. Primal (p <= n) or Dual (p > n) Cyclic Rutishauser-Jacobi Eigen-Decomposition
  const maxSweeps = options.maxJacobiSweeps ?? 100;
  const jacobiTol = options.jacobiTolerance ?? 1e-13;

  let rawEigenvalues: number[];
  const loadingColumns: number[][] = [];
  let jacobiSweeps: number;
  let jacobiConverged: boolean;

  if (p <= n) {
    // Primal covariance/dispersion matrix C = (1 / (n - 1)) * X^T * X  (p x p)
    const C: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const invDf = 1 / (n - 1);
    for (let j1 = 0; j1 < p; j1++) {
      for (let j2 = j1; j2 < p; j2++) {
        let dot = 0;
        for (let i = 0; i < n; i++) {
          dot += X[i][j1] * X[i][j2];
        }
        const cov = dot * invDf;
        C[j1][j2] = cov;
        C[j2][j1] = cov;
      }
    }

    const eig = jacobiSymmetricEigen(C, maxSweeps, jacobiTol);
    jacobiSweeps = eig.sweeps;
    jacobiConverged = eig.converged;
    rawEigenvalues = eig.eigenvalues.slice(0, maxRankBound).map((v) => (v > 0 ? v : 0));

    for (let k = 0; k < numComponents; k++) {
      const pVec = Array.from({ length: p }, (_, j) => eig.eigenvectors[j][k]);
      enforceDeterministicLoadingSign(pVec);
      loadingColumns.push(pVec);
    }
  } else {
    // Dual Gram matrix G = (1 / (n - 1)) * X * X^T  (n x n), faster when p > n (spectral data)
    const G: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const invDf = 1 / (n - 1);
    for (let i1 = 0; i1 < n; i1++) {
      for (let i2 = i1; i2 < n; i2++) {
        let dot = 0;
        for (let j = 0; j < p; j++) {
          dot += X[i1][j] * X[i2][j];
        }
        const gVal = dot * invDf;
        G[i1][i2] = gVal;
        G[i2][i1] = gVal;
      }
    }

    const eig = jacobiSymmetricEigen(G, maxSweeps, jacobiTol);
    jacobiSweeps = eig.sweeps;
    jacobiConverged = eig.converged;
    rawEigenvalues = eig.eigenvalues.slice(0, maxRankBound).map((v) => (v > 0 ? v : 0));

    const normFloor = 1e-13 * Math.sqrt((n - 1) * Math.max(1, rawEigenvalues[0] ?? 0));
    for (let k = 0; k < numComponents; k++) {
      const pVec = new Array<number>(p).fill(0);
      for (let i = 0; i < n; i++) {
        const uik = eig.eigenvectors[i][k];
        for (let j = 0; j < p; j++) {
          pVec[j] += X[i][j] * uik;
        }
      }

      const norm = orthogonalizeAgainstBasis(pVec, loadingColumns);
      if (norm <= normFloor) {
        // Complete orthonormal basis vector in nullspace when lambda_k === 0
        for (let basisCol = 0; basisCol < p; basisCol++) {
          for (let j = 0; j < p; j++) pVec[j] = j === basisCol ? 1 : 0;
          if (orthogonalizeAgainstBasis(pVec, loadingColumns) > 0.1) {
            break;
          }
        }
      }
      enforceDeterministicLoadingSign(pVec);
      loadingColumns.push(pVec);
    }
  }

  // Zero-clamp eigenvalues at numerical noise relative to leading eigenvalue
  const eigNoiseTol = 1e-14 * Math.max(1, rawEigenvalues[0] ?? 0);
  const allEigenvalues = rawEigenvalues.map((lam) => (lam > eigNoiseTol ? lam : 0));
  const eigenvalues = allEigenvalues.slice(0, numComponents);
  const singularValues = eigenvalues.map((lam) => Math.sqrt((n - 1) * lam));

  // 4. Explained & cumulative variance percentages
  const allExplainedVariancePercent = allEigenvalues.map((lam) =>
    totalVariance > 0 ? (lam / totalVariance) * 100 : 0
  );
  const allCumulativeVariancePercent: number[] = [];
  let runningPct = 0;
  for (const pct of allExplainedVariancePercent) {
    runningPct += pct;
    allCumulativeVariancePercent.push(runningPct);
  }

  const explainedVariancePercent = allExplainedVariancePercent.slice(0, numComponents);
  const cumulativeVariancePercent = allCumulativeVariancePercent.slice(0, numComponents);

  // 5. Loadings matrix P (p x A) and Scores matrix T = X * P (n x A)
  const loadings: number[][] = Array.from({ length: p }, (_, j) =>
    Array.from({ length: numComponents }, (__, k) => loadingColumns[k][j])
  );

  const scores: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: numComponents }, (__, k) => {
      let s = 0;
      const pCol = loadingColumns[k];
      for (let j = 0; j < p; j++) {
        s += X[i][j] * pCol[j];
      }
      return s;
    })
  );

  // 6. Reconstruction X_hat = T * P^T, original-scale reconstruction, residuals E, and Q-residuals (SPE)
  const reconstructedPreprocessed: number[][] = Array.from({ length: n }, () =>
    new Array<number>(p).fill(0)
  );
  const reconstructedOriginal: number[][] = Array.from({ length: n }, () =>
    new Array<number>(p).fill(0)
  );
  const residualMatrix: number[][] = Array.from({ length: n }, () =>
    new Array<number>(p).fill(0)
  );
  const qResiduals = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    let speSum = 0;
    for (let j = 0; j < p; j++) {
      let xHat = 0;
      for (let k = 0; k < numComponents; k++) {
        xHat += scores[i][k] * loadings[j][k];
      }
      const err = X[i][j] - xHat;
      reconstructedPreprocessed[i][j] = xHat;
      reconstructedOriginal[i][j] = xHat * columnScales[j] + columnMeans[j];
      residualMatrix[i][j] = err;
      speSum += err * err;
    }
    qResiduals[i] = speSum;
  }

  // 7. Hotelling's T^2 and exact thresholds + Jackson-Mudholkar Q thresholds
  const t2EigFloor = 1e-12 * Math.max(1, allEigenvalues[0] ?? 0);
  let effectiveRank = 0;
  for (let k = 0; k < numComponents; k++) {
    if (eigenvalues[k] > t2EigFloor) {
      effectiveRank++;
    }
  }

  const hotellingT2 = Array.from({ length: n }, (_, i) => {
    let t2 = 0;
    for (let k = 0; k < numComponents; k++) {
      if (eigenvalues[k] > t2EigFloor) {
        const tik = scores[i][k];
        t2 += (tik * tik) / eigenvalues[k];
      }
    }
    return t2;
  });

  const hotellingT2Threshold95 = computeHotellingT2Threshold(
    n,
    effectiveRank,
    0.05,
    t2Formula
  );
  const hotellingT2AlphaThreshold =
    alpha === 0.05
      ? hotellingT2Threshold95
      : computeHotellingT2Threshold(n, effectiveRank, alpha, t2Formula);
  const hotellingT2PredictiveThreshold95 = computeHotellingT2Threshold(
    n,
    effectiveRank,
    0.05,
    "simca-predictive"
  );

  const unretainedEigenvalues = allEigenvalues.slice(numComponents);
  const qResidualThreshold95 = computeJacksonMudholkarQThreshold(
    unretainedEigenvalues,
    0.05
  );
  const qResidualAlphaThreshold =
    alpha === 0.05
      ? qResidualThreshold95
      : computeJacksonMudholkarQThreshold(unretainedEigenvalues, alpha);

  const hotellingT2OutlierIndices: number[] = [];
  const qResidualOutlierIndices: number[] = [];

  const sampleDiagnostics: PcaSampleDiagnostics[] = Array.from({ length: n }, (_, i) => {
    const isT2Out =
      hotellingT2AlphaThreshold > 0 && hotellingT2[i] > hotellingT2AlphaThreshold;
    const isQOut =
      qResidualAlphaThreshold > 0 && qResiduals[i] > qResidualAlphaThreshold + 1e-14;
    if (isT2Out) hotellingT2OutlierIndices.push(i);
    if (isQOut) qResidualOutlierIndices.push(i);
    return {
      sampleIndex: i,
      label: sampleLabels[i],
      group: sampleGroups?.[i],
      scores: [...scores[i]],
      hotellingT2: hotellingT2[i],
      isHotellingOutlier: isT2Out,
      qResidualSpe: qResiduals[i],
      isQResidualOutlier: isQOut,
    };
  });

  const components: PcaComponentSummary[] = Array.from(
    { length: numComponents },
    (_, k) => ({
      component: k + 1,
      eigenvalue: eigenvalues[k],
      singularValue: singularValues[k],
      explainedVariancePercent: explainedVariancePercent[k],
      cumulativeVariancePercent: cumulativeVariancePercent[k],
      scores: Array.from({ length: n }, (__, i) => scores[i][k]),
      loadings: [...loadingColumns[k]],
    })
  );

  const partialResult: Omit<PcaResult, "biplotSvg"> = {
    nSamples: n,
    nVariables: p,
    numComponents,
    effectiveRank,
    scaling,
    alpha,
    t2Formula,
    sampleLabels,
    variableLabels,
    sampleGroups,
    columnMeans,
    columnStdDevs,
    columnScales,
    zeroVarianceColumns,
    preprocessedMatrix: X,
    totalVariance,
    eigenvalues,
    allEigenvalues,
    singularValues,
    explainedVariancePercent,
    cumulativeVariancePercent,
    allExplainedVariancePercent,
    allCumulativeVariancePercent,
    scores,
    loadings,
    reconstructedPreprocessed,
    reconstructedOriginal,
    residualMatrix,
    hotellingT2,
    hotellingT2Threshold95,
    hotellingT2AlphaThreshold,
    hotellingT2PredictiveThreshold95,
    hotellingT2OutlierIndices,
    qResiduals,
    spe: [...qResiduals],
    qResidualThreshold95,
    qResidualAlphaThreshold,
    qResidualOutlierIndices,
    components,
    sampleDiagnostics,
    jacobiSweeps,
    jacobiConverged,
  };

  const biplotSvg = renderPcaBiplotSvg(
    { ...partialResult, biplotSvg: "" },
    options.biplotOptions
  );

  return {
    ...partialResult,
    biplotSvg,
  };
}

/**
 * Projects a new raw observation (length p) onto an existing calibrated PCA model,
 * computing its PC scores, reconstruction, Hotelling's T^2, Q-residual (SPE), and outlier flags.
 */
export function projectPcaSample(
  model: PcaResult,
  rawSample: readonly number[],
  label = "NewSample"
): PcaProjectedSample {
  const p = model.nVariables;
  if (rawSample.length !== p) {
    throw new RangeError(
      `projectPcaSample expected vector of length ${p}; received ${rawSample.length}.`
    );
  }
  const preprocessedSample = Array.from({ length: p }, (_, j) => {
    if (!Number.isFinite(rawSample[j])) {
      throw new RangeError(`projectPcaSample received non-finite entry at index ${j}.`);
    }
    return (rawSample[j] - model.columnMeans[j]) / model.columnScales[j];
  });

  const sampleScores = Array.from({ length: model.numComponents }, (_, k) => {
    let dot = 0;
    for (let j = 0; j < p; j++) {
      dot += preprocessedSample[j] * model.loadings[j][k];
    }
    return dot;
  });

  const reconstructedPreprocessed = new Array<number>(p).fill(0);
  const reconstructedOriginal = new Array<number>(p).fill(0);
  const residualPreprocessed = new Array<number>(p).fill(0);
  let spe = 0;

  for (let j = 0; j < p; j++) {
    let xHat = 0;
    for (let k = 0; k < model.numComponents; k++) {
      xHat += sampleScores[k] * model.loadings[j][k];
    }
    const err = preprocessedSample[j] - xHat;
    reconstructedPreprocessed[j] = xHat;
    reconstructedOriginal[j] = xHat * model.columnScales[j] + model.columnMeans[j];
    residualPreprocessed[j] = err;
    spe += err * err;
  }

  const eigFloor = 1e-12 * Math.max(1, model.allEigenvalues[0] ?? 0);
  let t2 = 0;
  for (let k = 0; k < model.numComponents; k++) {
    if (model.eigenvalues[k] > eigFloor) {
      t2 += (sampleScores[k] * sampleScores[k]) / model.eigenvalues[k];
    }
  }

  return {
    sampleIndex: -1,
    label,
    scores: sampleScores,
    hotellingT2: t2,
    isHotellingOutlier:
      model.hotellingT2AlphaThreshold > 0 && t2 > model.hotellingT2AlphaThreshold,
    qResidualSpe: spe,
    isQResidualOutlier:
      model.qResidualAlphaThreshold > 0 && spe > model.qResidualAlphaThreshold + 1e-14,
    preprocessedSample,
    reconstructedPreprocessed,
    reconstructedOriginal,
    residualPreprocessed,
  };
}

// ============================================================================
// Publication-Ready Chemometrics PCA Biplot <svg> Renderer
// ============================================================================

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const GROUP_PALETTE = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#4f46e5",
  "#65a30d",
];

export function renderPcaBiplotSvg(
  result: PcaResult,
  options: PcaBiplotSvgOptions = {}
): string {
  const width = options.width ?? 680;
  const height = options.height ?? 520;
  const margin = { top: 52, right: 48, bottom: 58, left: 68 };
  const plotW = Math.max(120, width - margin.left - margin.right);
  const plotH = Math.max(120, height - margin.top - margin.bottom);

  const pcX = options.pcX ?? 1;
  const pcY = options.pcY ?? (result.numComponents >= 2 ? 2 : 1);
  if (pcX < 1 || pcX > result.numComponents || pcY < 1 || pcY > result.numComponents) {
    throw new RangeError(
      `Biplot PC axes (${pcX}, ${pcY}) exceed retained numComponents (${result.numComponents}).`
    );
  }
  const ix = pcX - 1;
  const iy = pcY - 1;
  const is1D = ix === iy;

  const showEllipse = options.showEllipse ?? !is1D;
  const showSampleLabels = options.showSampleLabels ?? true;
  const showLoadingVectors = options.showLoadingVectors ?? true;
  const title =
    options.title ??
    `PCA Chemometrics Biplot (PC${pcX} vs PC${is1D ? " Baseline" : pcY}, ${result.scaling})`;

  const lamX = result.eigenvalues[ix] ?? 0;
  const lamY = is1D ? 0 : (result.eigenvalues[iy] ?? 0);

  // 2D Hotelling 95% confidence ellipse semi-axes in the displayed score plane
  let ellipseRx = 0;
  let ellipseRy = 0;
  if (showEllipse && !is1D && lamX > 0 && lamY > 0) {
    const t2Plane95 = computeHotellingT2Threshold(
      result.nSamples,
      2,
      0.05,
      result.t2Formula
    );
    ellipseRx = Math.sqrt(lamX * t2Plane95);
    ellipseRy = Math.sqrt(lamY * t2Plane95);
  }

  // Determine score & loading scaling factor so loading vectors co-display cleanly
  let maxScoreRadius = 0;
  for (let i = 0; i < result.nSamples; i++) {
    const sx = result.scores[i][ix];
    const sy = is1D ? 0 : result.scores[i][iy];
    maxScoreRadius = Math.max(maxScoreRadius, Math.hypot(sx, sy));
  }
  let maxLoadingRadius = 0;
  for (let j = 0; j < result.nVariables; j++) {
    const lx = result.loadings[j][ix];
    const ly = is1D ? 0 : result.loadings[j][iy];
    maxLoadingRadius = Math.max(maxLoadingRadius, Math.hypot(lx, ly));
  }

  const loadingScale =
    maxLoadingRadius > 1e-12 && maxScoreRadius > 1e-12
      ? (0.85 * maxScoreRadius) / maxLoadingRadius
      : 1;

  let xMaxAbs = Math.max(ellipseRx, 1e-6);
  let yMaxAbs = Math.max(ellipseRy, 1e-6);
  for (let i = 0; i < result.nSamples; i++) {
    xMaxAbs = Math.max(xMaxAbs, Math.abs(result.scores[i][ix]));
    if (!is1D) yMaxAbs = Math.max(yMaxAbs, Math.abs(result.scores[i][iy]));
  }
  if (showLoadingVectors) {
    for (let j = 0; j < result.nVariables; j++) {
      xMaxAbs = Math.max(xMaxAbs, Math.abs(result.loadings[j][ix] * loadingScale));
      if (!is1D) {
        yMaxAbs = Math.max(yMaxAbs, Math.abs(result.loadings[j][iy] * loadingScale));
      }
    }
  }
  if (is1D) {
    yMaxAbs = Math.max(1, 0.5 * xMaxAbs);
  }

  const xLim = xMaxAbs * 1.18;
  const yLim = yMaxAbs * 1.18;

  const mapX = (x: number): number => margin.left + ((x + xLim) / (2 * xLim)) * plotW;
  const mapY = (y: number): number => margin.top + ((yLim - y) / (2 * yLim)) * plotH;

  const originX = mapX(0);
  const originY = mapY(0);

  // Map distinct sample groups to colors
  const groupColorMap = new Map<string, string>();
  if (result.sampleGroups) {
    for (const g of result.sampleGroups) {
      if (!groupColorMap.has(g)) {
        groupColorMap.set(g, GROUP_PALETTE[groupColorMap.size % GROUP_PALETTE.length]);
      }
    }
  }

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`
  );
  parts.push(
    `<defs><marker id="pca-loading-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#dc2626"/></marker></defs>`
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${(width / 2).toFixed(1)}" y="28" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="600" fill="#0f172a">${escapeXml(title)}</text>`
  );

  // Plot frame & zero crosshairs
  parts.push(
    `<rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>`
  );
  parts.push(
    `<line x1="${margin.left}" y1="${originY.toFixed(2)}" x2="${margin.left + plotW}" y2="${originY.toFixed(2)}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 4"/>`
  );
  parts.push(
    `<line x1="${originX.toFixed(2)}" y1="${margin.top}" x2="${originX.toFixed(2)}" y2="${margin.top + plotH}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 4"/>`
  );

  // 95% Hotelling T^2 confidence ellipse
  if (ellipseRx > 0 && ellipseRy > 0) {
    const svgRx = (ellipseRx / (2 * xLim)) * plotW;
    const svgRy = (ellipseRy / (2 * yLim)) * plotH;
    parts.push(
      `<ellipse class="pca-hotelling-ellipse" cx="${originX.toFixed(2)}" cy="${originY.toFixed(2)}" rx="${svgRx.toFixed(2)}" ry="${svgRy.toFixed(2)}" fill="none" stroke="#64748b" stroke-width="1.3" stroke-dasharray="6 4"/>`
    );
  }

  // Loading vectors (variables)
  if (showLoadingVectors) {
    for (let j = 0; j < result.nVariables; j++) {
      const lx = result.loadings[j][ix] * loadingScale;
      const ly = is1D ? 0 : result.loadings[j][iy] * loadingScale;
      const x2 = mapX(lx);
      const y2 = mapY(ly);
      const vLabel = escapeXml(result.variableLabels[j]);
      const rawLx = result.loadings[j][ix].toFixed(4);
      const rawLy = (is1D ? 0 : result.loadings[j][iy]).toFixed(4);
      parts.push(
        `<g class="pca-loading-vector" data-variable="${vLabel}"><line x1="${originX.toFixed(2)}" y1="${originY.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="#dc2626" stroke-width="1.5" stroke-opacity="0.82" marker-end="url(#pca-loading-arrow)"/><text x="${(x2 + (lx >= 0 ? 5 : -5)).toFixed(2)}" y="${(y2 + (ly >= 0 ? -5 : 11)).toFixed(2)}" text-anchor="${lx >= 0 ? "start" : "end"}" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="#b91c1c">${vLabel}</text><title>${vLabel}: loading=(${rawLx}, ${rawLy})</title></g>`
      );
    }
  }

  // Sample score points
  for (let i = 0; i < result.nSamples; i++) {
    const sx = result.scores[i][ix];
    const sy = is1D ? 0 : result.scores[i][iy];
    const cx = mapX(sx);
    const cy = mapY(sy);
    const diag = result.sampleDiagnostics[i];
    const fill =
      (diag.group && groupColorMap.get(diag.group)) ?? "#2563eb";
    const isOutlier = diag.isHotellingOutlier || diag.isQResidualOutlier;
    const sLabel = escapeXml(diag.label);

    parts.push(`<g class="pca-score-point" data-sample="${sLabel}">`);
    if (isOutlier) {
      parts.push(
        `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="7.5" fill="none" stroke="#ef4444" stroke-width="1.6"/>`
      );
    }
    parts.push(
      `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="4.5" fill="${fill}" fill-opacity="0.88" stroke="#ffffff" stroke-width="1.2"/>`
    );
    if (showSampleLabels) {
      parts.push(
        `<text x="${(cx + 6).toFixed(2)}" y="${(cy - 5).toFixed(2)}" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" fill="#1e293b">${sLabel}</text>`
      );
    }
    parts.push(
      `<title>${sLabel}: PC${pcX}=${sx.toFixed(3)}, PC${pcY}=${sy.toFixed(3)}, T2=${diag.hotellingT2.toFixed(3)}, Q=${diag.qResidualSpe.toFixed(4)}</title>`
    );
    parts.push(`</g>`);
  }

  // Axis captions with exact % explained variance
  const xPct = result.explainedVariancePercent[ix]?.toFixed(2) ?? "0.00";
  const yPct = is1D ? "0.00" : (result.explainedVariancePercent[iy]?.toFixed(2) ?? "0.00");
  const xAxisTitle = `PC${pcX} (${xPct}% explained variance)`;
  const yAxisTitle = is1D ? "1D Score Baseline" : `PC${pcY} (${yPct}% explained variance)`;

  parts.push(
    `<text x="${(margin.left + plotW / 2).toFixed(1)}" y="${height - 16}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12.5" font-weight="600" fill="#334155">${escapeXml(xAxisTitle)}</text>`
  );
  parts.push(
    `<text x="18" y="${(margin.top + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 18 ${(margin.top + plotH / 2).toFixed(1)})" font-family="system-ui, -apple-system, sans-serif" font-size="12.5" font-weight="600" fill="#334155">${escapeXml(yAxisTitle)}</text>`
  );

  parts.push(`</svg>`);
  return parts.join("");
}
