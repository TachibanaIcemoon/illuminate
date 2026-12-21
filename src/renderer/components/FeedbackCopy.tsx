import {useEffect,useState} from "react";
import { Icon } from "./Icon";
import {describeFailure, type FeedbackArea, type FailurePhase} from "./feedback";

export function FeedbackCopy({area,phase,problem}:{area:FeedbackArea;phase:FailurePhase;problem:string}){
  const [copied,setCopied]=useState(false);
  const [fallback,setFallback]=useState("");
  useEffect(()=>{setCopied(false);setFallback("");},[problem,phase,area]);
  useEffect(()=>{
    if(!copied)return;
    const timer=setTimeout(()=>setCopied(false),3000);
    return ()=>clearTimeout(timer);
  },[copied]);
  const copy=async()=>{
    const version=await window.illuminate?.app?.version().catch(()=>undefined);
    const body=describeFailure(area,phase,problem,version);
    try{
      await navigator.clipboard.writeText(body);
      setFallback("");setCopied(true);
    }catch{setFallback(body);}
  };
  return <>
    <button type="button" className="desk-link feedback-copy" onClick={()=>void copy()}
      title="仅复制版本、功能、阶段和错误类别。不会发送任何内容。"
      aria-label="复制脱敏反馈">
      <Icon name={copied?"check":"copy"} size={13}/>{copied?"已复制反馈":"复制脱敏反馈"}
    </button>
    {fallback&&<span role="status">剪贴板不可用，可手动复制以下内容。
      <textarea aria-label="脱敏反馈文本" readOnly value={fallback} onFocus={e=>e.target.select()}/>
    </span>}
  </>;
}
