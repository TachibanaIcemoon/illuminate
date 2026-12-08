import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Connect } from "vite";
import type { generateAIResponse as GenerateAIResponseFn, readEnvApiKey as ReadEnvApiKeyFn } from "../electron/ai-service.ts";
import type { hplcUploadBatch } from "../electron/hplc-archive.ts";
import type { HplcStore } from "../electron/hplc-store.ts";
import { HPLC_BYTES_LIMIT } from "../src/shared/hplc/ipc.ts";
import { HPLC_LOCAL_BATCH_ROUTE } from "../src/shared/hplc/statistics-layout.ts";
import {
  HPLC_STATISTICS_WORKBOOK_DIRECTORY, HPLC_STATISTICS_WORKBOOK_NAME, HPLC_STATISTICS_WORKBOOK_ROUTE,
  HPLC_WORKBOOK_PREVIEW_LIMIT, XLSX_CONTENT_TYPE, isLocalWorkbookHost,
} from "../src/shared/hplc/workbook-source.ts";
import type { AIGenerateMessage } from "../src/shared/ipc.ts";
import {
  configurationFor,
  defaultPreferences,
  providerDefaults,
  type Preferences,
  type Provider,
  type ProviderConfiguration,
} from "../src/shared/models.ts";

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const validProviders = new Set<Provider>(["openai", "claude", "deepseek", "ollama"]);

function isValidProvider(value: unknown): value is Provider {
  return typeof value === "string" && validProviders.has(value as Provider);
}

function readLocalEnvApiKeyFallback(provider: Provider): string {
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

async function readStoredAIPreferences(dataRoot: string): Promise<Preferences> {
  const fallback: Preferences = {
    ...defaultPreferences,
    configurations: { ...defaultPreferences.configurations },
  };
  try {
    const rawText = await readFile(join(dataRoot, "library.json"), "utf8");
    const parsed = JSON.parse(rawText.replace(/^\uFEFF/, "")) as {
      preferences?: {
        provider?: unknown;
        configurations?: unknown;
      };
    };
    const rawPrefs = parsed?.preferences;
    if (!rawPrefs || typeof rawPrefs !== "object") return fallback;
    const provider: Provider = isValidProvider(rawPrefs.provider)
      ? rawPrefs.provider
      : defaultPreferences.provider;
    const configurations: Partial<Record<Provider, ProviderConfiguration>> = {};
    if (rawPrefs.configurations && typeof rawPrefs.configurations === "object" && !Array.isArray(rawPrefs.configurations)) {
      for (const [key, item] of Object.entries(rawPrefs.configurations as Record<string, unknown>)) {
        if (!isValidProvider(key) || !item || typeof item !== "object" || Array.isArray(item)) continue;
        const entry = item as { baseURL?: unknown; model?: unknown };
        const baseURL = typeof entry.baseURL === "string" && entry.baseURL.trim()
          ? entry.baseURL.trim()
          : providerDefaults[key].baseURL;
        const rawModel = typeof entry.model === "string" ? entry.model.trim() : "";
        const model =
          key === "deepseek" && (!rawModel || rawModel === "deepseek-flash")
            ? providerDefaults.deepseek.model
            : rawModel || providerDefaults[key].model;
        configurations[key] = { baseURL, model };
      }
    }
    return { ...fallback, provider, configurations };
  } catch {
    return fallback;
  }
}

function localOrigin(request: IncomingMessage): string | undefined {
  const { host, "sec-fetch-site": site } = request.headers;
  const url = host && URL.canParse("http://" + host) ? new URL("http://" + host) : undefined;
  if (url && isLocalWorkbookHost(url.hostname) && loopback.has(request.socket.remoteAddress ?? "") &&
      (!site || site === "same-origin" || site === "none")) return url.origin;
}

function sendJSON(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff" }).end(JSON.stringify(value));
}

async function readBody(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  if (Number(request.headers["content-length"]) > limit) {
    request.resume();
    throw new Error("文件或请求数据超过大小限制。");
  }
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      request.resume();
      throw new Error("文件或请求数据超过大小限制。");
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}

async function readJSON(request: IncomingMessage, limit = 160_000, label = "表头设置"): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new Error(`${label}格式无效。`);
  }
  return JSON.parse(new TextDecoder().decode(await readBody(request, limit)));
}

export function installLocalHplcRoutes(middlewares: Connect.Server, root: string) {
  const workbook = resolve(root, HPLC_STATISTICS_WORKBOOK_DIRECTORY, HPLC_STATISTICS_WORKBOOK_NAME);
  const dataRoot = process.env.ILLUMINATE_HPLC_WEB_DATA_ROOT ||
    join(process.env.APPDATA || join(homedir(), ".config"), "illuminate");
  let runtime: Promise<{ store: HplcStore; upload: typeof hplcUploadBatch }> | undefined;
  let aiRuntime: Promise<{ generateAIResponse: typeof GenerateAIResponseFn; readEnvApiKey?: typeof ReadEnvApiKeyFn }> | undefined;
  let importing = false;
  const moduleURL = (name: string) => pathToFileURL(join(root, "dist-electron", "electron", name + ".js")).href;
  const getRuntime = () => runtime ??= Promise.all([import(moduleURL("hplc-store")), import(moduleURL("hplc-archive"))])
    .then(([{ HplcStore }, { hplcUploadBatch }]) => ({
      store: new HplcStore(dataRoot, join(root, "resources", "hplc-archive", "7z.exe")), upload: hplcUploadBatch,
    })).catch((error: unknown) => { runtime = undefined; throw error; });
  const getAIRuntime = () => aiRuntime ??= import(moduleURL("ai-service"))
    .then(({ generateAIResponse, readEnvApiKey }) => ({ generateAIResponse, readEnvApiKey }))
    .catch((error: unknown) => { aiRuntime = undefined; throw error; });

  middlewares.use(HPLC_STATISTICS_WORKBOOK_ROUTE, async (request, response) => {
    if (!localOrigin(request) || (request.method !== "GET" && request.method !== "HEAD")) {
      response.writeHead(404).end();
      return;
    }
    try {
      const file = await stat(workbook);
      if (!file.isFile() || file.size > HPLC_WORKBOOK_PREVIEW_LIMIT) { response.writeHead(404).end(); return; }
      const bytes = await readFile(workbook);
      response.writeHead(200, { "Content-Type": XLSX_CONTENT_TYPE, "Content-Length": bytes.byteLength,
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(request.method === "HEAD" ? undefined : bytes);
    } catch (error) {
      response.writeHead((error as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 500).end();
    }
  });

  middlewares.use(HPLC_LOCAL_BATCH_ROUTE, async (request, response) => {
    const origin = localOrigin(request);
    const method = request.method;
    if (!origin || (method !== "GET" && request.headers.origin !== origin)) {
      sendJSON(response, 404, { error: "本机批次不可用。" });
      return;
    }
    try {
      const pathname = new URL(request.url ?? "/", origin).pathname;
      if (pathname === "/ai-status" && method === "GET") {
        const prefs = await readStoredAIPreferences(dataRoot);
        const provider = prefs.provider;
        const config = configurationFor(prefs, provider);
        const aiMod = await getAIRuntime().catch(() => undefined);
        const envKey = (aiMod?.readEnvApiKey ?? readLocalEnvApiKeyFallback)(provider);
        const hasEnv = envKey.length > 0;
        sendJSON(response, 200, {
          configured: provider === "ollama" ? true : hasEnv,
          provider,
          model: config.model,
          baseURL: config.baseURL,
          source: hasEnv ? "env" : "none",
        });
        return;
      }
      if (pathname === "/ai-generate" && method === "POST") {
        const body = await readJSON(request, 512_000, "AI 请求");
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw new Error("AI 请求格式无效。");
        }
        const raw = body as {
          system?: unknown;
          messages?: unknown;
          maxTokens?: unknown;
          responseFormat?: unknown;
          sessionConfig?: unknown;
        };
        if (raw.responseFormat !== undefined && raw.responseFormat !== "json") {
          throw new Error("AI 响应格式无效。");
        }
        const prefs = await readStoredAIPreferences(dataRoot);
        const session =
          raw.sessionConfig && typeof raw.sessionConfig === "object" && !Array.isArray(raw.sessionConfig)
            ? (raw.sessionConfig as {
                provider?: unknown;
                baseURL?: unknown;
                model?: unknown;
                apiKey?: unknown;
              })
            : undefined;
        const provider: Provider = isValidProvider(session?.provider) ? session.provider : prefs.provider;
        const baseConfig = configurationFor(prefs, provider);
        const baseURL =
          typeof session?.baseURL === "string" && session.baseURL.trim()
            ? session.baseURL.trim()
            : baseConfig.baseURL;
        const model =
          typeof session?.model === "string" && session.model.trim()
            ? session.model.trim()
            : baseConfig.model;
        const apiKey = typeof session?.apiKey === "string" ? session.apiKey.trim() : "";

        const controller = new AbortController();
        const abortOnDisconnect = () => {
          if (!response.writableEnded) controller.abort();
        };
        request.once("close", abortOnDisconnect);
        try {
          const { generateAIResponse } = await getAIRuntime();
          const text = await generateAIResponse({
            provider,
            configuration: { baseURL, model },
            apiKey,
            system: raw.system as string,
            messages: raw.messages as AIGenerateMessage[],
            maxTokens: raw.maxTokens === undefined ? undefined : (raw.maxTokens as number),
            responseFormat: raw.responseFormat,
            signal: controller.signal,
          });
          if (!response.destroyed && !response.writableEnded) {
            sendJSON(response, 200, { text, provider, model });
          }
        } finally {
          request.removeListener("close", abortOnDisconnect);
        }
        return;
      }

      const batch = /^\/batches\/([\da-f-]{36})(\/statistics)?$/u.exec(pathname);
      const { store, upload } = await getRuntime();
      if (pathname === "/batches" && method === "GET") {
        sendJSON(response, 200, await store.list());
      } else if (batch && method === "GET") {
        sendJSON(response, 200, await (batch[2] ? store.statisticsSettings(batch[1]) : store.get(batch[1])));
      } else if (batch?.[2] && method === "PUT") {
        const selection = await readJSON(request);
        const preset = (selection as { presetId?: unknown } | null)?.presetId;
        await store.selectStatisticsPreset(batch[1], preset);
        sendJSON(response, 200, null);
      } else if (pathname === "/presets" && method === "POST") {
        sendJSON(response, 201, await store.saveStatisticsPreset(await readJSON(request)));
      } else if (pathname === "/imports" && method === "POST") {
        if (importing) { sendJSON(response, 409, { error: "另一个网页批次正在导入。" }); return; }
        importing = true;
        try {
          const type = request.headers["content-type"];
          if (!type?.startsWith("multipart/form-data;")) throw new Error("请选择读取的 HPLC 文件。");
          const bytes = await readBody(request, HPLC_BYTES_LIMIT + 2 * 1024 * 1024);
          const form = await new Response(bytes, { headers: { "Content-Type": type } }).formData();
          const inputs = form.getAll("files").map((file) => {
            if (typeof file === "string") throw new Error("网页上传的文件格式无效。");
            return { path: file.name, size: file.size, load: async () => new Uint8Array(await file.arrayBuffer()) };
          });
          const { files, title } = upload(inputs);
          sendJSON(response, 201, await store.import(files, title));
        } finally { importing = false; }
      } else {
        sendJSON(response, 404, { error: "本机批次入口无效。" });
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const text = code === "ENOENT" ? "没有找到该批次。"
        : code === "ERR_MODULE_NOT_FOUND" ? "本机分析模块尚未构建，请使用最新版本。"
          : error instanceof Error ? error.message.slice(0, 640) : "本机 HPLC 操作未完成。";
      if (!response.destroyed && !response.writableEnded) sendJSON(response, code === "ENOENT" ? 404 : 400, { error: text });
    }
  });
}
