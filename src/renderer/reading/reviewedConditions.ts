import type {Paper} from "../../shared/models";
import {conditionFields,type ConditionField} from "../research/conditionEvidence";
import type {EvidenceRow} from "../desk/domain";
import {valueOf,type Comparison,type CompareRow} from "./comparison";
import {literalInQuote} from "./proofs";
import {validDestination} from "./trace";

export interface ReviewedCondition {
  evidence:EvidenceRow;
  row:CompareRow;
  suggested:Partial<Record<ConditionField,string>>;
}

/** Hand-off accepts original, checked, project-bound source fields only.
 * User corrections are a proposed value, always shown next to the original.
 */
export function reviewedConditions(table:Comparison,papers:readonly Paper[]):ReviewedCondition[] {
  if(table.plan.kind!=="reaction")return [];
  const byID=new Map(papers.map(p=>[p.id,p]));
  return table.rows.flatMap(row=>{
    const paper=byID.get(row.ref.id);
    if(!paper||row.verdict!=="checked"||!validDestination(row,paper))return [];
    const values:EvidenceRow["values"]={};
    const suggested:ReviewedCondition["suggested"]={};
    for(const key of conditionFields){
      if(!table.plan.fields.includes(key))continue;
      const original=row.original[key];
      const value=valueOf(row,key);
      if(!original||!value||value.length>200||!literalInQuote(row.quote,original))continue;
      values[key]=original;
      suggested[key]=value;
    }
    if(!Object.keys(values).length)return [];
    return [{row,suggested,evidence:{
      paper:paper.id,title:paper.title,doi:paper.doi,page:row.page,quote:row.quote,values
    }}];
  });
}
