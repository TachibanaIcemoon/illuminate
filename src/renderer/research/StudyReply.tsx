import {useState} from "react";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { anonymizeText } from "../../shared/anonymize";
import { describeProgress, reportedFailures, selectionEvent } from "./studyInsights";
import { resolveStudy, topicKey, type StudyPointer } from "./studyProgress";
import type { ResearchController } from "./useResearchConversations";
import type { ResearchConversation, ResearchMessage } from "./types";

export function StudyReply({message,thread,controller}:{message:ResearchMessage;thread:ResearchConversation;controller:ResearchController}){
  const query=message.studyQuery;
  const [selected,setSelected]=useState<{ref:StudyPointer;answer:string}>();
  const [pending,setPending]=useState(false);
  const [problem,setProblem]=useState("");
  if(!query)return null;
  if(thread.projectID!==query.projectID||message.sourceProjectID&&message.sourceProjectID!==query.projectID)
    return <p role="note">这条答复属于原项目，当前项目不能引用。</p>;
  const many=query.targets.length>1;
  const source=many?selected?.ref:query.targets[0];
  const lookup=(ref:StudyPointer)=>{
    try{
      if(ref.projectID!==thread.projectID)return;
      return resolveStudy(controller.conversations,ref).topic;
    }catch{return;}
  };
  const choose=async(ref:StudyPointer)=>{
    const topic=lookup(ref);
    if(!topic){setProblem("来源已移动、归档或失效。");return;}
    setPending(true);setProblem("");
    try{
      const answer=await describeProgress(topic,query.question,controller.hplc);
      setSelected({ref:topic.pointer,answer});
    }catch{setProblem("暂时无法核对来源，请返回原项目。");}
    finally{setPending(false);}
  };
  const open=(ref:StudyPointer)=>{
    try{controller.resumeStudy(ref);}
    catch(e){setProblem(e instanceof Error?e.message:"无法打开此来源。");}
  };
  const active=source?lookup(source):undefined;
  const decision=active&&query.question.why?selectionEvent(active,query.question.run):undefined;
  const failure=active&&query.question.failure?reportedFailures(active).at(-1):undefined;
  return <section className="study-reply" aria-label="项目记录答复">
    {(!source||many||active)&&<MarkdownText text={anonymizeText(message.content)}/>}
    {many&&<div className="study-choices">
      {query.targets.map((ref,i)=>{
        const topic=lookup(ref);
        return <button type="button" disabled={!topic||pending} key={topicKey(ref)}
          aria-pressed={!!selected&&topicKey(ref)===topicKey(selected.ref)} onClick={()=>void choose(ref)}>
          <b>{i+1} · {topic?anonymizeText(topic.title):"原记录已不可用"}</b>
          {topic&&<small>{topic.branch?"分支 · ":""}第 {topic.round} 轮 · {new Date(topic.messages[0].createdAt).toLocaleString("zh-CN")}</small>}
        </button>;
      })}
    </div>}
    {pending&&<small role="status">正在核对来源…</small>}
    {source&&!active&&<p role="alert">原对话已经移动、归档或失效，请在原项目核对。</p>}
    {selected&&active&&<MarkdownText text={anonymizeText(selected.answer)}/>}
    {active&&source&&<div className="journey-buttons">
      <button type="button" className="button secondary-button compact-button" onClick={()=>open(source)}>
        <Icon name="history" size={14}/>查看来源</button>
      {decision&&decision.id!==source.messageID&&<button type="button" className="button secondary-button compact-button"
        onClick={()=>open({...source,messageID:decision.id})}>选点记录</button>}
      {failure&&failure.message!==source.messageID&&<button type="button" className="button secondary-button compact-button"
        onClick={()=>open({...source,messageID:failure.message})}>失败记录</button>}
      {!active.historical&&!active.rounds?.conclusion&&
        <button type="button" className="button primary-button compact-button" onClick={()=>open(active.pointer)}>继续本轮<Icon name="arrow-right" size={14}/></button>}
      {active.pointer.messageID!==source.messageID&&<small>此后有更新</small>}
    </div>}
    {problem&&<p role="alert">{problem}</p>}
  </section>;
}
