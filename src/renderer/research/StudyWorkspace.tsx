import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { StudyCard } from "./StudyCard";
import { MarkdownText } from "../components/MarkdownText";
import type { ResearchConversation } from "./types";
import type { ResearchController } from "./useResearchConversations";

export function StudyWorkspace({ thread, messageID, controller, onReturn, onPaper, onDownloads, onContinue }: {
  thread?: ResearchConversation; messageID:string; controller:ResearchController;
  onReturn:()=>void; onPaper:(id:string)=>void; onDownloads:(tab?:"settings")=>void; onContinue:(value:string)=>void;
}) {
  const messages=thread?.messages.filter(m=>(!m.sourceProjectID||m.sourceProjectID===thread.projectID)&&m.study && m.state==="complete") ?? [];
  const [selected,setSelected]=useState(messageID);
  const [follow,setFollow]=useState(()=>messages.at(-1)?.id===messageID);
  useEffect(()=>{setSelected(messageID);setFollow(messages.at(-1)?.id===messageID)},[messageID]);
  const latest=messages.at(-1);
  const message=follow ? latest : messages.find(m=>m.id===selected);
  const study=message?.study;
  const next = (draft:string) => {setFollow(true);onContinue(draft);};
  const heading=thread?.title.replace(/^(?:不联网|离线|仅本地)[。，, ]*/,"").split(/[。！\n]/)[0];
  return <section className="research-result" aria-label="研究详情">
    <header><button type="button" className="result-back" onClick={onReturn}><Icon name="chevron" size={16} />返回对话</button>
      <select value={message?.id ?? ""} aria-label="研究记录" onChange={e=>{setSelected(e.currentTarget.value);setFollow(false)}}>
        {messages.map((m,i)=><option key={m.id} value={m.id}>
          {i+1} · {m.study?.kind==="search"?"文献检索":m.study?.kind==="study"?"研究方案":m.study?.rounds?.conclusion?"阶段报告":m.study?.rounds?"实验结果":"批次复核"} · {new Date(m.createdAt).toLocaleTimeString("zh-CN")}
        </option>)}
      </select>
      {latest && message!==latest && <button type="button" className="button secondary-button" onClick={()=>setFollow(true)}>查看最新</button>}
    </header>
    {message && thread && study ? <div className="research-result-scroll" key={message.id}>
      <article>
        <p className="research-result-caption">{study.kind==="search"?"文献检索":study.kind==="study"?"研究方案":"结果分析"} · {message.model ?? "计算记录"}</p>
        <h1>{heading}</h1>
        <MarkdownText text={message.content}/>
        {controller.busyConversationID===thread.id && <div className="guide-progress" role="status"><span className="operation-spinner"/>{controller.status}</div>}
        <StudyCard full message={message} thread={thread} controller={controller} onOpenPaper={onPaper} onDownloads={onDownloads}
          onSave={thread.mode==="workspace" ? ()=>controller.saveStudy(thread.id,message.id) : undefined}
          onContinue={message===latest && !thread.draft && !controller.busy ? next : undefined}/>
      </article>
    </div> : <p>当前记录已不可用，请返回对话。</p>}
  </section>;
}
