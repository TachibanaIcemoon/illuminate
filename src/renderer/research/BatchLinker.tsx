import {FeedbackCopy} from "../components/FeedbackCopy";
import { useEffect, useMemo, useState } from "react";
import type { HplcAPI } from "../../shared/hplc/ipc";
import { compoundKey, type HplcBatch } from "../../shared/hplc/types";
import { assessBatch, exactLinks, type ExperimentLink, type LinkedResult } from "./hplcStudyLink";
import { metricKeys, type GoalMetric } from "./screening";
import { resultLabels } from "./trialReadings";
import type { RunRow } from "./studyRoute";
import { BATCH_CHANGED } from "./projectBatches";
import "./batchPreview.css";

const filename=(path:string)=>path.split(/[\\/]/).at(-1) || "未记录文件名";
const states={ready:"可回填", review:"待核对", blocked:"不可用于本轮"} as const;

export function BatchLinker({api,batchID,rows,metric,target,prior,disabled,openBatch,apply,cancel}:{
  api?:Pick<HplcAPI,"get">;batchID:string;rows:RunRow[];metric:GoalMetric;target?:string;prior?:LinkedResult[];
  disabled:boolean;openBatch():void;apply(mapping:ExperimentLink):void;cancel():void;
}) {
  const [batch,setBatch]=useState<HplcBatch>();
  const [problem,setProblem]=useState("");
  const [product,setProduct]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [manual,setManual]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [stale,setStale]=useState(false);
  const [checking,setChecking]=useState(false);
  const [filter,setFilter]=useState("");
  const [choicePage,setChoicePage]=useState(0);
  const [auditPage,setAuditPage]=useState(0);
  const [category,setCategory]=useState<"all"|keyof typeof states>("all");
  const [checkError,setCheckError]=useState("");
  const [chosen,setChosen]=useState<Record<string,string>>({});
  const objectives=useMemo(()=>metricKeys(metric),[metric]);
  const conversion=metric==="conversionPct";
  const products=useMemo(()=>[...new Set(batch?.analysis.results.flatMap(row=>row.measurements
    .filter(m=>m.role==="product"&&!!m.compound).map(m=>m.compound))??[])],[batch]);
  const runIDs=JSON.stringify(rows.map(r=>r.id));
  const usedIDs=JSON.stringify(prior?.map(r=>[r.batchID,r.resultID,r.measurementKey]));
  const reset=(value:HplcBatch,selected:string)=>{
    const links=exactLinks(value,rows,selected,objectives,prior);
    setChosen(Object.fromEntries(links.pairs.map(pair=>[pair.run,pair.row])));
    setProduct(selected);
    setConfirmed(false);
    setManual(false);setChoicePage(0);setAuditPage(0);setCategory("all");setFilter("");
  };
  useEffect(()=>{
    let active=true;
    setProblem("");setBatch(undefined);setStale(false);setCheckError("");
    if(!api){setProblem("当前无法连接 HPLC 工作区。");return;}
    void api.get(batchID).then(value=>{
      if(!active)return;
      if(!value||value.id!==batchID)throw Error("批次不存在。");
      const matched=value.analysis.results.flatMap(r=>r.measurements).find(m=>
        m.role==="product"&&m.compound&&target&&compoundKey(m.compound)===compoundKey(target));
      reset(value,conversion?"":matched?.compound??target??"");setBatch(value);
    }).catch(error=>{if(active)setProblem(error instanceof Error?error.message:"未能读取批次。");});
    return ()=>{active=false;};
  },[api,batchID,target,objectives,runIDs,usedIDs,conversion,refresh]);
  useEffect(()=>{
    const check=(e:Event)=>{
      const {id,revision}=(e as CustomEvent).detail??{};
      if(id===batchID&&revision!==batch?.revision)setStale(true);
    };
    window.addEventListener(BATCH_CHANGED,check);
    return ()=>window.removeEventListener(BATCH_CHANGED,check);
  },[batchID,batch?.revision]);
  const checks=useMemo(()=>batch?assessBatch(batch,rows,product,objectives,prior):[],[batch,rows,product,objectives,prior]);
  const retry=()=>setRefresh(n=>n+1);
  if(problem)return <div role="alert">{problem} <FeedbackCopy area="batch" phase="load" problem={problem}/><button type="button" onClick={retry}>重试</button> <button type="button" onClick={cancel}>取消预览</button></div>;
  if(!batch)return <small role="status">正在核对批次…</small>;
  const alias=!!product && !!target && compoundKey(product)!==compoundKey(target);
  const eligible=checks.filter(c=>!!c.metrics);
  const canUse=new Set(eligible.map(c=>c.row.id));
  const pairs=rows.flatMap(r=>chosen[r.id]?[{run:r.id,row:chosen[r.id]}]:[]);
  const selected=new Map(pairs.map(p=>[p.row,p.run]));
  const invalid=pairs.some(p=>!canUse.has(p.row));
  const custom=pairs.filter(p=>!eligible.some(c=>c.row.id===p.row&&c.exactRun===p.run));
  const audit=checks.map(c=>{
    const run=selected.get(c.row.id);
    const manualChoice=!!run&&c.exactRun!==run;
    const accepted=!!run&&!!c.metrics&&(!manualChoice||manual)&&(!alias||confirmed);
    const state=c.state==="blocked"?"blocked":accepted?"ready":"review";
    const why=accepted?(manualChoice?"已人工核对":"同号匹配"):
      c.reasons.length?c.reasons.join("；"):!run?"未选入当前计划":alias&&!confirmed?"请确认产物名称":"请核实手动对应";
    return {...c,run,state,why} as const;
  });
  const query=filter.trim().toLocaleLowerCase();
  const matches=(row:{sample:string;path:string})=>!query||[row.sample,filename(row.path)].some(v=>v.toLocaleLowerCase().includes(query));
  const choices=eligible.filter(c=>matches(c.row));
  const pageSize=40;
  const page=choices.slice(choicePage*pageSize,(choicePage+1)*pageSize);
  const indices=new Map(checks.map((c,i)=>[c.row.id,i+1]));
  const auditRows=audit.filter(item=>(category==="all"||category===item.state)&&matches(item.row));
  const visibleAudit=auditRows.slice(auditPage*pageSize,(auditPage+1)*pageSize);
  const controls=(index:number,update:(next:number)=>void,total:number)=>total>pageSize&&
    <div className="batch-pages">
      <button type="button" className="button secondary-button" disabled={index===0} onClick={()=>update(index-1)}>上一页</button>
      <small>{index+1} / {Math.ceil(total/pageSize)}</small>
      <button type="button" className="button secondary-button" disabled={(index+1)*pageSize>=total} onClick={()=>update(index+1)}>下一页</button>
    </div>;
  const missing=rows.filter(row=>!chosen[row.id]);
  const problemFiles=batch.files?.filter(f=>["failed","skipped","duplicate"].includes(f.state))??[];
  const verifyPreview=async()=>{
    if(!api||checking||disabled||stale)return;
    setChecking(true);setCheckError("");
    try{
      const latest=await api.get(batchID);
      if(latest.id!==batchID||latest.revision!==batch.revision){setStale(true);return;}
      apply({pairs,product,revision:batch.revision,manualConfirmed:manual,aliasConfirmed:confirmed});
    }catch{setCheckError("无法核对当前批次，未回填。请重新读取来源。");}
    finally{setChecking(false);}
  };
  return <div className="batch-linker" aria-label="HPLC 回填预览">
    <div className="journey-fields">
      <strong>回填预览</strong><small>修订 {batch.revision}</small>
      {!conversion&&<label>目标产物
        <select aria-label="匹配目标产物" value={product} disabled={disabled||checking} onChange={e=>reset(batch,e.target.value)}>
          <option value="">选择目标产物</option>
          {product&&!products.includes(product)&&<option value={product}>{product} · 未找到</option>}
          {products.map(p=><option key={p}>{p}</option>)}
        </select>
      </label>}
      <button type="button" className="button secondary-button" onClick={openBatch}>查看原批次</button>
      <button type="button" className="button secondary-button" disabled={disabled||checking} onClick={retry}>刷新预览</button>
    </div>
    {checkError&&<p role="alert">{checkError}</p>}
    {stale&&<div role="alert">批次已更新，请刷新预览后重新核对。<FeedbackCopy area="batch" phase="revision" problem="批次已更新"/></div>}
    <div className="batch-qc" aria-label="结果核对统计">{(Object.keys(states) as Array<keyof typeof states>).map(key=>
      <span key={key} data-state={key}>{states[key]} <b>{audit.filter(a=>a.state===key).length}</b></span>)}</div>
    {alias&&<label className="alias-check"><input type="checkbox" checked={confirmed} disabled={disabled||checking}
      onChange={e=>setConfirmed(e.currentTarget.checked)}/>已核实「{product}」与方案目标「{target}」为同一产物</label>}
    {checks.length>pageSize&&<div className="journey-fields">
      <input type="search" aria-label="筛选回填来源" placeholder="按样品编号或文件名筛选" value={filter}
        onChange={e=>{setFilter(e.target.value);setChoicePage(0);setAuditPage(0);}}/>
      <small>匹配 {choices.length} 个可选样品，保留已选项</small>
      {controls(choicePage,setChoicePage,choices.length)}
    </div>}
    {eligible.length>0&&<>
      <div className="study-table batch-pairs"><table><thead><tr><th>实验编号</th><th>HPLC 样品与来源</th>
        {objectives.map(key=><th key={key}>{resultLabels[key]} (%)</th>)}
      </tr></thead><tbody>{rows.map(row=>{
        const entry=eligible.find(e=>e.row.id===chosen[row.id]);
        const options=entry&&!page.includes(entry)?[entry,...page]:page;
        return <tr key={row.id}><th>{row.id}</th><td>
          <select aria-label={"对应样品 "+row.id} disabled={disabled||checking||stale} value={chosen[row.id]??""}
            onChange={e=>{setChosen({...chosen,[row.id]:e.target.value});setManual(false);}}>
            <option value="">暂不回填</option>{options.map(({row:result})=>
              <option key={result.id} value={result.id} disabled={selected.has(result.id)&&result.id!==chosen[row.id]}>
                {result.sample} · {filename(result.path)} · {indices.get(result.id)}
              </option>)}
          </select>
        </td>{objectives.map(key=><td key={key}>{entry?Number(entry.metrics![key]!.toFixed(4)):"—"}</td>)}</tr>;
      })}</tbody></table></div>
      {!!custom.length&&<label className="alias-check batch-manual"><input type="checkbox" checked={manual} disabled={disabled||checking||stale}
        onChange={e=>setManual(e.target.checked)}/>已逐项核实 {custom.length} 组手动对应的样品和原文件</label>}
    </>}
    {!!missing.length&&<p className="batch-unmatched">尚未对应的条件 · {missing.map(r=>r.id).join("、")}</p>}
    <details className="batch-audit" open={!eligible.length||undefined}>
      <summary>逐项核对 · {audit.length} 条结果{problemFiles.length?" · "+problemFiles.length+" 份未导入文件":""}</summary>
      {!audit.length&&<p>未取得样品结果，请检查原批次。峰面积不能直接作为产率。</p>}
      {audit.length>pageSize&&<div className="journey-fields">
        <select aria-label="筛选核对状态" value={category} onChange={e=>{setCategory(e.target.value as typeof category);setAuditPage(0);}}>
          <option value="all">全部核对结果</option>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
        {controls(auditPage,setAuditPage,auditRows.length)}
      </div>}
      <ol>{visibleAudit.map(({row,run,state,why,reported,metrics},i)=>
        <li key={i} data-state={state}>
          <b>#{indices.get(row.id)} · {row.sample||"缺少编号"}{run?" → "+run:""}</b><small>{filename(row.path)}</small>
          <span>{states[state]} · {why}</span>
          <small className="batch-source-values">
            {product||"底物"} · {objectives.map(k=>{
              const value=(metrics??reported)?.[k];
              return resultLabels[k]+" "+(value==null||!Number.isFinite(value)?"未定量":Number(value.toFixed(4))+"%");
            }).join(" · ")}
            {state==="blocked"&&"（仅供核对）"}
          </small>
        </li>)}
        {(category==="all"||category==="blocked")&&problemFiles.filter(f=>matches({sample:"",path:f.path})).map(f=><li key={f.id} data-state="blocked"><b>{filename(f.path)}</b><span>{f.state==="duplicate"?"重复文件":f.detail||"未解析"}</span></li>)}
      </ol>
    </details>
    <div className="journey-buttons"><button type="button" className="button primary-button"
      disabled={disabled||checking||stale||invalid||!pairs.length||pairs.length!==selected.size||(alias&&!confirmed)||!!custom.length&&!manual}
      onClick={()=>void verifyPreview()}>确认回填 {pairs.length} 组并分析</button>
      <button className="button secondary-button" type="button" disabled={disabled||checking} onClick={cancel}>取消预览</button>
    </div>
  </div>;
}
