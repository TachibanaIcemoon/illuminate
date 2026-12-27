import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, mkdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import {
  cleanDisplayDoi,
  computeRecordIdentityKey,
  extractDoiQuery,
  mergeLiteratureRecords,
  normalizeDoi,
  normalizeRawPaperSearchRecord,
} from "../src/shared/literature/dedup.js";
import type {
  AttachSupplementRequest,
  LiteratureAdapterSettings,
  LiteratureCitationLookupRequest,
  LiteratureCitationResponse,
  LiteratureDoiVerifyResponse,
  LiteratureDownloadTask,
  LiteratureSearchHistoryEntry,
  LiteratureSearchMode,
  LiteratureSearchRequest,
  LiteratureSearchResponse,
  LiteratureSnippetRequest,
  LiteratureSnippetResponse,
  LiteratureSupplementItem,
  LiteratureZoteroDryRunPreview,
  LiteratureZoteroEditRequest,
  LiteratureZoteroItem,
  LiteratureZoteroSaveRequest,
  LiteratureZoteroStatus,
  LookupZoteroCommitResult,
  LookupZoteroDryRunPreview,
  LookupZoteroSyncRequest,
  OpenInPreviewRequest,
  OpenInPreviewResult,
  PublicAcademicSourceID,
  PublicBibliographyVerifyRequest,
  PublicBibliographyVerifyResponse,
  PublicPaperFetchPdfRequest,
  PublicPaperFetchPdfResponse,
  PublicPaperLookupRequest,
  PublicPaperLookupResponse,
  PublicPaperSnowballRequest,
  PublicPaperSnowballResponse,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import type { Paper } from "../src/shared/models.js";
import { atomicWriteJson } from "./atomic-file.js";
import type { LibraryStore } from "./library-store.js";
import { checkedProfile } from "./campus-download.js";
import { lookupPaperCitations, verifyPaperDois } from "./paper-metadata.js";
import {
  createDesktopPublicFetch,
  fetchPublicPaperPdf,
  normalizeArxivIdValue,
  normalizePmcidValue,
  publicItemToUnifiedRecord,
  runPublicBibliographyVerification,
  runPublicPaperLookup,
  runPublicPaperSnowball,
  searchSnippetsViaPublicApis,
  verifyDoisViaPublicApis,
} from "./public-paper-lookup.js";
import { searchWebPapers, searchPassages, type WebOptions } from "./web-literature.js";
import { resolveWithinRoot } from "./validation.js";
import {
  clearPendingLookupZoteroSyncsForStore,
  commitLookupZoteroSync,
  prepareLookupZoteroSyncPreview,
} from "./zotero-lookup-sync.js";

const MAX_SEARCH_HISTORY = 50;
const MAX_DOWNLOAD_HISTORY = 300;
const ZOTERO_APPROVAL_TTL_MS = 10 * 60 * 1_000;

export function detectZoteroExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(
      (item): item is string => Boolean(item),
    );
    for (const root of roots) {
      const candidate = join(root, "Zotero", "zotero.exe");
      if (existsSync(candidate)) return candidate;
    }
    return undefined;
  }
  if (platform === "darwin") {
    const macApp = "/Applications/Zotero.app";
    return existsSync(macApp) ? macApp : undefined;
  }
  for (const candidate of [
    "/usr/bin/zotero",
    "/usr/local/bin/zotero",
    "/opt/zotero/zotero",
    join(homedir(), "Zotero", "zotero"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export interface LocalZoteroBridge {
  zoteroStatus(settings: LiteratureAdapterSettings): Promise<LiteratureZoteroStatus>;
  zoteroRunSave?(
    settings: LiteratureAdapterSettings,
    args: Record<string, unknown>,
  ): Promise<{ message: string; data: Record<string, unknown> }>;
  zoteroRunEdit?(
    settings: LiteratureAdapterSettings,
    args: Record<string, unknown>,
  ): Promise<{ message: string; data: Record<string, unknown> }>;
  zoteroItems?(
    settings: LiteratureAdapterSettings,
    options?: {
      collection?: string;
      query?: string;
      fulltext?: boolean;
      tag?: string;
      dois?: string[];
      missingPdf?: boolean;
      limit?: number;
    },
  ): Promise<{ count: number; items: LiteratureZoteroItem[]; withoutDoi?: number }>;
  dispose?(): void;
}

interface PendingZoteroApproval {
  token: string;
  operation: "save" | "edit";
  payload: Record<string, unknown>;
  recordIds?: string[];
  expiresAtMs: number;
}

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
  private readonly zoteroApprovals = new Map<string, PendingZoteroApproval>();
  private readonly web: WebOptions;
  private readonly zoteroBridge?: LocalZoteroBridge;
  private readonly fetchImpl: typeof fetch;
  constructor(
    readonly dataRoot: string,
    private readonly libraryStore: LibraryStore,
    webOrZotero: WebOptions | LocalZoteroBridge = {},
    customFetch?: typeof fetch,
  ){
    if (
      webOrZotero &&
      typeof webOrZotero === "object" &&
      "zoteroStatus" in webOrZotero &&
      typeof webOrZotero.zoteroStatus === "function"
    ) {
      this.zoteroBridge = webOrZotero;
      this.web = customFetch ? { fetchImpl: customFetch } : {};
    } else {
      const baseWeb = (webOrZotero ?? {}) as WebOptions;
      this.web = customFetch ? { ...baseWeb, fetchImpl: customFetch } : baseWeb;
    }
    this.fetchImpl = this.web.fetchImpl ?? createDesktopPublicFetch();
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

  async upsertRecords(
    incomingRecords: readonly UnifiedLiteratureRecord[],
  ): Promise<UnifiedLiteratureRecord[]> {
    if (incomingRecords.length === 0) return [];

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

    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const now = new Date().toISOString();
      const resolvedOut: UnifiedLiteratureRecord[] = [];

      for (const rawIncoming of incomingRecords) {
        const norm = normalizeDoi(rawIncoming.doi);
        const linkedPreviewId = norm ? previewByDoi.get(norm) : undefined;
        const incoming: UnifiedLiteratureRecord = linkedPreviewId
          ? {
              ...rawIncoming,
              previewPaperId: rawIncoming.previewPaperId ?? linkedPreviewId,
            }
          : rawIncoming;

        const existingIdx = this.findMatchingRecordIndex(state.records, incoming);
        if (existingIdx >= 0) {
          const existing = state.records[existingIdx];
          let merged = mergeLiteratureRecords(existing, incoming, now);

          const existingTitle = existing.title.trim();
          const incomingTitle = incoming.title.trim();
          if (
            incomingTitle &&
            incomingTitle.toLowerCase() !== "untitled" &&
            (existingTitle === "待下载文献" ||
              existingTitle === "公开全文文献" ||
              (norm && normalizeDoi(existingTitle) === norm))
          ) {
            merged = { ...merged, title: incomingTitle };
          }
          if (incoming.volume) {
            merged = { ...merged, volume: incoming.volume };
          }
          if (incoming.issue) {
            merged = { ...merged, issue: incoming.issue };
          }
          if (incoming.pages) {
            merged = { ...merged, pages: incoming.pages };
          }
          if (incoming.pdfPath && existsSync(incoming.pdfPath)) {
            merged = {
              ...merged,
              pdfPath: incoming.pdfPath,
              ...(incoming.pdfSha256 ? { pdfSha256: incoming.pdfSha256 } : {}),
              downloadStatus: "downloaded",
              downloadSource:
                merged.downloadSource ?? incoming.downloadSource ?? "local-linked",
            };
          }

          state.records[existingIdx] = merged;
          resolvedOut.push(merged);
        } else {
          const created = mergeLiteratureRecords(undefined, incoming, now);
          state.records.unshift(created);
          resolvedOut.push(created);
        }
      }

      await this.persistStateUnlocked();
      return resolvedOut.map((rec) => ({
        ...rec,
        authors: [...rec.authors],
        sources: [...rec.sources],
        supplements: rec.supplements.map((s) => ({ ...s })),
      }));
    });
  }

  async upsertPublicLookupRecord(
    request: PublicPaperFetchPdfRequest,
    saved: {
      pdfPath: string;
      pdfSha256: string;
      source: string;
      detail: string;
      isPreprint?: boolean;
      supplements: LiteratureSupplementItem[];
    },
  ): Promise<UnifiedLiteratureRecord> {
    const now = new Date().toISOString();
    const cleanDoi = cleanDisplayDoi(request.doi);
    const normArxiv = normalizeArxivIdValue(request.arxivId);
    const normPmcid = normalizePmcidValue(request.pmcid);
    const effectiveDoi =
      cleanDoi ||
      (normArxiv ? `10.48550/arxiv.${normArxiv.replace(/v\d+$/i, "")}` : "");
    const incoming = normalizeRawPaperSearchRecord(
      {
        doi: effectiveDoi,
        arxivId: normArxiv,
        pmcid: normPmcid,
        paperId: effectiveDoi || normArxiv || normPmcid || request.title,
        title: request.title?.trim() || effectiveDoi || normArxiv || "公开全文文献",
        authors: request.authors ? [...request.authors] : [],
        journal: request.journal ?? "",
        year: request.year,
        sources: [saved.source],
        isPreprint: saved.isPreprint,
      },
      saved.source,
    );
    const enrichedIncoming: UnifiedLiteratureRecord = {
      ...incoming,
      pdfPath: saved.pdfPath,
      pdfSha256: saved.pdfSha256,
      supplements: saved.supplements,
      downloadStatus: "downloaded",
      downloadSource: saved.source,
      ...(saved.isPreprint ? { isPreprint: true } : {}),
      createdAt: now,
      updatedAt: now,
    };

    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = this.findMatchingRecordIndex(state.records, enrichedIncoming);
      if (idx >= 0) {
        const merged = mergeLiteratureRecords(state.records[idx], enrichedIncoming, now);
        const withPdf: UnifiedLiteratureRecord = {
          ...merged,
          pdfPath: saved.pdfPath,
          pdfSha256: saved.pdfSha256,
          downloadStatus: "downloaded",
          downloadSource: saved.source,
        };
        state.records[idx] = withPdf;
        await this.persistStateUnlocked();
        return withPdf;
      }
      state.records.unshift(enrichedIncoming);
      await this.persistStateUnlocked();
      return enrichedIncoming;
    });
  }

  async importPublicFetchedPdfToPreview(
    recordId: string,
    folderId?: string,
  ): Promise<OpenInPreviewResult> {
    return this.openInPreview({
      recordId,
      target: "main",
      folderId,
    });
  }

  async publicLookup(
    request: PublicPaperLookupRequest,
  ): Promise<PublicPaperLookupResponse> {
    const [localRecords, library] = await Promise.all([
      this.listRecords(),
      this.libraryStore.load().catch(() => undefined),
    ]);
    return runPublicPaperLookup(request, {
      fetchImpl: this.fetchImpl,
      localRecords,
      library,
      resolveLibraryPdfPath: (paperId) => this.libraryStore.pdfPath(paperId),
    });
  }

  async publicSnowball(
    request: PublicPaperSnowballRequest,
  ): Promise<PublicPaperSnowballResponse> {
    const [localRecords, library] = await Promise.all([
      this.listRecords(),
      this.libraryStore.load().catch(() => undefined),
    ]);
    return runPublicPaperSnowball(request, {
      fetchImpl: this.fetchImpl,
      localRecords,
      library,
      resolveLibraryPdfPath: (paperId) => this.libraryStore.pdfPath(paperId),
    });
  }

  async publicVerifyBibliography(
    request: PublicBibliographyVerifyRequest,
  ): Promise<PublicBibliographyVerifyResponse> {
    const [localRecords, library] = await Promise.all([
      this.listRecords(),
      this.libraryStore.load().catch(() => undefined),
    ]);
    return runPublicBibliographyVerification(request, {
      fetchImpl: this.fetchImpl,
      localRecords,
      library,
      resolveLibraryPdfPath: (paperId) => this.libraryStore.pdfPath(paperId),
    });
  }

  async publicFetchPdf(
    request: PublicPaperFetchPdfRequest,
  ): Promise<PublicPaperFetchPdfResponse> {
    const settings = await this.getSettings();
    const saveRoot =
      settings.downloadDirectory && settings.downloadDirectory.trim()
        ? settings.downloadDirectory.trim()
        : resolveWithinRoot(this.literatureDirectory, "Downloads");
    const cleanDoi = cleanDisplayDoi(request.doi);
    const normDoi = normalizeDoi(cleanDoi);
    const normArxiv = normalizeArxivIdValue(request.arxivId);
    const normPmcid = normalizePmcidValue(request.pmcid);

    const existingRecords = await this.listRecords();
    const cachedRecord = existingRecords.find((rec) => {
      if (!rec.pdfPath || extname(rec.pdfPath).toLowerCase() !== ".pdf" || !existsSync(rec.pdfPath)) {
        return false;
      }
      if (normDoi && normalizeDoi(rec.doi) === normDoi) return true;
      if (
        normArxiv &&
        rec.arxivId &&
        normalizeArxivIdValue(rec.arxivId)?.replace(/v\d+$/i, "") ===
          normArxiv.replace(/v\d+$/i, "")
      ) {
        return true;
      }
      if (normPmcid && rec.pmcid && normalizePmcidValue(rec.pmcid) === normPmcid) return true;
      return false;
    });

    if (cachedRecord && cachedRecord.pdfPath) {
      if (request.importToPreview !== false) {
        const openRes = await this.importPublicFetchedPdfToPreview(
          cachedRecord.id,
          request.folderId,
        );
        return {
          ok: true,
          source: cachedRecord.downloadSource ?? "local-cache",
          detail: "已复用本地已下载的公开全文 PDF",
          pdfPath: cachedRecord.pdfPath,
          previewPaperId: openRes.paperId,
          recordId: openRes.record.id,
          alreadyInPreview: openRes.alreadyInPreview,
        };
      }
      return {
        ok: true,
        source: cachedRecord.downloadSource ?? "local-cache",
        detail: "已复用本地已下载的公开全文 PDF",
        pdfPath: cachedRecord.pdfPath,
        recordId: cachedRecord.id,
        ...(cachedRecord.previewPaperId
          ? { previewPaperId: cachedRecord.previewPaperId, alreadyInPreview: true }
          : {}),
      };
    }

    return fetchPublicPaperPdf(request, {
      saveRoot,
      fetchImpl: this.fetchImpl,
      onSavedPdf: async (saved) => {
        const upserted = await this.upsertPublicLookupRecord(request, saved);
        if (request.importToPreview !== false) {
          const openRes = await this.importPublicFetchedPdfToPreview(
            upserted.id,
            request.folderId,
          );
          return {
            recordId: openRes.record.id,
            previewPaperId: openRes.paperId,
            alreadyInPreview: openRes.alreadyInPreview,
          };
        }
        return {
          recordId: upserted.id,
        };
      },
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

  private async searchViaPublicFallback(
    request: LiteratureSearchRequest,
    options: WebOptions,
  ): Promise<LiteratureSearchResponse> {
    const searchedAt = new Date().toISOString();
    const rawQuery = request.query.trim();
    const extractedDoi = extractDoiQuery(rawQuery);
    const effectiveMode: LiteratureSearchMode =
      request.mode ?? (extractedDoi ? "doi" : "keyword");
    const publicSources: PublicAcademicSourceID[] =
      effectiveMode === "doi" || extractedDoi
        ? ["openalex", "crossref", "europepmc", "arxiv", "semanticscholar"]
        : ["openalex", "crossref", "europepmc", "pubmed", "arxiv", "semanticscholar", "dblp"];
    const lookup = await runPublicPaperLookup(
      {
        query: extractedDoi ? cleanDisplayDoi(extractedDoi) : rawQuery,
        sources: publicSources,
        limit: Math.min(Math.max(request.maxResults ?? 20, 1), 60),
        ...(request.yearFrom !== undefined ? { yearFrom: request.yearFrom } : {}),
        ...(request.yearTo !== undefined ? { yearTo: request.yearTo } : {}),
        includeFullTextSnippets: false,
      },
      { fetchImpl: options.fetchImpl ?? this.fetchImpl, signal: options.signal },
    );
    const sourceCounts: Record<string, number> = {};
    const failedSources: string[] = [];
    const errors: Record<string, string> = {};
    for (const trace of lookup.traces) {
      sourceCounts[trace.source] = (sourceCounts[trace.source] ?? 0) + trace.count;
      if (trace.status !== "ok") {
        if (!failedSources.includes(trace.source)) failedSources.push(trace.source);
        if (trace.message) errors[trace.source] = trace.message;
      }
    }
    const records = lookup.items.map((item) => publicItemToUnifiedRecord(item, searchedAt));
    return {
      query: rawQuery,
      effectiveQuery: extractedDoi ? cleanDisplayDoi(extractedDoi) : rawQuery,
      mode: effectiveMode,
      sourcesRequested: [...publicSources],
      sourcesUsed: lookup.sourcesQueried,
      sourceCounts,
      failedSources,
      errors,
      warnings: [],
      rawTotal: lookup.totalRawHits,
      deduplicatedTotal: records.length,
      records,
      searchedAt,
    };
  }

  async search(request: LiteratureSearchRequest): Promise<LiteratureSearchResponse> {
    const response = await this.runWeb(request.requestId ?? randomUUID(), async (options) => {
      const effectiveOptions = request.publicOnly ? { ...options, engine: "public" as const } : options;
      const primary = await searchWebPapers(request, effectiveOptions);
      if (primary.records.length > 0 || effectiveOptions.engine === "openai") {
        return primary;
      }
      const fallback = await this.searchViaPublicFallback(request, effectiveOptions).catch(() => undefined);
      return fallback && fallback.records.length > 0 ? fallback : primary;
    });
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
    const result = await this.runWeb(randomUUID(), async (options) => {
      const primary = await verifyPaperDois(dois, options);
      if (primary.lookupFailed.length === 0) return primary;
      const extra = await verifyDoisViaPublicApis(
        primary.lookupFailed,
        options.fetchImpl ?? this.fetchImpl,
      ).catch(() => undefined);
      if (!extra || extra.found.length === 0) return primary;
      const extraNorm = new Set(extra.found.map((r) => normalizeDoi(r.doi)));
      return {
        ...primary,
        found: [...primary.found, ...extra.found],
        lookupFailed: primary.lookupFailed.filter((d) => !extraNorm.has(normalizeDoi(d))),
      };
    });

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
    const response = await this.runWeb(request.requestId ?? randomUUID(), async (options) => {
      const primary = await searchPassages(request, options);
      if (primary.items.length > 0) return primary;
      const fallback = await searchSnippetsViaPublicApis(
        request,
        options.fetchImpl ?? this.fetchImpl,
      ).catch(() => undefined);
      return fallback && fallback.items.length > 0 ? fallback : primary;
    });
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

  private pruneExpiredZoteroApprovals(): void {
    const now = Date.now();
    for (const [token, entry] of this.zoteroApprovals) {
      if (entry.expiresAtMs <= now) {
        this.zoteroApprovals.delete(token);
      }
    }
  }

  async zoteroStatus(): Promise<LiteratureZoteroStatus> {
    if (this.zoteroBridge) {
      const settings = await this.getSettings();
      return this.zoteroBridge.zoteroStatus(settings);
    }
    const executablePath = detectZoteroExecutable();
    return {
      ok: false,
      installed: Boolean(executablePath),
      ...(executablePath ? { executablePath } : {}),
      running: false,
      version: "",
      read: false,
      write: "no",
      supplements: false,
      easyscholar: false,
      metrics: {
        on: false,
        fields: {
          impact: "extra",
          zone: "extra",
          citations: "extra",
        },
      },
      next: "已启用免外部 CLI 统一文献库暂存与无损 .ris / CSL-JSON 兼容导出。",
    };
  }

  async zoteroItems(options?: {
    collection?: string;
    query?: string;
    fulltext?: boolean;
    tag?: string;
    dois?: string[];
    missingPdf?: boolean;
    limit?: number;
  }): Promise<{ count: number; items: LiteratureZoteroItem[]; withoutDoi?: number }> {
    if (!this.zoteroBridge?.zoteroItems) {
      return { count: 0, items: [] };
    }
    const settings = await this.getSettings();
    return this.zoteroBridge.zoteroItems(settings, options);
  }

  private buildZoteroSaveSummaryLines(
    data: Record<string, unknown>,
    fallbackMessage: string,
  ): string[] {
    const lines: string[] = [];
    if (data.collection && typeof data.collection === "object") {
      const col = data.collection as Record<string, unknown>;
      lines.push(
        `目标分类：${String(col.path ?? "")}${col.created ? "（确认后将新建此分类）" : ""}`,
      );
    }
    if (Array.isArray(data.summary)) {
      for (const line of data.summary) {
        if (typeof line === "string" && line.trim()) lines.push(line.trim());
      }
    }
    if (Array.isArray(data.rows)) {
      const kindLabels: Record<string, string> = {
        new: "新建条目",
        add_pdf: "补挂全文 PDF",
        add_files: "补挂补充材料 (SI)",
        has_pdf: "已在库中且含 PDF（保持不变）",
        in_library: "已在库中（保持不变）",
        not_downloaded: "未下载附件（跳过）",
      };
      for (const row of data.rows.slice(0, 30)) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        const kind = kindLabels[String(r.kind ?? "")] ?? String(r.kind ?? "变更");
        const title = String(r.title || r.doi || "文献").slice(0, 72);
        const suppCount = Number(r.supplements ?? 0);
        lines.push(
          `[${kind}] ${title}${r.pdf ? " · 含 PDF" : ""}${suppCount > 0 ? ` · 含 ${suppCount} 份 SI` : ""}`,
        );
      }
    }
    if (lines.length === 0 && fallbackMessage) {
      lines.push(fallbackMessage);
    }
    return lines;
  }

  async zoteroPreviewSave(
    request: LiteratureZoteroSaveRequest,
  ): Promise<LiteratureZoteroDryRunPreview> {
    if (!this.zoteroBridge?.zoteroRunSave) {
      throw new Error("当前环境未连接可写本地 Zotero 连接器，请使用 .ris / CSL-JSON 兼容导出包。");
    }
    this.pruneExpiredZoteroApprovals();
    const settings = await this.getSettings();
    const records = await this.listRecords();

    const papers: Array<Record<string, unknown>> = [];
    if (request.recordIds?.length) {
      for (const id of request.recordIds) {
        const rec = records.find((r) => r.id === id);
        if (!rec) continue;
        const savedSupps = rec.supplements.filter(
          (s): s is LiteratureSupplementItem & { path: string } =>
            Boolean(s.status === "saved" && s.path && existsSync(s.path)),
        );
        papers.push({
          ...(rec.doi ? { doi: rec.doi } : {}),
          ...(rec.pmid ? { pmid: rec.pmid } : {}),
          title: rec.title,
          ...(rec.year !== undefined ? { year: String(rec.year) } : {}),
          ...(rec.pdfPath && existsSync(rec.pdfPath) ? { pdf: rec.pdfPath } : {}),
          ...(savedSupps.length > 0
            ? {
                supplements: savedSupps.map((s) => ({
                  file: s.path,
                  label: s.label || s.filename,
                })),
              }
            : {}),
        });
      }
    }

    const basePayload: Record<string, unknown> = {
      ...(papers.length > 0 ? { papers } : {}),
      ...(request.folder?.trim() ? { folder: request.folder.trim() } : {}),
      ...(request.dois?.length
        ? { dois: request.dois.map((d) => cleanDisplayDoi(d)).filter(Boolean) }
        : {}),
      ...(request.collection?.trim() ? { collection: request.collection.trim() } : {}),
      ...(request.tags?.length ? { tags: request.tags } : {}),
      ...(request.supplements !== undefined ? { supplements: request.supplements } : {}),
      ...(request.existingPdf ? { existingPdf: request.existingPdf } : {}),
      ...(request.metrics !== undefined ? { metrics: request.metrics } : {}),
    };

    if (!basePayload.papers && !basePayload.folder && !basePayload.dois) {
      throw new Error("请选择需要归档到 Zotero 的文献记录、DOI 或下载目录。");
    }

    const dryRunOut = await this.zoteroBridge.zoteroRunSave(settings, {
      ...basePayload,
      dryRun: true,
    });

    const summaryLines = this.buildZoteroSaveSummaryLines(dryRunOut.data, dryRunOut.message);
    const approvalToken = randomUUID();
    const expiresAtMs = Date.now() + ZOTERO_APPROVAL_TTL_MS;

    this.zoteroApprovals.set(approvalToken, {
      token: approvalToken,
      operation: "save",
      payload: basePayload,
      recordIds: request.recordIds ? [...request.recordIds] : undefined,
      expiresAtMs,
    });

    return {
      approvalToken,
      operation: "save",
      summaryLines,
      rawPreview: dryRunOut.data,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async zoteroCommitSave(approvalToken: string): Promise<Record<string, unknown>> {
    if (!this.zoteroBridge?.zoteroRunSave) {
      throw new Error("当前环境未连接可写本地 Zotero 连接器。");
    }
    this.pruneExpiredZoteroApprovals();
    const pending = this.zoteroApprovals.get(approvalToken);
    if (!pending || pending.operation !== "save") {
      throw new Error("Zotero 写入授权令牌无效或已过期，请先生成变更预览并确认授权后再提交。");
    }
    this.zoteroApprovals.delete(approvalToken);

    const settings = await this.getSettings();
    const committed = await this.zoteroBridge.zoteroRunSave(settings, {
      ...pending.payload,
      dryRun: false,
    });

    if (Array.isArray(committed.data.rows)) {
      const keyByNormDoi = new Map<string, string>();
      for (const row of committed.data.rows) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        const norm = normalizeDoi(typeof r.doi === "string" ? r.doi : undefined);
        const itemKey = typeof r.item === "string" ? r.item.trim() : "";
        if (norm && itemKey) keyByNormDoi.set(norm, itemKey);
      }
      if (keyByNormDoi.size > 0) {
        await this.mutate(async () => {
          const state = await this.ensureStateLoadedUnlocked();
          let changed = false;
          state.records = state.records.map((rec) => {
            const key = keyByNormDoi.get(normalizeDoi(rec.doi));
            if (!key || rec.zoteroKey === key) return rec;
            changed = true;
            return { ...rec, zoteroKey: key, updatedAt: new Date().toISOString() };
          });
          if (changed) await this.persistStateUnlocked();
        });
      }
    }

    return committed.data;
  }

  async zoteroPreviewEdit(
    request: LiteratureZoteroEditRequest,
  ): Promise<LiteratureZoteroDryRunPreview> {
    if (!this.zoteroBridge?.zoteroRunEdit) {
      throw new Error("当前环境未连接可写本地 Zotero 连接器。");
    }
    this.pruneExpiredZoteroApprovals();
    const settings = await this.getSettings();

    const basePayload: Record<string, unknown> = {
      action: request.action,
      ...(request.items?.length ? { items: request.items } : {}),
      ...(request.item?.trim() ? { item: request.item.trim() } : {}),
      ...(request.fields ? { fields: request.fields } : {}),
      ...(request.add?.length ? { add: request.add } : {}),
      ...(request.remove?.length ? { remove: request.remove } : {}),
      ...(request.text !== undefined ? { text: request.text } : {}),
      ...(request.collection?.trim() ? { collection: request.collection.trim() } : {}),
      ...(request.name !== undefined ? { name: request.name } : {}),
      ...(request.parent !== undefined ? { parent: request.parent } : {}),
    };

    const dryRunOut = await this.zoteroBridge.zoteroRunEdit(settings, {
      ...basePayload,
      dryRun: true,
    });

    const summaryLines: string[] = [];
    if (Array.isArray(dryRunOut.data.changes)) {
      for (const ch of dryRunOut.data.changes.slice(0, 40)) {
        if (!ch || typeof ch !== "object") continue;
        const c = ch as Record<string, unknown>;
        summaryLines.push(
          `${String(c.title || c.key || "条目")}：${String(c.change ?? request.action)}`,
        );
      }
    }
    if (summaryLines.length === 0 && dryRunOut.message) {
      summaryLines.push(dryRunOut.message);
    }

    const approvalToken = randomUUID();
    const expiresAtMs = Date.now() + ZOTERO_APPROVAL_TTL_MS;
    this.zoteroApprovals.set(approvalToken, {
      token: approvalToken,
      operation: "edit",
      payload: basePayload,
      expiresAtMs,
    });

    return {
      approvalToken,
      operation: "edit",
      summaryLines,
      rawPreview: dryRunOut.data,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async zoteroCommitEdit(approvalToken: string): Promise<Record<string, unknown>> {
    if (!this.zoteroBridge?.zoteroRunEdit) {
      throw new Error("当前环境未连接可写本地 Zotero 连接器。");
    }
    this.pruneExpiredZoteroApprovals();
    const pending = this.zoteroApprovals.get(approvalToken);
    if (!pending || pending.operation !== "edit") {
      throw new Error("Zotero 编辑授权令牌无效或已过期，请先生成变更预览并确认授权后再提交。");
    }
    this.zoteroApprovals.delete(approvalToken);

    const settings = await this.getSettings();
    const committed = await this.zoteroBridge.zoteroRunEdit(settings, {
      ...pending.payload,
      dryRun: false,
    });
    return committed.data;
  }

  async lookupZoteroPreviewSync(
    request: LookupZoteroSyncRequest,
  ): Promise<LookupZoteroDryRunPreview> {
    return prepareLookupZoteroSyncPreview(this, request);
  }

  async lookupZoteroCommitSync(
    approvalToken: string,
  ): Promise<LookupZoteroCommitResult> {
    return commitLookupZoteroSync(this, approvalToken);
  }

  dispose(){
    this.zoteroApprovals.clear();
    clearPendingLookupZoteroSyncsForStore(this);
    this.libraryChangeListeners.clear();
    for(const job of this.pending.values())job.abort();
    this.pending.clear();
    this.zoteroBridge?.dispose?.();
  }
}
