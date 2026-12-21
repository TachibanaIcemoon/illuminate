import type {ReadingRequest} from "./roomRoute";
import type {JointResult} from "./joint";
import type {Comparison} from "./comparison";
import type {Paper} from "../../shared/models";
import {samePaper, type Coverage} from "./sources";
import {ReadingError} from "./readingModel";
import {deleteDocument,listDocuments,saveDocument} from "../workbench/persistence";

export type RecordPayload = {kind:"read";data:JointResult}|{kind:"compare";data:Comparison};
export type ReadingRecord = RecordPayload & {id:string;projectID:string;updatedAt:number;title:string;version:1};
const namespace="reading-sessions";

export function savedTitle(payload:RecordPayload) {
  const goal=payload.kind==="read"?payload.data.question:payload.data.plan.goal||
    payload.data.plan.fields.join("、");
  return goal.trim().slice(0,180);
}
export const selectionKey=(ids:readonly string[])=>JSON.stringify(ids);
export function validScope(scope:Coverage[],papers:readonly Paper[]) {
  const map=new Map(papers.map(p=>[p.id,p]));
  return scope.length>0 && scope.every(c=>samePaper(c.ref,map.get(c.ref.id)));
}
export function validateRecord(projectID:string,record:ReadingRecord,papers:readonly Paper[]){
  if(record.version!==1||record.projectID!==projectID||record.id!==record.data.id||
    !validScope(record.data.coverage,papers))
    throw new ReadingError("某篇论文已移除或标识发生变化。原存档仍然保留。");
  const matches=new Map(record.data.coverage.map(c=>[c.ref.id,c.ref]));
  const refs=record.kind==="compare"?record.data.rows:
    [...record.data.matches,...record.data.claims.flatMap(c=>c.proofs),...record.data.summary.flatMap(c=>c.proofs)];
  if(!refs.every(p=>matches.has(p.ref.id)&&Number.isInteger(p.page)&&p.page>=1&&p.page<=matches.get(p.ref.id)!.pageCount))
    throw new ReadingError("记录的文献范围或页码无效。");
}
export function recordFor(projectID:string,result:RecordPayload):ReadingRecord{
  return {...result,version:1,projectID,id:result.data.id,updatedAt:Date.now(),title:savedTitle(result)};
}
export async function savedReadings(projectID:string) {
  const records=await listDocuments<ReadingRecord>(namespace,projectID);
  return records.filter(r=>r.projectID===projectID&&r.version===1&&r.data&&Array.isArray(r.data.coverage));
}
export async function keepReading(request:ReadingRequest,result:RecordPayload,papers:readonly Paper[]){
  if(request.readOnly)throw new ReadingError("当前对话为只读，无法保存。");
  const record=recordFor(request.projectID,result);
  validateRecord(request.projectID,record,papers);
  await saveDocument(namespace,request.projectID,record);
  return record;
}
export async function removeReading(request:ReadingRequest,record:ReadingRecord) {
  if(request.readOnly||record.projectID!==request.projectID)throw new ReadingError("当前记录不可修改。");
  await deleteDocument(namespace,request.projectID,record.id);
}
