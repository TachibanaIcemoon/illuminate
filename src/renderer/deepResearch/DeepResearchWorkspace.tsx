import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {anonymizeText as display} from "../../shared/anonymize";
import type {Paper} from "../../shared/models";
import {Icon} from "../components/Icon";
import {ArticleLink} from "../literature/ArticleLink";
import {downloadText,downloadBlob} from "../utils/download";
import type {DeepDesk} from "./desk";
import {depths,phases,reportText,scopes,sourceLabel,type Depth,type ProjectResearch,type Scope} from "./record";
import "./deep.css";

interface Props {
  desk:DeepDesk;
  projectID:string;
  papers:readonly Paper[];
  document?:{id:string;token:number};
  onSettings:()=>void;
  onPaper:(id:string,page?:number,quote?:string)=>void;
}
const examples=[
  ["比较研究","钠离子电池与磷酸铁锂电池在低温环境下的表现有何差异？"],
  ["梳理进展","近五年图神经网络在小样本任务中的研究有哪些进展？"],
  ["核查争议","四天工作制能否持续提高生产率？比较支持与反对的证据。"],
];
const labels={running:"进行中",paused:"已暂停",failed:"待处理",complete:"已完成"};
type Tab="report"|"sources"|"log";
const when=(value:number)=>new Date(value).toLocaleString("zh-CN",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
const credit=(r:ProjectResearch)=>new Set(r.findings.map(f=>f.source)).size;
function Compass(){
  return <svg width="64" height="64" fill="none" viewBox="0 0 80 80" aria-hidden="true">
    <defs><linearGradient id="deep-needle" x1="0%" y1="0%" x2="85%" y2="95%">
      <stop stopColor="#67effc"/><stop offset=".5" stopColor="#167cf4"/><stop offset="1" stopColor="#244fce"/>
    </linearGradient></defs>
    <circle cx="40" cy="40" r="34" stroke="currentColor" opacity=".23"/>
    <circle cx="40" cy="40" r="28" stroke="currentColor" opacity=".4" strokeWidth="2" strokeDasharray="1,5.28"/>
    <path fill="url(#deep-needle)" d="M62 17 48 48 18 63 32 32Z"/>
    <path d="M62 17 40 40 32 32Z" fill="#a7f5ff"/><path d="M18 63 40 40 48 48Z" fill="#103995" opacity=".54"/>
    <circle cx="40" cy="40" r="4.3" fill="white"/>
    <path fill="currentColor" d="M65 3Q66 13 76 14Q66 15 65 25Q64 15 54 14Q64 13 65 3Z"/>
  </svg>;
}
export default function DeepResearchWorkspace({desk,projectID:id,papers,document:target,onSettings,onPaper}:Props){
  const state=useSyncExternalStore(desk.subscribe,()=>desk.read(id));
  const {draft,history,loaded}=state;
  const [historyOpen,setHistory]=useState(false);
  const [notice,notify]=useState("");
  const [engine,setEngine]=useState("公开检索");
  const [tab,changeTab]=useState<Tab>("log");
  const [focus,setFocus]=useState<number>();
  const [format,setFormat]=useState("docx");
  const [exporting,setExporting]=useState(false);
  const [filter,setFilter]=useState("");
  const [paperFilter,setPaperFilter]=useState("");
  const [confirm,setConfirm]=useState<string>();
  const input=useRef<HTMLTextAreaElement>(null);
  const area=useRef<HTMLElement>(null);
  const selected=history.find(x=>x.id===state.current);
  const active=history.find(x=>x.status==="running");
  const edit=(change:Partial<typeof draft>)=>desk.edit(id,change);
  useEffect(()=>{void desk.load(id);},[id,desk]);
  useEffect(()=>{
    if(loaded&&target){desk.select(id,target.id);setHistory(false);}
  },[target?.token,desk,id,loaded]);
  useEffect(()=>{
    const refresh=()=>void window.illuminate?.literature?.webPreferences?.().then(p=>setEngine(p.engine==="openai"?"OpenAI 联网搜索":"公开检索")).catch(()=>undefined);
    refresh();window.addEventListener("illuminate:campus-session",refresh);
    return ()=>window.removeEventListener("illuminate:campus-session",refresh);
  },[]);
  useEffect(()=>{
    setHistory(false);setFocus(undefined);notify("");
    changeTab(selected?.report?"report":"log");
  },[selected?.id,selected?.report!==undefined]);
  useEffect(()=>{
    if(focus&&tab==="sources"){
      area.current?.querySelector('[data-evidence="'+focus+'"]')?.scrollIntoView({block:"center"});
    }else area.current?.scrollTo({top:0});
  },[tab,focus,historyOpen,selected?.id]);
  function choose(next:Tab,n?:number){changeTab(next);setFocus(n);}
  function show(key?:string){setHistory(false);setConfirm(undefined);desk.select(id,key);}
  function repeat(r:ProjectResearch){
    edit({topic:r.topic,scope:r.scope,depth:r.depth,paperIDs:r.paperIDs.filter(k=>papers.some(p=>p.id===k))});show();
  }
  const selectedIDs=draft.paperIDs.filter(key=>papers.some(p=>p.id===key));
  async function saveReport(record:ProjectResearch){
    const name="深度调研 - "+display(record.title);
    setExporting(true);
    try{
      if(format==="md"){downloadText(name+".md",reportText(record));return;}
      const {wordReport,evidenceWorkbook}=await import("./export");
      const bytes=format==="docx"?Uint8Array.from(wordReport(record)):await evidenceWorkbook(record);
      const type="application/vnd.openxmlformats-officedocument."+(format==="docx"?"wordprocessingml.document":"spreadsheetml.sheet");
      downloadBlob(name+"."+format,new Blob([bytes],{type}));
    }catch{notify("报告导出失败，请重新尝试。");}
    finally{setExporting(false);}
  }
  const message=state.issue||notice;
  const matches=history.filter(item=>item.topic.toLowerCase().includes(filter.toLowerCase().trim()));
  const byTitle=papers.filter(p=>p.title.toLowerCase().includes(paperFilter.toLowerCase().trim()));
  const onSubmit=()=>{if(draft.topic.trim()&&!active)void desk.run(id);};
  return <section className="deep-page" aria-label="深度调研" data-testid="deep-research">
    <header className="deep-bar">
      <button className="deep-home" type="button" onClick={()=>show()}><Compass/>深度调研</button>
      <div className="deep-actions">
        {active&&(!selected||active.id!==selected.id||historyOpen)&&<button onClick={()=>show(active.id)}><i className="deep-dot"/>{phases[active.phase]}</button>}
        <button aria-pressed={historyOpen} onClick={()=>{setHistory(!historyOpen);setConfirm(undefined);setFilter("");}}><Icon name="history" size={16}/>历史记录</button>
        {(selected||historyOpen)&&<button className="deep-light" onClick={()=>show()}><Icon name="plus" size={15}/>新调研</button>}
      </div>
    </header>
    {message&&<div className="deep-warning" role="alert">{message}{!loaded&&<button onClick={()=>void desk.load(id)}>重试</button>}</div>}
    <main className="deep-scroll" ref={area}>
    {!loaded?<div className="deep-empty">{state.issue?"暂时无法加载历史记录。":"正在读取本项目的调研记录…"}</div>:
      historyOpen?<div className="deep-main deep-history">
        <div className="deep-title"><h2>调研记录</h2><input type="search" aria-label="筛选本项目调研" placeholder="搜索调研问题" value={filter} onChange={e=>setFilter(e.target.value)}/></div>
        {!matches.length&&<p className="deep-empty">{filter?"未找到匹配的记录。":"本项目还没有调研记录。"}</p>}
        {matches.map(item=><div key={item.id} className="deep-history-line">
          <button className="deep-job" onClick={()=>show(item.id)}><b>{display(item.title)}</b>
            <small>{when(item.updatedAt)} · {labels[item.status]} · {item.sources.length} 条来源</small></button>
          {confirm===item.id?<><button onClick={()=>setConfirm(undefined)}>取消</button>
            <button className="deep-danger" disabled={!!active} onClick={()=>void desk.remove(id,item.id).catch(()=>notify("无法删除这份调研。"))}>确认删除</button></>:
            <button disabled={!!active} aria-label={"删除调研 "+display(item.title)} onClick={()=>setConfirm(item.id)}>删除</button>}
        </div>)}
      </div>:!selected?<div className="deep-landing">
        <div className="deep-intro"><Compass/><h1>Deep Research</h1></div>
        <form className="deep-composer" onSubmit={e=>{e.preventDefault();onSubmit();}}>
          <textarea ref={input} rows={3} maxLength={1200} value={draft.topic} aria-label="调研问题"
            placeholder="你想深入了解什么？可以写明时间范围、比较对象和关注的争议。" onChange={e=>edit({topic:e.target.value})}
            onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();onSubmit();}}}/>
          <div className="deep-options">
            <label><Icon name="search" size={15}/><select aria-label="检索范围" value={draft.scope}
              onChange={e=>edit({scope:e.target.value as Scope})}>{Object.entries(scopes).map(([v,name])=><option key={v} value={v}>{name}</option>)}</select></label>
            <label><Icon name="sliders" size={15}/><select aria-label="调研深度" value={draft.depth}
              onChange={e=>edit({depth:Number(e.target.value) as Depth})}>{Object.entries(depths).map(([v,name])=><option key={v} value={v}>{name} · {v} 轮</option>)}</select></label>
            <button type="submit" className="deep-primary" disabled={!draft.topic.trim()||!!active}>开始调研<Icon name="arrow-right" size={16}/></button>
          </div>
        </form>
        {papers.length>0&&<details className="deep-local"><summary><Icon name="paperclip" size={15}/>{selectedIDs.length?"附加 "+selectedIDs.length+" 篇项目论文":"附加项目论文"}<Icon name="chevron" size={13}/></summary>
          <input type="search" placeholder="按标题搜索，最多附加 4 篇" aria-label="查找项目论文" value={paperFilter} onChange={e=>setPaperFilter(e.target.value)}/>
          <div>{byTitle.map(p=><label key={p.id}><input type="checkbox" checked={selectedIDs.includes(p.id)}
            disabled={selectedIDs.length>=4&&!selectedIDs.includes(p.id)}
            onChange={e=>edit({paperIDs:e.target.checked?[...selectedIDs,p.id]:selectedIDs.filter(k=>k!==p.id)})}/>{display(p.title)}</label>)}</div>
        </details>}
        <p className="deep-privacy">{engine} · 最多 {draft.depth} 轮，{draft.depth*2} 个检索词。{draft.depth===3&&"深入模式额外逐段复核。"}调研问题与资料片段会交给当前模型，可能产生费用。记录保存在本项目。
          {selectedIDs.length>0&&"选中论文的片段仅用于最后的分析，不参与公开检索。"}</p>
        <div className="deep-examples">{examples.map(([label,text])=><button type="button" key={label} title={text} onClick={()=>{edit({topic:text});input.current?.focus();}}>
          <span>{label}</span><span>{text}</span><Icon name="arrow-right" size={14}/></button>)}</div>
      </div>:<div className="deep-main">
        <div className="deep-status" role="status">
          {selected.status==="running"&&<i className="deep-dot"/>}
          {selected.status==="running"?(state.stopping?"正在暂停":phases[selected.phase]):labels[selected.status]}
          <span>·</span>{when(selected.createdAt)}<span>·</span>{scopes[selected.scope]}<span>·</span>{selected.passes.length}/{selected.depth} 轮
        </div>
        <h1>{display(selected.topic)}</h1>
        <div className="deep-actions deep-output">
          {selected.status==="running"?<button disabled={state.stopping} onClick={()=>desk.stop(id)}><Icon name="pause"/>暂停</button>:
            !selected.report&&<button className="deep-primary" disabled={!!active} onClick={()=>void desk.run(id,selected.id)}><Icon name="play"/>继续调研</button>}
          {selected.report&&<>
            <div className="deep-export">
              <button className="deep-light" disabled={exporting} onClick={()=>void saveReport(selected)}><Icon name="download"/>导出报告</button>
              <select aria-label="报告格式" value={format} onChange={e=>setFormat(e.target.value)}>
                <option value="docx">Word</option><option value="xlsx">Excel</option><option value="md">Markdown</option>
              </select>
            </div>
            <button onClick={()=>void navigator.clipboard.writeText(reportText(selected)).then(()=>{notify("已复制报告");window.setTimeout(()=>notify(""),1600);},()=>notify("无法复制，请使用导出。"))}><Icon name="copy"/>复制</button>
          </>}
          {selected.status!=="running"&&<button onClick={()=>repeat(selected)}><Icon name="compose"/>调整问题</button>}
        </div>
        {selected.error&&<div role="alert" className="deep-warning">{selected.error}
          {/配置|模型连接/.test(selected.error)&&<button onClick={onSettings}>设置</button>}</div>}
        <nav className="deep-tabs" aria-label="调研内容">
          {selected.report&&<button aria-pressed={tab==="report"} onClick={()=>choose("report")}>报告</button>}
          <button aria-pressed={tab==="sources"} onClick={()=>choose("sources")}>来源 {selected.sources.length}</button>
          <button aria-pressed={tab==="log"} onClick={()=>choose("log")}>调研过程</button>
        </nav>
        {tab==="report"&&selected.report?<article className="deep-report">
          <p className="deep-note">已核对 {credit(selected)} 个来源中的 {selected.findings.length} 条原文摘录。点击编号查看证据。</p>
          {selected.report.sections.map((p,i)=><section key={i}><h2>{display(p.title)}</h2>
            <p>{display(p.text)} {p.refs.map(n=><button key={n} className="deep-ref" aria-label={"查看来源 "+n} title={display(selected.sources[n-1].title)} onClick={()=>choose("sources",n)}>{n}</button>)}</p></section>)}
          {selected.report.questions.length>0&&<section><h2>仍需核实</h2>{selected.report.questions.map((q,i)=><p key={i}>{display(q)}</p>)}</section>}
          <small>引文核对仅确认原句存在，请结合原文判断结论。</small>
        </article>:tab==="sources"?<section className="deep-sources">
          {!selected.sources.length&&<p>尚未收集到资料。</p>}
          {selected.sources.map(s=><article data-evidence={s.id} data-focus={focus===s.id} key={s.id}>
            <b>{s.id}</b><div>
            <h3>{s.kind==="local"?<button disabled={!papers.some(p=>p.id===s.paperID)} onClick={()=>onPaper(s.paperID!,s.page,selected.findings.find(f=>f.source===s.id)?.quote)}>{display(s.title)} ↗</button>:
              <ArticleLink record={s}>{display(s.title)}</ArticleLink>}</h3>
            <small>{[s.year,display(s.origin),sourceLabel(s),s.doi].filter(Boolean).join(" · ")}</small>
            {s.excerptUrl&&s.excerptUrl!==s.url&&<div><ArticleLink record={{url:s.excerptUrl}}>片段原址</ArticleLink></div>}
            {selected.findings.filter(f=>f.source===s.id).map((f,i)=><div key={i} className="deep-proof">
              <p><strong>{f.stance==="limit"?"局限":f.stance==="conflict"?"分歧":"依据"}</strong>{display(f.claim)}</p>
              <blockquote>{display(f.quote)}</blockquote></div>)}
            {s.text&&<details><summary>查看所读片段</summary><p>{display(s.text)}</p></details>}
            {focus===s.id&&selected.report&&<button className="deep-back" onClick={()=>choose("report")}>返回报告</button>}
          </div></article>)}
        </section>:<section className="deep-log">
          {!selected.passes.length&&<p>{selected.status==="running"?"正在将调研问题拆成可独立检索的方向。":"尚未获取检索计划。"}</p>}
          {selected.passes.map((pass,i)=><article key={i}><h3>第 {i+1} 轮 · {i?"补充核查":"初步检索"}</h3>
            {pass.leads.map((l,j)=><div key={j} className="deep-lead">
              <Icon name={l.channel==="papers"?"library":"search"} size={17}/>
              <div><b>{display(l.question)}</b><small>{display(l.query)}</small>{l.warning&&<small>{display(l.warning)}</small>}</div>
              <small>{l.found===undefined?(selected.status==="running"?"查阅中":"待检索"):"新增 "+l.found+" 条"}</small>
            </div>)}
            {!!pass.gaps?.length&&<div className="deep-gaps"><b>证据缺口</b>{pass.gaps.map((g,j)=><p key={j}>{display(g)}</p>)}</div>}
          </article>)}
          {selected.findings.length>0&&<p>已在 {credit(selected)} 个来源中定位到 {selected.findings.length} 条原句。</p>}
        </section>}
        {!!selected.notes.length&&<div className="deep-note">{selected.notes.map((n,i)=><p key={i}>{display(n)}</p>)}</div>}
      </div>}
    </main>
  </section>;
}
