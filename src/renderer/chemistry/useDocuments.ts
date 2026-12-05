import { useCallback, useEffect, useRef, useState } from "react";
import {
  listDocuments,
  saveDocument,
  deleteDocument,
  saveDocumentBatch,
  documentSnapshot,
  registerDocumentWriter,
  type DocumentWriter,
} from "../workbench/persistence";

interface RecordBase {
  id: string;
  title: string;
  updatedAt: string;
}
/** Captures the project before writes; old loads and calculations cannot replace a new project. */
export function useDocuments<T extends RecordBase>(
  namespace: string,
  projectID = "default-workspace",
  validate: (doc: T) => T,
) {
  const [documents, setDocuments] = useState<T[]>([]),
    [selectedID, setSelectedID] = useState("");
  const [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [revision, setRevision] = useState(0);
  const data = useRef<T[]>([]),
    selected = useRef(""),
    epoch = useRef(0),
    queue = useRef(Promise.resolve());
  const histories = useRef(new Map<string, { undo: T[]; redo: T[] }>());
  const deleted = useRef(new Set<string>());
  const batching = useRef(false);
  const localChanges = useRef(0);
  const writer = useRef<DocumentWriter>({
    flush: () => queue.current,
    lock: () => {
      if (batching.current) throw Error("此项目正在保存整组操作，请稍后再试。");
      batching.current = true;
      return () => { batching.current = false; };
    },
  });
  useEffect(() => registerDocumentWriter(namespace, projectID, writer.current), [namespace, projectID]);
  const recordKey = useCallback(
    (id: string) => JSON.stringify([namespace, projectID, id]),
    [namespace, projectID],
  );
  useEffect(() => {
    const token = ++epoch.current;
    data.current = [];
    selected.current = "";
    histories.current.clear();
    setDocuments([]);
    setSelectedID("");
    setReady(false);
    setError("");
    void listDocuments<T>(namespace, projectID)
      .then((items) => {
        const docs = items
          .filter((d) => !deleted.current.has(recordKey(d.id)))
          .map(validate);
        if (token !== epoch.current) return;
        data.current = docs;
        selected.current = docs.some((d) => d.id === selected.current)
          ? selected.current
          : (docs[0]?.id ?? "");
        setDocuments(docs);
        setSelectedID(selected.current);
        setReady(true);
      })
      .catch((e) => {
        if (token === epoch.current) {
          setError(`读取失败，原资料保留：${String(e)}`);
          setReady(false);
        }
      });
    return () => {
      epoch.current++;
    };
  }, [namespace, projectID, validate, recordKey]);
  const persist = useCallback(
    (doc: T) => {
      const token = epoch.current;
      const key = recordKey(doc.id);
      if (deleted.current.has(key)) return;
      queue.current = queue.current
        .catch(() => undefined)
        .then(() =>
          deleted.current.has(key)
            ? undefined
            : saveDocument(namespace, projectID, doc),
        );
      void queue.current.catch((e) => {
        if (token === epoch.current)
          setError(`保存失败，请重试保存或导出：${String(e)}`);
      });
    },
    [namespace, projectID, recordKey],
  );
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail ?? {};
      if (
        detail.namespace !== namespace ||
        detail.projectID !== projectID ||
        (data.current.some((d) => d.id === detail.id) && !detail.batch) || batching.current
      )
        return;
      const token = epoch.current;
      const version = localChanges.current;
      void queue.current.catch(() => undefined).then(() => listDocuments<T>(namespace, projectID))
        .then((items) => {
          if (token !== epoch.current || version !== localChanges.current) return;
          if (detail.batch) {
            // A bound research conversation can update this document while its workspace is open.
            data.current = items.filter((d) => !deleted.current.has(recordKey(d.id))).map(validate);
            setDocuments(data.current);
            setRevision((r) => r + 1);
            return;
          }
          const missing = items
            .filter(
              (d) =>
                !deleted.current.has(recordKey(d.id)) &&
                !data.current.some((old) => old.id === d.id),
            )
            .map(validate);
          if (missing.length) {
            data.current = [...data.current, ...missing];
            setDocuments(data.current);
          }
        })
        .catch((e) => {
          if (token === epoch.current) setError(String(e));
        });
    };
    window.addEventListener("illuminate:workspace-documents-changed", receive);
    return () =>
      window.removeEventListener(
        "illuminate:workspace-documents-changed",
        receive,
      );
  }, [namespace, projectID, validate, recordKey]);
  const install = useCallback(
    (doc: T) => {
      localChanges.current++;
      if (deleted.current.has(recordKey(doc.id)))
        throw Error("此结构正在删除或已删除，旧修改不会重新创建它。");
      data.current = data.current.some((d) => d.id === doc.id)
        ? data.current.map((d) => (d.id === doc.id ? doc : d))
        : [...data.current, doc];
      setDocuments(data.current);
      persist(doc);
    },
    [persist, recordKey],
  );
  const select = useCallback((id: string) => {
    selected.current = id;
    setSelectedID(id);
    setRevision((r) => r + 1);
  }, []);
  const add = useCallback(
    (raw: T) => {
      if (!ready) throw Error("资料尚未读取完成。");
      if (batching.current) throw Error("正在保存整组操作，请稍后再编辑。");
      const doc = validate(raw);
      install(doc);
      select(doc.id);
      return doc;
    },
    [ready, validate, install, select],
  );
  const commit = useCallback(
    (edit: T | ((doc: T) => T), history = true) => {
      if (!ready) throw Error("资料尚未读取完成。");
      if (batching.current) throw Error("正在保存整组操作，请稍后再编辑。");
      const old = data.current.find((d) => d.id === selected.current);
      if (!old) return;
      const next = validate(
        typeof edit === "function" ? edit(structuredClone(old)) : edit,
      );
      if (next.id !== old.id) throw Error("结构ID已改变。");
      if (history) {
        const stack = histories.current.get(old.id) ?? { undo: [], redo: [] };
        stack.undo.push(old);
        stack.undo = stack.undo.slice(-80);
        stack.redo = [];
        histories.current.set(old.id, stack);
      }
      next.updatedAt = new Date().toISOString();
      install(next);
      setRevision((r) => r + 1);
    },
    [ready, validate, install],
  );
  const travel = useCallback(
    (kind: "undo" | "redo") => {
      if (batching.current) throw Error("正在保存整组操作，请稍后再撤销。");
      const old = data.current.find((d) => d.id === selected.current),
        stack = histories.current.get(selected.current);
      if (!old || !stack || deleted.current.has(recordKey(old.id))) return;
      const next = stack[kind].pop();
      if (!next) return;
      stack[kind === "undo" ? "redo" : "undo"].push(old);
      install({ ...next, updatedAt: new Date().toISOString() });
      setRevision((r) => r + 1);
    },
    [install, recordKey],
  );
  const commitBatch = useCallback(async (
    expected: readonly T[], changes: readonly T[], nextSelectedID?: string, signal?: AbortSignal,
  ) => {
    if (!ready || batching.current) throw Error("资料尚未就绪或正在提交自动操作。");
    const token = epoch.current;
    const validated = changes.map((record) => validate(structuredClone(record)));
    const assertCurrent = () => {
      signal?.throwIfAborted();
      if (token !== epoch.current) throw new DOMException("项目已切换", "AbortError");
      for (const snapshot of expected)
        if (documentSnapshot(data.current.find((d) => d.id === snapshot.id)) !== documentSnapshot(snapshot))
          throw Error("结构在操作期间已改变，本次整组修改未保存。");
      if (validated.some((record) => deleted.current.has(recordKey(record.id))))
        throw Error("目标结构已删除，本次整组修改未保存。");
    };
    assertCurrent();
    batching.current = true;
    const work = queue.current.catch(() => undefined).then(async () => {
      assertCurrent();
      await saveDocumentBatch(namespace, projectID, expected, validated, signal, writer.current);
      if (token !== epoch.current) return;
      for (const doc of validated) {
        const old = data.current.find((d) => d.id === doc.id);
        if (old) {
          const stack = histories.current.get(doc.id) ?? { undo: [], redo: [] };
          stack.undo = [...stack.undo, old].slice(-80);
          stack.redo = [];
          histories.current.set(doc.id, stack);
        }
        data.current = [...data.current.filter((d) => d.id !== doc.id), doc];
      }
      setDocuments(data.current);
      localChanges.current++;
      if (nextSelectedID) select(nextSelectedID);
      setRevision((r) => r + 1);
    });
    queue.current = work;
    try { await work; }
    finally { batching.current = false; }
  }, [ready, namespace, projectID, validate, recordKey, select]);
  const remove = useCallback(async () => {
    if (batching.current) throw Error("正在保存整组操作，请稍后再删除。");
    const id = selected.current,
      token = epoch.current;
    if (!id) return;
    const key = recordKey(id);
    if (deleted.current.has(key)) return;
    deleted.current.add(key);
    const deletion = queue.current
      .catch(() => undefined)
      .then(() => deleteDocument(namespace, projectID, id));
    queue.current = deletion;
    try {
      await deletion;
    } catch (error) {
      deleted.current.delete(key);
      throw error;
    }
    if (token !== epoch.current) return;
    data.current = data.current.filter((d) => d.id !== id);
    localChanges.current++;
    histories.current.delete(id);
    setDocuments(data.current);
    select(data.current[0]?.id ?? "");
  }, [namespace, projectID, select, recordKey]);
  return {
    documents,
    current: documents.find((d) => d.id === selectedID),
    ready,
    error,
    setError,
    selectedID,
    select,
    add,
    commit,
    commitBatch,
    remove,
    undo: () => travel("undo"),
    redo: () => travel("redo"),
    canUndo: !!histories.current.get(selectedID)?.undo.length,
    canRedo: !!histories.current.get(selectedID)?.redo.length,
    revision,
    epoch,
    currentRef: () => data.current.find((d) => d.id === selected.current),
    flush: () => queue.current,
    save: () => {
      if (batching.current) throw Error("正在保存整组操作，请稍后再保存。");
      const doc = data.current.find((d) => d.id === selected.current);
      if (doc) persist(doc);
    },
  };
}
