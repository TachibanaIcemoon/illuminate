import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper } from "../../shared/models";
import { runAtomic } from "../modeling/engine";
import { executeModelingAutomation, modelingAutomationSpecification } from "../modeling/modelingAutomation";
import type { AtomicStructure } from "../modeling/types";
import { knownKeys, toolObject } from "../ai/toolContracts";
import { listDocuments, saveDocumentBatch } from "../workbench/persistence";
import { argumentString, boundedJSON } from "./context";
import { runDocumentTool } from "./documentTools";
import { executeReactioDrawingTool } from "./reactioDrawingTool";
import { executeTerminalTool, isTerminalToolName } from "./terminalTools";
import type { ConversationContext, ResearchAgentMode, ResearchToolCall } from "./types";

const workspaceToolDefinitions: Record<string, string> = {
  list_project_files: '{directory?:""} 列出当前项目工作目录和子目录。',
  read_project_file: '{path,offset?:0,limit?:12000} 分页读取当前项目 UTF-8 文本。',
  read_docx: '{path?:项目内DOCX相对路径,offset?:0,limit?:20000} 读取实际 Word 正文、标题和表格。省略路径时读取绑定文件。',
  ocr_scan: '{path?:项目文件相对路径,paperId?:本地论文ID,from?:1,to?:3,language?:chi_sim+eng} 离线识别扫描 PDF、PNG 或 JPEG。省略来源时用绑定资料。',
  reactio_draw: '{smiles,title?} 用 Reactio Draw 新建并保存图稿。分子用 SMILES，反应用反应 SMILES。按用户给出的结构与反应物、产物绘制。',
  modeling_tool: '{id?:真实三维模型ID,tool,arguments:{...}} 使用绑定模型或明确选择的真实模型 ID。\n' + modelingAutomationSpecification,
};

export function workspaceToolSpecification(allowed?: readonly string[]): string {
  const tools = Object.entries(workspaceToolDefinitions)
    .filter(([name]) => !allowed || allowed.includes(name))
    .map(([name, definition]) => name + " " + definition);
  return tools.length ? [
    "以下工具在绑定项目中运行。写入需要工作区内修改模式及用户明确请求。ID 和文件名从实际回执获取。",
    ...tools,
    "计划和事务完整成功后保存。导出在独立操作中进行。",
  ].join("\n") : "";
}

export const extendedResearchToolSpecification = workspaceToolSpecification();

interface ExtendedResearchOptions {
  projectID: string;
  context?: ConversationContext;
  mode: ResearchAgentMode;
  api: IlluminateAPI;
  papers?: readonly Paper[];
  signal: AbortSignal;
  sessionID?: string;
}
const modelSelections = new Map<string, string[]>();
const sessions = new Map<string, string>();

function isModelingReadTool(tool: string, args: Record<string, unknown>) {
  if (["list_models", "model_context", "get_capabilities", "measure"].includes(tool)) return true;
  if (tool === "compute_model") return ["symmetry", "sites"].includes(String(args.operation));
  if (tool === "edit_model") return ["capabilities", "symmetry", "sites", "measure"].includes(String(args.operation));
  return false;
}

/** Shared dispatch for persistent research chat, independent of any mounted workbench. */
export async function executeExtendedResearchTool(call: ResearchToolCall, options: ExtendedResearchOptions): Promise<string> {
  const { api, projectID, signal } = options;
  signal.throwIfAborted();
  if (isTerminalToolName(call.tool)) {
    return executeTerminalTool(call, {
      projectID,
      mode: options.mode,
      terminal: api.terminal,
      projectFiles: api.projectFiles,
      signal,
    });
  }
  if (call.tool === "read_docx" || call.tool === "ocr_scan") return runDocumentTool(call, options);
  if (call.tool === "reactio_draw" || call.tool === "reactio_import") {
    if (options.mode !== "workspace") throw Error("请在允许工作区内修改的对话中绘图。");
    return executeReactioDrawingTool(call, projectID, api.projectFiles, signal);
  }
  if (call.tool === "list_project_files") {
    knownKeys(call.arguments, ["directory"]);
    if (!api.projectFiles) throw Error("当前桌面程序不支持项目文件访问。");
    const directory = call.arguments.directory === undefined ? "" : argumentString(call, "directory", 1024);
    return boundedJSON(await api.projectFiles.list(projectID, directory));
  }
  if (call.tool === "read_project_file") {
    knownKeys(call.arguments, ["path", "offset", "limit"]);
    if (!api.projectFiles) throw Error("当前桌面程序不支持项目文件访问。");
    const path = argumentString(call, "path", 1024),
      offset = call.arguments.offset ?? 0, limit = call.arguments.limit ?? 12000;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 ||
        typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 20000)
      throw Error("文本分页范围无效，每次最多20000字符。");
    const file = await api.projectFiles.read(projectID, path);
    signal.throwIfAborted();
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes); }
    catch { throw Error("此文件不是UTF-8文本，请用对应格式工具读取。"); }
    if (text.includes("\0")) throw Error("此文件包含二进制数据，请用对应格式工具读取。");
    return boundedJSON({ path: file.path, totalCharacters: text.length, offset, text: text.slice(offset, offset + limit) });
  }
  if (call.tool !== "modeling_tool")
    throw Error("该工具尚未接入，未执行替代操作。");
  knownKeys(call.arguments, ["id", "tool", "arguments"]);
  const tool = argumentString(call, "tool", 80), args = toolObject(call.arguments.arguments ?? {});
  if (options.mode !== "workspace" && !isModelingReadTool(tool, args))
    throw Error("此对话为只读模式，未修改结构或导出文件。");
  const sourceID = call.arguments.id === undefined
    ? (options.sessionID ? sessions.get(options.sessionID) : undefined) ??
      (options.context?.kind === "modeling" ? options.context.sourceID : undefined)
    : argumentString(call, "id", 100);
  const documents = await listDocuments<AtomicStructure>("modeling", projectID);
  signal.throwIfAborted();
  const owner = {};
  const selectionKey = JSON.stringify([projectID, sourceID ?? (documents.length === 1 ? documents[0].id : "")]);
  const result = await executeModelingAutomation({ tool, arguments: args }, {
    projectID, sourceID, documents, selected: modelSelections.get(selectionKey), projectFiles: api.projectFiles,
    capabilities: tool === "get_capabilities" || (tool === "edit_model" && args.operation === "capabilities")
      ? await api.atomic?.capabilities() : undefined,
    perform: (request, requestSignal) => runAtomic(request, owner, requestSignal),
    commit: (expected, changes, _selectedID, requestSignal) =>
      saveDocumentBatch("modeling", projectID, expected, changes, requestSignal),
  }, signal);
  if (result.currentID) modelSelections.set(JSON.stringify([projectID, result.currentID]), result.selected);
  if (result.follow && result.currentID && options.sessionID) {
    sessions.set(options.sessionID, result.currentID);
    if (sessions.size > 100) sessions.delete(sessions.keys().next().value!);
  }
  return result.text;
}

