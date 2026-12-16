import { describe, expect, it } from "vitest";
import {
  buildFinalDeepAnalysis,
  draftNaturalLanguageConditionProposal,
  extractRequestedRunCount,
  generateNextBayesianRound,
  generatePreliminaryMatrixFromConfirmedText,
  ingestAndAnalyzeRoundData,
  type GuidedInquirySession,
} from "./guided-inquiry.js";

describe("5-step closed-loop Guided Experiment Inquiry workflow", () => {
  it("extracts requested reaction group counts from natural-language Chinese and English phrases", () => {
    expect(extractRequestedRunCount("设置 6 组反应进行初步探索", 8)).toBe(6);
    expect(extractRequestedRunCount("拟设 12 组实验条件", 8)).toBe(12);
    expect(extractRequestedRunCount("run 10 reactions for initial screening", 8)).toBe(10);
    expect(extractRequestedRunCount("不指定具体数量时回退默认值", 8)).toBe(8);
  });

  it("executes the full 5-step loop: NL proposal -> edited confirmation -> Round 1 matrix -> data analysis -> BO Round 2 -> final deep analysis", async () => {
    const topic = "探究 HMF 选择性有氧氧化制备 DFF 的催化剂与反应条件";

    // Step 1 + 2: Draft natural-language condition proposal based on topic + literature
    const draftedPlan = await draftNaturalLanguageConditionProposal({
      topic,
      literature: [
        {
          id: "lit-1",
          title: "Selective Aerobic Oxidation of HMF to DFF over Cu/ABNO",
          authors: ["Zhang, Y."],
          journal: "ACS Catalysis",
          year: 2024,
          doi: "10.1021/acscatal.4c00001",
          relevance: "direct",
          selected: true,
        },
      ],
    });
    expect(draftedPlan).toContain("HMF");
    expect(draftedPlan).toMatch(/组/);

    // User modifies the natural-language textbox (e.g. changing temperature range & requesting 6 reaction groups)
    const userEditedPlan =
      "反应物与催化剂：以 HMF 为底物，采用 Cu(I)/ABNO 催化体系。\n" +
      "调控条件：温度 65-95°C，时间 1.5-4.5h，催化剂用量 1.0-4.0 mol%。\n" +
      "反应组数：设置 6 组反应进行第一次初步探索。";

    // Step 3: Click "确定条件" -> generate preliminary exploration condition matrix
    const preliminary = await generatePreliminaryMatrixFromConfirmedText({
      topic,
      conditionText: userEditedPlan,
      projectId: "proj-test",
      experimentId: "exp-test",
    });

    expect(preliminary.requestedRuns).toBe(6);
    expect(preliminary.round.roundNumber).toBe(1);
    expect(preliminary.round.source).toBe("initial_doe");
    expect(preliminary.round.rows).toHaveLength(6);
    expect(preliminary.factors.length).toBeGreaterThanOrEqual(2);

    const tempFactor = preliminary.factors.find((f) =>
      /温度|temp/i.test(f.label + f.key),
    );
    expect(tempFactor).toBeDefined();
    for (const row of preliminary.round.rows) {
      const tVal = Number(row.factorValues[tempFactor!.key]);
      expect(tVal).toBeGreaterThanOrEqual(65);
      expect(tVal).toBeLessThanOrEqual(95);
    }

    let session: GuidedInquirySession = {
      inquiryId: "inq-test",
      projectId: "proj-test",
      experimentId: "exp-test",
      topic,
      stage: "matrix_active",
      literatureQuery: topic,
      literature: [],
      naturalLanguagePlan: userEditedPlan,
      reactantsSummary: preliminary.reactantsSummary,
      catalystsSummary: preliminary.catalystsSummary,
      requestedInitialRuns: preliminary.requestedRuns,
      confirmedFactors: preliminary.factors,
      fixedConditions: preliminary.fixedConditions,
      activeRoundNumber: 1,
      rounds: [preliminary.round],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Step 4: Feed back experimental HPLC / quantitative data and auto-analyze
    const feedbackLines = preliminary.round.rows
      .map(
        (r, idx) =>
          `${r.sampleId} 转化率 ${55 + idx * 7}% 产率 ${42 + idx * 8.5}% 选择性 ${80 + idx * 2.5}%`,
      )
      .join("\n");

    session = await ingestAndAnalyzeRoundData({
      session,
      roundNumber: 1,
      rawTextFeedback: feedbackLines,
    });

    const round1Analysis = session.rounds[0].analysis;
    expect(round1Analysis).toBeDefined();
    expect(round1Analysis!.analyzedCount).toBe(6);
    expect(round1Analysis!.bestSampleId).toBe("R1-06");
    expect(round1Analysis!.bestYieldPct).toBeCloseTo(84.5, 1);
    expect(round1Analysis!.summaryText).toContain("R1-06");
    expect(round1Analysis!.recommendations.length).toBeGreaterThan(0);

    // Step 5: Bayesian Optimization -> generate next-round condition matrix
    const boResult = generateNextBayesianRound({
      session,
      batchSize: 4,
      objectiveMode: "yield_selectivity",
      acquisition: "qehvi",
    });

    session = boResult.session;
    expect(session.rounds).toHaveLength(2);
    expect(session.activeRoundNumber).toBe(2);
    expect(boResult.newRound.source).toBe("bayesian_optimization");
    expect(boResult.newRound.rows).toHaveLength(4);
    expect(boResult.newRound.rows[0].sampleId).toBe("R2-01");
    expect(boResult.newRound.rows[0].predictedYieldPct).toBeDefined();

    // Feed back Round 2 experimental data (iterative loop)
    const round2Table = Object.fromEntries(
      boResult.newRound.rows.map((r, idx) => [
        r.sampleId,
        {
          conversionPct: 90 + idx * 2,
          yieldPct: 86 + idx * 2.5,
          selectivityPct: 92 + idx,
        },
      ]),
    );
    session = await ingestAndAnalyzeRoundData({
      session,
      roundNumber: 2,
      tableMetrics: round2Table,
    });
    expect(session.rounds[1].analysis?.bestYieldPct).toBeCloseTo(93.5, 1);

    // Final Stage: Deep analysis across all rounds
    const completed = await buildFinalDeepAnalysis({ session });
    expect(completed.stage).toBe("deep_analysis");
    expect(completed.finalAnalysis).toBeDefined();
    expect(completed.finalAnalysis!.bestOverallSampleId).toBe("R2-04");
    expect(completed.finalAnalysis!.improvementOverRound1Pct).toBeCloseTo(9.0, 1);
    expect(completed.finalAnalysis!.trajectory).toHaveLength(2);
    expect(completed.finalAnalysis!.reportMarkdown).toContain("R2-04");
    expect(completed.finalAnalysis!.csvDataset).toContain("R1-01");
    expect(completed.finalAnalysis!.csvDataset).toContain("R2-04");
  });
});
