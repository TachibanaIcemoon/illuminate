import {FeedbackCopy} from "../components/FeedbackCopy";
import {useEffect,useRef,useState} from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { downloadText } from "../utils/download";
import { inspectLinks } from "./linkRevision";
import { reportTopic, stageReport } from "./stageReport";
import { compareRounds } from "./roundComparison";
import type { ResearchController } from "./useResearchConversations";
import type { ResearchConversation, ResearchMessage } from "./types";
import { measuredText,metricLabel } from "./studyProgress";
import { useBatchRevisions } from "./useBatchRevisions";
import "./reportPreview.css";

interface Props {
  thread:ResearchConversation;
  message:ResearchMessage;
  controller:ResearchController;
}

export function RoundComparison({thread,message,excluded}:{thread:ResearchConversation;message:ResearchMessage;excluded?:Set<string>}){
  const topic=reportTopic(thread,message);
  if(!topic)return null;
  const list=compareRounds(topic,excluded);
  if(list.length<2)return null;
  return <details className="round-comparison" open={!!message.study?.rounds?.conclusion}>
    <summary>各轮比较 · {list.length} 轮</summary>
    <div className="study-table"><table>
      <thead><tr><th>轮次</th><th>有效 / 计划</th><th>本轮最佳实测</th><th>较上轮最佳</th></tr></thead>
      <tbody>{list.map(r=><tr key={r.round}>
        <th>第 {r.round} 轮<small>{metricLabel(r.objectives)}</small></th>
        <td>{r.count} / {r.ids.length}<small>{r.basis}</small></td>
        <td>{r.best?<>{r.best.id}{r.ties>1&&" · "+r.ties+" 组并列"}<small>{measuredText(r.best,r.objectives)}</small></>:"—"}</td>
        <td data-comparable={r.comparable}>{r.change}</td>
      </tr>)}</tbody>
    </table></div>
    <small>按条件首次出现的轮次统计。未测候选与待复核的历史数据不进入比较。</small>
  </details>;
}
export function ExportStudyButton(props:Props){
  const [show,setShow]=useState(false);
  const final=!!props.message.study?.rounds?.conclusion;
  return <>
    <button type="button" className="button secondary-button report-open" onClick={()=>setShow(true)}>{final?"导出阶段报告":"导出记录"}</button>
    {show&&createPortal(<ReportPreview {...props} close={()=>setShow(false)}/>,document.body)}
  </>;
}

function ReportPreview({thread,message,controller,close}:Props&{close():void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [approval,setApproval]=useState("");
  const [plain,setPlain]=useState(false);
  const [omitQuotes,setOmitQuotes]=useState(false);
  const [hideSamples,setHideSamples]=useState(false);
  const [busy,setBusy]=useState(false);
  const [issue,setIssue]=useState("");
  const topic=reportTopic(thread,message);
  const history=useBatchRevisions(controller.hplc,topic?.rounds);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const papers=controller.desk.papers(thread.projectID);
  const markdown=topic?stageReport(topic,{papers,status:history.status,omitQuotes,hideSamples}):"";
  const permitted=!!topic&&!topic.detached&&!!markdown&&!history.loading;
  const confirm=async()=>{
    if(busy||!topic||!permitted||approval!==markdown)return;
    setBusy(true);setIssue("");
    try{
      const status=await inspectLinks(controller.hplc,topic.rounds);
      if(!ref.current?.open)return;
      const latest=controller.currentTopic(thread.id,thread.projectID,message.id);
      const checked=stageReport(latest,{papers:controller.desk.papers(thread.projectID),status,omitQuotes,hideSamples});
      if(checked!==markdown){
        history.refresh();setApproval("");setIssue("来源或条件已变化，请重新核对预览。");return;
      }
      downloadText(topic.rounds?.conclusion?"阶段报告.md":"研究记录.md",checked);
      close();
    }catch(e){setIssue(e instanceof Error?e.message:"无法导出报告。");}
    finally{setBusy(false);}
  };
  return <dialog className="report-preview" ref={ref} onCancel={close} aria-label="报告分享预览">
    <header><h2>{topic?.rounds?.conclusion?"阶段报告":"研究记录"} · 分享预览</h2>
      <button className="icon-button" aria-label="关闭报告预览" onClick={close}><Icon name="close" size={16}/></button>
    </header>
    <div className="report-options">
      <label><input type="checkbox" checked={omitQuotes} disabled={busy} onChange={e=>{setApproval("");setOmitQuotes(e.target.checked);}}/>省略原文摘录</label>
      <label><input type="checkbox" checked={hideSamples} disabled={busy} onChange={e=>{setApproval("");setHideSamples(e.target.checked);}}/>隐藏来源样品名</label>
      <button className="button secondary-button compact-button" onClick={()=>setPlain(!plain)}>{plain?"阅读视图":"Markdown 原文"}</button>
    </div>
    <section className="report-paper">
      {history.loading?<p role="status">正在核对历史修订…</p>:!permitted?<p role="alert">记录已移动或缺少有效计划关联，请在原项目核对。</p>:
        plain?<pre>{markdown}</pre>:<MarkdownText text={markdown}/>}
    </section>
    <footer>
      <small>已过滤常见路径、账号和密钥格式。请核对实验内容及可公开范围，导出只保存到本机。</small>
      {issue&&<div role="alert">{issue}<FeedbackCopy area="share" phase="export" problem={issue}/></div>}
      <div><label><input type="checkbox" checked={!!approval&&approval===markdown} disabled={!permitted||busy}
        onChange={e=>setApproval(e.currentTarget.checked?markdown:"")}/>我已核对本次导出内容</label>
        <button type="button" className="button secondary-button" onClick={close}>取消</button>
        <button type="button" className="button primary-button" disabled={!permitted||busy||approval!==markdown}
          onClick={()=>void confirm()}><Icon name="download" size={14}/>确认导出 Markdown</button>
      </div>
    </footer>
  </dialog>;
}
