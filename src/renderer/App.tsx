import {DeepDesk} from "./deepResearch/desk";
import {useWorkspaceTabs} from "./app/WorkspaceTabs";
import {PersonalTools} from "./personal/PersonalTools";
import {tools as builtinTools} from "./components/toolCatalog";
import { useSourceTrail } from "./reading/trace";
import { pdfFingerprint } from "./reading/sources";
import { ReadingProvider } from "./reading/ReadingContext";
import { roomEvent, type ReadingRequest } from "./reading/roomRoute";
import { projectPapers } from "./desk/evidence";
import { TaskCenter } from "./desk/DeskPanel";
import { requestPage } from "./desk/evidence";
import { globalShortcut, setSavedBindings } from "./app/shortcuts";
import { PanelButtons, ShelfContext, ToolShelf, useEdgePanels } from "./components/EdgePanels";
import { hasUpdate } from "../shared/softwareUpdate";
import { useSoftwareUpdate } from "./components/SoftwareUpdate";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { setBlindReviewState } from "../shared/anonymize";
import { APP_NAME } from "../shared/brand";
import {
  LITERATURE_TAB_IDS,
  type LiteratureTabID,
} from "../shared/literature/types";
import {
  ILLUMINATE_OPEN_PAPER_AT_PAGE_EVENT,
  ILLUMINATE_PAPER_LOOKUP_NAV_EVENT,
  type OpenPaperAtPageDetail,
} from "../shared/literature/pdfEvents";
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
import { contextWindow } from "../core/agents/runtime/context";
import { ContextWindow } from "./ai/ContextWindow";
import { useLibraryCommands } from "./app/useLibraryCommands";
import { usePaperTasks } from "./app/usePaperTasks";
import {
  useWorkspaceHistory,
  type WorkspaceLocation,
} from "./app/useWorkspaceHistory";
import { scopedAIClient } from "./ai/scopedClient";
import { AssistantPane } from "./components/AssistantPane";
import { BrandMark } from "./components/BrandMark";
import { LaunchMaterials } from "./components/LaunchIcon";
import { Icon } from "./components/Icon";
import { LibraryDialog } from "./components/LibraryDialog";
import {
  filterPapers,
  mergeImportedPapers,
  normalizeWorkspaceID,
  reconcilePaperSelection,
  WORKSPACE_IDS,
  WORKSPACE_TITLES,
  type WorkspaceID,
} from "./components/libraryState";
import { PaperList } from "./components/PaperList";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { ChatProject, RailDivider } from "./components/DesktopRail";
import { useGlassMotion } from "./app/useGlassMotion";
import { SplashTransition } from "./components/SplashTransition";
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
import { WorkspaceProjectBar, type WorkspaceModuleChromeProps } from "./modules/shared/WorkspaceProjectBar";
import {
  readSelection,
  requestKnowledgeNetworkSelection,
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
import { useFileReview } from "./research/WorkspaceFolder";
import { StudyWorkspace } from "./research/StudyWorkspace";
import { ExperimentGuide } from "./research/ExperimentGuide";
import { QuickFind } from "./components/QuickFind";
import { ConversationCurve } from "./hplc/ConversationCurve";
import { FileResult } from "./research/FileResult";
import { WorkspaceResearchSource } from "./research/workspaceSource";

const DeepResearchWorkspace=lazy(()=>import("./deepResearch/DeepResearchWorkspace"));
const ReadingDesk = lazy(() => import("./reading/ReadingDesk"));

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

const narrowRail = "(max-width: 1180px)";
function railPreference(narrow:boolean) {
  const value=readSelection(narrow?"rail-narrow":"rail-wide");
  return value===undefined?narrow:value==="compact";
}

function asLiteratureTab(tab: LiteratureTabID | "lookup"): LiteratureTabID {
  return tab as LiteratureTabID;
}

function isSupportedLiteratureTab(
  value: string | null | undefined,
): value is LiteratureTabID {
  return Boolean(
    value &&
      ((LITERATURE_TAB_IDS as readonly string[]).includes(value) ||
        value === "lookup"),
  );
}

function normalizeAppWorkspace(
  value: string | null | undefined,
  fallback: WorkspaceID = "research",
): WorkspaceID {
  const trimmed = value?.trim().toLowerCase().replace(/^\/+/, "");
  if (trimmed === "lookup" || trimmed === "literature/lookup") {
    return "literature";
  }
  return normalizeWorkspaceID(value, fallback);
}

export default function App({ slots }: AppProps) {
  useGlassMotion();
  const isDataPreview =
    new URLSearchParams(window.location.search).get("dataPreview") === "1";
  const [workspace, setWorkspace] = useState<WorkspaceID>(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("workspace");
    const requestedSkill = params.get("skill");
    if (requested === "research" && !requestedSkill) return "research";
    if (requested || requestedSkill) {
      const redirected = resolveLegacyRouteRedirect({
        workspace: requested,
        skillId: requestedSkill,
      });
      return normalizeAppWorkspace(redirected.workspace, "research");
    }
    // Cold launches start in the conversation. A reload preserves the page being debugged or read.
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type !== "reload") return "research";
    const restored = restoreSkillRouteState();
    const value =
      restored?.workspace ?? readSelection("active-workspace", "research");
    if (readSelection("conversation-layout") !== "1") return "research";
    return normalizeAppWorkspace(value, "research");
  });
  const [activeSkillSubpages, setActiveSkillSubpages] = useState<
    Record<string, string>
  >(() => {
    const restored = restoreSkillRouteState();
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("workspace");
    const requestedSkill = params.get("skill");
    const requestedSubpage = params.get("subpage");
    const base: Record<string, string> = {
      experiment: "overview",
      spectrum: "overview",
      ...(restored?.activeSubpages ?? {}),
    };
    if (requested === "hplc") {
      base.spectrum = "hplc-analysis";
    } else if (
      requested?.toLowerCase() === "lookup" ||
      requestedSkill?.toLowerCase().replace(/^\/+/, "") === "lookup"
    ) {
      base.literature = requestedSubpage ?? "lookup";
    } else if (requested || requestedSkill || requestedSubpage) {
      const redirected = resolveLegacyRouteRedirect({
        workspace: requested,
        skillId: requestedSkill,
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
      const requestedWorkspace = params.get("workspace");
      const requestedSkill = params.get("skill");
      const isLookupParam =
        requestedWorkspace?.toLowerCase() === "lookup" ||
        requestedSkill?.toLowerCase().replace(/^\/+/, "") === "lookup";
      const redirected =
        requestedWorkspace || requestedSkill
          ? resolveLegacyRouteRedirect({
              workspace: requestedWorkspace,
              skillId: requestedSkill,
              subpageId: params.get("subpage"),
            })
          : undefined;
      const requestedTab =
        params.get("literatureTab") ??
        (isLookupParam ? params.get("subpage") ?? "lookup" : null) ??
        (redirected?.skillId === "literature" ? redirected.subpageId : null) ??
        (requestedSkill === "literature" ? params.get("subpage") : null) ??
        restoreSkillRouteState()?.activeSubpages?.literature;
      return isSupportedLiteratureTab(requestedTab)
        ? requestedTab
        : "search";
    });
  const [activeFolderID, setActiveFolderID] = useState<string>();
  const [selectedPaperID, setSelectedPaperID] = useState<string>();
  const [query, setQuery] = useState("");
  const [room,setRoom]=useState<ReadingRequest>();
  const [roomVisited,setRoomVisited]=useState(false);
  const [compactNavigation, setCompactNavigation] = useState(
    () => railPreference(window.matchMedia(narrowRail).matches),
  );
  const toggleRail = useCallback(() => {
    writeSelection(window.matchMedia(narrowRail).matches?"rail-narrow":"rail-wide",compactNavigation?"expanded":"compact");
    setCompactNavigation(!compactNavigation);
  },[compactNavigation]);
  const [settingsOpen, setSettingsOpen] = useState<boolean | "models" | "campus" | "extensions" | "updates">(false);
  const openUpdates=useCallback(()=>setSettingsOpen("updates"),[]);
  const updates=useSoftwareUpdate(openUpdates);
  useEffect(()=>{
    const campusSettings=()=>setSettingsOpen("campus");
    window.addEventListener("illuminate:campus-settings",campusSettings);
    return ()=>window.removeEventListener("illuminate:campus-settings",campusSettings);
  },[]);
  const [quickFind, setQuickFind] = useState(false);
  const [fullTools,setFullTools] = useState(false);
  const [splashReplay, setSplashReplay] = useState(0);
  const [selectedResearchRunID, setSelectedResearchRunID] = useState<string>();
  const [resultThread, setResultThread] = useState<{
    id:string; projectID:string; page:WorkspaceID; token:number; sourceID?:string;
    openedAt?:number; curveID?:string;
  }>();
  const [scratchDraft, setScratchDraft] = useState("");
  const [notice, setNotice] = useState<AppNotice>();
  const [projectEditor, setProjectEditor] = useState<ProjectEditorRequest>();
  const [createProjectNavigates, setCreateProjectNavigates] = useState(false);
  const [projectOverview, setProjectOverview] = useState(false);
  const [conversationEditor, setConversationEditor] = useState<{
    kind: "rename" | "move" | "archive";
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
  const panels = useEdgePanels(workspace, projects.selectedID);
  const {docked, paperPage:paperWorkspace, hasShelf, activate, dismiss} = panels;
  const {left:panel,assistant:assistantOpen}=panels.layout;
  const bothSides = Boolean(panel && assistantOpen);
  const railCompact = !docked && compactNavigation;
  useEffect(()=>{
    if(settingsOpen || quickFind || room) dismiss();
  },[dismiss,settingsOpen,quickFind,room]);

  // Imported papers change the selection without clearing the current search.
  const selectImportedPaper = useCallback(
    (paperID: string | undefined, folderID?: string) => {
      dismiss();
      setWorkspace("library");
      setActiveFolderID(folderID);
      setSelectedPaperID(paperID);
    },
    [dismiss],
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
      dismiss();
      setResultThread(undefined);
      setWorkspace(nextWorkspace);
      setActiveFolderID(folderID);
      setQuery("");
      setOpenDocument(undefined);
      activeResearchSource.current = undefined;
      setWorkspaceContext(undefined);
    },
    [dismiss],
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
      dismiss();
      setWorkspace("library");
      setActiveFolderID(resolvedFolderID);
      setQuery("");
      setOpenDocument(undefined);
      if (paperID) setSelectedPaperID(paperID);
    },
    [dismiss, libraryState.libraryRef, loadDesktopLibrary],
  );

  const syncLiteratureTab = useCallback((tab: LiteratureTabID) => {
    setActiveLiteratureTab(tab);
    setActiveSkillSubpages((prev) =>
      prev.literature === tab ? prev : { ...prev, literature: tab },
    );
  }, []);

  const handleSelectLiteratureTab = useCallback(
    (tab: LiteratureTabID) => {
      syncLiteratureTab(tab);
      navigate("literature");
    },
    [navigate, syncLiteratureTab],
  );

  const handleOpenInLiterature = useCallback(
    (doiOrTitle: string) => {
      const trimmed = doiOrTitle.trim();
      syncLiteratureTab("search");
      navigate("literature");
      if (!trimmed || typeof window === "undefined") return;
      const detail = { tab: "search" as LiteratureTabID, query: trimmed };
      window.dispatchEvent(new CustomEvent(LITERATURE_NAV_EVENT, { detail }));
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent(LITERATURE_NAV_EVENT, { detail }));
      }, 40);
    },
    [navigate, syncLiteratureTab],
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
              : skill.workspace === "literature" ||
                  (skill.workspace as string) === "lookup"
                ? "literature"
                : skill.id;
          setActiveSkillSubpages((prev) => ({
            ...prev,
            [targetKey]: skill.defaultSubpage!,
          }));
          if (
            targetKey === "literature" &&
            isSupportedLiteratureTab(skill.defaultSubpage)
          ) {
            setActiveLiteratureTab(skill.defaultSubpage);
          }
          dispatchSkillRouteNavigate({
            skillId: targetKey,
            subpageId: skill.defaultSubpage,
          });
        } else if ((skill.workspace as string) === "lookup") {
          syncLiteratureTab(asLiteratureTab("lookup"));
        }
        if (skill.workspace === "projects") setProjectOverview(false);
        navigate(normalizeAppWorkspace(skill.workspace, "research"));
      }
    },
    [
      navigate,
      navigateDocument,
      projects.projects,
      projects.select,
      syncLiteratureTab,
    ],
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

  const deepContext=useRef<Pick<ReturnType<typeof useResearchConversations>,"desk">|undefined>(undefined);
  const currentProjects=useRef(projects.projects);
  currentProjects.current=projects.projects;
  const [deepDesk]=useState(()=>new DeepDesk(()=>({
    api:window.illuminate??desktopAPI,
    papers:id=>deepContext.current!.desk.papers(id),
    allowed:id=>currentProjects.current.some(p=>p.id===id&&!p.archivedAt),
    controls:id=>deepContext.current!.desk.load(id),
  })));
  const fileReview = useFileReview();
  const research: ReturnType<typeof useResearchConversations> = useResearchConversations({
    // Task requests have their own validated desk-UUID in IPC, including cancellation.
    // The paper client serializes interactive calls and would conflate independent workers.
    backgroundAPI: window.illuminate ?? desktopAPI,
    onDeepResearch:async(id,topic)=>{
      await deepDesk.open(id,topic);
      projects.select(id);navigate("deepresearch");
    },
    reviewChange: fileReview.request,
    projects,
    papers: library.papers,
    folders: library.folders,
    onCreateFolder: createLiteratureFolder,
    reports: library.research,
    preferences: library.preferences,
    api: researchAPI,
    externalBusy: !!task,
    onNavigate: (page,id,namespace,projectID,threadID)=>openChatResult(page,id,namespace,projectID,threadID),
    onOpenSkill: openSkill,
  });

  deepContext.current=research;
  useEffect(()=>{deepDesk.stopUnavailable();},[deepDesk,projects.projects]);
  const projectReading=useMemo(()=>room ? projectPapers(projects.selectedID,projects.selected?.paperFolderIDs??[],
    library.papers,research.conversations,projects.selected?.linkedPaperIDs) : [],[room,projects.selectedID,projects.selected?.paperFolderIDs,projects.selected?.linkedPaperIDs,library.papers,research.conversations]);
  useEffect(()=>{
    const open=(event:Event)=>{
      const detail=(event as CustomEvent<ReadingRequest>).detail;
      if (!detail || !projects.projects.some(p=>p.id===detail.projectID&&!p.archivedAt))return;
      if (projects.selectedID!==detail.projectID)projects.select(detail.projectID);
      setRoomVisited(true);
      setRoom(detail);
    };
    window.addEventListener(roomEvent,open);
    return ()=>window.removeEventListener(roomEvent,open);
  },[projects.projects,projects.selectedID,projects.select]);
  const managePapers=()=>{
    setRoomVisited(true);
    setRoom({projectID:projects.selectedID, ...(!roomVisited ? {shelf:workspace==="favorites"?"favorite":"all", folderID:activeFolderID} : {})});
  };

  const projectDesktop=useMemo(()=>desktopAPI?{...desktopAPI,hplc:research.hplc}:undefined,[desktopAPI,research.hplc]);

  // Opening an output is an explicit handoff. Keep its originating thread rather
  // than selecting another conversation that happens to use the same data.
  function openChatResult(next: WorkspaceID, id?: string, namespace?: string,
    projectID = projects.selectedID, threadID = research.selectedID): void {
    const thread = research.conversations.find(c=>c.id===threadID && c.projectID===projectID);
    const isLookupPage = (next as string) === "lookup";
    const page =
      next === "hplc"
        ? "spectroscopy"
        : isLookupPage
          ? "literature"
          : next;
    const readingCitation=page==="library"&&namespace==="study-source";
    if (!projects.projects.some(p=>p.id===projectID && !p.archivedAt)) {
      setNotice({kind:"error",message:"无法打开已归档项目的结果。"});
      return;
    }
    if (thread && page !== "research") {
      research.select(thread.id);
      setFullTools(false);
      setResultThread({id:thread.id, projectID, page, sourceID:readingCitation?undefined:id, token:++openDocumentToken.current,
        openedAt:Date.now(),curveID:namespace?.startsWith("curve:") ? namespace.slice(6):undefined});
      // Keep the originating thread attached without covering the result.
      dismiss();
    }
    if (page === "literature") {
      const nextLitTab = isLookupPage
        ? asLiteratureTab("lookup")
        : isSupportedLiteratureTab(namespace)
          ? namespace
          : "search";
      syncLiteratureTab(nextLitTab);
    }
    if (namespace?.startsWith("curve:")) namespace="hplc";
    if (page === "experiment" && namespace && (EXPERIMENT_SUBPAGE_IDS as readonly string[]).includes(namespace))
      setActiveSkillSubpages(current=>({...current,experiment:namespace}));
    if (namespace==="spectroscopy")
      setActiveSkillSubpages(current=>({...current,spectrum:"data-import"}));
    if (next === "hplc" || namespace==="hplc")
      setActiveSkillSubpages(current=>({...current, spectrum:"hplc-analysis"}));
    navigateDocument(page,id,readingCitation?undefined:namespace,projectID);
  }
  const studyThread = openDocument?.namespace==="study" && openDocument.projectID === projects.selectedID
    ? research.conversations.find(c=>c.projectID===openDocument.projectID && c.messages.some(m=>m.id===openDocument.id&&(!m.sourceProjectID||m.sourceProjectID===c.projectID)))
    : undefined;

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
      dismiss();
      const rawSkill = detail.skillId.trim().toLowerCase().replace(/^\/+/, "");
      const isDirectLookup =
        rawSkill === "lookup" || rawSkill === "literature/lookup";
      const redirected = resolveLegacyRouteRedirect({
        skillId: detail.skillId,
        subpageId: detail.subpageId,
      });
      const resolvedSkillId = isDirectLookup
        ? "literature"
        : (redirected.skillId ?? detail.skillId);
      const resolvedSubpageId = isDirectLookup
        ? (detail.subpageId ?? "lookup")
        : (redirected.subpageId ?? detail.subpageId);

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
        if (isSupportedLiteratureTab(resolvedSubpageId)) {
          setActiveLiteratureTab(resolvedSubpageId);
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

      const targetWorkspace = normalizeAppWorkspace(
        redirected.workspace,
        "research",
      );
      if (
        targetWorkspace === "literature" &&
        isSupportedLiteratureTab(resolvedSubpageId)
      ) {
        setActiveLiteratureTab(resolvedSubpageId);
      }
      setWorkspace((current) =>
        current === targetWorkspace ? current : targetWorkspace,
      );
      if (!detail.folderId) {
        setActiveFolderID(undefined);
      }
    });
  }, [dismiss]);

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
        event as CustomEvent<
          | {
              tab?: LiteratureTabID | "lookup";
              query?: string;
              doi?: string;
            }
          | undefined
        >
      ).detail;
      dismiss();
      if (isSupportedLiteratureTab(detail?.tab)) {
        syncLiteratureTab(detail.tab);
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
  }, [dismiss, syncLiteratureTab]);

  useEffect(() => {
    const handlePaperLookupNavigate = () => {
      dismiss();
      syncLiteratureTab(asLiteratureTab("lookup"));
      setWorkspace("literature");
      setActiveFolderID(undefined);
      setOpenDocument(undefined);
    };
    window.addEventListener(
      ILLUMINATE_PAPER_LOOKUP_NAV_EVENT,
      handlePaperLookupNavigate,
    );
    return () =>
      window.removeEventListener(
        ILLUMINATE_PAPER_LOOKUP_NAV_EVENT,
        handlePaperLookupNavigate,
      );
  }, [dismiss, syncLiteratureTab]);

  useEffect(() => {
    const handleOpenPaperAtPage = (event: Event) => {
      const detail = (
        event as CustomEvent<OpenPaperAtPageDetail | undefined>
      ).detail;
      if (!detail?.paperId) return;
      if (
        typeof detail.pageNumber === "number" &&
        Number.isInteger(detail.pageNumber) &&
        detail.pageNumber >= 1
      ) {
        requestPage(
          detail.paperId,
          detail.pageNumber,
          detail.searchQuery?.trim() || undefined,
        );
      }
      void handleOpenInPreview(detail.paperId, detail.folderId);
    };
    window.addEventListener(
      ILLUMINATE_OPEN_PAPER_AT_PAGE_EVENT,
      handleOpenPaperAtPage,
    );
    return () =>
      window.removeEventListener(
        ILLUMINATE_OPEN_PAPER_AT_PAGE_EVENT,
        handleOpenPaperAtPage,
      );
  }, [handleOpenInPreview]);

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
          ? "盲审脱敏已开启。仅在支持的界面隐藏敏感信息。"
          : "盲审脱敏已关闭。",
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

  useLayoutEffect(() => {
    const root = document.documentElement;
    const appearance = library.preferences.appearance;
    if (appearance === "system") root.removeAttribute("data-theme");
    else root.dataset.theme = appearance;
  }, [library.preferences.appearance]);

  useEffect(() => {
    const narrowWindow = window.matchMedia(narrowRail);
    const update = () => {
      setCompactNavigation(railPreference(narrowWindow.matches));
    };
    update();
    narrowWindow.addEventListener("change", update);
    return () => narrowWindow.removeEventListener("change", update);
  }, []);

  // Searching a docked list must not replace the document or the assistant's source.
  const visiblePapers = useMemo(
    () => filterPapers(library.papers,{workspace,folderID:activeFolderID,query:""}),
    [activeFolderID,library.papers,workspace],
  );
  const shelfPapers = useMemo(
    () => query.trim()?filterPapers(visiblePapers,{workspace,query}):visiblePapers,
    [visiblePapers,workspace,query],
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

  const newConversation = useCallback(async (projectID = projects.selectedID) => {
    try {
      const id = await research.create(projectID);
      projects.select(projectID);
      if (!research.selected && scratchDraft.trim() && projectID === projects.selectedID) {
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
    projects.select,
    navigate,
    scratchDraft,
  ]);

  const openResearchRun = useCallback(
    (id: string) => {
      setSelectedResearchRunID(id);
      const thread = research.conversations.find(c=>c.projectID===projects.selectedID && c.messages.some(m=>m.id===id));
      if (thread) {
        navigate("research-runs");
        setResultThread({id:thread.id,projectID:thread.projectID,page:"research-runs",token:++openDocumentToken.current});
        return;
      }
      navigate("research-runs");
    },
    [navigate,projects.selectedID,research.conversations],
  );

  function openToolPage(skill: ConversationSkill, context?: ConversationContext) {
    try {
      if (skill.id === "research") {
        // Bind the history page and its dock in the same navigation step, even
        // when a project only has a single run and no history selector.
        const runs = research.conversations
          .filter(thread => thread.projectID === projects.selectedID)
          .flatMap(thread => thread.messages.filter(message => message.researchRun));
        const run = runs.find(message => message.id === research.busyResearchRunID)
          ?? runs.find(message => message.id === selectedResearchRunID)
          ?? runs.sort((a, b) => b.createdAt - a.createdAt)[0];
        if (run) {
          openResearchRun(run.id);
          return;
        }
      }
      openSkill(skill, projects.selectedID, context);
    } catch (error) {
      setNotice({ kind: "error", message: error instanceof Error ? error.message : "无法打开工作区。" });
    }
  }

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

  const openPaper = useCallback(
    (paperID: string) => {
      if (
        paperID &&
        !libraryState.libraryRef.current.papers.some(
          (item) => item.id === paperID,
        )
      ) {
        void handleOpenInPreview(paperID);
        return;
      }
      dismiss();
      setWorkspace("library");
      setActiveFolderID(undefined);
      setQuery("");
      setOpenDocument(undefined);
      setSelectedPaperID(paperID);
    },
    [dismiss, handleOpenInPreview, libraryState.libraryRef],
  );

  const trace=useSourceTrail(projects.selectedID,workspace==="library"?selectedPaperID:undefined,library.papers,openPaper,room);
  const location = useMemo<WorkspaceLocation>(
    () => ({
      workspace,
      projectID: projects.selectedID,
      folderID: paperWorkspace ? activeFolderID : undefined,
      paperID: paperWorkspace ? selectedPaperID : undefined,
      query: paperWorkspace ? query : undefined,
      conversationID: workspace === "research" ? research.selected?.id :
        resultThread?.page===workspace && resultThread.projectID===projects.selectedID ? resultThread.id : undefined,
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
      resultThread,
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
      dismiss();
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
      if(available && destination.workspace!=="research" && destination.conversationID) {
        setResultThread({id:destination.conversationID,page:destination.workspace,projectID:destination.projectID,
          sourceID:destination.document?.id ?? destination.paperID,token:++openDocumentToken.current});
      } else setResultThread(undefined);
      setOpenDocument(
        available && destination.document
          ? { ...destination.document, token: ++openDocumentToken.current }
          : undefined,
      );
    },
  );

  const tabReady=loadState==="ready"&&projects.ready&&research.ready;
  const workTabs=useWorkspaceTabs(location,tabReady,workspaceHistory.restore,
    workspace==="research"?research.selected?.title??"新对话":paperWorkspace?selectedPaper?.title??"":workspace==="projects"?projects.selected?.name??"":"",
    to=>(!to.document||to.document.projectID===to.projectID)&&
       (!to.paperID||library.papers.some(p=>p.id===to.paperID))&&
       (!to.conversationID||research.conversations.some(c=>c.id===to.conversationID&&!c.archivedAt&&c.projectID===to.projectID)));
  const showWindowProject = workspace !== "research" && workspace !== "projects" && workspace !== "skills";
  const workspaceChrome = useMemo<WorkspaceModuleChromeProps>(
    () => ({
      projects,
      projectID: projects.selectedID,
      hideProjectBar: true,
      onCreateProject: () => {
        setCreateProjectNavigates(false);
        setProjectEditor({ kind: "create" });
      },
      onOpenProjectWorkspace: (id) => selectProjectWorkspace(id),
    }),
    [projects, selectProjectWorkspace],
  );

  useEffect(() => {
    setSavedBindings(library.preferences); // Includes workspace and terminal bindings.
    const handleShortcut = (event:KeyboardEvent) => {
      const action=globalShortcut(event);
      if(!action || (action==="shelf"&&!hasShelf) || (action==="assistant"&&!docked))return;
      event.preventDefault();
      switch(action){
        case "newChat": if(projects.ready && research.ready)void newConversation(); break;
        case "search": setQuickFind(true);break;
        case "settings":setSettingsOpen(true);break;
        case "navigation":if(docked)activate("navigation",true);else toggleRail();break;
        case "shelf":activate("shelf",true);break;
        case "assistant":activate("assistant",true);break;
        case "importPDF":void importPDFs();break;
        case "back":workspaceHistory.back();break;
        case "forward":workspaceHistory.forward();break;
        case "nextWorkspace":workTabs.cycle(1);break;
        case "prevWorkspace":workTabs.cycle(-1);break;
        default:void window.illuminate?.app.view?.(action);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [
    library.preferences,
    importPDFs,
    projects.ready,
    research.ready,
    newConversation,
    workspaceHistory,workTabs,
    hasShelf, docked, activate, toggleRail,
  ]);

  // The library may load before IndexedDB has restored projects and threads.
  // Do not accept a document or tool selection against an empty project list.
  // Index errors still reach the existing recovery UI.
  const pendingIndex = !projects.ready || (!projects.error && !research.ready);
  const bootState = loadState === "ready" && pendingIndex ? "loading" : loadState;
  const splash = (
    <SplashTransition key={splashReplay} kind={bootState} replay={splashReplay > 0} />
  );
  if (bootState !== "ready") {
    return (
      <div className="app-root">
        {splash}
        {loadState === "error" ? (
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
        ) : (
          <BootState kind="loading" title={`正在打开 ${APP_NAME}`} message="正在读取本地资料库…" />
        )}
      </div>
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
  const currentOutput = resultThread?.page===workspace && resultThread.projectID===projects.selectedID
    ? research.conversations.find(c=>c.id===resultThread.id) : undefined;
  const canFocusOutput = currentOutput && (["analysis","spectroscopy","hplc","molecules","modeling","wavefunction","drawing"].includes(workspace) ||
    (workspace==="experiment" && !!openDocument && ["design","separate","optimization"].includes(openDocument.namespace)));
  const curveMessage=workspace==="spectroscopy" && openDocument?.namespace==="hplc" ?
    currentOutput?.messages.findLast(m=>m.hplcBatchResult?.batchID===openDocument.id && m.hplcBatchResult.spec &&
      (m.id===resultThread?.curveID || m.createdAt>(resultThread?.openedAt ?? Infinity))) : undefined;
  const expandNav = () => {if(railCompact)toggleRail();};
  const selectTool = (skill: ConversationSkill) => {
    dismiss();
    if (skill.workspace || skill.id === "settings") openToolPage(skill);
    else void addSkillToConversation(skill);
  };
  const visitThread = (id:string) => {
    const thread=research.conversations.find(c=>c.id===id);
    if(!thread) return;
    research.select(id);
    projects.select(thread.projectID);
    navigate("research");
  };

  const workspaceActions =
    workspace !== "research" ? (
      <>
        {currentOutput && workspace!=="research-runs" && (
          <button type="button" className="window-return" title="返回原对话" aria-label="返回原对话" onClick={()=>visitThread(currentOutput.id)}>
            <Icon name="chat" size={15}/><span>返回对话</span>
          </button>
        )}
        {canFocusOutput && (
          <button type="button" className="window-detail" title={fullTools ? "专注结果" : "展开专业工具"}
            aria-label="完整工具" aria-pressed={fullTools} onClick={()=>setFullTools(value=>!value)}>
            <Icon name="grid" size={14}/><span>{fullTools ? "专注结果" : "完整工具"}</span>
          </button>
        )}
        {paperWorkspace && <button type="button" className="window-detail" aria-label="整理与对照" title="整理与对照"
          onClick={managePapers}><Icon name="grid" size={16}/></button>}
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
      </>
    ) : undefined;

  return (
    <PersonalTools projectID={projects.selectedID} owner={research} ai={desktopAPI?.ai}
      source={getResearchSource} onChat={()=>{dismiss();navigate("research");}}
      notify={(message,failed)=>setNotice({kind:failed?"error":"success",message})}
      onBuiltin={id=>{
        if(id==="reading")return managePapers();
        const entry=builtinTools.find(t=>t.id===id);
        if(entry)selectTool(entry.skill);
      }}>
    <div className="app-root">
      {splash}
      {fileReview.dialog}
      <LaunchMaterials />
      <WindowToolbar
        compact={railCompact}
        panelControls={docked&&<PanelButtons panels={panels} side="left" hasUpdate={!!updates.state&&hasUpdate(updates.state)}/>}
        assistantControl={docked&&<PanelButtons panels={panels} side="right"/>}
        project={workspace==="research" ? <ChatProject projects={projects.projects}
          id={research.selected?.projectID??projects.selectedID}
          choose={id=>{if(research.selected)void newConversation(id);else projects.select(id);}}
          open={()=>selectProjectWorkspace(research.selected?.projectID??projects.selectedID)} /> : showWindowProject && (
          <WorkspaceProjectBar title={WORKSPACE_TITLES[workspace]} {...workspaceChrome} />
        )}
        actions={workspaceActions}
        blindReviewMode={Boolean(library.preferences.blindReviewMode)}
        onToggleBlindReview={toggleBlindReviewMode}
        canGoBack={workspaceHistory.canGoBack}
        canGoForward={workspaceHistory.canGoForward}
        onToggleNavigation={docked ? undefined : toggleRail}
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
        data-page={workspace}
        data-docked={docked || undefined}
        data-left={panel}
        data-navigation={railCompact ? "compact" : "expanded"}
        data-result={currentOutput ? "true" : undefined}
        data-focus={canFocusOutput && !fullTools ? "result" : undefined}
        data-assistant={assistantOpen ? "open" : "closed"}
      >
        {docked&&!paperWorkspace&&<ToolShelf panels={panels}/>}
        <Sidebar
          docked={docked}
          visible={!docked || panel==="navigation"}
          onDismiss={dismiss}
          onClose={()=>panels.close("navigation")}
          desk={research.desk}
          updateState={updates.state}
          onOpenUpdates={openUpdates}
          workspace={workspace}
          compact={railCompact}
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
          onExpandCompact={expandNav}
          onQuickFind={() => setQuickFind(true)}
          onTool={selectTool}
          onOpenSettings={() => setSettingsOpen(true)}
          onCreateFolder={() => editFolder()}
          onEditFolder={editFolder}
          onNewConversation={id => void newConversation(id)}
          onSelectConversation={visitThread}
          onEditConversation={(conversation, kind) =>
            setConversationEditor({ kind, conversation })
          }
        />
        <RailDivider compact={railCompact} docked={docked} both={bothSides} visible={!docked||panel==="navigation"}/>
        {hasShelf && <RailDivider compact={false} docked both={bothSides} visible={panel==="shelf"} shelf/>}
        {paperWorkspace && (
          <PaperList
            visible={panel==="shelf"}
            onClose={()=>panels.close("shelf")}
            onManage={managePapers}
            title={listTitle}
            papers={shelfPapers}
            query={query}
            selectedPaperID={selectedPaperID}
            onQueryChange={setQuery}
            onSelectPaper={id=>{setSelectedPaperID(id);panels.close("shelf",false);}}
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
        <ShelfContext.Provider value={docked ? panels.slot : null}>
        <ReadingProvider state={libraryState} navigation={trace.navigation}
          clipProject={!projects.selected?.archivedAt?projects.selected?.id:undefined}>
        <ContextWindow.Provider value={contextWindow(library.preferences)}>
        <WorkspaceResearchSource.Provider value={reportWorkspaceSource}>
          <ConversationCurve.Provider value={curveMessage?.hplcBatchResult?.spec ? {
            batchID:curveMessage.hplcBatchResult.batchID, messageID:curveMessage.id, spec:curveMessage.hplcBatchResult.spec,
          }:undefined}>
          <Workspace
            tabStrip={workTabs.bar}
            workspace={workspace}
            onCalculationSource={async (link,signal,mode)=>{
              signal.throwIfAborted();
              const project=projects.selectedID;
              if(link.type==="paper"){
                const paper=research.desk.papers(project).find(p=>p.id===link.paperID);
                if(!paper||paper.pageCount!==link.pageCount||link.page<1||link.page>paper.pageCount||
                   (paper.doi??"").toLowerCase()!==(link.doi??"").toLowerCase())
                  throw Error("来源论文已变化或不在当前项目。已保留当时的数值快照。");
                if(mode==="check")return;
                if(link.fingerprint&&desktopAPI?.pdf){
                  const digest=await desktopAPI.pdf.read(paper.id).then(pdfFingerprint).catch(()=>undefined);
                  signal.throwIfAborted();
                  if(!digest)throw Error("来源 PDF 暂时无法读取，已保留原数值。");
                  if(digest!==link.fingerprint)setNotice({kind:"error",message:"PDF 与提取时的版本不同，可能增加了标注。请核对原页，计算页数据保持不变。"});
                }
                requestPage(paper.id,link.page);
                openPaper(paper.id);
              }else{
                const batch=await research.hplc?.get(link.batchID).catch(()=>undefined);
                signal.throwIfAborted();
                if(!batch||batch.revision!==link.revision||!batch.analysis.results.some(r=>r.id===link.resultID&&r.sample===link.sample))
                  throw Error("色谱批次已变化或无法访问，请在原批次核对。计算页保留了当时的副本。");
                if(mode==="check")return;
                openChatResult("spectroscopy",batch.id,"hplc",project);
              }
            }}
            papers={library.papers}
            folders={library.folders}
            selectedPaper={selectedPaper}
            desktopAvailable={!isPreview}
            ai={desktopAPI?.ai}
            literature={desktopAPI?.literature}
            literatureTab={activeLiteratureTab}
            onLiteratureTabChange={syncLiteratureTab}
            experimentGuide={<ExperimentGuide key={projects.selectedID} projectID={projects.selectedID}
              controller={research} openThread={visitThread} toolbarThreadID={currentOutput?.id}
              onPaper={(id,thread)=>openChatResult("library",id,undefined,projects.selectedID,thread)}
              onDownloads={(tab,thread)=>openChatResult("literature",undefined,"search",projects.selectedID,thread)}
              onBind={id=>{
                research.select(id);
                setResultThread({id,projectID:projects.selectedID,page:"experiment",token:++openDocumentToken.current});
              }}/>}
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
              const trimmedWs = nextWs.trim().toLowerCase().replace(/^\/+/, "");
              const effectiveSubId =
                trimmedWs === "lookup" || trimmedWs === "literature/lookup"
                  ? (subId ?? "lookup")
                  : subId;
              const normalized = normalizeAppWorkspace(nextWs, "experiment");
              if (normalized === "spectroscopy" && effectiveSubId) {
                setActiveSkillSubpages((prev) => ({
                  ...prev,
                  spectrum: effectiveSubId,
                }));
              } else if (normalized === "experiment" && effectiveSubId) {
                setActiveSkillSubpages((prev) => ({
                  ...prev,
                  experiment: effectiveSubId,
                }));
              } else if (
                normalized === "literature" &&
                isSupportedLiteratureTab(effectiveSubId)
              ) {
                syncLiteratureTab(effectiveSubId);
              }
              navigate(normalized);
            }}
            hplc={research.hplc}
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
              deepResearch:slots?.deepResearch??(()=>(
                <DeepResearchWorkspace key={projects.selectedID} desk={deepDesk} projectID={projects.selectedID}
                  papers={research.desk.papers(projects.selectedID)}
                  document={openDocument?.namespace==="deep-research"&&openDocument.projectID===projects.selectedID?openDocument:undefined}
                  onSettings={()=>setSettingsOpen(true)}
                  onPaper={(id,page,quote)=>{if(page)requestPage(id,page,quote);openPaper(id);}}/>
              )),
              skills:
                slots?.skills ??
                (() => (
                  <SkillsWorkspace
                    desk={research.desk} projectID={projects.selectedID}
                    ready={research.ready && projects.ready && !projects.error}
                    onUse={(skill) => void addSkillToConversation(skill)}
                    onOpen={skill => openToolPage(skill,
                      research.selected?.projectID === projects.selectedID ? research.selected.context : undefined)}
                  />
                )),
              reaction:
                slots?.reaction ??
                (() => (
                  <ReactionWorkspace
                    desktop={projectDesktop}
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
                (() => openDocument?.namespace==="file-preview" && openDocument.projectID===projects.selectedID ? (
                  <FileResult key={openDocument.id} id={openDocument.id} projectID={projects.selectedID}
                    onReturn={()=>navigate("research")} />
                ) : openDocument?.namespace==="study" ? (
                  <StudyWorkspace thread={studyThread} controller={research} messageID={openDocument.id}
                    onReturn={()=>{research.select(studyThread?.id);navigate("research");}}
                    onPaper={id=>openChatResult("library",id,undefined,projects.selectedID,studyThread?.id)}
                    onDownloads={tab=>openChatResult("literature",undefined,"search",projects.selectedID,studyThread?.id)}
                    onContinue={text=>{
                      if (!studyThread || studyThread.draft) return;
                      research.updateDraft(studyThread.id,text);
                      activate("assistant",true,true);
                      setResultThread({id:studyThread.id, projectID:studyThread.projectID,page:"research-runs",token:++openDocumentToken.current});
                    }} />
                ) : (
                  <ResearchModuleWorkspace
                    {...workspaceChrome}
                    conversations={research.conversations.filter(thread => thread.projectID === projects.selectedID)}
                    selectedRunID={selectedResearchRunID}
                    activeRunID={research.busyResearchRunID}
                    canStart={
                      projects.ready && research.ready && !projects.error
                    }
                    onSelect={openResearchRun}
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
                    hplcAPI={research.hplc}
                    externalBusy={!!task}
                    desktopAvailable={!!desktopAPI}
                    newDraft={scratchDraft}
                    onNewDraft={setScratchDraft}
                    onResearch={startResearchSkill}
                    onOpenResearchRun={openResearchRun}
                    onRemoveReport={removeResearch}
                    onNavigate={openChatResult}
                    onOpenSkill={openSkill}
                    onOpenSkills={() => navigate("skills")}
                    onOpenSettings={() => setSettingsOpen("models")}
                  />
                )),
              projects:
                slots?.projects ??
                (() => (
                  <ProjectWorkspaceModule
                    research={research}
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
            onSaveNotes={saveNotes}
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
          </ConversationCurve.Provider>
        </WorkspaceResearchSource.Provider>
        </ContextWindow.Provider>
        </ReadingProvider>
        </ShelfContext.Provider>
        {workspace !== "research" && (
          <WorkspaceAIDock
            workspace={workspace}
            continuation={resultThread?.page===workspace && resultThread.projectID===projects.selectedID ? resultThread : undefined}
            activeFolderID={activeFolderID}
            both={bothSides}
            activeFolderName={activeFolder?.name}
            open={assistantOpen}
            onToggle={()=>panels.close("assistant")}
            onReturn={()=>activate("assistant",false,true)}
            controller={research}
            projects={projects}
            papers={library.papers}
            folders={library.folders}
            preferences={library.preferences}
            activeContext={dockActiveContext}
            hplcAPI={research.hplc}
            reactionAPI={desktopAPI?.reaction}
            externalBusy={!!task}
            desktopAvailable={!!desktopAPI}
            onNavigate={openChatResult}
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
                  voiceKey={library.preferences.voiceKey}
                  voiceEngine={library.preferences.voiceEngine}
                  paper={selectedPaper}
                  streaming={
                    chatProgress?.paperID === selectedPaper?.id
                      ? chatProgress
                      : undefined
                  }
                  open={assistantOpen}
                  sending={
                    task?.kind === "chat" && task.paperID === selectedPaper?.id
                  }
                  analyzing={
                    task?.kind === "analysis" &&
                    task.paperID === selectedPaper?.id
                  }
                  busy={!!task || research.busy}
                  desktopAvailable={!!desktopAPI}
                  onToggle={()=>panels.close("assistant")}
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

      {roomVisited&&<Suspense fallback={null}><ReadingDesk key={projects.selectedID}
        projectName={projects.selected?.name??"当前项目"} library={libraryState} projectPapers={projectReading} controller={research}
        request={room?.projectID===projects.selectedID?room:undefined}
        onClose={()=>setRoom(undefined)}
        onOpen={trace.visit}
        onLink={research.linkReading}
        onAssociate={async(ids,link)=>{
          if(!room||room.readOnly||room.projectID!==projects.selectedID)throw Error("项目已切换，请重新打开文献工作台。");
          const valid=new Set(libraryState.libraryRef.current.papers.map(p=>p.id));
          if(!ids.length||ids.some(id=>!valid.has(id)))throw Error("选中的文献已变化，请重新选择。");
          await projects.updatePaperLinks(room.projectID,ids,link);
        }}
        onGraph={ids=>{
          requestKnowledgeNetworkSelection({paperIDs:ids,mode:"concepts",autoAnalyze:false});
          navigate("concepts");
        }}
        onImport={()=>void importPDFs()}/>
      </Suspense>}
      <TaskCenter controller={research} preferences={library.preferences} onThread={visitThread}
          onBatch={(id,project)=>openChatResult("hplc",id,"hplc",project)}
          onPaper={(id,page,quote)=>{requestPage(id,page,quote);openPaper(id);}}/>
        <StatusRegion notice={notice} onDismiss={() => setNotice(undefined)} />
      {quickFind && <QuickFind commands={[
          {title:"新对话",icon:"chat-add",pick:()=>void newConversation()},
          {title:"论文查阅台 (/lookup)",icon:"spark",pick:()=>{setActiveLiteratureTab(asLiteratureTab("lookup"));setActiveSkillSubpages(prev=>({...prev,literature:"lookup"}));navigate("literature");}},
          {title:"项目工作台",icon:"folder",pick:()=>selectProjectWorkspace(projects.selectedID)},
          {title:"运行记录",icon:"history",pick:()=>research.desk.open(projects.selectedID,"runtime")},
          {title:"打开任务中心",icon:"tasks",pick:()=>research.desk.open(projects.selectedID)},
          {title:"工作流与定时检索",icon:"history",pick:()=>research.desk.open(projects.selectedID,"flows")},
          {title:"工具扩展与 MCP 服务",icon:"grid",pick:()=>setSettingsOpen("extensions")},
          {title:"管理项目记忆",icon:"note",pick:()=>research.desk.open(projects.selectedID,"memory")},
          {title:"导入 PDF",icon:"import",pick:()=>void importPDFs()},
          {title:"切换盲审脱敏",icon:"shield",pick:toggleBlindReviewMode},
          {title:"检查软件更新",icon:"refresh",pick:openUpdates}
        ]} threads={research.conversations} projects={projects.projects}
        papers={library.papers} projectID={projects.selectedID} onPaper={openPaper}
        onThread={visitThread} onProject={selectProjectWorkspace}
        onTool={selectTool} close={() => setQuickFind(false)} />}
      {task && (
        <div className="active-operation" role="status">
          <BrandMark variant="status-pill" message={task.title} />
          <button type="button" onClick={() => void cancelTask()}>
            停止
          </button>
        </div>
      )}
      {research.busy &&
        workspace !== "research" &&
        !(assistantOpen && currentOutput?.id===research.busyConversationID) &&
        (workspace !== "research-runs" || !research.busyResearchRunID) && (
          <div className="active-operation" role="status">
            <BrandMark variant="status-pill" message={research.status || "正在回复…"} />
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
          projects={projects}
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
          project={projects.selected?.archivedAt?undefined:projects.selected}
          updates={updates}
          initialTab={typeof settingsOpen==="string"?settingsOpen:"general"}
          onReplaySplash={() => setSplashReplay((run) => run + 1)}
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
    </PersonalTools>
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
      <BrandMark size={64} />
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
