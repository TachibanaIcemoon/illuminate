import { describe, expect, it, vi } from "vitest";
import type { IlluminateAPI, ResearchPaperSearchResult } from "../../shared/ipc";
import type {
  PublicBibliographyVerifyRequest,
  PublicBibliographyVerifyResponse,
  PublicPaperLookupRequest,
  PublicPaperLookupResponse,
} from "../../shared/literature/publicLookupTypes";
import { parseToolCall } from "../ai/researchToolCalls";
import { RESEARCH_TOOL_SPECIFICATION } from "../research/context";
import {
  OPEN_SKILL_TOOLS,
  canonicalWorkspace,
  checkSkillToolAccess,
  conversationSkills,
  findConversationSkill,
  isLocalSkillInvocation,
  parseConversationSkill,
  searchConversationSkills,
  skillDraft,
} from "../research/conversationSkills";
import {
  LITERATURE_AGENT_TOOL_DEFINITIONS,
  LITERATURE_AGENT_TOOL_NAMES,
} from "../research/literatureAgentTools";
import { createResearchToolRunner } from "../research/researchToolRunner";
import type {
  ResearchConversation,
  ResearchToolCall,
} from "../research/types";

const makeCall = (
  tool: string,
  args: Record<string, unknown> = {},
): ResearchToolCall =>
  parseToolCall(
    JSON.stringify({
      action: "tool",
      tool,
      arguments: args,
    }),
  )!;

describe("Paper Lookup v0.31 open-skill 7-source public tools & /lookup alias bridge", () => {
  const project = {
    id: "proj-lookup-ai",
    name: "HMF 催化氧化课题",
    createdAt: 1,
    updatedAt: 1,
    paperFolderIDs: ["folder-cat"],
  };

  it("1. exposes public_paper_lookup & verify_bibliography_citations across OPEN_SKILL_TOOLS and RESEARCH_TOOL_SPECIFICATION while keeping conversationSkills visible IDs untouched", () => {
    expect(conversationSkills).toHaveLength(21);
    expect(
      conversationSkills.some(
        (skill) =>
          (skill.id as string) === "lookup" || skill.command === "/lookup",
      ),
    ).toBe(false);

    const expectedTools = [
      "public_paper_lookup",
      "verify_bibliography_citations",
    ] as const;

    for (const tool of expectedTools) {
      expect(LITERATURE_AGENT_TOOL_NAMES).toContain(tool);
      expect(LITERATURE_AGENT_TOOL_DEFINITIONS[tool]).toMatch(/^\{/);
      expect(OPEN_SKILL_TOOLS).toContain(tool);
      expect(RESEARCH_TOOL_SPECIFICATION).toContain(`${tool} {`);

      for (const skillId of [
        "literature",
        "lookup",
        "preview",
        "project",
        "experiment",
        "design",
        "draw",
        "spectrum",
        "optimization",
      ]) {
        const skill = findConversationSkill(skillId)!;
        expect(skill).toBeDefined();
        expect(() => checkSkillToolAccess(skill, makeCall(tool, {}))).not.toThrow();
      }
    }
  });

  it("2. resolves hidden /lookup slash command, workspace alias, and Chinese lookup aliases cleanly to Literature (defaultSubpage: 'lookup')", () => {
    expect(canonicalWorkspace("lookup")).toBe("literature");

    const lookupSkill = findConversationSkill("lookup")!;
    expect(lookupSkill).toMatchObject({
      id: "literature",
      command: "/lookup",
      workspace: "literature",
      defaultSubpage: "lookup",
    });
    expect(lookupSkill.tools).toEqual(
      expect.arrayContaining([
        "public_paper_lookup",
        "verify_bibliography_citations",
      ]),
    );

    const bareInvocation = parseConversationSkill("/lookup")!;
    expect(bareInvocation).toMatchObject({
      topic: "",
      skill: {
        id: "literature",
        command: "/lookup",
        workspace: "literature",
        defaultSubpage: "lookup",
      },
    });
    expect(isLocalSkillInvocation(bareInvocation)).toBe(true);

    const promptInvocation = parseConversationSkill("/lookup HMF 选择性氧化")!;
    expect(promptInvocation).toMatchObject({
      topic: "HMF 选择性氧化",
      skill: {
        id: "literature",
        command: "/lookup",
        workspace: "literature",
        defaultSubpage: "lookup",
      },
    });
    expect(isLocalSkillInvocation(promptInvocation)).toBe(false);
    expect(skillDraft(lookupSkill, "HMF 选择性氧化")).toBe(
      "/lookup HMF 选择性氧化",
    );

    const chineseOpen = parseConversationSkill("请帮我打开论文查阅台")!;
    expect(chineseOpen.skill).toMatchObject({
      id: "literature",
      workspace: "literature",
      defaultSubpage: "lookup",
    });
    expect(isLocalSkillInvocation(chineseOpen)).toBe(true);

    for (const alias of [
      "论文查阅",
      "论文查阅台",
      "七源查阅",
      "公开学术检索",
      "引文打假",
    ]) {
      expect(searchConversationSkills(alias).map((s) => s.id)).toContain(
        "literature",
      );
      expect(findConversationSkill(alias)).toMatchObject({
        id: "literature",
        workspace: "literature",
        defaultSubpage: "lookup",
      });
    }

    expect(() =>
      checkSkillToolAccess(
        findConversationSkill("project")!,
        makeCall("open_workspace", { workspace: "lookup" }),
      ),
    ).not.toThrow();
  });

  it("3. public_paper_lookup queries 7 zero-key public academic sources, appends non-retracted citations, and surfaces OA channels, JATS snippets, retraction alerts, and source traces", async () => {
    const citations: ResearchPaperSearchResult[] = [];
    const publicLookupMock = vi.fn(
      async (req: PublicPaperLookupRequest): Promise<PublicPaperLookupResponse> => ({
        query: req.query,
        executedQueries: [req.query, ...(req.expandedQueries ?? [])],
        sourcesQueried: [
          "openalex",
          "crossref",
          "europepmc",
          "pubmed",
          "arxiv",
          "semanticscholar",
          "dblp",
        ],
        items: [
          {
            id: "doi:10.1021/acscatal.5c00101",
            title: "Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2",
            authors: ["Lin Zhang", "Mei Wang"],
            year: 2025,
            journal: "ACS Catalysis",
            doi: "10.1021/acscatal.5c00101",
            pmcid: "PMC11223344",
            isOpenAccess: true,
            accessTier: "oa_direct_pdf",
            oaChannelLabel: "Europe PMC OA PDF",
            openAccessPdfUrl:
              "https://europepmc.org/articles/PMC11223344?pdf=render",
            citationCount: 28,
            abstract:
              "Aerobic oxidation of HMF afforded DFF in 94.5% isolated yield.",
            fullTextSnippets: [
              {
                section: "Experimental",
                text: "Ru/CeO2 (2 mol%) in toluene at 110 °C under 1 atm O2 for 6 h.",
                source: "europepmc-xml",
              },
            ],
            matchedSources: ["openalex", "crossref", "europepmc"],
            matchedQueries: [req.query],
            relevanceScore: 96,
          },
          {
            id: "doi:10.9999/retracted.2022.01",
            title: "Retracted Claim of Room-Temperature Catalyst-Free HMF Oxidation",
            authors: ["Fake Author"],
            year: 2022,
            journal: "Suspect Letters",
            doi: "10.9999/retracted.2022.01",
            isOpenAccess: false,
            accessTier: "subscription_restricted",
            isRetracted: true,
            editorialAlerts: [
              {
                kind: "retracted",
                label: "Crossref 标记已撤稿",
                source: "crossref",
              },
            ],
            fullTextSnippets: [],
            matchedSources: ["crossref"],
            matchedQueries: [req.query],
            relevanceScore: 41,
          },
        ],
        traces: [
          {
            source: "openalex",
            query: req.query,
            status: "ok",
            count: 1,
            durationMs: 38,
          },
          {
            source: "crossref",
            query: req.query,
            status: "ok",
            count: 2,
            durationMs: 52,
          },
          {
            source: "europepmc",
            query: req.query,
            status: "ok",
            count: 1,
            durationMs: 64,
          },
        ],
        totalRawHits: 4,
        deduplicatedCount: 2,
        openAccessCount: 1,
        retractedOrAlertCount: 1,
        durationMs: 71,
      }),
    );

    const conversation: ResearchConversation = {
      id: "conv-public-lookup",
      projectID: project.id,
      title: "HMF 七源文献查阅",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
    };

    const runner = createResearchToolRunner({
      conversation,
      question: "查阅 HMF 选择性氧化为 DFF 的最新公开文献",
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [],
        onNavigate: vi.fn(),
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(async () => undefined),
      api: {
        literature: { publicLookup: publicLookupMock },
      } as unknown as IlluminateAPI,
      signal: new AbortController().signal,
      sessionID: "sess-public-lookup",
      citations,
      skill: findConversationSkill("lookup"),
    });

    const out = JSON.parse(
      await runner(
        makeCall("public_paper_lookup", {
          query: "HMF 选择性氧化 DFF",
          queries: ["5-hydroxymethylfurfural selective oxidation 2,5-diformylfuran"],
          maxResults: 12,
          yearFrom: 2020,
          yearTo: 2026,
          openAccessOnly: false,
        }),
      ),
    );

    expect(publicLookupMock).toHaveBeenCalledWith({
      query: "HMF 选择性氧化 DFF",
      expandedQueries: [
        "5-hydroxymethylfurfural selective oxidation 2,5-diformylfuran",
      ],
      limit: 12,
      yearFrom: 2020,
      yearTo: 2026,
      openAccessOnly: false,
    });
    expect(out.deduplicatedCount).toBe(2);
    expect(out.openAccessCount).toBe(1);
    expect(out.retractedOrAlertCount).toBe(1);
    expect(out.oaChannels).toHaveLength(1);
    expect(out.oaChannels[0]).toMatchObject({
      doi: "10.1021/acscatal.5c00101",
      accessTier: "oa_direct_pdf",
      oaChannelLabel: "Europe PMC OA PDF",
    });
    expect(out.editorialAlerts).toHaveLength(1);
    expect(out.editorialAlerts[0]).toMatchObject({
      doi: "10.9999/retracted.2022.01",
      isRetracted: true,
    });
    expect(out.records[0].fullTextSnippets[0].source).toBe("europepmc-xml");
    expect(out.traces).toHaveLength(3);

    // Only the verified non-retracted paper is appended to citations!
    expect(citations).toHaveLength(1);
    expect(citations[0].paperId).toBe("10.1021/acscatal.5c00101");
  });

  it("4. verify_bibliography_citations cross-verifies BibTeX/plain citations, flags hallucinated & retracted references, and never adds hallucinated DOIs to citations", async () => {
    const citations: ResearchPaperSearchResult[] = [];
    const publicVerifyMock = vi.fn(
      async (
        req: PublicBibliographyVerifyRequest,
      ): Promise<PublicBibliographyVerifyResponse> => ({
        totalCount: 3,
        verifiedCount: 1,
        mismatchCount: 1,
        notFoundCount: 1,
        retractedCount: 0,
        openAccessCount: 1,
        durationMs: 49,
        results: [
          {
            index: 0,
            candidate: {
              rawText: req.rawInput?.split("\n")[0] ?? "10.1021/acscatal.5c00101",
              parsedDoi: "10.1021/acscatal.5c00101",
              parsedTitle:
                "Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2",
            },
            verdict: "verified",
            verdictLabel: "已通过 Crossref + OpenAlex 交叉核验",
            issues: [],
            matchedPaper: {
              id: "doi:10.1021/acscatal.5c00101",
              title: "Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2",
              authors: ["Lin Zhang", "Mei Wang"],
              year: 2025,
              journal: "ACS Catalysis",
              doi: "10.1021/acscatal.5c00101",
              isOpenAccess: true,
              fullTextSnippets: [],
              matchedSources: ["crossref", "openalex"],
              matchedQueries: [],
              relevanceScore: 100,
            },
          },
          {
            index: 1,
            candidate: {
              rawText: "10.1021/jacs.0c99999",
              parsedDoi: "10.1021/jacs.0c99999",
              parsedTitle: "Hallucinated Quantum Photocatalysis Paper",
            },
            verdict: "metadata_mismatch",
            verdictLabel: "标题与注册 DOI 元数据严重不符（疑似拼凑幻觉）",
            issues: ["声称标题与官方注册标题相似度仅 8%。"],
          },
          {
            index: 2,
            candidate: {
              rawText: "10.9999/nonexistent.hallucination.2026",
              parsedDoi: "10.9999/nonexistent.hallucination.2026",
            },
            verdict: "unverified_not_found",
            verdictLabel: "未在公开权威数据库找到记录（高度疑似幻觉）",
            issues: ["Crossref / OpenAlex / PubMed 均无此 DOI 注册记录。"],
          },
        ],
      }),
    );

    const conversation: ResearchConversation = {
      id: "conv-verify-bib",
      projectID: project.id,
      title: "参考文献打假核验",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
    };

    const runner = createResearchToolRunner({
      conversation,
      question: "核验这三篇参考文献是否存在 AI 幻觉或张冠李戴",
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [],
        onNavigate: vi.fn(),
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(async () => undefined),
      api: {
        literature: { publicVerifyBibliography: publicVerifyMock },
      } as unknown as IlluminateAPI,
      signal: new AbortController().signal,
      sessionID: "sess-verify-bib",
      citations,
      skill: findConversationSkill("literature"),
    });

    const out = JSON.parse(
      await runner(
        makeCall("verify_bibliography_citations", {
          rawText:
            "@article{zhang2025, title={Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2}, doi={10.1021/acscatal.5c00101}, year={2025}}",
          entries: [
            "Hallucinated Quantum Photocatalysis Paper. doi:10.1021/jacs.0c99999",
            "10.9999/nonexistent.hallucination.2026",
          ],
        }),
      ),
    );

    expect(publicVerifyMock).toHaveBeenCalledTimes(1);
    expect(out.totalCount).toBe(3);
    expect(out.verifiedCount).toBe(1);
    expect(out.mismatchCount).toBe(1);
    expect(out.notFoundCount).toBe(1);
    expect(out.hallucinatedOrSuspectCount).toBe(2);
    expect(out.results.map((r: { verdict: string }) => r.verdict)).toEqual([
      "verified",
      "metadata_mismatch",
      "unverified_not_found",
    ]);

    // Hallucinated / mismatched references must NEVER pollute conversation citations
    expect(citations).toHaveLength(1);
    expect(citations[0].paperId).toBe("10.1021/acscatal.5c00101");

    await expect(
      runner(makeCall("verify_bibliography_citations", {})),
    ).rejects.toThrow(/rawText 或 entries/);
  });
});
