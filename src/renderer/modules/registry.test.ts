import { describe, expect, it } from "vitest";
import { skillRegistry } from "../../core/skills/registry/SkillRegistry";
import { LITERATURE_TAB_IDS } from "../../shared/literature/types";
import type { Paper, PaperFolder } from "../../shared/models";
import { WORKSPACE_IDS, WORKSPACE_TITLES } from "../components/libraryState";
import {
  OPEN_SKILL_TOOLS,
  checkSkillToolAccess,
  conversationSkills,
  findConversationSkill,
  parseConversationSkill,
} from "../research/conversationSkills";
import type { ResearchToolCall } from "../research/types";
import { moduleDefinition as researchRuns } from "./explore/research";
import {
  analyzeSelectedPaperConcepts,
  knowledgeNetworkModuleDefinition,
} from "./preview";
import {
  ALL_SKILL_MODULES,
  DATA_MODULES,
  EXPLORE_MODULES,
  LEVEL1_CATEGORIES,
  LITERATURE_KNOWLEDGE_ITEM,
  LITERATURE_PLATFORM_MODULE,
  LITERATURE_SUBMODULES,
  PREVIEW_KNOWLEDGE_ITEM,
  PREVIEW_READER_MODULE,
  TERMINAL_MODULE,
  categoryForWorkspace,
  moduleMetaForWorkspace,
} from "./registry";

const toolCall = (
  tool: string,
  args: Record<string, unknown> = {},
): ResearchToolCall => ({
  action: "tool",
  tool,
  arguments: args,
});

function fixturePaper(
  id: string,
  title: string,
  folderID: string | undefined,
  concepts: Array<{
    name: string;
    definition: string;
    related_concepts?: string[];
  }>,
): Paper {
  return {
    id,
    filename: `${id}.pdf`,
    title,
    pageCount: 12,
    addedAt: 800_000_000,
    lastPage: 1,
    isFavorite: false,
    bookmarks: [],
    messages: [],
    notes: "",
    reports: {},
    folderID,
    analysis: {
      summary: `${title} summary`,
      concepts,
      model: "deepseek-chat",
      createdAt: 800_000_000,
      sourceTruncated: false,
    },
  };
}

describe("3-level Registry-driven navigation & Unified Skills module registry", () => {
  it("1. defines the exact 4 Level-1 categories: 项目 (projects), 探索 (explore), 数据 (data), and 终端 (terminal)", () => {
    expect(
      LEVEL1_CATEGORIES.map((category) => ({
        id: category.id,
        label: category.label,
        mode: category.mode,
      })),
    ).toEqual([
      { id: "projects", label: "项目", mode: "dropdown" },
      { id: "explore", label: "探索", mode: "dropdown" },
      { id: "data", label: "数据", mode: "dropdown" },
      { id: "terminal", label: "终端", mode: "direct" },
    ]);

    expect(LEVEL1_CATEGORIES[3]).toMatchObject({
      id: "terminal",
      workspace: "terminal",
      command: "/terminal",
    });
  });

  it("2. defines exact 4 探索 (explore) modules synced 1:1 with skillRegistry.getNavigationGroups().explore", () => {
    expect(
      EXPLORE_MODULES.map((mod) => ({
        id: mod.id,
        category: mod.category,
        title: mod.title,
        command: mod.command,
        workspace: mod.workspace,
        isSkill: mod.isSkill,
      })),
    ).toEqual([
      {
        id: "experiment",
        category: "explore",
        title: "Experiment",
        command: "/experiment",
        workspace: "experiment",
        isSkill: true,
      },
      {
        id: "literature",
        category: "explore",
        title: "Literature",
        command: "/literature",
        workspace: "literature",
        isSkill: true,
      },
      {
        id: "draw",
        category: "explore",
        title: "Draw",
        command: "/draw",
        workspace: "drawing",
        isSkill: true,
      },
      {
        id: "model",
        category: "explore",
        title: "Model",
        command: "/model",
        workspace: "modeling",
        isSkill: true,
      },
    ]);

    expect(EXPLORE_MODULES.map((m) => m.id)).toEqual(
      skillRegistry.getNavigationGroups().explore.map((s) => s.id),
    );
  });

  it("3. defines exact 5 数据 (data) modules synced 1:1 with skillRegistry.getNavigationGroups().data (standalone HPLC removed)", () => {
    expect(
      DATA_MODULES.map((mod) => ({
        id: mod.id,
        category: mod.category,
        title: mod.title,
        command: mod.command,
        workspace: mod.workspace,
        isSkill: mod.isSkill,
      })),
    ).toEqual([
      {
        id: "preview",
        category: "data",
        title: "Preview",
        command: "/preview",
        workspace: "library",
        isSkill: true,
      },
      {
        id: "data",
        category: "data",
        title: "Data",
        command: "/data",
        workspace: "analysis",
        isSkill: true,
      },
      {
        id: "spectrum",
        category: "data",
        title: "Spectrum",
        command: "/spectrum",
        workspace: "spectroscopy",
        isSkill: true,
      },
      {
        id: "structure",
        category: "data",
        title: "Structure",
        command: "/structure",
        workspace: "molecules",
        isSkill: true,
      },
      {
        id: "wavefunction",
        category: "data",
        title: "Wavefunction",
        command: "/wavefunction",
        workspace: "wavefunction",
        isSkill: true,
      },
    ]);

    expect(DATA_MODULES.some((mod) => mod.id === "hplc")).toBe(false);
    expect(DATA_MODULES.map((m) => m.id)).toEqual(
      skillRegistry.getNavigationGroups().data.map((s) => s.id),
    );
  });

  it("4. preserves backward-compatible exports and maps all 10 ALL_SKILL_MODULES 1:1 to WORKSPACE_TITLES", () => {
    expect(LITERATURE_SUBMODULES.map((sub) => sub.id)).toEqual(
      LITERATURE_TAB_IDS,
    );
    expect(LITERATURE_SUBMODULES.map((sub) => sub.label)).toEqual([
      "Search",
      "Full Text",
      "Metrics",
      "Citations",
      "Downloads",
      "Zotero",
      "Literature Settings",
    ]);

    expect(LITERATURE_PLATFORM_MODULE).toMatchObject({
      id: "literature",
      category: "explore",
      title: "Literature",
      workspace: "literature",
      skillID: "literature",
      command: "/literature",
    });
    expect(PREVIEW_READER_MODULE).toMatchObject({
      id: "preview",
      category: "data",
      title: "Preview",
      workspace: "library",
      skillID: "preview",
      command: "/preview",
    });

    expect(ALL_SKILL_MODULES).toHaveLength(10);
    for (const mod of ALL_SKILL_MODULES) {
      expect(WORKSPACE_TITLES[mod.workspace]).toBe(mod.title);
      const skill = findConversationSkill(mod.skillID);
      if (skill) {
        expect(skill.workspace).toBeDefined();
      }
    }
  });

  it("5. registers /structure canonically while resolving /molecule seamlessly via alias", () => {
    const structureSkill = findConversationSkill("structure");
    expect(structureSkill).toMatchObject({
      id: "structure",
      command: "/structure",
      title: "Structure",
      workspace: "molecules",
    });
    expect(
      conversationSkills.some((skill) => (skill.id as string) === "molecule"),
    ).toBe(false);

    expect(findConversationSkill("molecule")?.id).toBe("structure");
    expect(findConversationSkill("molecules")?.id).toBe("structure");
    expect(parseConversationSkill("/structure 计算轨迹 RMSD")).toMatchObject({
      topic: "计算轨迹 RMSD",
      skill: { id: "structure", command: "/structure" },
    });
    expect(parseConversationSkill("/molecule 计算轨迹 RMSD")).toMatchObject({
      topic: "计算轨迹 RMSD",
      skill: { id: "structure", command: "/structure" },
    });
  });

  it("6. keeps 知识网络 under Preview (数据) as a non-skill item while preserving LITERATURE_KNOWLEDGE_ITEM alias", () => {
    expect(PREVIEW_KNOWLEDGE_ITEM).toMatchObject({
      id: "knowledge-network",
      category: "data",
      title: "知识网络",
      label: "知识网络",
      workspace: "concepts",
      isSkill: false,
      command: undefined,
    });
    expect(LITERATURE_KNOWLEDGE_ITEM).toBe(PREVIEW_KNOWLEDGE_ITEM);
    expect(knowledgeNetworkModuleDefinition).toBe(PREVIEW_KNOWLEDGE_ITEM);
    expect(knowledgeNetworkModuleDefinition.isSkill).toBe(false);
    expect(knowledgeNetworkModuleDefinition.command).toBeUndefined();

    expect(
      ALL_SKILL_MODULES.some((mod) => mod.workspace === "concepts"),
    ).toBe(false);
  });

  it("7. equips /terminal with live session & command execution tools and shell aliases", () => {
    expect(TERMINAL_MODULE).toMatchObject({
      id: "terminal",
      category: "terminal",
      title: "终端",
      workspace: "terminal",
      isSkill: true,
      skillID: "terminal",
      command: "/terminal",
    });

    const terminalSkill = findConversationSkill("terminal");
    expect(terminalSkill).toBeDefined();
    expect(terminalSkill?.tools).toEqual(
      expect.arrayContaining([
        "terminal_run_command",
        "terminal_open_session",
        "terminal_list_sessions",
        "terminal_read_output",
      ]),
    );
    expect(parseConversationSkill("/powershell dir")?.skill.id).toBe(
      "terminal",
    );
    expect(parseConversationSkill("/cmd ver")?.skill.id).toBe("terminal");
    expect(parseConversationSkill("/ssh")?.skill.id).toBe("terminal");
  });

  it("8. equips /project with local-folder and literature-folder association tools", () => {
    const projectSkill = findConversationSkill("project");
    expect(projectSkill).toBeDefined();
    expect(projectSkill?.tools).toEqual(
      expect.arrayContaining([
        "get_project_local_folder",
        "bind_project_local_folder",
        "list_literature_folders",
        "create_literature_folder",
        "assign_folder_to_project",
      ]),
    );
  });

  it("keeps the six-stage research view available outside the sidebar categories", () => {
    const route = { workspace: "research-runs", command: "/research", title: "Research" };
    expect(researchRuns).toMatchObject(route);
    expect(moduleMetaForWorkspace("research-runs")).toMatchObject(route);
    expect(findConversationSkill("research")).toMatchObject(route);
    expect(EXPLORE_MODULES).not.toContain(researchRuns);
  });

  it("9. resolves categoryForWorkspace accurately into the 4 Level-1 categories (projects, explore, data, terminal)", () => {
    expect(categoryForWorkspace("projects")).toBe("projects");
    expect(categoryForWorkspace("experiment")).toBe("explore");
    expect(categoryForWorkspace("research-runs")).toBe("explore");
    expect(categoryForWorkspace("reaction")).toBe("explore");
    expect(categoryForWorkspace("literature")).toBe("explore");
    expect(categoryForWorkspace("drawing")).toBe("explore");
    expect(categoryForWorkspace("modeling")).toBe("explore");
    expect(categoryForWorkspace("library")).toBe("data");
    expect(categoryForWorkspace("library", "folder-photochem")).toBe("data");
    expect(categoryForWorkspace("favorites")).toBe("data");
    expect(categoryForWorkspace("concepts")).toBe("data");
    expect(categoryForWorkspace("analysis")).toBe("data");
    expect(categoryForWorkspace("spectroscopy")).toBe("data");
    expect(categoryForWorkspace("hplc")).toBe("data");
    expect(categoryForWorkspace("molecules")).toBe("data");
    expect(categoryForWorkspace("wavefunction")).toBe("data");
    expect(categoryForWorkspace("terminal")).toBe("terminal");
    expect(categoryForWorkspace("research")).toBeUndefined();
  });

  it("10. builds workspace-specific AI dock metadata and quickPrompts across all workspaces (including experiment & legacy redirects)", () => {
    for (const workspace of WORKSPACE_IDS) {
      const meta = moduleMetaForWorkspace(workspace);
      expect(meta.workspace).toBe(workspace);
      expect(meta.badge.length).toBeGreaterThan(0);
      expect(meta.quickPrompts.length).toBeGreaterThanOrEqual(4);
    }

    const experimentMeta = moduleMetaForWorkspace("experiment");
    const litPlatformMeta = moduleMetaForWorkspace("literature");
    const previewReaderMeta = moduleMetaForWorkspace("library");
    const folderPreviewMeta = moduleMetaForWorkspace(
      "library",
      "folder-catalysis",
    );
    const favoritesMeta = moduleMetaForWorkspace("favorites");
    const conceptsMeta = moduleMetaForWorkspace("concepts");
    const legacyHplcMeta = moduleMetaForWorkspace("hplc");

    expect(experimentMeta).toMatchObject({
      category: "explore",
      title: "Experiment",
      command: "/experiment",
      isSkill: true,
    });
    expect(litPlatformMeta).toMatchObject({
      category: "explore",
      title: "Literature",
      command: "/literature",
      isSkill: true,
    });
    expect(previewReaderMeta).toMatchObject({
      category: "data",
      title: "Preview",
      command: "/preview",
      isSkill: true,
    });
    expect(folderPreviewMeta).toMatchObject({
      category: "data",
      title: "文献文件夹",
      isSkill: false,
    });
    expect(favoritesMeta).toMatchObject({
      category: "data",
      title: "收藏文献",
      command: "/preview",
      isSkill: true,
    });
    expect(conceptsMeta).toMatchObject({
      category: "data",
      title: "知识网络",
      isSkill: false,
      command: undefined,
    });
    expect(legacyHplcMeta).toMatchObject({
      category: "data",
      command: "/spectrum",
      isSkill: true,
    });
  });

  it("11. exposes comprehensive cross-module & verified PaperSearch tools in OPEN_SKILL_TOOLS", () => {
    expect(OPEN_SKILL_TOOLS).toEqual(
      expect.arrayContaining([
        "paper_search_query",
        "paper_verify_doi",
        "paper_search_snippets",
        "paper_journal_metrics",
        "paper_citations",
        "paper_download",
        "paper_open_in_preview",
        "get_project_local_folder",
        "bind_project_local_folder",
        "list_literature_folders",
        "create_literature_folder",
        "assign_folder_to_project",
        "search_literature",
        "read_paper",
        "read_knowledge",
        "citation_search",
        "citation_expand",
        "citation_compare",
        "read_citation_network",
        "analyze_data",
        "analyze_spectrum",
        "analyze_molecule",
        "analyze_volume",
        "reactio_draw",
        "modeling_tool",
        "list_hplc_batches",
        "read_hplc_batch",
        "plot_hplc_curve",
        "terminal_list_sessions",
        "terminal_open_session",
        "terminal_run_command",
        "terminal_read_output",
        "open_workspace",
      ]),
    );
  });

  it("12. permits cross-module natural-language tool chaining across /literature, /preview, /spectrum (/hplc), and /terminal", () => {
    const hplcOrSpectrumSkill = findConversationSkill("hplc")!;
    const literatureSkill = findConversationSkill("literature")!;
    const previewSkill = findConversationSkill("preview")!;
    const terminalSkill = findConversationSkill("terminal")!;

    expect(() =>
      checkSkillToolAccess(
        hplcOrSpectrumSkill,
        toolCall("terminal_run_command", { command: "python fit.py" }),
      ),
    ).not.toThrow();
    expect(() =>
      checkSkillToolAccess(
        literatureSkill,
        toolCall("paper_search_query", { query: "benzophenone photoreduction" }),
      ),
    ).not.toThrow();
    expect(() =>
      checkSkillToolAccess(
        literatureSkill,
        toolCall("paper_open_in_preview", { recordId: "rec-1" }),
      ),
    ).not.toThrow();
    expect(() =>
      checkSkillToolAccess(
        previewSkill,
        toolCall("paper_journal_metrics", { journals: ["JACS"] }),
      ),
    ).not.toThrow();
    expect(() =>
      checkSkillToolAccess(
        previewSkill,
        toolCall("open_workspace", { workspace: "literature" }),
      ),
    ).not.toThrow();
    expect(() =>
      checkSkillToolAccess(
        terminalSkill,
        toolCall("open_workspace", { workspace: "preview" }),
      ),
    ).not.toThrow();
  });

  it("13. rejects hallucinated unknown tool names and invalid namespace/workspace arguments", () => {
    const dataSkill = findConversationSkill("data")!;

    expect(() =>
      checkSkillToolAccess(dataSkill, toolCall("hallucinated_quantum_solver")),
    ).toThrow("未注册的工具");
    expect(() =>
      checkSkillToolAccess(dataSkill, toolCall("knowledge_slash_tool")),
    ).toThrow("未注册的工具");
    expect(() =>
      checkSkillToolAccess(
        dataSkill,
        toolCall("inspect_asset", { namespace: "unknown_namespace" }),
      ),
    ).toThrow("来源类型");
    expect(() =>
      checkSkillToolAccess(
        dataSkill,
        toolCall("open_workspace", { workspace: "nonexistent_workspace" }),
      ),
    ).toThrow("工作区");
  });

  it("14. computes shared & cross-folder bridge concepts across papers from multiple folders", () => {
    const folders: PaperFolder[] = [
      { id: "folder-photo", name: "光催化还原" },
      { id: "folder-mech", name: "自由基机理" },
      { id: "folder-hplc", name: "色谱定量方法" },
    ];

    const papers: Paper[] = [
      fixturePaper("p1", "Benzophenone Photoreduction", "folder-photo", [
        {
          name: "二苯甲酮三重态",
          definition: "激发三重态夺氢中间体",
          related_concepts: ["羰基自由基", "二苯甲醇定量"],
        },
        {
          name: "羰基自由基",
          definition: "夺氢生成的关键自由基中间体",
          related_concepts: ["二苯甲醇定量"],
        },
        {
          name: "光致夺氢反应",
          definition: "醇溶剂供氢还原路径",
          related_concepts: ["二苯甲酮三重态"],
        },
      ]),
      fixturePaper("p2", "Ketyl Radical Coupling", "folder-mech", [
        {
          name: "二苯甲酮三重态",
          definition: "前驱激发态",
          related_concepts: ["羰基自由基"],
        },
        {
          name: "羰基自由基",
          definition: "偶联生成频哪醇或还原生成醇",
          related_concepts: ["频哪醇偶联"],
        },
        {
          name: "频哪醇偶联",
          definition: "四苯基乙二醇副产物通道",
        },
      ]),
      fixturePaper("p3", "External Standard UPLC Quantification", "folder-hplc", [
        {
          name: "羰基自由基",
          definition: "主副产物比例决定因素",
          related_concepts: ["二苯甲醇定量"],
        },
        {
          name: "二苯甲醇定量",
          definition: "外标法标准曲线定量",
          related_concepts: ["保留时间校准"],
        },
        {
          name: "保留时间校准",
          definition: "色谱峰识别窗口",
        },
      ]),
    ];

    const analysis = analyzeSelectedPaperConcepts(papers, folders);

    expect(analysis.selectedPaperCount).toBe(3);
    expect(analysis.selectedFolderCount).toBe(3);
    expect(analysis.analyzedPaperCount).toBe(3);
    expect(analysis.uniqueConceptCount).toBe(6);
    expect(analysis.edgeCount).toBeGreaterThanOrEqual(4);

    expect(analysis.sharedConcepts.map((item) => item.name)).toEqual([
      "羰基自由基",
      "二苯甲酮三重态",
    ]);
    expect(analysis.sharedConcepts[0]).toMatchObject({
      name: "羰基自由基",
      paperCount: 3,
      folderCount: 3,
    });

    expect(analysis.crossFolderBridges.map((bridge) => bridge.name)).toEqual([
      "羰基自由基",
      "二苯甲酮三重态",
    ]);
    expect(analysis.crossFolderBridges[0].folderNames).toEqual(
      expect.arrayContaining(["光催化还原", "自由基机理", "色谱定量方法"]),
    );
    expect(analysis.crossFolderBridges[1].folderNames).toEqual(
      expect.arrayContaining(["光催化还原", "自由基机理"]),
    );
  });

  it("15. identifies folder-exclusive concepts and prioritizes cross-paper key connections", () => {
    const folders: PaperFolder[] = [
      { id: "f-cat", name: "催化剂体系" },
      { id: "f-dft", name: "理论计算" },
    ];
    const papers: Paper[] = [
      fixturePaper("p-cat", "Ir Photocatalyst Screening", "f-cat", [
        {
          name: "单电子转移",
          definition: "SET 氧化还原循环",
          related_concepts: ["过渡态能垒"],
        },
        {
          name: "铱配合物光敏剂",
          definition: "可见光吸收催化剂",
          related_concepts: ["单电子转移"],
        },
      ]),
      fixturePaper("p-dft", "DFT Study of SET Barrier", "f-dft", [
        {
          name: "单电子转移",
          definition: "SET 电子转移步",
          related_concepts: ["过渡态能垒"],
        },
        {
          name: "过渡态能垒",
          definition: "自由能活化能计算",
        },
      ]),
    ];

    const analysis = analyzeSelectedPaperConcepts(papers, folders);

    expect(analysis.folderSummaries).toHaveLength(2);
    const catSummary = analysis.folderSummaries.find(
      (item) => item.folderID === "f-cat",
    );
    const dftSummary = analysis.folderSummaries.find(
      (item) => item.folderID === "f-dft",
    );
    expect(catSummary?.exclusiveConcepts).toContain("铱配合物光敏剂");
    expect(catSummary?.exclusiveConcepts).not.toContain("单电子转移");
    expect(dftSummary?.exclusiveConcepts).toContain("过渡态能垒");

    expect(analysis.keyConnections.length).toBeGreaterThan(0);
    expect(analysis.keyConnections[0].crossPaper).toBe(true);
  });

  it("16. suppresses crossFolderBridges within a single folder while supporting unfiled + filed bridges", () => {
    const folders: PaperFolder[] = [{ id: "f-one", name: "单文件夹专题" }];
    const pA = fixturePaper("p-a", "Paper A", "f-one", [
      { name: "共享机理", definition: "A", related_concepts: ["局部特征A"] },
      { name: "局部特征A", definition: "only A" },
    ]);
    const pB = fixturePaper("p-b", "Paper B", "f-one", [
      { name: "共享机理", definition: "B" },
    ]);
    const pUnfiled = fixturePaper("p-u", "Unfiled Paper", undefined, [
      { name: "共享机理", definition: "U" },
    ]);

    const singleFolderResult = analyzeSelectedPaperConcepts([pA, pB], folders);
    expect(singleFolderResult.selectedFolderCount).toBe(1);
    expect(singleFolderResult.sharedConcepts.map((c) => c.name)).toEqual([
      "共享机理",
    ]);
    expect(singleFolderResult.crossFolderBridges).toEqual([]);

    const mixedFolderResult = analyzeSelectedPaperConcepts(
      [pA, pUnfiled],
      folders,
    );
    expect(mixedFolderResult.selectedFolderCount).toBe(2);
    expect(mixedFolderResult.crossFolderBridges).toHaveLength(1);
    expect(mixedFolderResult.crossFolderBridges[0]).toMatchObject({
      name: "共享机理",
      paperCount: 2,
    });
    expect(mixedFolderResult.crossFolderBridges[0].folderNames).toEqual(
      expect.arrayContaining(["单文件夹专题", "未归类文献"]),
    );
  });
});
