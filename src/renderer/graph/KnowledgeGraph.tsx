import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import type { Concept } from "../../shared/models";
import { sourcesForConcept, type ConceptSource } from "./conceptSources";
import {
  FlatGraph,
  type FlatGraphHandle,
  type FlatGraphNode,
  type FlatGraphViewState,
} from "./FlatGraph";
import {
  GraphScene,
  type GraphCameraState,
  type GraphSceneNode,
} from "./GraphScene";
import {
  DEFAULT_CORE_LIMIT,
  MAX_GRAPH_NODES,
  buildAdjacency,
  createDeterministicLayout,
  createDeterministicLayout2D,
  filterConcepts,
  generateGraphEdges,
  normalizeConcepts,
} from "./graphData";
import { createGraphPngBlob, downloadGraphPng } from "./graphExport";
import {
  documentGraphTheme,
  resolveGraphTheme,
  type GraphAppearance,
  type GraphTheme,
} from "./graphTheme";
import {
  placeGraphLabels,
  type GraphEmphasis,
  type ProjectedGraphNode,
} from "./labelLayout";
import styles from "./KnowledgeGraph.module.css";

type RawProjection = Omit<ProjectedGraphNode, "emphasis">;
type GraphViewMode = "2d" | "3d";
type ExportState = "idle" | "working" | "error";

export interface KnowledgeGraphProps {
  concepts: readonly Concept[];
  selectedName?: string | null;
  onSelect?: (name: string | null) => void;
  sources?: readonly ConceptSource[];
  onOpenPaper?: (paperID: string) => void;
  /** Identifies a paper-selection scope without coupling the graph to library state. */
  scopeKey?: string;
  className?: string;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(query).matches,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia(query);
    const update = (): void => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);

  return matches;
}

function useHtmlGraphTheme(): GraphTheme | null {
  const readTheme = (): GraphTheme | null =>
    typeof document === "undefined"
      ? null
      : documentGraphTheme(document.documentElement.getAttribute("data-theme"));
  const [theme, setTheme] = useState<GraphTheme | null>(readTheme);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const root = document.documentElement;
    const update = (): void => setTheme(documentGraphTheme(root.getAttribute("data-theme")));
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    update();
    return () => observer.disconnect();
  }, []);

  return theme;
}

function emphasisFor(
  name: string,
  selectedName: string | null,
  hoveredName: string | null,
  adjacency: ReadonlyMap<string, ReadonlySet<string>>,
): GraphEmphasis {
  if (name === selectedName) return "selected";
  if (name === hoveredName) return "hovered";
  const selectedNeighbor = selectedName ? adjacency.get(selectedName)?.has(name) : false;
  const hoveredNeighbor = hoveredName ? adjacency.get(hoveredName)?.has(name) : false;
  if (selectedNeighbor || hoveredNeighbor) return "neighbor";
  return selectedName || hoveredName ? "background" : "normal";
}

export function KnowledgeGraph({
  concepts,
  selectedName,
  onSelect,
  sources,
  onOpenPaper,
  scopeKey,
  className,
}: KnowledgeGraphProps): React.JSX.Element {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<GraphScene | null>(null);
  const cameraStateRef = useRef<GraphCameraState | null>(null);
  const flatGraphRef = useRef<FlatGraphHandle>(null);
  const corePreferenceTouchedRef = useRef(false);
  const [query, setQuery] = useState("");
  const [coreOnly, setCoreOnly] = useState(
    () => normalizeConcepts(concepts).length > MAX_GRAPH_NODES,
  );
  const [coreLimit, setCoreLimit] = useState(DEFAULT_CORE_LIMIT);
  const [showAllLabels, setShowAllLabels] = useState(false);
  const [appearance, setAppearance] = useState<GraphAppearance>("system");
  const [viewMode, setViewMode] = useState<GraphViewMode>("3d");
  const [autoRotate, setAutoRotate] = useState(false);
  const [flatViewState, setFlatViewState] = useState<FlatGraphViewState | null>(null);
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [projectedNodes, setProjectedNodes] = useState<readonly RawProjection[]>([]);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportState>("idle");
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const htmlTheme = useHtmlGraphTheme();
  const theme = resolveGraphTheme(appearance, htmlTheme, systemDark);
  const controlled = selectedName !== undefined;
  const activeSelected = controlled ? (selectedName ?? null) : internalSelected;

  const allConcepts = useMemo(() => normalizeConcepts(concepts), [concepts]);
  useEffect(() => {
    if (corePreferenceTouchedRef.current || allConcepts.length === 0) return;
    setCoreOnly(allConcepts.length > MAX_GRAPH_NODES);
  }, [allConcepts.length, scopeKey]);

  const visibleConcepts = useMemo(
    () =>
      filterConcepts(allConcepts, {
        query,
        coreOnly,
        coreLimit,
        maxNodes: viewMode === "2d" ? Math.max(1, allConcepts.length) : MAX_GRAPH_NODES,
        allowBeyondGraphLimit: viewMode === "2d",
      }),
    [allConcepts, coreLimit, coreOnly, query, viewMode],
  );
  const edges = useMemo(() => generateGraphEdges(visibleConcepts), [visibleConcepts]);
  const adjacency = useMemo(() => buildAdjacency(visibleConcepts, edges), [edges, visibleConcepts]);
  const positions3D = useMemo(
    () =>
      viewMode === "3d"
        ? createDeterministicLayout(visibleConcepts.map((concept) => concept.name), edges)
        : {},
    [edges, viewMode, visibleConcepts],
  );
  const positions2D = useMemo(
    () =>
      viewMode === "2d"
        ? createDeterministicLayout2D(visibleConcepts.map((concept) => concept.name), edges)
        : {},
    [edges, viewMode, visibleConcepts],
  );
  const sceneNodes = useMemo<readonly GraphSceneNode[]>(
    () =>
      viewMode === "3d"
        ? visibleConcepts.map((concept) => ({
            name: concept.name,
            position: positions3D[concept.name] ?? [0, 0, 0],
          }))
        : [],
    [positions3D, viewMode, visibleConcepts],
  );
  const flatNodes = useMemo<readonly FlatGraphNode[]>(
    () =>
      viewMode === "2d"
        ? visibleConcepts.map((concept) => ({
            name: concept.name,
            position: positions2D[concept.name] ?? [0, 0],
          }))
        : [],
    [positions2D, viewMode, visibleConcepts],
  );
  const flatGraphContentSignature = useMemo(
    () => [
      scopeKey ?? "",
      query.trim().toLocaleLowerCase(),
      String(coreOnly),
      String(coreLimit),
      ...allConcepts.map(
        (concept) => `${concept.name}\u0002${(concept.related_concepts ?? []).join("\u0003")}`,
      ),
    ].join("\u0001"),
    [allConcepts, coreLimit, coreOnly, query, scopeKey],
  );
  const visibleSelection = activeSelected && adjacency.has(activeSelected) ? activeSelected : null;
  const visibleHover = hoveredName && adjacency.has(hoveredName) ? hoveredName : null;

  const handleSelect = useCallback(
    (name: string | null): void => {
      setInternalSelected(name);
      onSelect?.(name);
    },
    [onSelect],
  );
  const handleProjection = useCallback((nodes: readonly RawProjection[]): void => {
    setProjectedNodes(nodes);
  }, []);
  const handleFlatViewChange = useCallback((state: FlatGraphViewState): void => {
    setFlatViewState(state);
  }, []);

  useEffect(() => {
    setFlatViewState(null);
    setHoveredName(null);
  }, [flatGraphContentSignature]);

  useEffect(() => {
    setHoveredName(null);
  }, [viewMode]);

  useEffect(() => {
    if (visibleConcepts.length === 0) setProjectedNodes([]);
  }, [visibleConcepts.length]);

  useEffect(() => {
    if (reducedMotion && autoRotate) setAutoRotate(false);
  }, [autoRotate, reducedMotion]);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) {
      setViewport({ width: 0, height: 0 });
      return;
    }
    const updateSize = (): void => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      setViewport((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
      sceneRef.current?.resize();
    };
    updateSize();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateSize);
      return () => window.removeEventListener("resize", updateSize);
    }
    const observer = new ResizeObserver(updateSize);
    observer.observe(host);
    return () => observer.disconnect();
  }, [allConcepts.length === 0]);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (viewMode !== "3d") {
      setSceneError(null);
      return;
    }
    setSceneError(null);
    setProjectedNodes([]);
    if (!host || sceneNodes.length === 0) return;
    let mounted = true;
    let scene: GraphScene | null = null;

    try {
      scene = new GraphScene(
        host,
        sceneNodes,
        edges,
        theme,
        {
          onSelect: handleSelect,
          onHover: setHoveredName,
          onProjection: (nodes) => {
            if (mounted) handleProjection(nodes);
          },
        },
        reducedMotion,
      );
      sceneRef.current = scene;
      if (cameraStateRef.current) scene.restoreCameraState(cameraStateRef.current);
      scene.setAutoRotate(autoRotate);
      scene.setEmphasis(visibleSelection, visibleHover);
      scene.resize();
      setSceneError(null);
    } catch (error) {
      scene?.dispose();
      scene = null;
      setSceneError(error instanceof Error ? error.message : "无法初始化三维视图");
    }

    return () => {
      mounted = false;
      if (scene) cameraStateRef.current = scene.getCameraState();
      scene?.dispose();
      if (sceneRef.current === scene) sceneRef.current = null;
    };
  }, [edges, handleProjection, handleSelect, reducedMotion, sceneNodes, viewMode]);

  useEffect(() => {
    sceneRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    sceneRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  useEffect(() => {
    sceneRef.current?.setEmphasis(visibleSelection, visibleHover);
  }, [viewMode, visibleHover, visibleSelection]);

  useEffect(() => {
    sceneRef.current?.focus(visibleSelection, true);
  }, [adjacency, activeSelected]);

  const emphasizedNodes = useMemo<readonly ProjectedGraphNode[]>(
    () =>
      projectedNodes.map((node) => ({
        ...node,
        emphasis: emphasisFor(node.name, activeSelected, hoveredName, adjacency),
      })),
    [activeSelected, adjacency, hoveredName, projectedNodes],
  );
  const selectedConcept = useMemo(
    () => visibleConcepts.find((concept) => concept.name === activeSelected),
    [activeSelected, visibleConcepts],
  );
  const selectedSources = useMemo(
    () => sourcesForConcept(sources, selectedConcept?.name ?? ""),
    [selectedConcept?.name, sources],
  );
  const selectionCardHeight = selectedSources.length > 0
    ? Math.min(360, 116 + selectedSources.length * 25)
    : 112;
  const dockWidth = viewMode === "2d" ? 424 : 390;
  const labels = useMemo(
    () =>
      placeGraphLabels(emphasizedNodes, {
        width: viewport.width,
        height: viewport.height,
        showAll: showAllLabels,
        reserved: [
          {
            x: Math.max(0, viewport.width / 2 - dockWidth / 2 - 8),
            y: Math.max(0, viewport.height - 66),
            width: Math.min(viewport.width, dockWidth + 16),
            height: 62,
          },
          ...(selectedConcept
            ? [
                {
                  x: Math.max(8, viewport.width - Math.min(304, Math.max(80, viewport.width - 16))),
                  y: 8,
                  width: Math.min(296, Math.max(80, viewport.width - 16)),
                  height: selectionCardHeight,
                },
              ]
            : []),
        ],
      }),
    [dockWidth, emphasizedNodes, selectedConcept, selectionCardHeight, showAllLabels, viewport],
  );

  const handleExport = useCallback(async (): Promise<void> => {
    if (viewport.width <= 0 || viewport.height <= 0 || exportState === "working") return;
    setExportState("working");
    try {
      const blob = await createGraphPngBlob({
        width: viewport.width,
        height: viewport.height,
        theme,
        mode: viewMode,
        scene: sceneRef.current,
        edges,
        nodes: emphasizedNodes,
        labels,
      });
      downloadGraphPng(blob);
      setExportState("idle");
    } catch {
      setExportState("error");
    }
  }, [edges, emphasizedNodes, exportState, labels, theme, viewMode, viewport]);

  const rootClassName = [styles.root, className].filter(Boolean).join(" ");
  const hasSearchResults = visibleConcepts.length > 0;

  if (allConcepts.length === 0) {
    return (
      <section className={rootClassName} data-theme={theme} aria-label="知识网络">
        <div className={styles.emptyState}>
          <div className={styles.emptyGlyph} aria-hidden="true">◇</div>
          <h2>暂无概念</h2>
          <p>完成论文分析后，概念与关联会显示在这里。</p>
        </div>
      </section>
    );
  }

  return (
    <section className={rootClassName} data-theme={theme} aria-label="知识网络">
      <header className={styles.toolbar}>
        <label className={styles.searchField}>
          <span className={styles.visuallyHidden}>搜索概念名称或定义</span>
          <span className={styles.searchIcon} aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="搜索概念"
            autoComplete="off"
          />
        </label>

        <label className={styles.switchLabel}>
          <input
            type="checkbox"
            checked={coreOnly}
            onChange={(event) => {
              corePreferenceTouchedRef.current = true;
              setCoreOnly(event.currentTarget.checked);
            }}
          />
          <span aria-hidden="true" className={styles.switchTrack}><span /></span>
          <span>核心</span>
        </label>

        {coreOnly && !query.trim() ? (
          <label className={styles.limitField}>
            <span className={styles.visuallyHidden}>核心概念数量</span>
            <input
              type="number"
              min={20}
              max={MAX_GRAPH_NODES}
              step={10}
              value={coreLimit}
              onChange={(event) => {
                const value = Number(event.currentTarget.value);
                if (Number.isFinite(value)) {
                  corePreferenceTouchedRef.current = true;
                  setCoreLimit(Math.min(MAX_GRAPH_NODES, Math.max(20, value)));
                }
              }}
            />
          </label>
        ) : null}

        <span className={styles.count} aria-live="polite">
          {visibleConcepts.length} / {allConcepts.length}
        </span>
        {viewMode === "3d" && allConcepts.length > MAX_GRAPH_NODES ? (
          <span className={styles.limitNotice}>3D 最多显示 {MAX_GRAPH_NODES}</span>
        ) : null}

        <span className={styles.toolbarSpacer} />
        <div className={styles.modeSwitch} role="group" aria-label="知识网络视图">
          <button
            type="button"
            aria-pressed={viewMode === "2d"}
            onClick={() => setViewMode("2d")}
          >
            2D
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "3d"}
            onClick={() => setViewMode("3d")}
          >
            3D
          </button>
        </div>
        <label className={styles.appearanceField}>
          <span>外观</span>
          <select
            value={appearance}
            onChange={(event) => setAppearance(event.currentTarget.value as GraphAppearance)}
          >
            <option value="system">自动</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
      </header>

      <div className={styles.stage}>
        <div ref={canvasHostRef} className={styles.canvasHost}>
          {viewMode === "2d" && hasSearchResults ? (
            <FlatGraph
              ref={flatGraphRef}
              width={viewport.width}
              height={viewport.height}
              nodes={flatNodes}
              edges={edges}
              theme={theme}
              selectedName={visibleSelection}
              hoveredName={visibleHover}
              viewState={flatViewState}
              onViewStateChange={handleFlatViewChange}
              onSelect={handleSelect}
              onHover={setHoveredName}
              onProjection={handleProjection}
            />
          ) : null}
        </div>

        {viewport.width > 0 && viewport.height > 0 ? (
          <svg
            className={styles.leaderLayer}
            viewBox={`0 0 ${viewport.width} ${viewport.height}`}
            aria-hidden="true"
          >
            {labels.map((label) => {
              const centerX = label.x + label.width / 2;
              const centerY = label.y + label.height / 2;
              if (Math.hypot(centerX - label.anchorX, centerY - label.anchorY) < 64) return null;
              return (
                <line
                  key={label.name}
                  x1={label.anchorX}
                  y1={label.anchorY}
                  x2={centerX}
                  y2={centerY}
                />
              );
            })}
          </svg>
        ) : null}

        <div className={styles.labelLayer} aria-hidden="true">
          {labels.map((label) => (
            <span
              key={label.name}
              className={`${styles.nodeLabel} ${styles[label.emphasis]}`}
              style={
                {
                  left: label.x,
                  top: label.y,
                  width: label.width,
                  height: label.height,
                } satisfies CSSProperties
              }
              title={label.name}
            >
              {label.name}
            </span>
          ))}
        </div>

        {!hasSearchResults ? (
          <div className={styles.noResults}>
            <strong>没有匹配的概念</strong>
            <button type="button" onClick={() => setQuery("")}>清除搜索</button>
          </div>
        ) : null}

        {sceneError && viewMode === "3d" ? (
          <div className={styles.noResults} role="alert">
            <strong>三维视图不可用</strong>
            <span>{sceneError}</span>
            <button type="button" onClick={() => setViewMode("2d")}>切换到 2D</button>
          </div>
        ) : null}

        {selectedConcept ? (
          <aside className={styles.selectionSummary} aria-live="polite">
            <strong>{selectedConcept.name}</strong>
            <span className={styles.selectionDefinition}>{selectedConcept.definition}</span>
            {selectedSources.length > 0 ? (
              <div className={styles.sourceList} aria-label="概念来源">
                <small>来源论文（{selectedSources.length}）</small>
                {selectedSources.map((source) =>
                  onOpenPaper ? (
                    <button
                      key={source.paperID}
                      type="button"
                      title={source.paperTitle}
                      onClick={() => onOpenPaper(source.paperID)}
                    >
                      {source.paperTitle}
                    </button>
                  ) : (
                    <span key={source.paperID} title={source.paperTitle}>{source.paperTitle}</span>
                  ),
                )}
              </div>
            ) : null}
          </aside>
        ) : null}

        <div className={styles.controlDock}>
          <label className={styles.switchLabel}>
            <input
              type="checkbox"
              checked={showAllLabels}
              onChange={(event) => setShowAllLabels(event.currentTarget.checked)}
            />
            <span aria-hidden="true" className={styles.switchTrack}><span /></span>
            <span>标签</span>
          </label>
          {viewMode === "3d" ? (
            <label
              className={`${styles.switchLabel} ${reducedMotion ? styles.disabledControl : ""}`}
              title={reducedMotion ? "系统已启用减少动态效果" : "缓慢旋转三维网络"}
            >
              <input
                type="checkbox"
                checked={autoRotate}
                disabled={reducedMotion}
                onChange={(event) => setAutoRotate(event.currentTarget.checked)}
              />
              <span aria-hidden="true" className={styles.switchTrack}><span /></span>
              <span>旋转</span>
            </label>
          ) : (
            <div className={styles.zoomControls} role="group" aria-label="二维视图缩放">
              <button type="button" aria-label="缩小" onClick={() => flatGraphRef.current?.zoomBy(1 / 1.2)}>−</button>
              <button type="button" aria-label="放大" onClick={() => flatGraphRef.current?.zoomBy(1.2)}>＋</button>
            </div>
          )}
          <span className={styles.dockDivider} aria-hidden="true" />
          <button
            type="button"
            onClick={() => {
              if (viewMode === "3d") sceneRef.current?.reset(true);
              else flatGraphRef.current?.reset();
            }}
          >
            重置视角
          </button>
          <button
            type="button"
            disabled={exportState === "working" || !hasSearchResults || Boolean(sceneError && viewMode === "3d")}
            onClick={() => { void handleExport(); }}
          >
            {exportState === "working" ? "导出中…" : "导出 PNG"}
          </button>
          {exportState === "error" ? (
            <span className={styles.exportError} role="alert">导出失败</span>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export type { ConceptSource } from "./conceptSources";
export default KnowledgeGraph;
