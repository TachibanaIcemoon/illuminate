import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  anonymizeFolderLabel,
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type { ProjectLocalEntry } from "../../shared/ipc";
import type { Paper, PaperFolder } from "../../shared/models";
import { Icon, type IconName } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import type { WorkspaceID } from "../components/libraryState";
import {
  DATA_MODULES,
  EXPLORE_MODULES,
  LITERATURE_KNOWLEDGE_ITEM,
  TERMINAL_MODULE,
} from "../modules/registry";
import type { ConversationContext } from "../research/types";
import {
  deleteDocument,
  listDocuments,
  listProjectAssets,
  saveDocument,
} from "../workbench/persistence";
import {
  DEFAULT_PROJECT_ID,
  localFolderBasename,
  namespaceTitle,
  requestKnowledgeNetworkSelection,
  requestTerminalOpenFolder,
  type ProjectAssetSummary,
  type ProjectFile,
  type WorkspaceProject,
} from "./types";
import type { ProjectController } from "./useProjects";
import "./projects.css";

export type ProjectEditorRequest =
  | { kind: "create" }
  | { kind: "rename" | "archive"; project: WorkspaceProject };

export interface ProjectsWorkspaceProps {
  controller: ProjectController;
  folders: readonly PaperFolder[];
  papers: readonly Paper[];
  showAll?: boolean;
  onShowProject?: () => void;
  onShowAll?: () => void;
  onNavigate: (workspace: WorkspaceID, folderID?: string) => void;
  onEditProject: (request: ProjectEditorRequest) => void;
  onOpenAsset: (asset: ProjectAssetSummary, projectID: string) => void;
  onOpenPaper: (id: string) => void;
  onResearch: (context: ConversationContext, projectID: string) => void;
  onOpenKnowledgeNetwork?: (paperIDs?: string[], folderID?: string) => void;
  onOpenTerminalInFolder?: (cwd?: string) => void;
}

const READABLE_FILE_PATTERN =
  /\.(csv|tsv|txt|json|md|markdown|xyz|pdb|sdf|mol|mol2|cif|jdx|dx|out|log|cube|cub|fchk|fch|molden|py|r|m|jl|js|mjs|cjs|ts|tsx|sh|bash|ps1|bat|cmd|yml|yaml|toml|ini|cfg|conf|env|smi|gjf|com|inp|xml|html|css|tex|bib)$/i;

const QUICK_JUMP_MODULES: ReadonlyArray<{
  workspace: WorkspaceID;
  label: string;
  icon: IconName;
}> = [
  { workspace: "terminal", label: "终端", icon: "terminal" },
  { workspace: "reaction", label: "反应优化", icon: "flask" },
  { workspace: "hplc", label: "HPLC", icon: "chart" },
  { workspace: "analysis", label: "Data", icon: "chart" },
  { workspace: "spectroscopy", label: "Spectrum", icon: "spectrum" },
  { workspace: "molecules", label: "Structure", icon: "molecule" },
  { workspace: "drawing", label: "Draw", icon: "drawing" },
  { workspace: "modeling", label: "Model", icon: "cube" },
];

function suggestedModuleForFilename(
  filename: string,
): { workspace: WorkspaceID; label: string } | undefined {
  const lower = filename.toLowerCase();
  if (/\.(rar|zip|7z|xlsx|xls)$/i.test(lower)) {
    return { workspace: "hplc", label: "HPLC" };
  }
  if (/\.pdf$/i.test(lower)) {
    return { workspace: "library", label: "Literature" };
  }
  if (/\.(csv|tsv)$/i.test(lower)) {
    return { workspace: "analysis", label: "Data" };
  }
  if (/\.(jdx|dx|spc)$/i.test(lower)) {
    return { workspace: "spectroscopy", label: "Spectrum" };
  }
  if (/\.(cdx|cdxml|smi|rxn)$/i.test(lower)) {
    return { workspace: "drawing", label: "Draw" };
  }
  if (/\.(cube|cub|fchk|fch|molden)$/i.test(lower)) {
    return { workspace: "wavefunction", label: "Wavefunction" };
  }
  if (/\.(cif|poscar|vasp)$/i.test(lower)) {
    return { workspace: "modeling", label: "Model" };
  }
  if (/\.(xyz|pdb|sdf|mol|mol2|gro|dcd)$/i.test(lower)) {
    return { workspace: "molecules", label: "Structure" };
  }
  return undefined;
}

function joinLocalPath(basePath: string, relativePath?: string): string {
  const cleanBase = basePath.trim().replace(/[\\/]+$/, "");
  const cleanRel = (relativePath ?? "").trim().replace(/^[\\/]+|[\\/]+$/g, "");
  if (!cleanRel) return cleanBase;
  const separator = cleanBase.includes("\\") ? "\\" : "/";
  return `${cleanBase}${separator}${cleanRel.replace(/[\\/]+/g, separator)}`;
}

function isLikelyTextBytes(bytes: Uint8Array, filename: string): boolean {
  if (READABLE_FILE_PATTERN.test(filename)) return true;
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  if (sample.length === 0) return true;
  let zeroBytes = 0;
  for (let index = 0; index < sample.length; index += 1) {
    if (sample[index] === 0) zeroBytes += 1;
  }
  return zeroBytes === 0;
}

export function ProjectsWorkspace({
  controller,
  folders,
  papers,
  showAll = false,
  onShowProject,
  onShowAll,
  onNavigate,
  onEditProject,
  onOpenAsset,
  onOpenPaper,
  onResearch,
  onOpenKnowledgeNetwork,
  onOpenTerminalInFolder,
}: ProjectsWorkspaceProps) {
  const { selected: project } = controller;
  const [internalShowAll, setInternalShowAll] = useState(showAll);
  useEffect(() => {
    setInternalShowAll(showAll);
  }, [showAll]);
  const effectiveShowAll = onShowProject ? showAll : internalShowAll;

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

  // Local Folder File Browser state
  const [localSubdir, setLocalSubdir] = useState("");
  const [localEntries, setLocalEntries] = useState<ProjectLocalEntry[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState("");
  const [localFilter, setLocalFilter] = useState("");
  const [localPreview, setLocalPreview] = useState<{
    entry: ProjectLocalEntry;
    fullPath: string;
    bytes: Uint8Array;
    text?: string;
    renderMarkdown: boolean;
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

  const enterProjectView = () => {
    setInternalShowAll(false);
    onShowProject?.();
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

  const loadLocalDirectory = useCallback(
    async (targetSubdir: string) => {
      if (!project?.localFolderPath) {
        setLocalEntries([]);
        setLocalError("");
        setLocalLoading(false);
        return;
      }
      const api =
        typeof window !== "undefined"
          ? window.illuminate?.projectFiles
          : undefined;
      if (!api?.listLocal) {
        setLocalEntries([]);
        setLocalError("");
        setLocalLoading(false);
        return;
      }
      const projectID = project.id;
      setLocalLoading(true);
      setLocalError("");
      try {
        const entries = await api.listLocal(
          projectID,
          targetSubdir || undefined,
        );
        if (currentProjectID.current !== projectID) return;
        setLocalEntries(entries);
      } catch (cause) {
        if (currentProjectID.current !== projectID) return;
        setLocalEntries([]);
        setLocalError(
          cause instanceof Error
            ? cause.message
            : "无法读取所关联本地文件夹的目录内容。",
        );
      } finally {
        if (currentProjectID.current === projectID) setLocalLoading(false);
      }
    },
    [project?.id, project?.localFolderPath],
  );

  useEffect(() => {
    setLocalSubdir("");
    setLocalEntries([]);
    setLocalFilter("");
    setLocalPreview(undefined);
    setLocalError("");
  }, [project?.id, project?.localFolderPath]);

  useEffect(() => {
    if (!project?.localFolderPath) return;
    void loadLocalDirectory(localSubdir);
  }, [project?.id, project?.localFolderPath, localSubdir, loadLocalDirectory]);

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
  }, [refresh, project?.id]);

  const loadNoteByID = useCallback(
    async (noteID: string, projectID: string) => {
      if (noteID === projectID) {
        enterProjectView();
        return;
      }
      const note = (
        await listDocuments<{
          id: string;
          title: string;
          markdown: string;
        }>("notes", projectID)
      ).find((item) => item.id === noteID);
      if (!note) throw new Error("项目中未找到此笔记。");
      if (currentProjectID.current === projectID) {
        setNotePreview(note);
        setPreview(undefined);
      }
    },
    [],
  );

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
      if (detail.namespace === "notes" && detail.id === detail.projectID) {
        enterProjectView();
        return;
      }
      void (async () => {
        try {
          if (detail.namespace === "files") {
            const file = (
              await listDocuments<ProjectFile>("files", detail.projectID)
            ).find((item) => item.id === detail.id);
            if (!file) throw new Error("项目中未找到此文件。");
            const readable =
              /^text\//.test(file.blob.type) ||
              READABLE_FILE_PATTERN.test(file.filename);
            const text = readable
              ? await file.blob.slice(0, 120_000).text()
              : undefined;
            if (alive) {
              setPreview({ file, text });
              setNotePreview(undefined);
            }
          } else {
            await loadNoteByID(detail.id!, detail.projectID!);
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
  }, [project?.id, loadNoteByID]);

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
      READABLE_FILE_PATTERN.test(file.filename);
    const text = readable
      ? await file.blob.slice(0, 120_000).text()
      : undefined;
    if (currentProjectID.current === projectID) {
      setPreview({ file, text });
      setNotePreview(undefined);
    }
  };

  const previewLocalFile = async (entry: ProjectLocalEntry) => {
    if (!project?.localFolderPath) return;
    const api =
      typeof window !== "undefined"
        ? window.illuminate?.projectFiles
        : undefined;
    if (!api?.readLocal) return;
    const projectID = project.id;
    setLocalError("");
    try {
      const { path, bytes } = await api.readLocal(
        projectID,
        entry.relativePath,
      );
      if (currentProjectID.current !== projectID) return;
      const readable = isLikelyTextBytes(bytes, entry.name);
      const text = readable
        ? new TextDecoder("utf-8", { fatal: false }).decode(
            bytes.subarray(0, 120_000),
          )
        : undefined;
      setLocalPreview({
        entry,
        fullPath: path || joinLocalPath(project.localFolderPath, entry.relativePath),
        bytes,
        text,
        renderMarkdown: /\.(md|markdown)$/i.test(entry.name),
      });
    } catch (cause) {
      if (currentProjectID.current === projectID) {
        setLocalError(
          cause instanceof Error ? cause.message : "无法读取此本地文件。",
        );
      }
    }
  };

  const archiveLocalEntryToProject = async () => {
    if (!localPreview || !project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      await saveDocument("files", projectID, {
        id: crypto.randomUUID(),
        title: localPreview.entry.name,
        filename: localPreview.entry.name,
        relativePath: localPreview.entry.relativePath,
        updatedAt: Date.now(),
        blob: new Blob([new Uint8Array(localPreview.bytes)]),
      } satisfies ProjectFile);
      if (isCurrentWork(projectID, token)) await refresh();
    } catch (cause) {
      if (isCurrentWork(projectID, token)) {
        setError(
          cause instanceof Error ? cause.message : "本地文件未能归档到项目。",
        );
      }
    } finally {
      finishWork(projectID, token);
    }
  };

  const chooseProjectFiles = async () => {
    const api =
      typeof window !== "undefined"
        ? window.illuminate?.projectFiles
        : undefined;
    if (!api) {
      input.current?.click();
      return;
    }
    if (!project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      const imported = await api.importFiles(projectID);
      for (const entry of imported) {
        const { bytes } = await api.read(projectID, entry.path);
        await saveDocument("files", projectID, {
          id: crypto.randomUUID(),
          title: entry.name,
          filename: entry.name,
          relativePath: entry.path,
          updatedAt: Date.now(),
          blob: new Blob([new Uint8Array(bytes)]),
        } satisfies ProjectFile);
      }
      if (isCurrentWork(projectID, token)) await refresh();
    } catch (cause) {
      if (isCurrentWork(projectID, token))
        setError(
          cause instanceof Error ? cause.message : "项目文件未能导入。",
        );
    } finally {
      finishWork(projectID, token);
    }
  };

  const deleteSavedItem = async (namespace: string, id: string) => {
    if (!project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      await deleteDocument(namespace, projectID, id);
      if (isCurrentWork(projectID, token)) {
        if (namespace === "files" && preview?.file.id === id) {
          setPreview(undefined);
        }
        if (namespace === "notes" && notePreview?.id === id) {
          setNotePreview(undefined);
        }
        await refresh();
      }
    } catch (cause) {
      if (isCurrentWork(projectID, token)) {
        setError(
          cause instanceof Error ? cause.message : "资料删除失败，请重试。",
        );
      }
    } finally {
      finishWork(projectID, token);
    }
  };

  const handleBindLocalFolder = async (targetProjectID?: string) => {
    const projectID = targetProjectID ?? project?.id;
    if (!projectID || working) return;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    setLocalError("");
    try {
      const bound = await controller.bindLocalFolder(projectID);
      if (bound && isCurrentWork(projectID, token)) {
        setLocalSubdir("");
        setLocalPreview(undefined);
      }
    } catch (cause) {
      if (isCurrentWork(projectID, token)) {
        setError(
          cause instanceof Error ? cause.message : "未能关联本地文件夹。",
        );
      }
    } finally {
      finishWork(projectID, token);
    }
  };

  const handleUnbindLocalFolder = async () => {
    if (!project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    setLocalError("");
    try {
      await controller.unbindLocalFolder(projectID);
      if (isCurrentWork(projectID, token)) {
        setLocalSubdir("");
        setLocalEntries([]);
        setLocalPreview(undefined);
      }
    } catch (cause) {
      if (isCurrentWork(projectID, token)) {
        setError(
          cause instanceof Error ? cause.message : "未能解除本地文件夹关联。",
        );
      }
    } finally {
      finishWork(projectID, token);
    }
  };

  const handleRevealLocalFolder = () => {
    if (!project) return;
    const api =
      typeof window !== "undefined"
        ? window.illuminate?.projectFiles
        : undefined;
    if (!api) return;
    const action = api.revealLocalFolder
      ? api.revealLocalFolder(project.id)
      : api.reveal(project.id);
    void action.catch((cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "无法在资源管理器中打开目录。",
      ),
    );
  };

  const handleOpenTerminalHere = (subdirOverride?: string) => {
    if (!project) {
      onNavigate("terminal");
      return;
    }
    const targetCwd = project.localFolderPath
      ? joinLocalPath(project.localFolderPath, subdirOverride ?? localSubdir)
      : undefined;
    requestTerminalOpenFolder(project.id, targetCwd);
    onOpenTerminalInFolder?.(targetCwd);
    onNavigate("terminal");
  };

  const associate = async (folderID: string, checked: boolean) => {
    if (!project || working) return;
    const projectID = project.id;
    const token = beginWork(projectID);
    if (token === undefined) return;
    setError("");
    try {
      await controller.togglePaperFolder(projectID, folderID, checked);
    } catch (cause) {
      if (isCurrentWork(projectID, token))
        setError(
          cause instanceof Error ? cause.message : "论文文件夹关联未保存。",
        );
    } finally {
      finishWork(projectID, token);
    }
  };

  const folderPaperCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const paper of papers) {
      if (paper.folderID) {
        counts.set(paper.folderID, (counts.get(paper.folderID) ?? 0) + 1);
      }
    }
    return counts;
  }, [papers]);

  const linkedPapers = useMemo(
    () =>
      project
        ? papers.filter(
            (paper) =>
              paper.folderID && project.paperFolderIDs.includes(paper.folderID),
          )
        : [],
    [papers, project],
  );

  const visibleAssets = useMemo(
    () =>
      assets.filter(
        (asset) =>
          !query.trim() ||
          `${asset.title} ${namespaceTitle(asset.namespace)}`
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()),
      ),
    [assets, query],
  );

  const filteredLocalEntries = useMemo(() => {
    const clean = localFilter.trim().toLocaleLowerCase();
    if (!clean) return localEntries;
    return localEntries.filter((entry) =>
      entry.name.toLocaleLowerCase().includes(clean),
    );
  }, [localEntries, localFilter]);

  const subdirSegments = useMemo(() => {
    const parts = localSubdir
      .split(/[\\/]/)
      .map((item) => item.trim())
      .filter(Boolean);
    return parts.map((segment, index) => ({
      label: segment,
      relativePath: parts.slice(0, index + 1).join("/"),
    }));
  }, [localSubdir]);

  const openLinkedKnowledgeNetwork = () => {
    const linkedPaperIDs = linkedPapers.map((item) => item.id);
    if (linkedPaperIDs.length > 0 || (project?.paperFolderIDs.length ?? 0) > 0) {
      requestKnowledgeNetworkSelection({
        paperIDs: linkedPaperIDs.length > 0 ? linkedPaperIDs : undefined,
        folderIDs: project?.paperFolderIDs,
        mode: "concepts",
      });
    }
    if (onOpenKnowledgeNetwork) {
      onOpenKnowledgeNetwork(
        linkedPaperIDs.length > 0 ? linkedPaperIDs : undefined,
        project?.paperFolderIDs[0],
      );
    } else {
      onNavigate("concepts");
    }
  };

  const desktopFilesAPI =
    typeof window !== "undefined" ? window.illuminate?.projectFiles : undefined;
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const displayPath = (rawPath: string) =>
    blindReview.enabled ? anonymizePath(rawPath) : rawPath;
  const displayFolderName = (rawPath: string) =>
    blindReview.enabled
      ? anonymizeFolderLabel(rawPath)
      : localFolderBasename(rawPath);
  const displayText = (rawText: string) =>
    blindReview.enabled ? anonymizeText(rawText) : rawText;

  return (
    <section className="projects-workspace" aria-label="项目">
      <div className="project-topbar">
        <label>
          当前独立项目工作区
          <select
            aria-label="当前项目"
            value={controller.selectedID}
            disabled={!controller.ready || !!controller.error}
            onChange={(event) => {
              controller.select(event.target.value);
              enterProjectView();
            }}
          >
            {controller.projects
              .filter((item) => !item.archivedAt)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {displayText(item.name)}
                  {item.localFolderPath
                    ? ` (${displayFolderName(item.localFolderPath)})`
                    : ""}
                </option>
              ))}
          </select>
        </label>
        {effectiveShowAll ? (
          project && (
            <button
              type="button"
              className="button primary-button"
              onClick={enterProjectView}
            >
              进入「{displayText(project.name)}」工作区
            </button>
          )
        ) : (
          <button
            type="button"
            className="button secondary-button"
            onClick={() => {
              if (onShowAll) onShowAll();
              else setInternalShowAll(true);
            }}
          >
            所有项目概览
          </button>
        )}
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

      {effectiveShowAll ? (
        <div className="project-collection">
          <header>
            <h2>所有独立项目工作区</h2>
            <p>
              每个项目（包含默认工作区）均拥有独立的资料库、对话上下文、文献文件夹绑定与本地磁盘文件夹连接。
            </p>
          </header>
          <div className="project-collection-grid">
            {controller.projects
              .filter((item) => !item.archivedAt)
              .map((item) => (
                <div
                  className="project-collection-row"
                  key={item.id}
                  data-active={item.id === controller.selectedID || undefined}
                >
                  <button
                    type="button"
                    onClick={() => {
                      controller.select(item.id);
                      enterProjectView();
                    }}
                  >
                    <Icon name="folder" size={22} />
                    <span>
                      <strong>
                        {displayText(item.name)}
                        {item.id === DEFAULT_PROJECT_ID && (
                          <em className="project-badge-pill">默认工作区</em>
                        )}
                      </strong>
                      <small>
                        {item.paperFolderIDs.length} 个关联文献文件夹
                        {item.localFolderPath
                          ? ` · 本地目录: ${displayPath(item.localFolderPath)}`
                          : " · 未关联本地文件夹"}
                        {item.id === controller.selectedID ? " · 当前选中" : ""}
                      </small>
                    </span>
                    <Icon name="chevron" size={14} />
                  </button>
                  <div className="project-collection-actions">
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() => {
                        controller.select(item.id);
                        enterProjectView();
                        void handleBindLocalFolder(item.id);
                      }}
                    >
                      {item.localFolderPath ? "更换文件夹" : "关联本地文件夹"}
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
                </div>
              ))}
          </div>
        </div>
      ) : project ? (
        <div className="project-layout">
          <aside className="project-details">
            <section className="project-hero-card">
              <div className="project-hero-badge">
                <Icon name="folder" size={13} />
                <span>
                  {project.id === DEFAULT_PROJECT_ID
                    ? "默认工作区 · 独立空间"
                    : "独立项目工作区"}
                </span>
              </div>
              <h2>{displayText(project.name)}</h2>
              <p>
                {assets.length} 项保存资料 · {linkedPapers.length} 篇关联文献
                {project.localFolderPath
                  ? ` · 已挂载 ${displayFolderName(project.localFolderPath)}`
                  : ""}
              </p>
              <div className="project-hero-actions">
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
                <button
                  type="button"
                  className="button secondary-button project-terminal-cta"
                  onClick={() => handleOpenTerminalHere()}
                >
                  <Icon name="terminal" size={15} />
                  在此项目打开终端
                </button>
              </div>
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
              <h3>探索 · Explore</h3>
              <div className="project-module-matrix">
                {EXPLORE_MODULES.map((mod) => (
                  <button
                    key={mod.id}
                    type="button"
                    className="project-matrix-card"
                    onClick={() => onNavigate(mod.workspace)}
                  >
                    <Icon name={mod.icon} size={16} />
                    <div>
                      <strong>{mod.title}</strong>
                      <small>{mod.command}</small>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section>
              <h3>数据 · Data</h3>
              <div className="project-module-matrix">
                {DATA_MODULES.map((mod) => (
                  <button
                    key={mod.id}
                    type="button"
                    className="project-matrix-card"
                    onClick={() => onNavigate(mod.workspace)}
                  >
                    <Icon name={mod.icon} size={16} />
                    <div>
                      <strong>{mod.title}</strong>
                      <small>{mod.command}</small>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <section>
              <div className="project-section-heading">
                <h3>文献文件夹与知识网络</h3>
                <button
                  type="button"
                  className="project-link-btn"
                  onClick={openLinkedKnowledgeNetwork}
                >
                  <Icon name={LITERATURE_KNOWLEDGE_ITEM.icon} size={13} />
                  <span>知识网络</span>
                </button>
              </div>
              <p>勾选将文献文件夹关联至本项目，或一键用关联文献创建知识网络。</p>
              {folders.map((folder) => {
                const count = folderPaperCounts.get(folder.id) ?? 0;
                const linked = project.paperFolderIDs.includes(folder.id);
                return (
                  <div
                    className="project-folder-choice"
                    key={folder.id}
                    data-linked={linked || undefined}
                  >
                    <label className="project-folder-check">
                      <input
                        type="checkbox"
                        disabled={working}
                        checked={linked}
                        onChange={(event) =>
                          void associate(folder.id, event.target.checked)
                        }
                      />
                      <span title={folder.name}>{folder.name}</span>
                      <small>{count} 篇</small>
                    </label>
                    <button
                      type="button"
                      title={`打开文献文件夹 ${folder.name}`}
                      aria-label={`打开 ${folder.name}`}
                      onClick={() => onNavigate("library", folder.id)}
                    >
                      <Icon name="chevron" size={13} />
                    </button>
                  </div>
                );
              })}
              {!folders.length && (
                <p className="project-muted-hint">
                  暂未创建文献文件夹，可在「文献 → 创建文件夹」中新建。
                </p>
              )}
              <button
                type="button"
                className="button secondary-button project-knowledge-cta"
                onClick={openLinkedKnowledgeNetwork}
              >
                <Icon name="network" size={14} />
                {linkedPapers.length > 0
                  ? `用 ${linkedPapers.length} 篇关联文献构建知识网络`
                  : "打开多文献知识网络"}
              </button>
            </section>

            <section>
              <h3>终端 · Terminal</h3>
              <button
                type="button"
                className="project-terminal-card"
                onClick={() => handleOpenTerminalHere()}
              >
                <Icon name={TERMINAL_MODULE.icon} size={18} />
                <div>
                  <strong>PowerShell · CMD · SSH</strong>
                  <small>
                    {project.localFolderPath
                      ? `工作目录: ${displayFolderName(project.localFolderPath)}`
                      : "进入命令行终端 · 支持右侧 AI 实时操控"}
                  </small>
                </div>
                <Icon name="chevron" size={13} />
              </button>
            </section>
          </aside>

          <div className="project-assets-pane">
            {/* 本地文件夹连接面板与实时文件浏览器 */}
            <section
              className="project-local-folder-panel"
              aria-label="关联本地文件夹"
              data-bound={Boolean(project.localFolderPath) || undefined}
            >
              <div className="project-local-folder-header">
                <div className="project-local-folder-title">
                  <div className="project-local-folder-headline">
                    <Icon name="folder" size={18} />
                    <h3>关联本地文件夹</h3>
                    <span
                      className={`project-local-status ${project.localFolderPath ? "is-bound" : "is-unbound"}`}
                    >
                      {project.localFolderPath ? "已连接本地目录" : "未关联本地文件夹"}
                    </span>
                  </div>
                  <code
                    className="project-local-path"
                    title={
                      project.localFolderPath
                        ? displayPath(project.localFolderPath)
                        : undefined
                    }
                  >
                    {project.localFolderPath
                      ? displayPath(project.localFolderPath)
                      : "未关联本地文件夹"}
                  </code>
                </div>
                <div className="project-local-folder-actions">
                  <button
                    type="button"
                    className={`button ${project.localFolderPath ? "secondary-button" : "primary-button"}`}
                    disabled={working}
                    onClick={() => void handleBindLocalFolder()}
                  >
                    <Icon name="folder" size={14} />
                    {project.localFolderPath ? "更换文件夹" : "关联本地文件夹"}
                  </button>
                  {desktopFilesAPI && (
                    <button
                      type="button"
                      className="button secondary-button"
                      disabled={working}
                      onClick={handleRevealLocalFolder}
                    >
                      在资源管理器中打开
                    </button>
                  )}
                  {project.localFolderPath && (
                    <>
                      <button
                        type="button"
                        className="button secondary-button"
                        onClick={() => handleOpenTerminalHere()}
                      >
                        <Icon name="terminal" size={14} />
                        在终端打开
                      </button>
                      <button
                        type="button"
                        className="button secondary-button project-unbind-btn"
                        disabled={working}
                        onClick={() => void handleUnbindLocalFolder()}
                      >
                        解除关联
                      </button>
                    </>
                  )}
                </div>
              </div>

              {project.localFolderPath ? (
                <div className="project-local-browser">
                  <div className="project-local-browser-bar">
                    <nav
                      className="project-local-breadcrumbs"
                      aria-label="本地目录路径导航"
                    >
                      <button
                        type="button"
                        aria-current={localSubdir === "" ? "page" : undefined}
                        onClick={() => {
                          setLocalSubdir("");
                          setLocalPreview(undefined);
                        }}
                      >
                        <Icon name="folder" size={13} />
                        {displayFolderName(project.localFolderPath) || "根目录"}
                      </button>
                      {subdirSegments.map((seg) => (
                        <span key={seg.relativePath}>
                          <span className="breadcrumb-sep">/</span>
                          <button
                            type="button"
                            aria-current={
                              localSubdir === seg.relativePath ? "page" : undefined
                            }
                            onClick={() => {
                              setLocalSubdir(seg.relativePath);
                              setLocalPreview(undefined);
                            }}
                          >
                            {displayText(seg.label)}
                          </button>
                        </span>
                      ))}
                    </nav>
                    <div className="project-local-browser-tools">
                      {localSubdir && (
                        <button
                          type="button"
                          className="button secondary-button compact-button"
                          onClick={() => {
                            const parent = subdirSegments.at(-2)?.relativePath ?? "";
                            setLocalSubdir(parent);
                            setLocalPreview(undefined);
                          }}
                        >
                          返回上级
                        </button>
                      )}
                      {desktopFilesAPI?.listLocal && (
                        <button
                          type="button"
                          className="button secondary-button compact-button"
                          disabled={localLoading}
                          onClick={() => void loadLocalDirectory(localSubdir)}
                        >
                          <Icon name="refresh" size={13} />
                          刷新
                        </button>
                      )}
                      <input
                        type="search"
                        className="project-local-search"
                        placeholder="筛选当前目录文件…"
                        aria-label="筛选本地文件夹文件"
                        value={localFilter}
                        onChange={(event) => setLocalFilter(event.target.value)}
                      />
                    </div>
                  </div>

                  <div
                    className="project-local-quickjumps"
                    aria-label="快速跳转功能工作区"
                  >
                    <span>带项目上下文直达：</span>
                    {QUICK_JUMP_MODULES.map((target) => (
                      <button
                        key={target.workspace}
                        type="button"
                        onClick={() =>
                          target.workspace === "terminal"
                            ? handleOpenTerminalHere()
                            : onNavigate(target.workspace)
                        }
                      >
                        <Icon name={target.icon} size={12} />
                        {target.label}
                      </button>
                    ))}
                  </div>

                  {localError && (
                    <p className="project-local-error" role="alert">
                      {localError}
                    </p>
                  )}

                  {!desktopFilesAPI?.listLocal ? (
                    <p className="project-local-empty">
                      浏览器预览已记录路径{" "}
                      <code>{displayPath(project.localFolderPath)}</code>
                      ；在 Windows 桌面版中可实时浏览磁盘子目录与预览原始文件。
                    </p>
                  ) : localLoading ? (
                    <p className="project-local-empty" role="status">
                      正在读取本地文件夹内容…
                    </p>
                  ) : filteredLocalEntries.length > 0 ? (
                    <div className="project-local-list" role="list">
                      {filteredLocalEntries.map((entry) => {
                        const suggested =
                          entry.kind === "file"
                            ? suggestedModuleForFilename(entry.name)
                            : undefined;
                        const activePreview =
                          localPreview?.entry.relativePath === entry.relativePath;
                        return (
                          <div
                            className="project-local-row"
                            role="listitem"
                            key={entry.relativePath}
                            data-selected={activePreview || undefined}
                          >
                            <button
                              type="button"
                              className="project-local-row-main"
                              onClick={() => {
                                if (entry.kind === "directory") {
                                  setLocalSubdir(entry.relativePath);
                                  setLocalPreview(undefined);
                                } else {
                                  void previewLocalFile(entry);
                                }
                              }}
                            >
                              <Icon
                                name={
                                  entry.kind === "directory"
                                    ? "folder"
                                    : "document"
                                }
                                size={16}
                              />
                              <span className="project-local-row-name">
                                <strong>{displayText(entry.name)}</strong>
                                <small>
                                  {entry.kind === "directory"
                                    ? "子文件夹 · 点击进入"
                                    : `${formatBytes(entry.size)}${
                                        entry.updatedAt
                                          ? ` · ${formatDateShort(entry.updatedAt)}`
                                          : ""
                                      }`}
                                </small>
                              </span>
                            </button>
                            <div className="project-local-row-actions">
                              {entry.kind === "directory" ? (
                                <button
                                  type="button"
                                  className="button secondary-button compact-button"
                                  onClick={() =>
                                    handleOpenTerminalHere(entry.relativePath)
                                  }
                                >
                                  在此开终端
                                </button>
                              ) : (
                                <>
                                  {suggested && (
                                    <button
                                      type="button"
                                      className="button secondary-button compact-button"
                                      onClick={() =>
                                        onNavigate(suggested.workspace)
                                      }
                                    >
                                      进入 {suggested.label}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="button secondary-button compact-button"
                                    onClick={() => void previewLocalFile(entry)}
                                  >
                                    预览
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="project-local-empty">
                      {localFilter
                        ? "当前目录下没有匹配该关键词的文件。"
                        : "当前关联文件夹为空。"}
                    </p>
                  )}

                  {localPreview && (
                    <section
                      className="project-file-preview project-local-preview"
                      aria-label={`本地文件预览 ${localPreview.entry.name}`}
                    >
                      <header>
                        <div>
                          <h3>{displayText(localPreview.entry.name)}</h3>
                          <small className="project-local-preview-path">
                            {displayPath(localPreview.fullPath)} ·{" "}
                            {formatBytes(localPreview.bytes.byteLength)}
                            {localPreview.text !== undefined &&
                            localPreview.bytes.byteLength > 120_000
                              ? " · 显示前 120 KB"
                              : ""}
                          </small>
                        </div>
                        <div className="project-preview-toolbar">
                          {/\.(md|markdown)$/i.test(localPreview.entry.name) &&
                            localPreview.text !== undefined && (
                              <button
                                type="button"
                                className="button secondary-button compact-button"
                                onClick={() =>
                                  setLocalPreview((curr) =>
                                    curr
                                      ? {
                                          ...curr,
                                          renderMarkdown: !curr.renderMarkdown,
                                        }
                                      : undefined,
                                  )
                                }
                              >
                                {localPreview.renderMarkdown
                                  ? "查看源码"
                                  : "渲染 Markdown"}
                              </button>
                            )}
                          <button
                            type="button"
                            className="button secondary-button compact-button"
                            disabled={working}
                            onClick={() => void archiveLocalEntryToProject()}
                          >
                            归档至项目资料
                          </button>
                          <button
                            type="button"
                            className="button secondary-button compact-button"
                            onClick={() =>
                              downloadBytes(
                                localPreview.entry.name,
                                localPreview.bytes,
                              )
                            }
                          >
                            导出副本
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title="关闭本地文件预览"
                            onClick={() => setLocalPreview(undefined)}
                          >
                            <Icon name="close" size={15} />
                          </button>
                        </div>
                      </header>
                      {localPreview.text !== undefined ? (
                        localPreview.renderMarkdown ? (
                          <div className="project-markdown-body">
                            <MarkdownText text={localPreview.text} />
                          </div>
                        ) : (
                          <pre>{localPreview.text}</pre>
                        )
                      ) : (
                        <p>
                          此二进制文件不支持纯文本内联预览，可点击上方模块按钮（如
                          HPLC / Data / Spectrum / Structure / Literature）直接导入分析。
                        </p>
                      )}
                    </section>
                  )}
                </div>
              ) : (
                <p className="project-local-unbound-hint">
                  关联本地实验数据目录（例如含 HPLC 压缩包、谱图、计算输出或代码脚本的文件夹）后，可在此直接浏览子文件夹、预览
                  CSV/XYZ/MD/代码文件，并在该目录一键开启 PowerShell/CMD 终端或由右侧
                  AI 助手直接读取。
                </p>
              )}
            </section>

            {/* 项目内部已保存资料、导入文件与笔记 */}
            <header className="project-saved-header">
              <div>
                <h2>项目已保存资料与研究笔记</h2>
                <p>各功能模块中保存的分析记录、导入文件与 Markdown 笔记统一汇总于此。</p>
              </div>
              <div className="project-saved-actions">
                {desktopFilesAPI && (
                  <button
                    type="button"
                    className="button secondary-button"
                    disabled={working || !project}
                    onClick={() => {
                      if (!project) return;
                      void desktopFilesAPI
                        .reveal(project.id)
                        .catch((cause: unknown) =>
                          setError(
                            cause instanceof Error
                              ? cause.message
                              : "无法打开项目内部归档文件夹。",
                          ),
                        );
                    }}
                  >
                    项目归档目录
                  </button>
                )}
                <button
                  type="button"
                  className="button secondary-button"
                  disabled={working}
                  onClick={() => void chooseProjectFiles()}
                >
                  <Icon name="import" size={15} />
                  {working ? "正在保存…" : "导入文件"}
                </button>
              </div>
            </header>

            <input
              className="project-asset-search"
              aria-label="搜索项目资料"
              placeholder="搜索资料名称或类型（如 HPLC、数据分析、结构、研究笔记…）"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />

            <div className="project-asset-list">
              {visibleAssets.map((asset) => {
                const canDelete =
                  asset.namespace === "files" || asset.namespace === "notes";
                return (
                  <div
                    className="project-asset-item"
                    key={`${asset.namespace}:${asset.id}`}
                  >
                    <button
                      type="button"
                      className="project-asset-row"
                      onClick={() => {
                        if (asset.namespace === "files") {
                          const file = files.find(
                            (record) => record.id === asset.id,
                          );
                          if (file) void previewFile(file);
                        } else if (asset.namespace === "notes") {
                          void loadNoteByID(asset.id, project.id).catch(
                            (cause: unknown) =>
                              setError(
                                cause instanceof Error
                                  ? cause.message
                                  : "无法读取笔记。",
                              ),
                          );
                        } else {
                          onOpenAsset(asset, project.id);
                        }
                      }}
                    >
                      <Icon
                        name={
                          asset.namespace === "files"
                            ? "document"
                            : asset.namespace === "notes"
                              ? "note"
                              : "folder"
                        }
                      />
                      <span>
                        <strong>{asset.title}</strong>
                        <small>{namespaceTitle(asset.namespace)}</small>
                      </span>
                      <Icon name="chevron" size={14} />
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        className="project-asset-delete"
                        title={`删除${asset.namespace === "notes" ? "笔记" : "文件"}「${asset.title}」`}
                        aria-label={`删除 ${asset.title}`}
                        disabled={working}
                        onClick={() =>
                          void deleteSavedItem(asset.namespace, asset.id)
                        }
                      >
                        删除
                      </button>
                    )}
                  </div>
                );
              })}
              {!visibleAssets.length && (
                <div className="project-assets-empty">
                  <Icon name="folder" size={30} />
                  <h3>{query ? "没有匹配资料" : "项目中暂无保存资料"}</h3>
                  <p>
                    {query
                      ? "换一个关键词试试。"
                      : "可关联上方本地文件夹、导入归档文件，或进入探索/数据工具保存分析结果。"}
                  </p>
                </div>
              )}
            </div>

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
                      className="button secondary-button compact-button project-unbind-btn"
                      disabled={working}
                      onClick={() =>
                        void deleteSavedItem("files", preview.file.id)
                      }
                    >
                      删除文件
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
                      className="button secondary-button compact-button project-unbind-btn"
                      disabled={working}
                      onClick={() =>
                        void deleteSavedItem("notes", notePreview.id)
                      }
                    >
                      删除笔记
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

            {!!linkedPapers.length && (
              <section className="project-linked-papers">
                <div className="project-section-heading">
                  <h3>项目关联文献（{linkedPapers.length} 篇）</h3>
                  <button
                    type="button"
                    className="project-link-btn"
                    onClick={openLinkedKnowledgeNetwork}
                  >
                    <Icon name="network" size={13} />
                    <span>在知识网络中分析</span>
                  </button>
                </div>
                {linkedPapers.map((paper) => (
                  <button
                    type="button"
                    key={paper.id}
                    onClick={() => onOpenPaper(paper.id)}
                  >
                    <Icon name="document" size={16} />
                    <span>{paper.title || paper.filename}</span>
                  </button>
                ))}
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
  folders = [],
  onCreated,
  onClose,
}: {
  request: ProjectEditorRequest;
  controller: ProjectController;
  folders?: readonly PaperFolder[];
  onCreated?: (project: WorkspaceProject) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(
    request.kind === "rename" ? request.project.name : "",
  );
  const [bindFolderOnCreate, setBindFolderOnCreate] = useState(false);
  const [initialFolderIDs, setInitialFolderIDs] = useState<string[]>([]);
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
            if (request.kind === "create") {
              const created = await controller.create(name, {
                paperFolderIDs: initialFolderIDs,
              });
              if (bindFolderOnCreate) {
                await controller.bindLocalFolder(created.id).catch(() => null);
              }
              onCreated?.(created);
            } else if (request.kind === "rename") {
              await controller.rename(request.project.id, name);
            } else {
              await controller.archive(request.project.id);
            }
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "项目未能保存。");
            setBusy(false);
          }
        }}
      >
        <h2 id="project-editor-title">
          {request.kind === "create"
            ? "创建独立项目工作区"
            : request.kind === "rename"
              ? "重命名项目"
              : "归档项目"}
        </h2>
        {request.kind === "archive" ? (
          <p>
            归档「{request.project.name}
            」后将从导航移除。分析、会话和本地磁盘文件仍然保留，可在归档项目中恢复。
          </p>
        ) : (
          <>
            <label>
              项目名称
              <input
                value={name}
                maxLength={100}
                autoFocus
                disabled={busy}
                required
                placeholder="例如：2025秋季光还原体系研究"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {request.kind === "create" && (
              <div className="project-create-options">
                <label className="project-create-checkbox">
                  <input
                    type="checkbox"
                    checked={bindFolderOnCreate}
                    disabled={busy}
                    onChange={(event) =>
                      setBindFolderOnCreate(event.target.checked)
                    }
                  />
                  <span>创建后立即选择并关联本地磁盘文件夹</span>
                </label>
                {folders.length > 0 && (
                  <div className="project-create-folders">
                    <small>关联文献文件夹（可选，后续可随时调整）：</small>
                    <div className="project-create-folder-pills">
                      {folders.map((folder) => {
                        const active = initialFolderIDs.includes(folder.id);
                        return (
                          <button
                            key={folder.id}
                            type="button"
                            aria-pressed={active}
                            disabled={busy}
                            onClick={() =>
                              setInitialFolderIDs((current) =>
                                active
                                  ? current.filter((id) => id !== folder.id)
                                  : [...current, folder.id],
                              )
                            }
                          >
                            {folder.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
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
  if (!Number.isFinite(value) || value <= 0) return "0 KB";
  return value >= 1024 * 1024
    ? `${(value / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(value / 1024))} KB`;
}

function formatDateShort(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));
  } catch {
    return "";
  }
}

function downloadProjectFile(file: ProjectFile) {
  const url = URL.createObjectURL(file.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function downloadBytes(filename: string, bytes: Uint8Array) {
  const blob = new Blob([new Uint8Array(bytes)]);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
