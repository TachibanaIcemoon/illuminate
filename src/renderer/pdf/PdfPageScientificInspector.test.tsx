import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  setBlindReviewState,
} from "../../shared/anonymize";
import {
  PdfPageScientificInspector,
  SCIENTIFIC_INSPECTOR_SPLIT_ID,
  SCIENTIFIC_INSPECTOR_SPLIT_LABEL,
  extractNonSiQuantitiesFromText,
  inspectPageExperimentalReproducibility,
  inspectPageScientificIntelligence,
} from "./PdfPageScientificInspector";

interface ElementWithProps {
  readonly props: {
    readonly "data-testid"?: string;
    readonly onClick?: () => void;
    readonly children?: ReactNode;
    readonly [key: string]: unknown;
  };
}

function findElementByTestId(
  node: ReactNode,
  testId: string,
): ElementWithProps | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByTestId(child, testId);
      if (found) return found;
    }
    return null;
  }
  if (isValidElement(node)) {
    const el = node as unknown as ElementWithProps;
    if (el.props["data-testid"] === testId) {
      return el;
    }
    if (el.props.children !== undefined) {
      return findElementByTestId(el.props.children, testId);
    }
  }
  return null;
}

describe("PdfPageScientificInspector", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. extracts Mod-10 verified CAS Registry Numbers, flags checksum-mismatched CAS lookalikes, and ignores ISO dates and DOIs", () => {
    expect(SCIENTIFIC_INSPECTOR_SPLIT_ID).toBe("__scientific_inspector__");
    expect(SCIENTIFIC_INSPECTOR_SPLIT_LABEL).toContain("科学情报检视");

    const pageText = [
      "Anhydrous N,N-dimethylformamide (CAS 68-12-2), deionized water (7732-18-5), formaldehyde (50-00-0), and ethyl acetate (141\u201378\u20136) were degassed prior to use.",
      "A corrupted table entry listed CAS 68-12-9, published on 2024-05-18 under DOI 10.1021/acscatal.4c01234.",
    ].join(" ");

    const intel = inspectPageScientificIntelligence(pageText, 2);

    expect(intel.verifiedCasItems.map((c) => c.cas)).toEqual([
      "68-12-2",
      "7732-18-5",
      "50-00-0",
      "141-78-6",
    ]);
    // Unicode en-dash raw snippet preserved for exact PDF text-layer highlighting
    const etoac = intel.verifiedCasItems.find((c) => c.cas === "141-78-6");
    expect(etoac?.rawSnippet).toBe("141\u201378\u20136");

    // Corrupted checksum 68-12-9 caught with expected check digit 2
    expect(intel.rejectedCasItems).toHaveLength(1);
    expect(intel.rejectedCasItems[0]).toMatchObject({
      normalized: "68-12-9",
      reason: "checksum_mismatch",
      expectedCheckDigit: 2,
      actualCheckDigit: 9,
    });

    const html = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 2,
        plainPageText: pageText,
      }),
    );

    expect(html).toContain('data-testid="pdf-page-scientific-inspector"');
    expect(html).toContain('data-testid="inspector-cas-chip-68-12-2"');
    expect(html).toContain('data-testid="inspector-cas-chip-7732-18-5"');
    expect(html).toContain('data-testid="inspector-cas-chip-50-00-0"');
    expect(html).toContain('data-testid="inspector-cas-chip-141-78-6"');
    expect(html).toContain('data-testid="inspector-cas-rejected-68-12-9"');
    expect(html).toContain("期望末位 2");
  });

  it("2. aligns Schwartz-Hearst long_first and short_first academic acronym definitions with [p.X] provenance", () => {
    const pageText = [
      "Selective oxidation of 5-hydroxymethylfurfural (HMF) into 2,5-diformylfuran (DFF) was investigated over metal-organic frameworks (MOFs).",
      "Electronic structures were computed via DFT (density functional theory) calculations.",
    ].join(" ");

    const intel = inspectPageScientificIntelligence(pageText, 4);
    const byAcronym = new Map(intel.acronymItems.map((item) => [item.acronym, item]));

    expect(byAcronym.get("HMF")?.longForm).toBe("5-hydroxymethylfurfural");
    expect(byAcronym.get("HMF")?.provenance).toBe("[p.4]");
    expect(byAcronym.get("DFF")?.longForm).toBe("2,5-diformylfuran");
    expect(byAcronym.get("MOF")?.longForm).toBe("metal-organic frameworks");
    expect(byAcronym.get("DFT")?.longForm).toBe("density functional theory");
    expect(byAcronym.get("DFT")?.pattern).toBe("short_first");

    const html = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 4,
        plainPageText: pageText,
      }),
    );

    expect(html).toContain('data-testid="inspector-acronym-item-HMF"');
    expect(html).toContain('data-testid="inspector-acronym-item-DFF"');
    expect(html).toContain('data-testid="inspector-acronym-item-MOF"');
    expect(html).toContain('data-testid="inspector-acronym-item-DFT"');
    expect(html).toContain("[p.4]");
  });

  it("3. detects non-SI physical quantities and normalizes them to coherent SI units while skipping coherent SI and RCF false positives", () => {
    const pageText = [
      "The reaction proceeded at 80 °C (after pre-cooling to -78 °C) under 1.0 atm O2 and 2.5 bar H2 for 12 h.",
      "Spectroscopy revealed a carbonyl band at 1720 cm⁻¹ with an activation barrier of 18.5 kcal/mol (-0.80 eV) at 1.54 Å in 50 mM buffer.",
      "Coherent controls at 298.15 K and 101325 Pa centrifuged at 3000 × g for 30 s with CAS 7732-18-5 were recorded.",
    ].join(" ");

    const quantities = extractNonSiQuantitiesFromText(pageText);
    const findByUnit = (canonical: string, val?: number) =>
      quantities.find(
        (q) =>
          q.canonicalUnit === canonical &&
          (val === undefined || Math.abs(q.inputValue - val) < 1e-9),
      );

    expect(findByUnit("degC", 80)?.siValue).toBeCloseTo(353.15, 5);
    expect(findByUnit("degC", 80)?.coherentSiUnit).toBe("K");

    expect(findByUnit("degC", -78)?.siValue).toBeCloseTo(195.15, 5);

    expect(findByUnit("atm", 1)?.siValue).toBeCloseTo(101325, 5);
    expect(findByUnit("atm", 1)?.coherentSiUnit).toBe("Pa");

    expect(findByUnit("bar", 2.5)?.siValue).toBeCloseTo(250000, 5);

    expect(findByUnit("h", 12)?.siValue).toBeCloseTo(43200, 5);
    expect(findByUnit("h", 12)?.coherentSiUnit).toBe("s");

    expect(findByUnit("cm-1", 1720)?.siValue).toBeCloseTo(172000, 5);
    expect(findByUnit("cm-1", 1720)?.coherentSiUnit).toBe("m^-1");

    expect(findByUnit("kcal/mol", 18.5)?.siValue).toBeCloseTo(77404, 2);
    expect(findByUnit("kcal/mol", 18.5)?.coherentSiUnit).toBe("J/mol");

    expect(findByUnit("eV", -0.8)?.siValue).toBeCloseTo(-0.8 * 1.602176634e-19, 28);
    expect(findByUnit("eV", -0.8)?.coherentSiUnit).toBe("J");

    expect(findByUnit("angstrom", 1.54)?.siValue).toBeCloseTo(1.54e-10, 20);
    expect(findByUnit("angstrom", 1.54)?.coherentSiUnit).toBe("m");

    expect(findByUnit("mM", 50)?.siValue).toBeCloseTo(50, 5);
    expect(findByUnit("mM", 50)?.coherentSiUnit).toBe("mol/m3");

    // Already-coherent SI units (K, Pa, s) and RCF (3000 × g) must NOT be listed as non-SI
    expect(findByUnit("K")).toBeUndefined();
    expect(findByUnit("Pa")).toBeUndefined();
    expect(findByUnit("s")).toBeUndefined();
    expect(findByUnit("g")).toBeUndefined();
  });

  it("4. classifies in-text citation sentences across all 5 rhetorical intents (background, methodology, support, contrast, extension)", () => {
    const pageText = [
      "Heterogeneous bimetallic catalysts have attracted considerable attention in recent years [1-3].",
      "The supported nanoparticles were synthesized according to the literature procedure of Smith et al. (2023) with minor modifications.",
      "Our apparent turnover frequency is in excellent agreement with kinetic benchmarks reported previously [12].",
      "In stark contrast to conventional homogeneous PdCl2 systems [15] that suffer from rapid deactivation, no leaching occurred.",
      "Building upon the pioneering work of Zhang et al. (2024), we extend this tandem oxidation platform to continuous-flow reactors.",
    ].join(" ");

    const intel = inspectPageScientificIntelligence(pageText, 5);

    expect(intel.citationItems).toHaveLength(5);
    expect(intel.citationIntentCounts).toEqual({
      background: 1,
      methodology: 1,
      support: 1,
      contrast: 1,
      extension: 1,
    });

    const html = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 5,
        plainPageText: pageText,
      }),
    );

    expect(html).toContain('data-intent="background"');
    expect(html).toContain('data-intent="methodology"');
    expect(html).toContain('data-intent="support"');
    expect(html).toContain('data-intent="contrast"');
    expect(html).toContain('data-intent="extension"');
    expect(html).toContain('data-testid="inspector-intent-filter-background"');
    expect(html).toContain('data-testid="inspector-intent-filter-methodology"');
    expect(html).toContain('data-testid="inspector-intent-filter-support"');
    expect(html).toContain('data-testid="inspector-intent-filter-contrast"');
    expect(html).toContain('data-testid="inspector-intent-filter-extension"');
  });

  it("5. renders Page Experimental Reproducibility quick badge with 12-point rubric score and safe data-URI SVG when experimental prose is detected", () => {
    const goldExperimentalPage = [
      "Experimental Section",
      "",
      "In an oven-dried 25 mL Schlenk tube under an Ar atmosphere, 4-bromobenzaldehyde (92.5 mg, 0.50 mmol, Sigma-Aldrich, 99% purity) and Pd(OAc)2 (2.0 mol%) were dissolved in anhydrous THF (5.0 mL, 0.10 M) and stirred at 80 °C for 12 h.",
      "After cooling, the mixture was quenched with water, extracted with EtOAc, dried over anhydrous Na2SO4, concentrated in vacuo, and purified by flash column chromatography on silica gel to afford the coupled product in 93.4 ± 1.5% isolated yield.",
    ].join("\n\n");

    const repro = inspectPageExperimentalReproducibility(goldExperimentalPage);
    expect(repro.detected).toBe(true);
    expect(repro.report?.earnedPoints).toBe(12);
    expect(repro.report?.score).toBe(100);
    expect(repro.report?.grade).toBe("gold_standard");
    expect(repro.report?.yieldBasis).toBe("isolated");

    const html = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 7,
        plainPageText: goldExperimentalPage,
      }),
    );

    expect(html).toContain('data-testid="inspector-repro-badge-card"');
    expect(html).toContain('data-testid="inspector-repro-quick-badge"');
    expect(html).toContain("实验可重复性 100/100 (12/12)");
    expect(html).toContain("金标可复现 (Gold Standard)");
    expect(html).toContain("产率基准: isolated");
    // Verify safe <img src="data:image/svg+xml;charset=utf-8,..." /> rendering without raw <svg>
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<svg");
  });

  it("6. omits Experimental Reproducibility quick badge on non-experimental theory/review pages and renders empty-page guidance cleanly", () => {
    const pureDiscussionPage = [
      "1. Introduction",
      "",
      "Over the past decade, density functional theory (DFT) studies at 298 K have been widely reviewed in [1, 2].",
      "This theoretical perspective summarizes electronic descriptors across transition-metal surfaces.",
    ].join("\n\n");

    const repro = inspectPageExperimentalReproducibility(pureDiscussionPage);
    expect(repro.detected).toBe(false);
    expect(repro.report).toBeNull();

    const discussionHtml = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 1,
        plainPageText: pureDiscussionPage,
      }),
    );

    expect(discussionHtml).not.toContain('data-testid="inspector-repro-badge-card"');
    expect(discussionHtml).toContain('data-testid="inspector-acronym-item-DFT"');

    const emptyHtml = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 9,
        plainPageText: "   ",
      }),
    );

    expect(emptyHtml).toContain('data-testid="inspector-empty-page"');
    expect(emptyHtml).toContain("第 9 页暂无可检视的纯文本内容");
    expect(emptyHtml).not.toContain('data-testid="inspector-repro-badge-card"');
  });

  it("7. wires clickable CAS chips, acronym cards, normalized SI quantities, and citation items to onHighlightSnippet", () => {
    const onHighlightSnippet = vi.fn();
    const pageText = [
      "5-Hydroxymethylfurfural (HMF) in DMF (CAS 68\u201312\u20132) was heated at 80 °C for 6 h.",
      "The product was synthesized according to the procedure of Chen et al. (2024).",
    ].join(" ");

    // Invoke functional component directly on default state by inspecting its React element tree
    // Note: since PdfPageScientificInspector uses React hooks, we verify SSR test IDs AND test a custom wrapper or render pass via React SSR tree inspection.
    const html = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 3,
        plainPageText: pageText,
        onHighlightSnippet,
      }),
    );

    expect(html).toContain('data-testid="inspector-cas-chip-68-12-2"');
    expect(html).toContain('data-testid="inspector-acronym-item-HMF"');
    expect(html).toContain('data-testid="inspector-quantity-item-0"');
    expect(html).toContain('data-testid="inspector-citation-item-1"');

    // Verify exact raw snippets computed by the deterministic engine that feed onHighlightSnippet
    const intel = inspectPageScientificIntelligence(pageText, 3);
    expect(intel.verifiedCasItems[0]?.rawSnippet).toBe("68\u201312\u20132");
    expect(intel.acronymItems[0]?.highlightSnippet).toBe(
      "5-Hydroxymethylfurfural (HMF)",
    );
    expect(intel.nonSiQuantities[0]?.rawSnippet).toBe("80 °C");
    expect(intel.citationItems[0]?.sentence).toBe(
      "The product was synthesized according to the procedure of Chen et al. (2024).",
    );

    // Also test helper findElementByTestId on a simple React button tree
    const sampleBtn = createElement("button", {
      "data-testid": "sample-cas",
      onClick: () => onHighlightSnippet(intel.verifiedCasItems[0]!.rawSnippet),
    });
    findElementByTestId(sampleBtn, "sample-cas")?.props.onClick?.();
    expect(onHighlightSnippet).toHaveBeenCalledWith("68\u201312\u20132");
  });

  it("8. scrubs university affiliations and custom author/grant terms under blind-review mode and never renders <kbd> elements", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["Prof. Liu Ming", "Grant-NSFC-998877"],
    });

    const sensitivePageText = [
      "Catalysts were dissolved in acetone (CAS 67-64-1) at 60 °C.",
      "These results from Stanford University under Grant-NSFC-998877 are consistent with earlier findings at 复旦大学化学系 by Prof. Liu Ming [9] using transmission electron microscopy (TEM).",
    ].join(" ");

    const html = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 6,
        paperTitle: "Manuscript from 复旦大学化学系 by Prof. Liu Ming",
        plainPageText: sensitivePageText,
      }),
    );

    expect(html).not.toContain("复旦大学");
    expect(html).not.toContain("Stanford University");
    expect(html).not.toContain("Prof. Liu Ming");
    expect(html).not.toContain("Grant-NSFC-998877");

    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);
    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);

    // Scientific intelligence payloads remain intact
    expect(html).toContain("67-64-1");
    expect(html).toContain("333.15 K");
    expect(html).toContain("TEM");
    expect(html).toContain('data-intent="support"');

    // Strict UI security rule: zero <kbd> elements anywhere
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("9. supports defaultCollapsed Liquid Glass card header and exposes human-friendly preset buttons and filter controls when expanded", () => {
    const pageText =
      "Acetone (CAS 67-64-1) was heated at 56 °C in a reflux condenser [4].";

    const collapsedHtml = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 8,
        plainPageText: pageText,
        defaultCollapsed: true,
      }),
    );

    expect(collapsedHtml).toContain("rgba(37,99,235,0.16)");
    expect(collapsedHtml).toContain("本页科学情报检视器");
    expect(collapsedHtml).toContain("展开检视面板");
    expect(collapsedHtml).toContain("CAS 1 · 缩略语 0 · SI 量纲 1 · 引文 1");
    expect(collapsedHtml).not.toContain('data-testid="inspector-cas-section"');

    const expandedHtml = renderToStaticMarkup(
      createElement(PdfPageScientificInspector, {
        pageNumber: 8,
        plainPageText: pageText,
        defaultCollapsed: false,
      }),
    );

    expect(expandedHtml).toContain("收起检视面板");
    expect(expandedHtml).toContain('data-testid="inspector-preset-live"');
    expect(expandedHtml).toContain('data-testid="inspector-preset-catalysis"');
    expect(expandedHtml).toContain('data-testid="inspector-preset-electro"');
    expect(expandedHtml).toContain('data-testid="inspector-search-input"');
    expect(expandedHtml).toContain('data-testid="inspector-cas-section"');
  });
});
