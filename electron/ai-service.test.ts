import { afterEach, describe, expect, it, vi } from "vitest";
import { configurationFor, defaultPreferences, providerDefaults } from "../src/shared/models.js";
import { buildAIEndpoint, generateAIResponse, readEnvApiKey } from "./ai-service.js";

const ENV_KEYS = [
  "DEEPSEEK_API_KEY",
  "ILLUMINATE_DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
] as const;

const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    const original = savedEnv[key];
    if (original === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = original;
    }
  }
});

describe("AI service", () => {
  it("resolves default DeepSeek preferences to deepseek-chat and /v1", () => {
    expect(defaultPreferences.provider).toBe("deepseek");
    expect(providerDefaults.deepseek).toEqual({
      baseURL: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
    });
    expect(configurationFor(defaultPreferences, "deepseek")).toEqual({
      baseURL: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
    });
  });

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
        new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "answer" } }] }), {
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

  it("falls back to provider environment API keys when vault key is empty", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    process.env.ILLUMINATE_DEEPSEEK_API_KEY = "env-illuminate-ds-key";
    process.env.OPENAI_API_KEY = "env-openai-key";
    process.env.ANTHROPIC_API_KEY = "env-claude-key";

    expect(readEnvApiKey("deepseek")).toBe("env-illuminate-ds-key");
    expect(readEnvApiKey("openai")).toBe("env-openai-key");
    expect(readEnvApiKey("claude")).toBe("env-claude-key");
    expect(readEnvApiKey("ollama")).toBe("");

    process.env.DEEPSEEK_API_KEY = "env-primary-ds-key";
    expect(readEnvApiKey("deepseek")).toBe("env-primary-ds-key");

    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const headers = init?.headers as Record<string, string>;
        expect(headers.authorization).toBe("Bearer env-primary-ds-key");
        return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "ok" } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    );

    await expect(
      generateAIResponse({
        provider: "deepseek",
        configuration: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat" },
        apiKey: "   ",
        system: "System",
        messages: [{ role: "user", content: "Ping" }],
        fetchImpl: fetchMock,
      }),
    ).resolves.toBe("ok");

    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.ILLUMINATE_DEEPSEEK_API_KEY;
    await expect(
      generateAIResponse({
        provider: "deepseek",
        configuration: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat" },
        apiKey: "",
        system: "System",
        messages: [{ role: "user", content: "Ping" }],
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/保存 API Key/);
  });

  it("sends json_object response_format for deepseek-chat and openai, skips it and bumps max_tokens for reasoner", async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        payloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: '{"ok":true}', reasoning_content: "think" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );

    await generateAIResponse({
      provider: "openai",
      configuration: { baseURL: "https://api.openai.com/v1", model: "gpt-4o-mini" },
      apiKey: "sk-openai",
      system: "Return JSON.",
      messages: [{ role: "user", content: "Test" }],
      maxTokens: 600,
      responseFormat: "json",
      fetchImpl: fetchMock,
    });
    expect(payloads[0]?.response_format).toEqual({ type: "json_object" });
    expect(payloads[0]?.max_tokens).toBe(600);

    await generateAIResponse({
      provider: "deepseek",
      configuration: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-reasoner" },
      apiKey: "sk-deepseek",
      system: "Return JSON.",
      messages: [{ role: "user", content: "Test" }],
      maxTokens: 1200,
      responseFormat: "json",
      fetchImpl: fetchMock,
    });
    expect(payloads[1]?.response_format).toBeUndefined();
    expect(payloads[1]?.max_tokens).toBe(4096);
  });

  it("replays once without response_format when upstream returns HTTP 400/422 mentioning response_format", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(parsed);
        if (bodies.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: "response_format of type json_object is not supported" } }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: '{"recovered":true}' } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    );

    await expect(
      generateAIResponse({
        provider: "deepseek",
        configuration: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat" },
        apiKey: "sk-deepseek",
        system: "Return JSON.",
        messages: [{ role: "user", content: "Test" }],
        responseFormat: "json",
        fetchImpl: fetchMock,
      }),
    ).resolves.toBe('{"recovered":true}');

    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.response_format).toEqual({ type: "json_object" });
    expect(bodies[1]?.response_format).toBeUndefined();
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
