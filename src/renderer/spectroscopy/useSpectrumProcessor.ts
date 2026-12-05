import { useEffect, useRef, useState } from "react";
import { messageOf } from "../scientific/types";
import { calculateSpectrum } from "./calculateSpectrum";
import type { SpectralResult, SpectralSettings, Spectrum } from "./types";

export function useSpectrumProcessor(spectrum?: Spectrum) {
  const [state, setState] = useState<{
    id?: string;
    result?: SpectralResult;
    busy: boolean;
    issue: string;
  }>({ busy: false, issue: "" });
  const liveID = useRef(spectrum?.id);
  liveID.current = spectrum?.id;
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [spectrum?.id],
  );
  const stop = () => {
    controller.current?.abort();
    controller.current = null;
    setState((current) => ({ ...current, busy: false }));
  };
  const run = async (
    source: Spectrum,
    settings: SpectralSettings,
    signal?: AbortSignal,
  ) => {
    controller.current?.abort();
    const operation = new AbortController();
    controller.current = operation;
    const abort = () => operation.abort();
    if (signal?.aborted) operation.abort();
    else signal?.addEventListener("abort", abort, { once: true });
    setState((current) => ({
      id: source.id,
      result: current.id === source.id ? current.result : undefined,
      busy: true,
      issue: "",
    }));
    try {
      const result = await calculateSpectrum(
        source,
        settings,
        operation.signal,
      );
      if (operation.signal.aborted || liveID.current !== source.id)
        throw new DOMException("来源已切换", "AbortError");
      if (controller.current === operation)
        setState({ id: source.id, result, busy: false, issue: "" });
      return result;
    } catch (error) {
      if (controller.current === operation && liveID.current === source.id) {
        setState((current) => ({
          ...current,
          busy: false,
          issue: operation.signal.aborted ? "" : messageOf(error),
        }));
      }
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (controller.current === operation) controller.current = null;
    }
  };
  return {
    result: state.id === spectrum?.id ? state.result : undefined,
    busy: state.id === spectrum?.id && state.busy,
    issue: state.id === spectrum?.id ? state.issue : "",
    run,
    stop,
  };
}
