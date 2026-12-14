import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  DEFAULT_LAMMPS_OPTIONS,
  type LAMMPSImportOptions,
} from "./lammps";
import {
  readMoleculeFiles,
  type MoleculeSourceFile,
} from "./moleculeFiles";
import { formatFromFilename } from "./parsers";
import type { MoleculeFolderFilter } from "./ProjectLibrary";
import {
  createMoleculeProjectID,
  defaultMoleculeProjectStore,
  loadMoleculeProject,
  MoleculeProjectStorageError,
  type MoleculeProjectFolder,
  type MoleculeProjectMetadata,
  type MoleculeProjectSavedState,
  type MoleculeProjectStore,
} from "./projectStore";
import {
  MoleculeParseError,
  type MoleculeDataset,
} from "./types";

import { clearBrandedStorage, readBrandedStorage } from "../workbench/brandStorage";

const ACTIVE_PROJECT_SESSION_KEY = "illuminate.molecule.activeProjectID";

/** Only applies to readers that must materialize complete text in memory. */
export const MAX_MOLECULE_PROJECT_BYTES = 4 * 1024 * 1024 * 1024;

export interface ActiveMoleculeProject {
  dataset: MoleculeDataset;
  metadata: MoleculeProjectMetadata;
  state?: MoleculeProjectSavedState;
}

export interface UseMoleculeProjectsOptions {
  projectStore?: MoleculeProjectStore;
  initialDocumentID?: string;
  initialDataset?: MoleculeDataset | null;
  onDatasetChange?(dataset: MoleculeDataset): void;
  /** Flush the currently mounted project immediately before a parsed import is committed. */
  beforeCommit?(): Promise<void>;
}

export interface UseMoleculeProjectsResult {
  store: MoleculeProjectStore;
  projects: MoleculeProjectMetadata[];
  folders: MoleculeProjectFolder[];
  folderFilter: MoleculeFolderFilter;
  setFolderFilter: Dispatch<SetStateAction<MoleculeFolderFilter>>;
  loaded?: ActiveMoleculeProject;
  error: string | null;
  setError: Dispatch<SetStateAction<string | null>>;
  busy: boolean;
  isCatalogLoading: boolean;
  progress: string | null;
  importFiles(
    files: readonly File[],
    options?: LAMMPSImportOptions,
    append?: boolean,
  ): Promise<boolean>;
  openProject(project: MoleculeProjectMetadata | string): Promise<void>;
  renameProject(project: MoleculeProjectMetadata, title: string): Promise<boolean>;
  deleteProject(project: MoleculeProjectMetadata): Promise<boolean>;
  moveProject(project: MoleculeProjectMetadata, folderID?: string): Promise<boolean>;
  createFolder(name: string): Promise<boolean>;
  renameFolder(folder: MoleculeProjectFolder, name: string): Promise<boolean>;
  deleteFolder(folder: MoleculeProjectFolder): Promise<boolean>;
  cancel(): void;
}

interface ProjectCatalog {
  projects: MoleculeProjectMetadata[];
  folders: MoleculeProjectFolder[];
}

function errorMessage(error: unknown): string {
  if (error instanceof MoleculeParseError || error instanceof MoleculeProjectStorageError) {
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return "无法完成分子项目操作。请确认所选文件完整且格式受支持。";
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  return (
    typeof DOMException !== "undefined" &&
    error instanceof DOMException &&
    error.name === "AbortError"
  );
}

function sessionProjectID(): string | undefined {
  try {
    const storage = globalThis.sessionStorage;
    return storage ? readBrandedStorage(storage, ACTIVE_PROJECT_SESSION_KEY) || undefined : undefined;
  } catch {
    return undefined;
  }
}

function rememberSessionProject(id: string | undefined): void {
  try {
    const storage = globalThis.sessionStorage;
    if (!storage) return;
    if (id) storage.setItem(ACTIVE_PROJECT_SESSION_KEY, id);
    else clearBrandedStorage(storage, ACTIVE_PROJECT_SESSION_KEY);
  } catch {
    // A disabled sessionStorage must not prevent opening a local project.
  }
}

function safeFilenameStem(value: string): string {
  const withoutExtension = value.replace(/\.[^.]+$/, "");
  return (
    withoutExtension
      .replace(/[^\p{L}\p{N}._-]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "molecule"
  );
}

export function suggestedMoleculeProjectTitle(
  dataset: MoleculeDataset,
  filename: string,
): string {
  const genericTitles = new Set([
    "xyz structure",
    "pdb structure",
    "gro structure",
    "mol2 structure",
    "arc structure",
    "psf topology",
    "lammps structure",
  ]);
  const parsedTitle = dataset.title.trim();
  const title =
    parsedTitle &&
    !genericTitles.has(parsedTitle.toLocaleLowerCase()) &&
    !/^\(?\s*written\s+by\s+ase\s*\)?$/i.test(parsedTitle)
      ? parsedTitle
      : safeFilenameStem(filename);
  return title.slice(0, 120);
}

export function uniqueMoleculeProjectTitle(
  desired: string,
  projects: readonly Pick<MoleculeProjectMetadata, "title">[],
): string {
  const used = new Set(projects.map((project) => project.title.trim().toLocaleLowerCase()));
  if (!used.has(desired.trim().toLocaleLowerCase())) return desired;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const ending = ` (${suffix})`;
    const candidate = `${desired.slice(0, Math.max(1, 120 - ending.length))}${ending}`;
    if (!used.has(candidate.toLocaleLowerCase())) return candidate;
  }
  return `${desired.slice(0, 107)} (${Date.now()})`;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Keep user-authored workspace choices while discarding values derived from old frames. */
export function stateAfterMoleculeAppend(
  saved: MoleculeProjectSavedState | undefined,
  nextFrameCount: number,
): MoleculeProjectSavedState {
  const next = saved ? structuredClone(saved) : {};
  const maximumFrame = Math.max(0, nextFrameCount - 1);
  next.frameIndex = typeof next.frameIndex === "number" && Number.isFinite(next.frameIndex)
    ? Math.max(0, Math.min(maximumFrame, Math.floor(next.frameIndex)))
    : 0;
  const analysis = objectRecord(next.analysis);
  if (analysis) {
    const { report: _discardedReport, ...preserved } = analysis;
    next.analysis = { ...preserved, metrics: [], cvSeries: [] };
  }
  return next;
}

export function moleculeProjectByteLength(
  files: readonly Pick<Blob, "size">[],
): number {
  return files.reduce((total, file) => total + file.size, 0);
}

export function validateMoleculeProjectByteLength(
  files: readonly { size: number; name?: string }[],
): void {
  const total = moleculeProjectByteLength(files.filter(file => {
    if (!file.name) return true;
    const format = formatFromFilename(file.name);
    return format !== "lammps-dump" && format !== "dcd" && format !== "xyz";
  }));
  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_MOLECULE_PROJECT_BYTES) {
    throw new MoleculeParseError(
      "CAPACITY_EXCEEDED",
      "所选项目文件合计超过 4 GB。请拆分为多个项目后再导入。",
    );
  }
}

export function hasFolderNameConflict(
  folders: readonly MoleculeProjectFolder[],
  name: string,
  excludingID?: string,
): boolean {
  const normalized = name.trim().toLocaleLowerCase();
  return folders.some(
    (folder) =>
      folder.id !== excludingID &&
      folder.name.trim().toLocaleLowerCase() === normalized,
  );
}

function normalizeLAMMPSOptions(
  options: LAMMPSImportOptions = {},
): Required<LAMMPSImportOptions> {
  return {
    atomStyle: options.atomStyle ?? DEFAULT_LAMMPS_OPTIONS.atomStyle,
    units: options.units ?? DEFAULT_LAMMPS_OPTIONS.units,
    unwrapImages: options.unwrapImages ?? DEFAULT_LAMMPS_OPTIONS.unwrapImages,
    elementMapping: options.elementMapping ?? DEFAULT_LAMMPS_OPTIONS.elementMapping,
    frameStride: options.frameStride ?? DEFAULT_LAMMPS_OPTIONS.frameStride,
  };
}

function sameLAMMPSOptions(
  left: LAMMPSImportOptions,
  right: LAMMPSImportOptions,
): boolean {
  const first = normalizeLAMMPSOptions(left);
  const second = normalizeLAMMPSOptions(right);
  return (
    first.atomStyle === second.atomStyle &&
    first.units === second.units &&
    first.unwrapImages === second.unwrapImages &&
    first.elementMapping.trim() === second.elementMapping.trim() &&
    first.frameStride === second.frameStride
  );
}

function initialProject(dataset: MoleculeDataset): ActiveMoleculeProject {
  const filenames = dataset.sourceFiles?.length ? [...dataset.sourceFiles] : undefined;
  const filename = filenames?.[0] ?? "initial";
  return {
    dataset,
    metadata: {
      id: "initial",
      title: dataset.title || "Molecule",
      filename,
      filenames,
      createdAt: 0,
      atomCount: dataset.atoms.length,
      frameCount: dataset.frames.length,
    },
  };
}

function projectSources(project: {
  filename: string;
  source: Blob;
  sources?: MoleculeSourceFile[];
}): MoleculeSourceFile[] {
  return project.sources?.length
    ? project.sources.map((source) => ({ name: source.name, blob: source.blob }))
    : [{ name: project.filename, blob: project.source }];
}

function sourcesInDatasetOrder(
  sources: readonly MoleculeSourceFile[],
  orderedNames: readonly string[] | undefined,
): MoleculeSourceFile[] {
  if (!orderedNames?.length) return [...sources];
  const remaining = [...sources];
  const ordered: MoleculeSourceFile[] = [];
  for (const name of orderedNames) {
    const index = remaining.findIndex((source) => source.name === name);
    if (index >= 0) ordered.push(...remaining.splice(index, 1));
  }
  return [...ordered, ...remaining];
}

function assertAppendFiles(files: readonly File[]): void {
  const families = new Set<string>();
  for (const file of files) {
    const format = formatFromFilename(file.name);
    if (format !== "dcd" && format !== "lammps-dump" && format !== "arc") {
      throw new MoleculeParseError(
        "UNSUPPORTED_FORMAT",
        "追加时请选择同类型的 ARC、DCD 或 lammpstrj／dump 轨迹。结构或拓扑文件请新建项目导入。",
      );
    }
    families.add(format);
  }
  if (families.size > 1) {
    throw new MoleculeParseError("UNSUPPORTED_FORMAT", "ARC、DCD 和 LAMMPS dump 不能混合追加，请分别建立项目。" );
  }
}

function nextProjectAfterDeletion(
  previous: readonly MoleculeProjectMetadata[],
  remaining: readonly MoleculeProjectMetadata[],
  deletedID: string,
): MoleculeProjectMetadata | undefined {
  if (!remaining.length) return undefined;
  const previousIndex = previous.findIndex((project) => project.id === deletedID);
  if (previousIndex < 0) return remaining[0];
  return remaining[Math.min(previousIndex, remaining.length - 1)];
}

export function useMoleculeProjects({
  projectStore,
  initialDataset = null,
  initialDocumentID,
  onDatasetChange,
  beforeCommit,
}: UseMoleculeProjectsOptions = {}): UseMoleculeProjectsResult {
  const store = useMemo(
    () => projectStore ?? defaultMoleculeProjectStore(),
    [projectStore],
  );
  const [projects, setProjects] = useState<MoleculeProjectMetadata[]>([]);
  const [folders, setFolders] = useState<MoleculeProjectFolder[]>([]);
  const [folderFilter, setFolderFilter] = useState<MoleculeFolderFilter>(null);
  const [loaded, setLoaded] = useState<ActiveMoleculeProject | undefined>(() =>
    initialDataset ? initialProject(initialDataset) : undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [readBusy, setReadBusy] = useState(false);
  const [mutationCount, setMutationCount] = useState(0);
  const [isCatalogLoading, setIsCatalogLoading] = useState(true);
  const [progress, setProgress] = useState<string | null>(null);
  const catalogGeneration = useRef(0);
  const readGeneration = useRef(0);
  const activeRead = useRef<AbortController | undefined>(undefined);
  const onDatasetChangeRef = useRef(onDatasetChange);
  const beforeCommitRef = useRef(beforeCommit);
  const explicitOpen = useRef(initialDocumentID);

  useEffect(() => {
    onDatasetChangeRef.current = onDatasetChange;
  }, [onDatasetChange]);

  useEffect(() => {
    beforeCommitRef.current = beforeCommit;
  }, [beforeCommit]);

  const refreshCatalog = useCallback(async (): Promise<ProjectCatalog | undefined> => {
    const generation = ++catalogGeneration.current;
    const [nextProjects, nextFolders] = await Promise.all([
      store.listProjects(),
      store.listFolders(),
    ]);
    if (generation !== catalogGeneration.current) return undefined;
    setProjects(nextProjects);
    setFolders(nextFolders);
    setFolderFilter((current) =>
      typeof current === "string" &&
      !nextFolders.some((folder) => folder.id === current)
        ? null
        : current,
    );
    return { projects: nextProjects, folders: nextFolders };
  }, [store]);

  const cancel = useCallback(() => {
    readGeneration.current += 1;
    activeRead.current?.abort();
    activeRead.current = undefined;
    setReadBusy(false);
    setProgress(null);
  }, []);

  const beginRead = useCallback((message: string) => {
    activeRead.current?.abort();
    const controller = new AbortController();
    const generation = ++readGeneration.current;
    activeRead.current = controller;
    setReadBusy(true);
    setError(null);
    setProgress(message);
    return { controller, generation };
  }, []);

  const finishRead = useCallback((generation: number, controller: AbortController) => {
    if (
      generation !== readGeneration.current ||
      activeRead.current !== controller
    ) {
      return;
    }
    activeRead.current = undefined;
    setReadBusy(false);
    setProgress(null);
  }, []);

  const commitLoaded = useCallback((next: ActiveMoleculeProject) => {
    setLoaded(next);
    rememberSessionProject(next.metadata.id === "initial" ? undefined : next.metadata.id);
    onDatasetChangeRef.current?.(next.dataset);
  }, []);

  const openProject = useCallback(
    async (selection: MoleculeProjectMetadata | string): Promise<void> => {
      const { controller, generation } = beginRead(
        typeof selection === "string" ? "正在打开轨迹…" : `正在打开 ${selection.title}…`,
      );
      try {
        // Chat can save a trajectory while the same viewer stays mounted.
        // Re-read the scoped catalog before deciding that a new result is missing.
        const project = typeof selection === "string"
          ? (await refreshCatalog())?.projects.find(item => item.id === selection)
          : selection;
        controller.signal.throwIfAborted();
        if (!project) throw new MoleculeProjectStorageError("该分子资料已不存在或不属于当前项目。");
        const [result, state] = await Promise.all([
          loadMoleculeProject(store, project.id, {
            signal: controller.signal,
            onProgress: (message) => {
              if (generation === readGeneration.current) setProgress(message);
            },
          }),
          store.getProjectState(project.id),
        ]);
        controller.signal.throwIfAborted();
        if (generation !== readGeneration.current) return;
        commitLoaded({
          dataset: result.dataset,
          metadata: result.metadata,
          state,
        });
      } catch (caught) {
        if (!isAbort(caught, controller.signal) && generation === readGeneration.current) {
          setError(errorMessage(caught));
        }
      } finally {
        finishRead(generation, controller);
      }
    },
    [beginRead, commitLoaded, finishRead, refreshCatalog, store],
  );

  useEffect(() => {
    let disposed = false;
    const lifecycle = ++catalogGeneration.current;
    activeRead.current?.abort();
    readGeneration.current += 1;
    activeRead.current = undefined;
    setReadBusy(false);
    setProgress(null);
    setLoaded(initialDataset ? initialProject(initialDataset) : undefined);
    setIsCatalogLoading(true);

    void (async () => {
      try {
        const [nextProjects, nextFolders] = await Promise.all([
          store.listProjects(),
          store.listFolders(),
        ]);
        if (disposed || lifecycle !== catalogGeneration.current) return;
        setProjects(nextProjects);
        setFolders(nextFolders);
        setFolderFilter((current) =>
          typeof current === "string" &&
          !nextFolders.some((folder) => folder.id === current)
            ? null
            : current,
        );
        setIsCatalogLoading(false);
        if (initialDataset || explicitOpen.current) return;
        const remembered = sessionProjectID();
        const target =
          nextProjects.find((project) => project.id === remembered) ?? nextProjects[0];
        if (target) await openProject(target);
        else rememberSessionProject(undefined);
      } catch (caught) {
        if (!disposed && lifecycle === catalogGeneration.current) {
          setError(errorMessage(caught));
          setIsCatalogLoading(false);
        }
      }
    })();

    return () => {
      disposed = true;
      catalogGeneration.current += 1;
      readGeneration.current += 1;
      activeRead.current?.abort();
      activeRead.current = undefined;
    };
  }, [initialDataset, openProject, store]);

  const performMutation = useCallback(
    async (operation: () => Promise<void>): Promise<boolean> => {
      setMutationCount((current) => current + 1);
      setError(null);
      try {
        await operation();
        return true;
      } catch (caught) {
        setError(errorMessage(caught));
        return false;
      } finally {
        setMutationCount((current) => Math.max(0, current - 1));
      }
    },
    [],
  );

  const importFiles = useCallback(
    async (
      files: readonly File[],
      options: LAMMPSImportOptions = {},
      append = false,
    ): Promise<boolean> => {
      const { controller, generation } = beginRead(
        append ? "正在追加轨迹…" : "正在读取结构和轨迹…",
      );
      let committed = false;
      try {
        if (!files.length) {
          throw new MoleculeParseError("INCOMPLETE_RECORD", "请至少选择一个分子文件。");
        }
        const incoming: MoleculeSourceFile[] = files.map((file) => ({
          name: file.name,
          blob: file,
        }));
        let sources = incoming;
        let existing: Awaited<ReturnType<MoleculeProjectStore["getProject"]>>;
        let existingState: MoleculeProjectSavedState | undefined;
        let effectiveOptions = options;

        if (append) {
          if (!loaded || loaded.metadata.id === "initial") {
            throw new MoleculeProjectStorageError("请先打开要追加轨迹的本地项目。");
          }
          assertAppendFiles(files);
          existing = await store.getProject(loaded.metadata.id);
          controller.signal.throwIfAborted();
          if (!existing) {
            throw new MoleculeProjectStorageError("找不到要追加轨迹的本地项目。");
          }
          if (
            existing.importOptions &&
            Object.keys(options).length > 0 &&
            !sameLAMMPSOptions(existing.importOptions, options)
          ) {
            throw new MoleculeProjectStorageError(
              "追加轨迹须沿用原项目的 LAMMPS 单位、atom_style、元素映射和采样设置。",
            );
          }
          effectiveOptions = existing.importOptions ?? options;
          sources = [...projectSources(existing), ...incoming];
        }

        validateMoleculeProjectByteLength(sources.map(({ name, blob }) => ({ name, size: blob.size })));
        const dataset = await readMoleculeFiles(sources, effectiveOptions, {
          signal: controller.signal,
          onProgress: (message) => {
            if (generation === readGeneration.current) setProgress(message);
          },
        });
        controller.signal.throwIfAborted();
        if (generation !== readGeneration.current) return false;
        await beforeCommitRef.current?.();
        controller.signal.throwIfAborted();
        if (generation !== readGeneration.current) return false;
        if (existing) {
          existingState = await store.getProjectState(existing.id);
          controller.signal.throwIfAborted();
          if (generation !== readGeneration.current) return false;
        }
        sources = sourcesInDatasetOrder(sources, dataset.sourceFiles);

        const id = existing?.id ?? createMoleculeProjectID("molecule");
        const folderID = existing
          ? existing.folderID
          : typeof folderFilter === "string" &&
              folders.some((folder) => folder.id === folderFilter)
            ? folderFilter
            : undefined;
        const title = existing?.title ?? uniqueMoleculeProjectTitle(
          suggestedMoleculeProjectTitle(dataset, sources[0].name),
          projects,
        );
        const committedMetadata = await store.putProject({
          id,
          title,
          filename: sources[0].name,
          filenames: sources.map((source) => source.name),
          createdAt: existing?.createdAt ?? Date.now(),
          folderID,
          atomCount: dataset.atoms.length,
          frameCount: dataset.frames.length,
          importOptions: effectiveOptions,
          source: sources[0].blob,
          sources,
          dataset,
        });
        committed = true;
        const nextState = existing
          ? stateAfterMoleculeAppend(existingState, dataset.frames.length)
          : {};
        if (existing) {
          await store.saveProjectState(id, nextState, committedMetadata.revision);
        }

        const catalog = await refreshCatalog();
        if (!catalog || generation !== readGeneration.current || controller.signal.aborted) return true;
        const metadata = catalog.projects.find((project) => project.id === id);
        if (!metadata) {
          throw new MoleculeProjectStorageError("项目已保存，但无法重新载入其索引。");
        }
        commitLoaded({
          dataset,
          metadata,
          state: nextState,
        });
        return true;
      } catch (caught) {
        if (committed) {
          if (generation === readGeneration.current) {
            setError(`项目文件已保存，但界面刷新未完成：${errorMessage(caught)}`);
          }
          return true;
        }
        if (!isAbort(caught, controller.signal) && generation === readGeneration.current) {
          setError(errorMessage(caught));
        }
        return false;
      } finally {
        finishRead(generation, controller);
      }
    },
    [
      beginRead,
      commitLoaded,
      finishRead,
      folderFilter,
      folders,
      loaded,
      projects,
      refreshCatalog,
      store,
    ],
  );

  const renameProject = useCallback(
    async (project: MoleculeProjectMetadata, title: string): Promise<boolean> => {
      if (title.trim() === project.title) return true;
      return performMutation(async () => {
        await store.renameProject(project.id, title);
        const catalog = await refreshCatalog();
        const metadata = catalog?.projects.find((item) => item.id === project.id);
        if (metadata) {
          setLoaded((current) =>
            current?.metadata.id === project.id
              ? { ...current, metadata }
              : current,
          );
        }
      });
    },
    [performMutation, refreshCatalog, store],
  );

  const moveProject = useCallback(
    async (
      project: MoleculeProjectMetadata,
      folderID?: string,
    ): Promise<boolean> => {
      if (project.folderID === folderID) return true;
      return performMutation(async () => {
        await store.moveProject(project.id, folderID);
        const catalog = await refreshCatalog();
        const metadata = catalog?.projects.find((item) => item.id === project.id);
        if (metadata) {
          setLoaded((current) =>
            current?.metadata.id === project.id
              ? { ...current, metadata }
              : current,
          );
        }
      });
    },
    [performMutation, refreshCatalog, store],
  );

  const deleteProject = useCallback(
    async (project: MoleculeProjectMetadata): Promise<boolean> =>
      performMutation(async () => {
        const deletingActiveProject = loaded?.metadata.id === project.id;
        if (deletingActiveProject) cancel();
        await store.deleteProject(project.id);
        const catalog = await refreshCatalog();
        if (!catalog || !deletingActiveProject) return;
        const next = nextProjectAfterDeletion(projects, catalog.projects, project.id);
        if (next) await openProject(next);
        else {
          setLoaded(undefined);
          rememberSessionProject(undefined);
        }
      }),
    [cancel, loaded?.metadata.id, openProject, performMutation, projects, refreshCatalog, store],
  );

  const createFolder = useCallback(
    async (name: string): Promise<boolean> =>
      performMutation(async () => {
        const normalized = name.trim();
        if (!normalized) {
          throw new MoleculeProjectStorageError("文件夹名称不能为空。");
        }
        if (hasFolderNameConflict(folders, normalized)) {
          throw new MoleculeProjectStorageError("已存在同名文件夹。");
        }
        const id = createMoleculeProjectID("folder");
        await store.putFolder({ id, name: normalized, createdAt: Date.now() });
        await refreshCatalog();
        setFolderFilter(id);
      }),
    [folders, performMutation, refreshCatalog, store],
  );

  const renameFolder = useCallback(
    async (folder: MoleculeProjectFolder, name: string): Promise<boolean> =>
      performMutation(async () => {
        const normalized = name.trim();
        if (!normalized) {
          throw new MoleculeProjectStorageError("文件夹名称不能为空。");
        }
        if (hasFolderNameConflict(folders, normalized, folder.id)) {
          throw new MoleculeProjectStorageError("已存在同名文件夹。");
        }
        if (normalized === folder.name) return;
        await store.renameFolder(folder.id, normalized);
        await refreshCatalog();
      }),
    [folders, performMutation, refreshCatalog, store],
  );

  const deleteFolder = useCallback(
    async (folder: MoleculeProjectFolder): Promise<boolean> =>
      performMutation(async () => {
        await store.deleteFolder(folder.id);
        await refreshCatalog();
        setFolderFilter((current) => (current === folder.id ? null : current));
        setLoaded((current) =>
          current?.metadata.folderID === folder.id
            ? {
                ...current,
                metadata: { ...current.metadata, folderID: undefined },
              }
            : current,
        );
      }),
    [performMutation, refreshCatalog, store],
  );

  return {
    store,
    projects,
    folders,
    folderFilter,
    setFolderFilter,
    loaded,
    error,
    setError,
    busy: readBusy || mutationCount > 0,
    isCatalogLoading,
    progress,
    importFiles,
    openProject,
    renameProject,
    deleteProject,
    moveProject,
    createFolder,
    renameFolder,
    deleteFolder,
    cancel,
  };
}
