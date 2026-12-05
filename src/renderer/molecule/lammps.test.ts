import { describe, expect, it } from "vitest";
import {
  parseLAMMPSData,
  readLAMMPSDumps,
  type LAMMPSImportOptions,
} from "./lammps";
import { MoleculeParseError } from "./types";

const dataFile = [
  "Synthetic water LAMMPS data",
  "",
  "3 atoms",
  "2 bonds",
  "2 atom types",
  "1 bond types",
  "",
  "-1 9 xlo xhi",
  "-1 9 ylo yhi",
  "-1 9 zlo zhi",
  "",
  "Masses",
  "",
  "1 15.999 # O",
  "2 1.008 # H",
  "",
  "Atoms # full",
  "",
  "30 7 2 0.4 -0.8 0 0.5",
  "10 7 1 -0.8 0 0 0",
  "20 7 2 0.4 0.8 0 0.5",
  "",
  "Bonds",
  "",
  "2 1 10 30",
  "1 1 10 20",
  "",
].join("\n");

interface DumpFrameOptions {
  columns?: string;
  rows?: string;
  count?: number;
  boxHeader?: string;
  bounds?: string;
}

function dumpFrame(step: number, options: DumpFrameOptions = {}): string {
  const columns = options.columns ?? "id type xs ys zs";
  const rows = options.rows ?? "30 2 0.8 0.1 0.3\n10 1 0.2 0.4 0.5";
  const count = options.count ?? 2;
  const boxHeader = options.boxHeader ?? "pp pp ff";
  const bounds = options.bounds ?? "0 10\n0 10\n0 10";
  return [
    "ITEM: TIMESTEP",
    String(step),
    "ITEM: NUMBER OF ATOMS",
    String(count),
    "ITEM: BOX BOUNDS " + boxHeader,
    bounds,
    "ITEM: ATOMS " + columns,
    rows,
    "",
  ].join("\n");
}

async function readDump(
  text: string,
  options: LAMMPSImportOptions = { units: "angstrom" },
) {
  return readLAMMPSDumps(
    [{ name: "run.lammpstrj", blob: new Blob([text]) }],
    undefined,
    options,
  );
}

describe("LAMMPS data parser", () => {
  it("sorts stable IDs, reads explicit bonds, masses, cells and comments", () => {
    const dataset = parseLAMMPSData(dataFile, { units: "angstrom" });
    expect(dataset.atoms.map((atom) => atom.serial)).toEqual([10, 20, 30]);
    expect(dataset.atoms.map((atom) => atom.atomType)).toEqual(["1", "2", "2"]);
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.atoms[0].residueSequence).toBe("7");
    expect(dataset.frames[0].positions[2]).toEqual([-0.8, 0, 0.5]);
    expect(dataset.frames[0].cell).toMatchObject({
      origin: [-1, -1, -1],
      a: [10, 0, 0],
    });
    expect(dataset.bonds).toEqual([
      { a: 0, b: 1, source: "explicit" },
      { a: 0, b: 2, source: "explicit" },
    ]);
    expect(dataset.typeMasses).toEqual({ "1": 15.999, "2": 1.008 });
  });

  it("never treats a force-field type as an element and supports explicit mapping", () => {
    const text = "Example\n1 atoms\n\nAtoms # atomic\n\n5 12 1 2 3\n";
    const unknown = parseLAMMPSData(text);
    expect(unknown.unit).toBe("raw");
    expect(unknown.atoms[0]).toMatchObject({ atomType: "12", element: "X" });

    const mapped = parseLAMMPSData(text, {
      units: "nanometer",
      elementMapping: "12=Si",
    });
    expect(mapped.atoms[0].element).toBe("Si");
    expect(mapped.frames[0].positions[0]).toEqual([10, 20, 30]);
    expect(mapped.sourceUnit).toBe("nanometer");
    expect(mapped.unit).toBe("angstrom");
  });

  it("retains reduced coordinates and rejects invalid mappings and connectivity", () => {
    expect(parseLAMMPSData(dataFile, { units: "reduced" }).unit).toBe("reduced");
    expect(() => parseLAMMPSData(dataFile, { elementMapping: "1=Qq" })).toThrow(
      MoleculeParseError,
    );
    expect(() =>
      parseLAMMPSData(dataFile.replace("2 1 10 30", "2 1 10 99")),
    ).toThrow(MoleculeParseError);
  });
});

describe("streaming LAMMPS dump reader", () => {
  it("reorders rows by ID, converts scaled coordinates and retains boundary flags", async () => {
    const dataset = await readDump(
      dumpFrame(0) +
        dumpFrame(20, {
          rows: "10 1 0.3 0.4 0.5\n30 2 0.9 0.1 0.3",
        }),
    );
    expect(dataset.atoms.map((atom) => atom.serial)).toEqual([10, 30]);
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["X", "X"]);
    expect(dataset.frames[0].positions).toEqual([
      [2, 4, 5],
      [8, 1, 3],
    ]);
    expect(dataset.frames[1].positions[0]).toEqual([3, 4, 5]);
    expect(dataset.frames.map((frame) => frame.timestep)).toEqual([0, 20]);
    expect(dataset.frames[0].cell?.periodic).toEqual([true, true, false]);
  });

  it("combines a data topology with dump positions and keeps explicit bonds", async () => {
    const structure = parseLAMMPSData(dataFile, { units: "angstrom" });
    const dump = dumpFrame(100, {
      count: 3,
      columns: "type z id y x",
      rows: "2 0.6 30 0 -0.9\n1 0 10 0 0\n2 0.6 20 0 0.9",
    });
    const dataset = await readLAMMPSDumps(
      [{ name: "run.lammpstrj", blob: new Blob([dump]) }],
      structure,
      { units: "angstrom" },
    );
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.frames[0].positions[1]).toEqual([0.9, 0, 0.6]);
    expect(dataset.bonds).toEqual(structure.bonds);
    expect(dataset.typeMasses).toEqual(structure.typeMasses);
  });

  it("keeps force-field type and element overrides only on frames where they change", async () => {
    const first = dumpFrame(0, {
      count: 1,
      columns: "id type x y z",
      rows: "10 1 0 0 0",
    });
    const second = dumpFrame(1, {
      count: 1,
      columns: "id type x y z",
      rows: "10 2 1 0 0",
    });
    const dataset = await readDump(first + second, {
      units: "angstrom",
      elementMapping: "1=C,2=O",
    });
    expect(dataset.atoms[0]).toMatchObject({ atomType: "1", element: "C" });
    expect(dataset.frames[0].atomTypes).toBeUndefined();
    expect(dataset.frames[0].elements).toBeUndefined();
    expect(dataset.frames[1].atomTypes).toEqual(["2"]);
    expect(dataset.frames[1].elements).toEqual(["O"]);
  });

  it("reads restricted triclinic cells before coordinate scaling and unwrapping", async () => {
    const dump = dumpFrame(5, {
      count: 1,
      columns: "id type xs ys zs ix iy iz",
      rows: "10 1 0.5 0.5 0.5 1 -1 2",
      boxHeader: "xy xz yz pp pp pp",
      bounds: "-2 13 2\n-1 9 -2\n0 8 -1",
    });
    const wrapped = await readDump(dump);
    expect(wrapped.frames[0].positions[0]).toEqual([5.5, 4, 4]);
    expect(wrapped.frames[0].cell?.a).toEqual([11, 0, 0]);
    const unwrapped = await readDump(dump, {
      units: "angstrom",
      unwrapImages: true,
    });
    expect(unwrapped.frames[0].positions[0]).toEqual([10.5, -7, 20]);
  });

  it("validates ID sets and columns even in frames excluded by a fixed stride", async () => {
    const first = dumpFrame(0);
    const invalidSkipped = dumpFrame(1, {
      rows: "10 1 0 0 0\n10 2 1 1 1",
    });
    await expect(
      readDump(first + invalidSkipped, { units: "angstrom", frameStride: 2 }),
    ).rejects.toMatchObject({ code: "INVALID_ATOM" });

    const truncated = dumpFrame(2).replace("30 2 0.8 0.1 0.3\n", "");
    await expect(readDump(first + truncated)).rejects.toMatchObject({
      code: "INCOMPLETE_RECORD",
    });
  });

  it(
    "reproduces automatic 20,001 to 5,001 sampling and keeps the final source frame",
    async () => {
      const blocks = new Array<string>(20_001);
      for (let index = 0; index <= 20_000; index += 1) {
        blocks[index] = dumpFrame(index, {
          count: 1,
          columns: "id type xu yu zu",
          rows: "1 1 " + index + " 0 0",
        });
      }
      const dataset = await readDump(blocks.join(""));
      expect(dataset.frames).toHaveLength(5_001);
      expect(dataset.sampling).toEqual({
        sourceFrameCount: 20_001,
        loadedFrameCount: 5_001,
        stride: 4,
        automatic: true,
      });
      expect(dataset.frames[0].timestep).toBe(0);
      expect(dataset.frames.at(-1)?.timestep).toBe(20_000);
      expect(dataset.frames.at(-1)?.positions[0][0]).toBe(20_000);
    },
    30_000,
  );

  it("honors AbortSignal before allocating trajectory frames", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(
      readLAMMPSDumps(
        [{ name: "run.dump", blob: new Blob([dumpFrame(0)]) }],
        undefined,
        {},
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("cancels the active Blob stream when an in-flight import is aborted", async () => {
    const controller = new AbortController();
    const bytes = new TextEncoder().encode(dumpFrame(0));
    let delivered = false;
    let cancelled = false;
    const streamBackedBlob = {
      size: bytes.byteLength,
      stream: () =>
        new ReadableStream<Uint8Array>({
          pull(stream) {
            if (delivered) return;
            delivered = true;
            stream.enqueue(bytes);
            controller.abort(new DOMException("cancelled", "AbortError"));
          },
          cancel() {
            cancelled = true;
          },
        }),
    } as Blob;

    await expect(
      readLAMMPSDumps(
        [{ name: "run.dump", blob: streamBackedBlob }],
        undefined,
        {},
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });
});
