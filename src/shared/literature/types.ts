/**
 * Shared contracts for the Illuminate Literature platform (powered by external
 * PaperSearch CLI via a controlled main-process adapter) and bidirectional
 * linkage with the Preview PDF/document workspace.
 */

export const PAPERSEARCH_TESTED_VERSION = "0.9.1";
export const PAPERSEARCH_TESTED_COMMIT = "9f51ddc439790b7e1d074da55a1602d4b28c77de";

export * from "./publicLookupTypes.js";
export * from "./advancedLookupContracts.js";
import type {
  LookupZoteroSyncCommitResult,
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncRequest,
} from "./advancedLookupContracts.js";
import type {
  PublicBibliographyVerifyRequest,
  PublicBibliographyVerifyResponse,
  PublicPaperFetchPdfRequest,
  PublicPaperFetchPdfResult,
  PublicPaperLookupRequest,
  PublicPaperLookupResponse,
  PublicPaperSnowballRequest,
  PublicPaperSnowballResponse,
} from "./publicLookupTypes.js";

export type LiteratureTabID =
  | "search"
  | "fulltext"
  | "metrics"
  | "citations"
  | "downloads"
  | "zotero"
  | "settings";

export const LITERATURE_TAB_IDS: readonly LiteratureTabID[] = [
  "search",
  "fulltext",
  "metrics",
  "citations",
  "downloads",
  "zotero",
  "settings",
] as const;

export type LiteratureDownloadStatus =
  | "none"
  | "queued"
  | "downloading"
  | "downloaded"
  | "partial"
  | "failed"
  | "needs_review";

export interface LiteratureSupplementItem {
  id: string;
  label: string;
  filename: string;
  /** Local absolute path once saved or linked on disk. */
  path?: string;
  /** Remote Open-Access URL when discovered before downloading. */
  remoteUrl?: string;
  status: "available" | "saved" | "failed" | "skipped";
  size?: number;
  mimeType?: string;
  source?: "paper-search-school" | "oa-pmc-springer" | "local-linked";
  reason?: string;
  /** Linked Paper.id inside Preview (LibraryStore) when this supplement is a PDF opened/imported in Preview. */
  previewPaperId?: string;
}

export interface LiteratureVerificationInfo {
  doiVerified: boolean;
  verifiedAt?: string;
  verifiedSources: string[];
  doubtful?: boolean;
  note?: string;
}

export interface LiteratureRecordMetricsSummary {
  impactFactor?: string;
  impactFactor5y?: string;
  jcrQuartile?: string;
  casUpgraded?: string;
  casBase?: string;
  xrZone?: string;
  citationCount?: number;
  dataSource: string;
  dataYearNote: string;
  queriedAt: string;
}

/**
 * Section 七: Unified Literature Data Model shared between Literature and Preview.
 */
export interface UnifiedLiteratureRecord {
  /** 文献唯一 ID (UUID) */
  id: string;
  /** DOI (display form; normalized lowercase used for deduplication) */
  doi: string;
  pmid?: string;
  pmcid?: string;
  arxivId?: string;
  cnkiId?: string;
  paperId?: string;
  zoteroKey?: string;
  /** 标题 */
  title: string;
  /** 作者 */
  authors: string[];
  /** 期刊 */
  journal: string;
  /** 发表年份 */
  year?: number;
  publishedDate?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  /** 摘要 */
  abstract: string;
  /** 数据来源 (e.g. ["crossref", "openalex", "europepmc"]) */
  sources: string[];
  url?: string;
  pdfUrl?: string;
  citationCount?: number;
  keywords?: string[];
  /** PDF 路径 */
  pdfPath?: string;
  pdfSha256?: string;
  /** Supporting Information 路径及关联清单 */
  supplements: LiteratureSupplementItem[];
  /** 下载状态 */
  downloadStatus: LiteratureDownloadStatus;
  downloadSource?: string;
  isPreprint?: boolean;
  reviewNote?: string;
  verified?: LiteratureVerificationInfo;
  metrics?: LiteratureRecordMetricsSummary;
  /** Linked Paper.id in Preview (LibraryData.papers) for main article PDF */
  previewPaperId?: string;
  /** Linked Paper.ids in Preview for PDF Supporting Information files */
  previewSupplementPaperIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export type LiteratureSearchMode =
  | "keyword"
  | "natural"
  | "title"
  | "author"
  | "doi"
  | "cnki";

export interface LiteratureSearchRequest {
  query: string;
  mode?: LiteratureSearchMode;
  /** Comma-joined or array of PaperSearch source IDs, or "no-key" / "all" */
  sources?: string[];
  /** Single platform override when querying one specific platform */
  platform?: string;
  year?: string;
  author?: string;
  journal?: string;
  maxResults?: number;
  sortBy?: "relevance" | "date" | "citations";
  sortOrder?: "asc" | "desc";
  /** Automatically verify DOIs of top results via get_paper_by_doi */
  verifyDois?: boolean;
  /** CNKI-specific filters when mode === "cnki" */
  cnkiType?: "journal" | "thesis" | "conference" | "newspaper";
  cnkiDegree?: "doctoral" | "master";
  yearFrom?: number;
  yearTo?: number;
}

export interface LiteratureSearchHistoryEntry {
  id: string;
  query: string;
  effectiveQuery: string;
  mode: LiteratureSearchMode;
  sources: string[];
  totalResults: number;
  createdAt: string;
}

export interface LiteratureSearchResponse {
  query: string;
  effectiveQuery: string;
  mode: LiteratureSearchMode;
  sourcesRequested: string[];
  sourcesUsed: string[];
  sourceCounts: Record<string, number>;
  failedSources: string[];
  errors: Record<string, string>;
  warnings: string[];
  rawTotal: number;
  deduplicatedTotal: number;
  records: UnifiedLiteratureRecord[];
  diagnosticSummary?: string;
  searchedAt: string;
}

export interface LiteratureDoiVerifyResponse {
  requested: string[];
  found: UnifiedLiteratureRecord[];
  notFound: string[];
  lookupFailed: string[];
  verifiedAt: string;
}

export type SnippetContentKind = "body" | "abstract" | "title";

export interface LiteratureSnippetRequest {
  query: string;
  limit?: number;
  year?: string;
  venue?: string;
  authors?: string;
  minCitationCount?: number;
  paperIds?: string[];
  fieldsOfStudy?: string[];
}

export interface LiteratureSnippetItem {
  id: string;
  contentKind: SnippetContentKind;
  section?: string;
  text: string;
  score?: number;
  paper: {
    paperId: string;
    doi?: string;
    title: string;
    authors: string[];
    year?: number;
    journal?: string;
    citationCount?: number;
    url?: string;
    metadataStatus?: string;
    recordId?: string;
    inPreviewPaperId?: string;
    hasFullPdf?: boolean;
  };
}

export interface LiteratureSnippetResponse {
  query: string;
  total: number;
  bodyCount: number;
  abstractCount: number;
  titleCount: number;
  requiresApiKey: boolean;
  configured: boolean;
  message: string;
  items: LiteratureSnippetItem[];
}

export interface LiteratureJournalMetricsRequest {
  journals: string[];
  /** Optional DOIs to enrich paper-level citation counts alongside journal metrics */
  dois?: string[];
  includeRaw?: boolean;
}

export interface LiteratureJournalMetricsRow {
  journal: string;
  status: "found" | "not_found" | "error" | "unconfigured";
  impactFactor?: string;
  impactFactor5y?: string;
  jcrQuartile?: string;
  ssciQuartile?: string;
  casUpgraded?: string;
  casBase?: string;
  casSmall?: string;
  casTop?: string;
  casSmallZones?: string[];
  xrZone?: string;
  jci?: string;
  esi?: string;
  warning?: string;
  ccf?: string;
  ei?: string;
  pku?: string;
  cssci?: string;
  cscd?: string;
  chinaStCore?: string;
  citationCount?: number;
  citationSource?: string;
  dataSource: string;
  dataYearNote: string;
  message?: string;
}

export interface LiteratureJournalMetricsResponse {
  configured: boolean;
  requiresKey: "EASYSCHOLAR_KEY";
  queriedAt: string;
  dataSource: string;
  dataYearNote: string;
  rows: LiteratureJournalMetricsRow[];
  message: string;
}

export interface LiteratureCitationLookupRequest {
  doi?: string;
  paperId?: string;
  arxivId?: string;
  relation: "citations" | "references" | "both";
}

export interface LiteratureCitationItem {
  paperId: string;
  doi?: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  citationCount: number;
  referenceCount: number;
  influentialCitationCount?: number;
  url?: string;
  source: "openalex" | "crossref" | "semantic_scholar";
  /** Reference number in original paper bibliography when deposited in Crossref */
  number?: number;
}

export interface LiteratureCitationList {
  target: string;
  relation: "citations" | "references";
  provider: "crossref" | "openalex" | "semantic_scholar";
  total: number;
  citedByCount?: number;
  numberedTo?: number;
  missingNumbers?: number[];
  notes: string[];
  papers: LiteratureCitationItem[];
}

export interface LiteratureCitationResponse {
  targetDoi?: string;
  targetTitle?: string;
  references?: LiteratureCitationList;
  citations?: LiteratureCitationList;
  queriedAt: string;
}

export interface LiteratureDownloadRequestItem {
  recordId?: string;
  doi?: string;
  paperId?: string;
  cnkiId?: string;
  source?: string;
  title?: string;
  journal?: string;
  year?: number;
}

export interface LiteratureDownloadEnqueueRequest {
  /** Captured at enqueue, before changing active projects can reroute imports. */
  previewFolderID?: string;
  autoImportToPreview?: boolean;
  items: LiteratureDownloadRequestItem[];
  /** Fixed at enqueue time, including after the user switches projects. */
  projectID?: string;
  projectName?: string;
  useCampus?: boolean;
  includeSupplements?: boolean;
  /** Discover public Open-Access SI (e.g. NCBI PMC / Springer Nature OA ESM) when available */
  discoverOpenAccessSupplements?: boolean;
  useEntitledAccess?: boolean;
  useSciHub?: boolean;
  school?: string;
  savePath?: string;
  folderName?: string;
}

export interface LiteratureDownloadAttempt {
  stage: string;
  status: "ok" | "error" | "skipped";
  message: string;
  code?: string;
}

export type LiteratureDownloadTaskStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "partial"
  | "failed"
  | "cancelled";

export interface LiteratureDownloadTask {
  taskId: string;
  previewFolderID?: string;
  autoImportToPreview?: boolean;
  previewPaperID?: string;
  previewIssue?: string;
  projectReadingFolder?: string;
  projectID?: string;
  projectName?: string;
  projectStamp?: string;
  projectFile?: string;
  projectStorage?: "local" | "archive";
  useCampus?: boolean;
  campusProfile?: string;
  batchGroupId?: string;
  recordId: string;
  doi: string;
  paperId?: string;
  title: string;
  journal?: string;
  includeSupplements: boolean;
  useEntitledAccess: boolean;
  useSciHub: boolean;
  status: LiteratureDownloadTaskStatus;
  stageLabel: string;
  pdfPath?: string;
  supplements: LiteratureSupplementItem[];
  attempts: LiteratureDownloadAttempt[];
  isPreprint?: boolean;
  failureClass?: "no_access" | "needs_user" | "external" | "unsupported" | "unknown";
  error?: string;
  runLogDir?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface LiteratureDownloadEvent {
  type: "updated" | "queue_snapshot";
  task?: LiteratureDownloadTask;
  tasks: LiteratureDownloadTask[];
  record?: UnifiedLiteratureRecord;
}

export interface OpenInPreviewRequest {
  taskId?:string;
  projectID?:string;
  recordId: string;
  target?: "main" | "supplement";
  supplementId?: string;
  folderId?: string;
}

export interface OpenInPreviewResult {
  paperId: string;
  projectReadingFolder?: string;
  record: UnifiedLiteratureRecord;
  alreadyInPreview: boolean;
  importedSupplementPaperIds: string[];
}

export interface AttachSupplementRequest {
  recordId: string;
  /** When omitted, opens native file picker in main process */
  filePaths?: string[];
  importPdfToPreview?: boolean;
}

export interface DownloadOaSupplementRequest {
  recordId: string;
  supplementId?: string;
}

export interface LiteratureZoteroStatus {
  ok: boolean;
  installed: boolean;
  executablePath?: string;
  running: boolean;
  version: string;
  read: boolean;
  write: "yes" | "no" | "unknown" | boolean;
  supplements: boolean;
  easyscholar: boolean;
  metrics: {
    on: boolean;
    zone?: string;
    fields: {
      impact: string;
      zone: string;
      citations: string;
    };
  };
  code?: string;
  next?: string;
}

export interface LiteratureZoteroCollection {
  key: string;
  name: string;
  path: string;
  parent?: string;
  items: number;
}

export interface LiteratureZoteroTag {
  tag: string;
  items: number;
}

export interface LiteratureZoteroItem {
  key: string;
  itemType: string;
  title: string;
  firstAuthor: string;
  year: string;
  journal: string;
  doi: string;
  pmid: string;
  collections: string[];
  tags: string[];
  pdf: boolean;
  children: number;
}

export interface LiteratureZoteroDuplicateGroup {
  by: "doi" | "title";
  value: string;
  items: Array<LiteratureZoteroItem & { dateAdded?: string }>;
}

export interface LiteratureZoteroSaveRequest {
  recordIds?: string[];
  folder?: string;
  dois?: string[];
  collection?: string;
  tags?: string[];
  supplements?: boolean;
  existingPdf?: "skip" | "add";
  metrics?: boolean;
}

export interface LiteratureZoteroEditRequest {
  action:
    | "update"
    | "tag"
    | "note"
    | "collect"
    | "uncollect"
    | "trash"
    | "restore"
    | "metrics"
    | "create_collection"
    | "rename_collection"
    | "move_collection";
  items?: string[];
  item?: string;
  fields?: Record<string, string>;
  add?: string[];
  remove?: string[];
  text?: string;
  collection?: string;
  name?: string;
  parent?: string;
}

export interface LiteratureZoteroDryRunPreview {
  approvalToken: string;
  operation: "save" | "edit";
  summaryLines: string[];
  rawPreview: Record<string, unknown>;
  expiresAt: string;
}

export interface LiteratureZoteroExportRequest {
  items?: string[];
  collection?: string;
  format:
    | "bibtex"
    | "biblatex"
    | "ris"
    | "csljson"
    | "csv"
    | "bibliography";
  style?: string;
  saveToFile?: boolean;
}

export interface LiteratureZoteroExportResponse {
  count: number;
  format: string;
  text: string;
  savedPath?: string;
}

export interface PaperSearchPlatformStatus {
  platform: string;
  baseUrl: string;
  apiKeyStatus: "configured" | "missing" | "not_required" | string;
  capabilities: {
    search: boolean;
    download: boolean;
    fullText: boolean;
    citations: boolean;
    requiresApiKey: boolean;
    supportedOptions: string[];
  };
}

export interface PaperSearchConfigEntry {
  key: string;
  configured: boolean;
  source: string;
  maskedValue: string;
  category: "recommended" | "publisher" | "search" | "zotero" | "school" | "network" | "general";
  label: string;
  description: string;
  testable: boolean;
  signupUrl?: string;
}

export interface PaperSearchSchoolStatus {
  installed: boolean;
  complete: boolean;
  enabled: boolean;
  upToDate: boolean;
  executable: string;
  root?: string;
  federation?: string;
  federationName?: string;
  carsiEnabled?: boolean;
  schoolName?: string;
  schoolNameEn?: string;
  idpEntityId?: string;
  savedSchools?: string[];
  browserInfo?: string;
  notes: string[];
}

export interface PaperSearchLogEntry {
  id: string;
  at: string;
  command: string;
  durationMs: number;
  ok: boolean;
  summary: string;
}

export interface CampusProfile {
  portal: string;
  /** Use the school's visible WebVPN quick-jump control for DOI links. */
  quickJump?: boolean;
  /** Optional, administrator-supplied link resolver with one {url} or {doi}. */
  resolver?: string;
}

/** Only this write-only request contains a password. Never add it to a
 * workspace document, adapter settings, chat context or a download task. */
export interface CampusAccountInput {
  profile: CampusProfile;
  loginPage: string;
  username: string;
  password: string;
  submit: boolean;
}

export interface CampusAccountInfo {
  usernameHint: string;
  /** Older WebVPN bindings must be explicitly moved to the UIS page. */
  requiresUISBinding?: boolean;
  profile: CampusProfile;
  loginPage: string;
  submit: boolean;
  enabled: boolean;
}

export interface CampusStatus {
  profile: CampusProfile;
  phase: "signed-out" | "signing-in" | "ready" | "verified";
  lastHost?: string;
  account?: CampusAccountInfo;
  accountIssue?: string;
  secureStorage?: boolean;
}

export interface LiteratureAdapterSettings {
  /** Auto keeps installed PaperSearch sources; federated pins the built-in five-source catalog. */
  catalogMode?: "auto" | "federated";
  autoImportToPreview?: boolean;
  campusProfile?: CampusProfile;
  customCliPath: string;
  downloadDirectory: string;
  defaultSources: string[];
  concurrencyMode: "serial" | "parallel";
  maxConcurrentDownloads: number;
  timeoutSec: number;
  useSciHubFallback: boolean;
  autoVerifyDoi: boolean;
  discoverOaSupplements: boolean;
}

export interface PaperSearchEnvironmentStatus {
  installed: boolean;
  version?: string;
  testedVersion: string;
  testedCommit: string;
  cliPath?: string;
  resolvedEntryScript?: string;
  nodeExecutable: string;
  nodeVersion: string;
  browserDetected?: string;
  configPath?: string;
  adapterSettings: LiteratureAdapterSettings;
  school: PaperSearchSchoolStatus;
  zotero: LiteratureZoteroStatus;
  platforms: PaperSearchPlatformStatus[];
  configEntries: PaperSearchConfigEntry[];
  toolsCount: number;
  tools: Array<{ name: string; description: string }>;
  recentLogs: PaperSearchLogEntry[];
  checkedAt: string;
}

export interface PaperSearchKeyTestResult {
  key: string;
  ok: boolean;
  status: string;
  message: string;
}

export interface SchoolSetupRequest {
  institution: string;
  alsoName?: string;
  carsiOnly?: boolean;
  enableSchoolDownload?: boolean;
}

export interface SchoolSetupResult {
  ok: boolean;
  code?: string;
  message: string;
  schoolName?: string;
  schoolNameEn?: string;
  federation?: string;
  entityId?: string;
  candidates?: Array<{
    name: string;
    name_en?: string;
    federation?: string;
    domain?: string;
    entity_id?: string;
  }>;
}

export const literatureChannels = {
  campusStatus: "literature:campus-status",
  campusLogin: "literature:campus-login",
  campusLogout: "literature:campus-logout",
  saveCampusAccount: "literature:save-campus-account",
  enableCampusAccount: "literature:enable-campus-account",
  bindFudanUIS: "literature:bind-fudan-uis",
  forgetCampusAccount: "literature:forget-campus-account",
  signInCampusAccount: "literature:sign-in-campus-account",
  pickCampusLoginPage: "literature:pick-campus-login-page",
  revealTaskFile: "literature:reveal-task-file",
  environment: "literature:environment",
  saveAdapterSettings: "literature:save-adapter-settings",
  pickDownloadDirectory: "literature:pick-download-directory",
  pickCliExecutable: "literature:pick-cli-executable",
  setConfigKey: "literature:set-config-key",
  unsetConfigKey: "literature:unset-config-key",
  testConfigKey: "literature:test-config-key",
  checkUpdates: "literature:check-updates",
  installOrUpdateCli: "literature:install-or-update-cli",
  installSchoolExtension: "literature:install-school-extension",
  configureSchool: "literature:configure-school",
  listCarsiSchools: "literature:list-carsi-schools",
  testSchoolLogin: "literature:test-school-login",
  openExternalSettings: "literature:open-external-settings",
  failuresReport: "literature:failures-report",
  listRecords: "literature:list-records",
  searchHistory: "literature:search-history",
  clearSearchHistory: "literature:clear-search-history",
  search: "literature:search",
  publicLookup: "literature:public-lookup",
  publicFetchPdf: "literature:public-fetch-pdf",
  publicSnowball: "literature:public-snowball",
  publicVerifyBibliography: "literature:public-verify-bibliography",
  verifyDois: "literature:verify-dois",
  snippets: "literature:snippets",
  metrics: "literature:metrics",
  citations: "literature:citations",
  enqueueDownload: "literature:enqueue-download",
  cancelDownload: "literature:cancel-download",
  retryDownload: "literature:retry-download",
  listDownloads: "literature:list-downloads",
  onDownloadEvent: "literature:download-event",
  discoverOaSupplements: "literature:discover-oa-supplements",
  downloadOaSupplement: "literature:download-oa-supplement",
  attachSupplements: "literature:attach-supplements",
  revealFile: "literature:reveal-file",
  openInPreview: "literature:open-in-preview",
  zoteroStatus: "literature:zotero-status",
  zoteroOpen: "literature:zotero-open",
  zoteroAllow: "literature:zotero-allow",
  zoteroCollectionsAndTags: "literature:zotero-collections-tags",
  zoteroItems: "literature:zotero-items",
  zoteroItemDetail: "literature:zotero-item-detail",
  zoteroDuplicates: "literature:zotero-duplicates",
  zoteroExport: "literature:zotero-export",
  zoteroPreviewSave: "literature:zotero-preview-save",
  zoteroCommitSave: "literature:zotero-commit-save",
  zoteroPreviewEdit: "literature:zotero-preview-edit",
  zoteroCommitEdit: "literature:zotero-commit-edit",
  lookupZoteroPreviewSync: "literature:lookup-zotero-preview-sync",
  lookupZoteroCommitSync: "literature:lookup-zotero-commit-sync",
} as const;

export interface LiteratureAPI {
  campusStatus?(): Promise<CampusStatus>;
  campusLogin?(profile: CampusProfile, doi?: string): Promise<CampusStatus>;
  campusLogout?(): Promise<CampusStatus>;
  saveCampusAccount?(input: CampusAccountInput): Promise<CampusStatus>;
  enableCampusAccount?(enabled: boolean): Promise<CampusStatus>;
  bindFudanUIS?(): Promise<CampusStatus>;
  forgetCampusAccount?(): Promise<CampusStatus>;
  signInCampusAccount?(): Promise<CampusStatus>;
  pickCampusLoginPage?(portal: string): Promise<string>;
  revealTaskFile?(taskId:string):Promise<void>;
  environment(options?: { validateKeys?: boolean }): Promise<PaperSearchEnvironmentStatus>;
  saveAdapterSettings(patch: Partial<LiteratureAdapterSettings>): Promise<LiteratureAdapterSettings>;
  pickDownloadDirectory(): Promise<string | null>;
  pickCliExecutable(): Promise<string | null>;
  setConfigKey(key: string, value: string): Promise<void>;
  unsetConfigKey(key: string): Promise<void>;
  testConfigKey(key?: string): Promise<PaperSearchKeyTestResult[]>;
  checkUpdates(): Promise<{ current: string; latest?: string | null; hasUpdate: boolean; notes: string }>;
  installOrUpdateCli(action: "install" | "update"): Promise<{ ok: boolean; version?: string; message: string }>;
  installSchoolExtension(options?: { force?: boolean }): Promise<{ ok: boolean; message: string }>;
  configureSchool(request: SchoolSetupRequest): Promise<SchoolSetupResult>;
  listCarsiSchools(keyword: string): Promise<Array<{ name: string; name_en?: string; domain?: string; entity_id?: string }>>;
  testSchoolLogin(doi: string): Promise<{ ok: boolean; state?: string; message: string }>;
  openExternalSettings(page?: string): Promise<{ ok: boolean; message: string }>;
  failuresReport(): Promise<string>;
  listRecords(): Promise<UnifiedLiteratureRecord[]>;
  searchHistory(): Promise<LiteratureSearchHistoryEntry[]>;
  clearSearchHistory(): Promise<void>;
  search(request: LiteratureSearchRequest): Promise<LiteratureSearchResponse>;
  publicLookup(request: PublicPaperLookupRequest): Promise<PublicPaperLookupResponse>;
  publicFetchPdf(request: PublicPaperFetchPdfRequest): Promise<PublicPaperFetchPdfResult>;
  publicSnowball?(request: PublicPaperSnowballRequest): Promise<PublicPaperSnowballResponse>;
  publicVerifyBibliography?(
    request: PublicBibliographyVerifyRequest,
  ): Promise<PublicBibliographyVerifyResponse>;
  verifyDois(dois: string[]): Promise<LiteratureDoiVerifyResponse>;
  snippets(request: LiteratureSnippetRequest): Promise<LiteratureSnippetResponse>;
  metrics(request: LiteratureJournalMetricsRequest): Promise<LiteratureJournalMetricsResponse>;
  citations(request: LiteratureCitationLookupRequest): Promise<LiteratureCitationResponse>;
  enqueueDownload(request: LiteratureDownloadEnqueueRequest): Promise<LiteratureDownloadTask[]>;
  cancelDownload(taskId: string): Promise<void>;
  retryDownload(taskId: string, useEntitledAccess?: boolean): Promise<LiteratureDownloadTask>;
  listDownloads(): Promise<LiteratureDownloadTask[]>;
  onDownloadEvent(listener: (event: LiteratureDownloadEvent) => void): () => void;
  discoverOaSupplements(recordId: string): Promise<LiteratureSupplementItem[]>;
  downloadOaSupplement(request: DownloadOaSupplementRequest): Promise<UnifiedLiteratureRecord>;
  attachSupplements(request: AttachSupplementRequest): Promise<UnifiedLiteratureRecord>;
  revealFile(filePath: string): Promise<void>;
  openInPreview(request: OpenInPreviewRequest): Promise<OpenInPreviewResult>;
  zoteroStatus(): Promise<LiteratureZoteroStatus>;
  zoteroOpen(): Promise<LiteratureZoteroStatus>;
  zoteroAllow(): Promise<LiteratureZoteroStatus>;
  zoteroCollectionsAndTags(): Promise<{ collections: LiteratureZoteroCollection[]; tags: LiteratureZoteroTag[] }>;
  zoteroItems(options?: {
    collection?: string;
    query?: string;
    fulltext?: boolean;
    tag?: string;
    dois?: string[];
    missingPdf?: boolean;
    limit?: number;
  }): Promise<{ count: number; items: LiteratureZoteroItem[]; withoutDoi?: number }>;
  zoteroItemDetail(item: string): Promise<Record<string, unknown>>;
  zoteroDuplicates(collection?: string): Promise<LiteratureZoteroDuplicateGroup[]>;
  zoteroExport(request: LiteratureZoteroExportRequest): Promise<LiteratureZoteroExportResponse>;
  zoteroPreviewSave(request: LiteratureZoteroSaveRequest): Promise<LiteratureZoteroDryRunPreview>;
  zoteroCommitSave(approvalToken: string): Promise<Record<string, unknown>>;
  zoteroPreviewEdit(request: LiteratureZoteroEditRequest): Promise<LiteratureZoteroDryRunPreview>;
  zoteroCommitEdit(approvalToken: string): Promise<Record<string, unknown>>;
  lookupZoteroPreviewSync?(
    request: LookupZoteroSyncRequest,
  ): Promise<LookupZoteroSyncDryRunResult>;
  lookupZoteroCommitSync?(
    approvalToken: string,
  ): Promise<LookupZoteroSyncCommitResult>;
}
export const FEDERATED_SOURCES = ["openalex", "europepmc", "arxiv", "pubmed", "crossref"] as const;
