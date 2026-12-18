import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  setBlindReviewState,
} from "../../shared/anonymize";
import {
  EXPERIMENTAL_REPRO_RUBRIC_IDS,
  scoreExperimentalCorpusReproducibility,
  scoreExperimentalReproducibility,
} from "../../shared/literature/intel/experimentalReproScorer";
import {
  classifyIpcCode,
  normalizeMarkushVariableSymbol,
  parsePatentClaimsAndIpc,
} from "../../shared/literature/intel/patentClaimIpcParser";
import {
  buildPatentAnalysisMarkdown,
  buildPatentClaimTreeSvg,
  buildReproAuditMarkdown,
  buildReproRadialGaugeSvg,
  estimateMarkushCombinatorialSize,
  LookupPatentAndReproPanel,
  PATENT_PRESET_SAMPLES,
  REPRO_PRESET_SAMPLES,
} from "./LookupPatentAndReproPanel";

describe("LookupPatentAndReproPanel — SSR & Reproducibility / Patent IPC Engines", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. renders Sub-Tab 1 (12-Criteria Experimental Reproducibility Scorer) by default with score badge, grade, all 12 checklist items, remediation prompts, and safe data-URI SVG gauge", () => {
    const html = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {}),
    );

    expect(html).toContain('data-testid="lookup-patent-and-repro-panel"');
    expect(html).toContain('data-testid="subtab-experimental-repro-scorer"');
    expect(html).toContain('data-testid="repro-radial-gauge-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");

    // Default sample has 7/12 criteria satisfied => score 58, grade needs_detail, yieldBasis unspecified
    expect(html).toContain('data-testid="repro-score-badge"');
    expect(html).toContain("得分 58 / 100");
    expect(html).toContain('data-grade="needs_detail"');
    expect(html).toContain('data-yield-basis="unspecified"');

    // Every single one of the 12 rubric items is rendered in the checklist
    for (const id of EXPERIMENTAL_REPRO_RUBRIC_IDS) {
      expect(html).toContain(`data-testid="repro-criterion-${id}"`);
    }

    // Missing items render targeted remediation prompts
    expect(html).toContain('data-testid="repro-remediation-summary"');
    expect(html).toContain(
      'data-testid="repro-remediation-prompt-reagent_purity_or_source"',
    );
    expect(html).toContain('data-testid="repro-remediation-prompt-time"');
    expect(html).toContain(
      'data-testid="repro-remediation-prompt-yield_basis"',
    );
    expect(html).toContain(
      'data-testid="repro-remediation-prompt-replicate_error_bars"',
    );

    // Security & UI policy: NEVER render <kbd> anywhere
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("2. evaluates passed initialText prop for 100/100 gold_standard procedure and renders multi-paragraph SI corpus summary", () => {
    const goldText = REPRO_PRESET_SAMPLES[1]!.text;
    const partialText = REPRO_PRESET_SAMPLES[0]!.text;

    const html = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        initialText: goldText,
        corpusParagraphs: [goldText, partialText],
      }),
    );

    expect(html).toContain("得分 100 / 100");
    expect(html).toContain('data-grade="gold_standard"');
    expect(html).toContain('data-yield-basis="isolated"');
    expect(html).toContain('data-testid="repro-all-passed-banner"');
    expect(html).not.toContain('data-testid="repro-remediation-summary"');

    // Multi-paragraph corpus banner (mean of 100 and 58 = 79)
    expect(html).toContain('data-testid="repro-corpus-summary-banner"');
    expect(html).toContain("多段落 SI 语料汇总 (2 段)");
    expect(html).toContain("79");
  });

  it("3. evaluates empty initialText as 0/100 insufficient with all 12 criteria flagged missing", () => {
    const html = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        initialText: "",
      }),
    );

    expect(html).toContain("得分 0 / 100");
    expect(html).toContain('data-grade="insufficient"');
    expect(html).toContain('data-yield-basis="none"');
    for (const id of EXPERIMENTAL_REPRO_RUBRIC_IDS) {
      expect(html).toContain(
        `data-testid="repro-remediation-prompt-${id}"`,
      );
    }
  });

  it("4. renders Sub-Tab 2 (Chemical Patent Claim Tree, Markush R-Group Table & IPC/CPC Catalysis Classifier) with hierarchy, IUPAC locants, and WIPO badges", () => {
    const html = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        initialTab: "patent",
      }),
    );

    expect(html).toContain('data-testid="subtab-patent-claim-ipc-classifier"');
    expect(html).toContain('data-testid="patent-claim-tree-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");

    // Parent-child independent/dependent claim tree nodes
    expect(html).toContain('data-testid="patent-claim-tree-node-1"');
    expect(html).toContain('data-testid="patent-claim-tree-node-2"');
    expect(html).toContain('data-testid="patent-claim-tree-node-4"');
    expect(html).toContain('data-testid="patent-claim-tree-node-5"');
    expect(html).toContain('data-testid="patent-claim-tree-node-6"');
    expect(html).toContain("多项从属 (Multi-Dep)");

    // Markush substituent table with preserved IUPAC locant "2,4-difluorophenyl" & expanded integer range 1..3
    expect(html).toContain('data-testid="patent-markush-substituent-table"');
    expect(html).toContain('data-testid="markush-row-R1-1"');
    expect(html).toContain('data-testid="markush-row-R2-1"');
    expect(html).toContain('data-testid="markush-row-R3-1"');
    expect(html).toContain('data-testid="markush-row-X-1"');
    expect(html).toContain('data-testid="markush-row-n-1"');
    expect(html).toContain("2,4-difluorophenyl");
    expect(html).toContain("各自独立 (independently)");

    // IPC/CPC Catalysis & Chemistry badges across C07, B01J, H01M, OTHER
    expect(html).toContain('data-testid="patent-ipc-card-C07D-401-12"');
    expect(html).toContain('data-testid="patent-ipc-card-B01J-31-24"');
    expect(html).toContain('data-testid="patent-ipc-card-B01J-23-44"');
    expect(html).toContain('data-testid="patent-ipc-card-H01M-4-92"');
    expect(html).toContain("⚡ 催化核心");
    expect(html.toLowerCase()).not.toContain("<kbd");
  });

  it("5. flags unresolved parent claim references in custom patent input and supports defaultCollapsed state", () => {
    const danglingPatent = [
      "CPC: H01M 4/90; C25B 11/04",
      "Claims:",
      "1. An electrocatalyst layer comprising an M-N-C active site, wherein M is Fe, Co, or Ni.",
      "2. The electrocatalyst layer of claim 9, further comprising carbon nanotubes.",
    ].join("\n");

    const expandedHtml = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        initialTab: "patent",
        initialPatentText: danglingPatent,
      }),
    );

    expect(expandedHtml).toContain(
      'data-testid="patent-unresolved-claims-alert"',
    );
    expect(expandedHtml).toContain("#9");
    expect(expandedHtml).toContain('data-testid="patent-ipc-card-H01M-4-90"');
    expect(expandedHtml).toContain('data-testid="patent-ipc-card-C25B-11-04"');

    const collapsedHtml = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        defaultCollapsed: true,
      }),
    );
    expect(collapsedHtml).toContain('data-testid="repro-header-score-badge"');
    expect(collapsedHtml).toContain("展开工作台");
    expect(collapsedHtml).not.toContain(
      'data-testid="subtab-experimental-repro-scorer"',
    );
  });

  it("6. scrubs institution names and custom blind-review terms across paper title, experimental prose, and patent claims", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["ConfidentialCatalystLab", "Zhang San"],
    });

    const sensitiveProcedure =
      "Prepared at 复旦大学化学系 by Zhang San (ConfidentialCatalystLab) in collaboration with Fudan University: 4-bromoanisole (93.5 mg, 0.50 mmol, 99%, Sigma-Aldrich) and Pd(OAc)2 (2.0 mol%) in anhydrous THF (2.0 mL) under N2 at 80 °C for 12 h.";

    const sensitivePatent = [
      "IPC: B01J 23/44",
      "Claims:",
      "1. A catalyst developed by ConfidentialCatalystLab at Fudan University and 复旦大学化学系 by Zhang San, wherein R1 is methyl or ethyl.",
    ].join("\n");

    const reproHtml = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        paperTitle:
          "ConfidentialCatalystLab Study from 复旦大学化学系 and Fudan University",
        initialText: sensitiveProcedure,
        initialTab: "repro",
      }),
    );

    const patentHtml = renderToStaticMarkup(
      createElement(LookupPatentAndReproPanel, {
        paperTitle: "Patent by Zhang San at Fudan University",
        initialPatentText: sensitivePatent,
        initialTab: "patent",
      }),
    );

    for (const html of [reproHtml, patentHtml]) {
      expect(html).not.toContain("ConfidentialCatalystLab");
      expect(html).not.toContain("Zhang San");
      expect(html).not.toContain("复旦大学");
      expect(html).not.toContain("Fudan University");
    }

    expect(reproHtml).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(reproHtml).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(reproHtml).toContain(ANONYMIZED_INSTITUTION_EN);
  });

  it("7. verifies deterministic 12-point reproducibility scoring edge-case guards, corpus aggregation, and SVG/Markdown builders", () => {
    // Racemic (±)-, melting point "mp 142-144 °C", and HPLC "tR = 11.2 min" must NOT trigger false positives for error bars, temp, or reaction time
    const trickyText =
      "Racemic (±)-1-phenylethanol (61.1 mg, 0.50 mmol) was treated without catalyst under neat conditions. Characterization: mp 142-144 °C, HPLC retention time tR = 11.2 min, 85% 1H NMR yield.";

    const report = scoreExperimentalReproducibility(trickyText);
    expect(report.presentItems).toContain("molar_scale");
    expect(report.presentItems).toContain("mass_or_volume");
    expect(report.presentItems).toContain("catalyst_loading");
    expect(report.presentItems).toContain("solvent_grade_and_volume");
    expect(report.presentItems).toContain("yield_basis");
    expect(report.yieldBasis).toBe("nmr");

    expect(report.missingItems).toContain("temperature");
    expect(report.missingItems).toContain("time");
    expect(report.missingItems).toContain("replicate_error_bars");

    const corpus = scoreExperimentalCorpusReproducibility([
      REPRO_PRESET_SAMPLES[1]!.text,
      trickyText,
    ]);
    expect(corpus.paragraphCount).toBe(2);
    expect(corpus.maxScore).toBe(100);
    expect(corpus.minScore).toBe(report.score);

    const svg = buildReproRadialGaugeSvg(report);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(`${report.score}`);

    const md = buildReproAuditMarkdown(report, trickyText);
    expect(md).toContain("实验步骤可重复性 12 维审计报告");
    expect(md).toContain("核磁内标产率 (qNMR)");
  });

  it("8. verifies chemical patent claim tree construction, Markush combinatorial size, CPC 2000-series normalization, and Markdown builder", () => {
    expect(normalizeMarkushVariableSymbol("R₁")).toBe("R1");
    expect(normalizeMarkushVariableSymbol("Ar^{2a}")).toBe("Ar2a");

    const cpcIndexed = classifyIpcCode("H01M 2004/926");
    expect(cpcIndexed).not.toBeNull();
    expect(cpcIndexed?.scheme).toBe("CPC");
    expect(cpcIndexed?.focusFamily).toBe("H01M");
    expect(cpcIndexed?.isCatalysisRelated).toBe(true);

    const parsed = parsePatentClaimsAndIpc(PATENT_PRESET_SAMPLES[0]!.text);
    expect(parsed.summary.totalClaims).toBe(6);
    expect(parsed.summary.independentClaimCount).toBe(2);
    expect(parsed.summary.dependentClaimCount).toBe(4);
    expect(parsed.summary.multipleDependentClaimCount).toBe(2);
    expect(parsed.summary.maxDependencyDepth).toBe(2);

    // R1 (5) * R2 (4) * R3 (4) * X (3) * n (3) = 720
    const combSize = estimateMarkushCombinatorialSize(parsed.markushDefinitions);
    expect(combSize).toBe(720);

    const treeSvg = buildPatentClaimTreeSvg(parsed.claimTrees);
    expect(treeSvg.startsWith("<svg")).toBe(true);
    expect(treeSvg).toContain("Claim #1");
    expect(treeSvg).toContain("Claim #5");

    const md = buildPatentAnalysisMarkdown(parsed);
    expect(md).toContain("720");
    expect(md).toContain("B01J 31/24");
  });
});
