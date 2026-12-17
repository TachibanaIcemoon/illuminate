/**
 * PRISMA 2020 4-Stage Systematic Review Flow Diagram Engine & SVG Generator.
 *
 * Implements deterministic flow-conservation arithmetic across the four canonical
 * systematic-review stages (Identification -> Screening -> Eligibility -> Included),
 * including database/register breakdowns, pre-screening duplicate & automation removals,
 * title/abstract screening exclusions, optional retrieval attrition, full-text
 * retracted & reason-itemized exclusions, and standalone publication-ready `<svg>` rendering.
 *
 * Reference: Page MJ et al. The PRISMA 2020 statement: an updated guideline for
 * reporting systematic reviews. BMJ 2021;372:n71.
 */

export interface Prisma2020SourceCount {
  readonly source: string;
  readonly count: number;
}

export interface Prisma2020ExclusionReason {
  readonly reason: string;
  readonly count: number;
}

export type Prisma2020RecordStatus =
  | 'duplicate'
  | 'automation_ineligible'
  | 'removed_before_screening'
  | 'excluded_screening'
  | 'not_retrieved'
  | 'retracted'
  | 'excluded_full_text'
  | 'included';

export interface Prisma2020LiteratureRecord {
  readonly id?: string;
  readonly source?: string;
  readonly sourceCategory?: 'database' | 'register' | 'other';
  readonly doi?: string;
  readonly title?: string;
  readonly status?: Prisma2020RecordStatus;
  readonly isDuplicate?: boolean;
  readonly isRetracted?: boolean;
  readonly exclusionReason?: string;
  readonly inMetaAnalysis?: boolean;
}

export interface Prisma2020FlowInput {
  /** Total records identified from databases (inferred from databaseBreakdown if omitted). */
  readonly databaseHits?: number;
  /** Per-database hit breakdown (e.g., { PubMed: 420, Crossref: 380 } or [{ source, count }]). */
  readonly databaseBreakdown?:
    | Readonly<Record<string, number>>
    | readonly Prisma2020SourceCount[];
  /** Records identified from study/trial registers (default: 0). */
  readonly registerHits?: number;
  /** Records identified via citation searching or other sources (default: 0). */
  readonly otherSourceHits?: number;

  /** Duplicate records removed before screening. */
  readonly duplicatesRemoved?: number;
  /** Records marked ineligible by automation tools before screening (default: 0). */
  readonly automationIneligibleRemoved?: number;
  /** Records removed for other pre-screening reasons (default: 0). */
  readonly otherPreScreeningRemoved?: number;

  /** Records entering title/abstract screening (validated against Stage 1 if provided). */
  readonly recordsScreened?: number;
  /** Records excluded during title/abstract screening. */
  readonly screeningExcluded?: number;
  /** Reports sought for retrieval whose full text could not be obtained (default: 0). */
  readonly reportsNotRetrieved?: number;

  /** Full-text reports assessed for eligibility (validated against Stage 2 if provided). */
  readonly fullTextAssessed?: number;
  /** Retracted publications excluded at full-text eligibility review (default: 0). */
  readonly retractedExcluded?: number;
  /** Non-retracted full-text reports excluded (inferred from reasons/other if omitted). */
  readonly fullTextExcluded?: number;
  /** Itemized non-retracted full-text exclusion reasons. */
  readonly fullTextExclusionReasons?:
    | Readonly<Record<string, number>>
    | readonly Prisma2020ExclusionReason[];
  /** Additional non-retracted full-text exclusions not itemized in fullTextExclusionReasons. */
  readonly fullTextExcludedOther?: number;

  /** Final studies included in the systematic review. */
  readonly studiesIncluded?: number;
  /** Optional subset of included studies entering quantitative meta-analysis. */
  readonly metaAnalysisIncluded?: number;
}

export type Prisma2020StageId =
  | 'identification'
  | 'screening'
  | 'eligibility'
  | 'included';

export interface Prisma2020StageSummary {
  readonly stage: Prisma2020StageId;
  readonly label: string;
  readonly inflow: number;
  readonly removedOrExcluded: number;
  readonly outflow: number;
}

export interface Prisma2020FlowRates {
  readonly deduplicationRate: number;
  readonly screeningPassRate: number;
  readonly retrievalRate: number;
  readonly eligibilityPassRate: number;
  readonly overallInclusionRate: number;
}

export interface Prisma2020FlowCounts {
  readonly databaseHits: number;
  readonly databaseBreakdown: readonly Prisma2020SourceCount[];
  readonly registerHits: number;
  readonly otherSourceHits: number;
  readonly totalIdentified: number;

  readonly duplicatesRemoved: number;
  readonly automationIneligibleRemoved: number;
  readonly otherPreScreeningRemoved: number;
  readonly totalRemovedBeforeScreening: number;

  readonly recordsScreened: number;
  readonly screeningExcluded: number;
  readonly reportsSoughtForRetrieval: number;
  readonly reportsNotRetrieved: number;

  readonly fullTextAssessed: number;
  readonly retractedExcluded: number;
  readonly nonRetractedFullTextExcluded: number;
  readonly exclusionReasons: readonly Prisma2020ExclusionReason[];
  readonly otherFullTextExcluded: number;
  readonly totalFullTextExcluded: number;

  readonly studiesIncluded: number;
  readonly metaAnalysisIncluded?: number;

  readonly rates: Prisma2020FlowRates;
  readonly stages: readonly [
    Prisma2020StageSummary,
    Prisma2020StageSummary,
    Prisma2020StageSummary,
    Prisma2020StageSummary,
  ];
}

export type Prisma2020SvgTheme = 'academic' | 'monochrome';

export interface Prisma2020SvgOptions {
  /** Header title banner text (default: "PRISMA 2020 Flow Diagram"; pass "" to hide). */
  readonly title?: string;
  /** Optional subtitle line rendered beneath the diagram title. */
  readonly subtitle?: string;
  /** Visual color theme ("academic" default or "monochrome" print-ready). */
  readonly theme?: Prisma2020SvgTheme;
  /** Always render the "Reports sought for retrieval" row even when reportsNotRetrieved === 0. */
  readonly showRetrievalStep?: boolean;
  /** Format integer counts with ASCII comma thousands separators (default: false). */
  readonly thousandSeparator?: boolean;
}

const VALID_RECORD_STATUSES: ReadonlySet<Prisma2020RecordStatus> = new Set([
  'duplicate',
  'automation_ineligible',
  'removed_before_screening',
  'excluded_screening',
  'not_retrieved',
  'retracted',
  'excluded_full_text',
  'included',
]);

function isLiteratureRecordArray(
  input: Prisma2020FlowInput | readonly Prisma2020LiteratureRecord[],
): input is readonly Prisma2020LiteratureRecord[] {
  return Array.isArray(input);
}

function assertNonNegativeInt(value: unknown, fieldName: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    throw new RangeError(
      `${fieldName} must be a non-negative integer, received ${String(value)}`,
    );
  }
  return value;
}

function normalizeSourceCounts(
  raw:
    | Readonly<Record<string, number>>
    | readonly Prisma2020SourceCount[]
    | undefined,
): Prisma2020SourceCount[] {
  if (raw === undefined) {
    return [];
  }
  const merged = new Map<string, number>();
  const entries: readonly [string, number][] = Array.isArray(raw)
    ? raw.map((item, idx) => {
        if (!item || typeof item.source !== 'string') {
          throw new TypeError(
            `databaseBreakdown[${idx}].source must be a non-empty string`,
          );
        }
        return [
          item.source,
          assertNonNegativeInt(item.count, `databaseBreakdown[${idx}].count`),
        ] as const;
      })
    : Object.entries(raw).map(([source, count]) => [
        source,
        assertNonNegativeInt(count, `databaseBreakdown["${source}"]`),
      ]);

  for (const [rawSource, count] of entries) {
    const source = rawSource.trim();
    if (source.length === 0) {
      throw new RangeError('databaseBreakdown source label must not be empty');
    }
    merged.set(source, (merged.get(source) ?? 0) + count);
  }

  return Array.from(merged.entries(), ([source, count]) => ({ source, count }));
}

function normalizeExclusionReasons(
  raw:
    | Readonly<Record<string, number>>
    | readonly Prisma2020ExclusionReason[]
    | undefined,
): Prisma2020ExclusionReason[] {
  if (raw === undefined) {
    return [];
  }
  const merged = new Map<string, number>();
  const entries: readonly [string, number][] = Array.isArray(raw)
    ? raw.map((item, idx) => {
        if (!item || typeof item.reason !== 'string') {
          throw new TypeError(
            `fullTextExclusionReasons[${idx}].reason must be a non-empty string`,
          );
        }
        return [
          item.reason,
          assertNonNegativeInt(
            item.count,
            `fullTextExclusionReasons[${idx}].count`,
          ),
        ] as const;
      })
    : Object.entries(raw).map(([reason, count]) => [
        reason,
        assertNonNegativeInt(count, `fullTextExclusionReasons["${reason}"]`),
      ]);

  for (const [rawReason, count] of entries) {
    const reason = rawReason.trim();
    if (reason.length === 0) {
      throw new RangeError(
        'fullTextExclusionReasons reason label must not be empty',
      );
    }
    merged.set(reason, (merged.get(reason) ?? 0) + count);
  }

  return Array.from(merged.entries(), ([reason, count]) => ({ reason, count }));
}

function normalizeDoi(rawDoi: string | undefined): string | null {
  if (typeof rawDoi !== 'string') {
    return null;
  }
  const cleaned = rawDoi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/^doi:\s*/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function aggregateLiteratureRecords(
  records: readonly Prisma2020LiteratureRecord[],
): Prisma2020FlowInput {
  const dbCounts = new Map<string, number>();
  let unnamedDatabaseHits = 0;
  let databaseHits = 0;
  let registerHits = 0;
  let otherSourceHits = 0;

  let duplicatesRemoved = 0;
  let automationIneligibleRemoved = 0;
  let otherPreScreeningRemoved = 0;
  let screeningExcluded = 0;
  let reportsNotRetrieved = 0;
  let retractedExcluded = 0;
  const reasonCounts = new Map<string, number>();
  let fullTextExcludedOther = 0;
  let studiesIncluded = 0;

  let hasMetaFlag = false;
  let metaAnalysisIncluded = 0;
  const seenDois = new Set<string>();

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec || typeof rec !== 'object') {
      throw new TypeError(`records[${i}] must be an object`);
    }

    const category = rec.sourceCategory ?? 'database';
    if (category === 'register') {
      registerHits += 1;
    } else if (category === 'other') {
      otherSourceHits += 1;
    } else if (category === 'database') {
      databaseHits += 1;
      const src = rec.source?.trim();
      if (src && src.length > 0) {
        dbCounts.set(src, (dbCounts.get(src) ?? 0) + 1);
      } else {
        unnamedDatabaseHits += 1;
      }
    } else {
      throw new RangeError(
        `records[${i}].sourceCategory is invalid: ${String(category)}`,
      );
    }

    const normDoi = normalizeDoi(rec.doi);
    let doiSeenBefore = false;
    if (normDoi !== null) {
      if (seenDois.has(normDoi)) {
        doiSeenBefore = true;
      } else {
        seenDois.add(normDoi);
      }
    }

    let status: Prisma2020RecordStatus;
    if (rec.status !== undefined) {
      if (!VALID_RECORD_STATUSES.has(rec.status)) {
        throw new RangeError(
          `records[${i}].status is invalid: ${String(rec.status)}`,
        );
      }
      status = rec.status;
    } else if (rec.isDuplicate === true || doiSeenBefore) {
      status = 'duplicate';
    } else if (rec.isRetracted === true) {
      status = 'retracted';
    } else if (
      typeof rec.exclusionReason === 'string' &&
      rec.exclusionReason.trim().length > 0
    ) {
      status = 'excluded_full_text';
    } else {
      status = 'included';
    }

    switch (status) {
      case 'duplicate':
        duplicatesRemoved += 1;
        break;
      case 'automation_ineligible':
        automationIneligibleRemoved += 1;
        break;
      case 'removed_before_screening':
        otherPreScreeningRemoved += 1;
        break;
      case 'excluded_screening':
        screeningExcluded += 1;
        break;
      case 'not_retrieved':
        reportsNotRetrieved += 1;
        break;
      case 'retracted':
        retractedExcluded += 1;
        break;
      case 'excluded_full_text': {
        const reason = rec.exclusionReason?.trim();
        if (reason && reason.length > 0) {
          reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
        } else {
          fullTextExcludedOther += 1;
        }
        break;
      }
      case 'included':
        studiesIncluded += 1;
        if (typeof rec.inMetaAnalysis === 'boolean') {
          hasMetaFlag = true;
          if (rec.inMetaAnalysis) {
            metaAnalysisIncluded += 1;
          }
        }
        break;
    }
  }

  const databaseBreakdown: Prisma2020SourceCount[] = Array.from(
    dbCounts.entries(),
    ([source, count]) => ({ source, count }),
  ).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));

  if (databaseBreakdown.length > 0 && unnamedDatabaseHits > 0) {
    const fallbackLabel = dbCounts.has('Unspecified database')
      ? 'Unspecified database (other)'
      : 'Unspecified database';
    databaseBreakdown.push({
      source: fallbackLabel,
      count: unnamedDatabaseHits,
    });
  }

  const fullTextExclusionReasons: Prisma2020ExclusionReason[] = Array.from(
    reasonCounts.entries(),
    ([reason, count]) => ({ reason, count }),
  ).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  return {
    databaseHits,
    ...(databaseBreakdown.length > 0 ? { databaseBreakdown } : {}),
    registerHits,
    otherSourceHits,
    duplicatesRemoved,
    automationIneligibleRemoved,
    otherPreScreeningRemoved,
    screeningExcluded,
    reportsNotRetrieved,
    retractedExcluded,
    ...(fullTextExclusionReasons.length > 0
      ? { fullTextExclusionReasons }
      : {}),
    fullTextExcludedOther,
    studiesIncluded,
    ...(hasMetaFlag ? { metaAnalysisIncluded } : {}),
  };
}

/**
 * Computes and validates PRISMA 2020 4-stage systematic review flow counts
 * from either structured stage counts or an array of candidate literature records.
 */
export function buildPrisma2020FlowCounts(
  input: Prisma2020FlowInput | readonly Prisma2020LiteratureRecord[],
): Prisma2020FlowCounts {
  if (!input || typeof input !== 'object') {
    throw new TypeError('PRISMA 2020 flow input must be an object or array');
  }

  const normalizedInput: Prisma2020FlowInput = isLiteratureRecordArray(input)
    ? aggregateLiteratureRecords(input)
    : input;

  // Stage 1: Identification
  const databaseBreakdown = normalizeSourceCounts(
    normalizedInput.databaseBreakdown,
  );
  const breakdownSum = databaseBreakdown.reduce(
    (acc, item) => acc + item.count,
    0,
  );

  let databaseHits: number;
  if (normalizedInput.databaseHits !== undefined) {
    databaseHits = assertNonNegativeInt(
      normalizedInput.databaseHits,
      'databaseHits',
    );
    if (databaseBreakdown.length > 0 && databaseHits !== breakdownSum) {
      throw new RangeError(
        `databaseHits (${databaseHits}) must equal sum of databaseBreakdown (${breakdownSum})`,
      );
    }
  } else if (databaseBreakdown.length > 0) {
    databaseHits = breakdownSum;
  } else {
    databaseHits = 0;
  }

  const registerHits =
    normalizedInput.registerHits !== undefined
      ? assertNonNegativeInt(normalizedInput.registerHits, 'registerHits')
      : 0;
  const otherSourceHits =
    normalizedInput.otherSourceHits !== undefined
      ? assertNonNegativeInt(normalizedInput.otherSourceHits, 'otherSourceHits')
      : 0;
  const totalIdentified = databaseHits + registerHits + otherSourceHits;

  const automationIneligibleRemoved =
    normalizedInput.automationIneligibleRemoved !== undefined
      ? assertNonNegativeInt(
          normalizedInput.automationIneligibleRemoved,
          'automationIneligibleRemoved',
        )
      : 0;
  const otherPreScreeningRemoved =
    normalizedInput.otherPreScreeningRemoved !== undefined
      ? assertNonNegativeInt(
          normalizedInput.otherPreScreeningRemoved,
          'otherPreScreeningRemoved',
        )
      : 0;

  let duplicatesRemoved: number;
  if (
    normalizedInput.duplicatesRemoved === undefined &&
    normalizedInput.recordsScreened !== undefined
  ) {
    const givenScreened = assertNonNegativeInt(
      normalizedInput.recordsScreened,
      'recordsScreened',
    );
    const inferredDuplicates =
      totalIdentified -
      automationIneligibleRemoved -
      otherPreScreeningRemoved -
      givenScreened;
    if (inferredDuplicates < 0) {
      throw new RangeError(
        `recordsScreened (${givenScreened}) + pre-screening removals (${automationIneligibleRemoved + otherPreScreeningRemoved}) cannot exceed totalIdentified (${totalIdentified})`,
      );
    }
    duplicatesRemoved = inferredDuplicates;
  } else {
    duplicatesRemoved =
      normalizedInput.duplicatesRemoved !== undefined
        ? assertNonNegativeInt(
            normalizedInput.duplicatesRemoved,
            'duplicatesRemoved',
          )
        : 0;
  }

  const totalRemovedBeforeScreening =
    duplicatesRemoved + automationIneligibleRemoved + otherPreScreeningRemoved;

  if (totalRemovedBeforeScreening > totalIdentified) {
    throw new RangeError(
      `totalRemovedBeforeScreening (${totalRemovedBeforeScreening}) cannot exceed totalIdentified (${totalIdentified})`,
    );
  }

  const recordsScreened = totalIdentified - totalRemovedBeforeScreening;
  if (normalizedInput.recordsScreened !== undefined) {
    const givenScreened = assertNonNegativeInt(
      normalizedInput.recordsScreened,
      'recordsScreened',
    );
    if (givenScreened !== recordsScreened) {
      throw new RangeError(
        `recordsScreened (${givenScreened}) does not match totalIdentified (${totalIdentified}) - totalRemovedBeforeScreening (${totalRemovedBeforeScreening}) = ${recordsScreened}`,
      );
    }
  }

  // Stage 2: Screening & Retrieval
  const reportsNotRetrieved =
    normalizedInput.reportsNotRetrieved !== undefined
      ? assertNonNegativeInt(
          normalizedInput.reportsNotRetrieved,
          'reportsNotRetrieved',
        )
      : 0;

  let screeningExcluded: number;
  let fullTextAssessed: number;

  if (normalizedInput.screeningExcluded !== undefined) {
    screeningExcluded = assertNonNegativeInt(
      normalizedInput.screeningExcluded,
      'screeningExcluded',
    );
    if (screeningExcluded + reportsNotRetrieved > recordsScreened) {
      throw new RangeError(
        `screeningExcluded (${screeningExcluded}) + reportsNotRetrieved (${reportsNotRetrieved}) cannot exceed recordsScreened (${recordsScreened})`,
      );
    }
    fullTextAssessed =
      recordsScreened - screeningExcluded - reportsNotRetrieved;
    if (normalizedInput.fullTextAssessed !== undefined) {
      const givenFullText = assertNonNegativeInt(
        normalizedInput.fullTextAssessed,
        'fullTextAssessed',
      );
      if (givenFullText !== fullTextAssessed) {
        throw new RangeError(
          `fullTextAssessed (${givenFullText}) does not match recordsScreened (${recordsScreened}) - screeningExcluded (${screeningExcluded}) - reportsNotRetrieved (${reportsNotRetrieved}) = ${fullTextAssessed}`,
        );
      }
    }
  } else if (normalizedInput.fullTextAssessed !== undefined) {
    fullTextAssessed = assertNonNegativeInt(
      normalizedInput.fullTextAssessed,
      'fullTextAssessed',
    );
    const inferredScreeningExcluded =
      recordsScreened - reportsNotRetrieved - fullTextAssessed;
    if (inferredScreeningExcluded < 0) {
      throw new RangeError(
        `fullTextAssessed (${fullTextAssessed}) + reportsNotRetrieved (${reportsNotRetrieved}) cannot exceed recordsScreened (${recordsScreened})`,
      );
    }
    screeningExcluded = inferredScreeningExcluded;
  } else {
    screeningExcluded = 0;
    if (reportsNotRetrieved > recordsScreened) {
      throw new RangeError(
        `reportsNotRetrieved (${reportsNotRetrieved}) cannot exceed recordsScreened (${recordsScreened})`,
      );
    }
    fullTextAssessed = recordsScreened - reportsNotRetrieved;
  }

  const reportsSoughtForRetrieval = recordsScreened - screeningExcluded;

  // Stage 3: Eligibility (Full-Text Assessment -> Retracted / Excluded)
  const retractedExcluded =
    normalizedInput.retractedExcluded !== undefined
      ? assertNonNegativeInt(
          normalizedInput.retractedExcluded,
          'retractedExcluded',
        )
      : 0;

  const exclusionReasons = normalizeExclusionReasons(
    normalizedInput.fullTextExclusionReasons,
  );
  const reasonsSum = exclusionReasons.reduce(
    (acc, item) => acc + item.count,
    0,
  );

  const hasExplicitReasons =
    normalizedInput.fullTextExclusionReasons !== undefined;
  const hasExplicitOther = normalizedInput.fullTextExcludedOther !== undefined;
  const hasExplicitFullTextExcluded =
    normalizedInput.fullTextExcluded !== undefined;

  let otherFullTextExcluded: number;
  let nonRetractedFullTextExcluded: number;

  if (hasExplicitFullTextExcluded) {
    const givenNonRetracted = assertNonNegativeInt(
      normalizedInput.fullTextExcluded,
      'fullTextExcluded',
    );
    if (hasExplicitReasons && hasExplicitOther) {
      const givenOther = assertNonNegativeInt(
        normalizedInput.fullTextExcludedOther,
        'fullTextExcludedOther',
      );
      if (reasonsSum + givenOther !== givenNonRetracted) {
        throw new RangeError(
          `fullTextExcluded (${givenNonRetracted}) must equal sum of fullTextExclusionReasons (${reasonsSum}) + fullTextExcludedOther (${givenOther})`,
        );
      }
      otherFullTextExcluded = givenOther;
      nonRetractedFullTextExcluded = givenNonRetracted;
    } else if (hasExplicitReasons) {
      if (givenNonRetracted < reasonsSum) {
        throw new RangeError(
          `fullTextExcluded (${givenNonRetracted}) cannot be less than sum of fullTextExclusionReasons (${reasonsSum})`,
        );
      }
      otherFullTextExcluded = givenNonRetracted - reasonsSum;
      nonRetractedFullTextExcluded = givenNonRetracted;
    } else if (hasExplicitOther) {
      const givenOther = assertNonNegativeInt(
        normalizedInput.fullTextExcludedOther,
        'fullTextExcludedOther',
      );
      if (givenOther !== givenNonRetracted) {
        throw new RangeError(
          `fullTextExcluded (${givenNonRetracted}) must equal fullTextExcludedOther (${givenOther}) when fullTextExclusionReasons is omitted`,
        );
      }
      otherFullTextExcluded = givenOther;
      nonRetractedFullTextExcluded = givenNonRetracted;
    } else {
      otherFullTextExcluded = givenNonRetracted;
      nonRetractedFullTextExcluded = givenNonRetracted;
    }
  } else if (hasExplicitReasons || hasExplicitOther) {
    otherFullTextExcluded = hasExplicitOther
      ? assertNonNegativeInt(
          normalizedInput.fullTextExcludedOther,
          'fullTextExcludedOther',
        )
      : 0;
    nonRetractedFullTextExcluded = reasonsSum + otherFullTextExcluded;
  } else if (normalizedInput.studiesIncluded !== undefined) {
    const givenIncluded = assertNonNegativeInt(
      normalizedInput.studiesIncluded,
      'studiesIncluded',
    );
    const inferredOther = fullTextAssessed - retractedExcluded - givenIncluded;
    if (inferredOther < 0) {
      throw new RangeError(
        `retractedExcluded (${retractedExcluded}) + studiesIncluded (${givenIncluded}) cannot exceed fullTextAssessed (${fullTextAssessed})`,
      );
    }
    otherFullTextExcluded = inferredOther;
    nonRetractedFullTextExcluded = inferredOther;
  } else {
    otherFullTextExcluded = 0;
    nonRetractedFullTextExcluded = 0;
  }

  const totalFullTextExcluded =
    retractedExcluded + nonRetractedFullTextExcluded;
  if (totalFullTextExcluded > fullTextAssessed) {
    throw new RangeError(
      `totalFullTextExcluded (${totalFullTextExcluded}) cannot exceed fullTextAssessed (${fullTextAssessed})`,
    );
  }

  // Stage 4: Included
  const studiesIncluded = fullTextAssessed - totalFullTextExcluded;
  if (normalizedInput.studiesIncluded !== undefined) {
    const givenIncluded = assertNonNegativeInt(
      normalizedInput.studiesIncluded,
      'studiesIncluded',
    );
    if (givenIncluded !== studiesIncluded) {
      throw new RangeError(
        `studiesIncluded (${givenIncluded}) does not match fullTextAssessed (${fullTextAssessed}) - totalFullTextExcluded (${totalFullTextExcluded}) = ${studiesIncluded}`,
      );
    }
  }

  let metaAnalysisIncluded: number | undefined;
  if (normalizedInput.metaAnalysisIncluded !== undefined) {
    metaAnalysisIncluded = assertNonNegativeInt(
      normalizedInput.metaAnalysisIncluded,
      'metaAnalysisIncluded',
    );
    if (metaAnalysisIncluded > studiesIncluded) {
      throw new RangeError(
        `metaAnalysisIncluded (${metaAnalysisIncluded}) cannot exceed studiesIncluded (${studiesIncluded})`,
      );
    }
  }

  const rates: Prisma2020FlowRates = {
    deduplicationRate:
      totalIdentified > 0 ? duplicatesRemoved / totalIdentified : 0,
    screeningPassRate:
      recordsScreened > 0 ? reportsSoughtForRetrieval / recordsScreened : 0,
    retrievalRate:
      reportsSoughtForRetrieval > 0
        ? fullTextAssessed / reportsSoughtForRetrieval
        : 0,
    eligibilityPassRate:
      fullTextAssessed > 0 ? studiesIncluded / fullTextAssessed : 0,
    overallInclusionRate:
      totalIdentified > 0 ? studiesIncluded / totalIdentified : 0,
  };

  const stages: readonly [
    Prisma2020StageSummary,
    Prisma2020StageSummary,
    Prisma2020StageSummary,
    Prisma2020StageSummary,
  ] = [
    {
      stage: 'identification',
      label: 'Identification',
      inflow: totalIdentified,
      removedOrExcluded: totalRemovedBeforeScreening,
      outflow: recordsScreened,
    },
    {
      stage: 'screening',
      label: 'Screening',
      inflow: recordsScreened,
      removedOrExcluded: screeningExcluded + reportsNotRetrieved,
      outflow: fullTextAssessed,
    },
    {
      stage: 'eligibility',
      label: 'Eligibility',
      inflow: fullTextAssessed,
      removedOrExcluded: totalFullTextExcluded,
      outflow: studiesIncluded,
    },
    {
      stage: 'included',
      label: 'Included',
      inflow: studiesIncluded,
      removedOrExcluded: 0,
      outflow: studiesIncluded,
    },
  ];

  return {
    databaseHits,
    databaseBreakdown,
    registerHits,
    otherSourceHits,
    totalIdentified,
    duplicatesRemoved,
    automationIneligibleRemoved,
    otherPreScreeningRemoved,
    totalRemovedBeforeScreening,
    recordsScreened,
    screeningExcluded,
    reportsSoughtForRetrieval,
    reportsNotRetrieved,
    fullTextAssessed,
    retractedExcluded,
    nonRetractedFullTextExcluded,
    exclusionReasons,
    otherFullTextExcluded,
    totalFullTextExcluded,
    studiesIncluded,
    ...(metaAnalysisIncluded !== undefined ? { metaAnalysisIncluded } : {}),
    rates,
    stages,
  };
}

interface ThemePalette {
  readonly background: string;
  readonly headerFill: string;
  readonly headerStroke: string;
  readonly headerText: string;
  readonly subtitleText: string;
  readonly stageRailFill: string;
  readonly stageRailStroke: string;
  readonly stageRailText: string;
  readonly mainBoxFill: string;
  readonly mainBoxStroke: string;
  readonly sideBoxFill: string;
  readonly sideBoxStroke: string;
  readonly includedBoxFill: string;
  readonly includedBoxStroke: string;
  readonly headingText: string;
  readonly bodyText: string;
  readonly retractedText: string;
  readonly arrowStroke: string;
}

const ACADEMIC_PALETTE: ThemePalette = {
  background: '#ffffff',
  headerFill: '#fef3c7',
  headerStroke: '#d97706',
  headerText: '#78350f',
  subtitleText: '#92400e',
  stageRailFill: '#dbeafe',
  stageRailStroke: '#2563eb',
  stageRailText: '#1e3a8a',
  mainBoxFill: '#f8fafc',
  mainBoxStroke: '#334155',
  sideBoxFill: '#fff1f2',
  sideBoxStroke: '#be123c',
  includedBoxFill: '#ecfdf5',
  includedBoxStroke: '#047857',
  headingText: '#0f172a',
  bodyText: '#334155',
  retractedText: '#9f1239',
  arrowStroke: '#334155',
};

const MONOCHROME_PALETTE: ThemePalette = {
  background: '#ffffff',
  headerFill: '#f4f4f5',
  headerStroke: '#18181b',
  headerText: '#09090b',
  subtitleText: '#27272a',
  stageRailFill: '#e4e4e7',
  stageRailStroke: '#18181b',
  stageRailText: '#09090b',
  mainBoxFill: '#ffffff',
  mainBoxStroke: '#18181b',
  sideBoxFill: '#fafafa',
  sideBoxStroke: '#3f3f46',
  includedBoxFill: '#f4f4f5',
  includedBoxStroke: '#09090b',
  headingText: '#09090b',
  bodyText: '#27272a',
  retractedText: '#09090b',
  arrowStroke: '#18181b',
};

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatCount(n: number, thousandSeparator: boolean): string {
  const plain = String(n);
  if (!thousandSeparator) {
    return plain;
  }
  return plain.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function wrapTextLine(text: string, maxChars: number): string[] {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxChars) {
    return [normalized];
  }

  const words = normalized.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxChars) {
      if (current.length > 0) {
        lines.push(current);
        current = '';
      }
      for (let offset = 0; offset < word.length; offset += maxChars) {
        lines.push(word.slice(offset, offset + maxChars));
      }
      continue;
    }

    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current.length > 0) {
    lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

interface StyledBodyLine {
  readonly text: string;
  readonly emphasis?: 'retracted' | 'normal';
}

interface FlowBoxSpec {
  readonly nodeId: string;
  readonly count: number;
  readonly variant: 'main' | 'side' | 'included';
  readonly headingLines: readonly string[];
  readonly bodyLines: readonly StyledBodyLine[];
  readonly height: number;
}

const BOX_PAD_TOP = 14;
const BOX_PAD_BOTTOM = 14;
const BOX_PAD_X = 16;
const HEADING_LINE_HEIGHT = 20;
const BODY_LINE_HEIGHT = 18;
const HEADING_BODY_GAP = 4;
const MIN_BOX_HEIGHT = 68;

function buildFlowBoxSpec(params: {
  nodeId: string;
  count: number;
  variant: 'main' | 'side' | 'included';
  heading: string;
  body: readonly StyledBodyLine[];
  maxCharsHeading: number;
  maxCharsBody: number;
}): FlowBoxSpec {
  const headingLines = wrapTextLine(params.heading, params.maxCharsHeading);
  const bodyLines: StyledBodyLine[] = [];
  for (const item of params.body) {
    const wrapped = wrapTextLine(item.text, params.maxCharsBody);
    for (let idx = 0; idx < wrapped.length; idx += 1) {
      bodyLines.push({
        text: idx > 0 ? `  ${wrapped[idx]}` : wrapped[idx],
        emphasis: item.emphasis,
      });
    }
  }

  const contentHeight =
    BOX_PAD_TOP +
    headingLines.length * HEADING_LINE_HEIGHT +
    (bodyLines.length > 0
      ? HEADING_BODY_GAP + bodyLines.length * BODY_LINE_HEIGHT
      : 0) +
    BOX_PAD_BOTTOM;

  return {
    nodeId: params.nodeId,
    count: params.count,
    variant: params.variant,
    headingLines,
    bodyLines,
    height: Math.max(MIN_BOX_HEIGHT, contentHeight),
  };
}

function renderFlowBoxSvg(
  spec: FlowBoxSpec,
  x: number,
  y: number,
  width: number,
  palette: ThemePalette,
): string {
  const fill =
    spec.variant === 'included'
      ? palette.includedBoxFill
      : spec.variant === 'side'
        ? palette.sideBoxFill
        : palette.mainBoxFill;
  const stroke =
    spec.variant === 'included'
      ? palette.includedBoxStroke
      : spec.variant === 'side'
        ? palette.sideBoxStroke
        : palette.mainBoxStroke;
  const strokeWidth = spec.variant === 'included' ? '1.8' : '1.4';

  const parts: string[] = [];
  parts.push(
    `  <g data-node="${escapeXml(spec.nodeId)}" data-count="${spec.count}">`,
  );
  parts.push(
    `    <rect x="${x}" y="${y}" width="${width}" height="${spec.height}" rx="8" ry="8" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`,
  );

  let cursorY = y + BOX_PAD_TOP + 14;
  const textX = x + BOX_PAD_X;

  for (const line of spec.headingLines) {
    parts.push(
      `    <text x="${textX}" y="${cursorY}" fill="${palette.headingText}" font-size="13.5" font-weight="700">${escapeXml(line)}</text>`,
    );
    cursorY += HEADING_LINE_HEIGHT;
  }

  if (spec.bodyLines.length > 0) {
    cursorY += HEADING_BODY_GAP - 1;
    for (const line of spec.bodyLines) {
      const color =
        line.emphasis === 'retracted'
          ? palette.retractedText
          : palette.bodyText;
      const weight = line.emphasis === 'retracted' ? '600' : '400';
      parts.push(
        `    <text x="${textX}" y="${cursorY}" fill="${color}" font-size="12.5" font-weight="${weight}">${escapeXml(line.text)}</text>`,
      );
      cursorY += BODY_LINE_HEIGHT;
    }
  }

  parts.push('  </g>');
  return parts.join('\n');
}

function validateFlowCountsForRender(counts: Prisma2020FlowCounts): void {
  if (!counts || typeof counts !== 'object') {
    throw new TypeError('counts must be a Prisma2020FlowCounts object');
  }
  assertNonNegativeInt(counts.databaseHits, 'counts.databaseHits');
  assertNonNegativeInt(counts.registerHits, 'counts.registerHits');
  assertNonNegativeInt(counts.otherSourceHits, 'counts.otherSourceHits');
  assertNonNegativeInt(counts.totalIdentified, 'counts.totalIdentified');
  assertNonNegativeInt(counts.duplicatesRemoved, 'counts.duplicatesRemoved');
  assertNonNegativeInt(
    counts.automationIneligibleRemoved,
    'counts.automationIneligibleRemoved',
  );
  assertNonNegativeInt(
    counts.otherPreScreeningRemoved,
    'counts.otherPreScreeningRemoved',
  );
  assertNonNegativeInt(
    counts.totalRemovedBeforeScreening,
    'counts.totalRemovedBeforeScreening',
  );
  assertNonNegativeInt(counts.recordsScreened, 'counts.recordsScreened');
  assertNonNegativeInt(counts.screeningExcluded, 'counts.screeningExcluded');
  assertNonNegativeInt(
    counts.reportsSoughtForRetrieval,
    'counts.reportsSoughtForRetrieval',
  );
  assertNonNegativeInt(
    counts.reportsNotRetrieved,
    'counts.reportsNotRetrieved',
  );
  assertNonNegativeInt(counts.fullTextAssessed, 'counts.fullTextAssessed');
  assertNonNegativeInt(counts.retractedExcluded, 'counts.retractedExcluded');
  assertNonNegativeInt(
    counts.nonRetractedFullTextExcluded,
    'counts.nonRetractedFullTextExcluded',
  );
  assertNonNegativeInt(
    counts.otherFullTextExcluded,
    'counts.otherFullTextExcluded',
  );
  assertNonNegativeInt(
    counts.totalFullTextExcluded,
    'counts.totalFullTextExcluded',
  );
  assertNonNegativeInt(counts.studiesIncluded, 'counts.studiesIncluded');

  if (
    counts.totalIdentified - counts.totalRemovedBeforeScreening !==
    counts.recordsScreened
  ) {
    throw new RangeError(
      'Inconsistent PRISMA Stage 1 -> Stage 2 flow counts in renderPrisma2020FlowSvg',
    );
  }
  if (
    counts.recordsScreened -
      counts.screeningExcluded -
      counts.reportsNotRetrieved !==
    counts.fullTextAssessed
  ) {
    throw new RangeError(
      'Inconsistent PRISMA Stage 2 -> Stage 3 flow counts in renderPrisma2020FlowSvg',
    );
  }
  if (
    counts.fullTextAssessed - counts.totalFullTextExcluded !==
    counts.studiesIncluded
  ) {
    throw new RangeError(
      'Inconsistent PRISMA Stage 3 -> Stage 4 flow counts in renderPrisma2020FlowSvg',
    );
  }
}

/**
 * Renders a standalone, publication-ready PRISMA 2020 4-stage `<svg>` box-and-arrow
 * flowchart from validated `Prisma2020FlowCounts`.
 */
export function renderPrisma2020FlowSvg(
  counts: Prisma2020FlowCounts,
  options: Prisma2020SvgOptions = {},
): string {
  validateFlowCountsForRender(counts);

  const palette =
    options.theme === 'monochrome' ? MONOCHROME_PALETTE : ACADEMIC_PALETTE;
  const useCommas = options.thousandSeparator === true;
  const fmt = (n: number): string => formatCount(n, useCommas);
  const titleText =
    options.title !== undefined ? options.title : 'PRISMA 2020 Flow Diagram';
  const subtitleText = options.subtitle?.trim() ?? '';
  const showRetrievalRow =
    options.showRetrievalStep === true || counts.reportsNotRetrieved > 0;

  const canvasWidth = 900;
  const outerMargin = 24;
  const stageRailX = 24;
  const stageRailWidth = 44;
  const stageRailCenterX = stageRailX + stageRailWidth / 2;

  const mainColX = 92;
  const mainColWidth = 340;
  const mainColCenterX = mainColX + mainColWidth / 2;
  const mainColRightX = mainColX + mainColWidth;

  const sideColX = 508;
  const sideColWidth = 368;

  const stageGapY = 28;
  const intraStageGapY = 22;

  const mainHeadingMaxChars = 42;
  const mainBodyMaxChars = 45;
  const sideHeadingMaxChars = 46;
  const sideBodyMaxChars = 49;

  // Stage 1 boxes: Identification
  const identifiedBody: StyledBodyLine[] = [
    { text: `Databases (n = ${fmt(counts.databaseHits)})` },
  ];
  for (const db of counts.databaseBreakdown) {
    identifiedBody.push({
      text: `• ${db.source} (n = ${fmt(db.count)})`,
    });
  }
  if (counts.registerHits > 0) {
    identifiedBody.push({
      text: `Registers (n = ${fmt(counts.registerHits)})`,
    });
  }
  if (counts.otherSourceHits > 0) {
    identifiedBody.push({
      text: `Other sources (n = ${fmt(counts.otherSourceHits)})`,
    });
  }
  if (counts.registerHits > 0 || counts.otherSourceHits > 0) {
    identifiedBody.push({
      text: `Total identified (n = ${fmt(counts.totalIdentified)})`,
    });
  }

  const identifiedBox = buildFlowBoxSpec({
    nodeId: 'identified',
    count: counts.totalIdentified,
    variant: 'main',
    heading: 'Records identified from:',
    body: identifiedBody,
    maxCharsHeading: mainHeadingMaxChars,
    maxCharsBody: mainBodyMaxChars,
  });

  const removedBeforeBody: StyledBodyLine[] = [
    {
      text: `Duplicate records removed (n = ${fmt(counts.duplicatesRemoved)})`,
    },
  ];
  if (counts.automationIneligibleRemoved > 0) {
    removedBeforeBody.push({
      text: `Marked ineligible by automation (n = ${fmt(counts.automationIneligibleRemoved)})`,
    });
  }
  if (counts.otherPreScreeningRemoved > 0) {
    removedBeforeBody.push({
      text: `Removed for other reasons (n = ${fmt(counts.otherPreScreeningRemoved)})`,
    });
  }
  if (
    counts.automationIneligibleRemoved > 0 ||
    counts.otherPreScreeningRemoved > 0
  ) {
    removedBeforeBody.push({
      text: `Total removed (n = ${fmt(counts.totalRemovedBeforeScreening)})`,
    });
  }

  const removedBeforeBox = buildFlowBoxSpec({
    nodeId: 'removed-before-screening',
    count: counts.totalRemovedBeforeScreening,
    variant: 'side',
    heading: 'Records removed before screening:',
    body: removedBeforeBody,
    maxCharsHeading: sideHeadingMaxChars,
    maxCharsBody: sideBodyMaxChars,
  });

  // Stage 2 boxes: Screening (& optional Retrieval)
  const screenedBox = buildFlowBoxSpec({
    nodeId: 'screened',
    count: counts.recordsScreened,
    variant: 'main',
    heading: 'Records screened',
    body: [{ text: `Title & abstract screened (n = ${fmt(counts.recordsScreened)})` }],
    maxCharsHeading: mainHeadingMaxChars,
    maxCharsBody: mainBodyMaxChars,
  });

  const screeningExcludedBox = buildFlowBoxSpec({
    nodeId: 'screening-excluded',
    count: counts.screeningExcluded,
    variant: 'side',
    heading: 'Records excluded',
    body: [
      {
        text: `Excluded at screening (n = ${fmt(counts.screeningExcluded)})`,
      },
    ],
    maxCharsHeading: sideHeadingMaxChars,
    maxCharsBody: sideBodyMaxChars,
  });

  const soughtBox = showRetrievalRow
    ? buildFlowBoxSpec({
        nodeId: 'reports-sought',
        count: counts.reportsSoughtForRetrieval,
        variant: 'main',
        heading: 'Reports sought for retrieval',
        body: [
          {
            text: `Full text requested (n = ${fmt(counts.reportsSoughtForRetrieval)})`,
          },
        ],
        maxCharsHeading: mainHeadingMaxChars,
        maxCharsBody: mainBodyMaxChars,
      })
    : null;

  const notRetrievedBox = showRetrievalRow
    ? buildFlowBoxSpec({
        nodeId: 'reports-not-retrieved',
        count: counts.reportsNotRetrieved,
        variant: 'side',
        heading: 'Reports not retrieved',
        body: [
          {
            text: `Unable to retrieve full text (n = ${fmt(counts.reportsNotRetrieved)})`,
          },
        ],
        maxCharsHeading: sideHeadingMaxChars,
        maxCharsBody: sideBodyMaxChars,
      })
    : null;

  // Stage 3 boxes: Eligibility (Full-text assessed -> Retracted / Excluded)
  const fullTextBox = buildFlowBoxSpec({
    nodeId: 'full-text-assessed',
    count: counts.fullTextAssessed,
    variant: 'main',
    heading: 'Full-text reports assessed for eligibility',
    body: [{ text: `Assessed in full text (n = ${fmt(counts.fullTextAssessed)})` }],
    maxCharsHeading: mainHeadingMaxChars,
    maxCharsBody: mainBodyMaxChars,
  });

  const fullTextExcludedBody: StyledBodyLine[] = [
    {
      text: `• Retracted publications (n = ${fmt(counts.retractedExcluded)})`,
      emphasis: counts.retractedExcluded > 0 ? 'retracted' : 'normal',
    },
  ];
  for (const item of counts.exclusionReasons) {
    fullTextExcludedBody.push({
      text: `• ${item.reason} (n = ${fmt(item.count)})`,
    });
  }
  if (counts.exclusionReasons.length === 0) {
    fullTextExcludedBody.push({
      text: `• Excluded by eligibility criteria (n = ${fmt(counts.otherFullTextExcluded)})`,
    });
  } else if (counts.otherFullTextExcluded > 0) {
    fullTextExcludedBody.push({
      text: `• Other eligibility reasons (n = ${fmt(counts.otherFullTextExcluded)})`,
    });
  }

  const fullTextExcludedBox = buildFlowBoxSpec({
    nodeId: 'full-text-excluded',
    count: counts.totalFullTextExcluded,
    variant: 'side',
    heading: `Full-text reports retracted/excluded (n = ${fmt(counts.totalFullTextExcluded)}):`,
    body: fullTextExcludedBody,
    maxCharsHeading: sideHeadingMaxChars,
    maxCharsBody: sideBodyMaxChars,
  });

  // Stage 4 box: Included
  const includedBody: StyledBodyLine[] = [
    { text: `Studies included in review (n = ${fmt(counts.studiesIncluded)})` },
  ];
  if (counts.metaAnalysisIncluded !== undefined) {
    includedBody.push({
      text: `Quantitative meta-analysis (n = ${fmt(counts.metaAnalysisIncluded)})`,
    });
  }

  const includedBox = buildFlowBoxSpec({
    nodeId: 'included',
    count: counts.studiesIncluded,
    variant: 'included',
    heading: 'Studies included in review',
    body: includedBody,
    maxCharsHeading: mainHeadingMaxChars,
    maxCharsBody: mainBodyMaxChars,
  });

  // Compute exact vertical coordinates
  let cursorY = outerMargin;
  const headerElements: string[] = [];

  if (titleText.trim().length > 0) {
    const headerHeight = subtitleText.length > 0 ? 58 : 42;
    const headerWidth = canvasWidth - outerMargin * 2;
    headerElements.push(`  <g data-section="header">`);
    headerElements.push(
      `    <rect x="${outerMargin}" y="${cursorY}" width="${headerWidth}" height="${headerHeight}" rx="8" ry="8" fill="${palette.headerFill}" stroke="${palette.headerStroke}" stroke-width="1.5" />`,
    );
    headerElements.push(
      `    <text x="${canvasWidth / 2}" y="${cursorY + 26}" text-anchor="middle" fill="${palette.headerText}" font-size="16" font-weight="700">${escapeXml(titleText.trim())}</text>`,
    );
    if (subtitleText.length > 0) {
      headerElements.push(
        `    <text x="${canvasWidth / 2}" y="${cursorY + 45}" text-anchor="middle" fill="${palette.subtitleText}" font-size="12" font-weight="500">${escapeXml(subtitleText)}</text>`,
      );
    }
    headerElements.push('  </g>');
    cursorY += headerHeight + 20;
  }

  // Row 1: Identification
  const stage1TopY = cursorY;
  const row1Height = Math.max(identifiedBox.height, removedBeforeBox.height);
  const stage1BottomY = stage1TopY + row1Height;
  const row1ArrowY =
    stage1TopY +
    Math.round(Math.min(identifiedBox.height, removedBeforeBox.height) / 2);

  // Row 2: Screening (& optional Row 2B Retrieval)
  const stage2TopY = stage1BottomY + stageGapY;
  const row2AHeight = Math.max(
    screenedBox.height,
    screeningExcludedBox.height,
  );
  const row2ABottomY = stage2TopY + row2AHeight;
  const row2AArrowY =
    stage2TopY +
    Math.round(
      Math.min(screenedBox.height, screeningExcludedBox.height) / 2,
    );

  let row2BTopY = row2ABottomY;
  let row2BArrowY = 0;
  let stage2BottomY = row2ABottomY;

  if (soughtBox !== null && notRetrievedBox !== null) {
    row2BTopY = row2ABottomY + intraStageGapY;
    const row2BHeight = Math.max(soughtBox.height, notRetrievedBox.height);
    stage2BottomY = row2BTopY + row2BHeight;
    row2BArrowY =
      row2BTopY +
      Math.round(Math.min(soughtBox.height, notRetrievedBox.height) / 2);
  }

  // Row 3: Eligibility
  const stage3TopY = stage2BottomY + stageGapY;
  const row3Height = Math.max(
    fullTextBox.height,
    fullTextExcludedBox.height,
  );
  const stage3BottomY = stage3TopY + row3Height;
  const row3ArrowY =
    stage3TopY +
    Math.round(Math.min(fullTextBox.height, fullTextExcludedBox.height) / 2);

  // Row 4: Included
  const stage4TopY = stage3BottomY + stageGapY;
  const stage4BottomY = stage4TopY + includedBox.height;

  const canvasHeight = stage4BottomY + outerMargin;

  // Stage rail banners
  const stageRails: readonly {
    id: Prisma2020StageId;
    label: string;
    topY: number;
    bottomY: number;
  }[] = [
    {
      id: 'identification',
      label: 'Identification',
      topY: stage1TopY,
      bottomY: stage1BottomY,
    },
    {
      id: 'screening',
      label: 'Screening',
      topY: stage2TopY,
      bottomY: stage2BottomY,
    },
    {
      id: 'eligibility',
      label: 'Eligibility',
      topY: stage3TopY,
      bottomY: stage3BottomY,
    },
    {
      id: 'included',
      label: 'Included',
      topY: stage4TopY,
      bottomY: stage4BottomY,
    },
  ];

  const railSvg = stageRails
    .map((rail) => {
      const h = rail.bottomY - rail.topY;
      const midY = rail.topY + h / 2;
      return [
        `  <g data-stage="${rail.id}">`,
        `    <rect x="${stageRailX}" y="${rail.topY}" width="${stageRailWidth}" height="${h}" rx="7" ry="7" fill="${palette.stageRailFill}" stroke="${palette.stageRailStroke}" stroke-width="1.4" />`,
        `    <text x="${stageRailCenterX}" y="${midY}" text-anchor="middle" dominant-baseline="central" fill="${palette.stageRailText}" font-size="13" font-weight="700" transform="rotate(-90 ${stageRailCenterX} ${midY})">${escapeXml(rail.label)}</text>`,
        `  </g>`,
      ].join('\n');
    })
    .join('\n');

  // Boxes
  const boxSvgParts: string[] = [
    renderFlowBoxSvg(
      identifiedBox,
      mainColX,
      stage1TopY,
      mainColWidth,
      palette,
    ),
    renderFlowBoxSvg(
      removedBeforeBox,
      sideColX,
      stage1TopY,
      sideColWidth,
      palette,
    ),
    renderFlowBoxSvg(
      screenedBox,
      mainColX,
      stage2TopY,
      mainColWidth,
      palette,
    ),
    renderFlowBoxSvg(
      screeningExcludedBox,
      sideColX,
      stage2TopY,
      sideColWidth,
      palette,
    ),
  ];

  if (soughtBox !== null && notRetrievedBox !== null) {
    boxSvgParts.push(
      renderFlowBoxSvg(
        soughtBox,
        mainColX,
        row2BTopY,
        mainColWidth,
        palette,
      ),
      renderFlowBoxSvg(
        notRetrievedBox,
        sideColX,
        row2BTopY,
        sideColWidth,
        palette,
      ),
    );
  }

  boxSvgParts.push(
    renderFlowBoxSvg(
      fullTextBox,
      mainColX,
      stage3TopY,
      mainColWidth,
      palette,
    ),
    renderFlowBoxSvg(
      fullTextExcludedBox,
      sideColX,
      stage3TopY,
      sideColWidth,
      palette,
    ),
    renderFlowBoxSvg(
      includedBox,
      mainColX,
      stage4TopY,
      mainColWidth,
      palette,
    ),
  );

  // Directed connector arrows
  interface ArrowSegment {
    readonly edgeId: string;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }

  const arrows: ArrowSegment[] = [
    {
      edgeId: 'identified-to-removed',
      x1: mainColRightX,
      y1: row1ArrowY,
      x2: sideColX,
      y2: row1ArrowY,
    },
    {
      edgeId: 'identified-to-screened',
      x1: mainColCenterX,
      y1: stage1TopY + identifiedBox.height,
      x2: mainColCenterX,
      y2: stage2TopY,
    },
    {
      edgeId: 'screened-to-excluded',
      x1: mainColRightX,
      y1: row2AArrowY,
      x2: sideColX,
      y2: row2AArrowY,
    },
  ];

  if (soughtBox !== null && notRetrievedBox !== null) {
    arrows.push(
      {
        edgeId: 'screened-to-sought',
        x1: mainColCenterX,
        y1: stage2TopY + screenedBox.height,
        x2: mainColCenterX,
        y2: row2BTopY,
      },
      {
        edgeId: 'sought-to-not-retrieved',
        x1: mainColRightX,
        y1: row2BArrowY,
        x2: sideColX,
        y2: row2BArrowY,
      },
      {
        edgeId: 'sought-to-full-text',
        x1: mainColCenterX,
        y1: row2BTopY + soughtBox.height,
        x2: mainColCenterX,
        y2: stage3TopY,
      },
    );
  } else {
    arrows.push({
      edgeId: 'screened-to-full-text',
      x1: mainColCenterX,
      y1: stage2TopY + screenedBox.height,
      x2: mainColCenterX,
      y2: stage3TopY,
    });
  }

  arrows.push(
    {
      edgeId: 'full-text-to-excluded',
      x1: mainColRightX,
      y1: row3ArrowY,
      x2: sideColX,
      y2: row3ArrowY,
    },
    {
      edgeId: 'full-text-to-included',
      x1: mainColCenterX,
      y1: stage3TopY + fullTextBox.height,
      x2: mainColCenterX,
      y2: stage4TopY,
    },
  );

  const arrowSvg = [
    '  <g data-section="connectors">',
    ...arrows.map(
      (a) =>
        `    <line data-edge="${a.edgeId}" x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke="${palette.arrowStroke}" stroke-width="1.6" marker-end="url(#prisma-arrowhead)" />`,
    ),
    '  </g>',
  ].join('\n');

  const accessibleTitle =
    titleText.trim().length > 0
      ? titleText.trim()
      : 'PRISMA 2020 Flow Diagram';
  const accessibleDesc = `PRISMA 2020 systematic review flow: ${fmt(counts.totalIdentified)} identified, ${fmt(counts.totalRemovedBeforeScreening)} removed before screening (${fmt(counts.duplicatesRemoved)} duplicates), ${fmt(counts.recordsScreened)} screened, ${fmt(counts.fullTextAssessed)} full-text assessed, ${fmt(counts.totalFullTextExcluded)} retracted or excluded (${fmt(counts.retractedExcluded)} retracted), and ${fmt(counts.studiesIncluded)} included.`;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasWidth} ${canvasHeight}" width="${canvasWidth}" height="${canvasHeight}" role="img" aria-labelledby="prisma-svg-title prisma-svg-desc" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif">`,
    `  <title id="prisma-svg-title">${escapeXml(accessibleTitle)}</title>`,
    `  <desc id="prisma-svg-desc">${escapeXml(accessibleDesc)}</desc>`,
    `  <defs>`,
    `    <marker id="prisma-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${palette.arrowStroke}" />`,
    `    </marker>`,
    `  </defs>`,
    `  <rect x="0" y="0" width="${canvasWidth}" height="${canvasHeight}" fill="${palette.background}" />`,
  ];

  if (headerElements.length > 0) {
    lines.push(headerElements.join('\n'));
  }
  lines.push(railSvg);
  lines.push(boxSvgParts.join('\n'));
  lines.push(arrowSvg);
  lines.push('</svg>');

  return lines.join('\n');
}
