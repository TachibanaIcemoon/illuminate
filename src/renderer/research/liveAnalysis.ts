import { useLayoutEffect } from "react";
import type { WorkspaceToolCall } from "../ai/toolContracts";

interface LiveAnalysis {
  subject: string;
  state: string;
  execute: (call:WorkspaceToolCall,signal:AbortSignal)=>Promise<string>;
}

const sessions = new Map<string, LiveAnalysis>();
const keyFor=(project:string,namespace:string,id:string)=>JSON.stringify([project,namespace,id]);

/** Reuse the actual editor implementation. Never apply a delayed reply to a
 * different file, panel, or manually modified draft. */
export function useLiveAnalysis(project:string, namespace:string, id:string|undefined, current:LiveAnalysis) {
  useLayoutEffect(()=>{
    if (!id) return;
    const key=keyFor(project,namespace,id);
    sessions.set(key,current);
    return ()=>{if(sessions.get(key)===current)sessions.delete(key);};
  },[project,namespace,id,current]);
}

export function liveAnalysis(project:string, namespace:string, id:string) {
  const key=keyFor(project,namespace,id);
  const initial=sessions.get(key);
  if(!initial) return;
  return {
    ...initial,
    execute(call:WorkspaceToolCall,signal:AbortSignal){
      signal.throwIfAborted();
      const active=sessions.get(key);
      if(!active || active.subject!==initial.subject || active.state!==initial.state)
        throw Error("等待回复时已切换资料或修改参数。未应用旧请求，请重新确认。");
      return active.execute(call,signal);
    },
  };
}
