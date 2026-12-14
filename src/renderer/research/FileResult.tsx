import { lazy, Suspense, useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import type { Paper } from "../../shared/models";
import type { ReadingFile } from "./fileAnalysis";
import { listDocuments } from "../workbench/persistence";
import { useWorkspaceResearchSource } from "./workspaceSource";

const Reader=lazy(()=>import("../pdf/PdfReader").then(m=>({default:m.PdfReader})));

export function FileResult({projectID,id,onReturn}:{projectID:string;id:string;onReturn:()=>void}) {
  const [file,setFile]=useState<ReadingFile>();
  const [error,setError]=useState("");
  const [plain,setPlain]=useState(false);
  const [url,setUrl]=useState("");
  useWorkspaceResearchSource("file",file?.id,file?.title,"files");
  useEffect(()=>{
    let cancelled=false;
    void listDocuments<ReadingFile>("files",projectID).then(records=>{
      if (cancelled) return;
      const record=records.find(r=>r.id===id);
      if (record) setFile(record);
      else setError("原资料已移除。");
    }).catch(()=>{ if(!cancelled) setError("无法读取当前项目中的原资料。"); });
    return ()=>{cancelled=true;};
  },[id,projectID]);
  useEffect(()=>{
    if(!file) return;
    const uri=URL.createObjectURL(file.blob);
    setUrl(uri);
    return ()=>URL.revokeObjectURL(uri);
  },[file]);
  const pdf=!!file && /\.pdf$/i.test(file.filename);
  const image=!!file && /\.(png|jpe?g)$/i.test(file.filename);
  const paper:Paper | undefined=file && {id:file.id,filename:file.filename,title:file.title,pageCount:1,
    addedAt:0,lastPage:0,isFavorite:false,bookmarks:[],messages:[],notes:"",reports:{}};
  return <section className="research-result" aria-label="附件阅读">
    <header><button type="button" className="result-back" onClick={onReturn}><Icon name="chevron" size={16}/>返回对话</button>
      <strong className="file-result-title">{file?.title}</strong>
      {(pdf||image) && <button type="button" className="button secondary-button compact-button" onClick={()=>setPlain(!plain)}>
        {plain?"查看原件":"提取文本"}</button>}
      {file&&url&&<a download={file.filename} href={url} className="file-download">另存原件</a>}
    </header>
    {error ? <p role="alert">{error}</p> : !file ? <p>正在读取资料…</p> :
      pdf && paper && !plain ? <Suspense fallback={<p>正在打开 PDF…</p>}><Reader paper={paper} attachment={file.blob}/></Suspense> :
      <div className="research-result-scroll"><article>
        <p className="research-result-caption">{file.method}{file.truncated ? " · 仅提取部分内容" : ""}</p>
        {file.tlc && !plain ? <div className="plate-result">
          <div className="plate-photo">
            <img alt={file.filename} className="file-preview-image" src={url}/>
            <span className="plate-line" style={{top:file.tlc.solventFrontYNorm*100+"%"}}>前沿</span>
            <span className="plate-line" style={{top:file.tlc.baselineYNorm*100+"%"}}>基线</span>
            {file.tlc.spots.map((s,i)=><span className="plate-number" key={s.spotId}
              style={{left:s.xNorm*100+"%",top:s.yNorm*100+"%"}}>{i+1}</span>)}
          </div>
          <pre className="file-text">{file.extractedText}</pre></div> :
          image && !plain ? <img alt={file.filename} className="file-preview-image" src={url}/> :
          <pre className="file-text">{file.extractedText}</pre>}
      </article></div>}
  </section>;
}
