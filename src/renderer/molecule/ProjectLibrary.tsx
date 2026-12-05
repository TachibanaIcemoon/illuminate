import { useMemo } from "react";
import { Icon } from "../components/Icon";
import type { MoleculeProjectFolder, MoleculeProjectMetadata } from "./projectStore";

export type MoleculeFolderFilter = string | null | undefined;

export interface ProjectLibraryProps {
  projects: MoleculeProjectMetadata[];
  folders: MoleculeProjectFolder[];
  activeProjectID?: string;
  folderFilter: MoleculeFolderFilter;
  busy?: boolean;
  loading?: boolean;
  onFolderFilterChange(folderID: MoleculeFolderFilter): void;
  onOpenProject(project: MoleculeProjectMetadata): void;
  onRenameProject(project: MoleculeProjectMetadata): void;
  onDeleteProject(project: MoleculeProjectMetadata): void;
  onMoveProject(project: MoleculeProjectMetadata, folderID?: string): void;
  onCreateFolder(): void;
  onRenameFolder(folder: MoleculeProjectFolder): void;
  onDeleteFolder(folder: MoleculeProjectFolder): void;
}

const ALL_FOLDERS_VALUE = "__all_folders__";
const UNFILED_VALUE = "__unfiled__";
const FOLDER_VALUE_PREFIX = "folder:";

function encodeFolderFilter(folderID: MoleculeFolderFilter): string {
  if (folderID === null) return ALL_FOLDERS_VALUE;
  if (folderID === undefined) return UNFILED_VALUE;
  return `${FOLDER_VALUE_PREFIX}${folderID}`;
}

function decodeFolderFilter(value: string): MoleculeFolderFilter {
  if (value === ALL_FOLDERS_VALUE) return null;
  if (value === UNFILED_VALUE) return undefined;
  return value.startsWith(FOLDER_VALUE_PREFIX) ? value.slice(FOLDER_VALUE_PREFIX.length) : null;
}

function projectDate(createdAt: number): string {
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(createdAt);
}

export function ProjectLibrary({
  projects,
  folders,
  activeProjectID,
  folderFilter,
  busy = false,
  loading = false,
  onFolderFilterChange,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onMoveProject,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: ProjectLibraryProps) {
  const visibleProjects = useMemo(() => {
    if (folderFilter === null) return projects;
    if (folderFilter === undefined) return projects.filter((project) => !project.folderID);
    return projects.filter((project) => project.folderID === folderFilter);
  }, [folderFilter, projects]);
  const selectedFolder =
    typeof folderFilter === "string"
      ? folders.find((folder) => folder.id === folderFilter)
      : undefined;

  return (
    <aside className="molecule-projects" aria-label="本地分子项目">
      <div className="molecule-projects__heading">
        <h2>分子项目 <span>{projects.length}</span></h2>
        <button type="button" className="icon-button" title="新建文件夹" onClick={onCreateFolder} disabled={busy}>
          <Icon name="folder" size={17} /><span className="sr-only">新建文件夹</span>
        </button>
      </div>

      <label className="molecule-projects__folder-filter">
        <span>查看</span>
        <select
          value={encodeFolderFilter(folderFilter)}
          disabled={busy}
          onChange={(event) => onFolderFilterChange(decodeFolderFilter(event.currentTarget.value))}
        >
          <option value={ALL_FOLDERS_VALUE}>全部项目</option>
          <option value={UNFILED_VALUE}>未归档</option>
          {folders.map((folder) => (
            <option key={folder.id} value={`${FOLDER_VALUE_PREFIX}${folder.id}`}>
              {folder.name}
            </option>
          ))}
        </select>
      </label>

      {selectedFolder ? (
        <div className="molecule-projects__folder-actions">
          <span title={selectedFolder.name}>{selectedFolder.name}</span>
          <button type="button" onClick={() => onRenameFolder(selectedFolder)} disabled={busy}>
            重命名
          </button>
          <button type="button" data-action="delete" onClick={() => onDeleteFolder(selectedFolder)} disabled={busy}>
            删除
          </button>
        </div>
      ) : null}

      <div className="molecule-projects__list" aria-live="polite">
        {loading ? <p className="molecule-projects__notice">正在读取本地项目…</p> : null}
        {!loading && !visibleProjects.length ? (
          <p className="molecule-projects__notice">这里还没有项目。导入成功后会自动保存在本机。</p>
        ) : null}
        {visibleProjects.map((project) => (
          <article
            key={project.id}
            className="molecule-projects__item"
            data-active={project.id === activeProjectID || undefined}
          >
            <button
              type="button"
              className="molecule-projects__open"
              onClick={() => onOpenProject(project)}
              disabled={busy}
              aria-current={project.id === activeProjectID ? "true" : undefined}
            >
              <strong>{project.title}</strong>
              <span title={project.filename}>{project.filename}</span>
              <time dateTime={new Date(project.createdAt).toISOString()}>
                {projectDate(project.createdAt)}
              </time>
            </button>
            <div className="molecule-projects__item-controls">
              <select
                value={project.folderID ?? ""}
                disabled={busy}
                aria-label={`移动 ${project.title}`}
                onChange={(event) => onMoveProject(project, event.currentTarget.value || undefined)}
              >
                <option value="">未归档</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => onRenameProject(project)} disabled={busy}>
                改名
              </button>
              <button type="button" data-action="delete" onClick={() => onDeleteProject(project)} disabled={busy}>
                删除
              </button>
            </div>
          </article>
        ))}
      </div>

      <p className="molecule-projects__storage-note">导入的结构与轨迹会自动保存在本机。</p>
    </aside>
  );
}
