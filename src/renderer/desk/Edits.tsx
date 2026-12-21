import type {RecentTextEdit} from "../../shared/localWorkspace";
import {anonymizeText,getBlindReviewState,subscribeBlindReviewState} from "../../shared/anonymize";
import {useState,useEffect,useSyncExternalStore} from "react";
import type {ResearchDesk} from "./engine";

export function Edits({id,desk}:{id:string;desk:ResearchDesk}){
  const [edits,setEdits]=useState<RecentTextEdit[]>([]);
  const [pending,setPending]=useState("");
  const [saving,setSaving]=useState(false);
  const files=window.illuminate?.projectFiles;
  const blind=useSyncExternalStore(subscribeBlindReviewState,getBlindReviewState,getBlindReviewState);
  useEffect(()=>{
    let active=true;
    const refresh=()=>{void files?.recentTextEdits?.(id).then(items=>{if(active)setEdits(items);}).catch(desk.alert);};
    refresh();window.addEventListener("illuminate:local-files-changed",refresh);
    return ()=>{active=false;window.removeEventListener("illuminate:local-files-changed",refresh);};
  },[files,id,desk]);
  const restore=async(key:string)=>{
    if(!files?.undoTextEdit||saving)return;
    setSaving(true);
    try{
      await files.undoTextEdit(id,key);
      window.dispatchEvent(new CustomEvent("illuminate:local-files-changed",{detail:{projectID:id}}));
    }finally{setSaving(false);setPending("");}
  };
  if(!files?.recentTextEdits)return null;
  return <>
    <h3>本次启动的文本修改 · {edits.length}</h3>
    <small>仅保留每份文件最近一次修改，最多 10 份、共 16 MiB。文件被改动后无法撤销。新建文件和终端命令不在此列。</small>
    {edits.map(item=><details key={item.id} className="desk-card desk-change">
      <summary>{anonymizeText(item.path,blind)} · {new Date(item.time).toLocaleString("zh-CN")}</summary>
      <pre>− {anonymizeText(item.before,blind)}</pre><pre>＋ {anonymizeText(item.after,blind)}</pre>
      {pending===item.id?<div className="desk-row">恢复到修改前的内容？
        <button disabled={saving} onClick={()=>setPending("")}>取消</button>
        <button className="desk-primary" disabled={saving} onClick={()=>void restore(item.id).catch(desk.alert)}>确认撤销</button>
      </div>:<button disabled={saving} onClick={()=>setPending(item.id)}>撤销修改</button>}
    </details>)}
  </>;
}
