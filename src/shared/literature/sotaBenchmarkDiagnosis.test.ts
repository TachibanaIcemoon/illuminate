import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
  type LiteratureBenchmarkHandoffPayload,
} from "./advancedLookupContracts.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";
import {
  consumeLiteratureBenchmarkHandoff,
  diagnoseMeasuredVsLiteratureSota,
  extractLiteratureSotaPoints,
  extractMeasuredPointsFromUnifiedSnapshot,
  requestLiteratureBenchmarkHandoff,
} from "./sotaBenchmarkDiagnosis.js";

describe("Direction 5: Measured Results vs Literature SOTA Benchmark Overlay & Gap Diagnosis", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    // Ensure any pending in-memory handoff is drained between tests
    consumeLiteratureBenchmarkHandoff();
  });

  describe("extractLiteratureSotaPoints", () => {
    it("parses numeric yield/conversion vs selectivity (0..100) and preserves metadata without fabricating missing %", () => {
      const rows: ExtractedReactionConditionRow[] = [
        {
          sourceRef: "[#1]",
          paperTitle: "Aerobic Oxidation of HMF over Au-Pd/TiO2",
          doi: "10.1021/acscatal.3c00123",
          catalyst: "Au-Pd/TiO2",
          solvent: "H2O",
          temperatureC: 80,
          timeHours: 4,
          yieldOrSelectivity: "96.4% yield",
          evidenceSnippet: "HPLC confirmed 96.4% yield at 80 °C for 4 h.",
        },
        {
          sourceRef: "[#2 p.6]",
          paperTitle: "Selective Photocatalytic Oxidation",
          doi: "10.1039/d4sc00999a",
          catalyst: "Cu-TEMPO",
          solvent: "MeCN",
          temperatureC: 30,
          timeHours: 6,
          // Selectivity appears first, yield second — must not swap them!
          yieldOrSelectivity: "99.1% selectivity, 88.5% isolated yield",
          evidenceSnippet: "Afforded 99.1% selectivity, 88.5% isolated yield.",
        },
        {
          sourceRef: "[#3]",
          paperTitle: "Chinese & Prefix Format Report",
          catalyst: "Pd/C",
          solvent: "DMF",
          temperatureC: 100,
          timeHours: 8,
          yieldOrSelectivity: "转化率 93.2%，选择性 97.5%",
          evidenceSnippet: "转化率 93.2%，选择性 97.5%。",
        },
        {
          sourceRef: "[#4]",
          paperTitle: "Unseparated Prefix Metrics",
          catalyst: "NiCl2",
          solvent: "THF",
          temperatureRaw: "r.t.",
          timeRaw: "90 min",
          yieldOrSelectivity: "yield 84% selectivity 95%",
          evidenceSnippet: "Gave yield 84% selectivity 95% at r.t. in 90 min.",
        },
        {
          sourceRef: "[#5]",
          paperTitle: "Qualitative Only — No Percent Sign",
          catalyst: "FeCl3",
          solvent: "EtOH",
          temperatureC: 60,
          timeHours: 5,
          yieldOrSelectivity: "high yield (95 mg isolated)",
          evidenceSnippet: "Product obtained in high yield (95 mg isolated).",
        },
        {
          sourceRef: "[#6]",
          paperTitle: "Bare Number Without Percent Sign",
          yieldOrSelectivity: "92",
          evidenceSnippet: "Entry 92",
        },
        {
          sourceRef: "[#7]",
          paperTitle: "Out-of-Range Percentages",
          yieldOrSelectivity: "125% yield, -8% selectivity",
          evidenceSnippet: "Malformed OCR numbers.",
        },
        {
          sourceRef: "[#8]",
          paperTitle: "Missing Yield Field",
          evidenceSnippet: "Only qualitative discussion.",
        },
      ];

      const points = extractLiteratureSotaPoints(rows);

      expect(points).toHaveLength(4);
      expect(points[0]).toMatchObject({
        sourceRef: "[#1]",
        paperTitle: "Aerobic Oxidation of HMF over Au-Pd/TiO2",
        doi: "10.1021/acscatal.3c00123",
        catalyst: "Au-Pd/TiO2",
        solvent: "H2O",
        temperatureC: 80,
        timeHours: 4,
        yieldPercent: 96.4,
      });
      expect(points[0].selectivityPercent).toBeUndefined();

      expect(points[1]).toMatchObject({
        sourceRef: "[#2 p.6]",
        doi: "10.1039/d4sc00999a",
        catalyst: "Cu-TEMPO",
        solvent: "MeCN",
        temperatureC: 30,
        timeHours: 6,
        yieldPercent: 88.5,
        selectivityPercent: 99.1,
      });

      expect(points[2]).toMatchObject({
        sourceRef: "[#3]",
        catalyst: "Pd/C",
        solvent: "DMF",
        temperatureC: 100,
        timeHours: 8,
        yieldPercent: 93.2,
        selectivityPercent: 97.5,
      });

      expect(points[3]).toMatchObject({
        sourceRef: "[#4]",
        catalyst: "NiCl2",
        solvent: "THF",
        temperatureC: 25,
        timeHours: 1.5,
        yieldPercent: 84,
        selectivityPercent: 95,
      });

      const symmetricCases = extractLiteratureSotaPoints([
        {
          sourceRef: "[#9]",
          paperTitle: "Unseparated Suffix Metrics",
          yieldOrSelectivity: "84% yield 95% selectivity",
          evidenceSnippet: "84% yield 95% selectivity",
        },
        {
          sourceRef: "[#10]",
          paperTitle: "Preposition Prefix Metrics",
          yieldOrSelectivity: "selectivity of 99% and yield of 91%",
          evidenceSnippet: "selectivity of 99% and yield of 91%",
        },
      ]);
      expect(symmetricCases[0]).toMatchObject({
        yieldPercent: 84,
        selectivityPercent: 95,
      });
      expect(symmetricCases[1]).toMatchObject({
        yieldPercent: 91,
        selectivityPercent: 99,
      });
    });

    it("cleanly parses Unicode ± and +/- error bars in reported literature yields and selectivities without mistaking error margins for central values", () => {
      const rows: ExtractedReactionConditionRow[] = [
        {
          sourceRef: "[#1]",
          paperTitle: "Error-Bar Reported Catalytic Oxidation",
          temperatureC: 70,
          timeHours: 3,
          yieldOrSelectivity: "94.2 ± 1.5% yield",
          evidenceSnippet: "Triplicate runs gave 94.2 ± 1.5% yield.",
        },
        {
          sourceRef: "[#2]",
          paperTitle: "Spaced Percent with Integer Error Bar",
          temperatureC: 60,
          timeHours: 4,
          yieldOrSelectivity: "92 ± 2 %",
          evidenceSnippet: "Isolated yield: 92 ± 2 %.",
        },
        {
          sourceRef: "[#3]",
          paperTitle: "Dual Yield and Selectivity Error Bars",
          yieldOrSelectivity:
            "94.2 ± 1.5 % isolated yield, 98.6 ± 0.4 % selectivity",
          evidenceSnippet:
            "Afforded 94.2 ± 1.5 % isolated yield, 98.6 ± 0.4 % selectivity.",
        },
        {
          sourceRef: "[#4]",
          paperTitle: "Dual Percent Signs & ASCII Plus-Minus",
          yieldOrSelectivity: "91.5% ± 1.2% yield, 97.4 +/- 0.5% ee",
          evidenceSnippet: "91.5% ± 1.2% yield, 97.4 +/- 0.5% ee.",
        },
        {
          sourceRef: "[#5]",
          paperTitle: "Out-of-Range Central Value with Valid Error Margin",
          yieldOrSelectivity: "125 ± 2% yield",
          evidenceSnippet: "OCR artifact 125 ± 2% yield.",
        },
      ];

      const points = extractLiteratureSotaPoints(rows);

      expect(points).toHaveLength(4);
      expect(points[0]).toMatchObject({
        sourceRef: "[#1]",
        yieldPercent: 94.2,
      });
      expect(points[0].selectivityPercent).toBeUndefined();

      expect(points[1]).toMatchObject({
        sourceRef: "[#2]",
        yieldPercent: 92,
      });
      expect(points[1].selectivityPercent).toBeUndefined();

      expect(points[2]).toMatchObject({
        sourceRef: "[#3]",
        yieldPercent: 94.2,
        selectivityPercent: 98.6,
      });

      expect(points[3]).toMatchObject({
        sourceRef: "[#4]",
        yieldPercent: 91.5,
        selectivityPercent: 97.4,
      });
    });
  });

  describe("extractMeasuredPointsFromUnifiedSnapshot", () => {
    it("handles null, undefined, primitive, or empty snapshots safely", () => {
      expect(extractMeasuredPointsFromUnifiedSnapshot(null)).toEqual([]);
      expect(extractMeasuredPointsFromUnifiedSnapshot(undefined)).toEqual([]);
      expect(extractMeasuredPointsFromUnifiedSnapshot("invalid")).toEqual([]);
      expect(extractMeasuredPointsFromUnifiedSnapshot({})).toEqual([]);
    });

    it("extracts observations from duck-typed campaigns & spectrumResults, inherits design conditions, and deduplicates by sampleId", () => {
      const snapshot = {
        designs: [
          {
            designId: "des-1",
            fixedConditions: [{ key: "catalyst", value: "CuBr2" }],
            rows: [
              {
                runId: "RUN-SPEC-1",
                sampleId: "S-03",
                factorValues: { temperature: 45, time: 3, solvent: "EtOH" },
              },
            ],
          },
        ],
        campaigns: [
          {
            campaignId: "camp-1",
            objectives: [
              { metric: "faradaic_eff", label: "FE", unit: "%" },
            ],
            observations: [
              {
                observationId: "obs-1",
                sampleId: "S-01",
                factorValues: {
                  temperature: 25,
                  time: 2,
                  solvent: "H2O",
                  catalyst: "Cu-N-C",
                },
                objectiveValues: {
                  yield: 97.2,
                  selectivity: 98.6,
                },
              },
              {
                observationId: "obs-2",
                sampleId: "S-02",
                factorValues: {
                  temp: "50 °C",
                  time: "90 min",
                  solvent: "MeCN",
                  catalyst: "CuI",
                },
                objectiveValues: {
                  target_yield: 89.4,
                },
              },
              {
                observationId: "obs-3",
                sampleId: "S-CONV",
                factorValues: { temp: 60, time: 4 },
                objectiveValues: {
                  conversion: 84.5,
                },
              },
              {
                observationId: "obs-4",
                sampleId: "S-PCT-OBJ",
                factorValues: { temp: 30, time: 1.5 },
                objectiveValues: {
                  ton: 420,
                  faradaic_eff: 91.8,
                },
              },
              {
                // Literature prior stored in campaign should NOT be counted as measured data
                observationId: "obs-lit",
                sampleId: "LIT-PRIOR-1",
                source: "literature",
                inputs: { temperature: 80, time: 4 },
                outputs: { yieldPct: 96.4 },
              },
            ],
          },
        ],
        spectrumResults: [
          {
            spectrumResultId: "spec-batch-1",
            samples: [
              {
                // Duplicate of campaign S-01 -> must be skipped!
                sampleId: "S-01",
                metrics: { yieldPct: 97.2 },
              },
              {
                // Inherits temperature=45, time=3, solvent=EtOH, catalyst=CuBr2 from designs!
                sampleId: "S-03",
                sampleName: "Spectrum Run S-03",
                metrics: { yieldPct: 92.6, selectivityPct: 96.0 },
              },
            ],
          },
          {
            spectrumResultId: "spec-peaks-1",
            sampleId: "S-04",
            conditionValues: { temperature: 35, time: 2.5, solvent: "H2O" },
            quantifiedPeaks: [
              { compoundName: "HMF", compoundRole: "substrate", areaPct: 5.0 },
              {
                compoundName: "FDCA",
                compoundRole: "product",
                yieldPercent: 94.1,
              },
            ],
          },
          {
            spectrumResultId: "spec-direct-1",
            sampleId: "S-05",
            factorValues: { temp: 40, time: 2, solvent: "iPrOH" },
            targetYieldPercent: 86.7,
          },
        ],
      };

      const measured = extractMeasuredPointsFromUnifiedSnapshot(snapshot);

      expect(measured.map((m) => m.runId)).toEqual([
        "S-01",
        "S-02",
        "S-CONV",
        "S-PCT-OBJ",
        "S-03",
        "S-04",
        "S-05",
      ]);

      expect(measured[0]).toMatchObject({
        runId: "S-01",
        source: "optimization",
        temperatureC: 25,
        timeHours: 2,
        solvent: "H2O",
        catalyst: "Cu-N-C",
        yieldPercent: 97.2,
        selectivityPercent: 98.6,
      });

      expect(measured[1]).toMatchObject({
        runId: "S-02",
        temperatureC: 50,
        timeHours: 1.5,
        solvent: "MeCN",
        catalyst: "CuI",
        yieldPercent: 89.4,
      });

      expect(measured[2].yieldPercent).toBe(84.5);
      expect(measured[3].yieldPercent).toBe(91.8);

      // Inherited factors from designs[] for S-03
      expect(measured[4]).toMatchObject({
        runId: "S-03",
        source: "spectrum",
        temperatureC: 45,
        timeHours: 3,
        solvent: "EtOH",
        catalyst: "CuBr2",
        yieldPercent: 92.6,
        selectivityPercent: 96.0,
      });

      expect(measured[5]).toMatchObject({
        runId: "S-04",
        source: "spectrum",
        temperatureC: 35,
        timeHours: 2.5,
        solvent: "H2O",
        yieldPercent: 94.1,
      });

      expect(measured[6]).toMatchObject({
        runId: "S-05",
        source: "spectrum",
        temperatureC: 40,
        timeHours: 2,
        solvent: "iPrOH",
        yieldPercent: 86.7,
      });
    });

    it("also extracts real UnifiedProjectScientificSnapshot OptimizationObservation (inputs/outputs)", () => {
      const realSnapshot = {
        schemaVersion: 2,
        projectId: "proj-bo",
        campaigns: [
          {
            campaignId: "bo-1",
            variables: [
              { key: "temperature", label: "Temp", kind: "continuous", unit: "°C" },
              { key: "duration", label: "Time", kind: "continuous", unit: "min" },
            ],
            objectives: [
              { metric: "yieldPct", label: "Yield (%)", direction: "maximize", weight: 1, unit: "%" },
            ],
            observations: [
              {
                observationId: "bo-obs-1",
                sampleId: "BO-S1",
                roundNumber: 1,
                inputs: { temperature: 70, duration: 120, solvent: "EtOAc" },
                outputs: { yieldPct: 91.35 },
                feasible: true,
                source: "spectrum",
                recordedAt: "2026-12-16T00:00:00Z",
              },
            ],
          },
        ],
      };

      const pts = extractMeasuredPointsFromUnifiedSnapshot(realSnapshot);
      expect(pts).toHaveLength(1);
      expect(pts[0]).toMatchObject({
        runId: "BO-S1",
        source: "optimization",
        temperatureC: 70,
        timeHours: 2,
        solvent: "EtOAc",
        yieldPercent: 91.35,
      });
    });
  });

  describe("diagnoseMeasuredVsLiteratureSota", () => {
    const literaturePoints = [
      {
        id: "lit-1",
        sourceRef: "[#1]",
        paperTitle: "Noble Metal SOTA in DMF",
        doi: "10.1021/jacs.4c00001",
        catalyst: "Pd(OAc)2",
        solvent: "DMF",
        temperatureC: 80,
        timeHours: 6,
        yieldPercent: 95.0,
      },
      {
        id: "lit-2",
        sourceRef: "Ref-2",
        paperTitle: "Earlier Baseline",
        catalyst: "Pd/C",
        solvent: "Toluene",
        temperatureC: 100,
        timeHours: 12,
        yieldPercent: 88.0,
      },
    ] as const;

    it("classifies surpassed_sota (delta >= 0.5) and highlights milder temp, faster time, greener solvent, and earth-abundant catalyst", () => {
      const diagnosis = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "HMF 选择性催化氧化",
        literaturePoints,
        measuredPoints: [
          {
            runId: "EXP-07",
            label: "EXP-07",
            source: "optimization",
            catalyst: "CuBr2",
            solvent: "H2O",
            temperatureC: 25,
            timeHours: 2,
            yieldPercent: 96.4,
          },
        ],
      });

      expect(diagnosis.status).toBe("surpassed_sota");
      expect(diagnosis.literatureBestYield).toBe(95.0);
      expect(diagnosis.literatureBestRef).toBe("[#1]");
      expect(diagnosis.measuredBestYield).toBe(96.4);
      expect(diagnosis.measuredBestRunId).toBe("EXP-07");
      expect(diagnosis.yieldDeltaPercent).toBe(1.4);

      const joinedInsights = diagnosis.diagnosticInsights.join("\n");
      expect(joinedInsights).toContain(
        "实测在更温和温度 (25 °C vs 文献 80 °C) 下运行",
      );
      expect(joinedInsights).toContain("2 h（vs 文献 6 h");
      expect(joinedInsights).toContain("H2O");
      expect(joinedInsights).toContain("DMF");
      expect(joinedInsights).toContain("CuBr2");
      expect(joinedInsights).toContain("Pd(OAc)2");

      // Discussion paragraph must include single-bracketed citations without [[#1]]
      expect(diagnosis.discussionDraftParagraph).toContain("HMF 选择性催化氧化");
      expect(diagnosis.discussionDraftParagraph).toContain("[#1]");
      expect(diagnosis.discussionDraftParagraph).toContain("[Ref-2]");
      expect(diagnosis.discussionDraftParagraph).not.toContain("[[#1]]");
      expect(diagnosis.discussionDraftParagraph).toContain("96.4%");
      expect(diagnosis.discussionDraftParagraph).toContain("95%");
    });

    it("classifies approaching_sota when -5 <= delta < 0.5 (including exact boundaries -5 and +0.49)", () => {
      const nearHigh = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "C-H 芳基化",
        literaturePoints,
        measuredPoints: [
          {
            runId: "RUN-NEAR",
            label: "RUN-NEAR",
            source: "spectrum",
            temperatureC: 80,
            timeHours: 6,
            yieldPercent: 95.49,
          },
        ],
      });
      expect(nearHigh.yieldDeltaPercent).toBe(0.49);
      expect(nearHigh.status).toBe("approaching_sota");

      const exactMinusFive = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "C-H 芳基化",
        literaturePoints,
        measuredPoints: [
          {
            runId: "RUN-M5",
            label: "RUN-M5",
            source: "spectrum",
            yieldPercent: 90.0,
          },
        ],
      });
      expect(exactMinusFive.yieldDeltaPercent).toBe(-5);
      expect(exactMinusFive.status).toBe("approaching_sota");

      const exactPlusHalf = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "C-H 芳基化",
        literaturePoints,
        measuredPoints: [
          {
            runId: "RUN-P05",
            label: "RUN-P05",
            source: "spectrum",
            yieldPercent: 95.5,
          },
        ],
      });
      expect(exactPlusHalf.yieldDeltaPercent).toBe(0.5);
      expect(exactPlusHalf.status).toBe("surpassed_sota");
    });

    it("classifies gap_identified when delta < -5 and provides actionable optimization guidance", () => {
      const gapDiag = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "光催化偶联",
        literaturePoints,
        measuredPoints: [
          {
            runId: "RUN-LOW",
            label: "RUN-LOW",
            source: "optimization",
            temperatureC: 25,
            timeHours: 1,
            solvent: "H2O",
            yieldPercent: 78.25,
          },
        ],
      });

      expect(gapDiag.status).toBe("gap_identified");
      expect(gapDiag.yieldDeltaPercent).toBe(-16.75);
      expect(gapDiag.discussionDraftParagraph).toContain("[#1]");
      expect(gapDiag.discussionDraftParagraph).toContain("78.25%");
    });

    it("classifies no_measured_data when measuredPoints is empty", () => {
      const noMeasured = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "电催化 CO2 还原",
        literaturePoints,
        measuredPoints: [],
      });

      expect(noMeasured.status).toBe("no_measured_data");
      expect(noMeasured.literatureBestYield).toBe(95.0);
      expect(noMeasured.literatureBestRef).toBe("[#1]");
      expect(noMeasured.measuredBestYield).toBeUndefined();
      expect(noMeasured.measuredBestRunId).toBeUndefined();
      expect(noMeasured.yieldDeltaPercent).toBeUndefined();
      expect(noMeasured.discussionDraftParagraph).toContain("[#1]");
    });

    it("surfaces quantitative Space-Time Productivity (%/h) speedup insight when measured hourly yield rate exceeds literature SOTA by >= 15% and omits it below 15%", () => {
      // 96.4% / 2 h = 48.2 %/h vs 95.0% / 6 h = 15.8 %/h -> 3.0x speedup (>= 15%)
      const highProductivity = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "HMF 连续流催化氧化",
        literaturePoints,
        measuredPoints: [
          {
            runId: "FLOW-01",
            label: "FLOW-01",
            source: "optimization",
            temperatureC: 50,
            timeHours: 2,
            yieldPercent: 96.4,
          },
        ],
      });

      expect(highProductivity.diagnosticInsights.join("\n")).toContain(
        "时空产率优势：实测单位时间效率达 48.2 %/h，为文献 SOTA 基准（15.8 %/h）的 3.0× 倍",
      );

      // Exact +15% boundary: 92.0% / 4 h = 23.0 %/h vs 80.0% / 4 h = 20.0 %/h (ratio = 1.15)
      const exactThreshold = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "等时长高产率效率对比",
        literaturePoints: [
          {
            id: "lit-20",
            sourceRef: "[#1]",
            paperTitle: "Baseline 4h Reaction",
            timeHours: 4,
            yieldPercent: 80.0,
          },
        ],
        measuredPoints: [
          {
            runId: "EXP-15PCT",
            label: "EXP-15PCT",
            source: "optimization",
            timeHours: 4,
            yieldPercent: 92.0,
          },
        ],
      });

      expect(exactThreshold.diagnosticInsights.join("\n")).toContain(
        "时空产率优势：实测单位时间效率达 23.0 %/h，为文献 SOTA 基准（20.0 %/h）的 1.2× 倍",
      );

      // Below +15% threshold: 95.0% / 5 h = 19.0 %/h vs 90.0% / 5 h = 18.0 %/h (+5.6% < 15%)
      const subThreshold = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "小幅效率波动测试",
        literaturePoints: [
          {
            id: "lit-18",
            sourceRef: "[#1]",
            paperTitle: "Baseline 5h Reaction",
            timeHours: 5,
            yieldPercent: 90.0,
          },
        ],
        measuredPoints: [
          {
            runId: "EXP-SUB",
            label: "EXP-SUB",
            source: "optimization",
            timeHours: 5,
            yieldPercent: 95.0,
          },
        ],
      });

      expect(subThreshold.diagnosticInsights.join("\n")).not.toContain(
        "时空产率优势",
      );
    });

    it("highlights Selectivity Advantage, Selectivity Parity, and Selectivity Gap (ΔSelectivity) when both measured and literature selectivityPercent are present", () => {
      const litWithSelectivity = [
        {
          id: "lit-sel-1",
          sourceRef: "[#1]",
          paperTitle: "Selective Aerobic Oxidation SOTA",
          catalyst: "Au-Pd/TiO2",
          solvent: "DMF",
          temperatureC: 90,
          timeHours: 4,
          yieldPercent: 94.0,
          selectivityPercent: 96.0,
        },
      ] as const;

      // 1. Selectivity Advantage (98.5% vs 96.0% -> ΔSelectivity = +2.5%)
      const advantage = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "选择性氧化对标",
        literaturePoints: litWithSelectivity,
        measuredPoints: [
          {
            runId: "SEL-ADV",
            label: "SEL-ADV",
            source: "optimization",
            yieldPercent: 95.2,
            selectivityPercent: 98.5,
          },
        ],
      });
      const advantageText = advantage.diagnosticInsights.join("\n");
      expect(advantageText).toContain(
        "选择性对标：实测选择性 98.5% vs 文献 96%（Δ = +2.5%）",
      );
      expect(advantageText).toContain("选择性优势");
      expect(advantageText).toContain("ΔSelectivity = +2.5%");

      // 2. Selectivity Parity (96.2% vs 96.0% -> ΔSelectivity = +0.2%)
      const parity = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "选择性氧化对标",
        literaturePoints: litWithSelectivity,
        measuredPoints: [
          {
            runId: "SEL-PAR",
            label: "SEL-PAR",
            source: "spectrum",
            yieldPercent: 94.1,
            selectivityPercent: 96.2,
          },
        ],
      });
      const parityText = parity.diagnosticInsights.join("\n");
      expect(parityText).toContain(
        "选择性对标：实测选择性 96.2% vs 文献 96%（Δ = +0.2%）",
      );
      expect(parityText).toContain("选择性持平");
      expect(parityText).toContain("ΔSelectivity = +0.2%");

      // 3. Selectivity Gap (90.5% vs 96.0% -> ΔSelectivity = -5.5%)
      const selGap = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "选择性氧化对标",
        literaturePoints: litWithSelectivity,
        measuredPoints: [
          {
            runId: "SEL-GAP",
            label: "SEL-GAP",
            source: "spectrum",
            yieldPercent: 93.0,
            selectivityPercent: 90.5,
          },
        ],
      });
      const selGapText = selGap.diagnosticInsights.join("\n");
      expect(selGapText).toContain(
        "选择性对标：实测选择性 90.5% vs 文献 96%（Δ = -5.5%）",
      );
      expect(selGapText).toContain("ΔSelectivity = -5.5%");
    });
  });

  describe("requestLiteratureBenchmarkHandoff & consumeLiteratureBenchmarkHandoff", () => {
    it("stores in memory + sessionStorage (120s TTL) and dispatches ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-16T10:00:00Z"));

      const storageMap = new Map<string, string>();
      const fakeTarget = new EventTarget();
      const fakeWindow = {
        sessionStorage: {
          getItem: (k: string) => storageMap.get(k) ?? null,
          setItem: (k: string, v: string) => {
            storageMap.set(k, v);
          },
          removeItem: (k: string) => {
            storageMap.delete(k);
          },
        },
        addEventListener: fakeTarget.addEventListener.bind(fakeTarget),
        removeEventListener: fakeTarget.removeEventListener.bind(fakeTarget),
        dispatchEvent: fakeTarget.dispatchEvent.bind(fakeTarget),
      };
      vi.stubGlobal("window", fakeWindow);

      const receivedEvents: LiteratureBenchmarkHandoffPayload[] = [];
      fakeWindow.addEventListener(
        ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
        (evt: Event) => {
          receivedEvents.push(
            (evt as CustomEvent<LiteratureBenchmarkHandoffPayload>).detail,
          );
        },
      );

      const payload: LiteratureBenchmarkHandoffPayload = {
        projectId: "proj-hmf",
        topicQuery: "HMF oxidation",
        sotaPoints: [
          {
            id: "lit-1",
            sourceRef: "[#1]",
            paperTitle: "SOTA HMF Oxidation",
            yieldPercent: 96.4,
            temperatureC: 80,
            timeHours: 4,
          },
        ],
        createdAt: Date.now(),
      };

      requestLiteratureBenchmarkHandoff(payload);

      expect(receivedEvents).toHaveLength(1);
      expect(receivedEvents[0]).toEqual(payload);
      expect(
        storageMap.get("illuminate:pending-literature-benchmark-handoff"),
      ).toBe(JSON.stringify(payload));

      const consumed = consumeLiteratureBenchmarkHandoff();
      expect(consumed).toEqual(payload);
      expect(
        storageMap.has("illuminate:pending-literature-benchmark-handoff"),
      ).toBe(false);
      expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();

      // Verify sessionStorage fallback within 120s TTL vs expiry at >=120s
      storageMap.set(
        "illuminate:pending-literature-benchmark-handoff",
        JSON.stringify(payload),
      );
      vi.advanceTimersByTime(119_000);
      expect(consumeLiteratureBenchmarkHandoff()).toEqual(payload);

      requestLiteratureBenchmarkHandoff(payload);
      vi.advanceTimersByTime(120_500);
      expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
    });
  });
});
