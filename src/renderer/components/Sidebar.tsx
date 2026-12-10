import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  dispatchSkillRouteNavigate,
  persistSkillRouteState,
  resolveActiveNavigationForWorkspace,
  resolvePreviewSubpageToWorkspace,
  restoreSkillRouteState,
  subscribeSkillRouteNavigate,
} from "../../core/navigation";
import type { SkillManifest, SkillMenuItem } from "../../core/skills/interfaces/types";
import { skillRegistry } from "../../core/skills/registry/SkillRegistry";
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
import { LEVEL1_CATEGORIES, categoryForWorkspace } from "../modules/registry";
import type { Level1CategoryID } from "../modules/types";
import { DEFAULT_PROJECT_ID, type WorkspaceProject } from "../projects/types";
import type { ResearchConversation } from "../research/types";
import "../styles/sidebar-skills.css";
import { Icon, type IconName } from "./Icon";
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
  onCreateFolder(): void;
  onEditFolder(folderID: string): void;
  onNewConversation(): void;
  onSelectConversation(id: string): void;
  onEditConversation(conversation: ResearchConversation): void;
}

const VALID_ICON_NAMES = new Set<IconName>([
  "home",
  "flask",
  "library",
  "star",
  "network",
  "search",
  "molecule",
  "folder",
  "settings",
  "import",
  "panel",
  "document",
  "spark",
  "note",
  "close",
  "chevron",
  "warning",
  "check",
  "refresh",
  "menu",
  "chat",
  "chat-add",
  "chart",
  "spectrum",
  "drawing",
  "cube",
  "terminal",
  "wave",
]);

const ICON_SEMANTIC_ALIASES: Readonly<Record<string, IconName>> = {
  beaker: "flask",
  experiment: "flask",
  doe: "flask",
  design: "flask",
  separate: "molecule",
  optimization: "chart",
  analytics: "chart",
  calibration: "chart",
  hplc: "chart",
  chromatogram: "spectrum",
  peaks: "spectrum",
  workflow: "spark",
  deconvolution: "spark",
  agents: "network",
  graph: "network",
  history: "note",
  report: "note",
  reports: "note",
  pdf: "document",
  reader: "document",
  batch: "document",
  upload: "import",
  download: "import",
  downloads: "import",
};

function resolveSkillIcon(
  rawIcon: string | undefined,
  fallback: IconName = "spark",
): IconName {
  if (!rawIcon) return fallback;
  if (VALID_ICON_NAMES.has(rawIcon as IconName)) {
    return rawIcon as IconName;
  }
  const lower = rawIcon.trim().toLowerCase();
  return ICON_SEMANTIC_ALIASES[lower] ?? fallback;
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
  onCreateFolder,
  onEditFolder,
  onNewConversation,
  onSelectConversation,
  onEditConversation,
}: SidebarProps) {
  const navContainerRef = useRef<HTMLDivElement | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const navigationGroups = useSyncExternalStore(
    skillRegistry.subscribe,
    skillRegistry.getNavigationGroups,
    skillRegistry.getNavigationGroups,
  );

  const displayText = (raw: string) =>
    blindReview.enabled ? anonymizeText(raw) : raw;
  const displayPath = (raw: string) =>
    blindReview.enabled ? anonymizePath(raw) : raw;

  const effectiveSelectedProjectID = selectedProjectID ?? DEFAULT_PROJECT_ID;
  const activeCategory = categoryForWorkspace(workspace, activeFolderID);

  // Per-skill remembered L3 subpage so collapsing or switching skills never loses active subpage state
  const [rememberedSubpages, setRememberedSubpages] = useState<
    Record<string, string>
  >(() => {
    const restored = restoreSkillRouteState(effectiveSelectedProjectID);
    return {
      experiment: "overview",
      literature: activeLiteratureTab,
      preview: "reader",
      spectrum: workspace === "hplc" ? "hplc-analysis" : "overview",
      ...(restored?.activeSubpages ?? {}),
    };
  });

  // Sync remembered subpages when project switches
  useEffect(() => {
    const restored = restoreSkillRouteState(effectiveSelectedProjectID);
    if (restored?.activeSubpages) {
      setRememberedSubpages((current) => ({
        ...current,
        ...restored.activeSubpages,
      }));
    }
  }, [effectiveSelectedProjectID]);

  // Keep remembered literature tab synced with external Literature tab switches
  useEffect(() => {
    if (activeLiteratureTab) {
      setRememberedSubpages((current) =>
        current.literature === activeLiteratureTab
          ? current
          : { ...current, literature: activeLiteratureTab },
      );
    }
  }, [activeLiteratureTab]);

  // Sync external `illuminate:skill-route-navigate` events into remembered subpages & expansion state
  useEffect(() => {
    return subscribeSkillRouteNavigate((detail) => {
      if (detail.subpageId) {
        setRememberedSubpages((current) => ({
          ...current,
          [detail.skillId]: detail.subpageId!,
        }));
      }
      setExpandedSkills((current) =>
        current[detail.skillId]
          ? current
          : { ...current, [detail.skillId]: true },
      );
    });
  }, []);

  const mergedSubpages = useMemo<Record<string, string>>(() => {
    const next: Record<string, string> = { ...rememberedSubpages };
    for (const [skillId, subpageId] of Object.entries(
      activeSkillSubpages ?? {},
    )) {
      if (typeof subpageId === "string" && subpageId.trim()) {
        next[skillId] = subpageId.trim();
      }
    }
    return next;
  }, [rememberedSubpages, activeSkillSubpages]);

  const activeNavMatch = useMemo(
    () =>
      resolveActiveNavigationForWorkspace(workspace, {
        activeFolderId: activeFolderID,
        activeSubpages: mergedSubpages,
        activeLiteratureTab,
      }),
    [workspace, activeFolderID, mergedSubpages, activeLiteratureTab],
  );

  const [openCategories, setOpenCategories] = useState<
    Record<Level1CategoryID, boolean>
  >(() => ({
    projects: activeCategory === "projects",
    explore: activeCategory === "explore" || !activeCategory,
    data: activeCategory === "data",
    terminal: false,
  }));

  const [expandedSkills, setExpandedSkills] = useState<Record<string, boolean>>(
    () => ({
      experiment: activeNavMatch.skill?.id === "experiment",
      literature: activeNavMatch.skill?.id === "literature",
      preview: activeNavMatch.skill?.id === "preview",
      spectrum: activeNavMatch.skill?.id === "spectrum",
    }),
  );

  useEffect(() => {
    if (activeCategory && activeCategory !== "terminal") {
      setOpenCategories((current) =>
        current[activeCategory]
          ? current
          : { ...current, [activeCategory]: true },
      );
    }
  }, [activeCategory]);

  // Auto-expand an L2 multi-page skill whenever workspace enters it externally
  const activeSkillId = activeNavMatch.skill?.id;
  useEffect(() => {
    if (!activeSkillId) return;
    const skill = skillRegistry.get(activeSkillId);
    if (skill && skill.children.length > 0) {
      setExpandedSkills((current) =>
        current[activeSkillId]
          ? current
          : { ...current, [activeSkillId]: true },
      );
    }
  }, [activeSkillId]);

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

  const query = compact ? "" : historySearch.trim().toLocaleLowerCase();
  const histories = conversations.filter((conversation) => {
    const currentSource =
      conversation.id === selectedConversationID && !!conversation.context;
    if (
      !conversation.messages.length &&
      !conversation.draft.trim() &&
      !currentSource
    ) {
      return false;
    }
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

  const handleToggleCategory = (categoryID: Level1CategoryID) => {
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

  const triggerSkillNavigation = useCallback(
    (skill: SkillManifest, subpageId?: string, folderId?: string) => {
      const nextSubpages =
        subpageId && !folderId
          ? { ...mergedSubpages, [skill.id]: subpageId }
          : mergedSubpages;

      if (subpageId && !folderId) {
        setRememberedSubpages((current) => ({
          ...current,
          [skill.id]: subpageId,
        }));
      }

      let targetWorkspace = skill.workspace as WorkspaceID;
      if (skill.id === "preview") {
        targetWorkspace = folderId
          ? "library"
          : resolvePreviewSubpageToWorkspace(subpageId);
      }

      persistSkillRouteState({
        projectId: effectiveSelectedProjectID,
        workspace: targetWorkspace,
        skillId: skill.id,
        subpageId: folderId ? undefined : subpageId,
        folderId,
        activeSubpages: nextSubpages,
      });

      onSelectSkillRoute?.(skill.id, subpageId, folderId);
      dispatchSkillRouteNavigate({
        skillId: skill.id,
        ...(subpageId ? { subpageId } : {}),
        ...(folderId ? { folderId } : {}),
      });

      if (skill.id === "literature") {
        const targetTab = (subpageId ??
          mergedSubpages.literature ??
          "search") as LiteratureTabID;
        if (onSelectLiteratureTab) {
          onSelectLiteratureTab(targetTab);
        } else {
          onNavigate("literature");
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent(LITERATURE_NAV_EVENT, {
                detail: { tab: targetTab },
              }),
            );
          }
        }
        return;
      }

      if (skill.id === "preview") {
        if (folderId) {
          onNavigate("library", folderId);
        } else {
          onNavigate(resolvePreviewSubpageToWorkspace(subpageId));
        }
        return;
      }

      onNavigate(targetWorkspace);
    },
    [
      effectiveSelectedProjectID,
      mergedSubpages,
      onNavigate,
      onSelectLiteratureTab,
      onSelectSkillRoute,
    ],
  );

  const handleLevel2SkillClick = (skill: SkillManifest) => {
    if (compact) {
      onExpandCompact?.();
    }

    const hasChildren = skill.children.length > 0;
    if (!hasChildren) {
      triggerSkillNavigation(skill);
      return;
    }

    const isCurrentlyActive = activeNavMatch.skill?.id === skill.id;
    const isCurrentlyExpanded = Boolean(expandedSkills[skill.id]);

    if (isCurrentlyActive) {
      // Toggle expand/collapse smoothly WITHOUT losing the active subpage state
      setExpandedSkills((current) => ({
        ...current,
        [skill.id]: !isCurrentlyExpanded,
      }));
      return;
    }

    // Switching from another workspace/skill: expand L3 menu and restore remembered/default subpage
    setExpandedSkills((current) => ({
      ...current,
      [skill.id]: true,
    }));

    // Preserve active Preview folder if user had selected one; otherwise open remembered/default subpage
    if (skill.id === "preview" && activeFolderID && workspace === "library") {
      triggerSkillNavigation(skill, undefined, activeFolderID);
      return;
    }

    const targetSubpage =
      mergedSubpages[skill.id] ??
      skill.defaultSubpage ??
      skill.children[0]?.id;
    triggerSkillNavigation(skill, targetSubpage);
  };

  const handleLevel3SubpageClick = (
    skill: SkillManifest,
    item: SkillMenuItem,
  ) => {
    setExpandedSkills((current) =>
      current[skill.id] ? current : { ...current, [skill.id]: true },
    );
    triggerSkillNavigation(skill, item.id);
  };

  const handleMainNavKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const container = navContainerRef.current;
    if (!container) return;

    const target = event.target as HTMLElement | null;
    if (!target || target.tagName !== "BUTTON") return;

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      const visibleButtons = Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          "button:not(:disabled):not([tabindex='-1'])",
        ),
      );
      if (!visibleButtons.length) return;
      const currentIdx = visibleButtons.indexOf(target as HTMLButtonElement);
      if (currentIdx === -1) return;

      event.preventDefault();
      if (event.key === "Home") {
        visibleButtons[0]?.focus();
        return;
      }
      if (event.key === "End") {
        visibleButtons[visibleButtons.length - 1]?.focus();
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIdx =
        (currentIdx + delta + visibleButtons.length) % visibleButtons.length;
      visibleButtons[nextIdx]?.focus();
      return;
    }

    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const skillToggleId = target.dataset.skillToggle;
      if (skillToggleId) {
        const isExpanded = Boolean(expandedSkills[skillToggleId]);
        if (event.key === "ArrowRight" && !isExpanded) {
          event.preventDefault();
          setExpandedSkills((current) => ({
            ...current,
            [skillToggleId]: true,
          }));
        } else if (event.key === "ArrowLeft" && isExpanded) {
          event.preventDefault();
          setExpandedSkills((current) => ({
            ...current,
            [skillToggleId]: false,
          }));
        }
        return;
      }

      const categoryToggleId = target.dataset.categoryToggle as
        | Level1CategoryID
        | undefined;
      if (categoryToggleId && categoryToggleId !== "terminal") {
        const isOpen = Boolean(openCategories[categoryToggleId]);
        if (event.key === "ArrowRight" && !isOpen) {
          event.preventDefault();
          setOpenCategories((current) => ({
            ...current,
            [categoryToggleId]: true,
          }));
        } else if (event.key === "ArrowLeft" && isOpen) {
          event.preventDefault();
          setOpenCategories((current) => ({
            ...current,
            [categoryToggleId]: false,
          }));
        }
      }
    }
  };

  const renderPreviewFolderControls = (
    previewSkill: SkillManifest,
    isExpanded: boolean,
  ) => (
    <>
      <div className="sidebar-level3-divider" role="separator" />
      <button
        className="sidebar-nav-item sidebar-level3-button sidebar-sub-action"
        type="button"
        tabIndex={isExpanded ? 0 : -1}
        aria-label="创建文件夹"
        title="创建文献文件夹"
        onClick={onCreateFolder}
      >
        <span aria-hidden="true" className="sidebar-plus">
          ＋
        </span>
        <span className="sidebar-item-label">创建文件夹</span>
      </button>
      {folders.map((folder) => {
        const folderActive =
          workspace === "library" && activeFolderID === folder.id;
        const displayFolder = displayText(folder.name);
        return (
          <div className="folder-nav-row" key={folder.id}>
            <button
              className="sidebar-nav-item sidebar-level3-button"
              type="button"
              tabIndex={isExpanded ? 0 : -1}
              data-active={folderActive}
              data-skill-folder={folder.id}
              aria-current={folderActive ? "page" : undefined}
              title={displayFolder}
              onClick={() =>
                triggerSkillNavigation(previewSkill, undefined, folder.id)
              }
            >
              <Icon name="folder" size={14} />
              <span className="sidebar-item-label">{displayFolder}</span>
            </button>
            <button
              className="icon-button folder-edit nav-label"
              type="button"
              tabIndex={isExpanded ? 0 : -1}
              aria-label={"编辑文件夹 " + displayFolder}
              title={"编辑文件夹 " + displayFolder}
              onClick={() => onEditFolder(folder.id)}
            >
              ···
            </button>
          </div>
        );
      })}
      <div className="sidebar-level3-divider" role="separator" />
    </>
  );

  const renderSkillItem = (skill: SkillManifest) => {
    const hasChildren = skill.children.length > 0;
    const isSkillActive = activeNavMatch.skill?.id === skill.id;
    const isSkillExpanded = hasChildren && Boolean(expandedSkills[skill.id]);
    const primaryCommand = skill.commands[0];
    const skillIcon = resolveSkillIcon(skill.icon, "spark");

    const activeSubpageId = isSkillActive
      ? activeNavMatch.subpageId
      : undefined;

    return (
      <div
        className="sidebar-level2-group"
        key={skill.id}
        data-skill-id={skill.id}
        data-has-children={hasChildren}
        data-open={hasChildren ? isSkillExpanded : undefined}
      >
        <button
          className="sidebar-nav-item sidebar-sub-item sidebar-level2-button"
          type="button"
          data-skill-button={skill.id}
          data-skill-toggle={hasChildren ? skill.id : undefined}
          data-has-children={hasChildren}
          data-expanded={hasChildren ? isSkillExpanded : undefined}
          data-active={isSkillActive}
          aria-expanded={hasChildren ? isSkillExpanded : undefined}
          aria-current={
            isSkillActive
              ? !hasChildren || !isSkillExpanded
                ? "page"
                : "true"
              : undefined
          }
          aria-label={
            primaryCommand ? `${skill.name} ${primaryCommand}` : skill.name
          }
          title={
            primaryCommand
              ? `${skill.name}（${primaryCommand}）\n${skill.description}`
              : `${skill.name}\n${skill.description}`
          }
          onClick={() => handleLevel2SkillClick(skill)}
        >
          <Icon name={skillIcon} size={15} />
          <span className="sidebar-item-label">{skill.name}</span>
          <span className="sidebar-level2-meta">
            {primaryCommand && (
              <span className="sidebar-skill-cmd">{primaryCommand}</span>
            )}
            {hasChildren && (
              <Icon
                name="chevron"
                size={12}
                className="sidebar-l2-chevron"
              />
            )}
          </span>
        </button>

        {hasChildren && (
          <div
            className="sidebar-level3-collapse"
            data-open={isSkillExpanded}
            aria-hidden={!isSkillExpanded}
          >
            <div className="sidebar-level3-inner">
              <div
                className="sidebar-level3-list"
                role="group"
                aria-label={`${skill.name} 三级页面`}
              >
                {skill.id === "preview" ? (
                  <>
                    {skill.children
                      .filter((child) => child.id !== "knowledge-network")
                      .map((child) => {
                        const subActive =
                          isSkillActive &&
                          !activeFolderID &&
                          activeSubpageId === child.id;
                        const childIcon = resolveSkillIcon(
                          child.icon,
                          "document",
                        );
                        return (
                          <button
                            className="sidebar-nav-item sidebar-level3-button"
                            type="button"
                            key={child.id}
                            tabIndex={isSkillExpanded ? 0 : -1}
                            data-subpage-id={child.id}
                            data-active={subActive}
                            aria-current={subActive ? "page" : undefined}
                            aria-label={child.label}
                            title={
                              child.description
                                ? `${skill.name} · ${child.label}\n${child.description}`
                                : `${skill.name} · ${child.label}`
                            }
                            onClick={() =>
                              handleLevel3SubpageClick(skill, child)
                            }
                          >
                            <Icon name={childIcon} size={14} />
                            <span className="sidebar-item-label">
                              {child.label}
                            </span>
                          </button>
                        );
                      })}
                    {renderPreviewFolderControls(skill, isSkillExpanded)}
                    {skill.children
                      .filter((child) => child.id === "knowledge-network")
                      .map((child) => {
                        const subActive =
                          isSkillActive && activeSubpageId === child.id;
                        const childIcon = resolveSkillIcon(
                          child.icon,
                          "network",
                        );
                        return (
                          <button
                            className="sidebar-nav-item sidebar-level3-button"
                            type="button"
                            key={child.id}
                            tabIndex={isSkillExpanded ? 0 : -1}
                            data-subpage-id={child.id}
                            data-active={subActive}
                            aria-current={subActive ? "page" : undefined}
                            aria-label={child.label}
                            title={
                              child.description
                                ? `${skill.name} · ${child.label}\n${child.description}`
                                : `${skill.name} · ${child.label}`
                            }
                            onClick={() =>
                              handleLevel3SubpageClick(skill, child)
                            }
                          >
                            <Icon name={childIcon} size={14} />
                            <span className="sidebar-item-label">
                              {child.label}
                            </span>
                          </button>
                        );
                      })}
                  </>
                ) : (
                  skill.children.map((child) => {
                    const subActive =
                      isSkillActive && activeSubpageId === child.id;
                    const childIcon = resolveSkillIcon(child.icon, "spark");
                    return (
                      <button
                        className="sidebar-nav-item sidebar-level3-button"
                        type="button"
                        key={child.id}
                        tabIndex={isSkillExpanded ? 0 : -1}
                        data-subpage-id={child.id}
                        data-literature-tab={
                          skill.id === "literature" ? child.id : undefined
                        }
                        data-active={subActive}
                        aria-current={subActive ? "page" : undefined}
                        aria-label={child.label}
                        title={
                          child.description
                            ? `${skill.name} · ${child.label}\n${child.description}`
                            : `${skill.name} · ${child.label}`
                        }
                        onClick={() => handleLevel3SubpageClick(skill, child)}
                      >
                        <Icon name={childIcon} size={14} />
                        <span className="sidebar-item-label">
                          {child.label}
                        </span>
                        {child.subskillId && (
                          <span className="sidebar-subskill-pill">
                            /{child.subskillId}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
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
        <div
          ref={navContainerRef}
          className="illuminate-main-nav"
          role="list"
          aria-label="功能目录"
          onKeyDown={handleMainNavKeyDown}
        >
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
                    <span className="sidebar-item-label">{category.label}</span>
                    {category.command && (
                      <span className="sidebar-skill-cmd">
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
                  data-category-toggle={category.id}
                  data-active={categoryActive && (!isOpen || compact)}
                  data-category-active={categoryActive || undefined}
                  aria-expanded={!compact && isOpen}
                  aria-label={category.label}
                  title={category.description ?? category.label}
                  onClick={() => handleToggleCategory(category.id)}
                >
                  <Icon name={category.icon} size={17} />
                  <span className="sidebar-item-label">{category.label}</span>
                  <Icon
                    name="chevron"
                    size={13}
                    className="nav-label sidebar-chevron"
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
                      </>
                    )}

                    {category.id === "explore" &&
                      navigationGroups.explore.map((skill) =>
                        renderSkillItem(skill),
                      )}

                    {category.id === "data" &&
                      navigationGroups.data.map((skill) =>
                        renderSkillItem(skill),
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
