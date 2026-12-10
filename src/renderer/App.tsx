import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setBlindReviewState } from "../shared/anonymize";
import { APP_NAME, BRAND_ASSET } from "../shared/brand";
import {
  LITERATURE_TAB_IDS,
  type LiteratureTabID,
} from "../shared/literature/types";
import { nowAsSwiftReferenceDate, type PaperFolder } from "../shared/models";
import {
  EXPERIMENT_SUBPAGE_IDS,
  SPECTRUM_SUBPAGE_IDS,
  type ExperimentSubpageID,
  type SpectrumSubpageID,
} from "../shared/unified-skills/types";
import {
  dispatchSkillRouteNavigate,
  persistSkillRouteState,
  resolveLegacyRouteRedirect,
  resolvePreviewSubpageToWorkspace,
  restoreSkillRouteState,
  subscribeSkillRouteNavigate,
} from "../core/navigation";

import { useLibrary } from "./app/useLibrary";
import { useLibraryCommands } from "./app/useLibraryCommands";
import { usePaperTasks } from "./app/usePaperTasks";
import {
  useWorkspaceHistory,
  type WorkspaceLocation,
} from "./app/useWorkspaceHistory";
import { scopedAIClient } from "./ai/scopedClient";
import { AssistantPane } from "./components/AssistantPane";
import { Icon } from "./components/Icon";
import { LibraryDialog } from "./components/LibraryDialog";
import {
  filterPapers,
  mergeImportedPapers,
  normalizeWorkspaceID,
  reconcilePaperSelection,
  WORKSPACE_IDS,
  type WorkspaceID,
} from "./components/libraryState";
import { PaperList } from "./components/PaperList";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { StatusRegion, type AppNotice } from "./components/StatusRegion";
import { WindowToolbar } from "./components/WindowToolbar";
import { Workspace, type WorkspaceSlots } from "./components/Workspace";
import { WorkspaceAIDock } from "./modules/ai-dock";
import { ResearchModuleWorkspace } from "./modules/explore";
import { LITERATURE_NAV_EVENT } from "./modules/literature";
import { PreviewFolderHeader } from "./modules/preview";
import {
  CreateProjectDialog,
  ProjectEditorDialog,
  ProjectWorkspaceModule,
  TERMINAL_OPEN_FOLDER_EVENT,
  useProjects,
  type ProjectEditorRequest,
} from "./modules/projects";
import type { WorkspaceModuleChromeProps } from "./modules/shared/WorkspaceProjectBar";
import {
  readSelection,
  writeSelection,
  workspaceForNamespace,
  type ProjectAssetSummary,
} from "./projects/types";
import {
  ConversationEditor,
  ResearchAssistantWorkspace,
} from "./research/ResearchAssistantWorkspace";
import {
  skillDraft,
  type ConversationSkill,
} from "./research/conversationSkills";
import { researchSkill } from "./research/researchSkill";
import {
  workspaceForContext,
  type ConversationContext,
  type ResearchConversation,
} from "./research/types";
import { useResearchConversations } from "./research/useResearchConversations";
import { WorkspaceResearchSource } from "./research/workspaceSource";

const ReactionWorkspace = lazy(() =>
  import("./reaction/ReactionWorkspace").then((module) => ({
    default: module.ReactionWorkspace,
  })),
);
const SkillsWorkspace = lazy(() =>
  import("./research/SkillsWorkspace").then((module) => ({
    default: module.SkillsWorkspace,
  })),
);

export interface AppProps {
  slots?: WorkspaceSlots;
}

export default function App({ slots }: AppProps) {
  const isDataPreview =
    new URLSearchParams(window.location.search).get("dataPreview") === "1";
  const [workspace, setWorkspace] = useState<WorkspaceID>(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("workspace");
    const requestedSkill = params.get("skill");
    if (requested || requestedSkill) {
      const redirected = resolveLegacyRouteRedirect({
        workspace: requested,
        skillId: requestedSkill,
      });
      return normalizeWorkspaceID(redirected.workspace, "research");
    }
    const restored = restoreSkillRouteState();
    const value =
      restored?.workspace ?? readSelection("active-workspace", "research");
    if (readSelection("conversation-layout") !== "1") return "research";
    return normalizeWorkspaceID(value, "research");
  });
  const [activeSkillSubpages, setActiveSkillSubpages] = useState<
    Record<string, string>
  >(() => {
    const restored = restoreSkillRouteState();
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("workspace");
    const requestedSubpage = params.get("subpage");
    const base: Record<string, string> = {
      experiment: "overview",
      spectrum: "overview",
      ...(restored?.activeSubpages ?? {}),
    };
    if (requested === "hplc") {
      base.spectrum = "hplc-analysis";
    } else if (requestedSubpage) {
      const redirected = resolveLegacyRouteRedirect({
        workspace: requested,
        skillId: params.get("skill"),
        subpageId: requestedSubpage,
      });
      if (redirected.skillId && redirected.subpageId) {
        base[redirected.skillId] = redirected.subpageId;
      }
    }
    return base;
  });
  const [activeLiteratureTab, setActiveLiteratureTab] =
    useState<LiteratureTabID>(() => {
      const params = new URLSearchParams(window.location.search);
      const requestedTab =
        params.get("literatureTab") ??
        (params.get("skill") === "literature" ? params.get("subpage") : null) ??
        restoreSkillRouteState()?.activeSubpages?.literature;
      return requestedTab &&
        (LITERATURE_TAB_IDS as readonly string[]).includes(requestedTab)
        ? (requestedTab as LiteratureTabID)
        : "search";
    });
  const [activeFolderID, setActiveFolderID] = useState<string>();
  const [selectedPaperID, setSelectedPaperID] = useState<string>();
  const [query, setQuery] = useState("");
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [compactNavigation, setCompactNavigation] = useState(
    () => window.matchMedia("(max-width: 1180px)").matches,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedResearchRunID, setSelectedResearchRunID] = useState<string>();
  const [scratchDraft, setScratchDraft] = useState("");
  const [notice, setNotice] = useState<AppNotice>();
  const [projectEditor, setProjectEditor] = useState<ProjectEditorRequest>();
  const [createProjectNavigates, setCreateProjectNavigates] = useState(false);
  const [projectOverview, setProjectOverview] = useState(false);
  const [conversationEditor, setConversationEditor] = useState<{
    kind: "rename" | "archive";
    conversation: ResearchConversation;
  }>();
  const [openDocument, setOpenDocument] = useState<{
    id: string;
    namespace: string;
    projectID: string;
    token: number;
  }>();
  const openDocumentToken = useRef(0);
  const activeResearchSource = useRef<ConversationContext | undefined>(
    undefined,
  );
  const [workspaceContext, setWorkspaceContext] = useState<
    ConversationContext | undefined
  >(undefined);
  const reportWorkspaceSource = useCallback(
    (source: ConversationContext | undefined) => {
      activeResearchSource.current = source;
      setWorkspaceContext(source);
    },
    [],
  );
  const projects = useProjects();

  // Imported papers change the selection without clearing the current search.
  const selectImportedPaper = useCallback(
    (paperID: string | undefined, folderID?: string) => {
      setWorkspace("library");
      setActiveFolderID(folderID);
      setSelectedPaperID(paperID);
    },
    [],
  );

  const libraryState = useLibrary({
    setNotice,
    onImportedPaper: selectImportedPaper,
  });
  const {
    desktopAPI,
    isPreview,
    library,
    loadState,
    loadError,
    recoveryAction,
    recoveryError,
    appVersion,
    loadDesktopLibrary,
    recoverLibraryIndex,
    revealRecoveryDataFolder,
    editPaper,
    toggleFavorite,
    saveNotes,
    savePage,
    toggleBookmark,
    readCredential,
    revealDataFolder,
    saveSettings,
  } = libraryState;
  const {
    task,
    chatProgress,
    conceptGenerationProgress,
    cancelTask,
    analyzeSelectedPaper,
    generateConcepts,
    sendQuestion,
    runPaperTool,
  } = usePaperTasks(libraryState, setNotice);

  const navigate = useCallback(
    (nextWorkspace: WorkspaceID, folderID?: string) => {
      setWorkspace(nextWorkspace);
      setActiveFolderID(folderID);
      setQuery("");
      setOpenDocument(undefined);
      activeResearchSource.current = undefined;
      setWorkspaceContext(undefined);
    },
    [],
  );

  const handleOpenInPreview = useCallback(
    async (paperID: string, folderID?: string) => {
      if (
        paperID &&
        !libraryState.libraryRef.current.papers.some(
          (item) => item.id === paperID,
        )
      ) {
        await loadDesktopLibrary();
      }
      const targetPaper = libraryState.libraryRef.current.papers.find(
        (item) => item.id === paperID,
      );
      const resolvedFolderID =
        folderID && (!targetPaper || targetPaper.folderID === folderID)
          ? folderID
          : undefined;
      setWorkspace("library");
      setActiveFolderID(resolvedFolderID);
      setQuery("");
      setOpenDocument(undefined);
      if (paperID) setSelectedPaperID(paperID);
    },
    [libraryState.libraryRef, loadDesktopLibrary],
  );

  const handleSelectLiteratureTab = useCallback(
    (tab: LiteratureTabID) => {
      setActiveLiteratureTab(tab);
      navigate("literature");
    },
    [navigate],
  );

  const handleOpenInLiterature = useCallback(
    (doiOrTitle: string) => {
      const trimmed = doiOrTitle.trim();
      setActiveLiteratureTab("search");
      navigate("literature");
      if (!trimmed || typeof window === "undefined") return;
      const detail = { tab: "search" as LiteratureTabID, query: trimmed };
      window.dispatchEvent(new CustomEvent(LITERATURE_NAV_EVENT, { detail }));
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent(LITERATURE_NAV_EVENT, { detail }));
      }, 40);
    },
    [navigate],
  );

  const selectProjectWorkspace = useCallback(
    (targetProjectID?: string) => {
      if (targetProjectID) projects.select(targetProjectID);
      setProjectOverview(false);
      navigate("projects");
    },
    [navigate, projects.select],
  );

  const navigateDocument = useCallback(
    (
      nextWorkspace: WorkspaceID,
      id?: string,
      namespace?: string,
      projectID?: string,
    ) => {
      if (
        projectID &&
        !projects.projects.some(
          (project) => project.id === projectID && !project.archivedAt,
        )
      ) {
        setNotice({
          kind: "error",
          message: "此项目已归档或不可用，请在项目页恢复后再打开资料。",
        });
        return;
      }
      if (projectID) projects.select(projectID);
      if (
        nextWorkspace === "library" &&
        id &&
        !namespace &&
        !libraryState.libraryRef.current.papers.some((item) => item.id === id)
      ) {
        void handleOpenInPreview(id);
        return;
      }
      setWorkspace(nextWorkspace);
      setActiveFolderID(undefined);
      setQuery("");
      if (nextWorkspace === "projects") setProjectOverview(false);
      if (nextWorkspace === "library" && id) setSelectedPaperID(id);
      if (id && namespace)
        setOpenDocument({
          id,
          namespace,
          projectID: projectID ?? projects.selectedID,
          token: ++openDocumentToken.current,
        });
      else setOpenDocument(undefined);
    },
    [
      handleOpenInPreview,
      libraryState.libraryRef,
      projects.select,
      projects.selectedID,
      projects.projects,
    ],
  );

  const openSkill = useCallback(
    (
      skill: ConversationSkill,
      projectID: string,
      context?: ConversationContext,
    ) => {
      if (skill.id === "settings") {
        setSettingsOpen(true);
        return;
      }
      if (!skill.workspace) return;
      if (
        !projects.projects.some(
          (item) => item.id === projectID && !item.archivedAt,
        )
      )
        throw new Error("请先选择可用项目。");
      if (
        context &&
        context.kind !== "project" &&
        workspaceForContext(context) === skill.workspace
      ) {
        const namespace =
          context.kind === "reaction"
            ? "reaction"
            : context.kind === "hplc"
              ? "hplc"
              : context.namespace;
        navigateDocument(
          skill.workspace,
          context.sourceID,
          namespace,
          projectID,
        );
      } else {
        projects.select(projectID);
        if (skill.defaultSubpage) {
          const targetKey =
            skill.id === "design" ||
            skill.id === "separate" ||
            skill.id === "optimization" ||
            skill.workspace === "experiment"
              ? "experiment"
              : skill.id;
          setActiveSkillSubpages((prev) => ({
            ...prev,
            [targetKey]: skill.defaultSubpage!,
          }));
          dispatchSkillRouteNavigate({
            skillId: targetKey,
            subpageId: skill.defaultSubpage,
          });
        }
        if (skill.workspace === "projects") setProjectOverview(false);
        navigate(normalizeWorkspaceID(skill.workspace, "research"));
      }
    },
    [navigate, navigateDocument, projects.projects, projects.select],
  );

  const createLiteratureFolder = useCallback(
    (rawName: string): PaperFolder => {
      const name = rawName.trim();
      if (!name || name.length > 80) {
        throw new Error("文件夹名称须为 1–80 个字符。");
      }
      const existing = libraryState.libraryRef.current.folders.find(
        (item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      );
      if (existing) return existing;
      const folder: PaperFolder = { id: crypto.randomUUID(), name };
      libraryState.commitLibrary({
        ...libraryState.libraryRef.current,
        folders: [...libraryState.libraryRef.current.folders, folder],
      });
      return folder;
    },
    [libraryState],
  );

  const researchAPI = useMemo(() => {
    const ai = scopedAIClient(
      desktopAPI?.ai,
      `research:${projects.selectedID}`,
    );
    return desktopAPI && ai ? { ...desktopAPI, ai } : undefined;
  }, [desktopAPI, projects.selectedID]);

  const research = useResearchConversations({
    projects,
    papers: library.papers,
    folders: library.folders,
    onCreateFolder: createLiteratureFolder,
    reports: library.research,
    preferences: library.preferences,
    api: researchAPI,
    externalBusy: !!task,
    onNavigate: navigateDocument,
    onOpenSkill: openSkill,
  });

  const openResearchContext = useCallback(
    async (
      context: ConversationContext,
      projectID: string,
      handoffID?: string,
    ) => {
      try {
        await research.openContext(projectID, context, handoffID);
        projects.select(projectID);
        navigate("research");
      } catch (cause) {
        setNotice({
          kind: "error",
          message:
            cause instanceof Error ? cause.message : "无法打开研究对话。",
        });
      }
    },
    [research.openContext, projects.select, navigate],
  );

  const openAsset = useCallback(
    (asset: ProjectAssetSummary, projectID: string) => {
      const target = workspaceForNamespace(asset.namespace);
      if (!target || !WORKSPACE_IDS.includes(target as WorkspaceID)) {
        setNotice({ kind: "error", message: "此资料类型尚未接入工作区。" });
        return;
      }
      if (target === "research") {
        research.select(asset.id);
        projects.select(projectID);
        navigate("research");
      } else
        navigateDocument(
          target as WorkspaceID,
          asset.id,
          asset.namespace,
          projectID,
        );
    },
    [research.select, projects.select, navigate, navigateDocument],
  );

  const {
    previewInputRef,
    libraryDialog,
    closeLibraryDialog,
    importPDFs,
    handlePreviewFiles,
    editFolder,
    renamePaper,
    removePaper,
    removeResearch,
  } = useLibraryCommands({
    libraryState,
    activeFolderID,
    taskPaperID: task?.paperID,
    setNotice,
    navigate,
    onImportedPaper: selectImportedPaper,
  });

  const handleDropPDFs = useCallback(
    (files: File[]) => {
      const pdfs = files.filter(
        (file) =>
          file.type === "application/pdf" || /\.pdf$/i.test(file.name),
      );
      if (!pdfs.length) return;
      if (!desktopAPI) {
        const addedAt = nowAsSwiftReferenceDate();
        const imported = pdfs.map((file, index) => ({
          id: crypto.randomUUID(),
          filename: file.name,
          title: file.name.replace(/\.pdf$/i, ""),
          pageCount: 1,
          addedAt: addedAt + index / 1_000,
          lastPage: 0,
          isFavorite: false,
          bookmarks: [],
          messages: [],
          notes: "",
          reports: {},
          ...(activeFolderID ? { folderID: activeFolderID } : {}),
        }));
        libraryState.commitLibrary(
          {
            ...libraryState.libraryRef.current,
            papers: mergeImportedPapers(
              libraryState.libraryRef.current.papers,
              imported,
            ),
          },
          {
            kind: "success",
            message: `预览中已加入 ${imported.length} 个文件名；PDF 内容仅在桌面版读取。`,
          },
        );
        selectImportedPaper(imported[0]?.id, activeFolderID);
        return;
      }
      void importPDFs();
    },
    [activeFolderID, desktopAPI, importPDFs, libraryState, selectImportedPaper],
  );

  useEffect(() => {
    if (notice?.kind !== "success") return;
    const timer = window.setTimeout(() => {
      setNotice((current) => (current === notice ? undefined : current));
    }, 4_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    document.title = isDataPreview ? "illuminate · 数据预览" : APP_NAME;
  }, [isDataPreview]);

  useEffect(() => writeSelection("active-workspace", workspace), [workspace]);
  useEffect(() => writeSelection("conversation-layout", "1"), []);

  // Persist active workspace + L3 subpages across refreshes & project switches
  useEffect(() => {
    persistSkillRouteState({
      projectId: projects.selectedID,
      workspace,
      folderId: activeFolderID,
      activeSubpages: {
        ...activeSkillSubpages,
        literature: activeLiteratureTab,
      },
    });
  }, [
    projects.selectedID,
    workspace,
    activeFolderID,
    activeSkillSubpages,
    activeLiteratureTab,
  ]);

  // Listen to 3-Level Sidebar & cross-skill `illuminate:skill-route-navigate` events
  useEffect(() => {
    return subscribeSkillRouteNavigate((detail) => {
      const redirected = resolveLegacyRouteRedirect({
        skillId: detail.skillId,
        subpageId: detail.subpageId,
      });
      const resolvedSkillId = redirected.skillId ?? detail.skillId;
      const resolvedSubpageId = redirected.subpageId ?? detail.subpageId;

      if (
        resolvedSkillId === "design" ||
        resolvedSkillId === "separate" ||
        resolvedSkillId === "optimization"
      ) {
        setActiveSkillSubpages((prev) => ({
          ...prev,
          experiment: resolvedSkillId,
        }));
        setWorkspace("experiment");
        setActiveFolderID(undefined);
        setOpenDocument(undefined);
        return;
      }

      if (resolvedSkillId && resolvedSubpageId) {
        setActiveSkillSubpages((prev) =>
          prev[resolvedSkillId] === resolvedSubpageId
            ? prev
            : { ...prev, [resolvedSkillId]: resolvedSubpageId },
        );
      }

      if (resolvedSkillId === "literature") {
        if (
          resolvedSubpageId &&
          (LITERATURE_TAB_IDS as readonly string[]).includes(resolvedSubpageId)
        ) {
          setActiveLiteratureTab(resolvedSubpageId as LiteratureTabID);
        }
        setWorkspace("literature");
        setActiveFolderID(undefined);
        setOpenDocument(undefined);
        return;
      }

      if (resolvedSkillId === "preview") {
        if (detail.folderId) {
          setWorkspace("library");
          setActiveFolderID(detail.folderId);
        } else {
          setWorkspace(resolvePreviewSubpageToWorkspace(resolvedSubpageId));
          setActiveFolderID(undefined);
        }
        setOpenDocument(undefined);
        return;
      }

      const targetWorkspace = normalizeWorkspaceID(
        redirected.workspace,
        "research",
      );
      setWorkspace((current) =>
        current === targetWorkspace ? current : targetWorkspace,
      );
      if (!detail.folderId) {
        setActiveFolderID(undefined);
      }
    });
  }, []);

  useEffect(() => {
    const receiveContext = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          context?: ConversationContext;
          projectID?: string;
          conversationID?: string;
        }>
      ).detail;
      if (
        !detail?.context?.sourceID ||
        !detail.context.title ||
        ![
          "paper",
          "molecule",
          "data",
          "project",
          "knowledge",
          "spectrum",
          "drawing",
          "modeling",
          "wavefunction",
          "reaction",
          "hplc",
          "file",
          "terminal",
          "folder",
        ].includes(detail.context.kind)
      )
        return;
      void openResearchContext(
        detail.context,
        detail.projectID ?? projects.selectedID,
        detail.conversationID,
      );
    };
    window.addEventListener("illuminate:research-context", receiveContext);
    return () =>
      window.removeEventListener("illuminate:research-context", receiveContext);
  }, [openResearchContext, projects.selectedID]);

  useEffect(() => {
    const receiveDocument = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          namespace?: string;
          id?: string;
          projectID?: string;
          routed?: boolean;
        }>
      ).detail;
      if (detail?.routed || !detail?.namespace || !detail.id) return;
      const destination = workspaceForNamespace(detail.namespace);
      if (!destination || !WORKSPACE_IDS.includes(destination as WorkspaceID))
        return;
      navigateDocument(
        destination as WorkspaceID,
        detail.id,
        detail.namespace,
        detail.projectID,
      );
    };
    window.addEventListener(
      "illuminate:open-workspace-document",
      receiveDocument,
    );
    return () =>
      window.removeEventListener(
        "illuminate:open-workspace-document",
        receiveDocument,
      );
  }, [navigateDocument]);

  useEffect(() => {
    const handleTerminalOpenFolder = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          projectID?: string;
          cwd?: string;
        }>
      ).detail;
      if (
        detail?.projectID &&
        projects.projects.some(
          (project) => project.id === detail.projectID && !project.archivedAt,
        )
      ) {
        projects.select(detail.projectID);
      }
      navigate("terminal");
    };
    window.addEventListener(
      TERMINAL_OPEN_FOLDER_EVENT,
      handleTerminalOpenFolder,
    );
    return () =>
      window.removeEventListener(
        TERMINAL_OPEN_FOLDER_EVENT,
        handleTerminalOpenFolder,
      );
  }, [navigate, projects.projects, projects.select]);

  useEffect(() => {
    const handleLiteratureNavigate = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          tab?: LiteratureTabID;
          query?: string;
          doi?: string;
        }>
      ).detail;
      if (
        detail?.tab &&
        (LITERATURE_TAB_IDS as readonly string[]).includes(detail.tab)
      ) {
        setActiveLiteratureTab(detail.tab);
      }
      setWorkspace("literature");
      setActiveFolderID(undefined);
      setOpenDocument(undefined);
    };
    window.addEventListener(LITERATURE_NAV_EVENT, handleLiteratureNavigate);
    return () =>
      window.removeEventListener(
        LITERATURE_NAV_EVENT,
        handleLiteratureNavigate,
      );
  }, []);

  useEffect(() => {
    const handleProjectEditorRequest = (event: Event) => {
      const detail = (
        event as CustomEvent<ProjectEditorRequest | undefined>
      ).detail;
      if (detail?.kind === "create") {
        setCreateProjectNavigates(false);
        setProjectEditor({ kind: "create" });
      }
    };
    window.addEventListener(
      "illuminate:project-editor-request",
      handleProjectEditorRequest,
    );
    return () =>
      window.removeEventListener(
        "illuminate:project-editor-request",
        handleProjectEditorRequest,
      );
  }, []);

  const syncedInitialBlindReview = useRef(false);
  if (!syncedInitialBlindReview.current) {
    syncedInitialBlindReview.current = true;
    setBlindReviewState({
      enabled: Boolean(library.preferences.blindReviewMode),
      customTerms: library.preferences.blindReviewTerms,
    });
    if (typeof document !== "undefined") {
      document.documentElement.dataset.blindReview =
        library.preferences.blindReviewMode ? "true" : "false";
    }
  }

  useEffect(() => {
    const enabled = Boolean(library.preferences.blindReviewMode);
    setBlindReviewState({
      enabled,
      customTerms: library.preferences.blindReviewTerms,
    });
    document.documentElement.dataset.blindReview = enabled ? "true" : "false";
  }, [
    library.preferences.blindReviewMode,
    library.preferences.blindReviewTerms,
  ]);

  const toggleBlindReviewMode = useCallback(() => {
    if (loadState !== "ready") return;
    const currentPreferences = libraryState.libraryRef.current.preferences;
    const nextEnabled = !currentPreferences.blindReviewMode;
    const nextPreferences = {
      ...currentPreferences,
      blindReviewMode: nextEnabled,
    };
    setBlindReviewState({
      enabled: nextEnabled,
      customTerms: nextPreferences.blindReviewTerms,
    });
    document.documentElement.dataset.blindReview = nextEnabled
      ? "true"
      : "false";
    libraryState.commitLibrary(
      {
        ...libraryState.libraryRef.current,
        preferences: nextPreferences,
      },
      {
        kind: "success",
        message: nextEnabled
          ? "竞赛盲审脱敏模式已开启：本地用户名路径与敏感高校/姓名词条已自动隐藏。"
          : "竞赛盲审脱敏模式已关闭。",
      },
    );
    if (desktopAPI?.settings?.save) {
      libraryState.saveQueueRef.current = libraryState.saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          await desktopAPI.settings.save(nextPreferences);
        });
    }
  }, [desktopAPI, libraryState, loadState]);

  useEffect(() => {
    const root = document.documentElement;
    const appearance = library.preferences.appearance;
    if (appearance === "system") root.removeAttribute("data-theme");
    else root.dataset.theme = appearance;
  }, [library.preferences.appearance]);

  useEffect(() => {
    const narrowWindow = window.matchMedia("(max-width: 1180px)");
    const update = () => {
      setCompactNavigation(narrowWindow.matches);
      if (narrowWindow.matches) setAssistantOpen(false);
    };
    update();
    narrowWindow.addEventListener("change", update);
    return () => narrowWindow.removeEventListener("change", update);
  }, []);

  const visiblePapers = useMemo(
    () =>
      filterPapers(library.papers, {
        workspace,
        folderID: activeFolderID,
        query,
      }),
    [activeFolderID, library.papers, query, workspace],
  );

  useEffect(() => {
    if (workspace !== "library" && workspace !== "favorites") return;
    setSelectedPaperID((current) =>
      reconcilePaperSelection(visiblePapers, current),
    );
  }, [visiblePapers, workspace]);

  const selectedPaper = library.papers.find(
    (paper) => paper.id === selectedPaperID,
  );

  const activeFolder = library.folders.find(
    (folder) => folder.id === activeFolderID,
  );

  const getResearchSource = useCallback((): ConversationContext | undefined => {
    if (
      workspace === "skills" ||
      workspace === "research" ||
      workspace === "research-runs"
    )
      return undefined;
    if (workspace === "library" || workspace === "favorites") {
      const paper = visiblePapers.find((item) => item.id === selectedPaperID);
      if (paper)
        return { kind: "paper", sourceID: paper.id, title: paper.title };
      if (workspace === "library" && activeFolder)
        return {
          kind: "folder",
          sourceID: activeFolder.id,
          title: activeFolder.name,
        };
    }
    if (workspace === "concepts")
      return (
        activeResearchSource.current ?? {
          kind: "knowledge",
          sourceID: "library",
          title: "知识网络",
        }
      );
    if (workspace === "terminal")
      return {
        kind: "terminal",
        sourceID: "terminal",
        title: "终端",
        namespace: "terminal",
      };
    if (activeResearchSource.current) return activeResearchSource.current;
    if (workspace === "reaction" || workspace === "hplc") return undefined;
    return {
      kind: "project",
      sourceID: projects.selectedID,
      title: projects.selected?.name ?? "当前项目",
    };
  }, [
    workspace,
    visiblePapers,
    selectedPaperID,
    activeFolder,
    projects.selectedID,
    projects.selected?.name,
  ]);

  const dockActiveContext = useMemo<ConversationContext | undefined>(() => {
    if (workspace === "library" || workspace === "favorites") {
      const paper = visiblePapers.find((item) => item.id === selectedPaperID);
      if (paper)
        return { kind: "paper", sourceID: paper.id, title: paper.title };
      return undefined;
    }
    return workspaceContext;
  }, [workspace, visiblePapers, selectedPaperID, workspaceContext]);

  const newConversation = useCallback(async () => {
    try {
      const id = await research.create(
        projects.selectedID,
        getResearchSource(),
      );
      if (!research.selected && scratchDraft.trim()) {
        research.updateDraft(id, scratchDraft);
        setScratchDraft("");
      }
      navigate("research");
    } catch (cause) {
      setNotice({
        kind: "error",
        message: cause instanceof Error ? cause.message : "无法新建对话。",
      });
    }
  }, [
    research.create,
    research.selected,
    research.updateDraft,
    projects.selectedID,
    navigate,
    getResearchSource,
    scratchDraft,
  ]);

  const openResearchRun = useCallback(
    (id: string) => {
      setSelectedResearchRunID(id);
      navigate("research-runs");
    },
    [navigate],
  );

  const addSkillToConversation = useCallback(
    async (skill: ConversationSkill) => {
      try {
        const current =
          research.selected?.projectID === projects.selectedID
            ? research.selected
            : undefined;
        const id =
          current?.id ??
          (await research.create(projects.selectedID, getResearchSource()));
        research.updateDraft(
          id,
          skillDraft(skill, current?.draft ?? scratchDraft),
        );
        if (!current) setScratchDraft("");
        navigate("research");
      } catch (cause) {
        setNotice({
          kind: "error",
          message: cause instanceof Error ? cause.message : "无法加入技能。",
        });
      }
    },
    [
      research.selected,
      research.create,
      research.updateDraft,
      projects.selectedID,
      getResearchSource,
      navigate,
      scratchDraft,
    ],
  );

  const startResearchSkill = useCallback(
    async (topic?: string) => {
      try {
        const context =
          workspace === "research" &&
          research.selected?.projectID === projects.selectedID
            ? research.selected.context
            : getResearchSource();
        const id = await research.create(projects.selectedID, context);
        const command = researchSkill.command + " " + (topic?.trim() ?? "");
        research.updateDraft(id, command);
        navigate("research");
        if (topic?.trim()) await research.send(id, command);
        return true;
      } catch (cause) {
        setNotice({
          kind: "error",
          message: cause instanceof Error ? cause.message : "无法发起研究。",
        });
        return false;
      }
    },
    [
      workspace,
      research.selected,
      research.create,
      research.updateDraft,
      research.send,
      projects.selectedID,
      getResearchSource,
      navigate,
    ],
  );

  const openPaper = (paperID: string) => {
    setWorkspace("library");
    setActiveFolderID(undefined);
    setQuery("");
    setSelectedPaperID(paperID);
  };

  const paperWorkspace = workspace === "library" || workspace === "favorites";
  const location = useMemo<WorkspaceLocation>(
    () => ({
      workspace,
      projectID: projects.selectedID,
      folderID: paperWorkspace ? activeFolderID : undefined,
      paperID: paperWorkspace ? selectedPaperID : undefined,
      query: paperWorkspace ? query : undefined,
      conversationID:
        workspace === "research" ? research.selected?.id : undefined,
      researchRunID:
        workspace === "research-runs" ? selectedResearchRunID : undefined,
      projectOverview: workspace === "projects" ? projectOverview : undefined,
      document: openDocument,
    }),
    [
      workspace,
      projects.selectedID,
      paperWorkspace,
      activeFolderID,
      selectedPaperID,
      query,
      research.selected?.id,
      selectedResearchRunID,
      projectOverview,
      openDocument,
    ],
  );

  const workspaceHistory = useWorkspaceHistory(
    location,
    loadState === "ready" && projects.ready && research.ready,
    (destination) => {
      const available = projects.projects.some(
        (project) =>
          project.id === destination.projectID && !project.archivedAt,
      );
      if (available) projects.select(destination.projectID);
      setWorkspace(destination.workspace);
      setActiveFolderID(destination.folderID);
      setQuery(destination.query ?? "");
      if (
        destination.workspace === "library" ||
        destination.workspace === "favorites"
      )
        setSelectedPaperID(destination.paperID);
      if (destination.workspace === "projects")
        setProjectOverview(destination.projectOverview ?? false);
      if (destination.workspace === "research-runs")
        setSelectedResearchRunID(destination.researchRunID);
      if (destination.workspace === "research") {
        const conversation = research.conversations.find(
          (item) => item.id === destination.conversationID,
        );
        research.select(available ? conversation?.id : undefined);
      }
      setOpenDocument(
        available && destination.document
          ? { ...destination.document, token: ++openDocumentToken.current }
          : undefined,
      );
    },
  );

  const workspaceChrome = useMemo<WorkspaceModuleChromeProps>(
    () => ({
      projects,
      projectID: projects.selectedID,
      onCreateProject: () => {
        setCreateProjectNavigates(false);
        setProjectEditor({ kind: "create" });
      },
      onOpenProjectWorkspace: (id) => selectProjectWorkspace(id),
    }),
    [projects, selectProjectWorkspace],
  );

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest(".terminal-viewport")) ||
        document.querySelector("dialog[open]")
      )
        return;
      if (event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          workspaceHistory.back();
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          workspaceHistory.forward();
        }
        return;
      }
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)
        return;
      const key = event.key.toLowerCase();
      if (key === "o") {
        event.preventDefault();
        void importPDFs();
      } else if (key === "n") {
        event.preventDefault();
        if (projects.ready && research.ready) void newConversation();
      } else if (event.key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (event.key === "\\") {
        event.preventDefault();
        setAssistantOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [
    importPDFs,
    projects.ready,
    research.ready,
    newConversation,
    workspaceHistory,
  ]);

  if (loadState === "error") {
    return (
      <BootState
        kind="error"
        title="无法打开资料库"
        message={loadError}
        onRetry={() => void loadDesktopLibrary()}
        onRevealDataFolder={() => void revealRecoveryDataFolder()}
        onRecoverIndex={() => void recoverLibraryIndex()}
        recoveryAction={recoveryAction}
        actionError={recoveryError}
      />
    );
  }

  if (loadState === "loading") {
    return (
      <BootState
        kind="loading"
        title="正在打开 illuminate"
        message="正在读取本地资料库…"
      />
    );
  }

  const listTitle = activeFolder
    ? activeFolder.name
    : workspace === "favorites"
      ? "个人收藏"
      : workspace === "concepts"
        ? "概念来源"
        : workspace === "research"
          ? "研究记录"
          : workspace === "molecules"
            ? "分子项目"
            : "全部论文";
  const favoriteLabel = selectedPaper?.isFavorite ? "取消收藏" : "加入收藏";
  const assistantLabel = assistantOpen ? "收起 AI 助手" : "展开 AI 助手";

  const workspaceActions =
    workspace !== "research" ? (
      <>
        {paperWorkspace && selectedPaper && (
          <button
            className="icon-button"
            type="button"
            data-active={selectedPaper.isFavorite}
            aria-label={favoriteLabel}
            title={favoriteLabel}
            onClick={() => toggleFavorite(selectedPaper.id)}
          >
            <Icon name="star" size={16} filled={selectedPaper.isFavorite} />
          </button>
        )}
        <button
          className="icon-button"
          type="button"
          data-active={assistantOpen}
          aria-expanded={assistantOpen}
          aria-label={assistantLabel}
          title={assistantLabel + "（Ctrl+\\）"}
          onClick={() => setAssistantOpen((value) => !value)}
        >
          <Icon name="panel" size={16} />
        </button>
      </>
    ) : undefined;

  return (
    <div className="app-root">
      <WindowToolbar
        compact={compactNavigation}
        actions={workspaceActions}
        blindReviewMode={Boolean(library.preferences.blindReviewMode)}
        onToggleBlindReview={toggleBlindReviewMode}
        canGoBack={workspaceHistory.canGoBack}
        canGoForward={workspaceHistory.canGoForward}
        onToggleNavigation={() => setCompactNavigation((value) => !value)}
        onBack={workspaceHistory.back}
        onForward={workspaceHistory.forward}
        onShowMenu={
          desktopAPI?.app.showMenu
            ? (request) => {
                void desktopAPI.app
                  .showMenu?.(request)
                  .catch((error: unknown) =>
                    setNotice({
                      kind: "error",
                      message:
                        error instanceof Error
                          ? error.message
                          : "无法打开应用菜单。",
                    }),
                  );
              }
            : undefined
        }
      />
      <div
        className="illuminate-shell"
        data-workspace={paperWorkspace ? "papers" : "wide"}
        data-dock={workspace !== "research" ? "present" : "none"}
        data-page={workspace}
        data-navigation={compactNavigation ? "compact" : "expanded"}
        data-assistant={assistantOpen ? "open" : "closed"}
      >
        <Sidebar
          workspace={workspace}
          compact={compactNavigation}
          activeFolderID={activeFolderID}
          folders={library.folders}
          isPreview={isPreview}
          projects={projects.projects}
          selectedProjectID={projects.selectedID}
          projectOverview={projectOverview}
          projectsReady={projects.ready && research.ready && !projects.error}
          conversations={research.conversations}
          selectedConversationID={research.selectedID}
          busyConversationID={research.busyConversationID}
          activeLiteratureTab={activeLiteratureTab}
          activeSkillSubpages={activeSkillSubpages}
          onSelectLiteratureTab={handleSelectLiteratureTab}
          onNavigate={navigate}
          onSelectProject={(projectID) => selectProjectWorkspace(projectID)}
          onCreateProject={() => {
            setCreateProjectNavigates(true);
            setProjectEditor({ kind: "create" });
          }}
          onEditProject={(project) =>
            setProjectEditor({ kind: "rename", project })
          }
          onExpandCompact={() => setCompactNavigation(false)}
          onOpenSettings={() => setSettingsOpen(true)}
          onCreateFolder={() => editFolder()}
          onEditFolder={editFolder}
          onNewConversation={() => void newConversation()}
          onSelectConversation={(id) => {
            research.select(id);
            const conversation = research.conversations.find(
              (record) => record.id === id,
            );
            if (conversation) projects.select(conversation.projectID);
            navigate("research");
          }}
          onEditConversation={(conversation) =>
            setConversationEditor({ kind: "rename", conversation })
          }
        />
        {paperWorkspace && (
          <PaperList
            title={listTitle}
            papers={visiblePapers}
            query={query}
            selectedPaperID={selectedPaperID}
            onQueryChange={setQuery}
            onSelectPaper={setSelectedPaperID}
            onToggleFavorite={toggleFavorite}
            onImport={() => void importPDFs()}
            onDropPDFs={handleDropPDFs}
            folders={library.folders}
            onMovePaper={(paperID, folderID) =>
              editPaper(paperID, (paper) => ({ ...paper, folderID }))
            }
            onRenamePaper={renamePaper}
            onRemovePaper={removePaper}
          />
        )}
        <WorkspaceResearchSource.Provider value={reportWorkspaceSource}>
          <Workspace
            workspace={workspace}
            papers={library.papers}
            folders={library.folders}
            selectedPaper={selectedPaper}
            desktopAvailable={!isPreview}
            ai={desktopAPI?.ai}
            literature={desktopAPI?.literature}
            literatureTab={activeLiteratureTab}
            onLiteratureTabChange={setActiveLiteratureTab}
            experimentSubpage={
              (EXPERIMENT_SUBPAGE_IDS as readonly string[]).includes(
                activeSkillSubpages.experiment ?? "",
              )
                ? (activeSkillSubpages.experiment as ExperimentSubpageID)
                : "overview"
            }
            onExperimentSubpageChange={(sub) =>
              setActiveSkillSubpages((prev) => ({ ...prev, experiment: sub }))
            }
            spectrumSubpage={
              (SPECTRUM_SUBPAGE_IDS as readonly string[]).includes(
                activeSkillSubpages.spectrum ?? "",
              )
                ? (activeSkillSubpages.spectrum as SpectrumSubpageID)
                : "overview"
            }
            onSpectrumSubpageChange={(sub) =>
              setActiveSkillSubpages((prev) => ({ ...prev, spectrum: sub }))
            }
            onNavigateSkillWorkspace={(nextWs, subId) => {
              const normalized = normalizeWorkspaceID(nextWs, "experiment");
              if (normalized === "spectroscopy" && subId) {
                setActiveSkillSubpages((prev) => ({ ...prev, spectrum: subId }));
              } else if (normalized === "experiment" && subId) {
                setActiveSkillSubpages((prev) => ({
                  ...prev,
                  experiment: subId,
                }));
              } else if (
                normalized === "literature" &&
                subId &&
                (LITERATURE_TAB_IDS as readonly string[]).includes(subId)
              ) {
                setActiveLiteratureTab(subId as LiteratureTabID);
              }
              navigate(normalized);
            }}
            hplc={desktopAPI?.hplc}
            citations={desktopAPI?.citations}
            terminal={desktopAPI?.terminal}
            preferences={library.preferences}
            projectID={projects.selectedID}
            chrome={workspaceChrome}
            literatureHeaderSlot={
              workspace === "library" && activeFolder ? (
                <PreviewFolderHeader
                  folder={activeFolder}
                  papers={library.papers}
                  projects={projects}
                  onCreateKnowledgeNetwork={() => navigate("concepts")}
                  onNavigate={navigate}
                  onOpenProject={(id) => selectProjectWorkspace(id)}
                  onEditFolder={(folder) => editFolder(folder.id)}
                  onImportPDFs={() => void importPDFs()}
                />
              ) : undefined
            }
            requestedBatchID={
              openDocument?.namespace === "hplc" ? openDocument.id : undefined
            }
            openDocument={openDocument}
            generatingConcepts={task?.kind === "concepts"}
            conceptGenerationProgress={conceptGenerationProgress}
            onReturnToChat={() => navigate("research")}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenReaction={() => {
              setActiveSkillSubpages((prev) => ({
                ...prev,
                experiment: "overview",
              }));
              navigate("experiment");
            }}
            slots={{
              ...slots,
              skills:
                slots?.skills ??
                (() => (
                  <SkillsWorkspace
                    ready={research.ready && projects.ready && !projects.error}
                    onUse={(skill) => void addSkillToConversation(skill)}
                    onOpen={(skill) => {
                      const context =
                        research.selected?.projectID === projects.selectedID
                          ? research.selected.context
                          : undefined;
                      try {
                        openSkill(skill, projects.selectedID, context);
                      } catch (error) {
                        setNotice({
                          kind: "error",
                          message:
                            error instanceof Error
                              ? error.message
                              : "无法打开工作区。",
                        });
                      }
                    }}
                  />
                )),
              reaction:
                slots?.reaction ??
                (() => (
                  <ReactionWorkspace
                    desktop={desktopAPI}
                    papers={library.papers}
                    preferences={library.preferences}
                    onSettings={() => setSettingsOpen(true)}
                    onOpenPaper={openPaper}
                    onOpenHplc={() => navigate("hplc")}
                    onResearchSkill={() => void startResearchSkill()}
                    requestedProjectID={
                      openDocument?.namespace === "reaction"
                        ? openDocument.id
                        : undefined
                    }
                  />
                )),
              researchRuns:
                slots?.researchRuns ??
                (() => (
                  <ResearchModuleWorkspace
                    {...workspaceChrome}
                    conversations={research.conversations}
                    selectedRunID={selectedResearchRunID}
                    activeRunID={research.busyResearchRunID}
                    canStart={
                      projects.ready && research.ready && !projects.error
                    }
                    onSelect={setSelectedResearchRunID}
                    onStart={() => void startResearchSkill()}
                    onReactionProjects={() => navigate("reaction")}
                    onConversation={(id, projectID) => {
                      research.select(id);
                      projects.select(projectID);
                      navigate("research");
                    }}
                    onStop={() => void research.stop()}
                  />
                )),
              research:
                slots?.research ??
                (() => (
                  <ResearchAssistantWorkspace
                    controller={research}
                    projects={projects}
                    papers={library.papers}
                    preferences={library.preferences}
                    reports={library.research}
                    reactionAPI={desktopAPI?.reaction}
                    hplcAPI={desktopAPI?.hplc}
                    externalBusy={!!task}
                    desktopAvailable={!!desktopAPI}
                    newDraft={scratchDraft}
                    onNewDraft={setScratchDraft}
                    onResearch={startResearchSkill}
                    onOpenResearchRun={openResearchRun}
                    onRemoveReport={removeResearch}
                    onNavigate={navigateDocument}
                    onOpenSkill={openSkill}
                    onOpenSkills={() => navigate("skills")}
                    onOpenSettings={() => setSettingsOpen(true)}
                  />
                )),
              projects:
                slots?.projects ??
                (() => (
                  <ProjectWorkspaceModule
                    controller={projects}
                    folders={library.folders}
                    papers={library.papers}
                    showAll={projectOverview}
                    onShowProject={() => setProjectOverview(false)}
                    onShowAll={() => setProjectOverview(true)}
                    onNavigate={navigate}
                    onEditProject={(request) => {
                      if (request.kind === "create") {
                        setCreateProjectNavigates(true);
                      }
                      setProjectEditor(request);
                    }}
                    onOpenAsset={openAsset}
                    onOpenPaper={openPaper}
                    onResearch={(context, projectID) =>
                      void openResearchContext(context, projectID)
                    }
                  />
                )),
            }}
            onImport={() => void importPDFs()}
            onDropPDFs={handleDropPDFs}
            onPageChange={savePage}
            onToggleBookmark={toggleBookmark}
            onOpenPaper={openPaper}
            onSelectPaper={setSelectedPaperID}
            onOpenInPreview={(paperID, folderID) => {
              void handleOpenInPreview(paperID, folderID);
            }}
            onOpenInLiterature={handleOpenInLiterature}
            onGenerateConcepts={
              !research.busy && (!task || task.kind === "concepts")
                ? generateConcepts
                : undefined
            }
            onCancelConceptGeneration={
              task?.kind === "concepts"
                ? () => {
                    void cancelTask();
                  }
                : undefined
            }
          />
        </WorkspaceResearchSource.Provider>
        {workspace !== "research" && (
          <WorkspaceAIDock
            workspace={workspace}
            activeFolderID={activeFolderID}
            activeFolderName={activeFolder?.name}
            open={assistantOpen}
            onToggle={() => setAssistantOpen((value) => !value)}
            controller={research}
            projects={projects}
            papers={library.papers}
            folders={library.folders}
            preferences={library.preferences}
            activeContext={dockActiveContext}
            hplcAPI={desktopAPI?.hplc}
            reactionAPI={desktopAPI?.reaction}
            externalBusy={!!task}
            desktopAvailable={!!desktopAPI}
            onNavigate={navigateDocument}
            onExpandToMainChat={(conversationID) => {
              if (conversationID) {
                research.select(conversationID);
                navigate("research");
              } else {
                void newConversation();
              }
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenSkills={() => navigate("skills")}
            onOpenSkill={openSkill}
            onOpenResearchRun={openResearchRun}
            paperAssistant={
              paperWorkspace ? (
                <AssistantPane
                  paper={selectedPaper}
                  streaming={
                    chatProgress?.paperID === selectedPaper?.id
                      ? chatProgress
                      : undefined
                  }
                  open={true}
                  sending={
                    task?.kind === "chat" && task.paperID === selectedPaper?.id
                  }
                  analyzing={
                    task?.kind === "analysis" &&
                    task.paperID === selectedPaper?.id
                  }
                  busy={!!task || research.busy}
                  desktopAvailable={!!desktopAPI}
                  onToggle={() => setAssistantOpen((value) => !value)}
                  onSaveNotes={saveNotes}
                  onSendQuestion={sendQuestion}
                  onAnalyze={analyzeSelectedPaper}
                  onRunTool={runPaperTool}
                />
              ) : undefined
            }
          />
        )}
      </div>

      <StatusRegion notice={notice} onDismiss={() => setNotice(undefined)} />
      {task && (
        <div className="active-operation" role="status">
          <span className="operation-spinner" aria-hidden="true" />
          <span>{task.title}</span>
          <button type="button" onClick={() => void cancelTask()}>
            停止
          </button>
        </div>
      )}
      {research.busy &&
        workspace !== "research" &&
        (workspace !== "research-runs" || !research.busyResearchRunID) && (
          <div className="active-operation" role="status">
            <span className="operation-spinner" aria-hidden="true" />
            <span>{research.status || "研究助手正在回复"}</span>
            <button
              type="button"
              onClick={() => {
                if (research.busyResearchRunID) {
                  openResearchRun(research.busyResearchRunID);
                  return;
                }
                if (research.busyConversationID)
                  research.select(research.busyConversationID);
                navigate("research");
              }}
            >
              {research.busyResearchRunID ? "查看研究过程" : "回到对话"}
            </button>
            <button type="button" onClick={() => void research.stop()}>
              停止
            </button>
          </div>
        )}
      {libraryDialog && (
        <LibraryDialog request={libraryDialog} onClose={closeLibraryDialog} />
      )}
      {projectEditor &&
        (projectEditor.kind === "create" ? (
          <CreateProjectDialog
            key="create"
            request={projectEditor}
            controller={projects}
            folders={library.folders}
            onCreated={(created) => {
              projects.select(created.id);
              if (createProjectNavigates || workspace === "projects") {
                setProjectOverview(false);
                setWorkspace("projects");
              }
            }}
            onClose={() => setProjectEditor(undefined)}
          />
        ) : (
          <ProjectEditorDialog
            key={projectEditor.kind + projectEditor.project.id}
            request={projectEditor}
            controller={projects}
            folders={library.folders}
            onClose={() => setProjectEditor(undefined)}
          />
        ))}
      {conversationEditor && (
        <ConversationEditor
          key={conversationEditor.kind + conversationEditor.conversation.id}
          request={conversationEditor}
          controller={research}
          onClose={() => setConversationEditor(undefined)}
        />
      )}

      <input
        ref={previewInputRef}
        className="sr-only"
        type="file"
        accept="application/pdf,.pdf"
        multiple
        tabIndex={-1}
        onChange={(event) => {
          handlePreviewFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />

      {settingsOpen && (
        <SettingsDialog
          preferences={library.preferences}
          paperCount={library.papers.length}
          appVersion={appVersion}
          isPreview={isPreview}
          onClose={() => setSettingsOpen(false)}
          isDataPreview={isDataPreview}
          onReadCredential={readCredential}
          onRevealDataFolder={revealDataFolder}
          onSave={saveSettings}
        />
      )}
    </div>
  );
}

function BootState({
  kind,
  title,
  message,
  onRetry,
  onRevealDataFolder,
  onRecoverIndex,
  recoveryAction,
  actionError,
}: {
  kind: "loading" | "error";
  title: string;
  message: string;
  onRetry?: () => void;
  onRevealDataFolder?: () => void;
  onRecoverIndex?: () => void;
  recoveryAction?: "recover" | "reveal";
  actionError?: string;
}) {
  return (
    <main
      className="boot-state"
      data-kind={kind}
      aria-busy={Boolean(recoveryAction) || kind === "loading"}
    >
      <img
        className="illuminate-logo"
        src={BRAND_ASSET}
        alt=""
        width="76"
        height="76"
      />
      <h1>{title}</h1>
      <p>{message}</p>
      {(onRetry || onRevealDataFolder || onRecoverIndex) && (
        <div className="boot-actions">
          {onRetry && (
            <button
              className="button primary-button"
              onClick={onRetry}
              disabled={Boolean(recoveryAction)}
              type="button"
            >
              重试
            </button>
          )}
          {onRevealDataFolder && (
            <button
              className="button"
              onClick={onRevealDataFolder}
              disabled={Boolean(recoveryAction)}
              type="button"
            >
              {recoveryAction === "reveal" ? "正在打开…" : "打开资料目录"}
            </button>
          )}
          {onRecoverIndex && (
            <button
              className="button"
              onClick={onRecoverIndex}
              disabled={Boolean(recoveryAction)}
              type="button"
            >
              {recoveryAction === "recover" ? "处理中…" : "备份索引并新建"}
            </button>
          )}
        </div>
      )}
      {onRecoverIndex && (
        <p className="boot-recovery-note">
          新建前会先备份旧索引；附件和项目保留。
        </p>
      )}
      {actionError && (
        <p className="boot-action-error" role="alert">
          {actionError}
        </p>
      )}
    </main>
  );
}
