import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDocument,
  DOCUMENTS_CHANGED_EVENT,
  listDocuments,
  saveDocument,
} from "../workbench/persistence";
import { messageOf, type SourceRecord } from "./types";

/** Every asynchronous completion is scoped to the project that started it. */
export function useWorkspaceRecords<T extends SourceRecord>(
  namespace: "analysis" | "spectroscopy",
  projectID?: string,
) {
  const project = projectID || "default-workspace",
    key = `${namespace}:${project}`;
  const liveKey = useRef(key);
  liveKey.current = key;
  const [state, setState] = useState<{
    key: string;
    records: T[];
    loading: boolean;
    error: string;
  }>({ key, records: [], loading: true, error: "" });
  const [selection, setSelection] = useState<{ key: string; id: string }>({
    key,
    id: "",
  });
  const revision = useRef(0),
    queue = useRef<Promise<unknown>>(Promise.resolve());
  const deletedIDs = useRef(new Set<string>());
  const latestRecords = useRef(new Map<string, T>());
  useEffect(() => {
    const operation = ++revision.current;
    let active = true;
    setState({ key, records: [], loading: true, error: "" });
    setSelection({ key, id: "" });
    void listDocuments<T>(namespace, project)
      .then((records) => {
        if (
          !active ||
          liveKey.current !== key ||
          operation !== revision.current
        )
          return;
        const sorted = records.sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt),
        );
        latestRecords.current = new Map(
          sorted.map((record) => [record.id, record]),
        );
        setState({ key, records: sorted, loading: false, error: "" });
        setSelection((current) => ({
          key,
          id:
            current.key === key &&
            sorted.some((record) => record.id === current.id)
              ? current.id
              : (sorted[0]?.id ?? ""),
        }));
      })
      .catch((error) => {
        if (active && liveKey.current === key)
          setState({
            key,
            records: [],
            loading: false,
            error: messageOf(error),
          });
      });
    return () => {
      active = false;
    };
  }, [key, namespace, project]);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          namespace?: string;
          id?: string;
          projectID?: string;
        }>
      ).detail;
      if (
        detail?.namespace === namespace &&
        (detail.projectID || "default-workspace") === project &&
        detail.id
      )
        setSelection({ key, id: detail.id });
    };
    window.addEventListener("illuminate:open-workspace-document", open);
    return () =>
      window.removeEventListener("illuminate:open-workspace-document", open);
  }, [namespace, project, key]);
  // A chat tool commits through saveDocumentBatch. Re-read only externally committed
  // revisions, so native edits in this window keep their draft and current selection.
  useEffect(()=>{
    let alive=true;
    let latest=0;
    const refresh=(event:Event)=>{
      const change=(event as CustomEvent).detail;
      if(!change?.batch || change.namespace!==namespace || change.projectID!==project) return;
      const serial=++latest;
      void listDocuments<T>(namespace,project).then(records=>{
        if(!alive || serial!==latest || liveKey.current!==key) return;
        const record=records.find(item=>item.id===change.id);
        if(!record || deletedIDs.current.has(record.id)) return;
        latestRecords.current.set(record.id,record);
        setState(current=>current.key===key?{...current,
          records:[record,...current.records.filter(r=>r.id!==record.id)]}:current);
        setSelection(current=>current.id ? current : {key,id:record.id});
      }).catch(()=>{if(alive)setState(current=>({...current,error:"请重新打开数据查看最新结果。"}));});
    };
    window.addEventListener(DOCUMENTS_CHANGED_EVENT,refresh);
    return ()=>{alive=false;window.removeEventListener(DOCUMENTS_CHANGED_EVENT,refresh);};
  },[key,namespace,project]);
  const setError = useCallback(
    (error: string) => {
      if (liveKey.current === key)
        setState((current) =>
          current.key === key ? { ...current, error } : current,
        );
    },
    [key],
  );
  const save = useCallback(
    async (record: T) => {
      const operationKey = key;
      if (deletedIDs.current.has(record.id))
        throw new Error("项目副本已移除；旧处理结果不会重新创建它。");
      latestRecords.current.set(record.id, record);
      const pending = queue.current
        .catch(() => {})
        .then(() => saveDocument(namespace, project, record));
      queue.current = pending;
      try {
        await pending;
        if (liveKey.current !== operationKey) return;
        setState((current) =>
          current.key === key
            ? {
                ...current,
                records: current.records.some((item) => item.id === record.id)
                  ? current.records.map((item) =>
                      item.id === record.id ? record : item,
                    )
                  : [record, ...current.records],
              }
            : current,
        );
      } catch (error) {
        if (liveKey.current === operationKey)
          setError(`保存失败：${messageOf(error)}`);
        throw error;
      }
    },
    [key, namespace, project, setError],
  );
  const patch = useCallback(
    async (id: string, update: (record: T) => T) => {
      const prior = latestRecords.current.get(id);
      if (!prior || deletedIDs.current.has(id))
        throw new Error("项目副本已移除或尚未读取。");
      const next = update(prior);
      if (next.id !== id) throw new Error("更新不能改变资料标识。");
      await save(next);
    },
    [save],
  );
  const remove = useCallback(
    async (id: string) => {
      const prior = latestRecords.current.get(id);
      latestRecords.current.delete(id);
      deletedIDs.current.add(id);
      const pending = queue.current
        .catch(() => {})
        .then(() => deleteDocument(namespace, project, id));
      queue.current = pending;
      try {
        await pending;
      } catch (error) {
        deletedIDs.current.delete(id);
        if (prior) latestRecords.current.set(id, prior);
        throw error;
      }
      if (liveKey.current !== key) return;
      setState((current) => {
        if (current.key !== key) return current;
        const records = current.records.filter((record) => record.id !== id);
        setSelection((selected) =>
          selected.key === key && selected.id === id
            ? { key, id: records[0]?.id ?? "" }
            : selected,
        );
        return { ...current, records };
      });
    },
    [key, namespace, project],
  );
  const records = state.key === key ? state.records : [],
    selectedID = selection.key === key ? selection.id : "";
  return {
    records,
    selectedID,
    selected: records.find((record) => record.id === selectedID),
    select: (id: string) => setSelection({ key, id }),
    save,
    patch,
    remove,
    loading: state.key !== key || state.loading,
    error: state.key === key ? state.error : "",
    setError,
    key,
    project,
  };
}
