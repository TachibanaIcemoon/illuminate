import { articleProvider, researchSquareVersion } from "../src/shared/literature/articleProvider.js";
import { normalizeDoi } from "../src/shared/literature/dedup.js";

/** Every hop is a fixed public origin and a checked ID. Never forward cookies,
 * reuse a private browser session or follow a redirect supplied by a record. */
export class ArticleSourceError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tmu = "https://torontomu.scholaris.ca";
const iowa = "https://dr.lib.iastate.edu/server/api";
const jss = "https://www.jstatsoft.org";
const badReference = () => new ArticleSourceError("source_mismatch","无法核对题录与存档文件。");

function meta(html: string, name: string) {
  for (const tag of html.matchAll(/<meta\s[^>]{1,2600}>/gi)) {
    if (tag[0].match(/\sname\s*=\s*["']([^"']+)["']/i)?.[1].toLowerCase() === name)
      return tag[0].match(/\scontent\s*=\s*["']([^"']+)["']/i)?.[1].trim();
  }
}

export function checkPublicResponse(response: Response) {
  if (response.ok) return;
  void response.body?.cancel().catch(()=>undefined);
  if ([401,403].includes(response.status))
    throw new ArticleSourceError("site_denied", "来源拒绝自动下载（HTTP "+response.status+"）。");
  if (response.status===429 || response.status>=500)
    throw new ArticleSourceError("source_busy","来源服务暂不可用（HTTP "+response.status+"）。");
  if (response.status>=300 && response.status<400)
    throw new ArticleSourceError("site_html","下载地址跳转到了其他页面。");
  throw new ArticleSourceError("link_unavailable","下载地址不可用（HTTP "+response.status+"）。");
}

type Source = {
  url:string; identity:string; md5?:string; isPreprint?:boolean;
  resolveRedirect?:(location:string)=>string;
};

export async function resolveArticleSource(
  fetchImpl: typeof fetch, doi: string, signal: AbortSignal,
  readBounded:(response:Response,limit:number)=>Promise<Buffer>,
):Promise<Source|undefined> {
  const request = (url:string) => {
    signal.throwIfAborted();
    return fetchImpl(url, {credentials:"omit",redirect:"manual",
      signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)])});
  };
  const redirect = async (url:string) => {
    const r=await request(url);
    if (![301,302,303,307,308].includes(r.status)) {
      checkPublicResponse(r);
      await r.body?.cancel();
      throw badReference();
    }
    await r.body?.cancel();
    return r.headers.get("location") ?? "";
  };
  const text = async (url:string) => {
    const r=await request(url);
    checkPublicResponse(r);
    return (await readBounded(r,4*1024*1024)).toString("utf8");
  };
  const json = async (url:string) => JSON.parse(await text(url));
  const provider=articleProvider(doi);
  const version=researchSquareVersion(doi);
  if (version) {
    // Verify the version page. The PDF meta tag can point to a newer revision.
    const page="https://www.researchsquare.com/article/"+version;
    const html=await text(page);
    if (normalizeDoi(meta(html,"citation_doi"))!==doi) throw badReference();
    const prefix="https://assets-eu.researchsquare.com/files/"+version+"/";
    return {
      url:page+".pdf",identity:doi,isPreprint:true,
      resolveRedirect(location) {
        if (!location.startsWith(prefix)) throw badReference();
        const asset=location.slice(prefix.length).match(/^([a-f0-9-]{36})\.pdf(?:\?c=\d{1,16})?$/i);
        if (!asset || !uuid.test(asset[1].toLowerCase())) throw badReference();
        return location;
      },
    };
  }
  if (provider==="techrxiv") {
    return {url:"https://www.techrxiv.org/doi/pdf/"+doi,identity:doi,isPreprint:true};
  }
  if (provider==="jss") {
    // JSS article pages also list code and datasets. Use only the Paper PDF.
    const slug=doi.split("/jss.")[1].replace(".","");
    const html=await text(jss+"/article/view/"+slug);
    if (normalizeDoi(meta(html,"citation_doi"))!==doi) throw badReference();
    for (const anchor of html.matchAll(/<a\s[^>]{1,1800}>([\s\S]{1,600}?)<\/a>/gi)) {
      if (!/fa-file-pdf/i.test(anchor[1]) || !/\bPaper\b/i.test(anchor[1])) continue;
      const link=anchor[0].match(/\shref=["']https:\/\/www\.jstatsoft\.org\/(?:index\.php\/jss\/)?article\/view\/(v\d+i\d+)\/(\d{1,10})["']/i);
      if (link?.[1]===slug)
        return {url:jss+"/article/download/"+slug+"/"+link[2],identity:doi};
    }
    throw new ArticleSourceError("site_html","期刊页面未列出可核对的正文 PDF。");
  }
  if (provider==="tmu") {
    const entry=await redirect("https://doi.org/"+doi);
    const original=entry.match(/^https:\/\/rshare\.library\.(?:torontomu|ryerson)\.ca\/articles\/[a-z_]+\/[a-z0-9_-]+\/(\d{4,12})(?:\/(\d{1,4}))?$/i);
    const id=doi.split(".").at(-1)!;
    const record=original && doi.endsWith("."+original[1]+(original[2]?".v"+original[2]:"")) ?
      await redirect(entry) : entry;
    const item=record.match(/^https:\/\/torontomu\.scholaris\.ca\/items\/([\da-f-]+)$/)?.[1];
    if (!item || !uuid.test(item)) throw badReference();
    const html=await text(tmu+"/items/"+item);
    const canonical=normalizeDoi(meta(html,"citation_doi"));
    // The unversioned DOI may point to the current version. A versioned DOI
    // may never silently resolve to the latest version.
    if (canonical!==doi && !(/^\d+$/.test(id) && canonical.startsWith(doi+".v") && /^\d+$/.test(canonical.slice(doi.length+2))))
      throw badReference();
    const blob=meta(html,"citation_pdf_url")?.match(/^https:\/\/torontomu\.scholaris\.ca\/bitstreams\/([a-f0-9-]+)\/download$/)?.[1];
    if (!blob || !uuid.test(blob)) throw badReference();
    return {url:tmu+"/server/api/core/bitstreams/"+blob+"/content",identity:canonical};
  }
  if (provider==="iastate") {
    const page=await redirect("https://doi.org/"+doi);
    const handle=page.match(/^https:\/\/dr\.lib\.iastate\.edu\/handle\/(20\.500\.12876\/\d{1,12})$/)?.[1];
    const itemLink=handle ? await redirect(iowa+"/pid/find?id="+encodeURIComponent(handle)) : page;
    const item=itemLink.match(/^https:\/\/dr\.lib\.iastate\.edu\/(?:server\/api\/core\/)?items\/([a-f0-9-]+)$/)?.[1];
    if (!item || !uuid.test(item)) throw badReference();
    const base=iowa+"/core/items/"+item;
    const record=await json(base);
    const ids=record?.metadata?.["dc.identifier.doi"];
    if (record?.withdrawn!==false || record?.inArchive!==true || !Array.isArray(ids) ||
      !ids.some(v=>typeof v?.value==="string" && normalizeDoi(v.value)===doi)) throw badReference();
    const bundles=(await json(base+"/bundles"))?._embedded?.bundles;
    if (!Array.isArray(bundles)) throw badReference();
    const originals=bundles.filter(b=>b?.name==="ORIGINAL");
    if (originals.length!==1 || !uuid.test(originals[0].uuid)) throw badReference();
    const files=await json(iowa+"/core/bundles/"+originals[0].uuid+"/bitstreams");
    const rows=files?._embedded?.bitstreams;
    if (!Array.isArray(rows) || files.page?.totalPages>1) throw badReference();
    const pdfs=rows.filter(f=>typeof f?.name==="string" && /\.pdf$/i.test(f.name));
    if (pdfs.length!==1 || !uuid.test(pdfs[0].uuid)) throw badReference();
    const checksum=pdfs[0].checkSum;
    const md5=checksum?.checkSumAlgorithm==="MD5" ? String(checksum.value).toLowerCase() : undefined;
    if (md5!==undefined && !/^[a-f0-9]{32}$/.test(md5)) throw badReference();
    return {url:iowa+"/core/bitstreams/"+pdfs[0].uuid+"/content",identity:doi,md5};
  }
}
