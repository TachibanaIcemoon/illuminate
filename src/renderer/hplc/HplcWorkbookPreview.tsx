import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { XLSX_CONTENT_TYPE } from "../../shared/hplc/workbook-source";
import { Icon } from "../components/Icon";
import { downloadBlob } from "../utils/download";
import type { PreviewSheet } from "./workbookPreview";
import { workbookTrendData } from "./workbookTrends";
import { HplcResultBar, type ResultView } from "./HplcResults";
import { HplcTrendChart, type HplcCurveAIProps, type HplcPlotKind } from "./HplcTrends";

export function HplcWorkbookPreview({ sheet, view, original, picker, ...ai }: {
  sheet:PreviewSheet;
  view:ResultView;
  original:{filename:string;bytes:Uint8Array};
  picker:ReactNode;
} & HplcCurveAIProps) {
  const [kind,setKind]=useState<HplcPlotKind>("line");
  const trends=useMemo(()=>workbookTrendData(sheet),[sheet]);
  const [sampleAxis,setSampleAxis]=useState(false);
  const selectable=trends.item==="文件" && trends.sampleColumn!==undefined;
  const differences=useMemo(()=>new Map(trends.samples.filter(s=>s.detail).map(s=>[s.id,s.label])),[trends]);
  const data=useMemo(()=>sampleAxis ? trends.samples.map(s=>({...s,label:s.sampleNumber || s.label,
    detail:s.path?"来源 "+s.label:undefined})) : trends.samples,[trends,sampleAxis]);
  const axisPicker=selectable && <label>横轴
    <select aria-label="横轴标识" value={sampleAxis?"sample":"file"} onChange={e=>setSampleAxis(e.target.value==="sample")}>
      <option value="file">来源文件</option><option value="sample">样品编号</option>
    </select>
  </label>;
  return <section className="hplc-card hplc-workbook hplc-results" aria-label={sheet.name}>
    <HplcResultBar picker={picker} info={<>{trends.samples.length} 个{selectable?"样品":trends.item}
        {differences.size>0 && <span className="hplc-id-warning" title="橙色编号与文件名不同，保留了原表的对应关系。"> · {differences.size} 条编号差异</span>}</>}
      filename={view==="table" ? sheet.name : undefined}
      createSheet={sheet.rows.length ? ()=>({...sheet,rows:sheet.rows.map(row=>row.map(cell=>
        cell.column===trends.sampleColumn && differences.has(cell.address.match(/\d+$/)?.[0]??"")
          ? {...cell,fill:"#FFF1CF"} : cell))}) : undefined}
      extra={<button type="button" onClick={()=>downloadBlob(original.filename,
        new Blob([new Uint8Array(original.bytes)],{type:XLSX_CONTENT_TYPE}))}>另存完整原文件</button>}/>
    {view==="table" ? <WorkbookSheet sheet={sheet} differences={differences} sampleColumn={trends.sampleColumn}/> :
      <HplcTrendChart defaultKind={kind} onKindChange={setKind} samples={data} axisPicker={axisPicker} indicators={trends.indicators}
        title={sheet.name} description={sheet.name+" · "+trends.samples.length+" 个"+trends.item}
        item={sampleAxis?"样品":trends.item} axis={sampleAxis?"样品编号":trends.axis} seriesLabel={sheet.headingRows>=2?"化合物":"系列"} panelLabel="批量统计" embedded {...ai}/>}
  </section>;
}

function WorkbookSheet({ sheet, differences, sampleColumn }: { sheet: PreviewSheet; differences: Map<string,string>; sampleColumn?:number }) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    viewport.current?.scrollTo(0, 0);
  }, [sheet]);
  const widths = useMemo(() => {
    if(sheet.headingRows!==3)return sheet.widths;
    const headers=new Map(sheet.rows[2].map(c=>[c.column,c.text]));
    return sheet.widths.map((stored,i)=>{
      const heading=headers.get(i)??"";
      if (i===0) return Math.max(118,Math.min(128,stored));
      if (/^HPLC/i.test(heading))return 94;
      if (/总质量/u.test(heading))return 108;
      if (/[%％]/u.test(heading))return 79;
      return stored;
    });
  },[sheet]);
  const displayRows = (start: number, end: number) => sheet.rows.slice(start, end).map((row, index) => {
    const rowIndex = start + index;
    return <tr key={rowIndex} data-title={rowIndex === 0 && sheet.headingRows >= 3 ? "true" : undefined}>
      {row.map((cell) => {
        const Cell = rowIndex < sheet.headingRows ? "th" : "td";
        const other = rowIndex>=sheet.headingRows && cell.column===sampleColumn ?
          differences.get(cell.address.match(/\d+$/u)?.[0]??"") : undefined;
        return <Cell key={cell.address} colSpan={cell.columns} rowSpan={cell.rows}
          title={other ? "样品编号 "+cell.text+"，来源文件 "+other : cell.text || undefined}
          data-different={!!other || undefined}
          data-cell={cell.address}
          data-pinned={cell.column === 0 && cell.columns === 1 && sheet.headingRows > 0 ? "true" : undefined}
          data-amount={cell.numeric ? "true" : undefined} data-anomaly={cell.highlight ? "true" : undefined}
          style={{ backgroundColor: cell.highlight || other ? undefined : cell.fill }}>{other && <Icon name="warning" size={13}/>}
          {rowIndex===0 && sheet.headingRows>=3 && cell.columns>1 ? <span className="hplc-sheet-title">{cell.text}</span> : cell.text}</Cell>;
      })}
    </tr>;
  });
  return <div className="hplc-workbook-scroll" tabIndex={0} ref={viewport} aria-label={sheet.name + " 表格区域"}>
    <table className="hplc-workbook-grid" style={{ width: widths.reduce((sum, width) => sum + width, 0) }} aria-label={sheet.name}>
      <colgroup>{widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
      {sheet.headingRows > 0 && <thead>{displayRows(0, sheet.headingRows)}</thead>}
      <tbody>{displayRows(sheet.headingRows, sheet.rows.length)}</tbody>
    </table>
  </div>;
}
