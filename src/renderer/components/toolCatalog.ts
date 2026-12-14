import type { IconName } from "./Icon";
import type { WorkspaceID } from "./libraryState";
import {
  conversationSkills, findConversationSkill, type ConversationSkill, type ConversationSkillID,
} from "../research/conversationSkills";

type ToolID = ConversationSkillID | "knowledge";
export interface ToolEntry {
  id: ToolID;
  title: string;
  skill: ConversationSkill;
}

// The sidebar and search share the same destinations, including the two
// shortcuts into Spectrum and Preview. Adding a skill also adds a tool.
const names: Partial<Record<ToolID, string>> = {
  experiment: "实验工作流", design: "实验设计", separate: "分离纯化", optimization: "条件优化",
  research: "多智能体调研", reaction: "历史反应项目", lookup: "论文查阅", literature: "文献检索", preview: "论文阅读",
  data: "数据分析", spectrum: "光谱与色谱", structure: "结构与轨迹", draw: "分子与反应式绘图",
  model: "三维建模", wavefunction: "波函数分析", terminal: "终端与文件传输",
  hplc: "HPLC 批量分析", knowledge: "知识网络",
};

const icons: Partial<Record<ToolID, IconName>> = {
  research: "spark", design: "grid", reaction: "note", hplc: "chart", ocr: "expand",
};

const order: { title: string; ids: ToolID[] }[] = [
  { title: "研究与实验", ids: ["research", "experiment", "design", "separate", "optimization", "reaction"] },
  { title: "文献与资料", ids: ["lookup", "literature", "preview", "knowledge", "docx", "ocr"] },
  { title: "分析与建模", ids: ["data", "spectrum", "hplc", "draw", "model", "structure", "wavefunction"] },
  { title: "其他工具", ids: ["project", "terminal", "settings"] },
];

function groupedTools() {
  const available = new Map<ToolID, ConversationSkill>(conversationSkills.map(skill => [skill.id, skill]));
  const hplc = findConversationSkill("hplc");
  const preview = findConversationSkill("preview");
  if (hplc) available.set("hplc", { ...hplc, command: "/hplc", title: "HPLC" });
  if (preview) available.set("knowledge", {
    ...preview, workspace: "concepts", defaultSubpage: "knowledge-network", title: "知识网络", icon: "network",
  });
  const groups = order.map(({ title, ids }) => {
    const tools: ToolEntry[] = [];
    for (const id of ids) {
      const skill = available.get(id);
      if (!skill) continue;
      tools.push({ id, title: names[id] ?? skill.title, skill: { ...skill, icon: icons[id] ?? skill.icon } });
      available.delete(id);
    }
    return { title, tools };
  });
  for (const [id, skill] of available) {
    groups[groups.length - 1].tools.push({ id, title: skill.title, skill });
  }
  return groups;
}

export const toolGroups = groupedTools();
export const tools = toolGroups.flatMap(group => group.tools);

export function currentTool(workspace: WorkspaceID, subpage?: string): ToolID | undefined {
  if (workspace === "experiment") {
    if (subpage === "history") return "reaction";
    if (subpage === "design" || subpage === "optimization" || subpage === "separate") return subpage;
    return "experiment";
  }
  if (workspace === "reaction") return "reaction";
  if (workspace === "hplc" || (workspace === "spectroscopy" && subpage === "hplc-analysis")) return "hplc";
  if (workspace === "paper-lookup") return "lookup";
  if (workspace === "favorites") return "preview";
  return tools.find(entry => entry.skill.workspace === workspace)?.id;
}
