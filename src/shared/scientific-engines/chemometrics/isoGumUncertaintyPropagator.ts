/**
 * ISO GUM (JCGM 100:2008) Analytical & Seeded Monte-Carlo (JCGM 101:2008)
 * Measurement Uncertainty Propagator.
 *
 * Propagates Gaussian, rectangular, triangular, and U-shaped (arcsine) component
 * uncertainties (x_i, u_i, df_i) through analytical or high-order finite-difference
 * sensitivity coefficients c_i = df/dx_i (with optional symmetric positive-semi-definite
 * correlation matrix R), computing combined standard uncertainty u_c, Welch-Satterthwaite
 * effective degrees of freedom df_eff, exact Student-t expanded uncertainty U_95,
 * % variance contribution budget, and deterministic seeded Monte Carlo coverage intervals.
 */

export type UncertaintyDistribution =
  | "gaussian"
  | "rectangular"
  | "triangular"
  | "u_shaped";

export type FiniteDifferenceMethod = "central" | "richardson4" | "gum_u_step";

export interface GumUncertaintyComponent {
  /** Component identifier / symbol (e.g. "m_sample", "V_flask", "purity"). */
  readonly name: string;
  /** Best estimate / nominal value x_i of input quantity X_i. */
  readonly value: number;
  /**
   * Probability distribution assigned to X_i (defaults to "gaussian").
   * - "gaussian": standard uncertainty u_i = sigma (or U_i / coverageFactor)
   * - "rectangular": uniform on [x_i - a_i, x_i + a_i], u_i = a_i / sqrt(3)
   * - "triangular": symmetric triangular on [x_i - a_i, x_i + a_i], u_i = a_i / sqrt(6)
   * - "u_shaped": arcsine U-distribution on [x_i - a_i, x_i + a_i], u_i = a_i / sqrt(2)
   */
  readonly distribution?: UncertaintyDistribution;
  /** Direct standard uncertainty u(x_i) >= 0. */
  readonly standardUncertainty?: number;
  /** Semi-range / half-width a_i >= 0 for bounded rectangular, triangular, or U-shaped inputs. */
  readonly halfWidth?: number;
  /** Certificate expanded uncertainty U_i >= 0 (converted via u_i = U_i / coverageFactor). */
  readonly expandedUncertainty?: number;
  /** Coverage factor k_i > 0 associated with expandedUncertainty (defaults to 2). */
  readonly coverageFactor?: number;
  /**
   * Degrees of freedom nu_i > 0 (defaults to Infinity for Type B / exact variance).
   * Type A repeatability from n independent replicates has df = n - 1.
   */
  readonly df?: number;
  /** Optional explicit analytical sensitivity coefficient c_i = df/dx_i for this component. */
  readonly sensitivityCoefficient?: number;
  /** Optional physical unit label for reporting. */
  readonly unit?: string;
}

export interface MonteCarloPropagationOptions {
  /** Whether to run JCGM 101 seeded Monte Carlo propagation (defaults to true). */
  readonly enabled?: boolean;
  /** Number of Monte Carlo trials M >= 100 (defaults to 20_000). */
  readonly trials?: number;
  /** Deterministic integer seed for xoshiro128** PRNG (defaults to 42). */
  readonly seed?: number;
  /**
   * Number of significant decimal digits n_dig of u_c(y) used for JCGM 101 Clause 8
   * numerical validation of the GUM uncertainty framework (defaults to 2).
   */
  readonly validationSignificantDigits?: number;
}

export interface IsoGumPropagationInput {
  /** Ordered input uncertainty components (X_1, ..., X_N). */
  readonly components: ReadonlyArray<GumUncertaintyComponent>;
  /**
   * Measurement model y = f(x_1, ..., x_N).
   * Required for finite-difference sensitivity evaluation and nonlinear Monte Carlo propagation.
   * May be omitted when explicit sensitivityCoefficients are supplied.
   */
  readonly model?: (values: ReadonlyArray<number>) => number;
  /**
   * Nominal measurand estimate y when `model` is omitted.
   * Defaults to model(x) when `model` is provided, or sum_i (c_i * x_i) otherwise.
   */
  readonly measurandValue?: number;
  /**
   * Optional explicit sensitivity coefficients [c_1, ..., c_N] where c_i = df/dx_i.
   * Overrides finite-difference differentiation when supplied.
   */
  readonly sensitivityCoefficients?: ReadonlyArray<number>;
  /**
   * Optional analytical gradient function returning [c_1, ..., c_N] at nominal x.
   */
  readonly analyticalGradient?: (values: ReadonlyArray<number>) => ReadonlyArray<number>;
  /**
   * Optional N x N symmetric positive-semi-definite correlation matrix R = [r_ij]
   * with r_ii = 1 and r_ij in [-1, 1]. Defaults to the N x N identity matrix.
   */
  readonly correlationMatrix?: ReadonlyArray<ReadonlyArray<number>>;
  /**
   * Target coverage probability p in (0, 1) for coverageInterval / expandedUncertainty
   * (defaults to 0.95). Note: `k95`, `U95`, and `interval95` are always reported at p = 0.95.
   */
  readonly confidenceLevel?: number;
  /**
   * Numerical differentiation scheme when analytical sensitivities are not provided
   * (defaults to "richardson4").
   */
  readonly finiteDifferenceMethod?: FiniteDifferenceMethod;
  /**
   * Relative step size factor delta > 0 for finite-difference differentiation
   * (defaults to 1e-4 for "richardson4" and 1e-5 for "central").
   */
  readonly finiteDifferenceRelativeStep?: number;
  /**
   * If true, floors continuous Welch-Satterthwaite df_eff to an integer before Student-t lookup.
   * Defaults to false (exact continuous inverse Student-t quantile).
   */
  readonly truncateDfEffForCoverageFactor?: boolean;
  /**
   * Seeded JCGM 101 Monte Carlo configuration (enabled by default with seed = 42, trials = 20_000).
   */
  readonly monteCarlo?: MonteCarloPropagationOptions;
}

export interface ResolvedComponentUncertainty {
  readonly distribution: UncertaintyDistribution;
  readonly standardUncertainty: number;
  readonly halfWidth?: number;
  readonly divisor: number;
  readonly df: number;
}

export interface GumBudgetRow {
  readonly index: number;
  readonly name: string;
  readonly unit?: string;
  readonly value: number;
  readonly distribution: UncertaintyDistribution;
  readonly standardUncertainty: number;
  readonly halfWidth?: number;
  readonly divisor: number;
  readonly df: number;
  readonly sensitivityCoefficient: number;
  readonly sensitivitySource: "analytical" | "finite_difference";
  /** Unsigned standard uncertainty contribution u_i(y) = |c_i| * u_i. */
  readonly uncertaintyContribution: number;
  /** Signed uncertainty contribution c_i * u_i. */
  readonly signedUncertaintyContribution: number;
  /** Diagonal variance term (c_i * u_i)^2. */
  readonly selfVariance: number;
  /** Off-diagonal covariance contribution sum_{j != i} c_i * c_j * u_i * u_j * r_ij. */
  readonly covarianceContribution: number;
  /** Total row variance contribution (c_i * u_i)^2 + covarianceContribution (sums to u_c^2). */
  readonly varianceContribution: number;
  /** Percentage of combined variance u_c^2 (sums to 100% when u_c > 0). */
  readonly percentVarianceContribution: number;
  /** Percentage of diagonal variance sum_k (c_k * u_k)^2 (always non-negative, sums to 100%). */
  readonly percentSelfVarianceShare: number;
}

export interface GumMonteCarloSummary {
  readonly trials: number;
  readonly seed: number;
  readonly confidenceLevel: number;
  readonly mean: number;
  readonly standardUncertainty: number;
  readonly median: number;
  readonly skewness: number;
  readonly excessKurtosis: number;
  /** Second-order nonlinearity shift E[f(X)] - f(x). */
  readonly nonlinearityBias: number;
  /** Probabilistically symmetric (equal-tailed) 100p% coverage interval [y_{alpha/2}, y_{1-alpha/2}]. */
  readonly equalTailedInterval: readonly [number, number];
  readonly equalTailedHalfWidth: number;
  /** JCGM 101 shortest 100p% coverage interval minimizing upper - lower. */
  readonly shortestInterval: readonly [number, number];
  readonly shortestHalfWidth: number;
  /** JCGM 101 Clause 8.2 numerical tolerance delta for n_dig significant digits of u_c. */
  readonly jcgm101ToleranceDelta: number;
  /** max(|(y - U_p) - y_low|, |(y + U_p) - y_high|) comparing GUM vs shortest MC interval. */
  readonly gumEndpointMaxDeviation: number;
  /** True when GUM coverage interval agrees with Monte Carlo within JCGM 101 delta. */
  readonly isGumValidatedByMonteCarlo: boolean;
}

export interface IsoGumPropagationResult {
  readonly measurandValue: number;
  readonly combinedVariance: number;
  /** Combined standard uncertainty u_c(y). */
  readonly uc: number;
  /** Alias for `uc` (combined standard uncertainty u_c(y)). */
  readonly combinedStandardUncertainty: number;
  /** Relative combined standard uncertainty u_c(y) / |y| (undefined when y === 0). */
  readonly relativeCombinedUncertainty?: number;
  readonly uncorrelatedVarianceSum: number;
  readonly covarianceTerm: number;
  readonly isCorrelated: boolean;
  /** Welch-Satterthwaite effective degrees of freedom df_eff (Infinity if all active df_i = Infinity). */
  readonly dfEff: number;
  /** Integer-floored effective degrees of freedom floor(df_eff) (or Infinity). */
  readonly dfEffTruncated: number;
  readonly confidenceLevel: number;
  readonly coverageFactor: number;
  readonly expandedUncertainty: number;
  /** Exact 95% coverage factor k_95 = t_{0.975}(df_eff). */
  readonly k95: number;
  /** Exact 95% expanded uncertainty U_95 = k_95 * u_c. */
  readonly U95: number;
  /** Analytical 95% GUM interval [y - U_95, y + U_95]. */
  readonly interval95: readonly [number, number];
  /** Analytical GUM interval [y - U_p, y + U_p] at `confidenceLevel`. */
  readonly coverageInterval: readonly [number, number];
  readonly budget: ReadonlyArray<GumBudgetRow>;
  readonly dominantContributor?: string;
  readonly monteCarlo?: GumMonteCarloSummary;
  readonly warnings: ReadonlyArray<string>;
}

const SQRT2 = Math.SQRT2;
const SQRT3 = Math.sqrt(3);
const SQRT6 = Math.sqrt(6);
const SQRT_PI = Math.sqrt(Math.PI);
const SQRT_2PI = Math.sqrt(2 * Math.PI);

const VALID_DISTRIBUTIONS = new Set<UncertaintyDistribution>([
  "gaussian",
  "rectangular",
  "triangular",
  "u_shaped",
]);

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
] as const;

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/**
 * Creates a deterministic `xoshiro128**` pseudo-random number generator
 * seeded via `splitmix32`, yielding uniform values strictly in (0, 1).
 */
export function createSeededRng(seed: number): () => number {
  if (!Number.isFinite(seed)) {
    throw new RangeError("Monte Carlo PRNG seed must be a finite number.");
  }
  let smState = (Math.trunc(seed) | 0) >>> 0;
  const nextSplitMix32 = (): number => {
    smState = (smState + 0x9e3779b9) >>> 0;
    let z = smState;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };

  let s0 = nextSplitMix32();
  let s1 = nextSplitMix32();
  let s2 = nextSplitMix32();
  let s3 = nextSplitMix32();
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 1;
  }

  return (): number => {
    const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;

    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl32(s3, 11);

    return (result + 0.5) / 4294967296;
  };
}

/**
 * Complementary error function erfc(x) accurate to ~15 significant digits.
 * Uses positive-term power series for |x| < 1.5 and Lentz continued fraction for |x| >= 1.5.
 */
function erfc(x: number): number {
  if (x < 0) {
    return 2.0 - erfc(-x);
  }
  if (x === 0) {
    return 1.0;
  }
  if (x >= 27.0) {
    return 0.0;
  }
  if (x < 1.5) {
    const twoX2 = 2.0 * x * x;
    let term = x;
    let sum = x;
    for (let n = 1; n <= 40; n++) {
      term *= twoX2 / (2 * n + 1);
      sum += term;
      if (term <= sum * 1e-16) {
        break;
      }
    }
    const erfVal = (2.0 / SQRT_PI) * Math.exp(-x * x) * sum;
    return Math.max(0.0, 1.0 - erfVal);
  }

  // Legendre continued fraction for x >= 1.5: erfc(x) = exp(-x^2) / (sqrt(pi) * D)
  // where D = x + (1/2) / (x + 1 / (x + (3/2) / (x + ...)))
  const FPMIN = 1e-300;
  let f = x;
  let c = f;
  let d = 0.0;
  for (let m = 1; m <= 80; m++) {
    const a = 0.5 * m;
    d = x + a * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = x + a / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1.0 / d;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1.0) < 1e-15) {
      break;
    }
  }
  return Math.exp(-x * x) / (SQRT_PI * f);
}

/**
 * Standard normal cumulative distribution function Phi(z).
 */
export function standardNormalCdf(z: number): number {
  return 0.5 * erfc(-z / SQRT2);
}

/**
 * Peter J. Acklam's rational approximation to the standard normal quantile Phi^(-1)(p),
 * relative error < 1.15e-9 across (0, 1).
 */
function acklamStandardNormalQuantile(p: number): number {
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
  const pHigh = 1.0 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2.0 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1.0)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1.0)
    );
  }
  const q = Math.sqrt(-2.0 * Math.log(1.0 - p));
  return (
    -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1.0)
  );
}

/**
 * Full double-precision two-sided standard normal critical value z_{1 - (1 - p)/2}.
 */
export function normalCriticalTwoSided(confidenceLevel = 0.95): number {
  if (
    !Number.isFinite(confidenceLevel) ||
    confidenceLevel <= 0 ||
    confidenceLevel >= 1
  ) {
    throw new RangeError(
      `confidenceLevel must be strictly in (0, 1), received ${confidenceLevel}.`,
    );
  }
  const tailProb = 0.5 * (1.0 - confidenceLevel);
  let z = -acklamStandardNormalQuantile(tailProb);
  // Halley refinement on 0.5 * erfc(z / sqrt(2)) = tailProb for ~15-digit accuracy
  const err = 0.5 * erfc(z / SQRT2) - tailProb;
  const pdf = Math.exp(-0.5 * z * z) / SQRT_2PI;
  if (pdf > 0) {
    const ratio = err / pdf;
    z += ratio / (1.0 - 0.5 * z * ratio);
  }
  return z;
}

function logGamma(z: number): number {
  if (z < 0.5) {
    return (
      Math.log(Math.PI) -
      Math.log(Math.sin(Math.PI * z)) -
      logGamma(1.0 - z)
    );
  }
  const zMinus1 = z - 1.0;
  let sum = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    sum += LANCZOS_COEFFS[i] / (zMinus1 + i);
  }
  const t = zMinus1 + 7.5;
  return (
    0.5 * Math.log(2.0 * Math.PI) +
    (zMinus1 + 0.5) * Math.log(t) -
    t +
    Math.log(sum)
  );
}

function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const FPMIN = 1e-300;
  const EPS = 3e-15;
  const qab = a + b;
  const qap = a + 1.0;
  const qam = a - 1.0;
  let c = 1.0;
  let d = 1.0 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1.0 / d;
  let h = d;

  const maxIter = Math.max(1000, Math.ceil(2.0 * qab + 500));
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1.0 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1.0 / d;
    h *= d * c;

    aa = -((a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1.0 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1.0 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1.0) < EPS) {
      break;
    }
  }
  return h;
}

/**
 * Regularized incomplete beta function I_x(a, b) for x in [0, 1] and a > 0, b > 0.
 */
export function regularizedIncompleteBeta(
  x: number,
  a: number,
  b: number,
): number {
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
    throw new RangeError("Beta shape parameters a and b must be positive finite numbers.");
  }
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new RangeError(`x must be in [0, 1], received ${x}.`);
  }
  if (x === 0) return 0.0;
  if (x === 1) return 1.0;

  const lnB = logBeta(a, b);
  const bt = Math.exp(a * Math.log(x) + b * Math.log(1.0 - x) - lnB);
  if (x < (a + 1.0) / (a + b + 2.0)) {
    return (bt * betaContinuedFraction(a, b, x)) / a;
  }
  return 1.0 - (bt * betaContinuedFraction(b, a, 1.0 - x)) / b;
}

/**
 * Exact two-sided Student-t critical value t_{1 - (1 - p)/2}(df) for continuous df > 0
 * or df = Infinity (returning the exact standard normal quantile).
 */
export function studentTCriticalTwoSided(
  df: number,
  confidenceLevel = 0.95,
): number {
  if (Number.isNaN(df) || df <= 0) {
    throw new RangeError(`Degrees of freedom df must be > 0, received ${df}.`);
  }
  const z = normalCriticalTwoSided(confidenceLevel);
  if (!Number.isFinite(df)) {
    return z;
  }

  // Abramowitz & Stegun 26.7.5 4-term Cornish-Fisher asymptotic expansion
  // (accurate to < 1e-15 for df > 1e4 and provides an excellent seed for smaller df)
  const z2 = z * z;
  const z3 = z2 * z;
  const z5 = z3 * z2;
  const z7 = z5 * z2;
  const z9 = z7 * z2;
  const g1 = 0.25 * (z3 + z);
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  const g4 = (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / 92160;
  const tAsymptotic =
    z + g1 / df + g2 / (df * df) + g3 / (df * df * df) + g4 / (df * df * df * df);

  if (df > 1e4) {
    return tAsymptotic;
  }

  const alpha = 1.0 - confidenceLevel;
  if (Math.abs(df - 1.0) <= 1e-15) {
    return Math.tan(0.5 * Math.PI * confidenceLevel);
  }
  if (Math.abs(df - 2.0) <= 1e-15) {
    return confidenceLevel / Math.sqrt(0.5 * alpha * (1.0 + confidenceLevel));
  }

  // Solve I_x(df/2, 1/2) = alpha for x = df / (df + t^2) in (0, 1) via safeguarded Halley/Newton
  const a = 0.5 * df;
  const b = 0.5;
  const lnB = logBeta(a, b);
  const tInit = df >= 2 ? Math.max(z, tAsymptotic) : Math.max(z, 1.0 / Math.sqrt(df));
  let x = df / (df + tInit * tInit);
  let low = 0.0;
  let high = 1.0;

  for (let iter = 0; iter < 50; iter++) {
    const fx = regularizedIncompleteBeta(x, a, b) - alpha;
    if (Math.abs(fx) <= 1e-15 * alpha) {
      break;
    }
    if (fx < 0) {
      low = x;
    } else {
      high = x;
    }

    const pdf = Math.exp((a - 1.0) * Math.log(x) + (b - 1.0) * Math.log(1.0 - x) - lnB);
    if (pdf <= 0 || !Number.isFinite(pdf)) {
      x = 0.5 * (low + high);
      continue;
    }
    const newtonStep = fx / pdf;
    // f''(x) / f'(x) = (a - 1)/x - (b - 1)/(1 - x)
    const logDeriv = (a - 1.0) / x - (b - 1.0) / (1.0 - x);
    const halleyDenom = 1.0 - 0.5 * newtonStep * logDeriv;
    const step =
      Math.abs(halleyDenom) > 0.2 ? newtonStep / halleyDenom : newtonStep;
    if (!Number.isFinite(step)) {
      x = 0.5 * (low + high);
      continue;
    }
    if (Math.abs(step) <= 1e-15 * x) {
      break;
    }
    const candidate = x - step;
    if (candidate === x) {
      break;
    }

    if (candidate > low && candidate < high) {
      x = candidate;
    } else {
      x = 0.5 * (low + high);
    }
  }

  return Math.sqrt(df * (1.0 / x - 1.0));
}

/**
 * Resolves a component's standard uncertainty u(x_i), semi-range half-width a_i,
 * distribution divisor, and degrees of freedom nu_i according to ISO GUM Type A/B rules.
 */
export function resolveComponentStandardUncertainty(
  component: GumUncertaintyComponent,
): ResolvedComponentUncertainty {
  const name = component.name?.trim();
  if (!name) {
    throw new Error("Each GUM uncertainty component must have a non-empty name.");
  }
  if (!Number.isFinite(component.value)) {
    throw new RangeError(`Component "${name}" nominal value must be a finite number.`);
  }

  const distribution: UncertaintyDistribution =
    component.distribution ?? "gaussian";
  if (!VALID_DISTRIBUTIONS.has(distribution)) {
    throw new Error(
      `Component "${name}" has unsupported distribution "${String(distribution)}".`,
    );
  }

  const df = component.df ?? Infinity;
  if (Number.isNaN(df) || df <= 0) {
    throw new RangeError(
      `Component "${name}" degrees of freedom df must be > 0 (or Infinity), received ${df}.`,
    );
  }

  const hasStd = component.standardUncertainty !== undefined;
  const hasHalfWidth = component.halfWidth !== undefined;
  const hasExpanded = component.expandedUncertainty !== undefined;

  if (!hasStd && !hasHalfWidth && !hasExpanded) {
    throw new Error(
      `Component "${name}" must specify standardUncertainty, halfWidth, or expandedUncertainty.`,
    );
  }

  if (hasStd && (!Number.isFinite(component.standardUncertainty!) || component.standardUncertainty! < 0)) {
    throw new RangeError(
      `Component "${name}" standardUncertainty must be a finite number >= 0.`,
    );
  }
  if (hasHalfWidth && (!Number.isFinite(component.halfWidth!) || component.halfWidth! < 0)) {
    throw new RangeError(
      `Component "${name}" halfWidth must be a finite number >= 0.`,
    );
  }
  if (hasExpanded && (!Number.isFinite(component.expandedUncertainty!) || component.expandedUncertainty! < 0)) {
    throw new RangeError(
      `Component "${name}" expandedUncertainty must be a finite number >= 0.`,
    );
  }

  const distDivisor =
    distribution === "rectangular"
      ? SQRT3
      : distribution === "triangular"
        ? SQRT6
        : distribution === "u_shaped"
          ? SQRT2
          : 1.0;

  if (distribution === "gaussian") {
    if (hasStd) {
      const u = component.standardUncertainty!;
      if (hasExpanded) {
        const k = component.coverageFactor ?? 2.0;
        if (!Number.isFinite(k) || k <= 0) {
          throw new RangeError(`Component "${name}" coverageFactor must be > 0.`);
        }
        const uFromExp = component.expandedUncertainty! / k;
        if (Math.abs(u - uFromExp) > 1e-7 * Math.max(1.0, u)) {
          throw new Error(
            `Component "${name}" has inconsistent standardUncertainty (${u}) and expandedUncertainty/coverageFactor (${uFromExp}).`,
          );
        }
      }
      return {
        distribution,
        standardUncertainty: u,
        halfWidth: component.halfWidth,
        divisor: 1.0,
        df,
      };
    }

    if (hasExpanded) {
      const k = component.coverageFactor ?? 2.0;
      if (!Number.isFinite(k) || k <= 0) {
        throw new RangeError(`Component "${name}" coverageFactor must be > 0.`);
      }
      return {
        distribution,
        standardUncertainty: component.expandedUncertainty! / k,
        halfWidth: component.expandedUncertainty!,
        divisor: k,
        df,
      };
    }

    // halfWidth provided on gaussian requires an explicit coverageFactor
    if (component.coverageFactor === undefined) {
      throw new Error(
        `Gaussian component "${name}" with halfWidth requires coverageFactor (or pass standardUncertainty directly).`,
      );
    }
    if (!Number.isFinite(component.coverageFactor) || component.coverageFactor <= 0) {
      throw new RangeError(`Component "${name}" coverageFactor must be > 0.`);
    }
    return {
      distribution,
      standardUncertainty: component.halfWidth! / component.coverageFactor,
      halfWidth: component.halfWidth!,
      divisor: component.coverageFactor,
      df,
    };
  }

  // Bounded symmetric distributions: rectangular, triangular, u_shaped
  if (hasStd && hasHalfWidth) {
    const uExpected = component.halfWidth! / distDivisor;
    if (
      Math.abs(component.standardUncertainty! - uExpected) >
      1e-7 * Math.max(1.0, component.standardUncertainty!)
    ) {
      throw new Error(
        `Component "${name}" (${distribution}) has inconsistent standardUncertainty (${component.standardUncertainty}) and halfWidth (${component.halfWidth}; expected u = ${uExpected}).`,
      );
    }
    return {
      distribution,
      standardUncertainty: component.standardUncertainty!,
      halfWidth: component.halfWidth!,
      divisor: distDivisor,
      df,
    };
  }

  if (hasHalfWidth) {
    return {
      distribution,
      standardUncertainty: component.halfWidth! / distDivisor,
      halfWidth: component.halfWidth!,
      divisor: distDivisor,
      df,
    };
  }

  if (hasStd) {
    const u = component.standardUncertainty!;
    return {
      distribution,
      standardUncertainty: u,
      halfWidth: u * distDivisor,
      divisor: distDivisor,
      df,
    };
  }

  // expandedUncertainty provided for bounded distribution
  const k = component.coverageFactor ?? distDivisor;
  if (!Number.isFinite(k) || k <= 0) {
    throw new RangeError(`Component "${name}" coverageFactor must be > 0.`);
  }
  const u = component.expandedUncertainty! / k;
  return {
    distribution,
    standardUncertainty: u,
    halfWidth: u * distDivisor,
    divisor: k,
    df,
  };
}

/**
 * Computes numerical partial derivatives c_i = df/dx_i at nominal x using
 * scale-invariant 4th-order Richardson extrapolation ("richardson4"),
 * 2nd-order central difference ("central"), or ISO GUM 5.1.3 u-step ("gum_u_step").
 */
export function computeFiniteDifferenceGradient(
  model: (values: ReadonlyArray<number>) => number,
  x: ReadonlyArray<number>,
  options?: {
    readonly method?: FiniteDifferenceMethod;
    readonly relativeStep?: number;
    readonly standardUncertainties?: ReadonlyArray<number>;
  },
): number[] {
  const method = options?.method ?? "richardson4";
  const relStep =
    options?.relativeStep ?? (method === "richardson4" ? 1e-4 : 1e-5);
  if (!Number.isFinite(relStep) || relStep <= 0 || relStep >= 0.5) {
    throw new RangeError(
      `finiteDifferenceRelativeStep must be in (0, 0.5), received ${relStep}.`,
    );
  }

  const n = x.length;
  const work = Array.from(x);
  const grad = new Array<number>(n);

  const evalShifted = (idx: number, shiftedVal: number): number => {
    const orig = work[idx];
    work[idx] = shiftedVal;
    const y = model(work);
    work[idx] = orig;
    return y;
  };

  for (let i = 0; i < n; i++) {
    const xi = x[i];
    const ui = options?.standardUncertainties?.[i] ?? 0;
    const absX = Math.abs(xi);
    // Snap step to an exact power of 2 so h, 2*h, and xi +/- h incur zero binary mantissa drift
    const baseScale = absX > 0 ? absX : 1.0;
    const defaultStep = Math.pow(2, Math.round(Math.log2(relStep * baseScale)));

    if (method === "gum_u_step" && ui > 0) {
      const fPlus = evalShifted(i, xi + ui);
      const fMinus = evalShifted(i, xi - ui);
      if (Number.isFinite(fPlus) && Number.isFinite(fMinus)) {
        grad[i] = (fPlus - fMinus) / (2.0 * ui);
        continue;
      }
    }

    const h = defaultStep;
    if (method === "richardson4") {
      const fp1 = evalShifted(i, xi + h);
      const fm1 = evalShifted(i, xi - h);
      const fp2 = evalShifted(i, xi + 2.0 * h);
      const fm2 = evalShifted(i, xi - 2.0 * h);
      if (
        Number.isFinite(fp1) &&
        Number.isFinite(fm1) &&
        Number.isFinite(fp2) &&
        Number.isFinite(fm2)
      ) {
        grad[i] = (-fp2 + 8.0 * fp1 - 8.0 * fm1 + fm2) / (12.0 * h);
        continue;
      }
    }

    // 2-point central difference with one-sided boundary fallback
    const fp = evalShifted(i, xi + h);
    const fm = evalShifted(i, xi - h);
    if (Number.isFinite(fp) && Number.isFinite(fm)) {
      grad[i] = (fp - fm) / (2.0 * h);
    } else if (Number.isFinite(fp)) {
      const f0 = model(x);
      grad[i] = (fp - f0) / h;
    } else if (Number.isFinite(fm)) {
      const f0 = model(x);
      grad[i] = (f0 - fm) / h;
    } else {
      throw new Error(
        `Measurement model returned non-finite values when differentiating component index ${i} around x = ${xi}.`,
      );
    }
  }

  return grad;
}

/**
 * Cyclic Jacobi eigensolver for a real symmetric N x N matrix.
 * Used to verify positive semi-definiteness of correlation matrices and factor singular PSD matrices.
 */
function jacobiSymmetricEigen(matrix: ReadonlyArray<ReadonlyArray<number>>): {
  eigenvalues: number[];
  eigenvectors: number[][];
} {
  const n = matrix.length;
  const a: number[][] = matrix.map((row) => Array.from(row));
  const v: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1.0 : 0.0)),
  );

  for (let sweep = 0; sweep < 60; sweep++) {
    let offDiagNormSq = 0.0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        offDiagNormSq += a[p][q] * a[p][q];
      }
    }
    if (offDiagNormSq <= 1e-30) {
      break;
    }

    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p][q];
        if (Math.abs(apq) <= 1e-16) {
          continue;
        }
        const app = a[p][p];
        const aqq = a[q][q];
        const tau = (aqq - app) / (2.0 * apq);
        const t =
          tau >= 0
            ? 1.0 / (tau + Math.hypot(1.0, tau))
            : -1.0 / (-tau + Math.hypot(1.0, tau));
        const c = 1.0 / Math.hypot(1.0, t);
        const s = t * c;

        a[p][p] = app - t * apq;
        a[q][q] = aqq + t * apq;
        a[p][q] = 0.0;
        a[q][p] = 0.0;

        for (let r = 0; r < n; r++) {
          if (r !== p && r !== q) {
            const arp = a[r][p];
            const arq = a[r][q];
            a[r][p] = c * arp - s * arq;
            a[p][r] = a[r][p];
            a[r][q] = s * arp + c * arq;
            a[q][r] = a[r][q];
          }
          const vrp = v[r][p];
          const vrq = v[r][q];
          v[r][p] = c * vrp - s * vrq;
          v[r][q] = s * vrp + c * vrq;
        }
      }
    }
  }

  return {
    eigenvalues: Array.from({ length: n }, (_, i) => a[i][i]),
    eigenvectors: v,
  };
}

/**
 * Validates an N x N correlation matrix and computes factor L such that L * L^T = R.
 */
function validateAndFactorCorrelationMatrix(
  rawMatrix: ReadonlyArray<ReadonlyArray<number>>,
  n: number,
): {
  matrix: number[][];
  factor: number[][];
  isCorrelated: boolean;
} {
  if (rawMatrix.length !== n) {
    throw new Error(
      `Correlation matrix dimension (${rawMatrix.length}) must match number of components (${n}).`,
    );
  }

  const sym: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  let isCorrelated = false;

  for (let i = 0; i < n; i++) {
    const row = rawMatrix[i];
    if (!row || row.length !== n) {
      throw new Error(
        `Correlation matrix row ${i} must have length ${n}.`,
      );
    }
    for (let j = 0; j < n; j++) {
      const val = row[j];
      if (!Number.isFinite(val)) {
        throw new RangeError(
          `Correlation matrix entry [${i}][${j}] must be finite.`,
        );
      }
      if (i === j) {
        if (Math.abs(val - 1.0) > 1e-8) {
          throw new RangeError(
            `Correlation matrix diagonal entry [${i}][${i}] must equal 1, received ${val}.`,
          );
        }
        sym[i][i] = 1.0;
      } else {
        if (val < -1.0 - 1e-10 || val > 1.0 + 1e-10) {
          throw new RangeError(
            `Correlation coefficient r[${i}][${j}] = ${val} must lie in [-1, 1].`,
          );
        }
        const mirror = rawMatrix[j]?.[i];
        if (!Number.isFinite(mirror) || Math.abs(val - mirror) > 1e-8) {
          throw new Error(
            `Correlation matrix must be symmetric: r[${i}][${j}] (${val}) !== r[${j}][${i}] (${mirror}).`,
          );
        }
        const clamped = Math.max(-1.0, Math.min(1.0, 0.5 * (val + mirror)));
        sym[i][j] = clamped;
        if (Math.abs(clamped) > 0) {
          isCorrelated = true;
        }
      }
    }
  }

  if (!isCorrelated) {
    const identity = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (__, j) => (i === j ? 1.0 : 0.0)),
    );
    return { matrix: sym, factor: identity, isCorrelated: false };
  }

  const { eigenvalues, eigenvectors } = jacobiSymmetricEigen(sym);
  const minEig = Math.min(...eigenvalues);
  if (minEig < -1e-8) {
    throw new RangeError(
      `Correlation matrix must be positive semi-definite (minimum eigenvalue = ${minEig.toExponential(4)} < 0).`,
    );
  }

  // Prefer lower-triangular Cholesky when strictly positive definite
  if (minEig > 1e-10) {
    const chol: number[][] = Array.from({ length: n }, () =>
      new Array<number>(n).fill(0),
    );
    let choleskyOk = true;
    for (let i = 0; i < n && choleskyOk; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = sym[i][j];
        for (let k = 0; k < j; k++) {
          sum -= chol[i][k] * chol[j][k];
        }
        if (i === j) {
          if (sum <= 0) {
            choleskyOk = false;
            break;
          }
          chol[i][i] = Math.sqrt(sum);
        } else {
          chol[i][j] = sum / chol[j][j];
        }
      }
    }
    if (choleskyOk) {
      return { matrix: sym, factor: chol, isCorrelated: true };
    }
  }

  // Eigen-square-root factor L = V * diag(sqrt(max(lambda, 0))) for singular PSD matrices
  const factor: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, k) =>
      eigenvectors[i][k] * Math.sqrt(Math.max(0.0, eigenvalues[k])),
    ),
  );
  return { matrix: sym, factor, isCorrelated: true };
}

function sampleNonGaussianFromUniform(
  x0: number,
  halfWidth: number,
  distribution: UncertaintyDistribution,
  u: number,
): number {
  if (halfWidth === 0) {
    return x0;
  }
  if (distribution === "rectangular") {
    return x0 + halfWidth * (2.0 * u - 1.0);
  }
  if (distribution === "triangular") {
    return u < 0.5
      ? x0 - halfWidth * (1.0 - Math.sqrt(2.0 * u))
      : x0 + halfWidth * (1.0 - Math.sqrt(2.0 * (1.0 - u)));
  }
  // u_shaped (arcsine)
  return x0 - halfWidth * Math.cos(Math.PI * u);
}

/**
 * Computes JCGM 101:2008 Clause 8.2 numerical tolerance delta for n_dig significant digits of u_c.
 */
function computeJcgm101ToleranceDelta(uc: number, significantDigits: number): number {
  if (uc <= 0 || !Number.isFinite(uc)) {
    return 0.0;
  }
  const nDig = Math.max(1, Math.min(6, Math.trunc(significantDigits)));
  const exponent = Math.floor(Math.log10(uc));
  return 0.5 * Math.pow(10, exponent - nDig + 1);
}

function computeQuantileSorted(sorted: Float64Array, p: number): number {
  const m = sorted.length;
  if (m === 1) return sorted[0];
  const pos = p * (m - 1);
  const idx = Math.floor(pos);
  const frac = pos - idx;
  if (idx >= m - 1) return sorted[m - 1];
  return sorted[idx] + frac * (sorted[idx + 1] - sorted[idx]);
}

function runSeededMonteCarloPropagation(params: {
  readonly nominalValues: ReadonlyArray<number>;
  readonly resolved: ReadonlyArray<ResolvedComponentUncertainty>;
  readonly sensitivities: ReadonlyArray<number>;
  readonly measurandValue: number;
  readonly model?: (values: ReadonlyArray<number>) => number;
  readonly isCorrelated: boolean;
  readonly correlationFactor: ReadonlyArray<ReadonlyArray<number>>;
  readonly confidenceLevel: number;
  readonly gumCoverageInterval: readonly [number, number];
  readonly gumUc: number;
  readonly options?: MonteCarloPropagationOptions;
}): GumMonteCarloSummary {
  const trials = params.options?.trials ?? 20_000;
  if (!Number.isInteger(trials) || trials < 100) {
    throw new RangeError(
      `Monte Carlo trials must be an integer >= 100, received ${trials}.`,
    );
  }
  const seed = params.options?.seed ?? 42;
  const sigDigits = params.options?.validationSignificantDigits ?? 2;
  const rng = createSeededRng(seed);

  const n = params.nominalValues.length;
  const xSample = new Array<number>(n);
  const zIndep = new Array<number>(n);
  const outputs = new Float64Array(trials);
  const { nominalValues, resolved, sensitivities, measurandValue, model } = params;

  let sumY = 0.0;

  for (let m = 0; m < trials; m++) {
    if (!params.isCorrelated) {
      for (let i = 0; i < n; i++) {
        const comp = resolved[i];
        const u = rng();
        if (comp.standardUncertainty === 0) {
          xSample[i] = nominalValues[i];
        } else if (comp.distribution === "gaussian") {
          xSample[i] =
            nominalValues[i] +
            comp.standardUncertainty * acklamStandardNormalQuantile(u);
        } else {
          xSample[i] = sampleNonGaussianFromUniform(
            nominalValues[i],
            comp.halfWidth ?? 0,
            comp.distribution,
            u,
          );
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        zIndep[i] = acklamStandardNormalQuantile(rng());
      }
      for (let i = 0; i < n; i++) {
        const comp = resolved[i];
        if (comp.standardUncertainty === 0) {
          xSample[i] = nominalValues[i];
          continue;
        }
        let wi = 0.0;
        const factorRow = params.correlationFactor[i];
        for (let k = 0; k < n; k++) {
          wi += factorRow[k] * zIndep[k];
        }
        if (comp.distribution === "gaussian") {
          xSample[i] = nominalValues[i] + comp.standardUncertainty * wi;
        } else {
          const ui = Math.min(1.0 - 1e-15, Math.max(1e-15, standardNormalCdf(wi)));
          xSample[i] = sampleNonGaussianFromUniform(
            nominalValues[i],
            comp.halfWidth ?? 0,
            comp.distribution,
            ui,
          );
        }
      }
    }

    let ym: number;
    if (model) {
      ym = model(xSample);
      if (!Number.isFinite(ym)) {
        throw new Error(
          `Measurement model produced non-finite value (${ym}) during Monte Carlo trial ${m}.`,
        );
      }
    } else {
      ym = measurandValue;
      for (let i = 0; i < n; i++) {
        ym += sensitivities[i] * (xSample[i] - nominalValues[i]);
      }
    }

    outputs[m] = ym;
    sumY += ym;
  }

  const mean = sumY / trials;
  let m2 = 0.0;
  let m3 = 0.0;
  let m4 = 0.0;
  for (let m = 0; m < trials; m++) {
    const d = outputs[m] - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }

  const sampleVariance = m2 / (trials - 1);
  const mcStd = Math.sqrt(Math.max(0.0, sampleVariance));
  const popVar = m2 / trials;
  const popStd = Math.sqrt(Math.max(0.0, popVar));
  const skewness = popStd > 0 ? m3 / trials / (popStd * popStd * popStd) : 0.0;
  const excessKurtosis =
    popVar > 0 ? m4 / trials / (popVar * popVar) - 3.0 : 0.0;

  outputs.sort();
  const median = computeQuantileSorted(outputs, 0.5);
  const alpha = 1.0 - params.confidenceLevel;
  const eqLower = computeQuantileSorted(outputs, 0.5 * alpha);
  const eqUpper = computeQuantileSorted(outputs, 1.0 - 0.5 * alpha);
  const equalTailedInterval: readonly [number, number] = [eqLower, eqUpper];
  const equalTailedHalfWidth = 0.5 * (eqUpper - eqLower);

  // JCGM 101 Clause 7.7.4 shortest coverage interval
  const spanCount = Math.max(
    1,
    Math.min(trials - 1, Math.round(params.confidenceLevel * trials)),
  );
  let bestStart = 0;
  let bestWidth = outputs[spanCount] - outputs[0];
  for (let r = 1; r + spanCount < trials; r++) {
    const width = outputs[r + spanCount] - outputs[r];
    if (width < bestWidth) {
      bestWidth = width;
      bestStart = r;
    }
  }
  const shortestInterval: readonly [number, number] = [
    outputs[bestStart],
    outputs[bestStart + spanCount],
  ];
  const shortestHalfWidth = 0.5 * bestWidth;

  const delta = computeJcgm101ToleranceDelta(
    params.gumUc > 0 ? params.gumUc : mcStd,
    sigDigits,
  );
  const dLow = Math.abs(params.gumCoverageInterval[0] - shortestInterval[0]);
  const dHigh = Math.abs(params.gumCoverageInterval[1] - shortestInterval[1]);
  const maxDev = Math.max(dLow, dHigh);

  return {
    trials,
    seed,
    confidenceLevel: params.confidenceLevel,
    mean,
    standardUncertainty: mcStd,
    median,
    skewness,
    excessKurtosis,
    nonlinearityBias: mean - measurandValue,
    equalTailedInterval,
    equalTailedHalfWidth,
    shortestInterval,
    shortestHalfWidth,
    jcgm101ToleranceDelta: delta,
    gumEndpointMaxDeviation: maxDev,
    isGumValidatedByMonteCarlo: maxDev <= delta,
  };
}

/**
 * Propagates measurement uncertainties per ISO/IEC Guide 98-3 (GUM) and JCGM 101:2008.
 */
export function propagateIsoGumUncertainty(
  input: IsoGumPropagationInput,
): IsoGumPropagationResult {
  const { components } = input;
  if (!components || components.length === 0) {
    throw new Error("At least one uncertainty component is required.");
  }

  const confidenceLevel = input.confidenceLevel ?? 0.95;
  if (
    !Number.isFinite(confidenceLevel) ||
    confidenceLevel <= 0 ||
    confidenceLevel >= 1
  ) {
    throw new RangeError(
      `confidenceLevel must lie strictly in (0, 1), received ${confidenceLevel}.`,
    );
  }

  const n = components.length;
  const resolved = components.map(resolveComponentStandardUncertainty);
  const nominalValues = components.map((c) => c.value);
  const stdUncertainties = resolved.map((r) => r.standardUncertainty);

  // Resolve sensitivity coefficients c_i = df/dx_i
  let sensitivities: number[];
  let sensitivitySources: Array<"analytical" | "finite_difference">;

  if (input.sensitivityCoefficients !== undefined) {
    if (input.sensitivityCoefficients.length !== n) {
      throw new Error(
        `sensitivityCoefficients length (${input.sensitivityCoefficients.length}) must match components length (${n}).`,
      );
    }
    sensitivities = Array.from(input.sensitivityCoefficients);
    sensitivitySources = new Array<"analytical">(n).fill("analytical");
  } else if (input.analyticalGradient !== undefined) {
    const grad = input.analyticalGradient(nominalValues);
    if (grad.length !== n) {
      throw new Error(
        `analyticalGradient returned ${grad.length} entries, expected ${n}.`,
      );
    }
    sensitivities = Array.from(grad);
    sensitivitySources = new Array<"analytical">(n).fill("analytical");
  } else {
    const allExplicitOnComponents = components.every(
      (c) => c.sensitivityCoefficient !== undefined,
    );
    if (allExplicitOnComponents) {
      sensitivities = components.map((c) => c.sensitivityCoefficient!);
      sensitivitySources = new Array<"analytical">(n).fill("analytical");
    } else {
      if (!input.model) {
        throw new Error(
          "Either `model`, `sensitivityCoefficients`, `analyticalGradient`, or per-component `sensitivityCoefficient` must be provided.",
        );
      }
      const fdGrad = computeFiniteDifferenceGradient(input.model, nominalValues, {
        method: input.finiteDifferenceMethod,
        relativeStep: input.finiteDifferenceRelativeStep,
        standardUncertainties: stdUncertainties,
      });
      sensitivities = components.map(
        (c, i) => c.sensitivityCoefficient ?? fdGrad[i],
      );
      sensitivitySources = components.map((c) =>
        c.sensitivityCoefficient !== undefined
          ? "analytical"
          : "finite_difference",
      );
    }
  }

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(sensitivities[i])) {
      throw new RangeError(
        `Sensitivity coefficient c[${i}] for "${components[i].name}" must be finite, received ${sensitivities[i]}.`,
      );
    }
  }

  // Resolve nominal measurand estimate y
  let measurandValue: number;
  if (input.measurandValue !== undefined) {
    if (!Number.isFinite(input.measurandValue)) {
      throw new RangeError("measurandValue must be a finite number.");
    }
    measurandValue = input.measurandValue;
  } else if (input.model) {
    measurandValue = input.model(nominalValues);
    if (!Number.isFinite(measurandValue)) {
      throw new Error(
        `Measurement model returned non-finite measurand estimate (${measurandValue}) at nominal x.`,
      );
    }
  } else {
    measurandValue = 0.0;
    for (let i = 0; i < n; i++) {
      measurandValue += sensitivities[i] * nominalValues[i];
    }
  }

  // Validate correlation matrix R
  const corrInfo = input.correlationMatrix
    ? validateAndFactorCorrelationMatrix(input.correlationMatrix, n)
    : {
        matrix: Array.from({ length: n }, (_, i) =>
          Array.from({ length: n }, (__, j) => (i === j ? 1.0 : 0.0)),
        ),
        factor: Array.from({ length: n }, (_, i) =>
          Array.from({ length: n }, (__, j) => (i === j ? 1.0 : 0.0)),
        ),
        isCorrelated: false,
      };

  const warnings: string[] = [];

  // ISO GUM Eq. (13) / (16): combined variance u_c^2(y)
  const signedContribs = sensitivities.map((ci, i) => ci * stdUncertainties[i]);
  const selfVariances = signedContribs.map((gi) => gi * gi);
  let uncorrelatedVarianceSum = 0.0;
  for (let i = 0; i < n; i++) {
    uncorrelatedVarianceSum += selfVariances[i];
  }

  const covContribs = new Array<number>(n).fill(0.0);
  let covarianceTerm = 0.0;
  if (corrInfo.isCorrelated) {
    for (let i = 0; i < n; i++) {
      let rowCov = 0.0;
      for (let j = 0; j < n; j++) {
        if (i !== j) {
          rowCov += signedContribs[i] * signedContribs[j] * corrInfo.matrix[i][j];
        }
      }
      covContribs[i] = rowCov;
      covarianceTerm += rowCov;
    }
  }

  const rawCombinedVariance = uncorrelatedVarianceSum + covarianceTerm;
  const combinedVariance =
    rawCombinedVariance < 0 && rawCombinedVariance > -1e-14 * Math.max(1.0, uncorrelatedVarianceSum)
      ? 0.0
      : Math.max(0.0, rawCombinedVariance);
  const uc = Math.sqrt(combinedVariance);

  // Welch-Satterthwaite Eq. (G.2b): df_eff = u_c^4 / sum_i ((c_i * u_i)^4 / df_i)
  let wsDenom = 0.0;
  let hasFiniteDfActive = false;
  for (let i = 0; i < n; i++) {
    const dfi = resolved[i].df;
    const vi = selfVariances[i];
    if (vi > 0 && Number.isFinite(dfi)) {
      hasFiniteDfActive = true;
      wsDenom += (vi * vi) / dfi;
    }
  }

  if (corrInfo.isCorrelated && hasFiniteDfActive) {
    warnings.push(
      "ISO GUM Annex G.2.2 note: Welch-Satterthwaite effective degrees of freedom assumes uncorrelated input estimates; interpret df_eff with caution under correlation.",
    );
  }

  let dfEff: number;
  if (uc === 0 || wsDenom === 0) {
    dfEff = Infinity;
  } else {
    dfEff = Math.max(1.0, (combinedVariance * combinedVariance) / wsDenom);
  }
  const dfEffTruncated = Number.isFinite(dfEff) ? Math.max(1, Math.floor(dfEff)) : Infinity;
  const dfForLookup = input.truncateDfEffForCoverageFactor ? dfEffTruncated : dfEff;

  const coverageFactor = studentTCriticalTwoSided(dfForLookup, confidenceLevel);
  const expandedUncertainty = coverageFactor * uc;
  const coverageInterval: readonly [number, number] = [
    measurandValue - expandedUncertainty,
    measurandValue + expandedUncertainty,
  ];

  const k95 =
    Math.abs(confidenceLevel - 0.95) <= 1e-15
      ? coverageFactor
      : studentTCriticalTwoSided(dfForLookup, 0.95);
  const U95 = k95 * uc;
  const interval95: readonly [number, number] = [
    measurandValue - U95,
    measurandValue + U95,
  ];

  // Assemble variance contribution budget
  let dominantContributor: string | undefined;
  let maxAbsContribution = -1.0;

  const budget: GumBudgetRow[] = components.map((comp, i) => {
    const res = resolved[i];
    const ci = sensitivities[i];
    const gi = signedContribs[i];
    const selfVar = selfVariances[i];
    const covVar = covContribs[i];
    const totalVar = selfVar + covVar;
    const pctVar = combinedVariance > 0 ? (totalVar / combinedVariance) * 100.0 : 0.0;
    const pctSelf =
      uncorrelatedVarianceSum > 0
        ? (selfVar / uncorrelatedVarianceSum) * 100.0
        : 0.0;

    if (totalVar > 0 && Math.abs(totalVar) > maxAbsContribution) {
      maxAbsContribution = Math.abs(totalVar);
      dominantContributor = comp.name;
    } else if (maxAbsContribution <= 0 && selfVar > 0 && selfVar > maxAbsContribution) {
      maxAbsContribution = selfVar;
      dominantContributor = comp.name;
    }

    return {
      index: i + 1,
      name: comp.name,
      unit: comp.unit,
      value: comp.value,
      distribution: res.distribution,
      standardUncertainty: res.standardUncertainty,
      halfWidth: res.halfWidth,
      divisor: res.divisor,
      df: res.df,
      sensitivityCoefficient: ci,
      sensitivitySource: sensitivitySources[i],
      uncertaintyContribution: Math.abs(gi),
      signedUncertaintyContribution: gi,
      selfVariance: selfVar,
      covarianceContribution: covVar,
      varianceContribution: totalVar,
      percentVarianceContribution: pctVar,
      percentSelfVarianceShare: pctSelf,
    };
  });

  // Seeded JCGM 101 Monte Carlo propagation
  const mcEnabled = input.monteCarlo?.enabled ?? true;
  let monteCarlo: GumMonteCarloSummary | undefined;
  if (mcEnabled) {
    monteCarlo = runSeededMonteCarloPropagation({
      nominalValues,
      resolved,
      sensitivities,
      measurandValue,
      model: input.model,
      isCorrelated: corrInfo.isCorrelated,
      correlationFactor: corrInfo.factor,
      confidenceLevel,
      gumCoverageInterval: coverageInterval,
      gumUc: uc,
      options: input.monteCarlo,
    });

    if (uc > 0 && Math.abs(monteCarlo.nonlinearityBias) > 0.25 * uc) {
      warnings.push(
        `Significant model nonlinearity detected: |E_MC[Y] - f(x)| = ${Math.abs(monteCarlo.nonlinearityBias).toExponential(3)} exceeds 25% of u_c (${uc.toExponential(3)}); prefer JCGM 101 Monte Carlo coverage interval.`,
      );
    }
  }

  return {
    measurandValue,
    combinedVariance,
    uc,
    combinedStandardUncertainty: uc,
    relativeCombinedUncertainty:
      measurandValue !== 0 ? uc / Math.abs(measurandValue) : undefined,
    uncorrelatedVarianceSum,
    covarianceTerm,
    isCorrelated: corrInfo.isCorrelated,
    dfEff,
    dfEffTruncated,
    confidenceLevel,
    coverageFactor,
    expandedUncertainty,
    k95,
    U95,
    interval95,
    coverageInterval,
    budget,
    dominantContributor,
    monteCarlo,
    warnings,
  };
}
