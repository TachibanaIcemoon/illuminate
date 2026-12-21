import { useState } from "react";
import type { ResearchToolActivity } from "../research/types";

const chunk=3600;

export function ReceiptText({tool}:{tool:ResearchToolActivity}) {
  const [raw,setRaw]=useState<string>();
  const [error,setError]=useState("");
  const [query,setQuery]=useState("");
  const [offset,setOffset]=useState(0);
  const [busy,setBusy]=useState(false);
  if(!tool.archive)return <pre>{tool.arguments}{tool.result ? "\n\n"+tool.result:""}
    {tool.originalLength ? "\n仅保留了回执开头，原回执共 "+tool.originalLength+" 字符。":""}</pre>;
  const load=async()=>{
    setBusy(true);
    try{
      const value=await tool.archive!.text();
      if(value.length!==tool.originalLength)throw Error();
      setRaw(value);setError("");
    }catch{setError("未能读取原回执，请重新核对来源。");}
    finally{setBusy(false);}
  };
  const find=()=>{
    if(!raw||!query.trim())return;
    const key=query.trim().toLowerCase();
    const lower=raw.toLowerCase();
    let at=lower.indexOf(key,offset+1);
    if(at===-1)at=lower.indexOf(key);
    if(at===-1){setError("未找到关键词");return;}
    setOffset(at);setError("");
  };
  return <div className="context-receipt">
    <div>
      <span>本机回执 · {tool.originalLength?.toLocaleString()} 字符</span>
      {!raw ? <button type="button" disabled={busy} onClick={load}>展开原回执</button>
        : <button type="button" onClick={()=>{setRaw(undefined);setOffset(0);setError("");}}>收起</button>}
    </div>
    {raw && <>
      <div>
        <input type="search" aria-label="查找回执" value={query} placeholder="查找样品编号、关键词或页码"
          onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();find();}}}
          onChange={event=>{setQuery(event.target.value);setError("");}}/>
        <button type="button" disabled={!query.trim()} onClick={find}>查找下一处</button>
      </div>
      <div>
        <button type="button" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-chunk))}>上一段</button>
        <span>{offset+1} – {Math.min(raw.length,offset+chunk)}</span>
        <button type="button" disabled={offset+chunk>=raw.length} onClick={()=>setOffset(offset+chunk)}>下一段</button>
      </div>
    </>}
    {error && <span role="status">{error}</span>}
    <pre key={offset}>{raw ? raw.slice(offset,offset+chunk) : tool.arguments+"\n\n"+tool.result.slice(0,chunk)+"\n…"}</pre>
  </div>;
}
