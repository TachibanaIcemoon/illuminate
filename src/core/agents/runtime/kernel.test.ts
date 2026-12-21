import { ExecutionPool } from "./admission";
import { describe, it, expect, vi } from "vitest";
import { runAgentGraph, directTask, type Execution } from "../agentGraph";
import { AgentKernel, type RunView } from "./kernel";
import { OrderedBus, reduceEvent, replay, type Identity, type Event, type AgentPath } from "./events";
import type { RunJournal, Tape } from "./journal";
const scope: Identity = { projectID: "P", owner: "conversation", ownerID: "thread" };
const memory = () => {
  const records = new Map<string, Tape>();
  const store: RunJournal = {
    async put(row) {
      records.set(row.id, structuredClone(row));
    },
    async read(projectID) {
      return [...records.values()].filter((v) => v.projectID === projectID).map((v) => structuredClone(v));
    },
    async remove(projectID, ids) {
      for (const id of ids) if (records.get(id)?.projectID === projectID) records.delete(id);
    },
  };
  return { records, store };
};
const gate = () => {
  let release!: () => void;
  const promise = new Promise<void>((ok) => {
    release = ok;
  });
  return { promise, release };
};
const paths: AgentPath[] = ["chat", "workspace", "research", "experiment", "background"];
describe("single event-driven runtime", () => {
  it.each(paths)("applies the same state transitions to %s", async (path) => {
    const { store, records } = memory(),
      kernel = new AgentKernel(store);
    const streamed: RunView[] = [];
    kernel.events("P", (e) => streamed.push(e.run));
    await runAgentGraph(
      (execution) => ({
        path,
        stages: 2,
        maxTurns: 2,
        prepare: (i) =>
          i === 0
            ? "skip"
            : {
                decide: async (turn) =>
                  execution.activity("model", async () => {
                    if (turn) return "next" as const;
                    return async () => execution.activity("tool", async () => "again" as const);
                  }),
              },
      }),
      { kernel, identity: scope, path },
    );
    const [view] = kernel.list("P");
    expect(view.state).toMatchObject({
      path,
      status: "complete",
      turn: 0,
      index: 2,
      requests: 2,
      skipped: 1,
      decisions: 2,
      actions: 1,
      pending: 0,
    });
    expect(view.events.map((e) => e.seq)).toEqual(streamed.map((_, i) => i + 1));
    for (const v of streamed) expect(replay(v.events)).toEqual(v.state);
    expect(replay([...records.values()][0].events)).toEqual(view.state);
    expect(Object.isFrozen(view.state) && Object.isFrozen(view.events[0])).toBe(true);
  });
  it("isolates projects with identical local IDs and shares one inflight execution per owner", async () => {
    const kernel = new AgentKernel(),
      block = gate();
    const work = vi.fn(async () => {
      await block.promise;
    });
    const route = () => directTask(work);
    const a = runAgentGraph(route, { kernel, identity: scope });
    const again = runAgentGraph(route, { kernel, identity: scope });
    const b = runAgentGraph(route, { kernel, identity: { ...scope, projectID: "B" } });
    expect(a).toBe(again);
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(2));
    block.release();
    await Promise.all([a, b, again]);
    expect(kernel.list("P")).toHaveLength(1);
    expect(kernel.list("B")).toHaveLength(1);
    await runAgentGraph(route, { kernel, identity: scope });
    expect(work).toHaveBeenCalledTimes(3);
  });
  it("makes an event durable before dispatch and never serializes work, arguments, output or error text", async () => {
    const { store, records } = memory(),
      kernel = new AgentKernel(store);
    const secret = "DO_NOT_RETAIN_731";
    await expect(
      runAgentGraph(
        async (e) => {
          const a = await e.activity("lookup", async () => {
            expect([...records.values()][0].events.at(-1)?.type).toBe("started");
            return secret;
          });
          await e.activity("model", async () => {
            throw Error(a);
          });
        },
        { kernel, identity: scope },
      ),
    ).rejects.toThrow(secret);
    expect(JSON.stringify([...records.values()])).not.toContain(secret);
    expect(kernel.list("P")[0].state).toMatchObject({ status: "failed", pending: 0, requests: 1, errors: 1 });
  });
  it("does not call a tool after cancellation inside an async pre-execute gate", async () => {
    const kernel = new AgentKernel(),
      armed = gate(),
      resume = gate(),
      controller = new AbortController(),
      work = vi.fn();
    kernel.beforeActivity(async (ctx) => {
      expect(ctx.activity).toBe("tool");
      armed.release();
      await resume.promise;
    });
    const pending = runAgentGraph(
      async (e) => {
        await e.activity("tool", work);
      },
      {
        kernel,
        identity: scope,
        signal: controller.signal,
        stop: () => controller.abort(),
      },
    );
    await armed.promise;
    const [view] = kernel.list("P");
    expect(await kernel.stop("B", view.id)).toBe(false);
    expect(await kernel.stop("P", view.id)).toBe(true);
    expect(await kernel.stop("P", view.id)).toBe(false);
    resume.release();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(work).not.toHaveBeenCalled();
    expect(kernel.list("P")[0].state.status).toBe("cancelled");
  });
  it("keeps only the admitted policy snapshot, and isolates throwing observers", async () => {
    const kernel = new AgentKernel(),
      calls = vi.fn(),
      other = vi.fn(),
      work = vi.fn();
    kernel.events("P", () => {
      throw Error("UI failed");
    });
    kernel.events("P", async () => {
      throw Error("UI failed later");
    });
    kernel.events("B", other);
    kernel.events("P", calls);
    const detach = kernel.beforeActivity(() => {
      throw Error("policy");
    });
    const p = runAgentGraph(
      async (s) => {
        await s.activity("local", work);
      },
      { kernel, identity: scope },
    );
    detach();
    await expect(p).rejects.toThrow("policy");
    expect(work).not.toHaveBeenCalled();
    await runAgentGraph(
      async (s) => {
        await s.activity("local", work);
      },
      { kernel, identity: scope },
    );
    expect(work).toHaveBeenCalledOnce();
    expect(calls).toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });
  it("delivers reentrant events in FIFO order and supports unsubscribe", () => {
    const bus = new OrderedBus<number>(),
      out: number[] = [];
    const off = bus.subscribe((n) => {
      out.push(n);
      if (n === 1) bus.emit(2);
    });
    bus.subscribe((n) => out.push(n * 10));
    bus.emit(1);
    off();
    bus.emit(3);
    expect(out).toEqual([1, 10, 2, 20, 30]);
  });
  it("an interrupted prefix projects to interrupted without re-executing a side effect", async () => {
    const { store, records } = memory(),
      kernel = new AgentKernel(store),
      block = gate(),
      started = gate();
    const work = vi.fn(async () => {
      started.release();
      await block.promise;
    });
    const pending = runAgentGraph(
      async (e) => {
        await e.activity("tool", work);
      },
      { kernel, identity: scope },
    );
    await started.promise;
    const restarted = new AgentKernel(store);
    await restarted.load("P");
    expect(restarted.list("P")[0].state).toMatchObject({ status: "interrupted", pending: 1 });
    expect(work).toHaveBeenCalledOnce();
    expect([...records.values()][0].events.at(-1)?.type).toBe("started");
    await kernel.clearFinished("P");
    expect(records.size).toBe(1);
    block.release();
    await pending;
    const reader = new AgentKernel(store);
    await reader.load("P");
    expect(reader.list("P")[0].state.status).toBe("complete");
    await reader.clearFinished("P");
    expect(records.size).toBe(0);
  });
  it("isolates broken traces, flags degraded recording, and prevents late work", async () => {
    const { store, records } = memory(),
      kernel = new AgentKernel(store);
    let scopeRef!: Execution;
    await runAgentGraph(
      (e) => {
        scopeRef = e;
      },
      { kernel, identity: scope },
    );
    const view = kernel.list("P")[0];
    records.set("broken", { ...records.get(view.id)!, id: "broken", events: view.events.slice(1) });
    const restored = new AgentKernel(store);
    await restored.load("P");
    expect(restored.issue("P")).toBe(true);
    expect(restored.list("P")).toHaveLength(1);
    const work = vi.fn();
    await expect(scopeRef.activity("tool", work)).rejects.toMatchObject({ name: "AbortError" });
    expect(work).not.toHaveBeenCalled();
    const offline = new AgentKernel({
      ...store,
      put: async () => {
        throw Error("storage is full");
      },
    });
    await runAgentGraph(() => directTask(work), { kernel: offline, identity: scope });
    expect(work).toHaveBeenCalledOnce();
    expect(offline.list("P")[0].volatile).toBe(true);
  });
  it("does not advance after a wrong receipt, repeated close, sequence gap or invalid cursor", async () => {
    const a: Event = { type: "open", path: "chat", seq: 1, at: 0 };
    const b: Event = { type: "started", activity: "tool", stage: 0, ticket: 1, seq: 2, at: 1 };
    expect(() => replay([a, b, { ...b, type: "returned", ticket: 2, seq: 3 }])).toThrow();
    expect(() => replay([a, { ...b, seq: 3 }])).toThrow();
    const end: Event = { type: "end", status: "failed", seq: 2, at: 1 };
    expect(() => reduceEvent(replay([a, end]), { ...end, seq: 3 })).toThrow();
    await expect(
      runAgentGraph(() => ({ path: "chat", first: 2, stages: 1, maxTurns: 1, prepare: () => "skip" })),
    ).rejects.toThrow(/配置/);
  });
  it("does not conflate approval, cancellation, domain failure or a recoverable stage", async () => {
    const kernel = new AgentKernel();
    for (const status of ["waiting_approval", "paused", "failed", "partial", "complete"] as const) {
      const identity = { ...scope, ownerID: status };
      await runAgentGraph(() => ({ path: "experiment", stages: 1, maxTurns: 1, prepare: () => "stop" }), {
        identity,
        kernel,
        completed: () => status,
      });
      expect(kernel.list("P").find((r) => r.ownerID === status)?.state.status).toBe(status);
    }
  });
  it("records out-of-order concurrent completion with matching ticket numbers", async () => {
    const kernel = new AgentKernel();
    await runAgentGraph(
      async (e) => {
        const block = gate();
        const slow = e.activity("batch", () => block.promise, 0);
        await e.activity("lookup", async () => 1, 1);
        block.release();
        await slow;
      },
      { identity: scope, kernel },
    );
    const [v] = kernel.list("P");
    expect(v.events.flatMap((e) => (e.type === "returned" ? [e.ticket] : []))).toEqual([2, 1]);
    expect(replay(v.events).pending).toBe(0);
  });
});
describe("project-scoped execution permits", () => {
  it("admits at most two active jobs, never schedules a saving job and separates identically named work in different projects", () => {
    const pool = new ExecutionPool(2);
    const saving = pool.acquire("new", "job", "saving");
    const a = pool.acquire("A", "job", "running");
    const b = pool.acquire("B", "job", "planning");
    expect(() => pool.acquire("C", "job", "running")).toThrow();
    pool.stop("B", "job", new DOMException("stop", "PauseError"));
    expect(a.controller.signal.aborted).toBe(false);
    expect(b.controller.signal.aborted).toBe(true);
    pool.release(b);
    expect(() => pool.acquire("new", "job", "running")).toThrow();
    pool.release(saving);
    const c = pool.acquire("new", "job", "running");
    pool.release(saving);
    expect(pool.full).toBe(true);
    expect(pool.busy("job", "new")).toBe(true);
    pool.detach();
    expect(c.controller.signal.aborted).toBe(true);
  });
  it("links by a generated job ID and rejects arbitrary user content as a link", async () => {
    const kernel = new AgentKernel(),
      id = crypto.randomUUID();
    await runAgentGraph(
      (e) => {
        e.linkJob(id);
      },
      { kernel, identity: scope },
    );
    expect(kernel.list("P")[0].state.jobID).toBe(id);
    await expect(
      runAgentGraph(
        (e) => {
          e.linkJob("PRIVATE_PAYLOAD");
        },
        { kernel, identity: scope },
      ),
    ).rejects.toThrow(/关联/);
    expect(JSON.stringify(kernel.list("P"))).not.toContain("PRIVATE_PAYLOAD");
  });
});
