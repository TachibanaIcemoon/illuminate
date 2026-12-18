import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AnalyticalStatisticsQcPanel,
  buildGumPropagationFromSpecs,
  encodeSvgDataUri,
  parseAnovaGroupsText,
  parseCalibrationPointsText,
  parseGumComponentsText,
  parseMethodComparisonText,
  parseNumericListText,
  parseQcObservationsText,
  parseUnknownResponsesText,
} from "./AnalyticalStatisticsQcPanel";
import { auditAnalyticalReplicates } from "../../shared/scientific-engines/chemometrics/grubbsDixonOutlierHorwitz";
import { analyzeAnovaTukeyWelch } from "../../shared/scientific-engines/chemometrics/anovaTukeyWelch";
import { evaluateCalibrationSuite } from "../../shared/scientific-engines/chemometrics/weightedCalibrationLackOfFit";
import { compareAnalyticalMethods } from "../../shared/scientific-engines/chemometrics/demingBlandAltmanMethodComp";
import { analyzeShewhartEwmaQcChart } from "../../shared/scientific-engines/chemometrics/shewhartEwmaQcChart";
import { analyzeTwoSampleBootstrapPermutation } from "../../shared/scientific-engines/chemometrics/seededBootstrapPermutation";

describe("AnalyticalStatisticsQcPanel", () => {
  it("renders collapsed Liquid Glass card by default with zero <kbd> or raw <svg> elements", () => {
    const html = renderToStaticMarkup(<AnalyticalStatisticsQcPanel />);
    expect(html).toContain("分析计量、加权校准与统计质控工作台");
    expect(html).toContain("展开计量与质控工作台");
    expect(html).toContain("rgba(37, 99, 235, 0.16)");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("renders Sub-Tab 1 (Grubbs/Dixon Outlier & Horwitz HorRat Audit) and executes deterministic outlier audit", () => {
    const html = renderToStaticMarkup(
      <AnalyticalStatisticsQcPanel defaultExpanded defaultTab="replicate-horwitz" />,
    );
    expect(html).toContain('data-testid="subtab-replicate-horwitz"');
    expect(html).toContain("Grubbs + Dixon 共识离群点");
    expect(html).toContain("HorRat =");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");

    const parsed = parseNumericListText("Run_1\t12.42\nRun_2\t12.38\nRun_3\t12.51\nRun_4\t12.45\nRun_5\t14.95");
    expect(parsed).toEqual([12.42, 12.38, 12.51, 12.45, 14.95]);

    const report = auditAnalyticalReplicates(parsed, {
      alpha: 0.05,
      dixonVariant: "adaptive",
      concentration: 12.5,
      unit: "ppm",
      precisionContext: "intralab_repeatability",
    });
    expect(report.grubbs.isOutlier).toBe(true);
    expect(report.grubbs.suspectValue).toBe(14.95);
    expect(report.dixon?.isOutlier).toBe(true);
    expect(report.consensusOutlierIndices).toEqual([4]);
    expect(report.robust.huberLocation).toBeGreaterThan(12.35);
    expect(report.robust.huberLocation).toBeLessThan(12.7);
    expect(report.horwitzRaw).not.toBeNull();
  });

  it("renders Sub-Tab 2 (One-Way / Welch ANOVA + Tukey-Kramer / Games-Howell + Seeded BCa Bootstrap)", () => {
    const html = renderToStaticMarkup(
      <AnalyticalStatisticsQcPanel defaultExpanded defaultTab="anova-bootstrap" />,
    );
    expect(html).toContain('data-testid="subtab-anova-bootstrap"');
    expect(html).toContain("Brown-Forsythe 方差齐性诊断");
    expect(html).toContain("Classic One-Way ANOVA");
    expect(html).toContain("Welch 异方差 ANOVA");
    expect(html).toContain("XPhos_Pd_G3");
    expect(html).not.toContain("<kbd");

    // Verify both wide and two-column long CSV/TSV parsing + deterministic seeded BCa & exact permutation
    const longGroups = parseAnovaGroupsText(
      "Group,Yield\nCatA,88.2\nCatA,89.4\nCatA,88.9\nCatB,94.5\nCatB,95.2\nCatB,94.8",
    );
    expect(longGroups).toHaveLength(2);
    expect(longGroups[0]?.values).toEqual([88.2, 89.4, 88.9]);

    const anova = analyzeAnovaTukeyWelch(longGroups, { alpha: 0.05 });
    expect(anova.classicAnova.significant).toBe(true);
    expect(anova.tukeyKramer[0]?.significant).toBe(true);

    const boot1 = analyzeTwoSampleBootstrapPermutation(
      longGroups[1]!.values,
      longGroups[0]!.values,
      { seed: 202605, nBootstrapResamples: 500 },
    );
    const boot2 = analyzeTwoSampleBootstrapPermutation(
      longGroups[1]!.values,
      longGroups[0]!.values,
      { seed: 202605, nBootstrapResamples: 500 },
    );
    expect(boot1.meanDifferenceBca.ciLow).toBe(boot2.meanDifferenceBca.ciLow);
    expect(boot1.meanDifferenceBca.ciHigh).toBe(boot2.meanDifferenceBca.ciHigh);
    expect(boot1.permutationTest.mode).toBe("exact");
    expect(boot1.effectSize.hedgesG).toBeGreaterThan(2);
  });

  it("renders Sub-Tab 3 (Weighted 1 / 1/x / 1/x² Calibration, Mandel Linearity & Lack-of-Fit F-Test) with SVG <img>", () => {
    const html = renderToStaticMarkup(
      <AnalyticalStatisticsQcPanel defaultExpanded defaultTab="weighted-calibration" />,
    );
    expect(html).toContain('data-testid="subtab-weighted-calibration"');
    expect(html).toContain("ISO 8466-1 Mandel 二次曲率检验");
    expect(html).toContain("纯误差 vs 失拟 (Lack-of-Fit) F 检验");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<kbd");

    const pts = parseCalibrationPointsText("1, 0.0152\n1, 0.0146\n10, 0.125\n10, 0.129\n100, 1.22\n100, 1.24");
    const unknowns = parseUnknownResponsesText("0.55, 0.57\n0.92");
    expect(pts).toHaveLength(6);
    expect(unknowns).toHaveLength(2);

    const suite = evaluateCalibrationSuite(pts, { unknownResponses: unknowns });
    expect(suite.selectedModel.rSquared).toBeGreaterThan(0.999);
    expect(suite.mandelTest).toBeDefined();
    expect(suite.lackOfFitTest).toBeDefined();
    expect(suite.unknownPredictions).toHaveLength(2);
    expect(suite.unknownPredictions[0]?.fiellerCi95).toBeDefined();
  });

  it("renders Sub-Tab 4 (Deming Orthogonal Regression & Bland-Altman Method Agreement) with SVG <img>", () => {
    const html = renderToStaticMarkup(
      <AnalyticalStatisticsQcPanel defaultExpanded defaultTab="deming-bland-altman" />,
    );
    expect(html).toContain('data-testid="subtab-deming-bland-altman"');
    expect(html).toContain("Deming 斜率 β₁");
    expect(html).toContain("Bland-Altman 平均偏倚");
    expect(html).toContain("equivalent");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<kbd");

    const pairs = parseMethodComparisonText("S1, 10.0, 10.1\nS2, 20.0, 19.9\nS3, 30.0, 30.2\nS4, 40.0, 39.8");
    expect(pairs.sampleIds).toEqual(["S1", "S2", "S3", "S4"]);
    const comp = compareAnalyticalMethods(pairs.x, pairs.y, {
      delta: 1.0,
      maxAllowableDifference: 1.0,
      decisionLevels: [15, 35],
    });
    expect(comp.deming.unitSlopeInCi).toBe(true);
    expect(comp.deming.zeroInterceptInCi).toBe(true);
    expect(comp.classification).toBe("equivalent");
    expect(comp.deming.decisionLevelEstimates).toHaveLength(2);
  });

  it("renders Sub-Tab 5 (ISO GUM Uncertainty Budget & Shewhart/EWMA Western-Electric QC Chart SVG)", () => {
    const html = renderToStaticMarkup(
      <AnalyticalStatisticsQcPanel defaultExpanded defaultTab="gum-qc-chart" />,
    );
    expect(html).toContain('data-testid="subtab-gum-qc-chart"');
    expect(html).toContain("ISO/IEC Guide 98-3 (GUM)");
    expect(html).toContain("Shewhart (Levey-Jennings) / EWMA / CUSUM");
    expect(html).toContain("OUT-OF-CONTROL");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<kbd");
  });

  it("executes deterministic ISO GUM Richardson-4 + JCGM 101 Monte Carlo and Shewhart/EWMA QC rule checks", () => {
    const specs = parseGumComponentsText(
      [
        "m_KHP, 0.5106, 0.00015, std, gaussian, 4, 1, g",
        "P_KHP, 0.9995, 0.0005, halfWidth, rectangular, Inf, 1, g/g",
        "MW_KHP, 204.2212, 0.0038, halfWidth, rectangular, Inf, -1, g/mol",
        "V_NaOH, 25.02, 0.03, halfWidth, triangular, Inf, -1, mL",
      ].join("\n"),
    );
    expect(specs).toHaveLength(4);

    const gum1 = buildGumPropagationFromSpecs(specs, {
      modelKind: "power_product",
      scaleFactor: 1000,
      confidenceLevel: 0.95,
      finiteDifferenceMethod: "richardson4",
      mcTrials: 4000,
      mcSeed: 42,
    });
    const gum2 = buildGumPropagationFromSpecs(specs, {
      modelKind: "power_product",
      scaleFactor: 1000,
      confidenceLevel: 0.95,
      finiteDifferenceMethod: "richardson4",
      mcTrials: 4000,
      mcSeed: 42,
    });
    expect(gum1.measurandValue).toBeCloseTo(0.099884, 5);
    expect(gum1.U95).toBeGreaterThan(0);
    expect(gum1.monteCarlo?.mean).toBe(gum2.monteCarlo?.mean);

    const qcObs = parseQcObservationsText(
      "CRM_1, 100.0\nCRM_2, 100.3\nCRM_3, 100.35\nCRM_4, 100.40\nCRM_5, 100.45\nCRM_6, 100.85",
    );
    expect(qcObs).toHaveLength(6);
    const qc = analyzeShewhartEwmaQcChart(qcObs, {
      targetMean: 100.0,
      targetSd: 0.2,
      certifiedValue: 100.0,
    });
    expect(qc.summary.overallStatus).toBe("out-of-control");
    expect(qc.violations.some((v) => v.rule === "4_1s")).toBe(true);
    expect(qc.violations.some((v) => v.rule === "1_3s")).toBe(true);
    expect(encodeSvgDataUri(qc.svg)).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  });
});
