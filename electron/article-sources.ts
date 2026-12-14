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
  if (provider==="zenodo") {
    const zenodoId=/^10\.5281\/zenodo\.([1-9]\d{0,14})$/i.exec(doi)?.[1];
    if (!zenodoId) throw badReference();
    const record=await json("https://zenodo.org/api/records/"+zenodoId);
    if (typeof record?.doi!=="string" || normalizeDoi(record.doi)!==doi ||
        record?.metadata?.access_right!=="open" || record?.state==="retracted" ||
        record?.is_retracted===true || record?.withdrawn===true || record?.tombstone!=null)
      throw badReference();
    const versions=record?.metadata?.relations?.version;
    if (Array.isArray(versions) && versions.some((v:unknown)=>Boolean(v && typeof v==="object" &&
        ((v as Record<string,unknown>).is_withdrawn===true || (v as Record<string,unknown>).state==="retracted" ||
         (v as Record<string,unknown>).tombstone!=null))))
      throw badReference();
    if (!Array.isArray(record?.files)) throw badReference();
    const fileKey=(f:Record<string,unknown>)=>typeof f.key==="string" ? f.key : typeof f.filename==="string" ? f.filename : "";
    const pdfs=(record.files as unknown[]).filter((f:unknown):f is Record<string,unknown>=>
      Boolean(f && typeof f==="object" && /\.pdf$/i.test(fileKey(f as Record<string,unknown>))));
    let chosen:Record<string,unknown>|undefined=pdfs.length===1 ? pdfs[0] : undefined;
    if (!chosen && pdfs.length>1) {
      const defaultPreview=typeof record?.default_preview==="string" ? record.default_preview :
        typeof record?.metadata?.default_preview==="string" ? record.metadata.default_preview : undefined;
      const primaries=pdfs.filter((f:Record<string,unknown>)=>f.primary===true || f.default===true ||
        (defaultPreview!==undefined && fileKey(f)===defaultPreview));
      if (primaries.length===1) chosen=primaries[0];
    }
    if (!chosen) throw badReference();
    const key=fileKey(chosen);
    if (!key || key==="." || key===".." || /[\\/]/.test(key)) throw badReference();
    const links=chosen.links && typeof chosen.links==="object" ? chosen.links as Record<string,unknown> : undefined;
    if (links?.self!==undefined && (typeof links.self!=="string" || !links.self.startsWith("https://zenodo.org/")))
      throw badReference();
    if (links?.content!==undefined && (typeof links.content!=="string" || !links.content.startsWith("https://zenodo.org/")))
      throw badReference();
    const rawUrl=(typeof links?.content==="string" ? links.content : undefined) ??
      (typeof links?.self==="string" ? links.self : undefined) ??
      ("https://zenodo.org/api/records/"+zenodoId+"/files/"+encodeURIComponent(key)+"/content");
    let u:URL;
    try {u=new URL(rawUrl);} catch {throw badReference();}
    if (u.protocol!=="https:" || u.hostname!=="zenodo.org" || u.port || u.username || u.password || u.hash ||
        u.pathname.split("/").slice(1).some(s=>!s || s==="." || s===".."))
      throw badReference();
    const recPath=/^\/(?:api\/)?records\/([1-9]\d{0,14})\/files\/[^/]+(?:\/content)?$/i.exec(u.pathname);
    const bucketPath=/^\/api\/files\/([a-f0-9-]{36})\/[^/]+$/i.exec(u.pathname);
    if (recPath) {
      if (recPath[1]!==zenodoId) throw badReference();
    } else if (!bucketPath || !uuid.test(bucketPath[1].toLowerCase())) {
      throw badReference();
    }
    if (u.search && u.search!=="?download=1") throw badReference();
    let md5:string|undefined;
    if (chosen.checksum!==undefined && chosen.checksum!==null && chosen.checksum!=="") {
      if (typeof chosen.checksum!=="string") throw badReference();
      if (/^md5:/i.test(chosen.checksum)) {
        const match=/^md5:([a-f0-9]{32})$/i.exec(chosen.checksum.trim());
        if (!match) throw badReference();
        md5=match[1].toLowerCase();
      }
    }
    return {url:u.href,identity:doi,md5};
  }
  if (provider==="biorxiv") {
    const bioMatch=/^(10\.1101\/(?:\d{4}\.\d{2}\.\d{2}\.)?\d{5,10})(v[1-9]\d{0,2})?$/i.exec(doi);
    if (!bioMatch) throw badReference();
    const baseDoi=bioMatch[1].toLowerCase();
    const manuscriptId=baseDoi.slice("10.1101/".length);
    const reqVersion=bioMatch[2]?.toLowerCase();
    let host="https://www.biorxiv.org";
    let res=await request(host+"/content/"+doi);
    if (res.status===404) {
      await res.body?.cancel().catch(()=>undefined);
      host="https://www.medrxiv.org";
      res=await request(host+"/content/"+doi);
    }
    if ([301,302,303,307,308].includes(res.status)) {
      const loc=res.headers.get("location") ?? "";
      await res.body?.cancel().catch(()=>undefined);
      let target:URL;
      try {target=new URL(loc,host);} catch {throw badReference();}
      if (target.protocol!=="https:" || (target.hostname!=="www.biorxiv.org" && target.hostname!=="www.medrxiv.org") ||
          target.port || target.username || target.password || target.search || target.hash)
        throw badReference();
      const expectedPrefix="/content/"+baseDoi;
      const tail=target.pathname.toLowerCase().slice(expectedPrefix.length);
      if (!target.pathname.toLowerCase().startsWith(expectedPrefix) || !/^(?:v[1-9]\d{0,2})?$/.test(tail))
        throw badReference();
      if (reqVersion && tail && tail!==reqVersion) throw badReference();
      host="https://"+target.hostname;
      res=await request(target.href);
    }
    checkPublicResponse(res);
    const html=(await readBounded(res,4*1024*1024)).toString("utf8");
    const pageDoi=normalizeDoi(meta(html,"citation_doi"));
    if (pageDoi!==baseDoi && !(reqVersion && pageDoi===doi)) throw badReference();
    const pdfMeta=meta(html,"citation_pdf_url");
    if (!pdfMeta || (!pdfMeta.startsWith("https://www.biorxiv.org/content/") && !pdfMeta.startsWith("https://www.medrxiv.org/content/")))
      throw badReference();
    let pdfUrl:URL;
    try {pdfUrl=new URL(pdfMeta);} catch {throw badReference();}
    if (pdfUrl.protocol!=="https:" || pdfUrl.hostname!==new URL(host).hostname || pdfUrl.port ||
        pdfUrl.username || pdfUrl.password || pdfUrl.search || pdfUrl.hash ||
        !pdfUrl.pathname.startsWith("/content/") || !pdfUrl.pathname.toLowerCase().endsWith(".full.pdf") ||
        pdfUrl.pathname.split("/").slice(1).some(s=>!s || s==="." || s===".."))
      throw badReference();
    const lowerPath=pdfUrl.pathname.toLowerCase();
    const fileName=lowerPath.slice(lowerPath.lastIndexOf("/")+1);
    if (reqVersion) {
      if (fileName!==manuscriptId+reqVersion+".full.pdf") throw badReference();
    } else {
      const escapedId=manuscriptId.replace(/\./g,"\\.");
      if (!new RegExp("^"+escapedId+"(?:v[1-9]\\d{0,2})?\\.full\\.pdf$").test(fileName)) throw badReference();
    }
    return {url:pdfUrl.href,identity:doi,isPreprint:true};
  }
  if (provider==="osf") {
    const osfId=/^10\.312(?:19|24|34)\/osf\.io\/([a-z0-9]{5,12})$/i.exec(doi)?.[1].toLowerCase();
    if (!osfId) throw badReference();
    const preprintRes=await json("https://api.osf.io/v2/preprints/"+osfId+"/");
    const data=preprintRes?.data;
    if (!data || (typeof data.id==="string" && data.id.toLowerCase()!==osfId)) throw badReference();
    if (data.attributes?.date_withdrawn!=null || data.attributes?.withdrawn===true) throw badReference();
    const preprintDoi=typeof data.links?.preprint_doi==="string" ? normalizeDoi(data.links.preprint_doi) : "";
    const attrDoi=typeof data.attributes?.doi==="string" ? normalizeDoi(data.attributes.doi) : "";
    if (preprintDoi!==doi && attrDoi!==doi) throw badReference();
    const primaryFileId=data.relationships?.primary_file?.data?.id;
    if (typeof primaryFileId!=="string" || !/^[a-z0-9]{5,32}$/i.test(primaryFileId)) throw badReference();
    const fileRes=await json("https://api.osf.io/v2/files/"+primaryFileId+"/");
    const fileData=fileRes?.data;
    if (!fileData || (typeof fileData.id==="string" && fileData.id.toLowerCase()!==primaryFileId.toLowerCase()))
      throw badReference();
    const fileName=fileData.attributes?.name;
    if (typeof fileName!=="string" || !/\.pdf$/i.test(fileName.trim())) throw badReference();
    const rawMd5=fileData.attributes?.extra?.hashes?.md5;
    let md5:string|undefined;
    if (rawMd5!==undefined && rawMd5!==null && rawMd5!=="") {
      if (typeof rawMd5!=="string" || !/^[a-f0-9]{32}$/i.test(rawMd5.trim())) throw badReference();
      md5=rawMd5.trim().toLowerCase();
    }
    return {
      url:"https://osf.io/download/"+primaryFileId+"/",
      identity:doi,
      md5,
      isPreprint:true,
      resolveRedirect(location) {
        let u:URL;
        let decodedSearch="";
        try {
          u=new URL(location);
          decodedSearch=decodeURIComponent(u.search);
        } catch {
          throw badReference();
        }
        if (u.protocol!=="https:" || u.hostname!=="files.osf.io" || u.port || u.username || u.password || u.hash ||
            u.pathname.length<2 || u.pathname.split("/").slice(1).some(s=>!s || s==="." || s==="..") ||
            /(?:^|[?&])(?:url|redirect|next|target|dest)=/i.test(u.search) || /https?:/i.test(decodedSearch))
          throw badReference();
        return u.href;
      },
    };
  }
  if (provider==="chemrxiv") {
    if (doi.split("/").some(s=>!s || s==="." || s==="..")) throw badReference();
    const item=await json("https://chemrxiv.org/engage/chemrxiv/public-api/v1/items/doi/"+encodeURIComponent(doi));
    if (typeof item?.doi!=="string" || normalizeDoi(item.doi)!==doi) throw badReference();
    if (item?.status==="WITHDRAWN" || item?.isRetracted===true) throw badReference();
    const assetUrl=item?.asset?.original?.url;
    const prefix="https://chemrxiv.org/engage/api-gateway/chemrxiv/assets/";
    if (typeof assetUrl!=="string" || !assetUrl.startsWith(prefix)) throw badReference();
    let u:URL;
    try {u=new URL(assetUrl);} catch {throw badReference();}
    if (u.protocol!=="https:" || u.hostname!=="chemrxiv.org" || u.port || u.username || u.password || u.search || u.hash ||
        !u.pathname.startsWith("/engage/api-gateway/chemrxiv/assets/") || !u.pathname.toLowerCase().endsWith(".pdf") ||
        u.pathname.split("/").slice(1).some(s=>!s || s==="." || s===".."))
      throw badReference();
    return {url:u.href,identity:doi,isPreprint:true};
  }
}
