import { useState } from "react";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import type { EvidenceRow } from "../desk/domain";
import { conditionFields, conditionLabel, optionsFor, sourcePaper, type ConditionChoice, type ConditionCitation, type ConditionField } from "./conditionEvidence";
import { projectTopics, topicKey, type StudyPointer } from "./studyProgress";
import type { ResearchController } from "./useResearchConversations";
import "./conditions.css";

interface ReviewedRows {
  suggested:Partial<Record<ConditionField,string>>[];
  apply:(target:StudyPointer,choices:ConditionChoice[])=>Promise<void>;
  onPending:(pending:boolean)=>void;
}
type PickerProps={controller:ResearchController;projectID:string;rows:EvidenceRow[]}&
  ({reviewed?:undefined;jobID:string;index:number}|{reviewed:ReviewedRows});

export function ChooseConditions(props:PickerProps){
  const {controller,projectID,rows,reviewed}=props;
  const [open,setOpen]=useState(!!reviewed);
  const [key,setKey]=useState("");
  const [choices,setChoices]=useState<ConditionChoice[]>([]);
  const [agreed,setAgreed]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const topics=projectTopics(controller.conversations.filter(t=>t.mode==="workspace"),projectID)
    .filter(t=>t.draft&&!t.historical);
  const target=key?topics.find(t=>topicKey(t.pointer)===key):topics.length===1?topics[0]:undefined;
  const papers=controller.desk.papers(projectID);
  const fields=conditionFields.map(field=>({field,...optionsFor(rows,field)})).filter(t=>t.choices.length);
  if(!fields.length)return <small>没有可引用的条件字段。文献产率仅供核对。</small>;
  const replace=(field:ConditionField,choice?:ConditionChoice)=>{
    const keep=choices.filter(c=>c.field!==field);
    setChoices(choice?[...keep,choice]:keep);setAgreed(false);setError("");
  };
  const submit=async()=>{
    if(!target||!choices.length||pending||!agreed)return;
    setError("");setPending(true);reviewed?.onPending(true);
    try{
      if(reviewed)await reviewed.apply(target.pointer,choices);
      else{
        await controller.attachConditions(target.pointer,props.jobID,props.index,choices);
        controller.desk.close();
      }
    }catch(e){setError(e instanceof Error?e.message:"未能关联文献条件。");}
    finally{setPending(false);reviewed?.onPending(false);}
  };
  return <section className="condition-picker">
    {!reviewed&&<button type="button" className="condition-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <Icon name="note" size={15}/>引用到条件草案
      {fields.some(f=>f.conflict)&&<span>有不同取值</span>}<Icon name="chevron" size={13}/>
    </button>}
    {open&&(!topics.length?<p>本项目没有可编辑的待确认草案。可先在可读写对话中提出研究目标，再返回这里选择来源。</p>:<>
      <label>待确认课题
        <select aria-label="选择条件草案" value={target?topicKey(target.pointer):""} disabled={pending}
          onChange={e=>{setKey(e.target.value);setAgreed(false);setError("");}}>
          <option value="">选择课题</option>
          {topics.map((t,i)=><option key={topicKey(t.pointer)} value={topicKey(t.pointer)}>
            {i+1} · {anonymizeText(t.title.slice(0,68))}{t.title.startsWith(t.threadTitle)?"":" · "+anonymizeText(t.threadTitle.slice(0,36))}
          </option>)}
        </select>
      </label>
      <small>逐项选择参考值。再次点击可取消选择。同名字段将替换之前的引用，正文与筛选范围保留。文献产率不会计入实测。</small>
      {fields.map(({field,conflict,choices:options})=>{
        const active=choices.find(c=>c.field===field);
        const chosen=active&&rows[active.row];
        return <fieldset key={field} disabled={pending}>
          <legend>{field} {conflict&&<small>不同来源的取值有差异</small>}</legend>
          <div className="condition-options">
            {options.map(({row,value,source})=>{
              const available=!!sourcePaper(papers,source);
              const proposal=reviewed?.suggested[row]?.[field]??value;
              return <button type="button" key={row} disabled={!available} data-field={field}
                aria-pressed={active?.row===row} title={anonymizeText(source.quote)}
                onClick={()=>replace(field,active?.row===row?undefined:{row,field,value:proposal})}>
                <b>{anonymizeText(proposal)}</b>
                {proposal!==value&&<small>原值 {anonymizeText(value)} · 人工更正</small>}
                <small>{available?anonymizeText(source.title)+" · 第 "+source.page+" 页":"原文已解除关联或页码失效"}</small>
              </button>;
            })}
          </div>
          {active&&chosen&&<>
            <blockquote>{anonymizeText(chosen.quote)}</blockquote>
            <label>采用值<input type="text" value={active.value} maxLength={200} aria-label={field+"采用值"}
              onChange={e=>replace(field,{...active,value:e.target.value})}/>
              <button type="button" onClick={()=>replace(field)}>暂不采用</button>
            </label>
          </>}
        </fieldset>;
      })}
      <label><input type="checkbox" aria-label="已核对文献条件" checked={agreed} disabled={pending||!choices.length}
        onChange={e=>setAgreed(e.target.checked)}/>已核对原句、单位和实验归属。多篇文献的组合仍需验证。</label>
      {error&&<p className="desk-issue" role="alert">{error}</p>}
      <button type="button" className="desk-primary" disabled={!target||pending||!agreed||controller.busy||
        !choices.length||choices.some(c=>!c.value.trim())} onClick={()=>void submit()}>
        {pending?"正在核对来源…":<>带入 {choices.length} 项并查看草案</>}
      </button>
    </>)}
  </section>;
}

export function CitedConditions({references,threadID,projectID,controller,change}:{
  references:ConditionCitation[];threadID:string;projectID:string;controller:ResearchController;
  change?:(items:ConditionCitation[])=>void;
}){
  const [error,setError]=useState("");
  const papers=controller.desk.papers(projectID);
  if(!references.length)return null;
  return <section className="cited-conditions" aria-label="采用的文献条件">
    <div className="journey-heading"><strong>文献参考条件 · {references.length}</strong>
      <small>考察项按已填范围变化</small></div>
    {references.map(c=>{
      const available=!!sourcePaper(papers,c);
      return <div key={c.field} className="citation-line">
        <div className="citation-value"><b>{c.field}</b>
          {change?<input aria-label={"调整文献"+c.field} type="text" value={c.value} maxLength={200}
            onChange={e=>change(references.map(r=>r.field===c.field?{...r,value:e.target.value}:r))}/>:<span>{anonymizeText(c.value)}</span>}
          <small>{conditionLabel(c)}{c.original!==c.value&&" · 原值 "+anonymizeText(c.original)}</small>
          {change&&<button type="button" onClick={()=>change(references.filter(r=>r.field!==c.field))}>移除</button>}
        </div>
        <details>
          <summary>{anonymizeText(c.title)} · 第 {c.page} 页</summary>
          <blockquote>{anonymizeText(c.quote)}</blockquote>
          {c.doi&&<small>DOI {c.doi}</small>}
          <button type="button" disabled={!available} onClick={()=>{
            try{controller.openConditionSource(threadID,c);}catch(e){setError(e instanceof Error?e.message:"原文无法打开");}
          }}>查看原文 ↗</button>
        </details>
        {!available&&<p className="journey-tip">原文已解除关联或页码失效，保留当时的摘录。</p>}
      </div>;
    })}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
