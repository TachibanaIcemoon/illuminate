import { describe, expect, it, vi } from "vitest";
import type { AIProgress } from "../../shared/ipc";
import { workspaceReplyPreview, researchReplyPreview } from "./streamPreview";
import { scopedAIClient } from "./scopedClient";
import { runWorkspaceConversation } from "../scientific/workspaceTools";

describe("stream display and execution boundaries", () => {
  it("decodes partial answer strings while hiding tool parameters", () => {
    expect(workspaceReplyPreview('{"answer":"第一行\\n\\u4e2d文\\"')).toBe('第一行\n中文"');
    expect(workspaceReplyPreview('```json\n{"answer":"完成"}\n```')).toBe("完成");
    expect(workspaceReplyPreview('{"tool":"delete_objects","arguments":')).toBe("");
    expect(workspaceReplyPreview('{"answer":"hello\\u4e')).toBe("hello");
    expect(researchReplyPreview('{"action":"tool","tool":"write')).toBe("");
    expect(researchReplyPreview("<｜｜DSML｜｜ calls>")).toBe("");
    expect(researchReplyPreview("真实回答逐步到达")).toBe("真实回答逐步到达");
    expect(researchReplyPreview('```json\n{"action":"tool"')).toBe("");
    expect(researchReplyPreview("```python\nprint(1)")).toBe("```python\nprint(1)");
  });
  it("does not execute a partial tool when streaming fails", async () => {
    const execute = vi.fn();
    const ai = {
      generate: vi.fn(async (_system: string, _messages: unknown, _tokens?: number, progress?: (value: AIProgress) => void) => {
        progress?.({ type: "text", delta: '{"tool":"save","arguments":{}}' });
        throw Error("连接提前结束");
      }), cancel: vi.fn(),
    };
    await expect(runWorkspaceConversation({ ai, tools: { specification: "save {}", execute }, context: () => "actual context", messages: [{ role: "user", content: "save" }], signal: new AbortController().signal, onStatus: vi.fn(), onResult: vi.fn(), onProgress: vi.fn() })).rejects.toThrow("提前结束");
    expect(execute).not.toHaveBeenCalled();
  });
  it("streams final answer previews without exposing the JSON wrapper", async () => {
    const updates: Array<{ text: string; reasoning: string }> = [];
    const ai = {
      generate: vi.fn(async (_system: string, _messages: unknown, _tokens?: number, progress?: (value: AIProgress) => void) => {
        progress?.({ type: "reasoning", delta: "已读取实际数据" });
        progress?.({ type: "text", delta: '{"answer":"目前' });
        progress?.({ type: "text", delta: '结果"}' });
        return '{"answer":"目前结果"}';
      }), cancel: vi.fn(),
    };
    const result = await runWorkspaceConversation({ ai, context: () => "actual context", messages: [{ role: "user", content: "explain" }], signal: new AbortController().signal, onStatus: vi.fn(), onResult: vi.fn(), onProgress: (update) => updates.push(update) });
    expect(result).toBe("目前结果");
    expect(updates.at(-1)).toEqual({ text: "目前结果", reasoning: "已读取实际数据" });
  });
  it("drops progress from cancelled and settled requests instead of leaking into another scope", async () => {
    let emit!: (progress: AIProgress) => void, complete!: (value: string) => void;
    const backend = { generate: vi.fn((_system: string, _messages: unknown, _tokens?: number, progress?: (value: AIProgress) => void) => new Promise<string>((resolve) => { emit = progress!; complete = resolve; })), cancel: vi.fn(async () => undefined) };
    const first = scopedAIClient(backend, "first")!, second = scopedAIClient(backend, "second")!;
    const received = vi.fn();
    const result = first.generate("system", [], 10, received);
    emit({ type: "text", delta: "first" });
    await first.cancel();
    emit({ type: "text", delta: "late" });
    complete("done");
    await result;
    const another = second.generate("system", [], 10, received);
    complete("second");
    await another;
    emit({ type: "text", delta: "settled" });
    expect(received).toHaveBeenCalledTimes(1);
  });
});
