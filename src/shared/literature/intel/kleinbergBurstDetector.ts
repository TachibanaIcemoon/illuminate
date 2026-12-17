/**
 * Research Frontier Burst Detector — Deterministic 2-State Kleinberg Viterbi /
 * Poisson Log-Likelihood Ratio Timeline Finder.
 *
 * Models each research topic's annual mention or citation stream across `T` ordered
 * years using a 2-state inhomogeneous Poisson hidden automaton (Kleinberg, KDD 2002):
 *   - State 0 (baseline): expected rate `lambda_{0,t} = p_0 * E_t`
 *   - State 1 (burst):    elevated rate `lambda_{1,t} = s * lambda_{0,t}` (`s > 1`)
 *
 * The per-year Poisson log-likelihood ratio between state 1 and state 0 is:
 *   `LLR_t = ln(P(r_t | lambda_{1,t}) / P(r_t | lambda_{0,t})) = r_t * ln(s) - (s - 1) * lambda_{0,t}`
 *
 * Upward transitions `0 -> 1` incur cost `tau(0 -> 1) = gamma * ln(T)` (with initial
 * anchor state `q_{-1} = 0`), while `0 -> 0`, `1 -> 1`, and `1 -> 0` incur cost `0`.
 * Deterministic Viterbi dynamic programming (tie-breaking toward baseline state 0)
 * recovers optimal burst intervals `[startYear, endYear]`.
 */

/** Detected research frontier citation/keyword burst episode. */
export interface TopicCitationBurst {
  term: string;
  startYear: number;
  endYear: number;
  burstStrength: number;
  peakRatio: number;
}

/** Flat observation for a single `(term, year)` count. */
export interface TermYearObservation {
  readonly term: string;
  readonly year: number;
  readonly count: number;
  /** Optional corpus volume denominator (total papers/citations/tokens in `year`). */
  readonly total?: number;
}

/** Per-year term frequency snapshot. */
export interface YearlyTermBucket {
  readonly year: number;
  readonly counts: Readonly<Record<string, number>>;
  /** Optional corpus volume denominator (total papers/citations/tokens in `year`). */
  readonly total?: number;
}

/** Per-term annual count series. */
export interface TermYearlySeries {
  readonly term: string;
  readonly yearlyCounts:
    | Readonly<Record<number, number>>
    | ReadonlyArray<{ readonly year: number; readonly count: number; readonly total?: number }>;
}

/**
 * Supported input formats for `detectTopicCitationBursts`:
 * - Term-keyed dictionary: `{ [term]: { [year]: count } }` (or year-keyed `{ [year]: { [term]: count } }`)
 * - Array of flat `{ term, year, count, total? }` observations
 * - Array of `{ year, counts: { [term]: count }, total? }` yearly buckets
 * - Array of `{ term, yearlyCounts }` per-term series
 */
export type YearlyTermCountsInput =
  | Readonly<Record<string, Readonly<Record<number, number>>>>
  | ReadonlyArray<TermYearObservation>
  | ReadonlyArray<YearlyTermBucket>
  | ReadonlyArray<TermYearlySeries>;

/** Hyperparameters and filtering controls for 2-state Kleinberg burst detection. */
export interface KleinbergBurstOptions {
  /**
   * Multiplicative rate scaling factor `s > 1` for the burst state (`lambda_1 = s * lambda_0`).
   * @default 2.0
   */
  readonly s?: number;
  /**
   * Upward transition penalty multiplier `gamma >= 0`, giving `tau(0 -> 1) = gamma * ln(T)`.
   * @default 1.0
   */
  readonly gamma?: number;
  /**
   * Minimum cumulative Poisson log-likelihood ratio (`burstStrength`) required to emit a burst.
   * @default 0
   */
  readonly minBurstStrength?: number;
  /**
   * Minimum burst span in inclusive calendar years (`endYear - startYear + 1`).
   * @default 1
   */
  readonly minBurstLength?: number;
  /**
   * Minimum total count across the timeline for a term to be evaluated.
   * @default 1
   */
  readonly minTotalCount?: number;
  /**
   * Optional per-year corpus denominator `{ [year]: totalDocsOrCitations }` for exposure normalization.
   */
  readonly yearlyTotals?: Readonly<Record<number, number>>;
  /**
   * When `true` and `yearlyTotals` is not supplied, normalizes each year's exposure by the sum
   * of counts across all input terms in that year.
   * @default false
   */
  readonly normalizeByYearSum?: boolean;
  /**
   * Fill unobserved intermediate integer years in `[minYear, maxYear]` with `0` counts.
   * @default true
   */
  readonly fillMissingYears?: boolean;
  /**
   * Optional maximum number of top-ranked bursts to return.
   */
  readonly topK?: number;
}

/** Detailed 2-state Viterbi trajectory for a single term across the analyzed annual grid. */
export interface TermBurstTimeline {
  readonly term: string;
  readonly years: readonly number[];
  readonly counts: readonly number[];
  readonly baselineExpected: readonly number[];
  readonly logLikelihoodRatios: readonly number[];
  readonly states: readonly (0 | 1)[];
  readonly transitionCost: number;
  readonly bursts: readonly TopicCitationBurst[];
}

interface ValidatedOptions {
  readonly s: number;
  readonly gamma: number;
  readonly minBurstStrength: number;
  readonly minBurstLength: number;
  readonly minTotalCount: number;
  readonly yearlyTotals?: Readonly<Record<number, number>>;
  readonly normalizeByYearSum: boolean;
  readonly fillMissingYears: boolean;
  readonly topK?: number;
}

interface NormalizedCorpus {
  readonly years: readonly number[];
  readonly termCounts: ReadonlyMap<string, ReadonlyMap<number, number>>;
  readonly explicitYearTotals: ReadonlyMap<number, number>;
}

const MAX_CONTIGUOUS_YEAR_SPAN = 10_000;

function isReadonlyArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isIntegerString(key: string): boolean {
  const trimmed = key.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return false;
  }
  return Number.isSafeInteger(Number(trimmed));
}

function assertValidYear(year: number): void {
  if (!Number.isFinite(year) || !Number.isInteger(year)) {
    throw new RangeError(`Expected finite integer year, received ${String(year)}`);
  }
}

function assertValidNonNegativeCount(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Expected finite non-negative ${label}, received ${String(value)}`);
  }
}

function validateOptions(opts?: KleinbergBurstOptions): ValidatedOptions {
  const s = opts?.s ?? 2.0;
  if (!Number.isFinite(s) || s <= 1) {
    throw new RangeError(`Kleinberg scaling parameter 's' must be finite and > 1, received ${String(s)}`);
  }

  const gamma = opts?.gamma ?? 1.0;
  if (!Number.isFinite(gamma) || gamma < 0) {
    throw new RangeError(`Kleinberg transition parameter 'gamma' must be finite and >= 0, received ${String(gamma)}`);
  }

  const minBurstStrength = opts?.minBurstStrength ?? 0;
  if (!Number.isFinite(minBurstStrength) || minBurstStrength < 0) {
    throw new RangeError(
      `Option 'minBurstStrength' must be finite and >= 0, received ${String(minBurstStrength)}`,
    );
  }

  const minBurstLength = opts?.minBurstLength ?? 1;
  if (!Number.isFinite(minBurstLength) || !Number.isInteger(minBurstLength) || minBurstLength < 1) {
    throw new RangeError(
      `Option 'minBurstLength' must be a positive integer >= 1, received ${String(minBurstLength)}`,
    );
  }

  const minTotalCount = opts?.minTotalCount ?? 1;
  if (!Number.isFinite(minTotalCount) || minTotalCount < 0) {
    throw new RangeError(`Option 'minTotalCount' must be finite and >= 0, received ${String(minTotalCount)}`);
  }

  const topK = opts?.topK;
  if (topK !== undefined && (!Number.isFinite(topK) || !Number.isInteger(topK) || topK < 0)) {
    throw new RangeError(`Option 'topK' must be a non-negative integer, received ${String(topK)}`);
  }

  return {
    s,
    gamma,
    minBurstStrength,
    minBurstLength,
    minTotalCount,
    yearlyTotals: opts?.yearlyTotals,
    normalizeByYearSum: opts?.normalizeByYearSum ?? false,
    fillMissingYears: opts?.fillMissingYears ?? true,
    topK,
  };
}

function normalizeYearlyTermCounts(
  input: YearlyTermCountsInput,
  fillMissingYears: boolean,
  optsYearlyTotals?: Readonly<Record<number, number>>,
): NormalizedCorpus {
  const termMap = new Map<string, Map<number, number>>();
  const yearSet = new Set<number>();
  const explicitYearTotals = new Map<number, number>();

  const addObservation = (term: string, year: number, count: number, total?: number): void => {
    if (term.trim().length === 0) {
      return;
    }
    assertValidYear(year);
    assertValidNonNegativeCount(count, `count for term "${term}" in year ${year}`);
    yearSet.add(year);

    let perYear = termMap.get(term);
    if (!perYear) {
      perYear = new Map<number, number>();
      termMap.set(term, perYear);
    }
    perYear.set(year, (perYear.get(year) ?? 0) + count);

    if (total !== undefined) {
      assertValidNonNegativeCount(total, `yearly total in year ${year}`);
      const existingTotal = explicitYearTotals.get(year);
      if (existingTotal !== undefined && Math.abs(existingTotal - total) > 1e-9) {
        throw new RangeError(
          `Conflicting explicit totals for year ${year}: ${existingTotal} vs ${total}`,
        );
      }
      explicitYearTotals.set(year, total);
    }
  };

  const recordYearOnlyTotal = (year: number, total: number): void => {
    assertValidYear(year);
    assertValidNonNegativeCount(total, `yearly total in year ${year}`);
    yearSet.add(year);
    explicitYearTotals.set(year, total);
  };

  if (isReadonlyArray(input)) {
    for (const rawItem of input) {
      if (typeof rawItem !== "object" || rawItem === null) {
        continue;
      }
      if ("counts" in rawItem && typeof rawItem.counts === "object" && rawItem.counts !== null) {
        const bucket = rawItem as YearlyTermBucket;
        assertValidYear(bucket.year);
        yearSet.add(bucket.year);
        if (bucket.total !== undefined) {
          recordYearOnlyTotal(bucket.year, bucket.total);
        }
        for (const [term, count] of Object.entries(bucket.counts)) {
          addObservation(term, bucket.year, count);
        }
      } else if ("yearlyCounts" in rawItem) {
        const series = rawItem as TermYearlySeries;
        if (isReadonlyArray(series.yearlyCounts)) {
          for (const pt of series.yearlyCounts) {
            addObservation(series.term, pt.year, pt.count, pt.total);
          }
        } else {
          for (const [yearKey, count] of Object.entries(series.yearlyCounts)) {
            addObservation(series.term, Number(yearKey), count);
          }
        }
      } else if ("term" in rawItem && "year" in rawItem && "count" in rawItem) {
        const obs = rawItem as TermYearObservation;
        addObservation(obs.term, obs.year, obs.count, obs.total);
      }
    }
  } else if (typeof input === "object" && input !== null) {
    const outerEntries = Object.entries(input);
    if (outerEntries.length > 0) {
      const allOuterAreIntegers = outerEntries.every(([k]) => isIntegerString(k));
      const hasNonIntegerInnerKey = outerEntries.some(([, inner]) =>
        typeof inner === "object" && inner !== null
          ? Object.keys(inner).some((innerKey) => !isIntegerString(innerKey))
          : false,
      );
      const treatOuterAsYear = allOuterAreIntegers && hasNonIntegerInnerKey;

      for (const [outerKey, innerRecord] of outerEntries) {
        if (typeof innerRecord !== "object" || innerRecord === null) {
          continue;
        }
        if (treatOuterAsYear) {
          const year = Number(outerKey);
          assertValidYear(year);
          yearSet.add(year);
          for (const [term, count] of Object.entries(innerRecord)) {
            addObservation(term, year, count);
          }
        } else {
          for (const [yearKey, count] of Object.entries(innerRecord)) {
            addObservation(outerKey, Number(yearKey), count);
          }
        }
      }
    }
  }

  if (optsYearlyTotals) {
    for (const [yearKey, total] of Object.entries(optsYearlyTotals)) {
      const year = Number(yearKey);
      assertValidYear(year);
      assertValidNonNegativeCount(total, `opts.yearlyTotals[${yearKey}]`);
      explicitYearTotals.set(year, total);
      if (termMap.size > 0) {
        yearSet.add(year);
      }
    }
  }

  if (yearSet.size === 0 || termMap.size === 0) {
    return { years: [], termCounts: termMap, explicitYearTotals };
  }

  const observedYears = Array.from(yearSet).sort((a, b) => a - b);
  let years: number[];
  if (fillMissingYears && observedYears.length >= 2) {
    const minYear = observedYears[0]!;
    const maxYear = observedYears[observedYears.length - 1]!;
    const span = maxYear - minYear;
    if (span > MAX_CONTIGUOUS_YEAR_SPAN) {
      throw new RangeError(
        `Year span [${minYear}, ${maxYear}] (${span} years) exceeds maximum contiguous grid ${MAX_CONTIGUOUS_YEAR_SPAN}`,
      );
    }
    years = [];
    for (let y = minYear; y <= maxYear; y++) {
      years.push(y);
    }
  } else {
    years = observedYears;
  }

  return { years, termCounts: termMap, explicitYearTotals };
}

function buildExposures(
  years: readonly number[],
  termCounts: ReadonlyMap<string, ReadonlyMap<number, number>>,
  explicitYearTotals: ReadonlyMap<number, number>,
  normalizeByYearSum: boolean,
): readonly number[] {
  const T = years.length;
  if (explicitYearTotals.size > 0) {
    return years.map((year) => {
      const total = explicitYearTotals.get(year) ?? 0;
      return total;
    });
  }

  if (normalizeByYearSum) {
    return years.map((year) => {
      let sum = 0;
      for (const perYear of termCounts.values()) {
        sum += perYear.get(year) ?? 0;
      }
      return sum;
    });
  }

  return new Array<number>(T).fill(1);
}

function runTwoStateKleinbergViterbi(
  term: string,
  years: readonly number[],
  counts: readonly number[],
  exposures: readonly number[],
  options: ValidatedOptions,
): TermBurstTimeline {
  const T = years.length;
  const totalCount = counts.reduce((acc, c) => acc + c, 0);
  const totalExposure = exposures.reduce((acc, e) => acc + e, 0);
  const transitionCost = T >= 2 ? options.gamma * Math.log(T) : 0;

  if (T < 2 || totalCount <= 0 || totalCount < options.minTotalCount || totalExposure <= 0) {
    return {
      term,
      years,
      counts,
      baselineExpected: new Array<number>(T).fill(0),
      logLikelihoodRatios: new Array<number>(T).fill(0),
      states: new Array<0 | 1>(T).fill(0),
      transitionCost,
      bursts: [],
    };
  }

  for (let t = 0; t < T; t++) {
    if (exposures[t]! <= 0 && counts[t]! > 0) {
      throw new RangeError(
        `Exposure total cannot be 0 in year ${years[t]!} where term "${term}" has positive count ${counts[t]!}`,
      );
    }
  }

  const baselineRate = totalCount / totalExposure;
  const lnS = Math.log(options.s);
  const sMinusOne = options.s - 1;

  const baselineExpected = new Array<number>(T);
  const logLikelihoodRatios = new Array<number>(T);

  for (let t = 0; t < T; t++) {
    const lambda0 = baselineRate * exposures[t]!;
    baselineExpected[t] = lambda0;
    logLikelihoodRatios[t] = lambda0 === 0 && counts[t]! === 0 ? 0 : counts[t]! * lnS - sMinusOne * lambda0;
  }

  // Viterbi forward pass over normalized negative log-likelihood costs:
  //   cost(state 0 at t) = 0
  //   cost(state 1 at t) = -LLR_t
  // Pre-initial state q_{-1} = 0 so entering state 1 at t = 0 pays transitionCost.
  // Tie-breaking strictly prefers predecessor state 0 (`<=`) so zero-LLR boundary years are trimmed.
  const back0 = new Uint8Array(T);
  const back1 = new Uint8Array(T);

  let dp0 = 0;
  let dp1 = transitionCost - logLikelihoodRatios[0]!;
  back0[0] = 0;
  back1[0] = 0;

  for (let t = 1; t < T; t++) {
    const emit1 = -logLikelihoodRatios[t]!;

    const next0From0 = dp0;
    const next0From1 = dp1;
    let nextDp0: number;
    if (next0From0 <= next0From1) {
      nextDp0 = next0From0;
      back0[t] = 0;
    } else {
      nextDp0 = next0From1;
      back0[t] = 1;
    }

    const next1From0 = dp0 + transitionCost + emit1;
    const next1From1 = dp1 + emit1;
    let nextDp1: number;
    if (next1From0 <= next1From1) {
      nextDp1 = next1From0;
      back1[t] = 0;
    } else {
      nextDp1 = next1From1;
      back1[t] = 1;
    }

    dp0 = nextDp0;
    dp1 = nextDp1;
  }

  const states = new Array<0 | 1>(T);
  states[T - 1] = dp0 <= dp1 ? 0 : 1;
  for (let t = T - 1; t >= 1; t--) {
    const prev = states[t] === 0 ? back0[t]! : back1[t]!;
    states[t - 1] = prev === 0 ? 0 : 1;
  }

  const bursts: TopicCitationBurst[] = [];
  let idx = 0;
  while (idx < T) {
    if (states[idx] !== 1) {
      idx++;
      continue;
    }
    const startIdx = idx;
    while (idx + 1 < T && states[idx + 1] === 1) {
      idx++;
    }
    const endIdx = idx;
    idx++;

    const startYear = years[startIdx]!;
    const endYear = years[endIdx]!;
    const spanYears = endYear - startYear + 1;

    let strength = 0;
    let peakRatio = 0;
    for (let t = startIdx; t <= endIdx; t++) {
      strength += logLikelihoodRatios[t]!;
      const lambda0 = baselineExpected[t]!;
      if (lambda0 > 0) {
        const ratio = counts[t]! / lambda0;
        if (ratio > peakRatio) {
          peakRatio = ratio;
        }
      }
    }

    const cleanStrength = Math.max(0, strength);
    if (spanYears >= options.minBurstLength && cleanStrength >= options.minBurstStrength && cleanStrength > 0) {
      bursts.push({
        term,
        startYear,
        endYear,
        burstStrength: cleanStrength,
        peakRatio,
      });
    }
  }

  return {
    term,
    years,
    counts,
    baselineExpected,
    logLikelihoodRatios,
    states,
    transitionCost,
    bursts,
  };
}

function compareLexicographic(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareBurstsDeterministic(a: TopicCitationBurst, b: TopicCitationBurst): number {
  if (b.burstStrength !== a.burstStrength) {
    return b.burstStrength - a.burstStrength;
  }
  if (b.peakRatio !== a.peakRatio) {
    return b.peakRatio - a.peakRatio;
  }
  if (a.startYear !== b.startYear) {
    return a.startYear - b.startYear;
  }
  if (a.endYear !== b.endYear) {
    return a.endYear - b.endYear;
  }
  return compareLexicographic(a.term, b.term);
}

/**
 * Computes full deterministic 2-state Kleinberg Viterbi timelines and burst segments
 * for all topics in `yearlyTermCounts`, ordered lexicographically by `term`.
 */
export function analyzeTopicBurstTimelines(
  yearlyTermCounts: YearlyTermCountsInput,
  opts?: KleinbergBurstOptions,
): TermBurstTimeline[] {
  const validated = validateOptions(opts);
  const { years, termCounts, explicitYearTotals } = normalizeYearlyTermCounts(
    yearlyTermCounts,
    validated.fillMissingYears,
    validated.yearlyTotals,
  );

  if (years.length === 0 || termCounts.size === 0) {
    return [];
  }

  const exposures = buildExposures(years, termCounts, explicitYearTotals, validated.normalizeByYearSum);
  const sortedTerms = Array.from(termCounts.keys()).sort(compareLexicographic);

  return sortedTerms.map((term) => {
    const perYear = termCounts.get(term)!;
    const counts = years.map((y) => perYear.get(y) ?? 0);
    return runTwoStateKleinbergViterbi(term, years, counts, exposures, validated);
  });
}

/**
 * Detects research frontier topic/citation bursts using a deterministic 2-state
 * Kleinberg Viterbi / Poisson log-likelihood ratio burst timeline finder.
 *
 * Results are sorted deterministically by `burstStrength` descending, then `peakRatio`
 * descending, `startYear` ascending, `endYear` ascending, and `term` lexicographically.
 */
export function detectTopicCitationBursts(
  yearlyTermCounts: YearlyTermCountsInput,
  opts?: KleinbergBurstOptions,
): TopicCitationBurst[] {
  const validated = validateOptions(opts);
  if (validated.topK === 0) {
    return [];
  }

  const timelines = analyzeTopicBurstTimelines(yearlyTermCounts, opts);
  const allBursts: TopicCitationBurst[] = [];
  for (const timeline of timelines) {
    for (const burst of timeline.bursts) {
      allBursts.push(burst);
    }
  }

  allBursts.sort(compareBurstsDeterministic);

  if (validated.topK !== undefined && allBursts.length > validated.topK) {
    return allBursts.slice(0, validated.topK);
  }
  return allBursts;
}
