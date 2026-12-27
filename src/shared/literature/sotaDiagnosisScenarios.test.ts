import { describe, expect, it } from "vitest";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";
import {
  diagnoseMeasuredVsLiteratureSota,
  extractLiteratureSotaPoints,
  extractMeasuredPointsFromUnifiedSnapshot,
  type LiteratureSotaPoint,
  type MeasuredExperimentPoint,
} from "./sotaBenchmarkDiagnosis.js";

describe("SOTA Benchmark Diagnosis Scenarios & Scientific Edge Cases", () => {
  it("extractLiteratureSotaPoints normalizes room-temperature aliases, Kelvin, yield ranges, full-width %, and fallback [#N] refs", () => {
    const rows: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "   ",
        paperTitle: "   ",
        catalyst: "Fe-N-C",
        solvent: "water",
        temperatureRaw: "room temperature",
        timeRaw: "45 分钟",
        yieldOrSelectivity: "86–92.4% isolated yield",
        evidenceSnippet: "Afforded 86–92.4% isolated yield in water at room temperature within 45 min.",
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Bilingual Green Ethanol Catalysis",
        doi: "10.1021/acscatal.6c00102",
        catalyst: "CuOx/CeO2",
        solvent: "EtOH",
        temperatureRaw: "室温",
        timeRaw: "90 mins",
        yieldOrSelectivity: "95.5％ 收率，98.2％ 选择性",
        evidenceSnippet: "室温乙醇体系下获得 95.5％ 收率，98.2％ 选择性。",
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Kelvin Reported Electrocatalysis",
        catalyst: "Pt",
        solvent: "DMF",
        temperatureRaw: "298.15 K",
        timeRaw: "2.5 小时",
        yieldOrSelectivity: "91.0% (± 0.8%) Faradaic efficiency, 96.4% ee",
        evidenceSnippet: "At 298.15 K for 2.5 h, achieved 91.0% (± 0.8%) Faradaic efficiency.",
      },
      {
        sourceRef: "[#4]",
        paperTitle: "Selectivity-Only Chemoselective Report",
        catalyst: "Pd/C",
        solvent: "DCE",
        temperatureRaw: "353.15 K",
        timeHours: 4,
        yieldOrSelectivity: "97.8% selectivity",
        evidenceSnippet: "Reached 97.8% selectivity at 353.15 K.",
      },
    ];

    const points = extractLiteratureSotaPoints(rows);

    expect(points).toHaveLength(4);
    expect(points[0]).toEqual({
      id: "lit-sota-1",
      sourceRef: "[#1]",
      paperTitle: "Untitled Paper",
      catalyst: "Fe-N-C",
      solvent: "water",
      temperatureC: 25,
      timeHours: 0.75,
      yieldPercent: 92.4,
    });
    expect(points[1]).toMatchObject({
      id: "lit-sota-2",
      sourceRef: "[#2]",
      doi: "10.1021/acscatal.6c00102",
      catalyst: "CuOx/CeO2",
      solvent: "EtOH",
      temperatureC: 25,
      timeHours: 1.5,
      yieldPercent: 95.5,
      selectivityPercent: 98.2,
    });
    expect(points[2]).toMatchObject({
      id: "lit-sota-3",
      sourceRef: "[#3]",
      catalyst: "Pt",
      solvent: "DMF",
      temperatureC: 25,
      timeHours: 2.5,
      yieldPercent: 91,
      selectivityPercent: 96.4,
    });
    expect(points[3]).toMatchObject({
      id: "lit-sota-4",
      sourceRef: "[#4]",
      catalyst: "Pd/C",
      solvent: "DCE",
      temperatureC: 80,
      timeHours: 4,
      yieldPercent: 97.8,
      selectivityPercent: 97.8,
    });
  });

  it("extractLiteratureSotaPoints enforces zero-hallucination on non-arrays, TON/TOF/mass strings, and out-of-bounds metrics", () => {
    expect(
      extractLiteratureSotaPoints(
        null as unknown as readonly ExtractedReactionConditionRow[],
      ),
    ).toEqual([]);
    expect(
      extractLiteratureSotaPoints(
        {} as unknown as readonly ExtractedReactionConditionRow[],
      ),
    ).toEqual([]);

    const adversarialRows = [
      null,
      undefined,
      {
        sourceRef: "[#1]",
        paperTitle: "Turnover Numbers Without Percent",
        yieldOrSelectivity: "TON = 1450, TOF = 320 h-1",
        evidenceSnippet: "TON = 1450, TOF = 320 h-1.",
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Mass and Molar Quantity Only",
        yieldOrSelectivity: "isolated 98.5 mg (0.49 mmol)",
        evidenceSnippet: "Afforded 98.5 mg.",
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Out-of-Bounds Percentages and Error Bars",
        yieldOrSelectivity: "104.5% yield, -2.0% conv., 90 ± 125% selectivity",
        evidenceSnippet: "Corrupted OCR percentages.",
      },
      {
        sourceRef: "[#4]",
        paperTitle: "Valid Yield With Unphysical Temp and Zero Time",
        catalyst: "Fe-N-C",
        solvent: "water",
        temperatureRaw: "-250 °C",
        timeRaw: "0 min",
        yieldOrSelectivity: "88.2% yield",
        evidenceSnippet: "88.2% yield.",
      },
    ] as unknown as readonly ExtractedReactionConditionRow[];

    const points = extractLiteratureSotaPoints(adversarialRows);

    expect(points).toHaveLength(1);
    expect(points[0]).toEqual({
      id: "lit-sota-6",
      sourceRef: "[#4]",
      paperTitle: "Valid Yield With Unphysical Temp and Zero Time",
      catalyst: "Fe-N-C",
      solvent: "water",
      yieldPercent: 88.2,
    });
    expect(points[0].temperatureC).toBeUndefined();
    expect(points[0].timeHours).toBeUndefined();
  });

  it("extractMeasuredPointsFromUnifiedSnapshot handles Kelvin/minute units, Chinese keys, HPLC peaks, design fallbacks, and adversarial noise", () => {
    const snapshot = {
      experiments: [
        {
          experimentId: "exp-1",
          samples: [
            {
              sampleId: "HPLC-RT-1",
              conditionValues: {
                反应温度: "r.t.",
                反应时间: "30 min",
                反应溶剂: "EtOH",
                光催化剂: "CuOx",
                催化剂负载量: "5 mol%",
              },
            },
          ],
        },
      ],
      designs: [
        {
          designId: "doe-1",
          factors: [
            { key: "T", unit: "K" },
            { key: "duration", unit: "分钟" },
          ],
          fixedConditions: [{ key: "solvent", value: "water" }],
          rows: [
            {
              runId: "DOE-ONLY-1",
              label: "DoE Screening Run 1",
              factorValues: { T: 298.15, duration: 120, catalyst: "Fe-N-C" },
              measuredMetrics: { yieldPercent: 93.4, selectivityPercent: 97.1 },
            },
            {
              runId: "OPT-DUP-1",
              factorValues: { T: 353.15, duration: 240, catalyst: "Pd/C" },
              measuredMetrics: { yieldPercent: 80.0 },
            },
          ],
        },
      ],
      campaigns: [
        {
          campaignId: "camp-green",
          variables: [
            { key: "temperature", unit: "K" },
            { key: "time", unit: "min" },
          ],
          observations: [
            {
              runId: "OPT-DUP-1",
              inputs: {
                temperature: 298.15,
                time: 90,
                溶剂: "water",
                催化剂用量: "10 mg",
                电催化剂: "Fe-N-C",
              },
              outputs: { yieldPct: 96.8, ee: 99.0 },
            },
            {
              runId: "NOISE-IMPURITY",
              inputs: { temperature: 300, time: 60 },
              objectiveValues: {
                impurity_pct: 4.5,
                byproduct_percent: 2.1,
                mass_balance_pct: 98.7,
              },
            },
            {
              runId: "OUT-OF-RANGE-OBS",
              inputs: { temperature: 300, time: 60 },
              objectiveValues: { yield: 112.4 },
            },
            {
              runId: "LIT-PRIOR",
              source: "literature",
              inputs: { temperature: 373.15, time: 360 },
              outputs: { yieldPct: 99.5 },
            },
          ],
        },
      ],
      spectrumResults: [
        {
          id: "hplc-batch-1",
          source: "hplc",
          quantifiedPeaks: [
            {
              sampleId: "HPLC-RT-1",
              compoundRole: "substrate",
              yieldPercent: 8.5,
            },
            {
              sampleId: "HPLC-RT-1",
              sampleName: "HPLC Room-Temp EtOH Run",
              compoundRole: "product",
              yieldPercent: 94.6,
              selectivityPercent: 98.4,
            },
          ],
        },
      ],
    };

    const measured = extractMeasuredPointsFromUnifiedSnapshot(snapshot);

    expect(measured).toHaveLength(3);
    expect(measured[0]).toEqual({
      runId: "OPT-DUP-1",
      label: "OPT-DUP-1",
      source: "optimization",
      temperatureC: 25,
      timeHours: 1.5,
      solvent: "water",
      catalyst: "Fe-N-C",
      yieldPercent: 96.8,
      selectivityPercent: 99,
    });
    expect(measured[1]).toEqual({
      runId: "HPLC-RT-1",
      label: "HPLC Room-Temp EtOH Run",
      source: "hplc",
      temperatureC: 25,
      timeHours: 0.5,
      solvent: "EtOH",
      catalyst: "CuOx",
      yieldPercent: 94.6,
      selectivityPercent: 98.4,
    });
    expect(measured[2]).toEqual({
      runId: "DOE-ONLY-1",
      label: "DoE Screening Run 1",
      source: "design",
      temperatureC: 25,
      timeHours: 2,
      solvent: "water",
      catalyst: "Fe-N-C",
      yieldPercent: 93.4,
      selectivityPercent: 97.1,
    });
  });

  it("highlights CHEM21 green solvents (water, EtOH) replacing hazardous solvents (DMF, DCE) in surpassed_sota diagnosis", () => {
    const waterVsDmf = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "水相自由基交叉偶联",
      literaturePoints: [
        {
          id: "lit-dmf",
          sourceRef: "[#1]",
          paperTitle: "DMF Mediated Coupling",
          catalyst: "Pd/C",
          solvent: "DMF",
          temperatureC: 90,
          timeHours: 8,
          yieldPercent: 91.0,
        },
      ],
      measuredPoints: [
        {
          runId: "GREEN-H2O-1",
          label: "GREEN-H2O-1",
          source: "optimization",
          catalyst: "Fe-N-C",
          solvent: "water",
          temperatureC: 25,
          timeHours: 2,
          yieldPercent: 94.5,
        },
      ],
    });

    expect(waterVsDmf.status).toBe("surpassed_sota");
    expect(waterVsDmf.yieldDeltaPercent).toBe(3.5);
    expect(waterVsDmf.diagnosticInsights.join("\n")).toContain(
      "溶剂可持续性更优：实测采用绿色优选溶剂 water 替代文献中的 DMF",
    );
    expect(waterVsDmf.discussionDraftParagraph).toContain(
      "更具绿色可持续性的溶剂体系（water 替代 DMF）",
    );
    expect(waterVsDmf.discussionDraftParagraph).toContain("[#1]");

    const etohVsDce = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "醇相选择性氧化反应",
      literaturePoints: [
        {
          id: "lit-dce",
          sourceRef: "[#2]",
          paperTitle: "DCE Oxidation Protocol",
          catalyst: "Pt",
          solvent: "DCE",
          temperatureC: 80,
          timeHours: 6,
          yieldPercent: 89.2,
        },
      ],
      measuredPoints: [
        {
          runId: "GREEN-ETOH-1",
          label: "GREEN-ETOH-1",
          source: "hplc",
          catalyst: "CuOx",
          solvent: "EtOH",
          temperatureC: 25,
          timeHours: 3,
          yieldPercent: 92.0,
        },
      ],
    });

    expect(etohVsDce.status).toBe("surpassed_sota");
    expect(etohVsDce.yieldDeltaPercent).toBe(2.8);
    expect(etohVsDce.diagnosticInsights.join("\n")).toContain(
      "溶剂可持续性更优：实测采用绿色优选溶剂 EtOH 替代文献中的 DCE",
    );
    expect(etohVsDce.discussionDraftParagraph).toContain(
      "更具绿色可持续性的溶剂体系（EtOH 替代 DCE）",
    );
    expect(etohVsDce.discussionDraftParagraph).toContain("[#2]");
  });

  it("flags CHEM21 solvent sustainability regression when measured uses DMF/DCE against green water/EtOH SOTA and recognizes water/H2O parity", () => {
    const dceVsEtohRegression = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "绿色溶剂替代评估",
      literaturePoints: [
        {
          id: "lit-green-etoh",
          sourceRef: "[#3]",
          paperTitle: "Green Ethanol SOTA",
          catalyst: "Fe-N-C",
          solvent: "EtOH",
          temperatureC: 60,
          timeHours: 4,
          yieldPercent: 93.0,
        },
      ],
      measuredPoints: [
        {
          runId: "HAZ-DCE-RUN",
          label: "HAZ-DCE-RUN",
          source: "spectrum",
          catalyst: "Fe-N-C",
          solvent: "DCE",
          temperatureC: 60,
          timeHours: 4,
          yieldPercent: 91.5,
        },
      ],
    });

    expect(dceVsEtohRegression.status).toBe("approaching_sota");
    expect(dceVsEtohRegression.diagnosticInsights.join("\n")).toContain(
      "溶剂可持续性改进空间：实测当前采用 DCE，而文献已在更绿色溶剂 EtOH 中实现高产率 [#3]",
    );
    expect(dceVsEtohRegression.discussionDraftParagraph).not.toContain(
      "更具绿色可持续性的溶剂体系",
    );

    const waterSynonymParity = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "水相催化重现性核验",
      literaturePoints: [
        {
          id: "lit-h2o",
          sourceRef: "[#1]",
          paperTitle: "Aqueous SOTA",
          solvent: "H2O",
          yieldPercent: 90.0,
        },
      ],
      measuredPoints: [
        {
          runId: "MEAS-WATER",
          label: "MEAS-WATER",
          source: "optimization",
          solvent: "water",
          yieldPercent: 91.2,
        },
      ],
    });

    expect(waterSynonymParity.diagnosticInsights.join("\n")).toContain(
      "溶剂体系与文献一致采用绿色溶剂 (water)，兼具良好的合成可持续性。",
    );
  });

  it("distinguishes earth-abundant (Fe-N-C, Cu-CuOx, CuOx) vs noble metal (Pd/C, Pt) catalysts and blocks noble-doped false positives", () => {
    const feNcVsPdC = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "非贵金属单原子催化氢化",
      literaturePoints: [
        {
          id: "lit-pdc",
          sourceRef: "[#1]",
          paperTitle: "Commercial Pd/C Benchmark",
          catalyst: "Pd/C",
          solvent: "DMF",
          temperatureC: 80,
          timeHours: 4,
          yieldPercent: 94.0,
        },
      ],
      measuredPoints: [
        {
          runId: "EARTH-FE-1",
          label: "EARTH-FE-1",
          source: "optimization",
          catalyst: "Fe-N-C",
          solvent: "EtOH",
          temperatureC: 25,
          timeHours: 2,
          yieldPercent: 95.2,
        },
      ],
    });

    expect(feNcVsPdC.diagnosticInsights.join("\n")).toContain(
      "催化剂成本与资源优势：实测采用丰产非贵金属催化体系 (Fe-N-C) 对标文献贵金属催化剂 (Pd/C)。",
    );
    expect(feNcVsPdC.discussionDraftParagraph).toContain(
      "丰产非贵金属催化体系（Fe-N-C vs Pd/C）",
    );

    const cuOxCompositeVsPt = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "铜基氧化物电催化氧化",
      literaturePoints: [
        {
          id: "lit-pt",
          sourceRef: "[#2]",
          paperTitle: "Pt Electrode SOTA",
          catalyst: "Pt",
          solvent: "water",
          yieldPercent: 92.0,
        },
      ],
      measuredPoints: [
        {
          runId: "EARTH-CU-1",
          label: "EARTH-CU-1",
          source: "optimization",
          catalyst: "Cu-CuOx",
          solvent: "water",
          yieldPercent: 93.0,
        },
      ],
    });

    expect(cuOxCompositeVsPt.diagnosticInsights.join("\n")).toContain(
      "催化剂成本与资源优势：实测采用丰产非贵金属催化体系 (Cu-CuOx) 对标文献贵金属催化剂 (Pt)。",
    );

    // Standalone "CuOx" vs "Pt" still reports grounded catalyst comparison with [#N] provenance
    const standaloneCuOxVsPt = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "CuOx 纳米簇催化氧化",
      literaturePoints: [
        {
          id: "lit-pt-2",
          sourceRef: "[#4]",
          paperTitle: "Pt Nanoparticle Benchmark",
          catalyst: "Pt",
          yieldPercent: 92.5,
        },
      ],
      measuredPoints: [
        {
          runId: "CUOX-ONLY",
          label: "CUOX-ONLY",
          source: "spectrum",
          catalyst: "CuOx",
          yieldPercent: 93.5,
        },
      ],
    });

    expect(standaloneCuOxVsPt.diagnosticInsights.join("\n")).toContain(
      "催化剂体系差异：实测采用 CuOx（文献 SOTA 为 Pt [#4]）",
    );

    // Noble-doped bimetallic catalyst must NOT falsely claim noble-metal-free earth-abundant advantage
    const nobleDopedGuard = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "双金属掺杂对照",
      literaturePoints: [
        {
          id: "lit-pdc-2",
          sourceRef: "[#5]",
          paperTitle: "Pd/C Baseline",
          catalyst: "Pd/C",
          yieldPercent: 90.0,
        },
      ],
      measuredPoints: [
        {
          runId: "PT-DOPED-FE",
          label: "PT-DOPED-FE",
          source: "optimization",
          catalyst: "Pt-Fe-N-C",
          yieldPercent: 94.0,
        },
      ],
    });

    expect(nobleDopedGuard.diagnosticInsights.join("\n")).not.toContain(
      "丰产非贵金属催化体系",
    );
    expect(nobleDopedGuard.diagnosticInsights.join("\n")).toContain(
      "催化剂体系差异：实测采用 Pt-Fe-N-C（文献 SOTA 为 Pd/C [#5]）",
    );
  });

  it("evaluates room-temperature (25 °C) mildness across surpassed_sota, kinetic-limited gap_identified, and reverse thermal penalty", () => {
    const highTempLit: readonly LiteratureSotaPoint[] = [
      {
        id: "lit-120c",
        sourceRef: "[#1]",
        paperTitle: "High-Temperature Pressurized Oxidation",
        catalyst: "Pd/C",
        solvent: "DMF",
        temperatureC: 120,
        timeHours: 10,
        yieldPercent: 94.0,
      },
    ];

    const rtSurpassed = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "室温温和催化氧化",
      literaturePoints: highTempLit,
      measuredPoints: [
        {
          runId: "RT-WIN",
          label: "RT-WIN",
          source: "optimization",
          catalyst: "Fe-N-C",
          solvent: "water",
          temperatureC: 25,
          timeHours: 2,
          yieldPercent: 95.6,
        },
      ],
    });

    expect(rtSurpassed.status).toBe("surpassed_sota");
    expect(rtSurpassed.diagnosticInsights.join("\n")).toContain(
      "实测在更温和温度 (25 °C vs 文献 120 °C) 下运行（降低 95 °C）",
    );
    expect(rtSurpassed.discussionDraftParagraph).toContain(
      "更温和的反应温度（25 °C vs 120 °C）",
    );

    const rtKineticGap = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "室温动力学受限体系",
      literaturePoints: highTempLit,
      measuredPoints: [
        {
          runId: "RT-GAP",
          label: "RT-GAP",
          source: "optimization",
          catalyst: "Fe-N-C",
          solvent: "EtOH",
          temperatureC: 25,
          timeHours: 2,
          yieldPercent: 76.0,
        },
      ],
    });

    expect(rtKineticGap.status).toBe("gap_identified");
    expect(rtKineticGap.diagnosticInsights.join("\n")).toContain(
      "若受动力学活化限制，可尝试向 120 °C 梯度升温以弥合产率差距",
    );
    expect(rtKineticGap.discussionDraftParagraph).toContain(
      "温和条件下的动力学转化阈值",
    );

    const hotterThanRtLit = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "高温实测对标室温文献",
      literaturePoints: [
        {
          id: "lit-rt",
          sourceRef: "[#2]",
          paperTitle: "Room Temp Photocatalysis",
          temperatureC: 25,
          yieldPercent: 91.0,
        },
      ],
      measuredPoints: [
        {
          runId: "HOT-85C",
          label: "HOT-85C",
          source: "spectrum",
          temperatureC: 85,
          yieldPercent: 91.2,
        },
      ],
    });

    expect(hotterThanRtLit.diagnosticInsights.join("\n")).toContain(
      "实测反应温度高于文献基准 (85 °C vs 文献 25 °C，高出 60 °C)",
    );
  });

  it("verifies exact classification boundaries for surpassed_sota, approaching_sota, gap_identified, and no_measured_data", () => {
    const litBaseline: readonly LiteratureSotaPoint[] = [
      {
        id: "lit-90",
        sourceRef: "[#1]",
        paperTitle: "90% Benchmark",
        catalyst: "Pt",
        solvent: "DCE",
        temperatureC: 80,
        timeHours: 5,
        yieldPercent: 90.0,
      },
    ];

    const makeDiag = (measuredYield?: number) =>
      diagnoseMeasuredVsLiteratureSota({
        topicTitle: "阈值边界标定",
        literaturePoints: litBaseline,
        measuredPoints:
          measuredYield === undefined
            ? []
            : [
                {
                  runId: `RUN-${measuredYield}`,
                  label: `RUN-${measuredYield}`,
                  source: "optimization",
                  yieldPercent: measuredYield,
                },
              ],
      });

    const surpassedBoundary = makeDiag(90.5);
    expect(surpassedBoundary.status).toBe("surpassed_sota");
    expect(surpassedBoundary.yieldDeltaPercent).toBe(0.5);

    const approachingUpper = makeDiag(90.49);
    expect(approachingUpper.status).toBe("approaching_sota");
    expect(approachingUpper.yieldDeltaPercent).toBe(0.49);

    const approachingLower = makeDiag(85.0);
    expect(approachingLower.status).toBe("approaching_sota");
    expect(approachingLower.yieldDeltaPercent).toBe(-5);

    const gapBoundary = makeDiag(84.99);
    expect(gapBoundary.status).toBe("gap_identified");
    expect(gapBoundary.yieldDeltaPercent).toBe(-5.01);

    const noMeasured = makeDiag(undefined);
    expect(noMeasured.status).toBe("no_measured_data");
    expect(noMeasured.literatureBestYield).toBe(90);
    expect(noMeasured.measuredBestYield).toBeUndefined();
    expect(noMeasured.measuredBestRunId).toBeUndefined();
    expect(noMeasured.yieldDeltaPercent).toBeUndefined();
  });

  it("breaks ties deterministically by higher selectivity, then milder temperature, then shorter reaction time", () => {
    const tiedLitPoints: readonly LiteratureSotaPoint[] = [
      {
        id: "lit-hot-slow",
        sourceRef: "[#1]",
        paperTitle: "Hot Slow Protocol",
        catalyst: "Pd/C",
        solvent: "DMF",
        temperatureC: 110,
        timeHours: 12,
        yieldPercent: 93.0,
        selectivityPercent: 98.0,
      },
      {
        id: "lit-rt-slow",
        sourceRef: "[#2]",
        paperTitle: "Room Temp Slow Protocol",
        catalyst: "Pt",
        solvent: "DCE",
        temperatureC: 25,
        timeHours: 8,
        yieldPercent: 93.0,
        selectivityPercent: 98.0,
      },
      {
        id: "lit-rt-fast",
        sourceRef: "[#3]",
        paperTitle: "Room Temp Fast Protocol",
        catalyst: "Pt",
        solvent: "DCE",
        temperatureC: 25,
        timeHours: 2,
        yieldPercent: 93.0,
        selectivityPercent: 98.0,
      },
      {
        id: "lit-low-sel",
        sourceRef: "[#4]",
        paperTitle: "Lower Selectivity Protocol",
        temperatureC: 20,
        timeHours: 1,
        yieldPercent: 93.0,
        selectivityPercent: 91.0,
      },
    ];

    const tiedMeasured: readonly MeasuredExperimentPoint[] = [
      {
        runId: "M-80C",
        label: "M-80C",
        source: "optimization",
        catalyst: "Fe-N-C",
        solvent: "water",
        temperatureC: 80,
        timeHours: 3,
        yieldPercent: 94.0,
        selectivityPercent: 99.0,
      },
      {
        runId: "M-25C",
        label: "M-25C",
        source: "hplc",
        catalyst: "Fe-N-C",
        solvent: "water",
        temperatureC: 25,
        timeHours: 1.5,
        yieldPercent: 94.0,
        selectivityPercent: 99.0,
      },
    ];

    const diagnosis = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "多指标并列最优遴选",
      literaturePoints: tiedLitPoints,
      measuredPoints: tiedMeasured,
    });

    expect(diagnosis.literatureBestRef).toBe("[#3]");
    expect(diagnosis.measuredBestRunId).toBe("M-25C");
    expect(diagnosis.status).toBe("surpassed_sota");
    // All tied literature yields are 93.0%, so discussion must NOT emit a degenerate "93%–93%" range
    expect(diagnosis.discussionDraftParagraph).not.toContain("93%–93%");
    expect(diagnosis.discussionDraftParagraph).toContain("[#3]");
  });

  it("formats deduplicated [#N] citations in discussionDraftParagraph across all 4 statuses without double-bracketing", () => {
    const multiPaperLit: readonly LiteratureSotaPoint[] = [
      {
        id: "lit-a1",
        sourceRef: "[#1]",
        paperTitle: "Paper One Entry A",
        catalyst: "Pd/C",
        solvent: "DMF",
        temperatureC: 100,
        timeHours: 8,
        yieldPercent: 78.5,
      },
      {
        id: "lit-a2",
        sourceRef: "[#1]",
        paperTitle: "Paper One Entry B",
        catalyst: "Pd/C",
        solvent: "DMF",
        temperatureC: 110,
        timeHours: 8,
        yieldPercent: 84.0,
      },
      {
        id: "lit-b",
        sourceRef: "#2",
        paperTitle: "Paper Two Unbracketed Ref",
        catalyst: "Pt",
        solvent: "DCE",
        temperatureC: 90,
        timeHours: 6,
        yieldPercent: 94.2,
      },
      {
        id: "lit-c",
        sourceRef: "[#3]",
        paperTitle: "Paper Three Intermediate",
        catalyst: "Pd/C",
        solvent: "DCE",
        temperatureC: 85,
        timeHours: 5,
        yieldPercent: 88.0,
      },
    ];

    const scenarios: ReadonlyArray<{
      readonly measuredPoints: readonly MeasuredExperimentPoint[];
      readonly expectedStatus:
        | "surpassed_sota"
        | "approaching_sota"
        | "gap_identified"
        | "no_measured_data";
    }> = [
      {
        expectedStatus: "surpassed_sota",
        measuredPoints: [
          {
            runId: "EXP-SURPASS",
            label: "EXP-SURPASS",
            source: "optimization",
            catalyst: "Fe-N-C",
            solvent: "water",
            temperatureC: 25,
            timeHours: 2,
            yieldPercent: 96.0,
          },
        ],
      },
      {
        expectedStatus: "approaching_sota",
        measuredPoints: [
          {
            runId: "EXP-APPROACH",
            label: "EXP-APPROACH",
            source: "hplc",
            catalyst: "CuOx",
            solvent: "EtOH",
            temperatureC: 25,
            timeHours: 3,
            yieldPercent: 92.5,
          },
        ],
      },
      {
        expectedStatus: "gap_identified",
        measuredPoints: [
          {
            runId: "EXP-GAP",
            label: "EXP-GAP",
            source: "spectrum",
            catalyst: "Fe-N-C",
            solvent: "EtOH",
            temperatureC: 25,
            timeHours: 1,
            yieldPercent: 81.0,
          },
        ],
      },
      {
        expectedStatus: "no_measured_data",
        measuredPoints: [],
      },
    ];

    for (const scenario of scenarios) {
      const diag = diagnoseMeasuredVsLiteratureSota({
        topicTitle: "多文献引用规范核验",
        literaturePoints: multiPaperLit,
        measuredPoints: scenario.measuredPoints,
      });

      expect(diag.status).toBe(scenario.expectedStatus);
      expect(diag.discussionDraftParagraph).toContain("78.5%–94.2%（[#1], [#2], [#3]）");
      if (scenario.expectedStatus === "no_measured_data") {
        expect(diag.discussionDraftParagraph).toContain("94.2% 产率 [#2]");
      } else {
        expect(diag.discussionDraftParagraph).toContain("达到 94.2% [#2]");
      }
      expect(diag.discussionDraftParagraph).toContain("[#2]");
      expect(diag.discussionDraftParagraph).not.toContain("[[#1]]");
      expect(diag.discussionDraftParagraph).not.toContain("[[#2]]");
      expect(diag.discussionDraftParagraph).not.toContain("[#1], [#1]");
    }
  });

  it("preserves zero-hallucination invariants when literaturePoints is empty (both with and without measured runs)", () => {
    const measuredOnly = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "   ",
      literaturePoints: [],
      measuredPoints: [
        {
          runId: "BASE-01",
          label: "BASE-01",
          source: "optimization",
          catalyst: "Fe-N-C",
          solvent: "water",
          temperatureC: 25,
          timeHours: 2,
          yieldPercent: 88.6,
        },
      ],
    });

    expect(measuredOnly.topicTitle).toBe("目标反应体系");
    expect(measuredOnly.status).toBe("approaching_sota");
    expect(measuredOnly.literatureBestYield).toBe(0);
    expect(measuredOnly.literatureBestRef).toBe("");
    expect(measuredOnly.yieldDeltaPercent).toBeUndefined();
    expect(measuredOnly.discussionDraftParagraph).toContain("BASE-01");
    expect(measuredOnly.discussionDraftParagraph).toContain("88.6%");
    expect(measuredOnly.discussionDraftParagraph).not.toMatch(/\[#\d+\]/);

    const bothEmpty = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "",
      literaturePoints: [],
      measuredPoints: [],
    });

    expect(bothEmpty.topicTitle).toBe("目标反应体系");
    expect(bothEmpty.status).toBe("no_measured_data");
    expect(bothEmpty.literatureBestYield).toBe(0);
    expect(bothEmpty.measuredBestYield).toBeUndefined();
    expect(bothEmpty.discussionDraftParagraph).toContain("尚未提取到明确的定量产率基准");
    expect(bothEmpty.discussionDraftParagraph).not.toMatch(/\[#\d+\]/);
  });

  it("integrates extractLiteratureSotaPoints + extractMeasuredPointsFromUnifiedSnapshot + diagnoseMeasuredVsLiteratureSota end-to-end", () => {
    const rawLiteratureRows: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1]",
        paperTitle: "Pd/C Catalyzed Oxidation in DMF",
        catalyst: "Pd/C",
        solvent: "DMF",
        temperatureRaw: "100 °C",
        timeRaw: "8 h",
        yieldOrSelectivity: "89.0% yield, 94.0% selectivity",
        evidenceSnippet: "Pd/C in DMF at 100 °C for 8 h gave 89.0% yield, 94.0% selectivity.",
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Pt Catalyzed Oxidation in DCE",
        catalyst: "Pt",
        solvent: "DCE",
        temperatureRaw: "80 °C",
        timeRaw: "6 h",
        yieldOrSelectivity: "93.5 ± 0.6% yield, 96.0% selectivity",
        evidenceSnippet: "Pt in DCE at 80 °C for 6 h afforded 93.5 ± 0.6% yield and 96.0% selectivity.",
      },
    ];

    const projectSnapshot = {
      campaigns: [
        {
          campaignId: "camp-e2e",
          observations: [
            {
              sampleId: "EXP-ETOH-CUOX",
              factorValues: {
                catalyst: "CuOx",
                solvent: "EtOH",
                temperature: "40 °C",
                time: "3 h",
              },
              objectiveValues: {
                yield: 92.8,
                selectivity: 97.0,
              },
            },
          ],
        },
      ],
      spectrumResults: [
        {
          id: "hplc-e2e",
          source: "hplc",
          samples: [
            {
              sampleId: "EXP-WATER-FENC",
              conditionValues: {
                catalyst: "Fe-N-C",
                solvent: "water",
                temperature: "r.t.",
                time: "90 min",
              },
              metrics: {
                yieldPct: 96.2,
                selectivityPct: 98.5,
              },
            },
          ],
        },
      ],
    };

    const litPoints = extractLiteratureSotaPoints(rawLiteratureRows);
    const measuredPoints = extractMeasuredPointsFromUnifiedSnapshot(projectSnapshot);
    const diagnosis = diagnoseMeasuredVsLiteratureSota({
      topicTitle: "生物质醇绿色催化选择性氧化",
      literaturePoints: litPoints,
      measuredPoints,
    });

    expect(diagnosis.status).toBe("surpassed_sota");
    expect(diagnosis.literatureBestRef).toBe("[#2]");
    expect(diagnosis.literatureBestYield).toBe(93.5);
    expect(diagnosis.measuredBestRunId).toBe("EXP-WATER-FENC");
    expect(diagnosis.measuredBestYield).toBe(96.2);
    expect(diagnosis.yieldDeltaPercent).toBe(2.7);

    const insightsText = diagnosis.diagnosticInsights.join("\n");
    expect(insightsText).toContain("实测在更温和温度 (25 °C vs 文献 80 °C) 下运行（降低 55 °C）");
    expect(insightsText).toContain("时空产率优势");
    expect(insightsText).toContain("绿色优选溶剂 water 替代文献中的 DCE");
    expect(insightsText).toContain("丰产非贵金属催化体系 (Fe-N-C) 对标文献贵金属催化剂 (Pt)");
    expect(insightsText).toContain("ΔSelectivity = +2.5%");

    expect(diagnosis.discussionDraftParagraph).toContain("89%–93.5%（[#1], [#2]）");
    expect(diagnosis.discussionDraftParagraph).toContain("+2.7% [#2]");
    expect(diagnosis.discussionDraftParagraph).toContain("更温和的反应温度（25 °C vs 80 °C）");
    expect(diagnosis.discussionDraftParagraph).toContain("更具绿色可持续性的溶剂体系（water 替代 DCE）");
    expect(diagnosis.discussionDraftParagraph).toContain("丰产非贵金属催化体系（Fe-N-C vs Pt）");
  });
});
