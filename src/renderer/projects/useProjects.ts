import { useCallback, useEffect, useRef, useState } from "react";
import { listDocuments, saveDocument } from "../workbench/persistence";
import {
  DEFAULT_PROJECT_ID,
  PROJECT_LOCAL_FOLDER_CHANGED_EVENT,
  readSelection,
  writeSelection,
  type WorkspaceProject,
} from "./types";

const PROJECT_NAMESPACE = "projects";

function emitLocalFolderChanged(projectID: string, path?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(PROJECT_LOCAL_FOLDER_CHANGED_EVENT, {
      detail: { projectID, path },
    }),
  );
}

function sortProjects(items: WorkspaceProject[]): WorkspaceProject[] {
  return [...items].sort((a, b) =>
    a.id === DEFAULT_PROJECT_ID
      ? -1
      : b.id === DEFAULT_PROJECT_ID
        ? 1
        : b.updatedAt - a.updatedAt,
  );
}

function withOptionalLocalFolder(
  project: WorkspaceProject,
  folderPath?: string,
): WorkspaceProject {
  const clean = folderPath?.trim() || undefined;
  const { localFolderPath: _prior, ...rest } = project;
  return clean ? { ...rest, localFolderPath: clean } : rest;
}

export function useProjects() {
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [selectedID, setSelectedID] = useState(
    () => readSelection("selected-project", DEFAULT_PROJECT_ID)!,
  );
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const projectsRef = useRef(projects);
  const revision = useRef(0);
  const writable = useRef(false);

  const replace = useCallback((next: WorkspaceProject[]) => {
    projectsRef.current = next;
    setProjects(next);
  }, []);

  const refresh = useCallback(async () => {
    const token = ++revision.current;
    try {
      let next = await listDocuments<WorkspaceProject>(
        PROJECT_NAMESPACE,
        DEFAULT_PROJECT_ID,
      );
      if (token !== revision.current) return;
      if (
        new Set(next.map((project) => project.id)).size !== next.length ||
        next.some(
          (project) =>
            typeof project.id !== "string" ||
            !project.id ||
            typeof project.name !== "string" ||
            !project.name.trim() ||
            !Number.isFinite(project.createdAt) ||
            !Number.isFinite(project.updatedAt) ||
            !Array.isArray(project.paperFolderIDs) ||
            project.paperFolderIDs.some((id) => typeof id !== "string") ||
            (project.linkedPaperIDs!==undefined && (!Array.isArray(project.linkedPaperIDs) ||
              project.linkedPaperIDs.some(id=>typeof id!=="string"||!id))) ||
            (project.localFolderPath !== undefined &&
              typeof project.localFolderPath !== "string"),
        )
      ) {
        throw new Error("项目索引格式不完整，已保留原数据。请恢复资料后重试。");
      }
      if (!next.some((project) => project.id === DEFAULT_PROJECT_ID)) {
        const now = Date.now();
        const defaultProject: WorkspaceProject = {
          id: DEFAULT_PROJECT_ID,
          name: "默认工作区",
          createdAt: now,
          updatedAt: now,
          paperFolderIDs: [],
        };
        await saveDocument(
          PROJECT_NAMESPACE,
          DEFAULT_PROJECT_ID,
          defaultProject,
        );
        next = [defaultProject, ...next];
      }
      if (token !== revision.current) return;

      const filesAPI =
        typeof window !== "undefined"
          ? window.illuminate?.projectFiles
          : undefined;
      if (filesAPI?.getLocalFolder) {
        next = await Promise.all(
          next.map(async (project) => {
            try {
              const bound = await filesAPI.getLocalFolder(project.id);
              return withOptionalLocalFolder(project, bound ?? undefined);
            } catch {
              return project;
            }
          }),
        );
        if (token !== revision.current) return;
      }

      replace(sortProjects(next));
      writable.current = true;
      setError("");
      setReady(true);
      setSelectedID((current) =>
        next.some((project) => project.id === current && !project.archivedAt)
          ? current
          : DEFAULT_PROJECT_ID,
      );
    } catch (cause) {
      if (token !== revision.current) return;
      writable.current = false;
      setError(cause instanceof Error ? cause.message : "无法读取项目索引。");
      setReady(true);
    }
  }, [replace]);

  useEffect(() => {
    void refresh();
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ namespace?: string }>).detail;
      if (!detail?.namespace || detail.namespace === PROJECT_NAMESPACE)
        void refresh();
    };
    window.addEventListener("illuminate:workspace-documents-changed", changed);
    return () => {
      revision.current += 1;
      window.removeEventListener(
        "illuminate:workspace-documents-changed",
        changed,
      );
    };
  }, [refresh]);

  useEffect(() => writeSelection("selected-project", selectedID), [selectedID]);

  const select = useCallback((id: string) => {
    if (
      projectsRef.current.some(
        (project) => project.id === id && !project.archivedAt,
      )
    )
      setSelectedID(id);
  }, []);

  const persist = useCallback(
    async (project: WorkspaceProject) => {
      if (!writable.current)
        throw new Error("项目索引不可写，请先解决读取错误。");
      await saveDocument(PROJECT_NAMESPACE, DEFAULT_PROJECT_ID, project);
      replace(
        sortProjects([
          ...projectsRef.current.filter((item) => item.id !== project.id),
          project,
        ]),
      );
      return project;
    },
    [replace],
  );

  const create = useCallback(
    async (
      name: string,
      options?: { paperFolderIDs?: string[]; localFolderPath?: string },
    ) => {
      const clean = name.trim();
      if (!clean || clean.length > 100)
        throw new Error("项目名称须为1–100个字符。");
      const now = Date.now();
      const base: WorkspaceProject = {
        id: crypto.randomUUID(),
        name: clean,
        createdAt: now,
        updatedAt: now,
        paperFolderIDs: options?.paperFolderIDs
          ? [...new Set(options.paperFolderIDs)]
          : [],
      };
      const project = await persist(
        withOptionalLocalFolder(base, options?.localFolderPath),
      );
      if (project.localFolderPath) {
        emitLocalFolderChanged(project.id, project.localFolderPath);
      }
      setSelectedID(project.id);
      return project;
    },
    [persist],
  );

  const rename = useCallback(
    async (id: string, name: string) => {
      const prior = projectsRef.current.find((project) => project.id === id);
      const clean = name.trim();
      if (!prior) throw new Error("项目已移除。");
      if (id === DEFAULT_PROJECT_ID)
        throw new Error("默认工作区使用固定名称。");
      if (!clean || clean.length > 100)
        throw new Error("项目名称须为1–100个字符。");
      return persist({ ...prior, name: clean, updatedAt: Date.now() });
    },
    [persist],
  );

  const archive = useCallback(
    async (id: string) => {
      if (id === DEFAULT_PROJECT_ID) throw new Error("默认工作区不能归档。");
      const prior = projectsRef.current.find((project) => project.id === id);
      if (!prior) throw new Error("项目不存在。");
      await persist({
        ...prior,
        archivedAt: Date.now(),
        updatedAt: Date.now(),
      });
      setSelectedID((current) =>
        current === id ? DEFAULT_PROJECT_ID : current,
      );
    },
    [persist],
  );

  const restore = useCallback(
    async (id: string) => {
      const prior = projectsRef.current.find((project) => project.id === id);
      if (!prior) throw new Error("项目不存在。");
      const { archivedAt: _archived, ...project } = prior;
      return persist({ ...project, updatedAt: Date.now() });
    },
    [persist],
  );

  const setPaperFolders = useCallback(
    async (id: string, ids: string[]) => {
      const prior = projectsRef.current.find((project) => project.id === id);
      if (!prior) throw new Error("项目不存在。");
      return persist({
        ...prior,
        paperFolderIDs: [...new Set(ids)],
        updatedAt: Date.now(),
      });
    },
    [persist],
  );

  const togglePaperFolder = useCallback(
    async (id: string, folderID: string, linked?: boolean) => {
      const prior = projectsRef.current.find((project) => project.id === id);
      if (!prior) throw new Error("项目不存在。");
      const shouldLink = linked ?? !prior.paperFolderIDs.includes(folderID);
      const nextIDs = shouldLink
        ? [...new Set([...prior.paperFolderIDs, folderID])]
        : prior.paperFolderIDs.filter((item) => item !== folderID);
      return persist({
        ...prior,
        paperFolderIDs: nextIDs,
        updatedAt: Date.now(),
      });
    },
    [persist],
  );

  const updatePaperLinks=useCallback(async(id:string,paperIDs:readonly string[],link:boolean)=>{
    const project=projectsRef.current.find(item=>item.id===id&&!item.archivedAt);
    if(!project||!paperIDs.length||paperIDs.some(value=>!value))throw Error("项目或所选论文已变化。");
    const next=new Set(project.linkedPaperIDs);
    for(const paper of paperIDs){
      if(link)next.add(paper);
      else next.delete(paper);
    }
    return persist({...project,linkedPaperIDs:[...next],updatedAt:Date.now()});
  },[persist]);

  const setLocalFolderPath = useCallback(
    async (projectID: string, path?: string) => {
      const prior = projectsRef.current.find(
        (project) => project.id === projectID,
      );
      if (!prior) throw new Error("项目不存在。");
      const updated = await persist(
        withOptionalLocalFolder(
          { ...prior, updatedAt: Date.now() },
          path,
        ),
      );
      emitLocalFolderChanged(projectID, updated.localFolderPath);
      return updated;
    },
    [persist],
  );

  const bindLocalFolder = useCallback(
    async (projectID: string): Promise<string | null> => {
      const prior = projectsRef.current.find(
        (project) => project.id === projectID,
      );
      if (!prior) throw new Error("项目不存在。");

      const filesAPI =
        typeof window !== "undefined"
          ? window.illuminate?.projectFiles
          : undefined;
      if (filesAPI?.pickLocalFolder) {
        const chosen = await filesAPI.pickLocalFolder(projectID);
        const clean = chosen?.trim() || undefined;
        if (clean) {
          await setLocalFolderPath(projectID, clean);
          return clean;
        }
        const existing =
          (await filesAPI.getLocalFolder?.(projectID).catch(() => null))?.trim() ||
          undefined;
        if (existing !== prior.localFolderPath) {
          await setLocalFolderPath(projectID, existing);
        }
        return null;
      }

      if (typeof window !== "undefined" && typeof window.prompt === "function") {
        const entered = window.prompt(
          "当前为浏览器预览环境，请输入模拟关联的本地文件夹路径：",
          prior.localFolderPath ?? `D:\\Research\\${prior.name}`,
        );
        const clean = entered?.trim() || undefined;
        if (!clean) return null;
        await setLocalFolderPath(projectID, clean);
        return clean;
      }

      return null;
    },
    [setLocalFolderPath],
  );

  const unbindLocalFolder = useCallback(
    async (projectID: string): Promise<void> => {
      const prior = projectsRef.current.find(
        (project) => project.id === projectID,
      );
      if (!prior) throw new Error("项目不存在。");
      const filesAPI =
        typeof window !== "undefined"
          ? window.illuminate?.projectFiles
          : undefined;
      if (filesAPI?.unbindLocalFolder) {
        await filesAPI.unbindLocalFolder(projectID);
      }
      await setLocalFolderPath(projectID, undefined);
    },
    [setLocalFolderPath],
  );

  const update = useCallback(
    async (
      id: string,
      patch: {
        name?: string;
        paperFolderIDs?: string[];
        localFolderPath?: string | null;
      },
    ) => {
      const prior = projectsRef.current.find((project) => project.id === id);
      if (!prior) throw new Error("项目不存在。");
      let nextName = prior.name;
      if (patch.name !== undefined) {
        const clean = patch.name.trim();
        if (id === DEFAULT_PROJECT_ID && clean !== prior.name) {
          throw new Error("默认工作区使用固定名称。");
        }
        if (!clean || clean.length > 100) {
          throw new Error("项目名称须为1–100个字符。");
        }
        nextName = clean;
      }
      const nextFolders =
        patch.paperFolderIDs !== undefined
          ? [...new Set(patch.paperFolderIDs)]
          : prior.paperFolderIDs;
      const nextLocalFolder =
        patch.localFolderPath === undefined
          ? prior.localFolderPath
          : patch.localFolderPath ?? undefined;
      const updated = await persist(
        withOptionalLocalFolder(
          {
            ...prior,
            name: nextName,
            paperFolderIDs: nextFolders,
            updatedAt: Date.now(),
          },
          nextLocalFolder,
        ),
      );
      if (patch.localFolderPath !== undefined) {
        emitLocalFolderChanged(id, updated.localFolderPath);
      }
      return updated;
    },
    [persist],
  );

  return {
    projects,
    selectedID,
    selected: projects.find((project) => project.id === selectedID),
    ready,
    error,
    select,
    create,
    rename,
    archive,
    restore,
    setPaperFolders,
    togglePaperFolder,
    updatePaperLinks,
    setLocalFolderPath,
    bindLocalFolder,
    unbindLocalFolder,
    update,
    refresh,
  };
}

export type ProjectController = ReturnType<typeof useProjects>;
