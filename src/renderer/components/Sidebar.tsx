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
import { SidebarToolbox } from "./SidebarToolbox";
import type { ConversationSkill } from "../research/conversationSkills";
import { DEFAULT_PROJECT_ID, type WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
import "../styles/sidebar-skills.css";
import { Icon } from "./Icon";
import { WORKSPACE_TITLES, type WorkspaceID } from "./libraryState";

export interface SidebarProps {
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
  onNewConversation(): void;
  onSelectConversation(id: string): void;
  onEditConversation(conversation: ResearchConversation, kind: "rename" | "move" | "archive"): void;
}

export function Sidebar({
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
  const [projectsOpen, setProjectsOpen] = useState(false);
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

  const more = useRef<HTMLDivElement>(null);
  const [menuID, setMenuID] = useState<string>();
  const histories = conversations.filter(conversation =>
    conversation.customTitle || conversation.messages.length || conversation.draft.trim() ||
    (conversation.id === selectedConversationID && conversation.context)
  );
  const menuChat = histories.find(c => c.id === menuID);
  function openMenu(id: string, anchor: HTMLElement) {
    const popup = more.current;
    if (!popup) return;
    const box = anchor.getBoundingClientRect();
    popup.style.left = Math.max(8, Math.min(box.right - 158, window.innerWidth - 174)) + "px";
    popup.style.top = Math.max(8, Math.min(box.bottom + 4, window.innerHeight - 144)) + "px";
    setMenuID(id);
    popup.showPopover();
    requestAnimationFrame(() => popup.querySelector("button")?.focus());
  }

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
          title="新对话（Ctrl+N）"
          disabled={!projectsReady}
          onClick={onNewConversation}
        >
          <Icon name="compose" size={17} />
          <span className="nav-label">新对话</span>
          <kbd className="nav-label">Ctrl+N</kbd>
        </button>
      </div>
      {isPreview && <div className="preview-badge">浏览器预览</div>}

      <nav className="sidebar-navigation" onKeyDown={handleNavigationKeys} aria-label="侧栏">
        <div className="sidebar-find">
          <button type="button" className="sidebar-nav-item" aria-label="搜索对话和工具"
            title="搜索对话和工具 (Ctrl+K)" onClick={onQuickFind}>
            <Icon name="search" size={17} />
            <span className="nav-label">搜索</span>
            <kbd className="nav-label">Ctrl+K</kbd>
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
        <div className="sidebar-scroll" ref={scrollRef}>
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
          <div className="illuminate-main-nav">
            <div className="sidebar-category" data-category="projects" data-open={!compact && projectsOpen}>
              <button className="sidebar-nav-item sidebar-level1-button" type="button"
                data-category-toggle="projects" data-active={workspace === "projects" && (compact || !projectsOpen)}
                aria-expanded={!compact && projectsOpen} aria-label="项目" title={compact ? "项目" : undefined}
                onClick={() => {
                  if (compact) onExpandCompact?.();
                  setProjectsOpen(compact || !projectsOpen);
                }}>
                <Icon name="folder" size={17} />
                <span className="sidebar-item-label">项目</span>
                <Icon name="chevron" size={13} className="nav-label sidebar-chevron" />
              </button>
              {!compact && (
                <div className="sidebar-subnav" inert={!projectsOpen} aria-hidden={!projectsOpen}
                  role="group" aria-label="项目列表">
                  {activeProjects.map((project) => {
                    const isSelectedProject =
                      effectiveSelectedProjectID === project.id;
                    const itemActive =
                      workspace === "projects" &&
                      !projectOverview &&
                      isSelectedProject;
                    const isUserProject =
                      project.id !== DEFAULT_PROJECT_ID;
                    const displayProjectName = displayText(project.name);
                    return (
                      <div className="folder-nav-row" key={project.id}>
                        <button
                          className="sidebar-nav-item sidebar-sub-item sidebar-level2-button"
                          type="button"
                          data-active={itemActive}
                          aria-current={itemActive ? "page" : undefined}
                          title={
                            project.localFolderPath
                              ? `${displayProjectName}\n本地目录：${displayPath(project.localFolderPath)}`
                              : displayProjectName
                          }
                          onClick={() => {
                            if (onSelectProject) {
                              onSelectProject(project.id);
                            } else {
                              onNavigate("projects");
                            }
                          }}
                        >
                          <Icon name="folder" size={15} />
                          <span className="sidebar-item-label">
                            {displayProjectName}
                          </span>
                          {!itemActive && isSelectedProject && (
                            <span
                              className="current-project-dot nav-label"
                              title="当前活动项目"
                            />
                          )}
                        </button>
                        {isUserProject && onEditProject && (
                          <button
                            className="icon-button folder-edit nav-label"
                            type="button"
                            aria-label={"编辑项目 " + displayProjectName}
                            title={"编辑项目 " + displayProjectName}
                            onClick={() => onEditProject(project)}
                          >
                            ···
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <button
                    className="sidebar-nav-item sidebar-sub-item sidebar-level2-button sidebar-sub-action"
                    type="button"
                    aria-label="创建项目"
                    title="创建独立项目工作区"
                    disabled={!projectsReady}
                    onClick={() => {
                      if (onCreateProject) onCreateProject();
                      else onNavigate("projects");
                    }}
                  >
                    <span aria-hidden="true" className="sidebar-plus">
                      ＋
                    </span>
                    <span className="sidebar-item-label">创建项目</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {histories.length > 0 && <section className="sidebar-recent" aria-label="最近对话">
            <h2 className="sidebar-group-title nav-label">最近对话</h2>
            {histories.map((conversation) => {
              const project = projects.find(
                (item) => item.id === conversation.projectID,
              );
              const rawDetail = [project?.name, conversation.context?.title]
                .filter(Boolean)
                .join(" · ");
              const detail = rawDetail ? displayText(rawDetail) : "";
              const displayConvTitle = displayText(conversation.title);
              const active =
                workspace === "research" &&
                selectedConversationID === conversation.id;
              return (
                <div className="folder-nav-row" key={conversation.id} onContextMenu={event => {
                  event.preventDefault();
                  openMenu(conversation.id, event.currentTarget);
                }}>
                  <button
                    className="sidebar-nav-item sidebar-conversation-row"
                    type="button"
                    title={
                      detail
                        ? displayConvTitle + "\n" + detail
                        : displayConvTitle
                    }
                    aria-label={displayConvTitle}
                    aria-current={active ? "page" : undefined}
                    data-active={active}
                    onClick={() => onSelectConversation(conversation.id)}
                  >
                    <Icon name="chat" size={15} />
                    <span className="nav-label">{displayConvTitle}</span>
                    {conversation.id === busyConversationID && (
                      <span className="operation-spinner" aria-label="正在回复" />
                    )}
                  </button>
                  <button
                    className="icon-button folder-edit nav-label"
                    type="button"
                    aria-label={"管理对话 " + displayConvTitle}
                    title="管理对话"
                    aria-controls="chat-actions"
                    aria-expanded={menuID === conversation.id}
                    onClick={event => openMenu(conversation.id, event.currentTarget)}
                  >
                    ···
                  </button>
                </div>
              );
            })}
          </section>}
        </div>
      </nav>
      <div id="chat-actions" popover="auto" className="chat-actions-popup" ref={more}
        role="group" aria-label="管理对话"
        onToggle={event => { if (event.newState === "closed") setMenuID(undefined); }}>
        {menuChat && (["rename", "move", "archive"] as const).map(kind => (
          <button type="button" key={kind} disabled={menuChat.id === busyConversationID}
            data-danger={kind === "archive"} onClick={() => {
              more.current?.hidePopover();
              onEditConversation(menuChat, kind);
            }}>
            <Icon name={kind === "rename" ? "note" : kind === "move" ? "folder" : "close"} size={15}/>
            {kind === "rename" ? "重命名" : kind === "move" ? "移动到项目" : "删除对话"}
          </button>
        ))}
      </div>
      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-nav-item"
          onClick={onOpenSettings}
          title="设置（Ctrl+,）"
          aria-label="设置"
        >
          <Icon name="settings" />
          <span className="nav-label">设置</span>
          <kbd className="nav-label">Ctrl+,</kbd>
        </button>
      </div>
    </aside>
  );
}
