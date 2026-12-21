import {anonymizeText as mask} from "../../shared/anonymize";
import {useEffect,useMemo,useRef,useState} from "react";
import {configurationFor,type Paper} from "../../shared/models";
import type {ResearchController} from "../research/useResearchConversations";
import type {LibraryState} from "../app/useLibrary";
import {Icon} from "../components/Icon";
import {sourceTrail,validDestination,type SourceTrail} from "./trace";
import {coverageLabels} from "./joint";
import {newCoverage,ReadingIndex,type Proof,type Coverage} from "./sources";
import type {ReadingRequest,ReadingView} from "./roomRoute";
import {readError,useReadingTask,ReadingError} from "./readingModel";
import {keepReading,type RecordPayload,type ReadingRecord} from "./records";
import {JointPane} from "./JointPane";
import {ComparisonPane} from "./ComparisonPane";

interface Props {
  library:LibraryState;
  controller:ResearchController;
  close:()=>void;
  papers:Paper[];
  request?:ReadingRequest;
  tab:ReadingView;
  initial?:ReadingRecord;
  onChange:(view:ReadingView)=>void;
  open:(id:string,page?:number,quote?:string,trail?:SourceTrail)=>void;
  onBusy:(value:boolean)=>void;
  onSaved:(record:ReadingRecord)=>Promise<void>;
}
export type SessionProps = Pick<Props,"papers"|"library"|"request"|"onChange"> & {
  job:ReturnType<typeof useReadingTask>;
  index:ReadingIndex;
  model:string;
  jump:(proof:Proof,visibleRows?:readonly string[])=>void;
};

export function ReadingSession({papers,library,controller,close,request,initial,tab,onChange,open,onBusy,onSaved}:Props){
  const index=useMemo(()=>new ReadingIndex(),[]);
  const job=useReadingTask();
  const [joint,setJoint]=useState(initial?.kind==="read"?initial.data:undefined);
  const [table,setTable]=useState(initial?.kind==="compare"?initial.data:
    request?.table&&request.table.coverage.length===papers.length&&request.table.coverage.every((c,i)=>c.ref.id===papers[i].id)?
      request.table:undefined);
  const [saved,setSaved]=useState<RecordPayload["data"]|undefined>(initial?.data);
  const [scopeOpen,setScopeOpen]=useState(false);
  const [saving,setSaving]=useState(false);
  const [note,setNote]=useState("");
  const focusRef=useRef<HTMLButtonElement>(null);
  const base=useMemo(()=>papers.map(newCoverage),[papers]);
  const result:RecordPayload|undefined=tab==="read"&&joint?{kind:"read",data:joint}:
    tab==="compare"&&table?{kind:"compare",data:table}:undefined;
  const coverage=result?.data.coverage??base;
  const present=!!request&&tab!=="library";
  const locked=job.busy||saving;
  const summary=coverage.filter(c=>c.verified>0).length;

  useEffect(()=>{
    if(!present)job.stop();
    if(!request)index.clear();
  },[present,request,job.stop,index]);
  useEffect(()=>{
    onBusy(locked);
    return ()=>onBusy(false);
  },[locked,onBusy]);
  useEffect(()=>{setScopeOpen(false);setNote("");job.setIssue("");},[tab,request,job.setIssue]);
  useEffect(()=>()=>index.clear(),[index]);

  const jump=(proof:Proof,visibleRows?:readonly string[])=>{
    const paper=library.libraryRef.current.papers.find(p=>p.id===proof.ref.id);
    if(!paper||!validDestination(proof,paper)){
      job.setIssue("原文已变化，请刷新文献范围。");return;
    }
    if(locked){job.setIssue("请先完成或停止处理，再打开原文。");return;}
    open(paper.id,proof.page,proof.quote,result?sourceTrail(result,proof,visibleRows):undefined);
  };
  const save=async()=>{
    if(!request||locked||!result||request.readOnly)return;
    setSaving(true);job.setIssue("");setNote("");
    try{
      const record=await keepReading(request,result,library.libraryRef.current.papers);
      setSaved(result.data);
      try {
        await onSaved(record);
        setNote("已保存至本项目，可从「已存记录」重新打开。");
      }catch{
        setNote("已保存至本项目。原对话已变化，未更新对话入口。");
      }
    }catch(e){job.setIssue(readError(e,"本地存储失败，请先导出结果。"));}
    finally{setSaving(false);}
  };
  const preferences=library.library.preferences;
  const props:SessionProps={library,papers,request,job,index,onChange,jump,model:configurationFor(preferences).model};
  if(!papers.length) return <div className="rr-blank">
    <Icon name="library" size={25}/><strong>先选择要阅读的文献</strong>
    <p>可以一起勾选正文和补充材料，来源和页码会分开标记。</p>
    <button type="button" className="rr-primary" onClick={()=>onChange("library")}>选择文献</button>
  </div>;
  return <div className="rr-work">
    <header className="rr-work-head">
      <button type="button" ref={focusRef} className="rr-quiet rr-scope-btn" aria-expanded={scopeOpen}
        onClick={()=>setScopeOpen(v=>!v)} aria-label="查看处理范围">
        <Icon name="library" size={16}/>已选 {papers.length} 篇
        <Icon name="chevron" size={13} style={{transform:"rotate(90deg)"}}/>
      </button>
      {result&&<span className="rr-muted">匹配 {summary} / {coverage.length} 篇</span>}
      <button type="button" className="rr-link" onClick={()=>onChange("library")} disabled={locked}>更改选择</button>
      <div className="rr-spacer"/>
      {result&&!request?.readOnly&&<button type="button" onClick={()=>void save()} disabled={locked||saved===result.data}
        title="把当前结果和核对所需的摘录存到本地项目，不保存整篇 PDF 的文本">
        <Icon name={saved===result.data?"check":"folder"} size={14}/>
        {saved===result.data?"已保存":saving?"保存中…":"保存到项目"}
      </button>}
    </header>
    {scopeOpen&&<>
      <div className="rr-curtain" aria-hidden="true" onClick={()=>setScopeOpen(false)}/>
      <aside className="rr-scope-pop" aria-label="文献范围与覆盖">
        <div><strong>处理范围</strong><button type="button" className="rr-icon" aria-label="收起处理范围"
          onClick={()=>{setScopeOpen(false);focusRef.current?.focus();}}><Icon name="close" size={16}/></button></div>
        <CoverageList items={coverage} active={!!result}/>
        <small>范围只包括本次选择。未匹配不能证明原文没有报告该信息。</small>
      </aside>
    </>}
    {job.progress&&<div className="rr-working" role="status">
      <Icon name="spark" size={15}/><span>{job.progress}</span>
      <button type="button" className="rr-link" onClick={job.stop}>停止</button>
    </div>}
    {job.issue&&<p className="rr-error" role="alert">{job.issue}</p>}
    {note&&!job.issue&&saved===result?.data&&<p className="rr-done" role="status">{note}</p>}
    <div className="rr-tool" hidden={tab!=="read"}>
      <JointPane {...props} active={present&&tab==="read"} result={joint} update={value=>{setNote("");setJoint(value);}}/>
    </div>
    <div className="rr-tool" hidden={tab!=="compare"}>
      <ComparisonPane {...props} controller={controller} close={close} active={present&&tab==="compare"} result={table} update={value=>{setNote("");setTable(value);}}/>
    </div>
  </div>;
}

export function CoverageList({items,active=true}:{items:Coverage[];active?:boolean}){
  return <ol className="rr-coverage">{items.map((item,i)=><li key={item.ref.id} data-state={item.state}>
    <span>{i+1}</span><div><strong title={mask(item.ref.title)}>{mask(item.ref.title)}</strong>
    {active?<small>
      <b>{coverageLabels[item.state]}</b>
      {item.read>0?" · 可读 "+item.read+"/"+item.ref.pageCount+" 页":""}
      {item.verified>0?" · 匹配 "+item.verified+" 项":""}
      {item.rejected>0?" · "+item.rejected+" 项未通过":""}
      {item.truncated?" · 已截断":""}
    </small>:<small>{item.ref.attachmentRole==="supplement"?"补充材料":"正文"} · {item.ref.pageCount} 页</small>}
    {!!item.pages.length&&<small>候选页码　{item.pages.join("、")}</small>}
    {item.reason&&<p>{item.reason}</p>}</div>
  </li>)}</ol>;
}

export function livePdf(library:LibraryState) {
  if(!library.desktopAPI?.pdf)throw new ReadingError("请在桌面版中打开论文。");
  return library.desktopAPI.pdf;
}
