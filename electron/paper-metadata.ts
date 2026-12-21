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
  LiteratureSearchRequest,
  LiteratureSearchResponse,
  LiteratureSnippetItem,
  LiteratureSnippetRequest,
  LiteratureSnippetResponse,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";

import {catalogDois} from "./doi-lookup.js";
import {schoolUrl} from "./campus-download.js";
import {readLimitedText} from "./research-service.js";

const USER_AGENT="illuminate (+https://github.com/TachibanaIcemoon/illuminate)";
/**
 * Use Electron Chromium's network stack when running in the desktop main process
 * so Windows system proxy, campus PAC scripts, and EasyConnect SSL VPN virtual
 * adapters are automatically respected. Falls back to standard fetch in Node/Vitest.
 */
export async function publicFetch(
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


export async function loadFeed(url:string,timeoutMs:number,signal?:AbortSignal,customFetch?:typeof fetch,format="application/json"){
  const timeout=AbortSignal.timeout(timeoutMs);
  const scoped=signal?AbortSignal.any([timeout,signal]):timeout;
  scoped.throwIfAborted();
  const response=await publicFetch(url,{credentials:"omit",cache:"no-store",redirect:"error",signal:scoped,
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

export function parseOpenAlexWork(work: Record<string, unknown>, verifiedAt: string): UnifiedLiteratureRecord | undefined {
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

type Network = { signal?:AbortSignal; fetchImpl?:typeof fetch };
// Discard credentials, private addresses and non-web schemes from publisher metadata.
export function webLink(value: unknown):string|undefined {
  if(typeof value!=="string"||value.length>2048)return;
  try {
    const url=new URL(value);
    if(url.protocol==="http:"&&url.hostname==="arxiv.org")url.protocol="https:";
    const checked=schoolUrl(url.href);
    if(checked.port||[...checked.searchParams.keys()].some(k=>/token|signature|password|auth|api_key|ticket|session|^code$|^key$|^sig$/i.test(k)))return;
    return checked.href;
  } catch {return;}
}

export function cleanRecord(item:UnifiedLiteratureRecord):UnifiedLiteratureRecord {
  const doi=normalizeDoi(extractDoiQuery(item.doi));
  return {...item,doi,url:webLink(item.url)??(doi?"https://doi.org/"+doi:undefined),
    pdfUrl:webLink(item.pdfUrl),abstract:(item.abstract??"").slice(0,24000),title:item.title.slice(0,1200)};
}

export async function verifyPaperDois(values:readonly string[],options:Network={}):Promise<LiteratureDoiVerifyResponse>{
  const requested=[...new Set(values.map(normalizeDoi).filter(Boolean))].slice(0,100);
  const valid=requested.filter(d=>!!extractDoiQuery(d));
  const verifiedAt=new Date().toISOString(),found=new Map<string,UnifiedLiteratureRecord>();
  const missing=new Set<string>();
  const timeout=AbortSignal.timeout(18000);
  const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout;
  const fetcher:typeof fetch=(input,init)=>publicFetch(input instanceof Request?input.url:input,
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
      if(cross.notFound.length)missing.add(doi);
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
export async function lookupPaperCitations(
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
