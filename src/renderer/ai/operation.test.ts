import { describe, expect, it } from "vitest";
import { waitForOperation } from "./operation";

describe("operation cancellation", () => {
  it("stops waiting for an unresolved IPC immediately and accepts its late completion", async () => {
    const controller = new AbortController();
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { finish = resolve; });
    const outcome = waitForOperation(pending, controller.signal);
    controller.abort();
    await expect(outcome).rejects.toMatchObject({ name: "AbortError" });
    finish("late response");
    await pending;
  });
  it("preserves normal results and request errors", async () => {
    const controller = new AbortController();
    await expect(waitForOperation(Promise.resolve("ready"), controller.signal)).resolves.toBe("ready");
    await expect(waitForOperation(Promise.reject(new Error("offline")), controller.signal)).rejects.toThrow("offline");
  });
});
