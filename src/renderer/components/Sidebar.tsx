import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import { APP_NAME, BRAND_ASSET } from "../../shared/brand";
import type { LiteratureTabID } from "../../shared/literature/types";
import type { PaperFolder } from "../../shared/models";
import { LITERATURE_NAV_EVENT } from "../modules/literature";
import {
  DATA_MODULES,
  EXPLORE_MODULES,
  LEVEL1_CATEGORIES,
  LITERATURE_SUBMODULES,
  PREVIEW_KNOWLEDGE_ITEM,
  PREVIEW_READER_MODULE,
  categoryForWorkspace,
} from "../modules/registry";
import type { ModuleCategoryID, SkillModuleDefinition } from "../modules/types";
import { DEFAULT_PROJECT_ID, type WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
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
  onSelectLiteratureTab?: (tab: LiteratureTabID) => void;
  onNavigate(workspace: WorkspaceID, folderID?: string): void;
  onSelectProject?(projectID: string): void;
  onCreateProject?(): void;
  onEditProject?(project: WorkspaceProject): void;
  onExpandCompact?(): void;
  onOpenSettings(): void;
  onCreateFolder(): void;
  onEditFolder(folderID: string): void;
  onNewConversation(): void;
  onSelectConversation(id: string): void;
  onEditConversation(conversation: ResearchConversation): void;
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
  onSelectLiteratureTab,
  onNavigate,
  onSelectProject,
  onCreateProject,
  onEditProject,
  onExpandCompact,
  onOpenSettings,
  onCreateFolder,
  onEditFolder,
  onNewConversation,
  onSelectConversation,
  onEditConversation,
}: SidebarProps) {
  const [historySearch, setHistorySearch] = useState("");
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
  );
  const displayText = (raw: string) =>
    blindReview.enabled ? anonymizeText(raw) : raw;
  const displayPath = (raw: string) =>
    blindReview.enabled ? anonymizePath(raw) : raw;
  const activeCategory = categoryForWorkspace(workspace, activeFolderID);

  const [openCategories, setOpenCategories] = useState<
    Record<ModuleCategoryID, boolean>
  >(() => ({
    projects: activeCategory === "projects",
    explore: activeCategory === "explore" || !activeCategory,
    data: activeCategory === "data",
    literature: activeCategory === "literature",
    preview: activeCategory === "preview",
    terminal: false,
  }));

  useEffect(() => {
    if (activeCategory && activeCategory !== "terminal") {
      setOpenCategories((current) =>
        current[activeCategory]
          ? current
          : { ...current, [activeCategory]: true },
      );
    }
  }, [activeCategory]);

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

  const effectiveSelectedProjectID = selectedProjectID ?? DEFAULT_PROJECT_ID;

  const query = compact ? "" : historySearch.trim().toLocaleLowerCase();
  const histories = conversations.filter((conversation) => {
    const currentSource =
      conversation.id === selectedConversationID && !!conversation.context;
    if (
      !conversation.messages.length &&
      !conversation.draft.trim() &&
      !currentSource
    )
      return false;
    if (!query) return true;
    const text =
      conversation.title +
      " " +
      (conversation.context?.title ?? "") +
      " " +
      conversation.messages.map((message) => message.content).join(" ");
    return text.toLocaleLowerCase().includes(query);
  });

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

  const handleToggleCategory = (categoryID: ModuleCategoryID) => {
    if (compact) {
      onExpandCompact?.();
      setOpenCategories((current) => ({ ...current, [categoryID]: true }));
      return;
    }
    setOpenCategories((current) => ({
      ...current,
      [categoryID]: !current[categoryID],
    }));
  };

  const handleLiteratureSubmoduleClick = (tab: LiteratureTabID) => {
    if (onSelectLiteratureTab) {
      onSelectLiteratureTab(tab);
      return;
    }
    onNavigate("literature");
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(LITERATURE_NAV_EVENT, {
          detail: { tab },
        }),
      );
    }
  };

  const isSkillModuleActive = (mod: SkillModuleDefinition): boolean => {
    if (mod.id === "literature") {
      return workspace === "literature";
    }
    if (mod.id === "preview") {
      return (
        (workspace === "library" && !activeFolderID) ||
        workspace === "favorites"
      );
    }
    if (mod.id === "research") {
      return workspace === "research-runs" || workspace === "reaction";
    }
    return workspace === mod.workspace;
  };

  return (
    <aside
      className="sidebar glass-surface"
      id="main-navigation"
      aria-label="主导航"
    >
      <div
        className="brand-lockup"
        data-workspace-title={workspace !== "research"}
        title={workspaceTitle}
      >
        <img
          className="illuminate-logo"
          src={BRAND_ASSET}
          alt={compact ? workspaceTitle : ""}
          width="34"
          height="34"
        />
        <div className="brand-copy">
          <strong>{workspaceTitle}</strong>
        </div>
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
          <Icon name="chat-add" size={16} />
          <span className="nav-label">新对话</span>
          <kbd className="nav-label">Ctrl+N</kbd>
        </button>
      </div>
      {isPreview && <div className="preview-badge">浏览器预览</div>}

      <nav className="sidebar-navigation">
        <div className="illuminate-main-nav" role="list" aria-label="功能目录">
          {LEVEL1_CATEGORIES.map((category) => {
            const categoryActive = activeCategory === category.id;
            if (category.mode === "direct") {
              const targetWorkspace = category.workspace ?? "terminal";
              const directActive = workspace === targetWorkspace;
              return (
                <div
                  className="sidebar-category"
                  data-category={category.id}
                  key={category.id}
                  role="listitem"
                >
                  <button
                    className="sidebar-nav-item sidebar-level1-button"
                    type="button"
                    data-active={directActive}
                    aria-current={directActive ? "page" : undefined}
                    aria-label={category.label}
                    title={category.description ?? category.label}
                    onClick={() => onNavigate(targetWorkspace)}
                  >
                    <Icon name={category.icon} size={17} />
                    <span className="nav-label">{category.label}</span>
                    {category.command && (
                      <span className="nav-label sidebar-skill-cmd">
                        {category.command}
                      </span>
                    )}
                  </button>
                </div>
              );
            }

            const isOpen = openCategories[category.id];
            return (
              <div
                className="sidebar-category"
                data-category={category.id}
                data-open={isOpen}
                key={category.id}
                role="listitem"
              >
                <button
                  className="sidebar-nav-item sidebar-level1-button"
                  type="button"
                  data-active={categoryActive && (!isOpen || compact)}
                  data-category-active={categoryActive || undefined}
                  aria-expanded={!compact && isOpen}
                  aria-label={category.label}
                  title={category.description ?? category.label}
                  onClick={() => handleToggleCategory(category.id)}
                >
                  <Icon name={category.icon} size={17} />
                  <span className="nav-label">{category.label}</span>
                  {category.command && (
                    <span className="nav-label sidebar-skill-cmd">
                      {category.command}
                    </span>
                  )}
                  <Icon
                    name="chevron"
                    size={13}
                    className="nav-label sidebar-chevron"
                    style={category.command ? { marginLeft: 2 } : undefined}
                  />
                </button>

                {!compact && isOpen && (
                  <div
                    className="sidebar-subnav"
                    role="group"
                    aria-label={`${category.label} 二级目录`}
                  >
                    {category.id === "projects" && (
                      <>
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
                                className="sidebar-nav-item sidebar-sub-item"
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
                                <span className="nav-label">{displayProjectName}</span>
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
                          className="sidebar-nav-item sidebar-sub-item sidebar-sub-action"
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
                          <span className="nav-label">创建项目</span>
                        </button>
                      </>
                    )}

                    {category.id === "explore" &&
                      EXPLORE_MODULES.map((mod) => {
                        const active = isSkillModuleActive(mod);
                        return (
                          <button
                            className="sidebar-nav-item sidebar-sub-item"
                            type="button"
                            key={mod.id}
                            data-active={active}
                            aria-current={active ? "page" : undefined}
                            aria-label={`${mod.label} ${mod.command}`}
                            title={`${mod.title}（${mod.command}）\n${mod.description}`}
                            onClick={() => onNavigate(mod.workspace)}
                          >
                            <Icon name={mod.icon} size={15} />
                            <span className="nav-label">{mod.label}</span>
                            <span className="nav-label sidebar-skill-cmd">
                              {mod.command}
                            </span>
                          </button>
                        );
                      })}

                    {category.id === "data" &&
                      DATA_MODULES.map((mod) => {
                        const active = isSkillModuleActive(mod);
                        return (
                          <button
                            className="sidebar-nav-item sidebar-sub-item"
                            type="button"
                            key={mod.id}
                            data-active={active}
                            aria-current={active ? "page" : undefined}
                            aria-label={`${mod.label} ${mod.command}`}
                            title={`${mod.title}（${mod.command}）\n${mod.description}`}
                            onClick={() => onNavigate(mod.workspace)}
                          >
                            <Icon name={mod.icon} size={15} />
                            <span className="nav-label">{mod.label}</span>
                            <span className="nav-label sidebar-skill-cmd">
                              {mod.command}
                            </span>
                          </button>
                        );
                      })}

                    {category.id === "literature" &&
                      LITERATURE_SUBMODULES.map((sub) => {
                        const subActive =
                          workspace === "literature" &&
                          activeLiteratureTab === sub.id;
                        return (
                          <button
                            className="sidebar-nav-item sidebar-sub-item"
                            type="button"
                            key={sub.id}
                            data-literature-tab={sub.id}
                            data-active={subActive}
                            aria-current={subActive ? "page" : undefined}
                            aria-label={sub.label}
                            title={`Literature · ${sub.label}\n${sub.subtitle}`}
                            onClick={() => handleLiteratureSubmoduleClick(sub.id)}
                          >
                            <Icon name={sub.icon} size={15} />
                            <span className="nav-label">{sub.label}</span>
                          </button>
                        );
                      })}

                    {category.id === "preview" && (
                      <>
                        <button
                          className="sidebar-nav-item sidebar-sub-item"
                          type="button"
                          data-active={workspace === "library" && !activeFolderID}
                          aria-current={
                            workspace === "library" && !activeFolderID
                              ? "page"
                              : undefined
                          }
                          aria-label="PDF 阅读器 /preview"
                          title={`PDF 阅读器（${PREVIEW_READER_MODULE.command}）\n${PREVIEW_READER_MODULE.description}`}
                          onClick={() => onNavigate("library")}
                        >
                          <Icon name="document" size={15} />
                          <span className="nav-label">PDF 阅读器</span>
                          <span className="nav-label sidebar-skill-cmd">
                            {PREVIEW_READER_MODULE.command}
                          </span>
                        </button>
                        <button
                          className="sidebar-nav-item sidebar-sub-item"
                          type="button"
                          data-active={workspace === "favorites"}
                          aria-current={
                            workspace === "favorites" ? "page" : undefined
                          }
                          aria-label="收藏文献"
                          title="快速阅读与对比已收藏的重点文献"
                          onClick={() => onNavigate("favorites")}
                        >
                          <Icon name="star" size={15} />
                          <span className="nav-label">收藏文献</span>
                        </button>
                        <button
                          className="sidebar-nav-item sidebar-sub-item sidebar-sub-action"
                          type="button"
                          aria-label="创建文件夹"
                          title="创建文献文件夹"
                          onClick={onCreateFolder}
                        >
                          <span aria-hidden="true" className="sidebar-plus">
                            ＋
                          </span>
                          <span className="nav-label">创建文件夹</span>
                        </button>
                        {folders.map((folder) => {
                          const folderActive =
                            workspace === "library" &&
                            activeFolderID === folder.id;
                          const displayFolder = displayText(folder.name);
                          return (
                            <div className="folder-nav-row" key={folder.id}>
                              <button
                                className="sidebar-nav-item sidebar-sub-item"
                                type="button"
                                data-active={folderActive}
                                aria-current={folderActive ? "page" : undefined}
                                title={displayFolder}
                                onClick={() => onNavigate("library", folder.id)}
                              >
                                <Icon name="folder" size={15} />
                                <span className="nav-label">{displayFolder}</span>
                              </button>
                              <button
                                className="icon-button folder-edit nav-label"
                                type="button"
                                aria-label={"编辑文件夹 " + displayFolder}
                                title={"编辑文件夹 " + displayFolder}
                                onClick={() => onEditFolder(folder.id)}
                              >
                                ···
                              </button>
                            </div>
                          );
                        })}
                        <button
                          className="sidebar-nav-item sidebar-sub-item"
                          type="button"
                          data-active={
                            workspace === PREVIEW_KNOWLEDGE_ITEM.workspace
                          }
                          aria-current={
                            workspace === PREVIEW_KNOWLEDGE_ITEM.workspace
                              ? "page"
                              : undefined
                          }
                          aria-label={PREVIEW_KNOWLEDGE_ITEM.label}
                          title={PREVIEW_KNOWLEDGE_ITEM.description}
                          onClick={() =>
                            onNavigate(PREVIEW_KNOWLEDGE_ITEM.workspace)
                          }
                        >
                          <Icon
                            name={PREVIEW_KNOWLEDGE_ITEM.icon}
                            size={15}
                          />
                          <span className="nav-label">
                            {PREVIEW_KNOWLEDGE_ITEM.label}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <section className="sidebar-recent" aria-label="最近对话">
          <h2 className="sidebar-group-title nav-label">最近对话</h2>
          {(conversations.length > 7 || historySearch) && (
            <input
              className="nav-label sidebar-history-search"
              value={historySearch}
              aria-label="搜索对话"
              placeholder="搜索对话"
              onChange={(event) => setHistorySearch(event.target.value)}
            />
          )}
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
              <div className="folder-nav-row" key={conversation.id}>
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
                  aria-label={"重命名对话 " + displayConvTitle}
                  onClick={() => onEditConversation(conversation)}
                >
                  ···
                </button>
              </div>
            );
          })}
          {!histories.length && (
            <p className="sidebar-empty nav-label">
              {query ? "没有匹配的对话" : "暂无对话"}
            </p>
          )}
        </section>
      </nav>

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
