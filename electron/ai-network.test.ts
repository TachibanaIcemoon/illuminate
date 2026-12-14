import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAIResponse, type AIGenerationOptions } from "./ai-service.js";

const { chromium, partition } = vi.hoisted(() => {
  const chromium = vi.fn<typeof fetch>();
  return { chromium, partition: vi.fn(() => ({ fetch: chromium })) };
});
vi.mock("electron", () => ({ session: { fromPartition: partition } }));

function desktop() {
  const runtime = Object.create(process);
  Object.defineProperties(runtime, {
    versions: { value: { ...process.versions, electron: "44" } },
    type: { value: "browser" },
  });
  vi.stubGlobal("process", runtime);
}

const options: AIGenerationOptions = {
  provider: "deepseek",
  configuration: { model: "deepseek-chat", baseURL: "https://ai.example.test/v1" },
  apiKey: "fixture-value",
  system: "connection check",
  messages: [{ role: "user", content: "Reply with OK" }],
  maxTokens: 32,
};
function ok() {
  return Response.json({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  chromium.mockReset();
});

describe("desktop AI network", () => {
  it("uses the Chromium proxy policy in a memory-only session for remote requests", async () => {
    desktop();
    const direct = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", direct);
    chromium.mockResolvedValueOnce(ok());
    expect(await generateAIResponse(options)).toBe("OK");
    expect(partition).toHaveBeenCalledWith("illuminate-ai", { cache: false });
    expect(chromium).toHaveBeenCalledExactlyOnceWith("https://ai.example.test/v1/chat/completions",
      expect.objectContaining({
        method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
        bypassCustomProtocolHandlers: true, signal: expect.any(AbortSignal),
        headers: expect.objectContaining({ authorization: "Bearer fixture-value" }),
      }));
    expect(direct).not.toHaveBeenCalled();
  });

  it("never replays an authenticated generation via direct fetch after a proxy error", async () => {
    desktop();
    const direct = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", direct);
    chromium.mockRejectedValueOnce(new Error("net::ERR_PROXY_CONNECTION_FAILED private-proxy-name"));
    await expect(generateAIResponse(options)).rejects.toThrow("无法通过系统代理连接 AI 服务");
    expect(chromium).toHaveBeenCalledTimes(1);
    expect(direct).not.toHaveBeenCalled();
  });

  it.each(["http://localhost:11434/v1", "http://127.0.0.1:9001", "http://[::1]:8080/v1"])(
    "keeps loopback requests local at %s", async baseURL => {
      desktop();
      const direct = vi.fn<typeof fetch>().mockResolvedValueOnce(ok());
      vi.stubGlobal("fetch", direct);
      await generateAIResponse({ ...options, provider: "ollama", apiKey: "", configuration: { baseURL, model: "local" } });
      expect(direct).toHaveBeenCalledTimes(1);
      expect(partition).not.toHaveBeenCalled();
    },
  );

  it("keeps the standalone Node backend usable", async () => {
    const direct = vi.fn<typeof fetch>().mockResolvedValueOnce(ok());
    vi.stubGlobal("fetch", direct);
    await generateAIResponse(options);
    expect(direct).toHaveBeenCalledTimes(1);
    expect(partition).not.toHaveBeenCalled();
  });

  it.each([
    ["UND_ERR_CONNECT_TIMEOUT", "超时"],
    ["ERR_CONNECTION_TIMED_OUT", "超时"],
    ["ERR_NAME_NOT_RESOLVED", "域名"],
    ["ENOTFOUND", "域名"],
    ["ERR_TUNNEL_CONNECTION_FAILED", "代理"],
    ["ERR_CERT_AUTHORITY_INVALID", "证书"],
    ["ERR_CONNECTION_REFUSED", "拒绝"],
    ["ERR_INTERNET_DISCONNECTED", "网络不可用"],
    ["unknown", "未收到服务响应"],
  ])("reports %s without disclosing the original exception", async (code, label) => {
    const failure = new TypeError("fetch failed fixture-value", { cause: { code, message: "private-host" } });
    const injected = vi.fn<typeof fetch>().mockRejectedValueOnce(failure);
    const message = await generateAIResponse({ ...options, fetchImpl: injected }).catch((e: Error) => e.message);
    expect(message).toContain(label);
    expect(message).not.toMatch(/fixture-value|private-host/);
    expect(injected).toHaveBeenCalledTimes(1);
  });

  it.each([401, 402, 403, 407, 429, 502])("shows HTTP %s without leaking response content", async status => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("private-data", { status }));
    const message = await generateAIResponse({ ...options, fetchImpl: request }).catch((e: Error) => e.message);
    expect(message).toContain("HTTP " + status);
    expect(message).not.toContain("private-data");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("recognizes a Chromium cancellation even when it rejects with ERR_ABORTED", async () => {
    desktop();
    chromium.mockImplementationOnce(async (_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("net::ERR_ABORTED")), { once: true });
    }));
    await expect(generateAIResponse({ ...options, timeoutMs: 25 })).rejects.toThrow("超时");
  });
});
