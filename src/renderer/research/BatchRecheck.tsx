import {useState} from "react";
import type {LinkStatus} from "./linkRevision";
import {measuredText} from "./studyProgress";
import type {StudyRounds} from "./studyRounds";

export function BatchRecheck({status,rounds,onBatch,refresh,approve}:{
  status:LinkStatus;rounds:StudyRounds;onBatch:(id:string)=>void;refresh:()=>void;
  approve?: (items:{batchID:string;revision:number}[])=>void;
}){
  const [checked,setChecked]=useState(false);
  const canConfirm=status.issues.every(i=>i.replacement&&i.current!==undefined);
  const ids=[...new Set(status.issues.map(s=>s.link.batchID))];
  return <div className="batch-recheck">
    <strong>历史批次需核对 · {status.issues.length} 组</strong>
    <p>以下为当时的记录，核对前已暂停使用这些结果优化。原记录会保留。</p>
    <div className="revision-list">{status.issues.map(({link,current,reason,replacement},i)=>{
      const prior=rounds.observed.find(r=>r.id===link.run);
      return <div key={i}>
        <b>{link.run}{link.run!==link.sample&&" ← "+link.sample}</b>
        <span>修订 {link.revision}{current!==undefined&&" → "+current}</span>
        {!replacement&&<small>{reason}</small>}
        {prior&&replacement?.metrics&&<p>{measuredText(prior,rounds.objectives)} → {measuredText({id:link.run,metrics:replacement.metrics},rounds.objectives)}</p>}
      </div>;
    })}</div>
    {canConfirm&&approve&&<label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.currentTarget.checked)}/>已核对样品、目标物及新旧定量值</label>}
    <div className="journey-buttons">
      {ids.map((id,i)=><button type="button" key={id} className="button secondary-button" onClick={()=>onBatch(id)}>查看原批次{ids.length>1?" "+(i+1):""}</button>)}
      <button className="button secondary-button" type="button" onClick={refresh}>重新检查</button>
      {canConfirm&&approve&&<button className="button primary-button" type="button" disabled={!checked}
        onClick={()=>approve(status.issues.map(i=>({batchID:i.link.batchID,revision:i.current!})))}>确认修订并另存记录</button>}
    </div>
  </div>;
}
