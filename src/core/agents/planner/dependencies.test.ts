import { describe, it, expect, vi } from "vitest";
import { checkGraph, inputsOf, ModelSlots, reindex, taskWaves, type TaskNode } from "./dependencies";

const graph: TaskNode[] = [
  { action: "file", after: [] },
  { action: "delegate", after: [1] },
  { action: "file", after: [] },
  { action: "delegate", after: [3] },
  { action: "delegate", after: [2, 4] },
  { action: "write", after: [5] },
];
describe("worker dependencies", () => {
  it("groups independent non-neighbour tasks, including two model roles, without leaking siblings", () => {
    expect(taskWaves(graph, true)).toEqual([[0, 2], [1, 3], [4], [5]]);
    expect(taskWaves(graph, false)).toEqual([[0], [1], [2], [3], [4], [5]]);
    expect(inputsOf(graph, 1)).toEqual([0]);
    expect(inputsOf(graph, 3)).toEqual([2]);
    expect(inputsOf(graph, 5)).toEqual([0, 1, 2, 3, 4]);
  });
  it("serializes effects and respects legacy order", () => {
    expect(
      taskWaves(
        [
          { action: "delegate" },
          { action: "command" },
          { action: "file", after: [] },
          { action: "patch" },
          { action: "delegate" },
        ],
        true,
      ),
    ).toEqual([[0], [1], [2], [3], [4]]);
    expect(
      inputsOf([{ action: "project" }, { action: "review", skipped: true }, { action: "report" }], 2),
    ).toEqual([0]);
  });
  it.each([0, null, "1", [0], [-1], [1, 1], [1.2], [2], [3]])(
    "rejects malformed, self and future edges %j",
    (after) => {
      expect(() =>
        checkGraph([{ action: "file" }, { action: "delegate", after: after as number[] }]),
      ).toThrow();
    },
  );
  it("prevents losing or silently rewiring a required input", () => {
    expect(() => checkGraph([{ action: "file", skipped: true }, graph[1]])).toThrow("跳过");
    expect(() => reindex(graph, graph.slice(1))).toThrow("取消");
    expect(() => reindex(graph, [graph[1], graph[0]])).toThrow("依赖");
    const next = reindex(graph, [graph[2], graph[0], graph[1], ...graph.slice(3)]);
    expect(next[2].after).toEqual([2]);
    expect(next[3].after).toEqual([1]);
  });
  it("removes cancelled waiters, preserves concurrency and frees slots after failures", async () => {
    const pool = new ModelSlots(1),
      stop = new AbortController(),
      ok = new AbortController();
    let release!: () => void;
    const first = pool.run(
      ok.signal,
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const fn = vi.fn(async () => 42);
    const second = pool.run(stop.signal, fn);
    const third = pool.run(ok.signal, async () => {
      throw Error("fixture");
    });
    stop.abort();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect(fn).not.toHaveBeenCalled();
    release();
    await first;
    await expect(third).rejects.toThrow("fixture");
    await expect(pool.run(ok.signal, fn)).resolves.toBe(42);
  });
});
