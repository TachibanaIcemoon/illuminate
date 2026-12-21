import type {Paper} from "../../shared/models";
import {modelText,parseReply,ReadingError,type ReadingJob} from "./readingModel";
import {queryTerms,scoreText} from "./terms";
import {normalizeTerm,parseTags} from "./catalog";
import {isObject} from "./proofs";
import {quotedText} from "./passages";

export interface SmartHit {
  paper:Paper;
  score:number;
  matches:string[];
}

export function smartPapers(papers:readonly Paper[],text:string,extensions:readonly string[]=[]) {
  const terms=queryTerms(text);
  const extras=extensions.map(normalizeTerm).filter(w=>w.length>1&&!terms.words.includes(w));
  terms.expanded=[...new Set([...terms.expanded,...extras])];
  const hits:SmartHit[]=[];
  for(const paper of papers){
    const sources:[string,number][]=[
      [paper.title,7],[(paper.tags??[]).join(" "),5],
      [(paper.analysis?.concepts??[]).map(c=>c.name).join(" "),4],
      [[paper.doi,paper.journal,paper.year,paper.authors?.join(" ")].filter(Boolean).join(" "),3],
      [paper.analysis?.summary??"",2],
      [paper.notes,1],
    ];
    let score=0;
    const matches=new Set<string>();
    for(const [source,weight] of sources){
      if(!source)continue;
      const part=scoreText(source,terms);
      score+=part.score*weight;
      if(part.exact)matches.add(terms.query);
      for(const t of [...part.related,...part.used])matches.add(t);
    }
    if(score>0)hits.push({paper,score,matches:[...matches].slice(0,4)});
  }
  return hits.sort((a,b)=>b.score-a.score||b.paper.addedAt-a.paper.addedAt);
}

export async function expandSearch(text:string,job:ReadingJob) {
  if(!text.trim()||text.trim().length>500)throw new ReadingError("请用 1 至 500 字描述要查找的概念。");
  const reply=await job.ask(
    '你是文献检索术语助手。针对用户的主题给出不超过 10 个明确、具体的中英文检索词、同义名或领域缩写。不要提供论文、网址或 DOI，不提供宽泛词。只返回 JSON {"terms":["关键词"]}。',
    {query:text.trim()},800);
  job.signal.throwIfAborted();
  const data=parseReply(reply);
  if(!isObject(data)||!Array.isArray(data.terms))throw new ReadingError("未获得可用的术语建议。");
  const result:string[]=[];
  const used=new Set([normalizeTerm(text)]);
  for (const value of data.terms.slice(0,30)){
    if(typeof value!=="string")continue;
    const term=quotedText(value);
    const key=normalizeTerm(term);
    if(key.length<2||key.length>65||used.has(key)||/[<>@{}]|https?:|doi:|10\.\d{4,9}\//i.test(term))continue;
    if(modelText(term)!==term)continue;
    result.push(term);used.add(key);
    if(result.length===10)break;
  }
  if(!result.length)throw new ReadingError("未获得不同的术语，保留本地检索。");
  return result;
}

export interface Suggestion {
  id:string;
  title:string;
  tags:string[];
  relevance?:"直接相关"|"可能相关"|"待核对";
  reason:string;
  basis:string;
}
export const groupSize=12;

export function proposalInput(papers:readonly Paper[],withSummary:boolean) {
  return papers.map((p,i)=>({
    id:"P"+(i+1),title:modelText(p.title.slice(0,480)),
    concepts:(p.analysis?.concepts??[]).slice(0,18).map(c=>modelText(c.name.slice(0,70))),
    ...(withSummary&&p.analysis?.summary?{summary:modelText(p.analysis.summary.slice(0,900))}:{}),
  }));
}

/** A suggestion has to name one of the chosen titles and point to text the model actually saw. */
export function checkedSuggestions(data:unknown,papers:readonly Paper[],withSummary:boolean,ranked:boolean){
  if(!isObject(data)||!Array.isArray(data.items))throw new ReadingError("没有可核验的分类建议。");
  const input=proposalInput(papers,withSummary);
  const result:Suggestion[]=[];
  const seen=new Set<string>();
  for(const entry of data.items.slice(0,80)){
    if(!isObject(entry)||typeof entry.id!=="string"||seen.has(entry.id))continue;
    const i=input.findIndex(p=>p.id===entry.id);
    if(i<0||!Array.isArray(entry.tags)||typeof entry.basis!=="string")continue;
    const row=input[i],paper=papers[i],basis=quotedText(entry.basis);
    if(basis.length<2||basis.length>170||
      ![row.title,row.summary??"",...row.concepts].some(t=>quotedText(t).includes(basis))) continue;
    const tags=parseTags(entry.tags.filter((t):t is string=>typeof t==="string" && t.length<=36 &&
      !/[,，;；<>{}\x00-\x1f@]|https?:/i.test(t) && modelText(t)===t).slice(0,4));
    if(!tags.length)continue;
    const reason=typeof entry.reason==="string"?quotedText(entry.reason).slice(0,160):"";
    result.push({id:paper.id,title:paper.title,tags,basis,reason:modelText(reason),
      relevance:!ranked?undefined:entry.relevance==="直接相关"||entry.relevance==="可能相关"?entry.relevance:"待核对"});
    seen.add(entry.id);
  }
  return result;
}
export async function classifySelection(papers:readonly Paper[],topic:string,withSummary:boolean,job:ReadingJob,
  publish:(items:Suggestion[])=>void) {
  const results:Suggestion[]=[];
  const ranked=!!topic.trim();
  for(let i=0;i<papers.length;i+=groupSize){
    job.signal.throwIfAborted();
    const subset=papers.slice(i,i+groupSize);
    job.progress("分析题录 "+(i+1)+"–"+(i+subset.length)+" / "+papers.length);
    const answer=await job.ask(
      '你是科研文献分类助手。仅根据所给题名、概念和可用摘要，为每篇文献提议 1 至 4 个简短的科研主题标签，优先用准确中文名称。basis 必须是对应文献题名、单个概念或摘要内的连续原文，不得编造。若有主题，判断与主题的语义相关性，用直接相关、可能相关、待核对，给出简短理由，证据不足选待核对。不判断论文质量。只输出 JSON {"items":[{"id":"P1","tags":["标签"],"basis":"原句或术语","relevance":"待核对","reason":"归类依据"}]}。',
      {topic:topic.trim().slice(0,400),papers:proposalInput(subset,withSummary)},3400);
    job.signal.throwIfAborted();
    const valid=checkedSuggestions(parseReply(answer),subset,withSummary,ranked);
    results.push(...valid);
    publish([...results]);
  }
  if(!results.length)throw new ReadingError("返回的建议无法对应原题名、概念或摘要。请检查后重试。");
  return results;
}
