import { UpdateButton } from "./SoftwareUpdate";
import type { UpdateStatus } from "../../shared/softwareUpdate";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import { APP_NAME } from "../../shared/brand";
import { BrandMark } from "./BrandMark";
import type { LiteratureTabID } from "../../shared/literature/types";
import type { PaperFolder } from "../../shared/models";
import { SidebarLibrary } from "./SidebarLibrary";
import { SidebarToolbox } from "./SidebarToolbox";
import type { ConversationSkill } from "../research/conversationSkills";
import { DEFAULT_PROJECT_ID, type WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
import "../styles/sidebar-skills.css";
import { Icon } from "./Icon";
import { WORKSPACE_TITLES, type WorkspaceID } from "./libraryState";

export interface SidebarProps {
  updateState?:UpdateStatus;
  onOpenUpdates?():void;
  workspace: WorkspaceID;
  compact: boolean;
  activeFolderID?: string;
  folders: readonly PaperFolder[];
  isPreview: boolean;
  projects: readonly WorkspaceProject[];
  selectedProjectID?: string;
  projectOverview?: boolean;
  projectsReady: boolean;
  conversations: readonly ResearchConversation[];
  selectedConversationID?: string;
  busyConversationID?: string;
  activeLiteratureTab?: LiteratureTabID;
  activeSkillSubpages?: Partial<Record<string, string>>;
  onSelectLiteratureTab?: (tab: LiteratureTabID) => void;
  onSelectSkillRoute?: (
    skillId: string,
    subpageId?: string,
    folderId?: string,
  ) => void;
  onNavigate(workspace: WorkspaceID, folderID?: string): void;
  onSelectProject?(projectID: string): void;
  onCreateProject?(): void;
  onEditProject?(project: WorkspaceProject): void;
  onExpandCompact?(): void;
  onOpenSettings(): void;
  onQuickFind(): void;
  onTool(skill: ConversationSkill): void;
  onCreateFolder(): void;
  onEditFolder(folderID: string): void;
  onNewConversation(projectID?: string): void;
  onSelectConversation(id: string): void;
  onEditConversation(conversation: ResearchConversation, kind: "rename" | "move" | "archive"): void;
}

export function Sidebar({
  updateState,onOpenUpdates,
  workspace,
  compact,
  activeFolderID,
  folders,
  isPreview,
  projects,
  selectedProjectID,
  projectOverview = false,
  projectsReady,
  conversations,
  selectedConversationID,
  busyConversationID,
  activeLiteratureTab = "search",
  activeSkillSubpages,
  onSelectLiteratureTab,
  onSelectSkillRoute,
  onNavigate,
  onSelectProject,
  onCreateProject,
  onEditProject,
  onExpandCompact,
  onOpenSettings,
  onQuickFind,
  onTool,
  onCreateFolder,
  onEditFolder,
  onNewConversation,
  onSelectConversation,
  onEditConversation,
}: SidebarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [inlineOpen, setInlineOpen] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const toolboxOpen = compact ? popupOpen : inlineOpen;
  useEffect(() => { setPopupOpen(false); }, [compact]);
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const displayText = (raw: string) =>
    blindReview.enabled ? anonymizeText(raw) : raw;
  const displayPath = (raw: string) =>
    blindReview.enabled ? anonymizePath(raw) : raw;

  const effectiveSelectedProjectID = selectedProjectID ?? DEFAULT_PROJECT_ID;

  const activeProjects = useMemo(() => {
    const nonArchived = projects.filter((project) => !project.archivedAt);
    const defaultProject = nonArchived.find(
      (project) => project.id === DEFAULT_PROJECT_ID,
    ) ?? {
      id: DEFAULT_PROJECT_ID,
      name: "默认工作区",
      paperFolderIDs: [],
      createdAt: 0,
      updatedAt: 0,
    };
    const userProjects = nonArchived.filter(
      (project) => project.id !== DEFAULT_PROJECT_ID,
    );
    return [defaultProject, ...userProjects];
  }, [projects]);

  const histories = conversations.filter(conversation =>
    conversation.customTitle || conversation.messages.length || conversation.draft.trim() ||
    (conversation.id === selectedConversationID && conversation.context)
  );
  const activeFolder =
    workspace === "library" && activeFolderID
      ? folders.find((folder) => folder.id === activeFolderID)
      : undefined;
  const workspaceTitle =
    workspace === "research"
      ? APP_NAME
      : activeFolder
        ? displayText(activeFolder.name)
        : WORKSPACE_TITLES[workspace];

  function dismissPopup() {
    if (panel.current?.matches(":popover-open")) panel.current.hidePopover();
  }

  function toggleInline() {
    if (!inlineOpen && scrollRef.current) scrollRef.current.scrollTop = 0;
    setInlineOpen(value => !value);
  }

  function handleNavigationKeys(event: KeyboardEvent<HTMLElement>) {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || event.altKey || event.metaKey || event.ctrlKey) return;
    const inTools = panel.current?.contains(target);
    const onTrigger = target === trigger.current;
    if ((event.key === "Escape" || (event.key === "ArrowLeft" && onTrigger)) && toolboxOpen) {
      event.preventDefault();
      if (compact) dismissPopup();
      else setInlineOpen(false);
      trigger.current?.focus();
      return;
    }
    if (onTrigger && (event.key === "ArrowRight" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (!toolboxOpen) target.click();
      requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>("[data-tool]")?.focus());
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const group = target.closest(".sidebar-level2-group");
      const toggle = group?.querySelector<HTMLButtonElement>("[data-skill-toggle]") ??
        target.closest(".sidebar-category")?.querySelector<HTMLButtonElement>("[data-category-toggle]");
      const expand = event.key === "ArrowRight";
      if (toggle && toggle.getAttribute("aria-expanded") !== String(expand)) {
        event.preventDefault();
        toggle.click();
        if (!expand) toggle.focus();
      }
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const list = compact && inTools ? panel.current! : event.currentTarget;
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>("button:enabled"))
      .filter(item => !item.closest("[inert]") && item.getClientRects().length);
    const i = buttons.indexOf(target);
    if (i < 0) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (i + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  return (
    <aside
      className="sidebar glass-surface"
      id="main-navigation"
      aria-label="主导航"
    >
      <div
        className="brand-lockup"
        title={workspaceTitle}
      >
        <BrandMark
          variant={!compact && workspace === "research" ? "lockup" : "icon"}
          size={compact ? 24 : 34}
        />
        {!compact && workspace !== "research" && (
          <strong className="workspace-title">{workspaceTitle}</strong>
        )}
      </div>

      <div className="sidebar-new-conversation">
        <button
          type="button"
          className="button primary-button"
          aria-label="新对话"
          title="新对话"
          disabled={!projectsReady}
          onClick={() => onNewConversation()}
        >
          <Icon name="compose" size={17} />
          <span className="nav-label">新对话</span>

        </button>
      </div>
      {isPreview && <div className="preview-badge">浏览器预览</div>}

      <nav className="sidebar-navigation" onKeyDown={handleNavigationKeys} aria-label="侧栏">
        <div className="sidebar-find">
          <button type="button" className="sidebar-nav-item" aria-label="搜索对话和工具"
            title="搜索对话和工具" onClick={onQuickFind}>
            <Icon name="search" size={17} />
            <span className="nav-label">搜索</span>

          </button>
          <button type="button" ref={trigger} className="sidebar-nav-item toolbox-trigger"
            aria-label={toolboxOpen ? "收起工具箱" : "打开工具箱"} title={compact ? "工具箱" : undefined}
            aria-expanded={toolboxOpen} aria-controls="sidebar-tools"
            popoverTarget={compact ? "sidebar-tools" : undefined}
            onClick={compact ? undefined : toggleInline}>
            <Icon name="grid" size={17} />
            <span className="nav-label">工具箱</span>
            <Icon name="chevron" size={13} className="nav-label sidebar-chevron" />
          </button>
        </div>
        <div className="sidebar-scroll" ref={scrollRef} data-toolbox-open={inlineOpen}>
          <div key={compact ? "popup" : "inline"} ref={panel} id="sidebar-tools"
            className="sidebar-tools" role="group" aria-label="工具箱"
            popover={compact ? "auto" : undefined} data-open={toolboxOpen}
            onToggle={event => { if (compact) setPopupOpen(event.currentTarget.matches(":popover-open")); }}
            inert={!compact && !inlineOpen} aria-hidden={!compact && !inlineOpen ? true : undefined}>
            <SidebarToolbox workspace={workspace} folders={folders} activeFolderID={activeFolderID}
              activeSkillSubpages={activeSkillSubpages} activeLiteratureTab={activeLiteratureTab}
              onTool={onTool} onPick={dismissPopup} displayText={displayText} onNavigate={onNavigate}
              onSelectLiteratureTab={onSelectLiteratureTab} onSelectSkillRoute={onSelectSkillRoute}
              onCreateFolder={onCreateFolder} onEditFolder={onEditFolder} />
          </div>
          <SidebarLibrary projects={activeProjects} histories={histories} workspace={workspace} compact={compact}
            displayText={displayText} displayPath={displayPath} projectOverview={projectOverview}
            selectedProjectID={effectiveSelectedProjectID} selectedConversationID={selectedConversationID}
            busyConversationID={busyConversationID} projectsReady={projectsReady} onNewConversation={onNewConversation}
            onExpandCompact={onExpandCompact} onEditProject={onEditProject} onCreateProject={onCreateProject}
            onSelectProject={onSelectProject} onNavigate={onNavigate} onSelectConversation={onSelectConversation}
            onEditConversation={onEditConversation}/>
        </div>
      </nav>
      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-nav-item"
          onClick={onOpenSettings}
          title="设置"
          aria-label="设置"
        >
          <Icon name="settings" />
          <span className="nav-label">设置</span>

        </button>
        {onOpenUpdates && <UpdateButton state={updateState} open={onOpenUpdates} compact={compact}/>}
      </div>
    </aside>
  );
}
