import {
  useState,
  useEffect,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from "react";
import type { ChemicalDrawing } from "./types";
import type { DrawingSelection, DrawingTool } from "./DrawingCanvas";
import type { useDocuments } from "./useDocuments";
import { DrawingInspector } from "./DrawingInspector";
import { downloadFile } from "./formats";
interface Props {
  doc?: ChemicalDrawing;
  busy: boolean;
  selection: DrawingSelection;
  edit(
    action: ChemicalDrawing | ((d: ChemicalDrawing) => ChemicalDrawing),
  ): void;
  select(selection: DrawingSelection): void;
  hydrogens: boolean;
  setHydrogens: Dispatch<SetStateAction<boolean>>;
  tool: DrawingTool;
  setTool: Dispatch<SetStateAction<DrawingTool>>;
  forceField: string;
  setForceField: Dispatch<SetStateAction<string>>;
  steps: number;
  setSteps: Dispatch<SetStateAction<number>>;
  compute(action: string): Promise<unknown>;
  assistant: ReactNode;
  preferredChat?: boolean;
  hasSpatial: boolean;
  toModeling(): Promise<void>;
  copySelection(cut?: boolean): Promise<void>;
  paste(): Promise<void>;
  erase(selection?: DrawingSelection): void;
  store: ReturnType<typeof useDocuments<ChemicalDrawing>>;
  warnings: string[];
  fail(error: unknown): void;
}
export function DrawingSidebar({
  doc,
  busy,
  selection,
  edit,
  select,
  hydrogens,
  setHydrogens,
  tool,
  setTool,
  forceField,
  setForceField,
  steps,
  setSteps,
  compute,
  hasSpatial,
  toModeling,
  copySelection,
  paste,
  erase,
  store,
  warnings,
  fail,
  assistant,
  preferredChat,
}: Props) {
  const [panel, setPanel] = useState("assistant");
  useEffect(() => {
    if (preferredChat !== undefined) setPanel(preferredChat ? "assistant" : "edit");
  }, [preferredChat]);
  return (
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
      </div>
      <div className="structure-assistant" hidden={panel !== "assistant"}>
        {assistant}
      </div>
      <div hidden={panel !== "edit"}>
        {doc ? (
          <fieldset
            disabled={busy}
            style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
          >
            <DrawingInspector
              doc={doc}
              selection={selection}
              edit={edit}
              setSelection={select}
            />
          </fieldset>
        ) : (
          <p className="structure-hint">新建或导入结构后编辑其属性。</p>
        )}
        <details open>
          <summary>绘图设置</summary>
          <div className="structure-inline">
            <label>
              <input
                type="checkbox"
                checked={hydrogens}
                onChange={(e) => setHydrogens(e.target.checked)}
              />
              显示显式C–H
            </label>
            <label>
              <input
                type="checkbox"
                checked={tool.fixedLengths}
                onChange={(e) =>
                  setTool((t) => ({ ...t, fixedLengths: e.target.checked }))
                }
              />
              固定键长
            </label>
            <label>
              <input
                type="checkbox"
                checked={tool.fixedAngles}
                onChange={(e) =>
                  setTool((t) => ({ ...t, fixedAngles: e.target.checked }))
                }
              />
              30°吸附
            </label>
            <label>
              <input
                type="checkbox"
                checked={tool.linked}
                onChange={(e) =>
                  setTool((t) => ({ ...t, linked: e.target.checked }))
                }
              />
              环以单键连接
            </label>
          </div>
          <label className="structure-field">
            <span>标注文字</span>
            <input
              value={tool.annotationText}
              onChange={(e) =>
                setTool((t) => ({ ...t, annotationText: e.target.value }))
              }
              placeholder="输入后用文字工具点击画布"
            />
          </label>
          <label className="structure-field">
            <span>箭头样式</span>
            <select
              value={tool.arrowStyle}
              onChange={(e) =>
                setTool((t) => ({
                  ...t,
                  arrowStyle: e.target.value as DrawingTool["arrowStyle"],
                }))
              }
            >
              <option value="full">反应箭头</option>
              <option value="equilibrium">平衡箭头</option>
              <option value="retro">逆合成箭头</option>
              <option value="none">线段</option>
            </select>
          </label>
        </details>
        {doc && (
          <>
            <h3>结构计算</h3>
            <div className="structure-inline">
              <select
                aria-label="力场"
                value={forceField}
                onChange={(e) => setForceField(e.target.value)}
              >
                <option>MMFF94</option>
                <option>UFF</option>
              </select>
              <input
                style={{ width: 90 }}
                aria-label="优化步数"
                type="number"
                min={1}
                max={2000}
                value={steps}
                onChange={(e) => setSteps(e.target.valueAsNumber)}
              />
            </div>
            <div className="structure-inline">
              <button
                disabled={busy || !doc.atoms.length}
                onClick={() => {
                  void compute("clean2d");
                }}
              >
                整理二维
              </button>
              <button
                disabled={busy || !doc.atoms.length}
                onClick={() => {
                  void compute("build3d");
                }}
              >
                生成三维
              </button>
              <button
                disabled={busy || !hasSpatial}
                onClick={() => {
                  void compute("minimize");
                }}
              >
                优化三维
              </button>
            </div>
            <button
              disabled={!hasSpatial || busy}
              onClick={() => {
                void toModeling();
              }}
            >
              保存到三维建模
            </button>
            <p className="structure-hint">
              三维坐标由RDKit生成，力场优化独立于二维排版。改变原子或键后，旧构象自动失效。
            </p>
            <details>
              <summary>复制、文件与保存</summary>
              <div className="structure-inline">
                <button
                  onClick={() => {
                    void copySelection().catch(fail);
                  }}
                >
                  复制
                </button>
                <button
                  onClick={() => {
                    void paste().catch(fail);
                  }}
                >
                  粘贴
                </button>
                <button onClick={() => erase()}>删除所选</button>
                <button onClick={store.save}>重新保存</button>
                <button
                  disabled={busy}
                  onClick={() => {
                    void store.remove().catch(fail);
                  }}
                >
                  删除当前图
                </button>
              </div>
              {doc.originals?.map((f, i) => (
                <button key={i} onClick={() => downloadFile(f.blob, f.name)}>
                  导出原文件：{f.name}
                </button>
              ))}
            </details>
            {(warnings.length > 0 || doc.warnings.length > 0) && (
              <details open>
                <summary>结构检查与导入提示</summary>
                <p className="structure-hint">
                  {[...warnings, ...doc.warnings].join("；")}
                </p>
              </details>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
