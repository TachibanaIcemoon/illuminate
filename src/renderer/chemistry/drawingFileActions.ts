import type { RefObject } from "react";
import { LEGACY_DOCUMENT_BRAND } from "../../shared/legacy-format";
import { saveDocument } from "../workbench/persistence";
import type { ModelingSceneHandle } from "../modeling/ModelingScene";
import { drawingToStructure } from "../modeling/types";
import type { useAtomicScope } from "../modeling/useAtomicScope";
import type { DrawingCanvasHandle, DrawingSelection } from "./DrawingCanvas";
import { pasteFragment } from "./editing";
import { downloadFile, readCDXML, readDrawingFile, readMOL, writeCDX, writeCDXML, writeMOL, writeSDF } from "./formats";
import { clone, uid, validateDrawing, type ChemicalDrawing } from "./types";
import type { useDocuments } from "./useDocuments";

interface DrawingFileActionsOptions {
  projectID: string;
  doc: ChemicalDrawing | undefined;
  view: string;
  store: ReturnType<typeof useDocuments<ChemicalDrawing>>;
  operation: RefObject<number>;
  clipboard: RefObject<{ text: string; drawing: ChemicalDrawing } | undefined>;
  canvas: RefObject<DrawingCanvasHandle | null>;
  scene: RefObject<ModelingSceneHandle | null>;
  selection: DrawingSelection;
  chemicalRequest: ReturnType<typeof useAtomicScope>["chemical"];
  fromSmiles(text: string, title?: string, signal?: AbortSignal): Promise<ChemicalDrawing>;
  edit(action: ChemicalDrawing | ((drawing: ChemicalDrawing) => ChemicalDrawing)): void;
  erase(selection?: DrawingSelection): void;
  select(selection: DrawingSelection): void;
  setBusy(busy: boolean): void;
  setNotice(notice: string): void;
  fail(error: unknown): void;
}

/** File and clipboard actions retain the render's document/selection while
 * epoch and operation refs reject results belonging to an earlier project. */
export function createDrawingFileActions({
  projectID, doc, view, store, operation, clipboard, canvas, scene, selection,
  chemicalRequest, fromSmiles, edit, erase, select, setBusy, setNotice, fail,
}: DrawingFileActionsOptions) {
  const importFiles = async (files: File[]) => {
    const epoch = store.epoch.current,
      token = ++operation.current;
    setBusy(true);
    store.setError("");
    try {
      for (const file of files) {
        let drawings: ChemicalDrawing[];
        if (/\.(smi|smiles)$/i.test(file.name)) {
          if (file.size > 1024 * 1024) throw Error("SMILES文件最多1 MB。");
          const lines = (await file.text())
            .split(/\r?\n/)
            .filter((s) => s.trim());
          if (lines.length > 200) throw Error("一次最多导入200条SMILES。");
          drawings = [];
          for (const line of lines) {
            const [smiles, ...title] = line.trim().split(/\s+/);
            const d = await fromSmiles(smiles, title.join(" ") || file.name);
            d.originals = [{ name: file.name, blob: file }];
            drawings.push(d);
          }
        } else drawings = await readDrawingFile(file);
        if (epoch !== store.epoch.current || token !== operation.current)
          return;
        for (const d of drawings) store.add(d);
        setNotice(
          drawings.flatMap((d) => d.warnings).join("；") ||
            `已导入${drawings.length}个结构。`,
        );
      }
    } catch (e) {
      if (epoch === store.epoch.current && token === operation.current) fail(e);
    } finally {
      if (epoch === store.epoch.current && token === operation.current)
        setBusy(false);
    }
  };
  const copySelection = async (cut = false) => {
    if (!doc) return;
    const chosen = new Set([
      ...selection.atoms,
      ...doc.bonds
        .filter((b) => selection.bonds.includes(b.id))
        .flatMap((b) => [b.begin, b.end]),
    ]);
    const fragment = {
      ...clone(doc),
      id: uid(),
      atoms: doc.atoms.filter((a) => chosen.has(a.id)),
      bonds: doc.bonds.filter((b) => chosen.has(b.begin) && chosen.has(b.end)),
      annotations: doc.annotations.filter((a) =>
        selection.annotations.includes(a.id),
      ),
      reaction: undefined,
      conformer: undefined,
      originals: undefined,
    };
    if (!fragment.atoms.length && !fragment.annotations.length)
      throw Error("请先选择要复制的结构或标注。");
    const text = writeCDXML(fragment);
    clipboard.current = { text, drawing: fragment };
    const epoch = store.epoch.current,
      version = doc.updatedAt;
    await navigator.clipboard.writeText(text);
    if (
      epoch !== store.epoch.current ||
      store.currentRef()?.id !== doc.id ||
      store.currentRef()?.updatedAt !== version
    )
      return;
    setNotice(
      "已复制所选结构。剪贴板为CDXML文本，可在illuminate或支持该格式的程序中粘贴。",
    );
    if (cut) erase(selection);
  };
  const paste = async () => {
    const snapshot = store.currentRef(),
      epoch = store.epoch.current;
    if (!snapshot) throw Error("请先新建一个结构。");
    const text = await navigator.clipboard.readText();
    let fragment: ChemicalDrawing;
    if (clipboard.current?.text === text) fragment = clipboard.current.drawing;
    else if (text.startsWith("ILLUMINATE_DRAWING\n") || text.startsWith(LEGACY_DOCUMENT_BRAND.toUpperCase() + "_DRAWING\n"))
      fragment = validateDrawing(JSON.parse(text.slice(text.indexOf("\n") + 1)));
    else if (/V2000|V3000/.test(text)) fragment = readMOL(text, "粘贴结构");
    else if (/<CDXML[\s>]/i.test(text)) fragment = readCDXML(text, "粘贴结构");
    else if (text.trim().startsWith("{"))
      fragment = validateDrawing(JSON.parse(text));
    else fragment = await fromSmiles(text.trim().split(/\s+/)[0], "粘贴结构");
    if (
      epoch !== store.epoch.current ||
      snapshot.id !== store.currentRef()?.id ||
      snapshot.updatedAt !== store.currentRef()?.updatedAt
    )
      throw Error("目标结构已变化，未粘贴。");
    const result = pasteFragment(snapshot, fragment);
    edit(result.doc);
    select({ atoms: result.ids, bonds: [], annotations: [] });
  };
  const exportDrawing = async (format: string) => {
    if (!doc) return;
    try {
      const title = doc.title.replace(/[<>:"/\\|?*]/g, "_");
      if (format === "json")
        downloadFile(
          JSON.stringify({ ...doc, originals: undefined }, null, 2),
          `${title}.json`,
          "application/json",
        );
      if (format === "mol" || format === "sdf" || format === "mol3d") {
        const source =
          format === "mol3d" && doc.conformer
            ? { ...doc, atoms: doc.conformer.atoms, bonds: doc.conformer.bonds }
            : doc;
        downloadFile(
          format === "sdf" ? writeSDF(source) : writeMOL(source, format === "mol3d"),
          `${title}.${format === "mol3d" ? "3d.mol" : format}`,
        );
        if (doc.annotations.length || doc.reaction)
          setNotice(
            "MOL/SDF保存原子与键，反应角色和排版请同时保存CDXML或JSON。",
          );
      }
      if (format === "cdxml")
        downloadFile(writeCDXML(doc), `${title}.cdxml`, "application/xml");
      if (format === "cdx")
        downloadFile(writeCDX(doc), `${title}.cdx`, "chemical/x-cdx");
      if (format === "smi") {
        const epoch = store.epoch.current,
          response = await chemicalRequest("write_smiles", doc);
        if (epoch !== store.epoch.current) return;
        if (!response.text) throw Error("未生成SMILES。");
        downloadFile(`${response.text}\t${doc.title}\n`, `${title}.smi`);
      }
      if (format === "svg") {
        const svg = canvas.current?.svg();
        if (svg) downloadFile(svg, `${title}.svg`, "image/svg+xml");
        else throw Error("请切回二维视图后导出SVG。");
      }
      if (format === "png") {
        if (view === "3d") {
          const image = scene.current?.png();
          if (image) {
            const a = document.createElement("a");
            a.href = image;
            a.download = `${title}.png`;
            a.click();
          }
        } else {
          const png = await canvas.current?.png();
          if (png) downloadFile(png, `${title}.png`);
        }
      }
    } catch (e) {
      fail(e);
    }
  };
  const toModeling = async () => {
    if (!doc) return;
    const epoch = store.epoch.current;
    try {
      const structure = drawingToStructure(doc);
      await saveDocument("modeling", projectID, structure);
      if (epoch !== store.epoch.current) return;
      setNotice("三维构象已保存到本项目的三维建模工作区。");
      window.dispatchEvent(
        new CustomEvent("illuminate:open-workspace-document", {
          detail: { namespace: "modeling", id: structure.id, projectID },
        }),
      );
    } catch (e) {
      fail(e);
    }
  };
  return { importFiles, copySelection, paste, exportDrawing, toModeling };
}
