import { useId } from "react";
import type { CitationGraph, CitationPaper } from "../../shared/citations";

export type CitationFilter = "all" | "incoming" | "outgoing";
const nodeLimit = 18;

interface Point { x: number; y: number }
const center: Point = { x: 380, y: 210 };

function arrange(papers: CitationPaper[], side: number) {
  return papers.slice(0, nodeLimit).map((paper, index) => {
    const ring = Math.floor(index / 6), slot = index % 6;
    const size = Math.min(6, papers.length - ring * 6);
    const angle = size === 1 ? 0 : -1.02 + 2.04 * slot / (size - 1);
    const radius = 153 + ring * 70;
    return { paper, x: center.x + side * radius * Math.cos(angle), y: center.y + (93 + ring * 31) * Math.sin(angle) };
  });
}

function ShortTitle({ paper, limit }: { paper: CitationPaper; limit: number }) {
  const characters = Array.from(paper.title);
  return <>{characters.length > limit ? characters.slice(0, limit).join("") + "…" : paper.title}</>;
}

export function CitationMap({ graph, root, selected, filter, year, onSelect }: {
  graph: CitationGraph; root: string; selected?: string;
  filter: CitationFilter; year?: number; onSelect(paper: CitationPaper): void;
}) {
  const pattern = useId(), arrow = useId();
  const papers = new Map(graph.papers.map((paper) => [paper.id, paper]));
  const head = papers.get(root);
  if (!head) return null;
  const sortedNeighbors = (forward: boolean) => {
    const ids = new Set(graph.edges.filter((edge) => forward ? edge.from === root : edge.to === root)
      .map((edge) => forward ? edge.to : edge.from));
    return [...ids].flatMap((id) => {
      const paper = papers.get(id);
      return paper && (year === undefined || paper.year === undefined || paper.year <= year) ? [paper] : [];
    }).sort((a, b) => Number(b.id === selected) - Number(a.id === selected) ||
      Number(b.title !== b.doi) - Number(a.title !== a.doi) ||
      (b.citedBy ?? 0) - (a.citedBy ?? 0) || a.title.localeCompare(b.title));
  };
  const incoming = filter === "outgoing" ? [] : sortedNeighbors(false);
  const outgoing = filter === "incoming" ? [] : sortedNeighbors(true);
  const placed = [
    ...arrange(incoming, -1).map((node) => ({ ...node, kind: "incoming" as const })),
    ...arrange(outgoing, 1).map((node) => ({ ...node, kind: "outgoing" as const })),
  ];
  return <div className="citation-map">
    <svg viewBox="0 0 760 420" aria-label={"引用网络 · " + head.title}>
      <defs>
        <pattern id={pattern} width="18" height="18" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" className="citation-map-dot" />
        </pattern>
        <marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
        </marker>
      </defs>
      <rect width="760" height="420" fill={"url(#" + pattern + ")"} />
      <circle cx={center.x} cy={center.y} r="104" className="citation-map-guide" />
      <circle cx={center.x} cy={center.y} r="166" className="citation-map-guide" />
      {placed.map(({ x, y, paper, kind }) => {
        const length = Math.hypot(x - center.x, y - center.y);
        const dx = (x - center.x) / length, dy = (y - center.y) / length;
        const inner = { x: center.x + dx * 24, y: center.y + dy * 24 };
        const outer = { x: x - dx * 11, y: y - dy * 11 };
        const [from, to] = kind === "outgoing" ? [inner, outer] : [outer, inner];
        return <line key={kind + paper.id} className={"citation-map-edge " + kind} data-current={paper.id === selected}
          x1={from.x} x2={to.x} y1={from.y} y2={to.y} markerEnd={"url(#" + arrow + ")"} />;
      })}
      {placed.map(({ x, y, paper, kind }) => (
        <g key={kind + paper.id} transform={`translate(${x},${y})`} className={"citation-map-node " + kind}
          role="button" tabIndex={0} aria-label={paper.title} data-current={paper.id === selected}
          onClick={() => onSelect(paper)}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(paper); } }}>
          <title>{paper.title}{paper.year ? " · " + paper.year : ""}</title>
          <circle r="15" className="citation-map-hit" />
          <circle r={paper.id === selected ? "9" : "6"} />
          {paper.id === selected && <text textAnchor="middle" y="26"><ShortTitle paper={paper} limit={28} /></text>}
        </g>
      ))}
      <g transform={`translate(${center.x},${center.y})`} className="citation-map-node citation-map-root"
        role="button" tabIndex={0} aria-label={"主论文 · " + head.title}
        onClick={() => onSelect(head)}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(head); } }}>
        <title>{head.title}</title>
        <circle r="24" className="citation-map-root-halo" />
        <circle r="14" />
        <text textAnchor="middle" y="46"><ShortTitle paper={head} limit={35} /></text>
      </g>
    </svg>
    <div className="citation-map-foot">
      <span className="citation-key outgoing">参考文献 {outgoing.length}</span>
      <span className="citation-key incoming">被引论文 {incoming.length}</span>
      {(incoming.length > nodeLimit || outgoing.length > nodeLimit) && <small>每侧图中最多 {nodeLimit} 个节点</small>}
    </div>
  </div>;
}
