import {useEffect,useRef,useState} from "react";
import type {IlluminateAPI} from "../../shared/ipc";
import type {Paper,PaperFolder,Preferences} from "../../shared/models";
import type {LiteratureAPI,LiteratureTabID,LiteratureSearchHistoryEntry,UnifiedLiteratureRecord as RecordRow} from "../../shared/literature/types";
import {paperURL,paperCount,requestedPaperCount,withoutPaperCount} from "../../shared/literature/intent";
import {anonymizeText} from "../../shared/anonymize";
import {Icon} from "../components/Icon";
import {ArticleLink} from "./ArticleLink";
import {openCampusSettings,type PaperProject} from "./CampusAccess";
import {CitationsTab} from "./CitationsTab";
import {LITERATURE_NAV_EVENT,buildDeterministicFallbackPlan,planLiteratureQueryWithDeepSeek,type LiteratureNavEventDetail} from "./deepseekPlanner";
import "./literature.css";
import "./web-literature.css";

export interface LiteratureWorkspaceProps {
  destination?:PaperProject;
  projectChoices?:readonly import("../modules/shared/WorkspaceProjectBar").WorkspaceProjectBarProject[];
  openProject?:(id:string)=>void;
  createProject?:()=>void;
  api?: LiteratureAPI;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  preferences?: Preferences;
  activeTab?: LiteratureTabID;
  onTabChange?: (tab: LiteratureTabID) => void;
  onOpenInPreview: (paperId: string, folderId?: string) => void;
  onOpenAppSettings?: () => void;
}


const tabs=[["search","search","文献检索"],["fulltext","document","原文片段"],["citations","network","引文追踪"]] as const;
type Result=RecordRow&{section?:string};
function exportReferences(records:Result[]) {
  const entry=(key:string,v:string|number|undefined)=>v?key+"  - "+String(v).replace(/[\r\n]+/g," "):"";
  const data=records.map(r=>["TY  - JOUR",entry("TI",r.title),...r.authors.map(a=>entry("AU",a)),entry("PY",r.year),
    entry("JO",r.journal),entry("DO",r.doi),entry("UR",paperURL(r)),!r.section&&entry("AB",r.abstract),"ER  - "]
    .filter(Boolean).join("\r\n")).join("\r\n\r\n");
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([data],{type:"application/x-research-info-systems;charset=utf-8"}));
  a.download="illuminate-"+records.length+".ris";a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
export function LiteratureWorkspace({api,ai,onOpenInPreview,activeTab,onTabChange}:LiteratureWorkspaceProps){
  const [local,setLocal]=useState<LiteratureTabID>("search");
  const active=activeTab??local;
  const tab=tabs.some(t=>t[0]===active)?active:"search";
  const [target,setTarget]=useState<{seq:number;doi?:string;title?:string;paperId?:string}>();
  const [history,setHistory]=useState<LiteratureSearchHistoryEntry[]>([]);
  const [index,setIndex]=useState<Result[]>([]);
  const [query,setQuery]=useState("");
  const [amount,setAmount]=useState("");
  const [rows,setRows]=useState<Result[]>([]);
  const [message,setMessage]=useState("");
  const [warnings,setWarnings]=useState<string[]>([]);
  const [running,setRunning]=useState(false);
  const [status,setStatus]=useState("");
  const [connected,setConnected]=useState(false);
  const [sort,setSort]=useState<"relevance"|"date"|"citations">("relevance");
  const current=useRef<string|undefined>(undefined);
  const input=useRef<HTMLInputElement>(null);
  function choose(next:LiteratureTabID){setLocal(next);onTabChange?.(next);}
  function stop(){
    const id=current.current;current.current=undefined;
    if(id)void api?.cancelSearch?.(id).catch(()=>undefined);
    setRunning(false);
  }
  function refresh(){
    if(!api)return;
    void api.searchHistory().then(setHistory).catch(()=>undefined);
    void api.listRecords().then(setIndex).catch(()=>undefined);
    void api.campusStatus?.().then(s=>setConnected(["ready","verified"].includes(s.phase))).catch(()=>undefined);
  }
  useEffect(()=>{
    refresh();
    const navigate=(e:Event)=>{
      const detail=(e as CustomEvent<LiteratureNavEventDetail>).detail;
      if(detail.tab==="settings"){openCampusSettings();return;}
      if(detail.tab==="citations")setTarget({seq:Date.now(),doi:detail.doi});
      if(detail.query||detail.doi){setQuery(detail.query||detail.doi||"");setAmount("");}
      choose(detail.tab??"search");
    };
    window.addEventListener("illuminate:campus-session",refresh);
    window.addEventListener(LITERATURE_NAV_EVENT,navigate);
    return ()=>{
      if(current.current)void api?.cancelSearch?.(current.current).catch(()=>undefined);
      current.current=undefined;
      window.removeEventListener("illuminate:campus-session",refresh);
      window.removeEventListener(LITERATURE_NAV_EVENT,navigate);
    };
  },[api]);
  function fill(text:string){
    setQuery(text);setAmount("");choose("search");
    requestAnimationFrame(()=>input.current?.focus());
  }
  async function run(){
    if(!api||!query.trim()||running)return;
    const requestId=crypto.randomUUID();
    current.current=requestId;setRunning(true);setWarnings([]);setMessage("");setRows([]);
    try{
      const n=paperCount(query,amount?Number(amount):undefined);
      const topic=withoutPaperCount(query);
      if(!topic)throw Error("请填写研究主题。");
      const plan=buildDeterministicFallbackPlan(topic);
      let term=plan.effectiveQuery;
      if(/[\u4e00-\u9fff]/.test(topic)&&ai&&!/^10\.\d+\//.test(term)){
        setStatus("提取关键词");
        const refined=await planLiteratureQueryWithDeepSeek(ai,topic);
        if(current.current!==requestId)return;
        term=refined.effectiveQuery||term;
      }
      setStatus("正在检索 · "+term);
      if(tab==="fulltext"){
        const result=await api.snippets({query:term,year:plan.year,limit:n,requestId});
        if(current.current!==requestId)return;
        setRows(result.items.map(({id,paper:p,text,section,contentKind})=>({
          id,doi:p.doi??"",title:p.title,authors:p.authors,year:p.year,journal:p.journal??"",url:p.url,abstract:text,
          sources:[],section:section||(contentKind==="title"?"仅有题名":"摘要"),createdAt:"",updatedAt:"",supplements:[],
          downloadStatus:"none",previewPaperId:p.inPreviewPaperId
        })));
        setMessage(result.total+" 篇 · "+result.bodyCount+" 条原文片段");
        setWarnings(result.message?[result.message]:[]);
      }else{
        const r=await api.search({query:term,maxResults:n,year:plan.year,sortBy:sort==="relevance"?plan.sortBy:sort,requestId});
        if(current.current!==requestId)return;
        setRows(r.records);
        setMessage([r.records.length+" 篇",r.effectiveQuery,r.sourcesUsed.join(" · ")].filter(Boolean).join("  ·  "));
        setWarnings(r.warnings);
        refresh();
      }
    }catch(e){if(current.current===requestId)setWarnings([e instanceof Error?e.message.replace(/^Error invoking remote method .*?Error: /,""):"暂时无法检索。"]);}
    finally{if(current.current===requestId){current.current=undefined;setRunning(false);}}
  }
  const empty=!running&&!message&&!warnings.length;
  return <div className="lit-workspace web-literature" data-testid="literature-workspace">
    <header className="lit-header glass-surface">
      <nav className="lit-tabs" role="tablist" aria-label="文献工具">
        {tabs.map(([id,icon,label])=><button key={id} type="button" role="tab" aria-selected={tab===id}
          data-active={tab===id} className="lit-tab-btn" onClick={()=>{
            if(id!==tab){stop();setMessage("");setWarnings([]);setRows([]);choose(id);}
          }}><Icon name={icon} size={15}/>{label}</button>)}
      </nav>
      <button className="web-vpn" type="button" onClick={openCampusSettings} data-ready={connected}>
        <Icon name="shield" size={15}/>WebVPN{connected?" · 已启用":""}</button>
    </header>
    {tab==="citations"?<div className="lit-body"><CitationsTab api={api} records={index} externalTarget={target} onJumpToSearch={fill}/></div>:
    <section className="web-body" data-empty={empty}>
      <div className="web-wrap">
        {empty&&<h2>{tab==="search"?"查找文献":"检索原文片段"}</h2>}
        <form className="web-search" onSubmit={e=>{e.preventDefault();void run();}}>
          <Icon name="search" size={20}/>
          <input ref={input} aria-label="文献检索词" value={query} disabled={running}
            placeholder={tab==="search"?"输入关键词、DOI 或自然语言，例如“找 20 篇关于机器学习的论文”":"输入要在公开网页或 PDF 中查找的内容"}
            onChange={e=>{setQuery(e.target.value);setAmount("");}}/>
          <label><input type="number" min="1" step="1" aria-label="检索篇数" value={amount}
            placeholder={String(requestedPaperCount(query)??12)} disabled={running} onChange={e=>setAmount(e.target.value)}/> 篇</label>
          {running?<button key="stop" className="button secondary-button" type="button" onClick={stop}>停止</button>:
            <button key="search" className="button primary-button" type="submit" disabled={!api||!query.trim()}>检索</button>}
        </form>
        <div className="web-options">
          <span role="status">{running?status:message||(!api?"请在桌面版中联网检索":"")}</span>
          {!empty&&rows.length>0&&<button type="button" onClick={()=>exportReferences(rows)} title="可导入 Zotero">导出 RIS</button>}
          {tab==="search"&&<select aria-label="检索排序" value={sort} disabled={running} onChange={e=>{
            setSort(e.target.value as typeof sort);setRows([]);setMessage("");setWarnings([]);
          }}><option value="relevance">相关性优先</option><option value="date">最新优先</option><option value="citations">高被引优先</option></select>}
        </div>
        {!!warnings.length&&<div role="status" className="web-warnings">{warnings.join(" ")}</div>}
        {empty&&history.length>0&&<div className="web-history">
          <div><span>最近检索</span><button type="button" onClick={()=>void api?.clearSearchHistory().then(()=>setHistory([]))}>清空</button></div>
          {history.slice(0,6).map(h=><button type="button" key={h.id} onClick={()=>fill(h.query)}>{anonymizeText(h.query)}</button>)}
        </div>}
        <ol className="web-results">{rows.map((r,i)=><li key={r.id+i}>
          <span>{i+1}</span><article>
            <h3><ArticleLink api={api} record={r}>{anonymizeText(r.title)}</ArticleLink></h3>
            <div>{[r.year,r.journal,r.authors.slice(0,3).join(", "),r.doi,r.isPreprint&&"预印本"].filter(Boolean).join(" · ")}</div>
            {r.section?<p><b>{r.section}　</b>{anonymizeText(r.abstract)}</p>:r.abstract&&<details>
              <summary>摘要</summary><p>{anonymizeText(r.abstract)}</p></details>}
            {r.previewPaperId&&<button type="button" onClick={()=>onOpenInPreview(r.previewPaperId!)}>阅读本地 PDF</button>}
            {r.doi&&!r.section&&<button type="button" onClick={()=>{setTarget({seq:Date.now(),doi:r.doi,title:r.title});choose("citations");}}>追踪引文</button>}
          </article>
        </li>)}</ol>
      </div>
    </section>}
  </div>;
}
export default LiteratureWorkspace;
