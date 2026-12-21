import {useState} from "react";
import {anonymizeText} from "../../shared/anonymize";
import {Icon} from "../components/Icon";
import {type CompareRow,valueOf,verdictLabels} from "./comparison";
import {valueAxis,type Series} from "./series";
import "./series.css";

interface Props{
  series:Series[];
  count:number;
  review:(row:CompareRow)=>void;
}
const hints=["反应物","催化剂","溶剂","计算方法","软件","泛函","基组"];
function annotation(row:CompareRow,field:string) {
  return hints.filter(key=>key!==field).map(key=>valueOf(row,key)).filter(Boolean).slice(0,3).join(" · ");
}

export function ComparisonPlot({series,count,review}:Props){
  const [key,select]=useState("");
  const [order,sort]=useState("source");
  const seriesNow=series.find(group=>group.key===key)??series[0];
  if(!seriesNow)return <div className="rr-blank"><Icon name="chart" size={22}/><strong>当前筛选结果没有可并列的数值</strong>
    <p>至少需要同一列中两个单位一致的单个数值。</p></div>;
  const {entries,unit,field}=seriesNow;
  const axis=valueAxis(entries);
  const sequence=[...entries];
  if(order!=="source")sequence.sort((a,b)=>order==="desc"?b.numeric-a.numeric:a.numeric-b.numeric);
  const display=(group:Series)=>group.field+(group.unit?" · "+group.unit:" · 未标单位");
  const missing=count-entries.length;
  return <section className="rr-chart" aria-label="数值对照">
    <header><div>
      <h3>{anonymizeText(field)}{unit&&<span>{unit}</span>}</h3>
      <small>显示 {entries.length} 行{missing>0?" · "+missing+" 行未绘制":""}</small>
    </div>
    <div className="rr-spacer"/>
    <select aria-label="要比较的指标" value={seriesNow.key} onChange={e=>select(e.target.value)}>
      {series.map(group=><option key={group.key} value={group.key}>{anonymizeText(display(group))}</option>)}
    </select>
    <select aria-label="图示排序" value={order} onChange={e=>sort(e.target.value)}>
      <option value="source">文献顺序</option><option value="desc">从大到小</option><option value="asc">从小到大</option>
    </select>
    </header>
    <div className="rr-chart-plot">
      <div className="rr-series-axis" aria-hidden="true">
        <span>文献与条件</span>
        <div>{axis.ticks.map((n,i)=><i key={i} style={{left:i*25+"%"}}>{n}</i>)}</div>
        <span>原文值 / 更正值</span>
      </div>
      {sequence.map(({row,raw,numeric},index)=>{
        const x=axis.at(numeric);
        const edited=Object.hasOwn(row.edits,field);
        const hint=anonymizeText(annotation(row,field)||row.ref.doi||"");
        return <button type="button" className="rr-series-row" key={row.id} data-verdict={row.verdict}
          aria-label={"核对图中第 "+(index+1)+" 行，"+anonymizeText(row.ref.title)+"，"+anonymizeText(raw)}
          onClick={()=>review(row)}>
          <span className="rr-series-source"><b>{anonymizeText(row.ref.title)}</b>
            <small>第 {row.page} 页{hint&&" · "+hint}</small></span>
          <span className="rr-series-track" aria-hidden="true">
            <i className="rr-series-zero" style={{left:axis.zero+"%"}}/>
            <i className="rr-series-fill" style={{left:Math.min(axis.zero,x)+"%",width:Math.abs(x-axis.zero)+"%"}}/>
            <i className="rr-series-dot" style={{left:x+"%"}}/>
          </span>
          <span className="rr-series-value"><b>{anonymizeText(raw)}</b>
            <small>{verdictLabels[row.verdict]}{edited?" · 更正":""}</small></span>
        </button>;
      })}
    </div>
    <footer><Icon name="chart" size={15}/>
      <div>{unit?"同一字段按单位分组，不换算单位。":"本组文献未标注单位，需先核对。"}不同实验条件下的数值仅供查阅，点击任一行查看原文。
        {missing>0&&"缺失值、其他单位、范围和已排除的记录未绘制。"}</div>
    </footer>
  </section>;
}
