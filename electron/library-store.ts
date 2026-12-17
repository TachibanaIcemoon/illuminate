import { constants } from "node:fs";
import { access, mkdir, readFile, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ImportResult, LibraryIndexRecovery, PDFHighlight } from "../src/shared/ipc.js";
import type { LibraryData, Paper, Preferences } from "../src/shared/models.js";
import { emptyLibrary, nowAsSwiftReferenceDate } from "../src/shared/models.js";
import { atomicWriteFile, atomicWriteJson } from "./atomic-file.js";
import { isVersionOneLibrary, LibraryValidationError, parseLibraryData, parsePreferences } from "./library-schema.js";
import { inspectPDF, type PDFInspection } from "./pdf-inspector.js";
import { addPDFHighlights, removeIlluminateHighlights } from "./pdf-annotations.js";
import { assertSafeId, resolveWithinRoot } from "./validation.js";

const MAX_PDF_BYTES = 1024 * 1024 * 1024;

export interface PDFInspector {
  (bytes: Uint8Array): Promise<PDFInspection>;
}

export class LibraryStore {
  readonly root: string;
  readonly documentsDirectory: string;
  readonly indexPath: string;
  readonly migrationBackupPath: string;

  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(
    root: string,
    private readonly pdfInspector: PDFInspector = inspectPDF,
  ) {
    this.root = root;
    this.documentsDirectory = resolveWithinRoot(root, "Documents");
    this.indexPath = resolveWithinRoot(root, "library.json");
    this.migrationBackupPath = resolveWithinRoot(root, "library.before-folders.json");
  }

  async initialize(): Promise<void> {
    await mkdir(this.documentsDirectory, { recursive: true });
  }

  private async readRawLibrary(): Promise<{ bytes: Uint8Array; value: unknown } | undefined> {
    let bytes: Uint8Array;
    try {
      bytes = await readFile(this.indexPath);
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return undefined;
      throw error;
    }
    try {
      return { bytes, value: decodeLibraryJSON(bytes) };
    } catch {
      throw new Error("资料库索引损坏；原文件已保留，未执行覆盖。 ");
    }
  }

  private async loadUnlocked(): Promise<LibraryData> {
    await this.initialize();
    const raw = await this.readRawLibrary();
    if (!raw) return emptyLibrary();
    try {
      return parseLibraryData(raw.value);
    } catch (error) {
      if (error instanceof LibraryValidationError) {
        throw new Error(`资料库索引格式不正确（library.json）：${error.message}。原文件已保留；可打开资料目录检查，或备份索引后新建。`);
      }
      throw error;
    }
  }

  async load(): Promise<LibraryData> {
    return this.mutate(() => this.loadUnlocked());
  }

  /** Only called after an explicit recovery confirmation in the desktop process. */
  async recoverIndex(): Promise<LibraryIndexRecovery> {
    return this.mutate(async () => {
      await this.initialize();
      let original: Buffer;
      try {
        original = await readFile(this.indexPath);
      } catch (error) {
        if (isNodeError(error) && error.code === "ENOENT") return { library: emptyLibrary() };
        throw error;
      }

      try {
        // A retry or an external repair may already have fixed the index. Never
        // replace a valid library just because a previous load failed.
        return { library: parseLibraryData(decodeLibraryJSON(original)) };
      } catch (error) {
        if (!(error instanceof SyntaxError) && !(error instanceof LibraryValidationError)) throw error;
      }

      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupFilename = `library.unreadable-${timestamp}-${randomUUID()}.json`;
      const backupPath = resolveWithinRoot(this.root, backupFilename);
      // The original bytes must be durably backed up before the index changes.
      // Documents, project stores, credentials and Chromium storage are untouched.
      await atomicWriteFile(backupPath, original);
      const current = await readFile(this.indexPath);
      if (!current.equals(original)) {
        throw new Error("资料库索引已被其他操作修改，未执行替换；请重试。原内容的备份已保留。");
      }
      const library = emptyLibrary();
      await atomicWriteJson(this.indexPath, library);
      return { library, backupFilename };
    });
  }

  private async persistUnlocked(data: LibraryData): Promise<LibraryData> {
    const normalized = parseLibraryData(data);
    const existing = await this.readRawLibrary();
    if (existing) {
      parseLibraryData(existing.value);
      if (isVersionOneLibrary(existing.value)) {
        try {
          await access(this.migrationBackupPath, constants.F_OK);
        } catch (error) {
          if (!isNodeError(error) || error.code !== "ENOENT") throw error;
          await atomicWriteFile(this.migrationBackupPath, existing.bytes);
        }
      }
    }
    await atomicWriteJson(this.indexPath, normalized);
    return normalized;
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(operation, operation);
    this.mutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async save(data: LibraryData): Promise<LibraryData> {
    return this.mutate(() => this.persistUnlocked(data));
  }

  /** Apply only the newly imported metadata to the latest library revision.
   * Keep any notes, highlights and reading position edited during a batch. */
  async linkLiteraturePaper(id:string, metadata:Partial<Paper>, folderID?:string, createFolder?:{id:string;name:string}) {
    return this.mutate(async()=>{
      const latest=await this.loadUnlocked();
      const paper=latest.papers.find(p=>p.id===id);
      if(!paper)throw Error("论文已从阅读库移除。");
      Object.assign(paper,metadata);
      if(!paper.folderID && folderID){
        if(!latest.folders.some(f=>f.id===folderID)&&createFolder?.id===folderID)
          latest.folders.push(createFolder);
        if(latest.folders.some(f=>f.id===folderID))paper.folderID=folderID;
      }
      await this.persistUnlocked(latest);
      return paper.folderID;
    });
  }

  pdfPath(id: string): string {
    const safeId = assertSafeId(id, "论文 ID");
    return resolveWithinRoot(this.documentsDirectory, `${safeId}.pdf`);
  }

  private async readPDFUnlocked(id: string): Promise<Uint8Array> {
    const safeId = assertSafeId(id, "论文 ID");
    const library = await this.loadUnlocked();
    if (!library.papers.some((paper) => paper.id === safeId)) {
      throw new Error("论文不存在。 ");
    }
    return Uint8Array.from(await readFile(this.pdfPath(safeId)));
  }

  async readPDF(id: string): Promise<Uint8Array> {
    return this.mutate(() => this.readPDFUnlocked(id));
  }

  async addHighlights(id: string, highlights: readonly PDFHighlight[]): Promise<number> {
    return this.mutate(async () => {
      const source = await this.readPDFUnlocked(id);
      const edited = await addPDFHighlights(source, highlights);
      await atomicWriteFile(this.pdfPath(id), edited.bytes);
      return edited.count;
    });
  }

  async removeHighlights(id: string): Promise<number> {
    return this.mutate(async () => {
      const source = await this.readPDFUnlocked(id);
      const edited = await removeIlluminateHighlights(source);
      if (edited.count > 0) await atomicWriteFile(this.pdfPath(id), edited.bytes);
      return edited.count;
    });
  }

  async exportPDF(id: string, destination: string): Promise<void> {
    return this.mutate(async () => {
      const source = await this.readPDFUnlocked(id);
      await atomicWriteFile(destination, source);
    });
  }

  async locatePDF(id: string): Promise<string> {
    return this.mutate(async () => {
      const safeId = assertSafeId(id, "论文 ID");
      const library = await this.loadUnlocked();
      if (!library.papers.some((paper) => paper.id === safeId)) {
        throw new Error("论文不存在。 ");
      }
      const path = this.pdfPath(safeId);
      const details = await stat(path);
      if (!details.isFile()) throw new Error("论文附件不存在。 ");
      return path;
    });
  }

  async importPDFs(paths: readonly string[]): Promise<ImportResult> {
    return this.mutate(async () => {
      const library = await this.loadUnlocked();
      const imported: Paper[] = [];
      const rejected: ImportResult["rejected"] = [];
      const writtenAttachments: string[] = [];

      for (const sourcePath of paths) {
        const filename = basename(sourcePath);
        try {
          if (extname(filename).toLowerCase() !== ".pdf") {
            throw new Error("请选择 PDF 文件。 ");
          }
          const details = await stat(sourcePath);
          if (!details.isFile() || details.size === 0 || details.size > MAX_PDF_BYTES) {
            throw new Error("文件为空、过大或不是普通文件。 ");
          }
          const bytes = await readFile(sourcePath);
          const inspection = await this.pdfInspector(bytes);
          const id = randomUUID();
          const titleFromMetadata = inspection.title?.trim();
          const paper: Paper = {
            id,
            filename,
            title:
              titleFromMetadata && titleFromMetadata.length > 4 && titleFromMetadata.length < 240
                ? titleFromMetadata
                : filename.slice(0, -extname(filename).length),
            pageCount: inspection.pageCount,
            addedAt: nowAsSwiftReferenceDate(),
            lastPage: 0,
            isFavorite: false,
            bookmarks: [],
            messages: [],
            notes: "",
            reports: {},
          };
          const destination = this.pdfPath(id);
          await atomicWriteFile(destination, bytes);
          writtenAttachments.push(destination);
          imported.push(paper);
        } catch (error) {
          rejected.push({ filename, reason: importFailureMessage(error) });
        }
      }

      if (imported.length > 0) {
        try {
          await this.persistUnlocked({
            ...library,
            papers: [...library.papers, ...imported],
          });
        } catch (error) {
          await Promise.all(writtenAttachments.map((file) => rm(file, { force: true })));
          throw error;
        }
      }
      return { imported, rejected };
    });
  }

  async removePaper(id: string): Promise<LibraryData> {
    const safeId = assertSafeId(id, "论文 ID");
    return this.mutate(async () => {
      const library = await this.loadUnlocked();
      const filtered = library.papers.filter((paper) => paper.id !== safeId);
      if (filtered.length === library.papers.length) {
        throw new Error("论文不存在。 ");
      }
      const updated = await this.persistUnlocked({ ...library, papers: filtered });
      await rm(this.pdfPath(safeId), { force: true });
      return updated;
    });
  }

  async savePreferences(preferences: Preferences): Promise<LibraryData> {
    const normalizedPreferences = parsePreferences(preferences);
    return this.mutate(async () => {
      const library = await this.loadUnlocked();
      return this.persistUnlocked({ ...library, preferences: normalizedPreferences });
    });
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function decodeLibraryJSON(bytes: Uint8Array): unknown {
  // UTF-8 BOM is common in JSON saved by Windows tools; it is not library data.
  return JSON.parse(Buffer.from(bytes).toString("utf8").replace(/^\uFEFF/, "")) as unknown;
}

function importFailureMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.message === "ENCRYPTED_PDF") return "PDF 已加密，无法导入。";
    if (error.message === "EMPTY_PDF") return "PDF 没有可读取的页面。";
    if (
      error.message === "请选择 PDF 文件。 " ||
      error.message === "文件为空、过大或不是普通文件。 "
    ) {
      return error.message.trim();
    }
  }
  return "无法读取，请确认文件是完整且未加密的 PDF。";
}
