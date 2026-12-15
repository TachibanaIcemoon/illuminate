import {
  CITATION_NEIGHBOR_LIMIT, citationIdentifier, citationTitleKey, mergeCitationGraphs, mergeCitationPapers,
  type CitationEvidence, type CitationGraph, type CitationNeighborhood, type CitationPaper,
} from "../src/shared/citations.js";
import { createDesktopPublicFetch } from "./public-paper-lookup.js";

const defaultPublicFetch = createDesktopPublicFetch();

const semanticBase = "https://api.semanticscholar.org/graph/v1/paper";
const crossrefBase = "https://api.crossref.org/works";
const semanticFields = "title,year,venue,authors,url,externalIds,citationCount";
const crossrefFields = "DOI,title,issued,container-title,author,is-referenced-by-count";
const crossrefLimit = 100;
const byteLimit = 3 * 1024 * 1024;
type Identifier = NonNullable<ReturnType<typeof citationIdentifier>>;

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown, max = 400): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const yearOf = (value: unknown): number | undefined => {
  const year = typeof value === "string" && /^\d{4}$/.test(value) ? Number(value) : count(value);
  return year && year >= 1500 && year <= 2200 ? year : undefined;
};

function crossrefURL(doi: string): string {
  return crossrefBase + "/" + encodeURIComponent(doi);
}

function semanticURL(identifier: Identifier): string {
  const key = (identifier.kind === "s2" ? "" : identifier.kind.toUpperCase() + ":") +
    identifier.value.split("/").map(encodeURIComponent).join("/");
  return semanticBase + "/" + key;
}

function doiLink(value: string): string {
  return "https://doi.org/" + value.split("/").map(encodeURIComponent).join("/");
}

function semanticPaper(value: unknown): CitationPaper | undefined {
  const work = object(value);
  const external = object(work.externalIds);
  const title = text(work.title);
  const doi = citationIdentifier(text(external.DOI) ?? "");
  const arxiv = citationIdentifier(text(external.ArXiv) ?? "");
  const semanticID = citationIdentifier(text(work.paperId) ?? "");
  const identity = doi?.kind === "doi" ? doi : arxiv ?? doi ?? semanticID;
  if (!title || !identity) return;
  const id = identity.kind + ":" + identity.value;
  const names = array(work.authors).map((value) => text(object(value).name, 110)).filter((name): name is string => !!name);
  return {
    id, title, authors: names.slice(0, 24), year: yearOf(work.year), venue: text(work.venue, 150), citedBy: count(work.citationCount),
    doi: doi?.kind === "doi" ? doi.value : undefined,
    arxiv: arxiv?.value ?? (doi?.kind === "arxiv" ? doi.value : undefined),
    semanticID: semanticID?.value,
    url: identity.kind === "doi" ? doiLink(identity.value)
      : identity.kind === "arxiv" ? "https://arxiv.org/abs/" + identity.value
        : "https://www.semanticscholar.org/paper/" + identity.value,
  };
}

function crossrefPaper(value: unknown): CitationPaper | undefined {
  const work = object(value);
  const doi = citationIdentifier(text(work.DOI) ?? "");
  const title = text(array(work.title)[0]);
  if (!doi || !title || doi.kind === "s2") return;
  const authors = array(work.author).flatMap((entry) => {
    const author = object(entry);
    const name = [text(author.given, 60), text(author.family, 60)].filter(Boolean).join(" ") || text(author.name, 110);
    return name ? [name] : [];
  }).slice(0, 24);
  return {
    id: doi.kind + ":" + doi.value, title, authors,
    doi: doi.kind === "doi" ? doi.value : undefined,
    arxiv: doi.kind === "arxiv" ? doi.value : undefined,
    url: doi.kind === "doi" ? doiLink(doi.value) : "https://arxiv.org/abs/" + doi.value,
    year: yearOf(array(array(object(work.issued)["date-parts"])[0])[0]),
    venue: text(array(work["container-title"])[0], 150),
    citedBy: count(work["is-referenced-by-count"]),
  };
}

async function request(url: URL, fetchImpl: typeof fetch): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { accept: "application/json", "user-agent": "illuminate-citation-network (+https://github.com/TachibanaIcemoon/illuminate)" },
    });
    if (response.status === 404) return;
    if (response.status === 429) throw new Error("上游限流");
    if (!response.ok) throw new Error("HTTP " + response.status);
    if (Number(response.headers.get("content-length")) > byteLimit) throw new Error("响应过大");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("返回了空响应");
    const decoder = new TextDecoder();
    let decoded = "", bytes = 0;
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        bytes += part.value.byteLength;
        if (bytes > byteLimit) { await reader.cancel(); throw new Error("响应过大"); }
        decoded += decoder.decode(part.value, { stream: true });
      }
    } finally { reader.releaseLock(); }
    return object(JSON.parse(decoded + decoder.decode()));
  } catch (error) {
    if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) throw new Error("请求超时");
    if (error instanceof TypeError) throw new Error("无法连接服务");
    throw error;
  }
}

export async function searchCitationPapers(queryValue: unknown, fetchImpl: typeof fetch = defaultPublicFetch): Promise<CitationPaper[]> {
  if (typeof queryValue !== "string" || !queryValue.trim() || queryValue.length > 500) throw new Error("请输入不超过 500 字的论文标题、关键词、DOI 或 arXiv 编号。");
  const query = queryValue.trim();
  const identifier = citationIdentifier(query);
  const semantic = new URL(identifier ? semanticURL(identifier) : semanticBase + "/search");
  semantic.searchParams.set("fields", semanticFields);
  if (!identifier) {
    semantic.searchParams.set("query", query);
    semantic.searchParams.set("limit", "8");
  }
  const crossref = new URL(identifier?.kind === "doi" ? crossrefURL(identifier.value) : crossrefBase);
  if (!identifier) {
    crossref.searchParams.set("query.bibliographic", query);
    crossref.searchParams.set("select", crossrefFields);
    crossref.searchParams.set("rows", "8");
  }
  const [s2, cr] = await Promise.allSettled([
    request(semantic, fetchImpl),
    identifier && identifier.kind !== "doi" ? Promise.resolve(undefined) : request(crossref, fetchImpl),
  ]);
  const semanticPayload = s2.status === "fulfilled" ? s2.value : undefined;
  const crossrefPayload = cr.status === "fulfilled" ? cr.value?.message : undefined;
  const semanticPapers = (identifier ? [semanticPayload] : array(semanticPayload?.data)).flatMap((work) => semanticPaper(work) ?? []);
  const crossrefPapers = (identifier ? [crossrefPayload] : array(object(crossrefPayload).items)).flatMap((work) => crossrefPaper(work) ?? []);
  if (!semanticPapers.length && !crossrefPapers.length && s2.status === "rejected" &&
    ((identifier && identifier.kind !== "doi") || cr.status === "rejected"))
    throw new Error("论文检索服务暂时不可用，请稍后重试或切换仅本地。");
  const key = citationTitleKey(query);
  return mergeCitationPapers(semanticPapers, crossrefPapers).sort((a, b) =>
    Number(citationTitleKey(b.title) === key) - Number(citationTitleKey(a.title) === key)).slice(0, 12);
}

export async function fetchCitationNeighborhood(value: unknown, fetchImpl: typeof fetch = defaultPublicFetch): Promise<CitationNeighborhood> {
  const identifier = typeof value === "string" && value.length <= 250 ? citationIdentifier(value) : undefined;
  if (!identifier) throw new Error("引文网络需要真实的 DOI、arXiv 编号或检索得到的论文标识。");
  const endpoint = semanticURL(identifier);
  const semanticDetail = new URL(endpoint);
  semanticDetail.searchParams.set("fields", semanticFields);
  const relationURL = (direction: "references" | "citations") => {
    const url = new URL(endpoint + "/" + direction);
    url.searchParams.set("limit", String(CITATION_NEIGHBOR_LIMIT));
    url.searchParams.set("fields", semanticFields);
    return url;
  };
  const references = relationURL("references"), citations = relationURL("citations");
  const crossref = identifier.kind === "doi" ? new URL(crossrefURL(identifier.value)) : undefined;
  const [detail, cited, citing, cross] = await Promise.allSettled([
    request(semanticDetail, fetchImpl), request(references, fetchImpl), request(citations, fetchImpl),
    crossref ? request(crossref, fetchImpl) : Promise.resolve(undefined),
  ]);
  const rawCrossref = cross.status === "fulfilled" ? cross.value?.message : undefined;
  const semanticRoot = detail.status === "fulfilled" ? semanticPaper(detail.value) : undefined;
  const crossrefRoot = crossrefPaper(rawCrossref);
  const root = mergeCitationPapers([semanticRoot, crossrefRoot].filter((paper): paper is CitationPaper => !!paper))[0];
  if (!root) throw new Error("未能确认这篇论文的公开书目信息。请核对标识，或从检索结果中选择论文。");
  const graph: CitationGraph = { papers: [root], edges: [] };
  const notices: string[] = [];
  let limited = false;
  const push = (paper: CitationPaper, source: CitationEvidence, outgoing: boolean) => {
    graph.papers.push(paper);
    graph.edges.push({ from: outgoing ? root.id : paper.id, to: outgoing ? paper.id : root.id, evidence: [source] });
  };
  const addSemantic = (result: typeof cited, url: URL, outgoing: boolean) => {
    const payload = result.status === "fulfilled" ? result.value : undefined;
    if (!Array.isArray(payload?.data)) return false;
    limited ||= typeof payload.next === "number" || payload.data.length >= CITATION_NEIGHBOR_LIMIT;
    for (const entry of payload.data.slice(0, CITATION_NEIGHBOR_LIMIT)) {
      const paper = semanticPaper(object(entry)[outgoing ? "citedPaper" : "citingPaper"]);
      if (paper) push(paper, { source: "Semantic Scholar", url: url.href }, outgoing);
      else limited = true;
    }
    return true;
  };
  const referencesOK = addSemantic(cited, references, true);
  const incoming = addSemantic(citing, citations, false);
  const crossReferences = object(rawCrossref).reference;
  if (Array.isArray(crossReferences) && crossref) {
    limited ||= crossReferences.length > crossrefLimit;
    for (const entry of crossReferences.slice(0, crossrefLimit)) {
      const reference = object(entry);
      const doi = citationIdentifier(text(reference.DOI) ?? "");
      if (!doi || doi.kind === "s2") { limited = true; continue; }
      const paper = crossrefPaper({ DOI: reference.DOI, title: [text(reference["article-title"]) ?? doi.value] });
      if (paper) push({ ...paper, year: yearOf(reference.year), venue: text(reference["journal-title"], 150) },
        { source: "Crossref", url: crossref.href }, true);
    }
  }
  const outgoing = referencesOK || Array.isArray(crossReferences) || object(rawCrossref)["reference-count"] === 0;
  if (!outgoing) notices.push("参考文献侧未取得可用的引用列表。");
  if (!incoming) notices.push("被引侧暂不可用，当前网络仍可使用已有引用。");
  return { ...mergeCitationGraphs(graph), root: root.id, incoming, outgoing, limited, notices };
}
