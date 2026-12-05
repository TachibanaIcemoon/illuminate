import { describe, expect, it, vi } from "vitest";
import { buildAIEndpoint, generateAIResponse } from "./ai-service.js";

describe("AI service", () => {
  it("accepts HTTPS and loopback HTTP but rejects credential-bearing remote endpoints", () => {
    expect(buildAIEndpoint("https://api.example.com/v1", "openai").href).toBe(
      "https://api.example.com/v1/chat/completions",
    );
    expect(buildAIEndpoint("http://localhost:11434/v1", "ollama").href).toBe(
      "http://localhost:11434/v1/chat/completions",
    );
    expect(() => buildAIEndpoint("http://example.com/v1", "openai")).toThrow(/HTTPS/);
    expect(() => buildAIEndpoint("https://secret@example.com/v1", "openai")).toThrow(/凭据/);
  });

  it("parses an OpenAI-compatible response using an injected fetch", async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
        new Response(JSON.stringify({ choices: [{ message: { content: "answer" } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    await expect(
      generateAIResponse({
        provider: "deepseek",
        configuration: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat" },
        apiKey: "test-key",
        system: "You are helpful.",
        messages: [{ role: "user", content: "Question" }],
        fetchImpl: fetchMock,
      }),
    ).resolves.toBe("answer");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0].toString()).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
  });

  it("maps rate limiting without returning the remote body", async () => {
    const fetchMock = vi.fn(async () => new Response("remote-secret-debug-body", { status: 429 }));
    let message = "";
    try {
      await generateAIResponse({
        provider: "openai",
        configuration: { baseURL: "https://api.openai.com/v1", model: "model" },
        apiKey: "test-key",
        system: "System",
        messages: [{ role: "user", content: "Question" }],
        fetchImpl: fetchMock,
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/频繁/);
    expect(message).not.toContain("remote-secret-debug-body");
  });

  it("distinguishes a user cancellation from a timeout", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const generation = generateAIResponse({
      provider: "openai",
      configuration: { baseURL: "https://api.openai.com/v1", model: "model" },
      apiKey: "test-key",
      system: "System",
      messages: [{ role: "user", content: "Question" }],
      fetchImpl: fetchMock,
      signal: controller.signal,
    });
    controller.abort();
    await expect(generation).rejects.toThrow(/已取消/);
  });
});
