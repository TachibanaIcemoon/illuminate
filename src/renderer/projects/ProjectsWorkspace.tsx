import { useCallback, useEffect, useRef, useState } from "react";
import type { Paper, PaperFolder } from "../../shared/models";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import type { WorkspaceID } from "../components/libraryState";
import {
  listDocuments,
  listProjectAssets,
  saveDocument,
} from "../workbench/persistence";
import type { ConversationContext } from "../research/types";
import {
  DEFAULT_PROJECT_ID,
  namespaceTitle,
  type ProjectAssetSummary,
  type ProjectFile,
  type WorkspaceProject,
} from "./types";
import type { ProjectController } from "./useProjects";
import "./projects.css";

export type ProjectEditorRequest =
  | { kind: "create" }
  | { kind: "rename" | "archive"; project: WorkspaceProject };

const modules: Array<{
  id: WorkspaceID;
  title: string;
  icon: "molecule" | "drawing" | "cube" | "chart" | "spectrum" | "wave" | "library" | "flask";
}> = [
  { id: "library", title: "文献库", icon: "library" },
  { id: "concepts", title: "知识网络", icon: "molecule" },
  { id: "reaction", title: "反应研究", icon: "flask" },
  { id: "molecules", title: "结构分析", icon: "molecule" },
  { id: "drawing", title: "结构绘制", icon: "drawing" },
  { id: "modeling", title: "三维建模", icon: "cube" },
  { id: "analysis", title: "数据分析", icon: "chart" },
  { id: "spectroscopy", title: "谱图分析", icon: "spectrum" },
  { id: "wavefunction", title: "波函数分析", icon: "wave" },
];

export function ProjectsWorkspace({
  controller,
  folders,
  papers,
  showAll = false,
  onShowProject,
  onNavigate,
  onEditProject,
  onOpenAsset,
  onOpenPaper,
  onResearch,
}: {
  controller: ProjectController;
  folders: readonly PaperFolder[];
  papers: readonly Paper[];
  showAll?: boolean;
  onShowProject?: () => void;
  onNavigate: (workspace: WorkspaceID, folderID?: string) => void;
  onEditProject: (request: ProjectEditorRequest) => void;
  onOpenAsset: (asset: ProjectAssetSummary, projectID: string) => void;
  onOpenPaper: (id: string) => void;
  onResearch: (context: ConversationContext, projectID: string) => void;
}) {
  const { selected: project } = controller;
  const [assets, setAssets] = useState<ProjectAssetSummary[]>([]);
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [error, setError] = useState("");
  const [, updateWork] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<{
    file: ProjectFile;
    text?: string;
  }>();
  const [notePreview, setNotePreview] = useState<{
    id: string;
    title: string;
    markdown: string;
  }>();
  const input = useRef<HTMLInputElement>(null);
  const currentProjectID = useRef(project?.id);
  currentProjectID.current = project?.id;
  const workSequence = useRef(0);
  const pendingWork = useRef(new Map<string, number>());
  const working = !!project && pendingWork.current.has(project.id);
  const beginWork = (projectID: string): number | undefined => {
    if (pendingWork.current.has(projectID)) return undefined;
    const token = ++workSequence.current;
    pendingWork.current.set(projectID, token);
    updateWork((value) => value + 1);
    return token;
  };
  const isCurrentWork = (projectID: string, token: number) =>
    currentProjectID.current === projectID &&
    pendingWork.current.get(projectID) === token;
  const finishWork = (projectID: string, token: number) => {
    if (pendingWork.current.get(projectID) !== token) return;
    pendingWork.current.delete(projectID);
    if (currentProjectID.current === projectID)
      updateWork((value) => value + 1);
  };

  const refresh = useCallback(async () => {
    if (!project) return;
    const projectID = project.id;
    try {
      const [nextAssets, nextFiles] = await Promise.all([
        listProjectAssets(projectID),
        listDocuments<ProjectFile>("files", projectID),
      ]);
      if (currentProjectID.current !== projectID) return;
      setAssets(
        nextAssets.filter(
          (asset) => !["projects", "conversations"].includes(asset.namespace),
        ),
      );
      setFiles(nextFiles);
      setError("");
    } catch (cause) {
      if (currentProjectID.current === projectID)
        setError(cause instanceof Error ? cause.message : "无法读取项目资料。");
    }
  }, [project?.id]);

  useEffect(() => {
    setAssets([]);
    setFiles([]);
    setPreview(undefined);
    setNotePreview(undefined);
    setError("");
    void refresh();
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ projectID?: string }>).detail;
      if (!detail?.projectID || detail.projectID === project?.id)
        void refresh();
    };
    window.addEventListener("illuminate:workspace-documents-changed", changed);
    return () =>
      window.removeEventListener(
        "illuminate:workspace-documents-changed",
        changed,
      );
  }, [refresh]);

  useEffect(() => {
    let alive = true;
    const open = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          namespace?: string;
          id?: string;
          projectID?: string;
        }>
      ).detail;
      if (
        !detail?.id ||
        detail.projectID !== project?.id ||
        !["files", "notes"].includes(detail.namespace ?? "")
      )
        return;
      void (async () => {
        try {
          if (detail.namespace === "files") {
            const file = (
              await listDocuments<ProjectFile>("files", detail.projectID)
            ).find((item) => item.id === detail.id);
            if (!file) throw new Error("项目中未找到此文件。");
            const readable =
              /^text\//.test(file.blob.type) ||
              /\.(csv|tsv|txt|json|md|xyz|pdb|sdf|mol|cif|jdx|dx|out|log|cube|cub|fchk|fch|molden)$/i.test(
                file.filename,
              );
            const text = readable
              ? await file.blob.slice(0, 120_000).text()
              : undefined;
            if (alive) {
              setPreview({ file, text });
              setNotePreview(undefined);
            }
          } else {
            const note = (
              await listDocuments<{
                id: string;
                title: string;
                markdown: string;
              }>("notes", detail.projectID)
            ).find((item) => item.id === detail.id);
            if (!note) throw new Error("项目中未找到此笔记。");
            if (alive) {
              setNotePreview(note);
              setPreview(undefined);
            }
          }
        } catch (cause) {
          if (alive)
            setError(
              cause instanceof Error ? cause.message : "无法打开项目资料。",
            );
        }
      })();
    };
    window.addEventListener("illuminate:open-workspace-document", open);
    return () => {
      alive = false;
      window.removeEventListener("illuminate:open-workspace-document", open);
    };
  }, [project?.id]);

  const importFiles = async (selection: FileList | null) => {
    if (!selection?.length || !project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      for (const file of Array.from(selection)) {
        if (file.size > 100 * 1024 * 1024)
          throw new Error(
            `${file.name} 超过通用归档的100 MB限制。请在对应研究模块中导入大型资料。`,
          );
        await saveDocument("files", projectID, {
          id: crypto.randomUUID(),
          title: file.name,
          filename: file.name,
          updatedAt: Date.now(),
          blob: file,
        });
      }
      if (isCurrentWork(projectID, token)) await refresh();
    } catch (cause) {
      if (isCurrentWork(projectID, token))
        setError(
          cause instanceof Error
            ? cause.message
            : "文件归档失败，已导入的文件仍然保留。",
        );
    } finally {
      finishWork(projectID, token);
    }
  };

  const previewFile = async (file: ProjectFile) => {
    const projectID = project?.id;
    const readable =
      /^text\//.test(file.blob.type) ||
      /\.(csv|tsv|txt|json|md|xyz|pdb|sdf|mol|cif|jdx|dx|out|log|cube|cub|fchk|fch|molden)$/i.test(
        file.filename,
      );
    const text = readable
      ? await file.blob.slice(0, 120_000).text()
      : undefined;
    if (currentProjectID.current === projectID) {
      setPreview({ file, text });
      setNotePreview(undefined);
    }
  };

  const chooseProjectFiles = async () => {
    const api = window.illuminate?.projectFiles;
    if (!api) { input.current?.click(); return; }
    if (!project || working) return;
    const projectID = project.id, token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      const imported = await api.importFiles(projectID);
      for (const entry of imported) {
        const { bytes } = await api.read(projectID, entry.path);
        await saveDocument("files", projectID, {
          id: crypto.randomUUID(), title: entry.name, filename: entry.name,
          relativePath: entry.path, updatedAt: Date.now(),
          blob: new Blob([new Uint8Array(bytes)]),
        } satisfies ProjectFile);
      }
      if (isCurrentWork(projectID, token)) await refresh();
    } catch (cause) {
      if (isCurrentWork(projectID, token)) setError(cause instanceof Error ? cause.message : "项目文件未能导入。");
    } finally { finishWork(projectID, token); }
  };

  const associate = async (folderID: string, checked: boolean) => {
    if (!project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      await controller.setPaperFolders(
        projectID,
        checked
          ? [...project.paperFolderIDs, folderID]
          : project.paperFolderIDs.filter((id) => id !== folderID),
      );
    } catch (cause) {
      if (isCurrentWork(projectID, token))
        setError(
          cause instanceof Error ? cause.message : "论文文件夹关联未保存。",
        );
    } finally {
      finishWork(projectID, token);
    }
  };

  const linkedPapers = project
    ? papers.filter(
        (paper) =>
          paper.folderID && project.paperFolderIDs.includes(paper.folderID),
      )
    : [];
  const visibleAssets = assets.filter(
    (asset) =>
      !query.trim() ||
      `${asset.title} ${namespaceTitle(asset.namespace)}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );

  return (
    <section className="projects-workspace" aria-label="项目">
      <div className="project-topbar">
        <label>
          当前项目
          <select
            aria-label="当前项目"
            value={controller.selectedID}
            disabled={!controller.ready || !!controller.error}
            onChange={(event) => {
              controller.select(event.target.value);
              onShowProject?.();
            }}
          >
            {controller.projects
              .filter((item) => !item.archivedAt)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          className="button secondary-button"
          disabled={!controller.ready || !!controller.error}
          onClick={() => onEditProject({ kind: "create" })}
        >
          新建项目
        </button>
        <button
          type="button"
          className="button secondary-button"
          onClick={() => setShowArchived((shown) => !shown)}
        >
          {showArchived ? "收起归档项目" : "归档项目"}
        </button>
      </div>
      {(controller.error || error) && (
        <div className="project-error" role="alert">
          {controller.error || error}
          <button type="button" onClick={() => void controller.refresh()}>
            重新读取
          </button>
        </div>
      )}
      {showArchived && (
        <div className="archived-projects">
          {controller.projects
            .filter((item) => item.archivedAt)
            .map((item) => (
              <div key={item.id}>
                <span>{item.name}</span>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  disabled={working}
                  onClick={async () => {
                    const projectID =
                      currentProjectID.current ?? controller.selectedID;
                    const token = beginWork(projectID);
                    if (token === undefined) return;
                    try {
                      await controller.restore(item.id);
                    } catch (cause) {
                      if (isCurrentWork(projectID, token))
                        setError(
                          cause instanceof Error ? cause.message : "恢复失败。",
                        );
                    } finally {
                      finishWork(projectID, token);
                    }
                  }}
                >
                  恢复项目
                </button>
              </div>
            ))}
          {!controller.projects.some((item) => item.archivedAt) && (
            <p>没有归档项目</p>
          )}
        </div>
      )}
      {showAll ? (
        <div className="project-collection">
          <header>
            <h2>所有项目</h2>
            <p>项目中的分析、图形和对话分别保存。默认工作区始终保留。</p>
          </header>
          {controller.projects
            .filter((item) => !item.archivedAt)
            .map((item) => (
              <div className="project-collection-row" key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    controller.select(item.id);
                    onShowProject?.();
                  }}
                >
                  <Icon name="folder" size={22} />
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.paperFolderIDs.length} 个关联论文文件夹
                      {item.id === controller.selectedID ? " · 当前项目" : ""}
                    </small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
                {item.id !== DEFAULT_PROJECT_ID && (
                  <button
                    type="button"
                    className="button secondary-button compact-button"
                    onClick={() =>
                      onEditProject({ kind: "rename", project: item })
                    }
                  >
                    重命名
                  </button>
                )}
              </div>
            ))}
        </div>
      ) : project ? (
        <div className="project-layout">
          <aside className="project-details">
            <section>
              <h2>{project.name}</h2>
              <p>
                {assets.length} 项资料 · {linkedPapers.length} 篇关联论文
              </p>
              <button
                type="button"
                className="button primary-button"
                onClick={() =>
                  onResearch(
                    {
                      kind: "project",
                      sourceID: project.id,
                      title: project.name,
                    },
                    project.id,
                  )
                }
              >
                <Icon name="chat" size={15} />
                项目研究对话
              </button>
              {project.id !== DEFAULT_PROJECT_ID && (
                <div className="project-management">
                  <button
                    type="button"
                    onClick={() => onEditProject({ kind: "rename", project })}
                  >
                    重命名
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditProject({ kind: "archive", project })}
                  >
                    归档项目
                  </button>
                </div>
              )}
            </section>
            <section>
              <h3>研究工具</h3>
              <div className="project-module-list">
                {modules.map((module) => (
                  <button
                    key={module.id}
                    type="button"
                    onClick={() => onNavigate(module.id)}
                  >
                    <Icon name={module.icon} size={17} />
                    <span>{module.title}</span>
                    <Icon name="chevron" size={13} />
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h3>关联论文文件夹</h3>
              <p>关联后可在项目研究对话中引用。原文件夹和论文保留在资料库。</p>
              {folders.map((folder) => (
                <label className="project-folder-choice" key={folder.id}>
                  <input
                    type="checkbox"
                    disabled={working}
                    checked={project.paperFolderIDs.includes(folder.id)}
                    onChange={(event) =>
                      void associate(folder.id, event.target.checked)
                    }
                  />
                  <span>{folder.name}</span>
                  <button
                    type="button"
                    title={`打开 ${folder.name}`}
                    aria-label={`打开 ${folder.name}`}
                    onClick={() => onNavigate("library", folder.id)}
                  >
                    <Icon name="chevron" size={13} />
                  </button>
                </label>
              ))}
              {!folders.length && <p>请先在资料库中新建论文文件夹。</p>}
            </section>
          </aside>
          <div className="project-assets-pane">
            <header>
              <div>
                <h2>项目资料</h2>
                <p>各研究工具中保存的资料统一显示在这里。</p>
              </div>
              {window.illuminate?.projectFiles && <button
                type="button"
                className="button secondary-button"
                disabled={working || !project}
                onClick={() => {
                  if (!project) return;
                  void window.illuminate!.projectFiles!.reveal(project.id).catch((cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : "无法打开项目文件夹。"));
                }}
              >项目文件夹</button>}
              <button
                type="button"
                className="button secondary-button"
                disabled={working}
                onClick={() => void chooseProjectFiles()}
              >
                <Icon name="import" size={15} />
                {working ? "正在保存…" : "导入文件"}
              </button>
            </header>
            <input
              className="project-asset-search"
              aria-label="搜索项目资料"
              placeholder="搜索资料名称或类型"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="project-asset-list">
              {visibleAssets.map((asset) => (
                <button
                  type="button"
                  className="project-asset-row"
                  key={`${asset.namespace}:${asset.id}`}
                  onClick={() => {
                    if (asset.namespace === "files") {
                      const file = files.find(
                        (record) => record.id === asset.id,
                      );
                      if (file) void previewFile(file);
                    } else onOpenAsset(asset, project.id);
                  }}
                >
                  <Icon
                    name={asset.namespace === "files" ? "document" : "folder"}
                  />
                  <span>
                    <strong>{asset.title}</strong>
                    <small>{namespaceTitle(asset.namespace)}</small>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              {!visibleAssets.length && (
                <div className="project-assets-empty">
                  <Icon name="folder" size={30} />
                  <h3>{query ? "没有匹配资料" : "项目中暂无资料"}</h3>
                  <p>
                    {query
                      ? "换一个关键词试试。"
                      : "导入文件，或进入研究工具保存分析结果。"}
                  </p>
                </div>
              )}
            </div>
            {!!linkedPapers.length && (
              <section className="project-linked-papers">
                <h3>关联论文</h3>
                {linkedPapers.map((paper) => (
                  <button
                    type="button"
                    key={paper.id}
                    onClick={() => onOpenPaper(paper.id)}
                  >
                    <Icon name="document" size={16} />
                    <span>{paper.title}</span>
                  </button>
                ))}
              </section>
            )}
            {preview && (
              <section className="project-file-preview">
                <header>
                  <h3>{preview.file.filename}</h3>
                  <div>
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() => downloadProjectFile(preview.file)}
                    >
                      导出原文件
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="关闭文件预览"
                      onClick={() => setPreview(undefined)}
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                </header>
                <p>
                  {formatBytes(preview.file.blob.size)}
                  {preview.text !== undefined &&
                  preview.file.blob.size > 120_000
                    ? " · 显示文件开头120 KB"
                    : ""}
                </p>
                {preview.text !== undefined ? (
                  <pre>{preview.text}</pre>
                ) : (
                  <p>
                    此文件不支持文本预览，可导出原文件，或在对应研究工具中导入。
                  </p>
                )}
              </section>
            )}
            {notePreview && (
              <section className="project-file-preview">
                <header>
                  <h3>{notePreview.title}</h3>
                  <div>
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() =>
                        onResearch(
                          {
                            kind: "file",
                            sourceID: notePreview.id,
                            title: notePreview.title,
                            namespace: "notes",
                          },
                          project.id,
                        )
                      }
                    >
                      继续讨论
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      title="关闭笔记预览"
                      onClick={() => setNotePreview(undefined)}
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                </header>
                <MarkdownText text={notePreview.markdown} />
              </section>
            )}
          </div>
        </div>
      ) : (
        <div className="workspace-empty-state" role="status">
          {controller.ready ? "请选择一个项目。" : "正在读取项目…"}
        </div>
      )}
      <input
        className="sr-only"
        ref={input}
        type="file"
        multiple
        tabIndex={-1}
        onChange={(event) => {
          void importFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
    </section>
  );
}

export function ProjectEditorDialog({
  request,
  controller,
  onClose,
}: {
  request: ProjectEditorRequest;
  controller: ProjectController;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(
    request.kind === "rename" ? request.project.name : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="library-dialog"
      aria-labelledby="project-editor-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          try {
            if (request.kind === "create") await controller.create(name);
            else if (request.kind === "rename")
              await controller.rename(request.project.id, name);
            else await controller.archive(request.project.id);
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "项目未能保存。");
            setBusy(false);
          }
        }}
      >
        <h2 id="project-editor-title">
          {request.kind === "create"
            ? "新建项目"
            : request.kind === "rename"
              ? "重命名项目"
              : "归档项目"}
        </h2>
        {request.kind === "archive" ? (
          <p>
            归档「{request.project.name}
            」后将从导航移除。分析、会话和原文件仍然保留，可在归档项目中恢复。
          </p>
        ) : (
          <label>
            项目名称
            <input
              value={name}
              maxLength={100}
              autoFocus
              disabled={busy}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="dialog-error">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className="button secondary-button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <span />
          <button
            type="submit"
            className={`button ${request.kind === "archive" ? "danger-button" : "primary-button"}`}
            disabled={busy || (request.kind !== "archive" && !name.trim())}
          >
            {busy ? "正在保存…" : request.kind === "archive" ? "归档" : "保存"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function formatBytes(value: number): string {
  return value >= 1024 * 1024
    ? `${(value / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(value / 1024))} KB`;
}

function downloadProjectFile(file: ProjectFile) {
  const url = URL.createObjectURL(file.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
