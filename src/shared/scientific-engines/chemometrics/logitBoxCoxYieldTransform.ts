/**
 * Bounded [0, 100]% Yield / Selectivity Empirical Logit & Box-Cox
 * Variance-Stabilizing Transform Engine.
 *
 * Implements:
 * 1. Smithson-Verkuilen (2006) boundary-safe empirical logit transformation
 *    p* = (p * (n - 1) + 0.5) / n, z = ln(p* / (1 - p*)) for bounded [0, 100]%
 *    yields and selectivities (gracefully handling exact 0% and 100% boundaries).
 * 2. Box-Cox (1964) power transformation family across lambda in [-2, 2] with
 *    exact profile log-likelihood optimization (grid + Brent refinement),
 *    Wilks chi-square likelihood-ratio confidence intervals, and automatic
 *    boundary-safe positivity shifting when 0% yields occur.
 * 3. Second-order Taylor expansion & Duan (1983) nonparametric residual smearing
 *    unbiased back-transformations to correct Jensen's inequality retransformation bias.
 */

export type YieldScale = "percent" | "proportion" | "custom";

export type VarianceEstimatorKind = "unbiased" | "mle";

export interface YieldBoundsOptions {
  /** Scale preset: "percent" -> [0, 100], "proportion" -> [0, 1], "custom" -> [lowerBound, upperBound]. */
  readonly scale?: YieldScale;
  /** Custom lower bound when scale is "custom" (defaults to 0). */
  readonly lowerBound?: number;
  /** Custom upper bound when scale is "custom" (defaults to 100 for percent, 1 for proportion). */
  readonly upperBound?: number;
}

export interface SmithsonVerkuilenLogitOptions extends YieldBoundsOptions {
  /**
   * Sample size n >= 2 used in the Smithson-Verkuilen squeeze (p*(n-1) + 0.5)/n.
   * Defaults to values.length.
   */
  readonly effectiveSampleSize?: number;
  /**
   * Whether inverse mapping unsqueezes (n * logistic(z) - 0.5) / (n - 1) back to
   * the exact [0, 1] proportion scale so round-trips are exact even at 0% and 100%.
   * Defaults to true.
   */
  readonly unsqueezeOnInverse?: boolean;
  /** Clamp back-transformed values to [lowerBound, upperBound]. Defaults to true. */
  readonly clampToBounds?: boolean;
  /** Optional predictor design matrix X (n x k) for regression variance stabilization. */
  readonly designMatrix?: readonly (readonly number[])[];
  /** Automatically prepend a column of 1s when designMatrix is provided. Defaults to true. */
  readonly addIntercept?: boolean;
  /** Variance plug-in used in second-order Taylor smearing ("unbiased" = RSS/df, "mle" = RSS/n). */
  readonly varianceEstimator?: VarianceEstimatorKind;
}

export interface BoxCoxYieldOptions extends YieldBoundsOptions {
  /** Search interval for optimal power parameter lambda. Defaults to [-2, 2]. */
  readonly lambdaRange?: readonly [number, number];
  /** Number of uniform sub-intervals for initial global profile scan. Defaults to 160. */
  readonly gridSteps?: number;
  /** Likelihood-ratio confidence level in (0, 1). Defaults to 0.95. */
  readonly confidenceLevel?: number;
  /**
   * Explicit additive shift c so w_i = y_i + c > 0.
   * If omitted: 0 when min(y) > 0, or (upperBound - lowerBound) / (2 * n) - min(y) when min(y) <= 0.
   */
  readonly shift?: number;
  /** Optional fixed lambda override (skips MLE search while still computing profile curve & CI). */
  readonly fixedLambda?: number;
  /** Clamp back-transformed values to [lowerBound, upperBound]. Defaults to true. */
  readonly clampToBounds?: boolean;
  /** Optional predictor design matrix X (n x k) for regression residual profile log-likelihood. */
  readonly designMatrix?: readonly (readonly number[])[];
  /** Automatically prepend a column of 1s when designMatrix is provided. Defaults to true. */
  readonly addIntercept?: boolean;
  /** Variance plug-in used in second-order Taylor smearing ("unbiased" = RSS/df, "mle" = RSS/n). */
  readonly varianceEstimator?: VarianceEstimatorKind;
}

export interface BackTransformEstimate {
  /** Naive plug-in inverse g^-1(mu_z) (estimates conditional median under symmetric errors). */
  readonly naiveMedian: number;
  /** Second-order Taylor expansion unbiased mean estimate g^-1(mu_z) + 0.5 * (g^-1)''(mu_z) * sigma_z^2. */
  readonly taylorSecondOrderUnbiased: number;
  /** Raw additive curvature correction term 0.5 * (g^-1)''(mu_z) * sigma_z^2 prior to boundary clamping. */
  readonly taylorCorrectionTerm: number;
  /** Duan (1983) nonparametric smearing estimate (1/n) * sum_i g^-1(mu_z + e_i), or null if no residuals supplied. */
  readonly duanSmearingUnbiased: number | null;
  /** Whether boundary or domain clamping was triggered during back-transformation. */
  readonly wasClamped: boolean;
}

export interface MomentSummary {
  readonly mean: number;
  readonly stdDev: number;
  readonly skewness: number;
  readonly excessKurtosis: number;
  readonly jarqueBeraStatistic: number;
}

export interface DistributionMomentAudit {
  readonly raw: MomentSummary;
  readonly transformed: MomentSummary;
}

export interface SmithsonVerkuilenLogitResult {
  readonly n: number;
  readonly effectiveSampleSize: number;
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly squeezedProportions: readonly number[];
  readonly transformedValues: readonly number[];
  readonly fittedTransformed: readonly number[];
  readonly residualsTransformed: readonly number[];
  readonly meanTransformed: number;
  readonly varianceTransformed: number;
  readonly mlVarianceTransformed: number;
  readonly degreesOfFreedom: number;
  readonly boundaryCountLower: number;
  readonly boundaryCountUpper: number;
  readonly backTransformedMean: BackTransformEstimate;
  readonly fittedBackTransformed: readonly BackTransformEstimate[];
  readonly normalityAudit: DistributionMomentAudit;
}

export interface BoxCoxProfilePoint {
  readonly lambda: number;
  readonly profileLogLikelihood: number;
}

export interface CanonicalLambdaSuggestion {
  readonly lambda: number;
  readonly label: string;
  readonly withinConfidenceInterval: boolean;
}

export interface BoxCoxYieldResult {
  readonly n: number;
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly appliedShift: number;
  readonly autoShiftedForBoundary: boolean;
  readonly optimalLambda: number;
  readonly maxProfileLogLikelihood: number;
  readonly lambdaConfidenceInterval: readonly [number, number];
  readonly ciCutoffLogLikelihood: number;
  readonly ciLowerClamped: boolean;
  readonly ciUpperClamped: boolean;
  readonly suggestedCanonicalLambda: CanonicalLambdaSuggestion;
  readonly profileCurve: readonly BoxCoxProfilePoint[];
  readonly transformedValues: readonly number[];
  readonly fittedTransformed: readonly number[];
  readonly residualsTransformed: readonly number[];
  readonly meanTransformed: number;
  readonly varianceTransformed: number;
  readonly mlVarianceTransformed: number;
  readonly degreesOfFreedom: number;
  readonly backTransformedMean: BackTransformEstimate;
  readonly fittedBackTransformed: readonly BackTransformEstimate[];
  readonly normalityAudit: DistributionMomentAudit;
}

export interface YieldTransformComparisonResult {
  readonly recommendedTransform: "none" | "smithson-verkuilen-logit" | "box-cox";
  readonly rationale: string;
  readonly rawMoments: MomentSummary;
  readonly logit: SmithsonVerkuilenLogitResult;
  readonly boxCox: BoxCoxYieldResult;
}

const CANONICAL_LAMBDAS: readonly { readonly lambda: number; readonly label: string }[] = [
  { lambda: -2, label: "inverse-square (y^-2)" },
  { lambda: -1, label: "reciprocal (y^-1)" },
  { lambda: -0.5, label: "reciprocal-sqrt (y^-1/2)" },
  { lambda: 0, label: "natural-log (ln y)" },
  { lambda: 0.5, label: "square-root (y^1/2)" },
  { lambda: 1, label: "identity / linear (y)" },
  { lambda: 2, label: "square (y^2)" },
];

/**
 * Resolves and validates bounded yield domain [lowerBound, upperBound].
 */
export function resolveYieldBounds(options?: YieldBoundsOptions): {
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly span: number;
} {
  const scale = options?.scale ?? "percent";
  let lowerBound: number;
  let upperBound: number;

  if (scale === "percent") {
    lowerBound = options?.lowerBound ?? 0;
    upperBound = options?.upperBound ?? 100;
  } else if (scale === "proportion") {
    lowerBound = options?.lowerBound ?? 0;
    upperBound = options?.upperBound ?? 1;
  } else {
    lowerBound = options?.lowerBound ?? 0;
    upperBound = options?.upperBound ?? 100;
  }

  if (!Number.isFinite(lowerBound) || !Number.isFinite(upperBound) || upperBound <= lowerBound) {
    throw new RangeError(
      `Invalid yield bounds [${String(lowerBound)}, ${String(upperBound)}]: upperBound must exceed lowerBound.`,
    );
  }

  return {
    lowerBound,
    upperBound,
    span: upperBound - lowerBound,
  };
}

function validateBoundedYields(
  values: readonly number[],
  lowerBound: number,
  upperBound: number,
  minCount: number,
): void {
  if (values.length < minCount) {
    throw new RangeError(
      `Expected at least ${String(minCount)} yield observations, received ${String(values.length)}.`,
    );
  }
  const tol = 1e-12 * (upperBound - lowerBound);
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      throw new RangeError(`Non-finite yield value at index ${String(i)}: ${String(v)}.`);
    }
    if (v < lowerBound - tol || v > upperBound + tol) {
      throw new RangeError(
        `Yield value ${String(v)} at index ${String(i)} lies outside [${String(lowerBound)}, ${String(upperBound)}].`,
      );
    }
  }
}

/**
 * Overflow-safe standard logistic sigmoid 1 / (1 + exp(-z)).
 */
function logisticSigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

/**
 * Smithson & Verkuilen (2006) boundary-safe squeeze mapping p in [0, 1] -> (0, 1):
 *   p* = (p * (n - 1) + 0.5) / n
 */
export function smithsonVerkuilenSqueeze(proportion: number, n: number): number {
  if (!Number.isFinite(proportion) || proportion < -1e-12 || proportion > 1 + 1e-12) {
    throw new RangeError(`Proportion must lie in [0, 1], received ${String(proportion)}.`);
  }
  if (!Number.isFinite(n) || n < 2) {
    throw new RangeError(
      `Smithson-Verkuilen sample size n must be finite and >= 2, received ${String(n)}.`,
    );
  }
  const clampedP = Math.min(1, Math.max(0, proportion));
  return (clampedP * (n - 1) + 0.5) / n;
}

/**
 * Forward Smithson-Verkuilen empirical logit transformation for a single bounded yield.
 */
export function smithsonVerkuilenLogitPoint(
  value: number,
  n: number,
  options?: YieldBoundsOptions,
): number {
  const { lowerBound, upperBound, span } = resolveYieldBounds(options);
  validateBoundedYields([value], lowerBound, upperBound, 1);
  const clampedValue = Math.min(upperBound, Math.max(lowerBound, value));
  const proportion = (clampedValue - lowerBound) / span;
  const squeezed = smithsonVerkuilenSqueeze(proportion, n);
  return Math.log(squeezed / (1 - squeezed));
}

/**
 * Inverse Smithson-Verkuilen empirical logit back-transformation with exact
 * second-order Taylor curvature bias correction and optional Duan residual smearing.
 */
export function inverseSmithsonVerkuilenLogit(
  z: number,
  options: {
    readonly n: number;
    readonly varianceZ?: number;
    readonly residualsZ?: readonly number[];
    readonly unsqueeze?: boolean;
    readonly clampToBounds?: boolean;
  } & YieldBoundsOptions,
): BackTransformEstimate {
  if (!Number.isFinite(z)) {
    throw new RangeError(`Transformed logit value z must be finite, received ${String(z)}.`);
  }
  const { n, varianceZ = 0, residualsZ, unsqueeze = true, clampToBounds = true } = options;
  if (!Number.isFinite(n) || n < 2) {
    throw new RangeError(`Sample size n must be finite and >= 2, received ${String(n)}.`);
  }
  if (!Number.isFinite(varianceZ) || varianceZ < 0) {
    throw new RangeError(`Variance varianceZ must be finite and >= 0, received ${String(varianceZ)}.`);
  }

  const { lowerBound, upperBound, span } = resolveYieldBounds(options);
  const scaleFactor = unsqueeze ? (span * n) / (n - 1) : span;

  const mapRawPoint = (zVal: number): number => {
    const s = logisticSigmoid(zVal);
    const prop = unsqueeze ? (n * s - 0.5) / (n - 1) : s;
    return lowerBound + span * prop;
  };

  let wasClamped = false;
  const clamp = (yVal: number): number => {
    if (!clampToBounds) {
      return yVal;
    }
    if (yVal < lowerBound) {
      wasClamped = true;
      return lowerBound;
    }
    if (yVal > upperBound) {
      wasClamped = true;
      return upperBound;
    }
    return yVal;
  };

  const s = logisticSigmoid(z);
  const rawNaive = mapRawPoint(z);
  const naiveMedian = clamp(rawNaive);

  // Exact second derivative of h(z):
  // sigma''(z) = s * (1 - s) * (1 - 2*s), multiplied by scaleFactor.
  const secondDerivative = scaleFactor * s * (1 - s) * (1 - 2 * s);
  const taylorCorrectionTerm = 0.5 * secondDerivative * varianceZ;
  const taylorSecondOrderUnbiased = clamp(rawNaive + taylorCorrectionTerm);

  let duanSmearingUnbiased: number | null = null;
  if (residualsZ !== undefined && residualsZ.length > 0) {
    let sum = 0;
    for (let i = 0; i < residualsZ.length; i++) {
      const e = residualsZ[i]!;
      if (!Number.isFinite(e)) {
        throw new RangeError(`Non-finite residual at index ${String(i)}: ${String(e)}.`);
      }
      sum += clamp(mapRawPoint(z + e));
    }
    duanSmearingUnbiased = sum / residualsZ.length;
  }

  return {
    naiveMedian,
    taylorSecondOrderUnbiased,
    taylorCorrectionTerm,
    duanSmearingUnbiased,
    wasClamped,
  };
}

/**
 * Column-pivoted Householder QR projector for fast, numerically stable OLS fits
 * across repeated Box-Cox profile log-likelihood evaluations.
 */
interface QrProjector {
  readonly n: number;
  readonly rank: number;
  readonly degreesOfFreedom: number;
  project(y: readonly number[]): {
    readonly fitted: number[];
    readonly residuals: number[];
    readonly rss: number;
  };
  residualSumOfSquares(y: readonly number[]): number;
}

function buildQrProjector(
  n: number,
  designMatrix?: readonly (readonly number[])[],
  addIntercept = true,
): QrProjector {
  if (designMatrix === undefined) {
    if (n < 2) {
      throw new RangeError(`At least 2 observations are required to estimate variance (n=${String(n)}).`);
    }
    return {
      n,
      rank: 1,
      degreesOfFreedom: n - 1,
      project(y: readonly number[]) {
        let sum = 0;
        for (let i = 0; i < n; i++) {
          sum += y[i]!;
        }
        const mean = sum / n;
        const fitted = new Array<number>(n);
        const residuals = new Array<number>(n);
        let rss = 0;
        for (let i = 0; i < n; i++) {
          const r = y[i]! - mean;
          fitted[i] = mean;
          residuals[i] = r;
          rss += r * r;
        }
        return { fitted, residuals, rss };
      },
      residualSumOfSquares(y: readonly number[]) {
        let sum = 0;
        for (let i = 0; i < n; i++) {
          sum += y[i]!;
        }
        const mean = sum / n;
        let rss = 0;
        for (let i = 0; i < n; i++) {
          const r = y[i]! - mean;
          rss += r * r;
        }
        return rss;
      },
    };
  }

  if (designMatrix.length !== n) {
    throw new RangeError(
      `designMatrix row count (${String(designMatrix.length)}) must match observations length (${String(n)}).`,
    );
  }
  const rawCols = designMatrix[0]?.length ?? 0;
  if (rawCols === 0 && !addIntercept) {
    throw new RangeError("designMatrix must contain at least one predictor column when addIntercept is false.");
  }

  const p = rawCols + (addIntercept ? 1 : 0);
  // Store column-major matrix columns for clean Householder reflections
  const cols: number[][] = Array.from({ length: p }, () => new Array<number>(n).fill(0));

  for (let i = 0; i < n; i++) {
    const row = designMatrix[i]!;
    if (row.length !== rawCols) {
      throw new RangeError(`Inconsistent designMatrix column count at row ${String(i)}.`);
    }
    let colOffset = 0;
    if (addIntercept) {
      cols[0]![i] = 1;
      colOffset = 1;
    }
    for (let j = 0; j < rawCols; j++) {
      const val = row[j]!;
      if (!Number.isFinite(val)) {
        throw new RangeError(`Non-finite designMatrix entry at (${String(i)}, ${String(j)}).`);
      }
      cols[j + colOffset]![i] = val;
    }
  }

  const colNormSq = cols.map((col) => col.reduce((acc, v) => acc + v * v, 0));
  const maxInitialNorm = Math.sqrt(Math.max(0, ...colNormSq));
  const rankTol = Math.max(n, p) * Number.EPSILON * Math.max(1, maxInitialNorm) * 16;

  const reflectors: { readonly k: number; readonly v: readonly number[]; readonly beta: number }[] = [];
  const maxSteps = Math.min(n, p);
  let rank = 0;

  for (let k = 0; k < maxSteps; k++) {
    // Column pivoting: choose remaining column k..p-1 with largest residual norm from row k..n-1
    let bestCol = k;
    let bestNormSq = -1;
    for (let j = k; j < p; j++) {
      let s = 0;
      const col = cols[j]!;
      for (let i = k; i < n; i++) {
        s += col[i]! * col[i]!;
      }
      if (s > bestNormSq) {
        bestNormSq = s;
        bestCol = j;
      }
    }

    const normX = Math.sqrt(Math.max(0, bestNormSq));
    if (normX <= rankTol) {
      break;
    }

    if (bestCol !== k) {
      const tmp = cols[k]!;
      cols[k] = cols[bestCol]!;
      cols[bestCol] = tmp;
    }

    const pivotCol = cols[k]!;
    const x0 = pivotCol[k]!;
    const alpha = x0 >= 0 ? -normX : normX;
    const vLen = n - k;
    const v = new Array<number>(vLen);
    v[0] = x0 - alpha;
    let vNormSq = v[0]! * v[0]!;
    for (let i = 1; i < vLen; i++) {
      const xi = pivotCol[k + i]!;
      v[i] = xi;
      vNormSq += xi * xi;
    }

    if (vNormSq > 0) {
      const beta = 2 / vNormSq;
      for (let j = k; j < p; j++) {
        const col = cols[j]!;
        let dot = 0;
        for (let i = 0; i < vLen; i++) {
          dot += v[i]! * col[k + i]!;
        }
        const factor = beta * dot;
        for (let i = 0; i < vLen; i++) {
          col[k + i]! -= factor * v[i]!;
        }
      }
      reflectors.push({ k, v, beta });
    }
    rank++;
  }

  if (n <= rank) {
    throw new RangeError(
      `Insufficient residual degrees of freedom: n=${String(n)} must exceed design matrix rank=${String(rank)}.`,
    );
  }

  const applyQt = (vec: number[]): void => {
    for (let r = 0; r < reflectors.length; r++) {
      const { k, v, beta } = reflectors[r]!;
      let dot = 0;
      for (let i = 0; i < v.length; i++) {
        dot += v[i]! * vec[k + i]!;
      }
      const factor = beta * dot;
      for (let i = 0; i < v.length; i++) {
        vec[k + i]! -= factor * v[i]!;
      }
    }
  };

  const applyQ = (vec: number[]): void => {
    for (let r = reflectors.length - 1; r >= 0; r--) {
      const { k, v, beta } = reflectors[r]!;
      let dot = 0;
      for (let i = 0; i < v.length; i++) {
        dot += v[i]! * vec[k + i]!;
      }
      const factor = beta * dot;
      for (let i = 0; i < v.length; i++) {
        vec[k + i]! -= factor * v[i]!;
      }
    }
  };

  return {
    n,
    rank,
    degreesOfFreedom: n - rank,
    project(y: readonly number[]) {
      const qtu = y.slice();
      applyQt(qtu);
      const residualQt = new Array<number>(n).fill(0);
      let rss = 0;
      for (let i = rank; i < n; i++) {
        const val = qtu[i]!;
        residualQt[i] = val;
        rss += val * val;
      }
      applyQ(residualQt);
      const fitted = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        fitted[i] = y[i]! - residualQt[i]!;
      }
      return { fitted, residuals: residualQt, rss };
    },
    residualSumOfSquares(y: readonly number[]) {
      const qtu = y.slice();
      applyQt(qtu);
      let rss = 0;
      for (let i = rank; i < n; i++) {
        const val = qtu[i]!;
        rss += val * val;
      }
      return rss;
    },
  };
}

/**
 * Computes mean, sample standard deviation, skewness, excess kurtosis, and Jarque-Bera statistic.
 */
export function computeMomentSummary(values: readonly number[]): MomentSummary {
  const n = values.length;
  if (n === 0) {
    throw new RangeError("Cannot compute moments of an empty array.");
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i]!;
  }
  const mean = sum / n;
  if (n < 2) {
    return { mean, stdDev: 0, skewness: 0, excessKurtosis: 0, jarqueBeraStatistic: 0 };
  }

  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i]! - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }

  const sampleVar = m2 / (n - 1);
  const popVar = m2 / n;
  if (popVar <= 0) {
    return { mean, stdDev: 0, skewness: 0, excessKurtosis: 0, jarqueBeraStatistic: 0 };
  }

  const stdDev = Math.sqrt(sampleVar);
  const popStd = Math.sqrt(popVar);
  const skewness = m3 / n / (popStd * popStd * popStd);
  const excessKurtosis = m4 / n / (popVar * popVar) - 3;
  const jarqueBeraStatistic = (n / 6) * (skewness * skewness + 0.25 * excessKurtosis * excessKurtosis);

  return {
    mean,
    stdDev,
    skewness,
    excessKurtosis,
    jarqueBeraStatistic,
  };
}

/**
 * Fits the Smithson-Verkuilen empirical logit transform on bounded yield/selectivity data,
 * returning transformed observations, OLS/mean residuals, normality audit, and unbiased
 * Taylor & Duan smearing back-transformations.
 */
export function fitSmithsonVerkuilenLogit(
  values: readonly number[],
  options?: SmithsonVerkuilenLogitOptions,
): SmithsonVerkuilenLogitResult {
  const { lowerBound, upperBound, span } = resolveYieldBounds(options);
  validateBoundedYields(values, lowerBound, upperBound, 2);

  const n = values.length;
  const effectiveSampleSize = options?.effectiveSampleSize ?? n;
  if (!Number.isFinite(effectiveSampleSize) || effectiveSampleSize < 2) {
    throw new RangeError(
      `effectiveSampleSize must be finite and >= 2, received ${String(effectiveSampleSize)}.`,
    );
  }

  const unsqueezeOnInverse = options?.unsqueezeOnInverse ?? true;
  const clampToBounds = options?.clampToBounds ?? true;
  const varianceEstimator = options?.varianceEstimator ?? "unbiased";
  const boundaryTol = 1e-12 * span;

  const squeezedProportions = new Array<number>(n);
  const transformedValues = new Array<number>(n);
  let boundaryCountLower = 0;
  let boundaryCountUpper = 0;
  let sumZ = 0;

  for (let i = 0; i < n; i++) {
    const clampedVal = Math.min(upperBound, Math.max(lowerBound, values[i]!));
    if (Math.abs(clampedVal - lowerBound) <= boundaryTol) {
      boundaryCountLower++;
    }
    if (Math.abs(clampedVal - upperBound) <= boundaryTol) {
      boundaryCountUpper++;
    }
    const p = (clampedVal - lowerBound) / span;
    const pStar = smithsonVerkuilenSqueeze(p, effectiveSampleSize);
    const z = Math.log(pStar / (1 - pStar));
    squeezedProportions[i] = pStar;
    transformedValues[i] = z;
    sumZ += z;
  }

  const meanTransformed = sumZ / n;
  const projector = buildQrProjector(n, options?.designMatrix, options?.addIntercept ?? true);
  const { fitted: fittedTransformed, residuals: residualsTransformed, rss } =
    projector.project(transformedValues);

  const varianceTransformed = rss / projector.degreesOfFreedom;
  const mlVarianceTransformed = rss / n;
  const plugInVariance =
    varianceEstimator === "mle" ? mlVarianceTransformed : varianceTransformed;

  // Mean-level residuals relative to overall mean for overall mean Duan smearing
  const meanCenteredResiduals = transformedValues.map((z) => z - meanTransformed);
  const meanVarUnbiased =
    meanCenteredResiduals.reduce((acc, r) => acc + r * r, 0) /
    (varianceEstimator === "mle" ? n : n - 1);

  const backTransformedMean = inverseSmithsonVerkuilenLogit(meanTransformed, {
    scale: "custom",
    lowerBound,
    upperBound,
    n: effectiveSampleSize,
    varianceZ: options?.designMatrix === undefined ? plugInVariance : meanVarUnbiased,
    residualsZ: meanCenteredResiduals,
    unsqueeze: unsqueezeOnInverse,
    clampToBounds,
  });

  const fittedBackTransformed = fittedTransformed.map((muZ) =>
    inverseSmithsonVerkuilenLogit(muZ, {
      scale: "custom",
      lowerBound,
      upperBound,
      n: effectiveSampleSize,
      varianceZ: plugInVariance,
      residualsZ: residualsTransformed,
      unsqueeze: unsqueezeOnInverse,
      clampToBounds,
    }),
  );

  const normalityAudit: DistributionMomentAudit = {
    raw: computeMomentSummary(values),
    transformed: computeMomentSummary(transformedValues),
  };

  return {
    n,
    effectiveSampleSize,
    lowerBound,
    upperBound,
    squeezedProportions,
    transformedValues,
    fittedTransformed,
    residualsTransformed,
    meanTransformed,
    varianceTransformed,
    mlVarianceTransformed,
    degreesOfFreedom: projector.degreesOfFreedom,
    boundaryCountLower,
    boundaryCountUpper,
    backTransformedMean,
    fittedBackTransformed,
    normalityAudit,
  };
}

/**
 * C^infinity-smooth Box-Cox forward transformation for strictly positive w > 0:
 *   z(w, lambda) = (w^lambda - 1) / lambda  (lambda != 0)
 *                = ln(w)                    (lambda == 0)
 */
export function boxCoxForwardPoint(w: number, lambda: number): number {
  if (!Number.isFinite(w) || w <= 0) {
    throw new RangeError(`Box-Cox forward transform requires w > 0, received ${String(w)}.`);
  }
  if (!Number.isFinite(lambda)) {
    throw new RangeError(`Box-Cox power lambda must be finite, received ${String(lambda)}.`);
  }
  const lnW = Math.log(w);
  if (lambda === 0) {
    return lnW;
  }
  const u = lambda * lnW;
  if (Math.abs(u) < 1e-8) {
    // 4th-order Taylor series of (exp(u) - 1) / lambda = ln(w) * (1 + u/2 + u^2/6 + u^3/24)
    return lnW * (1 + u * (0.5 + u * (1 / 6 + u / 24)));
  }
  return Math.expm1(u) / lambda;
}

/**
 * Evaluates the exact Box-Cox (1964) profile log-likelihood (up to additive constant):
 *   ell_p(lambda) = -(n / 2) * ln(RSS(z(lambda)) / n) + (lambda - 1) * sum_{i=1}^n ln(w_i)
 * using geometric-mean rescaling to avoid underflow/overflow at extreme lambdas.
 */
export function boxCoxProfileLogLikelihood(
  positiveValues: readonly number[],
  lambda: number,
  options?: {
    readonly designMatrix?: readonly (readonly number[])[];
    readonly addIntercept?: boolean;
  },
): number {
  const n = positiveValues.length;
  if (n < 2) {
    throw new RangeError("Box-Cox profile log-likelihood requires at least 2 observations.");
  }
  if (!Number.isFinite(lambda)) {
    throw new RangeError(`lambda must be finite, received ${String(lambda)}.`);
  }
  const lnW = new Array<number>(n);
  let sumLnW = 0;
  for (let i = 0; i < n; i++) {
    const w = positiveValues[i]!;
    if (!Number.isFinite(w) || w <= 0) {
      throw new RangeError(
        `Box-Cox profile log-likelihood requires strictly positive inputs; got ${String(w)} at index ${String(i)}.`,
      );
    }
    const l = Math.log(w);
    lnW[i] = l;
    sumLnW += l;
  }

  const projector = buildQrProjector(n, options?.designMatrix, options?.addIntercept ?? true);
  return evaluateProfileLogLikelihoodFast(positiveValues, lnW, sumLnW / n, lambda, projector);
}

function evaluateProfileLogLikelihoodFast(
  positiveValues: readonly number[],
  lnW: readonly number[],
  meanLnW: number,
  lambda: number,
  projector: QrProjector,
): number {
  const n = positiveValues.length;
  // Scale z_i(lambda) by geometric-mean factor exp(-(lambda - 1) * meanLnW)
  // so RSS_scaled = RSS_z * exp(-2 * (lambda - 1) * meanLnW) stays O(1) numerically.
  const jacobianScale = Math.exp(-(lambda - 1) * meanLnW);
  const scaledZ = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const l = lnW[i]!;
    let z: number;
    if (lambda === 0) {
      z = l;
    } else {
      const u = lambda * l;
      z =
        Math.abs(u) < 1e-8
          ? l * (1 + u * (0.5 + u * (1 / 6 + u / 24)))
          : Math.expm1(u) / lambda;
    }
    scaledZ[i] = z * jacobianScale;
  }

  const rssScaled = projector.residualSumOfSquares(scaledZ);
  if (rssScaled <= 0) {
    throw new RangeError(
      "Box-Cox profile log-likelihood is undefined for zero-residual / constant observations.",
    );
  }
  return -0.5 * n * Math.log(rssScaled / n);
}

/**
 * Brent's 1D maximization algorithm combining golden-section search and inverse
 * parabolic interpolation on [a, b].
 */
function brentMaximize(
  f: (x: number) => number,
  aInput: number,
  bInput: number,
  tol = 1e-10,
  maxIter = 100,
): { readonly xMax: number; readonly fMax: number } {
  const cGold = 0.3819660112501051; // (3 - sqrt(5)) / 2
  let a = Math.min(aInput, bInput);
  let b = Math.max(aInput, bInput);
  let x = a + cGold * (b - a);
  let w = x;
  let v = x;
  let fx = f(x);
  let fw = fx;
  let fv = fx;
  let d = 0;
  let e = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    const xm = 0.5 * (a + b);
    const tol1 = tol * Math.abs(x) + 1e-13;
    const tol2 = 2 * tol1;
    if (Math.abs(x - xm) <= tol2 - 0.5 * (b - a)) {
      break;
    }

    let useGolden = true;
    if (Math.abs(e) > tol1) {
      const r = (x - w) * (fx - fv);
      let q = (x - v) * (fx - fw);
      let p = (x - v) * q - (x - w) * r;
      q = 2 * (q - r);
      if (q > 0) {
        p = -p;
      } else {
        q = -q;
      }
      const etemp = e;
      e = d;
      if (Math.abs(p) < Math.abs(0.5 * q * etemp) && p > q * (a - x) && p < q * (b - x)) {
        d = p / q;
        const u = x + d;
        if (u - a < tol2 || b - u < tol2) {
          d = x < xm ? tol1 : -tol1;
        }
        useGolden = false;
      }
    }

    if (useGolden) {
      e = x >= xm ? a - x : b - x;
      d = cGold * e;
    }

    const u = Math.abs(d) >= tol1 ? x + d : x + (d > 0 ? tol1 : -tol1);
    const fu = f(u);

    if (fu >= fx) {
      if (u >= x) {
        a = x;
      } else {
        b = x;
      }
      v = w;
      fv = fw;
      w = x;
      fw = fx;
      x = u;
      fx = fu;
    } else {
      if (u < x) {
        a = u;
      } else {
        b = u;
      }
      if (fu >= fw || w === x) {
        v = w;
        fv = fw;
        w = u;
        fw = fu;
      } else if (fu >= fv || v === x || v === w) {
        v = u;
        fv = fu;
      }
    }
  }

  return { xMax: x, fMax: fx };
}

/**
 * Acklam's rational approximation to the standard normal inverse CDF Phi^-1(p),
 * accurate to < 1.15e-9 across p in (0, 1). Used to compute exact chi^2_{1, 1-alpha} = z^2.
 */
function standardNormalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) {
    throw new RangeError(`Probability p must lie strictly in (0, 1), received ${String(p)}.`);
  }
  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.38357751867269e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

function bisectRoot(
  f: (x: number) => number,
  left: number,
  right: number,
  fLeft: number,
  tol = 1e-10,
): number {
  let a = left;
  let b = right;
  let fa = fLeft;
  for (let iter = 0; iter < 80; iter++) {
    const mid = 0.5 * (a + b);
    if (Math.abs(b - a) <= tol) {
      return mid;
    }
    const fm = f(mid);
    if (fm === 0) {
      return mid;
    }
    if ((fa > 0 && fm > 0) || (fa < 0 && fm < 0)) {
      a = mid;
      fa = fm;
    } else {
      b = mid;
    }
  }
  return 0.5 * (a + b);
}

/**
 * Inverse Box-Cox back-transformation with exact second-order Taylor expansion
 * smearing bias correction:
 *   E[Y] ~= (1 + lambda * mu_z)^(1 / lambda) * [1 + ((1 - lambda) * sigma_z^2) / (2 * (1 + lambda * mu_z)^2)] - shift
 * (smoothly transitioning across lambda = 0 to exp(mu_z) * (1 + 0.5 * sigma_z^2) - shift)
 * plus optional Duan (1983) nonparametric residual smearing.
 */
export function inverseBoxCoxTransform(
  z: number,
  options: {
    readonly lambda: number;
    readonly varianceZ?: number;
    readonly shift?: number;
    readonly residualsZ?: readonly number[];
    readonly clampToBounds?: boolean;
  } & YieldBoundsOptions,
): BackTransformEstimate {
  if (!Number.isFinite(z)) {
    throw new RangeError(`Transformed Box-Cox value z must be finite, received ${String(z)}.`);
  }
  const { lambda, varianceZ = 0, shift = 0, residualsZ, clampToBounds = true } = options;
  if (!Number.isFinite(lambda)) {
    throw new RangeError(`Box-Cox lambda must be finite, received ${String(lambda)}.`);
  }
  if (!Number.isFinite(varianceZ) || varianceZ < 0) {
    throw new RangeError(`Variance varianceZ must be finite and >= 0, received ${String(varianceZ)}.`);
  }
  if (!Number.isFinite(shift)) {
    throw new RangeError(`Shift must be finite, received ${String(shift)}.`);
  }

  const { lowerBound, upperBound } = resolveYieldBounds(options);
  let wasClamped = false;

  const clampYield = (yVal: number): number => {
    if (!clampToBounds) {
      return yVal;
    }
    if (yVal < lowerBound) {
      wasClamped = true;
      return lowerBound;
    }
    if (yVal > upperBound) {
      wasClamped = true;
      return upperBound;
    }
    return yVal;
  };

  // Evaluates w = (1 + lambda * z)^(1 / lambda) smoothly and domain-safely
  const inversePositiveW = (zVal: number): { readonly w: number; readonly base: number } => {
    if (lambda === 0) {
      return { w: Math.exp(zVal), base: 1 };
    }
    const u = lambda * zVal;
    const rawBase = 1 + u;
    if (rawBase <= 1e-15) {
      wasClamped = true;
      return { w: Math.pow(1e-15, 1 / lambda), base: 1e-15 };
    }
    if (Math.abs(u) < 1e-8) {
      // exp(log1p(u) / lambda) = exp(zVal * (1 - u/2 + u^2/3 - u^3/4))
      const exponent = zVal * (1 - u * (0.5 - u * (1 / 3 - 0.25 * u)));
      return { w: Math.exp(exponent), base: rawBase };
    }
    return { w: Math.exp(Math.log1p(u) / lambda), base: rawBase };
  };

  const { w: wNaive, base } = inversePositiveW(z);
  const rawNaiveYield = wNaive - shift;
  const naiveMedian = clampYield(rawNaiveYield);

  // Exact second derivative of w(z) = (1 + lambda*z)^(1/lambda):
  // w''(z) = w(z) * (1 - lambda) / (1 + lambda*z)^2  (valid and smooth even at lambda = 0 where base = 1!)
  const taylorCorrectionTerm = (0.5 * wNaive * (1 - lambda) * varianceZ) / (base * base);
  const taylorSecondOrderUnbiased = clampYield(rawNaiveYield + taylorCorrectionTerm);

  let duanSmearingUnbiased: number | null = null;
  if (residualsZ !== undefined && residualsZ.length > 0) {
    let sum = 0;
    for (let i = 0; i < residualsZ.length; i++) {
      const e = residualsZ[i]!;
      if (!Number.isFinite(e)) {
        throw new RangeError(`Non-finite residual at index ${String(i)}: ${String(e)}.`);
      }
      const { w: wi } = inversePositiveW(z + e);
      sum += clampYield(wi - shift);
    }
    duanSmearingUnbiased = sum / residualsZ.length;
  }

  return {
    naiveMedian,
    taylorSecondOrderUnbiased,
    taylorCorrectionTerm,
    duanSmearingUnbiased,
    wasClamped,
  };
}

/**
 * Fits the Box-Cox variance-stabilizing power transformation across lambda in [-2, 2]
 * by maximizing the exact profile log-likelihood (global dense grid scan + Brent refinement),
 * constructs the Wilks likelihood-ratio confidence interval, and computes second-order
 * Taylor & Duan smearing unbiased back-transformations.
 */
export function fitBoxCoxYieldTransform(
  values: readonly number[],
  options?: BoxCoxYieldOptions,
): BoxCoxYieldResult {
  const { lowerBound, upperBound, span } = resolveYieldBounds(options);
  validateBoundedYields(values, lowerBound, upperBound, 2);

  const n = values.length;
  const [lambdaMin, lambdaMax] = options?.lambdaRange ?? [-2, 2];
  if (!Number.isFinite(lambdaMin) || !Number.isFinite(lambdaMax) || lambdaMax <= lambdaMin) {
    throw new RangeError(
      `Invalid lambdaRange [${String(lambdaMin)}, ${String(lambdaMax)}]: max must exceed min.`,
    );
  }

  const gridSteps = options?.gridSteps ?? 160;
  if (!Number.isInteger(gridSteps) || gridSteps < 8) {
    throw new RangeError(`gridSteps must be an integer >= 8, received ${String(gridSteps)}.`);
  }

  const confidenceLevel = options?.confidenceLevel ?? 0.95;
  if (!Number.isFinite(confidenceLevel) || confidenceLevel <= 0 || confidenceLevel >= 1) {
    throw new RangeError(
      `confidenceLevel must lie strictly in (0, 1), received ${String(confidenceLevel)}.`,
    );
  }

  let minVal = Infinity;
  for (let i = 0; i < n; i++) {
    if (values[i]! < minVal) {
      minVal = values[i]!;
    }
  }

  let appliedShift: number;
  let autoShiftedForBoundary = false;
  if (options?.shift !== undefined) {
    appliedShift = options.shift;
    if (!Number.isFinite(appliedShift) || minVal + appliedShift <= 0) {
      throw new RangeError(
        `Provided shift (${String(appliedShift)}) must render all observations strictly positive (min=${String(minVal)}).`,
      );
    }
  } else if (minVal > 0) {
    appliedShift = 0;
  } else {
    // Boundary-safe continuity shift matching Smithson-Verkuilen 0.5/n domain step
    appliedShift = -minVal + span / (2 * n);
    autoShiftedForBoundary = true;
  }

  const positiveValues = new Array<number>(n);
  const lnW = new Array<number>(n);
  let sumLnW = 0;
  for (let i = 0; i < n; i++) {
    const w = values[i]! + appliedShift;
    positiveValues[i] = w;
    const l = Math.log(w);
    lnW[i] = l;
    sumLnW += l;
  }
  const meanLnW = sumLnW / n;

  const projector = buildQrProjector(n, options?.designMatrix, options?.addIntercept ?? true);
  const evalLogLik = (lam: number): number =>
    evaluateProfileLogLikelihoodFast(positiveValues, lnW, meanLnW, lam, projector);

  // Dense uniform profile scan across [lambdaMin, lambdaMax]
  const profileCurve: BoxCoxProfilePoint[] = new Array<BoxCoxProfilePoint>(gridSteps + 1);
  let bestGridIdx = 0;
  let bestGridLogLik = -Infinity;

  for (let g = 0; g <= gridSteps; g++) {
    const lam = lambdaMin + ((lambdaMax - lambdaMin) * g) / gridSteps;
    const ll = evalLogLik(lam);
    profileCurve[g] = { lambda: lam, profileLogLikelihood: ll };
    if (ll > bestGridLogLik) {
      bestGridLogLik = ll;
      bestGridIdx = g;
    }
  }

  let optimalLambda: number;
  let maxProfileLogLikelihood: number;

  if (options?.fixedLambda !== undefined) {
    if (!Number.isFinite(options.fixedLambda)) {
      throw new RangeError(`fixedLambda must be finite, received ${String(options.fixedLambda)}.`);
    }
    optimalLambda = options.fixedLambda;
    maxProfileLogLikelihood = evalLogLik(optimalLambda);
  } else {
    const leftIdx = Math.max(0, bestGridIdx - 1);
    const rightIdx = Math.min(gridSteps, bestGridIdx + 1);
    const bracketLeft = profileCurve[leftIdx]!.lambda;
    const bracketRight = profileCurve[rightIdx]!.lambda;
    const refined = brentMaximize(evalLogLik, bracketLeft, bracketRight, 1e-10);

    // Also explicitly verify interval endpoints in case optimum sits on boundary -2 or +2
    optimalLambda = refined.xMax;
    maxProfileLogLikelihood = refined.fMax;
    const leftEnd = profileCurve[0]!;
    const rightEnd = profileCurve[gridSteps]!;
    if (leftEnd.profileLogLikelihood > maxProfileLogLikelihood) {
      optimalLambda = leftEnd.lambda;
      maxProfileLogLikelihood = leftEnd.profileLogLikelihood;
    }
    if (rightEnd.profileLogLikelihood > maxProfileLogLikelihood) {
      optimalLambda = rightEnd.lambda;
      maxProfileLogLikelihood = rightEnd.profileLogLikelihood;
    }
  }

  // Wilks likelihood-ratio CI: ell_p(lambda) >= ell_p(lambda_hat) - 0.5 * chi^2_{1, 1 - alpha}
  const zCrit = standardNormalQuantile(0.5 + 0.5 * confidenceLevel);
  const halfChiSq = 0.5 * zCrit * zCrit;
  const peakForCi =
    options?.fixedLambda !== undefined
      ? Math.max(maxProfileLogLikelihood, bestGridLogLik)
      : maxProfileLogLikelihood;
  const ciCutoffLogLikelihood = peakForCi - halfChiSq;
  const targetDiff = (lam: number): number => evalLogLik(lam) - ciCutoffLogLikelihood;

  // Locate lower CI bound
  let ciLower = lambdaMin;
  let ciLowerClamped = true;
  const centerLam =
    options?.fixedLambda !== undefined ? profileCurve[bestGridIdx]!.lambda : optimalLambda;

  for (let g = 0; g <= gridSteps; g++) {
    const pt = profileCurve[g]!;
    if (pt.lambda >= centerLam) {
      if (g > 0 && profileCurve[g - 1]!.profileLogLikelihood < ciCutoffLogLikelihood) {
        const prev = profileCurve[g - 1]!;
        ciLower = bisectRoot(
          targetDiff,
          prev.lambda,
          centerLam,
          prev.profileLogLikelihood - ciCutoffLogLikelihood,
        );
        ciLowerClamped = false;
      }
      break;
    }
    const next = profileCurve[g + 1];
    if (
      pt.profileLogLikelihood < ciCutoffLogLikelihood &&
      next !== undefined &&
      next.profileLogLikelihood >= ciCutoffLogLikelihood
    ) {
      ciLower = bisectRoot(
        targetDiff,
        pt.lambda,
        Math.min(next.lambda, centerLam),
        pt.profileLogLikelihood - ciCutoffLogLikelihood,
      );
      ciLowerClamped = false;
      break;
    }
  }

  // Locate upper CI bound
  let ciUpper = lambdaMax;
  let ciUpperClamped = true;
  for (let g = gridSteps; g >= 0; g--) {
    const pt = profileCurve[g]!;
    if (pt.lambda <= centerLam) {
      if (g < gridSteps && profileCurve[g + 1]!.profileLogLikelihood < ciCutoffLogLikelihood) {
        const nxt = profileCurve[g + 1]!;
        ciUpper = bisectRoot(targetDiff, centerLam, nxt.lambda, peakForCi - ciCutoffLogLikelihood);
        ciUpperClamped = false;
      }
      break;
    }
    const prev = profileCurve[g - 1];
    if (
      pt.profileLogLikelihood < ciCutoffLogLikelihood &&
      prev !== undefined &&
      prev.profileLogLikelihood >= ciCutoffLogLikelihood
    ) {
      ciUpper = bisectRoot(
        targetDiff,
        Math.max(prev.lambda, centerLam),
        pt.lambda,
        evalLogLik(Math.max(prev.lambda, centerLam)) - ciCutoffLogLikelihood,
      );
      ciUpperClamped = false;
      break;
    }
  }

  // Find closest canonical interpretable power transform
  let closestCanonical = CANONICAL_LAMBDAS[0]!;
  let minDist = Math.abs(optimalLambda - closestCanonical.lambda);
  for (let i = 1; i < CANONICAL_LAMBDAS.length; i++) {
    const cand = CANONICAL_LAMBDAS[i]!;
    const dist = Math.abs(optimalLambda - cand.lambda);
    if (dist < minDist) {
      minDist = dist;
      closestCanonical = cand;
    }
  }
  const suggestedCanonicalLambda: CanonicalLambdaSuggestion = {
    lambda: closestCanonical.lambda,
    label: closestCanonical.label,
    withinConfidenceInterval:
      closestCanonical.lambda >= ciLower && closestCanonical.lambda <= ciUpper,
  };

  // Transform dataset at optimalLambda & compute regression / mean residuals
  const transformedValues = positiveValues.map((w) => boxCoxForwardPoint(w, optimalLambda));
  const meanTransformed = transformedValues.reduce((acc, v) => acc + v, 0) / n;
  const { fitted: fittedTransformed, residuals: residualsTransformed, rss } =
    projector.project(transformedValues);

  const varianceTransformed = rss / projector.degreesOfFreedom;
  const mlVarianceTransformed = rss / n;
  const varianceEstimator = options?.varianceEstimator ?? "unbiased";
  const plugInVariance =
    varianceEstimator === "mle" ? mlVarianceTransformed : varianceTransformed;
  const clampToBounds = options?.clampToBounds ?? true;

  const meanCenteredResiduals = transformedValues.map((z) => z - meanTransformed);
  const meanVar =
    meanCenteredResiduals.reduce((acc, r) => acc + r * r, 0) /
    (varianceEstimator === "mle" ? n : n - 1);

  const backTransformedMean = inverseBoxCoxTransform(meanTransformed, {
    scale: "custom",
    lowerBound,
    upperBound,
    lambda: optimalLambda,
    varianceZ: options?.designMatrix === undefined ? plugInVariance : meanVar,
    shift: appliedShift,
    residualsZ: meanCenteredResiduals,
    clampToBounds,
  });

  const fittedBackTransformed = fittedTransformed.map((muZ) =>
    inverseBoxCoxTransform(muZ, {
      scale: "custom",
      lowerBound,
      upperBound,
      lambda: optimalLambda,
      varianceZ: plugInVariance,
      shift: appliedShift,
      residualsZ: residualsTransformed,
      clampToBounds,
    }),
  );

  const normalityAudit: DistributionMomentAudit = {
    raw: computeMomentSummary(values),
    transformed: computeMomentSummary(transformedValues),
  };

  return {
    n,
    lowerBound,
    upperBound,
    appliedShift,
    autoShiftedForBoundary,
    optimalLambda,
    maxProfileLogLikelihood,
    lambdaConfidenceInterval: [ciLower, ciUpper],
    ciCutoffLogLikelihood,
    ciLowerClamped,
    ciUpperClamped,
    suggestedCanonicalLambda,
    profileCurve,
    transformedValues,
    fittedTransformed,
    residualsTransformed,
    meanTransformed,
    varianceTransformed,
    mlVarianceTransformed,
    degreesOfFreedom: projector.degreesOfFreedom,
    backTransformedMean,
    fittedBackTransformed,
    normalityAudit,
  };
}

/**
 * Side-by-side evaluator comparing untransformed yields, Smithson-Verkuilen empirical logit,
 * and profile-MLE Box-Cox variance stabilization to recommend the best modeling scale.
 */
export function compareYieldVarianceStabilizers(
  values: readonly number[],
  options?: YieldBoundsOptions & {
    readonly designMatrix?: readonly (readonly number[])[];
    readonly addIntercept?: boolean;
  },
): YieldTransformComparisonResult {
  const logit = fitSmithsonVerkuilenLogit(values, options);
  const boxCox = fitBoxCoxYieldTransform(values, options);
  const rawMoments = logit.normalityAudit.raw;

  const projector =
    options?.designMatrix !== undefined
      ? buildQrProjector(values.length, options.designMatrix, options.addIntercept ?? true)
      : null;
  const rawResidualJb =
    projector !== null
      ? computeMomentSummary(projector.project(values).residuals).jarqueBeraStatistic
      : rawMoments.jarqueBeraStatistic;
  const logitResidualJb =
    projector !== null
      ? computeMomentSummary(logit.residualsTransformed).jarqueBeraStatistic
      : logit.normalityAudit.transformed.jarqueBeraStatistic;
  const boxCoxResidualJb =
    projector !== null
      ? computeMomentSummary(boxCox.residualsTransformed).jarqueBeraStatistic
      : boxCox.normalityAudit.transformed.jarqueBeraStatistic;

  const hasDualBoundaries = logit.boundaryCountLower > 0 && logit.boundaryCountUpper > 0;
  const nearBothWalls =
    values.some((v) => v <= logit.lowerBound + 0.05 * (logit.upperBound - logit.lowerBound)) &&
    values.some((v) => v >= logit.upperBound - 0.05 * (logit.upperBound - logit.lowerBound));

  const identityInBoxCoxCi =
    boxCox.lambdaConfidenceInterval[0] <= 1 && boxCox.lambdaConfidenceInterval[1] >= 1;

  if (
    !hasDualBoundaries &&
    identityInBoxCoxCi &&
    rawResidualJb <= Math.min(logitResidualJb, boxCoxResidualJb) + 0.5
  ) {
    return {
      recommendedTransform: "none",
      rationale:
        "Lambda = 1 lies inside the 95% Box-Cox profile likelihood CI and untransformed yields show low skewness/kurtosis.",
      rawMoments,
      logit,
      boxCox,
    };
  }

  if (hasDualBoundaries || (nearBothWalls && logitResidualJb <= boxCoxResidualJb)) {
    return {
      recommendedTransform: "smithson-verkuilen-logit",
      rationale:
        "Observations span both lower (0%) and upper (100%) reaction yield boundaries where symmetric two-sided logit stabilization outperforms one-sided power transforms.",
      rawMoments,
      logit,
      boxCox,
    };
  }

  if (logitResidualJb < boxCoxResidualJb) {
    return {
      recommendedTransform: "smithson-verkuilen-logit",
      rationale:
        "Smithson-Verkuilen empirical logit achieves lower residual skewness/kurtosis (Jarque-Bera) on the bounded yield interval.",
      rawMoments,
      logit,
      boxCox,
    };
  }

  return {
    recommendedTransform: "box-cox",
    rationale: `Optimal Box-Cox transform (lambda = ${boxCox.optimalLambda.toFixed(3)}) achieves superior Gaussian symmetrization and variance stabilization.`,
    rawMoments,
    logit,
    boxCox,
  };
}
