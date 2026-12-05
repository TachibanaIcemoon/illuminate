import { useCallback, useEffect, useRef, useState } from "react";
import { listDocuments, saveDocument } from "../workbench/persistence";
import {
  DEFAULT_PROJECT_ID,
  readSelection,
  writeSelection,
  type WorkspaceProject,
} from "./types";

const PROJECT_NAMESPACE = "projects";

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
            project.paperFolderIDs.some((id) => typeof id !== "string"),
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
      replace(
        next.sort((a, b) =>
          a.id === DEFAULT_PROJECT_ID
            ? -1
            : b.id === DEFAULT_PROJECT_ID
              ? 1
              : b.updatedAt - a.updatedAt,
        ),
      );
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
        [
          ...projectsRef.current.filter((item) => item.id !== project.id),
          project,
        ].sort((a, b) =>
          a.id === DEFAULT_PROJECT_ID
            ? -1
            : b.id === DEFAULT_PROJECT_ID
              ? 1
              : b.updatedAt - a.updatedAt,
        ),
      );
      return project;
    },
    [replace],
  );

  const create = useCallback(
    async (name: string) => {
      const clean = name.trim();
      if (!clean || clean.length > 100)
        throw new Error("项目名称须为1–100个字符。");
      const now = Date.now();
      const project = await persist({
        id: crypto.randomUUID(),
        name: clean,
        createdAt: now,
        updatedAt: now,
        paperFolderIDs: [],
      });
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
    refresh,
  };
}

export type ProjectController = ReturnType<typeof useProjects>;
