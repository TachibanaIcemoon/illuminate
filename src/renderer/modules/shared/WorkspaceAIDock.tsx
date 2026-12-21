import {ResearchMarkdown} from "../../literature/ArticleLink";
import {createPortal} from "react-dom";
import {useAssistantWindow} from "./useAssistantWindow";
import {usePersonalMode} from "../../personal/context";
import {panelLimit} from "../../components/panelLayout";
import {ReadingLaunch} from "../../reading/ReadingLaunch";
import {StudyReply} from "../../research/StudyReply";
import {BatchOffer} from "../../research/BatchOffer";
import {ConversationContextButton,MessageActions} from "../../desk/ChatActions";
import { shortcutMatches } from "../../app/shortcuts";
import { VoiceInput } from "../../components/VoiceInput";
import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { APP_NAME } from "../../../shared/brand";
import { CITATION_NAMESPACE } from "../../../shared/citations";
import type { HplcAPI } from "../../../shared/hplc/ipc";
import type { HplcBatchSummary } from "../../../shared/hplc/types";
import {
  configurationFor,
  type Paper,
  type PaperFolder,
  type Preferences,
} from "../../../shared/models";
import type { ReactionAPI } from "../../../shared/reaction/ipc";
import type { ReactionProjectSummary } from "../../../shared/reaction/project";
import { BrandMark } from "../../components/BrandMark";
import { Icon } from "../../components/Icon";
import type { WorkspaceID } from "../../components/libraryState";
import { MarkdownText } from "../../components/MarkdownText";
import { useChatFiles } from "../../research/ChatAttachments";
import type { ConversationFiles } from "../../research/chatFiles";
import { namespaceTitle, type ProjectAssetSummary } from "../../projects/types";
import type { ProjectController } from "../../projects/useProjects";
import {
  findConversationSkill,
  isLocalSkillInvocation,
  parseConversationSkill,
  searchConversationSkills,
  skillDraft,
  type ConversationSkill,
} from "../../research/conversationSkills";
import { MovedHistory, StudyCard } from "../../research/StudyCard";
import { WorkspaceFolder } from "../../research/WorkspaceFolder";
import { isToolMarkup } from "../../ai/researchToolCalls";
import { OutputCards } from "../../research/OutputCards";
import { HplcConversationCard } from "../../research/HplcConversationCard";
import { resolveHplcClient } from "../../research/hplcTools";
import {
  openContextSource,
  ToolActivityView,
} from "../../research/ResearchAssistantWorkspace";
import { researchRunLabels } from "../../research/researchSkill";
import {
  contextKey,
  contextKindTitle,
  type ConversationContext,
  type ResearchAgentMode,
  type ResearchConversation,
  type ResearchMessage,
} from "../../research/types";
import type { ResearchController } from "../../research/useResearchConversations";
import { listProjectAssets } from "../../workbench/persistence";
import { moduleMetaForWorkspace } from "../registry";
import { dispatchSkillRouteNavigate } from "../../../core/routing";
import "./workspace-ai-dock.css";

export const MIN_AI_DOCK_WIDTH = 300;
export const MAX_AI_DOCK_WIDTH = 660;
export const DEFAULT_AI_DOCK_WIDTH = 370;
export const COLLAPSED_AI_DOCK_WIDTH = 0;
const DOCK_WIDTH_STORAGE_KEY = "illuminate:ai-dock-width";

export type WorkspaceAIDockMode = "chat" | "paper";

export function clampAIDockWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AI_DOCK_WIDTH;
  return Math.min(MAX_AI_DOCK_WIDTH, Math.max(MIN_AI_DOCK_WIDTH, Math.round(value)));
}

export function readPersistedAIDockWidth(fallback = DEFAULT_AI_DOCK_WIDTH): number {
  if (typeof window === "undefined") return clampAIDockWidth(fallback);
  try {
    const raw = window.localStorage.getItem(DOCK_WIDTH_STORAGE_KEY);
    if (!raw) return clampAIDockWidth(fallback);
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampAIDockWidth(parsed) : clampAIDockWidth(fallback);
  } catch {
    return clampAIDockWidth(fallback);
  }
}

function writePersistedAIDockWidth(width: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DOCK_WIDTH_STORAGE_KEY, String(clampAIDockWidth(width)));
  } catch {
    /* Ignore storage quota errors */
  }
}

export function defaultDockContextForWorkspace(options: {
  workspace: WorkspaceID;
  projectID: string;
  projectName: string;
  activeContext?: ConversationContext;
  activeFolderID?: string;
  activeFolderName?: string;
}): ConversationContext {
  const {
    workspace,
    projectID,
    projectName,
    activeContext,
    activeFolderID,
    activeFolderName,
  } = options;
  if (activeContext) return activeContext;
  if (workspace === "terminal") {
    return {
      kind: "terminal",
      sourceID: "terminal",
      title: "终端",
      namespace: "terminal",
    };
  }
  if (workspace === "concepts") {
    return {
      kind: "knowledge",
      sourceID: "library",
      title: "知识网络",
    };
  }
  if (workspace === "library" && activeFolderID) {
    return {
      kind: "folder",
      sourceID: activeFolderID,
      title: activeFolderName ?? "文献文件夹",
    };
  }
  return {
    kind: "project",
    sourceID: projectID,
    title: projectName,
  };
}

const assetKinds: Record<string, ConversationContext["kind"]> = {
  [CITATION_NAMESPACE]: "knowledge",
  analysis: "data",
  calculator: "calculator",
  spectroscopy: "spectrum",
  drawing: "drawing",
  modeling: "modeling",
  "reactio-draw": "drawing",
  wavefunction: "wavefunction",
  molecules: "molecule",
  hplc: "hplc",
  files: "file",
  notes: "file",
};

export interface WorkspaceAIDockProps {
  workspace: WorkspaceID;
  continuation?: { id:string; token:number; sourceID?:string };
  activeFolderID?: string;
  activeFolderName?: string;
  open: boolean;
  onReturn?:()=>void;
  onToggle: () => void;
  controller: ResearchController;
  projects: ProjectController;
  papers: readonly Paper[];
  folders?: readonly PaperFolder[];
  preferences: Preferences;
  activeContext?: ConversationContext;
  hplcAPI?: Partial<HplcAPI>;
  reactionAPI?: ReactionAPI;
  externalBusy?: boolean;
  desktopAvailable?: boolean;
  onNavigate: (
    workspace: WorkspaceID,
    id?: string,
    namespace?: string,
    projectID?: string,
    conversationID?: string,
  ) => void;
  onExpandToMainChat?: (conversationID?: string) => void;
  onOpenSettings?: () => void;
  onOpenSkills?: () => void;
  onOpenSkill?: (
    skill: ConversationSkill,
    projectID: string,
    context?: ConversationContext,
  ) => void;
  onOpenResearchRun?: (messageID: string) => void;
  /** Optional slot for existing PDF reading assistant (overview, mindmap, review, notes) */
  paperAssistant?: ReactNode;
  defaultWidth?: number;
  both?: boolean;
  onWidthChange?: (width: number) => void;
}

export function WorkspaceAIDock({
  workspace,
  continuation,
  activeFolderID,
  activeFolderName,
  open:inside,
  onToggle,onReturn,
  controller,
  projects,
  papers,
  folders,
  preferences,
  activeContext,
  hplcAPI,
  reactionAPI,
  externalBusy = false,
  desktopAvailable = true,
  onNavigate: navigateResult,
  onExpandToMainChat,
  onOpenSettings,
  onOpenSkills,
  onOpenSkill,
  onOpenResearchRun,
  paperAssistant,
  defaultWidth = DEFAULT_AI_DOCK_WIDTH,
  both=false,
  onWidthChange,
}: WorkspaceAIDockProps) {
  const floating=useAssistantWindow(projects.selectedID,inside,onToggle,onReturn??(()=>{}));
  const open=inside||!!floating.root;
  const [width, setWidth] = useState<number>(() => readPersistedAIDockWidth(defaultWidth));
  const [windowWidth,setWindowWidth]=useState(()=>typeof window==="undefined"?1440:window.innerWidth);
  const maximum=Math.min(MAX_AI_DOCK_WIDTH,panelLimit(windowWidth,both,"right"));
  const displayedWidth=Math.min(width,maximum);
  useLayoutEffect(()=>{
    const resize=()=>setWindowWidth(window.innerWidth);
    window.addEventListener("resize",resize);
    return ()=>window.removeEventListener("resize",resize);
  },[]);
  // Keep the mounted editor and scroll position when the glass panel is dismissed.
  const [visited,setVisited]=useState(open);
  const [resizing, setResizing] = useState(false);
  const [dockMode, setDockMode] = useState<WorkspaceAIDockMode>("chat");
  const [scopedConvMap, setScopedConvMap] = useState<Record<string, string>>({});
  const [scratchDrafts, setScratchDrafts] = useState<Record<string, string>>({});
  const [scratchMode, setScratchMode] = useState<ResearchAgentMode>("workspace");
  const [showContextControls, setShowContextControls] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const [dismissedSlash, setDismissedSlash] = useState(false);
  const [activeSkillIndex, setActiveSkillIndex] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [issue, setIssue] = useState("");
  const [assets, setAssets] = useState<ProjectAssetSummary[]>([]);
  const [reactionProjects, setReactionProjects] = useState<ReactionProjectSummary[]>([]);
  const [hplcBatches, setHplcBatches] = useState<HplcBatchSummary[]>([]);
  const dragOriginRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wasNearBottomRef = useRef(true);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const skillListRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(false);
  useEffect(()=>{
    if(open)setVisited(true);
    else {
      setShowSkills(false);
      setDragOver(false);
      setResizing(false);
      dragOriginRef.current=null;
      delete document.body.dataset.aiDockResizing;
    }
  },[open]);

  const projectID = projects.selectedID;
  const selectedProject = projects.projects.find((item) => item.id === projectID);
  const projectName = selectedProject?.name ?? "默认工作区";
  const projectUnavailable = !selectedProject || Boolean(selectedProject.archivedAt);

  const resolvedFolderName =
    activeFolderName ??
    folders?.find((folder) => folder.id === activeFolderID)?.name;

  const meta = useMemo(
    () => moduleMetaForWorkspace(workspace, activeFolderID),
    [workspace, activeFolderID],
  );

  const recommendedContext = useMemo(
    () =>
      defaultDockContextForWorkspace({
        workspace,
        projectID,
        projectName,
        activeContext,
        activeFolderID,
        activeFolderName: resolvedFolderName,
      }),
    [workspace, projectID, projectName, activeContext, activeFolderID, resolvedFolderName],
  );

  // A calculator page is an editable document. Keep its draft and target together
  // when the user opens another calculation without leaving the workspace.
  const pageScope=workspace==="calculator"&&activeContext?.kind==="calculator"?activeContext.sourceID:activeFolderID;
  const scopeKey = `${projectID}:${workspace}:${pageScope ?? ""}`;

  const projectConversations = useMemo(
    () => controller.conversations.filter((conv) => conv.projectID === projectID),
    [controller.conversations, projectID],
  );

  const activeConversation = useMemo<ResearchConversation | undefined>(() => {
    const mappedID = scopedConvMap[scopeKey];
    if (mappedID === "__new__") return undefined;
    if (mappedID) {
      const found = projectConversations.find((conv) => conv.id === mappedID);
      if (found) return found;
    }
    const matchingContext = projectConversations.find(
      (conv) => contextKey(conv.context) === contextKey(recommendedContext),
    );
    return matchingContext;
  }, [scopedConvMap, scopeKey, projectConversations, recommendedContext]);

  const onNavigate = (page:WorkspaceID, id?:string, namespace?:string, project?:string) =>
    navigateResult(page,id,namespace,project ?? projectID,activeConversation?.id);
  const boundOutput = useRef<number | undefined>(undefined);
  useEffect(()=>{
    if (!continuation) return;
    if(workspace==="calculator"&&continuation.sourceID!==pageScope)return;
    setDockMode("chat");
    setShowContextControls(false);
    setScopedConvMap(prev=>({...prev, [scopeKey]:continuation.id}));
    wasNearBottomRef.current=true;
  },[continuation,scopeKey,pageScope,workspace]);
  useEffect(()=>{
    if (!continuation?.sourceID || continuation.id!==activeConversation?.id ||
        continuation.sourceID!==activeContext?.sourceID || controller.busy ||
        boundOutput.current===continuation.token) return;
    boundOutput.current=continuation.token;
    if (contextKey(activeContext)!==contextKey(activeConversation.context)) {
      void controller.openContext(projectID,activeContext,activeConversation.id)
        .catch(error=>setIssue(error instanceof Error ? error.message : "无法绑定结果"));
    }
  },[continuation,activeConversation,activeContext,projectID,controller.openContext,controller.busy]);

  // Reset paper/chat mode when paperAssistant disappears
  useEffect(() => {
    if (!paperAssistant && dockMode === "paper") {
      setDockMode("chat");
    }
  }, [paperAssistant, dockMode]);

  // Keep the last full width while the grid closes. The column itself animates to zero.
  useLayoutEffect(()=>{
    const root=document.documentElement;
    root.style.setProperty("--workspace-ai-dock-width",displayedWidth+"px");
    return ()=>{root.style.removeProperty("--workspace-ai-dock-width");};
  },[displayedWidth]);
  useEffect(()=>{
    onWidthChange?.(open ? displayedWidth : COLLAPSED_AI_DOCK_WIDTH);
  },[open,displayedWidth,onWidthChange]);

  useEffect(() => {
    return () => {
      if (typeof document !== "undefined") {
        delete document.body.dataset.aiDockResizing;
      }
    };
  }, []);

  // Load project assets for context dropdown
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const refresh = () => {
      void listProjectAssets(projectID)
        .then((next) => {
          if (alive) setAssets(next);
        })
        .catch(() => {
          if (alive) setAssets([]);
        });
    };
    refresh();
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ namespace?: string; projectID?: string }>).detail;
      if (
        detail?.namespace === "conversations" ||
        (detail?.projectID && detail.projectID !== projectID)
      ) {
        return;
      }
      refresh();
    };
    window.addEventListener("illuminate:workspace-documents-changed", onChanged);
    return () => {
      alive = false;
      window.removeEventListener("illuminate:workspace-documents-changed", onChanged);
    };
  }, [open, projectID]);

  useEffect(() => {
    if (!open || !reactionAPI) return;
    let alive = true;
    void reactionAPI
      .list()
      .then((res) => {
        if (alive) setReactionProjects(res.projects);
      })
      .catch(() => {
        if (alive) setReactionProjects([]);
      });
    return () => {
      alive = false;
    };
  }, [open, reactionAPI]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const client = resolveHplcClient(hplcAPI);
    if (!client) {
      setHplcBatches([]);
      return;
    }
    void client
      .list()
      .then((items) => {
        if (alive) setHplcBatches(items);
      })
      .catch(() => {
        if (alive) setHplcBatches([]);
      });
    return () => {
      alive = false;
    };
  }, [open, hplcAPI, activeConversation?.messages.length]);

  const draft = activeConversation
    ? activeConversation.draft
    : scratchDrafts[scopeKey] ?? "";
  const boundContext = activeConversation ? activeConversation.context : recommendedContext;
  const mode = activeConversation ? activeConversation.mode : scratchMode;
  const busyHere =
    Boolean(activeConversation) &&
    controller.busyConversationID === activeConversation?.id;

  const draftInvocation = parseConversationSkill(draft);
  const attachments=useChatFiles(scopeKey+":"+(activeConversation?.id??"new"),setIssue,
    controller.busy || externalBusy || projectUnavailable || !controller.ready);
  const direct = !!draftInvocation && !attachments.pending && isLocalSkillInvocation(draftInvocation);
  const canSubmit=controller.ready && !projectUnavailable && !controller.busy && !externalBusy;
  const canSend=!attachments.reading && (!!draft.trim() || !!attachments.pending) &&
    (direct || (canSubmit && (desktopAvailable || (!!attachments.pending && !!resolveHplcClient(hplcAPI)))));
  const slash = /^\/[^\s]*$/.test(draft) && !dismissedSlash;
  const pickerOpen = showSkills || slash;
  const skillOptions = searchConversationSkills(slash ? draft : "");
  const safeSkillIndex = skillOptions.length
    ? Math.min(activeSkillIndex, skillOptions.length - 1)
    : 0;

  useEffect(() => {
    setActiveSkillIndex(0);
  }, [draft, pickerOpen]);

  useEffect(() => {
    if (!pickerOpen || !skillListRef.current) return;
    const btn = skillListRef.current.querySelector<HTMLButtonElement>(
      `button[data-skill-index="${safeSkillIndex}"]`,
    );
    btn?.scrollIntoView?.({ block: "nearest" });
  }, [pickerOpen, safeSkillIndex]);

  // Auto-scroll messages
  useEffect(() => {
    if(!open)return;
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom =
      wasNearBottomRef.current ||
      el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
      wasNearBottomRef.current = true;
    }
  }, [
    open,
    activeConversation?.id,
    activeConversation?.messages.length,
    activeConversation?.messages.at(-1)?.content,
    activeConversation?.messages.at(-1)?.state,
    activeConversation?.messages.at(-1)?.hplcBatchResult,
  ]);

  const sources = useMemo(() => {
    const list: { label: string; context?: ConversationContext; key: string }[] = [
      { label: "不绑定具体资料", key: "general" },
    ];
    const add = (label: string, source: ConversationContext) => {
      const key = contextKey(source);
      if (!list.some((item) => item.key === key)) {
        list.push({ label, context: source, key });
      }
    };
    add("当前项目资料", { kind: "project", sourceID: projectID, title: projectName });
    add("终端（活动会话与输出）", {
      kind: "terminal",
      sourceID: "terminal",
      title: "终端",
      namespace: "terminal",
    });
    add("知识网络", { kind: "knowledge", sourceID: "library", title: "知识网络" });
    if (folders) {
      for (const folder of folders) {
        add("文献文件夹 · " + folder.name, {
          kind: "folder",
          sourceID: folder.id,
          title: folder.name,
        });
      }
    }
    for (const paper of papers) {
      add("论文 · " + paper.title, {
        kind: "paper",
        sourceID: paper.id,
        title: paper.title,
      });
    }
    for (const rx of reactionProjects) {
      add("反应项目 · " + rx.name, {
        kind: "reaction",
        sourceID: rx.id,
        title: rx.name,
        namespace: "reaction",
      });
    }
    for (const batch of hplcBatches) {
      add("HPLC 批次 · " + batch.name, {
        kind: "hplc",
        sourceID: batch.id,
        title: batch.name,
        namespace: "hplc",
      });
    }
    for (const asset of assets) {
      const kind = assetKinds[asset.namespace];
      if (kind) {
        add(`${namespaceTitle(asset.namespace)} · ${asset.title}`, {
          kind,
          sourceID: asset.id,
          title: asset.title,
          namespace: asset.namespace,
        });
      }
    }
    if (boundContext) {
      add(`已绑定 · ${boundContext.title}`, boundContext);
    }
    return list;
  }, [
    projectID,
    projectName,
    folders,
    papers,
    reactionProjects,
    hplcBatches,
    assets,
    boundContext,
  ]);

  const runSafely = useCallback(async (work: () => Promise<unknown>) => {
    setIssue("");
    try {
      await work();
    } catch (cause) {
      setIssue(cause instanceof Error ? cause.message : "操作未能完成。");
    }
  }, []);

  const updateDraft = useCallback(
    (value: string) => {
      if (activeConversation) {
        controller.updateDraft(activeConversation.id, value);
      } else {
        setScratchDrafts((prev) => ({ ...prev, [scopeKey]: value }));
      }
    },
    [activeConversation, controller, scopeKey],
  );

  const insertSkill = (skill: ConversationSkill) => {
    updateDraft(skillDraft(skill, draft));
    setShowSkills(false);
    setDismissedSlash(true);
    composerRef.current?.focus();
  };

  const startNewDockConversation = () => {
    void runSafely(async () => {
      const id = await controller.create(projectID, recommendedContext);
      setScopedConvMap((prev) => ({ ...prev, [scopeKey]: id }));
      setScratchDrafts((prev) => ({ ...prev, [scopeKey]: "" }));
      composerRef.current?.focus();
    });
  };

  const syncContextToCurrentWorkspace = () => {
    if (!activeConversation) return;
    void runSafely(async () => {
      await controller.openContext(projectID, recommendedContext, activeConversation.id);
    });
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    setDragOver(false);
    attachments.drop(event,!draft.trim() && mode==="workspace" && canSubmit && desktopAvailable
      ? batch=>sendMessage("",batch) : undefined);
  };

  const personal=usePersonalMode(projectID,mode,open);
  const sendMessage = (explicitText?: string, automatic?:ConversationFiles) => {
    const textToSend = explicitText ?? draft;
    const invocation = parseConversationSkill(textToSend);
    const files=automatic ?? attachments.pending;
    const isDirect = !!invocation && !files && isLocalSkillInvocation(invocation);
    const readyToSend = (!!textToSend.trim() || !!files) &&
      (isDirect || (canSubmit && (desktopAvailable || (!!files && !!resolveHplcClient(hplcAPI)))));
    if (!readyToSend || sendingRef.current) return;
    sendingRef.current = true;
    void runSafely(async () => {
      try {
        setShowSkills(false);
        setDismissedSlash(true);
        if(!files&&invocation?.skill.id==="deepresearch"){
          if(mode!=="workspace")throw Error("请切换至可读写模式后打开深度调研。");
          await controller.openDeepResearch(projectID,invocation.topic);
          updateDraft("");return;
        }
        if (!files && explicitText===undefined && personal?.projectID===projectID && personal.fromChat(textToSend,{
          threadID:activeConversation?.id,mode,source:boundContext,consumed:()=>updateDraft("")
        }))return;
        if (isDirect && invocation) {
          onOpenSkill?.(invocation.skill, projectID, boundContext);
          updateDraft("");
          return;
        }
        let convID = activeConversation?.id;
        if (!convID) {
          convID = await controller.create(projectID, recommendedContext);
          setScopedConvMap((prev) => ({ ...prev, [scopeKey]: convID! }));
          setScratchDrafts((prev) => ({ ...prev, [scopeKey]: "" }));
          if (scratchMode !== "workspace") {
            await controller.setMode(convID, scratchMode);
          }
        }
        await controller.send(convID,textToSend,files,undefined,undefined,"workspace");
        attachments.clear();
      } finally {
        sendingRef.current = false;
      }
    });
  };

  // Pointer drag-resize handlers ("可以伸缩", 300px .. 660px)
  const handleResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragOriginRef.current = { startX: event.clientX, startWidth: displayedWidth };
    setResizing(true);
    if (typeof document !== "undefined") {
      document.body.dataset.aiDockResizing = "true";
    }
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    // Dock is anchored on the right: moving pointer left increases width
    const delta = origin.startX - event.clientX;
    const nextWidth = Math.min(maximum,clampAIDockWidth(origin.startWidth + delta));
    setWidth(nextWidth);
  };

  const finishResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setResizing(false);
    if (typeof document !== "undefined") {
      delete document.body.dataset.aiDockResizing;
    }
    writePersistedAIDockWidth(width);
  };

  const handleResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    let next: number | undefined;
    if (event.key === "ArrowLeft") next = Math.min(maximum,clampAIDockWidth(displayedWidth + 18));
    else if (event.key === "ArrowRight") next = clampAIDockWidth(displayedWidth - 18);
    else if (event.key === "Home") next = MIN_AI_DOCK_WIDTH;
    else if (event.key === "End") next = maximum;
    if (next !== undefined) {
      event.preventDefault();
      setWidth(next);
      writePersistedAIDockWidth(next);
    }
  };

  if (!open && !visited) return null;

  const contextMismatch =
    Boolean(activeConversation?.messages.length) &&
    contextKey(boundContext) !== contextKey(recommendedContext);

  const content=(
    <aside
      className="workspace-ai-dock"
      id="workspace-assistant"
      data-edge-panel="assistant"
      inert={!open}
      data-open={open}
      data-resizing={resizing || undefined}
      aria-label={`AI 助手 · ${meta.badge}`}
      style={{ "--dock-width": displayedWidth+"px" } as CSSProperties}
      onDragOver={(event) => {
        if (dockMode === "chat" && event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          if (!busyHere && !projectUnavailable) setDragOver(true);
        }
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setDragOver(false);
        }
      }}
      onDrop={dockMode === "chat" ? handleDrop : undefined}
    >
      <div
        className="workspace-ai-dock-resizer"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="拖动调整右侧 AI 对话框宽度"
        aria-valuemin={MIN_AI_DOCK_WIDTH}
        aria-valuemax={maximum}
        aria-valuenow={displayedWidth}
        title="左右拖动调整 AI 对话框宽度（双击恢复默认宽度）"
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onDoubleClick={() => {
          setWidth(DEFAULT_AI_DOCK_WIDTH);
          writePersistedAIDockWidth(DEFAULT_AI_DOCK_WIDTH);
        }}
        onKeyDown={handleResizeKeyDown}
      />

      <header className="workspace-ai-dock-header">
        <div className="workspace-ai-dock-title-group">
          <span className="workspace-ai-dock-badge-icon">
            <Icon name={meta.icon} size={15} />
          </span>
          <div className="workspace-ai-dock-heading">
            <div className="workspace-ai-dock-heading-row">
              <strong>{continuation?.id && continuation.id===activeConversation?.id ? "继续对话" : "AI 助手"}</strong>
              <span className="workspace-ai-dock-module-pill" title={meta.description}>
                {resolvedFolderName && workspace === "library" && activeFolderID
                  ? `文件夹 · ${resolvedFolderName}`
                  : meta.badge}
              </span>
            </div>
            <span className="workspace-ai-dock-subtitle" title={`当前项目：${projectName}`}>
              <span>{projectName}</span>
              {meta.command && <code>{meta.command}</code>}
            </span>
          </div>
        </div>

        <div className="workspace-ai-dock-header-actions">
          {onReturn&&<button type="button" className="icon-button" title={floating.root?"放回主窗口":"在独立窗口打开 AI 助手"}
            aria-label={floating.root?"放回主窗口":"在独立窗口打开 AI 助手"} onClick={()=>{
              if(floating.root)floating.close(true);
              else void floating.detach().catch(e=>setIssue(e instanceof Error?e.message:"无法打开助手"));
            }}><Icon name={floating.root?"panel":"expand"} size={15}/></button>}
          {dockMode === "chat" && (
            <>
              <button
                type="button"
                className="icon-button"
                title="新建当前工作区 AI 对话"
                aria-label="新建对话"
                disabled={busyHere || projectUnavailable}
                onClick={startNewDockConversation}
              >
                <Icon name="chat-add" size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                title="在主「新对话」界面中全屏展开此会话"
                aria-label="在主对话展开"
                onClick={() => {
                  if (activeConversation) {
                    controller.select(activeConversation.id);
                  }
                  if (onExpandToMainChat) {
                    onExpandToMainChat(activeConversation?.id);
                  } else {
                    onNavigate("research", undefined, undefined, projectID);
                  }
                }}
              >
                <Icon name="chat" size={15} />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-button"
            onClick={()=>floating.root?floating.close():onToggle()}
            title="收起右侧 AI 助手"
            aria-label="收起右侧 AI 助手"
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      </header>

      {Boolean(paperAssistant) && (
        <div
          className="workspace-ai-dock-mode-switch"
          role="tablist"
          aria-label="AI 助手模式切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={dockMode === "chat"}
            data-active={dockMode === "chat"}
            onClick={() => setDockMode("chat")}
          >
            <Icon name="spark" size={13} />
            <span>AI 对话</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dockMode === "paper"}
            data-active={dockMode === "paper"}
            onClick={() => setDockMode("paper")}
          >
            <Icon name="document" size={13} />
            <span>论文导读与笔记</span>
          </button>
        </div>
      )}

      {paperAssistant&&<Activity mode={dockMode==="paper"?"visible":"hidden"}>
        <div className="workspace-ai-dock-paper-slot">{paperAssistant}</div>
      </Activity>}
      {(dockMode !== "paper" || !paperAssistant) && (
        <>
          <div className="workspace-ai-dock-session-bar">
            <select
              className="workspace-ai-dock-session-select"
              aria-label="切换当前项目 AI 会话"
              value={activeConversation?.id ?? "__new__"}
              disabled={busyHere}
              onChange={(event) => {
                const value = event.target.value;
                setScopedConvMap((prev) => ({ ...prev, [scopeKey]: value }));
              }}
            >
              <option value="__new__">
                ＋ 新对话
              </option>
              {projectConversations.map((conv) => (
                <option key={conv.id} value={conv.id}>
                  {conv.title}
                  {conv.messages.length ? ` (${conv.messages.length})` : ""}
                </option>
              ))}
            </select>
            {!!activeConversation?.messages.length&&controller.desk&&<ConversationContextButton controller={controller} thread={activeConversation} run={runSafely}/>}
            <button
              type="button"
              className="workspace-ai-dock-mini-btn"
              aria-expanded={showContextControls}
              onClick={() => {
                setShowSkills(false);
                setShowContextControls((prev) => !prev);
              }}
              title={
                boundContext
                  ? `绑定上下文：${contextKindTitle(boundContext.kind)} · ${boundContext.title}`
                  : "配置来源与权限"
              }
            >
              <Icon name="folder" size={12} />
              <span>{boundContext ? contextKindTitle(boundContext.kind) : "自由"}</span>
            </button>
          </div>

          {contextMismatch && !busyHere && recommendedContext.kind!=="project" && (
            <div className="workspace-ai-dock-context-banner">
              <span title={recommendedContext.title}>
                当前工作区：{recommendedContext.title}
              </span>
              <button type="button" onClick={syncContextToCurrentWorkspace}>
                同步绑定至此资料
              </button>
            </div>
          )}

          {showContextControls && (
            <div
              className="conversation-context-controls"
              style={{ borderTop: 0, borderBottom: "1px solid var(--line)", background: "var(--paper)" }}
            >
              <label style={{ flex: "1 1 100%" }}>
                绑定来源
                <select
                  aria-label="绑定研究来源"
                  value={contextKey(boundContext)}
                  disabled={busyHere || projectUnavailable}
                  onChange={(event) => {
                    const nextSource = sources.find(
                      (item) => item.key === event.target.value,
                    )?.context;
                    if (activeConversation) {
                      void runSafely(() =>
                        controller.openContext(
                          projectID,
                          nextSource,
                          activeConversation.id,
                        ),
                      );
                    } else {
                      void runSafely(async () => {
                        const createdID = await controller.create(projectID, nextSource);
                        setScopedConvMap((prev) => ({ ...prev, [scopeKey]: createdID }));
                      });
                    }
                  }}
                >
                  {sources.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                权限模式
                <select
                  aria-label="研究助手权限模式"
                  value={mode}
                  disabled={busyHere}
                  onChange={(event) => {
                    const nextMode = event.target.value as ResearchAgentMode;
                    if (activeConversation) {
                      void runSafely(() =>
                        controller.setMode(activeConversation.id, nextMode),
                      );
                    } else {
                      setScratchMode(nextMode);
                    }
                  }}
                >
                  <option value="workspace">可读写</option>
                  <option value="readOnly">只读</option>
                </select>
              </label>
              {boundContext && (
                <button
                  type="button"
                  className="workspace-ai-dock-mini-btn"
                  onClick={() => openContextSource(boundContext, projectID, onNavigate)}
                >
                  定位来源
                </button>
              )}
            </div>
          )}

          {(issue || controller.error) && (
            <div className="research-inline-error" role="alert">
              <span>{issue || controller.error}</span>
              <button
                type="button"
                aria-label="关闭错误提示"
                onClick={() => {
                  setIssue("");
                  if (controller.error) void controller.refresh();
                }}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          )}

          <div
            className="workspace-ai-dock-messages"
            ref={scrollRef}
            role="log"
            aria-label="右侧 AI 对话消息"
            onScroll={(event) => {
              const el = event.currentTarget;
              wasNearBottomRef.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
          >
            {activeConversation?.messages.length ? (
              activeConversation.messages.map((message,index) => (
                message.sourceProjectID&&message.sourceProjectID!==activeConversation.projectID
                  ? <MovedHistory key={message.id} message={message} dock/>
                  : <DockMessageCard
                  actions={controller.desk&&<MessageActions controller={controller} thread={activeConversation} index={index}
                    run={runSafely} onFork={id=>setScopedConvMap(prev=>({...prev,[scopeKey]:id}))}/>}
                  key={message.id}
                  message={message}
                  studyCard={<>{message.reading&&<ReadingLaunch controller={controller} message={message} thread={activeConversation}/>}{message.studyQuery&&<StudyReply message={message} thread={activeConversation} controller={controller}/>}{message.batchPreview&&<BatchOffer controller={controller} thread={activeConversation} message={message}/>}<OutputCards message={message} projectID={message.sourceProjectID ?? projectID} onNavigate={onNavigate}/>
                    {message.study && <StudyCard message={message} thread={activeConversation} controller={controller}
                    compact
                    onDetail={()=>onNavigate("research-runs",message.id,"study",projectID)}
                    onOpenPaper={id=>onNavigate("library",id,undefined,projectID)}
                    onDownloads={tab=>onNavigate("literature",undefined,"search",projectID)}
                    onSave={activeConversation.mode === "workspace"
                      ? () => controller.saveStudy(activeConversation.id, message.id) : undefined} />}</>}
                  status={controller.status}
                  projectID={message.sourceProjectID ?? projectID}
                  hplcAPI={hplcAPI}
                  onOpenResearchRun={(msgID) => {
                    if (onOpenResearchRun) onOpenResearchRun(msgID);
                    else onNavigate("research-runs", undefined, undefined, projectID);
                  }}
                  onOpenCitation={(id) =>
                    onNavigate("concepts", id, CITATION_NAMESPACE, message.sourceProjectID ?? projectID)
                  }
                  onOpenDrawing={(id, ns) =>
                    onNavigate("drawing", id, ns ?? "drawing", message.sourceProjectID ?? projectID)
                  }
                  onOpenHplcBatch={(batchID,chart) => {
                    dispatchSkillRouteNavigate({
                      skillId: "spectrum",
                      subpageId: "hplc-analysis",
                    });
                    onNavigate("spectroscopy", batchID, chart?"curve:"+message.id:"hplc", projectID);
                  }}
                />
              ))
            ) : (
              <div className="workspace-ai-dock-empty">
                {meta.quickPrompts.length > 0 && (
                  <details className="workspace-ai-dock-prompts focus-details">
                    <summary>常用提问</summary>
                    {meta.quickPrompts.slice(0, 4).map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="workspace-ai-dock-prompt-chip"
                        disabled={controller.busy || externalBusy || projectUnavailable}
                        onClick={() => {
                          if (desktopAvailable) {
                            sendMessage(prompt);
                          } else {
                            updateDraft(prompt);
                            composerRef.current?.focus();
                          }
                        }}
                      >
                        <Icon name="spark" size={13} />
                        <span>{prompt}</span>
                      </button>
                    ))}
                  </details>
                )}
              </div>
            )}
          </div>

          <div className="workspace-ai-dock-composer">
            <form
              className="workspace-ai-dock-composer-form"
              onSubmit={(event) => {
                event.preventDefault();
                sendMessage();
              }}
            >
              <textarea
                ref={composerRef}
                rows={2}
                maxLength={30_000}
                value={draft}
                aria-label={`${meta.badge} AI 消息输入框`}
                placeholder={workspace === "terminal" ? "询问终端或输入命令…" : "继续提问…"}
                onChange={(event) => {
                  setDismissedSlash(false);
                  updateDraft(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && pickerOpen) {
                    event.preventDefault();
                    setShowSkills(false);
                    setDismissedSlash(true);
                    return;
                  }
                  if (pickerOpen && skillOptions.length > 0) {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setActiveSkillIndex((prev) => (prev + 1) % skillOptions.length);
                      return;
                    }
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setActiveSkillIndex(
                        (prev) => (prev - 1 + skillOptions.length) % skillOptions.length,
                      );
                      return;
                    }
                    if (event.key === "Tab") {
                      event.preventDefault();
                      insertSkill(skillOptions[safeSkillIndex]);
                      return;
                    }
                  }
                  if (
                    shortcutMatches("send",event.nativeEvent,true)
                  ) {
                    event.preventDefault();
                    if (
                      ((slash && !draftInvocation) || showSkills) &&
                      skillOptions[safeSkillIndex]
                    ) {
                      insertSkill(skillOptions[safeSkillIndex]);
                    } else {
                      sendMessage();
                    }
                  }
                }}
              />

              {pickerOpen && (
                <section
                  className="conversation-skill-picker"
                  aria-label="技能菜单"
                >
                  <header>
                    <strong>技能</strong>
                    {onOpenSkills && (
                      <button type="button" onClick={onOpenSkills}>
                        全部
                      </button>
                    )}
                  </header>
                  <div
                    className="conversation-skill-list"
                    ref={skillListRef}
                    role="listbox"
                  >
                    {skillOptions.map((skill, index) => (
                      <button
                        type="button"
                        key={skill.id}
                        role="option"
                        data-skill-index={index}
                        aria-selected={index === safeSkillIndex}
                        style={
                          index === safeSkillIndex
                            ? { background: "var(--hover)" }
                            : undefined
                        }
                        onMouseEnter={() => setActiveSkillIndex(index)}
                        onClick={() => insertSkill(skill)}
                      >
                        <Icon name={skill.icon} size={16} />
                        <span>
                          <strong>{skill.title}</strong>
                          <small>{skill.description}</small>
                        </span>
                        <code>{skill.command}</code>
                      </button>
                    ))}
                    {!skillOptions.length && <p>没有匹配的技能。</p>}
                  </div>
                </section>
              )}

              {attachments.preview}
              <div className="workspace-ai-dock-toolbar">
                {open&&<VoiceInput input={composerRef} scope={scopeKey + ":" + (activeConversation?.id ?? "")}
                  voiceKey={preferences.voiceKey} voiceEngine={preferences.voiceEngine} onChange={updateDraft}/>}
                <button
                  type="button"
                  className="composer-action"
                  aria-expanded={pickerOpen}
                  title="选择或插入技能命令"
                  aria-label="选择或插入技能命令"
                  onClick={() => {
                    setDismissedSlash(true);
                    setShowContextControls(false);
                    setShowSkills(!pickerOpen);
                  }}
                >
                  <Icon name="spark" size={14} />
                  <span>{draftInvocation?.skill.command ?? "技能"}</span>
                </button>

                {attachments.button}
                {desktopAvailable && <WorkspaceFolder
                  key={projectID} projectID={projectID} projects={projects}
                  disabled={!canSubmit || attachments.reading} canAttach={mode==="workspace" && !attachments.pending}
                  onError={setIssue} onAttach={path=>attachments.addLocal(projectID,path)}
                  onReference={path=>{
                    updateDraft((draft ? draft.trimEnd()+" " : "")+'@"'+path+'" ');
                    requestAnimationFrame(()=>composerRef.current?.focus());
                  }}
                />}
                {onOpenSettings && (
                  <button
                    type="button"
                    className="research-model-button"
                    onClick={onOpenSettings}
                    title="配置 AI 模型与密钥"
                    style={{ maxWidth: 118, fontSize: 11 }}
                  >
                    {configurationFor(preferences).model}
                  </button>
                )}

                <span className="workspace-ai-dock-toolbar-spacer" />

                {busyHere ? (
                  <button
                    type="button"
                    className="button danger-button compact-button"
                    onClick={() => void controller.stop()}
                  >
                    停止
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="button primary-button compact-button chat-send"
                    disabled={!canSend}
                    title="发送（Enter）"
                    aria-label="发送"
                  >
                    <Icon name="send" size={18}/>
                  </button>
                )}
              </div>
            </form>
          </div>
        </>
      )}

      {dragOver && (
        <div className="workspace-ai-dock-drop-overlay">
          松开以识别并分析数据，或附加文档
        </div>
      )}
    </aside>
  );
  return floating.root?createPortal(content,floating.root):content;
}

function DockMessageCard({
  actions,studyCard,
  message,
  status,
  projectID,
  hplcAPI,
  onOpenResearchRun,
  onOpenDrawing,
  onOpenCitation,
  onOpenHplcBatch,
}: {
  actions?:ReactNode;
  studyCard?: ReactNode;
  message: ResearchMessage;
  status: string;
  projectID: string;
  hplcAPI?: Partial<HplcAPI>;
  onOpenResearchRun(id: string): void;
  onOpenDrawing(id: string, namespace?: string): void;
  onOpenCitation(id: string): void;
  onOpenHplcBatch(batchID: string,chart?:boolean): void;
}) {
  const skill = message.skillID ? findConversationSkill(message.skillID) : undefined;
  const drawing = message.drawing;

  return (
    <article className="workspace-ai-dock-message" data-record-id={message.id} data-role={message.role}>
      <header>
        <strong>{message.role === "user" ? "你" : APP_NAME}</strong>
        {skill && <code title={skill.command}>{skill.title}</code>}
        {message.duration !== undefined && (
          <span>{message.duration.toFixed(1)}s</span>
        )}
        <time dateTime={new Date(message.createdAt).toISOString()}>
          {new Date(message.createdAt).toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </header>

      {Boolean(message.tools?.length) && (
        <details className="desk-tools" open={message.state==="running"||message.tools?.some(t=>t.state==="failed")}>
          <summary>工具调用 · {message.tools?.length}</summary>
        <div className="research-tools">
          {message.tools!.map((tool) => (
            <ToolActivityView key={tool.id} tool={tool} projectID={projectID} />
          ))}
        </div></details>
      )}

      {message.reasoning && (
        <details className="numeric-tool-result">
          <summary>思考摘要</summary>
          <MarkdownText text={message.reasoning} />
        </details>
      )}

      {!message.studyQuery && message.content && !(message.state==="failed" && isToolMarkup(message.content)) && <ResearchMarkdown text={message.content} citations={message.citations} />}
      {studyCard}

      {message.hplcBatchResult && (
        <HplcConversationCard
          result={message.hplcBatchResult}
          hplcAPI={hplcAPI}
          onOpenBatch={onOpenHplcBatch}
        />
      )}

      {message.citationNetwork && (
        <div className="research-run-link">
          <span>{message.citationNetwork.title}</span>
          <button
            className="button secondary-button compact-button"
            type="button"
            onClick={() => onOpenCitation(message.citationNetwork!.id)}
          >
            打开引用网络
          </button>
        </div>
      )}

      {drawing?.namespace !== "reactio-draw" && (
        drawing && (
          <div className="research-run-link">
            <span>{drawing.title}</span>
            <button
              className="button secondary-button compact-button"
              type="button"
              onClick={() => onOpenDrawing(drawing.id)}
            >
              打开二维结构
            </button>
          </div>
        )
      )}

      {message.researchRun && (
        <div className="research-run-link">
          <span>
            <code>{message.researchRun.skill}</code> ·{" "}
            {researchRunLabels[message.researchRun.state]}
          </span>
          <button
            className="button secondary-button compact-button"
            type="button"
            onClick={() => onOpenResearchRun(message.id)}
          >
            查看过程
          </button>
        </div>
      )}

      {message.state === "running" && (
        <p className="research-response-status" role="status">
          <BrandMark variant="status-pill" message={status || "正在生成回复…"} />
        </p>
      )}

      {message.issue && (
        <p
          className="research-message-issue"
          role={message.state === "failed" ? "alert" : "note"}
        >
          {message.issue}
        </p>
      )}
      {message.state!=="running"&&actions}
    </article>
  );
}
