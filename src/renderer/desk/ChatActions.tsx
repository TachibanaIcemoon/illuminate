import {usePersonal} from "../personal/context";
import {isPrivate} from "../personal/definitions";
import {RunCard} from "./HarnessPanel";
import {FeedbackCopy} from "../components/FeedbackCopy";
import {useContext,useMemo,useRef,useState} from "react";
import { ContextWindow } from "../ai/ContextWindow";
import { resolveContinuation, traceSummary } from "./continuity";
import { accessibleReceipts } from "./receipts";
import {Icon} from "../components/Icon";
import type {ResearchController} from "../research/useResearchConversations";
import type {ResearchConversation} from "../research/types";
import {contextDigest,currentMessages} from "./domain";

interface Props {
  controller:ResearchController;
  thread:ResearchConversation;
  run:(fn:()=>Promise<unknown>)=>Promise<void>;
}
export function ConversationContextButton({controller,thread,run}:Props){
  const view=useRef<HTMLDialogElement>(null);
  const [visible,setVisible]=useState(false);
  const size=useContext(ContextWindow);
  const messages=currentMessages(thread);
  const stats=messages.findLast(m=>m.contextStats)?.contextStats;
  const count=stats?.input;
  const query=messages.findLast(m=>m.role==="user"&&!m.contextExcluded)?.content??"";
  const data=useMemo(()=>{
    if(!visible)return;
    const digest=contextDigest(currentMessages(thread),query,Math.floor(size*.55));
    const recent=traceSummary(digest.recent,query,1800,digest.compressed).trace
      .filter(row=>!["助手摘录，待核实","用户提问"].includes(row.label));
    return {digest,recent};
  },[visible,thread,query,size]);
  const resumed=visible?resolveContinuation(thread,controller.conversations,"",controller.desk.book(thread.projectID)?.recall??false):undefined;
  const linked=messages.some(m=>m.continuity);
  const digest=data?.digest;
  const receipts=visible?accessibleReceipts(messages):[];
  const locate=(id:string)=>{
    view.current?.close();
    const targets=Array.from(document.querySelectorAll<HTMLElement>("article[data-record-id]"));
    const row=targets.find(node=>node.dataset.recordId===id && node.getClientRects().length);
    if(!row)return;
    const motion=matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({block:"center",behavior:motion?"instant":"smooth"});
    if(!motion)row.animate([{background:"var(--accent-soft, #e2f0ff)"},{background:"transparent"}],{duration:1600});
  };
  return <>
    <button type="button" className="desk-link" title="管理对话上下文" aria-label="管理对话上下文"
      onClick={()=>{setVisible(true);view.current?.showModal();}}>
      <Icon name="history" size={15}/>{count ? (count>=1000?(count/1000).toFixed(1)+"k":count) : "上下文"}
    </button>
    <dialog ref={view} className="desk-panel desk-context" aria-label="对话上下文" onClose={()=>setVisible(false)}>
      {visible && digest && <div className="desk-body">
        <div className="desk-row"><h3>对话上下文</h3><button type="button" aria-label="返回对话" className="desk-end" onClick={()=>view.current?.close()}><Icon name="close" size={16}/></button></div>
        <section className="context-meter">
          <div className="desk-row"><b>{stats?"最近一次对话请求":"对话摘录"}</b>
            <span className="desk-end">约 {(count??digest.tokens).toLocaleString()} / {(stats?.window??size).toLocaleString()} tokens</span>
          </div>
          <progress aria-label="输入预算占用" max={stats?.window??size} value={count??digest.tokens}/>
          <small>{stats?"含提问、工具与资料 · 已为回复预留约 "+stats.output.toLocaleString()+" tokens":"实际请求还会包含提问、工具和绑定资料。"}</small>
        </section>
        <div className="context-counts">
          <span><b>{digest.recent.length}</b>近期消息</span>
          <span><b>{digest.compressed}</b>已压缩</span>
          <span><b>{receipts.length}</b>可复查回执</span>
        </div>
        {linked && <section className="context-linked">
          <div className="desk-row"><b>{resumed?"接续 · "+resumed.source.title:"接续来源已停用或不可用"}</b>
            <button type="button" className="desk-end" disabled={controller.busy} onClick={()=>void run(()=>controller.detachContext(thread.id))}>断开接续</button></div>
          {resumed && <details><summary>查看接续摘要</summary><pre>{resumed.summary}</pre></details>}
        </section>}
        {!!(digest.trace.length || data.recent.length) && <details className="context-records" open>
          <summary>研究记录 · 点击定位原消息</summary>
          {[...data.recent.slice().reverse(),...digest.trace.slice().reverse()].slice(0,64).map((item,i)=>
            <button type="button" key={item.messageID+i} onClick={()=>locate(item.messageID)}>
              <b>{item.label}</b><span>{item.detail}</span>
            </button>)}
        </details>}
        {!!receipts.length && <details className="context-records">
          <summary>工具回执</summary>
          {receipts.slice().reverse().map(({tool,message})=>
            <button type="button" key={tool.id} onClick={()=>locate(message.id)}>
              <b>{tool.title}</b><span>{(tool.originalLength??tool.result.length).toLocaleString()} 字符 · {new Date(message.createdAt).toLocaleString()}</span>
            </button>)}
        </details>}
        <small>清空后不再引用此前消息、回执和关联资料。原对话与项目记忆会保留。</small>
        <div className="desk-row"><button type="button" onClick={()=>{view.current?.close();controller.desk.open(thread.projectID,"memory");}}>管理项目记忆</button>
          <button type="button" className="desk-end desk-primary" disabled={controller.busy||(!messages.length&&!thread.context)}
            onClick={()=>void run(async()=>{await controller.clearContext(thread.id);view.current?.close();})}>清空上下文</button></div>
      </div>}
    </dialog>
  </>;
}

export function MessageActions({controller,thread,index,run,onFork}:Props&{index:number;onFork?:(id:string)=>void}){
  const [copied,setCopied]=useState(false);
  const personal=usePersonal();
  const m=thread.messages[index];
  const prev=thread.messages[index-1];
  const other=!!m.sourceProjectID&&m.sourceProjectID!==thread.projectID;
  const editable=m.role==="user";
  const retry=!editable&&!m.jobID&&prev?.role==="user";
  const needsReview=!!(m.tools?.length||m.study||m.outputs?.length||m.researchRun||m.drawing||
    m.skillID||m.jobID||m.hplcBatchResult||m.citationNetwork||prev?.attached||prev?.content.match(/@["']|^\/|附件|文件|终端|下载|保存|记住|删除|写入/));
  const fork=(action:"branch"|"edit"|"retry")=>void run(async()=>{
    if(action==="retry"&&!needsReview&&!confirm("将在新分支中重新发送这个问题，可能产生模型费用。原对话会保留。"))return;
    const id=await controller.fork(thread.id,index,action);
    onFork?.(id);
    if(action==="retry"&&!needsReview)await controller.send(id,prev.content);
    else requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>(onFork?".workspace-ai-dock-composer-form textarea":".conversation-composer textarea")?.focus());
  });
  return <div className="desk-message-row">
    {m.continuity&&!other&&index>=(thread.contextStart??0)&&!thread.messages.slice(thread.contextStart??0,index).some(other=>other.continuity?.threadID===m.continuity?.threadID)&&
      controller.conversations.some(t=>t.id===m.continuity!.threadID&&t.projectID===thread.projectID)&&
      <button type="button" className="desk-link" onClick={()=>{
        const id=m.continuity!.threadID;controller.select(id);onFork?.(id);
      }}>接续来源 · {controller.conversations.find(t=>t.id===m.continuity!.threadID)?.title} ↗</button>}
    {!other&&index>=(thread.contextStart??0)&&m.tools?.map(tool=>{
      if(tool.tool!=="read_tool_result"||tool.state!=="complete")return null;
      try{
        const {title,page}=JSON.parse(tool.result);
        return Number.isSafeInteger(page)&&page>0&&typeof title==="string"?
          <button type="button" key={tool.id} className="desk-link" title={title}
            onClick={()=>void run(async()=>controller.openReceiptPage(thread.id,tool.id))}>
            <Icon name="book" size={14}/>原文第 {page} 页 ↗
          </button>:null;
      }catch{return null;}
    })}
    {m.issue&&!other&&m.state==="failed"&&<FeedbackCopy area="chat" phase={m.tools?.length?"tool":"answer"} problem={m.issue}/>}
    {m.jobID&&!other&&<RunCard desk={controller.desk} project={thread.projectID} id={m.jobID}/>}
    {m.usage&&<small title={"输入 "+m.usage.input+" · 输出 "+m.usage.output}>{m.usage.estimated?"约 ":""}{(m.usage.input+m.usage.output).toLocaleString()} tokens</small>}
    <div className="desk-actions">
      {m.content&&<button type="button" aria-label="复制消息" title="复制消息" onClick={()=>void run(async()=>{
        await navigator.clipboard.writeText(m.content);setCopied(true);setTimeout(()=>setCopied(false),1500);
      })}><Icon name={copied?"check":"copy"} size={14}/></button>}
      {!other&&<>
        {editable&&personal?.projectID===thread.projectID&&!m.attached&&!!m.content&&!isPrivate(m.content)&&m.content.length<=2400&&
          <button type="button" onClick={()=>personal.create(m.content)} title="保存为工具" aria-label="保存为工具"><Icon name="grid" size={14}/></button>}
        {editable&&<button type="button" disabled={controller.busy} onClick={()=>fork("edit")} title="在新分支中编辑提问" aria-label="编辑提问"><Icon name="compose" size={14}/></button>}
        {retry&&<button type="button" disabled={controller.busy} onClick={()=>fork("retry")} title={needsReview?"在新分支中核对再发送，附件需重新添加":"在新分支中重新生成"} aria-label="重新生成"><Icon name="refresh" size={14}/>{needsReview?"核对后重试":""}</button>}
        <button type="button" disabled={controller.busy} onClick={()=>fork("branch")} aria-label="从这里分支" title="从这里分支"><Icon name="network" size={14}/></button>
      </>}
    </div>
  </div>;
}
