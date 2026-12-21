import { safeSearchTerm, type DeepLookup, type DeepResponse, type PublicEvidence } from "../src/shared/deep-research.js";
import { discover, searchWebPapers, type WebOptions } from "./web-literature.js";
import { webLink } from "./paper-metadata.js";
import { findExcerpt, plainText, readArticle, type Article, type ReadArticle } from "./public-article.js";

function evidence(doc:Article,query:string):Pick<PublicEvidence,"kind"|"text"|"page"|"excerptUrl">|undefined {
  const url=webLink(doc.url);
  if(!url)return;
  const hit=findExcerpt(doc,query);
  if(!hit||hit.text.trim().length<55||/checking your browser|verify you are human|access denied|enable javascript and cookies|请输入验证码/i.test(hit.text))return;
  const page=doc.pages?Number(hit.section.match(/\d+/)?.[0]):undefined;
  return {kind:doc.pages?"pdf":"page",text:hit.text,excerptUrl:url,page};
}

/** Searches never accept a URL to open from the renderer or from a model.
 * A document must be in a search receipt. The public reader validates each hop. */
export async function deepLookup(input:DeepLookup,options:WebOptions):Promise<DeepResponse>{
  if(!safeSearchTerm(input?.query)||!["papers","web"].includes(input.channel))throw Error("检索词或来源类型无效。");
  const signal=options.signal??new AbortController().signal;
  signal.throwIfAborted();
  const query=input.query.trim();
  const excluded=new Set(Array.isArray(input.exclude)?input.exclude.filter(v=>typeof v==="string").slice(0,150):[]);
  const cache=new Map<string,Promise<Article>>();
  const read:ReadArticle=(url,requestSignal)=>{
    const safe=webLink(url);
    if(!safe)return Promise.reject(Error("非公开地址"));
    const found=cache.get(safe);
    if(found)return found;
    const next=(options.read??readArticle)(safe,requestSignal);
    cache.set(safe,next);
    return next;
  };
  const warnings:string[]=[];
  const rows:PublicEvidence[]=[];
  if(input.channel==="web"){
    const links=await discover(query,6,options,signal,true);
    const distinct=[...new Map(links.map(l=>[l.url,l])).values()].filter(l=>!excluded.has(l.url)).slice(0,8);
    for(let i=0;i<distinct.length&&rows.length<6;i+=4){
      signal.throwIfAborted();
      const block=await Promise.all(distinct.slice(i,i+4).map(async link=>{
        try{
          const doc=await read(link.url,signal);
          const hit=evidence(doc,query);
          if(!hit)return;
          const title=plainText(doc.title||doc.html?.match(/<title[^>]*>([\s\S]{1,700}?)<\/title>/i)?.[1]||link.title||"").slice(0,300);
          const url=webLink(doc.url);
          if(!title||!url||excluded.has(url))return;
          return {title,url,origin:new URL(url).hostname,...hit};
        }catch{signal.throwIfAborted();}
      }));
      for(const row of block)if(row&&rows.length<6)rows.push(row);
    }
    if(!rows.length)warnings.push("未取得匹配的公开网页文字。");
  }else{
    const result=await searchWebPapers({query,maxResults:6,readOnly:true,exclude:[...excluded]},{...options,read});
    warnings.push(...result.warnings.filter(line=>!line.startsWith("目标 ")));
    const records=result.records.filter(r=>webLink(r.url));
    for(let i=0;i<records.length;i+=3){
      signal.throwIfAborted();
      rows.push(...await Promise.all(records.slice(i,i+3).map(async p=>{
        const url=p.url!;
        const article:PublicEvidence={title:p.title,url,origin:p.journal||new URL(url).hostname,doi:p.doi||undefined,
          year:p.year,kind:p.abstract?"abstract":"title",text:(p.abstract||"").slice(0,1600)};
        for(const link of new Set([p.pdfUrl,url])){
          if(!link)continue;
          try{
            const hit=evidence(await read(link,signal),query);
            if(hit)return {...article,...hit};
          }catch{signal.throwIfAborted();}
        }
        return article;
      })));
    }
    if(!rows.length&&!warnings.length)warnings.push("没有找到匹配的学术题录。");
  }
  signal.throwIfAborted();
  return {sources:rows,warnings};
}
