import {usableReading} from "./studyProgress";
import {safeCsv} from "./shareText";
import { useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import { roundSheet, type StudyRounds } from "./studyRounds";
import { resultLabels, type ResultKey } from "./trialReadings";

const keys = Object.keys(resultLabels) as ResultKey[];

function MeasurementPlot({ state }: {state: StudyRounds}) {
  const available=keys.filter(k=>state.observed.some(s=>s.metrics[k]!==undefined));
  const [chosen,setChosen]=useState<ResultKey>();
  const [inspecting,setInspecting]=useState<string>();
  const metric=chosen&&available.includes(chosen)?chosen:available.includes(state.objectives[0])?state.objectives[0]:available[0];
  const points=state.samples.flatMap(row=>{
    const value=state.observed.find(item=>item.id===row.id)?.metrics[metric];
    return value===undefined?[]:[{id:row.id,value,settings:row.settings}];
  });
  if(!points.length)return null;
  const width=Math.max(548,points.length*60+52);
  const spacing=(width-50)/points.length;
  const focus=points.find(p=>p.id===inspecting)??points.find(p=>p.id===state.best)??points[0];
  const describe=(p:typeof focus)=>p.id+" · "+resultLabels[metric]+" "+Number(p.value.toFixed(3))+"%";
  return <figure className="measured-figure">
    <figcaption>
      <strong>实测变化</strong>
      {available.length>1?<select aria-label="实测趋势指标" value={metric} onChange={e=>setChosen(e.currentTarget.value as ResultKey)}>
        {available.map(k=><option value={k} key={k}>{resultLabels[k]} (%)</option>)}
      </select>:<small>{resultLabels[metric]} (%)</small>}
      <span>{points.length} 组</span>
    </figcaption>
    <div className="round-plot">
      <svg role="group" aria-label={resultLabels[metric]+"实测值，按样品顺序"} viewBox={"0 0 "+width+" 164"}
        style={{minWidth:Math.max(300,points.length*53+46)}}>
        {[0,25,50,75,100].map(n=><g key={n}>
          <line x1={38} x2={width-8} y1={136-n*1.1} y2={136-n*1.1} stroke="var(--line)" strokeDasharray={n===0?undefined:"3 4"}/>
          <text x={31} y={140-n*1.1} textAnchor="end">{n}%</text>
        </g>)}
        {points.map((point,i)=>{
          const {id,value}=point;
          const x=38+(i+.5)*spacing;
          const differentRound=!!i && /^R\d+-/.test(id) && points[i-1].id.split("-")[0]!==id.split("-")[0];
          const barWidth=Math.min(30,spacing*.53);
          return <g key={id} role="button" tabIndex={0} aria-label={describe(point)} aria-pressed={focus.id===id}
            onMouseEnter={()=>setInspecting(id)} onFocus={()=>setInspecting(id)} onClick={()=>setInspecting(id)}
            onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setInspecting(id);}}}>
            {differentRound&&<line x1={x-spacing/2} x2={x-spacing/2} y1="18" y2="158" stroke="var(--line-strong)"/>}
            <rect className="round-hotspot" x={x-spacing/2+1} width={spacing-2} y="3" height="159" rx="7" />
            <rect className="round-bar" x={x-barWidth/2} y={136-value*1.1} width={barWidth} height={value*1.1} rx={4}
              fill={id===state.best?"var(--signal-green)":"var(--system-blue)"} />
            <text textAnchor="middle" x={x} y={130-value*1.1}>{Number(value.toFixed(2))}</text>
            <text textAnchor="middle" x={x} y={154}>{id}</text>
          </g>;
        })}
      </svg>
    </div>
    <div className="round-inspect">
      <strong>{describe(focus)}</strong>
      <span>{state.columns.map((name,i)=>name+" "+focus.settings[i]).join(" · ")}</span>
    </div>
  </figure>;
}

export function RoundResults({state,full=false,onContinue,guided=false,children,holdMeasurements=false}:{
  state: StudyRounds; holdMeasurements?:boolean; full?: boolean; guided?:boolean; onContinue?: (draft: string)=>void; children?:ReactNode;
}) {
  const rows=state.samples.map(sample=>({...sample, reading:state.observed.find(r=>r.id===sample.id)}));
  const unmeasured=rows.filter(r=>!r.reading||!usableReading(r.reading,state.objectives));
  const measured=rows.filter(r=>!!r.reading);
  const shown = keys.filter(k=>state.objectives.includes(k)||measured.some(r=>r.reading?.metrics[k]!==undefined));
  function table(data: typeof rows, withResults: boolean) {
    return <div className="study-table">
      <table><thead><tr><th>样品编号</th>{state.columns.map(c=><th key={c}>{c}</th>)}
        {withResults && shown.map(k=><th key={k}>{resultLabels[k]} (%)</th>)}</tr></thead>
        <tbody>{data.map(row=><tr key={row.id} data-best={!holdMeasurements&&state.best===row.id}>
          <th>{row.id}{!holdMeasurements&&row.id===state.best && <small> 目前最佳</small>}</th>
          {row.settings.map((v,i)=><td key={i}>{v}</td>)}
          {withResults && shown.map(k=><td key={k}>
            {row.reading?.metrics[k]===undefined ? "—" : Number(row.reading.metrics[k]!.toFixed(4))}
            {row.reading?.replicates?.[k] && <small> · n={row.reading.replicates[k]!.length}</small>}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>;
  }
  const download=(blank:boolean)=>{
    const csv=safeCsv(roundSheet(state,blank));
    downloadText(blank?"下一轮记录表.csv":"条件与实测结果.csv",csv,"text/csv;charset=utf-8");
  };
  const objective=state.objectives.map(k=>resultLabels[k]).join("、");
  return <div className="round-results">
    {!state.conclusion && unmeasured.length>0 && <div>
      <h4>第 {state.round} 轮 · {state.strategy==="waiting" ? "待补测" : "建议条件"} <small>{unmeasured.some(r=>r.reading)?"指标未填齐":"未测"}</small></h4>
      {table(unmeasured,false)}
      {state.strategy==="model"&&state.expectedImprovement&&<details className="round-caption"><summary>高斯过程 · {state.modelSize} 组训练条件</summary>
        <p>预期改进用于选点，数值越大优先级越高，不代表预测产率。</p>
        {Object.entries(state.expectedImprovement).map(([id,score])=><span key={id}>{id} · {Number(score.toPrecision(3))}　</span>)}
      </details>}
    </div>}
    {children}
    {full && !holdMeasurements && <MeasurementPlot state={state} />}
    <details open={full && !guided}>
      <summary>查看 {measured.length} 组实测数据 · {objective}</summary>
      {table(measured,true)}
      {measured.flatMap(({id,reading})=>shown.map(k=>reading?.replicates?.[k] &&
        <p className="round-caption" key={id+k}>{id} · {resultLabels[k]}各次读数（%） {reading.replicates[k]!.join("、")}</p>))}
      <p className="round-caption">{holdMeasurements?"当前显示历史快照，复核来源后可使用这些数据。":"高亮当前可比组中的最佳值。结果受样本量与实验误差限制，建议独立复验。"}</p>
    </details>
    <div className="study-actions">
      {!state.conclusion && !!unmeasured.length && onContinue && <button type="button" className="button secondary-button" onClick={()=>
        onContinue(unmeasured.map(r=>r.id+" "+state.objectives.map(k=>resultLabels[k]+" %").join("，")).join("\n"))}>填写实测结果</button>}
      {state.best && !state.conclusion && onContinue && <button type="button" className="button secondary-button"
        onClick={()=>onContinue("汇总当前实测最佳条件，生成阶段报告，说明复测情况和结论边界。")}>汇总最佳条件</button>}
      <button type="button" className="button secondary-button" disabled={holdMeasurements} onClick={()=>download(false)}><Icon name="import" size={14}/>导出数据</button>
      {(full||guided) && !!unmeasured.length && !state.conclusion && <button type="button" className="button secondary-button" onClick={()=>download(true)}>空白记录表</button>}
    </div>
  </div>;
}
