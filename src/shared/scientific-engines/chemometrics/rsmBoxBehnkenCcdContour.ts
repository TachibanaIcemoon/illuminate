/**
 * Response Surface Methodology (RSM) Engine:
 * - 3..5-Factor Box-Behnken Design (BBD) & Central Composite Design (CCD) Generators
 * - Full Second-Order Quadratic Polynomial OLS Fitter: y_hat(x) = b0 + b^T x + x^T B x
 *   via Householder QR Decomposition with PRESS/Q^2, Pure-Error & Lack-of-Fit ANOVA
 * - Canonical Stationary-Point Solver: x* = -0.5 * B^(-1) * b & Symmetric Hessian
 *   (H = 2B) Jacobi Eigen-Decomposition Classifying Maximum / Minimum / Saddle / Ridge
 * - Marching-Squares 2D Response-Surface Contour & Heatmap <svg> Renderer
 */

export interface RsmFactorSpec {
  /** Human-readable factor name (e.g. "Temperature", "Catalyst Loading"). */
  name: string;
  /** Optional physical unit string (e.g. "°C", "mol%"). */
  unit?: string;
  /** Natural value corresponding to coded level -1. */
  low: number;
  /** Natural value corresponding to coded level +1. */
  high: number;
}

export type RsmDesignPointType = "factorial" | "axial" | "edge" | "center";

export interface RsmDesignRun {
  /** 1-based standard design order index. */
  standardOrder: number;
  /** Geometric role of the point in the RSM design. */
  pointType: RsmDesignPointType;
  /** Coded factor coordinates (typically -1, 0, +1, or ±alpha). */
  coded: number[];
  /** Natural (uncoded) factor coordinates mapped via factor specs (equals coded if default [-1, 1]). */
  natural: number[];
}

export interface RsmDesignTable {
  designType: "box-behnken" | "central-composite";
  factorCount: number;
  factors: RsmFactorSpec[];
  runs: RsmDesignRun[];
  /** N x k matrix of coded coordinates. */
  codedMatrix: number[][];
  /** N x k matrix of natural coordinates. */
  naturalMatrix: number[][];
  centerPoints: number;
  /** Axial star distance alpha (present for CCD; undefined for Box-Behnken). */
  alpha?: number;
  /** Factorial fraction used in CCD ("full" 2^k or Resolution-V "half" 2^(5-1)). */
  fraction?: "full" | "half";
  /** Number of parameters in the full second-order polynomial (k+1)(k+2)/2. */
  quadraticParameterCount: number;
}

export interface BoxBehnkenOptions {
  /** Number of factors k in {3, 4, 5}. Optional if `factors` (length 3..5) is supplied. */
  factorCount?: number;
  /** Optional physical factor definitions (length 3..5). */
  factors?: RsmFactorSpec[];
  /** Number of center point replicates at (0,...,0). Defaults: k=3 -> 3, k=4 -> 3, k=5 -> 6. Must be >= 1. */
  centerPoints?: number;
}

export type CcdAlphaPreset = "rotatable" | "face-centered" | "spherical" | "orthogonal";

export interface CentralCompositeOptions {
  /** Number of factors k in {3, 4, 5}. Optional if `factors` (length 3..5) is supplied. */
  factorCount?: number;
  /** Optional physical factor definitions (length 3..5). */
  factors?: RsmFactorSpec[];
  /** Number of center point replicates at (0,...,0). Defaults to 6. Must be >= 1. */
  centerPoints?: number;
  /**
   * Axial distance alpha > 0, or preset:
   * - "rotatable" (default): alpha = n_f^(1/4)
   * - "face-centered": alpha = 1
   * - "spherical": alpha = sqrt(k)
   * - "orthogonal": alpha = sqrt((sqrt(n_f * N) - n_f) / 2)
   */
  alpha?: CcdAlphaPreset | number;
  /**
   * Factorial cube portion: "full" (2^k, default) or "half" (Resolution-V 2^(5-1) with I = +X1*X2*X3*X4*X5, valid for k=5).
   */
  fraction?: "full" | "half";
}

export type QuadraticTermKind = "intercept" | "linear" | "quadratic" | "interaction";

export interface QuadraticTermCoefficient {
  /** Term label, e.g. "Intercept", "X1", "X1^2", "X1*X2". */
  term: string;
  kind: QuadraticTermKind;
  /** 0-based factor index tuple: [] for intercept, [i] for linear, [i, i] for pure quadratic, [i, j] (i < j) for interaction. */
  factorIndices: number[];
  estimate: number;
  stdError: number;
  tStat: number;
  pValue: number;
}

export interface RsmAnovaSummary {
  totalSS: number;
  totalDf: number;
  regressionSS: number;
  regressionDf: number;
  regressionMS: number;
  fStat: number;
  pValue: number;
  residualSS: number;
  residualDf: number;
  residualMS: number;
  pureErrorSS: number;
  pureErrorDf: number;
  lackOfFitSS: number;
  lackOfFitDf: number;
  /** Lack-of-fit F statistic when both pureErrorDf > 0 and lackOfFitDf > 0, otherwise null. */
  lackOfFitF: number | null;
  /** Lack-of-fit p-value when lackOfFitF is available, otherwise null. */
  lackOfFitPValue: number | null;
}

export interface QuadraticRsmFitOptions {
  /** Optional factor definitions for term naming and natural-coordinate conversion. */
  factors?: RsmFactorSpec[];
  /**
   * Coordinate space of the input matrix X:
   * - "coded" (default): X rows are already coded (e.g. -1..+1); model is fitted directly on X.
   * - "natural": X rows are in natural physical units (`factors` required); X is coded to [-1, +1] before fitting.
   */
  inputSpace?: "coded" | "natural";
}

export interface QuadraticRsmModel {
  factorCount: number;
  runCount: number;
  parameterCount: number;
  factors: RsmFactorSpec[];
  /** Scalar intercept b0 in y_hat(x) = b0 + b^T x + x^T B x (in coded coordinates). */
  b0: number;
  /** Linear gradient vector b at origin (length k). */
  b: number[];
  /**
   * Symmetric k x k quadratic-form matrix B such that x^T B x = sum_i beta_ii x_i^2 + sum_{i<j} beta_ij x_i x_j.
   * Diagonal B[i][i] = beta_ii; off-diagonal B[i][j] = B[j][i] = 0.5 * beta_ij.
   */
  B: number[][];
  /** Symmetric Hessian matrix H = d^2(y_hat)/(dx dx^T) = 2 * B. */
  hessian: number[][];
  /** Unscaled parameter covariance matrix (X_design^T X_design)^(-1) (p x p). */
  unscaledCovariance: number[][];
  /** Full table of fitted polynomial coefficients in canonical order: [1, x_i, x_i^2, x_i*x_j]. */
  coefficients: QuadraticTermCoefficient[];
  fittedValues: number[];
  residuals: number[];
  /** Hat-matrix diagonal leverages h_uu for each experimental run. */
  leverages: number[];
  rSquared: number;
  adjRSquared: number;
  /** Leave-one-out predictive R^2 (1 - PRESS / SS_tot) computed exactly via hat leverages. */
  predRSquared: number;
  press: number;
  rmse: number;
  anova: RsmAnovaSummary;
}

export type StationaryPointClassification = "maximum" | "minimum" | "saddle" | "ridge";

export interface StationaryPointOptions {
  /** Relative/absolute zero threshold for Hessian eigenvalue sign classification (default 1e-8). */
  eigenTolerance?: number;
  /** Optional design spherical radius for region-containment check (defaults to sqrt(k)). */
  designRadius?: number;
}

export interface RsmStationaryPointResult {
  /** Stationary point x* = -0.5 * B^(-1) * b in coded coordinates (or Moore-Penrose minimum-norm solution if ridge). */
  coded: number[];
  /** Stationary point decoded into natural factor units via model.factors. */
  natural: number[];
  /** Predicted response y_hat(x*) at the stationary point. */
  predictedResponse: number;
  /** Nature of the response surface classified from symmetric Hessian eigenvalues. */
  classification: StationaryPointClassification;
  /** Eigenvalues of the symmetric Hessian H = 2B sorted descending. */
  hessianEigenvalues: number[];
  /** Canonical eigenvalues lambda_m of B (= 0.5 * hessianEigenvalues) in y_hat(x) = y_hat(x*) + sum_m lambda_m w_m^2. */
  canonicalEigenvalues: number[];
  /**
   * k x k orthonormal eigenvector matrix V (columns are unit eigenvectors v_m corresponding to canonicalEigenvalues[m]),
   * defining canonical coordinates w = V^T (x - x*).
   */
  canonicalAxes: number[][];
  /** True if at least one Hessian eigenvalue falls within eigenTolerance of zero. */
  isSingularHessian: boolean;
  /** Euclidean distance ||x*||_2 of the coded stationary point from the design center. */
  distanceFromOrigin: number;
  /** True if max_i |x*_i| <= 1. */
  isWithinCubeBounds: boolean;
  /** True if ||x*||_2 <= designRadius. */
  isWithinDesignSphere: boolean;
}

export interface RsmContourSvgOptions {
  /** 0-based index of factor mapped to horizontal X axis (default 0). */
  xFactorIndex?: number;
  /** 0-based index of factor mapped to vertical Y axis (default 1). */
  yFactorIndex?: number;
  /**
   * Coded values at which all remaining (k - 2) factors are held fixed.
   * Accepts either a full length-k coded vector or a map `{ [factorIndex]: codedValue }`.
   * Defaults to 0 for every non-plotted factor (unless `holdAtStationaryPoint` is true).
   */
  fixedValues?: number[] | Record<number, number>;
  /** When true and `fixedValues` is omitted, holds off-axis factors at the global stationary point x*. */
  holdAtStationaryPoint?: boolean;
  /** Coded range [min, max] for horizontal axis (default [-1.5, 1.5]). */
  xRange?: [number, number];
  /** Coded range [min, max] for vertical axis (default [-1.5, 1.5]). */
  yRange?: [number, number];
  /** Number of grid subdivisions along each axis for heatmap & marching squares (default 44, clamped 10..120). */
  gridResolution?: number;
  /** Number of contour isolevels (default 10) or explicit array of contour response levels. */
  contourLevels?: number | number[];
  /** SVG width in px (default 640). */
  width?: number;
  /** SVG height in px (default 500). */
  height?: number;
  /** Custom plot title. */
  title?: string;
  /** Optional coded design points (N x k) to overlay when near the slice plane. */
  designPoints?: number[][];
  /** Whether to compute and mark the 2D slice stationary point when within axis bounds (default true). */
  showStationaryPoint?: boolean;
  /** Axis tick coordinate display mode: "natural" (uses model.factors, default) or "coded". */
  axisUnits?: "natural" | "coded";
}

export interface RsmAnalysisOptions extends QuadraticRsmFitOptions, StationaryPointOptions {
  contour?: RsmContourSvgOptions | false;
}

export interface RsmAnalysisReport {
  model: QuadraticRsmModel;
  stationaryPoint: RsmStationaryPointResult;
  contourSvg: string | null;
}

// ============================================================================
// Factor Coding & Validation Utilities
// ============================================================================

function buildDefaultFactors(factorCount: number): RsmFactorSpec[] {
  const factors: RsmFactorSpec[] = [];
  for (let i = 0; i < factorCount; i++) {
    factors.push({
      name: `X${i + 1}`,
      low: -1,
      high: 1,
    });
  }
  return factors;
}

function validateAndResolveFactors(
  factorCountOpt: number | undefined,
  factorsOpt: RsmFactorSpec[] | undefined,
  minFactors: number,
  maxFactors: number,
  context: string,
): RsmFactorSpec[] {
  const k = factorsOpt ? factorsOpt.length : factorCountOpt;
  if (k === undefined || !Number.isInteger(k) || k < minFactors || k > maxFactors) {
    throw new Error(
      `${context}: factorCount must be an integer between ${minFactors} and ${maxFactors} (received ${String(k)}).`,
    );
  }
  if (factorCountOpt !== undefined && factorsOpt !== undefined && factorCountOpt !== factorsOpt.length) {
    throw new Error(
      `${context}: factorCount (${factorCountOpt}) does not match factors.length (${factorsOpt.length}).`,
    );
  }
  if (!factorsOpt) {
    return buildDefaultFactors(k);
  }
  return factorsOpt.map((f, idx) => {
    if (!Number.isFinite(f.low) || !Number.isFinite(f.high) || f.high <= f.low) {
      throw new Error(
        `${context}: factor[${idx}] ("${f.name}") must have finite bounds with high > low (got [${f.low}, ${f.high}]).`,
      );
    }
    const trimmed = f.name.trim();
    return {
      name: trimmed.length > 0 ? trimmed : `X${idx + 1}`,
      unit: f.unit,
      low: f.low,
      high: f.high,
    };
  });
}

/** Converts a natural physical factor vector into coded [-1, +1] coordinates. */
export function encodeRsmPoint(natural: readonly number[], factors: readonly RsmFactorSpec[]): number[] {
  if (natural.length !== factors.length) {
    throw new Error(`encodeRsmPoint: point length (${natural.length}) !== factors.length (${factors.length}).`);
  }
  return natural.map((val, i) => {
    const center = 0.5 * (factors[i].low + factors[i].high);
    const halfRange = 0.5 * (factors[i].high - factors[i].low);
    return (val - center) / halfRange;
  });
}

/** Converts a coded coordinate vector into natural physical factor units. */
export function decodeRsmPoint(coded: readonly number[], factors: readonly RsmFactorSpec[]): number[] {
  if (coded.length !== factors.length) {
    throw new Error(`decodeRsmPoint: point length (${coded.length}) !== factors.length (${factors.length}).`);
  }
  return coded.map((val, i) => {
    const center = 0.5 * (factors[i].low + factors[i].high);
    const halfRange = 0.5 * (factors[i].high - factors[i].low);
    const mapped = center + val * halfRange;
    return Object.is(mapped, -0) ? 0 : mapped;
  });
}

export function quadraticParameterCount(factorCount: number): number {
  return ((factorCount + 1) * (factorCount + 2)) / 2;
}

// ============================================================================
// 1. Box-Behnken & Central Composite Design Generators (3..5 Factors)
// ============================================================================

/**
 * Generates a 3..5-factor Box-Behnken Design (Box & Behnken, Technometrics 1960).
 * Combines 2^2 factorial edge-midpoint subdesigns across all C(k, 2) factor pairs
 * while holding remaining (k - 2) factors at 0, plus replicated center runs.
 */
export function generateBoxBehnkenDesign(options: BoxBehnkenOptions): RsmDesignTable {
  const factors = validateAndResolveFactors(
    options.factorCount,
    options.factors,
    3,
    5,
    "generateBoxBehnkenDesign",
  );
  const k = factors.length;
  const defaultCenters = k === 5 ? 6 : 3;
  const centerPoints = options.centerPoints ?? defaultCenters;
  if (!Number.isInteger(centerPoints) || centerPoints < 1) {
    throw new Error(
      `generateBoxBehnkenDesign: centerPoints must be an integer >= 1 so pure quadratic terms are identifiable (got ${String(centerPoints)}).`,
    );
  }

  const runs: RsmDesignRun[] = [];
  let order = 1;
  const twoLevelPairs: readonly [number, number][] = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      for (const [lvI, lvJ] of twoLevelPairs) {
        const coded = new Array<number>(k).fill(0);
        coded[i] = lvI;
        coded[j] = lvJ;
        runs.push({
          standardOrder: order++,
          pointType: "edge",
          coded,
          natural: decodeRsmPoint(coded, factors),
        });
      }
    }
  }

  for (let c = 0; c < centerPoints; c++) {
    const coded = new Array<number>(k).fill(0);
    runs.push({
      standardOrder: order++,
      pointType: "center",
      coded,
      natural: decodeRsmPoint(coded, factors),
    });
  }

  return {
    designType: "box-behnken",
    factorCount: k,
    factors,
    runs,
    codedMatrix: runs.map((r) => [...r.coded]),
    naturalMatrix: runs.map((r) => [...r.natural]),
    centerPoints,
    quadraticParameterCount: quadraticParameterCount(k),
  };
}

/**
 * Generates a 3..5-factor Central Composite Design (Box & Wilson, 1951).
 * Supports full 2^k cube (plus Resolution-V 2^(5-1) half-fraction for k=5),
 * 2k axial star runs at ±alpha ("rotatable", "face-centered", "spherical", "orthogonal", or numeric),
 * and replicated center points.
 */
export function generateCentralCompositeDesign(options: CentralCompositeOptions): RsmDesignTable {
  const factors = validateAndResolveFactors(
    options.factorCount,
    options.factors,
    3,
    5,
    "generateCentralCompositeDesign",
  );
  const k = factors.length;
  const fraction = options.fraction ?? "full";
  if (fraction !== "full" && fraction !== "half") {
    throw new Error(`generateCentralCompositeDesign: invalid fraction "${String(fraction)}".`);
  }
  if (fraction === "half" && k !== 5) {
    throw new Error(
      `generateCentralCompositeDesign: Resolution-V half-fraction CCD is supported only for k = 5 factors (got k = ${k}).`,
    );
  }

  const centerPoints = options.centerPoints ?? 6;
  if (!Number.isInteger(centerPoints) || centerPoints < 1) {
    throw new Error(
      `generateCentralCompositeDesign: centerPoints must be an integer >= 1 (got ${String(centerPoints)}).`,
    );
  }

  // Generate factorial cube points in standard Yates order
  const cubePoints: number[][] = [];
  if (fraction === "full") {
    const totalCube = 1 << k;
    for (let mask = 0; mask < totalCube; mask++) {
      const pt = new Array<number>(k);
      for (let bit = 0; bit < k; bit++) {
        pt[bit] = (mask & (1 << bit)) !== 0 ? 1 : -1;
      }
      cubePoints.push(pt);
    }
  } else {
    // k === 5 Resolution-V half-fraction with defining relation I = +X1*X2*X3*X4*X5
    const baseCube = 1 << 4;
    for (let mask = 0; mask < baseCube; mask++) {
      const pt = new Array<number>(5);
      let prod = 1;
      for (let bit = 0; bit < 4; bit++) {
        const val = (mask & (1 << bit)) !== 0 ? 1 : -1;
        pt[bit] = val;
        prod *= val;
      }
      pt[4] = prod; // x1 * x2 * x3 * x4 * x5 = +1
      cubePoints.push(pt);
    }
  }

  const nF = cubePoints.length;
  const totalRuns = nF + 2 * k + centerPoints;
  const alphaSpec = options.alpha ?? "rotatable";
  let alpha: number;

  if (typeof alphaSpec === "number") {
    if (!Number.isFinite(alphaSpec) || alphaSpec <= 0) {
      throw new Error(`generateCentralCompositeDesign: numeric alpha must be finite and > 0 (got ${alphaSpec}).`);
    }
    alpha = alphaSpec;
  } else {
    switch (alphaSpec) {
      case "rotatable":
        alpha = Math.pow(nF, 0.25);
        break;
      case "face-centered":
        alpha = 1.0;
        break;
      case "spherical":
        alpha = Math.sqrt(k);
        break;
      case "orthogonal":
        alpha = Math.sqrt((Math.sqrt(nF * totalRuns) - nF) / 2);
        break;
      default:
        throw new Error(`generateCentralCompositeDesign: unsupported alpha preset "${String(alphaSpec)}".`);
    }
  }

  const runs: RsmDesignRun[] = [];
  let order = 1;

  for (const coded of cubePoints) {
    runs.push({
      standardOrder: order++,
      pointType: "factorial",
      coded,
      natural: decodeRsmPoint(coded, factors),
    });
  }

  for (let axis = 0; axis < k; axis++) {
    for (const sign of [-1, 1] as const) {
      const coded = new Array<number>(k).fill(0);
      coded[axis] = sign * alpha;
      runs.push({
        standardOrder: order++,
        pointType: "axial",
        coded,
        natural: decodeRsmPoint(coded, factors),
      });
    }
  }

  for (let c = 0; c < centerPoints; c++) {
    const coded = new Array<number>(k).fill(0);
    runs.push({
      standardOrder: order++,
      pointType: "center",
      coded,
      natural: decodeRsmPoint(coded, factors),
    });
  }

  return {
    designType: "central-composite",
    factorCount: k,
    factors,
    runs,
    codedMatrix: runs.map((r) => [...r.coded]),
    naturalMatrix: runs.map((r) => [...r.natural]),
    centerPoints,
    alpha,
    fraction,
    quadraticParameterCount: quadraticParameterCount(k),
  };
}

// ============================================================================
// Statistical Distribution Functions (Lanczos Log-Gamma & Lentz Incomplete Beta)
// ============================================================================

const LANCZOS_COEFFS = [
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
] as const;

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let acc = 0.99999999999980993;
  for (let i = 0; i < LANCZOS_COEFFS.length; i++) {
    acc += LANCZOS_COEFFS[i] / (zm1 + i + 1);
  }
  const t = zm1 + LANCZOS_COEFFS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(acc);
}

function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-14;
  const fpMin = 1e-300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1.0;
  let d = 1.0 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1.0 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1.0 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1.0 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1.0 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1.0 / d;
    const del = d * c;
    h *= del;

    if (Math.abs(del - 1.0) <= eps) {
      break;
    }
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b) for exact t and F p-values. */
function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedIncompleteBeta(1 - x, b, a);
  }
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - logBeta(a, b)) / a;
  return Math.min(1, Math.max(0, front * betaContinuedFraction(a, b, x)));
}

function studentTTwoTailedPValue(tStat: number, df: number): number {
  if (df <= 0 || !Number.isFinite(tStat)) return Number.NaN;
  if (tStat === 0) return 1;
  const x = df / (df + tStat * tStat);
  return regularizedIncompleteBeta(x, 0.5 * df, 0.5);
}

function fDistUpperTailPValue(fStat: number, df1: number, df2: number): number {
  if (df1 <= 0 || df2 <= 0 || !Number.isFinite(fStat)) return Number.NaN;
  if (fStat <= 0) return 1;
  const x = df2 / (df2 + df1 * fStat);
  return regularizedIncompleteBeta(x, 0.5 * df2, 0.5 * df1);
}

// ============================================================================
// 2. Full Second-Order Polynomial OLS via Householder QR Decomposition
// ============================================================================

interface TermDescriptor {
  term: string;
  kind: QuadraticTermKind;
  factorIndices: number[];
}

function buildQuadraticTermDescriptors(factors: readonly RsmFactorSpec[]): TermDescriptor[] {
  const k = factors.length;
  const descriptors: TermDescriptor[] = [
    { term: "Intercept", kind: "intercept", factorIndices: [] },
  ];
  for (let i = 0; i < k; i++) {
    descriptors.push({
      term: factors[i].name,
      kind: "linear",
      factorIndices: [i],
    });
  }
  for (let i = 0; i < k; i++) {
    descriptors.push({
      term: `${factors[i].name}^2`,
      kind: "quadratic",
      factorIndices: [i, i],
    });
  }
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      descriptors.push({
        term: `${factors[i].name}*${factors[j].name}`,
        kind: "interaction",
        factorIndices: [i, j],
      });
    }
  }
  return descriptors;
}

/** Expands a coded factor point x (length k) into the full quadratic design row [1, x_i, x_i^2, x_i*x_j]. */
export function expandQuadraticDesignRow(x: readonly number[]): number[] {
  const k = x.length;
  const row = new Array<number>(quadraticParameterCount(k));
  let idx = 0;
  row[idx++] = 1;
  for (let i = 0; i < k; i++) {
    row[idx++] = x[i];
  }
  for (let i = 0; i < k; i++) {
    row[idx++] = x[i] * x[i];
  }
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      row[idx++] = x[i] * x[j];
    }
  }
  return row;
}

interface HouseholderQrOlsResult {
  beta: number[];
  unscaledCovariance: number[][];
  rInverse: number[][];
}

function solveHouseholderQrLeastSquares(designMatrix: readonly (readonly number[])[], y: readonly number[]): HouseholderQrOlsResult {
  const n = designMatrix.length;
  const p = designMatrix[0].length;
  const R: number[][] = designMatrix.map((row) => [...row]);
  const qty: number[] = [...y];

  for (let col = 0; col < p; col++) {
    let normSq = 0;
    for (let row = col; row < n; row++) {
      normSq += R[row][col] * R[row][col];
    }
    const normX = Math.sqrt(normSq);
    if (normX === 0) {
      throw new Error(
        `fitQuadraticRsmModel: design matrix is rank-deficient at column ${col} (collinear or insufficient distinct levels).`,
      );
    }

    const alpha = R[col][col] >= 0 ? -normX : normX;
    const mLen = n - col;
    const v = new Array<number>(mLen);
    v[0] = R[col][col] - alpha;
    let vNormSq = v[0] * v[0];
    for (let m = 1; m < mLen; m++) {
      const val = R[col + m][col];
      v[m] = val;
      vNormSq += val * val;
    }

    if (vNormSq > 0) {
      for (let j = col; j < p; j++) {
        let dot = 0;
        for (let m = 0; m < mLen; m++) {
          dot += v[m] * R[col + m][j];
        }
        const scale = (2 * dot) / vNormSq;
        for (let m = 0; m < mLen; m++) {
          R[col + m][j] -= scale * v[m];
        }
      }

      let dotY = 0;
      for (let m = 0; m < mLen; m++) {
        dotY += v[m] * qty[col + m];
      }
      const scaleY = (2 * dotY) / vNormSq;
      for (let m = 0; m < mLen; m++) {
        qty[col + m] -= scaleY * v[m];
      }
    }
  }

  let maxDiag = 0;
  for (let i = 0; i < p; i++) {
    maxDiag = Math.max(maxDiag, Math.abs(R[i][i]));
  }
  const rankTol = 1e-11 * Math.max(1, maxDiag);
  for (let i = 0; i < p; i++) {
    if (Math.abs(R[i][i]) <= rankTol) {
      throw new Error(
        `fitQuadraticRsmModel: design matrix is numerically singular/rank-deficient (|R[${i},${i}]| = ${Math.abs(R[i][i]).toExponential(3)}).`,
      );
    }
  }

  // Back-substitution R * beta = qty[0..p-1]
  const beta = new Array<number>(p).fill(0);
  for (let i = p - 1; i >= 0; i--) {
    let sum = qty[i];
    for (let j = i + 1; j < p; j++) {
      sum -= R[i][j] * beta[j];
    }
    beta[i] = sum / R[i][i];
  }

  // Upper-triangular inverse R^(-1)
  const rInverse: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = p - 1; i >= 0; i--) {
    rInverse[i][i] = 1 / R[i][i];
    for (let j = i + 1; j < p; j++) {
      let sum = 0;
      for (let l = i + 1; l <= j; l++) {
        sum += R[i][l] * rInverse[l][j];
      }
      rInverse[i][j] = -sum / R[i][i];
    }
  }

  // (X^T X)^(-1) = R^(-1) * (R^(-1))^T
  const unscaledCovariance: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let i = 0; i < p; i++) {
    for (let j = i; j < p; j++) {
      let sum = 0;
      for (let l = j; l < p; l++) {
        sum += rInverse[i][l] * rInverse[j][l];
      }
      unscaledCovariance[i][j] = sum;
      unscaledCovariance[j][i] = sum;
    }
  }

  return { beta, unscaledCovariance, rInverse };
}

function computePureErrorFromReplicates(codedX: readonly (readonly number[])[], y: readonly number[]): {
  pureErrorSS: number;
  pureErrorDf: number;
} {
  const groups = new Map<string, number[]>();
  for (let u = 0; u < codedX.length; u++) {
    const key = codedX[u]
      .map((v) => {
        const rounded = Math.round(v * 1e9) / 1e9;
        return Object.is(rounded, -0) ? "0" : rounded.toFixed(9);
      })
      .join(",");
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(y[u]);
    } else {
      groups.set(key, [y[u]]);
    }
  }

  let pureErrorSS = 0;
  let pureErrorDf = 0;
  for (const bucket of groups.values()) {
    if (bucket.length > 1) {
      const mean = bucket.reduce((acc, v) => acc + v, 0) / bucket.length;
      for (const v of bucket) {
        const diff = v - mean;
        pureErrorSS += diff * diff;
      }
      pureErrorDf += bucket.length - 1;
    }
  }
  return { pureErrorSS, pureErrorDf };
}

/**
 * Fits a full second-order response surface polynomial y_hat(x) = b0 + b^T x + x^T B x
 * using Householder QR Ordinary Least Squares, returning b0, b, symmetric B, Hessian H = 2B,
 * studentized parameter inference, exact LOOCV PRESS / Q^2, and Pure-Error / Lack-of-Fit ANOVA.
 */
export function fitQuadraticRsmModel(
  X: readonly (readonly number[])[],
  y: readonly number[],
  options: QuadraticRsmFitOptions = {},
): QuadraticRsmModel {
  if (X.length === 0 || X.length !== y.length) {
    throw new Error(
      `fitQuadraticRsmModel: X.length (${X.length}) must be non-empty and match y.length (${y.length}).`,
    );
  }
  const k = X[0].length;
  if (k < 2) {
    throw new Error(`fitQuadraticRsmModel: at least 2 factors are required for RSM (got k = ${k}).`);
  }
  for (let u = 0; u < X.length; u++) {
    if (X[u].length !== k || X[u].some((v) => !Number.isFinite(v)) || !Number.isFinite(y[u])) {
      throw new Error(`fitQuadraticRsmModel: row ${u} has mismatched factor dimension or non-finite values.`);
    }
  }

  const inputSpace = options.inputSpace ?? "coded";
  if (inputSpace === "natural" && !options.factors) {
    throw new Error(`fitQuadraticRsmModel: options.factors must be provided when inputSpace === "natural".`);
  }
  const factors = validateAndResolveFactors(k, options.factors, 2, 20, "fitQuadraticRsmModel");
  const codedX: number[][] =
    inputSpace === "natural" ? X.map((row) => encodeRsmPoint(row, factors)) : X.map((row) => [...row]);

  const n = codedX.length;
  const p = quadraticParameterCount(k);
  if (n < p) {
    throw new Error(
      `fitQuadraticRsmModel: insufficient runs (N = ${n}) to fit full ${k}-factor quadratic model with p = ${p} parameters.`,
    );
  }

  const designRows = codedX.map((row) => expandQuadraticDesignRow(row));
  const { beta, unscaledCovariance, rInverse } = solveHouseholderQrLeastSquares(designRows, y);

  // Extract b0, b, symmetric B, and Hessian H = 2B
  const b0 = beta[0];
  const b = beta.slice(1, 1 + k);
  const B: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    B[i][i] = beta[1 + k + i];
  }
  let interOffset = 1 + 2 * k;
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const halfBetaIj = 0.5 * beta[interOffset++];
      B[i][j] = halfBetaIj;
      B[j][i] = halfBetaIj;
    }
  }
  const hessian: number[][] = B.map((row) => row.map((val) => (Object.is(2 * val, -0) ? 0 : 2 * val)));

  // Fitted values, residuals, leverages, and PRESS
  const fittedValues = new Array<number>(n);
  const residuals = new Array<number>(n);
  const leverages = new Array<number>(n);
  const yMean = y.reduce((acc, v) => acc + v, 0) / n;

  let residualSS = 0;
  let totalSS = 0;
  let press = 0;

  for (let u = 0; u < n; u++) {
    const row = designRows[u];
    let yHat = 0;
    for (let j = 0; j < p; j++) {
      yHat += row[j] * beta[j];
    }
    fittedValues[u] = yHat;
    const res = y[u] - yHat;
    residuals[u] = res;
    residualSS += res * res;

    const dy = y[u] - yMean;
    totalSS += dy * dy;

    // h_uu = || (R^-1)^T * row ||_2^2
    let h = 0;
    for (let l = 0; l < p; l++) {
      let w = 0;
      for (let m = 0; m <= l; m++) {
        w += rInverse[m][l] * row[m];
      }
      h += w * w;
    }
    leverages[u] = h;
    if (1 - h > 1e-12) {
      const loocvErr = res / (1 - h);
      press += loocvErr * loocvErr;
    } else {
      press = Number.NaN;
    }
  }

  const totalDf = n - 1;
  const regressionDf = p - 1;
  const residualDf = n - p;
  const regressionSS = Math.max(0, totalSS - residualSS);
  const regressionMS = regressionDf > 0 ? regressionSS / regressionDf : 0;
  const residualMS = residualDf > 0 ? residualSS / residualDf : 0;
  const rmse = residualDf > 0 ? Math.sqrt(residualMS) : Math.sqrt(residualSS / n);

  const rSquared = totalSS > 0 ? Math.max(0, Math.min(1, 1 - residualSS / totalSS)) : 1;
  const adjRSquared =
    totalSS > 0 && residualDf > 0 && totalDf > 0
      ? 1 - residualMS / (totalSS / totalDf)
      : rSquared;
  const predRSquared = totalSS > 0 && Number.isFinite(press) ? 1 - press / totalSS : Number.NaN;

  const fStat =
    residualDf > 0 && residualMS > 0
      ? regressionMS / residualMS
      : regressionSS > 0 && residualDf > 0
        ? Number.POSITIVE_INFINITY
        : Number.NaN;
  const modelPValue =
    Number.isFinite(fStat) && residualDf > 0 ? fDistUpperTailPValue(fStat, regressionDf, residualDf) : residualSS === 0 && residualDf > 0 ? 0 : Number.NaN;

  const { pureErrorSS, pureErrorDf } = computePureErrorFromReplicates(codedX, y);
  const clampedPureErrorSS = Math.min(residualSS, pureErrorSS);
  const lackOfFitSS = Math.max(0, residualSS - clampedPureErrorSS);
  const lackOfFitDf = residualDf - pureErrorDf;

  let lackOfFitF: number | null = null;
  let lackOfFitPValue: number | null = null;
  if (residualDf > 0 && pureErrorDf > 0 && lackOfFitDf > 0) {
    const pureErrorMS = clampedPureErrorSS / pureErrorDf;
    const lackOfFitMS = lackOfFitSS / lackOfFitDf;
    if (pureErrorMS > 0) {
      lackOfFitF = lackOfFitMS / pureErrorMS;
      lackOfFitPValue = fDistUpperTailPValue(lackOfFitF, lackOfFitDf, pureErrorDf);
    } else if (lackOfFitSS <= 1e-24) {
      lackOfFitF = 0;
      lackOfFitPValue = 1;
    }
  }

  const descriptors = buildQuadraticTermDescriptors(factors);
  const coefficients: QuadraticTermCoefficient[] = descriptors.map((desc, j) => {
    const variance = residualDf > 0 ? residualMS * Math.max(0, unscaledCovariance[j][j]) : 0;
    const stdError = Math.sqrt(variance);
    let tStat = Number.NaN;
    let pVal = Number.NaN;
    if (residualDf > 0) {
      if (stdError > 0) {
        tStat = beta[j] / stdError;
        pVal = studentTTwoTailedPValue(tStat, residualDf);
      } else {
        tStat = Math.abs(beta[j]) === 0 ? 0 : Math.sign(beta[j]) * Number.POSITIVE_INFINITY;
        pVal = Math.abs(beta[j]) === 0 ? 1 : 0;
      }
    }
    return {
      term: desc.term,
      kind: desc.kind,
      factorIndices: desc.factorIndices,
      estimate: beta[j],
      stdError,
      tStat,
      pValue: pVal,
    };
  });

  return {
    factorCount: k,
    runCount: n,
    parameterCount: p,
    factors,
    b0,
    b,
    B,
    hessian,
    unscaledCovariance,
    coefficients,
    fittedValues,
    residuals,
    leverages,
    rSquared,
    adjRSquared,
    predRSquared,
    press,
    rmse,
    anova: {
      totalSS,
      totalDf,
      regressionSS,
      regressionDf,
      regressionMS,
      fStat,
      pValue: modelPValue,
      residualSS,
      residualDf,
      residualMS,
      pureErrorSS: clampedPureErrorSS,
      pureErrorDf,
      lackOfFitSS,
      lackOfFitDf,
      lackOfFitF,
      lackOfFitPValue,
    },
  };
}

/** Evaluates y_hat(x) = b0 + b^T x + x^T B x at coded coordinate vector `codedX`. */
export function evaluateQuadraticRsm(model: Pick<QuadraticRsmModel, "b0" | "b" | "B">, codedX: readonly number[]): number {
  const k = model.b.length;
  if (codedX.length !== k) {
    throw new Error(`evaluateQuadraticRsm: codedX.length (${codedX.length}) !== factorCount (${k}).`);
  }
  let val = model.b0;
  for (let i = 0; i < k; i++) {
    val += model.b[i] * codedX[i];
    let bx = 0;
    for (let j = 0; j < k; j++) {
      bx += model.B[i][j] * codedX[j];
    }
    val += codedX[i] * bx;
  }
  return val;
}

// ============================================================================
// 3. Symmetric Jacobi Eigen-Decomposition & Canonical Stationary-Point Solver
// ============================================================================

export interface SymmetricEigenResult {
  /** Real eigenvalues sorted descending. */
  eigenvalues: number[];
  /** Orthonormal k x k eigenvector matrix V whose column m corresponds to eigenvalues[m] (A * V = V * diag(eigenvalues)). */
  eigenvectors: number[][];
}

/**
 * Computes exact eigenvalues and orthonormal eigenvectors of a real symmetric matrix
 * via cyclic Jacobi rotations with Rutishauser/Wilkinson cancellation-free tangent update.
 */
export function jacobiSymmetricEigen(matrix: readonly (readonly number[])[]): SymmetricEigenResult {
  const k = matrix.length;
  if (k === 0) {
    return { eigenvalues: [], eigenvectors: [] };
  }
  const D: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (__, j) => 0.5 * (matrix[i][j] + matrix[j][i])),
  );
  const V: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (__, j) => (i === j ? 1 : 0)),
  );

  const maxSweeps = 100;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOff = 0;
    let maxDiag = 1;
    for (let i = 0; i < k; i++) {
      maxDiag = Math.max(maxDiag, Math.abs(D[i][i]));
      for (let j = i + 1; j < k; j++) {
        maxOff = Math.max(maxOff, Math.abs(D[i][j]));
      }
    }
    if (maxOff <= 1e-15 * maxDiag) {
      break;
    }

    for (let p = 0; p < k - 1; p++) {
      for (let q = p + 1; q < k; q++) {
        const apq = D[p][q];
        if (Math.abs(apq) <= 1e-16 * maxDiag) {
          D[p][q] = 0;
          D[q][p] = 0;
          continue;
        }
        const app = D[p][p];
        const aqq = D[q][q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        D[p][p] = app - t * apq;
        D[q][q] = aqq + t * apq;
        D[p][q] = 0;
        D[q][p] = 0;

        for (let r = 0; r < k; r++) {
          if (r !== p && r !== q) {
            const drp = D[r][p];
            const drq = D[r][q];
            const newRp = c * drp - s * drq;
            const newRq = s * drp + c * drq;
            D[r][p] = newRp;
            D[p][r] = newRp;
            D[r][q] = newRq;
            D[q][r] = newRq;
          }
        }

        for (let i = 0; i < k; i++) {
          const vip = V[i][p];
          const viq = V[i][q];
          V[i][p] = c * vip - s * viq;
          V[i][q] = s * vip + c * viq;
        }
      }
    }
  }

  // Sort eigenvalues descending and enforce deterministic eigenvector sign convention
  const order = Array.from({ length: k }, (_, idx) => idx).sort((a, b) => D[b][b] - D[a][a]);
  const eigenvalues = order.map((idx) => (Object.is(D[idx][idx], -0) ? 0 : D[idx][idx]));
  const eigenvectors: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));

  for (let col = 0; col < k; col++) {
    const srcCol = order[col];
    let maxAbsIdx = 0;
    let maxAbsVal = -1;
    for (let row = 0; row < k; row++) {
      const absV = Math.abs(V[row][srcCol]);
      if (absV > maxAbsVal) {
        maxAbsVal = absV;
        maxAbsIdx = row;
      }
    }
    const signFlip = V[maxAbsIdx][srcCol] < 0 ? -1 : 1;
    for (let row = 0; row < k; row++) {
      const val = signFlip * V[row][srcCol];
      eigenvectors[row][col] = Object.is(val, -0) ? 0 : val;
    }
  }

  return { eigenvalues, eigenvectors };
}

function solveLinearSystemGaussianPivoting(A: readonly (readonly number[])[], rhs: readonly number[]): number[] | null {
  const k = A.length;
  const aug: number[][] = A.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < k; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let row = col + 1; row < k; row++) {
      const absVal = Math.abs(aug[row][col]);
      if (absVal > maxVal) {
        maxVal = absVal;
        pivotRow = row;
      }
    }
    if (maxVal <= 1e-13) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col][col];
    for (let row = col + 1; row < k; row++) {
      const factor = aug[row][col] / pivot;
      for (let j = col; j <= k; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }

  const sol = new Array<number>(k).fill(0);
  for (let i = k - 1; i >= 0; i--) {
    let sum = aug[i][k];
    for (let j = i + 1; j < k; j++) {
      sum -= aug[i][j] * sol[j];
    }
    sol[i] = sum / aug[i][i];
    if (Object.is(sol[i], -0)) sol[i] = 0;
  }
  return sol;
}

/**
 * Solves the canonical RSM stationary point x* = -0.5 * B^(-1) * b (equivalently H * x* = -b where H = 2B),
 * decomposes the symmetric Hessian H via Jacobi rotations, and classifies the surface as
 * "maximum" (all Hessian eigenvalues < 0), "minimum" (all > 0), "saddle" (mixed signs), or "ridge" (singular).
 */
export function solveStationaryPoint(
  model: Pick<QuadraticRsmModel, "b0" | "b" | "B" | "hessian" | "factors">,
  options: StationaryPointOptions = {},
): RsmStationaryPointResult {
  const k = model.b.length;
  const { eigenvalues: hessianEigenvalues, eigenvectors: canonicalAxes } = jacobiSymmetricEigen(model.hessian);
  const canonicalEigenvalues = hessianEigenvalues.map((mu) => (Object.is(0.5 * mu, -0) ? 0 : 0.5 * mu));

  const maxAbsEig = hessianEigenvalues.reduce((acc, v) => Math.max(acc, Math.abs(v)), 0);
  const baseTol = options.eigenTolerance ?? 1e-8;
  const effectiveTol = baseTol * Math.max(1, maxAbsEig);

  let posCount = 0;
  let negCount = 0;
  let zeroCount = 0;
  for (const mu of hessianEigenvalues) {
    if (mu > effectiveTol) posCount++;
    else if (mu < -effectiveTol) negCount++;
    else zeroCount++;
  }

  const isSingularHessian = zeroCount > 0;
  let classification: StationaryPointClassification;
  if (isSingularHessian) {
    classification = "ridge";
  } else if (negCount === k) {
    classification = "maximum";
  } else if (posCount === k) {
    classification = "minimum";
  } else {
    classification = "saddle";
  }

  let coded: number[] | null = null;
  if (!isSingularHessian) {
    // Solve (2 B) x* = -b -> x* = -0.5 B^(-1) b directly with pivoted Gaussian elimination
    const negB = model.b.map((val) => -val);
    coded = solveLinearSystemGaussianPivoting(model.hessian, negB);
  }

  if (!coded) {
    // Spectral Moore-Penrose pseudoinverse fallback: x* = -H^+ b = -V * diag(1/mu_m for |mu_m| > tol) * V^T * b
    coded = new Array<number>(k).fill(0);
    for (let m = 0; m < k; m++) {
      const mu = hessianEigenvalues[m];
      if (Math.abs(mu) > effectiveTol) {
        let vtB = 0;
        for (let i = 0; i < k; i++) {
          vtB += canonicalAxes[i][m] * model.b[i];
        }
        const coeff = -vtB / mu;
        for (let i = 0; i < k; i++) {
          coded[i] += coeff * canonicalAxes[i][m];
        }
      }
    }
  }

  const natural = decodeRsmPoint(coded, model.factors);
  const predictedResponse = evaluateQuadraticRsm(model, coded);
  const distanceFromOrigin = Math.sqrt(coded.reduce((acc, v) => acc + v * v, 0));
  const isWithinCubeBounds = coded.every((v) => Math.abs(v) <= 1 + 1e-9);
  const designRadius = options.designRadius ?? Math.sqrt(k);
  const isWithinDesignSphere = distanceFromOrigin <= designRadius + 1e-9;

  return {
    coded,
    natural,
    predictedResponse,
    classification,
    hessianEigenvalues,
    canonicalEigenvalues,
    canonicalAxes,
    isSingularHessian,
    distanceFromOrigin,
    isWithinCubeBounds,
    isWithinDesignSphere,
  };
}

// ============================================================================
// 4. 2D Response-Surface Contour & Heatmap <svg> Renderer (Marching Squares)
// ============================================================================

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumberCompact(value: number): string {
  if (!Number.isFinite(value)) return "NaN";
  const abs = Math.abs(value);
  if (abs === 0 || abs < 1e-12) return "0";
  if (abs >= 10000 || abs < 0.01) return value.toExponential(2);
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 10) return value.toFixed(2);
  return value.toFixed(3).replace(/\.?0+$/, "");
}

/** Perceptual Viridis-inspired colormap stops [R, G, B] for t in [0, 1]. */
const VIRIDIS_STOPS: readonly (readonly [number, number, number])[] = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

function sampleViridisHex(tRaw: number): string {
  const t = Math.max(0, Math.min(1, Number.isFinite(tRaw) ? tRaw : 0.5));
  const scaled = t * (VIRIDIS_STOPS.length - 1);
  const idx = Math.min(VIRIDIS_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const c0 = VIRIDIS_STOPS[idx];
  const c1 = VIRIDIS_STOPS[idx + 1];
  const r = Math.round(c0[0] + frac * (c1[0] - c0[0]));
  const g = Math.round(c0[1] + frac * (c1[1] - c0[1]));
  const b = Math.round(c0[2] + frac * (c1[2] - c0[2]));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

interface ContourSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function interpEdge(vA: number, vB: number, level: number): number {
  const denom = vB - vA;
  if (Math.abs(denom) <= 1e-15) return 0.5;
  return Math.max(0, Math.min(1, (level - vA) / denom));
}

/**
 * Extracts exact linear-interpolated isoline segments for `level` across a regular 2D grid
 * using Marching Squares with center-value saddle disambiguation for cases 5 and 10.
 */
function marchingSquaresSegments(
  grid: readonly (readonly number[])[],
  xs: readonly number[],
  ys: readonly number[],
  level: number,
  evalExactCenter: (cx: number, cy: number) => number,
): ContourSegment[] {
  const ny = ys.length - 1;
  const nx = xs.length - 1;
  const segments: ContourSegment[] = [];

  for (let iy = 0; iy < ny; iy++) {
    const y0 = ys[iy];
    const y1 = ys[iy + 1];
    for (let ix = 0; ix < nx; ix++) {
      const x0 = xs[ix];
      const x1 = xs[ix + 1];

      const v00 = grid[iy][ix];
      const v10 = grid[iy][ix + 1];
      const v11 = grid[iy + 1][ix + 1];
      const v01 = grid[iy + 1][ix];

      let mask = 0;
      if (v00 >= level) mask |= 1;
      if (v10 >= level) mask |= 2;
      if (v11 >= level) mask |= 4;
      if (v01 >= level) mask |= 8;

      if (mask === 0 || mask === 15) continue;

      // Edge crossing points: 0=bottom(v00->v10), 1=right(v10->v11), 2=top(v01->v11), 3=left(v00->v01)
      const edgePoint = (edge: 0 | 1 | 2 | 3): [number, number] => {
        switch (edge) {
          case 0:
            return [x0 + interpEdge(v00, v10, level) * (x1 - x0), y0];
          case 1:
            return [x1, y0 + interpEdge(v10, v11, level) * (y1 - y0)];
          case 2:
            return [x0 + interpEdge(v01, v11, level) * (x1 - x0), y1];
          case 3:
            return [x0, y0 + interpEdge(v00, v01, level) * (y1 - y0)];
        }
      };

      const addPair = (eA: 0 | 1 | 2 | 3, eB: 0 | 1 | 2 | 3): void => {
        const [ax, ay] = edgePoint(eA);
        const [bx, by] = edgePoint(eB);
        segments.push({ x1: ax, y1: ay, x2: bx, y2: by });
      };

      switch (mask) {
        case 1:
        case 14:
          addPair(3, 0);
          break;
        case 2:
        case 13:
          addPair(0, 1);
          break;
        case 3:
        case 12:
          addPair(3, 1);
          break;
        case 4:
        case 11:
          addPair(1, 2);
          break;
        case 6:
        case 9:
          addPair(0, 2);
          break;
        case 7:
        case 8:
          addPair(3, 2);
          break;
        case 5: {
          const centerHigh = evalExactCenter(0.5 * (x0 + x1), 0.5 * (y0 + y1)) >= level;
          if (centerHigh) {
            addPair(3, 2);
            addPair(0, 1);
          } else {
            addPair(3, 0);
            addPair(1, 2);
          }
          break;
        }
        case 10: {
          const centerHigh = evalExactCenter(0.5 * (x0 + x1), 0.5 * (y0 + y1)) >= level;
          if (centerHigh) {
            addPair(3, 0);
            addPair(1, 2);
          } else {
            addPair(3, 2);
            addPair(0, 1);
          }
          break;
        }
      }
    }
  }

  return segments;
}

/**
 * Renders a standalone 2D response-surface contour and heatmap `<svg>` for any 2-factor slice
 * of a fitted `QuadraticRsmModel`, featuring exact Marching-Squares isolines, perceptual Viridis
 * heatmap shading, colorbar legend, optional overlaid design points, and stationary-point marker.
 */
export function renderRsmContourSvg(
  model: QuadraticRsmModel,
  options: RsmContourSvgOptions = {},
): string {
  const k = model.factorCount;
  const xIdx = options.xFactorIndex ?? 0;
  const yIdx = options.yFactorIndex ?? 1;
  if (
    !Number.isInteger(xIdx) ||
    !Number.isInteger(yIdx) ||
    xIdx < 0 ||
    xIdx >= k ||
    yIdx < 0 ||
    yIdx >= k ||
    xIdx === yIdx
  ) {
    throw new Error(
      `renderRsmContourSvg: xFactorIndex (${xIdx}) and yFactorIndex (${yIdx}) must be distinct valid indices in 0..${k - 1}.`,
    );
  }

  const xRange = options.xRange ?? [-1.5, 1.5];
  const yRange = options.yRange ?? [-1.5, 1.5];
  if (xRange[1] <= xRange[0] || yRange[1] <= yRange[0]) {
    throw new Error(`renderRsmContourSvg: xRange and yRange must have max > min.`);
  }

  const globalStat = solveStationaryPoint(model);
  const fixedCoded = new Array<number>(k).fill(0);
  if (options.holdAtStationaryPoint && !options.fixedValues) {
    for (let m = 0; m < k; m++) {
      fixedCoded[m] = globalStat.coded[m];
    }
  } else if (Array.isArray(options.fixedValues)) {
    for (let m = 0; m < Math.min(k, options.fixedValues.length); m++) {
      fixedCoded[m] = options.fixedValues[m];
    }
  } else if (options.fixedValues) {
    for (const [key, val] of Object.entries(options.fixedValues)) {
      const m = Number(key);
      if (Number.isInteger(m) && m >= 0 && m < k && Number.isFinite(val)) {
        fixedCoded[m] = val;
      }
    }
  }

  // Exact reduced 2D quadratic polynomial z(u, v) = b0_slice + bu*u + bv*v + B_xx*u^2 + B_yy*v^2 + 2*B_xy*u*v
  let sliceB0 = model.b0;
  let sliceBu = model.b[xIdx];
  let sliceBv = model.b[yIdx];
  for (let m = 0; m < k; m++) {
    if (m === xIdx || m === yIdx) continue;
    const cm = fixedCoded[m];
    sliceB0 += model.b[m] * cm;
    sliceBu += 2 * model.B[xIdx][m] * cm;
    sliceBv += 2 * model.B[yIdx][m] * cm;
    for (let l = 0; l < k; l++) {
      if (l === xIdx || l === yIdx) continue;
      sliceB0 += model.B[m][l] * cm * fixedCoded[l];
    }
  }
  const bxx = model.B[xIdx][xIdx];
  const byy = model.B[yIdx][yIdx];
  const bxy = model.B[xIdx][yIdx];

  const evalSlice = (u: number, v: number): number =>
    sliceB0 + sliceBu * u + sliceBv * v + bxx * u * u + byy * v * v + 2 * bxy * u * v;

  // Solve 2D slice stationary point: 2 * [[bxx, bxy], [bxy, byy]] * [u*, v*]^T = -[sliceBu, sliceBv]^T
  const sliceModel2D = {
    b0: sliceB0,
    b: [sliceBu, sliceBv],
    B: [
      [bxx, bxy],
      [bxy, byy],
    ],
    hessian: [
      [2 * bxx, 2 * bxy],
      [2 * bxy, 2 * byy],
    ],
    factors: [model.factors[xIdx], model.factors[yIdx]],
  };
  const sliceStat = solveStationaryPoint(sliceModel2D);

  const width = Math.max(360, Math.round(options.width ?? 640));
  const height = Math.max(300, Math.round(options.height ?? 500));
  const margin = { top: 58, right: 106, bottom: 62, left: 76 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const gridRes = Math.max(10, Math.min(120, Math.round(options.gridResolution ?? 44)));
  const xs = Array.from({ length: gridRes + 1 }, (_, i) => xRange[0] + (i / gridRes) * (xRange[1] - xRange[0]));
  const ys = Array.from({ length: gridRes + 1 }, (_, j) => yRange[0] + (j / gridRes) * (yRange[1] - yRange[0]));

  let zMin = Number.POSITIVE_INFINITY;
  let zMax = Number.NEGATIVE_INFINITY;
  const grid: number[][] = Array.from({ length: gridRes + 1 }, (_, j) =>
    Array.from({ length: gridRes + 1 }, (__, i) => {
      const z = evalSlice(xs[i], ys[j]);
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
      return z;
    }),
  );
  const zSpan = zMax - zMin > 1e-12 ? zMax - zMin : 1;

  const toSvgX = (u: number): number => margin.left + ((u - xRange[0]) / (xRange[1] - xRange[0])) * plotW;
  const toSvgY = (v: number): number => margin.top + (1 - (v - yRange[0]) / (yRange[1] - yRange[0])) * plotH;

  // Heatmap cells
  const cellW = plotW / gridRes + 0.45;
  const cellH = plotH / gridRes + 0.45;
  const heatmapRects: string[] = [];
  for (let j = 0; j < gridRes; j++) {
    for (let i = 0; i < gridRes; i++) {
      const zCell = evalSlice(0.5 * (xs[i] + xs[i + 1]), 0.5 * (ys[j] + ys[j + 1]));
      const color = sampleViridisHex((zCell - zMin) / zSpan);
      const rx = toSvgX(xs[i]);
      const ry = toSvgY(ys[j + 1]);
      heatmapRects.push(
        `<rect x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${cellW.toFixed(2)}" height="${cellH.toFixed(2)}" fill="${color}"/>`,
      );
    }
  }

  // Contour levels
  let levels: number[];
  if (Array.isArray(options.contourLevels)) {
    levels = [...options.contourLevels].filter((lv) => Number.isFinite(lv)).sort((a, b) => a - b);
  } else {
    const count = Math.max(2, Math.min(30, Math.round(options.contourLevels ?? 10)));
    levels = Array.from({ length: count }, (_, idx) => zMin + ((idx + 1) / (count + 1)) * zSpan);
  }

  const contourPaths: string[] = [];
  const contourLabels: string[] = [];
  levels.forEach((level, lvIdx) => {
    const segs = marchingSquaresSegments(grid, xs, ys, level, evalSlice);
    if (segs.length === 0) return;
    const dParts = segs.map(
      (s) => `M${toSvgX(s.x1).toFixed(2)},${toSvgY(s.y1).toFixed(2)}L${toSvgX(s.x2).toFixed(2)},${toSvgY(s.y2).toFixed(2)}`,
    );
    const isMajor = lvIdx % 2 === 0;
    const strokeW = isMajor ? "1.45" : "0.95";
    const opacity = isMajor ? "0.92" : "0.68";
    contourPaths.push(
      `<path d="${dParts.join("")}" fill="none" stroke="#ffffff" stroke-width="${strokeW}" stroke-opacity="${opacity}" data-level="${level.toFixed(4)}"/>`,
    );
    if (isMajor) {
      const midSeg = segs[Math.floor(segs.length / 2)];
      const lx = toSvgX(0.5 * (midSeg.x1 + midSeg.x2));
      const ly = toSvgY(0.5 * (midSeg.y1 + midSeg.y2));
      const labelText = escapeXml(formatNumberCompact(level));
      contourLabels.push(
        `<text x="${lx.toFixed(1)}" y="${(ly - 3).toFixed(1)}" font-size="9.5" font-family="system-ui, sans-serif" font-weight="600" fill="#ffffff" stroke="#111827" stroke-width="2.4" paint-order="stroke" text-anchor="middle">${labelText}</text>`,
      );
    }
  });

  // Optional overlaid design points
  const designDots: string[] = [];
  if (options.designPoints) {
    for (const pt of options.designPoints) {
      if (pt.length <= Math.max(xIdx, yIdx)) continue;
      const u = pt[xIdx];
      const v = pt[yIdx];
      if (u < xRange[0] || u > xRange[1] || v < yRange[0] || v > yRange[1]) continue;
      designDots.push(
        `<circle cx="${toSvgX(u).toFixed(2)}" cy="${toSvgY(v).toFixed(2)}" r="3.4" fill="#111827" stroke="#f9fafb" stroke-width="1.3"/>`,
      );
    }
  }

  // Stationary point crosshair marker
  const showStat = options.showStationaryPoint ?? true;
  let statOverlay = "";
  if (
    showStat &&
    !sliceStat.isSingularHessian &&
    sliceStat.coded[0] >= xRange[0] &&
    sliceStat.coded[0] <= xRange[1] &&
    sliceStat.coded[1] >= yRange[0] &&
    sliceStat.coded[1] <= yRange[1]
  ) {
    const sx = toSvgX(sliceStat.coded[0]);
    const sy = toSvgY(sliceStat.coded[1]);
    statOverlay = [
      `<g class="rsm-stationary-point" data-classification="${sliceStat.classification}">`,
      `<line x1="${(sx - 8).toFixed(2)}" y1="${sy.toFixed(2)}" x2="${(sx + 8).toFixed(2)}" y2="${sy.toFixed(2)}" stroke="#ef4444" stroke-width="2"/>`,
      `<line x1="${sx.toFixed(2)}" y1="${(sy - 8).toFixed(2)}" x2="${sx.toFixed(2)}" y2="${(sy + 8).toFixed(2)}" stroke="#ef4444" stroke-width="2"/>`,
      `<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="4.8" fill="#fef2f2" stroke="#dc2626" stroke-width="2"/>`,
      `</g>`,
    ].join("");
  }

  // Axes & ticks
  const axisUnits = options.axisUnits ?? "natural";
  const fx = model.factors[xIdx];
  const fy = model.factors[yIdx];
  const formatAxisCoord = (codedVal: number, f: RsmFactorSpec): string => {
    if (axisUnits === "coded") return formatNumberCompact(codedVal);
    const center = 0.5 * (f.low + f.high);
    const half = 0.5 * (f.high - f.low);
    return formatNumberCompact(center + codedVal * half);
  };

  const tickCount = 5;
  const axisTicks: string[] = [];
  for (let t = 0; t < tickCount; t++) {
    const frac = t / (tickCount - 1);
    const uVal = xRange[0] + frac * (xRange[1] - xRange[0]);
    const tx = toSvgX(uVal);
    const bottomY = margin.top + plotH;
    axisTicks.push(
      `<line x1="${tx.toFixed(2)}" y1="${bottomY.toFixed(2)}" x2="${tx.toFixed(2)}" y2="${(bottomY + 5).toFixed(2)}" stroke="#374151" stroke-width="1"/>`,
      `<text x="${tx.toFixed(2)}" y="${(bottomY + 18).toFixed(2)}" font-size="11" font-family="system-ui, sans-serif" fill="#374151" text-anchor="middle">${escapeXml(formatAxisCoord(uVal, fx))}</text>`,
    );

    const vVal = yRange[0] + frac * (yRange[1] - yRange[0]);
    const ty = toSvgY(vVal);
    axisTicks.push(
      `<line x1="${(margin.left - 5).toFixed(2)}" y1="${ty.toFixed(2)}" x2="${margin.left.toFixed(2)}" y2="${ty.toFixed(2)}" stroke="#374151" stroke-width="1"/>`,
      `<text x="${(margin.left - 9).toFixed(2)}" y="${(ty + 3.8).toFixed(2)}" font-size="11" font-family="system-ui, sans-serif" fill="#374151" text-anchor="end">${escapeXml(formatAxisCoord(vVal, fy))}</text>`,
    );
  }

  const xLabelUnit = axisUnits === "natural" && fx.unit ? ` (${fx.unit})` : axisUnits === "coded" ? " (coded)" : "";
  const yLabelUnit = axisUnits === "natural" && fy.unit ? ` (${fy.unit})` : axisUnits === "coded" ? " (coded)" : "";
  const xLabel = escapeXml(`${fx.name}${xLabelUnit}`);
  const yLabel = escapeXml(`${fy.name}${yLabelUnit}`);

  const defaultTitle = `RSM 2D Contour: ${fx.name} vs ${fy.name}`;
  const titleText = escapeXml(options.title ?? defaultTitle);

  const heldParts: string[] = [];
  for (let m = 0; m < k; m++) {
    if (m !== xIdx && m !== yIdx) {
      heldParts.push(`${model.factors[m].name}=${formatNumberCompact(fixedCoded[m])}`);
    }
  }
  const subtitleRaw = `Global: ${globalStat.classification} (y*=${formatNumberCompact(globalStat.predictedResponse)})${heldParts.length > 0 ? ` | Held coded: ${heldParts.join(", ")}` : ""}`;
  const subtitleText = escapeXml(subtitleRaw);

  // Colorbar on right
  const cbX = margin.left + plotW + 18;
  const cbY = margin.top;
  const cbW = 16;
  const cbH = plotH;
  const cbSteps = 24;
  const cbSwatches: string[] = [];
  for (let s = 0; s < cbSteps; s++) {
    const t = 1 - (s + 0.5) / cbSteps;
    const sy = cbY + (s / cbSteps) * cbH;
    const sh = cbH / cbSteps + 0.5;
    cbSwatches.push(
      `<rect x="${cbX}" y="${sy.toFixed(2)}" width="${cbW}" height="${sh.toFixed(2)}" fill="${sampleViridisHex(t)}"/>`,
    );
  }
  const cbLabels = [0, 0.5, 1].map((frac) => {
    const val = zMax - frac * (zMax - zMin);
    const ly = cbY + frac * cbH + 3.8;
    return `<text x="${cbX + cbW + 6}" y="${ly.toFixed(2)}" font-size="10.5" font-family="system-ui, sans-serif" fill="#374151">${escapeXml(formatNumberCompact(val))}</text>`;
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${titleText}">`,
    `<defs><clipPath id="rsm-plot-clip"><rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}"/></clipPath></defs>`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text x="${(margin.left + 0.5 * plotW).toFixed(1)}" y="24" font-size="15" font-weight="700" font-family="system-ui, sans-serif" fill="#111827" text-anchor="middle">${titleText}</text>`,
    `<text x="${(margin.left + 0.5 * plotW).toFixed(1)}" y="43" font-size="11.5" font-family="system-ui, sans-serif" fill="#4b5563" text-anchor="middle">${subtitleText}</text>`,
    `<g clip-path="url(#rsm-plot-clip)">`,
    `<g class="rsm-heatmap">${heatmapRects.join("")}</g>`,
    `<g class="rsm-contour-lines">${contourPaths.join("")}</g>`,
    `<g class="rsm-contour-labels">${contourLabels.join("")}</g>`,
    designDots.length > 0 ? `<g class="rsm-design-points">${designDots.join("")}</g>` : "",
    statOverlay,
    `</g>`,
    `<rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="none" stroke="#1f2937" stroke-width="1.2"/>`,
    `<g class="rsm-axes">${axisTicks.join("")}</g>`,
    `<text x="${(margin.left + 0.5 * plotW).toFixed(1)}" y="${height - 14}" font-size="12.5" font-weight="600" font-family="system-ui, sans-serif" fill="#111827" text-anchor="middle">${xLabel}</text>`,
    `<text transform="translate(20, ${(margin.top + 0.5 * plotH).toFixed(1)}) rotate(-90)" font-size="12.5" font-weight="600" font-family="system-ui, sans-serif" fill="#111827" text-anchor="middle">${yLabel}</text>`,
    `<g class="rsm-colorbar">${cbSwatches.join("")}<rect x="${cbX}" y="${cbY}" width="${cbW}" height="${cbH}" fill="none" stroke="#374151" stroke-width="1"/>${cbLabels.join("")}</g>`,
    `</svg>`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Convenience end-to-end RSM workflow: fits the full second-order quadratic model,
 * solves and classifies the stationary point via symmetric Hessian eigenvalues, and
 * optionally renders the 2D response-surface contour `<svg>`.
 */
export function analyzeRsmExperiment(
  X: readonly (readonly number[])[],
  y: readonly number[],
  options: RsmAnalysisOptions = {},
): RsmAnalysisReport {
  const model = fitQuadraticRsmModel(X, y, options);
  const stationaryPoint = solveStationaryPoint(model, options);
  const contourSvg =
    options.contour === false
      ? null
      : renderRsmContourSvg(model, {
          designPoints: options.inputSpace === "natural" && options.factors
            ? X.map((row) => encodeRsmPoint(row, options.factors!))
            : X.map((row) => [...row]),
          ...(options.contour ?? {}),
        });
  return {
    model,
    stationaryPoint,
    contourSvg,
  };
}
