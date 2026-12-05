import { elementFromGroAtomName } from "./elements";
import {
  MAX_ATOMS,
  MoleculeParseError,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeDataset,
} from "./types";

function lines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** Parse the atom identities and explicit bonds from a CHARMM/NAMD PSF topology. */
export function parsePsf(text: string): MoleculeDataset {
  const source = lines(text);
  const atomHeader = source.findIndex((line) => line.includes("!NATOM"));
  if (atomHeader < 0) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "PSF 缺少 NATOM 段。");
  }
  const atomCount = Number(source[atomHeader].trim().split(/\s+/)[0]);
  if (!Number.isSafeInteger(atomCount) || atomCount < 1) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "PSF NATOM 数量无效。");
  }
  if (atomCount > MAX_ATOMS) {
    throw new MoleculeParseError("CAPACITY_EXCEEDED", "PSF 原子数量超过本阶段上限。");
  }
  if (atomHeader + atomCount >= source.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "PSF NATOM 记录不完整。");
  }

  const atoms: MoleculeAtom[] = [];
  for (let offset = 1; offset <= atomCount; offset += 1) {
    const columns = source[atomHeader + offset].trim().split(/\s+/);
    const serial = Number(columns[0]);
    if (
      columns.length < 8 ||
      !Number.isSafeInteger(serial) ||
      serial !== offset ||
      !columns[4]
    ) {
      throw new MoleculeParseError("INVALID_ATOM", "PSF 第 " + offset + " 个原子记录无效。");
    }
    const element = elementFromGroAtomName(columns[4], columns[3]);
    if (!element) {
      throw new MoleculeParseError(
        "INVALID_ATOM",
        "无法从 PSF 原子名称“" + columns[4] + "”识别元素。",
      );
    }
    atoms.push({
      index: offset - 1,
      serial,
      name: columns[4],
      element,
      atomType: columns[5] || undefined,
      chain: columns[1] || undefined,
      residueSequence: columns[2] || undefined,
      residueName: columns[3] || undefined,
    });
  }

  const bondHeader = source.findIndex((line) => line.includes("!NBOND"));
  const bondMap = new Map<string, MoleculeBond>();
  if (bondHeader >= 0) {
    const bondCount = Number(source[bondHeader].trim().split(/\s+/)[0]);
    if (
      !Number.isSafeInteger(bondCount) ||
      bondCount < 0 ||
      bondCount > atomCount * 16
    ) {
      throw new MoleculeParseError("INVALID_CONNECTIVITY", "PSF NBOND 数量无效。");
    }
    const values: number[] = [];
    for (let index = bondHeader + 1; index < source.length; index += 1) {
      if (source[index].includes("!")) break;
      for (const token of source[index].trim().split(/\s+/)) {
        if (!token) continue;
        const value = Number(token);
        if (!Number.isSafeInteger(value)) {
          throw new MoleculeParseError("INVALID_CONNECTIVITY", "PSF NBOND 含有无效索引。");
        }
        values.push(value);
      }
    }
    if (values.length !== bondCount * 2) {
      throw new MoleculeParseError("INCOMPLETE_RECORD", "PSF NBOND 记录数量不完整或有多余数据。");
    }
    for (let index = 0; index < bondCount; index += 1) {
      const first = values[index * 2] - 1;
      const second = values[index * 2 + 1] - 1;
      if (
        first < 0 ||
        second < 0 ||
        first >= atomCount ||
        second >= atomCount ||
        first === second
      ) {
        throw new MoleculeParseError("INVALID_CONNECTIVITY", "PSF 键索引无效。");
      }
      const a = Math.min(first, second);
      const b = Math.max(first, second);
      const key = String(a) + ":" + String(b);
      if (bondMap.has(key)) {
        throw new MoleculeParseError("INVALID_CONNECTIVITY", "PSF 含有重复的原子连接。");
      }
      bondMap.set(key, { a, b, source: "explicit" });
    }
  }

  return {
    format: "psf",
    title: "PSF topology",
    unit: "angstrom",
    sourceUnit: "angstrom",
    atoms,
    frames: [],
    bonds: [...bondMap.values()].sort((left, right) => left.a - right.a || left.b - right.b),
  };
}
