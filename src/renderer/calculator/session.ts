import { listProjectAssets, readProjectDocument, saveDocumentBatch } from "../workbench/persistence";
import { calculatorNamespace as space, blank, meaningful, stamp, type Calculation } from "./document";
import { readSelection, writeSelection } from "../projects/types";

type Listener = () => void;
export type Change = (doc: Calculation) => Calculation;
export const obsolete = "计算页已更新，保留了最新调整。请核对参数后重试。";

export interface SessionSnapshot {
  doc: Calculation;
  saving: boolean;
  error?: string;
  locked: boolean;
  undo: boolean;
  redo: boolean;
}
interface HistoryEntry {
  doc: Calculation;
  group?: string;
  time: number;
}
export type Writer = (
  base: Calculation | undefined,
  next: Calculation,
  signal?: AbortSignal,
) => Promise<void>;
const save: Writer = (base, next, signal) =>
  saveDocumentBatch(space, next.projectID, base ? [base] : [], [next], signal);

/** A page is shared by the workspace and chat in this renderer. IndexedDB checks the persisted
 * predecessor in its write transaction before accepting any revision from this window. */
export class CalculationSession {
  private snapshot: SessionSnapshot;
  private saved?: Calculation;
  private past: HistoryEntry[] = [];
  private future: Calculation[] = [];
  private listeners = new Set<Listener>();
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private group?: string;
  private readonly writer: Writer;
  constructor(doc: Calculation, persisted: boolean, writer: Writer = save) {
    this.snapshot = { doc, saving: false, locked: false, undo: false, redo: false };
    if (persisted) this.saved = doc;
    this.writer = writer;
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listen: Listener) => {
    this.listeners.add(listen);
    return () => {
      this.listeners.delete(listen);
    };
  };
  get current() {
    return this.snapshot.doc;
  }
  get busy() {
    return (
      this.listeners.size > 0 ||
      !!this.pending ||
      !!this.timer ||
      this.snapshot.locked ||
      !!this.snapshot.error
    );
  }
  private publish(patch: Partial<SessionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch, undo: !!this.past.length, redo: !!this.future.length };
    for (const listen of this.listeners) listen();
  }
  private queueSave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 280);
  }
  private record(group?: string) {
    const now = Date.now();
    const prev = this.past.at(-1);
    if (!group || this.group !== group || !prev || (!group.startsWith("drag:") && now - prev.time > 900)) {
      this.past.push({ doc: this.current, group, time: now });
      if (this.past.length > 48) this.past.shift();
    } else prev.time = now;
    this.group = group;
    this.future = [];
  }
  finishGesture = () => {
    this.group = undefined;
    if (this.timer) void this.flush().catch(() => {});
  };
  change = (mutate: Change, group?: string) => {
    if (this.snapshot.locked) return;
    const next = mutate(this.current);
    if (next === this.current) return;
    if (next.id !== this.current.id || next.projectID !== this.current.projectID)
      throw new Error("不能跨页覆盖计算。");
    this.record(group);
    this.publish({ doc: stamp(next), error: undefined });
    this.queueSave();
  };
  undo = () => {
    if (this.snapshot.locked || !this.past.length) return;
    this.group = undefined;
    this.future.push(this.current);
    this.publish({ doc: stamp(this.past.pop()!.doc), error: undefined });
    this.queueSave();
  };
  redo = () => {
    if (this.snapshot.locked || !this.future.length) return;
    this.group = undefined;
    this.past.push({ doc: this.current, time: Date.now() });
    this.publish({ doc: stamp(this.future.pop()!), error: undefined });
    this.queueSave();
  };
  async flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.pending) await this.pending;
    const doc = this.current;
    if (this.saved === doc || (!this.saved && !meaningful(doc))) return;
    this.publish({ saving: true });
    this.pending = this.writer(this.saved, doc)
      .then(() => {
        this.saved = doc;
        this.publish({ error: undefined });
      })
      .catch((e: unknown) => {
        this.publish({ error: e instanceof Error ? e.message : "无法保存此计算。" });
        throw e;
      })
      .finally(() => {
        this.pending = undefined;
        this.publish({ saving: false });
      });
    return this.pending;
  }
  /** Native calculations run before this point. Lock only for the short final commit. */
  async apply(next: Calculation, baseRevision: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (
      this.current.revision !== baseRevision ||
      this.snapshot.locked ||
      next.projectID !== this.current.projectID ||
      next.id !== this.current.id
    )
      throw new Error(obsolete);
    this.publish({ locked: true });
    try {
      await this.flush();
      signal?.throwIfAborted();
      if (this.current.revision !== baseRevision) throw new Error(obsolete);
      const updated = stamp(next);
      await this.writer(this.saved, updated, signal);
      if (meaningful(this.current)) this.record();
      this.saved = updated;
      this.publish({ doc: updated, error: undefined });
      return updated;
    } finally {
      this.publish({ locked: false });
    }
  }
}

const sessions = new Map<string, CalculationSession>();
const active = new Map<string, CalculationSession>();
const tasks = new Map<string, Promise<CalculationSession>>();
const key = (project: string, id: string) => JSON.stringify([project, id]);
function track(session: CalculationSession) {
  const doc = session.current,
    k = key(doc.projectID, doc.id);
  const existing = sessions.get(k);
  if (existing) return existing;
  sessions.set(k, session);
  for (const [id, item] of sessions) {
    if (sessions.size <= 12) break;
    if (!item.busy && item !== session && active.get(item.current.projectID) !== item) sessions.delete(id);
  }
  return session;
}
export function watchPage(session: CalculationSession) {
  const p = session.current.projectID;
  active.set(p, session);
  writeSelection("calculator.selected." + p, session.current.id);
  return () => {
    if (active.get(p) === session) active.delete(p);
    void session.flush().catch(() => {});
  };
}
export function currentPage(projectID: string, id?: string) {
  return id ? sessions.get(key(projectID, id)) : active.get(projectID);
}
export async function listCalculations(projectID: string) {
  return (await listProjectAssets(projectID))
    .filter((a) => a.namespace === space)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
export function newPage(doc: Calculation) {
  return track(new CalculationSession(doc, false));
}
export async function loadPage(projectID: string, id: string) {
  const k = key(projectID, id);
  const existing = sessions.get(k);
  if (existing) return existing;
  const running = tasks.get(k);
  if (running) return running;
  const task = readProjectDocument<Calculation>(space, projectID, id)
    .then((doc) => {
      if (doc?.schema !== 1 || doc.id !== id || doc.projectID !== projectID)
        throw new Error("此计算不在当前项目，或已被移除。");
      return track(new CalculationSession(doc, true));
    })
    .finally(() => tasks.delete(k));
  tasks.set(k, task);
  return task;
}
export async function initialPage(projectID: string, id?: string) {
  if (id) return loadPage(projectID, id);
  const selected = readSelection("calculator.selected." + projectID);
  const entries = await listCalculations(projectID);
  const recent = entries.find((item) => item.id === selected) ?? entries[0];
  return recent ? loadPage(projectID, recent.id) : newPage(blank(projectID));
}
export async function storePage(doc: Calculation, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const stamped = stamp(doc);
  await save(undefined, stamped, signal);
  return track(new CalculationSession(stamped, true));
}
