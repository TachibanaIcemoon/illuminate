import { describe, expect, it } from "vitest";

import {
  graphLabelMetrics,
  placeGraphLabels,
  type GraphRect,
  type ProjectedGraphNode,
} from "./labelLayout";

const intersects = (left: GraphRect, right: GraphRect): boolean =>
  !(
    left.x + left.width <= right.x ||
    right.x + right.width <= left.x ||
    left.y + left.height <= right.y ||
    right.y + right.height <= left.y
  );

describe("placeGraphLabels", () => {
  it("places priority labels without label or node-hit overlap", () => {
    const nodes: ProjectedGraphNode[] = [
      { name: "Selected", x: 180, y: 120, depth: 0, radius: 5, emphasis: "selected" },
      { name: "Neighbor A", x: 260, y: 120, depth: 0.1, radius: 4, emphasis: "neighbor" },
      { name: "Neighbor B", x: 220, y: 190, depth: 0.2, radius: 4, emphasis: "neighbor" },
      { name: "Background", x: 400, y: 250, depth: 0.2, radius: 4, emphasis: "background" },
    ];
    const labels = placeGraphLabels(nodes, { width: 600, height: 360, showAll: false });

    expect(labels.map((label) => label.name)).toContain("Selected");
    expect(labels.map((label) => label.name)).not.toContain("Background");
    labels.forEach((label, index) => {
      for (const other of labels.slice(index + 1)) expect(intersects(label, other)).toBe(false);
      for (const node of nodes) {
        const closestX = Math.min(label.x + label.width, Math.max(label.x, node.x));
        const closestY = Math.min(label.y + label.height, Math.max(label.y, node.y));
        expect(Math.hypot(node.x - closestX, node.y - closestY)).toBeGreaterThanOrEqual(
          graphLabelMetrics.nodeHitRadius,
        );
      }
    });
  });

  it("hides lower-priority labels when space is exhausted", () => {
    const nodes: ProjectedGraphNode[] = Array.from({ length: 40 }, (_, index) => ({
      name: `Dense ${index}`,
      x: 70 + (index % 8) * 22,
      y: 60 + Math.floor(index / 8) * 22,
      depth: 0,
      radius: 4,
      emphasis: index === 0 ? "selected" : "normal",
    }));
    const labels = placeGraphLabels(nodes, { width: 260, height: 190, showAll: true });
    expect(labels.some((label) => label.name === "Dense 0")).toBe(true);
    expect(labels.length).toBeLessThan(nodes.length);
  });

  it("returns no labels for invalid or unusably small viewports", () => {
    const node: ProjectedGraphNode = {
      name: "A",
      x: 10,
      y: 10,
      depth: 0,
      radius: 4,
      emphasis: "selected",
    };
    expect(placeGraphLabels([node], { width: Number.NaN, height: 100, showAll: true })).toEqual([]);
    expect(placeGraphLabels([node], { width: 40, height: 30, showAll: true })).toEqual([]);
  });
});
