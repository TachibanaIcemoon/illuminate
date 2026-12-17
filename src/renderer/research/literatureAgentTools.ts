import type { IlluminateAPI, ResearchPaperSearchResult } from "../../shared/ipc";
import type {
  LiteratureAPI,
  LiteratureCitationLookupRequest,
  LiteratureDownloadEnqueueRequest,
  LiteratureDownloadRequestItem,
  LiteratureSearchMode,
  LiteratureSearchRequest,
  LiteratureSnippetRequest,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import { waitForOperation } from "../ai/operation";
import { knownKeys } from "../ai/toolContracts";
import type { WorkspaceID } from "../components/libraryState";
import type { WorkspaceProject } from "../projects/types";
import { argumentString, boundedJSON } from "./context";
import type { ResearchAgentMode, ResearchToolCall } from "./types";

export const LITERATURE_AGENT_TOOL_NAMES = [
  "paper_search_query",
  "paper_verify_doi",
  "paper_search_snippets",
  "paper_journal_metrics",
  "paper_citations",
  "paper_download",
  "paper_open_in_preview",
] as const;

export type LiteratureAgentToolName =
  (typeof LITERATURE_AGENT_TOOL_NAMES)[number];

export function isLiteratureAgentToolName(
  tool: string,
): tool is LiteratureAgentToolName {
  return (LITERATURE_AGENT_TOOL_NAMES as readonly string[]).includes(tool);
}

export const LITERATURE_AGENT_TOOL_DEFINITIONS: Readonly<
  Record<LiteratureAgentToolName, string>
> = {
  paper_search_query:
    '{"query":"检索词","mode":"keyword|natural|title|author|doi|cnki","sources":["可选数据源"],"year":"可选年份范围如2021-2026","author":"可选作者","journal":"可选期刊","maxResults":10,"sortBy":"relevance|date|citations","verifyDois":true} 调用 PaperSearch 多源学术检索引擎查询真实文献并自动核验 DOI，返回真实记录（recordId、doi、标题、作者、期刊、年份、摘要、被引数、下载与验证状态）。严禁编造文献或 DOI。',
  paper_verify_doi:
    '{"dois":["10.1021/..."]} 调用 PaperSearch 批量核验一个或多个 DOI 是否真实存在，返回已验证的文献元数据及未找到/核验失败清单。',
  paper_search_snippets:
    '{"query":"正文检索关键词","limit":10,"year":"可选年份","venue":"可选期刊","authors":"可选作者","minCitationCount":0,"paperIds":["可选PaperID"]} 在真实学术论文正文（Full Text）与摘要中检索匹配段落片段，标注 body/abstract/title 来源。',
  paper_journal_metrics:
    '{"journals":["Journal of the American Chemical Society"],"dois":["可选DOI"]} 查询真实期刊影响因子（IF / 5年IF）、JCR 分区、中科院升级版/基础版分区、新锐分区与被引次数，附带数据来源与年份；未配置密钥或未收录时必须如实说明，严禁凭记忆猜测 IF 或分区。',
  paper_citations:
    '{"doi":"目标文献DOI","paperId":"可选PaperID","arxivId":"可选arXivID","relation":"both|citations|references"} 查询目标文献的真实参考文献（References）与施引文献（Citations）列表。',
  paper_download:
    '{"items":[{"recordId":"可选文献recordId","doi":"可选DOI","paperId":"可选PaperID","title":"可选标题"}],"includeSupplements":true,"discoverOpenAccessSupplements":true,"useEntitledAccess":false,"folderName":"可选文件夹名"} 在工作区内修改模式下将合法授权文献全文 PDF 与补充材料（SI）加入 PaperSearch 下载队列。',
  paper_open_in_preview:
    '{"recordId":"文献recordId","target":"main|supplement","supplementId":"可选SI附件id","folderId":"可选Preview文件夹id"} 将已下载或已关联本地 PDF 的 Literature 文献（主文或 SI 补充材料）导入并在相邻的 Preview 阅读器工作区打开。',
};

export interface LiteratureAgentToolContext {
  projectID: string;
  mode: ResearchAgentMode;
  api?: Partial<IlluminateAPI> & { literature?: LiteratureAPI };
  literature?: LiteratureAPI;
  citations?: ResearchPaperSearchResult[];
  getCurrentProjects?: () => readonly WorkspaceProject[];
  onNavigate?: (
    workspace: WorkspaceID,
    id?: string,
    namespace?: string,
    projectID?: string,
  ) => void;
  signal: AbortSignal;
}

const VALID_SEARCH_MODES: readonly LiteratureSearchMode[] = [
  "keyword",
  "natural",
  "title",
  "author",
  "doi",
  "cnki",
];

function resolveLiteratureBridge(
  context: LiteratureAgentToolContext,
): LiteratureAPI {
  const candidate =
    context.literature ??
    (context.api as { literature?: LiteratureAPI } | undefined)?.literature ??
    (typeof window !== "undefined"
      ? (
          window as unknown as {
            illuminate?: { literature?: LiteratureAPI };
          }
        ).illuminate?.literature
      : undefined);
  if (!candidate) {
    throw new Error(
      "当前环境未启用 Literature / PaperSearch 桌面接口（请在 Windows 桌面版中使用，并可在 Literature → Literature Settings 检查运行环境）。",
    );
  }
  return candidate;
}

function parseStringList(value: unknown, maxItems = 30, itemMaxLen = 300): string[] {
  if (value === undefined || value === null) return [];
  const rawItems: unknown[] = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,;\n]+/)
      : [];
  const cleaned: string[] = [];
  for (const item of rawItems) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > itemMaxLen) {
      throw new Error(`列表项长度超过上限（${itemMaxLen} 字符）。`);
    }
    if (!cleaned.includes(trimmed)) {
      cleaned.push(trimmed);
    }
    if (cleaned.length >= maxItems) break;
  }
  return cleaned;
}

function appendVerifiedCitations(
  target: ResearchPaperSearchResult[] | undefined,
  records: readonly Pick<
    UnifiedLiteratureRecord,
    "id" | "doi" | "paperId" | "title" | "abstract" | "year" | "url"
  >[],
): void {
  if (!target) return;
  for (const record of records) {
    if (!record.title?.trim()) continue;
    const url =
      record.url ||
      (record.doi ? `https://doi.org/${encodeURIComponent(record.doi).replace(/%2F/gi, "/")}` : undefined);
    const key = record.doi || record.paperId || url || record.title;
    const exists = target.some(
      (prior) => (prior.paperId ?? prior.url ?? prior.title) === key,
    );
    if (!exists) {
      target.push({
        title: record.title,
        abstract: record.abstract || undefined,
        year: record.year,
        url,
        paperId: record.doi || record.paperId || record.id,
      });
    }
  }
}

function summarizeRecord(record: UnifiedLiteratureRecord) {
  return {
    recordId: record.id,
    doi: record.doi || null,
    doiVerified: Boolean(record.verified?.doiVerified),
    verifiedSources: record.verified?.verifiedSources ?? [],
    doubtful: Boolean(record.verified?.doubtful),
    pmid: record.pmid ?? null,
    arxivId: record.arxivId ?? null,
    paperId: record.paperId ?? null,
    title: record.title,
    authors: record.authors?.slice(0, 12) ?? [],
    journal: record.journal || null,
    year: record.year ?? null,
    citationCount: record.citationCount ?? null,
    sources: record.sources,
    url: record.url ?? (record.doi ? `https://doi.org/${record.doi}` : null),
    abstract: record.abstract ? record.abstract.slice(0, 1_200) : "",
    downloadStatus: record.downloadStatus,
    hasLocalPdf: Boolean(record.pdfPath),
    previewPaperId: record.previewPaperId ?? null,
    supplementsCount: record.supplements?.length ?? 0,
    metrics: record.metrics ?? null,
  };
}

export async function executeLiteratureAgentTool(
  call: ResearchToolCall,
  context: LiteratureAgentToolContext,
): Promise<string> {
  const { signal } = context;
  signal.throwIfAborted();
  const literature = resolveLiteratureBridge(context);

  if (call.tool === "paper_search_query") {
    knownKeys(call.arguments, [
      "query",
      "mode",
      "sources",
      "platform",
      "year",
      "author",
      "journal",
      "maxResults",
      "sortBy",
      "sortOrder",
      "verifyDois",
      "cnkiType",
      "cnkiDegree",
      "yearFrom",
      "yearTo",
    ]);
    const query = argumentString(call, "query", 500);
    const rawMode =
      call.arguments.mode === undefined
        ? undefined
        : argumentString(call, "mode", 32);
    if (
      rawMode !== undefined &&
      !(VALID_SEARCH_MODES as readonly string[]).includes(rawMode)
    ) {
      throw new Error(
        `不支持的文献检索模式：${rawMode}（可选 keyword、natural、title、author、doi、cnki）。`,
      );
    }
    const sources = parseStringList(call.arguments.sources, 25, 64);
    const maxResultsRaw = call.arguments.maxResults;
    const maxResults =
      typeof maxResultsRaw === "number" && Number.isFinite(maxResultsRaw)
        ? Math.min(50, Math.max(1, Math.round(maxResultsRaw)))
        : undefined;
    const sortBy =
      call.arguments.sortBy === undefined
        ? undefined
        : argumentString(call, "sortBy", 24);
    if (
      sortBy !== undefined &&
      !["relevance", "date", "citations"].includes(sortBy)
    ) {
      throw new Error("sortBy 须为 relevance、date 或 citations。");
    }
    const sortOrder =
      call.arguments.sortOrder === undefined
        ? undefined
        : argumentString(call, "sortOrder", 12);
    if (sortOrder !== undefined && !["asc", "desc"].includes(sortOrder)) {
      throw new Error("sortOrder 须为 asc 或 desc。");
    }

    const request: LiteratureSearchRequest = {
      query,
      ...(rawMode ? { mode: rawMode as LiteratureSearchMode } : {}),
      ...(sources.length ? { sources } : {}),
      ...(call.arguments.platform !== undefined
        ? { platform: argumentString(call, "platform", 64) }
        : {}),
      ...(call.arguments.year !== undefined
        ? { year: String(call.arguments.year).trim().slice(0, 32) }
        : {}),
      ...(call.arguments.author !== undefined
        ? { author: argumentString(call, "author", 160) }
        : {}),
      ...(call.arguments.journal !== undefined
        ? { journal: argumentString(call, "journal", 200) }
        : {}),
      ...(maxResults !== undefined ? { maxResults } : {}),
      ...(sortBy
        ? { sortBy: sortBy as "relevance" | "date" | "citations" }
        : {}),
      ...(sortOrder ? { sortOrder: sortOrder as "asc" | "desc" } : {}),
      verifyDois:
        typeof call.arguments.verifyDois === "boolean"
          ? call.arguments.verifyDois
          : true,
      ...(typeof call.arguments.yearFrom === "number" &&
      Number.isFinite(call.arguments.yearFrom)
        ? { yearFrom: Math.round(call.arguments.yearFrom) }
        : {}),
      ...(typeof call.arguments.yearTo === "number" &&
      Number.isFinite(call.arguments.yearTo)
        ? { yearTo: Math.round(call.arguments.yearTo) }
        : {}),
    };

    const response = await waitForOperation(literature.search(request), signal);
    appendVerifiedCitations(context.citations, response.records);

    return boundedJSON({
      query: response.query,
      effectiveQuery: response.effectiveQuery,
      mode: response.mode,
      sourcesUsed: response.sourcesUsed,
      sourceCounts: response.sourceCounts,
      failedSources: response.failedSources,
      warnings: response.warnings,
      rawTotal: response.rawTotal,
      deduplicatedTotal: response.deduplicatedTotal,
      searchedAt: response.searchedAt,
      records: response.records.map(summarizeRecord),
      strictRule:
        response.records.length > 0
          ? "仅可引用以上真实检索回执中的文献标题、作者、年份、期刊与已核验 DOI；摘要不可冒充全文结论。"
          : "PaperSearch 未检索到匹配文献，请调整检索词或数据源，严禁编造任何论文标题或 DOI。",
    });
  }

  if (call.tool === "paper_verify_doi") {
    knownKeys(call.arguments, ["dois", "doi"]);
    const dois = [
      ...parseStringList(call.arguments.dois, 30, 256),
      ...parseStringList(call.arguments.doi, 30, 256),
    ];
    const uniqueDois = [...new Set(dois)];
    if (!uniqueDois.length) {
      throw new Error("请通过 dois 提供至少一个待核验的 DOI。");
    }
    const response = await waitForOperation(
      literature.verifyDois(uniqueDois),
      signal,
    );
    appendVerifiedCitations(context.citations, response.found);

    return boundedJSON({
      requested: response.requested,
      verifiedCount: response.found.length,
      found: response.found.map(summarizeRecord),
      notFound: response.notFound,
      lookupFailed: response.lookupFailed,
      verifiedAt: response.verifiedAt,
      strictRule:
        "notFound 或 lookupFailed 中的 DOI 未通过权威数据库核验，严禁将其作为已证实文献引用。",
    });
  }

  if (call.tool === "paper_search_snippets") {
    knownKeys(call.arguments, [
      "query",
      "limit",
      "year",
      "venue",
      "authors",
      "minCitationCount",
      "paperIds",
      "fieldsOfStudy",
    ]);
    const query = argumentString(call, "query", 500);
    const limit =
      typeof call.arguments.limit === "number" &&
      Number.isFinite(call.arguments.limit)
        ? Math.min(30, Math.max(1, Math.round(call.arguments.limit)))
        : undefined;
    const minCitationCount =
      typeof call.arguments.minCitationCount === "number" &&
      Number.isFinite(call.arguments.minCitationCount)
        ? Math.max(0, Math.round(call.arguments.minCitationCount))
        : undefined;
    const paperIds = parseStringList(call.arguments.paperIds, 25, 160);
    const fieldsOfStudy = parseStringList(call.arguments.fieldsOfStudy, 15, 80);

    const request: LiteratureSnippetRequest = {
      query,
      ...(limit !== undefined ? { limit } : {}),
      ...(call.arguments.year !== undefined
        ? { year: String(call.arguments.year).trim().slice(0, 32) }
        : {}),
      ...(call.arguments.venue !== undefined
        ? { venue: argumentString(call, "venue", 200) }
        : {}),
      ...(call.arguments.authors !== undefined
        ? { authors: argumentString(call, "authors", 200) }
        : {}),
      ...(minCitationCount !== undefined ? { minCitationCount } : {}),
      ...(paperIds.length ? { paperIds } : {}),
      ...(fieldsOfStudy.length ? { fieldsOfStudy } : {}),
    };

    const response = await waitForOperation(
      literature.snippets(request),
      signal,
    );
    if (context.citations) {
      for (const item of response.items) {
        const doi = item.paper.doi;
        const url =
          item.paper.url ?? (doi ? `https://doi.org/${doi}` : undefined);
        const key = doi ?? item.paper.paperId ?? url ?? item.paper.title;
        if (
          item.paper.title &&
          !context.citations.some(
            (prior) => (prior.paperId ?? prior.url ?? prior.title) === key,
          )
        ) {
          context.citations.push({
            title: item.paper.title,
            year: item.paper.year,
            url,
            paperId: doi ?? item.paper.paperId,
          });
        }
      }
    }

    return boundedJSON({
      ...response,
      strictRule:
        "严格区分 contentKind（body 为正文片段，abstract 为摘要片段，title 为标题匹配）；不得超出返回的真实片段原文扩写未证实的实验数值。",
    });
  }

  if (call.tool === "paper_journal_metrics") {
    knownKeys(call.arguments, ["journals", "journal", "dois", "includeRaw"]);
    const journals = [
      ...parseStringList(call.arguments.journals, 25, 240),
      ...parseStringList(call.arguments.journal, 25, 240),
    ];
    const uniqueJournals = [...new Set(journals)];
    if (!uniqueJournals.length) {
      throw new Error("请通过 journals 提供至少一个待查询的期刊名称。");
    }
    const dois = parseStringList(call.arguments.dois, 25, 256);
    const response = await waitForOperation(
      literature.metrics({
        journals: uniqueJournals,
        ...(dois.length ? { dois } : {}),
        ...(typeof call.arguments.includeRaw === "boolean"
          ? { includeRaw: call.arguments.includeRaw }
          : {}),
      }),
      signal,
    );

    return boundedJSON({
      ...response,
      strictRule:
        "仅可报告 rows 中 status==='found' 的真实影响因子与分区并注明 dataSource 与 dataYearNote；若 configured===false 或未收录，必须如实说明未配置 EASYSCHOLAR_KEY 或未查得数据，严禁凭记忆编造影响因子或中科院/JCR 分区。",
    });
  }

  if (call.tool === "paper_citations") {
    knownKeys(call.arguments, ["doi", "paperId", "arxivId", "relation"]);
    const doi =
      call.arguments.doi !== undefined
        ? argumentString(call, "doi", 256)
        : undefined;
    const paperId =
      call.arguments.paperId !== undefined
        ? argumentString(call, "paperId", 200)
        : undefined;
    const arxivId =
      call.arguments.arxivId !== undefined
        ? argumentString(call, "arxivId", 120)
        : undefined;
    if (!doi && !paperId && !arxivId) {
      throw new Error("请提供 doi、paperId 或 arxivId 之一以查询引文关系。");
    }
    const rawRelation =
      call.arguments.relation !== undefined
        ? argumentString(call, "relation", 24)
        : "both";
    if (!["citations", "references", "both"].includes(rawRelation)) {
      throw new Error("relation 须为 citations、references 或 both。");
    }

    const request: LiteratureCitationLookupRequest = {
      ...(doi ? { doi } : {}),
      ...(paperId ? { paperId } : {}),
      ...(arxivId ? { arxivId } : {}),
      relation: rawRelation as "citations" | "references" | "both",
    };
    const response = await waitForOperation(
      literature.citations(request),
      signal,
    );

    return boundedJSON({
      ...response,
      strictRule:
        "所有参考文献与施引文献关系均以以上真实数据源（Crossref / OpenAlex / Semantic Scholar）回执为准，严禁捏造未返回的引用边。",
    });
  }

  if (call.tool === "paper_download") {
    knownKeys(call.arguments, [
      "items",
      "recordId",
      "doi",
      "paperId",
      "title",
      "includeSupplements",
      "discoverOpenAccessSupplements",
      "useEntitledAccess",
      "useSciHub",
      "school",
      "savePath",
      "folderName",
    ]);
    if (context.mode !== "workspace") {
      throw new Error("下载文献全文与补充材料需要「工作区内修改」模式。");
    }

    const items: LiteratureDownloadRequestItem[] = [];
    if (Array.isArray(call.arguments.items)) {
      for (const raw of call.arguments.items.slice(0, 30)) {
        if (!raw || typeof raw !== "object") continue;
        const entry = raw as Record<string, unknown>;
        const item: LiteratureDownloadRequestItem = {
          ...(typeof entry.recordId === "string" && entry.recordId.trim()
            ? { recordId: entry.recordId.trim() }
            : {}),
          ...(typeof entry.doi === "string" && entry.doi.trim()
            ? { doi: entry.doi.trim() }
            : {}),
          ...(typeof entry.paperId === "string" && entry.paperId.trim()
            ? { paperId: entry.paperId.trim() }
            : {}),
          ...(typeof entry.cnkiId === "string" && entry.cnkiId.trim()
            ? { cnkiId: entry.cnkiId.trim() }
            : {}),
          ...(typeof entry.source === "string" && entry.source.trim()
            ? { source: entry.source.trim() }
            : {}),
          ...(typeof entry.title === "string" && entry.title.trim()
            ? { title: entry.title.trim() }
            : {}),
          ...(typeof entry.journal === "string" && entry.journal.trim()
            ? { journal: entry.journal.trim() }
            : {}),
          ...(typeof entry.year === "number" && Number.isFinite(entry.year)
            ? { year: Math.round(entry.year) }
            : {}),
        };
        if (item.recordId || item.doi || item.paperId || item.cnkiId) {
          items.push(item);
        }
      }
    } else if (
      call.arguments.recordId !== undefined ||
      call.arguments.doi !== undefined ||
      call.arguments.paperId !== undefined
    ) {
      items.push({
        ...(call.arguments.recordId !== undefined
          ? { recordId: argumentString(call, "recordId", 200) }
          : {}),
        ...(call.arguments.doi !== undefined
          ? { doi: argumentString(call, "doi", 256) }
          : {}),
        ...(call.arguments.paperId !== undefined
          ? { paperId: argumentString(call, "paperId", 200) }
          : {}),
        ...(call.arguments.title !== undefined
          ? { title: argumentString(call, "title", 300) }
          : {}),
      });
    }

    if (!items.length) {
      throw new Error(
        "请提供至少一个待下载文献项（包含 recordId、doi 或 paperId）。",
      );
    }

    const school=call.arguments.useEntitledAccess!==false && literature.campusStatus
      ? await waitForOperation(literature.campusStatus(),signal):undefined;
    signal.throwIfAborted();
    const request: LiteratureDownloadEnqueueRequest = {
      projectID: context.projectID,
      projectName: context.getCurrentProjects?.().find(project=>project.id===context.projectID)?.name,
      previewFolderID:context.getCurrentProjects?.().find(project=>project.id===context.projectID)?.paperFolderIDs?.[0],
      autoImportToPreview:true,
      items,
      includeSupplements:
        typeof call.arguments.includeSupplements === "boolean"
          ? call.arguments.includeSupplements
          : true,
      discoverOpenAccessSupplements:
        typeof call.arguments.discoverOpenAccessSupplements === "boolean"
          ? call.arguments.discoverOpenAccessSupplements
          : true,
      ...(school?.account?.enabled ? {useEntitledAccess:true,useCampus:true} :
        typeof call.arguments.useEntitledAccess === "boolean"
        ? { useEntitledAccess: call.arguments.useEntitledAccess }
        : {}),
      useSciHub:false,
      ...(call.arguments.school !== undefined
        ? { school: argumentString(call, "school", 160) }
        : {}),
    };

    const tasks = await waitForOperation(
      literature.enqueueDownload(request),
      signal,
    );
    return boundedJSON({
      enqueuedCount: tasks.length,
      tasks: tasks.map((task) => ({
        taskId: task.taskId,
        recordId: task.recordId,
        doi: task.doi,
        title: task.title,
        status: task.status,
        stageLabel: task.stageLabel,
        pdfPath: task.pdfPath ?? null,
        supplementsCount: task.supplements?.length ?? 0,
        failureClass: task.failureClass ?? null,
        error: task.error ?? null,
      })),
      message: `已提交 ${tasks.length} 项文献下载任务，可在 Literature → Downloads 查看实时进度或一键 Open in Preview。`,
    });
  }

  if (call.tool === "paper_open_in_preview") {
    knownKeys(call.arguments, [
      "recordId",
      "target",
      "supplementId",
      "folderId",
    ]);
    const recordId = argumentString(call, "recordId", 200);
    const target =
      call.arguments.target !== undefined
        ? argumentString(call, "target", 24)
        : "main";
    if (target !== "main" && target !== "supplement") {
      throw new Error("target 参数须为 main 或 supplement。");
    }
    const supplementId =
      call.arguments.supplementId !== undefined
        ? argumentString(call, "supplementId", 200)
        : undefined;
    const folderId =
      call.arguments.folderId !== undefined
        ? argumentString(call, "folderId", 200)
        : undefined;

    const result = await waitForOperation(
      literature.openInPreview({
        recordId,
        target,
        ...(supplementId ? { supplementId } : {}),
        ...(folderId ? { folderId } : {}),
      }),
      signal,
    );
    signal.throwIfAborted();

    if (
      context.getCurrentProjects &&
      !context
        .getCurrentProjects()
        .some((item) => item.id === context.projectID && !item.archivedAt)
    ) {
      throw new Error("绑定项目已归档或不可用，未跳转至 Preview。");
    }

    context.onNavigate?.(
      "library",
      result.paperId,
      undefined,
      context.projectID,
    );

    return boundedJSON({
      paperId: result.paperId,
      recordId: result.record.id,
      title: result.record.title,
      doi: result.record.doi || null,
      alreadyInPreview: result.alreadyInPreview,
      importedSupplementPaperIds: result.importedSupplementPaperIds,
      message: `已在 Preview 阅读器中打开文献「${result.record.title}」（paperId=${result.paperId}）。`,
    });
  }

  throw new Error(`未知的 Literature 工具：${call.tool}`);
}
