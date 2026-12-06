import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HplcAPI } from "../../shared/hplc/ipc";
import {
  HPLC_STATISTICS_WORKBOOK_NAME, HPLC_STATISTICS_WORKBOOK_ROUTE,
  HPLC_WORKBOOK_PREVIEW_LIMIT, XLSX_CONTENT_TYPE, isLocalWorkbookHost,
} from "../../shared/hplc/workbook-source";
import { readPreviewWorkbook, type PreviewSheet, type PreviewWorkbook } from "./workbookPreview";
import { workbookTrendData } from "./workbookTrends";
import { HplcTrendChart, type HplcCurveAIProps } from "./HplcTrends";

async function loadReference(readDesktop: HplcAPI["referenceWorkbook"] | undefined, signal: AbortSignal) {
  if (readDesktop) return readDesktop();
  if (!isLocalWorkbookHost(window.location.hostname)) return;
  const response = await fetch(HPLC_STATISTICS_WORKBOOK_ROUTE, { signal, cache: "no-store" });
  const type = response.headers.get("Content-Type")?.split(";")[0].trim();
  if (response.status === 404 || (response.ok && type !== XLSX_CONTENT_TYPE)) return;
  if (!response.ok) throw new Error("本地统计工作簿读取失败。");
  return new Uint8Array(await response.arrayBuffer());
}

export function HplcWorkbookPreview({ readReference, ai, modelLabel, onOpenSettings, initialCurveSpec }: {
  readReference?: HplcAPI["referenceWorkbook"];
} & HplcCurveAIProps) {
  const [reference, setReference] = useState<PreviewWorkbook>();
  const [selected, setSelected] = useState<PreviewWorkbook>();
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mode, setMode] = useState<"table" | "curves">(() =>
    initialCurveSpec || new URLSearchParams(window.location.search).get("mode") === "curves" ? "curves" : "table");
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const workbook = selected ?? reference;
  const sheet = workbook?.sheets[sheetIndex];
  const trends = useMemo(() => mode === "curves" && sheet ? workbookTrendData(sheet) : undefined, [mode, sheet]);

  useEffect(() => {
    const controller = new AbortController();
    void loadReference(readReference, controller.signal).then((bytes) => {
      if (bytes && !controller.signal.aborted) setReference(readPreviewWorkbook(bytes, HPLC_STATISTICS_WORKBOOK_NAME));
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(message(cause));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [readReference]);

  async function openFile(file: File) {
    setError("");
    setOpening(true);
    try {
      if (!/\.xlsx$/iu.test(file.name)) throw new Error("请选择 .xlsx 工作簿。");
      if (file.size > HPLC_WORKBOOK_PREVIEW_LIMIT) throw new Error("Excel 工作簿超过 8 MB，无法预览。");
      setSelected(readPreviewWorkbook(new Uint8Array(await file.arrayBuffer()), file.name));
      setSheetIndex(0);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setOpening(false);
    }
  }

  return <section className="hplc-card hplc-workbook" aria-label="Excel 统计工作簿">
    <div className="hplc-row hplc-workbook-header">
      <h2 title={workbook?.filename}>{workbook?.filename ?? "Excel 工作簿"}</h2>
      <div className="hplc-actions">
        {selected && reference && <button type="button" className="button" onClick={() => {
          setSelected(undefined);
          setSheetIndex(0);
          setError("");
        }}>返回统计工作簿</button>}
        <button type="button" className="button" disabled={opening} onClick={() => picker.current?.click()}>打开 Excel 文件</button>
        <input ref={picker} type="file" accept=".xlsx" aria-label="选择 Excel 工作簿" hidden onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void openFile(file);
        }} />
      </div>
    </div>
    {error && <p className="hplc-inline-warning" role="alert">{error}</p>}
    {workbook && sheet ? <>
      <div className="hplc-row hplc-workbook-viewbar">
        <nav className="hplc-tabs hplc-workbook-tabs" aria-label="Excel 工作表">
          {workbook.sheets.map((item, index) => <button type="button" key={item.name}
            aria-current={index === sheetIndex ? "page" : undefined} onClick={() => setSheetIndex(index)}>{item.name}</button>)}
          <span className="hplc-workbook-mode">只读预览</span>
        </nav>
        <div className="hplc-tabs hplc-workbook-source" role="group" aria-label="工作簿显示方式">
          <button type="button" aria-pressed={mode === "table"} onClick={() => setMode("table")}>表格</button>
          <button type="button" aria-pressed={mode === "curves"} onClick={() => setMode("curves")}>统计曲线</button>
        </div>
      </div>
      {trends ? <HplcTrendChart key={workbook.filename + ":" + sheetIndex} samples={trends.samples} indicators={trends.indicators}
        title={trends.item + "趋势"} description={trends.samples.length + " 个" + trends.item + " · 按工作表顺序"}
        item={trends.item} axis={trends.axis} seriesLabel="分组" panelLabel="工作簿统计曲线" embedded
        ai={ai} modelLabel={modelLabel} onOpenSettings={onOpenSettings} initialCurveSpec={initialCurveSpec} />
        : <WorkbookSheet sheet={sheet} />}
    </> : <p className="hplc-empty" role="status">{loading || opening ? "正在读取工作簿…"
      : "请选择要查看的 Excel 文件。"}</p>}
  </section>;
}

function WorkbookSheet({ sheet }: { sheet: PreviewSheet }) {
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    viewport.current?.scrollTo(0, 0);
  }, [sheet]);
  const displayRows = (start: number, end: number) => sheet.rows.slice(start, end).map((row, index) => {
    const rowIndex = start + index;
    return <tr key={rowIndex} data-title={rowIndex === 0 && sheet.headingRows > 0 ? "true" : undefined}>
      {row.map((cell) => {
        const Cell = rowIndex < sheet.headingRows ? "th" : "td";
        return <Cell key={cell.address} colSpan={cell.columns} rowSpan={cell.rows} title={cell.text || undefined}
          data-cell={cell.address}
          data-pinned={cell.column === 0 && cell.columns === 1 && sheet.headingRows > 0 ? "true" : undefined}
          data-amount={cell.numeric ? "true" : undefined} data-anomaly={cell.highlight ? "true" : undefined}
          style={{ backgroundColor: cell.highlight ? undefined : cell.fill }}>{cell.text}</Cell>;
      })}
    </tr>;
  });
  return <div className="hplc-workbook-scroll" tabIndex={0} ref={viewport} aria-label={sheet.name + " 表格区域"}>
    <table className="hplc-workbook-grid" style={{ width: sheet.widths.reduce((sum, width) => sum + width, 0) }} aria-label={sheet.name}>
      <colgroup>{sheet.widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
      {sheet.headingRows > 0 && <thead>{displayRows(0, sheet.headingRows)}</thead>}
      <tbody>{displayRows(sheet.headingRows, sheet.rows.length)}</tbody>
    </table>
  </div>;
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}
