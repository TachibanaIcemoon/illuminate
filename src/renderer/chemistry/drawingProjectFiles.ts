import type { DrawingToolsAdapter } from "./drawingTools";
import { booleanValue, enumValue, knownKeys } from "../ai/toolContracts";
import { clone, validateDrawing, type ChemicalDrawing } from "./types";
import { readDrawingFile, writeCDX, writeCDXML, writeMOL, writeSDF } from "./formats";
import { receipt, text } from "./assistantArguments";
export async function importProjectDrawing(a: DrawingToolsAdapter, p: Record<string, unknown>, signal: AbortSignal) {
  knownKeys(p, ["path"]);
  if (!a.projectFiles) throw Error("请在桌面程序中使用项目文件导入。");
  const input = await a.projectFiles.read(a.projectID, text(p.path, "path", 500));
  a.assert(signal);
  const file = new File([new Uint8Array(input.bytes).buffer], input.name);
  let drawings: ChemicalDrawing[];
  if (/\.(smi|smiles)$/i.test(file.name)) {
    if (!a.chemical) throw Error("没有可用的SMILES计算引擎。");
    const lines = (await file.text()).split(/\r?\n/).filter(v => v.trim());
    if (lines.length > 200) throw Error("一次最多导入200条SMILES。");
    drawings = [];
    for (const line of lines) {
      const [smiles, ...title] = line.trim().split(/\s+/);
      const response = await a.chemical("read_smiles", undefined, { smiles, title: title.join(" ") || file.name }, signal);
      a.assert(signal); if (!response.drawing) throw Error("SMILES未生成结构。");
      drawings.push(validateDrawing({ ...response.drawing, sourceName: file.name, originals: [{ name: file.name, blob: file }] }));
    }
  } else drawings = await readDrawingFile(file);
  if (!drawings.length) throw Error("文件中没有可导入的结构。");
  a.assert(signal);
  if (a.commitBatch) await a.commitBatch([], drawings, signal);
  else { drawings.forEach(d => a.add(d)); await a.flush(); }
  a.assert(signal);
  return receipt({ saved: true, projectID: a.projectID, path: input.path, drawings: drawings.map(d => ({ id: d.id, title: d.title, atoms: d.atoms.length, bonds: d.bonds.length, warnings: d.warnings })) });
}

export async function exportProjectDrawing(a: DrawingToolsAdapter, p: Record<string, unknown>, signal: AbortSignal) {
  knownKeys(p, ["path", "format", "three_d"]);
  if (!a.projectFiles) throw Error("请在桌面程序中使用项目文件导出。");
  const original = a.current(); if (!original) throw Error("请先选择结构。");
  const format = enumValue(p.format, ["cdx", "cdxml", "mol", "sdf", "smi", "json", "svg", "png"] as const, "format");
  const path = text(p.path, "path", 500), threeD = booleanValue(p.three_d ?? false, "three_d");
  const drawing = clone(original), encoder = new TextEncoder();
  let bytes: Uint8Array;
  if (format === "cdx") bytes = writeCDX(drawing);
  else if (format === "cdxml") bytes = encoder.encode(writeCDXML(drawing));
  else if (format === "json") bytes = encoder.encode(JSON.stringify({ ...drawing, originals: undefined }, null, 2));
  else if (format === "mol" || format === "sdf") {
    const source = threeD && drawing.conformer ? { ...drawing, atoms: drawing.conformer.atoms, bonds: drawing.conformer.bonds } : drawing;
    if (threeD && source.atoms.some(v => !v.position)) throw Error("尚无有效三维构象，请先build3d。");
    bytes = encoder.encode(format === "sdf" ? writeSDF(source, threeD) : writeMOL(source, threeD));
  } else if (format === "smi") {
    if (!a.chemical) throw Error("没有可用的SMILES计算引擎。");
    const response = await a.chemical("write_smiles", drawing, {}, signal);
    if (!response.text) throw Error("未生成SMILES。"); bytes = encoder.encode(`${response.text}\t${drawing.title}\n`);
  } else bytes = await (await import("./drawingExport")).drawingImageBytes(drawing, format);
  a.assert(signal);
  const result = await a.projectFiles.write(a.projectID, path, bytes);
  a.assert(signal);
  return receipt({ saved: true, projectID: a.projectID, id: drawing.id, format, ...result });
}

