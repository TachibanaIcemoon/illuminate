import {useBatchRevisions} from "./useBatchRevisions";
import { useMemo, useState } from "react";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import type { ResearchController } from "./useResearchConversations";
import { metricLabel, nextAction, projectTopics, topicKey, type StudyTopic, type StudyPointer } from "./studyProgress";
import "./progress.css";

export function ProjectProgress({controller,projectID}:{controller:ResearchController;projectID:string}) {
  const topics=useMemo(()=>projectTopics(controller.conversations,projectID),[controller.conversations,projectID]);
  const [choice,setChoice]=useState("");
  const selected=choice?topics.find(t=>topicKey(t.pointer)===choice):topics.length===1?topics[0]:undefined;
  const [issue,setIssue]=useState("");
  const go=(ref:StudyPointer)=>{
    try{controller.resumeStudy(ref);}
    catch(e){setIssue(e instanceof Error?e.message:"原记录已不可用。");}
  };
  if(!controller.ready)return null;
  if(!topics.length&&!choice)return null;
  return <section aria-label="研究进展" className="project-progress">
    <div className="progress-heading">
      <Icon name="flask" size={17}/><strong>研究进展</strong>
      {(topics.length>1||choice!==""&&!selected)&&<select aria-label="选择研究课题" value={selected?choice:""}
        onChange={e=>{setChoice(e.currentTarget.value);setIssue("");}}>
        <option value="">选择课题 · {topics.length}</option>
        {topics.map((topic,i)=><option key={topicKey(topic.pointer)} value={topicKey(topic.pointer)}>
          {i+1} · {topic.branch?"分支 · ":""}{anonymizeText(topic.title.slice(0,65))} · 第 {topic.round} 轮
        </option>)}
      </select>}
    </div>
    {selected?<TopicSummary key={topicKey(selected.pointer)} topic={selected} go={go} controller={controller}/>:
      <p className="progress-hint">{choice?"原对话已移走、删除或不再可用。":"此项目有多项研究。选择课题后查看记录。"}</p>}
    {issue&&<p className="progress-issue" role="alert">{issue}</p>}
  </section>;
}

function TopicSummary({topic,go,controller}:{topic:StudyTopic;go(ref:StudyPointer):void;controller:ResearchController}) {
  const {rows,measured,pending,timeline,pointer,unresolved}=topic;
  const {status,loading}=useBatchRevisions(controller.hplc,topic.rounds);
  const changed=status?.issues.length??0;
  return <>
    <div className="progress-main">
      <div className="progress-summary">
        <h3 title={anonymizeText(topic.title)}>{anonymizeText(topic.title)}</h3>
        <div className="progress-stats">
          <span>第 {topic.round} 轮</span>
          <span>{measured.length?"已回填 "+measured.length+" / "+rows.length:"尚无实测"}</span>
          {pending.length>0&&<span>待回填 {pending.length}</span>}
          <span data-warning={unresolved.length+changed>0}>{loading?"核对来源中…":"待核对 "+(unresolved.length+changed)}</span>
        </div>
        {!!rows.length&&<progress value={measured.length} max={rows.length} aria-label="实验回填进度"/>}
        <p className="progress-hint">{topic.branch?"分支 · ":""}{metricLabel(topic.objectives)} · {changed?"先核对 HPLC 历史修订":nextAction(topic)}</p>
      </div>
      <button type="button" className="button primary-button progress-continue" onClick={()=>go(pointer)}>
        {topic.historical||topic.rounds?.conclusion?"查看记录":topic.draft?"继续草案":"继续本轮"}<Icon name="arrow-right" size={14}/>
      </button>
    </div>
    {unresolved.length>0&&<details className="progress-issue"><summary>待核对事项 · {unresolved.length}</summary>
      <ul>{unresolved.map(item=><li key={item}>{anonymizeText(item)}</li>)}</ul></details>}
    {timeline.length>0&&<details className="study-timeline">
      <summary>实验时间线 · {timeline.length}</summary>
      <ol>{timeline.map((event,i)=><li key={event.messageID+":"+i}>
        <button type="button" onClick={()=>go({...pointer,messageID:event.messageID})}>
          <time>{new Date(event.time).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}</time>
          <b>第 {event.round} 轮 · {event.kind}</b>
          <span>{anonymizeText(event.text)}</span>
          <Icon name="arrow-right" size={13}/>
        </button>
      </li>)}</ol>
    </details>}
  </>;
}
