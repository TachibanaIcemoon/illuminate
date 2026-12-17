import type { ResearchPaperSearchResult, IlluminateAPI } from "../../shared/ipc";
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
  executeLookupAdvancedTool,
  executeProjectFolderTool,
  executeScientificOpenTool,
  executeUnifiedExperimentTool,
  isLookupAdvancedToolName,
  isProjectFolderToolName,
  isScientificOpenToolName,
  isUnifiedExperimentToolName,
} from "./openSkillCatalog";
import {
  CITATION_STYLE_LABELS,
  formatAcademicCitation,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import {
  dispatchPaperLookupNavigate,
  type PaperLookupNavigateDetail,
} from "../../shared/literature/pdfEvents";
import type {
  PublicAcademicSourceID,
  PublicPaperLookupResponse,
} from "../../shared/literature/publicLookupTypes";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type {
  PublicLiteratureCapableAPI,
  ResolvedPaperMetadata,
} from "../lookup/paperLookupEngine";
import { dispatchSkillRouteNavigate } from "../../core/routing";
import { executeTerminalTool, isTerminalToolName } from "./terminalTools";
import { contextKey, type ResearchConversation, type ResearchToolCall } from "./types";

interface ResearchToolRunnerOptions {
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
    if (isLookupAdvancedToolName(call.tool)) {
      return executeLookupAdvancedTool(call, {
        projectID: conversation.projectID,
        mode: conversation.mode,
        conversationContext:
          getConversation()?.context ?? conversation.context,
        getCurrentProjects,
        papers: currentOptions.papers,
        api,
        citations,
        onNavigate: currentOptions.onNavigate,
        signal,
      });
    }
    if (isScientificOpenToolName(call.tool)) {
      return executeScientificOpenTool(call, {
        projectID: conversation.projectID,
        mode: conversation.mode,
        conversationContext:
          getConversation()?.context ?? conversation.context,
        getCurrentProjects,
        papers: currentOptions.papers,
        api,
        citations,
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
      case "public_paper_lookup": {
        knownKeys(call.arguments, [
          "query",
          "expandedQueries",
          "openAccessOnly",
          "limit",
          "citationStyle",
          "yearFrom",
          "yearTo",
          "sources",
        ]);
        const query = argumentString(call, "query", 500);
        const {
          findMatchingLocalPaperForLookupItem,
          planDeterministicLookupQueries,
          publicLookupItemToCitationInput,
        } = await import("../lookup/paperLookupEngine");
        signal.throwIfAborted();
        const rawExpanded = call.arguments.expandedQueries;
        const expandedQueries = Array.isArray(rawExpanded)
          ? rawExpanded
              .filter((q): q is string => typeof q === "string" && q.trim().length > 0)
              .map((q) => q.trim().slice(0, 160))
              .slice(0, 3)
          : planDeterministicLookupQueries(query).queries;

        const openAccessOnly =
          typeof call.arguments.openAccessOnly === "boolean"
            ? call.arguments.openAccessOnly
            : false;
        const rawLimit = call.arguments.limit;
        const limit =
          typeof rawLimit === "number" && Number.isFinite(rawLimit)
            ? Math.min(40, Math.max(1, Math.floor(rawLimit)))
            : 12;
        const yearFrom =
          typeof call.arguments.yearFrom === "number" &&
          Number.isInteger(call.arguments.yearFrom)
            ? call.arguments.yearFrom
            : undefined;
        const yearTo =
          typeof call.arguments.yearTo === "number" &&
          Number.isInteger(call.arguments.yearTo)
            ? call.arguments.yearTo
            : undefined;
        const validSources: readonly PublicAcademicSourceID[] = [
          "openalex",
          "crossref",
          "europepmc",
          "pubmed",
          "arxiv",
          "semanticscholar",
          "dblp",
        ];
        const sources = Array.isArray(call.arguments.sources)
          ? call.arguments.sources.filter(
              (s): s is PublicAcademicSourceID =>
                typeof s === "string" &&
                validSources.includes(s as PublicAcademicSourceID),
            )
          : undefined;

        const rawStyle =
          call.arguments.citationStyle !== undefined
            ? argumentString(call, "citationStyle", 20).toLowerCase()
            : "gbt7714";
        const validStyles: readonly CitationStyle[] = [
          "gbt7714",
          "acs",
          "apa",
          "bibtex",
          "ris",
          "csljson",
        ];
        if (!validStyles.includes(rawStyle as CitationStyle)) {
          throw new Error(
            "citationStyle 仅支持 gbt7714、acs、apa、bibtex、ris 或 csljson。",
          );
        }
        const citationStyle = rawStyle as CitationStyle;

        const litApi = api?.literature as PublicLiteratureCapableAPI | undefined;
        let lookupResponse: PublicPaperLookupResponse;
        let offlineFallback = false;

        if (typeof litApi?.publicLookup === "function") {
          lookupResponse = await litApi.publicLookup({
            query,
            expandedQueries,
            openAccessOnly,
            limit,
            includeFullTextSnippets: true,
            ...(yearFrom !== undefined ? { yearFrom } : {}),
            ...(yearTo !== undefined ? { yearTo } : {}),
            ...(sources && sources.length > 0 ? { sources } : {}),
          });
        } else {
          offlineFallback = true;
          lookupResponse = {
            query,
            executedQueries: expandedQueries.length > 0 ? expandedQueries : [query],
            sourcesQueried: sources && sources.length > 0 ? [...sources] : [...validSources],
            items: [],
            traces: [],
            totalRawHits: 0,
            deduplicatedCount: 0,
            openAccessCount: 0,
            durationMs: 0,
          };
        }
        signal.throwIfAborted();

        const enrichedItems = lookupResponse.items.slice(0, limit).map((item, idx) => {
          const matchedLocal = findMatchingLocalPaperForLookupItem(
            item,
            currentOptions.papers,
          );
          const localPreviewPaperId =
            item.localPreviewPaperId ?? matchedLocal?.id;
          const formattedCitation = formatAcademicCitation(
            publicLookupItemToCitationInput(item),
            citationStyle,
            idx + 1,
          );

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
            !citations.some(
              (prior) =>
                (prior.paperId ?? prior.url ?? prior.title) ===
                (citationEntry.paperId ?? citationEntry.url ?? citationEntry.title),
            )
          ) {
            citations.push(citationEntry);
          }

          return {
            index: idx + 1,
            id: item.id,
            title: item.title,
            authors: item.authors,
            year: item.year,
            journal: item.journal,
            doi: item.doi,
            pmid: item.pmid,
            pmcid: item.pmcid,
            arxivId: item.arxivId,
            citationCount: item.citationCount,
            isOpenAccess: item.isOpenAccess,
            isPreprint: item.isPreprint,
            isRetracted: item.isRetracted,
            editorialAlerts: item.editorialAlerts,
            venueMetrics: item.venueMetrics,
            hasOpenAccessPdf: Boolean(
              item.isOpenAccess || item.openAccessPdfUrl || item.arxivId || item.pmcid,
            ),
            localPreviewPaperId,
            matchedSources: item.matchedSources,
            abstract: item.abstract,
            fullTextSnippets: item.fullTextSnippets,
            citation: formattedCitation,
          };
        });

        return boundedJSON({
          query: lookupResponse.query,
          executedQueries: lookupResponse.executedQueries,
          sourcesQueried: lookupResponse.sourcesQueried,
          citationStyle,
          citationStyleLabel: CITATION_STYLE_LABELS[citationStyle],
          totalRawHits: lookupResponse.totalRawHits,
          deduplicatedCount: lookupResponse.deduplicatedCount,
          openAccessCount: lookupResponse.openAccessCount,
          retractedOrAlertCount: lookupResponse.retractedOrAlertCount ?? 0,
          durationMs: lookupResponse.durationMs,
          ...(offlineFallback
            ? {
                offlineFallback: true,
                message:
                  "当前环境未注入公开学术接口网络通道，未编造任何外部文献结果。",
              }
            : {}),
          traces: lookupResponse.traces,
          papers: enrichedItems,
          citations: enrichedItems.map((it) => ({
            index: it.index,
            doi: it.doi,
            title: it.title,
            citation: it.citation,
          })),
        });
      }
      case "lookup_paper_passages": {
        knownKeys(call.arguments, [
          "query",
          "folderId",
          "paperId",
          "limit",
          "citationStyle",
        ]);
        const query = argumentString(call, "query", 400);
        const {
          getPaperLookupIndexStats,
          indexPapersBatch,
          resolvePaperMetadata,
          searchAcrossPapers,
        } = await import("../lookup/paperLookupEngine");
        signal.throwIfAborted();
        const rawFolder =
          call.arguments.folderId !== undefined
            ? argumentString(call, "folderId", 120)
            : undefined;
        const paperId =
          call.arguments.paperId !== undefined
            ? argumentString(call, "paperId", 120)
            : undefined;
        const rawLimit = call.arguments.limit;
        const limit =
          typeof rawLimit === "number" && Number.isFinite(rawLimit)
            ? Math.min(40, Math.max(1, Math.floor(rawLimit)))
            : 12;
        const rawStyle =
          call.arguments.citationStyle !== undefined
            ? argumentString(call, "citationStyle", 20).toLowerCase()
            : "gbt7714";
        const validStyles: readonly CitationStyle[] = [
          "gbt7714",
          "acs",
          "apa",
          "bibtex",
          "ris",
          "csljson",
        ];
        if (!validStyles.includes(rawStyle as CitationStyle)) {
          throw new Error(
            "citationStyle 仅支持 gbt7714、acs、apa、bibtex、ris 或 csljson。",
          );
        }
        const citationStyle = rawStyle as CitationStyle;

        let resolvedFolderId: string | undefined;
        if (rawFolder) {
          const folders = currentOptions.folders ?? [];
          const matchedFolder =
            folders.find((f) => f.id === rawFolder) ??
            folders.find(
              (f) => f.name.toLocaleLowerCase() === rawFolder.toLocaleLowerCase(),
            );
          resolvedFolderId = matchedFolder ? matchedFolder.id : rawFolder;
        }

        const candidatePapers = currentOptions.papers.filter((p) => {
          if (paperId && p.id !== paperId) return false;
          if (resolvedFolderId && p.folderID !== resolvedFolderId) return false;
          return true;
        });

        if (
          candidatePapers.length > 0 &&
          typeof api?.pdf?.read === "function"
        ) {
          await indexPapersBatch(
            candidatePapers,
            (id) => api.pdf.read(id),
            { maxPapers: 20, signal },
          );
        }
        signal.throwIfAborted();

        let literatureRecords: UnifiedLiteratureRecord[] = [];
        if (typeof api?.literature?.listRecords === "function") {
          try {
            const loaded = await api.literature.listRecords();
            if (Array.isArray(loaded)) literatureRecords = loaded;
          } catch {
            // Ignore optional LiteratureStore lookup failures in unit tests / offline mode
          }
        }
        signal.throwIfAborted();

        const hits = searchAcrossPapers(
          currentOptions.papers,
          query,
          {
            folderID: resolvedFolderId,
            paperIds: paperId ? [paperId] : undefined,
            includeLiteratureRecords: !paperId && !resolvedFolderId,
            limit,
          },
          literatureRecords,
        );

        const matchedPaperIds = [...new Set(hits.map((h) => h.paperId))];
        const formattedCitations = matchedPaperIds.map((id, idx) => {
          if (id.startsWith("lit:")) {
            const recId = id.slice(4);
            const rec = literatureRecords.find((r) => r.id === recId);
            const citation = formatAcademicCitation(
              {
                id,
                title: rec?.title ?? id,
                authors: rec?.authors,
                journal: rec?.journal,
                year: rec?.year,
                doi: rec?.doi,
                url: rec?.url,
                volume: rec?.volume,
                issue: rec?.issue,
                pages: rec?.pages,
              },
              citationStyle,
              idx + 1,
            );
            return { paperId: id, title: rec?.title ?? id, citation };
          }
          const paper = currentOptions.papers.find((p) => p.id === id);
          const meta: ResolvedPaperMetadata = paper
            ? resolvePaperMetadata(paper, literatureRecords)
            : { id, paperId: id, title: id, authors: [] };
          return {
            paperId: id,
            title: meta.title,
            doi: meta.doi,
            year: meta.year,
            journal: meta.journal,
            citation: formatAcademicCitation(meta, citationStyle, idx + 1),
          };
        });

        const indexStats = getPaperLookupIndexStats(candidatePapers);

        return boundedJSON({
          query,
          citationStyle,
          citationStyleLabel: CITATION_STYLE_LABELS[citationStyle],
          candidatePaperCount: candidatePapers.length,
          indexedPdfCount: indexStats.indexedPdfCount,
          totalIndexedPages: indexStats.totalIndexedPages,
          totalHits: hits.length,
          passages: hits.map((hit) => ({
            paperId: hit.paperId,
            paperTitle: hit.paperTitle,
            sourceKind: hit.sourceKind,
            pageNumber: hit.pageNumber,
            pageTag:
              hit.pageNumber !== undefined ? `[p.${hit.pageNumber}]` : undefined,
            doi: hit.doi,
            year: hit.year,
            journal: hit.journal,
            passage: `${hit.snippetBefore}${hit.matchedText}${hit.snippetAfter}`,
            matchedText: hit.matchedText,
            score: hit.score,
          })),
          citations: formattedCitations,
        });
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
        if (
          requestedWorkspace === "lookup" ||
          requestedWorkspace === "paper-lookup"
        ) {
          const rawTab =
            typeof call.arguments.tab === "string"
              ? call.arguments.tab.trim()
              : typeof call.arguments.subpage === "string"
                ? call.arguments.subpage.trim()
                : undefined;
          const validTab: PaperLookupNavigateDetail["tab"] =
            rawTab === "web-lookup" ||
            rawTab === "lookup" ||
            rawTab === "matrix" ||
            rawTab === "citations"
              ? rawTab
              : undefined;
          const lookupQuery =
            typeof call.arguments.query === "string" &&
            call.arguments.query.trim()
              ? call.arguments.query.trim()
              : undefined;
          dispatchSkillRouteNavigate({
            skillId: "preview",
            subpageId: "lookup",
          });
          if (validTab || lookupQuery) {
            dispatchPaperLookupNavigate({
              tab: validTab ?? "web-lookup",
              query: lookupQuery,
              autoRun: Boolean(lookupQuery),
            });
          }
          currentOptions.onNavigate(
            "paper-lookup",
            undefined,
            undefined,
            conversation.projectID,
          );
          return "已向paper-lookup工作区（论文查阅）提交导航请求；加载结果以工作区实际状态为准。没有运行新的科学分析。";
        }
        const normalizedCall: ResearchToolCall = {
          ...call,
          arguments: {
            ...call.arguments,
            workspace:
              requestedWorkspace === "spectrum" &&
              call.arguments.namespace === "hplc"
                ? "hplc"
                : canonicalWorkspace(requestedWorkspace),
          },
        };
        const targetWorkspaceName = String(
          normalizedCall.arguments.workspace ?? "",
        );
        const needsProjectAssets = ![
          "library",
          "paper-lookup",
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
