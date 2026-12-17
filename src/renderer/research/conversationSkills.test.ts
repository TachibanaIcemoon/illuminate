import { describe, expect, it, vi } from "vitest";
import type { HplcAPI } from "../../shared/hplc/ipc";
import type { HplcBatch } from "../../shared/hplc/types";
import type { IlluminateAPI, ResearchPaperSearchResult } from "../../shared/ipc";
import type { LiteratureAPI, UnifiedLiteratureRecord } from "../../shared/literature/types";
import { demoProject, demoTemplate } from "../../shared/reaction/demo";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import { WORKSPACE_IDS } from "../components/libraryState";
import { filesToHplcUploads, isHplcArchiveFileName, isHplcCandidateFileName } from "../hplc/dropFiles";
import {
  ALL_SKILL_MODULES,
  DATA_MODULES,
  EXPLORE_MODULES,
  LEVEL1_CATEGORIES,
  LITERATURE_KNOWLEDGE_ITEM,
  LITERATURE_PLATFORM_MODULE,
  PREVIEW_KNOWLEDGE_ITEM,
  PREVIEW_READER_MODULE,
  TERMINAL_MODULE,
  categoryForWorkspace,
  moduleMetaForWorkspace,
} from "../modules/registry";
import { parseMoleculeText } from "../molecule/parsers";
import * as moleculeStorage from "../molecule/projectStore";
import { inspectBoundContext, researchToolSpecification, resolveOpenWorkspaceTarget } from "./context";
import {
  OPEN_SKILL_TOOLS,
  checkSkillToolAccess,
  conversationSkills,
  findConversationSkill,
  isLocalSkillInvocation,
  parseConversationSkill,
  searchConversationSkills,
  skillDraft,
  skillSourceMatches,
} from "./conversationSkills";
import { extractHplcBatchReceipt, importAndAnalyzeHplcUploads } from "./hplcTools";
import { executeLiteratureAgentTool } from "./literatureAgentTools";
import { OPEN_NATURAL_LANGUAGE_TOOL_SPEC } from "./openSkillCatalog";
import { createResearchToolRunner } from "./researchToolRunner";
import { executeSkillAnalysisTool } from "./skillAnalysisTools";
import { contextKindTitle, workspaceForContext, type ResearchConversation, type ResearchToolCall } from "./types";

const call = (tool: string, args: Record<string, unknown>): ResearchToolCall => ({ action: "tool", tool, arguments: args });

describe("canonical 3-level module registry (4 Level-1 groups: 项目 / 探索 / 数据 / 终端)", () => {
  it("defines the 4 Level-1 categories and consolidated Explore (4) & Data (5) skill modules without standalone HPLC", () => {
    expect(LEVEL1_CATEGORIES.map((item) => [item.id, item.label, item.mode])).toEqual([
      ["projects", "项目", "dropdown"],
      ["explore", "探索", "dropdown"],
      ["data", "数据", "dropdown"],
      ["terminal", "终端", "direct"],
    ]);
    expect(EXPLORE_MODULES.map((item) => [item.title, item.command, item.workspace])).toEqual([
      ["Experiment", "/experiment", "experiment"],
      ["Literature", "/literature", "literature"],
      ["Draw", "/draw", "drawing"],
      ["Model", "/model", "modeling"],
    ]);
    expect(DATA_MODULES.map((item) => [item.title, item.command, item.workspace])).toEqual([
      ["Preview", "/preview", "library"],
      ["Data", "/data", "analysis"],
      ["Spectrum", "/spectrum", "spectroscopy"],
      ["Structure", "/structure", "molecules"],
      ["Wavefunction", "/wavefunction", "wavefunction"],
    ]);
    expect(LITERATURE_PLATFORM_MODULE).toMatchObject({
      category: "explore",
      title: "Literature",
      workspace: "literature",
      command: "/literature",
      isSkill: true,
    });
    expect(PREVIEW_READER_MODULE).toMatchObject({
      category: "data",
      title: "Preview",
      workspace: "library",
      command: "/preview",
      isSkill: true,
    });
    expect(PREVIEW_KNOWLEDGE_ITEM).toMatchObject({
      category: "data",
      title: "知识网络",
      workspace: "concepts",
      isSkill: false,
      command: undefined,
    });
    expect(LITERATURE_KNOWLEDGE_ITEM).toBe(PREVIEW_KNOWLEDGE_ITEM);
    expect(TERMINAL_MODULE).toMatchObject({
      category: "terminal",
      title: "终端",
      workspace: "terminal",
      command: "/terminal",
      isSkill: true,
    });
    expect(ALL_SKILL_MODULES).toHaveLength(10);
  });

  it("maps workspaces and folder scope to categories, badges, and quick prompts", () => {
    expect(categoryForWorkspace("projects")).toBe("projects");
    expect(categoryForWorkspace("experiment")).toBe("explore");
    expect(categoryForWorkspace("research-runs")).toBe("explore");
    expect(categoryForWorkspace("literature")).toBe("explore");
    expect(categoryForWorkspace("library")).toBe("data");
    expect(categoryForWorkspace("library", "folder-chem")).toBe("data");
    expect(categoryForWorkspace("favorites")).toBe("data");
    expect(categoryForWorkspace("concepts")).toBe("data");
    expect(categoryForWorkspace("molecules")).toBe("data");
    expect(categoryForWorkspace("spectroscopy")).toBe("data");
    expect(categoryForWorkspace("hplc")).toBe("data");
    expect(categoryForWorkspace("terminal")).toBe("terminal");
    expect(categoryForWorkspace("research")).toBeUndefined();

    expect(moduleMetaForWorkspace("experiment").badge).toBe("Experiment");
    expect(moduleMetaForWorkspace("literature").badge).toBe("Literature");
    expect(moduleMetaForWorkspace("library").badge).toBe("Preview");
    expect(moduleMetaForWorkspace("library", "folder-chem").badge).toBe("文献文件夹");
    expect(moduleMetaForWorkspace("concepts").badge).toBe("知识网络");
    expect(moduleMetaForWorkspace("concepts").isSkill).toBe(false);
    expect(moduleMetaForWorkspace("molecules")).toMatchObject({
      title: "Structure",
      command: "/structure",
      skillID: "structure",
    });

    for (const workspace of WORKSPACE_IDS) {
      const meta = moduleMetaForWorkspace(workspace);
      expect(meta.title.length).toBeGreaterThan(0);
      expect(meta.quickPrompts.length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("conversation skills (unified /experiment, /design, /separate, /optimization, /spectrum & hidden /hplc alias)", () => {
  it("registers /experiment, /design, /separate, /optimization, /spectrum and hides /hplc from visible picker while resolving it to /spectrum (hplc-analysis)", () => {
    // /hplc is removed from visible picker list
    expect(conversationSkills.some((skill) => skill.id === "hplc" || skill.command === "/hplc")).toBe(false);

    expect(conversationSkills.map((skill) => skill.id)).toEqual(
      expect.arrayContaining([
        "experiment",
        "design",
        "separate",
        "optimization",
        "lookup",
        "literature",
        "preview",
        "data",
        "spectrum",
        "structure",
        "draw",
        "model",
        "wavefunction",
        "terminal",
      ]),
    );

    expect(findConversationSkill("experiment")).toMatchObject({
      id: "experiment",
      command: "/experiment",
      workspace: "experiment",
      defaultSubpage: "overview",
    });
    expect(findConversationSkill("design")).toMatchObject({
      id: "design",
      command: "/design",
      workspace: "experiment",
      defaultSubpage: "design",
    });
    expect(findConversationSkill("separate")).toMatchObject({
      id: "separate",
      command: "/separate",
      workspace: "experiment",
      defaultSubpage: "separate",
    });
    expect(findConversationSkill("optimization")).toMatchObject({
      id: "optimization",
      command: "/optimization",
      workspace: "experiment",
      defaultSubpage: "optimization",
    });

    // Hidden backward-compatible /hplc alias transparently resolves to /spectrum (hplc-analysis)
    const hplcAlias = findConversationSkill("hplc")!;
    expect(hplcAlias).toMatchObject({
      id: "spectrum",
      command: "/spectrum",
      workspace: "spectroscopy",
      defaultSubpage: "hplc-analysis",
    });
    const parsedHplc = parseConversationSkill("/hplc 生成二苯甲醇产率曲线")!;
    expect(parsedHplc.skill.id).toBe("spectrum");
    expect(parsedHplc.skill.defaultSubpage).toBe("hplc-analysis");
    expect(parsedHplc.topic).toBe("生成二苯甲醇产率曲线");

    for (const skill of conversationSkills) {
      const invocation = parseConversationSkill(skill.command);
      expect(invocation?.skill.id).toBe(skill.id);
      expect(isLocalSkillInvocation(invocation!)).toBe(
        skill.id === "settings" || !!skill.workspace,
      );
    }

    const litSkill = findConversationSkill("literature")!;
    expect(litSkill).toMatchObject({
      id: "literature",
      command: "/literature",
      title: "Literature",
      workspace: "literature",
    });
    expect(litSkill.tools).toEqual([
      "paper_search_query",
      "paper_verify_doi",
      "paper_search_snippets",
      "paper_journal_metrics",
      "paper_citations",
      "paper_download",
      "paper_open_in_preview",
      "search_literature",
      "open_workspace",
    ]);

    const lookupSkill = findConversationSkill("lookup")!;
    expect(lookupSkill).toMatchObject({
      id: "lookup",
      command: "/lookup",
      title: "论文查阅",
      workspace: "paper-lookup",
      defaultSubpage: "lookup",
    });
    expect(lookupSkill.tools).toEqual([
      "public_paper_lookup",
      "lookup_paper_passages",
      "read_paper",
      "paper_open_in_preview",
      "open_workspace",
    ]);
    expect(parseConversationSkill("/lookup 查阅 HMF 选择性氧化")?.skill.id).toBe("lookup");
    expect(parseConversationSkill("/论文查阅")?.skill.id).toBe("lookup");
    expect(parseConversationSkill("/全网查论文 HMF")?.skill.id).toBe("lookup");
    expect(parseConversationSkill("请帮我打开论文查阅")?.skill).toMatchObject({
      id: "lookup",
      workspace: "paper-lookup",
      defaultSubpage: "lookup",
    });

    const previewSkill = findConversationSkill("preview")!;
    expect(previewSkill).toMatchObject({
      id: "preview",
      command: "/preview",
      title: "Preview",
      workspace: "library",
      workspaces: ["library", "paper-lookup", "favorites", "concepts"],
    });
    expect(previewSkill.tools).toEqual([
      "read_paper",
      "public_paper_lookup",
      "lookup_paper_passages",
      "list_literature_folders",
      "create_literature_folder",
      "assign_folder_to_project",
      "read_docx",
      "ocr_scan",
      "read_knowledge",
      "citation_search",
      "citation_expand",
      "citation_compare",
      "read_citation_network",
      "open_workspace",
    ]);
    expect(parseConversationSkill("/pdf 总结当前论文")?.skill.id).toBe("preview");
    expect(parseConversationSkill("/reader")?.skill.id).toBe("preview");
    expect(parseConversationSkill("/预览")?.skill.id).toBe("preview");
    expect(parseConversationSkill("/文献阅读")?.skill.id).toBe("preview");

    // Zero-hallucination DeepSeek guidance in OPEN_NATURAL_LANGUAGE_TOOL_SPEC
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("public_paper_lookup");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("paper_search_query");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("paper_verify_doi");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("paper_journal_metrics");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("compute_kinetics_and_gibbs");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("simulate_hrms_and_deconvolve");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("compute_stoichiometry_and_green_metrics");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("evaluate_electro_and_photocatalysis");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("audit_literature_conflicts_and_si");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("export_fair_rocrate_provenance");
    expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain("严禁凭模型记忆编造");

    // Knowledge uses the Preview implementation with its own entry point.
    expect(findConversationSkill("knowledge")).toMatchObject({id:"preview", workspace:"concepts"});
    expect(parseConversationSkill("/knowledge 展开引用")?.topic).toBe("展开引用");

    // /structure canonical + /molecule seamless alias compatibility
    expect(findConversationSkill("molecule")?.id).toBe("structure");
    expect(parseConversationSkill("/structure 计算 RMSD")?.skill.id).toBe("structure");
    expect(parseConversationSkill("/molecule 计算 RMSD")?.skill.id).toBe("structure");
    expect(parseConversationSkill("/轨迹")?.skill.id).toBe("structure");

    // Terminal live execution tools & aliases
    const terminal = findConversationSkill("terminal")!;
    expect(terminal.tools).toEqual([
      "terminal_list_sessions",
      "terminal_open_session",
      "terminal_run_command",
      "terminal_read_output",
      "open_workspace",
    ]);
    expect(parseConversationSkill("/powershell")?.skill.id).toBe("terminal");
    expect(parseConversationSkill("/cmd")?.skill.id).toBe("terminal");
    expect(parseConversationSkill("/ssh")?.skill.id).toBe("terminal");
    expect(parseConversationSkill("/终端")?.skill.id).toBe("terminal");

    expect(parseConversationSkill("/MODEL 核对模型")?.topic).toBe("核对模型");
    expect(parseConversationSkill("/wave")?.skill.id).toBe("wavefunction");
    expect(parseConversationSkill("/uplc 生成二苯甲醇产率曲线")?.skill.id).toBe("spectrum");
    expect(parseConversationSkill("/色谱")?.skill.id).toBe("spectrum");
    expect(parseConversationSkill("/tlc 推荐洗脱剂")?.skill.id).toBe("separate");
    expect(parseConversationSkill("/doe 首轮实验")?.skill.id).toBe("design");
    expect(parseConversationSkill("/edbo 推荐下一轮")?.skill.id).toBe("optimization");
    expect(parseConversationSkill("/data-info")).toBeUndefined();
    expect(searchConversationSkills("网格").map((skill) => skill.id)).toContain("wavefunction");
    expect(searchConversationSkills("液相").map((skill) => skill.id)).toContain("spectrum");
    expect(searchConversationSkills("柱层析").map((skill) => skill.id)).toContain("separate");
    expect(searchConversationSkills("贝叶斯").map((skill) => skill.id)).toContain("optimization");
    expect(searchConversationSkills("sftp").map((skill) => skill.id)).toContain("terminal");
    expect(searchConversationSkills("分子").map((skill) => skill.id)).toContain("structure");
  });

  it("executes all 7 verified PaperSearch DeepSeek tools and navigates bidirectional Literature <-> Preview", async () => {
    const sampleRecord: UnifiedLiteratureRecord = {
      id: "rec-photo-1",
      doi: "10.1021/jacs.5c01234",
      title: "Photoreduction of Benzophenone via Ketyl Radical",
      authors: ["Alice Smith", "Bob Chen"],
      journal: "Journal of the American Chemical Society",
      year: 2025,
      abstract: "Quantitative study of benzophenone photoreduction in alcohol solvents.",
      sources: ["crossref", "openalex"],
      citationCount: 42,
      pdfPath: "D:\\papers\\jacs_2025.pdf",
      supplements: [
        {
          id: "si-1",
          label: "Supporting Information",
          filename: "ja5c01234_si_001.pdf",
          path: "D:\\papers\\ja5c01234_si_001.pdf",
          status: "saved",
        },
      ],
      downloadStatus: "downloaded",
      verified: {
        doiVerified: true,
        verifiedAt: "2026-12-09T10:00:00.000Z",
        verifiedSources: ["crossref"],
      },
      previewPaperId: "paper-preview-1",
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T10:00:00.000Z",
    };

    const literatureAPI = {
      search: vi.fn(async (req) => ({
        query: req.query,
        effectiveQuery: req.query,
        mode: req.mode ?? "keyword",
        sourcesRequested: ["crossref", "openalex"],
        sourcesUsed: ["crossref", "openalex"],
        sourceCounts: { crossref: 1, openalex: 1 },
        failedSources: [],
        errors: {},
        warnings: [],
        rawTotal: 2,
        deduplicatedTotal: 1,
        records: [sampleRecord],
        searchedAt: "2026-12-09T10:00:00.000Z",
      })),
      verifyDois: vi.fn(async (dois: string[]) => ({
        requested: dois,
        found: [sampleRecord],
        notFound: ["10.9999/fake.doi"],
        lookupFailed: [],
        verifiedAt: "2026-12-09T10:01:00.000Z",
      })),
      snippets: vi.fn(async (req) => ({
        query: req.query,
        total: 1,
        bodyCount: 1,
        abstractCount: 0,
        titleCount: 0,
        requiresApiKey: false,
        configured: true,
        message: "ok",
        items: [
          {
            id: "snip-1",
            contentKind: "body" as const,
            section: "Experimental Section",
            text: "Irradiation at 365 nm afforded benzhydrol in 92% yield.",
            paper: {
              paperId: "S2-123",
              doi: sampleRecord.doi,
              title: sampleRecord.title,
              authors: sampleRecord.authors,
              year: sampleRecord.year,
              journal: sampleRecord.journal,
            },
          },
        ],
      })),
      metrics: vi.fn(async () => ({
        configured: true,
        requiresKey: "EASYSCHOLAR_KEY" as const,
        queriedAt: "2026-12-09T10:02:00.000Z",
        dataSource: "EasyScholar (JCR / CAS)",
        dataYearNote: "2024 JCR / 2025 中科院升级版",
        message: "ok",
        rows: [
          {
            journal: "Journal of the American Chemical Society",
            status: "found" as const,
            impactFactor: "14.5",
            jcrQuartile: "Q1",
            casUpgraded: "1区 Top",
            citationCount: 42,
            dataSource: "EasyScholar",
            dataYearNote: "2024 JCR / 2025 CAS",
          },
        ],
      })),
      citations: vi.fn(async () => ({
        targetDoi: sampleRecord.doi,
        targetTitle: sampleRecord.title,
        queriedAt: "2026-12-09T10:03:00.000Z",
        citations: {
          target: sampleRecord.doi,
          relation: "citations" as const,
          provider: "openalex" as const,
          total: 1,
          notes: [],
          papers: [
            {
              paperId: "W999",
              doi: "10.1002/anie.202509999",
              title: "Automated Photochemical Continuous Flow",
              authors: ["Carol Wu"],
              year: 2026,
              citationCount: 5,
              referenceCount: 38,
              source: "openalex" as const,
            },
          ],
        },
      })),
      enqueueDownload: vi.fn(async () => [
        {
          taskId: "dl-1",
          recordId: sampleRecord.id,
          doi: sampleRecord.doi,
          title: sampleRecord.title,
          includeSupplements: true,
          useEntitledAccess: false,
          useSciHub: false,
          status: "queued" as const,
          stageLabel: "排队中",
          supplements: [],
          attempts: [],
          createdAt: "2026-12-09T10:04:00.000Z",
        },
      ]),
      openInPreview: vi.fn(async () => ({
        paperId: "paper-preview-1",
        record: sampleRecord,
        alreadyInPreview: false,
        importedSupplementPaperIds: ["paper-si-1"],
      })),
    } as unknown as LiteratureAPI;

    const signal = new AbortController().signal;
    const citations: ResearchPaperSearchResult[] = [];
    const onNavigate = vi.fn();
    const projects = [
      { id: "proj-1", name: "光化学项目", createdAt: 1, updatedAt: 1, paperFolderIDs: [] },
    ];

    // 1. paper_search_query defaults verifyDois to true and appends verified citation
    const searchOut = JSON.parse(
      await executeLiteratureAgentTool(
        call("paper_search_query", { query: "benzophenone photoreduction" }),
        { projectID: "proj-1", mode: "readOnly", literature: literatureAPI, citations, signal },
      ),
    );
    expect(literatureAPI.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: "benzophenone photoreduction", verifyDois: true }),
    );
    expect(searchOut.deduplicatedTotal).toBe(1);
    expect(searchOut.records[0].doiVerified).toBe(true);
    expect(citations).toHaveLength(1);

    // 2. paper_verify_doi distinguishes verified vs notFound DOIs
    const verifyOut = JSON.parse(
      await executeLiteratureAgentTool(
        call("paper_verify_doi", { dois: [sampleRecord.doi, "10.9999/fake.doi"] }),
        { projectID: "proj-1", mode: "readOnly", literature: literatureAPI, citations, signal },
      ),
    );
    expect(verifyOut.verifiedCount).toBe(1);
    expect(verifyOut.notFound).toEqual(["10.9999/fake.doi"]);

    // 3. paper_search_snippets
    const snippetOut = JSON.parse(
      await executeLiteratureAgentTool(
        call("paper_search_snippets", { query: "365 nm benzhydrol yield" }),
        { projectID: "proj-1", mode: "readOnly", literature: literatureAPI, citations, signal },
      ),
    );
    expect(snippetOut.bodyCount).toBe(1);
    expect(snippetOut.items[0].contentKind).toBe("body");

    // 4. paper_journal_metrics
    const metricsOut = JSON.parse(
      await executeLiteratureAgentTool(
        call("paper_journal_metrics", { journals: ["Journal of the American Chemical Society"] }),
        { projectID: "proj-1", mode: "readOnly", literature: literatureAPI, signal },
      ),
    );
    expect(metricsOut.rows[0]).toMatchObject({
      impactFactor: "14.5",
      jcrQuartile: "Q1",
      casUpgraded: "1区 Top",
    });

    // 5. paper_citations
    const citOut = JSON.parse(
      await executeLiteratureAgentTool(
        call("paper_citations", { doi: sampleRecord.doi, relation: "citations" }),
        { projectID: "proj-1", mode: "readOnly", literature: literatureAPI, signal },
      ),
    );
    expect(citOut.citations.total).toBe(1);

    // 6. paper_download blocks readOnly mode and succeeds in workspace mode
    await expect(
      executeLiteratureAgentTool(
        call("paper_download", { doi: sampleRecord.doi }),
        { projectID: "proj-1", mode: "readOnly", literature: literatureAPI, signal },
      ),
    ).rejects.toThrow("工作区内修改");

    const dlOut = JSON.parse(
      await executeLiteratureAgentTool(
        call("paper_download", { recordId: sampleRecord.id, includeSupplements: true }),
        { projectID: "proj-1", mode: "workspace", literature: literatureAPI, signal },
      ),
    );
    expect(dlOut.enqueuedCount).toBe(1);
    const accountAPI:typeof literatureAPI={
      ...literatureAPI,
      campusStatus:vi.fn(async()=>({
        phase:"signed-out" as const,profile:{portal:"https://school.example.edu/"},
        account:{usernameHint:"masked-test-user",profile:{portal:"https://school.example.edu/"},
          loginPage:"https://school.example.edu/login",enabled:true,submit:true}
      })),
    };
    const direct=await executeLiteratureAgentTool(call("paper_download",{doi:sampleRecord.doi}),
      {projectID:"proj-1",mode:"workspace",literature:accountAPI,signal});
    expect(accountAPI.enqueueDownload).toHaveBeenLastCalledWith(expect.objectContaining({
      projectID:"proj-1",useCampus:true,useEntitledAccess:true,useSciHub:false,
    }));
    expect(direct).not.toMatch(/masked-test-user|school\.example\.edu/);
    await executeLiteratureAgentTool(call("paper_download",{doi:sampleRecord.doi,useEntitledAccess:false}),
      {projectID:"proj-1",mode:"workspace",literature:accountAPI,signal});
    expect(accountAPI.enqueueDownload).toHaveBeenLastCalledWith(expect.objectContaining({useEntitledAccess:false}));
    expect(accountAPI.campusStatus).toHaveBeenCalledTimes(1);

    // 7. paper_open_in_preview & createResearchToolRunner integration
    const runner = createResearchToolRunner({
      conversation: {
        id: "conv-lit",
        projectID: "proj-1",
        title: "文献检索",
        createdAt: 1,
        updatedAt: 1,
        draft: "",
        mode: "workspace",
        messages: [],
      },
      question: "在 Preview 中打开这篇论文",
      currentOptions: {
        projects: { projects, create: vi.fn() },
        papers: [{ id: "paper-preview-1", title: sampleRecord.title } as never],
        onNavigate,
      },
      getCurrentProjects: () => projects,
      getConversation: () => undefined,
      persist: vi.fn(async () => undefined),
      api: { literature: literatureAPI } as unknown as IlluminateAPI,
      signal,
      sessionID: "sess-lit",
      citations,
      skill: findConversationSkill("literature"),
    });

    const previewOut = JSON.parse(
      await runner(call("paper_open_in_preview", { recordId: sampleRecord.id })),
    );
    expect(previewOut.paperId).toBe("paper-preview-1");
    expect(onNavigate).toHaveBeenCalledWith("library", "paper-preview-1", undefined, "proj-1");

    // Verify open_workspace supports both "literature" and "preview"
    await runner(call("open_workspace", { workspace: "literature" }));
    expect(onNavigate).toHaveBeenCalledWith("literature", undefined, undefined, "proj-1");

    await runner(call("open_workspace", { workspace: "preview", id: "paper-preview-1" }));
    expect(onNavigate).toHaveBeenCalledWith("library", "paper-preview-1", undefined, "proj-1");
  });

  it("preserves the user's question while selecting or switching skills", () => {
    const data = findConversationSkill("data")!;
    expect(skillDraft(data, "计算统计\n使用第二列")).toBe("/data 计算统计\n使用第二列");
    expect(skillDraft(data, "/re")).toBe("/data ");
    expect(skillDraft(data, "/model 导出摘要")).toBe("/data 导出摘要");
  });

  it("supports the open tool interface for cross-skill chaining while rejecting unregistered tools", () => {
    const dataSkill = findConversationSkill("data")!;
    const structureSkill = findConversationSkill("structure")!;
    const litSkill = findConversationSkill("literature")!;
    expect(researchToolSpecification(dataSkill.tools)).toContain("analyze_data");
    expect(researchToolSpecification(litSkill.tools)).toContain("paper_search_query");
    expect(OPEN_SKILL_TOOLS).toEqual(
      expect.arrayContaining([
        "public_paper_lookup",
        "lookup_paper_passages",
        "compute_kinetics_and_gibbs",
        "simulate_hrms_and_deconvolve",
        "compute_stoichiometry_and_green_metrics",
        "evaluate_electro_and_photocatalysis",
        "audit_literature_conflicts_and_si",
        "export_fair_rocrate_provenance",
        "paper_search_query",
        "paper_verify_doi",
        "paper_journal_metrics",
        "paper_open_in_preview",
        "analyze_data",
        "analyze_spectrum",
        "analyze_molecule",
        "plot_hplc_curve",
        "terminal_run_command",
        "get_project_local_folder",
        "citation_search",
        "open_workspace",
      ]),
    );

    expect(() => checkSkillToolAccess(dataSkill, call("analyze_spectrum", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("compute_kinetics_and_gibbs", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("simulate_hrms_and_deconvolve", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("compute_stoichiometry_and_green_metrics", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("evaluate_electro_and_photocatalysis", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("audit_literature_conflicts_and_si", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("export_fair_rocrate_provenance", {}))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("terminal_run_command", { command: "dir" }))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("inspect_asset", { namespace: "wavefunction" }))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("open_workspace", { workspace: "literature" }))).not.toThrow();
    expect(() => checkSkillToolAccess(dataSkill, call("open_workspace", { workspace: "preview" }))).not.toThrow();

    expect(() => checkSkillToolAccess(dataSkill, call("drawing_tool", {}))).toThrow("未注册的工具");
    expect(() => checkSkillToolAccess(dataSkill, call("inspect_asset", { namespace: "invented_ns" }))).toThrow("来源类型");
    expect(() => checkSkillToolAccess(dataSkill, call("open_workspace", { workspace: "invented_ws" }))).toThrow("工作区");

    expect(skillSourceMatches(dataSkill, { kind: "paper", title: "论文", sourceID: "p" })).toBe(false);
    expect(skillSourceMatches(structureSkill, { kind: "molecule", title: "结构", sourceID: "m1" })).toBe(true);
    expect(skillSourceMatches(findConversationSkill("preview")!, { kind: "paper", title: "论文", sourceID: "p" })).toBe(true);
  });

  it("opens a real reaction project with its typed source", () => {
    const resolve = (id: string) => resolveOpenWorkspaceTarget(
      call("open_workspace", { workspace: "reaction", id }), { id: "work", name: "项目" }, [], [],
      [{ id: "rx", name: "反应项目 A" }],
    );
    expect(resolve("rx")).toMatchObject({ workspace: "reaction", namespace: "reaction", context: { sourceID: "rx" } });
    expect(() => resolve("invented")).toThrow("找不到");
  });

  it("computes screening and optimization from the actual reaction workspace without saving either", async () => {
    const project = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
    const get = vi.fn(async () => project);
    const api = { get } as unknown as ReactionAPI;
    const conversation: ResearchConversation = {
      id: "chat", projectID: "product", title: "配置", createdAt: 1, updatedAt: 1, draft: "",
      mode: "readOnly", messages: [], context: { kind: "reaction", sourceID: project.id, title: project.name },
    };
    const signal = new AbortController().signal;
    const snapshot = JSON.stringify(project);
    const screened = await executeSkillAnalysisTool(call("screen_reaction_conditions", { design: "cartesian" }), conversation, api, signal);
    const ranked = await executeSkillAnalysisTool(call("rank_reaction_conditions", {
      count: 1, objectives: [{ metric: "yieldPct", direction: "maximize", weight: 1 }],
    }), conversation, api, signal);
    expect(JSON.parse(screened).generated).toBeGreaterThan(0);
    expect(JSON.parse(ranked).strategy).toBe("initial-exploration");
    expect(get).toHaveBeenNthCalledWith(1, project.id);
    expect(get).toHaveBeenNthCalledWith(2, project.id);
    expect(JSON.stringify(project)).toBe(snapshot);
  });

  it("computes a saved molecule distance and rejects the same id from another project", async () => {
    const store = new moleculeStorage.InMemoryMoleculeProjectStore();
    const text = "2\nfirst frame\nH 0 0 0\nH 1.5 0 0\n";
    await store.putProject({
      id: "molecule-skill", title: "Two atoms", filename: "fixture.xyz", createdAt: 1,
      source: new Blob([text]), dataset: parseMoleculeText(text, "xyz"), workspaceProjectID: "work",
    });
    const mock = vi.spyOn(moleculeStorage, "defaultMoleculeProjectStore").mockReturnValue(store);
    try {
      const record: ResearchConversation = {
        id: "chat", projectID: "work", title: "结构", createdAt: 1, updatedAt: 1, draft: "", mode: "readOnly", messages: [],
        context: { kind: "molecule", sourceID: "molecule-skill", title: "Two atoms" },
      };
      const signal = new AbortController().signal;
      const request = call("analyze_molecule", { mode: "cv", kind: "distance", atoms: [1, 2] });
      const result = await executeSkillAnalysisTool(request, record, undefined, signal);
      expect(JSON.parse(result).series.points[0].value).toBeCloseTo(1.5);
      await expect(executeSkillAnalysisTool(request, { ...record, projectID: "other" }, undefined, signal))
        .rejects.toThrow("不属于当前项目");
    } finally {
      mock.mockRestore();
    }
  });

  it("validates HPLC candidate files and converts File lists to bounded HplcUploads", async () => {
    expect(isHplcCandidateFileName("2025_autumn.rar")).toBe(true);
    expect(isHplcCandidateFileName("batch.ZIP")).toBe(true);
    expect(isHplcCandidateFileName("archive.7z")).toBe(true);
    expect(isHplcCandidateFileName("325B-A-1.pdf")).toBe(true);
    expect(isHplcCandidateFileName("光反应结果统计数据.xlsx")).toBe(true);
    expect(isHplcCandidateFileName("notes.docx")).toBe(false);
    expect(isHplcArchiveFileName("2025_autumn.rar")).toBe(true);
    expect(isHplcArchiveFileName("325B-A-1.pdf")).toBe(false);

    const sampleFile = new File([new Uint8Array([1, 2, 3, 4])], "325B-A-1.pdf", { type: "application/pdf" });
    const uploads = await filesToHplcUploads([sampleFile]);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].path).toBe("325B-A-1.pdf");
    expect([...uploads[0].bytes]).toEqual([1, 2, 3, 4]);
    await expect(filesToHplcUploads([])).rejects.toThrow("没有可读取的文件");
  });

  it("wires /hplc context, workspace navigation, batch tools, and curve generation", async () => {
    const hplcSkill = findConversationSkill("hplc")!;
    const terminalSkill = findConversationSkill("terminal")!;
    expect(contextKindTitle("hplc")).toBe("HPLC 批次");
    expect(workspaceForContext({ kind: "hplc", sourceID: "b1", title: "2025秋" })).toBe("hplc");
    expect(skillSourceMatches(hplcSkill, { kind: "hplc", sourceID: "b1", title: "2025秋" })).toBe(true);
    expect(researchToolSpecification(hplcSkill.tools)).toContain("plot_hplc_curve");
    expect(() => checkSkillToolAccess(hplcSkill, call("open_workspace", { workspace: "hplc" }))).not.toThrow();
    expect(() => checkSkillToolAccess(terminalSkill, call("open_workspace", { workspace: "terminal" }))).not.toThrow();

    expect(
      resolveOpenWorkspaceTarget(
        call("open_workspace", { workspace: "hplc", id: "batch-2025" }),
        { id: "work", name: "项目" },
        [],
        [],
        [],
        [{ id: "batch-2025", name: "2025秋季光反应" }],
      ),
    ).toMatchObject({
      workspace: "hplc",
      id: "batch-2025",
      namespace: "hplc",
      context: { kind: "hplc", sourceID: "batch-2025", title: "2025秋季光反应" },
    });
    expect(
      resolveOpenWorkspaceTarget(
        call("open_workspace", { workspace: "terminal" }),
        { id: "work", name: "项目" },
        [],
        [],
      ),
    ).toEqual({ workspace: "terminal" });

    const fixtureBatch: HplcBatch = {
      schema: 1,
      id: "batch-2025",
      name: "2025秋季光反应",
      createdAt: "2026-12-06T05:00:00.000Z",
      revision: 1,
      files: [
        { id: "f1", path: "325B-A-1.pdf", format: "external-standard", state: "parsed" },
        { id: "f2", path: "325B-A-2.pdf", format: "external-standard", state: "parsed" },
        { id: "f3", path: "329A-A-1.pdf", format: "external-standard", state: "parsed" },
      ],
      reports: [
        { id: "r1", fileID: "f1", path: "325B-A-1.pdf", format: "external-standard", sampleName: "325B-A-1", peaks: [], mismatched: false },
        { id: "r2", fileID: "f2", path: "325B-A-2.pdf", format: "external-standard", sampleName: "325B-A-2", peaks: [], mismatched: false },
        { id: "r3", fileID: "f3", path: "329A-A-1.pdf", format: "external-standard", sampleName: "329A-A-1", peaks: [], mismatched: false },
      ],
      curves: [
        { id: "c1", compound: "benzhydrol", source: "pdf", slope: 10792.75, intercept: -18.74, retentionMin: 2.001, points: [], method: "reported", review: "embedded" },
      ],
      references: [],
      config: {
        analytes: [
          { id: "a-hydrol", name: "二苯甲醇", role: "product", retentionMin: 2.001, molecularWeight: 184.23, productPerSubstrate: 1 },
          { id: "a-phenone", name: "二苯甲酮", role: "substrate", retentionMin: 2.982, molecularWeight: 182.22 },
          { id: "a-pinacole", name: "四苯基乙二醇", role: "product", retentionMin: 5.834, molecularWeight: 366.46, productPerSubstrate: 0.5 },
        ],
        toleranceMin: 0.1,
        minCorrelation: 0.99,
        reaction: { initialMassMg: 36.4, initialMmol: 0.2, volumeMl: 2, dilutionFactor: 100 },
        groupRules: [],
        reviews: {},
      },
      importWarnings: [],
      analysis: {
        warnings: [],
        results: [
          {
            id: "r1", fileID: "f1", path: "325B-A-1.pdf", sample: "325B-A-1", group: "325B-A", excluded: false,
            remainingPct: 18.5, conversionPct: 81.5,
            measurements: [
              { analyteID: "a-hydrol", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.042, massMg: 8.4, yieldPct: 22.8 },
              { analyteID: "a-phenone", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.034, massMg: 6.8 },
              { analyteID: "a-pinacole", compound: "四苯基乙二醇", role: "product", state: "matched", concentrationMgMl: 0.105, massMg: 21.0, yieldPct: 57.3 },
            ],
          },
          {
            id: "r2", fileID: "f2", path: "325B-A-2.pdf", sample: "325B-A-2", group: "325B-A", excluded: false,
            remainingPct: 14.0, conversionPct: 86.0,
            measurements: [
              { analyteID: "a-hydrol", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.049, massMg: 9.8, yieldPct: 26.6 },
              { analyteID: "a-phenone", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.025, massMg: 5.0 },
              { analyteID: "a-pinacole", compound: "四苯基乙二醇", role: "product", state: "matched", concentrationMgMl: 0.108, massMg: 21.6, yieldPct: 58.9 },
            ],
          },
          {
            id: "r3", fileID: "f3", path: "329A-A-1.pdf", sample: "329A-A-1", group: "329A-A", excluded: false,
            remainingPct: 8.0, conversionPct: 92.0,
            measurements: [
              { analyteID: "a-hydrol", compound: "二苯甲醇", role: "product", state: "matched", concentrationMgMl: 0.062, massMg: 12.4, yieldPct: 33.7 },
              { analyteID: "a-phenone", compound: "二苯甲酮", role: "substrate", state: "matched", concentrationMgMl: 0.015, massMg: 3.0 },
              { analyteID: "a-pinacole", compound: "四苯基乙二醇", role: "product", state: "matched", concentrationMgMl: 0.102, massMg: 20.4, yieldPct: 55.7 },
            ],
          },
        ],
      },
      audit: [],
    };

    const hplcAPI = {
      list: vi.fn(async () => [{ id: fixtureBatch.id, name: fixtureBatch.name, createdAt: fixtureBatch.createdAt, samples: 3, files: 3 }]),
      get: vi.fn(async () => fixtureBatch),
      drop: vi.fn(async () => fixtureBatch),
    } as unknown as HplcAPI;

    const signal = new AbortController().signal;
    const conversation: ResearchConversation = {
      id: "chat-hplc", projectID: "work", title: "HPLC 分析", createdAt: 1, updatedAt: 1, draft: "",
      mode: "workspace", messages: [], context: { kind: "hplc", sourceID: fixtureBatch.id, title: fixtureBatch.name, namespace: "hplc" },
    };

    const boundText = await inspectBoundContext(
      conversation,
      [{ id: "work", name: "光催化项目", createdAt: 1, updatedAt: 1, paperFolderIDs: [] }],
      [],
      { hplc: hplcAPI } as never,
      signal,
    );
    expect(boundText).toContain("2025秋季光反应");
    expect(boundText).toContain("325B-A-1");

    const listed = await executeSkillAnalysisTool(call("list_hplc_batches", {}), conversation, undefined, signal, { hplcAPI });
    expect(JSON.parse(listed).count).toBe(1);

    const readBatch = await executeSkillAnalysisTool(call("read_hplc_batch", { group: "325B" }), conversation, undefined, signal, { hplcAPI });
    expect(readBatch).toContain("325B-A-1");

    const plotted = await executeSkillAnalysisTool(
      call("plot_hplc_curve", { prompt: "生成二苯甲醇的产率随着各个pdf编号的曲线" }),
      conversation,
      undefined,
      signal,
      { hplcAPI },
    );
    const receipt = extractHplcBatchReceipt("plot_hplc_curve", plotted);
    expect(receipt).toBeDefined();
    expect(receipt?.batchID).toBe("batch-2025");
    expect(receipt?.sampleCount).toBe(3);
    expect(receipt?.quantifiedCount).toBe(3);
    expect(receipt?.spec?.xAxis).toBe("file");
    expect(receipt?.spec?.series[0]?.metric).toBe("yieldPct");

    const droppedOutcome = await importAndAnalyzeHplcUploads({
      uploads: [{ path: "2025_autumn.rar", bytes: new Uint8Array([82, 97, 114, 33]) }],
      prompt: "对比二苯甲醇和四苯基乙二醇产率随样品编号变化曲线",
      hplcAPI,
      signal,
    });
    expect(hplcAPI.drop).toHaveBeenCalledTimes(1);
    expect(droppedOutcome.batchResult.batchID).toBe("batch-2025");
    expect(droppedOutcome.batchResult.spec?.series.length).toBeGreaterThanOrEqual(2);
    expect(droppedOutcome.markdown).toContain("2025秋季光反应");
  });

  it("executes unified /experiment, /design, /separate, /optimization tools and L3 workspace navigation via createResearchToolRunner", async () => {
    const signal = new AbortController().signal;
    const onNavigate = vi.fn();
    const projects = [
      { id: "proj-exp", name: "催化合成项目", createdAt: 1, updatedAt: 1, paperFolderIDs: [] },
    ];
    const runner = createResearchToolRunner({
      conversation: {
        id: "conv-exp",
        projectID: "proj-exp",
        title: "HMF 选择性氧化",
        createdAt: 1,
        updatedAt: 1,
        draft: "",
        mode: "workspace",
        messages: [],
      },
      question: "帮我规划 HMF 到 DFF 选择性氧化",
      currentOptions: {
        projects: { projects, create: vi.fn() },
        papers: [],
        onNavigate,
      },
      getCurrentProjects: () => projects,
      getConversation: () => undefined,
      persist: vi.fn(async () => undefined),
      api: {} as unknown as IlluminateAPI,
      signal,
      sessionID: "sess-exp",
      citations: [],
      skill: findConversationSkill("experiment"),
    });

    const planOut = JSON.parse(
      await runner(call("experiment_plan_workflow", { goal: "设计首轮 DoE 矩阵并推荐柱层析纯化洗脱剂" })),
    );
    expect(planOut.selectedAgents).toEqual(["design", "separate", "result_synthesis"]);

    const designOut = JSON.parse(
      await runner(
        call("design_generate_plan", {
          objectiveText: "HMF 选择性氧化首轮实验 温度 70-110°C 时间 2-6h",
          method: "latin_hypercube",
          sampleCount: 6,
          experimentId: "exp-chat-1",
        }),
      ),
    );
    expect(designOut.design.rows.length).toBeGreaterThanOrEqual(6);

    const sepOut = JSON.parse(
      await runner(
        call("separate_plan_purification", {
          title: "DFF 粗品柱层析",
          crudeMassMg: 160,
          experimentId: "exp-chat-1",
        }),
      ),
    );
    expect(sepOut.separation.eluentRecommendations.length).toBeGreaterThanOrEqual(1);

    const optOut = JSON.parse(
      await runner(
        call("optimization_recommend_next", {
          title: "DFF 首轮优化",
          batchSize: 2,
          experimentId: "exp-chat-1",
        }),
      ),
    );
    expect(optOut.campaign.recommendations.length).toBe(2);

    await runner(call("open_workspace", { workspace: "experiment" }));
    expect(onNavigate).toHaveBeenCalledWith("experiment", undefined, undefined, "proj-exp");

    await runner(call("open_workspace", { workspace: "design" }));
    expect(onNavigate).toHaveBeenCalledWith("experiment", undefined, undefined, "proj-exp");

    await runner(call("open_workspace", { workspace: "spectrum" }));
    expect(onNavigate).toHaveBeenCalledWith("spectroscopy", undefined, undefined, "proj-exp");
  });

  it("executes public_paper_lookup via /lookup skill with public OA snippets, citations, and graceful offline handling", async () => {
    const signal = new AbortController().signal;
    const projects = [
      { id: "proj-lookup", name: "HMF 氧化", createdAt: 1, updatedAt: 1, paperFolderIDs: [] },
    ];
    const citations: ResearchPaperSearchResult[] = [];
    const publicLookupSpy = vi.fn(async () => ({
      query: "HMF selective oxidation DFF",
      executedQueries: [
        "HMF DFF selective oxidation catalyst",
        "HMF DFF selective oxidation reaction mechanism",
      ],
      sourcesQueried: ["openalex", "crossref", "europepmc", "arxiv", "semanticscholar"] as const,
      items: [
        {
          id: "doi:10.1021/acscatal.4c01111",
          title: "Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2",
          authors: ["Alice Smith", "Bob Chen"],
          year: 2024,
          journal: "ACS Catalysis",
          doi: "10.1021/acscatal.4c01111",
          pmcid: "PMC10998877",
          isOpenAccess: true,
          citationCount: 38,
          abstract: "Aerobic oxidation of HMF delivered 96.4% DFF selectivity at 90 °C.",
          fullTextSnippets: [
            {
              section: "Experimental Section",
              text: "Reaction in toluene at 90 °C under 1 atm O2 for 4 h afforded 94.8% yield of DFF.",
              source: "europepmc-xml" as const,
            },
          ],
          matchedSources: ["openalex", "crossref", "europepmc"] as const,
          matchedQueries: ["HMF DFF selective oxidation catalyst"],
          relevanceScore: 88.5,
        },
      ],
      traces: [
        {
          source: "openalex" as const,
          query: "HMF DFF selective oxidation catalyst",
          status: "ok" as const,
          count: 5,
          durationMs: 120,
        },
      ],
      totalRawHits: 5,
      deduplicatedCount: 1,
      openAccessCount: 1,
      durationMs: 140,
    }));

    const lookupSkill = findConversationSkill("lookup")!;
    const runner = createResearchToolRunner({
      conversation: {
        id: "conv-lookup",
        projectID: "proj-lookup",
        title: "论文查阅",
        createdAt: 1,
        updatedAt: 1,
        draft: "",
        mode: "readOnly",
        messages: [],
      },
      question: "查阅 HMF 选择性氧化制备 DFF",
      currentOptions: {
        projects: { projects, create: vi.fn() },
        papers: [],
        onNavigate: vi.fn(),
      },
      getCurrentProjects: () => projects,
      getConversation: () => undefined,
      persist: vi.fn(async () => undefined),
      api: { literature: { publicLookup: publicLookupSpy } } as unknown as IlluminateAPI,
      signal,
      sessionID: "sess-lookup",
      citations,
      skill: lookupSkill,
    });

    const out = JSON.parse(
      await runner(
        call("public_paper_lookup", {
          query: "HMF selective oxidation DFF",
          openAccessOnly: true,
          limit: 8,
          citationStyle: "gbt7714",
        }),
      ),
    );
    expect(publicLookupSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "HMF selective oxidation DFF",
        openAccessOnly: true,
        limit: 8,
      }),
    );
    expect(out.deduplicatedCount).toBe(1);
    expect(out.openAccessCount).toBe(1);
    expect(out.papers[0].doi).toBe("10.1021/acscatal.4c01111");
    expect(out.papers[0].fullTextSnippets[0].source).toBe("europepmc-xml");
    expect(out.citations[0].citation).toContain("DOI:10.1021/acscatal.4c01111");
    expect(citations).toHaveLength(1);

    // Graceful offline handling when api.literature is {}
    const offlineRunner = createResearchToolRunner({
      conversation: {
        id: "conv-lookup-offline",
        projectID: "proj-lookup",
        title: "离线查阅",
        createdAt: 1,
        updatedAt: 1,
        draft: "",
        mode: "readOnly",
        messages: [],
      },
      question: "查阅 HMF",
      currentOptions: {
        projects: { projects, create: vi.fn() },
        papers: [],
        onNavigate: vi.fn(),
      },
      getCurrentProjects: () => projects,
      getConversation: () => undefined,
      persist: vi.fn(async () => undefined),
      api: { literature: {} } as unknown as IlluminateAPI,
      signal,
      sessionID: "sess-lookup-offline",
      citations: [],
      skill: lookupSkill,
    });
    const offlineOut = JSON.parse(
      await offlineRunner(call("public_paper_lookup", { query: "HMF 选择性氧化" })),
    );
    expect(offlineOut.offlineFallback).toBe(true);
    expect(offlineOut.papers).toEqual([]);
  });
});
