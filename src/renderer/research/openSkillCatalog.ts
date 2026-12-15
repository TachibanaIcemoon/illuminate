import type { IlluminateAPI, ProjectFilesAPI } from "../../shared/ipc";
import type { Paper, PaperFolder } from "../../shared/models";
import { knownKeys } from "../ai/toolContracts";
import type { WorkspaceProject } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { argumentString, boundedJSON } from "./context";
import { LITERATURE_AGENT_TOOL_DEFINITIONS } from "./literatureAgentTools";
import type { ResearchAgentMode, ResearchToolCall } from "./types";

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
  "- 文献与资料 · 论文查阅（/lookup 公开学术接口自主论文查阅）：public_paper_lookup（优先并发查询 OpenAlex / Crossref / Europe PMC / PubMed / arXiv / Semantic Scholar / DBLP 七大免密钥公开学术库，融合去重 DOI、撤稿/勘误预警、OpenAlex 公开期刊指标、开放全文段落与 6 种标准引文）、lookup_paper_passages（跨本地论文与 SI PDF 秒级全文检索 [p.X] 原文片段与标准引文）",
  "- 探索 · Literature（/literature PaperSearch 权威多源学术文献平台）：paper_search_query（多源文献检索与自动 DOI 核验）、paper_verify_doi（批量 DOI 真实性核验）、paper_search_snippets（论文正文 Full Text 片段检索）、paper_journal_metrics（期刊影响因子 IF 与 JCR/中科院/新锐分区查询）、paper_citations（参考文献与施引文献网络）、paper_download（合法授权全文 PDF 与 SI 补充材料下载）、paper_open_in_preview（一键导入并在 Preview 阅读器打开）、search_literature",
  "- 探索 · Draw（/draw 二维化学绘图）：reactio_draw（传入分子 SMILES 或反应 SMILES 新建图稿）、reactio_import（导入 CDX/CDXML）",
  "- 探索 · Model（/model 三维原子建模）：modeling_tool（晶体/分子构建、对称性、位点与几何测量）",
  "- 数据 · Preview（/preview 本地 PDF/SI 阅读批注、论文查阅台 /lookup、文献文件夹与知识网络）：lookup_paper_passages（跨本地论文 PDF 全文检索 [p.X] 原文片段与标准引文）、read_paper、read_docx、ocr_scan、list_literature_folders、create_literature_folder、assign_folder_to_project、read_knowledge、citation_search、citation_expand、citation_compare、read_citation_network",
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
