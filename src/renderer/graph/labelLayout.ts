export type GraphEmphasis = "background" | "normal" | "neighbor" | "hovered" | "selected";

export interface ProjectedGraphNode {
  name: string;
  x: number;
  y: number;
  depth: number;
  radius: number;
  component?: number;
  emphasis: GraphEmphasis;
}

export interface GraphRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GraphLabelPlacement extends GraphRect {
  name: string;
  anchorX: number;
  anchorY: number;
  emphasis: GraphEmphasis;
}

export interface LabelLayoutOptions {
  width: number;
  height: number;
  showAll: boolean;
  featured?: ReadonlySet<string>;
  edges?: readonly {source:string; target:string}[];
  reserved?: readonly GraphRect[];
}

const LABEL_HEIGHT = 26;
const LABEL_GAP = 4;
const CANVAS_INSET = 8;
const NODE_HIT_RADIUS = 12;
const MAX_LABEL_WIDTH = 220;

const priority: Record<GraphEmphasis, number> = {
  background: 0,
  normal: 1,
  neighbor: 2,
  hovered: 3,
  selected: 4,
};

function estimateLabelWidth(text: string): number {
  let width = 24;
  for (const character of text) {
    width += /[\u2e80-\u9fff\uf900-\ufaff]/u.test(character) ? 13 : 8;
  }
  return Math.min(MAX_LABEL_WIDTH, Math.max(40, Math.ceil(width)));
}

function intersects(left: GraphRect, right: GraphRect, gap = 0): boolean {
  return !(
    left.x + left.width + gap <= right.x ||
    right.x + right.width + gap <= left.x ||
    left.y + left.height + gap <= right.y ||
    right.y + right.height + gap <= left.y
  );
}

function contains(bounds: GraphRect, rect: GraphRect): boolean {
  return (
    rect.x >= bounds.x &&
    rect.y >= bounds.y &&
    rect.x + rect.width <= bounds.x + bounds.width &&
    rect.y + rect.height <= bounds.y + bounds.height
  );
}

function coversNode(rect: GraphRect, node: ProjectedGraphNode): boolean {
  const closestX = Math.min(rect.x + rect.width, Math.max(rect.x, node.x));
  const closestY = Math.min(rect.y + rect.height, Math.max(rect.y, node.y));
  const clearance = Math.max(NODE_HIT_RADIUS, node.radius + 4);
  return Math.hypot(node.x - closestX, node.y - closestY) < clearance;
}

function crossesLabel(box: GraphRect, from: ProjectedGraphNode, to: ProjectedGraphNode) {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (Math.max(from.x,to.x) < box.x || Math.min(from.x,to.x) > box.x + box.width ||
      Math.max(from.y,to.y) < box.y || Math.min(from.y,to.y) > box.y + box.height) return false;
  const cross = (x:number,y:number) => dx * (y-from.y) - dy * (x-from.x);
  const corners = [cross(box.x,box.y),cross(box.x+box.width,box.y),
    cross(box.x,box.y+box.height),cross(box.x+box.width,box.y+box.height)];
  return Math.min(...corners) <= 0 && Math.max(...corners) >= 0;
}

function candidateFrames(node: ProjectedGraphNode, width: number, height: number): GraphRect[] {
  const clearance = Math.max(NODE_HIT_RADIUS, node.radius + 4) + 6;
  const distances =
    priority[node.emphasis] >= priority.hovered
      ? [0, 14, 32, 56, 84, 116, 160]
      : priority[node.emphasis] >= priority.neighbor
        ? [0, 14, 32, 56, 84, 116]
        : [0, 14, 32, 56, 84];
  const frames: GraphRect[] = [];

  for (const distance of distances) {
    const horizontal = clearance + distance;
    const vertical = clearance + distance;
    frames.push(
      { x: node.x - width / 2, y: node.y - vertical - height, width, height },
      { x: node.x - width / 2, y: node.y + vertical, width, height },
      { x: node.x + horizontal, y: node.y - height / 2, width, height },
      { x: node.x - horizontal - width, y: node.y - height / 2, width, height },
      { x: node.x - width * 0.85, y: node.y - vertical - height, width, height },
      { x: node.x - width * 0.15, y: node.y - vertical - height, width, height },
      { x: node.x - width * 0.85, y: node.y + vertical, width, height },
      { x: node.x - width * 0.15, y: node.y + vertical, width, height },
    );
  }
  return frames;
}

/**
 * Greedy screen-space label placement. High-priority interaction labels are
 * placed first; lower-priority labels are hidden when no readable slot exists.
 */
export function placeGraphLabels(
  nodes: readonly ProjectedGraphNode[],
  options: LabelLayoutOptions,
): GraphLabelPlacement[] {
  if (!Number.isFinite(options.width) || !Number.isFinite(options.height)) return [];
  if (options.width < 64 || options.height < LABEL_HEIGHT + CANVAS_INSET * 2) return [];

  const bounds: GraphRect = {
    x: CANVAS_INSET,
    y: CANVAS_INSET,
    width: options.width - CANVAS_INSET * 2,
    height: options.height - CANVAS_INSET * 2,
  };
  const visibleNodes = nodes.filter(
    (node) =>
      Number.isFinite(node.x) &&
      Number.isFinite(node.y) &&
      Number.isFinite(node.depth) &&
      node.depth >= -1 &&
      node.depth <= 1 &&
      node.x >= -NODE_HIT_RADIUS &&
      node.x <= options.width + NODE_HIT_RADIUS &&
      node.y >= -NODE_HIT_RADIUS &&
      node.y <= options.height + NODE_HIT_RADIUS,
  );
  const candidates = visibleNodes
    .filter((node) => options.showAll || options.featured?.has(node.name) || priority[node.emphasis] >= priority.neighbor)
    .sort((left, right) => priority[right.emphasis] - priority[left.emphasis] || right.radius - left.radius || left.name.localeCompare(right.name));
  // Prefer a free side of the node over writing a label across its connecting line.
  const neighbours = new Map<string, ProjectedGraphNode[]>();
  const byName = new Map(visibleNodes.map(n => [n.name,n]));
  for (const {source, target} of options.edges ?? []) {
    const a = byName.get(source), b = byName.get(target);
    if (!a || !b) continue;
    if (!neighbours.has(source)) neighbours.set(source, []);
    if (!neighbours.has(target)) neighbours.set(target, []);
    neighbours.get(source)!.push(b);
    neighbours.get(target)!.push(a);
  }
  const occupied: GraphRect[] = [...(options.reserved ?? [])];
  const result: GraphLabelPlacement[] = [];

  for (const node of candidates) {
    const width = Math.min(estimateLabelWidth(node.name), bounds.width);
    const candidatesForNode = candidateFrames(node, width, LABEL_HEIGHT);

    // Interactive labels get a final deterministic perimeter search so a
    // selected concept never silently loses its name in a dense graph.
    if (priority[node.emphasis] >= priority.hovered) {
      for (let x = bounds.x; x <= bounds.x + bounds.width - width; x += 24) {
        candidatesForNode.push(
          { x, y: bounds.y, width, height: LABEL_HEIGHT },
          { x, y: bounds.y + bounds.height - LABEL_HEIGHT, width, height: LABEL_HEIGHT },
        );
      }
      for (let y = bounds.y; y <= bounds.y + bounds.height - LABEL_HEIGHT; y += 24) {
        candidatesForNode.push(
          { x: bounds.x, y, width, height: LABEL_HEIGHT },
          { x: bounds.x + bounds.width - width, y, width, height: LABEL_HEIGHT },
        );
      }
      candidatesForNode.sort((left, right) => {
        const leftDistance = Math.hypot(left.x + left.width / 2 - node.x, left.y + left.height / 2 - node.y);
        const rightDistance = Math.hypot(right.x + right.width / 2 - node.x, right.y + right.height / 2 - node.y);
        return leftDistance - rightDistance;
      });
    }

    let frame: GraphRect | undefined;
    let fallback: GraphRect | undefined;
    for (const candidate of candidatesForNode) {
      if (!contains(bounds, candidate) ||
          occupied.some(item => intersects(candidate, item, LABEL_GAP)) ||
          visibleNodes.some(item => coversNode(candidate, item))) continue;
      fallback ??= candidate;
      const separation = Math.hypot(
        Math.max(0, Math.abs(node.x - candidate.x - candidate.width/2) - candidate.width/2),
        Math.max(0, Math.abs(node.y - candidate.y - candidate.height/2) - candidate.height/2),
      );
      if (separation > 46) continue;
      if (!neighbours.get(node.name)?.some(end => crossesLabel(candidate, node, end))) {
        frame = candidate;
        break;
      }
    }
    frame ??= fallback;
    if (!frame) continue;

    occupied.push(frame);
    result.push({
      ...frame,
      name: node.name,
      anchorX: node.x,
      anchorY: node.y,
      emphasis: node.emphasis,
    });
  }

  return result;
}

export const graphLabelMetrics = {
  height: LABEL_HEIGHT,
  gap: LABEL_GAP,
  nodeHitRadius: NODE_HIT_RADIUS,
} as const;
