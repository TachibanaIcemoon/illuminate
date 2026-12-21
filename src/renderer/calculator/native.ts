import type { CalculatorAPI, MathResult } from "../../shared/calculator/protocol";
import { sameJob } from "../../shared/calculator/protocol";
import { makeID } from "../scientific/types";
import type { Calculation } from "./document";
import type { Sheet } from "./evaluate";

export function nativeCalculator() {
  return typeof window !== "undefined" ? window.illuminate?.calculator : undefined;
}
export async function runNative(
  doc: Calculation,
  request: NonNullable<Sheet["request"]>,
  signal: AbortSignal,
  api: CalculatorAPI | undefined = nativeCalculator(),
): Promise<MathResult> {
  signal.throwIfAborted();
  if (!api) throw new Error("此运算需要桌面版的 Python 组件，普通计算和绘图仍可使用。");
  const job = {
    jobID: makeID(),
    projectID: doc.projectID,
    documentID: doc.id,
    revision: doc.revision,
    ...request,
  };
  const cancel = () => {
    void api.cancel(job.jobID).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const response = await api.compute(job);
    signal.throwIfAborted();
    if (!sameJob(job, response) || response.result.kind !== job.task.operation)
      throw new Error("计算页版本已改变，本次结果已丢弃。");
    return response.result;
  } catch (e) {
    signal.throwIfAborted();
    const message = e instanceof Error ? e.message : "计算未完成。";
    throw new Error(
      message.replace(/^Error invoking remote method ['"]calculator:compute['"]:\s*(?:Error:\s*)?/, ""),
    );
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
