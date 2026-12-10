import type { IconName } from "../components/Icon";
import { WORKSPACE_IDS, type WorkspaceID } from "../components/libraryState";
import { LITERATURE_AGENT_TOOL_NAMES } from "./literatureAgentTools";
import { researchSkill } from "./researchSkill";
import type { ConversationContext, ResearchToolCall } from "./types";

export type ConversationSkillID =
  | "research"
  | "project"
  | "literature"
  | "preview"
  | "docx"
  | "ocr"
  | "data"
  | "spectrum"
  | "structure"
  | "draw"
  | "model"
  | "wavefunction"
  | "reaction"
  | "hplc"
  | "terminal"
  | "settings";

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

export const OPEN_SKILL_TOOLS: readonly string[] = [
  "list_projects",
  "list_project_assets",
  "inspect_asset",
  "list_project_files",
  "read_project_file",
  "get_project_local_folder",
  "bind_project_local_folder",
  "list_literature_folders",
  "create_literature_folder",
  "assign_folder_to_project",
  "create_project",
  "save_note",
  ...LITERATURE_AGENT_TOOL_NAMES,
  "search_literature",
  "read_paper",
  "read_docx",
  "ocr_scan",
  "read_knowledge",
  "citation_search",
  "citation_expand",
  "citation_compare",
  "read_citation_network",
  "analyze_data",
  "analyze_spectrum",
  "spectrum_interpretation",
  "analyze_molecule",
  "analyze_volume",
  "reactio_draw",
  "reactio_import",
  "modeling_tool",
  "list_reaction_projects",
  "read_reaction_project",
  "create_photoreaction_bo_project",
  "backfill_hplc_to_reaction",
  "screen_reaction_conditions",
  "rank_reaction_conditions",
  "list_hplc_batches",
  "read_hplc_batch",
  "import_hplc_archive",
  "plot_hplc_curve",
  "terminal_list_sessions",
  "terminal_open_session",
  "terminal_run_command",
  "terminal_read_output",
  "open_workspace",
] as const;

const OPEN_SKILL_TOOL_SET = new Set<string>(OPEN_SKILL_TOOLS);

const OPEN_ASSET_NAMESPACES = new Set<string>([
  "analysis",
  "spectroscopy",
  "drawing",
  "reactio-draw",
  "modeling",
  "wavefunction",
  "molecules",
  "files",
  "notes",
  "citations",
  "hplc",
  "reaction",
]);

const VALID_WORKSPACES = new Set<string>([...WORKSPACE_IDS, "preview"]);

export const conversationSkills: readonly ConversationSkill[] = [
  {
    id: "research",
    command: researchSkill.command,
    title: "Research",
    icon: "flask",
    description: "发起六阶段多智能体调研，在研究工作台查看依据和工具回执。",
    example: "比较这批 UPLC 数据的产率",
    workspace: "research-runs",
    tools: [],
    aliases: ["调研", "多智能体调研"],
  },
  {
    id: "project",
    command: "/project",
    title: "项目与笔记",
    icon: "folder",
    description: "查找当前项目资料、关联本地文件夹、阅读文本文件、管理文献文件夹关联或保存笔记。",
    example: "列出当前项目已保存的资料与本地文件夹",
    workspace: "projects",
    namespaces: [
      "analysis",
      "spectroscopy",
      "drawing",
      "reactio-draw",
      "modeling",
      "wavefunction",
      "molecules",
      "files",
      "notes",
    ],
    tools: [
      "list_projects",
      "list_project_assets",
      "inspect_asset",
      "list_project_files",
      "read_project_file",
      "get_project_local_folder",
      "bind_project_local_folder",
      "list_literature_folders",
      "create_literature_folder",
      "assign_folder_to_project",
      "read_docx",
      "ocr_scan",
      "create_project",
      "save_note",
      "open_workspace",
    ],
    aliases: ["projects", "项目", "资料", "笔记", "文件夹"],
  },
  {
    id: "literature",
    command: "/literature",
    title: "Literature",
    icon: "search",
    description:
      "调用 PaperSearch 多源学术检索引擎查询论文、核验 DOI、检索正文片段、查期刊影响因子/分区、追踪引文并下载全文与 SI。",
    example: "检索二苯甲酮光还原的最新高被引论文并核验 DOI",
    workspace: "literature",
    tools: [
      "paper_search_query",
      "paper_verify_doi",
      "paper_search_snippets",
      "paper_journal_metrics",
      "paper_citations",
      "paper_download",
      "paper_open_in_preview",
      "search_literature",
      "open_workspace",
    ],
    aliases: ["papersearch", "paper-search", "papers", "文献检索", "查文献", "期刊分区"],
  },
  {
    id: "preview",
    command: "/preview",
    title: "Preview",
    icon: "library",
    description:
      "精读本地 PDF 与补充材料（SI）、管理文献文件夹与项目关联、识别扫描件，并探索多文献知识网络与引用脉络。",
    example: "总结当前论文的方法并标注页码",
    workspace: "library",
    workspaces: ["library", "favorites", "concepts"],
    tools: [
      "read_paper",
      "list_literature_folders",
      "create_literature_folder",
      "assign_folder_to_project",
      "read_docx",
      "ocr_scan",
      "read_knowledge",
      "citation_search",
      "citation_expand",
      "citation_compare",
      "read_citation_network",
      "open_workspace",
    ],
    aliases: ["pdf", "reader", "阅读", "预览", "文献阅读"],
  },
  {
    id: "docx",
    command: "/docx",
    title: "Word 正文",
    icon: "document",
    description: "在本地读取 DOCX 正文、章节标题和表格。",
    example: "Sources/研究笔记.docx",
    namespaces: ["files"],
    tools: ["read_docx"],
  },
  {
    id: "ocr",
    command: "/ocr",
    title: "扫描件识别",
    icon: "search",
    description: "离线识别扫描 PDF、PNG 或 JPEG，按页返回文字。",
    example: "Sources/扫描报告.pdf --pages 1-3",
    namespaces: ["files"],
    tools: ["ocr_scan"],
  },
  {
    id: "data",
    command: "/data",
    title: "Data",
    icon: "chart",
    description: "对项目数据执行统计、回归或分布计算，并打开图表工作区。",
    example: "统计当前数据表各列并拟合线性趋势",
    workspace: "analysis",
    namespaces: ["analysis"],
    tools: ["list_project_assets", "inspect_asset", "analyze_data", "open_workspace"],
    aliases: ["analysis", "数据分析", "统计"],
  },
  {
    id: "spectrum",
    command: "/spectrum",
    title: "Spectrum",
    icon: "spectrum",
    description: "运行本地找峰、积分和拟合，将结果交给独立谱图智能体解读。",
    example: "列出当前谱图的主要峰和积分",
    workspace: "spectroscopy",
    namespaces: ["spectroscopy"],
    tools: ["list_project_assets", "inspect_asset", "analyze_spectrum", "open_workspace"],
    aliases: ["spectroscopy", "谱图", "光谱"],
  },
  {
    id: "structure",
    command: "/structure",
    title: "Structure",
    icon: "molecule",
    description: "读取实际分子结构，计算轨迹 RMSD、回转半径、距离和角度。",
    example: "计算当前轨迹的 RMSD 和回转半径",
    workspace: "molecules",
    namespaces: ["molecules"],
    tools: ["list_project_assets", "inspect_asset", "analyze_molecule", "open_workspace"],
    aliases: ["molecule", "molecules", "分子", "结构", "轨迹"],
  },
  {
    id: "draw",
    command: "/draw",
    title: "Draw",
    icon: "drawing",
    description: "在对话里绘制分子和反应式，预览图稿并导入或下载 ChemDraw 文件。",
    example: "反应 CCO>>CC=O",
    workspace: "drawing",
    namespaces: ["drawing", "reactio-draw"],
    tools: ["list_project_assets", "inspect_asset", "reactio_draw", "reactio_import", "open_workspace"],
    aliases: ["drawing", "绘图", "二维绘图"],
  },
  {
    id: "model",
    command: "/model",
    title: "Model",
    icon: "cube",
    description: "查看三维原子模型和对称性，调用已有的测量及三维建模操作。",
    example: "检查当前三维模型及其计算能力",
    workspace: "modeling",
    namespaces: ["modeling"],
    tools: ["list_project_assets", "inspect_asset", "modeling_tool", "open_workspace"],
    aliases: ["modeling", "三维建模", "建模"],
  },
  {
    id: "wavefunction",
    command: "/wavefunction",
    title: "Wavefunction",
    icon: "wave",
    description: "读取实际场网格，计算平面平均与积分，查看波函数工作区。",
    example: "计算当前网格沿 Z 轴的平面平均",
    workspace: "wavefunction",
    namespaces: ["wavefunction"],
    tools: ["list_project_assets", "inspect_asset", "analyze_volume", "open_workspace"],
    aliases: ["wave", "波函数", "体数据"],
  },
  {
    id: "reaction",
    command: "/reaction",
    title: "反应与实验",
    icon: "flask",
    description: "读取实验和 UPLC/HPLC 结果，创建光还原多目标 BO 项目、一键回填定量数据并推荐下一轮候选。",
    example: "根据当前项目的实测结果给出下一轮候选",
    workspace: "reaction",
    tools: [
      "list_reaction_projects",
      "read_reaction_project",
      "create_photoreaction_bo_project",
      "backfill_hplc_to_reaction",
      "screen_reaction_conditions",
      "rank_reaction_conditions",
      "open_workspace",
    ],
    aliases: ["反应"],
  },
  {
    id: "hplc",
    command: "/hplc",
    title: "HPLC",
    icon: "chart",
    description: "导入 RAR/ZIP 色谱包，汇总定量产率表格，并用自然语言生成趋势与对比曲线。",
    example: "生成二苯甲醇的产率随着各个pdf编号的曲线",
    workspace: "hplc",
    namespaces: ["hplc"],
    tools: [
      "list_hplc_batches",
      "read_hplc_batch",
      "import_hplc_archive",
      "plot_hplc_curve",
      "open_workspace",
    ],
    aliases: ["uplc", "chromatography", "液相", "色谱"],
  },
  {
    id: "terminal",
    command: "/terminal",
    title: "Terminal",
    icon: "terminal",
    description: "打开本地 PowerShell / CMD 或 SSH/SFTP 远程终端，并支持 AI 直接执行终端命令与读取输出。",
    example: "在终端查看当前目录文件",
    workspace: "terminal",
    tools: [
      "terminal_list_sessions",
      "terminal_open_session",
      "terminal_run_command",
      "terminal_read_output",
      "open_workspace",
    ],
    aliases: ["ssh", "sftp", "shell", "powershell", "cmd", "终端"],
  },
  {
    id: "settings",
    command: "/settings",
    title: "设置",
    icon: "settings",
    description: "打开模型、主题与应用设置。",
    tools: [],
  },
];

export const findConversationSkill = (id: string) => {
  const normalized = id.trim().toLowerCase();
  return conversationSkills.find(
    (skill) =>
      skill.id === normalized ||
      skill.aliases?.some((alias) => alias.toLowerCase() === normalized),
  );
};

export function parseConversationSkill(text: string) {
  const match = text.trim().match(/^\/([^\s/]+)(?:\s+([\s\S]+))?$/);
  const skill = match && findConversationSkill(match[1].toLowerCase());
  return skill && match ? { skill, topic: match[2]?.trim() ?? "" } : undefined;
};

export function isLocalSkillInvocation(
  invocation: NonNullable<ReturnType<typeof parseConversationSkill>>,
): boolean {
  return (
    invocation.skill.id === "settings" ||
    (!invocation.topic &&
      !!invocation.skill.workspace &&
      invocation.skill.id !== "research")
  );
}

export function skillDraft(skill: ConversationSkill, draft: string): string {
  const parsed = parseConversationSkill(draft);
  const argument = parsed
    ? parsed.topic
    : /^\/[^\s]*$/.test(draft.trim())
      ? ""
      : draft.trim();
  return skill.command + " " + argument;
}

export function searchConversationSkills(query: string) {
  const normalized = query.trim().replace(/^\//, "").toLowerCase();
  return conversationSkills.filter((skill) =>
    [skill.command, skill.title, skill.description, ...(skill.aliases ?? [])].some(
      (value) => value.toLowerCase().includes(normalized),
    ),
  );
}

/**
 * Open tool interface ("放开接口"):
 * Any registered skill or open tool in `OPEN_SKILL_TOOLS` (or declared on `skill.tools`)
 * is permitted so natural-language conversations and cross-skill multi-tool workflows
 * can chain analysis, project/folder, Literature PaperSearch, Preview reader, HPLC, terminal, and navigation tools freely.
 * Unregistered or hallucinated tool names/targets are still rejected cleanly.
 */
export function checkSkillToolAccess(
  skill: ConversationSkill,
  call: ResearchToolCall,
): void {
  if (!skill.tools.includes(call.tool) && !OPEN_SKILL_TOOL_SET.has(call.tool)) {
    throw new Error("未注册的工具：" + call.tool + "（不在开放技能工具接口范围内）。");
  }
  if (
    call.tool === "inspect_asset" &&
    call.arguments.namespace !== undefined &&
    !OPEN_ASSET_NAMESPACES.has(String(call.arguments.namespace)) &&
    !skill.namespaces?.includes(String(call.arguments.namespace))
  ) {
    throw new Error("此来源类型尚未接入。");
  }
  if (
    call.tool === "open_workspace" &&
    call.arguments.workspace !== undefined &&
    !VALID_WORKSPACES.has(String(call.arguments.workspace))
  ) {
    throw new Error("工作区名称无效，未导航。");
  }
}

export function skillSourceMatches(
  skill: ConversationSkill,
  source: ConversationContext,
): boolean {
  const sourceKind = source.kind as string;
  if (
    skill.id === "research" ||
    skill.id === "project" ||
    source.kind === "project"
  ) {
    return true;
  }
  if (skill.id === "literature") {
    return (
      source.kind === "paper" ||
      sourceKind === "folder" ||
      sourceKind === "knowledge"
    );
  }
  if (skill.id === "preview" || skill.id === "ocr") {
    return (
      source.kind === "paper" ||
      sourceKind === "folder" ||
      (skill.id === "preview" && sourceKind === "knowledge") ||
      (source.kind === "file" && source.namespace === "files")
    );
  }
  if (skill.id === "reaction") return source.kind === "reaction";
  if (skill.id === "hplc") return source.kind === "hplc";
  if (skill.id === "terminal") {
    return sourceKind === "terminal" || source.kind === "file";
  }
  if (source.namespace && skill.namespaces?.includes(source.namespace)) {
    return true;
  }
  return (
    (
      {
        data: "data",
        spectrum: "spectrum",
        structure: "molecule",
        draw: "drawing",
        model: "modeling",
        wavefunction: "wavefunction",
        hplc: "hplc",
      } as Partial<Record<ConversationSkillID, string>>
    )[skill.id] === sourceKind
  );
}
