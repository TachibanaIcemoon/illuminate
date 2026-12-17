/**
 * Quantitative Meta-Analysis & Standalone Forest Plot SVG Engine
 *
 * Implements inverse-variance fixed-effect and DerSimonian-Laird (1986)
 * random-effects meta-analysis, Cochran's Q heterogeneity test, Higgins &
 * Thompson (2002) I² percentage, between-study variance τ², and publication-grade
 * standalone SVG forest plot rendering.
 */

export interface MetaAnalysisStudyInput {
  /** Human-readable study identifier (e.g. "Smith et al. 2023"). */
  label: string;
  /** Point estimate of study effect size (e.g. SMD, MD, log-OR, log-RR). */
  effect: number;
  /** Standard error of the study effect estimate (must be finite and > 0). */
  se: number;
}

export interface MetaAnalysisOptions {
  /** Confidence level in (0, 1) for intervals; defaults to 0.95 (95% CI). */
  confidenceLevel?: number;
  /** Null-hypothesis effect value for Z-tests and forest plot reference line; defaults to 0. */
  nullEffect?: number;
}

export interface MetaAnalysisStudyEstimate {
  /** Zero-based index of the study in the input list. */
  index: number;
  /** Study identifier. */
  label: string;
  /** Study effect point estimate. */
  effect: number;
  /** Study standard error. */
  se: number;
  /** Within-study sampling variance (se²). */
  variance: number;
  /** Study confidence interval lower bound. */
  ciLower: number;
  /** Study confidence interval upper bound. */
  ciUpper: number;
  /** Raw inverse-variance fixed-effect weight (1 / se²). */
  fixedWeight: number;
  /** Normalized fixed-effect percentage weight (sums to 100 across studies). */
  fixedWeightPct: number;
  /** Raw DerSimonian-Laird random-effects weight (1 / (se² + τ²)). */
  randomWeight: number;
  /** Normalized random-effects percentage weight (sums to 100 across studies). */
  randomWeightPct: number;
}

export interface PooledEffectEstimate {
  /** Pooling model identifier. */
  model: "fixed" | "random";
  /** Pooled effect point estimate. */
  estimate: number;
  /** Standard error of the pooled estimate. */
  se: number;
  /** Confidence interval lower bound. */
  ciLower: number;
  /** Confidence interval upper bound. */
  ciUpper: number;
  /** Confidence interval tuple [ciLower, ciUpper]. */
  ci: [number, number];
  /** Z-test statistic against nullEffect. */
  z: number;
  /** Two-tailed p-value for the pooled effect Z-test. */
  pValue: number;
  /** Sum of unnormalized inverse-variance weights across all studies. */
  totalWeight: number;
}

export interface HeterogeneityStats {
  /** Cochran's Q homogeneity test statistic. */
  cochranQ: number;
  /** Degrees of freedom (k - 1). */
  df: number;
  /** Chi-square upper-tail p-value for Cochran's Q (1 when df === 0). */
  pValue: number;
  /** Higgins & Thompson I² heterogeneity percentage in [0, 100]. */
  i2: number;
  /** DerSimonian-Laird between-study variance estimator τ² (>= 0). */
  tau2: number;
  /** Between-study standard deviation τ = sqrt(τ²). */
  tau: number;
  /** Higgins H² heterogeneity ratio max(1, Q / df). */
  h2: number;
  /** DerSimonian-Laird weight scaling factor C = Σw - (Σw² / Σw). */
  scalingC: number;
}

export interface MetaAnalysisResult {
  /** Number of synthesized studies. */
  k: number;
  /** Confidence level used for all CIs (e.g. 0.95). */
  confidenceLevel: number;
  /** Two-sided standard normal critical value z_(1 - α/2). */
  zCritical: number;
  /** Null-hypothesis effect value (default 0). */
  nullEffect: number;
  /** Per-study estimates, confidence intervals, and fixed/random weights. */
  studies: MetaAnalysisStudyEstimate[];
  /** Inverse-variance fixed-effect pooled summary. */
  fixedEffect: PooledEffectEstimate;
  /** DerSimonian-Laird random-effects pooled summary. */
  randomEffects: PooledEffectEstimate;
  /** Complete heterogeneity diagnostics. */
  heterogeneity: HeterogeneityStats;
  /** Convenience top-level Cochran's Q statistic. */
  cochranQ: number;
  /** Convenience top-level degrees of freedom (k - 1). */
  df: number;
  /** Convenience top-level Higgins I² percentage in [0, 100]. */
  i2: number;
  /** Convenience top-level DerSimonian-Laird τ² between-study variance. */
  tau2: number;
}

export interface ForestPlotSvgOptions {
  /** Plot header title; defaults to "Meta-Analysis Forest Plot". */
  title?: string;
  /** Horizontal axis title; defaults to "Effect Size". */
  effectLabel?: string;
  /** Total SVG width in pixels; defaults to 860. */
  width?: number;
  /** Decimal places for rendered numeric estimates; defaults to 2. */
  decimals?: number;
  /** Whether to render the Fixed-Effect summary diamond row; defaults to true. */
  showFixedEffect?: boolean;
  /** Whether to render the Random-Effects summary diamond row; defaults to true. */
  showRandomEffects?: boolean;
  /** Which model's weights drive study square areas and weight column; defaults to "random". */
  weightDisplay?: "random" | "fixed";
}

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

/**
 * Natural logarithm of the Gamma function ln(Γ(z)) for z > 0 via Lanczos (g = 7).
 */
function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let sum = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i += 1) {
    sum += LANCZOS_COEFFS[i]! / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}

/**
 * Regularized upper incomplete gamma function Q(a, x) = Γ(a, x) / Γ(a) for a > 0, x >= 0.
 */
function regularizedGammaQ(a: number, x: number): number {
  if (x <= 0) {
    return 1;
  }
  const eps = 1e-15;
  const fpMin = 1e-300;
  const logPrefactor = -x + a * Math.log(x) - logGamma(a);

  if (x < a + 1) {
    let ap = a;
    let term = 1 / a;
    let sum = term;
    for (let iter = 1; iter <= 250; iter += 1) {
      ap += 1;
      term *= x / ap;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * eps) {
        break;
      }
    }
    const pLower = Math.exp(logPrefactor) * sum;
    return Math.max(0, Math.min(1, 1 - pLower));
  }

  let b = x + 1 - a;
  let c = 1 / fpMin;
  let d = 1 / (Math.abs(b) < fpMin ? fpMin : b);
  let h = d;
  for (let iter = 1; iter <= 250; iter += 1) {
    const an = -iter * (iter - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < fpMin) {
      d = fpMin;
    }
    c = b + an / c;
    if (Math.abs(c) < fpMin) {
      c = fpMin;
    }
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < eps) {
      break;
    }
  }
  const qUpper = Math.exp(logPrefactor) * h;
  return Math.max(0, Math.min(1, qUpper));
}

/**
 * Standard normal cumulative distribution function Φ(z).
 */
function standardNormalCdf(z: number): number {
  if (z === 0) {
    return 0.5;
  }
  const tail = 0.5 * regularizedGammaQ(0.5, 0.5 * z * z);
  return z > 0 ? 1 - tail : tail;
}

/**
 * Inverse standard normal CDF Φ⁻¹(p) for p in (0, 1) using Acklam's rational
 * initial approximation refined with Halley's method to double precision.
 */
function standardNormalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) {
    throw new RangeError(`Probability p must lie strictly in (0, 1), received ${String(p)}.`);
  }
  if (p === 0.5) {
    return 0;
  }

  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ] as const;
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ] as const;
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ] as const;
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ] as const;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let z: number;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    z =
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    z =
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    z =
      -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }

  const invSqrt2Pi = 1 / Math.sqrt(2 * Math.PI);
  for (let step = 0; step < 2; step += 1) {
    const err = standardNormalCdf(z) - p;
    const pdf = invSqrt2Pi * Math.exp(-0.5 * z * z);
    if (pdf > 0) {
      const u = err / pdf;
      z -= u / (1 + 0.5 * z * u);
    }
  }
  return z;
}

function buildPooledEstimate(
  model: "fixed" | "random",
  weightedEffectSum: number,
  totalWeight: number,
  zCritical: number,
  nullEffect: number,
): PooledEffectEstimate {
  const estimate = weightedEffectSum / totalWeight;
  const se = 1 / Math.sqrt(totalWeight);
  const halfWidth = zCritical * se;
  const ciLower = estimate - halfWidth;
  const ciUpper = estimate + halfWidth;
  const z = (estimate - nullEffect) / se;
  const pValue = z === 0 ? 1 : regularizedGammaQ(0.5, 0.5 * z * z);

  return {
    model,
    estimate,
    se,
    ciLower,
    ciUpper,
    ci: [ciLower, ciUpper],
    z,
    pValue,
    totalWeight,
  };
}

/**
 * Runs inverse-variance fixed-effect and DerSimonian-Laird random-effects
 * quantitative meta-analysis across k >= 1 studies.
 */
export function runMetaAnalysis(
  studies: readonly MetaAnalysisStudyInput[],
  options: MetaAnalysisOptions = {},
): MetaAnalysisResult {
  if (!Array.isArray(studies) || studies.length === 0) {
    throw new Error("runMetaAnalysis requires at least one study.");
  }

  const confidenceLevel = options.confidenceLevel ?? 0.95;
  if (!Number.isFinite(confidenceLevel) || confidenceLevel <= 0 || confidenceLevel >= 1) {
    throw new RangeError(
      `confidenceLevel must be a finite number strictly between 0 and 1, received ${String(confidenceLevel)}.`,
    );
  }

  const nullEffect = options.nullEffect ?? 0;
  if (!Number.isFinite(nullEffect)) {
    throw new RangeError(`nullEffect must be a finite number, received ${String(nullEffect)}.`);
  }

  for (let i = 0; i < studies.length; i += 1) {
    const s = studies[i]!;
    if (typeof s.label !== "string" || s.label.trim().length === 0) {
      throw new Error(`Study at index ${i} must have a non-empty label.`);
    }
    if (!Number.isFinite(s.effect)) {
      throw new RangeError(`Study "${s.label}" at index ${i} has a non-finite effect (${String(s.effect)}).`);
    }
    if (!Number.isFinite(s.se) || s.se <= 0) {
      throw new RangeError(
        `Study "${s.label}" at index ${i} must have a strictly positive finite standard error, received ${String(s.se)}.`,
      );
    }
  }

  const k = studies.length;
  const alpha = 1 - confidenceLevel;
  const zCritical = standardNormalQuantile(1 - 0.5 * alpha);

  const variances: number[] = [];
  const fixedWeights: number[] = [];
  let sumFixedW = 0;
  let sumFixedWSq = 0;
  let sumFixedWY = 0;

  for (let i = 0; i < k; i += 1) {
    const s = studies[i]!;
    const v = s.se * s.se;
    const w = 1 / v;
    variances.push(v);
    fixedWeights.push(w);
    sumFixedW += w;
    sumFixedWSq += w * w;
    sumFixedWY += w * s.effect;
  }

  const fixedEffect = buildPooledEstimate("fixed", sumFixedWY, sumFixedW, zCritical, nullEffect);

  let cochranQ = 0;
  for (let i = 0; i < k; i += 1) {
    const diff = studies[i]!.effect - fixedEffect.estimate;
    cochranQ += fixedWeights[i]! * diff * diff;
  }

  const df = k - 1;
  const scalingC = df > 0 ? Math.max(0, sumFixedW - sumFixedWSq / sumFixedW) : 0;
  const tau2 = df > 0 && scalingC > 0 ? Math.max(0, (cochranQ - df) / scalingC) : 0;
  const tau = Math.sqrt(tau2);
  const i2 = df > 0 && cochranQ > df ? ((cochranQ - df) / cochranQ) * 100 : 0;
  const h2 = df > 0 ? Math.max(1, cochranQ / df) : 1;
  const qPValue = df > 0 ? regularizedGammaQ(0.5 * df, 0.5 * cochranQ) : 1;

  const randomWeights: number[] = [];
  let sumRandomW = 0;
  let sumRandomWY = 0;

  for (let i = 0; i < k; i += 1) {
    const s = studies[i]!;
    const wStar = 1 / (variances[i]! + tau2);
    randomWeights.push(wStar);
    sumRandomW += wStar;
    sumRandomWY += wStar * s.effect;
  }

  const randomEffects = buildPooledEstimate("random", sumRandomWY, sumRandomW, zCritical, nullEffect);

  const studyEstimates: MetaAnalysisStudyEstimate[] = studies.map((s, i) => {
    const halfWidth = zCritical * s.se;
    const fw = fixedWeights[i]!;
    const rw = randomWeights[i]!;
    return {
      index: i,
      label: s.label,
      effect: s.effect,
      se: s.se,
      variance: variances[i]!,
      ciLower: s.effect - halfWidth,
      ciUpper: s.effect + halfWidth,
      fixedWeight: fw,
      fixedWeightPct: (fw / sumFixedW) * 100,
      randomWeight: rw,
      randomWeightPct: (rw / sumRandomW) * 100,
    };
  });

  const heterogeneity: HeterogeneityStats = {
    cochranQ,
    df,
    pValue: qPValue,
    i2,
    tau2,
    tau,
    h2,
    scalingC,
  };

  return {
    k,
    confidenceLevel,
    zCritical,
    nullEffect,
    studies: studyEstimates,
    fixedEffect,
    randomEffects,
    heterogeneity,
    cochranQ,
    df,
    i2,
    tau2,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatCoord(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}

function formatPValue(p: number): string {
  if (p < 0.0001) {
    return "< 0.0001";
  }
  return p.toFixed(4);
}

function computeNiceTicks(minVal: number, maxVal: number, targetCount = 6): {
  domainMin: number;
  domainMax: number;
  ticks: number[];
  tickDecimals: number;
} {
  let lo = minVal;
  let hi = maxVal;
  if (!(hi > lo)) {
    lo -= 0.5;
    hi += 0.5;
  } else {
    const pad = (hi - lo) * 0.06;
    lo -= pad;
    hi += pad;
  }

  const rawStep = (hi - lo) / Math.max(2, targetCount - 1);
  const exponent = Math.floor(Math.log10(rawStep));
  const power = Math.pow(10, exponent);
  const fraction = rawStep / power;
  let niceFraction: number;
  if (fraction <= 1) {
    niceFraction = 1;
  } else if (fraction <= 2) {
    niceFraction = 2;
  } else if (fraction <= 2.5) {
    niceFraction = 2.5;
  } else if (fraction <= 5) {
    niceFraction = 5;
  } else {
    niceFraction = 10;
  }

  const step = niceFraction * power;
  const domainMin = Math.floor(lo / step) * step;
  const domainMax = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  const count = Math.round((domainMax - domainMin) / step);
  for (let i = 0; i <= count; i += 1) {
    const tick = domainMin + i * step;
    ticks.push(Math.abs(tick) < step * 1e-9 ? 0 : tick);
  }

  const stepExponent = Math.floor(Math.log10(step));
  const extraDecimal = niceFraction === 2.5 ? 1 : 0;
  const tickDecimals = Math.max(0, Math.min(6, -stepExponent + extraDecimal));

  return { domainMin, domainMax, ticks, tickDecimals };
}

function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) {
    return label;
  }
  return `${label.slice(0, Math.max(1, maxChars - 1))}…`;
}

/**
 * Renders a publication-ready standalone `<svg>` forest plot from a
 * `MetaAnalysisResult`, including per-study confidence whiskers, inverse-variance
 * weight-proportional squares, fixed/random summary diamonds, null-effect
 * reference line, calibrated horizontal axis, and heterogeneity summary footer.
 */
export function renderForestPlotSvg(
  result: MetaAnalysisResult,
  options: ForestPlotSvgOptions = {},
): string {
  if (!result || !Array.isArray(result.studies) || result.studies.length === 0) {
    throw new Error("renderForestPlotSvg requires a MetaAnalysisResult with at least one study.");
  }

  const title = options.title ?? "Meta-Analysis Forest Plot";
  const effectLabel = options.effectLabel ?? "Effect Size";
  const width = Math.max(640, Math.round(options.width ?? 860));
  const decimals = Math.max(0, Math.min(6, Math.round(options.decimals ?? 2)));
  const showFixedEffect = options.showFixedEffect ?? true;
  const showRandomEffects = options.showRandomEffects ?? true;
  const weightDisplay = options.weightDisplay ?? "random";

  const maxLabelChars = Math.max(12, ...result.studies.map((s) => Math.min(36, s.label.length)));
  const labelColWidth = Math.min(250, Math.max(165, 28 + maxLabelChars * 6.4));
  const rightStatsWidth = 235;
  const leftMargin = 24;
  const rightMargin = 24;
  const plotLeft = leftMargin + labelColWidth;
  const plotRight = width - rightMargin - rightStatsWidth;
  const plotWidth = Math.max(180, plotRight - plotLeft);
  const effectColRight = plotRight + 150;
  const weightColRight = width - rightMargin;

  const titleHeight = 38;
  const headerHeight = 28;
  const rowHeight = 28;
  const summaryRowHeight = 30;
  const summaryCount = (showFixedEffect ? 1 : 0) + (showRandomEffects ? 1 : 0);
  const summaryBlockHeight = summaryCount > 0 ? 12 + summaryCount * summaryRowHeight : 8;
  const axisBlockHeight = 52;
  const footerHeight = 34;

  const studiesTop = titleHeight + headerHeight;
  const studiesBottom = studiesTop + result.studies.length * rowHeight;
  const axisY = studiesBottom + summaryBlockHeight + 6;
  const height = Math.round(axisY + axisBlockHeight + footerHeight);

  let rawMin = result.nullEffect;
  let rawMax = result.nullEffect;
  for (const s of result.studies) {
    if (s.ciLower < rawMin) rawMin = s.ciLower;
    if (s.ciUpper > rawMax) rawMax = s.ciUpper;
  }
  if (showFixedEffect) {
    if (result.fixedEffect.ciLower < rawMin) rawMin = result.fixedEffect.ciLower;
    if (result.fixedEffect.ciUpper > rawMax) rawMax = result.fixedEffect.ciUpper;
  }
  if (showRandomEffects) {
    if (result.randomEffects.ciLower < rawMin) rawMin = result.randomEffects.ciLower;
    if (result.randomEffects.ciUpper > rawMax) rawMax = result.randomEffects.ciUpper;
  }

  const { domainMin, domainMax, ticks, tickDecimals } = computeNiceTicks(rawMin, rawMax, 6);
  const domainSpan = domainMax - domainMin;
  const scaleX = (val: number): number => plotLeft + ((val - domainMin) / domainSpan) * plotWidth;

  const ciPctLabel = `${Math.round(result.confidenceLevel * 1000) / 10}% CI`;
  const weightHeaderLabel = weightDisplay === "fixed" ? "Weight FE" : "Weight RE";

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
  );
  lines.push(`  <title>${escapeXml(title)}</title>`);
  lines.push(
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />`,
  );

  // Title & Column Headers
  lines.push(
    `  <text x="${leftMargin}" y="25" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="15" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>`,
  );
  const headerBaseline = titleHeight + 18;
  lines.push(
    `  <text x="${leftMargin}" y="${headerBaseline}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#334155">Study</text>`,
  );
  lines.push(
    `  <text x="${formatCoord(plotLeft + plotWidth / 2)}" y="${headerBaseline}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#334155">${escapeXml(`${effectLabel} (${ciPctLabel})`)}</text>`,
  );
  lines.push(
    `  <text x="${effectColRight}" y="${headerBaseline}" text-anchor="end" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#334155">${escapeXml(`Estimate [${ciPctLabel}]`)}</text>`,
  );
  lines.push(
    `  <text x="${weightColRight}" y="${headerBaseline}" text-anchor="end" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#334155">${escapeXml(weightHeaderLabel)}</text>`,
  );
  lines.push(
    `  <line x1="${leftMargin}" y1="${studiesTop - 2}" x2="${weightColRight}" y2="${studiesTop - 2}" stroke="#cbd5e1" stroke-width="1.2" />`,
  );

  // Study row backgrounds (rendered prior to reference lines so guide lines stay crisp)
  for (let i = 0; i < result.studies.length; i += 1) {
    if (i % 2 === 1) {
      const rowTop = studiesTop + i * rowHeight;
      lines.push(
        `  <rect x="${leftMargin}" y="${rowTop}" width="${weightColRight - leftMargin}" height="${rowHeight}" fill="#f8fafc" />`,
      );
    }
  }

  // Null-effect vertical dashed reference line
  const nullX = scaleX(result.nullEffect);
  lines.push(
    `  <line class="forest-null-line" x1="${formatCoord(nullX)}" y1="${studiesTop}" x2="${formatCoord(nullX)}" y2="${axisY}" stroke="#64748b" stroke-width="1.2" stroke-dasharray="4 3" />`,
  );

  // Pooled estimate vertical guide line
  if (showRandomEffects || showFixedEffect) {
    const primaryEstimate = showRandomEffects
      ? result.randomEffects.estimate
      : result.fixedEffect.estimate;
    const pooledX = scaleX(primaryEstimate);
    lines.push(
      `  <line class="forest-pooled-guide" x1="${formatCoord(pooledX)}" y1="${studiesTop}" x2="${formatCoord(pooledX)}" y2="${axisY}" stroke="#2563eb" stroke-width="1" stroke-dasharray="2 3" opacity="0.65" />`,
    );
  }

  // Individual study rows
  const maxWeightPct = Math.max(
    1e-9,
    ...result.studies.map((s) =>
      weightDisplay === "fixed" ? s.fixedWeightPct : s.randomWeightPct,
    ),
  );

  for (let i = 0; i < result.studies.length; i += 1) {
    const s = result.studies[i]!;
    const yMid = studiesTop + i * rowHeight + rowHeight / 2;
    const xLow = scaleX(s.ciLower);
    const xHigh = scaleX(s.ciUpper);
    const xEst = scaleX(s.effect);
    const weightPct = weightDisplay === "fixed" ? s.fixedWeightPct : s.randomWeightPct;
    const squareSize = 5 + 10 * Math.sqrt(weightPct / maxWeightPct);
    const halfSq = squareSize / 2;

    const formattedCi = `${s.effect.toFixed(decimals)} [${s.ciLower.toFixed(decimals)}, ${s.ciUpper.toFixed(decimals)}]`;
    const formattedWeight = `${weightPct.toFixed(1)}%`;
    const displayLabel = truncateLabel(s.label, 36);

    lines.push(`  <g class="forest-study-row" data-study-index="${s.index}">`);
    lines.push(`    <title>${escapeXml(`${s.label}: ${formattedCi} (${formattedWeight})`)}</title>`);
    lines.push(
      `    <text x="${leftMargin + 4}" y="${formatCoord(yMid + 4)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" fill="#1e293b">${escapeXml(displayLabel)}</text>`,
    );
    lines.push(
      `    <line x1="${formatCoord(xLow)}" y1="${formatCoord(yMid)}" x2="${formatCoord(xHigh)}" y2="${formatCoord(yMid)}" stroke="#334155" stroke-width="1.5" />`,
    );
    lines.push(
      `    <line x1="${formatCoord(xLow)}" y1="${formatCoord(yMid - 3.5)}" x2="${formatCoord(xLow)}" y2="${formatCoord(yMid + 3.5)}" stroke="#334155" stroke-width="1.3" />`,
    );
    lines.push(
      `    <line x1="${formatCoord(xHigh)}" y1="${formatCoord(yMid - 3.5)}" x2="${formatCoord(xHigh)}" y2="${formatCoord(yMid + 3.5)}" stroke="#334155" stroke-width="1.3" />`,
    );
    lines.push(
      `    <rect class="forest-study-marker" x="${formatCoord(xEst - halfSq)}" y="${formatCoord(yMid - halfSq)}" width="${formatCoord(squareSize)}" height="${formatCoord(squareSize)}" fill="#1d4ed8" rx="1" />`,
    );
    lines.push(
      `    <text x="${effectColRight}" y="${formatCoord(yMid + 4)}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Consolas, monospace" font-size="11.5" fill="#1e293b">${escapeXml(formattedCi)}</text>`,
    );
    lines.push(
      `    <text x="${weightColRight}" y="${formatCoord(yMid + 4)}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Consolas, monospace" font-size="11.5" fill="#475569">${escapeXml(formattedWeight)}</text>`,
    );
    lines.push(`  </g>`);
  }

  // Summary section (Fixed-Effect & DerSimonian-Laird Random-Effects diamonds)
  if (summaryCount > 0) {
    lines.push(
      `  <line x1="${leftMargin}" y1="${studiesBottom + 4}" x2="${weightColRight}" y2="${studiesBottom + 4}" stroke="#cbd5e1" stroke-width="1" />`,
    );

    const summaries: Array<{
      label: string;
      pooled: PooledEffectEstimate;
      fill: string;
      weightText: string;
    }> = [];
    if (showFixedEffect) {
      summaries.push({
        label: "Fixed-Effect (IV)",
        pooled: result.fixedEffect,
        fill: "#0f766e",
        weightText: weightDisplay === "fixed" ? "100.0%" : "—",
      });
    }
    if (showRandomEffects) {
      summaries.push({
        label: "Random-Effects (DL)",
        pooled: result.randomEffects,
        fill: "#1e40af",
        weightText: weightDisplay === "random" ? "100.0%" : "—",
      });
    }

    for (let idx = 0; idx < summaries.length; idx += 1) {
      const item = summaries[idx]!;
      const yMid = studiesBottom + 10 + idx * summaryRowHeight + summaryRowHeight / 2;
      const xLow = scaleX(item.pooled.ciLower);
      const xEst = scaleX(item.pooled.estimate);
      const xHigh = scaleX(item.pooled.ciUpper);
      const halfDiamondH = 6.5;
      const points = [
        `${formatCoord(xLow)},${formatCoord(yMid)}`,
        `${formatCoord(xEst)},${formatCoord(yMid - halfDiamondH)}`,
        `${formatCoord(xHigh)},${formatCoord(yMid)}`,
        `${formatCoord(xEst)},${formatCoord(yMid + halfDiamondH)}`,
      ].join(" ");
      const formattedCi = `${item.pooled.estimate.toFixed(decimals)} [${item.pooled.ciLower.toFixed(decimals)}, ${item.pooled.ciUpper.toFixed(decimals)}]`;

      lines.push(`  <g class="forest-summary-row" data-model="${item.pooled.model}">`);
      lines.push(
        `    <text x="${leftMargin + 4}" y="${formatCoord(yMid + 4)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="700" fill="#0f172a">${escapeXml(item.label)}</text>`,
      );
      lines.push(
        `    <polygon class="forest-pooled-diamond" points="${points}" fill="${item.fill}" />`,
      );
      lines.push(
        `    <text x="${effectColRight}" y="${formatCoord(yMid + 4)}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Consolas, monospace" font-size="11.5" font-weight="700" fill="#0f172a">${escapeXml(formattedCi)}</text>`,
      );
      lines.push(
        `    <text x="${weightColRight}" y="${formatCoord(yMid + 4)}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Consolas, monospace" font-size="11.5" font-weight="700" fill="#0f172a">${escapeXml(item.weightText)}</text>`,
      );
      lines.push(`  </g>`);
    }
  }

  // Horizontal X-Axis & Ticks
  lines.push(
    `  <line x1="${plotLeft}" y1="${axisY}" x2="${plotRight}" y2="${axisY}" stroke="#334155" stroke-width="1.2" />`,
  );
  for (const tick of ticks) {
    const tx = scaleX(tick);
    lines.push(
      `  <line x1="${formatCoord(tx)}" y1="${axisY}" x2="${formatCoord(tx)}" y2="${axisY + 5}" stroke="#334155" stroke-width="1.1" />`,
    );
    lines.push(
      `  <text x="${formatCoord(tx)}" y="${axisY + 18}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Consolas, monospace" font-size="11" fill="#475569">${tick.toFixed(tickDecimals)}</text>`,
    );
  }
  lines.push(
    `  <text x="${formatCoord(plotLeft + plotWidth / 2)}" y="${axisY + 38}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#334155">${escapeXml(effectLabel)}</text>`,
  );

  // Heterogeneity & Test for Overall Effect Footer
  const het = result.heterogeneity;
  const primaryModel = showRandomEffects ? result.randomEffects : result.fixedEffect;
  const primaryTag = showRandomEffects ? "RE" : "FE";
  const footerText =
    `Heterogeneity: Q = ${het.cochranQ.toFixed(2)}, df = ${het.df} (p = ${formatPValue(het.pValue)}); ` +
    `I² = ${het.i2.toFixed(1)}%, τ² = ${het.tau2.toFixed(4)} | ` +
    `Test for overall effect (${primaryTag}): Z = ${primaryModel.z.toFixed(2)} (p = ${formatPValue(primaryModel.pValue)})`;

  lines.push(
    `  <text x="${leftMargin}" y="${height - 12}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11" fill="#475569">${escapeXml(footerText)}</text>`,
  );
  lines.push(`</svg>`);

  return lines.join("\n");
}
