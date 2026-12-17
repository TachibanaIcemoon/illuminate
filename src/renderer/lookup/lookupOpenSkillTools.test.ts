import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IlluminateAPI, ResearchPaperSearchResult } from "../../shared/ipc";
import { consumeLiteratureDrawHandoff } from "../../shared/literature/pdfTableOcsr";
import { consumeLiteratureSpectrumHandoff } from "../../shared/literature/siSpectrumFingerprints";
import { consumeLiteratureBenchmarkHandoff } from "../../shared/literature/sotaBenchmarkDiagnosis";
import type { Paper } from "../../shared/models";
import { parseToolCall } from "../ai/researchToolCalls";
import {
  RESEARCH_TOOL_SPECIFICATION,
  researchToolTitle,
} from "../research/context";
import {
  OPEN_SKILL_TOOLS,
  checkSkillToolAccess,
  findConversationSkill,
} from "../research/conversationSkills";
import { OPEN_NATURAL_LANGUAGE_TOOL_SPEC } from "../research/openSkillCatalog";
import { createResearchToolRunner } from "../research/researchToolRunner";
import type {
  ResearchConversation,
  ResearchToolCall,
} from "../research/types";
import {
  clearPaperLookupCache,
  seedPaperPagesCache,
} from "./paperLookupEngine";
import { clearProjectWatchStore } from "./topicWatchStore";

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

function createFixturePaper(overrides: Partial<Paper> = {}): Paper {
  return {
    id: overrides.id ?? "paper-hmf-1",
    filename: overrides.filename ?? "hmf_oxidation.pdf",
    title:
      overrides.title ??
      "Selective Aerobic Oxidation of HMF to DFF over Ru/CeO2",
    pageCount: overrides.pageCount ?? 6,
    addedAt: 1000,
    lastPage: 1,
    isFavorite: false,
    bookmarks: [],
    messages: [],
    notes: overrides.notes ?? "",
    reports: {},
    doi: overrides.doi ?? "10.1021/acscatal.5c00101",
    folderID: overrides.folderID ?? "folder-cat",
    ...overrides,
  };
}

describe("Paper Lookup open-skill natural-language AI tools bridge", () => {
  const project = {
    id: "proj-lookup-ai",
    name: "HMF 催化氧化课题",
    createdAt: 1,
    updatedAt: 1,
    paperFolderIDs: ["folder-cat"],
  };

  beforeEach(() => {
    clearPaperLookupCache();
    clearProjectWatchStore(project.id);
    consumeLiteratureDrawHandoff();
    consumeLiteratureSpectrumHandoff();
    consumeLiteratureBenchmarkHandoff();
  });

  afterEach(() => {
    clearPaperLookupCache();
    clearProjectWatchStore(project.id);
  });

  it("exposes all 4 lookup cross-module tools in OPEN_SKILL_TOOLS, Chinese titles, and natural-language catalog", () => {
    const expectedTools = [
      "lookup_extract_table_and_smiles",
      "lookup_extract_si_fingerprints",
      "lookup_watch_digest",
      "lookup_diagnose_sota_benchmark",
    ] as const;

    for (const tool of expectedTools) {
      expect(OPEN_SKILL_TOOLS).toContain(tool);
      expect(researchToolTitle(tool)).not.toBe(tool);
      expect(RESEARCH_TOOL_SPECIFICATION).toContain(`${tool} {`);
      expect(OPEN_NATURAL_LANGUAGE_TOOL_SPEC).toContain(tool);

      for (const skillId of [
        "lookup",
        "preview",
        "project",
        "draw",
        "spectrum",
        "optimization",
      ]) {
        const skill = findConversationSkill(skillId)!;
        expect(() => checkSkillToolAccess(skill, makeCall(tool, {}))).not.toThrow();
      }
    }
  });

  it("1. lookup_extract_table_and_smiles reconstructs tables, recognizes SMILES from direct text or cached local paper pages, and triggers /draw handoff", async () => {
    const onNavigate = vi.fn();
    const localPaper = createFixturePaper();
    seedPaperPagesCache(localPaper, [
      {
        pageNumber: 3,
        text: [
          "Table 1. Catalytic oxidation of HMF to DFF in different solvents",
          "| Entry | Substrate | Product | Solvent | Temp (°C) | Time (h) | Yield (%) |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          "| 1 | HMF | DFF | Toluene | 110 | 6 | 94.5 |",
          "| 2 | HMF | DFF | DMSO | 100 | 8 | 88.2 |",
        ].join("\n"),
      },
    ]);

    const conversation: ResearchConversation = {
      id: "conv-ocsr",
      projectID: project.id,
      title: "新对话",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
    };

    // A. Empty workspace with no papers and no text -> grounded helpful message, never fabricates SMILES
    const emptyRunner = createResearchToolRunner({
      conversation,
      question: "提取表格和化学结构",
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [],
        onNavigate,
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(async () => undefined),
      api: { literature: {} } as unknown as IlluminateAPI,
      signal: new AbortController().signal,
      sessionID: "sess-empty-ocsr",
      citations: [],
    });

    const emptyResult = JSON.parse(
      await emptyRunner(makeCall("lookup_extract_table_and_smiles", {})),
    );
    expect(emptyResult.hasInput).toBe(false);
    expect(emptyResult.tableCount).toBe(0);
    expect(emptyResult.chemicalCount).toBe(0);
    expect(emptyResult.recognizedChemicals).toEqual([]);
    expect(emptyResult.message).toContain("未提供");

    // A2. Direct `text` extraction (tab-aligned table + IUPAC / dictionary chemical entities)
    const directOut = JSON.parse(
      await emptyRunner(
        makeCall("lookup_extract_table_and_smiles", {
          text: [
            "Table S1. Solvent screening for HMF oxidation to FDCA",
            "Entry\tSubstrate\tProduct\tSolvent\tTemp\tYield (%)",
            "1\tHMF\tFDCA\twater\t90 °C\t91.4%",
            "2\t4-methoxybenzaldehyde\tDFF\tMeCN\t80 °C\t85.0%",
          ].join("\n"),
        }),
      ),
    );
    expect(directOut.tableCount).toBe(1);
    expect(directOut.tables[0].reactionEntries).toHaveLength(2);
    expect(
      directOut.recognizedChemicals.some(
        (c: { canonicalName: string; smiles: string }) =>
          c.canonicalName.includes("FDCA") &&
          c.smiles === "OC(=O)C1=CC=C(C(=O)O)O1",
      ),
    ).toBe(true);

    // B. Local paper cached pages extraction + handoffToDraw: true
    const paperRunner = createResearchToolRunner({
      conversation,
      question: "提取本地论文中的反应筛选表并推送 SMILES 到 Draw",
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [localPaper],
        onNavigate,
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(async () => undefined),
      api: { literature: {} } as unknown as IlluminateAPI,
      signal: new AbortController().signal,
      sessionID: "sess-paper-ocsr",
      citations: [],
    });

    const extracted = JSON.parse(
      await paperRunner(
        makeCall("lookup_extract_table_and_smiles", {
          paperId: localPaper.id,
          handoffToDraw: true,
        }),
      ),
    );
    expect(extracted.tableCount).toBe(1);
    expect(extracted.tables[0].headers).toEqual([
      "Entry",
      "Substrate",
      "Product",
      "Solvent",
      "Temp (°C)",
      "Time (h)",
      "Yield (%)",
    ]);
    expect(extracted.tables[0].csvText).toContain("HMF");
    expect(extracted.tables[0].reactionEntries[0]).toMatchObject({
      yieldPercent: 94.5,
      temperatureC: 110,
      timeHours: 6,
    });
    expect(
      extracted.recognizedChemicals.some(
        (c: { smiles: string; role: string }) =>
          c.smiles === "O=CC1=CC=C(C=O)O1" && c.role === "product",
      ),
    ).toBe(true);
    expect(extracted.handoffTriggered).toBe(true);

    const drawHandoff = consumeLiteratureDrawHandoff();
    expect(drawHandoff).toBeDefined();
    expect(drawHandoff?.smiles).toBe("O=CC1=CC=C(C=O)O1");
    expect(onNavigate).toHaveBeenCalledWith(
      "drawing",
      undefined,
      undefined,
      project.id,
    );
  });

  it("2. lookup_extract_si_fingerprints extracts 1H/13C NMR, HRMS, IR, HPLC tR fingerprints, matches measuredPeaks, and triggers /spectrum handoff", async () => {
    const onNavigate = vi.fn();
    const conversation: ResearchConversation = {
      id: "conv-si",
      projectID: project.id,
      title: "新对话",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
    };

    const runner = createResearchToolRunner({
      conversation,
      question: "提取 SI 核磁与色谱表征指纹并比对实测峰",
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [],
        onNavigate,
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(async () => undefined),
      api: { literature: {} } as unknown as IlluminateAPI,
      signal: new AbortController().signal,
      sessionID: "sess-si",
      citations: [],
    });

    const siText = [
      "2,5-Diformylfuran (DFF)",
      "1H NMR (400 MHz, CDCl3): δ 9.86 (s, 2H), 7.33 (s, 2H).",
      "13C NMR (100 MHz, CDCl3): δ 179.2, 154.1, 119.3.",
      "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236.",
      "IR (ATR): 1678, 1518, 1274 cm-1.",
      "HPLC (C18 column, MeCN/H2O, UV 284 nm): tR = 4.62 min.",
    ].join("\n");

    const result = JSON.parse(
      await runner(
        makeCall("lookup_extract_si_fingerprints", {
          text: siText,
          measuredPeaks: [
            { position: 9.85, unit: "ppm", label: "CHO" },
            { position: 7.34, unit: "ppm", label: "furan-H" },
          ],
          handoffToSpectrum: true,
        }),
      ),
    );

    expect(result.fingerprintCount).toBe(1);
    const fp = result.fingerprints[0];
    expect(fp.compoundName).toContain("2,5-Diformylfuran");
    expect(fp.h1Nmr.shifts).toHaveLength(2);
    expect(fp.c13Nmr.shiftsPpm).toEqual([179.2, 154.1, 119.3]);
    expect(fp.hrms.calcMz).toBeCloseTo(125.0233, 4);
    expect(fp.irCm1).toEqual([1678, 1518, 1274]);
    expect(fp.hplcRetention.retentionTimeMin).toBeCloseTo(4.62, 2);

    expect(result.matchReports).toHaveLength(1);
    expect(result.matchReports[0].verdict).toBe("high_match");
    expect(result.matchReports[0].matchedCount).toBe(2);
    expect(result.handoffTriggered).toBe(true);

    const spectrumHandoff = consumeLiteratureSpectrumHandoff();
    expect(spectrumHandoff).toBeDefined();
    expect(spectrumHandoff?.projectId).toBe(project.id);
    expect(spectrumHandoff?.fingerprints).toHaveLength(1);
    expect(onNavigate).toHaveBeenCalledWith(
      "spectroscopy",
      undefined,
      undefined,
      project.id,
    );
  });

  it("3. lookup_watch_digest lists on empty args, subscribes topic/author/journal watches, and runs incremental digest check", async () => {
    const citations: ResearchPaperSearchResult[] = [];
    const publicLookupMock = vi.fn(async (req: { query: string }) => ({
      query: req.query,
      executedQueries: [req.query],
      sourcesQueried: ["openalex", "crossref"] as const,
      items: [
        {
          id: "doi:10.1021/acscatal.6c00999",
          title: "Single-Atom Fe-N-C Catalyzed Aerobic Oxidation of HMF to DFF in Water",
          authors: ["Lin Zhang", "Mei Wang"],
          year: 2026,
          journal: "ACS Catalysis",
          doi: "10.1021/acscatal.6c00999",
          isOpenAccess: true,
          matchedSources: ["openalex", "crossref"] as const,
          matchedQueries: [req.query],
          relevanceScore: 95,
        },
      ],
      traces: [],
      totalRawHits: 1,
      deduplicatedCount: 1,
      openAccessCount: 1,
      durationMs: 42,
    }));

    const conversation: ResearchConversation = {
      id: "conv-watch",
      projectID: project.id,
      title: "新对话",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
    };

    const runner = createResearchToolRunner({
      conversation,
      question: "管理课题文献追踪与周报",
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
      sessionID: "sess-watch",
      citations,
    });

    // Default empty args -> list
    const initialList = JSON.parse(
      await runner(makeCall("lookup_watch_digest", {})),
    );
    expect(initialList.action).toBe("list");
    expect(initialList.subscriptionCount).toBe(0);
    expect(initialList.latestDigest).toBeNull();

    // Subscribe topic & ORCID author
    const subTopic = JSON.parse(
      await runner(
        makeCall("lookup_watch_digest", {
          action: "subscribe",
          kind: "topic",
          query: "HMF selective oxidation DFF",
          label: "HMF 氧化追踪",
        }),
      ),
    );
    expect(subTopic.action).toBe("subscribe");
    expect(subTopic.subscription.label).toBe("HMF 氧化追踪");
    expect(subTopic.subscriptionCount).toBe(1);

    const subAuthor = JSON.parse(
      await runner(
        makeCall("lookup_watch_digest", {
          action: "subscribe",
          kind: "author",
          query: "0000-0002-1825-0097",
          label: "通讯作者追踪",
        }),
      ),
    );
    expect(subAuthor.subscription.kind).toBe("author");
    expect(subAuthor.subscriptionCount).toBe(2);

    // Run incremental digest check
    const runOut = JSON.parse(
      await runner(makeCall("lookup_watch_digest", { action: "run" })),
    );
    expect(runOut.action).toBe("run");
    expect(runOut.totalSubscriptionsChecked).toBe(2);
    expect(runOut.totalNewCount).toBe(2);
    expect(runOut.digest.digestMarkdown).toContain(
      "《项目课题追踪新文献简报》",
    );
    expect(runOut.digest.digestMarkdown).toContain("10.1021/acscatal.6c00999");
    expect(citations).toHaveLength(1);

    // Subsequent list reflects latestDigest & unread counts
    const afterList = JSON.parse(
      await runner(makeCall("lookup_watch_digest", { action: "list" })),
    );
    expect(afterList.subscriptionCount).toBe(2);
    expect(afterList.totalUnreadNewCount).toBe(2);
    expect(afterList.latestDigest.totalNewCount).toBe(2);
  });

  it("4. lookup_diagnose_sota_benchmark diagnoses measured vs literature SOTA, reads unified project snapshot, drafts Discussion paragraph, and triggers /optimization handoff", async () => {
    const onNavigate = vi.fn();
    const loadProjectSnapshot = vi.fn(async () => ({
      schemaVersion: 2,
      projectId: project.id,
      tasks: [],
      experiments: [],
      designs: [],
      spectrumResults: [],
      separations: [],
      campaigns: [
        {
          campaignId: "camp-hmf-1",
          title: "HMF 氧化 BO 第 1 轮",
          observations: [
            {
              observationId: "obs-1",
              runId: "RUN-A1",
              factorValues: {
                temperature: 80,
                time: 4,
                solvent: "water",
                catalyst: "Fe-N-C",
              },
              objectiveValues: {
                yield: 96.2,
                selectivity: 98.5,
              },
            },
          ],
        },
      ],
      updatedAt: "2026-12-16T10:00:00.000Z",
    }));

    const conversation: ResearchConversation = {
      id: "conv-sota",
      projectID: project.id,
      title: "新对话",
      createdAt: 1,
      updatedAt: 1,
      draft: "",
      mode: "readOnly",
      messages: [],
    };

    const runner = createResearchToolRunner({
      conversation,
      question: "对比本项目实测结果与文献 SOTA 基准并推送至条件优化",
      currentOptions: {
        projects: { projects: [project], create: vi.fn() },
        papers: [],
        onNavigate,
      },
      getCurrentProjects: () => [project],
      getConversation: () => conversation,
      persist: vi.fn(async () => undefined),
      api: {
        literature: {},
        unifiedSkills: { loadProjectSnapshot },
      } as unknown as IlluminateAPI,
      signal: new AbortController().signal,
      sessionID: "sess-sota",
      citations: [],
    });

    const sotaOut = JSON.parse(
      await runner(
        makeCall("lookup_diagnose_sota_benchmark", {
          text: "Aerobic oxidation of HMF over Ru/CeO2 in toluene at 110 °C for 6 h afforded 94.5% yield of DFF.",
          measuredYieldPercent: 88,
          measuredTemperatureC: 80,
          measuredTimeHours: 4,
          measuredSolvent: "water",
          measuredCatalyst: "Fe-N-C",
          handoffToOptimization: true,
        }),
      ),
    );

    expect(loadProjectSnapshot).toHaveBeenCalledWith(project.id);
    expect(sotaOut.literatureBestYield).toBeCloseTo(94.5, 2);
    // Snapshot has RUN-A1 at 96.2% yield (> explicit 88%), so best measured is 96.2% (+1.7% vs 94.5% SOTA)
    expect(sotaOut.measuredBestYield).toBeCloseTo(96.2, 2);
    expect(sotaOut.status).toBe("surpassed_sota");
    expect(sotaOut.yieldDeltaPercent).toBeCloseTo(1.7, 2);
    expect(sotaOut.diagnosticInsights.length).toBeGreaterThanOrEqual(3);
    expect(sotaOut.discussionDraftParagraph).toContain("96.2%");
    expect(sotaOut.discussionDraftParagraph).toContain("94.5%");
    expect(sotaOut.handoffTriggered).toBe(true);

    const benchHandoff = consumeLiteratureBenchmarkHandoff();
    expect(benchHandoff).toBeDefined();
    expect(benchHandoff?.projectId).toBe(project.id);
    expect(benchHandoff?.sotaPoints).toHaveLength(1);
    expect(benchHandoff?.sotaPoints[0]?.yieldPercent).toBeCloseTo(94.5, 2);
    expect(onNavigate).toHaveBeenCalledWith(
      "experiment",
      undefined,
      undefined,
      project.id,
    );
  });
});
