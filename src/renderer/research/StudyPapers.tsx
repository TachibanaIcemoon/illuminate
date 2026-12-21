import {matchDownloaded} from "../reading/searchBridge";
import {showReadingRoom} from "../reading/roomRoute";
import type {Paper} from "../../shared/models";
import {useState} from "react";
import {ArticleLink} from "../literature/ArticleLink";
import type {PaperProject} from "../literature/CampusAccess";
import { Icon } from "../components/Icon";
import { anonymizeText } from "../../shared/anonymize";
import type { StudyRecord } from "./studyRoute";

interface PaperActions {
  projectPapers?:readonly Paper[];
  destination: PaperProject;
  study: StudyRecord;
  writable: boolean;
  expanded?: boolean;
  onOpenPaper?: (id: string) => void;
  onDownloads?: (tab?:"settings") => void;
  onDraft?:(value:string)=>void;
}

const relevance = {direct:"直接相关",related:"相近体系",background:"背景资料"};
export function StudyPapers({study,destination,projectPapers=[],writable,expanded,onOpenPaper,onDraft}:PaperActions) {
  const {query,sources}=study;
  const [open,setOpen]=useState(expanded??study.kind==="search");
  const [selected,setSelected]=useState<number[]>([]);
  const match=matchDownloaded(destination.projectID,projectPapers);
  const rows=sources.map(s=>match(s));
  const ids=[...new Set(rows.flatMap(p=>p?[p.id]:[]))];
  const read=(view:"read"|"compare"|"library")=>showReadingRoom({
    projectID:destination.projectID,ids,shelf:"project",view,readOnly:!writable
  });
  return <div className="study-library">
    {!open && study.kind==="study" && !study.matrix && !!sources.length && <div className="evidence-list">
      {sources.slice(0,2).map((s,i)=><button key={i} type="button" title={s.title} onClick={()=>setOpen(true)}>
        <b>{i+1}</b><span>{s.title}</span><small>{s.year??""}</small><Icon name="chevron" size={12}/></button>)}
    </div>}
    <details className="study-sources" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <Icon name="library" size={16} />
      <span className="study-source-heading">
        <span className="study-source-title">候选文献 <span className="study-source-count">{sources.length} 篇</span></span>
        <small>{sources.length ? "按相关性排序" : "暂无匹配"}</small>
      </span>
      <Icon name="chevron" size={16} />
    </summary>
    {query && <p className="study-query"><span>检索词</span><span>{query}</span></p>}
    {!!sources.length && study.kind!=="search" && <small>相关性依据题名和可用的摘要。具体条件需回查正文。</small>}
    {study.kind==="study"&&onDraft&&selected.length>0&&<button type="button" className="paper-open"
      onClick={()=>onDraft("基于上面第 "+selected.map(i=>i+1).join("、")+" 篇论文拟定首轮方案，仅使用所选文献。")}>用所选文献拟方案</button>}
    {!!ids.length&&<div className="search-reading" role="group" aria-label="本次结果中的项目论文">
      <button type="button" className="search-reading-count" title="查看本项目中与当前结果准确匹配的已入库正文"
        onClick={()=>read("library")}><Icon name="library" size={15}/>本项目已入库 {ids.length} 篇<Icon name="chevron" size={12}/></button>
      <button type="button" onClick={()=>read("read")}>联合阅读</button>
      <button type="button" onClick={()=>read("compare")}>数据对照</button>
    </div>}
    {sources.map((s,i)=>{
      const paper=rows[i];
      const id=paper?.id??s.localId;
      return <div className="study-paper" key={(s.recordId||s.title)+i}>
        <label className="paper-number">{i+1}
          {study.kind==="study"&&onDraft&&<input type="checkbox" aria-label={"选择第 "+(i+1)+" 篇文献"}
            checked={selected.includes(i)} onChange={()=>setSelected(list=>list.includes(i)?list.filter(n=>n!==i):[...list,i])}/>}
        </label>
        <div>
          {study.localOnly&&id&&onOpenPaper?<button type="button" onClick={()=>onOpenPaper(id)}>{anonymizeText(s.title)}</button>:
            <ArticleLink record={s}>{anonymizeText(s.title)}</ArticleLink>}
          <small>{[s.year,s.journal,s.via,s.doi,s.verified&&"DOI 已核验",s.isPreprint&&"预印本"].filter(Boolean).join(" · ")}</small>
          {id&&onOpenPaper&&!study.localOnly&&<button type="button" onClick={()=>onOpenPaper(id)}><Icon name="book" size={13}/> 阅读本地 PDF</button>}
          {(s.reason||s.matched?.length)&&<p className="paper-reason">
            {s.relevance&&<b>{relevance[s.relevance]}</b>}
            {s.reason||(s.matchedInAbstract?"摘要匹配 ":"匹配 ")+s.matched?.join("、")}
          </p>}
          {s.finding&&<p>{s.finding}</p>}
          {s.abstract?.trim()&&<details><summary>摘要片段</summary><p>{s.abstract}</p></details>}
        </div>
      </div>;
    })}
    </details></div>;
}
