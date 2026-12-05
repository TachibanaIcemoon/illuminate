import { afterEach, expect, it, vi } from "vitest";
import { cancelAtomic, runAtomic } from "./engine";

afterEach(() => vi.unstubAllGlobals());

it("only cancels the owning request, and a late cancelled reply cannot release a newer owner", async () => {
  let resolveFirst!: (result: object) => void, resolveSecond!: (result: object) => void;
  const perform = vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
  const cancel = vi.fn(async () => {});
  vi.stubGlobal("window", { illuminate: { atomic: { perform, cancel } } });
  const firstOwner = {}, secondOwner = {}, controller = new AbortController();
  const first = runAtomic({ operation: "symmetry" }, firstOwner, controller.signal);
  const firstRejected = expect(first).rejects.toThrow();
  cancelAtomic({});
  expect(cancel).not.toHaveBeenCalled();
  controller.abort();
  expect(cancel).toHaveBeenCalledTimes(1);
  const second = runAtomic({ operation: "sites" }, secondOwner);
  resolveFirst({ report: { discarded: "true" } });
  await firstRejected;
  await expect(runAtomic({ operation: "infer_bonds" })).rejects.toThrow("已有结构计算");
  resolveSecond({ report: { accepted: "true" } });
  expect((await second).report).toEqual({ accepted: "true" });
});

it("never starts the native worker for an already stopped request", async () => {
  const perform = vi.fn(), controller = new AbortController();
  vi.stubGlobal("window", { illuminate: { atomic: { perform, cancel: vi.fn() } } });
  controller.abort();
  await expect(runAtomic({ operation: "molecule" }, {}, controller.signal)).rejects.toThrow();
  expect(perform).not.toHaveBeenCalled();
});
