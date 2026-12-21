import {useState} from "react";
import {BatchLinker} from "./BatchLinker";
import {currentMessages} from "../desk/domain";
import {studyTrail} from "./studyProgress";
import {trialDesign} from "./studyRounds";
import {metricKeys} from "./screening";
import type {ResearchController} from "./useResearchConversations";
import type {ResearchConversation,ResearchMessage} from "./types";
import {useBatchRevisions} from "./useBatchRevisions";

export function BatchOffer({thread,message,controller}:{
  thread:ResearchConversation;message:ResearchMessage;controller:ResearchController;
}){
  const [open,setOpen]=useState(true);
  const [issue,setIssue]=useState("");
  const ref=message.batchPreview;
  const trail=ref?studyTrail(currentMessages(thread),ref.sourceID):[];
  const design=trialDesign(trail);
  const active=!!ref&&trail.at(-1)?.id===ref.sourceID;
  const {status,loading}=useBatchRevisions(controller.hplc,active?design?.rounds:undefined);
  if(!ref||!design||!active||message.state!=="complete"||thread.archivedAt||
    (message.sourceProjectID&&message.sourceProjectID!==thread.projectID))return null;
  const {batchID,sourceID}=ref;
  const {rounds}=design;
  const objective=rounds?.objectives;
  const metric=objective?.length===2?"balanced":objective?.[0]??design.plan.brief?.metric??"yieldPct";
  const rows=(rounds?.samples??design.matrix.rows).filter(r=>
    !rounds?.observed.some(o=>o.id===r.id&&metricKeys(metric).every(k=>o.metrics[k]!==undefined)));
  if(!rows.length||rounds?.conclusion)return null;
  if(status?.issues.length)return <p role="alert">原批次已变化，请先回到实验卡核对。</p>;
  if(!open)return <button type="button" className="button secondary-button" onClick={()=>setOpen(true)}>重新预览回填</button>;
  return <section className="link-preview">
    <BatchLinker api={controller.hplc} batchID={batchID} rows={rows} target={design.plan.brief?.target}
      prior={status?.links??rounds?.linked} metric={metric} disabled={loading||controller.busy||thread.mode!=="workspace"}
      openBatch={()=>controller.openStudyBatch(thread.id,batchID)} cancel={()=>setOpen(false)}
      apply={mapping=>{setIssue("");void controller.send(thread.id,"已逐项核对 HPLC 来源，回填 "+mapping.pairs.length+" 组实测值。",
        undefined,{type:"batch",sourceID,batchID,mapping}).catch(e=>setIssue(e instanceof Error?e.message:"请重新核对预览。"));}}/>
    {issue&&<p role="alert">{issue}</p>}
  </section>;
}
