/**
 * Deterministic Seeded BCa Nonparametric Bootstrap & Exact / Monte-Carlo
 * Two-Sample Permutation Test Engine
 *
 * Implements:
 * 1. Fast, 100% deterministic 32-bit PRNGs (`xoshiro128**` with `splitmix32`
 *    state initialization and `mulberry32`, plus FNV-1a string seed hashing
 *    and modulo-bias-free bounded integer sampling).
 * 2. High-precision normal CDF Φ(z) (positive Kummer series + Lentz continued
 *    fraction for erfc), normal quantile Φ⁻¹(p) (Hastings initialization +
 *    cubic Halley refinement to machine precision), and Lanczos ln Γ(x).
 * 3. Efron's Bias-Corrected and Accelerated (`BCa`) Nonparametric Bootstrap
 *    confidence intervals (1-sample and multi-sample influence-weighted
 *    jackknife acceleration â, mid-rank tie-safe bias correction z₀, and
 *    percentile CI comparison).
 * 4. Exact Combinatorial (`C(n1 + n2, n1) <= 50,000`) & Seeded Monte-Carlo
 *    (Phipson-Smyth `(k + 1) / (B + 1)`) Two-Sample Permutation Hypothesis Tests.
 * 5. Exact Gamma-corrected Hedges' `g` (and Cohen's `d`) standardized effect size.
 */

/** Maximum combinations C(n1 + n2, n1) evaluated via exact enumeration by default. */
export const EXACT_PERMUTATION_MAX_COMBINATIONS = 50_000;

/** Default number of bootstrap resamples B for BCa confidence intervals. */
export const DEFAULT_BOOTSTRAP_RESAMPLES = 5_000;

/** Default number of random permutations B for Monte-Carlo permutation tests. */
export const DEFAULT_MONTE_CARLO_PERMUTATIONS = 10_000;

/** Default deterministic 32-bit PRNG seed when none is supplied. */
export const DEFAULT_PRNG_SEED = 0x5eed1234;

/** Default confidence level (95%). */
export const DEFAULT_CONFIDENCE_LEVEL = 0.95;

const SQRT_PI = Math.sqrt(Math.PI);
const TWO_OVER_SQRT_PI = 2 / SQRT_PI;
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const LN_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);

/** Lanczos g=7, n=9 coefficients (Godfrey) for double-precision ln Γ(x). */
const LANCZOS_G = 7;
const LANCZOS_COEFFS: readonly number[] = [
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

// ============================================================================
// 1. Deterministic PRNGs (`xoshiro128**` & `mulberry32`)
// ============================================================================

export type PrngAlgorithm = "xoshiro128ss" | "mulberry32";

export interface DeterministicPrng {
  readonly algorithm: PrngAlgorithm;
  /** Generates a uniform unsigned 32-bit integer in [0, 2^32 - 1]. */
  nextUint32(): number;
  /** Generates a uniform double in [0, 1) with 2^-32 resolution. */
  nextFloat(): number;
  /** Generates an unbiased uniform integer in [0, bound) via rejection sampling. */
  nextInt(bound: number): number;
  /** Clones the exact internal generator state for deterministic branching. */
  clone(): DeterministicPrng;
}

/**
 * Deterministically converts a numeric or string seed into an unsigned 32-bit integer.
 * String seeds are hashed using 32-bit FNV-1a; numeric seeds must be finite.
 */
export function hashSeedToUint32(seed: number | string): number {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) {
      throw new RangeError(`PRNG numeric seed (${seed}) must be finite.`);
    }
    return Math.trunc(seed) >>> 0;
  }
  if (typeof seed === "string") {
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }
  throw new TypeError("PRNG seed must be a finite number or string.");
}

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function sampleUnbiasedInt(nextUint32: () => number, bound: number): number {
  if (!Number.isInteger(bound) || bound <= 0 || bound > 0x100000000) {
    throw new RangeError(
      `nextInt bound (${bound}) must be a positive integer in [1, 2^32].`,
    );
  }
  if (bound === 1) {
    return 0;
  }
  // Exact float64 arithmetic (2^32 = 4294967296 < 2^53) avoids 32-bit overflow when 2^32 % bound === 0.
  const limit = 0x100000000 - (0x100000000 % bound);
  let u = nextUint32();
  while (u >= limit) {
    u = nextUint32();
  }
  return u % bound;
}

/**
 * Creates a deterministic 32-bit `mulberry32` PRNG (Ettinger).
 */
export function createMulberry32Prng(
  seed: number | string = DEFAULT_PRNG_SEED,
): DeterministicPrng {
  const initialState = hashSeedToUint32(seed);

  function fromState(startState: number): DeterministicPrng {
    let state = startState >>> 0;
    const nextUint32 = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    };
    return {
      algorithm: "mulberry32",
      nextUint32,
      nextFloat: () => nextUint32() / 0x100000000,
      nextInt: (bound: number) => sampleUnbiasedInt(nextUint32, bound),
      clone: () => fromState(state),
    };
  }

  return fromState(initialState);
}

/**
 * Expands a single 32-bit seed into 4 non-all-zero 32-bit state words using `splitmix32`.
 */
function expandSeedSplitMix32(
  seed32: number,
): [number, number, number, number] {
  let z = seed32 >>> 0;
  const nextWord = (): number => {
    z = (z + 0x9e3779b9) >>> 0;
    let t = z ^ (z >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
  let s0 = nextWord();
  const s1 = nextWord();
  const s2 = nextWord();
  const s3 = nextWord();
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9;
  }
  return [s0, s1, s2, s3];
}

/**
 * Creates a deterministic 128-bit state `xoshiro128**` PRNG (Blackman & Vigna 2018/2019).
 * Accepts a numeric seed, string seed, or explicit 4-word 32-bit state tuple.
 */
export function createXoshiro128StarStarPrng(
  seed:
    | number
    | string
    | readonly [number, number, number, number] = DEFAULT_PRNG_SEED,
): DeterministicPrng {
  let initWords: [number, number, number, number];
  if (Array.isArray(seed)) {
    if (seed.length !== 4 || !seed.every((w) => Number.isFinite(w))) {
      throw new RangeError(
        "xoshiro128** state tuple must contain exactly 4 finite numbers.",
      );
    }
    initWords = [
      Math.trunc(seed[0]) >>> 0,
      Math.trunc(seed[1]) >>> 0,
      Math.trunc(seed[2]) >>> 0,
      Math.trunc(seed[3]) >>> 0,
    ];
    if ((initWords[0] | initWords[1] | initWords[2] | initWords[3]) === 0) {
      throw new RangeError(
        "xoshiro128** 4-word state tuple must not be all zeros.",
      );
    }
  } else {
    initWords = expandSeedSplitMix32(
      hashSeedToUint32(seed as number | string),
    );
  }

  function fromWords(
    w0: number,
    w1: number,
    w2: number,
    w3: number,
  ): DeterministicPrng {
    let s0 = w0 >>> 0;
    let s1 = w1 >>> 0;
    let s2 = w2 >>> 0;
    let s3 = w3 >>> 0;

    const nextUint32 = (): number => {
      const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
      const t = (s1 << 9) >>> 0;

      s2 = (s2 ^ s0) >>> 0;
      s3 = (s3 ^ s1) >>> 0;
      s1 = (s1 ^ s2) >>> 0;
      s0 = (s0 ^ s3) >>> 0;

      s2 = (s2 ^ t) >>> 0;
      s3 = rotl32(s3, 11);

      return result;
    };

    return {
      algorithm: "xoshiro128ss",
      nextUint32,
      nextFloat: () => nextUint32() / 0x100000000,
      nextInt: (bound: number) => sampleUnbiasedInt(nextUint32, bound),
      clone: () => fromWords(s0, s1, s2, s3),
    };
  }

  return fromWords(initWords[0], initWords[1], initWords[2], initWords[3]);
}

/**
 * Factory for deterministic seeded PRNG (`"xoshiro128ss"` default or `"mulberry32"`).
 */
export function createSeededPrng(options?: {
  readonly seed?: number | string;
  readonly algorithm?: PrngAlgorithm;
}): DeterministicPrng {
  const seed = options?.seed ?? DEFAULT_PRNG_SEED;
  const algorithm = options?.algorithm ?? "xoshiro128ss";
  if (algorithm === "mulberry32") {
    return createMulberry32Prng(seed);
  }
  if (algorithm === "xoshiro128ss") {
    return createXoshiro128StarStarPrng(seed);
  }
  throw new RangeError(`Unsupported PRNG algorithm: ${String(algorithm)}`);
}

// ============================================================================
// 2. High-Precision Statistical Special Functions (Φ, Φ⁻¹, ln Γ, Hedges' J, C(n,k))
// ============================================================================

/**
 * Evaluates erf(x) for |x| < 1.6 via the strictly positive Kummer series:
 * erf(x) = (2 / sqrt(pi)) * exp(-x^2) * sum_{n>=0} (2^n * x^(2n+1)) / (1 * 3 * ... * (2n+1)).
 * Zero alternating cancellation.
 */
function erfPositiveSeries(absX: number): number {
  if (absX === 0) {
    return 0;
  }
  const twoX2 = 2 * absX * absX;
  let term = absX;
  let sum = absX;
  for (let n = 1; n <= 60; n++) {
    term *= twoX2 / (2 * n + 1);
    sum += term;
    if (term <= sum * 1e-16) {
      break;
    }
  }
  return TWO_OVER_SQRT_PI * Math.exp(-absX * absX) * sum;
}

/**
 * Evaluates erfc(x) for x >= 1.6 via Laplace's positive Stieltjes continued fraction
 * using Modified Lentz's method:
 * erfc(x) = (exp(-x^2) / sqrt(pi)) * [1 / (x + (1/2)/(x + 1/(x + (3/2)/(x + ...))))].
 */
function erfcContinuedFraction(x: number): number {
  const tiny = 1e-30;
  let f = x;
  if (f === 0) {
    f = tiny;
  }
  let c = f;
  let d = 0;

  for (let k = 1; k <= 120; k++) {
    const a = 0.5 * k;
    d = x + a * d;
    if (Math.abs(d) < tiny) {
      d = tiny;
    }
    c = x + a / c;
    if (Math.abs(c) < tiny) {
      c = tiny;
    }
    d = 1 / d;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) <= 1e-16) {
      break;
    }
  }

  return Math.exp(-x * x) / (SQRT_PI * f);
}

/**
 * Complementary error function erfc(x) = 1 - erf(x) to ~15–16 significant digits.
 */
export function erfc(x: number): number {
  if (!Number.isFinite(x)) {
    if (x === Number.POSITIVE_INFINITY) return 0;
    if (x === Number.NEGATIVE_INFINITY) return 2;
    return Number.NaN;
  }
  const absX = Math.abs(x);
  if (absX < 1.6) {
    const e = erfPositiveSeries(absX);
    return x >= 0 ? 1 - e : 1 + e;
  }
  const tail = erfcContinuedFraction(absX);
  return x >= 0 ? tail : 2 - tail;
}

/**
 * Standard normal cumulative distribution function Φ(z) = P(Z <= z).
 */
export function standardNormalCdf(z: number): number {
  if (Number.isNaN(z)) {
    return Number.NaN;
  }
  if (z === Number.POSITIVE_INFINITY) {
    return 1;
  }
  if (z === Number.NEGATIVE_INFINITY) {
    return 0;
  }
  return 0.5 * erfc(-z / Math.SQRT2);
}

/**
 * Standard normal inverse CDF (quantile function) Φ⁻¹(p) for p ∈ [0, 1].
 * Uses Hastings rational initialization followed by 3 cubic Halley refinement steps
 * against double-precision `erfc`, achieving machine precision (~1e-15).
 */
export function standardNormalQuantile(p: number): number {
  if (!Number.isFinite(p) || p < 0 || p > 1) {
    throw new RangeError(`Probability p (${p}) must lie in [0, 1].`);
  }
  if (p === 0) {
    return Number.NEGATIVE_INFINITY;
  }
  if (p === 1) {
    return Number.POSITIVE_INFINITY;
  }
  if (p === 0.5) {
    return 0;
  }

  const q = p < 0.5 ? p : 1 - p;
  const t = Math.sqrt(-2 * Math.log(q));
  // Abramowitz & Stegun 26.2.23 initial estimate (|error| < 4.5e-4 across (0, 0.5])
  let z = -(
    t -
    (2.515517 + 0.802853 * t + 0.010328 * t * t) /
      (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t)
  );

  // Cubic Halley refinement on f(z) = Φ(z) - q (z < 0, so Φ(z) = 0.5 * erfc(-z/sqrt(2)) has zero cancellation)
  for (let iter = 0; iter < 3; iter++) {
    const cdf = 0.5 * erfc(-z / Math.SQRT2);
    const pdf = INV_SQRT_2PI * Math.exp(-0.5 * z * z);
    if (!(pdf > 0)) {
      break;
    }
    const u = (cdf - q) / pdf;
    const denom = 1 + 0.5 * z * u;
    z -= denom !== 0 ? u / denom : u;
  }

  return p < 0.5 ? z : -z;
}

/**
 * Natural logarithm of the Gamma function ln Γ(x) for x > 0 (Lanczos g=7, n=9).
 */
export function lnGamma(x: number): number {
  if (!Number.isFinite(x) || !(x > 0)) {
    throw new RangeError(`lnGamma argument (${x}) must be a finite positive number.`);
  }
  if (x < 0.5) {
    return (
      Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x)
    );
  }
  const z = x - 1;
  let sum = LANCZOS_COEFFS[0]!;
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    sum += LANCZOS_COEFFS[i]! / (z + i);
  }
  const t = z + LANCZOS_G + 0.5;
  return LN_SQRT_2PI + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/**
 * Exact Hedges (1981) small-sample bias-correction factor J(ν) for ν >= 2 degrees of freedom:
 * J(ν) = Γ(ν / 2) / (sqrt(ν / 2) * Γ((ν - 1) / 2)).
 */
export function hedgesJCorrection(degreesOfFreedom: number): number {
  if (!Number.isFinite(degreesOfFreedom) || degreesOfFreedom < 2) {
    throw new RangeError(
      `Hedges' J degrees of freedom (${degreesOfFreedom}) must be >= 2.`,
    );
  }
  const halfDf = 0.5 * degreesOfFreedom;
  const logJ =
    lnGamma(halfDf) - 0.5 * Math.log(halfDf) - lnGamma(0.5 * (degreesOfFreedom - 1));
  return Math.exp(logJ);
}

/**
 * Computes exact binomial coefficient C(n, k) = n! / (k! (n - k)!).
 * Exact to integer precision whenever C(n, k) <= Number.MAX_SAFE_INTEGER.
 */
export function binomialCoefficient(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) {
    throw new RangeError(
      `Invalid binomialCoefficient(${n}, ${k}): require integers 0 <= k <= n.`,
    );
  }
  const m = Math.min(k, n - k);
  if (m === 0) {
    return 1;
  }
  let result = 1;
  for (let i = 1; i <= m; i++) {
    result = (result * (n - m + i)) / i;
    if (result <= Number.MAX_SAFE_INTEGER) {
      result = Math.round(result);
    }
  }
  return result;
}

// ============================================================================
// 3. Descriptive & Chemometric Sample Estimators + Validation
// ============================================================================

function validateSample(sample: readonly number[], label: string, minLength = 2): void {
  if (!Array.isArray(sample) || sample.length < minLength) {
    throw new RangeError(
      `${label} must contain at least ${minLength} finite observations (got ${sample?.length ?? 0}).`,
    );
  }
  for (let i = 0; i < sample.length; i++) {
    if (!Number.isFinite(sample[i])) {
      throw new RangeError(
        `${label}[${i}] (${sample[i]}) must be a finite number.`,
      );
    }
  }
}

function computeMean(sample: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < sample.length; i++) {
    sum += sample[i]!;
  }
  return sum / sample.length;
}

function computeSampleVarianceAndMean(sample: readonly number[]): {
  readonly mean: number;
  readonly variance: number;
  readonly sd: number;
} {
  const mean = computeMean(sample);
  let sumSq = 0;
  for (let i = 0; i < sample.length; i++) {
    const diff = sample[i]! - mean;
    sumSq += diff * diff;
  }
  const variance = sample.length > 1 ? sumSq / (sample.length - 1) : 0;
  return { mean, variance, sd: Math.sqrt(variance) };
}

function sortedQuantileType7(sorted: readonly number[], q: number): number {
  const n = sorted.length;
  if (n === 0) {
    return Number.NaN;
  }
  if (n === 1 || q <= 0) {
    return sorted[0]!;
  }
  if (q >= 1) {
    return sorted[n - 1]!;
  }
  const pos = q * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) {
    return sorted[lo]!;
  }
  const frac = pos - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

function computeMedian(sample: readonly number[]): number {
  const sorted = [...sample].sort((a, b) => a - b);
  const mid = sorted.length >>> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

function computeTrimmedMean10(sample: readonly number[]): number {
  const sorted = [...sample].sort((a, b) => a - b);
  const k = Math.floor(0.1 * sorted.length);
  const kept = sorted.length - 2 * k;
  if (kept <= 0) {
    return computeMean(sorted);
  }
  let sum = 0;
  for (let i = k; i < sorted.length - k; i++) {
    sum += sorted[i]!;
  }
  return sum / kept;
}

function computeIqr(sample: readonly number[]): number {
  const sorted = [...sample].sort((a, b) => a - b);
  return sortedQuantileType7(sorted, 0.75) - sortedQuantileType7(sorted, 0.25);
}

function computeRsdPercent(sample: readonly number[]): number {
  const { mean, sd } = computeSampleVarianceAndMean(sample);
  if (mean === 0) {
    return sd === 0 ? 0 : Number.POSITIVE_INFINITY;
  }
  return (100 * sd) / Math.abs(mean);
}

export type OneSampleStatisticName =
  | "mean"
  | "median"
  | "trimmed_mean_10"
  | "sd"
  | "iqr"
  | "rsd_percent";

export type OneSampleEstimator =
  | OneSampleStatisticName
  | ((sample: readonly number[]) => number);

export type TwoSampleStatisticName =
  | "mean_diff"
  | "median_diff"
  | "hedges_g"
  | "mean_ratio";

export type TwoSampleEstimator =
  | TwoSampleStatisticName
  | ((sample1: readonly number[], sample2: readonly number[]) => number);

function resolveOneSampleEstimator(
  statistic: OneSampleEstimator = "mean",
): (sample: readonly number[]) => number {
  if (typeof statistic === "function") {
    return statistic;
  }
  switch (statistic) {
    case "mean":
      return computeMean;
    case "median":
      return computeMedian;
    case "trimmed_mean_10":
      return computeTrimmedMean10;
    case "sd":
      return (s) => computeSampleVarianceAndMean(s).sd;
    case "iqr":
      return computeIqr;
    case "rsd_percent":
      return computeRsdPercent;
    default:
      throw new RangeError(`Unsupported one-sample statistic: ${String(statistic)}`);
  }
}

function computeHedgesGInternal(
  sample1: readonly number[],
  sample2: readonly number[],
): number {
  const n1 = sample1.length;
  const n2 = sample2.length;
  const df = n1 + n2 - 2;
  if (n1 < 1 || n2 < 1 || df < 2) {
    return Number.NaN;
  }
  const s1 = computeSampleVarianceAndMean(sample1);
  const s2 = computeSampleVarianceAndMean(sample2);
  const meanDiff = s1.mean - s2.mean;
  const pooledVar = ((n1 - 1) * s1.variance + (n2 - 1) * s2.variance) / df;
  const pooledSd = Math.sqrt(pooledVar);
  if (pooledSd === 0) {
    return meanDiff === 0
      ? 0
      : meanDiff > 0
        ? Number.POSITIVE_INFINITY
        : Number.NEGATIVE_INFINITY;
  }
  return hedgesJCorrection(df) * (meanDiff / pooledSd);
}

function resolveTwoSampleEstimator(
  statistic: TwoSampleEstimator = "mean_diff",
): (sample1: readonly number[], sample2: readonly number[]) => number {
  if (typeof statistic === "function") {
    return statistic;
  }
  switch (statistic) {
    case "mean_diff":
      return (s1, s2) => computeMean(s1) - computeMean(s2);
    case "median_diff":
      return (s1, s2) => computeMedian(s1) - computeMedian(s2);
    case "hedges_g":
      return computeHedgesGInternal;
    case "mean_ratio":
      return (s1, s2) => {
        const m2 = computeMean(s2);
        if (m2 === 0) {
          return computeMean(s1) === 0 ? 1 : Number.NaN;
        }
        return computeMean(s1) / m2;
      };
    default:
      throw new RangeError(`Unsupported two-sample statistic: ${String(statistic)}`);
  }
}

// ============================================================================
// 4. Hedges' `g` (and Cohen's `d`) Two-Sample Standardized Effect Size
// ============================================================================

export type EffectSizeMagnitude = "negligible" | "small" | "medium" | "large";

export interface HedgesGEffectSizeResult {
  readonly n1: number;
  readonly n2: number;
  readonly degreesOfFreedom: number;
  readonly mean1: number;
  readonly mean2: number;
  readonly meanDifference: number;
  readonly sd1: number;
  readonly sd2: number;
  readonly pooledSd: number;
  /** Unadjusted pooled standardized mean difference (mean1 - mean2) / pooledSd. */
  readonly cohensD: number;
  /** Exact Gamma small-sample unbiasedness correction factor J(n1 + n2 - 2). */
  readonly hedgesJ: number;
  /** Bias-corrected Hedges' g = J(df) * cohensD. */
  readonly hedgesG: number;
  /** Asymptotic standard error of Hedges' g: sqrt((n1+n2)/(n1*n2) + g^2 / (2*(n1+n2))). */
  readonly hedgesGStdErr: number;
  /** Standard Cohen/Sawilowsky magnitude band based on |hedgesG|. */
  readonly magnitude: EffectSizeMagnitude;
}

function classifyEffectSizeMagnitude(absG: number): EffectSizeMagnitude {
  if (absG < 0.2) return "negligible";
  if (absG < 0.5) return "small";
  if (absG < 0.8) return "medium";
  return "large";
}

/**
 * Computes exact Hedges' `g` small-sample bias-corrected effect size and Cohen's `d`
 * between two independent replicate groups (`n1 >= 2`, `n2 >= 2`).
 */
export function computeHedgesGEffectSize(
  sample1: readonly number[],
  sample2: readonly number[],
): HedgesGEffectSizeResult {
  validateSample(sample1, "sample1", 2);
  validateSample(sample2, "sample2", 2);

  const n1 = sample1.length;
  const n2 = sample2.length;
  const degreesOfFreedom = n1 + n2 - 2;
  const s1 = computeSampleVarianceAndMean(sample1);
  const s2 = computeSampleVarianceAndMean(sample2);
  const meanDifference = s1.mean - s2.mean;

  const pooledVariance =
    ((n1 - 1) * s1.variance + (n2 - 1) * s2.variance) / degreesOfFreedom;
  const pooledSd = Math.sqrt(pooledVariance);
  const hedgesJ = hedgesJCorrection(degreesOfFreedom);

  let cohensD: number;
  let hedgesG: number;
  if (pooledSd === 0) {
    cohensD =
      meanDifference === 0
        ? 0
        : meanDifference > 0
          ? Number.POSITIVE_INFINITY
          : Number.NEGATIVE_INFINITY;
    hedgesG = cohensD;
  } else {
    cohensD = meanDifference / pooledSd;
    hedgesG = hedgesJ * cohensD;
  }

  const hedgesGStdErr = Number.isFinite(hedgesG)
    ? Math.sqrt(
        (n1 + n2) / (n1 * n2) + (hedgesG * hedgesG) / (2 * (n1 + n2)),
      )
    : Number.POSITIVE_INFINITY;

  return {
    n1,
    n2,
    degreesOfFreedom,
    mean1: s1.mean,
    mean2: s2.mean,
    meanDifference,
    sd1: s1.sd,
    sd2: s2.sd,
    pooledSd,
    cohensD,
    hedgesJ,
    hedgesG,
    hedgesGStdErr,
    magnitude: classifyEffectSizeMagnitude(Math.abs(hedgesG)),
  };
}

// ============================================================================
// 5. Deterministic Seeded `BCa` Nonparametric Bootstrap (1-Sample & 2-Sample)
// ============================================================================

export type BootstrapTieHandling = "mid" | "strict";

export interface BaseBcaBootstrapOptions {
  /** Confidence level in (0, 1), default 0.95 (95% CI). */
  readonly confidenceLevel?: number;
  /** Number of bootstrap resamples B (>= 10), default 5000. */
  readonly nResamples?: number;
  /** Deterministic PRNG numeric or string seed, default 0x5eed1234. */
  readonly seed?: number | string;
  /** Deterministic PRNG algorithm, default "xoshiro128ss". */
  readonly prng?: PrngAlgorithm;
  /**
   * Proportion rule for bias correction z0:
   * - `"mid"` (default, SciPy/Davison-Hinkley): `(#(theta* < theta_hat) + 0.5 * #(theta* == theta_hat)) / B`
   *   preserves exact symmetry on discrete statistics such as sample median.
   * - `"strict"` (classic Efron/R `boot`): `#(theta* < theta_hat) / B`.
   */
  readonly tieHandling?: BootstrapTieHandling;
}

export interface OneSampleBcaBootstrapOptions extends BaseBcaBootstrapOptions {
  /** Target estimator (built-in name or custom function), default `"mean"`. */
  readonly statistic?: OneSampleEstimator;
}

export interface TwoSampleBcaBootstrapOptions extends BaseBcaBootstrapOptions {
  /** Target two-sample estimator (built-in name or custom function), default `"mean_diff"`. */
  readonly statistic?: TwoSampleEstimator;
}

export interface BcaBootstrapResult {
  readonly pointEstimate: number;
  /** Lower bound of the BCa confidence interval. */
  readonly ciLow: number;
  /** Upper bound of the BCa confidence interval. */
  readonly ciHigh: number;
  /** Lower bound of the unadjusted percentile bootstrap confidence interval. */
  readonly percentileCiLow: number;
  /** Upper bound of the unadjusted percentile bootstrap confidence interval. */
  readonly percentileCiHigh: number;
  /** Efron bias-correction parameter z0 = Φ⁻¹(p0). */
  readonly z0: number;
  /** Jackknife skewness acceleration parameter â. */
  readonly acceleration: number;
  /** BCa-adjusted lower quantile level α₁ ∈ [0, 1]. */
  readonly adjustedAlphaLow: number;
  /** BCa-adjusted upper quantile level α₂ ∈ [0, 1]. */
  readonly adjustedAlphaHigh: number;
  /** Mean of the B bootstrap replicate estimates. */
  readonly bootstrapMean: number;
  /** Bootstrap bias estimate: bootstrapMean - pointEstimate. */
  readonly bootstrapBias: number;
  /** Nonparametric bootstrap standard error across the B resamples. */
  readonly bootstrapStdErr: number;
  readonly confidenceLevel: number;
  readonly nResamples: number;
  readonly seed: number | string;
  readonly prng: PrngAlgorithm;
}

function validateBootstrapOptions(options?: BaseBcaBootstrapOptions): {
  readonly confidenceLevel: number;
  readonly nResamples: number;
  readonly seed: number | string;
  readonly prng: PrngAlgorithm;
  readonly tieHandling: BootstrapTieHandling;
} {
  const confidenceLevel = options?.confidenceLevel ?? DEFAULT_CONFIDENCE_LEVEL;
  if (
    !Number.isFinite(confidenceLevel) ||
    confidenceLevel <= 0 ||
    confidenceLevel >= 1
  ) {
    throw new RangeError(
      `confidenceLevel (${confidenceLevel}) must lie strictly in (0, 1).`,
    );
  }
  const nResamples = options?.nResamples ?? DEFAULT_BOOTSTRAP_RESAMPLES;
  if (!Number.isInteger(nResamples) || nResamples < 10) {
    throw new RangeError(
      `nResamples (${nResamples}) must be an integer >= 10.`,
    );
  }
  const seed = options?.seed ?? DEFAULT_PRNG_SEED;
  const prng = options?.prng ?? "xoshiro128ss";
  const tieHandling = options?.tieHandling ?? "mid";
  return { confidenceLevel, nResamples, seed, prng, tieHandling };
}

function finalizeBcaFromReplicates(params: {
  readonly pointEstimate: number;
  readonly replicates: Float64Array;
  readonly influenceTerms: readonly number[];
  readonly confidenceLevel: number;
  readonly nResamples: number;
  readonly seed: number | string;
  readonly prng: PrngAlgorithm;
  readonly tieHandling: BootstrapTieHandling;
}): BcaBootstrapResult {
  const {
    pointEstimate,
    replicates,
    influenceTerms,
    confidenceLevel,
    nResamples,
    seed,
    prng,
    tieHandling,
  } = params;

  // Compute bootstrap mean, SE, and proportion below pointEstimate
  let sum = 0;
  let lessCount = 0;
  let equalCount = 0;
  const tieTol = 16 * Number.EPSILON * Math.max(1, Math.abs(pointEstimate));

  for (let b = 0; b < nResamples; b++) {
    const val = replicates[b]!;
    if (!Number.isFinite(val)) {
      throw new RangeError(
        `Bootstrap replicate #${b} evaluated to non-finite value (${val}).`,
      );
    }
    sum += val;
    const diff = val - pointEstimate;
    if (Math.abs(diff) <= tieTol) {
      equalCount++;
    } else if (diff < 0) {
      lessCount++;
    }
  }

  const bootstrapMean = sum / nResamples;
  let sumSq = 0;
  for (let b = 0; b < nResamples; b++) {
    const d = replicates[b]! - bootstrapMean;
    sumSq += d * d;
  }
  const bootstrapStdErr = Math.sqrt(sumSq / (nResamples - 1));
  const bootstrapBias = bootstrapMean - pointEstimate;

  // Sort replicates in-place for quantile extraction
  replicates.sort();
  const sortedView = replicates as unknown as readonly number[];

  const alpha = 1 - confidenceLevel;
  const alphaLow = 0.5 * alpha;
  const alphaHigh = 1 - 0.5 * alpha;
  const percentileCiLow = sortedQuantileType7(sortedView, alphaLow);
  const percentileCiHigh = sortedQuantileType7(sortedView, alphaHigh);

  // Degenerate zero-spread case (e.g., constant sample [c, c, ..., c])
  if (equalCount === nResamples) {
    return {
      pointEstimate,
      ciLow: pointEstimate,
      ciHigh: pointEstimate,
      percentileCiLow,
      percentileCiHigh,
      z0: 0,
      acceleration: 0,
      adjustedAlphaLow: alphaLow,
      adjustedAlphaHigh: alphaHigh,
      bootstrapMean,
      bootstrapBias: 0,
      bootstrapStdErr: 0,
      confidenceLevel,
      nResamples,
      seed,
      prng,
    };
  }

  // Jackknife acceleration â = sum(w_i^3) / (6 * (sum(w_i^2))^(3/2))
  let m2 = 0;
  let m3 = 0;
  for (let i = 0; i < influenceTerms.length; i++) {
    const w = influenceTerms[i]!;
    const w2 = w * w;
    m2 += w2;
    m3 += w2 * w;
  }
  const acceleration = m2 > 0 ? m3 / (6 * Math.pow(m2, 1.5)) : 0;

  // Bias-correction z0 = Φ⁻¹(p0), clamped strictly inside [1/(2B), 1 - 1/(2B)]
  const rawProp =
    tieHandling === "mid"
      ? (lessCount + 0.5 * equalCount) / nResamples
      : lessCount / nResamples;
  const minProp = 0.5 / nResamples;
  const clampedProp = Math.min(1 - minProp, Math.max(minProp, rawProp));
  const z0 = standardNormalQuantile(clampedProp);

  const zLow = standardNormalQuantile(alphaLow);
  const zHigh = -zLow;

  const computeAdjustedAlpha = (zQuantile: number): number => {
    const v = z0 + zQuantile;
    const denom = 1 - acceleration * v;
    if (denom <= 0) {
      return v >= 0 ? 1 : 0;
    }
    return standardNormalCdf(z0 + v / denom);
  };

  const adjustedAlphaLow = computeAdjustedAlpha(zLow);
  const adjustedAlphaHigh = computeAdjustedAlpha(zHigh);

  const ciLow = sortedQuantileType7(sortedView, adjustedAlphaLow);
  const ciHigh = sortedQuantileType7(sortedView, adjustedAlphaHigh);

  return {
    pointEstimate,
    ciLow,
    ciHigh,
    percentileCiLow,
    percentileCiHigh,
    z0,
    acceleration,
    adjustedAlphaLow,
    adjustedAlphaHigh,
    bootstrapMean,
    bootstrapBias,
    bootstrapStdErr,
    confidenceLevel,
    nResamples,
    seed,
    prng,
  };
}

/**
 * Computes a deterministic seeded one-sample Bias-Corrected and Accelerated (`BCa`)
 * nonparametric bootstrap confidence interval with exact leave-one-out jackknife acceleration.
 */
export function seededBcaBootstrap(
  sample: readonly number[],
  options?: OneSampleBcaBootstrapOptions,
): BcaBootstrapResult {
  validateSample(sample, "sample", 2);
  const cfg = validateBootstrapOptions(options);
  const estimator = resolveOneSampleEstimator(options?.statistic);
  const rng = createSeededPrng({ seed: cfg.seed, algorithm: cfg.prng });

  const n = sample.length;
  const pointEstimate = estimator(sample);
  if (!Number.isFinite(pointEstimate)) {
    throw new RangeError(
      `Point estimate evaluated to non-finite value (${pointEstimate}).`,
    );
  }

  // Leave-one-out jackknife values theta_{(-i)}
  const jackBuf = new Array<number>(n - 1);
  const jackEstimates = new Float64Array(n);
  let jackSum = 0;
  let jackAllFinite = true;
  for (let omit = 0; omit < n; omit++) {
    let dst = 0;
    for (let j = 0; j < n; j++) {
      if (j !== omit) {
        jackBuf[dst++] = sample[j]!;
      }
    }
    const val = estimator(jackBuf);
    if (!Number.isFinite(val)) {
      jackAllFinite = false;
      break;
    }
    jackEstimates[omit] = val;
    jackSum += val;
  }
  const influenceTerms = new Array<number>(jackAllFinite ? n : 0);
  if (jackAllFinite) {
    const jackMean = jackSum / n;
    const scale = (n - 1) / n;
    for (let i = 0; i < n; i++) {
      // Positive empirical influence increment w_i = ((n - 1) / n) * (theta_(.) - theta_{(-i)})
      influenceTerms[i] = scale * (jackMean - jackEstimates[i]!);
    }
  }

  // Deterministic bootstrap resampling (with conditional redraw if a ratio/scale estimator hits a 0-denominator tie)
  const resampleBuf = new Array<number>(n);
  const replicates = new Float64Array(cfg.nResamples);
  const maxRedrawAttempts = 128;
  for (let b = 0; b < cfg.nResamples; b++) {
    let rep = Number.NaN;
    for (let attempt = 0; attempt < maxRedrawAttempts; attempt++) {
      for (let i = 0; i < n; i++) {
        resampleBuf[i] = sample[rng.nextInt(n)]!;
      }
      rep = estimator(resampleBuf);
      if (Number.isFinite(rep)) {
        break;
      }
    }
    if (!Number.isFinite(rep)) {
      throw new RangeError(
        `Bootstrap replicate #${b} failed to produce a finite estimate after ${maxRedrawAttempts} resamples.`,
      );
    }
    replicates[b] = rep;
  }

  return finalizeBcaFromReplicates({
    pointEstimate,
    replicates,
    influenceTerms,
    ...cfg,
  });
}

/**
 * Computes a deterministic seeded two-sample Bias-Corrected and Accelerated (`BCa`)
 * nonparametric bootstrap confidence interval using multi-sample empirical-influence
 * jackknife acceleration `w_{k,i} = ((n_k - 1) / n_k) * (thetaBar_k - theta_{(k, -i)})`.
 */
export function seededTwoSampleBcaBootstrap(
  sample1: readonly number[],
  sample2: readonly number[],
  options?: TwoSampleBcaBootstrapOptions,
): BcaBootstrapResult {
  validateSample(sample1, "sample1", 2);
  validateSample(sample2, "sample2", 2);
  const cfg = validateBootstrapOptions(options);
  const estimator = resolveTwoSampleEstimator(options?.statistic);
  const rng = createSeededPrng({ seed: cfg.seed, algorithm: cfg.prng });

  const n1 = sample1.length;
  const n2 = sample2.length;
  const pointEstimate = estimator(sample1, sample2);
  if (!Number.isFinite(pointEstimate)) {
    throw new RangeError(
      `Two-sample point estimate evaluated to non-finite value (${pointEstimate}).`,
    );
  }

  const influenceTerms: number[] = [];
  let jackAllFinite = true;

  // Sample 1 leave-one-out jackknife influence increments
  const jackBuf1 = new Array<number>(n1 - 1);
  const jack1 = new Float64Array(n1);
  let jackSum1 = 0;
  for (let omit = 0; omit < n1; omit++) {
    let dst = 0;
    for (let j = 0; j < n1; j++) {
      if (j !== omit) jackBuf1[dst++] = sample1[j]!;
    }
    const val = estimator(jackBuf1, sample2);
    if (!Number.isFinite(val)) {
      jackAllFinite = false;
      break;
    }
    jack1[omit] = val;
    jackSum1 += val;
  }

  // Sample 2 leave-one-out jackknife influence increments
  const jackBuf2 = new Array<number>(n2 - 1);
  const jack2 = new Float64Array(n2);
  let jackSum2 = 0;
  if (jackAllFinite) {
    for (let omit = 0; omit < n2; omit++) {
      let dst = 0;
      for (let j = 0; j < n2; j++) {
        if (j !== omit) jackBuf2[dst++] = sample2[j]!;
      }
      const val = estimator(sample1, jackBuf2);
      if (!Number.isFinite(val)) {
        jackAllFinite = false;
        break;
      }
      jack2[omit] = val;
      jackSum2 += val;
    }
  }

  if (jackAllFinite) {
    const jackMean1 = jackSum1 / n1;
    const scale1 = (n1 - 1) / n1;
    for (let i = 0; i < n1; i++) {
      influenceTerms.push(scale1 * (jackMean1 - jack1[i]!));
    }
    const jackMean2 = jackSum2 / n2;
    const scale2 = (n2 - 1) / n2;
    for (let j = 0; j < n2; j++) {
      influenceTerms.push(scale2 * (jackMean2 - jack2[j]!));
    }
  }

  // Stratified independent resampling within sample1 and sample2
  // (conditioned on finite output when bootstrapping standardized/ratio statistics on small replicates)
  const resBuf1 = new Array<number>(n1);
  const resBuf2 = new Array<number>(n2);
  const replicates = new Float64Array(cfg.nResamples);
  const maxRedrawAttempts = 128;
  for (let b = 0; b < cfg.nResamples; b++) {
    let rep = Number.NaN;
    for (let attempt = 0; attempt < maxRedrawAttempts; attempt++) {
      for (let i = 0; i < n1; i++) {
        resBuf1[i] = sample1[rng.nextInt(n1)]!;
      }
      for (let j = 0; j < n2; j++) {
        resBuf2[j] = sample2[rng.nextInt(n2)]!;
      }
      rep = estimator(resBuf1, resBuf2);
      if (Number.isFinite(rep)) {
        break;
      }
    }
    if (!Number.isFinite(rep)) {
      throw new RangeError(
        `Two-sample bootstrap replicate #${b} failed to produce a finite estimate after ${maxRedrawAttempts} resamples.`,
      );
    }
    replicates[b] = rep;
  }

  return finalizeBcaFromReplicates({
    pointEstimate,
    replicates,
    influenceTerms,
    ...cfg,
  });
}

// ============================================================================
// 6. Exact (`C(n1 + n2, n1) <= 50,000`) & Monte-Carlo Two-Sample Permutation Test
// ============================================================================

export type PermutationAlternative = "two-sided" | "greater" | "less";
export type PermutationExecutionMode = "auto" | "exact" | "monte-carlo";

export interface TwoSamplePermutationOptions {
  /** Hypothesis direction for `T(sample1, sample2)`, default `"two-sided"`. */
  readonly alternative?: PermutationAlternative;
  /**
   * Execution mode:
   * - `"auto"` (default): exact enumeration if `C(n1 + n2, n1) <= maxExactCombinations` (50,000),
   *   otherwise seeded Monte-Carlo Fisher-Yates permutation test.
   * - `"exact"`: forces exact combinatorial enumeration.
   * - `"monte-carlo"`: forces seeded Monte-Carlo permutation sampling.
   */
  readonly mode?: PermutationExecutionMode;
  /** Exact combinatorial threshold when `mode === "auto"`, default `50_000`. */
  readonly maxExactCombinations?: number;
  /** Number of random shuffles when running in `"monte-carlo"` mode, default `10_000`. */
  readonly nPermutations?: number;
  /** Test statistic (`"mean_diff"` default, `"median_diff"`, or custom function). */
  readonly statistic?:
    | "mean_diff"
    | "median_diff"
    | ((sample1: readonly number[], sample2: readonly number[]) => number);
  /** Deterministic PRNG numeric or string seed for Monte-Carlo mode, default `0x5eed1234`. */
  readonly seed?: number | string;
  /** Deterministic PRNG algorithm for Monte-Carlo mode, default `"xoshiro128ss"`. */
  readonly prng?: PrngAlgorithm;
}

export interface TwoSamplePermutationResult {
  readonly mode: "exact" | "monte-carlo";
  readonly alternative: PermutationAlternative;
  readonly observedStatistic: number;
  /**
   * Permutation p-value:
   * - Exact mode: `extremeCount / totalCombinations`
   * - Monte-Carlo mode: Phipson-Smyth `(extremeCount + 1) / (nPermutations + 1)`
   */
  readonly pValue: number;
  /** Number of evaluated permutations at least as extreme as `observedStatistic`. */
  readonly extremeCount: number;
  /** Total permutations evaluated (`totalCombinations` in exact mode, `nPermutations` in MC mode). */
  readonly totalEvaluated: number;
  /** Exact or floating-point total number of combinations C(n1 + n2, n1). */
  readonly totalCombinations: number;
  /** Hedges' g & Cohen's d standardized effect size summary. */
  readonly effectSize: HedgesGEffectSizeResult;
  readonly seed: number | string;
  readonly prng: PrngAlgorithm;
}

function isPermutationExtreme(
  permStat: number,
  observedStat: number,
  alternative: PermutationAlternative,
  tieTol: number,
): boolean {
  if (alternative === "two-sided") {
    return Math.abs(permStat) >= Math.abs(observedStat) - tieTol;
  }
  if (alternative === "greater") {
    return permStat >= observedStat - tieTol;
  }
  return permStat <= observedStat + tieTol;
}

/**
 * Runs an exact combinatorial (`C(n1 + n2, n1) <= 50,000`) or deterministic seeded
 * Monte-Carlo two-sample permutation test alongside exact Hedges' `g` effect size.
 */
export function twoSamplePermutationTest(
  sample1: readonly number[],
  sample2: readonly number[],
  options?: TwoSamplePermutationOptions,
): TwoSamplePermutationResult {
  validateSample(sample1, "sample1", 2);
  validateSample(sample2, "sample2", 2);

  const alternative = options?.alternative ?? "two-sided";
  if (
    alternative !== "two-sided" &&
    alternative !== "greater" &&
    alternative !== "less"
  ) {
    throw new RangeError(`Invalid alternative hypothesis: ${String(alternative)}`);
  }

  const reqMode = options?.mode ?? "auto";
  const maxExact =
    options?.maxExactCombinations ?? EXACT_PERMUTATION_MAX_COMBINATIONS;
  if (!Number.isInteger(maxExact) || maxExact < 1) {
    throw new RangeError(
      `maxExactCombinations (${maxExact}) must be a positive integer.`,
    );
  }

  const nPermutations =
    options?.nPermutations ?? DEFAULT_MONTE_CARLO_PERMUTATIONS;
  if (!Number.isInteger(nPermutations) || nPermutations < 10) {
    throw new RangeError(
      `nPermutations (${nPermutations}) must be an integer >= 10.`,
    );
  }

  const seed = options?.seed ?? DEFAULT_PRNG_SEED;
  const prng = options?.prng ?? "xoshiro128ss";
  const statSpec = options?.statistic ?? "mean_diff";
  const isFastMeanDiff = statSpec === "mean_diff";
  const customEstimator = isFastMeanDiff
    ? undefined
    : resolveTwoSampleEstimator(statSpec);

  const n1 = sample1.length;
  const n2 = sample2.length;
  const nTotal = n1 + n2;
  const totalCombinations = binomialCoefficient(nTotal, n1);

  const resolvedMode: "exact" | "monte-carlo" =
    reqMode === "exact"
      ? "exact"
      : reqMode === "monte-carlo"
        ? "monte-carlo"
        : totalCombinations <= maxExact
          ? "exact"
          : "monte-carlo";

  const effectSize = computeHedgesGEffectSize(sample1, sample2);
  const observedStatistic = isFastMeanDiff
    ? effectSize.meanDifference
    : customEstimator!(sample1, sample2);

  if (!Number.isFinite(observedStatistic)) {
    throw new RangeError(
      `Observed two-sample statistic evaluated to non-finite value (${observedStatistic}).`,
    );
  }

  const pooled = new Float64Array(nTotal);
  let totalSum = 0;
  let maxAbsVal = 0;
  for (let i = 0; i < n1; i++) {
    const v = sample1[i]!;
    pooled[i] = v;
    totalSum += v;
    if (Math.abs(v) > maxAbsVal) maxAbsVal = Math.abs(v);
  }
  for (let j = 0; j < n2; j++) {
    const v = sample2[j]!;
    pooled[n1 + j] = v;
    totalSum += v;
    if (Math.abs(v) > maxAbsVal) maxAbsVal = Math.abs(v);
  }

  // Relative ULP tolerance protects algebraic permutation ties against IEEE-754 addition-order rounding
  const tieTol =
    128 * Number.EPSILON * Math.max(1, Math.abs(observedStatistic), maxAbsVal);

  let extremeCount = 0;
  let totalEvaluated = 0;

  if (resolvedMode === "exact") {
    // Lexicographic combination generator over k = n1 indices in [0, nTotal - 1]
    const indices = new Int32Array(n1);
    for (let i = 0; i < n1; i++) {
      indices[i] = i;
    }

    const group1Buf = isFastMeanDiff ? undefined : new Array<number>(n1);
    const group2Buf = isFastMeanDiff ? undefined : new Array<number>(n2);
    const inGroup1 = isFastMeanDiff ? undefined : new Uint8Array(nTotal);
    const invN1 = 1 / n1;
    const invN2 = 1 / n2;

    while (true) {
      let permStat: number;
      if (isFastMeanDiff) {
        let sum1 = 0;
        for (let i = 0; i < n1; i++) {
          sum1 += pooled[indices[i]!]!;
        }
        const sum2 = totalSum - sum1;
        permStat = sum1 * invN1 - sum2 * invN2;
      } else {
        inGroup1!.fill(0);
        for (let i = 0; i < n1; i++) {
          const idx = indices[i]!;
          inGroup1![idx] = 1;
          group1Buf![i] = pooled[idx]!;
        }
        let dst2 = 0;
        for (let m = 0; m < nTotal; m++) {
          if (inGroup1![m] === 0) {
            group2Buf![dst2++] = pooled[m]!;
          }
        }
        permStat = customEstimator!(group1Buf!, group2Buf!);
      }

      if (isPermutationExtreme(permStat, observedStatistic, alternative, tieTol)) {
        extremeCount++;
      }
      totalEvaluated++;

      // Advance to next lexicographic combination
      let pos = n1 - 1;
      while (pos >= 0 && indices[pos]! === nTotal - n1 + pos) {
        pos--;
      }
      if (pos < 0) {
        break;
      }
      const nextVal = indices[pos]! + 1;
      indices[pos] = nextVal;
      for (let j = pos + 1; j < n1; j++) {
        indices[j] = nextVal + (j - pos);
      }
    }

    return {
      mode: "exact",
      alternative,
      observedStatistic,
      pValue: extremeCount / totalEvaluated,
      extremeCount,
      totalEvaluated,
      totalCombinations,
      effectSize,
      seed,
      prng,
    };
  }

  // Deterministic Monte-Carlo partial Fisher-Yates shuffle
  const rng = createSeededPrng({ seed, algorithm: prng });
  const work = new Float64Array(pooled);
  const group1Buf = isFastMeanDiff ? undefined : new Array<number>(n1);
  const group2Buf = isFastMeanDiff ? undefined : new Array<number>(n2);
  const invN1 = 1 / n1;
  const invN2 = 1 / n2;

  for (let b = 0; b < nPermutations; b++) {
    for (let i = 0; i < n1; i++) {
      const swapIdx = i + rng.nextInt(nTotal - i);
      const tmp = work[i]!;
      work[i] = work[swapIdx]!;
      work[swapIdx] = tmp;
    }

    let permStat: number;
    if (isFastMeanDiff) {
      let sum1 = 0;
      for (let i = 0; i < n1; i++) {
        sum1 += work[i]!;
      }
      permStat = sum1 * invN1 - (totalSum - sum1) * invN2;
    } else {
      for (let i = 0; i < n1; i++) {
        group1Buf![i] = work[i]!;
      }
      for (let j = 0; j < n2; j++) {
        group2Buf![j] = work[n1 + j]!;
      }
      permStat = customEstimator!(group1Buf!, group2Buf!);
    }

    if (isPermutationExtreme(permStat, observedStatistic, alternative, tieTol)) {
      extremeCount++;
    }
  }

  totalEvaluated = nPermutations;
  const pValue = (extremeCount + 1) / (nPermutations + 1);

  return {
    mode: "monte-carlo",
    alternative,
    observedStatistic,
    pValue,
    extremeCount,
    totalEvaluated,
    totalCombinations,
    effectSize,
    seed,
    prng,
  };
}

// ============================================================================
// 7. Unified Chemometric Two-Sample BCa Bootstrap + Permutation Analysis
// ============================================================================

export interface TwoSampleBootstrapPermutationReport {
  readonly meanDifferenceBca: BcaBootstrapResult;
  readonly hedgesGBca: BcaBootstrapResult;
  readonly permutationTest: TwoSamplePermutationResult;
  readonly effectSize: HedgesGEffectSizeResult;
}

export interface AnalyzeTwoSampleOptions {
  readonly confidenceLevel?: number;
  readonly nBootstrapResamples?: number;
  readonly nPermutations?: number;
  readonly maxExactCombinations?: number;
  readonly alternative?: PermutationAlternative;
  readonly seed?: number | string;
  readonly prng?: PrngAlgorithm;
}

/**
 * Runs a complete deterministic two-sample nonparametric chemometric comparison:
 * 1. Seeded `BCa` bootstrap 95% confidence interval for mean difference (`mean1 - mean2`).
 * 2. Seeded `BCa` bootstrap 95% confidence interval for Hedges' `g` effect size.
 * 3. Exact (`C(n1 + n2, n1) <= 50,000`) or seeded Monte-Carlo permutation test `p`-value.
 * 4. Exact Gamma-corrected Hedges' `g` and Cohen's `d` effect size audit.
 */
export function analyzeTwoSampleBootstrapPermutation(
  sample1: readonly number[],
  sample2: readonly number[],
  options?: AnalyzeTwoSampleOptions,
): TwoSampleBootstrapPermutationReport {
  validateSample(sample1, "sample1", 2);
  validateSample(sample2, "sample2", 2);

  const seed = options?.seed ?? DEFAULT_PRNG_SEED;
  const prng = options?.prng ?? "xoshiro128ss";
  const confidenceLevel = options?.confidenceLevel ?? DEFAULT_CONFIDENCE_LEVEL;
  const nResamples = options?.nBootstrapResamples ?? DEFAULT_BOOTSTRAP_RESAMPLES;

  const meanDifferenceBca = seededTwoSampleBcaBootstrap(sample1, sample2, {
    statistic: "mean_diff",
    confidenceLevel,
    nResamples,
    seed,
    prng,
  });

  const hedgesGBca = seededTwoSampleBcaBootstrap(sample1, sample2, {
    statistic: "hedges_g",
    confidenceLevel,
    nResamples,
    seed,
    prng,
  });

  const permutationTest = twoSamplePermutationTest(sample1, sample2, {
    alternative: options?.alternative ?? "two-sided",
    maxExactCombinations:
      options?.maxExactCombinations ?? EXACT_PERMUTATION_MAX_COMBINATIONS,
    nPermutations: options?.nPermutations ?? DEFAULT_MONTE_CARLO_PERMUTATIONS,
    seed,
    prng,
  });

  return {
    meanDifferenceBca,
    hedgesGBca,
    permutationTest,
    effectSize: permutationTest.effectSize,
  };
}
