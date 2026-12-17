import { describe, expect, it } from "vitest";
import type { CompoundSpectralFingerprint } from "./advancedLookupContracts.js";
import type { PublicLookupPaperItem } from "./publicLookupTypes.js";
import { extractSpectralFingerprintsFromTexts } from "./siSpectrumFingerprints.js";
import {
  auditPreSubmissionSiCompliance,
  formatExactMass,
  normalizeDoiIdentifier,
  toComplianceCitedPapers,
} from "./siSubmissionCompliance.js";

function makeCompleteFingerprint(
  overrides: Partial<CompoundSpectralFingerprint> = {},
): CompoundSpectralFingerprint {
  return {
    id: "fp-dff-1",
    compoundName: "2,5-Diformylfuran (DFF)",
    smiles: "O=CC1=CC=C(C=O)O1",
    sourceRef: "[SI p.S4]",
    paperId: "paper-1",
    paperTitle: "Selective Aerobic Oxidation of HMF to DFF",
    pageNumber: 4,
    h1Nmr: {
      frequencyMhz: 400,
      solvent: "CDCl3",
      shifts: [
        { deltaPpm: 9.84, multiplicity: "s", integrationH: 2 },
        {
          deltaPpm: 7.42,
          multiplicity: "d",
          couplingHz: [3.6],
          integrationH: 2,
        },
      ],
      rawText:
        "1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H), 7.42 (d, J = 3.6 Hz, 2H)",
    },
    c13Nmr: {
      frequencyMhz: 101,
      solvent: "CDCl3",
      shiftsPpm: [179.2, 154.1, 119.3],
      rawText: "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3",
    },
    hrms: {
      ionMode: "ESI-TOF",
      formula: "C6H5O3",
      calcMz: 125.0233,
      foundMz: 125.0236,
      ppmError: 2.4,
      rawText:
        "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236",
    },
    ...overrides,
  };
}

describe("Pre-Submission SI & Bibliography Compliance Auditor", () => {
  it("1. passes all 5 gates with readinessScore 100 and ready_to_submit when NMR, 2.4 ppm HRMS, chiral HPLC, DOIs, and blind snippets are compliant", () => {
    const chiralFp = makeCompleteFingerprint({
      id: "fp-chiral-3a",
      compoundName: "(R)-1-(4-Methoxyphenyl)ethanol (3a)",
      smiles: "COc1ccc([C@@H](C)O)cc1",
      hrms: {
        ionMode: "ESI",
        formula: "C9H12O2Na",
        calcMz: 175.073,
        foundMz: 175.0734,
        ppmError: 2.4,
        rawText: "HRMS (ESI) calcd for C9H12O2Na 175.0730, found 175.0734",
      },
      hplcRetention: {
        retentionTimeMin: 8.42,
        wavelengthNm: 254,
        column: "Chiralpak AD-H",
        mobilePhase: "hexane/i-PrOH = 95:5",
        eePercent: 99.2,
        rawText:
          "Chiral HPLC (Chiralpak AD-H, hexane/i-PrOH = 95:5, UV 254 nm): tR = 8.42 min (major), 10.15 min (minor), 99.2% ee",
      },
    });

    const report = auditPreSubmissionSiCompliance({
      fingerprints: [chiralFp],
      citedPapers: [
        {
          title: "Asymmetric Transfer Hydrogenation of Ketones",
          doi: "10.1021/jacs.5c01234",
          year: 2025,
          authors: ["A. Noyori"],
          isRetracted: false,
        },
        {
          title: "Green Aerobic Oxidation Benchmark",
          doi: "https://doi.org/10.1002/anie.202504321",
          year: 2025,
          isRetracted: false,
        },
      ],
      manuscriptSnippets: [
        "All catalytic reactions were performed in oven-dried Schlenk tubes under dry argon atmosphere.",
        "The authors declare no competing financial interests. Financial disclosure is provided on the separate Title Page.",
      ],
      checkDoubleBlindTerms: ["Prof. Alice Wang", "Lab-704"],
    });

    expect(report.verdict).toBe("ready_to_submit");
    expect(report.readinessScore).toBe(100);
    expect(report.doiCoveragePercent).toBe(100);
    expect(report.retractedCitationCount).toBe(0);
    expect(report.doubleBlindLeakCount).toBe(0);
    expect(report.failingHrmsCompounds).toHaveLength(0);
    expect(report.checks.map((c) => c.status)).toEqual([
      "pass",
      "pass",
      "pass",
      "pass",
      "pass",
    ]);
    expect(report.complianceReportMarkdown).toContain("100 / 100");
    expect(report.complianceReportMarkdown).toContain("ready_to_submit");
  });

  it("2. distinguishes HRMS 2.4 ppm pass vs 8.7 ppm fail under JACS / Angewandte 5.0 ppm guideline and lists exact calcd, found, and ppmError", () => {
    const passingCompound = makeCompleteFingerprint({
      id: "fp-pass-24",
      compoundName: "Compound 2a (2.4 ppm)",
      hrms: {
        ionMode: "ESI-TOF",
        formula: "C6H5O3",
        calcMz: 125.0233,
        foundMz: 125.0236,
        ppmError: 2.4,
        rawText: "HRMS calcd 125.0233, found 125.0236",
      },
    });

    const failingCompound = makeCompleteFingerprint({
      id: "fp-fail-87",
      compoundName: "Compound 2b (8.7 ppm)",
      sourceRef: "[SI p.S9]",
      hrms: {
        ionMode: "ESI-TOF",
        formula: "C18H21NO3",
        calcMz: 299.1521,
        foundMz: 299.1547,
        ppmError: 8.7,
        rawText: "HRMS calcd 299.1521, found 299.1547",
      },
    });

    const report = auditPreSubmissionSiCompliance({
      fingerprints: [passingCompound, failingCompound],
      citedPapers: [
        {
          title: "Reference Catalysis Protocol",
          doi: "10.1021/ol.5c00987",
          year: 2025,
        },
      ],
    });

    const hrmsGate = report.checks.find((c) => c.id === "hrms_5ppm_accuracy");
    expect(hrmsGate?.status).toBe("fail");
    expect(report.verdict).toBe("critical_blockers");
    expect(report.readinessScore).toBeLessThan(70);

    expect(report.compoundDiagnostics[0]?.hrmsStatus).toBe("pass");
    expect(report.compoundDiagnostics[1]?.hrmsStatus).toBe("fail");

    expect(report.failingHrmsCompounds).toHaveLength(1);
    expect(report.failingHrmsCompounds[0]).toMatchObject({
      fingerprintId: "fp-fail-87",
      compoundName: "Compound 2b (8.7 ppm)",
      calcd: 299.1521,
      found: 299.1547,
      ppmError: 8.7,
      absPpmError: 8.7,
      tolerancePpm: 5.0,
    });

    expect(hrmsGate?.findings[0]).toContain("299.1521");
    expect(hrmsGate?.findings[0]).toContain("299.1547");
    expect(hrmsGate?.findings[0]).toContain("8.7 ppm");
    expect(report.complianceReportMarkdown).toContain("299.1521");
    expect(report.complianceReportMarkdown).toContain("299.1547");
    expect(report.complianceReportMarkdown).toContain("8.7 ppm");
  });

  it("3. auto-computes HRMS ppmError when omitted, handles signed negative ppmError, and respects custom hrmsMaxPpmTolerance", () => {
    const autoComputedFp = makeCompleteFingerprint({
      id: "fp-auto-ppm",
      compoundName: "Ketone 4a",
      hrms: {
        calcMz: 250.1234,
        foundMz: 250.1243, // +3.60 ppm
        rawText: "HRMS calcd 250.1234, found 250.1243",
      },
    });

    const negativeOutlierFp = makeCompleteFingerprint({
      id: "fp-neg-ppm",
      compoundName: "Ketone 4b",
      hrms: {
        calcMz: 250.1234,
        foundMz: 250.1218,
        ppmError: -6.4,
        rawText: "HRMS calcd 250.1234, found 250.1218",
      },
    });

    // Under default 5.0 ppm: 3.60 ppm passes, -6.4 ppm fails
    const defaultReport = auditPreSubmissionSiCompliance({
      fingerprints: [autoComputedFp, negativeOutlierFp],
      citedPapers: [],
    });
    expect(defaultReport.compoundDiagnostics[0]?.hrmsStatus).toBe("pass");
    expect(defaultReport.compoundDiagnostics[0]?.absPpmError).toBeCloseTo(
      3.6,
      1,
    );
    expect(defaultReport.compoundDiagnostics[1]?.hrmsStatus).toBe("fail");
    expect(defaultReport.failingHrmsCompounds).toHaveLength(1);

    // Under stricter 3.0 ppm tolerance: 3.60 ppm now also fails
    const strictReport = auditPreSubmissionSiCompliance({
      fingerprints: [autoComputedFp],
      citedPapers: [],
      hrmsMaxPpmTolerance: 3.0,
    });
    expect(
      strictReport.checks.find((c) => c.id === "hrms_5ppm_accuracy")?.status,
    ).toBe("fail");
  });

  it("4. flags missing 13C NMR on a characterized compound as a warning requiring minor revisions", () => {
    const missingC13Fp = makeCompleteFingerprint({
      id: "fp-no-c13",
      compoundName: "5-Formyl-2-furancarboxylic acid (FFCA)",
      c13Nmr: undefined,
    });

    const report = auditPreSubmissionSiCompliance({
      fingerprints: [missingC13Fp],
      citedPapers: [
        {
          title: "Biomass Furans Oxidation",
          doi: "10.1039/d5sc00112a",
          year: 2025,
        },
      ],
    });

    const nmrGate = report.checks.find((c) => c.id === "nmr_completeness");
    expect(nmrGate?.status).toBe("warning");
    expect(nmrGate?.findings[0]).toContain("¹³C NMR");
    expect(report.compoundDiagnostics[0]?.nmrStatus).toBe("warning");
    expect(report.compoundDiagnostics[0]?.hasC13Nmr).toBe(false);
    expect(report.verdict).toBe("minor_revisions_needed");
    expect(report.readinessScore).toBeGreaterThanOrEqual(40);
    expect(report.readinessScore).toBeLessThan(95);
  });

  it("5. flags missing 1H NMR frequency/solvent/integration as warning and total absence of both 1H and 13C NMR as fail", () => {
    const partialH1Fp = makeCompleteFingerprint({
      id: "fp-partial-h1",
      compoundName: "Intermediate 5a",
      h1Nmr: {
        shifts: [{ deltaPpm: 7.28, multiplicity: "m" }],
        rawText: "1H NMR δ 7.28 (m)",
      },
    });

    const warnReport = auditPreSubmissionSiCompliance({
      fingerprints: [partialH1Fp],
      citedPapers: [],
    });
    const warnDiag = warnReport.compoundDiagnostics[0]!;
    expect(warnDiag.nmrStatus).toBe("warning");
    expect(warnDiag.hasH1Frequency).toBe(false);
    expect(warnDiag.hasH1Solvent).toBe(false);
    expect(warnDiag.hasH1Integration).toBe(false);

    const zeroNmrFp = makeCompleteFingerprint({
      id: "fp-zero-nmr",
      compoundName: "Uncharacterized Crude 5b",
      h1Nmr: undefined,
      c13Nmr: undefined,
    });
    const failReport = auditPreSubmissionSiCompliance({
      fingerprints: [zeroNmrFp],
      citedPapers: [],
    });
    expect(
      failReport.checks.find((c) => c.id === "nmr_completeness")?.status,
    ).toBe("fail");
    expect(failReport.verdict).toBe("critical_blockers");
  });

  it("6. triggers immediate red-alert critical blocker when any cited paper is retracted", () => {
    const report = auditPreSubmissionSiCompliance({
      fingerprints: [makeCompleteFingerprint()],
      citedPapers: [
        {
          title: "Verified Selective Oxidation over Au/TiO2",
          doi: "10.1021/acscatal.4c02211",
          year: 2024,
          isRetracted: false,
        },
        {
          title: "Fabricated Room-Temperature Dinitrogen Cleavage Claim",
          doi: "10.1038/s41586-023-99999-z",
          year: 2023,
          isRetracted: true,
        },
      ],
    });

    const refGate = report.checks.find(
      (c) => c.id === "zero_retracted_citations",
    );
    expect(refGate?.status).toBe("fail");
    expect(refGate?.scorePercent).toBe(0);
    expect(report.verdict).toBe("critical_blockers");
    expect(report.retractedCitationCount).toBe(1);
    expect(report.readinessScore).toBeLessThanOrEqual(55);
    expect(report.retractedCitations[0]?.title).toContain(
      "Fabricated Room-Temperature",
    );
    expect(report.complianceReportMarkdown).toContain("撤稿");
    expect(report.complianceReportMarkdown).toContain(
      "10.1038/s41586-023-99999-z",
    );
  });

  it("7. computes DOI coverage percentage, warns on missing DOIs or errata, and converts PublicLookupPaperItem alerts accurately", () => {
    const lookupItems: PublicLookupPaperItem[] = [
      {
        id: "p1",
        title: "Clean OpenAlex Paper",
        authors: ["L. Pauling"],
        year: 2025,
        doi: "https://doi.org/10.1021/jacs.5c00001",
        isOpenAccess: true,
        fullTextSnippets: [],
        matchedSources: ["openalex"],
        matchedQueries: ["catalysis"],
        relevanceScore: 0.95,
      },
      {
        id: "p2",
        title: "Legacy Book Chapter Without DOI",
        authors: ["E. J. Corey"],
        year: 1998,
        isOpenAccess: false,
        fullTextSnippets: [],
        matchedSources: ["crossref"],
        matchedQueries: ["synthesis"],
        relevanceScore: 0.8,
      },
      {
        id: "p3",
        title: "Paper With Minor Publisher Correction",
        authors: ["K. Barry Sharpless"],
        year: 2024,
        doi: "DOI: 10.1002/anie.202400111",
        isOpenAccess: true,
        editorialAlerts: [
          {
            kind: "erratum",
            label: "Corrigendum published",
            source: "crossref",
          },
        ],
        fullTextSnippets: [],
        matchedSources: ["crossref"],
        matchedQueries: ["click"],
        relevanceScore: 0.9,
      },
    ];

    const converted = toComplianceCitedPapers(lookupItems);
    expect(converted[0]?.isRetracted).toBe(false);
    expect(converted[2]?.editorialAlertCount).toBe(1);

    const report = auditPreSubmissionSiCompliance({
      fingerprints: [makeCompleteFingerprint()],
      citedPapers: converted,
    });

    const refGate = report.checks.find(
      (c) => c.id === "zero_retracted_citations",
    );
    expect(refGate?.status).toBe("warning");
    expect(report.doiCoveragePercent).toBeCloseTo(66.7, 1);
    expect(report.missingDoiCount).toBe(1);
    expect(report.verdict).toBe("minor_revisions_needed");
  });

  it("8. audits chiral chromatography retention times, % ee, and UV wavelength completeness while marking achiral compounds not_applicable", () => {
    // Achiral compound without HPLC -> chromatography gate is not_applicable
    const achiralReport = auditPreSubmissionSiCompliance({
      fingerprints: [makeCompleteFingerprint()],
      citedPapers: [],
    });
    expect(
      achiralReport.checks.find((c) => c.id === "chromatography_purity_ee")
        ?.status,
    ).toBe("not_applicable");

    // Chiral compound with incomplete HPLC (missing % ee and UV wavelength) -> warning
    const incompleteChiralFp = makeCompleteFingerprint({
      id: "fp-chiral-inc",
      compoundName: "(S)-2-Phenylpropanoic acid",
      hplcRetention: {
        retentionTimeMin: 11.6,
        column: "Chiralcel OD-H",
        rawText: "HPLC (Chiralcel OD-H): tR = 11.6 min",
      },
    });

    // Chiral compound missing HPLC entirely -> warning
    const unmeasuredChiralFp = makeCompleteFingerprint({
      id: "fp-chiral-none",
      compoundName: "(1R,2S)-Diphenylethane-1,2-diol",
      hplcRetention: undefined,
    });

    const chiralReport = auditPreSubmissionSiCompliance({
      fingerprints: [incompleteChiralFp, unmeasuredChiralFp],
      citedPapers: [],
    });
    const chromGate = chiralReport.checks.find(
      (c) => c.id === "chromatography_purity_ee",
    );
    expect(chromGate?.status).toBe("warning");
    expect(chromGate?.findings).toHaveLength(2);
    expect(chromGate?.findings[0]).toContain("UV");
    expect(chromGate?.findings[0]).toContain("% ee");
  });

  it("9. detects double-blind anonymity leaks across English/Chinese institutions, Grant No., 基金, 大学, 课题组, and custom terms", () => {
    const report = auditPreSubmissionSiCompliance({
      fingerprints: [makeCompleteFingerprint()],
      citedPapers: [
        {
          title: "Catalytic Oxidation Benchmark",
          doi: "10.1021/acscatal.5c00100",
        },
      ],
      manuscriptSnippets: [
        "NMR spectra were recorded at the Instrumentation Center of East China Normal University and Shanghai Institute of Organic Chemistry.",
        "This work was financially supported by Grant No. 22371001 and 国家自然科学基金 (22402088).",
        "催化剂载体前驱体由复旦大学化学系张伟教授课题组提供，特此致谢。",
      ],
      checkDoubleBlindTerms: ["张伟", "ECNU-CatLab"],
    });

    const blindGate = report.checks.find(
      (c) => c.id === "double_blind_anonymity",
    );
    expect(blindGate?.status).toBe("fail");
    expect(report.verdict).toBe("critical_blockers");
    expect(report.doubleBlindLeakCount).toBeGreaterThanOrEqual(6);

    const matchedTokens = report.doubleBlindLeaks.map((l) => l.matchedToken);
    expect(
      matchedTokens.some((t) => t.includes("East China Normal University")),
    ).toBe(true);
    expect(matchedTokens.some((t) => t.includes("Institute"))).toBe(true);
    expect(matchedTokens.some((t) => t.includes("Grant No."))).toBe(true);
    expect(matchedTokens.some((t) => t.includes("基金"))).toBe(true);
    expect(matchedTokens.some((t) => t.includes("复旦大学"))).toBe(true);
    expect(matchedTokens.some((t) => t.includes("课题组"))).toBe(true);
    expect(matchedTokens).toContain("张伟");
  });

  it("10. avoids false-positive double-blind leaks on innocent organogold intermediates (芳基金/烷基金) and non-institutional terms (大学生)", () => {
    const report = auditPreSubmissionSiCompliance({
      fingerprints: [makeCompleteFingerprint()],
      citedPapers: [
        {
          title: "Gold(I) Catalysis Review",
          doi: "10.1021/acs.chemrev.4c00555",
        },
      ],
      manuscriptSnippets: [
        "机理研究表明底物经由芳基金(I)中间体及烷基金配合物发生快速还原消除反应。",
        "该绿色微量合成方案同样适用于本科及大学生综合化学实验教学拓展。",
      ],
    });

    const blindGate = report.checks.find(
      (c) => c.id === "double_blind_anonymity",
    );
    expect(blindGate?.status).toBe("pass");
    expect(report.doubleBlindLeaks).toHaveLength(0);
    expect(report.verdict).toBe("ready_to_submit");
  });

  it("11. integrates end-to-end with extractSpectralFingerprintsFromTexts and generates complete Markdown report", () => {
    const extracted = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[Draft SI p.S2]",
        paperTitle: "Manuscript Draft SI",
        text: [
          "Product 6a",
          "1H NMR (500 MHz, CDCl3) δ 8.12 (d, J = 8.0 Hz, 2H), 7.54 (t, J = 7.6 Hz, 3H).",
          "13C NMR (126 MHz, CDCl3) δ 167.4, 133.2, 130.1, 128.5.",
          "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C7H7O2 123.0441; found 123.0452.",
        ].join("\n"),
      },
    ]);

    expect(extracted).toHaveLength(1);
    const report = auditPreSubmissionSiCompliance({
      fingerprints: extracted,
      citedPapers: [],
    });

    // (123.0452 - 123.0441) / 123.0441 * 1e6 = 8.94 ppm > 5.0 ppm
    expect(report.verdict).toBe("critical_blockers");
    expect(report.failingHrmsCompounds).toHaveLength(1);
    expect(report.failingHrmsCompounds[0]?.absPpmError).toBeCloseTo(8.94, 1);
    expect(report.complianceReportMarkdown).toContain(
      "# 投稿前 SI 谱学与参考文献合规自检报告",
    );
    expect(report.complianceReportMarkdown).toContain("123.0441");
    expect(report.complianceReportMarkdown).toContain("123.0452");
  });

  it("12. handles empty inputs gracefully with zero hallucination and formats helper utilities deterministically", () => {
    const emptyReport = auditPreSubmissionSiCompliance({
      fingerprints: [],
      citedPapers: [],
      manuscriptSnippets: [],
    });

    expect(emptyReport.readinessScore).toBe(0);
    expect(emptyReport.verdict).toBe("minor_revisions_needed");
    expect(
      emptyReport.checks.every((c) => c.status === "not_applicable"),
    ).toBe(true);
    expect(emptyReport.compoundDiagnostics).toHaveLength(0);
    expect(emptyReport.failingHrmsCompounds).toHaveLength(0);

    expect(normalizeDoiIdentifier("https://doi.org/10.1021/jacs.5c00123")).toBe(
      "10.1021/jacs.5c00123",
    );
    expect(normalizeDoiIdentifier("not-a-doi")).toBeUndefined();
    expect(formatExactMass(125.02)).toBe("125.0200");
    expect(formatExactMass(125.02335)).toBe("125.02335");
  });
});
