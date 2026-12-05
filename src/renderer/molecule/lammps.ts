import { canonicalElementSymbol, isKnownElement } from "./elements";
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
  type MoleculeFrame,
  type MoleculeLengthUnit,
  type SourceLengthUnit,
  type Vector3Tuple,
} from "./types";

export type LAMMPSAtomStyle =
  | "automatic"
  | "atomic"
  | "charge"
  | "molecular"
  | "full";

export type LAMMPSLengthUnit =
  | "unspecified"
  | "angstrom"
  | "reduced"
  | "nanometer"
  | "picometer"
  | "meter"
  | "centimeter"
  | "micrometer"
  | "bohr";

export interface LAMMPSImportOptions {
  atomStyle?: LAMMPSAtomStyle;
  units?: LAMMPSLengthUnit;
  unwrapImages?: boolean;
  elementMapping?: string;
  /** 0 selects automatic capacity sampling; a positive value is a fixed stride. */
  frameStride?: number;
}

export const DEFAULT_LAMMPS_OPTIONS: Readonly<Required<LAMMPSImportOptions>> =
  Object.freeze({
    atomStyle: "automatic",
    units: "unspecified",
    unwrapImages: false,
    elementMapping: "",
    frameStride: 0,
  });

export interface LAMMPSReadControl {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

export interface LAMMPSDumpSource {
  name: string;
  blob: Blob;
}

interface ResolvedLAMMPSOptions {
  atomStyle: LAMMPSAtomStyle;
  units: LAMMPSLengthUnit;
  unwrapImages: boolean;
  elementMapping: string;
  frameStride: number;
}

interface InternalCell {
  origin: Vector3Tuple;
  a: Vector3Tuple;
  b: Vector3Tuple;
  c: Vector3Tuple;
  periodic: readonly [boolean, boolean, boolean];
}

interface DataRow {
  fields: string[];
  comment: string;
}

interface DumpRecord {
  id: number;
  type?: string;
  element?: string;
  molecule?: string;
  point: Vector3Tuple;
}

const DATA_SECTIONS = new Set([
  "Atoms",
  "Bonds",
  "Angles",
  "Dihedrals",
  "Impropers",
  "Masses",
  "Velocities",
  "Atom Type Labels",
  "Bond Type Labels",
  "Angle Type Labels",
  "Dihedral Type Labels",
  "Improper Type Labels",
  "Ellipsoids",
  "Lines",
  "Triangles",
  "Bodies",
  "Molecules",
]);

const UNIT_SCALE: Record<LAMMPSLengthUnit, number> = {
  unspecified: 1,
  angstrom: 1,
  reduced: 1,
  nanometer: 10,
  picometer: 0.01,
  meter: 1e10,
  centimeter: 1e8,
  micrometer: 1e4,
  bohr: 0.529177210903,
};

const UNIT_TITLE: Record<LAMMPSLengthUnit, string> = {
  unspecified: "未指定（保留原始数值）",
  angstrom: "Å（real / metal）",
  reduced: "约化长度（lj）",
  nanometer: "nm（nano）",
  picometer: "pm",
  meter: "m（si）",
  centimeter: "cm（cgs）",
  micrometer: "µm（micro）",
  bohr: "Bohr（electron）",
};

function resolveOptions(options: LAMMPSImportOptions = {}): ResolvedLAMMPSOptions {
  const result: ResolvedLAMMPSOptions = {
    atomStyle: options.atomStyle ?? DEFAULT_LAMMPS_OPTIONS.atomStyle,
    units: options.units ?? DEFAULT_LAMMPS_OPTIONS.units,
    unwrapImages: options.unwrapImages ?? DEFAULT_LAMMPS_OPTIONS.unwrapImages,
    elementMapping: options.elementMapping ?? DEFAULT_LAMMPS_OPTIONS.elementMapping,
    frameStride: options.frameStride ?? DEFAULT_LAMMPS_OPTIONS.frameStride,
  };
  if (
    !["automatic", "atomic", "charge", "molecular", "full"].includes(result.atomStyle)
  ) {
    throw new MoleculeParseError("UNSUPPORTED_FORMAT", "LAMMPS atom_style 选项无效。");
  }
  if (!(result.units in UNIT_SCALE)) {
    throw new MoleculeParseError("UNSUPPORTED_UNIT", "LAMMPS 长度单位选项无效。");
  }
  if (
    !Number.isSafeInteger(result.frameStride) ||
    result.frameStride < 0 ||
    result.frameStride > 1_000_000
  ) {
    throw new MoleculeParseError("CAPACITY_EXCEEDED", "LAMMPS 轨迹采样间隔无效。");
  }
  return result;
}

function datasetUnit(unit: LAMMPSLengthUnit): MoleculeLengthUnit {
  if (unit === "unspecified") return "raw";
  if (unit === "reduced") return "reduced";
  return "angstrom";
}

function sourceUnit(unit: LAMMPSLengthUnit): SourceLengthUnit {
  return unit;
}

function parts(line: string): { body: string; fields: string[]; comment: string } {
  const marker = line.indexOf("#");
  const body = (marker < 0 ? line : line.slice(0, marker)).trim();
  const comment = marker < 0 ? "" : line.slice(marker + 1).trim();
  return { body, fields: body ? body.split(/\s+/) : [], comment };
}

function numeric(raw: string, context: string): number {
  if (!raw || !raw.trim()) {
    throw new MoleculeParseError("INVALID_COORDINATE", context + " 缺少数值。");
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new MoleculeParseError(
      "INVALID_COORDINATE",
      context + " 包含无效数值“" + raw.slice(0, 40) + "”。",
    );
  }
  return value;
}

function integer(raw: string, context: string, positive = false): number {
  if (!/^[+-]?\d+$/.test(raw)) {
    throw new MoleculeParseError("INVALID_ATOM", context + " 必须是整数。");
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || (positive && value < 1)) {
    throw new MoleculeParseError("INVALID_ATOM", context + " 超出有效范围。");
  }
  return value;
}

function vector(fields: readonly string[], start: number, context: string): Vector3Tuple {
  if (fields.length < start + 3) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", context + " 的三维坐标列不完整。");
  }
  return [
    numeric(fields[start], context + " X"),
    numeric(fields[start + 1], context + " Y"),
    numeric(fields[start + 2], context + " Z"),
  ];
}

function add(left: Vector3Tuple, right: Vector3Tuple): Vector3Tuple {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function multiply(value: Vector3Tuple, scale: number): Vector3Tuple {
  const result: Vector3Tuple = [value[0] * scale, value[1] * scale, value[2] * scale];
  if (
    !result.every(
      (component) =>
        Number.isFinite(component) && Math.abs(component) < MAX_ABSOLUTE_COORDINATE,
    )
  ) {
    throw new MoleculeParseError(
      "INVALID_COORDINATE",
      "LAMMPS 坐标或晶胞数值无效，请检查长度单位。",
    );
  }
  return result;
}

function linearCombination(
  cell: InternalCell,
  value: Vector3Tuple,
  includeOrigin: boolean,
): Vector3Tuple {
  const point: Vector3Tuple = [
    cell.a[0] * value[0] + cell.b[0] * value[1] + cell.c[0] * value[2],
    cell.a[1] * value[0] + cell.b[1] * value[1] + cell.c[1] * value[2],
    cell.a[2] * value[0] + cell.b[2] * value[1] + cell.c[2] * value[2],
  ];
  return includeOrigin ? add(cell.origin, point) : point;
}

function determinant(cell: InternalCell): number {
  const [ax, ay, az] = cell.a;
  const [bx, by, bz] = cell.b;
  const [cx, cy, cz] = cell.c;
  return (
    ax * (by * cz - bz * cy) -
    bx * (ay * cz - az * cy) +
    cx * (ay * bz - az * by)
  );
}

function convertedCell(cell: InternalCell, factor: number): MoleculeCell {
  if (!Number.isFinite(determinant(cell)) || determinant(cell) <= 0) {
    throw new MoleculeParseError(
      "INVALID_CELL",
      "LAMMPS 晶胞必须是有效的右手坐标系。",
    );
  }
  return {
    origin: multiply(cell.origin, factor),
    a: multiply(cell.a, factor),
    b: multiply(cell.b, factor),
    c: multiply(cell.c, factor),
    periodic: cell.periodic,
  };
}

function imageFlags(fields: readonly string[]): Vector3Tuple {
  if (fields.length !== 3) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "LAMMPS image flags 必须有三列。");
  }
  return [
    integer(fields[0], "LAMMPS ix"),
    integer(fields[1], "LAMMPS iy"),
    integer(fields[2], "LAMMPS iz"),
  ];
}

function parseElementMapping(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const entry of text.split(/[\s,;]+/)) {
    if (!entry) continue;
    const fields = entry.split("=");
    const symbol = fields.length === 2 ? canonicalElementSymbol(fields[1]) : null;
    if (fields.length !== 2 || !fields[0] || !symbol) {
      throw new MoleculeParseError(
        "INVALID_ATOM",
        "元素映射请使用 1=C,2=H 这样的格式。",
      );
    }
    if (result.has(fields[0])) {
      throw new MoleculeParseError("INVALID_ATOM", "元素映射中有重复的原子类型。");
    }
    result.set(fields[0], symbol);
  }
  return result;
}

function atomCapacity(atomCount: number): void {
  if (!Number.isSafeInteger(atomCount) || atomCount < 1 || atomCount > MAX_ATOMS) {
    throw new MoleculeParseError(
      "CAPACITY_EXCEEDED",
      "LAMMPS 原子数量必须在 1 到 " + MAX_ATOMS.toLocaleString("zh-CN") + " 之间。",
    );
  }
}

/**
 * Parse a LAMMPS data file. The complete text is acceptable here because data
 * files describe one structure; large trajectories use the streaming reader.
 */
export function parseLAMMPSData(
  text: string,
  options: LAMMPSImportOptions = {},
): MoleculeDataset {
  const settings = resolveOptions(options);
  const factor = UNIT_SCALE[settings.units];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const title = lines[0]?.trim() || "LAMMPS data";
  const sections = new Map<string, DataRow[]>();
  let currentSection = "";
  let styleHint = "";
  let declaredAtoms: number | undefined;
  let declaredBonds: number | undefined;
  let low: Vector3Tuple = [-0.5, -0.5, -0.5];
  let high: Vector3Tuple = [0.5, 0.5, 0.5];
  let tilt: Vector3Tuple = [0, 0, 0];
  let avec: Vector3Tuple | undefined;
  let bvec: Vector3Tuple | undefined;
  let cvec: Vector3Tuple | undefined;
  let generalOrigin: Vector3Tuple = [0, 0, 0];

  for (const line of lines.slice(1)) {
    const parsed = parts(line);
    if (!parsed.body) continue;
    if (DATA_SECTIONS.has(parsed.body) || parsed.body.endsWith(" Coeffs")) {
      if (sections.has(parsed.body)) {
        throw new MoleculeParseError(
          "INCOMPLETE_RECORD",
          "LAMMPS data 存在重复的 " + parsed.body + " 段。",
        );
      }
      currentSection = parsed.body;
      sections.set(currentSection, []);
      if (currentSection === "Atoms") {
        styleHint = parsed.comment.split(/\s+/)[0]?.toLowerCase() ?? "";
      }
      continue;
    }
    if (currentSection) {
      sections.get(currentSection)?.push({
        fields: parsed.fields,
        comment: parsed.comment,
      });
      continue;
    }

    const fields = parsed.fields;
    if (fields.length === 2 && fields[1] === "atoms") {
      declaredAtoms = integer(fields[0], "LAMMPS atoms 数量");
    } else if (fields.length === 2 && fields[1] === "bonds") {
      declaredBonds = integer(fields[0], "LAMMPS bonds 数量");
      if (declaredBonds < 0) {
        throw new MoleculeParseError("INVALID_CONNECTIVITY", "LAMMPS bonds 数量无效。");
      }
    } else if (
      fields.length === 4 &&
      ["xlo", "ylo", "zlo"].includes(fields[2])
    ) {
      const axis = fields[2] === "xlo" ? 0 : fields[2] === "ylo" ? 1 : 2;
      const nextLow = [...low] as [number, number, number];
      const nextHigh = [...high] as [number, number, number];
      nextLow[axis] = numeric(fields[0], "LAMMPS cell lower bound");
      nextHigh[axis] = numeric(fields[1], "LAMMPS cell upper bound");
      low = nextLow;
      high = nextHigh;
    } else if (
      fields.length === 6 &&
      fields[3] === "xy" &&
      fields[4] === "xz" &&
      fields[5] === "yz"
    ) {
      tilt = vector(fields, 0, "LAMMPS tilt factors");
    } else if (fields.length === 4 && fields[3] === "avec") {
      avec = vector(fields, 0, "LAMMPS avec");
    } else if (fields.length === 4 && fields[3] === "bvec") {
      bvec = vector(fields, 0, "LAMMPS bvec");
    } else if (fields.length === 4 && fields[3] === "cvec") {
      cvec = vector(fields, 0, "LAMMPS cvec");
    } else if (
      fields.length === 5 &&
      fields[3] === "abc" &&
      fields[4] === "origin"
    ) {
      generalOrigin = vector(fields, 0, "LAMMPS abc origin");
    }
  }

  const atomRows = sections.get("Atoms");
  if (declaredAtoms === undefined || !atomRows || atomRows.length !== declaredAtoms) {
    throw new MoleculeParseError(
      "INCOMPLETE_RECORD",
      "LAMMPS data 的 atoms 数量与 Atoms 段不一致。",
    );
  }
  atomCapacity(declaredAtoms);

  let cell: InternalCell;
  if (avec || bvec || cvec) {
    if (!avec || !bvec || !cvec) {
      throw new MoleculeParseError(
        "INVALID_CELL",
        "LAMMPS 一般三斜晶胞需要完整的 avec、bvec、cvec。",
      );
    }
    cell = {
      origin: generalOrigin,
      a: avec,
      b: bvec,
      c: cvec,
      periodic: [true, true, true],
    };
  } else {
    cell = {
      origin: low,
      a: [high[0] - low[0], 0, 0],
      b: [tilt[0], high[1] - low[1], 0],
      c: [tilt[1], tilt[2], high[2] - low[2]],
      periodic: [true, true, true],
    };
  }
  const outputCell = convertedCell(cell, factor);

  let atomStyle: Exclude<LAMMPSAtomStyle, "automatic">;
  if (settings.atomStyle !== "automatic") atomStyle = settings.atomStyle;
  else if (styleHint === "bond" || styleHint === "angle") atomStyle = "molecular";
  else if (["atomic", "charge", "molecular", "full"].includes(styleHint)) {
    atomStyle = styleHint as Exclude<LAMMPSAtomStyle, "automatic">;
  } else if (styleHint) {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "暂不支持 atom_style " + styleHint + "。请选择 atomic、charge、molecular 或 full。",
    );
  } else if (atomRows.every((row) => row.fields.length === 5 || row.fields.length === 8)) {
    atomStyle = "atomic";
  } else {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "无法确定 Atoms 的列含义；请指定 atom_style，或在段标题写明 Atoms # atomic 等。",
    );
  }

  const labels = new Map<string, string>();
  for (const row of sections.get("Atom Type Labels") ?? []) {
    if (row.fields.length !== 2) {
      throw new MoleculeParseError("INVALID_ATOM", "Atom Type Labels 段无效。");
    }
    const type = integer(row.fields[0], "LAMMPS atom type", true);
    if (labels.has(row.fields[1])) {
      throw new MoleculeParseError("INVALID_ATOM", "Atom Type Labels 含重复标签。");
    }
    labels.set(row.fields[1], String(type));
  }
  const typeID = (raw: string): string => {
    const result = labels.get(raw) ?? raw;
    integer(result, "LAMMPS atom type", true);
    return result;
  };

  const typeElements = new Map<string, string>();
  const typeMasses: Record<string, number> = {};
  for (const row of sections.get("Masses") ?? []) {
    if (row.fields.length !== 2) {
      throw new MoleculeParseError("INVALID_ATOM", "LAMMPS Masses 段无效。");
    }
    const type = typeID(row.fields[0]);
    const mass = numeric(row.fields[1], "LAMMPS mass");
    if (mass <= 0 || typeMasses[type] !== undefined) {
      throw new MoleculeParseError("INVALID_ATOM", "LAMMPS Masses 段包含无效或重复类型。");
    }
    typeMasses[type] = mass;
    const commentElement = canonicalElementSymbol(row.comment);
    if (commentElement && commentElement === row.comment) {
      typeElements.set(type, commentElement);
    }
  }
  for (const [label, type] of labels) {
    const element = canonicalElementSymbol(label);
    if (element && element === label) typeElements.set(type, element);
  }
  for (const [rawType, element] of parseElementMapping(settings.elementMapping)) {
    typeElements.set(typeID(rawType), element);
  }

  const baseColumns =
    atomStyle === "atomic" ? 5 : atomStyle === "full" ? 7 : 6;
  const typeColumn = atomStyle === "molecular" || atomStyle === "full" ? 2 : 1;
  const xyzColumn = atomStyle === "atomic" ? 2 : atomStyle === "full" ? 4 : 3;
  const ids = new Set<number>();
  const records: Array<{ atom: MoleculeAtom; point: Vector3Tuple }> = [];
  for (const row of atomRows) {
    const fields = row.fields;
    const id = fields[0] ? integer(fields[0], "LAMMPS atom ID", true) : -1;
    if (
      (fields.length !== baseColumns && fields.length !== baseColumns + 3) ||
      ids.has(id)
    ) {
      throw new MoleculeParseError(
        "INVALID_ATOM",
        "LAMMPS Atoms 记录列数或原子 ID 无效，请检查 atom_style。",
      );
    }
    ids.add(id);
    const type = typeID(fields[typeColumn]);
    const molecule =
      atomStyle === "molecular" || atomStyle === "full" ? fields[1] : undefined;
    if (molecule !== undefined && integer(molecule, "LAMMPS molecule-ID") < 0) {
      throw new MoleculeParseError("INVALID_ATOM", "LAMMPS molecule-ID 无效。");
    }
    if (atomStyle === "charge" || atomStyle === "full") {
      numeric(fields[xyzColumn - 1], "LAMMPS charge");
    }
    let point = vector(fields, xyzColumn, "LAMMPS atom " + id);
    if (fields.length === baseColumns + 3 && settings.unwrapImages) {
      point = add(point, linearCombination(cell, imageFlags(fields.slice(-3)), false));
    } else if (fields.length === baseColumns + 3) {
      imageFlags(fields.slice(-3));
    }
    records.push({
      atom: {
        index: -1,
        serial: id,
        name: "Type " + type,
        element: typeElements.get(type) ?? "X",
        atomType: type,
        residueSequence: molecule,
      },
      point: multiply(point, factor),
    });
  }
  records.sort((left, right) => left.atom.serial - right.atom.serial);
  records.forEach((record, index) => {
    record.atom.index = index;
  });

  const atomLookup = new Map(records.map((record, index) => [record.atom.serial, index]));
  const bondRows = sections.get("Bonds") ?? [];
  if (
    (declaredBonds !== undefined && declaredBonds !== bondRows.length) ||
    bondRows.length > declaredAtoms * 16
  ) {
    throw new MoleculeParseError(
      "INVALID_CONNECTIVITY",
      "LAMMPS Bonds 数量与文件头不一致。",
    );
  }
  const bondIDs = new Set<number>();
  const bondMap = new Map<string, MoleculeBond>();
  for (const row of bondRows) {
    const fields = row.fields;
    if (fields.length !== 4) {
      throw new MoleculeParseError("INVALID_CONNECTIVITY", "LAMMPS Bonds 记录列数无效。");
    }
    const bondID = integer(fields[0], "LAMMPS bond ID", true);
    const firstID = integer(fields[2], "LAMMPS bond atom ID", true);
    const secondID = integer(fields[3], "LAMMPS bond atom ID", true);
    const first = atomLookup.get(firstID);
    const second = atomLookup.get(secondID);
    if (
      bondIDs.has(bondID) ||
      first === undefined ||
      second === undefined ||
      first === second
    ) {
      throw new MoleculeParseError(
        "INVALID_CONNECTIVITY",
        "LAMMPS Bonds 引用了无效的原子 ID 或重复键 ID。",
      );
    }
    bondIDs.add(bondID);
    const a = Math.min(first, second);
    const b = Math.max(first, second);
    const key = String(a) + ":" + String(b);
    if (bondMap.has(key)) {
      throw new MoleculeParseError("INVALID_CONNECTIVITY", "LAMMPS 含有重复的原子连接。");
    }
    bondMap.set(key, { a, b, source: "explicit" });
  }

  return {
    format: "lammps-data",
    title,
    unit: datasetUnit(settings.units),
    sourceUnit: sourceUnit(settings.units),
    atoms: records.map((record) => record.atom),
    frames: [{ label: title, positions: records.map((record) => record.point), cell: outputCell }],
    bonds: [...bondMap.values()].sort((left, right) => left.a - right.a || left.b - right.b),
    typeMasses: Object.keys(typeMasses).length ? typeMasses : undefined,
    coordinateNote:
      "LAMMPS data · " +
      atomStyle +
      " · " +
      UNIT_TITLE[settings.units] +
      (settings.unwrapImages ? " · 按 image flags 展开" : " · 保留文件坐标"),
  };
}

async function* blobLines(
  source: LAMMPSDumpSource,
  control: LAMMPSReadControl,
): AsyncGenerator<string> {
  const reader = source.blob.stream().getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let bytesRead = 0;
  let nextReport = 16 * 1024 * 1024;
  let completed = false;
  try {
    while (true) {
      control.signal?.throwIfAborted();
      const chunk = await reader.read();
      control.signal?.throwIfAborted();
      if (chunk.done) break;
      bytesRead += chunk.value.byteLength;
      buffer += decoder.decode(chunk.value, { stream: true });
      if (buffer.length > 1_048_576 && !buffer.includes("\n")) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "LAMMPS 文本单行超过 1 MiB。");
      }
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        let line = buffer.slice(0, newline);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        yield line;
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
      if (bytesRead >= nextReport) {
        const percent =
          source.blob.size > 0 ? Math.min(100, (bytesRead / source.blob.size) * 100) : 100;
        control.onProgress?.(
          "正在流式读取 " + source.name + "：" + percent.toFixed(1) + "%",
        );
        nextReport += 16 * 1024 * 1024;
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 1_048_576) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "LAMMPS 文本单行超过 1 MiB。");
    }
    if (buffer.length) {
      if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1);
      yield buffer;
    }
    completed = true;
  } catch (error) {
    if (control.signal?.aborted) throw control.signal.reason;
    if (error instanceof MoleculeParseError) throw error;
    throw new MoleculeParseError(
      "INCOMPLETE_RECORD",
      "LAMMPS 文本不是有效的 UTF-8，或读取过程中发生错误。",
    );
  } finally {
    if (!completed) {
      try {
        await reader.cancel();
      } catch {
        // The parse error or AbortSignal remains the actionable failure.
      }
    }
    reader.releaseLock();
  }
}

class NonEmptyLines {
  constructor(private readonly iterator: AsyncIterator<string>) {}

  async next(): Promise<string | undefined> {
    while (true) {
      const value = await this.iterator.next();
      if (value.done) return undefined;
      const trimmed = value.value.trim();
      if (trimmed) return trimmed;
    }
  }

  async take(context: string): Promise<string> {
    const line = await this.next();
    if (line === undefined) {
      throw new MoleculeParseError(
        "INCOMPLETE_RECORD",
        "LAMMPS 轨迹在" + context + "中途结束，文件可能未写完。",
      );
    }
    return line;
  }

  async expect(prefix: string): Promise<string> {
    const line = await this.take(prefix);
    if (line !== prefix && !line.startsWith(prefix + " ")) {
      throw new MoleculeParseError(
        "INCOMPLETE_RECORD",
        "LAMMPS 轨迹缺少 " + prefix + "。",
      );
    }
    return line;
  }
}

function periodicFlags(header: string, specialColumns: number): readonly [boolean, boolean, boolean] {
  const values = header.trim().split(/\s+/).slice(3 + specialColumns);
  if (values.length < 3) return [true, true, true];
  const flags = values.slice(0, 3).map((value) => value.toLowerCase().includes("p"));
  return [flags[0], flags[1], flags[2]];
}

async function parseDumpCell(lines: NonEmptyLines, header: string): Promise<InternalCell> {
  const rows = [
    await lines.take("BOX BOUNDS"),
    await lines.take("BOX BOUNDS"),
    await lines.take("BOX BOUNDS"),
  ];
  const bounds = rows.map((row) => row.split(/\s+/));
  if (header.includes("abc origin")) {
    if (!bounds.every((row) => row.length === 4)) {
      throw new MoleculeParseError(
        "INVALID_CELL",
        "LAMMPS 一般三斜晶胞需要 3 行四列数据。",
      );
    }
    return {
      origin: [
        numeric(bounds[0][3], "LAMMPS origin X"),
        numeric(bounds[1][3], "LAMMPS origin Y"),
        numeric(bounds[2][3], "LAMMPS origin Z"),
      ],
      a: vector(bounds[0], 0, "LAMMPS avec"),
      b: vector(bounds[1], 0, "LAMMPS bvec"),
      c: vector(bounds[2], 0, "LAMMPS cvec"),
      periodic: periodicFlags(header, 2),
    };
  }
  if (header.includes("xy xz yz")) {
    if (!bounds.every((row) => row.length === 3)) {
      throw new MoleculeParseError(
        "INVALID_CELL",
        "LAMMPS 限制三斜晶胞需要 3 行三列边界数据。",
      );
    }
    const xy = numeric(bounds[0][2], "LAMMPS xy");
    const xz = numeric(bounds[1][2], "LAMMPS xz");
    const yz = numeric(bounds[2][2], "LAMMPS yz");
    const xloBound = numeric(bounds[0][0], "LAMMPS xlo_bound");
    const xhiBound = numeric(bounds[0][1], "LAMMPS xhi_bound");
    const yloBound = numeric(bounds[1][0], "LAMMPS ylo_bound");
    const yhiBound = numeric(bounds[1][1], "LAMMPS yhi_bound");
    const zlo = numeric(bounds[2][0], "LAMMPS zlo");
    const zhi = numeric(bounds[2][1], "LAMMPS zhi");
    const xlo = xloBound - Math.min(0, xy, xz, xy + xz);
    const xhi = xhiBound - Math.max(0, xy, xz, xy + xz);
    const ylo = yloBound - Math.min(0, yz);
    const yhi = yhiBound - Math.max(0, yz);
    return {
      origin: [xlo, ylo, zlo],
      a: [xhi - xlo, 0, 0],
      b: [xy, yhi - ylo, 0],
      c: [xz, yz, zhi - zlo],
      periodic: periodicFlags(header, 3),
    };
  }
  if (!bounds.every((row) => row.length === 2)) {
    throw new MoleculeParseError(
      "INVALID_CELL",
      "LAMMPS 正交晶胞需要 3 行两列边界数据。",
    );
  }
  const low: Vector3Tuple = [
    numeric(bounds[0][0], "LAMMPS xlo"),
    numeric(bounds[1][0], "LAMMPS ylo"),
    numeric(bounds[2][0], "LAMMPS zlo"),
  ];
  const high: Vector3Tuple = [
    numeric(bounds[0][1], "LAMMPS xhi"),
    numeric(bounds[1][1], "LAMMPS yhi"),
    numeric(bounds[2][1], "LAMMPS zhi"),
  ];
  return {
    origin: low,
    a: [high[0] - low[0], 0, 0],
    b: [0, high[1] - low[1], 0],
    c: [0, 0, high[2] - low[2]],
    periodic: periodicFlags(header, 0),
  };
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function cloneAtoms(atoms: readonly MoleculeAtom[]): MoleculeAtom[] {
  return atoms.map((atom, index) => ({ ...atom, index }));
}

function filenameStem(name: string): string {
  return name.replace(/\.(?:lammpstrj|dump)$/i, "") || "LAMMPS trajectory";
}

/**
 * Stream one or more native LAMMPS custom dumps. Every source row is validated,
 * including frames dropped by sampling. Only selected frames plus the final raw
 * frame candidate remain resident.
 */
export async function readLAMMPSDumps(
  sources: readonly LAMMPSDumpSource[],
  structure?: MoleculeDataset,
  options: LAMMPSImportOptions = {},
  control: LAMMPSReadControl = {},
): Promise<MoleculeDataset> {
  if (!sources.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "没有可读取的 LAMMPS dump 文件。");
  }
  const settings = resolveOptions(options);
  const overrides = parseElementMapping(settings.elementMapping);
  const factor = UNIT_SCALE[settings.units];
  let atoms = structure ? cloneAtoms(structure.atoms) : [];
  let expectedIDs = atoms.map((atom) => atom.serial).sort((a, b) => a - b);
  if (new Set(expectedIDs).size !== expectedIDs.length) {
    throw new MoleculeParseError("INVALID_ATOM", "结构文件含重复原子序号。");
  }
  let frames: MoleculeFrame[] = [];
  let keptSourceIndices: number[] = [];
  let sourceFrameCount = 0;
  let stride = Math.max(1, settings.frameStride);
  let frameCapacity: number | undefined;
  let lastFrame: MoleculeFrame | undefined;
  let lastFrameSourceIndex = -1;
  const notes = new Set<string>();

  for (const source of sources) {
    control.signal?.throwIfAborted();
    control.onProgress?.("正在检查 LAMMPS 轨迹 " + source.name + "…");
    const iterator = blobLines(source, control)[Symbol.asyncIterator]();
    const lines = new NonEmptyLines(iterator);
    try {
      while (true) {
      control.signal?.throwIfAborted();
      const first = await lines.next();
      if (first === undefined) break;
      if (first === "ITEM: UNITS" || first === "ITEM: TIME") {
        await lines.take(first);
        continue;
      }
      if (first !== "ITEM: TIMESTEP") {
        throw new MoleculeParseError(
          "INCOMPLETE_RECORD",
          "LAMMPS 轨迹缺少 ITEM: TIMESTEP。",
        );
      }
      const timestepText = await lines.take("TIMESTEP");
      if (!/^[+-]?\d+$/.test(timestepText)) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "LAMMPS timestep 不是有效整数。");
      }
      const timestep = Number(timestepText);
      if (!Number.isSafeInteger(timestep)) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", "LAMMPS timestep 超出安全整数范围。");
      }
      await lines.expect("ITEM: NUMBER OF ATOMS");
      const atomCountText = await lines.take("NUMBER OF ATOMS");
      const atomCount = integer(atomCountText, "LAMMPS dump 原子数量", true);
      atomCapacity(atomCount);
      if (atoms.length && atoms.length !== atomCount) {
        throw new MoleculeParseError(
          "INCONSISTENT_FRAMES",
          "LAMMPS 轨迹各帧原子数量与结构不一致。",
        );
      }
      const maximum = Math.min(MAX_FRAMES, Math.floor(MAX_COORDINATES / atomCount));
      if (maximum < 1) {
        throw new MoleculeParseError(
          "CAPACITY_EXCEEDED",
          "LAMMPS 轨迹超过项目载入上限。",
        );
      }
      if (frameCapacity === undefined) frameCapacity = maximum;
      else if (frameCapacity !== maximum) {
        throw new MoleculeParseError(
          "INCONSISTENT_FRAMES",
          "LAMMPS 轨迹各帧原子数量不一致。",
        );
      }

      const boundsHeader = await lines.expect("ITEM: BOX BOUNDS");
      const rawCell = await parseDumpCell(lines, boundsHeader);
      const cell = convertedCell(rawCell, factor);
      const atomHeaderLine = await lines.expect("ITEM: ATOMS");
      const columns = atomHeaderLine.split(/\s+/).slice(2);
      const uniqueColumns = new Set(columns);
      const idColumn = columns.indexOf("id");
      if (columns.length !== uniqueColumns.size || idColumn < 0) {
        throw new MoleculeParseError(
          "INVALID_ATOM",
          "LAMMPS dump 必须包含唯一的 id 列。",
        );
      }
      const coordinateSets = [
        ["xu", "yu", "zu"],
        ["xsu", "ysu", "zsu"],
        ["x", "y", "z"],
        ["xs", "ys", "zs"],
      ] as const;
      const coordinateColumns = coordinateSets.find((set) =>
        set.every((name) => uniqueColumns.has(name)),
      );
      if (!coordinateColumns) {
        throw new MoleculeParseError(
          "INVALID_COORDINATE",
          "LAMMPS dump 需要 x/y/z、xs/ys/zs、xu/yu/zu 或 xsu/ysu/zsu 坐标列。",
        );
      }
      const scaled =
        coordinateColumns[0] === "xs" || coordinateColumns[0] === "xsu";
      const alreadyUnwrapped =
        coordinateColumns[0] === "xu" || coordinateColumns[0] === "xsu";
      const coordinateIndices = coordinateColumns.map((name) => columns.indexOf(name));
      const imageIndices = ["ix", "iy", "iz"].map((name) => columns.indexOf(name));
      const imageColumnCount = imageIndices.filter((index) => index >= 0).length;
      if (
        settings.unwrapImages &&
        !alreadyUnwrapped &&
        imageColumnCount !== 3
      ) {
        throw new MoleculeParseError(
          "INCOMPLETE_RECORD",
          "展开坐标需要 ix/iy/iz 或 xu/yu/zu 列。",
        );
      }
      if (imageColumnCount !== 0 && imageColumnCount !== 3) {
        throw new MoleculeParseError(
          "INCOMPLETE_RECORD",
          "LAMMPS image flags 必须同时包含 ix、iy、iz。",
        );
      }
      const typeColumn = columns.indexOf("type");
      const elementColumn = columns.indexOf("element");
      const moleculeColumn = columns.indexOf("mol");

      const sourceIndex = sourceFrameCount;
      sourceFrameCount += 1;
      let keep = sourceIndex % stride === 0;
      if (keep && frames.length >= maximum) {
        if (settings.frameStride !== 0) {
          throw new MoleculeParseError(
            "CAPACITY_EXCEEDED",
            "轨迹超出载入容量，请使用自动采样或增加采样间隔。",
          );
        }
        if (maximum === 1) keep = false;
        else {
          frames = frames.filter((_, index) => index % 2 === 0);
          keptSourceIndices = keptSourceIndices.filter((_, index) => index % 2 === 0);
          stride *= 2;
          keep = sourceIndex % stride === 0;
        }
      }

      const records: DumpRecord[] = [];
      const ids = new Set<number>();
      for (let rowIndex = 0; rowIndex < atomCount; rowIndex += 1) {
        const line = await lines.take("ATOMS");
        if (line.startsWith("ITEM:")) {
          throw new MoleculeParseError(
            "INCOMPLETE_RECORD",
            "LAMMPS dump 的原子帧在声明数量前结束。",
          );
        }
        const fields = line.split(/\s+/);
        if (fields.length !== columns.length) {
          throw new MoleculeParseError(
            "INCOMPLETE_RECORD",
            "LAMMPS dump 原子行的列数与 ITEM: ATOMS 不一致。",
          );
        }
        const id = integer(fields[idColumn], "LAMMPS dump atom ID", true);
        if (ids.has(id)) {
          throw new MoleculeParseError("INVALID_ATOM", "LAMMPS dump 同一帧存在重复原子 ID。");
        }
        ids.add(id);
        let point: Vector3Tuple = [
          numeric(fields[coordinateIndices[0]], "LAMMPS X"),
          numeric(fields[coordinateIndices[1]], "LAMMPS Y"),
          numeric(fields[coordinateIndices[2]], "LAMMPS Z"),
        ];
        if (scaled) point = linearCombination(rawCell, point, true);
        if (settings.unwrapImages && !alreadyUnwrapped) {
          const flags = imageFlags(imageIndices.map((index) => fields[index]));
          point = add(point, linearCombination(rawCell, flags, false));
        } else if (imageColumnCount === 3) {
          imageFlags(imageIndices.map((index) => fields[index]));
        }
        const rawElement = elementColumn >= 0 ? fields[elementColumn] : undefined;
        const element = rawElement ? canonicalElementSymbol(rawElement) : undefined;
        if (rawElement && (!element || !isKnownElement(element))) {
          throw new MoleculeParseError(
            "INVALID_ATOM",
            "LAMMPS element 列包含未知元素符号“" + rawElement + "”。",
          );
        }
        records.push({
          id,
          type: typeColumn >= 0 ? fields[typeColumn] : undefined,
          element: element ?? undefined,
          molecule: moleculeColumn >= 0 ? fields[moleculeColumn] : undefined,
          point: multiply(point, factor),
        });
      }
      records.sort((left, right) => left.id - right.id);
      const currentIDs = records.map((record) => record.id);
      if (!atoms.length) {
        atoms = records.map((record, index) => {
          const element = (record.type ? overrides.get(record.type) : undefined) ??
            record.element ??
            "X";
          return {
            index,
            serial: record.id,
            name: record.type ? "Type " + record.type : "Atom " + record.id,
            element,
            atomType: record.type,
            residueSequence: record.molecule,
          };
        });
        expectedIDs = currentIDs;
      } else if (
        currentIDs.length !== expectedIDs.length ||
        !currentIDs.every((id, index) => id === expectedIDs[index])
      ) {
        throw new MoleculeParseError(
          "INCONSISTENT_FRAMES",
          "LAMMPS dump 与结构或其他帧的原子 ID 集合不一致。",
        );
      }

      const recordByID = new Map(records.map((record) => [record.id, record]));
      const positions: Vector3Tuple[] = [];
      const atomTypes: string[] = [];
      const elements: string[] = [];
      for (const atom of atoms) {
        const record = recordByID.get(atom.serial);
        if (!record) {
          throw new MoleculeParseError(
            "INCONSISTENT_FRAMES",
            "LAMMPS dump 缺少结构中的原子 ID " + atom.serial + "。",
          );
        }
        const atomType = record.type ?? atom.atomType ?? "";
        const element =
          (atomType ? overrides.get(atomType) : undefined) ??
          record.element ??
          atom.element;
        positions.push(record.point);
        atomTypes.push(atomType);
        elements.push(element);
      }
      if (!frames.length) {
        atoms = atoms.map((atom, index) => ({
          ...atom,
          atomType: atomTypes[index] || undefined,
          element: elements[index],
          name:
            atom.name.startsWith("Type ") && atomTypes[index]
              ? "Type " + atomTypes[index]
              : atom.name,
        }));
      }
      const baseTypes = atoms.map((atom) => atom.atomType ?? "");
      const baseElements = atoms.map((atom) => atom.element);
      const parsedFrame: MoleculeFrame = {
        label: "Timestep " + timestep,
        positions,
        cell,
        timestep,
        atomTypes: sameStrings(atomTypes, baseTypes) ? undefined : atomTypes,
        elements: sameStrings(elements, baseElements) ? undefined : elements,
      };
      lastFrame = parsedFrame;
      lastFrameSourceIndex = sourceIndex;
      if (keep) {
        frames.push(parsedFrame);
        keptSourceIndices.push(sourceIndex);
      }
      notes.add(
        alreadyUnwrapped || settings.unwrapImages
          ? "展开坐标"
          : "文件原始坐标，未展开 PBC",
      );
      if (sourceFrameCount % 500 === 0) {
        control.onProgress?.(
          "已验证 " +
            sourceFrameCount.toLocaleString("zh-CN") +
            " 个原始帧，当前保留 " +
            frames.length.toLocaleString("zh-CN") +
            " 帧",
        );
      }
      }
    } finally {
      await iterator.return?.(undefined);
    }
  }

  if (!atoms.length || !lastFrame || frameCapacity === undefined) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "LAMMPS dump 中没有坐标帧。");
  }
  if (
    settings.frameStride === 0 &&
    keptSourceIndices[keptSourceIndices.length - 1] !== lastFrameSourceIndex
  ) {
    if (frames.length < frameCapacity) {
      frames.push(lastFrame);
      keptSourceIndices.push(lastFrameSourceIndex);
    } else {
      frames[frames.length - 1] = lastFrame;
      keptSourceIndices[keptSourceIndices.length - 1] = lastFrameSourceIndex;
    }
  }

  const automatic = settings.frameStride === 0;
  return {
    format: "lammps-dump",
    title: structure?.title || filenameStem(sources[0].name),
    unit: datasetUnit(settings.units),
    sourceUnit: sourceUnit(settings.units),
    atoms,
    frames,
    bonds: structure?.bonds.map((bond) => ({ ...bond })) ?? [],
    typeMasses: structure?.typeMasses ? { ...structure.typeMasses } : undefined,
    sampling: {
      sourceFrameCount,
      loadedFrameCount: frames.length,
      stride,
      automatic,
    },
    coordinateNote:
      "LAMMPS dump · " +
      UNIT_TITLE[settings.units] +
      " · " +
      [...notes].sort().join(" / ") +
      " · 每 " +
      stride +
      " 帧取 1 帧（原始 " +
      sourceFrameCount +
      " 帧，载入 " +
      frames.length +
      " 帧）",
  };
}
