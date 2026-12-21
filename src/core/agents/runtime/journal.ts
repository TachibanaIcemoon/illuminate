import type { Event, Identity } from "./events";
export type Tape = Readonly<Identity & { id: string; created: number; events: readonly Event[] }>;
export interface RunJournal {
  put(record: Tape): Promise<void>;
  read(projectID: string): Promise<Tape[]>;
  remove(projectID: string, ids: readonly string[]): Promise<void>;
}

const dbName = "illuminate.agent-runs.v1";
const store = "runs";
const MAX_RECORDS = 100;
function request<T>(op: IDBRequest<T>): Promise<T> {
  return new Promise((ok, fail) => {
    op.onsuccess = () => ok(op.result);
    op.onerror = () => fail(op.error);
  });
}
function finished(tx: IDBTransaction) {
  return new Promise<void>((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => fail(tx.error ?? Error("记录写入中断。"));
  });
}

/** Every checkpoint is an atomic prefix of exactly one run. A new renderer
 * never re-sends operations just because it sees an open prefix on disk. */
export class BrowserRunJournal implements RunJournal {
  private database?: Promise<IDBDatabase>;
  private readonly live = new Set<string>();
  private open() {
    if (!this.database) {
      const opening = indexedDB.open(dbName, 1);
      opening.onupgradeneeded = () => {
        const s = opening.result.createObjectStore(store, { keyPath: ["projectID", "id"] });
        s.createIndex("recent", ["projectID", "created", "id"]);
      };
      this.database = request(opening).then(
        (d) => {
          d.onversionchange = () => {
            d.close();
            this.database = undefined;
          };
          return d;
        },
        (e) => {
          this.database = undefined;
          throw e;
        },
      );
    }
    return this.database;
  }
  private range(projectID: string) {
    return IDBKeyRange.bound([projectID], [projectID, []]);
  }
  async put(row: Tape) {
    const d = await this.open(),
      tx = d.transaction(store, "readwrite"),
      s = tx.objectStore(store);
    const key = JSON.stringify([row.projectID, row.id]);
    if (row.events.at(-1)?.type === "end") this.live.delete(key);
    else this.live.add(key);
    const done = finished(tx);
    s.put(row);
    // Retention applies to diagnostics only. Project tasks, permissions, the
    // scientific checkpoint and conversations remain in their own stores.
    if (row.events.at(-1)?.type === "end") {
      const keys = s.index("recent").getAllKeys(this.range(row.projectID));
      keys.onsuccess = () => {
        const closed = keys.result.filter((id) => !this.live.has(JSON.stringify(id)));
        for (const key of closed.slice(0, Math.max(0, closed.length - MAX_RECORDS))) s.delete(key);
      };
    }
    await done;
  }
  async read(projectID: string) {
    const d = await this.open();
    return request<Tape[]>(
      d.transaction(store).objectStore(store).index("recent").getAll(this.range(projectID)),
    );
  }
  async remove(projectID: string, ids: readonly string[]) {
    const d = await this.open(),
      tx = d.transaction(store, "readwrite");
    const done = finished(tx);
    for (const id of ids) tx.objectStore(store).delete([projectID, id]);
    await done;
  }
}
