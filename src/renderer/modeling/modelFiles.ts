import type { AtomicRequest, AtomicResponse } from "./engine";
import {
  modelFromMOL, modelToMOL, readPDB, readPOSCAR, readXYZ, requiresXYZEngine,
  writePDB, writePOSCAR, writeXYZ,
} from "./formats";
import { validateStructure, type AtomicStructure } from "./types";
import { decodeText } from "../scientific/archive";

export type ModelPerformer = (
  request: AtomicRequest,
  signal?: AbortSignal,
) => Promise<AtomicResponse>;

/** Shared by the import button and project-file agent tools. */
export async function readModelFile(
  name: string,
  bytes: Uint8Array,
  perform: ModelPerformer,
  signal?: AbortSignal,
): Promise<AtomicStructure> {
  signal?.throwIfAborted();
  if (bytes.byteLength > 16 * 1024 * 1024) throw Error("三维结构文件超过16MB。");
  const content = decodeText(bytes),
    ext = name.split(".").pop()?.toLowerCase() ?? "",
    title = name.replace(/\.[^.]+$/, "");
  let result: AtomicStructure;
  if ((ext === "xyz" || ext === "extxyz") && !requiresXYZEngine(content))
    result = readXYZ(content, title);
  else if (ext === "poscar" || ext === "vasp" || /^poscar$/i.test(name))
    result = readPOSCAR(content, title);
  else if (ext === "pdb" && !/^CRYST1/m.test(content))
    result = readPDB(content, title);
  else if (ext === "mol" || ext === "sdf") result = modelFromMOL(content, title);
  else if (ext === "json") result = validateStructure(JSON.parse(content));
  else {
    if (!["xyz", "extxyz", "cif", "pdb"].includes(ext))
      throw Error("三维导入支持JSON、XYZ/extxyz、POSCAR/VASP、CIF、PDB和MOL/SDF。");
    const response = await perform({ operation: "read", format: ext, content }, signal);
    if (!response.structure) throw Error("引擎没有返回有效结构。");
    result = validateStructure({ ...response.structure, title, warnings: response.warnings });
    if ((ext === "xyz" || ext === "extxyz") && requiresXYZEngine(content))
      result.warnings = [...(result.warnings ?? []), "扩展XYZ由ASE读取电荷、标签与可表示的约束；其他附加属性以保留的原文件为准。"];
  }
  signal?.throwIfAborted();
  return result;
}

export const modelExportFormats = ["json", "xyz", "extxyz", "poscar", "vasp", "cif", "pdb", "mol", "sdf"] as const;
export type ModelExportFormat = typeof modelExportFormats[number];

export async function writeModelFile(
  structure: AtomicStructure,
  format: ModelExportFormat,
  perform: ModelPerformer,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  signal?.throwIfAborted();
  const doc = validateStructure(structure), warnings: string[] = [];
  let content: string;
  if (format === "json") content = JSON.stringify({ ...doc, originals: undefined }, null, 2);
  else if (format === "mol" || format === "sdf") {
    content=modelToMOL(doc,format);
    if (doc.atoms.some(a=>a.fixed.some(Boolean) || a.tag!==0))
      warnings.push("MOL/SDF 不保存原子约束与标签，完整状态请用 JSON。");
  }
  else if (format === "xyz" || format === "extxyz") content = writeXYZ(doc);
  else if (format === "poscar" || format === "vasp") {
    content = writePOSCAR(doc);
    warnings.push("POSCAR保存几何、元素与可表示的坐标约束，不含计算设置或势文件。");
  } else if (format === "pdb") {
    content = writePDB(doc);
    warnings.push("PDB不保存illuminate身份、固定坐标约束及部分键级；完整编辑状态请同时导出JSON/extxyz。");
  } else {
    const response = await perform({ operation: "write", format, structure: { ...doc, originals: undefined } }, signal);
    if (!response.text) throw Error("引擎未生成导出文件。");
    content = response.text;
    warnings.push(...(response.warnings ?? []));
  }
  signal?.throwIfAborted();
  return { bytes: new TextEncoder().encode(content), warnings };
}
