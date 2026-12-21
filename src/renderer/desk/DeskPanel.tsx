import {jobOutcome} from "./planning";
import {isGraph, changesWorkspace, reindex, usesWorkspace} from "../../core/agents/planner/dependencies";
import {localFolderBasename} from "../projects/types";
import {ExecutionPanel} from "./ExecutionPanel";
import {Flows,FlowTools} from "./FlowPanel";
import {showReadingRoom} from "../reading/roomRoute";
import {fromDesk} from "../reading/comparison";
import {FeedbackCopy} from "../components/FeedbackCopy";
import {ChooseConditions} from "../research/CitedConditions";
import {sourcePaper} from "../research/conditionEvidence";
import {BatchPicker,BatchResult,exportPapers} from "./BatchPicker";
import {RunSettings,RunLog,exportRun,TaskSkills} from "./HarnessPanel";
import {lockedStep} from "./contract";
import {Edits} from "./Edits";
import {anonymizeText} from "../../shared/anonymize";
import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import type {Preferences} from "../../shared/models";
import type {ResearchController} from "../research/useResearchConversations";
import {Icon} from "../components/Icon";
import {MarkdownText} from "../components/MarkdownText";
import {downloadText} from "../utils/download";
import {billable,modelName,type ResearchDesk,type Tab} from "./engine";
import {categories,columns,cost,memory,statuses,steps,suggest,total,usage,
  type Action,type Category,type Job,type Memory,type Notebook,type PlanStep,type Source} from "./domain";
import {tableCsv} from "./evidence";
import "./desk.css";

interface Props {
  controller:ResearchController;
  preferences:Preferences;
  onThread:(id:string)=>void;
  onBatch:(id:string,project:string)=>void;
  onPaper:(id:string,page:number,quote?:string)=>void;
}
interface Scope extends Props {desk:ResearchDesk;book:Notebook}
const tabs={tasks:"任务",flows:"工作流",memory:"项目记忆",evidence:"资料与文献",skills:"任务技能",activity:"用量与操作",runtime:"运行记录"};
const busy=(j:Job)=>["running","planning","queued"].includes(j.state);
const count=(j:Job)=>j.steps.filter(s=>s.done||s.skipped).length;
const num=(v:number)=>v.toLocaleString("zh-CN");
const stamp=(v:number)=>new Date(v).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const price=(n?:number)=>n===undefined?"未设单价":"约 ¥"+n.toFixed(4);
function act(desk:ResearchDesk,fn:()=>unknown){void Promise.resolve().then(fn).catch(desk.alert);}

export function TaskTrigger({desk,project}:{desk:ResearchDesk;project:string}){
  useSyncExternalStore(desk.subscribe,desk.snapshot);
  const jobs=desk.book(project)?.jobs??[];
  const pending=jobs.filter(busy).length;
  const waiting=jobs.some(j=>(j.flowID&&j.state==="draft")||j.state==="paused"||j.state==="partial"||j.state==="failed");
  return <button type="button" className="sidebar-nav-item desk-launch" aria-label="任务中心" title="任务中心" onClick={()=>desk.open(project)}>
    <Icon name="tasks" size={17}/><span className="nav-label">任务中心</span>
    {(pending>0||waiting)&&<small className="nav-label">{pending||"待处理"}</small>}
  </button>;
}
export function TaskCenter(props:Props){
  const desk=props.controller.desk;
  useSyncExternalStore(desk.subscribe,desk.snapshot);
  useEffect(()=>{
    const open=(event:Event)=>{
      const id=(event as CustomEvent<string>).detail;
      if(props.controller.projects.some(p=>p.id===id&&!p.archivedAt))desk.open(id,"evidence");
    };
    window.addEventListener("illuminate:project-evidence",open);
    return ()=>window.removeEventListener("illuminate:project-evidence",open);
  },[desk,props.controller.projects]);
  useEffect(()=>{
    if(!props.controller.ready)return;
    const tick=()=>{void desk.schedule().catch(desk.alert)};
    const timer=window.setInterval(tick,60000);
    tick();window.addEventListener("focus",tick);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",tick);};
  },[desk,props.controller.ready]);
  const {panel,toast,error}=desk;
  if(!panel) return (toast||error)?<aside className="desk-alert" role="status">
    {error||toast?.message}
    {toast&&<button onClick={()=>desk.open(toast.project,"tasks",toast.job)}>查看任务</button>}
    <button aria-label="关闭提示" onClick={desk.dismiss}><Icon name="close" size={14}/></button>
  </aside>:null;
  return <PanelBody {...props}/>;
}
function PanelBody(props:Props){
  const {controller}=props;
  const desk=controller.desk;
  const {project:id,tab,job}=desk.panel!;
  const modal=useRef<HTMLDialogElement>(null);
  const project=controller.projects.find(p=>p.id===id&&!p.archivedAt);
  const book=desk.book(id);
  useEffect(()=>{
    const dialog=modal.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const scope=book&&project?{...props,desk,book}:undefined;
  const current=book?.jobs.find(j=>j.id===job);
  return <dialog ref={modal} className="desk-panel" aria-label="任务中心"
    onCancel={desk.close} onClick={e=>{if(e.target===modal.current)desk.close();}}>
    <div className="desk-layout">
      <header className="desk-top">
        <div className="desk-row"><Icon name="tasks" size={19}/><h2>任务中心</h2>
          <select aria-label="任务所属项目" value={id} onChange={e=>desk.open(e.target.value,tab)}>
            {!project&&<option value={id}>项目不可用</option>}
            {controller.projects.filter(p=>!p.archivedAt).map(p=><option key={p.id} value={p.id}>{anonymizeText(p.name)}</option>)}
          </select>
          <button className="desk-end" aria-label="关闭任务中心" onClick={desk.close}><Icon name="close"/></button>
        </div>
        <nav className="desk-row">{(Object.keys(tabs) as Tab[]).map(key=>
          <button key={key} aria-current={tab===key?"page":undefined} onClick={()=>desk.open(id,key)}>{tabs[key]}
          {key==="tasks"&&!!book?.jobs.filter(busy).length&&" · "+book.jobs.filter(busy).length}</button>)}</nav>
      </header>
      {desk.error&&<div role="alert" className="desk-issue">{desk.error}
      {desk.error.includes("填写模型单价")&&<button className="run-actions-link" onClick={()=>desk.open(id,"activity")}>设置单价</button>}
      <button onClick={desk.dismiss}>关闭</button></div>}
      <section className="desk-body" key={id+tab+job}>
        {!scope?<p>{project?"正在读取项目…":"请选择可用的项目。"}</p>:
          tab==="runtime"?<ExecutionPanel controller={controller} projectID={id} onThread={props.onThread}/>:tab==="flows"?<Flows desk={desk} book={scope.book}/>:tab==="skills"?<TaskSkills desk={desk} book={scope.book}/>:tab==="memory"?<Memories {...scope}/>:tab==="activity"?<Activity {...scope}/>:tab==="evidence"?<Evidence {...scope}/>:
          current?<Plan {...scope} job={current}/>:<Jobs {...scope} missing={!!job}/>}
      </section>
    </div>
  </dialog>;
}
function Jobs({book,desk,missing}:Scope&{missing:boolean}){
  const id=book.projectID;
  const [goal,setGoal]=useState("");
  return <>
    {missing&&<p>这项任务已移除。</p>}
    <form className="desk-card desk-new" onSubmit={e=>{e.preventDefault();act(desk,()=>desk.draft(id,goal));}}>
      <label htmlFor="desk-goal">新建任务</label>
      <textarea id="desk-goal" value={goal} onChange={e=>setGoal(e.target.value)} rows={3} maxLength={2400}
        placeholder="描述目标，例如读取会议记录、提取待办并写入周报"/>
      <div className="desk-row"><small>先拆成步骤，确认后执行。最多同时运行两项。</small>
        <button className="desk-primary desk-end">创建计划</button></div>
    </form>
    <div className="desk-row"><h3>项目任务 · {book.jobs.length}</h3>
      <label className="desk-end"><input type="checkbox" checked={book.notified} onChange={e=>{
        const notified=e.target.checked;
        if(notified&&typeof Notification!=="undefined"&&Notification.permission==="default")void Notification.requestPermission();
        act(desk,()=>desk.update(id,{notified}));
      }}/>后台完成通知</label></div>
    {book.jobs.map(j=><button className="desk-card desk-job" key={j.id} onClick={()=>desk.open(id,"tasks",j.id)}>
      <span className="desk-row"><b>{j.goal||"未命名计划"}</b><span className="desk-end" data-state={j.state}>{statuses[j.state]}</span></span>
      <span className="desk-row"><small>{stamp(j.updated)} · {count(j)}/{j.steps.length} 步</small>
        <progress value={count(j)} max={j.steps.length||1}/><Icon name="chevron" size={14}/></span>
    </button>)}
    {!book.jobs.length&&<p className="desk-empty">可在对话中输入「在后台…」创建计划。</p>}
  </>;
}
function Plan(scope:Scope&{job:Job}){
  const {desk,job:j,book,controller}=scope;
  const {projectID:id,id:key}=j;
  const loading=busy(j);
  const needsReview=j.state==="partial"&&j.steps.every(s=>s.done||s.skipped);
  const editable=!loading&&!needsReview&&j.state!=="complete"&&!desk.processing(key,id);
  const locked=j.steps.some(lockedStep);
  const pending=j.steps.filter(s=>!s.done&&!s.skipped);
  const mayPropose=j.goalCheck?.propose&&j.limits?.mode==="persistent"&&j.limits.model&&pending.some(s=>s.action==="library"&&!s.suggestions);
  const modelSteps=pending.filter(billable).length+(j.limits?.independentReview?pending.filter(s=>s.action==="review").length:0);
  const search=pending.some(s=>s.action==="library");
  const edit=(patch:Parameters<ResearchDesk["edit"]>[2])=>{
    try{void desk.edit(id,key,patch).catch(desk.alert);}catch(e){desk.alert(e);}
  };
  const change=(i:number,patch:Partial<PlanStep>)=>edit({steps:j.steps.map((s,n)=>i===n?{...s,...patch}:s)});
  const custom=isGraph(j.steps);
  const hasEffects=pending.some(s=>changesWorkspace(s.action));
  const outcome=custom?jobOutcome(j.steps):"";
  const folder=localFolderBasename(controller.projects.find(p=>p.id===id)?.localFolderPath);
  const reorder=(list:PlanStep[])=>{
    try { edit({steps:reindex(j.steps,list)}); } catch (e) { desk.alert(e); }
  };
  const move=(i:number,n:number)=>{
    const list=[...j.steps];
    [list[i],list[n]]=[list[n],list[i]];
    reorder(list);
  };
  const stop=(cancel=false)=>act(desk,()=>desk.stop(id,key,cancel));
  return <>
    <div className="desk-row"><button onClick={()=>desk.open(id)}>‹ 所有任务</button>
      <span data-state={j.state}>{needsReview?"待复核":statuses[j.state]} · {count(j)}/{j.steps.length}</span>
      <small className="desk-end">{stamp(j.updated)}</small>
      {!loading&&<button disabled={desk.processing(key,id)} onClick={()=>{
        if(confirm("删除这个计划及步骤结果？已导出的文件和对话将保留。"))act(desk,async()=>{await desk.remove(id,key);desk.open(id);});
      }}>删除</button>}
    </div>
    {j.issue&&<div className={j.state==="failed"?"desk-issue":"run-advice"} role="alert">{j.issue}
      {j.state==="failed"&&<FeedbackCopy area="task" phase="execution" problem={j.issue}/>}
    </div>}
    {editable&&!locked?<><textarea rows={2} aria-label="任务目标" value={j.goal} placeholder="填写任务目标" maxLength={2400} onChange={e=>edit({goal:e.target.value})}/>
      <div className="desk-row">
        <button disabled={!j.goal.trim()} onClick={()=>edit({steps:suggest(j.goal,j.papers.length)})}>本地重新拆分</button>
        <button disabled={!j.goal.trim()} onClick={()=>act(desk,()=>desk.plan(id,key))}><Icon name="spark" size={14}/>AI 规划</button>
        <small>{custom?"目标和步骤将发给模型，生成新草案。":"目标将发给模型，生成新草案。"}可能计费。</small>
      </div>
      {(!custom||!!j.papers.length)&&!!desk.papers(id).length&&<PaperList scope={scope} ids={j.papers} select={papers=>edit({papers})}/>}</>:
      <h3>{j.goal}{!!j.papers.length&&" · "+j.papers.length+" 篇论文"}</h3>}
    {editable&&j.steps.some(s=>!s.done&&!s.skipped&&s.action==="batches")&&<BatchPicker job={j} desk={desk} select={batchSelection=>edit({batchSelection})}/>}
    {custom&&<div className="plan-scope" data-finished={j.state==="complete"||undefined}>
      <span><Icon name="tasks" size={15}/>通用计划</span>
      {j.steps.some(s=>usesWorkspace(s.action))&&<span><Icon name="folder" size={15}/>{anonymizeText(folder||"项目归档")}</span>}
      {outcome&&<b>{anonymizeText(outcome)}</b>}
      {hasEffects&&<small>{folder?"命令与文件变更将逐次确认":"请先在对话中选择工作文件夹"}</small>}
    </div>}
    <RunSettings job={j} edit={edit} editable={editable}/>
    <FlowTools job={j} book={book} desk={desk} editable={editable} loading={loading}/>
    <RunLog job={j}/>
    <div className="run-flow" data-general={custom||undefined}>{j.steps.map((s,i)=>{
      const active=j.state==="running"&&(j.inflight??[j.index]).includes(i)&&!s.done;
      const modify=editable&&!lockedStep(s);
      const label="第 "+(i+1)+" 步";
      return <div key={i} className="desk-card desk-step" data-current={active} data-skipped={!!s.skipped}>
        <div className="desk-row"><span className="desk-num">{s.done?s.exitCode!=null&&s.exitCode!==0?"!":"✓":i+1}</span>
          {modify?<select aria-label={label+"类型"} value={s.action} onChange={e=>change(i,{action:e.target.value as Action,role:undefined,text:["python","cell"].includes(e.target.value)||s.action==="cell"?"":s.text})}>
            {(Object.keys(steps) as Action[]).map(a=><option key={a} value={a} disabled={book.disabled?.includes(a)}>{steps[a]}</option>)}</select>:<b>{steps[s.action]}</b>}
          {s.action==="cell"?<b className="desk-grow">数值与统计</b>:modify?<input className="desk-grow" aria-label={label+"内容"} maxLength={600} value={s.text} placeholder={s.action==="python"?"积分 x^2; 0; 1":s.action==="library"?"公开检索词":s.action==="extension"?'/mcp 工具名 {"参数":1}':s.action==="script"?"/run scripts/example.py":s.action==="command"?"填写本地命令，执行前将再次确认":s.action==="file"||s.action==="write"?"文件相对路径":"步骤要求"} onChange={e=>change(i,{text:e.target.value})}/>:<span className="desk-grow">{s.text}</span>}
          {modify&&<>
            <button aria-label={"上移"+label} disabled={!i||lockedStep(j.steps[i-1])} onClick={()=>move(i,i-1)}>↑</button>
            <button aria-label={"下移"+label} disabled={i===j.steps.length-1||lockedStep(j.steps[i+1])} onClick={()=>move(i,i+1)}>↓</button>
            <button aria-label={"移除"+label} disabled={j.steps.slice(i).some(lockedStep)} onClick={()=>reorder(j.steps.filter((_,n)=>n!==i))}>×</button>
          </>}
          {editable&&!s.done?<label><input type="checkbox" checked={!!s.skipped} onChange={e=>change(i,{skipped:e.target.checked})}/>跳过</label>:
            <small>{s.skipped?"已跳过":active?"执行中…":s.exitCode!=null&&s.exitCode!==0?"未通过":s.warning?"已检查":s.done?"已完成":""}</small>}
        </div>
        {custom&&!s.skipped&&<div className="step-scope">
          {s.action==="delegate" && (modify?
            <label>角色<input aria-label={label+"角色"} maxLength={32} value={s.role??""} placeholder="通用助手"
              onChange={e=>change(i,{role:e.target.value})}/></label>:<b>{s.role||"通用助手"}</b>)}
          {i>0&&<details>
            <summary>{s.after===undefined?"沿用前序结果":s.after.length?"依赖步骤 "+s.after.join("、"):"独立执行"}</summary>
            <div>{j.steps.slice(0,i).map((prior,p)=><label key={p}>
              <input type="checkbox" aria-label={label+"依赖第 "+(p+1)+" 步"} disabled={!modify||!!prior.skipped&&!s.after?.includes(p+1)}
                checked={s.after?.includes(p+1)??!prior.skipped}
                onChange={e=>{
                  const selected=new Set(s.after??j.steps.slice(0,i).flatMap((v,k)=>v.skipped?[]:[k+1]));
                  if(e.target.checked)selected.add(p+1);else selected.delete(p+1);
                  change(i,{after:[...selected].sort((a,b)=>a-b)});
                }}/>
              {p+1} · {prior.role||steps[prior.action]}</label>)}</div>
          </details>}
          {(changesWorkspace(s.action)||s.action==="extension")&&!s.done&&<small>逐次确认</small>}
          {s.exitCode!=null&&s.ran&&<small className={s.exitCode===0?"":"run-advice"}>退出码 {s.exitCode}</small>}
        </div>}
        {modify&&s.action==="extension"&&<small>填写 /mcp 工具名 和 JSON 参数。执行时使用当前项目中已启用的服务。</small>}
        {modify&&s.action==="script"&&<small>填写 /run 和工作文件夹内的 .py、.js 或 .mjs 文件相对路径。</small>}
        {s.action==="cell"&&<div className="run-cell">
          <textarea rows={Math.max(3,Math.min(9,s.text.split("\n").length+1))} className="run-code" spellCheck={false}
            aria-label={label+"代码"} readOnly={!modify} maxLength={1200} value={s.text} placeholder="values = [12, 15, 18]" onChange={e=>change(i,{text:e.target.value})}/>
          {modify&&<div className="desk-row"><small>每行填写赋值或数值表达式。支持 mean、stdev、median、sqrt 等，不支持导入或文件访问。</small>
            {!s.text&&<button type="button" onClick={()=>change(i,{text:"values = [12, 15, 18]\nmean(values)\nstdev(values)"})}>填入示例</button>}</div>}
        </div>}
        {modify&&s.action==="python"&&<small>随包 Python 数学引擎，仅接受数学表达式。示例「求根 x^2=4」「积分 sin(x); 0; 3.14159265」「求导 x^2; 3」。</small>}
        {s.partial&&<small>{s.partial}</small>}
        {s.warning&&s.warning!==j.issue&&<small className="run-advice">{s.warning}</small>}
        {s.passes?.length ? <details><summary>检索记录 · {s.passes.length} 轮</summary><ol className="run-passes">
          {s.passes.map((p,k)=><li key={k}><b>{p.term}</b> · 返回 {p.received} 条 · 新增 {p.added} 条 · 累计 {p.matched} 条</li>)}
        </ol></details>:null}
        {(s.done||s.rows?.length||s.sources?.length)?<Results step={s} scope={scope} jobID={j.id} index={i}/>:null}
      </div>;
    })}</div>
    {editable&&<>
      <button disabled={j.steps.length>=12} onClick={()=>edit({steps:[...j.steps,{action:custom?"delegate":"analyze",text:""}]})}>＋ 添加步骤</button>
      <textarea rows={2} maxLength={1500} aria-label="补充要求" placeholder="给后续模型步骤补充要求（可选）" value={j.instructions??""} onChange={e=>edit({instructions:e.target.value})}/>
    </>}
    {j.usage.input+j.usage.output>0&&<small>{j.model} · {j.usage.estimated?"估算 ":""}{num(j.usage.input+j.usage.output)} tokens · {price(cost(j.usage,book.rates[j.model!]??j.price))}</small>}
    <footer className="desk-footer">
      {editable&&<small>{search?"检索词将发到公开文献服务。":""}
        {modelSteps?custom?"相关文件、记忆和上游结果可能发给 "+modelName(scope.preferences)+"，按模型用量计费。":modelSteps+" 个模型环节可能计费。目标、已启用的记忆、上游结果与选中资料片段会发送给 "+modelName(scope.preferences)+"。":mayPropose?"如数量不足，已使用的公开检索词和数量将发给模型拟定备选词，可能计费。":"执行步骤不调用模型。"}
        {j.state!=="draft"&&modelSteps>0&&"中断时已发出的请求可能计费。"}</small>}
      <div className="desk-row">
        {j.state!=="complete"&&j.steps.some(s=>s.done||s.rows?.length||s.sources?.length)&&<button onClick={()=>exportRun(j)}>导出已有结果</button>}
        {j.sourceThread&&controller.conversations.some(t=>t.id===j.sourceThread&&t.projectID===id)&&<button onClick={()=>{desk.close();scope.onThread(j.sourceThread!);}}>原对话</button>}
        {loading&&<button className="desk-primary desk-end" onClick={()=>stop()}>暂停</button>}
        {(loading||["paused","failed"].includes(j.state))&&<button onClick={()=>stop(true)}>取消任务</button>}
        {needsReview&&<button className="desk-primary desk-end" onClick={()=>act(desk,()=>desk.draft(id,j.goal,j.papers,j.sourceThread))}>按最新资料重新规划</button>}
        {editable&&<button className="desk-primary desk-end" disabled={!pending.length||!j.goal.trim()} onClick={()=>act(desk,()=>desk.start(id,key))}>
          {j.state==="failed"?"重试未完成步骤":j.state==="partial"?"继续补足":j.state==="paused"||j.state==="cancelled"?"确认继续":"确认并执行 "+pending.length+" 步"}</button>}
        {j.state==="complete"&&<>
          <button onClick={()=>exportRun(j)}>导出报告</button>
          <button className="desk-primary desk-end" onClick={()=>act(desk,async()=>{await controller.openResult(j);desk.close();})}>带结果继续对话</button>
        </>}
      </div>
    </footer>
  </>;
}
function Memories({controller,desk,book,onThread}:Scope){
  const id=book.projectID;
  const [filter,setFilter]=useState("");
  const [entry,setEntry]=useState<Memory>(()=>memory("目标",""));
  const reset=()=>setEntry(memory("目标",""));
  const editing=book.memories.some(m=>m.id===entry.id);
  const list=book.memories.filter(m=>(m.category+m.text).toLowerCase().includes(filter.toLowerCase())).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.time-a.time);
  return <>
    <div className="desk-row"><h3>项目记忆 · {book.memories.length}</h3>
      <label className="desk-end"><input type="checkbox" checked={book.automatic} onChange={e=>{const automatic=e.target.checked;act(desk,()=>desk.update(id,{automatic}));}}/>自动提取</label>
      <label><input type="checkbox" checked={book.recall} onChange={e=>{const recall=e.target.checked;act(desk,()=>desk.update(id,{recall}));}}/>对话中引用</label></div>
    <p>记忆按项目保存在本机。启用引用后，相关的已确认内容可能发送给配置的模型。AI 推测需人工确认。</p>
    <form className="desk-card desk-new" onSubmit={e=>{e.preventDefault();act(desk,async()=>{
      await desk.remember(id,{...entry,automatic:false,confirmed:entry.category!=="AI 推测",time:Date.now()});reset();
    });}}>
      <textarea rows={2} aria-label="记忆内容" placeholder="记录目标、约束、实测数据或下一步…" value={entry.text} maxLength={1000}
        onChange={e=>setEntry({...entry,text:e.target.value})}/>
      <div className="desk-row">
        <select aria-label="记忆分类" value={entry.category} onChange={e=>setEntry({...entry,category:e.target.value as Category})}>
          {categories.map(c=><option key={c}>{c}</option>)}</select>
        <label><input type="checkbox" checked={entry.pinned} onChange={e=>setEntry({...entry,pinned:e.target.checked})}/>置顶</label>
        {editing&&<button type="button" onClick={reset}>取消编辑</button>}
        <button className="desk-primary desk-end" disabled={!entry.text.trim()}>{editing?"保存修改":"添加记忆"}</button>
      </div>
    </form>
    <input type="search" placeholder="搜索记忆或分类" value={filter} onChange={e=>setFilter(e.target.value)}/>
    {list.map(m=><div className="desk-card desk-memory" key={m.id}>
      <div className="desk-row"><b>{m.category}</b><small>{m.pinned?"已置顶 · ":""}{m.supersededBy?"已替换":m.replaces?"待核对":m.confirmed?(m.automatic?"自动提取":"已确认"):"尚未引用"} · {stamp(m.time)}</small>
        <div className="desk-end desk-row">
          {m.replaces && <button className="desk-primary" onClick={()=>act(desk,()=>desk.resolveConflict(id,m.id))}>采用新值</button>}
          {!m.confirmed && !m.replaces && !m.supersededBy &&
            <button onClick={()=>act(desk,()=>desk.remember(id,{...m,category:m.category==="AI 推测"?"结论":m.category,confirmed:true,automatic:false}))}>{m.category==="AI 推测"?"确认结论":"确认引用"}</button>}
          {!m.replaces && !m.supersededBy && <button onClick={()=>act(desk,()=>desk.remember(id,{...m,pinned:!m.pinned}))}>{m.pinned?"取消置顶":"置顶"}</button>}
          {!m.supersededBy && <button onClick={()=>{setEntry(m);document.querySelector(".desk-new")?.scrollIntoView({block:"nearest"});}}>编辑</button>}
          <button onClick={()=>{if(confirm("从项目记忆中删除此条？原对话将保留。"))act(desk,async()=>{await desk.forget(id,m.id);if(entry.id===m.id)reset();});}}>删除</button>
        </div>
      </div>
      {m.replaces && <div className="memory-compare">
        <span>当前值</span><span>{book.memories.find(row=>row.id===m.replaces)?.text}</span>
        <span>待采用</span><b>{m.text}</b>
      </div>}
      {!m.replaces && <p>{m.text}</p>}
      {m.replaces && <button onClick={()=>act(desk,()=>desk.forget(id,m.id))}>保留原值</button>}
      {m.source&&controller.conversations.some(t=>t.projectID===id&&t.id===m.source)&&<button onClick={()=>{
        desk.close();onThread(m.source!);
        if(m.messageID)requestAnimationFrame(()=>requestAnimationFrame(()=>{
          Array.from(document.querySelectorAll<HTMLElement>("article[data-record-id]"))
            .find(row=>row.dataset.recordId===m.messageID&&row.getClientRects().length)?.scrollIntoView({block:"center"});
        }));
      }}>查看来源 ↗</button>}
    </div>)}
    {!list.length&&<p className="desk-empty">在对话中输入「记住…」，也可以在这里添加。</p>}
  </>;
}
function Activity({desk,book,controller,preferences}:Scope){
  const id=book.projectID;
  const current=modelName(preferences);
  const totals=new Map([[current,usage()]]);
  const add=(model:string,u:ReturnType<typeof usage>)=>totals.set(model,total(totals.get(model)??usage(),u));
  for(const t of controller.allConversations)for(const m of t.messages)if((m.sourceProjectID??t.projectID)===id&&m.usage)add(m.usageModel??"其他模型",m.usage);
  for(const j of book.jobs)if(j.model)add(j.model,j.usage);
  return <>
    <Edits id={id} desk={desk}/>
    <h3>项目用量</h3>
    <p>统计保留的对话和后台任务中已返回的模型调用。缺少服务商数据时按文本估算。单价按人民币 / 百万 tokens 填写，费用仅供参考。</p>
    {[...totals].map(([model,u])=><form className="desk-card desk-new" key={model} onSubmit={e=>{
      e.preventDefault();const data=new FormData(e.currentTarget);
      const rates={...book.rates,[model]:{input:Number(data.get("input")),output:Number(data.get("output"))}};
      act(desk,()=>desk.update(id,{rates}));
    }}>
      <div className="desk-row"><b>{model}</b><small>{model===current?"当前模型":""}</small><b className="desk-end">{price(cost(u,book.rates[model]))}</b></div>
      <div className="desk-row"><span>输入 {num(u.input)}</span><span>输出 {num(u.output)}</span>{u.estimated&&<small>含估算</small>}</div>
      <div className="desk-row"><label>输入单价<input name="input" type="number" required min={0} step="any" defaultValue={book.rates[model]?.input}/></label>
        <label>输出单价<input name="output" type="number" required min={0} step="any" defaultValue={book.rates[model]?.output}/></label>
        <button>保存单价</button></div>
    </form>)}
  </>;
}
function PaperList({scope,ids,select}:{scope:Scope;ids:string[];select:(ids:string[])=>void}){
  const papers=scope.desk.papers(scope.book.projectID);
  const [filter,setFilter]=useState("");
  return <details className="desk-card">
    <summary>关联论文 · 已选 {ids.length}/{papers.length}</summary>
    {papers.length?<><input type="search" aria-label="筛选论文" placeholder="筛选题名或 DOI" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <div className="desk-scroll">{papers.filter(p=>(p.title+" "+p.doi).toLowerCase().includes(filter.toLowerCase())).map(p=>
        <label key={p.id}><input type="checkbox" checked={ids.includes(p.id)} onChange={e=>select(e.target.checked?[...ids,p.id]:ids.filter(v=>v!==p.id))}/>{anonymizeText(p.title)}</label>)}</div>
      <button onClick={()=>select(papers.map(p=>p.id))}>全选</button><button onClick={()=>select([])}>清空</button></>:
      <p>先将论文所在文件夹关联到本项目，或在项目内打开论文对话。</p>}
  </details>;
}
function Sources({scope,list}:{scope:Scope;list:Source[]}){
  const {desk,onPaper,onThread,controller,book}=scope;
  const papers=new Set(desk.papers(book.projectID).map(p=>p.id));
  return <div className="desk-sources">{list.map((s,i)=><div key={i}>
    <b>{s.title}</b>
    {s.paper&&s.page&&papers.has(s.paper)&&<button onClick={()=>{desk.close();onPaper(s.paper!,s.page!,s.text);}}>第 {s.page} 页 ↗</button>}
    {s.thread&&controller.conversations.some(t=>t.id===s.thread&&t.projectID===book.projectID)&&<button onClick={()=>{desk.close();onThread(s.thread!);}}>原对话 ↗</button>}
    {s.year&&<small> · {s.year}</small>}{s.doi&&<small> DOI {s.doi}{s.confirmedDoi===undefined?"":s.confirmedDoi?" · 已核验":" · 未核验"}</small>}<p>{s.text}</p>
  </div>)}</div>;
}
function Evidence(scope:Scope){
  const {book,desk}=scope;
  const id=book.projectID;
  const [ids,setIDs]=useState<string[]>([]);
  const [query,setQuery]=useState("");
  const [results,setResults]=useState<{sources:Source[];warnings:string[]}>();
  const [loading,setLoading]=useState(false);
  const inFlight=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>inFlight.current?.abort(),[]);
  const search=async()=>{
    const c=new AbortController();inFlight.current=c;
    setLoading(true);setResults(undefined);
    try{
      const data=await desk.lookup(id,query,ids,c.signal);
      if(!c.signal.aborted)setResults(data);
    }catch(e){if(!c.signal.aborted)desk.alert(e);}
    finally{if(c===inFlight.current)setLoading(false);}
  };
  return <>
    <div className="desk-row"><h3>检索项目资料</h3>
      <button type="button" className="desk-end" onClick={()=>{
        desk.close();
        showReadingRoom({projectID:id,ids,view:ids.length?"read":"library",shelf:"project",prompt:query});
      }}>{ids.length?"联合阅读":"打开文献工作台"}</button>
    </div>
    <p>从项目对话、笔记、已导入文本和所选 PDF 中匹配关键词。只在本机检索。</p>
    <PaperList scope={scope} ids={ids} select={v=>{setIDs(v);setResults(undefined);inFlight.current?.abort();}}/>
    <form className="desk-row" onSubmit={e=>{e.preventDefault();if(!loading)void search();}}>
      <input className="desk-grow" type="search" placeholder="关键词，例如 catalyst、产率" aria-label="项目检索关键词"
        value={query} onChange={e=>{setQuery(e.target.value);setResults(undefined);inFlight.current?.abort();}}/>
      {loading?<button type="button" onClick={()=>inFlight.current?.abort()}>停止检索</button>:
        <button className="desk-primary" disabled={!query.trim()}>检索</button>}
    </form>
    <div className="desk-row">
      <button disabled={!ids.length} onClick={()=>act(desk,()=>desk.draft(id,query.trim()||"比较所选文献的实验条件",ids,undefined,
        [{action:"compare",text:"提取实验条件、页码与原文，缺失项留空"}]))}>生成条件对照计划</button>
      <button disabled={!query.trim()} onClick={()=>act(desk,()=>desk.draft(id,query,ids,undefined,[
        {action:"project",text:"检索项目与所选论文"},{action:"analyze",text:"根据检索片段回答，标注来源和页码"}]))}>基于资料提问</button>
    </div>
    {results&&<><h3>匹配片段 · {results.sources.length}</h3>
      {results.warnings.map((w,i)=><p key={i} className="desk-issue">{w}</p>)}
      <Sources scope={scope} list={results.sources}/></>}
  </>;
}
function Results({step,scope,jobID,index}:{step:PlanStep;scope:Scope;jobID:string;index:number}){
  const {desk,book,onPaper}=scope;
  const rows=step.rows??[];
  const linked=desk.papers(book.projectID);
  return <>
    {step.result&&(["file","command","script","extension"].includes(step.action)?<details className="work-result">
      <summary>{step.action==="file"?"查看文件内容":"查看命令输出"}</summary>
      <pre className="work-receipt">{anonymizeText(step.result)}</pre>
    </details>:<MarkdownText text={step.result}/>)}
    {step.action==="library"&&!!step.sources?.length&&<div className="desk-row"><button onClick={()=>act(desk,()=>exportPapers(step.sources!))}><Icon name="download" size={14}/>导出题录 Excel</button></div>}
    {step.action==="batches"&&step.sources?.map(source=>source.batch&&<BatchResult key={source.batch.id} source={source} desk={desk} id={book.projectID} open={id=>scope.onBatch(id,book.projectID)}/>)}
    {!!step.sources?.length&&<details><summary>查看来源 · {step.sources.length}</summary><Sources scope={scope} list={step.sources}/></details>}
    {rows.length>0&&<>
      <div className="desk-row"><small>只列出与原句逐字匹配的值，条件归属请核对原文。</small>
        <button className="desk-end" type="button" disabled={!step.done} onClick={()=>act(desk,()=>{
          const table=fromDesk(rows,linked);
          desk.close();showReadingRoom({projectID:book.projectID,view:"compare",shelf:"project",
            ids:table.coverage.map(item=>item.ref.id),table});
        })}>核对并导出 Excel</button>
        <button onClick={()=>downloadText("条件对照.csv",tableCsv(rows),"text/csv;charset=utf-8")}>导出 CSV</button></div>
      <div className="desk-table"><table><thead><tr><th>论文与页码</th>{columns.map(k=><th key={k}>{k}</th>)}<th>原文</th></tr></thead>
      <tbody>{rows.map((r,i)=><tr key={i}><td>{r.title}
        {sourcePaper(linked,r)?<button onClick={()=>{desk.close();onPaper(r.paper,r.page,r.quote);}}>第 {r.page} 页 ↗</button>:<small>原文已解除关联或页码失效</small>}</td>
        {columns.map(k=><td key={k}>{r.values[k]??"—"}</td>)}<td>{r.quote}</td></tr>)}</tbody></table></div>
      {step.done&&<ChooseConditions controller={scope.controller} projectID={book.projectID} rows={rows} jobID={jobID} index={index}/>}
    </>}
  </>;
}
