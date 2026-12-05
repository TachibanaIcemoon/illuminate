import { analyzeSpectrum } from "./processing";
import type { SpectralSettings, Spectrum } from "./types";

const worker = self as unknown as {
  onmessage:
    | ((
        event: MessageEvent<{ spectrum: Spectrum; settings: SpectralSettings }>,
      ) => void)
    | null;
  postMessage(message: unknown): void;
};
worker.onmessage = (event) => {
  try {
    worker.postMessage({
      result: analyzeSpectrum(event.data.spectrum, event.data.settings),
    });
  } catch (error) {
    worker.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
