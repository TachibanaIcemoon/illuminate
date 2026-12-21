import type { HplcAPI } from "../../shared/hplc/ipc";
import type { HplcBatch, HplcBatchSummary } from "../../shared/hplc/types";
import { DEFAULT_PROJECT_ID } from "../projects/types";
import type { ResearchConversation } from "./types";

export const BATCH_CHANGED = "illuminate:project-batch-revision";

type BatchOwner=Pick<HplcBatchSummary,"id"|"projectID">;

/** Legacy records predate project ownership. Use saved links, never a file name or a sample ID. */
export function legacyBatchOwners(threads:readonly ResearchConversation[]) {
  const owners=new Map<string,Set<string>>();
  function assign(id:string|undefined,project:string) {
    if(!id)return;
    const set=owners.get(id)??new Set<string>();
    set.add(project);
    owners.set(id,set);
  }
  for(const thread of threads){
    if(thread.archivedAt)continue;
    for(const context of [thread.context,...(thread.originContexts??[])])
      if(context?.kind==="hplc")assign(context.sourceID,thread.projectID);
    for(const message of thread.messages){
      const project=message.sourceProjectID??thread.projectID;
      assign(message.hplcBatchResult?.batchID,project);
      assign(message.study?.batchID,project);
      for(const link of message.study?.rounds?.linked??[])assign(link.batchID,project);
    }
  }
  return owners;
}

export function belongsToProject(batch:BatchOwner,projectID:string,legacy:ReturnType<typeof legacyBatchOwners>) {
  if(batch.projectID!==undefined)return batch.projectID===projectID;
  const owners=legacy.get(batch.id);
  return owners?owners.size===1&&owners.has(projectID):projectID===DEFAULT_PROJECT_ID;
}

export function projectBatches(api:HplcAPI|undefined,projectID:string,threads:()=>readonly ResearchConversation[]):HplcAPI|undefined {
  if(!api)return;
  const check=(batch:HplcBatch)=>{
    if(!batch || (batch.projectID!==undefined?batch.projectID!==projectID:
      !belongsToProject(batch,projectID,legacyBatchOwners(threads()))))
      throw Error("批次不属于本项目，或旧批次归属不明确。请在原项目中核对。");
    return batch;
  };
  const get=async(id:string)=>{
    const batch=check(await api.get(id));
    if(batch.id!==id)throw Error("读取的批次与请求不符。");
    return batch;
  };
  const notify=(next:HplcBatch)=>{
    check(next);
    if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent(BATCH_CHANGED,{
      detail:{id:next.id,revision:next.revision,projectID}
    }));
    return next;
  };
  return {
    ...api,
    list:async()=>{
      const list=await api.list();
      const legacy=legacyBatchOwners(threads());
      return list.filter(b=>belongsToProject(b,projectID,legacy));
    },
    get,
    pick:async mode=>{const b=await api.pick(mode,projectID);return b&&notify(b);},
    drop:async files=>notify(await api.drop(files,projectID)),
    save:async(id,revision,config)=>{await get(id);return notify(await api.save(id,revision,config));},
    calibration:async(id,revision,input)=>{await get(id);return notify(await api.calibration(id,revision,input));},
    useCurve:async(id,revision,source,curve)=>{
      await get(id);await get(source);
      return notify(await api.useCurve(id,revision,source,curve));
    },
    statisticsSettings:async id=>{await get(id);return api.statisticsSettings(id);},
    selectStatisticsPreset:async(id,preset)=>{await get(id);return api.selectStatisticsPreset(id,preset);},
    original:async(id,file)=>{await get(id);return api.original(id,file);},
    export:async(ids,kind,data)=>{for(const id of ids)await get(id);return api.export(ids,kind,data);},
  };
}
