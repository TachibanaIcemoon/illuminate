import {
  MAX_ABSOLUTE_COORDINATE,
  MAX_ATOMS,
  MAX_COORDINATES,
  MAX_FRAMES,
  MoleculeParseError,
  type MoleculeFrame,
  type Vector3Tuple,
} from "./types";

export interface DcdReadControl {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

interface RecordRange {
  start: number;
  length: number;
}

class DcdRecords {
  readonly view: DataView;
  readonly littleEndian: boolean;
  offset = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    if (this.view.byteLength < 12) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 文件过短。");
    }
    if (this.view.getInt32(0, true) === 84) this.littleEndian = true;
    else if (this.view.getInt32(0, false) === 84) this.littleEndian = false;
    else {
      throw new MoleculeParseError(
        "UNSUPPORTED_FORMAT",
        "此 DCD 不是受支持的 32 位 Fortran 记录格式。",
      );
    }
  }

  int32(offset: number): number {
    if (offset < 0 || offset + 4 > this.view.byteLength) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 文件被截断。");
    }
    return this.view.getInt32(offset, this.littleEndian);
  }

  uint32(offset: number): number {
    if (offset < 0 || offset + 4 > this.view.byteLength) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 文件被截断。");
    }
    return this.view.getUint32(offset, this.littleEndian);
  }

  record(): RecordRange {
    const length = this.int32(this.offset);
    if (length < 0 || this.offset + length + 8 > this.view.byteLength) {
      throw new MoleculeParseError(
        "INCOMPLETE_RECORD",
        "DCD 记录长度无效或文件被截断。",
      );
    }
    const start = this.offset + 4;
    const end = start + length;
    if (this.int32(end) !== length) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 记录结束标记不匹配。");
    }
    this.offset = end + 4;
    return { start, length };
  }

  floats(range: RecordRange, count: number): number[] {
    if (range.length !== count * 4) {
      throw new MoleculeParseError(
        "INCONSISTENT_FRAMES",
        "DCD 坐标数量与拓扑不一致。",
      );
    }
    const result = new Array<number>(count);
    for (let index = 0; index < count; index += 1) {
      const value = this.view.getFloat32(range.start + index * 4, this.littleEndian);
      if (!Number.isFinite(value) || Math.abs(value) >= MAX_ABSOLUTE_COORDINATE) {
        throw new MoleculeParseError("INVALID_COORDINATE", "DCD 含无效或超范围坐标。");
      }
      result[index] = value;
    }
    return result;
  }
}

function ascii(view: DataView, start: number, length: number): string {
  let result = "";
  for (let index = 0; index < length; index += 1) {
    result += String.fromCharCode(view.getUint8(start + index));
  }
  return result;
}

/**
 * Parse standard 32-bit-record coordinate DCD data written by CHARMM, NAMD or
 * X-PLOR. Cell and optional fourth-dimension records are consumed; coordinates
 * remain exactly as stored.
 */
export function parseDcd(
  buffer: ArrayBuffer,
  atomCount: number,
  control: DcdReadControl = {},
): MoleculeFrame[] {
  if (!Number.isSafeInteger(atomCount) || atomCount < 1 || atomCount > MAX_ATOMS) {
    throw new MoleculeParseError("INVALID_ATOM", "DCD 需要有效的拓扑原子数量。");
  }
  control.signal?.throwIfAborted();
  const records = new DcdRecords(buffer);
  const header = records.record();
  if (header.length < 84 || ascii(records.view, header.start, 4) !== "CORD") {
    throw new MoleculeParseError(
      "UNSUPPORTED_FORMAT",
      "请选择坐标 DCD（CORD）；本版不读取速度轨迹。",
    );
  }

  const values = new Array<number>(20);
  for (let index = 0; index < 20; index += 1) {
    values[index] = records.int32(header.start + 4 + index * 4);
  }
  const declaredFrames = values[0];
  const startingStep = values[1];
  const stepInterval = values[2];
  const fixedAtomCount = values[8];
  const charmm = values[19] !== 0;
  const hasCell = charmm && values[10] !== 0;
  const hasFourthDimension = charmm && values[11] !== 0;
  if (fixedAtomCount < 0 || fixedAtomCount > atomCount) {
    throw new MoleculeParseError("INVALID_ATOM", "DCD 固定原子数量无效。");
  }

  records.record(); // title block
  const countRecord = records.record();
  if (countRecord.length !== 4 || records.uint32(countRecord.start) !== atomCount) {
    throw new MoleculeParseError("INCONSISTENT_FRAMES", "DCD 与结构的原子数量不一致。");
  }

  const freeAtomIndices: number[] = [];
  if (fixedAtomCount > 0) {
    const indexRecord = records.record();
    const freeCount = atomCount - fixedAtomCount;
    if (indexRecord.length !== freeCount * 4) {
      throw new MoleculeParseError("INVALID_ATOM", "DCD 自由原子索引记录无效。");
    }
    const unique = new Set<number>();
    for (let index = 0; index < freeCount; index += 1) {
      const atomIndex = records.uint32(indexRecord.start + index * 4) - 1;
      if (atomIndex < 0 || atomIndex >= atomCount || unique.has(atomIndex)) {
        throw new MoleculeParseError("INVALID_ATOM", "DCD 自由原子索引无效或重复。");
      }
      unique.add(atomIndex);
      freeAtomIndices.push(atomIndex);
    }
  }

  const capacity = Math.min(MAX_FRAMES, Math.floor(MAX_COORDINATES / atomCount));
  const frames: MoleculeFrame[] = [];
  while (records.offset < records.view.byteLength) {
    control.signal?.throwIfAborted();
    if (frames.length >= capacity) {
      throw new MoleculeParseError(
        "CAPACITY_EXCEEDED",
        "DCD 轨迹超过项目载入上限，请截取较短轨迹。",
      );
    }
    if (hasCell) {
      const cellRecord = records.record();
      if (cellRecord.length !== 48 && cellRecord.length !== 56) {
        throw new MoleculeParseError("INVALID_CELL", "DCD 晶胞记录格式不受支持。");
      }
    }
    const coordinateCount =
      fixedAtomCount > 0 && frames.length > 0
        ? freeAtomIndices.length
        : atomCount;
    const xs = records.floats(records.record(), coordinateCount);
    const ys = records.floats(records.record(), coordinateCount);
    const zs = records.floats(records.record(), coordinateCount);
    if (hasFourthDimension) records.record();

    const positions: Vector3Tuple[] =
      fixedAtomCount > 0 && frames.length > 0
        ? frames[0].positions.map((point) => [point[0], point[1], point[2]])
        : Array.from({ length: atomCount }, () => [0, 0, 0] as Vector3Tuple);
    for (let index = 0; index < coordinateCount; index += 1) {
      const atomIndex =
        fixedAtomCount > 0 && frames.length > 0 ? freeAtomIndices[index] : index;
      positions[atomIndex] = [xs[index], ys[index], zs[index]];
    }
    const frameIndex = frames.length;
    const timestep =
      Number.isSafeInteger(startingStep) &&
      Number.isSafeInteger(stepInterval) &&
      Number.isSafeInteger(startingStep + frameIndex * stepInterval)
        ? startingStep + frameIndex * stepInterval
        : undefined;
    frames.push({
      label: "Frame " + (frameIndex + 1),
      positions,
      timestep,
    });
    if (frameIndex % 250 === 0) {
      control.onProgress?.("正在读取 DCD：已验证 " + (frameIndex + 1) + " 帧");
    }
  }

  if (!frames.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 中没有坐标帧。");
  }
  if (declaredFrames > 0 && frames.length < declaredFrames) {
    throw new MoleculeParseError(
      "INCOMPLETE_RECORD",
      "DCD 轨迹不完整：声明 " + declaredFrames + " 帧，实际只有 " + frames.length + " 帧。",
    );
  }
  return frames;
}

export async function readDcd(
  blob: Blob,
  atomCount: number,
  control: DcdReadControl = {},
): Promise<MoleculeFrame[]> {
  control.signal?.throwIfAborted();
  control.onProgress?.("正在读取 DCD 二进制数据…");
  const buffer = await blob.arrayBuffer();
  control.signal?.throwIfAborted();
  return parseDcd(buffer, atomCount, control);
}
