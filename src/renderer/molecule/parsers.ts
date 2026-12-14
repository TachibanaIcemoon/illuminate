import {
  MAX_ABSOLUTE_COORDINATE,
  MAX_ATOMS,
  MAX_COORDINATES,
  MAX_FRAMES,
  MoleculeParseError,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeCell,
  type MoleculeDataset,
  type MoleculeFormat,
  type MoleculeFrame,
  type SourceLengthUnit,
  type Vector3Tuple,
} from "./types";
import {
  canonicalElementSymbol,
  elementFromPdbAtomName,
  elementFromGroAtomName,
  isKnownElement,
} from "./elements";
import { parseLAMMPSData } from "./lammps";
import { trajectoryLines, FrameSample, type StreamControl, type TrajectorySource } from "./trajectoryStream";
import { parsePsf } from "./psf";
import { parseArc } from "./arc";

function normalizedLines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

function field(line: string, start: number, end: number): string {
  return line.slice(start, end).trim();
}

function parsePositiveCount(value: string, label: string): number {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", `${label}缺少有效的原子数量。`);
  }
  const count = Number(trimmed);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", `${label}的原子数量无效。`);
  }
  if (count > MAX_ATOMS) {
    throw new MoleculeParseError(
      "CAPACITY_EXCEEDED",
      `原子数量超过本阶段上限（${MAX_ATOMS.toLocaleString("zh-CN")}）。`,
    );
  }
  return count;
}

function ensureCapacity(atomCount: number, nextFrameCount: number): void {
  if (
    atomCount < 1 ||
    atomCount > MAX_ATOMS ||
    nextFrameCount > MAX_FRAMES ||
    atomCount * nextFrameCount > MAX_COORDINATES
  ) {
    throw new MoleculeParseError(
      "CAPACITY_EXCEEDED",
      "结构或轨迹过大；请截取轨迹后再导入。",
    );
  }
}

function coordinate(raw: string, axis: string, scale = 1): number {
  if (!raw.trim()) {
    throw new MoleculeParseError("INVALID_COORDINATE", `${axis} 坐标为空。`);
  }
  const value = Number(raw);
  const normalized = value * scale;
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(normalized) ||
    Math.abs(normalized) >= MAX_ABSOLUTE_COORDINATE
  ) {
    throw new MoleculeParseError("INVALID_COORDINATE", `${axis} 坐标无效或超出范围。`);
  }
  return normalized;
}

function position(
  x: string,
  y: string,
  z: string,
  scale = 1,
): Vector3Tuple {
  return [coordinate(x, "X", scale), coordinate(y, "Y", scale), coordinate(z, "Z", scale)];
}

function parseUnitHint(comment: string): SourceLengthUnit | undefined {
  const match = comment.match(/(?:^|[\s;,])(?:unit|units)\s*[:=]\s*([^\s;,]+)/i);
  if (!match) return undefined;
  const value = match[1]
    .toLowerCase()
    .replace(/[._-]/g, "")
    .replaceAll("å", "a");

  if (["a", "ang", "angstrom", "angstroms"].includes(value)) return "angstrom";
  if (["nm", "nanometer", "nanometers", "nanometre", "nanometres"].includes(value)) {
    return "nanometer";
  }
  if (["raw", "original", "unspecified"].includes(value)) return "unspecified";
  if (["reduced", "lj", "sigma", "σ"].includes(value)) return "reduced";
  throw new MoleculeParseError(
    "UNSUPPORTED_UNIT",
    `不支持坐标单位“${match[1]}”；当前支持 Å、nm、raw 和 reduced。`,
  );
}

function assertSameAtoms(
  expected: MoleculeAtom[],
  actual: MoleculeAtom[],
  formatLabel: string,
): void {
  if (expected.length !== actual.length) {
    throw new MoleculeParseError(
      "INCONSISTENT_FRAMES",
      `${formatLabel} 各帧的原子数量不一致。`,
    );
  }
  for (let index = 0; index < expected.length; index += 1) {
    const first = expected[index];
    const next = actual[index];
    if (
      first.serial !== next.serial ||
      first.name !== next.name ||
      first.element !== next.element ||
      first.record !== next.record ||
      first.alternateLocation !== next.alternateLocation ||
      first.residueName !== next.residueName ||
      first.residueSequence !== next.residueSequence ||
      first.chain !== next.chain
    ) {
      throw new MoleculeParseError(
        "INCONSISTENT_FRAMES",
        `${formatLabel} 第 ${index + 1} 个原子的身份或顺序在帧间发生变化。`,
      );
    }
  }
}

function validateCell(cell: MoleculeCell): void {
  const values = [cell.origin, cell.a, cell.b, cell.c].flatMap((vector) => [...vector]);
  if (
    values.some(
      (value) => !Number.isFinite(value) || Math.abs(value) >= MAX_ABSOLUTE_COORDINATE,
    )
  ) {
    throw new MoleculeParseError("INVALID_CELL", "轨迹包含无效或超范围晶胞。");
  }
  const [ax, ay, az] = cell.a;
  const [bx, by, bz] = cell.b;
  const [cx, cy, cz] = cell.c;
  const volume =
    ax * (by * cz - bz * cy) -
    bx * (ay * cz - az * cy) +
    cx * (ay * bz - az * by);
  if (!Number.isFinite(volume) || volume <= 0) {
    throw new MoleculeParseError("INVALID_CELL", "晶胞必须是有效的右手坐标系。");
  }
}

export function validateMoleculeDataset(
  dataset: MoleculeDataset,
  options: { allowEmptyFrames?: boolean } = {},
): void {
  if (!["angstrom", "raw", "reduced"].includes(dataset.unit)) {
    throw new MoleculeParseError("UNSUPPORTED_UNIT", "数据集的坐标单位无效。");
  }
  if (!dataset.atoms.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "文件中没有原子身份。");
  }
  if (!dataset.frames.length && !options.allowEmptyFrames) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "文件中没有可显示的分子坐标。");
  }
  if (dataset.frames.length) ensureCapacity(dataset.atoms.length, dataset.frames.length);
  else if (dataset.atoms.length > MAX_ATOMS) {
    throw new MoleculeParseError("CAPACITY_EXCEEDED", "原子数量超过本阶段上限。");
  }

  const serials = new Set<number>();
  const lammpsIdentity =
    dataset.format === "lammps-data" ||
    dataset.format === "lammps-dump" ||
    dataset.sourceFormats?.some(
      (format) => format === "lammps-data" || format === "lammps-dump",
    ) === true;
  const mayRetainUnknown = lammpsIdentity || dataset.format === "xyz";
  for (let index = 0; index < dataset.atoms.length; index += 1) {
    const atom = dataset.atoms[index];
    if (
      atom.index !== index ||
      !Number.isSafeInteger(atom.serial) ||
      serials.has(atom.serial) ||
      (!isKnownElement(atom.element) && !(mayRetainUnknown && atom.element === "X")) ||
      (atom.atomType !== undefined && !atom.atomType)
    ) {
      throw new MoleculeParseError("INVALID_ATOM", "原子序号或元素身份无效。" );
    }
    serials.add(atom.serial);
  }

  for (const frame of dataset.frames) {
    if (frame.positions.length !== dataset.atoms.length) {
      throw new MoleculeParseError(
        "INCONSISTENT_FRAMES",
        "轨迹帧的坐标数量与原子数量不一致。",
      );
    }
    for (const [x, y, z] of frame.positions) {
      if (
        ![x, y, z].every(
          (value) => Number.isFinite(value) && Math.abs(value) < MAX_ABSOLUTE_COORDINATE,
        )
      ) {
        throw new MoleculeParseError("INVALID_COORDINATE", "轨迹包含无效坐标。" );
      }
    }
    if (frame.cell) validateCell(frame.cell);
    if (frame.timestep !== undefined && !Number.isSafeInteger(frame.timestep)) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "轨迹 timestep 超出安全整数范围。");
    }
    if (frame.atomTypes && frame.atomTypes.length !== dataset.atoms.length) {
      throw new MoleculeParseError("INCONSISTENT_FRAMES", "逐帧原子类型数量不一致。");
    }
    if (frame.elements) {
      if (
        frame.elements.length !== dataset.atoms.length ||
        frame.elements.some(
          (element) =>
            !isKnownElement(element) && !(mayRetainUnknown && element === "X"),
        )
      ) {
        throw new MoleculeParseError("INCONSISTENT_FRAMES", "逐帧元素身份无效或数量不一致。");
      }
    }
  }

  const bondKeys = new Set<string>();
  for (const bond of dataset.bonds) {
    const key = `${bond.a}:${bond.b}`;
    if (
      bond.a < 0 ||
      bond.b <= bond.a ||
      bond.b >= dataset.atoms.length ||
      bondKeys.has(key)
    ) {
      throw new MoleculeParseError("INVALID_CONNECTIVITY", "化学键索引无效或重复。" );
    }
    bondKeys.add(key);
  }

  if (dataset.sampling) {
    const sampling = dataset.sampling;
    if (
      !Number.isSafeInteger(sampling.sourceFrameCount) ||
      sampling.sourceFrameCount < dataset.frames.length ||
      sampling.loadedFrameCount !== dataset.frames.length ||
      !Number.isSafeInteger(sampling.stride) ||
      sampling.stride < 1
    ) {
      throw new MoleculeParseError("INCONSISTENT_FRAMES", "轨迹采样元数据无效。");
    }
  }
}

/** Shared parser for pasted text and streamed XYZ files. Only one frame is
 * assembled at a time, and even skipped frames are checked against the topology. */
function xyzReader(automatic: boolean) {
  let atoms: MoleculeAtom[] = [];
  let sample: FrameSample | undefined;
  let sourceUnit: SourceLengthUnit | undefined;
  let title = "XYZ structure";
  let count = 0;
  let frameNumber = 0;
  let comment: string | undefined;
  let nextAtoms: MoleculeAtom[] = [];
  let positions: Vector3Tuple[] = [];

  const push = (line: string) => {
    if (!count) {
      if (!line.trim()) return;
      count = parsePositiveCount(line, "XYZ");
      sample ??= new FrameSample(count, automatic);
      return;
    }
    if (comment === undefined) {
      comment = line.trim();
      const hintedUnit = parseUnitHint(comment);
      sourceUnit ??= hintedUnit ?? "angstrom";
      if (hintedUnit && hintedUnit !== sourceUnit)
        throw new MoleculeParseError("UNSUPPORTED_UNIT", "XYZ 轨迹各帧声明的坐标单位不一致。");
      return;
    }
    const row = nextAtoms.length;
    const columns = line.trim().split(/\s+/, 4);
    if (columns.length < 4)
      throw new MoleculeParseError("INCOMPLETE_RECORD", `XYZ 第 ${row + 1} 个原子记录不完整。`);
    const element = columns[0].toUpperCase() === "X" ? "X" : canonicalElementSymbol(columns[0]);
    if (!element)
      throw new MoleculeParseError("INVALID_ATOM", `XYZ 第 ${row + 1} 个元素符号“${columns[0]}”无效。`);
    nextAtoms.push({ index: row, serial: row + 1, name: columns[0], element });
    positions.push(position(columns[1], columns[2], columns[3], sourceUnit === "nanometer" ? 10 : 1));
    if (positions.length !== count) return;

    if (!atoms.length) {
      atoms = nextAtoms;
      if (comment) title = comment.replace(/(?:unit|units)\s*[:=]\s*[^\s;,]+/gi, "").trim() || title;
    } else {
      assertSameAtoms(atoms, nextAtoms, "XYZ");
    }
    frameNumber++;
    sample!.add({ label: comment || "Frame " + frameNumber, positions });
    nextAtoms = [];
    positions = [];
    count = 0;
    comment = undefined;
  };

  function finish(): MoleculeDataset {
    if (count) throw new MoleculeParseError("INCOMPLETE_RECORD",
      comment === undefined ? "XYZ 缺少帧注释行。" : "XYZ 原子记录不完整。");
    const dataset: MoleculeDataset = {
      format: "xyz", title,
      unit: sourceUnit === "unspecified" ? "raw" : sourceUnit === "reduced" ? "reduced" : "angstrom",
      sourceUnit: sourceUnit ?? "angstrom", atoms, bonds: [],
      ...(sample?.finish() ?? { frames: [] }),
    };
    validateMoleculeDataset(dataset);
    return dataset;
  }
  return { push, finish };
}

export function parseXyz(text: string): MoleculeDataset {
  const reader = xyzReader(false);
  normalizedLines(text).forEach(reader.push);
  return reader.finish();
}

export async function readXyz(source: TrajectorySource, control: StreamControl): Promise<MoleculeDataset> {
  const reader = xyzReader(true);
  for await (const line of trajectoryLines(source, control, "XYZ")) {
    control.signal?.throwIfAborted();
    reader.push(line);
  }
  return reader.finish();
}

interface PendingPdbFrame {
  label: string;
  atoms: MoleculeAtom[];
  positions: Vector3Tuple[];
}

function pdbAtom(line: string, index: number): { atom: MoleculeAtom; position: Vector3Tuple } {
  if (line.length < 54) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "PDB 原子记录不足 54 列。" );
  }
  const serialText = field(line, 6, 11);
  const serial = Number(serialText);
  if (!serialText || !Number.isSafeInteger(serial) || serial < 1) {
    throw new MoleculeParseError("INVALID_ATOM", "PDB 原子序号无效。" );
  }
  const rawName = line.slice(12, 16);
  const name = rawName.trim();
  const explicitRaw = field(line, 76, 78);
  const element = explicitRaw
    ? canonicalElementSymbol(explicitRaw)
    : elementFromPdbAtomName(rawName);
  if (!name || !element) {
    throw new MoleculeParseError(
      "INVALID_ATOM",
      `PDB 原子 #${serial} 的名称或元素身份无效。`,
    );
  }
  const record = field(line, 0, 6) as "ATOM" | "HETATM";
  return {
    atom: {
      index,
      serial,
      name,
      element,
      record,
      alternateLocation: field(line, 16, 17) || undefined,
      residueName: field(line, 17, 20) || undefined,
      chain: field(line, 21, 22) || undefined,
      residueSequence: field(line, 22, 27) || undefined,
    },
    position: position(field(line, 30, 38), field(line, 38, 46), field(line, 46, 54)),
  };
}

export function parsePdb(text: string): MoleculeDataset {
  const lines = normalizedLines(text);
  let atoms: MoleculeAtom[] = [];
  const frames: MoleculeFrame[] = [];
  const connections: Array<readonly [number, number]> = [];
  let current: PendingPdbFrame = { label: "PDB structure", atoms: [], positions: [] };
  let modelOpen = false;
  let sawModel = false;
  const titleParts: string[] = [];

  const finishFrame = (): void => {
    if (!current.positions.length) return;
    ensureCapacity(current.positions.length, frames.length + 1);
    const serials = new Set<number>();
    for (const atom of current.atoms) {
      if (serials.has(atom.serial)) {
        throw new MoleculeParseError(
          "INVALID_ATOM",
          `PDB 当前 MODEL 中的原子序号 ${atom.serial} 重复。`,
        );
      }
      serials.add(atom.serial);
    }
    if (!atoms.length) atoms = current.atoms;
    else assertSameAtoms(atoms, current.atoms, "PDB MODEL");
    frames.push({ label: current.label, positions: current.positions });
    current = { label: `Model ${frames.length + 1}`, atoms: [], positions: [] };
  };

  for (const line of lines) {
    const record = field(line, 0, 6);
    if (record === "TITLE") {
      const part = line.slice(10).trim();
      if (part) titleParts.push(part);
      continue;
    }
    if (record === "MODEL") {
      if (modelOpen || current.positions.length) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "PDB MODEL 记录嵌套或缺少 ENDMDL。" );
      }
      sawModel = true;
      modelOpen = true;
      current.label = `Model ${field(line, 10, 14) || frames.length + 1}`;
      continue;
    }
    if (record === "ENDMDL") {
      if (!modelOpen) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "PDB ENDMDL 没有对应的 MODEL。" );
      }
      finishFrame();
      modelOpen = false;
      continue;
    }
    if (record === "ATOM" || record === "HETATM") {
      if (sawModel && !modelOpen) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "PDB MODEL 之外出现原子记录。" );
      }
      if (current.atoms.length >= MAX_ATOMS) {
        throw new MoleculeParseError("CAPACITY_EXCEEDED", "PDB 原子数量超过本阶段上限。" );
      }
      const parsed = pdbAtom(line, current.atoms.length);
      current.atoms.push(parsed.atom);
      current.positions.push(parsed.position);
      continue;
    }
    if (record === "CONECT") {
      const firstText = field(line, 6, 11);
      const first = Number(firstText);
      if (!firstText || !Number.isSafeInteger(first) || first < 1) {
        throw new MoleculeParseError("INVALID_CONNECTIVITY", "PDB CONECT 起始原子序号无效。" );
      }
      for (let offset = 11; offset < line.length; offset += 5) {
        const raw = field(line, offset, offset + 5);
        if (!raw) continue;
        const second = Number(raw);
        if (!Number.isSafeInteger(second) || second < 1) {
          throw new MoleculeParseError("INVALID_CONNECTIVITY", "PDB CONECT 目标原子序号无效。" );
        }
        connections.push([first, second]);
      }
      continue;
    }
    if (record === "END" && !modelOpen) finishFrame();
  }
  finishFrame();

  const serialToIndex = new Map<number, number>();
  atoms.forEach((atom, index) => serialToIndex.set(atom.serial, index));
  const bondMap = new Map<string, MoleculeBond>();
  for (const [first, second] of connections) {
    const firstIndex = serialToIndex.get(first);
    const secondIndex = serialToIndex.get(second);
    if (firstIndex === undefined || secondIndex === undefined || firstIndex === secondIndex) {
      throw new MoleculeParseError(
        "INVALID_CONNECTIVITY",
        `PDB CONECT 引用了不存在或相同的原子（${first}, ${second}）。`,
      );
    }
    const a = Math.min(firstIndex, secondIndex);
    const b = Math.max(firstIndex, secondIndex);
    bondMap.set(`${a}:${b}`, { a, b, source: "explicit" });
  }

  const dataset: MoleculeDataset = {
    format: "pdb",
    title: titleParts.join(" ") || "PDB structure",
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms,
    frames,
    bonds: [...bondMap.values()].sort((left, right) => left.a - right.a || left.b - right.b),
  };
  validateMoleculeDataset(dataset);
  return dataset;
}

export function parseGro(text: string): MoleculeDataset {
  const lines = normalizedLines(text);
  let cursor = 0;
  let atoms: MoleculeAtom[] = [];
  const frames: MoleculeFrame[] = [];
  let datasetTitle = "GRO structure";

  while (cursor < lines.length) {
    while (cursor < lines.length && lines[cursor].trim() === "") cursor += 1;
    if (cursor >= lines.length) break;
    if (cursor + 1 >= lines.length) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "GRO 缺少原子数量行。" );
    }

    const frameTitle = lines[cursor].trim() || `Frame ${frames.length + 1}`;
    const count = parsePositiveCount(lines[cursor + 1], "GRO");
    ensureCapacity(count, frames.length + 1);
    const atomStart = cursor + 2;
    const boxIndex = atomStart + count;
    if (boxIndex >= lines.length) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "GRO 原子记录或盒向量不完整。" );
    }

    const nextAtoms: MoleculeAtom[] = [];
    const positions: Vector3Tuple[] = [];
    for (let row = 0; row < count; row += 1) {
      const line = lines[atomStart + row];
      if (line.length < 44) {
        throw new MoleculeParseError(
          "INCOMPLETE_RECORD",
          `GRO 第 ${row + 1} 个原子记录不足 44 列。`,
        );
      }
      const residueSequence = field(line, 0, 5);
      const residueName = field(line, 5, 10);
      const name = field(line, 10, 15);
      const atomNumber = field(line, 15, 20);
      const atomSerial = Number(atomNumber);
      if (
        !/^\d+$/.test(residueSequence) ||
        !/^\d+$/.test(atomNumber) ||
        !Number.isSafeInteger(atomSerial) ||
        atomSerial < 0 ||
        !name
      ) {
        throw new MoleculeParseError("INVALID_ATOM", `GRO 第 ${row + 1} 个原子标识无效。`);
      }
      const element = elementFromGroAtomName(name, residueName);
      if (!element) {
        throw new MoleculeParseError(
          "INVALID_ATOM",
          `无法从 GRO 原子名称“${name}”识别元素。`,
        );
      }
      nextAtoms.push({
        index: row,
        serial: atomSerial,
        name,
        element,
        residueName: residueName || undefined,
        residueSequence: residueSequence || undefined,
      });
      // GRO coordinates and box vectors are defined in nanometres.
      positions.push(position(field(line, 20, 28), field(line, 28, 36), field(line, 36, 44), 10));
    }

    const boxValues = lines[boxIndex].trim().split(/\s+/);
    if (
      (boxValues.length !== 3 && boxValues.length !== 9) ||
      boxValues.some((value) => value === "" || !Number.isFinite(Number(value)))
    ) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "GRO 盒向量记录无效。" );
    }
    const box = boxValues.map((value, index) => coordinate(value, "GRO box " + (index + 1), 10));
    const cell: MoleculeCell =
      box.length === 3
        ? {
            origin: [0, 0, 0],
            a: [box[0], 0, 0],
            b: [0, box[1], 0],
            c: [0, 0, box[2]],
            periodic: [true, true, true],
          }
        : {
            // GROMACS order: v1x v2y v3z v1y v1z v2x v2z v3x v3y.
            origin: [0, 0, 0],
            a: [box[0], box[3], box[4]],
            b: [box[5], box[1], box[6]],
            c: [box[7], box[8], box[2]],
            periodic: [true, true, true],
          };

    if (!atoms.length) {
      atoms = nextAtoms;
      datasetTitle = frameTitle;
    } else {
      assertSameAtoms(atoms, nextAtoms, "GRO");
    }
    frames.push({ label: frameTitle, positions, cell });
    cursor = boxIndex + 1;
  }

  const dataset: MoleculeDataset = {
    format: "gro",
    title: datasetTitle,
    unit: "angstrom",
    sourceUnit: "nanometer",
    atoms,
    frames,
    bonds: [],
  };
  validateMoleculeDataset(dataset);
  return dataset;
}

interface RawMol2Bond {
  id: number;
  first: number;
  second: number;
}

export function parseMol2(text: string): MoleculeDataset {
  const lines = normalizedLines(text);
  const moleculeHeaders = lines
    .map((line, index) => (line.trim().toUpperCase() === "@<TRIPOS>MOLECULE" ? index : -1))
    .filter((index) => index >= 0);
  if (moleculeHeaders.length !== 1) {
    throw new MoleculeParseError(
      "INCOMPLETE_RECORD",
      moleculeHeaders.length > 1
        ? "当前阶段仅支持单分子 MOL2；检测到多个 MOLECULE 区块。"
        : "MOL2 缺少 MOLECULE 区块。",
    );
  }

  const headerValues: string[] = [];
  for (let index = moleculeHeaders[0] + 1; index < lines.length; index += 1) {
    const value = lines[index].trim();
    if (value.startsWith("@<TRIPOS>")) break;
    if (value) headerValues.push(value);
  }
  if (headerValues.length < 2) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "MOL2 分子名称或计数行缺失。" );
  }
  const declaredCounts = headerValues[1].split(/\s+/);
  const declaredAtomCount = Number(declaredCounts[0]);
  const declaredBondCount = Number(declaredCounts[1]);
  if (
    declaredCounts.length < 2 ||
    !Number.isSafeInteger(declaredAtomCount) ||
    declaredAtomCount < 1 ||
    !Number.isSafeInteger(declaredBondCount) ||
    declaredBondCount < 0
  ) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "MOL2 计数行无效。" );
  }

  let section = "";
  const atoms: MoleculeAtom[] = [];
  const positions: Vector3Tuple[] = [];
  const rawBonds: RawMol2Bond[] = [];
  const atomIds = new Set<number>();
  const bondIds = new Set<number>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("@<TRIPOS>")) {
      section = trimmed.toUpperCase();
      continue;
    }
    const columns = trimmed.split(/\s+/);
    if (section === "@<TRIPOS>ATOM") {
      if (columns.length < 6) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "MOL2 ATOM 记录不完整。" );
      }
      const serial = Number(columns[0]);
      if (!Number.isSafeInteger(serial) || serial < 1 || atomIds.has(serial)) {
        throw new MoleculeParseError("INVALID_ATOM", "MOL2 原子序号无效或重复。" );
      }
      const elementToken = columns[5].split(".")[0];
      const element = canonicalElementSymbol(elementToken);
      if (!element) {
        throw new MoleculeParseError(
          "INVALID_ATOM",
          `MOL2 原子 #${serial} 的类型“${columns[5]}”不能映射为元素。`,
        );
      }
      atomIds.add(serial);
      atoms.push({
        index: atoms.length,
        serial,
        name: columns[1],
        element,
        residueSequence: columns[6] || undefined,
        residueName: columns[7] || undefined,
      });
      positions.push(position(columns[2], columns[3], columns[4]));
      if (atoms.length > MAX_ATOMS) {
        throw new MoleculeParseError("CAPACITY_EXCEEDED", "MOL2 原子数量超过本阶段上限。" );
      }
    } else if (section === "@<TRIPOS>BOND") {
      if (columns.length < 4) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "MOL2 BOND 记录不完整。" );
      }
      const id = Number(columns[0]);
      const first = Number(columns[1]);
      const second = Number(columns[2]);
      if (
        !Number.isSafeInteger(id) ||
        id < 1 ||
        bondIds.has(id) ||
        !Number.isSafeInteger(first) ||
        !Number.isSafeInteger(second)
      ) {
        throw new MoleculeParseError("INVALID_CONNECTIVITY", "MOL2 键序号或原子引用无效。" );
      }
      bondIds.add(id);
      rawBonds.push({ id, first, second });
    }
  }

  if (atoms.length !== declaredAtomCount || rawBonds.length !== declaredBondCount) {
    throw new MoleculeParseError(
      "INCOMPLETE_RECORD",
      `MOL2 计数与实际记录不一致（声明 ${declaredAtomCount} 原子/${declaredBondCount} 键）。`,
    );
  }
  ensureCapacity(atoms.length, 1);
  const atomLookup = new Map(atoms.map((atom, index) => [atom.serial, index]));
  const bondMap = new Map<string, MoleculeBond>();
  for (const rawBond of rawBonds) {
    const first = atomLookup.get(rawBond.first);
    const second = atomLookup.get(rawBond.second);
    if (first === undefined || second === undefined || first === second) {
      throw new MoleculeParseError(
        "INVALID_CONNECTIVITY",
        `MOL2 键 #${rawBond.id} 引用了不存在或相同的原子。`,
      );
    }
    const a = Math.min(first, second);
    const b = Math.max(first, second);
    const key = `${a}:${b}`;
    if (bondMap.has(key)) {
      throw new MoleculeParseError("INVALID_CONNECTIVITY", "MOL2 含有重复的原子连接。" );
    }
    bondMap.set(key, { a, b, source: "explicit" });
  }

  const dataset: MoleculeDataset = {
    format: "mol2",
    title: headerValues[0],
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms,
    frames: [{ label: headerValues[0], positions }],
    bonds: [...bondMap.values()].sort((left, right) => left.a - right.a || left.b - right.b),
  };
  validateMoleculeDataset(dataset);
  return dataset;
}

export function parseMoleculeText(text: string, format: string): MoleculeDataset {
  const normalizedFormat = format.trim().toLowerCase().replace(/^\./, "");
  let dataset: MoleculeDataset;
  if (normalizedFormat === "xyz") dataset = parseXyz(text);
  else if (normalizedFormat === "pdb" || normalizedFormat === "ent") dataset = parsePdb(text);
  else if (normalizedFormat === "gro") dataset = parseGro(text);
  else if (normalizedFormat === "mol2") dataset = parseMol2(text);
  else if (normalizedFormat === "arc") dataset = parseArc(text);
  else if (normalizedFormat === "psf") {
    dataset = parsePsf(text);
    validateMoleculeDataset(dataset, { allowEmptyFrames: true });
    return dataset;
  } else if (
    normalizedFormat === "lammps-data" ||
    normalizedFormat === "data" ||
    normalizedFormat === "lmpdata"
  ) {
    dataset = parseLAMMPSData(text);
  }
  else {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "当前支持 XYZ、PDB、ENT、GRO、MOL2、ARC、PSF 与 LAMMPS data；二进制或轨迹文件请使用多文件导入。",
    );
  }
  validateMoleculeDataset(dataset);
  return dataset;
}

export function formatFromFilename(filename: string): MoleculeFormat {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (extension === "xyz") return "xyz";
  if (extension === "pdb" || extension === "ent") return "pdb";
  if (extension === "gro") return "gro";
  if (extension === "mol2") return "mol2";
  if (extension === "arc") return "arc";
  if (extension === "psf") return "psf";
  if (extension === "dcd") return "dcd";
  if (extension === "lammps-data" || extension === "data" || extension === "lmpdata") {
    return "lammps-data";
  }
  if (extension === "lammpstrj" || extension === "dump") return "lammps-dump";
  throw new MoleculeParseError(
    "UNSUPPORTED_FORMAT",
    "无法从文件名识别分子格式。",
  );
}
