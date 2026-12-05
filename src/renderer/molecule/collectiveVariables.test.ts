import { describe, expect, it } from "vitest";
import type {
  MoleculeAtom,
  MoleculeCell,
  MoleculeDataset,
  MoleculeFrame,
  Vector3Tuple,
} from "./types";
import {
  CVComputationError,
  computeCVSeries,
  type CVDefinition,
} from "./collectiveVariables";

function atoms(serials: readonly number[], elements?: readonly string[]): MoleculeAtom[] {
  return serials.map((serial, index) => ({
    index,
    serial,
    name: `A${serial}`,
    element: elements?.[index] ?? "C",
  }));
}

function dataset(
  moleculeAtoms: MoleculeAtom[],
  frames: MoleculeFrame[],
  overrides: Partial<MoleculeDataset> = {},
): MoleculeDataset {
  return {
    format: "xyz",
    title: "CV fixture",
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms: moleculeAtoms,
    frames,
    bonds: [],
    ...overrides,
  };
}

function frame(positions: Vector3Tuple[], extras: Partial<MoleculeFrame> = {}): MoleculeFrame {
  return { label: "frame", positions, ...extras };
}

describe("computeCVSeries", () => {
  it("resolves shuffled source serials and carries optional timesteps", () => {
    const source = dataset(
      atoms([30, 10, 20, 40]),
      [
        frame(
          [
            [0, 0, 0],
            [3, 0, 0],
            [0, 4, 0],
            [0, 0, 2],
          ],
          { timestep: 125 },
        ),
      ],
    );
    const definitions: CVDefinition[] = [
      { id: "distance", name: "10 to 20", kind: "distance", atom1: 10, atom2: 20 },
      { id: "angle", name: "right angle", kind: "angle", atom1: 10, atom2: 30, atom3: 20 },
    ];

    const result = computeCVSeries(source, definitions);
    expect(result).toEqual([
      {
        id: "distance",
        name: "10 to 20",
        unit: "Å",
        points: [{ frameIndex: 0, timestep: 125, value: 5 }],
      },
      {
        id: "angle",
        name: "right angle",
        unit: "°",
        points: [{ frameIndex: 0, timestep: 125, value: 90 }],
      },
    ]);
  });

  it("keeps a signed dihedral invariant under translation and proper rotation", () => {
    const source = dataset(
      atoms([4, 2, 9, 1]),
      [
        frame([
          [1, 0, 0],
          [0, 0, 0],
          [0, 1, 0],
          [0, 1, 1],
        ]),
        frame([
          [5, -1, 3],
          [5, -2, 3],
          [4, -2, 3],
          [4, -2, 4],
        ]),
      ],
    );
    const [series] = computeCVSeries(source, [
      {
        id: "torsion",
        name: "torsion",
        kind: "dihedral",
        atom1: 4,
        atom2: 2,
        atom3: 9,
        atom4: 1,
      },
    ]);

    expect(series.unit).toBe("°");
    expect(series.points[0].value).toBeCloseTo(-90, 12);
    expect(series.points[1].value).toBeCloseTo(series.points[0].value, 12);
  });

  it("uses frame elements, fixed cutoff, and per-axis periodic flags for coordination", () => {
    const cell: MoleculeCell = {
      origin: [0, 0, 0],
      a: [10, 0, 0],
      b: [0, 10, 0],
      c: [0, 0, 10],
      periodic: [true, false, false],
    };
    const moleculeAtoms = atoms([100, 7, 55, 9], ["C", "X", "H", "O"]);
    moleculeAtoms[1].atomType = "O";
    const positions: Vector3Tuple[] = [
      [0.2, 0.2, 0],
      [9.8, 0.2, 0],
      [0.2, 9.8, 0],
      [2.2, 0.2, 0],
    ];
    const source = dataset(moleculeAtoms, [
      frame(positions, { cell, elements: ["C", "O", "H", "O"] }),
      frame(positions, { cell, elements: ["C", "H", "O", "O"] }),
    ]);

    const [series] = computeCVSeries(source, [
      {
        id: "coordination",
        name: "oxygen neighbors",
        kind: "coordination",
        atom1: 100,
        cutoff: 2,
        element: " o ",
      },
    ]);

    expect(series.unit).toBe("个");
    expect(series.points.map((point) => point.value)).toEqual([2, 1]);
  });

  it("does not reinterpret force-field atom types as element symbols", () => {
    const moleculeAtoms = atoms([1, 2], ["C", "X"]);
    moleculeAtoms[1].atomType = "O";
    const source = dataset(moleculeAtoms, [frame([[0, 0, 0], [0.5, 0, 0]])]);
    const [series] = computeCVSeries(source, [
      {
        id: "element-only",
        name: "element-only",
        kind: "coordination",
        atom1: 1,
        cutoff: 1,
        element: "O",
      },
    ]);
    expect(series.points[0].value).toBe(0);
  });

  it("uses minimum-image distance for a triclinic cell", () => {
    const cell: MoleculeCell = {
      origin: [0, 0, 0],
      a: [4, 0, 0],
      b: [1, 3, 0],
      c: [0, 0, 5],
    };
    const source = dataset(
      atoms([8, 3]),
      [frame([[0.5, 0.3, 0], [4.5, 2.7, 0]], { cell })],
    );
    const [series] = computeCVSeries(source, [
      { id: "pbc", name: "pbc", kind: "distance", atom1: 8, atom2: 3 },
    ]);
    // Fractional delta is (0.8, 0.8, 0), so the image is (-0.2, -0.2, 0).
    expect(series.points[0].value).toBeCloseTo(Math.hypot(1, 0.6), 12);
  });

  it("reports the dataset length unit", () => {
    const source = dataset(
      atoms([1, 2]),
      [frame([[0, 0, 0], [2, 0, 0]])],
      { unit: "raw", sourceUnit: "nanometer" },
    );
    const [series] = computeCVSeries(source, [
      { id: "raw", name: "raw", kind: "distance", atom1: 1, atom2: 2 },
    ]);
    expect(series.unit).toBe("nm");
  });

  it("supports an already-aborted computation", () => {
    const controller = new AbortController();
    controller.abort();
    const source = dataset(atoms([1, 2]), [frame([[0, 0, 0], [1, 0, 0]])]);
    expect(() =>
      computeCVSeries(
        source,
        [{ id: "distance", name: "distance", kind: "distance", atom1: 1, atom2: 2 }],
        controller.signal,
      ),
    ).toThrow();
  });
});

describe("collective-variable validation", () => {
  it("rejects duplicate source serials before resolving a CV", () => {
    const source = dataset(atoms([4, 4]), [frame([[0, 0, 0], [1, 0, 0]])]);
    expect(() =>
      computeCVSeries(source, [
        { id: "bad", name: "bad", kind: "distance", atom1: 4, atom2: 7 },
      ]),
    ).toThrow(/serial 4 重复/);
  });

  it("rejects repeated and missing atom references", () => {
    const source = dataset(
      atoms([10, 20, 30, 40]),
      [frame([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]])],
    );
    expect(() =>
      computeCVSeries(source, [
        { id: "same", name: "same", kind: "distance", atom1: 10, atom2: 10 },
      ]),
    ).toThrow(/两个不同的原子/);
    expect(() =>
      computeCVSeries(source, [
        { id: "missing", name: "missing", kind: "angle", atom1: 10, atom2: 20, atom3: 999 },
      ]),
    ).toThrow(/找不到原子 serial 999/);
  });

  it("rejects degenerate angle and collinear dihedral geometry", () => {
    const angleSource = dataset(
      atoms([1, 2, 3]),
      [frame([[0, 0, 0], [0, 0, 0], [1, 0, 0]])],
    );
    expect(() =>
      computeCVSeries(angleSource, [
        { id: "angle", name: "angle", kind: "angle", atom1: 1, atom2: 2, atom3: 3 },
      ]),
    ).toThrow(/角度几何退化/);

    const dihedralSource = dataset(
      atoms([1, 2, 3, 4]),
      [frame([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]])],
    );
    expect(() =>
      computeCVSeries(dihedralSource, [
        {
          id: "dihedral",
          name: "dihedral",
          kind: "dihedral",
          atom1: 1,
          atom2: 2,
          atom3: 3,
          atom4: 4,
        },
      ]),
    ).toThrow(/二面角几何共线|二面角几何退化/);
  });

  it("rejects invalid cutoff, absent frames, and mismatched per-frame elements", () => {
    const source = dataset(atoms([1, 2]), [frame([[0, 0, 0], [1, 0, 0]])]);
    expect(() =>
      computeCVSeries(source, [
        { id: "cn", name: "cn", kind: "coordination", atom1: 1, cutoff: 0 },
      ]),
    ).toThrow(/截断距离必须大于 0/);
    expect(() =>
      computeCVSeries({ ...source, frames: [] }, [
        { id: "distance", name: "distance", kind: "distance", atom1: 1, atom2: 2 },
      ]),
    ).toThrow(CVComputationError);
    expect(() =>
      computeCVSeries(
        { ...source, frames: [frame([[0, 0, 0], [1, 0, 0]], { elements: ["C"] })] },
        [{ id: "cn2", name: "cn2", kind: "coordination", atom1: 1, cutoff: 2 }],
      ),
    ).toThrow(/元素列表与原子数量不一致/);
  });
});

