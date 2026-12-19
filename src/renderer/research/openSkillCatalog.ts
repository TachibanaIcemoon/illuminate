import type {
  IlluminateAPI,
  ProjectFilesAPI,
  ResearchPaperSearchResult,
} from "../../shared/ipc";
import type {
  CompoundSpectralFingerprint,
  LiteratureDrawHandoffPayload,
  LiteratureSotaPoint,
  LiteratureWatchKind,
  MeasuredExperimentPoint,
  MeasuredPeakComparisonInput,
  RecognizedChemicalEntity,
  ReconstructedPdfTable,
} from "../../shared/literature/advancedLookupContracts";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper, PaperFolder } from "../../shared/models";
import { knownKeys } from "../ai/toolContracts";
import type { WorkspaceID } from "../components/libraryState";
import type { PublicLiteratureCapableAPI } from "../lookup/paperLookupEngine";
import type { WorkspaceProject } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { argumentString, boundedJSON } from "./context";
import { LITERATURE_AGENT_TOOL_DEFINITIONS } from "./literatureAgentTools";
import type {
  ConversationContext,
  ResearchAgentMode,
  ResearchToolCall,
} from "./types";

export const PROJECT_FOLDER_TOOL_NAMES = [
  "get_project_local_folder",
  "bind_project_local_folder",
  "list_literature_folders",
  "create_literature_folder",
  "assign_folder_to_project",
] as const;

export const UNIFIED_EXPERIMENT_TOOL_NAMES = [
  "experiment_plan_workflow",
  "experiment_run_workflow",
  "design_generate_plan",
  "separate_plan_purification",
  "optimization_recommend_next",
] as const;

export type UnifiedExperimentToolName = (typeof UNIFIED_EXPERIMENT_TOOL_NAMES)[number];

export function isUnifiedExperimentToolName(tool: string): tool is UnifiedExperimentToolName {
  return (UNIFIED_EXPERIMENT_TOOL_NAMES as readonly string[]).includes(tool);
}

export type ProjectFolderToolName = (typeof PROJECT_FOLDER_TOOL_NAMES)[number];

export function isProjectFolderToolName(tool: string): tool is ProjectFolderToolName {
  return (PROJECT_FOLDER_TOOL_NAMES as readonly string[]).includes(tool);
}

export const LOOKUP_ADVANCED_TOOL_NAMES = [
  "lookup_extract_table_and_smiles",
  "lookup_extract_si_fingerprints",
  "lookup_watch_digest",
  "lookup_diagnose_sota_benchmark",
  "lookup_clean_bibliography",
] as const;

export type LookupAdvancedToolName = (typeof LOOKUP_ADVANCED_TOOL_NAMES)[number];

export function isLookupAdvancedToolName(tool: string): tool is LookupAdvancedToolName {
  return (LOOKUP_ADVANCED_TOOL_NAMES as readonly string[]).includes(tool);
}

export const OPEN_SKILL_TOOL_DEFINITIONS: Readonly<Record<string, string>> = {
  get_project_local_folder:
    '{"directory":""} 查询项目工作文件夹的关联状态，并列出其中的顶层或指定子目录文件。',
  bind_project_local_folder:
    "{} 在工作区内修改模式下打开系统文件夹选择器，为当前项目关联或更换本地磁盘文件夹。",
  list_literature_folders:
    "{} 列出所有文献文件夹、各文件夹内论文数量与标题，以及每个文件夹已关联的项目。",
  create_literature_folder:
    '{"name":"文件夹名称","projectId":"可选关联项目id"} 在工作区内修改模式下新建文献文件夹，并可自动关联到项目。',
  assign_folder_to_project:
    '{"folderId":"文献文件夹id或名称","projectId":"可选目标项目id，省略为当前项目","linked":true} 关联或解除文献文件夹与项目的绑定关系。',
  public_paper_lookup:
    '{"query":"课题、科学问题、关键词或 DOI","expandedQueries":["可选补充英文/机理检索词"],"openAccessOnly":false,"limit":12,"citationStyle":"gbt7714|acs|apa|bibtex|ris|csljson"} 优先并发调用 OpenAlex、Crossref、Europe PMC、PubMed (NCBI)、arXiv、Semantic Scholar、DBLP 七大免密钥公开学术接口检索去重论文、撤稿/勘误预警、OpenAlex 公开期刊指标、开放全文段落与标准引文。',
  lookup_paper_passages:
    '{"query":"检索词或双引号精确短语","folderId":"可选文献文件夹id或名称","paperId":"可选指定论文id","limit":12,"citationStyle":"gbt7714|acs|apa|bibtex|ris|csljson"} 跨本地论文 PDF 全文页码、导读摘要、核心概念与笔记检索原文片段，返回带 [p.X] 页码出处的原文证据与标准格式引文。',
  lookup_extract_table_and_smiles:
    '{"text":"可选直接传入论文/SI表格或实验段落文本","paperId":"可选指定本地论文id","handoffToDraw":false} 从论文/SI 文本或本地 PDF 缓存页中重建实验筛选表格（表头、行、CSV、反应条目）并识别化学物质标准名、SMILES、分子式与角色（绝不编造未知 SMILES），可选一键推送至 /draw 化学绘图。',
  lookup_extract_si_fingerprints:
    '{"text":"可选直接传入SI核磁/质谱/HPLC表征文本","paperId":"可选指定本地论文id","measuredPeaks":[{"position":7.82,"unit":"ppm"}],"handoffToSpectrum":false} 提取文献或 SI 中的 1H NMR、13C NMR、HRMS、IR、HPLC tR 真实谱学指纹，支持与实测峰位列表（measuredPeaks）执行容差匹配，并可一键推送至 /spectrum 实测核验。',
  lookup_watch_digest:
    '{"action":"run|subscribe|list","kind":"topic|author|journal","query":"课题关键词、作者ORCID或期刊ISSN","label":"可选订阅显示名"} 查看当前项目的课题关键词、作者 ORCID 或期刊 ISSN 文献追踪订阅与最新巡检简报（list），新增/更新订阅（subscribe），或立即调用公开学术接口生成增量新文献巡检简报（run）。',
  lookup_diagnose_sota_benchmark:
    '{"text":"可选文献反应条件段落","measuredYieldPercent":88,"measuredTemperatureC":80,"measuredTimeHours":4,"measuredSolvent":"water","measuredCatalyst":"Fe-N-C","handoffToOptimization":false} 提取文献反应条件与 SOTA 产率基准，结合项目统一存储实测记录或显式实测参数执行多维对标诊断并生成论文 Discussion 对标段落，可选一键推送至 /optimization 条件优化。',
  lookup_clean_bibliography:
    '{"rawText":"待整理的 BibTeX (.bib) 或 RIS (.ris) 题录文本","journalStyle":"iso4_abbrev|expanded_full|preserve","textEncoding":"unicode|bibtex_latex|preserve","upgradePreprints":true} 规范化整理参考文献题录：自动将 arXiv/ChemRxiv/bioRxiv 预印本无损升级为正式发表期刊条目、合并重复项、统一转换 ISO 4 期刊标准缩写或全称，并规范化 LaTeX 变音符与化学式编码。',
  ...LITERATURE_AGENT_TOOL_DEFINITIONS,
  terminal_list_sessions:
    "{} 列出当前已打开的 PowerShell / CMD / SSH 终端会话标签及当前焦点会话。",
  terminal_open_session:
    '{"shell":"powershell|cmd","cwd":"可选工作目录，省略时默认使用当前项目关联的本地文件夹"} 打开新的本地终端标签页。',
  terminal_run_command:
    '{"command":"要执行的命令行","sessionId":"可选会话id，省略时默认在当前焦点终端实时执行","shell":"powershell|cmd","cwd":"可选工作目录","timeoutMs":20000} 在终端实时执行命令并返回 {sessionID, shell, command, exitCode, timedOut, output}。',
  terminal_read_output:
    '{"sessionId":"可选会话id，省略时读取当前焦点终端","maxChars":12000} 读取终端最近屏幕输出。',
  create_photoreaction_bo_project:
    '{"name":"可选项目名称"} 在工作区内修改模式下新建二苯甲酮光还原多目标贝叶斯优化（BO）反应项目，返回化学空间、初始批次与首轮 Matérn 5/2 GP-EI 推荐摘要。',
  backfill_hplc_to_reaction:
    '{"reactionProjectId":"可选反应项目id","reactionBatchId":"可选反应批次id","hplcBatchId":"可选HPLC批次id"} 在工作区内修改模式下将已解析的 HPLC 批次外标定量产率、转化率与选择性一键回填到目标反应项目批次，并返回质控提示。',
  experiment_plan_workflow:
    '{"goal":"研究目标描述","experimentId":"可选实验课题id"} 按需智能拆解实验研究目标，仅挑选当前项目状态所需的专职智能体（Literature / Design / Spectrum / Optimization / Separate），返回结构化步骤计划。',
  experiment_run_workflow:
    '{"goal":"研究目标描述","experimentId":"可选实验课题id"} 在工作区内修改模式下创建并启动多智能体实验研究工作流，持久化到项目统一科学存储（遇到投料或 BO 确认节点自动停在 waiting_approval）。',
  design_generate_plan:
    '{"objectiveText":"首轮实验目标描述","method":"latin_hypercube|sobol|full_factorial|fractional_factorial|plackett_burman","sampleCount":8,"experimentId":"可选实验id"} 生成首轮实验设计（DoE）矩阵、化学计量移液表与 SOP 并保存到项目统一存储。',
  separate_plan_purification:
    '{"title":"纯化方案标题","crudeMassMg":150,"experimentId":"可选实验id"} 生成化合物极性分析、TLC 洗脱体系推荐（含适用域与 ±Rf 不确定度）及快速硅胶柱层析梯度收集方案并保存到项目统一存储。',
  optimization_recommend_next:
    '{"title":"优化轮次标题","engine":"builtin-gp|edboplus|atlas","acquisition":"qehvi|ei|ts|ucb|active_learning","batchSize":3,"experimentId":"可选实验id"} 读取当前项目统一存储中的 Design 矩阵与 Spectrum 定量产率/选择性，运行高斯过程贝叶斯优化并生成下一轮候选实验。',
};

export const OPEN_NATURAL_LANGUAGE_TOOL_SPEC = [
  "【全工作区开放自然语言技能目录（无需 / 命令前缀，可直接按用户自然语言意图自由组合调用）】",
  "- 项目与本地文件夹（/project）：list_projects、get_project_local_folder、bind_project_local_folder、list_project_files、search_project_files、read_project_file、analyze_project_file、create_project_directory、write_project_file、edit_project_file、list_project_assets、inspect_asset、create_project、save_note",
  "- 探索 · Experiment 主控与专职实验技能（/experiment、/design、/separate、/optimization）：experiment_plan_workflow、experiment_run_workflow、design_generate_plan（首轮 DoE 因子设计与配液 SOP）、separate_plan_purification（TLC 洗脱剂推荐与硅胶柱层析梯度）、optimization_recommend_next（多目标高斯过程与 EDBO+/Atlas 贝叶斯优化），兼容历史反应工具 list_reaction_projects、read_reaction_project、create_photoreaction_bo_project、backfill_hplc_to_reaction、screen_reaction_conditions、rank_reaction_conditions",
  "- 文献与资料 · 论文查阅（/lookup 公开学术接口自主论文查阅与 PDF 精读闭环）：public_paper_lookup（优先并发查询 OpenAlex / Crossref / Europe PMC / PubMed / arXiv / Semantic Scholar / DBLP 七大免密钥公开学术库，融合去重 DOI、撤稿/勘误预警、OpenAlex 公开期刊指标、开放全文段落与 6 种标准引文）、lookup_paper_passages（跨本地论文与 SI PDF 秒级全文检索 [p.X] 原文片段与标准引文）、lookup_extract_table_and_smiles（重建论文/SI 实验表格 CSV 与化学物质 SMILES 识别，可按需送入 /draw）、lookup_extract_si_fingerprints（提取 SI 1H/13C NMR、HRMS、IR、HPLC tR 谱学指纹，可按需送入 /spectrum 核验）、lookup_watch_digest（课题关键词 / 作者 ORCID / 期刊 ISSN 文献追踪订阅与增量新文献简报）、lookup_diagnose_sota_benchmark（实测产率条件与文献 SOTA 基准对标诊断，可按需送入 /optimization）、lookup_clean_bibliography（BibTeX/RIS 预印本自动升级正式版、无损去重、ISO-4 期刊缩写与 LaTeX 字符规范化）",
  "- 探索 · Literature（/literature PaperSearch 权威多源学术文献平台）：paper_search_query（多源文献检索与自动 DOI 核验）、paper_verify_doi（批量 DOI 真实性核验）、paper_search_snippets（论文正文 Full Text 片段检索）、paper_journal_metrics（期刊影响因子 IF 与 JCR/中科院/新锐分区查询）、paper_citations（参考文献与施引文献网络）、paper_download（合法授权全文 PDF 与 SI 补充材料下载）、paper_open_in_preview（一键导入并在 Preview 阅读器打开）、search_literature",
  "- 探索 · Draw（/draw 二维化学绘图）：reactio_draw（传入分子 SMILES 或反应 SMILES 新建图稿）、reactio_import（导入 CDX/CDXML）",
  "- 探索 · Model（/model 三维原子建模）：modeling_tool（晶体/分子构建、对称性、位点与几何测量）",
  "- 数据 · Preview（/preview 本地 PDF/SI 双栏精读批注、论文查阅台 /lookup、文献文件夹与知识网络）：lookup_paper_passages（跨本地论文 PDF 全文检索 [p.X] 原文片段与标准引文）、read_paper、read_docx、ocr_scan、list_literature_folders、create_literature_folder、assign_folder_to_project、read_knowledge、citation_search、citation_expand、citation_compare、read_citation_network",
  "- 数据 · Data（/data 统计回归）：analyze_data（描述统计、OLS 线性拟合、分布直方图）",
  "- 数据 · Spectrum（/spectrum 统一光谱与 HPLC 色谱分析，兼容旧 /hplc）：analyze_spectrum（本地寻峰、区间积分与解卷积）、list_hplc_batches、read_hplc_batch、import_hplc_archive、plot_hplc_curve（自然语言生成内嵌产率/转化率/组间对比曲线卡片）",
  "- 数据 · Structure（/structure 结构与轨迹）：analyze_molecule（结构、轨迹 RMSD/回转半径、CV，或用 view 调整已打开轨迹的追踪、标注、配色、截断和复制）",
  "- 数据 · Wavefunction（/wavefunction 波函数体数据）：analyze_volume（三维网格积分、极值与平面平均）",
  "- 终端 · Terminal（/terminal 实时命令行）：terminal_list_sessions、terminal_open_session、terminal_run_command（直接在 PowerShell/CMD/SSH 终端中实时运行命令并获取退出码与输出）、terminal_read_output",
  "- 工作区跳转：open_workspace（支持 projects、experiment、design、separate、optimization、literature、preview/library、paper-lookup/lookup、favorites、concepts、drawing、modeling、analysis、spectroscopy/spectrum、molecules、wavefunction、terminal，以及兼容历史别名 hplc、reaction、research-runs）",
  "【学术文献零幻觉硬性准则（DeepSeek 必须严格遵守）】：涉及任何学术文献查阅、DOI 查验、论文正文片段、引文关系、期刊影响因子（IF）或 JCR/中科院分区查询时，必须优先调用公开学术接口工具 public_paper_lookup 或经过验证的 PaperSearch 工具（paper_search_query、paper_verify_doi、paper_search_snippets、paper_journal_metrics、paper_citations）；绝对严禁凭模型记忆编造任何虚假论文标题、作者、年份、虚假 DOI、正文引语或猜测期刊影响因子与分区（工具返回未找到或未配置密钥时必须如实告知）。",
  "调用原则：用户用自然语言描述任务时，直接输出对应工具调用 JSON 执行，无需提醒用户输入 / 命令；所有数值、文件内容、终端输出与文献引文均以工具真实回执为准。",
].join("\n");

export interface ProjectFolderToolContext {
  projectID: string;
  mode: ResearchAgentMode;
  projects: Pick<ProjectController, "projects"> &
    Partial<Pick<ProjectController, "setPaperFolders">> & {
      bindLocalFolder?: (projectID: string) => Promise<string | null>;
      setLocalFolderPath?: (projectID: string, path?: string) => void;
    };
  getCurrentProjects(): readonly WorkspaceProject[];
  papers: readonly Paper[];
  folders?: readonly PaperFolder[];
  onCreateFolder?: (name: string) => Promise<PaperFolder> | PaperFolder;
  api?: Partial<IlluminateAPI>;
  projectFiles?: Partial<ProjectFilesAPI>;
  signal: AbortSignal;
}

async function resolveFoldersSnapshot(
  folders: readonly PaperFolder[] | undefined,
  api?: Partial<IlluminateAPI>,
): Promise<PaperFolder[]> {
  if (folders && folders.length > 0) return [...folders];
  if (api?.library?.load) {
    try {
      const loaded = await api.library.load();
      return loaded.folders ?? [];
    } catch {
      /* Fallback to passed folders */
    }
  }
  return folders ? [...folders] : [];
}

export async function executeProjectFolderTool(
  call: ResearchToolCall,
  context: ProjectFolderToolContext,
): Promise<string> {
  const { projectID, mode, projects, getCurrentProjects, papers, api, signal } = context;
  signal.throwIfAborted();
  const projectFiles =
    context.projectFiles ??
    api?.projectFiles ??
    (typeof window !== "undefined" ? window.illuminate?.projectFiles : undefined);

  const activeProjects = getCurrentProjects().filter((item) => !item.archivedAt);
  const currentProject = activeProjects.find((item) => item.id === projectID);
  if (!currentProject) {
    throw new Error("当前会话关联的项目不可用或已归档。");
  }

  if (call.tool === "get_project_local_folder") {
    knownKeys(call.arguments, ["directory"]);
    const directory =
      call.arguments.directory === undefined
        ? ""
        : argumentString(call.arguments.directory === "" ? { ...call, arguments: { directory: "." } } : call, "directory", 1024);
    const cleanDir = directory === "." ? "" : directory;
    const projectWithLocal = currentProject as WorkspaceProject & { localFolderPath?: string };
    let localFolder: string | null = projectWithLocal.localFolderPath ?? null;
    if (projectFiles?.getLocalFolder) {
      localFolder = await projectFiles.getLocalFolder(projectID);
      signal.throwIfAborted();
    }
    if (!localFolder) {
      return boundedJSON({
        projectID,
        projectName: currentProject.name,
        bound: false,
        localFolder: null,
        message: "当前项目尚未关联本地磁盘文件夹。可在项目工作区点击「关联本地文件夹」或要求我调用 bind_project_local_folder 选择目录。",
      });
    }
    let entries: unknown[] = [];
    if (projectFiles?.listLocal) {
      try {
        const listed = await projectFiles.listLocal(projectID, cleanDir || undefined);
        signal.throwIfAborted();
        entries = listed.slice(0, 80);
      } catch (cause) {
        return boundedJSON({
          projectID,
          projectName: currentProject.name,
          bound: true,
          localFolder: ".",
          directory: cleanDir,
          error: cause instanceof Error ? cause.message : "读取本地文件夹列表失败。",
        });
      }
    }
    return boundedJSON({
      projectID,
      projectName: currentProject.name,
      bound: true,
      localFolder: ".",
      directory: cleanDir || "/",
      entryCount: entries.length,
      entries,
    });
  }

  if (call.tool === "bind_project_local_folder") {
    knownKeys(call.arguments, []);
    if (mode !== "workspace") {
      throw new Error("关联本地文件夹需要「工作区内修改」模式。");
    }
    let chosen: string | null = null;
    if (projects.bindLocalFolder) {
      chosen = await projects.bindLocalFolder(projectID);
    } else if (projectFiles?.pickLocalFolder) {
      chosen = await projectFiles.pickLocalFolder(projectID);
      if (chosen) projects.setLocalFolderPath?.(projectID, chosen);
    } else {
      throw new Error("当前环境不支持本地磁盘文件夹选择器（请在 Windows 桌面版中使用）。");
    }
    signal.throwIfAborted();
    if (!chosen) {
      return boundedJSON({
        projectID,
        projectName: currentProject.name,
        bound: false,
        cancelled: true,
        message: "用户取消了文件夹选择，未更改当前项目的本地目录关联。",
      });
    }
    let entries: unknown[] = [];
    if (projectFiles?.listLocal) {
      try {
        entries = (await projectFiles.listLocal(projectID)).slice(0, 50);
      } catch {
        /* Ignore listing failure immediately after bind */
      }
    }
    return boundedJSON({
      projectID,
      projectName: currentProject.name,
      bound: true,
      localFolder: ".",
      topEntries: entries,
      message: "已选择工作文件夹。所有操作使用相对路径。",
    });
  }

  if (call.tool === "list_literature_folders") {
    knownKeys(call.arguments, []);
    const folders = await resolveFoldersSnapshot(context.folders, api);
    signal.throwIfAborted();
    const uncategorizedCount = papers.filter((paper) => !paper.folderID).length;
    const summary = folders.map((folder) => {
      const folderPapers = papers.filter((paper) => paper.folderID === folder.id);
      const linkedProjects = activeProjects
        .filter((project) => project.paperFolderIDs.includes(folder.id))
        .map((project) => ({ id: project.id, name: project.name }));
      return {
        id: folder.id,
        name: folder.name,
        paperCount: folderPapers.length,
        linkedToCurrentProject: currentProject.paperFolderIDs.includes(folder.id),
        linkedProjects,
        papers: folderPapers.slice(0, 25).map((paper) => ({
          id: paper.id,
          title: paper.title,
          hasAnalysis: Boolean(paper.analysis),
        })),
      };
    });
    return boundedJSON({
      currentProject: { id: currentProject.id, name: currentProject.name },
      folderCount: summary.length,
      uncategorizedPaperCount: uncategorizedCount,
      folders: summary,
    });
  }

  if (call.tool === "create_literature_folder") {
    knownKeys(call.arguments, ["name", "projectId"]);
    if (mode !== "workspace") {
      throw new Error("新建文献文件夹需要「工作区内修改」模式。");
    }
    const name = argumentString(call, "name", 80);
    const targetProjectID =
      call.arguments.projectId !== undefined
        ? argumentString(call, "projectId", 120)
        : projectID;
    const targetProject = activeProjects.find((item) => item.id === targetProjectID);
    if (!targetProject) {
      throw new Error("未找到要关联的目标项目。");
    }

    let created: PaperFolder;
    if (context.onCreateFolder) {
      created = await context.onCreateFolder(name);
    } else if (api?.library?.load && api?.library?.save) {
      const data = await api.library.load();
      signal.throwIfAborted();
      if (data.folders.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new Error(`已存在同名文献文件夹「${name}」。`);
      }
      created = { id: crypto.randomUUID(), name };
      await api.library.save({
        ...data,
        folders: [...data.folders, created],
      });
    } else {
      throw new Error("当前环境未提供文献库文件夹创建接口。");
    }
    signal.throwIfAborted();
    if (projects.setPaperFolders && !targetProject.paperFolderIDs.includes(created.id)) {
      await projects.setPaperFolders(targetProject.id, [
        ...targetProject.paperFolderIDs,
        created.id,
      ]);
    }
    return boundedJSON({
      folder: created,
      linkedProject: { id: targetProject.id, name: targetProject.name },
      message: `已创建文献文件夹「${created.name}」并关联到项目「${targetProject.name}」。`,
    });
  }

  if (call.tool === "assign_folder_to_project") {
    knownKeys(call.arguments, ["folderId", "projectId", "linked"]);
    if (mode !== "workspace") {
      throw new Error("调整文献文件夹与项目的关联需要「工作区内修改」模式。");
    }
    if (!projects.setPaperFolders) {
      throw new Error("当前环境不支持修改项目的文献文件夹关联。");
    }
    const folderQuery = argumentString(call, "folderId", 120);
    const targetProjectID =
      call.arguments.projectId !== undefined
        ? argumentString(call, "projectId", 120)
        : projectID;
    const linked =
      call.arguments.linked === undefined
        ? true
        : typeof call.arguments.linked === "boolean"
          ? call.arguments.linked
          : undefined;
    if (linked === undefined) {
      throw new Error("linked 参数须为布尔值（true 为关联，false 为解除关联）。");
    }
    const targetProject = activeProjects.find((item) => item.id === targetProjectID);
    if (!targetProject) {
      throw new Error(`找不到目标项目（${targetProjectID}）。`);
    }
    const folders = await resolveFoldersSnapshot(context.folders, api);
    signal.throwIfAborted();
    const matchedFolder =
      folders.find((item) => item.id === folderQuery) ??
      folders.find((item) => item.name.toLocaleLowerCase() === folderQuery.toLocaleLowerCase());
    if (!matchedFolder) {
      throw new Error(`找不到文献文件夹「${folderQuery}」，请先调用 list_literature_folders 查看可用文件夹。`);
    }
    const nextIDs = linked
      ? [...new Set([...targetProject.paperFolderIDs, matchedFolder.id])]
      : targetProject.paperFolderIDs.filter((id) => id !== matchedFolder.id);
    await projects.setPaperFolders(targetProject.id, nextIDs);
    signal.throwIfAborted();
    return boundedJSON({
      folder: matchedFolder,
      project: { id: targetProject.id, name: targetProject.name },
      linked,
      paperFolderIDs: nextIDs,
      message: linked
        ? `已将文献文件夹「${matchedFolder.name}」关联到项目「${targetProject.name}」。`
        : `已解除文献文件夹「${matchedFolder.name}」与项目「${targetProject.name}」的关联。`,
    });
  }

  throw new Error(`未知的项目/文献目录工具：${call.tool}`);
}

export async function executeUnifiedExperimentTool(
  call: ResearchToolCall,
  context: {
    projectID: string;
    mode: ResearchAgentMode;
    api?: Partial<IlluminateAPI>;
    signal: AbortSignal;
  },
): Promise<string> {
  context.signal.throwIfAborted();
  const {
    buildStructuredStepInput,
    decomposeGoalDeterministically,
    experimentOrchestrator,
  } = await import("../../core/agents");
  const { unifiedDataClient } = await import("../../core/data");
  context.signal.throwIfAborted();

  const snapshot = await unifiedDataClient.loadProjectSnapshot(context.projectID);
  const experimentId =
    typeof call.arguments.experimentId === "string" && call.arguments.experimentId.trim()
      ? call.arguments.experimentId.trim()
      : snapshot.experiments.at(-1)?.experimentId ?? `exp-${crypto.randomUUID().slice(0, 8)}`;

  if (call.tool === "experiment_plan_workflow") {
    const goal = argumentString(call, "goal", 2000);
    const steps = decomposeGoalDeterministically({
      goal,
      snapshot,
      experimentId,
    });
    return boundedJSON({
      projectId: context.projectID,
      experimentId,
      goal,
      selectedAgents: steps.map((s) => s.agentId),
      steps,
    });
  }

  if (context.mode !== "workspace") {
    throw new Error("执行并保存统一实验/设计/优化/分离任务需要「工作区内修改」模式。");
  }

  if (call.tool === "experiment_run_workflow") {
    const goal = argumentString(call, "goal", 2000);
    const task = await experimentOrchestrator.createTask({
      projectId: context.projectID,
      experimentId,
      goal,
      autoRun: true,
      signal: context.signal,
      ai: context.api?.ai,
    });
    return boundedJSON({
      taskId: task.taskId,
      experimentId: task.experimentId,
      status: task.status,
      selectedAgents: task.selectedAgents,
      steps: task.steps.map((s) => ({
        order: s.order,
        agentId: s.agentId,
        status: s.status,
        requiresApproval: s.requiresApproval,
        outputSummary: s.outputSummary,
      })),
      finalConclusionMarkdown: task.finalConclusionMarkdown,
    });
  }

  if (call.tool === "design_generate_plan") {
    const res = await experimentOrchestrator.stepExecutor.executeStep({
      taskId: `chat-design-${Date.now()}`,
      stepId: "step-design",
      agentId: "design",
      skillId: "design",
      action: "generate_plan",
      inputPayload: {
        ...call.arguments,
        projectId: context.projectID,
        experimentId,
      },
      projectId: context.projectID,
      experimentId,
      ai: context.api?.ai,
    });
    return boundedJSON({
      summary: res.outputSummary,
      design: res.outputPayload,
    });
  }

  if (call.tool === "separate_plan_purification") {
    const built = buildStructuredStepInput({
      agentId: "separate",
      goal: typeof call.arguments.title === "string" ? call.arguments.title : "反应粗产物分离纯化",
      projectId: context.projectID,
      experimentId,
      completedSteps: [],
      snapshot,
      seedInput: call.arguments,
    });
    const res = await experimentOrchestrator.stepExecutor.executeStep({
      taskId: `chat-separate-${Date.now()}`,
      stepId: "step-separate",
      agentId: "separate",
      skillId: "separate",
      action: built.action,
      inputPayload: built.payload,
      projectId: context.projectID,
      experimentId,
      ai: context.api?.ai,
    });
    return boundedJSON({
      summary: res.outputSummary,
      separation: res.outputPayload,
    });
  }

  if (call.tool === "optimization_recommend_next") {
    const built = buildStructuredStepInput({
      agentId: "optimization",
      goal: typeof call.arguments.title === "string" ? call.arguments.title : "多目标贝叶斯优化",
      projectId: context.projectID,
      experimentId,
      completedSteps: [],
      snapshot,
      seedInput: call.arguments,
    });
    const res = await experimentOrchestrator.stepExecutor.executeStep({
      taskId: `chat-opt-${Date.now()}`,
      stepId: "step-opt",
      agentId: "optimization",
      skillId: "optimization",
      action: built.action,
      inputPayload: built.payload,
      projectId: context.projectID,
      experimentId,
      ai: context.api?.ai,
    });
    return boundedJSON({
      summary: res.outputSummary,
      campaign: res.outputPayload,
    });
  }

  throw new Error(`未知的统一实验技能工具：${call.tool}`);
}

export interface LookupAdvancedToolContext {
  projectID: string;
  mode: ResearchAgentMode;
  conversationContext?: ConversationContext;
  getCurrentProjects(): readonly WorkspaceProject[];
  papers: readonly Paper[];
  api?: Partial<IlluminateAPI>;
  citations?: ResearchPaperSearchResult[];
  onNavigate?: (
    workspace: WorkspaceID,
    id?: string,
    namespace?: string,
    projectID?: string,
  ) => void;
  signal: AbortSignal;
}

interface GroundedLookupTextSegment {
  readonly sourceRef: string;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly doi?: string;
  readonly pageNumber?: number;
  readonly text: string;
}

function parseOptionalStringArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  maxLength: number,
): string | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new Error(`工具参数 ${key} 须为字符串。`);
  }
  if (raw.length > maxLength) {
    throw new Error(`工具参数 ${key} 过长（上限 ${maxLength} 字符）。`);
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalBooleanArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  defaultValue = false,
): boolean {
  const raw = args[key];
  if (raw === undefined) return defaultValue;
  if (typeof raw !== "boolean") {
    throw new Error(`工具参数 ${key} 须为布尔值。`);
  }
  return raw;
}

function parseOptionalFiniteNumberArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
  bounds?: { min?: number; max?: number; exclusiveMin?: boolean },
): number | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new Error(`工具参数 ${key} 须为有效数值。`);
  }
  if (bounds?.min !== undefined) {
    if (bounds.exclusiveMin ? raw <= bounds.min : raw < bounds.min) {
      throw new Error(
        `工具参数 ${key} 超出允许下界（${bounds.exclusiveMin ? ">" : ">="} ${bounds.min}）。`,
      );
    }
  }
  if (bounds?.max !== undefined && raw > bounds.max) {
    throw new Error(`工具参数 ${key} 超出允许上界（<= ${bounds.max}）。`);
  }
  return raw;
}

async function collectGroundedLookupTextSegments(
  call: ResearchToolCall,
  context: LookupAdvancedToolContext,
  currentProject: WorkspaceProject,
): Promise<{
  readonly segments: GroundedLookupTextSegment[];
  readonly inspectedPaperIds: string[];
}> {
  const directText = parseOptionalStringArg(call.arguments, "text", 120_000);
  const requestedPaperId = parseOptionalStringArg(call.arguments, "paperId", 200);

  let targetPapers: Paper[] = [];
  if (requestedPaperId) {
    const matched = context.papers.find((p) => p.id === requestedPaperId);
    if (!matched && !directText) {
      throw new Error(`本地资料库中找不到指定的论文（${requestedPaperId}）。`);
    }
    if (matched) {
      targetPapers = [matched];
    }
  } else if (!directText) {
    if (context.conversationContext?.kind === "paper") {
      const boundPaper = context.papers.find(
        (p) => p.id === context.conversationContext?.sourceID,
      );
      targetPapers = boundPaper ? [boundPaper] : context.papers.slice(0, 5);
    } else if (context.conversationContext?.kind === "folder") {
      targetPapers = context.papers
        .filter((p) => p.folderID === context.conversationContext?.sourceID)
        .slice(0, 5);
    } else {
      const linkedPapers = context.papers.filter(
        (p) =>
          Boolean(p.folderID && currentProject.paperFolderIDs.includes(p.folderID)),
      );
      targetPapers = (
        linkedPapers.length > 0 ? linkedPapers : context.papers
      ).slice(0, 5);
    }
  }

  const {
    findLinkedLiteratureRecord,
    getCachedPaperPages,
    indexPapersBatch,
  } = await import("../lookup/paperLookupEngine");
  context.signal.throwIfAborted();

  let literatureRecords: UnifiedLiteratureRecord[] = [];
  if (typeof context.api?.literature?.listRecords === "function") {
    try {
      const loaded = await context.api.literature.listRecords();
      if (Array.isArray(loaded)) {
        literatureRecords = loaded;
      }
    } catch {
      /* Optional LiteratureStore in unit tests / offline mode */
    }
  }
  context.signal.throwIfAborted();

  const uncachedPapers = targetPapers.filter((p) => !getCachedPaperPages(p));
  if (
    uncachedPapers.length > 0 &&
    typeof context.api?.pdf?.read === "function"
  ) {
    try {
      await indexPapersBatch(
        uncachedPapers,
        (id) => context.api!.pdf!.read(id),
        { maxPapers: 5, signal: context.signal },
      );
    } catch {
      /* Non-fatal if PDF bytes are unavailable in test fixtures */
    }
  }
  context.signal.throwIfAborted();

  const segments: GroundedLookupTextSegment[] = [];
  if (directText) {
    const refPaper = requestedPaperId
      ? context.papers.find((p) => p.id === requestedPaperId)
      : undefined;
    segments.push({
      sourceRef: refPaper ? `[${refPaper.title}]` : "[直接传入文本]",
      paperId: refPaper?.id ?? requestedPaperId,
      paperTitle: refPaper?.title ?? "直接传入文献文本",
      doi: refPaper?.doi,
      pageNumber: 1,
      text: directText,
    });
  }

  for (const paper of targetPapers) {
    const linked = findLinkedLiteratureRecord(paper, literatureRecords);
    const resolvedDoi = paper.doi ?? linked?.doi;
    const cachedPages = getCachedPaperPages(paper);
    if (cachedPages && cachedPages.length > 0) {
      for (const page of cachedPages.slice(0, 30)) {
        if (page.text.trim()) {
          segments.push({
            sourceRef: `[${paper.title} p.${page.pageNumber}]`,
            paperId: paper.id,
            paperTitle: paper.title,
            doi: resolvedDoi,
            pageNumber: page.pageNumber,
            text: page.text,
          });
        }
      }
    }

    const metaParts = [
      linked?.abstract,
      paper.analysis?.summary,
      paper.analysis?.figures,
      paper.notes,
    ].filter(
      (part): part is string =>
        typeof part === "string" && part.trim().length > 0,
    );
    if (metaParts.length > 0) {
      segments.push({
        sourceRef: `[${paper.title}]`,
        paperId: paper.id,
        paperTitle: paper.title,
        doi: resolvedDoi,
        text: metaParts.join("\n"),
      });
    }
  }

  return {
    segments,
    inspectedPaperIds: targetPapers.map((p) => p.id),
  };
}

function parseMeasuredPeaksArg(
  raw: unknown,
): MeasuredPeakComparisonInput[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error("工具参数 measuredPeaks 须为数组。");
  }
  return raw.slice(0, 200).map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`measuredPeaks[${idx}] 须为包含 position 与 unit 的对象。`);
    }
    const rec = entry as Record<string, unknown>;
    if (typeof rec.position !== "number" || !Number.isFinite(rec.position)) {
      throw new Error(`measuredPeaks[${idx}].position 须为有限数值。`);
    }
    const rawUnit = typeof rec.unit === "string" ? rec.unit.trim().toLowerCase() : "";
    let unit: MeasuredPeakComparisonInput["unit"];
    if (rawUnit === "ppm") {
      unit = "ppm";
    } else if (rawUnit === "min" || rawUnit === "tr") {
      unit = "min";
    } else if (rawUnit === "cm-1" || rawUnit === "cm⁻¹") {
      unit = "cm-1";
    } else if (rawUnit === "m/z" || rawUnit === "mz") {
      unit = "m/z";
    } else {
      throw new Error(
        `measuredPeaks[${idx}].unit 仅支持 "ppm"、"min"、"cm-1" 或 "m/z"。`,
      );
    }
    const label =
      typeof rec.label === "string" && rec.label.trim()
        ? rec.label.trim().slice(0, 80)
        : undefined;
    const areaPercent =
      typeof rec.areaPercent === "number" && Number.isFinite(rec.areaPercent)
        ? rec.areaPercent
        : undefined;
    return {
      position: rec.position,
      unit,
      ...(label ? { label } : {}),
      ...(areaPercent !== undefined ? { areaPercent } : {}),
    };
  });
}

function inferWatchKindFromQuery(rawQuery: string): LiteratureWatchKind {
  if (/\b\d{4}-\d{4}-\d{4}-\d{3}[\dXx]\b/.test(rawQuery) || /orcid/i.test(rawQuery)) {
    return "author";
  }
  if (/^(?:e?-?issn\s*[:：]?\s*)?\d{4}-?\d{3}[\dXx]$/i.test(rawQuery.trim())) {
    return "journal";
  }
  return "topic";
}

/**
 * `getCachedPaperPages` normalizes whitespace into single spaces per page for
 * passage search. Before running `reconstructTablesFromPlainText`, restore
 * collapsed pipe-table or numbered-entry row breaks on single-line page text.
 */
function prepareTextForTableReconstruction(rawText: string): string {
  if (rawText.includes("\n")) {
    return rawText;
  }
  let normalized = rawText;
  if ((normalized.match(/\|/g) ?? []).length >= 6 && /\|\s+\|/.test(normalized)) {
    normalized = normalized
      .replace(/([^|\s])\s+(\|\s*[^|]+\|)/, "$1\n$2")
      .replace(/\|\s+\|/g, "|\n|");
    return normalized;
  }
  if (
    /\bTable\s+S?\d+\b/i.test(normalized) &&
    /\bEntry\b/i.test(normalized) &&
    /\d+(?:\.\d+)?\s*%/.test(normalized)
  ) {
    normalized = normalized
      .replace(
        /\s+(?=\bEntry\s+(?:Substrate|Catalyst|Solvent|Compound|Reactant|Product|Temp)\b)/i,
        "\n",
      )
      .replace(
        /(%\s*(?:yield|conv(?:ersion)?|sel(?:ectivity)?|ee)?)\s+(?=(?:Entry\s*)?\d{1,2}[a-z]?\s+\S)/gi,
        "$1\n",
      );
  }
  return normalized;
}

export async function executeLookupAdvancedTool(
  call: ResearchToolCall,
  context: LookupAdvancedToolContext,
): Promise<string> {
  context.signal.throwIfAborted();
  const activeProjects = context
    .getCurrentProjects()
    .filter((item) => !item.archivedAt);
  const currentProject = activeProjects.find(
    (item) => item.id === context.projectID,
  );
  if (!currentProject) {
    throw new Error("当前项目已归档或不可用。");
  }

  if (call.tool === "lookup_extract_table_and_smiles") {
    knownKeys(call.arguments, ["text", "paperId", "handoffToDraw"]);
    const handoffToDraw = parseOptionalBooleanArg(
      call.arguments,
      "handoffToDraw",
      false,
    );
    const { segments, inspectedPaperIds } =
      await collectGroundedLookupTextSegments(call, context, currentProject);
    context.signal.throwIfAborted();

    if (segments.length === 0) {
      return boundedJSON({
        ok: true,
        hasInput: false,
        inspectedPaperIds,
        tableCount: 0,
        chemicalCount: 0,
        tables: [],
        recognizedChemicals: [],
        handoffTriggered: false,
        message:
          "当前未提供论文/SI 文本，且当前项目或资料库中暂无可提取文本的本地论文。请传入 text 参数或先导入论文 PDF 后重试（绝不编造任何实验表格或化学 SMILES）。",
      });
    }

    const {
      recognizeChemicalEntitiesInText,
      reconstructTablesFromPlainText,
      requestLiteratureDrawHandoff,
    } = await import("../../shared/literature/pdfTableOcsr");
    context.signal.throwIfAborted();

    const reconstructedTables: ReconstructedPdfTable[] = [];
    const chemicalMap = new Map<string, RecognizedChemicalEntity>();

    for (const seg of segments) {
      const tables = reconstructTablesFromPlainText({
        paperId: seg.paperId,
        paperTitle: seg.paperTitle,
        pageNumber: seg.pageNumber ?? 1,
        text: prepareTextForTableReconstruction(seg.text),
      });
      for (const tbl of tables) {
        reconstructedTables.push(tbl);
        for (const ent of tbl.recognizedChemicals) {
          const key = `${ent.canonicalName}::${ent.smiles}::${ent.role}`;
          if (!chemicalMap.has(key)) {
            chemicalMap.set(key, ent);
          }
        }
      }

      const entities = recognizeChemicalEntitiesInText(
        seg.text,
        seg.pageNumber,
      );
      for (const ent of entities) {
        const key = `${ent.canonicalName}::${ent.smiles}::${ent.role}`;
        if (!chemicalMap.has(key)) {
          chemicalMap.set(key, ent);
        }
      }
    }

    const recognizedChemicals = [...chemicalMap.values()];
    let handoffTriggered = false;
    let handoffPayload: LiteratureDrawHandoffPayload | undefined;

    if (handoffToDraw) {
      for (const tbl of reconstructedTables) {
        const entryWithSmiles = tbl.reactionEntries.find(
          (e) =>
            Boolean(e.reactionSmiles || e.productSmiles || e.substrateSmiles),
        );
        if (entryWithSmiles) {
          const primarySmiles =
            entryWithSmiles.productSmiles ||
            entryWithSmiles.substrateSmiles ||
            entryWithSmiles.reactionSmiles!;
          const label =
            entryWithSmiles.substrateName && entryWithSmiles.productName
              ? `${entryWithSmiles.substrateName} → ${entryWithSmiles.productName}`
              : entryWithSmiles.productName ||
                entryWithSmiles.substrateName ||
                `Entry ${entryWithSmiles.entryLabel}`;
          handoffPayload = {
            label,
            smiles: primarySmiles,
            ...(entryWithSmiles.reactionSmiles
              ? { reactionSmiles: entryWithSmiles.reactionSmiles }
              : {}),
            sourceRef: `[${tbl.paperTitle} p.${tbl.pageNumber}]`,
            paperTitle: tbl.paperTitle,
            createdAt: Date.now(),
          };
          break;
        }
      }

      if (!handoffPayload && recognizedChemicals.length > 0) {
        const preferred =
          recognizedChemicals.find(
            (c) =>
              (c.role === "product" || c.role === "substrate") &&
              Boolean(c.smiles),
          ) ?? recognizedChemicals.find((c) => Boolean(c.smiles));
        if (preferred) {
          const primarySeg = segments[0]!;
          handoffPayload = {
            label: preferred.canonicalName,
            smiles: preferred.smiles,
            ...(preferred.molecularFormula
              ? { molecularFormula: preferred.molecularFormula }
              : {}),
            sourceRef:
              preferred.pageNumber !== undefined
                ? `[${primarySeg.paperTitle} p.${preferred.pageNumber}]`
                : primarySeg.sourceRef,
            paperTitle: primarySeg.paperTitle,
            createdAt: Date.now(),
          };
        }
      }

      if (handoffPayload) {
        requestLiteratureDrawHandoff(handoffPayload);
        const { dispatchSkillRouteNavigate } = await import("../../core/routing");
        dispatchSkillRouteNavigate({ skillId: "draw" });
        context.onNavigate?.(
          "drawing",
          undefined,
          undefined,
          context.projectID,
        );
        handoffTriggered = true;
      }
    }

    return boundedJSON({
      ok: true,
      hasInput: true,
      inspectedPaperIds,
      sourceSegmentCount: segments.length,
      tableCount: reconstructedTables.length,
      chemicalCount: recognizedChemicals.length,
      tables: reconstructedTables.map((tbl) => ({
        id: tbl.id,
        paperId: tbl.paperId,
        paperTitle: tbl.paperTitle,
        pageNumber: tbl.pageNumber,
        caption: tbl.caption,
        headers: tbl.headers,
        rows: tbl.rows,
        csvText: tbl.csvText,
        markdownTable: tbl.markdownTable,
        reactionEntries: tbl.reactionEntries,
      })),
      recognizedChemicals: recognizedChemicals.map((ent) => ({
        rawToken: ent.rawToken,
        canonicalName: ent.canonicalName,
        smiles: ent.smiles,
        molecularFormula: ent.molecularFormula,
        role: ent.role,
        confidence: ent.confidence,
        pageNumber: ent.pageNumber,
      })),
      handoffTriggered,
      ...(handoffPayload ? { drawHandoff: handoffPayload } : {}),
      ...(reconstructedTables.length === 0 && recognizedChemicals.length === 0
        ? {
            message:
              "在当前文本或论文缓存中未检出可重建的实验表格或已知词典/IUPAC 化学实体（绝不编造未知 SMILES）。",
          }
        : {}),
    });
  }

  if (call.tool === "lookup_extract_si_fingerprints") {
    knownKeys(call.arguments, [
      "text",
      "paperId",
      "measuredPeaks",
      "handoffToSpectrum",
    ]);
    const handoffToSpectrum = parseOptionalBooleanArg(
      call.arguments,
      "handoffToSpectrum",
      false,
    );
    const measuredPeaks = parseMeasuredPeaksArg(call.arguments.measuredPeaks);
    const { segments, inspectedPaperIds } =
      await collectGroundedLookupTextSegments(call, context, currentProject);
    context.signal.throwIfAborted();

    if (segments.length === 0) {
      return boundedJSON({
        ok: true,
        hasInput: false,
        inspectedPaperIds,
        fingerprintCount: 0,
        fingerprints: [],
        ...(measuredPeaks ? { matchReports: [] } : {}),
        handoffTriggered: false,
        message:
          "当前未提供 SI 表征文本，且当前项目或资料库中暂无可提取文本的本地论文。请传入 text 参数或先导入含表征数据的论文/SI PDF 后重试（绝不编造任何核磁、质谱或色谱峰位）。",
      });
    }

    const {
      extractSpectralFingerprintsFromTexts,
      matchFingerprintAgainstMeasuredPeaks,
      requestLiteratureSpectrumHandoff,
    } = await import("../../shared/literature/siSpectrumFingerprints");
    context.signal.throwIfAborted();

    const fingerprints: CompoundSpectralFingerprint[] =
      extractSpectralFingerprintsFromTexts(
        segments.map((seg) => ({
          sourceRef: seg.sourceRef,
          paperId: seg.paperId,
          paperTitle: seg.paperTitle,
          pageNumber: seg.pageNumber,
          text: seg.text,
        })),
      );

    const matchReports =
      measuredPeaks && measuredPeaks.length > 0
        ? fingerprints.map((fp) =>
            matchFingerprintAgainstMeasuredPeaks(fp, measuredPeaks),
          )
        : undefined;

    let handoffTriggered = false;
    if (handoffToSpectrum && fingerprints.length > 0) {
      const sourceSummary = `${fingerprints.length} 组文献 SI 谱学指纹（${fingerprints
        .slice(0, 3)
        .map((fp) => `${fp.compoundName} ${fp.sourceRef}`)
        .join("；")}）`;
      requestLiteratureSpectrumHandoff({
        projectId: context.projectID,
        fingerprints,
        sourceSummary,
        createdAt: Date.now(),
      });
      const { dispatchSkillRouteNavigate } = await import("../../core/routing");
      dispatchSkillRouteNavigate({
        skillId: "spectrum",
        subpageId: "peak-integration",
      });
      context.onNavigate?.(
        "spectroscopy",
        undefined,
        undefined,
        context.projectID,
      );
      handoffTriggered = true;
    }

    return boundedJSON({
      ok: true,
      hasInput: true,
      inspectedPaperIds,
      sourceSegmentCount: segments.length,
      fingerprintCount: fingerprints.length,
      fingerprints,
      ...(matchReports !== undefined
        ? {
            measuredPeakCount: measuredPeaks?.length ?? 0,
            matchReports,
          }
        : {}),
      handoffTriggered,
      ...(fingerprints.length === 0
        ? {
            message:
              "在当前文本或论文缓存中未检出明确的 1H NMR、13C NMR、HRMS、IR 或 HPLC tR 谱学表征记录。",
          }
        : {}),
    });
  }

  if (call.tool === "lookup_watch_digest") {
    knownKeys(call.arguments, [
      "action",
      "kind",
      "query",
      "label",
      "forceAll",
      "intervalHours",
    ]);
    const rawAction = parseOptionalStringArg(call.arguments, "action", 24);
    const action = (rawAction ?? "list").toLowerCase();
    if (action !== "list" && action !== "subscribe" && action !== "run") {
      throw new Error('action 参数仅支持 "list"、"subscribe" 或 "run"。');
    }

    const rawKind = parseOptionalStringArg(call.arguments, "kind", 24);
    let explicitKind: LiteratureWatchKind | undefined;
    if (rawKind !== undefined) {
      const lowered = rawKind.toLowerCase();
      if (
        lowered !== "topic" &&
        lowered !== "author" &&
        lowered !== "journal"
      ) {
        throw new Error('kind 参数仅支持 "topic"、"author" 或 "journal"。');
      }
      explicitKind = lowered;
    }

    const queryArg = parseOptionalStringArg(call.arguments, "query", 400);
    const labelArg = parseOptionalStringArg(call.arguments, "label", 160);
    const forceAll = parseOptionalBooleanArg(call.arguments, "forceAll", true);
    const intervalHours = parseOptionalFiniteNumberArg(
      call.arguments,
      "intervalHours",
      { min: 1, max: 8760 },
    );

    const {
      getLatestProjectWatchDigest,
      listWatchSubscriptions,
      runProjectWatchDigestCheck,
      upsertWatchSubscription,
    } = await import("../lookup/topicWatchStore");
    context.signal.throwIfAborted();

    if (action === "list") {
      const subscriptions = listWatchSubscriptions(context.projectID);
      const latestDigest = getLatestProjectWatchDigest(context.projectID);
      const totalUnreadNewCount = subscriptions.reduce(
        (sum, sub) => sum + sub.unreadNewCount,
        0,
      );
      return boundedJSON({
        action: "list",
        projectId: context.projectID,
        subscriptionCount: subscriptions.length,
        totalUnreadNewCount,
        subscriptions,
        latestDigest: latestDigest ?? null,
        message:
          subscriptions.length > 0
            ? `当前项目共有 ${subscriptions.length} 项文献追踪订阅（未读新增 ${totalUnreadNewCount} 篇）。`
            : '当前项目尚未配置文献追踪订阅。可通过 action="subscribe" 传入课题关键词、作者 ORCID 或期刊 ISSN 添加订阅。',
      });
    }

    if (action === "subscribe") {
      const query = queryArg ?? argumentString(call, "query", 400);
      const kind = explicitKind ?? inferWatchKindFromQuery(query);
      const subscription = upsertWatchSubscription({
        projectId: context.projectID,
        kind,
        label: labelArg ?? query,
        queryOrIdentifier: query,
        ...(intervalHours !== undefined ? { intervalHours } : {}),
      });
      const subscriptions = listWatchSubscriptions(context.projectID);
      return boundedJSON({
        action: "subscribe",
        projectId: context.projectID,
        subscription,
        subscriptionCount: subscriptions.length,
        message: `已为项目「${currentProject.name}」保存文献追踪订阅「${subscription.label}」（类型：${subscription.kind}）。`,
      });
    }

    // action === "run"
    let subscribedNow = undefined;
    if (queryArg) {
      const kind = explicitKind ?? inferWatchKindFromQuery(queryArg);
      subscribedNow = upsertWatchSubscription({
        projectId: context.projectID,
        kind,
        label: labelArg ?? queryArg,
        queryOrIdentifier: queryArg,
        ...(intervalHours !== undefined ? { intervalHours } : {}),
      });
    }

    const { runPublicPaperLookupClient } = await import(
      "../lookup/paperLookupEngine"
    );
    context.signal.throwIfAborted();

    let literatureRecords: UnifiedLiteratureRecord[] = [];
    if (typeof context.api?.literature?.listRecords === "function") {
      try {
        const loaded = await context.api.literature.listRecords();
        if (Array.isArray(loaded)) {
          literatureRecords = loaded;
        }
      } catch {
        /* Optional LiteratureStore in tests */
      }
    }

    const litApi = context.api?.literature as
      | PublicLiteratureCapableAPI
      | undefined;
    const digest = await runProjectWatchDigestCheck({
      projectId: context.projectID,
      forceAll,
      lookupFn: async (req) => {
        context.signal.throwIfAborted();
        const res = await runPublicPaperLookupClient(
          {
            query: req.query,
            expandedQueries: req.expandedQueries,
            limit: req.limit ?? 15,
            includeFullTextSnippets: false,
          },
          {
            literature: litApi,
            localPapers: context.papers,
            literatureRecords,
          },
        );
        return { items: res.items };
      },
    });
    context.signal.throwIfAborted();

    if (context.citations) {
      for (const entry of digest.entries) {
        for (const item of entry.newItems) {
          const citationEntry: ResearchPaperSearchResult = {
            title: item.title,
            ...(item.abstract ? { abstract: item.abstract } : {}),
            ...(item.year !== undefined ? { year: item.year } : {}),
            url:
              item.url ??
              (item.doi ? `https://doi.org/${item.doi}` : undefined),
            paperId: item.doi ?? item.arxivId ?? item.pmcid ?? item.id,
          };
          if (
            !context.citations.some(
              (prior) =>
                (prior.paperId ?? prior.url ?? prior.title) ===
                (citationEntry.paperId ??
                  citationEntry.url ??
                  citationEntry.title),
            )
          ) {
            context.citations.push(citationEntry);
          }
        }
      }
    }

    const subscriptions = listWatchSubscriptions(context.projectID);
    return boundedJSON({
      action: "run",
      projectId: context.projectID,
      ...(subscribedNow ? { upsertedSubscription: subscribedNow } : {}),
      subscriptionCount: subscriptions.length,
      totalSubscriptionsChecked: digest.totalSubscriptionsChecked,
      totalNewCount: digest.totalNewCount,
      digest,
      subscriptions,
    });
  }

  if (call.tool === "lookup_diagnose_sota_benchmark") {
    knownKeys(call.arguments, [
      "text",
      "paperId",
      "topicTitle",
      "measuredYieldPercent",
      "measuredSelectivityPercent",
      "measuredTemperatureC",
      "measuredTimeHours",
      "measuredSolvent",
      "measuredCatalyst",
      "handoffToOptimization",
    ]);
    const handoffToOptimization = parseOptionalBooleanArg(
      call.arguments,
      "handoffToOptimization",
      false,
    );
    const explicitTopic = parseOptionalStringArg(
      call.arguments,
      "topicTitle",
      240,
    );
    const measuredYieldPercent = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredYieldPercent",
      { min: 0, max: 100 },
    );
    const measuredSelectivityPercent = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredSelectivityPercent",
      { min: 0, max: 100 },
    );
    const measuredTemperatureC = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredTemperatureC",
      { min: -150, max: 1500 },
    );
    const measuredTimeHours = parseOptionalFiniteNumberArg(
      call.arguments,
      "measuredTimeHours",
      { min: 0, max: 10_000, exclusiveMin: true },
    );
    const measuredSolvent = parseOptionalStringArg(
      call.arguments,
      "measuredSolvent",
      120,
    );
    const measuredCatalyst = parseOptionalStringArg(
      call.arguments,
      "measuredCatalyst",
      120,
    );

    const { segments, inspectedPaperIds } =
      await collectGroundedLookupTextSegments(call, context, currentProject);
    context.signal.throwIfAborted();

    const [
      { extractReactionConditionsFromSources },
      {
        diagnoseMeasuredVsLiteratureSota,
        extractLiteratureSotaPoints,
        extractMeasuredPointsFromUnifiedSnapshot,
        requestLiteratureBenchmarkHandoff,
      },
      { reconstructTablesFromPlainText },
    ] = await Promise.all([
      import("../../shared/literature/designHandoff"),
      import("../../shared/literature/sotaBenchmarkDiagnosis"),
      import("../../shared/literature/pdfTableOcsr"),
    ]);
    context.signal.throwIfAborted();

    // Expand multi-entry benchmark lists where >= 2 individual lines each carry `%` yields
    const conditionSources: Array<{
      sourceRef: string;
      paperTitle: string;
      doi?: string;
      paperId?: string;
      pageNumber?: number;
      texts: readonly string[];
    }> = [];

    for (const seg of segments) {
      const nonEmptyLines = seg.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const pctLines = nonEmptyLines.filter(
        (l) => !l.includes("|") && /\d+(?:\.\d+)?\s*[%％]/.test(l),
      );
      if (pctLines.length >= 2) {
        pctLines.forEach((line, idx) => {
          const bracketTag = /^(\[[^\]]{1,48}\])\s*/.exec(line)?.[1];
          conditionSources.push({
            sourceRef:
              bracketTag ??
              (seg.sourceRef === "[直接传入文本]"
                ? `[文献基准 #${idx + 1}]`
                : `${seg.sourceRef}#${idx + 1}`),
            paperTitle: seg.paperTitle,
            doi: seg.doi,
            paperId: seg.paperId,
            pageNumber: seg.pageNumber,
            texts: [line],
          });
        });
      } else {
        conditionSources.push({
          sourceRef: seg.sourceRef,
          paperTitle: seg.paperTitle,
          doi: seg.doi,
          paperId: seg.paperId,
          pageNumber: seg.pageNumber,
          texts: [seg.text],
        });
      }
    }

    const rawConditions = extractReactionConditionsFromSources(
      conditionSources,
    ).map((row) => {
      if (row.yieldOrSelectivity) return row;
      const srcMatch = conditionSources.find(
        (s) => s.sourceRef === row.sourceRef,
      );
      const joined = srcMatch ? srcMatch.texts.join(" ") : "";
      const fallbackYield =
        /\b((?:yield|conversion)\s*[:=]\s*\d{1,3}(?:\.\d+)?\s*[%％])/i.exec(
          joined,
        )?.[1] ??
        /\b(\d{1,3}(?:\.\d+)?\s*[%％]\s*(?:[A-Za-z0-9-]+\s+){0,2}(?:yield|conversion))\b/i.exec(
          joined,
        )?.[1] ??
        /(\d{1,3}(?:\.\d+)?\s*[%％]\s*(?:产率|收率|转化率))/.exec(joined)?.[1];
      return fallbackYield
        ? { ...row, yieldOrSelectivity: fallbackYield.trim() }
        : row;
    });

    const literaturePoints: LiteratureSotaPoint[] =
      extractLiteratureSotaPoints(rawConditions);

    // Also harvest numeric SOTA points from any reconstructed screening tables if prose conditions missed them
    if (literaturePoints.length === 0) {
      for (const seg of segments) {
        const tables = reconstructTablesFromPlainText({
          paperId: seg.paperId,
          paperTitle: seg.paperTitle,
          pageNumber: seg.pageNumber ?? 1,
          text: prepareTextForTableReconstruction(seg.text),
        });
        for (const tbl of tables) {
          for (const entry of tbl.reactionEntries) {
            if (typeof entry.yieldPercent === "number") {
              literaturePoints.push({
                id: `tbl-sota-${literaturePoints.length + 1}`,
                sourceRef: `[${tbl.paperTitle} p.${tbl.pageNumber} #${entry.entryLabel}]`,
                paperTitle: tbl.paperTitle,
                ...(seg.doi ? { doi: seg.doi } : {}),
                ...(entry.catalyst ? { catalyst: entry.catalyst } : {}),
                ...(entry.solvent ? { solvent: entry.solvent } : {}),
                ...(entry.temperatureC !== undefined
                  ? { temperatureC: entry.temperatureC }
                  : {}),
                ...(entry.timeHours !== undefined
                  ? { timeHours: entry.timeHours }
                  : {}),
                yieldPercent: entry.yieldPercent,
                ...(entry.selectivityPercent !== undefined
                  ? { selectivityPercent: entry.selectivityPercent }
                  : {}),
              });
            }
          }
        }
      }
    }

    let snapshot: unknown;
    if (typeof context.api?.unifiedSkills?.loadProjectSnapshot === "function") {
      snapshot = await context.api.unifiedSkills.loadProjectSnapshot(
        context.projectID,
      );
    } else {
      try {
        const { unifiedDataClient } = await import("../../core/data");
        snapshot = await unifiedDataClient.loadProjectSnapshot(
          context.projectID,
        );
      } catch {
        snapshot = undefined;
      }
    }
    context.signal.throwIfAborted();

    const snapshotMeasuredPoints = snapshot
      ? extractMeasuredPointsFromUnifiedSnapshot(snapshot)
      : [];

    const measuredPoints: MeasuredExperimentPoint[] = [];
    if (measuredYieldPercent !== undefined) {
      measuredPoints.push({
        runId: "chat-measured-1",
        label: "当前实测条件",
        source: "optimization",
        yieldPercent: measuredYieldPercent,
        ...(measuredSelectivityPercent !== undefined
          ? { selectivityPercent: measuredSelectivityPercent }
          : {}),
        ...(measuredTemperatureC !== undefined
          ? { temperatureC: measuredTemperatureC }
          : {}),
        ...(measuredTimeHours !== undefined
          ? { timeHours: measuredTimeHours }
          : {}),
        ...(measuredSolvent ? { solvent: measuredSolvent } : {}),
        ...(measuredCatalyst ? { catalyst: measuredCatalyst } : {}),
      });
    }
    measuredPoints.push(...snapshotMeasuredPoints);

    const topicTitle =
      explicitTopic ||
      (segments[0] && segments[0].paperTitle !== "直接传入文献文本"
        ? segments[0].paperTitle
        : currentProject.name) ||
      "目标反应体系";

    const diagnosis = diagnoseMeasuredVsLiteratureSota({
      topicTitle,
      literaturePoints,
      measuredPoints,
    });

    let handoffTriggered = false;
    if (handoffToOptimization && literaturePoints.length > 0) {
      requestLiteratureBenchmarkHandoff({
        projectId: context.projectID,
        topicQuery: topicTitle,
        sotaPoints: literaturePoints,
        createdAt: Date.now(),
      });
      const { dispatchSkillRouteNavigate } = await import("../../core/routing");
      dispatchSkillRouteNavigate({
        skillId: "experiment",
        subpageId: "optimization",
      });
      context.onNavigate?.(
        "experiment",
        undefined,
        undefined,
        context.projectID,
      );
      handoffTriggered = true;
    }

    return boundedJSON({
      ...diagnosis,
      inspectedPaperIds,
      extractedConditionCount: rawConditions.length,
      literaturePointCount: literaturePoints.length,
      measuredPointCount: measuredPoints.length,
      handoffTriggered,
    });
  }

  if (call.tool === "lookup_clean_bibliography") {
    knownKeys(call.arguments, [
      "rawText",
      "format",
      "journalStyle",
      "textEncoding",
      "upgradePreprints",
    ]);
    const rawText = argumentString(call, "rawText", 200_000);
    const { cleanAndNormalizeBibliography } = await import(
      "../../shared/literature/citationBibCleanupPipeline"
    );
    context.signal.throwIfAborted();
    const formatArg =
      call.arguments.format === "bibtex" ||
      call.arguments.format === "ris" ||
      call.arguments.format === "auto"
        ? call.arguments.format
        : "auto";
    const journalStyle =
      call.arguments.journalStyle === "iso4_abbrev" ||
      call.arguments.journalStyle === "expanded_full" ||
      call.arguments.journalStyle === "preserve"
        ? call.arguments.journalStyle
        : "iso4_abbrev";
    const textEncoding =
      call.arguments.textEncoding === "unicode" ||
      call.arguments.textEncoding === "bibtex_latex" ||
      call.arguments.textEncoding === "preserve"
        ? call.arguments.textEncoding
        : "unicode";
    const upgradePreprints = call.arguments.upgradePreprints !== false;

    const cleaned = cleanAndNormalizeBibliography({
      rawText,
      format: formatArg,
      journalStyle,
      textEncoding,
      upgradePreprints,
    });
    return boundedJSON({
      ok: true,
      tool: "lookup_clean_bibliography",
      detectedFormat: cleaned.detectedFormat,
      stats: cleaned.stats,
      changeLog: cleaned.changeLog,
      cleanedText: cleaned.cleanedText,
      markdownDiffReport: cleaned.markdownDiffReport,
    });
  }

  throw new Error(`未知的论文查阅跨模块工具：${call.tool}`);
}
