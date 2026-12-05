import { useCallback, useEffect, useRef, useState } from "react";
import type { AIGenerateMessage } from "../../shared/ipc";
import type {
  ParsedElectronic,
  WavefunctionEngineResult,
  WavefunctionNativeAPI,
} from "../../shared/wavefunction";
import {
  deleteDocument,
  listDocuments,
  saveDocument,
} from "../workbench/persistence";
import type { WorkerRequest } from "./worker";
export interface WavefunctionDocument {
  id: string;
  title: string;
  updatedAt: number;
  original?: { filename: string; bytes: Uint8Array };
  parsed: ParsedElectronic;
  results: WavefunctionEngineResult[];
  aiMessages: AIGenerateMessage[];
}
export function runWavefunctionWorker<T>(
  request: WorkerRequest,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(new Error("操作已取消。"));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (
      event: MessageEvent<{ ok: boolean; result: T; error?: string }>,
    ) => {
      finish();
      event.data.ok
        ? resolve(event.data.result)
        : reject(new Error(event.data.error));
    };
    worker.onerror = (e) => {
      finish();
      reject(new Error(e.message || "网格计算失败。"));
    };
    worker.postMessage(request);
  });
}
export function useWavefunctionDocuments(
  projectID: string,
  native?: WavefunctionNativeAPI,
) {
  const [documents, setDocuments] = useState<WavefunctionDocument[]>([]),
    [selectedID, setSelectedID] = useState(""),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const scope = useRef({ projectID, generation: 0 }),
    records = useRef(new Map<string, WavefunctionDocument>()),
    updates = useRef<Promise<void>>(Promise.resolve()),
    controllers = useRef(new Set<AbortController>()),
    engineJob = useRef<string | undefined>(undefined);
  const cancel = useCallback(() => {
    controllers.current.forEach((c) => c.abort());
    controllers.current.clear();
    const job = engineJob.current;
    if (job) void native?.cancel(job).catch(() => {});
    engineJob.current = undefined;
  }, [native]);
  useEffect(() => {
    const generation = ++scope.current.generation;
    scope.current.projectID = projectID;
    cancel();
    records.current.clear();
    setDocuments([]);
    setSelectedID("");
    setError("");
    setLoading(true);
    void listDocuments<WavefunctionDocument>("wavefunction", projectID)
      .then((loaded) => {
        if (scope.current.generation === generation) {
          records.current = new Map(loaded.map((d) => [d.id, d]));
          setDocuments(loaded);
          setSelectedID(loaded[0]?.id ?? "");
        }
      })
      .catch((e) => {
        if (scope.current.generation === generation) setError(String(e));
      })
      .finally(() => {
        if (scope.current.generation === generation) setLoading(false);
      });
    return () => {
      scope.current.generation++;
      cancel();
    };
  }, [projectID, cancel]);
  useEffect(() => {
    const open = (event: Event) => {
      const d = (
        event as CustomEvent<{
          namespace: string;
          id: string;
          projectID?: string;
        }>
      ).detail;
      if (
        d?.namespace === "wavefunction" &&
        (d.projectID ?? "default-workspace") === projectID
      )
        setSelectedID(d.id);
    };
    window.addEventListener("illuminate:open-workspace-document", open);
    return () =>
      window.removeEventListener("illuminate:open-workspace-document", open);
  }, [projectID]);
  const save = useCallback(async (record: WavefunctionDocument) => {
    const current = { ...scope.current };
    await saveDocument("wavefunction", current.projectID, record);
    if (current.generation !== scope.current.generation) return;
    records.current.set(record.id, record);
    setDocuments((previous) => [
      record,
      ...previous.filter((d) => d.id !== record.id),
    ]);
  }, []);
  const update = useCallback(
    (
      id: string,
      transform: (record: WavefunctionDocument) => WavefunctionDocument,
    ): Promise<void> => {
      const current = { ...scope.current };
      const task = updates.current
        .catch(() => {})
        .then(async () => {
          if (current.generation !== scope.current.generation) return;
          const latest = records.current.get(id);
          if (!latest)
            throw new Error("资料已删除或工作区已改变，未写入过期结果。");
          const next = transform(latest);
          await saveDocument("wavefunction", current.projectID, next);
          if (current.generation !== scope.current.generation) return;
          records.current.set(id, next);
          setDocuments(
            [...records.current.values()].sort(
              (a, b) => b.updatedAt - a.updatedAt,
            ),
          );
        });
      updates.current = task;
      return task;
    },
    [],
  );
  const remove = useCallback((id: string): Promise<void> => {
    const current = { ...scope.current };
    const task = updates.current
      .catch(() => {})
      .then(async () => {
        if (current.generation !== scope.current.generation) return;
        await deleteDocument("wavefunction", current.projectID, id);
        if (current.generation !== scope.current.generation) return;
        records.current.delete(id);
        setDocuments((previous) => previous.filter((d) => d.id !== id));
        setSelectedID((previous) => (previous === id ? "" : previous));
      });
    updates.current = task;
    return task;
  }, []);
  const work = useCallback(async <T>(request: WorkerRequest): Promise<T> => {
    const c = new AbortController();
    controllers.current.add(c);
    try {
      return await runWavefunctionWorker<T>(request, c.signal);
    } finally {
      controllers.current.delete(c);
    }
  }, []);
  return {
    documents,
    selectedID,
    setSelectedID,
    error,
    setError,
    loading,
    save,
    update,
    remove,
    work,
    cancel,
    scope,
    engineJob,
  };
}
export function downloadBytes(
  filename: string,
  bytes: Uint8Array,
  type = "application/octet-stream",
) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function downloadPNG(filename: string, url?: string) {
  if (!url) return;
  const a = document.createElement("a");
  a.download = filename + ".png";
  a.href = url;
  a.click();
}
export function electronicSummary(document: WavefunctionDocument): string {
  const p = document.parsed,
    source = p.type === "volume" ? p.volume.source : p.checkpoint.source;
  let summary = `来源：${document.title}\n解析文本/派生数据SHA256：${source.sha256}\n${source.compressedSHA256 ? "压缩原件SHA256：" + source.compressedSHA256 + "\n" : ""}格式：${source.format}\n`;
  if (p.type === "volume") {
    const v = p.volume;
    summary += `原子：${v.atoms.length}\n网格：${v.dimensions.join(" × ")}；${v.periodic ? "周期（每体素采样）" : "有限盒（梯形积分）"}\n原点Å：${v.origin}\n步长Å：${v.steps.map((s) => s.join(",")).join("; ")}\n场：${v.fields.map((f) => `${f.title} (${f.kind}, ${f.unit})`).join("; ")}\n`;
  } else {
    const c = p.checkpoint;
    summary += `方法/基组：${c.method}/${c.basis}\n原子：${c.atoms.length}；体系净电荷：${c.charge} e；多重度：${c.multiplicity}\n总/α/β电子：${c.electrons}/${c.alphaElectrons}/${c.betaElectrons}\n基函数：${c.basisFunctions}；α/β轨道：${c.alphaEnergies.length}/${c.betaEnergies.length}\n总能量：${c.totalEnergy ?? "未提供"} Hartree\n密度矩阵：${c.densityMatrices.join(", ") || "未提供"}\n`;
  }
  summary += `转换：${source.transformations.join("; ")}\n警告：${source.warnings.join("; ")}\n`;
  for (const r of document.results.slice(-3))
    summary += `已计算结果：${r.report?.title ?? JSON.stringify(r.manifest.parameters)}; ${r.manifest.engine} ${r.manifest.version}\n${r.report ? JSON.stringify({ columns: r.report.columns, rows: r.report.rows.slice(0, 100), summary: r.report.summary, warnings: r.report.warnings }) : ""}\n`;
  return summary;
}
