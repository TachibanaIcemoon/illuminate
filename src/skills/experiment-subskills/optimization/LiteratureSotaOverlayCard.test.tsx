import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  LiteratureSotaPoint,
  MeasuredExperimentPoint,
} from "../../../shared/literature/advancedLookupContracts";
import {
  LiteratureSotaOverlayCard,
  mapCampaignObservationsToMeasuredPoints,
} from "./LiteratureSotaOverlayCard";

const SAMPLE_SOTA_POINTS: readonly LiteratureSotaPoint[] = [
  {
    id: "lit-sota-1",
    sourceRef: "[#1 p.4]",
    paperTitle: "Noble-Metal Au-Pd/TiO2 Aerobic Oxidation of HMF",
    doi: "10.1021/acscatal.4c01111",
    catalyst: "Au-Pd/TiO2",
    solvent: "DMF",
    temperatureC: 100,
    timeHours: 6,
    yieldPercent: 93.5,
    selectivityPercent: 96.0,
  },
  {
    id: "lit-sota-2",
    sourceRef: "[#2 p.2]",
    paperTitle: "Pd(OAc)2 Catalyzed Oxidation of HMF in Toluene",
    doi: "10.1039/d4gc00222a",
    catalyst: "Pd(OAc)2",
    solvent: "Toluene",
    temperatureC: 85,
    timeHours: 4,
    yieldPercent: 88.0,
    selectivityPercent: 92.5,
  },
];

describe("LiteratureSotaOverlayCard", () => {
  it("1. renders dual-series SVG scatter overlay (amber literature SOTA diamonds, measured circles, dashed SOTA best line), 'surpassed_sota' badge, mildness insights, and copy-discussion button", () => {
    const measuredPoints: readonly MeasuredExperimentPoint[] = [
      {
        runId: "RUN-01",
        label: "初筛 Run-01",
        source: "optimization",
        temperatureC: 40,
        timeHours: 2,
        catalyst: "CuBr2/TEMPO",
        solvent: "EtOH",
        yieldPercent: 79.2,
        selectivityPercent: 94.0,
      },
      {
        runId: "RUN-02",
        label: "温和优选 Run-02",
        source: "optimization",
        temperatureC: 50,
        timeHours: 2,
        catalyst: "CuBr2/TEMPO",
        solvent: "EtOH",
        yieldPercent: 96.4,
        selectivityPercent: 98.5,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(LiteratureSotaOverlayCard, {
        topicTitle: "HMF 选择性氧化制备 DFF",
        sotaPoints: SAMPLE_SOTA_POINTS,
        measuredPoints,
        onDismiss: vi.fn(),
      }),
    );

    // Card root & header status badge (surpassed_sota)
    expect(html).toContain('data-testid="optimization-sota-overlay-card"');
    expect(html).toContain("实测结果 vs 文献 SOTA 对标诊断 · HMF 选择性氧化制备 DFF");
    expect(html).toContain('data-testid="optimization-sota-status-badge"');
    expect(html).toContain('data-status="surpassed_sota"');
    expect(html).toContain('data-tone="green"');
    expect(html).toContain("🏆 已超越文献 SOTA");
    expect(html).toContain("收起叠图");

    // KPI metrics & positive ΔYield (+2.90%)
    expect(html).toContain("文献 SOTA 最高收率 ([#1 p.4])");
    expect(html).toContain("93.5%");
    expect(html).toContain("当前实测最优收率 (RUN-02)");
    expect(html).toContain("96.4%");
    expect(html).toContain('data-testid="optimization-sota-delta-yield"');
    expect(html).toContain("+2.90%");

    // Dual-series SVG chart: amber literature diamonds + blue/emerald measured circles + dashed SOTA best line
    expect(html).toContain('data-testid="optimization-sota-svg-chart"');
    expect(html).toContain("反应温度 Temperature (°C)");
    expect(html).toContain('data-testid="optimization-sota-best-ref-line"');
    expect(html).toContain('stroke-dasharray="6 4"');
    expect(html).toContain("SOTA 最优 93.5% ([#1 p.4])");

    const litMarkerCount = (html.match(/data-series="literature"/g) ?? []).length;
    const measMarkerCount = (html.match(/data-series="measured"/g) ?? []).length;
    expect(litMarkerCount).toBe(2);
    expect(measMarkerCount).toBe(2);
    expect(html).toContain('fill="#f59e0b"');
    expect(html).toContain('stroke="#b45309"');
    expect(html).toContain('fill="#1769e0"');
    expect(html).toContain('fill="#10b981"');
    expect(html).toContain("温和优选 Run-02 (96.4%)");

    // Multi-axis condition mildness, green solvent, and earth-abundant catalyst insights
    expect(html).toContain("反应温和度与差距归因诊断");
    expect(html).toContain(
      "实测在更温和温度 (50 °C vs 文献 100 °C) 下运行（降低 50 °C）",
    );
    expect(html).toContain(
      "反应时间效率提升：实测仅需 2 h（vs 文献 6 h，效率提升约 3×）",
    );
    expect(html).toContain(
      "溶剂可持续性更优：实测采用绿色优选溶剂 EtOH 替代文献中的 DMF",
    );
    expect(html).toContain(
      "催化剂成本与资源优势：实测采用丰产非贵金属催化体系 (CuBr2/TEMPO) 对标文献贵金属催化剂 (Au-Pd/TiO2)",
    );
    expect(html).toContain("选择性对标：实测选择性 98.5% vs 文献 96%（Δ = +2.5%）");

    // Manuscript Discussion comparison draft & copy button
    expect(html).toContain('data-testid="optimization-sota-copy-discussion"');
    expect(html).toContain("复制论文 Discussion 对比段落");
    expect(html).toContain("[#1 p.4]");
    expect(html).toContain("兼具温和操作窗口与绿色合成优势");
  });

  it("2. renders 'gap_identified', 'approaching_sota', and 'no_measured_data' status badges and delta metrics accurately", () => {
    // A. gap_identified (74.0% vs 93.5% -> -19.50%)
    const gapHtml = renderToStaticMarkup(
      createElement(LiteratureSotaOverlayCard, {
        topicTitle: "HMF 氧化条件寻优",
        sotaPoints: SAMPLE_SOTA_POINTS,
        measuredPoints: [
          {
            runId: "RUN-GAP-1",
            label: "低温欠转化 Run",
            source: "design",
            temperatureC: 35,
            timeHours: 1,
            solvent: "MeCN",
            yieldPercent: 74.0,
          },
        ],
      }),
    );

    expect(gapHtml).toContain('data-status="gap_identified"');
    expect(gapHtml).toContain('data-tone="warn"');
    expect(gapHtml).toContain("🔍 存在优化空间");
    expect(gapHtml).toContain("-19.50%");
    expect(gapHtml).toContain("识别到产率差距");
    expect(gapHtml).toContain("向 100 °C 梯度升温以弥合产率差距");

    // B. approaching_sota (91.5% vs 93.5% -> -2.00%)
    const approachingHtml = renderToStaticMarkup(
      createElement(LiteratureSotaOverlayCard, {
        topicTitle: "HMF 氧化条件寻优",
        sotaPoints: SAMPLE_SOTA_POINTS,
        measuredPoints: [
          {
            runId: "RUN-NEAR-1",
            label: "亚最优 Run",
            source: "spectrum",
            temperatureC: 80,
            timeHours: 4,
            solvent: "MeCN",
            yieldPercent: 91.5,
          },
        ],
      }),
    );

    expect(approachingHtml).toContain('data-status="approaching_sota"');
    expect(approachingHtml).toContain('data-tone="blue"');
    expect(approachingHtml).toContain("⚡ 逼近文献最优");
    expect(approachingHtml).toContain("-2.00%");

    // C. no_measured_data (empty measuredPoints)
    const noMeasHtml = renderToStaticMarkup(
      createElement(LiteratureSotaOverlayCard, {
        topicTitle: "HMF 氧化条件寻优",
        sotaPoints: SAMPLE_SOTA_POINTS,
        measuredPoints: [],
      }),
    );

    expect(noMeasHtml).toContain('data-status="no_measured_data"');
    expect(noMeasHtml).toContain('data-tone="neutral"');
    expect(noMeasHtml).toContain("待录入实测");
    expect(noMeasHtml).toContain("等待实测观测数据接入");
    expect(noMeasHtml).toContain('data-testid="optimization-sota-copy-discussion"');
  });

  it("3. falls back to run-index X-axis when temperature values are absent and returns null cleanly when sotaPoints is empty", () => {
    const tempFreeSota: readonly LiteratureSotaPoint[] = [
      {
        id: "lit-notemp-1",
        sourceRef: "[#1]",
        paperTitle: "Photocatalytic Pinacol Coupling",
        catalyst: "Eosin Y",
        solvent: "MeCN",
        yieldPercent: 90.0,
      },
    ];

    const indexAxisHtml = renderToStaticMarkup(
      createElement(LiteratureSotaOverlayCard, {
        topicTitle: "二苯甲酮光还原偶联",
        sotaPoints: tempFreeSota,
        measuredPoints: [
          {
            runId: "PHOTO-1",
            label: "蓝光 LED 2h",
            source: "optimization",
            yieldPercent: 92.5,
          },
        ],
      }),
    );

    expect(indexAxisHtml).toContain('data-testid="optimization-sota-svg-chart"');
    expect(indexAxisHtml).toContain("实验与文献基准序号 (#)");

    const emptySotaHtml = renderToStaticMarkup(
      createElement(LiteratureSotaOverlayCard, {
        topicTitle: "空文献集测试",
        sotaPoints: [],
        measuredPoints: [],
      }),
    );

    expect(emptySotaHtml).toBe("");
  });

  it("4. maps feasible campaign observations to normalized MeasuredExperimentPoint[] via mapCampaignObservationsToMeasuredPoints", () => {
    const mapped = mapCampaignObservationsToMeasuredPoints({
      variables: [
        { key: "temp_c", label: "反应温度", kind: "continuous", unit: "°C" },
        { key: "duration_min", label: "反应时间", kind: "continuous", unit: "min" },
        { key: "solvent", label: "溶剂体系", kind: "categorical" },
        { key: "catalyst", label: "催化剂", kind: "categorical" },
        { key: "pdMolPct", label: "金属负载量", kind: "continuous", unit: "mol%" },
      ],
      objectives: [
        { metric: "dff_yield", label: "DFF 收率", direction: "maximize", weight: 0.7, unit: "%" },
        { metric: "dff_selectivity", label: "DFF 选择性", direction: "maximize", weight: 0.3, unit: "%" },
      ],
      observations: [
        {
          observationId: "obs-1",
          sampleId: "SAMPLE-A1",
          roundNumber: 1,
          inputs: {
            temp_c: 65,
            duration_min: 90,
            solvent: "MeCN",
            catalyst: "Pd(OAc)2",
            pdMolPct: 2,
          },
          outputs: {
            dff_yield: 94.8,
            dff_selectivity: 97.6,
          },
          feasible: true,
          source: "spectrum",
          recordedAt: "2026-12-16T10:00:00Z",
        },
        {
          observationId: "obs-infeasible",
          sampleId: "SAMPLE-FAIL",
          roundNumber: 1,
          inputs: { temp_c: 120, duration_min: 30 },
          outputs: { dff_yield: 12.0 },
          feasible: false,
          infeasibilityReason: "Catalyst precipitation",
          source: "manual",
          recordedAt: "2026-12-16T10:15:00Z",
        },
      ],
    });

    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toEqual({
      runId: "obs-1",
      label: "SAMPLE-A1",
      source: "spectrum",
      yieldPercent: 94.8,
      selectivityPercent: 97.6,
      temperatureC: 65,
      timeHours: 1.5,
      catalyst: "Pd(OAc)2 · 2 mol%",
      solvent: "MeCN",
    });
  });
});
