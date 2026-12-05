import type { DrawingToolsAdapter } from "./drawingTools";
import { knownKeys, toolObject, type WorkspaceTools } from "../ai/toolContracts";
import { checkEdit } from "./editing";
import { clone, validateDrawing, type ChemicalDrawing } from "./types";
import { receipt, text } from "./assistantArguments";
import { normalizeDrawingCall } from "./drawingToolAliases";
import type { DrawingViewSettings } from "./drawingViewSettings";
function snapshotKey(d: ChemicalDrawing | undefined) {
  return d ? JSON.stringify({ ...d, originals: d.originals?.map(f => ({ name: f.name, size: f.blob.size })) }) : "";
}

export async function executeDrawingPlan(a: DrawingToolsAdapter, p: Record<string, unknown>, signal: AbortSignal, makeTools: (adapter: DrawingToolsAdapter) => WorkspaceTools) {
  knownKeys(p, ["steps"]);
  if (!Array.isArray(p.steps) || !p.steps.length || p.steps.length > 40) throw Error("plan需要1–40个步骤。");
  const original = a.current();
  if (!original) throw Error("plan需要当前绘图。");
  const key = snapshotKey(original);
  let staged = clone(original), selected = clone(a.selection()), view: "2d" | "3d" | undefined;
  let pendingView: DrawingViewSettings | undefined;
  const forbidden = new Set(["plan", "new_drawing", "from_smiles", "import_project_file", "export_project_file", "undo", "redo"]);
  const logs: unknown[] = [], additions: Array<{ atoms: string[]; bonds: string[] }> = [];
  const references = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (value === "$last_atom") {
        const id = additions.at(-1)?.atoms.at(-1); if (!id) throw Error("前一步没有新原子。"); return id;
      }
      if (value === "$last_bond") {
        const id = additions.at(-1)?.bonds.at(-1); if (!id) throw Error("前一步没有新键。"); return id;
      }
      const match = /^\$step(\d+)\.(atom|bond)(\d+)$/.exec(value);
      if (match) {
        const list = additions[Number(match[1]) - 1], id = list?.[match[2] === "atom" ? "atoms" : "bonds"][Number(match[3])];
        if (!id) throw Error(`计划引用不存在：${value}。`); return id;
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(references);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, references(v)]));
    return value;
  };
  const stage: DrawingToolsAdapter = {
    ...a, current: () => staged, documents: () => [staged], selection: () => selected,
    busy: () => false, projectFiles: undefined, commitBatch: undefined,
    apply: edit => { staged = checkEdit(edit(clone(staged)), staged); },
    add: () => { throw Error("plan不能建立新图。"); },
    createSmiles: async () => { throw Error("plan不能导入新图。"); },
    compute: async (action, parameters, operationSignal) => {
      if (!a.chemical) throw Error("此环境没有本地结构计算接口。");
      a.assert(operationSignal);
      const response = await a.chemical(action, staged, parameters, operationSignal);
      a.assert(operationSignal);
      if (!response.drawing) throw Error("化学引擎未返回结构。");
      staged = validateDrawing({ ...response.drawing, id: original.id, originals: original.originals });
      view = action === "clean2d" ? "2d" : "3d";
      return receipt({ operation: action, staged: true, report: response.report, warnings: response.warnings });
    },
    select: s => { selected = clone(s); }, view: v => { view = v; },
    viewSettings: () => ({ ...a.viewSettings?.(), ...pendingView, ...(view ? { mode: view } : {}) }),
    configureView: settings => {
      if (!a.configureView) throw Error("当前环境未提供完整绘图视图控制。");
      pendingView = { ...pendingView, ...settings };
      if (settings.mode) view = settings.mode;
    },
    travel: () => { throw Error("plan不能修改撤销历史。"); }, canTravel: () => false,
    save: () => {}, flush: async () => {},
  };
  const tools = makeTools(stage);
  for (let i = 0; i < p.steps.length; i++) {
    a.assert(signal);
    const step = toolObject(p.steps[i], `steps[${i}]`);
    knownKeys(step, ["operation", "parameters", "tool", "arguments"]);
    if ((step.operation !== undefined && (step.tool !== undefined || step.arguments !== undefined)) || (step.tool !== undefined && step.parameters !== undefined))
      throw Error(`第${i + 1}步混用了两种工具参数格式，原图未修改。`);
    const raw = step.operation !== undefined
      ? { tool: "edit_structure", arguments: { operation: step.operation, parameters: references(step.parameters ?? {}) } }
      : { tool: text(step.tool, "tool", 80), arguments: toolObject(references(step.arguments ?? {})) };
    const call = normalizeDrawingCall(raw, staged, selected);
    if (forbidden.has(call.tool)) throw Error(`plan不允许${call.tool}。`);
    const oldAtoms = new Set(staged.atoms.map(v => v.id)), oldBonds = new Set(staged.bonds.map(v => v.id));
    try { logs.push({ step: i + 1, operation: call.tool, result: await tools.execute(call, signal) }); }
    catch (e) { throw Error(`第${i + 1}步失败，原图未修改：${e instanceof Error ? e.message : String(e)}`); }
    additions.push({ atoms: staged.atoms.filter(v => !oldAtoms.has(v.id)).map(v => v.id), bonds: staged.bonds.filter(v => !oldBonds.has(v.id)).map(v => v.id) });
  }
  a.assert(signal);
  if (snapshotKey(a.current()) !== key) throw Error("原图在计划执行期间已改变，计划结果未覆盖。");
  staged = { ...staged, updatedAt: new Date().toISOString() };
  if (a.commitBatch) await a.commitBatch([original], [staged], signal);
  else { a.apply(() => staged); await a.flush(); }
  a.assert(signal);
  a.select(selected);
  if (pendingView) a.configureView?.({ ...pendingView, ...(view ? { mode: view } : {}) });
  else if (view) a.view(view);
  return receipt({ saved: true, atomic: true, projectID: a.projectID, id: original.id, steps: logs.length, atoms: staged.atoms.length, bonds: staged.bonds.length, newObjects: additions, results: logs });
}

