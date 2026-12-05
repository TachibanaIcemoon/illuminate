import { describe, expect, it } from "vitest";

import {
  normalizeMoleculePlot,
  plotToCsv,
  plotToMarkdown,
  plotToSvg,
  type MoleculePlot,
} from "./plotExports";

const plot: MoleculePlot = {
  title: "C–O <distance>",
  xLabel: "frame",
  yLabel: "Å",
  kind: "line",
  series: [
    { name: "d(C,O)", points: [{ x: 1, y: 1.25 }, { x: 2, y: 1.5 }] },
    { name: "quoted, value", points: [{ x: 1, y: 2 }] },
  ],
};

describe("molecule plot exports", () => {
  it("uses the same finite local values in CSV and Markdown", () => {
    const csv = plotToCsv(plot);
    const markdown = plotToMarkdown(plot, { heading: "Project A" });

    expect(csv).toContain('"d(C,O)",1,1.25');
    expect(csv).toContain('"quoted, value",1,2');
    expect(markdown).toContain("| d(C,O) | 2 | 1.5 |");
    expect(markdown).toContain("横轴：frame　纵轴：Å");
  });

  it("escapes text embedded in the standalone SVG", () => {
    const svg = plotToSvg(plot, 640, 360);

    expect(svg).toContain("C–O &lt;distance&gt;");
    expect(svg).not.toContain("C–O <distance>");
    expect(svg).toContain("d(C,O)");
    expect(svg).toContain("viewBox=\"0 0 640 360\"");
  });

  it("normalizes model aliases and removes non-finite or malformed points", () => {
    const normalized = normalizeMoleculePlot({
      title: "Result",
      x_label: "time",
      y_label: "distance",
      kind: "unsupported",
      series: [{
        name: "dCO",
        points: [{ x: 0, y: 1.2 }, { x: "bad", y: 5 }, { x: 2, y: Number.NaN }],
      }],
    });

    expect(normalized).toEqual({
      title: "Result",
      xLabel: "time",
      yLabel: "distance",
      kind: "line",
      series: [{ name: "dCO", points: [{ x: 0, y: 1.2 }] }],
    });
  });
});
