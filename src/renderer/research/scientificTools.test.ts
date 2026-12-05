import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAnalysis } from "../scientific/analysisSettings";
import type { NumericTable } from "../scientific/types";
import { settingsForSpectrum, type Spectrum } from "../spectroscopy/types";
import { executeScientificReadTool } from "./scientificTools";
import type { ResearchToolCall } from "./types";

const records = vi.hoisted(() => new Map<string, unknown[]>());
vi.mock("../workbench/persistence", () => ({
  listDocuments: vi.fn(
    async (namespace: string) => records.get(namespace) ?? [],
  ),
  listProjectAssets: vi.fn(async () => []),
  saveDocument: vi.fn(async () => undefined),
}));

const table: NumericTable = {
  id: "table",
  title: "定量数据",
  format: "CSV",
  columns: ["x", "y"],
  rows: [
    [0, 100],
    [1, 2],
    [2, 4],
    [3, 100],
  ],
  notes: [],
};
const call = (
  tool: string,
  args: Record<string, unknown>,
): ResearchToolCall => ({ action: "tool", tool, arguments: args });
const spectrum: Spectrum = {
  id: "trace",
  title: "透过率",
  kind: "infrared",
  xLabel: "波数",
  yLabel: "% Transmittance",
  points: [
    { x: 1000, y: 100 },
    { x: 1001, y: 100 },
    { x: 1002, y: 50 },
    { x: 1003, y: 100 },
    { x: 1004, y: 100 },
  ],
  sticks: false,
  metadata: {},
  notes: [],
};

beforeEach(() => records.clear());

describe("research calculations follow workspace settings", () => {
  it("uses the saved statistics range and allows an explicit empty range to clear it", async () => {
    records.set("analysis", [
      {
        id: "data",
        title: "数据",
        sourceName: "data.csv",
        tables: [table],
        settings: { ...defaultAnalysis(table), lower: "1", upper: "2" },
      },
    ]);
    const saved = await executeScientificReadTool(
      call("analyze_data", { id: "data" }),
      "p",
    );
    expect(saved).toContain("n=2");
    expect(saved).toContain("均值3");
    const full = await executeScientificReadTool(
      call("analyze_data", { id: "data", lower: "", upper: "" }),
      "p",
    );
    expect(full).toContain("n=4");
    expect(full).toContain("均值51.5");
  });
  it("retains saved density and uses the same default distribution column as the workspace", async () => {
    records.set("analysis", [
      {
        id: "data",
        sourceName: "data.csv",
        tables: [table],
        settings: { ...defaultAnalysis(table), density: true, bins: 2 },
      },
    ]);
    expect(
      await executeScientificReadTool(
        call("analyze_data", { id: "data", mode: "distribution" }),
        "p",
      ),
    ).toContain('"density": true');
    expect(
      await executeScientificReadTool(
        call("analyze_data", {
          id: "data",
          mode: "distribution",
          density: false,
        }),
        "p",
      ),
    ).toContain('"density": false');
    const threeColumns: NumericTable = {
      ...table,
      columns: ["x", "primary", "third"],
      rows: [
        [0, 1, 20],
        [1, 2, 30],
      ],
    };
    records.set("analysis", [
      { id: "fresh", sourceName: "fresh.csv", tables: [threeColumns] },
    ]);
    expect(
      await executeScientificReadTool(
        call("analyze_data", { id: "fresh", mode: "distribution" }),
        "p",
      ),
    ).toContain('"column": "primary"');
  });
  it("detects the SPA transmittance minimum before settings are saved, and honors a saved override", async () => {
    records.set("spectroscopy", [
      {
        id: "spectrum",
        sourceName: "sample.spa",
        spectra: [spectrum],
        spectrumIndex: 0,
        settings: {},
      },
    ]);
    expect(
      await executeScientificReadTool(
        call("analyze_spectrum", { id: "spectrum" }),
        "p",
      ),
    ).toContain("1个局部峰");
    records.set("spectroscopy", [
      {
        id: "spectrum",
        sourceName: "sample.spa",
        spectra: [spectrum],
        spectrumIndex: 0,
        settings: {
          trace: { ...settingsForSpectrum(spectrum), minima: false },
        },
      },
    ]);
    expect(
      await executeScientificReadTool(
        call("analyze_spectrum", { id: "spectrum" }),
        "p",
      ),
    ).toContain("0个局部峰");
  });
});
