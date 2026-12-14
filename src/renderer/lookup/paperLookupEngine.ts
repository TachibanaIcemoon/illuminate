import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

import type { IlluminateAPI } from "../../shared/ipc";
import {
  CITATION_STYLE_LABELS,
  formatAcademicCitation,
  formatAcademicCitationBatch,
  type CitationSourceInput,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
  type PublicFullTextSnippet,
  type PublicLookupPaperItem,
  type PublicPaperFetchPdfRequest,
  type PublicPaperFetchPdfResult,
  type PublicPaperLookupRequest,
  type PublicPaperLookupResponse,
  type PublicSourceTraceEntry,
} from "../../shared/literature/publicLookupTypes";
import type {
  LiteratureAPI,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import type { Paper } from "../../shared/models";

export interface IndexedPdfPage {
  /** 1-based PDF page number. */
  readonly pageNumber: number;
  readonly text: string;
}

export interface IndexedPaperEntry {
  readonly paperId: string;
  readonly cacheKey: string;
  readonly pages: readonly IndexedPdfPage[];
  readonly totalChars: number;
  readonly indexedAt: number;
}

export type PaperPassageSourceKind =
  | "pdf-page"
  | "analysis"
  | "notes"
  | "literature-record";

export interface PaperPassageHit {
  readonly paperId: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly year?: number;
  readonly journal?: string;
  readonly authors?: readonly string[];
  readonly folderID?: string;
  readonly isFavorite?: boolean;
  readonly sourceKind: PaperPassageSourceKind;
  /** 1-based page number when known from PDF page or `[p.X]` provenance tag. */
  readonly pageNumber?: number;
  readonly snippetBefore: string;
  readonly matchedText: string;
  readonly snippetAfter: string;
  readonly score: number;
}

export interface PaperLookupSearchFilter {
  readonly folderID?: string;
  readonly favoritesOnly?: boolean;
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly paperIds?: readonly string[];
  readonly includeLiteratureRecords?: boolean;
  readonly limit?: number;
  readonly maxHitsPerPaper?: number;
}

export type DetectedMetricCategory =
  | "yield"
  | "selectivity"
  | "conversion"
  | "condition"
  | "kinetics"
  | "fit"
  | "other";

export interface DetectedMetricEvidence {
  readonly category: DetectedMetricCategory;
  /** Verbatim expression sliced directly from the source text (never fabricated). */
  readonly expression: string;
  /** 1-based page provenance when extracted from a page or `[p.X]`-tagged text. */
  readonly pageNumber?: number;
  /** Display string including `[p.X]` provenance badge when pageNumber is known. */
  readonly label: string;
}

export interface PaperComparisonRow {
  readonly paperId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly authorsLabel: string;
  readonly year?: number;
  readonly journal?: string;
  readonly doi?: string;
  readonly url?: string;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
  readonly keyConcepts: readonly string[];
  readonly detectedMetrics: readonly string[];
  readonly detectedMetricItems: readonly DetectedMetricEvidence[];
  readonly coreSummary: string;
  readonly coreSummaryPage?: number;
  /** 1-based bookmarked page numbers. */
  readonly bookmarkPages: readonly number[];
  readonly bookmarksAndNotes: string;
  readonly indexedPageCount: number;
  readonly sourceType: "paper" | "literature-record" | "public-lookup";
}

export interface ParsedLookupQuery {
  readonly raw: string;
  readonly phrases: readonly string[];
  readonly terms: readonly string[];
}

export interface IndexPapersOptions {
  readonly maxPapers?: number;
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
  readonly parsePdfPages?: (
    bytes: Uint8Array,
    signal?: AbortSignal,
  ) => Promise<readonly IndexedPdfPage[]>;
}

export interface PaperLookupIndexStats {
  readonly totalPapers: number;
  readonly indexedPdfCount: number;
  readonly totalIndexedPages: number;
}

// ============================================================================
// In-Memory Per-Page PDF Full-Text Cache (`${paper.id}:${paper.pageCount}`)
// ============================================================================

const pdfPageCache = new Map<string, IndexedPaperEntry>();

export function makePaperCacheKey(paper: Pick<Paper, "id" | "pageCount">): string {
  const safeCount =
    typeof paper.pageCount === "number" && Number.isFinite(paper.pageCount) && paper.pageCount > 0
      ? Math.floor(paper.pageCount)
      : 0;
  return `${paper.id}:${safeCount}`;
}

export function clearPaperLookupCache(): void {
  pdfPageCache.clear();
}

export function getCachedPaperEntry(
  paper: Pick<Paper, "id" | "pageCount">,
): IndexedPaperEntry | undefined {
  const exact = pdfPageCache.get(makePaperCacheKey(paper));
  if (exact) return exact;
  const prefix = `${paper.id}:`;
  for (const [key, entry] of pdfPageCache.entries()) {
    if (key.startsWith(prefix)) return entry;
  }
  return undefined;
}

export function getCachedPaperPages(
  paper: Pick<Paper, "id" | "pageCount">,
): readonly IndexedPdfPage[] | undefined {
  return getCachedPaperEntry(paper)?.pages;
}

export function seedPaperPagesCache(
  paper: Pick<Paper, "id" | "pageCount">,
  pages: readonly IndexedPdfPage[],
): IndexedPaperEntry {
  const normalizedPages = pages
    .filter((p) => Number.isInteger(p.pageNumber) && p.pageNumber >= 1)
    .map((p) => ({
      pageNumber: p.pageNumber,
      text: normalizeWhitespace(p.text),
    }));
  const effectivePageCount =
    paper.pageCount && paper.pageCount > 0
      ? paper.pageCount
      : normalizedPages.length;
  const cacheKey = makePaperCacheKey({
    id: paper.id,
    pageCount: effectivePageCount,
  });
  const totalChars = normalizedPages.reduce((sum, p) => sum + p.text.length, 0);
  const entry: IndexedPaperEntry = {
    paperId: paper.id,
    cacheKey,
    pages: normalizedPages,
    totalChars,
    indexedAt: Date.now(),
  };
  pdfPageCache.set(cacheKey, entry);
  const zeroKey = `${paper.id}:0`;
  if (zeroKey !== cacheKey && pdfPageCache.has(zeroKey)) {
    pdfPageCache.delete(zeroKey);
  }
  return entry;
}

export function getPaperLookupIndexStats(
  papers: readonly Pick<Paper, "id" | "pageCount">[],
): PaperLookupIndexStats {
  let indexedPdfCount = 0;
  let totalIndexedPages = 0;
  for (const paper of papers) {
    const cached = getCachedPaperEntry(paper);
    if (cached && cached.pages.length > 0) {
      indexedPdfCount += 1;
      totalIndexedPages += cached.pages.length;
    }
  }
  return {
    totalPapers: papers.length,
    indexedPdfCount,
    totalIndexedPages,
  };
}

/**
 * Parses per-page text from PDF bytes using `pdfjs-dist` (mirroring `paperAI.ts`).
 */
export async function extractPdfPagesFromBytes(
  sourceBytes: Uint8Array,
  signal?: AbortSignal,
  maxPages = 250,
): Promise<IndexedPdfPage[]> {
  signal?.throwIfAborted();
  const isNodeVitest =
    typeof window === "undefined" &&
    typeof process !== "undefined" &&
    Boolean(process.versions?.node);

  const pdfjs = isNodeVitest
    ? await import("pdfjs-dist/legacy/build/pdf.mjs")
    : await import("pdfjs-dist");

  if (!isNodeVitest && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }

  const bytes =
    sourceBytes instanceof Uint8Array
      ? sourceBytes.slice()
      : new Uint8Array(sourceBytes);

  let loadingTask: PDFDocumentLoadingTask | undefined;
  try {
    loadingTask = pdfjs.getDocument({
      data: bytes,
      ...(isNodeVitest ? { isEvalSupported: false, useSystemFonts: true } : {}),
    });
    const document = await loadingTask.promise;
    const pageLimit = Math.min(document.numPages, Math.max(1, maxPages));
    const pages: IndexedPdfPage[] = [];

    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
      signal?.throwIfAborted();
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items
        .flatMap((item) =>
          typeof item === "object" &&
          item !== null &&
          "str" in item &&
          typeof (item as { str?: unknown }).str === "string"
            ? [(item as { str: string }).str]
            : [],
        )
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      pages.push({ pageNumber, text: pageText });
    }
    return pages;
  } finally {
    if (loadingTask) {
      await loadingTask.destroy();
    }
  }
}

export async function indexPaperPdfPages(
  paper: Pick<Paper, "id" | "pageCount">,
  readPdfBytes: (paperId: string) => Promise<Uint8Array>,
  options: Omit<IndexPapersOptions, "maxPapers" | "onProgress"> = {},
): Promise<IndexedPaperEntry | undefined> {
  options.signal?.throwIfAborted();
  if (!options.forceRefresh) {
    const existing = getCachedPaperEntry(paper);
    if (existing) return existing;
  }
  const bytes = await readPdfBytes(paper.id);
  options.signal?.throwIfAborted();
  if (!bytes || bytes.byteLength === 0) {
    return undefined;
  }
  const parser = options.parsePdfPages ?? extractPdfPagesFromBytes;
  const pages = await parser(bytes, options.signal);
  options.signal?.throwIfAborted();
  return seedPaperPagesCache(
    {
      id: paper.id,
      pageCount: paper.pageCount > 0 ? paper.pageCount : pages.length,
    },
    pages,
  );
}

/**
 * Indexes up to `options.maxPapers` (default 25) local PDFs and caches their per-page text.
 * Individual PDF failures (e.g. missing file or unreadable bytes) are caught cleanly so batch indexing never aborts.
 */
export async function indexPapersBatch(
  papers: readonly Pick<Paper, "id" | "pageCount">[],
  readPdfBytes: (paperId: string) => Promise<Uint8Array>,
  options: IndexPapersOptions = {},
): Promise<{
  readonly indexedCount: number;
  readonly failedPaperIds: readonly string[];
  readonly stats: PaperLookupIndexStats;
}> {
  const limit = Math.max(0, options.maxPapers ?? 25);
  const targets = papers.slice(0, limit);
  const failedPaperIds: string[] = [];
  let completed = 0;

  for (const paper of targets) {
    options.signal?.throwIfAborted();
    try {
      await indexPaperPdfPages(paper, readPdfBytes, options);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      failedPaperIds.push(paper.id);
    }
    completed += 1;
    options.onProgress?.(completed, targets.length);
  }

  const stats = getPaperLookupIndexStats(papers);
  return {
    indexedCount: stats.indexedPdfCount,
    failedPaperIds,
    stats,
  };
}

// ============================================================================
// Metadata Enrichment (`Paper` + Linked `UnifiedLiteratureRecord`)
// ============================================================================

export interface ResolvedPaperMetadata extends CitationSourceInput {
  readonly paperId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly journal?: string;
  readonly year?: number;
  readonly doi?: string;
  readonly url?: string;
  readonly volume?: string;
  readonly issue?: string;
  readonly pages?: string;
  readonly abstract?: string;
  readonly keywords?: readonly string[];
  readonly linkedRecord?: UnifiedLiteratureRecord;
}

export function normalizeDoi(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim()
    .toLowerCase();
  return cleaned || undefined;
}

function normalizeTitleKey(raw: string | undefined): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gu, "")
    .trim();
}

export function findLinkedLiteratureRecord(
  paper: Paper,
  records?: readonly UnifiedLiteratureRecord[],
): UnifiedLiteratureRecord | undefined {
  if (!records || records.length === 0) return undefined;
  if (paper.literatureRecordId) {
    const byId = records.find((rec) => rec.id === paper.literatureRecordId);
    if (byId) return byId;
  }
  const byPreviewId = records.find(
    (rec) =>
      rec.previewPaperId === paper.id ||
      rec.previewSupplementPaperIds?.includes(paper.id),
  );
  if (byPreviewId) return byPreviewId;

  const paperDoi = normalizeDoi(paper.doi);
  if (paperDoi) {
    const byDoi = records.find((rec) => normalizeDoi(rec.doi) === paperDoi);
    if (byDoi) return byDoi;
  }

  const titleKey = normalizeTitleKey(paper.title);
  if (titleKey.length >= 8) {
    const byTitle = records.find(
      (rec) => normalizeTitleKey(rec.title) === titleKey,
    );
    if (byTitle) return byTitle;
  }
  return undefined;
}

function inferYearFromText(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const match = text.match(/\b(19[7-9]\d|20[0-3]\d)\b/);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) ? parsed : undefined;
}

export function resolvePaperMetadata(
  paper: Paper,
  records?: readonly UnifiedLiteratureRecord[],
): ResolvedPaperMetadata {
  const linked = findLinkedLiteratureRecord(paper, records);
  const authors =
    paper.authors && paper.authors.length > 0
      ? paper.authors.map((a) => a.trim()).filter(Boolean)
      : linked?.authors?.map((a) => a.trim()).filter(Boolean) ?? [];
  const journal =
    paper.journal?.trim() || linked?.journal?.trim() || undefined;
  const year =
    (typeof paper.year === "number" && paper.year > 1500
      ? paper.year
      : undefined) ??
    (typeof linked?.year === "number" && linked.year > 1500
      ? linked.year
      : undefined) ??
    inferYearFromText(paper.filename);
  const rawDoi = paper.doi?.trim() || linked?.doi?.trim() || undefined;
  const doi = rawDoi
    ? rawDoi
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
        .replace(/^doi:\s*/i, "")
        .trim() || undefined
    : undefined;

  return {
    id: paper.id,
    paperId: paper.id,
    title: paper.title?.trim() || linked?.title?.trim() || paper.filename,
    authors,
    journal,
    year,
    doi,
    url: linked?.url?.trim() || undefined,
    volume: linked?.volume?.trim() || undefined,
    issue: linked?.issue?.trim() || undefined,
    pages: linked?.pages?.trim() || undefined,
    abstract: linked?.abstract?.trim() || undefined,
    keywords: linked?.keywords,
    linkedRecord: linked,
  };
}

// ============================================================================
// Multi-Keyword & Exact Phrase Cross-Paper Passage Search (`searchAcrossPapers`)
// ============================================================================

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function parseLookupQuery(rawQuery: string): ParsedLookupQuery {
  const raw = rawQuery.trim();
  if (!raw) {
    return { raw: "", phrases: [], terms: [] };
  }

  const phrases: string[] = [];
  const quotePattern = /"([^"]+)"|“([^”]+)”/g;
  const stripped = raw.replace(quotePattern, (_full, q1?: string, q2?: string) => {
    const phrase = normalizeWhitespace(q1 ?? q2 ?? "").toLowerCase();
    if (phrase) phrases.push(phrase);
    return " ";
  });

  const terms = stripped
    .replace(/\s*\|\s*/g, "|")
    .split(/[\s,，;；]+/)
    .map((t) => t.replace(/^\|+|\|+$/g, "").trim().toLowerCase())
    .filter((t) => t.length > 0 && !phrases.includes(t));

  return {
    raw,
    phrases: [...new Set(phrases)],
    terms: [...new Set(terms)],
  };
}

interface MatchSpan {
  readonly start: number;
  readonly end: number;
  readonly token: string;
  readonly isPhrase: boolean;
}

function findTokenSpans(
  text: string,
  query: ParsedLookupQuery,
): {
  readonly spans: readonly MatchSpan[];
  readonly matchedPhrases: number;
  readonly matchedTerms: number;
} {
  if (!text) {
    return { spans: [], matchedPhrases: 0, matchedTerms: 0 };
  }
  const lower = text.toLowerCase();
  const spans: MatchSpan[] = [];
  let matchedPhrases = 0;
  let matchedTerms = 0;

  for (const phrase of query.phrases) {
    let idx = lower.indexOf(phrase);
    let found = false;
    while (idx !== -1) {
      found = true;
      spans.push({
        start: idx,
        end: idx + phrase.length,
        token: phrase,
        isPhrase: true,
      });
      idx = lower.indexOf(phrase, idx + Math.max(1, phrase.length));
    }
    if (found) matchedPhrases += 1;
  }

  for (const term of query.terms) {
    const alternatives = term
      .split("|")
      .map((alt) => alt.trim())
      .filter(Boolean);
    let found = false;
    for (const alt of alternatives) {
      let idx = lower.indexOf(alt);
      while (idx !== -1) {
        found = true;
        spans.push({
          start: idx,
          end: idx + alt.length,
          token: term,
          isPhrase: false,
        });
        idx = lower.indexOf(alt, idx + Math.max(1, alt.length));
      }
    }
    if (found) matchedTerms += 1;
  }

  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  return { spans, matchedPhrases, matchedTerms };
}

function extractInlinePageNumber(
  text: string,
  aroundIndex: number,
): number | undefined {
  const tagPattern = /\[p\.?\s*(\d{1,4})\]/gi;
  let bestPage: number | undefined;
  let bestDistance = Infinity;
  let match = tagPattern.exec(text);
  while (match !== null) {
    const page = Number(match[1]);
    if (Number.isInteger(page) && page >= 1) {
      const tagCenter = match.index + match[0].length / 2;
      const dist = Math.abs(tagCenter - aroundIndex);
      // Prefer an inline [p.X] tag within 220 characters of the match
      if (dist <= 220 && dist < bestDistance) {
        bestDistance = dist;
        bestPage = page;
      }
    }
    match = tagPattern.exec(text);
  }
  return bestPage;
}

function buildSnippetAroundBestWindow(
  text: string,
  spans: readonly MatchSpan[],
): {
  readonly snippetBefore: string;
  readonly matchedText: string;
  readonly snippetAfter: string;
  readonly bestWindowHits: number;
  readonly bestAnchorIndex: number;
  readonly tightProximity: boolean;
} {
  if (spans.length === 0) {
    const preview = text.slice(0, 160);
    return {
      snippetBefore: "",
      matchedText: preview,
      snippetAfter: text.length > 160 ? "…" : "",
      bestWindowHits: 0,
      bestAnchorIndex: 0,
      tightProximity: false,
    };
  }

  const WINDOW_CHARS = 180;
  let bestIdx = 0;
  let bestDistinctCount = 0;
  let bestTotalCount = 0;
  let bestTight = false;

  for (let i = 0; i < spans.length; i += 1) {
    const windowStart = spans[i].start;
    const windowEnd = windowStart + WINDOW_CHARS;
    const distinct = new Set<string>();
    let count = 0;
    let maxEndInTight = windowStart;
    for (let j = i; j < spans.length && spans[j].start <= windowEnd; j += 1) {
      distinct.add(spans[j].token);
      count += spans[j].isPhrase ? 2 : 1;
      if (spans[j].end - windowStart <= 85) {
        maxEndInTight = Math.max(maxEndInTight, spans[j].end);
      }
    }
    const tight = distinct.size >= 2 && maxEndInTight - windowStart <= 85;
    if (
      distinct.size > bestDistinctCount ||
      (distinct.size === bestDistinctCount && count > bestTotalCount)
    ) {
      bestIdx = i;
      bestDistinctCount = distinct.size;
      bestTotalCount = count;
      bestTight = tight;
    }
  }

  const anchor = spans[bestIdx];
  // Expand matchedText to cover tightly clustered matches (within 42 chars) for natural reading
  let matchStart = anchor.start;
  let matchEnd = anchor.end;
  for (let j = bestIdx + 1; j < spans.length; j += 1) {
    if (spans[j].start - matchEnd <= 28 && spans[j].end - matchStart <= 96) {
      matchEnd = Math.max(matchEnd, spans[j].end);
    } else {
      break;
    }
  }

  const beforeRadius = 76;
  const afterRadius = 96;
  let rawStart = Math.max(0, matchStart - beforeRadius);
  if (rawStart > 0) {
    const spaceAfter = text.indexOf(" ", rawStart);
    if (spaceAfter !== -1 && spaceAfter < matchStart - 24) {
      rawStart = spaceAfter + 1;
    }
  }
  let rawEnd = Math.min(text.length, matchEnd + afterRadius);
  if (rawEnd < text.length) {
    const spaceBefore = text.lastIndexOf(" ", rawEnd);
    if (spaceBefore > matchEnd + 24) {
      rawEnd = spaceBefore;
    }
  }

  const prefix = rawStart > 0 ? "…" : "";
  const suffix = rawEnd < text.length ? "…" : "";

  return {
    snippetBefore: prefix + text.slice(rawStart, matchStart),
    matchedText: text.slice(matchStart, matchEnd),
    snippetAfter: text.slice(matchEnd, rawEnd) + suffix,
    bestWindowHits: bestTotalCount,
    bestAnchorIndex: matchStart,
    tightProximity: bestTight,
  };
}

export function searchAcrossPapers(
  papers: readonly Paper[],
  rawQuery: string,
  filter: PaperLookupSearchFilter = {},
  literatureRecords?: readonly UnifiedLiteratureRecord[],
): PaperPassageHit[] {
  const query = parseLookupQuery(rawQuery);
  if (query.phrases.length === 0 && query.terms.length === 0) {
    return [];
  }

  const selectedIdSet =
    filter.paperIds && filter.paperIds.length > 0
      ? new Set(filter.paperIds)
      : undefined;
  const maxHitsPerPaper = Math.max(1, filter.maxHitsPerPaper ?? 6);
  const totalLimit = Math.max(1, filter.limit ?? 60);

  const allHits: PaperPassageHit[] = [];
  const linkedRecordIds = new Set<string>();

  for (const paper of papers) {
    const meta = resolvePaperMetadata(paper, literatureRecords);
    if (meta.linkedRecord) {
      linkedRecordIds.add(meta.linkedRecord.id);
    }

    if (selectedIdSet && !selectedIdSet.has(paper.id)) continue;
    if (filter.folderID && paper.folderID !== filter.folderID) continue;
    if (filter.favoritesOnly && !paper.isFavorite) continue;
    if (filter.yearFrom !== undefined) {
      if (meta.year === undefined || meta.year < filter.yearFrom) continue;
    }
    if (filter.yearTo !== undefined) {
      if (meta.year === undefined || meta.year > filter.yearTo) continue;
    }

    const titleLower = meta.title.toLowerCase();
    const conceptsText = (paper.analysis?.concepts ?? [])
      .map((c) => `${c.name}: ${c.definition}`)
      .join(" · ");
    const conceptsLower = conceptsText.toLowerCase();
    const metadataBagLower = [
      meta.title,
      meta.doi ?? "",
      meta.journal ?? "",
      meta.authors.join(" "),
      meta.year ? String(meta.year) : "",
      conceptsText,
      paper.analysis?.summary ?? "",
      meta.abstract ?? "",
      paper.notes ?? "",
    ]
      .join(" ")
      .toLowerCase();

    const cachedPages = getCachedPaperPages(paper) ?? [];
    const fullCorpusLower =
      cachedPages.length > 0
        ? `${metadataBagLower} ${cachedPages.map((p) => p.text.toLowerCase()).join(" ")}`
        : metadataBagLower;

    // Require every exact quoted phrase and every query term (or any `|` synonym in that term) to appear somewhere in this paper's corpus
    const allPhrasesInPaper = query.phrases.every((ph) =>
      fullCorpusLower.includes(ph),
    );
    const allTermsInPaper = query.terms.every((tm) =>
      tm
        .split("|")
        .map((alt) => alt.trim())
        .filter(Boolean)
        .some((alt) => fullCorpusLower.includes(alt)),
    );
    if (!allPhrasesInPaper || !allTermsInPaper) {
      continue;
    }

    const titleMatchesCount =
      query.phrases.filter((ph) => titleLower.includes(ph)).length +
      query.terms.filter((tm) => titleLower.includes(tm)).length;
    const conceptMatchesCount =
      query.phrases.filter((ph) => conceptsLower.includes(ph)).length +
      query.terms.filter((tm) => conceptsLower.includes(tm)).length;
    const paperMetaBoost =
      titleMatchesCount * 14 + conceptMatchesCount * 9;

    const paperHits: PaperPassageHit[] = [];

    const evaluatePassage = (
      rawText: string,
      sourceKind: PaperPassageSourceKind,
      explicitPageNumber: number | undefined,
      sourceBoost: number,
    ) => {
      const normalized = normalizeWhitespace(rawText);
      if (!normalized) return;
      const { spans, matchedPhrases, matchedTerms } = findTokenSpans(
        normalized,
        query,
      );
      if (spans.length === 0) return;
      // If exact phrases were requested, the passage itself must contain all exact phrases
      if (query.phrases.length > 0 && matchedPhrases < query.phrases.length) {
        return;
      }

      const snippet = buildSnippetAroundBestWindow(normalized, spans);
      const resolvedPage =
        explicitPageNumber ??
        extractInlinePageNumber(normalized, snippet.bestAnchorIndex);

      const fullTermCoverage =
        query.terms.length > 0 && matchedTerms === query.terms.length;
      const score =
        Math.min(48, spans.length * 6) +
        snippet.bestWindowHits * 8 +
        matchedPhrases * 35 +
        matchedTerms * 12 +
        (fullTermCoverage ? 26 : 0) +
        (snippet.tightProximity ? 15 : 0) +
        sourceBoost +
        paperMetaBoost;

      paperHits.push({
        paperId: paper.id,
        paperTitle: meta.title,
        doi: meta.doi,
        year: meta.year,
        journal: meta.journal,
        authors: meta.authors,
        folderID: paper.folderID,
        isFavorite: paper.isFavorite,
        sourceKind,
        ...(resolvedPage !== undefined ? { pageNumber: resolvedPage } : {}),
        snippetBefore: snippet.snippetBefore,
        matchedText: snippet.matchedText,
        snippetAfter: snippet.snippetAfter,
        score,
      });
    };

    // 1. Per-page cached PDF verbatim text
    for (const page of cachedPages) {
      const isFirstPageAbstractBoost = page.pageNumber === 1 ? 6 : 0;
      evaluatePassage(
        page.text,
        "pdf-page",
        page.pageNumber,
        18 + isFirstPageAbstractBoost,
      );
    }

    // 2. Analysis summary, concepts, and figures
    const analysisBlocks: string[] = [];
    if (paper.analysis?.summary) analysisBlocks.push(paper.analysis.summary);
    if (conceptsText) analysisBlocks.push(conceptsText);
    if (paper.analysis?.figures) analysisBlocks.push(paper.analysis.figures);
    if (analysisBlocks.length > 0) {
      evaluatePassage(analysisBlocks.join(" — "), "analysis", undefined, 14);
    } else if (meta.abstract) {
      evaluatePassage(meta.abstract, "analysis", 1, 12);
    }

    // 3. User research notes on the paper
    if (paper.notes?.trim()) {
      evaluatePassage(paper.notes, "notes", undefined, 10);
    }

    // 4. Title / DOI / Author / Journal metadata match fallback if no body passage matched
    if (paperHits.length === 0) {
      const metaHeader = [
        meta.title,
        meta.authors.join(", "),
        meta.journal,
        meta.year ? String(meta.year) : undefined,
        meta.doi ? `DOI: ${meta.doi}` : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      evaluatePassage(
        metaHeader,
        cachedPages.length > 0 ? "pdf-page" : "analysis",
        cachedPages.length > 0 ? 1 : undefined,
        8,
      );
    }

    paperHits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.pageNumber ?? 9999) - (b.pageNumber ?? 9999);
    });
    allHits.push(...paperHits.slice(0, maxHitsPerPaper));
  }

  // Optional: search unlinked LiteratureStore records when enabled
  if (filter.includeLiteratureRecords && literatureRecords?.length && !filter.folderID && !filter.favoritesOnly) {
    for (const rec of literatureRecords) {
      if (linkedRecordIds.has(rec.id)) continue;
      if (rec.previewPaperId && papers.some((p) => p.id === rec.previewPaperId)) {
        continue;
      }
      if (selectedIdSet && !selectedIdSet.has(rec.id)) continue;
      if (filter.yearFrom !== undefined && (rec.year === undefined || rec.year < filter.yearFrom)) {
        continue;
      }
      if (filter.yearTo !== undefined && (rec.year === undefined || rec.year > filter.yearTo)) {
        continue;
      }

      const corpus = normalizeWhitespace(
        [
          rec.title,
          rec.abstract,
          rec.authors.join(", "),
          rec.journal,
          rec.doi ? `DOI: ${rec.doi}` : "",
          (rec.keywords ?? []).join(", "),
        ]
          .filter(Boolean)
          .join(" · "),
      );
      const corpusLower = corpus.toLowerCase();
      if (
        !query.phrases.every((ph) => corpusLower.includes(ph)) ||
        !query.terms.every((tm) =>
          tm
            .split("|")
            .map((alt) => alt.trim())
            .filter(Boolean)
            .some((alt) => corpusLower.includes(alt)),
        )
      ) {
        continue;
      }

      const { spans, matchedPhrases, matchedTerms } = findTokenSpans(
        corpus,
        query,
      );
      if (spans.length === 0) continue;
      if (query.phrases.length > 0 && matchedPhrases < query.phrases.length) {
        continue;
      }
      const snippet = buildSnippetAroundBestWindow(corpus, spans);
      const titleLower = rec.title.toLowerCase();
      const titleBoost =
        (query.phrases.filter((ph) => titleLower.includes(ph)).length +
          query.terms.filter((tm) => titleLower.includes(tm)).length) *
        12;

      allHits.push({
        paperId: rec.previewPaperId || `lit:${rec.id}`,
        paperTitle: rec.title,
        doi: rec.doi || undefined,
        year: rec.year,
        journal: rec.journal || undefined,
        authors: rec.authors,
        sourceKind: "literature-record",
        snippetBefore: snippet.snippetBefore,
        matchedText: snippet.matchedText,
        snippetAfter: snippet.snippetAfter,
        score:
          Math.min(40, spans.length * 5) +
          snippet.bestWindowHits * 7 +
          matchedPhrases * 30 +
          matchedTerms * 10 +
          titleBoost +
          6,
      });
    }
  }

  allHits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.paperTitle.localeCompare(b.paperTitle, "zh-CN");
  });

  return allHits.slice(0, totalLimit);
}

// ============================================================================
// Deterministic Quantitative Evidence & Condition Extractor
// ============================================================================

interface MetricPatternRule {
  readonly category: DetectedMetricCategory;
  readonly regex: RegExp;
}

const METRIC_EXTRACTION_RULES: readonly MetricPatternRule[] = [
  // 1. Yield (English & Chinese) — e.g. "94.2% yield", "yield of 94.2%", "产率 94.2%", "isolated yield 88%"
  {
    category: "yield",
    regex:
      /\b(?:(?:isolated|gc|hplc|nmr|quantum)\s+)?yield(?:s)?\s*(?:of|:|=|up\s+to)?\s*\d{1,3}(?:\.\d+)?\s*%|\b\d{1,3}(?:\.\d+)?\s*%\s*(?:(?:isolated|gc|hplc|nmr|quantum)\s+)?yield\b|(?:产率|收率)(?:高达|达|为|约|:|：)?\s*\d{1,3}(?:\.\d+)?\s*%/gi,
  },
  // 2. Selectivity / ee / dr / Faradaic efficiency — e.g. "selectivity 98%", "98.5% selectivity", "96% ee", "选择性 98%"
  {
    category: "selectivity",
    regex:
      /\bselectivity\s*(?:of|:|=|up\s+to)?\s*\d{1,3}(?:\.\d+)?\s*%|\b\d{1,3}(?:\.\d+)?\s*%\s*(?:selectivity|ee|de|fe)\b|(?:选择性|对映选择性|法拉第效率)(?:高达|达|为|约|:|：)?\s*\d{1,3}(?:\.\d+)?\s*%/gi,
  },
  // 3. Conversion — e.g. "conversion 99%", "99.1% conversion", "转化率 99%"
  {
    category: "conversion",
    regex:
      /\bconversion\s*(?:of|:|=|up\s+to)?\s*\d{1,3}(?:\.\d+)?\s*%|\b\d{1,3}(?:\.\d+)?\s*%\s*conversion\b|转化率(?:高达|达|为|约|:|：)?\s*\d{1,3}(?:\.\d+)?\s*%/gi,
  },
  // 4. Combined Temperature + Time condition — e.g. "80 °C, 4 h", "80 °C for 4 h", "110 ℃, 12 h"
  {
    category: "condition",
    regex:
      /(?:-?\d{1,4}(?:\.\d+)?\s*(?:°C|℃|K))\s*(?:,|，|for|and|\/|、)\s*(?:\d{1,4}(?:\.\d+)?\s*(?:h|hr|hrs|min|mins|s|d)\b)/gi,
  },
  // 5. Fit / regression quality — e.g. "R² = 0.999", "R2 = 0.9985", "RSD = 1.2%"
  {
    category: "fit",
    regex:
      /\bR(?:²|2|\^2)\s*(?:=|≈|:)\s*0\.\d{2,6}\b|\bRSD\s*(?:=|:|of|<|≤)?\s*\d{1,2}(?:\.\d+)?\s*%/gi,
  },
  // 6. Kinetics & catalytic turnover / energy barriers — e.g. "TOF = 1250 h⁻¹", "TON = 4800", "-14.2 kcal/mol", "1.85 eV"
  {
    category: "kinetics",
    regex:
      /\b(?:TOF|TON)\s*(?:=|of|:|up\s+to)?\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:h⁻¹|h-1|s⁻¹|s-1|min⁻¹|min-1))?|[+-]?\d{1,3}(?:\.\d+)?\s*(?:kcal\/mol|kcal\s*mol⁻¹|kcal\s*mol-1|kJ\/mol|eV)\b/gi,
  },
  // 7. Standalone experimental parameters (temperature, catalyst loading, concentration, wavelength)
  {
    category: "condition",
    regex:
      /(?:-?\d{1,4}(?:\.\d+)?\s*(?:°C|℃)\b)|\b\d{1,4}(?:\.\d+)?\s*(?:mol\s*%|wt\s*%|equiv\.?|mM|μM|uM|mmol\/L|mg\/mL|MPa|nm)\b/g,
  },
];

export function extractQuantitativeMetricsFromSegments(
  segments: ReadonlyArray<{ readonly text: string; readonly pageNumber?: number }>,
  maxMetrics = 10,
): DetectedMetricEvidence[] {
  const seenNormalized = new Set<string>();
  const collected: DetectedMetricEvidence[] = [];

  for (const segment of segments) {
    const rawText = segment.text;
    if (!rawText) continue;

    for (const rule of METRIC_EXTRACTION_RULES) {
      const regex = new RegExp(rule.regex.source, rule.regex.flags);
      let match = regex.exec(rawText);
      while (match !== null) {
        const verbatim = rawText
          .slice(match.index, match.index + match[0].length)
          .replace(/\s+/g, " ")
          .trim();
        if (verbatim) {
          const dedupeKey = verbatim.toLowerCase().replace(/\s+/g, "");
          // Skip if an already captured longer expression already contains this exact fragment (e.g. "80 °C" inside "80 °C, 4 h")
          const subsumed = collected.some((existing) =>
            existing.expression
              .toLowerCase()
              .replace(/\s+/g, "")
              .includes(dedupeKey),
          );
          if (!seenNormalized.has(dedupeKey) && !subsumed) {
            seenNormalized.add(dedupeKey);
            const pageNumber =
              segment.pageNumber ??
              extractInlinePageNumber(rawText, match.index);
            collected.push({
              category: rule.category,
              expression: verbatim,
              ...(pageNumber !== undefined ? { pageNumber } : {}),
              label:
                pageNumber !== undefined
                  ? `${verbatim} [p.${pageNumber}]`
                  : verbatim,
            });
          }
        }
        if (collected.length >= maxMetrics * 2) break;
        match = regex.exec(rawText);
      }
    }
  }

  const categoryPriority: Record<DetectedMetricCategory, number> = {
    yield: 1,
    selectivity: 2,
    conversion: 3,
    condition: 4,
    kinetics: 5,
    fit: 6,
    other: 7,
  };

  collected.sort((a, b) => {
    const prio = categoryPriority[a.category] - categoryPriority[b.category];
    if (prio !== 0) return prio;
    return (a.pageNumber ?? 999) - (b.pageNumber ?? 999);
  });

  return collected.slice(0, maxMetrics);
}

const DOMAIN_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "were", "was", "are",
  "have", "has", "had", "been", "into", "using", "used", "under", "over",
  "between", "through", "during", "after", "before", "their", "these", "those",
  "which", "where", "when", "while", "such", "also", "both", "each", "more",
  "most", "other", "some", "than", "then", "they", "very", "well", "show",
  "shown", "shows", "study", "studies", "results", "result", "figure", "table",
  "section", "paper", "article", "abstract", "introduction", "conclusion",
  "supplementary", "information", "supporting", "journal", "american", "chemical",
  "society", "nature", "angewandte", "chemie", "science", "acs", "rsc", "wiley",
]);

function extractFallbackConceptsFromText(
  text: string,
  maxConcepts = 5,
): string[] {
  if (!text.trim()) return [];
  const counts = new Map<string, { display: string; count: number }>();

  // Multi-character domain English words & chemical terms
  const enMatches = text.match(/\b[A-Za-z][A-Za-z0-9-]{3,24}\b/g) ?? [];
  for (const word of enMatches) {
    const lower = word.toLowerCase();
    if (DOMAIN_STOPWORDS.has(lower) || /^\d+$/.test(lower)) continue;
    const prev = counts.get(lower);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(lower, { display: word, count: 1 });
    }
  }

  // Common Chinese chemical / methodological multi-character phrases
  const zhDomainMatches =
    text.match(
      /(?:光催化|电催化|不对称催化|选择性氧化|自由基|单电子转移|过渡态|贝叶斯优化|外标法|内标法|柱层析|机理研究|量子产率|密度泛函|配体效应|底物范围|串联反应|偶联反应|氢键作用)/g,
    ) ?? [];
  for (const term of zhDomainMatches) {
    const prev = counts.get(term);
    if (prev) {
      prev.count += 2;
    } else {
      counts.set(term, { display: term, count: 2 });
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || b.display.length - a.display.length)
    .slice(0, maxConcepts)
    .map((item) => item.display);
}

function cleanMarkdownToSynopsis(markdown: string, maxChars = 240): string {
  const cleaned = markdown
    .replace(/^#+\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars).trim()}…`;
}

function extractAbstractFromFirstPages(
  pages: readonly IndexedPdfPage[],
): { readonly summary: string; readonly pageNumber: number } | undefined {
  const firstPage = pages.find((p) => p.pageNumber === 1 && p.text.trim()) ?? pages[0];
  if (!firstPage || !firstPage.text.trim()) return undefined;
  const text = firstPage.text;
  const abstractMatch = text.match(/\b(?:abstract|摘要)\b[:：.\s-]*(.{40,500})/i);
  const candidate = abstractMatch ? abstractMatch[1] : text;
  const synopsis = cleanMarkdownToSynopsis(candidate, 220);
  return {
    summary: `${synopsis} [p.${firstPage.pageNumber}]`,
    pageNumber: firstPage.pageNumber,
  };
}

function formatAuthorsShort(authors: readonly string[]): string {
  if (authors.length === 0) return "作者未标注";
  if (authors.length <= 2) return authors.join(", ");
  const hasCjk = authors.some((a) => /[\u4e00-\u9fff]/u.test(a));
  return `${authors[0]}${hasCjk ? " 等" : " et al."}`;
}

export const PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS: Readonly<
  Record<PublicAcademicSourceID, string>
> = {
  openalex: "OpenAlex",
  crossref: "Crossref",
  europepmc: "Europe PMC",
  arxiv: "arXiv",
  semanticscholar: "S2",
};

/**
 * Builds deterministic side-by-side comparison rows across 1..N selected `Paper`s,
 * retrieved `PublicLookupPaperItem`s, and optional standalone `UnifiedLiteratureRecord`s.
 */
export function buildPaperComparisonMatrix(
  papers: readonly Paper[],
  options: {
    readonly selectedPaperIds?: readonly string[];
    readonly literatureRecords?: readonly UnifiedLiteratureRecord[];
    readonly selectedLiteratureRecordIds?: readonly string[];
    readonly publicLookupItems?: readonly PublicLookupPaperItem[];
    readonly selectedPublicLookupIds?: readonly string[];
  } = {},
): PaperComparisonRow[] {
  const targetPapers =
    options.selectedPaperIds && options.selectedPaperIds.length > 0
      ? options.selectedPaperIds
          .map((id) => papers.find((p) => p.id === id))
          .filter((p): p is Paper => Boolean(p))
      : options.selectedPublicLookupIds?.length
        ? []
        : [...papers];

  const rows: PaperComparisonRow[] = [];

  for (const paper of targetPapers) {
    const meta = resolvePaperMetadata(paper, options.literatureRecords);
    const cachedPages = getCachedPaperPages(paper) ?? [];

    const segments: Array<{ text: string; pageNumber?: number }> = [];
    for (const page of cachedPages) {
      segments.push({ text: page.text, pageNumber: page.pageNumber });
    }
    if (paper.analysis?.summary) {
      segments.push({ text: paper.analysis.summary });
    }
    if (paper.analysis?.figures) {
      segments.push({ text: paper.analysis.figures });
    }
    if (meta.abstract) {
      segments.push({ text: meta.abstract, pageNumber: 1 });
    }
    if (paper.notes?.trim()) {
      segments.push({ text: paper.notes });
    }

    const detectedMetricItems = extractQuantitativeMetricsFromSegments(
      segments,
      8,
    );

    const analysisConcepts = (paper.analysis?.concepts ?? [])
      .map((c) => c.name.trim())
      .filter(Boolean);
    const keyConcepts =
      analysisConcepts.length > 0
        ? analysisConcepts.slice(0, 6)
        : meta.keywords && meta.keywords.length > 0
          ? meta.keywords.slice(0, 6)
          : extractFallbackConceptsFromText(
              [
                meta.title,
                meta.abstract ?? "",
                cachedPages
                  .slice(0, 3)
                  .map((p) => p.text)
                  .join(" "),
              ].join(" "),
              5,
            );

    let coreSummary = "";
    let coreSummaryPage: number | undefined;
    if (paper.analysis?.summary?.trim()) {
      coreSummary = cleanMarkdownToSynopsis(paper.analysis.summary, 240);
      coreSummaryPage = extractInlinePageNumber(paper.analysis.summary, 0);
    } else {
      const fromPdf = extractAbstractFromFirstPages(cachedPages);
      if (fromPdf) {
        coreSummary = fromPdf.summary;
        coreSummaryPage = fromPdf.pageNumber;
      } else if (meta.abstract) {
        coreSummary = `${cleanMarkdownToSynopsis(meta.abstract, 220)} [题录摘要]`;
      } else {
        coreSummary = "暂无导读或原文摘要（建立 PDF 全文索引后自动提取 [p.1] 摘要）";
      }
    }

    // Paper.bookmarks stores 0-based page indexes
    const bookmarkPages = [...new Set(paper.bookmarks ?? [])]
      .filter((idx) => Number.isInteger(idx) && idx >= 0)
      .map((idx) => idx + 1)
      .sort((a, b) => a - b);

    const bookmarkLabel =
      bookmarkPages.length > 0
        ? `书签：${bookmarkPages.map((p) => `[p.${p}]`).join(" ")}`
        : "";
    const notesPreview = paper.notes?.trim()
      ? cleanMarkdownToSynopsis(paper.notes, 140)
      : "";
    const bookmarksAndNotes =
      [bookmarkLabel, notesPreview].filter(Boolean).join(" ｜ ") || "暂无书签与笔记";

    rows.push({
      paperId: paper.id,
      title: meta.title,
      authors: meta.authors,
      authorsLabel: formatAuthorsShort(meta.authors),
      year: meta.year,
      journal: meta.journal,
      doi: meta.doi,
      url: meta.url,
      volume: meta.volume,
      issue: meta.issue,
      pages: meta.pages,
      keyConcepts,
      detectedMetrics: detectedMetricItems.map((m) => m.label),
      detectedMetricItems,
      coreSummary,
      ...(coreSummaryPage !== undefined ? { coreSummaryPage } : {}),
      bookmarkPages,
      bookmarksAndNotes,
      indexedPageCount: cachedPages.length,
      sourceType: "paper",
    });
  }

  if (
    options.selectedLiteratureRecordIds?.length &&
    options.literatureRecords?.length
  ) {
    for (const recId of options.selectedLiteratureRecordIds) {
      const rec = options.literatureRecords.find((r) => r.id === recId);
      if (!rec) continue;
      if (rec.previewPaperId && rows.some((r) => r.paperId === rec.previewPaperId)) {
        continue;
      }
      const metrics = extractQuantitativeMetricsFromSegments(
        rec.abstract ? [{ text: rec.abstract }] : [],
        6,
      );
      const concepts =
        rec.keywords && rec.keywords.length > 0
          ? rec.keywords.slice(0, 6)
          : extractFallbackConceptsFromText(`${rec.title} ${rec.abstract}`, 5);

      rows.push({
        paperId: rec.previewPaperId || `lit:${rec.id}`,
        title: rec.title,
        authors: rec.authors,
        authorsLabel: formatAuthorsShort(rec.authors),
        year: rec.year,
        journal: rec.journal || undefined,
        doi: rec.doi || undefined,
        url: rec.url,
        volume: rec.volume,
        issue: rec.issue,
        pages: rec.pages,
        keyConcepts: concepts,
        detectedMetrics: metrics.map((m) => m.label),
        detectedMetricItems: metrics,
        coreSummary: rec.abstract
          ? `${cleanMarkdownToSynopsis(rec.abstract, 220)} [题录摘要]`
          : "暂无题录摘要",
        bookmarkPages: [],
        bookmarksAndNotes: "仅题录（尚未导入本地 PDF）",
        indexedPageCount: 0,
        sourceType: "literature-record",
      });
    }
  }

  // Also include selected PublicLookupPaperItem entries (from `pub:${id}` in selectedPaperIds or `selectedPublicLookupIds`)
  if (options.publicLookupItems && options.publicLookupItems.length > 0) {
    const requestedPubIds = new Set<string>([
      ...(options.selectedPublicLookupIds ?? []),
      ...(options.selectedPaperIds ?? []).flatMap((rawId) =>
        rawId.startsWith("pub:")
          ? [rawId.slice(4), rawId]
          : papers.some((p) => p.id === rawId)
            ? []
            : [rawId],
      ),
    ]);

    for (const pubItem of options.publicLookupItems) {
      if (
        requestedPubIds.size > 0 &&
        !requestedPubIds.has(pubItem.id) &&
        !requestedPubIds.has(`pub:${pubItem.id}`)
      ) {
        continue;
      }
      if (
        requestedPubIds.size === 0 &&
        options.selectedPaperIds &&
        options.selectedPaperIds.length > 0
      ) {
        continue;
      }
      const normDoi = normalizeDoi(pubItem.doi);
      if (
        (pubItem.localPreviewPaperId &&
          rows.some((r) => r.paperId === pubItem.localPreviewPaperId)) ||
        (normDoi && rows.some((r) => normalizeDoi(r.doi) === normDoi))
      ) {
        continue;
      }

      const snippetTexts = pubItem.fullTextSnippets.map((s) => s.text);
      const metricSegments = [
        ...snippetTexts.map((text) => ({ text })),
        ...(pubItem.abstract ? [{ text: pubItem.abstract }] : []),
      ];
      const detectedMetricItems = extractQuantitativeMetricsFromSegments(
        metricSegments,
        6,
      );
      const keyConcepts = extractFallbackConceptsFromText(
        [pubItem.title, pubItem.abstract ?? "", ...snippetTexts].join(" "),
        5,
      );
      const primarySnippet = pubItem.fullTextSnippets.find(
        (s) => s.source === "europepmc-xml" && s.text.trim(),
      );
      const coreSummary = primarySnippet
        ? `${cleanMarkdownToSynopsis(primarySnippet.text, 220)} [Europe PMC ${primarySnippet.section}]`
        : pubItem.abstract?.trim()
          ? `${cleanMarkdownToSynopsis(pubItem.abstract, 220)} [公开接口摘要]`
          : "公开接口已核验题录（暂无公开摘要正文）";

      const sourceLabels = pubItem.matchedSources
        .map((src) => PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[src] ?? src)
        .join(" + ");
      const oaNote = pubItem.isOpenAccess ? "公开全文 OA" : "题录已核验";

      rows.push({
        paperId: pubItem.localPreviewPaperId || `pub:${pubItem.id}`,
        title: pubItem.title,
        authors: pubItem.authors,
        authorsLabel: formatAuthorsShort(pubItem.authors),
        year: pubItem.year,
        journal: pubItem.journal,
        doi: pubItem.doi,
        url:
          pubItem.url ??
          (pubItem.doi ? `https://doi.org/${pubItem.doi}` : undefined),
        volume: pubItem.volume,
        issue: pubItem.issue,
        pages: pubItem.pages,
        keyConcepts,
        detectedMetrics: detectedMetricItems.map((m) => m.label),
        detectedMetricItems,
        coreSummary,
        bookmarkPages: [],
        bookmarksAndNotes: [
          sourceLabels ? `公开源：${sourceLabels}` : undefined,
          oaNote,
          pubItem.citationCount !== undefined
            ? `被引 ${pubItem.citationCount}`
            : undefined,
        ]
          .filter(Boolean)
          .join(" ｜ "),
        indexedPageCount: 0,
        sourceType: "public-lookup",
      });
    }
  }

  return rows;
}

// ============================================================================
// Comparison Matrix & Bibliography Exporters (Markdown + UTF-8 BOM CSV)
// ============================================================================

function escapeMarkdownCell(value: string): string {
  return value
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

export function comparisonRowToCitationInput(
  row: PaperComparisonRow,
): CitationSourceInput {
  return {
    id: row.paperId,
    title: row.title,
    authors: row.authors,
    journal: row.journal,
    year: row.year,
    doi: row.doi,
    url: row.url,
    volume: row.volume,
    issue: row.issue,
    pages: row.pages,
  };
}

export function exportComparisonMatrixMarkdown(
  rows: readonly PaperComparisonRow[],
  citationStyle: CitationStyle = "gbt7714",
): string {
  const lines: string[] = [
    "# 多篇论文横向对比矩阵",
    "",
    "| # | 题名 / 年份 / 期刊 / DOI | 摘要与核心方法 | 原文定量指标与实验条件 [p.X] | 核心概念 | 书签与研究笔记 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  rows.forEach((row, index) => {
    const metaParts = [
      `**${row.title}**`,
      row.authorsLabel,
      [row.journal, row.year ? String(row.year) : undefined]
        .filter(Boolean)
        .join(", "),
      row.doi ? `DOI: ${row.doi}` : undefined,
    ].filter(Boolean);

    const metricsCell =
      row.detectedMetrics.length > 0
        ? row.detectedMetrics.join("; ")
        : "未检出原文定量数值";
    const conceptsCell =
      row.keyConcepts.length > 0 ? row.keyConcepts.join("、") : "—";

    lines.push(
      `| ${index + 1} | ${escapeMarkdownCell(metaParts.join(" · "))} | ${escapeMarkdownCell(row.coreSummary)} | ${escapeMarkdownCell(metricsCell)} | ${escapeMarkdownCell(conceptsCell)} | ${escapeMarkdownCell(row.bookmarksAndNotes)} |`,
    );
  });

  if (rows.length > 0) {
    lines.push("");
    lines.push(`## 标准参考文献（${CITATION_STYLE_LABELS[citationStyle]}）`);
    lines.push("");
    const formattedBatch = formatAcademicCitationBatch(
      rows.map(comparisonRowToCitationInput),
      citationStyle,
    );
    if (citationStyle === "bibtex" || citationStyle === "ris") {
      lines.push(`\`\`\`${citationStyle}`);
      lines.push(formattedBatch);
      lines.push("```");
    } else {
      lines.push(formattedBatch);
    }
  }

  return `${lines.join("\n")}\n`;
}

function escapeCsvField(value: string): string {
  const normalized = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function exportComparisonMatrixCsv(
  rows: readonly PaperComparisonRow[],
  citationStyle: CitationStyle = "gbt7714",
): string {
  const headers = [
    "序号",
    "题名",
    "作者",
    "年份",
    "期刊",
    "DOI",
    "摘要与核心方法",
    "原文定量指标与实验条件",
    "核心概念",
    "书签与研究笔记",
    `标准引文 (${CITATION_STYLE_LABELS[citationStyle]})`,
  ];

  const csvRows: string[] = [headers.map(escapeCsvField).join(",")];

  rows.forEach((row, index) => {
    const citation = formatAcademicCitation(
      comparisonRowToCitationInput(row),
      citationStyle,
      index + 1,
    );
    const fields = [
      String(index + 1),
      row.title,
      row.authors.join("; "),
      row.year !== undefined ? String(row.year) : "",
      row.journal ?? "",
      row.doi ?? "",
      row.coreSummary,
      row.detectedMetrics.join("; "),
      row.keyConcepts.join("; "),
      row.bookmarksAndNotes,
      citation,
    ];
    csvRows.push(fields.map(escapeCsvField).join(","));
  });

  // Prepend UTF-8 BOM for direct Excel compatibility on Windows
  return `\uFEFF${csvRows.join("\r\n")}\r\n`;
}

// ============================================================================
// Autonomous Public Academic Multi-Query Planner, Direct Fetch Fallback & Synthesis
// ============================================================================

export type PublicLiteratureCapableAPI = Partial<LiteratureAPI> & {
  publicLookup?: (
    request: PublicPaperLookupRequest,
  ) => Promise<PublicPaperLookupResponse>;
  publicFetchPdf?: (
    request: PublicPaperFetchPdfRequest,
  ) => Promise<PublicPaperFetchPdfResult>;
};

const STANDALONE_DOI_REGEX =
  /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)$/i;

export function extractStandaloneDoi(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/[.,;，。；]+$/, "");
  const match = trimmed.match(STANDALONE_DOI_REGEX);
  return match?.[1] ? match[1].trim() : undefined;
}

const ZH_TO_ACADEMIC_EN_LEXICON: ReadonlyArray<readonly [RegExp, string]> = [
  [/选择性氧化/g, "selective oxidation"],
  [/需氧氧化|有氧氧化/g, "aerobic oxidation"],
  [/光催化还原|光致还原|光还原/g, "photocatalytic reduction"],
  [/光催化|可见光催化/g, "photocatalysis"],
  [/光氧化还原/g, "photoredox catalysis"],
  [/电催化|电化学氧化|电化学还原/g, "electrocatalysis"],
  [/不对称催化|手性催化/g, "asymmetric catalysis"],
  [/多相催化|异相催化/g, "heterogeneous catalysis"],
  [/均相催化/g, "homogeneous catalysis"],
  [/单原子催化/g, "single-atom catalyst"],
  [/催化剂体系|催化体系|催化剂/g, "catalyst"],
  [/配体效应|配体/g, "ligand"],
  [/自由基中间体|自由基/g, "radical"],
  [/羰基自由基|频哪醇/g, "ketyl radical"],
  [/单电子转移/g, "single electron transfer"],
  [/反应机理|作用机理|机理/g, "reaction mechanism"],
  [/动力学/g, "kinetics"],
  [/过渡态/g, "transition state"],
  [/密度泛函理论|密度泛函|第一性原理/g, "DFT calculation"],
  [/分子动力学/g, "molecular dynamics"],
  [/波函数/g, "wavefunction"],
  [/二苯甲酮/g, "benzophenone"],
  [/二苯甲醇/g, "benzhydrol"],
  [/5-羟甲基糠醛|羟甲基糠醛/g, "5-hydroxymethylfurfural HMF"],
  [/2,5-呋喃二甲醛|呋喃二甲醛/g, "2,5-diformylfuran DFF"],
  [/贝叶斯优化/g, "Bayesian optimization"],
  [/多目标优化/g, "multi-objective optimization"],
  [/条件优化|反应优化/g, "reaction condition optimization"],
  [/实验设计|因子设计/g, "design of experiments"],
  [/高效液相色谱|液相色谱|外标定量|外标法/g, "HPLC quantification"],
  [/柱层析|分离纯化/g, "column chromatography purification"],
  [/钙钛矿/g, "perovskite"],
  [/固态电解质/g, "solid-state electrolyte"],
  [/锂离子电池|锂电池/g, "lithium-ion battery"],
  [/金属有机框架/g, "metal-organic framework MOF"],
  [/共价有机框架/g, "covalent organic framework COF"],
  [/机器学习势|神经网络势/g, "machine learning interatomic potential"],
  [/机器学习/g, "machine learning"],
  [/图神经网络/g, "graph neural network"],
  [/大语言模型/g, "large language model"],
  [/晶体结构/g, "crystal structure"],
  [/产率|收率/g, "yield"],
  [/选择性/g, "selectivity"],
  [/转化率/g, "conversion"],
  [/合成|制备/g, "synthesis"],
  [/表征/g, "characterization"],
  [/最新进展|研究进展|综述/g, "recent advances review"],
];

function stripConversationalLookupFiller(raw: string): string {
  return raw
    .replace(
      /^(?:请帮我|帮我|请|麻烦)?(?:全网)?(?:查阅|检索|搜索|查找|调研|看看|找一下|查一下)\s*(?:关于|有关)?/u,
      "",
    )
    .replace(/(?:方面的|相关的)?(?:最新)?(?:学术论文|研究论文|论文|文献|文章|资料)[。！？!?]*$/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function dedupeQueryWords(phrase: string, maxWords?: number): string {
  const words = phrase
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
    if (maxWords !== undefined && out.length >= maxWords) break;
  }
  return out.join(" ");
}

function dedupeQueries(candidates: readonly string[], maxCount = 3): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const cleaned = dedupeQueryWords(raw);
    if (cleaned.length < 2) continue;
    const bounded = cleaned.length > 160 ? cleaned.slice(0, 160).trim() : cleaned;
    const key = bounded.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(bounded);
    if (out.length >= maxCount) break;
  }
  return out;
}

/**
 * Checks whether the active AI provider has a usable credential (or is local `ollama`)
 * without triggering an unhandled `ai:generate` IPC error in main process when unconfigured.
 */
export async function hasConfiguredAiProvider(
  provider?: string,
): Promise<boolean> {
  if (typeof window === "undefined") return true;
  const credApi = window.illuminate?.credentials;
  if (!credApi || typeof credApi.read !== "function") {
    return true;
  }
  const activeProvider = (provider ?? "deepseek") as Parameters<
    typeof credApi.read
  >[0];
  if (activeProvider === "ollama") return true;
  try {
    const savedKey = await credApi.read(activeProvider);
    return typeof savedKey === "string" && savedKey.trim().length > 0;
  } catch {
    return false;
  }
}

export function planDeterministicLookupQueries(goal: string): {
  queries: string[];
  strategyNote: string;
  usedAI: false;
} {
  const trimmed = goal.trim();
  if (!trimmed) {
    return {
      queries: [],
      strategyNote: "请输入研究课题、科学问题、关键词或 DOI。",
      usedAI: false,
    };
  }

  const standaloneDoi = extractStandaloneDoi(trimmed);
  if (standaloneDoi) {
    return {
      queries: [standaloneDoi],
      strategyNote:
        "识别到精确 DOI 标识符，直接并发定位 OpenAlex / Crossref / Europe PMC 权威元数据与开放全文。",
      usedAI: false,
    };
  }

  const cleanedGoal = stripConversationalLookupFiller(trimmed) || trimmed;
  const hasCjk = /[\u4e00-\u9fff]/u.test(cleanedGoal);

  // Extract preserved ASCII chemical acronyms, formulas, catalysts & identifiers (e.g. HMF, DFF, Pd/C, CO2, Ru, MOF)
  const asciiTokens = (
    cleanedGoal.match(/\b[A-Za-z][A-Za-z0-9+/.-]{1,24}\b/g) ?? []
  ).filter((tok) => !DOMAIN_STOPWORDS.has(tok.toLowerCase()));

  const mappedEnPhrases: string[] = [];
  for (const [pattern, en] of ZH_TO_ACADEMIC_EN_LEXICON) {
    if (pattern.test(cleanedGoal)) {
      mappedEnPhrases.push(en);
    }
  }

  const uniqueEnParts: string[] = [];
  const seenToken = new Set<string>();
  for (const part of [...asciiTokens, ...mappedEnPhrases]) {
    const norm = part.toLowerCase();
    if (!seenToken.has(norm)) {
      seenToken.add(norm);
      uniqueEnParts.push(part);
    }
  }

  if (!hasCjk) {
    const baseEn = cleanedGoal;
    const hasMechanismOrMethod =
      /\b(?:mechanism|catalyst|kinetics|method|optimization|synthesis)\b/i.test(
        baseEn,
      );
    const facetQuery = hasMechanismOrMethod
      ? `${baseEn} experimental conditions selectivity`
      : `${baseEn} mechanism catalyst selectivity`;
    const reviewQuery = /\breview\b/i.test(baseEn)
      ? `${baseEn} benchmark comparison`
      : `${baseEn} review recent advances`;
    return {
      queries: dedupeQueries([baseEn, facetQuery, reviewQuery], 3),
      strategyNote:
        "离线学术检索词拆解：已按「核心课题检索式 + 机理/实验条件检索式 + 综述基准检索式」生成 3 路互补查询。",
      usedAI: false,
    };
  }

  // Bilingual Chinese + English scientific query decomposition
  const coreEn = dedupeQueryWords(
    uniqueEnParts
      .filter((p) => p !== "recent advances review")
      .slice(0, 6)
      .join(" "),
    7,
  );

  const compactZh = cleanedGoal
    .replace(/[的与及和在中学术最新进展研究制备体系方面问题]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  const candidates: string[] = [];
  if (coreEn) {
    candidates.push(coreEn);
    const hasMechInCore = /\b(?:mechanism|kinetics|dft)\b/i.test(coreEn);
    candidates.push(
      dedupeQueryWords(
        hasMechInCore
          ? `${coreEn} yield selectivity experimental`
          : `${coreEn} reaction mechanism catalyst selectivity`,
        8,
      ),
    );
    candidates.push(dedupeQueryWords(`${coreEn} review recent advances`, 8));
  }
  if (compactZh) {
    candidates.push(compactZh);
  }
  if (candidates.length < 2) {
    candidates.push(cleanedGoal);
    candidates.push(dedupeQueryWords(`${cleanedGoal} reaction mechanism review`, 8));
  }

  return {
    queries: dedupeQueries(candidates, 3),
    strategyNote:
      "离线学术双语拆解：已自动将中文科学概念扩展为国际期刊英文检索式、方法/机理专题检索式与综述检索式。",
    usedAI: false,
  };
}

/**
 * Decomposes a user's research question or topic into 2–3 complementary public academic API
 * search queries (`OpenAlex` / `Crossref` / `Europe PMC` / `arXiv` / `Semantic Scholar`).
 * Uses fast JSON-mode AI generation (`maxTokens: 450`, 8s timeout) when available and falls back
 * instantaneously to `planDeterministicLookupQueries` offline or without an API key.
 */
export async function planAutonomousLookupQueries(
  goal: string,
  ai?: Pick<IlluminateAPI["ai"], "generate">,
  provider?: string,
): Promise<{
  queries: string[];
  strategyNote: string;
  usedAI: boolean;
}> {
  const fallback = planDeterministicLookupQueries(goal);
  if (
    fallback.queries.length === 0 ||
    extractStandaloneDoi(goal) ||
    !ai ||
    typeof ai.generate !== "function" ||
    !(await hasConfiguredAiProvider(provider))
  ) {
    return fallback;
  }

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    const systemPrompt = [
      "你是学术文献检索规划专家。请将用户的科研问题拆解为 2 到 3 条互补的公开学术数据库（OpenAlex / Crossref / Europe PMC / arXiv / Semantic Scholar）检索式。",
      "要求：",
      "1. 优先使用精准的英文学术专业术语、化学式/缩写（如 HMF, DFF, Pd/C, photoredox, Bayesian optimization），不要包含多余标点或布尔括号语法；",
      "2. 第 1 条聚焦核心课题与目标体系，第 2 条聚焦催化/方法学/反应机理或定量性能指标，第 3 条聚焦综述（review）或代表性基准研究；",
      '3. 严格只输出合法 JSON 对象：{"queries":["query 1","query 2","query 3"],"strategyNote":"一句话中文拆解策略说明"}。',
    ].join("\n");

    const aiPromise = ai.generate(
      systemPrompt,
      [{ role: "user", content: goal.trim().slice(0, 600) }],
      450,
      undefined,
      "json",
    );

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(
        () => reject(new Error("AI query planner timeout")),
        8_000,
      );
    });

    const raw = await Promise.race([aiPromise, timeoutPromise]);
    const cleanedJson = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(cleanedJson) as {
      queries?: unknown;
      strategyNote?: unknown;
    };

    if (Array.isArray(parsed.queries)) {
      const validQueries = dedupeQueries(
        parsed.queries.filter((q): q is string => typeof q === "string"),
        3,
      );
      if (validQueries.length >= 2) {
        const strategyNote =
          typeof parsed.strategyNote === "string" && parsed.strategyNote.trim()
            ? parsed.strategyNote.trim().slice(0, 200)
            : "AI 已将课题拆解为多角度互补学术检索词，并发覆盖五大公开文献库。";
        return {
          queries: validQueries,
          strategyNote,
          usedAI: true,
        };
      }
    }
  } catch {
    // Seamless fallback when AI is unconfigured, offline, or times out
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }

  return fallback;
}

export function publicLookupItemToCitationInput(
  item: PublicLookupPaperItem,
): CitationSourceInput {
  return {
    id: item.id,
    title: item.title,
    authors: item.authors,
    journal: item.journal,
    year: item.year,
    doi: item.doi,
    url: item.url ?? (item.doi ? `https://doi.org/${item.doi}` : undefined),
    volume: item.volume,
    issue: item.issue,
    pages: item.pages,
  };
}

export function findMatchingLocalPaperForLookupItem(
  item: Pick<PublicLookupPaperItem, "doi" | "title" | "localPreviewPaperId">,
  papers: readonly Paper[],
  literatureRecords?: readonly UnifiedLiteratureRecord[],
): Paper | undefined {
  if (item.localPreviewPaperId) {
    const byId = papers.find((p) => p.id === item.localPreviewPaperId);
    if (byId) return byId;
  }
  const itemDoi = normalizeDoi(item.doi);
  if (itemDoi) {
    const byDoi = papers.find((p) => {
      const meta = resolvePaperMetadata(p, literatureRecords);
      return normalizeDoi(meta.doi) === itemDoi;
    });
    if (byDoi) return byDoi;
  }
  const itemTitleKey = normalizeTitleKey(item.title);
  if (itemTitleKey.length >= 10) {
    const byTitle = papers.find((p) => {
      const meta = resolvePaperMetadata(p, literatureRecords);
      return normalizeTitleKey(meta.title) === itemTitleKey;
    });
    if (byTitle) return byTitle;
  }
  return undefined;
}

/**
 * Post-generation zero-hallucination DOI guard:
 * Scans synthesized Markdown for any `10.xxxx/...` DOI and strips/flags any DOI
 * that does not appear in the retrieved `items` allowlist.
 */
export function guardGroundedLookupDois(
  markdown: string,
  items: readonly PublicLookupPaperItem[],
): {
  readonly markdown: string;
  readonly strippedDois: readonly string[];
} {
  const allowedDois = new Set<string>();
  for (const item of items) {
    const norm = normalizeDoi(item.doi);
    if (norm) allowedDois.add(norm);
    if (item.arxivId) {
      const baseArxiv = item.arxivId.replace(/v\d+$/i, "").toLowerCase();
      allowedDois.add(`10.48550/arxiv.${baseArxiv}`);
      allowedDois.add(`10.48550/arxiv.${item.arxivId.toLowerCase()}`);
    }
  }

  const strippedDois: string[] = [];
  const doiMentionPattern =
    /(https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/gi;

  const sanitized = markdown.replace(
    doiMentionPattern,
    (fullMatch, prefix: string | undefined, rawBody: string) => {
      let cleanBody = rawBody;
      let trailing = "";

      while (cleanBody.length > 0) {
        const lastChar = cleanBody[cleanBody.length - 1]!;
        if (/[.,;:!?'"]/.test(lastChar)) {
          trailing = lastChar + trailing;
          cleanBody = cleanBody.slice(0, -1);
          continue;
        }
        if (lastChar === ")") {
          const openCount = (cleanBody.match(/\(/g) ?? []).length;
          const closeCount = (cleanBody.match(/\)/g) ?? []).length;
          if (closeCount > openCount) {
            trailing = ")" + trailing;
            cleanBody = cleanBody.slice(0, -1);
            continue;
          }
        }
        break;
      }

      const normalizedCandidate = cleanBody.toLowerCase();
      if (allowedDois.has(normalizedCandidate)) {
        return fullMatch;
      }

      strippedDois.push(cleanBody);
      void prefix;
      return `[已拦截未核验DOI]${trailing}`;
    },
  );

  return {
    markdown: sanitized,
    strippedDois,
  };
}

export function buildDeterministicPublicLookupBrief(
  goal: string,
  items: readonly PublicLookupPaperItem[],
): string {
  const cleanGoal = goal.trim() || "当前检索课题";
  if (items.length === 0) {
    return [
      `### 公开学术接口查阅结论：\`${cleanGoal}\``,
      "",
      "当前检索条件下暂未在所选公开学术库中命中直接匹配的文献条目（绝不编造任何虚假论文或 DOI）。",
      "- **建议调整**：放宽年份或取消「仅看开放全文 (OA)」限制，或尝试更凝练的英文核心术语重新查阅。",
    ].join("\n");
  }

  const topItems = items.slice(0, 10);
  const oaCount = items.filter((item) => item.isOpenAccess).length;
  const years = items
    .map((item) => item.year)
    .filter((y): y is number => typeof y === "number" && y > 1500);
  const yearRange =
    years.length >= 2
      ? `${Math.min(...years)}–${Math.max(...years)}`
      : years.length === 1
        ? `${years[0]}`
        : "年份待核";

  const activeSources = [
    ...new Set(items.flatMap((item) => item.matchedSources)),
  ].map((s) => PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[s] ?? s);

  const lines: string[] = [
    `### 论文查阅综述（基于 ${items.length} 篇真实公开文献证据）`,
    "",
    `- **检索课题**：${cleanGoal}`,
    `- **公开数据源覆盖**：${activeSources.join(" · ") || "公开学术库"} ｜ **发表跨度**：${yearRange} ｜ **开放全文 (OA)**：**${oaCount}** / ${items.length} 篇可直接提取全文或拉取 PDF`,
    "",
  ];

  const xmlSnippetEntries: Array<{
    index: number;
    item: PublicLookupPaperItem;
    snippet: PublicFullTextSnippet;
  }> = [];
  topItems.forEach((item, idx) => {
    for (const snip of item.fullTextSnippets) {
      if (snip.text.trim() && xmlSnippetEntries.length < 4) {
        xmlSnippetEntries.push({ index: idx + 1, item, snippet: snip });
        break;
      }
    }
  });

  if (xmlSnippetEntries.length > 0) {
    lines.push("#### 一、开放全文原文核心发现（Europe PMC / OA 原文段落）");
    for (const entry of xmlSnippetEntries) {
      const doiTag = entry.item.doi ? `DOI: \`${entry.item.doi}\`` : "无 DOI";
      lines.push(
        `- **[${entry.index}] ${entry.item.title}**（${entry.item.year ?? "n.d."}，${doiTag}）— *[${entry.snippet.section}]*：`,
      );
      lines.push(
        `  > ${cleanMarkdownToSynopsis(entry.snippet.text, 280)}`,
      );
    }
    lines.push("");
  }

  lines.push(
    xmlSnippetEntries.length > 0
      ? "#### 二、高相关代表性文献与引文要点"
      : "#### 一、高相关代表性文献与引文要点",
  );

  topItems.slice(0, 6).forEach((item, idx) => {
    const refNum = idx + 1;
    const authorShort = formatAuthorsShort(item.authors);
    const metaBadges = [
      authorShort,
      item.journal,
      item.year ? String(item.year) : undefined,
      item.citationCount !== undefined ? `被引 ${item.citationCount}` : undefined,
      item.isOpenAccess ? "OA 开放全文" : undefined,
      item.doi ? `DOI: ${item.doi}` : undefined,
    ]
      .filter(Boolean)
      .join(" · ");

    const metrics = extractQuantitativeMetricsFromSegments(
      [
        ...item.fullTextSnippets.map((s) => ({ text: s.text })),
        ...(item.abstract ? [{ text: item.abstract }] : []),
      ],
      4,
    );
    const synopsis = item.abstract?.trim()
      ? cleanMarkdownToSynopsis(item.abstract, 180)
      : item.fullTextSnippets[0]?.text
        ? cleanMarkdownToSynopsis(item.fullTextSnippets[0].text, 180)
        : "已核验公开题录元数据。";

    lines.push(
      `${refNum}. **[${refNum}] ${item.title}**（${metaBadges}）`,
    );
    lines.push(
      `   - **核心摘要**：${synopsis}${
        metrics.length > 0
          ? ` ｜ **检出定量证据**：\`${metrics.map((m) => m.expression).join("`, `")}\``
          : ""
      }`,
    );
  });

  lines.push("");
  lines.push(
    xmlSnippetEntries.length > 0
      ? "#### 三、建议精读与横向对比下一步"
      : "#### 二、建议精读与横向对比下一步",
  );
  const firstOaIndex = topItems.findIndex((it) => it.isOpenAccess);
  if (firstOaIndex !== -1) {
    lines.push(
      `- **一键拉取公开 PDF 精读**：文献 **[${firstOaIndex + 1}]** 等 ${oaCount} 篇具备公开 OA 全文，可点击下方卡片「公开接口取全文并精读」直接导入 \`Preview\` 阅读器逐页核查实验细节。`,
    );
  }
  lines.push(
    "- **多篇横向对比与引文导出**：点击任意文献卡片「加入对比矩阵」，即可在「多篇横向对比矩阵」与「标准引文与题录导出」标签页一键导出 `.md` / `.csv` 对比表及 `GB/T 7714` / `ACS` / `BibTeX` 参考文献。",
  );

  return lines.join("\n");
}

/**
 * Generates a grounded, cited **论文查阅综述 (Cited Lookup Brief)** strictly from the
 * top 8–12 retrieved `PublicLookupPaperItem`s, applying `guardGroundedLookupDois`
 * post-generation so 0 hallucinated DOIs can ever appear. Falls back seamlessly
 * to `buildDeterministicPublicLookupBrief` when AI is unconfigured or offline.
 */
export async function synthesizePublicLookupBrief(
  goal: string,
  items: readonly PublicLookupPaperItem[],
  ai?: Pick<IlluminateAPI["ai"], "generate">,
): Promise<{
  markdown: string;
  usedAI: boolean;
}> {
  const deterministic = buildDeterministicPublicLookupBrief(goal, items);
  if (items.length === 0 || !ai || typeof ai.generate !== "function") {
    return { markdown: deterministic, usedAI: false };
  }

  const topItems = items.slice(0, 10);
  const evidenceBlocks = topItems
    .map((item, idx) => {
      const snippetsText = item.fullTextSnippets
        .slice(0, 2)
        .map((s) => `[${s.section}] ${s.text.slice(0, 360)}`)
        .join(" | ");
      return [
        `[${idx + 1}] Title: ${item.title}`,
        `Authors: ${formatAuthorsShort(item.authors)} | Journal: ${item.journal ?? "N/A"} | Year: ${item.year ?? "n.d."} | Citations: ${item.citationCount ?? "N/A"} | OA: ${item.isOpenAccess ? "Yes" : "No"} | DOI: ${item.doi ?? "N/A"}`,
        `Abstract: ${(item.abstract ?? "无公开摘要").slice(0, 520)}`,
        ...(snippetsText ? [`OA Full-Text Snippets: ${snippetsText}`] : []),
      ].join("\n");
    })
    .join("\n\n");

  const systemPrompt = [
    "你是严谨的科研文献综述专家。你只能严格依据用户提供的真实检索文献列表 [1]..[N] 撰写中文《论文查阅综述》，绝不允许引用列表之外的任何论文，绝对严禁编造任何 DOI、年份、作者或实验数值。",
    "输出结构要求（Markdown）：",
    "1. **研究现状与主流路线归纳**（在句末使用 [1]、[2] 标注具体证据来源及年份）；",
    "2. **关键体系/机理与定量证据对比**（优先引用给定的 OA Full-Text Snippets 与摘要实测指标）；",
    "3. **代表性必读文献清单**（列出关键文献 [k] 及其真实 DOI/年份）；",
    "4. **待探索空白与精读建议**。",
  ].join("\n");

  const userPrompt = [
    `查阅课题：${goal.trim()}`,
    "",
    `以下是从五大公开学术接口检索并去重后的 ${topItems.length} 篇真实文献证据：`,
    "",
    evidenceBlocks,
  ].join("\n");

  try {
    const generated = await ai.generate(
      systemPrompt,
      [{ role: "user", content: userPrompt }],
      1_800,
    );
    const trimmed = generated.trim();
    if (!trimmed) {
      return { markdown: deterministic, usedAI: false };
    }
    const guarded = guardGroundedLookupDois(trimmed, topItems);
    return {
      markdown: guarded.markdown,
      usedAI: true,
    };
  } catch {
    return {
      markdown: deterministic,
      usedAI: false,
    };
  }
}

// ============================================================================
// Browser-Compatible Direct Public API Fetch Fallback (for Web Preview & Tests)
// ============================================================================

function reconstructOpenAlexAbstract(
  inverted: Record<string, unknown> | undefined | null,
): string | undefined {
  if (!inverted || typeof inverted !== "object") return undefined;
  const positioned: Array<[number, string]> = [];
  for (const [word, indices] of Object.entries(inverted)) {
    if (!Array.isArray(indices)) continue;
    for (const pos of indices) {
      if (typeof pos === "number" && Number.isInteger(pos) && pos >= 0) {
        positioned.push([pos, word]);
      }
    }
  }
  if (positioned.length === 0) return undefined;
  positioned.sort((a, b) => a[0] - b[0]);
  return positioned.map(([, w]) => w).join(" ").replace(/\s+/g, " ").trim() || undefined;
}

function stripXmlAndHtmlTags(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/<jats:title[^>]*>[\s\S]*?<\/jats:title>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractEuropePmcJatsSnippets(
  xml: string,
  queryTerms: readonly string[],
  maxSnippets = 3,
): PublicFullTextSnippet[] {
  if (!xml || !xml.includes("<body")) return [];
  const bodyMatch = xml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyXml = bodyMatch ? bodyMatch[1]! : xml;

  const secRegex = /<sec[^>]*>([\s\S]*?)<\/sec>/gi;
  const candidates: Array<{
    section: string;
    text: string;
    score: number;
  }> = [];

  let secMatch = secRegex.exec(bodyXml);
  while (secMatch !== null) {
    const block = secMatch[1] ?? "";
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const sectionTitle = stripXmlAndHtmlTags(titleMatch?.[1]) || "Body";
    const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    let pMatch = pRegex.exec(block);
    while (pMatch !== null) {
      const para = stripXmlAndHtmlTags(pMatch[1]);
      if (para.length >= 60) {
        const lower = para.toLowerCase();
        const secLower = sectionTitle.toLowerCase();
        const termHits = queryTerms.filter((t) => lower.includes(t)).length;
        const highValueSec =
          /method|experimental|result|discussion|cataly|procedure|conclusion/i.test(
            secLower,
          )
            ? 2
            : 0;
        const hasNumbers = /\d+(?:\.\d+)?\s*(?:%|°C|℃|h|mM|mol|eV|kcal)/i.test(
          para,
        )
          ? 2
          : 0;
        candidates.push({
          section: sectionTitle.slice(0, 48),
          text: para.length > 420 ? `${para.slice(0, 420).trim()}…` : para,
          score: termHits * 3 + highValueSec + hasNumbers,
        });
      }
      pMatch = pRegex.exec(block);
    }
    secMatch = secRegex.exec(bodyXml);
  }

  candidates.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: PublicFullTextSnippet[] = [];
  for (const cand of candidates) {
    const key = cand.text.slice(0, 80).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      section: cand.section,
      text: cand.text,
      source: "europepmc-xml",
    });
    if (out.length >= maxSnippets) break;
  }
  return out;
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  timeoutMs = 9_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      method: "GET",
      credentials: "omit",
      signal: controller.signal,
      headers: { Accept: "application/json, application/xml, text/xml, */*" },
    });
  } finally {
    clearTimeout(timer);
  }
}

interface RawPartialPaper {
  source: PublicAcademicSourceID;
  query: string;
  title: string;
  authors: string[];
  year?: number;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  pmcid?: string;
  pmid?: string;
  arxivId?: string;
  url?: string;
  openAccessPdfUrl?: string;
  isOpenAccess: boolean;
  isPreprint?: boolean;
  citationCount?: number;
  abstract?: string;
  fullTextSnippets?: PublicFullTextSnippet[];
}

async function querySinglePublicSourceBrowser(
  source: PublicAcademicSourceID,
  query: string,
  perSourceLimit: number,
  fetchFn: typeof fetch,
): Promise<{
  items: RawPartialPaper[];
  trace: PublicSourceTraceEntry;
}> {
  const t0 = Date.now();
  const standaloneDoi = extractStandaloneDoi(query);

  try {
    if (source === "openalex") {
      const url = standaloneDoi
        ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(standaloneDoi)}`
        : `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${perSourceLimit}`;
      const res = await fetchWithTimeout(fetchFn, url);
      if (res.status === 429) {
        return {
          items: [],
          trace: { source, query, status: "rate_limited", count: 0, durationMs: Date.now() - t0, message: "HTTP 429" },
        };
      }
      if (!res.ok) {
        return {
          items: [],
          trace: { source, query, status: "error", count: 0, durationMs: Date.now() - t0, message: `HTTP ${res.status}` },
        };
      }
      const data = (await res.json()) as Record<string, unknown>;
      const works = Array.isArray(data.results)
        ? (data.results as Record<string, unknown>[])
        : data.id
          ? [data]
          : [];
      const items: RawPartialPaper[] = [];
      for (const w of works) {
        const title = String(w.display_name ?? w.title ?? "").trim();
        if (!title) continue;
        const doi = normalizeDoi(typeof w.doi === "string" ? w.doi : undefined);
        const authorships = Array.isArray(w.authorships) ? (w.authorships as Array<Record<string, unknown>>) : [];
        const authors = authorships
          .map((a) => String((a.author as Record<string, unknown> | undefined)?.display_name ?? "").trim())
          .filter(Boolean);
        const primaryLoc = w.primary_location as Record<string, unknown> | undefined;
        const srcObj = primaryLoc?.source as Record<string, unknown> | undefined;
        const biblio = w.biblio as Record<string, unknown> | undefined;
        const oaObj = w.open_access as Record<string, unknown> | undefined;
        const bestOa = w.best_oa_location as Record<string, unknown> | undefined;
        const idsObj = w.ids as Record<string, unknown> | undefined;
        const firstPage = typeof biblio?.first_page === "string" ? biblio.first_page : "";
        const lastPage = typeof biblio?.last_page === "string" ? biblio.last_page : "";
        const pdfCandidate =
          typeof bestOa?.pdf_url === "string" && bestOa.pdf_url.startsWith("https://")
            ? bestOa.pdf_url
            : undefined;
        const rawPmc = typeof idsObj?.pmcid === "string" ? idsObj.pmcid : "";
        const pmcidMatch = rawPmc.match(/(PMC\d+)/i);
        const abstract = reconstructOpenAlexAbstract(
          w.abstract_inverted_index as Record<string, unknown> | undefined,
        );

        items.push({
          source,
          query,
          title,
          authors,
          year: typeof w.publication_year === "number" ? w.publication_year : undefined,
          journal: typeof srcObj?.display_name === "string" ? srcObj.display_name : undefined,
          volume: typeof biblio?.volume === "string" ? biblio.volume : undefined,
          issue: typeof biblio?.issue === "string" ? biblio.issue : undefined,
          pages: firstPage ? (lastPage && lastPage !== firstPage ? `${firstPage}-${lastPage}` : firstPage) : undefined,
          doi,
          pmcid: pmcidMatch ? pmcidMatch[1]!.toUpperCase() : undefined,
          url: doi ? `https://doi.org/${doi}` : typeof w.id === "string" ? w.id : undefined,
          openAccessPdfUrl: pdfCandidate,
          isOpenAccess: Boolean(oaObj?.is_oa || pdfCandidate),
          citationCount: typeof w.cited_by_count === "number" ? w.cited_by_count : undefined,
          abstract,
        });
      }
      return {
        items,
        trace: { source, query, status: "ok", count: items.length, durationMs: Date.now() - t0 },
      };
    }

    if (source === "crossref") {
      const url = standaloneDoi
        ? `https://api.crossref.org/works/${encodeURIComponent(standaloneDoi)}`
        : `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${perSourceLimit}`;
      const res = await fetchWithTimeout(fetchFn, url);
      if (res.status === 429) {
        return {
          items: [],
          trace: { source, query, status: "rate_limited", count: 0, durationMs: Date.now() - t0 },
        };
      }
      if (!res.ok) {
        return {
          items: [],
          trace: { source, query, status: "error", count: 0, durationMs: Date.now() - t0, message: `HTTP ${res.status}` },
        };
      }
      const data = (await res.json()) as { message?: Record<string, unknown> };
      const msg = data.message ?? {};
      const works = Array.isArray(msg.items)
        ? (msg.items as Record<string, unknown>[])
        : msg.DOI
          ? [msg]
          : [];
      const items: RawPartialPaper[] = [];
      for (const w of works) {
        const titles = Array.isArray(w.title) ? w.title : [];
        const title = stripXmlAndHtmlTags(typeof titles[0] === "string" ? titles[0] : "");
        if (!title) continue;
        const doi = normalizeDoi(typeof w.DOI === "string" ? w.DOI : undefined);
        const rawAuthors = Array.isArray(w.author) ? (w.author as Array<Record<string, unknown>>) : [];
        const authors = rawAuthors
          .map((a) => [a.given, a.family].filter((x) => typeof x === "string" && x.trim()).join(" ").trim())
          .filter(Boolean);
        const containers = Array.isArray(w["container-title"]) ? w["container-title"] : [];
        const issued = (w.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"];
        const yearVal = issued?.[0]?.[0];
        const links = Array.isArray(w.link) ? (w.link as Array<Record<string, unknown>>) : [];
        const pdfLink = links.find(
          (l) =>
            l["content-type"] === "application/pdf" &&
            typeof l.URL === "string" &&
            l.URL.startsWith("https://"),
        );
        const abstract = stripXmlAndHtmlTags(typeof w.abstract === "string" ? w.abstract : undefined) || undefined;

        items.push({
          source,
          query,
          title,
          authors,
          year: typeof yearVal === "number" ? yearVal : undefined,
          journal: typeof containers[0] === "string" ? containers[0] : undefined,
          volume: typeof w.volume === "string" ? w.volume : undefined,
          issue: typeof w.issue === "string" ? w.issue : undefined,
          pages: typeof w.page === "string" ? w.page : undefined,
          doi,
          url: doi ? `https://doi.org/${doi}` : typeof w.URL === "string" ? w.URL : undefined,
          openAccessPdfUrl: typeof pdfLink?.URL === "string" ? pdfLink.URL : undefined,
          isOpenAccess: Boolean(pdfLink?.URL),
          citationCount: typeof w["is-referenced-by-count"] === "number" ? w["is-referenced-by-count"] : undefined,
          abstract,
        });
      }
      return {
        items,
        trace: { source, query, status: "ok", count: items.length, durationMs: Date.now() - t0 },
      };
    }

    if (source === "europepmc") {
      const epmcQuery = standaloneDoi ? `DOI:"${standaloneDoi}"` : query;
      const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(epmcQuery)}&resultType=core&format=json&pageSize=${perSourceLimit}`;
      const res = await fetchWithTimeout(fetchFn, url);
      if (!res.ok) {
        return {
          items: [],
          trace: { source, query, status: res.status === 429 ? "rate_limited" : "error", count: 0, durationMs: Date.now() - t0, message: `HTTP ${res.status}` },
        };
      }
      const data = (await res.json()) as {
        resultList?: { result?: Array<Record<string, unknown>> };
      };
      const results = data.resultList?.result ?? [];
      const items: RawPartialPaper[] = [];
      for (const r of results) {
        const title = stripXmlAndHtmlTags(typeof r.title === "string" ? r.title : "");
        if (!title) continue;
        const doi = normalizeDoi(typeof r.doi === "string" ? r.doi : undefined);
        const authorArr = (r.authorList as { author?: Array<Record<string, unknown>> } | undefined)?.author ?? [];
        const authors = authorArr
          .map((a) => String(a.fullName ?? "").trim())
          .filter(Boolean);
        const journalTitle = (
          (r.journalInfo as { journal?: { title?: string } } | undefined)?.journal?.title ??
          (typeof r.journalTitle === "string" ? r.journalTitle : undefined)
        );
        const yearNum = Number(r.pubYear);
        const pmcid =
          typeof r.pmcid === "string" && /^PMC[1-9]\d{1,11}$/i.test(r.pmcid)
            ? r.pmcid.toUpperCase()
            : undefined;
        const pmid = typeof r.pmid === "string" ? r.pmid : undefined;
        const urlEntries =
          (r.fullTextUrlList as { fullTextUrl?: Array<Record<string, unknown>> } | undefined)
            ?.fullTextUrl ?? [];
        const pdfEntry = urlEntries.find(
          (u) =>
            String(u.documentStyle ?? "").toLowerCase() === "pdf" &&
            typeof u.url === "string" &&
            u.url.startsWith("https://"),
        );
        const isOa = r.isOpenAccess === "Y" || Boolean(pmcid) || Boolean(pdfEntry);

        items.push({
          source,
          query,
          title,
          authors,
          year: Number.isInteger(yearNum) && yearNum > 1500 ? yearNum : undefined,
          journal: journalTitle,
          doi,
          pmcid,
          pmid,
          url: doi
            ? `https://doi.org/${doi}`
            : pmcid
              ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
              : undefined,
          openAccessPdfUrl:
            typeof pdfEntry?.url === "string"
              ? pdfEntry.url
              : pmcid
                ? `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`
                : undefined,
          isOpenAccess: isOa,
          citationCount: typeof r.citedByCount === "number" ? r.citedByCount : undefined,
          abstract: stripXmlAndHtmlTags(typeof r.abstractText === "string" ? r.abstractText : undefined) || undefined,
        });
      }
      return {
        items,
        trace: { source, query, status: "ok", count: items.length, durationMs: Date.now() - t0 },
      };
    }

    if (source === "arxiv") {
      const asciiTerms = (query.match(/[A-Za-z][A-Za-z0-9+-]{1,30}/g) ?? [])
        .map((t) => t.replace(/^[+-]+|[+-]+$/g, ""))
        .filter((t) => t.length >= 2 && !DOMAIN_STOPWORDS.has(t.toLowerCase()));
      const uniqueAscii = [...new Set(asciiTerms.map((t) => t.toLowerCase()))];
      if (uniqueAscii.length === 0) {
        return {
          items: [],
          trace: { source, query, status: "ok", count: 0, durationMs: 0, message: "已由英文检索式覆盖" },
        };
      }
      const luceneExpr = uniqueAscii.slice(0, 4).map((t) => `all:${t}`).join(" AND ");
      const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(luceneExpr)}&start=0&max_results=${perSourceLimit}`;
      const res = await fetchWithTimeout(fetchFn, url);
      if (!res.ok) {
        return {
          items: [],
          trace: { source, query, status: res.status === 429 ? "rate_limited" : "error", count: 0, durationMs: Date.now() - t0, message: `HTTP ${res.status}` },
        };
      }
      const xml = await res.text();
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
      const items: RawPartialPaper[] = [];
      let m = entryRegex.exec(xml);
      while (m !== null) {
        const block = m[1] ?? "";
        const idRaw = block.match(/<id>([\s\S]*?)<\/id>/i)?.[1]?.trim() ?? "";
        const arxivMatch = idRaw.match(/arxiv\.org\/abs\/(\d{4}\.\d{4,5}(?:v\d+)?)/i);
        const arxivId = arxivMatch?.[1];
        const title = stripXmlAndHtmlTags(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1]);
        if (title) {
          const summary = stripXmlAndHtmlTags(block.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1]);
          const published = block.match(/<published>(\d{4})-/i)?.[1];
          const explicitDoi = normalizeDoi(
            block.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/i)?.[1],
          );
          const baseArxiv = arxivId ? arxivId.replace(/v\d+$/i, "") : undefined;
          const doi = explicitDoi ?? (baseArxiv ? `10.48550/arxiv.${baseArxiv}` : undefined);
          const authors: string[] = [];
          const authRegex = /<author>\s*<name>([\s\S]*?)<\/name>/gi;
          let am = authRegex.exec(block);
          while (am !== null) {
            const name = stripXmlAndHtmlTags(am[1]);
            if (name) authors.push(name);
            am = authRegex.exec(block);
          }

          items.push({
            source,
            query,
            title,
            authors,
            year: published ? Number(published) : undefined,
            journal: "arXiv Preprint",
            doi,
            arxivId,
            url: arxivId ? `https://arxiv.org/abs/${arxivId}` : idRaw || undefined,
            openAccessPdfUrl: arxivId ? `https://arxiv.org/pdf/${arxivId}` : undefined,
            isOpenAccess: true,
            isPreprint: true,
            abstract: summary || undefined,
          });
        }
        m = entryRegex.exec(xml);
      }
      return {
        items,
        trace: { source, query, status: "ok", count: items.length, durationMs: Date.now() - t0 },
      };
    }

    // Semantic Scholar
    const s2Url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${perSourceLimit}&fields=title,abstract,year,venue,authors,citationCount,isOpenAccess,openAccessPdf,externalIds`;
    const s2Res = await fetchWithTimeout(fetchFn, s2Url);
    if (s2Res.status === 429 || s2Res.status >= 500) {
      return {
        items: [],
        trace: {
          source,
          query,
          status: "rate_limited",
          count: 0,
          durationMs: Date.now() - t0,
          message: `HTTP ${s2Res.status}`,
        },
      };
    }
    if (!s2Res.ok) {
      return {
        items: [],
        trace: {
          source,
          query,
          status: "error",
          count: 0,
          durationMs: Date.now() - t0,
          message: `HTTP ${s2Res.status}`,
        },
      };
    }
    const s2Data = (await s2Res.json()) as {
      data?: Array<Record<string, unknown>>;
    };
    const items: RawPartialPaper[] = [];
    for (const p of s2Data.data ?? []) {
      const title = String(p.title ?? "").trim();
      if (!title) continue;
      const extIds = (p.externalIds as Record<string, unknown> | undefined) ?? {};
      const doi = normalizeDoi(typeof extIds.DOI === "string" ? extIds.DOI : undefined);
      const arxivId = typeof extIds.ArXiv === "string" ? extIds.ArXiv : undefined;
      const oaPdf = (p.openAccessPdf as { url?: string } | undefined)?.url;
      const rawAuthors = Array.isArray(p.authors) ? (p.authors as Array<Record<string, unknown>>) : [];

      items.push({
        source,
        query,
        title,
        authors: rawAuthors.map((a) => String(a.name ?? "").trim()).filter(Boolean),
        year: typeof p.year === "number" ? p.year : undefined,
        journal: typeof p.venue === "string" && p.venue.trim() ? p.venue.trim() : undefined,
        doi,
        arxivId,
        url: doi ? `https://doi.org/${doi}` : undefined,
        openAccessPdfUrl:
          typeof oaPdf === "string" && oaPdf.startsWith("https://") ? oaPdf : undefined,
        isOpenAccess: Boolean(p.isOpenAccess || oaPdf),
        citationCount: typeof p.citationCount === "number" ? p.citationCount : undefined,
        abstract: typeof p.abstract === "string" && p.abstract.trim() ? p.abstract.trim() : undefined,
      });
    }
    return {
      items,
      trace: { source, query, status: "ok", count: items.length, durationMs: Date.now() - t0 },
    };
  } catch (cause) {
    const isAbort =
      cause instanceof Error &&
      (cause.name === "AbortError" || /timeout|abort/i.test(cause.message));
    return {
      items: [],
      trace: {
        source,
        query,
        status: isAbort ? "timeout" : "error",
        count: 0,
        durationMs: Date.now() - t0,
        message: cause instanceof Error ? cause.message : "network error",
      },
    };
  }
}

/**
 * Clean browser-compatible direct `fetch` fallback for `PublicPaperLookupRequest`
 * when Electron IPC (`window.illuminate.literature.publicLookup`) is absent
 * (e.g. browser preview mode or renderer unit test mocks).
 */
export async function browserFetchPublicPaperLookup(
  request: PublicPaperLookupRequest,
  fetchFn: typeof fetch | undefined = typeof globalThis.fetch === "function"
    ? globalThis.fetch.bind(globalThis)
    : undefined,
): Promise<PublicPaperLookupResponse> {
  const startedAt = Date.now();
  const executedQueries = dedupeQueries(
    [request.query, ...(request.expandedQueries ?? [])],
    4,
  );
  const sourcesQueried: PublicAcademicSourceID[] =
    request.sources && request.sources.length > 0
      ? [...new Set(request.sources)]
      : PUBLIC_ACADEMIC_SOURCES.map((s) => s.id);

  if (!fetchFn || executedQueries.length === 0) {
    return {
      query: request.query,
      executedQueries,
      sourcesQueried,
      items: [],
      traces: [],
      totalRawHits: 0,
      deduplicatedCount: 0,
      openAccessCount: 0,
      durationMs: Date.now() - startedAt,
    };
  }

  const perSourceLimit = Math.min(
    10,
    Math.max(4, Math.ceil((request.limit ?? 15) / Math.max(1, executedQueries.length))),
  );

  const tasks: Array<Promise<{ items: RawPartialPaper[]; trace: PublicSourceTraceEntry }>> = [];
  for (const q of executedQueries) {
    for (const src of sourcesQueried) {
      tasks.push(querySinglePublicSourceBrowser(src, q, perSourceLimit, fetchFn));
    }
  }

  const settled = await Promise.allSettled(tasks);
  const rawPartials: RawPartialPaper[] = [];
  const traces: PublicSourceTraceEntry[] = [];

  for (const res of settled) {
    if (res.status === "fulfilled") {
      rawPartials.push(...res.value.items);
      traces.push(res.value.trace);
    }
  }

  // Deduplicate & fuse by normalized DOI (primary) and normalized title (secondary)
  interface MutableFusedItem {
    id: string;
    title: string;
    authors: string[];
    year?: number;
    journal?: string;
    volume?: string;
    issue?: string;
    pages?: string;
    doi?: string;
    pmcid?: string;
    pmid?: string;
    arxivId?: string;
    url?: string;
    openAccessPdfUrl?: string;
    isOpenAccess: boolean;
    isPreprint?: boolean;
    citationCount?: number;
    abstract?: string;
    fullTextSnippets: PublicFullTextSnippet[];
    matchedSources: Set<PublicAcademicSourceID>;
    matchedQueries: Set<string>;
  }

  const fusedList: MutableFusedItem[] = [];
  const byDoi = new Map<string, MutableFusedItem>();
  const byTitle = new Map<string, MutableFusedItem>();

  for (const raw of rawPartials) {
    const doiKey = normalizeDoi(raw.doi);
    const titleKey = normalizeTitleKey(raw.title);
    const existing =
      (doiKey ? byDoi.get(doiKey) : undefined) ??
      (titleKey.length >= 10 ? byTitle.get(titleKey) : undefined);

    if (existing) {
      existing.matchedSources.add(raw.source);
      existing.matchedQueries.add(raw.query);
      if (!existing.doi && doiKey) {
        existing.doi = doiKey;
        byDoi.set(doiKey, existing);
      }
      if (raw.authors.length > existing.authors.length) existing.authors = raw.authors;
      existing.year ??= raw.year;
      if (!existing.journal || existing.journal === "arXiv Preprint") {
        existing.journal = raw.journal ?? existing.journal;
      }
      existing.volume ??= raw.volume;
      existing.issue ??= raw.issue;
      existing.pages ??= raw.pages;
      existing.pmcid ??= raw.pmcid;
      existing.pmid ??= raw.pmid;
      existing.arxivId ??= raw.arxivId;
      existing.url ??= raw.url;
      existing.openAccessPdfUrl ??= raw.openAccessPdfUrl;
      existing.isOpenAccess = existing.isOpenAccess || raw.isOpenAccess;
      if (raw.isPreprint !== undefined) {
        existing.isPreprint = Boolean(existing.isPreprint && raw.isPreprint);
      }
      if (
        raw.citationCount !== undefined &&
        (existing.citationCount === undefined || raw.citationCount > existing.citationCount)
      ) {
        existing.citationCount = raw.citationCount;
      }
      if (
        raw.abstract &&
        (!existing.abstract || raw.abstract.length > existing.abstract.length)
      ) {
        existing.abstract = raw.abstract;
      }
    } else {
      const created: MutableFusedItem = {
        id: doiKey
          ? `doi:${doiKey}`
          : raw.arxivId
            ? `arxiv:${raw.arxivId}`
            : `title:${titleKey.slice(0, 40) || fusedList.length + 1}`,
        title: raw.title,
        authors: raw.authors,
        year: raw.year,
        journal: raw.journal,
        volume: raw.volume,
        issue: raw.issue,
        pages: raw.pages,
        doi: doiKey,
        pmcid: raw.pmcid,
        pmid: raw.pmid,
        arxivId: raw.arxivId,
        url: raw.url,
        openAccessPdfUrl: raw.openAccessPdfUrl,
        isOpenAccess: raw.isOpenAccess,
        isPreprint: raw.isPreprint,
        citationCount: raw.citationCount,
        abstract: raw.abstract,
        fullTextSnippets: [...(raw.fullTextSnippets ?? [])],
        matchedSources: new Set([raw.source]),
        matchedQueries: new Set([raw.query]),
      };
      fusedList.push(created);
      if (doiKey) byDoi.set(doiKey, created);
      if (titleKey.length >= 10) byTitle.set(titleKey, created);
    }
  }

  const queryKeywords = executedQueries
    .join(" ")
    .toLowerCase()
    .split(/[\s,，;；]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !DOMAIN_STOPWORDS.has(t));

  // Fetch Europe PMC Open-Access JATS XML body snippets for top 3 OA PMCID items when requested
  if (request.includeFullTextSnippets !== false) {
    const pmcTargets = fusedList
      .filter((item) => item.pmcid && /^PMC[1-9]\d{1,11}$/i.test(item.pmcid))
      .slice(0, 3);
    await Promise.allSettled(
      pmcTargets.map(async (item) => {
        const xmlRes = await fetchWithTimeout(
          fetchFn,
          `https://www.ebi.ac.uk/europepmc/webservices/rest/${item.pmcid}/fullTextXML`,
          5_500,
        );
        if (!xmlRes.ok) return;
        const xml = await xmlRes.text();
        const snippets = extractEuropePmcJatsSnippets(xml, queryKeywords, 3);
        if (snippets.length > 0) {
          item.fullTextSnippets.push(...snippets);
        }
      }),
    );
  }

  const filtered = fusedList.filter((item) => {
    if (request.openAccessOnly && !item.isOpenAccess) return false;
    if (
      request.yearFrom !== undefined &&
      (item.year === undefined || item.year < request.yearFrom)
    ) {
      return false;
    }
    if (
      request.yearTo !== undefined &&
      (item.year === undefined || item.year > request.yearTo)
    ) {
      return false;
    }
    return true;
  });

  const scoredItems: PublicLookupPaperItem[] = filtered.map((item) => {
    const haystack = [
      item.title,
      item.abstract ?? "",
      ...item.fullTextSnippets.map((s) => s.text),
    ]
      .join(" ")
      .toLowerCase();
    const titleLower = item.title.toLowerCase();
    let keywordScore = 0;
    for (const kw of queryKeywords) {
      if (titleLower.includes(kw)) keywordScore += 12;
      else if (haystack.includes(kw)) keywordScore += 5;
    }
    const corroborationBonus = item.matchedSources.size * 10;
    const oaBonus = item.isOpenAccess ? 12 : 0;
    const snippetBonus = item.fullTextSnippets.length > 0 ? 14 : 0;
    const citationBonus = Math.min(24, Math.log10((item.citationCount ?? 0) + 1) * 8);
    const relevanceScore =
      Math.round((keywordScore + corroborationBonus + oaBonus + snippetBonus + citationBonus) * 10) /
      10;

    // Provide abstract snippet fallback if no JATS XML snippet was available
    const snippets: PublicFullTextSnippet[] =
      item.fullTextSnippets.length > 0
        ? item.fullTextSnippets
        : item.abstract
          ? [
              {
                section: "Abstract",
                text:
                  item.abstract.length > 360
                    ? `${item.abstract.slice(0, 360).trim()}…`
                    : item.abstract,
                source: item.matchedSources.has("openalex")
                  ? "openalex-abstract"
                  : "abstract",
              },
            ]
          : [];

    return {
      id: item.id,
      title: item.title,
      authors: item.authors,
      ...(item.year !== undefined ? { year: item.year } : {}),
      ...(item.journal ? { journal: item.journal } : {}),
      ...(item.volume ? { volume: item.volume } : {}),
      ...(item.issue ? { issue: item.issue } : {}),
      ...(item.pages ? { pages: item.pages } : {}),
      ...(item.doi ? { doi: item.doi } : {}),
      ...(item.pmcid ? { pmcid: item.pmcid } : {}),
      ...(item.pmid ? { pmid: item.pmid } : {}),
      ...(item.arxivId ? { arxivId: item.arxivId } : {}),
      ...(item.url ? { url: item.url } : {}),
      ...(item.openAccessPdfUrl ? { openAccessPdfUrl: item.openAccessPdfUrl } : {}),
      isOpenAccess: item.isOpenAccess,
      ...(item.isPreprint ? { isPreprint: true } : {}),
      ...(item.citationCount !== undefined ? { citationCount: item.citationCount } : {}),
      ...(item.abstract ? { abstract: item.abstract } : {}),
      fullTextSnippets: snippets,
      matchedSources: [...item.matchedSources],
      matchedQueries: [...item.matchedQueries],
      relevanceScore,
    };
  });

  scoredItems.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      (b.citationCount ?? 0) - (a.citationCount ?? 0),
  );

  const limit = Math.max(1, request.limit ?? 18);
  const finalItems = scoredItems.slice(0, limit);

  return {
    query: request.query,
    executedQueries,
    sourcesQueried,
    items: finalItems,
    traces,
    totalRawHits: rawPartials.length,
    deduplicatedCount: filtered.length,
    openAccessCount: filtered.filter((it) => it.isOpenAccess).length,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Unified renderer client for public academic paper lookup:
 * Prefers `literature.publicLookup` (`window.illuminate.literature.publicLookup`) in Electron,
 * falls back cleanly to `browserFetchPublicPaperLookup` in web preview / unit tests,
 * and cross-references local `Paper`s so already-imported PDFs link immediately.
 */
export async function runPublicPaperLookupClient(
  request: PublicPaperLookupRequest,
  options: {
    readonly literature?: PublicLiteratureCapableAPI;
    readonly localPapers?: readonly Paper[];
    readonly literatureRecords?: readonly UnifiedLiteratureRecord[];
    readonly fetchFn?: typeof fetch;
  } = {},
): Promise<PublicPaperLookupResponse> {
  const lit =
    options.literature ??
    (typeof window !== "undefined"
      ? (window.illuminate?.literature as PublicLiteratureCapableAPI | undefined)
      : undefined);

  const response =
    typeof lit?.publicLookup === "function"
      ? await lit.publicLookup(request)
      : await browserFetchPublicPaperLookup(request, options.fetchFn);

  if (!options.localPapers || options.localPapers.length === 0) {
    return response;
  }

  const enrichedItems = response.items.map((item) => {
    if (item.localPreviewPaperId) return item;
    const matchedLocal = findMatchingLocalPaperForLookupItem(
      item,
      options.localPapers!,
      options.literatureRecords,
    );
    return matchedLocal
      ? { ...item, localPreviewPaperId: matchedLocal.id }
      : item;
  });

  return {
    ...response,
    items: enrichedItems,
  };
}
