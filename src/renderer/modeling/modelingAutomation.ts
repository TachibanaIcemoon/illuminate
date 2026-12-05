import { knownKeys, toolObject, booleanValue, type WorkspaceToolCall, type WorkspaceTools } from "../ai/toolContracts";
import { text, receipt } from "../chemistry/assistantArguments";
import { uid } from "../chemistry/types";
import { createModelingTools, modelingToolSpecification } from "./modelingTools";
import { modelExportFormats, readModelFile, writeModelFile, type ModelPerformer } from "./modelFiles";
import { validateStructure, type AtomicStructure } from "./types";

export interface ModelProjectFiles {
  read(projectID: string, path: string): Promise<{ path: string; name: string; bytes: Uint8Array }>;
  write(projectID: string, path: string, bytes: Uint8Array): Promise<{ path: string; name: string; bytesWritten: number }>;
}
export interface ModelingAutomationOptions {
  projectID: string;
  /** Fixed conversation provenance; never borrowed from another visible model. */
  sourceID?: string;
  documents: readonly AtomicStructure[];
  selected?: readonly string[];
  capabilities?: unknown;
  perform: ModelPerformer;
  projectFiles?: ModelProjectFiles;
  assert?(signal: AbortSignal): void;
  commit(expected: readonly AtomicStructure[], changes: readonly AtomicStructure[], selectedID: string | undefined, signal: AbortSignal): Promise<void>;
}
export interface ModelingAutomationResult {
  text: string;
  currentID?: string;
  follow: boolean;
  changes: AtomicStructure[];
  selected: string[];
}

export const modelingAutomationSpecification = `${modelingToolSpecification}
上游兼容 edit_model {operation,model_id?,parameters?:{},follow?:true}：operation为molecule/bulk/crystal（新建）、capabilities、symmetry/sites、上述编辑与计算操作；update_atom参数用id，delete_atoms用ids，measure用ids，delete_bond用id。model_id只能是本项目真实ID；多模型且未绑定时必须显式指定，切页面不改变固定目标。set_bond支持id修改已有键。
model_context另接受model_id，未绑定且本项目多个模型时不可猜目标。
model_transaction {model_id?,steps:[{tool,arguments}],follow?:true}：1至20步，在内存中完整校验/计算，全部成功才一次保存。失败或停止不写入半成品，不增加撤销记录；新建后后续步骤跟随新模型。不能嵌套事务或执行undo/redo/导出文件。
import_project_file {path}：从本项目管理目录读取JSON、XYZ/extxyz、POSCAR/VASP、CIF、PDB、MOL/SDF并建立新结构，保留原文件副本。
export_project_file {path,format:json/xyz/extxyz/poscar/vasp/cif/pdb/mol/sdf}：将当前真实结构写入本项目目录，不覆盖已有文件；必须等写入回执才可称导出。路径为项目相对路径，不接收系统路径。`;

interface HistoryEntry { before: AtomicStructure; after: AtomicStructure }
const histories = new Map<string, { undo: HistoryEntry[]; redo: HistoryEntry[] }>();
const historyKey = (projectID: string, id: string) => JSON.stringify([projectID, id]);
const fingerprint = (d: AtomicStructure) => JSON.stringify({ ...d, updatedAt: undefined });

/** Every edit runs on detached copies; async worker results never mutate the live store. */
export async function executeModelingAutomation(
  call: WorkspaceToolCall,
  options: ModelingAutomationOptions,
  signal: AbortSignal,
): Promise<ModelingAutomationResult> {
  const check = () => { signal.throwIfAborted(); options.assert?.(signal); };
  check();
  const originals = options.documents.map(validateStructure),
    staged = new Map(originals.map(d => [d.id, structuredClone(d)])),
    changes = new Map<string, AtomicStructure>();
  let currentID = options.sourceID && options.sourceID !== "workspace" ? options.sourceID : undefined;
  if (!currentID && options.sourceID !== "workspace" && originals.length === 1) currentID = originals[0].id;
  let selected = [...(options.selected ?? [])], follow = true;
  let historyOperation: "undo" | "redo" | undefined;
  const requireCurrent = () => {
    const d = currentID ? staged.get(currentID) : undefined;
    if (currentID && !d) throw Error("对话绑定的三维模型已不存在，未改用其他结构。");
    if (!d) throw Error(staged.size > 1 ? "本项目有多个三维模型，请先list_models并明确model_id。" : "请先生成或导入三维结构。");
    return d;
  };
  const install = (raw: AtomicStructure) => {
    const d = validateStructure({ ...raw, updatedAt: new Date().toISOString() });
    staged.set(d.id, d); changes.set(d.id, d); return d;
  };
  const target = (value: unknown) => {
    if (value === undefined) return;
    const id = text(value, "model_id", 80);
    if (!staged.has(id)) throw Error("当前项目不存在此model_id。");
    if (id !== currentID) selected = [];
    currentID = id;
  };
  const core = createModelingTools({
    projectID: options.projectID,
    current: () => currentID ? staged.get(currentID) : undefined,
    documents: () => [...staged.values()],
    selected: () => selected,
    assert: check,
    busy: () => false,
    apply: edit => { const d = requireCurrent(); install(edit(structuredClone(d))); },
    run: async (operation, parameters, newDocument, requestSignal) => {
      check();
      const source = newDocument ? undefined : requireCurrent();
      const response = await options.perform({ operation, parameters, structure: source ? { ...source, originals: undefined } : undefined }, requestSignal);
      check();
      if (response.error) throw Error(response.error);
      if (response.structure) {
        const next = install({ ...response.structure, id: newDocument ? uid() : source!.id, originals: newDocument ? undefined : source?.originals });
        currentID = next.id; selected = [];
      } else if (!response.report) throw Error("引擎没有返回结构或分析结果。");
      return receipt({ operation, staged: !!response.structure, id: currentID, report: response.report, warnings: response.warnings });
    },
    select: ids => { selected = ids; },
    travel: () => { throw Error("事务内不能撤销或重做。"); },
    canTravel: () => false,
    save: () => { requireCurrent(); },
    flush: async () => {},
  }, options.capabilities);

  const normalize = (input: WorkspaceToolCall): WorkspaceToolCall => {
    const p = { ...input.arguments };
    if (input.tool === "model_context") {
      target(p.model_id); delete p.model_id;
      return { tool: input.tool, arguments: p };
    }
    if (input.tool !== "edit_model") return input;
    knownKeys(p, ["operation", "model_id", "parameters", "follow"]);
    target(p.model_id);
    if (p.follow !== undefined) follow = booleanValue(p.follow, "follow");
    const operation = text(p.operation, "operation", 50), args = { ...toolObject(p.parameters ?? {}, "parameters") };
    if (["molecule", "bulk", "crystal"].includes(operation)) return { tool: "build_model", arguments: { kind: operation, parameters: args } };
    if (["add_hydrogens", "optimize", "infer_bonds", "supercell", "transform_cell", "slab", "symmetry", "sites", "adsorb"].includes(operation))
      return { tool: "compute_model", arguments: { operation, parameters: args } };
    if (operation === "capabilities") { knownKeys(args, []); return { tool: "get_capabilities", arguments: {} }; }
    if (operation === "update_atom") {
      knownKeys(args, ["id", "element", "position", "fractional", "fixed", "constraint_basis", "charge", "tag"]);
      args.atom_id = args.id; delete args.id; return { tool: "set_atom", arguments: args };
    }
    if (operation === "delete_atoms" || operation === "measure") { knownKeys(args, ["ids"]); args.atom_ids = args.ids; delete args.ids; }
    if (operation === "delete_bond") { knownKeys(args, ["id"]); args.bond_id = args.id; delete args.id; }
    if (operation === "set_bond" && args.id !== undefined) {
      knownKeys(args, ["id", "begin", "end", "order", "image"]);
      const id = text(args.id, "id", 80), edge = requireCurrent().bonds.find(b => b.id === id);
      if (!edge) throw Error("键UUID不存在。");
      args.begin ??= edge.begin; args.end ??= edge.end; args.image ??= edge.image; delete args.id;
    }
    return { tool: operation, arguments: args };
  };
  const execute = async (input: WorkspaceToolCall, transaction: boolean): Promise<string> => {
    check();
    const normalized = normalize(input), p = normalized.arguments;
    if (normalized.tool === "model_transaction") throw Error("不允许嵌套三维事务。");
    if (normalized.tool === "undo" || normalized.tool === "redo") {
      if (transaction) throw Error("三维事务不能包含undo/redo。");
      historyOperation = normalized.tool;
      knownKeys(p, []);
      const d = requireCurrent(), kind = normalized.tool,
        history = histories.get(historyKey(options.projectID, d.id)), entry = history?.[kind].at(-1);
      if (!entry) throw Error("当前没有可用的AI操作历史；手动编辑可使用工作区撤销。");
      const expected = kind === "undo" ? entry.after : entry.before;
      if (fingerprint(d) !== fingerprint(expected)) throw Error("源模型在此AI操作后已变化，未覆盖后续编辑；可在工作区使用撤销。");
      install(structuredClone(kind === "undo" ? entry.before : entry.after));
      return receipt({ operation: kind, id: d.id, staged: true });
    }
    if (normalized.tool === "import_project_file") {
      knownKeys(p, ["path"]);
      if (!options.projectFiles) throw Error("当前环境没有项目文件接口。");
      const source = await options.projectFiles.read(options.projectID, text(p.path, "path", 2000));
      check();
      const model = await readModelFile(source.name, source.bytes, options.perform, signal);
      check();
      const next = install({ ...model, id: uid(), originals: [{ name: source.name, blob: new Blob([new Uint8Array(source.bytes)]) }] });
      currentID = next.id; selected = [];
      return receipt({ imported: source.path, id: next.id, atoms: next.atoms.length, warnings: next.warnings });
    }
    if (normalized.tool === "export_project_file") {
      if (transaction) throw Error("文件导出请在模型事务成功后单独执行。");
      knownKeys(p, ["path", "format"]);
      if (!options.projectFiles) throw Error("当前环境没有项目文件接口。");
      const format = text(p.format, "format", 20).toLowerCase();
      if (!(modelExportFormats as readonly string[]).includes(format)) throw Error("不支持此三维导出格式。");
      const result = await writeModelFile(requireCurrent(), format as typeof modelExportFormats[number], options.perform, signal);
      check();
      const output = await options.projectFiles.write(options.projectID, text(p.path, "path", 2000), result.bytes);
      check();
      return receipt({ exported: output.path, bytesWritten: output.bytesWritten, warnings: result.warnings });
    }
    if (normalized.tool === "model_context" && !currentID && !staged.size) {
      knownKeys(p, ["offset", "limit"]);
      return receipt({ current: null, projectID: options.projectID, message: "当前为空白三维建模工作区。" });
    }
    return core.execute(normalized, signal);
  };

  let output: string;
  if (call.tool === "model_transaction") {
    const p = call.arguments;
    knownKeys(p, ["model_id", "steps", "follow"]);
    target(p.model_id);
    if (p.follow !== undefined) follow = booleanValue(p.follow, "follow");
    if (!Array.isArray(p.steps) || !p.steps.length || p.steps.length > 20) throw Error("steps需要1至20个固定工具步骤。");
    const results: Array<{ tool: string; text: string }> = [];
    for (let index = 0; index < p.steps.length; index++) {
      const step = toolObject(p.steps[index], "step"); knownKeys(step, ["tool", "arguments"]);
      const nested = { tool: text(step.tool, "tool", 80), arguments: toolObject(step.arguments ?? {}) };
      try { results.push({ tool: nested.tool, text: await execute(nested, true) }); }
      catch (error) { throw Error(`第${index + 1}步失败，全部${p.steps.length}步均未保存：${error instanceof Error ? error.message : String(error)}`); }
    }
    output = receipt({ steps: results, atomic: true });
    follow = p.follow === undefined ? true : booleanValue(p.follow, "follow");
  } else output = await execute(call, false);
  check();
  const next = [...changes.values()];
  if (next.length) {
    await options.commit(originals, next, follow ? currentID : options.sourceID === "workspace" ? undefined : options.sourceID, signal);
    check();
    for (const changed of next) {
      const before = originals.find(d => d.id === changed.id);
      if (!before) continue;
      const key = historyKey(options.projectID, changed.id), history = histories.get(key) ?? { undo: [], redo: [] };
      if (historyOperation) {
        const kind = historyOperation, entry = history[kind].pop()!;
        history[kind === "undo" ? "redo" : "undo"].push(entry);
      } else { history.undo.push({ before, after: changed }); history.undo = history.undo.slice(-80); history.redo = []; }
      histories.set(key, history);
    }
  }
  return { text: receipt({ projectID: options.projectID, saved: next.length > 0, currentID, result: output }), currentID, follow, changes: next, selected };
}

export function createModelingAutomationTools(options: () => ModelingAutomationOptions): WorkspaceTools {
  return { specification: modelingAutomationSpecification, execute: async (call, signal) => (await executeModelingAutomation(call, options(), signal)).text };
}
