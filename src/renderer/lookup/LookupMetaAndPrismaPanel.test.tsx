import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setBlindReviewState } from "../../shared/anonymize";
import {
  LookupMetaAndPrismaPanel,
  META_ANALYSIS_PRESETS,
  PRISMA_FLOW_PRESETS,
  buildPrismaDraftFromDatabaseCounts,
  classifyHeterogeneityI2,
  computeMetaAndForestBundle,
  computePrismaFlowBundle,
  computePublicationBiasBundle,
  encodeSvgDataUri,
  formatMetaStudiesToTsv,
  parseMetaStudyTsv,
} from "./LookupMetaAndPrismaPanel";

function extractDecodedSvgFromHtml(html: string): string {
  const match = /src="data:image\/svg\+xml;charset=utf-8,([^"]+)"/.exec(html);
  expect(match).not.toBeNull();
  return decodeURIComponent(match![1]!);
}

describe("LookupMetaAndPrismaPanel & Quantitative Review Helpers", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. computes FE/DL-RE pooled effects, Cochran Q, I², τ² and renders Sub-Tab 1 Forest Plot via data:image/svg+xml", () => {
    const catalysisPreset = META_ANALYSIS_PRESETS[0]!;
    const bundle = computeMetaAndForestBundle(catalysisPreset.studies, {
      confidenceLevel: 0.95,
      nullEffect: 0,
      title: catalysisPreset.plotTitle,
      effectLabel: catalysisPreset.effectLabel,
    });

    expect(bundle.ok).toBe(true);
    if (!bundle.ok) return;

    expect(bundle.result.k).toBe(7);
    expect(bundle.result.df).toBe(6);
    expect(bundle.result.fixedEffect.estimate).toBeGreaterThan(0.75);
    expect(bundle.result.fixedEffect.estimate).toBeLessThan(0.95);
    expect(bundle.result.randomEffects.estimate).toBeGreaterThan(0.75);
    expect(bundle.result.cochranQ).toBeGreaterThan(0);
    expect(bundle.result.i2).toBeGreaterThanOrEqual(0);
    expect(bundle.result.tau2).toBeGreaterThanOrEqual(0);
    expect(bundle.svg).toContain("<svg");
    expect(bundle.svg).toContain("forest-pooled-diamond");
    expect(bundle.dataUri.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(
      true,
    );
    expect(bundle.markdownSummary).toContain("Fixed-Effect (IV)");
    expect(bundle.markdownSummary).toContain("Random-Effects (DL)");

    const html = renderToStaticMarkup(
      createElement(LookupMetaAndPrismaPanel, {
        initialTab: "forest",
      }),
    );

    expect(html).toContain('data-testid="lookup-meta-and-prisma-panel"');
    expect(html).toContain('data-testid="lookup-meta-forest-pane"');
    expect(html).toContain('data-testid="meta-kpi-cards"');
    expect(html).toContain('data-testid="meta-forest-svg-img"');
    expect(html).toContain('data-testid="meta-download-forest-svg-btn"');
    expect(html).toContain("src=\"data:image/svg+xml;charset=utf-8,%3Csvg");
    expect(html).not.toContain("<kbd");
  });

  it("2. parses TSV, CSV, and whitespace-separated study tables while skipping headers and malformed rows", () => {
    const rawInput = [
      "# Quantitative catalyst benchmark rows",
      "Study\tEffect\tSE",
      "Au-Pd/TiO2 (2023)\t0.82\t0.14",
      "Ru/CeO2 Nanorod, -0.35, 0.11",
      "Single-Atom Fe-N-C   1.18   0.22",
      "Invalid Negative SE\t0.50\t-0.10",
      "Malformed Line Without Numbers",
    ].join("\n");

    const parsed = parseMetaStudyTsv(rawInput);
    expect(parsed.studies).toHaveLength(3);
    expect(parsed.studies[0]).toEqual({
      label: "Au-Pd/TiO2 (2023)",
      effect: 0.82,
      se: 0.14,
    });
    expect(parsed.studies[1]).toEqual({
      label: "Ru/CeO2 Nanorod",
      effect: -0.35,
      se: 0.11,
    });
    expect(parsed.studies[2]).toEqual({
      label: "Single-Atom Fe-N-C",
      effect: 1.18,
      se: 0.22,
    });
    expect(parsed.skippedLines).toHaveLength(2);

    const roundTripTsv = formatMetaStudiesToTsv(parsed.studies);
    const reParsed = parseMetaStudyTsv(roundTripTsv);
    expect(reParsed.studies).toEqual(parsed.studies);
    expect(reParsed.skippedLines).toHaveLength(0);
  });

  it("3. detects Egger/Begg small-study publication bias, imputes Duval-Tweedie Trim-and-Fill studies, and SSR-renders Funnel Plot", () => {
    const biasedPreset = META_ANALYSIS_PRESETS[1]!;
    const biasBundle = computePublicationBiasBundle(biasedPreset.studies, {
      alpha: 0.05,
      trimFillEstimator: "L0",
      trimFillSide: "auto",
      showImputedStudies: true,
    });

    expect(biasBundle.ok).toBe(true);
    if (!biasBundle.ok) return;

    expect(biasBundle.result.studyCount).toBe(10);
    expect(biasBundle.result.overallBiasDetected).toBe(true);
    expect(biasBundle.result.egger.asymmetryDetected).toBe(true);
    expect(biasBundle.result.egger.intercept).toBeGreaterThan(1.5);
    expect(biasBundle.result.begg.kendallTau).toBeGreaterThan(0.5);
    expect(biasBundle.result.trimAndFill.k0).toBeGreaterThan(0);
    expect(biasBundle.result.trimAndFill.missingSide).toBe("left");
    expect(
      biasBundle.result.trimAndFill.adjustedFixedEffect.effect,
    ).toBeLessThan(biasBundle.result.fixedEffect.effect);
    expect(biasBundle.svg).toContain("study-point imputed");

    const html = renderToStaticMarkup(
      createElement(LookupMetaAndPrismaPanel, {
        initialTab: "funnel",
        initialStudies: biasedPreset.studies,
      }),
    );

    expect(html).toContain('data-testid="lookup-meta-funnel-pane"');
    expect(html).toContain('data-testid="funnel-kpi-cards"');
    expect(html).toContain('data-testid="funnel-plot-svg-img"');
    expect(html).toContain('data-testid="funnel-download-svg-btn"');
    expect(html).toContain("检出漏斗图不对称");
    expect(html).toContain("src=\"data:image/svg+xml;charset=utf-8,%3Csvg");
    expect(html).not.toContain("<kbd");
  });

  it("4. classifies Cochrane I² heterogeneity tiers and confirms zero τ² / zero trim-fill on homogeneous datasets", () => {
    expect(classifyHeterogeneityI2(0).level).toBe("low");
    expect(classifyHeterogeneityI2(35).level).toBe("moderate");
    expect(classifyHeterogeneityI2(62).level).toBe("substantial");
    expect(classifyHeterogeneityI2(84).level).toBe("considerable");

    const homogeneousStudies = META_ANALYSIS_PRESETS[2]!.studies;
    const meta = computeMetaAndForestBundle(homogeneousStudies);
    expect(meta.ok).toBe(true);
    if (!meta.ok) return;

    expect(meta.result.i2).toBe(0);
    expect(meta.result.tau2).toBe(0);
    expect(meta.result.fixedEffect.estimate).toBeCloseTo(
      meta.result.randomEffects.estimate,
      8,
    );
  });

  it("5. pre-fills PRISMA 2020 4-stage flow diagram from initialDatabaseCounts prop with strict flow conservation across small & large counts", () => {
    const dbCounts = {
      OpenAlex: 180,
      Crossref: 140,
      PubMed: 95,
    };

    const draft = buildPrismaDraftFromDatabaseCounts(dbCounts, 7);
    const prismaBundle = computePrismaFlowBundle(draft, {
      thousandSeparator: true,
    });
    expect(prismaBundle.ok).toBe(true);
    if (!prismaBundle.ok) return;

    expect(prismaBundle.counts.databaseHits).toBe(415);
    expect(prismaBundle.counts.totalIdentified).toBe(415);
    expect(
      prismaBundle.counts.totalIdentified -
        prismaBundle.counts.totalRemovedBeforeScreening,
    ).toBe(prismaBundle.counts.recordsScreened);
    expect(
      prismaBundle.counts.recordsScreened -
        prismaBundle.counts.screeningExcluded -
        prismaBundle.counts.reportsNotRetrieved,
    ).toBe(prismaBundle.counts.fullTextAssessed);
    expect(
      prismaBundle.counts.fullTextAssessed -
        prismaBundle.counts.totalFullTextExcluded,
    ).toBe(prismaBundle.counts.studiesIncluded);
    expect(prismaBundle.counts.metaAnalysisIncluded).toBe(7);

    // Also verify small & zero initialDatabaseCounts edge cases stay 100% conserved
    const tinyBundle = computePrismaFlowBundle(
      buildPrismaDraftFromDatabaseCounts({ OpenAlex: 2, Crossref: 1 }, 5),
    );
    expect(tinyBundle.ok).toBe(true);
    if (tinyBundle.ok) {
      expect(tinyBundle.counts.totalIdentified).toBe(3);
      expect(tinyBundle.counts.metaAnalysisIncluded).toBeLessThanOrEqual(
        tinyBundle.counts.studiesIncluded,
      );
    }

    const zeroBundle = computePrismaFlowBundle(
      buildPrismaDraftFromDatabaseCounts({ OpenAlex: 0 }),
    );
    expect(zeroBundle.ok).toBe(true);
    if (zeroBundle.ok) {
      expect(zeroBundle.counts.totalIdentified).toBe(0);
      expect(zeroBundle.counts.studiesIncluded).toBe(0);
    }

    const html = renderToStaticMarkup(
      createElement(LookupMetaAndPrismaPanel, {
        initialTab: "prisma",
        initialDatabaseCounts: dbCounts,
      }),
    );

    expect(html).toContain('data-testid="lookup-meta-prisma-pane"');
    expect(html).toContain('data-testid="prisma-sync-initial-db-btn"');
    expect(html).toContain('data-testid="prisma-flow-svg-img"');
    expect(html).toContain('data-testid="prisma-download-svg-btn"');
    expect(html).toContain("n = 415");

    const decodedSvg = extractDecodedSvgFromHtml(html);
    expect(decodedSvg).toContain("OpenAlex (n = 180)");
    expect(decodedSvg).toContain("Crossref (n = 140)");
    expect(decodedSvg).toContain("PubMed (n = 95)");
    expect(html).not.toContain("<kbd");
  });

  it("6. surfaces a graceful validation error instead of throwing when PRISMA exclusions exceed stage inflow", () => {
    const invalidDraft = {
      ...PRISMA_FLOW_PRESETS[0]!.draft,
      duplicatesRemoved: 99999,
    };
    const res = computePrismaFlowBundle(invalidDraft);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("PRISMA 2020");
    }
  });

  it("7. supports initialCollapsed mode and encodes SVG data URIs safely", () => {
    const uri = encodeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(uri).toBe(
      "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E",
    );

    const collapsedHtml = renderToStaticMarkup(
      createElement(LookupMetaAndPrismaPanel, {
        initialCollapsed: true,
      }),
    );

    expect(collapsedHtml).toContain('data-testid="lookup-meta-prisma-collapse-btn"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain("展开定量综述工作台");
    expect(collapsedHtml).not.toContain('data-testid="lookup-meta-forest-pane"');
    expect(collapsedHtml).not.toContain("<kbd");
  });

  it("8. enforces blind-review scrubbing across HTML tables, inputs, and encoded SVG data URIs on all 3 sub-tabs", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["SecretCatalystGroup", "ProfConfidential"],
    });

    const sensitiveStudies = [
      {
        label: "北京大学化学学院 SecretCatalystGroup 2024",
        effect: 0.76,
        se: 0.14,
      },
      {
        label: "Stanford University ProfConfidential 2025",
        effect: 0.92,
        se: 0.18,
      },
      {
        label: "Neutral Control Trial 2025",
        effect: 0.54,
        se: 0.15,
      },
    ];

    for (const tab of ["forest", "funnel", "prisma"] as const) {
      const html = renderToStaticMarkup(
        createElement(LookupMetaAndPrismaPanel, {
          initialTab: tab,
          topicQuery: "SecretCatalystGroup 北京大学化学学院 HMF Review",
          initialStudies: sensitiveStudies,
          initialDatabaseCounts: {
            "SecretCatalystGroup InternalDB": 80,
            OpenAlex: 120,
          },
        }),
      );

      const decodedSvg = extractDecodedSvgFromHtml(html);
      for (const payload of [html, decodedSvg]) {
        expect(payload).not.toContain("SecretCatalystGroup");
        expect(payload).not.toContain("ProfConfidential");
        expect(payload).not.toContain("北京大学");
        expect(payload).not.toContain("Stanford University");
      }
    }
  });
});
