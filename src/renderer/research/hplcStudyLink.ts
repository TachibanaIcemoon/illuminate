import { compoundKey, type HplcBatch, type HplcResult } from "../../shared/hplc/types";
import { sampleKey, type Readings, type ResultKey, type SampleReading } from "./trialReadings";
import type { RunRow } from "./studyRoute";

export interface ExperimentLink {
  revision:number;
  product:string;
  pairs:{run:string;row:string}[];
}
export interface LinkedResult {
  run:string;
  file:string;
  sample:string;
  batchID:string;
  product:string;
  revision:number;
  resultID:string;
}
export function quantifiedProducts(batch:HplcBatch) {
  const values = new Map<string,string>();
  for (const row of batch.analysis.results) for(const m of row.measurements){
    if(m.role==="product" && m.state==="matched" && m.compound &&
        (m.yieldPct!=null || m.selectivityPct!=null)) values.set(compoundKey(m.compound),m.compound);
  }
  return [...values.values()];
}

export function hplcValue(batch:HplcBatch,row:HplcResult,product:string,objectives:ResultKey[]):Readings|undefined {
  if(row.excluded || !row.sample.trim())return;
  const reports=batch.reports.filter(r=>r.fileID===row.fileID);
  if(reports.some(r=>r.mismatched && !batch.config?.reviews[r.id]?.identityConfirmed))return;
  if(batch.importWarnings.some(w=>!w.file || w.file===row.path || w.severity==="error"))return;
  if(batch.analysis.warnings.some(w=>(!w.file || w.file===row.path) && w.code!=="name-mismatch-reviewed"))return;
  const measurements=row.measurements.filter(m=>m.role==="product" && m.state==="matched" &&
    compoundKey(m.compound)===compoundKey(product));
  const m=measurements.length===1 ? measurements[0] : undefined;
  const metrics:Readings={
    ...(m?.yieldPct!=null?{yieldPct:m.yieldPct}:{}),
    ...(m?.selectivityPct!=null?{selectivityPct:m.selectivityPct}:{}),
    ...(row.conversionPct!=null?{conversionPct:row.conversionPct}:{}),
  };
  if(!objectives.every(k=>metrics[k]!=null) || Object.values(metrics).some(n=>!Number.isFinite(n)||n<0||n>100))return;
  return metrics;
}

export function exactLinks(batch:HplcBatch,rows:RunRow[],product:string,objectives:ResultKey[]) {
  const links:ExperimentLink={revision:batch.revision,product,pairs:[]};
  for(const run of rows) {
    const matched=batch.analysis.results.filter(sample=>sampleKey(sample.sample)===sampleKey(run.id));
    if(matched.length===1 && hplcValue(batch,matched[0],product,objectives))
      links.pairs.push({run:run.id,row:matched[0].id});
  }
  return links;
}

/** A persisted link contains provenance, never values supplied by a model or UI. */
export function readLinks(batch:HplcBatch,pending:RunRow[],objectives:ResultKey[],mapping:ExperimentLink,prior:LinkedResult[]=[]){
  if(mapping.revision!==batch.revision)throw Error("所选 HPLC 批次已更新，请重新核对样品。");
  if(!mapping.pairs.length)throw Error("尚未匹配到有效定量结果。");
  const evidence:LinkedResult[]=[], entries:SampleReading[]=[];
  for(const pair of mapping.pairs){
    const matches=batch.analysis.results.filter(r=>r.id===pair.row);
    const row=matches[0];
    if(matches.length!==1||!pending.some(r=>r.id===pair.run))throw Error("样品或条件编号已变化，请重新选择。");
    if(entries.some(entry=>entry.id===pair.run)||[...prior,...evidence].some(e=>e.batchID===batch.id&&e.resultID===row.id))
      throw Error("同一份测量结果不能重复回填。");
    const metrics=hplcValue(batch,row,mapping.product,objectives);
    if(!metrics)throw Error("请先在 HPLC 中核对编号、待测物、定量及质量提示。");
    evidence.push({run:pair.run,batchID:batch.id,resultID:row.id,revision:batch.revision,
      file:row.path,sample:row.sample,product:mapping.product});
    entries.push({id:pair.run,metrics});
  }
  return {entries,evidence};
}
