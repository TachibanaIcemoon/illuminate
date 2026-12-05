import { describe, expect, it } from "vitest";
import { displayBonds, inferBonds } from "./bonds";
import { parseXyz } from "./parsers";
import type { MoleculeDataset } from "./types";

const water = parseXyz(
  "3\nwater\nO 0 0 0\nH 0.7586 0 0.5043\nH -0.7586 0 0.5043\n",
);

describe("bond inference", () => {
  it("uses the original visual cutoff when display options are supplied", () => {
    const dataset = parseXyz("2\nOH\nO 0 0 0\nH 1.4 0 0\n");
    expect(displayBonds(dataset, 0, { inferBonds: true, bondScale: 1, fallbackCutoff: 2 })).toHaveLength(1);
    expect(displayBonds(dataset, 0, { inferBonds: true, bondScale: .5, fallbackCutoff: 2 })).toHaveLength(0);
  });
  it("honors periodic axes and preserves explicit topology with inference disabled", () => {
    const dataset = parseXyz("2\nCO\nC 0.1 0 0\nO 9.9 0 0\n");
    dataset.frames[0].cell = { origin: [0, 0, 0], a: [10, 0, 0], b: [0, 10, 0], c: [0, 0, 10], periodic: [true, false, false] };
    const options = { inferBonds: true, bondScale: 1, fallbackCutoff: 2 };
    expect(displayBonds(dataset, 0, options)).toHaveLength(1);
    dataset.frames[0].cell.periodic = [false, false, false];
    expect(displayBonds(dataset, 0, options)).toHaveLength(0);
    dataset.bonds = [{ a: 0, b: 1, source: "explicit" }];
    expect(displayBonds(dataset, 0, { ...options, inferBonds: false })).toEqual(dataset.bonds);
  });
  it("uses mass only for a bond hint and leaves unknown element identities unchanged", () => {
    const dataset = parseXyz("2\nHH\nH 0 0 0\nH .7 0 0\n");
    dataset.atoms = dataset.atoms.map(atom => ({ ...atom, element: "X", atomType: "1" }));
    dataset.typeMasses = { "1": 1 };
    expect(displayBonds(dataset, 0, { inferBonds: true, bondScale: 1, fallbackCutoff: 2 })).toHaveLength(0);
    expect(dataset.atoms.map(atom => atom.element)).toEqual(["X", "X"]);
  });
  it("finds both O-H bonds without inventing an H-H bond", () => {
    expect(inferBonds(water.atoms, water.frames[0].positions)).toEqual([
      { a: 0, b: 1, source: "inferred" },
      { a: 0, b: 2, source: "inferred" },
    ]);
  });

  it("rejects coincident atoms and mismatched frame lengths", () => {
    expect(inferBonds(water.atoms, [[0, 0, 0]])).toEqual([]);
    expect(
      inferBonds(
        water.atoms.slice(0, 2),
        [
          [0, 0, 0],
          [0, 0, 0],
        ],
      ),
    ).toEqual([]);
  });

  it("keeps explicit connectivity while deduplicating inferred bonds", () => {
    const dataset: MoleculeDataset = {
      ...water,
      bonds: [{ a: 0, b: 1, source: "explicit" }],
    };
    expect(displayBonds(dataset, 0)).toEqual([
      { a: 0, b: 1, source: "explicit" },
      { a: 0, b: 2, source: "inferred" },
    ]);
  });

  it("recomputes inferred bonds against the selected trajectory frame", () => {
    const dataset: MoleculeDataset = {
      ...water,
      frames: [
        water.frames[0],
        {
          label: "separated",
          positions: [
            [0, 0, 0],
            [10, 0, 0],
            [-10, 0, 0],
          ],
        },
      ],
    };
    expect(displayBonds(dataset, 0)).toHaveLength(2);
    expect(displayBonds(dataset, 1)).toEqual([]);
  });
});
