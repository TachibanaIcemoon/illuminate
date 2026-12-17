import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { HplcBatchSummary } from "../../shared/hplc/types";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import { fileSources } from "../utils/fileSources";
import type { ResearchController } from "./useResearchConversations";
import type { ResearchConversation, ResearchMessage } from "./types";
import { matrixCsv, studyReport, type RunRow, type StudyMatrix } from "./studyRoute";
import { experimentMessages, trialDesign, type StudyRounds } from "./studyRounds";
import { metricKeys, metricTitles, requestedCount, replaceCount, validateBrief, type GoalMetric,
  type ScreeningBrief, type StudyCommand } from "./screening";
import { resultLabels } from "./trialReadings";
import type { ConversationFiles } from "./chatFiles";
import { RoundResults } from "./RoundResults";
import { BatchLinker } from "./BatchLinker";
import "./journey.css";

type JourneyProps = {
  message:ResearchMessage; thread:ResearchConversation; controller:ResearchController;
  onSave?:()=>Promise<void>; full?:boolean; compact?:boolean; children?:ReactNode;
};
type Submit = (text:string, action:StudyCommand, files?:ConversationFiles)=>void;

export function JourneySteps({step,round=1}:{step:number;round?:number}) {
  return <ol className="journey-steps" aria-label="实验进度">
    {["文献","条件","矩阵","反馈","优化","分析"].map((label,i)=>
      <li key={label} aria-current={step===i?"step":undefined} data-complete={i<step}>
        <span>{i<step?<Icon name="check" size={11}/>:i+1}</span>
        <b>{label}{i===2&&round>1?" · "+round:""}</b>
      </li>)}
  </ol>;
}

function Target({value,change,disabled}:{value:GoalMetric; change:(key:GoalMetric)=>void; disabled:boolean}) {
  return <label className="journey-target">优化目标
    <select aria-label="优化目标" disabled={disabled} value={value}
      onChange={event=>change(event.currentTarget.value as GoalMetric)}>
      {Object.entries(metricTitles).map(([id,name])=><option key={id} value={id}>{name}</option>)}
    </select>
  </label>;
}

function BriefEditor({ initial, thread, message, controller, submit, locked }:JourneyProps & {
  initial:ScreeningBrief; submit:Submit; locked:boolean;
}) {
  const study=message.study!;
  const [draft,setDraft]=useState(initial);
  const [saveError,setSaveError]=useState(false);
  const [touched,setTouched]=useState(false);
  useEffect(()=>{setDraft(initial);},[initial]);
  const update=(patch:Partial<ScreeningBrief>)=>{
    const change={...draft,...patch};
    setDraft(change);setTouched(true);
    setSaveError(false);
    void controller.editBrief(thread.id,message.id,change).catch(()=>setSaveError(true));
  };
  let issue="", axes:ReturnType<typeof validateBrief>=[];
  try { axes=validateBrief(draft); }
  catch(cause){issue=cause instanceof Error?cause.message:"请检查条件范围。";}
  const proposal=study.proposal;
  const changeSize=(count:number)=>{
    update({count,text:replaceCount(draft.text,count)});
  };
  return <section className="study-proposal screening-edit">
    <div className="journey-heading"><strong>确认首轮条件</strong>
      <small>{initial.source==="model"?"AI 草案 · 可编辑":"根据输入整理 · 可编辑"}</small>
    </div>
    {study.rationale&&<p>{study.rationale}</p>}
    <textarea aria-label="首轮实验条件" rows={Math.max(4,Math.min(8,draft.text.split("\n").length+1))}
      value={draft.text} maxLength={6000} readOnly={locked}
      placeholder="写下反应物、催化剂、固定条件和考察范围。可直接修改，例如考察温度 20–40 °C、时间 1–3 h，共 8 组。"
      onChange={e=>{const text=e.currentTarget.value;update({text,count:requestedCount(text)??draft.count});}}/>
    <div className="journey-fields">
      <label>首轮组数<input aria-label="首轮组数" type="number" min={2} max={48} disabled={locked}
        value={draft.count || ""} onChange={e=>changeSize(Number(e.currentTarget.value))}/></label>
      <Target disabled={locked} value={draft.metric} change={metric=>update({metric})}/>
      {!study.localOnly&&<button type="button" className="button secondary-button brief-arrange"
        disabled={locked||!draft.text.trim()||!Number.isInteger(draft.count)||draft.count<2||draft.count>48||saveError}
        title="只将输入框里的条件和组数交给模型整理，保留原始草案，不生成矩阵"
        onClick={()=>submit("整理我填写的实验条件，保留原有范围和限制，先不生成矩阵。",{type:"rephrase",sourceID:message.id,draft})}>
        <Icon name="spark" size={14}/>AI 整理条件</button>}
      <button className="button primary-button" type="button" disabled={locked||!!issue||saveError}
        onClick={()=>submit("确认条件，生成 "+draft.count+" 组首轮矩阵。",{type:"confirm",sourceID:message.id,draft})}>
        确认条件，生成矩阵<Icon name="arrow-right" size={15}/></button>
    </div>
    {!!axes.length&&<div className="journey-axes" aria-label="已识别筛选变量">{axes.map(a=>
      <span key={a.label}>{a.label} <strong>{a.kind==="range"?a.min+" – "+a.max+(a.step?" · 步长 "+a.step:""):a.values.join(" / ")}</strong></span>)}</div>}
    {issue && <p className="journey-tip" role={touched?"alert":undefined}>{issue}</p>}
    {!issue&&<p className="journey-micro">只改变标出的变量。可写「步长 5 °C」限定可用水平，确认前请核对文献和设备范围。</p>}
    {saveError&&<p role="alert">草案没有保存成功，请检查存储空间。</p>}
    {thread.mode==="readOnly"&&<span>切换至可读写模式后可确认条件</span>}
    {(proposal || study.steps.length>0 || study.pending.length>0)&&<details>
      <summary>对照、依据与待核对事项</summary>
      {proposal&&<><p>{proposal.controls}</p><p>{proposal.decision}</p></>}
      <ol>{study.steps.map((s,i)=><li key={i}>{s}</li>)}</ol>
      {study.pending.map((s,i)=><p key={i}>{s}</p>)}
    </details>}
  </section>;
}

function InitialTable({matrix}:{matrix:StudyMatrix}) {
  return <section className="study-matrix screening-grid">
    <div className="journey-heading">
      <strong>首轮条件矩阵 · {matrix.rows.length} 组</strong>
      <small>{matrix.method}</small>
    </div>
    <div className="study-table"><table>
      <thead><tr><th>样品编号</th>{matrix.columns.map(column=><th key={column}>{column}</th>)}</tr></thead>
      <tbody>{matrix.rows.map(row=><tr key={row.id}><th>{row.id}</th>
        {row.settings.map((value,i)=><td key={i}>{value}</td>)}</tr>)}</tbody>
    </table></div>
  </section>;
}

function ResultEntry({ rows,metric,id,submit,locked,target,openBatch,initialBatch,threadID,drafts }: {
  rows:RunRow[]; metric:GoalMetric; id:string; submit:Submit; locked:boolean;
  threadID:string; drafts:ResearchController["readingDrafts"];
  target?:string; openBatch(id:string):void; initialBatch?:string;
}) {
  const readings=useSyncExternalStore(drafts.subscribe,()=>drafts.get(threadID,id));
  const [panel,setPanel]=useState<"input"|"import" | undefined>(()=>readings?"input":undefined);
  const [batches,setBatches]=useState<HplcBatchSummary[]>([]);
  const [batch,setBatch]=useState(initialBatch??"");
  const [warning,setWarning]=useState("");
  const picker=useRef<HTMLInputElement>(null);
  const source=useRef<"hplc"|"data">("data");
  const keys=metricKeys(metric);
  const send=(text:string, files?:ConversationFiles)=>submit(text,{type:"results",sourceID:id},files);
  const openImport=async()=>{
    if(panel==="import"){setPanel(undefined);return;}
    setPanel("import");setWarning("");
    try{
      const list=await window.illuminate?.hplc?.list();
      setBatches(list??[]);
    }catch{setWarning("暂时无法读取历史批次。仍可选择本地文件。");}
  };
  const requestFile=(mode:"hplc"|"data")=>{
    source.current=mode;
    if(!picker.current)return;
    picker.current.accept=mode==="hplc"?".pdf,.rar,.zip,.7z,.csv,.xlsx,.xls,.png":".csv,.tsv,.xlsx,.xls,.ods";
    picker.current.multiple=mode==="hplc";
    picker.current.click();
  };
  const completed=rows.filter(r=>keys.some(k=>readings?.[r.id+k]?.trim()));
  return <section className="result-entry">
    <div className="journey-buttons">
      <button type="button" className="button primary-button" disabled={locked} aria-expanded={panel==="input"}
        onClick={()=>setPanel(panel==="input"?undefined:"input")}><Icon name="compose" size={15}/>填入实测</button>
      <button type="button" className="button secondary-button" disabled={locked} aria-expanded={panel==="import"}
        onClick={()=>void openImport()}><Icon name="import" size={15}/>导入数据</button>
      <small>也可直接在对话里发实验数据</small>
    </div>
    <input type="file" hidden ref={picker} aria-label="选择实验反馈文件" onChange={event=>{
      const selected=Array.from(event.currentTarget.files??[]);event.currentTarget.value="";
      if(selected.length)send("分析并回填实验结果",{mode:source.current,uploads:fileSources(selected)});
    }}/>
    {panel==="input" && <div className="journey-subpanel">
      <form onSubmit={event=>{
        event.preventDefault();
        if(!readings || !completed.length || locked)return;
        const body=completed.map(row=>row.id+" "+keys.flatMap(k=>readings[row.id+k]?.trim()?
          [resultLabels[k]+" "+readings[row.id+k]+"%"]:[]).join("，")).join("\n");
        send(body);
      }}>
        <div className="study-table"><table><thead><tr><th>样品编号</th>{keys.map(k=><th key={k}>{resultLabels[k]} (%)</th>)}</tr></thead>
          <tbody>{rows.map(row=><tr key={row.id}><th>{row.id}</th>{keys.map(k=><td key={k}>
            <input type="number" inputMode="decimal" aria-label={row.id+" "+resultLabels[k]} min="0" max="100" step="any"
              disabled={locked} placeholder="未测" value={readings?.[row.id+k]??""}
              onChange={e=>drafts.edit(threadID,id,row.id+k,e.currentTarget.value)}/>
          </td>)}</tr>)}</tbody>
        </table></div>
        <div className="journey-buttons"><button type="submit" disabled={locked||!completed.length} className="button primary-button">分析 {completed.length} 组数据</button>
          <small>留空表示未测，0 会计入分析</small></div>
      </form>
    </div>}
    {panel==="import" && <div className="journey-subpanel">
      <div className="journey-buttons">
        <button type="button" disabled={locked} className="button secondary-button" onClick={()=>requestFile("data")}>Excel / CSV 实测表</button>
        <button type="button" disabled={locked} className="button secondary-button" onClick={()=>requestFile("hplc")}>HPLC 报告或压缩包</button>
      </div>
      {!!batches.length && <div className="journey-fields">
        <select aria-label="已有 HPLC 批次" value={batch} disabled={locked} onChange={e=>setBatch(e.currentTarget.value)}>
          <option value="">选择已导入的 HPLC 批次</option>
          {batches.map(b=><option key={b.id} value={b.id}>{b.name} · {b.samples} 个样品</option>)}
        </select>
      </div>}
      {batch ? <BatchLinker key={batch} batchID={batch} rows={rows} target={target} disabled={locked} metric={metric}
        openBatch={()=>openBatch(batch)} apply={mapping=>
          submit("已核对 "+mapping.pairs.length+" 组 HPLC 样品，回填批次「"+(batches.find(b=>b.id===batch)?.name??"当前批次")+"」。",
            {type:"batch",sourceID:id,batchID:batch,mapping})}/> :
        <p>按样品编号匹配本轮条件。原始峰面积须先完成定量，不能直接用作产率。</p>}
      {warning&&<p role="alert">{warning}</p>}
    </div>}
  </section>;
}

function BestSummary({rounds}:{rounds:StudyRounds}) {
  const best=rounds.observed.find(r=>r.id===rounds.best);
  const row=rounds.samples.find(r=>r.id===rounds.best);
  if(!best||!row)return null;
  return <div className="journey-best"><div><small>实测最佳</small><strong>{best.id}</strong></div>
    {rounds.objectives.map(metric=><div key={metric}><small>{resultLabels[metric]}</small>
      <strong>{Number(best.metrics[metric]!.toFixed(3))}%</strong></div>)}
    <div><small>实测组数</small><strong>{rounds.observed.length}</strong></div>
    <p>{rounds.columns.map((c,i)=>c+" "+row.settings[i]).join("  ·  ")}</p>
  </div>;
}

export function StudyJourney({thread,controller,message,children,full,onSave}:JourneyProps) {
  const study=message.study!;
  const rounds=study.rounds;
  const stages=experimentMessages(thread.messages);
  const latest=stages.findLast(m=>m.study && m.state==="complete")?.id===message.id;
  const current=latest&&message.state==="complete";
  const design=current ? trialDesign(stages) : undefined;
  const plan=rounds ? thread.messages.find(m=>m.id===rounds.planID)?.study : study.matrix?study:design?.plan;
  const brief=study.brief ?? plan?.brief;
  const [metric,setMetric]=useState<GoalMetric>(rounds?.objectives.length===2?"balanced":rounds?.objectives[0]??brief?.metric??"yieldPct");
  const [nextCount,setNextCount]=useState(2);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const matrix=study.matrix;
  const draft=!!study.brief && !study.brief.confirmedAt;
  const locked=busy || controller.busy || !current || thread.mode!=="workspace";
  const working=controller.busyConversationID===thread.id;
  const run=async(work:()=>Promise<void>)=>{
    if(busy)return;
    setBusy(true);setError("");
    try {await work();}
    catch(cause){setError(cause instanceof Error?cause.message:"操作失败，请重试。");}
    finally{setBusy(false);}
  };
  const start:Submit=(text,cmd,files)=>{if(!locked)void run(()=>controller.send(thread.id,text,files,cmd));};
  const lastRound=rounds??design?.rounds;
  const rows=lastRound?.samples ?? matrix?.rows ?? design?.matrix.rows ?? [];
  const remaining=rows.filter(r=>!lastRound?.observed.some(sample=>sample.id===r.id &&
    (lastRound.objectives??[]).every(key=>sample.metrics[key]!==undefined)));
  const step=message.state!=="complete"?0:draft?1:matrix?2:rounds?.conclusion?5:rounds?.proposed?.length?4:3;
  const mayOptimize=rounds&&!!rounds.observed.length&&!remaining.length&&!rounds.conclusion&&rounds.strategy!=="verify";
  const controls=<div className="journey-controls">
    {current && !draft && !rounds?.conclusion && !!remaining.length && <ResultEntry rows={remaining}
      key={message.id} threadID={thread.id} drafts={controller.readingDrafts}
      id={message.id} metric={lastRound?.objectives.length===2?"balanced":lastRound?.objectives[0]??brief?.metric??"yieldPct"}
      submit={start} locked={locked} target={brief?.target} initialBatch={!rounds ? study.batchID:undefined}
      openBatch={id=>controller.openStudyBatch(thread.id,id)}/>}
    {current && mayOptimize && <div className="journey-opt">
      <div className="journey-fields">
        <Target value={metric} change={setMetric} disabled={locked}/>
        <label>下一轮<input type="number" min={1} max={12} aria-label="下一轮组数" disabled={locked}
          value={nextCount||""} onChange={e=>setNextCount(Number(e.currentTarget.value))}/>组</label>
        <button type="button" className="button primary-button" disabled={locked||!Number.isInteger(nextCount)||nextCount<1||nextCount>12}
          onClick={()=>start("按"+metricTitles[metric]+"推荐下一轮 "+nextCount+" 组条件。",
            {type:"recommend",sourceID:message.id,metric,count:nextCount})}>
          <Icon name="chart" size={15}/>{rounds.observed.length<5?"补充探索条件":"贝叶斯优化"}</button>
      </div>
    </div>}
    <div className="journey-buttons">
      {current && rounds?.best&&!rounds.conclusion&&<button className="button secondary-button" type="button" disabled={locked}
        onClick={()=>start("汇总当前最佳条件，形成阶段报告。",{type:"report", sourceID:message.id})}>结束并汇总</button>}
      {!!rounds?.observed.length && <button type="button" className={"button "+(rounds.conclusion?"primary-button":"secondary-button")}
        disabled={busy||controller.busy||thread.mode!=="workspace"}
        onClick={()=>void run(()=>controller.analyzeStudy(thread.id,message.id))}><Icon name="chart" size={15}/>进一步分析</button>}
      {matrix && <button type="button" className="button secondary-button"
        onClick={()=>downloadText("首轮实测记录表.csv",matrixCsv(matrix),"text/csv;charset=utf-8")}><Icon name="download" size={15}/>空白记录表</button>}
      {onSave && !draft && <button type="button" className="button secondary-button" disabled={study.saved||busy||controller.busy}
        onClick={()=>void run(onSave)}>{study.saved?"已保存至项目":"保存至项目"}</button>}
      {message.state==="complete" && <button type="button" className="button secondary-button" onClick={()=>
        downloadText(rounds?.conclusion?"阶段报告.md":"研究记录.md",studyReport(thread,message))}>{rounds?.conclusion?"导出阶段报告":"导出记录"}</button>}
    </div>
  </div>;
  return <div className="study-journey" data-step={step}>
    <JourneySteps step={step} round={rounds?.round}/>
    {children}
    {draft&&study.brief && (current ? <BriefEditor initial={study.brief} message={message}
      thread={thread} controller={controller} submit={start} locked={locked}/> :
      <details className="past-brief"><summary>查看条件草案 · {study.brief.count} 组</summary><p>{study.brief.text}</p></details>)}
    {!draft && brief && <details className="past-brief">
      <summary>已确认条件 · {metricTitles[brief.metric]}</summary><p>{brief.text}</p>
    </details>}
    {matrix&&<InitialTable matrix={matrix}/>}
    {!rounds&&controls}
    {rounds&&<>
      <BestSummary rounds={rounds}/>
      <RoundResults state={rounds} full={full || rounds.conclusion} guided>{controls}</RoundResults>
      {!!rounds.linked?.length && <details><summary>核对色谱来源 · {rounds.linked.length} 条</summary>
        {rounds.linked.map(link=><p key={link.batchID+link.resultID}>{link.run} ← {link.sample} · {link.product || "转化率"} · {link.file}</p>)}
      </details>}
    </>}
    {!draft && !!study.steps.length && <div className="journey-advice">{study.steps.map((s,i)=><p key={i}>{s}</p>)}</div>}
    {!draft && !!study.pending.length&&<div role="status" className="journey-tip">{study.pending.map((s,i)=><p key={i}>{s}</p>)}</div>}
    {working&&current&&<small className="journey-micro" role="status">{controller.status}</small>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
