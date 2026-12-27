import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  getBlindReviewState,
  setBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureWatchDigest,
  LookupZoteroSyncCommitResult,
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncItemInput,
  MeasuredExperimentPoint,
} from "../../shared/literature/advancedLookupContracts";
import type {
  ExtractedReactionConditionRow,
  PublicLookupPaperItem,
} from "../../shared/literature/publicLookupTypes";
import {
  LookupSiAndTableCard,
  LookupZoteroSyncCard,
  buildClientFallbackZoteroDryRun,
  type LookupSiSourceInput,
} from "./LookupSiAndZoteroPanel";
import {
  LookupSotaBenchmarkCard,
  LookupTopicWatchBar,
} from "./LookupWatchAndSotaPanel";
import {
  clearProjectWatchStore,
  upsertWatchSubscription,
} from "./topicWatchStore";

const TEST_PROJECT_ID = "proj-blind-review-guard";

const REQUIRED_CUSTOM_TERMS = [
  "复旦课题组",
  "Fudan Catalysis Lab",
  "Zhang San",
] as const;

function makePublicPaperItem(
  overrides: Partial<PublicLookupPaperItem> & { id: string; title: string },
): PublicLookupPaperItem {
  return {
    authors: ["Avelino Corma", "Matthias Beller"],
    year: 2026,
    journal: "ACS Catalysis",
    doi: "10.1021/acscatal.6c00999",
    isOpenAccess: true,
    fullTextSnippets: [],
    matchedSources: ["openalex", "crossref"],
    matchedQueries: ["HMF selective oxidation DFF"],
    relevanceScore: 0.96,
    ...overrides,
  };
}

function assertNoForbiddenTerms(
  html: string,
  forbiddenTerms: readonly string[],
): void {
  const lowerHtml = html.toLowerCase();
  for (const term of forbiddenTerms) {
    expect(html).not.toContain(term);
    expect(lowerHtml).not.toContain(term.toLowerCase());
  }
}

describe("lookupBlindReviewGuard — blind-review SSR scrubbing across advanced /lookup panels", () => {
  beforeEach(() => {
    clearProjectWatchStore(TEST_PROJECT_ID);
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    clearProjectWatchStore(TEST_PROJECT_ID);
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. scrubs custom lab/author terms and Chinese/English universities across LookupTopicWatchBar subscription pills, title tooltips, and aria-labels", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    upsertWatchSubscription({
      projectId: TEST_PROJECT_ID,
      kind: "topic",
      label: "复旦课题组 · 复旦大学化学系 HMF 选择性氧化追踪",
      queryOrIdentifier:
        "Fudan Catalysis Lab HMF oxidation at Fudan University",
      intervalHours: 168,
    });
    upsertWatchSubscription({
      projectId: TEST_PROJECT_ID,
      kind: "author",
      label: "导师 Zhang San (0000-0002-1825-0097) · East China Normal University",
      queryOrIdentifier: "Zhang San 0000-0002-1825-0097",
      intervalHours: 168,
    });
    upsertWatchSubscription({
      projectId: TEST_PROJECT_ID,
      kind: "journal",
      label: "浙江大学化学系 重点追踪期刊 ACS Catalysis (2155-5435)",
      queryOrIdentifier: "2155-5435 Fudan Catalysis Lab",
      intervalHours: 24,
    });

    const html = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, {
        projectId: TEST_PROJECT_ID,
        currentQuery: "HMF selective oxidation DFF",
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-watch-panel"');
    expect(html).toContain('data-testid="paper-lookup-watch-sub-pill"');
    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
      "East China Normal University",
      "浙江大学",
    ]);

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Scientific identifiers (ORCID, ISSN, chemical acronyms, venue) remain intact
    expect(html).toContain("0000-0002-1825-0097");
    expect(html).toContain("2155-5435");
    expect(html).toContain("HMF");
    expect(html).toContain("ACS Catalysis");
  });

  it("2. scrubs expanded 《项目课题追踪新文献简报》 items and Markdown digest while preserving generic 大学生 competition terms", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const sub = upsertWatchSubscription({
      projectId: TEST_PROJECT_ID,
      kind: "topic",
      label: "复旦课题组 & Fudan Catalysis Lab 联合追踪",
      queryOrIdentifier: "HMF selective oxidation DFF",
    });

    const oaItem = makePublicPaperItem({
      id: "watch-blind-1",
      title:
        "全国大学生化学实验创新设计竞赛：复旦大学化学系与 Fudan Catalysis Lab (Zhang San) HMF 催化氧化方案",
      journal: "Fudan University Catalysis Letters · 复旦课题组专栏",
      doi: "10.1021/acscatal.6c00999",
      isOpenAccess: true,
    });
    const retractedItem = makePublicPaperItem({
      id: "watch-blind-2",
      title:
        "Retracted Benchmark from University of Science and 复旦课题组 (Zhang San)",
      journal: "北京大学化学学院通讯",
      doi: "10.1002/cssc.202500888",
      isOpenAccess: false,
      isRetracted: true,
    });

    const digest: LiteratureWatchDigest = {
      projectId: TEST_PROJECT_ID,
      generatedAt: 1_760_000_000_000,
      totalSubscriptionsChecked: 1,
      totalNewCount: 2,
      entries: [
        {
          subscriptionId: sub.id,
          label: "复旦课题组 & Fudan Catalysis Lab (Zhang San)",
          kind: "topic",
          newItems: [oaItem, retractedItem],
        },
      ],
      digestMarkdown: [
        "# 《项目课题追踪新文献简报》",
        "",
        "- **课题归属**：复旦课题组 / Fudan Catalysis Lab（负责人：Zhang San，复旦大学智慧教学实验室 / Fudan University）",
        "- **赛事说明**：面向全国大学生化学实验创新设计竞赛与本科大学生科研训练，严禁泄露高校署名。",
        "",
        "| 序号 | 课题组备注 | 对标结论 |",
        "| --- | --- | --- |",
        "| 1 | 复旦课题组 Zhang San 复核 | HMF -> DFF 选择性 98.5% |",
        "| 2 | Fudan Catalysis Lab @ East China Normal University | 已标记撤稿预警 |",
      ].join("\n"),
    };

    const html = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, {
        projectId: TEST_PROJECT_ID,
        initialDigest: digest,
        initialDigestExpanded: true,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-watch-digest"');
    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
      "University of Science",
      "北京大学",
      "East China Normal University",
    ]);

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Non-institution "大学生" terms and factual scientific badges/DOIs must not be over-redacted
    expect(html).toContain("全国大学生化学实验创新设计竞赛");
    expect(html).toContain("本科大学生科研训练");
    expect(html).toContain("10.1021/acscatal.6c00999");
    expect(html).toContain("OA 开放全文");
    expect(html).toContain("⚠️ 已撤稿");
  });

  it("3. scrubs LookupSotaBenchmarkCard SVG tooltips, measured marker labels, condition summaries, diagnostic insights, and Discussion draft paragraph", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const extractedConditions: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1 p.4]",
        paperTitle:
          "Aerobic Oxidation of HMF Reported by Fudan University and 复旦课题组",
        doi: "10.1021/acscatal.5c01111",
        catalyst: "Au-Pd/TiO2 (Fudan Catalysis Lab Reference)",
        solvent: "DMF",
        temperatureC: 100,
        timeHours: 6,
        yieldOrSelectivity: "92.5% yield, 95.0% selectivity",
        evidenceSnippet:
          "Au-Pd/TiO2 (Fudan Catalysis Lab Reference) in DMF at 100 °C gave 92.5% yield.",
      },
      {
        sourceRef: "[#2 p.6]",
        paperTitle: "CuBr2/TEMPO Protocol Annotated by Zhang San",
        doi: "10.1039/d5gc00222a",
        catalyst: "CuBr2/TEMPO (复旦大学化学系对照)",
        solvent: "MeCN",
        temperatureC: 80,
        timeHours: 4,
        yieldOrSelectivity: "88.0% yield",
        evidenceSnippet: "88.0% yield in MeCN at 80 °C.",
      },
    ];

    const measuredPoints: MeasuredExperimentPoint[] = [
      {
        runId: "RUN-Zhang-San-01",
        label: "复旦课题组 Zhang San 温和优选批次 (复旦大学化学系)",
        source: "optimization",
        catalyst: "MnO2-CeO2 (Fudan Catalysis Lab, Fudan University)",
        solvent: "H2O",
        temperatureC: 60,
        timeHours: 2,
        yieldPercent: 96.4,
        selectivityPercent: 98.5,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: TEST_PROJECT_ID,
        topicQuery:
          "复旦课题组 & Fudan Catalysis Lab HMF 选择性氧化制备 DFF (Zhang San · 复旦大学 / Fudan University)",
        extractedConditions,
        initialMeasuredPoints: measuredPoints,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-sota-card"');
    expect(html).toContain('data-testid="paper-lookup-sota-svg"');
    expect(html).toContain('data-testid="paper-lookup-sota-diamond"');
    expect(html).toContain('data-testid="paper-lookup-measured-circle"');
    expect(html).toContain("🏆 已超越文献 SOTA");

    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
    ]);

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Quantitative metrics and citation provenance remain 100% accurate
    expect(html).toContain("92.5%");
    expect(html).toContain("96.4%");
    expect(html).toContain("+3.9%");
    expect(html).toContain("[#1 p.4]");
    expect(html).toContain("MnO2-CeO2");
    expect(html).toContain("Au-Pd/TiO2");
  });

  it("4. enforces zero-hallucination percentage parsing and full scrubbing in LookupSotaBenchmarkCard across no_measured_data and gap_identified states", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const conditionsWithUngroundedRows: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1 p.3]",
        paperTitle: "Grounded Catalysis Benchmark at Fudan University",
        catalyst: "Ru/CeO2 (复旦课题组基准)",
        solvent: "H2O",
        temperatureC: 80,
        timeHours: 3,
        yieldOrSelectivity: "94.0% yield",
        evidenceSnippet: "Ru/CeO2 afforded 94.0% yield in water.",
      },
      {
        sourceRef: "[#2 p.5]",
        paperTitle: "Qualitative Note by Zhang San at Fudan Catalysis Lab",
        catalyst: "Pt/C (Zhang San)",
        temperatureC: 90,
        // Missing '%' symbol: must NOT be fabricated into a SOTA percentage point
        yieldOrSelectivity:
          "high conversion reported by Zhang San at Fudan Catalysis Lab without percent sign",
        evidenceSnippet: "Qualitative observation only.",
      },
      {
        sourceRef: "[#3 p.7]",
        paperTitle: "Out-of-Range OCR Artifact from 复旦大学化学系",
        catalyst: "Pd/C",
        temperatureC: 110,
        // >100% invalid yield: must be rejected by zero-hallucination guard
        yieldOrSelectivity: "138% yield",
        evidenceSnippet: "Corrupted OCR token.",
      },
    ];

    const noMeasuredHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: TEST_PROJECT_ID,
        topicQuery: "Zhang San @ 复旦课题组 HMF 氧化基线 (East China Normal University)",
        extractedConditions: conditionsWithUngroundedRows,
        initialMeasuredPoints: [],
      }),
    );

    expect(noMeasuredHtml).toContain("📊 待关联本项目实测数据");
    const diamondMatches =
      noMeasuredHtml.match(/data-testid="paper-lookup-sota-diamond"/g) ?? [];
    expect(diamondMatches).toHaveLength(1);
    expect(noMeasuredHtml).not.toContain("138%");
    assertNoForbiddenTerms(noMeasuredHtml, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
      "East China Normal University",
    ]);

    const gapHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: TEST_PROJECT_ID,
        topicQuery: "Fudan Catalysis Lab & 复旦课题组 初筛课题",
        extractedConditions: conditionsWithUngroundedRows,
        initialMeasuredPoints: [
          {
            runId: "RUN-Zhang-San-Gap",
            label: "Zhang San 初筛样品 (复旦大学材料学院)",
            source: "spectrum",
            catalyst: "FeCl3 (Fudan Catalysis Lab)",
            solvent: "DMF",
            temperatureC: 50,
            timeHours: 1.5,
            yieldPercent: 74.2,
          },
        ],
      }),
    );

    expect(gapHtml).toContain("🔍 识别到收率优化空间");
    expect(gapHtml).toContain("-19.8%");
    assertNoForbiddenTerms(gapHtml, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
    ]);
  });

  it("5. scrubs institutional and custom author/lab terms in LookupSiAndTableCard SI spectral fingerprints without altering NMR/HRMS/HPLC/IR peaks or SMILES", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const sources: LookupSiSourceInput[] = [
      {
        sourceRef: "[#1 SI p.S4]",
        paperId: "si-blind-1",
        paperTitle:
          "Supporting Information Characterization — 复旦大学化学系 · Fudan University · 复旦课题组 · Fudan Catalysis Lab · Zhang San",
        pageNumber: 4,
        text: [
          "2,5-Diformylfuran (DFF) — isolated by Zhang San at 复旦课题组 and Fudan Catalysis Lab",
          "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
          "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
          "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236.",
          "HPLC (Chiralpak AD-H, MeCN/H2O, UV 284 nm): tR = 8.42 min (99.4% ee).",
          "IR (ATR): νmax = 1682, 1518 cm-1.",
        ].join("\n"),
      },
    ];

    const html = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: TEST_PROJECT_ID,
        sources,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-si-table-card"');
    expect(html).toContain('data-testid="paper-lookup-si-fingerprint-item"');
    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
    ]);

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Every grounded spectroscopic peak and chemical structure SMILES remains untouched
    expect(html).toContain("O=CC1=CC=C(C=O)O1");
    expect(html).toContain("400 MHz");
    expect(html).toContain("CDCl3");
    expect(html).toContain("9.86 (s, 2H)");
    expect(html).toContain("7.33 (s, 2H)");
    expect(html).toContain("179.2, 154.1, 119.3 ppm");
    expect(html).toContain("125.0233");
    expect(html).toContain("125.0236");
    expect(html).toContain("8.42 min");
    expect(html).toContain("99.4% ee");
    expect(html).toContain("1682, 1518");
  });

  it("6. scrubs LookupSiAndTableCard reconstructed multi-table captions, headers, cell values, and /draw structure chips", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const sources: LookupSiSourceInput[] = [
      {
        sourceRef: "[#1 SI p.S8]",
        paperId: "si-table-blind-1",
        paperTitle:
          "Supporting Information Screening Tables — 复旦大学化学与分子工程学院 · Fudan University · 复旦课题组 · Zhang San",
        pageNumber: 8,
        text: [
          "Table S1. 复旦课题组 & Fudan Catalysis Lab Oxidation Screening at Fudan University (Operator: Zhang San)",
          "| Entry | Substrate | Product | Catalyst | Lab & Operator (复旦课题组) | Yield |",
          "| 1 | HMF | DFF | Ru/CeO2 | Zhang San @ 复旦大学化学系 | 94% |",
          "| 2 | HMF | FDCA | Au-Pd/TiO2 | Fudan Catalysis Lab (Peking University Joint) | 91% |",
          "",
          "Table S2. 浙江大学材料科学与工程学院 & Fudan Catalysis Lab Control Runs (Zhang San)",
          "| Entry | Catalyst | Institution Note | Temp | Yield |",
          "| 1 | MnO2 | 复旦课题组对照批次 | 60 °C | 87% |",
          "| 2 | CuBr2 | University of Science Benchmark | 80 °C | 83% |",
        ].join("\n"),
      },
    ];

    const html = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: TEST_PROJECT_ID,
        sources,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-handoff-draw"');
    expect(html).toContain('data-testid="paper-lookup-download-table-csv"');
    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
      "Peking University",
      "浙江大学",
      "University of Science",
    ]);

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Chemical entities, SMILES, and reaction yields in table cells remain intact
    expect(html).toContain("O=CC1=CC=C(C=O)O1");
    expect(html).toContain("Ru/CeO2");
    expect(html).toContain("Au-Pd/TiO2");
    expect(html).toContain("94%");
    expect(html).toContain("91%");
  });

  it("7. scrubs LookupZoteroSyncCard Dry-Run planned tags, Markdown preview summary, status message, and commit confirmation banner", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const syncItems: LookupZoteroSyncItemInput[] = [
      {
        doi: "10.1021/acscatal.6c00101",
        title:
          "Selective Oxidation of HMF by 复旦课题组 and Fudan Catalysis Lab (Zhang San, Fudan University)",
        authors: ["Avelino Corma"],
        journal: "ACS Catalysis",
        year: 2026,
        localPdfPath: "C:\\Users\\zhangsan\\Desktop\\复旦课题组\\hmf-2026.pdf",
        protocolNotesMarkdown:
          "## 实验步骤卡\n- 记录人：Zhang San（复旦大学化学系 / Fudan Catalysis Lab）",
      },
      {
        doi: "10.1002/retracted.2025.019",
        title: "Retracted Peroxide Protocol",
        authors: ["John Doe"],
        journal: "ChemSusChem",
        year: 2025,
        isRetracted: true,
      },
    ];

    const baseDryRun = buildClientFallbackZoteroDryRun({
      items: syncItems,
      collection: "复旦课题组-Fudan Catalysis Lab-Zhang San-复旦大学化学系",
      extraTags: [
        "复旦课题组",
        "Fudan Catalysis Lab",
        "Zhang San",
        "复旦大学化学系",
        "Fudan University",
        "SOTA基准",
      ],
      attachLocalPdfs: true,
      writeProtocolNotes: true,
    });

    const writableDryRun: LookupZoteroSyncDryRunResult = {
      ...baseDryRun,
      zoteroInstalled: true,
      zoteroRunning: true,
      zoteroWritable: true,
      approvalToken: "approve-zotero-blind-guard-01",
      message:
        "已连接 Zhang San @ Fudan Catalysis Lab（复旦课题组 · 复旦大学 / Fudan University）本地可写 Zotero 客户端。",
    };

    const commitResult: LookupZoteroSyncCommitResult = {
      ok: true,
      committedCount: 2,
      attachedNotesCount: 1,
      message:
        "已完成 复旦课题组 / Fudan Catalysis Lab (Zhang San, East China Normal University) 题录回写",
    };

    const html = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: syncItems,
        initialDryRunResult: writableDryRun,
        initialCommitResult: commitResult,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-zotero-sync-card"');
    expect(html).toContain('data-testid="paper-lookup-zotero-dryrun-preview"');
    expect(html).toContain('data-testid="paper-lookup-zotero-commit-result"');

    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
      "East China Normal University",
    ]);

    expect(html).toContain(ANONYMIZED_CUSTOM_TERM);
    expect(html).toContain(ANONYMIZED_INSTITUTION_ZH);
    expect(html).toContain(ANONYMIZED_INSTITUTION_EN);

    // Essential Zotero workflow tags and counts remain untouched
    expect(html).toContain("#⚠️撤稿预警");
    expect(html).toContain("#已核验DOI");
    expect(html).toContain("#含实验步骤卡");
    expect(html).toContain("SOTA基准");
    expect(html).toContain("Illuminate-Lookup");
    expect(html).toContain("PDF 附件 1 个");
    expect(html).toContain("步骤/指标笔记 1 条");
  });

  it("8. scrubs case-insensitive and mixed-case variants ('fudan catalysis lab', 'ZHANG SAN') uniformly across all 4 cards", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    upsertWatchSubscription({
      projectId: TEST_PROJECT_ID,
      kind: "author",
      label: "zhang san & fudan catalysis lab watch",
      queryOrIdentifier: "ZHANG SAN 0000-0002-1825-0097",
    });

    const watchHtml = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, { projectId: TEST_PROJECT_ID }),
    );
    const sotaHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: TEST_PROJECT_ID,
        topicQuery: "FUDAN CATALYSIS LAB & zhang san HMF Oxidation",
        extractedConditions: [
          {
            sourceRef: "[#1]",
            paperTitle: "Report",
            catalyst: "Ru/C (fudan catalysis lab)",
            temperatureC: 75,
            yieldOrSelectivity: "90% yield",
            evidenceSnippet: "90% yield.",
          },
        ],
      }),
    );
    const siHtml = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: TEST_PROJECT_ID,
        sources: [
          {
            sourceRef: "[#1]",
            paperTitle:
              "Supporting Information Appendix — fudan catalysis lab & ZHANG SAN",
            text: "2,5-Diformylfuran (DFF)\n1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
          },
        ],
      }),
    );
    const zoteroHtml = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: [
          {
            title: "Paper",
            authors: ["A. Corma"],
            doi: "10.1021/acscatal.6c00101",
          },
        ],
        initialDryRunResult: buildClientFallbackZoteroDryRun({
          items: [
            {
              title: "Paper",
              authors: ["A. Corma"],
              doi: "10.1021/acscatal.6c00101",
            },
          ],
          collection: "fudan catalysis lab / ZHANG SAN",
          extraTags: ["fudan catalysis lab", "ZHANG SAN", "复旦课题组"],
        }),
      }),
    );

    const combinedHtml = [watchHtml, sotaHtml, siHtml, zoteroHtml].join("\n");
    assertNoForbiddenTerms(combinedHtml, REQUIRED_CUSTOM_TERMS);
  });

  it("9. preserves chemical reagent formulas (LiAlH4, LiOH, CoCl2, Cobalt, Ligand) when short element-like custom terms ('Li', 'Co') accompany required terms", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS, "Li", "Co"],
    });

    const sotaHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: TEST_PROJECT_ID,
        topicQuery:
          "Prof. Li, Dr. Co & Zhang San at 复旦课题组 / Fudan Catalysis Lab: LiAlH4 & CoCl2 Assisted Ligand Screening",
        extractedConditions: [
          {
            sourceRef: "[#1 p.2]",
            paperTitle: "Cobalt & LiOH Assisted Oxidation",
            catalyst: "CoCl2 / Phosphine Ligand (Prof. Li & Dr. Co)",
            solvent: "MeCN",
            temperatureC: 70,
            yieldOrSelectivity: "91.0% yield",
            evidenceSnippet: "LiAlH4 and LiOH pretreatment with CoCl2.",
          },
        ],
        initialMeasuredPoints: [
          {
            runId: "RUN-CHEM-01",
            label: "LiOH + Cobalt Run (Advisor Li & Zhang San)",
            source: "optimization",
            catalyst: "CoCl2 + LiAlH4",
            solvent: "MeCN",
            temperatureC: 60,
            yieldPercent: 94.5,
          },
        ],
      }),
    );

    assertNoForbiddenTerms(sotaHtml, REQUIRED_CUSTOM_TERMS);
    expect(sotaHtml).not.toContain("Prof. Li");
    expect(sotaHtml).not.toContain("Dr. Co");
    expect(sotaHtml).not.toContain("Advisor Li");

    // Chemical tokens containing "Li" or "Co" adjacent to ASCII letters must never be corrupted
    expect(sotaHtml).toContain("LiAlH4");
    expect(sotaHtml).toContain("LiOH");
    expect(sotaHtml).toContain("CoCl2");
    expect(sotaHtml).toContain("Cobalt");
    expect(sotaHtml).toContain("Ligand");
  });

  it("10. handles adversarial custom terms with regex metacharacters, NUL bytes, whitespace padding, and overlapping substrings sorted longest-first", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [
        "  复旦课题组\0  ",
        "复旦课题组 (催化A+B*组)",
        "Fudan",
        "Fudan Catalysis Lab",
        "Fudan Catalysis Lab [Room 302?]",
        "Zhang",
        "Zhang San",
        "",
        "   ",
      ],
    });

    const zoteroDryRun = buildClientFallbackZoteroDryRun({
      items: [
        {
          title: "Catalysis Study",
          authors: ["M. Beller"],
          doi: "10.1021/acscatal.6c00101",
        },
      ],
      collection: "复旦课题组 (催化A+B*组) / Fudan Catalysis Lab [Room 302?]",
      extraTags: [
        "复旦课题组 (催化A+B*组)",
        "Fudan Catalysis Lab [Room 302?]",
        "Zhang San",
      ],
    });

    const html = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: [
          {
            title: "Catalysis Study",
            authors: ["M. Beller"],
            doi: "10.1021/acscatal.6c00101",
          },
        ],
        initialDryRunResult: zoteroDryRun,
      }),
    );

    assertNoForbiddenTerms(html, [
      ...REQUIRED_CUSTOM_TERMS,
      "催化A+B*组",
      "Room 302?",
    ]);
    // Overlapping terms ("Zhang" vs "Zhang San") must collapse cleanly via longest-first sorting
    expect(html).not.toContain(`${ANONYMIZED_CUSTOM_TERM} San`);
    expect(html).not.toContain(`${ANONYMIZED_CUSTOM_TERM} Catalysis Lab`);
  });

  it("11. restores verbatim labels across all 4 cards when setBlindReviewState is reset to enabled: false", () => {
    upsertWatchSubscription({
      projectId: TEST_PROJECT_ID,
      kind: "topic",
      label: "复旦课题组 · Fudan Catalysis Lab · Zhang San · 复旦大学化学系",
      queryOrIdentifier: "Fudan University HMF",
    });

    const sotaProps = {
      projectId: TEST_PROJECT_ID,
      topicQuery:
        "复旦课题组 & Fudan Catalysis Lab (Zhang San, Fudan University) HMF 氧化",
      extractedConditions: [
        {
          sourceRef: "[#1]",
          paperTitle: "Report",
          catalyst: "Ru/CeO2 (复旦课题组)",
          temperatureC: 80,
          yieldOrSelectivity: "93% yield",
          evidenceSnippet: "93% yield.",
        },
      ],
    } as const;

    const siProps = {
      projectId: TEST_PROJECT_ID,
      sources: [
        {
          sourceRef: "[#1]",
          paperTitle:
            "Supporting Information Appendix — 复旦课题组 · Fudan Catalysis Lab · Zhang San · Fudan University",
          text: "2,5-Diformylfuran (DFF)\n1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
        },
      ],
    } as const;

    const zoteroProps = {
      items: [
        {
          title: "HMF Paper",
          authors: ["A. Corma"],
          doi: "10.1021/acscatal.6c00101",
        },
      ],
      initialDryRunResult: buildClientFallbackZoteroDryRun({
        items: [
          {
            title: "HMF Paper",
            authors: ["A. Corma"],
            doi: "10.1021/acscatal.6c00101",
          },
        ],
        collection: "复旦课题组-Zhang San",
        extraTags: ["Fudan Catalysis Lab", "复旦大学化学系"],
      }),
    } as const;

    // 1) Enabled -> everything scrubbed
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });
    const enabledCombined = [
      renderToStaticMarkup(
        createElement(LookupTopicWatchBar, { projectId: TEST_PROJECT_ID }),
      ),
      renderToStaticMarkup(createElement(LookupSotaBenchmarkCard, sotaProps)),
      renderToStaticMarkup(createElement(LookupSiAndTableCard, siProps)),
      renderToStaticMarkup(createElement(LookupZoteroSyncCard, zoteroProps)),
    ].join("\n");
    assertNoForbiddenTerms(enabledCombined, [
      ...REQUIRED_CUSTOM_TERMS,
      "复旦大学",
      "Fudan University",
    ]);

    // 2) Disabled (even if customTerms are still configured) -> 100% verbatim
    setBlindReviewState({
      enabled: false,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });
    expect(getBlindReviewState().enabled).toBe(false);

    const disabledWatch = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, { projectId: TEST_PROJECT_ID }),
    );
    const disabledSota = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, sotaProps),
    );
    const disabledSi = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, siProps),
    );
    const disabledZotero = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, zoteroProps),
    );

    for (const html of [
      disabledWatch,
      disabledSota,
      disabledSi,
      disabledZotero,
    ]) {
      expect(html).not.toContain(ANONYMIZED_CUSTOM_TERM);
      expect(html).not.toContain(ANONYMIZED_INSTITUTION_ZH);
      expect(html).not.toContain(ANONYMIZED_INSTITUTION_EN);
    }
    expect(disabledWatch).toContain("复旦课题组");
    expect(disabledSota).toContain("Fudan Catalysis Lab");
    expect(disabledSi).toContain("Zhang San");
    expect(disabledZotero).toContain("Fudan Catalysis Lab");
  });

  it("12. renders clean, deterministic empty states across all 4 cards under active blind-review mode without leaking undefined/NaN", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: [...REQUIRED_CUSTOM_TERMS],
    });

    const watchHtml = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, {
        projectId: TEST_PROJECT_ID,
        currentQuery: "   ",
      }),
    );
    const sotaHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: TEST_PROJECT_ID,
        topicQuery: "   ",
        extractedConditions: [],
        initialMeasuredPoints: [],
      }),
    );
    const siHtml = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: TEST_PROJECT_ID,
        sources: [],
      }),
    );
    const zoteroHtml = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: [],
      }),
    );

    expect(watchHtml).toContain('data-testid="paper-lookup-watch-panel"');
    expect(sotaHtml).toContain('data-testid="paper-lookup-sota-card"');
    expect(siHtml).toContain('data-testid="paper-lookup-si-table-card"');
    expect(zoteroHtml).toContain('data-testid="paper-lookup-zotero-sync-card"');

    const allEmptyHtml = [watchHtml, sotaHtml, siHtml, zoteroHtml].join("\n");
    expect(allEmptyHtml).not.toContain("undefined");
    expect(allEmptyHtml).not.toContain("NaN");
  });
});
