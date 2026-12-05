import { describe, expect, it } from "vitest";

import type { CVDefinition } from "./collectiveVariables";
import {
  buildMoleculeContext,
  cvDefinitionFromToolArguments,
  parseLocalWorkspaceCommand,
  parseMoleculeAssistantResponse,
  resolveLocalCVRequest,
} from "./molecularAssistant";
import type { MoleculeDataset } from "./types";

function dataset(elements = ["C", "O"]): MoleculeDataset {
  return {
    format: "xyz",
    title: "trajectory",
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms: elements.map((element, index) => ({
      index,
      serial: index + 10,
      name: `${element}${index + 1}`,
      element,
    })),
    frames: [
      {
        label: "start",
        timestep: 0,
        positions: elements.map((_, index) => [index * 1.2, 0, 0] as const),
      },
      {
        label: "end",
        timestep: 50,
        positions: elements.map((_, index) => [index * 1.5, 0, 0] as const),
      },
    ],
    bonds: [],
  };
}

describe("molecular assistant routing", () => {
  it("resolves dCO to a deterministic local distance CV when C and O are unique", () => {
    const result = resolveLocalCVRequest(
      "生成 dCO 随时间变化曲线",
      dataset(),
      [],
      [],
    );

    expect(result.kind).toBe("ready");
    if (result.kind !== "ready") return;
    expect(result.definition).toMatchObject({
      kind: "distance",
      atom1: 10,
      atom2: 11,
    });
    expect(result.definition.name).toContain("dCO");
  });

  it("requires disambiguation when an element label matches multiple atoms", () => {
    const result = resolveLocalCVRequest(
      "生成 dCO 随时间变化曲线",
      dataset(["C", "C", "O"]),
      [],
      [],
    );

    expect(result).toMatchObject({ kind: "clarify" });
  });

  it("uses the selected pair before attempting an element-name guess", () => {
    const result = resolveLocalCVRequest(
      "生成 dCO 随时间变化曲线",
      dataset(["C", "C", "O"]),
      [11, 12],
      [],
    );

    expect(result.kind).toBe("ready");
    if (result.kind === "ready") {
      expect(result.definition).toMatchObject({
        kind: "distance",
        atom1: 11,
        atom2: 12,
      });
    }
  });

  it("reuses a named CV instead of silently creating a second definition", () => {
    const existing: CVDefinition = {
      id: "cv-dco",
      name: "dCO",
      kind: "distance",
      atom1: 10,
      atom2: 11,
    };
    const result = resolveLocalCVRequest(
      "画 dCO 曲线",
      dataset(),
      [],
      [existing],
    );

    expect(result).toEqual({
      kind: "ready",
      definition: existing,
      existingID: "cv-dco",
    });
  });

  it("validates model compute_cv arguments against real atom serials", () => {
    expect(
      cvDefinitionFromToolArguments(
        { kind: "distance", atom1: 10, atom2: 999 },
        dataset(),
        [],
      ),
    ).toMatchObject({ error: expect.stringContaining("有效") });
  });

  it("keeps workspace mutation commands available without an AI connection", () => {
    expect(parseLocalWorkspaceCommand("/帧 25")).toEqual({
      kind: "tool",
      call: { tool: "set_frame", arguments: { frame: 25 } },
    });
    expect(parseLocalWorkspaceCommand("/选择 10 11")).toEqual({
      kind: "tool",
      call: { tool: "select_atoms", arguments: { serials: [10, 11] } },
    });
    expect(parseLocalWorkspaceCommand("/着色 类型")).toEqual({
      kind: "tool",
      call: { tool: "set_coloring", arguments: { coloring: "type" } },
    });
  });

  it("validates grouped RATIONAL requests without changing legacy cutoff coordination", () => {
    expect(
      cvDefinitionFromToolArguments(
        {
          kind: "coordination",
          groupA: "10",
          groupB: "11",
          r0: 2.5,
          nn: 6,
          mm: 0,
        },
        dataset(),
        [],
      ).definition,
    ).toMatchObject({
      kind: "coordination",
      atom1: 10,
      groupA: "10",
      groupB: "11",
      cutoff: 2.5,
      nn: 6,
      mm: 0,
    });
    expect(
      cvDefinitionFromToolArguments(
        { kind: "coordination", groupA: "999", r0: 2.5 },
        dataset(),
        [],
      ).error,
    ).toContain("999");
    expect(
      cvDefinitionFromToolArguments(
        { kind: "coordination", groupA: "10", r0: 2.5, nn: 6, mm: 3 },
        dataset(),
        [],
      ).error,
    ).toContain("RATIONAL");
    const legacy = cvDefinitionFromToolArguments(
      { kind: "coordination", atom1: 10, cutoff: 3 },
      dataset(),
      [],
    ).definition;
    expect(legacy).toMatchObject({
      kind: "coordination",
      atom1: 10,
      cutoff: 3,
    });
    expect(legacy).not.toHaveProperty("groupA");
  });

  it("parses tool envelopes and sanitizes report charts", () => {
    expect(
      parseMoleculeAssistantResponse(
        '```json\n{"action":"tool","tool":"set_frame","arguments":{"frame":2}}\n```',
      ),
    ).toEqual({
      kind: "tool",
      call: { tool: "set_frame", arguments: { frame: 2 } },
    });

    const report = parseMoleculeAssistantResponse(
      JSON.stringify({
        summary: "local result",
        findings: ["one"],
        chart: {
          title: "dCO",
          x_label: "frame",
          y_label: "Å",
          kind: "line",
          series: [
            {
              name: "dCO",
              points: [
                { x: 1, y: 1.2 },
                { x: "bad", y: 3 },
              ],
            },
          ],
        },
      }),
    );
    expect(report).toMatchObject({
      kind: "report",
      report: { chart: { series: [{ points: [{ x: 1, y: 1.2 }] }] } },
    });
  });

  it("marks missing timestep honestly in the generated context", () => {
    const withoutTime = dataset();
    withoutTime.frames = withoutTime.frames.map(
      ({ timestep: _timestep, ...frame }) => frame,
    );
    const context = buildMoleculeContext(withoutTime, {
      projectTitle: "Example",
      frameIndex: 1,
      selectedSerials: [10, 11],
      metrics: [],
    });

    expect(context).toContain("未提供 timestep 时横轴只能称为帧");
    expect(context).toContain("#10 C");
  });
});
