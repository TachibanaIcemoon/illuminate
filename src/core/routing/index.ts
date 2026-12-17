import { skillRegistry } from "../skills/registry/SkillRegistry";

export const SKILL_ROUTE_NAV_EVENT = "illuminate:skill-route-navigate" as const;

export const SKILL_ROUTE_STORAGE_KEY =
  "illuminate:skill-route-state:v1" as const;

export interface SkillRouteDetail {
  skillId: string;
  subpageId?: string;
  folderId?: string;
  payload?: Record<string, unknown>;
}

export interface PersistedSkillRouteState {
  projectId?: string;
  workspace: string;
  skillId?: string;
  subpageId?: string;
  folderId?: string;
  /** Remembered active L3 subpage per L2 skill ID so collapsing/switching preserves subpage context. */
  activeSubpages: Record<string, string>;
  updatedAt: string;
}

export interface ResolvedLegacyRouteRedirect {
  workspace: string;
  skillId?: string;
  subpageId?: string;
  canonicalRoute?: string;
  isRedirected: boolean;
}

function projectRouteStorageKey(projectId: string): string {
  return `${SKILL_ROUTE_STORAGE_KEY}:project:${projectId}`;
}

function safeReadLocalStorage(key: string): PersistedSkillRouteState | undefined {
  if (typeof window === "undefined" || !window.localStorage) return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<PersistedSkillRouteState>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.workspace !== "string") {
      return undefined;
    }
    return {
      projectId: typeof parsed.projectId === "string" ? parsed.projectId : undefined,
      workspace: parsed.workspace,
      skillId: typeof parsed.skillId === "string" ? parsed.skillId : undefined,
      subpageId: typeof parsed.subpageId === "string" ? parsed.subpageId : undefined,
      folderId: typeof parsed.folderId === "string" ? parsed.folderId : undefined,
      activeSubpages:
        parsed.activeSubpages && typeof parsed.activeSubpages === "object"
          ? (parsed.activeSubpages as Record<string, string>)
          : {},
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return undefined;
  }
}

function safeWriteLocalStorage(
  key: string,
  state: PersistedSkillRouteState,
): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota or sandboxed iframe storage errors.
  }
}

/**
 * Resolves legacy workspaces, slash commands, or routes (e.g. `hplc` / `/hplc`,
 * `preview`, `research-runs`, `reaction`, `/molecule`) to their canonical
 * unified skill workspace and L3 subpage.
 */
export function resolveLegacyRouteRedirect(input: {
  workspace?: string | null;
  skillId?: string | null;
  subpageId?: string | null;
  route?: string | null;
}): ResolvedLegacyRouteRedirect {
  const rawWorkspace = input.workspace?.trim() ?? "";
  const rawSkillId = input.skillId?.trim() ?? "";
  const rawSubpage = input.subpageId?.trim() || undefined;
  const rawRoute = input.route?.trim() ?? "";

  const lowerWorkspace = rawWorkspace.toLowerCase();
  const lowerSkillId = rawSkillId.toLowerCase().replace(/^\/+/, "");
  const lowerRoute = rawRoute.toLowerCase();

  // "research" is the chat workspace. Only the legacy slash command or a
  // skill ID should redirect to the experiment tool on reload.
  if (lowerWorkspace === "research" && !rawSkillId && !rawRoute) {
    return { workspace: "research", isRedirected: false };
  }

  // 1. Legacy HPLC -> Spectrum (HPLC Analysis)
  if (
    lowerWorkspace === "hplc" ||
    lowerSkillId === "hplc" ||
    lowerRoute === "/hplc" ||
    lowerRoute === "hplc"
  ) {
    return {
      workspace: "spectroscopy",
      skillId: "spectrum",
      subpageId: rawSubpage ?? "hplc-analysis",
      canonicalRoute: "/spectrum/hplc",
      isRedirected: true,
    };
  }

  // 2. Legacy Research / Reaction -> Experiment
  if (
    lowerWorkspace === "research-runs" ||
    lowerWorkspace === "reaction" ||
    lowerSkillId === "research" ||
    lowerSkillId === "reaction" ||
    lowerRoute === "/research" ||
    lowerRoute === "/reaction" ||
    lowerRoute === "/research-runs"
  ) {
    return {
      workspace: "experiment",
      skillId: "experiment",
      subpageId: rawSubpage ?? "overview",
      canonicalRoute: "/experiment",
      isRedirected: true,
    };
  }

  // 3. Legacy /molecule -> Structure
  if (
    lowerSkillId === "molecule" ||
    lowerRoute === "/molecule"
  ) {
    return {
      workspace: "molecules",
      skillId: "structure",
      canonicalRoute: "/structure",
      isRedirected: true,
    };
  }

  // 4. Preview workspace normalization ("preview" -> "library", "/lookup" -> "paper-lookup")
  if (
    lowerWorkspace === "lookup" ||
    lowerSkillId === "lookup" ||
    lowerRoute === "/lookup" ||
    lowerRoute === "lookup"
  ) {
    return {
      workspace: "paper-lookup",
      skillId: "preview",
      subpageId: "lookup",
      canonicalRoute: "/preview/lookup",
      isRedirected: true,
    };
  }

  if (lowerWorkspace === "paper-lookup") {
    return {
      workspace: "paper-lookup",
      skillId: "preview",
      subpageId: "lookup",
      canonicalRoute: "/preview/lookup",
      isRedirected: false,
    };
  }

  if (lowerWorkspace === "preview") {
    const targetSub = rawSubpage ?? "reader";
    const targetWs =
      targetSub === "lookup"
        ? "paper-lookup"
        : targetSub === "favorites"
          ? "favorites"
          : targetSub === "knowledge-network"
            ? "concepts"
            : "library";
    return {
      workspace: targetWs,
      skillId: "preview",
      subpageId: targetSub,
      canonicalRoute: `/preview/${targetSub}`,
      isRedirected: true,
    };
  }

  if (lowerWorkspace === "favorites") {
    return {
      workspace: "favorites",
      skillId: "preview",
      subpageId: "favorites",
      canonicalRoute: "/preview/favorites",
      isRedirected: false,
    };
  }

  if (lowerWorkspace === "concepts") {
    return {
      workspace: "concepts",
      skillId: "preview",
      subpageId: "knowledge-network",
      canonicalRoute: "/preview/knowledge-network",
      isRedirected: false,
    };
  }

  // 5. Route / SkillRegistry lookup
  const probe = rawRoute || (rawSkillId ? `/${rawSkillId}` : rawWorkspace);
  if (probe) {
    const resolved = skillRegistry.resolveRoute(probe);
    if (resolved) {
      let targetWorkspace = resolved.workspace;
      if (resolved.skillId === "preview") {
        const sub = rawSubpage ?? resolved.subpageId;
        if (sub === "lookup") targetWorkspace = "paper-lookup";
        else if (sub === "favorites") targetWorkspace = "favorites";
        else if (sub === "knowledge-network") targetWorkspace = "concepts";
        else targetWorkspace = "library";
      }
      return {
        workspace: rawWorkspace && !resolved.isLegacyRedirect ? rawWorkspace : targetWorkspace,
        skillId: resolved.skillId,
        subpageId: rawSubpage ?? resolved.subpageId,
        canonicalRoute: resolved.canonicalRoute,
        isRedirected: resolved.isLegacyRedirect,
      };
    }
  }

  return {
    workspace: rawWorkspace || "research",
    skillId: rawSkillId || undefined,
    subpageId: rawSubpage,
    isRedirected: false,
  };
}

/**
 * Dispatches the global `illuminate:skill-route-navigate` CustomEvent,
 * automatically normalizing any legacy skill aliases (e.g. `hplc` -> `spectrum` + `hplc-analysis`).
 */
export function dispatchSkillRouteNavigate(detail: SkillRouteDetail): void {
  if (typeof window === "undefined") return;

  const redirected = resolveLegacyRouteRedirect({
    skillId: detail.skillId,
    subpageId: detail.subpageId,
  });

  const normalizedDetail: SkillRouteDetail = {
    skillId: redirected.skillId ?? detail.skillId,
    ...(redirected.subpageId ?? detail.subpageId
      ? { subpageId: redirected.subpageId ?? detail.subpageId }
      : {}),
    ...(detail.folderId ? { folderId: detail.folderId } : {}),
    ...(detail.payload ? { payload: detail.payload } : {}),
  };

  window.dispatchEvent(
    new CustomEvent<SkillRouteDetail>(SKILL_ROUTE_NAV_EVENT, {
      detail: normalizedDetail,
    }),
  );
}

export function subscribeSkillRouteNavigate(
  listener: (detail: SkillRouteDetail) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  const handler = (event: Event) => {
    const custom = event as CustomEvent<SkillRouteDetail | undefined>;
    if (custom.detail && typeof custom.detail.skillId === "string") {
      listener(custom.detail);
    }
  };
  window.addEventListener(SKILL_ROUTE_NAV_EVENT, handler);
  return () => {
    window.removeEventListener(SKILL_ROUTE_NAV_EVENT, handler);
  };
}

/**
 * Persists active workspace, L2 skill, L3 subpage, folder context, and per-skill
 * remembered L3 subpages to both URL query parameters (`?workspace=...&subpage=...`)
 * and `localStorage` (globally and per `projectId`).
 */
export function persistSkillRouteState(
  state: {
    projectId?: string;
    workspace: string;
    skillId?: string;
    subpageId?: string;
    folderId?: string;
    activeSubpages?: Partial<Record<string, string>>;
  },
  options: { updateUrl?: boolean } = {},
): PersistedSkillRouteState {
  const redirected = resolveLegacyRouteRedirect({
    workspace: state.workspace,
    skillId: state.skillId,
    subpageId: state.subpageId,
  });

  const existingGlobal = safeReadLocalStorage(SKILL_ROUTE_STORAGE_KEY);
  const existingProject = state.projectId
    ? safeReadLocalStorage(projectRouteStorageKey(state.projectId))
    : undefined;

  const mergedSubpages: Record<string, string> = {
    ...(existingGlobal?.activeSubpages ?? {}),
    ...(existingProject?.activeSubpages ?? {}),
  };

  for (const [key, val] of Object.entries(state.activeSubpages ?? {})) {
    if (typeof val === "string" && val.trim()) {
      mergedSubpages[key] = val.trim();
    }
  }

  const effectiveSkillId = redirected.skillId ?? state.skillId;
  const effectiveSubpageId =
    state.subpageId ??
    (redirected.isRedirected ? redirected.subpageId : undefined) ??
    (effectiveSkillId ? mergedSubpages[effectiveSkillId] : undefined) ??
    redirected.subpageId;
  if (effectiveSkillId && effectiveSubpageId) {
    mergedSubpages[effectiveSkillId] = effectiveSubpageId;
  }

  const persisted: PersistedSkillRouteState = {
    ...(state.projectId ? { projectId: state.projectId } : {}),
    workspace: redirected.workspace,
    ...(effectiveSkillId ? { skillId: effectiveSkillId } : {}),
    ...(effectiveSubpageId ? { subpageId: effectiveSubpageId } : {}),
    ...(state.folderId ? { folderId: state.folderId } : {}),
    activeSubpages: mergedSubpages,
    updatedAt: new Date().toISOString(),
  };

  safeWriteLocalStorage(SKILL_ROUTE_STORAGE_KEY, persisted);
  if (state.projectId) {
    safeWriteLocalStorage(projectRouteStorageKey(state.projectId), persisted);
  }

  if (options.updateUrl !== false && typeof window !== "undefined") {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("workspace", persisted.workspace);
      if (persisted.skillId) {
        url.searchParams.set("skill", persisted.skillId);
      } else {
        url.searchParams.delete("skill");
      }
      if (persisted.subpageId) {
        url.searchParams.set("subpage", persisted.subpageId);
      } else {
        url.searchParams.delete("subpage");
      }
      if (persisted.folderId) {
        url.searchParams.set("folder", persisted.folderId);
      } else {
        url.searchParams.delete("folder");
      }
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {
      // Ignore URL replaceState failures in non-standard schemes / test runners.
    }
  }

  return persisted;
}

/**
 * Restores the active skill, workspace, L3 subpage, and remembered subpage map
 * from URL query parameters (`?workspace=...&subpage=...`) and `localStorage`
 * (applying `resolveLegacyRouteRedirect` automatically).
 */
export function restoreSkillRouteState(
  projectId?: string,
): PersistedSkillRouteState | undefined {
  const storedProject = projectId
    ? safeReadLocalStorage(projectRouteStorageKey(projectId))
    : undefined;
  const storedGlobal = safeReadLocalStorage(SKILL_ROUTE_STORAGE_KEY);
  const baseStored = storedProject ?? storedGlobal;

  let urlWorkspace: string | null = null;
  let urlSkill: string | null = null;
  let urlSubpage: string | null = null;
  let urlFolder: string | null = null;

  if (typeof window !== "undefined" && window.location?.search) {
    try {
      const params = new URLSearchParams(window.location.search);
      urlWorkspace = params.get("workspace");
      urlSkill = params.get("skill");
      urlSubpage = params.get("subpage");
      urlFolder = params.get("folder");
    } catch {
      // Ignore malformed query string.
    }
  }

  const hasUrlParams = Boolean(
    urlWorkspace || urlSkill || urlSubpage || urlFolder,
  );

  if (!hasUrlParams && !baseStored) {
    return undefined;
  }

  const rawWorkspace = urlWorkspace ?? baseStored?.workspace ?? "research";
  const sameAsStoredWorkspace =
    !urlWorkspace || urlWorkspace === baseStored?.workspace;
  const rawSkillId =
    urlSkill ?? (sameAsStoredWorkspace ? baseStored?.skillId : undefined);
  const rawSubpageId =
    urlSubpage ??
    (sameAsStoredWorkspace
      ? baseStored?.subpageId
      : urlSkill
        ? baseStored?.activeSubpages[urlSkill]
        : undefined);
  const rawFolderId =
    urlFolder ?? (sameAsStoredWorkspace ? baseStored?.folderId : undefined);

  const redirected = resolveLegacyRouteRedirect({
    workspace: rawWorkspace,
    skillId: rawSkillId,
    subpageId: rawSubpageId,
  });

  const activeSubpages: Record<string, string> = {
    ...(storedGlobal?.activeSubpages ?? {}),
    ...(storedProject?.activeSubpages ?? {}),
  };

  if (redirected.skillId && redirected.subpageId) {
    activeSubpages[redirected.skillId] = redirected.subpageId;
  }

  return {
    ...(projectId ?? baseStored?.projectId
      ? { projectId: projectId ?? baseStored?.projectId }
      : {}),
    workspace: redirected.workspace,
    ...(redirected.skillId ? { skillId: redirected.skillId } : {}),
    ...(redirected.subpageId ? { subpageId: redirected.subpageId } : {}),
    ...(rawFolderId ? { folderId: rawFolderId } : {}),
    activeSubpages,
    updatedAt: baseStored?.updatedAt ?? new Date().toISOString(),
  };
}
