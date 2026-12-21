import {literalInQuote} from "../reading/proofs";
import type {Paper} from "../../shared/models";
import type {EvidenceRow} from "../desk/domain";
import type {ScreeningBrief} from "./screening";

export const conditionFields=["反应物","催化剂","溶剂","温度","时间"] as const;
export type ConditionField=typeof conditionFields[number];
export interface ConditionCitation {
  field:ConditionField;
  original:string;
  value:string;
  paper:string;
  title:string;
  doi?:string;
  page:number;
  quote:string;
  reviewedAt:number;
}
export interface ConditionChoice {
  field:ConditionField;
  row:number;
  value:string;
}

export const conditionLabel=(c:ConditionCitation)=>c.original===c.value?"文献原值":"人工调整";
export const sourcePaper=(papers:readonly Paper[],row:Pick<ConditionCitation,"paper"|"page"|"doi">)=>
  papers.find(p=>p.id===row.paper&&Number.isSafeInteger(row.page)&&row.page>0&&
    (p.pageCount<=0||row.page<=p.pageCount)&&(!row.doi||!p.doi||row.doi.toLowerCase()===p.doi.toLowerCase()));

export function optionsFor(rows:EvidenceRow[],field:ConditionField){
  const choices=rows.flatMap((r,row)=>{
    const value=r.values[field];
    return value?[{row,value,source:r}]:[];
  });
  const distinct=new Set(choices.map(c=>c.value.normalize("NFKC").replace(/\s+/g," ").trim()));
  return {choices,conflict:distinct.size>1};
}

/** Resolve against the verified desk row, not text supplied by a model during chat. */
export function adoptConditions(draft:ScreeningBrief,rows:EvidenceRow[],choices:ConditionChoice[],papers:readonly Paper[],now:number):ScreeningBrief{
  if(draft.confirmedAt)throw Error("本轮条件已经确认。");
  if(!choices.length)throw Error("请先选择需要引用的条件。");
  const seen=new Set<string>();
  const selected=choices.map(({field,row,value}):ConditionCitation=>{
    if(!conditionFields.includes(field)||seen.has(field))throw Error("每个字段只能选择一个来源，文献产率不能填为实测。");
    seen.add(field);
    const evidence=rows[row];
    const original=evidence?.values?.[field];
    if(!original||!literalInQuote(evidence.quote,original))throw Error("条件与原句不一致，请重新提取。");
    const paper=sourcePaper(papers,evidence);
    if(!paper)throw Error("论文、页码或项目关联已失效，请重新核对。");
    const clean=value.trim();
    if(!clean||clean.length>200||/[\r\n]/.test(clean))throw Error("请填写单行条件值，或选择暂不采用。");
    return {field,original,value:clean,paper:paper.id,title:evidence.title,doi:evidence.doi??paper.doi,
      page:evidence.page,quote:evidence.quote,reviewedAt:now};
  });
  return {...draft,references:[...(draft.references??[]).filter(c=>!seen.has(c.field)),...selected]};
}

export function referenceValues(brief:ScreeningBrief){
  return brief.references?.map(({field,value})=>({field,value}));
}

export function checkReferences(brief:ScreeningBrief,papers:readonly Paper[]){
  for(const c of brief.references??[]){
    if(!sourcePaper(papers,c))throw Error("「"+c.field+"」对应论文已解除关联或页码失效。请重新关联，或从草案移除该引用。");
    if(!c.value.trim()||!literalInQuote(c.quote,c.original))throw Error("请核对文献条件和引用原句。");
  }
}
