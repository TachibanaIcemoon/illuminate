import type { IlluminateAPI, ResearchPaperSearchResult } from "../../shared/ipc";
import { parseRawBibliographyInput } from "../../shared/literature/citationFormatter";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
  type PublicBibliographyCandidate,
  type PublicBibliographyVerifyItemResult,
  type PublicBibliographyVerifyRequest,
  type PublicBibliographyVerifyResponse,
  type PublicLookupPaperItem,
  type PublicPaperLookupRequest,
  type PublicPaperLookupResponse,
} from "../../shared/literature/publicLookupTypes";
import type {
  LiteratureAPI,
  LiteratureCitationLookupRequest,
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
  "public_paper_lookup",
  "verify_bibliography_citations",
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
  public_paper_lookup:
    '{"query":"学术检索问题或关键词","queries":["可选扩展英文检索词"],"maxResults":12,"yearFrom":2020,"yearTo":2026,"openAccessOnly":false} 并发检索七大免密钥公开学术源（OpenAlex、Crossref、Europe PMC 全文 XML、PubMed、arXiv、Semantic Scholar、DBLP），返回跨源去重题录、开放获取（OA）通道、撤稿/勘误预警与各源追踪明细。仅可引用回执中的真实文献，严禁编造。',
  verify_bibliography_citations:
    '{"rawText":"待核验参考文献文本或 .bib/.ris","entries":["可选单条引文或 DOI 列表"]} 交叉比对 Crossref、OpenAlex 与 PubMed 批量核验参考文献列表或 DOI 真伪，识别幻觉编造引文、元数据错配及撤稿/勘误预警。',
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

const VALID_PUBLIC_SOURCE_IDS = new Set<string>(
  PUBLIC_ACADEMIC_SOURCES.map((source) => source.id),
);

interface VerifiableCitationLike {
  id: string;
  doi?: string;
  paperId?: string;
  openAlexId?: string;
  pmid?: string;
  arxivId?: string;
  title: string;
  abstract?: string;
  year?: number;
  url?: string;
  openAccessPdfUrl?: string;
  isRetracted?: boolean;
}

function appendVerifiedCitations(
  target: ResearchPaperSearchResult[] | undefined,
  records: readonly VerifiableCitationLike[],
): void {
  if (!target) return;
  for (const record of records) {
    if (!record.title?.trim() || record.isRetracted) continue;
    const url =
      record.url ||
      record.openAccessPdfUrl ||
      (record.doi
        ? `https://doi.org/${encodeURIComponent(record.doi).replace(/%2F/gi, "/")}`
        : undefined);
    const paperId =
      record.doi ||
      record.paperId ||
      record.openAlexId ||
      record.pmid ||
      record.arxivId ||
      record.id;
    const key = paperId || url || record.title;
    const exists = target.some(
      (prior) => (prior.paperId ?? prior.url ?? prior.title) === key,
    );
    if (!exists) {
      target.push({
        title: record.title,
        abstract: record.abstract || undefined,
        year: record.year,
        url,
        paperId,
      });
    }
  }
}

function summarizePublicLookupItem(item: PublicLookupPaperItem) {
  return {
    id: item.id,
    title: item.title,
    authors: item.authors?.slice(0, 12) ?? [],
    year: item.year ?? null,
    journal: item.journal ?? null,
    doi: item.doi ?? null,
    pmid: item.pmid ?? null,
    pmcid: item.pmcid ?? null,
    arxivId: item.arxivId ?? null,
    openAlexId: item.openAlexId ?? null,
    citationCount: item.citationCount ?? null,
    isOpenAccess: Boolean(item.isOpenAccess),
    accessTier:
      item.accessTier ??
      (item.localPreviewPaperId || item.localPdfPath
        ? "local_ready"
        : item.openAccessPdfUrl
          ? "oa_direct_pdf"
          : item.isOpenAccess
            ? "oa_landing_or_xml"
            : "subscription_restricted"),
    oaChannelLabel:
      item.oaChannelLabel ??
      (item.openAccessPdfUrl
        ? "Open Access PDF"
        : item.isOpenAccess
          ? "Open Access"
          : null),
    openAccessPdfUrl: item.openAccessPdfUrl ?? null,
    url: item.url ?? (item.doi ? `https://doi.org/${item.doi}` : null),
    isPreprint: Boolean(item.isPreprint),
    isRetracted: Boolean(item.isRetracted),
    editorialAlerts: item.editorialAlerts ?? [],
    venueMetrics: item.venueMetrics ?? null,
    matchedSources: item.matchedSources ?? [],
    sourceContributions: item.sourceContributions ?? null,
    relevanceScore: item.relevanceScore ?? null,
    abstract: item.abstract ? item.abstract.slice(0, 1_200) : "",
    fullTextSnippets: (item.fullTextSnippets ?? []).slice(0, 4).map((snip) => ({
      section: snip.section,
      source: snip.source,
      text: snip.text.slice(0, 600),
    })),
    localPreviewPaperId: item.localPreviewPaperId ?? null,
    hasLocalPdf: Boolean(item.localPdfPath),
  };
}

function unifiedRecordToPublicItem(
  record: UnifiedLiteratureRecord,
): PublicLookupPaperItem {
  const matchedSources = (record.sources ?? []).filter((src): src is PublicAcademicSourceID =>
    VALID_PUBLIC_SOURCE_IDS.has(src),
  );
  const openAccessPdfUrl = record.pdfUrl || undefined;
  const isOpenAccess = Boolean(openAccessPdfUrl || record.pmcid || record.arxivId);
  return {
    id: record.doi ? `doi:${record.doi.toLowerCase()}` : record.id,
    title: record.title,
    authors: record.authors ?? [],
    ...(record.year !== undefined ? { year: record.year } : {}),
    ...(record.journal ? { journal: record.journal } : {}),
    ...(record.doi ? { doi: record.doi } : {}),
    ...(record.pmid ? { pmid: record.pmid } : {}),
    ...(record.pmcid ? { pmcid: record.pmcid } : {}),
    ...(record.arxivId ? { arxivId: record.arxivId } : {}),
    ...(record.url ? { url: record.url } : {}),
    ...(openAccessPdfUrl ? { openAccessPdfUrl } : {}),
    isOpenAccess,
    accessTier: record.pdfPath
      ? "local_ready"
      : openAccessPdfUrl
        ? "oa_direct_pdf"
        : isOpenAccess
          ? "oa_landing_or_xml"
          : "subscription_restricted",
    ...(record.citationCount !== undefined
      ? { citationCount: record.citationCount }
      : {}),
    ...(record.abstract ? { abstract: record.abstract } : {}),
    ...(record.isPreprint !== undefined ? { isPreprint: record.isPreprint } : {}),
    fullTextSnippets: [],
    matchedSources: matchedSources.length ? matchedSources : ["crossref"],
    matchedQueries: [],
    relevanceScore: 80,
    ...(record.previewPaperId
      ? { localPreviewPaperId: record.previewPaperId }
      : {}),
    ...(record.pdfPath ? { localPdfPath: record.pdfPath } : {}),
  };
}

const BARE_DOI_LINE_RE =
  /^(?:(?:\[\d+\]|\d+[.)]\s+)\s*)?(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)[.,;)\]>]*$/i;

function parseTextBlockToCandidates(block: string): PublicBibliographyCandidate[] {
  const trimmed = block.trim();
  if (!trimmed) return [];
  if (/@[a-zA-Z]+\s*\{/.test(trimmed) || /^TY\s+-\s+/m.test(trimmed)) {
    return parseRawBibliographyInput(trimmed);
  }
  const results: PublicBibliographyCandidate[] = [];
  for (const rawLine of trimmed.split(/\n+/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const bareMatch = BARE_DOI_LINE_RE.exec(line);
    if (bareMatch?.[1]) {
      results.push({
        rawText: line,
        parsedDoi: bareMatch[1].replace(/[.,;)\]>]+$/g, ""),
      });
      continue;
    }
    const safeLine = /^10\.\d{4,9}\//.test(line) ? `doi:${line}` : line;
    const parsed = parseRawBibliographyInput(safeLine);
    if (parsed.length > 0) {
      results.push(
        ...parsed.map((item) => ({
          ...item,
          rawText: line,
        })),
      );
    } else {
      results.push({ rawText: line });
    }
  }
  return results;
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

  const publicBridge = literature as Partial<{
    publicLookup: (
      request: PublicPaperLookupRequest,
    ) => Promise<PublicPaperLookupResponse>;
    publicVerifyBibliography: (
      request: PublicBibliographyVerifyRequest,
    ) => Promise<PublicBibliographyVerifyResponse>;
  }>;

  if (call.tool === "public_paper_lookup") {
    knownKeys(call.arguments, [
      "query",
      "queries",
      "expandedQueries",
      "sources",
      "maxResults",
      "limit",
      "yearFrom",
      "yearTo",
      "openAccessOnly",
      "includeFullTextSnippets",
      "includeVenueMetrics",
    ]);
    const query = argumentString(call, "query", 500);
    const expandedQueries = [
      ...new Set([
        ...parseStringList(call.arguments.queries, 8, 300),
        ...parseStringList(call.arguments.expandedQueries, 8, 300),
      ]),
    ].filter((item) => item.toLowerCase() !== query.toLowerCase());

    const rawSources = parseStringList(call.arguments.sources, 7, 40);
    const sources: PublicAcademicSourceID[] = [];
    for (const src of rawSources) {
      const normalized = src.toLowerCase();
      if (!VALID_PUBLIC_SOURCE_IDS.has(normalized)) {
        throw new Error(
          `不支持的公开学术数据源：${src}（可选 ${[...VALID_PUBLIC_SOURCE_IDS].join("、")}）。`,
        );
      }
      sources.push(normalized as PublicAcademicSourceID);
    }

    const rawLimit = call.arguments.maxResults ?? call.arguments.limit;
    const limit =
      typeof rawLimit === "number" && Number.isFinite(rawLimit)
        ? Math.min(50, Math.max(1, Math.round(rawLimit)))
        : undefined;
    const yearFrom =
      typeof call.arguments.yearFrom === "number" &&
      Number.isFinite(call.arguments.yearFrom)
        ? Math.round(call.arguments.yearFrom)
        : undefined;
    const yearTo =
      typeof call.arguments.yearTo === "number" &&
      Number.isFinite(call.arguments.yearTo)
        ? Math.round(call.arguments.yearTo)
        : undefined;
    if (
      call.arguments.openAccessOnly !== undefined &&
      typeof call.arguments.openAccessOnly !== "boolean"
    ) {
      throw new Error("openAccessOnly 参数须为布尔值。");
    }
    const openAccessOnly =
      typeof call.arguments.openAccessOnly === "boolean"
        ? call.arguments.openAccessOnly
        : undefined;

    const lookupRequest: PublicPaperLookupRequest = {
      query,
      ...(expandedQueries.length ? { expandedQueries } : {}),
      ...(sources.length ? { sources } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(yearFrom !== undefined ? { yearFrom } : {}),
      ...(yearTo !== undefined ? { yearTo } : {}),
      ...(openAccessOnly !== undefined ? { openAccessOnly } : {}),
      ...(typeof call.arguments.includeFullTextSnippets === "boolean"
        ? { includeFullTextSnippets: call.arguments.includeFullTextSnippets }
        : {}),
      ...(typeof call.arguments.includeVenueMetrics === "boolean"
        ? { includeVenueMetrics: call.arguments.includeVenueMetrics }
        : {}),
    };

    let response: PublicPaperLookupResponse;
    if (typeof publicBridge.publicLookup === "function") {
      response = await cancellable(() =>
        publicBridge.publicLookup!(lookupRequest),
      );
    } else if (typeof literature.search === "function") {
      const fallback = await cancellable((id) =>
        literature.search({
          query,
          ...(limit !== undefined ? { maxResults: limit } : {}),
          ...(yearFrom !== undefined ? { yearFrom } : {}),
          ...(yearTo !== undefined ? { yearTo } : {}),
          requestId: id,
          readOnly: context.mode !== "workspace",
        }),
      );
      const mappedItems = (fallback.records ?? [])
        .map(unifiedRecordToPublicItem)
        .filter((item) => !openAccessOnly || item.isOpenAccess);
      const queriedSources = (fallback.sourcesUsed ?? []).filter(
        (src): src is PublicAcademicSourceID => VALID_PUBLIC_SOURCE_IDS.has(src),
      );
      response = {
        query: fallback.query ?? query,
        executedQueries: [query, ...expandedQueries],
        sourcesQueried: queriedSources.length ? queriedSources : ["crossref"],
        items: mappedItems,
        traces: (queriedSources.length ? queriedSources : (["crossref"] as PublicAcademicSourceID[])).map(
          (source) => ({
            source,
            query,
            status: "ok" as const,
            count: fallback.sourceCounts?.[source] ?? mappedItems.length,
            durationMs: 0,
          }),
        ),
        totalRawHits: fallback.rawTotal ?? mappedItems.length,
        deduplicatedCount: mappedItems.length,
        openAccessCount: mappedItems.filter((item) => item.isOpenAccess).length,
        retractedOrAlertCount: 0,
        durationMs: 0,
      };
    } else {
      throw new Error("当前环境未启用七源公开学术检索服务。");
    }

    const items = response.items ?? [];
    appendVerifiedCitations(context.citations, items);

    const editorialAlerts = items
      .filter(
        (item) =>
          item.isRetracted ||
          (item.editorialAlerts && item.editorialAlerts.length > 0),
      )
      .map((item) => ({
        id: item.id,
        title: item.title,
        doi: item.doi ?? null,
        isRetracted: Boolean(item.isRetracted),
        alerts: item.editorialAlerts ?? [],
      }));

    const oaChannels = items
      .filter((item) => item.isOpenAccess || item.openAccessPdfUrl || item.localPreviewPaperId)
      .map((item) => ({
        id: item.id,
        title: item.title,
        doi: item.doi ?? null,
        accessTier:
          item.accessTier ??
          (item.localPreviewPaperId
            ? "local_ready"
            : item.openAccessPdfUrl
              ? "oa_direct_pdf"
              : "oa_landing_or_xml"),
        oaChannelLabel: item.oaChannelLabel ?? "Open Access",
        openAccessPdfUrl: item.openAccessPdfUrl ?? null,
        localPreviewPaperId: item.localPreviewPaperId ?? null,
      }));

    return boundedJSON({
      query: response.query ?? query,
      executedQueries: response.executedQueries ?? [query, ...expandedQueries],
      sourcesQueried:
        response.sourcesQueried ??
        PUBLIC_ACADEMIC_SOURCES.map((source) => source.id),
      totalRawHits: response.totalRawHits ?? items.length,
      deduplicatedCount: response.deduplicatedCount ?? items.length,
      openAccessCount:
        response.openAccessCount ??
        items.filter((item) => item.isOpenAccess).length,
      retractedOrAlertCount:
        response.retractedOrAlertCount ?? editorialAlerts.length,
      durationMs: response.durationMs ?? 0,
      oaChannels,
      editorialAlerts,
      traces: response.traces ?? [],
      records: items.map(summarizePublicLookupItem),
      strictRule:
        items.length > 0
          ? "仅可引用以上七大公开学术源真实回执中的文献题录与已核验 DOI；已被标记为撤稿（isRetracted=true）的文献严禁作为有效科学证据引用，摘要与 XML 片段不得冒充整篇全文。"
          : "七大公开学术源均未检索到匹配文献，请调整中英文检索词或年份范围，严禁凭记忆编造任何论文标题或 DOI。",
    });
  }

  if (call.tool === "verify_bibliography_citations") {
    knownKeys(call.arguments, [
      "rawText",
      "rawInput",
      "entries",
      "dois",
      "candidates",
    ]);
    const rawTextArg = call.arguments.rawText ?? call.arguments.rawInput;
    if (
      rawTextArg !== undefined &&
      (typeof rawTextArg !== "string" || rawTextArg.length > 60_000)
    ) {
      throw new Error("rawText 参数须为不超过 60000 字符的文本。");
    }
    const rawText = typeof rawTextArg === "string" ? rawTextArg.trim() : "";

    const entryLines: string[] = [];
    if (Array.isArray(call.arguments.entries)) {
      for (const item of call.arguments.entries) {
        if (typeof item !== "string") continue;
        const trimmed = item.trim();
        if (!trimmed) continue;
        if (trimmed.length > 2_000) {
          throw new Error("entries 单条引文长度超过上限（2000 字符）。");
        }
        if (!entryLines.includes(trimmed)) entryLines.push(trimmed);
        if (entryLines.length >= 40) break;
      }
    } else if (typeof call.arguments.entries === "string") {
      for (const line of call.arguments.entries.split(/\n+/)) {
        const trimmed = line.trim();
        if (trimmed && !entryLines.includes(trimmed)) entryLines.push(trimmed);
        if (entryLines.length >= 40) break;
      }
    }
    for (const doiItem of parseStringList(call.arguments.dois, 40, 256)) {
      if (!entryLines.includes(doiItem) && entryLines.length < 40) {
        entryLines.push(doiItem);
      }
    }

    const explicitCandidates: PublicBibliographyCandidate[] = [];
    if (Array.isArray(call.arguments.candidates)) {
      for (const cand of call.arguments.candidates) {
        if (typeof cand === "string" && cand.trim()) {
          if (!entryLines.includes(cand.trim()) && entryLines.length < 40) {
            entryLines.push(cand.trim());
          }
        } else if (
          cand &&
          typeof cand === "object" &&
          typeof (cand as { rawText?: unknown }).rawText === "string"
        ) {
          const typed = cand as PublicBibliographyCandidate;
          if (typed.rawText.trim()) {
            explicitCandidates.push(typed);
          }
        }
        if (explicitCandidates.length >= 40) break;
      }
    }

    const combinedRawInput = [rawText, ...entryLines]
      .filter(Boolean)
      .join("\n")
      .trim();

    if (!combinedRawInput && explicitCandidates.length === 0) {
      throw new Error(
        "请通过 rawText 或 entries 提供待核验的参考文献文本、.bib/.ris 条目或 DOI 列表。",
      );
    }

    const parsedCandidates =
      explicitCandidates.length > 0
        ? explicitCandidates.slice(0, 40)
        : [
            ...(rawText ? parseTextBlockToCandidates(rawText) : []),
            ...entryLines.flatMap((entry) => parseTextBlockToCandidates(entry)),
          ].slice(0, 40);

    const verifyRequest: PublicBibliographyVerifyRequest = {
      ...(combinedRawInput ? { rawInput: combinedRawInput } : {}),
      ...(parsedCandidates.length > 0
        ? { candidates: parsedCandidates }
        : {}),
    };

    let response: PublicBibliographyVerifyResponse;
    if (typeof publicBridge.publicVerifyBibliography === "function") {
      response = await cancellable(() =>
        publicBridge.publicVerifyBibliography!(verifyRequest),
      );
    } else if (typeof literature.verifyDois === "function") {
      const candidates: PublicBibliographyCandidate[] =
        parsedCandidates.length > 0
          ? parsedCandidates.slice(0, 40)
          : entryLines.map((line): PublicBibliographyCandidate => ({ rawText: line }));
      const candidateDois = [
        ...new Set(
          candidates
            .map((cand) => cand.parsedDoi?.trim())
            .filter((doi): doi is string => Boolean(doi)),
        ),
      ];
      const doiResponse = candidateDois.length
        ? await waitForOperation(literature.verifyDois(candidateDois), signal)
        : {
            requested: [],
            found: [],
            notFound: [],
            lookupFailed: [],
            verifiedAt: new Date().toISOString(),
          };
      const foundByDoi = new Map(
        (doiResponse.found ?? [])
          .filter((rec) => Boolean(rec.doi))
          .map((rec) => [rec.doi.toLowerCase(), rec] as const),
      );

      const results: PublicBibliographyVerifyItemResult[] = candidates.map(
        (candidate, index) => {
          const matchedRecord = candidate.parsedDoi
            ? foundByDoi.get(candidate.parsedDoi.toLowerCase())
            : undefined;
          if (matchedRecord) {
            const matchedPaper = unifiedRecordToPublicItem(matchedRecord);
            return {
              index,
              candidate,
              verdict: "verified",
              verdictLabel: "已通过 DOI 权威数据库核验",
              issues: [],
              matchedPaper,
            };
          }
          return {
            index,
            candidate,
            verdict: "unverified_not_found",
            verdictLabel: "未在公开权威数据库检索到匹配记录（疑似幻觉或待人工复核）",
            issues: [
              candidate.parsedDoi
                ? `DOI (${candidate.parsedDoi}) 未在 Crossref / OpenAlex / PubMed 中找到注册记录。`
                : "未提供可验证的注册 DOI 或跨库匹配记录。",
            ],
          };
        },
      );

      const verifiedCount = results.filter(
        (item) => item.verdict === "verified",
      ).length;
      const notFoundCount = results.filter(
        (item) => item.verdict === "unverified_not_found",
      ).length;
      response = {
        totalCount: results.length,
        verifiedCount,
        mismatchCount: 0,
        notFoundCount,
        retractedCount: 0,
        openAccessCount: results.filter(
          (item) => item.matchedPaper?.isOpenAccess,
        ).length,
        results,
        durationMs: 0,
      };
    } else {
      throw new Error("当前环境未启用公开引文真伪与撤稿核验服务。");
    }

    const results = response.results ?? [];
    const verifiedMatchedPapers = results
      .filter(
        (item) =>
          item.verdict === "verified" &&
          item.matchedPaper &&
          !item.matchedPaper.isRetracted,
      )
      .map((item) => item.matchedPaper!);
    appendVerifiedCitations(context.citations, verifiedMatchedPapers);

    return boundedJSON({
      totalCount: response.totalCount ?? results.length,
      verifiedCount: response.verifiedCount ?? verifiedMatchedPapers.length,
      mismatchCount: response.mismatchCount ?? 0,
      notFoundCount: response.notFoundCount ?? 0,
      retractedCount: response.retractedCount ?? 0,
      openAccessCount: response.openAccessCount ?? 0,
      hallucinatedOrSuspectCount:
        (response.notFoundCount ?? 0) + (response.mismatchCount ?? 0),
      durationMs: response.durationMs ?? 0,
      results: results.map((item) => ({
        index: item.index,
        rawText: item.candidate.rawText,
        parsedDoi: item.candidate.parsedDoi ?? null,
        parsedTitle: item.candidate.parsedTitle ?? null,
        parsedYear: item.candidate.parsedYear ?? null,
        verdict: item.verdict,
        verdictLabel: item.verdictLabel,
        issues: item.issues,
        matchedPaper: item.matchedPaper
          ? summarizePublicLookupItem(item.matchedPaper)
          : null,
      })),
      strictRule:
        "verdict 为 unverified_not_found 或 metadata_mismatch 的条目疑似幻觉编造或张冠李戴引文，严禁在报告中作为真实文献引用；retracted_or_erratum 条目必须明确标注撤稿/勘误风险。",
    });
  }

  throw new Error(`未知的 Literature 工具：${call.tool}`);
}
