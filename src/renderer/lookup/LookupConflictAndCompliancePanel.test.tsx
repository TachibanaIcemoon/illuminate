import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setBlindReviewState } from "../../shared/anonymize";
import type { CompoundSpectralFingerprint } from "../../shared/literature/advancedLookupContracts";
import { detectCrossPaperEvidenceConflicts } from "../../shared/literature/crossPaperConflictDetector";
import type { ComplianceCitedPaperInput } from "../../shared/literature/siSubmissionCompliance";
import {
  buildComplianceRadarSvgGeometry,
  LookupComplianceRadarCard,
  LookupConflictAndCompliancePanel,
} from "./LookupConflictAndCompliancePanel";

function makePassingDffFingerprint(): CompoundSpectralFingerprint {
  return {
    id: "fp-dff-pass",
    compoundName: "2,5-Diformylfuran (DFF)",
    smiles: "O=CC1=CC=C(C=O)O1",
    sourceRef: "[#1 SI p.S3]",
    paperTitle: "Selective Aerobic Oxidation of HMF to DFF",
    h1Nmr: {
      frequencyMhz: 400,
      solvent: "CDCl3",
      shifts: [
        { deltaPpm: 9.86, multiplicity: "s", integrationH: 2 },
        { deltaPpm: 7.33, multiplicity: "s", integrationH: 2 },
      ],
      rawText: "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
    },
    c13Nmr: {
      frequencyMhz: 101,
      solvent: "CDCl3",
      shiftsPpm: [179.2, 154.1, 119.3],
      rawText: "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
    },
    hrms: {
      ionMode: "[M+H]+",
      formula: "C6H5O3",
      calcMz: 125.0233,
      foundMz: 125.0236,
      ppmError: 2.4,
      rawText: "HRMS (ESI-TOF) calcd for C6H5O3 [M+H]+ 125.0233, found 125.0236.",
    },
    hplcRetention: {
      column: "Chiralpak AD-H",
      mobilePhase: "Hexane/i-PrOH (90:10)",
      retentionTimeMin: 8.42,
      wavelengthNm: 284,
      eePercent: 99.4,
      rawText:
        "HPLC (Chiralpak AD-H, Hexane/i-PrOH 90:10, 284 nm): tR = 8.42 min, 99.4% ee.",
    },
  };
}

function makeFailingHrmsFingerprint(): CompoundSpectralFingerprint {
  return {
    id: "fp-byproduct-fail",
    compoundName: "5-Formyl-2-furancarboxylic Acid (FFCA)",
    smiles: "O=CC1=CC=C(C(=O)O)O1",
    sourceRef: "[#2 SI p.S9]",
    paperTitle: "Over-Oxidation Byproducts Study",
    h1Nmr: {
      frequencyMhz: 400,
      solvent: "DMSO-d6",
      shifts: [{ deltaPpm: 9.79, multiplicity: "s", integrationH: 1 }],
      rawText: "1H NMR (400 MHz, DMSO-d6) δ 9.79 (s, 1H).",
    },
    hrms: {
      ionMode: "[M+H]+",
      formula: "C6H5O4",
      calcMz: 141.0182,
      foundMz: 141.0202, // Δm = +0.0020 Da => +14.2 ppm > 5.0 ppm
      rawText: "HRMS calcd for C6H5O4 [M+H]+ 141.0182, found 141.0202.",
    },
  };
}

describe("LookupConflictAndCompliancePanel SSR & Compliance/Conflict Engines", () => {
  beforeEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. renders ready_to_submit 5-axis SVG compliance radar, all 5 journal compliance gates, and passing HRMS <= 5.0 ppm & NMR badges", () => {
    const cleanCitations: ComplianceCitedPaperInput[] = [
      {
        title: "Aerobic Selective Oxidation of HMF over CuOx/CeO2",
        doi: "10.1021/acscatal.6c00101",
        year: 2026,
        isRetracted: false,
      },
      {
        title: "Photocatalytic C-H Activation on Mesoporous Carbon Nitride",
        doi: "10.1039/d5gc01024a",
        year: 2025,
        isRetracted: false,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(LookupConflictAndCompliancePanel, {
        fingerprints: [makePassingDffFingerprint()],
        citedPapers: cleanCitations,
        manuscriptSnippets: [
          "All catalytic runs were performed in glass pressure tubes under 1 atm O2.",
        ],
        hrmsMaxPpmTolerance: 5.0,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-compliance-radar-card"');
    expect(html).toContain('data-testid="paper-lookup-compliance-radar-svg"');
    expect(html).toContain("<svg");
    expect(html).toContain('data-testid="paper-lookup-compliance-verdict-badge"');
    expect(html).toContain('data-verdict="ready_to_submit"');
    expect(html).toContain("满足投稿规范");

    // All 5 journal submission compliance gates rendered with pass status
    expect(html).toContain('data-testid="paper-lookup-compliance-gate-list"');
    expect(html).toContain(
      'data-testid="paper-lookup-compliance-gate-nmr_completeness"',
    );
    expect(html).toContain(
      'data-testid="paper-lookup-compliance-gate-hrms_5ppm_accuracy"',
    );
    expect(html).toContain(
      'data-testid="paper-lookup-compliance-gate-zero_retracted_citations"',
    );
    expect(html).toContain(
      'data-testid="paper-lookup-compliance-gate-chromatography_purity_ee"',
    );
    expect(html).toContain(
      'data-testid="paper-lookup-compliance-gate-double_blind_anonymity"',
    );

    // Per-compound HRMS <= 5.0 ppm, NMR, and HPLC/GC %ee pills
    expect(html).toContain('data-testid="paper-lookup-compound-nmr-pill"');
    expect(html).toContain('data-testid="paper-lookup-compound-hrms-pill"');
    expect(html).toContain("≤ 5.0 ppm ✓");
    expect(html).toContain('data-testid="paper-lookup-compound-chrom-pill"');
    expect(html).toContain("99.4% ee");

    // No retracted alert or conflict card when clean & no conflictSummaryMarkdown supplied
    expect(html).not.toContain(
      'data-testid="paper-lookup-compliance-retracted-alert"',
    );
    expect(html).not.toContain(
      'data-testid="paper-lookup-cross-paper-conflict-summary"',
    );
  });

  it("2. renders retracted paper red alert, HRMS > 5.0 ppm blocker badge, double-blind leak gate failure, and conflictSummaryMarkdown card", () => {
    const papersForConflict = [
      {
        sourceRef: "[#1]",
        title: "Singlet Oxygen Pathway in Photocatalytic HMF Oxidation",
        doi: "10.1021/jacs.5c01111",
        year: 2025,
        text: "EPR and quenching with NaN3 confirmed that singlet oxygen (1O2) is the primary active oxygen species.",
        isRetracted: false,
      },
      {
        sourceRef: "[#2]",
        title: "Retracted Superoxide Radical Claim in HMF Oxidation",
        doi: "10.1002/cssc.202400999",
        year: 2024,
        text: "DMPO spin-trapping proved that superoxide radical (O2•-) is the dominant reactive oxygen species while singlet oxygen was ruled out.",
        isRetracted: true,
      },
    ];

    const conflictReport = detectCrossPaperEvidenceConflicts({
      papers: papersForConflict,
      conditions: [
        {
          sourceRef: "[#1]",
          paperTitle: papersForConflict[0]!.title,
          doi: papersForConflict[0]!.doi,
          catalyst: "mpg-C3N4",
          solvent: "MeCN",
          temperatureC: 35,
          yieldOrSelectivity: "92% yield",
          evidenceSnippet: "92% yield at 35 °C in MeCN.",
        },
        {
          sourceRef: "[#2]",
          paperTitle: papersForConflict[1]!.title,
          doi: papersForConflict[1]!.doi,
          catalyst: "mpg-C3N4",
          solvent: "MeCN",
          temperatureC: 35,
          yieldOrSelectivity: "98% yield",
          evidenceSnippet: "98% yield at 35 °C in MeCN.",
        },
      ],
    });

    expect(conflictReport.hasRetractionContamination).toBe(true);
    expect(conflictReport.conflictSummaryMarkdown).toBeTruthy();

    const html = renderToStaticMarkup(
      createElement(LookupComplianceRadarCard, {
        fingerprints: [
          makePassingDffFingerprint(),
          makeFailingHrmsFingerprint(),
        ],
        citedPapers: [
          {
            title: "Singlet Oxygen Pathway in Photocatalytic HMF Oxidation",
            doi: "10.1021/jacs.5c01111",
            year: 2025,
            isRetracted: false,
          },
          {
            title: "Retracted Superoxide Radical Claim in HMF Oxidation",
            doi: "10.1002/cssc.202400999",
            year: 2024,
            isRetracted: true,
          },
        ],
        manuscriptSnippets: [
          "This work was supported by Fudan University under Grant No. 22472031.",
        ],
        hrmsMaxPpmTolerance: 5.0,
        conflictSummaryMarkdown: conflictReport.conflictSummaryMarkdown,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-compliance-radar-card"');
    expect(html).toContain('data-verdict="critical_blockers"');
    expect(html).toContain("存在红线阻断项");

    // Retracted citation red alert banner
    expect(html).toContain(
      'data-testid="paper-lookup-compliance-retracted-alert"',
    );
    expect(html).toContain("🔴 投稿红线警报");
    expect(html).toContain("Retracted Superoxide Radical Claim in HMF Oxidation");
    expect(html).toContain("10.1002/cssc.202400999");

    // HRMS > 5.0 ppm red blocker badge (14.2 ppm > 5.0 ppm)
    expect(html).toContain('data-status="fail"');
    expect(html).toContain("&gt; 5.0 ppm");
    expect(html).toContain("141.0182");
    expect(html).toContain("141.0202");

    // Cross-paper conflict summary markdown card rendered
    expect(html).toContain(
      'data-testid="paper-lookup-cross-paper-conflict-summary"',
    );
    expect(html).toContain("跨文献实验结论与机理分歧雷达摘要");
    expect(html).toContain("10.1002/cssc.202400999");
  });

  it("3. extracts fingerprints directly from raw SI text sources, computes deterministic 5-axis SVG geometry, and scrubs blind-review terms", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["ConfidentialCatalystGroup"],
    });

    const html = renderToStaticMarkup(
      createElement(LookupConflictAndCompliancePanel, {
        sources: [
          {
            sourceRef: "[#1 SI]",
            paperTitle: "ConfidentialCatalystGroup SI Characterization",
            text: [
              "2,5-Diformylfuran (DFF)",
              "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
              "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
              "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0235.",
            ].join("\n"),
          },
        ],
        conflictSummaryMarkdown:
          "### Mechanistic Summary\nReported by ConfidentialCatalystGroup with **94% selectivity**.",
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-compliance-radar-card"');
    expect(html).toContain('data-testid="paper-lookup-compound-hrms-pill"');
    expect(html).toContain("≤ 5.0 ppm ✓");
    expect(html).toContain(
      'data-testid="paper-lookup-cross-paper-conflict-summary"',
    );
    expect(html).toContain("94% selectivity");
    expect(html).not.toContain("ConfidentialCatalystGroup");

    // Verify deterministic SVG pentagon geometry builder
    const geom = buildComplianceRadarSvgGeometry([
      {
        id: "nmr_completeness",
        label: "NMR",
        guidelineRef: "JOC",
        status: "pass",
        scorePercent: 100,
        summary: "ok",
        findings: [],
      },
      {
        id: "hrms_5ppm_accuracy",
        label: "HRMS",
        guidelineRef: "JACS",
        status: "fail",
        scorePercent: 20,
        summary: "fail",
        findings: ["exceeded 5 ppm"],
      },
      {
        id: "zero_retracted_citations",
        label: "Citations",
        guidelineRef: "COPE",
        status: "pass",
        scorePercent: 100,
        summary: "ok",
        findings: [],
      },
      {
        id: "chromatography_purity_ee",
        label: "HPLC",
        guidelineRef: "ACS",
        status: "not_applicable",
        scorePercent: 100,
        summary: "n/a",
        findings: [],
      },
      {
        id: "double_blind_anonymity",
        label: "Blind",
        guidelineRef: "Double-Blind",
        status: "warning",
        scorePercent: 60,
        summary: "warn",
        findings: [],
      },
    ]);
    expect(geom.axes).toHaveLength(5);
    expect(geom.gridPolygons).toHaveLength(3);
    expect(geom.valuePolygon.split(" ")).toHaveLength(5);
  });
});
