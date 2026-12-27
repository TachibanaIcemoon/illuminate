import { shortcutMatches } from "../app/shortcuts";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { BrandMark } from "../components/BrandMark";
import { MarkdownText } from "../components/MarkdownText";
import { StudyCard } from "./StudyCard";
import { JourneySteps } from "./StudyJourney";
import { readComponents } from "./formulation";
import type { ResearchController } from "./useResearchConversations";
import { anonymizeText } from "../../shared/anonymize";
import {
  LITERATURE_DESIGN_HANDOFF_EVENT,
  buildMultiComponentFormulationBrief,
  consumeLiteratureDesignHandoff,
  type LiteratureDesignHandoffPayload,
} from "../../shared/literature/designHandoff";

interface GuideProps {
  projectID:string;
  controller:ResearchController;
  openThread(id:string):void;
  toolbarThreadID?:string;
  onPaper(id:string,threadID:string):void;
  onDownloads(tab:"settings"|undefined,threadID:string):void;
  onBind(id:string):void;
}

function summarizeHandoffSourceTitles(handoff:LiteratureDesignHandoffPayload):string[] {
  const titles:string[]=[];
  for(const row of handoff.extractedConditions){
    const paperTitle=row.paperTitle?.trim();
    if(!paperTitle)continue;
    const label=row.sourceRef?`${row.sourceRef} ${paperTitle}`:paperTitle;
    if(!titles.includes(label))titles.push(label);
  }
  if(!titles.length&&handoff.sourcePaperRefs.length)titles.push(handoff.sourcePaperRefs.join(", "));
  if(!titles.length&&handoff.title.trim())titles.push(handoff.title.trim());
  return titles;
}

function summarizeHandoffComponentsAndFactors(handoff:LiteratureDesignHandoffPayload,briefText:string):string {
  const req=handoff.designRequest??handoff.requestDraft;
  const parsedComponents=readComponents(briefText).map(c=>`${c.name}（${c.role}）`);
  const factorParts=(req?.factors??[]).map(f=>{
    const label=f.label.replace(/[（(]\s*待核定\s*[)）]/g,"").trim();
    if(f.kind==="continuous"&&f.min!==undefined&&f.max!==undefined){
      return `${label} ${f.min}–${f.max}${f.unit?` ${f.unit}`:""}`;
    }
    const levels=(f.levels??[]).map(String).filter(Boolean);
    return levels.length?`${label}: ${levels.join(" / ")}${f.unit?` ${f.unit}`:""}`:label;
  });
  const fixedParts=(req?.fixedConditions??[]).map(fc=>`${fc.label}: ${fc.value}${fc.unit?` ${fc.unit}`:""}`);
  return [
    parsedComponents.length?`识别组分：${parsedComponents.join("、")}`:"",
    factorParts.length?`考察因子：${factorParts.join(" · ")}`:"",
    fixedParts.length?`固定条件：${fixedParts.join(" · ")}`:"",
  ].filter(Boolean).join(" ｜ ");
}

export function ExperimentGuide({projectID,controller,openThread,toolbarThreadID,onBind,onPaper,onDownloads}:GuideProps) {
  const [handoff,setHandoff]=useState<LiteratureDesignHandoffPayload|null>(()=>consumeLiteratureDesignHandoff()??null);
  const [goal,setGoal]=useState(()=>handoff?buildMultiComponentFormulationBrief(handoff):"");
  const [error,setError]=useState("");
  const [creating,setCreating]=useState(false);
  const input=useRef<HTMLTextAreaElement>(null);
  const [chosen,setChosen]=useState<string|undefined>(()=>handoff ? undefined : (controller.selected?.projectID===projectID &&
    controller.selected.messages.some(m=>(!m.sourceProjectID||m.sourceProjectID===projectID)&&(m.study?.brief||m.study?.rounds)) ? controller.selectedID : undefined));
  const [recordID,setRecordID]=useState<string>();
  useEffect(()=>{
    const applyHandoff=(incoming:LiteratureDesignHandoffPayload)=>{
      setChosen(undefined);
      setRecordID(undefined);
      setError("");
      setHandoff(incoming);
      setGoal(buildMultiComponentFormulationBrief(incoming));
      requestAnimationFrame(()=>input.current?.focus());
    };
    const pending=consumeLiteratureDesignHandoff();
    if(pending)applyHandoff(pending);
    if(typeof window==="undefined")return;
    const onHandoffEvent=(event:Event)=>{
      const incoming=consumeLiteratureDesignHandoff()??(event as CustomEvent<LiteratureDesignHandoffPayload|undefined>).detail;
      if(incoming)applyHandoff(incoming);
    };
    window.addEventListener(LITERATURE_DESIGN_HANDOFF_EVENT,onHandoffEvent);
    return ()=>window.removeEventListener(LITERATURE_DESIGN_HANDOFF_EVENT,onHandoffEvent);
  },[projectID]);
  const threads=controller.conversations.filter(t=>t.projectID===projectID && t.messages.some(m=>(!m.sourceProjectID||m.sourceProjectID===projectID)&&(m.study?.brief||m.study?.rounds)));
  const thread=controller.conversations.find(t=>t.projectID===projectID && t.id===chosen);
  const records=thread?.messages.filter(m=>(!m.sourceProjectID||m.sourceProjectID===projectID)&&m.study && m.study.kind!=="search" && m.state==="complete")??[];
  const last=records.at(-1);
  const running=!!thread && thread.id===controller.busyConversationID;
  const writing=running && thread?.messages.at(-1)?.study && thread.messages.at(-1)?.study?.kind!=="search";
  const current=recordID ? records.find(m=>m.id===recordID) : writing?thread?.messages.at(-1):last;
  const title=thread?.title.replace(/^\/(?:design|experiment) /,"");
  const stage=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(stage.current)stage.current.scrollTop=0;
  },[current?.id,thread?.id]);
  const launch=async()=>{
    if(!goal.trim()||controller.busy||creating)return;
    setError("");setCreating(true);
    try{
      const id=await controller.create(projectID);
      setChosen(id);setRecordID(undefined);setHandoff(null);onBind(id);
      await controller.send(id,"/design "+goal.trim());
      setGoal("");
    }catch(cause){setError(cause instanceof Error?cause.message:"未能开始实验设计。");}
    finally{setCreating(false);}
  };
  return <div className="study-guide" data-testid="guided-design" ref={stage}>
    {(threads.length>0 || thread) && <div className="guide-selector">
      <select aria-label="本项目实验对话" value={thread?.id??""}
        onChange={e=>{
          const id=e.currentTarget.value;setChosen(id||undefined);setRecordID(undefined);setError("");
          if(id)onBind(id);else requestAnimationFrame(()=>input.current?.focus());
        }}>
        <option value="">新研究</option>
        {thread && !threads.includes(thread) && <option value={thread.id}>{anonymizeText(title||"正在研究")}</option>}
        {threads.map(t=><option key={t.id} value={t.id}>{anonymizeText(t.title)}</option>)}
      </select>
      {thread && <>
        {records.length>1 && <select aria-label="阶段记录" value={recordID??""} onChange={e=>setRecordID(e.currentTarget.value||undefined)}>
          <option value="">最新阶段</option>
          {records.map((m,i)=><option key={m.id} value={m.id}>{i+1} · {m.study?.rounds?.conclusion?"汇总":m.study?.rounds?"第 "+m.study.rounds.round+" 轮":m.study?.matrix?"首轮矩阵":m.study?.brief?"实验条件":"资料"}</option>)}
        </select>}
        {toolbarThreadID!==thread.id&&<button type="button" onClick={()=>openThread(thread.id)}><Icon name="chat" size={14}/>查看对话</button>}
        <button type="button" onClick={()=>{setChosen(undefined);setRecordID(undefined);setError("");requestAnimationFrame(()=>input.current?.focus());}}>
          <Icon name="plus" size={14}/>新研究</button>
      </>}
    </div>}
    {!thread && <div className="guide-start">
      <div className="guide-emblem"><Icon name="flask" size={25}/></div>
      <h2>从研究目标开始</h2>
      <p>先查文献并拟定条件。由你修改和确认后，再生成首轮矩阵。</p>
      {handoff && <section
        data-testid="design-literature-handoff-banner"
        role="region"
        aria-label="文献实验条件溯源横幅"
        style={{
          width:"100%",
          marginTop:18,
          marginBottom:-12,
          padding:"11px 14px",
          borderRadius:16,
          border:"1px solid color-mix(in srgb, var(--system-blue) 28%, var(--line))",
          background:"color-mix(in srgb, var(--system-blue-soft) 52%, var(--surface))",
          display:"flex",
          flexDirection:"column",
          gap:5,
          fontSize:12.5,
          lineHeight:1.5,
          boxSizing:"border-box",
        }}>
        <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:10}}>
          <strong style={{color:"var(--system-blue-strong)",fontSize:13}}>
            已从文献载入多组分实验条件草案 · {anonymizeText(handoff.title)}
          </strong>
          <button
            type="button"
            aria-label="关闭文献溯源横幅"
            onClick={()=>setHandoff(null)}
            style={{
              border:"none",
              background:"transparent",
              color:"var(--graphite)",
              cursor:"pointer",
              fontSize:16,
              lineHeight:1,
              padding:"2px 6px",
              borderRadius:6,
              flex:"none",
            }}>
            ×
          </button>
        </div>
        <div style={{color:"var(--ink)"}}>
          来源文献：{summarizeHandoffSourceTitles(handoff).map(t=>anonymizeText(t)).join("；")}
        </div>
        <div style={{color:"var(--graphite)",fontSize:12}}>
          {anonymizeText(summarizeHandoffComponentsAndFactors(handoff,goal)||handoff.provenanceNotice)}
        </div>
      </section>}
      <form onSubmit={event=>{event.preventDefault();void launch();}}>
        <textarea aria-label="研究目标" ref={input} value={goal} rows={4} maxLength={4000} onChange={e=>setGoal(e.currentTarget.value)}
          placeholder="写下反应体系、目标产物和限制条件。也可以只描述想研究的问题。"
          onKeyDown={e=>{
            if(shortcutMatches("send",e.nativeEvent,true)){e.preventDefault();void launch();}
          }}/>
        <div>
          <span />
          <button className="button primary-button" type="submit" disabled={!goal.trim()||controller.busy||creating||!controller.ready}>
            <Icon name="search" size={15}/>检索文献并拟定条件
          </button>
        </div>
      </form>
      <JourneySteps step={0}/>
    </div>}
    {thread && <article className="guide-record">
      {thread.messages.at(-1)?.state==="failed"&&!running&&<p role="alert">
        {anonymizeText(thread.messages.at(-1)?.issue||"本次请求未完成，已保留上一阶段。")}</p>}
      {running&&<div className="guide-progress" role="status">
        <BrandMark variant="status-pill" message={controller.status||"正在分析"}/>
        <button className="button secondary-button compact-button" type="button" onClick={()=>void controller.stop()}>停止</button>
      </div>}
      {current && <>
        <MarkdownText text={current.content}/>
        <StudyCard full key={current.id} message={current} thread={thread} controller={controller}
          onOpenPaper={id=>onPaper(id,thread.id)} onDownloads={tab=>onDownloads(tab,thread.id)}
          onSave={thread.mode==="workspace"?()=>controller.saveStudy(thread.id,current.id):undefined}
          onContinue={current===last&&!controller.busy&&!thread.draft ? value=>{controller.updateDraft(thread.id,value);openThread(thread.id);} : undefined}/>
      </>}
      {!current&&!running&&thread.messages.at(-1)?.state!=="failed"&&<p>研究已暂停。可回到对话继续。</p>}
    </article>}
    {(error||controller.error)&&<p role="alert">{error||controller.error}</p>}
  </div>;
}
