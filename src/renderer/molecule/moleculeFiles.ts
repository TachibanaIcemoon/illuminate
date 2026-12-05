import { readDcd } from "./dcd";
import {
  type LAMMPSImportOptions,
  parseLAMMPSData,
  readLAMMPSDumps,
} from "./lammps";
import {
  formatFromFilename,
  parseMoleculeText,
  validateMoleculeDataset,
} from "./parsers";
import {
  MAX_COORDINATES,
  MAX_FRAMES,
  MoleculeParseError,
  type MoleculeDataset,
  type MoleculeFormat,
} from "./types";

export interface MoleculeSourceFile {
  name: string;
  blob: Blob;
}

export interface MoleculeReadControl {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

interface ClassifiedFile extends MoleculeSourceFile {
  format: MoleculeFormat;
}

const naturalOrder = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function titleFromFilename(filename: string): string {
  return filename.replace(/\.[^.]+$/, "") || "Molecule";
}

async function readText(
  file: MoleculeSourceFile,
  control: MoleculeReadControl,
): Promise<string> {
  control.signal?.throwIfAborted();
  control.onProgress?.("正在读取 " + file.name + "…");
  const text = await file.blob.text();
  control.signal?.throwIfAborted();
  return text;
}

async function readStructure(
  file: ClassifiedFile,
  options: LAMMPSImportOptions,
  control: MoleculeReadControl,
): Promise<MoleculeDataset> {
  const text = await readText(file, control);
  const dataset =
    file.format === "lammps-data"
      ? parseLAMMPSData(text, options)
      : parseMoleculeText(text, file.format);
  if (dataset.title === "PSF topology") dataset.title = titleFromFilename(file.name);
  validateMoleculeDataset(dataset, { allowEmptyFrames: file.format === "psf" });
  return dataset;
}

/** Bind ARC coordinates by parsed atom order while retaining a supplied topology's stable IDs and bonds. */
async function readArcSelection(
  arcs: readonly ClassifiedFile[],
  structures: readonly ClassifiedFile[],
  options: LAMMPSImportOptions,
  control: MoleculeReadControl,
): Promise<MoleculeDataset> {
  const psfs = structures.filter((file) => file.format === "psf");
  const coordinates = structures.filter((file) => file.format !== "psf");
  if (psfs.length > 1 || coordinates.length > 1 || psfs.length && coordinates.some((file) => file.format === "lammps-data")) {
    throw new MoleculeParseError("UNSUPPORTED_FORMAT", "ARC 可配一份结构文件及一份 PSF；LAMMPS data 已含拓扑，不能再配 PSF。" );
  }
  const orderedStructures = [...psfs, ...coordinates];
  let topology: MoleculeDataset | undefined;
  for (const file of orderedStructures) {
    const next = await readStructure(file, options, control);
    if (topology) {
      if (topology.atoms.length !== next.atoms.length) {
        throw new MoleculeParseError("INCONSISTENT_FRAMES", "拓扑与结构的原子数量不一致。" );
      }
      topology = { ...topology, atoms: topology.atoms.map((atom, index) => ({ ...atom, element: next.atoms[index].element })) };
    } else topology = next;
  }

  let first: MoleculeDataset | undefined;
  const frames: MoleculeDataset["frames"] = [];
  for (const file of arcs) {
    const next = await readStructure(file, options, control);
    control.signal?.throwIfAborted();
    if (topology && topology.atoms.length !== next.atoms.length) {
      throw new MoleculeParseError("INCONSISTENT_FRAMES", "ARC 与结构的原子数量不一致。" );
    }
    if (first) {
      if (JSON.stringify(first.atoms) !== JSON.stringify(next.atoms)) {
        throw new MoleculeParseError("INCONSISTENT_FRAMES", "多个 ARC 文件的原子标识、类型或顺序不一致。" );
      }
      if (JSON.stringify(first.bonds) !== JSON.stringify(next.bonds)) {
        throw new MoleculeParseError("INCONSISTENT_FRAMES", "多个 ARC 文件的显式拓扑改变；当前仅支持固定拓扑轨迹。" );
      }
      if (!!first.frames[0].cell !== !!next.frames[0].cell) {
        throw new MoleculeParseError("INCONSISTENT_FRAMES", "多个 ARC 文件的周期晶胞记录不一致。" );
      }
    } else first = next;
    if (frames.length + next.frames.length > MAX_FRAMES || (frames.length + next.frames.length) * next.atoms.length > MAX_COORDINATES) {
      throw new MoleculeParseError("CAPACITY_EXCEEDED", "合并 ARC 超出轨迹容量，请缩短所选轨迹。" );
    }
    for (const frame of next.frames) frames.push({ ...frame, label: arcs.length > 1 ? `${file.name} · ${frame.label}` : frame.label });
  }
  if (!first) throw new MoleculeParseError("INCOMPLETE_RECORD", "没有完整 ARC 轨迹。" );
  const ordered = [...orderedStructures, ...arcs];
  const result: MoleculeDataset = {
    ...first,
    title: topology?.title || first.title,
    // ARC Cartesian positions and cells are always in Å, independently of a topology's old coordinate units.
    unit: first.unit,
    sourceUnit: first.sourceUnit,
    atoms: topology ? topology.atoms.map((atom, index) => ({ ...atom, element: first!.atoms[index].element })) : first.atoms,
    bonds: topology?.bonds.length ? topology.bonds : first.bonds,
    typeMasses: topology?.typeMasses,
    frames,
    sourceFiles: ordered.map((file) => file.name),
    sourceFormats: ordered.map((file) => file.format),
    coordinateNote: `${first.coordinateNote ?? "ARC 笛卡尔坐标 Å。"}${topology ? " 结构/拓扑按解析后原子顺序与 ARC 坐标绑定；保留结构 serial 和已有显式键。" : ""}${arcs.length > 1 ? " 多个 ARC 按文件名自然顺序合并，逐文件核对原子身份和显式拓扑。" : ""}`,
  };
  validateMoleculeDataset(result);
  return result;
}

/**
 * Read a complete local molecule selection. A selection can contain one
 * structure/topology plus naturally ordered ARC, DCD or LAMMPS dump trajectories.
 */
export async function readMoleculeFiles(
  files: readonly MoleculeSourceFile[],
  options: LAMMPSImportOptions = {},
  control: MoleculeReadControl = {},
): Promise<MoleculeDataset> {
  control.signal?.throwIfAborted();
  if (!files.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "请至少选择一个分子文件。");
  }
  const classified: ClassifiedFile[] = files.map((file) => ({
    ...file,
    format: formatFromFilename(file.name),
  }));
  const arcFiles = classified.filter((file) => file.format === "arc")
    .sort((left, right) => naturalOrder.compare(left.name, right.name));
  const dcdFiles = classified
    .filter((file) => file.format === "dcd")
    .sort((left, right) => naturalOrder.compare(left.name, right.name));
  const dumpFiles = classified
    .filter((file) => file.format === "lammps-dump")
    .sort((left, right) => naturalOrder.compare(left.name, right.name));
  const structureFiles = classified.filter(
    (file) => file.format !== "dcd" && file.format !== "lammps-dump" && file.format !== "arc",
  );

  if ([arcFiles, dcdFiles, dumpFiles].filter((family) => family.length).length > 1) {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "ARC、DCD 和 LAMMPS dump 轨迹须分别建立项目，不能混合导入或追加。",
    );
  }
  if (arcFiles.length) return readArcSelection(arcFiles, structureFiles, options, control);
  if (structureFiles.length > 1) {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "一次导入只允许一个结构或拓扑文件；不同批数据请建立不同项目。",
    );
  }
  if (!dcdFiles.length && !dumpFiles.length) {
    if (structureFiles.length !== 1 || classified.length !== 1) {
      throw new MoleculeParseError("UNSUPPORTED_FORMAT", "无法确定文件组合。");
    }
    const result = await readStructure(structureFiles[0], options, control);
    if (!result.frames.length) {
      throw new MoleculeParseError(
        "INCOMPLETE_RECORD",
        "PSF 只含拓扑；请同时选择匹配的 DCD 坐标轨迹。",
      );
    }
    result.sourceFiles = [structureFiles[0].name];
    result.sourceFormats = [structureFiles[0].format];
    validateMoleculeDataset(result);
    return result;
  }

  const structure = structureFiles.length
    ? await readStructure(structureFiles[0], options, control)
    : undefined;

  if (dumpFiles.length) {
    const result = await readLAMMPSDumps(dumpFiles, structure, options, control);
    const ordered = [...structureFiles, ...dumpFiles];
    result.sourceFiles = ordered.map((file) => file.name);
    result.sourceFormats = ordered.map((file) => file.format);
    validateMoleculeDataset(result);
    return result;
  }

  if (!structure) {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "DCD 不含原子身份；请同时选择匹配的 PSF、PDB 或其他结构文件。",
    );
  }
  const frames = [];
  for (const file of dcdFiles) {
    control.signal?.throwIfAborted();
    const next = await readDcd(file.blob, structure.atoms.length, {
      signal: control.signal,
      onProgress: (message) => control.onProgress?.(file.name + " · " + message),
    });
    for (const frame of next) {
      if (
        frames.length >= MAX_FRAMES ||
        (frames.length + 1) * structure.atoms.length > MAX_COORDINATES
      ) {
        throw new MoleculeParseError(
          "CAPACITY_EXCEEDED",
          "DCD 轨迹组合超过项目载入上限。",
        );
      }
      frames.push({
        ...frame,
        label:
          dcdFiles.length > 1 ? file.name + " · " + frame.label : frame.label,
      });
    }
  }
  const ordered = [...structureFiles, ...dcdFiles];
  const result: MoleculeDataset = {
    format: "dcd",
    title: structure.title || titleFromFilename(structureFiles[0].name),
    unit: structure.unit,
    sourceUnit: structure.sourceUnit,
    atoms: structure.atoms.map((atom, index) => ({ ...atom, index })),
    frames,
    bonds: structure.bonds.map((bond) => ({ ...bond })),
    typeMasses: structure.typeMasses ? { ...structure.typeMasses } : undefined,
    sourceFiles: ordered.map((file) => file.name),
    sourceFormats: ordered.map((file) => file.format),
    coordinateNote: "DCD coordinates · 32-bit CORD records",
  };
  validateMoleculeDataset(result);
  return result;
}
