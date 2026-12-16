import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HplcAPI } from "../../shared/hplc/ipc";
import type { HplcBatchSummary } from "../../shared/hplc/types";
import {
  HPLC_STATISTICS_WORKBOOK_NAME, HPLC_STATISTICS_WORKBOOK_ROUTE, HPLC_WORKBOOK_PREVIEW_LIMIT,
  XLSX_CONTENT_TYPE, isLocalWorkbookHost,
} from "../../shared/hplc/workbook-source";
import { Icon } from "../components/Icon";
import { downloadBlob } from "../utils/download";
import type { PreviewWorkbook } from "./workbookPreview";
import type { ExportSheet } from "./sheetExport";

type SourceFile = PreviewWorkbook & { bytes: Uint8Array };
export type ResultView = "table" | "statistics";

async function loadReference(readDesktop: HplcAPI["referenceWorkbook"] | undefined, signal: AbortSignal) {
  if (readDesktop) return readDesktop();
  if (!isLocalWorkbookHost(window.location.hostname)) return;
  const response = await fetch(HPLC_STATISTICS_WORKBOOK_ROUTE, { signal, cache: "no-store" });
  const type = response.headers.get("Content-Type")?.split(";")[0].trim();
  if (response.status === 404 || (response.ok && type !== XLSX_CONTENT_TYPE)) return;
  if (!response.ok) throw new Error("本地统计表读取失败。");
  return new Uint8Array(await response.arrayBuffer());
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}

// Both views use the same source. A sheet is a data set, not a navigation mode.
export function useHplcTables(batchId: string | undefined, api?: Pick<HplcAPI,"referenceWorkbook">, web = false) {
  const [reference, setReference] = useState<SourceFile>();
  const [opened, setOpened] = useState<SourceFile>();
  const [choice, setChoice] = useState(() => web && new URLSearchParams(window.location.search).get("view")==="workbook" ? "ref:0" : "");
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!api && !web) return;
    const controller = new AbortController();
    void loadReference(api?.referenceWorkbook, controller.signal).then(async bytes => {
      if (!bytes || controller.signal.aborted) return;
      const { readPreviewWorkbook } = await import("./workbookPreview");
      if (!controller.signal.aborted) setReference({ ...readPreviewWorkbook(bytes,HPLC_STATISTICS_WORKBOOK_NAME), bytes });
    }).catch(cause => {
      if (!controller.signal.aborted) setError(message(cause));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api,web]);

  async function open(file: File) {
    if (opening) return;
    setError("");
    setOpening(true);
    try {
      if (!/\.xlsx$/iu.test(file.name)) throw new Error("请选择 .xlsx 文件。");
      if (file.size > HPLC_WORKBOOK_PREVIEW_LIMIT) throw new Error("Excel 文件超过 8 MB，无法读取。");
      const { readPreviewWorkbook } = await import("./workbookPreview");
      const bytes = new Uint8Array(await file.arrayBuffer());
      setOpened({ ...readPreviewWorkbook(bytes,file.name),bytes });
      setRevision(r=>r+1);
      setChoice("file:0");
    } catch (cause) {
      setError(message(cause));
    } finally { setOpening(false); }
  }

  const selected = choice || (batchId ? "" : reference ? "ref:0" : opened ? "file:0" : "");
  const book = selected.startsWith("file:") ? opened : selected.startsWith("ref:") ? reference : undefined;
  const sheet = book?.sheets[Number(selected.split(":")[1])];
  return { reference, opened, book, sheet, open, loading, opening, error, clearError:()=>setError(""),
    key:sheet ? selected + (book===opened ? ":"+revision : "") : batchId,
    value:sheet ? selected : batchId ? "batch:"+batchId : "", select:setChoice };
}

interface PickerProps {
  source: ReturnType<typeof useHplcTables>;
  batches: HplcBatchSummary[];
  onBatch(id:string): void;
  disabled?: boolean;
}

export function HplcSourcePicker({ source, batches, onBatch, disabled }: PickerProps) {
  const file = useRef<HTMLInputElement>(null);
  return <div className="hplc-source-picker">
    <select aria-label="HPLC 数据选择" title={source.sheet?.name ?? batches.find(b=>"batch:"+b.id===source.value)?.name}
      value={source.value} disabled={disabled || source.opening || (!batches.length&&!source.value)} onChange={event=>{
        const id=event.currentTarget.value;
        source.clearError();
        if (id.startsWith("batch:")) onBatch(id.slice(6));
        else source.select(id);
      }}>
      {!source.value && <option value="">{source.loading ? "加载中…" : "暂无统计数据"}</option>}
      {!!batches.length && <optgroup label="导入批次">{batches.map(b=>
        <option key={b.id} value={"batch:"+b.id}>{b.name} · {b.samples} 个样品 · {new Date(b.createdAt).toLocaleString("zh-CN")}</option>)}</optgroup>}
      {source.reference && <optgroup label="参考统计表">{source.reference.sheets.map((s,i)=>
        <option key={s.name} value={"ref:"+i}>{s.name}</option>)}</optgroup>}
      {source.opened && <optgroup label={source.opened.filename}>{source.opened.sheets.map((s,i)=>
        <option key={s.name} value={"file:"+i}>{s.name}</option>)}</optgroup>}
    </select>
    <button type="button" className="button hplc-open-sheet" disabled={disabled || source.opening}
      title="打开本地统计表 (.xlsx)" aria-label="打开统计表" onClick={()=>file.current?.click()}>
      <Icon name="folder" size={16} /><span>{source.opening ? "读取中…" : "打开表格"}</span>
    </button>
    <input ref={file} type="file" accept=".xlsx" aria-label="选择统计表文件" hidden onChange={event=>{
      const chosen=event.currentTarget.files?.[0]; event.currentTarget.value="";
      if(chosen) void source.open(chosen);
    }} />
  </div>;
}

export function HplcResultBar({ picker, info, extra, filename, createSheet }: {
  picker: ReactNode; info?: ReactNode; extra?: ReactNode; filename?:string; createSheet?:()=>ExportSheet;
}) {
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  async function save(){
    if(!createSheet || !filename || saving)return;
    setSaving(true);
    setError("");
    try {
      const { exportSheet }=await import("./sheetExport");
      const bytes=exportSheet(createSheet());
      downloadBlob(filename.slice(0,130)+".xlsx",new Blob([bytes],{type:XLSX_CONTENT_TYPE}));
    } catch (cause){ setError(message(cause)); }
    finally{setSaving(false);}
  }
  return <>
    <div className="hplc-result-bar">
      {picker}
      {info && <span className="hplc-result-count">{info}</span>}
      <div className="hplc-result-actions">
        {extra && <details className="hplc-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}}
          onKeyDown={e=>{if(e.key==="Escape")e.currentTarget.open=false;}}>
          <summary>更多 <Icon name="chevron" size={12}/></summary>
          <div onClick={e=>{const menu=e.currentTarget.closest("details");if(menu)menu.open=false;}}>{extra}</div>
        </details>}
        {filename && <button type="button" className="button primary-button hplc-excel" disabled={!createSheet||saving}
          onClick={()=>void save()} title="导出正在查看的统计表，包含全部匹配行">
          <Icon name="import" size={15} />{saving?"正在导出…":"导出 Excel"}
        </button>}
      </div>
    </div>
    {error && <p role="alert" className="hplc-inline-warning">{error}</p>}
  </>;
}
