import { describe, expect, it } from "vitest";
import { readMoleculeFiles } from "./moleculeFiles";
import { parseXyz } from "./parsers";

const data = [
  "two atoms",
  "2 atoms",
  "1 bonds",
  "2 atom types",
  "0 5 xlo xhi",
  "0 5 ylo yhi",
  "0 5 zlo zhi",
  "",
  "Masses",
  "1 12.01",
  "2 15.99",
  "",
  "Atoms # atomic",
  "20 2 1 0 0",
  "10 1 0 0 0",
  "",
  "Bonds",
  "1 1 10 20",
  "",
].join("\n");

function dump(step: number): string {
  return [
    "ITEM: TIMESTEP",
    String(step),
    "ITEM: NUMBER OF ATOMS",
    "2",
    "ITEM: BOX BOUNDS pp pp pp",
    "0 5",
    "0 5",
    "0 5",
    "ITEM: ATOMS id type x y z",
    "20 2 " + (1 + step / 10) + " 0 0",
    "10 1 0 0 0",
    "",
  ].join("\n");
}

function arc(distance: number, { cell = true, bonds = true, secondElement = "O" } = {}): string {
  return ["2 Tinker trajectory", ...(cell ? ["10 11 12 90 90 60"] : []),
    `20 ${secondElement} ${distance} 0 0 2${bonds ? " 10" : ""}`,
    `10 C 0 0 0 1${bonds ? " 20" : ""}`, ""].join("\n");
}

const pairedPSF = ["PSF", "2 !NATOM", "1 SEG 1 LIG C1 CT 0 12.01", "2 SEG 1 LIG O1 OT 0 15.99", "1 !NBOND", "1 2", ""].join("\n");

describe("complete molecule file import", () => {
  it("pairs an unordered LAMMPS data+dump selection without merging another batch", async () => {
    const dataset = await readMoleculeFiles(
      [
        { name: "run10.dump", blob: new Blob([dump(10)]) },
        { name: "input.lammps-data", blob: new Blob([data]) },
        { name: "run2.dump", blob: new Blob([dump(2)]) },
      ],
      { units: "angstrom", elementMapping: "1=C,2=O" },
    );
    expect(dataset.format).toBe("lammps-dump");
    expect(dataset.sourceFiles).toEqual([
      "input.lammps-data",
      "run2.dump",
      "run10.dump",
    ]);
    expect(dataset.sourceFormats).toEqual([
      "lammps-data",
      "lammps-dump",
      "lammps-dump",
    ]);
    expect(dataset.frames.map((frame) => frame.timestep)).toEqual([2, 10]);
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    expect(dataset.bonds).toEqual([{ a: 0, b: 1, source: "explicit" }]);
  });

  it("rejects mixed trajectory families and more than one structure source", async () => {
    await expect(
      readMoleculeFiles([
        { name: "top.psf", blob: new Blob([""]) },
        { name: "a.dcd", blob: new Blob([""]) },
        { name: "a.dump", blob: new Blob([""]) },
      ]),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
    await expect(
      readMoleculeFiles([
        { name: "a.xyz", blob: new Blob(["1\na\nC 0 0 0\n"]) },
        { name: "b.pdb", blob: new Blob([""]) },
      ]),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
  });

  it("requires coordinates when a PSF topology is imported alone", async () => {
    const psf = [
      "PSF",
      "1 !NATOM",
      "1 SEG 1 LIG C1 C 0 12.01",
      "0 !NBOND",
    ].join("\n");
    await expect(
      readMoleculeFiles([{ name: "only.psf", blob: new Blob([psf]) }]),
    ).rejects.toMatchObject({ code: "INCOMPLETE_RECORD" });
  });

  it("merges multiple ARC sources in natural filename order and preserves actual cells/coordinates", async () => {
    const dataset = await readMoleculeFiles([
      { name: "run10.arc", blob: new Blob([arc(1.8)]) },
      { name: "run2.arc", blob: new Blob([arc(1.2)]) },
    ]);
    expect(dataset.format).toBe("arc");
    expect(dataset.sourceFiles).toEqual(["run2.arc", "run10.arc"]);
    expect(dataset.sourceFormats).toEqual(["arc", "arc"]);
    expect(dataset.frames.map((frame) => frame.positions[1][0])).toEqual([1.2, 1.8]);
    expect(dataset.frames.map((frame) => frame.label)).toEqual(["run2.arc · Frame 1", "run10.arc · Frame 1"]);
    expect(dataset.frames[1].cell?.b[0]).toBeCloseTo(5.5, 10);
    expect(dataset.atoms.map((atom) => atom.serial)).toEqual([10, 20]);
    expect(dataset.bonds).toEqual([{ a: 0, b: 1, source: "explicit" }]);
  });

  it("binds ARC to PSF stable atom IDs and retains PSF topology across multiple files", async () => {
    const dataset = await readMoleculeFiles([
      { name: "part10.arc", blob: new Blob([arc(1.8, { bonds: false })]) },
      { name: "top.psf", blob: new Blob([pairedPSF]) },
      { name: "part2.arc", blob: new Blob([arc(1.2, { bonds: false })]) },
    ]);
    expect(dataset.sourceFiles).toEqual(["top.psf", "part2.arc", "part10.arc"]);
    expect(dataset.atoms.map((atom) => [atom.serial, atom.name, atom.element])).toEqual([[1, "C1", "C"], [2, "O1", "O"]]);
    expect(dataset.frames.map((frame) => frame.positions[1][0])).toEqual([1.2, 1.8]);
    expect(dataset.bonds).toEqual([{ a: 0, b: 1, source: "explicit" }]);
  });

  it("accepts PSF plus one coordinate structure, using ARC's Å values without a second scaling", async () => {
    const dataset = await readMoleculeFiles([
      { name: "trajectory.arc", blob: new Blob([arc(1.25, { bonds: false })]) },
      { name: "initial.xyz", blob: new Blob(["2\ncoordinates units=nm\nC 0 0 0\nO 0.2 0 0\n"]) },
      { name: "top.psf", blob: new Blob([pairedPSF]) },
    ]);
    expect(dataset.sourceFiles).toEqual(["top.psf", "initial.xyz", "trajectory.arc"]);
    expect(dataset.unit).toBe("angstrom");
    expect(dataset.sourceUnit).toBe("angstrom");
    expect(dataset.frames).toHaveLength(1);
    expect(dataset.frames[0].positions[1][0]).toBe(1.25);
    expect(dataset.atoms.map((atom) => atom.serial)).toEqual([1, 2]);
    expect(dataset.bonds).toEqual([{ a: 0, b: 1, source: "explicit" }]);
  });

  it("can re-read an existing ARC source group plus appended ARC files", async () => {
    const existing = [{ name: "initial.xyz", blob: new Blob(["2\nstructure\nC 0 0 0\nO 1 0 0\n"]) },
      { name: "run1.arc", blob: new Blob([arc(1.1)]) }];
    const dataset = await readMoleculeFiles([...existing, { name: "run2.arc", blob: new Blob([arc(1.3)]) }]);
    expect(dataset.frames.map((frame) => frame.positions[1][0])).toEqual([1.1, 1.3]);
    expect(dataset.sourceFiles).toEqual(["initial.xyz", "run1.arc", "run2.arc"]);
  });

  it("rejects ARC mixed with DCD/dump before parsing and incompatible ARC atom/topology/cell groups", async () => {
    for (const filename of ["other.dcd", "other.dump"]) await expect(readMoleculeFiles([
      { name: "run.arc", blob: new Blob([arc(1.2)]) }, { name: filename, blob: new Blob([""]) },
    ])).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
    for (const incompatible of [arc(1.3, { secondElement: "N" }), arc(1.3, { bonds: false }), arc(1.3, { cell: false })]) {
      await expect(readMoleculeFiles([
        { name: "run1.arc", blob: new Blob([arc(1.2)]) }, { name: "run2.arc", blob: new Blob([incompatible]) },
      ])).rejects.toMatchObject({ code: "INCONSISTENT_FRAMES" });
    }
  });
});

describe("XYZ unit-preserving round trip input", () => {
  it.each([
    ["raw", "raw", "unspecified"],
    ["reduced", "reduced", "reduced"],
  ] as const)("accepts units=%s and the LAMMPS unknown-element placeholder", (hint, unit, sourceUnit) => {
    const dataset = parseXyz("1\nexport units=" + hint + "\nX 1.25 2.5 3.75\n");
    expect(dataset.unit).toBe(unit);
    expect(dataset.sourceUnit).toBe(sourceUnit);
    expect(dataset.atoms[0].element).toBe("X");
    expect(dataset.frames[0].positions[0]).toEqual([1.25, 2.5, 3.75]);
  });
});
