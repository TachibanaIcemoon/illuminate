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
  DownloadOaSupplementRequest,
  LiteratureAdapterSettings,
  LiteratureCitationLookupRequest,
  LiteratureCitationResponse,
  LiteratureDoiVerifyResponse,
  LiteratureDownloadAttempt,
  LiteratureDownloadEnqueueRequest,
  LiteratureDownloadEvent,
  LiteratureDownloadTask,
  LiteratureJournalMetricsRequest,
  LiteratureJournalMetricsResponse,
  LiteratureSearchHistoryEntry,
  LiteratureSearchMode,
  LiteratureSearchRequest,
  LiteratureSearchResponse,
  LiteratureSnippetRequest,
  LiteratureSnippetResponse,
  LiteratureSupplementItem,
  LiteratureZoteroCollection,
  LiteratureZoteroDryRunPreview,
  LiteratureZoteroDuplicateGroup,
  LiteratureZoteroEditRequest,
  LiteratureZoteroExportRequest,
  LiteratureZoteroExportResponse,
  LiteratureZoteroItem,
  LiteratureZoteroSaveRequest,
  LiteratureZoteroStatus,
  LiteratureZoteroTag,
  LookupZoteroSyncCommitResult,
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncRequest,
  OpenInPreviewRequest,
  OpenInPreviewResult,
  PaperSearchEnvironmentStatus,
  PaperSearchKeyTestResult,
  PublicAcademicSourceID,
  PublicBibliographyVerifyRequest,
  PublicBibliographyVerifyResponse,
  PublicPaperFetchPdfRequest,
  PublicPaperFetchPdfResult,
  PublicPaperLookupRequest,
  PublicPaperLookupResponse,
  PublicPaperSnowballRequest,
  PublicPaperSnowballResponse,
  SchoolSetupRequest,
  SchoolSetupResult,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import type { Paper } from "../src/shared/models.js";
import { atomicWriteJson } from "./atomic-file.js";
import type { LibraryStore } from "./library-store.js";
import {
  PaperSearchAdapter,
  resolvePaperSearchRuntime,
} from "./paper-search-adapter.js";
import { ProjectFileStore } from "./project-file-store.js";
import { CampusError, campusPDFLimit, checkedProfile, profileKey, type CampusGateway } from "./campus-download.js";
import {
  createDesktopPublicFetch,
  fetchPublicPaperPdf,
  lookupCitationsViaPublicApis,
  normalizeArxivIdValue,
  normalizePmcidValue,
  publicItemToUnifiedRecord,
  runPublicBibliographyVerification,
  runPublicPaperLookup,
  runPublicPaperSnowball,
  searchSnippetsViaPublicApis,
  verifyDoisViaPublicApis,
} from "./public-paper-lookup.js";
import { resolveWithinRoot } from "./validation.js";
import {
  clearPendingLookupZoteroSyncsForStore,
  commitLookupZoteroSync,
  prepareLookupZoteroSyncPreview,
} from "./zotero-lookup-sync.js";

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
const MAX_AUTO_OA_SUPPLEMENT_PDF_BYTES = 50 * 1024 * 1024;
const MAX_AUTO_OA_SUPPLEMENT_PDF_COUNT = 3;
const ZOTERO_APPROVAL_TTL_MS = 10 * 60 * 1_000;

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

interface QueuedTaskRuntimeOptions {
  discoverOpenAccessSupplements: boolean;
  school?: string;
  savePath?: string;
  folderName?: string;
  forceRedownload?: boolean;
}

interface PendingZoteroApproval {
  token: string;
  operation: "save" | "edit";
  payload: Record<string, unknown>;
  recordIds?: string[];
  expiresAtMs: number;
}

function defaultDownloadDirectory(dataRoot: string): string {
  try {
    const home = homedir();
    if (home) return join(home, "Downloads", "PaperSearch");
  } catch {
    // Fall back to app data directory if homedir is unavailable.
  }
  return resolveWithinRoot(dataRoot, "Literature", "Downloads");
}

export function createDefaultLiteratureSettings(dataRoot: string): LiteratureAdapterSettings {
  return {
    catalogMode:"auto", autoImportToPreview:true,
    customCliPath: "",
    downloadDirectory: defaultDownloadDirectory(dataRoot),
    defaultSources: ["crossref", "openalex", "pubmed", "europepmc", "arxiv"],
    concurrencyMode: "serial",
    maxConcurrentDownloads: 2,
    timeoutSec: 120,
    useSciHubFallback: false,
    autoVerifyDoi: true,
    discoverOaSupplements: true,
  };
}

function normalizeSettings(
  raw: Partial<LiteratureAdapterSettings> | undefined,
  fallback: LiteratureAdapterSettings,
): LiteratureAdapterSettings {
  const sources = Array.isArray(raw?.defaultSources)
    ? raw.defaultSources.map((s) => String(s).trim()).filter(Boolean)
    : fallback.defaultSources;
  const maxConcurrent =
    typeof raw?.maxConcurrentDownloads === "number" && Number.isFinite(raw.maxConcurrentDownloads)
      ? Math.min(Math.max(Math.trunc(raw.maxConcurrentDownloads), 1), 4)
      : fallback.maxConcurrentDownloads;
  const timeoutSec =
    typeof raw?.timeoutSec === "number" && Number.isFinite(raw.timeoutSec)
      ? Math.min(Math.max(Math.trunc(raw.timeoutSec), 15), 600)
      : fallback.timeoutSec;

  return {
    ...(raw?.campusProfile ? { campusProfile:checkedProfile(raw.campusProfile) } : {}),
    catalogMode:raw?.catalogMode==="federated"?"federated":"auto",
    autoImportToPreview:raw?.autoImportToPreview!==false,
    customCliPath:
      typeof raw?.customCliPath === "string" ? raw.customCliPath.trim() : fallback.customCliPath,
    downloadDirectory:
      typeof raw?.downloadDirectory === "string" && raw.downloadDirectory.trim()
        ? raw.downloadDirectory.trim()
        : fallback.downloadDirectory,
    defaultSources: sources.length > 0 ? sources : fallback.defaultSources,
    concurrencyMode: raw?.concurrencyMode === "parallel" ? "parallel" : "serial",
    maxConcurrentDownloads: maxConcurrent,
    timeoutSec,
    useSciHubFallback:
      typeof raw?.useSciHubFallback === "boolean"
        ? raw.useSciHubFallback
        : fallback.useSciHubFallback,
    autoVerifyDoi:
      typeof raw?.autoVerifyDoi === "boolean" ? raw.autoVerifyDoi : fallback.autoVerifyDoi,
    discoverOaSupplements:
      typeof raw?.discoverOaSupplements === "boolean"
        ? raw.discoverOaSupplements
        : fallback.discoverOaSupplements,
  };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sanitizeRecordFolderSegment(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 96);
  return cleaned || "paper";
}

function isCnkiRecordOrItem(item: {
  source?: string;
  cnkiId?: string;
  paperId?: string;
  sources?: string[];
}): boolean {
  if (item.source?.toLowerCase() === "cnki") return true;
  if (item.cnkiId?.trim()) return true;
  if (item.paperId?.toLowerCase().startsWith("cnki:")) return true;
  if (item.sources?.some((s) => s.toLowerCase() === "cnki")) return true;
  return false;
}

export class LiteratureStore {
  readonly literatureDirectory: string;
  readonly statePath: string;

  private stateCache?: LiteratureHubPersistedState;
  private mutationQueue: Promise<void> = Promise.resolve();
  private readonly downloadListeners = new Set<(event: LiteratureDownloadEvent) => void>();
  private readonly libraryChangeListeners = new Set<() => void>();
  private readonly activeTaskControllers = new Map<string, AbortController>();
  private readonly activeCnkiTasks = new Set<string>();
  private readonly taskRuntimeOptions = new Map<string, QueuedTaskRuntimeOptions>();
  private readonly zoteroApprovals = new Map<string, PendingZoteroApproval>();
  private pumpingQueue = false;
  private readonly projectFiles: ProjectFileStore;
  private activeCampus = false;
  private readingQueue:Promise<void>=Promise.resolve();
  private readonly readingDigests = new Map<string, { stamp:string; digest:string }>();
  private readonly activeRecords = new Set<string>();
  readonly campus?: CampusGateway;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private disposed = false;

  constructor(
    readonly dataRoot: string,
    private readonly libraryStore: LibraryStore,
    readonly adapter: PaperSearchAdapter = new PaperSearchAdapter(),
    campusOrFetch?: CampusGateway | typeof fetch,
    fetchImpl?: typeof fetch,
  ) {
    if (typeof campusOrFetch === "function") {
      this.campus = undefined;
      this.fetchImpl = campusOrFetch;
      this.hasCustomFetch = true;
    } else {
      this.campus = campusOrFetch;
      this.fetchImpl = fetchImpl ?? createDesktopPublicFetch();
      this.hasCustomFetch = typeof fetchImpl === "function";
    }
    this.projectFiles=new ProjectFileStore(dataRoot);
    this.literatureDirectory = resolveWithinRoot(dataRoot, "Literature");
    this.statePath = resolveWithinRoot(this.literatureDirectory, "literature-hub.v1.json");
  }

  onDownloadEvent(listener: (event: LiteratureDownloadEvent) => void): () => void {
    this.downloadListeners.add(listener);
    return () => {
      this.downloadListeners.delete(listener);
    };
  }

  onLibraryChanged(listener: () => void): () => void {
    this.libraryChangeListeners.add(listener);
    return () => {
      this.libraryChangeListeners.delete(listener);
    };
  }

  private emitDownloadEvent(event: LiteratureDownloadEvent): void {
    for (const listener of this.downloadListeners) {
      try {
        listener(event);
      } catch {
        // Isolate individual listener errors.
      }
    }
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
            stageLabel: "应用重启后任务已终止（可点击重试）",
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
      this.stateCache = {
        version: 1,
        settings: defaults,
        records: [],
        searchHistory: [],
        downloads: [],
      };
      return this.stateCache;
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
    void this.pumpDownloadQueue();
    return updated;
  }

  async environment(options?: {
    validateKeys?: boolean;
  }): Promise<PaperSearchEnvironmentStatus> {
    const settings = await this.getSettings();
    return this.adapter.inspectEnvironment(settings, options);
  }

  async setConfigKey(key: string, value: string): Promise<void> {
    const settings = await this.getSettings();
    await this.adapter.setConfigKey(settings, key, value);
  }

  async unsetConfigKey(key: string): Promise<void> {
    const settings = await this.getSettings();
    await this.adapter.unsetConfigKey(settings, key);
  }

  async testConfigKey(key?: string): Promise<PaperSearchKeyTestResult[]> {
    const settings = await this.getSettings();
    return this.adapter.testConfigKey(settings, key);
  }

  async checkUpdates(): Promise<{
    current: string;
    latest?: string | null;
    hasUpdate: boolean;
    notes: string;
  }> {
    const settings = await this.getSettings();
    return this.adapter.checkUpdates(settings);
  }

  async installOrUpdateCli(
    action: "install" | "update",
  ): Promise<{ ok: boolean; version?: string; message: string }> {
    const settings = await this.getSettings();
    return this.adapter.installOrUpdateCli(settings, action);
  }

  async installSchoolExtension(options?: {
    force?: boolean;
  }): Promise<{ ok: boolean; message: string }> {
    const settings = await this.getSettings();
    return this.adapter.installSchoolExtension(settings, options);
  }

  async configureSchool(request: SchoolSetupRequest): Promise<SchoolSetupResult> {
    const settings = await this.getSettings();
    return this.adapter.configureSchool(settings, request);
  }

  async listCarsiSchools(
    keyword: string,
  ): Promise<Array<{ name: string; name_en?: string; domain?: string; entity_id?: string }>> {
    const settings = await this.getSettings();
    return this.adapter.listCarsiSchools(settings, keyword);
  }

  async testSchoolLogin(
    doi: string,
  ): Promise<{ ok: boolean; state?: string; message: string }> {
    const settings = await this.getSettings();
    return this.adapter.testSchoolLogin(settings, doi);
  }

  async openExternalSettings(page?: string): Promise<{ ok: boolean; message: string }> {
    const settings = await this.getSettings();
    return this.adapter.openExternalSettings(settings, page);
  }

  async failuresReport(): Promise<string> {
    const settings = await this.getSettings();
    return this.adapter.failuresReport(settings);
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

  private mapSourcesToPublicApiIds(
    sources?: readonly string[],
    platform?: string,
  ): PublicAcademicSourceID[] {
    const raw =
      platform && platform.trim() && platform !== "all" && platform !== "no-key"
        ? [platform.trim()]
        : sources && sources.length > 0
          ? sources
          : [];
    const mapped: PublicAcademicSourceID[] = [];
    const push = (id: PublicAcademicSourceID) => {
      if (!mapped.includes(id)) mapped.push(id);
    };
    for (const entry of raw) {
      const lower = entry.trim().toLowerCase();
      if (lower === "openalex") push("openalex");
      else if (lower === "crossref") push("crossref");
      else if (lower === "pubmed") push("pubmed");
      else if (lower === "europepmc" || lower === "pmc") push("europepmc");
      else if (lower === "arxiv") push("arxiv");
      else if (lower === "dblp") push("dblp");
      else if (
        lower === "semanticscholar" ||
        lower === "semantic_scholar" ||
        lower === "s2"
      ) {
        push("semanticscholar");
      }
    }
    return mapped.length > 0
      ? mapped
      : ["openalex", "crossref", "europepmc", "pubmed", "arxiv", "semanticscholar", "dblp"];
  }

  private async searchViaPublicFallback(
    request: LiteratureSearchRequest,
  ): Promise<LiteratureSearchResponse> {
    const searchedAt = new Date().toISOString();
    const rawQuery = request.query.trim();
    if (!rawQuery) {
      throw new Error("请输入检索词或 DOI。");
    }

    const extractedDoi = extractDoiQuery(rawQuery);
    const effectiveMode: LiteratureSearchMode =
      request.mode ?? (extractedDoi ? "doi" : "keyword");

    if (effectiveMode === "cnki") {
      const cnkiNotice =
        "中国知网（CNKI）检索需安装并启用 PaperSearch 桌面扩展（请在 Literature Settings → 学校机构认证 中安装并开启）。国际公开学术论文可直接使用默认公开接口检索。";
      return {
        query: rawQuery,
        effectiveQuery: rawQuery,
        mode: "cnki",
        sourcesRequested: ["cnki"],
        sourcesUsed: ["cnki"],
        sourceCounts: { cnki: 0 },
        failedSources: ["cnki"],
        errors: { cnki: cnkiNotice },
        warnings: [cnkiNotice],
        rawTotal: 0,
        deduplicatedTotal: 0,
        records: [],
        diagnosticSummary: cnkiNotice,
        searchedAt,
      };
    }

    let yearFrom = request.yearFrom;
    let yearTo = request.yearTo;
    if (yearFrom === undefined && yearTo === undefined && request.year?.trim()) {
      const rangeMatch = /^(\d{4})\s*-\s*(\d{4})?$/.exec(request.year.trim());
      if (rangeMatch) {
        yearFrom = Number(rangeMatch[1]);
        if (rangeMatch[2]) yearTo = Number(rangeMatch[2]);
      } else if (/^\d{4}$/.test(request.year.trim())) {
        yearFrom = Number(request.year.trim());
        yearTo = yearFrom;
      }
    }

    const publicSources =
      effectiveMode === "doi" || extractedDoi
        ? (["openalex", "crossref", "europepmc", "arxiv", "semanticscholar"] as PublicAcademicSourceID[])
        : this.mapSourcesToPublicApiIds(request.sources, request.platform);

    const lookup = await runPublicPaperLookup(
      {
        query: extractedDoi ? cleanDisplayDoi(extractedDoi) : rawQuery,
        sources: publicSources,
        limit: Math.min(Math.max(request.maxResults ?? 20, 1), 60),
        ...(yearFrom !== undefined ? { yearFrom } : {}),
        ...(yearTo !== undefined ? { yearTo } : {}),
        includeFullTextSnippets: false,
      },
      { fetchImpl: this.fetchImpl },
    );

    const sourceCounts: Record<string, number> = {};
    const failedSources: string[] = [];
    const errors: Record<string, string> = {};
    const warnings: string[] = [];

    for (const trace of lookup.traces) {
      sourceCounts[trace.source] = (sourceCounts[trace.source] ?? 0) + trace.count;
      if (trace.status !== "ok") {
        if (!failedSources.includes(trace.source)) {
          failedSources.push(trace.source);
        }
        if (trace.message) {
          errors[trace.source] = trace.message;
        }
      }
    }

    let records = lookup.items.map((item) => publicItemToUnifiedRecord(item, searchedAt));
    if (request.author?.trim()) {
      const needle = request.author.trim().toLowerCase();
      records = records.filter((r) =>
        r.authors.some((a) => a.toLowerCase().includes(needle)),
      );
    }
    if (request.journal?.trim()) {
      const needle = request.journal.trim().toLowerCase();
      records = records.filter((r) => r.journal.toLowerCase().includes(needle));
    }
    if (request.sortBy === "citations") {
      const dir = request.sortOrder === "asc" ? 1 : -1;
      records.sort((a, b) => ((a.citationCount ?? 0) - (b.citationCount ?? 0)) * dir);
    } else if (request.sortBy === "date") {
      const dir = request.sortOrder === "asc" ? 1 : -1;
      records.sort((a, b) => ((a.year ?? 0) - (b.year ?? 0)) * dir);
    }

    return {
      query: rawQuery,
      effectiveQuery: extractedDoi ? cleanDisplayDoi(extractedDoi) : rawQuery,
      mode: effectiveMode,
      sourcesRequested: [...publicSources],
      sourcesUsed: lookup.sourcesQueried,
      sourceCounts,
      failedSources,
      errors,
      warnings,
      rawTotal: lookup.totalRawHits,
      deduplicatedTotal: records.length,
      records,
      diagnosticSummary: "已通过内置公开学术接口（OpenAlex / Crossref / Europe PMC / arXiv / Semantic Scholar）完成免密钥检索。",
      searchedAt,
    };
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
  ): Promise<PublicPaperFetchPdfResult> {
    const settings = await this.getSettings();
    const cleanDoi = cleanDisplayDoi(request.doi);
    const normDoi = normalizeDoi(cleanDoi);
    const normArxiv = normalizeArxivIdValue(request.arxivId);
    const normPmcid = normalizePmcidValue(request.pmcid);

    // Check if already downloaded on disk in LiteratureStore
    const existingRecords = await this.listRecords();
    const cachedRecord = existingRecords.find((rec) => {
      if (!rec.pdfPath || extname(rec.pdfPath).toLowerCase() !== ".pdf" || !existsSync(rec.pdfPath)) {
        return false;
      }
      if (normDoi && normalizeDoi(rec.doi) === normDoi) return true;
      if (normArxiv && rec.arxivId && normalizeArxivIdValue(rec.arxivId)?.replace(/v\d+$/i, "") === normArxiv.replace(/v\d+$/i, "")) {
        return true;
      }
      if (normPmcid && rec.pmcid && normalizePmcidValue(rec.pmcid) === normPmcid) return true;
      return false;
    });

    if (cachedRecord && cachedRecord.pdfPath) {
      if (request.importToPreview !== false) {
        const openRes = await this.openInPreview({
          recordId: cachedRecord.id,
          target: "main",
          folderId: request.folderId,
        });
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
      saveRoot: settings.downloadDirectory,
      fetchImpl: this.fetchImpl,
      onSavedPdf: async (saved) => {
        const now = new Date().toISOString();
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

        const upserted = await this.mutate(async () => {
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

        if (request.importToPreview !== false) {
          const openRes = await this.openInPreview({
            recordId: upserted.id,
            target: "main",
            folderId: request.folderId,
          });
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

  private shouldAttemptCliAdapter(settings: LiteratureAdapterSettings): boolean {
    if (!(this.adapter instanceof PaperSearchAdapter)) {
      return true;
    }
    if (settings.catalogMode === "federated") {
      return true;
    }
    if (this.hasCustomFetch && !resolvePaperSearchRuntime(settings.customCliPath).installed) {
      return false;
    }
    return true;
  }

  async search(request: LiteratureSearchRequest): Promise<LiteratureSearchResponse> {
    const settings = await this.getSettings();
    let response: LiteratureSearchResponse;
    if (this.shouldAttemptCliAdapter(settings)) {
      try {
        response = await this.adapter.search(settings, request);
      } catch (error) {
        if (settings.catalogMode === "federated" || !(this.adapter instanceof PaperSearchAdapter)) {
          throw error;
        }
        response = await this.searchViaPublicFallback(request);
      }
    } else {
      response = await this.searchViaPublicFallback(request);
    }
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
    const settings = await this.getSettings();
    let result: LiteratureDoiVerifyResponse;
    if (this.shouldAttemptCliAdapter(settings)) {
      try {
        result = await this.adapter.verifyDois(settings, dois);
      } catch (error) {
        if (settings.catalogMode === "federated" || !(this.adapter instanceof PaperSearchAdapter)) {
          throw error;
        }
        result = await verifyDoisViaPublicApis(dois, this.fetchImpl);
      }
    } else {
      result = await verifyDoisViaPublicApis(dois, this.fetchImpl);
    }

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

  async searchSnippets(request: LiteratureSnippetRequest): Promise<LiteratureSnippetResponse> {
    return this.snippets(request);
  }

  async snippets(request: LiteratureSnippetRequest): Promise<LiteratureSnippetResponse> {
    const settings = await this.getSettings();
    let response: LiteratureSnippetResponse;
    if (this.shouldAttemptCliAdapter(settings)) {
      try {
        response = await this.adapter.snippets(settings, request);
        if (!response.configured && response.items.length === 0 && this.hasCustomFetch) {
          const publicFallback = await searchSnippetsViaPublicApis(request, this.fetchImpl).catch(
            () => undefined,
          );
          if (publicFallback) {
            response = publicFallback;
          }
        }
      } catch (error) {
        if (settings.catalogMode === "federated" || !(this.adapter instanceof PaperSearchAdapter)) {
          throw error;
        }
        response = await searchSnippetsViaPublicApis(request, this.fetchImpl);
      }
    } else {
      response = await searchSnippetsViaPublicApis(request, this.fetchImpl);
    }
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

  async metrics(
    request: LiteratureJournalMetricsRequest,
  ): Promise<LiteratureJournalMetricsResponse> {
    const settings = await this.getSettings();
    const response = await this.adapter.metrics(settings, request);

    const foundByJournal = new Map(
      response.rows
        .filter((row) => row.status === "found")
        .map((row) => [row.journal.trim().toLowerCase(), row]),
    );

    if (foundByJournal.size > 0) {
      await this.mutate(async () => {
        const state = await this.ensureStateLoadedUnlocked();
        let changed = false;
        state.records = state.records.map((rec) => {
          const row = foundByJournal.get(rec.journal.trim().toLowerCase());
          if (!row) return rec;
          changed = true;
          return {
            ...rec,
            ...(row.citationCount !== undefined &&
            (rec.citationCount === undefined || row.citationCount > rec.citationCount)
              ? { citationCount: row.citationCount }
              : {}),
            metrics: {
              ...(row.impactFactor ? { impactFactor: row.impactFactor } : {}),
              ...(row.impactFactor5y ? { impactFactor5y: row.impactFactor5y } : {}),
              ...(row.jcrQuartile ? { jcrQuartile: row.jcrQuartile } : {}),
              ...(row.casUpgraded ? { casUpgraded: row.casUpgraded } : {}),
              ...(row.casBase ? { casBase: row.casBase } : {}),
              ...(row.xrZone ? { xrZone: row.xrZone } : {}),
              ...((row.citationCount ?? rec.citationCount) !== undefined
                ? { citationCount: row.citationCount ?? rec.citationCount }
                : {}),
              dataSource: row.dataSource,
              dataYearNote: row.dataYearNote,
              queriedAt: response.queriedAt,
            },
            updatedAt: response.queriedAt,
          };
        });
        if (changed) await this.persistStateUnlocked();
      });
    }

    return response;
  }

  async lookupCitations(
    request: LiteratureCitationLookupRequest,
  ): Promise<LiteratureCitationResponse> {
    return this.citations(request);
  }

  async citations(
    request: LiteratureCitationLookupRequest,
  ): Promise<LiteratureCitationResponse> {
    const settings = await this.getSettings();
    let response: LiteratureCitationResponse;
    if (this.shouldAttemptCliAdapter(settings)) {
      try {
        response = await this.adapter.citations(settings, request);
      } catch (error) {
        if (settings.catalogMode === "federated" || !(this.adapter instanceof PaperSearchAdapter)) {
          throw error;
        }
        response = await lookupCitationsViaPublicApis(request, this.fetchImpl);
      }
    } else {
      response = await lookupCitationsViaPublicApis(request, this.fetchImpl);
    }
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

  async enqueueDownload(
    request: LiteratureDownloadEnqueueRequest,
    signIn?:()=>Promise<void>,
  ): Promise<LiteratureDownloadTask[]> {
    if (!Array.isArray(request.items) || request.items.length === 0) {
      throw new Error("请选择至少一篇需要下载的文献。");
    }

    let session = this.campus?.state();
    const useCampus = request.useCampus === true || (request.useCampus === undefined && request.useEntitledAccess===true &&
      (session?.phase==="ready" || session?.phase==="verified" || session?.account?.enabled===true));
    const projectID=request.projectID ?? (useCampus?"default-workspace":undefined);
    if(projectID!==undefined && (typeof projectID!=="string" || !projectID))throw Error("请选择目标项目。");
    const target=projectID?await this.projectFiles.paperDestination(projectID):undefined;
    if(useCampus && signIn && session?.account?.enabled && !["ready","verified"].includes(session.phase)){
      await signIn();
      session=this.campus?.state();
      if(projectID && (await this.projectFiles.paperDestination(projectID)).stamp!==target?.stamp)
        throw Error("登录期间项目文件夹发生变化，请确认下载位置后重新提交。");
    }
    if(useCampus && (!session || !["ready","verified"].includes(session.phase)))
      throw Error("请先完成学校登录，再提交本次下载。");
    const campusProfile=useCampus&&session ? this.campus?.identity?.()??profileKey(session.profile):undefined;
    const batchGroupId = request.items.length > 1 ? randomUUID() : undefined;

    const { enqueuedTasks, snapshot } = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const now = new Date().toISOString();
      const createdOrReused: LiteratureDownloadTask[] = [];

      for (const item of request.items) {
        const cleanDoi = cleanDisplayDoi(item.doi);
        const normDoi = normalizeDoi(cleanDoi);

        let recordIndex = -1;
        if (item.recordId) {
          recordIndex = state.records.findIndex((r) => r.id === item.recordId);
        }
        if (recordIndex < 0 && normDoi) {
          recordIndex = state.records.findIndex((r) => normalizeDoi(r.doi) === normDoi);
        }
        if (recordIndex < 0 && item.cnkiId) {
          recordIndex = state.records.findIndex(
            (r) => r.cnkiId?.toLowerCase() === item.cnkiId?.toLowerCase(),
          );
        }
        if (recordIndex < 0 && item.paperId) {
          recordIndex = state.records.findIndex((r) => r.paperId === item.paperId);
        }

        let record: UnifiedLiteratureRecord;
        if (recordIndex >= 0) {
          record = state.records[recordIndex];
        } else {
          record = normalizeRawPaperSearchRecord(
            {
              doi: cleanDoi,
              paperId: item.paperId ?? cleanDoi,
              cnkiId: item.cnkiId,
              title: item.title || cleanDoi || item.paperId || "待下载文献",
              journal: item.journal || "",
              year: item.year,
              source: item.source || (item.cnkiId ? "cnki" : "crossref"),
            },
            item.source,
          );
          state.records.unshift(record);
          recordIndex = 0;
        }

        // Reuse active queued/running task for the same record or normalized DOI
        const existingActive = state.downloads.find(
          (t) =>
            (t.status === "queued" || t.status === "running") &&
            t.projectID===projectID && t.projectStamp===target?.stamp && !!t.useCampus===useCampus &&
            t.campusProfile===campusProfile &&
            (t.recordId === record.id ||
              (normDoi && normalizeDoi(t.doi) === normDoi)),
        );
        if (existingActive) {
          createdOrReused.push({ ...existingActive });
          continue;
        }

        const taskId = randomUUID();
        const includeSupplements = request.includeSupplements !== false;
        const discoverOa =
          request.discoverOpenAccessSupplements ?? state.settings.discoverOaSupplements;
        const useEntitledAccess = useCampus || request.useEntitledAccess === true;
        const useSciHub = !useCampus && (request.useSciHub ?? state.settings.useSciHubFallback);

        const task: LiteratureDownloadTask = {
          taskId,
          ...(projectID && request.autoImportToPreview===true && state.settings.autoImportToPreview!==false
            ? {autoImportToPreview:true,previewFolderID:typeof request.previewFolderID==="string"?request.previewFolderID:undefined}
            : {}),
          ...(projectID && target ? { projectID, projectStamp:target.stamp, projectStorage:target.storage,
            projectName:typeof request.projectName==="string"?request.projectName.trim().slice(0,100):undefined } : {}),
          ...(useCampus ? {useCampus,campusProfile} : {}),
          ...(batchGroupId ? { batchGroupId } : {}),
          recordId: record.id,
          doi: record.doi || cleanDoi,
          ...(record.paperId || item.paperId
            ? { paperId: record.paperId || item.paperId }
            : {}),
          title: record.title,
          ...(record.journal ? { journal: record.journal } : {}),
          includeSupplements,
          useEntitledAccess,
          useSciHub,
          status: "queued",
          stageLabel: "排队等待下载",
          ...(!projectID && record.pdfPath && existsSync(record.pdfPath) ? { pdfPath: record.pdfPath } : {}),
          supplements: record.supplements.map((s) => ({ ...s })),
          attempts: [],
          createdAt: now,
        };

        this.taskRuntimeOptions.set(taskId, {
          discoverOpenAccessSupplements: discoverOa,
          ...(request.school?.trim() ? { school: request.school.trim() } : {}),
          ...(request.savePath?.trim() ? { savePath: request.savePath.trim() } : {}),
          ...(request.folderName?.trim() ? { folderName: request.folderName.trim() } : {}),
          forceRedownload: false,
        });

        if (
          !(
            record.downloadStatus === "downloaded" &&
            record.pdfPath &&
            existsSync(record.pdfPath)
          )
        ) {
          state.records[recordIndex] = {
            ...record,
            downloadStatus: "queued",
            updatedAt: now,
          };
        }

        state.downloads.unshift(task);
        createdOrReused.push({ ...task });
      }

      state.downloads = retainDownloadHistory(state.downloads);
      await this.persistStateUnlocked();
      return {
        enqueuedTasks: createdOrReused,
        snapshot: state.downloads.map((t) => ({ ...t })),
      };
    });

    this.emitDownloadEvent({
      type: "queue_snapshot",
      tasks: snapshot,
    });
    void this.pumpDownloadQueue();

    return enqueuedTasks;
  }

  async cancelDownload(taskId: string): Promise<void> {
    const controller = this.activeTaskControllers.get(taskId);
    controller?.abort();

    const eventPayload = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.downloads.findIndex((t) => t.taskId === taskId);
      if (idx < 0) return undefined;

      const task = state.downloads[idx];
      if (task.status !== "queued" && task.status !== "running") {
        return undefined;
      }

      const now = new Date().toISOString();
      const updatedTask: LiteratureDownloadTask = {
        ...task,
        status: "cancelled",
        stageLabel: "已取消",
        finishedAt: now,
      };
      state.downloads[idx] = updatedTask;
      this.taskRuntimeOptions.delete(taskId);

      const recIdx = state.records.findIndex((r) => r.id === task.recordId);
      let updatedRecord: UnifiedLiteratureRecord | undefined;
      if (recIdx >= 0) {
        const rec = state.records[recIdx];
        const hasPdf = Boolean(rec.pdfPath && existsSync(rec.pdfPath));
        updatedRecord = {
          ...rec,
          downloadStatus: hasPdf ? "downloaded" : "none",
          updatedAt: now,
        };
        state.records[recIdx] = updatedRecord;
      }

      await this.persistStateUnlocked();
      return {
        task: updatedTask,
        tasks: state.downloads.map((t) => ({ ...t })),
        record: updatedRecord,
      };
    });

    if (eventPayload) {
      this.emitDownloadEvent({
        type: "updated",
        ...eventPayload,
      });
    }
    void this.pumpDownloadQueue();
  }

  async retryDownload(taskId: string, useEntitledAccess?:boolean): Promise<LiteratureDownloadTask> {
    const { updatedTask, tasks, record } = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.downloads.findIndex((t) => t.taskId === taskId);
      if (idx < 0) {
        throw new Error("未找到对应的下载任务。");
      }

      const existing = state.downloads[idx];
      if (existing.status === "running" || existing.status === "queued") {
        return {
          updatedTask: { ...existing },
          tasks: state.downloads.map((t) => ({ ...t })),
          record: state.records.find((r) => r.id === existing.recordId),
        };
      }

      const now = new Date().toISOString();
      const session=this.campus?.state();
      const optedIn=useEntitledAccess ?? existing.useEntitledAccess;
      const useCampus=optedIn && (existing.useCampus || session?.phase==="ready" || session?.phase==="verified");
      if(useCampus && (!session || !["ready","verified"].includes(session.phase)))throw Error("请先完成学校登录。");
      const projectID=existing.projectID??(useCampus?"default-workspace":undefined);
      const destination=projectID?await this.projectFiles.paperDestination(projectID):undefined;
      if (existing.projectStamp && existing.projectStamp!==destination?.stamp)
        throw Error("下载目标目录已经改变，请从原文献重新提交。");
      const resetTask: LiteratureDownloadTask = {
        ...existing,
        projectID, projectStorage:destination?.storage, projectStamp:destination?.stamp,
        useEntitledAccess:optedIn, useCampus, useSciHub:useCampus?false:existing.useSciHub,
        campusProfile:useCampus&&session?this.campus?.identity?.()??profileKey(session.profile):undefined,
        previewIssue:undefined,previewPaperID:undefined,
        status: "queued",
        stageLabel: "等待重新下载",
        attempts: [],
        error: undefined,
        failureClass: undefined,
        startedAt: undefined,
        finishedAt: undefined,
      };
      state.downloads[idx] = resetTask;

      this.taskRuntimeOptions.set(taskId, {
        discoverOpenAccessSupplements: state.settings.discoverOaSupplements,
        forceRedownload: true,
      });

      const recIdx = state.records.findIndex((r) => r.id === resetTask.recordId);
      let updatedRec: UnifiedLiteratureRecord | undefined;
      if (recIdx >= 0) {
        updatedRec = {
          ...state.records[recIdx],
          downloadStatus: "queued",
          updatedAt: now,
        };
        state.records[recIdx] = updatedRec;
      }

      await this.persistStateUnlocked();
      return {
        updatedTask: { ...resetTask },
        tasks: state.downloads.map((t) => ({ ...t })),
        record: updatedRec,
      };
    });

    this.emitDownloadEvent({
      type: "updated",
      task: updatedTask,
      tasks,
      ...(record ? { record } : {}),
    });
    void this.pumpDownloadQueue();
    return updatedTask;
  }

  private async pumpDownloadQueue(): Promise<void> {
    if (this.pumpingQueue || this.disposed) return;
    this.pumpingQueue = true;

    try {
      for (;;) {
        if (this.disposed) break;

        const nextJob = await this.mutate(async () => {
          const state = await this.ensureStateLoadedUnlocked();
          const maxConcurrency =
            state.settings.concurrencyMode === "parallel"
              ? Math.min(Math.max(state.settings.maxConcurrentDownloads || 2, 1), 4)
              : 1;

          if (this.activeTaskControllers.size >= maxConcurrency) {
            return undefined;
          }

          // Pick oldest queued task (FIFO) that respects CNKI strict 1-by-1 serial rule
          for (let i = state.downloads.length - 1; i >= 0; i -= 1) {
            const candidate = state.downloads[i];
            if (candidate.status !== "queued") continue;
            if (this.activeRecords.has(candidate.recordId) || (candidate.useCampus && this.activeCampus)) continue;

            const record = state.records.find((r) => r.id === candidate.recordId);
            const isCnki = isCnkiRecordOrItem({
              cnkiId: record?.cnkiId,
              paperId: candidate.paperId ?? record?.paperId,
              sources: record?.sources,
            });
            if (isCnki && this.activeCnkiTasks.size > 0) {
              continue;
            }

            const now = new Date().toISOString();
            const runningTask: LiteratureDownloadTask = {
              ...candidate,
              status: "running",
              stageLabel: candidate.useCampus ? "正在通过学校会话获取全文…" : isCnki
                ? "正在通过桌面扩展串行下载 CNKI 文献…"
                : "正在检索开放获取与授权全文通道…",
              startedAt: now,
              error: undefined,
            };
            state.downloads[i] = runningTask;

            let updatedRecord: UnifiedLiteratureRecord | undefined;
            if (record) {
              const recIdx = state.records.findIndex((r) => r.id === record.id);
              updatedRecord = {
                ...record,
                downloadStatus: "downloading",
                updatedAt: now,
              };
              state.records[recIdx] = updatedRecord;
            }

            const controller = new AbortController();
            this.activeTaskControllers.set(runningTask.taskId, controller);
            this.activeRecords.add(runningTask.recordId);
            if (runningTask.useCampus) this.activeCampus=true;
            if (isCnki) {
              this.activeCnkiTasks.add(runningTask.taskId);
            }

            await this.persistStateUnlocked();
            return {
              task: runningTask,
              // Preserve the pre-job snapshot for integrity-checked reuse.
              // The renderer sees the separate in-progress state.
              record,updatedRecord,
              settings: { ...state.settings },
              isCnki,
              controller,
              snapshot: state.downloads.map((t) => ({ ...t })),
            };
          }

          return undefined;
        });

        if (!nextJob) break;

        this.emitDownloadEvent({
          type: "updated",
          task: nextJob.task,
          tasks: nextJob.snapshot,
          ...(nextJob.updatedRecord ? { record: nextJob.updatedRecord } : {}),
        });

        void this.executeDownloadJob(nextJob).finally(() => {
          this.activeTaskControllers.delete(nextJob.task.taskId);
          this.activeRecords.delete(nextJob.task.recordId);
          if (nextJob.task.useCampus) this.activeCampus=false;
          this.activeCnkiTasks.delete(nextJob.task.taskId);
          this.taskRuntimeOptions.delete(nextJob.task.taskId);
          if (!this.disposed) {
            void this.pumpDownloadQueue();
          }
        });
      }
    } finally {
      this.pumpingQueue = false;
    }
  }

  private async executeDownloadJob(job: {
    task: LiteratureDownloadTask;
    record?: UnifiedLiteratureRecord;
    settings: LiteratureAdapterSettings;
    isCnki: boolean;
    controller: AbortController;
  }): Promise<void> {
    const runtimeOpts = this.taskRuntimeOptions.get(job.task.taskId);
    const saveRoot = runtimeOpts?.savePath || job.settings.downloadDirectory;

    try {
      const currentRecord = job.record;
      let knownBytes:Buffer|undefined;
      if(!runtimeOpts?.forceRedownload && currentRecord?.downloadStatus==="downloaded" &&
         currentRecord.pdfPath && currentRecord.pdfSha256) {
        try {
          const info=await lstat(currentRecord.pdfPath);
          if(info.isFile()&&!info.isSymbolicLink()&&info.size<=campusPDFLimit){
            const bytes=await readFile(currentRecord.pdfPath,{signal:job.controller.signal});
            if(sha256Hex(bytes)===currentRecord.pdfSha256)knownBytes=bytes;
          }
        }catch{job.controller.signal.throwIfAborted();}
      }
      const alreadyHasMainPdf=!!knownBytes;

      let pdfPath = alreadyHasMainPdf ? currentRecord?.pdfPath : undefined;
      let isPreprint = currentRecord?.isPreprint;
      let attempts: LiteratureDownloadAttempt[] = alreadyHasMainPdf
        ? [
            {
              stage: "dedup_cache",
              status: "ok",
              message: "本地已存在同 DOI 全文 PDF，已自动复用避免重复下载",
            },
          ]
        : [];
      let downloadedSupplements: LiteratureSupplementItem[] = currentRecord
        ? currentRecord.supplements.map((s) => ({ ...s }))
        : [];
      let mainDownloadOk = alreadyHasMainPdf;
      let failureClass: LiteratureDownloadTask["failureClass"];
      let reviewNote: string | undefined;
      let runLogDir: string | undefined;
      let errorMsg: string | undefined;
      let projectCopy: Awaited<ReturnType<ProjectFileStore["savePaper"]>> | undefined;
      const { projectID, projectStamp }=job.task;

      if (!alreadyHasMainPdf && job.task.useCampus && !job.isCnki) {
        if(!this.campus || !projectID || !projectStamp || !job.task.campusProfile)throw new CampusError("login");
        const {bytes,host}=await this.campus.download(job.task.doi,job.task.campusProfile,job.controller.signal);
        job.controller.signal.throwIfAborted();
        projectCopy=await this.projectFiles.savePaper(projectID,projectStamp,job.task.title||job.task.doi,bytes,job.controller.signal);
        mainDownloadOk=true;
        pdfPath=projectCopy.file;
        attempts.push({stage:"campus",status:"ok",message:"学校会话已获取完整 PDF · "+host});
      } else if (!alreadyHasMainPdf) {
        // Fill metadata via get_paper_by_doi first if record only had a raw DOI without title/PMCID
        let enrichedRecord = currentRecord;
        if (
          enrichedRecord &&
          enrichedRecord.doi &&
          !/^10\.48550\/arxiv\.\d{4}\.\d{4,5}(?:v\d+)?$/i.test(enrichedRecord.doi) &&
          ((!enrichedRecord.pmcid && !enrichedRecord.verified?.doiVerified) || enrichedRecord.title === enrichedRecord.doi || enrichedRecord.title === "待下载文献")
        ) {
          try {
            const verified = await this.verifyDois([enrichedRecord.doi]);
            const requestedDoi=normalizeDoi(enrichedRecord.doi);
            const match=verified.found.find(record=>normalizeDoi(record.doi)===requestedDoi);
            if (match) enrichedRecord=match;
          } catch {
            // Best-effort metadata pre-enrichment before download.
          }
        }

        const outcome = await this.adapter.downloadSinglePaper(
          job.settings,
          {
            source: job.isCnki ? "cnki" : enrichedRecord?.sources[0] || "crossref",
            catalogRecord:enrichedRecord?{doi:enrichedRecord.doi,pmcid:enrichedRecord.pmcid,
              arxivId:enrichedRecord.arxivId,pdfUrl:enrichedRecord.pdfUrl}:undefined,
            paperId: job.task.paperId || enrichedRecord?.paperId || job.task.doi,
            pmcid: enrichedRecord?.pmcid,
            cnkiId: enrichedRecord?.cnkiId,
            doi: job.task.doi || enrichedRecord?.doi,
            title: enrichedRecord?.title || job.task.title,
            journal: enrichedRecord?.journal || job.task.journal,
            savePath: saveRoot,
            folderName: runtimeOpts?.folderName,
            school: runtimeOpts?.school,
            includeSupplements: job.task.includeSupplements,
            useEntitledAccess: job.task.useEntitledAccess,
            useSciHub: job.task.useSciHub,
          },
          { signal: job.controller.signal },
        );

        mainDownloadOk = outcome.ok;
        pdfPath = outcome.pdfPath;
        if (outcome.isPreprint) isPreprint = true;
        attempts = outcome.attempts;
        failureClass = outcome.failureClass;
        reviewNote = outcome.reviewNote;
        runLogDir = outcome.runLogDir;
        errorMsg = outcome.error;
        if (outcome.supplements.length > 0) {
          downloadedSupplements = this.mergeSupplementLists(
            downloadedSupplements,
            outcome.supplements,
          );
        }
      }

      if(mainDownloadOk && projectID && projectStamp && !projectCopy){
        if(!pdfPath || !(await stat(pdfPath)).isFile() || (await stat(pdfPath)).size>campusPDFLimit)
          throw Error("下载服务未返回可归档的 PDF。请核对原文或重试。");
        const bytes=knownBytes??await readFile(pdfPath,{signal:job.controller.signal});
        projectCopy=await this.projectFiles.savePaper(projectID,projectStamp,job.task.title||job.task.doi,bytes,job.controller.signal);
        pdfPath=projectCopy.file;
      }
      if(projectCopy)attempts.push({stage:"project",status:"ok",message:"已保存至项目 · "+projectCopy.path});

      // Open-Access Supporting Information discovery & auto-download for PDF SI <= 50 MB
      const shouldDiscoverOaSi =
        job.task.includeSupplements &&
        (runtimeOpts?.discoverOpenAccessSupplements ?? job.settings.discoverOaSupplements) &&
        !job.controller.signal.aborted &&
        Boolean(job.task.doi || currentRecord?.pmcid);

      const hasSavedPdfSupplement = downloadedSupplements.some(
        (s) => s.status === "saved" && s.path && /\.pdf$/i.test(s.path) && existsSync(s.path),
      );

      if (shouldDiscoverOaSi && !hasSavedPdfSupplement) {
        await this.updateRunningStageLabel(
          job.task.taskId,
          "正在检索开放获取 Supporting Information (SI)…",
        );
        try {
          const latestRec =
            (await this.listRecords()).find((r) => r.id === job.task.recordId) ?? currentRecord;
          if (latestRec) {
            const archiveItems=downloadedSupplements.filter(item=>item.remoteUrl?.startsWith("https://pmc-oa-opendata.s3.amazonaws.com/"));
            const discovered = archiveItems.length ? archiveItems : await this.adapter.discoverOaSupplements({
              doi: latestRec.doi || job.task.doi,
              pmcid: latestRec.pmcid,
              supplements: downloadedSupplements,
            });
            if (discovered.length > 0) {
              downloadedSupplements = this.mergeSupplementLists(
                downloadedSupplements,
                discovered,
              );
              const paperDir = pdfPath
                ? dirname(pdfPath)
                : join(
                    saveRoot,
                    sanitizeRecordFolderSegment(latestRec.doi || latestRec.title || latestRec.id),
                  );
              // Keep the PDF usable on slow connections. Other items remain available in Downloads.
              const deadline=archiveItems.length ? AbortSignal.any([job.controller.signal,AbortSignal.timeout(65_000)]) : job.controller.signal;
              const autoCandidates = downloadedSupplements
                .filter(
                  (s) =>
                    s.status === "available" &&
                    s.remoteUrl &&
                    (/\.pdf$/i.test(s.filename) || s.mimeType === "application/pdf") &&
                    (s.size === undefined || s.size <= MAX_AUTO_OA_SUPPLEMENT_PDF_BYTES),
                )
                .sort((a,b)=>(a.size ?? Infinity)-(b.size ?? Infinity))
                .slice(0, MAX_AUTO_OA_SUPPLEMENT_PDF_COUNT);

              for (const candidate of autoCandidates) {
                if (deadline.aborted) break;
                try {
                  const savedItem = await this.adapter.downloadOaSupplement(
                    candidate,
                    paperDir,
                    deadline,
                  );
                  if (savedItem.size && savedItem.size <= MAX_AUTO_OA_SUPPLEMENT_PDF_BYTES) {
                    downloadedSupplements = this.mergeSupplementLists(downloadedSupplements, [
                      savedItem,
                    ]);
                  }
                } catch {
                  // Keep item as "available" so user can retry manually.
                }
              }
            }
          }
        } catch {
          // OA SI discovery is additive and never fails a successful main PDF download.
        }
      }

      let pdfSha256=projectCopy?.digest;
      if (!pdfSha256 && pdfPath && existsSync(pdfPath)) {
        try {
          pdfSha256 = sha256Hex(await readFile(pdfPath));
        } catch {
          pdfSha256 = undefined;
        }
      }

      const finalUpdate = await this.mutate(async () => {
        const state = await this.ensureStateLoadedUnlocked();
        const tIdx = state.downloads.findIndex((t) => t.taskId === job.task.taskId);
        if (tIdx < 0) return undefined;
        const currentTask = state.downloads[tIdx];
        if (currentTask.status === "cancelled") return undefined;

        const now = new Date().toISOString();
        const anyFailedSupp =
          job.task.includeSupplements &&
          downloadedSupplements.some((s) => s.status === "failed");
        const status: LiteratureDownloadTask["status"] = mainDownloadOk
          ? anyFailedSupp
            ? "partial"
            : "succeeded"
          : "failed";

        const savedSuppCount = downloadedSupplements.filter(
          (s) => s.status === "saved" && s.path,
        ).length;
        const availSuppCount = downloadedSupplements.filter(
          (s) => s.status === "available",
        ).length;

        const stageLabel = mainDownloadOk
          ? savedSuppCount > 0
            ? `全文 PDF 与 ${savedSuppCount} 份 SI 已就绪`
            : availSuppCount > 0
              ? `全文 PDF 已就绪（发现 ${availSuppCount} 份可下载 OA SI）`
              : "全文 PDF 下载完成"
          : errorMsg || "全文下载未成功";

        const finishedTask: LiteratureDownloadTask = {
          ...currentTask,
          status,
          stageLabel,
          ...(projectCopy ? {projectFile:projectCopy.path,projectStorage:projectCopy.storage} : {}),
          ...(pdfPath ? { pdfPath } : {}),
          supplements: downloadedSupplements,
          attempts,
          ...(isPreprint ? { isPreprint: true } : {}),
          ...(failureClass ? { failureClass } : {}),
          ...(errorMsg && !mainDownloadOk ? { error: errorMsg } : {}),
          ...(runLogDir ? { runLogDir } : {}),
          finishedAt: now,
        };
        state.downloads[tIdx] = finishedTask;

        const recIdx = state.records.findIndex((r) => r.id === finishedTask.recordId);
        let updatedRecord: UnifiedLiteratureRecord | undefined;
        if (recIdx >= 0) {
          const prevRec = state.records[recIdx];
          updatedRecord = {
            ...prevRec,
            ...(pdfPath ? { pdfPath } : {}),
            ...(pdfSha256 ? { pdfSha256 } : {}),
            supplements: this.mergeSupplementLists(prevRec.supplements, downloadedSupplements),
            downloadStatus: mainDownloadOk
              ? anyFailedSupp
                ? "partial"
                : "downloaded"
              : reviewNote
                ? "needs_review"
                : "failed",
            ...(attempts.find((a) => a.status === "ok")?.stage
              ? { downloadSource: attempts.find((a) => a.status === "ok")!.stage }
              : {}),
            ...(isPreprint ? { isPreprint: true } : {}),
            ...(reviewNote ? { reviewNote } : {}),
            updatedAt: now,
          };
          state.records[recIdx] = updatedRecord;
        }

        await this.persistStateUnlocked();
        return {
          task: finishedTask,
          tasks: state.downloads.map((t) => ({ ...t })),
          record: updatedRecord,
        };
      });

      if (finalUpdate) {
        this.emitDownloadEvent({
          type: "updated",
          ...finalUpdate,
        });
        if(finalUpdate.task.autoImportToPreview && finalUpdate.task.projectID && finalUpdate.task.pdfPath &&
            (finalUpdate.task.status==="succeeded"||finalUpdate.task.status==="partial")){
          // An indexing error must not turn a successfully saved PDF into a failed transfer.
          await this.indexProjectPaper(finalUpdate.task).catch(()=>undefined);
        }
      }
    } catch (error) {
      const aborted = job.controller.signal.aborted;
      const errMessage = error instanceof Error ? error.message : String(error);

      const failUpdate = await this.mutate(async () => {
        const state = await this.ensureStateLoadedUnlocked();
        const tIdx = state.downloads.findIndex((t) => t.taskId === job.task.taskId);
        if (tIdx < 0) return undefined;
        const currentTask = state.downloads[tIdx];
        if (currentTask.status === "cancelled") return undefined;

        const now = new Date().toISOString();
        const finishedTask: LiteratureDownloadTask = {
          ...currentTask,
          status: aborted ? "cancelled" : "failed",
          stageLabel: aborted ? "已取消" : errMessage.slice(0, 140),
          ...(!aborted ? { error: errMessage, failureClass: error instanceof CampusError ?
            error.code==="login"?"needs_user":error.code==="access"?"no_access":error.code==="page"?"unsupported":"external" : "unknown" } : {}),
          ...(error instanceof CampusError ? {attempts:[{stage:"campus",status:"error" as const,code:error.code,message:errMessage}]} : {}),
          finishedAt: now,
        };
        state.downloads[tIdx] = finishedTask;

        const recIdx = state.records.findIndex((r) => r.id === finishedTask.recordId);
        let updatedRecord: UnifiedLiteratureRecord | undefined;
        if (recIdx >= 0) {
          const prevRec = state.records[recIdx];
          const hasExistingPdf = Boolean(prevRec.pdfPath && existsSync(prevRec.pdfPath));
          updatedRecord = {
            ...prevRec,
            downloadStatus: hasExistingPdf
              ? "downloaded"
              : aborted
                ? "none"
                : "failed",
            updatedAt: now,
          };
          state.records[recIdx] = updatedRecord;
        }

        await this.persistStateUnlocked();
        return {
          task: finishedTask,
          tasks: state.downloads.map((t) => ({ ...t })),
          record: updatedRecord,
        };
      });

      if (failUpdate) {
        this.emitDownloadEvent({
          type: "updated",
          ...failUpdate,
        });
      }
    }
  }

  private async updateRunningStageLabel(taskId: string, stageLabel: string): Promise<void> {
    const payload = await this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.downloads.findIndex((t) => t.taskId === taskId);
      if (idx < 0 || state.downloads[idx].status !== "running") return undefined;
      state.downloads[idx] = { ...state.downloads[idx], stageLabel };
      return {
        task: { ...state.downloads[idx] },
        tasks: state.downloads.map((t) => ({ ...t })),
      };
    });
    if (payload) {
      this.emitDownloadEvent({ type: "updated", ...payload });
    }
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

  async discoverOaSupplements(recordId: string): Promise<LiteratureSupplementItem[]> {
    const record = (await this.listRecords()).find((r) => r.id === recordId);
    if (!record) {
      throw new Error("未找到指定的文献记录。");
    }
    const discovered = await this.adapter.discoverOaSupplements(record);
    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.records.findIndex((r) => r.id === recordId);
      if (idx < 0) return discovered;
      const merged = this.mergeSupplementLists(state.records[idx].supplements, discovered);
      state.records[idx] = {
        ...state.records[idx],
        supplements: merged,
        updatedAt: new Date().toISOString(),
      };
      await this.persistStateUnlocked();
      return merged.map((s) => ({ ...s }));
    });
  }

  async downloadOaSupplement(
    request: DownloadOaSupplementRequest,
  ): Promise<UnifiedLiteratureRecord> {
    const settings = await this.getSettings();
    let record = (await this.listRecords()).find((r) => r.id === request.recordId);
    if (!record) {
      throw new Error("未找到指定的文献记录。");
    }

    let candidates = record.supplements;
    if (!candidates.some((s) => s.remoteUrl)) {
      candidates = await this.discoverOaSupplements(request.recordId);
      record = (await this.listRecords()).find((r) => r.id === request.recordId) ?? record;
    }

    const targetItem = request.supplementId
      ? candidates.find((s) => s.id === request.supplementId)
      : candidates.find(
          (s) => s.status === "available" && s.remoteUrl && /\.pdf$/i.test(s.filename),
        ) ?? candidates.find((s) => s.status === "available" && s.remoteUrl);

    if (!targetItem) {
      throw new Error("未找到可下载的开放获取 Supporting Information 附件。");
    }
    if (targetItem.status === "saved" && targetItem.path && existsSync(targetItem.path)) {
      return record;
    }

    const targetDir =
      record.pdfPath && existsSync(record.pdfPath)
        ? dirname(record.pdfPath)
        : join(
            settings.downloadDirectory,
            sanitizeRecordFolderSegment(record.doi || record.title || record.id),
          );

    const savedSupp = await this.adapter.downloadOaSupplement(targetItem, targetDir);

    return this.mutate(async () => {
      const state = await this.ensureStateLoadedUnlocked();
      const idx = state.records.findIndex((r) => r.id === request.recordId);
      if (idx < 0) throw new Error("未找到指定的文献记录。");
      const prev = state.records[idx];
      const updated: UnifiedLiteratureRecord = {
        ...prev,
        supplements: this.mergeSupplementLists(prev.supplements, [savedSupp]),
        updatedAt: new Date().toISOString(),
      };
      state.records[idx] = updated;
      await this.persistStateUnlocked();
      return { ...updated, supplements: updated.supplements.map((s) => ({ ...s })) };
    });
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

  /**
   * Zero-duplication `Literature -> Preview` bridge:
   * - Reuses existing Preview `Paper` when `previewPaperId`, normalized `doi` (for main),
   *   or SHA-256 PDF content matches an existing document in `LibraryStore`.
   * - Imports & enriches metadata when new, and automatically links saved `.pdf` Supporting
   *   Information files so users can toggle Main PDF <-> SI PDF inside Preview in 1 click.
   */
  private async indexProjectPaper(task:LiteratureDownloadTask) {
    let result:OpenInPreviewResult|undefined;
    try{
      result=await this.schedulePreview({
        taskId:task.taskId,recordId:task.recordId,projectID:task.projectID,folderId:task.previewFolderID,target:"main",
      },task);
    }catch{/* Preserve the original download and give the user a manual retry. */}
    const updated=await this.mutate(async()=>{
      const state=await this.ensureStateLoadedUnlocked();
      const index=state.downloads.findIndex(t=>t.taskId===task.taskId && t.finishedAt===task.finishedAt);
      if(index===-1)return;
      const current=state.downloads[index];
      const indexed:LiteratureDownloadTask=result?
        {...current,previewPaperID:result.paperId,projectReadingFolder:result.projectReadingFolder}:
        {...current,previewIssue:"PDF 已保存，未能加入阅读库。可点「阅读 PDF」重试。"};
      state.downloads[index]=indexed;
      await this.persistStateUnlocked();
      return {task:indexed,record:result?.record,tasks:state.downloads.map(t=>({...t}))};
    });
    if(updated)this.emitDownloadEvent({type:"updated",...updated});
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
        throw new Error("该文献尚未下载全文 PDF，请先执行下载后再在 Preview 中打开。");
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

  async zoteroStatus(): Promise<LiteratureZoteroStatus> {
    const settings = await this.getSettings();
    return this.adapter.zoteroStatus(settings);
  }

  async zoteroOpen(): Promise<LiteratureZoteroStatus> {
    const settings = await this.getSettings();
    return this.adapter.zoteroOpen(settings);
  }

  async zoteroAllow(): Promise<LiteratureZoteroStatus> {
    const settings = await this.getSettings();
    return this.adapter.zoteroAllow(settings);
  }

  async zoteroCollectionsAndTags(): Promise<{
    collections: LiteratureZoteroCollection[];
    tags: LiteratureZoteroTag[];
  }> {
    const settings = await this.getSettings();
    return this.adapter.zoteroCollectionsAndTags(settings);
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
    const settings = await this.getSettings();
    return this.adapter.zoteroItems(settings, options);
  }

  async zoteroItemDetail(item: string): Promise<Record<string, unknown>> {
    const settings = await this.getSettings();
    return this.adapter.zoteroItemDetail(settings, item);
  }

  async zoteroDuplicates(collection?: string): Promise<LiteratureZoteroDuplicateGroup[]> {
    const settings = await this.getSettings();
    return this.adapter.zoteroDuplicates(settings, collection);
  }

  async zoteroExport(
    request: LiteratureZoteroExportRequest,
    outputFilePath?: string,
  ): Promise<LiteratureZoteroExportResponse> {
    const settings = await this.getSettings();
    return this.adapter.zoteroExport(settings, request, outputFilePath);
  }

  private pruneExpiredZoteroApprovals(): void {
    const now = Date.now();
    for (const [token, entry] of this.zoteroApprovals) {
      if (entry.expiresAtMs <= now) {
        this.zoteroApprovals.delete(token);
      }
    }
  }

  async zoteroPreviewSave(
    request: LiteratureZoteroSaveRequest,
  ): Promise<LiteratureZoteroDryRunPreview> {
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
      ...(request.dois?.length ? { dois: request.dois.map((d) => cleanDisplayDoi(d)).filter(Boolean) } : {}),
      ...(request.collection?.trim() ? { collection: request.collection.trim() } : {}),
      ...(request.tags?.length ? { tags: request.tags } : {}),
      ...(request.supplements !== undefined ? { supplements: request.supplements } : {}),
      ...(request.existingPdf ? { existingPdf: request.existingPdf } : {}),
      ...(request.metrics !== undefined ? { metrics: request.metrics } : {}),
    };

    if (!basePayload.papers && !basePayload.folder && !basePayload.dois) {
      throw new Error("请选择需要归档到 Zotero 的文献记录、DOI 或下载目录。");
    }

    const dryRunOut = await this.adapter.zoteroRunSave(settings, {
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

  async zoteroCommitSave(approvalToken: string): Promise<Record<string, unknown>> {
    this.pruneExpiredZoteroApprovals();
    const pending = this.zoteroApprovals.get(approvalToken);
    if (!pending || pending.operation !== "save") {
      throw new Error("Zotero 写入授权令牌无效或已过期，请先生成变更预览并确认授权后再提交。");
    }
    this.zoteroApprovals.delete(approvalToken);

    const settings = await this.getSettings();
    const committed = await this.adapter.zoteroRunSave(settings, {
      ...pending.payload,
      dryRun: false,
    });

    // Link returned Zotero item keys onto matching literature records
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

    const dryRunOut = await this.adapter.zoteroRunEdit(settings, {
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
    this.pruneExpiredZoteroApprovals();
    const pending = this.zoteroApprovals.get(approvalToken);
    if (!pending || pending.operation !== "edit") {
      throw new Error("Zotero 编辑授权令牌无效或已过期，请先生成变更预览并确认授权后再提交。");
    }
    this.zoteroApprovals.delete(approvalToken);

    const settings = await this.getSettings();
    const committed = await this.adapter.zoteroRunEdit(settings, {
      ...pending.payload,
      dryRun: false,
    });
    return committed.data;
  }

  async lookupZoteroPreviewSync(
    request: LookupZoteroSyncRequest,
  ): Promise<LookupZoteroSyncDryRunResult> {
    return prepareLookupZoteroSyncPreview(this, request);
  }

  async lookupZoteroCommitSync(
    approvalToken: string,
  ): Promise<LookupZoteroSyncCommitResult> {
    return commitLookupZoteroSync(this, approvalToken);
  }

  dispose(): void {
    this.disposed = true;
    this.campus?.dispose();
    for (const controller of this.activeTaskControllers.values()) {
      controller.abort();
    }
    this.activeTaskControllers.clear();
    this.activeCnkiTasks.clear();
    this.taskRuntimeOptions.clear();
    this.zoteroApprovals.clear();
    clearPendingLookupZoteroSyncsForStore(this);
    this.downloadListeners.clear();
    this.libraryChangeListeners.clear();
    this.adapter.dispose();
  }
}
