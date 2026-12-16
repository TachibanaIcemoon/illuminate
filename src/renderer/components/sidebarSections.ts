import { useCallback, useEffect, useState } from "react";
import { DEFAULT_PROJECT_ID, projectStorageKey } from "../projects/types";

export type CodexSidebarViewMode = "parallel" | "projects" | "recents";

export interface CustomSidebarSection {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export interface CodexSidebarSectionsState {
  version: 1;
  viewMode: CodexSidebarViewMode;
  sections: CustomSidebarSection[];
  pinnedConversationIDs: string[];
  pinnedProjectIDs: string[];
  conversationSections: Record<string, string>;
  projectSections: Record<string, string>;
  collapsedBlocks: Record<string, boolean>;
  expandedProjects: Record<string, boolean>;
}

export const SECTION_COLOR_PALETTE = [
  "#0A59F7",
  "#14A8F8",
  "#16A34A",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
] as const;

const STORAGE_NAME = "codex-sidebar-sections.v1";

export function createDefaultSidebarSectionsState(): CodexSidebarSectionsState {
  return {
    version: 1,
    viewMode: "parallel",
    sections: [],
    pinnedConversationIDs: [],
    pinnedProjectIDs: [],
    conversationSections: {},
    projectSections: {},
    collapsedBlocks: {},
    expandedProjects: { [DEFAULT_PROJECT_ID]: true },
  };
}

export function normalizeSidebarSectionsState(raw: unknown): CodexSidebarSectionsState {
  const fallback = createDefaultSidebarSectionsState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const obj = raw as Partial<CodexSidebarSectionsState>;

  const viewMode: CodexSidebarViewMode =
    obj.viewMode === "projects" || obj.viewMode === "recents" || obj.viewMode === "parallel"
      ? obj.viewMode
      : "parallel";

  const sections: CustomSidebarSection[] = Array.isArray(obj.sections)
    ? obj.sections
        .filter(
          (item): item is CustomSidebarSection =>
            Boolean(
              item &&
                typeof item === "object" &&
                typeof item.id === "string" &&
                item.id.trim() &&
                typeof item.name === "string" &&
                item.name.trim(),
            ),
        )
        .map((item) => ({
          id: item.id.trim(),
          name: item.name.trim().slice(0, 40),
          color:
            typeof item.color === "string" && /^#[0-9a-f]{3,8}$/i.test(item.color)
              ? item.color
              : SECTION_COLOR_PALETTE[0],
          createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
        }))
    : [];

  const validSectionIds = new Set(sections.map((s) => s.id));

  const cleanStringMap = (input: unknown, filterValues?: Set<string>): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!input || typeof input !== "object" || Array.isArray(input)) return out;
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (typeof k === "string" && k && typeof v === "string" && v) {
        if (!filterValues || filterValues.has(v)) {
          out[k] = v;
        }
      }
    }
    return out;
  };

  const cleanBoolMap = (input: unknown): Record<string, boolean> => {
    const out: Record<string, boolean> = {};
    if (!input || typeof input !== "object" || Array.isArray(input)) return out;
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (typeof k === "string" && k && typeof v === "boolean") {
        out[k] = v;
      }
    }
    return out;
  };

  const cleanStringList = (input: unknown): string[] =>
    Array.isArray(input)
      ? [...new Set(input.filter((item): item is string => typeof item === "string" && item.trim().length > 0))]
      : [];

  return {
    version: 1,
    viewMode,
    sections,
    pinnedConversationIDs: cleanStringList(obj.pinnedConversationIDs),
    pinnedProjectIDs: cleanStringList(obj.pinnedProjectIDs),
    conversationSections: cleanStringMap(obj.conversationSections, validSectionIds),
    projectSections: cleanStringMap(obj.projectSections, validSectionIds),
    collapsedBlocks: cleanBoolMap(obj.collapsedBlocks),
    expandedProjects: cleanBoolMap(obj.expandedProjects),
  };
}

function loadPersistedState(): CodexSidebarSectionsState {
  if (typeof window === "undefined") return createDefaultSidebarSectionsState();
  try {
    const raw = window.localStorage.getItem(projectStorageKey(STORAGE_NAME));
    if (!raw) return createDefaultSidebarSectionsState();
    return normalizeSidebarSectionsState(JSON.parse(raw));
  } catch {
    return createDefaultSidebarSectionsState();
  }
}

function savePersistedState(state: CodexSidebarSectionsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(projectStorageKey(STORAGE_NAME), JSON.stringify(state));
  } catch {
    // Optional UI layout state persistence.
  }
}

export function formatRelativeTimeZh(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return new Date(timestamp).toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
}

export function useSidebarSections() {
  const [state, setState] = useState<CodexSidebarSectionsState>(loadPersistedState);

  useEffect(() => {
    savePersistedState(state);
  }, [state]);

  const setViewMode = useCallback((viewMode: CodexSidebarViewMode) => {
    setState((prev) => (prev.viewMode === viewMode ? prev : { ...prev, viewMode }));
  }, []);

  const createSection = useCallback((rawName: string, color?: string) => {
    const name = rawName.trim().slice(0, 40);
    if (!name) return undefined;
    const created: CustomSidebarSection = {
      id: `sec-${crypto.randomUUID().slice(0, 8)}`,
      name,
      color: color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : SECTION_COLOR_PALETTE[0],
      createdAt: Date.now(),
    };
    setState((prev) => ({
      ...prev,
      sections: [...prev.sections, created],
    }));
    return created;
  }, []);

  const updateSection = useCallback((sectionId: string, rawName: string, color?: string) => {
    const name = rawName.trim().slice(0, 40);
    if (!name) return;
    setState((prev) => ({
      ...prev,
      sections: prev.sections.map((sec) =>
        sec.id === sectionId
          ? {
              ...sec,
              name,
              color: color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : sec.color,
            }
          : sec,
      ),
    }));
  }, []);

  const removeSection = useCallback((sectionId: string) => {
    setState((prev) => {
      const nextConv = { ...prev.conversationSections };
      for (const [k, v] of Object.entries(nextConv)) {
        if (v === sectionId) delete nextConv[k];
      }
      const nextProj = { ...prev.projectSections };
      for (const [k, v] of Object.entries(nextProj)) {
        if (v === sectionId) delete nextProj[k];
      }
      const nextCollapsed = { ...prev.collapsedBlocks };
      delete nextCollapsed[`section:${sectionId}`];
      return {
        ...prev,
        sections: prev.sections.filter((s) => s.id !== sectionId),
        conversationSections: nextConv,
        projectSections: nextProj,
        collapsedBlocks: nextCollapsed,
      };
    });
  }, []);

  const togglePinConversation = useCallback((conversationId: string) => {
    setState((prev) => {
      const exists = prev.pinnedConversationIDs.includes(conversationId);
      return {
        ...prev,
        pinnedConversationIDs: exists
          ? prev.pinnedConversationIDs.filter((id) => id !== conversationId)
          : [conversationId, ...prev.pinnedConversationIDs],
      };
    });
  }, []);

  const togglePinProject = useCallback((projectId: string) => {
    setState((prev) => {
      const exists = prev.pinnedProjectIDs.includes(projectId);
      return {
        ...prev,
        pinnedProjectIDs: exists
          ? prev.pinnedProjectIDs.filter((id) => id !== projectId)
          : [projectId, ...prev.pinnedProjectIDs],
      };
    });
  }, []);

  const assignConversationSection = useCallback(
    (conversationId: string, sectionId?: string) => {
      setState((prev) => {
        const next = { ...prev.conversationSections };
        if (!sectionId) delete next[conversationId];
        else next[conversationId] = sectionId;
        return { ...prev, conversationSections: next };
      });
    },
    [],
  );

  const assignProjectSection = useCallback((projectId: string, sectionId?: string) => {
    setState((prev) => {
      const next = { ...prev.projectSections };
      if (!sectionId) delete next[projectId];
      else next[projectId] = sectionId;
      return { ...prev, projectSections: next };
    });
  }, []);

  const toggleBlockCollapsed = useCallback((blockKey: string) => {
    setState((prev) => ({
      ...prev,
      collapsedBlocks: {
        ...prev.collapsedBlocks,
        [blockKey]: !prev.collapsedBlocks[blockKey],
      },
    }));
  }, []);

  const toggleProjectExpanded = useCallback((projectId: string) => {
    setState((prev) => ({
      ...prev,
      expandedProjects: {
        ...prev.expandedProjects,
        [projectId]: !prev.expandedProjects[projectId],
      },
    }));
  }, []);

  return {
    state,
    setViewMode,
    createSection,
    updateSection,
    removeSection,
    togglePinConversation,
    togglePinProject,
    assignConversationSection,
    assignProjectSection,
    toggleBlockCollapsed,
    toggleProjectExpanded,
  };
}
