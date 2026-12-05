import {
  readMoleculeFiles,
  type MoleculeReadControl,
  type MoleculeSourceFile,
} from "./moleculeFiles";
import type { LAMMPSImportOptions } from "./lammps";
import { validateMoleculeDataset } from "./parsers";
import type { MoleculeDataset } from "./types";
import { brandedDatabaseName } from "../workbench/brandStorage";

export interface MoleculeProjectMetadata {
  id: string;
  title: string;
  /** First source name retained for version-one callers and compact labels. */
  filename: string;
  /** Ordered project inputs. Missing on version-one records. */
  filenames?: string[];
  /** Changes whenever the project's complete source group is replaced. */
  revision?: string;
  createdAt: number;
  folderID?: string;
  /** Unified research project. Legacy molecular projects belong to the default workspace. */
  workspaceProjectID?: string;
  atomCount?: number;
  frameCount?: number;
  importOptions?: LAMMPSImportOptions;
}

export interface MoleculeProjectFolder {
  id: string;
  name: string;
  createdAt: number;
  workspaceProjectID?: string;
}

export interface StoredMoleculeProject extends MoleculeProjectMetadata {
  /** First source retained for version-one callers. `sources` is authoritative when present. */
  source: Blob;
  sources?: MoleculeSourceFile[];
  /** Parsed cache for this exact source revision. */
  dataset?: MoleculeDataset;
}

export type MoleculeProjectSavedState = Record<string, unknown>;

export interface LoadedMoleculeProject {
  metadata: MoleculeProjectMetadata;
  dataset: MoleculeDataset;
}

export interface MoleculeProjectStore {
  listProjects(): Promise<MoleculeProjectMetadata[]>;
  getProject(id: string): Promise<StoredMoleculeProject | undefined>;
  /** Atomically replaces a project's files/cache and returns the committed revision. */
  putProject(project: StoredMoleculeProject): Promise<MoleculeProjectMetadata>;
  renameProject(id: string, title: string): Promise<void>;
  moveProject(id: string, folderID?: string): Promise<void>;
  deleteProject(id: string): Promise<void>;
  listFolders(): Promise<MoleculeProjectFolder[]>;
  putFolder(folder: MoleculeProjectFolder): Promise<void>;
  renameFolder(id: string, name: string): Promise<void>;
  /** Deletes the folder only. Projects in it are moved to the unfiled group. */
  deleteFolder(id: string): Promise<void>;
  getProjectState(id: string): Promise<MoleculeProjectSavedState | undefined>;
  saveProjectState(
    id: string,
    state: MoleculeProjectSavedState,
    expectedRevision?: string,
  ): Promise<void>;
}

export class MoleculeProjectStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "MoleculeProjectStorageError";
  }
}

// Desktop launch modes already use separate Chromium profiles.
const DATABASE_NAME = typeof window !== "undefined" && !window.illuminate && new URLSearchParams(window.location.search).get("dataPreview") === "1"
  ? "illuminate-molecule-projects-preview" : "illuminate-molecule-projects";
const DATABASE_VERSION = 2;
const PROJECT_STORE = "projects";
const SOURCE_STORE = "sources";
const FOLDER_STORE = "folders";
const PROJECT_FILE_STORE = "projectFiles";
const PROJECT_FILE_PROJECT_INDEX = "projectID";
const PROJECT_STATE_STORE = "projectStates";
const PROJECT_DATASET_STORE = "projectDatasets";

interface StoredSource {
  id: string;
  source: Blob;
}

interface StoredProjectFile {
  key: string;
  projectID: string;
  ordinal: number;
  name: string;
  blob: Blob;
}

interface StoredProjectState {
  id: string;
  /** Missing only on version-one records written before project revisions existed. */
  revision?: string;
  state: MoleculeProjectSavedState;
}

interface StoredProjectDataset {
  id: string;
  revision: string;
  dataset: MoleculeDataset;
}

function projectMetadata(project: MoleculeProjectMetadata): MoleculeProjectMetadata {
  const result: MoleculeProjectMetadata = {
    id: project.id,
    title: project.title,
    filename: project.filename,
    createdAt: project.createdAt,
  };
  if (project.filenames?.length) result.filenames = [...project.filenames];
  if (project.revision) result.revision = project.revision;
  if (project.folderID) result.folderID = project.folderID;
  if (project.workspaceProjectID) result.workspaceProjectID = project.workspaceProjectID;
  if (project.atomCount !== undefined) result.atomCount = project.atomCount;
  if (project.frameCount !== undefined) result.frameCount = project.frameCount;
  if (project.importOptions) result.importOptions = { ...project.importOptions };
  return result;
}

function folderMetadata(folder: MoleculeProjectFolder): MoleculeProjectFolder {
  return { id: folder.id, name: folder.name, createdAt: folder.createdAt,
    ...(folder.workspaceProjectID ? { workspaceProjectID: folder.workspaceProjectID } : {}) };
}

function requireIdentifier(value: string, label: string): string {
  const normalized = value.trim();
  if (!normalized) throw new MoleculeProjectStorageError(`${label}不能为空。`);
  return normalized;
}

function requireName(value: string, label: string, maximumLength = 120): string {
  const normalized = value.trim();
  if (!normalized) throw new MoleculeProjectStorageError(`${label}不能为空。`);
  if (normalized.length > maximumLength) {
    throw new MoleculeProjectStorageError(`${label}不能超过 ${maximumLength} 个字符。`);
  }
  return normalized;
}

function requireOptionalCount(value: number | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MoleculeProjectStorageError(`${label}无效。`);
  }
  return value;
}

function cloneBlob(blob: Blob): Blob {
  return blob.slice(0, blob.size, blob.type);
}

function validateSources(project: StoredMoleculeProject): MoleculeSourceFile[] {
  const candidates = project.sources?.length
    ? project.sources
    : [{ name: project.filename, blob: project.source }];
  if (!candidates.length) {
    throw new MoleculeProjectStorageError("项目缺少可恢复的原始文件。");
  }
  return candidates.map((item) => {
    const name = requireName(item.name, "源文件名", 255);
    if (!(item.blob instanceof Blob)) {
      throw new MoleculeProjectStorageError(`源文件“${name}”已损坏或缺失。`);
    }
    return { name, blob: item.blob };
  });
}

interface ValidatedProject {
  metadata: MoleculeProjectMetadata;
  sources: MoleculeSourceFile[];
  dataset?: MoleculeDataset;
}

function validateProject(project: StoredMoleculeProject): ValidatedProject {
  const id = requireIdentifier(project.id, "项目 ID");
  const title = requireName(project.title, "项目名称");
  if (!Number.isFinite(project.createdAt) || project.createdAt < 0) {
    throw new MoleculeProjectStorageError("项目创建时间无效。");
  }
  const sources = validateSources(project);
  const filename = sources[0].name;
  const revision = createProjectRevision();
  let dataset: MoleculeDataset | undefined;
  if (project.dataset) {
    validateMoleculeDataset(project.dataset);
    dataset = project.dataset;
  }
  const suppliedAtomCount = requireOptionalCount(project.atomCount, "原子数量");
  const suppliedFrameCount = requireOptionalCount(project.frameCount, "轨迹帧数");
  if (dataset && suppliedAtomCount !== undefined && suppliedAtomCount !== dataset.atoms.length) {
    throw new MoleculeProjectStorageError("项目原子数量与解析缓存不一致。");
  }
  if (dataset && suppliedFrameCount !== undefined && suppliedFrameCount !== dataset.frames.length) {
    throw new MoleculeProjectStorageError("项目轨迹帧数与解析缓存不一致。");
  }
  return {
    metadata: projectMetadata({
      id,
      title,
      filename,
      filenames: sources.map((item) => item.name),
      revision,
      createdAt: project.createdAt,
      folderID: project.folderID ? requireIdentifier(project.folderID, "文件夹 ID") : undefined,
      workspaceProjectID: project.workspaceProjectID ? requireIdentifier(project.workspaceProjectID, "所属项目 ID") : undefined,
      atomCount: dataset?.atoms.length ?? suppliedAtomCount,
      frameCount: dataset?.frames.length ?? suppliedFrameCount,
      importOptions: project.importOptions,
    }),
    sources,
    dataset,
  };
}

function cloneSavedState(state: MoleculeProjectSavedState): MoleculeProjectSavedState {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    throw new MoleculeProjectStorageError("项目状态无效。");
  }
  try {
    return structuredClone(state);
  } catch (error) {
    throw new MoleculeProjectStorageError("项目状态包含无法保存的数据。", { cause: error });
  }
}

function projectFileKey(projectID: string, ordinal: number): string {
  return `${projectID}\u0000${ordinal.toString().padStart(8, "0")}`;
}

function createProjectRevision(): string {
  const randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUUID) return randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function storedProjectFiles(projectID: string, sources: readonly MoleculeSourceFile[]): StoredProjectFile[] {
  return sources.map((source, ordinal) => ({
    key: projectFileKey(projectID, ordinal),
    projectID,
    ordinal,
    name: source.name,
    blob: source.blob,
  }));
}

function sortedProjectSources(files: readonly StoredProjectFile[]): MoleculeSourceFile[] {
  return [...files]
    .sort((left, right) => left.ordinal - right.ordinal)
    .map((file) => ({ name: file.name, blob: file.blob }));
}

function validateFolder(folder: MoleculeProjectFolder): MoleculeProjectFolder {
  if (!Number.isFinite(folder.createdAt) || folder.createdAt < 0) {
    throw new MoleculeProjectStorageError("文件夹创建时间无效。");
  }
  return {
    id: requireIdentifier(folder.id, "文件夹 ID"),
    name: requireName(folder.name, "文件夹名称"),
    createdAt: folder.createdAt,
    ...(folder.workspaceProjectID ? { workspaceProjectID: requireIdentifier(folder.workspaceProjectID, "所属项目 ID") } : {}),
  };
}

function sortProjects(projects: MoleculeProjectMetadata[]): MoleculeProjectMetadata[] {
  return projects.sort(
    (left, right) =>
      right.createdAt - left.createdAt || left.title.localeCompare(right.title, "zh-CN"),
  );
}

function sortFolders(folders: MoleculeProjectFolder[]): MoleculeProjectFolder[] {
  return folders.sort(
    (left, right) =>
      left.createdAt - right.createdAt || left.name.localeCompare(right.name, "zh-CN"),
  );
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error ?? new MoleculeProjectStorageError("浏览器未能完成本地数据库操作。"),
      );
  });
}

function transactionFinished(transaction: IDBTransaction): Promise<void> {
  const finished = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(
        transaction.error ?? new MoleculeProjectStorageError("本地数据库事务已取消。"),
      );
    transaction.onerror = () => {
      // The abort handler reports the final transaction error.
    };
  });
  // A request can reject before its caller reaches `await finished`. Attach a
  // handler immediately so an abort never surfaces as an unhandled rejection.
  void finished.catch(() => undefined);
  return finished;
}

/**
 * IndexedDB implementation with source Blobs in their own object store. Listing
 * projects therefore never reads the potentially large imported file bodies.
 */
export class IndexedDbMoleculeProjectStore implements MoleculeProjectStore {
  private databasePromise: Promise<IDBDatabase> | undefined;

  constructor(
    private readonly factory: IDBFactory | undefined = globalThis.indexedDB,
    private readonly databaseName = DATABASE_NAME,
  ) {}

  private database(): Promise<IDBDatabase> {
    const factory = this.factory;
    if (!factory) {
      return Promise.reject(
        new MoleculeProjectStorageError("当前环境不支持 IndexedDB，无法保存本地分子项目。"),
      );
    }
    if (!this.databasePromise) {
      this.databasePromise = brandedDatabaseName(factory, this.databaseName).then((name) => new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(name, DATABASE_VERSION);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(PROJECT_STORE)) {
            database.createObjectStore(PROJECT_STORE, { keyPath: "id" });
          }
          if (!database.objectStoreNames.contains(SOURCE_STORE)) {
            database.createObjectStore(SOURCE_STORE, { keyPath: "id" });
          }
          if (!database.objectStoreNames.contains(FOLDER_STORE)) {
            database.createObjectStore(FOLDER_STORE, { keyPath: "id" });
          }
          if (!database.objectStoreNames.contains(PROJECT_FILE_STORE)) {
            const files = database.createObjectStore(PROJECT_FILE_STORE, { keyPath: "key" });
            files.createIndex(PROJECT_FILE_PROJECT_INDEX, "projectID", { unique: false });
          }
          if (!database.objectStoreNames.contains(PROJECT_STATE_STORE)) {
            database.createObjectStore(PROJECT_STATE_STORE, { keyPath: "id" });
          }
          if (!database.objectStoreNames.contains(PROJECT_DATASET_STORE)) {
            database.createObjectStore(PROJECT_DATASET_STORE, { keyPath: "id" });
          }
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => {
            database.close();
            this.databasePromise = undefined;
          };
          resolve(database);
        };
        request.onerror = () => {
          this.databasePromise = undefined;
          reject(
            request.error ?? new MoleculeProjectStorageError("无法打开本地分子项目数据库。"),
          );
        };
        request.onblocked = () => {
          this.databasePromise = undefined;
          reject(new MoleculeProjectStorageError("本地项目数据库正被旧窗口占用，请关闭旧窗口后重试。"));
        };
      }));
    }
    return this.databasePromise;
  }

  async listProjects(): Promise<MoleculeProjectMetadata[]> {
    const database = await this.database();
    const transaction = database.transaction(PROJECT_STORE, "readonly");
    const finished = transactionFinished(transaction);
    const records = await requestResult(
      transaction.objectStore(PROJECT_STORE).getAll() as IDBRequest<MoleculeProjectMetadata[]>,
    );
    await finished;
    return sortProjects(records.map(projectMetadata));
  }

  async getProject(id: string): Promise<StoredMoleculeProject | undefined> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const database = await this.database();
    const transaction = database.transaction(
      [PROJECT_STORE, SOURCE_STORE, PROJECT_FILE_STORE, PROJECT_DATASET_STORE],
      "readonly",
    );
    const finished = transactionFinished(transaction);
    const [metadata, storedSource, storedFiles, storedDataset] = await Promise.all([
      requestResult(
        transaction.objectStore(PROJECT_STORE).get(normalizedID) as IDBRequest<
          MoleculeProjectMetadata | undefined
        >,
      ),
      requestResult(
        transaction.objectStore(SOURCE_STORE).get(normalizedID) as IDBRequest<
          StoredSource | undefined
        >,
      ),
      requestResult(
        transaction
          .objectStore(PROJECT_FILE_STORE)
          .index(PROJECT_FILE_PROJECT_INDEX)
          .getAll(normalizedID) as IDBRequest<StoredProjectFile[]>,
      ),
      requestResult(
        transaction.objectStore(PROJECT_DATASET_STORE).get(normalizedID) as IDBRequest<
          StoredProjectDataset | undefined
        >,
      ),
    ]);
    await finished;
    if (!metadata) return undefined;
    const sources = sortedProjectSources(storedFiles);
    if (sources.length) {
      const normalizedMetadata = projectMetadata({
        ...metadata,
        filename: sources[0].name,
        filenames: sources.map((item) => item.name),
      });
      return {
        ...normalizedMetadata,
        source: sources[0].blob,
        sources,
        dataset:
          normalizedMetadata.revision && storedDataset?.revision === normalizedMetadata.revision
            ? storedDataset.dataset
            : undefined,
      };
    }
    if (!(storedSource?.source instanceof Blob)) {
      throw new MoleculeProjectStorageError("该项目的原始文件已损坏或缺失。");
    }
    // Version-one projects stay in the legacy source store until a future
    // content update. Merely opening a large project never rewrites its Blob.
    return { ...projectMetadata(metadata), source: storedSource.source };
  }

  async putProject(project: StoredMoleculeProject): Promise<MoleculeProjectMetadata> {
    const normalized = validateProject(project);
    const database = await this.database();
    const transaction = database.transaction(
      [PROJECT_STORE, SOURCE_STORE, PROJECT_FILE_STORE, PROJECT_DATASET_STORE],
      "readwrite",
    );
    const finished = transactionFinished(transaction);
    const projectFiles = transaction.objectStore(PROJECT_FILE_STORE);
    const existingKeys = await requestResult(
      projectFiles.index(PROJECT_FILE_PROJECT_INDEX).getAllKeys(normalized.metadata.id),
    );
    const nextFiles = storedProjectFiles(normalized.metadata.id, normalized.sources);
    await Promise.all([
      requestResult(transaction.objectStore(PROJECT_STORE).put(normalized.metadata)),
      requestResult(transaction.objectStore(SOURCE_STORE).delete(normalized.metadata.id)),
      normalized.dataset
        ? requestResult(
            transaction.objectStore(PROJECT_DATASET_STORE).put({
              id: normalized.metadata.id,
              revision: normalized.metadata.revision!,
              dataset: normalized.dataset,
            }),
          )
        : requestResult(
            transaction.objectStore(PROJECT_DATASET_STORE).delete(normalized.metadata.id),
          ),
      ...existingKeys.map((key) => requestResult(projectFiles.delete(key))),
      ...nextFiles.map((file) => requestResult(projectFiles.put(file))),
    ]);
    await finished;
    return projectMetadata(normalized.metadata);
  }

  async renameProject(id: string, title: string): Promise<void> {
    await this.updateProject(id, (project) => ({ ...project, title: requireName(title, "项目名称") }));
  }

  async moveProject(id: string, folderID?: string): Promise<void> {
    const normalizedFolderID = folderID ? requireIdentifier(folderID, "文件夹 ID") : undefined;
    const database = await this.database();
    const storeNames = normalizedFolderID
      ? [PROJECT_STORE, FOLDER_STORE]
      : [PROJECT_STORE];
    const transaction = database.transaction(storeNames, "readwrite");
    const finished = transactionFinished(transaction);
    const metadata = await requestResult(
      transaction.objectStore(PROJECT_STORE).get(requireIdentifier(id, "项目 ID")) as IDBRequest<
        MoleculeProjectMetadata | undefined
      >,
    );
    if (!metadata) throw new MoleculeProjectStorageError("找不到要移动的项目。");
    if (normalizedFolderID) {
      const folder = await requestResult(
        transaction.objectStore(FOLDER_STORE).get(normalizedFolderID) as IDBRequest<
          MoleculeProjectFolder | undefined
        >,
      );
      if (!folder) throw new MoleculeProjectStorageError("目标文件夹不存在。");
    }
    const next = projectMetadata({ ...metadata, folderID: normalizedFolderID });
    await requestResult(transaction.objectStore(PROJECT_STORE).put(next));
    await finished;
  }

  async deleteProject(id: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const database = await this.database();
    const transaction = database.transaction(
      [
        PROJECT_STORE,
        SOURCE_STORE,
        PROJECT_FILE_STORE,
        PROJECT_STATE_STORE,
        PROJECT_DATASET_STORE,
      ],
      "readwrite",
    );
    const finished = transactionFinished(transaction);
    const projectFiles = transaction.objectStore(PROJECT_FILE_STORE);
    const existingKeys = await requestResult(
      projectFiles.index(PROJECT_FILE_PROJECT_INDEX).getAllKeys(normalizedID),
    );
    await Promise.all([
      requestResult(transaction.objectStore(PROJECT_STORE).delete(normalizedID)),
      requestResult(transaction.objectStore(SOURCE_STORE).delete(normalizedID)),
      requestResult(transaction.objectStore(PROJECT_STATE_STORE).delete(normalizedID)),
      requestResult(transaction.objectStore(PROJECT_DATASET_STORE).delete(normalizedID)),
      ...existingKeys.map((key) => requestResult(projectFiles.delete(key))),
    ]);
    await finished;
  }

  async listFolders(): Promise<MoleculeProjectFolder[]> {
    const database = await this.database();
    const transaction = database.transaction(FOLDER_STORE, "readonly");
    const finished = transactionFinished(transaction);
    const records = await requestResult(
      transaction.objectStore(FOLDER_STORE).getAll() as IDBRequest<MoleculeProjectFolder[]>,
    );
    await finished;
    return sortFolders(records.map(folderMetadata));
  }

  async putFolder(folder: MoleculeProjectFolder): Promise<void> {
    const normalized = validateFolder(folder);
    const database = await this.database();
    const transaction = database.transaction(FOLDER_STORE, "readwrite");
    const finished = transactionFinished(transaction);
    await requestResult(transaction.objectStore(FOLDER_STORE).put(normalized));
    await finished;
  }

  async renameFolder(id: string, name: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "文件夹 ID");
    const database = await this.database();
    const transaction = database.transaction(FOLDER_STORE, "readwrite");
    const finished = transactionFinished(transaction);
    const folder = await requestResult(
      transaction.objectStore(FOLDER_STORE).get(normalizedID) as IDBRequest<
        MoleculeProjectFolder | undefined
      >,
    );
    if (!folder) throw new MoleculeProjectStorageError("找不到要重命名的文件夹。");
    await requestResult(
      transaction.objectStore(FOLDER_STORE).put({
        ...folder,
        name: requireName(name, "文件夹名称"),
      }),
    );
    await finished;
  }

  async deleteFolder(id: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "文件夹 ID");
    const database = await this.database();
    const transaction = database.transaction([FOLDER_STORE, PROJECT_STORE], "readwrite");
    const finished = transactionFinished(transaction);
    const projectStore = transaction.objectStore(PROJECT_STORE);
    const projects = await requestResult(
      projectStore.getAll() as IDBRequest<MoleculeProjectMetadata[]>,
    );
    const updates = projects
      .filter((project) => project.folderID === normalizedID)
      .map((project) => requestResult(projectStore.put(projectMetadata({ ...project, folderID: undefined }))));
    await Promise.all([
      ...updates,
      requestResult(transaction.objectStore(FOLDER_STORE).delete(normalizedID)),
    ]);
    await finished;
  }

  async getProjectState(id: string): Promise<MoleculeProjectSavedState | undefined> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const database = await this.database();
    const transaction = database.transaction([PROJECT_STORE, PROJECT_STATE_STORE], "readonly");
    const finished = transactionFinished(transaction);
    const [project, record] = await Promise.all([
      requestResult(
        transaction.objectStore(PROJECT_STORE).get(normalizedID) as IDBRequest<
          MoleculeProjectMetadata | undefined
        >,
      ),
      requestResult(
        transaction.objectStore(PROJECT_STATE_STORE).get(normalizedID) as IDBRequest<
          StoredProjectState | undefined
        >,
      ),
    ]);
    await finished;
    if (!project || !record) return undefined;
    if (record.revision && record.revision !== project.revision) return undefined;
    return cloneSavedState(record.state);
  }

  async saveProjectState(
    id: string,
    state: MoleculeProjectSavedState,
    expectedRevision?: string,
  ): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const normalizedState = cloneSavedState(state);
    const database = await this.database();
    const transaction = database.transaction(
      [PROJECT_STORE, PROJECT_STATE_STORE],
      "readwrite",
    );
    const finished = transactionFinished(transaction);
    const project = await requestResult(
      transaction.objectStore(PROJECT_STORE).get(normalizedID) as IDBRequest<
        MoleculeProjectMetadata | undefined
      >,
    );
    if (!project) {
      if (expectedRevision !== undefined) {
        await finished;
        return;
      }
      transaction.abort();
      await finished.catch(() => undefined);
      throw new MoleculeProjectStorageError("找不到要保存状态的项目。");
    }
    if (expectedRevision !== undefined && project.revision !== expectedRevision) {
      await finished;
      return;
    }
    await requestResult(
      transaction.objectStore(PROJECT_STATE_STORE).put({
        id: normalizedID,
        ...(project.revision ? { revision: project.revision } : {}),
        state: normalizedState,
      }),
    );
    await finished;
  }

  private async updateProject(
    id: string,
    update: (project: MoleculeProjectMetadata) => MoleculeProjectMetadata,
  ): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const database = await this.database();
    const transaction = database.transaction(PROJECT_STORE, "readwrite");
    const finished = transactionFinished(transaction);
    const store = transaction.objectStore(PROJECT_STORE);
    const metadata = await requestResult(
      store.get(normalizedID) as IDBRequest<MoleculeProjectMetadata | undefined>,
    );
    if (!metadata) throw new MoleculeProjectStorageError("找不到要更新的项目。");
    await requestResult(store.put(projectMetadata(update(metadata))));
    await finished;
  }
}

/** In-memory implementation used by contract tests and embedders without IndexedDB. */
export class InMemoryMoleculeProjectStore implements MoleculeProjectStore {
  private readonly projects = new Map<string, MoleculeProjectMetadata>();
  private readonly projectFiles = new Map<string, MoleculeSourceFile[]>();
  private readonly folders = new Map<string, MoleculeProjectFolder>();
  private readonly states = new Map<string, StoredProjectState>();
  private readonly datasets = new Map<string, StoredProjectDataset>();

  async listProjects(): Promise<MoleculeProjectMetadata[]> {
    return sortProjects([...this.projects.values()].map(projectMetadata));
  }

  async getProject(id: string): Promise<StoredMoleculeProject | undefined> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const metadata = this.projects.get(normalizedID);
    if (!metadata) return undefined;
    const storedFiles = this.projectFiles.get(normalizedID);
    if (!storedFiles?.length) {
      throw new MoleculeProjectStorageError("该项目的原始文件已损坏或缺失。");
    }
    const sources = storedFiles.map((item) => ({ name: item.name, blob: cloneBlob(item.blob) }));
    return {
      ...projectMetadata(metadata),
      source: sources[0].blob,
      sources,
      dataset:
        metadata.revision && this.datasets.get(normalizedID)?.revision === metadata.revision
          ? structuredClone(this.datasets.get(normalizedID)!.dataset)
          : undefined,
    };
  }

  async putProject(project: StoredMoleculeProject): Promise<MoleculeProjectMetadata> {
    const normalized = validateProject(project);
    // Clone every source before mutating either map so validation/clone failure
    // cannot leave a project's metadata and file group out of sync.
    const sources = normalized.sources.map((item) => ({
      name: item.name,
      blob: cloneBlob(item.blob),
    }));
    this.projects.set(normalized.metadata.id, projectMetadata(normalized.metadata));
    this.projectFiles.set(normalized.metadata.id, sources);
    if (normalized.dataset) {
      this.datasets.set(normalized.metadata.id, {
        id: normalized.metadata.id,
        revision: normalized.metadata.revision!,
        dataset: structuredClone(normalized.dataset),
      });
    } else {
      this.datasets.delete(normalized.metadata.id);
    }
    return projectMetadata(normalized.metadata);
  }

  async renameProject(id: string, title: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const project = this.projects.get(normalizedID);
    if (!project) throw new MoleculeProjectStorageError("找不到要更新的项目。");
    this.projects.set(normalizedID, { ...project, title: requireName(title, "项目名称") });
  }

  async moveProject(id: string, folderID?: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const project = this.projects.get(normalizedID);
    if (!project) throw new MoleculeProjectStorageError("找不到要移动的项目。");
    const normalizedFolderID = folderID ? requireIdentifier(folderID, "文件夹 ID") : undefined;
    if (normalizedFolderID && !this.folders.has(normalizedFolderID)) {
      throw new MoleculeProjectStorageError("目标文件夹不存在。");
    }
    this.projects.set(normalizedID, projectMetadata({ ...project, folderID: normalizedFolderID }));
  }

  async deleteProject(id: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    this.projects.delete(normalizedID);
    this.projectFiles.delete(normalizedID);
    this.states.delete(normalizedID);
    this.datasets.delete(normalizedID);
  }

  async listFolders(): Promise<MoleculeProjectFolder[]> {
    return sortFolders([...this.folders.values()].map(folderMetadata));
  }

  async putFolder(folder: MoleculeProjectFolder): Promise<void> {
    const normalized = validateFolder(folder);
    this.folders.set(normalized.id, normalized);
  }

  async renameFolder(id: string, name: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "文件夹 ID");
    const folder = this.folders.get(normalizedID);
    if (!folder) throw new MoleculeProjectStorageError("找不到要重命名的文件夹。");
    this.folders.set(normalizedID, { ...folder, name: requireName(name, "文件夹名称") });
  }

  async deleteFolder(id: string): Promise<void> {
    const normalizedID = requireIdentifier(id, "文件夹 ID");
    this.folders.delete(normalizedID);
    for (const [projectID, project] of this.projects) {
      if (project.folderID === normalizedID) {
        this.projects.set(projectID, projectMetadata({ ...project, folderID: undefined }));
      }
    }
  }

  async getProjectState(id: string): Promise<MoleculeProjectSavedState | undefined> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const project = this.projects.get(normalizedID);
    const record = this.states.get(normalizedID);
    if (!project || !record) return undefined;
    if (record.revision && record.revision !== project.revision) return undefined;
    return cloneSavedState(record.state);
  }

  async saveProjectState(
    id: string,
    state: MoleculeProjectSavedState,
    expectedRevision?: string,
  ): Promise<void> {
    const normalizedID = requireIdentifier(id, "项目 ID");
    const project = this.projects.get(normalizedID);
    if (!project) {
      if (expectedRevision !== undefined) return;
      throw new MoleculeProjectStorageError("找不到要保存状态的项目。");
    }
    if (expectedRevision !== undefined && project.revision !== expectedRevision) return;
    this.states.set(normalizedID, {
      id: normalizedID,
      ...(project.revision ? { revision: project.revision } : {}),
      state: cloneSavedState(state),
    });
  }
}

export async function loadMoleculeProject(
  store: MoleculeProjectStore,
  id: string,
  control?: MoleculeReadControl,
): Promise<LoadedMoleculeProject> {
  const project = await store.getProject(id);
  if (!project) throw new MoleculeProjectStorageError("找不到要打开的本地项目。");
  if (project.dataset) {
    try {
      validateMoleculeDataset(project.dataset);
      return {
        metadata: projectMetadata(project),
        dataset: project.dataset,
      };
    } catch {
      // A corrupt cache is never returned. Re-parse the sources belonging to
      // the same revision; getProject already rejects stale revision records.
    }
  }
  const sources = project.sources?.length
    ? project.sources
    : [{ name: project.filename, blob: project.source }];
  const dataset = await readMoleculeFiles(sources, project.importOptions, control);
  return {
    metadata: projectMetadata(project),
    dataset,
  };
}

export function createMoleculeProjectID(prefix = "molecule"): string {
  const randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUUID) return `${prefix}-${randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

let defaultStore: MoleculeProjectStore | undefined;

export function defaultMoleculeProjectStore(): MoleculeProjectStore {
  defaultStore ??= new IndexedDbMoleculeProjectStore();
  return defaultStore;
}
