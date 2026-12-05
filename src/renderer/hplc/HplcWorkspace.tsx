import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { HPLC_BYTES_LIMIT, HPLC_FILE_LIMIT, HPLC_SINGLE_LIMIT, type HplcAPI, type HplcProgress, type HplcUpload } from "../../shared/hplc/ipc";
import type { HplcBatch, HplcBatchSummary } from "../../shared/hplc/types";
import { Icon } from "../components/Icon";
import { HplcImport } from "./HplcImport";
import { HplcReview } from "./HplcReview";
import { HplcCalibration } from "./HplcCalibration";
import { HplcQuantitation } from "./HplcQuantitation";
import { HplcStatistics } from "./HplcStatistics";
import { HplcTrends } from "./HplcTrends";
import { HplcWebWorkspace } from "./HplcWebWorkspace";
import "./hplc.css";

const HplcWorkbookPreview = lazy(async () => ({ default: (await import("./HplcWorkbookPreview")).HplcWorkbookPreview }));
const workbookLoading = <p className="hplc-empty" role="status">正在读取工作簿…</p>;

const tabs = {
  import: "数据导入", parser: "报告解析", calibration: "标准曲线", quantitation: "定量分析",
  table: "统计表格", curves: "数据曲线", statistics: "批量统计",
} as const;
type Tab = keyof typeof tabs;

async function readDrop(data: DataTransfer): Promise<HplcUpload[]> {
  const entries = [...data.items].filter((item) => item.kind === "file").map((item) => item.webkitGetAsEntry());
  const looseFiles = [...data.files];
  const files: { file: File; path: string }[] = [];
  let total = 0;
  const add = (file: File, path: string) => {
    total += file.size;
    if (file.size > HPLC_SINGLE_LIMIT || total > HPLC_BYTES_LIMIT || files.length >= HPLC_FILE_LIMIT) {
      throw new Error("拖入文件超过单项 64 MiB 或单批 1,000 项、256 MiB。");
    }
    files.push({ file, path });
  };
  async function walk(entry: FileSystemEntry) {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      add(file, entry.fullPath.replace(/^\//, ""));
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const block = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!block.length) break;
        for (const nested of block) await walk(nested);
      }
    }
  }
  if (entries.length && entries.every((entry) => !!entry)) {
    for (const entry of entries) await walk(entry!);
  } else for (const file of looseFiles) add(file, file.webkitRelativePath || file.name);
  if (!files.length) throw new Error("拖入内容没有可读取的文件。");
  const result: HplcUpload[] = [];
  for (const { file, path } of files) result.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) });
  return result;
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}

export type BatchOperation = (work: () => Promise<HplcBatch | undefined>) => Promise<HplcBatch | undefined>;

export function HplcWorkspace({ api }: { api?: HplcAPI }) {
  const [batch, setBatch] = useState<HplcBatch>();
  const [batches, setBatches] = useState<HplcBatchSummary[]>([]);
  const [tab, setTab] = useState<Tab>("import");
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!api);
  const [progress, setProgress] = useState<HplcProgress>();
  const [dragOver, setDragOver] = useState(false);
  const [workbookSelected, setWorkbookSelected] = useState(false);
  const showWorkbook = tab === "table" && (workbookSelected || !batch);
  const content = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [tab, batch?.id, showWorkbook]);

  useEffect(() => {
    if (!api) return;
    let active = true;
    const unsubscribe = api.onProgress((change) => setProgress(change.file ? change : undefined));
    void api.list().then(async (items) => {
      if (active) setBatches(items);
      const newest = items[0] && await api.get(items[0].id);
      if (active && newest) setBatch(newest);
    }).catch((error: unknown) => { if (active) setNotice({ text: message(error), error: true }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; unsubscribe(); };
  }, [api]);

  async function operate(work: () => Promise<HplcBatch | undefined>, imported = false) {
    if (busy || !api) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const next = await work();
      if (!next) return;
      setBatch(next);
      if (imported) {
        setWorkbookSelected(false);
        setTab((current) => next.reports.length ? (current === "curves" ? "curves" : "table") : "import");
        setBatches(await api.list());
        setNotice({ text: next.reports.length ? "批次已保存。" : "批次已保存，可在来源清单核对读取结果。" });
      }
      return next;
    } catch (error) {
      setNotice({ text: message(error), error: true });
    } finally {
      setBusy(false);
      setProgress(undefined);
    }
  }

  async function saveFile(work: () => Promise<string | undefined>) {
    setNotice(undefined);
    try {
      const path = await work();
      if (path) setNotice({ text: "已保存至 " + path });
    } catch (error) { setNotice({ text: message(error), error: true }); }
  }

  function drop(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragOver(false);
    if (!api || busy || loading) return;
    const files = readDrop(event.dataTransfer);
    void operate(async () => api.drop(await files), true);
  }

  if (!api) return <HplcWebWorkspace />;
  return <section className="hplc-workspace" onDrop={drop}
    onDragOver={(event) => {
      if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); if (!busy && !loading) setDragOver(true); }
    }} onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
    }}>
    <div className="hplc-navigation glass-surface">
      <nav aria-label="HPLC 分析步骤" className="hplc-tabs">
        {(Object.keys(tabs) as Tab[]).map((id) => <button type="button" key={id}
          aria-current={tab === id ? "page" : undefined} disabled={loading || (!batch && id !== "import" && id !== "table")} onClick={() => {
            setTab(id);
            if (!notice?.error) setNotice(undefined);
          }}>
          {tabs[id]}
        </button>)}
      </nav>
      {!showWorkbook && <label className="hplc-batch-picker"><Icon name="folder" size={15} />
        <select aria-label="HPLC 当前批次" disabled={busy || loading || !batches.length} value={batch?.id ?? ""}
          onChange={(event) => { const id = event.target.value; if (id) void operate(() => api.get(id)); }}>
          {!batches.length && <option value="">尚无批次</option>}
          {batches.map((item) => <option key={item.id} value={item.id}>{item.name} · {new Date(item.createdAt).toLocaleString("zh-CN")}</option>)}
        </select>
      </label>}
    </div>
    {notice && <div className="hplc-banner" data-error={!!notice.error} role={notice.error ? "alert" : "status"}>
      <span>{notice.text}</span><button type="button" className="button" onClick={() => setNotice(undefined)}>关闭</button>
    </div>}
    {busy && <div className="hplc-progress" role="status">
      {progress ? <><progress max={progress.discovered} value={progress.done} />
        <span title={progress.file}>正在导入 {progress.done}/{progress.discovered} · {progress.file.split("/").at(-1)}</span></> : <span>正在处理…</span>}
    </div>}
    <div className="hplc-content" ref={content}>
      {loading ? <p className="hplc-empty" role="status">正在读取批次…</p> : <>
        {tab === "import" && <HplcImport batch={batch} dragOver={dragOver} disabled={busy} onPick={(mode) => void operate(() => api.pick(mode), true)}
          onOriginal={(id, file) => void saveFile(() => api.original(id, file))} onReview={() => setTab("parser")}
          onStatistics={() => { setWorkbookSelected(false); setTab("table"); }} />}
        {batch && tab === "parser" && <HplcReview key={batch.id} batch={batch} disabled={busy}
          onSave={(config) => operate(() => api.save(batch.id, batch.revision, config))}
          onOriginal={(file) => void saveFile(() => api.original(batch.id, file))} />}
        {batch && tab === "calibration" && <HplcCalibration key={batch.id} batch={batch} batches={batches} api={api}
          disabled={busy} operate={operate} saveFile={saveFile} onOriginal={(file) => void saveFile(() => api.original(batch.id, file))} />}
        {batch && tab === "quantitation" && <HplcQuantitation key={batch.id} batch={batch} disabled={busy}
          onSave={(config) => operate(() => api.save(batch.id, batch.revision, config))} />}
        {tab === "table" && batch && <div className="hplc-tabs hplc-workbook-source" role="group" aria-label="统计表格来源">
          <button type="button" aria-pressed={!showWorkbook} onClick={() => setWorkbookSelected(false)}>当前批次</button>
          <button type="button" aria-pressed={showWorkbook} onClick={() => setWorkbookSelected(true)}>Excel 工作簿</button>
        </div>}
        {showWorkbook && <Suspense fallback={workbookLoading}><HplcWorkbookPreview readReference={api.referenceWorkbook} /></Suspense>}
        {batch && tab === "curves" && <HplcTrends key={batch.id} batch={batch} api={api} />}
        {batch && !showWorkbook && (tab === "table" || tab === "statistics") && <HplcStatistics key={batch.id} batch={batch}
          batches={batches} api={api} view={tab === "table" ? "table" : "charts"} saveFile={saveFile}
          busy={busy} onQuantitation={() => setTab("quantitation")}
          onTemplate={(config) => void operate(() => api.save(batch.id, batch.revision, config))} />}
      </>}
    </div>
    {dragOver && tab !== "import" && <div className="hplc-drop-overlay">松开以创建导入批次</div>}
  </section>;
}
