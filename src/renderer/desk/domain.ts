import { workActions } from "../../core/agents/planner/dependencies";
import { generalDraft, generalForPlan, isMultiTask } from "./planning";
import { estimate } from "../../core/agents/runtime/context";
import { ranked, sensitive, skipMemory } from "./contextPolicy";
export { currentMessages, ranked, sensitive } from "./contextPolicy";
export { estimate } from "../../core/agents/runtime/context";
export { contextDigest } from "./continuity";
import type {IlluminateAPI, TokenUsage} from "../../shared/ipc";
import type {ResearchConversation,ResearchMessage} from "../research/types";

import {persistentGoal,onlyLocal,noModel,log, type Goal,type RunEvent,type Limits,type SearchPass} from "./contract";
import {literatureIntent,searchPhrase} from "./literatureGoal";

export const categories=["目标","文献","实测","失败记录","仪器与限制","偏好","结论","待办","AI 推测"] as const;
export type Category=typeof categories[number];
export interface Memory {
  id:string; text:string; category:Category; pinned:boolean; confirmed:boolean; time:number;
  source?:string; sourceTitle?:string; automatic?:boolean;
  messageID?:string; replaces?:string; supersededBy?:string;
}
export interface Source {title:string; text:string; paper?:string; page?:number; doi?:string; thread?:string; confirmedDoi?:boolean; year?:number;batch?:{id:string;revision:number}}
export const columns=["反应物","催化剂","溶剂","温度","时间","产率"] as const;
export interface EvidenceRow {
  paper:string; title:string; doi?:string; page:number; quote:string;
  values:Partial<Record<typeof columns[number],string>>;
}
export const steps={...workActions,cell:"Python 数值单元",python:"Python 复算",library:"检索文献",project:"检索项目",batches:"核对 HPLC",compare:"提取条件",analyze:"分析证据",design:"拟定草案",review:"复核结论",report:"整理报告"};
export type Action=keyof typeof steps;
export interface PlanStep {
  /** One-based dependencies for isolated work. Legacy plans use sequential history. */
  after?:number[]; role?:string;
  exitCode?:number; ran?:string; changed?:boolean; saved?:string;
  action:Action; text:string; result?:string; sources?:Source[]; rows?:EvidenceRow[];
  suggestions?:string[];
  warning?:string; passes?:SearchPass[]; notes?:string[]; attempts?:number;
  skipped?:boolean; done?:number; partial?:string; processed?:string[];
}
export const statuses={planning:"正在规划",draft:"待确认",queued:"排队中",running:"进行中",paused:"已暂停",failed:"未完成",partial:"待补足",cancelled:"已取消",complete:"已完成"};
export interface Job {
  folderFingerprint?:string;
  conversationEnd?:string;
  flowID?:string;
  id:string; projectID:string; goal:string; created:number; updated:number; state:keyof typeof statuses;
  steps:PlanStep[]; papers:string[]; index:number; usage:TokenUsage; issue?:string; model?:string; provider?:string;
  limits?:Limits;goalCheck?:Goal;events?:RunEvent[];spent?:number;requests?:number;uncertain?:number;batchSelection?:{id:string;revision?:number}[];
  since?:number;elapsedMs?:number;inflight?:number[];
  instructions?:string; sourceThread?:string; price?:Rates;
}
export interface Rates {input:number;output:number}
export interface Notebook {
  flows?: import('./workflows').Recipe[];
  disabled?: Action[];chatDisabled?:string[];blockWrites?:boolean;blockDownloads?:boolean;
  id:"desk"; projectID:string; memories:Memory[]; jobs:Job[]; rates:Record<string,Rates>;
  recall:boolean; automatic:boolean; notified:boolean;
}
export function emptyBook(projectID:string):Notebook {
  return {projectID,id:"desk",memories:[],jobs:[],rates:{},recall:true,automatic:true,notified:true};
}
export function memory(category:Category,text:string,automatic=false,thread?:ResearchConversation):Memory {
  return {id:crypto.randomUUID(),category,text:text.trim().slice(0,1000),time:Date.now(),pinned:false,automatic,
    confirmed:!automatic && category!=="AI 推测",source:thread?.id,sourceTitle:thread?.title};
}
export function extractMemories(question:string,response:ResearchMessage,thread:ResearchConversation):Memory[] {
  const entries:Memory[]=[];
  const add=(category:Category,text?:string,confirmed=true)=>{
    if(!text?.trim()||sensitive(text))return;
    entries.push({...memory(category,text,true,thread),confirmed,messageID:response.id});
  };
  const q=question.trim();
  if(response.jobID || response.contextExcluded || response.study?.localOnly || response.state!=="complete" || thread.mode!=="workspace" || sensitive(q) ||
    /不要记|别记|不保存|不记录|仅本次|不加入记忆|仅本地|不联网|离线/.test(q))return [];
  if(q.length<=600 && !/[?？]$/.test(q) && !/@"|^\//.test(q)){
    const clear=q.replace(/^(?:请|帮我)?(?:记住|记一下|记录一下)[：:，\s]*/,"");
    if(/实验失败|没有反应|未反应|失败原因|验证失败/.test(q)&&!/[?？]$/.test(q))add("失败记录",clear);
    else if(/仪器|只能使用|不能使用|限制为|最高温度|不可超过|受限于|标准曲线为/.test(q))add("仪器与限制",clear);
    else if(/我的偏好|我习惯|我喜欢|以后(?:都|请|优先)|默认用/.test(q))add("偏好",clear);
    else if(/我(?:要|想|准备|计划)(?:探究|研究|探索)|研究目标|本项目目标|项目目标/.test(q))add("目标",clear);
    else if(/下一步计划|需要补测|待办|计划明天/.test(q))add("待办",clear);
    else if(/确认结论|实验证明/.test(q)||clear!==q)add("结论",clear);
  }
  const s=response.study;
  if(s?.rounds?.observed.length){
    const best=s.rounds.observed.find(r=>r.id===s.rounds?.best);
    const measured=best??s.rounds.observed.at(-1)!;
    const values=Object.entries(measured.metrics).map(([k,v])=>
      ({yieldPct:"产率",conversionPct:"转化率",selectivityPct:"选择性"}[k]??k)+" "+v+"%").join("，");
    add("实测",s.goal.slice(0,100)+" · 第 "+s.rounds.round+" 轮，"+s.rounds.observed.length+" 组。"+
      (best?"当前可比组最佳 ":"最近样品 ")+measured.id+" "+values);
  }
  const batch=response.hplcBatchResult;
  if(batch)add("实测","HPLC · "+batch.batchName+"，"+batch.sampleCount+" 个样品，"+batch.quantifiedCount+" 个已定量，"+batch.anomalyCount+" 个异常");
  for(const paper of s?.sources.filter(r=>r.verified && r.doi).slice(0,40)??[])
    add("文献","DOI 已核验 · "+paper.doi+" · "+paper.title);
  if(s?.brief?.confirmedAt)add("结论","已确认实验条件 · "+s.brief.text);
  if(s?.failure)add("失败记录",s.failure.run+" · "+s.failure.reason);
  if(s?.pending.length && s.kind!=="search")add("待办","当时未确认 · "+s.pending.slice(0,4).join("、"),false);
  if(s?.kind==="study"&&s.brief && !s.brief.confirmedAt)add("AI 推测",s.brief.text.slice(0,480),false);
  return entries;
}
// Only flag facts with a shared, unambiguous key. Never overwrite a human decision.
export function conflictKey(item:Memory) {
  const m=item.text.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
  if(item.category==="目标" && /^(?:本)?项目目标/.test(m))return "项目目标";
  if(!["仪器与限制","偏好","结论"].includes(item.category))return;
  return m.match(/^(?:本项目|我的|以后)?(最高温度|最低温度|温度上限|时间上限|默认溶剂|默认单位|默认语言|默认仪器|检测波长|流速|标准曲线)(?:为|是|=|改为|:|不超过|\d)/)?.[1];
}
export function currentMemory(m:Memory) {
  return !m.supersededBy && m.confirmed && !sensitive(m.text);
}
export function reconcileMemory(list:Memory[],item:Memory) {
  const key=conflictKey(item);
  if(item.supersededBy || !item.confirmed)return item;
  if(!key)return {...item,replaces:undefined};
  const old=list.find(m=>m.id!==item.id && currentMemory(m) && conflictKey(m)===key && m.text.trim()!==item.text.trim());
  return old?{...item,confirmed:false,replaces:old.id}:{...item,replaces:undefined};
}
export function mergeMemories(list:Memory[],incoming:Memory[]) {
  const seen=new Set(list.map(m=>m.text));
  const unique=incoming.filter(m=>{if(!m.text||seen.has(m.text))return false;seen.add(m.text);return true;});
  const manual=list.filter(m=>m.pinned||!m.automatic);
  const accepted:Memory[]=[];
  for(const m of unique)accepted.push(reconcileMemory([...list,...accepted],m));
  return [...manual,...[...accepted,...list.filter(m=>!m.pinned && m.automatic)].slice(0,300)];
}
export function recall(book:Notebook,query:string) {
  if(!book.recall || skipMemory(query))return "";
  const allowed=book.memories.filter(currentMemory);
  const sorted=ranked(allowed,query,m=>m.text).sort((a,b)=>Number(b.item.pinned)-Number(a.item.pinned)||b.score-a.score||b.item.time-a.item.time);
  return sorted.filter(({item,score})=>item.pinned||score>0||["目标","仪器与限制","偏好","实测","失败记录","结论","待办"].includes(item.category))
    .slice(0,12).map(({item:m})=>"["+m.category+"] "+m.text).join("\n").slice(0,3600);
}
export function usage():TokenUsage { return {input:0,output:0,estimated:false}; }
export function total(a:TokenUsage,b:TokenUsage):TokenUsage {
  return {input:a.input+b.input,output:a.output+b.output,estimated:a.estimated||b.estimated};
}
export function cost(u:TokenUsage,rate?:Rates) {
  return rate ? (u.input*rate.input+u.output*rate.output)/1e6 : undefined;
}
export function metered(client:IlluminateAPI["ai"],add:(value:TokenUsage)=>void,scope?:string):IlluminateAPI["ai"] {
  return {
    generate:async(system,messages,max,progress,format)=>{
      let actual:TokenUsage|undefined;
      const text=await client.generate(system,messages,max,progress,format,scope,u=>{actual=u;});
      add(actual??{estimated:true,input:estimate(system+messages.map(m=>m.content).join("\n")),output:estimate(text)});
      return text;
    },
    cancel:()=>client.cancel(scope),
  };
}

export function forkAt(thread:ResearchConversation,index:number,mode:"edit"|"branch"|"retry"):ResearchConversation {
  const m=thread.messages[index];
  if(!m||thread.archivedAt||m.state==="running")throw Error("此消息暂不可用于分支。");
  const cut=mode==="branch"?index+1:mode==="edit"?index:thread.messages.slice(0,index).findLastIndex(r=>r.role==="user");
  if(cut<0 || (mode!=="branch" && thread.messages[cut].role!=="user"))throw Error("找不到原提问。");
  const messages=structuredClone(thread.messages.slice(0,cut));
  const branchID=crypto.randomUUID();
  const ids=new Map(messages.map(m=>[m.id,crypto.randomUUID()]));
  for(const row of messages) {
    row.copiedFrom??=row.id;
    row.id=ids.get(row.id)!;
    if(row.studyQuery)row.studyQuery.targets=row.studyQuery.targets.map(ref=>
      ref.threadID===thread.id&&ref.projectID===thread.projectID&&ids.has(ref.messageID)&&ids.has(ref.planID)?
        {...ref,threadID:branchID,messageID:ids.get(ref.messageID)!,planID:ids.get(ref.planID)!}:ref);
    delete row.usage;
    delete row.usageModel;
    delete row.contextStats;
    if(row.batchPreview)row.batchPreview.sourceID=ids.get(row.batchPreview.sourceID)??row.batchPreview.sourceID;
    if(row.study?.rounds)row.study.rounds.planID=ids.get(row.study.rounds.planID)??row.study.rounds.planID;
    if(row.study?.relatedPlanID)row.study.relatedPlanID=ids.get(row.study.relatedPlanID)??row.study.relatedPlanID;
    if(row.study?.brief?.sourceID)row.study.brief.sourceID=ids.get(row.study.brief.sourceID)??row.study.brief.sourceID;
  }
  const now=Date.now();
  return {id:branchID,projectID:thread.projectID,title:("分支 · "+thread.title).slice(0,96),customTitle:true,
    draft:mode==="branch"?"":thread.messages[cut].content,mode:thread.mode,messages,
    contextStart:Math.min(cut,thread.contextStart??0),parentThread:thread.id,
    context:cut===thread.messages.length?thread.context:undefined,createdAt:now,updatedAt:now};
}
export function isPlanPrompt(q:string){
  return isMultiTask(q)||persistentGoal(q)||(/\d+\s*篇/.test(q)&&/不足|不够|少于/.test(q)&&/补检|补足|继续检索|换关键词/.test(q))||/^(?:请|请帮我|帮我)?(?:在后台|后台执行|后台任务|后台处理|规划任务|制定任务计划|拆解任务|分步执行|创建任务|\/plan\b)|^(?:请|帮我)?(?:先|首先).{1,140}(?:再|然后).{1,160}(?:最后|接着)/s.test(q.trim());
}
export function suggest(goal:string,papers:number):PlanStep[] {
  goal=goal.trim();
  const entry=goal.replace(/^(?:在后台|后台执行|持续执行|\/plan\b|\/persistent\b)\s*[,，：:]?\s*/i,"");
  if(/^\/mcp(?:\s|$)/i.test(entry))return [{action:"extension",text:entry,after:[]}];
  if(/^\/run\s/i.test(entry))return [{action:"script",text:entry,after:[]}];
  if(!literatureIntent(goal)&&generalForPlan(goal,papers))return generalDraft(goal);
  const items:PlanStep[]=[];
  const step=(action:Action,text:string)=>items.push({action,text});
  const cell=goal.match(/^(?:(?:请|帮我)?(?:在后台|持续执行|后台执行)\s*[,，：:]?\s*)?Python\s*(?:代码|数值单元)\s*[:：]\s*([\s\S]+)$/i);
  if(cell)return [{action:"cell",text:cell[1].trim()}];
  const web=literatureIntent(goal)&&!onlyLocal(goal)&&!/只用已有|本项目|当前项目|项目内|已导入|已入库|已选|不检索|只用所选/.test(goal);
  if(web)step("library",searchPhrase(goal));
  if(web&&/只查|只要题录|仅检索|仅查|只检索|不要分析|只找/.test(goal)&&!/汇总|写.*报告|生成报告|整理报告|分析数据/.test(goal))return items;
  const formula=goal.match(/(?:python\s*复算|复算|python\s*计算)\s*[:：]\s*([^，。\n]+)/i);
  if(formula)step("python",formula[1].trim());
  if(formula&&!web&&!/还要|分析|报告|总结/.test(goal))return items;
  step("project","查找与目标相关的本项目记录和已选论文");
  if(/液相|色谱|HPLC|UPLC/i.test(goal)&&(!web||/批次|本项目|已有数据|处理数据|我的数据|实测/.test(goal)))step("batches","核对项目中的色谱批次和定量状态");
  if(papers && /对比|提取|条件|比较/.test(goal))step("compare","逐篇提取带页码和原句的条件，缺失值留空");
  if (!noModel(goal)){
    step("analyze","对照现有证据，区分事实、假设和缺失数据");
    if(/设计实验|首轮|实验方案/.test(goal)&&!/不要设计|只查/.test(goal))step("design","提出待人工确认的初步方案，标出证据与限制");
    step("review","核对上游结果中的矛盾、缺项和引用是否充分");
    step("report","归纳结论和下一步，注明可查证的来源");
  }
  return items;
}
export function recover(book:Notebook):Notebook {
  return {...book,jobs:book.jobs.map(j=>["running","queued","planning"].includes(j.state)?
    log({...j,state:"paused",since:undefined,inflight:[],issue:"上次未完成，确认后从未完成的步骤继续。"},"recover","已恢复上次保存的步骤，等待确认。"):j)};
}
