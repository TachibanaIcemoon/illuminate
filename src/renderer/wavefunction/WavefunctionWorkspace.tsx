import { useWorkspaceShelf } from "../components/EdgePanels";
import { useEffect, useRef, useState } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import {
  fieldTitles,
  MAX_BYTES,
  unitTitles,
  type CubeOptions,
  type ElectronicVolume,
  type FieldKind,
  type ParsedElectronic,
  type PlaneSample,
  type WavefunctionEngineResult,
  type WavefunctionEngineStatus,
  type WavefunctionNativeAPI,
} from "../../shared/wavefunction";
import { downloadText } from "../utils/download";
import {
  downloadBytes,
  electronicSummary,
  runWavefunctionWorker,
  useWavefunctionDocuments,
  type WavefunctionDocument,
} from "./documents";
import { GaussianPanel, type GaussianControls } from "./GaussianPanel";
import { ReportPanel } from "./ReportPanel";
import { WavefunctionAI } from "./WavefunctionAI";
import { VolumeAnalysisPanel } from "./VolumeAnalysisPanel";
import { ElectronicSurfacePanel } from "./ElectronicSurfacePanel";
import { ElectronicPlanePanel } from "./ElectronicPlanePanel";
import "./wavefunction.css";
interface Props {
  projectID?: string;
  className?: string;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}
interface Stats {
  integral: number;
  squaredIntegral?: number;
  min: number;
  max: number;
  planes: PlaneSample[];
}
type Tab = "surface" | "slice" | "average" | "analysis" | "reports" | "ai";
export function WavefunctionWorkspace({
  projectID = "default-workspace",
  className = "",
  ai,
}: Props) {
  const shelf=useWorkspaceShelf("wavefunction");
  const native = (
    window.illuminate as
      | (IlluminateAPI & { wavefunction?: WavefunctionNativeAPI })
      | undefined
  )?.wavefunction;
  const store = useWavefunctionDocuments(projectID, native),
    { documents, selectedID, setSelectedID, error, setError } = store;
  const document = documents.find((d) => d.id === selectedID),
    volume =
      document?.parsed.type === "volume" ? document.parsed.volume : undefined,
    checkpoint =
      document?.parsed.type === "checkpoint"
        ? document.parsed.checkpoint
        : undefined;
  useWorkspaceResearchSource("wavefunction", document?.id, document?.title, "wavefunction");
  const [tab, setTab] = useState<Tab>("surface"),
    [field, setField] = useState(0);
  const [cubeKind, setCubeKind] = useState<FieldKind>("unknown"),
    [lengthUnit, setLengthUnit] = useState("auto"),
    [busy, setBusy] = useState(""),
    [engine, setEngine] = useState<WavefunctionEngineStatus>(),
    [stats, setStats] = useState<Stats>();
  const fileRef = useRef<HTMLInputElement>(null),
    operationToken = useRef(0);
  const selectedField = volume?.fields[field],
    filename =
      document?.title.replace(/\.(cube|cub|fchk|fch|gz)$/gi, "") ??
      "wavefunction";
  useEffect(() => {
    void native
      ?.status()
      .then(setEngine)
      .catch((e) => setError(String(e)));
  }, [native, setError]);
  useEffect(() => {
    operationToken.current++;
    setBusy("");
    setStats(undefined);
    setField(0);
  }, [selectedID, projectID]);

  useEffect(() => {
    if (!volume || !selectedField) return;
    const c = new AbortController();
    setStats(undefined);
    void runWavefunctionWorker<Stats>(
      { action: "analyze", volume, field, axis: 2 },
      c.signal,
    )
      .then((result) => {
        if (!c.signal.aborted) setStats(result);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(String(e));
      });
    return () => c.abort();
  }, [volume, field, selectedField, setError]);
  const guarded = async (label: string, action: () => Promise<void>) => {
    const token = ++operationToken.current;
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (e) {
      if (operationToken.current === token)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (operationToken.current === token) setBusy("");
    }
  };
  const importFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files),
      generation = store.scope.current.generation;
    void guarded("导入中", async () => {
      for (const file of list) {
        if (file.size > MAX_BYTES) throw new Error(file.name + "超过512MB。");
        if (store.scope.current.generation !== generation) return;
        const options: CubeOptions = {
          kind: cubeKind,
          lengthUnit:
            lengthUnit === "auto"
              ? undefined
              : (lengthUnit as "bohr" | "angstrom"),
        };
        const {parsed,bytes} = await store.work<{parsed:ParsedElectronic;bytes:Uint8Array}>({
          action: "parse-file",
          source: file,
          filename: file.name,
          options,
        });
        if (store.scope.current.generation !== generation) return;
        const d: WavefunctionDocument = {
          id: crypto.randomUUID(),
          title: file.name,
          updatedAt: Date.now(),
          original: { filename: file.name, bytes },
          parsed,
          results: [],
          aiMessages: [],
        };
        await store.save(d);
        if (store.scope.current.generation === generation) {
          setSelectedID(d.id);
          setTab(parsed.type === "checkpoint" ? "analysis" : "surface");
        }
      }
    });
  };
  const addVolume = async (
    v: ElectronicVolume,
    result?: WavefunctionEngineResult,
    generation = store.scope.current.generation,
  ) => {
    if (store.scope.current.generation !== generation) return;
    const d: WavefunctionDocument = {
      id: crypto.randomUUID(),
      title: v.source.filename || "计算网格",
      updatedAt: Date.now(),
      parsed: { type: "volume", volume: v },
      results: result ? [result] : [],
      aiMessages: [],
    };
    await store.save(d);
    if (store.scope.current.generation === generation) {
      setSelectedID(d.id);
      setTab("surface");
    }
  };
  const calculate = (controls: GaussianControls) => {
    if (!native || !document?.original || !checkpoint) return;
    const snapshot = document,
      generation = store.scope.current.generation;
    void guarded("波函数计算", async () => {
      const jobID = crypto.randomUUID();
      store.engineJob.current = jobID;
      try {
        const result = await native.calculate({
          jobID,
          bytes: snapshot.original!.bytes,
          filename: snapshot.original!.filename,
          expectedSHA256: checkpoint.source.sha256,
          ...controls,
        });
        if (store.scope.current.generation !== generation) return;
        await store.update(snapshot.id, (latest) => ({
          ...latest,
          updatedAt: Date.now(),
          results: [...latest.results, result],
        }));
        if (store.scope.current.generation !== generation) return;
        if (result.volumes.length) {
          const v = result.volumes[0];
          v.source.filename = filename + "-" + controls.operation + ".cube";
          await addVolume(v, result, generation);
        } else setTab("reports");
      } finally {
        if (store.engineJob.current === jobID)
          store.engineJob.current = undefined;
      }
    });
  };
  const combine = (
    operation: "add" | "difference",
    referenceFields: Record<string, number>,
    fragmentCheck: boolean,
  ) => {
    if (!volume) return;
    const generation = store.scope.current.generation;
    void guarded(operation === "add" ? "密度相加" : "密度差分", async () => {
      const refs = Object.entries(referenceFields).map(([id, field]) => ({
        volume: (
          documents.find((d) => d.id === id)!.parsed as {
            type: "volume";
            volume: ElectronicVolume;
          }
        ).volume,
        field,
      }));
      const result = await store.work<ElectronicVolume>({
        action: "combine",
        volume,
        field,
        references: refs,
        operation,
        validateFragments: operation === "difference" && fragmentCheck,
      });
      if (store.scope.current.generation !== generation) return;
      await addVolume(result);
    });
  };
  const runBader = (baderReference: string, zval: string) => {
    if (!native || !volume) return;
    const ref = documents.find((d) => d.id === baderReference);
    if (ref?.parsed.type !== "volume") {
      setError("请选择显式全电子参考（如AECCAR0+AECCAR2）。");
      return;
    }
    const referenceVolume = ref.parsed.volume,
      generation = store.scope.current.generation,
      snapshot = document!;
    void guarded("Bader分析", async () => {
      const jobID = crypto.randomUUID();
      store.engineJob.current = jobID;
      try {
        const result = await native.bader({
          jobID,
          charge: { ...volume, fields: [volume.fields[field]] },
          reference: {
            ...referenceVolume,
            fields: [referenceVolume.fields[0]],
          },
          zval: zval.trim()
            ? zval
                .trim()
                .split(/[,\s]+/)
                .map(Number)
            : undefined,
        });
        if (store.scope.current.generation !== generation) return;
        await store.update(snapshot.id, (latest) => ({
          ...latest,
          updatedAt: Date.now(),
          results: [...latest.results, result],
        }));
        if (store.scope.current.generation === generation) setTab("reports");
      } finally {
        if (store.engineJob.current === jobID)
          store.engineJob.current = undefined;
      }
    });
  };
  const exportData = (format: "cube" | "plane" | "slice") => {
    if (!volume) return;
    void guarded("导出中", async () => {
      const text = await store.work<string>({
        action: "export",
        volume,
        field,
        axis: 2,
        index: 0,
        format,
      });
      downloadText(
        filename + "-" + format + (format === "cube" ? ".cube" : ".csv"),
        text,
        format === "cube"
          ? "text/plain;charset=utf-8"
          : "text/csv;charset=utf-8",
      );
    });
  };
  const statusText = volume
    ? `${volume.dimensions.join(" × ")} · ${volume.periodic ? "周期" : "有限盒"} · ${volume.fields.length}场`
    : checkpoint
      ? `${checkpoint.atoms.length}原子 · ${checkpoint.basisFunctions}基函数`
      : "";
  return (
    <section className={"wavefunction-workspace " + className}>
      <header className="wf-header">
        <div>
          <h2>波函数分析</h2>
          <span>{statusText}</span>
        </div>
        <div className="wf-row">
          <button
            className="button"
            onClick={() => fileRef.current?.click()}
            disabled={!!busy}
          >
            导入文件
          </button>
          {document?.original && (
            <button
              className="button"
              onClick={() =>
                downloadBytes(
                  document.original!.filename,
                  document.original!.bytes,
                )
              }
            >
              导出原件
            </button>
          )}
          {busy && (
            <button
              className="button"
              onClick={() => {
                operationToken.current++;
                store.cancel();
                setBusy("");
              }}
            >
              停止
            </button>
          )}
        </div>
      </header>
      <input
        hidden
        type="file"
        ref={fileRef}
        multiple
        onChange={(e) => {
          importFiles(e.target.files);
          e.target.value = "";
        }}
        aria-label="导入电子结构文件"
      />
      {error && (
        <div className="wf-error" role="alert">
          {error}
          <button
            className="icon-button"
            aria-label="关闭错误"
            onClick={() => setError("")}
          >
            ×
          </button>
        </div>
      )}
      <div className="wf-content" data-floating-list={shelf.floating}>
        {shelf.render(<aside className="wf-library">
          <h3>项目资料</h3>
          <div className="wf-import-options">
            <label>
              Cube物理量
              <select
                value={cubeKind}
                onChange={(e) => setCubeKind(e.target.value as FieldKind)}
              >
                {Object.entries(fieldTitles).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Cube长度单位
              <select
                value={lengthUnit}
                onChange={(e) => setLengthUnit(e.target.value)}
              >
                <option value="auto">正计数按Bohr；负计数须确认</option>
                <option value="bohr">明确指定Bohr</option>
                <option value="angstrom">明确指定Å</option>
              </select>
            </label>
            <p>所选物理量按Cube原子单位转换。未知标量保持原值。</p>
          </div>
          <div className="wf-documents">
            {documents.map((d) => (
              <button
                key={d.id}
                data-active={d.id === selectedID}
                onClick={() => {
                  store.cancel();
                  setSelectedID(d.id);
                  shelf.dismiss?.();
                }}
              >
                <strong>{d.title}</strong>
                <span>
                  {d.parsed.type === "checkpoint"
                    ? "FCHK波函数"
                    : d.parsed.volume.fields.map((f) => f.title).join(" · ")}
                </span>
              </button>
            ))}
          </div>
          {!documents.length && (
            <p className="wf-hint">
              {store.loading
                ? "读取项目资料…"
                : "支持Cube多场、CHGCAR/CHG、ELFCAR、LOCPOT、PARCHG、AECCAR0/1/2、FCHK及gzip压缩。"}
            </p>
          )}
          {document && (
            <button
              className="button danger-button"
              disabled={!!busy}
              onClick={() =>
                void guarded("删除中", () => store.remove(document.id))
              }
            >
              删除当前资料
            </button>
          )}
        </aside>)}
        <main className="wf-main">
          {!document ? (
            <div className="wf-empty">
              <h3>导入电子结构文件</h3>
              <p>
                查看三维等值面、切片和平面平均，计算电子密度差分与显式功函数。
              </p>
              <button
                className="button primary"
                onClick={() => fileRef.current?.click()}
              >
                选择文件
              </button>
            </div>
          ) : (
            <>
              <nav className="wf-tabs">
                {(
                  [
                    ["surface", "三维视图"],
                    ["slice", "切片"],
                    ["average", "平面平均"],
                    ["analysis", "分析"],
                    ["reports", "计算记录"],
                    ["ai", "AI助手"],
                  ] as [Tab, string][]
                ).map(([t, title]) => (
                  <button
                    key={t}
                    data-active={tab === t}
                    disabled={["slice", "average"].includes(t) && !volume}
                    onClick={() => setTab(t)}
                  >
                    {title}
                  </button>
                ))}
              </nav>
              <div className="wf-document-title">
                <strong title={document.title}>{document.title}</strong>
                {volume && (
                  <label>
                    标量场
                    <select
                      value={field}
                      onChange={(e) => {
                        setField(Number(e.target.value));
                      }}
                    >
                      {volume.fields.map((f, i) => (
                        <option key={f.id} value={i}>
                          {f.title} · {unitTitles[f.unit]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {tab === "surface" && (
                <ElectronicSurfacePanel
                  key={document.id + field}
                  volume={volume}
                  atoms={checkpoint?.atoms}
                  field={field}
                  report={document.results.at(-1)?.report}
                  filename={filename}
                  busy={!!busy}
                  onExportCube={() => exportData("cube")}
                  stats={stats}
                />
              )}
              {volume &&
                selectedField &&
                (tab === "slice" || tab === "average") && (
                  <ElectronicPlanePanel
                    key={document.id + field}
                    volume={volume}
                    field={field}
                    filename={filename}
                    mode={tab}
                    onError={setError}
                  />
                )}
              {tab === "analysis" && (
                <div className="wf-scroll">
                  {checkpoint && (
                    <GaussianPanel
                      key={document.id}
                      checkpoint={checkpoint}
                      engine={engine}
                      busy={!!busy}
                      onRun={calculate}
                      onConfigure={() =>
                        void guarded("配置引擎", async () => {
                          if (!native)
                            throw new Error(
                              "当前浏览器没有Windows计算服务，请使用桌面程序。",
                            );
                          setEngine(await native.configure("multiwfn"));
                        })
                      }
                    />
                  )}{" "}
                  {volume && selectedField && (
                    <VolumeAnalysisPanel
                      key={document.id}
                      volume={volume}
                      field={field}
                      stats={stats}
                      documents={documents}
                      currentID={document.id}
                      busy={!!busy}
                      engine={engine}
                      onCombine={combine}
                      onBader={runBader}
                      onConfigure={() =>
                        void guarded("配置Bader", async () => {
                          if (!native)
                            throw new Error("请使用Windows桌面程序。");
                          setEngine(await native.configure("bader"));
                        })
                      }
                    />
                  )}
                  <details className="wf-panel">
                    <summary>文件来源与转换</summary>
                    <pre>{electronicSummary(document)}</pre>
                  </details>
                </div>
              )}
              {tab === "reports" && (
                <div className="wf-scroll">
                  <ReportPanel key={document.id} results={document.results} />
                </div>
              )}
              {tab === "ai" && (
                <div className="wf-scroll">
                  <WavefunctionAI
                    document={document}
                    projectID={projectID}
                    ai={ai ?? window.illuminate?.ai}
                    save={(record) =>
                      store.update(record.id, (latest) => ({
                        ...latest,
                        updatedAt: record.updatedAt,
                        aiMessages: record.aiMessages,
                      }))
                    }
                    checkpoint={checkpoint}
                    onCalculate={checkpoint ? calculate : undefined}
                  />
                </div>
              )}
              {(document.parsed.type === "volume"
                ? document.parsed.volume.source.warnings
                : document.parsed.checkpoint.source.warnings
              ).length > 0 && (
                <details className="wf-warnings">
                  <summary>
                    输入说明（
                    {
                      (document.parsed.type === "volume"
                        ? document.parsed.volume.source.warnings
                        : document.parsed.checkpoint.source.warnings
                      ).length
                    }
                    ）
                  </summary>
                  {(document.parsed.type === "volume"
                    ? document.parsed.volume.source.warnings
                    : document.parsed.checkpoint.source.warnings
                  ).map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                </details>
              )}
            </>
          )}
        </main>
      </div>
      {busy && (
        <div className="wf-status" role="status">
          {busy}…
        </div>
      )}
    </section>
  );
}
