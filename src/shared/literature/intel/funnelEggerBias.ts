/**
 * Publication Bias & Funnel Plot Engine
 *
 * Pure deterministic meta-analytic publication bias diagnostics and standalone
 * SVG funnel plot renderer:
 * 1. Inverse-variance Fixed-Effect & DerSimonian-Laird Random-Effects baseline pooling
 * 2. Egger's weighted linear regression asymmetry test (Egger et al., BMJ 1997)
 * 3. Begg & Mazumdar standardized rank correlation Kendall's tau test (Biometrics 1994)
 * 4. Duval & Tweedie iterative nonparametric Trim-and-Fill imputation (Biometrics 2000)
 * 5. Standalone publication-ready Cochrane-convention funnel plot SVG generator
 */

// ============================================================================
// Public Contracts
// ============================================================================

export interface FunnelStudyInput {
  readonly label: string;
  readonly effect: number;
  readonly se: number;
}

export type TrimFillEstimator = "L0" | "R0" | "Q0";

export type TrimFillMissingSide = "left" | "right" | "none";

export interface EvaluatePublicationBiasOptions {
  /**
   * Two-tailed significance threshold used to set `asymmetryDetected` /
   * `overallBiasDetected`. Defaults to `0.05`.
   */
  readonly alpha?: number;
  /**
   * Duval-Tweedie missing-study count estimator (`"L0"`, `"R0"`, or `"Q0"`).
   * Defaults to `"L0"`.
   */
  readonly trimFillEstimator?: TrimFillEstimator;
  /**
   * Hypothesized side of missing/suppressed studies, or `"auto"` to determine
   * the side from the sign of Egger's regression intercept. Defaults to `"auto"`.
   */
  readonly trimFillSide?: "auto" | "left" | "right";
  /**
   * Maximum iterations for Duval-Tweedie trim-and-fill convergence.
   * Defaults to `100`.
   */
  readonly maxTrimFillIterations?: number;
  /**
   * Whether `begg.zStat` and `begg.pValueTwoTailed` apply continuity correction
   * (`(|S| - 1) / sqrt(Var(S))`). Both raw and continuity-corrected statistics
   * are always exposed on `BeggMazumdarRankResult`. Defaults to `false`.
   */
  readonly beggContinuityCorrection?: boolean;
}

export interface PooledMetaEstimate {
  readonly effect: number;
  readonly se: number;
  readonly ci95: readonly [number, number];
  readonly zStat: number;
  readonly pValueTwoTailed: number;
}

export interface HeterogeneitySummary {
  readonly qStat: number;
  readonly df: number;
  readonly pValueQ: number;
  readonly i2Percent: number;
  readonly tau2: number;
}

export interface EggerRegressionResult {
  /**
   * Egger standardized normal deviate (SND = effect / se) vs precision (1 / se)
   * intercept beta_0 (identically the slope on `se` in WLS `effect ~ 1 + se`
   * with weights `1 / se^2`). Equals `0` under funnel symmetry.
   */
  readonly intercept: number;
  readonly interceptSe: number;
  readonly interceptCi95: readonly [number, number];
  /**
   * Egger regression slope beta_1 (large-study limit effect as `se -> 0`,
   * identically the WLS intercept in `effect = beta_1 + beta_0 * se`).
   */
  readonly slope: number;
  readonly slopeSe: number;
  /** Student's t-statistic testing `H0: intercept = 0` on `df = k - 2`. */
  readonly tStat: number;
  readonly df: number;
  readonly pValueTwoTailed: number;
  readonly residualMeanSquare: number;
  readonly asymmetryDetected: boolean;
}

export interface BeggMazumdarRankResult {
  /** Tie-adjusted Kendall's rank correlation tau_b between `y_i*` and `se_i^2`. */
  readonly kendallTau: number;
  /** Unadjusted Kendall's tau_a = `(C - D) / (k * (k - 1) / 2)`. */
  readonly kendallTauA: number;
  /** Kendall score `S = concordantPairs - discordantPairs`. */
  readonly scoreS: number;
  readonly concordantPairs: number;
  readonly discordantPairs: number;
  /** Tie-adjusted exact null variance `Var(S)`. */
  readonly varianceS: number;
  readonly zStat: number;
  readonly pValueTwoTailed: number;
  readonly zStatContinuityCorrected: number;
  readonly pValueContinuityCorrected: number;
  readonly asymmetryDetected: boolean;
}

export interface ImputedFunnelStudy {
  readonly label: string;
  readonly effect: number;
  readonly se: number;
  readonly imputed: true;
  readonly mirroredFromLabel: string;
}

export interface FunnelPlotStudyPoint {
  readonly label: string;
  readonly effect: number;
  readonly se: number;
  readonly precision: number;
  readonly weightFixed: number;
  readonly imputed: boolean;
  readonly mirroredFromLabel?: string;
}

export interface TrimAndFillResult {
  readonly estimator: TrimFillEstimator;
  readonly missingSide: TrimFillMissingSide;
  /** Estimated number of suppressed/missing studies (`k0 >= 0`). */
  readonly k0: number;
  readonly iterations: number;
  readonly converged: boolean;
  /** Trimmed fixed-effect mirror axis `theta*` used to reflect imputed points. */
  readonly mirrorCenterEffect: number;
  readonly imputedStudies: readonly ImputedFunnelStudy[];
  readonly augmentedStudies: readonly FunnelPlotStudyPoint[];
  readonly adjustedFixedEffect: PooledMetaEstimate;
  readonly adjustedRandomEffects: PooledMetaEstimate;
  readonly adjustedHeterogeneity: HeterogeneitySummary;
}

export interface PublicationBiasEvaluationResult {
  readonly studyCount: number;
  readonly alpha: number;
  readonly studies: readonly FunnelPlotStudyPoint[];
  readonly fixedEffect: PooledMetaEstimate;
  readonly randomEffects: PooledMetaEstimate;
  readonly heterogeneity: HeterogeneitySummary;
  readonly egger: EggerRegressionResult;
  readonly begg: BeggMazumdarRankResult;
  readonly trimAndFill: TrimAndFillResult;
  readonly overallBiasDetected: boolean;
  readonly warnings: readonly string[];
}

export interface FunnelPlotSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly xAxisLabel?: string;
  readonly yAxisLabel?: string;
  readonly showStudyLabels?: boolean;
  readonly showImputedStudies?: boolean;
}

// ============================================================================
// Special Mathematical Functions (Pure Deterministic IEEE-754)
// ============================================================================

const Z_975 = 1.959963984540054;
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

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let sum = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i += 1) {
    sum += LANCZOS_COEFFS[i] / (shifted + i);
  }
  const t = shifted + 7.5;
  return (
    0.5 * Math.log(2 * Math.PI) +
    (shifted + 0.5) * Math.log(t) -
    t +
    Math.log(sum)
  );
}

/**
 * Upper regularized incomplete gamma `Q(a, x) = Gamma(a, x) / Gamma(a)`.
 */
function regularizedGammaQ(a: number, x: number): number {
  if (x <= 0) {
    return 1;
  }
  if (!Number.isFinite(x)) {
    return 0;
  }
  const gln = logGamma(a);

  if (x < a + 1) {
    let ap = a;
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n <= 200; n += 1) {
      ap += 1;
      term *= x / ap;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) {
        break;
      }
    }
    const p = sum * Math.exp(-x + a * Math.log(x) - gln);
    return Math.max(0, Math.min(1, 1 - p));
  }

  const tiny = 1e-30;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / (Math.abs(b) < tiny ? tiny : b);
  let h = d;
  for (let i = 1; i <= 200; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) {
      d = tiny;
    }
    c = b + an / c;
    if (Math.abs(c) < tiny) {
      c = tiny;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) {
      break;
    }
  }
  const q = Math.exp(-x + a * Math.log(x) - gln) * h;
  return Math.max(0, Math.min(1, q));
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const tiny = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) {
    d = tiny;
  }
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) {
      d = tiny;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) {
      c = tiny;
    }
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) {
      d = tiny;
    }
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) {
      c = tiny;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) {
      break;
    }
  }
  return h;
}

/**
 * Regularized incomplete beta function `I_x(a, b)`.
 */
function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  const lnBeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const bt = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lnBeta);
  if (x < (a + 1) / (a + b + 2)) {
    return Math.max(0, Math.min(1, (bt * betaContinuedFraction(a, b, x)) / a));
  }
  return Math.max(
    0,
    Math.min(1, 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b),
  );
}

function normalTwoTailedPValue(zStat: number): number {
  if (!Number.isFinite(zStat)) {
    return Number.isNaN(zStat) ? 1 : 0;
  }
  if (zStat === 0) {
    return 1;
  }
  return regularizedGammaQ(0.5, 0.5 * zStat * zStat);
}

function chiSquareUpperTailPValue(qStat: number, df: number): number {
  if (df <= 0 || qStat <= 0) {
    return 1;
  }
  return regularizedGammaQ(0.5 * df, 0.5 * qStat);
}

function studentTTwoTailedPValue(tStat: number, df: number): number {
  if (df <= 0) {
    return 1;
  }
  if (!Number.isFinite(tStat)) {
    return Number.isNaN(tStat) ? 1 : 0;
  }
  if (tStat === 0) {
    return 1;
  }
  const x = df / (df + tStat * tStat);
  return regularizedIncompleteBeta(x, 0.5 * df, 0.5);
}

/**
 * Critical value `t_{1 - alpha/2, df}` via bracketed bisection on the exact
 * Student's t survival function.
 */
function studentTCriticalTwoTailed(df: number, alpha = 0.05): number {
  if (df <= 0) {
    return Z_975;
  }
  let low = 0;
  let high = df === 1 ? 64 : 16;
  while (studentTTwoTailedPValue(high, df) > alpha) {
    high *= 2;
  }
  for (let iter = 0; iter < 64; iter += 1) {
    const mid = 0.5 * (low + high);
    if (studentTTwoTailedPValue(mid, df) > alpha) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return 0.5 * (low + high);
}

// ============================================================================
// Meta-Analytic Pooling & Statistical Engines
// ============================================================================

interface BaselinePoolingBundle {
  readonly fixedEffect: PooledMetaEstimate;
  readonly randomEffects: PooledMetaEstimate;
  readonly heterogeneity: HeterogeneitySummary;
}

function computePoolingBundle(
  studies: readonly { readonly effect: number; readonly se: number }[],
): BaselinePoolingBundle {
  const k = studies.length;
  let sumW = 0;
  let sumWY = 0;
  let sumW2 = 0;

  for (const s of studies) {
    const w = 1 / (s.se * s.se);
    sumW += w;
    sumWY += w * s.effect;
    sumW2 += w * w;
  }

  const feEffect = sumWY / sumW;
  const feSe = 1 / Math.sqrt(sumW);
  const feZ = feEffect / feSe;
  const fixedEffect: PooledMetaEstimate = {
    effect: feEffect,
    se: feSe,
    ci95: [feEffect - Z_975 * feSe, feEffect + Z_975 * feSe],
    zStat: feZ,
    pValueTwoTailed: normalTwoTailedPValue(feZ),
  };

  let qStat = 0;
  for (const s of studies) {
    const w = 1 / (s.se * s.se);
    const diff = s.effect - feEffect;
    qStat += w * diff * diff;
  }
  const dfQ = Math.max(0, k - 1);
  const cFactor = sumW - sumW2 / sumW;
  const tau2 =
    k > 1 && cFactor > 1e-30 ? Math.max(0, (qStat - dfQ) / cFactor) : 0;
  const i2Percent =
    k > 1 && qStat > 1e-30 ? Math.max(0, ((qStat - dfQ) / qStat) * 100) : 0;

  let sumWStar = 0;
  let sumWStarY = 0;
  for (const s of studies) {
    const wStar = 1 / (s.se * s.se + tau2);
    sumWStar += wStar;
    sumWStarY += wStar * s.effect;
  }

  const reEffect = sumWStarY / sumWStar;
  const reSe = 1 / Math.sqrt(sumWStar);
  const reZ = reEffect / reSe;
  const randomEffects: PooledMetaEstimate = {
    effect: reEffect,
    se: reSe,
    ci95: [reEffect - Z_975 * reSe, reEffect + Z_975 * reSe],
    zStat: reZ,
    pValueTwoTailed: normalTwoTailedPValue(reZ),
  };

  return {
    fixedEffect,
    randomEffects,
    heterogeneity: {
      qStat,
      df: dfQ,
      pValueQ: chiSquareUpperTailPValue(qStat, dfQ),
      i2Percent,
      tau2,
    },
  };
}

function computeEggerRegression(
  studies: readonly FunnelStudyInput[],
  alpha: number,
  warnings: string[],
): EggerRegressionResult {
  const k = studies.length;
  const df = Math.max(0, k - 2);

  if (k < 3) {
    warnings.push(
      `Egger linear regression requires at least 3 studies for positive degrees of freedom (received k=${k}).`,
    );
  }

  const precisions = studies.map((s) => 1 / s.se);
  const snds = studies.map((s) => s.effect / s.se);

  let meanX = 0;
  let meanZ = 0;
  for (let i = 0; i < k; i += 1) {
    meanX += precisions[i];
    meanZ += snds[i];
  }
  meanX /= k;
  meanZ /= k;

  let sxx = 0;
  let sxz = 0;
  for (let i = 0; i < k; i += 1) {
    const dx = precisions[i] - meanX;
    const dz = snds[i] - meanZ;
    sxx += dx * dx;
    sxz += dx * dz;
  }

  if (sxx <= 1e-30) {
    warnings.push(
      "All studies share identical standard errors; Egger regression slope and intercept cannot be separated.",
    );
    const meanEffect =
      studies.reduce((acc, s) => acc + s.effect, 0) / studies.length;
    return {
      intercept: 0,
      interceptSe: 0,
      interceptCi95: [0, 0],
      slope: meanEffect,
      slopeSe: 0,
      tStat: 0,
      df,
      pValueTwoTailed: 1,
      residualMeanSquare: 0,
      asymmetryDetected: false,
    };
  }

  const slope = sxz / sxx;
  const intercept = meanZ - slope * meanX;

  if (df === 0) {
    return {
      intercept,
      interceptSe: 0,
      interceptCi95: [intercept, intercept],
      slope,
      slopeSe: 0,
      tStat: 0,
      df: 0,
      pValueTwoTailed: 1,
      residualMeanSquare: 0,
      asymmetryDetected: false,
    };
  }

  let rss = 0;
  for (let i = 0; i < k; i += 1) {
    const fitted = intercept + slope * precisions[i];
    const residual = snds[i] - fitted;
    rss += residual * residual;
  }

  const residualMeanSquare = rss / df;
  const interceptSe = Math.sqrt(
    residualMeanSquare * (1 / k + (meanX * meanX) / sxx),
  );
  const slopeSe = Math.sqrt(residualMeanSquare / sxx);

  let tStat: number;
  let pValueTwoTailed: number;
  if (interceptSe <= 1e-15) {
    if (Math.abs(intercept) <= 1e-12) {
      tStat = 0;
      pValueTwoTailed = 1;
    } else {
      tStat = Math.sign(intercept) * 1e12;
      pValueTwoTailed = 0;
    }
  } else {
    tStat = intercept / interceptSe;
    pValueTwoTailed = studentTTwoTailedPValue(tStat, df);
  }

  const tCrit = studentTCriticalTwoTailed(df, 0.05);
  const halfWidth = tCrit * interceptSe;

  return {
    intercept,
    interceptSe,
    interceptCi95: [intercept - halfWidth, intercept + halfWidth],
    slope,
    slopeSe,
    tStat,
    df,
    pValueTwoTailed,
    residualMeanSquare,
    asymmetryDetected: pValueTwoTailed < alpha,
  };
}

function collectTieGroupCounts(values: readonly number[]): number[] {
  if (values.length === 0) {
    return [];
  }
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[] = [];
  let runLength = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    const scale = Math.max(1, Math.abs(sorted[i]), Math.abs(sorted[i - 1]));
    if (Math.abs(sorted[i] - sorted[i - 1]) <= 1e-14 * scale) {
      runLength += 1;
    } else {
      if (runLength > 1) {
        groups.push(runLength);
      }
      runLength = 1;
    }
  }
  if (runLength > 1) {
    groups.push(runLength);
  }
  return groups;
}

function computeBeggMazumdarRankTest(
  studies: readonly FunnelStudyInput[],
  feEffect: number,
  feSe: number,
  alpha: number,
  useContinuityCorrection: boolean,
): BeggMazumdarRankResult {
  const k = studies.length;
  if (k < 2) {
    return {
      kendallTau: 0,
      kendallTauA: 0,
      scoreS: 0,
      concordantPairs: 0,
      discordantPairs: 0,
      varianceS: 0,
      zStat: 0,
      pValueTwoTailed: 1,
      zStatContinuityCorrected: 0,
      pValueContinuityCorrected: 1,
      asymmetryDetected: false,
    };
  }

  const vStar = feSe * feSe;
  const variances = studies.map((s) => s.se * s.se);
  const standardizedEffects = studies.map((s, idx) => {
    const residualVar = Math.max(1e-30, variances[idx] - vStar);
    return (s.effect - feEffect) / Math.sqrt(residualVar);
  });

  let concordantPairs = 0;
  let discordantPairs = 0;

  for (let i = 0; i < k; i += 1) {
    for (let j = i + 1; j < k; j += 1) {
      const dy = standardizedEffects[j] - standardizedEffects[i];
      const dv = variances[j] - variances[i];
      const yScale = Math.max(
        1,
        Math.abs(standardizedEffects[j]),
        Math.abs(standardizedEffects[i]),
      );
      const vScale = Math.max(1, variances[j], variances[i]);
      const yTied = Math.abs(dy) <= 1e-14 * yScale;
      const vTied = Math.abs(dv) <= 1e-14 * vScale;
      if (yTied || vTied) {
        continue;
      }
      if (dy * dv > 0) {
        concordantPairs += 1;
      } else {
        discordantPairs += 1;
      }
    }
  }

  const scoreS = concordantPairs - discordantPairs;
  const n0 = (k * (k - 1)) / 2;
  const yTies = collectTieGroupCounts(standardizedEffects);
  const vTies = collectTieGroupCounts(variances);

  const n1 = yTies.reduce((acc, t) => acc + (t * (t - 1)) / 2, 0);
  const n2 = vTies.reduce((acc, u) => acc + (u * (u - 1)) / 2, 0);
  const denom = Math.sqrt((n0 - n1) * (n0 - n2));
  const kendallTau = denom > 0 ? scoreS / denom : 0;
  const kendallTauA = n0 > 0 ? scoreS / n0 : 0;

  const sumY18 = yTies.reduce((acc, t) => acc + t * (t - 1) * (2 * t + 5), 0);
  const sumV18 = vTies.reduce((acc, u) => acc + u * (u - 1) * (2 * u + 5), 0);
  let varianceS = (k * (k - 1) * (2 * k + 5) - sumY18 - sumV18) / 18;

  if (k > 2) {
    const sumY3 = yTies.reduce((acc, t) => acc + t * (t - 1) * (t - 2), 0);
    const sumV3 = vTies.reduce((acc, u) => acc + u * (u - 1) * (u - 2), 0);
    varianceS += (sumY3 * sumV3) / (9 * k * (k - 1) * (k - 2));
  }
  const sumY2 = yTies.reduce((acc, t) => acc + t * (t - 1), 0);
  const sumV2 = vTies.reduce((acc, u) => acc + u * (u - 1), 0);
  varianceS += (sumY2 * sumV2) / (2 * k * (k - 1));
  varianceS = Math.max(0, varianceS);

  const sdS = Math.sqrt(varianceS);
  const rawZ = sdS > 0 ? scoreS / sdS : 0;
  const rawP = normalTwoTailedPValue(rawZ);
  const ccScore = Math.sign(scoreS) * Math.max(0, Math.abs(scoreS) - 1);
  const ccZ = sdS > 0 ? ccScore / sdS : 0;
  const ccP = normalTwoTailedPValue(ccZ);

  const primaryZ = useContinuityCorrection ? ccZ : rawZ;
  const primaryP = useContinuityCorrection ? ccP : rawP;

  return {
    kendallTau,
    kendallTauA,
    scoreS,
    concordantPairs,
    discordantPairs,
    varianceS,
    zStat: primaryZ,
    pValueTwoTailed: primaryP,
    zStatContinuityCorrected: ccZ,
    pValueContinuityCorrected: ccP,
    asymmetryDetected: primaryP < alpha,
  };
}

function assignMidranksByAbsDeviation(absDevs: readonly number[]): number[] {
  const n = absDevs.length;
  const indexed = absDevs
    .map((val, idx) => ({ val, idx }))
    .sort((a, b) => a.val - b.val || a.idx - b.idx);

  const ranks = new Array<number>(n).fill(0);
  let start = 0;
  while (start < n) {
    let end = start;
    while (
      end + 1 < n &&
      Math.abs(indexed[end + 1].val - indexed[start].val) <=
        1e-13 * Math.max(1, indexed[end + 1].val, indexed[start].val)
    ) {
      end += 1;
    }
    // 1-based midrank
    const midrank = 0.5 * (start + 1 + (end + 1));
    for (let i = start; i <= end; i += 1) {
      ranks[indexed[i].idx] = midrank;
    }
    start = end + 1;
  }
  return ranks;
}

function estimateMissingCountStep(
  deviations: readonly number[],
  estimator: TrimFillEstimator,
): number {
  const k = deviations.length;
  if (k < 2) {
    return 0;
  }
  const absDevs = deviations.map((d) => Math.abs(d));
  const ranks = assignMidranksByAbsDeviation(absDevs);
  const zeroTol = 1e-12;

  if (estimator === "R0") {
    let maxNegativeRank = 0;
    for (let i = 0; i < k; i += 1) {
      if (deviations[i] < -zeroTol && ranks[i] > maxNegativeRank) {
        maxNegativeRank = ranks[i];
      } else if (
        Math.abs(deviations[i]) <= zeroTol &&
        ranks[i] > maxNegativeRank
      ) {
        maxNegativeRank = Math.max(maxNegativeRank, ranks[i]);
      }
    }
    const gammaStar = k - maxNegativeRank;
    return Math.max(0, Math.min(k - 1, Math.round(gammaStar - 1)));
  }

  let positiveRankSum = 0;
  for (let i = 0; i < k; i += 1) {
    if (deviations[i] > zeroTol) {
      positiveRankSum += ranks[i];
    } else if (Math.abs(deviations[i]) <= zeroTol) {
      positiveRankSum += 0.5 * ranks[i];
    }
  }

  if (estimator === "Q0") {
    const discriminant = Math.max(0, 2 * k * k + 2 * k + 0.25 - 4 * positiveRankSum);
    const q0 = k + 0.5 - Math.sqrt(discriminant);
    return Math.max(0, Math.min(k - 1, Math.round(q0)));
  }

  const l0 = (4 * positiveRankSum - k * (k + 1)) / (2 * k - 1);
  return Math.max(0, Math.min(k - 1, Math.round(l0)));
}

function toPlotPoint(
  study: FunnelStudyInput,
  imputed: boolean,
  mirroredFromLabel?: string,
): FunnelPlotStudyPoint {
  const base: FunnelPlotStudyPoint = {
    label: study.label,
    effect: study.effect,
    se: study.se,
    precision: 1 / study.se,
    weightFixed: 1 / (study.se * study.se),
    imputed,
  };
  return mirroredFromLabel !== undefined
    ? { ...base, mirroredFromLabel }
    : base;
}

function computeDuvalTweedieTrimAndFill(
  studies: readonly FunnelStudyInput[],
  baseline: BaselinePoolingBundle,
  eggerIntercept: number,
  options: EvaluatePublicationBiasOptions,
): TrimAndFillResult {
  const estimator: TrimFillEstimator = options.trimFillEstimator ?? "L0";
  const maxIter = Math.max(1, Math.trunc(options.maxTrimFillIterations ?? 100));
  const observedPoints = studies.map((s) => toPlotPoint(s, false));
  const k = studies.length;

  let candidateSide: "left" | "right" | "none";
  if (options.trimFillSide && options.trimFillSide !== "auto") {
    candidateSide = options.trimFillSide;
  } else if (Math.abs(eggerIntercept) <= 1e-12) {
    const unweightedMean =
      studies.reduce((acc, s) => acc + s.effect, 0) / studies.length;
    const diff = unweightedMean - baseline.fixedEffect.effect;
    if (Math.abs(diff) <= 1e-12) {
      candidateSide = "none";
    } else {
      candidateSide = diff > 0 ? "left" : "right";
    }
  } else {
    candidateSide = eggerIntercept > 0 ? "left" : "right";
  }

  if (k < 3 || candidateSide === "none") {
    return {
      estimator,
      missingSide: "none",
      k0: 0,
      iterations: 1,
      converged: true,
      mirrorCenterEffect: baseline.fixedEffect.effect,
      imputedStudies: [],
      augmentedStudies: observedPoints,
      adjustedFixedEffect: baseline.fixedEffect,
      adjustedRandomEffects: baseline.randomEffects,
      adjustedHeterogeneity: baseline.heterogeneity,
    };
  }

  // Normalize signs so missing studies are always on the left (excess on right)
  const sign = candidateSide === "right" ? -1 : 1;
  const oriented = studies.map((s, idx) => ({
    idx,
    label: s.label,
    effect: sign * s.effect,
    se: s.se,
    weight: 1 / (s.se * s.se),
  }));

  let center = sign * baseline.fixedEffect.effect;
  let prevK0 = -1;
  let currentK0 = 0;
  let iterations = 0;
  let converged = false;
  const seenStates = new Set<string>();

  for (let iter = 1; iter <= maxIter; iter += 1) {
    iterations = iter;
    const deviations = oriented.map((s) => s.effect - center);
    currentK0 = estimateMissingCountStep(deviations, estimator);

    if (currentK0 === prevK0) {
      converged = true;
      break;
    }

    // Rank studies from smallest signed effect to largest so we trim the `currentK0` rightmost
    const rankedBySigned = [...oriented].sort(
      (a, b) => a.effect - b.effect || a.se - b.se || a.idx - b.idx,
    );
    const kept = rankedBySigned.slice(0, k - currentK0);
    let sumW = 0;
    let sumWY = 0;
    for (const s of kept) {
      sumW += s.weight;
      sumWY += s.weight * s.effect;
    }
    const nextCenter = sumWY / sumW;
    const stateKey = `${currentK0}:${nextCenter.toFixed(12)}`;
    if (seenStates.has(stateKey)) {
      center = nextCenter;
      converged = true;
      break;
    }
    seenStates.add(stateKey);
    center = nextCenter;
    prevK0 = currentK0;
  }

  const mirrorCenterEffect = sign * center;
  if (currentK0 === 0) {
    return {
      estimator,
      missingSide: "none",
      k0: 0,
      iterations,
      converged,
      mirrorCenterEffect: baseline.fixedEffect.effect,
      imputedStudies: [],
      augmentedStudies: observedPoints,
      adjustedFixedEffect: baseline.fixedEffect,
      adjustedRandomEffects: baseline.randomEffects,
      adjustedHeterogeneity: baseline.heterogeneity,
    };
  }

  // Reflect the `currentK0` most extreme excess studies across `center`
  const sortedExcessDescending = [...oriented].sort(
    (a, b) => b.effect - a.effect || b.se - a.se || a.idx - b.idx,
  );
  const toMirror = sortedExcessDescending.slice(0, currentK0);

  const imputedStudies: ImputedFunnelStudy[] = toMirror.map((src) => {
    const mirroredOrientedEffect = 2 * center - src.effect;
    return {
      label: `Imputed: ${src.label}`,
      effect: sign * mirroredOrientedEffect,
      se: src.se,
      imputed: true,
      mirroredFromLabel: src.label,
    };
  });

  const augmentedStudies: FunnelPlotStudyPoint[] = [
    ...observedPoints,
    ...imputedStudies.map((imp) =>
      toPlotPoint(imp, true, imp.mirroredFromLabel),
    ),
  ];

  const adjustedPooling = computePoolingBundle(augmentedStudies);

  return {
    estimator,
    missingSide: candidateSide,
    k0: currentK0,
    iterations,
    converged,
    mirrorCenterEffect,
    imputedStudies,
    augmentedStudies,
    adjustedFixedEffect: adjustedPooling.fixedEffect,
    adjustedRandomEffects: adjustedPooling.randomEffects,
    adjustedHeterogeneity: adjustedPooling.heterogeneity,
  };
}

// ============================================================================
// Public Entry Point: evaluatePublicationBias
// ============================================================================

/**
 * Evaluates funnel plot asymmetry and publication bias across a set of
 * quantitative study effect sizes and standard errors.
 */
export function evaluatePublicationBias(
  studies: readonly FunnelStudyInput[],
  options: EvaluatePublicationBiasOptions = {},
): PublicationBiasEvaluationResult {
  if (!Array.isArray(studies) || studies.length === 0) {
    throw new Error(
      "At least one study is required to evaluate publication bias.",
    );
  }

  const alpha = options.alpha ?? 0.05;
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError(
      `Invalid significance threshold alpha=${String(alpha)}; expected 0 < alpha < 1.`,
    );
  }

  const normalizedStudies: FunnelStudyInput[] = studies.map((s, idx) => {
    const label = s.label?.trim() ? s.label.trim() : `Study ${idx + 1}`;
    if (!Number.isFinite(s.effect)) {
      throw new RangeError(
        `Study "${label}" has a non-finite effect size (${String(s.effect)}).`,
      );
    }
    if (!Number.isFinite(s.se) || s.se <= 0) {
      throw new RangeError(
        `Study "${label}" must have a strictly positive finite standard error (received ${String(s.se)}).`,
      );
    }
    return { label, effect: s.effect, se: s.se };
  });

  const warnings: string[] = [];
  if (normalizedStudies.length < 10) {
    warnings.push(
      `Funnel plot asymmetry tests have reduced statistical power when k < 10 (k=${normalizedStudies.length}).`,
    );
  }

  const baseline = computePoolingBundle(normalizedStudies);
  const egger = computeEggerRegression(normalizedStudies, alpha, warnings);
  const begg = computeBeggMazumdarRankTest(
    normalizedStudies,
    baseline.fixedEffect.effect,
    baseline.fixedEffect.se,
    alpha,
    options.beggContinuityCorrection ?? false,
  );
  const trimAndFill = computeDuvalTweedieTrimAndFill(
    normalizedStudies,
    baseline,
    egger.intercept,
    options,
  );

  const studyPoints = normalizedStudies.map((s) => toPlotPoint(s, false));
  const overallBiasDetected =
    egger.asymmetryDetected || begg.asymmetryDetected || trimAndFill.k0 > 0;

  return {
    studyCount: normalizedStudies.length,
    alpha,
    studies: studyPoints,
    fixedEffect: baseline.fixedEffect,
    randomEffects: baseline.randomEffects,
    heterogeneity: baseline.heterogeneity,
    egger,
    begg,
    trimAndFill,
    overallBiasDetected,
    warnings,
  };
}

// ============================================================================
// Standalone Funnel Plot SVG Renderer
// ============================================================================

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNum(val: number, digits = 3): string {
  if (!Number.isFinite(val)) {
    return "0";
  }
  const fixed = val.toFixed(digits);
  return Number(fixed) === 0 ? (0).toFixed(digits) : fixed;
}

/**
 * Renders a standalone Cochrane-convention funnel plot `<svg>` (inverted
 * standard error on vertical axis, effect size on horizontal axis, pseudo-95%
 * confidence funnel cone, observed vs Duval-Tweedie imputed mirror points, and
 * unadjusted/adjusted summary lines).
 */
export function renderFunnelPlotSvg(
  input: PublicationBiasEvaluationResult | readonly FunnelStudyInput[],
  options: FunnelPlotSvgOptions = {},
): string {
  const result: PublicationBiasEvaluationResult = Array.isArray(input)
    ? evaluatePublicationBias(input as readonly FunnelStudyInput[])
    : (input as PublicationBiasEvaluationResult);

  const width = Math.max(420, Math.round(options.width ?? 760));
  const height = Math.max(320, Math.round(options.height ?? 500));
  const title =
    options.title ?? "Publication Bias Funnel Plot (Pseudo-95% CI & Trim-and-Fill)";
  const xAxisLabel = options.xAxisLabel ?? "Effect Size";
  const yAxisLabel = options.yAxisLabel ?? "Standard Error (SE)";
  const showImputed = options.showImputedStudies ?? true;
  const showLabels = options.showStudyLabels ?? false;

  const marginLeft = 74;
  const marginRight = 36;
  const marginTop = 58;
  const marginBottom = 86;
  const plotW = width - marginLeft - marginRight;
  const plotH = height - marginTop - marginBottom;

  const pointsToPlot = showImputed
    ? result.trimAndFill.augmentedStudies
    : result.studies;

  let maxSe = 0;
  for (const pt of pointsToPlot) {
    if (pt.se > maxSe) {
      maxSe = pt.se;
    }
  }
  const yMaxSe = maxSe > 0 ? maxSe * 1.12 : 1;

  const feCenter = result.fixedEffect.effect;
  const adjCenter = result.trimAndFill.adjustedFixedEffect.effect;
  const funnelHalfSpan = Z_975 * yMaxSe;

  let minX = Math.min(feCenter - funnelHalfSpan, adjCenter);
  let maxX = Math.max(feCenter + funnelHalfSpan, adjCenter);
  for (const pt of pointsToPlot) {
    if (pt.effect < minX) {
      minX = pt.effect;
    }
    if (pt.effect > maxX) {
      maxX = pt.effect;
    }
  }
  const rawSpanX = Math.max(1e-6, maxX - minX);
  const padX = rawSpanX * 0.08;
  minX -= padX;
  maxX += padX;
  const spanX = maxX - minX;

  const mapX = (effect: number): number =>
    marginLeft + ((effect - minX) / spanX) * plotW;
  const mapY = (se: number): number => marginTop + (se / yMaxSe) * plotH;

  const apexX = mapX(feCenter);
  const apexY = mapY(0);
  const baseLeftX = mapX(feCenter - Z_975 * yMaxSe);
  const baseRightX = mapX(feCenter + Z_975 * yMaxSe);
  const baseY = mapY(yMaxSe);
  const adjX = mapX(adjCenter);

  const xTicks: string[] = [];
  const xTickCount = 5;
  for (let i = 0; i <= xTickCount; i += 1) {
    const frac = i / xTickCount;
    const val = minX + frac * spanX;
    const px = marginLeft + frac * plotW;
    xTicks.push(
      `<line x1="${formatNum(px, 2)}" y1="${marginTop}" x2="${formatNum(px, 2)}" y2="${marginTop + plotH}" stroke="#e2e8f0" stroke-width="1" />`,
      `<line x1="${formatNum(px, 2)}" y1="${marginTop + plotH}" x2="${formatNum(px, 2)}" y2="${marginTop + plotH + 5}" stroke="#475569" stroke-width="1" />`,
      `<text x="${formatNum(px, 2)}" y="${marginTop + plotH + 20}" text-anchor="middle" font-size="11" fill="#334155">${escapeXml(formatNum(val, 2))}</text>`,
    );
  }

  const yTicks: string[] = [];
  const yTickCount = 5;
  for (let i = 0; i <= yTickCount; i += 1) {
    const frac = i / yTickCount;
    const seVal = frac * yMaxSe;
    const py = marginTop + frac * plotH;
    yTicks.push(
      `<line x1="${marginLeft}" y1="${formatNum(py, 2)}" x2="${marginLeft + plotW}" y2="${formatNum(py, 2)}" stroke="#e2e8f0" stroke-width="1" />`,
      `<line x1="${marginLeft - 5}" y1="${formatNum(py, 2)}" x2="${marginLeft}" y2="${formatNum(py, 2)}" stroke="#475569" stroke-width="1" />`,
      `<text x="${marginLeft - 9}" y="${formatNum(py + 4, 2)}" text-anchor="end" font-size="11" fill="#334155">${escapeXml(formatNum(seVal, 3))}</text>`,
    );
  }

  const pointElements: string[] = [];
  for (const pt of pointsToPlot) {
    const cx = formatNum(mapX(pt.effect), 2);
    const cy = formatNum(mapY(pt.se), 2);
    const tooltip = `${pt.label}: effect=${formatNum(pt.effect, 3)}, SE=${formatNum(pt.se, 3)}${pt.imputed ? " (trim-and-fill imputed)" : ""}`;
    if (pt.imputed) {
      pointElements.push(
        `<circle class="study-point imputed" cx="${cx}" cy="${cy}" r="5" fill="#ffffff" stroke="#d97706" stroke-width="2" stroke-dasharray="2,1"><title>${escapeXml(tooltip)}</title></circle>`,
      );
    } else {
      pointElements.push(
        `<circle class="study-point observed" cx="${cx}" cy="${cy}" r="5" fill="#2563eb" fill-opacity="0.85" stroke="#1e3a8a" stroke-width="1.2"><title>${escapeXml(tooltip)}</title></circle>`,
      );
    }
    if (showLabels) {
      pointElements.push(
        `<text x="${formatNum(mapX(pt.effect) + 8, 2)}" y="${formatNum(mapY(pt.se) + 3, 2)}" font-size="10" fill="#334155">${escapeXml(pt.label)}</text>`,
      );
    }
  }

  const hasTrimFillShift = showImputed && result.trimAndFill.k0 > 0;
  const adjustedLineSvg = hasTrimFillShift
    ? `<line class="adjusted-effect-line" x1="${formatNum(adjX, 2)}" y1="${marginTop}" x2="${formatNum(adjX, 2)}" y2="${marginTop + plotH}" stroke="#d97706" stroke-width="1.8" stroke-dasharray="5,4" />`
    : "";

  const statsSummary =
    `Observed k=${result.studyCount} | Imputed k0=${result.trimAndFill.k0} (${result.trimAndFill.missingSide}) | ` +
    `FE=${formatNum(feCenter, 3)} -> Adj=${formatNum(adjCenter, 3)} | ` +
    `Egger b0=${formatNum(result.egger.intercept, 2)} (p=${formatNum(result.egger.pValueTwoTailed, 3)}) | ` +
    `Begg tau=${formatNum(result.begg.kendallTau, 2)} (p=${formatNum(result.begg.pValueTwoTailed, 3)})`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="8" />`,
    `  <defs>`,
    `    <clipPath id="funnel-plot-clip">`,
    `      <rect x="${marginLeft}" y="${marginTop}" width="${plotW}" height="${plotH}" />`,
    `    </clipPath>`,
    `  </defs>`,
    `  <text x="${width / 2}" y="26" text-anchor="middle" font-size="15" font-weight="600" fill="#0f172a">${escapeXml(title)}</text>`,
    `  <text x="${width / 2}" y="44" text-anchor="middle" font-size="11" fill="#475569">${escapeXml(statsSummary)}</text>`,
    `  <g class="grid">`,
    `    ${xTicks.join("\n    ")}`,
    `    ${yTicks.join("\n    ")}`,
    `  </g>`,
    `  <g clip-path="url(#funnel-plot-clip)">`,
    `    <polygon class="pseudo-ci-cone" points="${formatNum(apexX, 2)},${formatNum(apexY, 2)} ${formatNum(baseLeftX, 2)},${formatNum(baseY, 2)} ${formatNum(baseRightX, 2)},${formatNum(baseY, 2)}" fill="#dbeafe" fill-opacity="0.32" />`,
    `    <line class="funnel-bound-left" x1="${formatNum(apexX, 2)}" y1="${formatNum(apexY, 2)}" x2="${formatNum(baseLeftX, 2)}" y2="${formatNum(baseY, 2)}" stroke="#64748b" stroke-width="1.2" stroke-dasharray="4,3" />`,
    `    <line class="funnel-bound-right" x1="${formatNum(apexX, 2)}" y1="${formatNum(apexY, 2)}" x2="${formatNum(baseRightX, 2)}" y2="${formatNum(baseY, 2)}" stroke="#64748b" stroke-width="1.2" stroke-dasharray="4,3" />`,
    `    <line class="pooled-effect-line" x1="${formatNum(apexX, 2)}" y1="${marginTop}" x2="${formatNum(apexX, 2)}" y2="${marginTop + plotH}" stroke="#1d4ed8" stroke-width="1.8" />`,
    ...(adjustedLineSvg ? [`    ${adjustedLineSvg}`] : []),
    `    ${pointElements.join("\n    ")}`,
    `  </g>`,
    `  <rect x="${marginLeft}" y="${marginTop}" width="${plotW}" height="${plotH}" fill="none" stroke="#334155" stroke-width="1.2" />`,
    `  <text x="${marginLeft + plotW / 2}" y="${marginTop + plotH + 44}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b">${escapeXml(xAxisLabel)}</text>`,
    `  <text x="20" y="${marginTop + plotH / 2}" text-anchor="middle" font-size="12" font-weight="600" fill="#1e293b" transform="rotate(-90 20 ${marginTop + plotH / 2})">${escapeXml(yAxisLabel)}</text>`,
    `  <g class="legend" transform="translate(${marginLeft}, ${height - 20})">`,
    `    <circle cx="6" cy="-4" r="4.5" fill="#2563eb" stroke="#1e3a8a" stroke-width="1.2" />`,
    `    <text x="16" y="0" font-size="11" fill="#334155">Observed Studies</text>`,
    `    <circle cx="132" cy="-4" r="4.5" fill="#ffffff" stroke="#d97706" stroke-width="2" />`,
    `    <text x="142" y="0" font-size="11" fill="#334155">Imputed (Trim &amp; Fill)</text>`,
    `    <line x1="280" y1="-4" x2="300" y2="-4" stroke="#1d4ed8" stroke-width="1.8" />`,
    `    <text x="306" y="0" font-size="11" fill="#334155">Pooled FE</text>`,
    `    <line x1="382" y1="-4" x2="402" y2="-4" stroke="#d97706" stroke-width="1.8" stroke-dasharray="5,4" />`,
    `    <text x="408" y="0" font-size="11" fill="#334155">Adjusted FE</text>`,
    `  </g>`,
    `</svg>`,
  ].join("\n");
}
