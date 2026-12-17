/**
 * Exact Vandermonde & Discrete Gram Savitzky-Golay Smoothing & 1st..4th Derivative Engine.
 *
 * Solves local least-squares polynomial convolution weights `(J^T J)^(-1) J^T` for odd window
 * sizes `5..51`, polynomial orders `2..6`, and derivative orders `0..4` (`d <= polyOrder`),
 * including exact asymmetric leading/trailing edge-point polynomial stencils (zero boundary
 * padding distortion) and physical grid step-size `dx^d` scaling.
 *
 * References:
 * - Savitzky, A.; Golay, M. J. E. Anal. Chem. 1964, 36 (8), 1627-1639.
 * - Gorry, P. A. Anal. Chem. 1990, 62 (6), 570-573.
 */

export type SavitzkyGolayDerivativeOrder = 0 | 1 | 2 | 3 | 4;

export interface SavitzkyGolayKernelConfig {
  /** Odd window length `W = 2m + 1` in `[5, 51]`. */
  windowSize: number;
  /** Fitted polynomial degree `p` in `[2, 6]`, strictly `< windowSize`. */
  polyOrder: number;
  /** Derivative order `d` in `[0, 4]`, `d <= polyOrder` (default `0` for smoothing). */
  derivativeOrder?: number;
  /** Uniform sample spacing `dx > 0` for `d! / dx^d` scaling (default `1`). */
  dx?: number;
  /**
   * Evaluation offset `t` in `[-m, +m]` relative to window center `0`
   * (`0` = symmetric interior stencil, `-m..-1` = leading edge, `+1..+m` = trailing edge).
   */
  targetOffset?: number;
}

export interface ValidatedSavitzkyGolayConfig {
  windowSize: number;
  halfWindow: number;
  polyOrder: number;
  derivativeOrder: SavitzkyGolayDerivativeOrder;
  dx: number;
  targetOffset: number;
}

export interface SavitzkyGolayStencil {
  /** Target offset `t` relative to window center (`-m..+m`). */
  targetOffset: number;
  /**
   * Forward-ordered stencil weights `[w_0, ..., w_{W-1}]` for window offsets `[-m, ..., +m]`,
   * applied via direct inner product `sum_{i=0}^{W-1} w_i * y_{start + i}`.
   */
  weights: number[];
  /**
   * Time-reversed discrete convolution kernel `[w_{W-1}, ..., w_0]` for `(h * y)[n]`.
   */
  convolutionKernel: number[];
  /** White-noise variance amplification/attenuation factor `sum(w_i^2)`. */
  varianceMultiplier: number;
  /** White-noise standard-deviation factor `sqrt(sum(w_i^2))`. */
  noiseStdFactor: number;
  /** Algebraic sum of weights `sum(w_i)` (`1` for `d = 0`, `0` for `d >= 1`). */
  weightSum: number;
}

export interface SavitzkyGolayStencilTable {
  windowSize: number;
  halfWindow: number;
  polyOrder: number;
  derivativeOrder: SavitzkyGolayDerivativeOrder;
  dx: number;
  /** Derivative & grid-spacing scale factor `d! / dx^d`. */
  scaleFactor: number;
  /** Interior symmetric/antisymmetric stencil (`targetOffset = 0`). */
  centerWeights: number[];
  /**
   * `m` asymmetric stencils (`targetOffset = -m .. -1`) applied to `y[0 .. W - 1]`
   * to evaluate indices `0 .. m - 1` without boundary padding.
   */
  leadingEdgeWeights: number[][];
  /**
   * `m` asymmetric stencils (`targetOffset = +1 .. +m`) applied to `y[N - W .. N - 1]`
   * to evaluate indices `N - m .. N - 1` without boundary padding.
   */
  trailingEdgeWeights: number[][];
  /** Full table of `W` stencils ordered from `targetOffset = -m` to `+m`. */
  stencilsByOffset: SavitzkyGolayStencil[];
  /** Unscaled `W x (p + 1)` centered Vandermonde matrix `J_{i, r} = (i - m)^r`. */
  vandermondeMatrix: number[][];
  /** Unscaled `(p + 1) x (p + 1)` inverse Gram matrix `(J^T J)^(-1)`. */
  gramInverseMatrix: number[][];
  /** Unscaled `(p + 1) x W` Moore-Penrose pseudo-inverse `(J^T J)^(-1) J^T`. */
  pseudoInverseMatrix: number[][];
}

export interface SavitzkyGolayFilterOptions {
  /** Odd window length `W = 2m + 1` in `[5, 51]`. */
  windowSize: number;
  /** Polynomial degree `p` in `[2, 6]`, strictly `< windowSize`. */
  polyOrder: number;
  /** Derivative order `d` in `[0, 4]`, `d <= polyOrder` (default `0`). */
  derivativeOrder?: number;
  /** Uniform sample step `dx > 0` (default `1`). */
  dx?: number;
}

export interface SavitzkyGolayFilterResult {
  /** Filtered or `d`-th derivative signal of exact length `y.length`. */
  values: number[];
  windowSize: number;
  halfWindow: number;
  polyOrder: number;
  derivativeOrder: SavitzkyGolayDerivativeOrder;
  dx: number;
  centerWeights: number[];
  leadingEdgeWeights: number[][];
  trailingEdgeWeights: number[][];
  /** White-noise standard-deviation factor `sqrt(sum(centerWeights_i^2))`. */
  interiorNoiseStdFactor: number;
  /** Interior white-noise power gain/reduction in decibels `-10 * log10(sum(w_i^2))`. */
  interiorSnrGainDb: number;
  /** RMS residual `sqrt(mean((y - y_hat)^2))` when `derivativeOrder === 0`, otherwise `null`. */
  smoothingResidualRms: number | null;
}

export interface SavitzkyGolayMultiDerivativeResult {
  smoothed: number[];
  firstDerivative: number[];
  secondDerivative: number[];
  thirdDerivative: number[] | null;
  fourthDerivative: number[] | null;
  windowSize: number;
  halfWindow: number;
  polyOrder: number;
  dx: number;
}

const MIN_WINDOW_SIZE = 5;
const MAX_WINDOW_SIZE = 51;
const MIN_POLY_ORDER = 2;
const MAX_POLY_ORDER = 6;
const MIN_DERIVATIVE_ORDER = 0;
const MAX_DERIVATIVE_ORDER = 4;

const FACTORIALS: readonly number[] = [1, 1, 2, 6, 24, 120, 720];

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function fallingFactorial(r: number, d: number): number {
  if (d < 0 || r < d) {
    return 0;
  }
  let acc = 1;
  for (let k = 0; k < d; k++) {
    acc *= r - k;
  }
  return acc;
}

/**
 * Validates Savitzky-Golay kernel & filter parameters against domain constraints.
 */
export function validateSavitzkyGolayParams(
  config: SavitzkyGolayKernelConfig,
): ValidatedSavitzkyGolayConfig {
  const { windowSize, polyOrder } = config;
  const derivativeOrder = config.derivativeOrder ?? 0;
  const dx = config.dx ?? 1;
  const targetOffset = config.targetOffset ?? 0;

  if (
    !Number.isInteger(windowSize) ||
    windowSize < MIN_WINDOW_SIZE ||
    windowSize > MAX_WINDOW_SIZE ||
    windowSize % 2 === 0
  ) {
    throw new RangeError(
      `windowSize must be an odd integer in [${MIN_WINDOW_SIZE}, ${MAX_WINDOW_SIZE}], received ${String(windowSize)}.`,
    );
  }

  if (
    !Number.isInteger(polyOrder) ||
    polyOrder < MIN_POLY_ORDER ||
    polyOrder > MAX_POLY_ORDER
  ) {
    throw new RangeError(
      `polyOrder must be an integer in [${MIN_POLY_ORDER}, ${MAX_POLY_ORDER}], received ${String(polyOrder)}.`,
    );
  }

  if (polyOrder >= windowSize) {
    throw new RangeError(
      `polyOrder (${polyOrder}) must be strictly less than windowSize (${windowSize}).`,
    );
  }

  if (
    !Number.isInteger(derivativeOrder) ||
    derivativeOrder < MIN_DERIVATIVE_ORDER ||
    derivativeOrder > MAX_DERIVATIVE_ORDER
  ) {
    throw new RangeError(
      `derivativeOrder must be an integer in [${MIN_DERIVATIVE_ORDER}, ${MAX_DERIVATIVE_ORDER}], received ${String(derivativeOrder)}.`,
    );
  }

  if (derivativeOrder > polyOrder) {
    throw new RangeError(
      `derivativeOrder (${derivativeOrder}) cannot exceed polyOrder (${polyOrder}).`,
    );
  }

  if (!Number.isFinite(dx) || dx <= 0) {
    throw new RangeError(`dx must be a finite positive number, received ${String(dx)}.`);
  }

  const halfWindow = (windowSize - 1) / 2;
  if (!Number.isFinite(targetOffset) || targetOffset < -halfWindow || targetOffset > halfWindow) {
    throw new RangeError(
      `targetOffset must lie within [-${halfWindow}, ${halfWindow}], received ${String(targetOffset)}.`,
    );
  }

  return {
    windowSize,
    halfWindow,
    polyOrder,
    derivativeOrder: derivativeOrder as SavitzkyGolayDerivativeOrder,
    dx,
    targetOffset,
  };
}

interface CenteredVandermondeFactorization {
  /** Scaled pseudo-inverse `Phi = (J_tilde^T J_tilde)^(-1) J_tilde^T` of shape `(p + 1) x W`. */
  scaledPseudoInverse: number[][];
  /** Unscaled `W x (p + 1)` matrix `J` with `J_{i, r} = (i - m)^r`. */
  vandermondeMatrix: number[][];
  /** Unscaled `(p + 1) x (p + 1)` matrix `(J^T J)^(-1)`. */
  gramInverseMatrix: number[][];
  /** Unscaled `(p + 1) x W` matrix `(J^T J)^(-1) J^T`. */
  pseudoInverseMatrix: number[][];
}

/**
 * Factorizes the centered, normalized Vandermonde matrix `J_tilde_{i, r} = ((i - m) / m)^r`
 * via Householder QR (`J_tilde = Q R`) to solve `(J^T J)^(-1) J^T` and `(J^T J)^(-1)` without
 * squaring the Vandermonde condition number or overflowing at `windowSize = 51, polyOrder = 6`.
 */
function factorizeCenteredVandermonde(
  windowSize: number,
  polyOrder: number,
): CenteredVandermondeFactorization {
  const m = (windowSize - 1) / 2;
  const cols = polyOrder + 1;

  const vandermondeMatrix: number[][] = Array.from({ length: windowSize }, (_, i) => {
    const z = i - m;
    const row = new Array<number>(cols);
    let power = 1;
    for (let r = 0; r < cols; r++) {
      row[r] = power;
      power *= z;
    }
    return row;
  });

  // Normalized design matrix J_tilde on [-1, +1] for optimal numerical conditioning.
  const rWork: number[][] = Array.from({ length: windowSize }, (_, i) => {
    const u = (i - m) / m;
    const row = new Array<number>(cols);
    let power = 1;
    for (let r = 0; r < cols; r++) {
      row[r] = power;
      power *= u;
    }
    return row;
  });

  // Q^T initialized to W x W identity; Householder reflectors accumulate Q^T in-place.
  const qTranspose: number[][] = Array.from({ length: windowSize }, (_, r) => {
    const row = new Array<number>(windowSize).fill(0);
    row[r] = 1;
    return row;
  });

  for (let k = 0; k < cols; k++) {
    let normSq = 0;
    for (let i = k; i < windowSize; i++) {
      const val = rWork[i][k];
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq);
    if (norm === 0) {
      throw new Error(`Rank-deficient Vandermonde column ${k} for windowSize=${windowSize}.`);
    }

    const x0 = rWork[k][k];
    const alpha = x0 >= 0 ? -norm : norm;
    const vLen = windowSize - k;
    const v = new Array<number>(vLen);
    v[0] = x0 - alpha;
    let vNormSq = v[0] * v[0];
    for (let idx = 1; idx < vLen; idx++) {
      const val = rWork[k + idx][k];
      v[idx] = val;
      vNormSq += val * val;
    }
    const vNorm = Math.sqrt(vNormSq);
    for (let idx = 0; idx < vLen; idx++) {
      v[idx] /= vNorm;
    }

    // Apply H_k = I - 2 v v^T to remaining columns of R.
    for (let j = k; j < cols; j++) {
      let dot = 0;
      for (let idx = 0; idx < vLen; idx++) {
        dot += v[idx] * rWork[k + idx][j];
      }
      const twoDot = 2 * dot;
      for (let idx = 0; idx < vLen; idx++) {
        rWork[k + idx][j] -= twoDot * v[idx];
      }
    }

    // Apply H_k = I - 2 v v^T to all columns of Q^T.
    for (let c = 0; c < windowSize; c++) {
      let dot = 0;
      for (let idx = 0; idx < vLen; idx++) {
        dot += v[idx] * qTranspose[k + idx][c];
      }
      const twoDot = 2 * dot;
      for (let idx = 0; idx < vLen; idx++) {
        qTranspose[k + idx][c] -= twoDot * v[idx];
      }
    }
  }

  // Solve R_1 * Phi = Q_1^T via back-substitution for Phi = (J_tilde^T J_tilde)^(-1) J_tilde^T.
  const scaledPseudoInverse: number[][] = Array.from({ length: cols }, () =>
    new Array<number>(windowSize).fill(0),
  );
  for (let c = 0; c < windowSize; c++) {
    for (let r = cols - 1; r >= 0; r--) {
      let sum = qTranspose[r][c];
      for (let s = r + 1; s < cols; s++) {
        sum -= rWork[r][s] * scaledPseudoInverse[s][c];
      }
      scaledPseudoInverse[r][c] = sum / rWork[r][r];
    }
  }

  // Compute R_1^(-1) to form (J^T J)^(-1) = D * R_1^(-1) * R_1^(-T) * D.
  const rInv: number[][] = Array.from({ length: cols }, () => new Array<number>(cols).fill(0));
  for (let col = 0; col < cols; col++) {
    for (let r = col; r >= 0; r--) {
      let sum = r === col ? 1 : 0;
      for (let s = r + 1; s <= col; s++) {
        sum -= rWork[r][s] * rInv[s][col];
      }
      rInv[r][col] = sum / rWork[r][r];
    }
  }

  const invScale = new Array<number>(cols);
  invScale[0] = 1;
  for (let r = 1; r < cols; r++) {
    invScale[r] = invScale[r - 1] / m;
  }

  const pseudoInverseMatrix: number[][] = Array.from({ length: cols }, (_, r) => {
    const scaleR = invScale[r];
    return scaledPseudoInverse[r].map((val) => cleanZero(val * scaleR));
  });

  const gramInverseMatrix: number[][] = Array.from({ length: cols }, (_, r) =>
    Array.from({ length: cols }, (__, c) => {
      let acc = 0;
      const start = Math.max(r, c);
      for (let s = start; s < cols; s++) {
        acc += rInv[r][s] * rInv[c][s];
      }
      return cleanZero(acc * invScale[r] * invScale[c]);
    }),
  );

  return {
    scaledPseudoInverse,
    vandermondeMatrix,
    gramInverseMatrix,
    pseudoInverseMatrix,
  };
}

/**
 * Projects `Phi = (J_tilde^T J_tilde)^(-1) J_tilde^T` onto the `d`-th derivative evaluation
 * functional at offset `targetOffset` (`t in [-m, +m]`) with step-size `dx^d` scaling.
 *
 * Algebraically identical to row `d` of `(d! / dx^d) * (J(t)^T J(t))^(-1) J(t)^T` where
 * `J(t)_{i, j} = (i - m - t)^j`.
 */
function evaluateWeightsFromFactorization(
  scaledPseudoInverse: readonly (readonly number[])[],
  windowSize: number,
  polyOrder: number,
  derivativeOrder: SavitzkyGolayDerivativeOrder,
  dx: number,
  targetOffset: number,
): number[] {
  const m = (windowSize - 1) / 2;
  const cols = polyOrder + 1;
  const tau = targetOffset / m;
  const denomScale = Math.pow(dx * m, derivativeOrder);

  const evalFunctional = new Array<number>(cols).fill(0);
  let tauPower = 1;
  for (let r = derivativeOrder; r < cols; r++) {
    evalFunctional[r] = (fallingFactorial(r, derivativeOrder) * tauPower) / denomScale;
    tauPower *= tau;
  }

  const weights = new Array<number>(windowSize).fill(0);
  for (let i = 0; i < windowSize; i++) {
    let acc = 0;
    for (let r = derivativeOrder; r < cols; r++) {
      acc += evalFunctional[r] * scaledPseudoInverse[r][i];
    }
    weights[i] = cleanZero(acc);
  }
  return weights;
}

/**
 * Solves exact Savitzky-Golay stencil weights `(J^T J)^(-1) J^T` via the Vandermonde formulation
 * for any odd window `5..51`, polynomial order `2..6`, derivative order `0..4`, target offset
 * `t in [-m, +m]`, and sample spacing `dx`.
 */
export function solveVandermondeSavitzkyGolayWeights(config: SavitzkyGolayKernelConfig): number[] {
  const { windowSize, polyOrder, derivativeOrder, dx, targetOffset } =
    validateSavitzkyGolayParams(config);
  const { scaledPseudoInverse } = factorizeCenteredVandermonde(windowSize, polyOrder);
  return evaluateWeightsFromFactorization(
    scaledPseudoInverse,
    windowSize,
    polyOrder,
    derivativeOrder,
    dx,
    targetOffset,
  );
}

/**
 * Evaluates Gorry's discrete orthogonal Gram polynomial `P_k^{m, (s)}(t)` of degree `k` and
 * derivative order `s` on the symmetric grid `{-m, ..., +m}` using the exact 3-term Leibniz
 * recurrence (Gorry, Anal. Chem. 1990, 62, 570-573).
 */
export function evaluateDiscreteGramPolynomial(
  halfWindow: number,
  degree: number,
  t: number,
  derivativeOrder = 0,
): number {
  if (!Number.isInteger(halfWindow) || halfWindow < 1) {
    throw new RangeError(`halfWindow must be a positive integer, received ${String(halfWindow)}.`);
  }
  if (!Number.isInteger(degree) || degree < 0 || degree > 2 * halfWindow) {
    throw new RangeError(
      `degree must be an integer in [0, ${2 * halfWindow}], received ${String(degree)}.`,
    );
  }
  if (!Number.isInteger(derivativeOrder) || derivativeOrder < 0) {
    throw new RangeError(
      `derivativeOrder must be a non-negative integer, received ${String(derivativeOrder)}.`,
    );
  }
  if (derivativeOrder > degree) {
    return 0;
  }

  // Table of P_k^{(s)}(t) for s = 0..derivativeOrder and k = 0..degree.
  const maxS = derivativeOrder;
  let prev2 = new Array<number>(maxS + 1).fill(0); // k - 2
  let prev1 = new Array<number>(maxS + 1).fill(0); // k - 1
  prev1[0] = 1; // P_0^{(0)}(t) = 1, P_0^{(s>0)}(t) = 0

  if (degree === 0) {
    return prev1[maxS];
  }

  for (let k = 1; k <= degree; k++) {
    const curr = new Array<number>(maxS + 1).fill(0);
    const denom = k * (2 * halfWindow - k + 1);
    const a = (2 * (2 * k - 1)) / denom;
    const b = ((k - 1) * (2 * halfWindow + k)) / denom;

    for (let s = 0; s <= maxS; s++) {
      const leibnizTerm = t * prev1[s] + (s > 0 ? s * prev1[s - 1] : 0);
      curr[s] = a * leibnizTerm - b * prev2[s];
    }
    prev2 = prev1;
    prev1 = curr;
  }

  return cleanZero(prev1[maxS]);
}

/**
 * Closed-form squared discrete L2 norm `gamma_k = sum_{i=-m}^{m} [P_k^m(i)]^2` of the degree-`k`
 * Gram polynomial on `{-m, ..., +m}`:
 * `gamma_k = ((2m + 1) / (2k + 1)) * prod_{j=1}^{k} ((2m + j + 1) / (2m - j + 1))`.
 */
function discreteGramNormSquared(halfWindow: number, degree: number): number {
  let ratio = 2 * halfWindow + 1;
  for (let j = 1; j <= degree; j++) {
    ratio *= (2 * halfWindow + j + 1) / (2 * halfWindow - j + 1);
  }
  return ratio / (2 * degree + 1);
}

/**
 * Solves exact Savitzky-Golay stencil weights via Gorry's discrete orthogonal Gram polynomial
 * expansion `w_i^{(d)}(t) = (1 / dx^d) * sum_{k=d}^{p} P_k^m(i - m) * P_k^{m, (d)}(t) / gamma_k`.
 */
export function solveGramSavitzkyGolayWeights(config: SavitzkyGolayKernelConfig): number[] {
  const { windowSize, halfWindow, polyOrder, derivativeOrder, dx, targetOffset } =
    validateSavitzkyGolayParams(config);

  const dxScale = Math.pow(dx, derivativeOrder);
  const targetGramDerivs = new Array<number>(polyOrder + 1).fill(0);
  const norms = new Array<number>(polyOrder + 1).fill(1);

  for (let k = derivativeOrder; k <= polyOrder; k++) {
    targetGramDerivs[k] = evaluateDiscreteGramPolynomial(
      halfWindow,
      k,
      targetOffset,
      derivativeOrder,
    );
    norms[k] = discreteGramNormSquared(halfWindow, k);
  }

  const weights = new Array<number>(windowSize).fill(0);
  for (let idx = 0; idx < windowSize; idx++) {
    const gridPos = idx - halfWindow;
    let sum = 0;
    for (let k = derivativeOrder; k <= polyOrder; k++) {
      const pkGrid = evaluateDiscreteGramPolynomial(halfWindow, k, gridPos, 0);
      sum += (pkGrid * targetGramDerivs[k]) / norms[k];
    }
    weights[idx] = cleanZero(sum / dxScale);
  }

  return weights;
}

function summarizeStencil(targetOffset: number, weights: number[]): SavitzkyGolayStencil {
  let varianceMultiplier = 0;
  let weightSum = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    varianceMultiplier += w * w;
    weightSum += w;
  }
  return {
    targetOffset,
    weights,
    convolutionKernel: [...weights].reverse(),
    varianceMultiplier,
    noiseStdFactor: Math.sqrt(varianceMultiplier),
    weightSum: cleanZero(weightSum),
  };
}

/**
 * Builds the complete Savitzky-Golay stencil table (center stencil + `m` leading-edge asymmetric
 * stencils + `m` trailing-edge asymmetric stencils + Vandermonde `(J^T J)^(-1) J^T` matrices).
 */
export function buildSavitzkyGolayStencilTable(
  options: Omit<SavitzkyGolayKernelConfig, "targetOffset">,
): SavitzkyGolayStencilTable {
  const { windowSize, halfWindow, polyOrder, derivativeOrder, dx } = validateSavitzkyGolayParams({
    ...options,
    targetOffset: 0,
  });

  const {
    scaledPseudoInverse,
    vandermondeMatrix,
    gramInverseMatrix,
    pseudoInverseMatrix,
  } = factorizeCenteredVandermonde(windowSize, polyOrder);

  const stencilsByOffset: SavitzkyGolayStencil[] = [];
  for (let t = -halfWindow; t <= halfWindow; t++) {
    const weights = evaluateWeightsFromFactorization(
      scaledPseudoInverse,
      windowSize,
      polyOrder,
      derivativeOrder,
      dx,
      t,
    );
    stencilsByOffset.push(summarizeStencil(t, weights));
  }

  const leadingEdgeWeights = stencilsByOffset
    .slice(0, halfWindow)
    .map((stencil) => stencil.weights);
  const centerWeights = stencilsByOffset[halfWindow].weights;
  const trailingEdgeWeights = stencilsByOffset
    .slice(halfWindow + 1)
    .map((stencil) => stencil.weights);

  return {
    windowSize,
    halfWindow,
    polyOrder,
    derivativeOrder,
    dx,
    scaleFactor: FACTORIALS[derivativeOrder] / Math.pow(dx, derivativeOrder),
    centerWeights,
    leadingEdgeWeights,
    trailingEdgeWeights,
    stencilsByOffset,
    vandermondeMatrix,
    gramInverseMatrix,
    pseudoInverseMatrix,
  };
}

function validateSignalArray(y: readonly number[], windowSize: number): void {
  if (!Array.isArray(y) || y.length < windowSize) {
    throw new RangeError(
      `Input signal length (${Array.isArray(y) ? y.length : 0}) must be at least windowSize (${windowSize}).`,
    );
  }
  for (let i = 0; i < y.length; i++) {
    if (!Number.isFinite(y[i])) {
      throw new RangeError(`Input signal contains non-finite value at index ${i}: ${String(y[i])}.`);
    }
  }
}

function applyStencilTableToSignal(
  y: readonly number[],
  windowSize: number,
  halfWindow: number,
  centerWeights: readonly number[],
  leadingEdgeWeights: readonly (readonly number[])[],
  trailingEdgeWeights: readonly (readonly number[])[],
): number[] {
  const n = y.length;
  const out = new Array<number>(n);

  // Leading boundary points 0 .. m - 1 evaluated on first window y[0 .. W - 1]
  for (let idx = 0; idx < halfWindow; idx++) {
    const w = leadingEdgeWeights[idx];
    let acc = 0;
    for (let j = 0; j < windowSize; j++) {
      acc += w[j] * y[j];
    }
    out[idx] = cleanZero(acc);
  }

  // Interior points m .. n - 1 - m evaluated with central stencil on y[idx - m .. idx + m]
  for (let idx = halfWindow; idx < n - halfWindow; idx++) {
    const base = idx - halfWindow;
    let acc = 0;
    for (let j = 0; j < windowSize; j++) {
      acc += centerWeights[j] * y[base + j];
    }
    out[idx] = cleanZero(acc);
  }

  // Trailing boundary points n - m .. n - 1 evaluated on last window y[n - W .. n - 1]
  const tailStart = n - windowSize;
  for (let k = 0; k < halfWindow; k++) {
    const w = trailingEdgeWeights[k];
    let acc = 0;
    for (let j = 0; j < windowSize; j++) {
      acc += w[j] * y[tailStart + j];
    }
    out[n - halfWindow + k] = cleanZero(acc);
  }

  return out;
}

/**
 * Applies exact Savitzky-Golay polynomial smoothing (`derivativeOrder = 0`) or `1st..4th`
 * derivative convolution (`derivativeOrder = 1..4`) across a uniformly sampled signal `y`,
 * using exact asymmetric polynomial edge stencils so boundary points incur zero padding distortion.
 */
export function savitzkyGolayFilter(
  y: readonly number[],
  options: SavitzkyGolayFilterOptions,
): SavitzkyGolayFilterResult {
  const table = buildSavitzkyGolayStencilTable(options);
  validateSignalArray(y, table.windowSize);

  const values = applyStencilTableToSignal(
    y,
    table.windowSize,
    table.halfWindow,
    table.centerWeights,
    table.leadingEdgeWeights,
    table.trailingEdgeWeights,
  );

  const centerStencil = table.stencilsByOffset[table.halfWindow];
  const interiorSnrGainDb =
    centerStencil.varianceMultiplier > 0
      ? -10 * Math.log10(centerStencil.varianceMultiplier)
      : Number.POSITIVE_INFINITY;

  let smoothingResidualRms: number | null = null;
  if (table.derivativeOrder === 0) {
    let sumSq = 0;
    for (let i = 0; i < y.length; i++) {
      const diff = y[i] - values[i];
      sumSq += diff * diff;
    }
    smoothingResidualRms = Math.sqrt(sumSq / y.length);
  }

  return {
    values,
    windowSize: table.windowSize,
    halfWindow: table.halfWindow,
    polyOrder: table.polyOrder,
    derivativeOrder: table.derivativeOrder,
    dx: table.dx,
    centerWeights: table.centerWeights,
    leadingEdgeWeights: table.leadingEdgeWeights,
    trailingEdgeWeights: table.trailingEdgeWeights,
    interiorNoiseStdFactor: centerStencil.noiseStdFactor,
    interiorSnrGainDb,
    smoothingResidualRms,
  };
}

/**
 * Computes smoothed spectrum (`d = 0`) and all supported derivatives up to `min(4, polyOrder)`
 * in one shared Vandermonde factorization pass.
 */
export function savitzkyGolaySmoothAndDifferentiate(
  y: readonly number[],
  options: Omit<SavitzkyGolayFilterOptions, "derivativeOrder">,
): SavitzkyGolayMultiDerivativeResult {
  const { windowSize, halfWindow, polyOrder, dx } = validateSavitzkyGolayParams({
    ...options,
    derivativeOrder: 0,
    targetOffset: 0,
  });
  validateSignalArray(y, windowSize);

  const { scaledPseudoInverse } = factorizeCenteredVandermonde(windowSize, polyOrder);
  const maxDeriv = Math.min(MAX_DERIVATIVE_ORDER, polyOrder);

  const seriesByOrder: number[][] = [];
  for (let d = 0; d <= maxDeriv; d++) {
    const derivOrder = d as SavitzkyGolayDerivativeOrder;
    const leading: number[][] = [];
    for (let t = -halfWindow; t < 0; t++) {
      leading.push(
        evaluateWeightsFromFactorization(
          scaledPseudoInverse,
          windowSize,
          polyOrder,
          derivOrder,
          dx,
          t,
        ),
      );
    }
    const center = evaluateWeightsFromFactorization(
      scaledPseudoInverse,
      windowSize,
      polyOrder,
      derivOrder,
      dx,
      0,
    );
    const trailing: number[][] = [];
    for (let t = 1; t <= halfWindow; t++) {
      trailing.push(
        evaluateWeightsFromFactorization(
          scaledPseudoInverse,
          windowSize,
          polyOrder,
          derivOrder,
          dx,
          t,
        ),
      );
    }
    seriesByOrder.push(
      applyStencilTableToSignal(y, windowSize, halfWindow, center, leading, trailing),
    );
  }

  return {
    smoothed: seriesByOrder[0],
    firstDerivative: seriesByOrder[1],
    secondDerivative: seriesByOrder[2],
    thirdDerivative: maxDeriv >= 3 ? seriesByOrder[3] : null,
    fourthDerivative: maxDeriv >= 4 ? seriesByOrder[4] : null,
    windowSize,
    halfWindow,
    polyOrder,
    dx,
  };
}
