/** An execution permit is scoped to the project and the local work item.
 * A plan still being saved owns its key but consumes no execution slot.
 * A stale finally block cannot release a newer permit. */
export interface Permit {
  readonly projectID: string;
  readonly workID: string;
  readonly kind: "saving" | "planning" | "running";
  readonly controller: AbortController;
}
export const workKey = (projectID: string, id: string) => JSON.stringify([projectID, id]);

export class ExecutionPool {
  private slots = new Map<string, Permit>();
  constructor(private readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw Error("并行数必须为正整数。");
  }
  get full() {
    let active = 0;
    for (const slot of this.slots.values())
      if (slot.kind !== "saving" && ++active >= this.capacity) return true;
    return false;
  }
  busy(workID: string, projectID?: string) {
    if (projectID !== undefined) return this.slots.has(workKey(projectID, workID));
    for (const slot of this.slots.values()) if (slot.workID === workID) return true;
    return false;
  }
  acquire(projectID: string, workID: string, kind: Permit["kind"]) {
    if (this.busy(workID, projectID)) throw Error("此任务正在处理。");
    if (kind !== "saving" && this.full) throw Error("已有两项任务，请稍后规划。");
    const permit: Permit = Object.freeze({ projectID, workID, kind, controller: new AbortController() });
    this.slots.set(workKey(projectID, workID), permit);
    return permit;
  }
  release(permit: Permit) {
    const key = workKey(permit.projectID, permit.workID);
    if (this.slots.get(key) === permit) this.slots.delete(key);
  }
  stop(projectID: string, workID: string, reason: DOMException) {
    this.slots.get(workKey(projectID, workID))?.controller.abort(reason);
  }
  detach() {
    for (const entry of this.slots.values())
      entry.controller.abort(new DOMException("应用退出", "AbortError"));
  }
}

/** Register the promise before code can yield, including during synchronous
 * callbacks from a newly created execution. */
export class SingleFlight<T> {
  private readonly jobs = new Map<string, Promise<T>>();
  run(key: string | undefined, work: () => Promise<T>) {
    if (!key) return Promise.resolve().then(work);
    const found = this.jobs.get(key);
    if (found) return found;
    const pending = Promise.resolve()
      .then(work)
      .finally(() => {
        if (this.jobs.get(key) === pending) this.jobs.delete(key);
      });
    this.jobs.set(key, pending);
    return pending;
  }
}
