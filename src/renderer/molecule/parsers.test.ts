import { describe, expect, it } from "vitest";
import { formatFromFilename, parseGro, parseMol2, parseMoleculeText, parsePdb, parseXyz } from "./parsers";
import { MoleculeParseError, type MoleculeErrorCode } from "./types";

const waterXyz = [
  "3",
  "water units=angstrom",
  "O 0 0 0",
  "H 0.7586 0 0.5043",
  "H -0.7586 0 0.5043",
  "3",
  "frame 2 units=angstrom",
  "O 0 0 0",
  "H 0.8586 0 0.5043",
  "H -0.8586 0 0.5043",
  "",
].join("\n");

function pdbAtom(
  record: "ATOM" | "HETATM",
  serial: number,
  atomName: string,
  residue: string,
  chain: string,
  residueNumber: number,
  x: number,
  y: number,
  z: number,
  element: string,
): string {
  return `${record.padEnd(6)}${serial.toString().padStart(5)} ${atomName.padStart(4)} ${residue
    .padStart(3)} ${chain}${residueNumber.toString().padStart(4)}    ${x
    .toFixed(3)
    .padStart(8)}${y.toFixed(3).padStart(8)}${z.toFixed(3).padStart(8)}  1.00 20.00          ${element.padStart(2)}`;
}

function expectParseCode(action: () => unknown, code: MoleculeErrorCode): void {
  try {
    action();
    expect.fail(`Expected MoleculeParseError with code ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(MoleculeParseError);
    expect((error as MoleculeParseError).code).toBe(code);
  }
}

describe("XYZ parser", () => {
  it("parses a CRLF multi-frame trajectory and preserves atom identity", () => {
    const dataset = parseXyz(waterXyz.replaceAll("\n", "\r\n"));

    expect(dataset.format).toBe("xyz");
    expect(dataset.unit).toBe("angstrom");
    expect(dataset.sourceUnit).toBe("angstrom");
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.frames).toHaveLength(2);
    expect(dataset.frames[1].positions[1][0]).toBeCloseTo(0.8586, 6);
  });

  it("normalizes explicitly declared nanometres to ångström", () => {
    const dataset = parseXyz("1\nunits=nm\nC 0.1 -0.2 0.3\n");

    expect(dataset.sourceUnit).toBe("nanometer");
    expect(dataset.frames[0].positions[0]).toEqual([1, -2, 3]);
  });

  it.each([
    ["changed atom identity", "1\nfirst\nC 0 0 0\n1\nsecond\nO 0 0 0\n", "INCONSISTENT_FRAMES"],
    ["mixed units", "1\nunits=nm\nC 0 0 0\n1\nunits=angstrom\nC 0 0 0\n", "UNSUPPORTED_UNIT"],
    ["non-finite coordinates", "1\nframe\nC NaN 0 0\n", "INVALID_COORDINATE"],
    ["unknown elements", "1\nframe\nQq 0 0 0\n", "INVALID_ATOM"],
    ["truncated frames", "2\nframe\nC 0 0 0\n", "INCOMPLETE_RECORD"],
  ])("rejects %s", (_label, text, code) => {
    expectParseCode(() => parseXyz(text), code as MoleculeErrorCode);
  });
});

describe("PDB parser", () => {
  const firstCarbon = pdbAtom("ATOM", 1, "CA", "ALA", "A", 1, 0, 0, 0, "C");
  const firstNitrogen = pdbAtom("ATOM", 2, "N", "ALA", "A", 1, 1.4, 0, 0, "N");
  const movedCarbon = pdbAtom("ATOM", 1, "CA", "ALA", "A", 1, 0.1, 0, 0, "C");
  const movedNitrogen = pdbAtom("ATOM", 2, "N", "ALA", "A", 1, 1.5, 0, 0, "N");
  const trajectory = [
    "TITLE     alanine fragment",
    "MODEL        1",
    firstCarbon,
    firstNitrogen,
    "ENDMDL",
    "MODEL        2",
    movedCarbon,
    movedNitrogen,
    "ENDMDL",
    "CONECT    1    2",
    "CONECT    2    1",
    "END",
  ].join("\n");

  it("parses MODEL frames, metadata and deduplicated CONECT bonds", () => {
    const dataset = parsePdb(trajectory);

    expect(dataset.title).toBe("alanine fragment");
    expect(dataset.frames).toHaveLength(2);
    expect(dataset.atoms[0]).toMatchObject({
      serial: 1,
      name: "CA",
      element: "C",
      residueName: "ALA",
      chain: "A",
      residueSequence: "1",
      record: "ATOM",
    });
    expect(dataset.frames[1].positions[0][0]).toBeCloseTo(0.1);
    expect(dataset.bonds).toEqual([{ a: 0, b: 1, source: "explicit" }]);
  });

  it("infers a one-letter element from right-aligned atom names", () => {
    const noElementColumn = firstCarbon.slice(0, 76);
    const dataset = parsePdb(`${noElementColumn}\nEND\n`);
    expect(dataset.atoms[0].element).toBe("C");
  });

  it("rejects an atom identity change between MODEL frames", () => {
    const changedNitrogen = pdbAtom("ATOM", 2, "O", "ALA", "A", 1, 1.5, 0, 0, "O");
    const changed = trajectory.replace(movedNitrogen, changedNitrogen);
    expectParseCode(() => parsePdb(changed), "INCONSISTENT_FRAMES");
  });

  it("rejects duplicate serials and dangling CONECT references", () => {
    expectParseCode(() => parsePdb(`${firstCarbon}\n${firstCarbon}\nEND\n`), "INVALID_ATOM");
    expectParseCode(
      () => parsePdb(`${firstCarbon}\nCONECT    1   99\nEND\n`),
      "INVALID_CONNECTIVITY",
    );
  });
});

function groAtom(
  residueNumber: number,
  residue: string,
  atomName: string,
  atomNumber: number,
  x: number,
  y: number,
  z: number,
): string {
  return `${residueNumber.toString().padStart(5)}${residue.padEnd(5)}${atomName.padStart(5)}${atomNumber
    .toString()
    .padStart(5)}${x.toFixed(3).padStart(8)}${y.toFixed(3).padStart(8)}${z
    .toFixed(3)
    .padStart(8)}`;
}

describe("GRO parser", () => {
  const firstFrame = [
    "Water frame 1",
    "3",
    groAtom(1, "SOL", "OW", 1, 0.1, 0.2, 0.3),
    groAtom(1, "SOL", "HW1", 2, 0.176, 0.2, 0.35),
    groAtom(1, "SOL", "HW2", 3, 0.024, 0.2, 0.35),
    "1.0 1.0 1.0",
  ];

  it("converts nm to Å and supports consistent multi-frame trajectories", () => {
    const secondFrame = [
      "Water frame 2",
      "3",
      groAtom(1, "SOL", "OW", 1, 0.11, 0.2, 0.3),
      groAtom(1, "SOL", "HW1", 2, 0.186, 0.2, 0.35),
      groAtom(1, "SOL", "HW2", 3, 0.034, 0.2, 0.35),
      "1.0 1.0 1.0",
    ];
    const dataset = parseGro([...firstFrame, ...secondFrame].join("\n"));

    expect(dataset.sourceUnit).toBe("nanometer");
    expect(dataset.unit).toBe("angstrom");
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.frames).toHaveLength(2);
    expect(dataset.frames[0].positions[0]).toEqual([1, 2, 3]);
    expect(dataset.frames[1].positions[0][0]).toBeCloseTo(1.1, 12);
  });

  it("rejects malformed coordinates, a missing box and changed frame identity", () => {
    const invalidCoordinate = [...firstFrame];
    invalidCoordinate[2] = invalidCoordinate[2].slice(0, 20) + "     nan" + invalidCoordinate[2].slice(28);
    expectParseCode(() => parseGro(invalidCoordinate.join("\n")), "INVALID_COORDINATE");
    expectParseCode(() => parseGro(firstFrame.slice(0, -1).join("\n")), "INCOMPLETE_RECORD");

    const changedFrame = [...firstFrame];
    changedFrame[0] = "Water changed";
    changedFrame[4] = groAtom(1, "SOL", "FW2", 3, 0.024, 0.2, 0.35);
    expectParseCode(
      () => parseGro([...firstFrame, ...changedFrame].join("\n")),
      "INCONSISTENT_FRAMES",
    );
  });
});

describe("MOL2 parser", () => {
  const mol2 = [
    "@<TRIPOS>MOLECULE",
    "water",
    "3 2 0 0 0",
    "SMALL",
    "NO_CHARGES",
    "@<TRIPOS>ATOM",
    "1 O 0 0 0 O.3 1 HOH",
    "2 H1 0.7586 0 0.5043 H 1 HOH",
    "3 H2 -0.7586 0 0.5043 H 1 HOH",
    "@<TRIPOS>BOND",
    "1 1 2 1",
    "2 1 3 1",
    "",
  ].join("\n");

  it("reads ATOM/BOND sections and keeps explicit connectivity", () => {
    const dataset = parseMol2(mol2);
    expect(dataset.title).toBe("water");
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.frames[0].positions[1][0]).toBeCloseTo(0.7586, 8);
    expect(dataset.bonds).toEqual([
      { a: 0, b: 1, source: "explicit" },
      { a: 0, b: 2, source: "explicit" },
    ]);
  });

  it("rejects multiple molecules, bad coordinates and dangling bonds", () => {
    const secondMolecule = "@<TRIPOS>MOLECULE\nother\n1 0\n@<TRIPOS>ATOM\n1 C 0 0 0 C";
    expectParseCode(() => parseMol2(`${mol2}\n${secondMolecule}`), "INCOMPLETE_RECORD");
    expectParseCode(() => parseMol2(mol2.replace("0.7586", "nan")), "INVALID_COORDINATE");
    expectParseCode(() => parseMol2(mol2.replace("2 1 3 1", "2 1 9 1")), "INVALID_CONNECTIVITY");
  });
});

describe("format dispatch", () => {
  it("accepts ENT as PDB and rejects unsupported formats", () => {
    const carbon = pdbAtom("HETATM", 7, "C1", "LIG", "B", 4, 1, 2, 3, "C");
    expect(parseMoleculeText(`${carbon}\nEND\n`, ".ent").format).toBe("pdb");
    expectParseCode(() => parseMoleculeText("", "sdf"), "UNSUPPORTED_FORMAT");
  });

  it("recognizes topology, binary trajectory and both LAMMPS filename families", () => {
    expect(formatFromFilename("topology.psf")).toBe("psf");
    expect(formatFromFilename("trajectory.dcd")).toBe("dcd");
    expect(formatFromFilename("input.lammps-data")).toBe("lammps-data");
    expect(formatFromFilename("run.lammpstrj")).toBe("lammps-dump");
  });
});
