import { analyzeSpectrum } from "./processing";
import type { SpectralResult, SpectralSettings, Spectrum } from "./types";

/** Shared cancellable computation for manual processing, overlays and assistant tools. */
export function calculateSpectrum(
  spectrum: Spectrum,
  settings: SpectralSettings,
  signal?: AbortSignal,
): Promise<SpectralResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("处理已停止", "AbortError"));
      return;
    }
    let worker: Worker | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      settled = false;
    const finish = (result?: SpectralResult, error?: unknown) => {
      if (settled) return;
      settled = true;
      worker?.terminate();
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else if (result) resolve(result);
      else reject(new Error("处理没有返回结果。"));
    };
    const abort = () =>
      finish(undefined, new DOMException("处理已停止", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (typeof Worker === "undefined") {
        timer = setTimeout(() => {
          try {
            finish(analyzeSpectrum(spectrum, settings));
          } catch (error) {
            finish(undefined, error);
          }
        }, 0);
      } else {
        worker = new Worker(
          new URL("./processing.worker.ts", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = (
          event: MessageEvent<{ result?: SpectralResult; error?: string }>,
        ) => {
          finish(
            event.data.result,
            event.data.error ? new Error(event.data.error) : undefined,
          );
        };
        worker.onerror = (event) =>
          finish(undefined, new Error(event.message || "后台谱图处理失败。"));
        worker.postMessage({ spectrum, settings });
      }
    } catch (error) {
      finish(undefined, error);
    }
  });
}
