import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT_ID } from "../projects/types";
import {
  createDefaultSidebarSectionsState,
  normalizeSidebarSectionsState,
} from "./sidebarSections";

describe("Codex sidebar parallel view modes & custom sections store", () => {
  it("initializes in parallel mode with default workspace expanded", () => {
    const state = createDefaultSidebarSectionsState();
    expect(state.viewMode).toBe("parallel");
    expect(state.expandedProjects[DEFAULT_PROJECT_ID]).toBe(true);
    expect(state.sections).toEqual([]);
  });

  it("normalizes custom sections and strips orphaned section assignments", () => {
    const normalized = normalizeSidebarSectionsState({
      version: 1,
      viewMode: "projects",
      sections: [
        { id: "sec-catalysis", name: "  催化课题  ", color: "#0A59F7", createdAt: 100 },
        { id: "", name: "无效分区", color: "#000" },
      ],
      pinnedProjectIDs: ["p1", "p1", ""],
      pinnedConversationIDs: ["c1"],
      projectSections: {
        p1: "sec-catalysis",
        p2: "deleted-section-id",
      },
      conversationSections: {
        c1: "sec-catalysis",
        c2: "deleted-section-id",
      },
      collapsedBlocks: { projects: false, recents: true },
      expandedProjects: { p1: true },
    });

    expect(normalized.viewMode).toBe("projects");
    expect(normalized.sections).toHaveLength(1);
    expect(normalized.sections[0].name).toBe("催化课题");
    expect(normalized.pinnedProjectIDs).toEqual(["p1"]);
    expect(normalized.projectSections).toEqual({ p1: "sec-catalysis" });
    expect(normalized.conversationSections).toEqual({ c1: "sec-catalysis" });
    expect(normalized.collapsedBlocks.recents).toBe(true);
  });
});
