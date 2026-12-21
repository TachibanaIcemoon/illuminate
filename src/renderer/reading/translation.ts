import type {PDFDocumentProxy} from "pdfjs-dist";
import {waitForOperation} from "../ai/operation";
import {measurementKeys} from "./measurements";
import {quotedText} from "./passages";
import {modelText, parseReply, ReadingError, type ReadingJob} from "./readingModel";

interface TextItem {str:string; height?:number; transform?:number[]; hasEOL?:boolean}
const textItem=(v:unknown):v is TextItem=>!!v&&typeof v==="object"&&"str" in v&&typeof v.str==="string";
export type Language="zh"|"en";
export type SelectionAction="translate"|"explain"|"question";
export type TranslationPair={id:number;original:string;translation:string;numericMismatch:boolean};

function splitLong(text:string, maximum=760){
  const pieces:string[]=[];
  while(text.length>maximum){
    const fragment=text.slice(0,maximum);
    let stop=Math.max(fragment.lastIndexOf(". "),fragment.lastIndexOf("。"),fragment.lastIndexOf("; "))+1;
    if(stop<.35*maximum)stop=fragment.lastIndexOf(" ");
    if(stop<.35*maximum)stop=maximum;
    if(/[\ud800-\udbff]/.test(text[stop-1]))stop--;
    pieces.push(text.slice(0,stop).trim());text=text.slice(stop).trim();
  }
  if(text)pieces.push(text);
  return pieces;
}

/** Keep the original item order so that a click can resolve to the exact PDF text layer. */
export function pageParagraphs(items:readonly unknown[]) {
  const lines:{text:string;x:number;y:number;height:number}[]=[];
  let line:typeof lines[number]|undefined;
  for(const item of items) {
    if(!textItem(item))continue;
    const raw=quotedText(item.str);
    const x=item.transform?.[4]??0,y=item.transform?.[5]??0;
    const height=Math.max(1,item.height||12);
    if(raw){
      if(!line||Math.abs(y-line.y)>Math.max(height,line.height)*.62){
        line={text:raw,x,y,height};lines.push(line);
      }else line.text+=" "+raw;
    }
    if(item.hasEOL)line=undefined;
  }
  const parts:string[]=[];
  let chunk="",prev:typeof lines[number]|undefined;
  for(const row of lines) {
    if(prev && (prev.y-row.y>Math.max(row.height,prev.height)*1.73 ||
      row.y-prev.y>prev.height || Math.abs(prev.height-row.height)>2.5 ||
      Math.abs(row.x-prev.x)>64 || chunk.length>520 ||
      (chunk.length>240 && /[.!?。？！]$/.test(chunk)))){
      parts.push(...splitLong(chunk));chunk="";
    }
    chunk=chunk?chunk+" "+row.text:row.text;
    prev=row;
  }
  parts.push(...splitLong(chunk));
  return parts.filter(Boolean);
}

export async function readParagraphs(pdf:PDFDocumentProxy,n:number,signal:AbortSignal) {
  signal.throwIfAborted();
  if(!Number.isInteger(n)||n<1||n>pdf.numPages)throw new ReadingError("PDF 页码已失效，请核对原文。");
  const page=await waitForOperation(pdf.getPage(n),signal);
  const content=await waitForOperation(page.getTextContent(),signal);
  signal.throwIfAborted();
  return pageParagraphs(content.items);
}

export function targetLanguage(text:string):Language{
  const cjk=(text.match(/[\u3400-\u9fff]/gu)??[]).length;
  const latin=(text.match(/[a-z]/gi)??[]).length;
  return cjk*3>latin?"en":"zh";
}

export const numbersDiffer=(source:string,target:string)=>
  JSON.stringify(measurementKeys(source).sort())!==JSON.stringify(measurementKeys(target).sort());

type Slice={id:number;text:string};
export function translationBatches(paragraphs:readonly string[]){
  const groups:Slice[][]=[];
  let size=0;
  paragraphs.forEach((text,i)=>{
    if(!text.trim())return;
    if(!groups.length || size+text.length>3200 || groups.at(-1)!.length>=20) {
      groups.push([]);size=0;
    }
    groups.at(-1)!.push({id:i+1,text});size+=text.length;
  });
  return groups;
}

export function validateTranslation(batch:Slice[],data:unknown):TranslationPair[]{
  const raw=data&&typeof data==="object"&&"translations" in data?data.translations:null;
  const error="译文段落缺失、重复或编号不符，未套用这批译文。";
  if(!Array.isArray(raw)||raw.length!==batch.length)throw new ReadingError(error);
  const mapped=new Map<number,string>();
  for(const item of raw){
    if(!Number.isInteger(item?.id)||mapped.has(item.id)||typeof item.text!=="string"||
        !item.text.trim()||item.text.length>6500)throw new ReadingError(error);
    mapped.set(item.id,item.text.trim());
  }
  return batch.map(({id,text})=>{
    const translation=mapped.get(id);
    if(!translation)throw new ReadingError(error);
    return {id,original:text,translation,numericMismatch:numbersDiffer(text,translation)};
  });
}

const translateSystem = "你是科研论文逐段翻译助手。逐项翻译为 target 的语言，保留段落编号和所有数值、负号、单位、化学式、专有名词和上下标。已使用目标语言的内容照录。禁止改写结论、增删段落或补充知识。仅返回 JSON 对象 {\"translations\":[{\"id\":1,\"text\":\"译文\"}]}。";
export const langName=(lang:Language)=>lang==="zh"?"简体中文":"English";
export async function translatePage(input:readonly string[],language:Language,job:ReadingJob,
  onProgress:(done:number,total:number)=>void,previous:readonly TranslationPair[]=[],onPartial?:(pairs:TranslationPair[])=>void) {
  const batches=translationBatches(input);
  if(!batches.length)throw new ReadingError("这一页没有可选文字，请先进行 OCR。");
  const finished:TranslationPair[]=[];
  for(const [i,batch] of batches.entries()){
    job.signal.throwIfAborted();
    const cached=batch.map(row=>previous.find(old=>old.id===row.id&&old.original===row.text));
    if(cached.every((p):p is TranslationPair=>!!p))finished.push(...cached);
    else {
      onProgress(i+1,batches.length);
      const response=await job.ask(translateSystem,{target:langName(language),segments:batch},6000);
      job.signal.throwIfAborted();
      finished.push(...validateTranslation(batch,parseReply(response)));
      onPartial?.([...finished]);
    }
  }
  return finished;
}

export function rangeOfPages(first:number,last:number,total:number){
  if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>total)
    throw new ReadingError("请选择有效的起止页，结束页不能早于起始页。");
  return Array.from({length:last-first+1},(_,i)=>first+i);
}

export async function askSelection(action:SelectionAction,text:string,question:string,job:ReadingJob) {
  const selected=quotedText(text);
  if(!selected)throw new ReadingError("请先选中文字。");
  if(selected.length>9000)throw new ReadingError("选段过长，请缩短选区或使用双语分段阅读。");
  if(action==="question"&&!question.trim())throw new ReadingError("请输入关于这段原文的问题。");
  const prompts={
    translate:"你是科研选段翻译助手。仅输出"+langName(targetLanguage(selected))+"译文。保留所有数字、符号、单位、专有名词和公式，不补充结论。",
    explain:"你是科研选段解释助手。用中文简短解释术语、上下文和作者的意思。明确区分原句与补充解释，不能补写原文未报告的数据。",
    question:"你是科研选段问答助手。只根据选中的原句回答问题，证据不足时明确指出。不要声称读过全文，不要输出未提供的引文与页码。"
  };
  const answer=await job.ask(prompts[action],{selection:selected,...(action==="question"?{question:question.trim()}:{})},3400,false);
  job.signal.throwIfAborted();
  return {text:answer,numericMismatch:action==="translate"&&numbersDiffer(modelText(selected),answer)};
}
