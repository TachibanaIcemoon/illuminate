import { useWorkspaceShelf } from "../components/EdgePanels";
import { shortcutMatches } from "../app/shortcuts";
import { useEffect, useRef, useState } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { Icon } from "../components/Icon";
import { downloadFile } from "../chemistry/formats";
import { useDocuments } from "../chemistry/useDocuments";
import { uid } from "../chemistry/types";
import { ModelingScene, type ModelingSceneHandle } from "./ModelingScene";
import { ModelingInspector } from "./ModelingInspector";
import { ModelingBuilders, type RunBuilder } from "./ModelingBuilders";
import { atomicAPI, type AtomicCapabilities } from "./engine";
import { useAtomicScope } from "./useAtomicScope";
import { WorkspaceAssistant } from "../scientific/WorkspaceAssistant";
import { useStructureAssistantScope } from "../chemistry/assistantTools";
import { modelingContext } from "./modelingTools";
import { executeModelingAutomation, modelingAutomationSpecification, type ModelProjectFiles } from "./modelingAutomation";
import { readModelFile, writeModelFile, modelExportFormats } from "./modelFiles";
import { appendStructure } from "./formats";
import {
  add,
  checkOverlaps,
  constrainedPosition,
  modelAtom,
  newStructure,
  validateStructure,
  type AtomicStructure,
} from "./types";
import "../chemistry/workspace.css";

export interface ModelingWorkspaceProps {
  projectID?: string;
  documentRequest?: {id:string;projectID:string;token:number};
  className?: string;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
}
export function ModelingWorkspace({
  projectID = "default-workspace",
  documentRequest,
  className = "",
  ai,
}: ModelingWorkspaceProps) {
  const store = useDocuments<AtomicStructure>(
      "modeling",
      projectID,
      validateStructure,
    ),
    doc = store.current;
  useWorkspaceResearchSource("modeling", doc?.id, doc?.title, "modeling");
  const { perform: runAtomic, cancel: cancelNative } =
    useAtomicScope(projectID);
  const assistant = useStructureAssistantScope(projectID, store.selectedID);
  const shelf=useWorkspaceShelf("modeling",store.documents.length>0);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]),
    [tool, setTool] = useState<"select" | "move" | "add">("select"),
    [style, setStyle] = useState<"ball-stick" | "space-filling" | "sticks">(
      "ball-stick",
    );
  const [showCell, setShowCell] = useState(true),
    [showLabels, setShowLabels] = useState(false),
    [imageRange, setImageRange] = useState(0),
    [panel, setPanel] = useState("assistant");
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [report, setReport] = useState(""),
    [capabilities, setCapabilities] = useState<AtomicCapabilities>();
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const fileInput = useRef<HTMLInputElement>(null),
    scene = useRef<ModelingSceneHandle>(null),
    operation = useRef(0),
    workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setSelected([]);
    setNotice("");
    setReport("");
    operation.current++;
    setBusy(false);
  }, [projectID]);
  useEffect(() => {
    setSelected([]);
  }, [store.selectedID]);
  useEffect(() => {
    let cancelled = false;
    void atomicAPI()
      ?.capabilities()
      .then((c) => {
        if (!cancelled) setCapabilities(c);
      })
      .catch((e) => {
        if (!cancelled)
          setCapabilities({
            available: false,
            modules: {},
            message: String(e),
          });
      });
    return () => {
      cancelled = true;
      operation.current++;
    };
  }, []);
  useEffect(() => {
    const open = (event: Event) => {
      const {
        namespace,
        id,
        projectID: p,
      } = (event as CustomEvent).detail ?? {};
      if (namespace === "modeling" && (!p || p === projectID)) store.select(id);
    };
    window.addEventListener("illuminate:open-workspace-document", open);
    return () =>
      window.removeEventListener("illuminate:open-workspace-document", open);
  }, [store.documents, projectID, store.select]);
  // A result may be opened before the lazy workspace or its catalog is ready.
  useEffect(() => {
    if (!store.ready || !documentRequest || documentRequest.projectID!==projectID) return;
    store.select(documentRequest.id);
  }, [store.ready,store.select,documentRequest?.token,documentRequest?.id,projectID]);
  const fail = (e: unknown) =>
    store.setError(e instanceof Error ? e.message : String(e));
  const apply = (action: (d: AtomicStructure) => AtomicStructure) => {
    if (busyRef.current) throw Error("结构正在计算，请等待或停止后再编辑。");
    if (!store.currentRef()) throw Error("请先建立或选择三维结构。");
    store.commit(action);
  };
  const edit = (action: (d: AtomicStructure) => AtomicStructure) => {
    try {
      apply(action);
    } catch (e) {
      fail(e);
    }
  };
  const select = (ids: string[], additive: boolean) =>
    setSelected((old) =>
      additive
        ? ids.length === 1 && old.includes(ids[0])
          ? old.filter((id) => id !== ids[0])
          : [...new Set([...old, ...ids])]
        : [...new Set(ids)],
    );
  const executeRun = async (
    action: string,
    parameters: Record<string, unknown> = {},
    newDocument = false,
    append = false,
    signal?: AbortSignal,
  ) => {
    if (busyRef.current) {
      const error = Error("结构正在计算，请等待或停止后再试。");
      if (signal) throw error;
      fail(error);
      return;
    }
    const token = ++operation.current,
      epoch = store.epoch.current,
      snapshot = store.currentRef();
    if (!newDocument && !snapshot) {
      if (signal) throw Error("请先新建或选择结构。");
      fail("请先新建或选择结构。");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    store.setError("");
    setNotice(
      `正在执行${({ molecule: "分子构象生成", optimize: "力场优化", slab: "表面构建", adsorb: "吸附构建", sites: "位点分析" } as Record<string, string>)[action] ?? action}…`,
    );
    try {
      const response = await runAtomic(
        {
          operation: action,
          parameters,
          structure: snapshot
            ? { ...snapshot, originals: undefined }
            : undefined,
        },
        signal,
      );
      if (token !== operation.current || epoch !== store.epoch.current)
        throw new DOMException("项目已切换", "AbortError");
      if (
        ((snapshot && !newDocument) || signal) &&
        (store.currentRef()?.id !== snapshot?.id ||
          store.currentRef()?.updatedAt !== snapshot?.updatedAt)
      )
        throw Error("源结构已变化，计算结果未覆盖当前结构。");
      if (response.structure) {
        let next = validateStructure({
          ...response.structure,
          updatedAt: new Date().toISOString(),
          originals: snapshot?.originals,
        });
        if (append && snapshot) {
          next = appendStructure(snapshot, next);
          checkOverlaps(next);
          store.commit(next);
        } else if (newDocument) {
          next.id = uid();
          next.originals = undefined;
          if (signal) assistant.follow(next.id);
          store.add(next);
        } else store.commit({ ...next, id: snapshot!.id });
      }
      setReport(
        Object.entries(response.report ?? {})
          .map(([key, value]) => `${key}: ${value}`)
          .join("\n"),
      );
      setNotice(
        response.warnings?.length ? response.warnings.join("；") : "操作完成。",
      );
      if (signal) {
        if (!response.structure && !response.report)
          throw Error("引擎没有返回结构或分析结果。");
        await store.flush();
        assistant.assert(signal);
        const next = store.currentRef();
        return JSON.stringify({
          projectID,
          operation: action,
          saved: !!response.structure,
          id: next?.id,
          title: next?.title,
          atoms: next?.atoms.length,
          bonds: next?.bonds.length,
          report: response.report,
          warnings: response.warnings,
        });
      }
    } catch (e) {
      if (token === operation.current) fail(e);
      if (signal) throw e;
    } finally {
      if (token === operation.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };
  const run: RunBuilder = async (...args) => {
    await executeRun(...args);
  };
  const assistantTools = {
    specification: modelingAutomationSpecification,
    async execute(call: import("../scientific/workspaceTools").WorkspaceToolCall, signal: AbortSignal) {
      assistant.assert(signal);
      if (busyRef.current) throw Error("结构正在计算，请等待或停止后再试。");
      const token = ++operation.current, epoch = store.epoch.current;
      busyRef.current = true; setBusy(true);
      try {
        await store.flush();
        const result = await executeModelingAutomation(call, {
          projectID,
          sourceID: store.currentRef()?.id ?? "workspace",
          documents: store.documents,
          selected,
          capabilities,
          perform: runAtomic,
          projectFiles: (window.illuminate as unknown as { projectFiles?: ModelProjectFiles })?.projectFiles,
          assert: () => {
            if (token !== operation.current || epoch !== store.epoch.current) throw new DOMException("项目已切换", "AbortError");
            assistant.assert(signal);
          },
          commit: async (expected, changes, id, requestSignal) => {
            // Follow before the store changes selection, so the bound assistant retains this request.
            if (id && id !== store.currentRef()?.id) assistant.follow(id);
            await store.commitBatch(expected, changes, id, requestSignal);
          },
        }, signal);
        if (result.follow && result.currentID && !result.changes.length && result.currentID !== store.currentRef()?.id) store.select(result.currentID);
        setSelected(result.selected);
        setNotice(result.changes.length ? "AI操作已保存。" : "操作完成。");
        return result.text;
      } finally {
        if (token === operation.current) { busyRef.current = false; setBusy(false); }
      }
    },
  };
  const importFiles = async (files: File[]) => {
    const epoch = store.epoch.current,
      token = ++operation.current;
    setBusy(true);
    store.setError("");
    try {
      for (const file of files) {
        if (file.size > 16 * 1024 * 1024)
          throw Error(`${file.name}超过16 MB。`);
        const result = await readModelFile(file.name, new Uint8Array(await file.arrayBuffer()), runAtomic);
        if (epoch !== store.epoch.current || token !== operation.current)
          return;
        store.add({
          ...result,
          id: uid(),
          originals: [{ name: file.name, blob: file }],
        });
        setNotice(result.warnings?.join("；") ?? `已导入${file.name}。`);
      }
    } catch (e) {
      if (epoch === store.epoch.current && token === operation.current) fail(e);
    } finally {
      if (epoch === store.epoch.current && token === operation.current)
        setBusy(false);
    }
  };
  const exportStructure = async (format: string) => {
    if (!doc) return;
    try {
      const name = doc.title.replace(/[<>:"/\\|?*]/g, "_");
      if (!(modelExportFormats as readonly string[]).includes(format)) throw Error("不支持此导出格式。");
      const result = await writeModelFile(doc, format as typeof modelExportFormats[number], runAtomic);
      setNotice(result.warnings.join("；") || "已导出。");
      downloadFile(
        new Blob([new Uint8Array(result.bytes)]),
        format === "poscar" ? `${name}.POSCAR` : `${name}.${format}`,
      );
    } catch (e) {
      fail(e);
    }
  };
  const research = () => {
    if (doc)
      window.dispatchEvent(
        new CustomEvent("illuminate:research-context", {
          detail: {
            projectID,
            context: {
              kind: "modeling",
              namespace: "modeling",
              sourceID: doc.id,
              title: doc.title,
              summary: JSON.stringify({
                atoms: doc.atoms.length,
                bonds: doc.bonds.length,
                cell_A: doc.cell,
                pbc: doc.pbc,
                metadata: doc.metadata,
                selected: selected.map((id) =>
                  doc.atoms.find((a) => a.id === id),
                ),
              }),
            },
          },
        }),
      );
  };
  return (
    <div
      className={`structure-workspace ${className}`}
      ref={workspace}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).matches("input,textarea,select")) return;
        const redo=shortcutMatches("redo",e.nativeEvent);
        if (redo || shortcutMatches("undo",e.nativeEvent)) {
          e.preventDefault();
          redo ? store.redo() : store.undo();
        } else if (
          shortcutMatches("selectAll",e.nativeEvent) &&
          doc
        ) {
          e.preventDefault();
          setSelected(doc.atoms.map((a) => a.id));
        } else if (
          (shortcutMatches("remove",e.nativeEvent)||shortcutMatches("removeAlt",e.nativeEvent)) &&
          selected.length &&
          !busy
        ) {
          e.preventDefault();
          edit((d) => {
            d.atoms = d.atoms.filter((a) => !selected.includes(a.id));
            d.bonds = d.bonds.filter(
              (b) => !selected.includes(b.begin) && !selected.includes(b.end),
            );
            setSelected([]);
            return d;
          });
        }
      }}
    >
      <header className="structure-toolbar">
        {doc ? (
          <input
            className="structure-title"
            aria-label="结构标题"
            key={`${doc.id}-${doc.title}-title`}
            defaultValue={doc.title}
            onBlur={(e) => {
              const title = e.target.value.trim();
              if (title && title !== doc.title) edit((d) => ({ ...d, title }));
            }}
          />
        ) : (
          <strong className="structure-title">三维建模</strong>
        )}
        <button
          disabled={!store.ready || busy}
          onClick={() => {
            try {
              store.add(newStructure());
            } catch (e) {
              fail(e);
            }
          }}
        >
          <Icon name="document" size={15} />
          新建
        </button>
        <button
          disabled={!store.ready || busy}
          onClick={() => fileInput.current?.click()}
        >
          <Icon name="import" size={15} />
          导入
        </button>
        {doc && <>
        <button
          disabled={!store.canUndo || busy}
          onClick={store.undo}
          title="撤销"
        >
          撤销
        </button>
        <button disabled={!store.canRedo || busy} onClick={store.redo}>
          重做
        </button>
        <select
          aria-label="导出结构"
          value=""
          disabled={!doc || busy}
          onChange={(e) => {
            void exportStructure(e.target.value);
          }}
        >
          <option value="">导出…</option>
          <option value="json">illuminate JSON</option>
          <option value="xyz">扩展XYZ（保留身份）</option>
          <option value="poscar">VASP POSCAR几何</option>
          <option value="cif">CIF</option>
          <option value="pdb">PDB</option>
          <option value="mol">3D MOL</option>
          <option value="sdf">3D SDF</option>
        </select>
        <button
          disabled={!doc}
          onClick={() => {
            const data = scene.current?.png();
            if (data) {
              const a = document.createElement("a");
              a.href = data;
              a.download = `${doc!.title}.png`;
              a.click();
            }
          }}
        >
          图片
        </button>
        <button disabled={!doc} onClick={research}>
          <Icon name="spark" size={15} />
          研究
        </button>
        </>}
        <button type="button" aria-expanded={toolsOpen} onClick={() => setToolsOpen((shown) => !shown)}>
          {toolsOpen ? "收起工具" : "建模工具"}
        </button>
        {busy && (
          <button
            onClick={() => {
              operation.current++;
              assistant.reset();
              cancelNative();
              busyRef.current = false;
              setBusy(false);
              setNotice("已取消计算，已完成的修改保留。");
            }}
          >
            取消计算
          </button>
        )}
        <input
          hidden
          ref={fileInput}
          type="file"
          multiple
          accept=".xyz,.extxyz,.cif,.poscar,.vasp,.pdb,.mol,.sdf,.json"
          onChange={(e) => {
            void importFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </header>
      {store.error && (
        <div className="structure-alert" role="alert">
          <Icon name="warning" size={16} />
          {store.error}
          <button aria-label="关闭错误" onClick={() => store.setError("")}>
            ×
          </button>
        </div>
      )}
      <div className="structure-layout" data-library={!shelf.floating && store.documents.length > 0} data-tools={toolsOpen}>
        {shelf.render(<nav className="structure-documents" aria-label="三维结构列表">
          <h3>本项目的三维结构</h3>
          {store.documents.map((d) => (
            <button
              key={d.id}
              className={doc?.id === d.id ? "active" : ""}
              onClick={() => {store.select(d.id);shelf.dismiss?.();}}
            >
              <span>{d.title}</span>
              <small>
                {d.atoms.length}原子 · {d.pbc.some(Boolean) ? "周期" : "分子"}
              </small>
            </button>
          ))}
        </nav>)}
        <main
          className="structure-editor"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy) void importFiles(Array.from(e.dataTransfer.files));
          }}
        >
          {doc ? (
            <>
              <div className="structure-tools">
                {[
                  ["select", "选择"],
                  ["move", "移动原子"],
                  ["add", "放置C原子"],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    disabled={busy}
                    className={tool === id ? "active" : ""}
                    onClick={() => setTool(id as typeof tool)}
                  >
                    {label}
                  </button>
                ))}
                <select
                  value={style}
                  aria-label="显示方式"
                  onChange={(e) => setStyle(e.target.value as typeof style)}
                >
                  <option value="ball-stick">球棍</option>
                  <option value="sticks">棍状</option>
                  <option value="space-filling">空间填充</option>
                </select>
                <button
                  aria-pressed={showCell}
                  onClick={() => setShowCell((v) => !v)}
                >
                  晶胞
                </button>
                <button
                  aria-pressed={showLabels}
                  onClick={() => setShowLabels((v) => !v)}
                >
                  编号
                </button>
                <select
                  aria-label="周期显示像"
                  value={imageRange}
                  onChange={(e) => setImageRange(Number(e.target.value))}
                >
                  <option value={0}>仅原胞</option>
                  <option value={1}>周期像 ±1</option>
                  <option value={2}>周期像 ±2</option>
                </select>
                <button onClick={() => scene.current?.fit()}>适合窗口</button>
                {["x", "y", "z"].map((axis) => (
                  <button key={axis} onClick={() => scene.current?.fit(axis)}>
                    沿{axis}
                  </button>
                ))}
              </div>
              <ModelingScene
                ref={scene}
                structure={doc}
                selected={selected}
                tool={busy ? "select" : tool}
                style={style}
                showCell={showCell}
                showLabels={showLabels}
                imageRange={imageRange}
                onSelect={select}
                onMove={(delta, ids) => {
                  if (!busy)
                    edit((d) => {
                      d.atoms.forEach((a) => {
                        if (ids.includes(a.id))
                          a.position = constrainedPosition(
                            add(a.position, delta),
                            a,
                            d,
                          );
                      });
                      checkOverlaps(d, new Set(ids));
                      return d;
                    });
                }}
                onAdd={(position) => {
                  if (!busy)
                    edit((d) => {
                      const a = modelAtom("C", position);
                      d.atoms.push(a);
                      checkOverlaps(d, new Set([a.id]));
                      return d;
                    });
                }}
              />
            </>
          ) : (
            <div className="structure-empty">
              <Icon name="molecule" size={38} />
              <h2>建立三维结构</h2>
              <p>
                新建结构，或直接拖入 XYZ、CIF 或 POSCAR 文件。
              </p>
              <button type="button" onClick={() => { setToolsOpen(true); setPanel("build"); }}>
                从分子或晶体构建
              </button>
            </div>
          )}
        </main>
        <aside className="structure-inspector">
          <div className="structure-segment">
            <button
              className={panel === "assistant" ? "active" : ""}
              onClick={() => setPanel("assistant")}
            >
              助手
            </button>
            <button
              className={panel === "edit" ? "active" : ""}
              onClick={() => setPanel("edit")}
            >
              编辑
            </button>
            <button
              className={panel === "build" ? "active" : ""}
              onClick={() => setPanel("build")}
            >
              构建
            </button>
          </div>
          <div className="structure-assistant" hidden={panel !== "assistant"}>
            <p className="structure-hint">
              绑定当前项目与结构。可建立分子、体相晶体和超胞，构建表面与吸附几何，或按原子编号测量和编辑。
            </p>
            <WorkspaceAssistant
                projectID={projectID}
              ai={ai}
              title="建模助手"
              scope={assistant.scope}
              context={modelingContext(projectID, doc, selected, capabilities)}
              tools={assistantTools}
            />
          </div>
          {panel === "edit" && doc ? (
            <fieldset
              disabled={busy}
              style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
            >
              <ModelingInspector
                key={doc.id}
                doc={doc}
                selected={selected}
                setSelected={setSelected}
                edit={edit}
                onError={fail}
              />
            </fieldset>
          ) : panel === "build" ? (
            <>
              {!capabilities?.available && (
                <div className="structure-hint" role="status" data-testid="modeling-runtime-banner"
                  style={{ padding: "8px 10px", margin: "0 0 8px", borderRadius: 8, border: "1px solid currentColor", opacity: 0.9 }}>
                  <strong>可选 Python 化学运行时{capabilities ? "不可用" : "未就绪"}。</strong>
                  {" "}{capabilities?.message ? `${capabilities.message}。` : ""}
                  分子构象、力场优化、表面与吸附构建等自动计算需要它；手动 3D 编辑和 XYZ/CIF/POSCAR 文件导入仍可正常使用。
                </div>
              )}
              <ModelingBuilders
                current={doc}
                documents={store.documents}
                busy={busy || !store.ready}
                run={run}
                onError={fail}
              />
            </>
          ) : null}
          {doc && (
            <>
              <details>
                <summary>文件与保存</summary>
                <div className="structure-inline">
                  <button onClick={store.save}>重新保存</button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      void store.remove().catch(fail);
                    }}
                  >
                    删除当前结构
                  </button>
                </div>
                {doc.originals?.map((f, i) => (
                  <button key={i} onClick={() => downloadFile(f.blob, f.name)}>
                    导出原文件：{f.name}
                  </button>
                ))}
              </details>
              <button
                disabled={busy}
                onClick={() => {
                  void run("infer_bonds");
                }}
              >
                按距离重建显示键
              </button>
              <p className="structure-hint">
                重建显示键使用ASE共价半径×1.15，可能改变手动键级。
              </p>
            </>
          )}
          {report && (
            <details open>
              <summary>计算报告</summary>
              <pre className="structure-report">{report}</pre>
            </details>
          )}
          {capabilities && (
            <details>
              <summary>本地化学引擎</summary>
              <p className="structure-hint">
                {capabilities.available
                  ? "运行时已就绪"
                  : (capabilities.message ?? "运行时不可用")}
              </p>
              <pre className="structure-report">
                {Object.entries(capabilities.modules)
                  .map(([k, v]) => `${k}: ${v ? "可用" : "缺少"}`)
                  .join("\n")}
              </pre>
            </details>
          )}
        </aside>
      </div>
      {(doc || notice || !store.ready) && <footer className="structure-status">
        <span>
          {doc
            ? `${doc.atoms.length}原子 · ${doc.bonds.length}键 · 坐标Å`
            : store.ready
              ? "本项目尚无结构"
              : "读取项目资料…"}
        </span>
        <span>
          {notice || "拖动旋转 · 滚轮缩放 · 右键平移 · Shift加选/框选"}
        </span>
        {imageRange > 0 && (
          <span>最多显示5000个含周期像的球；像不增加真实原子数</span>
        )}
      </footer>}
    </div>
  );
}
