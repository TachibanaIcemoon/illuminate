import { describe, expect, it, vi } from "vitest";
import { parseDcd, readDcdFiles } from "./dcd";
import { readMoleculeFiles } from "./moleculeFiles";
import { parsePsf } from "./psf";

function concatenate(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const length = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(new ArrayBuffer(length));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function record(payload: Uint8Array, littleEndian: boolean): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(new ArrayBuffer(payload.byteLength + 8));
  const view = new DataView(output.buffer);
  view.setInt32(0, payload.byteLength, littleEndian);
  output.set(payload, 4);
  view.setInt32(payload.byteLength + 4, payload.byteLength, littleEndian);
  return output;
}

function intPayload(values: readonly number[], littleEndian: boolean): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(new ArrayBuffer(values.length * 4));
  const view = new DataView(output.buffer);
  values.forEach((value, index) => view.setInt32(index * 4, value, littleEndian));
  return output;
}

function floatPayload(values: readonly number[], littleEndian: boolean): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(new ArrayBuffer(values.length * 4));
  const view = new DataView(output.buffer);
  values.forEach((value, index) => view.setFloat32(index * 4, value, littleEndian));
  return output;
}

interface DcdFixtureOptions {
  littleEndian?: boolean;
  fixedAtoms?: number;
  declaredFrames?: number;
}

function makeDcd(
  frames: readonly (readonly (readonly [number, number, number])[])[],
  atomCount: number,
  options: DcdFixtureOptions = {},
): ArrayBuffer {
  const littleEndian = options.littleEndian ?? true;
  const fixedAtoms = options.fixedAtoms ?? 0;
  const control = new Array<number>(20).fill(0);
  control[0] = options.declaredFrames ?? frames.length;
  control[1] = 10;
  control[2] = 5;
  control[8] = fixedAtoms;
  control[19] = 1;
  const header = new Uint8Array(new ArrayBuffer(84));
  header.set([67, 79, 82, 68], 0); // CORD
  const headerView = new DataView(header.buffer);
  control.forEach((value, index) =>
    headerView.setInt32(4 + index * 4, value, littleEndian),
  );

  const parts: Uint8Array[] = [
    record(header, littleEndian),
    record(intPayload([0], littleEndian), littleEndian),
    record(intPayload([atomCount], littleEndian), littleEndian),
  ];
  const freeIndices =
    fixedAtoms > 0
      ? Array.from({ length: atomCount - fixedAtoms }, (_, index) => index + 1)
      : [];
  if (fixedAtoms > 0) {
    parts.push(record(intPayload(freeIndices, littleEndian), littleEndian));
  }
  frames.forEach((frame, frameIndex) => {
    const selected =
      fixedAtoms > 0 && frameIndex > 0
        ? freeIndices.map((oneBased) => frame[oneBased - 1])
        : frame;
    parts.push(
      record(floatPayload(selected.map((point) => point[0]), littleEndian), littleEndian),
      record(floatPayload(selected.map((point) => point[1]), littleEndian), littleEndian),
      record(floatPayload(selected.map((point) => point[2]), littleEndian), littleEndian),
    );
  });
  return concatenate(parts).buffer;
}

const psfText = [
  "PSF",
  "",
  "       3 !NATOM",
  "       1 SEG 1 HOH O  O  -0.8 15.999",
  "       2 SEG 1 HOH H1 H   0.4 1.008",
  "       3 SEG 1 HOH H2 H   0.4 1.008",
  "",
  "       2 !NBOND: bonds",
  "       1 2  1 3",
  "",
].join("\n");

describe("PSF topology parser", () => {
  it("reads atom identity, type metadata and explicit bonds", () => {
    const dataset = parsePsf(psfText);
    expect(dataset.frames).toEqual([]);
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.atoms.map((atom) => atom.atomType)).toEqual(["O", "H", "H"]);
    expect(dataset.bonds).toEqual([
      { a: 0, b: 1, source: "explicit" },
      { a: 0, b: 2, source: "explicit" },
    ]);
  });

  it("rejects truncated atoms and dangling bonds", () => {
    expect(() => parsePsf(psfText.replace("       3 !NATOM", "       4 !NATOM"))).toThrow();
    expect(() => parsePsf(psfText.replace("1 2  1 3", "1 2  1 9"))).toThrow();
  });
});

describe("DCD parser and paired import", () => {
  const first = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ] as const;
  const second = [
    [0.1, 0, 0],
    [1, 0, 0],
    [0, 1.2, 0],
  ] as const;

  it.each([true, false])("reads %s-endian 32-bit CORD records", (littleEndian) => {
    const frames = parseDcd(
      makeDcd([first, second], 3, { littleEndian }),
      3,
    );
    expect(frames).toHaveLength(2);
    expect(frames[0].timestep).toBe(10);
    expect(frames[1].timestep).toBe(15);
    expect(frames[1].positions[2][1]).toBeCloseTo(1.2, 6);
  });

  it("reuses fixed coordinates while updating the free atom records", () => {
    const frames = parseDcd(
      makeDcd([first, second], 3, { fixedAtoms: 1 }),
      3,
    );
    expect(frames[1].positions[2]).toEqual(first[2]);
    expect(frames[1].positions[0][0]).toBeCloseTo(0.1, 6);
    expect(frames[1].positions[1]).toEqual(second[1]);
  });

  it("pairs PSF identity and bonds with local DCD coordinates", async () => {
    const buffer = makeDcd([first, second], 3);
    const dataset = await readMoleculeFiles([
      { name: "water.psf", blob: new Blob([psfText]) },
      { name: "water.dcd", blob: new Blob([buffer]) },
    ]);
    expect(dataset.format).toBe("dcd");
    expect(dataset.sourceFormats).toEqual(["psf", "dcd"]);
    expect(dataset.frames).toHaveLength(2);
    expect(dataset.atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
    expect(dataset.bonds).toHaveLength(2);
  });

  it("decodes big-endian records split across read pages without buffering the entire file", async () => {
    const points = Array.from({length:1001}, (_, i) => [i, 2, 3] as const);
    const blob = new Blob([makeDcd(Array(360).fill(points), points.length, {littleEndian:false})]);
    vi.spyOn(blob, "arrayBuffer").mockRejectedValue(Error("unexpected full read"));
    const slice = vi.spyOn(blob, "slice");
    const {frames} = await readDcdFiles([{blob, name:"split.dcd"}], points.length);
    expect(slice).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(360);
    expect(frames.at(-1)?.positions.at(-1)).toEqual([1000,2,3]);
  });

  it("samples across DCD segments and keeps the real last frame, even off stride", async () => {
    const {frames, sampling} = await readDcdFiles([
      {name:"a.dcd", blob:new Blob([makeDcd(Array(10000).fill(first), 3)])},
      {name:"b.dcd", blob:new Blob([makeDcd([first, second], 3, {fixedAtoms:1})])},
    ], 3);
    expect(sampling).toMatchObject({sourceFrameCount:10002, loadedFrameCount:5002, stride:2});
    expect(frames[0].label).toContain("a.dcd");
    expect(frames.at(-1)?.positions[0][0]).toBeCloseTo(0.1);
    expect(frames.at(-1)?.positions[2][1]).toBe(1);
  });

  it("rejects atom-count mismatches and declared but missing final frames", () => {
    expect(() => parseDcd(makeDcd([first], 3), 2)).toThrow();
    expect(() =>
      parseDcd(makeDcd([first], 3, { declaredFrames: 2 }), 3),
    ).toThrow();
  });
});
