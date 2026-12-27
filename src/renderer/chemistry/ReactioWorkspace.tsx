import {
  ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
  consumeLiteratureDrawHandoff,
  type LiteratureDrawHandoffPayload,
} from "../../shared/literature/pdfTableOcsr";
import { shortcutMatches } from "../app/shortcuts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { downloadBlob } from "../utils/download";
import { DOCUMENTS_CHANGED_EVENT, listProjectAssets, type WorkspaceAsset } from "../workbench/persistence";
import { ReactioClient } from "./reactioClient";
import {
  captureReactio, cleanTitle, createReactioDrawing, openReactioDrawing, reactioExport, restoreReactio, validateReactioDrawing,
  LEGACY_DRAWING_NAMESPACE, REACTIO_NAMESPACE, type ChemDrawFormat,
} from "./reactioDrawings";
import { useDocuments } from "./useDocuments";
import "./reactioWorkspace.css";

export function ReactioWorkspace({ projectID = "default-workspace", className = "", request }: {
  projectID?: string; className?: string; request?: { id: string; namespace: string; projectID: string; token: number };
}) {
  const documents = useDocuments(REACTIO_NAMESPACE, projectID, validateReactioDrawing);
  const drawing = documents.current;
  const store = useRef(documents);
  store.current = documents;
  const frame = useRef<HTMLIFrameElement>(null);
  const client = useRef<ReactioClient | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const dropped = useRef<(files: File[]) => void>(() => {});
  const currentProject = useRef(projectID);
  currentProject.current = projectID;
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState("");
  const [title, setTitle] = useState("");
  const [olderDrawings, setOlderDrawings] = useState<WorkspaceAsset[]>([]);
  const [literatureHandoff, setLiteratureHandoff] = useState<LiteratureDrawHandoffPayload | null>(null);
  const lastHandoffKey = useRef("");
  const selection = useRef(0);
  const requestedID = request?.projectID === projectID &&
    (request.namespace === REACTIO_NAMESPACE || request.namespace === LEGACY_DRAWING_NAMESPACE) ? request.id : undefined;
  const nativeIDs = new Set(documents.documents.map((item) => item.id));
  const options = [...documents.documents, ...olderDrawings.filter((item) => !nativeIDs.has(item.id))];
  useWorkspaceResearchSource("drawing", drawing?.id, drawing?.title, REACTIO_NAMESPACE);

  const choose = useCallback(async (id: string) => {
    if (!id) return;
    const token = ++selection.current;
    store.current.setError("");
    if (store.current.documents.some((item) => item.id === id)) {
      store.current.select(id);
      setBusy(false);
      setStatus("");
      return;
    }
    setBusy(true);
    setStatus("正在打开图稿…");
    try {
      const record = await openReactioDrawing(projectID, id);
      if (token === selection.current) {
        store.current.select(record.id);
        setStatus("");
      }
    } catch (error) {
      if (token === selection.current) { setStatus(""); store.current.setError(message(error)); }
    } finally {
      if (token === selection.current) setBusy(false);
    }
  }, [projectID]);

  useEffect(() => {
    let active = true;
    const load = () => {
      void listProjectAssets(projectID).then((items) => {
        if (active) setOlderDrawings(items.filter((item) => item.namespace === LEGACY_DRAWING_NAMESPACE));
      }).catch((error: unknown) => { if (active) store.current.setError(message(error)); });
    };
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ projectID?: string; namespace?: string }>).detail;
      if (detail?.projectID === projectID && [REACTIO_NAMESPACE, LEGACY_DRAWING_NAMESPACE].includes(detail.namespace ?? "")) load();
    };
    load();
    window.addEventListener(DOCUMENTS_CHANGED_EVENT, changed);
    return () => {
      active = false;
      window.removeEventListener(DOCUMENTS_CHANGED_EVENT, changed);
    };
  }, [projectID]);
  const applyLiteratureHandoff = useCallback(async (payload: LiteratureDrawHandoffPayload) => {
    const targetSmiles = (payload.reactionSmiles?.trim() || payload.smiles?.trim() || "");
    if (!targetSmiles) return;
    const dedupKey = `${payload.createdAt ?? 0}:${payload.label ?? ""}:${targetSmiles}`;
    if (lastHandoffKey.current === dedupKey) return;
    lastHandoffKey.current = dedupKey;
    const cleanLabel = cleanTitle(payload.label || "");
    const token = ++selection.current;
    setBusy(true);
    setStatus("正在从论文载入化学结构…");
    store.current.setError("");
    try {
      const created = await createReactioDrawing(projectID, cleanLabel, { smiles: targetSmiles });
      if (currentProject.current === projectID && token === selection.current) {
        store.current.select(created.id);
        setLiteratureHandoff({
          ...payload,
          label: cleanLabel,
          smiles: targetSmiles,
        });
        setStatus("已从论文载入化学结构");
      }
    } catch (error) {
      if (currentProject.current === projectID && token === selection.current) {
        setStatus("");
        store.current.setError(message(error));
      }
    } finally {
      if (currentProject.current === projectID && token === selection.current) {
        setBusy(false);
      }
    }
  }, [projectID]);

  useEffect(() => {
    setLiteratureHandoff(null);
  }, [projectID]);

  useEffect(() => {
    if (!documents.ready) return;
    const pending = consumeLiteratureDrawHandoff();
    if (pending) void applyLiteratureHandoff(pending);
    const onHandoff = (event: Event) => {
      const next = consumeLiteratureDrawHandoff()
        ?? (event instanceof CustomEvent ? (event.detail as LiteratureDrawHandoffPayload | undefined) : undefined);
      if (next) void applyLiteratureHandoff(next);
    };
    window.addEventListener(ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT, onHandoff);
    return () => {
      window.removeEventListener(ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT, onHandoff);
    };
  }, [documents.ready, applyLiteratureHandoff]);

  useEffect(() => {
    if (documents.ready && requestedID) void choose(requestedID);
  }, [requestedID, request?.token, documents.ready, choose]);
  useEffect(() => {
    setTitle(drawing?.title ?? "");
  }, [drawing?.id, drawing?.title]);

  useEffect(() => {
    const element = frame.current;
    const initial = store.current.currentRef();
    if (!element || !initial) return;
    let live = true;
    let restored = false;
    const editor = new ReactioClient(element, (snapshot) => {
      if (!live || !restored) return;
      const selected = store.current.currentRef();
      if (!selected || selected.id !== initial.id || selected.snapshot === snapshot) return;
      try {
        store.current.commit({ ...selected, snapshot, sourceSmiles: undefined, preview: undefined }, false);
        setStatus("正在保存…");
        void store.current.flush().then(() => {
          if (live && store.current.currentRef()?.snapshot === snapshot) setStatus("图稿已保存");
        }).catch(() => undefined);
      } catch (error) {
        store.current.setError(message(error));
      }
    }, (files) => dropped.current(files));
    client.current = editor;
    setLoading(true);
    setStatus("");
    void restoreReactio(editor, initial.snapshot).then(() => {
      if (!live) return;
      restored = true;
      setLoading(false);
      if (document.activeElement === document.body) element.focus({ preventScroll: true });
    }).catch((error: unknown) => {
      if (live) {
        setLoading(false);
        store.current.setError(message(error));
        client.current = null;
        editor.close();
      }
    });
    return () => {
      live = false;
      if (client.current === editor) client.current = null;
      editor.close();
    };
  }, [drawing?.id, projectID, retry]);

  const create = async (file?: File) => {
    setBusy(true);
    setStatus(file ? "正在读取 ChemDraw 图稿…" : "正在新建图稿…");
    store.current.setError("");
    try {
      const name = file ? file.name.replace(/\.(cdx|cdxml)$/i, "") : "未命名图稿";
      const record = await createReactioDrawing(projectID, name, file ? { file } : undefined);
      if (currentProject.current === projectID) {
        store.current.select(record.id);
        setStatus(file ? "已导入图稿" : "已新建图稿");
      }
    } catch (error) {
      if (currentProject.current === projectID) { setStatus(""); store.current.setError(message(error)); }
    }
    finally { if (currentProject.current === projectID) setBusy(false); }
  };

  const updatePreview3D = async (dismiss = false) => {
    const editor = client.current;
    if (!editor || loading || busy) return;
    if (!dismiss) frame.current?.focus({ preventScroll: true });
    try { await editor.request("illuminate-preview-3d", { dismiss }); }
    catch (error) { if (client.current === editor) store.current.setError(message(error)); }
  };

  const exportFile = async (format: ChemDrawFormat) => {
    const editor = client.current;
    const sheet = store.current.currentRef();
    if (!editor || !sheet) return;
    setBusy(true);
    store.current.setError("");
    try {
      const snapshot = await captureReactio(editor);
      if (snapshot !== sheet.snapshot && store.current.currentRef()?.id === sheet.id)
        store.current.commit((previous) => ({ ...previous, snapshot, sourceSmiles: undefined, preview: undefined }), false);
      const blob = await reactioExport(editor, format);
      downloadBlob(sheet.title + "." + format, blob);
      setStatus("已导出 " + format.toUpperCase());
    } catch (error) { store.current.setError(message(error)); }
    finally { setBusy(false); }
  };

  const openFiles = (files: FileList | File[] | null) => {
    if (files?.length === 1) void create(files[0]);
    else if (files?.length) store.current.setError("请选择一份 CDX 或 CDXML 图稿。");
  };
  dropped.current = (files) => { if (!busy) openFiles(files); };
  const rename = () => {
    const value = cleanTitle(title);
    if (!drawing || value === drawing.title) return;
    try { store.current.commit((previous) => ({ ...previous, title: value }), false); }
    catch (error) { store.current.setError(message(error)); }
  };

  return <section className={"reactio-workspace " + className} aria-label="Reactio Draw 结构绘制"
    onKeyDown={(event) => {
      if (event.target !== frame.current || event.nativeEvent.isComposing) return;
      if (event.key === "Escape") {
        if (!event.repeat) void updatePreview3D(true);
        return;
      }
      if (!shortcutMatches("preview3D",event.nativeEvent)) return;
      event.preventDefault();
      if (!event.repeat) void updatePreview3D();
    }}
    onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onDrop={(event) => { event.preventDefault(); if (!busy) openFiles(event.dataTransfer.files); }}>
    <div className="reactio-toolbar" role="toolbar" aria-label="Reactio Draw 图稿">
      <button type="button" className="button primary-button" disabled={!documents.ready || busy} onClick={() => void create()}>新建图稿</button>
      <button type="button" className="button" disabled={!documents.ready || busy} onClick={() => picker.current?.click()}>导入 CDX/CDXML</button>
      <input type="file" accept=".cdx,.cdxml" hidden aria-label="打开 ChemDraw 图稿" ref={picker} onChange={(event) => {
        openFiles(event.currentTarget.files);
        event.currentTarget.value = "";
      }} />
      {options.length > 0 && <select value={documents.selectedID} aria-label="选择 Reactio 图稿" disabled={busy}
        onChange={(event) => void choose(event.target.value)}>
        {!documents.selectedID && <option value="" disabled>选择项目图稿</option>}
        {options.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>}
      {drawing && <input type="text" aria-label="图稿名称" value={title} maxLength={120} disabled={busy}
        onChange={(event) => setTitle(event.target.value)} onBlur={rename}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />}
      {drawing && <button type="button" className="button" disabled={!client.current || loading || busy}
        title="3D 预览" onClick={() => void updatePreview3D()}>
        <Icon name="cube" size={15} /> 3D 预览
      </button>}
      {drawing && <div className="reactio-export-buttons">
        {(["cdx", "cdxml"] as const).map((format) => <button key={format} type="button" className="button"
          disabled={!drawing || !client.current || loading || busy} onClick={() => void exportFile(format)}>
          导出 {format.toUpperCase()}
        </button>)}
      </div>}
    </div>
    {literatureHandoff && <div
      data-testid="draw-literature-handoff-banner"
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        padding: "6px 10px",
        borderRadius: "8px",
        border: "1px solid var(--line-strong)",
        background: "var(--system-blue-soft)",
        color: "var(--ink)",
        fontSize: "12.5px",
        lineHeight: 1.4,
      }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", minWidth: 0 }}>
        <strong style={{ color: "var(--system-blue-strong)", fontWeight: 600 }}>
          {`已从论文载入化学结构：${literatureHandoff.label}`}
        </strong>
        <code style={{
          padding: "1px 6px",
          borderRadius: "5px",
          border: "1px solid var(--line)",
          background: "var(--surface)",
          color: "var(--ink)",
          fontFamily: "Consolas, 'Cascadia Mono', monospace",
          fontSize: "12px",
          overflowWrap: "anywhere",
        }}>
          {`SMILES: ${literatureHandoff.smiles}`}
        </code>
        {(literatureHandoff.sourceRef || literatureHandoff.paperTitle) && <span style={{
          color: "var(--graphite)",
          fontSize: "12px",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          maxWidth: "360px",
        }}>
          {literatureHandoff.sourceRef || literatureHandoff.paperTitle}
        </span>}
      </div>
      <button
        type="button"
        data-testid="draw-literature-handoff-dismiss"
        aria-label="关闭文献结构来源提示"
        onClick={() => setLiteratureHandoff(null)}
        style={{
          flex: "0 0 auto",
          border: 0,
          borderRadius: "5px",
          padding: "2px 6px",
          background: "transparent",
          color: "var(--graphite)",
          fontSize: "15px",
          lineHeight: 1,
          cursor: "pointer",
        }}>×</button>
    </div>}
    {documents.error && <div className="structure-alert" role="alert">
      <Icon name="warning" size={16} /><span>{documents.error}</span>
      {drawing && !client.current && <button type="button" onClick={() => { documents.setError(""); setRetry((n) => n + 1); }}>重试加载</button>}
      <button type="button" aria-label="关闭错误提示" onClick={() => documents.setError("")}>×</button>
    </div>}
    {drawing ? <div className="reactio-sheet">
      <iframe key={drawing.id} ref={frame} title="Reactio Draw 图稿编辑器" sandbox="allow-scripts" />
      {loading && <div className="reactio-loading" role="status">正在打开图稿…</div>}
    </div> : <div className="reactio-empty">
      <Icon name="drawing" size={36} />
      <p>{documents.ready ? options.length ? "选择项目图稿、新建图稿或导入 CDX/CDXML。" : "新建图稿，或拖入 CDX/CDXML 文件。" : "正在读取项目图稿…"}</p>
    </div>}
    {status && <div className="reactio-status" role="status">{status}</div>}
  </section>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
