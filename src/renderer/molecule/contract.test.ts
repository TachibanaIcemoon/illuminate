import { describe, expect, it } from "vitest";
import {
  MoleculeScene,
  MoleculeWorkspace,
  InMemoryMoleculeProjectStore,
  distanceBetween,
  formatFromFilename,
  loadMoleculeProject,
  parseMoleculeText,
} from "./index";

describe("molecule module contract", () => {
  it("exposes renderer components and pure parsing helpers from one entry point", () => {
    expect(typeof MoleculeWorkspace).toBe("function");
    expect(typeof MoleculeScene).toBe("function");
    expect(typeof InMemoryMoleculeProjectStore).toBe("function");
    expect(typeof loadMoleculeProject).toBe("function");
    expect(typeof parseMoleculeText).toBe("function");
    expect(formatFromFilename("trajectory.XYZ")).toBe("xyz");
    expect(formatFromFilename("structure.ent")).toBe("pdb");
    expect(formatFromFilename("trajectory.gro")).toBe("gro");
    expect(formatFromFilename("ligand.mol2")).toBe("mol2");
    expect(distanceBetween([0, 0, 0], [1, 2, 2])).toBe(3);
  });
});
