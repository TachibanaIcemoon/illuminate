import { describe, expect, it, vi } from "vitest";
import { scopedAIClient } from "./scopedClient";

describe("workspace AI ownership", () => {
  it("rejects competing work without cancelling the active owner", async () => {
    let complete!: (value: string) => void;
    const backend = {
      generate: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            complete = resolve;
          }),
      ),
      cancel: vi.fn(async () => undefined),
    };
    const a = scopedAIClient(backend, "a")!,
      b = scopedAIClient(a, "b")!;
    expect(scopedAIClient(backend, "b")).toBe(b);
    const first = a.generate("", []);
    await expect(b.generate("", [])).rejects.toThrow("另一个分析任务");
    await b.cancel();
    expect(backend.cancel).not.toHaveBeenCalled();
    complete("done");
    await expect(first).resolves.toBe("done");
    const second = b.generate("", []);
    complete("second");
    await expect(second).resolves.toBe("second");
  });
  it("holds ownership until cancellation finishes, even if generation already settled", async () => {
    let complete!: (value: string) => void, finishCancel!: () => void;
    const backend = {
      generate: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            complete = resolve;
          }),
      ),
      cancel: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finishCancel = resolve;
          }),
      ),
    };
    const a = scopedAIClient(backend, "a")!,
      b = scopedAIClient(backend, "b")!;
    const first = a.generate("", []),
      cancel = a.cancel();
    complete("late");
    await first;
    await expect(b.generate("", [])).rejects.toThrow();
    finishCancel();
    await cancel;
    const second = b.generate("", []);
    complete("done");
    await expect(second).resolves.toBe("done");
  });
});
