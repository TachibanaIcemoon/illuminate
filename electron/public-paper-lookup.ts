import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { articleProvider } from "../src/shared/literature/articleProvider.js";
import {
  cleanDisplayDoi,
  deduplicateSearchRecords,
  extractDoiQuery,
  normalizeDoi,
  normalizeRawPaperSearchRecord,
} from "../src/shared/literature/dedup.js";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type LiteratureCitationItem,
  type LiteratureCitationList,
  type LiteratureCitationLookupRequest,
  type LiteratureCitationResponse,
  type LiteratureDoiVerifyResponse,
  type LiteratureSnippetItem,
  type LiteratureSnippetRequest,
  type LiteratureSnippetResponse,
  type LiteratureSupplementItem,
  type PublicAcademicSourceID,
  type PublicFullTextSnippet,
  type PublicLookupPaperItem,
  type PublicPaperFetchPdfRequest,
  type PublicPaperFetchPdfResult,
  type PublicPaperLookupRequest,
  type PublicPaperLookupResponse,
  type PublicSourceTraceEntry,
  type UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import type { LibraryData, Paper } from "../src/shared/models.js";
import { checkPublicResponse } from "./article-sources.js";
import { atomicWriteFile } from "./atomic-file.js";
import { openArticle, openIndexedArticle, openRepositoryArticle } from "./open-article.js";

export const PUBLIC_LOOKUP_USER_AGENT =
  "illuminate-academic-lookup/0.12 (mailto:opensource@illuminate.local)";

/**
 * Node's built-in `fetch` ignores the Windows system proxy configuration.
 * On desktop Electron main process (`process.type === "browser"`), route public HTTPS
 * academic lookups & OA PDF downloads through an isolated memory-only Chromium session
 * (`cache: false`, `credentials: "omit"`, `cache: "no-store"`) so campus/system proxies
 * work out-of-the-box without sharing any browser cookies or persistent cache.
 */
export function createDesktopPublicFetch(overrideFetch?: typeof fetch): typeof fetch {
  if (overrideFetch) return overrideFetch;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const parsed = new URL(href);
    const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
      parsed.hostname.toLowerCase(),
    );
    const request: RequestInit = {
      ...init,
      credentials: "omit",
      cache: "no-store",
    };
    if (!isLoopback && process.versions?.electron && process.type === "browser") {
      const { session } = await import("electron");
      const network = session.fromPartition("illuminate-public-lookup", {
        cache: false,
      });
      return network.fetch(parsed.href, {
        ...request,
        bypassCustomProtocolHandlers: true,
      });
    }
    return globalThis.fetch(parsed.href, request);
  };
}

const SOURCE_TIMEOUT_MS = 10_000;
const EUROPE_PMC_TIMEOUT_MS = 6_500;
const FULLTEXT_XML_TIMEOUT_MS = 4_500;
const MAX_API_PAYLOAD_BYTES = 4 * 1024 * 1024;
const MAX_FULLTEXT_XML_BYTES = 3 * 1024 * 1024;
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const MAX_INVERTED_ABSTRACT_POS = 12_000;
const VALID_PMCID_PATTERN = /^PMC[1-9]\d{1,11}$/;
const ARXIV_ID_EXTRACT_PATTERN = /(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)/i;

const ALL_PUBLIC_SOURCE_IDS: readonly PublicAcademicSourceID[] = PUBLIC_ACADEMIC_SOURCES.map(
  (entry) => entry.id,
);

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "over",
  "under",
  "using",
  "based",
  "via",
  "towards",
  "toward",
  "study",
  "studies",
  "analysis",
  "review",
  "recent",
  "progress",
  "advances",
  "research",
  "paper",
  "papers",
  "article",
  "between",
  "through",
  "their",
  "these",
  "those",
  "were",
  "have",
  "been",
  "what",
  "which",
  "where",
  "when",
  "查阅",
  "论文",
  "文献",
  "研究",
  "进展",
  "最新",
  "综述",
  "关于",
  "以及",
  "如何",
  "哪些",
]);

class PublicHttpStatusError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "PublicHttpStatusError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function decodeXmlAndHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#(\d{1,7});/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    });
}

/**
 * Strips JATS XML (`<jats:title>Abstract</jats:title>`, `<jats:p>`, etc.) and HTML tags
 * into clean, single-spaced readable text.
 */
export function stripJatsAndHtmlMarkup(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const withoutAbstractHeading = raw.replace(
    /<(?:jats:)?title\b[^>]*>\s*(?:abstract|summary|graphical abstract|摘要)\s*<\/(?:jats:)?title\s*>/gi,
    " ",
  );
  const formattedSubheadings = withoutAbstractHeading.replace(
    /<(?:jats:)?title\b[^>]*>([\s\S]*?)<\/(?:jats:)?title\s*>/gi,
    (_m, inner: string) => {
      const heading = inner.replace(/<[^>]+>/g, " ").trim();
      return heading ? ` ${heading}: ` : " ";
    },
  );
  const blockSpaced = formattedSubheadings.replace(
    /<\/?(?:jats:)?(?:p|sec|br|div|li|tr)\b[^>]*>/gi,
    " ",
  );
  const stripped = blockSpaced.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>/g, "");
  return decodeXmlAndHtmlEntities(stripped).replace(/\s+/g, " ").trim();
}

export function normalizeTitleComparisonKey(title: string): string {
  return stripJatsAndHtmlMarkup(title)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function normalizePmcidValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const cleaned = String(raw)
    .trim()
    .replace(/^https?:\/\/[^/]+\/pmc\/articles\//i, "")
    .replace(/\/+$/, "");
  const match = /^(?:PMC)?([1-9]\d{0,11})$/i.exec(cleaned);
  if (!match) return undefined;
  const candidate = `PMC${match[1]}`;
  return VALID_PMCID_PATTERN.test(candidate) ? candidate : undefined;
}

export function normalizePmidValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const cleaned = String(raw)
    .trim()
    .replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "")
    .replace(/^PMID\s*:\s*/i, "")
    .replace(/\/+$/, "");
  return /^[1-9]\d{0,11}$/.test(cleaned) ? cleaned : undefined;
}

export function normalizeArxivIdValue(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "")
    .replace(/^arXiv\s*:\s*/i, "")
    .trim();
  const match = /^(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)$/i.exec(cleaned);
  return match ? match[1] : undefined;
}

function baseArxivId(arxivId?: string): string | undefined {
  const norm = normalizeArxivIdValue(arxivId);
  return norm ? norm.replace(/v\d+$/i, "").toLowerCase() : undefined;
}

function arxivIdFromDoi(doi?: string): string | undefined {
  if (!doi) return undefined;
  const match = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)$/i.exec(cleanDisplayDoi(doi));
  return match ? match[1] : undefined;
}

function isArxivCanonicalDoi(doi?: string): boolean {
  return Boolean(arxivIdFromDoi(doi));
}

function parseValidYear(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1400 && raw <= 2100) {
    return raw;
  }
  if (typeof raw === "string") {
    const match = /\b(1[4-9]\d{2}|20\d{2}|2100)\b/.exec(raw.trim());
    if (match) return Number(match[1]);
  }
  return undefined;
}

function parseNonNegativeInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.trunc(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return undefined;
}

function cleanHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function isLikelyHttpsPdfUrl(raw: unknown): string | undefined {
  const url = cleanHttpsUrl(raw);
  if (!url) return undefined;
  if (
    /\.pdf(?:$|[?#])/i.test(url) ||
    /\/(?:pdf|pdfdirect|articlepdf)(?:\/|$|[?#])/i.test(url) ||
    /blobtype=pdf/i.test(url)
  ) {
    return url;
  }
  return undefined;
}

async function readBoundedBuffer(response: Response, maxBytes: number): Promise<Buffer> {
  const declaredLen = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`上游响应超过读取上限（>${maxBytes} bytes）。`);
  }
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`上游响应流超过读取上限（>${maxBytes} bytes）。`);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function fetchVerifiedPublicText(
  fetchImpl: typeof fetch,
  url: string,
  options: {
    accept: string;
    timeoutMs: number;
    maxBytes: number;
    callerSignal?: AbortSignal;
    allowedRedirectHosts?: readonly string[];
  },
): Promise<{ status: number; bodyText: string }> {
  const initialUrl = new URL(url);
  if (initialUrl.protocol !== "https:") {
    throw new Error("仅允许访问 HTTPS 公开学术接口。");
  }
  const allowedHosts = new Set([
    initialUrl.hostname.toLowerCase(),
    ...(options.allowedRedirectHosts ?? []).map((h) => h.toLowerCase()),
  ]);

  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const signal = options.callerSignal
    ? AbortSignal.any([options.callerSignal, timeoutSignal])
    : timeoutSignal;

  const headers: Record<string, string> = {
    Accept: options.accept,
    "User-Agent": PUBLIC_LOOKUP_USER_AGENT,
  };

  let response = await fetchImpl(initialUrl.href, {
    method: "GET",
    headers,
    credentials: "omit",
    redirect: "manual",
    signal,
  });

  // Verified single-hop redirect on the same trusted HTTPS academic host (e.g. OpenAlex DOI -> Work ID)
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location") ?? "";
    await response.body?.cancel().catch(() => undefined);
    let redirectTarget: URL;
    try {
      redirectTarget = new URL(location, initialUrl);
    } catch {
      throw new Error("公开接口返回了无效的重定向地址。");
    }
    if (
      redirectTarget.protocol !== "https:" ||
      redirectTarget.port ||
      redirectTarget.username ||
      redirectTarget.password ||
      !allowedHosts.has(redirectTarget.hostname.toLowerCase())
    ) {
      throw new Error(`拒绝跨站点或非安全重定向：${redirectTarget.hostname}`);
    }
    response = await fetchImpl(redirectTarget.href, {
      method: "GET",
      headers,
      credentials: "omit",
      redirect: "error",
      signal,
    });
  }

  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return { status: 404, bodyText: "" };
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new PublicHttpStatusError(response.status, `HTTP ${response.status}`);
  }

  const buffer = await readBoundedBuffer(response, options.maxBytes);
  return { status: response.status, bodyText: buffer.toString("utf8") };
}

/**
 * Reconstructs clean readable abstract prose from OpenAlex `abstract_inverted_index`.
 */
export function reconstructOpenAlexAbstract(invertedIndex: unknown): string | undefined {
  const obj = asRecord(invertedIndex);
  if (!obj) return undefined;

  let maxIndex = -1;
  const entries = Object.entries(obj);
  if (entries.length === 0) return undefined;

  for (const [, positions] of entries) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (
        typeof pos === "number" &&
        Number.isInteger(pos) &&
        pos >= 0 &&
        pos < MAX_INVERTED_ABSTRACT_POS &&
        pos > maxIndex
      ) {
        maxIndex = pos;
      }
    }
  }
  if (maxIndex < 0) return undefined;

  const words = new Array<string | undefined>(maxIndex + 1);
  for (const [token, positions] of entries) {
    if (!token || !Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (
        typeof pos === "number" &&
        Number.isInteger(pos) &&
        pos >= 0 &&
        pos <= maxIndex
      ) {
        words[pos] = token;
      }
    }
  }

  const joined = words.filter((w): w is string => Boolean(w && w.trim())).join(" ");
  const cleaned = stripJatsAndHtmlMarkup(joined);
  return cleaned || undefined;
}

function parseSingleOpenAlexWork(
  rawWork: unknown,
  matchedQuery: string,
): PublicLookupPaperItem | undefined {
  const work = asRecord(rawWork);
  if (!work) return undefined;

  const title = stripJatsAndHtmlMarkup(work.display_name ?? work.title);
  if (!title) return undefined;

  const doi = cleanDisplayDoi(typeof work.doi === "string" ? work.doi : undefined) || undefined;
  const ids = asRecord(work.ids);
  const pmcid = normalizePmcidValue(ids?.pmcid);
  const pmid = normalizePmidValue(ids?.pmid);
  const arxivId = arxivIdFromDoi(doi);

  const authorships = Array.isArray(work.authorships) ? work.authorships : [];
  const authors: string[] = [];
  const seenAuthors = new Set<string>();
  for (const entry of authorships) {
    const authObj = asRecord(entry);
    const author = asRecord(authObj?.author);
    const name = stripJatsAndHtmlMarkup(author?.display_name ?? authObj?.raw_author_name);
    if (name && !seenAuthors.has(name.toLowerCase())) {
      seenAuthors.add(name.toLowerCase());
      authors.push(name);
    }
  }

  const year = parseValidYear(work.publication_year);
  const primaryLoc = asRecord(work.primary_location);
  const primarySource = asRecord(primaryLoc?.source);
  const journal = stripJatsAndHtmlMarkup(primarySource?.display_name) || undefined;

  const biblio = asRecord(work.biblio);
  const volume = typeof biblio?.volume === "string" && biblio.volume.trim() ? biblio.volume.trim() : undefined;
  const issue = typeof biblio?.issue === "string" && biblio.issue.trim() ? biblio.issue.trim() : undefined;
  const firstPage = typeof biblio?.first_page === "string" ? biblio.first_page.trim() : "";
  const lastPage = typeof biblio?.last_page === "string" ? biblio.last_page.trim() : "";
  const pages =
    firstPage && lastPage
      ? firstPage === lastPage
        ? firstPage
        : `${firstPage}-${lastPage}`
      : firstPage || lastPage || undefined;

  const citationCount = parseNonNegativeInt(work.cited_by_count);
  const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);

  const openAccess = asRecord(work.open_access);
  const bestOaLoc = asRecord(work.best_oa_location);
  const bestPdfUrl = cleanHttpsUrl(bestOaLoc?.pdf_url);
  const fallbackOaPdf = isLikelyHttpsPdfUrl(openAccess?.oa_url);
  const openAccessPdfUrl = bestPdfUrl ?? fallbackOaPdf;
  const isOpenAccess = Boolean(openAccess?.is_oa || bestOaLoc?.is_oa || openAccessPdfUrl || pmcid || arxivId);
  const isPreprint =
    work.type === "preprint" ||
    bestOaLoc?.version === "submittedVersion" ||
    Boolean(arxivId && isArxivCanonicalDoi(doi));

  const workId = typeof work.id === "string" && work.id.trim() ? work.id.trim() : undefined;
  const url = doi
    ? `https://doi.org/${doi}`
    : cleanHttpsUrl(primaryLoc?.landing_page_url) ?? cleanHttpsUrl(workId);

  return {
    id: doi ? `doi:${normalizeDoi(doi)}` : `openalex:${workId ?? randomUUID()}`,
    title,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(journal ? { journal } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    ...(doi ? { doi } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(pmid ? { pmid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(url ? { url } : {}),
    ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
    isOpenAccess,
    ...(isPreprint ? { isPreprint: true } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(abstract ? { abstract } : {}),
    fullTextSnippets: [],
    matchedSources: ["openalex"],
    matchedQueries: matchedQuery ? [matchedQuery] : [],
    relevanceScore: 0,
  };
}

export function parseOpenAlexWorksPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  if (!root) return [];
  const rawList = Array.isArray(root.results)
    ? root.results
    : root.id || root.display_name || root.title
      ? [root]
      : [];
  const items: PublicLookupPaperItem[] = [];
  for (const rawWork of rawList) {
    const parsed = parseSingleOpenAlexWork(rawWork, matchedQuery);
    if (parsed) items.push(parsed);
  }
  return items;
}

function parseSingleCrossrefWork(
  rawItem: unknown,
  matchedQuery: string,
): PublicLookupPaperItem | undefined {
  const item = asRecord(rawItem);
  if (!item) return undefined;

  const rawTitles = Array.isArray(item.title) ? item.title : [];
  const title = stripJatsAndHtmlMarkup(rawTitles[0]);
  const doi = cleanDisplayDoi(typeof item.DOI === "string" ? item.DOI : undefined) || undefined;
  if (!title && !doi) return undefined;

  const authors: string[] = [];
  const seenAuthors = new Set<string>();
  const rawAuthors = Array.isArray(item.author) ? item.author : [];
  for (const entry of rawAuthors) {
    const a = asRecord(entry);
    if (!a) continue;
    const given = typeof a.given === "string" ? a.given.trim() : "";
    const family = typeof a.family === "string" ? a.family.trim() : "";
    const combined = [given, family].filter(Boolean).join(" ") || (typeof a.name === "string" ? a.name.trim() : "");
    const cleanName = stripJatsAndHtmlMarkup(combined);
    if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
      seenAuthors.add(cleanName.toLowerCase());
      authors.push(cleanName);
    }
  }

  const containers = Array.isArray(item["container-title"]) ? item["container-title"] : [];
  const journal = stripJatsAndHtmlMarkup(containers[0]) || undefined;

  const extractCrossrefYear = (field: unknown): number | undefined => {
    const obj = asRecord(field);
    const parts = Array.isArray(obj?.["date-parts"]) ? obj["date-parts"] : undefined;
    const firstPart = Array.isArray(parts?.[0]) ? parts[0] : undefined;
    return parseValidYear(firstPart?.[0]);
  };
  const year =
    extractCrossrefYear(item.issued) ??
    extractCrossrefYear(item["published-print"]) ??
    extractCrossrefYear(item["published-online"]);

  const volume = typeof item.volume === "string" && item.volume.trim() ? item.volume.trim() : undefined;
  const issue = typeof item.issue === "string" && item.issue.trim() ? item.issue.trim() : undefined;
  const pages = typeof item.page === "string" && item.page.trim() ? item.page.trim() : undefined;
  const citationCount = parseNonNegativeInt(item["is-referenced-by-count"]);
  const abstract = stripJatsAndHtmlMarkup(item.abstract) || undefined;

  let pdfLinkUrl: string | undefined;
  const rawLinks = Array.isArray(item.link) ? item.link : [];
  for (const rawLink of rawLinks) {
    const linkObj = asRecord(rawLink);
    if (!linkObj) continue;
    const contentType = typeof linkObj["content-type"] === "string" ? linkObj["content-type"].toLowerCase() : "";
    if (contentType === "application/pdf") {
      const candidate = cleanHttpsUrl(linkObj.URL);
      if (candidate) {
        pdfLinkUrl = candidate;
        break;
      }
    }
  }

  const licenses = Array.isArray(item.license) ? item.license : [];
  const hasOpenLicense = licenses.some((lic) => {
    const licObj = asRecord(lic);
    const url = typeof licObj?.URL === "string" ? licObj.URL.toLowerCase() : "";
    return url.includes("creativecommons.org") || url.includes("arxiv.org/licenses");
  });

  const arxivId = arxivIdFromDoi(doi);
  const isPreprint = item.type === "posted-content" || Boolean(arxivId);
  const isOpenAccess = Boolean(hasOpenLicense || pdfLinkUrl || arxivId);
  const url = doi ? `https://doi.org/${doi}` : cleanHttpsUrl(item.URL);

  return {
    id: doi ? `doi:${normalizeDoi(doi)}` : `crossref:${randomUUID()}`,
    title: title || doi || "Untitled",
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(journal ? { journal } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    ...(doi ? { doi } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(url ? { url } : {}),
    ...(pdfLinkUrl ? { openAccessPdfUrl: pdfLinkUrl } : {}),
    isOpenAccess,
    ...(isPreprint ? { isPreprint: true } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(abstract ? { abstract } : {}),
    fullTextSnippets: [],
    matchedSources: ["crossref"],
    matchedQueries: matchedQuery ? [matchedQuery] : [],
    relevanceScore: 0,
  };
}

export function parseCrossrefWorksPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  const message = asRecord(root?.message) ?? root;
  if (!message) return [];
  const rawList = Array.isArray(message.items)
    ? message.items
    : message.DOI || message.title
      ? [message]
      : [];
  const items: PublicLookupPaperItem[] = [];
  for (const rawItem of rawList) {
    const parsed = parseSingleCrossrefWork(rawItem, matchedQuery);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function parseEuropePmcSearchPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  const resultList = asRecord(root?.resultList);
  const results = Array.isArray(resultList?.result) ? resultList.result : [];
  const items: PublicLookupPaperItem[] = [];

  for (const rawEntry of results) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const title = stripJatsAndHtmlMarkup(entry.title).replace(/\.$/, "").trim();
    if (!title) continue;

    const doi = cleanDisplayDoi(typeof entry.doi === "string" ? entry.doi : undefined) || undefined;
    const pmcid = normalizePmcidValue(entry.pmcid);
    const pmid = normalizePmidValue(entry.pmid);
    const year = parseValidYear(entry.pubYear);
    const citationCount = parseNonNegativeInt(entry.citedByCount);
    const abstract = stripJatsAndHtmlMarkup(entry.abstractText) || undefined;

    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const authorListObj = asRecord(entry.authorList);
    const rawAuthors = Array.isArray(authorListObj?.author) ? authorListObj.author : [];
    for (const rawAuthor of rawAuthors) {
      const a = asRecord(rawAuthor);
      if (!a) continue;
      const fullName =
        (typeof a.fullName === "string" && a.fullName.trim()) ||
        [
          typeof a.firstName === "string" ? a.firstName.trim() : "",
          typeof a.lastName === "string" ? a.lastName.trim() : "",
        ]
          .filter(Boolean)
          .join(" ");
      const cleanName = stripJatsAndHtmlMarkup(fullName);
      if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
        seenAuthors.add(cleanName.toLowerCase());
        authors.push(cleanName);
      }
    }
    if (authors.length === 0 && typeof entry.authorString === "string") {
      for (const piece of entry.authorString.split(",")) {
        const cleanName = stripJatsAndHtmlMarkup(piece).replace(/\.$/, "").trim();
        if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
          seenAuthors.add(cleanName.toLowerCase());
          authors.push(cleanName);
        }
      }
    }

    const journalInfo = asRecord(entry.journalInfo);
    const journalObj = asRecord(journalInfo?.journal);
    const journal =
      stripJatsAndHtmlMarkup(journalObj?.title ?? entry.journalTitle ?? entry.bookOrReportDetails) ||
      undefined;
    const volume =
      typeof journalInfo?.volume === "string" && journalInfo.volume.trim()
        ? journalInfo.volume.trim()
        : typeof entry.journalVolume === "string" && entry.journalVolume.trim()
          ? entry.journalVolume.trim()
          : undefined;
    const issue =
      typeof journalInfo?.issue === "string" && journalInfo.issue.trim()
        ? journalInfo.issue.trim()
        : typeof entry.issue === "string" && entry.issue.trim()
          ? entry.issue.trim()
          : undefined;
    const pages =
      typeof entry.pageInfo === "string" && entry.pageInfo.trim()
        ? entry.pageInfo.trim()
        : undefined;

    let oaPdfUrl: string | undefined;
    let hasOaFullTextEntry = false;
    const fullTextUrlList = asRecord(entry.fullTextUrlList);
    const rawUrls = Array.isArray(fullTextUrlList?.fullTextUrl) ? fullTextUrlList.fullTextUrl : [];
    for (const rawUrlEntry of rawUrls) {
      const u = asRecord(rawUrlEntry);
      if (!u) continue;
      const docStyle = typeof u.documentStyle === "string" ? u.documentStyle.toLowerCase() : "";
      const availCode = typeof u.availabilityCode === "string" ? u.availabilityCode.toUpperCase() : "";
      const avail = typeof u.availability === "string" ? u.availability.toLowerCase() : "";
      const isOaLink =
        availCode === "OA" || availCode === "F" || avail.includes("open access") || avail.includes("free");
      const candidateUrl = cleanHttpsUrl(u.url);
      if (docStyle === "pdf" && candidateUrl && (isOaLink || entry.isOpenAccess === "Y")) {
        oaPdfUrl = candidateUrl;
        hasOaFullTextEntry = true;
        break;
      }
    }

    const isOpenAccess = entry.isOpenAccess === "Y" || hasOaFullTextEntry;
    if (!oaPdfUrl && isOpenAccess && pmcid) {
      oaPdfUrl = `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`;
    }

    const isPreprint = entry.pubType === "preprint" || entry.source === "PPR";
    const url = doi
      ? `https://doi.org/${doi}`
      : pmcid
        ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
        : pmid
          ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          : undefined;

    items.push({
      id: doi
        ? `doi:${normalizeDoi(doi)}`
        : pmcid
          ? `pmcid:${pmcid}`
          : `europepmc:${String(entry.id ?? randomUUID())}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(volume ? { volume } : {}),
      ...(issue ? { issue } : {}),
      ...(pages ? { pages } : {}),
      ...(doi ? { doi } : {}),
      ...(pmcid ? { pmcid } : {}),
      ...(pmid ? { pmid } : {}),
      ...(url ? { url } : {}),
      ...(oaPdfUrl ? { openAccessPdfUrl: oaPdfUrl } : {}),
      isOpenAccess,
      ...(isPreprint ? { isPreprint: true } : {}),
      ...(citationCount !== undefined ? { citationCount } : {}),
      ...(abstract ? { abstract } : {}),
      fullTextSnippets: [],
      matchedSources: ["europepmc"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

function tokenizeQueryKeywords(queries: readonly string[]): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const query of queries) {
    const normalized = query.normalize("NFKC").toLowerCase();
    for (const part of normalized.split(/[^\p{L}\p{N}-]+/u)) {
      const cleaned = part.replace(/^-+|-+$/g, "");
      if (cleaned.length < 2 || STOPWORDS.has(cleaned)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        tokens.push(cleaned);
      }
    }
  }
  return tokens;
}

function classifySectionBucket(section: string): "methods" | "results" | "discussion" | "other" {
  const lower = section.toLowerCase();
  if (
    /\b(method|methodology|experimental|materials|synthesis|preparation|procedure|characterization|computational)\b/.test(
      lower,
    )
  ) {
    return "methods";
  }
  if (/\b(result|finding|performance|activity|catalytic|evaluation|benchmark)\b/.test(lower)) {
    return "results";
  }
  if (/\b(discussion|mechanism|conclusion|outlook|implication)\b/.test(lower)) {
    return "discussion";
  }
  return "other";
}

function cleanJatsBodyParagraph(rawParagraphXml: string): string {
  // Remove inline bibliographic superscript citation numbers so prose reads cleanly
  const withoutBibRefs = rawParagraphXml
    .replace(/<xref\b[^>]*ref-type\s*=\s*["'](?:bibr|fn)["'][^>]*>[\s\S]*?<\/xref\s*>/gi, "")
    .replace(/<(?:table-wrap|fig|disp-formula|supplementary-material)\b[\s\S]*?<\/(?:table-wrap|fig|disp-formula|supplementary-material)\s*>/gi, " ");
  const text = stripJatsAndHtmlMarkup(withoutBibRefs)
    .replace(/\[\s*[,;–-]?\s*\]/g, "")
    .replace(/\(\s*[,;–-]?\s*\)/g, "")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= 540) return text;
  const slice = text.slice(0, 530);
  const lastPeriod = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("。"));
  if (lastPeriod >= 240) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace >= 200 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

/**
 * Deterministically extracts 2–3 high-value body-text `<sec>` paragraphs from Europe PMC
 * JATS `fullTextXML` matching query keywords or key scientific sections (Methods / Results / Discussion).
 */
export function extractEuropePmcJatsSnippets(
  xml: string,
  query: string,
  maxSnippets = 3,
): PublicFullTextSnippet[] {
  if (typeof xml !== "string" || !xml.trim()) return [];

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(xml);
  const rawBody = bodyMatch
    ? bodyMatch[1]
    : xml
        .replace(/<front\b[\s\S]*?<\/front\s*>/gi, " ")
        .replace(/<back\b[\s\S]*?<\/back\s*>/gi, " ")
        .replace(/<floats-group\b[\s\S]*?<\/floats-group\s*>/gi, " ");

  // Strip non-prose floats, tables, figure captions, and reference lists before scanning <sec>/<p>
  const cleanBody = rawBody
    .replace(/<table-wrap\b[\s\S]*?<\/table-wrap\s*>/gi, " ")
    .replace(/<fig\b[\s\S]*?<\/fig\s*>/gi, " ")
    .replace(/<fig-group\b[\s\S]*?<\/fig-group\s*>/gi, " ")
    .replace(/<supplementary-material\b[\s\S]*?<\/supplementary-material\s*>/gi, " ")
    .replace(/<ref-list\b[\s\S]*?<\/ref-list\s*>/gi, " ")
    .replace(/<ack\b[\s\S]*?<\/ack\s*>/gi, " ")
    .replace(/<fn-group\b[\s\S]*?<\/fn-group\s*>/gi, " ");

  const secStack: Array<{ title: string; hasExplicitTitle: boolean }> = [];
  const candidates: Array<{
    section: string;
    bucket: "methods" | "results" | "discussion" | "other";
    text: string;
    score: number;
    order: number;
  }> = [];

  const keywords = tokenizeQueryKeywords([query]);
  const tokenRegex =
    /<sec\b([^>]*)>|<\/sec\s*>|<title\b[^>]*>([\s\S]*?)<\/title\s*>|<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi;

  let match: RegExpExecArray | null;
  let order = 0;
  const seenTextKeys = new Set<string>();

  while ((match = tokenRegex.exec(cleanBody)) !== null) {
    const fullToken = match[0];
    if (/^<sec\b/i.test(fullToken)) {
      const attrs = match[1] ?? "";
      const secTypeRaw = /\bsec-type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.trim() ?? "";
      const fallbackLabel = secTypeRaw
        ? secTypeRaw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
        : "";
      secStack.push({ title: fallbackLabel, hasExplicitTitle: false });
      continue;
    }

    if (/^<\/sec/i.test(fullToken)) {
      if (secStack.length > 0) secStack.pop();
      continue;
    }

    if (match[2] !== undefined) {
      const titleText = stripJatsAndHtmlMarkup(match[2]);
      if (secStack.length > 0 && !secStack[secStack.length - 1].hasExplicitTitle && titleText) {
        secStack[secStack.length - 1] = { title: titleText, hasExplicitTitle: true };
      }
      continue;
    }

    if (match[3] !== undefined) {
      const paragraphText = cleanJatsBodyParagraph(match[3]);
      if (paragraphText.length < 40) continue;

      const sectionTitles = secStack.map((s) => s.title).filter(Boolean);
      const section = sectionTitles.join(" / ") || "Body";
      if (
        /\b(competing interests?|conflict of interest|author contributions?|data availability|ethics declarations?|funding|acknowledg)/i.test(
          section,
        )
      ) {
        continue;
      }

      const dedupKey = paragraphText.slice(0, 120).toLowerCase();
      if (seenTextKeys.has(dedupKey)) continue;
      seenTextKeys.add(dedupKey);

      const lowerText = paragraphText.toLowerCase();
      const lowerSec = section.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (lowerText.includes(kw)) score += 4;
        if (lowerSec.includes(kw)) score += 2;
      }

      const bucket = classifySectionBucket(section);
      if (bucket === "methods") score += 3.5;
      else if (bucket === "results") score += 3.5;
      else if (bucket === "discussion") score += 2.5;
      else score += 0.5;

      if (
        /\b\d+(?:\.\d+)?\s*(?:%|°C|K|mmol|mol|mg|g|mL|h|min|s|eV|nm|μm|M|bar|MPa|kcal)\b/i.test(
          paragraphText,
        )
      ) {
        score += 1.5;
      }

      candidates.push({
        section,
        bucket,
        text: paragraphText,
        score,
        order: order++,
      });
    }
  }

  if (candidates.length === 0) return [];

  candidates.sort((a, b) => b.score - a.score || a.order - b.order);

  const limit = Math.min(Math.max(maxSnippets, 1), 3);
  const chosen: typeof candidates = [];
  const usedBuckets = new Set<string>();

  // First pass: favor section diversity among high-scoring sections (Methods + Results + Discussion)
  for (const cand of candidates) {
    if (chosen.length >= limit) break;
    if (cand.bucket !== "other" && !usedBuckets.has(cand.bucket)) {
      usedBuckets.add(cand.bucket);
      chosen.push(cand);
    }
  }
  // Second pass: fill up to `limit` with remaining top-scored paragraphs
  for (const cand of candidates) {
    if (chosen.length >= limit) break;
    if (!chosen.includes(cand)) {
      chosen.push(cand);
    }
  }

  chosen.sort((a, b) => a.order - b.order);
  return chosen.map((item) => ({
    section: item.section,
    text: item.text,
    source: "europepmc-xml",
  }));
}

export async function fetchEuropePmcFullTextSnippets(
  pmcidValue: string,
  query: string,
  fetchImpl: typeof fetch = fetch,
  callerSignal?: AbortSignal,
): Promise<PublicFullTextSnippet[]> {
  const pmcid = normalizePmcidValue(pmcidValue);
  if (!pmcid) return [];
  const endpoint = `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`;
  const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, endpoint, {
    accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
    timeoutMs: FULLTEXT_XML_TIMEOUT_MS,
    maxBytes: MAX_FULLTEXT_XML_BYTES,
    callerSignal,
    allowedRedirectHosts: ["www.ebi.ac.uk"],
  });
  if (status === 404 || !bodyText.trim()) return [];
  return extractEuropePmcJatsSnippets(bodyText, query, 3);
}

/**
 * Deterministically parses arXiv Atom XML `<entry>` blocks.
 */
export function parseArxivAtomXml(
  xml: string,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const items: PublicLookupPaperItem[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi;

  let entryMatch: RegExpExecArray | null;
  while ((entryMatch = entryRegex.exec(xml)) !== null) {
    const block = entryMatch[1] ?? "";
    const idTag = /<id\b[^>]*>([\s\S]*?)<\/id\s*>/i.exec(block)?.[1]?.trim() ?? "";
    const arxivMatch = ARXIV_ID_EXTRACT_PATTERN.exec(idTag);
    const arxivId = arxivMatch ? arxivMatch[1] : normalizeArxivIdValue(idTag);
    if (!arxivId) continue;

    const baseId = arxivId.replace(/v\d+$/i, "");
    const canonicalArxivDoi = `10.48550/arxiv.${baseId}`;

    const rawJournalDoi = /<arxiv:doi\b[^>]*>([\s\S]*?)<\/arxiv:doi\s*>/i.exec(block)?.[1];
    const journalDoi = cleanDisplayDoi(rawJournalDoi ? decodeXmlAndHtmlEntities(rawJournalDoi) : undefined);
    const doi = journalDoi || canonicalArxivDoi;

    const rawTitle = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(block)?.[1] ?? "";
    const title = stripJatsAndHtmlMarkup(rawTitle);
    if (!title) continue;

    const rawSummary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(block)?.[1] ?? "";
    const abstract = stripJatsAndHtmlMarkup(rawSummary) || undefined;

    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const authorRegex = /<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name\s*>[\s\S]*?<\/author\s*>/gi;
    let authMatch: RegExpExecArray | null;
    while ((authMatch = authorRegex.exec(block)) !== null) {
      const cleanName = stripJatsAndHtmlMarkup(authMatch[1]);
      if (cleanName && !seenAuthors.has(cleanName.toLowerCase())) {
        seenAuthors.add(cleanName.toLowerCase());
        authors.push(cleanName);
      }
    }

    const rawPublished = /<published\b[^>]*>([\s\S]*?)<\/published\s*>/i.exec(block)?.[1] ?? "";
    const year = parseValidYear(rawPublished);

    const rawJournalRef = /<arxiv:journal_ref\b[^>]*>([\s\S]*?)<\/arxiv:journal_ref\s*>/i.exec(block)?.[1];
    const journal = stripJatsAndHtmlMarkup(rawJournalRef) || "arXiv";

    const openAccessPdfUrl = `https://arxiv.org/pdf/${arxivId}`;
    const url = `https://arxiv.org/abs/${arxivId}`;

    items.push({
      id: `arxiv:${baseId.toLowerCase()}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      journal,
      doi,
      arxivId,
      url,
      openAccessPdfUrl,
      isOpenAccess: true,
      isPreprint: true,
      ...(abstract ? { abstract } : {}),
      fullTextSnippets: [],
      matchedSources: ["arxiv"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

export function parseSemanticScholarSearchPayload(
  payload: unknown,
  matchedQuery = "",
): PublicLookupPaperItem[] {
  const root = asRecord(payload);
  if (!root) return [];
  const rawList = Array.isArray(root.data)
    ? root.data
    : root.paperId || root.title
      ? [root]
      : [];
  const items: PublicLookupPaperItem[] = [];

  for (const rawEntry of rawList) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const title = stripJatsAndHtmlMarkup(entry.title);
    if (!title) continue;

    const extIds = asRecord(entry.externalIds);
    const doi =
      cleanDisplayDoi(typeof extIds?.DOI === "string" ? extIds.DOI : undefined) || undefined;
    const arxivId = normalizeArxivIdValue(extIds?.ArXiv);
    const pmcid = normalizePmcidValue(extIds?.PubMedCentral);
    const pmid = normalizePmidValue(extIds?.PubMed);

    const effectiveDoi = doi ?? (arxivId ? `10.48550/arxiv.${arxivId.replace(/v\d+$/i, "")}` : undefined);

    const authors: string[] = [];
    const seenAuthors = new Set<string>();
    const rawAuthors = Array.isArray(entry.authors) ? entry.authors : [];
    for (const rawAuthor of rawAuthors) {
      const a = asRecord(rawAuthor);
      const name = stripJatsAndHtmlMarkup(a?.name);
      if (name && !seenAuthors.has(name.toLowerCase())) {
        seenAuthors.add(name.toLowerCase());
        authors.push(name);
      }
    }

    const year = parseValidYear(entry.year);
    const journal = stripJatsAndHtmlMarkup(entry.venue) || undefined;
    const citationCount = parseNonNegativeInt(entry.citationCount);
    const abstract = stripJatsAndHtmlMarkup(entry.abstract) || undefined;

    const oaPdfObj = asRecord(entry.openAccessPdf);
    const openAccessPdfUrl =
      cleanHttpsUrl(oaPdfObj?.url) ??
      (arxivId ? `https://arxiv.org/pdf/${arxivId}` : undefined);
    const isOpenAccess = Boolean(entry.isOpenAccess || openAccessPdfUrl || pmcid || arxivId);
    const isPreprint =
      Boolean(arxivId && !doi) ||
      Boolean(journal && /^(?:arxiv|biorxiv|medrxiv|chemrxiv)\b/i.test(journal));

    const paperId = typeof entry.paperId === "string" ? entry.paperId.trim() : "";
    const url = effectiveDoi
      ? `https://doi.org/${effectiveDoi}`
      : arxivId
        ? `https://arxiv.org/abs/${arxivId}`
        : paperId
          ? `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`
          : undefined;

    items.push({
      id: effectiveDoi
        ? `doi:${normalizeDoi(effectiveDoi)}`
        : paperId
          ? `s2:${paperId}`
          : `s2:${randomUUID()}`,
      title,
      authors,
      ...(year !== undefined ? { year } : {}),
      ...(journal ? { journal } : {}),
      ...(effectiveDoi ? { doi: effectiveDoi } : {}),
      ...(pmcid ? { pmcid } : {}),
      ...(pmid ? { pmid } : {}),
      ...(arxivId ? { arxivId } : {}),
      ...(url ? { url } : {}),
      ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
      isOpenAccess,
      ...(isPreprint ? { isPreprint: true } : {}),
      ...(citationCount !== undefined ? { citationCount } : {}),
      ...(abstract ? { abstract } : {}),
      fullTextSnippets: [],
      matchedSources: ["semanticscholar"],
      matchedQueries: matchedQuery ? [matchedQuery] : [],
      relevanceScore: 0,
    });
  }

  return items;
}

const ARXIV_SECONDARY_MODIFIERS = new Set([
  "selective",
  "experimental",
  "conditions",
  "condition",
  "yield",
  "selectivity",
  "conversion",
  "mechanism",
  "reaction",
  "benchmark",
  "comparison",
  "novel",
  "efficient",
  "enhanced",
]);

/**
 * Formats an arXiv Atom API URL using `id_list` for exact arXiv IDs/DOIs or explicit Lucene
 * `AND` clauses across core ASCII scientific terms (avoiding arXiv's default space-is-OR trap
 * and skipping pure-CJK queries that carry zero ASCII tokens).
 */
export function buildArxivQueryUrl(
  query: string,
  displayDoiQuery: string | undefined,
  perSourceLimit: number,
): string | undefined {
  const exactId = arxivIdFromDoi(displayDoiQuery) ?? normalizeArxivIdValue(query);
  if (exactId) {
    return `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(exactId)}`;
  }

  const rawTokens = query.match(/[A-Za-z][A-Za-z0-9+-]{1,30}/g) ?? [];
  const seen = new Set<string>();
  const uniqueTokens: string[] = [];
  for (const tok of rawTokens) {
    const cleaned = tok.replace(/^[+-]+|[+-]+$/g, "");
    const lower = cleaned.toLowerCase();
    if (cleaned.length < 2 || STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    uniqueTokens.push(cleaned);
  }

  if (uniqueTokens.length === 0) {
    return undefined;
  }

  const primarySubjectTokens = uniqueTokens.filter(
    (t) => !ARXIV_SECONDARY_MODIFIERS.has(t.toLowerCase()),
  );
  const chosen =
    primarySubjectTokens.length >= 2
      ? [
          ...primarySubjectTokens.slice(0, 4),
          ...uniqueTokens
            .filter((t) => !primarySubjectTokens.includes(t))
            .slice(0, Math.max(0, 4 - primarySubjectTokens.length)),
        ].slice(0, 4)
      : uniqueTokens.slice(0, 4);

  const luceneQuery = chosen.map((tok) => `all:${tok}`).join(" AND ");
  return `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(luceneQuery)}&start=0&max_results=${perSourceLimit}`;
}

/**
 * Formats a concise, fast Europe PMC REST query: uses `DOI:"..."` for exact DOIs, skips redundant
 * CJK queries when an English sibling query is already scheduled, and deduplicates/caps tokens to
 * <= 6 scientific terms so `resultType=core` never triggers a 10-second full-index scan timeout.
 */
export function buildEuropePmcQueryString(
  query: string,
  displayDoiQuery: string | undefined,
  hasEnglishSibling = false,
): string | undefined {
  if (displayDoiQuery) {
    return `DOI:"${displayDoiQuery}"`;
  }
  const hasCjk = /[\u4e00-\u9fff]/u.test(query);
  if (hasCjk && hasEnglishSibling) {
    return undefined;
  }
  const parts = query
    .normalize("NFKC")
    .split(/[\s,，;；]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    deduped.push(part);
    if (deduped.length >= 6) break;
  }
  if (deduped.length === 0) return query.trim() || undefined;
  return deduped.join(" ");
}

async function querySinglePublicSource(
  source: PublicAcademicSourceID,
  query: string,
  perSourceLimit: number,
  fetchImpl: typeof fetch,
  callerSignal?: AbortSignal,
  options?: { hasEnglishSibling?: boolean },
): Promise<{ items: PublicLookupPaperItem[]; trace: PublicSourceTraceEntry }> {
  const startedAt = Date.now();
  const q = query.trim();
  const doiQuery = extractDoiQuery(q);
  const normalizedDoiQuery = doiQuery ? normalizeDoi(doiQuery) : undefined;
  const displayDoiQuery = doiQuery ? cleanDisplayDoi(doiQuery) : undefined;

  try {
    if (source === "openalex") {
      const url = normalizedDoiQuery
        ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normalizedDoiQuery)}`
        : `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=${perSourceLimit}`;
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["api.openalex.org"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseOpenAlexWorksPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "crossref") {
      const url = displayDoiQuery
        ? `https://api.crossref.org/works/${encodeURIComponent(displayDoiQuery)}`
        : `https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=${perSourceLimit}`;
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["api.crossref.org"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseCrossrefWorksPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "europepmc") {
      const epmcQuery = buildEuropePmcQueryString(
        q,
        displayDoiQuery,
        Boolean(options?.hasEnglishSibling),
      );
      if (!epmcQuery) {
        return {
          items: [],
          trace: {
            source,
            query: q,
            status: "ok",
            count: 0,
            durationMs: 0,
            message: "已由英文学术检索式合并覆盖",
          },
        };
      }
      const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(epmcQuery)}&resultType=core&format=json&pageSize=${perSourceLimit}`;
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/json",
        timeoutMs: EUROPE_PMC_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["www.ebi.ac.uk"],
      });
      const items =
        status === 404 || !bodyText.trim()
          ? []
          : parseEuropePmcSearchPayload(JSON.parse(bodyText), q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    if (source === "arxiv") {
      const url = buildArxivQueryUrl(q, displayDoiQuery, perSourceLimit);
      if (!url) {
        return {
          items: [],
          trace: {
            source,
            query: q,
            status: "ok",
            count: 0,
            durationMs: 0,
            message: "已由英文学术检索式合并覆盖",
          },
        };
      }
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, url, {
        accept: "application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal,
        allowedRedirectHosts: ["export.arxiv.org", "arxiv.org"],
      });
      const items = status === 404 || !bodyText.trim() ? [] : parseArxivAtomXml(bodyText, q);
      return {
        items,
        trace: {
          source,
          query: q,
          status: "ok",
          count: items.length,
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }

    // semanticscholar (supports direct DOI endpoint or concise keyword query)
    const s2Fields =
      "title,abstract,year,venue,authors,citationCount,isOpenAccess,openAccessPdf,externalIds";
    const s2CompactQuery =
      buildEuropePmcQueryString(q, undefined, false) ?? q;
    const s2Url =
      displayDoiQuery && !isArxivCanonicalDoi(displayDoiQuery)
        ? `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(displayDoiQuery)}?fields=${s2Fields}`
        : `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(s2CompactQuery)}&limit=${perSourceLimit}&fields=${s2Fields}`;
    const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, s2Url, {
      accept: "application/json",
      timeoutMs: SOURCE_TIMEOUT_MS,
      maxBytes: MAX_API_PAYLOAD_BYTES,
      callerSignal,
      allowedRedirectHosts: ["api.semanticscholar.org"],
    });
    const items =
      status === 404 || !bodyText.trim()
        ? []
        : parseSemanticScholarSearchPayload(JSON.parse(bodyText), q);
    return {
      items,
      trace: {
        source,
        query: q,
        status: "ok",
        count: items.length,
        durationMs: Math.max(0, Date.now() - startedAt),
      },
    };
  } catch (error) {
    callerSignal?.throwIfAborted();
    const durationMs = Math.max(0, Date.now() - startedAt);

    if (error instanceof PublicHttpStatusError) {
      const isRateLimited =
        error.status === 429 || (source === "semanticscholar" && error.status >= 500);
      return {
        items: [],
        trace: {
          source,
          query: q,
          status: isRateLimited ? "rate_limited" : "error",
          count: 0,
          durationMs,
          message: error.message,
        },
      };
    }

    if (
      error instanceof Error &&
      (error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        /timeout|timed out|aborted/i.test(error.message))
    ) {
      return {
        items: [],
        trace: {
          source,
          query: q,
          status: "timeout",
          count: 0,
          durationMs,
          message: "请求超时",
        },
      };
    }

    return {
      items: [],
      trace: {
        source,
        query: q,
        status: "error",
        count: 0,
        durationMs,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

function chooseRicherAuthorList(a: readonly string[], b: readonly string[]): string[] {
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  if (b.length > a.length) return [...b];
  if (a.length > b.length) return [...a];
  return b.join("").length > a.join("").length ? [...b] : [...a];
}

function choosePreferredDoi(a?: string, b?: string): string | undefined {
  const cleanA = cleanDisplayDoi(a) || undefined;
  const cleanB = cleanDisplayDoi(b) || undefined;
  if (!cleanA) return cleanB;
  if (!cleanB) return cleanA;
  if (isArxivCanonicalDoi(cleanA) && !isArxivCanonicalDoi(cleanB)) return cleanB;
  if (!isArxivCanonicalDoi(cleanA) && isArxivCanonicalDoi(cleanB)) return cleanA;
  return cleanA;
}

function choosePreferredJournal(a?: string, b?: string): string | undefined {
  const ja = a?.trim() ?? "";
  const jb = b?.trim() ?? "";
  if (!ja) return jb || undefined;
  if (!jb) return ja || undefined;
  const isPreprintVenue = (v: string) => /^(?:arxiv|biorxiv|medrxiv|chemrxiv|preprints?)\b/i.test(v);
  if (isPreprintVenue(ja) && !isPreprintVenue(jb)) return jb;
  if (!isPreprintVenue(ja) && isPreprintVenue(jb)) return ja;
  return jb.length > ja.length ? jb : ja;
}

function choosePreferredTitle(a: string, b: string): string {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta || ta.toLowerCase() === "untitled") return tb || ta;
  if (!tb || tb.toLowerCase() === "untitled") return ta;
  const isAllCaps = (s: string) => s.length >= 10 && s === s.toUpperCase() && s !== s.toLowerCase();
  if (isAllCaps(ta) && !isAllCaps(tb)) return tb;
  if (!isAllCaps(ta) && isAllCaps(tb)) return ta;
  return tb.length > ta.length ? tb : ta;
}

function mergeSnippets(
  existing: readonly PublicFullTextSnippet[],
  incoming: readonly PublicFullTextSnippet[],
): PublicFullTextSnippet[] {
  if (existing.length === 0) return [...incoming];
  if (incoming.length === 0) return [...existing];
  const out = [...existing];
  const seen = new Set(
    existing.map((s) => `${s.section.toLowerCase()}::${s.text.slice(0, 120).toLowerCase()}`),
  );
  for (const s of incoming) {
    const key = `${s.section.toLowerCase()}::${s.text.slice(0, 120).toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

function fuseTwoPaperItems(
  existing: PublicLookupPaperItem,
  incoming: PublicLookupPaperItem,
): PublicLookupPaperItem {
  const doi = choosePreferredDoi(existing.doi, incoming.doi);
  const title = choosePreferredTitle(existing.title, incoming.title);
  const authors = chooseRicherAuthorList(existing.authors, incoming.authors);
  const year = existing.year ?? incoming.year;
  const journal = choosePreferredJournal(existing.journal, incoming.journal);
  const volume = existing.volume ?? incoming.volume;
  const issue = existing.issue ?? incoming.issue;
  const pages = existing.pages ?? incoming.pages;
  const pmcid = existing.pmcid ?? incoming.pmcid;
  const pmid = existing.pmid ?? incoming.pmid;
  const arxivId = existing.arxivId ?? incoming.arxivId;

  const openAccessPdfUrl = existing.openAccessPdfUrl ?? incoming.openAccessPdfUrl;
  const isOpenAccess = Boolean(
    existing.isOpenAccess || incoming.isOpenAccess || openAccessPdfUrl || pmcid || arxivId,
  );

  const hasPublishedJournal =
    Boolean(doi && !isArxivCanonicalDoi(doi)) &&
    Boolean(journal && !/^(?:arxiv|biorxiv|medrxiv|chemrxiv)\b/i.test(journal));
  const isPreprint = hasPublishedJournal
    ? undefined
    : existing.isPreprint || incoming.isPreprint
      ? true
      : undefined;

  const citationCount =
    existing.citationCount !== undefined && incoming.citationCount !== undefined
      ? Math.max(existing.citationCount, incoming.citationCount)
      : (existing.citationCount ?? incoming.citationCount);

  const abstractA = existing.abstract?.trim() ?? "";
  const abstractB = incoming.abstract?.trim() ?? "";
  const abstract = (abstractB.length > abstractA.length ? abstractB : abstractA) || undefined;

  const fullTextSnippets = mergeSnippets(existing.fullTextSnippets, incoming.fullTextSnippets);

  const matchedSources: PublicAcademicSourceID[] = [...existing.matchedSources];
  for (const src of incoming.matchedSources) {
    if (!matchedSources.includes(src)) matchedSources.push(src);
  }

  const matchedQueries: string[] = [...existing.matchedQueries];
  for (const q of incoming.matchedQueries) {
    if (!matchedQueries.includes(q)) matchedQueries.push(q);
  }

  const url = doi ? `https://doi.org/${doi}` : (existing.url ?? incoming.url);
  const id = doi
    ? `doi:${normalizeDoi(doi)}`
    : pmcid
      ? `pmcid:${pmcid}`
      : arxivId
        ? `arxiv:${arxivId.replace(/v\d+$/i, "").toLowerCase()}`
        : existing.id;

  return {
    id,
    title,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(journal ? { journal } : {}),
    ...(volume ? { volume } : {}),
    ...(issue ? { issue } : {}),
    ...(pages ? { pages } : {}),
    ...(doi ? { doi } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(pmid ? { pmid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(url ? { url } : {}),
    ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
    isOpenAccess,
    ...(isPreprint ? { isPreprint: true } : {}),
    ...(citationCount !== undefined ? { citationCount } : {}),
    ...(abstract ? { abstract } : {}),
    fullTextSnippets,
    matchedSources,
    matchedQueries,
    relevanceScore: Math.max(existing.relevanceScore, incoming.relevanceScore),
    ...(existing.localPreviewPaperId || incoming.localPreviewPaperId
      ? { localPreviewPaperId: existing.localPreviewPaperId ?? incoming.localPreviewPaperId }
      : {}),
    ...(existing.localPdfPath || incoming.localPdfPath
      ? { localPdfPath: existing.localPdfPath ?? incoming.localPdfPath }
      : {}),
  };
}

/**
 * Deduplicates and fuses items across all public sources and queries by normalized DOI (primary key),
 * base arXiv ID, and normalized NFKC alphanumeric title (secondary key when DOI is absent on one side
 * or matches / upgrades an arXiv canonical DOI).
 */
export function deduplicateAndFusePublicItems(
  rawItems: readonly PublicLookupPaperItem[],
): PublicLookupPaperItem[] {
  const clusters: PublicLookupPaperItem[] = [];
  const byDoi = new Map<string, number>();
  const byArxiv = new Map<string, number>();
  const byTitle = new Map<string, number>();

  const registerClusterKeys = (item: PublicLookupPaperItem, index: number) => {
    const normDoi = normalizeDoi(item.doi);
    if (normDoi && !byDoi.has(normDoi)) {
      byDoi.set(normDoi, index);
    }
    const bArxiv = baseArxivId(item.arxivId ?? arxivIdFromDoi(item.doi));
    if (bArxiv && !byArxiv.has(bArxiv)) {
      byArxiv.set(bArxiv, index);
    }
    const normTitle = normalizeTitleComparisonKey(item.title);
    if (normTitle.length >= 4 && !byTitle.has(normTitle)) {
      byTitle.set(normTitle, index);
    }
  };

  for (const incoming of rawItems) {
    const normDoi = normalizeDoi(incoming.doi);
    const bArxiv = baseArxivId(incoming.arxivId ?? arxivIdFromDoi(incoming.doi));
    const normTitle = normalizeTitleComparisonKey(incoming.title);

    let matchIdx: number | undefined;
    if (normDoi && byDoi.has(normDoi)) {
      matchIdx = byDoi.get(normDoi);
    } else if (bArxiv && byArxiv.has(bArxiv)) {
      matchIdx = byArxiv.get(bArxiv);
    } else if (normTitle.length >= 4 && byTitle.has(normTitle)) {
      const candidateIdx = byTitle.get(normTitle)!;
      const existing = clusters[candidateIdx];
      const existingDoi = normalizeDoi(existing.doi);
      if (
        !existingDoi ||
        !normDoi ||
        existingDoi === normDoi ||
        isArxivCanonicalDoi(existingDoi) ||
        isArxivCanonicalDoi(normDoi)
      ) {
        matchIdx = candidateIdx;
      }
    }

    if (matchIdx !== undefined) {
      const merged = fuseTwoPaperItems(clusters[matchIdx], incoming);
      clusters[matchIdx] = merged;
      registerClusterKeys(merged, matchIdx);
    } else {
      const newIdx = clusters.length;
      clusters.push(incoming);
      registerClusterKeys(incoming, newIdx);
    }
  }

  return clusters;
}

export function scorePublicLookupPaper(
  item: PublicLookupPaperItem,
  primaryQuery: string,
  executedQueries: readonly string[],
): number {
  let score = 0;
  const primaryDoi = extractDoiQuery(primaryQuery);
  if (primaryDoi && item.doi && normalizeDoi(primaryDoi) === normalizeDoi(item.doi)) {
    score += 60;
  }

  const primaryKeywords = tokenizeQueryKeywords([primaryQuery]);
  const allKeywords = tokenizeQueryKeywords(executedQueries);
  const secondaryKeywords = allKeywords.filter((k) => !primaryKeywords.includes(k));

  const titleLower = item.title.normalize("NFKC").toLowerCase();
  const abstractLower = (item.abstract ?? "").normalize("NFKC").toLowerCase();
  const snippetsLower = item.fullTextSnippets
    .map((s) => `${s.section} ${s.text}`)
    .join(" ")
    .normalize("NFKC")
    .toLowerCase();

  const trimmedPhrase = primaryQuery.trim().normalize("NFKC").toLowerCase();
  if (trimmedPhrase.length >= 4 && titleLower.includes(trimmedPhrase)) {
    score += 10;
  }

  for (const kw of primaryKeywords) {
    if (titleLower.includes(kw)) score += 5;
    if (abstractLower.includes(kw)) score += 2;
    if (snippetsLower.includes(kw)) score += 1.5;
  }

  for (const kw of secondaryKeywords) {
    if (titleLower.includes(kw)) score += 2.2;
    if (abstractLower.includes(kw)) score += 0.9;
    if (snippetsLower.includes(kw)) score += 0.8;
  }

  if (abstractLower.length >= 80) {
    score += 1.5;
  }
  if (item.fullTextSnippets.length > 0) {
    score += 3 + Math.min(item.fullTextSnippets.length, 3) * 1.2;
  }

  // Multi-source corroboration + multi-query match + Open-Access + log(citations + 1)
  score += Math.max(0, item.matchedSources.length - 1) * 3.5;
  score += Math.max(0, item.matchedQueries.length - 1) * 1.5;
  if (item.isOpenAccess) score += 2.5;
  if (item.openAccessPdfUrl) score += 1.5;
  score += Math.log1p(Math.max(0, item.citationCount ?? 0)) * 1.25;

  return Math.round(score * 100) / 100;
}

type PreviewPaperWithMeta = Paper & {
  doi?: string;
  attachmentRole?: "main" | "supplement";
};

export interface PublicPaperLookupContext {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  localRecords?: readonly UnifiedLiteratureRecord[];
  library?: LibraryData;
  resolveLibraryPdfPath?: (paperId: string) => string | undefined;
}

function attachLocalLibraryLinks(
  items: readonly PublicLookupPaperItem[],
  context: PublicPaperLookupContext,
): PublicLookupPaperItem[] {
  const localRecords = context.localRecords ?? [];
  const libraryPapers = (context.library?.papers ?? []) as PreviewPaperWithMeta[];
  if (localRecords.length === 0 && libraryPapers.length === 0) {
    return [...items];
  }

  const libraryIdSet = new Set(libraryPapers.map((p) => p.id));
  const previewByDoi = new Map<string, string>();
  const previewByTitle = new Map<string, string>();

  for (const paper of libraryPapers) {
    if (paper.attachmentRole === "supplement") continue;
    const normDoi = normalizeDoi(paper.doi);
    if (normDoi && !previewByDoi.has(normDoi)) {
      previewByDoi.set(normDoi, paper.id);
    }
    const normTitle = normalizeTitleComparisonKey(paper.title);
    if (normTitle.length >= 6 && !previewByTitle.has(normTitle)) {
      previewByTitle.set(normTitle, paper.id);
    }
  }

  const recordByDoi = new Map<string, UnifiedLiteratureRecord>();
  const recordByTitle = new Map<string, UnifiedLiteratureRecord>();
  for (const rec of localRecords) {
    const normDoi = normalizeDoi(rec.doi);
    if (normDoi && !recordByDoi.has(normDoi)) {
      recordByDoi.set(normDoi, rec);
    }
    const normTitle = normalizeTitleComparisonKey(rec.title);
    if (normTitle.length >= 6 && !recordByTitle.has(normTitle)) {
      recordByTitle.set(normTitle, rec);
    }
  }

  return items.map((item) => {
    const normDoi = normalizeDoi(item.doi);
    const normTitle = normalizeTitleComparisonKey(item.title);
    const matchedRecord =
      (normDoi ? recordByDoi.get(normDoi) : undefined) ??
      (normTitle.length >= 6 ? recordByTitle.get(normTitle) : undefined);

    const localPreviewPaperId =
      (matchedRecord?.previewPaperId && libraryIdSet.has(matchedRecord.previewPaperId)
        ? matchedRecord.previewPaperId
        : undefined) ??
      (normDoi ? previewByDoi.get(normDoi) : undefined) ??
      (normTitle.length >= 6 ? previewByTitle.get(normTitle) : undefined);

    let localPdfPath =
      matchedRecord?.pdfPath && existsSync(matchedRecord.pdfPath)
        ? matchedRecord.pdfPath
        : undefined;
    if (!localPdfPath && localPreviewPaperId && context.resolveLibraryPdfPath) {
      const candidatePath = context.resolveLibraryPdfPath(localPreviewPaperId);
      if (candidatePath && existsSync(candidatePath)) {
        localPdfPath = candidatePath;
      }
    }

    if (!localPreviewPaperId && !localPdfPath) return item;
    return {
      ...item,
      ...(localPreviewPaperId ? { localPreviewPaperId } : {}),
      ...(localPdfPath ? { localPdfPath } : {}),
    };
  });
}

/**
 * Autonomous multi-query zero-key public academic paper lookup pipeline across
 * OpenAlex, Crossref, Europe PMC (+ JATS fullTextXML snippets), arXiv, and Semantic Scholar.
 */
export async function runPublicPaperLookup(
  request: PublicPaperLookupRequest,
  context: PublicPaperLookupContext = {},
): Promise<PublicPaperLookupResponse> {
  const startedAt = Date.now();
  const fetchImpl = createDesktopPublicFetch(context.fetchImpl);
  const primaryQuery = typeof request.query === "string" ? request.query.trim() : "";

  const sourcesQueried: PublicAcademicSourceID[] = [];
  const requestedSources =
    request.sources && request.sources.length > 0 ? request.sources : ALL_PUBLIC_SOURCE_IDS;
  for (const src of requestedSources) {
    if (ALL_PUBLIC_SOURCE_IDS.includes(src) && !sourcesQueried.includes(src)) {
      sourcesQueried.push(src);
    }
  }
  if (sourcesQueried.length === 0) {
    sourcesQueried.push(...ALL_PUBLIC_SOURCE_IDS);
  }

  if (!primaryQuery) {
    return {
      query: "",
      executedQueries: [],
      sourcesQueried,
      items: [],
      traces: [],
      totalRawHits: 0,
      deduplicatedCount: 0,
      openAccessCount: 0,
      durationMs: 0,
    };
  }

  // Deduplicate queries case-insensitively, up to 4 unique queries total
  const executedQueries: string[] = [];
  const seenQueries = new Set<string>();
  for (const rawQ of [primaryQuery, ...(request.expandedQueries ?? [])]) {
    if (typeof rawQ !== "string") continue;
    const trimmed = rawQ.trim();
    if (!trimmed) continue;
    const key = trimmed.normalize("NFKC").toLowerCase();
    if (!seenQueries.has(key)) {
      seenQueries.add(key);
      executedQueries.push(trimmed);
    }
    if (executedQueries.length >= 4) break;
  }

  const limit = Math.min(Math.max(Math.trunc(request.limit ?? 20), 1), 60);
  const perSourceLimit = Math.min(
    Math.max(Math.ceil(limit / Math.max(1, executedQueries.length)) + 3, 6),
    15,
  );

  const hasEnglishQuery = executedQueries.some((q) => !/[\u4e00-\u9fff]/u.test(q));
  const preferredS2Query =
    executedQueries.find((q) => !/[\u4e00-\u9fff]/u.test(q)) ?? executedQueries[0]!;

  // Fan out concurrently across (query, source) pairs via Promise.allSettled.
  // Note: Semantic Scholar's unauthenticated public API enforces 1 RPS per IP, so we send
  // only the single highest-signal query to `semanticscholar` instead of self-triggering HTTP 429.
  const callSpecs: Array<{ query: string; source: PublicAcademicSourceID }> = [];
  for (const q of executedQueries) {
    for (const src of sourcesQueried) {
      if (src === "semanticscholar" && q !== preferredS2Query) {
        continue;
      }
      callSpecs.push({ query: q, source: src });
    }
  }

  const settled = await Promise.allSettled(
    callSpecs.map((spec) =>
      querySinglePublicSource(
        spec.source,
        spec.query,
        spec.source === "semanticscholar" ? Math.min(Math.max(limit, 10), 20) : perSourceLimit,
        fetchImpl,
        context.signal,
        { hasEnglishSibling: hasEnglishQuery },
      ),
    ),
  );

  const rawItems: PublicLookupPaperItem[] = [];
  const traces: PublicSourceTraceEntry[] = [];

  settled.forEach((outcome, index) => {
    const spec = callSpecs[index];
    if (outcome.status === "fulfilled") {
      traces.push(outcome.value.trace);
      rawItems.push(...outcome.value.items);
    } else {
      traces.push({
        source: spec.source,
        query: spec.query,
        status: "error",
        count: 0,
        durationMs: 0,
        message:
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
      });
    }
  });

  const totalRawHits = rawItems.length;
  let fused = deduplicateAndFusePublicItems(rawItems);

  // Apply yearFrom / yearTo / openAccessOnly filters
  if (request.yearFrom !== undefined) {
    fused = fused.filter((item) => item.year !== undefined && item.year >= request.yearFrom!);
  }
  if (request.yearTo !== undefined) {
    fused = fused.filter((item) => item.year !== undefined && item.year <= request.yearTo!);
  }
  if (request.openAccessOnly) {
    fused = fused.filter((item) => item.isOpenAccess);
  }

  // Filter zero-overlap off-topic items on multi-keyword topic searches
  const isExactIdLookup =
    Boolean(extractDoiQuery(primaryQuery)) || Boolean(normalizeArxivIdValue(primaryQuery));
  const topicKeywords = tokenizeQueryKeywords(executedQueries);
  if (!isExactIdLookup && topicKeywords.length >= 2 && fused.length > 3) {
    const overlapping = fused.filter((item) => {
      const hay = `${item.title} ${item.abstract ?? ""}`.normalize("NFKC").toLowerCase();
      return topicKeywords.some((kw) => hay.includes(kw));
    });
    if (overlapping.length > 0) {
      fused = overlapping;
    }
  }

  const totalDeduplicatedPool = fused.length;

  // Preliminary scoring to pick top 4 Open-Access PMCID candidates for Europe PMC JATS fullTextXML extraction
  fused = fused
    .map((item) => ({
      ...item,
      relevanceScore: scorePublicLookupPaper(item, primaryQuery, executedQueries),
    }))
    .sort(
      (a, b) =>
        b.relevanceScore - a.relevanceScore ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        (b.year ?? 0) - (a.year ?? 0),
    );

  const epmcNetworkTraces = traces.filter(
    (t) => t.source === "europepmc" && !t.message?.includes("合并覆盖"),
  );
  const epmcReachable =
    epmcNetworkTraces.length === 0 ||
    epmcNetworkTraces.some((t) => t.status === "ok");

  if (request.includeFullTextSnippets !== false && epmcReachable) {
    const snippetTargets: Array<{ index: number; pmcid: string }> = [];
    for (let i = 0; i < fused.length && snippetTargets.length < 4; i += 1) {
      const candidate = fused[i];
      if (
        candidate.isOpenAccess &&
        candidate.pmcid &&
        VALID_PMCID_PATTERN.test(candidate.pmcid)
      ) {
        snippetTargets.push({ index: i, pmcid: candidate.pmcid });
      }
    }

    if (snippetTargets.length > 0) {
      const snippetQuery = executedQueries.join(" ");
      const snippetOutcomes = await Promise.allSettled(
        snippetTargets.map((target) =>
          fetchEuropePmcFullTextSnippets(
            target.pmcid,
            snippetQuery,
            fetchImpl,
            context.signal,
          ),
        ),
      );

      snippetOutcomes.forEach((res, idx) => {
        if (res.status === "fulfilled" && res.value.length > 0) {
          const itemIdx = snippetTargets[idx].index;
          const prev = fused[itemIdx];
          fused[itemIdx] = {
            ...prev,
            fullTextSnippets: mergeSnippets(prev.fullTextSnippets, res.value),
          };
        }
      });
    }
  }

  // Final relevance scoring, sorting, limit slicing, and local Preview cross-referencing
  const scoredAndSorted = fused
    .map((item) => ({
      ...item,
      relevanceScore: scorePublicLookupPaper(item, primaryQuery, executedQueries),
    }))
    .sort(
      (a, b) =>
        b.relevanceScore - a.relevanceScore ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        (b.year ?? 0) - (a.year ?? 0),
    )
    .slice(0, limit);

  const items = attachLocalLibraryLinks(scoredAndSorted, context);
  const deduplicatedCount = Math.max(items.length, totalDeduplicatedPool);
  const openAccessCount = items.filter((item) => item.isOpenAccess).length;

  return {
    query: primaryQuery,
    executedQueries,
    sourcesQueried,
    items,
    traces,
    totalRawHits,
    deduplicatedCount,
    openAccessCount,
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

async function saveVerifiedEuropePmcPdf(
  fetchImpl: typeof fetch,
  pmcidValue: string,
  saveRoot: string,
  callerSignal?: AbortSignal,
): Promise<{ path: string; source: string; detail: string; supplements: LiteratureSupplementItem[] }> {
  const pmcid = normalizePmcidValue(pmcidValue);
  if (!pmcid || !VALID_PMCID_PATTERN.test(pmcid)) {
    throw new Error("无效的 PMCID 标识符。");
  }
  const timeout = AbortSignal.timeout(45_000);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
  signal.throwIfAborted();

  const endpoint = `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`;
  let response = await fetchImpl(endpoint, {
    method: "GET",
    headers: {
      Accept: "application/pdf",
      "User-Agent": PUBLIC_LOOKUP_USER_AGENT,
    },
    credentials: "omit",
    redirect: "manual",
    signal,
  });

  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const loc = response.headers.get("location") ?? "";
    await response.body?.cancel().catch(() => undefined);
    const nextUrl = new URL(loc, endpoint);
    if (
      nextUrl.protocol !== "https:" ||
      nextUrl.hostname.toLowerCase() !== "europepmc.org" ||
      nextUrl.port ||
      nextUrl.username ||
      nextUrl.password
    ) {
      throw new Error("Europe PMC 返回了非预期的外部重定向。");
    }
    response = await fetchImpl(nextUrl.href, {
      method: "GET",
      headers: {
        Accept: "application/pdf",
        "User-Agent": PUBLIC_LOOKUP_USER_AGENT,
      },
      credentials: "omit",
      redirect: "error",
      signal,
    });
  }

  checkPublicResponse(response);
  const bytes = await readBoundedBuffer(response, MAX_PDF_BYTES);

  if (
    bytes.byteLength < 16 ||
    !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    !bytes.subarray(-2048).includes("%%EOF")
  ) {
    throw new Error("Europe PMC 返回的内容不是完整有效的 PDF 文档。");
  }

  const name = `europepmc-${pmcid}`;
  await mkdir(saveRoot, { recursive: true });
  const root = await realpath(saveRoot);
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  const resolvedDir = await realpath(dir);
  if (dirname(resolvedDir) !== root || resolvedDir !== dir) {
    throw new Error("文献路径不在所选下载目录中。");
  }
  const filePath = join(dir, `${name}.pdf`);
  signal.throwIfAborted();

  try {
    await atomicWriteFile(filePath, bytes, { replace: false });
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== "EEXIST" ||
      (await realpath(filePath)) !== filePath ||
      !(await readFile(filePath)).equals(bytes)
    ) {
      throw error;
    }
  }

  return {
    path: filePath,
    source: "europepmc-oa",
    detail: `Europe PMC Open Access · ${pmcid}`,
    supplements: [],
  };
}

function deriveVerifiedIdsFromTrustedHintUrl(openAccessPdfUrl?: string): {
  arxivId?: string;
  pmcid?: string;
} {
  const cleanUrl = cleanHttpsUrl(openAccessPdfUrl);
  if (!cleanUrl) return {};
  try {
    const parsed = new URL(cleanUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === "arxiv.org" || host === "export.arxiv.org") {
      const m = /^\/pdf\/(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)(?:\.pdf)?$/i.exec(parsed.pathname);
      if (m) return { arxivId: m[1] };
    }
    if (host === "europepmc.org" || host === "www.ebi.ac.uk") {
      const accid = parsed.searchParams.get("accid");
      const fromParam = normalizePmcidValue(accid ?? undefined);
      if (fromParam) return { pmcid: fromParam };
      const pathMatch = /\/(PMC[1-9]\d{1,11})(?:\/|$)/i.exec(parsed.pathname);
      if (pathMatch) return { pmcid: pathMatch[1].toUpperCase() };
    }
  } catch {
    // Ignore malformed hint URL; never fetch it directly.
  }
  return {};
}

export interface FetchPublicPaperPdfOptions {
  saveRoot: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onSavedPdf?: (saved: {
    pdfPath: string;
    pdfSha256: string;
    source: string;
    detail: string;
    isPreprint?: boolean;
    supplements: LiteratureSupplementItem[];
  }) => Promise<{
    recordId: string;
    previewPaperId?: string;
    alreadyInPreview?: boolean;
  }>;
}

/**
 * Verified zero-cookie, zero-arbitrary-URL public Open-Access PDF retriever.
 * Tries in strict verified order:
 *  1. arXiv (`arxivId` or `10.48550/arxiv.*` via `openArticle`)
 *  2. NCBI PMC OA S3 bucket (`pmcid` + `doi` via `openArticle` with MD5 check) / JOSS
 *  3. Verified institutional & preprint repositories (`articleProvider(doi)` via `openRepositoryArticle`)
 *  4. OpenAlex verified OA locations across trusted `pdfOrigins` (`openIndexedArticle`)
 *  5. Europe PMC verified backend PDF (`pmcid` -> `ptpmcrender.fcgi`, `%PDF-` & `%%EOF` verified)
 */
export async function fetchPublicPaperPdf(
  request: PublicPaperFetchPdfRequest,
  options: FetchPublicPaperPdfOptions,
): Promise<PublicPaperFetchPdfResult> {
  const fetchImpl = createDesktopPublicFetch(options.fetchImpl);
  const cleanDoi = cleanDisplayDoi(request.doi) || undefined;
  const normDoi = normalizeDoi(cleanDoi);
  const hinted = deriveVerifiedIdsFromTrustedHintUrl(request.openAccessPdfUrl);

  const arxivId =
    normalizeArxivIdValue(request.arxivId) ??
    arxivIdFromDoi(cleanDoi) ??
    hinted.arxivId;
  const pmcid = normalizePmcidValue(request.pmcid) ?? hinted.pmcid;

  const landingUrl = cleanDoi
    ? `https://doi.org/${cleanDoi}`
    : arxivId
      ? `https://arxiv.org/abs/${arxivId}`
      : pmcid
        ? `https://europepmc.org/article/PMC/${pmcid.replace(/^PMC/i, "")}`
        : undefined;

  let saved:
    | {
        path: string;
        source: string;
        detail: string;
        supplements: LiteratureSupplementItem[];
        isPreprint?: boolean;
      }
    | undefined;

  // 1. arXiv verified PDF
  if (!saved && arxivId) {
    try {
      const arxivDoi = `10.48550/arxiv.${arxivId}`;
      const res = await openArticle(fetchImpl, arxivDoi, undefined, options.saveRoot, options.signal);
      if (res) {
        saved = { ...res, isPreprint: true };
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 2. NCBI PMC OA S3 bucket (with MD5 check) or JOSS via openArticle
  if (!saved && cleanDoi && !isArxivCanonicalDoi(cleanDoi) && (pmcid || /^10\.21105\/joss\./i.test(normDoi))) {
    try {
      const res = await openArticle(fetchImpl, cleanDoi, pmcid, options.saveRoot, options.signal);
      if (res) {
        saved = res;
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 3. Verified preprint & institutional repositories (Zenodo, bioRxiv/medRxiv, ChemRxiv, OSF, ResearchSquare, TechRxiv, JSS, TMU, Iowa State)
  if (!saved && normDoi && articleProvider(normDoi)) {
    try {
      const res = await openRepositoryArticle(fetchImpl, cleanDoi!, options.saveRoot, options.signal);
      if (res) {
        saved = res;
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 4. OpenAlex verified OA location across allowlisted scientific `pdfOrigins`
  if (!saved && cleanDoi && !isArxivCanonicalDoi(cleanDoi)) {
    try {
      const res = await openIndexedArticle(fetchImpl, cleanDoi, options.saveRoot, options.signal);
      if (res) {
        saved = res;
      }
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  // 5. Europe PMC verified backend PDF when valid PMCID is present
  if (!saved && pmcid && VALID_PMCID_PATTERN.test(pmcid)) {
    try {
      saved = await saveVerifiedEuropePmcPdf(fetchImpl, pmcid, options.saveRoot, options.signal);
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  if (!saved) {
    return {
      ok: false,
      error: "当前公开开放获取渠道暂未提供该论文的直接 PDF，可打开原文页核对。",
      ...(landingUrl ? { landingUrl } : {}),
    };
  }

  const pdfBytes = await readFile(saved.path);
  const pdfSha256 = createHash("sha256").update(pdfBytes).digest("hex");

  if (options.onSavedPdf) {
    const linked = await options.onSavedPdf({
      pdfPath: saved.path,
      pdfSha256,
      source: saved.source,
      detail: saved.detail,
      isPreprint: saved.isPreprint,
      supplements: saved.supplements,
    });
    return {
      ok: true,
      source: saved.source,
      detail: saved.detail,
      pdfPath: saved.path,
      recordId: linked.recordId,
      ...(linked.previewPaperId ? { previewPaperId: linked.previewPaperId } : {}),
      ...(linked.alreadyInPreview !== undefined
        ? { alreadyInPreview: linked.alreadyInPreview }
        : {}),
    };
  }

  return {
    ok: true,
    source: saved.source,
    detail: saved.detail,
    pdfPath: saved.path,
  };
}

/**
 * Converts a `PublicLookupPaperItem` into a `UnifiedLiteratureRecord` for seamless storage
 * and deduplication inside `LiteratureStore`.
 */
export function publicItemToUnifiedRecord(
  item: PublicLookupPaperItem,
  now = new Date().toISOString(),
): UnifiedLiteratureRecord {
  const base = normalizeRawPaperSearchRecord({
    doi: item.doi ?? "",
    pmid: item.pmid,
    pmcid: item.pmcid,
    arxivId: item.arxivId,
    paperId: item.doi || item.arxivId || item.pmcid || item.id,
    title: item.title,
    authors: item.authors,
    journal: item.journal ?? "",
    year: item.year,
    volume: item.volume,
    issue: item.issue,
    pages: item.pages,
    abstract: item.abstract ?? "",
    sources: item.matchedSources,
    url: item.url,
    pdfUrl: item.openAccessPdfUrl,
    citationCount: item.citationCount,
    isPreprint: item.isPreprint,
  });

  return {
    ...base,
    ...(item.doi
      ? {
          verified: {
            doiVerified: true,
            verifiedAt: now,
            verifiedSources: [...item.matchedSources],
          },
        }
      : {}),
    ...(item.localPreviewPaperId ? { previewPaperId: item.localPreviewPaperId } : {}),
    ...(item.localPdfPath
      ? { pdfPath: item.localPdfPath, downloadStatus: "downloaded" }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Zero-CLI public API DOI verification fallback across Crossref and OpenAlex.
 */
export async function verifyDoisViaPublicApis(
  dois: readonly string[],
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LiteratureDoiVerifyResponse> {
  const verifiedAt = new Date().toISOString();
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of dois) {
    const display = cleanDisplayDoi(raw);
    const norm = normalizeDoi(display);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      cleaned.push(display);
    }
    if (cleaned.length >= 50) break;
  }

  if (cleaned.length === 0) {
    return {
      requested: [],
      found: [],
      notFound: [],
      lookupFailed: [],
      verifiedAt,
    };
  }

  const found: UnifiedLiteratureRecord[] = [];
  const notFound: string[] = [];
  const lookupFailed: string[] = [];

  const results = await Promise.all(
    cleaned.map(async (targetDoi) => {
      const normTarget = normalizeDoi(targetDoi);
      const [oaRes, crRes] = await Promise.all([
        querySinglePublicSource("openalex", targetDoi, 1, fetchImpl, signal),
        querySinglePublicSource("crossref", targetDoi, 1, fetchImpl, signal),
      ]);

      const matchingItems = [...oaRes.items, ...crRes.items].filter(
        (item) => normalizeDoi(item.doi) === normTarget,
      );

      if (matchingItems.length > 0) {
        const fused = deduplicateAndFusePublicItems(matchingItems)[0];
        const rec = publicItemToUnifiedRecord(fused, verifiedAt);
        return { kind: "found" as const, doi: targetDoi, record: rec };
      }

      const bothErrored =
        oaRes.trace.status !== "ok" && crRes.trace.status !== "ok";
      if (bothErrored) {
        return { kind: "failed" as const, doi: targetDoi };
      }
      return { kind: "not_found" as const, doi: targetDoi };
    }),
  );

  for (const res of results) {
    if (res.kind === "found") found.push(res.record);
    else if (res.kind === "failed") lookupFailed.push(res.doi);
    else notFound.push(res.doi);
  }

  return {
    requested: cleaned,
    found: deduplicateSearchRecords(found),
    notFound,
    lookupFailed,
    verifiedAt,
  };
}

/**
 * Zero-key public full-text snippet search fallback powered by Europe PMC JATS `fullTextXML`
 * and open academic abstracts when `SEMANTIC_SCHOLAR_API_KEY` or `PaperSearch` CLI is absent.
 */
export async function searchSnippetsViaPublicApis(
  request: LiteratureSnippetRequest,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LiteratureSnippetResponse> {
  const query = request.query.trim();
  if (!query) {
    throw new Error("请输入正文片段检索关键词或科研问题。");
  }

  const limit = Math.min(Math.max(request.limit ?? 15, 1), 40);
  let yearFrom: number | undefined;
  let yearTo: number | undefined;
  if (request.year?.trim()) {
    const rangeMatch = /^(\d{4})\s*-\s*(\d{4})?$/.exec(request.year.trim());
    if (rangeMatch) {
      yearFrom = Number(rangeMatch[1]);
      if (rangeMatch[2]) yearTo = Number(rangeMatch[2]);
    } else if (/^\d{4}$/.test(request.year.trim())) {
      yearFrom = Number(request.year.trim());
      yearTo = yearFrom;
    }
  }

  const lookup = await runPublicPaperLookup(
    {
      query,
      sources: ["europepmc", "openalex", "arxiv", "crossref"],
      limit: Math.min(limit, 20),
      ...(yearFrom !== undefined ? { yearFrom } : {}),
      ...(yearTo !== undefined ? { yearTo } : {}),
      includeFullTextSnippets: true,
    },
    { fetchImpl, signal },
  );

  const items: LiteratureSnippetItem[] = [];
  let bodyCount = 0;
  let abstractCount = 0;

  for (const paper of lookup.items) {
    if (
      request.minCitationCount !== undefined &&
      (paper.citationCount ?? 0) < request.minCitationCount
    ) {
      continue;
    }
    if (
      request.venue?.trim() &&
      !(paper.journal ?? "").toLowerCase().includes(request.venue.trim().toLowerCase())
    ) {
      continue;
    }

    const paperMeta: LiteratureSnippetItem["paper"] = {
      paperId: paper.doi || paper.pmcid || paper.arxivId || paper.id,
      ...(paper.doi ? { doi: paper.doi } : {}),
      title: paper.title,
      authors: paper.authors,
      ...(paper.year !== undefined ? { year: paper.year } : {}),
      ...(paper.journal ? { journal: paper.journal } : {}),
      ...(paper.citationCount !== undefined ? { citationCount: paper.citationCount } : {}),
      ...(paper.url ? { url: paper.url } : {}),
    };

    if (paper.fullTextSnippets.length > 0) {
      for (let idx = 0; idx < paper.fullTextSnippets.length && items.length < limit; idx += 1) {
        const snip = paper.fullTextSnippets[idx];
        bodyCount += 1;
        items.push({
          id: `${paper.id}-body-${idx}`,
          contentKind: "body",
          section: snip.section,
          text: snip.text,
          score: paper.relevanceScore,
          paper: paperMeta,
        });
      }
    } else if (paper.abstract && items.length < limit) {
      abstractCount += 1;
      items.push({
        id: `${paper.id}-abs`,
        contentKind: "abstract",
        section: "Abstract",
        text: paper.abstract.slice(0, 560),
        score: paper.relevanceScore,
        paper: paperMeta,
      });
    }

    if (items.length >= limit) break;
  }

  return {
    query,
    total: items.length,
    bodyCount,
    abstractCount,
    titleCount: 0,
    requiresApiKey: false,
    configured: true,
    message:
      items.length > 0
        ? `已通过 Europe PMC 与 OpenAlex 公开接口检索到 ${items.length} 条原文与摘要片段（其中开放全文段落 ${bodyCount} 条）。`
        : "公开学术接口未检索到匹配的开放全文或摘要片段。",
    items,
  };
}

function openAlexWorkToCitationItem(
  rawWork: unknown,
  fallbackId: string,
): LiteratureCitationItem | undefined {
  const work = asRecord(rawWork);
  if (!work) return undefined;
  const title = stripJatsAndHtmlMarkup(work.display_name ?? work.title);
  if (!title) return undefined;
  const doi = cleanDisplayDoi(typeof work.doi === "string" ? work.doi : undefined) || undefined;
  const workId =
    typeof work.id === "string"
      ? work.id.replace(/^https?:\/\/openalex\.org\//i, "").trim()
      : fallbackId;
  const authorships = Array.isArray(work.authorships) ? work.authorships : [];
  const authors = authorships
    .map((a) => stripJatsAndHtmlMarkup(asRecord(asRecord(a)?.author)?.display_name))
    .filter(Boolean);
  const year = parseValidYear(work.publication_year);
  const venue =
    stripJatsAndHtmlMarkup(asRecord(asRecord(work.primary_location)?.source)?.display_name) ||
    undefined;
  const citationCount = parseNonNegativeInt(work.cited_by_count) ?? 0;
  const refWorks = Array.isArray(work.referenced_works) ? work.referenced_works.length : 0;

  return {
    paperId: workId || doi || fallbackId,
    ...(doi ? { doi } : {}),
    title,
    authors,
    ...(year !== undefined ? { year } : {}),
    ...(venue ? { venue } : {}),
    citationCount,
    referenceCount: refWorks,
    url: doi ? `https://doi.org/${doi}` : cleanHttpsUrl(work.id),
    source: "openalex",
  };
}

/**
 * Zero-key public API citation & reference lookup fallback via OpenAlex and Crossref.
 */
export async function lookupCitationsViaPublicApis(
  request: LiteratureCitationLookupRequest,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LiteratureCitationResponse> {
  const queriedAt = new Date().toISOString();
  const cleanDoi =
    cleanDisplayDoi(request.doi) ||
    (request.arxivId?.trim()
      ? `10.48550/arxiv.${request.arxivId.trim().replace(/^arXiv:/i, "").replace(/v\d+$/i, "")}`
      : "");
  const rawPaperId = request.paperId?.trim() ?? "";
  const doiFromPaperId = extractDoiQuery(rawPaperId);
  const targetDoi = cleanDoi || (doiFromPaperId ? cleanDisplayDoi(doiFromPaperId) : "");

  if (!targetDoi && !rawPaperId) {
    throw new Error("请提供 DOI、arXiv ID 或 Paper ID 以追踪引文关系。");
  }

  const wantReferences = request.relation === "references" || request.relation === "both";
  const wantCitations = request.relation === "citations" || request.relation === "both";

  const openAlexLookupUrl = targetDoi
    ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normalizeDoi(targetDoi))}`
    : /^W\d+$/i.test(rawPaperId)
      ? `https://api.openalex.org/works/${encodeURIComponent(rawPaperId.toUpperCase())}`
      : undefined;

  let openAlexWork: Record<string, unknown> | undefined;
  if (openAlexLookupUrl) {
    try {
      const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, openAlexLookupUrl, {
        accept: "application/json",
        timeoutMs: SOURCE_TIMEOUT_MS,
        maxBytes: MAX_API_PAYLOAD_BYTES,
        callerSignal: signal,
        allowedRedirectHosts: ["api.openalex.org"],
      });
      if (status === 200 && bodyText.trim()) {
        openAlexWork = asRecord(JSON.parse(bodyText));
      }
    } catch {
      signal?.throwIfAborted();
    }
  }

  const targetTitle = stripJatsAndHtmlMarkup(openAlexWork?.display_name ?? openAlexWork?.title) || undefined;
  const openAlexWorkId =
    typeof openAlexWork?.id === "string"
      ? openAlexWork.id.replace(/^https?:\/\/openalex\.org\//i, "").trim()
      : undefined;
  const citedByCount = parseNonNegativeInt(openAlexWork?.cited_by_count);

  let references: LiteratureCitationList | undefined;
  let citations: LiteratureCitationList | undefined;

  if (wantReferences) {
    const refIds = Array.isArray(openAlexWork?.referenced_works)
      ? openAlexWork.referenced_works
          .map((r) =>
            typeof r === "string" ? r.replace(/^https?:\/\/openalex\.org\//i, "").trim() : "",
          )
          .filter((id) => /^W\d+$/i.test(id))
      : [];

    if (refIds.length > 0) {
      try {
        const batchIds = refIds.slice(0, 35).join("|");
        const refUrl = `https://api.openalex.org/works?filter=openalex:${encodeURIComponent(batchIds)}&per-page=35`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, refUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: signal,
          allowedRedirectHosts: ["api.openalex.org"],
        });
        const results =
          status === 200 && bodyText.trim()
            ? (asRecord(JSON.parse(bodyText))?.results as unknown[] | undefined) ?? []
            : [];
        const papers = results
          .map((w, i) => openAlexWorkToCitationItem(w, `ref-${i}`))
          .filter((item): item is LiteratureCitationItem => Boolean(item));
        references = {
          target: targetDoi || openAlexWorkId || rawPaperId,
          relation: "references",
          provider: "openalex",
          total: refIds.length,
          notes:
            refIds.length > papers.length
              ? [`公开接口已返回前 ${papers.length} / ${refIds.length} 篇参考文献。`]
              : [],
          papers,
        };
      } catch {
        signal?.throwIfAborted();
      }
    }

    // Fallback to Crossref deposited reference list when OpenAlex referenced_works is empty
    if ((!references || references.papers.length === 0) && targetDoi) {
      try {
        const crUrl = `https://api.crossref.org/works/${encodeURIComponent(targetDoi)}`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, crUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: signal,
          allowedRedirectHosts: ["api.crossref.org"],
        });
        const msg = status === 200 && bodyText.trim() ? asRecord(asRecord(JSON.parse(bodyText))?.message) : undefined;
        const rawRefs = Array.isArray(msg?.reference) ? msg.reference : [];
        const papers: LiteratureCitationItem[] = [];
        rawRefs.slice(0, 50).forEach((rawRef, index) => {
          const r = asRecord(rawRef);
          if (!r) return;
          const refDoi = cleanDisplayDoi(typeof r.DOI === "string" ? r.DOI : undefined) || undefined;
          const refTitle =
            stripJatsAndHtmlMarkup(r["article-title"] ?? r["volume-title"] ?? r.unstructured) ||
            refDoi;
          if (!refTitle) return;
          const author = stripJatsAndHtmlMarkup(r.author);
          const year = parseValidYear(r.year);
          const venue = stripJatsAndHtmlMarkup(r["journal-title"]) || undefined;
          papers.push({
            paperId: refDoi ?? `crossref-ref-${index + 1}`,
            ...(refDoi ? { doi: refDoi } : {}),
            title: refTitle,
            authors: author ? [author] : [],
            ...(year !== undefined ? { year } : {}),
            ...(venue ? { venue } : {}),
            citationCount: 0,
            referenceCount: 0,
            ...(refDoi ? { url: `https://doi.org/${refDoi}` } : {}),
            source: "crossref",
            number: index + 1,
          });
        });
        references = {
          target: targetDoi,
          relation: "references",
          provider: "crossref",
          total: rawRefs.length,
          notes: [],
          papers,
        };
      } catch {
        signal?.throwIfAborted();
      }
    }

    if (!references) {
      references = {
        target: targetDoi || rawPaperId,
        relation: "references",
        provider: "openalex",
        total: 0,
        notes: ["公开引文索引中暂未收录该文献的参考文献列表。"],
        papers: [],
      };
    }
  }

  if (wantCitations) {
    if (openAlexWorkId) {
      try {
        const citesUrl = `https://api.openalex.org/works?filter=cites:${encodeURIComponent(openAlexWorkId)}&per-page=30&sort=cited_by_count:desc`;
        const { status, bodyText } = await fetchVerifiedPublicText(fetchImpl, citesUrl, {
          accept: "application/json",
          timeoutMs: SOURCE_TIMEOUT_MS,
          maxBytes: MAX_API_PAYLOAD_BYTES,
          callerSignal: signal,
          allowedRedirectHosts: ["api.openalex.org"],
        });
        const parsedObj = status === 200 && bodyText.trim() ? asRecord(JSON.parse(bodyText)) : undefined;
        const results = Array.isArray(parsedObj?.results) ? parsedObj.results : [];
        const metaTotal = parseNonNegativeInt(asRecord(parsedObj?.meta)?.count);
        const papers = results
          .map((w, i) => openAlexWorkToCitationItem(w, `cit-${i}`))
          .filter((item): item is LiteratureCitationItem => Boolean(item));
        citations = {
          target: targetDoi || openAlexWorkId,
          relation: "citations",
          provider: "openalex",
          total: metaTotal ?? citedByCount ?? papers.length,
          ...(citedByCount !== undefined ? { citedByCount } : {}),
          notes: [],
          papers,
        };
      } catch {
        signal?.throwIfAborted();
      }
    }

    if (!citations) {
      citations = {
        target: targetDoi || rawPaperId,
        relation: "citations",
        provider: "openalex",
        total: citedByCount ?? 0,
        ...(citedByCount !== undefined ? { citedByCount } : {}),
        notes: ["公开引文索引中暂未查到施引文献明细。"],
        papers: [],
      };
    }
  }

  return {
    ...(targetDoi ? { targetDoi } : {}),
    ...(targetTitle ? { targetTitle } : {}),
    ...(references ? { references } : {}),
    ...(citations ? { citations } : {}),
    queriedAt,
  };
}
