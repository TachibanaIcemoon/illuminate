import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import { roundSheet, type StudyRounds } from "./studyRounds";
import { resultLabels, type ResultKey } from "./trialReadings";

const keys = Object.keys(resultLabels) as ResultKey[];

function MeasurementPlot({ state, metric }: {state: StudyRounds; metric: ResultKey}) {
  const points = state.samples.flatMap(row => {
    const value = state.observed.find(item=>item.id===row.id)?.metrics[metric];
    return value === undefined ? [] : [{id:row.id,value}];
  });
  if (points.length < 2) return null;
  const width = Math.max(450, points.length*73);
  return <div className="round-plot">
    <svg role="img" aria-label={resultLabels[metric]+"实测值，按样品顺序"} viewBox={"0 0 "+width+" 170"} style={{minWidth:width}}>
      {[0,25,50,75,100].map(n=><g key={n}><line x1={38} x2={width-8} y1={136-n*1.1} y2={136-n*1.1} stroke="var(--line)" />
        <text x={31} y={140-n*1.1} textAnchor="end">{n}%</text></g>)}
      {points.map(({id,value},i)=>{
        const x=38+(i+.5)*(width-48)/points.length;
        return <g key={id}>
          <rect x={x-15} y={136-value*1.1} width={30} height={value*1.1} rx={4} fill={id===state.best?"var(--signal-green)":"var(--system-blue)"} />
          <text textAnchor="middle" x={x} y={130-value*1.1}>{Number(value.toFixed(2))}</text>
          <text textAnchor="middle" x={x} y={154}>{id}</text>
        </g>;
      })}
    </svg>
  </div>;
}

export function RoundResults({state,full=false,onContinue}:{
  state: StudyRounds; full?: boolean; onContinue?: (draft: string)=>void;
}) {
  const rows=state.samples.map(sample=>({...sample, reading:state.observed.find(r=>r.id===sample.id)}));
  const unmeasured=rows.filter(r=>!r.reading);
  const measured=rows.filter(r=>!!r.reading);
  const shown = keys.filter(k=>state.objectives.includes(k)||measured.some(r=>r.reading?.metrics[k]!==undefined));
  function table(data: typeof rows, withResults: boolean) {
    return <div className="study-table">
      <table><thead><tr><th>样品编号</th>{state.columns.map(c=><th key={c}>{c}</th>)}
        {withResults && shown.map(k=><th key={k}>{resultLabels[k]} (%)</th>)}</tr></thead>
        <tbody>{data.map(row=><tr key={row.id} data-best={state.best===row.id}>
          <th>{row.id}{row.id===state.best && <small> 目前最佳</small>}</th>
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
    const csv=roundSheet(state,blank).map(row=>row.map(field=>'"'+field.replaceAll('"','""')+'"').join(",")).join("\r\n");
    downloadText(blank?"下一轮记录表.csv":"条件与实测结果.csv","\uFEFF"+csv,"text/csv;charset=utf-8");
  };
  const objective=state.objectives.map(k=>resultLabels[k]).join("、");
  return <div className="round-results">
    {!state.conclusion && unmeasured.length>0 && <div>
      <h4>第 {state.round} 轮 · {state.strategy==="waiting" ? "待补测" : "建议条件"} <small>未测</small></h4>
      {table(unmeasured,false)}
    </div>}
    {full && <MeasurementPlot state={state} metric={state.objectives[0]} />}
    <details open={full}>
      <summary>查看 {measured.length} 组实测数据 · {objective}</summary>
      {table(measured,true)}
      {measured.flatMap(({id,reading})=>shown.map(k=>reading?.replicates?.[k] &&
        <p className="round-caption" key={id+k}>{id} · {resultLabels[k]}各次读数（%） {reading.replicates[k]!.join("、")}</p>))}
      <p className="round-caption">高亮当前可比组中的最佳值。结果受样本量与实验误差限制，建议独立复验。</p>
    </details>
    <div className="study-actions">
      {!state.conclusion && !!unmeasured.length && onContinue && <button type="button" className="button secondary-button" onClick={()=>
        onContinue(unmeasured.map(r=>r.id+" "+state.objectives.map(k=>resultLabels[k]+" %").join("，")).join("\n"))}>填写实测结果</button>}
      {state.best && !state.conclusion && onContinue && <button type="button" className="button secondary-button"
        onClick={()=>onContinue("汇总当前实测最佳条件，生成阶段报告，说明复测情况和结论边界。")}>汇总最佳条件</button>}
      <button type="button" className="button secondary-button" onClick={()=>download(false)}><Icon name="import" size={14}/>导出数据</button>
      {full && !!unmeasured.length && !state.conclusion && <button type="button" className="button secondary-button" onClick={()=>download(true)}>下载空白记录表</button>}
    </div>
  </div>;
}
