import {
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  anonymizeFolderLabel,
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../../shared/anonymize";
import { Icon, type IconName } from "../../components/Icon";
import { DEFAULT_PROJECT_ID } from "../../projects/types";

export interface WorkspaceProjectBarProject {
  paperFolderIDs?:readonly string[];
  id: string;
  name: string;
  archivedAt?: number;
  localFolderPath?: string;
}

export interface WorkspaceProjectBarController {
  projects: readonly WorkspaceProjectBarProject[];
  selectedID: string;
  selected?: WorkspaceProjectBarProject;
  ready?: boolean;
  error?: string;
  select(id: string): void;
}

export interface WorkspaceModuleChromeProps {
  projects?: WorkspaceProjectBarController;
  projectID?: string;
  projectLocalFolder?: string;
  onSelectProject?: (projectID: string) => void;
  onCreateProject?: () => void;
  onOpenProjectWorkspace?: (projectID: string) => void;
  onRevealLocalFolder?: (projectID: string, folderPath: string) => void;
  hideProjectBar?: boolean;
  projectBarActions?: ReactNode;
}

export interface WorkspaceProjectBarProps {
  title: string;
  command?: string;
  icon?: IconName;
  categoryLabel?: string;
  projects?: WorkspaceProjectBarController;
  projectID?: string;
  localFolderPath?: string;
  onSelectProject?: (projectID: string) => void;
  onCreateProject?: () => void;
  onOpenProjectWorkspace?: (projectID: string) => void;
  onRevealLocalFolder?: (projectID: string, folderPath: string) => void;
  actions?: ReactNode;
  className?: string;
}

interface LocalFolderProjectFilesAPI {
  getLocalFolder?: (projectID: string) => Promise<string | null>;
  revealLocalFolder?: (projectID: string) => Promise<void>;
  reveal?: (projectID: string) => Promise<void>;
}

const STYLE_ELEMENT_ID = "illuminate-workspace-project-bar-styles";

const WORKSPACE_MODULE_STYLES = `
.workspace-module-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.workspace-module-body {
  position: relative;
  flex: 1 1 0;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.workspace-project-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-height: 40px;
  padding: 5px 12px;
  border-bottom: 1px solid var(--content-edge, var(--line));
  background: color-mix(in srgb, var(--surface) 78%, var(--paper));
  color: var(--ink);
  font-size: 12px;
}

.workspace-project-bar-skill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 3px 9px;
  border: 1px solid color-mix(in srgb, var(--system-blue) 26%, var(--line));
  border-radius: 999px;
  background: var(--system-blue-soft);
  color: var(--system-blue-strong);
  font-weight: 620;
  line-height: 1.3;
  white-space: nowrap;
}

.workspace-project-bar-category {
  color: var(--graphite);
  font-weight: 500;
}

.workspace-project-bar-command {
  padding: 1px 5px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--surface) 72%, transparent);
  color: var(--system-blue-strong);
  font-family: Cascadia Mono, Consolas, ui-monospace, monospace;
  font-size: 11px;
  font-weight: 550;
}

.workspace-project-bar-divider {
  width: 1px;
  height: 16px;
  flex: 0 0 auto;
  background: var(--line);
}

.workspace-project-bar-selector {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.workspace-project-bar-label {
  color: var(--graphite);
  font-size: 12px;
  font-weight: 520;
  white-space: nowrap;
}

.workspace-project-bar-select {
  min-width: 126px;
  max-width: min(230px, 34vw);
  height: 28px;
  padding: 2px 8px;
  border: 1px solid var(--line-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  text-overflow: ellipsis;
}

.workspace-project-bar-select:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}

.workspace-project-bar-folder {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: min(240px, 30vw);
  height: 27px;
  padding: 2px 9px;
  border: 1px solid color-mix(in srgb, var(--signal-green) 32%, var(--line));
  border-radius: 999px;
  background: var(--signal-green-soft);
  color: var(--signal-green);
  font: inherit;
  font-size: 11.5px;
  font-weight: 560;
  cursor: pointer;
}

.workspace-project-bar-folder:hover {
  border-color: var(--signal-green);
  filter: brightness(0.98);
}

.workspace-project-bar-folder-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-project-bar-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-inline-start: auto;
}

.workspace-project-bar-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 27px;
  padding: 2px 9px;
  border: 1px solid var(--line-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  font-weight: 540;
  white-space: nowrap;
  cursor: pointer;
}

.workspace-project-bar-btn:hover:not(:disabled) {
  background: var(--hover);
  border-color: var(--system-blue);
}

.workspace-project-bar-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 27px;
  padding: 2px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--system-blue-strong);
  font: inherit;
  font-size: 12px;
  font-weight: 560;
  white-space: nowrap;
  cursor: pointer;
}

.workspace-project-bar-link:hover:not(:disabled) {
  background: var(--system-blue-soft);
  border-color: color-mix(in srgb, var(--system-blue) 25%, transparent);
}
`;

export function ensureWorkspaceModuleStyles(): void {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = WORKSPACE_MODULE_STYLES;
  document.head.appendChild(style);
}

export function folderBasename(folderPath: string): string {
  const trimmed = folderPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return folderPath.trim();
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

function getProjectFilesBridge(): LocalFolderProjectFilesAPI | undefined {
  if (typeof window === "undefined") return undefined;
  return (
    window as Window & {
      illuminate?: { projectFiles?: LocalFolderProjectFilesAPI };
    }
  ).illuminate?.projectFiles;
}

export function useProjectLocalFolder(
  projectID: string | undefined,
  knownPath?: string,
): string | undefined {
  const effectiveProjectID = projectID || DEFAULT_PROJECT_ID;
  const cleanKnown = knownPath?.trim() || undefined;
  const [fetched, setFetched] = useState<{
    projectID: string;
    path?: string;
  }>();

  useEffect(() => {
    const bridge = getProjectFilesBridge();
    if (!bridge?.getLocalFolder) {
      setFetched(undefined);
      return;
    }
    let active = true;
    const sync = () => {
      void bridge
        .getLocalFolder?.(effectiveProjectID)
        .then((resolved) => {
          if (!active) return;
          setFetched({
            projectID: effectiveProjectID,
            path: resolved?.trim() || undefined,
          });
        })
        .catch(() => {
          if (!active) return;
          setFetched(undefined);
        });
    };
    sync();
    const handleChanged = () => sync();
    window.addEventListener("illuminate:project-local-folder-changed", handleChanged);
    window.addEventListener("illuminate:workspace-documents-changed", handleChanged);
    return () => {
      active = false;
      window.removeEventListener("illuminate:project-local-folder-changed", handleChanged);
      window.removeEventListener("illuminate:workspace-documents-changed", handleChanged);
    };
  }, [effectiveProjectID, cleanKnown]);

  if (cleanKnown) return cleanKnown;
  if (fetched?.projectID === effectiveProjectID) return fetched.path;
  return undefined;
}

export function WorkspaceProjectBar({
  title,
  command,
  icon,
  categoryLabel,
  projects,
  projectID,
  localFolderPath,
  onSelectProject,
  onCreateProject,
  onOpenProjectWorkspace,
  onRevealLocalFolder,
  actions,
  className = "",
}: WorkspaceProjectBarProps) {
  ensureWorkspaceModuleStyles();
  const selectId = useId();
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );

  const activeProjects = useMemo(() => {
    const list = (projects?.projects ?? []).filter((item) => !item.archivedAt);
    const hasDefault = list.some((item) => item.id === DEFAULT_PROJECT_ID);
    const withDefault: WorkspaceProjectBarProject[] = hasDefault
      ? [...list]
      : [{ id: DEFAULT_PROJECT_ID, name: "默认工作区" }, ...list];
    return withDefault.sort((a, b) =>
      a.id === DEFAULT_PROJECT_ID ? -1 : b.id === DEFAULT_PROJECT_ID ? 1 : 0,
    );
  }, [projects?.projects]);

  const rawSelectedID = projects?.selectedID ?? projectID ?? DEFAULT_PROJECT_ID;
  const activeProjectID = activeProjects.some((item) => item.id === rawSelectedID)
    ? rawSelectedID
    : DEFAULT_PROJECT_ID;

  const selectedProject =
    (projects?.selected && !projects.selected.archivedAt ? projects.selected : undefined) ??
    activeProjects.find((item) => item.id === activeProjectID);

  const resolvedLocalFolder = useProjectLocalFolder(
    activeProjectID,
    localFolderPath ?? selectedProject?.localFolderPath,
  );

  const handleProjectChange = (nextProjectID: string) => {
    projects?.select(nextProjectID);
    onSelectProject?.(nextProjectID);
  };

  const handleRevealFolder = () => {
    if (!resolvedLocalFolder) return;
    if (onRevealLocalFolder) {
      onRevealLocalFolder(activeProjectID, resolvedLocalFolder);
      return;
    }
    const bridge = getProjectFilesBridge();
    if (bridge?.revealLocalFolder) {
      void bridge.revealLocalFolder(activeProjectID).catch(() => undefined);
    } else if (bridge?.reveal) {
      void bridge.reveal(activeProjectID).catch(() => undefined);
    }
  };

  const handleCreateProject = () => {
    if (onCreateProject) {
      onCreateProject();
      return;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("illuminate:project-editor-request", {
          detail: { kind: "create" },
        }),
      );
    }
  };

  const handleOpenProjectWorkspace = () => {
    if (onOpenProjectWorkspace) {
      onOpenProjectWorkspace(activeProjectID);
      return;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("illuminate:open-workspace-document", {
          detail: {
            namespace: "notes",
            id: activeProjectID,
            projectID: activeProjectID,
          },
        }),
      );
    }
  };

  const selectDisabled = projects
    ? (projects.ready === false || Boolean(projects.error))
    : !onSelectProject;

  return (
    <div role="group"
      className={`workspace-project-bar${className ? ` ${className}` : ""}`}
      aria-label={`${title} 工作区项目栏`}
    >
      <div className="workspace-project-bar-skill" title={[categoryLabel, title, command].filter(Boolean).join(" · ")}>
        {icon && <Icon name={icon} size={15} />}
        <span>{title}</span>
      </div>

      <div className="workspace-project-bar-selector">
        <label className="workspace-project-bar-label" htmlFor={selectId}>
          项目
        </label>
        <select
          id={selectId}
          aria-label="工作区所属项目"
          className="workspace-project-bar-select"
          value={activeProjectID}
          disabled={selectDisabled}
          onChange={(event) => handleProjectChange(event.target.value)}
        >
          {activeProjects.map((project) => (
            <option key={project.id} value={project.id}>
              {blindReview.enabled ? anonymizeText(project.name) : project.name}
            </option>
          ))}
        </select>
      </div>

      {resolvedLocalFolder && (
        <button
          type="button"
          className="workspace-project-bar-folder"
          title={`打开关联本地目录：${
            blindReview.enabled
              ? anonymizePath(resolvedLocalFolder)
              : resolvedLocalFolder
          }`}
          onClick={handleRevealFolder}
        >
          <Icon name="folder" size={13} />
          <span className="workspace-project-bar-folder-text">
            本地目录:{" "}
            {blindReview.enabled
              ? anonymizeFolderLabel(resolvedLocalFolder)
              : folderBasename(resolvedLocalFolder)}
          </span>
        </button>
      )}

      <div className="workspace-project-bar-actions">
        <button
          type="button"
          className="workspace-project-bar-btn"
          aria-label="新建项目"
          title="新建项目"
          onClick={handleCreateProject}
        >
          <span aria-hidden="true" style={{ fontSize: 18 }}>＋</span>
        </button>
        <button
          type="button"
          className="workspace-project-bar-link"
          aria-label="进入项目工作区"
          title="进入项目工作区"
          onClick={handleOpenProjectWorkspace}
        >
          <Icon name="folder" size={15} />
        </button>
        {actions}
      </div>
    </div>
  );
}

export function WorkspaceModuleShell({
  title,
  command,
  icon,
  categoryLabel,
  chrome,
  children,
  className = "",
}: {
  title: string;
  command?: string;
  icon?: IconName;
  categoryLabel?: string;
  chrome?: WorkspaceModuleChromeProps;
  children: ReactNode;
  className?: string;
}) {
  ensureWorkspaceModuleStyles();
  return (
    <div className={`workspace-module-shell${className ? ` ${className}` : ""}`}>
      {!chrome?.hideProjectBar && (
        <WorkspaceProjectBar
          title={title}
          command={command}
          icon={icon}
          categoryLabel={categoryLabel}
          projects={chrome?.projects}
          projectID={chrome?.projectID}
          localFolderPath={chrome?.projectLocalFolder}
          onSelectProject={chrome?.onSelectProject}
          onCreateProject={chrome?.onCreateProject}
          onOpenProjectWorkspace={chrome?.onOpenProjectWorkspace}
          onRevealLocalFolder={chrome?.onRevealLocalFolder}
          actions={chrome?.projectBarActions}
        />
      )}
      <div className="workspace-module-body">{children}</div>
    </div>
  );
}
