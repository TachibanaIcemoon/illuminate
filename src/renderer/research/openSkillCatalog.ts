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

export type ProjectFolderToolName = (typeof PROJECT_FOLDER_TOOL_NAMES)[number];

export function isProjectFolderToolName(tool: string): tool is ProjectFolderToolName {
  return (PROJECT_FOLDER_TOOL_NAMES as readonly string[]).includes(tool);
}

export const OPEN_SKILL_TOOL_DEFINITIONS: Readonly<Record<string, string>> = {
  get_project_local_folder:
    '{"directory":""} 查询当前项目已关联的本地磁盘文件夹路径，并列出其中的顶层或指定子目录文件。',
  bind_project_local_folder:
    "{} 在工作区内修改模式下打开系统文件夹选择器，为当前项目关联或更换本地磁盘文件夹。",
  list_literature_folders:
    "{} 列出所有文献文件夹、各文件夹内论文数量与标题，以及每个文件夹已关联的项目。",
  create_literature_folder:
    '{"name":"文件夹名称","projectId":"可选关联项目id"} 在工作区内修改模式下新建文献文件夹，并可自动关联到项目。',
  assign_folder_to_project:
    '{"folderId":"文献文件夹id或名称","projectId":"可选目标项目id，省略为当前项目","linked":true} 关联或解除文献文件夹与项目的绑定关系。',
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
};

export const OPEN_NATURAL_LANGUAGE_TOOL_SPEC = [
  "【全工作区开放自然语言技能目录（无需 / 命令前缀，可直接按用户自然语言意图自由组合调用）】",
  "- 项目与本地文件夹（/project）：list_projects、get_project_local_folder、bind_project_local_folder、list_project_files、read_project_file、list_project_assets、inspect_asset、create_project、save_note",
  "- 探索 · Research（/research）与反应优化（/reaction）：list_reaction_projects、read_reaction_project、create_photoreaction_bo_project、backfill_hplc_to_reaction、screen_reaction_conditions、rank_reaction_conditions",
  "- 探索 · Draw（/draw 二维化学绘图）：reactio_draw（传入分子 SMILES 或反应 SMILES 新建图稿）、reactio_import（导入 CDX/CDXML）",
  "- 探索 · Model（/model 三维原子建模）：modeling_tool（晶体/分子构建、对称性、位点与几何测量）",
  "- 数据 · Data（/data 统计回归）：analyze_data（描述统计、OLS 线性拟合、分布直方图）",
  "- 数据 · Spectrum（/spectrum 谱图分析）：analyze_spectrum（本地寻峰、区间积分与拟合）",
  "- 数据 · Structure（/structure 结构与轨迹）：analyze_molecule（结构摘要、轨迹 RMSD/回转半径、距离/角度/二面角/配位数 CV）",
  "- 数据 · Wavefunction（/wavefunction 波函数体数据）：analyze_volume（三维网格积分、极值与平面平均）",
  "- 数据 · HPLC（/hplc 色谱批次与曲线）：list_hplc_batches、read_hplc_batch、import_hplc_archive、plot_hplc_curve（自然语言生成内嵌产率/转化率/组间对比曲线卡片）",
  "- 一级模块 · Literature（/literature PaperSearch 权威多源学术文献平台）：paper_search_query（多源文献检索与自动 DOI 核验）、paper_verify_doi（批量 DOI 真实性核验）、paper_search_snippets（论文正文 Full Text 片段检索）、paper_journal_metrics（期刊影响因子 IF 与 JCR/中科院/新锐分区查询）、paper_citations（参考文献与施引文献网络）、paper_download（合法授权全文 PDF 与 SI 补充材料下载）、paper_open_in_preview（一键导入并在相邻 Preview 阅读器打开）、search_literature",
  "- 相邻一级模块 · Preview（/preview 本地 PDF/SI 阅读批注、文献文件夹与知识网络）：read_paper、read_docx、ocr_scan、list_literature_folders、create_literature_folder、assign_folder_to_project、read_knowledge、citation_search、citation_expand、citation_compare、read_citation_network",
  "- 终端 · Terminal（/terminal 实时命令行）：terminal_list_sessions、terminal_open_session、terminal_run_command（直接在 PowerShell/CMD/SSH 终端中实时运行命令并获取退出码与输出）、terminal_read_output",
  "- 工作区跳转：open_workspace（支持 projects、research-runs、literature、preview/library、favorites、concepts、drawing、modeling、analysis、spectroscopy、molecules、wavefunction、reaction、hplc、terminal）",
  "【学术文献零幻觉硬性准则（DeepSeek 必须严格遵守）】：涉及任何学术文献检索、DOI 查验、论文正文片段、引文关系、期刊影响因子（IF）或 JCR/中科院分区查询时，必须先调用经过验证的 PaperSearch 工具（paper_search_query、paper_verify_doi、paper_search_snippets、paper_journal_metrics、paper_citations）；绝对严禁凭模型记忆编造任何虚假论文标题、作者、年份、虚假 DOI、正文引语或猜测期刊影响因子与分区（工具返回未找到或未配置密钥时必须如实告知）。",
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
          localFolder,
          directory: cleanDir,
          error: cause instanceof Error ? cause.message : "读取本地文件夹列表失败。",
        });
      }
    }
    return boundedJSON({
      projectID,
      projectName: currentProject.name,
      bound: true,
      localFolder,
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
      localFolder: chosen,
      topEntries: entries,
      message: `已将项目「${currentProject.name}」关联到本地文件夹：${chosen}`,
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
