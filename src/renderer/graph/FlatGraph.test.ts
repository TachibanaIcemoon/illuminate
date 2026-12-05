import { describe, expect, it } from "vitest";

import { fitFlatGraphView, type FlatGraphNode } from "./FlatGraph";

describe("fitFlatGraphView", () => {
  it("centres a layout and keeps every node within the padded viewport", () => {
    const nodes: FlatGraphNode[] = [
      { name: "left", position: [-200, -100] },
      { name: "right", position: [300, 150] },
    ];
    const view = fitFlatGraphView(nodes, 900, 600);
    const screenPoints = nodes.map((node) => ({
      x: 450 + view.panX + node.position[0] * view.scale,
      y: 300 + view.panY + node.position[1] * view.scale,
    }));

    expect(screenPoints[0].x).toBeGreaterThanOrEqual(75);
    expect(screenPoints[1].x).toBeLessThanOrEqual(825);
    expect(screenPoints[0].y).toBeGreaterThanOrEqual(75);
    expect(screenPoints[1].y).toBeLessThanOrEqual(525);
    expect((screenPoints[0].x + screenPoints[1].x) / 2).toBeCloseTo(450);
    expect((screenPoints[0].y + screenPoints[1].y) / 2).toBeCloseTo(300);
  });

  it("returns a finite default for empty or hidden viewports", () => {
    expect(fitFlatGraphView([], 0, 0)).toEqual({ scale: 1, panX: 0, panY: 0 });
  });
});
