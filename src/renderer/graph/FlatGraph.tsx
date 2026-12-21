import { shortcutMatches } from "../app/shortcuts";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import type { GraphEdge, GraphPosition2D } from "./graphData";
import { graphInsets, type ConceptMark } from "./graphPresentation";
import { GRAPH_THEME_PALETTES, graphNodeColor, type GraphTheme } from "./graphTheme";
import type { ProjectedGraphNode } from "./labelLayout";
import styles from "./KnowledgeGraph.module.css";

const MIN_SCALE = 0.18;
const MAX_SCALE = 4;

export interface FlatGraphNode {
  name: string;
  position: GraphPosition2D;
  mark?: ConceptMark;
}

export interface FlatGraphViewState {
  scale: number;
  panX: number;
  panY: number;
}

export interface FlatGraphHandle {
  getViewState: () => FlatGraphViewState;
  reset: () => void;
  zoomBy: (factor: number) => void;
}

export interface FlatGraphProps {
  width: number;
  height: number;
  nodes: readonly FlatGraphNode[];
  edges: readonly GraphEdge[];
  theme: GraphTheme;
  selectedName: string | null;
  hoveredName: string | null;
  viewState: FlatGraphViewState | null;
  onViewStateChange: (state: FlatGraphViewState) => void;
  onSelect: (name: string | null) => void;
  onHover: (name: string | null) => void;
  onProjection: (nodes: readonly Omit<ProjectedGraphNode, "emphasis">[]) => void;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function fitFlatGraphView(
  nodes: readonly FlatGraphNode[],
  width: number,
  height: number,
): FlatGraphViewState {
  if (nodes.length === 0 || width <= 0 || height <= 0) return { scale: 1, panX: 0, panY: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    minX = Math.min(minX, node.position[0]);
    maxX = Math.max(maxX, node.position[0]);
    minY = Math.min(minY, node.position[1]);
    maxY = Math.max(maxY, node.position[1]);
  }

  const graphWidth = Math.max(1, maxX - minX);
  const graphHeight = Math.max(1, maxY - minY);
  const padding = graphInsets(width, height);
  const scale = clamp(
    Math.min(
      Math.max(1, width - padding.x * 2) / graphWidth,
      Math.max(1, height - padding.y * 2) / graphHeight,
    ),
    MIN_SCALE,
    MAX_SCALE,
  );
  return {
    scale,
    panX: -((minX + maxX) / 2) * scale,
    panY: -((minY + maxY) / 2) * scale,
  };
}

export const FlatGraph = forwardRef<FlatGraphHandle, FlatGraphProps>(function FlatGraph(
  {
    width,
    height,
    nodes,
    edges,
    theme,
    selectedName,
    hoveredName,
    viewState,
    onViewStateChange,
    onSelect,
    onHover,
    onProjection,
  },
  ref,
) {
  const dragRef = useRef<{
    pointerID: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);
  const palette = GRAPH_THEME_PALETTES[theme];
  const fittedView = useMemo(() => fitFlatGraphView(nodes, width, height), [height, nodes, width]);
  const activeView = viewState ?? fittedView;
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const positions = useMemo(
    () => new Map(nodes.map((node) => [node.name, node.position] as const)),
    [nodes],
  );
  const components = useMemo(() => new Map(nodes.map(node => [node.name, node.mark?.component])), [nodes]);
  const focusNames = useMemo(
    () => [selectedName, hoveredName].filter((name): name is string => Boolean(name)),
    [hoveredName, selectedName],
  );
  const neighbors = useMemo(() => {
    const result = new Set<string>();
    for (const edge of edges) {
      if (focusNames.includes(edge.source)) result.add(edge.target);
      if (focusNames.includes(edge.target)) result.add(edge.source);
    }
    return result;
  }, [edges, focusNames]);

  const projected = useMemo<readonly Omit<ProjectedGraphNode, "emphasis">[]>(
    () =>
      nodes.map((node) => {
        const selected = node.name === selectedName;
        const hovered = node.name === hoveredName;
        return {
          name: node.name,
          x: width / 2 + activeView.panX + node.position[0] * activeView.scale,
          y: height / 2 + activeView.panY + node.position[1] * activeView.scale,
          depth: 0,
          radius: (node.mark?.radius ?? 6.5) * (selected ? 1.36 : hovered ? 1.28 : neighbors.has(node.name) ? 1.1 : 1),
          component: node.mark?.component,
        };
      }),
    [activeView, height, hoveredName, neighbors, nodes, selectedName, width],
  );

  useEffect(() => {
    onProjection(projected);
  }, [onProjection, projected]);

  useEffect(() => {
    if (!viewState && width > 0 && height > 0) onViewStateChange(fittedView);
  }, [fittedView, height, onViewStateChange, viewState, width]);

  const commitView = (state: FlatGraphViewState): void => {
    activeViewRef.current = state;
    onViewStateChange(state);
  };

  const updateScale = (factor: number, anchorX = width / 2, anchorY = height / 2): void => {
    const currentView = activeViewRef.current;
    const nextScale = clamp(currentView.scale * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(nextScale - currentView.scale) < 0.0001) return;
    const worldX = (anchorX - width / 2 - currentView.panX) / currentView.scale;
    const worldY = (anchorY - height / 2 - currentView.panY) / currentView.scale;
    commitView({
      scale: nextScale,
      panX: anchorX - width / 2 - worldX * nextScale,
      panY: anchorY - height / 2 - worldY * nextScale,
    });
  };

  useImperativeHandle(
    ref,
    () => ({
      getViewState: () => activeView,
      reset: () => commitView(fittedView),
      zoomBy: (factor: number) => updateScale(factor),
    }),
    [activeView, fittedView, onViewStateChange, updateScale],
  );

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerID: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerID !== event.pointerId) return;
    const deltaX = event.clientX - drag.lastX;
    const deltaY = event.clientY - drag.lastY;
    if (Math.hypot(deltaX, deltaY) > 0.5) drag.moved = true;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    const currentView = activeViewRef.current;
    commitView({
      ...currentView,
      panX: currentView.panX + deltaX,
      panY: currentView.panY + deltaY,
    });
  };

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag && !drag.moved) onSelect(null);
  };

  const handleWheel = (event: ReactWheelEvent<SVGSVGElement>): void => {
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    updateScale(Math.exp(-event.deltaY * 0.0012), event.clientX - bounds.left, event.clientY - bounds.top);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>): void => {
    const offset = event.shiftKey ? 64 : 28;
    const next = { ...activeViewRef.current };
    if (shortcutMatches("graphLeft",event.nativeEvent)) next.panX += offset;
    else if (shortcutMatches("graphRight",event.nativeEvent)) next.panX -= offset;
    else if (shortcutMatches("graphUp",event.nativeEvent)) next.panY += offset;
    else if (shortcutMatches("graphDown",event.nativeEvent)) next.panY -= offset;
    else if (shortcutMatches("graphIn",event.nativeEvent)) {
      event.preventDefault();
      return updateScale(1.2);
    } else if (shortcutMatches("graphOut",event.nativeEvent)) {
      event.preventDefault();
      return updateScale(1 / 1.2);
    } else if (shortcutMatches("graphReset",event.nativeEvent)) {
      event.preventDefault();
      return commitView(fittedView);
    }
    else return;
    event.preventDefault();
    commitView(next);
  };

  const transform = `translate(${width / 2 + activeView.panX} ${height / 2 + activeView.panY}) scale(${activeView.scale})`;
  const hasFocus = focusNames.length > 0;

  return (
    <svg
      className={styles.flatGraph}
      viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
      role="img"
      aria-label="二维知识网络；拖动平移，滚轮缩放"
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => { dragRef.current = null; }}
      onPointerLeave={() => onHover(null)}
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
    >
      <g transform={transform}>
        {edges.map((edge) => {
          const source = positions.get(edge.source);
          const target = positions.get(edge.target);
          if (!source || !target) return null;
          const active = focusNames.includes(edge.source) || focusNames.includes(edge.target);
          return (
            <line
              key={`${edge.source}\u0000${edge.target}`}
              className={styles.flatEdge}
              x1={source[0]}
              y1={source[1]}
              x2={target[0]}
              y2={target[1]}
              stroke={active ? palette.selection : hasFocus ? palette.edgeMuted : graphNodeColor(edge.source, theme, components.get(edge.source))}
              opacity={active ? .92 : hasFocus ? .42 : .46}
            />
          );
        })}
        {nodes.map((node, index) => {
          const selected = node.name === selectedName;
          const hovered = node.name === hoveredName;
          const neighbor = neighbors.has(node.name);
          const radius = projected[index].radius;
          const color = selected || hovered ? palette.selection : graphNodeColor(node.name, theme, node.mark?.component);
          const opacity = selected || hovered ? 1 : neighbor ? 0.96 : hasFocus ? 0.42 : 0.94;
          return (
            <g
              key={node.name}
              className={styles.flatNode}
              transform={`translate(${node.position[0]} ${node.position[1]})`}
              role="button"
              aria-label={`选择概念 ${node.name}`}
              tabIndex={0}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onSelect(node.name);
              }}
              onPointerEnter={() => onHover(node.name)}
              onPointerLeave={() => onHover(null)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(node.name);
                }
              }}
            >
              <circle r={(radius * 1.65) / activeView.scale} fill={color} opacity={opacity * .12} />
              <circle
                r={radius / activeView.scale}
                fill={color}
                stroke={selected || hovered ? palette.selection : palette.outline}
                strokeWidth={selected || hovered ? 2.5 : 2}
                opacity={opacity}
                vectorEffect="non-scaling-stroke"
              />
              <circle
                className={styles.flatHitTarget}
                r={Math.max(12, radius + 3) / activeView.scale}
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
});

FlatGraph.displayName = "FlatGraph";
