/**
 * Analytical Instrument Quality Control (QC) Engine:
 * Shewhart (Levey-Jennings / I-MR), Exponentially Weighted Moving Average (EWMA),
 * Tabular Cumulative Sum (CUSUM), Western Electric / Westgard / Nelson Multi-Rules,
 * and self-contained SVG QC Chart Renderer.
 *
 * References:
 * - Westgard, J. O. et al., Clin. Chem. 1981, 27 (3), 493-501.
 * - Western Electric Company, Statistical Quality Control Handbook, 1956.
 * - Nelson, L. S., J. Qual. Technol. 1984, 16 (4), 238-239.
 * - Roberts, S. W., Technometrics 1959, 1 (3), 239-250.
 * - Lucas, J. M.; Saccucci, M. S., Technometrics 1990, 32 (1), 1-12.
 * - Page, E. S., Biometrika 1954, 41 (1/2), 100-114.
 * - Montgomery, D. C., Introduction to Statistical Quality Control, 8th ed.
 */

const EPSILON = 1e-12;

/** Span-2 moving-range bias constant d2(2) = 2 / sqrt(pi) */
export const MOVING_RANGE_D2 = 2 / Math.sqrt(Math.PI);

/** Span-2 moving-range SD constant d3(2) = sqrt(2 - 4 / pi) */
export const MOVING_RANGE_D3 = Math.sqrt(2 - 4 / Math.PI);

/** Span-2 moving-range upper control limit factor D4(2) = 1 + 3 * d3(2) / d2(2) */
export const MOVING_RANGE_D4 = 1 + (3 * MOVING_RANGE_D3) / MOVING_RANGE_D2;

export type WesternElectricDefaultRuleCode =
  | '1_3s'
  | '2_2s'
  | 'R_4s'
  | '4_1s'
  | '8_x';

export type QcRuleCode =
  | WesternElectricDefaultRuleCode
  | '1_2s'
  | '2of3_2s'
  | '4of5_1s'
  | '6_trend'
  | '10_x';

export const DEFAULT_WESTERN_ELECTRIC_RULES: readonly WesternElectricDefaultRuleCode[] = [
  '1_3s',
  '2_2s',
  'R_4s',
  '4_1s',
  '8_x',
];

export type SdEstimatorMethod = 'sample' | 'unbiased-sample' | 'moving-range';

export type QcZone = 'C' | 'B' | 'A' | 'beyond-3s';

export type QcControlStatus = 'in-control' | 'warning' | 'out-of-control';

export interface QcObservationInput {
  readonly id?: string;
  readonly label?: string;
  readonly timestamp?: string;
  readonly batchId?: string;
  readonly value: number;
}

export interface QcSvgOptions {
  readonly width?: number;
  readonly height?: number;
  readonly title?: string;
  readonly yAxisLabel?: string;
  readonly xAxisLabel?: string;
  readonly unit?: string;
  readonly showEwmaOverlay?: boolean;
  readonly showCusumPanel?: boolean;
  readonly precision?: number;
}

export interface QcChartOptions {
  /** Target / historical process mean (Center Line). Estimated from baseline observations if omitted. */
  readonly targetMean?: number;
  /** Target / historical process standard deviation (s). Estimated from baseline observations if omitted. */
  readonly targetSd?: number;
  /** Certified Reference Material (CRM) true value for analytical bias% calculation. */
  readonly certifiedValue?: number;
  /** Number of leading observations used for Phase I baseline estimation when targetMean or targetSd is omitted. */
  readonly baselineCount?: number;
  /** Standard deviation estimator when targetSd is omitted (default: 'sample'). */
  readonly sdEstimator?: SdEstimatorMethod;
  /** EWMA smoothing weight lambda in (0, 1] (default: 0.2). */
  readonly ewmaLambda?: number;
  /** EWMA control limit width multiplier L in sigma units (default: 3.0). */
  readonly ewmaL?: number;
  /** Use asymptotic steady-state EWMA limits instead of exact time-varying limits (default: false). */
  readonly ewmaUseAsymptoticLimits?: boolean;
  /** Tabular CUSUM reference allowance k in sigma units (default: 0.5). */
  readonly cusumK?: number;
  /** Tabular CUSUM decision interval h in sigma units (default: 5.0). */
  readonly cusumH?: number;
  /** Tabular CUSUM Fast Initial Response (FIR) headstart in sigma units (default: 0). */
  readonly cusumHeadstart?: number;
  /** Active Western Electric / Westgard / Nelson rules (default: ['1_3s', '2_2s', 'R_4s', '4_1s', '8_x']). */
  readonly enabledRules?: readonly QcRuleCode[];
  /** Require R_4s consecutive points to also exceed opposite ±2s limits (default: false, i.e. |z_i - z_{i-1}| > 4). */
  readonly r4sRequireOpposite2s?: boolean;
  /** SVG rendering configuration. */
  readonly svgOptions?: QcSvgOptions;
}

export interface ShewhartControlLimits {
  readonly centerLine: number;
  readonly sigma: number;
  readonly upper1s: number;
  readonly lower1s: number;
  readonly upperWarningLimit: number;
  readonly lowerWarningLimit: number;
  readonly upperActionLimit: number;
  readonly lowerActionLimit: number;
  readonly movingRangeCenterLine: number;
  readonly movingRangeUcl: number;
}

export interface QcRuleViolation {
  readonly rule: QcRuleCode;
  readonly severity: 'warning' | 'action';
  readonly triggerIndex: number;
  readonly runNumber: number;
  readonly involvedIndices: readonly number[];
  readonly side: 'upper' | 'lower' | 'both' | 'trend';
  readonly description: string;
}

export interface EwmaConfig {
  readonly lambda: number;
  readonly L: number;
  readonly useAsymptoticLimits: boolean;
  readonly asymptoticSigma: number;
  readonly asymptoticUcl: number;
  readonly asymptoticLcl: number;
}

export interface EwmaPoint {
  readonly index: number;
  readonly runNumber: number;
  readonly value: number;
  readonly ewma: number;
  readonly sigmaEwma: number;
  readonly ucl: number;
  readonly lcl: number;
  readonly outOfControl: boolean;
  readonly side: 'upper' | 'lower' | null;
}

export interface CusumConfig {
  readonly k: number;
  readonly h: number;
  readonly K: number;
  readonly H: number;
  readonly headstart: number;
}

export interface CusumPoint {
  readonly index: number;
  readonly runNumber: number;
  readonly value: number;
  readonly cPlus: number;
  readonly cMinus: number;
  readonly sPlus: number;
  readonly sMinus: number;
  readonly nPlus: number;
  readonly nMinus: number;
  readonly decisionIntervalH: number;
  readonly upperAlert: boolean;
  readonly lowerAlert: boolean;
  readonly outOfControl: boolean;
  readonly estimatedShiftOnsetIndex: number | null;
  readonly estimatedShiftedMean: number | null;
}

export interface QcEvaluatedPoint {
  readonly index: number;
  readonly runNumber: number;
  readonly id: string;
  readonly label: string;
  readonly timestamp?: string;
  readonly batchId?: string;
  readonly value: number;
  readonly zScore: number;
  readonly zone: QcZone;
  readonly movingRange: number | null;
  readonly warning2s: boolean;
  readonly action3s: boolean;
  readonly violatedRules: readonly QcRuleCode[];
  readonly ewma: EwmaPoint;
  readonly cusum: CusumPoint;
  readonly status: QcControlStatus;
}

export interface QcSummaryStats {
  readonly count: number;
  readonly sampleMean: number;
  readonly sampleSd: number;
  readonly unbiasedSampleSd: number;
  readonly movingRangeMean: number;
  readonly movingRangeSd: number;
  readonly min: number;
  readonly max: number;
  readonly range: number;
  readonly rsdPercent: number | null;
  readonly bias: number | null;
  readonly biasPercent: number | null;
  readonly inControlCount: number;
  readonly warningCount: number;
  readonly outOfControlCount: number;
  readonly shewhartOutOfControlIndices: readonly number[];
  readonly ewmaOutOfControlIndices: readonly number[];
  readonly cusumOutOfControlIndices: readonly number[];
  readonly anyOutOfControlIndices: readonly number[];
  readonly ruleViolationCounts: Readonly<Record<QcRuleCode, number>>;
  readonly overallStatus: QcControlStatus;
}

export interface QcChartResult {
  readonly limits: ShewhartControlLimits;
  readonly ewmaConfig: EwmaConfig;
  readonly cusumConfig: CusumConfig;
  readonly points: readonly QcEvaluatedPoint[];
  readonly ewma: readonly EwmaPoint[];
  readonly cusum: readonly CusumPoint[];
  readonly violations: readonly QcRuleViolation[];
  readonly summary: QcSummaryStats;
  readonly svg: string;
}

/**
 * Computes Gaussian sample-SD unbiasing constant c4(n) = sqrt(2 / (n - 1)) * Gamma(n / 2) / Gamma((n - 1) / 2)
 * exact to machine precision for all n >= 2.
 */
export function computeC4Factor(n: number): number {
  if (!Number.isInteger(n) || n < 2) {
    throw new RangeError(`computeC4Factor requires an integer sample size n >= 2 (received ${String(n)}).`);
  }
  if (n > 2000) {
    const inv = 1 / n;
    return 1 - 0.25 * inv - (7 / 32) * inv * inv - (19 / 128) * inv * inv * inv;
  }
  // r(k) = Gamma(k / 2) / Gamma((k - 1) / 2); recurrence r(k) = (k - 2) / (2 * r(k - 1))
  let ratio = 1 / Math.sqrt(Math.PI); // r(2)
  for (let k = 3; k <= n; k++) {
    ratio = (k - 2) / (2 * ratio);
  }
  return Math.sqrt(2 / (n - 1)) * ratio;
}

interface NormalizedObservation {
  readonly id: string;
  readonly label: string;
  readonly timestamp?: string;
  readonly batchId?: string;
  readonly value: number;
}

function normalizeObservations(
  observations: readonly (number | QcObservationInput)[],
): NormalizedObservation[] {
  if (!Array.isArray(observations) || observations.length === 0) {
    throw new RangeError('QC analysis requires at least 1 observation.');
  }
  return observations.map((item, idx) => {
    const runNumber = idx + 1;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) {
        throw new RangeError(`Observation at index ${idx} is not a finite number (${String(item)}).`);
      }
      return {
        id: `QC-${runNumber}`,
        label: `Run ${runNumber}`,
        value: item,
      };
    }
    if (item === null || typeof item !== 'object' || !Number.isFinite(item.value)) {
      throw new RangeError(`Observation at index ${idx} has an invalid numeric value.`);
    }
    return {
      id: item.id ?? `QC-${runNumber}`,
      label: item.label ?? `Run ${runNumber}`,
      ...(item.timestamp !== undefined ? { timestamp: item.timestamp } : {}),
      ...(item.batchId !== undefined ? { batchId: item.batchId } : {}),
      value: item.value,
    };
  });
}

function computeBasicSampleStats(values: readonly number[]): {
  mean: number;
  sampleSd: number;
  unbiasedSampleSd: number;
  movingRangeMean: number;
  movingRangeSd: number;
} {
  const n = values.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i]!;
  }
  const mean = sum / n;

  if (n < 2) {
    return {
      mean,
      sampleSd: 0,
      unbiasedSampleSd: 0,
      movingRangeMean: 0,
      movingRangeSd: 0,
    };
  }

  let sumSq = 0;
  let mrSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = values[i]! - mean;
    sumSq += diff * diff;
    if (i > 0) {
      mrSum += Math.abs(values[i]! - values[i - 1]!);
    }
  }

  const sampleSd = Math.sqrt(sumSq / (n - 1));
  const c4 = computeC4Factor(n);
  const unbiasedSampleSd = sampleSd / c4;
  const movingRangeMean = mrSum / (n - 1);
  const movingRangeSd = movingRangeMean / MOVING_RANGE_D2;

  return {
    mean,
    sampleSd,
    unbiasedSampleSd,
    movingRangeMean,
    movingRangeSd,
  };
}

/**
 * Computes Shewhart / Levey-Jennings center line, ±1s zone bounds, ±2s warning limits,
 * ±3s action control limits, and I-MR moving-range limits.
 */
export function computeShewhartControlLimits(
  values: readonly number[],
  options: {
    readonly targetMean?: number;
    readonly targetSd?: number;
    readonly baselineCount?: number;
    readonly sdEstimator?: SdEstimatorMethod;
  } = {},
): ShewhartControlLimits {
  if (values.length === 0) {
    throw new RangeError('Cannot compute Shewhart control limits from an empty dataset.');
  }
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) {
      throw new RangeError(`Value at index ${i} must be finite.`);
    }
  }

  if (options.targetMean !== undefined && !Number.isFinite(options.targetMean)) {
    throw new RangeError('targetMean must be a finite number.');
  }
  if (options.targetSd !== undefined && (!Number.isFinite(options.targetSd) || options.targetSd <= 0)) {
    throw new RangeError('targetSd must be a finite positive number.');
  }

  const baselineLen =
    options.baselineCount !== undefined
      ? options.baselineCount
      : values.length;

  if (!Number.isInteger(baselineLen) || baselineLen < 1 || baselineLen > values.length) {
    throw new RangeError(
      `baselineCount must be an integer between 1 and ${values.length} (received ${String(options.baselineCount)}).`,
    );
  }

  if (options.targetSd === undefined && baselineLen < 2) {
    throw new RangeError(
      'At least 2 baseline observations are required to estimate standard deviation when targetSd is omitted.',
    );
  }

  const baselineSlice = values.slice(0, baselineLen);
  const stats = computeBasicSampleStats(baselineSlice);

  const centerLine = options.targetMean ?? stats.mean;
  const sdEstimator = options.sdEstimator ?? 'sample';

  let sigma: number;
  if (options.targetSd !== undefined) {
    sigma = options.targetSd;
  } else if (sdEstimator === 'moving-range') {
    sigma = stats.movingRangeSd;
  } else if (sdEstimator === 'unbiased-sample') {
    sigma = stats.unbiasedSampleSd;
  } else {
    sigma = stats.sampleSd;
  }

  if (!Number.isFinite(sigma) || sigma <= 0) {
    throw new RangeError(
      'Estimated standard deviation is zero (constant baseline observations); supply a positive targetSd.',
    );
  }

  const mrCenter =
    options.targetSd !== undefined && baselineLen < 2
      ? options.targetSd * MOVING_RANGE_D2
      : stats.movingRangeMean > 0
        ? stats.movingRangeMean
        : sigma * MOVING_RANGE_D2;

  return {
    centerLine,
    sigma,
    upper1s: centerLine + sigma,
    lower1s: centerLine - sigma,
    upperWarningLimit: centerLine + 2 * sigma,
    lowerWarningLimit: centerLine - 2 * sigma,
    upperActionLimit: centerLine + 3 * sigma,
    lowerActionLimit: centerLine - 3 * sigma,
    movingRangeCenterLine: mrCenter,
    movingRangeUcl: MOVING_RANGE_D4 * mrCenter,
  };
}

/**
 * Computes Exponentially Weighted Moving Average (EWMA) series:
 * Z_0 = CL, Z_t = lambda * x_t + (1 - lambda) * Z_{t-1},
 * with exact time-varying standard error sigma_Z(t) = sigma * sqrt((lambda / (2 - lambda)) * (1 - (1 - lambda)^(2t)))
 * and asymptotic limits CL +/- L * sigma * sqrt(lambda / (2 - lambda)).
 */
export function computeEwmaSeries(
  values: readonly number[],
  centerLine: number,
  sigma: number,
  options: {
    readonly lambda?: number;
    readonly L?: number;
    readonly useAsymptoticLimits?: boolean;
  } = {},
): { config: EwmaConfig; points: EwmaPoint[] } {
  const lambda = options.lambda ?? 0.2;
  const L = options.L ?? 3.0;
  const useAsymptoticLimits = options.useAsymptoticLimits ?? false;

  if (!Number.isFinite(lambda) || lambda <= 0 || lambda > 1) {
    throw new RangeError(`ewmaLambda must lie in (0, 1] (received ${String(lambda)}).`);
  }
  if (!Number.isFinite(L) || L <= 0) {
    throw new RangeError(`ewmaL must be strictly positive (received ${String(L)}).`);
  }
  if (!Number.isFinite(sigma) || sigma <= 0) {
    throw new RangeError('sigma must be strictly positive.');
  }

  const asymptoticFactor = Math.sqrt(lambda / (2 - lambda));
  const asymptoticSigma = sigma * asymptoticFactor;
  const asymptoticUcl = centerLine + L * asymptoticSigma;
  const asymptoticLcl = centerLine - L * asymptoticSigma;

  const points: EwmaPoint[] = [];
  const oneMinusLambda = 1 - lambda;
  const oneMinusLambdaSq = oneMinusLambda * oneMinusLambda;
  let decayPower = 1; // (1 - lambda)^(2t)
  let zPrev = centerLine;

  for (let i = 0; i < values.length; i++) {
    const x = values[i]!;
    const z = lambda * x + oneMinusLambda * zPrev;
    zPrev = z;

    decayPower *= oneMinusLambdaSq;
    const exactSigma = sigma * Math.sqrt((lambda / (2 - lambda)) * (1 - decayPower));
    const sigmaEwma = useAsymptoticLimits ? asymptoticSigma : exactSigma;
    const ucl = centerLine + L * sigmaEwma;
    const lcl = centerLine - L * sigmaEwma;

    let side: 'upper' | 'lower' | null = null;
    if (z > ucl + EPSILON * sigma) {
      side = 'upper';
    } else if (z < lcl - EPSILON * sigma) {
      side = 'lower';
    }

    points.push({
      index: i,
      runNumber: i + 1,
      value: x,
      ewma: z,
      sigmaEwma,
      ucl,
      lcl,
      outOfControl: side !== null,
      side,
    });
  }

  return {
    config: {
      lambda,
      L,
      useAsymptoticLimits,
      asymptoticSigma,
      asymptoticUcl,
      asymptoticLcl,
    },
    points,
  };
}

/**
 * Computes two-sided Tabular CUSUM (Page 1954; Montgomery Ch. 9.1):
 * C_t^+ = max(0, x_t - (CL + K) + C_{t-1}^+)
 * C_t^- = max(0, (CL - K) - x_t + C_{t-1}^-)
 * where K = k * sigma and decision threshold H = h * sigma.
 */
export function computeTabularCusum(
  values: readonly number[],
  centerLine: number,
  sigma: number,
  options: {
    readonly k?: number;
    readonly h?: number;
    readonly headstart?: number;
  } = {},
): { config: CusumConfig; points: CusumPoint[] } {
  const k = options.k ?? 0.5;
  const h = options.h ?? 5.0;
  const headstart = options.headstart ?? 0;

  if (!Number.isFinite(k) || k < 0) {
    throw new RangeError(`cusumK must be >= 0 (received ${String(k)}).`);
  }
  if (!Number.isFinite(h) || h <= 0) {
    throw new RangeError(`cusumH must be > 0 (received ${String(h)}).`);
  }
  if (!Number.isFinite(headstart) || headstart < 0 || headstart >= h) {
    throw new RangeError(`cusumHeadstart must lie in [0, cusumH) (received ${String(headstart)}).`);
  }
  if (!Number.isFinite(sigma) || sigma <= 0) {
    throw new RangeError('sigma must be strictly positive.');
  }

  const K = k * sigma;
  const H = h * sigma;

  let cPlus = headstart * sigma;
  let cMinus = headstart * sigma;
  let nPlus = headstart > 0 ? 1 : 0;
  let nMinus = headstart > 0 ? 1 : 0;

  const points: CusumPoint[] = [];

  for (let i = 0; i < values.length; i++) {
    const x = values[i]!;
    const rawPlus = x - (centerLine + K) + cPlus;
    if (rawPlus > EPSILON * sigma) {
      cPlus = rawPlus;
      nPlus += 1;
    } else {
      cPlus = 0;
      nPlus = 0;
    }

    const rawMinus = centerLine - K - x + cMinus;
    if (rawMinus > EPSILON * sigma) {
      cMinus = rawMinus;
      nMinus += 1;
    } else {
      cMinus = 0;
      nMinus = 0;
    }

    const upperAlert = cPlus > H + EPSILON * sigma;
    const lowerAlert = cMinus > H + EPSILON * sigma;
    const outOfControl = upperAlert || lowerAlert;

    let estimatedShiftOnsetIndex: number | null = null;
    let estimatedShiftedMean: number | null = null;

    if (upperAlert && nPlus > 0) {
      estimatedShiftOnsetIndex = Math.max(0, i - nPlus + 1);
      estimatedShiftedMean = centerLine + K + cPlus / nPlus;
    } else if (lowerAlert && nMinus > 0) {
      estimatedShiftOnsetIndex = Math.max(0, i - nMinus + 1);
      estimatedShiftedMean = centerLine - K - cMinus / nMinus;
    }

    points.push({
      index: i,
      runNumber: i + 1,
      value: x,
      cPlus,
      cMinus,
      sPlus: cPlus / sigma,
      sMinus: cMinus / sigma,
      nPlus,
      nMinus,
      decisionIntervalH: H,
      upperAlert,
      lowerAlert,
      outOfControl,
      estimatedShiftOnsetIndex,
      estimatedShiftedMean,
    });
  }

  return {
    config: { k, h, K, H, headstart },
    points,
  };
}

/**
 * Evaluates Western Electric / Westgard / Nelson QC drift and random-error rules
 * across standardized z-scores z_i = (x_i - CL) / sigma.
 *
 * Default active rules:
 * - 1_3s: 1 point beyond ±3s
 * - 2_2s: 2 consecutive points beyond ±2s on the same side of CL
 * - R_4s: Range between 2 consecutive points exceeds 4s (|z_i - z_{i-1}| > 4)
 * - 4_1s: 4 consecutive points beyond ±1s on the same side of CL
 * - 8_x : 8 consecutive points on the same side of CL
 */
export function evaluateWesternElectricRules(
  zScores: readonly number[],
  enabledRules: readonly QcRuleCode[] = DEFAULT_WESTERN_ELECTRIC_RULES,
  options: { readonly r4sRequireOpposite2s?: boolean } = {},
): QcRuleViolation[] {
  const ruleSet = new Set<QcRuleCode>(enabledRules);
  const r4sRequireOpposite2s = options.r4sRequireOpposite2s ?? false;
  const violations: QcRuleViolation[] = [];

  for (let i = 0; i < zScores.length; i++) {
    const z = zScores[i]!;
    const runNumber = i + 1;

    // 1_2s (Warning rule)
    if (ruleSet.has('1_2s') && Math.abs(z) > 2 + EPSILON) {
      const side = z > 0 ? 'upper' : 'lower';
      violations.push({
        rule: '1_2s',
        severity: 'warning',
        triggerIndex: i,
        runNumber,
        involvedIndices: [i],
        side,
        description: `Run ${runNumber} exceeded ${side === 'upper' ? '+2s' : '-2s'} warning limit (z = ${z.toFixed(2)}).`,
      });
    }

    // 1_3s: Single observation beyond ±3s
    if (ruleSet.has('1_3s') && Math.abs(z) > 3 + EPSILON) {
      const side = z > 0 ? 'upper' : 'lower';
      violations.push({
        rule: '1_3s',
        severity: 'action',
        triggerIndex: i,
        runNumber,
        involvedIndices: [i],
        side,
        description: `Run ${runNumber} exceeded ${side === 'upper' ? '+3s' : '-3s'} action limit (z = ${z.toFixed(2)}).`,
      });
    }

    // 2_2s: 2 consecutive observations beyond ±2s on the same side
    if (ruleSet.has('2_2s') && i >= 1) {
      const zPrev = zScores[i - 1]!;
      const bothUpper = zPrev > 2 + EPSILON && z > 2 + EPSILON;
      const bothLower = zPrev < -2 - EPSILON && z < -2 - EPSILON;
      if (bothUpper || bothLower) {
        const side = bothUpper ? 'upper' : 'lower';
        violations.push({
          rule: '2_2s',
          severity: 'action',
          triggerIndex: i,
          runNumber,
          involvedIndices: [i - 1, i],
          side,
          description: `Runs ${i}–${runNumber} consecutively exceeded ${side === 'upper' ? '+2s' : '-2s'} on the same side.`,
        });
      }
    }

    // 2of3_2s: Western Electric Zone A (2 of 3 consecutive points beyond ±2s on same side, triggered at i)
    if (ruleSet.has('2of3_2s') && i >= 2) {
      const windowIdx = [i - 2, i - 1, i];
      if (z > 2 + EPSILON) {
        const matched = windowIdx.filter((idx) => zScores[idx]! > 2 + EPSILON);
        if (matched.length >= 2) {
          violations.push({
            rule: '2of3_2s',
            severity: 'action',
            triggerIndex: i,
            runNumber,
            involvedIndices: matched,
            side: 'upper',
            description: `2 of 3 consecutive runs ending at Run ${runNumber} exceeded +2s.`,
          });
        }
      } else if (z < -2 - EPSILON) {
        const matched = windowIdx.filter((idx) => zScores[idx]! < -2 - EPSILON);
        if (matched.length >= 2) {
          violations.push({
            rule: '2of3_2s',
            severity: 'action',
            triggerIndex: i,
            runNumber,
            involvedIndices: matched,
            side: 'lower',
            description: `2 of 3 consecutive runs ending at Run ${runNumber} exceeded -2s.`,
          });
        }
      }
    }

    // R_4s: Consecutive point-to-point range exceeds 4s
    if (ruleSet.has('R_4s') && i >= 1) {
      const zPrev = zScores[i - 1]!;
      const deltaZ = Math.abs(z - zPrev);
      const opposite2s =
        (zPrev > 2 + EPSILON && z < -2 - EPSILON) ||
        (zPrev < -2 - EPSILON && z > 2 + EPSILON);
      const triggered = r4sRequireOpposite2s ? opposite2s : deltaZ > 4 + EPSILON;
      if (triggered) {
        violations.push({
          rule: 'R_4s',
          severity: 'action',
          triggerIndex: i,
          runNumber,
          involvedIndices: [i - 1, i],
          side: 'both',
          description: `Range between Runs ${i} and ${runNumber} exceeded 4s (|Δz| = ${deltaZ.toFixed(2)}).`,
        });
      }
    }

    // 4_1s: 4 consecutive observations beyond ±1s on the same side
    if (ruleSet.has('4_1s') && i >= 3) {
      const indices = [i - 3, i - 2, i - 1, i];
      const allUpper = indices.every((idx) => zScores[idx]! > 1 + EPSILON);
      const allLower = indices.every((idx) => zScores[idx]! < -1 - EPSILON);
      if (allUpper || allLower) {
        const side = allUpper ? 'upper' : 'lower';
        violations.push({
          rule: '4_1s',
          severity: 'action',
          triggerIndex: i,
          runNumber,
          involvedIndices: indices,
          side,
          description: `4 consecutive runs (${i - 2}–${runNumber}) exceeded ${side === 'upper' ? '+1s' : '-1s'} on the same side.`,
        });
      }
    }

    // 4of5_1s: Western Electric Zone B (4 of 5 consecutive points beyond ±1s on same side, triggered at i)
    if (ruleSet.has('4of5_1s') && i >= 4) {
      const windowIdx = [i - 4, i - 3, i - 2, i - 1, i];
      if (z > 1 + EPSILON) {
        const matched = windowIdx.filter((idx) => zScores[idx]! > 1 + EPSILON);
        if (matched.length >= 4) {
          violations.push({
            rule: '4of5_1s',
            severity: 'action',
            triggerIndex: i,
            runNumber,
            involvedIndices: matched,
            side: 'upper',
            description: `4 of 5 consecutive runs ending at Run ${runNumber} exceeded +1s.`,
          });
        }
      } else if (z < -1 - EPSILON) {
        const matched = windowIdx.filter((idx) => zScores[idx]! < -1 - EPSILON);
        if (matched.length >= 4) {
          violations.push({
            rule: '4of5_1s',
            severity: 'action',
            triggerIndex: i,
            runNumber,
            involvedIndices: matched,
            side: 'lower',
            description: `4 of 5 consecutive runs ending at Run ${runNumber} exceeded -1s.`,
          });
        }
      }
    }

    // 6_trend: Nelson Rule 3 (6 consecutive strictly increasing or strictly decreasing runs)
    if (ruleSet.has('6_trend') && i >= 5) {
      const indices = [i - 5, i - 4, i - 3, i - 2, i - 1, i];
      let increasing = true;
      let decreasing = true;
      for (let m = 1; m < indices.length; m++) {
        const prevVal = zScores[indices[m - 1]!]!;
        const currVal = zScores[indices[m]!]!;
        if (!(currVal > prevVal + EPSILON)) increasing = false;
        if (!(currVal < prevVal - EPSILON)) decreasing = false;
      }
      if (increasing || decreasing) {
        violations.push({
          rule: '6_trend',
          severity: 'action',
          triggerIndex: i,
          runNumber,
          involvedIndices: indices,
          side: 'trend',
          description: `6 consecutive runs (${i - 4}–${runNumber}) exhibited monotonic ${increasing ? 'upward' : 'downward'} drift.`,
        });
      }
    }

    // 8_x: 8 consecutive observations on the same side of the center line
    if (ruleSet.has('8_x') && i >= 7) {
      const indices = [i - 7, i - 6, i - 5, i - 4, i - 3, i - 2, i - 1, i];
      const allAbove = indices.every((idx) => zScores[idx]! > EPSILON);
      const allBelow = indices.every((idx) => zScores[idx]! < -EPSILON);
      if (allAbove || allBelow) {
        const side = allAbove ? 'upper' : 'lower';
        violations.push({
          rule: '8_x',
          severity: 'action',
          triggerIndex: i,
          runNumber,
          involvedIndices: indices,
          side,
          description: `8 consecutive runs (${i - 6}–${runNumber}) fell ${side === 'upper' ? 'above' : 'below'} the center line.`,
        });
      }
    }

    // 10_x: 10 consecutive observations on the same side of the center line
    if (ruleSet.has('10_x') && i >= 9) {
      const indices = [i - 9, i - 8, i - 7, i - 6, i - 5, i - 4, i - 3, i - 2, i - 1, i];
      const allAbove = indices.every((idx) => zScores[idx]! > EPSILON);
      const allBelow = indices.every((idx) => zScores[idx]! < -EPSILON);
      if (allAbove || allBelow) {
        const side = allAbove ? 'upper' : 'lower';
        violations.push({
          rule: '10_x',
          severity: 'action',
          triggerIndex: i,
          runNumber,
          involvedIndices: indices,
          side,
          description: `10 consecutive runs (${i - 8}–${runNumber}) fell ${side === 'upper' ? 'above' : 'below'} the center line.`,
        });
      }
    }
  }

  return violations;
}

function classifyZone(z: number): QcZone {
  const absZ = Math.abs(z);
  if (absZ > 3 + EPSILON) return 'beyond-3s';
  if (absZ > 2 + EPSILON) return 'A';
  if (absZ > 1 + EPSILON) return 'B';
  return 'C';
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatNum(value: number, precision: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toFixed(precision)).toString();
}

/**
 * Renders a self-contained analytical QC chart `<svg>` with Shewhart ±1s/±2s/±3s limits,
 * optional EWMA smooth trend & exact time-varying control-limit envelope, rule violation badges,
 * and optional stacked Tabular CUSUM (+C+ / -C- vs ±H) drift subpanel.
 */
export function renderQcChartSvg(
  data: {
    readonly limits: ShewhartControlLimits;
    readonly points: readonly QcEvaluatedPoint[];
    readonly ewmaConfig: EwmaConfig;
    readonly cusumConfig: CusumConfig;
    readonly summary: QcSummaryStats;
  },
  options: QcSvgOptions = {},
): string {
  const showEwma = options.showEwmaOverlay ?? true;
  const showCusum = options.showCusumPanel ?? true;
  const width = options.width ?? 860;
  const height = options.height ?? (showCusum ? 540 : 350);
  const precision = options.precision ?? 3;
  const unitSuffix = options.unit ? ` (${options.unit})` : '';
  const title = options.title ?? 'Analytical Instrument QC Chart (Shewhart / EWMA / CUSUM)';
  const yAxisLabel = (options.yAxisLabel ?? 'Response') + unitSuffix;
  const xAxisLabel = options.xAxisLabel ?? 'QC Run';

  const padLeft = 74;
  const padRight = 78;
  const padTop = 58;
  const padBottom = 46;
  const plotWidth = Math.max(120, width - padLeft - padRight);

  const usableHeight = Math.max(140, height - padTop - padBottom);
  const gapHeight = showCusum ? 32 : 0;
  const topHeight = showCusum ? Math.round((usableHeight - gapHeight) * 0.62) : usableHeight;
  const bottomHeight = showCusum ? usableHeight - gapHeight - topHeight : 0;

  const topY0 = padTop;
  const topY1 = padTop + topHeight;
  const botY0 = topY1 + gapHeight;
  const botY1 = botY0 + bottomHeight;

  const n = data.points.length;
  const xForIndex = (idx: number): number =>
    n <= 1 ? padLeft + plotWidth / 2 : padLeft + (idx / (n - 1)) * plotWidth;

  // Determine Y bounds for Shewhart + EWMA panel (always encompass at least CL ± 3.5s)
  const { limits } = data;
  let yMin = limits.centerLine - 3.6 * limits.sigma;
  let yMax = limits.centerLine + 3.6 * limits.sigma;
  for (const pt of data.points) {
    if (pt.value < yMin) yMin = pt.value;
    if (pt.value > yMax) yMax = pt.value;
    if (showEwma) {
      if (pt.ewma.lcl < yMin) yMin = pt.ewma.lcl;
      if (pt.ewma.ucl > yMax) yMax = pt.ewma.ucl;
    }
  }
  const yPad = (yMax - yMin) * 0.08 || limits.sigma * 0.5;
  yMin -= yPad;
  yMax += yPad;

  const yTopScale = (val: number): number =>
    topY1 - ((val - yMin) / (yMax - yMin)) * topHeight;

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
  );
  lines.push(
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="8" />`,
  );

  // Header & status badge
  const statusColor =
    data.summary.overallStatus === 'out-of-control'
      ? '#dc2626'
      : data.summary.overallStatus === 'warning'
        ? '#d97706'
        : '#059669';
  const statusBg =
    data.summary.overallStatus === 'out-of-control'
      ? '#fee2e2'
      : data.summary.overallStatus === 'warning'
        ? '#fef3c7'
        : '#d1fae5';
  const statusLabel =
    data.summary.overallStatus === 'out-of-control'
      ? 'OUT OF CONTROL'
      : data.summary.overallStatus === 'warning'
        ? 'WARNING (2s)'
        : 'IN CONTROL';

  lines.push(
    `  <text x="${padLeft}" y="24" font-family="system-ui, -apple-system, sans-serif" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>`,
  );
  const subtitle = `CL = ${formatNum(limits.centerLine, precision)} | s = ${formatNum(limits.sigma, precision)}${data.summary.rsdPercent !== null ? ` | %RSD = ${formatNum(data.summary.rsdPercent, 2)}%` : ''} | n = ${n}`;
  lines.push(
    `  <text x="${padLeft}" y="42" font-family="system-ui, -apple-system, sans-serif" font-size="11" fill="#475569">${escapeXml(subtitle)}</text>`,
  );

  const badgeWidth = 118;
  const badgeX = width - padRight - badgeWidth;
  lines.push(
    `  <rect x="${badgeX}" y="12" width="${badgeWidth}" height="22" rx="11" fill="${statusBg}" stroke="${statusColor}" stroke-width="1" />`,
  );
  lines.push(
    `  <text x="${badgeX + badgeWidth / 2}" y="27" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10" font-weight="700" fill="${statusColor}">${statusLabel}</text>`,
  );

  // Top panel background & zone shading
  lines.push(
    `  <rect x="${padLeft}" y="${topY0}" width="${plotWidth}" height="${topHeight}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />`,
  );

  // Horizontal Shewhart reference lines
  const refLines: readonly {
    val: number;
    label: string;
    color: string;
    dash: string;
    strokeWidth: number;
  }[] = [
    { val: limits.upperActionLimit, label: '+3s UCL', color: '#dc2626', dash: '5,3', strokeWidth: 1.3 },
    { val: limits.upperWarningLimit, label: '+2s UWL', color: '#d97706', dash: '4,3', strokeWidth: 1.1 },
    { val: limits.upper1s, label: '+1s', color: '#94a3b8', dash: '2,3', strokeWidth: 0.9 },
    { val: limits.centerLine, label: 'CL', color: '#0f172a', dash: '', strokeWidth: 1.3 },
    { val: limits.lower1s, label: '-1s', color: '#94a3b8', dash: '2,3', strokeWidth: 0.9 },
    { val: limits.lowerWarningLimit, label: '-2s LWL', color: '#d97706', dash: '4,3', strokeWidth: 1.1 },
    { val: limits.lowerActionLimit, label: '-3s LCL', color: '#dc2626', dash: '5,3', strokeWidth: 1.3 },
  ];

  for (const ref of refLines) {
    const y = yTopScale(ref.val);
    const dashAttr = ref.dash ? ` stroke-dasharray="${ref.dash}"` : '';
    lines.push(
      `  <line x1="${padLeft}" y1="${y.toFixed(2)}" x2="${padLeft + plotWidth}" y2="${y.toFixed(2)}" stroke="${ref.color}" stroke-width="${ref.strokeWidth}"${dashAttr} />`,
    );
    lines.push(
      `  <text x="${padLeft + plotWidth + 5}" y="${(y + 3.5).toFixed(2)}" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" font-weight="600" fill="${ref.color}">${escapeXml(ref.label)}</text>`,
    );
    lines.push(
      `  <text x="${padLeft - 6}" y="${(y + 3.5).toFixed(2)}" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#475569">${escapeXml(formatNum(ref.val, precision))}</text>`,
    );
  }

  // Y-axis label for Shewhart panel
  lines.push(
    `  <text x="16" y="${(topY0 + topHeight / 2).toFixed(2)}" text-anchor="middle" transform="rotate(-90 16 ${(topY0 + topHeight / 2).toFixed(2)})" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="#334155">${escapeXml(yAxisLabel)}</text>`,
  );

  // EWMA time-varying limit envelope & smooth curve
  if (showEwma && n >= 1) {
    const ewmaUclPts = data.points
      .map((pt, idx) => `${xForIndex(idx).toFixed(2)},${yTopScale(pt.ewma.ucl).toFixed(2)}`)
      .join(' ');
    const ewmaLclPts = data.points
      .map((pt, idx) => `${xForIndex(idx).toFixed(2)},${yTopScale(pt.ewma.lcl).toFixed(2)}`)
      .join(' ');
    const ewmaTracePts = data.points
      .map((pt, idx) => `${xForIndex(idx).toFixed(2)},${yTopScale(pt.ewma.ewma).toFixed(2)}`)
      .join(' ');

    if (n > 1) {
      lines.push(
        `  <polyline fill="none" stroke="#6366f1" stroke-width="1" stroke-dasharray="2,2" opacity="0.75" points="${ewmaUclPts}" />`,
      );
      lines.push(
        `  <polyline fill="none" stroke="#6366f1" stroke-width="1" stroke-dasharray="2,2" opacity="0.75" points="${ewmaLclPts}" />`,
      );
      lines.push(
        `  <polyline fill="none" stroke="#4f46e5" stroke-width="1.8" points="${ewmaTracePts}" />`,
      );
    }
  }

  // Shewhart raw observation polyline
  if (n > 1) {
    const shewhartPts = data.points
      .map((pt, idx) => `${xForIndex(idx).toFixed(2)},${yTopScale(pt.value).toFixed(2)}`)
      .join(' ');
    lines.push(
      `  <polyline fill="none" stroke="#0284c7" stroke-width="1.4" points="${shewhartPts}" />`,
    );
  }

  // Shewhart point markers & violation annotations
  for (let i = 0; i < n; i++) {
    const pt = data.points[i]!;
    const cx = xForIndex(i);
    const cy = yTopScale(pt.value);
    const fill =
      pt.status === 'out-of-control'
        ? '#dc2626'
        : pt.status === 'warning'
          ? '#f59e0b'
          : '#0284c7';
    const radius = pt.status === 'out-of-control' ? 4.8 : pt.status === 'warning' ? 4.2 : 3.4;
    const rulesAttr = pt.violatedRules.join(',');
    const tooltip = `${pt.label}: ${formatNum(pt.value, precision)} (z = ${pt.zScore.toFixed(2)}, EWMA = ${formatNum(pt.ewma.ewma, precision)}${rulesAttr ? `, rules: ${rulesAttr}` : ''})`;

    lines.push(
      `  <circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${radius}" fill="${fill}" stroke="#ffffff" stroke-width="1.1" data-point-index="${i}" data-status="${pt.status}" data-rules="${escapeXml(rulesAttr)}"><title>${escapeXml(tooltip)}</title></circle>`,
    );

    if (pt.violatedRules.length > 0) {
      const labelY = pt.zScore >= 0 ? Math.max(topY0 + 11, cy - 8) : Math.min(topY1 - 4, cy + 14);
      lines.push(
        `  <text x="${cx.toFixed(2)}" y="${labelY.toFixed(2)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="8.5" font-weight="700" fill="#b91c1c">${escapeXml(pt.violatedRules.join('+'))}</text>`,
      );
    }
  }

  // Optional Bottom Panel: Tabular CUSUM (+C+ and -C-)
  if (showCusum) {
    lines.push(
      `  <rect x="${padLeft}" y="${botY0}" width="${plotWidth}" height="${bottomHeight}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" />`,
    );

    const H = data.cusumConfig.H;
    let cMax = H * 1.25;
    for (const pt of data.points) {
      if (pt.cusum.cPlus > cMax) cMax = pt.cusum.cPlus;
      if (pt.cusum.cMinus > cMax) cMax = pt.cusum.cMinus;
    }
    cMax *= 1.08;

    const yBotScale = (signedCusum: number): number =>
      botY0 + bottomHeight / 2 - (signedCusum / (2 * cMax)) * bottomHeight;

    const yZero = yBotScale(0);
    const yPlusH = yBotScale(H);
    const yMinusH = yBotScale(-H);

    lines.push(
      `  <line x1="${padLeft}" y1="${yZero.toFixed(2)}" x2="${padLeft + plotWidth}" y2="${yZero.toFixed(2)}" stroke="#334155" stroke-width="1" />`,
    );
    lines.push(
      `  <line x1="${padLeft}" y1="${yPlusH.toFixed(2)}" x2="${padLeft + plotWidth}" y2="${yPlusH.toFixed(2)}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="5,3" />`,
    );
    lines.push(
      `  <line x1="${padLeft}" y1="${yMinusH.toFixed(2)}" x2="${padLeft + plotWidth}" y2="${yMinusH.toFixed(2)}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="5,3" />`,
    );

    lines.push(
      `  <text x="${padLeft + plotWidth + 5}" y="${(yPlusH + 3.5).toFixed(2)}" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" font-weight="600" fill="#dc2626">+H</text>`,
    );
    lines.push(
      `  <text x="${padLeft + plotWidth + 5}" y="${(yZero + 3.5).toFixed(2)}" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#334155">0</text>`,
    );
    lines.push(
      `  <text x="${padLeft + plotWidth + 5}" y="${(yMinusH + 3.5).toFixed(2)}" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" font-weight="600" fill="#dc2626">-H</text>`,
    );

    lines.push(
      `  <text x="${padLeft - 6}" y="${(yPlusH + 3.5).toFixed(2)}" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#475569">+${escapeXml(formatNum(H, precision))}</text>`,
    );
    lines.push(
      `  <text x="${padLeft - 6}" y="${(yMinusH + 3.5).toFixed(2)}" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#475569">-${escapeXml(formatNum(H, precision))}</text>`,
    );

    lines.push(
      `  <text x="16" y="${(botY0 + bottomHeight / 2).toFixed(2)}" text-anchor="middle" transform="rotate(-90 16 ${(botY0 + bottomHeight / 2).toFixed(2)})" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="#334155">CUSUM (C+ / -C-)</text>`,
    );

    if (n > 1) {
      const cPlusPts = data.points
        .map((pt, idx) => `${xForIndex(idx).toFixed(2)},${yBotScale(pt.cusum.cPlus).toFixed(2)}`)
        .join(' ');
      const cMinusPts = data.points
        .map((pt, idx) => `${xForIndex(idx).toFixed(2)},${yBotScale(-pt.cusum.cMinus).toFixed(2)}`)
        .join(' ');
      lines.push(
        `  <polyline fill="none" stroke="#0d9488" stroke-width="1.6" points="${cPlusPts}" />`,
      );
      lines.push(
        `  <polyline fill="none" stroke="#7c3aed" stroke-width="1.6" points="${cMinusPts}" />`,
      );
    }

    for (let i = 0; i < n; i++) {
      const pt = data.points[i]!;
      const cx = xForIndex(i);
      if (pt.cusum.upperAlert) {
        lines.push(
          `  <circle cx="${cx.toFixed(2)}" cy="${yBotScale(pt.cusum.cPlus).toFixed(2)}" r="4" fill="#dc2626" stroke="#ffffff" stroke-width="1" data-cusum-alert="upper" data-point-index="${i}" />`,
        );
      }
      if (pt.cusum.lowerAlert) {
        lines.push(
          `  <circle cx="${cx.toFixed(2)}" cy="${yBotScale(-pt.cusum.cMinus).toFixed(2)}" r="4" fill="#dc2626" stroke="#ffffff" stroke-width="1" data-cusum-alert="lower" data-point-index="${i}" />`,
        );
      }
    }
  }

  // X-axis tick marks & run labels
  const axisY = showCusum ? botY1 : topY1;
  const maxTicks = 12;
  const tickStep = Math.max(1, Math.ceil(n / maxTicks));
  for (let i = 0; i < n; i += tickStep) {
    const x = xForIndex(i);
    lines.push(
      `  <line x1="${x.toFixed(2)}" y1="${axisY}" x2="${x.toFixed(2)}" y2="${axisY + 4}" stroke="#64748b" stroke-width="1" />`,
    );
    lines.push(
      `  <text x="${x.toFixed(2)}" y="${axisY + 16}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#475569">${i + 1}</text>`,
    );
  }
  if (n > 1 && (n - 1) % tickStep !== 0) {
    const xLast = xForIndex(n - 1);
    lines.push(
      `  <line x1="${xLast.toFixed(2)}" y1="${axisY}" x2="${xLast.toFixed(2)}" y2="${axisY + 4}" stroke="#64748b" stroke-width="1" />`,
    );
    lines.push(
      `  <text x="${xLast.toFixed(2)}" y="${axisY + 16}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="9.5" fill="#475569">${n}</text>`,
    );
  }

  lines.push(
    `  <text x="${padLeft + plotWidth / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="600" fill="#334155">${escapeXml(xAxisLabel)}</text>`,
  );

  lines.push('</svg>');
  return lines.join('\n');
}

/**
 * Full analytical QC multi-chart evaluation:
 * - Computes Shewhart center line, ±2s warning limits & ±3s action limits
 * - Computes EWMA trend and exact time-varying / asymptotic control limits
 * - Computes two-sided Tabular CUSUM drift detectors and shift onset estimates
 * - Flags Western Electric / Westgard / Nelson drift rules (1_3s, 2_2s, R_4s, 4_1s, 8_x)
 * - Renders a publication-ready `<svg>` control chart
 */
export function analyzeShewhartEwmaQcChart(
  observations: readonly (number | QcObservationInput)[],
  options: QcChartOptions = {},
): QcChartResult {
  const normalized = normalizeObservations(observations);
  const values = normalized.map((obs) => obs.value);

  const limits = computeShewhartControlLimits(values, {
    ...(options.targetMean !== undefined ? { targetMean: options.targetMean } : {}),
    ...(options.targetSd !== undefined ? { targetSd: options.targetSd } : {}),
    ...(options.baselineCount !== undefined ? { baselineCount: options.baselineCount } : {}),
    ...(options.sdEstimator !== undefined ? { sdEstimator: options.sdEstimator } : {}),
  });

  const zScores = values.map((v) => (v - limits.centerLine) / limits.sigma);

  const { config: ewmaConfig, points: ewma } = computeEwmaSeries(
    values,
    limits.centerLine,
    limits.sigma,
    {
      ...(options.ewmaLambda !== undefined ? { lambda: options.ewmaLambda } : {}),
      ...(options.ewmaL !== undefined ? { L: options.ewmaL } : {}),
      ...(options.ewmaUseAsymptoticLimits !== undefined
        ? { useAsymptoticLimits: options.ewmaUseAsymptoticLimits }
        : {}),
    },
  );

  const { config: cusumConfig, points: cusum } = computeTabularCusum(
    values,
    limits.centerLine,
    limits.sigma,
    {
      ...(options.cusumK !== undefined ? { k: options.cusumK } : {}),
      ...(options.cusumH !== undefined ? { h: options.cusumH } : {}),
      ...(options.cusumHeadstart !== undefined ? { headstart: options.cusumHeadstart } : {}),
    },
  );

  const enabledRules = options.enabledRules ?? DEFAULT_WESTERN_ELECTRIC_RULES;
  const violations = evaluateWesternElectricRules(zScores, enabledRules, {
    ...(options.r4sRequireOpposite2s !== undefined
      ? { r4sRequireOpposite2s: options.r4sRequireOpposite2s }
      : {}),
  });

  // Index violations by triggerIndex
  const rulesByTrigger = new Map<number, QcRuleCode[]>();
  const actionRulesByTrigger = new Map<number, QcRuleCode[]>();
  for (const v of violations) {
    const list = rulesByTrigger.get(v.triggerIndex) ?? [];
    list.push(v.rule);
    rulesByTrigger.set(v.triggerIndex, list);

    if (v.severity === 'action') {
      const actionList = actionRulesByTrigger.get(v.triggerIndex) ?? [];
      actionList.push(v.rule);
      actionRulesByTrigger.set(v.triggerIndex, actionList);
    }
  }

  const shewhartOutOfControlIndices: number[] = [];
  const ewmaOutOfControlIndices: number[] = [];
  const cusumOutOfControlIndices: number[] = [];
  const anyOutOfControlIndices: number[] = [];

  let inControlCount = 0;
  let warningCount = 0;
  let outOfControlCount = 0;

  const points: QcEvaluatedPoint[] = normalized.map((obs, idx) => {
    const z = zScores[idx]!;
    const zone = classifyZone(z);
    const movingRange = idx > 0 ? Math.abs(obs.value - values[idx - 1]!) : null;
    const warning2s = Math.abs(z) > 2 + EPSILON;
    const action3s = Math.abs(z) > 3 + EPSILON;
    const violatedRules = rulesByTrigger.get(idx) ?? [];
    const hasShewhartAction = (actionRulesByTrigger.get(idx)?.length ?? 0) > 0;
    const ewmaPt = ewma[idx]!;
    const cusumPt = cusum[idx]!;

    if (hasShewhartAction) shewhartOutOfControlIndices.push(idx);
    if (ewmaPt.outOfControl) ewmaOutOfControlIndices.push(idx);
    if (cusumPt.outOfControl) cusumOutOfControlIndices.push(idx);

    const isOutOfControl = hasShewhartAction || ewmaPt.outOfControl || cusumPt.outOfControl;
    let status: QcControlStatus;
    if (isOutOfControl) {
      status = 'out-of-control';
      outOfControlCount += 1;
      anyOutOfControlIndices.push(idx);
    } else if (warning2s || violatedRules.includes('1_2s')) {
      status = 'warning';
      warningCount += 1;
    } else {
      status = 'in-control';
      inControlCount += 1;
    }

    return {
      index: idx,
      runNumber: idx + 1,
      id: obs.id,
      label: obs.label,
      ...(obs.timestamp !== undefined ? { timestamp: obs.timestamp } : {}),
      ...(obs.batchId !== undefined ? { batchId: obs.batchId } : {}),
      value: obs.value,
      zScore: z,
      zone,
      movingRange,
      warning2s,
      action3s,
      violatedRules,
      ewma: ewmaPt,
      cusum: cusumPt,
      status,
    };
  });

  const fullStats = computeBasicSampleStats(values);
  let min = values[0]!;
  let max = values[0]!;
  for (let i = 1; i < values.length; i++) {
    const v = values[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const rsdPercent =
    Math.abs(fullStats.mean) > EPSILON
      ? (fullStats.sampleSd / Math.abs(fullStats.mean)) * 100
      : null;

  const referenceTrue = options.certifiedValue ?? options.targetMean;
  const bias = referenceTrue !== undefined ? fullStats.mean - referenceTrue : null;
  const biasPercent =
    referenceTrue !== undefined && Math.abs(referenceTrue) > EPSILON
      ? ((fullStats.mean - referenceTrue) / Math.abs(referenceTrue)) * 100
      : null;

  const ruleViolationCounts: Record<QcRuleCode, number> = {
    '1_3s': 0,
    '2_2s': 0,
    R_4s: 0,
    '4_1s': 0,
    '8_x': 0,
    '1_2s': 0,
    '2of3_2s': 0,
    '4of5_1s': 0,
    '6_trend': 0,
    '10_x': 0,
  };
  for (const v of violations) {
    ruleViolationCounts[v.rule] += 1;
  }

  const overallStatus: QcControlStatus =
    outOfControlCount > 0
      ? 'out-of-control'
      : warningCount > 0
        ? 'warning'
        : 'in-control';

  const summary: QcSummaryStats = {
    count: values.length,
    sampleMean: fullStats.mean,
    sampleSd: fullStats.sampleSd,
    unbiasedSampleSd: fullStats.unbiasedSampleSd,
    movingRangeMean: fullStats.movingRangeMean,
    movingRangeSd: fullStats.movingRangeSd,
    min,
    max,
    range: max - min,
    rsdPercent,
    bias,
    biasPercent,
    inControlCount,
    warningCount,
    outOfControlCount,
    shewhartOutOfControlIndices,
    ewmaOutOfControlIndices,
    cusumOutOfControlIndices,
    anyOutOfControlIndices,
    ruleViolationCounts,
    overallStatus,
  };

  const svg = renderQcChartSvg(
    { limits, points, ewmaConfig, cusumConfig, summary },
    options.svgOptions,
  );

  return {
    limits,
    ewmaConfig,
    cusumConfig,
    points,
    ewma,
    cusum,
    violations,
    summary,
    svg,
  };
}
