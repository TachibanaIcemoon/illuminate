import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import { APP_NAME } from "../../shared/brand";
import type { LiteratureTabID } from "../../shared/literature/types";
import type { PaperFolder } from "../../shared/models";
import { DEFAULT_PROJECT_ID, type WorkspaceProject } from "../projects/types";
import type { ConversationSkill } from "../research/conversationSkills";
import type { ResearchConversation } from "../research/types";
import "../styles/sidebar-skills.css";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icon";
import { WORKSPACE_TITLES, type WorkspaceID } from "./libraryState";
import {
  SECTION_COLOR_PALETTE,
  useSidebarSections,
  type CustomSidebarSection,
} from "./sidebarSections";
import { SidebarToolbox } from "./SidebarToolbox";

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
  onNewConversationInProject?: (projectID: string) => void;
  onSelectConversation(id: string): void;
  onEditConversation(
    conversation: ResearchConversation,
    kind: "rename" | "move" | "archive",
  ): void;
}

type ContextMenuTarget =
  | { kind: "conversation"; id: string }
  | { kind: "project"; id: string };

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
  onNewConversationInProject,
  onSelectConversation,
  onEditConversation,
}: SidebarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);

  const [inlineOpen, setInlineOpen] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const toolboxOpen = compact ? popupOpen : inlineOpen;

  const {
    state: sectionState,
    setViewMode,
    createSection,
    updateSection,
    removeSection,
    togglePinConversation,
    togglePinProject,
    assignConversationSection,
    assignProjectSection,
    toggleBlockCollapsed,
    toggleProjectExpanded,
  } = useSidebarSections();

  const [sectionEditor, setSectionEditor] = useState<{
    mode: "create" | "edit";
    sectionId?: string;
    name: string;
    color: string;
  }>();
  const [menuTarget, setMenuTarget] = useState<ContextMenuTarget>();

  useEffect(() => {
    setPopupOpen(false);
  }, [compact]);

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

  const histories = useMemo(
    () =>
      conversations.filter(
        (conversation) =>
          !conversation.archivedAt &&
          (conversation.customTitle ||
            conversation.messages.length > 0 ||
            conversation.draft.trim().length > 0 ||
            (conversation.id === selectedConversationID && conversation.context)),
      ),
    [conversations, selectedConversationID],
  );

  const threadsByProject = useMemo(() => {
    const map = new Map<string, ResearchConversation[]>();
    for (const conv of histories) {
      const list = map.get(conv.projectID) ?? [];
      list.push(conv);
      map.set(conv.projectID, list);
    }
    return map;
  }, [histories]);

  const pinnedProjects = useMemo(
    () =>
      activeProjects.filter((p) => sectionState.pinnedProjectIDs.includes(p.id)),
    [activeProjects, sectionState.pinnedProjectIDs],
  );
  const pinnedConversations = useMemo(
    () =>
      histories.filter((c) => sectionState.pinnedConversationIDs.includes(c.id)),
    [histories, sectionState.pinnedConversationIDs],
  );

  const menuChat =
    menuTarget?.kind === "conversation"
      ? histories.find((c) => c.id === menuTarget.id)
      : undefined;
  const menuProject =
    menuTarget?.kind === "project"
      ? activeProjects.find((p) => p.id === menuTarget.id)
      : undefined;

  function openContextMenu(target: ContextMenuTarget, anchor: HTMLElement) {
    const popup = more.current;
    if (!popup) return;
    const box = anchor.getBoundingClientRect();
    popup.style.left =
      Math.max(8, Math.min(box.right - 168, window.innerWidth - 204)) + "px";
    popup.style.top =
      Math.max(8, Math.min(box.bottom + 4, window.innerHeight - 260)) + "px";
    setMenuTarget(target);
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
    setInlineOpen((value) => !value);
  }

  function handleSaveSectionEditor(event: FormEvent) {
    event.preventDefault();
    if (!sectionEditor) return;
    const clean = sectionEditor.name.trim();
    if (!clean) return;
    if (sectionEditor.mode === "create") {
      createSection(clean, sectionEditor.color);
    } else if (sectionEditor.sectionId) {
      updateSection(sectionEditor.sectionId, clean, sectionEditor.color);
    }
    setSectionEditor(undefined);
  }

  function handleNavigationKeys(event: KeyboardEvent<HTMLElement>) {
    const target = event.target;
    if (
      !(target instanceof HTMLButtonElement) ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    ) {
      return;
    }
    const inTools = panel.current?.contains(target);
    const onTrigger = target === trigger.current;
    if (
      (event.key === "Escape" || (event.key === "ArrowLeft" && onTrigger)) &&
      toolboxOpen
    ) {
      event.preventDefault();
      if (compact) dismissPopup();
      else setInlineOpen(false);
      trigger.current?.focus();
      return;
    }
    if (onTrigger && (event.key === "ArrowRight" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (!toolboxOpen) target.click();
      requestAnimationFrame(() =>
        panel.current?.querySelector<HTMLButtonElement>("[data-tool]")?.focus(),
      );
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const list = compact && inTools ? panel.current! : event.currentTarget;
    const buttons = Array.from(
      list.querySelectorAll<HTMLButtonElement>("button:enabled"),
    ).filter((item) => !item.closest("[inert]") && item.getClientRects().length);
    const i = buttons.indexOf(target);
    if (i < 0) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (i + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
            buttons.length;
    buttons[next]?.focus();
  }

  function renderConversationRow(conversation: ResearchConversation) {
    const project = projects.find((item) => item.id === conversation.projectID);
    const detail = [project?.name, conversation.context?.title]
      .filter(Boolean)
      .join(" · ");
    const displayConvTitle = displayText(conversation.title);
    const active =
      workspace === "research" && selectedConversationID === conversation.id;

    return (
      <div
        className="codex-row-wrap"
        key={conversation.id}
        data-active={active}
        onContextMenu={(event) => {
          event.preventDefault();
          openContextMenu(
            { kind: "conversation", id: conversation.id },
            event.currentTarget,
          );
        }}
      >
        <button
          className="codex-row-main"
          type="button"
          title={detail ? `${displayConvTitle}\n${displayText(detail)}` : displayConvTitle}
          aria-label={displayConvTitle}
          aria-current={active ? "page" : undefined}
          onClick={() => onSelectConversation(conversation.id)}
        >
          <Icon name="chat" size={14} />
          <span className="codex-row-label">{displayConvTitle}</span>
          {conversation.id === busyConversationID && (
            <span className="operation-spinner" aria-label="正在回复" />
          )}
        </button>
        <button
          className="codex-row-more folder-edit"
          type="button"
          aria-label={"管理对话 " + displayConvTitle}
          title="更多"
          aria-controls="chat-actions"
          aria-expanded={
            menuTarget?.kind === "conversation" && menuTarget.id === conversation.id
          }
          onClick={(event) =>
            openContextMenu(
              { kind: "conversation", id: conversation.id },
              event.currentTarget,
            )
          }
        >
          ···
        </button>
      </div>
    );
  }

  function renderProjectItem(project: WorkspaceProject) {
    const isSelectedProject = effectiveSelectedProjectID === project.id;
    const itemActive =
      workspace === "projects" && !projectOverview && isSelectedProject;
    const displayProjectName = displayText(project.name);
    const projectThreads = threadsByProject.get(project.id) ?? [];
    const expanded = Boolean(sectionState.expandedProjects[project.id]);

    return (
      <div
        className="codex-project-node"
        key={project.id}
        data-expanded={expanded}
      >
        <div
          className="codex-row-wrap"
          data-active={itemActive}
          onContextMenu={(event) => {
            event.preventDefault();
            openContextMenu(
              { kind: "project", id: project.id },
              event.currentTarget,
            );
          }}
        >
          <button
            type="button"
            className="codex-disclosure-btn"
            aria-label={`${expanded ? "收起" : "展开"} ${displayProjectName}`}
            aria-expanded={expanded}
            onClick={() => toggleProjectExpanded(project.id)}
          >
            <Icon name="chevron" size={11} />
          </button>
          <button
            className="codex-row-main"
            type="button"
            aria-current={itemActive ? "page" : undefined}
            title={
              project.localFolderPath
                ? `${displayProjectName}\n${displayPath(project.localFolderPath)}`
                : displayProjectName
            }
            onClick={() => {
              if (onSelectProject) onSelectProject(project.id);
              else onNavigate("projects");
            }}
          >
            <Icon name="folder" size={14} />
            <span className="codex-row-label">{displayProjectName}</span>
            {!itemActive && isSelectedProject && (
              <span className="current-project-dot" title="当前项目" />
            )}
          </button>
          <button
            className="codex-row-more"
            type="button"
            aria-label={"编辑项目 " + displayProjectName}
            title="更多"
            aria-controls="chat-actions"
            aria-expanded={
              menuTarget?.kind === "project" && menuTarget.id === project.id
            }
            onClick={(event) =>
              openContextMenu(
                { kind: "project", id: project.id },
                event.currentTarget,
              )
            }
          >
            ···
          </button>
        </div>

        <div className="codex-collapse" data-open={expanded}>
          <div className="codex-collapse-inner">
            <div className="codex-nested-threads">
              {projectThreads.slice(0, 6).map((conv) =>
                renderConversationRow(conv),
              )}
              <button
                type="button"
                className="codex-nested-add"
                disabled={!projectsReady}
                onClick={() => {
                  if (onNewConversationInProject) {
                    onNewConversationInProject(project.id);
                  } else {
                    onSelectProject?.(project.id);
                    onNewConversation();
                  }
                }}
              >
                <span>＋</span>
                <span>新对话</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderCustomSection(section: CustomSidebarSection) {
    const blockKey = `section:${section.id}`;
    const isOpen = !sectionState.collapsedBlocks[blockKey];
    const sectionProjects = activeProjects.filter(
      (p) => sectionState.projectSections[p.id] === section.id,
    );
    const sectionConversations = histories.filter(
      (c) => sectionState.conversationSections[c.id] === section.id,
    );

    return (
      <section
        className="codex-group"
        key={section.id}
        data-open={isOpen}
        aria-label={`分区 ${section.name}`}
      >
        <div className="codex-group-head">
          <button
            type="button"
            className="codex-group-toggle"
            aria-expanded={isOpen}
            onClick={() => toggleBlockCollapsed(blockKey)}
          >
            <Icon name="chevron" size={10} className="codex-group-chevron" />
            <span
              className="codex-group-dot"
              style={{ background: section.color }}
            />
            <span className="codex-group-name">{displayText(section.name)}</span>
          </button>
          <div className="codex-group-actions">
            <button
              type="button"
              className="codex-group-icon-btn"
              title="重命名分区"
              aria-label={`重命名分区 ${section.name}`}
              onClick={() =>
                setSectionEditor({
                  mode: "edit",
                  sectionId: section.id,
                  name: section.name,
                  color: section.color,
                })
              }
            >
              <Icon name="note" size={11} />
            </button>
            <button
              type="button"
              className="codex-group-icon-btn"
              title="删除分区"
              aria-label={`移除分区 ${section.name}`}
              onClick={() => removeSection(section.id)}
            >
              <Icon name="close" size={11} />
            </button>
          </div>
        </div>
        <div className="codex-collapse" data-open={isOpen}>
          <div className="codex-collapse-inner">
            {sectionState.viewMode !== "recents" &&
              sectionProjects.map((proj) => renderProjectItem(proj))}
            {sectionState.viewMode !== "projects" &&
              sectionConversations.map((conv) => renderConversationRow(conv))}
          </div>
        </div>
      </section>
    );
  }

  const projectsBlockOpen = !sectionState.collapsedBlocks.projects;
  const recentsBlockOpen = !sectionState.collapsedBlocks.recents;
  const pinnedBlockOpen = !sectionState.collapsedBlocks.pinned;

  const showProjectsBlock =
    sectionState.viewMode === "parallel" || sectionState.viewMode === "projects";
  const showRecentsBlock =
    sectionState.viewMode === "parallel" || sectionState.viewMode === "recents";

  return (
    <aside
      className="sidebar glass-surface"
      id="main-navigation"
      aria-label="主导航"
    >
      <div className="brand-lockup" title={workspaceTitle}>
        <BrandMark
          variant={!compact && workspace === "research" ? "lockup" : "icon"}
          size={compact ? 24 : 30}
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
          <Icon name="compose" size={16} />
          <span className="nav-label">新对话</span>
          <kbd className="nav-label">Ctrl+N</kbd>
        </button>
      </div>
      {isPreview && <div className="preview-badge">预览</div>}

      <nav
        className="sidebar-navigation"
        onKeyDown={handleNavigationKeys}
        aria-label="侧栏"
      >
        <div className="sidebar-find">
          <button
            type="button"
            className="sidebar-nav-item"
            aria-label="搜索对话和工具"
            title="搜索 (Ctrl+K)"
            onClick={onQuickFind}
          >
            <Icon name="search" size={16} />
            <span className="nav-label">搜索</span>
            <kbd className="nav-label">Ctrl+K</kbd>
          </button>
          <button
            type="button"
            ref={trigger}
            className="sidebar-nav-item toolbox-trigger"
            aria-label={toolboxOpen ? "收起工具箱" : "打开工具箱"}
            title={compact ? "工具箱" : undefined}
            aria-expanded={toolboxOpen}
            aria-controls="sidebar-tools"
            popoverTarget={compact ? "sidebar-tools" : undefined}
            onClick={compact ? undefined : toggleInline}
          >
            <Icon name="grid" size={16} />
            <span className="nav-label">工具箱</span>
            <Icon name="chevron" size={12} className="nav-label sidebar-chevron" />
          </button>
        </div>

        <div className="sidebar-scroll" ref={scrollRef}>
          <div
            key={compact ? "popup" : "inline"}
            ref={panel}
            id="sidebar-tools"
            className="sidebar-tools"
            role="group"
            aria-label="工具箱"
            popover={compact ? "auto" : undefined}
            data-open={toolboxOpen}
            onToggle={(event) => {
              if (compact) {
                setPopupOpen(event.currentTarget.matches(":popover-open"));
              }
            }}
            inert={!compact && !inlineOpen}
            aria-hidden={!compact && !inlineOpen ? true : undefined}
          >
            <SidebarToolbox
              workspace={workspace}
              folders={folders}
              activeFolderID={activeFolderID}
              activeSkillSubpages={activeSkillSubpages}
              activeLiteratureTab={activeLiteratureTab}
              onTool={onTool}
              onPick={dismissPopup}
              displayText={displayText}
              onNavigate={onNavigate}
              onSelectLiteratureTab={onSelectLiteratureTab}
              onSelectSkillRoute={onSelectSkillRoute}
              onCreateFolder={onCreateFolder}
              onEditFolder={onEditFolder}
            />
          </div>

          {compact ? (
            <div className="illuminate-main-nav">
              <button
                className="sidebar-nav-item sidebar-level1-button"
                type="button"
                data-active={workspace === "projects"}
                aria-label="项目"
                title="项目"
                onClick={() => {
                  onExpandCompact?.();
                  onNavigate("projects");
                }}
              >
                <Icon name="folder" size={16} />
              </button>
            </div>
          ) : (
            <>
              {/* Side-by-Side Segmented Switch: [ 项目 | 最近 ] + [ ＋ 分区 ] */}
              <div className="codex-nav-bar">
                <div
                  className="codex-seg"
                  data-mode={sectionState.viewMode}
                  role="tablist"
                  aria-label="项目与最近切换"
                >
                  <span className="codex-seg-thumb" aria-hidden="true" />
                  <button
                    type="button"
                    role="tab"
                    className="codex-seg-btn"
                    aria-selected={sectionState.viewMode !== "recents"}
                    data-active={sectionState.viewMode !== "recents"}
                    title="点击聚焦项目；再次点击并列展示项目与最近"
                    onClick={() =>
                      setViewMode(
                        sectionState.viewMode === "projects"
                          ? "parallel"
                          : "projects",
                      )
                    }
                  >
                    项目
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="codex-seg-btn"
                    aria-selected={sectionState.viewMode !== "projects"}
                    data-active={sectionState.viewMode !== "projects"}
                    title="点击聚焦最近对话；再次点击并列展示项目与最近"
                    onClick={() =>
                      setViewMode(
                        sectionState.viewMode === "recents"
                          ? "parallel"
                          : "recents",
                      )
                    }
                  >
                    最近
                  </button>
                </div>
                <button
                  type="button"
                  className="codex-new-sec-trigger"
                  aria-label="新建分区"
                  title="新建自定义分区"
                  onClick={() =>
                    setSectionEditor((prev) =>
                      prev?.mode === "create"
                        ? undefined
                        : {
                            mode: "create",
                            name: "",
                            color:
                              SECTION_COLOR_PALETTE[
                                sectionState.sections.length %
                                  SECTION_COLOR_PALETTE.length
                              ],
                          },
                    )
                  }
                >
                  ＋
                </button>
              </div>

              {sectionEditor && (
                <form
                  className="codex-sec-popover-card"
                  onSubmit={handleSaveSectionEditor}
                >
                  <input
                    autoFocus
                    maxLength={40}
                    value={sectionEditor.name}
                    onChange={(e) =>
                      setSectionEditor({ ...sectionEditor, name: e.target.value })
                    }
                    placeholder="分区名称"
                    aria-label="分区名称"
                  />
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div className="codex-sec-colors">
                      {SECTION_COLOR_PALETTE.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          className="codex-dot-choice"
                          style={{ background: hex }}
                          data-selected={sectionEditor.color === hex}
                          aria-label={hex}
                          onClick={() =>
                            setSectionEditor({ ...sectionEditor, color: hex })
                          }
                        />
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className="button secondary-button"
                        style={{ minHeight: 24, padding: "0 8px", fontSize: 11.5 }}
                        onClick={() => setSectionEditor(undefined)}
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="button primary-button"
                        style={{ minHeight: 24, padding: "0 9px", fontSize: 11.5 }}
                        disabled={!sectionEditor.name.trim()}
                      >
                        确定
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* Pinned Section */}
              {(pinnedProjects.length > 0 || pinnedConversations.length > 0) && (
                <section
                  className="codex-group"
                  data-open={pinnedBlockOpen}
                  aria-label="置顶"
                >
                  <div className="codex-group-head">
                    <button
                      type="button"
                      className="codex-group-toggle"
                      aria-expanded={pinnedBlockOpen}
                      onClick={() => toggleBlockCollapsed("pinned")}
                    >
                      <Icon name="chevron" size={10} className="codex-group-chevron" />
                      <span className="codex-group-name">置顶</span>
                    </button>
                  </div>
                  <div className="codex-collapse" data-open={pinnedBlockOpen}>
                    <div className="codex-collapse-inner">
                      {pinnedProjects.map((proj) => renderProjectItem(proj))}
                      {pinnedConversations.map((conv) =>
                        renderConversationRow(conv),
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* User Custom Sections ("分区") */}
              {sectionState.sections.map((section) =>
                renderCustomSection(section),
              )}

              {/* Peer Section 1: 项目 (Projects) */}
              {showProjectsBlock && (
                <section
                  className="codex-group sidebar-category"
                  data-category="projects"
                  data-open={projectsBlockOpen}
                  aria-label="项目分区"
                >
                  <div className="codex-group-head">
                    <button
                      type="button"
                      className="codex-group-toggle"
                      data-category-toggle="projects"
                      aria-expanded={projectsBlockOpen}
                      aria-label="项目"
                      onClick={() => toggleBlockCollapsed("projects")}
                    >
                      <Icon name="chevron" size={10} className="codex-group-chevron" />
                      <span className="codex-group-name">项目</span>
                    </button>
                    <div className="codex-group-actions">
                      <button
                        type="button"
                        className="codex-group-icon-btn"
                        aria-label="创建项目"
                        title="新建项目"
                        disabled={!projectsReady}
                        onClick={() => {
                          if (onCreateProject) onCreateProject();
                          else onNavigate("projects");
                        }}
                      >
                        ＋
                      </button>
                    </div>
                  </div>
                  <div className="codex-collapse" data-open={projectsBlockOpen}>
                    <div
                      className="codex-collapse-inner"
                      role="group"
                      aria-label="项目列表"
                    >
                      {activeProjects.map((project) =>
                        renderProjectItem(project),
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* Peer Section 2: 最近 (Recents) */}
              {showRecentsBlock && (
                <section
                  className="codex-group sidebar-recent"
                  data-open={recentsBlockOpen}
                  aria-label="最近对话"
                >
                  <div className="codex-group-head">
                    <button
                      type="button"
                      className="codex-group-toggle"
                      aria-expanded={recentsBlockOpen}
                      onClick={() => toggleBlockCollapsed("recents")}
                    >
                      <Icon name="chevron" size={10} className="codex-group-chevron" />
                      <span className="codex-group-name">最近</span>
                    </button>
                    <div className="codex-group-actions">
                      <button
                        type="button"
                        className="codex-group-icon-btn"
                        aria-label="新建对话"
                        title="新对话"
                        disabled={!projectsReady}
                        onClick={onNewConversation}
                      >
                        ＋
                      </button>
                    </div>
                  </div>
                  <div className="codex-collapse" data-open={recentsBlockOpen}>
                    <div className="codex-collapse-inner">
                      {histories.map((conversation) =>
                        renderConversationRow(conversation),
                      )}
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </nav>

      {/* Context Menu */}
      <div
        id="chat-actions"
        popover="auto"
        className="chat-actions-popup"
        ref={more}
        role="group"
        aria-label="管理菜单"
        onToggle={(event) => {
          if (event.newState === "closed") setMenuTarget(undefined);
        }}
      >
        {menuChat && (
          <>
            <button
              type="button"
              onClick={() => {
                more.current?.hidePopover();
                togglePinConversation(menuChat.id);
              }}
            >
              <Icon name="star" size={14} />
              {sectionState.pinnedConversationIDs.includes(menuChat.id)
                ? "取消置顶"
                : "置顶"}
            </button>

            {sectionState.sections.length > 0 && (
              <>
                <div className="chat-actions-divider" />
                <div className="chat-actions-label">分区</div>
                {sectionState.sections.map((sec) => {
                  const activeSec =
                    sectionState.conversationSections[menuChat.id] === sec.id;
                  return (
                    <button
                      type="button"
                      key={sec.id}
                      onClick={() => {
                        more.current?.hidePopover();
                        assignConversationSection(
                          menuChat.id,
                          activeSec ? undefined : sec.id,
                        );
                      }}
                    >
                      <span
                        className="codex-group-dot"
                        style={{ background: sec.color }}
                      />
                      <span style={{ flex: 1, textAlign: "left" }}>
                        {displayText(sec.name)}
                      </span>
                      {activeSec && <span>✓</span>}
                    </button>
                  );
                })}
              </>
            )}

            <div className="chat-actions-divider" />
            {(["rename", "move", "archive"] as const).map((kind) => (
              <button
                type="button"
                key={kind}
                disabled={menuChat.id === busyConversationID}
                data-danger={kind === "archive"}
                onClick={() => {
                  more.current?.hidePopover();
                  onEditConversation(menuChat, kind);
                }}
              >
                <Icon
                  name={
                    kind === "rename"
                      ? "note"
                      : kind === "move"
                        ? "folder"
                        : "close"
                  }
                  size={14}
                />
                {kind === "rename"
                  ? "重命名"
                  : kind === "move"
                    ? "移动到项目"
                    : "删除"}
              </button>
            ))}
          </>
        )}

        {menuProject && (
          <>
            <button
              type="button"
              onClick={() => {
                more.current?.hidePopover();
                if (onNewConversationInProject) {
                  onNewConversationInProject(menuProject.id);
                } else {
                  onSelectProject?.(menuProject.id);
                  onNewConversation();
                }
              }}
            >
              <Icon name="compose" size={14} />
              新对话
            </button>
            <button
              type="button"
              onClick={() => {
                more.current?.hidePopover();
                togglePinProject(menuProject.id);
              }}
            >
              <Icon name="star" size={14} />
              {sectionState.pinnedProjectIDs.includes(menuProject.id)
                ? "取消置顶"
                : "置顶"}
            </button>

            {sectionState.sections.length > 0 && (
              <>
                <div className="chat-actions-divider" />
                <div className="chat-actions-label">分区</div>
                {sectionState.sections.map((sec) => {
                  const activeSec =
                    sectionState.projectSections[menuProject.id] === sec.id;
                  return (
                    <button
                      type="button"
                      key={sec.id}
                      onClick={() => {
                        more.current?.hidePopover();
                        assignProjectSection(
                          menuProject.id,
                          activeSec ? undefined : sec.id,
                        );
                      }}
                    >
                      <span
                        className="codex-group-dot"
                        style={{ background: sec.color }}
                      />
                      <span style={{ flex: 1, textAlign: "left" }}>
                        {displayText(sec.name)}
                      </span>
                      {activeSec && <span>✓</span>}
                    </button>
                  );
                })}
              </>
            )}

            {menuProject.id !== DEFAULT_PROJECT_ID && onEditProject && (
              <>
                <div className="chat-actions-divider" />
                <button
                  type="button"
                  onClick={() => {
                    more.current?.hidePopover();
                    onEditProject(menuProject);
                  }}
                >
                  <Icon name="settings" size={14} />
                  项目设置
                </button>
              </>
            )}
          </>
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-nav-item"
          onClick={onOpenSettings}
          title="设置（Ctrl+,）"
          aria-label="设置"
        >
          <Icon name="settings" size={16} />
          <span className="nav-label">设置</span>
          <kbd className="nav-label">Ctrl+,</kbd>
        </button>
      </div>
    </aside>
  );
}
