import {anonymizeText as mask} from "../../shared/anonymize";
import {memo, useEffect, useMemo, useRef, useState } from "react";
import { configurationFor,type Paper } from "../../shared/models";
import type {ResearchController} from "../research/useResearchConversations";
import type { LibraryState } from "../app/useLibrary";
import { Icon, type IconName } from "../components/Icon";
import { applyCatalogChange, type CatalogFilter, type PaperChange } from "./catalog";
import {ClippingsView} from "./ClippingsView";
import { LibraryTable } from "./LibraryTable";
import type { ReadingRequest, ReadingView } from "./roomRoute";
import type {SourceTrail} from "./trace";
import {rememberPapers} from "./intent";
import {ReadingSession} from "./ReadingSession";
import {removeReading,savedReadings,selectionKey,validateRecord,type ReadingRecord} from "./records";
import {readError} from "./readingModel";
import "./reading-desk.css";
import "./reading-session.css";

const tabs: readonly [ReadingView,string,IconName][]=[
  ["library","文献管理","library"],["read","联合阅读","book"],["compare","数据对照","grid"]
];

interface ReadingDeskProps {
  library: LibraryState;
  controller:ResearchController;
  projectName:string;
  projectPapers: readonly Paper[];
  request?: ReadingRequest;
  onClose():void;
  onOpen(id:string,page?:number,quote?:string,trail?:SourceTrail):void;
  onImport():void;
  onGraph(ids:string[]):void;
  onAssociate(ids:string[],link:boolean):Promise<void>;
  onLink(origin:NonNullable<ReadingRequest["origin"]>,record:ReadingRecord):Promise<void>;
}

function ReadingDesk({library,controller,projectName,projectPapers,request,onClose,onOpen,onImport,onLink,onGraph,onAssociate}: ReadingDeskProps) {
  const dialog=useRef<HTMLDialogElement>(null);
  const {papers,folders}=library.library;
  const [tab,setTab]=useState<ReadingView>("library");
  const [ids,setIDs]=useState<string[]>([]);
  const [filter,setFilter]=useState<CatalogFilter>({query:"",shelf:"all",order:"recent"});
  const byID=useMemo(()=>new Map(papers.map(p=>[p.id,p])),[papers]);
  const selected=useMemo(()=>ids.flatMap(id=>byID.get(id)??[]),[ids,byID]);
  const projectIDs=useMemo(()=>new Set(projectPapers.map(p=>p.id)),[projectPapers]);
  const readOnly=!!request?.readOnly;
  const [busy,setBusy]=useState(false);
  const [history,setHistory]=useState(false);
  const [clips,setClips]=useState(false);
  const [unsaved,setUnsaved]=useState(false);
  const [records,setRecords]=useState<ReadingRecord[]>([]);
  const [loaded,setLoaded]=useState<ReadingRecord>();
  const [recordKey,setRecordKey]=useState(0);
  const [historyIssue,setHistoryIssue]=useState("");
  const [deleteID,setDeleteID]=useState("");
  const [origin,setOrigin]=useState<ReadingRequest["origin"]>();
  useEffect(()=>{
    if(request)rememberPapers(request.projectID,ids);
  },[request,ids]);
  const select=(next:string[])=>{setLoaded(undefined);setIDs(next);};
  const updateHistory=(record:ReadingRecord)=>setRecords(items=>[record,...items.filter(i=>i.id!==record.id)]);
  const restore=(record:ReadingRecord)=>{
    if(!request||busy)return;
    try{
      validateRecord(request.projectID,record,library.libraryRef.current.papers);
      setIDs(record.data.coverage.map(c=>c.ref.id));
      setLoaded(record);
      setOrigin(undefined);
      setRecordKey(k=>k+1);
      setTab(record.kind);
      setHistory(false);
      setHistoryIssue("");
    }catch(error){setHistoryIssue(readError(error,"该记录无法读取。"));}
  };
  const remove=async(record:ReadingRecord)=>{
    if(!request||busy||readOnly)return;
    try{
      await removeReading(request,record);
      setDeleteID("");
      setRecords(items=>items.filter(r=>r.id!==record.id));
      if(loaded?.id===record.id){setLoaded(undefined);setRecordKey(k=>k+1);}
    }catch(error){setHistoryIssue(readError(error,"移除记录失败。"));}
  };
  useEffect(()=>{
    if(!request||!history)return;
    let active=true;
    setDeleteID("");setHistoryIssue("");
    void savedReadings(request.projectID).then(items=>{if(active)setRecords(items);},
      ()=>{if(active)setHistoryIssue("未能读取本项目的记录。");});
    return ()=>{active=false;};
  },[request,history]);
  useEffect(()=>{
    const el=dialog.current;
    if (!request) { el?.close();setHistory(false);setClips(false);return; }
    setClips(!!request.clips);
    if (request.view){setTab(request.ids?.length===0?"library":request.view);setOrigin(request.view==="library"?undefined:request.origin);}
    if (request.ids){setLoaded(request.initial);setIDs([...new Set(request.ids)]);setRecordKey(k=>k+1);}
    if (request.shelf || request.folderID || request.query!==undefined)
      setFilter(prev=>({query:request.query??"",folder:request.folderID,shelf:request.shelf??"all",order:prev.order}));
    if(el&&!el.open)el.showModal();
  },[request]);
  useEffect(()=>{
    if(ids.some(id=>!byID.has(id))){setLoaded(undefined);setIDs(current=>current.filter(id=>byID.has(id)));}
  },[byID,ids]);
  const open=(id:string,page?:number,quote?:string,trail?:SourceTrail)=>{
    if(!byID.has(id))return;
    onClose();
    onOpen(id,page,quote,trail);
  };
  const edit=async(change:PaperChange,targets=ids)=>{
    if (!request || readOnly)throw Error("当前仅供阅读。");
    const current=library.libraryRef.current;
    const next=applyCatalogChange(current.papers,new Set(targets),change,current.folders);
    const snapshot={...current,papers:next};
    library.commitLibrary(snapshot);
    try {
      await library.saveQueueRef.current;
    }catch{
      // Revert only our own optimistic change. Never discard a newer edit or background import.
      if(library.libraryRef.current===snapshot)library.replaceLibrary(current);
      throw Error("未能写入本地文献库。请检查存储空间后重试。");
    }
  };
  return <dialog className="reading-room" aria-label="文献工作台" ref={dialog}
      onCancel={event=>{event.preventDefault();if(unsaved)return;if(history)setHistory(false);else if(clips)setClips(false);else onClose();}}>
    <header className="rr-head">
      <div className="rr-identity">
        <div className="rr-emblem"><Icon name="library" size={21}/></div>
        <div><h2>文献工作台</h2><p title={mask(projectName)}>{mask(projectName)}</p></div>
      </div>
      <div className="rr-tabs" role="group" aria-label="文献工具">
        {tabs.map(([id,label,icon])=><button type="button" key={id} aria-pressed={!clips&&tab===id} disabled={busy||unsaved} onClick={()=>{setTab(id);setHistory(false);setClips(false);}}>
          <Icon name={icon} size={15}/>{label}
        </button>)}
      </div>
      <div className="rr-window-actions">
        <button type="button" className="rr-quiet rr-clips-toggle" aria-pressed={clips}
          title="项目原文摘录" aria-label="项目摘录" disabled={busy||unsaved}
          onClick={()=>{setHistory(false);setClips(v=>!v);}}><Icon name="bookmark" size={16}/><span>摘录</span></button>
        <button type="button" className="rr-icon" title="已存记录" aria-label="已存记录" aria-expanded={history}
          disabled={busy||unsaved} onClick={()=>{setClips(false);setHistory(open=>!open);}}><Icon name="history" size={16}/></button>
        {readOnly ? <span className="rr-muted">只读</span> :
          <button type="button" className="rr-quiet" disabled={busy||unsaved} title="导入 PDF" aria-label="导入 PDF"
            onClick={()=>{onClose();onImport();}}><Icon name="import" size={16}/><span>导入 PDF</span></button>}
        <button type="button" className="rr-icon" aria-label="关闭文献工作台" disabled={unsaved} title={unsaved?"请先保存或取消批注":"关闭"} onClick={onClose}>
          <Icon name="close" size={18}/>
        </button>
      </div>
    </header>
    {history&&<>
      <div className="rr-curtain" onClick={()=>setHistory(false)} aria-hidden="true"/>
      <section className="rr-history" aria-label="项目阅读记录">
        <header><h3>已存记录</h3><button type="button" className="rr-icon" onClick={()=>setHistory(false)}
          aria-label="关闭已存记录"><Icon name="close" size={16}/></button></header>
        <p className="rr-muted">{mask(projectName)} · {records.length} 份</p>
        {historyIssue&&<p className="rr-error" role="alert">{historyIssue}</p>}
        {!records.length&&<p className="rr-advice">在阅读结果或对照表中点「保存到项目」即可留存。</p>}
        {records.map(record=><div key={record.id} className="rr-history-item">
          <button type="button" className="rr-open-record" onClick={()=>restore(record)}>
            <small>{record.kind==="compare"?"数据对照":"联合阅读"} · {record.data.coverage.length} 篇 · {new Date(record.updatedAt).toLocaleDateString("zh-CN")}</small>
            <strong>{mask(record.title)}</strong>
          </button>
          {!readOnly&&(deleteID===record.id?<div>
            <button className="rr-exclude" type="button" onClick={()=>void remove(record)}>确认移除记录</button>
            <button type="button" onClick={()=>setDeleteID("")}>取消</button>
          </div>:<button type="button" className="rr-link" onClick={()=>setDeleteID(record.id)}>移除</button>)}
        </div>)}
      </section>
    </>}
    {clips&&request&&<ClippingsView request={request} library={library} open={open}
      back={()=>setClips(false)} onDirty={setUnsaved}/>}
    <div className="rr-stage" hidden={clips||tab!=="library"} inert={history}>
      {request?.view&&request.view!=="library"&&!request.ids?.length&&request.prompt&&
        <p className="rr-advice">已带入对话要求。勾选后点「{request.view==="compare"?"数据对照":"联合阅读"}」继续。</p>}
      <LibraryTable papers={papers} folders={folders} projectIDs={projectIDs} filter={filter}
       direct={controller.projects.find(p=>p.id===request?.projectID)?.linkedPaperIDs??[]} associate={onAssociate} projectName={projectName}
       updateFilter={setFilter} picked={selected} pick={select} edit={edit} readOnly={readOnly}
       openPaper={open} importPDFs={()=>{onClose();onImport();}} changeView={setTab} model={configurationFor(library.library.preferences).model}
       active={!!request&&!clips&&tab==="library"} request={request} graph={()=>{onClose();onGraph(selected.map(p=>p.id));}}/>
    </div>
    <div className="rr-stage" hidden={clips||tab==="library"} inert={history}>
      <ReadingSession key={selectionKey(ids)+":"+recordKey} library={library} papers={selected} request={request}
        tab={clips?"library":tab} controller={controller} close={onClose} initial={loaded} onChange={setTab} open={open} onBusy={setBusy} onSaved={async record=>{
          updateHistory(record);
          if(origin&&!readOnly)await onLink(origin,record);
        }}/>
    </div>
  </dialog>;
}

// Keep the current comparison while the PDF is open. Background chat keystrokes
// should never re-render a hidden table. Reopening always receives live data.
export default memo(ReadingDesk,(previous,next)=>!previous.request&&!next.request);
