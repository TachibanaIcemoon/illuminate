import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, mkdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  cleanDisplayDoi,
  computeRecordIdentityKey,
  mergeLiteratureRecords,
  normalizeDoi,
} from "../src/shared/literature/dedup.js";
import type {
  AttachSupplementRequest,
  LiteratureAdapterSettings,
  LiteratureCitationLookupRequest,
  LiteratureCitationResponse,
  LiteratureDoiVerifyResponse,
  LiteratureDownloadTask,
  LiteratureSearchHistoryEntry,
  LiteratureSearchRequest,
  LiteratureSearchResponse,
  LiteratureSnippetRequest,
  LiteratureSnippetResponse,
  LiteratureSupplementItem,
  OpenInPreviewRequest,
  OpenInPreviewResult,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import type { Paper } from "../src/shared/models.js";
import { atomicWriteJson } from "./atomic-file.js";
import type { LibraryStore } from "./library-store.js";
import { checkedProfile } from "./campus-download.js";
import { lookupPaperCitations, verifyPaperDois } from "./paper-metadata.js";
import { searchWebPapers, searchPassages, type WebOptions } from "./web-literature.js";
import { resolveWithinRoot } from "./validation.js";

const MAX_SEARCH_HISTORY = 50;
const MAX_DOWNLOAD_HISTORY = 300;

/** A task may also be the durable reference from a project to a saved PDF.
 * Only expire redundant history. In particular never drop jobs still in flight. */
export function retainDownloadHistory(tasks:LiteratureDownloadTask[]) {
  if(tasks.length<=MAX_DOWNLOAD_HISTORY)return tasks;
  const files=new Set<string>();
  return tasks.filter((task,index)=>{
    if(task.status==="running"||task.status==="queued")return true;
    if(task.projectID&&task.projectFile&&task.pdfPath&&(task.status==="succeeded"||task.status==="partial")){
      const key=JSON.stringify([task.projectID,task.projectStamp,task.projectFile]);
      if(!files.has(key)){files.add(key);return true;}
    }
    return index<MAX_DOWNLOAD_HISTORY;
  });
}

type PreviewLinkedPaper = Paper & {
  doi?: string;
  authors?: string[];
  journal?: string;
  year?: number;
  literatureRecordId?: string;
  parentPaperId?: string;
  attachmentRole?: "main" | "supplement";
  supplementPaths?: string[];
};

export interface LiteratureHubPersistedState {
  version: 1;
  settings: LiteratureAdapterSettings;
  records: UnifiedLiteratureRecord[];
  searchHistory: LiteratureSearchHistoryEntry[];
  downloads: LiteratureDownloadTask[];
}
export function createDefaultLiteratureSettings(_dataRoot:string):LiteratureAdapterSettings {
  return {webEngine:"public",customCliPath:"",downloadDirectory:"",defaultSources:[],concurrencyMode:"serial",
    maxConcurrentDownloads:1,timeoutSec:120,useSciHubFallback:false,autoVerifyDoi:false,discoverOaSupplements:false};
}
function normalizeSettings(raw:Partial<LiteratureAdapterSettings>|undefined,fallback:LiteratureAdapterSettings) {
  return {...fallback,...raw,webEngine:raw?.webEngine==="openai"?"openai" as const:"public" as const,
    defaultSources:Array.isArray(raw?.defaultSources)?raw.defaultSources:[],
    campusProfile:raw?.campusProfile?checkedProfile(raw.campusProfile):undefined};
}
function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export class LiteratureStore {
  readonly literatureDirectory: string;
  readonly statePath: string;

  private stateCache?: LiteratureHubPersistedState;
  private mutationQueue: Promise<void> = Promise.resolve();
  private readonly libraryChangeListeners = new Set<() => void>();
  private readingQueue:Promise<void>=Promise.resolve();
  private readonly readingDigests = new Map<string, { stamp:string; digest:string }>();
  private readonly pending=new Map<string,AbortController>();
  constructor(readonly dataRoot:string,private readonly libraryStore:LibraryStore,
    private readonly web:WebOptions={}){
    this.literatureDirectory = resolveWithinRoot(dataRoot, "Literature");
    this.statePath = resolveWithinRoot(this.literatureDirectory, "literature-hub.v1.json");
  }

  onLibraryChanged(listener: () => void): () => void {
    this.libraryChangeListeners.add(listener);
    return () => {
      this.libraryChangeListeners.delete(listener);
    };
  }

  private notifyLibraryChanged(): void {
    for (const listener of this.libraryChangeListeners) {
      try {
        listener();
      } catch {
        // Isolate individual listener errors.
      }
    }
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation, operation);
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async ensureStateLoadedUnlocked(): Promise<LiteratureHubPersistedState> {
    if (this.stateCache) return this.stateCache;

    await mkdir(this.literatureDirectory, { recursive: true });
    const defaults = createDefaultLiteratureSettings(this.dataRoot);

    if (!existsSync(this.statePath)) {
      this.stateCache = {
        version: 1,
        settings: defaults,
        records: [],
        searchHistory: [],
        downloads: [],
      };
      return this.stateCache;
    }

    try {
      const rawBytes = await readFile(this.statePath);
      const parsed = JSON.parse(
        Buffer.from(rawBytes).toString("utf8").replace(/^\uFEFF/, ""),
      ) as Partial<LiteratureHubPersistedState>;

      const settings = normalizeSettings(parsed.settings, defaults);
      const records = Array.isArray(parsed.records) ? parsed.records : [];
      const searchHistory = Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [];
      const now = new Date().toISOString();
      let dirty = false;

      const downloads: LiteratureDownloadTask[] = (
        Array.isArray(parsed.downloads) ? parsed.downloads : []
      ).map((task) => {
        if (task.status === "running" || task.status === "queued") {
          dirty = true;
          return {
            ...task,
            status: "cancelled",
            stageLabel: "历史任务已停止",
            finishedAt: now,
          };
        }
        return task;
      });

      this.stateCache = {
        version: 1,
        settings,
        records,
        searchHistory,
        downloads,
      };
      if (dirty) {
        await atomicWriteJson(this.statePath, this.stateCache);
      }
      return this.stateCache;
    } catch {
      throw Error("无法读取已有文献资料，已保留原文件。");
    }
  }
  private async persistStateUnlocked(): Promise<void> {
    if (!this.stateCache) return;
    await mkdir(this.literatureDirectory, { recursive: true });
    await atomicWriteJson(this.statePath, this.stateCache);
  }

  private findMatchingRecordIndex(
    records: readonly UnifiedLiteratureRecord[],
    incoming: Pick<
      UnifiedLiteratureRecord,
      "id" | "doi" | "title" | "authors" | "year" | "arxivId" | "cnkiId" | "paperId"
    >,
  ): number {
    const byId = records.findIndex((r) => r.id === incoming.id);
    if (byId >= 0) return byId;

    const normDoi = normalizeDoi(incoming.doi);
    if (normDoi) {
      const byDoi = records.findIndex((r) => normalizeDoi(r.doi) === normDoi);
      if (byDoi >= 0) return byDoi;
    }

    if (incoming.cnkiId?.trim()) {
      const targetCnki = incoming.cnkiId.trim().toLowerCase();
      const byCnki = records.findIndex((r) => r.cnkiId?.trim().toLowerCase() === targetCnki);
      if (byCnki >= 0) return byCnki;
    }

    const targetKey = computeRecordIdentityKey(incoming);
    return records.findIndex((r) => computeRecordIdentityKey(r) === targetKey);
  }

  async getSettings(): Promise<LiteratureAdapterSettings> {
    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      return { ...state.settings, defaultSources: [...state.settings.defaultSources] };
    });
  }

  async saveAdapterSettings(
    patch: Partial<LiteratureAdapterSettings>,
  ): Promise<LiteratureAdapterSettings> {
    const updated = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      state.settings = normalizeSettings(
        { ...state.settings, ...patch },
        state.settings,
      );
      await this.persistStateUnlocked();
      return { ...state.settings, defaultSources: [...state.settings.defaultSources] };
    });

    return updated;
  }

  async hasOfficialKey(){return Boolean((await this.web.key?.())?.trim());}
  cancelSearch(id:string){ this.pending.get(id)?.abort(); }

  async runWeb<T>(id:string,work:(options:WebOptions)=>Promise<T>) {
    if(!id||typeof id!=="string"||id.length>100||this.pending.has(id))throw Error("无效或重复的检索任务");
    const controller=new AbortController();
    this.pending.set(id,controller);
    try {
      const engine=(await this.getSettings()).webEngine;
      const result=await work({...this.web,engine,signal:controller.signal});
      controller.signal.throwIfAborted();
      return result;
    }finally{this.pending.delete(id);}
  }
  async listRecords(): Promise<UnifiedLiteratureRecord[]> {
    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      return state.records.map((rec) => ({
        ...rec,
        authors: [...rec.authors],
        sources: [...rec.sources],
        supplements: rec.supplements.map((s) => ({ ...s })),
      }));
    });
  }

  async searchHistory(): Promise<LiteratureSearchHistoryEntry[]> {
    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      return [...state.searchHistory];
    });
  }

  async clearSearchHistory(): Promise<void> {
    await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      state.searchHistory = [];
      await this.persistStateUnlocked();
    });
  }

  async search(request: LiteratureSearchRequest): Promise<LiteratureSearchResponse> {
    const response=await this.runWeb(request.requestId??randomUUID(),options=>searchWebPapers(request,request.publicOnly?{...options,engine:'public'}:options));
    if(request.readOnly)return response;
    const library = await this.libraryStore.load().catch(() => undefined);

    const previewByDoi = new Map<string, string>();
    if (library) {
      for (const paper of library.papers as PreviewLinkedPaper[]) {
        if (paper.attachmentRole === "supplement") continue;
        const norm = normalizeDoi(paper.doi);
        if (norm && !previewByDoi.has(norm)) {
          previewByDoi.set(norm, paper.id);
        }
      }
    }

    const mergedRecords = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const now = response.searchedAt || new Date().toISOString();
      const resolvedForResponse: UnifiedLiteratureRecord[] = [];

      for (const incoming of response.records) {
        const norm = normalizeDoi(incoming.doi);
        const linkedPreviewId = norm ? previewByDoi.get(norm) : undefined;
        const enrichedIncoming: UnifiedLiteratureRecord = linkedPreviewId
          ? { ...incoming, previewPaperId: incoming.previewPaperId ?? linkedPreviewId }
          : incoming;

        const existingIndex = this.findMatchingRecordIndex(state.records, enrichedIncoming);
        if (existingIndex >= 0) {
          const merged = mergeLiteratureRecords(
            state.records[existingIndex],
            enrichedIncoming,
            now,
          );
          state.records[existingIndex] = merged;
          resolvedForResponse.push(merged);
        } else {
          const created = mergeLiteratureRecords(undefined, enrichedIncoming, now);
          state.records.unshift(created);
          resolvedForResponse.push(created);
        }
      }

      const historyEntry: LiteratureSearchHistoryEntry = {
        id: randomUUID(),
        query: response.query,
        effectiveQuery: response.effectiveQuery,
        mode: response.mode,
        sources: response.sourcesUsed,
        totalResults: resolvedForResponse.length,
        createdAt: now,
      };
      state.searchHistory = [
        historyEntry,
        ...state.searchHistory.filter(
          (item) =>
            !(
              item.query.toLowerCase() === historyEntry.query.toLowerCase() &&
              item.mode === historyEntry.mode
            ),
        ),
      ].slice(0, MAX_SEARCH_HISTORY);

      await this.persistStateUnlocked();
      return resolvedForResponse;
    });

    return {
      ...response,
      deduplicatedTotal: mergedRecords.length,
      records: mergedRecords,
    };
  }

  async verifyDois(dois: string[]): Promise<LiteratureDoiVerifyResponse> {
    const result=await this.runWeb(randomUUID(),options=>verifyPaperDois(dois,options));

    const mergedFound = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const out: UnifiedLiteratureRecord[] = [];

      for (const incoming of result.found) {
        const idx = this.findMatchingRecordIndex(state.records, incoming);
        if (idx >= 0) {
          const merged = mergeLiteratureRecords(state.records[idx], incoming, result.verifiedAt);
          state.records[idx] = merged;
          out.push(merged);
        } else {
          const created = mergeLiteratureRecords(undefined, incoming, result.verifiedAt);
          state.records.unshift(created);
          out.push(created);
        }
      }

      const notFoundNorm = new Set(result.notFound.map((d) => normalizeDoi(d)));
      if (notFoundNorm.size > 0) {
        state.records = state.records.map((rec) => {
          const norm = normalizeDoi(rec.doi);
          if (!norm || !notFoundNorm.has(norm)) return rec;
          return {
            ...rec,
            verified: {
              doiVerified: false,
              verifiedAt: result.verifiedAt,
              verifiedSources: [],
              doubtful: true,
              note: "DOI 权威核验未找到匹配文献记录。",
            },
            updatedAt: result.verifiedAt,
          };
        });
      }

      await this.persistStateUnlocked();
      return out;
    });

    return {
      ...result,
      found: mergedFound,
    };
  }

  async snippets(request: LiteratureSnippetRequest): Promise<LiteratureSnippetResponse> {
    const response=await this.runWeb(request.requestId??randomUUID(),options=>searchPassages(request,options));
    if (response.items.length === 0) return response;

    const [records, library] = await Promise.all([
      this.listRecords(),
      this.libraryStore.load().catch(() => undefined),
    ]);

    const recordByDoi = new Map<string, UnifiedLiteratureRecord>();
    for (const rec of records) {
      const norm = normalizeDoi(rec.doi);
      if (norm) recordByDoi.set(norm, rec);
    }

    const previewByDoi = new Map<string, string>();
    const previewIdSet = new Set<string>();
    if (library) {
      for (const paper of library.papers as PreviewLinkedPaper[]) {
        previewIdSet.add(paper.id);
        if (paper.attachmentRole !== "supplement") {
          const norm = normalizeDoi(paper.doi);
          if (norm) previewByDoi.set(norm, paper.id);
        }
      }
    }

    const items = response.items.map((item) => {
      const norm = normalizeDoi(item.paper.doi);
      const matchedRecord = norm ? recordByDoi.get(norm) : undefined;
      const previewId =
        (matchedRecord?.previewPaperId && previewIdSet.has(matchedRecord.previewPaperId)
          ? matchedRecord.previewPaperId
          : undefined) ?? (norm ? previewByDoi.get(norm) : undefined);
      const hasFullPdf = Boolean(
        previewId || (matchedRecord?.pdfPath && existsSync(matchedRecord.pdfPath)),
      );

      return {
        ...item,
        paper: {
          ...item.paper,
          ...(matchedRecord ? { recordId: matchedRecord.id } : {}),
          ...(previewId ? { inPreviewPaperId: previewId } : {}),
          hasFullPdf,
        },
      };
    });

    return {
      ...response,
      items,
    };
  }

  async citations(
    request: LiteratureCitationLookupRequest,
  ): Promise<LiteratureCitationResponse> {
    const response=await this.runWeb(randomUUID(),options=>lookupPaperCitations(request,options));
    if (response.targetTitle) return response;

    const normTarget = normalizeDoi(request.doi ?? response.targetDoi);
    if (normTarget) {
      const records = await this.listRecords();
      const matched = records.find((r) => normalizeDoi(r.doi) === normTarget);
      if (matched) {
        return { ...response, targetTitle: matched.title };
      }
    }
    return response;
  }

  async listDownloads(): Promise<LiteratureDownloadTask[]> {
    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      return state.downloads.map((task) => ({
        ...task,
        supplements: task.supplements.map((s) => ({ ...s })),
        attempts: task.attempts.map((a) => ({ ...a })),
      }));
    });
  }

  private mergeSupplementLists(
    existing: readonly LiteratureSupplementItem[],
    incoming: readonly LiteratureSupplementItem[],
  ): LiteratureSupplementItem[] {
    const merged = existing.map((item) => ({ ...item }));
    for (const item of incoming) {
      const idx = merged.findIndex(
        (m) =>
          m.id === item.id ||
          (m.path && item.path && resolve(m.path).toLowerCase() === resolve(item.path).toLowerCase()) ||
          (m.remoteUrl && item.remoteUrl && m.remoteUrl === item.remoteUrl) ||
          (m.filename.toLowerCase() === item.filename.toLowerCase() && m.source === item.source),
      );
      if (idx < 0) {
        merged.push({ ...item });
      } else {
        const prev = merged[idx];
        merged[idx] = {
          ...prev,
          ...item,
          id: prev.id,
          path: item.path ?? prev.path,
          status:
            prev.status === "saved" && item.status !== "saved" ? "saved" : item.status,
          previewPaperId: prev.previewPaperId ?? item.previewPaperId,
        };
      }
    }
    return merged;
  }

  async attachSupplements(request: AttachSupplementRequest): Promise<UnifiedLiteratureRecord> {
    const filePaths = (request.filePaths ?? []).map((p) => p.trim()).filter(Boolean);
    if (filePaths.length === 0) {
      const existing = (await this.listRecords()).find((r) => r.id === request.recordId);
      if (!existing) throw new Error("未找到指定的文献记录。");
      return existing;
    }

    const attachedItems: LiteratureSupplementItem[] = [];
    for (const rawPath of filePaths) {
      const resolvedPath = resolve(rawPath);
      const details = await stat(resolvedPath).catch(() => undefined);
      if (!details || !details.isFile()) {
        throw new Error(`所选补充材料文件不存在或不可读：${basename(resolvedPath)}`);
      }
      const ext = extname(resolvedPath).toLowerCase();
      attachedItems.push({
        id: randomUUID(),
        label: basename(resolvedPath, ext) || basename(resolvedPath),
        filename: basename(resolvedPath),
        path: resolvedPath,
        status: "saved",
        size: details.size,
        ...(ext === ".pdf" ? { mimeType: "application/pdf" } : {}),
        source: "local-linked",
      });
    }

    let updatedRecord = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.records.findIndex((r) => r.id === request.recordId);
      if (idx < 0) throw new Error("未找到指定的文献记录。");
      const prev = state.records[idx];
      const mergedSupps = this.mergeSupplementLists(prev.supplements, attachedItems);
      const next: UnifiedLiteratureRecord = {
        ...prev,
        supplements: mergedSupps,
        updatedAt: new Date().toISOString(),
      };
      state.records[idx] = next;
      await this.persistStateUnlocked();
      return next;
    });

    // Sync supplementPaths onto linked main Paper in Preview, and optionally import PDF supplements
    let libraryDidMutate = false;
    if (updatedRecord.previewPaperId) {
      const library = await this.libraryStore.load();
      const mainPaperIdx = library.papers.findIndex((p) => p.id === updatedRecord.previewPaperId);
      if (mainPaperIdx >= 0) {
        const allSavedPaths = updatedRecord.supplements
          .filter((s): s is LiteratureSupplementItem & { path: string } => Boolean(s.path))
          .map((s) => s.path);
        const mainPaper = library.papers[mainPaperIdx] as PreviewLinkedPaper;
        mainPaper.supplementPaths = allSavedPaths;
        libraryDidMutate = true;
        await this.libraryStore.save(library);
      }
    }

    if (request.importPdfToPreview) {
      const pdfSupps = updatedRecord.supplements.filter(
        (s) =>
          s.path &&
          extname(s.path).toLowerCase() === ".pdf" &&
          attachedItems.some(
            (a) => a.path && resolve(a.path).toLowerCase() === resolve(s.path!).toLowerCase(),
          ),
      );
      for (const supp of pdfSupps) {
        await this.openInPreview({
          recordId: updatedRecord.id,
          target: "supplement",
          supplementId: supp.id,
        });
      }
      updatedRecord =
        (await this.listRecords()).find((r) => r.id === request.recordId) ?? updatedRecord;
      return updatedRecord;
    }

    if (libraryDidMutate) {
      this.notifyLibraryChanged();
    }

    return updatedRecord;
  }
  openInPreview(request: OpenInPreviewRequest): Promise<OpenInPreviewResult> {
    return this.schedulePreview(request);
  }

  private schedulePreview(request:OpenInPreviewRequest,auto?:LiteratureDownloadTask) {
    const next=this.readingQueue.then(()=>this.openPreviewUnlocked(request,auto));
    this.readingQueue=next.then(()=>undefined,()=>undefined);
    return next;
  }

  private async openPreviewUnlocked(request: OpenInPreviewRequest,auto?:LiteratureDownloadTask): Promise<OpenInPreviewResult> {
    const records = await this.listRecords();
    const record = records.find((r) => r.id === request.recordId);
    if (!record) {
      throw new Error("未找到指定的文献记录。");
    }

    const target = request.target ?? "main";
    const pinned = request.taskId ? (await this.listDownloads()).find(t=>t.taskId===request.taskId &&
      t.recordId===request.recordId && (!request.projectID || request.projectID===t.projectID) &&
      (t.status==="partial"||t.status==="succeeded")) : undefined;
    if(request.taskId && !pinned?.pdfPath)throw Error("未找到此项目的下载记录。");
    let targetSupplement: LiteratureSupplementItem | undefined;
    let targetPdfPath: string;

    if (target === "supplement") {
      targetSupplement = request.supplementId
        ? record.supplements.find((s) => s.id === request.supplementId)
        : record.supplements.find(
            (s) => s.path && extname(s.path).toLowerCase() === ".pdf" && existsSync(s.path),
          );
      if (!targetSupplement || !targetSupplement.path || !existsSync(targetSupplement.path)) {
        throw new Error("未找到已下载到本地的 Supporting Information 文件。");
      }
      if (extname(targetSupplement.path).toLowerCase() !== ".pdf") {
        throw new Error("该补充材料不是 PDF 文档，请点击“打开文件位置”使用系统对应程序查看。");
      }
      targetPdfPath = targetSupplement.path;
    } else {
      const source=pinned?.pdfPath??record.pdfPath;
      if (!source || !existsSync(source)) {
        throw new Error("该文献尚未下载全文 PDF，请从论文网站手动保存，再从阅读器导入。");
      }
      if (extname(source).toLowerCase() !== ".pdf") {
        throw new Error("下载的全文文件不是 PDF 格式，无法在 Preview 阅读器中打开。");
      }
      targetPdfPath = source;
    }

    let library = await this.libraryStore.load();
    let validFolderId =
      request.folderId && library.folders.some((f) => f.id === request.folderId)
        ? request.folderId
        : undefined;
    let createdFolder:{id:string;name:string}|undefined;
    let projectReadingFolder:string|undefined;
    if(auto?.projectID&&!validFolderId){
      // A stable, project-specific UUID. Projects with the same name must not share a folder.
      const h=createHash("sha256").update("illuminate:reading:"+auto.projectID).digest("hex");
      const id=[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
      const name=(auto.projectName||"默认工作区")+" · 文献";
      validFolderId=id;
      createdFolder={id,name:library.folders.some(f=>f.name===name&&f.id!==id)?name+" "+h.slice(0,5):name};
    }

    // Hash each unchanged PDF once per session, without loading the whole library into memory.
    const shaByPaperId = new Map<string, string>();
    const paperBySha = new Map<string, PreviewLinkedPaper>();
    const present = new Set(library.papers.map(p=>p.id));
    for (const id of this.readingDigests.keys()) if (!present.has(id)) this.readingDigests.delete(id);
    for (const paper of library.papers as PreviewLinkedPaper[]) {
      const storedPdfPath = this.libraryStore.pdfPath(paper.id);
      try {
        const meta = await lstat(storedPdfPath,{bigint:true});
        if (!meta.isFile()) continue;
        const stamp = [meta.dev,meta.ino,meta.ctimeNs,meta.mtimeNs,meta.size].join(":");
        const cached = this.readingDigests.get(paper.id);
        let digest = cached?.stamp === stamp ? cached.digest : undefined;
        if (!digest) {
          const hasher = createHash("sha256");
          for await (const chunk of createReadStream(storedPdfPath)) hasher.update(chunk);
          digest = hasher.digest("hex");
          this.readingDigests.set(paper.id,{stamp,digest});
        }
        shaByPaperId.set(paper.id, digest);
        if (!paperBySha.has(digest)) {
          paperBySha.set(digest, paper);
        }
      } catch {
        // Ignore unreadable attachment while scanning.
      }
    }

    let libraryMutated = false;

    const ensureSinglePdfInLibrary = async (params: {
      pdfPath: string;
      linkedPaperId?: string;
      role: "main" | "supplement";
      title: string;
      parentPaperId?: string;
      supplementPaths?: string[];
    }): Promise<{ paperId: string; alreadyInPreview: boolean }> => {
      const fileBytes = await readFile(params.pdfPath);
      const digest = sha256Hex(fileBytes);
      const normDoi = normalizeDoi(record.doi);

      let matched: PreviewLinkedPaper | undefined;
      if (params.linkedPaperId && (!pinned || shaByPaperId.get(params.linkedPaperId)===digest)) {
        matched = (library.papers as PreviewLinkedPaper[]).find(
          (p) => p.id === params.linkedPaperId && shaByPaperId.has(p.id),
        );
      }
      if (!matched && !pinned && params.role === "main" && normDoi) {
        matched = (library.papers as PreviewLinkedPaper[]).find(
          (p) =>
            p.attachmentRole !== "supplement" &&
            normalizeDoi(p.doi) === normDoi &&
            shaByPaperId.has(p.id),
        );
      }
      if (!matched) {
        matched = paperBySha.get(digest);
      }

      let alreadyInPreview = true;
      if (!matched) {
        alreadyInPreview = false;
        const importedResult = await this.libraryStore.importPDFs([params.pdfPath]);
        if (importedResult.imported.length === 0) {
          throw new Error(
            importedResult.rejected[0]?.reason || "导入 PDF 至 Preview 资料库失败。",
          );
        }
        library = await this.libraryStore.load();
        const createdId = importedResult.imported[0].id;
        matched = (library.papers as PreviewLinkedPaper[]).find((p) => p.id === createdId);
        if (!matched) {
          throw new Error("导入 PDF 后未能在 Preview 资料库中定位新条目。");
        }
        shaByPaperId.set(matched.id, digest);
        paperBySha.set(digest, matched);
        libraryMutated = true;
      }

      // Enrich linkage metadata cleanly (only setting defined fields so library-schema stays valid)
      const before={...matched};
      let paperChanged = !alreadyInPreview;
      if (!alreadyInPreview && params.title.trim()) {
        matched.title = params.title.trim();
        paperChanged = true;
      }
      if (record.doi && !matched.doi) {
        matched.doi = record.doi;
        paperChanged = true;
      }
      if (record.authors.length > 0 && (!matched.authors || matched.authors.length === 0)) {
        matched.authors = [...record.authors];
        paperChanged = true;
      }
      if (record.journal && !matched.journal) {
        matched.journal = record.journal;
        paperChanged = true;
      }
      if (record.year !== undefined && matched.year === undefined) {
        matched.year = record.year;
        paperChanged = true;
      }
      if (!matched.literatureRecordId) {
        matched.literatureRecordId = record.id;
        paperChanged = true;
      }
      if (matched.attachmentRole !== params.role) {
        matched.attachmentRole = params.role;
        paperChanged = true;
      }
      if (params.parentPaperId && matched.parentPaperId !== params.parentPaperId) {
        matched.parentPaperId = params.parentPaperId;
        paperChanged = true;
      }
      if (params.supplementPaths && params.supplementPaths.length > 0) {
        matched.supplementPaths = params.supplementPaths;
        paperChanged = true;
      }
      if (paperChanged || (validFolderId&&!matched.folderID)) {
        const metadata=Object.fromEntries(Object.entries(matched).filter(([k,v])=>before[k as keyof PreviewLinkedPaper]!==v));
        const assigned=await this.libraryStore.linkLiteraturePaper(matched.id,metadata,validFolderId,createdFolder);
        if(params.role==="main"&&createdFolder&&assigned===createdFolder.id)projectReadingFolder=assigned;
        libraryMutated = true;
      }

      return { paperId: matched.id, alreadyInPreview };
    };

    const allSavedSupplementPaths = record.supplements
      .filter((s): s is LiteratureSupplementItem & { path: string } =>
        Boolean(s.path && existsSync(s.path)),
      )
      .map((s) => s.path);

    const importedSupplementPaperIds: string[] = [];
    const updatedSupplements = record.supplements.map((s) => ({ ...s }));
    let mainPreviewId = record.previewPaperId;
    let targetPaperId: string;
    let targetAlreadyInPreview: boolean;

    if (target === "main") {
      const mainRes = await ensureSinglePdfInLibrary({
        pdfPath: targetPdfPath,
        linkedPaperId: record.previewPaperId,
        role: "main",
        title: record.title,
        supplementPaths: allSavedSupplementPaths,
      });
      mainPreviewId = mainRes.paperId;
      targetPaperId = mainRes.paperId;
      targetAlreadyInPreview = mainRes.alreadyInPreview;

      // Also import/link any saved PDF Supporting Information files so 1-click Main <-> SI switching works immediately!
      for (let i = 0; i < updatedSupplements.length; i += 1) {
        const supp = updatedSupplements[i];
        if (
          !supp.path ||
          extname(supp.path).toLowerCase() !== ".pdf" ||
          !existsSync(supp.path)
        ) {
          continue;
        }
        try {
          const suppTitle = `${record.title} · [SI] ${supp.label || supp.filename}`;
          const suppRes = await ensureSinglePdfInLibrary({
            pdfPath: supp.path,
            linkedPaperId: supp.previewPaperId,
            role: "supplement",
            title: suppTitle,
            parentPaperId: mainPreviewId,
          });
          updatedSupplements[i] = { ...supp, previewPaperId: suppRes.paperId };
          if (!suppRes.alreadyInPreview) {
            importedSupplementPaperIds.push(suppRes.paperId);
          }
        } catch {
          // Non-fatal if an ancillary supplement PDF is unreadable.
        }
      }
    } else {
      // Opening a specific PDF supplement: also ensure main PDF is linked if already downloaded
      if (
        !mainPreviewId &&
        record.pdfPath &&
        extname(record.pdfPath).toLowerCase() === ".pdf" &&
        existsSync(record.pdfPath)
      ) {
        try {
          const mainRes = await ensureSinglePdfInLibrary({
            pdfPath: record.pdfPath,
            role: "main",
            title: record.title,
            supplementPaths: allSavedSupplementPaths,
          });
          mainPreviewId = mainRes.paperId;
        } catch {
          // Proceed with opening supplement even if main PDF isn't available.
        }
      }

      const suppTitle = `${record.title} · [SI] ${targetSupplement!.label || targetSupplement!.filename}`;
      const suppRes = await ensureSinglePdfInLibrary({
        pdfPath: targetPdfPath,
        linkedPaperId: targetSupplement!.previewPaperId,
        role: "supplement",
        title: suppTitle,
        parentPaperId: mainPreviewId,
      });
      targetPaperId = suppRes.paperId;
      targetAlreadyInPreview = suppRes.alreadyInPreview;
      if (!suppRes.alreadyInPreview) {
        importedSupplementPaperIds.push(suppRes.paperId);
      }

      const suppIdx = updatedSupplements.findIndex((s) => s.id === targetSupplement!.id);
      if (suppIdx >= 0) {
        updatedSupplements[suppIdx] = {
          ...updatedSupplements[suppIdx],
          previewPaperId: suppRes.paperId,
        };
      }
    }

    if (libraryMutated) {
      this.notifyLibraryChanged();
    }

    const allLinkedSuppPaperIds = Array.from(
      new Set([
        ...(record.previewSupplementPaperIds ?? []),
        ...updatedSupplements
          .map((s) => s.previewPaperId)
          .filter((id): id is string => Boolean(id)),
      ]),
    );

    const savedRecord = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.records.findIndex((r) => r.id === record.id);
      if (idx < 0) return record;
      const updated: UnifiedLiteratureRecord = {
        ...state.records[idx],
        ...(mainPreviewId ? { previewPaperId: mainPreviewId } : {}),
        supplements: updatedSupplements,
        ...(allLinkedSuppPaperIds.length > 0
          ? { previewSupplementPaperIds: allLinkedSuppPaperIds }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      state.records[idx] = updated;
      await this.persistStateUnlocked();
      return updated;
    });

    return {
      paperId: targetPaperId,
      ...(projectReadingFolder?{projectReadingFolder}:{}),
      record: savedRecord,
      alreadyInPreview: targetAlreadyInPreview,
      importedSupplementPaperIds,
    };
  }

  dispose(){
    this.libraryChangeListeners.clear();
    for(const job of this.pending.values())job.abort();
    this.pending.clear();
  }
}
