import type {
  LiteratureCitationItem,
  LiteratureCitationResponse,
  LiteratureDownloadStatus,
  LiteratureSupplementItem,
  LiteratureVerificationInfo,
  UnifiedLiteratureRecord,
} from "./types.js";

export interface CitationGraphCenterInput {
  doi?: string;
  paperId?: string;
  title: string;
  authors?: string[];
  year?: number;
  venue?: string;
  citationCount?: number;
  url?: string;
}

export interface CitationGraphNode {
  id: string;
  role: "center" | "reference" | "citing" | "bidirectional";
  doi?: string;
  paperId?: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  citationCount: number;
  referenceNumber?: number;
  source: "center" | "openalex" | "crossref" | "semantic_scholar";
  url?: string;
}

export interface CitationGraphEdge {
  id: string;
  from: string;
  to: string;
  kind: "reference" | "citing";
}

export interface RealCitationGraph {
  centerId: string;
  nodes: CitationGraphNode[];
  edges: CitationGraphEdge[];
}

const DOI_PREFIX_PATTERN = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i;
const DOI_SCHEME_PATTERN = /^doi\s*:\s*/i;
const SINGLE_DOI_BODY_PATTERN = /^10\.\d{4,9}\/[^\s"'<>]+$/i;

function createUuidV4(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === "function") {
    return randomUUID.call(globalThis.crypto);
  }
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

function stripUnmatchedTrailingClosers(value: string): string {
  let result = value;
  while (result.endsWith(")")) {
    const opens = (result.match(/\(/g) ?? []).length;
    const closes = (result.match(/\)/g) ?? []).length;
    if (closes > opens) {
      result = result.slice(0, -1);
    } else {
      break;
    }
  }
  while (result.endsWith("]")) {
    const opens = (result.match(/\[/g) ?? []).length;
    const closes = (result.match(/\]/g) ?? []).length;
    if (closes > opens) {
      result = result.slice(0, -1);
    } else {
      break;
    }
  }
  return result;
}

/**
 * Strips DOI URL/scheme prefixes and trailing punctuation while preserving original casing
 * for display, or returns `""` when empty.
 */
export function cleanDisplayDoi(raw?: string): string {
  if (typeof raw !== "string") return "";
  let cleaned = raw.trim();
  if (!cleaned) return "";

  cleaned = cleaned.replace(/^[<"']+|[>"']+$/g, "").trim();
  cleaned = cleaned.replace(DOI_PREFIX_PATTERN, "");
  cleaned = cleaned.replace(DOI_SCHEME_PATTERN, "");
  try {
    if (/%2f/i.test(cleaned)) {
      cleaned = decodeURIComponent(cleaned);
    }
  } catch {
    // Keep raw characters if percent sequence is malformed.
  }
  cleaned = cleaned.replace(/[.,;:\s]+$/g, "");
  cleaned = stripUnmatchedTrailingClosers(cleaned);
  cleaned = cleaned.replace(/[.,;:\s]+$/g, "");
  return cleaned;
}

/**
 * Normalizes a DOI for comparison and deduplication: strips `https://doi.org/`,
 * `http://dx.doi.org/`, `doi:`, trims whitespace/trailing punctuation, and lowercases.
 */
export function normalizeDoi(raw?: string): string {
  return cleanDisplayDoi(raw).toLowerCase();
}

/**
 * Detects whether a user's search string is a single DOI (`10.\d{4,9}/...`).
 * Returns the cleaned DOI (without URL/doi: prefix) or `undefined` for general search queries.
 */
export function extractDoiQuery(query: string): string | undefined {
  if (typeof query !== "string") return undefined;
  const trimmed = query.trim();
  if (!trimmed || /\s/.test(trimmed.replace(/^doi\s*:\s*/i, ""))) {
    return undefined;
  }
  const candidate = cleanDisplayDoi(trimmed);
  if (!candidate || !SINGLE_DOI_BODY_PATTERN.test(candidate)) {
    return undefined;
  }
  return candidate;
}

function stripInlineMarkup(text: string): string {
  return text
    .replace(/<jats:title[^>]*>[\s\S]*?<\/jats:title>/gi, " ")
    .replace(/<\/?(?:jats:)?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>/g, "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeComparisonTitle(title: string): string {
  return stripInlineMarkup(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normalizeFirstAuthorKey(authors: readonly string[]): string {
  const first = authors[0]?.trim().toLowerCase() ?? "";
  if (!first) return "";
  if (first.includes(",")) {
    return first
      .split(",")[0]
      .replace(/[^\p{L}\p{N}]+/gu, "")
      .trim();
  }
  const tokens = first
    .split(/\s+/)
    .map((part) => part.replace(/[^\p{L}\p{N}]+/gu, ""))
    .filter(Boolean);
  if (tokens.length === 0) return "";
  // For CJK full names (single token), return the full name; for Western names, last token is surname.
  return tokens.length === 1 ? tokens[0] : tokens[tokens.length - 1];
}

function computeTitleSimilarity(titleA: string, titleB: string): number {
  const normA = normalizeComparisonTitle(titleA);
  const normB = normalizeComparisonTitle(titleB);
  if (!normA || !normB) return 1;
  if (normA === normB) return 1;
  if (
    (normA.length >= 12 && normB.includes(normA)) ||
    (normB.length >= 12 && normA.includes(normB))
  ) {
    return 0.9;
  }

  const compactA = normA.replace(/\s+/g, "");
  const compactB = normB.replace(/\s+/g, "");
  if (compactA.length < 4 || compactB.length < 4) {
    return compactA === compactB ? 1 : 0;
  }

  const bigrams = (input: string): Map<string, number> => {
    const counts = new Map<string, number>();
    for (let index = 0; index < input.length - 1; index += 1) {
      const gram = input.slice(index, index + 2);
      counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }
    return counts;
  };

  const gramsA = bigrams(compactA);
  const gramsB = bigrams(compactB);
  let overlap = 0;
  for (const [gram, countA] of gramsA) {
    const countB = gramsB.get(gram) ?? 0;
    overlap += Math.min(countA, countB);
  }
  return (2 * overlap) / (compactA.length - 1 + (compactB.length - 1));
}

function parseExtraObject(extraRaw: unknown): Record<string, unknown> {
  if (!extraRaw) return {};
  if (typeof extraRaw === "object" && !Array.isArray(extraRaw)) {
    return extraRaw as Record<string, unknown>;
  }
  if (typeof extraRaw === "string") {
    const trimmed = extraRaw.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return {};
      }
    }
  }
  return {};
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function parseAuthors(rawAuthors: unknown): string[] {
  const collected: string[] = [];
  if (Array.isArray(rawAuthors)) {
    for (const entry of rawAuthors) {
      if (typeof entry === "string") {
        for (const piece of entry.split(/\s*[;；]\s*/)) {
          const cleaned = stripInlineMarkup(piece);
          if (cleaned) collected.push(cleaned);
        }
      } else if (entry && typeof entry === "object") {
        const named =
          nonEmptyString((entry as Record<string, unknown>).name) ??
          nonEmptyString((entry as Record<string, unknown>).author);
        if (named) {
          const cleaned = stripInlineMarkup(named);
          if (cleaned) collected.push(cleaned);
        }
      }
    }
  } else if (typeof rawAuthors === "string") {
    const trimmed = rawAuthors.trim();
    if (trimmed) {
      const separator = /[;；]/.test(trimmed)
        ? /\s*[;；]\s*/
        : /、/.test(trimmed)
          ? /\s*、\s*/
          : null;
      const parts = separator ? trimmed.split(separator) : [trimmed];
      for (const part of parts) {
        const cleaned = stripInlineMarkup(part);
        if (cleaned) collected.push(cleaned);
      }
    }
  }
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const author of collected) {
    const key = author.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(author);
    }
  }
  return unique;
}

function parseKeywords(rawKeywords: unknown): string[] | undefined {
  const items: string[] = [];
  if (Array.isArray(rawKeywords)) {
    for (const item of rawKeywords) {
      const value = nonEmptyString(item);
      if (value) items.push(stripInlineMarkup(value));
    }
  } else if (typeof rawKeywords === "string" && rawKeywords.trim()) {
    for (const piece of rawKeywords.split(/\s*[;；,，]\s*/)) {
      const cleaned = stripInlineMarkup(piece);
      if (cleaned) items.push(cleaned);
    }
  }
  const unique = uniqueStrings(items);
  return unique.length > 0 ? unique : undefined;
}

function parseYear(rawYear: unknown, publishedDate?: string): number | undefined {
  if (typeof rawYear === "number" && Number.isInteger(rawYear) && rawYear >= 1000 && rawYear <= 2100) {
    return rawYear;
  }
  if (typeof rawYear === "string") {
    const match = /\b(1\d{3}|20\d{2}|2100)\b/.exec(rawYear.trim());
    if (match) return Number(match[1]);
  }
  if (publishedDate) {
    const match = /\b(1\d{3}|20\d{2}|2100)\b/.exec(publishedDate);
    if (match) return Number(match[1]);
  }
  return undefined;
}

function parseCitationCount(raw: Record<string, unknown>, extra: Record<string, unknown>): number | undefined {
  const candidates = [
    raw.citation_count,
    raw.citationCount,
    raw.cited_by_count,
    raw.citedByCount,
    raw.cited,
    extra.citationCount,
    extra.citation_count,
    extra.citedByCount,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) {
      return Math.trunc(candidate);
    }
    if (typeof candidate === "string" && /^\d+$/.test(candidate.trim())) {
      return Number(candidate.trim());
    }
  }
  return undefined;
}

function normalizePmcid(rawPmcid: unknown): string | undefined {
  const text = nonEmptyString(rawPmcid);
  if (!text) return undefined;
  const match = /^(?:PMC)?(\d+)$/i.exec(text.replace(/^https?:\/\/[^/]+\/pmc\/articles\//i, "").replace(/\/+$/, ""));
  return match ? `PMC${match[1]}` : undefined;
}

function normalizePmid(rawPmid: unknown): string | undefined {
  const text = nonEmptyString(rawPmid);
  if (!text) return undefined;
  const cleaned = text.replace(/^PMID\s*:\s*/i, "").trim();
  return /^\d+$/.test(cleaned) ? cleaned : undefined;
}

function normalizeArxivId(rawArxiv: unknown): string | undefined {
  const text = nonEmptyString(rawArxiv);
  if (!text) return undefined;
  const cleaned = text
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "")
    .replace(/^arXiv\s*:\s*/i, "")
    .trim();
  if (/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?$/i.test(cleaned)) {
    return cleaned;
  }
  return undefined;
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function parseSources(raw: Record<string, unknown>, fallbackSource?: string): string[] {
  const list: string[] = [];
  if (Array.isArray(raw.sources)) {
    for (const item of raw.sources) {
      const s = nonEmptyString(item);
      if (s) list.push(s.toLowerCase());
    }
  } else if (typeof raw.sources === "string") {
    for (const part of raw.sources.split(",")) {
      if (part.trim()) list.push(part.trim().toLowerCase());
    }
  }
  const single = nonEmptyString(raw.source);
  if (single) list.push(single.toLowerCase());
  if (list.length === 0 && fallbackSource?.trim()) {
    list.push(fallbackSource.trim().toLowerCase());
  }
  return uniqueStrings(list);
}

/**
 * Normalizes PaperSearch snake_case (`paper_id`, `published_date`, `pdf_url`,
 * `citation_count`, semicolon-joined `authors`, JSON-encoded `extra`) and camelCase
 * records into Illuminate's `UnifiedLiteratureRecord`.
 */
export function normalizeRawPaperSearchRecord(
  raw: Record<string, unknown>,
  fallbackSource?: string,
): UnifiedLiteratureRecord {
  const now = new Date().toISOString();
  const extra = parseExtraObject(raw.extra);
  const externalIds =
    raw.externalIds && typeof raw.externalIds === "object" && !Array.isArray(raw.externalIds)
      ? (raw.externalIds as Record<string, unknown>)
      : {};

  const sources = parseSources(raw, fallbackSource);
  const primarySource = sources[0] ?? "";

  const paperId =
    nonEmptyString(raw.paper_id) ??
    nonEmptyString(raw.paperId) ??
    nonEmptyString(raw.corpusId) ??
    nonEmptyString(raw.id);

  const doi = cleanDisplayDoi(
    nonEmptyString(raw.doi) ??
      nonEmptyString(extra.doi) ??
      nonEmptyString(externalIds.DOI),
  );

  const pmid =
    normalizePmid(raw.pmid) ??
    normalizePmid(extra.pmid) ??
    normalizePmid(externalIds.PubMed) ??
    (primarySource === "pubmed" ? normalizePmid(paperId) : undefined);

  const pmcid =
    normalizePmcid(raw.pmcid) ??
    normalizePmcid(extra.pmcid) ??
    normalizePmcid(externalIds.PubMedCentral) ??
    (primarySource === "pmc" ? normalizePmcid(paperId) : undefined);

  const arxivFromDoi = /^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1];
  const arxivId =
    normalizeArxivId(raw.arxiv_id) ??
    normalizeArxivId(raw.arxivId) ??
    normalizeArxivId(extra.arxivId) ??
    normalizeArxivId(extra.arxiv_id) ??
    normalizeArxivId(externalIds.ArXiv) ??
    (primarySource === "arxiv" ? normalizeArxivId(paperId) : undefined) ??
    normalizeArxivId(arxivFromDoi);

  const cnkiId =
    nonEmptyString(raw.cnkiId) ??
    nonEmptyString(raw.cnki_id) ??
    (primarySource === "cnki" || (paperId && paperId.toLowerCase().startsWith("cnki:"))
      ? paperId
      : undefined);

  const rawTitle = nonEmptyString(raw.title) ?? nonEmptyString(extra.title) ?? "Untitled";
  const title = stripInlineMarkup(rawTitle) || "Untitled";
  const authors = parseAuthors(raw.authors ?? extra.authors);

  const rawJournalObj =
    raw.journal && typeof raw.journal === "object" && !Array.isArray(raw.journal)
      ? (raw.journal as Record<string, unknown>)
      : undefined;
  const journalRaw =
    nonEmptyString(rawJournalObj ? rawJournalObj.name : raw.journal) ??
    nonEmptyString(raw.venue) ??
    nonEmptyString(raw.publication) ??
    nonEmptyString(extra.journal) ??
    nonEmptyString(extra.venue) ??
    nonEmptyString(extra.containerTitle) ??
    "";
  const journal = stripInlineMarkup(journalRaw);

  const publishedDate =
    nonEmptyString(raw.published_date) ??
    nonEmptyString(raw.publishedDate) ??
    nonEmptyString(raw.publicationDate) ??
    nonEmptyString(raw.published);
  const year = parseYear(raw.year ?? extra.year, publishedDate);

  const volume =
    nonEmptyString(raw.volume) ??
    nonEmptyString(rawJournalObj?.volume) ??
    nonEmptyString(extra.volume);
  const issue = nonEmptyString(raw.issue) ?? nonEmptyString(extra.issue);
  const pages =
    nonEmptyString(raw.pages) ??
    nonEmptyString(rawJournalObj?.pages) ??
    nonEmptyString(extra.pages);

  const abstractText = stripInlineMarkup(
    nonEmptyString(raw.abstract) ?? nonEmptyString(extra.abstract) ?? "",
  );

  const openAccessPdfObj =
    raw.openAccessPdf && typeof raw.openAccessPdf === "object" && !Array.isArray(raw.openAccessPdf)
      ? (raw.openAccessPdf as Record<string, unknown>)
      : undefined;
  const pdfUrl =
    nonEmptyString(raw.pdf_url) ??
    nonEmptyString(raw.pdfUrl) ??
    nonEmptyString(openAccessPdfObj?.url) ??
    nonEmptyString(extra.pdfUrl) ??
    nonEmptyString(extra.pdf_url) ??
    nonEmptyString(extra.preprintUrl);

  const url =
    nonEmptyString(raw.url) ??
    nonEmptyString(extra.url) ??
    (doi ? `https://doi.org/${doi}` : undefined);

  const citationCount = parseCitationCount(raw, extra);
  const keywords = parseKeywords(raw.keywords ?? extra.keywords);

  const isPreprint =
    typeof raw.isPreprint === "boolean"
      ? raw.isPreprint
      : sources.length > 0 &&
          sources.every((src) => src === "arxiv" || src === "biorxiv" || src === "medrxiv")
        ? true
        : /^10\.48550\/arxiv\./i.test(doi)
          ? true
          : undefined;

  const existingId =
    typeof raw.recordId === "string" && raw.recordId.trim()
      ? raw.recordId.trim()
      : createUuidV4();

  return {
    id: existingId,
    doi,
    ...(pmid ? { pmid } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(cnkiId ? { cnkiId } : {}),
    ...(paperId ? { paperId } : {}),
    title,
    authors,
    journal,
    ...(year !== undefined ? { year } : {}),
    ...(publishedDate ? { publishedDate } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    abstract: abstractText,
    sources,
    ...(url ? { url } : {}),
    ...(pdfUrl ? { pdfUrl } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(keywords ? { keywords } : {}),
    supplements: [],
    downloadStatus: "none",
    ...(isPreprint !== undefined ? { isPreprint } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function computeRecordIdentityKey(
  record: Pick<
    UnifiedLiteratureRecord,
    "doi" | "title" | "authors" | "year" | "arxivId" | "cnkiId" | "paperId"
  >,
): string {
  const normDoi = normalizeDoi(record.doi);
  if (normDoi) return `doi:${normDoi}`;
  if (record.cnkiId?.trim()) return `cnki:${record.cnkiId.trim().toLowerCase()}`;
  if (record.arxivId?.trim()) {
    return `arxiv:${record.arxivId.trim().toLowerCase().replace(/v\d+$/i, "")}`;
  }
  const normTitle = normalizeComparisonTitle(record.title);
  const firstAuthor = normalizeFirstAuthorKey(record.authors);
  if (normTitle && normTitle !== "untitled") {
    return `meta:${normTitle}|${firstAuthor}|${record.year ?? ""}`;
  }
  if (record.paperId?.trim()) {
    return `pid:${record.paperId.trim().toLowerCase()}`;
  }
  return `raw:${record.title.trim().toLowerCase()}`;
}

function mergeSupplements(
  existing: readonly LiteratureSupplementItem[],
  incoming: readonly LiteratureSupplementItem[],
): LiteratureSupplementItem[] {
  if (existing.length === 0) return [...incoming];
  if (incoming.length === 0) return [...existing];

  const merged = existing.map((item) => ({ ...item }));
  const findMatchIndex = (candidate: LiteratureSupplementItem): number =>
    merged.findIndex(
      (item) =>
        (candidate.path && item.path && item.path.toLowerCase() === candidate.path.toLowerCase()) ||
        (candidate.remoteUrl &&
          item.remoteUrl &&
          item.remoteUrl === candidate.remoteUrl) ||
        item.id === candidate.id ||
        (candidate.filename &&
          item.filename.toLowerCase() === candidate.filename.toLowerCase()),
    );

  const statusRank: Record<LiteratureSupplementItem["status"], number> = {
    saved: 4,
    available: 3,
    skipped: 2,
    failed: 1,
  };

  for (const next of incoming) {
    const idx = findMatchIndex(next);
    if (idx < 0) {
      merged.push({ ...next });
      continue;
    }
    const prev = merged[idx];
    const preferStatus =
      statusRank[next.status] >= statusRank[prev.status] ? next.status : prev.status;
    merged[idx] = {
      ...prev,
      ...next,
      id: prev.id,
      label: prev.label || next.label,
      filename: prev.filename || next.filename,
      path: next.path ?? prev.path,
      remoteUrl: next.remoteUrl ?? prev.remoteUrl,
      status: preferStatus,
      size: next.size ?? prev.size,
      mimeType: next.mimeType ?? prev.mimeType,
      source: next.source ?? prev.source,
      previewPaperId: prev.previewPaperId ?? next.previewPaperId,
    };
  }

  return merged;
}

function mergeDownloadStatus(
  existingStatus: LiteratureDownloadStatus,
  incomingStatus: LiteratureDownloadStatus,
): LiteratureDownloadStatus {
  if (incomingStatus === "none") return existingStatus;
  if (existingStatus === "downloaded" && incomingStatus !== "downloaded") {
    return existingStatus;
  }
  return incomingStatus;
}

function chooseRicherAuthors(existing: string[], incoming: string[]): string[] {
  if (existing.length === 0) return [...incoming];
  if (incoming.length === 0) return [...existing];
  if (incoming.length > existing.length) return [...incoming];
  if (existing.length > incoming.length) return [...existing];
  const existingChars = existing.join("").length;
  const incomingChars = incoming.join("").length;
  return incomingChars > existingChars ? [...incoming] : [...existing];
}

function chooseJournal(
  existing: UnifiedLiteratureRecord,
  incoming: UnifiedLiteratureRecord,
): string {
  const a = existing.journal.trim();
  const b = incoming.journal.trim();
  if (!a) return b;
  if (!b) return a;
  const isPreprintVenue = (venue: string) => /^(?:arxiv|biorxiv|medrxiv)\b/i.test(venue);
  if (isPreprintVenue(a) && !isPreprintVenue(b)) return b;
  if (!isPreprintVenue(a) && isPreprintVenue(b)) return a;
  return b.length > a.length ? b : a;
}

function mergeVerification(
  existing: UnifiedLiteratureRecord,
  incoming: UnifiedLiteratureRecord,
): LiteratureVerificationInfo | undefined {
  const discrepancyNotes: string[] = [];
  const existingDoi = normalizeDoi(existing.doi);
  const incomingDoi = normalizeDoi(incoming.doi);
  const sameDoi = Boolean(existingDoi && incomingDoi && existingDoi === incomingDoi);

  if (sameDoi) {
    if (
      existing.year !== undefined &&
      incoming.year !== undefined &&
      Math.abs(existing.year - incoming.year) > 2
    ) {
      discrepancyNotes.push(
        `不同数据源的发表年份差异超过 2 年（${existing.year} vs ${incoming.year}），请人工复核`,
      );
    }

    const titleA = existing.title.trim();
    const titleB = incoming.title.trim();
    if (
      titleA &&
      titleB &&
      titleA.toLowerCase() !== "untitled" &&
      titleB.toLowerCase() !== "untitled" &&
      titleA.length >= 6 &&
      titleB.length >= 6
    ) {
      const similarity = computeTitleSimilarity(titleA, titleB);
      if (similarity < 0.35) {
        discrepancyNotes.push(
          `同一 DOI（${existing.doi || incoming.doi}）在不同数据源返回的标题不一致（“${titleA.slice(0, 60)}” vs “${titleB.slice(0, 60)}”）`,
        );
      }
    }
  }

  const prevVerified = existing.verified;
  const nextVerified = incoming.verified;

  if (!prevVerified && !nextVerified && discrepancyNotes.length === 0) {
    return undefined;
  }

  const verifiedSources = uniqueStrings([
    ...(prevVerified?.verifiedSources ?? []),
    ...(nextVerified?.verifiedSources ?? []),
  ]);
  const existingNotes = uniqueStrings(
    [prevVerified?.note ?? "", nextVerified?.note ?? "", ...discrepancyNotes].filter(Boolean),
  );
  const doubtful =
    Boolean(prevVerified?.doubtful) ||
    Boolean(nextVerified?.doubtful) ||
    discrepancyNotes.length > 0;

  return {
    doiVerified: Boolean(prevVerified?.doiVerified || nextVerified?.doiVerified),
    ...((nextVerified?.verifiedAt ?? prevVerified?.verifiedAt)
      ? { verifiedAt: nextVerified?.verifiedAt ?? prevVerified?.verifiedAt }
      : {}),
    verifiedSources,
    ...(doubtful ? { doubtful: true } : {}),
    ...(existingNotes.length > 0 ? { note: existingNotes.join("；") } : {}),
  };
}

/**
 * Merges two UnifiedLiteratureRecords representing the same work, unioning sources,
 * keeping the longest abstract, maximum citationCount, preserving downloaded PDFs,
 * Supporting Information items, Preview links, and flagging cross-source inconsistencies.
 */
export function mergeLiteratureRecords(
  existing: UnifiedLiteratureRecord | undefined,
  incoming: UnifiedLiteratureRecord,
  now = new Date().toISOString(),
): UnifiedLiteratureRecord {
  if (!existing) {
    return {
      ...incoming,
      doi: cleanDisplayDoi(incoming.doi),
      authors: [...incoming.authors],
      sources: uniqueStrings(incoming.sources.map((s) => s.toLowerCase())),
      supplements: incoming.supplements.map((s) => ({ ...s })),
      ...(incoming.keywords ? { keywords: uniqueStrings(incoming.keywords) } : {}),
      ...(incoming.previewSupplementPaperIds
        ? { previewSupplementPaperIds: uniqueStrings(incoming.previewSupplementPaperIds) }
        : {}),
      createdAt: incoming.createdAt || now,
      updatedAt: incoming.updatedAt || now,
    };
  }

  const doi = cleanDisplayDoi(existing.doi) || cleanDisplayDoi(incoming.doi);
  const sources = uniqueStrings([
    ...existing.sources.map((s) => s.toLowerCase()),
    ...incoming.sources.map((s) => s.toLowerCase()),
  ]);

  const existingAbstract = existing.abstract.trim();
  const incomingAbstract = incoming.abstract.trim();
  const abstract =
    incomingAbstract.length > existingAbstract.length ? incomingAbstract : existingAbstract;

  const citationCount =
    existing.citationCount !== undefined && incoming.citationCount !== undefined
      ? Math.max(existing.citationCount, incoming.citationCount)
      : existing.citationCount ?? incoming.citationCount;

  const existingTitle = existing.title.trim();
  const incomingTitle = incoming.title.trim();
  const title =
    !existingTitle || existingTitle.toLowerCase() === "untitled"
      ? incomingTitle || "Untitled"
      : existing.isPreprint && !incoming.isPreprint && incomingTitle && incomingTitle.toLowerCase() !== "untitled"
        ? incomingTitle
        : existingTitle;

  const authors = chooseRicherAuthors(existing.authors, incoming.authors);
  const journal = chooseJournal(existing, incoming);

  const year =
    existing.isPreprint && !incoming.isPreprint && incoming.year !== undefined
      ? incoming.year
      : existing.year ?? incoming.year;
  const publishedDate = existing.publishedDate ?? incoming.publishedDate;
  const volume = existing.volume ?? incoming.volume;
  const issue = existing.issue ?? incoming.issue;
  const pages = existing.pages ?? incoming.pages;

  const pmid = existing.pmid ?? incoming.pmid;
  const pmcid = existing.pmcid ?? incoming.pmcid;
  const arxivId = existing.arxivId ?? incoming.arxivId;
  const cnkiId = existing.cnkiId ?? incoming.cnkiId;
  const paperId = existing.paperId ?? incoming.paperId;
  const zoteroKey = existing.zoteroKey ?? incoming.zoteroKey;

  const url = existing.url ?? incoming.url ?? (doi ? `https://doi.org/${doi}` : undefined);
  const pdfUrl = existing.pdfUrl ?? incoming.pdfUrl;

  const mergedKeywords = uniqueStrings([
    ...(existing.keywords ?? []),
    ...(incoming.keywords ?? []),
  ]);

  const pdfPath = existing.pdfPath ?? incoming.pdfPath;
  const pdfSha256 = incoming.pdfSha256 ?? existing.pdfSha256;
  const supplements = mergeSupplements(existing.supplements, incoming.supplements);
  const downloadStatus = mergeDownloadStatus(existing.downloadStatus, incoming.downloadStatus);
  const downloadSource = existing.downloadSource ?? incoming.downloadSource;
  const reviewNote = incoming.reviewNote ?? existing.reviewNote;

  const isPreprint =
    existing.isPreprint === false || incoming.isPreprint === false
      ? false
      : existing.isPreprint ?? incoming.isPreprint;

  const verified = mergeVerification(existing, incoming);
  const metrics = incoming.metrics ?? existing.metrics;
  const previewPaperId = existing.previewPaperId ?? incoming.previewPaperId;
  const previewSupplementPaperIds = uniqueStrings([
    ...(existing.previewSupplementPaperIds ?? []),
    ...(incoming.previewSupplementPaperIds ?? []),
  ]);

  return {
    id: existing.id,
    doi,
    ...(pmid ? { pmid } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(cnkiId ? { cnkiId } : {}),
    ...(paperId ? { paperId } : {}),
    ...(zoteroKey ? { zoteroKey } : {}),
    title,
    authors,
    journal,
    ...(year !== undefined ? { year } : {}),
    ...(publishedDate ? { publishedDate } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    abstract,
    sources,
    ...(url ? { url } : {}),
    ...(pdfUrl ? { pdfUrl } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(mergedKeywords.length > 0 ? { keywords: mergedKeywords } : {}),
    ...(pdfPath ? { pdfPath } : {}),
    ...(pdfSha256 ? { pdfSha256 } : {}),
    supplements,
    downloadStatus,
    ...(downloadSource ? { downloadSource } : {}),
    ...(isPreprint !== undefined ? { isPreprint } : {}),
    ...(reviewNote ? { reviewNote } : {}),
    ...(verified ? { verified } : {}),
    ...(metrics ? { metrics } : {}),
    ...(previewPaperId ? { previewPaperId } : {}),
    ...(previewSupplementPaperIds.length > 0
      ? { previewSupplementPaperIds }
      : {}),
    createdAt: existing.createdAt || incoming.createdAt || now,
    updatedAt: now,
  };
}

function buildMetadataSecondaryKey(
  record: Pick<UnifiedLiteratureRecord, "title" | "authors" | "year">,
): string | undefined {
  const normTitle = normalizeComparisonTitle(record.title);
  const firstAuthor = normalizeFirstAuthorKey(record.authors);
  if (normTitle.length < 10 || normTitle === "untitled" || !firstAuthor || !record.year) {
    return undefined;
  }
  return `meta:${normTitle}|${firstAuthor}|${record.year}`;
}

/**
 * Deduplicates an ordered list of search records by normalized DOI (or normalized
 * `title + firstAuthor + year` / `arxivId` / `cnkiId` when DOI is absent).
 */
export function deduplicateSearchRecords(
  records: readonly UnifiedLiteratureRecord[],
): UnifiedLiteratureRecord[] {
  const mergedList: UnifiedLiteratureRecord[] = [];
  const primaryIndex = new Map<string, number>();
  const secondaryMetaIndex = new Map<string, number>();
  const now = new Date().toISOString();

  for (const record of records) {
    const primaryKey = computeRecordIdentityKey(record);
    const metaKey = buildMetadataSecondaryKey(record);
    const hasDoi = Boolean(normalizeDoi(record.doi));

    let matchIndex = primaryIndex.get(primaryKey);
    if (matchIndex === undefined && metaKey) {
      const candidateIdx = secondaryMetaIndex.get(metaKey);
      if (candidateIdx !== undefined) {
        const candidate = mergedList[candidateIdx];
        const candidateHasDoi = Boolean(normalizeDoi(candidate.doi));
        // Merge a DOI-less record with a DOI-bearing record if title+firstAuthor+year match,
        // but never merge two records that carry distinct non-empty DOIs.
        if (!hasDoi || !candidateHasDoi) {
          matchIndex = candidateIdx;
        }
      }
    }

    if (matchIndex === undefined) {
      const normalized = mergeLiteratureRecords(undefined, record, now);
      const idx = mergedList.length;
      mergedList.push(normalized);
      primaryIndex.set(computeRecordIdentityKey(normalized), idx);
      if (metaKey) secondaryMetaIndex.set(metaKey, idx);
      continue;
    }

    const updated = mergeLiteratureRecords(mergedList[matchIndex], record, now);
    mergedList[matchIndex] = updated;
    primaryIndex.set(computeRecordIdentityKey(updated), matchIndex);
    const updatedMetaKey = buildMetadataSecondaryKey(updated);
    if (updatedMetaKey) secondaryMetaIndex.set(updatedMetaKey, matchIndex);
  }

  return mergedList;
}

function citationNodeId(item: { doi?: string; paperId?: string; title: string; year?: number }): string {
  const normDoi = normalizeDoi(item.doi);
  if (normDoi) return `doi:${normDoi}`;
  if (item.paperId?.trim()) return `pid:${item.paperId.trim()}`;
  const normTitle = normalizeComparisonTitle(item.title);
  return `title:${normTitle || item.title.trim().toLowerCase()}:${item.year ?? ""}`;
}

/**
 * Builds a pure deterministic citation graph (`nodes` and directed `edges`:
 * `reference -> target`, `citing -> target`) strictly from real `LiteratureCitationResponse`
 * data with zero fabricated nodes or edges.
 */
export function buildRealCitationGraph(
  center: CitationGraphCenterInput,
  response: LiteratureCitationResponse,
): RealCitationGraph {
  const resolvedCenterDoi = cleanDisplayDoi(center.doi || response.targetDoi);
  const resolvedCenterTitle =
    stripInlineMarkup(center.title || response.targetTitle || resolvedCenterDoi || "Target Paper") ||
    "Target Paper";

  const centerId = citationNodeId({
    doi: resolvedCenterDoi,
    paperId: center.paperId,
    title: resolvedCenterTitle,
    year: center.year,
  });

  const centerNode: CitationGraphNode = {
    id: centerId,
    role: "center",
    ...(resolvedCenterDoi ? { doi: resolvedCenterDoi } : {}),
    ...(center.paperId ? { paperId: center.paperId } : {}),
    title: resolvedCenterTitle,
    authors: center.authors ? [...center.authors] : [],
    ...(center.year !== undefined ? { year: center.year } : {}),
    ...(center.venue ? { venue: center.venue } : {}),
    citationCount:
      center.citationCount ??
      response.citations?.citedByCount ??
      response.citations?.total ??
      0,
    source: "center",
    ...(center.url
      ? { url: center.url }
      : resolvedCenterDoi
        ? { url: `https://doi.org/${resolvedCenterDoi}` }
        : {}),
  };

  const nodeMap = new Map<string, CitationGraphNode>([[centerId, centerNode]]);
  const edgeMap = new Map<string, CitationGraphEdge>();

  const upsertNeighbor = (
    item: LiteratureCitationItem,
    kind: "reference" | "citing",
  ): void => {
    const cleanDoi = cleanDisplayDoi(item.doi);
    const cleanTitle = stripInlineMarkup(item.title || cleanDoi || item.paperId || "Untitled");
    const nodeId = citationNodeId({
      doi: cleanDoi,
      paperId: item.paperId,
      title: cleanTitle,
      year: item.year,
    });
    if (nodeId === centerId) return;

    const existing = nodeMap.get(nodeId);
    if (!existing) {
      nodeMap.set(nodeId, {
        id: nodeId,
        role: kind,
        ...(cleanDoi ? { doi: cleanDoi } : {}),
        ...(item.paperId ? { paperId: item.paperId } : {}),
        title: cleanTitle,
        authors: [...item.authors],
        ...(item.year !== undefined ? { year: item.year } : {}),
        ...(item.venue ? { venue: item.venue } : {}),
        citationCount: Math.max(0, item.citationCount ?? 0),
        ...(item.number !== undefined ? { referenceNumber: item.number } : {}),
        source: item.source,
        ...(item.url
          ? { url: item.url }
          : cleanDoi
            ? { url: `https://doi.org/${cleanDoi}` }
            : {}),
      });
    } else if (existing.role !== "center" && existing.role !== kind) {
      nodeMap.set(nodeId, {
        ...existing,
        role: "bidirectional",
        citationCount: Math.max(existing.citationCount, item.citationCount ?? 0),
        ...(existing.referenceNumber === undefined && item.number !== undefined
          ? { referenceNumber: item.number }
          : {}),
      });
    }

    const edgeId = `${kind}:${nodeId}->${centerId}`;
    if (!edgeMap.has(edgeId)) {
      edgeMap.set(edgeId, {
        id: edgeId,
        from: nodeId,
        to: centerId,
        kind,
      });
    }
  };

  for (const ref of response.references?.papers ?? []) {
    upsertNeighbor(ref, "reference");
  }
  for (const citing of response.citations?.papers ?? []) {
    upsertNeighbor(citing, "citing");
  }

  return {
    centerId,
    nodes: Array.from(nodeMap.values()),
    edges: Array.from(edgeMap.values()),
  };
}
