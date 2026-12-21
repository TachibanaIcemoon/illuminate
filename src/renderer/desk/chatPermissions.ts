import type { Notebook } from "./domain";
import {
  toolTitles,
  canonicalWorkspace,
  conversationSkills,
  type ConversationSkillID,
} from "../research/conversationSkills";
import type { ResearchToolCall } from "../research/types";
import { isLocalWrite } from "../research/localFiles";

type Controls = Pick<Notebook, "chatDisabled" | "blockWrites" | "blockDownloads">;
const aliases: Record<string, ConversationSkillID> = {
  knowledge: "preview",
  folder: "preview",
  concepts: "preview",
  library: "preview",
  paper: "preview",
  hplc: "spectrum",
  spectroscopy: "spectrum",
  analysis: "data",
  molecule: "structure",
  molecules: "structure",
  drawing: "draw",
  modeling: "model",
  projects: "project",
  "research-runs": "research",
  favorites: "preview",
};
export function checkChatSkill(prefs: Controls | undefined, key: string | undefined) {
  if (!key) return;
  const id = Object.hasOwn(aliases, key) ? aliases[key] : (key as ConversationSkillID);
  if (prefs?.chatDisabled?.includes(id))
    throw Error(
      "当前项目已停用主对话技能「" + (toolTitles[id] ?? id) + "」。可在「技能 → 浏览全部」重新启用。",
    );
}

// Shared metadata helpers may be used by several skills. Map actions that
// change state to the specialist responsible for the operation.
export function checkChatCall(book: Controls | undefined, call: ResearchToolCall) {
  if (!book) return;
  const name = call.tool;
  if(name==="paper_download")throw Error("请点击论文标题，在原站自行下载。");
  if (
    book.blockWrites &&
    (isLocalWrite(name) ||
      name === "terminal_run_command" ||
      name === "terminal_open_session" ||
      name === "bind_project_local_folder")
  )
    throw Error("当前项目已禁止主对话修改工作目录或启动命令。");
  if (name === "open_workspace") {
    const target = String(call.arguments.workspace ?? call.arguments.name ?? "");
    checkChatSkill(book, canonicalWorkspace(target));
    return;
  }
  const specific: Record<string, string> = {
    read_docx: "docx",
    ocr_scan: "ocr",
    modeling_tool: "model",
    design_generate_plan: "design",
    optimization_recommend_next: "optimization",
    separate_plan_purification: "separate",
    screen_reaction_conditions: "design",
    rank_reaction_conditions: "optimization",
    backfill_hplc_to_reaction: "reaction",
    create_photoreaction_bo_project: "reaction",
    list_reaction_projects: "reaction",
    read_reaction_project: "reaction",
    list_hplc_batches: "spectrum",
    read_hplc_batch: "spectrum",
  };
  if (Object.hasOwn(specific, name)) return checkChatSkill(book, specific[name]);
  if (name.startsWith("paper_")) return checkChatSkill(book, "literature");
  if (name.startsWith("terminal_")) return checkChatSkill(book, "terminal");
  const owners = conversationSkills.filter((s) => s.tools.includes(name));
  if (owners.length === 1 || (owners.length && owners.every((s) => book.chatDisabled?.includes(s.id))))
    checkChatSkill(book, owners[0].id);
}
