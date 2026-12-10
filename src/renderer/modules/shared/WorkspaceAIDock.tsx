import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { APP_NAME } from "../../../shared/brand";
import { CITATION_NAMESPACE } from "../../../shared/citations";
import type { HplcAPI, HplcUpload } from "../../../shared/hplc/ipc";
import type { HplcBatchSummary } from "../../../shared/hplc/types";
import {
  configurationFor,
  type Paper,
  type PaperFolder,
  type Preferences,
} from "../../../shared/models";
import type { ReactionAPI } from "../../../shared/reaction/ipc";
import type { ReactionProjectSummary } from "../../../shared/reaction/project";
import { Icon } from "../../components/Icon";
import type { WorkspaceID } from "../../components/libraryState";
import { MarkdownText } from "../../components/MarkdownText";
import {
  filesToHplcUploads,
  isHplcCandidateFileName,
  readDroppedHplcFiles,
} from "../../hplc/dropFiles";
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
import { HplcConversationCard } from "../../research/HplcConversationCard";
import { resolveHplcClient } from "../../research/hplcTools";
import { ReactioDrawingCard } from "../../research/ReactioDrawingCard";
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
export const COLLAPSED_AI_DOCK_WIDTH = 38;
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

function formatUploadBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return bytes + " B";
}

export interface WorkspaceAIDockProps {
  workspace: WorkspaceID;
  activeFolderID?: string;
  activeFolderName?: string;
  open: boolean;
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
  onWidthChange?: (width: number) => void;
}

export function WorkspaceAIDock({
  workspace,
  activeFolderID,
  activeFolderName,
  open,
  onToggle,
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
  onNavigate,
  onExpandToMainChat,
  onOpenSettings,
  onOpenSkills,
  onOpenSkill,
  onOpenResearchRun,
  paperAssistant,
  defaultWidth = DEFAULT_AI_DOCK_WIDTH,
  onWidthChange,
}: WorkspaceAIDockProps) {
  const [width, setWidth] = useState<number>(() => readPersistedAIDockWidth(defaultWidth));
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
  const [drawingAttachment, setDrawingAttachment] = useState<{
    projectID: string;
    file: File;
  }>();
  const [hplcAttachment, setHplcAttachment] = useState<{
    projectID: string;
    uploads: HplcUpload[];
    label: string;
    totalBytes: number;
  }>();

  const dragOriginRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wasNearBottomRef = useRef(true);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const skillListRef = useRef<HTMLDivElement>(null);
  const hplcPickerRef = useRef<HTMLInputElement>(null);
  const drawingPickerRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);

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

  const scopeKey = `${projectID}:${workspace}:${activeFolderID ?? ""}`;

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

  // Reset paper/chat mode when paperAssistant disappears
  useEffect(() => {
    if (!paperAssistant && dockMode === "paper") {
      setDockMode("chat");
    }
  }, [paperAssistant, dockMode]);

  // Sync CSS custom property & callback for outer layout consumers
  useEffect(() => {
    const effective = open ? width : COLLAPSED_AI_DOCK_WIDTH;
    if (typeof document !== "undefined") {
      document.documentElement.style.setProperty(
        "--workspace-ai-dock-width",
        `${effective}px`,
      );
    }
    onWidthChange?.(effective);
  }, [open, width, onWidthChange]);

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
  const activeDrawingFile =
    drawingAttachment?.projectID === projectID &&
    (!draftInvocation || draftInvocation.skill.id === "draw")
      ? drawingAttachment.file
      : undefined;
  const activeHplcUploads =
    hplcAttachment?.projectID === projectID &&
    (!draftInvocation ||
      draftInvocation.skill.id === "spectrum" ||
      draftInvocation.skill.id === "hplc")
      ? hplcAttachment
      : undefined;

  const hplcClientAvailable = Boolean(resolveHplcClient(hplcAPI));
  const direct =
    Boolean(draftInvocation) &&
    !activeDrawingFile &&
    !activeHplcUploads &&
    isLocalSkillInvocation(draftInvocation!);

  const canSend =
    (Boolean(draft.trim()) || Boolean(activeHplcUploads)) &&
    controller.ready &&
    !projectUnavailable &&
    (direct ||
      ((desktopAvailable || (Boolean(activeHplcUploads) && hplcClientAvailable)) &&
        !controller.busy &&
        !externalBusy));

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

  const stageHplcUploads = (uploads: HplcUpload[]) => {
    const matched = uploads.filter((item) => isHplcCandidateFileName(item.path));
    if (!matched.length) {
      throw new Error(
        "未识别到支持的 HPLC 文件（支持 .rar、.zip、.7z、.pdf、.xlsx、.xls、.csv、.png）。",
      );
    }
    const totalBytes = matched.reduce((sum, item) => sum + item.bytes.byteLength, 0);
    const firstName = matched[0].path.split(/[/\\]/).pop() || matched[0].path;
    const label =
      matched.length === 1 ? firstName : `${firstName} 等 ${matched.length} 个文件`;
    setHplcAttachment({
      projectID,
      uploads: matched,
      label,
      totalBytes,
    });
    composerRef.current?.focus();
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragOver(false);
    if (busyHere || projectUnavailable) return;
    const looseFiles = [...(event.dataTransfer.files ?? [])];
    if (looseFiles.length === 1 && /\.(?:cdx|cdxml)$/i.test(looseFiles[0].name)) {
      setDrawingAttachment({ projectID, file: looseFiles[0] });
      composerRef.current?.focus();
      return;
    }
    const droppedPromise = readDroppedHplcFiles(event.dataTransfer);
    void runSafely(async () => {
      const uploads = await droppedPromise;
      stageHplcUploads(uploads);
    });
  };

  const sendMessage = (explicitText?: string) => {
    const textToSend = explicitText ?? draft;
    const invocation = parseConversationSkill(textToSend);
    const isDirect =
      Boolean(invocation) &&
      !activeDrawingFile &&
      !activeHplcUploads &&
      isLocalSkillInvocation(invocation!);
    const readyToSend =
      (Boolean(textToSend.trim()) || Boolean(activeHplcUploads)) &&
      controller.ready &&
      !projectUnavailable &&
      (isDirect ||
        ((desktopAvailable || (Boolean(activeHplcUploads) && hplcClientAvailable)) &&
          !controller.busy &&
          !externalBusy));

    if (!readyToSend || sendingRef.current) return;
    sendingRef.current = true;
    const hplcUploads = activeHplcUploads?.uploads;

    void runSafely(async () => {
      try {
        setShowSkills(false);
        setDismissedSlash(true);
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
        const finalQuestion = activeDrawingFile
          ? `${textToSend.trim()} 导入 ${activeDrawingFile.name}`.trim()
          : textToSend;
        await controller.send(convID, finalQuestion, activeDrawingFile, hplcUploads);
        if (activeDrawingFile) setDrawingAttachment(undefined);
        if (hplcUploads) setHplcAttachment(undefined);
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
    dragOriginRef.current = { startX: event.clientX, startWidth: width };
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
    const nextWidth = clampAIDockWidth(origin.startWidth + delta);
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
    if (event.key === "ArrowLeft") next = clampAIDockWidth(width + 18);
    else if (event.key === "ArrowRight") next = clampAIDockWidth(width - 18);
    else if (event.key === "Home") next = MIN_AI_DOCK_WIDTH;
    else if (event.key === "End") next = MAX_AI_DOCK_WIDTH;
    if (next !== undefined) {
      event.preventDefault();
      setWidth(next);
      writePersistedAIDockWidth(next);
    }
  };

  if (!open) {
    return (
      <aside
        className="workspace-ai-dock"
        data-open="false"
        aria-label={`右侧 AI 助手已收起（${meta.badge}）`}
      >
        <button
          type="button"
          className="workspace-ai-dock-rail"
          onClick={onToggle}
          title={`展开 AI 助手 · ${meta.badge}（Ctrl+\\）`}
          aria-expanded="false"
        >
          <span className="workspace-ai-dock-rail-icon">
            {controller.busy ? (
              <span className="operation-spinner" />
            ) : (
              <Icon name="spark" size={15} />
            )}
          </span>
          <span className="workspace-ai-dock-rail-label">
            AI 助手 · {meta.badge}
          </span>
        </button>
      </aside>
    );
  }

  const contextMismatch =
    Boolean(activeConversation?.messages.length) &&
    contextKey(boundContext) !== contextKey(recommendedContext);

  return (
    <aside
      className="workspace-ai-dock"
      data-open="true"
      data-resizing={resizing || undefined}
      aria-label={`AI 助手 · ${meta.badge}`}
      style={{
        width: `${width}px`,
        flex: `0 0 ${width}px`,
      }}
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
        aria-valuemax={MAX_AI_DOCK_WIDTH}
        aria-valuenow={width}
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
              <strong>AI 助手</strong>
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
            onClick={onToggle}
            title="收起右侧 AI 助手（Ctrl+\）"
            aria-label="收起右侧 AI 助手"
          >
            <Icon name="panel" size={15} />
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

      {dockMode === "paper" && paperAssistant ? (
        <div className="workspace-ai-dock-paper-slot">{paperAssistant}</div>
      ) : (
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
                ＋ 新对话（{meta.badge} · 开放全部技能）
              </option>
              {projectConversations.map((conv) => (
                <option key={conv.id} value={conv.id}>
                  {conv.title}
                  {conv.messages.length ? ` (${conv.messages.length})` : ""}
                </option>
              ))}
            </select>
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

          {contextMismatch && !busyHere && (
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
                  <option value="workspace">工作区内修改（默认）</option>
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
              activeConversation.messages.map((message) => (
                <DockMessageCard
                  key={message.id}
                  message={message}
                  status={controller.status}
                  projectID={projectID}
                  hplcAPI={hplcAPI}
                  onOpenResearchRun={(msgID) => {
                    if (onOpenResearchRun) onOpenResearchRun(msgID);
                    else onNavigate("research-runs", undefined, undefined, projectID);
                  }}
                  onOpenCitation={(id) =>
                    onNavigate("concepts", id, CITATION_NAMESPACE, projectID)
                  }
                  onOpenDrawing={(id, ns) =>
                    onNavigate("drawing", id, ns ?? "drawing", projectID)
                  }
                  onOpenHplcBatch={(batchID) => {
                    dispatchSkillRouteNavigate({
                      skillId: "spectrum",
                      subpageId: "hplc-analysis",
                    });
                    onNavigate("spectroscopy", batchID, "hplc", projectID);
                  }}
                />
              ))
            ) : (
              <div className="workspace-ai-dock-empty">
                <div className="workspace-ai-dock-empty-intro">
                  <strong>
                    <Icon name="spark" size={15} />
                    <span>
                      {meta.badge} · AI 技能助手
                    </span>
                  </strong>
                  <p>
                    {meta.description}
                    {" "}已全面放开自然语言技能接口，可直接提问或跨模块调用项目文件、Literature 多源文献检索与期刊分区指标、Preview 本地阅读与知识网络、绘图建模、科学数据、HPLC 曲线与实时终端命令。
                  </p>
                </div>

                {meta.quickPrompts.length > 0 && (
                  <div className="workspace-ai-dock-prompts">
                    <span className="workspace-ai-dock-prompts-label">
                      一键快捷指令：
                    </span>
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
                  </div>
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
                placeholder={
                  workspace === "terminal"
                    ? "用自然语言让 AI 直接在当前终端运行命令或排查报错（或输入 / 选择技能）…"
                    : workspace === "spectroscopy" || workspace === "hplc"
                      ? "拖入 RAR/ZIP/PDF/XLSX、多厂商色谱数据或用自然语言生成产率趋势曲线…"
                      : workspace === "experiment"
                        ? "输入化学实验研究目标（自动按需编排 Literature / Design / Spectrum / Optimization / Separate）…"
                      : workspace === "literature"
                        ? "用自然语言调用 PaperSearch 检索多源文献、核验 DOI、查正文片段或期刊 IF/分区…"
                        : `在「${meta.badge}」直接用自然语言调用任意技能，或输入 / 选择技能…`
                }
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
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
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
                    <strong>可用技能（自然语言亦可直接调用）</strong>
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
                    {!skillOptions.length && <p>没有匹配的斜杠命令，可直接自然语言发送。</p>}
                  </div>
                </section>
              )}

              {activeDrawingFile && (
                <div className="workspace-ai-dock-attachment">
                  <Icon name="drawing" size={13} />
                  <strong>{activeDrawingFile.name}</strong>
                  <button
                    type="button"
                    aria-label="移除 ChemDraw 附件"
                    onClick={() => setDrawingAttachment(undefined)}
                  >
                    ×
                  </button>
                </div>
              )}

              {activeHplcUploads && (
                <div className="workspace-ai-dock-attachment">
                  <Icon name="chart" size={13} />
                  <strong>{activeHplcUploads.label}</strong>
                  <span>{formatUploadBytes(activeHplcUploads.totalBytes)}</span>
                  <button
                    type="button"
                    aria-label="移除 HPLC 附件"
                    onClick={() => setHplcAttachment(undefined)}
                  >
                    ×
                  </button>
                </div>
              )}

              <div className="workspace-ai-dock-toolbar">
                <button
                  type="button"
                  className="composer-action"
                  aria-expanded={pickerOpen}
                  title="选择或插入技能命令"
                  onClick={() => {
                    setDismissedSlash(true);
                    setShowContextControls(false);
                    setShowSkills(!pickerOpen);
                  }}
                >
                  <Icon name="spark" size={14} />
                  <span>{draftInvocation?.skill.command ?? "技能"}</span>
                </button>

                <button
                  type="button"
                  className="composer-action"
                  disabled={busyHere || projectUnavailable}
                  title="附加 HPLC 数据包 (.rar/.zip/.pdf/.xlsx) 或 ChemDraw (.cdx/.cdxml)"
                  onClick={() =>
                    workspace === "drawing" || draftInvocation?.skill.id === "draw"
                      ? drawingPickerRef.current?.click()
                      : hplcPickerRef.current?.click()
                  }
                >
                  <Icon name="import" size={14} />
                  <span>
                    {workspace === "drawing" || draftInvocation?.skill.id === "draw"
                      ? "CDX"
                      : "附件"}
                  </span>
                </button>

                <input
                  ref={hplcPickerRef}
                  type="file"
                  multiple
                  hidden
                  accept=".rar,.zip,.7z,.pdf,.xlsx,.xls,.csv,.png,.cdx,.cdxml"
                  onChange={(event) => {
                    const picked = [...(event.currentTarget.files ?? [])];
                    event.currentTarget.value = "";
                    if (!picked.length) return;
                    if (
                      picked.length === 1 &&
                      /\.(?:cdx|cdxml)$/i.test(picked[0].name)
                    ) {
                      setDrawingAttachment({ projectID, file: picked[0] });
                      return;
                    }
                    void runSafely(async () => {
                      const uploads = await filesToHplcUploads(picked);
                      stageHplcUploads(uploads);
                    });
                  }}
                />
                <input
                  ref={drawingPickerRef}
                  type="file"
                  hidden
                  accept=".cdx,.cdxml"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) setDrawingAttachment({ projectID, file });
                    event.currentTarget.value = "";
                  }}
                />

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
                    className="button primary-button compact-button"
                    disabled={!canSend}
                    title="发送（Enter）"
                  >
                    发送
                  </button>
                )}
              </div>
            </form>
          </div>
        </>
      )}

      {dragOver && (
        <div className="workspace-ai-dock-drop-overlay">
          松开以将 HPLC 数据包 (.rar / .zip / .pdf / .xlsx) 或 ChemDraw 图稿 (.cdx / .cdxml) 附加到 AI 对话
        </div>
      )}
    </aside>
  );
}

function DockMessageCard({
  message,
  status,
  projectID,
  hplcAPI,
  onOpenResearchRun,
  onOpenDrawing,
  onOpenCitation,
  onOpenHplcBatch,
}: {
  message: ResearchMessage;
  status: string;
  projectID: string;
  hplcAPI?: Partial<HplcAPI>;
  onOpenResearchRun(id: string): void;
  onOpenDrawing(id: string, namespace?: string): void;
  onOpenCitation(id: string): void;
  onOpenHplcBatch(batchID: string): void;
}) {
  const skill = message.skillID ? findConversationSkill(message.skillID) : undefined;
  const drawing = message.drawing;

  return (
    <article className="workspace-ai-dock-message" data-role={message.role}>
      <header>
        <strong>{message.role === "user" ? "你" : APP_NAME}</strong>
        {skill && <code>{skill.command}</code>}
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
        <div className="research-tools">
          {message.tools!.map((tool) => (
            <ToolActivityView key={tool.id} tool={tool} />
          ))}
        </div>
      )}

      {message.reasoning && (
        <details className="numeric-tool-result">
          <summary>思考摘要</summary>
          <MarkdownText text={message.reasoning} />
        </details>
      )}

      {message.content && <MarkdownText text={message.content} />}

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

      {drawing?.namespace === "reactio-draw" ? (
        <ReactioDrawingCard
          projectID={projectID}
          id={drawing.id}
          title={drawing.title}
          onOpen={() => onOpenDrawing(drawing.id, drawing.namespace)}
        />
      ) : (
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
          <span className="operation-spinner" />
          {status || "正在生成回复…"}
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
    </article>
  );
}
