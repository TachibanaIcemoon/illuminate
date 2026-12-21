import type { LiteratureDoiVerifyResponse, LiteratureSearchRequest, LiteratureSearchResponse, UnifiedLiteratureRecord } from "../src/shared/literature/types.js";
import { cleanDisplayDoi, deduplicateSearchRecords, extractDoiQuery, normalizeDoi, normalizeRawPaperSearchRecord } from "../src/shared/literature/dedup.js";
import { readLimitedText } from "./research-service.js";

const record=(value:unknown):Record<string,unknown>=>typeof value==="object" && value!==null?
  value as Record<string,unknown>:{};
const first=(value:unknown)=>typeof value==="string"?value:Array.isArray(value)&&typeof value[0]==="string"?value[0]:"";
const doiPattern=/^10\.\d{4,9}\/[^\s<>"]{1,450}$/i;

function item(raw:unknown,time:string):UnifiedLiteratureRecord|undefined {
  const data=record(raw);
  const doi=cleanDisplayDoi(first(data.DOI));
  const title=first(data.title);
  if(!doiPattern.test(doi)||!title.trim())return;
  const date=record(data.issued)["date-parts"];
  const year=Array.isArray(date)&&Array.isArray(date[0])?Number(date[0][0]):undefined;
  const authors=Array.isArray(data.author)?data.author.map(value=>{
    const person=record(value);
    return first(person.name) || [first(person.given),first(person.family)].filter(Boolean).join(" ");
  }).filter(Boolean):[];
  const paper=normalizeRawPaperSearchRecord({doi,title,year,authors,
    journal:first(data["container-title"]),abstract:first(data.abstract),
    citationCount:data["is-referenced-by-count"],url:"https://doi.org/"+doi,source:"crossref"},"crossref");
  return {...paper,verified:{verifiedAt:time,verifiedSources:["crossref"],doiVerified:true}};
}

async function query(url:URL, fetchImpl:typeof fetch):Promise<unknown> {
  const response=await fetchImpl(url,{headers:{accept:"application/json","user-agent":"illuminate (https://github.com/TachibanaIcemoon/illuminate)"},
    redirect:"error",credentials:"omit",signal:AbortSignal.timeout(12000)}).catch(()=>{throw Error("无法连接 Crossref，请检查网络设置。");});
  if(response.status===404)return;
  if(response.status===429)throw Error("Crossref 请求过于频繁，请稍后重试。");
  if(!response.ok)throw Error("Crossref 暂时无法使用（HTTP "+response.status+"）。");
  const result=JSON.parse(await readLimitedText(response)) as unknown;
  if(!record(result).message)throw Error("Crossref 返回的题录格式异常。");
  return record(result).message;
}

export async function catalogDois(values:string[],fetchImpl:typeof fetch):Promise<LiteratureDoiVerifyResponse> {
  const requested=Array.from(new Set(values.map(normalizeDoi).filter(Boolean))).slice(0,100);
  const verifiedAt=new Date().toISOString(),found:UnifiedLiteratureRecord[]=[],notFound:string[]=[],lookupFailed:string[]=[];
  for (const [i,doi] of requested.entries()){
    if(!doiPattern.test(doi)){lookupFailed.push(doi);continue;}
    try{
      const data=await query(new URL("https://api.crossref.org/works/"+encodeURIComponent(doi)),fetchImpl);
      const match=item(data,verifiedAt);
      if(!data)notFound.push(doi);
      else if(match&&normalizeDoi(match.doi)===doi)found.push(match);
      else lookupFailed.push(doi);
    }catch{
      // Don't turn service failures into fabricated negative DOI verifications.
      lookupFailed.push(...requested.slice(i));break;
    }
  }
  return {requested,verifiedAt,found,notFound,lookupFailed};
}
