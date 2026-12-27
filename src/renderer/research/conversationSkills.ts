import type { IconName } from "../components/Icon";
import { localFileTools } from "./localFiles";
import { WORKSPACE_IDS, type WorkspaceID } from "../components/libraryState";
import { LITERATURE_AGENT_TOOL_NAMES } from "./literatureAgentTools";
import { researchSkill } from "./researchSkill";
import type { ConversationContext, ResearchToolCall } from "./types";
import { calculatorManifest } from "../../skills/data/calculator/manifest";

export type ConversationSkillID =
  | "calculator"
  | "experiment"
  | "design"
  | "separate"
  | "optimization"
  | "research"
  | "deepresearch"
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
  command: `/${ConversationSkillID | "knowledge" | "lookup"}`;
  title: string;
  description: string;
  example?: string;
  icon: IconName;
  workspace?: WorkspaceID;
  /** Optional target Level-3 subpage when opening this skill or resolving a hidden alias. */
  defaultSubpage?: string;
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
  ...localFileTools,
  "get_project_local_folder",
  "bind_project_local_folder",
  "list_literature_folders",
  "create_literature_folder",
  "assign_folder_to_project",
  "create_project",
  "save_note",
  ...LITERATURE_AGENT_TOOL_NAMES,
  "search_literature",
  "read_tool_result",
  "read_paper",
  "read_docx",
  "ocr_scan",
  "read_knowledge",
  "citation_search",
  "citation_expand",
  "citation_compare",
  "read_citation_network",
  "analyze_data",
  "calculate_math",
  "analyze_spectrum",
  "spectrum_interpretation",
  "analyze_molecule",
  "analyze_volume",
  "reactio_draw",
  "reactio_import",
  "modeling_tool",
  "experiment_plan_workflow",
  "experiment_run_workflow",
  "design_generate_plan",
  "separate_plan_purification",
  "optimization_recommend_next",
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
  "calculator",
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
  "citation-network",
  "hplc",
  "reaction",
]);

const workspaceAliases = new Map([
  ["calc","calculator"],
  ["data","analysis"], ["model","modeling"], ["structure","molecules"], ["draw","drawing"],
  ["project","projects"], ["knowledge","concepts"], ["preview","library"], ["research","research-runs"],
  ["spectrum","spectroscopy"],
  ["lookup","literature"],
]);
export function canonicalWorkspace(name: string) {
  return workspaceAliases.get(name) ?? name;
}

const VALID_WORKSPACES = new Set<string>([
  ...WORKSPACE_IDS,
  "preview",
  "spectrum",
  "design",
  "separate",
  "optimization",
]);

/**
 * Visible conversation skills shown in the `/` slash picker and Skills catalog.
 * Note: standalone `/hplc` is intentionally removed from this visible picker list
 * and resolved transparently as a hidden backward-compatible alias to `/spectrum` (`hplc-analysis`).
 */
export const conversationSkills: readonly ConversationSkill[] = [
  {
    id: "experiment",
    command: "/experiment",
    title: "Experiment",
    icon: "flask",
    description:
      "多智能体化学实验研究总控平台，按需编排文献调研、首轮实验设计（Design）、光谱/HPLC 定量（Spectrum）、贝叶斯优化（Optimization）与分离纯化（Separate）。",
    example: "帮我研究 HMF 到 DFF 的选择性氧化并规划首轮实验",
    workspace: "experiment",
    defaultSubpage: "overview",
    tools: [
      "experiment_plan_workflow",
      "experiment_run_workflow",
      "design_generate_plan",
      "separate_plan_purification",
      "optimization_recommend_next",
      "list_reaction_projects",
      "read_reaction_project",
      "create_photoreaction_bo_project",
      "backfill_hplc_to_reaction",
      "screen_reaction_conditions",
      "rank_reaction_conditions",
      "list_hplc_batches",
      "read_hplc_batch",
      "open_workspace",
    ],
    aliases: ["实验", "实验总控", "多智能体实验"],
  },
  {
    id: "design",
    command: "/design",
    title: "Design",
    icon: "flask",
    description:
      "首轮实验因子设计（全因子、部分因子、Plackett-Burman、拉丁超立方、Sobol 序列）、精确计量移液表与实验 SOP 生成。",
    example: "设计 HMF 选择性氧化的首轮实验，考察温度 60-110°C、时间 2-8h",
    workspace: "experiment",
    defaultSubpage: "design",
    tools: [
      "design_generate_plan",
      "screen_reaction_conditions",
      "open_workspace",
    ],
    aliases: ["doe", "首轮实验", "实验设计", "因子设计"],
  },
  {
    id: "separate",
    command: "/separate",
    title: "Separate",
    icon: "molecule",
    description:
      "基于化合物极性描述符与 TLC 薄层图像 Rf 自动识别，推荐正反相洗脱体系并生成快速硅胶柱层析装柱与梯度收集方案。",
    example: "为 DFF 与残余 HMF 粗产物（180 mg）推荐洗脱剂与硅胶柱层析梯度",
    workspace: "experiment",
    defaultSubpage: "separate",
    tools: [
      "separate_plan_purification",
      "open_workspace",
    ],
    aliases: ["tlc", "purification", "分离", "纯化", "柱层析", "过柱"],
  },
  {
    id: "optimization",
    command: "/optimization",
    title: "Optimization",
    icon: "chart",
    description:
      "自动读取 Design 与 Spectrum 定量产率/选择性，运行高斯过程代理模型（EI / TS / q-EHVI）及隔离式 EDBO+ / Atlas 引擎推荐下一轮实验。",
    example: "基于当前项目已定量的产率与选择性推荐下一轮 3 组帕累托候选条件",
    workspace: "experiment",
    defaultSubpage: "optimization",
    tools: [
      "optimization_recommend_next",
      "rank_reaction_conditions",
      "create_photoreaction_bo_project",
      "backfill_hplc_to_reaction",
      "open_workspace",
    ],
    aliases: ["bo", "edbo", "edboplus", "atlas", "贝叶斯优化", "条件优化", "多目标优化"],
  },
  {
    id:"deepresearch",
    command:"/deepresearch",
    title:"Deep Research",
    icon:"search",
    description:"独立拆分调研问题，多轮查阅网页与论文、补查相反证据并生成带引文的报告。",
    example:"图神经网络在小样本任务中有何优势和局限？",
    workspace:"deepresearch",
    tools:[],
    aliases:["deep-research","deep research","深度调研","深度研究"],
  },
  {
    id: "research",
    command: researchSkill.command,
    title: "Research",
    icon: "flask",
    description: "发起六阶段多智能体调研，在研究工作台查看依据和工具回执。",
    example: "比较这批 UPLC 数据的产率",
    workspace: "research-runs",
    tools: [],
    aliases: ["调研", "多智能体调研", "研究记录", "调研记录"],
  },
  {
    id: "project",
    command: "/project",
    title: "项目与笔记",
    icon: "folder",
    description:
      "查找、读取和分析本地文件，确认后创建目录、新建或修改文本，也可管理项目资料和笔记。",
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
      ...localFileTools,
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
    aliases: ["projects", "workspace", "files", "项目", "资料", "笔记", "文件夹", "工作区"],
  },
  {
    id: "literature",
    command: "/literature",
    title: "Literature",
    icon: "search",
    description:
      "联网查找论文、核验 DOI、检索公开网页和 PDF 片段、追踪引文。点击论文标题前往原站。",
    example: "检索二苯甲酮光还原的最新高被引论文并核验 DOI",
    workspace: "literature",
    tools: [
      "paper_search_query",
      "paper_verify_doi",
      "paper_search_snippets",
      "paper_citations",
      "paper_open_in_preview",
      "public_paper_lookup",
      "verify_bibliography_citations",
      "search_literature",
      "open_workspace",
    ],
    aliases: [
      "papers",
      "/lookup",
      "openalex",
      "文献检索",
      "查文献",
      "论文查阅",
      "论文查阅台",
      "七源查阅",
      "公开学术检索",
      "引文打假",
    ],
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
    id:"calculator",command:"/calculator",title:"图形计算器",icon:"calculator",workspace:"calculator",
    description:calculatorManifest.description,example:calculatorManifest.quickPrompts[0],
    namespaces:["calculator","analysis"],tools:["calculate_math","list_project_assets","inspect_asset","open_workspace"],
    aliases:["calc","math","数学","计算器","图形计算器","graphing calculator","desmos","数学计算器","科学计算","绘图计算器","函数绘图","解方程","数理方程","微积分","线性代数","矩阵运算","微分方程"],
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
    tools: [
      "list_project_assets",
      "inspect_asset",
      "analyze_data",
      "open_workspace",
    ],
    aliases: ["analysis", "数据分析", "统计"],
  },
  {
    id: "spectrum",
    command: "/spectrum",
    title: "Spectrum",
    icon: "spectrum",
    description:
      "统一光谱与 HPLC 色谱定量平台：支持多厂商仪器导入（OpenReadout）、基线校正与解卷积（MOCCA2）、DAD 峰纯度、RAR/ZIP/PDF 批量 HPLC 定量及产率曲线。",
    example: "生成二苯甲醇的产率随着各个pdf编号的曲线",
    workspace: "spectroscopy",
    defaultSubpage: "overview",
    namespaces: ["spectroscopy", "hplc"],
    tools: [
      "list_project_assets",
      "inspect_asset",
      "analyze_spectrum",
      "spectrum_interpretation",
      "list_hplc_batches",
      "read_hplc_batch",
      "import_hplc_archive",
      "plot_hplc_curve",
      "open_workspace",
    ],
    aliases: [
      "spectroscopy",
      "uplc",
      "chromatography",
      "谱图",
      "光谱",
      "液相",
      "色谱",
    ],
  },
  {
    id: "structure",
    command: "/structure",
    title: "Structure",
    icon: "molecule",
    description: "查看并调整轨迹的原子追踪、标注、配色、成键截断与周期复制，计算 RMSD、回转半径、距离和角度。",
    example: "计算当前轨迹的 RMSD 和回转半径",
    workspace: "molecules",
    namespaces: ["molecules"],
    tools: [
      "list_project_assets",
      "inspect_asset",
      "analyze_molecule",
      "open_workspace",
    ],
    aliases: ["molecule", "molecules", "分子", "结构", "轨迹"],
  },
  {
    id: "draw",
    command: "/draw",
    title: "Draw",
    icon: "drawing",
    description:
      "绘制分子和反应式，支持二维图与三维模型联动、导入和下载 ChemDraw 文件。",
    example: "反应 CCO>>CC=O",
    workspace: "drawing",
    namespaces: ["drawing", "reactio-draw"],
    tools: [
      "list_project_assets",
      "inspect_asset",
      "reactio_draw",
      "reactio_import",
      "modeling_tool",
      "open_workspace",
    ],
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
    tools: [
      "list_project_assets",
      "inspect_asset",
      "modeling_tool",
      "open_workspace",
    ],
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
    tools: [
      "list_project_assets",
      "inspect_asset",
      "analyze_volume",
      "open_workspace",
    ],
    aliases: ["wave", "波函数", "体数据"],
  },
  {
    id: "reaction",
    command: "/reaction",
    title: "反应与实验 (历史项目)",
    icon: "flask",
    description:
      "读取历史反应项目和 UPLC/HPLC 结果，支持一键迁移至统一 Experiment 存储或执行兼容候选排序。",
    example: "根据当前项目的实测结果给出下一轮候选",
    workspace: "experiment",
    defaultSubpage: "history",
    tools: [
      "list_reaction_projects",
      "read_reaction_project",
      "create_photoreaction_bo_project",
      "backfill_hplc_to_reaction",
      "screen_reaction_conditions",
      "rank_reaction_conditions",
      "open_workspace",
    ],
    aliases: ["反应","历史反应","反应项目"],
  },
  {
    id: "terminal",
    command: "/terminal",
    title: "Terminal",
    icon: "terminal",
    description:
      "打开本地 PowerShell / CMD 或 SSH/SFTP 远程终端，并支持 AI 直接执行终端命令与读取输出。",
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
    aliases: ["偏好设置","软件设置","模型设置","应用设置"],
    icon: "settings",
    description: "打开模型、主题与应用设置。",
    tools: [],
  },
];

const HIDDEN_BACKWARD_COMPATIBLE_ALIASES: Readonly<
  Record<
    string,
    {
      targetId: ConversationSkillID;
      defaultSubpage?: string;
      command?: ConversationSkill["command"];
    }
  >
> = {
  hplc: { targetId: "spectrum", defaultSubpage: "hplc-analysis" },
  lookup: { targetId: "literature", defaultSubpage: "lookup", command: "/lookup" },
};

const LITERATURE_LOOKUP_ALIASES = new Set([
  "论文查阅",
  "论文查阅台",
  "七源查阅",
  "公开学术检索",
  "引文打假",
]);

export const findConversationSkill = (
  id: string,
): ConversationSkill | undefined => {
  const normalized = id.trim().replace(/^\/+/, "").toLowerCase();
  if (!normalized) return undefined;
  if (["knowledge", "知识网络", "知识图谱", "引用网络"].includes(normalized)) {
    const base = conversationSkills.find(skill => skill.id === "preview")!;
    return { ...base, title: "知识网络", command: "/knowledge", workspace: "concepts", defaultSubpage: "knowledge-network" };
  }

  const hidden = HIDDEN_BACKWARD_COMPATIBLE_ALIASES[normalized];
  if (hidden) {
    const target = conversationSkills.find(
      (skill) => skill.id === hidden.targetId,
    );
    return target
      ? {
          ...target,
          ...(hidden.command ? { command: hidden.command } : {}),
          ...(hidden.defaultSubpage
            ? { defaultSubpage: hidden.defaultSubpage }
            : {}),
        }
      : undefined;
  }

  const direct = conversationSkills.find(
    (skill) =>
      skill.id === normalized ||
      skill.title.replace(/\s/g,"").toLowerCase() === normalized.replace(/\s/g,"") ||
      toolTitles[skill.id]?.toLowerCase() === normalized ||
      skill.aliases?.some((alias) => alias.toLowerCase() === normalized),
  );
  if (
    direct &&
    direct.id === "spectrum" &&
    ["uplc", "chromatography", "液相", "色谱"].includes(normalized)
  ) {
    return { ...direct, defaultSubpage: "hplc-analysis" };
  }
  if (
    direct &&
    direct.id === "literature" &&
    LITERATURE_LOOKUP_ALIASES.has(normalized)
  ) {
    return { ...direct, command: "/lookup", defaultSubpage: "lookup" };
  }
  return direct;
};

export const toolTitles: Partial<Record<ConversationSkillID | "knowledge", string>> = {
  calculator:"图形计算器",
  experiment: "实验工作流", design: "实验设计", separate: "分离纯化", optimization: "条件优化",
  deepresearch:"深度调研", research: "多智能体调研", reaction: "历史反应项目", literature: "文献检索", preview: "论文阅读",
  data: "数据分析", spectrum: "光谱与色谱", structure: "结构与轨迹", draw: "分子与反应式绘图",
  model: "三维建模", wavefunction: "波函数分析", terminal: "终端与文件传输",
  hplc: "HPLC 批量分析", knowledge: "知识网络", project: "项目与笔记", settings: "设置",
};

export function parseConversationSkill(text: string) {
  const deep=text.trim().match(/^(?:请|帮我|给我|我想|用|做|进行|启动|开启|发起|一次|一份|做个|一下|使用|\s)*(?:深度调研|深度研究|\/?deep[ -]?research\b)(?:一下|一份|关于|模式)?[\s:：，,]*(.*)$/isu);
  if(deep&&!/^(?:是什么|是啥|怎么用|和.{0,16}区别|有哪些功能|有什么用|是什么意思)/.test(deep[1].trim()))
    return {skill:findConversationSkill("deepresearch")!,topic:deep[1].trim()};
  const open = /^(?:(?:请|麻烦)?(?:帮我|给我)?(?:打开|进入|切换到|切到|带我去)|(?:please +)?(?:open|show|go to) +)\s*([^。！!]+?)(?:界面|页面|面板)?[。！!]?$/iu.exec(text.trim());
  if (open) {
    const label = open[1].replace(/\s/g, "").toLowerCase();
    const key = Object.entries(toolTitles).find(([,title]) => title.replace(/\s/g, "").toLowerCase() === label)?.[0];
    const skill = findConversationSkill(key ?? label);
    if (skill && (skill.workspace || skill.id === "settings")) return {skill, topic:""};
  }
  if (/^(?:\/preview\s+(?:打开)?|(?:请|帮我|请帮我)?(?:打开|进入|切换到))(?:知识网络|知识图谱|引用网络)[。！!]?$/u.test(text.trim())) {
    const base=findConversationSkill("preview")!;
    const target:ConversationSkill={...base,title:"知识网络",workspace:"concepts",defaultSubpage:"knowledge-network"};
    return {skill:target,topic:""};
  }
  const match = text.trim().match(/^\/([^\s/]+)(?:\s+([\s\S]+))?$/);
  const skill = match && findConversationSkill(match[1].toLowerCase());
  return skill && match ? { skill, topic: match[2]?.trim() ?? "" } : undefined;
}

export function isLocalSkillInvocation(
  invocation: NonNullable<ReturnType<typeof parseConversationSkill>>,
): boolean {
  return (
    invocation.skill.id === "settings" ||
    (!invocation.topic && !!invocation.skill.workspace)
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
    [
      skill.command,
      skill.title,
      skill.description,
      ...(skill.aliases ?? []),
    ].some((value) => value.toLowerCase().includes(normalized)),
  );
}

/**
 * Open tool interface ("放开接口"):
 * Any registered skill or open tool in `OPEN_SKILL_TOOLS` (or declared on `skill.tools`)
 * is permitted so natural-language conversations and cross-skill multi-tool workflows
 * can chain analysis, project/folder, Experiment/Design/Separate/Optimization, Literature, Preview reader, Spectrum/HPLC, terminal, and navigation tools freely.
 * Unregistered or hallucinated tool names/targets are still rejected cleanly.
 */
export function checkSkillToolAccess(
  skill: ConversationSkill,
  call: ResearchToolCall,
): void {
  if (!skill.tools.includes(call.tool) && !OPEN_SKILL_TOOL_SET.has(call.tool)) {
    throw new Error(
      "未注册的工具：" + call.tool + "（不在开放技能工具接口范围内）。",
    );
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
    !VALID_WORKSPACES.has(canonicalWorkspace(String(call.arguments.workspace).trim()))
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
    skill.id === "research" || skill.id === "deepresearch" ||
    skill.id === "project" ||
    skill.id === "experiment" ||
    source.kind === "project"
  ) {
    return true;
  }
  if (
    skill.id === "design" ||
    skill.id === "separate" ||
    skill.id === "optimization"
  ) {
    return (
      source.kind === "reaction" ||
      source.kind === "hplc" ||
      source.kind === "spectrum" ||
      source.kind === "data" ||
      source.kind === "paper"
    );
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
  if (skill.id === "spectrum" || skill.id === "hplc") {
    return source.kind === "spectrum" || source.kind === "hplc";
  }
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
      } as Partial<Record<ConversationSkillID, string>>
    )[skill.id] === sourceKind
  );
}
