import { useEffect, useState } from "react";
import { anonymizeText } from "../../shared/anonymize";
import type { LiteratureDownloadTask } from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import "./project-papers.css";

export function ProjectPapers({projectID,onPaper,onSearch}:{projectID:string;onPaper(id:string):void;onSearch():void}) {
  const api=typeof window==="undefined"?undefined:window.illuminate?.literature;
  const [jobs,setJobs]=useState<LiteratureDownloadTask[]>([]);
  const [issue,setIssue]=useState("");
  const [opening,setOpening]=useState(false);
  useEffect(()=>{
    if(!api)return;
    let live=true,received=false;
    const update=(tasks:LiteratureDownloadTask[])=>{
      if(!live)return;
      const saved=new Map<string,LiteratureDownloadTask>();
      for(const task of tasks){
        if(task.projectID!==projectID || !task.projectFile || !task.pdfPath ||
          !["succeeded","partial"].includes(task.status))continue;
        if(!saved.has(task.projectFile))saved.set(task.projectFile,task);
      }
      setJobs([...saved.values()]);
    };
    void api.listDownloads().then(tasks=>{if(!received)update(tasks);}).catch(()=>undefined);
    const off=api.onDownloadEvent(event=>{received=true;update(event.tasks);});
    return ()=>{live=false;off();};
  },[api,projectID]);
  if(!api || !jobs.length)return null;
  async function preview(task:LiteratureDownloadTask){
    if(opening||!api)return;
    setOpening(true);setIssue("");
    try {
      const result=await api.openInPreview({recordId:task.recordId,taskId:task.taskId,projectID,target:"main"});
      onPaper(result.paperId);
    }catch(error){setIssue(error instanceof Error?error.message:"无法阅读该 PDF。");}
    finally{setOpening(false);}
  }
  return <section className="project-papers" aria-label="项目论文">
    <header><h3>项目论文 <small>{jobs.length}</small></h3><button type="button" onClick={onSearch}>查找文献</button></header>
    <div>{jobs.map(job=><div className="project-paper" key={job.taskId}>
      <button type="button" disabled={opening} onClick={()=>void preview(job)} title={anonymizeText(job.title)}>
        <Icon name="document" size={15}/><span>{anonymizeText(job.title)}</span>
      </button>
      <button type="button" aria-label="打开论文位置" title={anonymizeText(job.projectFile!)} onClick={()=>
        void api.revealTaskFile?.(job.taskId).catch(()=>setIssue("论文已移动或无法打开。"))}><Icon name="folder" size={15}/></button>
    </div>)}</div>
    {issue&&<p role="alert">{anonymizeText(issue)}</p>}
  </section>;
}
