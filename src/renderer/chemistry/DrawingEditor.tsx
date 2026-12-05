import type { Dispatch, RefObject, SetStateAction } from "react";
import { Icon } from "../components/Icon";
import { ModelingScene, type ModelingSceneHandle } from "../modeling/ModelingScene";
import type { AtomicStructure } from "../modeling/types";
import { DrawingCanvas, type DrawingCanvasHandle, type DrawingSelection, type DrawingTool } from "./DrawingCanvas";
import type { Hotspot } from "./keyboard";
import type { ChemicalDrawing } from "./types";

interface DrawingEditorProps {
  doc: ChemicalDrawing | undefined;
  view: string;
  spatial: AtomicStructure | undefined;
  busy: boolean;
  tool: DrawingTool;
  setTool: Dispatch<SetStateAction<DrawingTool>>;
  setView(view: string): void;
  canvas: RefObject<DrawingCanvasHandle | null>;
  scene: RefObject<ModelingSceneHandle | null>;
  selection: DrawingSelection;
  select(selection: DrawingSelection): void;
  hydrogens: boolean;
  edit(action: ChemicalDrawing | ((drawing: ChemicalDrawing) => ChemicalDrawing)): void;
  erase(selection?: DrawingSelection): void;
  hovered: RefObject<Hotspot>;
  pointerPending: RefObject<boolean>;
  fail(error: unknown): void;
  importFiles(files: File[]): Promise<void>;
}

/** The existing central editor DOM, with all document and operation state
 * still owned by DrawingWorkspace. No additional DOM wrapper is introduced. */
export function DrawingEditor({
  doc, view, spatial, busy, tool, setTool, setView, canvas, scene, selection,
  select, hydrogens, edit, erase, hovered, pointerPending, fail, importFiles,
}: DrawingEditorProps) {
  return (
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
                <button
                  className={view === "2d" ? "active" : ""}
                  onClick={() => setView("2d")}
                >
                  二维
                </button>
                <button
                  disabled={!spatial}
                  className={view === "3d" ? "active" : ""}
                  onClick={() => setView("3d")}
                >
                  三维
                </button>
                <button
                  onClick={() =>
                    view === "2d" ? canvas.current?.fit() : scene.current?.fit()
                  }
                >
                  适合窗口
                </button>
                {view === "2d" && (
                  <>
                    {[
                      ["select", "选择"],
                      ["bond", "键"],
                      ["atom", "原子"],
                      ["ring", "环"],
                      ["erase", "擦除"],
                      ["arrow", "箭头"],
                      ["text", "文字"],
                      ["plus", "+"],
                      ["pan", "平移"],
                    ].map(([mode, label]) => (
                      <button
                        key={mode}
                        disabled={busy}
                        className={tool.mode === mode ? "active" : ""}
                        onClick={() => setTool((t) => ({ ...t, mode }))}
                      >
                        {label}
                      </button>
                    ))}
                  </>
                )}
              </div>
              {view === "2d" && (
                <div className="structure-tools">
                  {[
                    "C",
                    "H",
                    "N",
                    "O",
                    "S",
                    "P",
                    "F",
                    "Cl",
                    "Br",
                    "I",
                    "X",
                  ].map((element) => (
                    <button
                      key={element}
                      className={tool.element === element ? "active" : ""}
                      onClick={() =>
                        setTool((t) => ({ ...t, element, mode: "atom" }))
                      }
                    >
                      {element}
                    </button>
                  ))}
                  <select
                    value={`${tool.order}-${tool.stereo}`}
                    aria-label="键型"
                    onChange={(e) => {
                      const [order, stereo] = e.target.value.split("-");
                      setTool((t) => ({
                        ...t,
                        mode: "bond",
                        order: Number(order),
                        stereo: stereo as DrawingTool["stereo"],
                      }));
                    }}
                  >
                    <option value="1-plain">单键</option>
                    <option value="2-plain">双键</option>
                    <option value="3-plain">三键</option>
                    <option value="4-plain">芳香键</option>
                    <option value="1-wedge">实楔</option>
                    <option value="1-hash">虚楔</option>
                    <option value="1-wavy">波浪键</option>
                  </select>
                  <select
                    value={`${tool.ring}-${tool.aromatic}`}
                    aria-label="环模板"
                    onChange={(e) => {
                      const [ring, aromatic] = e.target.value.split("-");
                      setTool((t) => ({
                        ...t,
                        mode: "ring",
                        ring: Number(ring),
                        aromatic: aromatic === "true",
                      }));
                    }}
                  >
                    {[3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={`${n}-false`}>
                        {n}元环
                      </option>
                    ))}
                    <option value="6-true">苯环</option>
                  </select>
                </div>
              )}
              {view === "3d" && spatial ? (
                <ModelingScene
                  ref={scene}
                  structure={spatial}
                  selected={selection.atoms}
                  tool="select"
                  style="ball-stick"
                  showCell={false}
                  showLabels={false}
                  imageRange={0}
                  onSelect={(atoms, additive) =>
                    select({
                      atoms: additive
                        ? [...new Set([...selection.atoms, ...atoms])]
                        : atoms,
                      bonds: [],
                      annotations: [],
                    })
                  }
                  onMove={() => {}}
                  onAdd={() => {}}
                />
              ) : (
                <DrawingCanvas
                  ref={canvas}
                  drawing={doc}
                  selection={selection}
                  settings={busy ? { ...tool, mode: "select" } : tool}
                  showHydrogens={hydrogens}
                  onSelect={select}
                  onEdit={edit}
                  onErase={erase}
                  onHover={(h) => {
                    hovered.current = h;
                    pointerPending.current = true;
                  }}
                  onError={fail}
                />
              )}
            </>
          ) : (
            <div className="structure-empty">
              <Icon name="molecule" size={38} />
              <h2>绘制化学结构</h2>
              <p>
                新建空白结构，使用原子、键和环工具绘制，或导入MOL、SDF、CDXML、CDX与SMILES文件。
              </p>
              <p>可将文件直接拖入这里。每个项目独立保存。</p>
            </div>
          )}
        </main>
  );
}
