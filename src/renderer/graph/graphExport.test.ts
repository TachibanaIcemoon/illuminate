import { afterEach, describe, expect, it, vi } from "vitest";

import type { GraphScene } from "./GraphScene";
import { createGraphPngBlob } from "./graphExport";

function canvasHarness() {
  const context = {
    scale: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    drawImage: vi.fn(),
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: BlobCallback) => callback(new Blob(["png"], { type: "image/png" }))),
  };
  vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
  return { canvas, context };
}

afterEach(() => vi.unstubAllGlobals());

describe("createGraphPngBlob", () => {
  it("renders the complete 2D graph and screen-space labels at two times resolution", async () => {
    const { canvas, context } = canvasHarness();
    const blob = await createGraphPngBlob({
      width: 320,
      height: 180,
      pixelRatio: 2,
      theme: "light",
      mode: "2d",
      scene: null,
      edges: [{ source: "A", target: "B" }],
      nodes: [
        { name: "A", x: 80, y: 90, depth: 0, radius: 7, emphasis: "selected" },
        { name: "B", x: 240, y: 90, depth: 0, radius: 7, emphasis: "neighbor" },
      ],
      labels: [
        {
          name: "A",
          x: 90,
          y: 20,
          width: 44,
          height: 26,
          anchorX: 80,
          anchorY: 90,
          emphasis: "selected",
        },
      ],
    });

    expect(blob.type).toBe("image/png");
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(360);
    expect(context.scale).toHaveBeenCalledWith(2, 2);
    expect(context.arc).toHaveBeenCalledTimes(2);
    expect(context.fillText).toHaveBeenCalledWith("A", 112, 33.5);
  });

  it("copies the current WebGL frame for a 3D export", async () => {
    canvasHarness();
    const copyFrameTo = vi.fn();
    await createGraphPngBlob({
      width: 200,
      height: 120,
      pixelRatio: 1,
      theme: "dark",
      mode: "3d",
      scene: { copyFrameTo } as unknown as GraphScene,
      edges: [],
      nodes: [],
      labels: [],
    });
    expect(copyFrameTo).toHaveBeenCalledOnce();
    expect(copyFrameTo.mock.calls[0]?.slice(1)).toEqual([200, 120]);
  });
});
