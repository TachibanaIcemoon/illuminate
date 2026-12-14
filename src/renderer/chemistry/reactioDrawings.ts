import { listDocuments, saveDocumentBatch } from "../workbench/persistence";
import { downloadBlob } from "../utils/download";
import { writeCDX } from "./cdxFormat";
import { writeCDXML } from "./cdxmlFormat";
import { withReactio, type ReactioClient } from "./reactioClient";
import { validateDrawing, type ChemicalDrawing } from "./types";

export const REACTIO_NAMESPACE = "reactio-draw";
export const LEGACY_DRAWING_NAMESPACE = "drawing";
export type ChemDrawFormat = "cdx" | "cdxml";
const maxFileBytes = 16 * 1024 * 1024;
const maxSnapshotLength = 24 * 1024 * 1024;

export interface ReactioDrawing {
  id: string;
  title: string;
  updatedAt: string;
  snapshot: string;
  /** Exact input of an unedited, single-molecule drawing. */
  sourceSmiles?: string;
  preview?: string;
  source?: { name: string; format: ChemDrawFormat; file: Blob };
}

export function chemDrawFormat(filename: string): ChemDrawFormat {
  if (/\.cdx$/i.test(filename)) return "cdx";
  if (/\.cdxml$/i.test(filename)) return "cdxml";
  throw new Error("请选择 CDX 或 CDXML 文件。");
}

export function validateReactioSnapshot(snapshot: unknown): string {
  if (typeof snapshot !== "string" || !snapshot.length || snapshot.length > maxSnapshotLength)
    throw new Error("Reactio Draw 图稿数据无效或过大。");
  return snapshot;
}

export function cleanTitle(title: string): string {
  return title.replace(/[\0-\x1f]/g, " ").trim().slice(0, 120) || "未命名图稿";
}

export function validateReactioDrawing(record: ReactioDrawing): ReactioDrawing {
  return { ...record, title: cleanTitle(record.title), snapshot: validateReactioSnapshot(record.snapshot) };
}

export function summarizeReactioDrawing(record: ReactioDrawing) {
  const saved = JSON.parse(validateReactioSnapshot(record.snapshot)) as {
    state?: { mol?: { atoms?: unknown[]; bonds?: unknown[]; arrows?: unknown[] } };
  };
  const mol = saved?.state?.mol;
  return {
    id: record.id, title: record.title, editor: "Reactio Draw", sourceName: record.source?.name,
    atoms: mol?.atoms?.length, bonds: mol?.bonds?.length, arrows: mol?.arrows?.length,
  };
}

export async function readReactioDrawing(projectID: string, id: string): Promise<ReactioDrawing> {
  const drawing = (await listDocuments<ReactioDrawing>(REACTIO_NAMESPACE, projectID)).find((record) => record.id === id);
  if (!drawing) throw new Error("当前项目中没有这张 Reactio Draw 图稿。");
  return drawing;
}

export async function restoreReactio(client: ReactioClient, snapshot: string): Promise<void> {
  await client.request("set", { text: validateReactioSnapshot(snapshot), format: "json" });
}

export async function captureReactio(client: ReactioClient): Promise<string> {
  return validateReactioSnapshot(await client.request("illuminate-snapshot"));
}

export async function reactioPreview(client: ReactioClient): Promise<string | undefined> {
  const result = await client.request("illuminate-preview");
  return typeof result === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(result) && result.length <= 2_500_000
    ? result : undefined;
}

export async function importReactio(client: ReactioClient, file: File): Promise<ChemDrawFormat> {
  const format = chemDrawFormat(file.name);
  if (file.size === 0 || file.size > maxFileBytes) throw new Error("文件为空或超过 16 MiB。");
  await client.request("illuminate-import", { format, bytes: await file.arrayBuffer() });
  return format;
}

export async function reactioExport(client: ReactioClient, format: ChemDrawFormat): Promise<Blob> {
  const output = await client.request("illuminate-export", { format });
  if (format === "cdxml" && typeof output === "string" && /<CDXML[\s>]/.test(output))
    return new Blob([output], { type: "application/xml" });
  if (format === "cdx" && output instanceof ArrayBuffer &&
    new TextDecoder().decode(new Uint8Array(output, 0, Math.min(8, output.byteLength))) === "VjCD0100")
    return new Blob([output], { type: "application/octet-stream" });
  throw new Error("Reactio Draw 未返回有效的 " + format.toUpperCase() + " 文件。");
}

export async function createReactioDrawing(
  projectID: string, title: string,
  input?: { smiles: string } | { file: File }, signal?: AbortSignal, id: string = crypto.randomUUID(),
): Promise<ReactioDrawing> {
  const drawing = await withReactio(async (client) => {
    let source: ReactioDrawing["source"];
    if (input && "smiles" in input)
      await client.request("illuminate-smiles", { text: input.smiles });
    if (input && "file" in input) {
      const format = await importReactio(client, input.file);
      source = { name: input.file.name, format, file: input.file };
    }
    const snapshot = await captureReactio(client);
    const preview = input ? await reactioPreview(client).catch(() => undefined) : undefined;
    const sourceSmiles = input && "smiles" in input && !input.smiles.includes(">") ? input.smiles : undefined;
    return { id, title: cleanTitle(title), updatedAt: new Date().toISOString(), snapshot, preview, source, sourceSmiles };
  }, signal);
  await saveDocumentBatch(REACTIO_NAMESPACE, projectID, [], [drawing], signal);
  return drawing;
}

const migrations = new Map<string, Promise<ReactioDrawing>>();

/** Preserve existing links by writing the converted copy under the same project and ID. */
export function openReactioDrawing(projectID: string, id: string): Promise<ReactioDrawing> {
  const key = JSON.stringify([projectID, id]);
  const running = migrations.get(key);
  if (running) return running;
  const task = migrateReactioDrawing(projectID, id).finally(() => migrations.delete(key));
  migrations.set(key, task);
  return task;
}

async function migrateReactioDrawing(projectID: string, id: string): Promise<ReactioDrawing> {
  const existing = (await listDocuments<ReactioDrawing>(REACTIO_NAMESPACE, projectID)).find((record) => record.id === id);
  if (existing) return validateReactioDrawing(existing);
  const legacy = (await listDocuments<ChemicalDrawing>(LEGACY_DRAWING_NAMESPACE, projectID))
    .find((record) => record.id === id);
  if (!legacy) throw new Error("当前项目中没有这张图稿。");
  const drawing = validateDrawing(legacy);
  if (!drawing.atoms.length && !drawing.annotations.length && !drawing.exchange)
    return createReactioDrawing(projectID, drawing.title, undefined, undefined, drawing.id);
  const format = drawing.exchange?.format === "cdx" ? "cdx" : "cdxml";
  const content: BlobPart = format === "cdx" ? new Uint8Array(writeCDX(drawing)).buffer : writeCDXML(drawing);
  const file = new File([content], cleanTitle(drawing.title) + "." + format);
  return createReactioDrawing(projectID, drawing.title, { file }, undefined, drawing.id);
}

export async function downloadReactioDrawing(projectID: string, id: string, format: ChemDrawFormat): Promise<void> {
  const drawing = await readReactioDrawing(projectID, id);
  const blob = await withReactio(async (client) => {
    await restoreReactio(client, drawing.snapshot);
    return reactioExport(client, format);
  });
  downloadBlob(drawing.title + "." + format, blob);
}
