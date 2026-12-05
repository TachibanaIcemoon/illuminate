import { useEffect, useRef, useState } from "react";
import { messageOf } from "../scientific/types";
import { calculateSpectrum } from "./calculateSpectrum";
import { spectralSummary } from "./processing";
import type { SpectralResult, SpectralSettings, Spectrum } from "./types";

export interface OverlaySource {
  spectrum: Spectrum;
  settings: SpectralSettings;
}
export interface ProcessedOverlay {
  id: string;
  title: string;
  result: Pick<SpectralResult, "processed" | "settings" | "discrete">;
  summary: string;
}
export function compatibleOverlays(
  source: Spectrum,
  candidates: OverlaySource[],
): OverlaySource[] {
  return candidates.filter(
    ({ spectrum }) =>
      spectrum.id !== source.id &&
      spectrum.kind === source.kind &&
      spectrum.xLabel === source.xLabel &&
      spectrum.yLabel === source.yLabel,
  );
}
export function useProcessedOverlays(
  base: Spectrum | undefined,
  candidates: OverlaySource[],
) {
  const [ids, setIDs] = useState<string[]>([]),
    [results, setResults] = useState<ProcessedOverlay[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const current = useRef(base?.id);
  current.current = base?.id;
  const active = useRef<AbortController | null>(null);
  const stop = () => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
  };
  useEffect(() => {
    setIDs([]);
    setResults([]);
    setError("");
    setBusy(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [base?.id]);
  const select = async (
    next: string[],
    maximum = 6,
    signal?: AbortSignal,
  ): Promise<ProcessedOverlay[]> => {
    if (!base) throw new Error("请先选择当前谱图。");
    if (
      !Number.isInteger(maximum) ||
      maximum < 1 ||
      maximum > 12 ||
      next.length > maximum ||
      new Set(next).size !== next.length
    ) {
      throw new Error(
        `请选择最多${maximum}条不同叠加谱；上限可在1–12之间调整。`,
      );
    }
    const valid = compatibleOverlays(base, candidates);
    const jobs = next.map((id) => {
      const candidate = valid.find((item) => item.spectrum.id === id);
      if (!candidate)
        throw new Error("叠加谱不存在，或谱种/X/Y单位与当前谱不一致。");
      return candidate;
    });
    active.current?.abort();
    const operation = new AbortController(),
      scope = base.id;
    active.current = operation;
    const abort = () => operation.abort();
    if (signal?.aborted) operation.abort();
    else signal?.addEventListener("abort", abort, { once: true });
    setIDs(next);
    setResults([]);
    setBusy(jobs.length > 0);
    setError("");
    try {
      const output: ProcessedOverlay[] = [];
      // Bound memory: each spectrum is processed and reduced before starting the next worker.
      for (const job of jobs) {
        const result = await calculateSpectrum(
          job.spectrum,
          job.settings,
          operation.signal,
        );
        output.push({
          id: job.spectrum.id,
          title: job.spectrum.title,
          result: {
            processed: result.processed,
            discrete: result.discrete,
            settings: result.settings,
          },
          summary: spectralSummary(result),
        });
      }
      if (operation.signal.aborted || current.current !== scope)
        throw new DOMException("叠加已停止", "AbortError");
      if (active.current === operation) setResults(output);
      return output;
    } catch (error) {
      if (!operation.signal.aborted && active.current === operation)
        setError(messageOf(error));
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (active.current === operation) {
        active.current = null;
        setBusy(false);
      }
    }
  };
  return { ids, results, busy, error, select, stop };
}
