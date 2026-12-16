import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react";
import {
  buildLocalHplcCommentary, hplcLinearFit, hplcMean, hplcStandardDeviation, datasetFromTrendInput, hplcCurveToCsv, resolveHplcCurve,
  type HplcCurveDataset, type HplcCurveSpec, type ResolvedHplcCurve,
} from "../../shared/hplc/curve-assistant";
import { hplcStatisticsAnomaly } from "../../shared/hplc/statistics";
import { hplcTrendSegments, type HplcTrendIndicator, type HplcTrendSample, type HplcTrendSeries } from "../../shared/hplc/trends";
import { exportPlotPng, exportPlotSvg } from "../scientific/WorkbenchPlot";
import { HplcBars, hplcChartColors } from "./HplcCharts";
import { groupTrendValues } from "./groupedTrends";
import { HplcCurvePromptBar } from "./HplcCurvePromptBar";
import type { HplcCurveGeneration, HplcDesktopAI } from "./hplcAIClient";

type DrawnSeries = HplcTrendSeries & { color: string };

/** Optional natural-language curve props shared by HplcTrends, HplcTrendChart and HplcWorkbookPreview. */
export interface HplcCurveAIProps {
  /** Desktop AI bridge (window.illuminate.ai). Omit in Web mode to use the local bridge / session key. */
  ai?: HplcDesktopAI;
  modelLabel?: string;
  onOpenSettings?: () => void;
  /** Spec to render immediately (e.g. from the /hplc chat skill). */
  initialCurveSpec?: HplcCurveSpec;
}

const anomalyColor = "#b63832";
const plotText = "#263950";
const plotGrid = "#dbe5f0";
const plotAxis = "#7f92aa";
const fontFamily = 'Segoe UI, "Microsoft YaHei", sans-serif';

function safeStem(value: string) {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]+/gu, "_").replace(/\s+/gu, " ").trim().slice(0, 80) || "HPLC曲线";
}

function download(data: Blob, filename: string) {
  const url = URL.createObjectURL(data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

const csvCell = (value: string | number | undefined) => {
  if (value === undefined) return "";
  const text = typeof value==="string" && /^(?:[\t\r\n]|[\s\uFEFF]*[=+\-@])/.test(value) ? "'"+value : String(value);
  return /[",\r\n]/u.test(text) ? "\"" + text.replace(/"/gu, "\"\"") + "\"" : text;
};

export type HplcPlotKind="line"|"bar"|"scatter"|"compare";

export function HplcTrendChart({
  samples, indicators, title, description, axis = "样品编号", item = "样品",
  seriesLabel = "化合物", panelLabel = "批量统计", embedded = false, comparison, axisPicker, defaultKind, onKindChange,
  curveDataset, ai, modelLabel, onOpenSettings, initialCurveSpec,
}: {
  samples: readonly HplcTrendSample[];
  indicators: readonly HplcTrendIndicator[];
  title: string;
  description: string;
  axis?: string;
  item?: string;
  seriesLabel?: string;
  panelLabel?: string;
  embedded?: boolean;
  comparison?: ReactNode;
  axisPicker?: ReactNode;
  defaultKind?:HplcPlotKind;
  onKindChange?(kind:HplcPlotKind):void;
  /** Richer dataset (compound roles) for natural-language curves; derived from samples/indicators when omitted. */
  curveDataset?: HplcCurveDataset;
} & HplcCurveAIProps) {
  const [kind,setKind]=useState<HplcPlotKind>(defaultKind??"line");
  const container=useRef<HTMLElement>(null);
  const [plotWidth,setPlotWidth]=useState(900);
  const [expanded,setExpanded]=useState(false);
  useEffect(()=>{
    if(!container.current)return;
    const observer=new ResizeObserver(entries=>{
      const width=Math.floor(entries[0].contentRect.width);
      if(width>0)setPlotWidth(Math.max(460,Math.min(1440,width-4)));
    });
    observer.observe(container.current);
    return ()=>observer.disconnect();
  },[]);
  const [xID,setXID]=useState("");
  const [yID,setYID]=useState("");
  const [metricID, setMetricID] = useState("");
  const [seriesID, setSeriesID] = useState("");
  const [group, setGroup] = useState("");
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [picked, setPicked] = useState("");
  const [hovered, setHovered] = useState("");
  const [exportError, setExportError] = useState("");
  const exportRef = useRef<HTMLDivElement>(null);
  const dataset = useMemo(() => curveDataset ?? datasetFromTrendInput({
    id: title + ":" + description, title: description || title, sourceKind: item === "样品" ? "batch" : "workbook", samples, indicators,
  }), [curveDataset, title, description, item, samples, indicators]);
  const initialKey = initialCurveSpec ? JSON.stringify(initialCurveSpec) : "";
  const [generated, setGenerated] = useState<HplcCurveGeneration | undefined>(() => localGeneration(dataset, initialCurveSpec));
  const lastInitial = useRef(initialKey);
  useEffect(() => {
    if (lastInitial.current === initialKey) return;
    lastInitial.current = initialKey;
    if (initialCurveSpec) setGenerated(localGeneration(dataset, initialCurveSpec));
  }, [initialKey, initialCurveSpec, dataset]);

  const indicator = indicators.find(({ id }) => id === metricID) ?? indicators[0];
  const groups = [...new Set(samples.flatMap(({ group }) => group ? [group] : []))].sort();
  const selection = samples.flatMap((sample, index) => !group || sample.group === group ? [{ sample, index }] : []);
  const selectedSeries = indicator?.series.some(({ id }) => id === seriesID) ? seriesID : "";
  const curves = indicator?.series.flatMap((curve, index): DrawnSeries[] =>
    !selectedSeries || curve.id === selectedSeries ? [{
      ...curve, color: hplcChartColors[index % hplcChartColors.length],
      values: selection.map(({ sample, index }) => !includeExcluded && sample.excluded ? undefined : curve.values[index]),
      displayValues: curve.displayValues && selection.map(({ index }) => curve.displayValues?.[index]),
    }] : []) ?? [];
  const count = selection.filter((_, index) => curves.some(({ values }) => values[index] !== undefined)).length;
  const defaultRow = selection.findIndex((_, index) => curves.some(({ values }) => values[index] !== undefined));
  const exact = selection.findIndex(({ sample }) => sample.id === (hovered || picked));
  const focus = exact >= 0 ? exact : defaultRow;
  const inspected = selection[focus]?.sample;
  const hasAnomaly = curves.some(({ values }) => values.some((value) =>
    value !== undefined && hplcStatisticsAnomaly(value, indicator?.percentage)));
  const manual = () => setGenerated(undefined);
  const resolved = generated?.resolved;
  const dimensions = indicators.flatMap(metric=>metric.series.map(series=>({
    id:JSON.stringify([metric.id,series.id]), label:metric.label===series.title ? metric.label : series.title+" · "+metric.label,
    percentage:metric.percentage, digits:metric.digits, values:series.values,
  })));
  const xColumn=dimensions.find(c=>c.id===xID) ?? dimensions.find(c=>c.values===indicator?.series.find(v=>!selectedSeries||v.id===selectedSeries)?.values) ?? dimensions[0];
  const yColumn=dimensions.find(c=>c.id===yID && c!==xColumn) ?? dimensions.find(c=>c!==xColumn);
  const paired=kind==="scatter" && !resolved && xColumn && yColumn ? selection.flatMap(({sample,index})=>{
    const x=xColumn.values[index],y=yColumn.values[index];
    return x===undefined || y===undefined || (sample.excluded && !includeExcluded) ? [] :
      [{id:sample.id,label:sample.label,x,y,group:sample.group}];
  }) : [];
  const isScatter=kind==="scatter" && !resolved;
  const sheetComparison=kind==="compare" && !comparison && !resolved;
  const groupable=!!comparison||dataset.groups.length>0;
  const groupSeries=indicator?.series.filter(s=>!selectedSeries||selectedSeries===s.id)??[];
  const grouped=sheetComparison ? groupTrendValues(samples,groupSeries,dataset.samples.map(s=>s.inferredGroup),includeExcluded) : undefined;
  const canGroup=!!grouped?.rows.some(row=>row.values.some(v=>v.n>0));
  const columnsTitle=isScatter ? "散点图" : sheetComparison?"分组对比":kind==="bar"?"柱状图":"折线图";
  const exportTitle = resolved ? resolved.title : title+"-"+(isScatter ? "指标相关性" : indicator?.label ?? "")+"-"+columnsTitle;
  const canExport = resolved ? resolved.series.length > 0 && (resolved.categories.length > 0 || Boolean(resolved.scatter?.points.length)) : isScatter ? paired.length>0 : sheetComparison ? canGroup : count > 0;

  async function exportImage(kind: "svg" | "png") {
    setExportError("");
    try {
      if (!exportRef.current) throw new Error("当前没有可导出的曲线。");
      if (kind === "svg") download(new Blob([exportPlotSvg(exportRef.current)], { type: "image/svg+xml" }), safeStem(exportTitle) + ".svg");
      else download(await exportPlotPng(exportRef.current), safeStem(exportTitle) + ".png");
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function exportCsv() {
    setExportError("");
    let text: string;
    if (resolved) text = hplcCurveToCsv(resolved);
    else if(grouped){
      text=[["分组","指标","化合物","有效数","平均值","标准差"],...grouped.rows.flatMap(row=>
        row.values.map((v,i)=>[row.label,indicator.label,groupSeries[i].title,v.n,v.value,v.sd]))]
        .map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n";
    }
    else if (isScatter && xColumn && yColumn) {
      text=[[axis,xColumn.label,yColumn.label],...paired.map(p=>[p.label,p.x,p.y])].map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n";
    } else {
      const header = [axis, "实验组", "来源文件", ...curves.map((curve) => curve.title + (indicator?.label && curve.title !== indicator.label ? " · " + indicator.label : ""))];
      const rows = selection.map(({ sample }, index) => [sample.label, sample.group, sample.path,
        ...curves.map((curve) => curve.values[index])].map(csvCell).join(","));
      text = [header.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
    }
    download(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" }), safeStem(exportTitle) + ".csv");
  }

  const exportActions = <div className="hplc-actions" aria-label="曲线导出">
    <button type="button" className="button hplc-small" disabled={!canExport} onClick={() => void exportImage("svg")}>导出 SVG</button>
    <button type="button" className="button hplc-small" disabled={!canExport} onClick={() => void exportImage("png")}>导出 PNG</button>
    <button type="button" className="button hplc-small" disabled={!canExport} onClick={exportCsv}>导出曲线 CSV</button>
  </div>;

  return <section ref={container} className={embedded ? "hplc-trends" : "hplc-card hplc-trends"} aria-label={panelLabel}>
    <div className="hplc-plot-header">
      <div className="hplc-plot-switch" role="group" aria-label="图表类型">
        {(["line","bar","scatter","compare"] as const).map(id=>id==="compare"&&!groupable&&kind!=="compare" ? null :
          <button key={id} type="button" aria-pressed={(resolved?.chartKind??kind)===id}
            disabled={id==="scatter" && dimensions.length<2}
            title={id==="scatter" && dimensions.length<2?"散点图需要两列数值":undefined}
            onClick={()=>{manual();setKind(id);onKindChange?.(id);setHovered("");setPicked("");setExportError("");}}>
            {id==="compare"?"分组对比":id==="scatter"?"散点图":chartKindLabel[id]}
          </button>)}
      </div>
      {(kind!=="compare" || sheetComparison) && (indicator||resolved) && exportActions}
    </div>
    {!embedded && <div className="hplc-row hplc-section-head"><div>
      <h2>{title}</h2>
      <p title={description}>{description}</p>
    </div></div>}
    {exportError && <p className="hplc-inline-warning" role="alert">{exportError}</p>}
    {kind==="compare" && comparison && !resolved ? comparison : <>
    {dataset.indicators.length > 0 && <details className="hplc-smart-plot" open={!!resolved || undefined}>
      <summary>{resolved ? "绘图指令与分析" : "用自然语言绘图"}</summary>
      <HplcCurvePromptBar dataset={dataset} ai={ai} modelLabel={modelLabel} onOpenSettings={onOpenSettings}
        result={generated} onResult={value=>setGenerated(value)} onClear={manual}/>
    </details>}
    {resolved ? <GeneratedCurve resolved={resolved} exportRef={exportRef} /> : indicator ? <>
      <div className="hplc-filters hplc-trend-controls">
        {isScatter ? <>
          <label>横轴 <select aria-label="散点图横轴" value={xColumn?.id} onChange={e=>setXID(e.target.value)}>
            {dimensions.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
          </select></label>
          <label>纵轴 <select aria-label="散点图纵轴" value={yColumn?.id} onChange={e=>setYID(e.target.value)}>
            {dimensions.filter(c=>c!==xColumn).map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
          </select></label>
        </> : <>
        {axisPicker}
        <label>指标 <select aria-label="曲线指标" value={indicator.id} onChange={(event) => {
          setMetricID(event.target.value);
          setSeriesID("");
          setHovered("");
        }}>
          {indicators.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select></label>
        {indicator.series.length > 1 && <label>{seriesLabel} <select aria-label={"曲线" + seriesLabel} value={selectedSeries}
          onChange={(event) => setSeriesID(event.target.value)}>
          <option value="">全部{seriesLabel}</option>
          {indicator.series.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>}
        </>}
        {!sheetComparison && groups.length > 1 && <label>实验组 <select aria-label="曲线实验组" value={group} onChange={(event) => {
          setGroup(event.target.value);
          setHovered("");
          setPicked("");
        }}>
          <option value="">全部实验组</option>{groups.map((name) => <option key={name}>{name}</option>)}
        </select></label>}
        {samples.some(({ excluded }) => excluded) && <label className="hplc-check">
          <input type="checkbox" checked={includeExcluded} onChange={(event) => setIncludeExcluded(event.target.checked)} />
          显示已排除{item}
        </label>}
        {!isScatter && !sheetComparison && selection.length>35 && <button type="button" className="button hplc-small"
          aria-pressed={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"适应宽度":"展开横轴"}</button>}
        <span className="hplc-trend-coverage">{grouped ? grouped.rows.length+" 组 · "+(grouped.explicit?"按实验组":axis==="来源文件"?"按文件名前缀推断":"按样品编号前缀推断") :
          (isScatter?paired.length:count)+" / "+selection.length+" 个"+item+(isScatter?"成对有效":"有绘制值")}</span>
      </div>
      {grouped ? canGroup ? <>
        <div className="hplc-chart-scroll" ref={exportRef} tabIndex={0} aria-label="工作表分组对比">
          <div data-plot-export><HplcBars categories={grouped.rows} series={groupSeries.map(s=>s.title)}
            title={indicator.label+" · 分组平均值与标准差"} unit={indicator.label}/></div>
        </div>
        <div className="hplc-legend hplc-trend-legend">{groupSeries.map((s,i)=><span key={s.id}>
          <i style={{backgroundColor:hplcChartColors[i%hplcChartColors.length]}}/>{s.title}</span>)}</div>
        <div className="hplc-summary-scroll"><table className="hplc-table" aria-label="工作表分组统计">
          <thead><tr><th>分组</th><th>指标对象</th><th>有效数</th><th>平均值</th><th>标准差</th></tr></thead>
          <tbody>{grouped.rows.flatMap(row=>row.values.map((v,i)=>
            <tr key={JSON.stringify([row.label,i])}><td>{row.label}</td><td>{groupSeries[i].title}</td><td>{v.n}</td>
              <td>{v.value?.toFixed(Math.max(indicator.digits,2))??"—"}</td><td>{v.sd?.toFixed(Math.max(indicator.digits,2))??"—"}</td></tr>))}</tbody>
        </table></div>
      </> : <p className="hplc-empty">没有可用于分组的有效数值。</p>
      : isScatter ? paired.length>0 && xColumn && yColumn ?
        <div className="hplc-chart-scroll" ref={exportRef} tabIndex={0} aria-label="散点图绘图区">
          <div data-plot-export><ScatterPlot resolved={{title:"指标相关性",xLabel:xColumn.label,yLabel:yColumn.label,series:[xColumn,yColumn],
            scatter:{xSeries:0,ySeries:1,points:paired,fit:hplcLinearFit(paired)}}}/></div>
        </div> : <p className="hplc-empty">当前选择没有成对的有效数值。</p> : count > 0 ? <>
        <div className="hplc-chart-scroll" tabIndex={0} aria-label={item + "曲线绘图区"} ref={exportRef}>
          <div data-plot-export>
            <TrendPlot fitWidth={expanded ? undefined : plotWidth} kind={kind==="bar"?"bar":"line"} samples={selection.map(({ sample }) => sample)} indicator={indicator} curves={curves} focus={focus}
              axis={axis} item={item}
              onPoint={(index) => setHovered(selection[index]?.sample.id ?? "")}
              onPin={(index) => setPicked(selection[index]?.sample.id ?? "")} />
          </div>
        </div>
        <div className="hplc-legend hplc-trend-legend" aria-label="曲线图例">
          {curves.map(({ id, title, color }) => <span key={id}><i style={{ backgroundColor: color }} />{title}</span>)}
          {hasAnomaly && <span><i className="hplc-trend-anomaly-dot" />百分比超限</span>}
        </div>
        {inspected && <div className="hplc-row hplc-trend-readout">
          <label>查看{item} <select aria-label={"查看曲线" + item} value={inspected.id} onChange={(event) => {
            setHovered("");
            setPicked(event.target.value);
          }}>
            {selection.map(({ sample }, index) => <option key={sample.id} value={sample.id}>{index + 1} · {sample.label}</option>)}
          </select></label>
          <div className="hplc-trend-values" aria-label={"选中" + item + "数值"} title={inspected.path}>
            {inspected.detail && <span>{inspected.detail}</span>}
            {(inspected.review || inspected.excluded) && <span className="hplc-state" data-state="review">{inspected.review || "已排除"}</span>}
            {curves.map(({ id, title, values, displayValues }) => {
              const value = values[focus];
              return <span key={id} data-anomaly={value !== undefined && hplcStatisticsAnomaly(value, indicator.percentage) || undefined}>
                {title} <strong>{value === undefined ? "—" : displayValues?.[focus] ?? value.toFixed(indicator.digits)}</strong>
              </span>;
            })}
          </div>
        </div>}
        <div className="hplc-summary-scroll"><table aria-label="指标描述统计" className="hplc-table">
          <thead><tr>{["指标","有效数","平均值","标准差","最小值","最大值"].map(s=><th key={s}>{s}</th>)}</tr></thead>
          <tbody>{curves.map(c=>{
            const values=c.values.filter((v):v is number=>typeof v==="number"&&Number.isFinite(v));
            const fmt=(v?:number)=>v===undefined?"—":v.toFixed(Math.max(2,indicator.digits));
            return <tr key={c.id}><td>{c.title}</td><td>{values.length}</td>
              <td>{fmt(hplcMean(values))}</td><td>{values.length>1?fmt(hplcStandardDeviation(values)):"—"}</td>
              <td>{values.length?fmt(Math.min(...values)):"—"}</td><td>{values.length?fmt(Math.max(...values)):"—"}</td></tr>;
          })}</tbody>
        </table></div>
      </> : <p className="hplc-empty" role="status">当前筛选下没有可绘制的数值。</p>}
    </> : <p className="hplc-empty" role="status">当前数据暂无可绘制的数值。</p>}
    </>}
  </section>;
}

function localGeneration(dataset: HplcCurveDataset, spec?: HplcCurveSpec): HplcCurveGeneration | undefined {
  if (!spec) return;
  try {
    const resolved = resolveHplcCurve(dataset, spec);
    return { resolved, commentary: buildLocalHplcCommentary(resolved) };
  } catch { return; }
}

const chartKindLabel = { line: "折线图", bar: "柱状图", scatter: "散点相关图" } as const;
const axisNames = { sample: "样品", file: "文件", group: "实验组" } as const;

function GeneratedCurve({ resolved, exportRef }: { resolved: ResolvedHplcCurve; exportRef: RefObject<HTMLDivElement | null> }) {
  const [focus, setFocus] = useState(-1);
  const plotted = resolved.chartKind === "scatter" ? resolved.scatter?.points.length ?? 0
    : resolved.categories.filter((_, index) => resolved.series.some((series) => series.values[index] !== undefined)).length;
  const focused = focus >= 0 && resolved.chartKind !== "scatter" ? resolved.categories[focus] : undefined;
  return <>
    <div className="hplc-filters hplc-trend-controls">
      <span className="hplc-state" data-state="parsed">{chartKindLabel[resolved.chartKind]}</span>
      <strong style={{ fontSize: 13 }}>{resolved.title}</strong>
      {resolved.spec.groups?.length ? <span className="hplc-caption" style={{ margin: 0 }}>实验组：{resolved.spec.groups.join("、")}</span> : null}
      {resolved.spec.includeExcluded && <span className="hplc-caption" style={{ margin: 0 }}>含已排除样品</span>}
      <span className="hplc-trend-coverage">{plotted} / {resolved.chartKind === "scatter" ? resolved.filteredSamples : resolved.categories.length} 个{resolved.chartKind === "scatter" ? "样品" : axisNames[resolved.xAxis]}有绘制值</span>
    </div>
    {resolved.warnings.length > 0 && <p className="hplc-caption" role="status" style={{ marginTop: 0 }}>{resolved.warnings.join(" ")}</p>}
    {resolved.series.length && plotted ? <>
      <div className="hplc-chart-scroll" tabIndex={0} aria-label="自然语言曲线绘图区" ref={exportRef}>
        <div data-plot-export><HplcCurvePlot resolved={resolved} focus={focus} onFocus={setFocus} /></div>
      </div>
      <div className="hplc-legend hplc-trend-legend" aria-label="曲线图例">
        {resolved.chartKind === "scatter" ? <span><i style={{ backgroundColor: hplcChartColors[0] }} />{resolved.series[1]?.label} vs {resolved.series[0]?.label}</span>
          : resolved.series.map((series, index) => <span key={series.id}><i style={{ backgroundColor: hplcChartColors[index % hplcChartColors.length] }} />{series.label}{series.unit && resolved.mixedUnits ? " (" + series.unit + ")" : ""}</span>)}
        {resolved.series.some((series) => series.stats.anomalies > 0) && <span><i className="hplc-trend-anomaly-dot" />异常点</span>}
        {(resolved.spec.showTrendline || resolved.chartKind === "scatter") && <span><i style={{ backgroundColor: plotAxis }} />趋势线 / 线性拟合</span>}
      </div>
      {focused && <div className="hplc-row hplc-trend-readout">
        <div className="hplc-trend-values" aria-label="选中数值" title={focused.path}>
          <span>{focused.label}{focused.count !== undefined ? " · n = " + focused.count : ""}</span>
          {focused.excluded && <span className="hplc-state" data-state="review">已排除</span>}
          {resolved.series.map((series) => {
            const value = series.values[focus], sd = series.sd?.[focus];
            return <span key={series.id} data-anomaly={value !== undefined && hplcStatisticsAnomaly(value, series.percentage) || undefined}>
              {series.label} <strong>{value === undefined ? "—" : value.toFixed(Math.min(6, series.digits))}{sd !== undefined && (series.counts?.[focus] ?? 0) > 1 ? " ± " + sd.toFixed(Math.min(6, series.digits)) : ""}{series.unit === "%" ? "%" : ""}</strong>
            </span>;
          })}
        </div>
      </div>}
    </> : <p className="hplc-empty" role="status">当前描述下没有可绘制的数值，请换一种说法或返回手动指标。</p>}
  </>;
}

function niceRange(values: readonly number[], includeZero = false) {
  let lowest = Math.min(...values), highest = Math.max(...values);
  if (!Number.isFinite(lowest)) { lowest = 0; highest = 1; }
  if (includeZero) { lowest = Math.min(0, lowest); highest = Math.max(0, highest); }
  const padding = (highest - lowest || Math.abs(highest) || 1) * .07;
  const min = lowest >= 0 ? Math.max(0, lowest - padding) : lowest - padding;
  return { min: includeZero && lowest >= 0 ? 0 : min, max: highest + padding };
}

const tickText = (value: number) => Number(value.toPrecision(4)).toString();
const shortLabel = (label: string, max = 16) => label.length > max ? label.slice(0, max - 1) + "…" : label;

/** Multi-series line / grouped bar (± SD) / scatter (+ linear fit) renderer for resolved NL curves. */
export function HplcCurvePlot({ resolved, focus = -1, onFocus }: { resolved: ResolvedHplcCurve; focus?: number; onFocus?(index: number): void }) {
  if (resolved.chartKind === "scatter" && resolved.scatter) return <ScatterPlot resolved={resolved} />;
  const { categories, series } = resolved;
  const bar = resolved.chartKind === "bar";
  const rotate = categories.length > 8 && categories.length <= 60;
  const perCategory = bar ? Math.max(18, series.length * 13 + 10) : 9;
  const width = Math.max(760, Math.min(4_200, categories.length * perCategory + 120));
  const left = 82, right = 25, top = 30, bottom = rotate ? 104 : 69;
  const height = 360 + (rotate ? 35 : 0);
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const values: number[] = [];
  for (const item of series) item.values.forEach((value, index) => {
    if (value === undefined) return;
    values.push(value);
    const sd = item.sd?.[index];
    if (bar && sd !== undefined) values.push(value + sd, value - sd);
  });
  for (const item of series) for (const value of item.movingAverage ?? []) if (value !== undefined) values.push(value);
  const { min, max } = niceRange(values, bar);
  const y = (value: number) => top + (max - value) * plotHeight / (max - min || 1);
  const band = plotWidth / Math.max(1, categories.length);
  const x = (index: number) => bar ? left + band * (index + .5)
    : left + (categories.length === 1 ? plotWidth / 2 : plotWidth * index / (categories.length - 1));
  const yTicks = Array.from({ length: 6 }, (_, i) => min + (max - min) * i / 5);
  const tickCount = rotate || bar ? categories.length : Math.min(categories.length, Math.max(2, Math.floor(plotWidth / 115)));
  const xTicks = rotate || bar ? categories.map((_, index) => index)
    : Array.from({ length: tickCount }, (_, i) => Math.round(i * (categories.length - 1) / (tickCount - 1 || 1)));
  const showPoints = categories.length <= 180;
  const percentage = resolved.percentage;
  const pointIndex = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const scaled = (event.clientX - box.left) * width / box.width;
    if (scaled < left - 6 || scaled > width - right + 6 || !categories.length) return -1;
    if (bar) return Math.min(categories.length - 1, Math.max(0, Math.floor((scaled - left) / band)));
    return Math.min(categories.length - 1, Math.max(0, Math.round((scaled - left) * (categories.length - 1) / (plotWidth || 1))));
  };
  const barWidth = Math.max(3, Math.min(34, (band * .78) / Math.max(1, series.length)));

  return <svg xmlns="http://www.w3.org/2000/svg" className="hplc-trend-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    style={{ minWidth: width, fontFamily, fontSize: 12, color: plotText }} role="img" aria-label={resolved.title}
    onPointerMove={(event) => onFocus?.(pointIndex(event))}
    onPointerDown={(event) => { const index = pointIndex(event); if (index >= 0) onFocus?.(index); }}>
    <rect width={width} height={height} fill="#ffffff" />
    <text x={left} y={18} fill={plotText} fontWeight={650} fontSize={13}>{resolved.title}</text>
    <text transform={`translate(17 ${top + plotHeight / 2}) rotate(-90)`} textAnchor="middle" fill={plotText}>{resolved.yLabel}</text>
    {yTicks.map((value, index) => <g key={index}>
      <line x1={left} y1={y(value)} x2={width - right} y2={y(value)} stroke={plotGrid} />
      <text x={left - 8} y={y(value) + 4} textAnchor="end" fill={plotText} fontSize={11}>{tickText(value)}</text>
    </g>)}
    <path d={`M ${left} ${top} V ${top + plotHeight} H ${width - right}`} fill="none" stroke={plotAxis} />
    {percentage && min < 100 && max > 100 && <line x1={left} x2={width - right} y1={y(100)} y2={y(100)} stroke="#b46960" strokeDasharray="4 4"><title>100%</title></line>}
    {focus >= 0 && focus < categories.length && <line x1={x(focus)} x2={x(focus)} y1={top} y2={top + plotHeight} stroke="#a0b3c9" strokeDasharray="4 4" />}
    {xTicks.map((index, tick) => {
      const label = categories[index]?.label ?? "";
      return rotate ? <text key={index} x={x(index)} y={top + plotHeight + 12} fill={plotText} fontSize={10.5} textAnchor="end"
        transform={`rotate(-38 ${x(index)} ${top + plotHeight + 12})`}><title>{label}</title>{shortLabel(label, 18)}</text>
        : <text key={index} x={x(index)} y={top + plotHeight + 20} fill={plotText} fontSize={11}
          textAnchor={bar || categories.length === 1 ? "middle" : tick === 0 ? "start" : tick === xTicks.length - 1 ? "end" : "middle"}>
          <title>{label}</title>{shortLabel(label, bar ? Math.max(6, Math.floor(band / 7)) : 18)}</text>;
    })}
    <text x={left + plotWidth / 2} y={height - 10} textAnchor="middle" fill={plotText}>{resolved.xLabel}</text>
    {bar ? series.map((item, seriesIndex) => {
      const color = hplcChartColors[seriesIndex % hplcChartColors.length];
      return <g key={item.id}>{item.values.map((value, index) => {
        if (value === undefined) return null;
        const cx = x(index) + (seriesIndex - (series.length - 1) / 2) * barWidth;
        const sd = item.sd?.[index];
        const n = item.counts?.[index];
        const anomaly = hplcStatisticsAnomaly(value, item.percentage);
        const base = y(Math.max(min, Math.min(max, 0)));
        return <g key={index}>
          <rect x={cx - barWidth / 2 + .5} width={Math.max(1, barWidth - 1)} y={Math.min(y(value), base)} height={Math.max(1, Math.abs(base - y(value)))}
            fill={anomaly ? anomalyColor : color} fillOpacity={index === focus ? 1 : .86}>
            <title>{`${categories[index].label} · ${item.label} · ${value.toFixed(Math.min(6, item.digits))}${sd !== undefined && (n ?? 0) > 1 ? " ± " + sd.toFixed(Math.min(6, item.digits)) : ""}${n !== undefined ? " (n = " + n + ")" : ""}`}</title>
          </rect>
          {sd !== undefined && (n ?? 0) > 1 && sd > 0 && <g stroke={plotText} strokeWidth={1}>
            <line x1={cx} x2={cx} y1={y(value + sd)} y2={y(value - sd)} />
            <line x1={cx - 3.5} x2={cx + 3.5} y1={y(value + sd)} y2={y(value + sd)} />
            <line x1={cx - 3.5} x2={cx + 3.5} y1={y(value - sd)} y2={y(value - sd)} />
          </g>}
        </g>;
      })}</g>;
    }) : series.map((item, seriesIndex) => {
      const color = hplcChartColors[seriesIndex % hplcChartColors.length];
      return <g key={item.id}>
        {hplcTrendSegments(item.values).map((segment) => <g key={segment[0].index}>
          {segment.length > 1 && <polyline data-series={item.label} points={segment.map(({ index, value }) => `${x(index)},${y(value)}`).join(" ")}
            fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />}
          {segment.map(({ index, value }) => {
            const anomaly = hplcStatisticsAnomaly(value, item.percentage);
            if (!showPoints && !anomaly && index !== focus && segment.length > 1) return null;
            return <circle key={index} data-anomaly={anomaly || undefined} cx={x(index)} cy={y(value)} r={anomaly || index === focus ? 4.1 : 2.4}
              fill={anomaly ? anomalyColor : color} stroke="#ffffff" strokeWidth={anomaly || index === focus ? 1.2 : .55}>
              <title>{`${categories[index].label} · ${item.label} · ${value.toFixed(Math.min(6, item.digits))}`}</title>
            </circle>;
          })}
        </g>)}
      </g>;
    })}
    {series.map((item, seriesIndex) => {
      const color = hplcChartColors[seriesIndex % hplcChartColors.length];
      const nodes: ReactNode[] = [];
      if (item.movingAverage) for (const segment of hplcTrendSegments(item.movingAverage)) if (segment.length > 1)
        nodes.push(<polyline key={"ma" + segment[0].index} points={segment.map(({ index, value }) => `${x(index)},${y(value)}`).join(" ")}
          fill="none" stroke={color} strokeOpacity={.55} strokeWidth={3} strokeDasharray="7 4"><title>{item.label + " 移动平均"}</title></polyline>);
      else if (item.trend && categories.length > 1) {
        const first = 0, last = categories.length - 1;
        nodes.push(<line key="fit" x1={x(first)} x2={x(last)} y1={y(item.trend.intercept)} y2={y(item.trend.intercept + item.trend.slope * last)}
          stroke={color} strokeOpacity={.75} strokeWidth={1.4} strokeDasharray="6 4"><title>{`${item.label} 线性趋势 R² = ${item.trend.r2.toFixed(3)}`}</title></line>);
      }
      return <g key={"trend" + item.id}>{nodes}</g>;
    })}
  </svg>;
}

function ScatterPlot({ resolved }: { resolved: Pick<ResolvedHplcCurve,"title"|"xLabel"|"yLabel"|"scatter"> & { series: {percentage?:boolean;digits:number}[] } }) {
  const scatter = resolved.scatter!;
  const width = 760, height = 420, left = 82, right = 30, top = 30, bottom = 62;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const xs = scatter.points.map((point) => point.x), ys = scatter.points.map((point) => point.y);
  const xr = niceRange(xs), yr = niceRange(ys);
  const x = (value: number) => left + (value - xr.min) * plotWidth / (xr.max - xr.min || 1);
  const y = (value: number) => top + (yr.max - value) * plotHeight / (yr.max - yr.min || 1);
  const ticks = (range: { min: number; max: number }) => Array.from({ length: 6 }, (_, i) => range.min + (range.max - range.min) * i / 5);
  const [xs0, ys0] = [resolved.series[scatter.xSeries], resolved.series[scatter.ySeries]];
  const groups = [...new Set(scatter.points.map((point) => point.group ?? ""))];
  const colorFor = (group?: string) => groups.length > 1 && groups.length <= hplcChartColors.length
    ? hplcChartColors[groups.indexOf(group ?? "") % hplcChartColors.length] : hplcChartColors[0];
  const fit = scatter.fit;
  const clampY = (value: number) => Math.min(yr.max, Math.max(yr.min, value));
  return <svg xmlns="http://www.w3.org/2000/svg" className="hplc-trend-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    style={{ minWidth: width, fontFamily, fontSize: 12, color: plotText }} role="img" aria-label={resolved.title}>
    <rect width={width} height={height} fill="#ffffff" />
    <text x={left} y={18} fill={plotText} fontWeight={650} fontSize={13}>{resolved.title}</text>
    <text transform={`translate(17 ${top + plotHeight / 2}) rotate(-90)`} textAnchor="middle" fill={plotText}>{resolved.yLabel}</text>
    <text x={left + plotWidth / 2} y={height - 12} textAnchor="middle" fill={plotText}>{resolved.xLabel}</text>
    {ticks(yr).map((value, index) => <g key={"y" + index}>
      <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} stroke={plotGrid} />
      <text x={left - 8} y={y(value) + 4} textAnchor="end" fill={plotText} fontSize={11}>{tickText(value)}</text>
    </g>)}
    {ticks(xr).map((value, index) => <g key={"x" + index}>
      <line x1={x(value)} x2={x(value)} y1={top} y2={top + plotHeight} stroke={plotGrid} />
      <text x={x(value)} y={top + plotHeight + 18} textAnchor="middle" fill={plotText} fontSize={11}>{tickText(value)}</text>
    </g>)}
    <path d={`M ${left} ${top} V ${top + plotHeight} H ${width - right}`} fill="none" stroke={plotAxis} />
    {fit && <line x1={x(xr.min)} x2={x(xr.max)} y1={y(clampY(fit.intercept + fit.slope * xr.min))} y2={y(clampY(fit.intercept + fit.slope * xr.max))}
      stroke={plotAxis} strokeWidth={1.5} strokeDasharray="6 4"><title>线性拟合</title></line>}
    {scatter.points.map((point) => {
      const anomaly = hplcStatisticsAnomaly(point.x, xs0?.percentage) || hplcStatisticsAnomaly(point.y, ys0?.percentage);
      return <circle key={point.id} cx={x(point.x)} cy={y(point.y)} r={anomaly ? 4.6 : 3.8} fill={anomaly ? anomalyColor : colorFor(point.group)}
        fillOpacity={.85} stroke="#ffffff" strokeWidth={.8}>
        <title>{`${point.label}${point.group ? " · " + point.group : ""} · X ${point.x.toFixed(Math.min(6, xs0?.digits ?? 3))} · Y ${point.y.toFixed(Math.min(6, ys0?.digits ?? 3))}`}</title>
      </circle>;
    })}
    {fit && <g>
      <rect x={width - right - 222} y={top + 6} width={214} height={44} rx={7} fill="#ffffff" fillOpacity={.9} stroke={plotGrid} />
      <text x={width - right - 212} y={top + 24} fill={plotText} fontSize={11.5}>y = {tickText(fit.slope)} · x {fit.intercept >= 0 ? "+" : "−"} {tickText(Math.abs(fit.intercept))}</text>
      <text x={width - right - 212} y={top + 41} fill={plotText} fontSize={11.5}>R² = {fit.r2.toFixed(4)} · r = {fit.r.toFixed(3)} · n = {fit.n}</text>
    </g>}
  </svg>;
}

function TrendPlot({ fitWidth, kind, samples, indicator, curves, focus, axis, item, onPoint, onPin }: {
  fitWidth?:number;
  kind: "line" | "bar";
  samples: readonly HplcTrendSample[];
  indicator: HplcTrendIndicator;
  curves: DrawnSeries[];
  focus: number;
  axis: string;
  item: string;
  onPoint(index: number): void;
  onPin(index: number): void;
}) {
  const bar=kind==="bar";
  const width = fitWidth ?? Math.max(730, Math.min(bar ? 12000 : 3800, samples.length * (bar ? Math.max(12,curves.length*6+4):9) + 100));
  const height = fitWidth ? Math.max(305,Math.min(440,Math.round(fitWidth*.38))) : 380, left = 82, right = 25, top = 21, bottom = 69;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  let lowest = Infinity, highest = -Infinity;
  for (const series of curves) for (const n of series.values) {
    if (n === undefined) continue;
    lowest = Math.min(lowest, n);
    highest = Math.max(highest, n);
  }
  if(bar){lowest=Math.min(0,lowest);highest=Math.max(0,highest);}
  const padding = (highest - lowest || Math.abs(highest) || 1) * .07;
  const min = lowest >= 0 ? Math.max(0, lowest - padding) : lowest - padding;
  const max = highest + padding;
  const y = (value: number) => top + (max - value) * plotHeight / (max - min);
  const band=plotWidth/samples.length;
  const barWidth=Math.min(38,band*.84/curves.length);
  const x = (index: number) => bar ? left+(index+.5)*band : left + (samples.length === 1 ? plotWidth / 2 : plotWidth * index / (samples.length - 1));
  const tickCount = Math.min(samples.length, Math.max(2, Math.floor(plotWidth / 115)));
  const xTicks = Array.from({ length: tickCount }, (_, i) => Math.round(i * (samples.length - 1) / (tickCount - 1 || 1)));
  const yTicks = Array.from({ length: 6 }, (_, i) => min + (max - min) * i / 5);
  const pointIndex = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const scaled = (event.clientX - box.left) * width / box.width;
    if (scaled < left - 6 || scaled > width - right + 6) return -1;
    if (bar) return Math.max(0,Math.min(samples.length-1,Math.floor((scaled-left)/band)));
    return Math.min(samples.length - 1, Math.max(0, Math.round((scaled - left) * (samples.length - 1) / plotWidth)));
  };
  const showPoints = samples.length <= 180;

  return <svg xmlns="http://www.w3.org/2000/svg" className="hplc-trend-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    style={{ minWidth: width, fontFamily, color: plotText }}
    role="img" data-chart={kind} aria-label={indicator.label + " " + item + (bar?"柱状图":"曲线")}
    onPointerMove={(event) => onPoint(pointIndex(event))} onPointerLeave={() => onPoint(-1)}
    onPointerDown={(event) => { const index = pointIndex(event); if (index >= 0) onPin(index); }}>
    <rect width={width} height={height} fill="#fff" />
    <text transform={`translate(17 ${top + plotHeight / 2}) rotate(-90)`} textAnchor="middle" fill={plotText}>{indicator.label}</text>
    {yTicks.map((value, index) => <g key={index} className="hplc-trend-tick">
      <line x1={left} y1={y(value)} x2={width - right} y2={y(value)} stroke={plotGrid} />
      <text x={left - 8} y={y(value) + 4} textAnchor="end" fill={plotText}>{Number(value.toPrecision(4)).toString()}</text>
    </g>)}
    <path d={`M ${left} ${top} V ${top + plotHeight} H ${width - right}`} fill="none" stroke={plotAxis} />
    {indicator.percentage && min < 100 && max > 100 &&
      <line x1={left} x2={width - right} y1={y(100)} y2={y(100)} stroke="#b46960" strokeDasharray="4 4"><title>100%</title></line>}
    {focus >= 0 && <line x1={x(focus)} x2={x(focus)} y1={top} y2={top + plotHeight} stroke="#a0b3c9" strokeDasharray="4 4" />}
    {xTicks.map((index, tick) => <text key={index} className="hplc-trend-tick" x={x(index)} y={top + plotHeight + 20} fill={plotText}
      textAnchor={samples.length === 1 ? "middle" : tick === 0 ? "start" : tick === xTicks.length - 1 ? "end" : "middle"}>
      <title>{samples[index].label}</title>
      {samples[index].label.length > 18 ? samples[index].label.slice(0, 17) + "…" : samples[index].label}
    </text>)}
    <text x={left + plotWidth / 2} y={height - 13} textAnchor="middle" fill={plotText}>{axis}</text>
    {bar && <line x1={left} x2={width-right} y1={y(0)} y2={y(0)} stroke={plotAxis}/>}
    {curves.map((series,s) => <g key={series.id}>
      {bar ? series.values.map((value,index)=>{
        if(value===undefined || !Number.isFinite(value))return null;
        const anomaly=hplcStatisticsAnomaly(value,indicator.percentage);
        return <rect key={index} data-sample={samples[index].label} data-anomaly={anomaly||undefined}
          x={x(index)+(s-curves.length/2)*barWidth} y={Math.min(y(0),y(value))}
          width={barWidth*.94} height={Math.abs(y(0)-y(value))} fill={anomaly?anomalyColor:series.color}
          opacity={index===focus?1:.86} rx={Math.min(barWidth/5,2)}>
          <title>{samples[index].label+" · "+series.title+" · "+(series.displayValues?.[index]??value.toFixed(indicator.digits))}</title>
        </rect>;
      }) : hplcTrendSegments(series.values).map((segment) => <g key={segment[0].index}>
        {segment.length > 1 && <polyline data-series={series.title} points={segment.map(({ index, value }) => `${x(index)},${y(value)}`).join(" ")}
          fill="none" stroke={series.color} strokeWidth={1.8} strokeLinejoin="round" />}
        {segment.map(({ index, value }) => {
          const anomaly = hplcStatisticsAnomaly(value, indicator.percentage);
          if (!showPoints && !anomaly && index !== focus && segment.length > 1) return null;
          return <circle key={index} data-anomaly={anomaly || undefined} data-sample={samples[index].label}
            cx={x(index)} cy={y(value)} r={anomaly || index === focus ? 4.1 : 2.25}
            fill={anomaly ? anomalyColor : series.color} stroke="white" strokeWidth={anomaly || index === focus ? 1.2 : .55}>
            <title>{`${samples[index].label} · ${series.title} · ${series.displayValues?.[index] ?? value.toFixed(indicator.digits)}`}</title>
          </circle>;
        })}
      </g>)}
    </g>)}
  </svg>;
}
