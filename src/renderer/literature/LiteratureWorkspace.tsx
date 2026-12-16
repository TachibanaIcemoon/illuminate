import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type { IlluminateAPI } from "../../shared/ipc";
import { useSelectionMotion } from "../app/useSelectionMotion";
import {
  LITERATURE_TAB_IDS,
  PAPERSEARCH_TESTED_VERSION,
  type LiteratureAPI,
  type LiteratureDownloadTask,
  type LiteratureSearchHistoryEntry,
  type LiteratureSupplementItem,
  type LiteratureTabID,
  type PaperSearchEnvironmentStatus,
  type UnifiedLiteratureRecord,
  type UniversityPortalSessionStatus,
} from "../../shared/literature/types";
import type { Paper, PaperFolder, Preferences } from "../../shared/models";
import type {
  WorkspaceModuleChromeProps,
  WorkspaceProjectBarProject,
} from "../modules/shared/WorkspaceProjectBar";
import { Icon, type IconName } from "../components/Icon";
import { CitationsTab } from "./CitationsTab";
import {
  LITERATURE_NAV_EVENT,
  normalizeLiteratureDoi,
  type LiteratureNavEventDetail,
} from "./deepseekPlanner";
import { DownloadsTab } from "./DownloadsTab";
import { FullTextTab } from "./FullTextTab";
import "./literature.css";
import { LiteratureSettingsTab } from "./LiteratureSettingsTab";
import { MetricsTab } from "./MetricsTab";
import { SearchTab } from "./SearchTab";
import { UniversityPortalBar } from "./UniversityPortalBar";
import { ZoteroTab } from "./ZoteroTab";

export interface LiteratureWorkspaceProps extends WorkspaceModuleChromeProps {
  api?: LiteratureAPI;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  preferences?: Preferences;
  activeTab?: LiteratureTabID;
  onTabChange?: (tab: LiteratureTabID) => void;
  onOpenInPreview: (paperId: string, folderId?: string) => void;
  onCreateLiteratureFolder?: (name: string) => PaperFolder;
  onOpenAppSettings?: () => void;
}

const TAB_META: ReadonlyArray<{
  id: LiteratureTabID;
  label: string;
  zhHint: string;
  icon: IconName;
}> = [
  { id: "search", label: "Search", zhHint: "多源检索", icon: "search" },
  { id: "fulltext", label: "Full Text", zhHint: "正文片段", icon: "document" },
  { id: "metrics", label: "Metrics", zhHint: "期刊指标", icon: "chart" },
  { id: "citations", label: "Citations", zhHint: "引文网络", icon: "network" },
  { id: "downloads", label: "Downloads", zhHint: "全文与 SI", icon: "import" },
  { id: "zotero", label: "Zotero", zhHint: "文献协同", icon: "library" },
  { id: "settings", label: "Settings", zhHint: "引擎配置", icon: "settings" },
];

type ExtendedPaper = Paper & {
  doi?: string;
  literatureRecordId?: string;
  attachmentRole?: "main" | "supplement";
  parentPaperId?: string;
};

export function LiteratureWorkspace({
  api,
  ai,
  papers,
  folders,
  activeTab: controlledTab,
  onTabChange,
  onOpenInPreview,
  onCreateLiteratureFolder,
  onOpenAppSettings,
  projects,
  projectID,
  onCreateProject,
  onOpenProjectWorkspace,
}: LiteratureWorkspaceProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrubText = (text: string) => anonymizeText(text, blindReview);
  const scrubPath = (p: string) => anonymizePath(p, blindReview);

  const [internalTab, setInternalTab] = useState<LiteratureTabID>(
    controlledTab ?? "search",
  );

  useEffect(() => {
    if (controlledTab && LITERATURE_TAB_IDS.includes(controlledTab)) {
      setInternalTab(controlledTab);
    }
  }, [controlledTab]);

  const currentTab: LiteratureTabID = controlledTab ?? internalTab;
  const selectionRef = useSelectionMotion("x");

  const selectTab = useCallback(
    (next: LiteratureTabID) => {
      setInternalTab(next);
      onTabChange?.(next);
    },
    [onTabChange],
  );

  // Shared Literature state
  const [environment, setEnvironment] = useState<PaperSearchEnvironmentStatus>();
  const [universitySession, setUniversitySession] =
    useState<UniversityPortalSessionStatus>();
  const [records, setRecords] = useState<UnifiedLiteratureRecord[]>([]);
  const [downloads, setDownloads] = useState<LiteratureDownloadTask[]>([]);
  const [history, setHistory] = useState<LiteratureSearchHistoryEntry[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<string>();
  const [targetPreviewFolderId, setTargetPreviewFolderId] = useState<string>("");
  const [targetProjectId, setTargetProjectId] = useState<string>(
    () => projects?.selectedID ?? projectID ?? "default-workspace",
  );
  const [globalError, setGlobalError] = useState<string>();
  const [drawerBusy, setDrawerBusy] = useState(false);

  useEffect(() => {
    const incoming = projects?.selectedID ?? projectID;
    if (incoming) {
      setTargetProjectId(incoming);
    }
  }, [projects?.selectedID, projectID]);

  // Cross-tab navigation requests
  const navSeqRef = useRef(0);
  const [searchNavReq, setSearchNavReq] = useState<{
    seq: number;
    query?: string;
    doi?: string;
  }>();
  const [fullTextNavReq, setFullTextNavReq] = useState<{
    seq: number;
    query: string;
  }>();
  const [metricsNavReq, setMetricsNavReq] = useState<{
    seq: number;
    journals: string[];
    dois?: string[];
  }>();
  const [citationNavReq, setCitationNavReq] = useState<{
    seq: number;
    doi?: string;
    paperId?: string;
    arxivId?: string;
    title?: string;
  }>();
  const [settingsFocusReq, setSettingsFocusReq] = useState<{
    seq: number;
    section?: string;
  }>();

  // Tracks record IDs / DOIs waiting to auto-open in Preview upon download completion
  const pendingAutoPreviewIdsRef = useRef<Set<string>>(new Set());

  const mergeRecordsList = useCallback(
    (incoming: readonly UnifiedLiteratureRecord[]) => {
      if (incoming.length === 0) return;
      setRecords((prev) => {
        const map = new Map(prev.map((r) => [r.id, r]));
        const doiToId = new Map<string, string>();
        for (const r of prev) {
          const norm = normalizeLiteratureDoi(r.doi);
          if (norm) doiToId.set(norm, r.id);
        }

        for (const item of incoming) {
          const norm = normalizeLiteratureDoi(item.doi);
          const existingId = map.has(item.id)
            ? item.id
            : norm
              ? doiToId.get(norm)
              : undefined;
          if (existingId) {
            map.set(existingId, item);
          } else {
            map.set(item.id, item);
            if (norm) doiToId.set(norm, item.id);
          }
        }
        return Array.from(map.values());
      });
    },
    [],
  );

  const refreshEnvironment = useCallback(
    async (validateKeys = false) => {
      if (!api) return;
      try {
        const env = await api.environment({ validateKeys });
        setEnvironment(env);
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [api],
  );

  const refreshHistory = useCallback(async () => {
    if (!api) return;
    try {
      const h = await api.searchHistory();
      setHistory(h);
    } catch {
      // non-fatal
    }
  }, [api]);

  const refreshDownloadsAndRecords = useCallback(async () => {
    if (!api) return;
    try {
      const [recs, tasks] = await Promise.all([
        api.listRecords(),
        api.listDownloads(),
      ]);
      setRecords(recs);
      setDownloads(tasks);
    } catch {
      // non-fatal
    }
  }, [api]);

  const refreshUniversitySession = useCallback(async () => {
    if (!api?.universitySessionStatus) return;
    try {
      const status = await api.universitySessionStatus();
      setUniversitySession(status);
    } catch {
      // optional outside Electron main runtime
    }
  }, [api]);

  // Initial load + refresh university session when window regains focus
  useEffect(() => {
    if (!api) return;
    void refreshEnvironment(false);
    void refreshUniversitySession();
    void refreshDownloadsAndRecords();
    void refreshHistory();
    const onFocus = () => {
      void refreshUniversitySession();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [
    api,
    refreshDownloadsAndRecords,
    refreshEnvironment,
    refreshHistory,
    refreshUniversitySession,
  ]);

  // Listen to live download progress events & trigger 1-click auto Open in Preview
  useEffect(() => {
    if (!api) return;
    const unsubscribe = api.onDownloadEvent((event) => {
      setDownloads(event.tasks);
      if (event.record) {
        mergeRecordsList([event.record]);
      }
      const completedTask = event.task;
      if (
        completedTask &&
        (completedTask.status === "succeeded" || completedTask.status === "partial") &&
        completedTask.pdfPath
      ) {
        if (completedTask.targetProjectId) {
          window.dispatchEvent(
            new CustomEvent("illuminate:workspace-documents-changed", {
              detail: {
                projectID: completedTask.targetProjectId,
                namespace: "files",
              },
            }),
          );
        }
        const normDoi = normalizeLiteratureDoi(completedTask.doi);
        const wantsAutoOpen =
          pendingAutoPreviewIdsRef.current.has(completedTask.recordId) ||
          (normDoi && pendingAutoPreviewIdsRef.current.has(normDoi));

        if (wantsAutoOpen) {
          pendingAutoPreviewIdsRef.current.delete(completedTask.recordId);
          if (normDoi) pendingAutoPreviewIdsRef.current.delete(normDoi);
          void api
            .openInPreview({
              recordId: completedTask.recordId,
              target: "main",
              folderId: targetPreviewFolderId || undefined,
            })
            .then((res) => {
              mergeRecordsList([res.record]);
              onOpenInPreview(
                res.paperId,
                targetPreviewFolderId || undefined,
              );
            })
            .catch((err) => {
              setGlobalError(err instanceof Error ? err.message : String(err));
            });
        }
      }
    });
    return unsubscribe;
  }, [api, mergeRecordsList, onOpenInPreview, targetPreviewFolderId]);

  // Listen to global `LITERATURE_NAV_EVENT` ("illuminate:literature-navigate")
  useEffect(() => {
    const handler = (rawEvent: Event) => {
      const custom = rawEvent as CustomEvent<LiteratureNavEventDetail>;
      const detail = custom.detail ?? {};
      const nextTab =
        detail.tab && LITERATURE_TAB_IDS.includes(detail.tab)
          ? detail.tab
          : "search";
      selectTab(nextTab);

      navSeqRef.current += 1;
      const seq = navSeqRef.current;

      if (nextTab === "search" && (detail.query || detail.doi)) {
        setSearchNavReq({ seq, query: detail.query, doi: detail.doi });
      } else if (nextTab === "fulltext" && (detail.query || detail.doi)) {
        setFullTextNavReq({ seq, query: detail.query || detail.doi || "" });
      } else if (nextTab === "citations" && (detail.doi || detail.query)) {
        setCitationNavReq({
          seq,
          doi: detail.doi || detail.query,
        });
      } else if (nextTab === "metrics" && (detail.query || detail.doi)) {
        setMetricsNavReq({
          seq,
          journals: detail.query ? [detail.query] : [],
          dois: detail.doi ? [detail.doi] : undefined,
        });
      } else if (nextTab === "settings" && detail.settingsSection) {
        setSettingsFocusReq({ seq, section: detail.settingsSection });
      }
    };

    window.addEventListener(LITERATURE_NAV_EVENT, handler);
    return () => window.removeEventListener(LITERATURE_NAV_EVENT, handler);
  }, [selectTab]);

  // Zero-duplication Preview linkage lookup
  const findLinkedPreviewPaper = useCallback(
    (record: UnifiedLiteratureRecord): Paper | undefined => {
      if (record.previewPaperId) {
        const byPreviewId = papers.find((p) => p.id === record.previewPaperId);
        if (byPreviewId) return byPreviewId;
      }
      const normDoi = normalizeLiteratureDoi(record.doi);
      for (const p of papers as readonly ExtendedPaper[]) {
        if (
          p.attachmentRole !== "supplement" &&
          p.literatureRecordId &&
          p.literatureRecordId === record.id
        ) {
          return p;
        }
        if (
          p.attachmentRole !== "supplement" &&
          normDoi &&
          p.doi &&
          normalizeLiteratureDoi(p.doi) === normDoi
        ) {
          return p;
        }
      }
      return undefined;
    },
    [papers],
  );

  const handleOpenRecordInPreview = useCallback(
    async (record: UnifiedLiteratureRecord) => {
      setGlobalError(undefined);
      const existing = findLinkedPreviewPaper(record);
      if (!api) {
        if (existing) {
          onOpenInPreview(existing.id, existing.folderID);
        } else {
          setGlobalError("浏览器界面预览模式下无法导入本地 PDF 到 Preview。");
        }
        return;
      }

      if (!record.pdfPath && existing) {
        onOpenInPreview(existing.id, existing.folderID);
        return;
      }

      try {
        const res = await api.openInPreview({
          recordId: record.id,
          target: "main",
          folderId: targetPreviewFolderId || existing?.folderID || undefined,
        });
        mergeRecordsList([res.record]);
        onOpenInPreview(
          res.paperId,
          targetPreviewFolderId || existing?.folderID || undefined,
        );
      } catch (err) {
        if (existing) {
          onOpenInPreview(existing.id, existing.folderID);
          return;
        }
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [api, findLinkedPreviewPaper, mergeRecordsList, onOpenInPreview, targetPreviewFolderId],
  );

  const handleOpenSupplementInPreview = useCallback(
    async (
      record: UnifiedLiteratureRecord,
      supplement: LiteratureSupplementItem,
    ) => {
      setGlobalError(undefined);
      if (supplement.previewPaperId) {
        const existingSi = papers.find((p) => p.id === supplement.previewPaperId);
        if (existingSi && !api) {
          onOpenInPreview(existingSi.id, existingSi.folderID);
          return;
        }
      }
      if (!api) return;
      try {
        const res = await api.openInPreview({
          recordId: record.id,
          target: "supplement",
          supplementId: supplement.id,
          folderId: targetPreviewFolderId || undefined,
        });
        mergeRecordsList([res.record]);
        onOpenInPreview(res.paperId, targetPreviewFolderId || undefined);
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [api, mergeRecordsList, onOpenInPreview, papers, targetPreviewFolderId],
  );

  const resolveTargetProjectContext = useCallback(async () => {
    const activeProject = projects?.projects.find((p) => p.id === targetProjectId) as
      | (WorkspaceProjectBarProject & { paperFolderIDs?: readonly string[] })
      | undefined;
    const projectName = activeProject?.name || "默认工作区";
    let folderId = targetPreviewFolderId || activeProject?.paperFolderIDs?.[0];

    if (!folderId && activeProject && onCreateLiteratureFolder) {
      try {
        const folderName =
          activeProject.id === "default-workspace"
            ? "默认工作区文献"
            : `${activeProject.name} · 文献`;
        const createdFolder = onCreateLiteratureFolder(folderName);
        folderId = createdFolder.id;
        const ctrlWithFolders = projects as
          | (typeof projects & {
              togglePaperFolder?: (
                projectId: string,
                folderId: string,
                include: boolean,
              ) => Promise<void> | void;
            })
          | undefined;
        if (
          ctrlWithFolders?.togglePaperFolder &&
          !(activeProject.paperFolderIDs ?? []).includes(createdFolder.id)
        ) {
          await ctrlWithFolders.togglePaperFolder(
            activeProject.id,
            createdFolder.id,
            true,
          );
        }
      } catch {
        // Folder auto-binding is best-effort
      }
    }

    const entitledEnabled = Boolean(
      universitySession?.loggedIn || environment?.school.enabled,
    );

    return {
      targetProjectId,
      targetProjectName: projectName,
      targetFolderId: folderId,
      entitledEnabled,
    };
  }, [
    environment?.school.enabled,
    onCreateLiteratureFolder,
    projects,
    targetPreviewFolderId,
    targetProjectId,
    universitySession?.loggedIn,
  ]);

  const handleDownloadRecord = useCallback(
    async (record: UnifiedLiteratureRecord, openInPreviewAfter = false) => {
      if (!api) return;
      setGlobalError(undefined);
      if (openInPreviewAfter) {
        pendingAutoPreviewIdsRef.current.add(record.id);
        const normDoi = normalizeLiteratureDoi(record.doi);
        if (normDoi) pendingAutoPreviewIdsRef.current.add(normDoi);
      }
      try {
        const ctx = await resolveTargetProjectContext();
        const tasks = await api.enqueueDownload({
          items: [
            {
              recordId: record.id,
              doi: record.doi || undefined,
              paperId: record.paperId,
              cnkiId: record.cnkiId,
              source: record.sources[0],
              title: record.title,
              journal: record.journal,
              year: record.year,
            },
          ],
          includeSupplements: true,
          discoverOpenAccessSupplements:
            environment?.adapterSettings.discoverOaSupplements ?? true,
          useEntitledAccess: ctx.entitledEnabled,
          useSciHub: environment?.adapterSettings.useSciHubFallback ?? false,
          targetProjectId: ctx.targetProjectId,
          targetProjectName: ctx.targetProjectName,
          targetFolderId: ctx.targetFolderId,
          autoImportToPreview: true,
        });
        setDownloads((prev) => {
          const map = new Map(prev.map((t) => [t.taskId, t]));
          for (const t of tasks) map.set(t.taskId, t);
          return Array.from(map.values());
        });
        if (!openInPreviewAfter) {
          selectTab("downloads");
        }
      } catch (err) {
        pendingAutoPreviewIdsRef.current.delete(record.id);
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [api, environment, resolveTargetProjectContext, selectTab],
  );

  const handleBatchDownloadRecords = useCallback(
    async (batch: UnifiedLiteratureRecord[]) => {
      if (!api || batch.length === 0) return;
      setGlobalError(undefined);
      try {
        const ctx = await resolveTargetProjectContext();
        const tasks = await api.enqueueDownload({
          items: batch.map((record) => ({
            recordId: record.id,
            doi: record.doi || undefined,
            paperId: record.paperId,
            cnkiId: record.cnkiId,
            source: record.sources[0],
            title: record.title,
            journal: record.journal,
            year: record.year,
          })),
          includeSupplements: true,
          discoverOpenAccessSupplements:
            environment?.adapterSettings.discoverOaSupplements ?? true,
          useEntitledAccess: ctx.entitledEnabled,
          useSciHub: environment?.adapterSettings.useSciHubFallback ?? false,
          targetProjectId: ctx.targetProjectId,
          targetProjectName: ctx.targetProjectName,
          targetFolderId: ctx.targetFolderId,
          autoImportToPreview: true,
        });
        setDownloads((prev) => {
          const map = new Map(prev.map((t) => [t.taskId, t]));
          for (const t of tasks) map.set(t.taskId, t);
          return Array.from(map.values());
        });
        selectTab("downloads");
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [api, environment, resolveTargetProjectContext, selectTab],
  );

  const handleQueueDoisFromZotero = useCallback(
    async (dois: string[]) => {
      if (!api || dois.length === 0) return;
      setGlobalError(undefined);
      try {
        const ctx = await resolveTargetProjectContext();
        await api.enqueueDownload({
          items: dois.map((doi) => ({ doi })),
          includeSupplements: true,
          discoverOpenAccessSupplements: true,
          useEntitledAccess: ctx.entitledEnabled,
          targetProjectId: ctx.targetProjectId,
          targetProjectName: ctx.targetProjectName,
          targetFolderId: ctx.targetFolderId,
          autoImportToPreview: true,
        });
        await refreshDownloadsAndRecords();
        selectTab("downloads");
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [api, refreshDownloadsAndRecords, resolveTargetProjectContext, selectTab],
  );

  const jumpToSearch = useCallback(
    (queryOrDoi: string) => {
      navSeqRef.current += 1;
      const norm = normalizeLiteratureDoi(queryOrDoi);
      setSearchNavReq({
        seq: navSeqRef.current,
        query: norm ? undefined : queryOrDoi,
        doi: norm || undefined,
      });
      selectTab("search");
    },
    [selectTab],
  );

  const jumpToFullText = useCallback(
    (query: string) => {
      navSeqRef.current += 1;
      setFullTextNavReq({ seq: navSeqRef.current, query });
      selectTab("fulltext");
    },
    [selectTab],
  );

  const jumpToMetrics = useCallback(
    (journals: string[], dois?: string[]) => {
      navSeqRef.current += 1;
      setMetricsNavReq({ seq: navSeqRef.current, journals, dois });
      selectTab("metrics");
    },
    [selectTab],
  );

  const jumpToCitations = useCallback(
    (record: UnifiedLiteratureRecord) => {
      navSeqRef.current += 1;
      setCitationNavReq({
        seq: navSeqRef.current,
        doi: record.doi || undefined,
        arxivId: record.arxivId,
        paperId: record.paperId,
        title: record.title,
      });
      selectTab("citations");
    },
    [selectTab],
  );

  const jumpToSettings = useCallback(
    (section?: string) => {
      navSeqRef.current += 1;
      setSettingsFocusReq({ seq: navSeqRef.current, section });
      selectTab("settings");
    },
    [selectTab],
  );

  const activeDownloadQueueCount = useMemo(
    () =>
      downloads.filter((t) => t.status === "queued" || t.status === "running")
        .length,
    [downloads],
  );

  const selectedRecord = useMemo(
    () =>
      selectedRecordId
        ? records.find((r) => r.id === selectedRecordId)
        : undefined,
    [records, selectedRecordId],
  );

  const cliReady = Boolean(environment?.installed);
  const cliVersionLabel = environment?.version || PAPERSEARCH_TESTED_VERSION;

  return (
    <div className="lit-workspace" data-testid="literature-workspace">
      {/* Top Liquid-Glass Navigation Header */}
      <header
        className="lit-header glass-surface"
        aria-label="Literature 学术文献平台导航栏"
      >
        <h1 className="focus-page-name">{TAB_META.find((tab) => tab.id === currentTab)?.zhHint}</h1>
        <nav className="lit-tabs" role="tablist" aria-label="Literature 功能模块">
          {TAB_META.map((tab) => {
            const isActive = currentTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                ref={isActive ? selectionRef : undefined}
                data-active={isActive}
                className="lit-tab-btn"
                onClick={() => selectTab(tab.id)}
              >
                <Icon name={tab.icon} size={14} />
                <span title={tab.label}>{tab.zhHint}</span>
                {tab.id === "downloads" && activeDownloadQueueCount > 0 && (
                  <span
                    className="lit-tab-badge"
                    aria-label={`活跃下载任务 ${activeDownloadQueueCount} 个`}
                  >
                    {activeDownloadQueueCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="lit-header-right">
          {activeDownloadQueueCount > 0 && (
            <button type="button" className="lit-btn lit-btn-sm focus-downloads" onClick={() => selectTab("downloads")}>
              下载中 · {activeDownloadQueueCount}
            </button>
          )}
          {blindReview.enabled && (
            <span className="lit-badge" data-tone="blue" title="已自动脱敏本地路径与高校机构名称">
              盲审脱敏保护中
            </span>
          )}

          {(currentTab === "settings" || !cliReady) && api && (
            <button
              type="button"
              className="lit-cli-pill"
              data-ready={String(cliReady)}
              onClick={() => jumpToSettings("cli")}
              title="PaperSearch 引擎状态"
            >
              <span className="lit-status-dot" />
              <span>
                {cliReady
                  ? `PaperSearch v${cliVersionLabel} 就绪`
                  : "配置检索 CLI"}
              </span>
            </button>
          )}

          {api && (
            <button
              type="button"
              className="icon-button"
              title="刷新环境与文献同步状态"
              aria-label="刷新环境与文献同步状态"
              onClick={() => {
                void refreshEnvironment(false);
                void refreshDownloadsAndRecords();
              }}
            >
              <Icon name="refresh" size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Main Scrollable Sub-Feature View */}
      <div className="lit-body">
        {!api && (
          <div className="lit-banner" data-tone="info" role="status">
            <div className="lit-banner-copy">
              <Icon name="library" size={15} />
              <span>当前为浏览器预览模式；高校官网登录与全文批量下载请在桌面版中使用。</span>
            </div>
          </div>
        )}

        {globalError && (
          <div className="lit-banner" data-tone="warning" role="alert">
            <div className="lit-banner-copy">
              <Icon name="warning" size={16} />
              <span>{scrubText(globalError)}</span>
            </div>
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              onClick={() => setGlobalError(undefined)}
            >
              关闭提示
            </button>
          </div>
        )}

        {(currentTab === "search" || currentTab === "downloads") && (
          <UniversityPortalBar
            api={api}
            sessionStatus={universitySession}
            onSessionUpdated={setUniversitySession}
            projects={projects}
            targetProjectId={targetProjectId}
            onTargetProjectChange={setTargetProjectId}
            onOpenProjectWorkspace={onOpenProjectWorkspace}
            onCreateProject={onCreateProject}
          />
        )}

        {currentTab === "search" && (
          <SearchTab
            api={api}
            ai={ai}
            environment={environment}
            records={records}
            papers={papers}
            history={history}
            targetProjectName={
              projects?.projects.find((p) => p.id === targetProjectId)?.name ||
              "当前项目"
            }
            externalRequest={searchNavReq}
            findLinkedPreviewPaper={findLinkedPreviewPaper}
            onRecordsMerged={mergeRecordsList}
            onRefreshHistory={() => void refreshHistory()}
            onSelectRecord={(rec) => setSelectedRecordId(rec.id)}
            onDownloadRecord={handleDownloadRecord}
            onBatchDownload={handleBatchDownloadRecords}
            onOpenInPreview={handleOpenRecordInPreview}
            onJumpToCitations={jumpToCitations}
            onJumpToMetrics={jumpToMetrics}
            onJumpToFullText={jumpToFullText}
            onJumpToSettings={jumpToSettings}
          />
        )}

        {currentTab === "fulltext" && (
          <FullTextTab
            api={api}
            ai={ai}
            environment={environment}
            records={records}
            papers={papers}
            externalQuery={fullTextNavReq}
            findLinkedPreviewPaper={findLinkedPreviewPaper}
            onOpenPaperIdInPreview={(paperId) => onOpenInPreview(paperId)}
            onOpenRecordInPreview={handleOpenRecordInPreview}
            onSelectRecord={(rec) => setSelectedRecordId(rec.id)}
            onJumpToSearch={jumpToSearch}
            onJumpToSettings={jumpToSettings}
          />
        )}

        {currentTab === "metrics" && (
          <MetricsTab
            api={api}
            environment={environment}
            records={records}
            externalRequest={metricsNavReq}
            onJumpToSettings={jumpToSettings}
          />
        )}

        {currentTab === "citations" && (
          <CitationsTab
            api={api}
            records={records}
            externalTarget={citationNavReq}
            onJumpToSearch={jumpToSearch}
          />
        )}

        {currentTab === "downloads" && (
          <DownloadsTab
            api={api}
            environment={environment}
            universitySession={universitySession}
            targetProjectId={targetProjectId}
            targetProjectName={
              projects?.projects.find((p) => p.id === targetProjectId)?.name ||
              "当前项目"
            }
            onResolveProjectContext={resolveTargetProjectContext}
            onOpenProjectWorkspace={onOpenProjectWorkspace}
            records={records}
            tasks={downloads}
            papers={papers}
            findLinkedPreviewPaper={findLinkedPreviewPaper}
            onTasksUpdated={() => void refreshDownloadsAndRecords()}
            onRecordUpdated={(updated) => mergeRecordsList([updated])}
            onOpenRecordInPreview={handleOpenRecordInPreview}
            onOpenSupplementInPreview={handleOpenSupplementInPreview}
            onSelectRecord={(rec) => setSelectedRecordId(rec.id)}
            onJumpToSettings={jumpToSettings}
          />
        )}

        {currentTab === "zotero" && (
          <ZoteroTab
            api={api}
            environment={environment}
            records={records}
            onQueueDoisToDownloads={handleQueueDoisFromZotero}
            onRefreshEnvironment={() => void refreshEnvironment(false)}
          />
        )}

        {currentTab === "settings" && (
          <LiteratureSettingsTab
            api={api}
            environment={environment}
            focusSection={settingsFocusReq}
            onRefreshEnvironment={refreshEnvironment}
            onOpenAppSettings={onOpenAppSettings}
          />
        )}
      </div>

      {/* Sleek Paper Detail Drawer (accessible from any tab) */}
      {selectedRecord && (
        <div
          className="lit-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="文献元数据与全文补充材料详情"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedRecordId(undefined);
            }
          }}
        >
          <aside className="lit-drawer">
            <header className="lit-drawer-head">
              <div style={{ minWidth: 0 }}>
                <div className="lit-chip-row" style={{ marginBottom: 6 }}>
                  {selectedRecord.verified?.doubtful ? (
                    <span className="lit-badge" data-tone="warning">
                      元数据待复核
                    </span>
                  ) : selectedRecord.verified?.doiVerified ? (
                    <span className="lit-badge" data-tone="green">
                      <Icon name="check" size={11} />
                      DOI 权威核验通过
                    </span>
                  ) : selectedRecord.doi ? (
                    <span className="lit-badge">DOI 待核验</span>
                  ) : (
                    <span className="lit-badge">无 DOI</span>
                  )}

                  {selectedRecord.isPreprint && (
                    <span className="lit-badge" data-tone="warning">
                      Preprint
                    </span>
                  )}

                  {typeof selectedRecord.citationCount === "number" && (
                    <span className="lit-badge" data-tone="blue">
                      被引 {selectedRecord.citationCount}
                    </span>
                  )}
                </div>

                <h2
                  style={{
                    margin: 0,
                    fontSize: 15.5,
                    fontWeight: 660,
                    lineHeight: 1.38,
                  }}
                >
                  {scrubText(selectedRecord.title)}
                </h2>
              </div>

              <button
                type="button"
                className="icon-button"
                onClick={() => setSelectedRecordId(undefined)}
                aria-label="关闭文献详情"
              >
                <Icon name="close" size={16} />
              </button>
            </header>

            <div className="lit-drawer-body">
              <div className="lit-card-subtle" style={{ fontSize: 12.5, lineHeight: 1.65 }}>
                {selectedRecord.authors.length > 0 && (
                  <div>
                    <strong>作者：</strong>
                    {scrubText(selectedRecord.authors.join(", "))}
                  </div>
                )}
                {selectedRecord.journal && (
                  <div>
                    <strong>期刊/会议：</strong>
                    {scrubText(selectedRecord.journal)}
                    {selectedRecord.year ? ` (${selectedRecord.year})` : ""}
                    {selectedRecord.volume ? ` · Vol. ${selectedRecord.volume}` : ""}
                    {selectedRecord.issue ? ` (${selectedRecord.issue})` : ""}
                    {selectedRecord.pages ? `: ${selectedRecord.pages}` : ""}
                  </div>
                )}
                {selectedRecord.doi && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span>
                      <strong>DOI：</strong>
                      <code className="lit-mono">{selectedRecord.doi}</code>
                    </span>
                    {api && !selectedRecord.verified?.doiVerified && (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        disabled={drawerBusy}
                        onClick={() => {
                          setDrawerBusy(true);
                          void api
                            .verifyDois([selectedRecord.doi])
                            .then((res) => mergeRecordsList(res.found))
                            .finally(() => setDrawerBusy(false));
                        }}
                      >
                        立即核验 DOI
                      </button>
                    )}
                  </div>
                )}
                {selectedRecord.verified?.note && (
                  <div style={{ color: "var(--warning)" }}>
                    <strong>核验备注：</strong>
                    {scrubText(selectedRecord.verified.note)}
                  </div>
                )}
                <div>
                  <strong>聚合数据源：</strong>
                  {selectedRecord.sources.join(", ") || "local"}
                </div>
              </div>

              {/* Metrics summary badge block */}
              {selectedRecord.metrics && (
                <div className="lit-chip-row">
                  {selectedRecord.metrics.impactFactor && (
                    <span className="lit-badge" data-tone="blue">
                      IF: {selectedRecord.metrics.impactFactor}
                    </span>
                  )}
                  {selectedRecord.metrics.impactFactor5y && (
                    <span className="lit-badge" data-tone="blue">
                      5Y-IF: {selectedRecord.metrics.impactFactor5y}
                    </span>
                  )}
                  {selectedRecord.metrics.jcrQuartile && (
                    <span className="lit-badge" data-tone="blue">
                      JCR {selectedRecord.metrics.jcrQuartile}
                    </span>
                  )}
                  {selectedRecord.metrics.casUpgraded && (
                    <span className="lit-badge" data-tone="blue">
                      中科院 {selectedRecord.metrics.casUpgraded}
                    </span>
                  )}
                  {selectedRecord.metrics.xrZone && (
                    <span className="lit-badge">
                      新锐 {selectedRecord.metrics.xrZone}
                    </span>
                  )}
                </div>
              )}

              {/* Abstract */}
              <div>
                <strong style={{ fontSize: 12.5 }}>摘要 (Abstract)</strong>
                <p
                  style={{
                    margin: "5px 0 0",
                    color: "var(--graphite)",
                    fontSize: 12.5,
                    lineHeight: 1.65,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {selectedRecord.abstract
                    ? scrubText(selectedRecord.abstract)
                    : "该条目未提供摘要文本。"}
                </p>
              </div>

              {/* Target Preview Folder Selector */}
              {folders.length > 0 && (
                <div className="lit-field">
                  <label>导入 / 打开至 Preview 目标文件夹（可选）</label>
                  <select
                    className="lit-select"
                    value={targetPreviewFolderId}
                    onChange={(e) => setTargetPreviewFolderId(e.target.value)}
                  >
                    <option value="">默认根目录（PDF 阅读器全部文献）</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {scrubText(f.name)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Linked Main PDF & Supporting Information List */}
              <div className="lit-card-subtle">
                <div className="lit-section-head">
                  <strong style={{ fontSize: 12.5 }}>
                    全文 PDF 与 Supporting Information (SI) 附件清单
                  </strong>
                  {api && (
                    <div className="lit-chip-row">
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        disabled={drawerBusy}
                        onClick={() => {
                          setDrawerBusy(true);
                          void api
                            .discoverOaSupplements(selectedRecord.id)
                            .then((supps) => {
                              if (supps.length > 0) {
                                mergeRecordsList([
                                  { ...selectedRecord, supplements: supps },
                                ]);
                              }
                            })
                            .finally(() => setDrawerBusy(false));
                        }}
                      >
                        探测 OA SI
                      </button>
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        disabled={drawerBusy}
                        onClick={() => {
                          setDrawerBusy(true);
                          void api
                            .attachSupplements({
                              recordId: selectedRecord.id,
                              importPdfToPreview: true,
                            })
                            .then((updated) => mergeRecordsList([updated]))
                            .finally(() => setDrawerBusy(false));
                        }}
                      >
                        关联本地 SI…
                      </button>
                    </div>
                  )}
                </div>

                <div className="lit-si-list" style={{ marginTop: 8 }}>
                  <div className="lit-si-row">
                    <div>
                      <strong>[主论文 PDF]</strong>{" "}
                      <span className="lit-mono" style={{ color: "var(--graphite)" }}>
                        {selectedRecord.pdfPath
                          ? scrubPath(selectedRecord.pdfPath)
                          : findLinkedPreviewPaper(selectedRecord)
                            ? "已存在于 Preview 本地资料库"
                            : "尚未下载"}
                      </span>
                    </div>
                    {selectedRecord.pdfPath && api && (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        onClick={() => void api.revealFile(selectedRecord.pdfPath!)}
                      >
                        定位文件
                      </button>
                    )}
                  </div>

                  {selectedRecord.supplements.map((si) => {
                    const isPdfSi =
                      /\.pdf$/i.test(si.filename) ||
                      si.mimeType === "application/pdf";
                    return (
                      <div key={si.id} className="lit-si-row">
                        <div>
                          <strong>[SI] {scrubText(si.label || si.filename)}</strong>
                          <div
                            className="lit-mono"
                            style={{ fontSize: 11, color: "var(--graphite)" }}
                          >
                            {si.path ? scrubPath(si.path) : si.status}
                          </div>
                        </div>
                        <div className="lit-chip-row">
                          {si.status === "available" && api && (
                            <button
                              type="button"
                              className="lit-btn lit-btn-sm lit-btn-soft"
                              disabled={drawerBusy}
                              onClick={() => {
                                setDrawerBusy(true);
                                void api
                                  .downloadOaSupplement({
                                    recordId: selectedRecord.id,
                                    supplementId: si.id,
                                  })
                                  .then((updated) => mergeRecordsList([updated]))
                                  .finally(() => setDrawerBusy(false));
                              }}
                            >
                              下载 SI
                            </button>
                          )}
                          {si.path && api && (
                            <button
                              type="button"
                              className="lit-btn lit-btn-sm"
                              onClick={() => void api.revealFile(si.path!)}
                            >
                              打开位置
                            </button>
                          )}
                          {si.path && isPdfSi && (
                            <button
                              type="button"
                              className="lit-btn lit-btn-sm lit-btn-primary"
                              onClick={() => {
                                setSelectedRecordId(undefined);
                                void handleOpenSupplementInPreview(
                                  selectedRecord,
                                  si,
                                );
                              }}
                            >
                              Open SI in Preview
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <footer className="lit-drawer-foot">
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                disabled={!api}
                onClick={() => {
                  void handleDownloadRecord(selectedRecord, false);
                  setSelectedRecordId(undefined);
                }}
              >
                <Icon name="import" size={13} />
                下载全文与 SI
              </button>

              {(selectedRecord.doi ||
                selectedRecord.arxivId ||
                selectedRecord.paperId) && (
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => {
                    const target = selectedRecord;
                    setSelectedRecordId(undefined);
                    jumpToCitations(target);
                  }}
                >
                  <Icon name="network" size={13} />
                  查引文
                </button>
              )}

              {selectedRecord.journal && (
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => {
                    const j = selectedRecord.journal;
                    const d = selectedRecord.doi;
                    setSelectedRecordId(undefined);
                    jumpToMetrics([j], d ? [d] : undefined);
                  }}
                >
                  <Icon name="chart" size={13} />
                  查期刊指标
                </button>
              )}

              {selectedRecord.pdfPath ||
              findLinkedPreviewPaper(selectedRecord) ? (
                <button
                  type="button"
                  className="lit-btn lit-btn-sm lit-btn-primary"
                  onClick={() => {
                    const rec = selectedRecord;
                    setSelectedRecordId(undefined);
                    void handleOpenRecordInPreview(rec);
                  }}
                >
                  <Icon name="library" size={13} />
                  Open in Preview
                </button>
              ) : (
                <button
                  type="button"
                  className="lit-btn lit-btn-sm lit-btn-primary"
                  disabled={!api}
                  onClick={() => {
                    const rec = selectedRecord;
                    setSelectedRecordId(undefined);
                    void handleDownloadRecord(rec, true);
                  }}
                >
                  <Icon name="library" size={13} />
                  下载并打开 Preview
                </button>
              )}
            </footer>
          </aside>
        </div>
      )}
    </div>
  );
}

export default LiteratureWorkspace;
