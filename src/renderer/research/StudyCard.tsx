import {anonymizeText} from "../../shared/anonymize";
import { currentExperiment, sameThread } from "./studyProgress";
import { useState, type FormEvent } from "react";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import { StudyPapers } from "./StudyPapers";
import { RoundResults } from "./RoundResults";
import { HmfPilotCard } from "./HmfPilotCard";
import { matrixCsv, pilotForStudy, presentationRecord, studyMarkdown } from "./studyRoute";
import type { ResearchConversation, ResearchMessage } from "./types";
import type { ResearchController } from "./useResearchConversations";
import { StudyJourney } from "./StudyJourney";
import { trialDesign } from "./studyRounds";
import "./study.css";

/** Moved messages stay readable in history but cannot operate on files from a different project. */
export function MovedHistory({message,dock=false}:{message:ResearchMessage;dock?:boolean}){
  return <article className={dock?"workspace-ai-dock-message":"conversation-message"} data-role={message.role} data-moved="true">
    <details className="previous-project-message">
      <summary>{message.role==="user"?"原项目提问":"原项目答复"} · 仅供回顾</summary>
      <p>对话已移动。原项目记录保留，不参与当前项目的分析、回填或导出。</p>
      <div>{anonymizeText(message.content)}</div>
    </details>
  </article>;
}

export function StudyCard({ message, thread, controller, onSave, onAttach, onContinue, onOpenPaper, onDownloads, onDetail, full, compact }: {
  message: ResearchMessage;
  thread?:ResearchConversation;
  controller?:ResearchController;
  onSave?: () => Promise<void>;
  onAttach?: () => void;
  onContinue?: (prompt: string) => void;
  onOpenPaper?: (id: string) => void;
  onDownloads?: (tab?:"settings") => void;
  onDetail?: () => void;
  full?: boolean;
  compact?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!message.study) return null;
  const study = presentationRecord(message.study);
  const project=controller?.projects.find(p=>p.id===thread?.projectID);
  const destination={projectID:thread?.projectID??"default-workspace", projectName:project?.name,
    previewFolderID:project?.paperFolderIDs?.[0],local:!!project?.localFolderPath};
  const { kind, sources, matrix, query, steps, pending, notices, saved } = study;
  const showPilot = pilotForStudy(study);
  const report = kind === "study" ? "研究方案" : kind === "search" ? "文献检索" : study.rounds?.conclusion ? "阶段报告" : study.rounds ? "实验结果" : "批次复核";
  const save = async () => {
    if (!onSave || saving || saved) return;
    setError("");
    setSaving(true);
    try { await onSave(); }
    catch (err) { setError(err instanceof Error ? err.message : "保存失败，请重试。"); }
    finally { setSaving(false); }
  };
  const guided = !!study.brief || !!study.rounds || (kind==="review" && thread && !!trialDesign(thread.messages)?.plan.brief);
  if(thread && controller && kind!=="search" && (guided || message.state==="running")) {
    const focused=sameThread(thread,controller.studyFocus)&&message.id===controller.studyFocus?.messageID;
    const historical=message.state==="complete" && currentExperiment(thread,controller.studyFocus).findLast(m=>m.study && m.study.kind!=="search" && m.state==="complete")?.id!==message.id;
    const title=study.rounds?.conclusion?"阶段报告":study.rounds?"第 "+study.rounds.round+" 轮记录":
      study.matrix?"首轮实验矩阵":kind==="review"?"实验复核":"研究方案";
    return <section className="study-card journey-card" data-kind={kind} aria-label={title}>
      {onDetail && message.state==="complete" && <button type="button" className="result-tile" onClick={onDetail}>
        <Icon name={study.rounds?"chart":"flask"}/>
        <span><strong>{title}</strong><small>{study.rounds ? study.rounds.observed.length+" 组实测" :
          [sources.length?sources.length+" 篇候选文献":"",study.matrix?study.matrix.rows.length+" 组条件":"",study.brief&&!study.matrix?(historical?"历史草案":"待确认"):""].filter(Boolean).join(" · ")}</small></span>
        <span>查看详情</span><Icon name="chevron" size={15}/>
      </button>}
      {((!compact&&(!historical||focused)) || !onDetail || message.state!=="complete") && <StudyJourney key={message.id} thread={thread} controller={controller}
        message={message} full={full} compact={compact} onSave={onSave}>
        {(!!sources.length || query) && <StudyPapers study={study} destination={destination} projectPapers={controller?.desk?.papers(destination.projectID)} onOpenPaper={onOpenPaper} onDownloads={onDownloads}
          onDraft={onContinue} writable={!!onSave && message.state==="complete"} />}
        {!!notices.length && <details className="study-notices">
          <summary>查看依据与限制</summary>{notices.map((note,i)=><p key={i}>{note}</p>)}
        </details>}
      </StudyJourney>}
    </section>;
  }
  return <section className="study-card" data-kind={kind} aria-label={report}>
    {onDetail && message.state === "complete" && <button type="button" className="result-tile" onClick={onDetail}>
      <Icon name={kind==="search"?"library":kind==="study"?"flask":"chart"} />
      <span><strong>{report}</strong><small>{study.rounds
        ? study.rounds.observed.length + " 组实测" + (study.rounds.conclusion?" · 阶段总结":" · 第 " + study.rounds.round + " 轮")
        : [sources.length ? sources.length+" 篇候选文献" : "", matrix ? matrix.rows.length+" 组条件" : showPilot ? "首轮小试" : steps.length ? steps.length+" 个步骤" : ""].filter(Boolean).join(" · ")}</small></span>
      <span>查看详情</span><Icon name="chevron" size={15} />
    </button>}
    {(kind==="search" || !compact || !onDetail || message.state !== "complete") && <>
    {showPilot && <HmfPilotCard supplemental={!study.pilot} />}
    {study.rounds && <RoundResults state={study.rounds} full={full} onContinue={onContinue}/>}
    {notices.length > 0 && <details className="study-notices">
      <summary>{notices.some(n => /本地规则|模型连接/.test(n)) ? "本地整理 · 查看依据与限制" : "查看检索与分析说明"}</summary>
      {notices.map((line,i) => <p key={i}>{line}</p>)}
    </details>}
    {(!!sources.length || query) && <StudyPapers study={study} destination={destination} projectPapers={controller?.desk?.papers(destination.projectID)} onOpenPaper={onOpenPaper} onDownloads={onDownloads} onDraft={kind==="study"?onContinue:undefined}
      writable={!!onSave && message.state === "complete"} />}
    {study.proposal && <div className="study-proposal">
      <strong>首轮方案 <small>AI 草案 · 待审核</small></strong>
      <p>{study.proposal.baseline}</p>
      <details open={full || !matrix}>
      <summary>对照、检测和下一步判据</summary>
      <dl>{[["对照与取样", study.proposal.controls], ["检测", study.proposal.readout],
        ["下一步判据", study.proposal.decision], ["建议范围", study.proposal.bounds]].map(([label,text]) =>
          text && <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
      </details>
      {study.proposal.bounds && onContinue && <button type="button" className="button secondary-button compact-button"
        onClick={()=>onContinue("补充条件，采用建议的筛选范围 " + study.proposal!.bounds + "。请生成实验矩阵。")}>用建议范围生成条件表</button>}
    </div>}
    {!!steps.length && !showPilot && <details className="study-plan" open={full || (!matrix && !study.proposal && !study.rounds)}>
      <summary><Icon name={kind === "review" ? "chart" : "note"} size={16} />
        {kind === "review" ? study.rounds ? "选点方法与复验建议" : "批次复核与下一步" : "探究流程 · " + steps.length + " 步"}
        {kind === "study" && <small>草案 · 未执行</small>}<Icon name="chevron" size={14} />
      </summary>
      <ol>{steps.map((step,i) => <li key={i}>{step}</li>)}</ol>
    </details>}
    {matrix && <details className="study-matrix" open={full || matrix.rows.length <= 6}>
      <summary><Icon name="flask" size={16} />首轮条件表 · {matrix.rows.length} 组<Icon name="chevron" size={14} /></summary>
      <p>按你给出的范围取两端组合。对照、重复和其他固定条件需另行确认。</p>
      <div className="study-table"><table>
        <thead><tr><th>样品编号</th>{matrix.columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{matrix.rows.map(r => <tr key={r.id}><th>{r.id}</th>{r.settings.map((v,i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
      </table></div>
      {onContinue && <button className="button secondary-button compact-button" type="button"
        onClick={()=>onContinue(matrix.rows.map(r=>r.id+" 产率 %").join("\n"))}>填写实测结果</button>}
      <button className="button secondary-button compact-button" type="button"
        onClick={() => downloadText("首轮样品记录表.csv", matrixCsv(matrix), "text/csv;charset=utf-8")}>下载样品记录表</button>
    </details>}
    {kind!=="search" && !!pending.length && !showPilot && <div className="study-pending">
      <strong>{kind === "review" ? "先核对" : "需要你确认"}</strong>
      {pending.map((item,i) => <p key={i}>{item}</p>)}
    </div>}
    {editing && onContinue && <StudyConditions onDraft={prompt => { setEditing(false); onContinue(prompt); }} />}
    {error && <p role="alert">{error}</p>}
    {message.state === "complete" && <div className="study-actions">
      {onContinue && kind === "study" && <button type="button" className="button secondary-button"
        aria-expanded={editing} onClick={() => setEditing(value => !value)}>
        {editing ? "收起条件" : matrix ? "调整实验条件" : showPilot ? "另设筛选范围" : "补充实验条件"}
      </button>}
      {onContinue && kind === "review" && !study.rounds && !!study.batchID && <button type="button" className="button secondary-button"
        onClick={() => onContinue("请复核当前批次，按目标产物的产率和选择性给出下一轮建议。")}>复核下一轮建议</button>}
      {kind !== "search" && (saved || onSave) && <button type="button"
        className={"button " + (matrix ? "primary-button" : "secondary-button")} disabled={saving || saved}
        onClick={() => void save()}>{saved ? "已保存至项目笔记" : saving ? "保存中…" : kind === "study" ? "确认并保存草案" : "保存复核记录"}</button>}
      {kind === "study" && onAttach && <button type="button" className="button secondary-button" onClick={onAttach}>
        <Icon name="import" size={14} />导入 HPLC 结果</button>}
      <button className="button secondary-button" type="button"
        onClick={() => downloadText(report + ".md", studyMarkdown(study, message.content))}>导出{report}</button>
    </div>}
    </>}
  </section>;
}

function StudyConditions({ onDraft }: { onDraft(prompt: string): void }) {
  const [problem, setProblem] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const items = [];
    if (text("target")) items.push("目标产物是 " + text("target"));
    for (const [name, key, unit] of [["温度", "temp", "°C"], ["时间", "time", "小时"]]) {
      const lo = text(key+"Low"), hi = text(key+"High");
      if (!lo && !hi) continue;
      if (!lo || !hi || Number(lo) >= Number(hi) || (key === "time" && Number(lo) < 0)) {
        setProblem("请给出有效的" + name + "上下限，或将两格都留空。");
        return;
      }
      items.push(name + " " + lo + " 至 " + hi + " " + unit);
    }
    if (!items.length) { setProblem("请至少补充一项已知条件。"); return; }
    onDraft("补充条件，" + items.join("，") + "。请更新首轮实验方案。");
  };
  return <form className="study-conditions" onSubmit={submit}>
    <label>目标产物<input name="target" maxLength={64} placeholder="填写产物名称" /></label>
    {[["温度 (°C)", "temp"], ["时间 (小时)", "time"]].map(([label, key]) =>
      <fieldset key={key}>
        <legend>{label}</legend>
        <input type="number" step="any" aria-label={label+"下限"} name={key+"Low"} placeholder="下限" />
        <span>至</span>
        <input type="number" step="any" aria-label={label+"上限"} name={key+"High"} placeholder="上限" />
      </fieldset>
    )}
    <button type="submit" className="button primary-button">填入对话</button>
    {problem && <p role="alert">{problem}</p>}
  </form>;
}
