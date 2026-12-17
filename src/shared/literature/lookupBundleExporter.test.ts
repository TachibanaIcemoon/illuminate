import { describe, expect, it } from "vitest";
import type {
  CompoundSpectralFingerprint,
  LiteratureVsMeasuredDiagnosis,
} from "./advancedLookupContracts.js";
import {
  formatAcademicCitationBatch,
  parseRawBibliographyInput,
} from "./citationFormatter.js";
import {
  LOOKUP_EVIDENCE_BUNDLE_FILENAMES,
  REACTION_CONDITIONS_CSV_HEADERS,
  UTF8_BOM,
  buildLookupResearchEvidenceBundle,
  escapeRfc4180CsvCell,
  formatLookupProvenanceTag,
  formatReactionConditionsCsv,
  formatSotaVsMeasuredDiagnosisMarkdown,
  formatSpectralFingerprintsMarkdown,
  type LookupBundlePaperInput,
} from "./lookupBundleExporter.js";
import type {
  ExtractedReactionConditionRow,
  PublicPaperLookupResponse,
} from "./publicLookupTypes.js";

const samplePapers: readonly LookupBundlePaperInput[] = [
  {
    id: "paper-1",
    title: "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Au-Pd/TiO2",
    authors: ["John A. Smith", "Alice B. Doe"],
    journal: "ACS Catalysis",
    year: 2024,
    volume: "14",
    issue: "3",
    pages: "1420-1431",
    doi: "https://doi.org/10.1021/acscatal.4c00111",
    isOpenAccess: true,
    citationCount: 37,
    summaryPoint: "在 90 °C 水相体系中实现 96.5% DFF 选择性。",
  },
  {
    id: "paper-2",
    title: "Photocatalytic Biomass Valorization Under Visible Light",
    authors: ["王明", "李华"],
    journal: "催化学报",
    year: 2023,
    isOpenAccess: false,
  },
];

const sampleConditions: readonly ExtractedReactionConditionRow[] = [
  {
    sourceRef: "[#1]",
    paperTitle: 'Selective Aerobic Oxidation of "HMF", Part I',
    doi: "https://doi.org/10.1021/acscatal.4c00111",
    paperId: "paper-1",
    pageNumber: 4,
    substrateToProduct: "HMF → DFF",
    catalyst: "Au-Pd/TiO2",
    catalystLoading: "2.5 mol%",
    catalystLoadingMolPercent: 2.5,
    solvent: "MeCN / H2O",
    temperatureC: 90,
    temperatureRaw: "90 °C",
    timeHours: 4,
    timeRaw: "4 h",
    lightWavelengthNm: 450,
    lightOrOxidant: "450 nm · 1 atm O2",
    analyticalMethod: "HPLC / GC-MS",
    yieldOrSelectivity: "94.2% yield, 96.5% selectivity",
    evidenceSnippet:
      'Reaction carried out with "Au-Pd/TiO2" (2.5 mol%), MeCN/H2O,\n90 °C for 4 h affording 94.2% yield.',
  },
  {
    sourceRef: "[p.6]",
    paperTitle: "Cryogenic Control Experiment",
    temperatureC: 0,
    temperatureRaw: "0 °C (ice bath)",
    evidenceSnippet: "Control run at 0 °C showed minimal conversion.",
  },
  {
    sourceRef: "3",
    paperTitle: "Low-Temperature Lithiation Step",
    pageNumber: 12,
    temperatureC: -78,
    temperatureRaw: "-78 °C",
    evidenceSnippet: "Cooled to -78 °C in dry ice/acetone.",
  },
];

const sampleFingerprints: readonly CompoundSpectralFingerprint[] = [
  {
    id: "fp-dff",
    compoundName: "2,5-Diformylfuran (DFF)",
    smiles: "O=CC1=CC=C(C=O)O1",
    sourceRef: "[#1]",
    paperId: "paper-1",
    paperTitle: "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Au-Pd/TiO2",
    pageNumber: 14,
    h1Nmr: {
      frequencyMhz: 400,
      solvent: "CDCl3",
      shifts: [
        {
          deltaPpm: 9.86,
          multiplicity: "s",
          integrationH: 2,
          assignment: "CHO",
        },
        {
          deltaPpm: 7.34,
          multiplicity: "d",
          couplingHz: [3.6],
          integrationH: 2,
          assignment: "furan-CH",
        },
      ],
      rawText: "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H, CHO), 7.34 (d, J = 3.6 Hz, 2H, furan-CH)",
    },
    c13Nmr: {
      frequencyMhz: 101,
      solvent: "CDCl3",
      shiftsPpm: [179.2, 154.3, 119.4],
      rawText: "13C NMR (101 MHz, CDCl3) δ 179.2, 154.3, 119.4",
    },
    hrms: {
      ionMode: "ESI-TOF [M + H]+",
      formula: "C6H5O3+",
      calcMz: 125.0233,
      foundMz: 125.0236,
      ppmError: 2.4,
      rawText: "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3+ 125.0233; found 125.0236",
    },
    irCm1: [1682, 1519, 1024],
    hplcRetention: {
      retentionTimeMin: 6.42,
      wavelengthNm: 284,
      column: "Chiralpak AD-H",
      mobilePhase: "Hexane/iPrOH (90:10)",
      eePercent: 98.5,
      rawText: "HPLC (Chiralpak AD-H, Hexane/iPrOH 90:10, 284 nm): tR = 6.42 min (98.5% ee)",
    },
  },
  {
    id: "fp-sparse",
    compoundName: "Intermediate Radical Adduct | 3b",
    sourceRef: "[#2] [p.8]",
    paperTitle: "Photocatalytic Biomass Valorization Under Visible Light",
    pageNumber: 8,
    hrms: {
      foundMz: 243.1018,
      rawText: "HRMS m/z found 243.1018",
    },
  },
];

const sampleDiagnosis: LiteratureVsMeasuredDiagnosis = {
  topicTitle: "HMF 选择性氧化制备 DFF",
  literatureBestYield: 94.2,
  literatureBestRef: "[#1]",
  literatureBestConditionSummary: "Au-Pd/TiO2, MeCN/H2O, 90 °C, 4 h",
  measuredBestYield: 96.8,
  measuredBestRunId: "EXP-2026-09",
  measuredBestConditionSummary: "Au-Pd/TiO2, MeCN/H2O, 95 °C, 3.5 h",
  yieldDeltaPercent: 2.6,
  status: "surpassed_sota",
  diagnosticInsights: [
    "实测最优批次 EXP-2026-09 产率较文献最高报道 [#1] 提升 +2.6%。",
    "反应时间由 4 h 缩短至 3.5 h，抑制了过氧化副产物 FDCA 的生成。",
  ],
  discussionDraftParagraph:
    "Compared with the state-of-the-art Au-Pd/TiO2 benchmark [#1] (94.2% yield at 90 °C for 4 h), our optimized run EXP-2026-09 achieved 96.8% yield (+2.6%) within 3.5 h.",
  literaturePoints: [
    {
      id: "lit-1",
      sourceRef: "[#1]",
      paperTitle: "Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Au-Pd/TiO2",
      doi: "10.1021/acscatal.4c00111",
      catalyst: "Au-Pd/TiO2",
      solvent: "MeCN / H2O",
      temperatureC: 90,
      timeHours: 4,
      yieldPercent: 94.2,
      selectivityPercent: 96.5,
    },
  ],
  measuredPoints: [
    {
      runId: "EXP-2026-09",
      label: "Round 2 Best",
      source: "optimization",
      catalyst: "Au-Pd/TiO2",
      solvent: "MeCN / H2O",
      temperatureC: 95,
      timeHours: 3.5,
      yieldPercent: 96.8,
      selectivityPercent: 97.9,
    },
  ],
};

describe("lookupBundleExporter", () => {
  it("builds a complete, deterministic 7-file evidence bundle when SOTA diagnosis is provided", () => {
    const frozenInput = Object.freeze({
      query: "HMF 选择性氧化制备 DFF",
      executedQueries: [
        "HMF selective oxidation to DFF catalyst",
        "5-hydroxymethylfurfural aerobic oxidation 2,5-diformylfuran",
      ],
      retrievedAtIso: "2026-12-17T12:00:00Z",
      traces: [
        {
          source: "openalex" as const,
          query: "HMF selective oxidation to DFF catalyst",
          status: "ok" as const,
          count: 15,
          durationMs: 310,
        },
        {
          source: "crossref" as const,
          query: "HMF selective oxidation to DFF catalyst",
          status: "ok" as const,
          count: 10,
          durationMs: 280,
        },
      ],
      totalRawHits: 25,
      deduplicatedCount: 19,
      openAccessCount: 11,
      retractedOrAlertCount: 0,
      selectedPapers: samplePapers,
      reactionConditions: sampleConditions,
      spectralFingerprints: sampleFingerprints,
      sotaDiagnosis: sampleDiagnosis,
      citationStyle: "gbt7714" as const,
    });

    const bundleA = buildLookupResearchEvidenceBundle(frozenInput);
    const bundleB = buildLookupResearchEvidenceBundle(frozenInput);

    expect(bundleA).toEqual(bundleB);
    expect(bundleA.map((f) => f.filename)).toEqual([
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.prismaReport,
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.reactionConditionsCsv,
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.spectralFingerprints,
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.sotaDiagnosis,
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.referencesBibtex,
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.referencesRis,
      LOOKUP_EVIDENCE_BUNDLE_FILENAMES.referencesCslJson,
    ]);
    expect(bundleA.map((f) => f.mimeType)).toEqual([
      "text/markdown;charset=utf-8",
      "text/csv;charset=utf-8",
      "text/markdown;charset=utf-8",
      "text/markdown;charset=utf-8",
      "application/x-bibtex;charset=utf-8",
      "application/x-research-info-systems;charset=utf-8",
      "application/json;charset=utf-8",
    ]);

    const prismaFile = bundleA[0];
    expect(prismaFile.content).toContain("# 文献检索方法学与证据综述报告：HMF 选择性氧化制备 DFF");
    expect(prismaFile.content).toContain("- **检索日期**：2026-12-17");
    expect(prismaFile.content).toContain("| 1. 多源公开数据库原始命中（Identification） | 25 篇 |");
    expect(prismaFile.content).toContain("| openalex | `HMF selective oxidation to DFF catalyst` | ok | 15 | 310 |");
    expect(prismaFile.content).toContain("在 90 °C 水相体系中实现 96.5% DFF 选择性。");
  });

  it("omits 04-SOTA-vs-Measured-Diagnosis.md when sotaDiagnosis is not provided while preserving canonical 01..07 filenames", () => {
    const lookupResponse: PublicPaperLookupResponse = {
      query: "CO2 electroreduction Cu single atom",
      executedQueries: ["CO2 electroreduction Cu single atom"],
      sourcesQueried: ["openalex", "europepmc"],
      items: [
        {
          id: "oa-1",
          title: "Cu-N4 Single-Atom Sites for CO2 Electroreduction",
          authors: ["Lin Chen", "Sarah Connor"],
          year: 2025,
          journal: "Nature Catalysis",
          doi: "10.1038/s41929-025-00001-x",
          isOpenAccess: true,
          isRetracted: false,
          fullTextSnippets: [],
          matchedSources: ["openalex"],
          matchedQueries: ["CO2 electroreduction Cu single atom"],
          relevanceScore: 0.96,
        },
      ],
      traces: [
        {
          source: "openalex",
          query: "CO2 electroreduction Cu single atom",
          status: "ok",
          count: 8,
          durationMs: 245,
        },
      ],
      totalRawHits: 8,
      deduplicatedCount: 8,
      openAccessCount: 6,
      retractedOrAlertCount: 0,
      durationMs: 250,
    };

    const bundle = buildLookupResearchEvidenceBundle({
      retrievedAtIso: "2026-12-17T00:00:00Z",
      lookupResponse,
    });

    expect(bundle).toHaveLength(6);
    expect(bundle.map((f) => f.filename)).toEqual([
      "01-PRISMA-Retrieval-Report.md",
      "02-Reaction-Conditions.csv",
      "03-SI-Spectral-Fingerprints.md",
      "05-Verified-References.bib",
      "06-Verified-References.ris",
      "07-Verified-References.csl.json",
    ]);
    expect(
      bundle.some((f) => f.filename === "04-SOTA-vs-Measured-Diagnosis.md"),
    ).toBe(false);
    expect(bundle[0].content).toContain("Cu-N4 Single-Atom Sites for CO2 Electroreduction");
  });

  it("formats 02-Reaction-Conditions.csv with UTF-8 BOM, strict RFC 4180 CRLF quoting, 0/-78 °C preservation, and [#N]/[p.X] provenance", () => {
    expect(formatLookupProvenanceTag("[#1]", 4, 1)).toBe("[#1] [p.4]");
    expect(formatLookupProvenanceTag("[p.6]", 6, 2)).toBe("[p.6]");
    expect(formatLookupProvenanceTag("[#2] [p.8]", 8, 2)).toBe("[#2] [p.8]");
    expect(formatLookupProvenanceTag("3", 12, 3)).toBe("[#3] [p.12]");
    expect(formatLookupProvenanceTag("", undefined, 5)).toBe("[#5]");

    expect(escapeRfc4180CsvCell(undefined)).toBe("");
    expect(escapeRfc4180CsvCell(Number.NaN)).toBe("");
    expect(escapeRfc4180CsvCell(0)).toBe("0");
    expect(escapeRfc4180CsvCell(-78)).toBe("-78");
    expect(escapeRfc4180CsvCell('Catalyst "A", 5 mol%')).toBe(
      '"Catalyst ""A"", 5 mol%"',
    );

    const csv = formatReactionConditionsCsv(sampleConditions);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.charCodeAt(0)).toBe(0xfeff);

    const withoutBom = csv.slice(1);
    // Must end with CRLF and contain header + 3 records (note record 1 has an embedded \n inside quotes)
    expect(withoutBom.endsWith("\r\n")).toBe(true);
    const crlfRecords = withoutBom.trimEnd().split("\r\n");
    expect(crlfRecords).toHaveLength(4);
    expect(crlfRecords[0]).toBe(REACTION_CONDITIONS_CSV_HEADERS.join(","));

    // Row 1: [#1] [p.4], escaped quotes and commas, embedded LF preserved inside quoted field
    expect(crlfRecords[1]).toContain(
      '[#1] [p.4],[#1],4,"Selective Aerobic Oxidation of ""HMF"", Part I",10.1021/acscatal.4c00111,paper-1,HMF → DFF,Au-Pd/TiO2,2.5 mol%,2.5,MeCN / H2O,90,90 °C,4,4 h,450,450 nm · 1 atm O2,HPLC / GC-MS,"94.2% yield, 96.5% selectivity"',
    );
    expect(crlfRecords[1]).toContain(
      '"Reaction carried out with ""Au-Pd/TiO2"" (2.5 mol%), MeCN/H2O,\n90 °C for 4 h affording 94.2% yield."',
    );

    // Row 2: [p.6] is not duplicated as "[p.6] [p.6]", numeric 0 °C is preserved, missing optional numbers are empty ""
    expect(crlfRecords[2]).toBe(
      "[p.6],[p.6],,Cryogenic Control Experiment,,,,,,,,0,0 °C (ice bath),,,,,,,Control run at 0 °C showed minimal conversion.",
    );
    expect(crlfRecords[2]).not.toMatch(/undefined|null|NaN/);

    // Row 3: numeric -78 °C and normalized [#3] [p.12]
    expect(crlfRecords[3]).toContain("[#3] [p.12],3,12,Low-Temperature Lithiation Step");
    expect(crlfRecords[3]).toContain(",-78,-78 °C,");
  });

  it("formats 03-SI-Spectral-Fingerprints.md with all 5 modalities when present and never fabricates omitted peaks or SMILES", () => {
    const md = formatSpectralFingerprintsMarkdown(sampleFingerprints, {
      topicTitle: "HMF 氧化表征",
    });

    expect(md).toContain("# SI 化合物谱学指纹图谱汇总：HMF 氧化表征");
    expect(md).toContain("- **提取化合物总数**：2");

    // Compound 1 has all 5 modalities + SMILES
    expect(md).toContain("### 1. 2,5-Diformylfuran (DFF) ([#1] [p.14])");
    expect(md).toContain("- **SMILES**：`O=CC1=CC=C(C=O)O1`");
    expect(md).toContain(
      "- **1H NMR (400 MHz, CDCl3)**：δ 9.86 (s, 2H, CHO), 7.34 (d, J = 3.6 Hz, 2H, furan-CH)",
    );
    expect(md).toContain("- **13C NMR (101 MHz, CDCl3)**：δ 179.2, 154.3, 119.4");
    expect(md).toContain(
      "- **HRMS**：离子模式: ESI-TOF [M + H]+ · 分子式: C6H5O3+ · 理论值 calcd m/z = 125.0233 · 实测值 found m/z = 125.0236 · 误差 = +2.4 ppm",
    );
    expect(md).toContain("- **IR**：νmax 1682, 1519, 1024 cm⁻¹");
    expect(md).toContain(
      "- **HPLC tR**：tR = 6.42 min · 检测波长 284 nm · 色谱柱 Chiralpak AD-H · 流动相 Hexane/iPrOH (90:10) · 98.5% ee",
    );

    // Compound 2 only has HRMS foundMz; pipe in name is escaped in table, and missing modalities/SMILES are never fabricated
    expect(md).toContain(
      "| 2 | Intermediate Radical Adduct \\| 3b | [#2] [p.8] | — | — | found 243.1018 | — | — |",
    );
    const secondCardSlice = md.slice(
      md.indexOf("### 2. Intermediate Radical Adduct | 3b ([#2] [p.8])"),
    );
    expect(secondCardSlice).toContain("- **HRMS**：实测值 found m/z = 243.1018");
    expect(secondCardSlice).not.toContain("**SMILES**");
    expect(secondCardSlice).not.toContain("**1H NMR");
    expect(secondCardSlice).not.toContain("**13C NMR");
    expect(secondCardSlice).not.toContain("**IR**");
    expect(secondCardSlice).not.toContain("**HPLC tR**");
    expect(md).not.toMatch(/undefined|NaN/);

    // Empty fingerprints list produces clean zero-fabrication notice
    const emptyMd = formatSpectralFingerprintsMarkdown([]);
    expect(emptyMd).toContain("- **提取化合物总数**：0");
    expect(emptyMd).toContain("_当前会话未检出结构化 SI 化合物谱学指纹条目。_");
  });

  it("formats 04-SOTA-vs-Measured-Diagnosis.md across positive delta, negative gap, and no_measured_data states", () => {
    const surpassedMd = formatSotaVsMeasuredDiagnosisMarkdown(sampleDiagnosis);
    expect(surpassedMd).toContain("已超越文献 SOTA (surpassed_sota)");
    expect(surpassedMd).toContain("94.2% ([#1]) — Au-Pd/TiO2, MeCN/H2O, 90 °C, 4 h");
    expect(surpassedMd).toContain("96.8%（实验批次 `EXP-2026-09`）");
    expect(surpassedMd).toContain("**产率差值 (Yield Delta, 实测 − 文献 SOTA)**：+2.6%");
    expect(surpassedMd).toContain(
      "- 实测最优批次 EXP-2026-09 产率较文献最高报道 [#1] 提升 +2.6%。",
    );
    expect(surpassedMd).toContain(
      "> Compared with the state-of-the-art Au-Pd/TiO2 benchmark [#1]",
    );

    const noMeasuredMd = formatSotaVsMeasuredDiagnosisMarkdown({
      topicTitle: "无实测对照测试",
      literatureBestYield: 91.0,
      literatureBestRef: "[#2]",
      literatureBestConditionSummary: "Pd/C, 80 °C, 6 h",
      status: "no_measured_data",
      diagnosticInsights: ["当前项目尚未录入实测产率数据。"],
      discussionDraftParagraph: "Literature benchmark [#2] reports 91% yield.",
      literaturePoints: [],
      measuredPoints: [],
    });
    expect(noMeasuredMd).toContain("暂无本地实测数据 (no_measured_data)");
    expect(noMeasuredMd).toContain("- **本地实测最优产率**：—（暂无本地实测记录）");
    expect(noMeasuredMd).toContain(
      "- **产率差值 (Yield Delta, 实测 − 文献 SOTA)**：—（暂无实测对比值）",
    );
    expect(noMeasuredMd).not.toMatch(/undefined|NaN/);
  });

  it("formats 05..07 verified reference exports via formatAcademicCitationBatch and supports excludeRetractedReferences", () => {
    const retractedPaper: LookupBundlePaperInput = {
      id: "paper-retracted",
      title: "Retracted Fake Room-Temperature Superconductor Claim",
      authors: ["R. Dias"],
      journal: "Nature",
      year: 2023,
      doi: "10.1038/s41586-023-99999-z",
      isRetracted: true,
    };

    const bundle = buildLookupResearchEvidenceBundle({
      query: "Catalysis verification",
      retrievedAtIso: "2026-12-17T00:00:00Z",
      selectedPapers: [...samplePapers, retractedPaper],
      excludeRetractedReferences: true,
    });

    const prismaMd = bundle.find(
      (f) => f.filename === "01-PRISMA-Retrieval-Report.md",
    )!;
    const bibFile = bundle.find(
      (f) => f.filename === "05-Verified-References.bib",
    )!;
    const risFile = bundle.find(
      (f) => f.filename === "06-Verified-References.ris",
    )!;
    const cslFile = bundle.find(
      (f) => f.filename === "07-Verified-References.csl.json",
    )!;

    // PRISMA report still flags the 1 retracted alert in screening audit
    expect(prismaMd.content).toContain("| 4. 撤稿 / 勘误风险标记（Editorial Alerts） | 1 篇 |");
    expect(prismaMd.content).toContain("⚠️ **[已撤稿预警]**");

    // 05..07 Verified References exclude the retracted item and match formatAcademicCitationBatch
    expect(bibFile.content).toBe(formatAcademicCitationBatch(samplePapers, "bibtex"));
    expect(risFile.content).toBe(formatAcademicCitationBatch(samplePapers, "ris"));
    expect(cslFile.content).toBe(formatAcademicCitationBatch(samplePapers, "csljson"));
    expect(bibFile.content).not.toContain("99999-z");

    // Round-trip verification of generated BibTeX, RIS, and CSL-JSON
    const parsedFromBib = parseRawBibliographyInput(bibFile.content);
    expect(parsedFromBib).toHaveLength(2);
    expect(parsedFromBib[0].parsedDoi).toBe("10.1021/acscatal.4c00111");

    const parsedFromRis = parseRawBibliographyInput(risFile.content);
    expect(parsedFromRis).toHaveLength(2);
    expect(parsedFromRis[1].parsedTitle).toBe(
      "Photocatalytic Biomass Valorization Under Visible Light",
    );

    const parsedCsl = JSON.parse(cslFile.content) as Array<Record<string, unknown>>;
    expect(parsedCsl).toHaveLength(2);
    expect(parsedCsl[0].DOI).toBe("10.1021/acscatal.4c00111");
    expect(parsedCsl[1].DOI).toBeUndefined();
    expect(parsedCsl[1].volume).toBeUndefined();
  });
});
