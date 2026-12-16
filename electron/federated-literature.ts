import { createHash } from "node:crypto";
import {
  cleanDisplayDoi,
  deduplicateSearchRecords,
  extractDoiQuery,
  normalizeDoi,
} from "../src/shared/literature/dedup.js";
import type {
  LiteratureCitationItem,
  LiteratureCitationLookupRequest,
  LiteratureCitationResponse,
  LiteratureDoiVerifyResponse,
  LiteratureSearchMode,
  LiteratureSearchRequest,
  LiteratureSearchResponse,
  LiteratureSnippetItem,
  LiteratureSnippetRequest,
  LiteratureSnippetResponse,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";

const USER_AGENT = "illuminate/0.15 (+https://github.com/TachibanaIcemoon/illuminate; mailto:research@illuminate.local)";
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

/**
 * Use Electron Chromium's network stack when running in the desktop main process
 * so Windows system proxy, campus PAC scripts, and EasyConnect SSL VPN virtual
 * adapters are automatically respected. Falls back to standard fetch in Node/Vitest.
 */
export async function campusAwareFetch(
  input: string | URL,
  init: RequestInit = {},
  customFetch?: typeof fetch,
): Promise<Response> {
  if (customFetch) return customFetch(input, init);
  const url = typeof input === "string" ? input : input.href;
  if (process.versions.electron && process.type === "browser") {
    const { session } = await import("electron");
    const netSession = session.fromPartition("illuminate-literature", { cache: false });
    return netSession.fetch(url, {
      ...init,
      credentials: "omit",
      cache: "no-store",
      bypassCustomProtocolHandlers: true,
    });
  }
  return fetch(url, { ...init, credentials: "omit", cache: "no-store" });
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
  headers: Record<string, string> = {},
): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const res = await campusAwareFetch(
      url,
      {
        method: "GET",
        redirect: "follow",
        signal: combined,
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT,
          ...headers,
        },
      },
      customFetch,
    );
    if (res.status === 429 && attempt === 0) {
      await res.body?.cancel().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 900));
      signal?.throwIfAborted();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${res.status}`);
    }
    return res.json();
  }
  throw new Error("HTTP 429");
}

async function fetchTextWithTimeout(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
  headers: Record<string, string> = {},
): Promise<string> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await campusAwareFetch(
    url,
    {
      method: "GET",
      redirect: "follow",
      signal: combined,
      headers: {
        "User-Agent": USER_AGENT,
        ...headers,
      },
    },
    customFetch,
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
}

function stableRecordId(seed: string): string {
  return "lit-" + createHash("sha256").update(seed).digest("hex").slice(0, 20);
}

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function reconstructOpenAlexAbstract(inverted: unknown): string {
  if (!inverted || typeof inverted !== "object" || Array.isArray(inverted)) return "";
  const words: string[] = [];
  for (const [token, positions] of Object.entries(inverted as Record<string, unknown>)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === "number" && Number.isInteger(pos) && pos >= 0 && pos < 20_000) {
        words[pos] = token;
      }
    }
  }
  return words.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function parseYearRange(year?: string, yearFrom?: number, yearTo?: number): { from?: number; to?: number } {
  let from = yearFrom;
  let to = yearTo;
  if (year) {
    const m = /^(\d{4})(?:\s*[-–]\s*(\d{4})?)?$/.exec(year.trim());
    if (m) {
      from ??= Number(m[1]);
      if (m[2]) to ??= Number(m[2]);
    }
  }
  return { from, to };
}

function parseOpenAlexWork(work: Record<string, unknown>, verifiedAt: string): UnifiedLiteratureRecord | undefined {
  const rawTitle = typeof work.display_name === "string" ? work.display_name : typeof work.title === "string" ? work.title : "";
  const title = stripHtml(rawTitle);
  if (!title) return undefined;

  const rawDoi = typeof work.doi === "string" ? cleanDisplayDoi(work.doi) : "";
  const doi = normalizeDoi(rawDoi) || undefined;
  const ids = (work.ids && typeof work.ids === "object" ? work.ids : {}) as Record<string, unknown>;
  const pmid = typeof ids.pmid === "string" ? ids.pmid.replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, "").replace(/\/$/, "") : undefined;
  const pmcidRaw = typeof ids.pmcid === "string" ? ids.pmcid.replace(/^https?:\/\/www\.ncbi\.nlm\.nih\.gov\/pmc\/articles\//i, "").replace(/\/$/, "") : undefined;
  const pmcid = pmcidRaw && /^PMC\d+$/i.test(pmcidRaw) ? pmcidRaw.toUpperCase() : undefined;
  const oaId = typeof work.id === "string" ? work.id.replace(/^https?:\/\/openalex\.org\//i, "") : undefined;

  const authorships = Array.isArray(work.authorships) ? work.authorships : [];
  const authors = authorships
    .map((a) => {
      const author = (a as Record<string, unknown>)?.author as Record<string, unknown> | undefined;
      return typeof author?.display_name === "string" ? author.display_name.trim() : "";
    })
    .filter(Boolean)
    .slice(0, 25);

  const primaryLoc = (work.primary_location && typeof work.primary_location === "object"
    ? work.primary_location
    : {}) as Record<string, unknown>;
  const sourceObj = (primaryLoc.source && typeof primaryLoc.source === "object"
    ? primaryLoc.source
    : {}) as Record<string, unknown>;
  const journal = typeof sourceObj.display_name === "string" ? sourceObj.display_name.trim() : "";
  const year = typeof work.publication_year === "number" ? work.publication_year : undefined;
  const citationCount = typeof work.cited_by_count === "number" ? work.cited_by_count : undefined;
  const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);

  const bestOa = (work.open_access && typeof work.open_access === "object" ? work.open_access : {}) as Record<string, unknown>;
  const bestOaLoc = (work.best_oa_location && typeof work.best_oa_location === "object" ? work.best_oa_location : {}) as Record<string, unknown>;
  const locations = Array.isArray(work.locations) ? (work.locations as Array<Record<string, unknown>>) : [];

  let pdfUrl =
    (typeof bestOaLoc.pdf_url === "string" && bestOaLoc.pdf_url) ||
    (typeof primaryLoc.pdf_url === "string" && primaryLoc.pdf_url) ||
    locations.map((l) => (typeof l?.pdf_url === "string" ? l.pdf_url : "")).find(Boolean) ||
    (typeof bestOa.oa_url === "string" && /\.pdf(?:$|[?#])/i.test(bestOa.oa_url) ? bestOa.oa_url : "") ||
    undefined;

  let arxivId: string | undefined;
  const arxivMatch = doi ? /^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(doi) : undefined;
  if (arxivMatch) {
    arxivId = arxivMatch[1];
    pdfUrl ||= `https://arxiv.org/pdf/${arxivId}.pdf`;
  }

  const landingUrl =
    (typeof primaryLoc.landing_page_url === "string" && primaryLoc.landing_page_url) ||
    (doi ? `https://doi.org/${doi}` : typeof work.id === "string" ? work.id : undefined);

  const isPreprint =
    Boolean(arxivId) ||
    primaryLoc.version === "submittedVersion" ||
    sourceObj.type === "repository";

  return {
    id: stableRecordId(doi || oaId || title),
    doi: doi || "",
    ...(pmid ? { pmid } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(oaId ? { paperId: oaId } : {}),
    title,
    authors,
    year,
    journal,
    abstract,
    citationCount,
    url: landingUrl,
    ...(pdfUrl ? { pdfUrl } : {}),
    ...(isPreprint ? { isPreprint: true } : {}),
    sources: ["openalex"],
    verified: doi
      ? {
          doiVerified: true,
          verifiedAt,
          verifiedSources: ["openalex"],
        }
      : undefined,
    downloadStatus: "none",
    supplements: [],
    createdAt: verifiedAt,
    updatedAt: verifiedAt,
  };
}

async function searchOpenAlex(
  req: LiteratureSearchRequest,
  maxResults: number,
  verifiedAt: string,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
): Promise<UnifiedLiteratureRecord[]> {
  const u = new URL("https://api.openalex.org/works");
  const q = req.query.trim();
  if (req.mode === "title") {
    u.searchParams.set("filter", `title.search:${q}`);
  } else {
    u.searchParams.set("search", q);
  }
  const { from, to } = parseYearRange(req.year, req.yearFrom, req.yearTo);
  const filters: string[] = [];
  if (req.mode === "title") filters.push(`title.search:${q}`);
  if (from) filters.push(`from_publication_date:${from}-01-01`);
  if (to) filters.push(`to_publication_date:${to}-12-31`);
  if (filters.length) u.searchParams.set("filter", filters.join(","));

  if (req.sortBy === "citations") {
    u.searchParams.set("sort", `cited_by_count:${req.sortOrder === "asc" ? "asc" : "desc"}`);
  } else if (req.sortBy === "date") {
    u.searchParams.set("sort", `publication_year:${req.sortOrder === "asc" ? "asc" : "desc"}`);
  }
  u.searchParams.set("per-page", String(Math.min(25, Math.max(5, maxResults))));
  u.searchParams.set("mailto", "research@illuminate.local");

  const data = (await fetchJsonWithTimeout(u.href, 9_000, signal, customFetch)) as Record<string, unknown>;
  const results = Array.isArray(data?.results) ? (data.results as Array<Record<string, unknown>>) : [];
  return results
    .map((item) => parseOpenAlexWork(item, verifiedAt))
    .filter((r): r is UnifiedLiteratureRecord => Boolean(r));
}

async function searchEuropePmc(
  req: LiteratureSearchRequest,
  maxResults: number,
  verifiedAt: string,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
): Promise<UnifiedLiteratureRecord[]> {
  const { from, to } = parseYearRange(req.year, req.yearFrom, req.yearTo);
  let q = req.mode === "author" ? `AUTH:"${req.query.trim()}"` : req.mode === "title" ? `TITLE:"${req.query.trim()}"` : req.query.trim();
  if (from || to) {
    q += ` AND (FIRST_PDATE:[${from ?? 1900}-01-01 TO ${to ?? 2099}-12-31])`;
  }
  const u = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
  u.searchParams.set("query", q);
  u.searchParams.set("format", "json");
  u.searchParams.set("resultType", "core");
  u.searchParams.set("pageSize", String(Math.min(20, Math.max(5, maxResults))));
  if (req.sortBy === "citations") u.searchParams.set("sort", "CITED desc");
  else if (req.sortBy === "date") u.searchParams.set("sort", "P_PDATE_D desc");

  const data = (await fetchJsonWithTimeout(u.href, 9_500, signal, customFetch)) as Record<string, unknown>;
  const listObj = (data?.resultList && typeof data.resultList === "object" ? data.resultList : {}) as Record<string, unknown>;
  const items = Array.isArray(listObj.result) ? (listObj.result as Array<Record<string, unknown>>) : [];
  const out: UnifiedLiteratureRecord[] = [];

  for (const item of items) {
    const title = stripHtml(typeof item.title === "string" ? item.title : "");
    if (!title) continue;
    const doi = normalizeDoi(typeof item.doi === "string" ? item.doi : "") || "";
    const pmid = typeof item.pmid === "string" ? item.pmid.trim() : undefined;
    const pmcid = typeof item.pmcid === "string" && /^PMC\d+$/i.test(item.pmcid.trim()) ? item.pmcid.trim().toUpperCase() : undefined;
    const year = typeof item.pubYear === "string" && /^\d{4}$/.test(item.pubYear) ? Number(item.pubYear) : undefined;
    const journalInfo = (item.journalInfo && typeof item.journalInfo === "object" ? item.journalInfo : {}) as Record<string, unknown>;
    const journalObj = (journalInfo.journal && typeof journalInfo.journal === "object" ? journalInfo.journal : {}) as Record<string, unknown>;
    const journal =
      (typeof journalObj.title === "string" && journalObj.title.trim()) ||
      (typeof item.journalTitle === "string" && item.journalTitle.trim()) ||
      "";
    const abstract = stripHtml(typeof item.abstractText === "string" ? item.abstractText : "");
    const citationCount = typeof item.citedByCount === "number" ? item.citedByCount : undefined;
    const authorString = typeof item.authorString === "string" ? item.authorString : "";
    const authors = authorString
      .split(/,\s*/)
      .map((s) => s.replace(/\.$/, "").trim())
      .filter(Boolean)
      .slice(0, 25);

    const ftListObj = (item.fullTextUrlList && typeof item.fullTextUrlList === "object" ? item.fullTextUrlList : {}) as Record<string, unknown>;
    const ftUrls = Array.isArray(ftListObj.fullTextUrl) ? (ftListObj.fullTextUrl as Array<Record<string, unknown>>) : [];
    const directPdf =
      ftUrls.find((uItem) => uItem?.documentStyle === "pdf" && typeof uItem?.url === "string")?.url as string | undefined;
    const pdfUrl =
      directPdf ||
      (pmcid && item.isOpenAccess === "Y"
        ? `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf`
        : undefined);

    out.push({
      id: stableRecordId(doi || pmcid || pmid || title),
      doi,
      ...(pmid ? { pmid } : {}),
      ...(pmcid ? { pmcid } : {}),
      title,
      authors,
      year,
      journal,
      abstract,
      citationCount,
      url: doi ? `https://doi.org/${doi}` : pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : undefined,
      ...(pdfUrl ? { pdfUrl } : {}),
      sources: ["europepmc"],
      ...(doi
        ? {
            verified: {
              doiVerified: true,
              verifiedAt,
              verifiedSources: ["europepmc"],
            },
          }
        : {}),
      downloadStatus: "none",
      supplements: [],
      createdAt: verifiedAt,
      updatedAt: verifiedAt,
    });
  }
  return out;
}

async function searchArxiv(
  req: LiteratureSearchRequest,
  maxResults: number,
  verifiedAt: string,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
): Promise<UnifiedLiteratureRecord[]> {
  const q = req.query.trim();
  // Skip arXiv if query contains pure Chinese characters without translation
  if (/^[\u4e00-\u9fff\s，。？、]+$/.test(q)) return [];
  const prefix = req.mode === "title" ? "ti:" : req.mode === "author" ? "au:" : "all:";
  const u = new URL("https://export.arxiv.org/api/query");
  u.searchParams.set("search_query", `${prefix}${q}`);
  u.searchParams.set("start", "0");
  u.searchParams.set("max_results", String(Math.min(15, Math.max(4, Math.ceil(maxResults / 2)))));
  if (req.sortBy === "date") {
    u.searchParams.set("sortBy", "submittedDate");
    u.searchParams.set("sortOrder", req.sortOrder === "asc" ? "ascending" : "descending");
  }

  const xml = await fetchTextWithTimeout(u.href, 8_000, signal, customFetch);
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
  const { from, to } = parseYearRange(req.year, req.yearFrom, req.yearTo);
  const out: UnifiedLiteratureRecord[] = [];

  for (const match of entries) {
    const block = match[1];
    const idUrl = block.match(/<id>\s*([^<\s]+)\s*<\/id>/i)?.[1] ?? "";
    const arxivId = idUrl.match(/arxiv\.org\/abs\/([^\s?<]+)/i)?.[1];
    const title = stripHtml(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    if (!title) continue;
    const summary = stripHtml(block.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] ?? "");
    const published = block.match(/<published>\s*(\d{4})-/i)?.[1];
    const year = published ? Number(published) : undefined;
    if (from && year && year < from) continue;
    if (to && year && year > to) continue;
    const authors = [...block.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)]
      .map((m) => stripHtml(m[1]))
      .filter(Boolean)
      .slice(0, 25);
    const journalRef = stripHtml(block.match(/<arxiv:journal_ref[^>]*>([\s\S]*?)<\/arxiv:journal_ref>/i)?.[1] ?? "");
    const explicitDoi = normalizeDoi(block.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/i)?.[1] ?? "");
    const cleanArxivBase = arxivId?.replace(/v\d+$/i, "");
    const doi = explicitDoi || (cleanArxivBase ? `10.48550/arxiv.${cleanArxivBase}`.toLowerCase() : "");
    const pdfUrl = arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined;

    out.push({
      id: stableRecordId(doi || arxivId || title),
      doi,
      ...(arxivId ? { arxivId } : {}),
      title,
      authors,
      year,
      journal: journalRef || "arXiv Preprint",
      abstract: summary,
      url: idUrl || (doi ? `https://doi.org/${doi}` : undefined),
      ...(pdfUrl ? { pdfUrl } : {}),
      isPreprint: !explicitDoi,
      sources: ["arxiv"],
      ...(doi
        ? {
            verified: {
              doiVerified: true,
              verifiedAt,
              verifiedSources: ["arxiv"],
            },
          }
        : {}),
      downloadStatus: "none",
      supplements: [],
      createdAt: verifiedAt,
      updatedAt: verifiedAt,
    });
  }
  return out;
}

async function searchPubMed(
  req: LiteratureSearchRequest,
  maxResults: number,
  verifiedAt: string,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
): Promise<UnifiedLiteratureRecord[]> {
  const q = req.query.trim();
  const { from, to } = parseYearRange(req.year, req.yearFrom, req.yearTo);
  const searchUrl = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi");
  searchUrl.searchParams.set("db", "pubmed");
  searchUrl.searchParams.set("retmode", "json");
  searchUrl.searchParams.set("retmax", String(Math.min(12, Math.max(4, Math.ceil(maxResults / 2)))));
  searchUrl.searchParams.set("term", q);
  if (from || to) {
    searchUrl.searchParams.set("datetype", "pdat");
    searchUrl.searchParams.set("mindate", String(from ?? 1900));
    searchUrl.searchParams.set("maxdate", String(to ?? 2099));
  }

  const searchJson = (await fetchJsonWithTimeout(searchUrl.href, 7_500, signal, customFetch)) as Record<string, unknown>;
  const esearchResult = (searchJson?.esearchresult && typeof searchJson.esearchresult === "object"
    ? searchJson.esearchresult
    : {}) as Record<string, unknown>;
  const ids = Array.isArray(esearchResult.idlist) ? esearchResult.idlist.map(String).filter(Boolean) : [];
  if (!ids.length) return [];

  const sumUrl = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi");
  sumUrl.searchParams.set("db", "pubmed");
  sumUrl.searchParams.set("retmode", "json");
  sumUrl.searchParams.set("id", ids.join(","));
  const sumJson = (await fetchJsonWithTimeout(sumUrl.href, 7_500, signal, customFetch)) as Record<string, unknown>;
  const resultObj = (sumJson?.result && typeof sumJson.result === "object" ? sumJson.result : {}) as Record<string, unknown>;
  const out: UnifiedLiteratureRecord[] = [];

  for (const pmid of ids) {
    const item = resultObj[pmid] as Record<string, unknown> | undefined;
    if (!item || typeof item !== "object") continue;
    const title = stripHtml(typeof item.title === "string" ? item.title : "");
    if (!title) continue;
    const articleIds = Array.isArray(item.articleids) ? (item.articleids as Array<Record<string, unknown>>) : [];
    const doiRaw = articleIds.find((a) => a?.idtype === "doi" && typeof a?.value === "string")?.value as string | undefined;
    const pmcRaw = articleIds.find((a) => a?.idtype === "pmc" && typeof a?.value === "string")?.value as string | undefined;
    const doi = normalizeDoi(doiRaw ?? "") || "";
    const pmcid = pmcRaw && /^PMC\d+$/i.test(pmcRaw) ? pmcRaw.toUpperCase() : undefined;
    const pubdate = typeof item.pubdate === "string" ? item.pubdate : "";
    const yearMatch = pubdate.match(/\b(19|20)\d{2}\b/);
    const year = yearMatch ? Number(yearMatch[0]) : undefined;
    const journal = stripHtml(typeof item.fulljournalname === "string" ? item.fulljournalname : typeof item.source === "string" ? item.source : "");
    const authors = (Array.isArray(item.authors) ? (item.authors as Array<Record<string, unknown>>) : [])
      .map((a) => (typeof a?.name === "string" ? a.name.trim() : ""))
      .filter(Boolean)
      .slice(0, 25);

    out.push({
      id: stableRecordId(doi || pmcid || pmid),
      doi,
      pmid,
      ...(pmcid ? { pmcid, pdfUrl: `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${pmcid}&blobtype=pdf` } : {}),
      title,
      authors,
      year,
      journal,
      abstract: "",
      url: doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      sources: ["pubmed"],
      ...(doi
        ? {
            verified: {
              doiVerified: true,
              verifiedAt,
              verifiedSources: ["pubmed"],
            },
          }
        : {}),
      downloadStatus: "none",
      supplements: [],
      createdAt: verifiedAt,
      updatedAt: verifiedAt,
    });
  }
  return out;
}

async function searchCrossref(
  req: LiteratureSearchRequest,
  maxResults: number,
  verifiedAt: string,
  signal?: AbortSignal,
  customFetch?: typeof fetch,
): Promise<UnifiedLiteratureRecord[]> {
  const u = new URL("https://api.crossref.org/works");
  u.searchParams.set("query.bibliographic", req.query.trim());
  u.searchParams.set("rows", String(Math.min(12, Math.max(5, Math.ceil(maxResults / 2)))));
  u.searchParams.set("mailto", "research@illuminate.local");
  const { from, to } = parseYearRange(req.year, req.yearFrom, req.yearTo);
  const filters = ["type:journal-article"];
  if (from) filters.push(`from-pub-date:${from}`);
  if (to) filters.push(`until-pub-date:${to}`);
  u.searchParams.set("filter", filters.join(","));

  const data = (await fetchJsonWithTimeout(u.href, 6_500, signal, customFetch)) as Record<string, unknown>;
  const msg = (data?.message && typeof data.message === "object" ? data.message : {}) as Record<string, unknown>;
  const items = Array.isArray(msg.items) ? (msg.items as Array<Record<string, unknown>>) : [];
  const out: UnifiedLiteratureRecord[] = [];

  for (const item of items) {
    const titleArr = Array.isArray(item.title) ? item.title : [];
    const title = stripHtml(typeof titleArr[0] === "string" ? titleArr[0] : "");
    if (!title) continue;
    const doi = normalizeDoi(typeof item.DOI === "string" ? item.DOI : "") || "";
    const abstract = stripHtml(typeof item.abstract === "string" ? item.abstract : "");
    const issued = (item.issued && typeof item.issued === "object" ? item.issued : {}) as Record<string, unknown>;
    const parts = Array.isArray(issued["date-parts"]) && Array.isArray(issued["date-parts"][0]) ? issued["date-parts"][0] : [];
    const year = typeof parts[0] === "number" ? parts[0] : undefined;
    const container = Array.isArray(item["container-title"]) ? item["container-title"] : [];
    const journal = stripHtml(typeof container[0] === "string" ? container[0] : "");
    const citationCount = typeof item["is-referenced-by-count"] === "number" ? item["is-referenced-by-count"] : undefined;
    const authors = (Array.isArray(item.author) ? (item.author as Array<Record<string, unknown>>) : [])
      .map((a) => [a?.given, a?.family].filter((x) => typeof x === "string" && x.trim()).join(" ").trim())
      .filter(Boolean)
      .slice(0, 25);
    const links = Array.isArray(item.link) ? (item.link as Array<Record<string, unknown>>) : [];
    const pdfLink = links.find(
      (l) => l?.["content-type"] === "application/pdf" && typeof l?.URL === "string" && l.URL.startsWith("https://")
    )?.URL as string | undefined;

    out.push({
      id: stableRecordId(doi || title),
      doi,
      title,
      authors,
      year,
      journal,
      abstract,
      citationCount,
      url: doi ? `https://doi.org/${doi}` : typeof item.URL === "string" ? item.URL : undefined,
      ...(pdfLink ? { pdfUrl: pdfLink } : {}),
      sources: ["crossref"],
      ...(doi
        ? {
            verified: {
              doiVerified: true,
              verifiedAt,
              verifiedSources: ["crossref"],
            },
          }
        : {}),
      downloadStatus: "none",
      supplements: [],
      createdAt: verifiedAt,
      updatedAt: verifiedAt,
    });
  }
  return out;
}

const SUPPORTED_FEDERATED_SOURCES = ["openalex", "europepmc", "arxiv", "pubmed", "crossref"] as const;
type FederatedSourceName = (typeof SUPPORTED_FEDERATED_SOURCES)[number];

/**
 * Parallel federated academic search over OpenAlex, EuropePMC, arXiv, PubMed, and Crossref.
 * Works out-of-the-box with zero API keys and zero external CLI dependencies, honoring
 * campus networks and EasyConnect VPN routes automatically.
 */
export async function federatedSearchPapers(
  request: LiteratureSearchRequest,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<LiteratureSearchResponse> {
  const searchedAt = new Date().toISOString();
  const rawQuery = request.query.trim();
  if (!rawQuery) throw new Error("请输入检索词或 DOI。");

  const extractedDoi = extractDoiQuery(rawQuery);
  const mode: LiteratureSearchMode = request.mode ?? (extractedDoi ? "doi" : "keyword");
  if (mode === "doi" || extractedDoi) {
    const clean = cleanDisplayDoi(extractedDoi ?? rawQuery);
    const verified = await verifyDoisFederated([clean], options);
    return {
      query: rawQuery,
      effectiveQuery: clean,
      mode: "doi",
      sourcesRequested: ["openalex", "crossref"],
      sourcesUsed: ["openalex", "crossref"],
      sourceCounts: { openalex: verified.found.length },
      failedSources: verified.lookupFailed.length ? ["doi-lookup"] : [],
      errors: {},
      warnings: [],
      rawTotal: verified.found.length,
      deduplicatedTotal: verified.found.length,
      records: verified.found,
      searchedAt,
    };
  }

  const maxResults = Math.min(50, Math.max(5, request.maxResults ?? 16));
  const requestedSet = new Set(
    (request.sources ?? [])
      .map((s) => s.toLowerCase().trim())
      .filter((s): s is FederatedSourceName => (SUPPORTED_FEDERATED_SOURCES as readonly string[]).includes(s))
  );
  const activeSources: FederatedSourceName[] =
    requestedSet.size > 0 ? [...requestedSet] : ["openalex", "europepmc", "arxiv", "pubmed", "crossref"];

  const runners: Record<FederatedSourceName, () => Promise<UnifiedLiteratureRecord[]>> = {
    openalex: () => searchOpenAlex(request, maxResults, searchedAt, options.signal, options.fetchImpl),
    europepmc: () => searchEuropePmc(request, maxResults, searchedAt, options.signal, options.fetchImpl),
    arxiv: () => searchArxiv(request, maxResults, searchedAt, options.signal, options.fetchImpl),
    pubmed: () => searchPubMed(request, maxResults, searchedAt, options.signal, options.fetchImpl),
    crossref: () => searchCrossref(request, maxResults, searchedAt, options.signal, options.fetchImpl),
  };

  const settled = await Promise.allSettled(
    activeSources.map(async (source) => ({
      source,
      records: await runners[source](),
    }))
  );
  options.signal?.throwIfAborted();

  const allRecords: UnifiedLiteratureRecord[] = [];
  const sourcesUsed: string[] = [];
  const failedSources: string[] = [];
  const sourceCounts: Record<string, number> = {};
  const errors: Record<string, string> = {};

  for (let i = 0; i < settled.length; i++) {
    const name = activeSources[i];
    const outcome = settled[i];
    if (outcome.status === "fulfilled") {
      sourcesUsed.push(name);
      sourceCounts[name] = outcome.value.records.length;
      allRecords.push(...outcome.value.records);
    } else {
      failedSources.push(name);
      sourceCounts[name] = 0;
      errors[name] = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
    }
  }

  let deduped = deduplicateSearchRecords(allRecords);
  if (request.journal?.trim()) {
    const jNeedle = request.journal.trim().toLowerCase();
    const filtered = deduped.filter((r) => (r.journal ?? "").toLowerCase().includes(jNeedle));
    if (filtered.length > 0) deduped = filtered;
  }
  if (request.author?.trim()) {
    const aNeedle = request.author.trim().toLowerCase();
    const filtered = deduped.filter((r) => r.authors.some((a) => a.toLowerCase().includes(aNeedle)));
    if (filtered.length > 0) deduped = filtered;
  }

  if (request.sortBy === "citations") {
    const dir = request.sortOrder === "asc" ? 1 : -1;
    deduped.sort((a, b) => ((a.citationCount ?? 0) - (b.citationCount ?? 0)) * dir);
  } else if (request.sortBy === "date") {
    const dir = request.sortOrder === "asc" ? 1 : -1;
    deduped.sort((a, b) => ((a.year ?? 0) - (b.year ?? 0)) * dir);
  } else {
    // Boost records that have abstracts and verified DOIs while preserving relevance order
    deduped.sort((a, b) => {
      const scoreA = (a.abstract ? 2 : 0) + (a.doi ? 1 : 0) + (a.sources.length > 1 ? 1 : 0);
      const scoreB = (b.abstract ? 2 : 0) + (b.doi ? 1 : 0) + (b.sources.length > 1 ? 1 : 0);
      return scoreB - scoreA;
    });
  }

  const finalRecords = deduped.slice(0, maxResults);
  return {
    query: rawQuery,
    effectiveQuery: rawQuery,
    mode,
    sourcesRequested: activeSources,
    sourcesUsed,
    sourceCounts,
    failedSources,
    errors,
    warnings:
      sourcesUsed.length > 0 && failedSources.length > 0
        ? [`已并联返回 ${sourcesUsed.join(" / ")} 检索结果（${failedSources.join(" / ")} 当前网络响应较慢已自动跳过）。`]
        : [],
    rawTotal: allRecords.length,
    deduplicatedTotal: finalRecords.length,
    records: finalRecords,
    searchedAt,
  };
}

/** Batch-verify up to 30 DOIs in ~1.2s via OpenAlex batch filter + individual fallback. */
export async function verifyDoisFederated(
  dois: readonly string[],
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<LiteratureDoiVerifyResponse> {
  const verifiedAt = new Date().toISOString();
  const requested = [...new Set(dois.map((d) => normalizeDoi(cleanDisplayDoi(d))).filter(Boolean))];
  if (!requested.length) {
    return { requested: [], found: [], notFound: [], lookupFailed: [], verifiedAt };
  }

  const foundMap = new Map<string, UnifiedLiteratureRecord>();
  const lookupFailed: string[] = [];

  try {
    const filterExpr = requested.slice(0, 25).map((d) => `https://doi.org/${d}`).join("|");
    const u = new URL("https://api.openalex.org/works");
    u.searchParams.set("filter", `doi:${filterExpr}`);
    u.searchParams.set("per-page", String(Math.min(50, requested.length * 2)));
    u.searchParams.set("mailto", "research@illuminate.local");
    const data = (await fetchJsonWithTimeout(u.href, 10_000, options.signal, options.fetchImpl)) as Record<string, unknown>;
    const works = Array.isArray(data?.results) ? (data.results as Array<Record<string, unknown>>) : [];
    for (const w of works) {
      const parsed = parseOpenAlexWork(w, verifiedAt);
      if (parsed?.doi) {
        foundMap.set(normalizeDoi(parsed.doi), parsed);
      }
    }
  } catch {
    options.signal?.throwIfAborted();
  }

  // Fallback per-DOI check via EuropePMC / Crossref for any DOI not in OpenAlex batch
  const remaining = requested.filter((d) => !foundMap.has(d));
  await Promise.allSettled(
    remaining.map(async (doi) => {
      const arxivMatch = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(doi);
      if (arxivMatch) {
        const res = await searchArxiv({ query: arxivMatch[1] }, 2, verifiedAt, options.signal, options.fetchImpl);
        const hit = res.find((r) => normalizeDoi(r.doi) === doi) ?? res[0];
        if (hit) {
          foundMap.set(doi, { ...hit, doi });
          return;
        }
      }
      try {
        const u = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
        u.searchParams.set("query", `DOI:"${doi}"`);
        u.searchParams.set("format", "json");
        u.searchParams.set("resultType", "core");
        const data = (await fetchJsonWithTimeout(u.href, 7_000, options.signal, options.fetchImpl)) as Record<string, unknown>;
        const list = ((data?.resultList as Record<string, unknown>)?.result as Array<Record<string, unknown>>) ?? [];
        if (list[0]) {
          const recs = await searchEuropePmc({ query: `DOI:"${doi}"` }, 1, verifiedAt, options.signal, options.fetchImpl);
          if (recs[0]) {
            foundMap.set(doi, recs[0]);
            return;
          }
        }
      } catch {
        lookupFailed.push(doi);
      }
    })
  );

  const found = requested.map((d) => foundMap.get(d)).filter((r): r is UnifiedLiteratureRecord => Boolean(r));
  const notFound = requested.filter((d) => !foundMap.has(d) && !lookupFailed.includes(d));
  return {
    requested,
    found,
    notFound,
    lookupFailed: [...new Set(lookupFailed)],
    verifiedAt,
  };
}

function toCitationItem(work: Record<string, unknown>, index: number): LiteratureCitationItem | undefined {
  const parsed = parseOpenAlexWork(work, new Date().toISOString());
  if (!parsed) return undefined;
  const refs = Array.isArray(work.referenced_works) ? work.referenced_works.length : 0;
  return {
    paperId: parsed.paperId || parsed.id,
    doi: parsed.doi || undefined,
    title: parsed.title,
    authors: parsed.authors,
    year: parsed.year,
    venue: parsed.journal || undefined,
    citationCount: parsed.citationCount ?? 0,
    referenceCount: refs,
    url: parsed.url,
    source: "openalex",
    number: index + 1,
  };
}

/** Native forward (cited-by) and backward (references) citation graph lookup via OpenAlex with Crossref fallback. */
export async function lookupCitationsFederated(
  request: LiteratureCitationLookupRequest,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<LiteratureCitationResponse> {
  const queriedAt = new Date().toISOString();
  const doi = request.doi ? normalizeDoi(cleanDisplayDoi(request.doi)) : "";
  const idToken = doi
    ? `https://doi.org/${doi}`
    : request.paperId?.startsWith("W")
      ? request.paperId
      : request.arxivId
        ? `https://doi.org/10.48550/arxiv.${request.arxivId.replace(/^arxiv:/i, "")}`
        : "";
  if (!idToken) throw new Error("请提供有效的 DOI、OpenAlex ID 或 arXiv ID。");

  const relation = request.relation ?? "both";

  try {
    const targetWork = (await fetchJsonWithTimeout(
      `https://api.openalex.org/works/${encodeURIComponent(idToken)}?mailto=research@illuminate.local`,
      9_000,
      options.signal,
      options.fetchImpl,
    )) as Record<string, unknown>;

    const oaId = typeof targetWork.id === "string" ? targetWork.id.replace(/^https?:\/\/openalex\.org\//i, "") : "";
    const targetParsed = parseOpenAlexWork(targetWork, queriedAt);
    const targetLabel = targetParsed?.doi || oaId || idToken;

    let references: LiteratureCitationResponse["references"];
    let citations: LiteratureCitationResponse["citations"];

    if (relation === "references" || relation === "both") {
      const allRefs = Array.isArray(targetWork.referenced_works) ? targetWork.referenced_works : [];
      const refIds = allRefs
        .map((r) => String(r).replace(/^https?:\/\/openalex\.org\//i, ""))
        .filter((r) => /^W\d+$/.test(r))
        .slice(0, 25);
      let papers: LiteratureCitationItem[] = [];
      if (refIds.length > 0) {
        const u = new URL("https://api.openalex.org/works");
        u.searchParams.set("filter", `openalex_id:${refIds.join("|")}`);
        u.searchParams.set("per-page", String(refIds.length));
        u.searchParams.set("mailto", "research@illuminate.local");
        const refData = (await fetchJsonWithTimeout(u.href, 9_000, options.signal, options.fetchImpl)) as Record<string, unknown>;
        const works = Array.isArray(refData?.results) ? (refData.results as Array<Record<string, unknown>>) : [];
        papers = works.map((w, idx) => toCitationItem(w, idx)).filter((x): x is LiteratureCitationItem => Boolean(x));
      }
      references = {
        target: targetLabel,
        relation: "references",
        provider: "openalex",
        total: allRefs.length || papers.length,
        notes: [],
        papers,
      };
    }

    if ((relation === "citations" || relation === "both") && oaId) {
      const u = new URL("https://api.openalex.org/works");
      u.searchParams.set("filter", `cites:${oaId}`);
      u.searchParams.set("sort", "cited_by_count:desc");
      u.searchParams.set("per-page", "25");
      u.searchParams.set("mailto", "research@illuminate.local");
      const citeData = (await fetchJsonWithTimeout(u.href, 9_000, options.signal, options.fetchImpl)) as Record<string, unknown>;
      const works = Array.isArray(citeData?.results) ? (citeData.results as Array<Record<string, unknown>>) : [];
      const meta = (citeData?.meta && typeof citeData.meta === "object" ? citeData.meta : {}) as Record<string, unknown>;
      const papers = works.map((w, idx) => toCitationItem(w, idx)).filter((x): x is LiteratureCitationItem => Boolean(x));
      citations = {
        target: targetLabel,
        relation: "citations",
        provider: "openalex",
        total: typeof meta.count === "number" ? meta.count : papers.length,
        citedByCount: targetParsed?.citationCount,
        notes: [],
        papers,
      };
    }

    return {
      targetDoi: targetParsed?.doi || doi || undefined,
      targetTitle: targetParsed?.title,
      ...(references ? { references } : {}),
      ...(citations ? { citations } : {}),
      queriedAt,
    };
  } catch (oaErr) {
    options.signal?.throwIfAborted();
    if (!doi) throw oaErr;
    // Resilient Crossref single-DOI bibliography fallback when OpenAlex rate-limits (429) or lacks newly minted 2026 DOIs!
    const crData = (await fetchJsonWithTimeout(
      `https://api.crossref.org/works/${encodeURIComponent(doi)}?mailto=research@illuminate.local`,
      9_000,
      options.signal,
      options.fetchImpl,
    )) as Record<string, unknown>;
    const msg = (crData?.message && typeof crData.message === "object" ? crData.message : {}) as Record<string, unknown>;
    const titleArr = Array.isArray(msg.title) ? msg.title : [];
    const targetTitle = stripHtml(typeof titleArr[0] === "string" ? titleArr[0] : doi);
    const citedByCount = typeof msg["is-referenced-by-count"] === "number" ? msg["is-referenced-by-count"] : 0;
    const rawRefs = Array.isArray(msg.reference) ? (msg.reference as Array<Record<string, unknown>>) : [];
    const refPapers: LiteratureCitationItem[] = rawRefs.slice(0, 30).map((r, idx) => {
      const refDoi = normalizeDoi(typeof r.DOI === "string" ? r.DOI : "") || undefined;
      const refTitle =
        stripHtml(
          (typeof r["article-title"] === "string" && r["article-title"]) ||
            (typeof r.unstructured === "string" && r.unstructured) ||
            (typeof r["series-title"] === "string" && r["series-title"]) ||
            refDoi ||
            `Reference [${idx + 1}]`
        );
      const refYear = typeof r.year === "string" && /^\d{4}$/.test(r.year) ? Number(r.year) : undefined;
      return {
        paperId: refDoi || `cr-ref-${idx + 1}`,
        doi: refDoi,
        title: refTitle,
        authors: typeof r.author === "string" ? [r.author] : [],
        year: refYear,
        venue: typeof r["journal-title"] === "string" ? r["journal-title"] : undefined,
        citationCount: 0,
        referenceCount: 0,
        url: refDoi ? `https://doi.org/${refDoi}` : undefined,
        source: "crossref",
        number: idx + 1,
      };
    });

    return {
      targetDoi: doi,
      targetTitle,
      ...(relation === "references" || relation === "both"
        ? {
            references: {
              target: doi,
              relation: "references",
              provider: "crossref",
              total: rawRefs.length,
              notes: ["已通过 Crossref 官方题录提取参考文献脉络。"],
              papers: refPapers,
            },
          }
        : {}),
      ...(relation === "citations" || relation === "both"
        ? {
            citations: {
              target: doi,
              relation: "citations",
              provider: "crossref",
              total: citedByCount,
              citedByCount,
              notes: citedByCount > 0 ? [`Crossref 记录总被引 ${citedByCount} 次。`] : [],
              papers: [],
            },
          }
        : {}),
      queriedAt,
    };
  }
}

/** Semantic/abstract snippet search fallback via federated EuropePMC + OpenAlex abstracts. */
export async function searchSnippetsFederated(
  request: LiteratureSnippetRequest,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<LiteratureSnippetResponse> {
  const limit = Math.min(25, Math.max(3, request.limit ?? 10));
  const searchRes = await federatedSearchPapers(
    {
      query: request.query,
      year: request.year,
      journal: request.venue,
      author: request.authors,
      maxResults: limit * 2,
    },
    options,
  );
  const terms = request.query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const items: LiteratureSnippetItem[] = [];
  let abstractCount = 0;
  let titleCount = 0;
  for (const rec of searchRes.records) {
    if (request.minCitationCount && (rec.citationCount ?? 0) < request.minCitationCount) continue;
    const text = rec.abstract || rec.title;
    if (!text) continue;
    const kind = rec.abstract ? "abstract" : "title";
    if (kind === "abstract") abstractCount++;
    else titleCount++;
    const hitScore = terms.reduce((acc, term) => acc + (text.toLowerCase().includes(term) ? 1 : 0), 0);
    items.push({
      id: `${rec.id}-snip-${items.length + 1}`,
      contentKind: kind,
      section: kind === "abstract" ? "Abstract" : "Title",
      text: text.slice(0, 650),
      score: terms.length ? Number((hitScore / terms.length).toFixed(2)) : 1,
      paper: {
        paperId: rec.paperId || rec.id,
        doi: rec.doi || undefined,
        title: rec.title,
        authors: rec.authors,
        year: rec.year,
        journal: rec.journal || undefined,
        citationCount: rec.citationCount,
        url: rec.url,
        recordId: rec.id,
      },
    });
    if (items.length >= limit) break;
  }

  return {
    query: request.query,
    total: items.length,
    bodyCount: 0,
    abstractCount,
    titleCount,
    requiresApiKey: false,
    configured: true,
    message: `已通过内置多源聚合引擎（${searchRes.sourcesUsed.join(" / ")}）检索到 ${items.length} 条真实文献摘要片段。`,
    items,
  };
}

export { BROWSER_UA };
