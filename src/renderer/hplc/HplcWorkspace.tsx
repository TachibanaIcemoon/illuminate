import { lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { ConversationCurve } from "./ConversationCurve";
import type { HplcAPI, HplcProgress } from "../../shared/hplc/ipc";
import type { HplcBatch, HplcBatchSummary } from "../../shared/hplc/types";
import type { IlluminateAPI } from "../../shared/ipc";
import { configurationFor, type Preferences } from "../../shared/models";
import { Icon } from "../components/Icon";
import { useSelectionMotion } from "../app/useSelectionMotion";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { readDroppedHplcFiles } from "./dropFiles";
import { HplcCalibration } from "./HplcCalibration";
import { HplcImport } from "./HplcImport";
import { HplcPdfAnalysis } from "./HplcPdfAnalysis";
import { HplcQuantitation } from "./HplcQuantitation";
import { HplcReview } from "./HplcReview";
import { HplcStatistics } from "./HplcStatistics";
import { HplcTrends } from "./HplcTrends";
import { HplcWebWorkspace } from "./HplcWebWorkspace";
import "./hplc.css";

const HplcWorkbookPreview = lazy(async () => ({ default: (await import("./HplcWorkbookPreview")).HplcWorkbookPreview }));
const workbookLoading = <p className="hplc-empty" role="status">正在读取工作簿…</p>;

const tabs = {
  import: "数据导入", parser: "报告解析", calibration: "标准曲线", quantitation: "定量分析",
  table: "统计表格", pdfStats: "单PDF统计", curves: "数据曲线", statistics: "批量统计",
} as const;
type Tab = keyof typeof tabs;

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}

export type BatchOperation = (work: () => Promise<HplcBatch | undefined>) => Promise<HplcBatch | undefined>;

export interface HplcWorkspaceProps {
  api?: HplcAPI;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  preferences?: Preferences;
  onOpenSettings?: () => void;
  requestedBatchID?: string;
  projectID?: string;
  onBatchChange?: (batch: HplcBatch, batches: HplcBatchSummary[]) => void;
  onSyncBatch?: (batch: HplcBatch) => void;
  syncing?: boolean;
}

export function HplcWorkspace({
  api,
  ai,
  preferences,
  onOpenSettings,
  requestedBatchID,
  projectID,
  onBatchChange,
  onSyncBatch,
  syncing,
}: HplcWorkspaceProps) {
  const [batch, setBatch] = useState<HplcBatch>();
  const [batches, setBatches] = useState<HplcBatchSummary[]>([]);
  const [tab, setTab] = useState<Tab>("import");
  const selectionRef = useSelectionMotion("x");
  const [inspectedFileID, setInspectedFileID] = useState<string>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!api);
  const [progress, setProgress] = useState<HplcProgress>();
  const [dragOver, setDragOver] = useState(false);
  const [workbookSelected, setWorkbookSelected] = useState(false);
  const showWorkbook = tab === "table" && (workbookSelected || !batch);
  const content = useRef<HTMLDivElement>(null);
  const initialRequestedRef = useRef(requestedBatchID);
  const handledRequestedRef = useRef<string | undefined>(undefined);
  const requestedCurve=useContext(ConversationCurve);
  const curve=requestedCurve?.batchID===batch?.id ? requestedCurve : undefined;
  useEffect(()=>{
    if (!curve) return;
    setWorkbookSelected(false);
    setTab("curves");
  },[curve?.messageID]);
  const modelLabel = preferences ? configurationFor(preferences, preferences.provider).model : undefined;

  useWorkspaceResearchSource("hplc", api ? batch?.id : undefined, api ? batch?.name : undefined, "hplc");

  useEffect(() => {
    if (batch) onBatchChange?.(batch, batches);
  }, [batch, batches, onBatchChange]);

  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [tab, batch?.id, showWorkbook]);

  useEffect(() => {
    if (!api) return;
    let active = true;
    const unsubscribe = api.onProgress((change) => setProgress(change.file ? change : undefined));
    void api.list().then(async (items) => {
      if (active) setBatches(items);
      const preferred = initialRequestedRef.current;
      const targetID = preferred ?? items[0]?.id;
      const loaded = targetID ? await api.get(targetID) : undefined;
      if (active && loaded) {
        setBatch(loaded);
        if (preferred) {
          handledRequestedRef.current = preferred;
          setWorkbookSelected(false);
          if (loaded.reports.length) setTab("table");
        }
      }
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
        setInspectedFileID(undefined);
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

  useEffect(() => {
    if (!requestedBatchID) {
      handledRequestedRef.current = undefined;
      return;
    }
    if (!api || loading || busy) return;
    if (handledRequestedRef.current === requestedBatchID) return;
    handledRequestedRef.current = requestedBatchID;
    setWorkbookSelected(false);
    if (requestedBatchID === batch?.id) return;
    setInspectedFileID(undefined);
    void operate(async () => {
      const next = await api.get(requestedBatchID);
      if (next) {
        setBatches(await api.list());
        if (next.reports.length) setTab((current) => (current === "import" ? "table" : current));
      }
      return next;
    });
  }, [api, loading, busy, requestedBatchID, batch?.id]);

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
    const files = readDroppedHplcFiles(event.dataTransfer);
    void operate(async () => api.drop(await files), true);
  }

  if (!api) return <HplcWebWorkspace />;
  return <section className="hplc-workspace" onDrop={drop}
    onDragOver={(event) => {
      if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); if (!busy && !loading) setDragOver(true); }
    }} onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
    }}>
    <div className="hplc-navigation glass-surface" data-empty={!batch}>
      <nav aria-label="HPLC 分析步骤" className="hplc-tabs">
        {(Object.keys(tabs) as Tab[]).filter((id) => batch || id === "import" || id === "table").map((id) => <button type="button" key={id} data-view={id}
          ref={tab === id ? selectionRef : undefined}
          aria-current={tab === id ? "page" : undefined} disabled={loading} onClick={() => {
            setTab(id);
            if (!notice?.error) setNotice(undefined);
          }}>
          {tabs[id]}
        </button>)}
      </nav>
      <div className="hplc-actions hplc-nav-tools">
        {!showWorkbook && batches.length > 0 && <label className="hplc-batch-picker"><Icon name="folder" size={15} />
          <select aria-label="HPLC 当前批次" disabled={busy || loading || !batches.length} value={batch?.id ?? ""}
            onChange={(event) => {
              const id = event.target.value;
              if (id) {
                setInspectedFileID(undefined);
                void operate(() => api.get(id));
              }
            }}>
            {!batch && <option value="">选择批次</option>}
            {batches.map((item) => <option key={item.id} value={item.id}>{item.name} · {new Date(item.createdAt).toLocaleString("zh-CN")}</option>)}
          </select>
        </label>}
        {batch && onSyncBatch && !showWorkbook && (
          <button type="button" className="button hplc-small" disabled={busy || loading || syncing}
            title={"同步至优化工作台 · " + batch.name} onClick={() => onSyncBatch(batch)}>
            {syncing ? "正在同步…" : "同步当前批次至优化"}
          </button>
        )}
        {batch && <button type="button" className="button hplc-small hplc-ask-chat" disabled={busy || loading}
          onClick={() => {
            window.dispatchEvent(new CustomEvent("illuminate:research-context", {
              detail: {
                projectID,
                context: {
                  kind: "hplc",
                  sourceID: batch.id,
                  namespace: "hplc",
                  title: batch.name,
                  summary: `${batch.reports.length} 份报告 · ${batch.config.analytes.length} 个目标物`,
                },
              },
            }));
          }}>
          <Icon name="chat" size={14} /><span>在对话中提问</span>
        </button>}
      </div>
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
          onPdfStats={() => setTab("pdfStats")} onCurves={() => setTab("curves")}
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
        {showWorkbook && <Suspense fallback={workbookLoading}>
          <HplcWorkbookPreview readReference={api.referenceWorkbook} ai={ai} modelLabel={modelLabel} onOpenSettings={onOpenSettings} />
        </Suspense>}
        {batch && tab === "pdfStats" && <HplcPdfAnalysis key={batch.id} batch={batch} initialFileID={inspectedFileID}
          onOriginal={(file) => void saveFile(() => api.original(batch.id, file))}
          onOpenQuantitation={() => setTab("quantitation")} />}
        {batch && tab === "curves" && <HplcTrends key={batch.id} batch={batch} api={api}
          initialCurveSpec={curve?.spec} ai={ai} modelLabel={modelLabel} onOpenSettings={onOpenSettings} />}
        {batch && !showWorkbook && (tab === "table" || tab === "statistics") && <HplcStatistics key={batch.id} batch={batch}
          batches={batches} api={api} view={tab === "table" ? "table" : "charts"} saveFile={saveFile}
          busy={busy} onQuantitation={() => setTab("quantitation")}
          onInspectReport={(fileID) => { setInspectedFileID(fileID); setTab("pdfStats"); }}
          onTemplate={(config) => void operate(() => api.save(batch.id, batch.revision, config))} />}
      </>}
    </div>
    {dragOver && tab !== "import" && <div className="hplc-drop-overlay">松开以创建导入批次</div>}
  </section>;
}
