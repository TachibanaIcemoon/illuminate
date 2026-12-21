import type { HplcAPI } from "../../shared/hplc/ipc";
import type { HplcBatch } from "../../shared/hplc/types";
import { measurementKey, readLinks, type LinkedResult } from "./hplcStudyLink";
import { analyzeReadings, type ActiveDesign, type StudyRounds } from "./studyRounds";
import type { ResultKey } from "./trialReadings";

export interface RevisionIssue {
  link: LinkedResult;
  reason: string;
  current?: number;
  replacement?: LinkedResult;
}

export interface LinkStatus {
  links: LinkedResult[];
  issues: RevisionIssue[];
}

const keys=(link:LinkedResult,rounds:StudyRounds)=>{
  const metrics=link.metrics??rounds.observed.find(r=>r.id===link.run)?.metrics;
  return metrics?Object.keys(metrics) as ResultKey[]:rounds.objectives;
};

/** Read once per source. Never overwrite the snapshot stored on an old message. */
export async function inspectLinks(api:Pick<HplcAPI,"get">|undefined,rounds?:StudyRounds,signal?:AbortSignal):Promise<LinkStatus>{
  if(!rounds?.linked?.length)return {links:[],issues:[]};
  const links:LinkedResult[]=[],issues:RevisionIssue[]=[];
  const batches=new Map<string,HplcBatch|undefined>();
  const seen=new Set<string>();
  for(const saved of rounds.linked){
    signal?.throwIfAborted();
    if(!batches.has(saved.batchID)){
      try{batches.set(saved.batchID,await api?.get(saved.batchID));}
      catch{batches.set(saved.batchID,undefined);}
    }
    signal?.throwIfAborted();
    const batch=batches.get(saved.batchID);
    const row=batch?.analysis.results.find(r=>r.id===saved.resultID);
    const key=row&&batch?measurementKey(batch,row):undefined;
    const link=saved.measurementKey||!key?saved:{...saved,measurementKey:key};
    links.push(link);
    const current=batch?.revision;
    if(!batch||batch.id!==link.batchID||!row||saved.measurementKey&&saved.measurementKey!==key){
      issues.push({link,current,reason:"原批次或测量已不可用，请核对来源"});
      continue;
    }
    if(!key&&!link.measurementKey){
      issues.push({link,current,reason:"缺少原文件指纹，无法排除重复测量，请先核对来源"});
      continue;
    }
    const identity=key??link.batchID+":"+link.resultID;
    if(seen.has(identity)){
      issues.push({link,current,reason:"同一测量关联了多组条件，暂停计入优化"});
      continue;
    }
    seen.add(identity);
    if(batch.revision===link.revision)continue;
    const issue:RevisionIssue={link,current,reason:"批次已修订，原实测值保留"};
    issues.push(issue);
    const original=rounds.observed.find(o=>o.id===link.run);
    const expected=keys(link,rounds);
    if(!original||original.replicates||!expected.length||
      link.metrics&&expected.some(k=>link.metrics?.[k]!==original.metrics[k])){
      issue.reason="原结果含人工更正、复测或来源不全，需单独核对";
      continue;
    }
    try{
      const updated=readLinks(batch,rounds.samples,expected,{
        product:link.product,revision:batch.revision,pairs:[{run:link.run,row:row.id}],
      }).evidence[0];
      if(updated.sample!==link.sample){issue.reason="样品编号已改变，请核对身份";continue;}
      issue.replacement={...updated,manual:link.manual??updated.manual};
    }catch{issue.reason="新修订未通过定量或质量检查，请先核对批次。";}
  }
  return {links,issues};
}

export const revisionNotice=(status:LinkStatus)=>{
  if(!status.issues.length)return "";
  return status.issues.map(({link,current,reason})=>link.run+" · "+
    (current!==undefined&&current!==link.revision?"修订 "+link.revision+" → "+current+" · ":"")+reason).join("；");
};

export function reviewedDesign(design:ActiveDesign,status:LinkStatus){
  if(status.issues.length)throw Error(revisionNotice(status)+"。请先复核原始批次，再进行回填或优化。");
  if(!design.rounds||!status.links.length)return design;
  return {...design,rounds:{...design.rounds,linked:status.links}};
}

export function acceptRevisions(design:ActiveDesign,status:LinkStatus,approved:{batchID:string;revision:number}[]){
  if(!design.rounds||!status.issues.length||status.issues.some(issue=>!issue.replacement ||
    !approved.some(a=>a.batchID===issue.link.batchID&&a.revision===issue.current)))
    throw Error("批次或复核范围已变化，请刷新并重新确认。");
  const linked=status.links.map(link=>status.issues.find(i=>i.link===link)?.replacement??link);
  const entries=status.issues.map(({replacement})=>({id:replacement!.run,metrics:replacement!.metrics!}));
  const result=analyzeReadings(design,{entries,issues:[],correction:true},"","人工确认 HPLC 修订",{reviewOnly:true,origin:"hplc"});
  if(!result.study.rounds)throw Error("修订数据未通过检查，原始记录保留。");
  result.study.rounds.linked=linked;
  result.study.notices.push("本条为重新核对的快照，历史记录和当时的推荐依据保持不变。");
  return result;
}
