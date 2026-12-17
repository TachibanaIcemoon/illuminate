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

export async function catalogSearch(input:LiteratureSearchRequest,fetchImpl:typeof fetch):Promise<LiteratureSearchResponse>{
  const text=input.query.trim().slice(0,500);
  const searchedAt=new Date().toISOString();
  const requested=input.platform?[input.platform]:input.sources?.length?input.sources:["crossref"];
  const mode=input.mode??(extractDoiQuery(text)?"doi":"keyword");
  if(!text)throw Error("请填写题名、关键词或 DOI。");
  if(mode==="cnki" || !requested.some(source=>["crossref","all","no-key"].includes(source.toLowerCase())))
    throw Error("当前检索源需要 PaperSearch。可先选择 Crossref，或在引擎配置中安装扩展。");
  const warnings=["本次使用内置 Crossref 题录检索。全文可通过学校会话获取。"];
  let records:UnifiedLiteratureRecord[]=[];
  if(mode==="doi" || extractDoiQuery(text)){
    const result=await catalogDois([text],fetchImpl);
    if(result.lookupFailed.length)throw Error("本次 DOI 核验未完成，请核对 DOI 或稍后重试。");
    if(result.notFound.length)warnings.push("Crossref 没有返回此 DOI。其他登记机构的收录情况尚未核对。");
    records=result.found;
  }else{
    const url=new URL("https://api.crossref.org/works");
    url.searchParams.set(mode==="title"?"query.title":mode==="author"?"query.author":"query.bibliographic",text);
    if(input.author?.trim())url.searchParams.set("query.author",input.author.trim());
    if(input.journal?.trim())url.searchParams.set("query.container-title",input.journal.trim());
    const years=input.year?.match(/^(\d{4})(?:-(\d{4})?)?$/);
    const min=input.yearFrom??years?.[1],max=input.yearTo??years?.[2]??(input.year?.length===4?years?.[1]:undefined);
    const filters:string[]=[];
    if(min&&/^\d{4}$/.test(String(min)))filters.push("from-pub-date:"+min);
    if(max&&/^\d{4}$/.test(String(max)))filters.push("until-pub-date:"+max);
    if(filters.length)url.searchParams.set("filter",filters.join(","));
    if(input.sortBy==="date" || input.sortBy==="citations"){
      url.searchParams.set("sort",input.sortBy==="date"?"published":"is-referenced-by-count");
      url.searchParams.set("order",input.sortOrder==="asc"?"asc":"desc");
    }
    url.searchParams.set("rows",String(Math.max(1,Math.min(40,Math.trunc(input.maxResults||20)))));
    url.searchParams.set("select","DOI,title,author,abstract,issued,container-title,is-referenced-by-count");
    const results=record(await query(url,fetchImpl)).items;
    if(!Array.isArray(results))throw Error("Crossref 未返回有效列表，请稍后重试。");
    records=results.flatMap(raw=>{const paper=item(raw,searchedAt);return paper?[paper]:[];});
  }
  const unique=deduplicateSearchRecords(records);
  return {query:text,effectiveQuery:text,mode,sourcesRequested:requested,sourcesUsed:["crossref"],
    sourceCounts:{crossref:records.length},failedSources:[],errors:{},warnings,rawTotal:records.length,
    deduplicatedTotal:unique.length,records:unique,diagnosticSummary:"内置 Crossref 题录服务",searchedAt};
}
