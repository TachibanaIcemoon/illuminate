/**
 * Classical Bibliometric Laws Engine:
 * 1. Bradford's Law of Scattering — 3-zone journal partitioning (Core / Zone-2 / Zone-3) & multiplier k
 * 2. Lotka's Law of Author Productivity — log-log OLS power-law fit y(x) = C / x^n, Riemann-zeta normalization & KS diagnostics
 * 3. Zipf's Law of Keyword Rank-Frequency — log-log rank-frequency OLS regression & high-salience topical residuals
 */

// ---------------------------------------------------------------------------
// Shared OLS Regression Helper
// ---------------------------------------------------------------------------

interface LogLinearOlsFit {
  readonly slope: number;
  readonly intercept: number;
  readonly r2: number;
  readonly residualStdError: number;
}

function fitOrdinaryLeastSquares(xs: readonly number[], ys: readonly number[]): LogLinearOlsFit {
  const n = xs.length;
  if (n < 2 || ys.length !== n) {
    return {
      slope: 0,
      intercept: n === 1 ? ys[0]! : 0,
      r2: 0,
      residualStdError: 0,
    };
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i]!;
    sumY += ys[i]!;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx <= 0) {
    return {
      slope: 0,
      intercept: meanY,
      r2: 0,
      residualStdError: 0,
    };
  }

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const predicted = intercept + slope * xs[i]!;
    const err = ys[i]! - predicted;
    ssRes += err * err;
  }

  const r2 = syy <= 0 ? 1 : Math.max(0, Math.min(1, (sxy * sxy) / (sxx * syy)));
  const dof = n > 2 ? n - 2 : 1;
  const rawRse = n > 2 ? Math.sqrt(ssRes / dof) : 0;
  const residualStdError = rawRse <= 1e-12 ? 0 : rawRse;

  return { slope, intercept, r2, residualStdError };
}

/**
 * High-precision Riemann zeta function zeta(s) for real s > 1 via Euler-Maclaurin summation.
 */
function riemannZeta(s: number): number {
  if (!Number.isFinite(s) || s <= 1) {
    return Number.POSITIVE_INFINITY;
  }
  const M = 24;
  let sum = 0;
  for (let k = 1; k < M; k++) {
    sum += k ** -s;
  }
  const mNegS = M ** -s;
  const invM2 = 1 / (M * M);
  // Bernoulli numbers: B2 = 1/6, B4 = -1/30, B6 = 1/42, B8 = -1/30
  const term0 = 0.5 * mNegS;
  const term1 = (M * mNegS) / (s - 1);
  const term2 = (s * mNegS) / (12 * M);
  const term4 = -(s * (s + 1) * (s + 2) * mNegS * invM2) / (720 * M);
  const term6 = (s * (s + 1) * (s + 2) * (s + 3) * (s + 4) * mNegS * invM2 * invM2) / (30240 * M);
  return sum + term0 + term1 + term2 + term4 + term6;
}

// ---------------------------------------------------------------------------
// 1. Bradford's Law of Scattering
// ---------------------------------------------------------------------------

export type BradfordZoneId = "core" | "zone2" | "zone3";

export type BradfordJournalInput =
  | Readonly<Record<string, number>>
  | ReadonlyMap<string, number>
  | ReadonlyArray<{ readonly journal: string; readonly count: number }>;

export interface BradfordJournalEntry {
  readonly journal: string;
  readonly count: number;
  readonly rank: number;
  readonly cumulativeArticles: number;
  readonly cumulativeShare: number;
  readonly zone: BradfordZoneId;
}

export interface BradfordZoneSummary {
  readonly zone: BradfordZoneId;
  readonly label: "Core" | "Zone-2" | "Zone-3";
  readonly journalCount: number;
  readonly articleCount: number;
  readonly articleShare: number;
  readonly journals: readonly BradfordJournalEntry[];
}

export interface BradfordAnalysisResult {
  readonly totalJournals: number;
  readonly totalArticles: number;
  readonly targetArticlesPerZone: number;
  readonly core: BradfordZoneSummary;
  readonly zone2: BradfordZoneSummary;
  readonly zone3: BradfordZoneSummary;
  readonly zones: readonly [BradfordZoneSummary, BradfordZoneSummary, BradfordZoneSummary];
  readonly rankedJournals: readonly BradfordJournalEntry[];
  /** Arithmetic mean Bradford multiplier k = 0.5 * (j2/j1 + j3/j2) */
  readonly bradfordMultiplier: number;
  /** Geometric mean Bradford multiplier sqrt((j2/j1) * (j3/j2)) = sqrt(j3/j1) */
  readonly geometricMultiplier: number;
  /** Zone-2 to Core journal count ratio (j2 / j1) */
  readonly k1: number;
  /** Zone-3 to Zone-2 journal count ratio (j3 / j2) */
  readonly k2: number;
  /** Coefficient of determination R^2 for Brookes' log-rank relation R(r) = a + b * ln(r) */
  readonly brookesLogRankR2: number;
}

function normalizeJournalCounts(input: BradfordJournalInput): Array<{ journal: string; count: number }> {
  const merged = new Map<string, number>();

  const add = (rawName: string, rawCount: number): void => {
    const name = rawName.trim();
    if (!name || !Number.isFinite(rawCount) || rawCount <= 0) {
      return;
    }
    merged.set(name, (merged.get(name) ?? 0) + rawCount);
  };

  if (input instanceof Map) {
    for (const [journal, count] of input.entries()) {
      add(journal, count);
    }
  } else if (Array.isArray(input)) {
    for (const item of input) {
      add(item.journal, item.count);
    }
  } else {
    for (const [journal, count] of Object.entries(input as Record<string, number>)) {
      add(journal, count);
    }
  }

  return Array.from(merged.entries())
    .map(([journal, count]) => ({ journal, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.journal.localeCompare(b.journal)));
}

/**
 * Partitions journals by descending productivity into three equal-yield Bradford zones
 * (Core, Zone-2, Zone-3) minimizing squared article-yield deviation from N/3 per zone,
 * and computes Bradford scattering multipliers k1, k2, arithmetic k, geometric k, and Brookes R^2.
 */
export function analyzeBradfordZones(journalCounts: BradfordJournalInput): BradfordAnalysisResult {
  const sorted = normalizeJournalCounts(journalCounts);
  const J = sorted.length;

  const makeEmptyZone = (zone: BradfordZoneId, label: "Core" | "Zone-2" | "Zone-3"): BradfordZoneSummary => ({
    zone,
    label,
    journalCount: 0,
    articleCount: 0,
    articleShare: 0,
    journals: [],
  });

  if (J === 0) {
    const core = makeEmptyZone("core", "Core");
    const zone2 = makeEmptyZone("zone2", "Zone-2");
    const zone3 = makeEmptyZone("zone3", "Zone-3");
    return {
      totalJournals: 0,
      totalArticles: 0,
      targetArticlesPerZone: 0,
      core,
      zone2,
      zone3,
      zones: [core, zone2, zone3],
      rankedJournals: [],
      bradfordMultiplier: 0,
      geometricMultiplier: 0,
      k1: 0,
      k2: 0,
      brookesLogRankR2: 0,
    };
  }

  // Cumulative article sums C[0..J], where C[0] = 0 and C[r] = sum of top r journals (1-indexed)
  const cum = new Array<number>(J + 1);
  cum[0] = 0;
  for (let i = 0; i < J; i++) {
    cum[i + 1] = cum[i]! + sorted[i]!.count;
  }
  const totalArticles = cum[J]!;
  const target = totalArticles / 3;

  // Determine 1-indexed split boundaries r1 (end of Core) and r2 (end of Zone-2)
  let bestR1 = 1;
  let bestR2 = J === 1 ? 1 : 2;

  if (J >= 3) {
    // Two-pointer O(J) exact optimization of (A1 - T)^2 + (A2 - T)^2 + (A3 - T)^2
    // over 1 <= r1 < r2 <= J - 1. For fixed r1, (A2 - T)^2 + (A3 - T)^2 is minimized
    // when cum[r2] is closest to midpoint = 0.5 * (cum[r1] + totalArticles).
    let bestCost = Number.POSITIVE_INFINITY;
    let r2Ptr = 2;

    for (let r1 = 1; r1 <= J - 2; r1++) {
      if (r2Ptr <= r1) {
        r2Ptr = r1 + 1;
      }
      const midpoint = 0.5 * (cum[r1]! + totalArticles);
      while (
        r2Ptr + 1 <= J - 1 &&
        Math.abs(cum[r2Ptr + 1]! - midpoint) < Math.abs(cum[r2Ptr]! - midpoint)
      ) {
        r2Ptr++;
      }

      const a1 = cum[r1]!;
      const a2 = cum[r2Ptr]! - a1;
      const a3 = totalArticles - cum[r2Ptr]!;
      const cost = (a1 - target) ** 2 + (a2 - target) ** 2 + (a3 - target) ** 2;

      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        bestR1 = r1;
        bestR2 = r2Ptr;
      }
    }
  }

  const rankedJournals: BradfordJournalEntry[] = [];
  const coreJournals: BradfordJournalEntry[] = [];
  const zone2Journals: BradfordJournalEntry[] = [];
  const zone3Journals: BradfordJournalEntry[] = [];

  for (let i = 0; i < J; i++) {
    const rank = i + 1;
    const cumulativeArticles = cum[rank]!;
    const zone: BradfordZoneId = rank <= bestR1 ? "core" : rank <= bestR2 ? "zone2" : "zone3";
    const entry: BradfordJournalEntry = {
      journal: sorted[i]!.journal,
      count: sorted[i]!.count,
      rank,
      cumulativeArticles,
      cumulativeShare: cumulativeArticles / totalArticles,
      zone,
    };
    rankedJournals.push(entry);
    if (zone === "core") {
      coreJournals.push(entry);
    } else if (zone === "zone2") {
      zone2Journals.push(entry);
    } else {
      zone3Journals.push(entry);
    }
  }

  const buildZone = (
    zone: BradfordZoneId,
    label: "Core" | "Zone-2" | "Zone-3",
    entries: readonly BradfordJournalEntry[],
  ): BradfordZoneSummary => {
    let articleCount = 0;
    for (const e of entries) {
      articleCount += e.count;
    }
    return {
      zone,
      label,
      journalCount: entries.length,
      articleCount,
      articleShare: articleCount / totalArticles,
      journals: entries,
    };
  };

  const core = buildZone("core", "Core", coreJournals);
  const zone2 = buildZone("zone2", "Zone-2", zone2Journals);
  const zone3 = buildZone("zone3", "Zone-3", zone3Journals);

  const j1 = core.journalCount;
  const j2 = zone2.journalCount;
  const j3 = zone3.journalCount;

  const k1 = j1 > 0 ? j2 / j1 : 0;
  const k2 = j2 > 0 ? j3 / j2 : 0;
  const bradfordMultiplier = j1 > 0 && j2 > 0 && j3 > 0 ? 0.5 * (k1 + k2) : j1 > 0 && j2 > 0 ? k1 : 0;
  const geometricMultiplier = j1 > 0 && j3 > 0 ? Math.sqrt(j3 / j1) : 0;

  const logRanks = rankedJournals.map((entry) => Math.log(entry.rank));
  const cumArticles = rankedJournals.map((entry) => entry.cumulativeArticles);
  const brookesFit = fitOrdinaryLeastSquares(logRanks, cumArticles);

  return {
    totalJournals: J,
    totalArticles,
    targetArticlesPerZone: target,
    core,
    zone2,
    zone3,
    zones: [core, zone2, zone3],
    rankedJournals,
    bradfordMultiplier,
    geometricMultiplier,
    k1,
    k2,
    brookesLogRankR2: brookesFit.r2,
  };
}

// ---------------------------------------------------------------------------
// 2. Lotka's Law of Scientific Productivity
// ---------------------------------------------------------------------------

export type LotkaAuthorInput =
  | readonly number[]
  | Readonly<Record<string, number>>
  | ReadonlyMap<string, number>
  | ReadonlyArray<{ readonly author: string; readonly count: number }>
  | ReadonlyArray<{ readonly papers: number; readonly authors: number }>;

export interface LotkaProductivityPoint {
  /** Number of publications x */
  readonly papers: number;
  /** Number of authors publishing exactly `papers` items */
  readonly authors: number;
  /** Observed proportion of authors y(x) = authors / totalAuthors */
  readonly observedProportion: number;
  /** Fitted proportion C / x^n from log-log OLS */
  readonly fittedProportion: number;
  /** Fitted author count (totalAuthors * C) / x^n */
  readonly fittedAuthors: number;
}

export interface LotkaFitResult {
  readonly totalAuthors: number;
  readonly totalPaperAttributions: number;
  /** Power-law exponent n > 0 in y(x) = C / x^n (classical Lotka n ~ 2) */
  readonly exponentN: number;
  /** Alias for exponentN */
  readonly n: number;
  /** Proportion-scale intercept constant C in y(x) = C / x^n (classical Lotka C = 6/pi^2 ~ 0.6079) */
  readonly constantC: number;
  /** Alias for constantC */
  readonly C: number;
  /** Count-scale constant A0 = totalAuthors * C in A(x) = A0 / x^n */
  readonly countConstant: number;
  /** Theoretical Riemann-zeta normalized constant 1 / zeta(n) when n > 1, otherwise null */
  readonly theoreticalZetaC: number | null;
  /** Coefficient of determination R^2 of log-log OLS regression */
  readonly r2: number;
  /** Log-log OLS slope (-n) */
  readonly slope: number;
  /** Log-log OLS intercept ln(C) */
  readonly intercept: number;
  /** Pao Kolmogorov-Smirnov maximum cumulative proportion deviation D_max */
  readonly ksMaxDeviation: number;
  /** Two-sided KS critical value at alpha = 0.05 (1.3581 / sqrt(totalAuthors)) */
  readonly ksCritical05: number;
  /** Ascending productivity frequency distribution */
  readonly distribution: readonly LotkaProductivityPoint[];
}

function normalizeLotkaDistribution(input: LotkaAuthorInput): Array<{ papers: number; authors: number }> {
  const bins = new Map<number, number>();

  const addBin = (papers: number, authors: number): void => {
    if (!Number.isFinite(papers) || papers <= 0 || !Number.isFinite(authors) || authors <= 0) {
      return;
    }
    bins.set(papers, (bins.get(papers) ?? 0) + authors);
  };

  if (input instanceof Map) {
    for (const [author, count] of input.entries()) {
      if (author.trim().length > 0) {
        addBin(count, 1);
      }
    }
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "number") {
        addBin(item, 1);
      } else if ("papers" in item && "authors" in item) {
        addBin(item.papers, item.authors);
      } else if ("author" in item && "count" in item) {
        if (item.author.trim().length > 0) {
          addBin(item.count, 1);
        }
      }
    }
  } else {
    for (const [author, count] of Object.entries(input as Record<string, number>)) {
      if (author.trim().length > 0) {
        addBin(count, 1);
      }
    }
  }

  return Array.from(bins.entries())
    .map(([papers, authors]) => ({ papers, authors }))
    .sort((a, b) => a.papers - b.papers);
}

/**
 * Fits Lotka's inverse power law y(x) = C / x^n via log-log ordinary least squares
 * (Pao 1985), returning exponent n, proportion constant C, count constant A0,
 * Riemann-zeta theoretical C, R^2, and Kolmogorov-Smirnov goodness-of-fit diagnostics.
 */
export function fitLotkaAuthorProductivity(authorPaperCounts: LotkaAuthorInput): LotkaFitResult {
  const rawBins = normalizeLotkaDistribution(authorPaperCounts);
  const m = rawBins.length;

  if (m === 0) {
    return {
      totalAuthors: 0,
      totalPaperAttributions: 0,
      exponentN: 0,
      n: 0,
      constantC: 0,
      C: 0,
      countConstant: 0,
      theoreticalZetaC: null,
      r2: 0,
      slope: 0,
      intercept: 0,
      ksMaxDeviation: 0,
      ksCritical05: 0,
      distribution: [],
    };
  }

  let totalAuthors = 0;
  let totalPaperAttributions = 0;
  for (const bin of rawBins) {
    totalAuthors += bin.authors;
    totalPaperAttributions += bin.papers * bin.authors;
  }

  if (m === 1) {
    const only = rawBins[0]!;
    return {
      totalAuthors,
      totalPaperAttributions,
      exponentN: 0,
      n: 0,
      constantC: 1,
      C: 1,
      countConstant: totalAuthors,
      theoreticalZetaC: null,
      r2: 0,
      slope: 0,
      intercept: 0,
      ksMaxDeviation: 0,
      ksCritical05: 1.3581 / Math.sqrt(totalAuthors),
      distribution: [
        {
          papers: only.papers,
          authors: only.authors,
          observedProportion: 1,
          fittedProportion: 1,
          fittedAuthors: totalAuthors,
        },
      ],
    };
  }

  const logX = rawBins.map((bin) => Math.log(bin.papers));
  const logY = rawBins.map((bin) => Math.log(bin.authors / totalAuthors));
  const ols = fitOrdinaryLeastSquares(logX, logY);

  const exponentN = -ols.slope;
  const constantC = Math.exp(ols.intercept);
  const countConstant = totalAuthors * constantC;
  const theoreticalZetaC = exponentN > 1 ? 1 / riemannZeta(exponentN) : null;

  const distribution: LotkaProductivityPoint[] = [];
  for (const bin of rawBins) {
    const observedProportion = bin.authors / totalAuthors;
    const fittedProportion = constantC * bin.papers ** -exponentN;
    distribution.push({
      papers: bin.papers,
      authors: bin.authors,
      observedProportion,
      fittedProportion,
      fittedAuthors: totalAuthors * fittedProportion,
    });
  }

  // Pao (1985) Kolmogorov-Smirnov cumulative deviation D_max across productivity levels
  let ksMaxDeviation = 0;
  const allPositiveIntegers =
    rawBins.every((b) => Number.isInteger(b.papers)) && rawBins[m - 1]!.papers <= 10_000;

  if (theoreticalZetaC !== null && allPositiveIntegers) {
    const obsMap = new Map<number, number>();
    for (const pt of distribution) {
      obsMap.set(pt.papers, pt.observedProportion);
    }
    const maxPapers = rawBins[m - 1]!.papers;
    let cumObs = 0;
    let cumPred = 0;
    for (let x = 1; x <= maxPapers; x++) {
      cumObs += obsMap.get(x) ?? 0;
      cumPred += theoreticalZetaC * x ** -exponentN;
      const diff = Math.abs(cumObs - cumPred);
      if (diff > ksMaxDeviation) {
        ksMaxDeviation = diff;
      }
    }
  } else {
    let fittedSum = 0;
    for (const pt of distribution) {
      fittedSum += pt.fittedProportion;
    }
    let cumObs = 0;
    let cumPred = 0;
    for (const pt of distribution) {
      cumObs += pt.observedProportion;
      cumPred += fittedSum > 0 ? pt.fittedProportion / fittedSum : 0;
      const diff = Math.abs(cumObs - cumPred);
      if (diff > ksMaxDeviation) {
        ksMaxDeviation = diff;
      }
    }
  }

  return {
    totalAuthors,
    totalPaperAttributions,
    exponentN,
    n: exponentN,
    constantC,
    C: constantC,
    countConstant,
    theoreticalZetaC,
    r2: ols.r2,
    slope: ols.slope,
    intercept: ols.intercept,
    ksMaxDeviation,
    ksCritical05: 1.3581 / Math.sqrt(totalAuthors),
    distribution,
  };
}

// ---------------------------------------------------------------------------
// 3. Zipf's Law of Keyword Rank-Frequency & High-Salience Residuals
// ---------------------------------------------------------------------------

export type ZipfTermInput =
  | Readonly<Record<string, number>>
  | ReadonlyMap<string, number>
  | ReadonlyArray<{ readonly term: string; readonly count: number }>
  | readonly string[];

export interface ZipfAnalysisOptions {
  /** Minimum standardized log-residual z-score to classify a term as high-salience (default: 1.0) */
  readonly salienceZThreshold?: number;
  /** Minimum positive log-residual ln(observed / fitted) required for high-salience (default: 0.1) */
  readonly minLogResidual?: number;
}

export interface ZipfTermRankPoint {
  readonly term: string;
  readonly count: number;
  readonly rank: number;
  readonly relativeFrequency: number;
  readonly fittedCount: number;
  /** Linear residual: count - fittedCount */
  readonly linearResidual: number;
  /** Log-space residual: ln(count) - ln(fittedCount) */
  readonly logResidual: number;
  /** Standardized log-residual z-score: logResidual / residualStdError */
  readonly zResidual: number;
  /** Observed-to-expected frequency ratio: count / fittedCount */
  readonly salienceRatio: number;
  /** Whether this keyword exhibits a statistically high-salience positive residual */
  readonly isHighSalience: boolean;
}

export interface ZipfAnalysisResult {
  readonly totalDistinctTerms: number;
  readonly totalOccurrences: number;
  /** Zipf power-law exponent alpha > 0 in f(r) = A / r^alpha (classical Zipf alpha ~ 1.0) */
  readonly exponentAlpha: number;
  /** Alias for exponentAlpha */
  readonly alpha: number;
  /** Scale constant A = exp(intercept) in f(r) = A / r^alpha */
  readonly scaleConstantA: number;
  /** Log-log OLS slope (-alpha) */
  readonly slope: number;
  /** Log-log OLS intercept ln(A) */
  readonly intercept: number;
  /** Coefficient of determination R^2 of log-log rank-frequency OLS fit */
  readonly r2: number;
  /** Standard error of log-space residuals */
  readonly residualStdError: number;
  /** Count of hapax legomena (distinct terms occurring exactly once) */
  readonly hapaxCount: number;
  /** Booth's tail ratio: hapaxCount / totalDistinctTerms */
  readonly hapaxRatio: number;
  /** All terms ordered by rank 1..V */
  readonly rankedTerms: readonly ZipfTermRankPoint[];
  /** Over-represented high-salience terms ordered descending by logResidual */
  readonly highSalienceTerms: readonly ZipfTermRankPoint[];
}

function normalizeTermCounts(input: ZipfTermInput): Array<{ term: string; count: number }> {
  const merged = new Map<string, number>();

  const add = (rawTerm: string, rawCount: number): void => {
    const term = rawTerm.trim();
    if (!term || !Number.isFinite(rawCount) || rawCount <= 0) {
      return;
    }
    merged.set(term, (merged.get(term) ?? 0) + rawCount);
  };

  if (input instanceof Map) {
    for (const [term, count] of input.entries()) {
      add(term, count);
    }
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string") {
        add(item, 1);
      } else {
        add(item.term, item.count);
      }
    }
  } else {
    for (const [term, count] of Object.entries(input as Record<string, number>)) {
      add(term, count);
    }
  }

  return Array.from(merged.entries())
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.term.localeCompare(b.term)));
}

/**
 * Performs log-log OLS rank-frequency Zipf regression f(r) = A / r^alpha across
 * corpus keywords and extracts high-salience positive residual keywords whose
 * frequency significantly exceeds the Zipf baseline for their rank.
 */
export function analyzeZipfKeywordRanks(
  termCounts: ZipfTermInput,
  options: ZipfAnalysisOptions = {},
): ZipfAnalysisResult {
  const salienceZThreshold = options.salienceZThreshold ?? 1.0;
  const minLogResidual = options.minLogResidual ?? 0.1;

  const sorted = normalizeTermCounts(termCounts);
  const V = sorted.length;

  if (V === 0) {
    return {
      totalDistinctTerms: 0,
      totalOccurrences: 0,
      exponentAlpha: 0,
      alpha: 0,
      scaleConstantA: 0,
      slope: 0,
      intercept: 0,
      r2: 0,
      residualStdError: 0,
      hapaxCount: 0,
      hapaxRatio: 0,
      rankedTerms: [],
      highSalienceTerms: [],
    };
  }

  let totalOccurrences = 0;
  let hapaxCount = 0;
  for (const entry of sorted) {
    totalOccurrences += entry.count;
    if (entry.count === 1) {
      hapaxCount++;
    }
  }

  if (V === 1) {
    const first = sorted[0]!;
    const singlePoint: ZipfTermRankPoint = {
      term: first.term,
      count: first.count,
      rank: 1,
      relativeFrequency: 1,
      fittedCount: first.count,
      linearResidual: 0,
      logResidual: 0,
      zResidual: 0,
      salienceRatio: 1,
      isHighSalience: false,
    };
    return {
      totalDistinctTerms: 1,
      totalOccurrences,
      exponentAlpha: 0,
      alpha: 0,
      scaleConstantA: first.count,
      slope: 0,
      intercept: Math.log(first.count),
      r2: 0,
      residualStdError: 0,
      hapaxCount,
      hapaxRatio: hapaxCount,
      rankedTerms: [singlePoint],
      highSalienceTerms: [],
    };
  }

  const logRanks = sorted.map((_, idx) => Math.log(idx + 1));
  const logCounts = sorted.map((entry) => Math.log(entry.count));
  const ols = fitOrdinaryLeastSquares(logRanks, logCounts);

  const exponentAlpha = -ols.slope;
  const scaleConstantA = Math.exp(ols.intercept);

  const rankedTerms: ZipfTermRankPoint[] = [];
  const highSalienceTerms: ZipfTermRankPoint[] = [];

  for (let i = 0; i < V; i++) {
    const rank = i + 1;
    const { term, count } = sorted[i]!;
    const logFitted = ols.intercept + ols.slope * logRanks[i]!;
    const fittedCount = Math.exp(logFitted);
    const rawLogResidual = logCounts[i]! - logFitted;
    const logResidual = Math.abs(rawLogResidual) <= 1e-12 ? 0 : rawLogResidual;
    const zResidual = ols.residualStdError > 0 ? logResidual / ols.residualStdError : 0;
    const isHighSalience =
      ols.residualStdError > 0 && logResidual >= minLogResidual && zResidual >= salienceZThreshold;

    const point: ZipfTermRankPoint = {
      term,
      count,
      rank,
      relativeFrequency: count / totalOccurrences,
      fittedCount,
      linearResidual: count - fittedCount,
      logResidual,
      zResidual,
      salienceRatio: count / fittedCount,
      isHighSalience,
    };
    rankedTerms.push(point);
    if (isHighSalience) {
      highSalienceTerms.push(point);
    }
  }

  highSalienceTerms.sort((a, b) =>
    b.logResidual !== a.logResidual ? b.logResidual - a.logResidual : a.rank - b.rank,
  );

  return {
    totalDistinctTerms: V,
    totalOccurrences,
    exponentAlpha,
    alpha: exponentAlpha,
    scaleConstantA,
    slope: ols.slope,
    intercept: ols.intercept,
    r2: ols.r2,
    residualStdError: ols.residualStdError,
    hapaxCount,
    hapaxRatio: hapaxCount / V,
    rankedTerms,
    highSalienceTerms,
  };
}
