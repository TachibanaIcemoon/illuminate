import { createHash } from "node:crypto";
import { FEDERATED_SOURCES as supported } from "../src/shared/literature/types.js";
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
  LiteratureSearchRequest,
  LiteratureSearchResponse,
  LiteratureSnippetItem,
  LiteratureSnippetRequest,
  LiteratureSnippetResponse,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";

import {catalogDois,catalogSearch} from "./catalog-search.js";
import {schoolUrl} from "./campus-download.js";
import {readLimitedText} from "./research-service.js";

const USER_AGENT="illuminate (+https://github.com/TachibanaIcemoon/illuminate)";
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


async function loadFeed(url:string,timeoutMs:number,signal?:AbortSignal,customFetch?:typeof fetch,format="application/json"){
  const timeout=AbortSignal.timeout(timeoutMs);
  const scoped=signal?AbortSignal.any([timeout,signal]):timeout;
  scoped.throwIfAborted();
  const response=await campusAwareFetch(url,{credentials:"omit",cache:"no-store",redirect:"error",signal:scoped,
    headers:{Accept:format,"User-Agent":USER_AGENT}},customFetch);
  if(!response.ok){
    await response.body?.cancel().catch(()=>undefined);
    throw Error("HTTP "+response.status);
  }
  return readLimitedText(response);
}

async function fetchJsonWithTimeout(url:string,timeoutMs:number,signal?:AbortSignal,customFetch?:typeof fetch):Promise<unknown>{
  return JSON.parse(await loadFeed(url,timeoutMs,signal,customFetch));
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
      else if(year.trim().length===4)to??=Number(m[1]);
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
  if(req.mode!=="title")u.searchParams.set("search",q);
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


  const data = (await fetchJsonWithTimeout(u.href, 9_000, signal, customFetch)) as Record<string, unknown>;
  if(!Array.isArray(data?.results))throw Error("Invalid OpenAlex response");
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
  if(!Array.isArray(listObj.result)&&data?.hitCount!==0)throw Error("Invalid Europe PMC response");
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
  const prefix = req.mode === "title" ? "ti:" : req.mode === "author" ? "au:" : "all:";
  const u = new URL("https://export.arxiv.org/api/query");
  u.searchParams.set("search_query", `${prefix}${q}`);
  u.searchParams.set("start", "0");
  u.searchParams.set("max_results", String(Math.min(15, Math.max(4, Math.ceil(maxResults / 2)))));
  if (req.sortBy === "date") {
    u.searchParams.set("sortBy", "submittedDate");
    u.searchParams.set("sortOrder", req.sortOrder === "asc" ? "ascending" : "descending");
  }

  const xml = await loadFeed(u.href,8_000,signal,customFetch,"application/atom+xml");
  if(!/<feed\b/i.test(xml))throw Error("Invalid arXiv response");
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
  const { from, to } = parseYearRange(req.year, req.yearFrom, req.yearTo);
  const out: UnifiedLiteratureRecord[] = [];

  for (const match of entries) {
    const block = match[1];
    const idUrl = block.match(/<id>\s*([^<\s]+)\s*<\/id>/i)?.[1] ?? "";
    const arxivId = idUrl.match(/arxiv\.org\/abs\/([^\s?<]+)/i)?.[1];
    if(!arxivId||!/^([a-z-]+\/)?\d{4}\.?\d{3,5}(v\d+)?$/i.test(arxivId))continue;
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
      url: arxivId ? "https://arxiv.org/abs/"+arxivId : (doi ? `https://doi.org/${doi}` : undefined),
      ...(pdfUrl ? { pdfUrl } : {}),
      isPreprint: true,
      sources: ["arxiv"],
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
  searchUrl.searchParams.set("term",req.mode==="author"?q+"[Author]":req.mode==="title"?q+"[Title]":q);
  if (from || to) {
    searchUrl.searchParams.set("datetype", "pdat");
    searchUrl.searchParams.set("mindate", String(from ?? 1900));
    searchUrl.searchParams.set("maxdate", String(to ?? 2099));
  }

  const searchJson = (await fetchJsonWithTimeout(searchUrl.href, 7_500, signal, customFetch)) as Record<string, unknown>;
  const esearchResult = (searchJson?.esearchresult && typeof searchJson.esearchresult === "object"
    ? searchJson.esearchresult
    : {}) as Record<string, unknown>;
  if(!Array.isArray(esearchResult.idlist))throw Error("Invalid PubMed response");
  const ids=esearchResult.idlist.map(String).filter(s=>/^\d+$/.test(s)).slice(0,12);
  if (!ids.length) return [];

  const sumUrl = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi");
  sumUrl.searchParams.set("db", "pubmed");
  sumUrl.searchParams.set("retmode", "json");
  sumUrl.searchParams.set("id", ids.join(","));
  const sumJson = (await fetchJsonWithTimeout(sumUrl.href, 7_500, signal, customFetch)) as Record<string, unknown>;
  if(!sumJson?.result)throw Error("Missing PubMed summaries");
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
      downloadStatus: "none",
      supplements: [],
      createdAt: verifiedAt,
      updatedAt: verifiedAt,
    });
  }
  return out;
}

type Source = (typeof supported)[number];
type Network = { signal?:AbortSignal; fetchImpl?:typeof fetch };
const sourceNames:Record<Source,string>={openalex:"OpenAlex",europepmc:"Europe PMC",arxiv:"arXiv",pubmed:"PubMed",crossref:"Crossref"};
const MAX_QUERY=500;

function chosenSources(request: LiteratureSearchRequest):Source[] {
  const explicit=request.platform?[request.platform]:request.sources??[];
  const ids=explicit.flatMap(x=>x.toLowerCase().split(",")).map(x=>x.trim()).filter(Boolean);
  if(!ids.length || ids.includes("all") || ids.includes("no-key"))return [...supported];
  const result=[...new Set(ids.filter((s):s is Source=>supported.some(x=>x===s)))];
  if(!result.length)throw Error("所选来源需要 PaperSearch。请选择内置五源中的数据库，或使用扩展。");
  return result;
}

// Discard credentials, private addresses and non-web schemes from publisher metadata.
function webLink(value: unknown):string|undefined {
  if(typeof value!=="string"||value.length>2048)return;
  try {
    const url=new URL(value);
    if(url.protocol==="http:"&&url.hostname==="arxiv.org")url.protocol="https:";
    const checked=schoolUrl(url.href);
    if(checked.port||[...checked.searchParams.keys()].some(k=>/token|signature|password|auth|api_key|ticket/i.test(k)))return;
    return checked.href;
  } catch {return;}
}

function cleanRecord(item:UnifiedLiteratureRecord):UnifiedLiteratureRecord {
  const doi=normalizeDoi(extractDoiQuery(item.doi));
  return {...item,doi,url:webLink(item.url)??(doi?"https://doi.org/"+doi:undefined),
    pdfUrl:webLink(item.pdfUrl),abstract:(item.abstract??"").slice(0,24000),title:item.title.slice(0,1200)};
}

function textIncludes(text:string,filter?:string) {
  if(!filter?.trim())return true;
  const fold=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[.,，、]/g," ").replace(/\s+/g," ").trim();
  return fold(filter).split(" ").every(t=>fold(text).includes(t));
}

export async function federatedSearchPapers(request: LiteratureSearchRequest, options:Network={}):Promise<LiteratureSearchResponse>{
  options.signal?.throwIfAborted();
  const searchedAt = new Date().toISOString();
  const query=request.query.trim().slice(0,MAX_QUERY);
  if(!query)throw Error("请输入检索词或 DOI。");
  if(request.mode==="cnki")throw Error("知网检索请使用已配置的 PaperSearch。");
  const doi=extractDoiQuery(query);
  const mode=doi?"doi":request.mode??"keyword";
  const resultsLimit=Number.isFinite(request.maxResults)?Math.max(1,Math.min(50,Math.trunc(request.maxResults!))):20;
  const req={...request,query,mode};
  if(mode==="doi"){
    if(!doi)throw Error("请核对 DOI 格式。");
    const result=await verifyDoisFederated([doi],options);
    const used=[...new Set(result.found.flatMap(r=>r.verified?.verifiedSources??[]))];
    const failed=result.lookupFailed.length>0;
    const warnings=failed?["DOI 服务暂不可用，稍后可重试。"]:result.found.length?[]:["所查登记源未返回匹配的 DOI。"];
    return {query,effectiveQuery:doi,mode,sourcesRequested:["openalex","crossref","europepmc"],
      sourcesUsed:used,sourceCounts:Object.fromEntries(used.map(s=>[s,1])),
      failedSources:failed?["doi-lookup"]:[],errors:failed?{"doi-lookup":warnings[0]}:{}, warnings,
      rawTotal:result.found.length,deduplicatedTotal:result.found.length,records:result.found,searchedAt};
  }
  const {from,to}=parseYearRange(request.year,request.yearFrom,request.yearTo);
  if(from&&to&&from>to)throw Error("起始年份不能晚于结束年份。");
  const sources=chosenSources(req);
  const used:string[]=[],failed:string[]=[],counts:Record<string,number>={},errors:Record<string,string>={};
  const timeout=AbortSignal.timeout(9200);
  const scope=options.signal?AbortSignal.any([timeout,options.signal]):timeout;
  const fetcher:typeof fetch=(input,init)=>campusAwareFetch(input instanceof Request?input.url:input,
    {...init,signal:init?.signal?AbortSignal.any([scope,init.signal]):scope},options.fetchImpl);
  const adapters={openalex:searchOpenAlex,europepmc:searchEuropePmc,pubmed:searchPubMed,arxiv:searchArxiv};
  const batches=await Promise.allSettled(sources.map(async name=>{
    if(name==="crossref"){
      const out=await catalogSearch({...req,platform:"crossref",maxResults:resultsLimit},fetcher);
      return out.records;
    }
    return adapters[name](req,resultsLimit,searchedAt,scope,options.fetchImpl);
  }));
  options.signal?.throwIfAborted();
  const records:UnifiedLiteratureRecord[]=[];
  const ranks=new Map<string,number>();
  for(const [index,result] of batches.entries()){
    const name=sources[index];
    if(result.status==="rejected"){
      failed.push(name);counts[name]=0;
      const error=result.reason;
      errors[name]=error instanceof Error && /^HTTP \d{3}$/.test(error.message)?error.message:
        timeout.aborted||error?.name==="TimeoutError"?"超时":"服务或响应异常";
      continue;
    }
    used.push(name);counts[name]=result.value.length;
    for(const [i,raw] of result.value.entries()){
      const record=cleanRecord(raw);
      const key=record.doi||record.id;
      ranks.set(key,Math.min(ranks.get(key)??Infinity,i));
      records.push(record);
    }
  }
  if(!used.length)throw Error("本次检索没有可用来源。"+sources.map(k=>sourceNames[k]+" "+errors[k]).join("，"));
  const terms=query.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]+/g)??[];
  const filtered=deduplicateSearchRecords(records).filter(item=>
    (!from || !!item.year && item.year>=from) && (!to || !!item.year && item.year<=to) &&
    textIncludes(item.journal??"",request.journal) &&
    (!request.author?.trim()||item.authors.some(a=>textIncludes(a,request.author))));
  const score=(r:UnifiedLiteratureRecord)=>{
    const title=r.title.toLowerCase();
    return (title.includes(query.toLowerCase())?5:0)+terms.filter(w=>title.includes(w)).length*2/Math.max(1,terms.length)+
      Math.min(2,r.sources.length-1)*.6+(r.abstract?.trim()?0.2:0)+
      1/(1+(ranks.get(r.doi||r.id)??50));
  };
  if(request.sortBy==="date"||request.sortBy==="citations"){
    const key=request.sortBy==="date"?"year":"citationCount";
    const dir=request.sortOrder==="asc"?1:-1;
    filtered.sort((a,b)=>a[key]==null?(b[key]==null?0:1):b[key]==null?-1:(a[key]!-b[key]!)*dir);
  }else filtered.sort((a,b)=>score(b)-score(a));
  const visible=filtered.slice(0,resultsLimit);
  const warnings:string[]=[];
  if(failed.length)warnings.push("部分来源未返回结果。"+failed.map(s=>sourceNames[s as Source]+" "+errors[s]).join("，"));
  if(request.verifyDois){
    const pending=visible.filter(i=>i.doi&&!i.verified?.doiVerified).slice(0,12);
    if(pending.length){
      const verified=await verifyDoisFederated(pending.map(i=>i.doi),options);
      options.signal?.throwIfAborted();
      for(const paper of pending){
        const exact=verified.found.find(i=>normalizeDoi(i.doi)===normalizeDoi(paper.doi));
        if(exact?.verified)paper.verified=exact.verified;
      }
      if(verified.lookupFailed.length)warnings.push(verified.lookupFailed.length+" 条 DOI 暂未完成核验。");
    }
  }
  return {query,effectiveQuery:query,mode,sourcesRequested:sources,sourcesUsed:used,sourceCounts:counts,
    failedSources:failed,errors,warnings,rawTotal:records.length,deduplicatedTotal:filtered.length,records:visible,searchedAt,
    diagnosticSummary:"内置并行检索 · "+used.map(s=>sourceNames[s as Source]).join(" / ")};
}

/** Match by DOI, never by result position. A failed request is not a negative lookup. */
export async function verifyDoisFederated(values:readonly string[],options:Network={}):Promise<LiteratureDoiVerifyResponse>{
  const requested=[...new Set(values.map(normalizeDoi).filter(Boolean))].slice(0,100);
  const valid=requested.filter(d=>!!extractDoiQuery(d));
  const verifiedAt=new Date().toISOString(),found=new Map<string,UnifiedLiteratureRecord>();
  const missing=new Set<string>();
  const timeout=AbortSignal.timeout(18000);
  const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout;
  const fetcher:typeof fetch=(input,init)=>campusAwareFetch(input instanceof Request?input.url:input,
    {...init,signal:AbortSignal.any([signal,AbortSignal.timeout(5500)])},options.fetchImpl);
  const add=(doi:string,row:UnifiedLiteratureRecord,source:string)=>{
    if(normalizeDoi(row.doi)!==doi)return;
    found.set(doi,cleanRecord({...row,verified:{doiVerified:true,verifiedAt,verifiedSources:[source]}}));
  };
  for(let i=0;i<valid.length&&!signal.aborted;i+=25){
    const batch=valid.slice(i,i+25);
    const url=new URL("https://api.openalex.org/works");
    url.searchParams.set("filter","doi:"+batch.map(d=>"https://doi.org/"+d).join("|"));
    url.searchParams.set("per-page",String(batch.length));
    try{
      const data=await fetchJsonWithTimeout(url.href,5000,signal,options.fetchImpl) as {results?:Record<string,unknown>[]};
      if(Array.isArray(data.results))for(const item of data.results){
        const row=parseOpenAlexWork(item,verifiedAt);
        if(row?.doi&&batch.includes(row.doi))add(row.doi,row,"openalex");
      }
    }catch{options.signal?.throwIfAborted();}
  }
  const left=valid.filter(d=>!found.has(d));
  let next=0;
  async function fallback(){
    while(next<left.length&&!signal.aborted){
      const doi=left[next++];
      const cross=await catalogDois([doi],fetcher);
      if(cross.found.length){add(doi,cross.found[0],"crossref");continue;}
      try{
        const records=await searchEuropePmc({query:'DOI:"'+doi+'"'},3,verifiedAt,signal,options.fetchImpl);
        const match=records.find(r=>normalizeDoi(r.doi)===doi);
        if(match)add(doi,match,"europepmc");
        else if(!records.length && cross.notFound.length)missing.add(doi);
      }catch{options.signal?.throwIfAborted();}
    }
  }
  await Promise.all([fallback(),fallback(),fallback()]);
  options.signal?.throwIfAborted();
  return {requested,verifiedAt,found:requested.flatMap(d=>found.get(d)??[]),
    notFound:requested.filter(d=>missing.has(d)),lookupFailed:requested.filter(d=>!missing.has(d)&&!found.has(d))};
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
    url: webLink(parsed.url),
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
    : /^W\d+$/.test(request.paperId??"")
      ? request.paperId
      : request.arxivId
        ? `https://doi.org/10.48550/arxiv.${request.arxivId.replace(/^arxiv:/i, "")}`
        : "";
  if (!idToken) throw new Error("请提供有效的 DOI、OpenAlex ID 或 arXiv ID。");

  if(doi&&!extractDoiQuery(doi))throw Error("请核对 DOI 格式。");
  const relation = request.relation ?? "both";

  try {
    const targetWork = (await fetchJsonWithTimeout(
      "https://api.openalex.org/works/"+(idToken.startsWith("https://doi.org/")?"https://doi.org/"+idToken.slice("https://doi.org/".length).split("/").map(encodeURIComponent).join("/"):encodeURIComponent(idToken)),
      9_000,
      options.signal,
      options.fetchImpl,
    )) as Record<string, unknown>;

    const oaId = typeof targetWork.id === "string" ? targetWork.id.replace(/^https?:\/\/openalex\.org\//i, "") : "";
    const targetParsed = parseOpenAlexWork(targetWork, queriedAt);
    if(!/^W\d+$/.test(oaId)|| (doi && normalizeDoi(targetParsed?.doi)!==doi))throw Error("OpenAlex 条目与目标不符");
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
    // Crossref exposes references and counts; do not invent citing titles.
    const crData = (await fetchJsonWithTimeout(
      `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
      9_000,
      options.signal,
      options.fetchImpl,
    )) as Record<string, unknown>;
    const msg = (crData?.message && typeof crData.message === "object" ? crData.message : {}) as Record<string, unknown>;
    if(normalizeDoi(String(msg.DOI??""))!==doi)throw Error("Crossref 条目与目标不符");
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
  const limit = Math.min(25, Math.max(1, request.limit ?? 10));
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
    if(request.paperIds?.length&&!request.paperIds.some(id=>id===rec.paperId||id===rec.id||normalizeDoi(id)===rec.doi))continue;
    const text = rec.abstract || rec.title;
    if (!text) continue;
    const kind = rec.abstract ? "abstract" : "title";
    if (kind === "abstract") abstractCount++;
    else titleCount++;
    const hitScore = terms.reduce((acc, term) => acc + (text.toLowerCase().includes(term) ? 1 : 0), 0);
    const hit=terms.map(t=>text.toLowerCase().indexOf(t)).filter(i=>i>=0).sort((a,b)=>a-b)[0]??0;
    const offset=Math.max(0,hit-160);
    items.push({
      id: `${rec.id}-snip-${items.length + 1}`,
      contentKind: kind,
      section: kind === "abstract" ? "Abstract" : "Title",
      text: (offset?"…":"")+text.slice(offset,offset+650)+(text.length>offset+650?"…":""),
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
    message: `内置检索 · ${abstractCount} 条摘要、${titleCount} 条题名。未查询正文。`,
    items,
  };
}
