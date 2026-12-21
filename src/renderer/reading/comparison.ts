import type {Paper} from "../../shared/models";
import type {IlluminateAPI} from "../../shared/ipc";
import {columns,type EvidenceRow} from "../desk/domain";
import {parseReply,readError,ReadingError,type ReadingJob} from "./readingModel";
import {isObject,literalInQuote,proofFor,proofKey} from "./proofs";
import {quotedText} from "./passages";
import {coverageReason,newCoverage,passageCandidates,ReadingIndex,sampled,samePaper,
  type Coverage,type Extract,type Proof} from "./sources";
import {groupInputs} from "./joint";

export const schemas={
  reaction:["反应物","催化剂","溶剂","温度","时间","产率","选择性","转化率"],
  compute:["软件","计算方法","泛函","基组","赝势","截断能","k 点","时间步长","模拟时长","温度"],
  custom:[] as string[],
};
export const schemaLabels={reaction:"实验条件",compute:"计算参数",custom:"自定义"};
export type Schema=keyof typeof schemas;
export type Plan={kind:Schema;fields:string[];goal:string};
export type Verdict="pending"|"checked"|"excluded";
export const verdictLabels={pending:"待核对",checked:"已核对",excluded:"已排除"};
export interface CompareRow extends Proof {
  id:string;
  original:Record<string,string>;
  edits:Record<string,string>;
  verdict:Verdict;
  note:string;
}
export interface Comparison {
  id:string;time:number;plan:Plan;coverage:Coverage[];rows:CompareRow[];warning?:string;
}
const forbidden=new Set(["__proto__","constructor","prototype","toString","valueOf","toJSON"]);
export function parseFields(raw:string){
  const fields=[...new Set(raw.split(/[,，、；;\r\n]/).map(s=>s.trim()).filter(Boolean))];
  if(!fields.length||fields.length>14)throw new ReadingError("请选择 1 至 14 个对照字段。");
  for(const field of fields){
    if(field.length>34||/[\x00-\x1f]/.test(field)||forbidden.has(field)||/^[=+@-]/.test(field))throw new ReadingError("请使用不超过 34 个字符的有效字段名。");
  }
  return fields;
}
export const valueOf=(r:CompareRow,k:string)=>Object.hasOwn(r.edits,k)?r.edits[k]:Object.hasOwn(r.original,k)?r.original[k]:"";
export function reviewRow(row:CompareRow,fields:string[],values:Record<string,string>,note:string,verdict:Verdict) {
  const edits:Record<string,string>={};
  for(const key of fields){
    const value=Object.hasOwn(values,key)?values[key].trim():"";
    if(value.length>300||/[\x00-\x1f]/.test(value))throw new ReadingError("请检查更正的数值或长度。");
    const orig=Object.hasOwn(row.original,key)?row.original[key]:"";
    if(value!==orig)edits[key]=value;
  }
  if(note.length>600)throw new ReadingError("核对说明最多 600 字。");
  if(verdict==="checked"&&!fields.some(f=>Object.hasOwn(values,f)&&values[f].trim()))
    throw new ReadingError("没有可核对的字段。若原句无关，请排除此行。");
  if(Object.keys(edits).length&&!note.trim())throw new ReadingError("人工修改需要填写核对说明，原始摘录会保留。");
  return {...row,edits,note:note.trim(),verdict};
}
export function verifiedRows(data:unknown,pool:readonly Extract[],fields:string[]) {
  if(!isObject(data)||!Array.isArray(data.rows))throw new ReadingError("没有收到可核对的数据表。");
  const byId=new Map(pool.map(p=>[p.id,p]));
  const rows:CompareRow[]=[];
  const seen=new Set<string>();
  let rejected=Math.max(0,data.rows.length-50);
  for(const candidate of data.rows.slice(0,50)) {
    if(!isObject(candidate)||!isObject(candidate.values)){rejected++;continue;}
    const proof=proofFor(candidate,byId);
    if(!proof){rejected++;continue;}
    const entries:[string,string][]=[];
    for (const field of fields){
      if(!Object.hasOwn(candidate.values,field))continue;
      const raw=candidate.values[field];
      if(raw==null||raw==="")continue;
      if(typeof raw!=="string"){rejected++;continue;}
      const value=quotedText(raw);
      if(!value||value.length>300||!literalInQuote(proof.quote,value)){rejected++;continue;}
      entries.push([field,value]);
    }
    if(!entries.length)continue;
    const signature=JSON.stringify([proofKey(proof),entries]);
    if(seen.has(signature))continue;
    seen.add(signature);
    rows.push({...proof,id:crypto.randomUUID(),original:Object.fromEntries(entries),edits:{},note:"",verdict:"pending"});
  }
  return {rows,rejected};
}

const system=`你是科研参数对照摘录员。只摘录本次文献原文支持的实验条件或计算参数。每个不同实验、参数组合或计算设置独立成行。
只能从给出的片段中抽取，使用对应片段的 id。quote 是同一片段内一段完整、连续、逐字原文，至少 8 个字符，覆盖每个提取值且明确所属对象。不要跨页、跨实验或跨段拼接。区分正文中的实测、计算结果和背景文献。不要把引用他人的数值当作本文实测。
values 只允许用户所列字段，键名原样照用。所有非空值必须是 quote 中的连续原文字符串。数值包括正负号、百分号、原始单位或范围。不能翻译、推断、补全、换算或编造缺值。没有依据就留空。
仅返回 JSON {"rows":[{"id":"D1P2S1","quote":"对应的原文","values":{"字段名":"原文片段"}}]}，未见数据时返回空 rows。`;

export function openComparison(papers:readonly Paper[],plan:Plan):Comparison{
  if(!papers.length)throw new ReadingError("请先选择论文。");
  const fields=parseFields(plan.fields.join("，"));
  if(plan.goal.length>1200)throw new ReadingError("请缩短本次对照要求。");
  return {id:crypto.randomUUID(),time:Date.now(),plan:{...plan,fields,goal:plan.goal.trim()},coverage:papers.map(newCoverage),rows:[]};
}

export async function compareSelected(options:{
  papers:readonly Paper[];api:Pick<IlluminateAPI["pdf"],"read">;index:ReadingIndex;job:ReadingJob;
  initial:Comparison;onUpdate:(r:Comparison)=>void;
}){
  const {papers,api,index,job,initial,onUpdate}=options;
  if(initial.coverage.length!==papers.length||initial.coverage.some((c,i)=>!samePaper(c.ref,papers[i])))
    throw new ReadingError("所选文献已变化，请重新开始。");
  const {plan}=initial;
  const report:Comparison={...initial,coverage:initial.coverage.map(c=>({...c})),rows:[...initial.rows],warning:undefined};
  const publish=()=>onUpdate({...report,coverage:report.coverage.map(c=>({...c})),rows:[...report.rows]});
  try{
    for(const [i,paper] of papers.entries()){
      job.signal.throwIfAborted();
      let c=report.coverage[i];
      // An explicit resume skips completed calls, including valid empty responses.
      if(!["error","waiting","cancelled","reading"].includes(c.state))continue;
      c.state="reading";c.reason=undefined;publish();
      job.progress("读取第 "+(i+1)+" / "+papers.length+" 篇");
      let blocks:Extract[];
      try{
        const doc=await index.load(paper,api,job.signal);
        job.signal.throwIfAborted();
        blocks=passageCandidates(c.ref,doc,i,plan.goal+" "+plan.fields.join(" "),plan.kind,16);
        c=sampled(c,doc,blocks);report.coverage[i]=c;
        if(!blocks.length){c.state="noMatch";c.reason="没有可读取的片段。";continue;}
      }catch(error){
        job.signal.throwIfAborted();
        c.state=error instanceof ReadingError?"blank":"error";c.reason=coverageReason(error);continue;
      }
      job.progress("提取第 "+(i+1)+" / "+papers.length+" 篇 · "+schemaLabels[plan.kind]);
      try{
        const raw=await job.ask(system,{focus:plan.goal,type:schemaLabels[plan.kind],
          fields:plan.fields,sources:groupInputs(blocks)},6700);
        job.signal.throwIfAborted();
        const {rows,rejected}=verifiedRows(parseReply(raw),blocks,plan.fields);
        report.rows.push(...rows);
        c.verified=rows.length;c.rejected=rejected;
        c.state=rows.length?rejected?"partial":"ready":"noMatch";
        if(!rows.length)c.reason=rejected?"返回内容中没有通过原文检查的数据。":"未在本次候选段落中提取到所选字段。";
      }catch(error){
        job.signal.throwIfAborted();
        c.state="error";
        c.reason=readError(error,"提取失败，请核对模型后重试。");
        report.warning=c.reason+" 已暂停后续请求。";
        break;
      }
      publish();
    }
  }catch(error){
    if(!job.signal.aborted)throw error;
    report.warning="已停止。成功提取的行和核对状态已保留。";
  }finally{
    for(const c of report.coverage)if(c.state==="waiting"||c.state==="reading")c.state="cancelled";
    publish();
  }
  return report;
}

/** Existing task-centre tables use the same review/export surface. */
export function fromDesk(rows:EvidenceRow[],papers:readonly Paper[]):Comparison{
  const byID=new Map(papers.map(p=>[p.id,p]));
  const selected=[...new Set(rows.map(r=>r.paper))].map(id=>byID.get(id));
  if(!rows.length||selected.some(p=>!p))throw new ReadingError("有来源已解除关联，请重新核对。");
  const result=openComparison(selected as Paper[],{kind:"reaction",fields:[...columns],goal:"任务中心条件对照"});
  for (const row of rows){
    const c=result.coverage.find(item=>item.ref.id===row.paper)!;
    if(!Number.isSafeInteger(row.page)||row.page<1||row.page>c.ref.pageCount||
       (row.doi&&c.ref.doi&&row.doi.toLowerCase()!==c.ref.doi.toLowerCase()))throw new ReadingError("页码或文献标识已变化。");
    if(!c.pages.includes(row.page))c.pages.push(row.page);
    c.state="ready";c.verified++;c.read=c.pages.length;c.passages++;
    result.rows.push({ref:c.ref,page:row.page,quote:row.quote,id:crypto.randomUUID(),
      original:Object.fromEntries(Object.entries(row.values).filter(([,v])=>typeof v==="string")),
      edits:{},verdict:"pending",note:""});
  }
  return result;
}
