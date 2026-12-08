import type { IconName } from "../components/Icon";
import type { WorkspaceID } from "../components/libraryState";
import { researchSkill } from "./researchSkill";
import type { ConversationContext, ResearchToolCall } from "./types";

export type ConversationSkillID =
  | "research" | "project" | "literature" | "docx" | "ocr" | "knowledge" | "data" | "spectrum"
  | "molecule" | "draw" | "model" | "wavefunction" | "reaction" | "hplc" | "terminal" | "settings";

export interface ConversationSkill {
  id: ConversationSkillID;
  command: `/${ConversationSkillID}`;
  title: string;
  description: string;
  example?: string;
  icon: IconName;
  workspace?: WorkspaceID;
  workspaces?: readonly WorkspaceID[];
  namespaces?: readonly string[];
  tools: readonly string[];
  aliases?: readonly string[];
}

export const conversationSkills: readonly ConversationSkill[] = [
  {
    id: "research", command: researchSkill.command, title: "多智能体调研", icon: "flask",
    description: "发起六阶段调研，在研究工作台查看依据和工具回执。",
    example: "比较这批 UPLC 数据的产率", workspace: "research-runs", tools: [],
  },
  {
    id: "project", command: "/project", title: "项目与笔记", icon: "folder",
    description: "查找当前项目资料、阅读文本文件、创建项目或保存笔记。",
    example: "列出当前项目已保存的资料", workspace: "projects",
    namespaces: ["analysis", "spectroscopy", "drawing", "modeling", "wavefunction", "molecules", "files", "notes"],
    tools: ["list_projects", "list_project_assets", "inspect_asset", "list_project_files", "read_project_file", "read_docx", "ocr_scan", "create_project", "save_note", "open_workspace"],
    aliases: ["projects", "资料", "笔记"],
  },
  {
    id: "literature", command: "/literature", title: "文献与 PDF", icon: "library",
    description: "检索公开文献、读取绑定的 PDF，打开阅读与批注。",
    example: "总结当前论文的方法并标注页码", workspace: "library", workspaces: ["library", "favorites"],
    tools: ["search_literature", "read_paper", "read_docx", "ocr_scan", "open_workspace"], aliases: ["paper", "文献"],
  },
  {
    id: "docx", command: "/docx", title: "Word 正文", icon: "document",
    description: "在本地读取 DOCX 正文、章节标题和表格。",
    example: "Sources/研究笔记.docx", namespaces: ["files"], tools: ["read_docx"],
  },
  {
    id: "ocr", command: "/ocr", title: "扫描件识别", icon: "search",
    description: "离线识别扫描 PDF、PNG 或 JPEG，按页返回文字。",
    example: "Sources/扫描报告.pdf --pages 1-3", namespaces: ["files"], tools: ["ocr_scan"],
  },
  {
    id: "knowledge", command: "/knowledge", title: "知识网络", icon: "network",
    description: "查找论文、展开引用网络、并排对比并追踪有来源的关系路径。也可查看本地概念图。",
    example: "路径 10.1038/nature16961 | 10.1038/nature14236", workspace: "concepts",
    tools: ["citation_search", "citation_expand", "citation_compare", "read_citation_network", "read_knowledge", "read_paper", "open_workspace"],
  },
  {
    id: "data", command: "/data", title: "数据分析", icon: "chart",
    description: "对项目数据执行统计、回归或分布计算，并打开图表工作区。",
    example: "统计当前数据表各列并拟合线性趋势", workspace: "analysis", namespaces: ["analysis"],
    tools: ["list_project_assets", "inspect_asset", "analyze_data", "open_workspace"],
  },
  {
    id: "spectrum", command: "/spectrum", title: "谱图智能体", icon: "spectrum",
    description: "运行本地找峰、积分和拟合，将结果交给独立谱图智能体解读。",
    example: "列出当前谱图的主要峰和积分", workspace: "spectroscopy", namespaces: ["spectroscopy"],
    tools: ["list_project_assets", "inspect_asset", "analyze_spectrum", "open_workspace"],
    aliases: ["spectroscopy"],
  },
  {
    id: "molecule", command: "/molecule", title: "分子与轨迹", icon: "molecule",
    description: "读取实际结构，计算轨迹 RMSD、回转半径、距离和角度。",
    example: "计算当前轨迹的 RMSD 和回转半径", workspace: "molecules", namespaces: ["molecules"],
    tools: ["list_project_assets", "inspect_asset", "analyze_molecule", "open_workspace"],
  },
  {
    id: "draw", command: "/draw", title: "二维绘图", icon: "drawing",
    description: "在对话里绘制分子和反应式，预览图稿并导入或下载 ChemDraw 文件。",
    example: "反应 CCO>>CC=O", workspace: "drawing", namespaces: ["drawing", "reactio-draw"],
    tools: ["list_project_assets", "inspect_asset", "reactio_draw", "reactio_import", "open_workspace"],
    aliases: ["drawing"],
  },
  {
    id: "model", command: "/model", title: "三维建模", icon: "cube",
    description: "查看模型和对称性，调用已有的测量及建模操作。",
    example: "检查当前三维模型及其计算能力", workspace: "modeling", namespaces: ["modeling"],
    tools: ["list_project_assets", "inspect_asset", "modeling_tool", "open_workspace"],
    aliases: ["modeling"],
  },
  {
    id: "wavefunction", command: "/wavefunction", title: "波函数与体数据", icon: "wave",
    description: "读取实际场网格，计算平面平均与积分，查看波函数工作区。",
    example: "计算当前网格沿 Z 轴的平面平均", workspace: "wavefunction", namespaces: ["wavefunction"],
    tools: ["list_project_assets", "inspect_asset", "analyze_volume", "open_workspace"],
    aliases: ["wave"],
  },
  {
    id: "reaction", command: "/reaction", title: "反应与实验", icon: "flask",
    description: "读取实验和 UPLC 结果，筛选或排序候选，打开反应项目审核。",
    example: "根据当前项目的实测结果给出下一轮候选", workspace: "reaction",
    tools: ["list_reaction_projects", "read_reaction_project", "screen_reaction_conditions", "rank_reaction_conditions", "open_workspace"],
  },
  {
    id: "hplc", command: "/hplc", title: "HPLC 色谱与曲线", icon: "chart",
    description: "导入 RAR/ZIP 色谱包，汇总定量产率表格，并用自然语言生成趋势与对比曲线。",
    example: "生成二苯甲醇的产率随着各个pdf编号的曲线", workspace: "hplc", namespaces: ["hplc"],
    tools: ["list_hplc_batches", "read_hplc_batch", "import_hplc_archive", "plot_hplc_curve", "open_workspace"],
    aliases: ["uplc", "chromatography", "液相", "色谱"],
  },
  {
    id: "terminal", command: "/terminal", title: "终端与远程主机", icon: "terminal",
    description: "打开本地终端或 SSH/SFTP 远程计算与实验主机工作区。",
    example: "打开终端工作区", workspace: "terminal",
    tools: ["open_workspace"],
    aliases: ["ssh", "sftp", "shell", "终端"],
  },
  {
    id: "settings", command: "/settings", title: "设置", icon: "settings",
    description: "打开模型、主题与应用设置。",
    tools: [],
  },
];

export const findConversationSkill = (id: string) =>
  conversationSkills.find((skill) => skill.id === id || skill.aliases?.includes(id));

export function parseConversationSkill(text: string) {
  const match = text.trim().match(/^\/([^\s/]+)(?:\s+([\s\S]+))?$/);
  const skill = match && findConversationSkill(match[1].toLowerCase());
  return skill && match ? { skill, topic: match[2]?.trim() ?? "" } : undefined;
}

export function isLocalSkillInvocation(invocation: NonNullable<ReturnType<typeof parseConversationSkill>>): boolean {
  return invocation.skill.id === "settings" || (!invocation.topic && !!invocation.skill.workspace && invocation.skill.id !== "research");
}

export function skillDraft(skill: ConversationSkill, draft: string): string {
  const parsed = parseConversationSkill(draft);
  const argument = parsed ? parsed.topic : /^\/[^\s]*$/.test(draft.trim()) ? "" : draft.trim();
  return skill.command + " " + argument;
}

export function searchConversationSkills(query: string) {
  const normalized = query.trim().replace(/^\//, "").toLowerCase();
  return conversationSkills.filter((skill) =>
    [skill.command, skill.title, skill.description, ...(skill.aliases ?? [])]
      .some((value) => value.toLowerCase().includes(normalized)),
  );
}

export function checkSkillToolAccess(skill: ConversationSkill, call: ResearchToolCall): void {
  if (!skill.tools.includes(call.tool))
    throw new Error("该工具不属于 " + skill.command + " 的操作范围。");
  if (call.tool === "inspect_asset" && skill.namespaces && !skill.namespaces.includes(String(call.arguments.namespace)))
    throw new Error("此来源类型不属于当前技能。");
  if (call.tool === "open_workspace") {
    const workspaces = skill.workspaces ?? (skill.workspace ? [skill.workspace] : []);
    if (!workspaces.includes(call.arguments.workspace as WorkspaceID))
      throw new Error("此工作区不属于当前技能。");
  }
}

export function skillSourceMatches(skill: ConversationSkill, source: ConversationContext): boolean {
  if (skill.id === "research" || skill.id === "project" || source.kind === "project") return true;
  if (skill.id === "literature" || skill.id === "ocr") return source.kind === "paper" || (source.kind === "file" && source.namespace === "files");
  if (skill.id === "knowledge") return source.kind === "knowledge" || source.kind === "paper";
  if (skill.id === "reaction") return source.kind === "reaction";
  if (skill.id === "hplc") return source.kind === "hplc";
  if (source.namespace && skill.namespaces?.includes(source.namespace)) return true;
  return ({ data: "data", spectrum: "spectrum", molecule: "molecule", draw: "drawing", model: "modeling", wavefunction: "wavefunction", hplc: "hplc" } as
    Partial<Record<ConversationSkillID, ConversationContext["kind"]>>)[skill.id] === source.kind;
}
