import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setBlindReviewState } from "../../shared/anonymize";
import type {
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncItemInput,
} from "../../shared/literature/advancedLookupContracts";
import { consumeLiteratureDrawHandoff } from "../../shared/literature/pdfTableOcsr";
import type {
  ExtractedReactionConditionRow,
  PublicLookupPaperItem,
} from "../../shared/literature/publicLookupTypes";
import { consumeLiteratureSpectrumHandoff } from "../../shared/literature/siSpectrumFingerprints";
import {
  consumeLiteratureBenchmarkHandoff,
  extractLiteratureSotaPoints,
} from "../../shared/literature/sotaBenchmarkDiagnosis";
import {
  LookupSiAndTableCard,
  LookupZoteroSyncCard,
  buildClientFallbackZoteroDryRun,
  executeZoteroAuthorizedCommit,
  executeZoteroDryRunPreview,
  extractSiAndTableArtifacts,
  triggerDrawSmilesHandoff,
  triggerSpectrumFingerprintHandoff,
} from "./LookupSiAndZoteroPanel";
import {
  LookupSotaBenchmarkCard,
  LookupTopicWatchBar,
  buildSotaScatterGeometry,
  loadProjectMeasuredPoints,
  triggerSotaOptimizationHandoff,
} from "./LookupWatchAndSotaPanel";
import {
  clearProjectWatchStore,
  deleteWatchSubscription,
  listWatchSubscriptions,
  markWatchSubscriptionRead,
  runProjectWatchDigestCheck,
  upsertWatchSubscription,
} from "./topicWatchStore";

function makePublicItem(
  overrides: Partial<PublicLookupPaperItem> & { id: string; title: string },
): PublicLookupPaperItem {
  return {
    authors: ["Alice Smith", "Bob Chen"],
    year: 2026,
    journal: "ACS Catalysis",
    doi: "10.1021/acscatal.6c00101",
    isOpenAccess: true,
    fullTextSnippets: [],
    matchedSources: ["openalex", "crossref"],
    matchedQueries: ["HMF selective oxidation DFF"],
    relevanceScore: 0.94,
    ...overrides,
  };
}

describe("LookupAdvancedPanels (Directions 1, 2, 4, 5, and 6)", () => {
  beforeEach(() => {
    clearProjectWatchStore("proj-adv-lookup");
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  it("1. renders LookupTopicWatchBar with topic / ORCID / ISSN subscriptions, unread NEW badges, and expanded 《项目课题追踪新文献简报》", async () => {
    const subTopic = upsertWatchSubscription({
      projectId: "proj-adv-lookup",
      kind: "topic",
      label: "HMF 选择性氧化制备 DFF",
      queryOrIdentifier: "HMF selective oxidation DFF",
      intervalHours: 168,
    });
    upsertWatchSubscription({
      projectId: "proj-adv-lookup",
      kind: "author",
      label: "Catalysis Author ORCID",
      queryOrIdentifier: "0000-0002-1825-0097",
      intervalHours: 168,
    });
    upsertWatchSubscription({
      projectId: "proj-adv-lookup",
      kind: "journal",
      label: "ACS Catalysis ISSN",
      queryOrIdentifier: "2155-5435",
      intervalHours: 24,
    });

    const oaNewPaper = makePublicItem({
      id: "watch-p1",
      title: "Aerobic Selective Oxidation of HMF to DFF over Ru/CeO2",
      doi: "10.1021/acscatal.6c00999",
      isOpenAccess: true,
    });
    const retractedPaper = makePublicItem({
      id: "watch-p2",
      title: "Retracted Furfural Peroxide Report",
      doi: "10.1002/cssc.202500888",
      isOpenAccess: false,
      isRetracted: true,
    });

    const digest = await runProjectWatchDigestCheck({
      projectId: "proj-adv-lookup",
      forceAll: true,
      lookupFn: async (req) => {
        if (req.query.includes("HMF")) {
          return { items: [oaNewPaper, retractedPaper] };
        }
        return { items: [] };
      },
    });

    expect(digest.totalSubscriptionsChecked).toBe(3);
    expect(digest.totalNewCount).toBe(2);
    expect(digest.digestMarkdown).toContain("《项目课题追踪新文献简报》");

    const html = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, {
        projectId: "proj-adv-lookup",
        currentQuery: "photocatalytic benzophenone ketyl radical",
        initialDigest: digest,
        initialDigestExpanded: true,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-watch-panel"');
    expect(html).toContain('data-testid="paper-lookup-watch-run-btn"');
    expect(html).toContain("立即巡检生成简报");
    expect(html).toContain("课题关键词");
    expect(html).toContain("作者 ORCID");
    expect(html).toContain("期刊 ISSN");
    expect(html).toContain('data-testid="paper-lookup-watch-unread-badge"');
    expect(html).toContain("NEW +2");
    expect(html).toContain('data-testid="paper-lookup-watch-digest"');
    expect(html).toContain("《项目课题追踪新文献简报》");
    expect(html).toContain("并入当前查阅结果");
    expect(html).toContain("导出简报 .md");
    expect(html).toContain("⚠️ 已撤稿");

    markWatchSubscriptionRead("proj-adv-lookup", subTopic.id);
    const afterRead = listWatchSubscriptions("proj-adv-lookup").find(
      (s) => s.id === subTopic.id,
    );
    expect(afterRead?.unreadNewCount).toBe(0);

    deleteWatchSubscription("proj-adv-lookup", subTopic.id);
    expect(listWatchSubscriptions("proj-adv-lookup")).toHaveLength(2);
  });

  it("2. loads project measured runs from unifiedSkills snapshot, renders dual-series SOTA SVG scatter chart, and hands off to /optimization", async () => {
    const mockLoadProjectSnapshot = vi.fn(async (projectId: string) => ({
      projectId,
      campaigns: [
        {
          campaignId: "camp-hmf-1",
          observations: [
            {
              runId: "RUN-01",
              label: "室温初筛 Run-1",
              factorValues: { temperature: 45, time: 2, solvent: "MeCN" },
              objectiveValues: { yield: 78.4 },
            },
            {
              runId: "RUN-02",
              label: "温和优选 Run-2",
              factorValues: {
                temperature: 60,
                time: 3,
                solvent: "MeCN",
                catalyst: "MnO2-CeO2",
              },
              objectiveValues: { yield: 96.2 },
            },
          ],
        },
      ],
      spectrumResults: [],
      designs: [],
    }));

    vi.stubGlobal("window", {
      illuminate: {
        unifiedSkills: {
          loadProjectSnapshot: mockLoadProjectSnapshot,
        },
      },
      dispatchEvent: vi.fn(),
      sessionStorage: {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
        removeItem: vi.fn(),
      },
    });

    const measuredPoints = await loadProjectMeasuredPoints({
      projectId: "proj-adv-lookup",
    });
    expect(mockLoadProjectSnapshot).toHaveBeenCalledWith("proj-adv-lookup");
    expect(measuredPoints).toHaveLength(2);
    expect(measuredPoints[1]?.yieldPercent).toBeCloseTo(96.2, 1);

    const extractedConditions: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1 p.4]",
        paperTitle: "Au-Pd/TiO2 Catalyzed Aerobic Oxidation of HMF",
        doi: "10.1021/acscatal.4c01111",
        catalyst: "Au-Pd/TiO2",
        solvent: "Toluene",
        temperatureC: 100,
        timeHours: 6,
        yieldOrSelectivity: "93.5% yield, 97% selectivity",
        evidenceSnippet: "Oxidation at 100 °C for 6 h gave 93.5% yield.",
      },
      {
        sourceRef: "[#2 p.2]",
        paperTitle: "CuBr2/TEMPO Oxidation of HMF",
        doi: "10.1039/d4gc00222a",
        catalyst: "CuBr2/TEMPO",
        solvent: "MeCN",
        temperatureC: 80,
        timeHours: 4,
        yieldOrSelectivity: "89.0% yield",
        evidenceSnippet: "Reaction at 80 °C in MeCN afforded 89.0% yield.",
      },
    ];

    const sotaPoints = extractLiteratureSotaPoints(extractedConditions);
    const geom = buildSotaScatterGeometry({
      literaturePoints: sotaPoints,
      measuredPoints,
    });
    expect(geom.literatureMarkers).toHaveLength(2);
    expect(geom.measuredMarkers).toHaveLength(2);
    expect(geom.sotaBestY).toBeDefined();
    expect(geom.xAxisLabel).toContain("Temperature");

    const onNavigateWorkspace = vi.fn();
    const sotaHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: "proj-adv-lookup",
        topicQuery: "HMF 选择性氧化制备 DFF",
        extractedConditions,
        initialMeasuredPoints: measuredPoints,
        onNavigateWorkspace,
      }),
    );

    expect(sotaHtml).toContain('data-testid="paper-lookup-sota-card"');
    expect(sotaHtml).toContain('data-testid="paper-lookup-sota-svg"');
    expect(sotaHtml).toContain('data-testid="paper-lookup-sota-best-line"');
    expect(sotaHtml).toContain('data-testid="paper-lookup-sota-diamond"');
    expect(sotaHtml).toContain('data-testid="paper-lookup-measured-circle"');
    expect(sotaHtml).toContain("文献 SOTA 基准菱形点");
    expect(sotaHtml).toContain("本项目实测圆点");
    expect(sotaHtml).toContain("SOTA 最优虚线");
    expect(sotaHtml).toContain("复制 Discussion 对比段落");
    expect(sotaHtml).toContain(
      'data-testid="paper-lookup-handoff-optimization"',
    );
    expect(sotaHtml).toContain("推送 SOTA 基准至条件优化 (/optimization)");

    triggerSotaOptimizationHandoff({
      projectId: "proj-adv-lookup",
      topicQuery: "HMF 选择性氧化制备 DFF",
      sotaPoints,
      onNavigateWorkspace,
    });
    expect(onNavigateWorkspace).toHaveBeenCalledWith(
      "experiment",
      "optimization",
    );
    const consumedBenchmark = consumeLiteratureBenchmarkHandoff();
    expect(consumedBenchmark?.projectId).toBe("proj-adv-lookup");
    expect(consumedBenchmark?.sotaPoints).toHaveLength(2);
  });

  it("3. extracts SI NMR/HRMS/HPLC spectral fingerprints, recognizes chemical SMILES & reconstructed tables, and hands off to /spectrum and /draw", () => {
    const sources = [
      {
        sourceRef: "[#1 SI p.S4]",
        paperId: "paper-dff-si",
        paperTitle: "Supporting Information: HMF to DFF Oxidation",
        pageNumber: 4,
        text: [
          "2,5-Diformylfuran (DFF)",
          "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
          "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
          "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236.",
          "HPLC (C18 column, MeCN/H2O, UV 284 nm): tR = 8.42 min (99.4% ee).",
          "",
          "Table 1. Reaction Optimization of HMF to DFF in MeCN",
          "| Entry | Substrate | Product | Catalyst | Solvent | Temp | Yield |",
          "| 1 | HMF | DFF | Ru/CeO2 | MeCN | 80 °C | 94% |",
          "| 2 | HMF | DFF | CuBr2 | DMF | 60 °C | 86% |",
          "| 3 | HMF | FDCA | Au-Pd/TiO2 | H2O | 90 °C | 91% |",
        ].join("\n"),
      },
    ];

    const artifacts = extractSiAndTableArtifacts(sources);
    expect(artifacts.fingerprints.length).toBeGreaterThanOrEqual(1);
    expect(artifacts.fingerprints[0]?.h1Nmr?.shifts.length).toBeGreaterThanOrEqual(2);
    expect(artifacts.fingerprints[0]?.c13Nmr?.shiftsPpm).toContain(179.2);
    expect(artifacts.fingerprints[0]?.hrms?.foundMz).toBeCloseTo(125.0236, 4);
    expect(
      artifacts.fingerprints[0]?.hplcRetention?.retentionTimeMin,
    ).toBeCloseTo(8.42, 2);
    expect(artifacts.reconstructedTables.length).toBeGreaterThanOrEqual(1);
    expect(artifacts.drawCandidates.length).toBeGreaterThanOrEqual(1);

    const onNavigateWorkspace = vi.fn();
    const html = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: "proj-adv-lookup",
        sources,
        onNavigateWorkspace,
      }),
    );

    expect(html).toContain('data-testid="paper-lookup-si-table-card"');
    expect(html).toContain('data-testid="paper-lookup-handoff-spectrum"');
    expect(html).toContain("送入 /spectrum 谱图比对");
    expect(html).toContain("1H NMR");
    expect(html).toContain("13C NMR");
    expect(html).toContain("HRMS");
    expect(html).toContain("HPLC tR");
    expect(html).toContain("8.42 min");
    expect(html).toContain('data-testid="paper-lookup-handoff-draw"');
    expect(html).toContain("送入 /draw 二维绘图");
    expect(html).toContain('data-testid="paper-lookup-download-table-csv"');
    expect(html).toContain("下载重构表 CSV");
    expect(html).toContain("O=CC1=CC=C(C=O)O1");

    triggerSpectrumFingerprintHandoff({
      projectId: "proj-adv-lookup",
      fingerprints: artifacts.fingerprints,
      onNavigateWorkspace,
    });
    expect(onNavigateWorkspace).toHaveBeenCalledWith(
      "spectroscopy",
      "peak-integration",
    );
    const consumedSpectrum = consumeLiteratureSpectrumHandoff();
    expect(consumedSpectrum?.projectId).toBe("proj-adv-lookup");
    expect(consumedSpectrum?.fingerprints.length).toBe(
      artifacts.fingerprints.length,
    );

    triggerDrawSmilesHandoff({
      target: artifacts.drawCandidates[0]!,
      onNavigateWorkspace,
    });
    expect(onNavigateWorkspace).toHaveBeenCalledWith("drawing");
    const consumedDraw = consumeLiteratureDrawHandoff();
    expect(consumedDraw?.smiles).toBeTruthy();
  });

  it("4. previews Zotero dry-run authorization tags (#⚠️撤稿预警 / #已核验DOI), commits when writable, and provides .ris / CSL-JSON compatible bundle", async () => {
    const syncItems: LookupZoteroSyncItemInput[] = [
      {
        doi: "10.1021/acscatal.6c00101",
        title: "Selective Oxidation of HMF to DFF",
        authors: ["Alice Smith", "Bob Chen"],
        journal: "ACS Catalysis",
        year: 2026,
        localPdfPath: "D:\\papers\\hmf-dff-2026.pdf",
        protocolNotesMarkdown: "## 实验步骤卡\n- 底物 HMF 1.0 mmol, MeCN 5 mL, 80 °C, 3 h",
      },
      {
        doi: "10.1002/retracted.2024.009",
        title: "Retracted Radical Peroxide Study",
        authors: ["John Doe"],
        journal: "ChemSusChem",
        year: 2024,
        isRetracted: true,
        editorialAlertLabels: ["官方标记已撤稿"],
      },
    ];

    // Verify client-side lossless fallback bundle & automatic warning tags
    const fallbackPreview = buildClientFallbackZoteroDryRun({
      items: syncItems,
      collection: "HMF-课题精读",
      extraTags: ["SOTA基准"],
      attachLocalPdfs: true,
      writeProtocolNotes: true,
    });
    expect(fallbackPreview.ok).toBe(true);
    expect(fallbackPreview.zoteroWritable).toBe(false);
    expect(fallbackPreview.plannedTags).toContain("#已核验DOI");
    expect(fallbackPreview.plannedTags).toContain("#⚠️撤稿预警");
    expect(fallbackPreview.plannedTags).toContain("#含实验步骤卡");
    expect(fallbackPreview.plannedTags).toContain("SOTA基准");
    expect(fallbackPreview.plannedPdfAttachments).toBe(1);
    expect(fallbackPreview.plannedNotesCount).toBe(1);
    expect(fallbackPreview.fallbackRisExport).toContain("TY  - JOUR");
    expect(fallbackPreview.fallbackRisExport).toContain(
      "DO  - 10.1021/acscatal.6c00101",
    );
    expect(fallbackPreview.fallbackCslJsonExport).toContain(
      '"container-title": "ACS Catalysis"',
    );

    // Verify writable Zotero IPC dry-run preview -> user-authorized commit
    const writableDryRun: LookupZoteroSyncDryRunResult = {
      ...fallbackPreview,
      zoteroInstalled: true,
      zoteroRunning: true,
      zoteroWritable: true,
      approvalToken: "zotero-approve-token-2026",
      message: "已连接本地可写 Zotero，确认授权后将写入 2 篇题录与 1 条实验步骤笔记。",
    };

    const mockPreviewSync = vi.fn(async () => writableDryRun);
    const mockCommitSync = vi.fn(async (token: string) => ({
      ok: true,
      committedCount: 2,
      attachedNotesCount: 1,
      message: `授权令牌 ${token} 已执行完成`,
    }));

    const previewRes = await executeZoteroDryRunPreview({
      request: {
        items: syncItems,
        collection: "HMF-课题精读",
        extraTags: ["SOTA基准"],
      },
      literature: {
        lookupZoteroPreviewSync: mockPreviewSync,
        lookupZoteroCommitSync: mockCommitSync,
      },
    });
    expect(mockPreviewSync).toHaveBeenCalledTimes(1);
    expect(previewRes.approvalToken).toBe("zotero-approve-token-2026");

    const commitRes = await executeZoteroAuthorizedCommit({
      approvalToken: previewRes.approvalToken!,
      literature: {
        lookupZoteroCommitSync: mockCommitSync,
      },
    });
    expect(mockCommitSync).toHaveBeenCalledWith("zotero-approve-token-2026");
    expect(commitRes.committedCount).toBe(2);

    const zoteroHtml = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: syncItems,
        initialCollection: "HMF-课题精读",
        initialDryRunResult: writableDryRun,
        initialCommitResult: commitRes,
      }),
    );

    expect(zoteroHtml).toContain('data-testid="paper-lookup-zotero-sync-card"');
    expect(zoteroHtml).toContain(
      'data-testid="paper-lookup-zotero-preview-btn"',
    );
    expect(zoteroHtml).toContain("生成 Zotero 双向同步变更预览 (Dry-Run)");
    expect(zoteroHtml).toContain("#⚠️撤稿预警");
    expect(zoteroHtml).toContain("#已核验DOI");
    expect(zoteroHtml).toContain("PDF 附件 1 个");
    expect(zoteroHtml).toContain("步骤/指标笔记 1 条");
    expect(zoteroHtml).toContain("本地 Zotero 已连接且可写");
    expect(zoteroHtml).toContain(
      'data-testid="paper-lookup-zotero-commit-btn"',
    );
    expect(zoteroHtml).toContain("确认授权写入本地 Zotero");
    expect(zoteroHtml).toContain(
      "一键导出 Zotero 兼容包 (.ris / CSL-JSON)",
    );
  });

  it("5. respects blind-review anonymization across all 4 advanced lookup sub-panels", () => {
    setBlindReviewState({
      enabled: true,
      customTerms: ["SecretCatalystLab", "Ru-Confidential-X"],
    });

    upsertWatchSubscription({
      projectId: "proj-adv-lookup",
      kind: "topic",
      label: "SecretCatalystLab HMF Project",
      queryOrIdentifier: "SecretCatalystLab HMF",
    });

    const watchHtml = renderToStaticMarkup(
      createElement(LookupTopicWatchBar, {
        projectId: "proj-adv-lookup",
      }),
    );
    expect(watchHtml).not.toContain("SecretCatalystLab");

    const sotaHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: "proj-adv-lookup",
        topicQuery: "SecretCatalystLab HMF Oxidation",
        extractedConditions: [
          {
            sourceRef: "[#1]",
            paperTitle: "SecretCatalystLab Report",
            catalyst: "Ru-Confidential-X",
            temperatureC: 80,
            yieldOrSelectivity: "91% yield",
            evidenceSnippet: "91% yield over Ru-Confidential-X.",
          },
        ],
      }),
    );
    expect(sotaHtml).not.toContain("SecretCatalystLab");
    expect(sotaHtml).not.toContain("Ru-Confidential-X");

    const siHtml = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: "proj-adv-lookup",
        sources: [
          {
            sourceRef: "[#1]",
            paperTitle: "SecretCatalystLab SI",
            text: "2,5-Diformylfuran (DFF)\n1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
          },
        ],
      }),
    );
    expect(siHtml).not.toContain("SecretCatalystLab");

    const zoteroHtml = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: [
          {
            title: "SecretCatalystLab Paper",
            authors: ["Alice"],
            doi: "10.1021/acscatal.6c00101",
          },
        ],
        initialDryRunResult: buildClientFallbackZoteroDryRun({
          items: [
            {
              title: "SecretCatalystLab Paper",
              authors: ["Alice"],
              doi: "10.1021/acscatal.6c00101",
            },
          ],
          extraTags: ["SecretCatalystLab"],
        }),
      }),
    );
    expect(zoteroHtml).not.toContain("SecretCatalystLab");
  });

  it("6. renders graceful empty states and dispatches fallback skill-route navigation events when onNavigateWorkspace is omitted", () => {
    const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];
    vi.stubGlobal("window", {
      dispatchEvent: vi.fn((evt: CustomEvent) => {
        dispatchedEvents.push({ type: evt.type, detail: evt.detail });
        return true;
      }),
      sessionStorage: {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
        removeItem: vi.fn(),
      },
    });
    vi.stubGlobal(
      "CustomEvent",
      class MockCustomEvent<T = unknown> {
        readonly type: string;
        readonly detail: T;
        constructor(type: string, init?: { detail?: T }) {
          this.type = type;
          this.detail = (init?.detail ?? null) as T;
        }
      },
    );

    const emptySotaHtml = renderToStaticMarkup(
      createElement(LookupSotaBenchmarkCard, {
        projectId: "proj-adv-lookup",
        topicQuery: "",
        extractedConditions: [],
      }),
    );
    expect(emptySotaHtml).toContain('data-testid="paper-lookup-sota-card"');

    const emptySiHtml = renderToStaticMarkup(
      createElement(LookupSiAndTableCard, {
        projectId: "proj-adv-lookup",
        sources: [],
      }),
    );
    expect(emptySiHtml).toContain('data-testid="paper-lookup-si-table-card"');

    const emptyZoteroHtml = renderToStaticMarkup(
      createElement(LookupZoteroSyncCard, {
        items: [],
      }),
    );
    expect(emptyZoteroHtml).toContain(
      'data-testid="paper-lookup-zotero-sync-card"',
    );

    triggerSotaOptimizationHandoff({
      projectId: "proj-adv-lookup",
      topicQuery: "HMF to DFF",
      sotaPoints: [],
    });
    triggerSpectrumFingerprintHandoff({
      projectId: "proj-adv-lookup",
      fingerprints: [],
    });
    triggerDrawSmilesHandoff({
      target: {
        key: "O=CC1=CC=C(C=O)O1::",
        label: "DFF",
        roleLabel: "产物",
        smiles: "O=CC1=CC=C(C=O)O1",
        sourceRef: "[#1]",
        paperTitle: "HMF Oxidation",
      },
    });

    const navEvents = dispatchedEvents.filter(
      (e) => e.type === "illuminate:skill-route-navigate",
    );
    expect(navEvents).toEqual([
      {
        type: "illuminate:skill-route-navigate",
        detail: { skillId: "experiment", subpageId: "optimization" },
      },
      {
        type: "illuminate:skill-route-navigate",
        detail: { skillId: "spectrum", subpageId: "peak-integration" },
      },
      {
        type: "illuminate:skill-route-navigate",
        detail: { skillId: "draw" },
      },
    ]);
  });
});
