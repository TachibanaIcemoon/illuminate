import type { ChemicalDrawing } from "../chemistry/types";
import type { AtomicStructure } from "./types";
export interface AtomicRequest {
  operation: string;
  parameters?: Record<string, unknown>;
  structure?: unknown;
  format?: string;
  content?: string;
}
export interface AtomicResponse {
  structure?: AtomicStructure;
  drawing?: ChemicalDrawing;
  text?: string;
  report?: Record<string, string>;
  warnings?: string[];
  error?: string;
}
export interface AtomicCapabilities {
  available: boolean;
  python?: string;
  modules: Record<string, boolean>;
  message?: string;
}
interface AtomicAPI {
  perform(request: AtomicRequest): Promise<Record<string, unknown>>;
  capabilities(): Promise<AtomicCapabilities>;
  cancel(): Promise<unknown>;
}
export const atomicAPI = (): AtomicAPI | undefined =>
  (window.illuminate as unknown as { atomic?: AtomicAPI })?.atomic;
let activeOwner: object | undefined;
/** Only the renderer request that owns the worker may cancel it. */
export function cancelAtomic(owner: object) {
  if (activeOwner !== owner) return;
  activeOwner = undefined;
  void atomicAPI()
    ?.cancel()
    .catch(() => undefined);
}
export async function runAtomic(request: AtomicRequest, owner: object = {}, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const api = atomicAPI();
  if (!api)
    throw Error(
      "当前浏览器没有本地化学引擎。请在illuminate桌面程序中使用此操作。",
    );
  if (activeOwner) throw Error("已有结构计算正在运行，请等待或停止后再试。");
  activeOwner = owner;
  const abort = () => cancelAtomic(owner);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = (await api.perform(request)) as unknown as AtomicResponse;
    signal?.throwIfAborted();
    if (response.error) throw Error(response.error);
    return response;
  } finally {
    signal?.removeEventListener("abort", abort);
    if (activeOwner === owner) activeOwner = undefined;
  }
}
export function chemicalRequest(
  action: string,
  drawing?: ChemicalDrawing,
  extra: Record<string, unknown> = {},
  signal?: AbortSignal,
) {
  const clean = drawing ? { ...drawing, originals: undefined } : undefined;
  return runAtomic({
    operation: "chemistry",
    parameters: { action, drawing: clean, ...extra },
  }, {}, signal);
}
