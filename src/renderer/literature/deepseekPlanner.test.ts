import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setBlindReviewState } from "../../shared/anonymize";
import {
  LITERATURE_TAB_IDS,
  type UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import {
  LITERATURE_NAV_EVENT,
  LiteratureWorkspace,
  buildDeterministicFallbackPlan,
  normalizeLiteratureDoi,
  planLiteratureQueryWithDeepSeek,
  summarizeRealLiteratureWithDeepSeek,
  validateSummaryDoisAgainstRecords,
} from "./index";

function makeRecord(overrides: Partial<UnifiedLiteratureRecord>): UnifiedLiteratureRecord {
  return {
    id: overrides.id ?? "rec-1",
    doi: overrides.doi ?? "10.1038/s41586-023-06792-0",
    title:
      overrides.title ??
      "Autonomous chemical research with large language models",
    authors: overrides.authors ?? ["Daniil A. Boiko", "Robert MacKnight", "Gabe Gomes"],
    journal: overrides.journal ?? "Nature",
    year: overrides.year ?? 2023,
    abstract:
      overrides.abstract ??
      "Large language models combined with automated laboratory tools plan and execute organic synthesis.",
    sources: overrides.sources ?? ["crossref", "openalex"],
    citationCount: overrides.citationCount ?? 412,
    supplements: overrides.supplements ?? [],
    downloadStatus: overrides.downloadStatus ?? "none",
    verified: overrides.verified ?? {
      doiVerified: true,
      verifiedSources: ["crossref"],
    },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("deepseekPlanner zero-hallucination literature planning & validation", () => {
  it("normalizes DOIs across URLs, prefixes, case, and balanced parentheses", () => {
    expect(normalizeLiteratureDoi("https://doi.org/10.1038/S41586-023-06792-0.")).toBe(
      "10.1038/s41586-023-06792-0",
    );
    expect(normalizeLiteratureDoi("DOI: 10.1016/S0140-6736(20)30183-5)")).toBe(
      "10.1016/s0140-6736(20)30183-5",
    );
    expect(
      normalizeLiteratureDoi(
        "10.1002/(SICI)1521-3773(19990802)38:15<2156::AID-ANIE2156>3.0.CO;2-1",
      ),
    ).toBe("10.1002/(sici)1521-3773(19990802)38:15<2156::aid-anie2156>3.0.co;2-1");
    expect(normalizeLiteratureDoi("not-a-doi")).toBe("");
  });

  it("translates Chinese natural-language query via DeepSeek JSON mode and filters invalid sources/hallucinated DOIs", async () => {
    const generate = vi.fn().mockResolvedValue(
      JSON.stringify({
        effectiveQuery:
          "large language model OR Bayesian optimization automated organic synthesis 10.9999/fake-injected-doi",
        year: "2022-",
        suggestedSources: ["openalex", "crossref", "semantic_scholar", "unknown_fake_db"],
        sortBy: "citations",
        snippetQuery: "automated synthesis Bayesian optimization reaction conditions",
        rationale: "拆解为大语言模型或贝叶斯优化在自动化有机合成中的2022年以来高被引检索式。",
      }),
    );

    const plan = await planLiteratureQueryWithDeepSeek(
      { generate, cancel: vi.fn() },
      "找 2022 年以来用大语言模型或贝叶斯优化做自动化有机合成的高被引论文",
    );

    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][4]).toBe("json");
    expect(plan.usedFallback).toBe(false);
    expect(plan.year).toBe("2022-");
    expect(plan.sortBy).toBe("citations");
    expect(plan.suggestedSources).toEqual(["openalex", "crossref", "semantic_scholar"]);
    expect(plan.effectiveQuery).not.toContain("10.9999/fake-injected-doi");
    expect(plan.effectiveQuery).toContain("Bayesian optimization");
    expect(plan.snippetQuery).toContain("Bayesian optimization");
  });

  it("preserves a real DOI in effectiveQuery when the user explicitly enters that DOI", async () => {
    const generate = vi.fn().mockResolvedValue(
      JSON.stringify({
        effectiveQuery: "10.1038/s41586-023-06792-0",
        suggestedSources: ["crossref", "openalex"],
        sortBy: "relevance",
        rationale: "精确检索用户输入的 DOI。",
      }),
    );

    const plan = await planLiteratureQueryWithDeepSeek(
      { generate, cancel: vi.fn() },
      "请核验并查找 10.1038/s41586-023-06792-0 这篇论文",
    );

    expect(plan.effectiveQuery).toBe("10.1038/s41586-023-06792-0");
  });

  it("falls back deterministically when offline, without AI key, or on malformed AI JSON", async () => {
    const offlinePlan = await planLiteratureQueryWithDeepSeek(
      undefined,
      "找 2022 年以来用大语言模型或贝叶斯优化做自动化有机合成的高被引论文",
    );
    expect(offlinePlan.usedFallback).toBe(true);
    expect(offlinePlan.year).toBe("2022-");
    expect(offlinePlan.sortBy).toBe("citations");
    expect(offlinePlan.effectiveQuery).toContain("large language model");
    expect(offlinePlan.effectiveQuery).toContain("Bayesian optimization");
    expect(offlinePlan.effectiveQuery).toContain("automated organic synthesis");

    const brokenAiPlan = await planLiteratureQueryWithDeepSeek(
      {
        generate: vi.fn().mockRejectedValue(new Error("API key missing")),
        cancel: vi.fn(),
      },
      "光催化反应母液定容配液与防挥发处理方法 2020-2025",
    );
    expect(brokenAiPlan.usedFallback).toBe(true);
    expect(brokenAiPlan.year).toBe("2020-2025");
    expect(brokenAiPlan.snippetQuery).toBeDefined();

    const cnkiPlan = buildDeterministicFallbackPlan("检索知网近3年光催化博士论文");
    expect(cnkiPlan.suggestedSources).toEqual(["cnki"]);
  });

  it("strips any fabricated DOIs while keeping verified DOIs intact in validateSummaryDoisAgainstRecords", () => {
    const records: UnifiedLiteratureRecord[] = [
      makeRecord({ id: "r1", doi: "10.1038/s41586-023-06792-0" }),
      makeRecord({
        id: "r2",
        doi: "10.1016/S0140-6736(20)30183-5",
        title: "Clinical characteristics paper",
      }),
    ];

    const rawSummary = [
      "- 文献 [1] (https://doi.org/10.1038/S41586-023-06792-0) 构建了自动化有机合成智能体。",
      "- 文献 [2] (DOI: 10.1016/S0140-6736(20)30183-5) 提供了对比数据。",
      "- 模型幻觉引用了不存在的 10.1126/science.hallucinated2025 与 https://doi.org/10.1021/jacs.9c99999。",
    ].join("\n");

    const result = validateSummaryDoisAgainstRecords(rawSummary, records);

    expect(result.hasHallucinatedDois).toBe(true);
    expect(result.validDois).toEqual([
      "10.1038/s41586-023-06792-0",
      "10.1016/s0140-6736(20)30183-5",
    ]);
    expect(result.strippedDois).toEqual([
      "10.1126/science.hallucinated2025",
      "10.1021/jacs.9c99999",
    ]);
    expect(result.sanitizedText).toContain("https://doi.org/10.1038/S41586-023-06792-0)");
    expect(result.sanitizedText).toContain("DOI: 10.1016/S0140-6736(20)30183-5)");
    expect(result.sanitizedText).not.toContain("10.1126/science.hallucinated2025");
    expect(result.sanitizedText).not.toContain("10.1021/jacs.9c99999");
    expect(result.sanitizedText).toContain("[已拦截未核验DOI]");
  });

  it("passes only numbered real records [1]..[N] to DeepSeek synthesis and intercepts hallucinated DOIs", async () => {
    const records: UnifiedLiteratureRecord[] = [
      makeRecord({
        id: "r1",
        doi: "10.1038/s41586-023-06792-0",
        title: "Autonomous chemical research with large language models",
        year: 2023,
      }),
      makeRecord({
        id: "r2",
        doi: "10.1038/s41586-021-03213-y",
        title: "Bayesian reaction optimization as a tool for chemical synthesis",
        year: 2021,
      }),
    ];

    const generate = vi.fn().mockImplementation(async (_sys: string, messages: Array<{ content: string }>) => {
      const parsedPayload = JSON.parse(messages[0].content) as {
        verifiedRecords: Array<{ ref: string; doi: string }>;
      };
      expect(parsedPayload.verifiedRecords).toHaveLength(2);
      expect(parsedPayload.verifiedRecords[0].ref).toBe("[1]");
      expect(parsedPayload.verifiedRecords[1].ref).toBe("[2]");
      return "综合 [1] (10.1038/s41586-023-06792-0) 与 [2] (10.1038/s41586-021-03213-y)，并伪造一篇 10.1000/fake.doi.123。";
    });

    const synthesis = await summarizeRealLiteratureWithDeepSeek(
      { generate, cancel: vi.fn() },
      "总结自动化合成与贝叶斯优化进展",
      records,
    );

    expect(synthesis.usedFallback).toBe(false);
    expect(synthesis.recordCount).toBe(2);
    expect(synthesis.validDois).toEqual([
      "10.1038/s41586-023-06792-0",
      "10.1038/s41586-021-03213-y",
    ]);
    expect(synthesis.strippedDois).toEqual(["10.1000/fake.doi.123"]);
    expect(synthesis.hasHallucinatedDois).toBe(true);
    expect(synthesis.summaryMarkdown).not.toContain("10.1000/fake.doi.123");
    expect(synthesis.summaryMarkdown).toContain("[已拦截未核验DOI]");
  });

  it("refuses to call AI or fabricate records when realRecords is empty", async () => {
    const generate = vi.fn();
    const emptySynthesis = await summarizeRealLiteratureWithDeepSeek(
      { generate, cancel: vi.fn() },
      "任意问题",
      [],
    );
    expect(generate).not.toHaveBeenCalled();
    expect(emptySynthesis.recordCount).toBe(0);
    expect(emptySynthesis.summaryMarkdown).toContain("检索结果为空");
  });

  describe("LiteratureWorkspace native UI & blind-review compliance across all 7 tabs", () => {
    afterEach(() => {
      setBlindReviewState({ enabled: false, customTerms: [] });
    });

    it("exports LITERATURE_NAV_EVENT and renders all 6 sub-features + Settings cleanly", () => {
      expect(LITERATURE_NAV_EVENT).toBe("illuminate:literature-navigate");

      for (const tabId of LITERATURE_TAB_IDS) {
        const html = renderToStaticMarkup(
          createElement(LiteratureWorkspace, {
            papers: [],
            folders: [{ id: "f1", name: "光催化课题" }],
            activeTab: tabId,
            onOpenInPreview: vi.fn(),
          }),
        );
        expect(html).toContain("data-testid=\"literature-workspace\"");
        expect(html).toContain("Search");
        expect(html).toContain("Full Text");
        expect(html).toContain("Metrics");
        expect(html).toContain("Citations");
        expect(html).toContain("Downloads");
        expect(html).toContain("Zotero");
        expect(html).toContain("Settings");
      }
    });

    it("scrubs university names in Downloads & Settings when blind-review mode is enabled", () => {
      setBlindReviewState({ enabled: true, customTerms: [] });

      const downloadsHtml = renderToStaticMarkup(
        createElement(LiteratureWorkspace, {
          destination:{projectID:"qa",projectName:"复旦大学光谱分析"},
          papers: [],
          folders: [],
          activeTab: "downloads",
          onOpenInPreview: vi.fn(),
        }),
      );
      expect(downloadsHtml).not.toContain("复旦大学");
      expect(downloadsHtml).toContain("[匿名高校]");

      const settingsHtml = renderToStaticMarkup(
        createElement(LiteratureWorkspace, {
          papers: [],
          folders: [],
          activeTab: "settings",
          onOpenInPreview: vi.fn(),
        }),
      );
      expect(settingsHtml).not.toContain("复旦大学");
      expect(settingsHtml).toContain("[匿名高校]");
    });
  });
});
