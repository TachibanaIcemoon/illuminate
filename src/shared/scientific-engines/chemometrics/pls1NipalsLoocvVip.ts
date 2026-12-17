/**
 * Partial Least Squares (PLS-1 NIPALS) Spectral Regression,
 * Leave-One-Out Cross-Validation (LOOCV Q^2 / RMSECV) & VIP Selector.
 *
 * Implements orthogonal-scores univariate PLS-1 via Wold / Martens-Naes NIPALS,
 * fold-isolated Leave-One-Out Cross-Validation (zero preprocessing leakage) selecting
 * optimal latent rank `A_opt` minimizing `RMSECV` (maximizing `Q^2`), closed-form
 * back-transformed physical regression coefficients `(b0, b)`, and Chong-Jun / Wold
 * Variable Importance in Projection (`VIP >= 1.0`).
 */

export type Pls1PreprocessingMode = "mean-center" | "autoscale" | "pareto";

export interface Pls1FitOptions {
  /**
   * Maximum number of latent components `A` (`1..A`) to evaluate.
   * Clamped to `min(maxComponents, n - 1, p)`.
   * Defaults to `max(1, min(n - 2, p, 15))`.
   */
  maxComponents?: number;
  /**
   * Predictor preprocessing mode applied to `X` and independently inside each LOOCV fold:
   * - `"mean-center"` (default): column mean-centering with unit scale (`1`), standard for spectra.
   * - `"autoscale"`: column mean-centering + unit-variance scaling (`1 / s_j`), standard for heterogeneous descriptors.
   * - `"pareto"`: column mean-centering + Pareto scaling (`1 / sqrt(s_j)`).
   */
  preprocessing?: Pls1PreprocessingMode;
  /**
   * Variable Importance in Projection cutoff for feature selection.
   * Defaults to `1.0` (classic Wold / Chong-Jun greater-than-one rule).
   */
  vipThreshold?: number;
  /**
   * Optional predictor / wavelength names of length `p`.
   * Defaults to `["X1", "X2", ..., "Xp"]`.
   */
  variableNames?: readonly string[];
  /**
   * Optional explicit component count (`1..maxComponentsEvaluated`) for active model extraction,
   * while still computing and reporting LOOCV `optimalComponents` (`A_opt`).
   */
  selectedComponents?: number;
}

export interface Pls1ComponentMetrics {
  /** Number of latent components `a` (`1..A`). */
  components: number;
  /** Leave-One-Out Prediction Residual Error Sum of Squares `PRESS(a)`. */
  press: number;
  /** Leave-One-Out Root Mean Squared Error of Cross-Validation `sqrt(PRESS(a) / n)`. */
  rmsecv: number;
  /** Cross-validated predictive `Q^2(a) = 1 - PRESS(a) / SST_Y`. */
  q2: number;
  /** Root Mean Squared Error of Calibration `sqrt(SSE_Y(a) / n)`. */
  rmsec: number;
  /** Cumulative fraction of response `y` variance explained `R^2_Y(a)`. */
  r2Y: number;
  /** Cumulative fraction of preprocessed `X` variance explained `R^2_X(a)`. */
  r2X: number;
  /** Fraction of preprocessed `X` variance explained specifically by component `a`. */
  xVarianceExplained: number;
  /** Fraction of centered `y` variance explained specifically by component `a`. */
  yVarianceExplained: number;
  /** Intercept `b0` in original physical units at `a` components. */
  intercept: number;
  /** Regression coefficient vector `b` (length `p`) in original physical units at `a` components. */
  regressionVector: number[];
  /** Regression coefficient vector `b_scaled` (length `p`) in preprocessed space at `a` components. */
  scaledRegressionVector: number[];
  /** Variable Importance in Projection vector `VIP(a)` (length `p`) at `a` components. */
  vipScores: number[];
  /** Out-of-fold LOOCV predictions `y_hat_cv` (length `n`) at `a` components. */
  loocvPredictions: number[];
}

export interface Pls1VipVariableSummary {
  /** 0-based predictor / wavelength column index. */
  index: number;
  /** Predictor / wavelength label. */
  name: string;
  /** Variable Importance in Projection score at `activeComponents`. */
  vip: number;
  /** True when `vip >= vipThreshold`. */
  selected: boolean;
  /** Regression coefficient `b_j` in original physical units. */
  coefficient: number;
  /** Regression coefficient in preprocessed `(X - mean) / scale` units. */
  scaledCoefficient: number;
}

export interface Pls1NipalsLoocvResult {
  /** Number of calibration samples `n`. */
  nSamples: number;
  /** Number of spectral channels / descriptors `p`. */
  nVariables: number;
  /** Predictor preprocessing mode used. */
  preprocessing: Pls1PreprocessingMode;
  /** Maximum latent components `A` evaluated (`1..A`). */
  maxComponentsEvaluated: number;
  /** Optimal latent components `A_opt` minimizing LOOCV `RMSECV` (and maximizing `Q^2`). */
  optimalComponents: number;
  /** Active latent components used for top-level coefficients, VIP, and predictions (`A_opt` unless overridden). */
  activeComponents: number;
  /** Calibration `R^2_Y` at `activeComponents`. */
  r2Y: number;
  /** Preprocessed predictor `R^2_X` at `activeComponents`. */
  r2X: number;
  /** Leave-One-Out Cross-Validation `Q^2` at `activeComponents`. */
  q2: number;
  /** Root Mean Squared Error of Calibration at `activeComponents`. */
  rmsec: number;
  /** Root Mean Squared Error of Cross-Validation at `activeComponents`. */
  rmsecv: number;
  /** Leave-One-Out `PRESS` at `activeComponents`. */
  press: number;
  /** Intercept `b0` in original physical units (`y_hat = b0 + x^T b`). */
  intercept: number;
  /** Regression coefficient vector `b` (length `p`) in original physical units (`y_hat = b0 + x^T b`). */
  regressionVector: number[];
  /** Regression coefficient vector `b_scaled` (length `p`) in preprocessed space. */
  scaledRegressionVector: number[];
  /** Variable Importance in Projection (`VIP`) scores (length `p`) at `activeComponents`. */
  vipScores: number[];
  /** VIP selection cutoff (default `1.0`). */
  vipThreshold: number;
  /** Ascending 0-based column indices with `VIP >= vipThreshold`. */
  selectedVariableIndices: number[];
  /** Predictor names corresponding to `selectedVariableIndices`. */
  selectedVariableNames: string[];
  /** All `p` variables ranked by descending `VIP` (ties broken by ascending `index`). */
  vipRanking: Pls1VipVariableSummary[];
  /** Calibration fitted response values `y_hat` (length `n`) at `activeComponents`. */
  fittedValues: number[];
  /** Calibration residuals `y - y_hat` (length `n`) at `activeComponents`. */
  residuals: number[];
  /** Out-of-fold LOOCV predictions (length `n`) at `activeComponents`. */
  loocvPredictions: number[];
  /** Out-of-fold LOOCV residuals `y - y_hat_cv` (length `n`) at `activeComponents`. */
  loocvResiduals: number[];
  /** Orthogonal latent score matrix `T` (`n x activeComponents`). */
  scores: number[][];
  /** Unit-norm NIPALS weight matrix `W` (`p x activeComponents`). */
  weights: number[][];
  /** Direct projection weight matrix `R = W (P^T W)^(-1)` (`p x activeComponents`, `T = X_0 R`). */
  effectiveWeights: number[][];
  /** X-loading matrix `P` (`p x activeComponents`, `X_0 ≈ T P^T`). */
  xLoadings: number[][];
  /** Y-loading vector `q` (length `activeComponents`, `y_0 ≈ T q`). */
  yLoadings: number[];
  /** Full-calibration predictor column means (length `p`). */
  xMean: number[];
  /** Full-calibration predictor column scale factors (length `p`). */
  xScale: number[];
  /** Full-calibration response mean. */
  yMean: number;
  /** Per-component metrics across `1..maxComponentsEvaluated`. */
  componentHistory: Pls1ComponentMetrics[];
}

interface PreprocessedData {
  X0: Float64Array; // row-major n * p
  y0: Float64Array; // length n
  xMean: Float64Array;
  xScale: Float64Array;
  xConstant: Uint8Array; // 1 if column has zero variance up to IEEE-754 rounding noise
  yMean: number;
  sstX: number;
  sstY: number;
}

interface NipalsCoreFit {
  scores: number[][]; // n x maxA
  weights: number[][]; // p x maxA
  effectiveWeights: number[][]; // p x maxA
  xLoadings: number[][]; // p x maxA
  yLoadings: number[]; // maxA
  ssxPerComp: Float64Array; // maxA
  ssyPerComp: Float64Array; // maxA
  scaledCoeffsPerComp: Float64Array[]; // maxA arrays of length p
  rawCoeffsPerComp: Float64Array[]; // maxA arrays of length p
  interceptPerComp: Float64Array; // maxA
}

function preprocessDataset(
  X: readonly (readonly number[])[],
  y: readonly number[],
  mode: Pls1PreprocessingMode,
  excludeRow: number = -1
): PreprocessedData {
  const totalRows = X.length;
  const n = excludeRow >= 0 ? totalRows - 1 : totalRows;
  const p = X[0].length;

  const xMean = new Float64Array(p);
  const xMaxAbs = new Float64Array(p);
  let ySum = 0;

  for (let i = 0; i < totalRows; i++) {
    if (i === excludeRow) continue;
    const row = X[i];
    ySum += y[i];
    for (let j = 0; j < p; j++) {
      const val = row[j];
      xMean[j] += val;
      const absVal = Math.abs(val);
      if (absVal > xMaxAbs[j]) {
        xMaxAbs[j] = absVal;
      }
    }
  }

  for (let j = 0; j < p; j++) {
    xMean[j] /= n;
  }
  const yMean = ySum / n;

  const xVarSum = new Float64Array(p);
  for (let i = 0; i < totalRows; i++) {
    if (i === excludeRow) continue;
    const row = X[i];
    for (let j = 0; j < p; j++) {
      const diff = row[j] - xMean[j];
      xVarSum[j] += diff * diff;
    }
  }

  const xScale = new Float64Array(p);
  const xConstant = new Uint8Array(p);
  const denom = Math.max(1, n - 1);

  for (let j = 0; j < p; j++) {
    const std = Math.sqrt(xVarSum[j] / denom);
    const tol = 64 * Number.EPSILON * xMaxAbs[j];
    if (std === 0 || std <= tol) {
      xConstant[j] = 1;
      xScale[j] = 1;
    } else if (mode === "autoscale") {
      xScale[j] = std;
    } else if (mode === "pareto") {
      xScale[j] = Math.sqrt(std);
    } else {
      xScale[j] = 1;
    }
  }

  const X0 = new Float64Array(n * p);
  const y0 = new Float64Array(n);
  let sstX = 0;
  let sstY = 0;

  let outRow = 0;
  for (let i = 0; i < totalRows; i++) {
    if (i === excludeRow) continue;
    const row = X[i];
    const rowOffset = outRow * p;
    for (let j = 0; j < p; j++) {
      if (xConstant[j] === 1) {
        X0[rowOffset + j] = 0;
      } else {
        const z = (row[j] - xMean[j]) / xScale[j];
        X0[rowOffset + j] = z;
        sstX += z * z;
      }
    }
    const dy = y[i] - yMean;
    y0[outRow] = dy;
    sstY += dy * dy;
    outRow++;
  }

  return {
    X0,
    y0,
    xMean,
    xScale,
    xConstant,
    yMean,
    sstX,
    sstY
  };
}

function fitPls1Core(
  prep: PreprocessedData,
  n: number,
  p: number,
  maxA: number,
  retainLatentMatrices: boolean
): NipalsCoreFit {
  const E = new Float64Array(prep.X0);
  const f = new Float64Array(prep.y0);

  const x0Norm = Math.sqrt(prep.sstX);
  const y0Norm = Math.sqrt(prep.sstY);
  const weightZeroTol = 1e-13 * x0Norm * y0Norm;
  const scoreNormSqZeroTol = 1e-26 * prep.sstX;

  const scores: number[][] = retainLatentMatrices
    ? Array.from({ length: n }, () => new Array<number>(maxA).fill(0))
    : [];
  const weights: number[][] = retainLatentMatrices
    ? Array.from({ length: p }, () => new Array<number>(maxA).fill(0))
    : [];
  const effectiveWeights: number[][] = retainLatentMatrices
    ? Array.from({ length: p }, () => new Array<number>(maxA).fill(0))
    : [];
  const xLoadings: number[][] = retainLatentMatrices
    ? Array.from({ length: p }, () => new Array<number>(maxA).fill(0))
    : [];
  const yLoadings = new Array<number>(maxA).fill(0);

  const pCols: Float64Array[] = new Array<Float64Array>(maxA);
  const rCols: Float64Array[] = new Array<Float64Array>(maxA);
  const ssxPerComp = new Float64Array(maxA);
  const ssyPerComp = new Float64Array(maxA);

  const scaledCoeffsPerComp: Float64Array[] = new Array<Float64Array>(maxA);
  const rawCoeffsPerComp: Float64Array[] = new Array<Float64Array>(maxA);
  const interceptPerComp = new Float64Array(maxA);

  const runningScaledB = new Float64Array(p);
  const wVec = new Float64Array(p);
  const tVec = new Float64Array(n);

  let saturated = prep.sstX <= 0 || prep.sstY <= 0;

  for (let a = 0; a < maxA; a++) {
    const pVec = new Float64Array(p);
    const rVec = new Float64Array(p);
    let qScalar = 0;

    if (!saturated) {
      // 1. Weight vector w_a = E^T f / ||E^T f||_2
      wVec.fill(0);
      for (let i = 0; i < n; i++) {
        const fi = f[i];
        if (fi === 0) continue;
        const rowOffset = i * p;
        for (let j = 0; j < p; j++) {
          wVec[j] += E[rowOffset + j] * fi;
        }
      }

      let wNormSq = 0;
      for (let j = 0; j < p; j++) {
        wNormSq += wVec[j] * wVec[j];
      }
      const wNorm = Math.sqrt(wNormSq);

      if (wNorm <= weightZeroTol) {
        saturated = true;
      } else {
        const invWNorm = 1 / wNorm;
        for (let j = 0; j < p; j++) {
          wVec[j] *= invWNorm;
        }

        // 2. Orthogonal score vector t_a = E w_a
        let tNormSq = 0;
        for (let i = 0; i < n; i++) {
          const rowOffset = i * p;
          let ti = 0;
          for (let j = 0; j < p; j++) {
            ti += E[rowOffset + j] * wVec[j];
          }
          tVec[i] = ti;
          tNormSq += ti * ti;
        }

        if (tNormSq <= scoreNormSqZeroTol) {
          saturated = true;
        } else {
          const invTNormSq = 1 / tNormSq;

          // 3. X-loading vector p_a = E^T t_a / (t_a^T t_a) and y-loading scalar q_a = f^T t_a / (t_a^T t_a)
          let ftDot = 0;
          for (let i = 0; i < n; i++) {
            const ti = tVec[i];
            ftDot += f[i] * ti;
            const rowOffset = i * p;
            for (let j = 0; j < p; j++) {
              pVec[j] += E[rowOffset + j] * ti;
            }
          }

          let pNormSq = 0;
          for (let j = 0; j < p; j++) {
            pVec[j] *= invTNormSq;
            pNormSq += pVec[j] * pVec[j];
          }
          qScalar = ftDot * invTNormSq;

          // 4. Deflate E <- E - t_a p_a^T and f <- f - t_a q_a
          for (let i = 0; i < n; i++) {
            const ti = tVec[i];
            f[i] -= ti * qScalar;
            const rowOffset = i * p;
            for (let j = 0; j < p; j++) {
              E[rowOffset + j] -= ti * pVec[j];
            }
          }

          // 5. Effective direct projection weight r_a = w_a - sum_{k < a} (p_k^T w_a) r_k
          for (let j = 0; j < p; j++) {
            rVec[j] = wVec[j];
          }
          for (let k = 0; k < a; k++) {
            const pk = pCols[k];
            const rk = rCols[k];
            let pkDotWa = 0;
            for (let j = 0; j < p; j++) {
              pkDotWa += pk[j] * wVec[j];
            }
            if (pkDotWa !== 0) {
              for (let j = 0; j < p; j++) {
                rVec[j] -= pkDotWa * rk[j];
              }
            }
          }

          // 6. Progressive update of scaled regression vector b_scaled^(a) = b_scaled^(a-1) + q_a r_a
          for (let j = 0; j < p; j++) {
            runningScaledB[j] += qScalar * rVec[j];
          }

          ssxPerComp[a] = tNormSq * pNormSq;
          ssyPerComp[a] = qScalar * qScalar * tNormSq;

          if (retainLatentMatrices) {
            for (let i = 0; i < n; i++) {
              scores[i][a] = tVec[i];
            }
            for (let j = 0; j < p; j++) {
              weights[j][a] = wVec[j];
              effectiveWeights[j][a] = rVec[j];
              xLoadings[j][a] = pVec[j];
            }
            yLoadings[a] = qScalar;
          }
        }
      }
    }

    pCols[a] = pVec;
    rCols[a] = rVec;

    const scaledCopy = new Float64Array(runningScaledB);
    const rawCopy = new Float64Array(p);
    let meanDotRaw = 0;
    for (let j = 0; j < p; j++) {
      if (prep.xConstant[j] === 1) {
        scaledCopy[j] = 0;
        rawCopy[j] = 0;
      } else {
        const rawBj = scaledCopy[j] / prep.xScale[j];
        rawCopy[j] = rawBj;
        meanDotRaw += prep.xMean[j] * rawBj;
      }
    }

    scaledCoeffsPerComp[a] = scaledCopy;
    rawCoeffsPerComp[a] = rawCopy;
    interceptPerComp[a] = prep.yMean - meanDotRaw;
  }

  return {
    scores,
    weights,
    effectiveWeights,
    xLoadings,
    yLoadings,
    ssxPerComp,
    ssyPerComp,
    scaledCoeffsPerComp,
    rawCoeffsPerComp,
    interceptPerComp
  };
}

/**
 * Computes Variable Importance in Projection (`VIP`) scores for `1..numComponents` latent variables:
 * `VIP_j = sqrt(p * sum_{a=1}^A (SSY_a * (w_{aj} / ||w_a||)^2) / sum_{a=1}^A SSY_a)`
 * where `SSY_a = q_a^2 * (t_a^T t_a)`.
 */
export function computePls1VipScores(
  weights: readonly (readonly number[])[],
  scores: readonly (readonly number[])[],
  yLoadings: readonly number[],
  numComponents?: number
): number[] {
  const p = weights.length;
  if (p === 0) {
    throw new RangeError("weights must contain at least one predictor row (p >= 1).");
  }
  const availableA = yLoadings.length;
  const A = numComponents ?? availableA;
  if (!Number.isInteger(A) || A < 1 || A > availableA) {
    throw new RangeError(
      `numComponents (${String(A)}) must be an integer between 1 and ${String(availableA)}.`
    );
  }
  const n = scores.length;

  const weightedSqSum = new Float64Array(p);
  let totalSsy = 0;

  for (let a = 0; a < A; a++) {
    let tNormSq = 0;
    for (let i = 0; i < n; i++) {
      const ti = scores[i][a];
      tNormSq += ti * ti;
    }
    const qa = yLoadings[a];
    const ssyA = qa * qa * tNormSq;

    let wNormSq = 0;
    for (let j = 0; j < p; j++) {
      const wja = weights[j][a];
      wNormSq += wja * wja;
    }

    if (ssyA > 0 && wNormSq > 0) {
      totalSsy += ssyA;
      const factor = ssyA / wNormSq;
      for (let j = 0; j < p; j++) {
        const wja = weights[j][a];
        weightedSqSum[j] += factor * wja * wja;
      }
    }
  }

  if (totalSsy <= 0) {
    return new Array<number>(p).fill(0);
  }

  const vip = new Array<number>(p);
  const scale = p / totalSsy;
  for (let j = 0; j < p; j++) {
    vip[j] = Math.sqrt(scale * weightedSqSum[j]);
  }
  return vip;
}

/**
 * Fits a PLS-1 NIPALS spectral/descriptor regression model over `1..A` latent components,
 * runs fold-isolated Leave-One-Out Cross-Validation (LOOCV) to select optimal `A_opt`
 * minimizing `RMSECV`, and computes `R^2_Y`, `Q^2`, physical regression vector `b`,
 * and Variable Importance in Projection (`VIP >= 1.0`).
 */
export function fitPls1NipalsLoocv(
  X: readonly (readonly number[])[],
  y: readonly number[],
  options: Pls1FitOptions = {}
): Pls1NipalsLoocvResult {
  const n = X.length;
  if (n < 3) {
    throw new RangeError(
      `PLS-1 with Leave-One-Out Cross-Validation requires at least n >= 3 samples (received n = ${String(n)}).`
    );
  }
  if (y.length !== n) {
    throw new RangeError(
      `Dimension mismatch: X has ${String(n)} sample rows, but y has length ${String(y.length)}.`
    );
  }

  const p = X[0].length;
  if (p < 1) {
    throw new RangeError("Predictor matrix X must have at least p >= 1 variable columns.");
  }

  for (let i = 0; i < n; i++) {
    const row = X[i];
    if (row.length !== p) {
      throw new RangeError(
        `Ragged predictor matrix X: row 0 has ${String(p)} columns, but row ${String(i)} has ${String(row.length)} columns.`
      );
    }
    if (!Number.isFinite(y[i])) {
      throw new RangeError(`Response vector y contains a non-finite value at index ${String(i)}.`);
    }
    for (let j = 0; j < p; j++) {
      if (!Number.isFinite(row[j])) {
        throw new RangeError(
          `Predictor matrix X contains a non-finite value at row ${String(i)}, column ${String(j)}.`
        );
      }
    }
  }

  const preprocessing: Pls1PreprocessingMode = options.preprocessing ?? "mean-center";
  if (
    preprocessing !== "mean-center" &&
    preprocessing !== "autoscale" &&
    preprocessing !== "pareto"
  ) {
    throw new RangeError(`Unsupported preprocessing mode: ${String(preprocessing)}.`);
  }

  const vipThreshold = options.vipThreshold ?? 1.0;
  if (!Number.isFinite(vipThreshold) || vipThreshold < 0) {
    throw new RangeError(
      `vipThreshold must be a finite non-negative number (received ${String(vipThreshold)}).`
    );
  }

  const variableNames: string[] =
    options.variableNames !== undefined
      ? [...options.variableNames]
      : Array.from({ length: p }, (_, j) => `X${String(j + 1)}`);
  if (variableNames.length !== p) {
    throw new RangeError(
      `variableNames length (${String(variableNames.length)}) must match X column count p (${String(p)}).`
    );
  }

  const upperBoundA = Math.min(n - 1, p);
  let maxA: number;
  if (options.maxComponents !== undefined) {
    if (!Number.isInteger(options.maxComponents) || options.maxComponents < 1) {
      throw new RangeError(
        `maxComponents must be a positive integer >= 1 (received ${String(options.maxComponents)}).`
      );
    }
    maxA = Math.min(options.maxComponents, upperBoundA);
  } else {
    maxA = Math.max(1, Math.min(n - 2, p, 15));
  }

  if (options.selectedComponents !== undefined) {
    if (
      !Number.isInteger(options.selectedComponents) ||
      options.selectedComponents < 1 ||
      options.selectedComponents > maxA
    ) {
      throw new RangeError(
        `selectedComponents (${String(options.selectedComponents)}) must be an integer in 1..${String(maxA)}.`
      );
    }
  }

  // 1. Full-dataset preprocessing and NIPALS fit across 1..maxA
  const fullPrep = preprocessDataset(X, y, preprocessing, -1);
  if (fullPrep.sstY <= 0) {
    throw new RangeError(
      "Response vector y has zero variance (constant response); PLS-1 regression is undefined."
    );
  }
  if (fullPrep.sstX <= 0) {
    throw new RangeError(
      "Predictor matrix X has zero variance across all columns; PLS-1 regression is undefined."
    );
  }

  const fullFit = fitPls1Core(fullPrep, n, p, maxA, true);

  // 2. Fold-isolated Leave-One-Out Cross-Validation (LOOCV) across all n folds and 1..maxA
  const loocvPredMatrix: number[][] = Array.from({ length: maxA }, () => new Array<number>(n));

  for (let holdout = 0; holdout < n; holdout++) {
    const foldPrep = preprocessDataset(X, y, preprocessing, holdout);
    const foldFit = fitPls1Core(foldPrep, n - 1, p, maxA, false);
    const xHoldout = X[holdout];

    for (let a = 0; a < maxA; a++) {
      const bRaw = foldFit.rawCoeffsPerComp[a];
      let yHatCv = foldFit.interceptPerComp[a];
      for (let j = 0; j < p; j++) {
        yHatCv += xHoldout[j] * bRaw[j];
      }
      loocvPredMatrix[a][holdout] = yHatCv;
    }
  }

  // 3. Assemble per-component metrics and select optimal A_opt minimizing RMSECV (parsimony tie-break)
  const componentHistory: Pls1ComponentMetrics[] = new Array<Pls1ComponentMetrics>(maxA);
  const yScale = Math.sqrt(fullPrep.sstY / n);
  const parsimonyTol = 1e-12 * Math.max(1, yScale);

  let cumSsx = 0;
  let cumSsy = 0;
  let bestA = 1;
  let bestRmsecv = Number.POSITIVE_INFINITY;

  for (let a = 0; a < maxA; a++) {
    const compNum = a + 1;
    const ssxA = fullFit.ssxPerComp[a];
    const ssyA = fullFit.ssyPerComp[a];
    cumSsx += ssxA;
    cumSsy += ssyA;

    const intercept = fullFit.interceptPerComp[a];
    const bRaw = Array.from(fullFit.rawCoeffsPerComp[a]);
    const bScaled = Array.from(fullFit.scaledCoeffsPerComp[a]);

    let sseCal = 0;
    let press = 0;
    const cvPreds = loocvPredMatrix[a];

    for (let i = 0; i < n; i++) {
      const row = X[i];
      let yHatCal = intercept;
      for (let j = 0; j < p; j++) {
        yHatCal += row[j] * bRaw[j];
      }
      const calErr = y[i] - yHatCal;
      sseCal += calErr * calErr;

      const cvErr = y[i] - cvPreds[i];
      press += cvErr * cvErr;
    }

    const rmsec = Math.sqrt(sseCal / n);
    const rmsecv = Math.sqrt(press / n);
    const r2Y = Math.min(1, Math.max(0, 1 - sseCal / fullPrep.sstY));
    const r2X = Math.min(1, Math.max(0, cumSsx / fullPrep.sstX));
    const q2 = Math.min(1, 1 - press / fullPrep.sstY);

    const vipScores = computePls1VipScores(
      fullFit.weights,
      fullFit.scores,
      fullFit.yLoadings,
      compNum
    );

    if (rmsecv < bestRmsecv - parsimonyTol) {
      bestRmsecv = rmsecv;
      bestA = compNum;
    }

    componentHistory[a] = {
      components: compNum,
      press,
      rmsecv,
      q2,
      rmsec,
      r2Y,
      r2X,
      xVarianceExplained: Math.min(1, Math.max(0, ssxA / fullPrep.sstX)),
      yVarianceExplained: Math.min(1, Math.max(0, ssyA / fullPrep.sstY)),
      intercept,
      regressionVector: bRaw,
      scaledRegressionVector: bScaled,
      vipScores,
      loocvPredictions: [...cvPreds]
    };
  }

  const optimalComponents = bestA;
  const activeComponents = options.selectedComponents ?? optimalComponents;
  const activeMetrics = componentHistory[activeComponents - 1];

  // 4. Calibration predictions, residuals, and VIP selection at activeComponents
  const fittedValues = new Array<number>(n);
  const residuals = new Array<number>(n);
  const loocvPredictions = [...activeMetrics.loocvPredictions];
  const loocvResiduals = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const row = X[i];
    let yHat = activeMetrics.intercept;
    for (let j = 0; j < p; j++) {
      yHat += row[j] * activeMetrics.regressionVector[j];
    }
    fittedValues[i] = yHat;
    residuals[i] = y[i] - yHat;
    loocvResiduals[i] = y[i] - loocvPredictions[i];
  }

  const selectedVariableIndices: number[] = [];
  const selectedVariableNames: string[] = [];
  const vipRanking: Pls1VipVariableSummary[] = new Array<Pls1VipVariableSummary>(p);

  for (let j = 0; j < p; j++) {
    const vip = activeMetrics.vipScores[j];
    const selected = vip >= vipThreshold;
    if (selected) {
      selectedVariableIndices.push(j);
      selectedVariableNames.push(variableNames[j]);
    }
    vipRanking[j] = {
      index: j,
      name: variableNames[j],
      vip,
      selected,
      coefficient: activeMetrics.regressionVector[j],
      scaledCoefficient: activeMetrics.scaledRegressionVector[j]
    };
  }

  vipRanking.sort((u, v) => (v.vip !== u.vip ? v.vip - u.vip : u.index - v.index));

  // Slice latent matrices to activeComponents
  const scores = fullFit.scores.map((row) => row.slice(0, activeComponents));
  const weights = fullFit.weights.map((row) => row.slice(0, activeComponents));
  const effectiveWeights = fullFit.effectiveWeights.map((row) => row.slice(0, activeComponents));
  const xLoadings = fullFit.xLoadings.map((row) => row.slice(0, activeComponents));
  const yLoadings = fullFit.yLoadings.slice(0, activeComponents);

  return {
    nSamples: n,
    nVariables: p,
    preprocessing,
    maxComponentsEvaluated: maxA,
    optimalComponents,
    activeComponents,
    r2Y: activeMetrics.r2Y,
    r2X: activeMetrics.r2X,
    q2: activeMetrics.q2,
    rmsec: activeMetrics.rmsec,
    rmsecv: activeMetrics.rmsecv,
    press: activeMetrics.press,
    intercept: activeMetrics.intercept,
    regressionVector: [...activeMetrics.regressionVector],
    scaledRegressionVector: [...activeMetrics.scaledRegressionVector],
    vipScores: [...activeMetrics.vipScores],
    vipThreshold,
    selectedVariableIndices,
    selectedVariableNames,
    vipRanking,
    fittedValues,
    residuals,
    loocvPredictions,
    loocvResiduals,
    scores,
    weights,
    effectiveWeights,
    xLoadings,
    yLoadings,
    xMean: Array.from(fullPrep.xMean),
    xScale: Array.from(fullPrep.xScale),
    yMean: fullPrep.yMean,
    componentHistory
  };
}

export interface Pls1PredictableModel {
  intercept: number;
  regressionVector: readonly number[];
  componentHistory?: readonly Pick<
    Pls1ComponentMetrics,
    "components" | "intercept" | "regressionVector"
  >[];
}

/**
 * Predicts univariate responses `y_hat = b0 + X_new b` for one or more raw samples `XNew` (`m x p`),
 * optionally at a specific evaluated latent component count `components`.
 */
export function predictPls1(
  model: Pls1PredictableModel,
  XNew: readonly (readonly number[])[],
  components?: number
): number[] {
  let intercept = model.intercept;
  let b = model.regressionVector;

  if (components !== undefined) {
    if (!model.componentHistory || model.componentHistory.length === 0) {
      throw new RangeError(
        "componentHistory is required on model when requesting prediction at a specific component count."
      );
    }
    if (!Number.isInteger(components) || components < 1 || components > model.componentHistory.length) {
      throw new RangeError(
        `components (${String(components)}) must be an integer between 1 and ${String(model.componentHistory.length)}.`
      );
    }
    const entry = model.componentHistory[components - 1];
    intercept = entry.intercept;
    b = entry.regressionVector;
  }

  const p = b.length;
  const predictions = new Array<number>(XNew.length);

  for (let i = 0; i < XNew.length; i++) {
    const row = XNew[i];
    if (row.length !== p) {
      throw new RangeError(
        `Sample ${String(i)} in XNew has ${String(row.length)} variables, expected p = ${String(p)}.`
      );
    }
    let yHat = intercept;
    for (let j = 0; j < p; j++) {
      const xij = row[j];
      if (!Number.isFinite(xij)) {
        throw new RangeError(
          `XNew contains a non-finite value at row ${String(i)}, column ${String(j)}.`
        );
      }
      yHat += xij * b[j];
    }
    predictions[i] = yHat;
  }

  return predictions;
}

/**
 * Filters a spectral / descriptor matrix `X` (`n x p`) down to important variables
 * satisfying `VIP >= threshold` (default `1.0`).
 */
export function selectVipFeatures<T = number>(
  X: readonly (readonly T[])[],
  vipScores: readonly number[],
  threshold: number = 1.0
): { selectedIndices: number[]; reducedX: T[][] } {
  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new RangeError(
      `VIP threshold must be a finite non-negative number (received ${String(threshold)}).`
    );
  }
  const p = vipScores.length;
  const selectedIndices: number[] = [];
  for (let j = 0; j < p; j++) {
    if (!Number.isFinite(vipScores[j])) {
      throw new RangeError(`vipScores contains a non-finite value at index ${String(j)}.`);
    }
    if (vipScores[j] >= threshold) {
      selectedIndices.push(j);
    }
  }

  const reducedX = X.map((row, rowIdx) => {
    if (row.length !== p) {
      throw new RangeError(
        `Row ${String(rowIdx)} has length ${String(row.length)}, expected p = ${String(p)}.`
      );
    }
    return selectedIndices.map((j) => row[j]);
  });

  return { selectedIndices, reducedX };
}
