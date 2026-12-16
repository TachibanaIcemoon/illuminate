import type { IconName } from "./Icon";
import type { WorkspaceID } from "./libraryState";
import {
  conversationSkills, findConversationSkill, toolTitles as names, type ConversationSkill, type ConversationSkillID,
} from "../research/conversationSkills";

type ToolID = ConversationSkillID | "knowledge";
export interface ToolEntry {
  id: ToolID;
  title: string;
  skill: ConversationSkill;
}

// The sidebar and search share the same destinations, including the two
// shortcuts into Spectrum and Preview. Adding a skill also adds a tool.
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
  const knowledge = findConversationSkill("knowledge");
  if (hplc) available.set("hplc", { ...hplc, command: "/hplc", title: "HPLC" });
  if (knowledge) available.set("knowledge", { ...knowledge, icon: "network" });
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
