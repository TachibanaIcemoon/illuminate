import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  anonymizeText,
  setBlindReviewState,
} from "../../shared/anonymize";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  DEMO_CO2RR_ELECTROCATALYSIS_PAPERS,
  DEMO_HMF_SAC_CATALYSIS_PAPERS,
  LookupBibliometricsBurstPanel,
  buildBibliometricsMarkdownReport,
  buildBradfordZonesSvg,
  buildKleinbergBurstTimelineSvg,
  buildLotkaProductivitySvg,
  buildZipfRankFrequencySvg,
  computeLookupBibliometricsBundle,
  extractPaperKeywords,
  publicLookupPaperToBibliometricInput,
  type LookupBibliometricPaperInput,
} from "./LookupBibliometricsBurstPanel";

function decodeAllSvgDataUris(html: string): string {
  const matches =
    html.match(/data:image\/svg\+xml;charset=utf-8,([^"]+)/g) ?? [];
  return matches
    .map((uri) =>
      decodeURIComponent(
        uri.replace("data:image/svg+xml;charset=utf-8,", ""),
      ),
    )
    .join("\n");
}

describe("LookupBibliometricsBurstPanel — SSR, Bibliometric Laws & Kleinberg Burst Timelines", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. falls back to built-in catalytic literature demo dataset when papers is omitted or empty, rendering all 4 SVG data-URI charts with zero <kbd> tags", () => {
    const htmlUndefined = renderToStaticMarkup(
      createElement(LookupBibliometricsBurstPanel, {}),
    );
    const htmlEmpty = renderToStaticMarkup(
      createElement(LookupBibliometricsBurstPanel, { papers: [] }),
    );

    for (const html of [htmlUndefined, htmlEmpty]) {
      expect(html).toContain('data-testid="lookup-bibliometrics-burst-panel"');
      expect(html).toContain(
        'data-testid="bibliometrics-demo-fallback-badge"',
      );
      expect(html).toContain("催化文献示范集自动回退");

      // All 4 bibliometric & burst sub-sections rendered
      expect(html).toContain('data-testid="bibliometrics-bradford-section"');
      expect(html).toContain('data-testid="bibliometrics-lotka-section"');
      expect(html).toContain('data-testid="bibliometrics-zipf-section"');
      expect(html).toContain('data-testid="bibliometrics-kleinberg-section"');
      expect(html).toContain('data-testid="bibliometrics-coupling-summary"');

      // All 4 visualizations rendered safely via <img src="data:image/svg+xml;charset=utf-8,...">
      expect(html).toContain('data-testid="bibliometrics-bradford-svg-img"');
      expect(html).toContain('data-testid="bibliometrics-lotka-svg-img"');
      expect(html).toContain('data-testid="bibliometrics-zipf-svg-img"');
      expect(html).toContain('data-testid="bibliometrics-kleinberg-svg-img"');
      const dataUriImgs =
        html.match(/src="data:image\/svg\+xml;charset=utf-8,/g) ?? [];
      expect(dataUriImgs).toHaveLength(4);

      // Strict UI rule: NEVER render <kbd> elements anywhere
      expect(html.toLowerCase()).not.toContain("<kbd");
    }
  });

  it("2. partitions journals into Bradford Core / Middle (Zone-2) / Peripheral (Zone-3) zones and computes accurate multipliers & Brookes R²", () => {
    const bundle = computeLookupBibliometricsBundle(
      DEMO_HMF_SAC_CATALYSIS_PAPERS,
    );

    expect(bundle.paperCount).toBe(24);
    expect(bundle.bradford.totalArticles).toBe(24);
    expect(bundle.bradford.totalJournals).toBe(14);

    // Textbook 2 : 4 : 8 journal scattering yielding 8 : 8 : 8 articles per zone
    expect(bundle.bradford.core.journalCount).toBe(2);
    expect(bundle.bradford.core.articleCount).toBe(8);
    expect(bundle.bradford.zone2.journalCount).toBe(4);
    expect(bundle.bradford.zone2.articleCount).toBe(8);
    expect(bundle.bradford.zone3.journalCount).toBe(8);
    expect(bundle.bradford.zone3.articleCount).toBe(8);

    expect(bundle.bradford.bradfordMultiplier).toBeCloseTo(2.0, 5);
    expect(bundle.bradford.geometricMultiplier).toBeCloseTo(2.0, 5);
    expect(bundle.bradford.brookesLogRankR2).toBeGreaterThan(0.95);
    expect(bundle.bradford.rankedJournals[0]?.journal).toBe("ACS Catalysis");
    expect(bundle.bradford.rankedJournals[0]?.zone).toBe("core");

    const svg = buildBradfordZonesSvg(bundle.bradford);
    expect(svg).toContain("<svg");
    expect(svg).toContain("ACS Catalysis");
    expect(svg).toContain("k = 2.00");
  });

  it("3. fits Lotka author productivity power-law exponent n, deduplicates per-paper repeated author names, and ranks top authors", () => {
    const bundle = computeLookupBibliometricsBundle(
      DEMO_HMF_SAC_CATALYSIS_PAPERS,
    );

    expect(bundle.lotka.totalAuthors).toBeGreaterThan(20);
    expect(bundle.lotka.exponentN).toBeGreaterThan(1.7);
    expect(bundle.lotka.exponentN).toBeLessThan(2.3);
    expect(bundle.lotka.r2).toBeGreaterThan(0.95);
    expect(bundle.lotka.ksMaxDeviation).toBeLessThanOrEqual(
      bundle.lotka.ksCritical05,
    );

    expect(bundle.topAuthors[0]?.author).toBe("Avelino Corma");
    expect(bundle.topAuthors[0]?.paperCount).toBe(5);
    expect(bundle.topAuthors[0]?.firstYear).toBe(2019);
    expect(bundle.topAuthors[0]?.lastYear).toBe(2025);

    // Duplicate author listed twice on the same paper must only count once for that paper
    const dupCheck = computeLookupBibliometricsBundle([
      {
        title: "Paper One",
        authors: ["Dr. Alice", "dr. alice", "Dr. Bob"],
        year: 2024,
      },
      {
        title: "Paper Two",
        authors: ["Dr. Alice"],
        year: 2025,
      },
    ]);
    const alice = dupCheck.topAuthors.find((a) => a.author === "Dr. Alice");
    expect(alice?.paperCount).toBe(2);

    const lotkaSvg = buildLotkaProductivitySvg(bundle.lotka);
    expect(lotkaSvg).toContain("Lotka 作者科学生产率幂律");
  });

  it("4. computes Zipf keyword rank-frequency regression and extracts clean scientific tokens directly from PublicLookupPaperItem inputs without keywords", () => {
    const publicItems: PublicLookupPaperItem[] = [
      {
        id: "oa-1",
        title:
          "Photocatalytic HMF Oxidation to DFF over Single-Atom CuOx/CeO2",
        authors: ["M. Beller", "A. Corma"],
        year: 2024,
        journal: "ACS Catalysis",
        doi: "10.1021/acscatal.4c00111",
        isOpenAccess: true,
        fullTextSnippets: [],
        matchedSources: ["openalex"],
        matchedQueries: ["HMF selective oxidation", "CuOx/CeO2"],
        referencedOpenAlexIds: ["W1001", "W1002"],
        relevanceScore: 0.95,
      },
      {
        id: "oa-2",
        title:
          "Electrocatalytic HMF Oxidation Coupled with Hydrogen Evolution on CuOx/CeO2",
        authors: ["S. S. Stahl"],
        year: 2025,
        journal: "Green Chemistry",
        doi: "10.1039/d5gc00111a",
        isOpenAccess: true,
        fullTextSnippets: [],
        matchedSources: ["crossref"],
        matchedQueries: ["HMF selective oxidation"],
        referencedOpenAlexIds: ["W1001", "W1003"],
        relevanceScore: 0.91,
      },
    ];

    const converted = publicItems.map(publicLookupPaperToBibliometricInput);
    const extracted0 = extractPaperKeywords(converted[0]!);
    expect(extracted0).toContain("HMF");
    expect(extracted0).toContain("CuOx/CeO2");
    expect(extracted0.map((t) => t.toLowerCase())).not.toContain("over");
    expect(extracted0.map((t) => t.toLowerCase())).not.toContain("with");

    // PublicLookupPaperItem[] is also directly accepted by LookupBibliometricsBurstPanel props
    const html = renderToStaticMarkup(
      createElement(LookupBibliometricsBurstPanel, {
        papers: publicItems,
      }),
    );

    expect(html).not.toContain(
      'data-testid="bibliometrics-demo-fallback-badge"',
    );
    expect(html).toContain("当前检索文献集 (2 篇)");
    expect(html).toContain("CuOx/CeO2");
    expect(html).toContain("ACS Catalysis");

    const demoBundle = computeLookupBibliometricsBundle(
      DEMO_HMF_SAC_CATALYSIS_PAPERS,
    );
    expect(demoBundle.zipf.totalDistinctTerms).toBeGreaterThan(12);
    expect(demoBundle.zipf.exponentAlpha).toBeGreaterThan(0.5);
    expect(demoBundle.zipf.rankedTerms[0]?.rank).toBe(1);
    expect(demoBundle.zipf.hapaxCount).toBeGreaterThan(0);

    const zipfSvg = buildZipfRankFrequencySvg(demoBundle.zipf);
    expect(zipfSvg).toContain("Zipf 词频-秩回归");
  });

  it("5. detects chronological Kleinberg 2-state Viterbi topic bursts across 2019-2026 and handles missing/invalid years safely", () => {
    const bundle = computeLookupBibliometricsBundle(
      DEMO_HMF_SAC_CATALYSIS_PAPERS,
      {
        kleinberg: { s: 2.0, gamma: 1.0 },
      },
    );

    expect(bundle.minYear).toBe(2019);
    expect(bundle.maxYear).toBe(2026);
    expect(bundle.bursts.length).toBeGreaterThanOrEqual(3);

    const burstByTerm = new Map(bundle.bursts.map((b) => [b.term, b]));
    const hmfBurst = burstByTerm.get("hmf oxidation");
    const sacBurst = burstByTerm.get("single-atom catalyst");
    const mlpBurst = burstByTerm.get("machine learning potential");

    expect(hmfBurst).toBeDefined();
    expect(hmfBurst?.startYear).toBe(2019);
    expect(hmfBurst?.endYear).toBe(2021);

    expect(sacBurst).toBeDefined();
    expect(sacBurst?.startYear).toBe(2022);
    expect(sacBurst?.endYear).toBe(2024);

    expect(mlpBurst).toBeDefined();
    expect(mlpBurst?.startYear).toBe(2025);
    expect(mlpBurst?.endYear).toBe(2026);

    // Guard against NaN / non-integer / missing years & out-of-range s parameter
    const noisyPapers: LookupBibliometricPaperInput[] = [
      { title: "No Year Paper", keywords: ["operando xas"] },
      { title: "NaN Year Paper", year: Number.NaN, keywords: ["operando xas"] },
      { title: "Float Year Paper", year: 2024.5, keywords: ["operando xas"] },
      { title: "Valid 2024", year: 2024, keywords: ["operando xas"] },
      { title: "Valid 2025", year: 2025, keywords: ["operando xas", "operando xas"] },
    ];
    const safeBundle = computeLookupBibliometricsBundle(noisyPapers, {
      kleinberg: { s: 0.5, gamma: -2 },
    });
    expect(safeBundle.papersWithYearCount).toBe(2);

    const burstSvg = buildKleinbergBurstTimelineSvg(
      bundle.burstTimelines,
      bundle.bursts,
    );
    expect(burstSvg).toContain("Kleinberg 二态泊松 Viterbi");
    expect(burstSvg).toContain("single-atom catalyst");
  });

  it("6. computes Kessler bibliographic coupling & Small co-citation modularity clusters from cited references", () => {
    const bundle = computeLookupBibliometricsBundle(
      DEMO_HMF_SAC_CATALYSIS_PAPERS,
    );

    expect(bundle.coupling.edges.length).toBeGreaterThan(20);
    expect(bundle.coupling.clusters.length).toBeGreaterThanOrEqual(2);
    expect(bundle.coupling.modularity).toBeGreaterThan(0.1);

    expect(bundle.coCitation.nodes.length).toBeGreaterThanOrEqual(6);
    expect(bundle.coCitation.edges.length).toBeGreaterThan(5);
    const topCoCited = [...bundle.coCitation.nodes].sort(
      (a, b) => b.citationCount - a.citationCount,
    )[0];
    expect(topCoCited?.id).toBe("ref:Zhang2011-NatChem-SAC");
    expect(topCoCited?.citationCount).toBeGreaterThanOrEqual(10);
  });

  it("7. supports sub-tab focus, collapsed header mode, CO2RR preset, and Markdown report generation", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(LookupBibliometricsBurstPanel, {
        defaultExpanded: false,
      }),
    );
    expect(collapsedHtml).toContain("展开计量面板");
    expect(collapsedHtml).not.toContain(
      'data-testid="bibliometrics-bradford-section"',
    );

    const burstTabHtml = renderToStaticMarkup(
      createElement(LookupBibliometricsBurstPanel, {
        defaultTab: "burst",
        defaultPresetId: "co2rr_electrocatalysis",
      }),
    );
    expect(burstTabHtml).toContain(
      'data-testid="bibliometrics-kleinberg-section"',
    );
    expect(burstTabHtml).not.toContain(
      'data-testid="bibliometrics-bradford-section"',
    );
    expect(burstTabHtml).toContain("CO₂ 电催化 C₂+ 偶联");

    const co2Bundle = computeLookupBibliometricsBundle(
      DEMO_CO2RR_ELECTROCATALYSIS_PAPERS,
    );
    const md = buildBibliometricsMarkdownReport(
      co2Bundle,
      "CO2RR Electrocatalysis Corpus",
    );
    expect(md).toContain("# 文献计量三大定律与研究前沿突现分析报告");
    expect(md).toContain("ACS Catalysis");
    expect(md).toContain("Edward H. Sargent");
  });

  it("8. scrubs university names and custom blind-review terms across HTML tables, tooltips, encoded SVG charts, and Markdown exports", () => {
    const forbiddenTerms = [
      "复旦课题组",
      "Fudan Catalysis Lab",
      "Zhang San",
    ] as const;

    setBlindReviewState({
      enabled: true,
      customTerms: [...forbiddenTerms],
    });

    const sensitivePapers: LookupBibliometricPaperInput[] = [
      {
        id: "blind-1",
        title:
          "HMF Oxidation by 复旦课题组 and Fudan Catalysis Lab at Fudan University",
        authors: ["Zhang San", "Avelino Corma"],
        journal: "复旦大学化学系学报 (Fudan University Press)",
        year: 2023,
        keywords: [
          "Fudan Catalysis Lab Catalyst",
          "CoCl2-LiAlH4",
          "hmf oxidation",
        ],
        references: ["ref:Zhang-San-Fudan-University-2021"],
      },
      {
        id: "blind-2",
        title: "Single-Atom Ru1/CeO2 Benchmark at East China Normal University",
        authors: ["Zhang San"],
        journal: "ACS Catalysis",
        year: 2025,
        keywords: [
          "Fudan Catalysis Lab Catalyst",
          "Fudan Catalysis Lab Catalyst",
          "Fudan Catalysis Lab Catalyst",
          "hmf oxidation",
        ],
        references: ["ref:Zhang-San-Fudan-University-2021"],
      },
    ];

    const html = renderToStaticMarkup(
      createElement(LookupBibliometricsBurstPanel, {
        papers: sensitivePapers,
      }),
    );
    const decodedSvgs = decodeAllSvgDataUris(html);
    const bundle = computeLookupBibliometricsBundle(sensitivePapers);
    const md = buildBibliometricsMarkdownReport(
      bundle,
      "复旦课题组 & Fudan University 语料",
      (text) => anonymizeText(text),
    );

    for (const surface of [html, decodedSvgs, md]) {
      const lower = surface.toLowerCase();
      for (const term of [
        ...forbiddenTerms,
        "复旦大学",
        "Fudan University",
        "East China Normal University",
      ]) {
        expect(surface).not.toContain(term);
        expect(lower).not.toContain(term.toLowerCase());
      }
    }

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Chemical reagents and standard journal names remain untouched
    expect(html).toContain("CoCl2-LiAlH4");
    expect(html).toContain("ACS Catalysis");
  });
});
