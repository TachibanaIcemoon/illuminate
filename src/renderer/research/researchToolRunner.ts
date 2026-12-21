import type { ResearchPaperSearchResult, IlluminateAPI } from "../../shared/ipc";
import { readReceipt } from "../desk/receipts";
import {loadPage} from "../calculator/session";
import type { Paper, PaperFolder } from "../../shared/models";
import type { WorkspaceID } from "../components/libraryState";
import type { WorkspaceProject } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { waitForOperation } from "../ai/operation";
import { knownKeys } from "../ai/toolContracts";
import { REACTIO_NAMESPACE, summarizeReactioDrawing, type ReactioDrawing } from "../chemistry/reactioDrawings";
import { CITATION_NAMESPACE } from "../../shared/citations";
import { listDocuments, listProjectAssets } from "../workbench/persistence";
import {
  argumentString,
  boundedJSON,
  inspectBoundContext,
  resolveOpenWorkspaceTarget,
  saveResearchNote,
} from "./context";
import { executeExtendedResearchTool } from "./workspaceAutomation";
import { interpretSpectrum } from "./spectrumAgent";
import type { ReviewChange } from "./localFiles";
import type { ScientificOutput } from "./chatFiles";
import { canonicalWorkspace, checkSkillToolAccess, type ConversationSkill } from "./conversationSkills";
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
  assertPermission?:(call:ResearchToolCall)=>void;
  calculatorAnchor?:import("../calculator/tool").CalculatorAnchor;
  onOutput?: (output:ScientificOutput)=>void;
  conversation: ResearchConversation;
  question: string;
  currentOptions: {
    preferences?: {outputLanguage:string};
    reviewChange?: ReviewChange;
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
  assertPermission,
  calculatorAnchor,
  onOutput,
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
    assertPermission?.(call);
    if (skill) checkSkillToolAccess(skill, call);
    if (isTerminalToolName(call.tool)) {
      const currentProject = getCurrentProjects().find(
        (item) => item.id === conversation.projectID && !item.archivedAt,
      ) as (WorkspaceProject & { localFolderPath?: string }) | undefined;
      if (!currentProject) throw new Error("当前项目已归档或不可用。");
      // Commands from a folder conversation must not fall into a focused SSH
      // session or another project's shell. A bound terminal keeps its own session.
      let workspaceRoot: string | undefined;
      if (currentProject.localFolderPath && conversation.context?.kind !== "terminal" &&
          (call.tool==="terminal_run_command" || call.tool==="terminal_open_session")) {
        if (conversation.mode !== "workspace" || getConversation()?.mode !== "workspace")
          throw Error("当前为只读模式，未启动终端。");
        if (call.arguments.id || call.arguments.sessionId ||
            (call.arguments.cwd && call.arguments.cwd!=="." && call.arguments.cwd!==currentProject.localFolderPath))
          throw Error("工作文件夹命令从当前目录启动。要使用指定会话，请在终端页面操作。");
        workspaceRoot = currentProject.localFolderPath;
        if (call.tool==="terminal_run_command") {
          if (!currentOptions.reviewChange) throw Error("当前环境不能确认终端命令。");
          const approved = await currentOptions.reviewChange({kind:"command",folder:workspaceRoot,
            shell:call.arguments.shell==="cmd"?"CMD":"PowerShell",
            command:argumentString(call,"command",8000),ticket:crypto.randomUUID()},signal);
          if (!approved) return JSON.stringify({cancelled:true});
        }
        signal.throwIfAborted();
        if (await api.projectFiles?.getLocalFolder(conversation.projectID)!==workspaceRoot ||
            !getCurrentProjects().some(p=>p.id===conversation.projectID && !p.archivedAt && p.localFolderPath===workspaceRoot) ||
            getConversation()?.mode!=="workspace") throw Error("工作目录或权限已变化，未运行命令。");
      }
      assertPermission?.(call);
      return executeTerminalTool(call, {
        workspaceRoot,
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
              hasLocalFolder: !!project.localFolderPath,
            })),
        );
      case "list_project_assets": {
        knownKeys(call.arguments, ["namespace", "query", "offset"]);
        const { namespace, query, offset = 0 } = call.arguments;
        if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 ||
            (namespace !== undefined && typeof namespace !== "string") ||
            (query !== undefined && typeof query !== "string")) throw Error("资料筛选条件或起始位置无效。");
        const kind = namespace === "citations" ? CITATION_NAMESPACE : namespace;
        const phrase = query?.trim().toLowerCase();
        const rows = (await listProjectAssets(conversation.projectID)).filter(row =>
          row.namespace !== "conversations" && row.namespace !== "projects" && (!kind || row.namespace === kind) &&
          (!phrase || row.title.toLowerCase().includes(phrase)));
        // Avoid summarizeDocument's 30-item array sample swallowing older assets.
        if (!offset && rows.length <= 30) return boundedJSON(rows);
        return boundedJSON({ total: rows.length, offset, entries: rows.slice(offset, offset + 30),
          nextOffset: offset + 30 < rows.length ? offset + 30 : null });
      }
      case "inspect_asset": {
        const raw = argumentString(call, "namespace");
        const namespace = raw === "citations" ? CITATION_NAMESPACE : raw;
        const id = argumentString(call, "id");
        if(namespace==="calculator"){
          const {calculatorContext}=await import("../calculator/tool");
          const page=await loadPage(conversation.projectID,id);
          signal.throwIfAborted();
          return boundedJSON(calculatorContext(page.current));
        }
        if (namespace === "reaction" || namespace === "hplc") {
          const { executeSkillAnalysisTool } = await import("./skillAnalysisTools");
          return executeSkillAnalysisTool({ action: "tool", tool: namespace === "hplc" ? "read_hplc_batch" : "read_reaction_project",
            arguments: { id } }, conversation, api.reaction, signal, { hplcAPI: api.hplc });
        }
        if (
          ![
            CITATION_NAMESPACE,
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
      case "read_tool_result": {
        const current=getConversation();
        if(!current||current.id!==conversation.id||current.projectID!==conversation.projectID||
          !getCurrentProjects().some(p=>p.id===conversation.projectID&&!p.archivedAt))
          throw Error("原对话或当前项目已不可用。");
        return readReceipt(current,sessionID,clean,call.arguments,name=>{
          signal.throwIfAborted();
          assertPermission?.({tool:name,action:"tool",arguments:{}});
        },async id=>(await api.hplc?.get(id))?.revision);
      }
      case "read_paper": {
        const page=call.arguments.page;
        if(page!==undefined && (typeof page!=="number"||!Number.isSafeInteger(page)||page<1))
          throw Error("论文页码从 1 开始，请指定正整数。");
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
          signal,undefined,undefined,{page},
        );
      }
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
        const latest = getConversation() ?? conversation;
        return executeSkillAnalysisTool(
          call,
          conversation.mode === "readOnly" ? { ...latest, mode: "readOnly" } : latest,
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
      case "calculate_math": {
        const {executeCalculator}=await import("../calculator/tool");
        signal.throwIfAborted();
        const available=()=>getCurrentProjects().some(p=>p.id===conversation.projectID&&!p.archivedAt);
        if(!available())throw Error("项目已不可用，未启动计算。");
        return executeCalculator(call.arguments,{
          projectID:conversation.projectID,context:conversation.context,question:clean,
          api:api.calculator,signal,onOutput,anchor:calculatorAnchor,
          canWrite:()=>{
            const current=getConversation();
            return available()&&current?.projectID===conversation.projectID&&!current.archivedAt&&
              conversation.mode==="workspace"&&current.mode==="workspace";
          },
        });
      }
      case "analyze_data":
      case "analyze_spectrum":
      case "spectrum_interpretation": {
        const { executeScientificReadTool } = await import(
          "./scientificTools"
        );
        signal.throwIfAborted();
        const source = getConversation()?.context ?? conversation.context;
        const kind = call.tool === "analyze_data" ? "data" : "spectrum";
        const tool = source?.kind === kind && call.arguments.id === undefined
          ? { ...call, arguments: { ...call.arguments, id: source.sourceID } } : call;
        if (call.tool!=="spectrum_interpretation") return executeScientificReadTool(tool, conversation.projectID);
        knownKeys(call.arguments,["id","spectrumIndex","lower","upper"]);
        const computation = await executeScientificReadTool({...tool,tool:"analyze_spectrum"},conversation.projectID);
        signal.throwIfAborted();
        return interpretSpectrum(api.ai,clean,computation,currentOptions.preferences?.outputLanguage??"zh",signal);
      }
      case "search_literature": {
        const results = await waitForOperation(
          api.research.search(argumentString(call,"query",500),typeof call.arguments.maxResults==="number"?call.arguments.maxResults:undefined),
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
        const requestedWorkspace = argumentString(call,"workspace");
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
        if (requestedWorkspace === "spectrum" && call.arguments.id === undefined) {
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
        const normalizedCall: ResearchToolCall = { ...call, arguments: { ...call.arguments,
          workspace: requestedWorkspace === "spectrum" && call.arguments.namespace === "hplc"
            ? "hplc" : canonicalWorkspace(requestedWorkspace),
        } };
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
          mode: conversation.mode, api, signal, sessionID, papers: currentOptions.papers, question:clean,
          reviewChange:currentOptions.reviewChange, onOutput,
          checkActive() {
            const live=getConversation();
            if (!live || live.archivedAt || live.mode!=="workspace" || live.projectID!==conversation.projectID ||
                !getCurrentProjects().some(p=>p.id===conversation.projectID && !p.archivedAt))
              throw Error("会话或项目权限已更改，未写入文件。");
          },
        });
    }
  };
}
