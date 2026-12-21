import { compoundKey, type HplcBatch, type HplcResult } from "../../shared/hplc/types";
import { resultLabels, sampleKey, type Readings, type ResultKey, type SampleReading } from "./trialReadings";
import type { RunRow } from "./studyRoute";

export interface ExperimentLink {
  revision:number;
  product:string;
  pairs:{run:string;row:string}[];
  manualConfirmed?:boolean;
  aliasConfirmed?:boolean;
}

export interface LinkedResult {
  run:string;
  file:string;
  sample:string;
  batchID:string;
  product:string;
  revision:number;
  resultID:string;
  /** Stable across a renamed file or second import, including multi-report files. */
  measurementKey?:string;
  metrics?:Readings;
  manual?:boolean;
  method?:string;
}

export function quantifiedProducts(batch:HplcBatch) {
  const values = new Map<string,string>();
  for(const row of batch.analysis.results) for(const m of row.measurements){
    if(m.role==="product" && m.state==="matched" && m.compound &&
      (m.yieldPct!=null || m.selectivityPct!=null))values.set(compoundKey(m.compound),m.compound);
  }
  return [...values.values()];
}

function sourceIndex(batch:HplcBatch) {
  const files=new Map(batch.files?.map(file=>[file.id,file.sha256]));
  const positions=new Map<string,Map<string,number>>();
  const mismatched=new Set<string>();
  for(const report of batch.reports){
    const siblings=positions.get(report.fileID)??new Map();
    siblings.set(report.id,siblings.size);
    positions.set(report.fileID,siblings);
    if(report.mismatched&&!batch.config.reviews[report.id]?.identityConfirmed)mismatched.add(report.fileID);
  }
  const keyOf=(row:HplcResult)=>{
    const hash=files.get(row.fileID);
    if(!hash||!/^[\da-f]{64}$/i.test(hash))return;
    const siblings=positions.get(row.fileID);
    const index=siblings?.get(row.id);
    if(siblings&&siblings.size>1&&index===undefined)return;
    return hash.toLowerCase()+":"+(index??0);
  };
  return {keyOf,mismatched};
}

export function measurementKey(batch:HplcBatch,row:HplcResult){
  return sourceIndex(batch).keyOf(row);
}

function warningIndex(batch:HplcBatch){
  const index=new Map<string,Set<string>>();
  const add=(file:string,reason:string)=>{
    const reasons=index.get(file)??new Set<string>();
    reasons.add(reason.replace(/[。；]+$/,""));
    index.set(file,reasons);
  };
  for(const w of batch.importWarnings)add(!w.file||w.severity==="error"?"":w.file,"导入检查 · "+(w.reason||w.code));
  for(const w of batch.analysis.warnings)if(w.code!=="name-mismatch-reviewed")add(w.file||"",w.reason||w.code);
  const global=[...(index.get("")??[])];
  if(global.length>4)global.splice(4,global.length-4,"另有 "+(global.length-4)+" 项全批质量问题，详见原批次");
  return (file:string)=>[...global,...(index.get(file)??[])];
}

export interface RowCheck {
  row:HplcResult;
  metrics?:Readings;
  /** Display only. Never pass flagged values to an optimizer. */
  reported?:Readings;
  key?:string;
  state:"ready"|"review"|"blocked";
  /** Only a unique, confirmed match can be preselected. */
  exactRun?:string;
  reasons:string[];
}

function counts(ids:string[]){
  const values=new Map<string,number>();
  for(const key of ids)values.set(key,(values.get(key)??0)+1);
  return values;
}

/** One set of checks for preview, manual selection and the final read from disk. */
export function assessBatch(batch:HplcBatch,runs:RunRow[],product:string,objectives:ResultKey[],prior:LinkedResult[]=[]):RowCheck[]{
  const results=batch.analysis.results;
  const samples=counts(results.map(r=>sampleKey(r.sample)));
  const runCounts=counts(runs.map(r=>sampleKey(r.id)));
  const identifiers=counts(results.map(r=>r.id));
  const {keyOf,mismatched}=sourceIndex(batch);
  const issuesFor=warningIndex(batch);
  const keys=results.map(keyOf);
  const experiments=new Map(runs.map(r=>[sampleKey(r.id),r.id]));
  const priorRows=new Map(prior.filter(link=>link.batchID===batch.id).map(link=>[link.resultID,link]));
  const priorSources=new Map(prior.map(link=>[link.measurementKey,link]));
  const occurrences=counts(keys.filter((v):v is string=>!!v));
  const wantProduct=objectives.some(k=>k!=="conversionPct");
  return results.map((row,index)=>{
    const key=keys[index];
    const sample=sampleKey(row.sample);
    const reasons=new Set<string>();
    if(row.excluded)reasons.add("已排除，需先在批次复核");
    if(!sample||sample==="样品名缺失")reasons.add("缺少样品编号");
    if(identifiers.get(row.id)!==1)reasons.add("结果标识重复");
    if(key&&(occurrences.get(key)??0)>1)reasons.add("同一原始测量在本批重复出现");
    const used=priorRows.get(row.id)??(key?priorSources.get(key):undefined);
    if(used)reasons.add("已用于 "+used.run+"，不可重复回填");
    if(mismatched.has(row.fileID))reasons.add("报告与文件名不一致，样品身份未确认");
    for(const reason of issuesFor(row.path))reasons.add(reason);
    const products=row.measurements.filter(m=>m.role==="product");
    const exact=products.filter(m=>m.compound&&compoundKey(m.compound)===compoundKey(product));
    const matched=exact.filter(m=>m.state==="matched");
    const m=matched.length===1?matched[0]:undefined;
    if(wantProduct){
      if(!products.length)reasons.add("未配置目标产物，峰面积不能作为产率");
      else if(product&&!exact.length)reasons.add("缺少目标产物「"+product+"」");
      else if(product&&!m)reasons.add(matched.length>1?"目标产物匹配不唯一":"目标峰未检出或尚未确认");
    }
    const metrics:Readings={
      ...(m?.yieldPct!=null?{yieldPct:m.yieldPct}:{}),
      ...(m?.selectivityPct!=null?{selectivityPct:m.selectivityPct}:{}),
      ...(row.conversionPct!=null?{conversionPct:row.conversionPct}:{}),
    };
    for(const k of Object.keys(metrics) as ResultKey[]){
      const v=metrics[k]!;
      if(!Number.isFinite(v)||v<0||v>100)reasons.add(resultLabels[k]+"超出 0–100% 范围");
    }
    if(!wantProduct||product){
      for(const k of objectives)if(metrics[k]==null)reasons.add(resultLabels[k]+"未定量");
    }
    if(reasons.size)return {row,key,reported:metrics,state:"blocked",reasons:[...reasons]};
    if(wantProduct&&!product)return {row,key,state:"review",reasons:["请选择目标产物"]};
    if(samples.get(sample)!==1)reasons.add("样品编号重复，需指定来源");
    if(!runCounts.has(sample))reasons.add("没有同编号的待测条件");
    else if(runCounts.get(sample)!==1)reasons.add("条件编号重复，需核对矩阵");
    const exactRun=!reasons.size?experiments.get(sample):undefined;
    return {row,key,metrics,exactRun,state:exactRun?"ready":"review",reasons:[...reasons]};
  });
}

export function hplcValue(batch:HplcBatch,row:HplcResult,product:string,objectives:ResultKey[]){
  return assessBatch(batch,[],product,objectives).find(r=>r.row.id===row.id)?.metrics;
}

export function exactLinks(batch:HplcBatch,rows:RunRow[],product:string,objectives:ResultKey[],prior:LinkedResult[]=[]):ExperimentLink {
  const checks=assessBatch(batch,rows,product,objectives,prior);
  return {revision:batch.revision,product,pairs:rows.flatMap(run=>{
    const entry=checks.find(r=>r.exactRun===run.id);
    return entry?[{run:run.id,row:entry.row.id}]:[];
  })};
}

export function requireReview(batch:HplcBatch,pending:RunRow[],objectives:ResultKey[],mapping:ExperimentLink,target?:string){
  if(mapping.revision!==batch.revision)throw Error("批次已更新，旧预览已失效。请刷新并重新核对。");
  const checks=assessBatch(batch,pending,mapping.product,objectives);
  const manual=mapping.pairs.some(p=>!checks.some(r=>r.row.id===p.row&&r.exactRun===p.run));
  if(manual&&!mapping.manualConfirmed)throw Error("请先核实手动修改的样品对应关系。");
  if(mapping.product&&target&&compoundKey(mapping.product)!==compoundKey(target)&&!mapping.aliasConfirmed)
    throw Error("请先确认目标产物名称。");
}

/** A persisted link contains only values re-read from the approved batch, never model-supplied values. */
export function readLinks(batch:HplcBatch,pending:RunRow[],objectives:ResultKey[],mapping:ExperimentLink,prior:LinkedResult[]=[]){
  if(mapping.revision!==batch.revision)throw Error("所选 HPLC 批次已更新，请重新核对样品。");
  if(!mapping.pairs.length)throw Error("尚未匹配到有效定量结果。");
  const checks=assessBatch(batch,pending,mapping.product,objectives,prior);
  const evidence:LinkedResult[]=[],entries:SampleReading[]=[];
  for(const pair of mapping.pairs){
    const check=checks.find(c=>c.row.id===pair.row);
    if(!check||!pending.some(r=>r.id===pair.run))throw Error("样品或条件编号已变化，请重新选择。");
    const {row,metrics,key}=check;
    if(entries.some(entry=>entry.id===pair.run)||evidence.some(e=>e.resultID===row.id||(key&&key===e.measurementKey)))
      throw Error("同一份测量结果不能重复回填。");
    if(!metrics)throw Error("请先在 HPLC 中核对 "+row.sample+"。"+check.reasons.join("；"));
    const analyte=row.measurements.find(m=>m.role==="product"&&m.compound&&compoundKey(m.compound)===compoundKey(mapping.product));
    const curve=batch.curves?.find(c=>c.id===analyte?.curveID);
    const method=curve?"校准曲线 "+[curve.slope,curve.intercept].join("/"):(analyte?.reportedMgMl!=null?"仪器报告浓度":"批次定量");
    evidence.push({run:pair.run,batchID:batch.id,resultID:row.id,revision:batch.revision,
      file:row.path??"",sample:row.sample,product:mapping.product,metrics,method,measurementKey:key,
      manual:check.exactRun!==pair.run});
    entries.push({id:pair.run,metrics});
  }
  return {entries,evidence};
}
