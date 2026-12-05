import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  MoleculeAnalysisPanel,
  emptyMoleculeAnalysisState,
  restoreMoleculeAnalysisState,
} from "./MoleculeAnalysisPanel";
import type { MoleculeDataset } from "./types";

const tinyDataset: MoleculeDataset = {
  format: "xyz",
  title: "CO",
  unit: "angstrom",
  sourceUnit: "angstrom",
  atoms: [
    { index: 0, serial: 1, name: "C", element: "C" },
    { index: 1, serial: 2, name: "O", element: "O" },
  ],
  frames: [{ label: "frame 1", positions: [[0, 0, 0], [1.2, 0, 0]] }],
  bonds: [],
};

describe("molecule analysis state", () => {
  it("returns a fresh empty object for every project", () => {
    const first = emptyMoleculeAnalysisState();
    const second = emptyMoleculeAnalysisState();
    first.messages.push({ id: "message", role: "user", content: "hello" });

    expect(second.messages).toEqual([]);
    expect(first).not.toBe(second);
  });

  it("restores serializable project analysis and drops malformed entries", () => {
    const restored = restoreMoleculeAnalysisState({
      prompt: "draft for this project",
      cvDefinitions: [
        { id: "distance", name: "dCO", kind: "distance", atom1: 1, atom2: 2 },
        { id: "bad", name: "missing atom", kind: "angle", atom1: 1 },
      ],
      cvSeries: [{
        id: "distance",
        name: "dCO",
        unit: "Å",
        points: [{ frameIndex: 0, timestep: 10, value: 1.2 }, { frameIndex: -1, value: 5 }],
      }],
      metrics: [{ frameIndex: 0, label: "start", rmsd: 0, radiusOfGyration: 1.5 }],
      messages: [
        { id: "u", role: "user", content: "plot it" },
        { id: "invalid", role: "tool", content: "hidden" },
      ],
      report: {
        summary: "done",
        findings: ["finite local result"],
        chart: { title: "dCO", x_label: "timestep", y_label: "Å", kind: "line", series: [
          { name: "dCO", points: [{ x: 10, y: 1.2 }] },
        ] },
      },
    });

    expect(restored.prompt).toBe("draft for this project");
    expect(restored.cvDefinitions).toHaveLength(1);
    expect(restored.cvSeries[0].points).toEqual([{ frameIndex: 0, timestep: 10, value: 1.2 }]);
    expect(restored.messages).toEqual([{ id: "u", role: "user", content: "plot it" }]);
    expect(restored.report?.chart?.xLabel).toBe("timestep");
  });

  it("does not retain object data when the persisted value is invalid", () => {
    expect(restoreMoleculeAnalysisState("broken")).toEqual(emptyMoleculeAnalysisState());
  });

  it("renders both externally selected tabs without adding another workspace header", () => {
    const shared = {
      dataset: tinyDataset,
      frameIndex: 0,
      selectedSerials: [1, 2],
      projectTitle: "CO project",
      activeProjectID: "project-co",
      state: emptyMoleculeAnalysisState(),
      onStateChange: () => undefined,
      onFrameChange: () => undefined,
      onSelectAtoms: () => undefined,
    };
    const analysis = renderToStaticMarkup(createElement(MoleculeAnalysisPanel, {
      ...shared,
      analysisIndices: [0],
      tab: "analysis",
    }));
    const assistant = renderToStaticMarkup(createElement(MoleculeAnalysisPanel, { ...shared, tab: "assistant" }));

    expect(analysis).toContain("轨迹统计");
    expect(analysis).toContain("自定义 CV");
    expect(analysis).toContain("使用当前筛选的 1 个原子");
    expect(assistant).toContain("生成 dCO 随时间变化曲线");
    expect(assistant).not.toContain("<h1");
  });
});
