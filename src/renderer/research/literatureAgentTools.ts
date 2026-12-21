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
  "paper_citations",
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
    '{"query":"检索词","maxResults":12,"year":"2021-2026","sortBy":"relevance|date|citations"} 联网检索。按用户明确指定的篇数设置 maxResults，未指定时默认 12。只引用回执中的文献，点击标题从原站自行下载。',
  paper_verify_doi:
    '{"dois":["10.1021/..."]} 调用 批量核验一个或多个 DOI 是否真实存在，返回已验证的文献元数据及未找到/核验失败清单。',
  paper_search_snippets:
    '{"query":"正文检索关键词","limit":12} 在公开的网页和 PDF 中查找原文。区分网页片段、PDF 页码和只有摘要的记录。',
  paper_citations:
    '{"doi":"目标文献DOI","paperId":"可选PaperID","arxivId":"可选arXivID","relation":"both|citations|references"} 查询目标文献的真实参考文献（References）与施引文献（Citations）列表。',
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
      "当前环境未启用桌面文献服务。",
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
  async function cancellable<T>(work:(id:string)=>Promise<T>){
    const id=crypto.randomUUID();
    const cancel=()=>void literature.cancelSearch?.(id).catch(()=>undefined);
    signal.addEventListener("abort",cancel,{once:true});
    try{return await waitForOperation(work(id),signal);}
    finally{signal.removeEventListener("abort",cancel);}
  }

  if (call.tool === "paper_search_query") {
    knownKeys(call.arguments, [
      "query",
      "mode",
      "year",
      "author",
      "journal",
      "maxResults",
      "sortBy",
      "sortOrder",
      "verifyDois",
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
        `不支持的文献检索模式：${rawMode}（可选 keyword、natural、title、author、doi）。`,
      );
    }
    const maxResultsRaw = call.arguments.maxResults;
    const maxResults =
      typeof maxResultsRaw === "number" && Number.isFinite(maxResultsRaw)
        ? maxResultsRaw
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
      ...(typeof call.arguments.yearFrom === "number" &&
      Number.isFinite(call.arguments.yearFrom)
        ? { yearFrom: Math.round(call.arguments.yearFrom) }
        : {}),
      ...(typeof call.arguments.yearTo === "number" &&
      Number.isFinite(call.arguments.yearTo)
        ? { yearTo: Math.round(call.arguments.yearTo) }
        : {}),
    };

    const response=await cancellable(id=>literature.search({...request,requestId:id,readOnly:context.mode!=="workspace"}));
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
          : "未检索到匹配文献，请调整检索词或数据源，严禁编造任何论文标题或 DOI。",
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
        ? call.arguments.limit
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

    const response=await cancellable(id=>literature.snippets({...request,requestId:id}));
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
