import { describe, expect, it } from "vitest";
import type { MoleculeProjectFolder } from "./projectStore";
import type { MoleculeDataset } from "./types";
import {
  MAX_MOLECULE_PROJECT_BYTES,
  hasFolderNameConflict,
  moleculeProjectByteLength,
  stateAfterMoleculeAppend,
  suggestedMoleculeProjectTitle,
  uniqueMoleculeProjectTitle,
  validateMoleculeProjectByteLength,
} from "./useMoleculeProjects";

function dataset(title: string): MoleculeDataset {
  return {
    format: "xyz",
    title,
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms: [{ index: 0, serial: 1, name: "H", element: "H" }],
    frames: [{ label: "frame 1", positions: [[0, 0, 0]] }],
    bonds: [],
  };
}

describe("molecule project hook helpers", () => {
  it("uses a useful filename title when the parser title is generic", () => {
    expect(suggestedMoleculeProjectTitle(dataset("XYZ structure"), "water run.xyz")).toBe(
      "water-run",
    );
    expect(suggestedMoleculeProjectTitle(dataset("Production 300 K"), "run.xyz")).toBe(
      "Production 300 K",
    );
    expect(suggestedMoleculeProjectTitle(dataset("(written by ASE)"), "input.lammps-data")).toBe(
      "input",
    );
  });

  it("adds a stable suffix when imported batches have the same suggested title", () => {
    expect(uniqueMoleculeProjectTitle("input", [{ title: "input" }])).toBe("input (2)");
    expect(uniqueMoleculeProjectTitle("input", [
      { title: "INPUT" },
      { title: "input (2)" },
    ])).toBe("input (3)");
  });

  it("retains project choices after append while clearing results derived from old frames", () => {
    const before = {
      frameIndex: 99,
      fps: 30,
      selectedSerials: [85, 87],
      display: { filter: "heavy", typeMapping: "1=H,2=C" },
      tab: "assistant",
      analysis: {
        cvDefinitions: [{ id: "dco", kind: "distance", atom1: 85, atom2: 87 }],
        cvSeries: [{ id: "dco", points: [{ frameIndex: 0, value: 1.2 }] }],
        metrics: [{ frameIndex: 0, rmsd: 0 }],
        messages: [{ id: "m1", role: "user", content: "keep me" }],
        report: { summary: "old frames" },
        prompt: "draft",
      },
    };

    const after = stateAfterMoleculeAppend(before, 20);
    expect(after).toEqual({
      ...before,
      frameIndex: 19,
      analysis: {
        ...before.analysis,
        cvSeries: [],
        metrics: [],
        report: undefined,
      },
    });
    expect(before.analysis.cvSeries).toHaveLength(1);
  });

  it("excludes streamable trajectories from the memory budget", () => {
    expect(() => validateMoleculeProjectByteLength(
      ["run.dump", "traj.lammpstrj", "run.xyz", "run.dcd"].map(name =>
        ({ name, size: MAX_MOLECULE_PROJECT_BYTES + 1 })),
    )).not.toThrow();
  });

  it("applies the memory budget to sources that require full buffering", () => {
    const realFixtureSizes = [{ size: 7_371 }, { size: 209_462_997 }];
    expect(moleculeProjectByteLength(realFixtureSizes)).toBe(209_470_368);
    expect(() => validateMoleculeProjectByteLength(realFixtureSizes)).not.toThrow();
    expect(() =>
      validateMoleculeProjectByteLength([
        { size: MAX_MOLECULE_PROJECT_BYTES },
        { size: 1 },
      ]),
    ).toThrow("超过 4 GB");
  });

  it("checks folder names case-insensitively while excluding the folder being renamed", () => {
    const folders: MoleculeProjectFolder[] = [
      { id: "a", name: "Dynamics", createdAt: 1 },
      { id: "b", name: "Structures", createdAt: 2 },
    ];
    expect(hasFolderNameConflict(folders, " dynamics ")).toBe(true);
    expect(hasFolderNameConflict(folders, "DYNAMICS", "a")).toBe(false);
    expect(hasFolderNameConflict(folders, "structures", "a")).toBe(true);
  });
});
