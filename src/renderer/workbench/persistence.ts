/** Project-scoped storage for the added research workspaces. Blobs retain imported originals. */
import { brandedDatabaseName } from "./brandStorage";

const DATABASE_NAME =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("dataPreview") === "1"
    ? "illuminate-workbench-preview"
    : "illuminate-workbench";
export const DEFAULT_PROJECT_ID = "default-workspace";
export const DOCUMENTS_CHANGED_EVENT = "illuminate:workspace-documents-changed";

export interface WorkspaceAsset {
  id: string;
  namespace: string;
  title: string;
  updatedAt: number;
}

interface StoredAsset extends WorkspaceAsset {
  key: string;
  projectID: string;
}

interface StoredDocument<T> extends StoredAsset {
  record: T;
}

let connection: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (connection) return connection;
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("当前环境无法保存项目资料。"));
  connection = brandedDatabaseName(indexedDB, DATABASE_NAME).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const records = request.result.createObjectStore("documents", {
        keyPath: "key",
      });
      records.createIndex("scope", ["projectID", "namespace"]);
      const assets = request.result.createObjectStore("assets", {
        keyPath: "key",
      });
      assets.createIndex("project", "projectID");
    };
    request.onerror = () =>
      reject(request.error ?? new Error("无法打开项目资料。"));
    request.onblocked = () =>
      reject(new Error("项目资料正在升级，请关闭其他 illuminate 窗口后重试。"));
    request.onsuccess = () => {
      const result = request.result;
      result.onversionchange = () => {
        result.close();
        connection = undefined;
      };
      resolve(result);
    };
  })).catch((error: unknown) => {
    connection = undefined;
    throw error;
  });
  return connection;
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("项目资料保存已取消。"));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("项目资料操作失败。"));
  });
}

function changed(namespace: string, projectID: string, id: string, batch = false): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(DOCUMENTS_CHANGED_EVENT, {
        detail: { namespace, projectID, id, ...(batch ? { batch: true } : {}) },
      }),
    );
  }
}

/** Compare document contents, including the imported file's identity metadata. */
export function documentSnapshot(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof Blob !== "undefined" && item instanceof Blob)
      return { blobSize: item.size, blobType: item.type,
        ...(typeof File !== "undefined" && item instanceof File
          ? { fileName: item.name, lastModified: item.lastModified } : {}) };
    return item;
  });
}

/** A whole automation plan is compared and written in one IndexedDB transaction. */
export interface DocumentWriter {
  flush(): Promise<void>;
  lock(): () => void;
}
const writers = new Map<string, Set<DocumentWriter>>();
export function registerDocumentWriter(namespace: string, projectID: string, writer: DocumentWriter): () => void {
  const key = JSON.stringify([namespace, projectID]), group = writers.get(key) ?? new Set<DocumentWriter>();
  group.add(writer); writers.set(key, group);
  return () => { group.delete(writer); if (!group.size) writers.delete(key); };
}

export async function saveDocumentBatch<T extends { id: string }>(
  namespace: string, projectID: string, expected: readonly T[], changes: readonly T[],
  signal?: AbortSignal, ownWriter?: DocumentWriter,
): Promise<void> {
  signal?.throwIfAborted();
  const active = [...(writers.get(JSON.stringify([namespace, projectID])) ?? [])].filter((writer) => writer !== ownWriter);
  const releases: Array<() => void> = [];
  try {
    for (const writer of active) releases.push(writer.lock());
    // Flush prior manual writes before comparing the bound source, while new edits are held.
    await Promise.all(active.map((writer) => writer.flush()));
    await commitDocumentBatch(namespace, projectID, expected, changes, signal);
  } finally { releases.reverse().forEach((release) => release()); }
  for (const record of changes) changed(namespace, projectID, record.id, true);
}

async function commitDocumentBatch<T extends { id: string }>(
  namespace: string,
  projectID: string,
  expected: readonly T[],
  changes: readonly T[],
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  if (!namespace || !projectID || !changes.length) return;
  const expectedMap = new Map(expected.map((record) => [record.id, record]));
  if (expectedMap.size !== expected.length || new Set(changes.map((record) => record.id)).size !== changes.length ||
      [...expected, ...changes].some((record) => !record.id))
    throw new Error("自动操作包含重复或无效的资料标识。");
  const db = await database();
  signal?.throwIfAborted();
  const transaction = db.transaction(["documents", "assets"], "readwrite");
  const done = completed(transaction);
  let failure: unknown;
  const abort = () => {
    failure = signal?.reason ?? new DOMException("操作已停止", "AbortError");
    try { transaction.abort(); } catch { /* Transaction already completed. */ }
  };
  signal?.addEventListener("abort", abort, { once: true });
  const documents = transaction.objectStore("documents");
  const reads = new Set([...expectedMap.keys(), ...changes.map((record) => record.id)]);
  const found = new Map<string, T | undefined>();
  const finish = () => {
    try {
      signal?.throwIfAborted();
      for (const [id, record] of expectedMap)
        if (documentSnapshot(found.get(id)) !== documentSnapshot(record))
          throw new Error("资料在自动操作期间已改变，本次整组修改未保存，请重新读取后再试。");
      for (const record of changes) {
        if (!expectedMap.has(record.id) && found.get(record.id))
          throw new Error("同标识的资料已存在，本次整组修改未保存。");
        const fields = record as T & { title?: string; name?: string; updatedAt?: string | number };
        const timestamp = typeof fields.updatedAt === "number" ? fields.updatedAt : Date.parse(fields.updatedAt ?? "");
        const asset: StoredAsset = {
          key: JSON.stringify([projectID, namespace, record.id]), id: record.id,
          projectID, namespace, title: fields.title || fields.name || record.id,
          updatedAt: Number.isFinite(timestamp) ? timestamp : Date.now(),
        };
        documents.put({ ...asset, record });
        transaction.objectStore("assets").put(asset);
      }
    } catch (error) {
      failure = error;
      transaction.abort();
    }
  };
  for (const id of reads) {
    const request = documents.get(JSON.stringify([projectID, namespace, id]));
    request.onsuccess = () => {
      found.set(id, (request.result as StoredDocument<T> | undefined)?.record);
      if (found.size === reads.size) finish();
    };
  }
  try { await done; }
  catch (error) { throw failure ?? error; }
  finally { signal?.removeEventListener("abort", abort); }
}

/** Read one saved artifact for a chat card without cloning a whole project. */
export async function readProjectDocument<T>(namespace:string, projectID:string, id:string):Promise<T | undefined> {
  const db=await database();
  const transaction=db.transaction("documents","readonly");
  const done=completed(transaction);
  const request=transaction.objectStore("documents").get(JSON.stringify([projectID,namespace,id]));
  await done;
  return (request.result as StoredDocument<T> | undefined)?.record;
}

export async function listDocuments<T>(
  namespace: string,
  projectID = DEFAULT_PROJECT_ID,
): Promise<T[]> {
  const db = await database();
  const transaction = db.transaction("documents", "readonly");
  const done = completed(transaction);
  const request = transaction
    .objectStore("documents")
    .index("scope")
    .getAll([projectID, namespace]);
  const result = new Promise<Array<StoredDocument<T>>>((resolve, reject) => {
    request.onsuccess = () =>
      resolve(request.result as Array<StoredDocument<T>>);
    request.onerror = () => reject(request.error);
  });
  const [rows] = await Promise.all([result, done]);
  return rows
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((row) => row.record);
}

export async function saveDocument<T extends { id: string }>(
  namespace: string,
  projectID = DEFAULT_PROJECT_ID,
  record: T,
): Promise<void> {
  if (!namespace || !record.id) throw new Error("资料缺少类型或标识。");
  const fields = record as T & {
    title?: string;
    name?: string;
    updatedAt?: number;
  };
  const asset: StoredAsset = {
    key: JSON.stringify([projectID, namespace, record.id]),
    id: record.id,
    projectID,
    namespace,
    title: fields.title || fields.name || record.id,
    updatedAt:
      typeof fields.updatedAt === "number" && Number.isFinite(fields.updatedAt)
        ? fields.updatedAt
        : Date.now(),
  };
  const db = await database();
  const transaction = db.transaction(["documents", "assets"], "readwrite");
  const done = completed(transaction);
  try {
    transaction.objectStore("documents").put({ ...asset, record });
    if (namespace === "research-desk" || namespace === "reading-sessions" || namespace === "reading-clippings" || (namespace === "conversations" && "archivedAt" in record && record.archivedAt))
      transaction.objectStore("assets").delete(asset.key);
    else transaction.objectStore("assets").put(asset);
  } catch (error) {
    transaction.abort();
    await done.catch(() => undefined);
    throw error;
  }
  await done;
  changed(namespace, projectID, record.id);
}

/** Compare and transfer the record and its search index in one commit. */
export async function moveConversationRecord(
  source: import("../research/types").ResearchConversation,
  target: string,
) {
  const namespace = "conversations";
  if (!target || source.archivedAt || source.projectID === target) throw new Error("请选择其他项目。");
  const from = JSON.stringify([source.projectID, namespace, source.id]);
  const key = JSON.stringify([target, namespace, source.id]);
  const next = {
    ...source, projectID: target, updatedAt: Date.now(),
    context: undefined, originContexts: undefined,
    messages: source.messages.map(message => ({
      ...message, sourceProjectID: message.sourceProjectID ?? source.projectID,
    })),
  };
  const db = await database();
  const tx = db.transaction(["documents", "assets"], "readwrite");
  const done = completed(tx);
  const records = tx.objectStore("documents");
  const assets = tx.objectStore("assets");
  const current = records.get(from);
  const dest = records.getKey(key);
  let problem: unknown;
  dest.onsuccess = () => {
    try {
      if (dest.result !== undefined) throw new Error("目标项目中已存在此对话，未覆盖。");
      if (!current.result || documentSnapshot(current.result.record) !== documentSnapshot(source))
        throw new Error("对话已更改，请刷新后重试。");
      const asset: StoredAsset = { key, projectID: target, namespace, id: next.id, title: next.title, updatedAt: next.updatedAt };
      records.add({ ...asset, record: next });
      assets.put(asset);
      records.delete(from);
      assets.delete(from);
    } catch (cause) {
      problem = cause;
      tx.abort();
    }
  };
  await done.catch(error => { throw problem ?? error; });
  changed(namespace, source.projectID, source.id);
  changed(namespace, target, source.id);
  return next;
}

export async function deleteDocument(
  namespace: string,
  projectID: string | undefined,
  id: string,
): Promise<void> {
  const scope = projectID ?? DEFAULT_PROJECT_ID;
  const key = JSON.stringify([scope, namespace, id]);
  const db = await database();
  const transaction = db.transaction(["documents", "assets"], "readwrite");
  const done = completed(transaction);
  transaction.objectStore("documents").delete(key);
  transaction.objectStore("assets").delete(key);
  await done;
  changed(namespace, scope, id);
}

export async function listProjectAssets(
  projectID = DEFAULT_PROJECT_ID,
): Promise<WorkspaceAsset[]> {
  const db = await database();
  const transaction = db.transaction("assets", "readonly");
  const done = completed(transaction);
  const request = transaction
    .objectStore("assets")
    .index("project")
    .getAll(projectID);
  const result = new Promise<StoredAsset[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as StoredAsset[]);
    request.onerror = () => reject(request.error);
  });
  const [assets] = await Promise.all([result, done]);
  const migratedDrawings = new Set(assets.filter((asset) => asset.namespace === "reactio-draw").map((asset) => asset.id));
  return assets
    .filter((asset) => asset.namespace !== "drawing" || !migratedDrawings.has(asset.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ id, namespace, title, updatedAt }) => ({
      id,
      namespace,
      title,
      updatedAt,
    }));
}
