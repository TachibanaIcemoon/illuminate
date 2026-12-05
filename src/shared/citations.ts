export const CITATION_NAMESPACE = "citation-network";
export const CITATION_NEIGHBOR_LIMIT = 20;

export interface CitationPaper {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  citedBy?: number;
  doi?: string;
  arxiv?: string;
  semanticID?: string;
  libraryID?: string;
  url?: string;
}

export interface CitationEvidence {
  source: "Semantic Scholar" | "Crossref";
  url: string;
}

/** The arrow always goes from the citing work to the cited work. */
export interface CitationEdge {
  from: string;
  to: string;
  evidence: CitationEvidence[];
}

export interface CitationGraph {
  papers: CitationPaper[];
  edges: CitationEdge[];
}

export interface CitationNeighborhood extends CitationGraph {
  root: string;
  incoming: boolean;
  outgoing: boolean;
  limited: boolean;
  notices: string[];
}

export interface CitationRecord extends CitationGraph {
  id: string;
  title: string;
  roots: [string] | [string, string];
  view: "explore" | "compare" | "paths";
  updatedAt: number;
  notices: string[];
  coverage: { root: string; incoming: boolean; outgoing: boolean; limited: boolean }[];
}

export function citationIdentifier(value: string): { kind: "doi" | "arxiv" | "s2"; value: string } | undefined {
  const input = value.trim();
  const doi = input.replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/i, "");
  const arxivFromDOI = /^10\.48550\/arxiv\.(\S+)$/i.exec(doi);
  const arxiv = (arxivFromDOI?.[1] ?? input.replace(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|^arxiv:\s*/i, ""))
    .replace(/(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i, "");
  if (/^(?:\d{4}\.\d{4,5}|[a-z][a-z.\-]*\/\d{7})$/i.test(arxiv))
    return { kind: "arxiv", value: arxiv.toLowerCase() };
  if (/^10\.\d{4,9}\/[\x21-\x7e]{1,200}$/i.test(doi) && !/[?#"<>]/.test(doi))
    return { kind: "doi", value: doi.toLowerCase() };
  const s2 = input.replace(/^s2:\s*/i, "");
  if (/^[\da-f]{40}$/i.test(s2)) return { kind: "s2", value: s2.toLowerCase() };
}

export function citationTitleKey(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function mergeCitationPapers(...groups: ReadonlyArray<readonly CitationPaper[]>): CitationPaper[] {
  const papers = new Map<string, CitationPaper>();
  for (const paper of groups.flat()) {
    const previous = papers.get(paper.id);
    if (!previous) { papers.set(paper.id, paper); continue; }
    papers.set(paper.id, {
      id: paper.id,
      title: previous.title === previous.doi ? paper.title : previous.title,
      authors: previous.authors.length ? previous.authors : paper.authors,
      year: previous.year ?? paper.year,
      venue: previous.venue || paper.venue,
      citedBy: previous.citedBy ?? paper.citedBy,
      doi: previous.doi || paper.doi,
      arxiv: previous.arxiv || paper.arxiv,
      semanticID: previous.semanticID || paper.semanticID,
      libraryID: previous.libraryID || paper.libraryID,
      url: previous.url || paper.url,
    });
  }
  return [...papers.values()];
}

export function mergeCitationGraphs(...graphs: readonly CitationGraph[]): CitationGraph {
  const papers = mergeCitationPapers(...graphs.map((graph) => graph.papers));
  const ids = new Set(papers.map((paper) => paper.id));
  const edges = new Map<string, CitationEdge>();
  for (const { from, to, evidence } of graphs.flatMap((graph) => graph.edges)) {
    if (from === to || !ids.has(from) || !ids.has(to) || !evidence.length) continue;
    const key = JSON.stringify([from, to]);
    const sources = [...(edges.get(key)?.evidence ?? []), ...evidence];
    edges.set(key, { from, to, evidence: [...new Map(sources.map((item) => [item.url, item])).values()] });
  }
  return { papers, edges: [...edges.values()] };
}

export interface CitationHop {
  paper: string;
  forward: boolean;
  edge: CitationEdge;
}

export interface CitationPairAnalysis {
  commonReferences: string[];
  commonCiters: string[];
  commonAuthors: string[];
  paths: { kind: "direct" | "shared-reference" | "co-cited" | "chain"; hops: CitationHop[] }[];
}

export const citationPathLabels: Record<CitationPairAnalysis["paths"][number]["kind"], string> = {
  direct: "直接引用",
  "shared-reference": "共同参考文献",
  "co-cited": "共同被引",
  chain: "多跳引用链",
};

export function analyzeCitationPair(graph: CitationGraph, from: string, to: string): CitationPairAnalysis {
  const adjacency = new Map<string, CitationHop[]>();
  const add = (key: string, hop: CitationHop) => {
    const list = adjacency.get(key);
    if (list) list.push(hop);
    else adjacency.set(key, [hop]);
  };
  for (const edge of graph.edges) {
    add(edge.from, { paper: edge.to, forward: true, edge });
    add(edge.to, { paper: edge.from, forward: false, edge });
  }
  for (const list of adjacency.values()) list.sort((a, b) => a.paper.localeCompare(b.paper) || Number(b.forward) - Number(a.forward));
  const common = (forward: boolean) => {
    const targets = new Set((adjacency.get(to) ?? []).filter((hop) => hop.forward === forward).map((hop) => hop.paper));
    return [...new Set((adjacency.get(from) ?? []).filter((hop) => hop.forward === forward && targets.has(hop.paper)).map((hop) => hop.paper))];
  };
  const authorNames = new Set(graph.papers.find((paper) => paper.id === to)?.authors.map(citationTitleKey));
  const commonAuthors = (graph.papers.find((paper) => paper.id === from)?.authors ?? [])
    .filter((name) => authorNames.has(citationTitleKey(name)));
  const paths: CitationPairAnalysis["paths"] = [];
  if (from !== to) {
    const queue: { id: string; seen: string[]; hops: CitationHop[] }[] = [{ id: from, seen: [from], hops: [] }];
    for (let index = 0; index < queue.length && paths.length < 3; index++) {
      const current = queue[index];
      for (const hop of adjacency.get(current.id) ?? []) {
        if (current.seen.includes(hop.paper)) continue;
        const hops = [...current.hops, hop];
        if (hop.paper === to) {
          const kind = hops.length === 1 ? "direct"
            : hops.length === 2 && hops[0].forward !== hop.forward
              ? hops[0].forward ? "shared-reference" : "co-cited"
              : "chain";
          paths.push({ kind, hops });
          if (paths.length === 3) break;
        } else if (hops.length < 4 && queue.length < 3000) {
          queue.push({ id: hop.paper, seen: [...current.seen, hop.paper], hops });
        }
      }
    }
  }
  return { commonReferences: common(true), commonCiters: common(false), commonAuthors, paths };
}
