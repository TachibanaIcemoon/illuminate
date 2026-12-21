import type {Paper} from "../../shared/models";
import type {IlluminateAPI} from "../../shared/ipc";
import {waitForOperation} from "../ai/operation";
import {splitPages} from "../desk/evidence";
import {quotedText} from "./passages";
import {ReadingError} from "./readingModel";
import {queryTerms,scoreText} from "./terms";

type PdfAPI=Pick<IlluminateAPI["pdf"],"read">;
export type PaperRef=Pick<Paper,"id"|"title"|"doi"|"pageCount"|"year"|"attachmentRole"|"parentPaperId">;
export type ReadState="waiting"|"reading"|"ready"|"blank"|"error"|"partial"|"cancelled"|"noMatch";
export interface Coverage {
  ref:PaperRef;
  state:ReadState;
  pages:number[];
  read:number;
  passages:number;
  truncated:boolean;
  verified:number;
  rejected:number;
  reason?:string;
  fingerprint?:string;
}
export interface PageText {page:number; text:string}
export interface DocumentText {pages:PageText[];truncated:boolean;pageCount:number;fingerprint:string}
export interface Extract {
  id:string;
  ref:PaperRef;
  page:number;
  text:string;
  score:number;
}
export interface Proof {
  ref:PaperRef;page:number;quote:string;
}

export function reference(paper:Paper):PaperRef {
  const {id,title,year,doi,pageCount,attachmentRole,parentPaperId}=paper;
  return {id,title,year,doi,pageCount,attachmentRole,parentPaperId};
}
export function newCoverage(paper:Paper):Coverage {
  return {ref:reference(paper),state:"waiting",pages:[],read:0,passages:0,truncated:false,verified:0,rejected:0};
}
export function coverageReason(e:unknown){
  if(e instanceof ReadingError)return e.message;
  if(e instanceof Error && e.name==="PasswordException")return "PDF 有密码保护。";
  return "未能读取 PDF，请检查原文是否可用。";
}
export function samePaper(ref:PaperRef,p:Paper|undefined) {
  return !!p&&ref.id===p.id&&ref.pageCount===p.pageCount&&
    (ref.doi??"").toLowerCase()===(p.doi??"").toLowerCase()&&
    ref.parentPaperId===p.parentPaperId&&ref.attachmentRole===p.attachmentRole;
}

export async function pdfFingerprint(bytes:Uint8Array){
  const digest=await crypto.subtle.digest("SHA-256",bytes.slice());
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}

/** Bounded cache in this window only. Never trust filenames or titles as a content identity. */
export class ReadingIndex {
  private cache=new Map<string,DocumentText>();
  private size=0;
  clear(){this.cache.clear();this.size=0;}

  async load(paper:Paper,api:PdfAPI,signal:AbortSignal):Promise<DocumentText>{
    signal.throwIfAborted();
    const raw=await waitForOperation(api.read(paper.id),signal);
    signal.throwIfAborted();
    const bytes=raw instanceof Uint8Array?raw:new Uint8Array(raw);
    const fingerprint=await pdfFingerprint(bytes);
    const key=paper.id+"/"+fingerprint;
    signal.throwIfAborted();
    const entry=this.cache.get(key);
    if(entry){this.cache.delete(key);this.cache.set(key,entry);return entry;}
    const {extractPdfBytes,PdfTextUnavailableError}=await import("../ai/paperAI");
    let source:Awaited<ReturnType<typeof extractPdfBytes>>;
    try{
      source=await extractPdfBytes(bytes,1_200_000,signal,undefined,Number.MAX_SAFE_INTEGER);
    } catch(e) {
      if(e instanceof PdfTextUnavailableError)throw new ReadingError("没有可读取的文字层。请先进行 OCR。");
      throw e;
    }
    signal.throwIfAborted();
    const pages=splitPages(source.text,paper).flatMap(p=>p.page && p.page>0 && p.page<=source.pageCount ?
      [{page:p.page,text:quotedText(p.text)}]:[]);
    if(!pages.length)throw new ReadingError("没有可读取的文字层。请先进行 OCR。");
    const result={pages,truncated:source.truncated,pageCount:source.pageCount,fingerprint};
    if(!this.cache.has(key)) {
      this.cache.set(key,result);this.size+=pages.reduce((s,p)=>s+p.text.length,0);
      while(this.size>7_000_000&&this.cache.size>1){
        const oldest=this.cache.entries().next().value!;
        this.cache.delete(oldest[0]);
        this.size-=oldest[1].pages.reduce((s,p)=>s+p.text.length,0);
      }
    }
    return result;
  }
}

export function textWindows(text:string,width=1050,overlap=175){
  const values:string[]=[];
  const size=Math.max(120,width);
  for(let start=0;start<text.length;){
    let end=Math.min(start+size,text.length);
    if(end<text.length){
      const part=text.slice(start,end);
      const cut=Math.max(part.lastIndexOf(". "),part.lastIndexOf("。"),part.lastIndexOf("; "));
      if(cut>=size*.6)end=start+cut+1;
      if(/[\ud800-\udbff]/.test(text[end-1]))end--;
    }
    const value=text.slice(start,end).trim();
    if(value)values.push(value);
    if(end===text.length)break;
    start=end-Math.min(Math.max(0,overlap),Math.floor(size*.33));
    if(/[\udc00-\udfff]/.test(text[start]))start++;
  }
  return values;
}

export type SourceMode="local"|"answer"|"review"|"reaction"|"compute"|"custom";

const emphasis={
  local:"",
  answer:"results conclusion discussion 结果 结论",
  review:"abstract introduction results discussion limitations conclusion 摘要 方法 结论 局限",
  reaction:"yield conversion selectivity reaction mixture solvent temperature catalyst °C mol mmol procedure experimental 产率 选择性 转化率 反应物 溶剂 催化剂",
  compute:"computational method functional basis cutoff temperature simulation theory plane-wave mesh eV fs K 计算 基组 泛函 截断能",
  custom:""
};

/** Select by real text within each document. Document diversity is enforced separately. */
export function passageCandidates(ref:PaperRef,doc:DocumentText,ordinal:number,query:string,mode:SourceMode,limit:number) {
  const terms=queryTerms(query),extra=queryTerms(emphasis[mode]);
  const rows:Extract[]=[];
  for(const page of doc.pages){
    const parts=textWindows(page.text,mode==="local"?365:1050,mode==="local"?48:175);
    for(const [index,text] of parts.entries()){
      const direct=scoreText(text,terms).score;
      if(!direct&&mode==="local"&&query.trim())continue;
      const score=direct*3+scoreText(text,extra).score+(mode!=="local"&&page.page===1&&index===0?2:0);
      rows.push({id:"D"+(ordinal+1)+"P"+page.page+"S"+(index+1),ref,page:page.page,text,score});
    }
  }
  rows.sort((a,b)=>b.score-a.score||a.page-b.page);
  const chosen:Extract[]=[];
  const seen=new Set<number>();
  for(const row of rows)if(!seen.has(row.page)&&chosen.length<limit){
    chosen.push(row);seen.add(row.page);
  }
  for(const row of rows){
    if(chosen.length>=limit)break;
    if(!chosen.includes(row))chosen.push(row);
  }
  return chosen.sort((a,b)=>b.score-a.score||a.page-b.page);
}

export function sampled(coverage:Coverage,doc:DocumentText,passages:Extract[]):Coverage{
  return {...coverage,ref:{...coverage.ref,pageCount:doc.pageCount},read:doc.pages.length,
    pages:[...new Set(passages.map(p=>p.page))].sort((a,b)=>a-b),
    passages:passages.length,truncated:doc.truncated,fingerprint:doc.fingerprint};
}

/** Re-read before sharing. If a byte change is only a highlight, re-check all supporting quotes. */
export async function confirmSources(
  current:readonly Paper[],scope:readonly Coverage[],proofs:readonly Proof[],index:ReadingIndex,api:PdfAPI,signal:AbortSignal
) {
  const byID=new Map(current.map(p=>[p.id,p]));
  for(const id of new Set(proofs.map(p=>p.ref.id))) {
    signal.throwIfAborted();
    const snap=scope.find(c=>c.ref.id===id),paper=byID.get(id);
    if(!paper||!snap||!samePaper(snap.ref,paper))throw new ReadingError("来源论文已更改或移除。请重新选择文献。");
    const doc=await index.load(paper,api,signal);
    if(doc.truncated && snap.fingerprint!==doc.fingerprint)throw new ReadingError("长文档已变更，请重新提取。");
    const pages=new Map(doc.pages.map(p=>[p.page,p.text]));
    for(const proof of proofs.filter(p=>p.ref.id===id)){
      if(!samePaper(proof.ref,paper)||!proof.quote.trim()||!pages.get(proof.page)?.includes(proof.quote))
        throw new ReadingError("部分原句与当前 PDF 不一致，已停止导出。请回到原文核对。");
    }
  }
}
