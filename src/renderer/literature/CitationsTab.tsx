import {ArticleLink} from "./ArticleLink";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  LiteratureCitationItem,
  LiteratureCitationResponse,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import { normalizeLiteratureDoi } from "./deepseekPlanner";

export interface CitationsTabProps {
  api?: LiteratureAPI;
  records: readonly UnifiedLiteratureRecord[];
  externalTarget?: {
    seq: number;
    doi?: string;
    paperId?: string;
    arxivId?: string;
    title?: string;
  };
  onJumpToSearch: (queryOrDoi: string) => void;
}

interface CitationHop {
  key: string;
  label: string;
  doi?: string;
  paperId?: string;
  arxivId?: string;
}

interface PositionedGraphNode {
  id: string;
  kind: "reference" | "target" | "citation";
  x: number;
  y: number;
  title: string;
  year?: number;
  doi?: string;
  paperId?: string;
  venue?: string;
  authors: string[];
  citationCount: number;
  referenceCount: number;
  source?: string;
}

function classifyIdentifier(raw: string): {
  doi?: string;
  arxivId?: string;
  paperId?: string;
} {
  const trimmed = raw.trim();
  const normDoi = normalizeLiteratureDoi(trimmed);
  if (normDoi) return { doi: normDoi };
  const arxivMatch = /^(?:arxiv:\s*)?(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(trimmed);
  if (arxivMatch) return { arxivId: arxivMatch[1] };
  return { paperId: trimmed };
}

export function CitationsTab({
  api,
  records,
  externalTarget,
  onJumpToSearch,
}: CitationsTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = (text: string) => anonymizeText(text, blindReview);

  const [identifierInput, setIdentifierInput] = useState("");
  const [relation, setRelation] = useState<"both" | "references" | "citations">("both");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [response, setResponse] = useState<LiteratureCitationResponse>();
  const [breadcrumbs, setBreadcrumbs] = useState<CitationHop[]>([]);

  // Graph & list controls
  const [activeListTab, setActiveListTab] = useState<"references" | "citations">("references");
  const [minYearFilter, setMinYearFilter] = useState("");
  const [minCitationsFilter, setMinCitationsFilter] = useState(0);
  const [maxGraphPerSide, setMaxGraphPerSide] = useState(14);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedNode, setSelectedNode] = useState<PositionedGraphNode>();

  const handledSeqRef = useRef(0);

  const runCitationLookup = async (
    target: { doi?: string; paperId?: string; arxivId?: string; label?: string },
    breadcrumbMode: "reset" | "push" | "jump",
    jumpIndex?: number,
  ) => {
    const idKey = target.doi || target.arxivId || target.paperId || "";
    if (!idKey) {
      setErrorMessage("请输入有效的 DOI、arXiv ID 或 Semantic Scholar Paper ID。");
      return;
    }

    setErrorMessage(undefined);
    if (!api) {
      setErrorMessage(
        "当前处于浏览器界面预览模式，真实参考文献与施引网络追踪需在桌面版联网执行。",
      );
      return;
    }

    setLoading(true);
    try {
      const res = await api.citations({
        doi: target.doi,
        arxivId: target.arxivId,
        paperId: target.paperId,
        relation,
      });
      setResponse(res);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setSelectedNode(undefined);

      const resolvedLabel =
        res.targetTitle || target.label || res.targetDoi || idKey;
      const hop: CitationHop = {
        key: idKey,
        label: resolvedLabel,
        doi: target.doi || res.targetDoi,
        arxivId: target.arxivId,
        paperId: target.paperId,
      };

      setBreadcrumbs((prev) => {
        if (breadcrumbMode === "reset") return [hop];
        if (breadcrumbMode === "jump" && typeof jumpIndex === "number") {
          return prev.slice(0, jumpIndex + 1);
        }
        const existingIdx = prev.findIndex((item) => item.key === hop.key);
        if (existingIdx >= 0) return prev.slice(0, existingIdx + 1);
        return [...prev, hop];
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalTarget || externalTarget.seq === handledSeqRef.current) return;
    handledSeqRef.current = externalTarget.seq;
    const displayId =
      externalTarget.doi || externalTarget.arxivId || externalTarget.paperId || "";
    if (!displayId) return;
    setIdentifierInput(displayId);
    void runCitationLookup(
      {
        doi: externalTarget.doi ? normalizeLiteratureDoi(externalTarget.doi) || externalTarget.doi : undefined,
        arxivId: externalTarget.arxivId,
        paperId: externalTarget.paperId,
        label: externalTarget.title,
      },
      "reset",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTarget]);

  const filterCitationItems = (items: readonly LiteratureCitationItem[]) => {
    const minY = minYearFilter.trim() ? Number(minYearFilter.trim()) : undefined;
    return items.filter((item) => {
      if (minY && Number.isFinite(minY) && item.year && item.year < minY) {
        return false;
      }
      if (minCitationsFilter > 0 && (item.citationCount ?? 0) < minCitationsFilter) {
        return false;
      }
      return true;
    });
  };

  const filteredReferences = useMemo(
    () => filterCitationItems(response?.references?.papers ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [response, minYearFilter, minCitationsFilter],
  );

  const filteredCitations = useMemo(
    () => filterCitationItems(response?.citations?.papers ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [response, minYearFilter, minCitationsFilter],
  );

  // Build deterministic SVG nodes & real edges (zero fabricated edges!)
  const graphLayout = useMemo(() => {
    const width = 760;
    const height = 400;
    const cx = width / 2;
    const cy = height / 2;

    if (!response) {
      return { width, height, nodes: [] as PositionedGraphNode[], edges: [] as Array<{ id: string; x1: number; y1: number; x2: number; y2: number; kind: "reference" | "citation" }> };
    }

    const centerNode: PositionedGraphNode = {
      id: "center-target",
      kind: "target",
      x: cx,
      y: cy,
      title: response.targetTitle || response.targetDoi || identifierInput || "目标文献",
      doi: response.targetDoi,
      authors: [],
      citationCount: response.citations?.citedByCount ?? response.citations?.total ?? 0,
      referenceCount: response.references?.total ?? 0,
    };

    // Sort chronologically (year ascending, then citations desc) for clean visual layering
    const refsSlice = [...filteredReferences]
      .sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || b.citationCount - a.citationCount)
      .slice(0, maxGraphPerSide);

    const citsSlice = [...filteredCitations]
      .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || b.citationCount - a.citationCount)
      .slice(0, maxGraphPerSide);

    const nodes: PositionedGraphNode[] = [centerNode];
    const edges: Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      kind: "reference" | "citation";
    }> = [];

    refsSlice.forEach((item, idx) => {
      const count = refsSlice.length;
      const ratio = count === 1 ? 0.5 : idx / (count - 1);
      const y = 38 + ratio * (height - 76);
      const curveOffset = Math.sin(ratio * Math.PI) * 42;
      const x = 145 - curveOffset;
      const nodeId = `ref-${item.paperId || item.doi || idx}`;
      nodes.push({
        id: nodeId,
        kind: "reference",
        x,
        y,
        title: item.title,
        year: item.year,
        doi: item.doi,
        paperId: item.paperId,
        venue: item.venue,
        authors: item.authors,
        citationCount: item.citationCount,
        referenceCount: item.referenceCount,
        source: item.source,
      });
      edges.push({
        id: `edge-${nodeId}`,
        x1: x,
        y1: y,
        x2: cx,
        y2: cy,
        kind: "reference",
      });
    });

    citsSlice.forEach((item, idx) => {
      const count = citsSlice.length;
      const ratio = count === 1 ? 0.5 : idx / (count - 1);
      const y = 38 + ratio * (height - 76);
      const curveOffset = Math.sin(ratio * Math.PI) * 42;
      const x = width - 145 + curveOffset;
      const nodeId = `cit-${item.paperId || item.doi || idx}`;
      nodes.push({
        id: nodeId,
        kind: "citation",
        x,
        y,
        title: item.title,
        year: item.year,
        doi: item.doi,
        paperId: item.paperId,
        venue: item.venue,
        authors: item.authors,
        citationCount: item.citationCount,
        referenceCount: item.referenceCount,
        source: item.source,
      });
      edges.push({
        id: `edge-${nodeId}`,
        x1: x,
        y1: y,
        x2: cx,
        y2: cy,
        kind: "citation",
      });
    });

    return { width, height, nodes, edges };
  }, [filteredCitations, filteredReferences, identifierInput, maxGraphPerSide, response]);

  const traceableRecords = useMemo(
    () => records.filter((r) => Boolean(r.doi || r.arxivId || r.paperId)).slice(0, 25),
    [records],
  );

  const handlePivotToItem = (item: {
    doi?: string;
    paperId?: string;
    title: string;
  }) => {
    const cleanDoi = normalizeLiteratureDoi(item.doi) || undefined;
    const display = cleanDoi || item.paperId || "";
    if (!display) return;
    setIdentifierInput(display);
    void runCitationLookup(
      {
        doi: cleanDoi,
        paperId: cleanDoi ? undefined : item.paperId,
        label: item.title,
      },
      "push",
    );
  };

  const activeItems =
    activeListTab === "references" ? filteredReferences : filteredCitations;

  return (
    <>
      <section className="lit-card" aria-label="引文追踪与真实引文网络">
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="network" size={16} />
              Citations 参考文献、施引追踪与真实引文图谱
            </h2>
            <p className="lit-section-sub">
              基于 Crossref、OpenAlex 与 Semantic Scholar 真实引文索引构建多跳文献溯源与施引演进网络（零虚构连线）
            </p>
          </div>

          {traceableRecords.length > 0 && (
            <select
              className="lit-select"
              style={{ maxWidth: 280, padding: "5px 9px", fontSize: 12 }}
              value=""
              onChange={(e) => {
                const rec = traceableRecords.find((r) => r.id === e.target.value);
                if (!rec) return;
                const idStr = rec.doi || rec.arxivId || rec.paperId || "";
                setIdentifierInput(idStr);
                void runCitationLookup(
                  {
                    doi: rec.doi || undefined,
                    arxivId: rec.arxivId,
                    paperId: rec.doi || rec.arxivId ? undefined : rec.paperId,
                    label: rec.title,
                  },
                  "reset",
                );
              }}
              aria-label="从已检索文献中选择目标"
            >
              <option value="">从已检出文献快速选择…</option>
              {traceableRecords.map((rec) => (
                <option key={rec.id} value={rec.id}>
                  {rec.year ? `[${rec.year}] ` : ""}
                  {scrub(rec.title).slice(0, 48)}
                </option>
              ))}
            </select>
          )}
        </div>

        <form
          className="lit-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = classifyIdentifier(identifierInput);
            void runCitationLookup(parsed, "reset");
          }}
        >
          <input
            type="text"
            className="lit-input lit-search-input"
            value={identifierInput}
            onChange={(e) => setIdentifierInput(e.target.value)}
            placeholder="输入目标论文 DOI（如 10.1038/s41586-023-06792-0）、arXiv ID（如 2304.05332）或 Paper ID…"
            aria-label="引文查询标识符"
          />

          <select
            className="lit-select"
            value={relation}
            onChange={(e) => setRelation(e.target.value as typeof relation)}
            aria-label="查询引文方向"
          >
            <option value="both">双向：参考文献 + 施引文献</option>
            <option value="references">仅参考文献 (References)</option>
            <option value="citations">仅施引文献 (Cited By)</option>
          </select>

          <button
            type="submit"
            className="lit-btn lit-btn-primary"
            disabled={loading}
          >
            <Icon name="network" size={15} />
            {loading ? "追踪引文中…" : "追踪引文网络"}
          </button>
        </form>

        {/* Multi-hop Citation Breadcrumb Trail */}
        {breadcrumbs.length > 0 && (
          <nav className="lit-breadcrumbs" aria-label="多跳引文追踪路径">
            <span style={{ fontWeight: 600, color: "var(--graphite)" }}>
              多跳追踪轨迹 ({breadcrumbs.length} 跳)：
            </span>
            {breadcrumbs.map((hop, idx) => {
              const isCurrent = idx === breadcrumbs.length - 1;
              return (
                <span
                  key={`${hop.key}-${idx}`}
                  style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  {idx > 0 && <span style={{ color: "var(--muted)" }}>→</span>}
                  <button
                    type="button"
                    className="lit-crumb-btn"
                    data-current={isCurrent}
                    title={hop.label}
                    onClick={() => {
                      if (isCurrent) return;
                      setIdentifierInput(hop.doi || hop.arxivId || hop.paperId || "");
                      void runCitationLookup(hop, "jump", idx);
                    }}
                  >
                    {idx + 1}. {scrub(hop.label)}
                  </button>
                </span>
              );
            })}
          </nav>
        )}
      </section>

      {errorMessage && (
        <div className="lit-banner" data-tone="warning" role="alert">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrub(errorMessage)}</span>
          </div>
        </div>
      )}

      {!response ? (
        <div className="lit-empty">
          <Icon name="network" size={28} />
          <strong>
            {loading ? "正在构建真实参考文献与施引图谱…" : "输入 DOI 或从检索结果选取目标论文"}
          </strong>
          <p>
            左侧展示该论文引用的历史基础文献（References），右侧展示后续引用该论文的施引研究（Cited By），点击任意节点可持续多跳追踪。
          </p>
        </div>
      ) : (
        <>
          {/* Filter controls for graph & tables */}
          <div className="lit-filter-bar">
            <div className="lit-filter-group">
              <span className="lit-badge" data-tone="blue">
                参考文献: {filteredReferences.length} / {response.references?.total ?? 0}
                {response.references?.provider ? ` (${response.references.provider})` : ""}
              </span>
              <span className="lit-badge" data-tone="green">
                施引文献: {filteredCitations.length} / {response.citations?.total ?? 0}
                {response.citations?.provider ? ` (${response.citations.provider})` : ""}
              </span>
            </div>

            <div className="lit-filter-group">
              <input
                type="number"
                className="lit-input"
                style={{ width: 112, padding: "4px 8px", fontSize: 12 }}
                placeholder="起始年份…"
                value={minYearFilter}
                onChange={(e) => setMinYearFilter(e.target.value)}
              />
              <select
                className="lit-select"
                style={{ padding: "4px 8px", fontSize: 12 }}
                value={minCitationsFilter}
                onChange={(e) => setMinCitationsFilter(Number(e.target.value))}
              >
                <option value={0}>最低被引：不限</option>
                <option value={5}>被引 ≥ 5</option>
                <option value={20}>被引 ≥ 20</option>
                <option value={100}>被引 ≥ 100</option>
              </select>
              <select
                className="lit-select"
                style={{ padding: "4px 8px", fontSize: 12 }}
                value={maxGraphPerSide}
                onChange={(e) => setMaxGraphPerSide(Number(e.target.value))}
              >
                <option value={10}>图谱每侧 10 节点</option>
                <option value={14}>图谱每侧 14 节点</option>
                <option value={22}>图谱每侧 22 节点</option>
              </select>
            </div>
          </div>

          {/* Interactive SVG Citation Graph + Node Details Inspector */}
          <div className="lit-citation-grid">
            <section className="lit-graph-stage" aria-label="真实引文网络可视化画布">
              <div className="lit-graph-toolbar glass-surface">
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(2))))}
                  title="放大"
                >
                  ＋
                </button>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
                  title="缩小"
                >
                  －
                </button>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => setPan((p) => ({ x: p.x - 36, y: p.y }))}
                  title="左移"
                >
                  ←
                </button>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => setPan((p) => ({ x: p.x + 36, y: p.y }))}
                  title="右移"
                >
                  →
                </button>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  重置 ({Math.round(zoom * 100)}%)
                </button>
              </div>

              <svg
                viewBox={`0 0 ${graphLayout.width} ${graphLayout.height}`}
                style={{ width: "100%", height: 390, display: "block" }}
                role="img"
                aria-label="参考文献与施引文献有向图"
              >
                <g
                  transform={`translate(${pan.x + (graphLayout.width * (1 - zoom)) / 2}, ${
                    pan.y + (graphLayout.height * (1 - zoom)) / 2
                  }) scale(${zoom})`}
                >
                  {/* Directed curved edges */}
                  {graphLayout.edges.map((edge) => {
                    const midX = (edge.x1 + edge.x2) / 2;
                    const strokeColor =
                      edge.kind === "reference"
                        ? "var(--signal-green)"
                        : "var(--system-blue)";
                    return (
                      <path
                        key={edge.id}
                        d={`M ${edge.x1} ${edge.y1} C ${midX} ${edge.y1}, ${midX} ${edge.y2}, ${edge.x2} ${edge.y2}`}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={1.45}
                        strokeOpacity={0.46}
                      />
                    );
                  })}

                  {/* Nodes */}
                  {graphLayout.nodes.map((node) => {
                    const isSelected = selectedNode?.id === node.id;
                    const isCenter = node.kind === "target";
                    const radius = isCenter
                      ? 15
                      : Math.max(5.5, Math.min(11, 5.5 + Math.log10((node.citationCount || 0) + 1) * 2.1));
                    const fill = isCenter
                      ? "var(--system-blue)"
                      : node.kind === "reference"
                        ? "var(--signal-green)"
                        : "var(--system-blue-strong)";
                    const shortLabel =
                      (node.year ? `${node.year} · ` : "") +
                      scrub(node.title).slice(0, isCenter ? 26 : 20) +
                      (node.title.length > (isCenter ? 26 : 20) ? "…" : "");

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        style={{ cursor: "pointer" }}
                        onClick={() => setSelectedNode(node)}
                        onMouseEnter={() => setSelectedNode(node)}
                      >
                        {isCenter && (
                          <circle
                            r={radius + 7}
                            fill="var(--system-blue-soft)"
                            stroke="var(--system-blue)"
                            strokeWidth={1.3}
                          />
                        )}
                        <circle
                          r={radius}
                          fill={fill}
                          stroke={isSelected ? "var(--ink)" : "var(--surface)"}
                          strokeWidth={isSelected ? 2.4 : 1.6}
                        />
                        <text
                          x={
                            isCenter
                              ? 0
                              : node.kind === "reference"
                                ? -(radius + 6)
                                : radius + 6
                          }
                          y={isCenter ? -(radius + 12) : 4}
                          textAnchor={
                            isCenter
                              ? "middle"
                              : node.kind === "reference"
                                ? "end"
                                : "start"
                          }
                          fill="var(--ink)"
                          fontSize={isCenter ? 11.5 : 10.5}
                          fontWeight={isCenter || isSelected ? 660 : 520}
                          stroke="var(--surface)"
                          strokeWidth={3}
                          paintOrder="stroke"
                        >
                          {shortLabel}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </svg>

              <div className="lit-graph-legend glass-surface">
                <span style={{ color: "var(--signal-green)", fontWeight: 600 }}>
                  ● 左侧：参考文献 References ({Math.min(filteredReferences.length, maxGraphPerSide)})
                </span>
                <span style={{ color: "var(--system-blue)", fontWeight: 650 }}>
                  ◉ 中心：当前目标论文
                </span>
                <span style={{ color: "var(--system-blue-strong)", fontWeight: 600 }}>
                  ● 右侧：施引文献 Cited By ({Math.min(filteredCitations.length, maxGraphPerSide)})
                </span>
              </div>
            </section>

            {/* Node Details Card */}
            <aside className="lit-card" aria-label="图谱节点详情">
              <div className="lit-section-head">
                <h3 className="lit-section-title">
                  <Icon name="document" size={15} />
                  {selectedNode
                    ? selectedNode.kind === "target"
                      ? "当前目标文献"
                      : selectedNode.kind === "reference"
                        ? "选中参考文献节点"
                        : "选中施引文献节点"
                    : "点击或悬停图谱节点查看详情"}
                </h3>
              </div>

              {selectedNode ? (
                <>
                  <strong style={{ fontSize: 13.5, lineHeight: 1.42 }}>
                    {scrub(selectedNode.title)}
                  </strong>
                  <div className="lit-record-meta">
                    {selectedNode.authors.length > 0 && (
                      <span>{scrub(selectedNode.authors.slice(0, 4).join(", "))}</span>
                    )}
                    {selectedNode.venue && <span>{scrub(selectedNode.venue)}</span>}
                    {selectedNode.year && <span>{selectedNode.year}</span>}
                  </div>
                  {selectedNode.doi && (
                    <div className="lit-mono">DOI: {selectedNode.doi}</div>
                  )}
                  <div className="lit-chip-row">
                    <span className="lit-badge" data-tone="blue">
                      被引 {selectedNode.citationCount}
                    </span>
                    <span className="lit-badge">
                      参考文献 {selectedNode.referenceCount}
                    </span>
                    {selectedNode.source && (
                      <span className="lit-badge">{selectedNode.source}</span>
                    )}
                  </div>

                  <div className="lit-chip-row" style={{ marginTop: 4 }}>
                    {selectedNode.kind !== "target" &&
                      (selectedNode.doi || selectedNode.paperId) && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm lit-btn-primary"
                          onClick={() =>
                            handlePivotToItem({
                              doi: selectedNode.doi,
                              paperId: selectedNode.paperId,
                              title: selectedNode.title,
                            })
                          }
                        >
                          <Icon name="network" size={12} />
                          继续追踪此篇引文
                        </button>
                      )}
                    {selectedNode.doi&&<ArticleLink api={api} record={selectedNode}>打开原文</ArticleLink>}
                    <button
                      type="button"
                      className="lit-btn lit-btn-sm"
                      onClick={() =>
                        onJumpToSearch(selectedNode.doi || selectedNode.title)
                      }
                    >
                      <Icon name="search" size={12} />
                      检索此文
                    </button>
                  </div>
                </>
              ) : (
                <p className="lit-section-sub">
                  悬停或点击左侧图谱中的任意节点，即可查看作者、发表年份、期刊、DOI 与实时被引频次，并一键推进下一跳引文追踪或打开论文原站。
                </p>
              )}

              {(response.references?.notes?.length ||
                response.citations?.notes?.length) ? (
                <div className="lit-card-subtle" style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  {[
                    ...(response.references?.notes ?? []),
                    ...(response.citations?.notes ?? []),
                  ]
                    .slice(0, 3)
                    .map((n, i) => (
                      <div key={i}>• {scrub(n)}</div>
                    ))}
                </div>
              ) : null}
            </aside>
          </div>

          {/* References & Cited By Lists */}
          <section className="lit-card" aria-label="参考文献与施引文献列表">
            <div className="lit-section-head">
              <div className="lit-mode-pills">
                <button
                  type="button"
                  className="lit-mode-pill"
                  data-active={activeListTab === "references"}
                  onClick={() => setActiveListTab("references")}
                >
                  参考文献 References ({filteredReferences.length})
                </button>
                <button
                  type="button"
                  className="lit-mode-pill"
                  data-active={activeListTab === "citations"}
                  onClick={() => setActiveListTab("citations")}
                >
                  施引文献 Cited By ({filteredCitations.length})
                </button>
              </div>
              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                查询时间：{new Date(response.queriedAt).toLocaleString()}
              </span>
            </div>

            {activeItems.length === 0 ? (
              <div className="lit-empty" style={{ minHeight: 120 }}>
                <p>当前筛选条件下无{activeListTab === "references" ? "参考文献" : "施引文献"}记录。</p>
              </div>
            ) : (
              <div className="lit-table-wrap">
                <table className="lit-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>标题 / 作者 / 来源期刊</th>
                      <th>年份</th>
                      <th>被引</th>
                      <th>数据源</th>
                      <th>联动操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeItems.map((item, idx) => (
                      <tr key={`${item.paperId || item.doi || idx}`}>
                        <td className="lit-mono">
                          {item.number ? `[${item.number}]` : idx + 1}
                        </td>
                        <td>
                          <strong>{scrub(item.title)}</strong>
                          <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                            {item.authors.length > 0
                              ? scrub(item.authors.slice(0, 4).join(", "))
                              : ""}
                            {item.venue ? ` · ${scrub(item.venue)}` : ""}
                            {item.doi ? ` · DOI: ${item.doi}` : ""}
                          </div>
                        </td>
                        <td>{item.year ?? "—"}</td>
                        <td>
                          <span className="lit-badge" data-tone="blue">
                            {item.citationCount}
                          </span>
                        </td>
                        <td>
                          <span className="lit-badge">{item.source}</span>
                        </td>
                        <td>
                          <div className="lit-chip-row">
                            {(item.doi || item.paperId) && (
                              <button
                                type="button"
                                className="lit-btn lit-btn-sm lit-btn-soft"
                                onClick={() => handlePivotToItem(item)}
                              >
                                继续追踪此篇引文
                              </button>
                            )}
                            {item.doi&&<ArticleLink api={api} record={item}>打开原文</ArticleLink>}
                            <button
                              type="button"
                              className="lit-btn lit-btn-sm"
                              onClick={() =>
                                onJumpToSearch(item.doi || item.title)
                              }
                            >
                              检索此文
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
