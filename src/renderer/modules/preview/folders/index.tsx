import { useMemo, useState } from "react";
import type { Paper, PaperFolder } from "../../../../shared/models";
import { Icon } from "../../../components/Icon";
import type { WorkspaceID } from "../../../components/libraryState";
import {
  DEFAULT_PROJECT_ID,
  requestKnowledgeNetworkSelection,
  type WorkspaceProject,
} from "../../../projects/types";
import type { ProjectController } from "../../../projects/useProjects";
import { moduleMetaForWorkspace } from "../../registry";
import type { NonSkillModuleDefinition } from "../../types";

const folderMeta = moduleMetaForWorkspace("library", "folder");

export const moduleDefinition: NonSkillModuleDefinition = {
  id: "preview-folders",
  category: "preview",
  title: "文献文件夹",
  label: folderMeta.label,
  badge: folderMeta.badge,
  description: folderMeta.description,
  workspace: "library",
  icon: "folder",
  isSkill: false,
  command: undefined,
  quickPrompts: folderMeta.quickPrompts,
};

const STYLE_ELEMENT_ID = "illuminate-literature-folder-styles";

const LITERATURE_FOLDER_STYLES = `
.lit-folder-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--paper) 82%, var(--surface));
  color: var(--ink);
  font-size: 12px;
}
.lit-folder-header--compact {
  padding: 8px 12px;
  gap: 6px;
}
.lit-folder-header__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.lit-folder-header__identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.lit-folder-header__crumb {
  color: var(--graphite);
  font-weight: 520;
}
.lit-folder-header__title {
  margin: 0;
  font-size: 14px;
  font-weight: 660;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lit-folder-header__badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--graphite);
  font-size: 11px;
  font-weight: 560;
  font-variant-numeric: tabular-nums;
}
.lit-folder-header__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.lit-folder-header__network-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 4px 11px;
  border: 1px solid var(--system-blue);
  border-radius: 8px;
  background: var(--system-blue);
  color: #fff;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.lit-folder-header__network-btn:hover:not(:disabled) {
  background: var(--system-blue-strong);
}
.lit-folder-header__network-btn:disabled {
  opacity: 0.56;
  cursor: default;
}
.lit-folder-header__tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid var(--line-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
}
.lit-folder-header__tool-btn:hover {
  border-color: var(--system-blue);
  background: var(--hover);
}
.lit-folder-header__projects {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.lit-folder-header__projects-label {
  color: var(--graphite);
  font-size: 11.5px;
  font-weight: 580;
  white-space: nowrap;
}
.lit-folder-project-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 2px 9px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--graphite);
  font: inherit;
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
  transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
}
.lit-folder-project-pill:hover:not(:disabled) {
  border-color: var(--system-blue);
  color: var(--ink);
}
.lit-folder-project-pill[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--system-blue) 55%, var(--line));
  background: var(--system-blue-soft);
  color: var(--system-blue-strong);
  font-weight: 620;
}
.lit-folder-project-dropdown {
  position: relative;
}
.lit-folder-project-dropdown > summary {
  list-style: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 2px 9px;
  border: 1px solid var(--line-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font-size: 11.5px;
  font-weight: 560;
  cursor: pointer;
  user-select: none;
}
.lit-folder-project-dropdown > summary::-webkit-details-marker {
  display: none;
}
.lit-folder-project-popover {
  position: absolute;
  z-index: 30;
  top: calc(100% + 5px);
  left: 0;
  min-width: 230px;
  max-width: 320px;
  padding: 9px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16);
  display: grid;
  gap: 6px;
}
.lit-folder-project-popover__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 6px;
}
.lit-folder-project-popover__row:hover {
  background: var(--hover);
}
.lit-folder-project-popover__row label {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  font-size: 12px;
}
.lit-folder-project-popover__row label span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lit-folder-project-popover__jump {
  border: 0;
  background: transparent;
  color: var(--system-blue-strong);
  font-size: 11px;
  cursor: pointer;
  padding: 2px 4px;
}
.lit-folder-project-popover__footer {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--line);
}
.lit-folder-project-popover__footer button {
  border: 0;
  background: transparent;
  color: var(--system-blue-strong);
  font-size: 11px;
  font-weight: 580;
  cursor: pointer;
  padding: 2px 4px;
}
.lit-folder-header__error {
  margin: 0;
  color: var(--warning);
  font-size: 11.5px;
}
.lit-folders-manager {
  display: grid;
  gap: 14px;
  padding: 18px 20px;
  overflow: auto;
}
.lit-folders-manager__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.lit-folders-manager__head h2 {
  margin: 0;
  font-size: 18px;
}
.lit-folders-manager__grid {
  display: grid;
  gap: 10px;
}
.lit-folders-manager__card {
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  background: var(--surface);
}
`;

export function ensureLiteratureFolderStyles(): void {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = LITERATURE_FOLDER_STYLES;
  document.head.appendChild(style);
}

export const ensurePreviewFolderStyles = ensureLiteratureFolderStyles;

export function papersInFolder(
  folderID: string | undefined,
  papers: readonly Paper[],
): Paper[] {
  if (!folderID) return [...papers];
  return papers.filter((paper) => paper.folderID === folderID);
}

export function linkedProjectsForFolder(
  folderID: string,
  projects: readonly WorkspaceProject[],
): WorkspaceProject[] {
  return projects.filter(
    (project) =>
      !project.archivedAt && project.paperFolderIDs.includes(folderID),
  );
}

export type FolderProjectBindingController = Pick<
  ProjectController,
  "projects"
> &
  Partial<
    Pick<
      ProjectController,
      | "ready"
      | "error"
      | "togglePaperFolder"
      | "setPaperFolders"
      | "update"
      | "select"
    >
  >;

export interface PreviewFolderHeaderProps {
  folder: PaperFolder;
  papers: readonly Paper[];
  projects: FolderProjectBindingController;
  onCreateKnowledgeNetwork?: (folder: PaperFolder, paperIDs: string[]) => void;
  onNavigate?: (workspace: WorkspaceID, folderID?: string) => void;
  onOpenProject?: (projectID: string) => void;
  onEditFolder?: (folder: PaperFolder) => void;
  onImportPDFs?: () => void;
  compact?: boolean;
  className?: string;
}

export type LiteratureFolderHeaderProps = PreviewFolderHeaderProps;

export function PreviewFolderHeader({
  folder,
  papers,
  projects,
  onCreateKnowledgeNetwork,
  onNavigate,
  onOpenProject,
  onEditFolder,
  onImportPDFs,
  compact = false,
  className = "",
}: PreviewFolderHeaderProps) {
  ensureLiteratureFolderStyles();
  const [busyProjectID, setBusyProjectID] = useState<string | null>(null);
  const [error, setError] = useState("");

  const folderPapers = useMemo(
    () => papersInFolder(folder.id, papers),
    [folder.id, papers],
  );
  const analyzedCount = useMemo(
    () =>
      folderPapers.filter(
        (paper) => (paper.analysis?.concepts.length ?? 0) > 0,
      ).length,
    [folderPapers],
  );

  const activeProjects = useMemo(() => {
    const list = projects.projects.filter((project) => !project.archivedAt);
    return [...list].sort((a, b) =>
      a.id === DEFAULT_PROJECT_ID
        ? -1
        : b.id === DEFAULT_PROJECT_ID
          ? 1
          : b.updatedAt - a.updatedAt,
    );
  }, [projects.projects]);

  const linkedProjects = useMemo(
    () => linkedProjectsForFolder(folder.id, activeProjects),
    [activeProjects, folder.id],
  );

  const toggleProjectAssociation = async (
    project: WorkspaceProject,
    nextLinked: boolean,
  ) => {
    if (busyProjectID) return;
    setBusyProjectID(project.id);
    setError("");
    try {
      const nextFolderIDs = nextLinked
        ? [...new Set([...project.paperFolderIDs, folder.id])]
        : project.paperFolderIDs.filter((id) => id !== folder.id);
      if (projects.togglePaperFolder) {
        await projects.togglePaperFolder(project.id, folder.id, nextLinked);
      } else if (projects.setPaperFolders) {
        await projects.setPaperFolders(project.id, nextFolderIDs);
      } else if (projects.update) {
        await projects.update(project.id, { paperFolderIDs: nextFolderIDs });
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "项目关联保存失败，请重试。",
      );
    } finally {
      setBusyProjectID(null);
    }
  };

  const setAllProjectsAssociation = async (shouldLink: boolean) => {
    if (busyProjectID) return;
    setBusyProjectID("__all__");
    setError("");
    try {
      for (const project of activeProjects) {
        const isLinked = project.paperFolderIDs.includes(folder.id);
        if (isLinked === shouldLink) continue;
        const nextFolderIDs = shouldLink
          ? [...new Set([...project.paperFolderIDs, folder.id])]
          : project.paperFolderIDs.filter((id) => id !== folder.id);
        if (projects.togglePaperFolder) {
          await projects.togglePaperFolder(project.id, folder.id, shouldLink);
        } else if (projects.setPaperFolders) {
          await projects.setPaperFolders(project.id, nextFolderIDs);
        } else if (projects.update) {
          await projects.update(project.id, { paperFolderIDs: nextFolderIDs });
        }
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "批量更新项目关联失败。",
      );
    } finally {
      setBusyProjectID(null);
    }
  };

  const handleCreateKnowledgeNetwork = () => {
    const paperIDs = folderPapers.map((paper) => paper.id);
    requestKnowledgeNetworkSelection({
      folderIDs: [folder.id],
      paperIDs,
      mode: "concepts",
    });
    if (onCreateKnowledgeNetwork) {
      onCreateKnowledgeNetwork(folder, paperIDs);
    } else {
      onNavigate?.("concepts", folder.id);
    }
  };

  const controlsDisabled =
    projects.ready === false || Boolean(projects.error) || Boolean(busyProjectID);

  return (
    <section
      className={`lit-folder-header${compact ? " lit-folder-header--compact" : ""}${className ? ` ${className}` : ""}`}
      aria-label={`文献文件夹 ${folder.name}`}
    >
      <div className="lit-folder-header__top">
        <div className="lit-folder-header__identity">
          <Icon name="folder" size={16} />
          <span className="lit-folder-header__crumb">Preview / 文献文件夹 /</span>
          <h2 className="lit-folder-header__title">{folder.name}</h2>
          <span className="lit-folder-header__badge">
            {folderPapers.length} 篇文献
            {folderPapers.length > 0 ? ` · ${analyzedCount} 篇已含概念` : ""}
          </span>
        </div>

        <div className="lit-folder-header__actions">
          {onImportPDFs && (
            <button
              type="button"
              className="lit-folder-header__tool-btn"
              onClick={onImportPDFs}
            >
              <Icon name="import" size={13} />
              导入 PDF
            </button>
          )}
          {onEditFolder && (
            <button
              type="button"
              className="lit-folder-header__tool-btn"
              onClick={() => onEditFolder(folder)}
            >
              管理文件夹
            </button>
          )}
          <button
            type="button"
            className="lit-folder-header__network-btn"
            onClick={handleCreateKnowledgeNetwork}
          >
            <Icon name="network" size={14} />
            用此文件夹文献创建知识网络
          </button>
        </div>
      </div>

      <div
        className="lit-folder-header__projects"
        role="group"
        aria-label="关联项目"
      >
        <span className="lit-folder-header__projects-label">
          关联项目（{linkedProjects.length}/{activeProjects.length}）：
        </span>

        {activeProjects.map((project) => {
          const linked = project.paperFolderIDs.includes(folder.id);
          return (
            <button
              key={project.id}
              type="button"
              className="lit-folder-project-pill"
              aria-pressed={linked}
              disabled={controlsDisabled}
              title={
                linked
                  ? `点击解除与「${project.name}」的关联`
                  : `点击将本文件夹关联到「${project.name}」`
              }
              onClick={() => void toggleProjectAssociation(project, !linked)}
            >
              <Icon name={linked ? "check" : "folder"} size={12} />
              <span>{project.name}</span>
            </button>
          );
        })}

        {activeProjects.length > 0 && (
          <details className="lit-folder-project-dropdown">
            <summary>调整关联 ▾</summary>
            <div className="lit-folder-project-popover">
              {activeProjects.map((project) => {
                const linked = project.paperFolderIDs.includes(folder.id);
                return (
                  <div
                    className="lit-folder-project-popover__row"
                    key={project.id}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={linked}
                        disabled={controlsDisabled}
                        onChange={(event) =>
                          void toggleProjectAssociation(
                            project,
                            event.currentTarget.checked,
                          )
                        }
                      />
                      <span>{project.name}</span>
                    </label>
                    {(onOpenProject || onNavigate) && (
                      <button
                        type="button"
                        className="lit-folder-project-popover__jump"
                        onClick={() => {
                          projects.select?.(project.id);
                          if (onOpenProject) onOpenProject(project.id);
                          else onNavigate?.("projects");
                        }}
                      >
                        打开项目
                      </button>
                    )}
                  </div>
                );
              })}
              <div className="lit-folder-project-popover__footer">
                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => void setAllProjectsAssociation(true)}
                >
                  关联全部项目
                </button>
                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => void setAllProjectsAssociation(false)}
                >
                  清空关联
                </button>
              </div>
            </div>
          </details>
        )}
      </div>

      {error && (
        <p className="lit-folder-header__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export const LiteratureFolderHeader = PreviewFolderHeader;

export interface PreviewFoldersManagerProps {
  folders: readonly PaperFolder[];
  papers: readonly Paper[];
  projects: FolderProjectBindingController;
  onOpenFolder: (folderID: string) => void;
  onCreateFolder?: () => void;
  onEditFolder?: (folder: PaperFolder) => void;
  onCreateKnowledgeNetwork?: (folder: PaperFolder, paperIDs: string[]) => void;
  onNavigate?: (workspace: WorkspaceID, folderID?: string) => void;
}

export type LiteratureFoldersManagerProps = PreviewFoldersManagerProps;

export function PreviewFoldersManager({
  folders,
  papers,
  projects,
  onOpenFolder,
  onCreateFolder,
  onEditFolder,
  onCreateKnowledgeNetwork,
  onNavigate,
}: PreviewFoldersManagerProps) {
  ensureLiteratureFolderStyles();
  return (
    <section className="lit-folders-manager" aria-label="文献文件夹管理">
      <header className="lit-folders-manager__head">
        <div>
          <h2>Preview / 文献文件夹与项目关联</h2>
        </div>
        {onCreateFolder && (
          <button
            type="button"
            className="button primary-button"
            onClick={onCreateFolder}
          >
            创建文件夹
          </button>
        )}
      </header>
      <div className="lit-folders-manager__grid">
        {folders.map((folder) => (
          <div className="lit-folders-manager__card" key={folder.id}>
            <PreviewFolderHeader
              folder={folder}
              papers={papers}
              projects={projects}
              onEditFolder={onEditFolder}
              onCreateKnowledgeNetwork={onCreateKnowledgeNetwork}
              onNavigate={onNavigate}
            />
            <div style={{ padding: "8px 14px" }}>
              <button
                type="button"
                className="button secondary-button compact-button"
                onClick={() => onOpenFolder(folder.id)}
              >
                进入文件夹阅读文献
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export const LiteratureFoldersManager = PreviewFoldersManager;

export default PreviewFolderHeader;
