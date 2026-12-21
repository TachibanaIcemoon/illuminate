import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIPv4 } from "node:net";
import { createHash } from "node:crypto";
import { extractDoiQuery, normalizeDoi } from "../src/shared/literature/dedup.js";
import type { UnifiedLiteratureRecord } from "../src/shared/literature/types.js";
import { webLink } from "./paper-metadata.js";

const deny=new BlockList();
for(const subnet of ["0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16","172.16.0.0/12",
  "192.0.0.0/24","192.0.2.0/24","192.88.99.0/24","192.168.0.0/16","198.18.0.0/15","198.51.100.0/24","203.0.113.0/24",
  "224.0.0.0/3"]) {
  const [ip,prefix]=subnet.split("/");
  deny.addSubnet(ip,Number(prefix),"ipv4");
}
export function publicIP(address:string){return isIPv4(address)&&!deny.check(address,"ipv4");}
export type Article = {url:string; html?:string;pages?:string[];title?:string};
export type ReadArticle = (link:string, signal:AbortSignal)=>Promise<Article>;
const cap=12*1024*1024;

// No WebVPN session, referrer, cookies, cached authentication or environment proxy.
// Pin the checked address to this connection, including every redirect.
async function page(link:string,signal:AbortSignal,remaining=4):Promise<{url:string;data:Buffer;type:string}> {
  const safe=webLink(link);
  if (!safe||remaining<0)throw Error("不支持此地址或重定向过多");
  const target=new URL(safe);
  const ip=await lookup(target.hostname,{family:4});
  if(!publicIP(ip.address))throw Error("仅限公共网页");
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const req=get(target,{agent:false,family:4,signal,lookup:(_host,_opts,done)=>done(null,ip.address,4),
      headers:{"user-agent":"illuminate literature reader","accept":"text/html, application/pdf","accept-encoding":"identity"}},res=>{
      const type=(res.headers["content-type"]??"").split(";")[0].trim().toLowerCase();
      if([301,302,303,307,308].includes(res.statusCode??0)&&res.headers.location){
        res.destroy();
        try {
          const next=new URL(res.headers.location,target);
          if(next.searchParams.get("error")==="cookies_not_supported") {
            reject(Error("出版商要求浏览器登录"));return;
          }
          resolve(page(next.href,signal,remaining-1));
        }catch(e){reject(e);}
        return;
      }
      if(res.statusCode!==200||!["text/html","application/xhtml+xml","application/pdf"].includes(type)||
        Number(res.headers["content-length"])>cap){res.destroy();reject(Error("网页不可供公开阅读"));return;}
      const chunks:Buffer[]=[];let size=0;
      res.on("error",reject);
      res.on("data",(chunk:Buffer)=>{
        size+=chunk.length;
        if(size>cap){res.destroy();reject(Error("文档过大"));return;}
        chunks.push(chunk);
      });
      res.on("end",()=>resolve({url:safe,type,data:Buffer.concat(chunks)}));
    });
    req.on("error",reject);
  });
}

export async function readPublicPDF(data:Uint8Array,signal:AbortSignal):Promise<Pick<Article,"title"|"pages">> {
  const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task=getDocument({data:Uint8Array.from(data),useWorkerFetch:false,useSystemFonts:true,disableFontFace:true,stopAtErrors:true});
  const close=()=>void task.destroy().catch(()=>undefined);
  signal.addEventListener("abort",close,{once:true});
  try{
    const doc=await task.promise;
    const title=(await doc.getMetadata()).info as {Title?:string}|null;
    const pages:string[]=[];
    for(let i=1;i<=Math.min(doc.numPages,16);i++) {
      signal.throwIfAborted();
      const p=await doc.getPage(i);
      const content=await p.getTextContent();
      pages.push(content.items.map(item=>"str" in item?item.str:"").join(" ").slice(0,24000));
      p.cleanup();
    }
    return {title:typeof title?.Title==="string"?title.Title:undefined,pages};
  } finally {signal.removeEventListener("abort",close);await task.destroy().catch(()=>undefined);}
}

export const readArticle:ReadArticle=async(link,signal)=>{
  const scope=AbortSignal.any([signal,AbortSignal.timeout(6500)]);
  const {url,type,data}=await page(link,scope);
  if(type==="application/pdf")return {url,...await readPublicPDF(data,scope)};
  // Use the stable source URL when a publisher redirects to a session-specific address.
  return {url:webLink(url)??link,html:data.toString("utf8").slice(0,2500000)};
};

export function plainText(text:string){
  return text.replace(/<(script|style|noscript|svg|nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ")
    .replace(/<[^>]{0,4096}>/g," ").replace(/&(?:amp|lt|gt|nbsp|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi,m=>{
      const code=m[2]==="x"?parseInt(m.slice(3),16):Number(m.slice(2,-1));
      return ({"&amp;":"&","&lt;":"<","&gt;":">","&nbsp;":" ","&quot;":'"',"&apos;":"'"} as Record<string,string>)[m]??
        (code>0&&code<=0x10ffff?String.fromCodePoint(code):" ");
    }).replace(/\s+/g," ").trim();
}
export function articleRecord(article:Article,query:string):UnifiedLiteratureRecord|undefined {
  const meta=new Map<string,string[]>();
  for(const [tag] of (article.html??"").matchAll(/<meta\b[^>]{0,9000}>/gi)){
    const attrs:Record<string,string>=Object.create(null);
    for(const [,key,,value] of tag.matchAll(/\b(name|property|content)\s*=\s*(["'])(.*?)\2/gi))attrs[key.toLowerCase()]=value;
    const key=(attrs.name??attrs.property)?.toLowerCase();
    if(key&&attrs.content)meta.set(key,[...(meta.get(key)??[]),plainText(attrs.content)]);
  }
  const value=(...keys:string[])=>keys.map(k=>meta.get(k)?.[0]).find(Boolean)??"";
  const doi=normalizeDoi(extractDoiQuery(value("citation_doi","dc.identifier","dc.identifier.doi","prism.doi")));
  const title=(value("citation_title","dc.title",...(doi?["og:title"]:[]))||article.title||"").slice(0,450);
  if(!title||(!doi&&!value("citation_title")&&!article.pages?.length))return;
  const abstract=(value("citation_abstract","dc.description","description","og:description")||article.pages?.[0]||"").slice(0,1800);
  if(!matchesQuery(title+" "+abstract,query))return;
  const year=Number(value("citation_publication_date","citation_date","dc.date").match(/(?:19|20)\d{2}/)?.[0])||undefined;
  const now=new Date().toISOString();
  return {id:createHash("sha256").update(doi||article.url).digest("hex").slice(0,32),title,doi,year,
    authors:meta.get("citation_author")??meta.get("dc.creator")??[],journal:value("citation_journal_title","citation_conference_title"),
    abstract,url:article.url,pdfUrl:webLink(value("citation_pdf_url")),sources:[new URL(article.url).hostname],
    downloadStatus:"none",supplements:[],createdAt:now,updatedAt:now};
}
function words(query:string){
  return [...new Set(query.toLowerCase().match(/[\p{L}\d]{2,}/gu)??[])].filter(w=>!/^(?:on|and|from|the|of|for|paper|in|research|to|with|papers)$/i.test(w));
}
export function matchesQuery(text:string,query:string) {
  const lower=text.toLowerCase(),terms=words(query);
  return !terms.length||terms.some(w=>lower.includes(w));
}
export function findExcerpt(source:Article,query:string) {
  const pages=source.pages??[plainText((source.html??"").match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1]??source.html??"")];
  const terms=words(query);let score=0,hit:{text:string;section:string}|undefined;
  pages.forEach((page,i)=>{
    for(let offset=0;offset<page.length;offset+=420) {
      const text=page.slice(offset,offset+640).trim();
      const weight=terms.filter(w=>text.toLowerCase().includes(w)).length;
      if(weight>score && text.length>20){score=weight;hit={text,section:source.pages?"PDF 第 "+(i+1)+" 页":"网页片段"};}
    }
  });
  return hit;
}
