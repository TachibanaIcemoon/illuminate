import type { LiteratureTabID } from "../../shared/literature/types";
import { calculatorManifest } from "../../skills/data/calculator/manifest";
import type { IconName } from "../components/Icon";
import type { WorkspaceID } from "../components/libraryState";
import type {
  Level1CategoryDefinition,
  Level1CategoryID,
  ModuleCategoryID,
  NonSkillModuleDefinition,
  SkillModuleDefinition,
  WorkspaceModuleMeta,
} from "./types";

export const LEVEL1_CATEGORIES: readonly Level1CategoryDefinition[] = [
  {
    id: "projects",
    label: "项目",
    icon: "folder",
    mode: "dropdown",
    description: "切换默认工作区或独立项目工作区，关联本地文件夹与模块化实验资料。",
  },
  {
    id: "explore",
    label: "探索",
    icon: "flask",
    mode: "dropdown",
    description:
      "多智能体实验研究总控（Experiment）、联网学术文献检索（Literature）、二维化学绘图（Draw）与三维原子建模（Model）。",
  },
  {
    id: "data",
    label: "数据",
    icon: "chart",
    mode: "dropdown",
    description:
      "PDF 阅读与知识网络（Preview）、统计分析（Data）、统一光谱与 HPLC 色谱定量（Spectrum）、分子结构与轨迹（Structure）及波函数体数据（Wavefunction）。",
  },
  {
    id: "terminal",
    label: "终端",
    icon: "terminal",
    mode: "direct",
    workspace: "terminal",
    command: "/terminal",
    description: "直接进入 PowerShell、CMD 或 SSH 终端，支持右侧 AI 实时执行命令。",
  },
] as const;

export const LITERATURE_SUBMODULES: ReadonlyArray<{
  readonly id: LiteratureTabID;
  readonly label: string;
  readonly subtitle: string;
  readonly icon: IconName;
}> = [
  {
    id: "search",
    label: "Search",
    subtitle: "联网文献检索与 DOI 核验",
    icon: "search",
  },
  {
    id: "lookup",
    label: "Paper Lookup",
    subtitle: "七源公开学术查阅与全格式题录净化",
    icon: "spark",
  },
  {
    id: "fulltext",
    label: "Full Text",
    subtitle: "正文片段与实验条件检索",
    icon: "document",
  },
  {
    id: "citations",
    label: "Citations",
    subtitle: "参考文献与施引文献追踪",
    icon: "network",
  },
] as const;

export const EXPERIMENT_MODULE: SkillModuleDefinition = {
  id: "experiment",
  category: "explore",
  title: "Experiment",
  label: "Experiment",
  badge: "Experiment",
  description:
    "多智能体化学实验研究总控，协同编排文献检索、首轮实验设计（Design）、光谱/HPLC 定量（Spectrum）、贝叶斯优化（Optimization）与分离纯化（Separate）。",
  workspace: "experiment",
  icon: "flask",
  isSkill: true,
  skillID: "experiment",
  command: "/experiment",
  quickPrompts: [
    "/experiment 帮我研究 HMF 到 DFF 的选择性氧化并生成首轮实验方案",
    "/experiment 基于最新导入的 HPLC 定量产率启动下一轮多目标贝叶斯优化",
    "查看当前实验项目的全流程数据谱系与待人工审核节点",
    "为当前粗产物设计 TLC 洗脱体系与硅胶柱层析纯化梯度",
  ],
};

export const LITERATURE_PLATFORM_MODULE: SkillModuleDefinition = {
  id: "literature",
  category: "explore",
  title: "Literature",
  label: "Literature",
  badge: "Literature",
  description:
    "联网检索文献、核对 DOI、查找原文片段与追踪引文，支持 WebVPN 访问原站。",
  workspace: "literature",
  icon: "search",
  isSkill: true,
  skillID: "literature",
  command: "/literature",
  quickPrompts: [
    "/literature 检索二苯甲酮光还原偶联的最新高被引文献并核验 DOI",
    "在论文正文中检索 ketyl radical quantum yield 相关实验方法片段",
    "查询 JACS、Angewandte Chemie 与 Nature Catalysis 的影响因子与中科院分区",
    "追踪目标 DOI 文献的参考文献与施引文献网络",
  ],
};

export const PREVIEW_READER_MODULE: SkillModuleDefinition = {
  id: "preview",
  category: "data",
  title: "Preview",
  label: "Preview",
  badge: "Preview",
  description:
    "本地 PDF 与补充材料阅读批注、AI 导读与笔记、文献文件夹项目关联及多文献知识网络。",
  workspace: "library",
  icon: "library",
  isSkill: true,
  skillID: "preview",
  command: "/preview",
  quickPrompts: [
    "总结当前论文的核心方法、关键数据与结论并标注页码",
    "提取当前论文中的实验条件、底物范围与产率指标",
    "列出所有文献文件夹及其与当前项目的关联情况",
    "识别扫描页文字或整理为项目读书笔记",
  ],
};

export const EXPLORE_MODULES: readonly SkillModuleDefinition[] = [
  EXPERIMENT_MODULE,
  LITERATURE_PLATFORM_MODULE,
  {
    id: "draw",
    category: "explore",
    title: "Draw",
    label: "Draw",
    badge: "Draw",
    description: "绘制分子结构与反应式，支持 SMILES 生成与 ChemDraw 图稿导入导出。",
    workspace: "drawing",
    icon: "drawing",
    isSkill: true,
    skillID: "draw",
    command: "/draw",
    quickPrompts: [
      "绘制二苯甲酮光还原生成二苯甲醇的反应式",
      "根据 SMILES 绘制目标分子结构并保存到当前项目",
      "列出当前项目已保存的二维化学结构图稿",
      "检查当前分子图稿中的官能团与结构信息",
    ],
  },
  {
    id: "model",
    category: "explore",
    title: "Model",
    label: "Model",
    badge: "Model",
    description: "三维原子与晶体建模、对称性分析及几何测量。",
    workspace: "modeling",
    icon: "cube",
    isSkill: true,
    skillID: "model",
    command: "/model",
    quickPrompts: [
      "检查当前三维原子模型的组成、晶胞与对称性",
      "测量当前三维模型中关键原子对的键长与键角",
      "列出当前项目中的三维结构模型与支持的计算操作",
      "分析当前晶体或分子模型的关键几何位点",
    ],
  },
] as const;

export const DATA_MODULES: readonly SkillModuleDefinition[] = [
  PREVIEW_READER_MODULE,
  {
    id: "data",
    category: "data",
    title: "Data",
    label: "Data",
    badge: "Data",
    description: "对实验与计算数据表执行统计汇总、线性回归拟合与分布分析。",
    workspace: "analysis",
    icon: "chart",
    isSkill: true,
    skillID: "data",
    command: "/data",
    quickPrompts: [
      "统计当前数据表各列的均值、标准差与极值",
      "对选定自变量与因变量执行线性回归拟合",
      "计算指定数据列的数值分布与分箱统计",
      "列出当前项目中的所有数据表资源",
    ],
  },
  {
    id: "spectrum",
    category: "data",
    title: "Spectrum",
    label: "Spectrum",
    badge: "Spectrum",
    description:
      "统一光谱与 HPLC 色谱定量平台：支持多厂商仪器导入（OpenReadout）、基线与解卷积（MOCCA2）、DAD 峰纯度、HPLC 批量定量及 UV/IR/Raman/NMR 解读。",
    workspace: "spectroscopy",
    icon: "spectrum",
    isSkill: true,
    skillID: "spectrum",
    command: "/spectrum",
    quickPrompts: [
      "汇总当前 HPLC 批次的标准曲线参数、定量产率与异常提示",
      "自动寻找当前谱图的主要特征峰并执行基线校正与积分面积计算",
      "对重叠共洗脱峰执行 Gaussian/EMG 解卷积并评估 DAD 峰纯度",
      "将批量定量产率同步至当前项目供 Optimization 直接调用",
    ],
  },
  {
    id: "structure",
    category: "data",
    title: "Structure",
    label: "Structure",
    badge: "Structure",
    description: "分析分子结构与动力学轨迹，计算 RMSD、回转半径及距离/角度集体变量。",
    workspace: "molecules",
    icon: "molecule",
    isSkill: true,
    skillID: "structure",
    command: "/structure",
    quickPrompts: [
      "计算当前结构或轨迹的 RMSD 与回转半径变化",
      "测量指定原子编号之间的距离、键角或二面角",
      "统计轨迹中目标配位原子的配位数随帧变化",
      "读取当前分子结构的原子坐标摘要与帧数信息",
    ],
  },
  {
    id: "wavefunction",
    category: "data",
    title: "Wavefunction",
    label: "Wavefunction",
    badge: "Wavefunction",
    description: "读取三维波函数与体数据网格，计算平面平均、极值与空间积分。",
    workspace: "wavefunction",
    icon: "wave",
    isSkill: true,
    skillID: "wavefunction",
    command: "/wavefunction",
    quickPrompts: [
      "计算当前三维场网格沿 Z 轴的平面平均与总积分",
      "读取当前波函数/体数据的网格极值与空间维度",
      "比较不同轴向上的电荷密度或势能平面平均分布",
      "列出当前项目已保存的波函数与体数据文件",
    ],
  },
  {
    id:"calculator",category:"data",title:"图形计算器",label:"图形计算器",badge:"图形计算器",
    description:calculatorManifest.description,workspace:"calculator",icon:"calculator",
    isSkill:true,skillID:"calculator",command:"/calculator",quickPrompts:calculatorManifest.quickPrompts!,
  },
] as const;

export const PREVIEW_KNOWLEDGE_ITEM: NonSkillModuleDefinition = {
  id: "knowledge-network",
  category: "data",
  title: "知识网络",
  label: "知识网络",
  badge: "知识网络",
  description: "跨单文件夹或多文件夹选择一篇或多篇文献，构建概念知识图谱与引用脉络网络。",
  workspace: "concepts",
  icon: "network",
  isSkill: false,
  command: undefined,
  quickPrompts: [
    "读取并归纳当前知识网络中多篇文献的核心共享概念",
    "检索目标论文并展开其前后向引用关联网络",
    "对比两篇核心论文的共同引用基础与学术演进路径",
    "总结跨文件夹所选文献之间的研究方法与结论关联",
  ],
};

export const LITERATURE_KNOWLEDGE_ITEM: NonSkillModuleDefinition =
  PREVIEW_KNOWLEDGE_ITEM;

export const TERMINAL_MODULE: SkillModuleDefinition = {
  id: "terminal",
  category: "terminal",
  title: "终端",
  label: "终端",
  badge: "终端",
  description: "切换 PowerShell、CMD 或 SSH 会话，支持 AI 直接调用命令行实时执行与解读。",
  workspace: "terminal",
  icon: "terminal",
  isSkill: true,
  skillID: "terminal",
  command: "/terminal",
  quickPrompts: [
    "查看当前终端会话列表与项目关联的工作目录",
    "在终端中列出当前目录文件并检查运行环境状态",
    "在当前终端执行命令并解读实时输出结果",
    "读取最近一次终端屏幕输出并排查报错原因",
  ],
};

export const ALL_SKILL_MODULES: readonly SkillModuleDefinition[] = [
  ...EXPLORE_MODULES,
  ...DATA_MODULES,
  TERMINAL_MODULE,
] as const;

const CATEGORY_LABELS: Record<ModuleCategoryID, string> = {
  projects: "项目",
  explore: "探索",
  data: "数据",
  literature: "探索",
  preview: "数据",
  terminal: "终端",
};

const PROJECTS_META: WorkspaceModuleMeta = {
  id: "projects",
  category: "projects",
  categoryLabel: CATEGORY_LABELS.projects,
  title: "项目",
  label: "项目",
  badge: "项目",
  description: "管理项目工作区、关联本地磁盘文件夹、浏览项目资料与实验笔记。",
  workspace: "projects",
  icon: "folder",
  isSkill: true,
  skillID: "project",
  command: "/project",
  quickPrompts: [
    "查看当前项目关联的本地文件夹路径与目录文件",
    "汇总当前项目已保存的数据、图稿与研究笔记",
    "列出文献文件夹并关联到当前研究项目",
    "将当前分析结论整理并保存为项目笔记",
  ],
};

const PREVIEW_FOLDER_META: WorkspaceModuleMeta = {
  id: "literature-folder",
  category: "data",
  categoryLabel: CATEGORY_LABELS.data,
  title: "文献文件夹",
  label: "文献文件夹",
  badge: "文献文件夹",
  description: "管理当前文件夹内的文献、关联研究项目，或一键选入知识网络分析。",
  workspace: "library",
  icon: "folder",
  isSkill: false,
  quickPrompts: [
    "总结当前文献文件夹内论文的核心主题与实验方法",
    "查看并调整当前文献文件夹关联的研究项目",
    "提取当前选中论文的关键数据与页码依据",
    "对比当前文件夹内多篇文献的共享概念与引用脉络",
  ],
};

const FAVORITES_META: WorkspaceModuleMeta = {
  id: "favorites",
  category: "data",
  categoryLabel: CATEGORY_LABELS.data,
  title: "收藏文献",
  label: "收藏",
  badge: "Preview",
  description: "快速阅读与对比已收藏的重点文献。",
  workspace: "favorites",
  icon: "star",
  isSkill: true,
  skillID: "preview",
  command: "/preview",
  quickPrompts: PREVIEW_READER_MODULE.quickPrompts,
};

// /research is reachable from chat and the toolbox, but is not a second
// Experiment entry in the main sidebar.
export const DEEP_RESEARCH_MODULE: SkillModuleDefinition = {
  id:"deepresearch",category:"explore",title:"Deep Research",label:"深度调研",badge:"深度调研",
  description:"从问题出发，多轮检索、核对原句、交叉比较并生成可追溯的报告。",
  workspace:"deepresearch",icon:"search",isSkill:true,skillID:"deepresearch",command:"/deepresearch",
  quickPrompts:["深度调研 图神经网络在小样本任务中的表现和局限","深度调研 不同储能技术的适用条件",
    "深度调研 光催化材料耐久性评估的争议","深度调研 可重复性研究中的常见偏差"],
};

export const RESEARCH_RUNS_MODULE: SkillModuleDefinition = {
  id: "research",
  category: "explore",
  title: "Research",
  label: "研究记录",
  badge: "六智能体调研",
  description: "查看调研进度、核对各阶段的依据和结果，回到原对话继续研究。",
  workspace: "research-runs",
  icon: "flask",
  isSkill: true,
  skillID: "research",
  command: "/research",
  quickPrompts: [
    "概括这次调研的结论和证据缺口",
    "找出与当前课题直接相关的论文，并说明原因",
    "区分已测结果与待验证的候选条件",
    "根据已有数据列出最值得复验的条件",
  ],
};

const REACTION_META: WorkspaceModuleMeta = {
  id: "reaction",
  category: "explore",
  categoryLabel: CATEGORY_LABELS.explore,
  title: "反应项目",
  label: "反应项目",
  badge: "Experiment",
  description:
    "构建光化学/催化反应多目标贝叶斯优化空间，一键从 Spectrum/HPLC 回填实测定量产率并闭环推荐下一轮条件。",
  workspace: "reaction",
  icon: "flask",
  isSkill: true,
  skillID: "experiment",
  command: "/experiment",
  quickPrompts: EXPERIMENT_MODULE.quickPrompts,
};

const LEGACY_HPLC_REDIRECT_META: WorkspaceModuleMeta = {
  id: "spectrum-hplc",
  category: "data",
  categoryLabel: CATEGORY_LABELS.data,
  title: "Spectrum · HPLC Analysis",
  label: "HPLC Analysis",
  badge: "Spectrum",
  description:
    "已统一并入 Spectrum 技能的 HPLC Analysis 子页面：批量解析 RAR/ZIP/PDF/XLSX 色谱数据，汇总定量产率并同步至 Optimization。",
  workspace: "hplc",
  icon: "spectrum",
  isSkill: true,
  skillID: "spectrum",
  command: "/spectrum",
  quickPrompts: DATA_MODULES[2]!.quickPrompts,
};

const GENERAL_CHAT_META: WorkspaceModuleMeta = {
  id: "new-chat",
  title: "新对话",
  label: "新对话",
  badge: "AI 助手",
  description:
    "开放自然语言接口，可直接调用项目、探索（Experiment / Literature / Draw / Model）、数据（Preview / Data / Spectrum / Structure / Wavefunction）与终端全部工具。",
  workspace: "research",
  icon: "chat",
  isSkill: false,
  quickPrompts: [
    "帮我研究 HMF 到 DFF 的选择性氧化并规划首轮 DoE 实验",
    "解析当前 Spectrum / HPLC 批次并生成主产物产率趋势曲线",
    "联网检索公开文献、核验 DOI 或分析知识网络引用关系",
    "在终端中检查当前目录文件并汇报环境状态",
  ],
};

const SKILLS_CATALOG_META: WorkspaceModuleMeta = {
  id: "skills",
  title: "研究技能",
  label: "研究技能",
  badge: "研究技能",
  description: "浏览并调用全部开放模块技能与工作区工具。",
  workspace: "skills",
  icon: "spark",
  isSkill: false,
  quickPrompts: GENERAL_CHAT_META.quickPrompts,
};

function toWorkspaceMeta(
  def: SkillModuleDefinition | NonSkillModuleDefinition,
): WorkspaceModuleMeta {
  return {
    id: def.id,
    category: def.category,
    categoryLabel: CATEGORY_LABELS[def.category],
    title: def.title,
    label: def.label,
    badge: def.badge,
    description: def.description,
    workspace: def.workspace,
    icon: def.icon,
    isSkill: def.isSkill,
    skillID: def.skillID,
    command: def.command,
    quickPrompts: def.quickPrompts,
  };
}

export function categoryForWorkspace(
  workspace: WorkspaceID,
  _activeFolderID?: string,
): Level1CategoryID | undefined {
  if (workspace === "projects") return "projects";
  if (workspace === "terminal") return "terminal";
  if (
    workspace === "experiment" ||
    workspace === "research-runs" ||
    workspace === "deepresearch" ||
    workspace === "reaction" ||
    workspace === "literature" ||
    workspace === "drawing" ||
    workspace === "modeling"
  ) {
    return "explore";
  }
  if (
    workspace === "library" ||
    workspace === "favorites" ||
    workspace === "concepts" ||
    workspace === "analysis" ||
    workspace === "calculator" ||
    workspace === "spectroscopy" ||
    workspace === "hplc" ||
    workspace === "molecules" ||
    workspace === "wavefunction"
  ) {
    return "data";
  }
  return undefined;
}

export function moduleMetaForWorkspace(
  workspace: WorkspaceID,
  activeFolderID?: string,
): WorkspaceModuleMeta {
  if (workspace === "projects") return PROJECTS_META;
  if (workspace === "library" && activeFolderID) return PREVIEW_FOLDER_META;
  if (workspace === "concepts") return toWorkspaceMeta(PREVIEW_KNOWLEDGE_ITEM);
  if (workspace === "terminal") return toWorkspaceMeta(TERMINAL_MODULE);
  const skillModule = ALL_SKILL_MODULES.find(
    (item) => item.workspace === workspace,
  );
  if (skillModule) return toWorkspaceMeta(skillModule);
  if (workspace === "favorites") return FAVORITES_META;
  if (workspace === "deepresearch") return toWorkspaceMeta(DEEP_RESEARCH_MODULE);
  if (workspace === "research-runs") return toWorkspaceMeta(RESEARCH_RUNS_MODULE);
  if (workspace === "reaction") return REACTION_META;
  if (workspace === "hplc") return LEGACY_HPLC_REDIRECT_META;
  if (workspace === "skills") return SKILLS_CATALOG_META;
  return GENERAL_CHAT_META;
}
