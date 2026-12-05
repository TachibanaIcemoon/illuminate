import { uid, validateDrawing, type ChemicalDrawing } from "./types";
import { readMOL } from "./molFormat";
import { readCDXML } from "./cdxmlFormat";
import { readCDX } from "./cdxFormat";
export { writeMOL, readMOL, writeSDF } from "./molFormat";
export { writeCDXML, readCDXML } from "./cdxmlFormat";
export { writeCDX, readCDX } from "./cdxFormat";
export { ELEMENTS, xmlEscape, downloadFile } from "./fileUtilities";
export async function readDrawingFile(file: File): Promise<ChemicalDrawing[]> {
  if (file.size > 16 * 1024 * 1024) throw Error("单个结构文件最多16 MB。");
  const ext = file.name.split(".").pop()?.toLowerCase(),
    title = file.name.replace(/\.[^.]+$/, ""),
    text = ext === "cdx" ? "" : await file.text();
  let docs: ChemicalDrawing[];
  if (ext === "cdx")
    docs = [readCDX(new Uint8Array(await file.arrayBuffer()), title)];
  else if (ext === "cdxml") docs = [readCDXML(text, title)];
  else if (ext === "mol" || ext === "sdf")
    docs = text
      .split(/\$\$\$\$/)
      .filter((s) => s.trim())
      .map((s, i) =>
        readMOL(s.replace(/^\r?\n/, ""), i ? `${title} ${i + 1}` : title),
      );
  else if (ext === "json") {
    const parsed = JSON.parse(text);
    docs = (
      Array.isArray(parsed) ? parsed : (parsed.documents ?? [parsed])
    ).map((d: ChemicalDrawing) =>
      validateDrawing({
        ...d,
        id: uid(),
        updatedAt: new Date().toISOString(),
        warnings: d.warnings ?? [],
        annotations: d.annotations ?? [],
      }),
    );
  } else throw Error("请选择 MOL、SDF、CDXML、CDX 或 illuminate JSON。");
  if (docs.length > 200) throw Error("一次最多导入200个结构。");
  return docs.map((d) => ({
    ...d,
    sourceName: file.name,
    originals: [{ name: file.name, blob: file }],
  }));
}
