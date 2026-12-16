import type { AIGenerateMessage, AIProgress } from "../src/shared/ipc.js";
import type { Provider, ProviderConfiguration } from "../src/shared/models.js";
import { readAIStream } from "./ai-stream.js";

export interface AIGenerationOptions {
  provider: Provider;
  configuration: ProviderConfiguration;
  apiKey: string;
  system: string;
  messages: AIGenerateMessage[];
  maxTokens?: number;
  responseFormat?: "json";
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: AIProgress) => void;
}

function isLoopback(url: URL): boolean {
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname.toLowerCase());
}

export function buildAIEndpoint(baseURL: string, provider: Provider): URL {
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    throw new Error("AI 服务地址无效。 ");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("AI 服务地址不能包含凭据、查询参数或片段。 ");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) {
    throw new Error("远程 AI 服务必须使用 HTTPS。 ");
  }
  const suffix = provider === "claude" ? "messages" : "chat/completions";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${suffix}`.replace(/\/{2,}/g, "/");
  return url;
}

// Node fetch does not pick up the Windows proxy configuration. Use Chromium
// for remote desktop traffic, with no browser cookies or persistent cache.
// Select one transport before sending the body. Replaying on a second route
// could duplicate a billable generation or send data outside a required proxy.
export async function sendAIRequest(endpoint: URL, init: RequestInit, fetchImpl?: typeof fetch): Promise<Response> {
  const request: RequestInit = { ...init, credentials: "omit", redirect: "error", cache: "no-store" };
  if (fetchImpl) return fetchImpl(endpoint, request);
  if (!isLoopback(endpoint) && process.versions.electron && process.type === "browser") {
    const { session } = await import("electron");
    const network = session.fromPartition("illuminate-ai", { cache: false });
    return network.fetch(endpoint.href, { ...request, bypassCustomProtocolHandlers: true });
  }
  return fetch(endpoint, request);
}

// Both Chromium and Node can include private URLs, headers or proxy addresses
// in their exception text. Return only fixed messages for known failure classes.
export function connectionError(error: unknown): Error {
  const record = asRecord(error);
  const cause = asRecord(record?.cause);
  const diagnostic = [record?.message, record?.code, cause?.message, cause?.code]
    .filter(value => typeof value === "string").join(" ");
  if (/ERR_(?:PROXY|TUNNEL|SOCKS|NO_SUPPORTED_PROXIES|MANDATORY_PROXY)/i.test(diagnostic))
    return new Error("无法通过系统代理连接 AI 服务。请检查代理是否正在运行，以及它能否访问模型服务。");
  if (/ERR_(?:CERT|SSL|TLS)|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i.test(diagnostic))
    return new Error("AI 服务的 HTTPS 连接验证失败。请检查系统时间、服务证书和代理设置。");
  if (/ERR_(?:NAME_NOT_RESOLVED|DNS_)|ENOTFOUND|EAI_AGAIN/i.test(diagnostic))
    return new Error("无法解析 AI 服务域名。请检查 API 根地址、DNS 和系统代理设置。");
  if (/TIMED?_?OUT|UND_ERR_CONNECT_TIMEOUT/i.test(diagnostic))
    return new Error("连接 AI 服务超时，未收到服务响应。请检查网络和系统代理设置。");
  if (/ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(diagnostic))
    return new Error("AI 服务连接被拒绝。请检查服务是否运行、地址和端口是否正确。");
  if (/ERR_INTERNET_DISCONNECTED|ENETUNREACH/i.test(diagnostic))
    return new Error("当前网络不可用，请恢复网络后重试。");
  return new Error("无法连接 AI 服务，未收到服务响应。请检查 API 根地址、网络和系统代理设置。");
}

export function readEnvApiKey(provider: Provider): string {
  switch (provider) {
    case "deepseek":
      return (process.env.DEEPSEEK_API_KEY || process.env.ILLUMINATE_DEEPSEEK_API_KEY || "").trim();
    case "openai":
      return (process.env.OPENAI_API_KEY || "").trim();
    case "claude":
      return (process.env.ANTHROPIC_API_KEY || "").trim();
    case "ollama":
      return "";
  }
}

export async function generateAIResponse(options: AIGenerationOptions): Promise<string> {
  const { provider, configuration } = options;
  const endpoint = buildAIEndpoint(configuration.baseURL, provider);
  const model = configuration.model.trim();
  if (!model || model.length > 1_024) throw new Error("AI 模型名称无效。 ");
  const apiKey = (options.apiKey ?? "").trim() || readEnvApiKey(provider);
  if (provider !== "ollama" && !apiKey) throw new Error("请先保存 API Key。 ");
  const system = validateContent(options.system, "系统提示", 200_000);
  if (!Array.isArray(options.messages) || options.messages.length < 1 || options.messages.length > 200) {
    throw new Error("AI 对话消息数量无效。 ");
  }
  const messages = options.messages.map((message) => {
    if (message.role !== "user" && message.role !== "assistant") {
      throw new Error("AI 对话角色无效。 ");
    }
    return {
      role: message.role,
      content: validateContent(message.content, "消息", 1_000_000),
    };
  });
  const requestedMaxTokens = options.maxTokens ?? 1_800;
  if (!Number.isInteger(requestedMaxTokens) || requestedMaxTokens < 1 || requestedMaxTokens > 32_768) {
    throw new Error("maxTokens 必须在 1 到 32768 之间。 ");
  }
  const isReasoner = /reasoner/i.test(model);
  const usesReasoningTokens = isReasoner || /deepseek-v4|glm-5/i.test(model);
  const maxTokens = isReasoner && requestedMaxTokens < 4_096
    ? Math.max(requestedMaxTokens, 4_096)
    : usesReasoningTokens && requestedMaxTokens < 2_560
      ? Math.max(requestedMaxTokens, 2_560)
      : requestedMaxTokens;

  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: Record<string, unknown>;
  if (provider === "claude") {
    headers["anthropic-version"] = "2023-06-01";
    headers["x-api-key"] = apiKey;
    body = { model, max_tokens: maxTokens, system, messages };
  } else {
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    body = {
      model,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...messages],
    };
    if ((provider === "deepseek" || provider === "openai") && options.responseFormat === "json" && !isReasoner) {
      body.response_format = { type: "json_object" };
    }
  }

  if (options.onProgress) body.stream = true;
  const controller = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => controller.abort();
  if (options.signal?.aborted) throw new Error("AI 请求已取消。 ");
  options.signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 90_000);
  let receivedHeaders = false;
  try {
    const request = async () => {
      receivedHeaders = false;
      const nextResponse = await sendAIRequest(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      }, options.fetchImpl);
      receivedHeaders = true;
      return nextResponse;
    };
    let response = await request();
    // Replay explicit pre-generation response_format or streaming rejections once, never a partial response.
    let replayedResponseFormat = false;
    let replayedStream = false;
    for (let attempt = 0; attempt < 2 && !response.ok && [400, 415, 422].includes(response.status); attempt++) {
      const canReplayResponseFormat =
        !replayedResponseFormat &&
        Boolean(body.response_format) &&
        (response.status === 400 || response.status === 422);
      const canReplayStream = !replayedStream && Boolean(body.stream);
      if (!canReplayResponseFormat && !canReplayStream) break;
      const rejection = await response.text();
      if (rejection.length >= 16_384) break;
      if (canReplayResponseFormat && /response_format/i.test(rejection)) {
        replayedResponseFormat = true;
        delete body.response_format;
        response = await request();
        continue;
      }
      if (
        canReplayStream &&
        /stream/i.test(rejection) &&
        /unsupported|not.support|unknown|unrecognized|不支持/i.test(rejection)
      ) {
        replayedStream = true;
        body.stream = false;
        response = await request();
        continue;
      }
      break;
    }
    if (!response.ok) throw providerHTTPError(response.status);
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > 4 * 1024 * 1024) {
      throw new Error("AI 返回内容过大。 ");
    }
    if (response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")) {
      return await readAIStream(response, provider, options.onProgress ?? (() => undefined), controller.signal);
    }
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > 4 * 1024 * 1024) {
      throw new Error("AI 返回内容过大。 ");
    }
    let value: unknown;
    try {
      value = JSON.parse(text) as unknown;
    } catch {
      throw new Error("AI 返回了无法解析的数据。 ");
    }
    const root = asRecord(value);
    const stopReason = provider === "claude" ? root?.stop_reason
      : Array.isArray(root?.choices) ? asRecord(root.choices[0])?.finish_reason : undefined;
    if (typeof stopReason === "string" && !(provider === "claude" ? ["end_turn", "stop_sequence"] : ["stop"]).includes(stopReason))
      throw new Error("AI 回复因长度限制或非文本操作而停止，未执行其中的工具。");
    const generated = provider === "claude" ? readClaudeText(value) : readOpenAIText(value);
    if (!generated.trim()) throw new Error("AI 未返回文本内容。 ");
    if (options.onProgress) {
      if (provider === "claude" && Array.isArray(root?.content)) {
        for (const block of root.content.map(asRecord))
          if (block?.type === "thinking" && typeof block.thinking === "string")
            options.onProgress({ type: "reasoning", delta: block.thinking });
      } else if (Array.isArray(root?.choices)) {
        const message = asRecord(asRecord(root.choices[0])?.message);
        const reasoning = message?.reasoning_content ?? message?.reasoning;
        if (typeof reasoning === "string") options.onProgress({ type: "reasoning", delta: reasoning });
      }
      options.onProgress({ type: "text", delta: generated });
    }
    return generated;
  } catch (error) {
    if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
      if (options.signal?.aborted && !timedOut) throw new Error("AI 请求已取消。 ");
      throw new Error("AI 请求超时，请稍后重试。 ");
    }
    if (!receivedHeaders) throw connectionError(error);
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }
}

function validateContent(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new Error(`${label}格式无效。`);
  }
  return value;
}

function providerHTTPError(status: number): Error {
  if (status === 401) return new Error("API Key 无效或已过期（HTTP 401）。请检查所选服务商的密钥。");
  if (status === 402) return new Error("AI 服务账户余额或额度不足（HTTP 402）。请检查账户可用额度。");
  if (status === 403) return new Error("AI 服务拒绝了当前请求（HTTP 403）。请检查模型访问权限。");
  if (status === 407) return new Error("系统代理需要身份验证（HTTP 407）。请检查代理登录状态。");
  if (status === 429) return new Error("AI 服务请求过于频繁（HTTP 429），请稍后重试。");
  if (status >= 500) return new Error(`AI 服务暂时不可用（HTTP ${status}），请稍后重试。`);
  return new Error(`AI 请求失败（HTTP ${status}）。`);
}

function readOpenAIText(value: unknown): string {
  const root = asRecord(value);
  const choices = root?.choices;
  if (!Array.isArray(choices)) return "";
  const first = asRecord(choices[0]);
  const message = asRecord(first?.message);
  return typeof message?.content === "string" ? message.content : "";
}

function readClaudeText(value: unknown): string {
  const root = asRecord(value);
  if (!Array.isArray(root?.content)) return "";
  return root.content
    .map((item) => asRecord(item))
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item?.text as string)
    .join("\n");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
