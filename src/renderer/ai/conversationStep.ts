import type { AIGenerateMessage, AIProgress, IlluminateAPI } from "../../shared/ipc";
import type { ResearchToolCall } from "../research/types";
import { waitForOperation } from "./operation";
import { drawingAfterAnnouncement, isToolMarkup, parseToolCall } from "./researchToolCalls";

type Step = {call:ResearchToolCall} | {answer:string};

// Some providers lift named operations from the modeling specification to
// top-level calls. Keep the normal modeling validation, scope and write gates.
const modelOperations = new Set([
  "list_models", "model_context", "get_capabilities", "build_model", "compute_model", "edit_model",
  "set_cell", "set_bond", "delete_bond", "add_atom", "set_atom", "delete_atoms", "select_atoms",
  "transform_atoms", "adjust_measurement", "model_transaction", "import_project_file", "export_project_file",
]);
function routed(call: ResearchToolCall): Step {
  return { call: modelOperations.has(call.tool)
    ? { action:"tool", tool:"modeling_tool", arguments:{ tool:call.tool, arguments:call.arguments } }
    : call };
}
interface StepOptions {
  ai: IlluminateAPI["ai"];
  system: string;
  history: AIGenerateMessage[];
  question: string;
  maxTokens?:number;
  signal: AbortSignal;
  progress: (value:AIProgress)=>void;
  status: (message:string)=>void;
}

/** Retries stop at the inference boundary. No tool or previous action is replayed. */
export async function conversationStep({ai,system,history,question,maxTokens=6000,signal,progress,status}:StepOptions):Promise<Step> {
  let received=false;
  const request=()=>waitForOperation(ai.generate(system,history,maxTokens,delta=>{
    if (signal.aborted) return;
    if (delta.delta) received=true;
    progress(delta);
  }), signal);
  signal.throwIfAborted();
  let output:string;
  try {
    output=await request();
  } catch (error) {
    signal.throwIfAborted();
    const message=error instanceof Error ? error.message : "";
    if (received || !/(?:无法连接 AI 服务|连接 AI 服务超时)，未收到服务响应/.test(message)) throw error;
    status("连接未建立，正在重试一次");
    await waitForOperation(new Promise<void>(resolve=>setTimeout(resolve,350)),signal);
    signal.throwIfAborted();
    output=await request();
  }
  signal.throwIfAborted();
  const call=parseToolCall(output) ?? drawingAfterAnnouncement(output,question);
  if (call) return routed(call);
  if (!output.trim()) throw Error("模型返回了空回复。");
  if (!isToolMarkup(output)) return {answer:output};

  // Re-plan from the original request and completed receipts only. In particular,
  // do not send a malformed batch back as a new user instruction.
  status("正在校正工具指令");
  const repair=await waitForOperation(ai.generate(system+[
    "\n本次仅返回一个完整 JSON 对象。上一次格式错误，没有执行其中的任何操作。",
    '如需工具，只提交下一步 {"action":"tool","tool":"名称","arguments":{}}。不要同时提交多个操作，等待执行回执。',
    '若无需操作，返回 {"action":"answer","answer":"给用户的具体答复"}。未收到回执的操作禁止宣称成功。',
    "绘制同一分子的二维图及三维模型只需提交 reactio_draw。不要添加前言、后记或 Markdown 围栏。",
  ].join("\n"),history,maxTokens,undefined,"json"),signal);
  signal.throwIfAborted();
  const corrected=parseToolCall(repair);
  if(corrected)return routed(corrected);
  try {
    const response=JSON.parse(repair);
    if (response?.action==="answer" && typeof response.answer==="string" && response.answer.trim()
      && Object.keys(response).length===2 && !isToolMarkup(response.answer))return {answer:response.answer};
  } catch { /* An incomplete or ambiguous envelope cannot be executed. */ }
  throw Error("模型未能返回单条有效指令，已停止本轮。请一次描述一个操作。");
}

export function callFingerprint(call:ResearchToolCall) {
  return call.tool+JSON.stringify(call.arguments,(_key,value)=>
    value && typeof value==="object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))) : value);
}
