import { beforeEach, describe, expect, it, vi } from "vitest";
import { maxOcrBytes, maxOcrPages } from "../src/shared/ocr.js";

// Heavy native/engine dependencies are replaced so the tests exercise only the service's
// validation, page-range, truncation, cancellation and cleanup logic.
const mocks = vi.hoisted(() => {
  const state = {
    pageCount: 20,
    password: false,
    imageError: undefined as Error | undefined,
    recognize: undefined as ((bitmap: unknown) => Promise<{ data: { text: string; confidence: number } }>) | undefined,
  };
  const terminate = vi.fn(async () => undefined);
  const destroy = vi.fn(async () => undefined);
  const cleanup = vi.fn();
  const worker = { recognize: vi.fn((bitmap: unknown) => state.recognize!(bitmap)), terminate };
  const createWorker = vi.fn(async () => worker);
  const getDocument = vi.fn(() => {
    const task: { onPassword?: () => void; promise: Promise<unknown>; destroy: typeof destroy } = {
      promise: undefined as unknown as Promise<unknown>, destroy,
    };
    task.promise = new Promise((resolve, reject) => {
      queueMicrotask(() => {
        if (state.password) { task.onPassword?.(); return; }
        resolve({
          numPages: state.pageCount,
          getPage: async () => ({
            getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
            render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
            cleanup,
          }),
        });
        void reject;
      });
    });
    return task;
  });
  const loadImage = vi.fn(async () => {
    if (state.imageError) throw state.imageError;
    return { width: 400, height: 300 };
  });
  const createCanvas = vi.fn((width: number, height: number) => ({
    width, height,
    toBuffer: () => Buffer.from("png"),
    getContext: () => ({ fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() }),
  }));
  return { state, terminate, destroy, cleanup, worker, createWorker, getDocument, loadImage, createCanvas };
});

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({ getDocument: mocks.getDocument }));
vi.mock("tesseract.js", () => ({ createWorker: mocks.createWorker, OEM: { LSTM_ONLY: 1 } }));
vi.mock("@napi-rs/canvas", () => ({ createCanvas: mocks.createCanvas, loadImage: mocks.loadImage }));

const { DocumentOcrService } = await import("./document-ocr.js");

const jobID = "0b9f1c5e-3a35-4c3f-9d3e-5f5a9f7a2f10";
const secondJob = "7f9d3c1a-6b52-4a8e-8c3f-2d1e0b9a4c55";
const request = (overrides: Record<string, unknown> = {}) => ({
  jobID, bytes: new Uint8Array([1, 2, 3]), kind: "pdf", language: "eng", from: 1, ...overrides,
});
const settle = <T,>(work: () => Promise<T>): Promise<T> => (async () => work())();

beforeEach(() => {
  mocks.state.pageCount = 20;
  mocks.state.password = false;
  mocks.state.imageError = undefined;
  mocks.state.recognize = async () => ({ data: { text: " 识别文字 ", confidence: 91.5 } });
  vi.clearAllMocks();
});

describe("DocumentOcrService input validation", () => {
  it("rejects malformed requests before any engine is started", async () => {
    const service = new DocumentOcrService();
    const bad: Record<string, unknown>[] = [
      { jobID: "not-a-uuid" },
      { bytes: new Uint8Array(0) },
      { bytes: new Uint8Array(maxOcrBytes + 1) },
      { bytes: [1, 2, 3] },
      { bytes: "text" },
      { kind: "docx" },
      { language: "fra" },
      { from: 0 },
      { from: 1.5 },
      { from: 100_001 },
      { to: 0 },
      { to: 2.5 },
      { unexpected: true },
    ];
    for (const override of bad) {
      await expect(settle(() => service.recognize(request(override))), JSON.stringify(Object.keys(override))).rejects.toThrow();
    }
    await expect(settle(() => service.recognize(null))).rejects.toThrow();
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(mocks.createWorker).not.toHaveBeenCalled();
  });

  it("accepts every supported OCR language and the maximum payload size", async () => {
    const service = new DocumentOcrService();
    for (const language of ["chi_sim+eng", "chi_sim", "eng"]) {
      await expect(service.recognize(request({ language, bytes: new Uint8Array(maxOcrBytes) }))).resolves.toMatchObject({ pageCount: 20 });
      expect(mocks.createWorker).toHaveBeenLastCalledWith(language, expect.anything(), expect.anything());
    }
  });
});

describe("DocumentOcrService page ranges", () => {
  it("defaults to three pages starting at `from`, clamped to the page count", async () => {
    const service = new DocumentOcrService();
    const result = await service.recognize(request({ from: 4 }));
    expect(result.pages.map((page) => page.page)).toEqual([4, 5, 6]);
    expect(result).toMatchObject({ pageCount: 20, truncated: false });
    expect(result.pages[0]).toEqual({ page: 4, text: "识别文字", confidence: 91.5 });

    mocks.state.pageCount = 5;
    const clamped = await service.recognize(request({ from: 4 }));
    expect(clamped.pages.map((page) => page.page)).toEqual([4, 5]);
  });

  it(`allows exactly ${maxOcrPages} pages per job and rejects ${maxOcrPages + 1}`, async () => {
    const service = new DocumentOcrService();
    const full = await service.recognize(request({ from: 2, to: 1 + maxOcrPages }));
    expect(full.pages).toHaveLength(maxOcrPages);
    await expect(service.recognize(request({ from: 1, to: maxOcrPages + 1 }))).rejects.toThrow("页码超出范围");
  });

  it("rejects ranges that are inverted or beyond the end of the document", async () => {
    const service = new DocumentOcrService();
    mocks.state.pageCount = 10;
    await expect(service.recognize(request({ from: 5, to: 4 }))).rejects.toThrow("文件共 10 页");
    await expect(service.recognize(request({ from: 9, to: 11 }))).rejects.toThrow("页码超出范围");
    await expect(service.recognize(request({ from: 11 }))).rejects.toThrow("页码超出范围");
    expect(mocks.createWorker).not.toHaveBeenCalled();
    expect(mocks.destroy).toHaveBeenCalledTimes(3);
  });

  it("recognises a single image as one page and ignores the PDF page limits", async () => {
    const service = new DocumentOcrService();
    const result = await service.recognize(request({ kind: "image", from: 1 }));
    expect(result).toMatchObject({ pageCount: 1, pages: [{ page: 1 }] });
    expect(mocks.getDocument).not.toHaveBeenCalled();
    await expect(service.recognize(request({ kind: "image", from: 2 }))).rejects.toThrow("页码超出范围");
  });

  it("opens PDFs from memory with strict parsing, bundled fonts only and no worker fetch", async () => {
    await new DocumentOcrService().recognize(request());
    expect(mocks.getDocument).toHaveBeenCalledWith(expect.objectContaining({ stopAtErrors: true, useWorkerFetch: false }));
  });
});

describe("DocumentOcrService results", () => {
  it("reports null confidence for non-finite values and truncates oversized text", async () => {
    const service = new DocumentOcrService();
    mocks.state.recognize = async () => ({ data: { text: "x".repeat(30_000), confidence: Number.NaN } });
    const result = await service.recognize(request({ from: 1, to: 3 }));
    expect(result.truncated).toBe(true);
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0].text).toHaveLength(24_000);
    expect(result.pages[0].confidence).toBeNull();
  });

  it("terminates the OCR worker, destroys the PDF task and frees the slot after success", async () => {
    const service = new DocumentOcrService();
    await service.recognize(request({ from: 1, to: 2 }));
    expect(mocks.terminate).toHaveBeenCalledTimes(1);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.cleanup).toHaveBeenCalledTimes(2);
    await expect(service.recognize(request({ jobID: secondJob }))).resolves.toBeDefined();
  });
});

describe("DocumentOcrService invalid input and cancellation", () => {
  it("fails cleanly when an image cannot be decoded", async () => {
    const service = new DocumentOcrService();
    mocks.state.imageError = new Error("Unsupported image type");
    await expect(service.recognize(request({ kind: "image", bytes: new Uint8Array([0, 1, 2]) }))).rejects.toThrow("Unsupported image type");
    expect(mocks.createWorker).not.toHaveBeenCalled();
    mocks.state.imageError = undefined;
    await expect(service.recognize(request({ kind: "image" }))).resolves.toBeDefined();
  });

  it("asks for an unlocked PDF when a password is required", async () => {
    const service = new DocumentOcrService();
    mocks.state.password = true;
    await expect(service.recognize(request())).rejects.toThrow("请先解锁 PDF");
    expect(mocks.destroy).toHaveBeenCalled();
    mocks.state.password = false;
    await expect(service.recognize(request())).resolves.toBeDefined();
  });

  it("allows only one scan at a time", async () => {
    const service = new DocumentOcrService();
    let release!: () => void;
    mocks.state.recognize = () => new Promise((resolve) => { release = () => resolve({ data: { text: "ok", confidence: 90 } }); });
    const first = service.recognize(request({ from: 1, to: 1 }));
    await vi.waitFor(() => expect(mocks.worker.recognize).toHaveBeenCalled());
    await expect(service.recognize(request({ jobID: secondJob }))).rejects.toThrow("已有 OCR 扫描任务");
    release();
    await expect(first).resolves.toMatchObject({ pages: [{ text: "ok" }] });
  });

  it("cancels the active job by ID, terminates the worker and then accepts a new job", async () => {
    const service = new DocumentOcrService();
    mocks.state.recognize = () => new Promise(() => undefined);
    const running = service.recognize(request({ from: 1, to: 2 }));
    const outcome = running.then(() => "finished", (error: Error) => error);
    await vi.waitFor(() => expect(mocks.worker.recognize).toHaveBeenCalled());

    service.cancel(secondJob); // a different job ID must not stop the active one
    await Promise.resolve();
    expect(mocks.terminate).not.toHaveBeenCalled();

    service.cancel(jobID);
    const error = await outcome;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
    expect((error as Error).message).toContain("已停止");
    expect(mocks.terminate).toHaveBeenCalledTimes(1);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);

    mocks.state.recognize = async () => ({ data: { text: "after", confidence: 80 } });
    await expect(service.recognize(request({ jobID: secondJob, from: 1, to: 1 }))).resolves.toMatchObject({ pages: [{ text: "after" }] });
  });

  it("validates the cancel identifier only while a job is running and ignores idle cancels", () => {
    const service = new DocumentOcrService();
    expect(() => service.cancel(jobID)).not.toThrow();
    expect(() => service.cancel("garbage")).not.toThrow();
  });

  it("cancelAll()/dispose() abort any running scan and never throw when idle", async () => {
    const service = new DocumentOcrService();
    expect(() => service.cancelAll()).not.toThrow();
    expect(() => service.dispose()).not.toThrow();
    mocks.state.recognize = () => new Promise(() => undefined);
    const running = service.recognize(request({ from: 1, to: 1 }));
    const outcome = running.then(() => "finished", (error: Error) => error.name);
    await vi.waitFor(() => expect(mocks.worker.recognize).toHaveBeenCalled());
    service.dispose();
    await expect(outcome).resolves.toBe("AbortError");
    expect(mocks.terminate).toHaveBeenCalledTimes(1);
  });
});
