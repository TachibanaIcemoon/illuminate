import { useEffect, useMemo, useState } from "react";
import { compoundKey, type HplcBatch } from "../../shared/hplc/types";
import { exactLinks, hplcValue, quantifiedProducts, type ExperimentLink } from "./hplcStudyLink";
import { metricKeys, type GoalMetric } from "./screening";
import { resultLabels } from "./trialReadings";
import type { RunRow } from "./studyRoute";

export function BatchLinker({batchID,rows,metric,target,disabled,openBatch,apply}:{
  batchID:string;rows:RunRow[];metric:GoalMetric;target?:string;disabled:boolean;
  openBatch():void;apply(mapping:ExperimentLink):void;
}) {
  const [batch,setBatch]=useState<HplcBatch>();
  const [problem,setProblem]=useState("");
  const [product,setProduct]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [chosen,setChosen]=useState<Record<string,string>>({});
  const objectives=useMemo(()=>metricKeys(metric),[metric]);
  const conversion=metric==="conversionPct";
  const products=useMemo(()=>batch?quantifiedProducts(batch):[],[batch]);
  const runIDs=rows.map(row=>row.id).join("|");
  useEffect(()=>{
    let active=true;
    setProblem("");setBatch(undefined);
    const api=window.illuminate?.hplc;
    if(!api){setProblem("请使用支持 HPLC 的桌面版。");return;}
    void api.get(batchID).then(value=>{
      if(!active)return;
      if(!value||value.id!==batchID)throw Error("批次不存在。");
      const candidates=quantifiedProducts(value);
      const selected=conversion?"":candidates.find(s=>target && compoundKey(s)===compoundKey(target))??"";
      const initial=exactLinks(value,rows,selected,objectives);
      setChosen(Object.fromEntries(initial.pairs.map(pair=>[pair.run,pair.row])));
      setProduct(selected);setBatch(value);setConfirmed(false);
    }).catch(error=>{if(active)setProblem(error instanceof Error?error.message:"未能读取批次。");});
    return ()=>{active=false;};
  },[batchID,target,objectives,runIDs,conversion]);
  const eligible=useMemo(()=>batch?batch.analysis.results.flatMap(row=>{
    const metrics=hplcValue(batch,row,product,objectives);
    return metrics?[{row,metrics}]:[];
  }):[],[batch,product,objectives]);
  if(problem)return <p role="alert">{problem}</p>;
  if(!batch)return <small role="status">正在核对批次…</small>;
  const pairs=rows.filter(r=>chosen[r.id]).map(r=>({run:r.id,row:chosen[r.id]}));
  const alias=!!product && !!target && compoundKey(product)!==compoundKey(target);
  const choices=new Set(pairs.map(p=>p.row));
  return <div className="batch-linker">
    <div className="journey-fields">
      {!conversion&&products.length>0&&<label>目标产物
        <select aria-label="匹配目标产物" value={product} disabled={disabled} onChange={event=>{
          const selected=event.currentTarget.value;
          setProduct(selected);setConfirmed(false);
          setChosen(Object.fromEntries(exactLinks(batch,rows,selected,objectives).pairs.map(p=>[p.run,p.row])));
        }}>
          <option value="">选择已定量的产物</option>{products.map(p=><option key={p}>{p}</option>)}
        </select>
      </label>}
      <button type="button" className="button secondary-button" onClick={openBatch}>查看原批次</button>
    </div>
    {alias&&<label className="alias-check"><input type="checkbox" checked={confirmed} disabled={disabled}
      onChange={e=>setConfirmed(e.currentTarget.checked)}/>已核实「{product}」与方案目标「{target}」为同一产物</label>}
    {!eligible.length ? <p className="journey-tip">
      {!conversion&&products.length&&!product?"请选择对应产物。":
        "没有通过本轮定量和质量检查的样品。请打开原批次核对样品编号、校准曲线、产物和质量提示。"}</p> : <>
      <p>仅自动匹配同编号样品。其他编号可在此逐行指定，不按文件顺序猜测。共 {eligible.length} 个可用样品。</p>
      <div className="study-table"><table><thead><tr><th>实验编号</th><th>HPLC 样品</th>
        {objectives.map(key=><th key={key}>{resultLabels[key]} (%)</th>)}
      </tr></thead><tbody>{rows.map(row=>{
        const entry=eligible.find(e=>e.row.id===chosen[row.id]);
        return <tr key={row.id}><th>{row.id}</th><td>
          <select aria-label={"对应样品 "+row.id} disabled={disabled} value={chosen[row.id]??""}
            onChange={event=>setChosen({...chosen,[row.id]:event.currentTarget.value})}>
            <option value="">暂不回填</option>{eligible.map(({row:result})=>
              <option key={result.id} value={result.id} disabled={choices.has(result.id)&&result.id!==chosen[row.id]}>
                {result.sample} · {result.path.split(/[\\/]/).at(-1)}
              </option>)}
          </select>
        </td>{objectives.map(key=><td key={key}>{entry?Number(entry.metrics[key]!.toFixed(3)):"—"}</td>)}</tr>;
      })}</tbody></table></div>
      <div className="journey-buttons"><button type="button" className="button primary-button"
        disabled={disabled||!pairs.length||pairs.length!==choices.size||(alias&&!confirmed)}
        onClick={()=>apply({pairs,product,revision:batch.revision})}>确认回填 {pairs.length} 组并分析</button></div>
    </>}
  </div>;
}
