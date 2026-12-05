import { canonicalElementSymbol, isKnownElement } from "./elements";
import {
  MAX_ATOMS,
  MAX_COORDINATES,
  MAX_FRAMES,
  MoleculeParseError,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeCell,
  type MoleculeDataset,
  type MoleculeFrame,
  type Vector3Tuple,
} from "./types";

function fail(message: string): never {
  throw new MoleculeParseError("INCOMPLETE_RECORD", message);
}
function numeric(text: string): number {
  const value = Number(text.replace(/[dD]/g, "e"));
  if (!text.trim() || !Number.isFinite(value))
    fail(`ARC 含无效数值：${text.slice(0, 30)}`);
  return value;
}
function point(fields: string[], start: number): Vector3Tuple {
  if (fields.length < start + 3) fail("ARC 原子坐标不完整。");
  const result = fields.slice(start, start + 3).map(numeric);
  if (result.some((value) => Math.abs(value) >= 1_000_000))
    fail("ARC 坐标超出范围。");
  return result as [number, number, number];
}
export function arcCell(values: number[]): MoleculeCell {
  if (
    values.length !== 6 ||
    values.some((n) => !Number.isFinite(n)) ||
    values.slice(0, 3).some((n) => n <= 0 || n >= 1_000_000) ||
    values.slice(3).some((n) => n <= 0 || n >= 180)
  )
    fail("ARC 晶胞长度或夹角无效。");
  const [a, b, c] = values;
  const [alpha, beta, gamma] = values
    .slice(3)
    .map((value) => (value * Math.PI) / 180);
  if (Math.abs(Math.sin(gamma)) < 1e-10) fail("ARC 晶胞退化。");
  const cx = c * Math.cos(beta);
  const cy =
    (c * (Math.cos(alpha) - Math.cos(beta) * Math.cos(gamma))) /
    Math.sin(gamma);
  const cz2 = c * c - cx * cx - cy * cy;
  if (!(cz2 > 1e-12) || !Number.isFinite(cz2))
    fail("ARC 晶胞不是有效的三维晶胞。");
  return {
    origin: [0, 0, 0],
    a: [a, 0, 0],
    b: [b * Math.cos(gamma), b * Math.sin(gamma), 0],
    c: [cx, cy, Math.sqrt(cz2)],
  };
}
function capacity(atoms: number, frames: number): void {
  if (
    !Number.isSafeInteger(atoms) ||
    atoms < 1 ||
    atoms > MAX_ATOMS ||
    frames + 1 > MAX_FRAMES ||
    (frames + 1) * atoms > MAX_COORDINATES
  ) {
    throw new MoleculeParseError(
      "CAPACITY_EXCEEDED",
      "ARC 超出容量，请截取较短轨迹。",
    );
  }
}
function sameAtoms(expected: MoleculeAtom[], actual: MoleculeAtom[]): void {
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    fail("ARC 各帧原子数量、名称、元素、类型或顺序不一致。");
}
function result(
  atoms: MoleculeAtom[],
  frames: MoleculeFrame[],
  bonds: MoleculeBond[],
  note: string,
): MoleculeDataset {
  if (!frames.length) fail("ARC 没有完整的坐标帧。");
  return {
    format: "arc",
    title: "ARC structure",
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms,
    frames,
    bonds,
    coordinateNote: note,
  };
}
function biosym(lines: string[]): MoleculeDataset {
  const setting = lines
    .map((line) => line.trim().toUpperCase())
    .find((line) => line.startsWith("PBC="));
  if (setting !== "PBC=ON" && setting !== "PBC=OFF")
    fail("BIOSYM ARC 缺少 PBC=ON/OFF。");
  const periodic = setting === "PBC=ON";
  let atoms: MoleculeAtom[] = [],
    nextAtoms: MoleculeAtom[] = [],
    positions: Vector3Tuple[] = [];
  const frames: MoleculeFrame[] = [];
  let cell: MoleculeCell | undefined,
    inFrame = false,
    endedMolecule = false,
    molecule = 1;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim(),
      fields = line.split(/\s+/);
    if (!line) continue;
    if (line.toUpperCase().startsWith("!DATE")) {
      if (inFrame) fail("ARC 上一帧缺少 end/end 终止符。");
      inFrame = true;
      continue;
    }
    if (!inFrame) continue;
    if (/^\$?end$/i.test(line)) {
      if (!endedMolecule) {
        endedMolecule = true;
        molecule += 1;
        continue;
      }
      capacity(positions.length, frames.length);
      if (!atoms.length) atoms = nextAtoms;
      sameAtoms(atoms, nextAtoms);
      if (periodic && !cell) fail("周期 ARC 帧缺少晶胞。");
      frames.push({
        label: `Frame ${frames.length + 1}`,
        positions,
        ...(cell ? { cell } : {}),
      });
      positions = [];
      nextAtoms = [];
      cell = undefined;
      inFrame = false;
      endedMolecule = false;
      molecule = 1;
      continue;
    }
    if (fields[0].toUpperCase() === "PBC") {
      if (!periodic || positions.length || fields.length < 7 || cell)
        fail("ARC 晶胞记录位置或字段无效。");
      cell = arcCell(fields.slice(1, 7).map(numeric));
      continue;
    }
    if (fields.length < 9 || !isKnownElement(fields[7]))
      fail(`ARC 第 ${index + 1} 行原子记录无效。`);
    endedMolecule = false;
    positions.push(point(fields, 1));
    nextAtoms.push({
      index: positions.length - 1,
      serial: positions.length,
      name: fields[0],
      element: fields[7],
      residueName: fields[4],
      residueSequence: fields[5],
      chain: String(molecule),
    });
    if (positions.length > MAX_ATOMS) fail("ARC 原子数超出容量。");
  }
  if (inFrame) fail("ARC 最后一帧不完整。");
  return result(
    atoms,
    frames,
    [],
    "BIOSYM / Materials Studio ARC；笛卡尔坐标 Å；按原子顺序对齐各帧。",
  );
}
function tinker(lines: string[]): MoleculeDataset {
  let cursor = 0,
    atoms: MoleculeAtom[] = [],
    firstBonds: MoleculeBond[] = [],
    periodic: boolean | undefined;
  const frames: MoleculeFrame[] = [];
  const fields = (index: number) => lines[index].trim().split(/\s+/);
  while (cursor < lines.length) {
    if (!lines[cursor].trim()) {
      cursor += 1;
      continue;
    }
    const count = numeric(fields(cursor)[0]);
    capacity(count, frames.length);
    cursor += 1;
    while (cursor < lines.length && !lines[cursor].trim()) cursor += 1;
    if (cursor >= lines.length) fail("Tinker ARC 帧被截断。");
    const candidate = fields(cursor);
    const hasCell =
      [3, 6].includes(candidate.length) &&
      candidate.every(
        (field) =>
          /^[-+0-9.eEdD]+$/.test(field) &&
          Number.isFinite(Number(field.replace(/[dD]/g, "e"))),
      );
    if (periodic !== undefined && periodic !== hasCell)
      fail("Tinker ARC 各帧晶胞记录不一致。");
    periodic = hasCell;
    let cell: MoleculeCell | undefined;
    if (hasCell) {
      cell = arcCell([
        ...candidate.map(numeric),
        ...(candidate.length === 3 ? [90, 90, 90] : []),
      ]);
      cursor += 1;
    }
    const rows: Array<{
      atom: MoleculeAtom;
      point: Vector3Tuple;
      links: number[];
    }> = [];
    for (let index = 0; index < count; index += 1) {
      if (cursor >= lines.length) fail("Tinker ARC 原子记录被截断。");
      const f = fields(cursor++),
        serial = Number(f[0]);
      if (
        f.length < 6 ||
        !Number.isSafeInteger(serial) ||
        serial < 1 ||
        !/^-?\d+$/.test(f[5])
      )
        fail("Tinker ARC 原子序号或类型无效。");
      const element =
        canonicalElementSymbol(f[1]) ??
        canonicalElementSymbol(f[1].replace(/[^A-Za-z]/g, "").slice(0, 1));
      if (!element) fail(`Tinker ARC 原子名称无法识别元素：${f[1]}`);
      const links = f.slice(6).map((value) => {
        const id = Number(value);
        if (!Number.isSafeInteger(id) || id < 1)
          fail("Tinker ARC 键编号无效。");
        return id;
      });
      rows.push({
        atom: { index: 0, serial, name: f[1], element, atomType: f[5] },
        point: point(f, 2),
        links,
      });
    }
    rows.sort((a, b) => a.atom.serial - b.atom.serial);
    rows.forEach((row, index) => {
      row.atom.index = index;
    });
    const lookup = new Map(rows.map((row, index) => [row.atom.serial, index]));
    if (lookup.size !== count) fail("Tinker ARC 原子序号重复。");
    const next = rows.map((row) => row.atom);
    if (!atoms.length) atoms = next;
    sameAtoms(atoms, next);
    const keys = new Set<string>();
    rows.forEach((row, index) =>
      row.links.forEach((serial) => {
        const target = lookup.get(serial);
        if (target === undefined || target === index)
          fail("Tinker ARC 键指向不存在或相同原子。");
        keys.add(`${Math.min(index, target)},${Math.max(index, target)}`);
      }),
    );
    const bonds = [...keys]
      .map((key): MoleculeBond => {
        const [a, b] = key.split(",").map(Number);
        return { a, b, source: "explicit" };
      })
      .sort((a, b) => a.a - b.a || a.b - b.b);
    if (!frames.length) firstBonds = bonds;
    if (JSON.stringify(bonds) !== JSON.stringify(firstBonds))
      fail("Tinker ARC 各帧显式拓扑改变；当前仅支持固定拓扑归档。");
    frames.push({
      label: `Frame ${frames.length + 1}`,
      positions: rows.map((row) => row.point),
      ...(cell ? { cell } : {}),
    });
  }
  return result(
    atoms,
    frames,
    firstBonds,
    "Tinker ARC；笛卡尔坐标 Å；按原始 serial 对齐各帧。",
  );
}
export function parseArc(text: string): MoleculeDataset {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  return lines
    .find((line) => line.trim())
    ?.toUpperCase()
    .includes("BIOSYM")
    ? biosym(lines)
    : tinker(lines);
}
