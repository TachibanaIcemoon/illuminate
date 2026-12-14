export {
  SKILL_ROUTE_NAV_EVENT,
  SKILL_ROUTE_STORAGE_KEY,
  dispatchSkillRouteNavigate,
  persistSkillRouteState,
  resolveLegacyRouteRedirect,
  restoreSkillRouteState,
  subscribeSkillRouteNavigate,
  type PersistedSkillRouteState,
  type ResolvedLegacyRouteRedirect,
  type SkillRouteDetail,
} from "../routing";

import type { SkillManifest } from "../skills/interfaces/types";
import { skillRegistry } from "../skills/registry/SkillRegistry";

export type Level1NavigationCategoryID =
  | "projects"
  | "explore"
  | "data"
  | "terminal";

export interface ActiveSkillNavigationMatch {
  readonly category?: Level1NavigationCategoryID;
  readonly skill?: SkillManifest;
  readonly subpageId?: string;
}

/**
 * Maps a Preview Level-3 subpage ID to its underlying shell `WorkspaceID`.
 */
export function resolvePreviewSubpageToWorkspace(
  subpageId?: string,
): "library" | "paper-lookup" | "favorites" | "concepts" {
  if (subpageId === "lookup") return "paper-lookup";
  if (subpageId === "favorites") return "favorites";
  if (subpageId === "knowledge-network") return "concepts";
  return "library";
}

/**
 * Infers the active L1 category, L2 skill manifest, and L3 subpage ID from the
 * current application shell `workspace` and optional remembered subpages map.
 */
export function resolveActiveNavigationForWorkspace(
  workspace: string,
  options: {
    activeFolderId?: string;
    activeSubpages?: Partial<Record<string, string>>;
    activeLiteratureTab?: string;
  } = {},
): ActiveSkillNavigationMatch {
  if (workspace === "projects") {
    return { category: "projects" };
  }
  if (workspace === "terminal") {
    return { category: "terminal" };
  }

  // Legacy & canonical Experiment workspaces
  if (
    workspace === "experiment" ||
    workspace === "research-runs" ||
    workspace === "reaction"
  ) {
    const skill = skillRegistry.get("experiment");
    return {
      category: "explore",
      skill,
      subpageId:
        options.activeSubpages?.experiment ??
        skill?.defaultSubpage ??
        "overview",
    };
  }

  // Literature
  if (workspace === "literature") {
    const skill = skillRegistry.get("literature");
    return {
      category: "explore",
      skill,
      subpageId:
        options.activeSubpages?.literature ??
        options.activeLiteratureTab ??
        skill?.defaultSubpage ??
        "search",
    };
  }

  // Preview (library, paper-lookup, folders, favorites, concepts/knowledge-network)
  if (
    workspace === "library" ||
    workspace === "paper-lookup" ||
    workspace === "favorites" ||
    workspace === "concepts"
  ) {
    const skill = skillRegistry.get("preview");
    let subpageId: string | undefined;
    if (workspace === "paper-lookup") {
      subpageId = "lookup";
    } else if (workspace === "favorites") {
      subpageId = "favorites";
    } else if (workspace === "concepts") {
      subpageId = "knowledge-network";
    } else if (!options.activeFolderId) {
      subpageId = "reader";
    }
    return {
      category: "data",
      skill,
      subpageId,
    };
  }

  // Spectrum & legacy HPLC redirect
  if (workspace === "spectroscopy" || workspace === "hplc") {
    const skill = skillRegistry.get("spectrum");
    return {
      category: "data",
      skill,
      subpageId:
        workspace === "hplc"
          ? "hplc-analysis"
          : (options.activeSubpages?.spectrum ??
            skill?.defaultSubpage ??
            "overview"),
    };
  }

  const groups = skillRegistry.getNavigationGroups();
  for (const skill of groups.explore) {
    if (skill.workspace === workspace) {
      return {
        category: "explore",
        skill,
        subpageId:
          options.activeSubpages?.[skill.id] ?? skill.defaultSubpage,
      };
    }
  }
  for (const skill of groups.data) {
    if (skill.workspace === workspace) {
      return {
        category: "data",
        skill,
        subpageId:
          options.activeSubpages?.[skill.id] ?? skill.defaultSubpage,
      };
    }
  }

  return {};
}
