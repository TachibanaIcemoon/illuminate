import type { PublicEvidence, ResearchChannel } from "../../shared/deep-research";
import { safeSearchTerm } from "../../shared/deep-research";
import { sensitive } from "../desk/contextPolicy";
import { shareText } from "../research/shareText";

export const deepNamespace="deep-research";
export const depths={1:"快速",2:"标准",3:"深入"} as const;
export type Depth=keyof typeof depths;
export type Scope="mixed"|ResearchChannel;
export const scopes={mixed:"论文与网页",papers:"仅学术论文",web:"仅公开网页"} as const;
export type Phase="plan"|"search"|"review"|"local"|"synthesize"|"verify"|"done";
export const phases:Record<Phase,string>={plan:"拆解问题",search:"查阅来源",review:"核对证据",local:"阅读项目论文",synthesize:"综合报告",verify:"逐段复核",done:"已完成"};
export interface Lead { question:string;query:string;channel:ResearchChannel;found?:number;warning?:string }
export interface Evidence extends Omit<PublicEvidence,"kind"|"url"> {
  kind:PublicEvidence["kind"]|"local";
  url?:string;
  paperID?:string;
  id:number;
  round:number;
}
export interface Finding {source:number;claim:string;quote:string;stance:"support"|"limit"|"conflict"}
export interface Pass {leads:Lead[];gaps?:string[];rejected?:number;reviewed?:boolean}
export interface Paragraph {title:string;text:string;refs:number[]}
export interface Report {sections:Paragraph[];questions:string[]}
export interface ProjectResearch {
  id:string;projectID:string;title:string;topic:string;depth:Depth;scope:Scope;paperIDs:string[];
  createdAt:number;updatedAt:number;startedBy?:string;
  phase:Phase;status:"running"|"paused"|"failed"|"complete";
  passes:Pass[];sources:Evidence[];findings:Finding[];notes:string[];
  draftReport?:Report;report?:Report;error?:string;
}
export function startRecord(projectID:string,topic:string,depth:Depth,scope:Scope,paperIDs:string[]=[]):ProjectResearch {
  topic=topic.trim();
  if(!projectID||topic.length<2||topic.length>1200)throw Error("请用 2 到 1200 个字符描述调研问题。");
  if(sensitive(topic)||/不联网|仅限本地|禁止联网|仅本地|不要联网|不要调用模型|不调用模型|只用本地|offline only|不要保存|不记录|离线处理|禁止上网|只在本地/i.test(topic))
    throw Error("深度调研需要联网并使用模型。请移除私人信息，或使用本地阅读工具。");
  if(!Object.hasOwn(depths,depth)||!Object.hasOwn(scopes,scope)||paperIDs.length>4)throw Error("请检查调研范围。");
  const now=Date.now();
  return {projectID,id:crypto.randomUUID(),title:topic.replace(/\s+/g," ").slice(0,70),topic,depth,scope,paperIDs:[...new Set(paperIDs)],
    createdAt:now,updatedAt:now,status:"running",phase:"plan",passes:[],sources:[],findings:[],notes:[]};
}

type Row=Record<string,unknown>;
const object=(raw:unknown):Row=>raw&&typeof raw==="object"&&!Array.isArray(raw)?raw as Row:{};
const list=(raw:unknown)=>Array.isArray(raw)?raw:[];
const normalized=(text:string)=>text.normalize("NFKC").replace(/\s+/g," ").trim();
const signature=(text:string)=>normalized(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
// Never render model-supplied links or references as citations.
function prose(raw:unknown,max=360){
  if(typeof raw!=="string"||sensitive(raw)||/https?:\/\/|\b10\.\d{4,9}\/|\[\s*\d+[\d,，\s-]*\]/i.test(raw))return "";
  return normalized(raw).slice(0,max);
}
export function descriptions(raw:unknown){return list(raw).map(x=>prose(x)).filter(Boolean).slice(0,5);}
export function leadsFrom(value:unknown,r:ProjectResearch):Lead[]{
  const seen=new Set(r.passes.flatMap(p=>p.leads.map(t=>signature(t.query))));
  const leads:Lead[]=[];
  for(const item of list(value)){
    const {query,question,channel}=object(item);
    if(!safeSearchTerm(query)||sensitive(query)||!prose(question))continue;
    const key=signature(query);
    if(!key||seen.has(key))continue;
    seen.add(key);
    leads.push({query:normalized(query),question:prose(question,160),channel:r.scope!=="mixed"?r.scope:
      channel==="web"?"web":channel==="papers"?"papers":leads.length?"web":"papers"});
    if(leads.length===2)break;
  }
  return leads;
}
export function uniqueEvidence(prior:Evidence[],added:(PublicEvidence|Omit<Evidence,"id"|"round">)[],round:number):Evidence[]{
  const rows=[...prior];
  for(const item of added){
    if(!item.title?.trim()||!item.text&&item.kind!=="title")continue;
    const doi=item.doi?.toLowerCase();
    const key=signature(item.title);
    if(item.kind!=="local"&&rows.some(p=>(doi&&p.doi?.toLowerCase()===doi)||p.url===item.url||signature(p.title)===key))continue;
    rows.push({...item,text:normalized(item.text).slice(0,1600),id:rows.length+1,round});
  }
  return rows;
}
export function findingsFrom(raw:unknown,sources:Evidence[]){
  const findings:Finding[]=[];
  for(const entry of list(raw)){
    const row=object(entry);
    const s=sources.find(s=>s.id===row.source);
    const quote=typeof row.quote==="string"?normalized(row.quote):"";
    const claim=prose(row.claim);
    if(!s||s.kind==="title"||!claim||quote.length<8||quote.length>360||!normalized(s.text).includes(quote))continue;
    if(findings.some(f=>f.source===s.id&&f.quote===quote))continue;
    findings.push({claim,quote,source:s.id,stance:row.stance==="conflict"||row.stance==="limit"?row.stance:"support"});
    if(findings.length>=12)break;
  }
  return {findings,rejected:Math.max(0,list(raw).length-findings.length)};
}
export function reportFrom(raw:unknown,findings:Finding[]):Report {
  const data=object(raw);
  const sections:Paragraph[]=[];
  for(const entry of list(data.sections)){
    const row=object(entry);
    const title=prose(row.title,62),text=prose(row.text,1300);
    const refs=[...new Set<number>(list(row.refs))];
    if(!title||!text||!refs.length||!refs.every(id=>findings.some(f=>f.source===id)))continue;
    sections.push({title,text,refs});
    if(sections.length===9)break;
  }
  return {sections,questions:descriptions(data.questions)};
}
export function sourceLabel(s:Evidence) {
  return s.kind==="pdf"||s.kind==="local"?(s.kind==="local"?"项目论文":"PDF")+(s.page?" · 第 "+s.page+" 页":""):
    s.kind==="page"?"网页片段":s.kind==="abstract"?"摘要":"仅题名";
}
export function reportText(r:ProjectResearch){
  const clean=(s:string)=>shareText(s).replace(/([\\<>\[\]*_])/g,"\\$1");
  const out=["# "+clean(r.topic),r.passes.length+" 轮检索 · "+r.sources.length+" 条来源 · "+r.findings.length+" 条引文核对", ""];
  for(const p of r.report?.sections??[])out.push("## "+clean(p.title),"",clean(p.text)+" "+p.refs.map(id=>"["+id+"]").join(" "),"");
  if(r.report?.questions.length)out.push("## 待核实","",...r.report.questions.map(q=>"- "+clean(q)),"");
  out.push("## 证据与来源","");
  for(const s of r.sources){
    out.push("["+s.id+"] "+clean(s.title)+" · "+sourceLabel(s)+" · "+clean(s.origin));
    if(s.url)out.push("<"+s.url+">");
    if(s.excerptUrl&&s.excerptUrl!==s.url)out.push("片段来源 <"+s.excerptUrl+">");
    for(const f of r.findings.filter(f=>f.source===s.id))out.push("> "+clean(f.quote));
    out.push("");
  }
  out.push("## 调研过程","");
  r.passes.forEach((pass,i)=>out.push("### 第 "+(i+1)+" 轮",...pass.leads.map(l=>"- "+clean(l.query)+" · "+(l.found??0)+" 条新增来源"),
    ...(pass.gaps??[]).map(g=>"- 待查 "+clean(g)),""));
  out.push(...r.notes.map(n=>"- "+clean(n)),"","引文核对仅检查原句和编号是否存在。请结合原文判断结论。");
  return out.join("\n");
}
