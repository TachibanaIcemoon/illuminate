import { lazy, Suspense, useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { HPLC_BYTES_LIMIT, HPLC_FILE_LIMIT, HPLC_FILES, HPLC_SINGLE_LIMIT, type HplcStatisticsAPI } from "../../shared/hplc/ipc";
import { HPLC_LOCAL_BATCH_ROUTE, type HplcStatisticsPreset, type HplcStatisticsSettings } from "../../shared/hplc/statistics-layout";
import type { HplcBatch, HplcBatchSummary } from "../../shared/hplc/types";
import { isLocalWorkbookHost } from "../../shared/hplc/workbook-source";
import { HplcStatistics } from "./HplcStatistics";
import { HplcSourcePicker, useHplcTables, type ResultView } from "./HplcResults";

const ReferenceWorkbook = lazy(async () => ({ default: (await import("./HplcWorkbookPreview")).HplcWorkbookPreview }));

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(HPLC_LOCAL_BATCH_ROUTE + path, { cache: "no-store", ...init });
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("本机批次服务尚未连接。");
  const result = await response.json();
  if (!response.ok) throw new Error(result?.error || "本机 HPLC 操作未完成。");
  return result as T;
}

const batchPath = (id: string) => "/batches/" + encodeURIComponent(id);
const settingsPath = (id: string) => batchPath(id) + "/statistics";
const json = (method: string, value: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
});
const browserStatistics: HplcStatisticsAPI = {
  get: (id) => request<HplcBatch>(batchPath(id)),
  statisticsSettings: (id) => request<HplcStatisticsSettings>(settingsPath(id)),
  saveStatisticsPreset: (value) => request<HplcStatisticsPreset>("/presets", json("POST", value)),
  selectStatisticsPreset: (id, presetId) => request<void>(settingsPath(id), json("PUT", { presetId })),
};

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const limitError = "导入超过单个文件 64 MiB 或单批 1,000 项、256 MiB。";

interface WebUpload { file: File; path: string }

/** Read dropped files and folders (recursively) like the desktop HplcWorkspace. */
async function readWebDrop(data: DataTransfer): Promise<WebUpload[]> {
  const entries = [...data.items].filter((item) => item.kind === "file").map((item) => item.webkitGetAsEntry?.() ?? null);
  const looseFiles = [...data.files];
  const files: WebUpload[] = [];
  let total = 0;
  const add = (file: File, path: string) => {
    total += file.size;
    if (file.size > HPLC_SINGLE_LIMIT || total > HPLC_BYTES_LIMIT || files.length >= HPLC_FILE_LIMIT) throw new Error(limitError);
    files.push({ file, path });
  };
  async function walk(entry: FileSystemEntry) {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      add(file, entry.fullPath.replace(/^\//u, "") || file.name);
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
  return files;
}

export function HplcWebWorkspace() {
  const local = isLocalWorkbookHost(window.location.hostname);
  const [view, setView] = useState<ResultView>(() => {
    const params=new URLSearchParams(window.location.search);
    return ["statistics","curves"].includes(params.get("view")??"") || params.get("mode")==="curves" ? "statistics":"table";
  });
  const [batches, setBatches] = useState<HplcBatchSummary[]>([]);
  const [selected, setSelected] = useState("");
  const [batch, setBatch] = useState<HplcBatch>();
  const source=useHplcTables(selected,undefined,true);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(local);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const listRequest = useRef(0);
  const displayed = batch?.id === selected ? batch : undefined;

  const synchronize = useCallback(async (preferred?: string) => {
    if (!local) return;
    const operation = ++listRequest.current;
    try {
      const records = await request<HplcBatchSummary[]>("/batches");
      if (operation !== listRequest.current) return;
      setBatches(records);
      setSelected((id) => preferred ?? (records.some((item) => item.id === id) ? id : records[0]?.id ?? ""));
      setRefresh((value) => value + 1);
      setError("");
    } catch (cause) {
      if (operation === listRequest.current) setError(message(cause));
    } finally {
      if (operation === listRequest.current) setLoading(false);
    }
  }, [local]);

  useEffect(() => {
    if (!local) return;
    const onFocus = () => { void synchronize(); };
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      ++listRequest.current;
      window.removeEventListener("focus", onFocus);
    };
  }, [local, synchronize]);

  useEffect(() => {
    if (!selected || source.sheet) return;
    const controller = new AbortController();
    void request<HplcBatch>(batchPath(selected), { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) { setBatch(result); setError(""); }
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(message(cause)); });
    return () => controller.abort();
  }, [selected, source.sheet, refresh]);

  async function importFiles(input: (File | WebUpload)[]) {
    if (importing || !input.length) return;
    const files = input.map((item) => item instanceof File ? { file: item, path: item.webkitRelativePath || item.name } : item);
    setImporting(true);
    setError("");
    try {
      if (files.length > HPLC_FILE_LIMIT || files.some(({ file }) => file.size > HPLC_SINGLE_LIMIT) ||
        files.reduce((sum, { file }) => sum + file.size, 0) > HPLC_BYTES_LIMIT) {
        throw new Error(limitError);
      }
      const form = new FormData();
      for (const { file, path } of files) form.append("files", file, path || file.name);
      const next = await request<HplcBatch>("/imports", { method: "POST", body: form });
      setBatch(next);
      setSelected(next.id);
      source.select("");source.clearError();
      setView("table");
      await synchronize(next.id);
    } catch (cause) { setError(message(cause)); }
    finally { setImporting(false); }
  }

  function drop(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragOver(false);
    if (importing || source.opening) return;
    const file=event.dataTransfer.files[0];
    if (event.dataTransfer.files.length===1 && /\.xlsx$/iu.test(file?.name??"")){
      setError("");void source.open(file);return;
    }
    if (!local){setError("请打开 .xlsx 统计表，其他格式需要连接本机批次服务。");return;}
    const files = readWebDrop(event.dataTransfer);
    void files.then((list) => importFiles(list)).catch((cause: unknown) => setError(message(cause)));
  }

  const dataPicker=<HplcSourcePicker source={source} batches={batches} disabled={importing}
    onBatch={id=>{source.select("");setSelected(id);setError("");}}/>;
  return <section className="hplc-workspace" aria-label="网页 HPLC Analyzer" style={{ position: "relative" }}
    onDrop={drop}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = !source.opening && !importing ? "copy" : "none";
      if (!source.opening && !importing) setDragOver(true);
    }}
    onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
    }}>
    <div className="hplc-navigation glass-surface">
      <nav className="hplc-tabs" aria-label="HPLC 网页视图">
        <button type="button" aria-current={view==="table"?"page":undefined} onClick={()=>setView("table")}>统计表格</button>
        <button type="button" aria-current={view==="statistics"?"page":undefined} onClick={()=>setView("statistics")}>批量统计</button>
      </nav>
      {local && <div className="hplc-actions">
        <button className="button" type="button" disabled={importing} onClick={() => void synchronize()}>刷新批次</button>
        <button className="button primary-button" type="button" disabled={importing} onClick={() => picker.current?.click()}>导入 HPLC 文件</button>
        <input ref={picker} type="file" multiple hidden aria-label="选择批次文件"
          accept={HPLC_FILES.map((format) => "." + format).join(",")} onChange={(event) => {
            const files = [...event.currentTarget.files ?? []];
            event.currentTarget.value = "";
            void importFiles(files);
          }} />
      </div>}
    </div>
    <div className="hplc-content">
      {error && <p className="hplc-inline-warning" role="alert">{error}</p>}
      {source.error && <p className="hplc-inline-warning" role="alert">{source.error}</p>}
      {importing && <p className="hplc-caption" role="status">正在读取 HPLC 文件…</p>}
      {source.sheet && source.book ?
        <Suspense fallback={<p className="hplc-empty">正在读取统计表…</p>}>
          <ReferenceWorkbook key={source.key} sheet={source.sheet} original={source.book} view={view} picker={dataPicker}/>
        </Suspense> : displayed ?
        <HplcStatistics key={displayed.id} batch={displayed} batches={batches} api={browserStatistics} view={view}
          picker={dataPicker} busy={importing}/> :
        <div className="hplc-card">{dataPicker}<p className="hplc-empty" role="status">
          {loading || source.loading || (selected&&!error) ? "正在读取统计数据…" : "打开统计表或拖入 .xlsx 文件即可查看数据和图表。"}
        </p></div>}
    </div>
    {dragOver && <div className="hplc-drop-overlay">松开以导入 HPLC 文件 / 压缩包 / 文件夹</div>}
  </section>;
}
