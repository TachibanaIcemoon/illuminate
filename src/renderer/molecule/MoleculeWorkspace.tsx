import { useWorkspaceShelf } from "../components/EdgePanels";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import { Icon } from "../components/Icon";
import { MoleculeScene, type MoleculeSceneHandle } from "./MoleculeScene";
import { TrajectoryPlayback } from "./TrajectoryPlayback";
import { ProjectLibrary } from "./ProjectLibrary";
import { MoleculeAnalysisPanel } from "./MoleculeAnalysisPanel";
import { restoreMoleculeAnalysisState, type MoleculeAnalysisState } from "./analysis/state";
import { atomicNumber } from "./elements";
import { makeSceneFrame } from "./trajectoryView";
import { connectTrajectory } from "./trajectoryCommands";
import { DEFAULT_PROJECT_ID } from "../projects/types";
import { MoleculeDisplayControls, displayTabs, type DisplayTab } from "./MoleculeDisplayControls";
import {
  restoreMoleculeDisplay,
  applyTypeMapping,
  atomInFrame,
  type MoleculeDisplaySettings,
} from "./moleculeView";
import { minimumImageDistance } from "./cellMath";
import { moleculeToXyz } from "./exports";
import { DEFAULT_LAMMPS_OPTIONS, type LAMMPSImportOptions } from "./lammps";
import { useMoleculeProjects } from "./useMoleculeProjects";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { lengthUnitLabel, distanceBetween, type MoleculeDataset } from "./types";
import type { MoleculeProjectMetadata, MoleculeProjectStore, MoleculeProjectSavedState } from "./projectStore";
import { defaultMoleculeProjectStore } from "./projectStore";
import { scopedMoleculeProjectStore } from "./scopedProjectStore";
import "./molecule.css";
import "./trajectory.css";

export interface MoleculeWorkspaceProps {
  projectID?: string;
  documentRequest?: { id: string; projectID: string; token: number };
  className?: string;
  initialDataset?: MoleculeDataset | null;
  onDatasetChange?(dataset: MoleculeDataset): void;
  projectStore?: MoleculeProjectStore;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}
interface ProjectSession extends Record<string, unknown> {
  schemaVersion: 1;
  frameIndex: number;
  fps: number;
  selectedSerials: number[];
  display: MoleculeDisplaySettings;
  analysis: MoleculeAnalysisState;
  tab: DisplayTab;
}
function restoreSession(value: MoleculeProjectSavedState | undefined, dataset: MoleculeDataset): ProjectSession {
  const saved = value ?? {};
  const selected = Array.isArray(saved.selectedSerials)
    ? saved.selectedSerials
        .filter(
          (serial): serial is number =>
            typeof serial === "number" && dataset.atoms.some((atom) => atom.serial === serial),
        )
        .slice(0, 8)
    : [];
  const restored = restoreMoleculeDisplay(saved.display);
  restored.trackedSerials = restored.trackedSerials.filter((id) => dataset.atoms.some((a) => a.serial === id));
  return {
    schemaVersion: 1,
    frameIndex:
      typeof saved.frameIndex === "number" && Number.isFinite(saved.frameIndex)
        ? Math.max(0, Math.min(dataset.frames.length - 1, Math.floor(saved.frameIndex)))
        : 0,
    fps: typeof saved.fps === "number" && Number.isFinite(saved.fps) ? Math.min(60, Math.max(1, saved.fps)) : 15,
    selectedSerials: selected,
    display: restored,
    analysis: restoreMoleculeAnalysisState(saved.analysis),
    tab:
      typeof saved.tab === "string" && Object.hasOwn(displayTabs, saved.tab)
        ? (saved.tab as DisplayTab)
        : "appearance",
  };
}
function download(contents: Blob | string, filename: string, mime = "text/plain;charset=utf-8") {
  const url =
    typeof contents === "string" && contents.startsWith("data:image/")
      ? contents
      : URL.createObjectURL(contents instanceof Blob ? contents : new Blob([contents], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 1000);
}
interface ProjectViewHandle {
  flush(): Promise<void>;
  setWritable(value: boolean): void;
}
interface ProjectViewProps {
  dataset: MoleculeDataset;
  metadata: MoleculeProjectMetadata;
  initialState?: MoleculeProjectSavedState;
  store: MoleculeProjectStore;
  ai?: MoleculeWorkspaceProps["ai"];
  disabled?: boolean;
  onError(message: string): void;
  ref?: Ref<ProjectViewHandle>;
}
function MoleculeProjectView({
  dataset: rawDataset,
  metadata,
  initialState,
  store,
  ai,
  disabled = false,
  onError,
  ref,
}: ProjectViewProps) {
  const [session, setSession] = useState(() => restoreSession(initialState, rawDataset));
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (disabled) setPlaying(false);
  }, [disabled]);
  const scene = useRef<MoleculeSceneHandle>(null);
  const latest = useRef(session),
    dirty = useRef(false),
    queue = useRef(Promise.resolve()),
    writable = useRef(true);
  useEffect(() => {
    latest.current = session;
    dirty.current = true;
  }, [session]);
  const flush = useCallback(async () => {
    if (!writable.current || metadata.id === "initial") return;
    if (dirty.current) {
      dirty.current = false;
      const snapshot = latest.current;
      queue.current = queue.current
        .catch(() => undefined)
        .then(() => store.saveProjectState(metadata.id, snapshot, metadata.revision));
    }
    try {
      await queue.current;
    } catch (error) {
      dirty.current = true;
      throw error;
    }
  }, [store, metadata.id, metadata.revision]);
  useImperativeHandle(
    ref,
    () => ({
      flush,
      setWritable(value) {
        writable.current = value;
      },
    }),
    [flush],
  );
  useEffect(() => {
    const timer = setTimeout(() => {
      void flush().catch((error) => onError(String(error)));
    }, 650);
    return () => clearTimeout(timer);
  }, [session, flush, onError]);
  useEffect(
    () => () => {
      void flush().catch((error) => onError(String(error)));
    },
    [flush, onError],
  );
  const dataset = useMemo(
    () => applyTypeMapping(rawDataset, session.display.typeMapping),
    [rawDataset, session.display.typeMapping],
  );
  const frame = dataset.frames[session.frameIndex];
  const geometry = useMemo(
    () => makeSceneFrame(dataset, session.frameIndex, session.display),
    [dataset, session.frameIndex, session.display],
  );
  const indices = geometry.indices;
  const selectedIndices = useMemo(
    () =>
      session.selectedSerials
        .map((serial) => dataset.atoms.findIndex((a) => a.serial === serial))
        .filter((i) => i >= 0),
    [dataset, session.selectedSerials],
  );
  const setFrame = useCallback(
    (index: number) => {
      setPlaying(false);
      setSession((current) => ({
        ...current,
        frameIndex: Math.max(0, Math.min(dataset.frames.length - 1, Math.floor(index))),
      }));
    },
    [dataset.frames.length],
  );
  useEffect(() => {
    if (!playing || dataset.frames.length < 2) return;
    const timer = setInterval(
      () =>
        setSession((current) => ({
          ...current,
          frameIndex: (current.frameIndex + 1) % dataset.frames.length,
        })),
      1000 / session.fps,
    );
    return () => clearInterval(timer);
  }, [playing, dataset.frames.length, session.fps]);
  const changeDisplay = useCallback(
    (patch: Partial<MoleculeDisplaySettings>) =>
      setSession((current) => ({
        ...current,
        display: { ...current.display, ...patch },
        analysis:
          patch.typeMapping !== undefined && patch.typeMapping !== current.display.typeMapping
            ? {
                ...current.analysis,
                cvSeries: [],
                metrics: [],
                report: undefined,
              }
            : (patch.filter !== undefined && patch.filter !== current.display.filter) ||
                (patch.query !== undefined && patch.query !== current.display.query) ||
                (patch.style !== undefined && patch.style !== current.display.style)
              ? { ...current.analysis, metrics: [] }
              : current.analysis,
      })),
    [],
  );
  const atomPick = useCallback(
    (index: number, additive?: boolean) => {
      const serial = dataset.atoms[index].serial;
      setSession((current) => {
        if (current.display.tracking) {
          const tracked = current.display.trackedSerials;
          if (!tracked.includes(serial) && tracked.length >= 8) return current;
          return {
            ...current,
            display: {
              ...current.display,
              trackedSerials: tracked.includes(serial)
                ? tracked.filter((value) => value !== serial)
                : [...tracked, serial],
            },
          };
        }
        const selected = current.selectedSerials;
        const next = additive
          ? selected.includes(serial)
            ? selected.filter((value) => value !== serial)
            : [...selected.slice(-7), serial]
          : selected.length === 1 && selected[0] === serial
            ? []
            : [serial];
        return { ...current, selectedSerials: next };
      });
    },
    [dataset],
  );
  const unit = lengthUnitLabel(dataset);
  const stem = metadata.title.replace(/[^\p{L}\p{N}._-]+/gu, "-") || "molecule";
  const selectedDistance =
    selectedIndices.length === 2
      ? frame.cell && session.display.wrap
        ? minimumImageDistance(
            frame.cell,
            frame.positions[selectedIndices[0]],
            frame.positions[selectedIndices[1]],
          )
        : distanceBetween(frame.positions[selectedIndices[0]], frame.positions[selectedIndices[1]])
      : undefined;
  const runExport = (frames: number[], atoms?: number[]) => {
    try {
      if (atoms && !atoms.length) throw new Error("当前筛选没有原子可导出。");
      download(
        moleculeToXyz(dataset, frames, atoms),
        `${stem}-${frames.length === 1 ? "frame" : "trajectory"}.xyz`,
        "chemical/x-xyz;charset=utf-8",
      );
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };
  const [panelOpen, setPanelOpen] = useState<boolean>();
  useLayoutEffect(() => {
    if (disabled) return;
    return connectTrajectory(metadata.workspaceProjectID ?? DEFAULT_PROJECT_ID, metadata.id, {
      dataset,
      frameIndex: session.frameIndex,
      display: session.display,
      selectedSerials: session.selectedSerials,
      apply: ({ frameIndex, display, selectedSerials }) => {
        setPlaying(false);
        changeDisplay(display);
        setSession((current) => ({ ...current, frameIndex, selectedSerials }));
      },
    });
  }, [
    disabled,
    metadata.id,
    metadata.workspaceProjectID,
    dataset,
    session.frameIndex,
    session.display,
    session.selectedSerials,
    changeDisplay,
  ]);
  const [wide, setWide] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const showPanel = panelOpen ?? wide;
  useEffect(() => {
    if (!shell.current) return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 710));
    observer.observe(shell.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [session.tab]);
  const showTab = (tab: DisplayTab) => {
    setSession((current) => ({ ...current, tab }));
    setPanelOpen(true);
  };
  function selectIDs(ids: number[]) {
    setSession((current) => ({ ...current, selectedSerials: ids }));
  }
  function centerID(id: number) {
    const index = dataset.atoms.findIndex((atom) => atom.serial === id);
    if (index >= 0) scene.current?.centerOn(index);
  }
  function tracksCSV() {
    const lines = ["frame,timestep,atom_id,x,y,z,length_unit"];
    const tracked = dataset.atoms.filter((a) => session.display.trackedSerials.includes(a.serial));
    dataset.frames.forEach((entry, i) => {
      for (const atom of tracked)
        lines.push([i + 1, entry.timestep ?? "", atom.serial, ...entry.positions[atom.index], unit].join(","));
    });
    download("\uFEFF" + lines.join("\r\n"), stem + "-tracks.csv", "text/csv;charset=utf-8");
  }
  const takePicture = () => {
    const png = scene.current?.capturePNG();
    if (png) download(png, stem + "-frame-" + (session.frameIndex + 1) + ".png");
  };
  const tabKeys: DisplayTab[] = [
    "track",
    "labels",
    "appearance",
    "bonds",
    "period",
    "analysis",
    "assistant",
    "files",
  ];
  const specialized = session.tab === "analysis" || session.tab === "assistant";
  const viewOnly = session.tab === "files" || specialized;
  const activeIds = session.selectedSerials;
  const combinedTracking = [...new Set([...session.display.trackedSerials, ...activeIds])];
  const visibleCount = indices.length * geometry.shifts.length;
  return (
    <div ref={shell} className="molecule-workspace__body trajectory-studio" inert={disabled}>
      <div className="traj-top" role="toolbar" aria-label="轨迹工具">
        <div className="traj-tabs">
          {tabKeys.map((key) => (
            <button
              type="button"
              key={key}
              data-panel={key}
              aria-pressed={showPanel && session.tab === key}
              aria-controls="trajectory-panel"
              onClick={() => (showPanel && session.tab === key ? setPanelOpen(false) : showTab(key))}
            >
              {displayTabs[key]}
              {key === "track" && session.display.trackedSerials.length > 0 && (
                <b>{session.display.trackedSerials.length}</b>
              )}
            </button>
          ))}
        </div>
        <div className="traj-utilities">
          <button type="button" title="复位视角" aria-label="复位视角" onClick={() => scene.current?.resetView()}>
            <Icon name="refresh" size={15} />
          </button>
          <button type="button" title="保存带标注的 PNG" aria-label="导出三维图 PNG" onClick={takePicture}>
            <Icon name="import" size={16} />
          </button>
        </div>
      </div>
      <div className="traj-main">
        <div className="molecule-workspace__stage">
          <div className="traj-filter">
            <select
              aria-label="原子筛选"
              value={session.display.filter}
              onChange={(e) => changeDisplay({ filter: e.target.value as MoleculeDisplaySettings["filter"] })}
            >
              <option value="all">全部原子</option>
              <option value="heavy">非氢原子</option>
              <option value="protein">蛋白质</option>
              <option value="backbone">蛋白骨架</option>
              <option value="water">水分子</option>
            </select>
            <input
              type="search"
              aria-label="搜索原子、残基或链"
              placeholder="筛选 ID、类型、残基或链"
              value={session.display.query}
              onChange={(event) => changeDisplay({ query: event.target.value })}
            />
            <div className="traj-axes" aria-label="观察方向">
              {(["X", "Y", "Z", "iso"] as const).map((axis) => (
                <button
                  type="button"
                  key={axis}
                  title={axis === "iso" ? "斜视" : "沿 " + axis + " 轴观察"}
                  onClick={() => scene.current?.resetView(axis)}
                >
                  {axis === "iso" ? "斜视" : axis}
                </button>
              ))}
              {frame.cell && (
                <button title="适合完整晶胞" onClick={() => scene.current?.resetView("iso", true)}>
                  全胞
                </button>
              )}
            </div>
          </div>
          <MoleculeScene
            ref={scene}
            dataset={dataset}
            frameIndex={session.frameIndex}
            selectedIndices={selectedIndices}
            onStep={(delta) => setFrame(session.frameIndex + delta)}
            onTogglePlay={() => {
              if (dataset.frames.length > 1) setPlaying((p) => !p);
            }}
            geometry={geometry}
            display={session.display}
            onAtomPick={atomPick}
            className="molecule-workspace__canvas"
          />
          <div className="traj-floats">
            {geometry.warning && (
              <div className="traj-warning" role="alert">
                {geometry.warning}
              </div>
            )}
            {session.display.tracking && (
              <button className="traj-pin" onClick={() => changeDisplay({ tracking: false })}>
                {session.display.trackedSerials.length >= 8 ? "追踪已满 · 点选原子移除" : "点选追踪中 · 再点移除"}
                　×
              </button>
            )}
            {!indices.length ? (
              <button
                className="traj-pin"
                onClick={() => changeDisplay({ style: "ball-and-stick", filter: "all", query: "" })}
              >
                没有匹配的原子 · 清除筛选
              </button>
            ) : (
              activeIds.length > 0 && (
                <div className="traj-picked">
                  <button onClick={() => showTab("track")}>
                    {activeIds.map((v) => "#" + v).join(" · ")}
                    {selectedDistance !== undefined && (
                      <strong>
                        　{selectedDistance.toFixed(3)} {unit}
                      </strong>
                    )}
                  </button>
                  <button
                    disabled={combinedTracking.length > 8}
                    onClick={() => changeDisplay({ trackedSerials: combinedTracking, showTrails: true })}
                    title={combinedTracking.length > 8 ? "最多追踪 8 个原子" : "追踪选中原子"}
                  >
                    追踪
                  </button>
                  <button onClick={() => selectIDs([])} aria-label="取消选择">
                    ×
                  </button>
                </div>
              )
            )}
          </div>
          <TrajectoryPlayback
            frame={session.frameIndex}
            total={dataset.frames.length}
            playing={playing}
            fps={session.fps}
            onFrame={setFrame}
            onToggle={() => setPlaying((value) => !value)}
            onSpeed={(fps) => setSession((current) => ({ ...current, fps }))}
          />

          <div className="molecule-workspace__frame-status">
            <span>
              {frame.timestep !== undefined ? "步数 " + frame.timestep.toLocaleString("zh-CN") : frame.label}
            </span>
            <span title="当前显示原子数 / 原始原子数">
              {visibleCount} / {dataset.atoms.length} 原子
            </span>
            <span>{geometry.edges.length} 条可见键</span>
            <span>{unit}</span>
          </div>
        </div>
        <aside
          id="trajectory-panel"
          ref={panel}
          className="molecule-workspace__inspector"
          hidden={!showPanel}
          aria-label="结构信息"
          data-active={session.tab}
        >
          <div className="traj-panel-head">
            <strong>{displayTabs[session.tab]}</strong>
            <button aria-label="关闭轨迹面板" onClick={() => setPanelOpen(false)}>
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className="traj-panel-inner">
            {!viewOnly && (
              <MoleculeDisplayControls
                dataset={dataset}
                frameIndex={session.frameIndex}
                tab={session.tab}
                display={session.display}
                selectedSerials={session.selectedSerials}
                geometry={geometry}
                onSelect={selectIDs}
                onCenter={centerID}
                onTab={showTab}
                onTracksCSV={tracksCSV}
                onFrame={setFrame}
                onChange={changeDisplay}
              />
            )}
            {(session.tab === "track" || (session.tab === "appearance" && selectedIndices.length > 0)) && (
              <section className="molecule-workspace__selection">
                <div className="molecule-workspace__section-heading">
                  <h3>原子读数与测距</h3>
                  <button
                    type="button"
                    disabled={!selectedIndices.length}
                    onClick={() =>
                      setSession((current) => ({
                        ...current,
                        selectedSerials: [],
                      }))
                    }
                  >
                    清除
                  </button>
                </div>
                {!selectedIndices.length ? (
                  <p className="molecule-workspace__selection-empty">点击原子读取坐标，选择两个原子测距。</p>
                ) : (
                  <div className="molecule-workspace__atom-list">
                    {selectedIndices.map((index) => {
                      const atom = atomInFrame(dataset, index, session.frameIndex);
                      return (
                        <article className="molecule-workspace__atom-card" key={atom.serial}>
                          <span className="molecule-workspace__element">{atom.element}</span>
                          <div>
                            <h4>
                              #{atom.serial}{" "}
                              <span>
                                {atom.atomType ? "T" + atom.atomType : atom.name} · Z=
                                {atomicNumber(atom.element) ?? "?"}
                              </span>
                            </h4>
                            <p>
                              {frame.positions[index].map((value) => value.toFixed(3)).join(", ")} {unit}
                            </p>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
                {selectedDistance !== undefined && (
                  <div className="molecule-workspace__distance">
                    <span>原子间距{frame.cell && session.display.wrap ? "（最小镜像）" : ""}</span>
                    <strong>
                      {selectedDistance.toFixed(3)} {unit}
                    </strong>
                  </div>
                )}
              </section>
            )}
            {session.tab === "files" && (
              <div className="traj-export">
                <div className="molecule-workspace__file-meta">
                  <span className="molecule-workspace__format">
                    {dataset.format.startsWith("lammps") ? "LMP" : dataset.format.toUpperCase()}
                  </span>
                  <div>
                    <h2 title={metadata.title}>{metadata.title}</h2>
                    <p title={(metadata.filenames ?? [metadata.filename]).join("\n")}>
                      {metadata.filenames?.length ?? 1} 个文件 · {dataset.atoms.length} 原子
                    </p>
                  </div>
                </div>
                {dataset.sampling && (
                  <p className="molecule-workspace__sampling">
                    原始 {dataset.sampling.sourceFrameCount.toLocaleString("zh-CN")} 帧 · 载入{" "}
                    {dataset.frames.length.toLocaleString("zh-CN")} 帧
                    {dataset.sampling.stride > 1 ? ` · 每 ${dataset.sampling.stride} 帧采样` : ""}
                  </p>
                )}
                <details className="molecule-source-files">
                  <summary>输入文件</summary>
                  <ul>
                    {(metadata.filenames ?? [metadata.filename]).map((name, index) => (
                      <li key={`${name}-${index}`}>{name}</li>
                    ))}
                  </ul>
                </details>
                <details open className="molecule-file-exports">
                  <summary>导出结构与轨迹</summary>
                  <div className="molecule-control-actions">
                    <button onClick={takePicture}>带标注 PNG</button>
                    <button disabled={!session.display.trackedSerials.length} onClick={tracksCSV}>
                      追踪坐标 CSV
                    </button>
                    <button type="button" onClick={() => runExport([session.frameIndex])}>
                      当前帧 XYZ
                    </button>
                    <button type="button" onClick={() => runExport([session.frameIndex], indices)}>
                      筛选原子 XYZ
                    </button>
                    <button type="button" onClick={() => runExport(dataset.frames.map((_, index) => index))}>
                      全部轨迹 XYZ
                    </button>
                  </div>
                </details>

                <p className="traj-note">
                  XYZ 与 CSV 只包含源原子，保留载入坐标。周期复制、颜色与标签只影响画面及 PNG。
                </p>
              </div>
            )}
            <div hidden={!specialized}>
              <MoleculeAnalysisPanel
                key={metadata.id}
                display={session.display}
                dataset={dataset}
                frameIndex={session.frameIndex}
                selectedSerials={session.selectedSerials}
                analysisIndices={indices}
                activeProjectID={metadata.id}
                projectTitle={metadata.title}
                state={session.analysis}
                tab={session.tab === "assistant" ? "assistant" : "analysis"}
                onStateChange={(analysis) => setSession((current) => ({ ...current, analysis }))}
                onFrameChange={setFrame}
                onSelectAtoms={(serials) =>
                  setSession((current) => ({
                    ...current,
                    selectedSerials: serials,
                  }))
                }
                onColoringChange={(coloring) => changeDisplay({ coloring })}
                ai={ai}
              />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

interface LibraryQuestion {
  title: string;
  message?: string;
  initial?: string;
  confirm?: boolean;
  danger?: boolean;
  resolve(value: string | null): void;
}
function LibraryQuestionDialog({ request, onClose }: { request: LibraryQuestion; onClose(): void }) {
  const [value, setValue] = useState(request.initial ?? "");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  const finish = (value: string | null) => {
    request.resolve(value);
    onClose();
  };
  return (
    <dialog
      ref={dialog}
      className="molecule-library-dialog"
      onCancel={(event) => {
        event.preventDefault();
        finish(null);
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          finish(request.confirm ? "confirmed" : value.trim());
        }}
      >
        <h2>{request.title}</h2>
        {request.message && <p>{request.message}</p>}
        {!request.confirm && (
          <input
            aria-label={request.title}
            autoFocus
            value={value}
            maxLength={120}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        )}
        <footer>
          <button type="button" className="button secondary-button" onClick={() => finish(null)}>
            取消
          </button>
          <button
            type="submit"
            className={`button ${request.danger ? "molecule-danger-button" : "primary-button"}`}
            disabled={!request.confirm && !value.trim()}
          >
            {request.confirm ? "确认删除" : "保存"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

export function MoleculeWorkspace({
  className,
  documentRequest,
  initialDataset = null,
  onDatasetChange,
  projectStore,
  projectID,
  ai,
}: MoleculeWorkspaceProps) {
  const view = useRef<ProjectViewHandle>(null);
  const beforeCommit = useCallback(async () => {
    await view.current?.flush();
  }, []);
  const scopedStore = useMemo(
    () =>
      projectID
        ? scopedMoleculeProjectStore(projectStore ?? defaultMoleculeProjectStore(), projectID)
        : projectStore,
    [projectStore, projectID],
  );
  const requestedID = documentRequest?.projectID === (projectID ?? "default-workspace") ? documentRequest.id : undefined;
  const library = useMoleculeProjects({
    projectStore: scopedStore,
    initialDocumentID: requestedID,
    initialDataset,
    onDatasetChange,
    beforeCommit,
  });
  useWorkspaceResearchSource(
    "molecule",
    library.loaded?.metadata.id,
    library.loaded?.metadata.title,
    "molecules",
  );
  const [pendingDocumentID, setPendingDocumentID] = useState<string>();
  // The lazy viewer may mount after the one-shot workspace event has fired.
  useEffect(() => setPendingDocumentID(requestedID), [projectID, requestedID, documentRequest?.token]);
  const discussLoaded = () => {
    const loaded = library.loaded;
    if (!loaded) return;
    const { dataset, metadata } = loaded;
    const summary = `${metadata.title}：${dataset.atoms.length} 原子，${dataset.frames.length} 帧；长度 ${lengthUnitLabel(dataset)}；文件 ${(metadata.filenames ?? [metadata.filename]).join("、")}。`;
    window.dispatchEvent(
      new CustomEvent("illuminate:research-context", {
        detail: {
          projectID: projectID ?? "default-workspace",
          context: {
            kind: "molecule",
            sourceID: metadata.id,
            title: metadata.title,
            namespace: "molecules",
            summary,
          },
        },
      }),
    );
  };
  useEffect(() => {
    const openDocument = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          namespace?: string;
          id?: string;
          projectID?: string;
          routed?: boolean;
        }>
      ).detail;
      if (detail?.namespace !== "molecules" || detail.projectID !== (projectID ?? "default-workspace")) return;
      if (detail.routed && requestedID) return;
      if (detail.id) setPendingDocumentID(detail.id);
    };
    window.addEventListener("illuminate:open-workspace-document", openDocument);
    return () => window.removeEventListener("illuminate:open-workspace-document", openDocument);
  }, [projectID, requestedID]);
  useEffect(() => {
    if (!pendingDocumentID || library.isCatalogLoading) return;
    const target = library.projects.find((item) => item.id === pendingDocumentID);
    setPendingDocumentID(undefined);
    if (pendingDocumentID === library.loaded?.metadata.id) return;
    void (async () => {
      await view.current?.flush();
      await library.openProject(target ?? pendingDocumentID);
    })().catch((error: unknown) => library.setError(String(error)));
  }, [
    pendingDocumentID,
    library.isCatalogLoading,
    library.projects,
    library.loaded?.metadata.id,
    library.openProject,
    library.setError,
  ]);
  const input = useRef<HTMLInputElement>(null),
    appendMode = useRef(false);
  const shelf=useWorkspaceShelf("trajectories");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [question, setQuestion] = useState<LibraryQuestion>();
  const [pendingImport, setPendingImport] = useState<{
    files: File[];
    append: boolean;
  }>();
  const [options, setOptions] = useState<LAMMPSImportOptions>({
    ...DEFAULT_LAMMPS_OPTIONS,
  });
  const importDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pendingImport) importDialog.current?.showModal();
  }, [pendingImport]);
  const ask = (request: Omit<LibraryQuestion, "resolve">) =>
    new Promise<string | null>((resolve) => setQuestion({ ...request, resolve }));
  const run = (action: () => Promise<unknown>) => {
    void action().catch((error) => library.setError(error instanceof Error ? error.message : String(error)));
  };
  const flush = async () => {
    await view.current?.flush();
  };
  const choose = (append: boolean) => {
    appendMode.current = append;
    input.current?.click();
  };
  const importFiles = async (files: File[], append: boolean, chosenOptions?: LAMMPSImportOptions) => {
    await flush();
    await library.importFiles(files, chosenOptions, append);
  };
  return (
    <section className={["molecule-workspace", className].filter(Boolean).join(" ")} aria-label="分子结构工作区">
      <header className="molecule-workspace__header" aria-label="分子文件工具栏">
        <div className="molecule-workspace__heading">
          <Icon name="molecule" size={18} />
          <h2>结构与轨迹</h2>
          <span title={library.loaded?.metadata.title}>
            {library.loaded?.metadata.title ?? "LAMMPS、DCD、PDB、XYZ、GRO、MOL2"}
          </span>
        </div>
        <div className="molecule-workspace__import">
          {!shelf.floating && library.loaded && (
            <button
              type="button"
              className="button secondary-button"
              aria-pressed={libraryOpen}
              onClick={() => setLibraryOpen((open) => !open)}
            >
              轨迹库
            </button>
          )}
          {library.loaded && (
            <button type="button" className="button secondary-button" onClick={discussLoaded}>
              在研究助手中讨论
            </button>
          )}
          {library.loaded && library.loaded.metadata.id !== "initial" && (
            <button
              type="button"
              className="button secondary-button"
              disabled={library.busy}
              onClick={() => choose(true)}
            >
              追加轨迹
            </button>
          )}
          <button
            type="button"
            className="button primary-button"
            disabled={library.busy}
            onClick={() => choose(false)}
          >
            <Icon name="import" size={16} />
            导入新项目
          </button>
          <input
            ref={input}
            className="sr-only"
            type="file"
            multiple
            tabIndex={-1}
            aria-label="选择分子文件"
            accept=".xyz,.pdb,.ent,.gro,.mol2,.arc,.psf,.dcd,.data,.lammps-data,.lmpdata,.dump,.lammpstrj"
            onChange={(event) => {
              const files = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = "";
              if (!files.length) return;
              if (files.some((file) => /\.(?:data|lammps-data|lmpdata|dump|lammpstrj)$/i.test(file.name))) {
                setOptions({
                  ...DEFAULT_LAMMPS_OPTIONS,
                  ...(appendMode.current ? library.loaded?.metadata.importOptions : {}),
                });
                setPendingImport({ files, append: appendMode.current });
              } else run(() => importFiles(files, appendMode.current));
            }}
          />
        </div>
      </header>
      {library.error && (
        <div className="molecule-workspace__error" role="alert">
          <strong>操作未完成</strong>
          <span>{library.error}</span>
          <button type="button" onClick={() => library.setError(null)} aria-label="关闭错误提示">
            ×
          </button>
        </div>
      )}
      {library.busy && (
        <div className="molecule-workspace__progress" role="status">
          <span>{library.progress || "正在处理项目…"}</span>
          {library.progress !== null && (
            <button type="button" onClick={library.cancel}>
              取消
            </button>
          )}
        </div>
      )}
      <div className="molecule-workspace__content" data-library={!shelf.floating && (libraryOpen || !library.loaded)}>
        {shelf.render(<ProjectLibrary
          projects={library.projects}
          folders={library.folders}
          activeProjectID={library.loaded?.metadata.id}
          folderFilter={library.folderFilter}
          busy={library.busy}
          loading={library.isCatalogLoading}
          onFolderFilterChange={library.setFolderFilter}
          onOpenProject={(project) =>
            run(async () => {
              await flush();
              await library.openProject(project);
              shelf.dismiss?.();
            })
          }
          onRenameProject={(project) =>
            run(async () => {
              const title = await ask({
                title: "项目名称",
                initial: project.title,
              });
              if (title) await library.renameProject(project, title);
            })
          }
          onDeleteProject={(project) =>
            run(async () => {
              if (
                await ask({
                  title: "删除项目",
                  message: `删除“${project.title}”及其本地文件副本和分析记录？`,
                  confirm: true,
                  danger: true,
                })
              ) {
                const current = library.loaded?.metadata.id === project.id ? view.current : null;
                await current?.flush();
                current?.setWritable(false);
                const removed = await library.deleteProject(project);
                if (!removed) current?.setWritable(true);
              }
            })
          }
          onMoveProject={(project, folderID) => run(() => library.moveProject(project, folderID))}
          onCreateFolder={() =>
            run(async () => {
              const name = await ask({ title: "新建文件夹" });
              if (name) await library.createFolder(name);
            })
          }
          onRenameFolder={(folder) =>
            run(async () => {
              const name = await ask({
                title: "文件夹名称",
                initial: folder.name,
              });
              if (name) await library.renameFolder(folder, name);
            })
          }
          onDeleteFolder={(folder) =>
            run(async () => {
              if (
                await ask({
                  title: "删除文件夹",
                  message: `删除“${folder.name}”？其中项目会保留并移到未归档。`,
                  confirm: true,
                  danger: true,
                })
              )
                await library.deleteFolder(folder);
            })
          }
        />)}
        {library.loaded ? (
          <MoleculeProjectView
            key={`${library.loaded.metadata.id}:${library.loaded.metadata.revision ?? "legacy"}`}
            ref={view}
            dataset={library.loaded.dataset}
            metadata={library.loaded.metadata}
            initialState={library.loaded.state}
            store={library.store}
            ai={ai}
            disabled={library.busy}
            onError={library.setError}
          />
        ) : (
          <div className="molecule-workspace__empty">
            <Icon name="molecule" size={36} />
            <h2>导入第一个分子项目</h2>
            <p>同时选择结构文件及对应轨迹。同一批数据归入一个项目。</p>
            <button
              type="button"
              className="button primary-button"
              disabled={library.busy}
              onClick={() => choose(false)}
            >
              选择本地文件
            </button>
          </div>
        )}
      </div>
      {question && (
        <LibraryQuestionDialog key={question.title} request={question} onClose={() => setQuestion(undefined)} />
      )}
      {pendingImport && (
        <dialog
          ref={importDialog}
          className="molecule-library-dialog molecule-import-dialog"
          onCancel={() => setPendingImport(undefined)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const pending = pendingImport;
              setPendingImport(undefined);
              run(() => importFiles(pending.files, pending.append, options));
            }}
          >
            <h2>LAMMPS 导入选项</h2>
            <p>{pendingImport.files.map((file) => file.name).join(" + ")}</p>
            <label>
              原子样式
              <select
                value={options.atomStyle}
                onChange={(event) => {
                  const atomStyle = event.currentTarget.value as LAMMPSImportOptions["atomStyle"];
                  setOptions((current) => ({ ...current, atomStyle }));
                }}
              >
                {["automatic", "atomic", "charge", "molecular", "full"].map((value) => (
                  <option key={value} value={value}>
                    {value === "automatic" ? "自动识别" : value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              长度单位
              <select
                value={options.units}
                onChange={(event) => {
                  const units = event.currentTarget.value as LAMMPSImportOptions["units"];
                  setOptions((current) => ({ ...current, units }));
                }}
              >
                {[
                  ["unspecified", "未指定（保留原始单位）"],
                  ["angstrom", "Å（real / metal）"],
                  ["reduced", "σ（约化长度 / lj）"],
                  ["nanometer", "nm"],
                  ["picometer", "pm"],
                  ["meter", "m"],
                  ["centimeter", "cm"],
                  ["micrometer", "µm"],
                  ["bohr", "Bohr"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              采样间隔
              <input
                type="number"
                aria-label="采样间隔"
                min="0"
                step="1"
                value={options.frameStride ?? 0}
                onChange={(event) => {
                  const frameStride = Math.max(0, Math.floor(Number(event.currentTarget.value) || 0));
                  setOptions((current) => ({ ...current, frameStride }));
                }}
              />
            </label>
            <p className="molecule-control-note">0 为自动容量采样；1 为每帧。原始文件会完整保存在项目中。</p>
            <label>
              元素映射
              <input
                placeholder="可选，例如 1=H,2=C,3=O,4=Pd"
                value={options.elementMapping ?? ""}
                onChange={(event) => {
                  const elementMapping = event.currentTarget.value;
                  setOptions((current) => ({ ...current, elementMapping }));
                }}
              />
            </label>
            <label className="molecule-check">
              <input
                type="checkbox"
                checked={options.unwrapImages ?? false}
                onChange={(event) => {
                  const unwrapImages = event.currentTarget.checked;
                  setOptions((current) => ({ ...current, unwrapImages }));
                }}
              />
              按图像标志展开坐标
            </label>
            <footer>
              <button
                type="button"
                className="button secondary-button"
                onClick={() => setPendingImport(undefined)}
              >
                取消
              </button>
              <button type="submit" className="button primary-button">
                {pendingImport.append ? "追加到当前项目" : "创建项目并导入"}
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </section>
  );
}
