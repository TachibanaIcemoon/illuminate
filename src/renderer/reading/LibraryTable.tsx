import {LibraryCare} from "./LibraryCare";
import {collapseEditions} from "./versions";
import {anonymizeText as mask} from "../../shared/anonymize";
import {tokenizeScientificRichText} from "../../shared/literature/chemicalFormulaTypography";
import {Fragment, type ReactNode, useEffect, useMemo, useRef, useState} from "react";
import type {Paper, PaperFolder} from "../../shared/models";
import {Icon, type IconName} from "../components/Icon";
import {downloadText} from "../utils/download";
import {
  CITATION_EXPORT_META,NO_FOLDER,bibliography,catalogPapers,duplicateHints,normalizeTerm,paperMatches,parseTags,stateOf,statusNames,suggestedTags,
  type CatalogFilter,type CitationExportFormat,type PaperChange,type ReadingState,type Shelf,type Sort,
} from "./catalog";
import {SmartTags} from "./SmartTags";
import {smartPapers,expandSearch} from "./intelligence";
import {useReadingTask} from "./readingModel";
import type { ReadingRequest, ReadingView } from "./roomRoute";

export interface LibraryTableProps {
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  projectIDs: ReadonlySet<string>;
  picked: Paper[];
  filter: CatalogFilter;
  updateFilter(filter: CatalogFilter):void;
  pick(ids:string[]):void;
  edit(change:PaperChange,ids?:string[]):Promise<void>;
  readOnly:boolean;
  active:boolean;
  request?:ReadingRequest;
  model:string;
  graph():void;
  importPDFs():void;
  direct:readonly string[];
  projectName:string;
  associate(ids:string[],link:boolean):Promise<void>;
  openPaper(id:string):void;
  changeView(tab:ReadingView):void;
}

const shelves: readonly [Shelf,string,IconName][]=[
  ["all","全部文献","library"],["project","本项目","folder"],["favorite","我的收藏","star"],
  ["inbox","待读","history"],["reading","在读","book"],["done","已读","check"],
  ["supplement","补充材料","paperclip"],["duplicates","重复线索","copy"],
];
const pageSize=60;

function renderScientificText(text:string):ReactNode{
  if(!text)return text;
  const tokens=tokenizeScientificRichText(text);
  if(tokens.length===1&&tokens[0]?.kind==="text")return tokens[0].value;
  return tokens.map((tok,i)=>
    tok.kind==="sub"?<sub key={i} style={{lineHeight:0}}>{tok.value}</sub>:
    tok.kind==="sup"?<sup key={i} style={{lineHeight:0}}>{tok.value}</sup>:
    <Fragment key={i}>{tok.value}</Fragment>
  );
}

export function LibraryTable(props:LibraryTableProps) {
  const {papers,folders,projectIDs,filter,updateFilter,picked,pick,openPaper,changeView,readOnly}=props;
  const duplicates=useMemo(()=>duplicateHints(papers),[papers]);
  const tags=useMemo(()=> {
    const counts=new Map<string,{text:string;count:number}>();
    for(const paper of papers)for(const tag of paper.tags??[]){
      const key=normalizeTerm(tag),prev=counts.get(key);
      counts.set(key,{text:prev?.text??tag,count:(prev?.count??0)+1});
    }
    return [...counts.values()].sort((a,b)=>b.count-a.count||a.text.localeCompare(b.text));
  },[papers]);
  const [reviewSelection,setReviewSelection]=useState(false);
  const reviewing=reviewSelection&&picked.length>0;
  const [related,setRelated]=useState(false);
  const [terms,setTerms]=useState<string[]>([]);
  const [organize,setOrganize]=useState(false);
  const intent=useRef<ReadingRequest|undefined>(undefined);
  const [action,setAction]=useState<PaperChange["kind"]|"associate"|"export"|"">("");
  const expansion=useReadingTask();
  const {active,request}=props;
  const useSmart=related&&!!filter.query.trim();
  const filtered=useMemo(()=>catalogPapers(papers,useSmart?{...filter,query:""}:filter,projectIDs,duplicates),[papers,filter,projectIDs,duplicates,useSmart]);
  const ranked=useMemo(()=>useSmart?smartPapers(filtered,filter.query,terms):[],[useSmart,filtered,filter.query,terms]);
  const matchedTerms=useMemo(()=>new Map(ranked.map(item=>[item.paper.id,item.matches])),[ranked]);
  const listed=useMemo(()=>useSmart?ranked.map(item=>item.paper):filtered,[useSmart,ranked,filtered]);
  const [care,inspect]=useState(false);
  const [merge,collapse]=useState(false);
  const matches=useMemo(()=>reviewing?picked:merge?collapseEditions(listed):listed,[reviewing,picked,listed,merge]);
  useEffect(()=>{
    setTerms([]);
    expansion.stop();expansion.setIssue("");
  },[filter.query,related,expansion.stop,expansion.setIssue]);
  useEffect(()=>{
    if(!active){expansion.stop();setOrganize(false);return;}
    if(!request||request===intent.current)return;
    if((request.associate||request.organize)&&request.ids?.length&&request.ids.join()!==picked.map(p=>p.id).join())return;
    intent.current=request;
    setReviewSelection(!!request.associate);
    if(request.organize&&picked.length&&!request.readOnly&&!request.offline)setOrganize(true);
    setAction(request.associate&&!request.readOnly&&picked.length?"associate":"");
    if(request.related)setRelated(true);
  },[active,request,picked,expansion.stop]);
  const selected=useMemo(()=>new Set(picked.map(p=>p.id)),[picked]);
  const [limit,setLimit]=useState(pageSize);
  const [tagValue,setTagValue]=useState("");
  const [folder,setFolder]=useState("");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const scroll=useRef<HTMLDivElement>(null);
  const all=useRef<HTMLInputElement>(null);
  const selectedInView=matches.filter(p=>selected.has(p.id)).length;
  const hiddenCount=picked.length-selectedInView;
  const allChecked=!!matches.length && selectedInView===matches.length;
  const change=(partial:Partial<CatalogFilter>)=>{setReviewSelection(false);updateFilter({...filter,...partial});};
  const show=(next:typeof action)=>{setAction(next);setError("");setNotice("");};
  useEffect(()=>{
    if(all.current)all.current.indeterminate=selectedInView>0 && !allChecked;
  },[selectedInView,allChecked]);
  useEffect(()=>{setLimit(pageSize);scroll.current?.scrollTo({top:0});},[filter,reviewing]);
  useEffect(()=>{if(!picked.length){setAction("");setReviewSelection(false);}},[picked.length]);
  const toggle=(ids:string[],add:boolean)=>{
    const next=new Set(selected);
    for(const id of ids)if(add)next.add(id);else next.delete(id);
    show("");pick([...next]);
  };
  const submit=async (change:PaperChange) => {
    if (readOnly || saving || !selected.size) return;
    setSaving(true);setError("");
    try {
      if ((change.kind==="tag" || change.kind==="untag") && !change.tags.length) throw Error("请输入至少一个标签。");
      await props.edit(change);
      setAction("");setTagValue("");setNotice("已保存到本地文献库");
    } catch(e) { setError(e instanceof Error?e.message:"保存失败，请重试。"); }
    finally {setSaving(false);}
  };
  const direct=useMemo(()=>new Set(props.direct),[props.direct]);
  const pinned=picked.filter(p=>direct.has(p.id));
  const unpinned=picked.filter(p=>!direct.has(p.id));
  const changeLinks=async(link:boolean)=>{
    if(readOnly||saving)return;
    const ids=(link?unpinned:pinned).map(p=>p.id);
    if(!ids.length)return;
    setSaving(true);setError("");
    try{
      await props.associate(ids,link);
      show("");setReviewSelection(false);setNotice(link?"已关联 "+ids.length+" 篇，原文件夹保持不变。":"已取消 "+ids.length+" 篇的单篇关联。文件夹和对话关联仍保留。");
    }catch(error){setError(error instanceof Error?error.message:"项目关联未保存，请重试。");}
    finally{setSaving(false);}
  };
  const useTags=()=>{
    try {
      const tags=parseTags(tagValue.split(/[,，;；]/));
      void submit({kind:action==="untag"?"untag":"tag",tags});
    }catch(e){setError(e instanceof Error?e.message:"请检查标签。");}
  };
  const exportReferences=(format:CitationExportFormat)=>{
    const meta=CITATION_EXPORT_META[format];
    downloadText("illuminate-参考文献."+meta.ext,bibliography(picked,format),meta.mime);
    show("");
  };
  if(!papers.length)return <div className="rr-starter">
    <div className="rr-book-stack" aria-hidden="true">
      <div/><div/><div><Icon name="book" size={29}/></div>
    </div>
    <h3>{readOnly?"文献库暂无论文":"从一篇论文开始"}</h3>
    <p>{readOnly?"可以在可写的项目中导入 PDF。":"导入后可选段翻译、联合阅读，或对照实验条件。"}</p>
    {!readOnly&&<button type="button" className="rr-primary" onClick={props.importPDFs}><Icon name="import" size={16}/>选择 PDF</button>}
  </div>;
  return <div className="rr-catalog">
    <aside className="rr-rail" aria-label="文献范围">
      <h3>资料库</h3>
      {shelves.map(([id,name,icon])=><button key={id} type="button" aria-pressed={filter.shelf===id}
        onClick={()=>change({shelf:id,tag:undefined,folder:undefined})}>
        <Icon name={icon} size={16}/><span>{name}</span>
        <small>{papers.filter(p=>paperMatches(p,id,projectIDs,duplicates)).length}</small>
      </button>)}
      <button type="button" aria-label="题录与版本" onClick={()=>inspect(true)}><Icon name="document" size={16}/>题录与版本</button>
      {papers.some(p=>p.versionGroup)&&<button type="button" aria-pressed={merge} onClick={()=>collapse(!merge)}><Icon name="library" size={16}/>{merge?"显示所有版本":"合并版本显示"}</button>}
      {tags.length>0&&<><h3>标签</h3>{tags.map(t=>
        <button type="button" key={t.text} title={mask(t.text)} aria-pressed={filter.tag===t.text}
          onClick={()=>change({tag:filter.tag===t.text?undefined:t.text})}>
          <i aria-hidden="true"/><span>{mask(t.text)}</span><small>{t.count}</small>
        </button>)}</>}
    </aside>
    <div className="rr-collection">
      {reviewing&&<div className="rr-selection-head">
        <button type="button" className="rr-link" onClick={()=>setReviewSelection(false)}><Icon name="arrow-right" size={15} style={{transform:"rotate(180deg)"}}/>返回筛选</button>
        <strong>已选文献 · {picked.length} 篇</strong>
        <span>取消勾选可从本次选择移除</span>
      </div>}
      <div className="rr-tools" hidden={reviewing}>
        <label className="rr-search">
          <Icon name="search" size={16}/>
          <input aria-label="筛选本地文献" maxLength={500} placeholder={related?"输入主题或概念，按相关度排序":"标题、作者、期刊、DOI 或概念"} type="search"
            value={filter.query} onChange={e=>change({query:e.target.value})}/>
        </label>
        <button type="button" className="rr-smart-toggle" aria-pressed={related} onClick={()=>setRelated(on=>!on)}
          title="中英文领域术语与概念扩展，默认只在本机匹配"><Icon name="spark" size={14}/>主题匹配</button>
        <select aria-label="文献范围" className="rr-compact-scope" value={filter.shelf} onChange={e=>change({shelf:e.target.value as Shelf})}>
          {shelves.map(([k,s])=><option key={k} value={k}>{s}</option>)}
        </select>
        <select value={filter.folder??""} aria-label="按文件夹筛选" onChange={e=>change({folder:e.target.value||undefined})}>
          <option value="">所有文件夹</option><option value={NO_FOLDER}>未分类</option>
          {folders.map(f=><option key={f.id} value={f.id}>{mask(f.name)}</option>)}
        </select>
        {!useSmart&&<select value={filter.order} aria-label="排序方式" onChange={e=>change({order:e.target.value as Sort})}>
          <option value="recent">最近添加</option><option value="year">发表年份</option><option value="title">题名排序</option>
        </select>}
        {filter.tag&&<button type="button" className="rr-tag" onClick={()=>change({tag:undefined})}>{mask(filter.tag)}<Icon name="close" size={12}/></button>}
      </div>
      {related&&!reviewing&&<div className="rr-local-smart">
        <span>{useSmart?"按相关度排列 · "+matches.length+" 篇":"按题名、概念、摘要和个人标签匹配中英文近义词"}</span>
        {terms.map(t=><button type="button" key={t} title="移除此扩展词" onClick={()=>setTerms(items=>items.filter(v=>v!==t))}>{t}<Icon name="close" size={11}/></button>)}
        {useSmart&&!request?.offline&&<>
          <div className="rr-spacer"/>
          <small>仅将查询词发送至 {props.model}，可能计费</small>
          {expansion.busy?<button className="rr-link" type="button" onClick={expansion.stop}>停止扩词</button>:
          <button type="button" className="rr-link" onClick={()=>void expansion.run("扩展术语…",async job=>{
            const values=await expandSearch(filter.query,job);job.signal.throwIfAborted();setTerms(values);
          })}>AI 扩词</button>}
        </>}
      </div>}
      {expansion.issue&&<p className="rr-error" role="alert">{expansion.issue}</p>}
      {!reviewing&&filter.shelf==="duplicates"&&<p className="rr-advice">按相同 DOI 或规范化题名列出。补充材料单列，原文及笔记均保留。</p>}
      {!reviewing&&filter.shelf==="project"&&<p className="rr-advice">包括单篇关联、文献文件夹和项目对话中绑定的论文。</p>}
      <div className="rr-shelf-scroll" ref={scroll} onScroll={e=>{
        const el=e.currentTarget;
        if (limit<matches.length && el.scrollTop+el.clientHeight>el.scrollHeight-220) setLimit(prev=>prev+pageSize);
      }}>
        <table className="rr-paper-table">
          <thead><tr>
            <th><input ref={all} type="checkbox" aria-label="全选筛选结果" disabled={!matches.length||saving}
              checked={allChecked} onChange={()=>toggle(matches.map(p=>p.id),!allChecked)}/></th>
            <th>文献 <span>{matches.length}</span></th><th>年份</th><th>标签</th><th>阅读</th><th><Icon name="star" size={14}/></th>
          </tr></thead>
          <tbody>{matches.slice(0,limit).map(p=>{
            const hint=duplicates.get(p.id);
            const state=stateOf(p);
            const meta=mask([p.authors?.length ? p.authors[0]+(p.authors.length>1?" 等":""):"",p.journal,p.doi].filter(Boolean).join(" · "));
            const title=mask(p.title||p.filename);
            const supplement=p.attachmentRole==="supplement"||p.parentPaperId;
            return <tr key={p.id} data-picked={selected.has(p.id)} data-paper={p.id}>
              <td><input type="checkbox" disabled={saving} aria-label={"选择 "+title} checked={selected.has(p.id)}
                onChange={e=>toggle([p.id],e.target.checked)}/></td>
              <td>
                <button type="button" className="rr-paper-title" title={title} onClick={()=>openPaper(p.id)}>
                  <span className="rr-paper-icon" data-si={!!supplement}>{supplement?"SI":<Icon name="document" size={17}/>}</span>
                  <span><strong>{renderScientificText(title)}</strong>
                    <small title={meta}>{meta || (p.pageCount+" 页 · "+(p.analysis?"已分析":"未分析"))}</small>
                    {!reviewing&&matchedTerms.has(p.id)&&<small className="rr-hits">命中　{matchedTerms.get(p.id)?.join(" · ")}</small>}
                    {direct.has(p.id)&&<small className="rr-pinned"><Icon name="folder" size={12}/>已关联本项目</small>}
                    {p.versionGroup&&<em>版本组</em>}{hint&&<em>{hint.basis} 相同 · {hint.ids.length} 篇</em>}
                  </span>
                </button>
              </td>
              <td>{p.year??"—"}</td>
              <td title={mask(p.tags?.join("、")??"")}>{p.tags?.length?<div className="rr-table-tags">
                <button type="button" className="rr-tag" onClick={()=>change({tag:p.tags?.[0]})}>{mask(p.tags[0])}</button>
                {p.tags.length>1&&<small>+{p.tags.length-1}</small>}
              </div>:<span className="rr-muted">—</span>}</td>
              <td><span className="rr-state" data-status={state}>{statusNames[state]}</span></td>
              <td><button type="button" className="rr-icon" aria-label={(p.isFavorite?"取消收藏 ":"收藏 ")+title}
                data-star={p.isFavorite} disabled={readOnly||saving} onClick={()=>{
                  void props.edit({kind:"favorite",active:!p.isFavorite},[p.id]).catch(()=>setError("收藏未保存，请重试。"));
                }}><Icon name="star" size={16} filled={p.isFavorite}/></button></td>
            </tr>;
          })}</tbody>
        </table>
        {matches.length>limit&&<button type="button" className="rr-more" onClick={()=>setLimit(l=>l+pageSize)}>继续显示文献</button>}
        {!matches.length&&<div className="rr-blank">
          <Icon name="search" size={26}/>
          <strong>{filter.shelf==="duplicates"?"未找到重复线索":"没有符合条件的论文"}</strong>
          <button type="button" className="rr-link" onClick={()=>change({shelf:"all",folder:undefined,query:"",tag:undefined})}>查看全部文献</button>
        </div>}
      </div>

      {error&&<p role="alert" className="rr-error">{error}</p>}
      {notice&&<p role="status" className="rr-done">{notice}</p>}
      {!!picked.length&&action&&<div className="rr-batch">
        <strong>{action==="associate"?"项目关联":action==="export"?"导出题录":action==="folder"?"移动到文件夹":action==="status"?"标记阅读进度":"整理标签"}</strong>
        {action==="associate"&&<>
          <div className="rr-link-target">
            <b title={mask(props.projectName)}>{mask(props.projectName)}</b>
            <span>仅关联所选论文，原文件夹不变。取消后仍保留文件夹和对话关联。</span>
          </div>
          {!!unpinned.length&&<button type="button" className="rr-primary" disabled={saving} onClick={()=>void changeLinks(true)}>关联 {unpinned.length} 篇</button>}
          {!!pinned.length&&<button type="button" disabled={saving} onClick={()=>void changeLinks(false)}>取消单篇关联 · {pinned.length} 篇</button>}
        </>}
        {action==="folder"&&<>
          <select value={folder} aria-label="目标文件夹" onChange={e=>setFolder(e.target.value)}>
            <option value="">未分类</option>
            {folders.map(f=><option key={f.id} value={f.id}>{mask(f.name)}</option>)}
          </select>
          <button type="button" className="rr-primary" disabled={saving} onClick={()=>void submit({kind:"folder",folder:folder||undefined})}>移动 {picked.length} 篇</button>
        </>}
        {action==="status"&&(Object.keys(statusNames) as ReadingState[]).map(k=>
          <button type="button" key={k} disabled={saving} onClick={()=>void submit({kind:"status",state:k})}>{statusNames[k]}</button>)}
        {(action==="tag"||action==="untag")&&<>
          <select value={action} aria-label="标签操作" onChange={e=>show(e.target.value as typeof action)}>
            <option value="tag">添加</option><option value="untag">移除</option>
          </select>
          <input value={tagValue} aria-label="批量标签" placeholder="多个标签用逗号分隔" onChange={e=>setTagValue(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing) useTags();}}/>
          <button type="button" className="rr-primary" disabled={saving} onClick={useTags}>应用到 {picked.length} 篇</button>
          <button type="button" disabled={!picked.some(p=>suggestedTags(p).length)} onClick={()=>show("suggest")}>从概念推荐</button>
        </>}
        {action==="suggest"&&<>
          <div className="rr-suggestions">{picked.map(p=><div key={p.id}><span title={mask(p.title)}>{mask(p.title)}</span>
            <b>{mask(suggestedTags(p).join(" · "))||"无新增标签"}</b></div>)}</div>
          <button className="rr-primary" type="button" disabled={saving} onClick={()=>void submit({kind:"suggest"})}>采用推荐标签</button>
        </>}
        {action==="export"&&<>
          <button type="button" onClick={()=>exportReferences("bib")}>导出 BibTeX</button>
          <button type="button" onClick={()=>exportReferences("ris")}>导出 RIS</button>
          <button type="button" onClick={()=>exportReferences("enw")}>导出 EndNote (.enw)</button>
          <button type="button" onClick={()=>exportReferences("gbt7714")}>导出 GB/T 7714</button>
          <button type="button" onClick={()=>exportReferences("csljson")}>导出 CSL-JSON</button>
        </>}
        <button type="button" disabled={saving} onClick={()=>{if(action==="associate")setReviewSelection(false);show("");}}>取消</button>
      </div>}
      <footer className="rr-actions">
        {!!picked.length?<button type="button" className="rr-review-selection" aria-label="核对已选文献" aria-pressed={reviewing}
          title="查看本次全部选择，包括筛选外文献" onClick={()=>setReviewSelection(v=>!v)}>
          <span>已选 <b>{picked.length}</b> 篇</span><Icon name="chevron" size={12}/>
        </button>:<span>选择文献以开始</span>}
        {hiddenCount>0&&<button type="button" className="rr-hidden-count"
          onClick={()=>setReviewSelection(true)}>含 {hiddenCount} 篇筛选外文献</button>}
        {!!picked.length&&<button type="button" className="rr-link" disabled={saving} onClick={()=>{pick([]);show("");}}>清空</button>}
        {!!picked.length&&<div className="rr-arrange" role="group" aria-label="已选文献操作">
          {!readOnly&&<>
            <button type="button" disabled={saving} onClick={()=>show("tag")}>标签</button>
            <button type="button" disabled={saving} onClick={()=>show("status")}>标记</button>
            <button type="button" disabled={saving} onClick={()=>show("folder")}>移动</button>
            <button type="button" disabled={saving} onClick={()=>{setReviewSelection(true);show("associate");}} title="关联到本项目或取消单篇关联">关联</button>
          </>}
          <button type="button" className="rr-small-care" onClick={()=>inspect(true)}>版本</button>
          <button type="button" disabled={saving} onClick={()=>show("export")}><Icon name="download" size={14}/>题录</button>
        </div>}
        <div className="rr-catalog-commands">
        {!!picked.length&&<>
          <button type="button" disabled={saving||!picked.some(p=>p.analysis?.concepts.length)}
            title="在知识网络查看已选论文已有的概念" aria-label="查看所选文献图谱" onClick={props.graph}>
            <Icon name="network" size={15}/><span>图谱</span>
          </button>
          {!readOnly&&!request?.offline&&<button type="button" disabled={saving} onClick={()=>{show("");setOrganize(true);}}><Icon name="spark" size={14}/>智能分类</button>}
        </>}
        <button type="button" disabled={!picked.length||saving} onClick={()=>changeView("read")}>联合阅读</button>
        <button type="button" className="rr-primary" disabled={!picked.length||saving} onClick={()=>changeView("compare")}>数据对照<Icon name="arrow-right" size={14}/></button>
        </div>
      </footer>
      {active&&care&&<LibraryCare key={picked[0]?.id??"unselected"} props={props} close={()=>inspect(false)}/>}
      {active&&organize&&!!picked.length&&!readOnly&&!request?.offline&&
        <SmartTags selected={picked} model={props.model} initial={useSmart?filter.query:undefined}
          onClose={()=>setOrganize(false)} save={props.edit} choose={pick}/>}
    </div>
  </div>;
}
