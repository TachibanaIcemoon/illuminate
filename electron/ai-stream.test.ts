import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { AIProgress } from "../src/shared/ipc.js";
import { generateAIResponse } from "./ai-service.js";

const options = {
  provider: "deepseek" as const,
  configuration: { baseURL: "https://example.test/v1", model: "test-model" },
  apiKey: "fake-test-key", system: "System", messages: [{ role: "user" as const, content: "Question" }],
};
const event = (value: unknown) => `data: ${JSON.stringify(value)}\r\n\r\n`;
const choice = (delta: Record<string, unknown>, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
function response(text: string, size = 1): Response {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size)); controller.close(); },
  }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

describe("incremental provider streams", () => {
  it("decodes Chinese byte boundaries, CRLF and multiline SSE before the promise finishes", async () => {
    const updates: AIProgress[] = [];
    let complete = false;
    const multiline = 'data: {"choices":[\r\ndata: {"index":0,"delta":{"content":"中文"},"finish_reason":null}]}\r\n\r\n';
    const stream = ": keepalive\r\n\r\n" + event(choice({ reasoning_content: "依据实际文件" })) + multiline + event(choice({ content: "回答" })) + event(choice({}, "stop")) + "data: [DONE]\r\n\r\n";
    const result = await generateAIResponse({ ...options, fetchImpl: vi.fn(async () => response(stream)), onProgress: (update) => { expect(complete).toBe(false); updates.push(update); } });
    complete = true;
    expect(result).toBe("中文回答");
    expect(updates).toEqual([{ type: "reasoning", delta: "依据实际文件" }, { type: "text", delta: "中文" }, { type: "text", delta: "回答" }]);
  });

  it("reads Claude text and actual thinking events, requiring the terminal message", async () => {
    const updates: AIProgress[] = [];
    const stream = [
      { type: "message_start", message: { content: [] } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "已检查数据。" } },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "计算" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "完成" } },
      { type: "message_delta", delta: { stop_reason: "end_turn" } },
      { type: "message_stop" },
    ].map(event).join("");
    expect(await generateAIResponse({ ...options, provider: "claude", fetchImpl: vi.fn(async () => response(stream, 7)), onProgress: (update) => updates.push(update) })).toBe("计算完成");
    expect(updates[0]).toEqual({ type: "reasoning", delta: "已检查数据。" });
  });

  it("rejects disconnected tool JSON even if the visible JSON is syntactically complete", async () => {
    const stream = event(choice({ content: '{"tool":"delete_objects","arguments":{}}' }));
    await expect(generateAIResponse({ ...options, fetchImpl: vi.fn(async () => response(stream)), onProgress: vi.fn() })).rejects.toThrow("提前结束");
  });

  it("rejects token truncation and provider error events", async () => {
    await expect(generateAIResponse({ ...options, fetchImpl: vi.fn(async () => response(event(choice({ content: "partial" }, "length")))), onProgress: vi.fn() })).rejects.toThrow("长度限制");
    await expect(generateAIResponse({ ...options, fetchImpl: vi.fn(async () => response('event: error\ndata: {"type":"error","error":{"message":"private backend detail"}}\n\n')), onProgress: vi.fn() })).rejects.toThrow("生成过程中返回错误");
  });

  it("does not accept an unfinished Claude message", async () => {
    const stream = event({ type: "content_block_delta", delta: { type: "text_delta", text: "partial" } }) + event({ type: "message_delta", delta: { stop_reason: "end_turn" } });
    await expect(generateAIResponse({ ...options, provider: "claude", fetchImpl: vi.fn(async () => response(stream)), onProgress: vi.fn() })).rejects.toThrow("提前结束");
  });

  it("cancels a pending reader and ignores subsequent text", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(new TextEncoder().encode(event(choice({ content: "first" })))); }, cancel });
    const result = generateAIResponse({ ...options, signal: controller.signal, fetchImpl: vi.fn(async () => new Response(body, { headers: { "content-type": "text/event-stream" } })), onProgress: () => controller.abort() });
    await expect(result).rejects.toThrow("已取消");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("times out a stream that stops sending data", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    await expect(generateAIResponse({ ...options, timeoutMs: 15, fetchImpl: vi.fn(async () => new Response(body, { headers: { "content-type": "text/event-stream" } })), onProgress: vi.fn() })).rejects.toThrow("超时");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("falls back only after an explicit streaming rejection and supports ordinary JSON replies", async () => {
    const updates: AIProgress[] = [];
    const fetchMock = vi.fn(async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const body = JSON.parse(String(init?.body));
      return body.stream ? new Response('{"error":"stream is unsupported"}', { status: 400 }) : new Response(JSON.stringify({ choices: [{ message: { content: "fallback", reasoning_content: "provided summary" }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
    });
    expect(await generateAIResponse({ ...options, fetchImpl: fetchMock, onProgress: (update) => updates.push(update) })).toBe("fallback");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([{ type: "reasoning", delta: "provided summary" }, { type: "text", delta: "fallback" }]);
  });

  it.runIf(process.env.ILLUMINATE_HTTP_STREAM_TEST === "1")("reads a real loopback HTTP stream incrementally without external credentials", async () => {
    const server = createServer((request, reply) => {
      request.resume();
      reply.writeHead(200, { "content-type": "text/event-stream" });
      reply.write(event(choice({ content: "本地" })));
      setTimeout(() => reply.end(event(choice({ content: "实流" })) + event(choice({}, "stop")) + "data: [DONE]\n\n"), 20);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw Error("No test port");
      const updates: string[] = [];
      const output = await generateAIResponse({ ...options, provider: "ollama", apiKey: "", configuration: { baseURL: `http://127.0.0.1:${address.port}/v1`, model: "test" }, onProgress: (update) => updates.push(update.delta) });
      expect(output).toBe("本地实流");
      expect(updates).toEqual(["本地", "实流"]);
    } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
  });
});
