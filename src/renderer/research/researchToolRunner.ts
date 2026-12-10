import type { ResearchPaperSearchResult, IlluminateAPI } from "../../shared/ipc";
import type { Paper, PaperFolder } from "../../shared/models";
import type { WorkspaceID } from "../components/libraryState";
import type { WorkspaceProject } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { waitForOperation } from "../ai/operation";
import { REACTIO_NAMESPACE, summarizeReactioDrawing, type ReactioDrawing } from "../chemistry/reactioDrawings";
import { listDocuments, listProjectAssets } from "../workbench/persistence";
import {
  argumentString,
  boundedJSON,
  inspectBoundContext,
  resolveOpenWorkspaceTarget,
  saveResearchNote,
} from "./context";
import { executeExtendedResearchTool } from "./workspaceAutomation";
import { checkSkillToolAccess, type ConversationSkill } from "./conversationSkills";
import { executeCitationTool } from "./knowledgeTools";
import {
  executeLiteratureAgentTool,
  isLiteratureAgentToolName,
} from "./literatureAgentTools";
import {
  executeProjectFolderTool,
  executeUnifiedExperimentTool,
  isProjectFolderToolName,
  isUnifiedExperimentToolName,
} from "./openSkillCatalog";
import { dispatchSkillRouteNavigate } from "../../core/routing";
import { executeTerminalTool, isTerminalToolName } from "./terminalTools";
import { contextKey, type ResearchConversation, type ResearchToolCall } from "./types";

interface ResearchToolRunnerOptions {
  conversation: ResearchConversation;
  question: string;
  currentOptions: {
    projects: Pick<ProjectController, "projects" | "create"> &
      Partial<Pick<ProjectController, "setPaperFolders">> & {
        bindLocalFolder?: (projectID: string) => Promise<string | null>;
        setLocalFolderPath?: (projectID: string, path?: string) => void;
      };
    papers: readonly Paper[];
    folders?: readonly PaperFolder[];
    onCreateFolder?: (name: string) => Promise<PaperFolder> | PaperFolder;
    onNavigate: (
      workspace: WorkspaceID,
      id?: string,
      namespace?: string,
      projectID?: string,
    ) => void;
  };
  /** Project availability must be checked at execution time and after awaits. */
  getCurrentProjects(): ProjectController["projects"];
  getConversation(): ResearchConversation | undefined;
  persist(record: ResearchConversation): Promise<void>;
  api: IlluminateAPI;
  signal: AbortSignal;
  sessionID: string;
  citations: ResearchPaperSearchResult[];
  skill?: ConversationSkill;
}

/** Executes fixed tools for the originating conversation, independent of React state. */
export function createResearchToolRunner({
  conversation,
  question: clean,
  currentOptions,
  getCurrentProjects,
  getConversation,
  persist,
  api,
  signal,
  sessionID,
  citations,
  skill,
}: ResearchToolRunnerOptions): (call: ResearchToolCall) => Promise<string> {
  return async (call: ResearchToolCall): Promise<string> => {
    signal.throwIfAborted();
    if (skill) checkSkillToolAccess(skill, call);
    if (isTerminalToolName(call.tool)) {
      const currentProject = getCurrentProjects().find(
        (item) => item.id === conversation.projectID && !item.archivedAt,
      ) as (WorkspaceProject & { localFolderPath?: string }) | undefined;
      if (!currentProject) throw new Error("当前项目已归档或不可用。");
      return executeTerminalTool(call, {
        projectID: conversation.projectID,
        projectLocalFolder: currentProject.localFolderPath,
        mode: conversation.mode,
        terminal: api.terminal,
        projectFiles: api.projectFiles,
        signal,
      });
    }
    if (isProjectFolderToolName(call.tool)) {
      return executeProjectFolderTool(call, {
        projectID: conversation.projectID,
        mode: conversation.mode,
        projects: currentOptions.projects,
        getCurrentProjects,
        papers: currentOptions.papers,
        folders: currentOptions.folders,
        onCreateFolder: currentOptions.onCreateFolder,
        api,
        projectFiles: api.projectFiles,
        signal,
      });
    }
    if (isUnifiedExperimentToolName(call.tool)) {
      if (
        !getCurrentProjects().some(
          (item) => item.id === conversation.projectID && !item.archivedAt,
        )
      ) {
        throw new Error("当前项目已归档或不可用。");
      }
      return executeUnifiedExperimentTool(call, {
        projectID: conversation.projectID,
        mode: conversation.mode,
        api,
        signal,
      });
    }
    if (isLiteratureAgentToolName(call.tool)) {
      if (
        !getCurrentProjects().some(
          (item) => item.id === conversation.projectID && !item.archivedAt,
        )
      ) {
        throw new Error("当前项目已归档或不可用。");
      }
      return executeLiteratureAgentTool(call, {
        projectID: conversation.projectID,
        mode: conversation.mode,
        api,
        citations,
        getCurrentProjects,
        onNavigate: currentOptions.onNavigate,
        signal,
      });
    }
    switch (call.tool) {
      case "list_projects":
        return boundedJSON(
          getCurrentProjects()
            .filter((project) => !project.archivedAt)
            .map((project) => ({
              id: project.id,
              name: project.name,
              paperFolderIDs: project.paperFolderIDs,
              localFolderPath:
                (project as WorkspaceProject & { localFolderPath?: string }).localFolderPath ?? null,
            })),
        );
      case "list_project_assets":
        return boundedJSON(await listProjectAssets(conversation.projectID));
      case "inspect_asset": {
        const namespace = argumentString(call, "namespace");
        const id = argumentString(call, "id");
        if (
          ![
            "analysis",
            "spectroscopy",
            "drawing",
            "reactio-draw",
            "modeling",
            "wavefunction",
            "molecules",
            "files",
            "notes",
          ].includes(namespace)
        )
          throw new Error("资料类型尚未接入。");
        const record = (
          await listDocuments<{ id: string; [key: string]: unknown }>(
            namespace,
            conversation.projectID,
          )
        ).find((item) => item.id === id);
        if (!record)
          throw new Error("当前项目没有此资料，先读取资源列表。");
        return boundedJSON(namespace === REACTIO_NAMESPACE ? summarizeReactioDrawing(record as unknown as ReactioDrawing) : record);
      }
      case "read_paper":
        return inspectBoundContext(
          {
            ...conversation,
            context: {
              kind: "paper",
              sourceID: argumentString(call, "id"),
              title: "本地论文",
            },
          },
          currentOptions.projects.projects,
          currentOptions.papers,
          api,
          signal,
        );
      case "read_knowledge":
        return inspectBoundContext(
          { ...conversation, context: { kind: "knowledge", sourceID: "library", title: "知识网络" } },
          currentOptions.projects.projects, currentOptions.papers, api, signal,
        );
      case "citation_search":
      case "citation_expand":
      case "citation_compare":
      case "read_citation_network":
        if (!getCurrentProjects().some((project) => project.id === conversation.projectID && !project.archivedAt))
          throw new Error("当前项目已归档或不可用。");
        return executeCitationTool(call, {
          projectID: conversation.projectID, papers: currentOptions.papers, api: api.citations, signal,
        }, getConversation()?.context ?? conversation.context);
      case "analyze_molecule":
      case "analyze_volume":
      case "list_reaction_projects":
      case "read_reaction_project":
      case "create_photoreaction_bo_project":
      case "backfill_hplc_to_reaction":
      case "screen_reaction_conditions":
      case "rank_reaction_conditions":
      case "list_hplc_batches":
      case "read_hplc_batch":
      case "import_hplc_archive":
      case "plot_hplc_curve": {
        const { executeSkillAnalysisTool } = await import("./skillAnalysisTools");
        return executeSkillAnalysisTool(
          call,
          getConversation() ?? conversation,
          api.reaction,
          signal,
          {
            hplcAPI: api.hplc,
            projectFiles: api.projectFiles,
            ai: api.ai,
            question: clean,
          },
        );
      }
      case "analyze_data":
      case "analyze_spectrum": {
        const { executeScientificReadTool } = await import(
          "./scientificTools"
        );
        signal.throwIfAborted();
        const source = getConversation()?.context ?? conversation.context;
        const kind = call.tool === "analyze_data" ? "data" : "spectrum";
        const tool = source?.kind === kind && call.arguments.id === undefined
          ? { ...call, arguments: { ...call.arguments, id: source.sourceID } } : call;
        return executeScientificReadTool(tool, conversation.projectID);
      }
      case "search_literature": {
        const results = await waitForOperation(
          api.research.search(argumentString(call, "query", 500)),
          signal,
        );
        citations.push(
          ...results.filter(
            (item) =>
              !citations.some(
                (prior) =>
                  (prior.paperId ?? prior.url ?? prior.title) ===
                  (item.paperId ?? item.url ?? item.title),
              ),
          ),
        );
        return results.length
          ? "真实检索结果（摘要/元数据，未读取全文）：\n" +
              boundedJSON(results)
          : "没有检索到文献。请调整关键词，不得编造来源。";
      }
      case "open_workspace": {
        const project = getCurrentProjects().find(
          (item) =>
            item.id === conversation.projectID && !item.archivedAt,
        );
        if (!project) throw new Error("绑定项目已归档或不可用，未导航。");
        const requestedWorkspace =
          typeof call.arguments.workspace === "string"
            ? call.arguments.workspace.trim()
            : undefined;
        if (requestedWorkspace === "literature") {
          if (
            call.arguments.namespace !== undefined &&
            call.arguments.namespace !== "literature"
          ) {
            throw new Error("资料类型与 Literature 工作区不匹配，未导航。");
          }
          if (typeof window !== "undefined") {
            const tab =
              typeof call.arguments.tab === "string"
                ? call.arguments.tab.trim()
                : undefined;
            const query =
              typeof call.arguments.query === "string"
                ? call.arguments.query.trim()
                : undefined;
            const doi =
              typeof call.arguments.doi === "string"
                ? call.arguments.doi.trim()
                : undefined;
            if (tab || query || doi) {
              window.dispatchEvent(
                new CustomEvent("illuminate:literature-navigate", {
                  detail: { tab, query, doi },
                }),
              );
            }
          }
          currentOptions.onNavigate(
            "literature",
            undefined,
            undefined,
            conversation.projectID,
          );
          return "已向literature工作区提交导航请求；加载结果以工作区实际状态为准。没有运行新的科学分析。";
        }
        if (
          requestedWorkspace === "experiment" ||
          requestedWorkspace === "design" ||
          requestedWorkspace === "separate" ||
          requestedWorkspace === "optimization"
        ) {
          const subpageId =
            typeof call.arguments.subpage === "string" && call.arguments.subpage.trim()
              ? call.arguments.subpage.trim()
              : requestedWorkspace === "experiment"
                ? "overview"
                : requestedWorkspace;
          dispatchSkillRouteNavigate({ skillId: "experiment", subpageId });
          currentOptions.onNavigate(
            "experiment",
            undefined,
            undefined,
            conversation.projectID,
          );
          return `已向experiment工作区（${subpageId}）提交导航请求；加载结果以工作区实际状态为准。没有运行新的科学分析。`;
        }
        if (requestedWorkspace === "spectrum") {
          const subpageId =
            typeof call.arguments.subpage === "string" && call.arguments.subpage.trim()
              ? call.arguments.subpage.trim()
              : "overview";
          dispatchSkillRouteNavigate({ skillId: "spectrum", subpageId });
          currentOptions.onNavigate(
            "spectroscopy",
            undefined,
            undefined,
            conversation.projectID,
          );
          return `已向spectroscopy工作区（${subpageId}）提交导航请求；加载结果以工作区实际状态为准。没有运行新的科学分析。`;
        }
        const normalizedCall =
          requestedWorkspace === "preview"
            ? {
                ...call,
                arguments: { ...call.arguments, workspace: "library" },
              }
            : call;
        const targetWorkspaceName = String(
          normalizedCall.arguments.workspace ?? "",
        );
        const needsProjectAssets = ![
          "library",
          "favorites",
          "terminal",
          "research-runs",
          "reaction",
          "hplc",
        ].includes(targetWorkspaceName);
        const target = resolveOpenWorkspaceTarget(
          normalizedCall,
          project,
          needsProjectAssets
            ? await listProjectAssets(conversation.projectID)
            : [],
          currentOptions.papers,
          targetWorkspaceName === "reaction" && normalizedCall.arguments.id !== undefined && api.reaction
            ? (await api.reaction.list()).projects : [],
          targetWorkspaceName === "hplc" && normalizedCall.arguments.id !== undefined && api.hplc
            ? await api.hplc.list() : [],
        );
        const { workspace, id, namespace, context } = target;
        signal.throwIfAborted();
        if (context) {
          const latest = getConversation();
          if (latest) {
            const origins =
              latest.context &&
              contextKey(latest.context) !== contextKey(context)
                ? [...(latest.originContexts ?? []), latest.context]
                : latest.originContexts;
            await persist({
              ...latest,
              context,
              originContexts: origins?.filter(
                (value, index, all) =>
                  all.findIndex(
                    (candidate) =>
                      contextKey(candidate) === contextKey(value),
                  ) === index,
              ),
              updatedAt: Date.now(),
            });
          }
        }
        signal.throwIfAborted();
        if (
          !getCurrentProjects().some(
            (item) => item.id === project.id && !item.archivedAt,
          )
        )
          throw new Error("绑定项目已归档，打开请求未提交。");
        currentOptions.onNavigate(
          workspace,
          id,
          namespace,
          conversation.projectID,
        );
        return `已向${workspace}工作区提交${id ? `资料 ${id}（${namespace ?? "论文"}）的打开` : "导航"}请求；加载结果以工作区实际状态为准。没有运行新的科学分析。`;
      }
      case "create_project": {
        if (
          conversation.mode !== "workspace" ||
          !/(创建|新建|建立|create|new project)/i.test(clean)
        )
          throw new Error(
            "建立项目需要工作区内修改模式和用户明确的创建请求。",
          );
        const project = await currentOptions.projects.create(
          argumentString(call, "name", 100),
        );
        return `已创建项目「${project.name}」，id=${project.id}。本对话继续绑定原项目，不会自动搬移文件。`;
      }
      case "save_note": {
        if (
          conversation.mode !== "workspace" ||
          !/(保存|写入|存到|存为|记录到|save|write)/i.test(clean)
        )
          throw new Error(
            "保存笔记需要工作区内修改模式和用户明确的保存请求。",
          );
        return saveResearchNote(
          conversation.projectID,
          argumentString(call, "title", 100),
          argumentString(call, "markdown", 80_000),
        );
      }
      default:
        return executeExtendedResearchTool(call, { projectID: conversation.projectID, context: getConversation()?.context ?? conversation.context,
          mode: conversation.mode, api, signal, sessionID, papers: currentOptions.papers });
    }
  };
}
