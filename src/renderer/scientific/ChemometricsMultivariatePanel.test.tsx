import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { analyzeCorrelationAndMulticollinearity } from "../../shared/scientific-engines/chemometrics/correlationMulticollinearityVif";
import {
  computePcaJacobi,
  projectPcaSample,
} from "../../shared/scientific-engines/chemometrics/pcaJacobiScoresLoadings";
import {
  fitPls1NipalsLoocv,
  predictPls1,
  selectVipFeatures,
} from "../../shared/scientific-engines/chemometrics/pls1NipalsLoocvVip";
import {
  buildSavitzkyGolayStencilTable,
  savitzkyGolayFilter,
  savitzkyGolaySmoothAndDifferentiate,
  solveGramSavitzkyGolayWeights,
} from "../../shared/scientific-engines/chemometrics/savitzkyGolayGramFilter";
import {
  ChemometricsMultivariatePanel,
  convertNumericTableToTsv,
  parseChemometricsMatrixText,
  parsePlsCalibrationMatrixText,
  parseSavitzkyGolayMatrixText,
} from "./ChemometricsMultivariatePanel";
import type { NumericTable } from "./types";

describe("ChemometricsMultivariatePanel SSR & Deterministic Chemometrics Engines", () => {
  it("1. renders collapsed Liquid Glass summary card by default with optional workspace table trigger and zero kbd/inline-svg tags", () => {
    const mockTable: NumericTable = {
      id: "tbl-uv",
      title: "ATR-FTIR_Batch.csv",
      format: "CSV",
      columns: ["1743_CO", "1654_CC", "1160_Ester"],
      rows: [
        [0.88, 0.43, 0.61],
        [0.94, 0.35, 0.67],
        [1.22, 0.17, 0.91],
      ],
      notes: [],
    };

    const html = renderToStaticMarkup(<ChemometricsMultivariatePanel table={mockTable} />);
    expect(html).toContain('data-testid="chemometrics-multivariate-panel"');
    expect(html).toContain("多元化学计量学与光谱预处理工作台");
    expect(html).toContain("展开化学计量学工作台");
    expect(html).toContain("ATR-FTIR_Batch.csv");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("2. renders Sub-Tab 1 (Exact Jacobi PCA) with Hotelling T² / Q outlier diagnostics and data-URI Biplot SVG", () => {
    const html = renderToStaticMarkup(
      <ChemometricsMultivariatePanel defaultExpanded initialTab="pca" />,
    );

    expect(html).toContain('data-testid="chemometrics-pane-pca"');
    expect(html).toContain('data-testid="pca-kpi-grid"');
    expect(html).toContain('data-testid="pca-biplot-img"');
    expect(html).toContain('data-testid="pca-influence-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("Spike_10");
    expect(html).toContain("Blind_Probe");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("3. executes deterministic Rutishauser-Jacobi PCA & blind sample projection matching T²/Q outlier detection", () => {
    const csv = [
      "Sample,Group,Band1,Band2,Band3,Band4",
      "S1,Normal,1.02,2.04,0.51,1.48",
      "S2,Normal,0.98,1.97,0.49,1.52",
      "S3,Normal,1.05,2.08,0.52,1.46",
      "S4,Normal,0.96,1.94,0.48,1.54",
      "S5,Normal,1.01,2.01,0.50,1.50",
      "S6,Normal,0.99,1.99,0.50,1.49",
      "S7,Spike,3.85,0.40,2.10,0.25",
    ].join("\n");

    const parsed = parseChemometricsMatrixText(csv);
    expect(parsed.matrix).toHaveLength(7);
    expect(parsed.variableLabels).toEqual(["Band1", "Band2", "Band3", "Band4"]);
    expect(parsed.sampleGroups?.[6]).toBe("Spike");

    const pca = computePcaJacobi(parsed.matrix, {
      scaling: "autoscale",
      numComponents: 2,
      sampleLabels: parsed.sampleLabels,
      variableLabels: parsed.variableLabels,
      sampleGroups: parsed.sampleGroups,
    });

    expect(pca.jacobiConverged).toBe(true);
    expect(pca.cumulativeVariancePercent[1]!).toBeGreaterThan(95);
    expect(pca.hotellingT2[6]!).toBeGreaterThan(pca.hotellingT2[0]!);

    const normalProj = projectPcaSample(pca, [1.0, 2.0, 0.5, 1.5], "InControl");
    const extremeProj = projectPcaSample(pca, [5.2, -0.5, 3.1, 0.1], "OutOfControl");
    expect(normalProj.isHotellingOutlier).toBe(false);
    expect(extremeProj.isHotellingOutlier || extremeProj.isQResidualOutlier).toBe(true);
  });

  it("4. renders Sub-Tab 2 (PLS-1 NIPALS + LOOCV + VIP >= 1.0) and selects true API absorption channels", () => {
    const html = renderToStaticMarkup(
      <ChemometricsMultivariatePanel defaultExpanded initialTab="pls1" />,
    );

    expect(html).toContain('data-testid="chemometrics-pane-pls1"');
    expect(html).toContain('data-testid="pls1-kpi-grid"');
    expect(html).toContain('data-testid="pls1-diagnostics-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("1482nm_API_NH");
    expect(html).toContain("1618nm_API_Ar");
    expect(html).toContain("1725nm_API_CO");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");

    const tsv = [
      "Sample\tNoise1\tSignalA\tSignalB\tNoise2\tConc_mM",
      "C1\t0.51\t1.00\t2.02\t0.12\t10.0",
      "C2\t0.19\t1.50\t2.98\t0.44\t15.0",
      "C3\t0.62\t2.00\t4.01\t0.21\t20.1",
      "C4\t0.33\t2.50\t5.03\t0.55\t25.0",
      "C5\t0.47\t3.00\t5.99\t0.18\t30.0",
      "C6\t0.24\t3.50\t7.02\t0.39\t35.1",
    ].join("\n");

    const parsed = parsePlsCalibrationMatrixText(tsv, "last");
    expect(parsed.responseName).toBe("Conc_mM");
    const pls = fitPls1NipalsLoocv(parsed.X, parsed.y, {
      preprocessing: "autoscale",
      maxComponents: 3,
      vipThreshold: 1.0,
      variableNames: parsed.variableNames,
    });

    expect(pls.q2).toBeGreaterThan(0.98);
    expect(pls.selectedVariableNames).toContain("SignalA");
    expect(pls.selectedVariableNames).toContain("SignalB");

    const reduced = selectVipFeatures(parsed.X, pls.vipScores, 1.0);
    expect(reduced.selectedIndices.length).toBe(2);

    const pred = predictPls1(pls, [[0.35, 2.25, 4.5, 0.28]]);
    expect(pred[0]!).toBeGreaterThan(21.5);
    expect(pred[0]!).toBeLessThan(23.5);
  });

  it("5. renders Sub-Tab 3 (Correlation Matrix, BH-FDR q-Values & VIF Pruner) and prunes collinear descriptors", () => {
    const html = renderToStaticMarkup(
      <ChemometricsMultivariatePanel defaultExpanded initialTab="correlation" />,
    );

    expect(html).toContain('data-testid="chemometrics-pane-correlation"');
    expect(html).toContain('data-testid="corr-kpi-grid"');
    expect(html).toContain('data-testid="corr-heatmap-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("ET30_kcal");
    expect(html).toContain("BH-FDR");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");

    const X = [
      [10, 20.01, 4.2, -1.1],
      [12, 24.02, 3.8, 0.5],
      [15, 29.99, 5.1, 1.2],
      [18, 36.01, 2.9, -0.4],
      [21, 41.98, 6.0, 0.9],
      [25, 50.02, 4.7, -0.8],
      [28, 55.99, 3.5, 1.5],
    ];
    const names = ["Desc_Base", "Desc_Collinear2x", "Desc_Ortho1", "Desc_Ortho2"];

    const pearsonAnalysis = analyzeCorrelationAndMulticollinearity(X, {
      correlationMethod: "pearson",
      descriptorNames: names,
      fdrAlpha: 0.05,
      vifThreshold: 5,
    });
    expect(pearsonAnalysis.vif.maxVif).toBeGreaterThan(100);
    expect(pearsonAnalysis.pruning.finalVif.maxVif).toBeLessThanOrEqual(5);
    expect(pearsonAnalysis.pruning.retainedNames).toHaveLength(3);
    expect(pearsonAnalysis.correlation.pairs[0]!.significantFdr).toBe(true);

    const spearmanAnalysis = analyzeCorrelationAndMulticollinearity(X, {
      correlationMethod: "spearman",
      descriptorNames: names,
      vifThreshold: 5,
    });
    const kendallAnalysis = analyzeCorrelationAndMulticollinearity(X, {
      correlationMethod: "kendall",
      descriptorNames: names,
      vifThreshold: 5,
    });
    expect(spearmanAnalysis.correlation.method).toBe("spearman");
    expect(kendallAnalysis.correlation.method).toBe("kendall");
  });

  it("6. renders Sub-Tab 4 (Savitzky-Golay Gram Filter & 1st..4th Derivatives) with batch TSV matrix output", () => {
    const html = renderToStaticMarkup(
      <ChemometricsMultivariatePanel defaultExpanded initialTab="savgol" />,
    );

    expect(html).toContain('data-testid="chemometrics-pane-savgol"');
    expect(html).toContain('data-testid="savgol-kpi-grid"');
    expect(html).toContain('data-testid="savgol-plot-img"');
    expect(html).toContain('data-testid="savgol-output-tsv"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("Std_Doublet");
    expect(html).toContain("d=4 四阶");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("7. verifies exact Gorry discrete Gram vs Vandermonde weights and 1st..4th derivative accuracy on a quartic polynomial", () => {
    const dx = 0.5;
    // Exact quartic f(x) = x^4 - 2 x^3 + 3 x^2 - 4 x + 5 => f^(4)(x) === 24 everywhere!
    const grid = Array.from({ length: 21 }, (_, i) => -5 + i * dx);
    const signal = grid.map((x) => Math.pow(x, 4) - 2 * Math.pow(x, 3) + 3 * x * x - 4 * x + 5);

    const table = buildSavitzkyGolayStencilTable({
      windowSize: 9,
      polyOrder: 4,
      derivativeOrder: 4,
      dx,
    });
    const gramCenter = solveGramSavitzkyGolayWeights({
      windowSize: 9,
      polyOrder: 4,
      derivativeOrder: 4,
      dx,
      targetOffset: 0,
    });

    for (let i = 0; i < gramCenter.length; i++) {
      expect(Math.abs(gramCenter[i]! - table.centerWeights[i]!)).toBeLessThan(1e-10);
    }

    const multi = savitzkyGolaySmoothAndDifferentiate(signal, {
      windowSize: 9,
      polyOrder: 4,
      dx,
    });
    const d4Filter = savitzkyGolayFilter(signal, {
      windowSize: 9,
      polyOrder: 4,
      derivativeOrder: 4,
      dx,
    });

    expect(multi.fourthDerivative).not.toBeNull();
    // Including asymmetric leading/trailing boundary points, exact quartic reproduction holds!
    for (let i = 0; i < signal.length; i++) {
      expect(multi.smoothed[i]!).toBeCloseTo(signal[i]!, 8);
      expect(d4Filter.values[i]!).toBeCloseTo(24, 6);
      expect(multi.fourthDerivative![i]!).toBeCloseTo(24, 6);
    }
  });

  it("8. parses both column-wise and row-wise pasted CSV/TSV spectral matrices and NumericTable conversions", () => {
    const rowMatrixCsv = [
      "Sample,1600,1602,1604,1606,1608,1610",
      "SpecA,0.12,0.18,0.29,0.24,0.15,0.11",
      "SpecB,0.10,0.14,0.22,0.31,0.21,0.13",
    ].join("\n");

    const parsedRows = parseSavitzkyGolayMatrixText(rowMatrixCsv, "rows-are-spectra");
    expect(parsedRows.spectra).toHaveLength(2);
    expect(parsedRows.gridX).toEqual([1600, 1602, 1604, 1606, 1608, 1610]);
    expect(parsedRows.inferredDx).toBe(2);

    const table: NumericTable = {
      id: "t1",
      title: "Demo",
      format: "TSV",
      columns: ["Wavenumber", "Int1", "Int2"],
      rows: [
        [1000, 0.25, 0.3],
        [1005, null, 0.4],
        [1010, 0.45, 0.5],
        [1015, 0.55, 0.6],
      ],
      notes: [],
    };
    const tsv = convertNumericTableToTsv(table);
    const reparsed = parseChemometricsMatrixText(tsv);
    // Row with null is cleanly skipped, leaving 3 complete numeric rows
    expect(reparsed.matrix).toHaveLength(3);
    expect(reparsed.variableLabels).toEqual(["Wavenumber", "Int1", "Int2"]);
  });
});
