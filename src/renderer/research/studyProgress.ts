import type { ResearchConversation, ResearchMessage } from "./types";
import type { RunRow, StudyMatrix, StudyRecord } from "./studyRoute";
import type { StudyRounds } from "./studyRounds";
import { metricKeys } from "./screening";
import { resultLabels, sampleKey, type ResultKey, type SampleReading } from "./trialReadings";

/** References are resolved against live project records before navigation. */
export interface StudyPointer {
  projectID: string;
  threadID: string;
  planID: string;
  messageID: string;
}
export type StudyFocus = StudyPointer & { token: number };
export interface StudyEvent {
  messageID: string;
  time: number;
  kind: "草案" | "条件确认" | "生成矩阵" | "回填" | "更正" | "优化" | "待核对" | "汇总" | "复核" | "失败记录";
  round: number;
  text: string;
}
export interface StudyTopic {
  pointer: StudyPointer;
  title: string;
  threadTitle: string;
  messages: ResearchMessage[];
  plan: StudyRecord;
  matrix?: StudyMatrix;
  rounds?: StudyRounds;
  timeline: StudyEvent[];
  round: number;
  objectives: ResultKey[];
  rows: RunRow[];
  measured: SampleReading[];
  pending: RunRow[];
  unresolved: string[];
  historical: boolean;
  detached: boolean;
  draft: boolean;
  branch: boolean;
}

type Group = { id:string; plan:StudyRecord; messages:ResearchMessage[]; missing?:string };
export const topicKey=(ref:StudyPointer)=>JSON.stringify([ref.projectID,ref.threadID,ref.planID]);
export const sameThread=(t:ResearchConversation,ref?:StudyPointer)=>!!ref&&ref.projectID===t.projectID&&ref.threadID===t.id;

function groupsOf(messages:readonly ResearchMessage[]):Group[] {
  const groups:Group[]=[];
  const byID=new Map<string,Group>();
  for(const m of messages) {
    const study=m.study;
    if(!study||m.role!=="assistant"||m.state!=="complete"||study.kind==="search")continue;
    const id=study.rounds?.planID??study.relatedPlanID??study.brief?.sourceID;
    const original=id?byID.get(id):undefined;
    let group:Group;
    if(study.kind==="study" && !study.rounds) {
      // A rephrased draft and the matrix confirmed from it belong to one plan.
      if(original && !original.plan.matrix && original.plan.brief && !original.plan.brief.confirmedAt){
        group=original;
        group.id=m.id;
        group.plan=study;
      }else{
        group={id:m.id,plan:study,messages:[]};
        if(id&&!original)group.missing="原条件草案已不可用";
        groups.push(group);
      }
    }else if(original && (!study.rounds || original.id===study.rounds.planID)){
      group=original;
    }else if(study.rounds?.inferred && study.rounds.planID===m.id){
      group={id:m.id,plan:study,messages:[]};
      groups.push(group);
    }else{
      // Never attach legacy results by date, sample label or a similar goal.
      if(!study.rounds && !study.batchID && !study.relatedPlanID)continue;
      group={id:m.id,plan:study,messages:[],missing:"未找到对应的实验计划"};
      groups.push(group);
    }
    group.messages.push(m);
    byID.set(m.id,group);
  }
  return groups;
}

/** An explicit experiment action uses only its own trail, even after another topic in the chat. */
export function studyTrail(messages:readonly ResearchMessage[],sourceID:string) {
  return groupsOf(messages).find(g=>g.messages.some(m=>m.id===sourceID))?.messages??[];
}

export function usableReading(r:SampleReading,keys:readonly ResultKey[]){
  return keys.length>0 && keys.every(k=>{
    const value=r.metrics[k];
    return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=100;
  });
}

function eventsFor(messages:ResearchMessage[]):StudyEvent[]{
  const events:StudyEvent[]=[];
  let last:StudyRounds|undefined;
  for(const m of messages){
    const s=m.study!;
    const r=s.rounds;
    const round=r?.round??last?.round??1;
    const entry=(kind:StudyEvent["kind"],text:string,n=round,time=m.createdAt)=>{
      events.push({messageID:m.id,time,kind,text,round:n});
    };
    if(s.brief&&!s.brief.confirmedAt&&!s.matrix)entry("草案","拟定 "+s.brief.count+" 组条件");
    if(s.brief?.confirmedAt)entry("条件确认","首轮 "+s.brief.count+" 组",1,s.brief.confirmedAt);
    if(s.matrix)entry("生成矩阵",s.matrix.rows.length+" 组 · "+(s.matrix.method??"实验条件"));
    if(!r){
      if(s.failure)entry("失败记录",s.failure.run+" · "+s.failure.reason,s.failure.round);
      else if(s.kind==="review")entry("待核对",s.pending[0]??"本次未回填");
      continue;
    }
    const old=new Map(last?.observed.map(o=>[o.id,o]));
    const added=r.observed.filter(o=>!old.has(o.id));
    const edited=r.observed.filter(o=>old.has(o.id)&&JSON.stringify(old.get(o.id))!==JSON.stringify(o));
    const measuredRound=r.proposed?.length?Math.max(1,round-1):round;
    if(added.length)entry("回填",added.length+" 组 · "+r.source,measuredRound);
    if(edited.length)entry("更正",edited.map(o=>o.id).join("、")+" · 数值或复测记录更新",measuredRound);
    if(r.proposed?.length)entry("优化",(r.strategy==="model"?"贝叶斯优化":"覆盖性补点")+" · "+r.proposed.length+" 组候选");
    if(r.conclusion)entry("汇总","阶段报告");
    else if(!added.length&&!edited.length&&!r.proposed?.length)entry("复核",s.steps[0]??"检查实验结果");
    last=r;
  }
  return events;
}

function makeTopic(thread:ResearchConversation,group:Group):StudyTopic{
  const {messages,plan}=group;
  const latest=messages.at(-1)!;
  const rounds=messages.findLast(m=>m.study?.rounds)?.study?.rounds;
  const matrix=plan.matrix;
  const objectives=rounds?.objectives??metricKeys(plan.brief?.metric??"yieldPct");
  const rows=rounds?.samples??matrix?.rows??[];
  const warnings=new Set<string>();
  if(group.missing)warnings.add(group.missing);
  if(rounds&&!matrix&&!rounds.inferred)warnings.add("缺少首轮条件矩阵");
  const known=new Set(rows.map(row=>sampleKey(row.id)));
  if(known.size!==rows.length)warnings.add("条件编号重复");
  const measuredByID=new Map<string,SampleReading>();
  for(const item of rounds?.observed??[]){
    const id=sampleKey(item.id);
    if(!known.has(id)){warnings.add("实测编号与矩阵不一致");continue;}
    if(Object.values(item.metrics).some(v=>v!=null&&(!Number.isFinite(v)||v<0||v>100))){
      warnings.add(item.id+" · 数值超出有效范围");continue;
    }
    if(measuredByID.has(id)){warnings.add("实测编号重复");continue;}
    if(usableReading(item,objectives))measuredByID.set(id,item);
  }
  for(const message of messages)for(const omitted of message.study?.omitted??[])
    warnings.add(omitted.sample+" · "+omitted.reason);
  for(const m of messages){
    const failed=m.study?.failure;
    if(failed&&!measuredByID.has(sampleKey(failed.run)))warnings.add(failed.run+" · 实验失败，待复验");
  }
  if(latest.study?.kind==="review"&&!latest.study.rounds&&!latest.study.failure)warnings.add(latest.study.pending[0]??"本次结果待核对");
  const historical=thread.messages.indexOf(messages[0])<(thread.contextStart??0);
  const pointer={projectID:thread.projectID,threadID:thread.id,planID:group.id,messageID:latest.id};
  const detached=!!group.missing||!!rounds?.observed.some(o=>Object.values(o.metrics).some(v=>v!=null&&(!Number.isFinite(v)||v<0||v>100)))||(!matrix&&!!rounds&&!rounds.inferred)||known.size!==rows.length||
    !!rounds?.observed.some(o=>!known.has(sampleKey(o.id)))||
    new Set(rounds?.observed.map(o=>sampleKey(o.id))).size!==(rounds?.observed.length??0);
  return {
    pointer,detached,title:plan.goal.trim().split("\n")[0]||thread.title,threadTitle:thread.title,
    messages,plan,matrix,rounds,round:rounds?.round??1,objectives,rows,
    measured:detached?[]:[...measuredByID.values()],
    pending:rows.filter(row=>!measuredByID.has(sampleKey(row.id))),
    unresolved:[...warnings],historical,branch:!!thread.parentThread,
    draft:!!plan.brief&&!plan.brief.confirmedAt&&!matrix,timeline:eventsFor(messages),
  };
}

/** One snapshot per plan. Snapshots contain cumulative observations and must never be summed. */
export function threadTopics(thread:ResearchConversation):StudyTopic[]{
  if(thread.archivedAt)return [];
  const messages=thread.messages.filter(m=>!m.sourceProjectID||m.sourceProjectID===thread.projectID);
  return groupsOf(messages).map(group=>makeTopic(thread,group));
}

function inheritedOnly(topic:StudyTopic,thread:ResearchConversation,parent?:ResearchConversation){
  if(!thread.parentThread)return false;
  return topic.messages.every(m=>{
    if(m.copiedFrom)return true;
    // Old branches have no copy marker. Only collapse identical snapshots from the parent.
    if(!parent)return false;
    const old=parent.messages[thread.messages.indexOf(m)];
    if(!old?.study || old.createdAt!==m.createdAt || old.content!==m.content)return false;
    const identity=(s:StudyRecord)=>JSON.stringify(s,(key,value)=>key==="planID"||key==="sourceID"||key==="saved"?undefined:value);
    return identity(m.study!)===identity(old.study);
  });
}

export function projectTopics(threads:readonly ResearchConversation[],projectID:string){
  const scoped=threads.filter(t=>!t.archivedAt&&t.projectID===projectID);
  const byID=new Map(scoped.map(t=>[t.id,t]));
  return scoped.flatMap(t=>threadTopics(t).filter(topic=>
    !inheritedOnly(topic,t,t.parentThread?byID.get(t.parentThread):undefined)))
    .sort((a,b)=>b.messages.at(-1)!.createdAt-a.messages.at(-1)!.createdAt);
}

export function resolveStudy(threads:readonly ResearchConversation[],ref:StudyPointer){
  const thread=threads.find(t=>t.id===ref.threadID);
  if(!thread||thread.archivedAt)throw Error("原对话已删除或不可用。");
  if(thread.projectID!==ref.projectID)throw Error("原对话已移至其他项目，请在目标项目核对。");
  const topic=threadTopics(thread).find(t=>t.messages.some(m=>m.id===ref.messageID)&&
    (t.pointer.planID===ref.planID||t.messages.some(m=>m.id===ref.planID)));
  if(!topic)throw Error("实验记录已失效或不属于此项目。");
  return {thread,topic};
}

export function currentExperiment(thread:ResearchConversation,focus?:StudyPointer) {
  const scoped=thread.messages.slice(thread.contextStart??0).filter(m=>
    (!m.sourceProjectID||m.sourceProjectID===thread.projectID)&&m.study?.kind!=="search");
  if(focus&&sameThread(thread,focus))return studyTrail(scoped,focus.messageID);
  return scoped;
}

export const metricLabel=(keys:readonly ResultKey[])=>keys.map(k=>resultLabels[k]).join("与");
export const measuredText=(entry:SampleReading,keys:readonly ResultKey[])=>keys.map(k=>{
  const v=entry.metrics[k];
  return resultLabels[k]+" "+(v==null?"未测":Number(v.toFixed(4))+"%");
}).join("，");

export function nextAction(topic:StudyTopic) {
  if(topic.historical)return "已清空上下文，仅查看历史";
  if(topic.detached)return "核对记录与来源";
  if(topic.draft)return "确认首轮条件";
  if(topic.rounds?.conclusion)return "查看阶段报告与复验建议";
  if(topic.pending.length)return "补充 "+topic.pending.length+" 组实测数据";
  if(!topic.measured.length)return "核对实验条件";
  if(topic.rounds?.strategy==="verify")return "复验当前最佳组与基线";
  return topic.measured.length<5?"检查覆盖范围并补点":"评估下一轮候选条件";
}
