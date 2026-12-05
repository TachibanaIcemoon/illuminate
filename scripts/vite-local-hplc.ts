import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Connect } from "vite";
import type { HplcStore } from "../electron/hplc-store.ts";
import type { hplcUploadBatch } from "../electron/hplc-archive.ts";
import { HPLC_BYTES_LIMIT } from "../src/shared/hplc/ipc.ts";
import { HPLC_LOCAL_BATCH_ROUTE } from "../src/shared/hplc/statistics-layout.ts";
import {
  HPLC_STATISTICS_WORKBOOK_DIRECTORY, HPLC_STATISTICS_WORKBOOK_NAME, HPLC_STATISTICS_WORKBOOK_ROUTE,
  HPLC_WORKBOOK_PREVIEW_LIMIT, XLSX_CONTENT_TYPE, isLocalWorkbookHost,
} from "../src/shared/hplc/workbook-source.ts";

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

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
    throw new Error("文件或表头设置超过大小限制。");
  }
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      request.resume();
      throw new Error("文件或表头设置超过大小限制。");
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}

async function readJSON(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new Error("表头设置格式无效。");
  return JSON.parse(new TextDecoder().decode(await readBody(request, 160_000)));
}

export function installLocalHplcRoutes(middlewares: Connect.Server, root: string) {
  const workbook = resolve(root, HPLC_STATISTICS_WORKBOOK_DIRECTORY, HPLC_STATISTICS_WORKBOOK_NAME);
  const dataRoot = process.env.ILLUMINATE_HPLC_WEB_DATA_ROOT ||
    join(process.env.APPDATA || join(homedir(), ".config"), "illuminate");
  let runtime: Promise<{ store: HplcStore; upload: typeof hplcUploadBatch }> | undefined;
  let importing = false;
  const moduleURL = (name: string) => pathToFileURL(join(root, "dist-electron", "electron", name + ".js")).href;
  const getRuntime = () => runtime ??= Promise.all([import(moduleURL("hplc-store")), import(moduleURL("hplc-archive"))])
    .then(([{ HplcStore }, { hplcUploadBatch }]) => ({
      store: new HplcStore(dataRoot, join(root, "resources", "hplc-archive", "7z.exe")), upload: hplcUploadBatch,
    })).catch((error: unknown) => { runtime = undefined; throw error; });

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
      if (!response.destroyed) sendJSON(response, code === "ENOENT" ? 404 : 400, { error: text });
    }
  });
}
