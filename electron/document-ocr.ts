import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { access, mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { z } from "zod";
import { maxOcrBytes, maxOcrPages, ocrLanguages, type OcrResult } from "../src/shared/ocr.js";

const require = createRequire(import.meta.url);
const jobID = z.uuid();
const requestSchema = z.strictObject({
  jobID,
  bytes: z.instanceof(Uint8Array).refine((data) => data.byteLength > 0 && data.byteLength <= maxOcrBytes,
    "扫描件须为 1 字节至 64 MB。"),
  kind: z.enum(["pdf", "image"]),
  language: z.enum(ocrLanguages),
  from: z.number().int().min(1).max(100_000),
  to: z.number().int().min(1).max(100_000).optional(),
});
const maxPixels = 7_500_000;
const maxText = 24_000;

function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

async function createOfflineWorker(language: string): Promise<Worker> {
  const workerPath = require.resolve("tesseract.js/src/worker-script/node/index.js")
    .replace(/([/\\])app\.asar([/\\])/, "$1app.asar.unpacked$2");
  await access(workerPath).catch(() => { throw new Error("随附的离线 OCR 引擎不完整。"); });
  const languages = language.split("+");
  const langPath = await mkdtemp(join(tmpdir(), "illuminate-ocr-"));
  try {
    for (const code of languages) {
      const folder = dirname(require.resolve("@tesseract.js-data/" + code + "/package.json"));
      const file = code + ".traineddata.gz";
      await writeFile(join(langPath, file), await readFile(join(folder, "4.0.0_best_int", file)));
    }
    return await createWorker(language, OEM.LSTM_ONLY, { workerPath, langPath, cacheMethod: "none", errorHandler: () => undefined });
  } finally {
    for (const code of languages) await rm(join(langPath, code + ".traineddata.gz"), { force: true }).catch(() => undefined);
    await rmdir(langPath).catch(() => undefined);
  }
}

async function rasterizePage(document: PDFDocumentProxy, number: number, signal: AbortSignal): Promise<Buffer> {
  const page = await untilStopped(document.getPage(number), signal);
  const base = page.getViewport({ scale: 1 });
  if (!(base.width > 0 && base.height > 0)) throw new Error("PDF 页面尺寸无效。");
  const scale = Math.min(2.6, Math.sqrt(maxPixels / (base.width * base.height)), 3600 / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const render = page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: "white" });
  const cancel = () => render.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await untilStopped(render.promise, signal);
    return canvas.toBuffer("image/png");
  } finally {
    signal.removeEventListener("abort", cancel);
    page.cleanup();
  }
}

function rasterizeImage(image: Image): Buffer {
  if (!(image.width > 0 && image.height > 0)) throw new Error("扫描图片尺寸无效。");
  const scale = Math.min(1, Math.sqrt(maxPixels / (image.width * image.height)), 3600 / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.ceil(image.width * scale)), Math.max(1, Math.ceil(image.height * scale)));
  const renderer = canvas.getContext("2d");
  renderer.fillStyle = "#fff";
  renderer.fillRect(0, 0, canvas.width, canvas.height);
  renderer.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toBuffer("image/png");
}

export class DocumentOcrService {
  private active?: { id: string; controller: AbortController };

  /** Aborts the active OCR job (if any). Never throws. */
  cancelAll(): void {
    try { this.active?.controller.abort(new DOMException("已停止扫描件识别。", "AbortError")); } catch { /* already stopped */ }
  }

  dispose(): void {
    this.cancelAll();
  }

  cancel(id: unknown): void {
    if (this.active && jobID.parse(id) === this.active.id) {
      this.active.controller.abort(new DOMException("已停止扫描件识别。", "AbortError"));
    }
  }

  async recognize(input: unknown): Promise<OcrResult> {
    const request = requestSchema.parse(input);
    if (this.active) throw new Error("已有 OCR 扫描任务正在执行。");
    const controller = new AbortController();
    const signal = controller.signal;
    this.active = { id: request.jobID, controller };
    const timeout = setTimeout(() => controller.abort(new Error("扫描件识别超时，请缩小页码范围后重试。")), 120_000);
    let loading: PDFDocumentLoadingTask | undefined;
    let pendingWorker: Promise<Worker> | undefined;
    let worker: Worker | undefined;
    try {
      if (request.kind === "pdf") {
        loading = getDocument({ data: Uint8Array.from(request.bytes), stopAtErrors: true, useSystemFonts: true, useWorkerFetch: false });
      }
      const document = loading && await untilStopped(new Promise<PDFDocumentProxy>((resolve, reject) => {
        loading!.onPassword = () => reject(new Error("请先解锁 PDF，再运行 OCR。"));
        void loading!.promise.then(resolve, reject);
      }), signal);
      const pageCount = document?.numPages ?? 1;
      const last = request.to ?? Math.min(request.from + 2, pageCount);
      if (request.from > last || last > pageCount || last - request.from + 1 > maxOcrPages) {
        throw new Error(`页码超出范围。文件共 ${pageCount} 页，每次可识别 1–${maxOcrPages} 页。`);
      }
      const image = document ? undefined : rasterizeImage(await untilStopped(loadImage(Buffer.from(request.bytes)), signal));
      pendingWorker = createOfflineWorker(request.language);
      worker = await untilStopped(pendingWorker, signal);
      const pages: OcrResult["pages"] = [];
      let remaining = maxText;
      let truncated = false;
      for (let page = request.from; page <= last; page++) {
        if (remaining <= 0) { truncated = true; break; }
        const bitmap = document ? await rasterizePage(document, page, signal) : image!;
        const { data } = await untilStopped(worker.recognize(bitmap), signal);
        const text = data.text.trim();
        pages.push({ page, text: text.slice(0, remaining), confidence: Number.isFinite(data.confidence) ? data.confidence : null });
        if (text.length > remaining) truncated = true;
        remaining -= text.length;
      }
      return { pages, pageCount, truncated };
    } finally {
      clearTimeout(timeout);
      if (worker) await worker.terminate().catch(() => undefined);
      else if (pendingWorker) void pendingWorker.then((worker) => worker.terminate()).catch(() => undefined);
      await loading?.destroy().catch(() => undefined);
      this.active = undefined;
    }
  }
}
