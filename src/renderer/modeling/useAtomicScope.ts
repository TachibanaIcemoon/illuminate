import { useCallback, useEffect, useRef } from "react";
import { cancelAtomic, runAtomic, type AtomicRequest } from "./engine";
import type { ChemicalDrawing } from "../chemistry/types";

/** A workbench owns its native requests; changing project/unmount releases the worker lock. */
export function useAtomicScope(projectID: string) {
  const pending = useRef(new Map<number, object>()),
    sequence = useRef(0);
  const perform = useCallback(
    async (request: AtomicRequest, signal?: AbortSignal) => {
      if (signal?.aborted) throw new DOMException("操作已停止", "AbortError");
      if (pending.current.size)
        throw Error("当前结构计算尚未结束，请等待或停止后再试。");
      const id = ++sequence.current,
        owner = {};
      pending.current.set(id, owner);
      const abort = () => {
        if (!pending.current.has(id)) return;
        pending.current.delete(id);
        cancelAtomic(owner);
      };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const response = await runAtomic(request, owner);
        if (signal?.aborted) throw new DOMException("操作已停止", "AbortError");
        return response;
      } finally {
        signal?.removeEventListener("abort", abort);
        pending.current.delete(id);
      }
    },
    [],
  );
  const cancel = useCallback(() => {
    if (!pending.current.size) return;
    const owners = [...pending.current.values()];
    pending.current.clear();
    owners.forEach(cancelAtomic);
  }, []);
  useEffect(() => cancel, [projectID, cancel]);
  const chemical = useCallback(
    (
      action: string,
      drawing?: ChemicalDrawing,
      extra: Record<string, unknown> = {},
      signal?: AbortSignal,
    ) =>
      perform(
        {
          operation: "chemistry",
          parameters: {
            action,
            drawing: drawing ? { ...drawing, originals: undefined } : undefined,
            ...extra,
          },
        },
        signal,
      ),
    [perform],
  );
  return { perform, chemical, cancel };
}
