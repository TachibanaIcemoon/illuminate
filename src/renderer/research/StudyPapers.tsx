import { useEffect, useState } from "react";
import type { LiteratureDownloadTask, UnifiedLiteratureRecord } from "../../shared/literature/types";
import { articleProvider, articleSources, researchSquareVersion } from "../../shared/literature/articleProvider";
import {
  CITATION_STYLE_LABELS,
  formatAcademicCitationBatch,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import { dispatchPaperLookupNavigate } from "../../shared/literature/pdfEvents";
import { downloadIssue } from "../../shared/literature/downloadIssue";
import { Icon } from "../components/Icon";
import { CampusLogin, useCampus, type PaperProject } from "../literature/CampusAccess";
import { anonymizeText } from "../../shared/anonymize";
import { normalizeLiteratureDoi } from "../literature/deepseekPlanner";
import { downloadItem, paperDownloadRequest } from "./paperSelection";
import type { StudyRecord } from "./studyRoute";

interface PaperActions {
  destination: PaperProject;
  study: StudyRecord;
  writable: boolean;
  expanded?: boolean;
  onOpenPaper?: (id: string) => void;
  onDownloads?: (tab?:"settings") => void;
  onDraft?:(value:string)=>void;
}

const statusName = {
  queued: "排队中", running: "正在获取", failed: "下载失败", partial: "部分完成", succeeded: "下载完成", cancelled: "已取消",
};
const relevance = {direct:"直接相关",related:"相近体系",background:"背景资料"};
const citationOptions: ReadonlyArray<{ value: CitationStyle; label: string }> = [
  { value: "gbt7714", label: "GB/T 7714" },
  { value: "acs", label: "ACS" },
  { value: "apa", label: "APA" },
  { value: "bibtex", label: "BibTeX" },
  { value: "ris", label: "RIS" },
  { value: "csljson", label: "CSL-JSON" },
];
const preprintProviders = new Set(["techrxiv", "biorxiv", "osf", "chemrxiv"]);

export function StudyPapers({ study, destination, writable, expanded, onOpenPaper, onDownloads, onDraft }: PaperActions) {
  const { query, sources } = study;
  const [selected, setSelected] = useState<number[]>([]);
  const [supplements, setSupplements] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [open, setOpen] = useState(expanded ?? study.kind === "search");
  const [tasks, setTasks] = useState<LiteratureDownloadTask[]>([]);
  const [records,setRecords] = useState<UnifiedLiteratureRecord[]>([]);
  const [citationStyle, setCitationStyle] = useState<CitationStyle>("gbt7714");
  const [copiedNotice, setCopiedNotice] = useState("");
  const api = window.illuminate?.literature;
  const campus=useCampus(api,open);
  const institution=campus.enabled;
  const canDownload = !!api && writable && !study.localOnly;
  useEffect(() => {
    if (!copiedNotice) return;
    const timer = window.setTimeout(() => setCopiedNotice(""), 2400);
    return () => window.clearTimeout(timer);
  }, [copiedNotice]);
  useEffect(() => {
    if (!open || !api || !sources.length) return;
    let active = true;
    let receivedEvent=false;
    const relevant=(r:UnifiedLiteratureRecord)=>sources.some(p=>
      (p.recordId && p.recordId===r.id) || (p.doi && p.doi===normalizeLiteratureDoi(r.doi)));
    const sync = (all: LiteratureDownloadTask[]) => {
      if (!active) return;
      setTasks(all.filter(t => (!t.projectID||t.projectID===destination.projectID) && sources.some(p => (p.recordId && p.recordId === t.recordId) ||
        (p.doi && p.doi === normalizeLiteratureDoi(t.doi)))).sort((a,b) => b.createdAt.localeCompare(a.createdAt)));
    };
    // Stored conversations contain the initial search snapshot. Later DOI
    // verification, local PDF availability and retries live in Literature.
    void api.listRecords?.().then(all=>{
      if (active) setRecords(current=>{
        const matches=all.filter(relevant);
        return receivedEvent ? [...current,...matches.filter(m=>!current.some(c=>c.id===m.id))] : matches;
      });
    }).catch(()=>undefined);
    void api.listDownloads().then(all=>{if(!receivedEvent)sync(all);}).catch(() => undefined);
    const unsubscribe = api.onDownloadEvent(event => {
      if(!active)return;
      receivedEvent=true;
      sync(event.tasks);
      const record=event.record;
      if(record && relevant(record))setRecords(current=>[record,...current.filter(r=>r.id!==record.id)]);
    });
    return () => { active = false; unsubscribe(); };
  }, [open, api, canDownload, sources, destination.projectID]);

  async function queue(publicOnly?:number[],afterLogin=false) {
    if (busy || !canDownload || !api) return;
    setBusy(true);
    setIssue("");
    try {
      const added = await api.enqueueDownload({...paperDownloadRequest(sources, publicOnly ?? selected,
        publicOnly ? false : supplements, publicOnly ? false : afterLogin||institution),
        projectID:destination.projectID,projectName:destination.projectName,
        previewFolderID:destination.previewFolderID,autoImportToPreview:true,
        useCampus:!publicOnly&&(afterLogin||campus.usable&&institution)});
      if (!added.length) throw new Error("未创建下载任务，请检查来源和下载设置。");
      setTasks(previous => [...added,...previous.filter(p=>!added.some(t=>t.taskId===p.taskId))]);
      setSelected(current=>publicOnly ? current.filter(i=>!publicOnly.includes(i)) : []);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "下载请求失败，请在文献工作区核对设置。");
    } finally { setBusy(false); }
  }

  async function preview(recordId: string,task?:LiteratureDownloadTask) {
    if (!writable || !api || !onOpenPaper || busy) return;
    setBusy(true);
    setIssue("");
    try {
      const opened = await api.openInPreview({ recordId, target: "main",
        ...(task?.projectID?{taskId:task.taskId,projectID:task.projectID}:{}) });
      onOpenPaper(opened.paperId);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "尚无可用的全文。");
    } finally { setBusy(false); }
  }

  async function changeTask(task:LiteratureDownloadTask,authorized=institution) {
    if(!api || busy || !canDownload) return;
    setBusy(true);
    setIssue("");
    try {
      if(task.status==="running" || task.status==="queued") await api.cancelDownload(task.taskId);
      else await api.retryDownload(task.taskId,authorized);
    } catch(error) { setIssue(error instanceof Error ? error.message : "无法更新下载任务。"); }
    finally { setBusy(false); }
  }

  // One current status per displayed DOI, even when several attempts exist.
  const rows=sources.map(s=>{
    const job = tasks.find(t => (s.recordId && s.recordId===t.recordId) || (s.doi && s.doi===normalizeLiteratureDoi(t.doi)));
    const record=records.find(r=>(s.recordId && s.recordId===r.id) || (s.doi && s.doi===normalizeLiteratureDoi(r.doi)));
    const available = (job && (job.status === "succeeded" || job.status === "partial") && job.pdfPath) ||
      (!job && record && ["downloaded","partial"].includes(record.downloadStatus) && record.pdfPath);
    const failure=job?.status==="failed" && !available ? downloadIssue(job) : undefined;
    return {job,record,available,failure};
  });

  async function copyCitations() {
    if (!sources.length) return;
    const indices = selected.length > 0
      ? [...selected].sort((a, b) => a - b).filter((idx) => idx >= 0 && idx < sources.length)
      : sources.map((_, idx) => idx);
    if (!indices.length) return;
    const formatted = formatAcademicCitationBatch(
      indices.map((idx) => {
        const s = sources[idx];
        const rec = rows[idx]?.record;
        return {
          id: s.recordId ?? rec?.id ?? s.doi,
          title: s.title || rec?.title || "Untitled",
          authors: rec?.authors,
          journal: s.journal || rec?.journal || undefined,
          year: s.year ?? rec?.year,
          doi: s.doi || rec?.doi || undefined,
          url: s.url || rec?.url || undefined,
          volume: rec?.volume,
          issue: rec?.issue,
          pages: rec?.pages,
        };
      }),
      citationStyle,
    );
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedNotice(`已复制 ${indices.length} 条引文`);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "无法复制引文到剪贴板。");
    }
  }

  function openPaperLookup() {
    const seedQuery = (query || study.goal || "").trim();
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: { skillId: "preview", subpageId: "lookup" },
      }),
    );
    if (seedQuery) {
      dispatchPaperLookupNavigate({
        tab: "web-lookup",
        query: seedQuery,
        autoRun: true,
      });
    }
  }

  const obtained=rows.filter(r=>r.available);
  const uniqueFiles=new Set(obtained.map(r=>r.available)).size;
  const pending=rows.filter(r=>r.job?.status==="queued" || r.job?.status==="running").length;
  const failed=rows.filter(r=>r.failure);
  const retryable=rows.flatMap((r,i)=>r.failure?.retrySource && downloadItem(sources[i]) ? [i] : []);
  const unconfigured=failed.some(r=>r.failure?.institutionUnavailable && !researchSquareVersion(r.job?.doi??""));
  const summary=[obtained.length && ("已取得 "+uniqueFiles+" 份 PDF"+(obtained.length>uniqueFiles?"（"+obtained.length+" 条记录）":"")),
    pending && (pending+" 条处理中"),
    failed.length && (failed.length+" 条未取得全文")].filter(Boolean).join(" · ");

  const selectable=rows.flatMap((r,i)=>downloadItem(sources[i]) && !r.available && r.job?.status!=="queued" && r.job?.status!=="running"?[i]:[]);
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
    {canDownload && sources.some(downloadItem) && <div className="paper-queue">
      <button type="button" className="button secondary-button compact-button" onClick={() => void queue()} disabled={busy || !selected.length}>
        <Icon name="import" size={14} />{busy ? "正在处理…" : selected.length ? "下载所选 ("+selected.length+")" : "下载所选"}
      </button>
      <label><input type="checkbox" checked={supplements} onChange={e=>setSupplements(e.currentTarget.checked)} />补充材料</label>
      <label title="使用已配置的学校或机构订阅。可能需要你在浏览器中登录。">
        <input type="checkbox" checked={institution} onChange={e=>campus.setEnabled(e.currentTarget.checked)} />{campus.automatic?"学校账号":"机构访问"}
      </label>
      {selectable.length>1&&<button type="button" className="paper-open" disabled={busy}
        onClick={()=>setSelected(selected.length===selectable.length?[]:selectable)}>{selected.length===selectable.length?"取消全选":"全选"}</button>}
      <CampusLogin campus={campus} compact
        label={!campus.usable && selected.length ? "登录学校并下载所选" : undefined}
        onSignedIn={!campus.usable && selected.length ? ()=>void queue(undefined,true):undefined}/>
      {study.kind==="study" && onDraft && selected.length>0 && <button type="button" className="paper-open"
        onClick={()=>onDraft("基于上面第 "+selected.map(i=>i+1).join("、")+" 篇论文拟定首轮方案，仅使用所选文献。")}>用所选文献拟方案</button>}
      {onDownloads && <button type="button" className="paper-open" onClick={()=>onDownloads()}>下载列表</button>}
    </div>}
    {canDownload && sources.some(downloadItem) && <p className="campus-destination">
      <Icon name="folder" size={13}/> {anonymizeText(destination.projectName??"当前项目")} / 论文
      {institution&&campus.usable?campus.connected?" · 使用学校会话":" · 下载时连接学校":""}</p>}
    {!!sources.length && <div className="paper-citation-bar" style={{
      display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px",
      marginBlock: "5px", fontSize: "12px", color: "var(--graphite)",
    }}>
      <select
        aria-label="引文格式"
        title={CITATION_STYLE_LABELS[citationStyle]}
        value={citationStyle}
        onChange={e => { setCitationStyle(e.currentTarget.value as CitationStyle); setCopiedNotice(""); }}
        style={{
          height: "26px", padding: "0 8px", borderRadius: "7px",
          border: "1px solid var(--line-strong)", background: "var(--surface)",
          color: "var(--ink)", fontSize: "12px",
        }}
      >
        {citationOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
      </select>
      <button
        type="button"
        className="button secondary-button compact-button"
        onClick={() => void copyCitations()}
        style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
      >
        <Icon name="copy" size={13} />{selected.length ? `复制引文 (${selected.length})` : "复制引文"}
      </button>
      {copiedNotice && <span className="paper-citation-copied" style={{ color: "var(--system-blue-strong)", fontWeight: 550 }}>{copiedNotice}</span>}
      <button
        type="button"
        className="paper-open"
        onClick={openPaperLookup}
        style={{
          background: "none", border: 0, padding: 0, color: "var(--system-blue-strong)",
          font: "inherit", fontWeight: 550, cursor: "pointer",
          display: "inline-flex", alignItems: "center", gap: "4px",
        }}
      >
        <Icon name="search" size={13} />打开论文查阅台
      </button>
    </div>}
    {summary && <div className="paper-download-summary" role="status">
      <strong>{summary}</strong>
      {canDownload && retryable.length>1 && <button type="button" disabled={busy}
        title="仅重试已有新公开来源的失败记录，不调用学校订阅" onClick={()=>void queue(retryable)}>重试公开全文 ({retryable.length})</button>}
      {unconfigured && <>
        <span>上次已勾选机构访问，但订阅服务未就绪。</span>
        {onDownloads && <button type="button" onClick={()=>onDownloads("settings")}>检查机构设置</button>}
      </>}
    </div>}
    {issue && <p role="alert">{issue}</p>}
    {sources.map((s,i) => {
      const {job,record,available,failure}=rows[i];
      const verified=record?.verified ? (record.verified.doiVerified && !record.verified.doubtful) : s.verified;
      const address = s.url && /^https?:\/\//i.test(s.url) ? s.url : undefined;
      const shared=available ? rows.findIndex(r=>r.available===available) : -1;
      const rsVersion=researchSquareVersion(s.doi??"")?.split("/")[1];
      const provider=articleProvider(s.doi??"");
      const related=provider==="tmu" && s.doi?.match(/^(.*)\.v(\d+)$/);
      const parent=related ? sources.findIndex(p=>p.doi===related[1]) : -1;
      const from=job?.attempts?.find(a=>a.status==="ok")?.stage;
      const waiting = job?.status === "queued" || job?.status === "running";
      return <div className="study-paper" key={s.doi || s.recordId || s.title}>
        <label className="paper-number">{i+1}
          {canDownload && downloadItem(s) && <input type="checkbox" aria-label={"选择第 "+(i+1)+" 篇文献"}
            disabled={busy || waiting || !!available} checked={selected.includes(i)}
            onChange={()=>setSelected(list=>list.includes(i)?list.filter(n=>n!==i):[...list,i])} />}
        </label>
        <div>
          {s.localId && onOpenPaper ? <button type="button" onClick={()=>onOpenPaper(s.localId!)}>{s.title}</button> :
            address ? <a href={address} rel="noopener noreferrer" target="_blank">{s.title} ↗</a> : <strong>{s.title}</strong>}
          <small>{[s.year, s.journal || record?.journal, s.via, s.doi, s.doi && (verified ? "DOI 已核验" : "DOI 待核验"),
            rsVersion ? "Research Square 预印本 "+rsVersion :
              (job?.isPreprint || record?.isPreprint || s.isPreprint || (provider !== undefined && preprintProviders.has(provider))) && "预印本",
            related && parent>=0 && ("第 "+(parent+1)+" 条的版本 v"+related[2]),
            s.pdfHint && !job && !available && "有 PDF 线索"].filter(Boolean).join(" · ")}</small>
          {(s.reason || s.matched?.length) && <p className="paper-reason">
            {s.relevance && <b>{relevance[s.relevance]}</b>}
            {s.reason || (s.matchedInAbstract ? "摘要匹配 " : "匹配 ") + s.matched?.join("、")}
          </p>}
          {s.finding && <p>{s.finding}</p>}
          {s.abstract?.trim() && <details><summary>摘要片段</summary><p>{s.abstract}</p></details>}
          {(job || available) && <div role="status" className="paper-state" data-outcome={failure?"failed":available?"saved":undefined}>
            {failure ? <details className="paper-diagnosis"><summary>{failure.title}</summary>
              <p>{failure.details.join("")}{failure.next}</p>
            </details> : waiting && job ? statusName[job.status] : available ?
              <span>{shared>=0 && shared<i ? "与第 "+(shared+1)+" 条共用同一份 PDF" :
                [job?.status==="succeeded"?"下载完成":job?.status==="partial"?"部分完成":"本地已有 PDF",from && articleSources[from]].filter(Boolean).join(" · ")}</span>
              : job && statusName[job.status]}
            {failure?.preferOriginal && address && <a href={address} target="_blank" rel="noopener noreferrer">打开原文 ↗</a>}
            {canDownload && rsVersion && failure?.retrySource ?
              <button type="button" disabled={busy} onClick={()=>void queue([i])}>下载 {rsVersion} PDF</button> :
              canDownload && job && (waiting || failure || (!available && job.status==="cancelled")) &&
              <button type="button" disabled={busy} onClick={()=>void changeTask(job)}>{waiting?"取消下载":institution?"通过机构重试":
                failure?.retrySource ? "改用 "+failure.retrySource : "重试下载"}</button>}
            {available && writable && onOpenPaper && <button type="button" disabled={busy} onClick={()=>void preview(job?.recordId??record!.id,job)}>阅读 PDF</button>}
            {job?.projectFile && available && api?.revealTaskFile && <button type="button" onClick={()=>void api.revealTaskFile!(job.taskId).catch(error=>setIssue(error.message))}>文件位置</button>}
            {!job && available && canDownload && <button type="button" disabled={busy} onClick={()=>void queue([i])}>保存到本项目</button>}
            {canDownload && job && failure && job.doi && <CampusLogin compact campus={campus} label="授权并重试"
              doi={job.doi} onSignedIn={()=>void changeTask(job,true)}/>}
          </div>}
        </div>
      </div>;
    })}
  </details></div>;
}
