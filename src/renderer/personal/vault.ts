import {
  type Collection,
  type PersonalTool,
  type ToolSpec,
  emptyCollection,
  restoreCollection,
  saveTool,
  setFavorite,
  builtins,
  personalKey,
  validateSpec,
} from "./definitions";
export const vaultName = "illuminate.personal.v2";
export const changeKey = vaultName + ".changed";
type Version = { at: number; value: PersonalTool };
type Entry = { id: string; current?: PersonalTool; versions: Version[] };
export type Vault = { state: Collection; revision: number; history: Map<string, Version[]>; skipped: number };
const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
let connection: Promise<IDBDatabase> | undefined;
function db() {
  if (!connection) {
    const pending = indexedDB.open(vaultName, 1);
    pending.onupgradeneeded = () => {
      const d = pending.result;
      d.createObjectStore("items", { keyPath: "id" });
      d.createObjectStore("meta");
    };
    connection = req(pending).then(
      (d) => {
        d.onversionchange = () => {
          d.close();
          connection = undefined;
        };
        return d;
      },
      (e) => {
        connection = undefined;
        throw e;
      },
    );
  }
  return connection;
}
function readOne(v: unknown) {
  return restoreCollection(JSON.stringify({ items: [v], favorites: [] })).items[0];
}
export function assemble(records: Entry[], pins: unknown, revision: number) {
  let state = emptyCollection(),
    skipped = 0;
  const history = new Map<string, Version[]>();
  for (const row of records) {
    if (!row || typeof row.id !== "string") {
      skipped++;
      continue;
    }
    const log: Version[] = [];
    if (Array.isArray(row.versions))
      for (const v of row.versions) {
        try {
          const value = readOne(v.value);
          if (value.id === row.id && Number.isFinite(v.at)) log.push({ value, at: v.at });
        } catch {
          skipped++;
        }
      }
    if (row.current !== undefined) {
      try {
        const current = readOne(row.current);
        if (current.id !== row.id) throw Error();
        state = saveTool(state, current, false);
      } catch {
        skipped++;
        continue;
      }
    }
    if (log.length) history.set(row.id, log);
  }
  const valid = new Set([...builtins, ...state.items].map((t) => t.id));
  if (Array.isArray(pins)) state.favorites = [...new Set(pins.filter((k) => valid.has(k)))];
  return { state, history, revision, skipped };
}
function complete(tx: IDBTransaction) {
  return new Promise<void>((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => fail(tx.error ?? Error("存储已取消。"));
  });
}
export async function readVault(): Promise<Vault> {
  const database = await db();
  const tx = database.transaction(["meta", "items"], "readwrite"),
    meta = tx.objectStore("meta"),
    items = tx.objectStore("items");
  const done = complete(tx);
  const [rev, pins, records, quarantined] = await Promise.all([
    req(meta.get("revision")),
    req(meta.get("pins")),
    req(items.getAll()),
    req(meta.get("quarantined")),
  ]);
  if (rev !== undefined) {
    await done;
    const result = assemble(records, pins, rev);
    result.skipped += Number(quarantined) || 0;
    return result;
  }
  const raw = localStorage.getItem(personalKey);
  let old: any;
  try {
    old = raw === null ? emptyCollection() : JSON.parse(raw);
  } catch {
    old = null;
  }
  const migrated = assemble(
    Array.isArray(old?.items)
      ? old.items.map((current: PersonalTool) => ({ id: current?.id, current, versions: [] }))
      : [],
    old?.favorites,
    1,
  );
  if (!Array.isArray(old?.items) || !Array.isArray(old?.favorites)) migrated.skipped++;
  for (const current of migrated.state.items) items.put({ id: current.id, current, versions: [] });
  meta.put(1, "revision");
  meta.put(migrated.state.favorites, "pins");
  meta.put(migrated.skipped, "quarantined");
  // Retain v1 verbatim for rollback, never put entered values into the registry.
  await done;
  return migrated;
}
export async function writeVault(previous: Vault, state: Collection) {
  const database = await db();
  const tx = database.transaction(["meta", "items"], "readwrite"),
    meta = tx.objectStore("meta"),
    items = tx.objectStore("items");
  const done = complete(tx);
  if ((await req(meta.get("revision"))) !== previous.revision) {
    await done;
    throw Error("工具已在另一窗口更新，请重新打开后再试。");
  }
  const history = new Map(previous.history);
  for (const id of new Set([...state.items, ...previous.state.items].map((t) => t.id))) {
    const prev = previous.state.items.find((t) => t.id === id),
      current = state.items.find((t) => t.id === id);
    if (prev === current) continue;
    const log = prev ? [{ value: prev, at: Date.now() }, ...(history.get(id) ?? [])].slice(0, 8) : [];
    history.set(id, log);
    if (current) items.put({ id, current, versions: log });
    else {
      items.delete(id);
      history.delete(id);
    }
  }
  const revision = previous.revision + 1;
  meta.put(state.favorites, "pins");
  meta.put(revision, "revision");
  await done;
  try {
    localStorage.setItem(changeKey, String(revision));
  } catch {
    /* version checks still guard writes */
  }
  return { ...previous, state, history, revision };
}
export function publicSpec(s: ToolSpec): ToolSpec {
  const { title, icon, mode, template, skill, app, fields } = s;
  return { title, icon, mode, template, skill, app, fields };
}
export function encodeTool(s: ToolSpec) {
  const spec = publicSpec(s);
  validateSpec(spec);
  return JSON.stringify({ format: "illuminate-tool", version: 1, spec }, null, 2);
}
export function decodeTool(text: string) {
  if (text.length > 64000) throw Error("工具定义过大。");
  const p = JSON.parse(text);
  if (
    p?.format !== "illuminate-tool" ||
    p.version !== 1 ||
    !p.spec ||
    typeof p.spec.title !== "string" ||
    typeof p.spec.template !== "string" ||
    typeof p.spec.icon !== "string" ||
    typeof p.spec.mode !== "string" ||
    (p.spec.skill !== undefined && typeof p.spec.skill !== "string") ||
    Object.keys(p.spec).some(
      (k) => !["title", "icon", "mode", "template", "skill", "app", "fields"].includes(k),
    )
  )
    throw Error("不支持的工具格式。");
  const spec = publicSpec(p.spec);
  validateSpec(spec);
  return spec;
}
export function download(data: Blob, name: string) {
  const link = document.createElement("a"),
    url = URL.createObjectURL(data);
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*]/g, "_");
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}
