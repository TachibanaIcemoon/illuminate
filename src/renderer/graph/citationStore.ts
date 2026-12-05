import {
  CITATION_NAMESPACE, analyzeCitationPair, citationIdentifier, citationTitleKey, mergeCitationGraphs, mergeCitationPapers,
  type CitationGraph, type CitationPaper, type CitationRecord,
} from "../../shared/citations";
import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper } from "../../shared/models";
import { waitForOperation } from "../ai/operation";
import { listDocuments, saveDocument } from "../workbench/persistence";

export interface CitationOptions {
  projectID: string;
  papers: readonly Paper[];
  api?: IlluminateAPI["citations"];
  localOnly?: boolean;
  signal: AbortSignal;
}

export const listCitationRecords = (projectID: string) => listDocuments<CitationRecord>(CITATION_NAMESPACE, projectID);

export function libraryCitation(paper: Paper): CitationPaper {
  return { id: "library:" + paper.id, title: paper.title || paper.filename, authors: [], libraryID: paper.id };
}

export function citationCatalog(records: readonly CitationRecord[], library: readonly Paper[]): CitationPaper[] {
  return mergeCitationPapers(records.flatMap((record) => record.papers), library.map(libraryCitation));
}

function matchesIdentifier(paper: CitationPaper, identifier: NonNullable<ReturnType<typeof citationIdentifier>>): boolean {
  return paper.id === identifier.kind + ":" + identifier.value ||
    (identifier.kind === "doi" ? paper.doi : identifier.kind === "arxiv" ? paper.arxiv : paper.semanticID) === identifier.value;
}

export async function searchCitationCatalog(query: string, options: CitationOptions): Promise<CitationPaper[]> {
  const clean = query.trim();
  if (!clean || clean.length > 500) throw new Error("请输入论文标题、关键词、DOI 或 arXiv 编号。");
  const catalog = citationCatalog(await listCitationRecords(options.projectID), options.papers);
  const identifier = citationIdentifier(clean);
  const key = citationTitleKey(clean);
  const local = catalog.filter((paper) => identifier ? matchesIdentifier(paper, identifier)
    : paper.id === clean || (key && citationTitleKey(paper.title).includes(key))).slice(0, 12);
  options.signal.throwIfAborted();
  if (options.localOnly || !options.api) return local;
  try {
    const remote = await waitForOperation(options.api.search(clean), options.signal);
    return mergeCitationPapers(local, remote).slice(0, 16);
  } catch (error) {
    options.signal.throwIfAborted();
    if (!local.length) throw error;
    return local;
  }
}

export async function resolveCitationPaper(query: string, options: CitationOptions): Promise<CitationPaper> {
  const clean = query.trim();
  const catalog = citationCatalog(await listCitationRecords(options.projectID), options.papers);
  const saved = catalog.find((paper) => paper.id === clean);
  if (saved) return saved;
  const identifier = citationIdentifier(clean);
  if (identifier) {
    const match = catalog.find((paper) => matchesIdentifier(paper, identifier));
    if (match) return match;
    if (!options.localOnly && options.api)
      return { id: identifier.kind + ":" + identifier.value, title: identifier.value, authors: [] };
    throw new Error("本项目尚未保存此论文的引用网络。");
  }
  const candidates = await searchCitationCatalog(clean, options);
  const exact = candidates.filter((paper) => citationTitleKey(paper.title) === citationTitleKey(clean));
  if (exact.length === 1) return exact[0];
  if (exact.length === 2) {
    const library = exact.find((paper) => paper.id.startsWith("library:"));
    const remote = exact.find((paper) => !paper.id.startsWith("library:"));
    if (library && remote) return { ...remote, libraryID: library.libraryID };
  }
  if (candidates.length) throw new Error("无法唯一确定论文。请先搜索并指定 DOI、arXiv 编号或候选标识。");
  throw new Error("没有找到此论文。请核对标题，或提供 DOI、arXiv 编号。");
}

function neighborhood(graph: CitationGraph, root: string): CitationGraph {
  const edges = graph.edges.filter((edge) => edge.from === root || edge.to === root);
  const ids = new Set([root, ...edges.flatMap((edge) => [edge.from, edge.to])]);
  return { edges, papers: graph.papers.filter((paper) => ids.has(paper.id)) };
}

export async function buildCitationNetwork(paper: CitationPaper, options: CitationOptions, refresh = false): Promise<CitationRecord> {
  const records = await listCitationRecords(options.projectID);
  const previous = records.find((record) => record.roots.length === 1 && record.roots[0] === paper.id);
  options.signal.throwIfAborted();
  if (previous && !refresh && !options.localOnly && previous.edges.length) return previous;
  let lookup = paper.id;
  let remotePaper = paper;
  const notices: string[] = [];
  if (!options.localOnly && options.api && lookup.startsWith("library:")) {
    const matches = await waitForOperation(options.api.search(paper.title), options.signal)
      .catch((error: unknown) => { options.signal.throwIfAborted(); notices.push(String(error)); return []; });
    const exact = matches.filter((candidate) => citationTitleKey(candidate.title) === citationTitleKey(paper.title));
    if (exact.length === 1) {
      remotePaper = { ...exact[0], libraryID: paper.libraryID };
      lookup = remotePaper.id;
    } else notices.push("本地论文未在公开元数据中获得唯一匹配，可用 DOI 指定。");
  }
  let graph = neighborhood(mergeCitationGraphs({ papers: [remotePaper], edges: [] },
    ...records.filter((record, index) => record === previous || index < 12)), lookup);
  let root = lookup;
  let coverage = records.flatMap((record) => record.coverage).filter((item) => item.root === root)
    .reduce((current, item) => ({
      root, incoming: current.incoming || item.incoming, outgoing: current.outgoing || item.outgoing,
      limited: current.limited || item.limited,
    }), { root, incoming: false, outgoing: false, limited: false });
  if (!options.localOnly && options.api && !lookup.startsWith("library:")) {
    try {
      const found = await waitForOperation(options.api.expand(lookup), options.signal);
      root = found.root;
      graph = neighborhood(mergeCitationGraphs({
        ...found,
        papers: found.papers.map((item) => item.id === root ? { ...item, libraryID: remotePaper.libraryID ?? item.libraryID } : item),
      }, graph), root);
      coverage = { root, incoming: found.incoming || coverage.incoming, outgoing: found.outgoing || coverage.outgoing,
        limited: found.limited || coverage.limited };
      notices.push(...found.notices);
    } catch (error) {
      options.signal.throwIfAborted();
      if (!graph.edges.length && !previous) throw error;
      notices.push((error instanceof Error ? error.message : String(error)) + " 已载入项目中的缓存。");
    }
  }
  options.signal.throwIfAborted();
  if (options.localOnly) notices.push("仅使用本项目已经保存的引用。");
  else if (!options.api) notices.push("当前环境仅能读取本地数据。");
  const record: CitationRecord = {
    id: root, title: graph.papers.find((item) => item.id === root)?.title ?? paper.title, roots: [root],
    view: "explore", updatedAt: Date.now(), notices, coverage: [coverage], ...graph,
  };
  if (!options.localOnly || !previous) await saveDocument(CITATION_NAMESPACE, options.projectID, record);
  return record;
}

export async function buildCitationComparison(
  a: CitationPaper, b: CitationPaper, options: CitationOptions, view: "compare" | "paths",
): Promise<CitationRecord> {
  if (a.id === b.id) throw new Error("请选择两篇不同的论文。");
  const [left, right] = await Promise.all([
    buildCitationNetwork(a, options), buildCitationNetwork(b, options),
  ]);
  const from = left.roots[0], to = right.roots[0];
  if (from === to) throw new Error("这两个标识指向同一篇论文，请选择另一篇。");
  const records = await listCitationRecords(options.projectID);
  const graph = mergeCitationGraphs(left, right, ...records.filter((record) => record.roots.length === 1).slice(0, 12));
  const analysis = analyzeCitationPair(graph, from, to);
  const involved = new Set([...left.papers.map((paper) => paper.id), ...right.papers.map((paper) => paper.id),
    ...analysis.paths.flatMap((path) => path.hops.map((hop) => hop.paper))]);
  const record: CitationRecord = {
    id: crypto.randomUUID(), title: left.title + " ↔ " + right.title, roots: [from, to], view,
    updatedAt: Date.now(), notices: [...new Set([...left.notices, ...right.notices])],
    coverage: [...left.coverage, ...right.coverage],
    papers: graph.papers.filter((paper) => involved.has(paper.id)),
    edges: graph.edges.filter((edge) => involved.has(edge.from) && involved.has(edge.to)),
  };
  options.signal.throwIfAborted();
  await saveDocument(CITATION_NAMESPACE, options.projectID, record);
  return record;
}
