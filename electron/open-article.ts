import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { atomicWriteFile } from "./atomic-file.js";
import { articleProvider } from "../src/shared/literature/articleProvider.js";
import { ArticleSourceError, checkPublicResponse, resolveArticleSource } from "./article-sources.js";
import { normalizeDoi } from "../src/shared/literature/dedup.js";
import { publisherPdf } from "./campus-download.js";
import type { LiteratureSupplementItem } from "../src/shared/literature/types.js";

const PMC = "https://pmc-oa-opendata.s3.amazonaws.com/";
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const PART_SIZE = 256 * 1024;

async function readBounded(response: Response, limit: number) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("公开存档未提供可用文件。");
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error("公开存档文件超过读取上限。");
      parts.push(value);
    }
    return Buffer.concat(parts, total);
  } finally {
    await reader.cancel().catch(()=>undefined);
  }
}

/** Fetch a public PDF in bounded parts on slow connections. An origin that returns
 * a regular 200 response is handled in a single pass. Only combine ranges of
 * the exact same object and check the final digest before writing anything. */
async function fetchPdf(fetchImpl:typeof fetch,url:string,signal:AbortSignal) {
  const controller = new AbortController();
  const transfer = AbortSignal.any([controller.signal,signal]);
  const read = (start:number,end:number,etag?:string) => fetchImpl(url,{
    headers:{Range:"bytes="+start+"-"+end,...(etag ? {"If-Match":etag}:{})},
    redirect:"error",credentials:"omit",signal:transfer,
  });
  try {
    const first=await read(0,PART_SIZE-1);
    if(first.status!==206) return await readBounded(first,MAX_PDF_BYTES);
    const size=Number(first.headers.get("content-range")?.match(/\/(\d+)$/)?.[1]);
    if(!Number.isSafeInteger(size) || size<1 || size>MAX_PDF_BYTES) throw Error("公开 PDF 文件大小不符。");
    const etag=first.headers.get("etag") ?? undefined;
    const output=Buffer.alloc(size);
    const collect=async (r:Response,start:number,end:number)=>{
      if(r.status!==206 || r.headers.get("content-range")!=="bytes "+start+"-"+end+"/"+size ||
        (etag && r.headers.get("etag")!==etag)) throw Error("公开 PDF 版本或下载区间已变化。");
      const part=await readBounded(r,end-start+1);
      if(part.length!==end-start+1)throw Error("公开 PDF 分段不完整。");
      part.copy(output,start);
    };
    await collect(first,0,Math.min(PART_SIZE,size)-1);
    let next=PART_SIZE;
    const stride=Math.max(PART_SIZE,Math.ceil(size/32));
    const work=async()=>{
      while(next<size){
        const start=next;
        next+=stride;
        const end=Math.min(size,next)-1;
        await collect(await read(start,end,etag),start,end);
      }
    };
    await Promise.all(Array.from({length:4},work));
    return output;
  } finally {
    controller.abort();
  }
}

// Only offer same-version supplemental PDFs named in the verified article manifest.
function publicSupplements(urls:unknown,prefix:string):LiteratureSupplementItem[] {
  if (!Array.isArray(urls)) return [];
  const results:LiteratureSupplementItem[]=[];
  const seen=new Set<string>();
  for (const link of urls) {
    const base="s3://pmc-oa-opendata/"+prefix+"/";
    if (typeof link!=="string" || !link.startsWith(base)) continue;
    const [filename,query]=link.slice(base.length).split("?");
    if (!/^[a-z0-9][a-z0-9_.-]{1,150}\.pdf$/i.test(filename) ||
        !/(?:moesm|supp|_esm|[._-]s\d{2,}|[._-]si[_\d.])/i.test(filename) || seen.has(filename)) continue;
    const digest=new URLSearchParams(query).get("md5");
    if(!digest || !/^[a-f0-9]{32}$/i.test(digest)) continue;
    seen.add(filename);
    results.push({id:randomUUID(),filename,label:filename,status:"available",mimeType:"application/pdf",
      source:"oa-pmc-springer",remoteUrl:PMC+prefix+"/"+filename+"#md5="+digest.toLowerCase()});
  }
  return results;
}

export async function readArchiveSupplement(item:LiteratureSupplementItem,fetchImpl:typeof fetch,signal?:AbortSignal) {
  if(!item.remoteUrl?.startsWith(PMC))return;
  const key=item.remoteUrl.slice(PMC.length);
  const parsed=/^(PMC[1-9]\d{1,11}\.\d{1,6})\/([a-z0-9][a-z0-9_.-]{1,150}\.pdf)#md5=([a-f0-9]{32})$/i.exec(key);
  if(!parsed || parsed[2]!==item.filename)throw Error("补充材料的公开存档标识不匹配。");
  const timeout=AbortSignal.timeout(180_000);
  const bytes=await fetchPdf(fetchImpl,PMC+parsed[1]+"/"+parsed[2],signal ? AbortSignal.any([signal,timeout]) : timeout);
  if(createHash("md5").update(bytes).digest("hex")!==parsed[3] ||
     !bytes.subarray(0,5).equals(Buffer.from("%PDF-")) || !bytes.subarray(-2048).includes("%%EOF"))
    throw Error("补充材料 PDF 未通过完整性校验。");
  return bytes;
}

/**
 * A selected record may have a public copy that the CLI's generic DOI lookup missed.
 * Construct every URL from a validated identifier. Never fetch a model-supplied URL.
 * See https://pmc.ncbi.nlm.nih.gov/tools/pmcaws/ for versioned article metadata.
 */
export async function openArticle(
  fetchImpl: typeof fetch, doiValue:string, pmcidValue:string|undefined,
  saveRoot:string, caller?:AbortSignal,
):Promise<{path:string;source:string;detail:string;supplements:LiteratureSupplementItem[]}|undefined> {
  const doi = normalizeDoi(doiValue);
  const pmcid = pmcidValue?.trim().toUpperCase();
  if (!doi) return;
  const timeout = AbortSignal.timeout(120_000);
  const signal = caller ? AbortSignal.any([timeout,caller]) : timeout;
  const get = async (url:string, limit:number) => {
    signal.throwIfAborted();
    return readBounded(await fetchImpl(url, {signal:AbortSignal.any([signal,AbortSignal.timeout(12_000)]), redirect:"error", credentials:"omit"}),limit);
  };
  let name:string, source:string, detail:string, pdfURL:string, md5:string|undefined;
  let supplements:LiteratureSupplementItem[]=[];
  const arxiv = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v[1-9]\d*)?)$/i.exec(doi);
  if (arxiv) {
    name="arxiv-"+arxiv[1];
    source="arxiv";
    detail="arXiv 预印本 · "+doi;
    pdfURL="https://arxiv.org/pdf/"+arxiv[1];
  } else if (/^10\.21105\/joss\.\d{4,9}$/.test(doi)) {
    name = doi.split("/")[1];
    source = "joss";
    detail = "Journal of Open Source Software · " + doi;
    pdfURL = "https://joss.theoj.org/papers/" + doi + ".pdf";
  } else if (pmcid && /^PMC[1-9]\d{1,11}$/.test(pmcid)) {
    // PMC versions need not start at one. Do not silently fall back to an older manuscript.
    const listing = (await get(PMC+"?list-type=2&prefix="+pmcid+".&delimiter=/&max-keys=100",128*1024)).toString("utf8");
    if (listing.includes("<IsTruncated>true</IsTruncated>")) return;
    const versions = [...listing.matchAll(/<Prefix>(PMC\d+)\.([1-9]\d{0,5})\/<\/Prefix>/g)]
      .filter(m=>m[1]===pmcid).map(m=>Number(m[2]));
    if (!versions.length) return;
    const version=Math.max(...versions);
    name=pmcid+"."+version;
    const key=name+"/"+name;
    const record=JSON.parse((await get(PMC+key+".json",1024*1024)).toString("utf8"));
    if (record?.pmcid!==pmcid || Number(record.version)!==version || typeof record.doi!=="string" ||
        normalizeDoi(record.doi)!==doi || record.is_pmc_openaccess!==true ||
        record.is_retracted!==false || record.is_manuscript===true || typeof record.pdf_url!=="string") return;
    const [uri,query]=record.pdf_url.split("?");
    if (uri!=="s3://pmc-oa-opendata/"+key+".pdf") return;
    const digest=new URLSearchParams(query).get("md5");
    if (digest && !/^[\da-f]{32}$/i.test(digest)) return;
    md5=digest?.toLowerCase();
    pdfURL=PMC+key+".pdf";
    source="pmc-open-access";
    supplements=publicSupplements(record.media_urls,name);
    detail=["PMC",name,doi,record.license_code].filter(Boolean).join(" · ");
  } else return;

  const bytes=source==="pmc-open-access" && md5
    ? await fetchPdf(fetchImpl,pdfURL,signal)
    : await readBounded(await fetchImpl(pdfURL,{signal,redirect:"error",credentials:"omit"}),MAX_PDF_BYTES);
  return savePublicPdf(bytes,saveRoot,name,source,detail,supplements,signal,md5);
}

async function savePublicPdf(bytes:Buffer,saveRoot:string,name:string,source:string,detail:string,
  supplements:LiteratureSupplementItem[],signal:AbortSignal,md5?:string) {
  signal.throwIfAborted();
  if (!bytes.subarray(0,5).equals(Buffer.from("%PDF-")) || !bytes.subarray(-2048).includes("%%EOF"))
    throw new Error("公开存档返回的文件不是完整 PDF。");
  if (md5 && createHash("md5").update(bytes).digest("hex")!==md5)
    throw new Error("PDF 与公开存档公布的校验值不一致。");
  await mkdir(saveRoot,{recursive:true});
  const root=await realpath(saveRoot);
  const dir=join(root,name);
  await mkdir(dir,{recursive:true});
  const resolved=await realpath(dir);
  if (dirname(resolved)!==root || resolved!==dir)
    throw new Error("文献路径不在所选下载目录中。");
  const file=join(dir,name+".pdf");
  signal.throwIfAborted();
  try {
    await atomicWriteFile(file,bytes,{replace:false});
  } catch (error) {
    // An existing matching download can be reused. Never overwrite an unrelated local file.
    if ((error as NodeJS.ErrnoException).code!=="EEXIST" ||
        await realpath(file)!==file || !(await readFile(file)).equals(bytes)) throw error;
  }
  return {path:file,source,detail,supplements};
}

export async function openRepositoryArticle(fetchImpl:typeof fetch,doiValue:string,saveRoot:string,caller?:AbortSignal) {
  const doi=normalizeDoi(doiValue);
  const provider=articleProvider(doi);
  if (!provider) return;
  const signal=AbortSignal.any([AbortSignal.timeout(65_000),...(caller?[caller]:[])]);
  const source=await resolveArticleSource(fetchImpl,doi,signal,readBounded);
  if (!source) return;
  const get=(url:string)=>{
    signal.throwIfAborted();
    return fetchImpl(url,{signal,redirect:"manual",credentials:"omit"});
  };
  let res=await get(source.url);
  // At most one provider-checked hop. No generic redirect following.
  if (source.resolveRedirect && [301,302,303,307,308].includes(res.status)) {
    const location=res.headers.get("location")??"";
    await res.body?.cancel();
    res=await get(source.resolveRedirect(location));
  }
  checkPublicResponse(res);
  const bytes=await readBounded(res,MAX_PDF_BYTES);
  if (bytes.subarray(0,1024).toString("ascii").match(/<(?:!doctype html|html\b)/i) && bytes.subarray(0,5).toString()!=="%PDF-")
    throw new ArticleSourceError("site_html","网站返回了网页，未取得 PDF。");
  const name=provider+"-"+createHash("sha256").update(source.identity).digest("hex").slice(0,24);
  const saved=await savePublicPdf(bytes,saveRoot,name,provider,new URL(source.url).hostname+" · "+source.identity,[],signal,source.md5);
  return {...saved,isPreprint:source.isPreprint};
}

const pdfOrigins = new Set([
  "proceedings.mlr.press","jmlr.org","www.jmlr.org","papers.nips.cc","proceedings.neurips.cc",
  "openaccess.thecvf.com","aclanthology.org","joss.theoj.org","www.nature.com","link.springer.com",
  "www.frontiersin.org","journals.aps.org","pubs.acs.org","www.science.org","academic.oup.com",
  "onlinelibrary.wiley.com","www.tandfonline.com","www.mdpi.com","pubs.rsc.org","www.beilstein-journals.org","europepmc.org",
]);

// Only use HTTPS locations from an independently fetched, matching OA
// record. Never dereference a URL supplied by chat or pass along cookies.
function repositoryPdf(value:unknown):string|undefined {
  if (typeof value!=="string" || value.length>2048) return;
  let u:URL;
  try {u=new URL(value);} catch {return;}
  if (u.protocol!=="https:" || u.port || u.username || u.password || u.hash || u.search) return;
  if (u.pathname.split("/").some(s=>s==="." || s==="..")) return;
  if (u.hostname==="arxiv.org" && /^\/pdf\/\d{4}\.\d{4,5}(?:v\d+)?(?:\.pdf)?$/i.test(u.pathname))
    return u.href.replace(/\.pdf$/i,"");
  if (pdfOrigins.has(u.hostname) && (/\.pdf$/i.test(u.pathname) || /\/(?:pdf|pdfdirect|articlepdf)(?:\/|$)/i.test(u.pathname)))
    return u.href;
}

export async function openIndexedArticle(fetchImpl:typeof fetch,doiValue:string,saveRoot:string,caller?:AbortSignal) {
  const doi=normalizeDoi(doiValue);
  if (!/^10\.\d{4,9}\/[a-z0-9._;()/:+-]{1,400}$/i.test(doi) ||
      doi.split("/").some(s=>!s || s===".." || s===".")) return;
  const signal=AbortSignal.any([AbortSignal.timeout(35_000),...(caller?[caller]:[])]);
  signal.throwIfAborted();
  const response=await fetchImpl("https://api.openalex.org/works/https://doi.org/"+doi,{
    signal:AbortSignal.any([signal,AbortSignal.timeout(8_000)]),redirect:"error",credentials:"omit",
    headers:{Accept:"application/json"},
  });
  if(response.status===404){await response.body?.cancel();return;}
  if(response.status===429 || response.status>=500){
    await response.body?.cancel();
    throw Error("OpenAlex HTTP "+response.status);
  }
  const meta=JSON.parse((await readBounded(response,2*1024*1024)).toString("utf8"));
  if(typeof meta?.doi!=="string" || normalizeDoi(meta.doi)!==doi || meta.is_retracted!==false ||
      meta.open_access?.is_oa!==true) return;
  const seen=new Set<string>();
  let failed=false;
  let indexedLink=false;
  let failure:unknown;
  for (const location of [meta.best_oa_location,...(Array.isArray(meta.locations)?meta.locations:[])]) {
    if (location?.is_oa!==true) continue;
    indexedLink ||= !!location.pdf_url;
    let url=repositoryPdf(location.pdf_url);
    if(!url && typeof location.landing_page_url==="string"){
      try {url=publisherPdf(new URL(location.landing_page_url),doi)?.href;} catch {/* Bad index metadata. */}
    }
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const host=new URL(url).hostname;
    const name="oa-"+createHash("sha256").update(doi).digest("hex").slice(0,24);
    try {
      const response=await fetchImpl(url,{
        signal:AbortSignal.any([signal,AbortSignal.timeout(18_000)]), redirect:"error",credentials:"omit",
      });
      checkPublicResponse(response);
      const bytes=await readBounded(response,MAX_PDF_BYTES);
      const saved=await savePublicPdf(bytes,saveRoot,name,"openalex-oa",host+" · "+doi,[],signal);
      return {...saved,isPreprint:host==="arxiv.org" || location.version==="submittedVersion"};
    } catch (error) {
      signal.throwIfAborted();
      failure=error;
      failed=true;
      if (seen.size>=3) break;
    }
  }
  if (failure instanceof ArticleSourceError || failure instanceof TypeError || (failure instanceof Error && failure.name==="TimeoutError")) throw failure;
  if (failed) throw new ArticleSourceError("invalid_pdf","有公开全文线索，但未取得完整 PDF。");
  if (indexedLink) throw new ArticleSourceError("unsupported_link","有公开全文线索，暂不支持自动获取该来源。");
}

/** Prefer a record's matching archive identifier over another network lookup.
 * Neither a model-supplied URL nor any university credentials enter this path. */
export async function openCatalogArticle(
  fetchImpl:typeof fetch, record:{doi:string;pmcid?:string;arxivId?:string;pdfUrl?:string},
  saveRoot:string,caller?:AbortSignal,
) {
  const {pmcid,arxivId,pdfUrl}=record;
  const doi=normalizeDoi(record.doi);
  let url:string|undefined;
  if(pmcid && /^PMC\d+$/i.test(pmcid) && pdfUrl &&
      pdfUrl==="https://europepmc.org/backend/ptpmcrender.fcgi?accid="+pmcid+"&blobtype=pdf")
    url=pdfUrl;
  if(arxivId && /^(?:[a-z-]+\/)?\d{4}\.?\d{3,5}(?:v\d+)?$/i.test(arxivId))
    url="https://arxiv.org/pdf/"+arxivId;
  if(!url && pdfUrl && doi){
    const approved=repositoryPdf(pdfUrl);
    if(approved && publisherPdf(new URL(approved),doi)?.href===approved)url=approved;
  }
  if(!url)return;
  const signal=AbortSignal.any([AbortSignal.timeout(15000),...(caller?[caller]:[])]);
  signal.throwIfAborted();
  const response=await fetchImpl(url,{redirect:"error",credentials:"omit",signal});
  checkPublicResponse(response);
  const bytes=await readBounded(response,MAX_PDF_BYTES);
  const {inspectPDF}=await import("./pdf-inspector.js");
  await inspectPDF(bytes);
  const name="catalog-"+createHash("sha256").update(url).digest("hex").slice(0,24);
  const saved=await savePublicPdf(bytes,saveRoot,name,"catalog-pdf",new URL(url).hostname+" · "+(doi||arxivId||pmcid),[],signal);
  return {...saved,isPreprint:new URL(url).hostname==="arxiv.org"};
}

export async function sizeArchiveSupplements(items:LiteratureSupplementItem[], fetchImpl:typeof fetch, signal?:AbortSignal) {
  const limit=AbortSignal.timeout(6500);
  const active=signal?AbortSignal.any([signal,limit]):limit;
  // Fetch sizes for the initial queue only; all entries remain available for manual selection.
  await Promise.allSettled(items.slice(0,8).map(async item=>{
    if(!item.remoteUrl?.startsWith(PMC))return;
    const response=await fetchImpl(item.remoteUrl.split("#")[0],{method:"HEAD",redirect:"error",credentials:"omit",signal:active});
    const bytes=Number(response.headers.get("content-length"));
    if(response.ok && Number.isSafeInteger(bytes) && bytes>0) item.size=bytes;
  }));
  signal?.throwIfAborted();
}
