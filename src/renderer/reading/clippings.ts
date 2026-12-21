import type {Paper} from "../../shared/models";
import {anonymizeText} from "../../shared/anonymize";
import {deleteDocument,listDocuments,readProjectDocument,saveDocument} from "../workbench/persistence";
import {shareText} from "../research/shareText";
import {normalizeTerm} from "./catalog";
import {quotedText} from "./passages";
import {ReadingError} from "./readingModel";
import {reference,type Proof} from "./sources";
import {proofKey} from "./proofs";

const namespace="reading-clippings";
export interface Clipping extends Proof {
  id:string;
  version:1;
  projectID:string;
  updatedAt:number;
  note:string;
}

/** Save only the selected passage, never the entire paper, model reply or surrounding conversation. */
export async function makeClipping(projectID:string,paper:Paper,page:number,raw:string) {
  const quote=quotedText(raw);
  if(!projectID||!quote||!Number.isSafeInteger(page)||page<1||page>paper.pageCount)
    throw new ReadingError("这段文字没有有效的论文或页码。");
  if(quote.length>1600)throw new ReadingError("请选取不超过 1,600 字的原文。");
  const proof={ref:reference(paper),quote,page};
  const key=new TextEncoder().encode(JSON.stringify([projectID,proofKey(proof)]));
  const digest=await crypto.subtle.digest("SHA-256",key);
  const id=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  return {...proof,id,projectID,version:1 as const,updatedAt:Date.now(),note:""};
}

export async function clipPassage(projectID:string,paper:Paper,page:number,raw:string) {
  const clip=await makeClipping(projectID,paper,page,raw);
  const prior=await readProjectDocument<Clipping>(namespace,projectID,clip.id);
  if(prior)return {clip:prior,added:false};
  await saveDocument(namespace,projectID,clip);
  return {clip,added:true};
}

export async function listClippings(projectID:string) {
  const records=await listDocuments<Clipping>(namespace,projectID);
  return records.filter(c=>c?.version===1&&c.projectID===projectID&&typeof c.id==="string"&&
    typeof c.quote==="string"&&typeof c.note==="string"&&typeof c.ref?.title==="string"&&
    typeof c.ref.id==="string"&&Number.isSafeInteger(c.page)&&c.page>0&&c.page<=c.ref.pageCount);
}

export async function updateClipping(projectID:string,clip:Clipping,note:string|null){
  if(clip.projectID!==projectID||!projectID)throw new ReadingError("项目已切换，请重新打开摘录。");
  const current=await readProjectDocument<Clipping>(namespace,projectID,clip.id);
  if(!current||current.projectID!==projectID||current.updatedAt!==clip.updatedAt||
     proofKey(clip)!==proofKey(current))throw new ReadingError("摘录已发生变化，请重新打开。");
  if(note===null){await deleteDocument(namespace,projectID,clip.id);return;}
  if(note.length>3000)throw new ReadingError("单条批注最多 3,000 字。");
  const updated={...current,note:note.trim(),updatedAt:Date.now()};
  await saveDocument(namespace,projectID,updated);
  return updated;
}

export function findClips(items:readonly Clipping[],query:string){
  const words=normalizeTerm(query).split(" ").filter(Boolean);
  if(!words.length)return [...items];
  return items.filter(item=>{
    const text=normalizeTerm(anonymizeText([item.ref.title,item.ref.doi,item.quote,item.note].join(" ")));
    return words.every(w=>text.includes(w));
  });
}

const literal=(text:string)=>shareText(text).replace(/[<>&]/g,c=>c==="<"?"&lt;":c===">"?"&gt;":"&amp;")
  .replace(/[\\`*_!\[\]|]/g,"\\$&").replace(/\s+/g," ").trim();

export function clipsMarkdown(items:readonly Clipping[],withNotes:boolean){
  return ["# 文献摘录","共 "+items.length+" 条 · 页码按 PDF 计算。",
    ...items.map((c,i)=>[
      "## "+(i+1)+". "+literal(c.ref.title),
      [c.ref.year,c.ref.doi&&"DOI "+literal(c.ref.doi),c.ref.attachmentRole==="supplement"&&"补充材料","第 "+c.page+" 页"].filter(Boolean).join(" · "),
      "> "+literal(c.quote),
      withNotes&&c.note&&"批注　"+literal(c.note),
    ].filter(Boolean).join("\n\n")),
  ].join("\n\n")+"\n";
}
