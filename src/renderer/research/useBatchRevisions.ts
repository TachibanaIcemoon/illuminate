import {useEffect,useState} from "react";
import type {HplcAPI} from "../../shared/hplc/ipc";
import {BATCH_CHANGED} from "./projectBatches";
import {inspectLinks, type LinkStatus} from "./linkRevision";
import type {StudyRounds} from "./studyRounds";

export function useBatchRevisions(api:Pick<HplcAPI,"get">|undefined,rounds?:StudyRounds){
  const [epoch,setEpoch]=useState(0);
  const [result,setResult]=useState<{rounds:StudyRounds;status:LinkStatus}>();
  useEffect(()=>{
    if(!rounds?.linked?.length)return;
    const c=new AbortController();
    const refresh=()=>{setResult(undefined);setEpoch(n=>n+1);};
    const onChange=(e:Event)=>{
      const id=(e as CustomEvent<{id:string}>).detail?.id;
      if(rounds.linked?.some(r=>r.batchID===id))refresh();
    };
    window.addEventListener(BATCH_CHANGED,onChange);
    window.addEventListener("focus",refresh);
    void inspectLinks(api,rounds,c.signal).then(status=>{
      if(!c.signal.aborted)setResult({rounds,status});
    }).catch(e=>{
      if(!c.signal.aborted)setResult({rounds,status:{links:rounds.linked??[],issues:(rounds.linked??[]).map(link=>({
        link,reason:e instanceof Error?e.message:"无法核对历史批次"
      }))}});
    });
    return ()=>{
      c.abort();
      window.removeEventListener(BATCH_CHANGED,onChange);
      window.removeEventListener("focus",refresh);
    };
  },[api,rounds,epoch]);
  const status=rounds&&result?.rounds===rounds?result.status:undefined;
  return {status,loading:!!rounds?.linked?.length&&!status,refresh:()=>{setResult(undefined);setEpoch(i=>i+1);}};
}
