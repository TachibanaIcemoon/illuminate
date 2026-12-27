import {Fragment,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {anonymizeText} from "../../shared/anonymize";
import {tokenizeScientificRichText} from "../../shared/literature/chemicalFormulaTypography";
import type {LibraryState} from "../app/useLibrary";
import {Icon} from "../components/Icon";
import {downloadText} from "../utils/download";
import {clipsMarkdown,findClips,listClippings,updateClipping,type Clipping} from "./clippings";
import type {ReadingRequest} from "./roomRoute";
import {ReadingError,useReadingTask} from "./readingModel";
import {confirmSources,newCoverage,ReadingIndex} from "./sources";
import {validDestination,type SourceTrail} from "./trace";
import "./clippings.css";

interface Props {
  library:LibraryState;
  request:ReadingRequest;
  open:(id:string,page:number,quote:string,trail:SourceTrail)=>void;
  back:()=>void;
  onDirty:(dirty:boolean)=>void;
}

function renderChemText(text:string):ReactNode {
  if(!text)return "";
  const tokens=tokenizeScientificRichText(text);
  if(tokens.length===0)return text;
  if(tokens.length===1&&tokens[0].kind==="text")return tokens[0].value;
  return tokens.map((tok,i)=>tok.kind==="sub"?<sub key={i}>{tok.value}</sub>:
    tok.kind==="sup"?<sup key={i}>{tok.value}</sup>:<Fragment key={i}>{tok.value}</Fragment>);
}
export function ClippingsView({library,request,open,back,onDirty}:Props){
  const {projectID,readOnly}=request;
  const [items,setItems]=useState<Clipping[]>([]);
  const [query,setQuery]=useState(request.clips?.query??"");
  const [loaded,setLoaded]=useState(false);
  const [active,select]=useState(request.clips?.id??"");
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState("");
  const [removing,setRemoving]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  const [approval,approve]=useState(false);
  const [preview,showPreview]=useState(false);
  const [withNotes,includeNotes]=useState(false);
  const [saved,setSaved]=useState("");
  const scroll=useRef<HTMLDivElement>(null);
  const {run,busy,stop,progress,issue,setIssue}=useReadingTask();
  const papers=useMemo(()=>new Map(library.library.papers.map(p=>[p.id,p])),[library.library.papers]);
  const available=(item:Clipping)=>validDestination(item,papers.get(item.ref.id));
  const matches=useMemo(()=>findClips(items,query),[items,query]);
  const current=matches.find(c=>c.id===active)??matches[0];
  const dirty=editing&&!!current&&current.note!==draft;
  const locked=dirty||busy||preview;
  const ready=matches.filter(available);
  const chosen=ready.filter(c=>selected.includes(c.id));
  const setCurrent=(id:string)=>{
    select(id);setEditing(false);setRemoving(false);setIssue("");setSaved("");
  };

  useEffect(()=>{
    let alive=true;
    void listClippings(projectID).then(list=>{
      if(!alive)return;
      setItems(list);setLoaded(true);
      if(request.clips?.id)requestAnimationFrame(()=>scroll.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"}));
    },()=>{if(alive){setLoaded(true);setIssue("没有读到本项目的摘录，请重新打开。");}});
    return ()=>{alive=false;};
  },[projectID,request.clips?.id,setIssue]);
  useEffect(()=>{
    onDirty(dirty);
    return ()=>onDirty(false);
  },[onDirty,dirty]);

  const modify=(note:string|null)=>{
    if(!current||busy||readOnly)return;
    void run("保存中…",async task=>{
      const next=await updateClipping(projectID,current,note);
      task.signal.throwIfAborted();
      setItems(prev=>next?prev.map(c=>c.id===next.id?next:c):prev.filter(c=>c.id!==current.id));
      setCurrent(next?.id??"");
      setSaved(next?"批注已保存":"已从项目移除摘录，原 PDF 已保留。");
      if(!next)setSelected(prev=>prev.filter(id=>id!==current.id));
    });
  };
  const locate=()=>{
    if(!current||!available(current)||locked)return;
    const cursor=ready.findIndex(item=>item.id===current.id);
    const trail:SourceTrail={kind:"clips",resultID:current.id,cursor,
      items:ready.map(c=>({ref:c.ref,page:c.page,quote:c.quote,rowID:c.id})),query};
    open(current.ref.id,current.page,current.quote,trail);
  };
  const exportList=()=>{
    if(readOnly||!approval||!chosen.length||busy)return;
    void run("正在核对 PDF 与页码…",async task=>{
      const api=library.desktopAPI?.pdf;
      if(!api)throw new ReadingError("请在桌面端打开源文献。");
      const index=new ReadingIndex();
      const scope=[...new Set(chosen.map(c=>c.ref.id))].map(id=>newCoverage(papers.get(id)!));
      try{
        await confirmSources(library.libraryRef.current.papers,scope,chosen,index,api,task.signal);
        task.signal.throwIfAborted();
        downloadText("illuminate-文献摘录.md",clipsMarkdown(chosen,withNotes),"text/markdown;charset=utf-8");
        showPreview(false);approve(false);
      }finally{index.clear();}
    });
  };
  return <section className="rr-clips" aria-label="项目原文摘录">
    <div className="rr-clips-bar">
      <button type="button" className="rr-quiet" disabled={locked} onClick={back}>
        <Icon name="arrow-right" size={14} style={{transform:"rotate(180deg)"}}/>返回</button>
      <strong>原文摘录</strong><span className="rr-muted">{matches.length} 条</span>
      <div className="rr-spacer"/>
      {!readOnly&&!!items.length&&<button type="button" disabled={!chosen.length||locked}
        onClick={()=>{showPreview(true);approve(false);includeNotes(false);setEditing(false);setSaved("");setIssue("");}}>
        <Icon name="download" size={14}/>导出所选{chosen.length?" · "+chosen.length:""}</button>}
    </div>
    {issue&&<p className="rr-error" role="alert">{issue}</p>}
    {!!saved&&<p className="rr-done" role="status">{saved}</p>}
    {busy&&<div role="status" className="rr-working">{progress}
      {preview&&<button type="button" className="rr-link" onClick={stop}>停止</button>}
    </div>}
    {!loaded?<div className="rr-blank">读取摘录…</div>:!items.length?
      <div className="rr-blank"><Icon name="bookmark" size={27}/><strong>还没有摘录</strong>
        <p>在论文中选中文字，点「摘录」即可保留原句和页码。</p>
      </div>:preview?<section className="rr-share">
        <header><strong>导出预览 · {chosen.length} 条</strong>
          <label><input type="checkbox" checked={withNotes} disabled={busy} aria-label="包含我的批注"
            onChange={e=>{includeNotes(e.currentTarget.checked);approve(false);}}/>包含我的批注</label>
        </header>
        <pre>{clipsMarkdown(chosen,withNotes)}</pre>
        <footer className="rr-actions">
          <label><input type="checkbox" checked={approval} disabled={busy} onChange={e=>approve(e.target.checked)}/>
            已核对摘录和分享范围</label>
          <div className="rr-spacer"/>
          <button type="button" disabled={busy} onClick={()=>{showPreview(false);approve(false);setIssue("");}}>返回</button>
          <button type="button" className="rr-primary" disabled={busy||!approval||!chosen.length} onClick={exportList}>导出 Markdown</button>
        </footer>
      </section>:<div className="rr-clips-body">
      <aside aria-label="本项目摘录列表">
        <label className="rr-search"><Icon name="search" size={15}/>
          <input type="search" aria-label="筛选摘录" placeholder="题名、原句或批注" value={query} disabled={locked}
            onChange={e=>{setQuery(e.target.value);setCurrent("");setSelected([]);}}/>
        </label>
        {!readOnly&&<label className="rr-clip-all"><input type="checkbox" disabled={!ready.length||locked}
          checked={!!ready.length&&chosen.length===ready.length} onChange={e=>setSelected(e.target.checked?ready.map(c=>c.id):[])}/>
          选择可核对的摘录 · {ready.length}</label>}
        <div ref={scroll} className="rr-clip-scroll">
          {matches.map(item=><div key={item.id} className="rr-clip-line" data-current={item===current}>
            {!readOnly&&<input type="checkbox" disabled={!available(item)||locked}
              aria-label={"选择摘录 "+anonymizeText(item.ref.title)+" 第 "+item.page+" 页"} checked={selected.includes(item.id)}
              onChange={e=>setSelected(e.target.checked?[...selected,item.id]:selected.filter(id=>id!==item.id))}/>}
            <button type="button" disabled={locked} aria-current={item===current}
              onClick={()=>setCurrent(item.id)}>
              <strong>{renderChemText(anonymizeText(item.ref.title))}</strong>
              <span>{renderChemText(anonymizeText(item.quote))}</span>
              <small>第 {item.page} 页 · {available(item)?item.note?"有批注":"原文":"来源已变化"}</small>
            </button>
          </div>)}
        </div>
      </aside>
      {!current?<div className="rr-blank">未找到匹配的摘录</div>:
        <article className="rr-clip-reader" key={current.id}>
          <div><small>{current.ref.attachmentRole==="supplement"?"补充材料":"正文"} · 第 {current.page} 页</small>
          <h3>{renderChemText(anonymizeText(current.ref.title))}</h3>
          {current.ref.doi&&<p className="rr-muted">DOI {anonymizeText(current.ref.doi)}</p>}
          <blockquote>{renderChemText(anonymizeText(current.quote))}</blockquote>
          {available(current)?<button type="button" className="rr-link" disabled={locked} onClick={locate}>
            <Icon name="book" size={15}/>在 PDF 中查看<Icon name="arrow-right" size={14}/></button>:
            <p className="rr-warning">来源已移除或标识变化，仍可查看保存时的原句。</p>}
          <section className="rr-clip-notes">
            <header><b>我的批注</b><span className="rr-spacer"/>
              {!readOnly&&!editing&&<button type="button" className="rr-link" disabled={busy}
                onClick={()=>{setEditing(true);setDraft(current.note);setRemoving(false);setSaved("");}}>
                <Icon name="compose" size={14}/>{current.note?"编辑批注":"写批注"}</button>}</header>
            {editing?<><textarea autoFocus rows={5} value={draft} aria-label="摘录批注" maxLength={3000}
              disabled={busy} onChange={e=>setDraft(e.target.value)}/>
              <div><button type="button" onClick={()=>setEditing(false)} disabled={busy}>取消</button>
              <button type="button" className="rr-primary" disabled={busy||!dirty} onClick={()=>modify(draft)}>保存批注</button></div></>:
              current.note?<p>{renderChemText(anonymizeText(current.note))}</p>:<small>尚未添加</small>}
          </section>
          {!editing&&!readOnly&&<footer>
            {removing?<><span>仅移除此摘录和批注</span>
              <button type="button" disabled={busy} onClick={()=>setRemoving(false)}>取消</button>
              <button type="button" className="rr-exclude" disabled={busy} onClick={()=>modify(null)}>确认移除</button>
            </>:<button type="button" disabled={busy} className="rr-quiet" onClick={()=>setRemoving(true)}>移除摘录</button>}
          </footer>}</div>
        </article>}
    </div>}
  </section>;
}
