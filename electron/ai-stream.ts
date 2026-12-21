import type { AIProgress } from "../src/shared/ipc.js";

const MAX_BYTES = 4 * 1024 * 1024;

/** Decode wire events incrementally; only a completed response can reach a tool runner. */
export async function readAIStream(
  response: Response,
  provider: "claude" | "openai" | "deepseek" | "ollama",
  onProgress: (progress: AIProgress) => void,
  signal: AbortSignal,
  onUsage?:(usage:unknown)=>void,
): Promise<string> {
  if (!response.body) throw new Error("AI 服务未返回可读取的响应流。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", eventData: string[] = [], eventName = "";
  let text = "", bytes = 0, ended = false, finished = false;
  const emit = (type: AIProgress["type"], delta: unknown) => {
    if (typeof delta !== "string" || !delta || signal.aborted) return;
    if (type === "text") text += delta;
    onProgress({ type, delta });
  };
  const dispatch = () => {
    if (ended) { eventData = []; eventName = ""; return; }
    if (!eventData.length) { eventName = ""; return; }
    const data = eventData.join("\n");
    eventData = [];
    const event = eventName;
    eventName = "";
    if (data === "[DONE]") { ended = true; return; }
    let value: Record<string, unknown>;
    try { value = JSON.parse(data) as Record<string, unknown>; }
    catch { throw new Error("AI 响应流包含无法解析的数据，回复未完成。"); }
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("AI 响应流格式无效，回复未完成。");
    if (value.error || event === "error" || value.type === "error")
      throw new Error("AI 服务在生成过程中返回错误，回复未完成，请重试。");
    onUsage?.(value.usage ?? record(value.message)?.usage);
    if (provider === "claude") {
      const type = value.type ?? event;
      const delta = record(value.delta), block = record(value.content_block);
      if (type === "content_block_start" && block?.type === "text") emit("text", block.text);
      if (type === "content_block_start" && block?.type === "thinking") emit("reasoning", block.thinking);
      if (type === "content_block_delta") {
        if (delta?.type === "text_delta") emit("text", delta.text);
        if (delta?.type === "thinking_delta") emit("reasoning", delta.thinking);
      }
      if (type === "message_delta" && typeof delta?.stop_reason === "string") {
        if (!["end_turn", "stop_sequence"].includes(delta.stop_reason))
          throw new Error("AI 回复因长度限制或非文本操作而停止，未执行其中的工具。");
        finished = true;
      }
      if (type === "message_stop") ended = true;
    } else {
      if (!Array.isArray(value.choices)) return;
      const choice = value.choices.map(record).find((item) => item?.index === 0) ?? record(value.choices[0]);
      if (!choice) return;
      const delta = record(choice.delta);
      emit("reasoning", delta?.reasoning_content ?? delta?.reasoning);
      emit("text", delta?.content);
      if (typeof choice.finish_reason === "string") {
        if (choice.finish_reason !== "stop")
          throw new Error("AI 回复因长度限制或非文本操作而停止，未执行其中的工具。");
        finished = true;
      }
    }
  };
  const line = (value: string) => {
    if (!value) { dispatch(); return; }
    if (value.startsWith(":")) return;
    const colon = value.indexOf(":");
    const name = colon < 0 ? value : value.slice(0, colon);
    let data = colon < 0 ? "" : value.slice(colon + 1);
    if (data.startsWith(" ")) data = data.slice(1);
    if (name === "data") eventData.push(data);
    else if (name === "event") eventName = data;
  };
  const consume = (final: boolean) => {
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      const character = buffer[i];
      if (character !== "\n" && character !== "\r") continue;
      if (character === "\r" && i === buffer.length - 1 && !final) break;
      line(buffer.slice(start, i));
      if (character === "\r" && buffer[i + 1] === "\n") i++;
      start = i + 1;
    }
    buffer = buffer.slice(start);
    if (final && buffer) { line(buffer); buffer = ""; }
    if (final) dispatch();
  };
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BYTES) throw new Error("AI 返回内容过大。");
      buffer += decoder.decode(part.value, { stream: true });
      consume(false);
      if (ended) break;
    }
    buffer += decoder.decode();
    consume(true);
    signal.throwIfAborted();
    if (!finished || (provider === "claude" && !ended))
      throw new Error("AI 响应连接提前结束，回复未完成，未执行其中的工具。");
    if (!text.trim()) throw new Error("AI 未返回文本内容。");
    return text;
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}
