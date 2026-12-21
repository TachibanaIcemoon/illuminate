import { useEffect, useRef, useState } from "react";
import type { MathResult } from "../../shared/calculator/protocol";
import { BATCH_CHANGED } from "../research/projectBatches";
import { DOCUMENTS_CHANGED_EVENT, readProjectDocument, type WorkspaceAsset } from "../workbench/persistence";
import type { Calculation, OriginAction } from "./document";
import type { Sheet } from "./evaluate";
import { runNative } from "./native";
import { listCalculations } from "./session";
import { savedTemplates, templateNamespace } from "./templates";

export const reason = (e: unknown) => (e instanceof Error ? e.message : "操作未完成，请重试。");

export function useMathTask(doc: Calculation, request: Sheet["request"]) {
  const [last, setLast] = useState<{ signature: string; result?: MathResult; error?: string }>();
  const [retry, setRetry] = useState(0);
  const handler = useRef<AbortController | null>(null);
  const signature = request ? JSON.stringify([doc.id, doc.projectID, retry, request]) : "";
  useEffect(() => {
    if (!request) return;
    const abort = new AbortController();
    handler.current = abort;
    const start = setTimeout(() => {
      runNative(doc, request, abort.signal)
        .then((result) => {
          if (!abort.signal.aborted) setLast({ signature, result });
        })
        .catch((e) => {
          if (!abort.signal.aborted) setLast({ signature, error: reason(e) });
        });
    }, 210);
    return () => {
      clearTimeout(start);
      abort.abort();
      handler.current = null;
    };
    // A viewport, label or title change does not invalidate the underlying calculation.
  }, [signature]);
  const valid = last?.signature === signature ? last : undefined;
  return {
    result: valid?.result,
    error: valid?.error,
    busy: !!request && !valid,
    retry: () => setRetry((r) => r + 1),
    cancel: () => {
      handler.current?.abort();
      setLast({ signature, error: "已停止本次计算。" });
    },
  };
}

export function useTitles(doc: Calculation, templates = false) {
  const [titles, setTitles] = useState<WorkspaceAsset[]>([]);
  useEffect(() => {
    let live = true,
      sequence = 0;
    const refresh = () => {
      const seq = ++sequence;
      (templates ? savedTemplates : listCalculations)(doc.projectID)
        .then((items) => {
          if (live && seq === sequence) setTitles(items);
        })
        .catch(() => {});
    };
    const change = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.projectID === doc.projectID && d.namespace === (templates ? templateNamespace : "calculator"))
        refresh();
    };
    refresh();
    window.addEventListener(DOCUMENTS_CHANGED_EVENT, change);
    return () => {
      live = false;
      window.removeEventListener(DOCUMENTS_CHANGED_EVENT, change);
    };
  }, [doc.projectID, templates]);
  return titles;
}
export function useProvenance(doc: Calculation, origin: OriginAction | undefined) {
  const [warning, setWarning] = useState("");
  const action = useRef(origin);
  action.current = origin;
  const source = doc.observations?.source,
    links = doc.observations?.links;
  useEffect(() => {
    let pending: AbortController | undefined;
    setWarning("");
    if (!source && !links?.length) return;
    // One version check per source, never one IPC request per sample.
    const unique = new Map(links?.map((link) => [link.type === "hplc" ? link.batchID : link.paperID, link]));
    const check = async () => {
      pending?.abort();
      const job = (pending = new AbortController());
      try {
        let message = "";
        if (source) {
          const record = await readProjectDocument<{ updatedAt: string }>(
            "analysis",
            doc.projectID,
            source.id,
          );
          message = !record
            ? "原始数据已移除，当前使用保存时的副本。"
            : record.updatedAt !== source.updatedAt
              ? "原始数据记录已有更新，当前保留先前的选区。"
              : "";
        } else
          for (const link of unique.values()) {
            job.signal.throwIfAborted();
            await action.current?.(link, job.signal, "check");
          }
        if (!job.signal.aborted) setWarning(message);
      } catch (e) {
        if (!job.signal.aborted)
          setWarning(!source && e instanceof Error ? e.message : "未能核对来源版本，正在使用保存的副本。");
      }
    };
    const change = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (
        d?.projectID === doc.projectID &&
        (e.type === BATCH_CHANGED
          ? unique.has(d.id)
          : source && d.namespace === "analysis" && (d.id === source.id || d.batch))
      )
        void check();
    };
    void check();
    window.addEventListener(DOCUMENTS_CHANGED_EVENT, change);
    window.addEventListener(BATCH_CHANGED, change);
    window.addEventListener("focus", check);
    return () => {
      pending?.abort();
      window.removeEventListener(DOCUMENTS_CHANGED_EVENT, change);
      window.removeEventListener(BATCH_CHANGED, change);
      window.removeEventListener("focus", check);
    };
  }, [doc.projectID, source, links]);
  return warning;
}
