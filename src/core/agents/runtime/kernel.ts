import { SingleFlight } from "./admission";
import {
  OrderedBus,
  ownerTypes,
  ended,
  reduceEvent,
  replay,
  type Activity,
  type AgentPath,
  type Data,
  type Event,
  type Identity,
  type RunState,
  type Terminal,
} from "./events";
import { BrowserRunJournal, type RunJournal, type Tape } from "./journal";

export type RunView = Readonly<Tape & { state: RunState; volatile: boolean; canStop: boolean }>;
export interface Execution {
  readonly id: string;
  readonly state: RunState;
  check(): void;
  handoff(direction: "request" | "response"): void;
  linkJob(jobID: string): void;
  activity<T>(kind: Activity, work: () => Promise<T> | T, stage?: number): Promise<T>;
}
export interface RunOptions {
  identity?: Identity;
  path?: AgentPath;
  signal?: AbortSignal;
  stop?(): void | Promise<void>;
  // Domain records remain authoritative for an approval or a partial result.
  completed?(): Terminal;
  failed?(cause: unknown): Terminal;
}
export type BeforeActivity = (
  context: Readonly<{
    identity: Identity;
    runID: string;
    state: RunState;
    activity: Activity;
    stage: number;
    signal?: AbortSignal;
  }>,
) => void | Promise<void>;
type FeedItem = Readonly<{ run: RunView; event: Event }>;
type Observer = (item: FeedItem) => unknown;
type Active = { stop?: () => void | Promise<void>; stopping: boolean };
const keyOf = (identity: Identity) => JSON.stringify([identity.projectID, identity.owner, identity.ownerID]);
const ephemeral: Identity = { projectID: "", owner: "conversation", ownerID: "" };
const safeEnd = (fn: () => Terminal, defaultStatus: Terminal) => {
  try {
    return fn();
  } catch {
    return defaultStatus;
  }
};

export class Run implements Execution {
  readonly id = crypto.randomUUID();
  readonly identity: Identity;
  private snapshot!: RunState;
  private readonly events: Event[] = [];
  private writes = Promise.resolve();
  private written = 0;
  private serial = 0;
  private volatile = false;
  private closed = false;
  constructor(
    private readonly opts: RunOptions,
    private readonly journal: RunJournal | undefined,
    private readonly publish: (v: RunView, e: Event) => void,
    private readonly guards: readonly BeforeActivity[],
  ) {
    const { projectID, owner, ownerID } = opts.identity ?? ephemeral;
    this.identity = Object.freeze({ projectID, owner, ownerID });
  }
  get state() {
    return this.snapshot;
  }
  get view(): RunView {
    return Object.freeze({
      ...this.identity,
      id: this.id,
      created: this.state.created,
      events: Object.freeze([...this.events]),
      state: this.state,
      volatile: this.volatile,
      canStop: !!this.opts.stop && !this.closed && this.state.status !== "finishing",
    });
  }
  emit(data: Data) {
    if (this.closed) return;
    const event = Object.freeze({
      ...data,
      seq: this.events.length + 1,
      at: Math.max(this.snapshot?.updated ?? 0, Date.now()),
    });
    this.snapshot = reduceEvent(this.snapshot, event);
    this.events.push(event);
    if (data.type === "end") this.closed = true;
    this.publish(this.view, event);
  }
  check() {
    this.opts.signal?.throwIfAborted();
    if (this.closed) throw new DOMException("运行已结束", "AbortError");
  }
  // Serialize commits for parallel collectors. A failed diagnostic store may
  // degrade to memory. It never replaces any application's mandatory save.
  async checkpoint() {
    if (!this.journal || !this.identity.projectID || this.volatile || this.written === this.events.length)
      return this.writes;
    const row: Tape = {
      ...this.identity,
      id: this.id,
      created: this.state.created,
      events: [...this.events],
    };
    this.written = row.events.length;
    this.writes = this.writes.then(async () => {
      if (this.volatile) return;
      try {
        await this.journal!.put(row);
      } catch {
        this.volatile = true;
      }
    });
    await this.writes;
  }
  linkJob(jobID: string) {
    this.check();
    this.emit({ type: "linked", jobID });
  }
  handoff(direction: "request" | "response") {
    this.check();
    this.emit({ type: "handoff", direction });
  }
  async activity<T>(activity: Activity, work: () => T | Promise<T>, stage = this.state.index): Promise<T> {
    this.check();
    const item = { activity, ticket: ++this.serial, stage };
    this.emit({ type: "started", ...item });
    try {
      await this.checkpoint();
      for (const guard of this.guards) {
        this.check();
        await guard(
          Object.freeze({
            identity: this.identity,
            runID: this.id,
            state: this.state,
            activity,
            stage,
            signal: this.opts.signal,
          }),
        );
      }
      this.check();
      const result = await work();
      this.check();
      this.emit({ type: "returned", ...item });
      return result;
    } catch (error) {
      this.emit({ type: "rejected", ...item });
      throw error;
    }
  }
  async drive(work: (run: Run) => Promise<Terminal | void>) {
    this.emit({ type: "open", path: this.opts.path ?? "chat" });
    try {
      await this.checkpoint();
      this.check();
      const status = await work(this);
      this.check();
      const result = this.opts.completed?.() ?? status ?? (this.state.recovered ? "partial" : "complete");
      this.emit({ type: "end", status: result });
    } catch (error) {
      const fallback = this.opts.signal?.aborted ? "cancelled" : "failed";
      this.emit({ type: "end", status: safeEnd(() => this.opts.failed?.(error) ?? fallback, fallback) });
      throw error;
    } finally {
      await this.checkpoint();
    }
  }
}

/** One registry per application, not one per panel. Subscribers receive
 * immutable, project-scoped metadata, never the model/tool arguments. */
export class AgentKernel {
  private readonly active = new Map<string, Active>();
  private readonly flights = new SingleFlight<void>();
  private readonly records = new Map<string, RunView>();
  private readonly feeds = new Map<string, OrderedBus<FeedItem>>();
  private readonly guards = new Set<BeforeActivity>();
  // Only trusted in-process adapters can install hooks. Taking a snapshot at
  // admission keeps the policy stable for the lifetime of an execution.
  beforeActivity(fn: BeforeActivity) {
    this.guards.add(fn);
    return () => {
      this.guards.delete(fn);
    };
  }
  private readonly subscribers = new Set<() => void>();
  private readonly loaded = new Map<string, Promise<void>>();
  private readonly problems = new Set<string>();
  private version = 0;
  constructor(private readonly journal?: RunJournal) {}
  subscribe = (fn: () => void) => {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  };
  revision = () => this.version;
  private changed() {
    this.version++;
    for (const f of [...this.subscribers])
      try {
        f();
      } catch {
        /* read-only observers */
      }
  }
  events(projectID: string, fn: Observer) {
    let feed = this.feeds.get(projectID);
    if (!feed) this.feeds.set(projectID, (feed = new OrderedBus<FeedItem>()));
    return feed.subscribe(fn);
  }
  private retain(row: RunView) {
    this.records.set(row.id, row);
    if (ended(row.state.status)) {
      const done = this.list(row.projectID).filter((v) => ended(v.state.status));
      for (const old of done.slice(100)) this.records.delete(old.id);
    }
  }
  list(id: string) {
    return [...this.records.values()]
      .filter((v) => v.projectID === id)
      .sort((a, b) => b.created - a.created || b.state.updated - a.state.updated);
  }
  issue(id: string) {
    return this.problems.has(id);
  }
  load(projectID: string): Promise<void> {
    if (!this.journal || !projectID) return Promise.resolve();
    const pending = this.loaded.get(projectID);
    if (pending) return pending;
    const request = this.journal
      .read(projectID)
      .then((rows) => {
        for (const row of rows) {
          if (
            row?.projectID !== projectID ||
            typeof row.id !== "string" ||
            typeof row.ownerID !== "string" ||
            !ownerTypes.includes(row.owner) ||
            this.records.has(row.id)
          )
            continue;
          try {
            const events = row.events.map((e) => Object.freeze(e));
            let state = replay(events);
            // An open trace in a new process is evidence of an interruption only.
            // Replay is a pure projection, not permission to execute any operation.
            if (!ended(state.status)) {
              const stop = Object.freeze({
                type: "end",
                status: "interrupted",
                seq: state.sequence + 1,
                at: state.updated,
              } as const);
              state = reduceEvent(state, stop);
              events.push(stop);
            }
            this.retain(
              Object.freeze({
                projectID,
                id: row.id,
                owner: row.owner,
                ownerID: row.ownerID,
                events: Object.freeze(events),
                created: state.created,
                state,
                volatile: false,
                canStop: false,
              }),
            );
          } catch {
            this.problems.add(projectID);
          }
        }
      })
      .catch(() => {
        this.problems.add(projectID);
      })
      .finally(() => this.changed());
    this.loaded.set(projectID, request);
    return request;
  }
  async clearFinished(projectID: string) {
    await this.load(projectID);
    const ids = this.list(projectID)
      .filter((v) => ended(v.state.status) && !this.active.has(v.id))
      .map((v) => v.id);
    await this.journal?.remove(projectID, ids);
    for (const id of ids) this.records.delete(id);
    this.changed();
  }
  async stop(projectID: string, id: string) {
    const row = this.records.get(id),
      control = this.active.get(id);
    if (row?.projectID !== projectID || !row.canStop || !control?.stop || control.stopping) return false;
    control.stopping = true;
    try {
      await control.stop();
      return true;
    } catch (e) {
      control.stopping = false;
      throw e;
    }
  }
  start(opts: RunOptions, work: (run: Run) => Promise<Terminal | void>): Promise<void> {
    const scope = opts.identity;
    const key = scope && keyOf(scope);
    if (opts.signal?.aborted) return Promise.reject(opts.signal.reason);
    const gates = [...this.guards];
    return this.flights.run(key, async () => {
      const run = new Run(
        opts,
        this.journal,
        (row, event) => {
          this.retain(row);
          this.feeds.get(row.projectID)?.emit(Object.freeze({ run: row, event }));
          this.changed();
        },
        gates,
      );
      this.active.set(run.id, { stop: opts.stop, stopping: false });
      try {
        await run.drive(work);
      } finally {
        this.active.delete(run.id);
        if (run.view.volatile) {
          this.retain(run.view);
          this.problems.add(run.identity.projectID);
          this.changed();
        }
      }
    });
  }
}
export const agentKernel = new AgentKernel(
  typeof indexedDB === "undefined" ? undefined : new BrowserRunJournal(),
);
