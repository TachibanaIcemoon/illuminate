import { useCallback, useMemo, useState, type CSSProperties } from "react";
import {
  analyzeCorrelationAndMulticollinearity,
  type AlternativeHypothesis,
  type CorrelationMatrixResult,
  type CorrelationMethod,
  type MulticollinearityAnalysisResult,
} from "../../shared/scientific-engines/chemometrics/correlationMulticollinearityVif";
import {
  computePcaJacobi,
  projectPcaSample,
  renderPcaBiplotSvg,
  type HotellingT2Formula,
  type PcaProjectedSample,
  type PcaResult,
  type PcaScalingMode,
} from "../../shared/scientific-engines/chemometrics/pcaJacobiScoresLoadings";
import {
  fitPls1NipalsLoocv,
  predictPls1,
  selectVipFeatures,
  type Pls1NipalsLoocvResult,
  type Pls1PreprocessingMode,
} from "../../shared/scientific-engines/chemometrics/pls1NipalsLoocvVip";
import {
  buildSavitzkyGolayStencilTable,
  savitzkyGolayFilter,
  savitzkyGolaySmoothAndDifferentiate,
  solveGramSavitzkyGolayWeights,
  type SavitzkyGolayDerivativeOrder,
  type SavitzkyGolayFilterResult,
  type SavitzkyGolayMultiDerivativeResult,
  type SavitzkyGolayStencilTable,
} from "../../shared/scientific-engines/chemometrics/savitzkyGolayGramFilter";
import type { NumericTable } from "./types";

export type ChemometricsWorkbenchTab = "pca" | "pls1" | "correlation" | "savgol";

export type SpectralMatrixOrientation = "columns-are-spectra" | "rows-are-spectra";

export interface ChemometricsMultivariatePanelProps {
  /** Whether the collapsible Liquid Glass card starts expanded (default: false). */
  readonly defaultExpanded?: boolean;
  /** Initial active sub-tab (default: "pca"). */
  readonly initialTab?: ChemometricsWorkbenchTab;
  /** Optional active NumericTable from ScientificDataWorkspace (/data) for 1-click import. */
  readonly table?: NumericTable | null;
  /** Alias for table when mounted under alternative prop naming. */
  readonly activeTable?: NumericTable | null;
  /** Custom workbench header title. */
  readonly title?: string;
  /** Optional extra CSS class name. */
  readonly className?: string;
}

export interface ParsedChemometricsMatrix {
  matrix: number[][];
  sampleLabels: string[];
  sampleGroups?: string[];
  variableLabels: string[];
  warnings: string[];
}

export interface ParsedPlsCalibrationDataset {
  X: number[][];
  y: number[];
  sampleLabels: string[];
  variableNames: string[];
  responseName: string;
  warnings: string[];
}

export interface ParsedSpectrumSeries {
  name: string;
  values: number[];
}

export interface ParsedSpectralMatrix {
  gridX: number[];
  xLabel: string;
  spectra: ParsedSpectrumSeries[];
  inferredDx: number;
  isUniformGrid: boolean;
  warnings: string[];
}

// ============================================================================
// Pure Deterministic TSV / CSV Matrix Parsers & Formatting Helpers
// ============================================================================

function detectDelimiter(lines: readonly string[]): "tab" | "comma" | "semicolon" | "whitespace" {
  const sample = lines.slice(0, 6).join("\n");
  if (sample.includes("\t")) return "tab";
  if (sample.includes(",")) return "comma";
  if (sample.includes(";")) return "semicolon";
  return "whitespace";
}

function splitDelimitedRow(
  line: string,
  delimiter: "tab" | "comma" | "semicolon" | "whitespace",
): string[] {
  if (delimiter === "tab") return line.split("\t").map((s) => s.trim());
  if (delimiter === "comma") return line.split(",").map((s) => s.trim());
  if (delimiter === "semicolon") return line.split(";").map((s) => s.trim());
  return line.trim().split(/\s+/);
}

function isFiniteNumericToken(token: string): boolean {
  if (token.length === 0) return false;
  const num = Number(token);
  return Number.isFinite(num);
}

/**
 * Parses a multi-row TSV/CSV/whitespace-delimited chemometrics matrix supporting optional
 * header row, leading sample label column, and optional second categorical group column.
 */
export function parseChemometricsMatrixText(raw: string): ParsedChemometricsMatrix {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  if (lines.length < 2) {
    throw new Error("请至少输入或粘贴 2 行有效数据矩阵（支持 TSV / CSV / 空格分隔）。");
  }

  const delimiter = detectDelimiter(lines);
  const tokenizedRows = lines.map((line) => splitDelimitedRow(line, delimiter));
  const firstRow = tokenizedRows[0]!;
  const secondRow = tokenizedRows[1]!;

  // Header detection:
  // 1) All tokens in row 0 are non-numeric, OR
  // 2) At least one column is non-numeric in row 0 and numeric in row 1, OR
  // 3) Row 0 starts with a recognized table header label (e.g. Sample, Spectrum, ID) or empty corner cell with numeric wavenumber grid headers.
  const firstAllNonNumeric = firstRow.every((tok) => !isFiniteNumericToken(tok));
  let hasNumericMismatch = false;
  const minColsCheck = Math.min(firstRow.length, secondRow.length);
  for (let c = 0; c < minColsCheck; c++) {
    if (!isFiniteNumericToken(firstRow[c]!) && isFiniteNumericToken(secondRow[c]!)) {
      hasNumericMismatch = true;
      break;
    }
  }
  const firstCell = (firstRow[0] ?? "").trim();
  const firstCellIsHeaderKeyword =
    (firstCell === "" && firstRow.length >= 3 && isFiniteNumericToken(firstRow[1]!)) ||
    /^(sample|samples|spectrum|spectra|id|name|batch|solvent|ligand|surface|tablet|wavelength|wavenumber|cm-1|nm|样本|光谱|批次)$/i.test(
      firstCell,
    );
  const hasHeader = firstAllNonNumeric || hasNumericMismatch || firstCellIsHeaderKeyword;
  const headerTokens = hasHeader ? firstRow : null;
  const dataRows = hasHeader ? tokenizedRows.slice(1) : tokenizedRows;

  if (dataRows.length < 2) {
    throw new Error("去除表头后至少需要 2 行样本观测数据。");
  }

  const colCount = dataRows[0]!.length;
  if (colCount < 1) {
    throw new Error("未检测到有效数据列。");
  }

  const warnings: string[] = [];
  const normalizedRows: string[][] = [];
  for (let r = 0; r < dataRows.length; r++) {
    const row = dataRows[r]!;
    if (row.length !== colCount) {
      throw new Error(
        `第 ${r + (hasHeader ? 2 : 1)} 行列数 (${row.length}) 与首行数据列数 (${colCount}) 不一致。`,
      );
    }
    normalizedRows.push(row);
  }

  const colIsNumeric = Array.from({ length: colCount }, (_, c) =>
    normalizedRows.every((row) => isFiniteNumericToken(row[c]!)),
  );

  let startNumericCol = 0;
  let sampleLabels: string[];
  let sampleGroups: string[] | undefined;

  const firstHeaderLower = (headerTokens?.[0] ?? "").toLowerCase();
  const secondHeaderLower = (headerTokens?.[1] ?? "").toLowerCase();
  const firstLooksLikeIdHeader =
    firstHeaderLower === "sample" ||
    firstHeaderLower === "id" ||
    firstHeaderLower === "name" ||
    firstHeaderLower === "batch" ||
    firstHeaderLower === "solvent" ||
    firstHeaderLower === "ligand" ||
    firstHeaderLower.includes("样本") ||
    firstHeaderLower.includes("批次");
  const secondLooksLikeGroupHeader =
    secondHeaderLower === "group" ||
    secondHeaderLower === "class" ||
    secondHeaderLower === "category" ||
    secondHeaderLower.includes("分组") ||
    secondHeaderLower.includes("类别");

  if (!colIsNumeric[0] || (firstLooksLikeIdHeader && colCount >= 3)) {
    sampleLabels = normalizedRows.map((row, idx) => row[0] || `S${idx + 1}`);
    startNumericCol = 1;
    if (colCount >= 3 && (!colIsNumeric[1] || secondLooksLikeGroupHeader)) {
      sampleGroups = normalizedRows.map((row) => row[1] || "Default");
      startNumericCol = 2;
    }
  } else {
    sampleLabels = normalizedRows.map((_, idx) => `S${idx + 1}`);
  }

  const numericColIndices: number[] = [];
  for (let c = startNumericCol; c < colCount; c++) {
    if (colIsNumeric[c]) {
      numericColIndices.push(c);
    } else {
      warnings.push(`已跳过非数值列 #${c + 1} (${headerTokens?.[c] ?? `Col${c + 1}`})。`);
    }
  }

  if (numericColIndices.length === 0) {
    throw new Error("未找到任何全数值变量列，请检查 CSV/TSV 分隔符或缺失值。");
  }

  const variableLabels = numericColIndices.map((colIdx, j) => {
    const rawName = headerTokens?.[colIdx]?.trim();
    return rawName && rawName.length > 0 ? rawName : `V${j + 1}`;
  });

  const matrix = normalizedRows.map((row) =>
    numericColIndices.map((colIdx) => Number(row[colIdx]!)),
  );

  return {
    matrix,
    sampleLabels,
    sampleGroups,
    variableLabels,
    warnings,
  };
}

/**
 * Parses a multi-row TSV/CSV calibration table into predictor matrix `X` (`n x p`)
 * and univariate response vector `y` (either last or first numeric column).
 */
export function parsePlsCalibrationMatrixText(
  raw: string,
  responsePosition: "last" | "first" = "last",
): ParsedPlsCalibrationDataset {
  const parsed = parseChemometricsMatrixText(raw);
  const n = parsed.matrix.length;
  const totalCols = parsed.variableLabels.length;

  if (n < 3) {
    throw new Error(`PLS-1 留一法交叉验证 (LOOCV) 至少需要 n >= 3 行标定样本（当前 n = ${n}）。`);
  }
  if (totalCols < 2) {
    throw new Error("PLS-1 矩阵至少需要 1 列预测变量 X 与 1 列响应值 y（共 >= 2 个数值列）。");
  }

  if (responsePosition === "first") {
    return {
      X: parsed.matrix.map((row) => row.slice(1)),
      y: parsed.matrix.map((row) => row[0]!),
      sampleLabels: parsed.sampleLabels,
      variableNames: parsed.variableLabels.slice(1),
      responseName: parsed.variableLabels[0]!,
      warnings: parsed.warnings,
    };
  }

  return {
    X: parsed.matrix.map((row) => row.slice(0, totalCols - 1)),
    y: parsed.matrix.map((row) => row[totalCols - 1]!),
    sampleLabels: parsed.sampleLabels,
    variableNames: parsed.variableLabels.slice(0, totalCols - 1),
    responseName: parsed.variableLabels[totalCols - 1]!,
    warnings: parsed.warnings,
  };
}

/**
 * Parses a pasted TSV/CSV spectral table supporting both column-wise spectra
 * (`[GridX, Spec1, Spec2, ...]`) and row-wise chemometrics spectral matrices (`n spectra x p channels`).
 */
export function parseSavitzkyGolayMatrixText(
  raw: string,
  orientation: SpectralMatrixOrientation = "columns-are-spectra",
): ParsedSpectralMatrix {
  const parsed = parseChemometricsMatrixText(raw);
  const warnings = [...parsed.warnings];

  if (orientation === "rows-are-spectra") {
    const nPoints = parsed.variableLabels.length;
    const headerNums = parsed.variableLabels.map((lbl) => {
      const cleaned = lbl.replace(/(?:nm|cm-1|cm⁻¹|s|min)$/i, "").trim();
      return Number(cleaned);
    });
    const allHeaderNumeric = headerNums.every((v) => Number.isFinite(v)) && nPoints >= 2;
    const gridX = allHeaderNumeric
      ? headerNums
      : Array.from({ length: nPoints }, (_, idx) => idx);

    const { inferredDx, isUniformGrid } = inspectGridUniformity(gridX);
    if (!isUniformGrid) {
      warnings.push("检测到波长/网格步长非严格等距，已采用平均步长 dx 进行导数缩放。");
    }

    const spectra: ParsedSpectrumSeries[] = parsed.matrix.map((row, idx) => ({
      name: parsed.sampleLabels[idx] ?? `Spectrum_${idx + 1}`,
      values: row,
    }));

    return {
      gridX,
      xLabel: allHeaderNumeric ? "Spectral Grid" : "Channel Index",
      spectra,
      inferredDx,
      isUniformGrid,
      warnings,
    };
  }

  // "columns-are-spectra": rows are grid points, column 0 is X if >=2 numeric cols and monotonic
  const nRows = parsed.matrix.length;
  const nCols = parsed.variableLabels.length;

  if (nCols === 1) {
    return {
      gridX: Array.from({ length: nRows }, (_, i) => i),
      xLabel: "Point Index",
      spectra: [
        {
          name: parsed.variableLabels[0] ?? "Spectrum_1",
          values: parsed.matrix.map((r) => r[0]!),
        },
      ],
      inferredDx: 1,
      isUniformGrid: true,
      warnings,
    };
  }

  const firstCol = parsed.matrix.map((r) => r[0]!);
  let strictlyIncreasing = true;
  let strictlyDecreasing = true;
  for (let i = 1; i < firstCol.length; i++) {
    if (firstCol[i]! <= firstCol[i - 1]!) strictlyIncreasing = false;
    if (firstCol[i]! >= firstCol[i - 1]!) strictlyDecreasing = false;
  }

  if (strictlyIncreasing || strictlyDecreasing) {
    const { inferredDx, isUniformGrid } = inspectGridUniformity(firstCol);
    if (!isUniformGrid) {
      warnings.push("首列坐标网格存在轻微非均匀间隔，已按平均步长估算 dx。");
    }
    const spectra: ParsedSpectrumSeries[] = Array.from({ length: nCols - 1 }, (_, sIdx) => ({
      name: parsed.variableLabels[sIdx + 1] ?? `Spectrum_${sIdx + 1}`,
      values: parsed.matrix.map((r) => r[sIdx + 1]!),
    }));
    return {
      gridX: firstCol,
      xLabel: parsed.variableLabels[0] ?? "Grid X",
      spectra,
      inferredDx,
      isUniformGrid,
      warnings,
    };
  }

  const spectra: ParsedSpectrumSeries[] = Array.from({ length: nCols }, (_, sIdx) => ({
    name: parsed.variableLabels[sIdx] ?? `Spectrum_${sIdx + 1}`,
    values: parsed.matrix.map((r) => r[sIdx]!),
  }));
  return {
    gridX: Array.from({ length: nRows }, (_, i) => i),
    xLabel: "Point Index",
    spectra,
    inferredDx: 1,
    isUniformGrid: true,
    warnings,
  };
}

function inspectGridUniformity(gridX: readonly number[]): {
  inferredDx: number;
  isUniformGrid: boolean;
} {
  if (gridX.length < 2) {
    return { inferredDx: 1, isUniformGrid: true };
  }
  const diffs: number[] = [];
  for (let i = 1; i < gridX.length; i++) {
    diffs.push(Math.abs(gridX[i]! - gridX[i - 1]!));
  }
  const meanDiff = diffs.reduce((acc, d) => acc + d, 0) / diffs.length;
  if (!(meanDiff > 0)) {
    return { inferredDx: 1, isUniformGrid: false };
  }
  const maxDev = Math.max(...diffs.map((d) => Math.abs(d - meanDiff)));
  return {
    inferredDx: Number(meanDiff.toPrecision(8)),
    isUniformGrid: maxDev <= 1e-3 * meanDiff,
  };
}

function parseNumericVectorText(raw: string): number[] {
  const tokens = raw
    .trim()
    .split(/[\t,;|\s]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) {
    throw new Error("请输入以逗号、制表符或空格分隔的数值向量。");
  }
  return tokens.map((tok, i) => {
    const val = Number(tok);
    if (!Number.isFinite(val)) {
      throw new Error(`向量第 ${i + 1} 项 ("${tok}") 不是有效有限数值。`);
    }
    return val;
  });
}

/**
 * Converts an active ScientificDataWorkspace `NumericTable` into clean TSV text
 * keeping only rows where all numeric columns are finite.
 */
export function convertNumericTableToTsv(table: NumericTable): string {
  const numericColIndices = table.columns
    .map((_, colIdx) => colIdx)
    .filter((colIdx) => table.rows.some((row) => typeof row[colIdx] === "number" && Number.isFinite(row[colIdx])));

  if (numericColIndices.length === 0) {
    return "";
  }

  const header = ["Sample", ...numericColIndices.map((idx) => table.columns[idx] || `Col${idx + 1}`)].join("\t");
  const lines: string[] = [header];

  table.rows.forEach((row, rIdx) => {
    const vals = numericColIndices.map((cIdx) => row[cIdx]);
    if (vals.every((v): v is number => typeof v === "number" && Number.isFinite(v))) {
      lines.push([`Row_${rIdx + 1}`, ...vals.map((v) => String(v))].join("\t"));
    }
  });

  return lines.join("\n");
}

function formatNum(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (!Number.isFinite(value)) return value > 0 ? "∞" : "-∞";
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs >= 1e5 || (abs > 0 && abs < 1e-4)) {
    return value.toExponential(Math.max(1, digits - 1));
  }
  return Number(value.toFixed(digits)).toString();
}

function formatPValue(p: number): string {
  if (!Number.isFinite(p)) return "—";
  if (p < 1e-4) return p.toExponential(2);
  return p.toFixed(4);
}

function escapeSvgXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

// ============================================================================
// Built-in Realistic Scientific Benchmark Presets
// ============================================================================

interface PcaBenchmarkPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly scaling: PcaScalingMode;
  readonly numComponents: number;
  readonly defaultProbeSample: string;
  readonly outlierProbeSample: string;
  readonly tsv: string;
}

const PCA_PRESETS: readonly PcaBenchmarkPreset[] = [
  {
    id: "ftir-oil-adulteration",
    label: "ATR-FTIR 食用油掺假指纹鉴别 (10×6)",
    subtitle: "特级初榨橄榄油 (EVOO) vs 调和掺兑油 + 异常氧化盲样 Hotelling T²/Q 诊断",
    scaling: "autoscale",
    numComponents: 2,
    defaultProbeSample: "0.892, 0.428, 0.514, 0.236, 0.615, 0.344",
    outlierProbeSample: "1.295, 0.145, 0.708, 0.462, 0.942, 0.175",
    tsv: [
      "Sample\tGroup\t1743_CO\t1654_cisCC\t1463_CH2\t1377_CH3\t1160_Ester\t722_Rock",
      "EVOO_01\tEVOO\t0.885\t0.434\t0.510\t0.232\t0.612\t0.348",
      "EVOO_02\tEVOO\t0.894\t0.426\t0.516\t0.239\t0.620\t0.341",
      "EVOO_03\tEVOO\t0.880\t0.441\t0.506\t0.228\t0.608\t0.352",
      "EVOO_04\tEVOO\t0.898\t0.422\t0.519\t0.241\t0.623\t0.339",
      "Blend_05\tBlend15%\t0.935\t0.352\t0.548\t0.284\t0.668\t0.304",
      "Blend_06\tBlend15%\t0.942\t0.344\t0.553\t0.291\t0.674\t0.298",
      "Blend_07\tBlend15%\t0.929\t0.358\t0.544\t0.279\t0.661\t0.309",
      "Blend_08\tBlend15%\t0.948\t0.339\t0.559\t0.296\t0.680\t0.294",
      "Blend_09\tBlend15%\t0.938\t0.349\t0.551\t0.287\t0.671\t0.301",
      "Spike_10\tAdulterated\t1.245\t0.162\t0.685\t0.448\t0.915\t0.188",
    ].join("\n"),
  },
  {
    id: "catalyst-icp-qc",
    label: "Pd/C 催化剂批次 ICP-MS 与孔结构质控 (9×5)",
    subtitle: "贵金属负载量、BET 比表面积、分散度与微量 Cl⁻ 中毒残差 SPE 异常监控",
    scaling: "autoscale",
    numComponents: 2,
    defaultProbeSample: "4.96, 918, 0.64, 38.2, 16.5",
    outlierProbeSample: "4.85, 895, 0.61, 29.4, 178.0",
    tsv: [
      "Batch\tGroup\tPd_wtPct\tBET_m2g\tPoreVol_cm3g\tDispersion_Pct\tCl_ppm",
      "PdC_B01\tQualified\t4.98\t925\t0.65\t38.6\t15.2",
      "PdC_B02\tQualified\t5.03\t932\t0.66\t39.1\t14.8",
      "PdC_B03\tQualified\t4.94\t912\t0.63\t37.9\t17.1",
      "PdC_B04\tQualified\t5.01\t928\t0.65\t38.8\t15.9",
      "PdC_B05\tAgedSupport\t4.76\t845\t0.56\t33.4\t21.5",
      "PdC_B06\tAgedSupport\t4.72\t838\t0.55\t32.8\t22.4",
      "PdC_B07\tAgedSupport\t4.79\t852\t0.57\t33.9\t20.8",
      "PdC_B08\tQualified\t4.96\t919\t0.64\t38.3\t16.4",
      "PdC_B09\tCl_Poisoned\t4.88\t904\t0.62\t31.2\t184.0",
    ].join("\n"),
  },
];

interface Pls1BenchmarkPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly preprocessing: Pls1PreprocessingMode;
  readonly maxComponents: number;
  readonly vipThreshold: number;
  readonly defaultPredictRow: string;
  readonly tsv: string;
}

const PLS1_PRESETS: readonly Pls1BenchmarkPreset[] = [
  {
    id: "nir-tablet-assay",
    label: "近红外 (NIR) 片剂活性成分无损定量标定 (12×7 → wt%)",
    subtitle: "含辅料/水分正交干扰通道，LOOCV 自动优选 A_opt 并锁定 3 个特征吸收峰 (VIP ≥ 1.0)",
    preprocessing: "autoscale",
    maxComponents: 5,
    vipThreshold: 1.0,
    defaultPredictRow: "0.415, 0.522, 0.295, 0.742, 0.816, 0.688, 0.114",
    tsv: [
      "Tablet\t1150nm_Excip\t1215nm_Lactose\t1395nm_H2O\t1482nm_API_NH\t1618nm_API_Ar\t1725nm_API_CO\t1890nm_Drift\tAssay_wtPct",
      "Tab_01\t0.442\t0.548\t0.240\t0.635\t0.701\t0.588\t0.108\t89.4",
      "Tab_02\t0.435\t0.539\t0.315\t0.656\t0.724\t0.609\t0.121\t91.2",
      "Tab_03\t0.428\t0.534\t0.268\t0.678\t0.748\t0.628\t0.112\t93.0",
      "Tab_04\t0.424\t0.529\t0.342\t0.699\t0.771\t0.649\t0.119\t94.8",
      "Tab_05\t0.419\t0.525\t0.254\t0.721\t0.793\t0.668\t0.105\t96.6",
      "Tab_06\t0.414\t0.520\t0.298\t0.744\t0.818\t0.690\t0.116\t98.5",
      "Tab_07\t0.409\t0.516\t0.355\t0.765\t0.841\t0.710\t0.124\t100.3",
      "Tab_08\t0.405\t0.511\t0.246\t0.786\t0.864\t0.729\t0.109\t102.0",
      "Tab_09\t0.399\t0.506\t0.312\t0.808\t0.887\t0.750\t0.118\t103.9",
      "Tab_10\t0.394\t0.501\t0.279\t0.831\t0.912\t0.771\t0.111\t105.8",
      "Tab_11\t0.431\t0.542\t0.334\t0.667\t0.735\t0.619\t0.122\t92.1",
      "Tab_12\t0.402\t0.509\t0.262\t0.797\t0.876\t0.740\t0.107\t103.0",
    ].join("\n"),
  },
  {
    id: "buchwald-qsar-yield",
    label: "Buchwald-Hartwig 偶联膦配体描述符回归 (10×6 → Yield%)",
    subtitle: "立体埋藏体积 %V_bur、Tolman 电子参数与前线轨道能级预测偶联产率",
    preprocessing: "autoscale",
    maxComponents: 4,
    vipThreshold: 1.0,
    defaultPredictRow: "6.4, 46.5, 172, -5.18, 2.45, 3.62",
    tsv: [
      "Ligand\tTolman_chi\tVbur_Pct\tConeAngle_deg\tHOMO_eV\tDipole_D\tNoise_LogP\tYield_Pct",
      "L01_PPh3\t12.9\t29.8\t145\t-5.68\t1.48\t3.41\t34.5",
      "L02_PCy3\t1.4\t36.9\t170\t-5.22\t1.92\t4.12\t61.0",
      "L03_PtBu3\t0.0\t42.4\t182\t-5.05\t2.18\t3.85\t76.4",
      "L04_SPhos\t5.8\t47.2\t176\t-5.16\t2.52\t3.28\t88.2",
      "L05_XPhos\t5.2\t49.6\t184\t-5.11\t2.64\t4.45\t93.5",
      "L06_RuPhos\t6.1\t48.1\t178\t-5.14\t2.58\t3.74\t90.1",
      "L07_BrettPhos\t4.9\t52.3\t191\t-5.06\t2.79\t4.62\t96.2",
      "L08_P_oTol3\t10.6\t38.5\t194\t-5.51\t1.65\t3.96\t52.8",
      "L09_JohnPhos\t6.9\t44.8\t168\t-5.24\t2.31\t3.55\t81.6",
      "L10_DavePhos\t6.3\t46.0\t173\t-5.19\t2.44\t3.19\t85.4",
    ].join("\n"),
  },
];

interface CorrelationBenchmarkPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly method: CorrelationMethod;
  readonly vifThreshold: number;
  readonly protectedNames: string;
  readonly tsv: string;
}

const CORRELATION_PRESETS: readonly CorrelationBenchmarkPreset[] = [
  {
    id: "kamlet-taft-solvents",
    label: "Kamlet-Taft 溶剂极性多描述符共线性剔除 (12×6)",
    subtitle: "ET(30) / ETN / π* 高度多重共线性 (VIF > 200) → 贪心 VIF 剪枝与 BH-FDR 显著性检验",
    method: "pearson",
    vifThreshold: 5,
    protectedNames: "",
    tsv: [
      "Solvent\tET30_kcal\tETN_norm\tPiStar\tAlpha_HBD\tBeta_HBA\tMolarVol_cm3",
      "Water\t63.1\t1.000\t1.09\t1.17\t0.47\t18.1",
      "Methanol\t55.4\t0.762\t0.60\t0.98\t0.66\t40.5",
      "Ethanol\t51.9\t0.654\t0.54\t0.86\t0.75\t58.5",
      "Acetonitrile\t45.6\t0.460\t0.75\t0.19\t0.40\t52.6",
      "DMSO\t45.1\t0.444\t1.00\t0.00\t0.76\t71.0",
      "DMF\t43.2\t0.386\t0.88\t0.00\t0.69\t77.0",
      "Acetone\t42.2\t0.355\t0.71\t0.08\t0.48\t73.5",
      "DCM\t40.7\t0.309\t0.82\t0.13\t0.10\t64.1",
      "EthylAcetate\t38.1\t0.228\t0.55\t0.00\t0.45\t97.8",
      "THF\t37.4\t0.207\t0.58\t0.00\t0.55\t81.1",
      "Toluene\t33.9\t0.099\t0.54\t0.00\t0.11\t106.3",
      "nHexane\t31.0\t0.009\t-0.04\t0.00\t0.00\t130.7",
    ].join("\n"),
  },
  {
    id: "orr-dft-scaling",
    label: "ORR 电催化过渡金属表面 DFT 吸附标度关系 (10×6)",
    subtitle: "ΔG_OH / ΔG_OOH / ΔG_O 线性标度共线性诊断，支持锁定保护关键描述符 ΔG_OH",
    method: "pearson",
    vifThreshold: 8,
    protectedNames: "DeltaG_OH",
    tsv: [
      "Surface\tdBand_eV\tDeltaG_OH\tDeltaG_OOH\tDeltaG_O\tWorkFunc_eV\tStrain_Pct",
      "Au_111\t-3.56\t1.48\t4.66\t2.74\t5.31\t0.0",
      "Ag_111\t-4.30\t1.18\t4.37\t2.21\t4.74\t0.0",
      "Cu_111\t-2.67\t0.62\t3.83\t1.26\t4.94\t-0.4",
      "Pt_111\t-2.25\t0.84\t4.03\t1.65\t5.65\t0.0",
      "Pt3Ni_111\t-2.48\t0.96\t4.15\t1.86\t5.58\t-1.2",
      "Pt3Co_111\t-2.42\t0.92\t4.11\t1.79\t5.54\t-1.5",
      "Pd_111\t-1.83\t0.72\t3.91\t1.44\t5.60\t0.2",
      "Ir_111\t-2.11\t0.58\t3.79\t1.19\t5.76\t-0.2",
      "Rh_111\t-1.73\t0.42\t3.63\t0.92\t5.28\t0.3",
      "Ni_111\t-1.29\t0.24\t3.46\t0.61\t5.22\t-0.8",
    ].join("\n"),
  },
];

interface SavGolBenchmarkPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly orientation: SpectralMatrixOrientation;
  readonly windowSize: number;
  readonly polyOrder: number;
  readonly derivativeOrder: SavitzkyGolayDerivativeOrder;
  readonly tsv: string;
}

function buildSavGolUvVisMatrixTsv(): string {
  const lines = ["Wavelength_nm\tStd_Doublet\tRxn_30min\tRxn_90min"];
  for (let idx = 0; idx < 31; idx++) {
    const lam = 240 + idx * 2;
    // Deterministic micro-ripple simulating spectrophotometer detector noise
    const n1 = 0.007 * Math.sin(idx * 2.3) + 0.004 * Math.cos(idx * 3.7);
    const n2 = 0.006 * Math.cos(idx * 2.9) - 0.004 * Math.sin(idx * 4.1);
    const n3 = 0.007 * Math.sin(idx * 3.1 + 0.8);

    const g1 = (x: number, mu: number, s: number) => Math.exp(-0.5 * Math.pow((x - mu) / s, 2));
    const yStd = 0.04 + 0.82 * g1(lam, 264, 7.5) + 0.54 * g1(lam, 278, 6.8) + n1;
    const y30 = 0.05 + 0.56 * g1(lam, 264, 7.5) + 0.72 * g1(lam, 278, 6.8) + n2;
    const y90 = 0.05 + 0.24 * g1(lam, 264, 7.5) + 0.94 * g1(lam, 278, 6.8) + n3;

    lines.push(`${lam}\t${yStd.toFixed(5)}\t${y30.toFixed(5)}\t${y90.toFixed(5)}`);
  }
  return lines.join("\n");
}

function buildSavGolRowMatrixTsv(): string {
  const grid = Array.from({ length: 25 }, (_, i) => 1620 + i * 2);
  const header = ["Sample", ...grid.map((wn) => `${wn}`)].join("\t");
  const rows: string[] = [header];
  const configs = [
    { name: "AlphaHelix_Native", a1: 0.92, c1: 1654, a2: 0.28, c2: 1636, phase: 0.2 },
    { name: "BetaSheet_Aggregated", a1: 0.34, c1: 1654, a2: 0.88, c2: 1634, phase: 1.3 },
    { name: "Refolded_Hybrid", a1: 0.64, c1: 1654, a2: 0.61, c2: 1635, phase: 2.4 },
  ];
  for (const cfg of configs) {
    const vals = grid.map((wn, i) => {
      const p1 = cfg.a1 * Math.exp(-0.5 * Math.pow((wn - cfg.c1) / 6.5, 2));
      const p2 = cfg.a2 * Math.exp(-0.5 * Math.pow((wn - cfg.c2) / 5.8, 2));
      const ripple = 0.006 * Math.sin(i * 2.7 + cfg.phase);
      return (0.03 + p1 + p2 + ripple).toFixed(5);
    });
    rows.push([cfg.name, ...vals].join("\t"));
  }
  return rows.join("\n");
}

const SAVGOL_PRESETS: readonly SavGolBenchmarkPreset[] = [
  {
    id: "uvvis-doublet-columns",
    label: "UV-Vis 重叠双峰动力学光谱矩阵 (31 波长 × 3 光谱列)",
    subtitle: "264 nm / 278 nm 共重叠电子吸收带 → 二阶/四阶 Savitzky-Golay 导数分辨隐藏子峰",
    orientation: "columns-are-spectra",
    windowSize: 9,
    polyOrder: 4,
    derivativeOrder: 2,
    tsv: buildSavGolUvVisMatrixTsv(),
  },
  {
    id: "ftir-amide-row-matrix",
    label: "蛋白质 Amide I FTIR 横向样本矩阵 (3 样本行 × 25 波数列)",
    subtitle: "α-螺旋 (1654 cm⁻¹) 与 β-折叠 (1634 cm⁻¹) 二维矩阵粘贴平滑与导数批处理",
    orientation: "rows-are-spectra",
    windowSize: 9,
    polyOrder: 4,
    derivativeOrder: 0,
    tsv: buildSavGolRowMatrixTsv(),
  },
];

// ============================================================================
// Pure SVG Plot Builders (Rendered Strictly via <img src="data:image/svg+xml..." />)
// ============================================================================

function renderPcaInfluenceSvg(
  pca: PcaResult,
  projected: PcaProjectedSample | null,
): string {
  const width = 560;
  const height = 420;
  const margin = { top: 46, right: 32, bottom: 52, left: 64 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const t2Crit = Math.max(pca.hotellingT2AlphaThreshold, 1e-6);
  const qCrit = Math.max(pca.qResidualAlphaThreshold, 1e-6);

  const allT2 = [...pca.hotellingT2, ...(projected ? [projected.hotellingT2] : [])];
  const allQ = [...pca.qResiduals, ...(projected ? [projected.qResidualSpe] : [])];

  const xMax = Math.max(t2Crit * 1.35, ...allT2, 1) * 1.12;
  const yMax = Math.max(qCrit > 1e-9 ? qCrit * 1.35 : 0, ...allQ, 1e-4) * 1.15;

  const mapX = (v: number) => margin.left + (Math.max(0, v) / xMax) * plotW;
  const mapY = (v: number) => margin.top + plotH - (Math.max(0, v) / yMax) * plotH;

  const xCritPx = mapX(pca.hotellingT2AlphaThreshold);
  const yCritPx = mapY(pca.qResidualAlphaThreshold);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${width / 2}" y="25" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="13.5" font-weight="600" fill="#0f172a">Hotelling T² vs Jackson-Mudholkar Q (SPE) 异常值四象限诊断图</text>`,
  );
  parts.push(
    `<rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>`,
  );

  // Critical threshold lines
  if (pca.hotellingT2AlphaThreshold > 0 && xCritPx <= margin.left + plotW) {
    parts.push(
      `<line x1="${xCritPx.toFixed(1)}" y1="${margin.top}" x2="${xCritPx.toFixed(1)}" y2="${margin.top + plotH}" stroke="#dc2626" stroke-width="1.3" stroke-dasharray="5 4"/>`,
    );
    parts.push(
      `<text x="${Math.min(margin.left + plotW - 6, xCritPx + 5).toFixed(1)}" y="${margin.top + 15}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#dc2626">T²_crit = ${formatNum(pca.hotellingT2AlphaThreshold, 2)}</text>`,
    );
  }
  if (pca.qResidualAlphaThreshold > 0 && yCritPx >= margin.top) {
    parts.push(
      `<line x1="${margin.left}" y1="${yCritPx.toFixed(1)}" x2="${margin.left + plotW}" y2="${yCritPx.toFixed(1)}" stroke="#d97706" stroke-width="1.3" stroke-dasharray="5 4"/>`,
    );
    parts.push(
      `<text x="${margin.left + 8}" y="${Math.max(margin.top + 14, yCritPx - 6).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#b45309">Q_crit = ${formatNum(pca.qResidualAlphaThreshold, 3)}</text>`,
    );
  }

  for (const diag of pca.sampleDiagnostics) {
    const cx = mapX(diag.hotellingT2);
    const cy = mapY(diag.qResidualSpe);
    const isOut = diag.isHotellingOutlier || diag.isQResidualOutlier;
    const fill =
      diag.isHotellingOutlier && diag.isQResidualOutlier
        ? "#dc2626"
        : diag.isHotellingOutlier
          ? "#e11d48"
          : diag.isQResidualOutlier
            ? "#d97706"
            : "#2563eb";
    parts.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isOut ? 5.5 : 4.3}" fill="${fill}" stroke="#ffffff" stroke-width="1.2"/>`,
    );
    parts.push(
      `<text x="${(cx + 6).toFixed(1)}" y="${(cy - 5).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10" fill="${isOut ? "#991b1b" : "#334155"}">${escapeSvgXml(diag.label)}</text>`,
    );
  }

  if (projected) {
    const px = mapX(projected.hotellingT2);
    const py = mapY(projected.qResidualSpe);
    const pOut = projected.isHotellingOutlier || projected.isQResidualOutlier;
    const pColor = pOut ? "#dc2626" : "#059669";
    parts.push(
      `<polygon points="${px.toFixed(1)},${(py - 7).toFixed(1)} ${(px + 7).toFixed(1)},${py.toFixed(1)} ${px.toFixed(1)},${(py + 7).toFixed(1)} ${(px - 7).toFixed(1)},${py.toFixed(1)}" fill="${pColor}" stroke="#ffffff" stroke-width="1.4"/>`,
    );
    parts.push(
      `<text x="${(px + 8).toFixed(1)}" y="${(py + 4).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="700" fill="${pColor}">${escapeSvgXml(projected.label)}</text>`,
    );
  }

  parts.push(
    `<text x="${margin.left + plotW / 2}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#334155">Hotelling T² (Model Space Leverage, α = ${pca.alpha})</text>`,
  );
  parts.push(
    `<text x="16" y="${margin.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 16 ${margin.top + plotH / 2})" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#334155">Q-Residual / SPE (Residual Space)</text>`,
  );
  parts.push(`</svg>`);
  return parts.join("");
}

function renderPls1DiagnosticsSvg(pls: Pls1NipalsLoocvResult): string {
  const width = 760;
  const height = 340;
  const leftBox = { x: 56, y: 46, w: 300, h: 240 };
  const rightBox = { x: 430, y: 46, w: 302, h: 240 };

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);

  // Left panel: RMSECV & RMSEC vs Components
  parts.push(
    `<text x="${leftBox.x + leftBox.w / 2}" y="26" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0f172a">LOOCV RMSECV 与校准误差曲线 (A_opt = ${pls.optimalComponents})</text>`,
  );
  parts.push(
    `<rect x="${leftBox.x}" y="${leftBox.y}" width="${leftBox.w}" height="${leftBox.h}" fill="#f8fafc" stroke="#cbd5e1"/>`,
  );

  const hist = pls.componentHistory;
  const maxErr = Math.max(...hist.map((h) => Math.max(h.rmsecv, h.rmsec)), 1e-6) * 1.15;
  const mapCompX = (a: number) =>
    hist.length === 1
      ? leftBox.x + leftBox.w / 2
      : leftBox.x + 20 + ((a - 1) / (hist.length - 1)) * (leftBox.w - 40);
  const mapErrY = (err: number) => leftBox.y + leftBox.h - (Math.max(0, err) / maxErr) * leftBox.h;

  const optX = mapCompX(pls.optimalComponents);
  parts.push(
    `<line x1="${optX.toFixed(1)}" y1="${leftBox.y}" x2="${optX.toFixed(1)}" y2="${leftBox.y + leftBox.h}" stroke="#059669" stroke-width="1.5" stroke-dasharray="5 3"/>`,
  );

  const rmsecPoints = hist.map((h) => `${mapCompX(h.components).toFixed(1)},${mapErrY(h.rmsec).toFixed(1)}`).join(" ");
  const rmsecvPoints = hist.map((h) => `${mapCompX(h.components).toFixed(1)},${mapErrY(h.rmsecv).toFixed(1)}`).join(" ");

  if (hist.length > 1) {
    parts.push(`<polyline fill="none" stroke="#64748b" stroke-width="1.6" stroke-dasharray="4 3" points="${rmsecPoints}"/>`);
    parts.push(`<polyline fill="none" stroke="#2563eb" stroke-width="2.2" points="${rmsecvPoints}"/>`);
  }

  for (const h of hist) {
    const cx = mapCompX(h.components);
    const cyCv = mapErrY(h.rmsecv);
    const cyCal = mapErrY(h.rmsec);
    parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cyCal.toFixed(1)}" r="3.2" fill="#64748b"/>`);
    parts.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cyCv.toFixed(1)}" r="${h.components === pls.optimalComponents ? 5.2 : 3.8}" fill="${h.components === pls.optimalComponents ? "#059669" : "#2563eb"}" stroke="#ffffff" stroke-width="1.2"/>`,
    );
    parts.push(
      `<text x="${cx.toFixed(1)}" y="${leftBox.y + leftBox.h + 18}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#334155">LV${h.components}</text>`,
    );
  }
  parts.push(
    `<text x="${leftBox.x + leftBox.w / 2}" y="${height - 12}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#334155">潜变量维数 a (实线: RMSECV · 虚线: RMSEC)</text>`,
  );

  // Right panel: Ranked VIP scores bar chart
  const topVip = pls.vipRanking.slice(0, 10);
  const maxVip = Math.max(pls.vipThreshold * 1.25, ...topVip.map((v) => v.vip), 1.2) * 1.08;
  parts.push(
    `<text x="${rightBox.x + rightBox.w / 2}" y="26" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0f172a">VIP 变量投影重要性排序 (阈值 ≥ ${formatNum(pls.vipThreshold, 2)})</text>`,
  );
  parts.push(
    `<rect x="${rightBox.x}" y="${rightBox.y}" width="${rightBox.w}" height="${rightBox.h}" fill="#f8fafc" stroke="#cbd5e1"/>`,
  );

  const rowH = rightBox.h / Math.max(1, topVip.length);
  const threshX = rightBox.x + (pls.vipThreshold / maxVip) * rightBox.w;

  topVip.forEach((item, idx) => {
    const barW = Math.max(2, (item.vip / maxVip) * rightBox.w);
    const barY = rightBox.y + idx * rowH + rowH * 0.18;
    const barH = Math.max(8, rowH * 0.64);
    const fill = item.selected ? "#2563eb" : "#94a3b8";
    parts.push(
      `<rect x="${rightBox.x}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${fill}" fill-opacity="0.88"/>`,
    );
    parts.push(
      `<text x="${rightBox.x - 6}" y="${(barY + barH * 0.74).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#1e293b">${escapeSvgXml(item.name.slice(0, 12))}</text>`,
    );
    parts.push(
      `<text x="${Math.min(rightBox.x + rightBox.w - 28, rightBox.x + barW + 5).toFixed(1)}" y="${(barY + barH * 0.74).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="${item.selected ? "#1d4ed8" : "#475569"}">${item.vip.toFixed(2)}</text>`,
    );
  });

  if (threshX <= rightBox.x + rightBox.w) {
    parts.push(
      `<line x1="${threshX.toFixed(1)}" y1="${rightBox.y}" x2="${threshX.toFixed(1)}" y2="${rightBox.y + rightBox.h}" stroke="#dc2626" stroke-width="1.4" stroke-dasharray="5 3"/>`,
    );
  }
  parts.push(
    `<text x="${rightBox.x + rightBox.w / 2}" y="${height - 12}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#334155">Chong-Jun / Wold VIP Score (LV = ${pls.activeComponents})</text>`,
  );

  parts.push(`</svg>`);
  return parts.join("");
}

function correlationColor(r: number): string {
  const clamped = Math.max(-1, Math.min(1, r));
  if (clamped >= 0) {
    // White (255,255,255) -> Royal Blue (37, 99, 235)
    const t = clamped;
    const red = Math.round(255 - t * (255 - 37));
    const green = Math.round(255 - t * (255 - 99));
    const blue = Math.round(255 - t * (255 - 235));
    return `rgb(${red},${green},${blue})`;
  }
  // White (255,255,255) -> Crimson Coral (220, 38, 38)
  const t = -clamped;
  const red = Math.round(255 - t * (255 - 220));
  const green = Math.round(255 - t * (255 - 38));
  const blue = Math.round(255 - t * (255 - 38));
  return `rgb(${red},${green},${blue})`;
}

function renderCorrelationHeatmapSvg(corr: CorrelationMatrixResult): string {
  const p = corr.nDescriptors;
  const cell = Math.max(36, Math.min(62, Math.floor(340 / Math.max(1, p))));
  const marginLeft = 108;
  const marginTop = 82;
  const width = marginLeft + p * cell + 36;
  const height = marginTop + p * cell + 42;

  const methodTitle =
    corr.method === "pearson"
      ? "Pearson r"
      : corr.method === "spearman"
        ? "Spearman ρ"
        : "Kendall τ-b";

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${width / 2}" y="24" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13.5" font-weight="600" fill="#0f172a">${methodTitle} 相关矩阵热图 (* 标注 BH-FDR q ≤ ${corr.fdrAlpha})</text>`,
  );

  for (let i = 0; i < p; i++) {
    const label = escapeSvgXml(corr.descriptorNames[i]!.slice(0, 13));
    const yMid = marginTop + i * cell + cell / 2 + 4;
    const xMid = marginLeft + i * cell + cell / 2;
    parts.push(
      `<text x="${marginLeft - 8}" y="${yMid.toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#1e293b">${label}</text>`,
    );
    parts.push(
      `<text x="${xMid.toFixed(1)}" y="${marginTop - 10}" text-anchor="start" transform="rotate(-32 ${xMid.toFixed(1)} ${marginTop - 10})" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="#1e293b">${label}</text>`,
    );

    for (let j = 0; j < p; j++) {
      const r = corr.correlationMatrix[i]![j]!;
      const q = corr.qValueMatrix[i]![j]!;
      const isSig = i !== j && q <= corr.fdrAlpha;
      const x = marginLeft + j * cell;
      const y = marginTop + i * cell;
      const fill = correlationColor(r);
      const textFill = Math.abs(r) > 0.56 ? "#ffffff" : "#0f172a";

      parts.push(
        `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" fill="${fill}" stroke="#e2e8f0" stroke-width="1"/>`,
      );
      parts.push(
        `<text x="${(x + cell / 2).toFixed(1)}" y="${(y + cell / 2 + 4).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${cell >= 46 ? 10.5 : 9}" font-weight="600" fill="${textFill}">${r.toFixed(2)}${isSig ? "*" : ""}</text>`,
      );
    }
  }

  parts.push(
    `<text x="${width / 2}" y="${height - 12}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">样本数 n = ${corr.nSamples} · 描述符维度 p = ${p} · 蓝色正相关 (+1) / 红色负相关 (-1)</text>`,
  );
  parts.push(`</svg>`);
  return parts.join("");
}

function renderSavitzkyGolaySvg(params: {
  gridX: readonly number[];
  xLabel: string;
  spectrumName: string;
  rawY: readonly number[];
  smoothedY: readonly number[];
  activeSeries: readonly number[];
  derivativeOrder: SavitzkyGolayDerivativeOrder;
  windowSize: number;
  polyOrder: number;
}): string {
  const {
    gridX,
    xLabel,
    spectrumName,
    rawY,
    smoothedY,
    activeSeries,
    derivativeOrder,
    windowSize,
    polyOrder,
  } = params;
  const width = 740;
  const height = 430;
  const padL = 68;
  const padR = 28;
  const plotW = width - padL - padR;
  const topBox = { y: 44, h: 150 };
  const botBox = { y: 234, h: 148 };

  const xMin = Math.min(...gridX);
  const xMax = Math.max(...gridX);
  const xSpan = Math.max(1e-9, xMax - xMin);
  const mapX = (x: number) => padL + ((x - xMin) / xSpan) * plotW;

  const topVals = [...rawY, ...smoothedY];
  const topMin = Math.min(...topVals);
  const topMax = Math.max(...topVals);
  const topSpan = Math.max(1e-9, topMax - topMin);
  const mapTopY = (y: number) =>
    topBox.y + topBox.h - 10 - ((y - topMin) / topSpan) * (topBox.h - 20);

  const botSeries =
    derivativeOrder === 0
      ? rawY.map((v, idx) => v - smoothedY[idx]!)
      : [...activeSeries];
  const botMin = Math.min(0, ...botSeries);
  const botMax = Math.max(0, ...botSeries);
  const botSpan = Math.max(1e-12, botMax - botMin);
  const mapBotY = (y: number) =>
    botBox.y + botBox.h - 10 - ((y - botMin) / botSpan) * (botBox.h - 20);

  const rawPolyline = gridX.map((x, i) => `${mapX(x).toFixed(1)},${mapTopY(rawY[i]!).toFixed(1)}`).join(" ");
  const smoothPolyline = gridX
    .map((x, i) => `${mapX(x).toFixed(1)},${mapTopY(smoothedY[i]!).toFixed(1)}`)
    .join(" ");
  const botPolyline = gridX
    .map((x, i) => `${mapX(x).toFixed(1)},${mapBotY(botSeries[i]!).toFixed(1)}`)
    .join(" ");

  const derivCaption =
    derivativeOrder === 0
      ? "平滑残差 r = y_raw - y_SG(d=0)"
      : `Savitzky-Golay d = ${derivativeOrder} 阶导数谱 d^${derivativeOrder}y / dx^${derivativeOrder}`;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${width / 2}" y="25" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13.5" font-weight="600" fill="#0f172a">Savitzky-Golay Gram 多项式平滑与导数谱 (${escapeSvgXml(spectrumName)}, W=${windowSize}, p=${polyOrder})</text>`,
  );

  // Top subplot
  parts.push(
    `<rect x="${padL}" y="${topBox.y}" width="${plotW}" height="${topBox.h}" fill="#f8fafc" stroke="#cbd5e1"/>`,
  );
  parts.push(`<polyline fill="none" stroke="#94a3b8" stroke-width="1.3" points="${rawPolyline}"/>`);
  for (let i = 0; i < gridX.length; i++) {
    parts.push(
      `<circle cx="${mapX(gridX[i]!).toFixed(1)}" cy="${mapTopY(rawY[i]!).toFixed(1)}" r="2.2" fill="#64748b" fill-opacity="0.7"/>`,
    );
  }
  parts.push(`<polyline fill="none" stroke="#2563eb" stroke-width="2.2" points="${smoothPolyline}"/>`);
  parts.push(
    `<text x="${padL + 10}" y="${topBox.y + 18}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#1d4ed8">原始光谱点 vs 零边界失真 SG 平滑包络 (d = 0)</text>`,
  );

  // Bottom subplot
  parts.push(
    `<rect x="${padL}" y="${botBox.y}" width="${plotW}" height="${botBox.h}" fill="#f8fafc" stroke="#cbd5e1"/>`,
  );
  const zeroY = mapBotY(0);
  if (zeroY >= botBox.y && zeroY <= botBox.y + botBox.h) {
    parts.push(
      `<line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${padL + plotW}" y2="${zeroY.toFixed(1)}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 4"/>`,
    );
  }
  parts.push(
    `<polyline fill="none" stroke="${derivativeOrder === 0 ? "#059669" : "#7c3aed"}" stroke-width="2" points="${botPolyline}"/>`,
  );
  parts.push(
    `<text x="${padL + 10}" y="${botBox.y + 18}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="${derivativeOrder === 0 ? "#047857" : "#6d28d9"}">${escapeSvgXml(derivCaption)}</text>`,
  );

  // X-axis label
  parts.push(
    `<text x="${padL}" y="${height - 16}" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">${formatNum(xMin, 2)}</text>`,
  );
  parts.push(
    `<text x="${padL + plotW}" y="${height - 16}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">${formatNum(xMax, 2)}</text>`,
  );
  parts.push(
    `<text x="${padL + plotW / 2}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#334155">${escapeSvgXml(xLabel)}</text>`,
  );
  parts.push(`</svg>`);
  return parts.join("");
}

// ============================================================================
// Crisp macOS 26 Blue-and-White Liquid Glass Visual Styles
// ============================================================================

const LIQUID_CARD_STYLE: CSSProperties = {
  borderRadius: 16,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background: "linear-gradient(180deg, rgba(255, 255, 255, 0.94), rgba(244, 248, 255, 0.90))",
  boxShadow: "0 10px 28px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
  backdropFilter: "blur(16px)",
  padding: "14px 16px",
  marginTop: 12,
  color: "#0f172a",
};

const KPI_CARD_STYLE: CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "rgba(255, 255, 255, 0.88)",
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const SECTION_BOX_STYLE: CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(148, 163, 184, 0.24)",
  background: "rgba(255, 255, 255, 0.86)",
  padding: "12px 14px",
};

const LABEL_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  color: "#334155",
};

const INPUT_STYLE: CSSProperties = {
  padding: "6px 8px",
  borderRadius: 8,
  border: "1px solid rgba(148, 163, 184, 0.42)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
};

const TEXTAREA_STYLE: CSSProperties = {
  width: "100%",
  minHeight: 118,
  padding: "8px 10px",
  borderRadius: 9,
  border: "1px solid rgba(37, 99, 235, 0.22)",
  background: "#ffffff",
  color: "#0f172a",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 11.5,
  lineHeight: 1.45,
  resize: "vertical",
};

const PRESET_BTN_STYLE: CSSProperties = {
  padding: "5px 10px",
  borderRadius: 8,
  border: "1px solid rgba(37, 99, 235, 0.22)",
  background: "rgba(239, 246, 255, 0.85)",
  color: "#1d4ed8",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
};

const TABLE_WRAP_STYLE: CSSProperties = {
  overflowX: "auto",
  borderRadius: 10,
  border: "1px solid rgba(203, 213, 225, 0.7)",
  background: "#ffffff",
};

const TH_STYLE: CSSProperties = {
  padding: "7px 9px",
  textAlign: "left",
  fontSize: 11.5,
  fontWeight: 650,
  color: "#334155",
  background: "rgba(241, 245, 249, 0.92)",
  borderBottom: "1px solid rgba(203, 213, 225, 0.8)",
  whiteSpace: "nowrap",
};

const TD_STYLE: CSSProperties = {
  padding: "6px 9px",
  fontSize: 12,
  color: "#1e293b",
  borderBottom: "1px solid rgba(226, 232, 240, 0.75)",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

const SUB_TABS: ReadonlyArray<{
  readonly id: ChemometricsWorkbenchTab;
  readonly badge: string;
  readonly label: string;
}> = [
  { id: "pca", badge: "PCA", label: "Jacobi PCA · Hotelling T²/Q 与双标图" },
  { id: "pls1", badge: "PLS-1", label: "NIPALS 回归 · LOOCV A_opt 与 VIP ≥ 1.0" },
  { id: "correlation", badge: "FDR/VIF", label: "相关矩阵 · BH-FDR q 值与 VIF 共线性剪枝" },
  { id: "savgol", badge: "SG 导数", label: "Savitzky-Golay Gram 平滑与 1..4 阶导数" },
];

const ODD_WINDOW_OPTIONS = [5, 7, 9, 11, 13, 15, 17, 19, 21, 25, 31, 41, 51] as const;

// ============================================================================
// Main Workbench Component
// ============================================================================

export function ChemometricsMultivariatePanel({
  defaultExpanded = false,
  initialTab = "pca",
  table,
  activeTable,
  title = "多元化学计量学与光谱预处理工作台 (Multivariate Chemometrics & Spectral Preprocessing)",
  className = "",
}: ChemometricsMultivariatePanelProps) {
  const workspaceTable = table ?? activeTable ?? null;

  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<ChemometricsWorkbenchTab>(initialTab);

  // --- Sub-Tab 1: Jacobi PCA state ---
  const [pcaMatrixText, setPcaMatrixText] = useState<string>(PCA_PRESETS[0]!.tsv);
  const [pcaScaling, setPcaScaling] = useState<PcaScalingMode>(PCA_PRESETS[0]!.scaling);
  const [pcaComponents, setPcaComponents] = useState<number>(PCA_PRESETS[0]!.numComponents);
  const [pcaAlpha, setPcaAlpha] = useState<number>(0.05);
  const [pcaT2Formula, setPcaT2Formula] = useState<HotellingT2Formula>("hotelling-f");
  const [pcaPcX, setPcaPcX] = useState<number>(1);
  const [pcaPcY, setPcaPcY] = useState<number>(2);
  const [pcaShowEllipse, setPcaShowEllipse] = useState<boolean>(true);
  const [pcaShowLoadings, setPcaShowLoadings] = useState<boolean>(true);
  const [pcaShowLabels, setPcaShowLabels] = useState<boolean>(true);
  const [pcaProbeText, setPcaProbeText] = useState<string>(PCA_PRESETS[0]!.defaultProbeSample);
  const [pcaProbeLabel, setPcaProbeLabel] = useState<string>("Blind_Probe");

  // --- Sub-Tab 2: PLS-1 NIPALS + LOOCV + VIP state ---
  const [plsMatrixText, setPlsMatrixText] = useState<string>(PLS1_PRESETS[0]!.tsv);
  const [plsResponsePos, setPlsResponsePos] = useState<"last" | "first">("last");
  const [plsPreprocessing, setPlsPreprocessing] = useState<Pls1PreprocessingMode>(
    PLS1_PRESETS[0]!.preprocessing,
  );
  const [plsMaxComponents, setPlsMaxComponents] = useState<number>(PLS1_PRESETS[0]!.maxComponents);
  const [plsSelectedCompMode, setPlsSelectedCompMode] = useState<string>("auto");
  const [plsVipThreshold, setPlsVipThreshold] = useState<number>(PLS1_PRESETS[0]!.vipThreshold);
  const [plsPredictText, setPlsPredictText] = useState<string>(PLS1_PRESETS[0]!.defaultPredictRow);

  // --- Sub-Tab 3: Correlation Matrix + BH-FDR + VIF Pruner state ---
  const [corrMatrixText, setCorrMatrixText] = useState<string>(CORRELATION_PRESETS[0]!.tsv);
  const [corrMethod, setCorrMethod] = useState<CorrelationMethod>(CORRELATION_PRESETS[0]!.method);
  const [corrAlternative, setCorrAlternative] = useState<AlternativeHypothesis>("two-sided");
  const [corrContinuity, setCorrContinuity] = useState<boolean>(false);
  const [corrFdrAlpha, setCorrFdrAlpha] = useState<number>(0.05);
  const [corrVifThreshold, setCorrVifThreshold] = useState<number>(
    CORRELATION_PRESETS[0]!.vifThreshold,
  );
  const [corrMaxPairwiseR, setCorrMaxPairwiseR] = useState<string>("");
  const [corrProtectedText, setCorrProtectedText] = useState<string>(
    CORRELATION_PRESETS[0]!.protectedNames,
  );

  // --- Sub-Tab 4: Savitzky-Golay Gram Filter & 1st..4th Derivatives state ---
  const [sgMatrixText, setSgMatrixText] = useState<string>(SAVGOL_PRESETS[0]!.tsv);
  const [sgOrientation, setSgOrientation] = useState<SpectralMatrixOrientation>(
    SAVGOL_PRESETS[0]!.orientation,
  );
  const [sgWindowSize, setSgWindowSize] = useState<number>(SAVGOL_PRESETS[0]!.windowSize);
  const [sgPolyOrder, setSgPolyOrder] = useState<number>(SAVGOL_PRESETS[0]!.polyOrder);
  const [sgDerivativeOrder, setSgDerivativeOrder] = useState<SavitzkyGolayDerivativeOrder>(
    SAVGOL_PRESETS[0]!.derivativeOrder,
  );
  const [sgCustomDx, setSgCustomDx] = useState<string>("");
  const [sgActiveSpecIdx, setSgActiveSpecIdx] = useState<number>(0);

  // Load active workspace NumericTable into current tab
  const handleLoadWorkspaceTable = useCallback(() => {
    if (!workspaceTable) return;
    const tsv = convertNumericTableToTsv(workspaceTable);
    if (!tsv) return;
    if (activeTab === "pca") setPcaMatrixText(tsv);
    else if (activeTab === "pls1") setPlsMatrixText(tsv);
    else if (activeTab === "correlation") setCorrMatrixText(tsv);
    else setSgMatrixText(tsv);
  }, [activeTab, workspaceTable]);

  // ==========================================================================
  // Memoized Deterministic Engine Evaluations
  // ==========================================================================

  const pcaEval = useMemo((): {
    parsed: ParsedChemometricsMatrix | null;
    result: PcaResult | null;
    biplotSvg: string | null;
    influenceSvg: string | null;
    projected: PcaProjectedSample | null;
    probeError: string | null;
    error: string | null;
  } => {
    try {
      const parsed = parseChemometricsMatrixText(pcaMatrixText);
      const n = parsed.matrix.length;
      const p = parsed.variableLabels.length;
      const maxAllowedA =
        pcaScaling === "none" ? Math.min(n, p) : Math.max(1, Math.min(n - 1, p));
      const clampedA = Math.max(1, Math.min(pcaComponents, maxAllowedA));
      const safePcX = Math.max(1, Math.min(pcaPcX, clampedA));
      const safePcY = Math.max(1, Math.min(pcaPcY, clampedA));

      const result = computePcaJacobi(parsed.matrix, {
        scaling: pcaScaling,
        numComponents: clampedA,
        alpha: pcaAlpha,
        t2Formula: pcaT2Formula,
        sampleLabels: parsed.sampleLabels,
        variableLabels: parsed.variableLabels,
        sampleGroups: parsed.sampleGroups,
        biplotOptions: {
          pcX: safePcX,
          pcY: safePcY,
          showEllipse: pcaShowEllipse,
          showLoadingVectors: pcaShowLoadings,
          showSampleLabels: pcaShowLabels,
        },
      });

      const biplotSvg = renderPcaBiplotSvg(result, {
        pcX: safePcX,
        pcY: safePcY,
        showEllipse: pcaShowEllipse,
        showLoadingVectors: pcaShowLoadings,
        showSampleLabels: pcaShowLabels,
      });

      let projected: PcaProjectedSample | null = null;
      let probeError: string | null = null;
      if (pcaProbeText.trim().length > 0) {
        try {
          const vec = parseNumericVectorText(pcaProbeText);
          projected = projectPcaSample(result, vec, pcaProbeLabel.trim() || "NewSample");
        } catch (pErr) {
          probeError = pErr instanceof Error ? pErr.message : String(pErr);
        }
      }

      const influenceSvg = renderPcaInfluenceSvg(result, projected);
      return {
        parsed,
        result,
        biplotSvg,
        influenceSvg,
        projected,
        probeError,
        error: null,
      };
    } catch (err) {
      return {
        parsed: null,
        result: null,
        biplotSvg: null,
        influenceSvg: null,
        projected: null,
        probeError: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    pcaMatrixText,
    pcaScaling,
    pcaComponents,
    pcaAlpha,
    pcaT2Formula,
    pcaPcX,
    pcaPcY,
    pcaShowEllipse,
    pcaShowLoadings,
    pcaShowLabels,
    pcaProbeText,
    pcaProbeLabel,
  ]);

  const plsEval = useMemo((): {
    parsed: ParsedPlsCalibrationDataset | null;
    result: Pls1NipalsLoocvResult | null;
    reducedFeatureCount: number;
    predictedY: number | null;
    predictError: string | null;
    diagSvg: string | null;
    error: string | null;
  } => {
    try {
      const parsed = parsePlsCalibrationMatrixText(plsMatrixText, plsResponsePos);
      const upperA = Math.min(parsed.X.length - 1, parsed.variableNames.length);
      const safeMaxA = Math.max(1, Math.min(plsMaxComponents, upperA));
      const explicitSelected =
        plsSelectedCompMode === "auto"
          ? undefined
          : Math.max(1, Math.min(Number(plsSelectedCompMode) || 1, safeMaxA));

      const result = fitPls1NipalsLoocv(parsed.X, parsed.y, {
        maxComponents: safeMaxA,
        preprocessing: plsPreprocessing,
        vipThreshold: plsVipThreshold,
        variableNames: parsed.variableNames,
        selectedComponents: explicitSelected,
      });

      const vipSelection = selectVipFeatures(parsed.X, result.vipScores, plsVipThreshold);

      let predictedY: number | null = null;
      let predictError: string | null = null;
      if (plsPredictText.trim().length > 0) {
        try {
          const xVec = parseNumericVectorText(plsPredictText);
          const preds = predictPls1(result, [xVec], result.activeComponents);
          predictedY = preds[0] ?? null;
        } catch (pErr) {
          predictError = pErr instanceof Error ? pErr.message : String(pErr);
        }
      }

      const diagSvg = renderPls1DiagnosticsSvg(result);

      return {
        parsed,
        result,
        reducedFeatureCount: vipSelection.selectedIndices.length,
        predictedY,
        predictError,
        diagSvg,
        error: null,
      };
    } catch (err) {
      return {
        parsed: null,
        result: null,
        reducedFeatureCount: 0,
        predictedY: null,
        predictError: null,
        diagSvg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    plsMatrixText,
    plsResponsePos,
    plsPreprocessing,
    plsMaxComponents,
    plsSelectedCompMode,
    plsVipThreshold,
    plsPredictText,
  ]);

  const corrEval = useMemo((): {
    parsed: ParsedChemometricsMatrix | null;
    result: MulticollinearityAnalysisResult | null;
    heatmapSvg: string | null;
    fdrSigCount: number;
    error: string | null;
  } => {
    try {
      const parsed = parseChemometricsMatrixText(corrMatrixText);
      if (parsed.variableLabels.length < 2) {
        throw new Error("相关性与 VIF 多重共线性分析至少需要 p >= 2 个描述符列。");
      }

      const trimmedCeil = corrMaxPairwiseR.trim();
      const maxPairwiseCorrelation =
        trimmedCeil.length > 0 ? Number(trimmedCeil) : undefined;

      const protectedList = corrProtectedText
        .split(/[,;\t]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && parsed.variableLabels.includes(s));

      const result = analyzeCorrelationAndMulticollinearity(parsed.matrix, {
        correlationMethod: corrMethod,
        descriptorNames: parsed.variableLabels,
        alternative: corrAlternative,
        continuityCorrection: corrContinuity,
        fdrAlpha: corrFdrAlpha,
        vifThreshold: corrVifThreshold,
        maxPairwiseCorrelation,
        protectedDescriptors: protectedList.length > 0 ? protectedList : undefined,
      });

      const fdrSigCount = result.correlation.pairs.filter((pair) => pair.significantFdr).length;
      const heatmapSvg = renderCorrelationHeatmapSvg(result.correlation);

      return {
        parsed,
        result,
        heatmapSvg,
        fdrSigCount,
        error: null,
      };
    } catch (err) {
      return {
        parsed: null,
        result: null,
        heatmapSvg: null,
        fdrSigCount: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    corrMatrixText,
    corrMethod,
    corrAlternative,
    corrContinuity,
    corrFdrAlpha,
    corrVifThreshold,
    corrMaxPairwiseR,
    corrProtectedText,
  ]);

  const sgEval = useMemo((): {
    parsed: ParsedSpectralMatrix | null;
    effectiveDeriv: SavitzkyGolayDerivativeOrder;
    effectivePoly: number;
    effectiveWindow: number;
    effectiveDx: number;
    activeSpecName: string;
    activeFilter: SavitzkyGolayFilterResult | null;
    multiDeriv: SavitzkyGolayMultiDerivativeResult | null;
    stencilTable: SavitzkyGolayStencilTable | null;
    gramWeights: number[] | null;
    maxGramVandermondeDiff: number;
    batchFilteredMatrix: { name: string; values: number[] }[];
    filteredTsvPreview: string;
    plotSvg: string | null;
    error: string | null;
  } => {
    try {
      const parsed = parseSavitzkyGolayMatrixText(sgMatrixText, sgOrientation);
      const nPoints = parsed.gridX.length;
      let effectiveWindow = sgWindowSize % 2 === 0 ? sgWindowSize + 1 : sgWindowSize;
      effectiveWindow = Math.max(5, Math.min(51, effectiveWindow));
      if (nPoints < effectiveWindow) {
        throw new Error(
          `当前光谱点数 (${nPoints}) 小于 Savitzky-Golay 窗口长度 W = ${effectiveWindow}，请减小窗口或粘贴更长光谱矩阵。`,
        );
      }

      const effectivePoly = Math.max(2, Math.min(6, sgPolyOrder, effectiveWindow - 1));
      const effectiveDeriv = Math.min(
        sgDerivativeOrder,
        effectivePoly,
        4,
      ) as SavitzkyGolayDerivativeOrder;

      const parsedCustomDx = sgCustomDx.trim().length > 0 ? Number(sgCustomDx) : Number.NaN;
      const effectiveDx =
        Number.isFinite(parsedCustomDx) && parsedCustomDx > 0
          ? parsedCustomDx
          : parsed.inferredDx > 0
            ? parsed.inferredDx
            : 1;

      const safeSpecIdx = Math.max(0, Math.min(sgActiveSpecIdx, parsed.spectra.length - 1));
      const activeSpectrum = parsed.spectra[safeSpecIdx]!;

      const stencilTable = buildSavitzkyGolayStencilTable({
        windowSize: effectiveWindow,
        polyOrder: effectivePoly,
        derivativeOrder: effectiveDeriv,
        dx: effectiveDx,
      });

      const gramWeights = solveGramSavitzkyGolayWeights({
        windowSize: effectiveWindow,
        polyOrder: effectivePoly,
        derivativeOrder: effectiveDeriv,
        dx: effectiveDx,
        targetOffset: 0,
      });

      let maxGramVandermondeDiff = 0;
      for (let i = 0; i < gramWeights.length; i++) {
        const diff = Math.abs(gramWeights[i]! - stencilTable.centerWeights[i]!);
        if (diff > maxGramVandermondeDiff) maxGramVandermondeDiff = diff;
      }

      const activeFilter = savitzkyGolayFilter(activeSpectrum.values, {
        windowSize: effectiveWindow,
        polyOrder: effectivePoly,
        derivativeOrder: effectiveDeriv,
        dx: effectiveDx,
      });

      const multiDeriv = savitzkyGolaySmoothAndDifferentiate(activeSpectrum.values, {
        windowSize: effectiveWindow,
        polyOrder: effectivePoly,
        dx: effectiveDx,
      });

      const batchFilteredMatrix = parsed.spectra.map((spec) => ({
        name: spec.name,
        values: savitzkyGolayFilter(spec.values, {
          windowSize: effectiveWindow,
          polyOrder: effectivePoly,
          derivativeOrder: effectiveDeriv,
          dx: effectiveDx,
        }).values,
      }));

      // Build TSV output matrix in matching orientation for immediate copy/use
      let filteredTsvPreview: string;
      if (sgOrientation === "rows-are-spectra") {
        const hdr = ["Spectrum", ...parsed.gridX.map((x) => String(x))].join("\t");
        const rows = batchFilteredMatrix.map((s) =>
          [s.name, ...s.values.map((v) => v.toFixed(6))].join("\t"),
        );
        filteredTsvPreview = [hdr, ...rows].join("\n");
      } else {
        const hdr = [parsed.xLabel, ...batchFilteredMatrix.map((s) => `${s.name}_d${effectiveDeriv}`)].join(
          "\t",
        );
        const rows = parsed.gridX.map((x, idx) =>
          [String(x), ...batchFilteredMatrix.map((s) => s.values[idx]!.toFixed(6))].join("\t"),
        );
        filteredTsvPreview = [hdr, ...rows].join("\n");
      }

      const plotSvg = renderSavitzkyGolaySvg({
        gridX: parsed.gridX,
        xLabel: parsed.xLabel,
        spectrumName: activeSpectrum.name,
        rawY: activeSpectrum.values,
        smoothedY: multiDeriv.smoothed,
        activeSeries: activeFilter.values,
        derivativeOrder: effectiveDeriv,
        windowSize: effectiveWindow,
        polyOrder: effectivePoly,
      });

      return {
        parsed,
        effectiveDeriv,
        effectivePoly,
        effectiveWindow,
        effectiveDx,
        activeSpecName: activeSpectrum.name,
        activeFilter,
        multiDeriv,
        stencilTable,
        gramWeights,
        maxGramVandermondeDiff,
        batchFilteredMatrix,
        filteredTsvPreview,
        plotSvg,
        error: null,
      };
    } catch (err) {
      return {
        parsed: null,
        effectiveDeriv: sgDerivativeOrder,
        effectivePoly: sgPolyOrder,
        effectiveWindow: sgWindowSize,
        effectiveDx: 1,
        activeSpecName: "",
        activeFilter: null,
        multiDeriv: null,
        stencilTable: null,
        gramWeights: null,
        maxGramVandermondeDiff: 0,
        batchFilteredMatrix: [],
        filteredTsvPreview: "",
        plotSvg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    sgMatrixText,
    sgOrientation,
    sgWindowSize,
    sgPolyOrder,
    sgDerivativeOrder,
    sgCustomDx,
    sgActiveSpecIdx,
  ]);

  return (
    <section
      aria-label={title}
      data-testid="chemometrics-multivariate-panel"
      className={className}
      style={LIQUID_CARD_STYLE}
    >
      {/* Collapsible Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            aria-hidden="true"
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, rgba(37,99,235,0.14), rgba(37,99,235,0.06))",
              border: "1px solid rgba(37, 99, 235, 0.22)",
              color: "#1d4ed8",
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: -0.3,
            }}
          >
            X·β
          </span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 650, color: "#0f172a" }}>{title}</div>
            <div style={{ fontSize: 12, color: "#475569", marginTop: 1 }}>
              精确 Jacobi PCA (T²/Q 双标图) · PLS-1 NIPALS (LOOCV A_opt &amp; VIP ≥ 1.0) ·
              Pearson/Spearman/Kendall + BH-FDR q &amp; VIF 剪枝 · Savitzky-Golay 1..4 阶导数矩阵滤波
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {workspaceTable && (
            <button
              type="button"
              data-testid="chemometrics-load-workspace-table"
              onClick={() => {
                if (!expanded) setExpanded(true);
                handleLoadWorkspaceTable();
              }}
              style={PRESET_BTN_STYLE}
            >
              载入当前数据表 ({workspaceTable.title})
            </button>
          )}
          <button
            type="button"
            data-testid="toggle-chemometrics-panel"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            style={{
              padding: "6px 13px",
              borderRadius: 10,
              border: "1px solid rgba(37, 99, 235, 0.28)",
              background: expanded ? "rgba(241, 245, 249, 0.92)" : "#2563eb",
              color: expanded ? "#1e293b" : "#ffffff",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {expanded ? "收起化学计量学工作台" : "展开化学计量学工作台"}
          </button>
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Clean Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="化学计量学子功能切换"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              padding: 5,
              borderRadius: 12,
              background: "rgba(239, 246, 255, 0.72)",
              border: "1px solid rgba(37, 99, 235, 0.12)",
            }}
          >
            {SUB_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`chemometrics-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "7px 12px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37, 99, 235, 0.35)"
                      : "1px solid transparent",
                    background: isActive ? "#2563eb" : "rgba(255, 255, 255, 0.75)",
                    color: isActive ? "#ffffff" : "#1e293b",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    boxShadow: isActive ? "0 4px 12px rgba(37, 99, 235, 0.22)" : "none",
                  }}
                >
                  <span
                    style={{
                      padding: "1px 6px",
                      borderRadius: 6,
                      fontSize: 11,
                      fontWeight: 700,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.1)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                    }}
                  >
                    {tab.badge}
                  </span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: EXACT JACOBI PCA & BIPLOT SVG
              ================================================================ */}
          {activeTab === "pca" && (
            <div
              data-testid="chemometrics-pane-pca"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Preset Loader Bar */}
              <div
                style={{
                  ...SECTION_BOX_STYLE,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>
                  一键科研基准预设：
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {PCA_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`pca-preset-${preset.id}`}
                      onClick={() => {
                        setPcaMatrixText(preset.tsv);
                        setPcaScaling(preset.scaling);
                        setPcaComponents(preset.numComponents);
                        setPcaPcX(1);
                        setPcaPcY(2);
                        setPcaProbeText(preset.defaultProbeSample);
                        setPcaProbeLabel("Blind_Normal");
                      }}
                      style={PRESET_BTN_STYLE}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Controls + Matrix Paste */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    多行 CSV / TSV 观测矩阵粘贴 (支持首行变量名、首列样本名与分组列)
                  </div>
                  <textarea
                    aria-label="PCA CSV/TSV 数据矩阵"
                    data-testid="pca-matrix-textarea"
                    value={pcaMatrixText}
                    onChange={(e) => setPcaMatrixText(e.target.value)}
                    style={TEXTAREA_STYLE}
                  />
                  <div style={{ fontSize: 11.5, color: "#64748b" }}>
                    提示：可直接从 Excel / Origin / CSV 复制粘贴；自动识别制表符、逗号或空格分隔。
                  </div>
                </div>

                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    Rutishauser-Jacobi 特征分解与异常阈值参数
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>变量预处理缩放</span>
                      <select
                        aria-label="PCA 预处理模式"
                        value={pcaScaling}
                        onChange={(e) => setPcaScaling(e.target.value as PcaScalingMode)}
                        style={INPUT_STYLE}
                      >
                        <option value="autoscale">Autoscale (1 / SD)</option>
                        <option value="pareto">Pareto (1 / √SD)</option>
                        <option value="mean-center">Mean-Center (均值中心化)</option>
                        <option value="unit-variance">Unit-Variance</option>
                        <option value="none">None (原始尺度)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>保留主成分数 A</span>
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={pcaComponents}
                        onChange={(e) => setPcaComponents(Math.max(1, Number(e.target.value) || 1))}
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>显著性水平 α</span>
                      <select
                        value={String(pcaAlpha)}
                        onChange={(e) => setPcaAlpha(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        <option value="0.01">α = 0.01 (99% 置信区间)</option>
                        <option value="0.05">α = 0.05 (95% 置信区间)</option>
                        <option value="0.1">α = 0.10 (90% 置信区间)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>Hotelling T² 临界公式</span>
                      <select
                        value={pcaT2Formula}
                        onChange={(e) => setPcaT2Formula(e.target.value as HotellingT2Formula)}
                        style={INPUT_STYLE}
                      >
                        <option value="hotelling-f">精确有限样本 Hotelling F</option>
                        <option value="simca-predictive">SIMCA 预测型 F 阈值</option>
                        <option value="chi-square">渐近卡方 χ²(A)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>双标图横轴 PC_X</span>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, pcaEval.result?.numComponents ?? pcaComponents)}
                        value={pcaPcX}
                        onChange={(e) => setPcaPcX(Math.max(1, Number(e.target.value) || 1))}
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>双标图纵轴 PC_Y</span>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, pcaEval.result?.numComponents ?? pcaComponents)}
                        value={pcaPcY}
                        onChange={(e) => setPcaPcY(Math.max(1, Number(e.target.value) || 1))}
                        style={INPUT_STYLE}
                      />
                    </label>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12 }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <input
                        type="checkbox"
                        checked={pcaShowEllipse}
                        onChange={(e) => setPcaShowEllipse(e.target.checked)}
                      />
                      <span>95% Hotelling T² 置信椭圆</span>
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <input
                        type="checkbox"
                        checked={pcaShowLoadings}
                        onChange={(e) => setPcaShowLoadings(e.target.checked)}
                      />
                      <span>变量载荷矢量箭头</span>
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <input
                        type="checkbox"
                        checked={pcaShowLabels}
                        onChange={(e) => setPcaShowLabels(e.target.checked)}
                      />
                      <span>样本标签</span>
                    </label>
                  </div>

                  {/* Blind Sample Projection */}
                  <div
                    style={{
                      paddingTop: 8,
                      borderTop: "1px dashed rgba(148, 163, 184, 0.45)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 650, color: "#1e293b" }}>
                        新未知盲样在线投影 (projectPcaSample)：
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPcaProbeText(PCA_PRESETS[0]!.outlierProbeSample);
                          setPcaProbeLabel("Adulterated_Blind");
                        }}
                        style={{ ...PRESET_BTN_STYLE, padding: "3px 8px", fontSize: 11.5 }}
                      >
                        填入掺假异常盲样
                      </button>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        type="text"
                        aria-label="盲样名称"
                        value={pcaProbeLabel}
                        onChange={(e) => setPcaProbeLabel(e.target.value)}
                        style={{ ...INPUT_STYLE, width: 120 }}
                      />
                      <input
                        type="text"
                        aria-label="盲样向量"
                        value={pcaProbeText}
                        onChange={(e) => setPcaProbeText(e.target.value)}
                        placeholder="输入 p 维原始变量值 (逗号分隔)"
                        style={{ ...INPUT_STYLE, flex: 1 }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {pcaEval.error ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "rgba(254, 242, 242, 0.9)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  PCA 输入校验提示：{pcaEval.error}
                </div>
              ) : (
                pcaEval.result && (
                  <>
                    {/* KPI Summary Cards */}
                    <div
                      data-testid="pca-kpi-grid"
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          累计解释方差 (PC1..PC{pcaEval.result.numComponents})
                        </span>
                        <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                          {formatNum(
                            pcaEval.result.cumulativeVariancePercent[
                              pcaEval.result.numComponents - 1
                            ],
                            2,
                          )}
                          %
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          PC1: {formatNum(pcaEval.result.explainedVariancePercent[0], 2)}%
                          {pcaEval.result.numComponents >= 2
                            ? ` · PC2: ${formatNum(pcaEval.result.explainedVariancePercent[1], 2)}%`
                            : ""}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          Hotelling T² 临界阈值 (α = {pcaEval.result.alpha})
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          {formatNum(pcaEval.result.hotellingT2AlphaThreshold, 3)}
                        </strong>
                        <span
                          style={{
                            fontSize: 11.5,
                            color:
                              pcaEval.result.hotellingT2OutlierIndices.length > 0
                                ? "#dc2626"
                                : "#059669",
                            fontWeight: 600,
                          }}
                        >
                          检出 T² 离群样本：{pcaEval.result.hotellingT2OutlierIndices.length} /{" "}
                          {pcaEval.result.nSamples}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          Jackson-Mudholkar Q (SPE) 阈值
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          {formatNum(pcaEval.result.qResidualAlphaThreshold, 4)}
                        </strong>
                        <span
                          style={{
                            fontSize: 11.5,
                            color:
                              pcaEval.result.qResidualOutlierIndices.length > 0
                                ? "#d97706"
                                : "#059669",
                            fontWeight: 600,
                          }}
                        >
                          检出 Q 残差异常：{pcaEval.result.qResidualOutlierIndices.length} /{" "}
                          {pcaEval.result.nSamples}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          Jacobi 精确特征求解器状态
                        </span>
                        <strong style={{ fontSize: 18, color: "#059669" }}>
                          {pcaEval.result.jacobiConverged ? "已收敛" : "达到迭代上限"} (
                          {pcaEval.result.jacobiSweeps} sweeps)
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          矩阵 {pcaEval.result.nSamples}×{pcaEval.result.nVariables} · 有效秩 r ={" "}
                          {pcaEval.result.effectiveRank}
                        </span>
                      </div>
                    </div>

                    {/* Projected Blind Sample Banner */}
                    {pcaEval.projected && (
                      <div
                        data-testid="pca-projected-banner"
                        style={{
                          padding: "9px 12px",
                          borderRadius: 10,
                          border:
                            pcaEval.projected.isHotellingOutlier ||
                            pcaEval.projected.isQResidualOutlier
                              ? "1px solid rgba(220, 38, 38, 0.35)"
                              : "1px solid rgba(5, 150, 105, 0.3)",
                          background:
                            pcaEval.projected.isHotellingOutlier ||
                            pcaEval.projected.isQResidualOutlier
                              ? "rgba(254, 242, 242, 0.88)"
                              : "rgba(236, 253, 245, 0.88)",
                          fontSize: 12.5,
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span>
                          盲样投影 <strong>{pcaEval.projected.label}</strong>：得分 [
                          {pcaEval.projected.scores.map((s) => formatNum(s, 3)).join(", ")}] ·{" "}
                          Hotelling T² = <strong>{formatNum(pcaEval.projected.hotellingT2, 3)}</strong>{" "}
                          · Q (SPE) = <strong>{formatNum(pcaEval.projected.qResidualSpe, 4)}</strong>
                        </span>
                        <strong
                          style={{
                            color:
                              pcaEval.projected.isHotellingOutlier ||
                              pcaEval.projected.isQResidualOutlier
                                ? "#b91c1c"
                                : "#047857",
                          }}
                        >
                          {pcaEval.projected.isHotellingOutlier ||
                          pcaEval.projected.isQResidualOutlier
                            ? "警告：超出置信域（疑似掺假/批次失控）"
                            : "合格：落入模型正常置信域内"}
                        </strong>
                      </div>
                    )}
                    {pcaEval.probeError && (
                      <div style={{ fontSize: 12, color: "#b45309" }}>
                        盲样投影提示：{pcaEval.probeError}
                      </div>
                    )}

                    {/* Biplot SVG + Hotelling T2 vs Q Influence SVG (Strictly via <img>) */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                        gap: 12,
                      }}
                    >
                      {pcaEval.biplotSvg && (
                        <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                          <img
                            data-testid="pca-biplot-img"
                            alt="PCA Scores and Loadings Biplot with 95% Hotelling Confidence Ellipse"
                            src={toSvgDataUri(pcaEval.biplotSvg)}
                            style={{ width: "100%", height: "auto", borderRadius: 8 }}
                          />
                        </div>
                      )}
                      {pcaEval.influenceSvg && (
                        <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                          <img
                            data-testid="pca-influence-img"
                            alt="Hotelling T2 vs Q-Residual Outlier Influence Plot"
                            src={toSvgDataUri(pcaEval.influenceSvg)}
                            style={{ width: "100%", height: "auto", borderRadius: 8 }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Component Loadings & Sample Diagnostics Tables */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                        gap: 12,
                      }}
                    >
                      <div style={TABLE_WRAP_STYLE}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr>
                              <th style={TH_STYLE}>主成分</th>
                              <th style={TH_STYLE}>特征值 λ_k</th>
                              <th style={TH_STYLE}>奇异值 σ_k</th>
                              <th style={TH_STYLE}>解释方差 %</th>
                              <th style={TH_STYLE}>累计 %</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pcaEval.result.components.map((comp) => (
                              <tr key={comp.component}>
                                <td style={{ ...TD_STYLE, fontWeight: 650 }}>PC{comp.component}</td>
                                <td style={TD_STYLE}>{formatNum(comp.eigenvalue, 4)}</td>
                                <td style={TD_STYLE}>{formatNum(comp.singularValue, 4)}</td>
                                <td style={TD_STYLE}>{formatNum(comp.explainedVariancePercent, 2)}%</td>
                                <td style={{ ...TD_STYLE, fontWeight: 600, color: "#1d4ed8" }}>
                                  {formatNum(comp.cumulativeVariancePercent, 2)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div style={TABLE_WRAP_STYLE}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr>
                              <th style={TH_STYLE}>样本</th>
                              <th style={TH_STYLE}>分组</th>
                              <th style={TH_STYLE}>PC1</th>
                              {pcaEval.result.numComponents >= 2 && <th style={TH_STYLE}>PC2</th>}
                              <th style={TH_STYLE}>Hotelling T²</th>
                              <th style={TH_STYLE}>Q (SPE)</th>
                              <th style={TH_STYLE}>诊断判定</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pcaEval.result.sampleDiagnostics.map((diag) => {
                              const status =
                                diag.isHotellingOutlier && diag.isQResidualOutlier
                                  ? "T² + Q 双重异常"
                                  : diag.isHotellingOutlier
                                    ? "T² 高杠杆异常"
                                    : diag.isQResidualOutlier
                                      ? "Q 残差异常"
                                      : "正常";
                              const isOut = diag.isHotellingOutlier || diag.isQResidualOutlier;
                              return (
                                <tr key={diag.sampleIndex}>
                                  <td style={{ ...TD_STYLE, fontWeight: 600 }}>{diag.label}</td>
                                  <td style={TD_STYLE}>{diag.group ?? "—"}</td>
                                  <td style={TD_STYLE}>{formatNum(diag.scores[0], 3)}</td>
                                  {pcaEval.result!.numComponents >= 2 && (
                                    <td style={TD_STYLE}>{formatNum(diag.scores[1], 3)}</td>
                                  )}
                                  <td style={TD_STYLE}>{formatNum(diag.hotellingT2, 3)}</td>
                                  <td style={TD_STYLE}>{formatNum(diag.qResidualSpe, 4)}</td>
                                  <td
                                    style={{
                                      ...TD_STYLE,
                                      fontWeight: 650,
                                      color: isOut ? "#dc2626" : "#059669",
                                    }}
                                  >
                                    {status}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: PLS-1 NIPALS + LOOCV A_OPT + VIP >= 1.0
              ================================================================ */}
          {activeTab === "pls1" && (
            <div
              data-testid="chemometrics-pane-pls1"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SECTION_BOX_STYLE,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>
                  一键定量光谱与描述符回归预设：
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {PLS1_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`pls1-preset-${preset.id}`}
                      onClick={() => {
                        setPlsMatrixText(preset.tsv);
                        setPlsPreprocessing(preset.preprocessing);
                        setPlsMaxComponents(preset.maxComponents);
                        setPlsVipThreshold(preset.vipThreshold);
                        setPlsSelectedCompMode("auto");
                        setPlsResponsePos("last");
                        setPlsPredictText(preset.defaultPredictRow);
                      }}
                      style={PRESET_BTN_STYLE}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    PLS-1 标定矩阵 CSV / TSV 粘贴 (预测变量 X 与目标响应列 y)
                  </div>
                  <textarea
                    aria-label="PLS-1 标定数据矩阵"
                    data-testid="pls1-matrix-textarea"
                    value={plsMatrixText}
                    onChange={(e) => setPlsMatrixText(e.target.value)}
                    style={TEXTAREA_STYLE}
                  />
                  <div style={{ fontSize: 11.5, color: "#64748b" }}>
                    严格折内隔离预处理留一法交叉验证 (Zero-Leakage LOOCV)，自动优选最小化 RMSECV 的潜变量维数 A_opt。
                  </div>
                </div>

                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    Wold / Martens-Naes NIPALS 与 VIP 筛选参数
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>响应变量 y 所在列</span>
                      <select
                        value={plsResponsePos}
                        onChange={(e) => setPlsResponsePos(e.target.value as "last" | "first")}
                        style={INPUT_STYLE}
                      >
                        <option value="last">最后一列数值列为 y</option>
                        <option value="first">第一列数值列为 y</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>X 预处理方式</span>
                      <select
                        value={plsPreprocessing}
                        onChange={(e) =>
                          setPlsPreprocessing(e.target.value as Pls1PreprocessingMode)
                        }
                        style={INPUT_STYLE}
                      >
                        <option value="autoscale">Autoscale (1 / SD)</option>
                        <option value="mean-center">Mean-Center (光谱标准)</option>
                        <option value="pareto">Pareto (1 / √SD)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>评估最大潜变量 A_max</span>
                      <input
                        type="number"
                        min={1}
                        max={15}
                        value={plsMaxComponents}
                        onChange={(e) =>
                          setPlsMaxComponents(Math.max(1, Number(e.target.value) || 1))
                        }
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>当前激活潜变量数</span>
                      <select
                        value={plsSelectedCompMode}
                        onChange={(e) => setPlsSelectedCompMode(e.target.value)}
                        style={INPUT_STYLE}
                      >
                        <option value="auto">自动采用 LOOCV A_opt</option>
                        {Array.from(
                          { length: plsEval.result?.maxComponentsEvaluated ?? plsMaxComponents },
                          (_, i) => i + 1,
                        ).map((a) => (
                          <option key={a} value={String(a)}>
                            手动固定 LV = {a}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>VIP 特征筛选阈值</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        value={plsVipThreshold}
                        onChange={(e) =>
                          setPlsVipThreshold(Math.max(0, Number(e.target.value) || 0))
                        }
                        style={INPUT_STYLE}
                      />
                    </label>
                  </div>

                  <div
                    style={{
                      paddingTop: 8,
                      borderTop: "1px dashed rgba(148, 163, 184, 0.45)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 650, color: "#1e293b" }}>
                      未知样本定量预测 (y_hat = b0 + x^T b)：
                    </span>
                    <input
                      type="text"
                      aria-label="PLS-1 预测样本向量"
                      value={plsPredictText}
                      onChange={(e) => setPlsPredictText(e.target.value)}
                      placeholder="输入 p 维预测特征 X_new"
                      style={INPUT_STYLE}
                    />
                    {plsEval.predictedY !== null && plsEval.parsed && (
                      <div style={{ fontSize: 12.5, color: "#1d4ed8", fontWeight: 650 }}>
                        预测 {plsEval.parsed.responseName} = {formatNum(plsEval.predictedY, 4)} (LV ={" "}
                        {plsEval.result?.activeComponents})
                      </div>
                    )}
                    {plsEval.predictError && (
                      <div style={{ fontSize: 12, color: "#b45309" }}>{plsEval.predictError}</div>
                    )}
                  </div>
                </div>
              </div>

              {plsEval.error ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "rgba(254, 242, 242, 0.9)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  PLS-1 校验提示：{plsEval.error}
                </div>
              ) : (
                plsEval.result && (
                  <>
                    {/* KPI Summary Cards */}
                    <div
                      data-testid="pls1-kpi-grid"
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          LOOCV 最优潜变量秩 A_opt
                        </span>
                        <strong style={{ fontSize: 18, color: "#059669" }}>
                          A_opt = {plsEval.result.optimalComponents} (当前 LV ={" "}
                          {plsEval.result.activeComponents})
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          评估范围 1..{plsEval.result.maxComponentsEvaluated} · 样本 n ={" "}
                          {plsEval.result.nSamples}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          交叉验证预测力 Q² / 拟合 R²_Y
                        </span>
                        <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                          Q² = {formatNum(plsEval.result.q2, 4)}
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          R²_Y = {formatNum(plsEval.result.r2Y, 4)} · R²_X ={" "}
                          {formatNum(plsEval.result.r2X, 4)}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          RMSECV / RMSEC 预测误差
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          {formatNum(plsEval.result.rmsecv, 4)}
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          RMSEC = {formatNum(plsEval.result.rmsec, 4)} · PRESS ={" "}
                          {formatNum(plsEval.result.press, 4)}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          VIP ≥ {formatNum(plsEval.result.vipThreshold, 2)} 入选关键特征
                        </span>
                        <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                          {plsEval.reducedFeatureCount} / {plsEval.result.nVariables} 项
                        </strong>
                        <span
                          style={{
                            fontSize: 11.5,
                            color: "#475569",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {plsEval.result.selectedVariableNames.join(", ") || "无达标特征"}
                        </span>
                      </div>
                    </div>

                    {/* PLS-1 SVG Diagnostics via <img> */}
                    {plsEval.diagSvg && (
                      <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                        <img
                          data-testid="pls1-diagnostics-img"
                          alt="PLS-1 LOOCV RMSECV Curve and Ranked VIP Feature Selection Bar Chart"
                          src={toSvgDataUri(plsEval.diagSvg)}
                          style={{ width: "100%", maxWidth: 780, height: "auto", borderRadius: 8 }}
                        />
                      </div>
                    )}

                    {/* Component History + VIP Ranking Tables */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                        gap: 12,
                      }}
                    >
                      <div style={TABLE_WRAP_STYLE}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr>
                              <th style={TH_STYLE}>潜变量 a</th>
                              <th style={TH_STYLE}>R²_X</th>
                              <th style={TH_STYLE}>R²_Y</th>
                              <th style={TH_STYLE}>LOOCV Q²</th>
                              <th style={TH_STYLE}>RMSEC</th>
                              <th style={TH_STYLE}>RMSECV</th>
                            </tr>
                          </thead>
                          <tbody>
                            {plsEval.result.componentHistory.map((h) => {
                              const isOpt = h.components === plsEval.result!.optimalComponents;
                              return (
                                <tr
                                  key={h.components}
                                  style={{
                                    background: isOpt ? "rgba(236, 253, 245, 0.85)" : undefined,
                                  }}
                                >
                                  <td style={{ ...TD_STYLE, fontWeight: 650 }}>
                                    LV {h.components} {isOpt ? "(A_opt)" : ""}
                                  </td>
                                  <td style={TD_STYLE}>{formatNum(h.r2X, 4)}</td>
                                  <td style={TD_STYLE}>{formatNum(h.r2Y, 4)}</td>
                                  <td style={{ ...TD_STYLE, fontWeight: 600, color: "#1d4ed8" }}>
                                    {formatNum(h.q2, 4)}
                                  </td>
                                  <td style={TD_STYLE}>{formatNum(h.rmsec, 4)}</td>
                                  <td
                                    style={{
                                      ...TD_STYLE,
                                      fontWeight: isOpt ? 700 : 400,
                                      color: isOpt ? "#047857" : "#1e293b",
                                    }}
                                  >
                                    {formatNum(h.rmsecv, 4)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      <div style={TABLE_WRAP_STYLE}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr>
                              <th style={TH_STYLE}>特征名称 (b0={formatNum(plsEval.result.intercept, 3)})</th>
                              <th style={TH_STYLE}>VIP 得分</th>
                              <th style={TH_STYLE}>筛选状态</th>
                              <th style={TH_STYLE}>物理回归系数 b_j</th>
                              <th style={TH_STYLE}>标准化系数</th>
                            </tr>
                          </thead>
                          <tbody>
                            {plsEval.result.vipRanking.map((item) => (
                              <tr key={item.index}>
                                <td style={{ ...TD_STYLE, fontWeight: 600 }}>{item.name}</td>
                                <td style={{ ...TD_STYLE, fontWeight: 650 }}>
                                  {formatNum(item.vip, 3)}
                                </td>
                                <td
                                  style={{
                                    ...TD_STYLE,
                                    fontWeight: 650,
                                    color: item.selected ? "#1d4ed8" : "#64748b",
                                  }}
                                >
                                  {item.selected ? "入选 (VIP ≥ 阈值)" : "剔除"}
                                </td>
                                <td style={TD_STYLE}>{formatNum(item.coefficient, 4)}</td>
                                <td style={TD_STYLE}>{formatNum(item.scaledCoefficient, 4)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: CORRELATION MATRIX, BH-FDR q-VALUES & VIF PRUNER
              ================================================================ */}
          {activeTab === "correlation" && (
            <div
              data-testid="chemometrics-pane-correlation"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SECTION_BOX_STYLE,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>
                  一键共线性与相关性检验预设：
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {CORRELATION_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`corr-preset-${preset.id}`}
                      onClick={() => {
                        setCorrMatrixText(preset.tsv);
                        setCorrMethod(preset.method);
                        setCorrVifThreshold(preset.vifThreshold);
                        setCorrProtectedText(preset.protectedNames);
                        setCorrMaxPairwiseR("");
                      }}
                      style={PRESET_BTN_STYLE}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    多描述符矩阵 CSV / TSV 粘贴 (样本行 × 描述符列)
                  </div>
                  <textarea
                    aria-label="相关性与 VIF 描述符矩阵"
                    data-testid="corr-matrix-textarea"
                    value={corrMatrixText}
                    onChange={(e) => setCorrMatrixText(e.target.value)}
                    style={TEXTAREA_STYLE}
                  />
                </div>

                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    相关系数度量、Benjamini-Hochberg FDR 与贪心 VIF 剪枝器
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(138px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>相关系数方法</span>
                      <select
                        aria-label="相关系数方法"
                        value={corrMethod}
                        onChange={(e) => setCorrMethod(e.target.value as CorrelationMethod)}
                        style={INPUT_STYLE}
                      >
                        <option value="pearson">Pearson 积矩相关 r</option>
                        <option value="spearman">Spearman 秩相关 ρ</option>
                        <option value="kendall">Kendall 秩相关 τ-b</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>假设检验备择方向</span>
                      <select
                        value={corrAlternative}
                        onChange={(e) =>
                          setCorrAlternative(e.target.value as AlternativeHypothesis)
                        }
                        style={INPUT_STYLE}
                      >
                        <option value="two-sided">双侧检验 (Two-Sided)</option>
                        <option value="greater">单侧正相关 (Greater)</option>
                        <option value="less">单侧负相关 (Less)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>BH-FDR 显著性阈值 α</span>
                      <input
                        type="number"
                        step={0.01}
                        min={0.001}
                        max={0.5}
                        value={corrFdrAlpha}
                        onChange={(e) =>
                          setCorrFdrAlpha(Math.min(0.99, Math.max(0.0001, Number(e.target.value) || 0.05)))
                        }
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>VIF 共线性剪枝上限</span>
                      <input
                        type="number"
                        step={0.5}
                        min={1}
                        value={corrVifThreshold}
                        onChange={(e) =>
                          setCorrVifThreshold(Math.max(1, Number(e.target.value) || 5))
                        }
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>可选成对 |r| 二次上限</span>
                      <input
                        type="text"
                        value={corrMaxPairwiseR}
                        onChange={(e) => setCorrMaxPairwiseR(e.target.value)}
                        placeholder="留空或如 0.85"
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>保护免剪枝描述符</span>
                      <input
                        type="text"
                        value={corrProtectedText}
                        onChange={(e) => setCorrProtectedText(e.target.value)}
                        placeholder="逗号分隔列名"
                        style={INPUT_STYLE}
                      />
                    </label>
                  </div>

                  {corrMethod === "kendall" && (
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={corrContinuity}
                        onChange={(e) => setCorrContinuity(e.target.checked)}
                      />
                      <span>启用 Kendall τ-b 正态近似连续性修正 (±1 Continuity Correction)</span>
                    </label>
                  )}
                </div>
              </div>

              {corrEval.error ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "rgba(254, 242, 242, 0.9)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  相关性与 VIF 校验提示：{corrEval.error}
                </div>
              ) : (
                corrEval.result && (
                  <>
                    {/* KPI Summary Cards */}
                    <div
                      data-testid="corr-kpi-grid"
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          最大方差膨胀因子 VIF 降幅
                        </span>
                        <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                          {formatNum(corrEval.result.vif.maxVif, 2)} →{" "}
                          {formatNum(corrEval.result.pruning.finalVif.maxVif, 2)}
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          剪枝阈值 VIF ≤ {corrEval.result.pruning.vifThreshold}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          剪枝后保留低共线性子集
                        </span>
                        <strong style={{ fontSize: 18, color: "#059669" }}>
                          {corrEval.result.pruning.retainedNames.length} /{" "}
                          {corrEval.result.correlation.nDescriptors} 项保留
                        </strong>
                        <span
                          style={{
                            fontSize: 11.5,
                            color: "#475569",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {corrEval.result.pruning.retainedNames.join(", ")}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          BH-FDR 显著相关对 (q ≤ {corrEval.result.correlation.fdrAlpha})
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          {corrEval.fdrSigCount} / {corrEval.result.correlation.pairs.length} 对
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          度量：{corrEval.result.correlation.method.toUpperCase()}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          相关矩阵条件数 κ(R) 与行列式
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          κ = {formatNum(corrEval.result.vif.conditionNumber, 2)}
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          det(R) = {formatNum(corrEval.result.vif.determinant, 4)} ·{" "}
                          {corrEval.result.vif.isSingular ? "奇异矩阵 (R⁺)" : "正定可逆 (R⁻¹)"}
                        </span>
                      </div>
                    </div>

                    {/* Heatmap SVG + VIF Table */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                        gap: 12,
                      }}
                    >
                      {corrEval.heatmapSvg && (
                        <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                          <img
                            data-testid="corr-heatmap-img"
                            alt="Correlation Matrix Heatmap with Benjamini-Hochberg FDR Markers"
                            src={toSvgDataUri(corrEval.heatmapSvg)}
                            style={{ maxWidth: "100%", height: "auto", borderRadius: 8 }}
                          />
                        </div>
                      )}

                      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <div style={TABLE_WRAP_STYLE}>
                          <table style={{ width: "100%", borderCollapse: "collapse" }}>
                            <thead>
                              <tr>
                                <th style={TH_STYLE}>描述符</th>
                                <th style={TH_STYLE}>初始 VIF_j</th>
                                <th style={TH_STYLE}>容忍度 (1-R_j²)</th>
                                <th style={TH_STYLE}>共线等级</th>
                                <th style={TH_STYLE}>剪枝后 VIF</th>
                              </tr>
                            </thead>
                            <tbody>
                              {corrEval.result.vif.entries.map((entry) => {
                                const retainedPos = corrEval.result!.pruning.retainedIndices.indexOf(
                                  entry.index,
                                );
                                const postVif =
                                  retainedPos >= 0
                                    ? corrEval.result!.pruning.finalVif.vifs[retainedPos]
                                    : null;
                                const sevColor =
                                  entry.severity === "high"
                                    ? "#dc2626"
                                    : entry.severity === "moderate"
                                      ? "#d97706"
                                      : "#059669";
                                return (
                                  <tr key={entry.index}>
                                    <td style={{ ...TD_STYLE, fontWeight: 600 }}>{entry.name}</td>
                                    <td style={TD_STYLE}>{formatNum(entry.vif, 2)}</td>
                                    <td style={TD_STYLE}>{formatNum(entry.tolerance, 3)}</td>
                                    <td style={{ ...TD_STYLE, color: sevColor, fontWeight: 650 }}>
                                      {entry.severity.toUpperCase()}
                                    </td>
                                    <td
                                      style={{
                                        ...TD_STYLE,
                                        fontWeight: 650,
                                        color: postVif !== null ? "#059669" : "#94a3b8",
                                      }}
                                    >
                                      {postVif !== null ? `保留 (${formatNum(postVif, 2)})` : "已剔除"}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {corrEval.result.pruning.removedDescriptors.length > 0 && (
                          <div
                            style={{
                              ...SECTION_BOX_STYLE,
                              fontSize: 12,
                              color: "#334155",
                              lineHeight: 1.55,
                            }}
                          >
                            <strong>逐步贪心剪枝轨迹：</strong>{" "}
                            {corrEval.result.pruning.removedDescriptors
                              .map(
                                (step) =>
                                  `Step ${step.step}: 剔除 ${step.removedName} (VIF=${formatNum(step.vifAtRemoval, 2)} → 剩余最大 VIF=${formatNum(step.maxRemainingVif, 2)})`,
                              )
                              .join(" ； ")}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Off-Diagonal Pairwise BH-FDR Table */}
                    <div style={TABLE_WRAP_STYLE}>
                      <table style={{ width: "100%", borderCollapse: "collapse" }}>
                        <thead>
                          <tr>
                            <th style={TH_STYLE}>变量对 (A × B)</th>
                            <th style={TH_STYLE}>相关系数</th>
                            <th style={TH_STYLE}>检验统计量</th>
                            <th style={TH_STYLE}>原始 p 值</th>
                            <th style={TH_STYLE}>BH-FDR q 值</th>
                            <th style={TH_STYLE}>FDR 显著性</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...corrEval.result.correlation.pairs]
                            .sort((a, b) => a.qValue - b.qValue || Math.abs(b.correlation) - Math.abs(a.correlation))
                            .slice(0, 15)
                            .map((pair) => (
                              <tr key={`${pair.i}-${pair.j}`}>
                                <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                                  {pair.descriptorA} × {pair.descriptorB}
                                </td>
                                <td style={{ ...TD_STYLE, fontWeight: 650 }}>
                                  {formatNum(pair.correlation, 4)}
                                </td>
                                <td style={TD_STYLE}>
                                  {pair.statisticType} = {formatNum(pair.testStatistic, 3)}
                                </td>
                                <td style={TD_STYLE}>{formatPValue(pair.pValue)}</td>
                                <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                                  {formatPValue(pair.qValue)}
                                </td>
                                <td
                                  style={{
                                    ...TD_STYLE,
                                    fontWeight: 650,
                                    color: pair.significantFdr ? "#1d4ed8" : "#64748b",
                                  }}
                                >
                                  {pair.significantFdr ? "显著 (q ≤ α)" : "不显著"}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: SAVITZKY-GOLAY GRAM SMOOTHING & 1ST..4TH DERIVATIVES
              ================================================================ */}
          {activeTab === "savgol" && (
            <div
              data-testid="chemometrics-pane-savgol"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SECTION_BOX_STYLE,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "#1e293b" }}>
                  一键多光谱矩阵平滑与高阶导数预设：
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {SAVGOL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`savgol-preset-${preset.id}`}
                      onClick={() => {
                        setSgMatrixText(preset.tsv);
                        setSgOrientation(preset.orientation);
                        setSgWindowSize(preset.windowSize);
                        setSgPolyOrder(preset.polyOrder);
                        setSgDerivativeOrder(preset.derivativeOrder);
                        setSgCustomDx("");
                        setSgActiveSpecIdx(0);
                      }}
                      style={PRESET_BTN_STYLE}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    多光谱矩阵 TSV / CSV 粘贴 (支持纵向波长列矩阵或横向样本行矩阵)
                  </div>
                  <textarea
                    aria-label="Savitzky-Golay 光谱矩阵"
                    data-testid="savgol-matrix-textarea"
                    value={sgMatrixText}
                    onChange={(e) => setSgMatrixText(e.target.value)}
                    style={TEXTAREA_STYLE}
                  />
                </div>

                <div style={{ ...SECTION_BOX_STYLE, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#0f172a" }}>
                    Gorry 离散正交 Gram 多项式与不对称边界卷积核配置
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(138px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <label style={LABEL_STYLE}>
                      <span>矩阵排布方向</span>
                      <select
                        value={sgOrientation}
                        onChange={(e) => {
                          setSgOrientation(e.target.value as SpectralMatrixOrientation);
                          setSgActiveSpecIdx(0);
                        }}
                        style={INPUT_STYLE}
                      >
                        <option value="columns-are-spectra">首列波长 X · 其余列为光谱</option>
                        <option value="rows-are-spectra">首行波长表头 · 每行为样本光谱</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>奇数窗口长度 W (5..51)</span>
                      <select
                        aria-label="SG 窗口长度"
                        value={String(sgWindowSize)}
                        onChange={(e) => setSgWindowSize(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        {ODD_WINDOW_OPTIONS.map((w) => (
                          <option key={w} value={String(w)}>
                            W = {w} (半窗 m = {(w - 1) / 2})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>多项式阶数 p (2..6)</span>
                      <select
                        aria-label="SG 多项式阶数"
                        value={String(sgPolyOrder)}
                        onChange={(e) => setSgPolyOrder(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        {[2, 3, 4, 5, 6].map((deg) => (
                          <option key={deg} value={String(deg)}>
                            p = {deg} 阶多项式
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>输出导数阶数 d (0..4)</span>
                      <select
                        aria-label="SG 导数阶数"
                        value={String(sgDerivativeOrder)}
                        onChange={(e) =>
                          setSgDerivativeOrder(Number(e.target.value) as SavitzkyGolayDerivativeOrder)
                        }
                        style={INPUT_STYLE}
                      >
                        <option value="0">d = 0 (去噪平滑)</option>
                        <option value="1">d = 1 (一阶导数谱)</option>
                        <option value="2">d = 2 (二阶导数去基线/分辨)</option>
                        <option value="3">d = 3 (三阶导数谱, 需 p≥3)</option>
                        <option value="4">d = 4 (四阶导数锐化峰, 需 p≥4)</option>
                      </select>
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>网格步长 dx (留空自动推断)</span>
                      <input
                        type="text"
                        value={sgCustomDx}
                        onChange={(e) => setSgCustomDx(e.target.value)}
                        placeholder={
                          sgEval.parsed ? `自动: ${sgEval.parsed.inferredDx}` : "例如 2.0"
                        }
                        style={INPUT_STYLE}
                      />
                    </label>

                    <label style={LABEL_STYLE}>
                      <span>当前曲线检视光谱</span>
                      <select
                        value={String(sgActiveSpecIdx)}
                        onChange={(e) => setSgActiveSpecIdx(Number(e.target.value))}
                        style={INPUT_STYLE}
                      >
                        {(sgEval.parsed?.spectra ?? []).map((spec, idx) => (
                          <option key={spec.name} value={String(idx)}>
                            {spec.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              </div>

              {sgEval.error ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220, 38, 38, 0.35)",
                    background: "rgba(254, 242, 242, 0.9)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  Savitzky-Golay 校验提示：{sgEval.error}
                </div>
              ) : (
                sgEval.activeFilter &&
                sgEval.multiDeriv &&
                sgEval.stencilTable &&
                sgEval.parsed && (
                  <>
                    {/* KPI Cards */}
                    <div
                      data-testid="savgol-kpi-grid"
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          白噪声功率增益 / 信噪比改善
                        </span>
                        <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                          {formatNum(sgEval.activeFilter.interiorSnrGainDb, 2)} dB
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          噪声标准差因子 √Σw² ={" "}
                          {formatNum(sgEval.activeFilter.interiorNoiseStdFactor, 4)}
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          平滑 RMS 残差 &amp; 边界保真
                        </span>
                        <strong style={{ fontSize: 18, color: "#059669" }}>
                          {sgEval.activeFilter.smoothingResidualRms !== null
                            ? formatNum(sgEval.activeFilter.smoothingResidualRms, 5)
                            : `d = ${sgEval.effectiveDeriv} 阶导数`}
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          首尾各 {sgEval.stencilTable.halfWindow} 点精确非对称边界核 (零填充失真)
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          Gram vs Vandermonde 核吻合度
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          Δ_max = {formatNum(sgEval.maxGramVandermondeDiff, 3)}
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          缩放因子 d!/dx^d = {formatNum(sgEval.stencilTable.scaleFactor, 4)} (dx ={" "}
                          {sgEval.effectiveDx})
                        </span>
                      </div>

                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11.5, color: "#64748b", fontWeight: 600 }}>
                          矩阵批量滤波吞吐规模
                        </span>
                        <strong style={{ fontSize: 18, color: "#0f172a" }}>
                          {sgEval.batchFilteredMatrix.length} 条光谱 × {sgEval.parsed.gridX.length} 点
                        </strong>
                        <span style={{ fontSize: 11.5, color: "#475569" }}>
                          同步输出 d = 0..{Math.min(4, sgEval.effectivePoly)} 阶全导数谱
                        </span>
                      </div>
                    </div>

                    {/* SG Overlay Plot via <img> */}
                    {sgEval.plotSvg && (
                      <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                        <img
                          data-testid="savgol-plot-img"
                          alt="Savitzky-Golay Smoothed Spectrum and Higher-Order Derivative Curve"
                          src={toSvgDataUri(sgEval.plotSvg)}
                          style={{ width: "100%", maxWidth: 760, height: "auto", borderRadius: 8 }}
                        />
                      </div>
                    )}

                    {/* Center Stencil Table + Batch Filtered TSV Matrix Output */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                        gap: 12,
                      }}
                    >
                      <div style={TABLE_WRAP_STYLE}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr>
                              <th style={TH_STYLE}>网格点 X ({sgEval.activeSpecName})</th>
                              <th style={TH_STYLE}>Raw</th>
                              <th style={TH_STYLE}>d=0 平滑</th>
                              <th style={TH_STYLE}>d=1 一阶</th>
                              <th style={TH_STYLE}>d=2 二阶</th>
                              {sgEval.multiDeriv.thirdDerivative && <th style={TH_STYLE}>d=3 三阶</th>}
                              {sgEval.multiDeriv.fourthDerivative && <th style={TH_STYLE}>d=4 四阶</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {sgEval.parsed.gridX.slice(0, 12).map((gx, idx) => (
                              <tr key={idx}>
                                <td style={{ ...TD_STYLE, fontWeight: 600 }}>{formatNum(gx, 2)}</td>
                                <td style={TD_STYLE}>
                                  {formatNum(
                                    sgEval.parsed!.spectra[
                                      Math.min(sgActiveSpecIdx, sgEval.parsed!.spectra.length - 1)
                                    ]!.values[idx],
                                    5,
                                  )}
                                </td>
                                <td style={{ ...TD_STYLE, color: "#1d4ed8", fontWeight: 600 }}>
                                  {formatNum(sgEval.multiDeriv!.smoothed[idx], 5)}
                                </td>
                                <td style={TD_STYLE}>
                                  {formatNum(sgEval.multiDeriv!.firstDerivative[idx], 5)}
                                </td>
                                <td style={TD_STYLE}>
                                  {formatNum(sgEval.multiDeriv!.secondDerivative[idx], 5)}
                                </td>
                                {sgEval.multiDeriv!.thirdDerivative && (
                                  <td style={TD_STYLE}>
                                    {formatNum(sgEval.multiDeriv!.thirdDerivative[idx], 5)}
                                  </td>
                                )}
                                {sgEval.multiDeriv!.fourthDerivative && (
                                  <td style={TD_STYLE}>
                                    {formatNum(sgEval.multiDeriv!.fourthDerivative[idx], 5)}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div
                        style={{
                          ...SECTION_BOX_STYLE,
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 650, color: "#1e293b" }}>
                          批量滤波后 TSV 光谱矩阵结果 (d = {sgEval.effectiveDeriv}, 共{" "}
                          {sgEval.batchFilteredMatrix.length} 条光谱，可直接复制导出)：
                        </div>
                        <textarea
                          readOnly
                          aria-label="Savitzky-Golay 批量输出矩阵"
                          data-testid="savgol-output-tsv"
                          value={sgEval.filteredTsvPreview}
                          style={{ ...TEXTAREA_STYLE, minHeight: 170, background: "#f8fafc" }}
                        />
                      </div>
                    </div>
                  </>
                )
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default ChemometricsMultivariatePanel;
