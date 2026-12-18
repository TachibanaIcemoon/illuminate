import { useMemo, useState, type CSSProperties } from "react";
import {
  auditAnalyticalReplicates,
  type ConcentrationUnit,
  type DixonRatioVariant,
  type HorwitzModel,
  type PrecisionContext,
  type ReplicateAuditReport,
} from "../../shared/scientific-engines/chemometrics/grubbsDixonOutlierHorwitz";
import {
  analyzeAnovaTukeyWelch,
  type AnovaGroupInput,
  type AnovaPostHocReport,
  type PairwiseComparisonResult,
} from "../../shared/scientific-engines/chemometrics/anovaTukeyWelch";
import {
  CALIBRATION_WEIGHTING_SCHEMES,
  evaluateCalibrationSuite,
  type CalibrationPoint,
  type CalibrationSuiteResult,
  type CalibrationWeightingScheme,
} from "../../shared/scientific-engines/chemometrics/weightedCalibrationLackOfFit";
import {
  compareAnalyticalMethods,
  type BlandAltmanDifferenceDirection,
  type JackknifeDegreesOfFreedomMode,
  type MethodComparisonResult,
} from "../../shared/scientific-engines/chemometrics/demingBlandAltmanMethodComp";
import {
  propagateIsoGumUncertainty,
  type FiniteDifferenceMethod,
  type GumUncertaintyComponent,
  type IsoGumPropagationResult,
  type UncertaintyDistribution,
} from "../../shared/scientific-engines/chemometrics/isoGumUncertaintyPropagator";
import {
  analyzeShewhartEwmaQcChart,
  DEFAULT_WESTERN_ELECTRIC_RULES,
  type QcChartResult,
  type QcObservationInput,
  type QcRuleCode,
  type SdEstimatorMethod,
} from "../../shared/scientific-engines/chemometrics/shewhartEwmaQcChart";
import {
  analyzeTwoSampleBootstrapPermutation,
  seededBcaBootstrap,
  type BcaBootstrapResult,
  type PermutationAlternative,
  type PrngAlgorithm,
  type TwoSampleBootstrapPermutationReport,
} from "../../shared/scientific-engines/chemometrics/seededBootstrapPermutation";

export type AnalyticalStatisticsQcTabId =
  | "replicate-horwitz"
  | "anova-bootstrap"
  | "weighted-calibration"
  | "deming-bland-altman"
  | "gum-qc-chart";

export interface AnalyticalStatisticsQcPanelProps {
  readonly defaultExpanded?: boolean;
  readonly defaultTab?: AnalyticalStatisticsQcTabId;
  readonly title?: string;
}

// ============================================================================
// Pure Deterministic CSV / TSV Parsers & SVG Data-URI Helpers
// ============================================================================

export function encodeSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

/**
 * Parses multi-row or delimited numeric replicate text (CSV, TSV, newline, semicolon, or space separated).
 * If multi-column rows are pasted (e.g. "Run_1\t12.42"), extracts the trailing numeric column per line
 * when the first token is a non-numeric label, or all finite numbers otherwise.
 */
export function parseNumericListText(raw: string): number[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const values: number[] = [];
  for (const line of lines) {
    const tokens = line
      .split(/[\t,;]+|\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) continue;

    const nums = tokens.map((t) => Number(t));
    if (nums.every((n) => Number.isFinite(n))) {
      values.push(...nums);
    } else if (tokens.length >= 2 && Number.isFinite(nums[nums.length - 1])) {
      // Support two-column "Sample_1, 12.42" paste rows while skipping header lines
      values.push(nums[nums.length - 1]!);
    }
  }
  return values;
}

/**
 * Parses multi-group ANOVA / bootstrap replicate text in either:
 * 1) Wide row format: `Catalyst_A, 84.2, 85.1, 83.9, 84.7` (or colon/tab separated)
 * 2) Two-column long CSV/TSV format: `Group, Value` rows aggregated by group name.
 */
export function parseAnovaGroupsText(raw: string): AnovaGroupInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const wideGroups: AnovaGroupInput[] = [];
  const longMap = new Map<string, number[]>();
  let sawWideRow = false;

  for (const line of lines) {
    const colonSplit = line.includes(":") ? line.split(":") : null;
    if (colonSplit && colonSplit.length === 2) {
      const name = colonSplit[0]!.trim();
      const nums = colonSplit[1]!
        .split(/[\t,;]+|\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
        .map(Number)
        .filter((v) => Number.isFinite(v));
      if (name && nums.length >= 2) {
        wideGroups.push({ name, values: nums });
        sawWideRow = true;
        continue;
      }
    }

    const parts = line
      .split(/[\t,;]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (parts.length < 2) continue;

    const candidateName = parts[0]!;
    const tailNums = parts.slice(1).map(Number);
    if (tailNums.length >= 2 && tailNums.every((v) => Number.isFinite(v))) {
      wideGroups.push({ name: candidateName, values: tailNums });
      sawWideRow = true;
    } else if (tailNums.length === 1 && Number.isFinite(tailNums[0])) {
      const existing = longMap.get(candidateName) ?? [];
      existing.push(tailNums[0]!);
      longMap.set(candidateName, existing);
    }
  }

  if (sawWideRow && wideGroups.length >= 2) {
    return wideGroups;
  }

  const aggregated: AnovaGroupInput[] = [];
  for (const [name, vals] of longMap.entries()) {
    if (vals.length >= 2) {
      aggregated.push({ name, values: vals });
    }
  }
  return aggregated.length >= 2 ? aggregated : wideGroups;
}

/**
 * Parses `(concentration, response)` calibration standard rows from CSV/TSV text.
 * Supports 2-column `conc, response` or 3-column `label, conc, response`.
 */
export function parseCalibrationPointsText(raw: string): CalibrationPoint[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const points: CalibrationPoint[] = [];
  for (const line of lines) {
    const parts = line
      .split(/[\t,;]+|\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (parts.length < 2) continue;

    const c0 = Number(parts[0]);
    const r1 = Number(parts[1]);
    if (Number.isFinite(c0) && Number.isFinite(r1)) {
      points.push({ concentration: c0, response: r1 });
      continue;
    }
    if (parts.length >= 3) {
      const c1 = Number(parts[1]);
      const r2 = Number(parts[2]);
      if (Number.isFinite(c1) && Number.isFinite(r2)) {
        points.push({ concentration: c1, response: r2 });
      }
    }
  }
  return points;
}

/**
 * Parses unknown sample responses for calibration back-calculation.
 * Each line represents one unknown sample (either a single scalar response or replicate responses averaged together).
 */
export function parseUnknownResponsesText(
  raw: string,
): Array<number | ReadonlyArray<number>> {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const items: Array<number | ReadonlyArray<number>> = [];
  for (const line of lines) {
    const nums = line
      .split(/[\t,;]+|\s+/)
      .map((t) => Number(t.trim()))
      .filter((v) => Number.isFinite(v));
    if (nums.length === 1) {
      items.push(nums[0]!);
    } else if (nums.length > 1) {
      items.push(nums);
    }
  }
  return items;
}

export interface ParsedMethodPairs {
  readonly x: number[];
  readonly y: number[];
  readonly sampleIds: string[];
}

/**
 * Parses paired analytical method comparison rows: either `x, y` or `sampleId, x, y`.
 */
export function parseMethodComparisonText(raw: string): ParsedMethodPairs {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const x: number[] = [];
  const y: number[] = [];
  const sampleIds: string[] = [];

  for (const line of lines) {
    const parts = line
      .split(/[\t,;]+|\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (parts.length < 2) continue;

    const n0 = Number(parts[0]);
    const n1 = Number(parts[1]);
    if (parts.length === 2 && Number.isFinite(n0) && Number.isFinite(n1)) {
      sampleIds.push(`S-${x.length + 1}`);
      x.push(n0);
      y.push(n1);
      continue;
    }

    if (parts.length >= 3) {
      const candX = Number(parts[1]);
      const candY = Number(parts[2]);
      if (!Number.isFinite(n0) && Number.isFinite(candX) && Number.isFinite(candY)) {
        sampleIds.push(parts[0]!);
        x.push(candX);
        y.push(candY);
        continue;
      }
      if (Number.isFinite(n0) && Number.isFinite(n1)) {
        sampleIds.push(`S-${x.length + 1}`);
        x.push(n0);
        y.push(n1);
      }
    }
  }

  return { x, y, sampleIds };
}

export type GumModelKind = "power_product" | "linear_sensitivity";
export type GumUncertaintyInputMode = "std" | "halfWidth" | "expanded";

export interface GumComponentRowSpec {
  readonly name: string;
  readonly value: number;
  readonly uncertaintyValue: number;
  readonly inputMode: GumUncertaintyInputMode;
  readonly distribution: UncertaintyDistribution;
  readonly df: number;
  /** Exponent e_i in y = scale * prod(x_i^e_i) OR explicit sensitivity c_i in linear mode. */
  readonly coeffOrExponent: number;
  readonly unit?: string;
}

/**
 * Parses multi-row CSV/TSV ISO GUM budget lines:
 * `name, value, uncertainty, inputMode(std|halfWidth|expanded), distribution(gaussian|rectangular|triangular|u_shaped), df(Inf or number), exponentOrSensitivity, unit`
 */
export function parseGumComponentsText(raw: string): GumComponentRowSpec[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const rows: GumComponentRowSpec[] = [];
  for (const line of lines) {
    const parts = line.split(/[\t,;]+/).map((p) => p.trim());
    if (parts.length < 3) continue;
    const name = parts[0]!;
    const value = Number(parts[1]);
    const uncertaintyValue = Number(parts[2]);
    if (!name || !Number.isFinite(value) || !Number.isFinite(uncertaintyValue) || uncertaintyValue < 0) {
      continue;
    }

    const rawMode = (parts[3] ?? "std").toLowerCase();
    const inputMode: GumUncertaintyInputMode =
      rawMode === "halfwidth" || rawMode === "half_width" || rawMode === "a"
        ? "halfWidth"
        : rawMode === "expanded" || rawMode === "u95"
          ? "expanded"
          : "std";

    const rawDist = (parts[4] ?? "gaussian").toLowerCase();
    const distribution: UncertaintyDistribution =
      rawDist === "rectangular" || rawDist === "uniform"
        ? "rectangular"
        : rawDist === "triangular"
          ? "triangular"
          : rawDist === "u_shaped" || rawDist === "arcsine"
            ? "u_shaped"
            : "gaussian";

    const rawDf = (parts[5] ?? "Inf").toLowerCase();
    const parsedDf =
      rawDf === "inf" || rawDf === "infinity" || rawDf === ""
        ? Infinity
        : Number(parts[5]);
    const df = !Number.isNaN(parsedDf) && parsedDf > 0 ? parsedDf : Infinity;

    const coeffParsed = parts[6] !== undefined && parts[6] !== "" ? Number(parts[6]) : 1;
    const coeffOrExponent = Number.isFinite(coeffParsed) ? coeffParsed : 1;
    const unit = parts[7] && parts[7].length > 0 ? parts[7] : undefined;

    rows.push({
      name,
      value,
      uncertaintyValue,
      inputMode,
      distribution,
      df,
      coeffOrExponent,
      unit,
    });
  }
  return rows;
}

export function buildGumPropagationFromSpecs(
  specs: readonly GumComponentRowSpec[],
  options: {
    readonly modelKind: GumModelKind;
    readonly scaleFactor: number;
    readonly confidenceLevel: number;
    readonly finiteDifferenceMethod: FiniteDifferenceMethod;
    readonly mcTrials: number;
    readonly mcSeed: number;
  },
): IsoGumPropagationResult {
  const components: GumUncertaintyComponent[] = specs.map((spec) => {
    const base = {
      name: spec.name,
      value: spec.value,
      distribution: spec.distribution,
      df: spec.df,
      ...(spec.unit ? { unit: spec.unit } : {}),
      ...(options.modelKind === "linear_sensitivity"
        ? { sensitivityCoefficient: spec.coeffOrExponent }
        : {}),
    };

    if (spec.inputMode === "expanded") {
      return {
        ...base,
        expandedUncertainty: spec.uncertaintyValue,
        coverageFactor: 2.0,
      };
    }
    if (spec.inputMode === "halfWidth") {
      if (spec.distribution === "gaussian") {
        return {
          ...base,
          halfWidth: spec.uncertaintyValue,
          coverageFactor: 1.96,
        };
      }
      return {
        ...base,
        halfWidth: spec.uncertaintyValue,
      };
    }
    return {
      ...base,
      standardUncertainty: spec.uncertaintyValue,
    };
  });

  if (options.modelKind === "power_product") {
    const exponents = specs.map((s) => s.coeffOrExponent);
    const scale = options.scaleFactor;
    const model = (vals: ReadonlyArray<number>): number => {
      let prod = scale;
      for (let i = 0; i < vals.length; i++) {
        prod *= Math.pow(vals[i]!, exponents[i]!);
      }
      return prod;
    };

    return propagateIsoGumUncertainty({
      components,
      model,
      confidenceLevel: options.confidenceLevel,
      finiteDifferenceMethod: options.finiteDifferenceMethod,
      monteCarlo: {
        enabled: true,
        trials: options.mcTrials,
        seed: options.mcSeed,
      },
    });
  }

  return propagateIsoGumUncertainty({
    components,
    confidenceLevel: options.confidenceLevel,
    monteCarlo: {
      enabled: true,
      trials: options.mcTrials,
      seed: options.mcSeed,
    },
  });
}

/**
 * Parses QC run sequence from CSV/TSV or numeric list (`RunLabel, Value` or scalar numbers).
 */
export function parseQcObservationsText(raw: string): QcObservationInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const obs: QcObservationInput[] = [];
  for (const line of lines) {
    const parts = line
      .split(/[\t,;]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (parts.length === 0) continue;

    if (parts.length >= 2 && !Number.isFinite(Number(parts[0])) && Number.isFinite(Number(parts[1]))) {
      obs.push({
        label: parts[0]!,
        value: Number(parts[1]),
      });
      continue;
    }

    const tokens = line
      .split(/[\t,;]+|\s+/)
      .map((t) => Number(t.trim()))
      .filter((v) => Number.isFinite(v));
    for (const val of tokens) {
      obs.push({
        label: `Run ${obs.length + 1}`,
        value: val,
      });
    }
  }
  return obs;
}

function escapeSvgXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Builds a clean two-panel Calibration Curve + %RE Accuracy Gate SVG string.
 */
export function buildCalibrationDiagnosticSvg(suite: CalibrationSuiteResult): string {
  const width = 820;
  const height = 310;
  const model = suite.selectedModel;
  const pts = model.evaluatedPoints;

  const leftX0 = 64;
  const leftW = 318;
  const rightX0 = 456;
  const rightW = 326;
  const topY = 44;
  const plotH = 220;

  const xs = pts.map((p) => p.concentration);
  const ys = pts.map((p) => p.response);
  const xMinRaw = Math.min(...xs);
  const xMaxRaw = Math.max(...xs);
  const xSpan = Math.max(1e-9, xMaxRaw - xMinRaw);
  const xMin = Math.max(0, xMinRaw - 0.05 * xSpan);
  const xMax = xMaxRaw + 0.06 * xSpan;

  const yLineMin = model.intercept + model.slope * xMin;
  const yLineMax = model.intercept + model.slope * xMax;
  const yMinRaw = Math.min(...ys, yLineMin, yLineMax);
  const yMaxRaw = Math.max(...ys, yLineMin, yLineMax);
  const ySpan = Math.max(1e-9, yMaxRaw - yMinRaw);
  const yMin = yMinRaw - 0.08 * ySpan;
  const yMax = yMaxRaw + 0.08 * ySpan;

  const mapLX = (x: number) => leftX0 + ((x - xMin) / (xMax - xMin)) * leftW;
  const mapLY = (y: number) => topY + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  const maxAbsRe = Math.max(24, ...pts.map((p) => p.absPercentRelativeError ?? 0)) * 1.12;
  const mapRX = (x: number) => rightX0 + ((x - xMin) / (xMax - xMin)) * rightW;
  const mapRY = (re: number) => topY + plotH / 2 - (re / (2 * maxAbsRe)) * plotH;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Weighted Calibration and Percent Relative Error Chart">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="10" />`,
    `  <text x="${leftX0}" y="24" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">WLS Calibration Fit (w = ${escapeSvgXml(model.weighting)}, R² = ${model.rSquared.toFixed(5)})</text>`,
    `  <text x="${rightX0}" y="24" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">Back-Calculated Accuracy (%RE vs ±15% / ±20% LLOQ)</text>`,
    `  <rect x="${leftX0}" y="${topY}" width="${leftW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />`,
    `  <line x1="${mapLX(xMin).toFixed(2)}" y1="${mapLY(yLineMin).toFixed(2)}" x2="${mapLX(xMax).toFixed(2)}" y2="${mapLY(yLineMax).toFixed(2)}" stroke="#2563eb" stroke-width="2" />`,
  ];

  for (const pt of pts) {
    const cx = mapLX(pt.concentration);
    const cy = mapLY(pt.response);
    lines.push(
      `  <circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="4" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.1" />`,
    );
  }

  lines.push(
    `  <rect x="${rightX0}" y="${topY}" width="${rightW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(0).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(0).toFixed(2)}" stroke="#334155" stroke-width="1.1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(15).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(15).toFixed(2)}" stroke="#d97706" stroke-dasharray="4,3" stroke-width="1.1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(-15).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(-15).toFixed(2)}" stroke="#d97706" stroke-dasharray="4,3" stroke-width="1.1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(20).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(20).toFixed(2)}" stroke="#dc2626" stroke-dasharray="2,3" stroke-width="1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(-20).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(-20).toFixed(2)}" stroke="#dc2626" stroke-dasharray="2,3" stroke-width="1" />`,
  );

  for (const pt of pts) {
    if (pt.percentRelativeError === undefined) continue;
    const cx = mapRX(pt.concentration);
    const cy = mapRY(pt.percentRelativeError);
    const fill = pt.passesFdaEmaCriterion ? "#059669" : "#dc2626";
    lines.push(
      `  <circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="4.2" fill="${fill}" stroke="#ffffff" stroke-width="1.1" />`,
    );
  }

  lines.push(
    `  <text x="${leftX0 + leftW / 2}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">Nominal Concentration (x)</text>`,
    `  <text x="${rightX0 + rightW / 2}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">Nominal Concentration (x) · Green = ICH M10 Pass</text>`,
    `</svg>`,
  );
  return lines.join("\n");
}

/**
 * Builds a dual-panel Deming Regression + Bland-Altman Limits-of-Agreement SVG string.
 */
export function buildDemingBlandAltmanSvg(comp: MethodComparisonResult): string {
  const width = 820;
  const height = 310;
  const leftX0 = 62;
  const leftW = 318;
  const rightX0 = 454;
  const rightW = 328;
  const topY = 44;
  const plotH = 220;

  const { deming, blandAltman } = comp;
  const allCoords = [
    ...deming.points.map((p) => p.x),
    ...deming.points.map((p) => p.y),
  ];
  const cMinRaw = Math.min(...allCoords);
  const cMaxRaw = Math.max(...allCoords);
  const cSpan = Math.max(1e-9, cMaxRaw - cMinRaw);
  const cMin = cMinRaw - 0.07 * cSpan;
  const cMax = cMaxRaw + 0.07 * cSpan;

  const mapLX = (v: number) => leftX0 + ((v - cMin) / (cMax - cMin)) * leftW;
  const mapLY = (v: number) => topY + plotH - ((v - cMin) / (cMax - cMin)) * plotH;

  const means = blandAltman.points.map((p) => p.mean);
  const diffs = blandAltman.points.map((p) => p.difference);
  const mMinRaw = Math.min(...means);
  const mMaxRaw = Math.max(...means);
  const mSpan = Math.max(1e-9, mMaxRaw - mMinRaw);
  const mMin = mMinRaw - 0.08 * mSpan;
  const mMax = mMaxRaw + 0.08 * mSpan;

  const dBounds = [
    ...diffs,
    blandAltman.lowerLoA,
    blandAltman.upperLoA,
    0,
    ...(blandAltman.maxAllowableDifference !== undefined
      ? [-blandAltman.maxAllowableDifference, blandAltman.maxAllowableDifference]
      : []),
  ];
  const dMinRaw = Math.min(...dBounds);
  const dMaxRaw = Math.max(...dBounds);
  const dSpan = Math.max(1e-9, dMaxRaw - dMinRaw);
  const dMin = dMinRaw - 0.14 * dSpan;
  const dMax = dMaxRaw + 0.14 * dSpan;

  const mapRX = (m: number) => rightX0 + ((m - mMin) / (mMax - mMin)) * rightW;
  const mapRY = (d: number) => topY + plotH - ((d - dMin) / (dMax - dMin)) * plotH;

  const demY0 = deming.intercept + deming.slope * cMin;
  const demY1 = deming.intercept + deming.slope * cMax;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Deming Regression and Bland-Altman Agreement Plot">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="10" />`,
    `  <text x="${leftX0}" y="24" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">Deming Regression (δ = ${deming.delta.toFixed(2)}, slope = ${deming.slope.toFixed(4)})</text>`,
    `  <text x="${rightX0}" y="24" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">Bland-Altman (${escapeSvgXml(blandAltman.differenceFormula)}, Bias = ${blandAltman.meanBias.toFixed(4)})</text>`,
    `  <rect x="${leftX0}" y="${topY}" width="${leftW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />`,
    `  <line x1="${mapLX(cMin).toFixed(2)}" y1="${mapLY(cMin).toFixed(2)}" x2="${mapLX(cMax).toFixed(2)}" y2="${mapLY(cMax).toFixed(2)}" stroke="#94a3b8" stroke-dasharray="4,3" stroke-width="1.2" />`,
    `  <line x1="${mapLX(cMin).toFixed(2)}" y1="${mapLY(demY0).toFixed(2)}" x2="${mapLX(cMax).toFixed(2)}" y2="${mapLY(demY1).toFixed(2)}" stroke="#2563eb" stroke-width="2" />`,
  ];

  for (const pt of deming.points) {
    lines.push(
      `  <circle cx="${mapLX(pt.x).toFixed(2)}" cy="${mapLY(pt.y).toFixed(2)}" r="4" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.1" />`,
    );
  }

  lines.push(
    `  <rect x="${rightX0}" y="${topY}" width="${rightW}" height="${plotH}" fill="#f8fafc" stroke="#cbd5e1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(0).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(0).toFixed(2)}" stroke="#94a3b8" stroke-dasharray="2,3" stroke-width="1" />`,
    `  <line x1="${rightX0}" y1="${mapRY(blandAltman.meanBias).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(blandAltman.meanBias).toFixed(2)}" stroke="#2563eb" stroke-width="1.6" />`,
    `  <line x1="${rightX0}" y1="${mapRY(blandAltman.upperLoA).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(blandAltman.upperLoA).toFixed(2)}" stroke="#d97706" stroke-dasharray="5,3" stroke-width="1.3" />`,
    `  <line x1="${rightX0}" y1="${mapRY(blandAltman.lowerLoA).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(blandAltman.lowerLoA).toFixed(2)}" stroke="#d97706" stroke-dasharray="5,3" stroke-width="1.3" />`,
  );

  if (blandAltman.maxAllowableDifference !== undefined) {
    const dAllow = blandAltman.maxAllowableDifference;
    lines.push(
      `  <line x1="${rightX0}" y1="${mapRY(dAllow).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(dAllow).toFixed(2)}" stroke="#dc2626" stroke-dasharray="2,2" stroke-width="1.1" />`,
      `  <line x1="${rightX0}" y1="${mapRY(-dAllow).toFixed(2)}" x2="${rightX0 + rightW}" y2="${mapRY(-dAllow).toFixed(2)}" stroke="#dc2626" stroke-dasharray="2,2" stroke-width="1.1" />`,
    );
  }

  for (const pt of blandAltman.points) {
    const fill = pt.withinLoA ? "#0284c7" : "#dc2626";
    lines.push(
      `  <circle cx="${mapRX(pt.mean).toFixed(2)}" cy="${mapRY(pt.difference).toFixed(2)}" r="4.2" fill="${fill}" stroke="#ffffff" stroke-width="1.1" />`,
    );
  }

  lines.push(
    `  <text x="${leftX0 + leftW / 2}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">Reference Method (X) vs Test Method (Y) · Dashed = Y=X</text>`,
    `  <text x="${rightX0 + rightW / 2}" y="${height - 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">Pairwise Mean (X+Y)/2 · Solid = Bias, Dashed = ±${blandAltman.loaMultiplier} SD LoA</text>`,
    `</svg>`,
  );
  return lines.join("\n");
}

/**
 * Builds an ISO GUM Variance Contribution Pareto SVG bar chart.
 */
export function buildIsoGumParetoSvg(gum: IsoGumPropagationResult): string {
  const rows = [...gum.budget].sort(
    (a, b) => b.percentSelfVarianceShare - a.percentSelfVarianceShare,
  );
  const width = 760;
  const barH = 24;
  const gap = 10;
  const padTop = 44;
  const padBottom = 26;
  const padLeft = 148;
  const padRight = 104;
  const height = Math.max(150, padTop + padBottom + rows.length * (barH + gap));
  const plotW = width - padLeft - padRight;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="ISO GUM Variance Contribution Budget">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" rx="10" />`,
    `  <text x="18" y="25" font-family="system-ui, sans-serif" font-size="13" font-weight="700" fill="#0f172a">ISO GUM Variance Contribution Budget (% of u_c² = ${gum.combinedVariance.toExponential(3)})</text>`,
  ];

  rows.forEach((row, idx) => {
    const y = padTop + idx * (barH + gap);
    const pct = Math.max(0, Math.min(100, row.percentSelfVarianceShare));
    const w = (pct / 100) * plotW;
    const barColor = idx === 0 ? "#2563eb" : "#3b82f6";
    lines.push(
      `  <text x="${padLeft - 10}" y="${y + 16}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#1e293b">${escapeSvgXml(row.name)}</text>`,
      `  <rect x="${padLeft}" y="${y}" width="${plotW}" height="${barH}" rx="6" fill="#eff6ff" />`,
      `  <rect x="${padLeft}" y="${y}" width="${Math.max(2, w).toFixed(2)}" height="${barH}" rx="6" fill="${barColor}" />`,
      `  <text x="${padLeft + plotW + 8}" y="${y + 16}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#1d4ed8">${pct.toFixed(1)}%</text>`,
    );
  });

  lines.push(`</svg>`);
  return lines.join("\n");
}

// ============================================================================
// Realistic Domain Scientific Presets Across All 5 Sub-Tabs
// ============================================================================

interface ReplicatePreset {
  readonly id: string;
  readonly label: string;
  readonly rawText: string;
  readonly concentration: string;
  readonly unit: ConcentrationUnit;
  readonly dixonVariant: DixonRatioVariant;
  readonly horwitzModel: HorwitzModel;
  readonly precisionContext: PrecisionContext;
  readonly alpha: string;
}

const REPLICATE_PRESETS: readonly ReplicatePreset[] = [
  {
    id: "icp-pb-outlier",
    label: "ICP-MS 痕量 Pb 平行样 (ppm · 含可疑高值离群点)",
    rawText: "12.42\n12.38\n12.51\n12.45\n12.40\n12.48\n14.95",
    concentration: "12.5",
    unit: "ppm",
    dixonVariant: "adaptive",
    horwitzModel: "horwitz-thompson",
    precisionContext: "intralab_repeatability",
    alpha: "0.05",
  },
  {
    id: "hplc-api-assay",
    label: "HPLC 原料药主成分含量 (wt% · 高精密度无离群)",
    rawText: "99.42, 99.38, 99.51, 99.45, 99.49, 99.40",
    concentration: "99.5",
    unit: "percent",
    dixonVariant: "r10",
    horwitzModel: "horwitz-thompson",
    precisionContext: "intralab_repeatability",
    alpha: "0.05",
  },
  {
    id: "lcms-pesticide-interlab",
    label: "LC-MS/MS 农残室间协同验证 (50 ppb · Thompson <120 ppb 区)",
    rawText: "48.2\n51.6\n45.9\n53.4\n49.8\n47.1\n55.0\n50.3",
    concentration: "50",
    unit: "ppb",
    dixonVariant: "adaptive",
    horwitzModel: "horwitz-thompson",
    precisionContext: "interlab_reproducibility",
    alpha: "0.05",
  },
];

interface AnovaPreset {
  readonly id: string;
  readonly label: string;
  readonly groupsText: string;
  readonly alpha: string;
  readonly seed: string;
}

const ANOVA_PRESETS: readonly AnovaPreset[] = [
  {
    id: "catalyst-yield-homoscedastic",
    label: "偶联催化剂产率筛选 (4 组同方差 · Classic ANOVA + Tukey-Kramer)",
    groupsText: [
      "Pd(PPh3)4, 78.4, 79.8, 77.9, 80.1, 78.9",
      "Pd(dppf)Cl2, 85.2, 86.4, 84.7, 85.9, 86.1",
      "XPhos_Pd_G3, 93.5, 94.2, 92.8, 94.6, 93.9",
      "Ni(cod)2_bpy, 71.2, 72.8, 70.5, 71.9",
    ].join("\n"),
    alpha: "0.05",
    seed: "202605",
  },
  {
    id: "interlab-recovery-heteroscedastic",
    label: "多仪器回收率比对 (异方差 · Welch F' + Games-Howell)",
    groupsText: [
      "ICP_MS_LabA, 100.2, 100.5, 99.8, 100.1, 100.4, 99.9",
      "Flame_AAS_LabB, 95.4, 89.2, 100.8, 93.0, 97.9, 88.7",
      "UV_Vis_LabC, 87.5, 83.1, 91.3, 85.7, 89.4",
    ].join("\n"),
    alpha: "0.05",
    seed: "202605",
  },
  {
    id: "chiral-ligand-ee",
    label: "手性配体 %ee 小样本精确置换检验 + BCa Bootstrap",
    groupsText: [
      "SegPhos_Rh, 94.6, 95.8, 93.9, 96.2, 95.1, 94.8",
      "BINAP_Rh, 88.2, 89.5, 87.8, 90.1, 88.9",
    ].join("\n"),
    alpha: "0.05",
    seed: "424242",
  },
];

interface CalibrationPreset {
  readonly id: string;
  readonly label: string;
  readonly standardsText: string;
  readonly unknownsText: string;
  readonly weightingMode: "auto" | CalibrationWeightingScheme;
}

const CALIBRATION_PRESETS: readonly CalibrationPreset[] = [
  {
    id: "lcms-bioanalytical-1x2",
    label: "LC-MS/MS 宽量程内标标曲 (1–1000 ng/mL · 1/x² 最优 + 平行样 LOF)",
    standardsText: [
      "1, 0.0152",
      "1, 0.0146",
      "5, 0.0628",
      "5, 0.0645",
      "25, 0.308",
      "25, 0.315",
      "100, 1.218",
      "100, 1.242",
      "500, 6.085",
      "500, 6.190",
      "1000, 12.140",
      "1000, 12.350",
    ].join("\n"),
    unknownsText: "0.188, 0.192, 0.190\n3.065, 3.095",
    weightingMode: "auto",
  },
  {
    id: "uv-vis-curvature-mandel",
    label: "UV-Vis 高吸光度偏离朗伯-比尔定律 (Mandel 检出二次弯曲)",
    standardsText: [
      "2, 0.084",
      "2, 0.086",
      "5, 0.211",
      "5, 0.208",
      "10, 0.418",
      "10, 0.422",
      "25, 1.012",
      "25, 1.005",
      "50, 1.885",
      "50, 1.872",
      "80, 2.690",
      "80, 2.675",
    ].join("\n"),
    unknownsText: "0.625, 0.631",
    weightingMode: "1",
  },
  {
    id: "icp-oes-homoscedastic",
    label: "ICP-OES 催化剂浸出 Pd 标曲 (0.5–20 mg/L · 等方差线性充足)",
    standardsText: [
      "0.5, 125.4",
      "0.5, 127.1",
      "2.0, 498.2",
      "2.0, 502.6",
      "5.0, 1248.5",
      "5.0, 1253.0",
      "10.0, 2496.0",
      "10.0, 2504.2",
      "20.0, 4995.0",
      "20.0, 5008.4",
    ].join("\n"),
    unknownsText: "875.2, 879.6, 877.0",
    weightingMode: "auto",
  },
];

interface MethodCompPreset {
  readonly id: string;
  readonly label: string;
  readonly pairsText: string;
  readonly delta: string;
  readonly maxAllowableDiff: string;
  readonly decisionLevels: string;
}

const METHOD_COMP_PRESETS: readonly MethodCompPreset[] = [
  {
    id: "qnmr-vs-hplc-equivalent",
    label: "qNMR 内标法 vs HPLC 外标法纯度一致性 (等效无系统偏差)",
    pairsText: [
      "Lot_01, 94.20, 94.32",
      "Lot_02, 95.10, 94.98",
      "Lot_03, 96.45, 96.55",
      "Lot_04, 97.05, 96.92",
      "Lot_05, 97.80, 97.94",
      "Lot_06, 98.25, 98.18",
      "Lot_07, 98.60, 98.71",
      "Lot_08, 99.05, 98.96",
      "Lot_09, 99.35, 99.42",
      "Lot_10, 99.70, 99.64",
    ].join("\n"),
    delta: "1.0",
    maxAllowableDiff: "0.50",
    decisionLevels: "95.0, 98.0, 99.5",
  },
  {
    id: "nir-vs-gcms-biased",
    label: "在线 NIR 探头 vs 离线 Karl-Fischer 含水率 (比例+恒定偏差)",
    pairsText: [
      "B01, 1.20, 1.72",
      "B02, 2.50, 3.10",
      "B03, 4.10, 4.88",
      "B04, 5.80, 6.69",
      "B05, 7.40, 8.46",
      "B06, 9.20, 10.38",
      "B07, 11.50, 12.92",
      "B08, 14.00, 15.58",
      "B09, 16.80, 18.65",
      "B10, 19.50, 21.54",
    ].join("\n"),
    delta: "1.0",
    maxAllowableDiff: "1.00",
    decisionLevels: "2.0, 10.0, 18.0",
  },
  {
    id: "raman-vs-titration-hetero",
    label: "原位拉曼 vs 电位滴定终点浓度 (δ = 2.25 异测量误差比)",
    pairsText: [
      "R01, 12.4, 12.7",
      "R02, 18.9, 18.5",
      "R03, 25.2, 25.8",
      "R04, 33.6, 33.1",
      "R05, 41.0, 41.7",
      "R06, 49.5, 48.9",
      "R07, 58.2, 58.8",
      "R08, 67.4, 66.8",
      "R09, 76.1, 76.9",
      "R10, 84.8, 84.3",
    ].join("\n"),
    delta: "2.25",
    maxAllowableDiff: "1.80",
    decisionLevels: "20, 50, 80",
  },
];

interface GumQcPreset {
  readonly id: string;
  readonly label: string;
  readonly gumModelKind: GumModelKind;
  readonly gumScaleFactor: string;
  readonly gumText: string;
  readonly qcText: string;
  readonly qcTargetMean: string;
  readonly qcTargetSd: string;
  readonly qcCertifiedValue: string;
}

const GUM_QC_PRESETS: readonly GumQcPreset[] = [
  {
    id: "hplc-assay-drift-qc",
    label: "HPLC 含量测定 ISO GUM 预算 + CRM 质控渐进漂移预警 (4_1s & EWMA)",
    gumModelKind: "power_product",
    gumScaleFactor: "100",
    // Assay (%) = 100 * (A_smp^1) * (A_std^-1) * (m_std^1) * (P_std^1) * (m_smp^-1) * (V_smp^1) * (V_std^-1)
    gumText: [
      "# name, value, uncertainty, mode(std|halfWidth|expanded), dist, df, exponent, unit",
      "A_smp, 1542.8, 4.2, std, gaussian, 5, 1, mAU*s",
      "A_std, 1538.4, 3.8, std, gaussian, 5, -1, mAU*s",
      "m_std, 50.12, 0.08, halfWidth, rectangular, Inf, 1, mg",
      "P_std, 0.9985, 0.0015, expanded, gaussian, Inf, 1, g/g",
      "m_smp, 50.35, 0.08, halfWidth, rectangular, Inf, -1, mg",
      "V_smp, 50.00, 0.06, halfWidth, triangular, Inf, 1, mL",
      "V_std, 50.00, 0.06, halfWidth, triangular, Inf, -1, mL",
    ].join("\n"),
    qcText: [
      "CRM_01, 100.05",
      "CRM_02, 99.92",
      "CRM_03, 100.11",
      "CRM_04, 99.88",
      "CRM_05, 100.04",
      "CRM_06, 99.97",
      "CRM_07, 100.15",
      "CRM_08, 100.02",
      "CRM_09, 100.34",
      "CRM_10, 100.38",
      "CRM_11, 100.42",
      "CRM_12, 100.46",
      "CRM_13, 100.55",
      "CRM_14, 100.82",
    ].join("\n"),
    qcTargetMean: "100.00",
    qcTargetSd: "0.22",
    qcCertifiedValue: "100.00",
  },
  {
    id: "titration-molarity-incontrol",
    label: "KHP 标定 NaOH 摩尔浓度不确定度 + 稳态受控 Levey-Jennings 图",
    gumModelKind: "power_product",
    gumScaleFactor: "1000",
    // C_NaOH (mol/L) = 1000 * m_KHP(g) * P_KHP / (MW_KHP * V_NaOH(mL))
    gumText: [
      "m_KHP, 0.5106, 0.00015, std, gaussian, 4, 1, g",
      "P_KHP, 0.9995, 0.0005, halfWidth, rectangular, Inf, 1, g/g",
      "MW_KHP, 204.2212, 0.0038, halfWidth, rectangular, Inf, -1, g/mol",
      "V_NaOH, 25.02, 0.03, halfWidth, triangular, Inf, -1, mL",
    ].join("\n"),
    qcText: [
      "Batch_01, 0.09998",
      "Batch_02, 0.10005",
      "Batch_03, 0.09994",
      "Batch_04, 0.10002",
      "Batch_05, 0.09997",
      "Batch_06, 0.10008",
      "Batch_07, 0.09995",
      "Batch_08, 0.10001",
      "Batch_09, 0.09999",
      "Batch_10, 0.10004",
    ].join("\n"),
    qcTargetMean: "0.10000",
    qcTargetSd: "0.00008",
    qcCertifiedValue: "0.10000",
  },
  {
    id: "icp-nebulizer-r4s-spike",
    label: "ICP-OES 稀释制备预算 + 雾化器波动触发 R_4s / 1_3s 失控",
    gumModelKind: "linear_sensitivity",
    gumScaleFactor: "1",
    gumText: [
      "I_signal, 12.50, 0.14, std, gaussian, 6, 1.0, mg/L",
      "Blank_corr, -0.04, 0.025, halfWidth, rectangular, Inf, 1.0, mg/L",
      "Dilution_corr, 0.00, 0.06, expanded, gaussian, Inf, 1.0, mg/L",
    ].join("\n"),
    qcText: [
      "Run_01, 12.48",
      "Run_02, 12.53",
      "Run_03, 12.46",
      "Run_04, 12.51",
      "Run_05, 13.02",
      "Run_06, 11.96",
      "Run_07, 12.49",
      "Run_08, 12.52",
    ].join("\n"),
    qcTargetMean: "12.50",
    qcTargetSd: "0.15",
    qcCertifiedValue: "12.50",
  },
];

const SUB_TABS: readonly { id: AnalyticalStatisticsQcTabId; label: string; shortTag: string }[] = [
  {
    id: "replicate-horwitz",
    label: "1. Grubbs/Dixon 离群与 HorRat 精密度",
    shortTag: "ISO 5725 / AOAC",
  },
  {
    id: "anova-bootstrap",
    label: "2. One-Way/Welch ANOVA 与 BCa 自举",
    shortTag: "Tukey / Games-Howell",
  },
  {
    id: "weighted-calibration",
    label: "3. 加权标曲 (1/1/x/1/x²) 与 Mandel/LOF",
    shortTag: "ICH M10 / ISO 8466",
  },
  {
    id: "deming-bland-altman",
    label: "4. Deming 正交回归与 Bland-Altman",
    shortTag: "CLSI EP09",
  },
  {
    id: "gum-qc-chart",
    label: "5. ISO GUM 不确定度预算与 Shewhart/EWMA 质控图",
    shortTag: "JCGM 100 / Westgard",
  },
];

const ALL_QC_RULE_CODES: readonly QcRuleCode[] = [
  "1_3s",
  "2_2s",
  "R_4s",
  "4_1s",
  "8_x",
  "1_2s",
  "6_trend",
];

// ============================================================================
// Liquid Glass UI Style Tokens
// ============================================================================

const panelContainerStyle: CSSProperties = {
  borderRadius: 16,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background: "linear-gradient(180deg, rgba(255, 255, 255, 0.95), rgba(245, 249, 255, 0.90))",
  boxShadow: "0 10px 28px rgba(15, 23, 42, 0.05)",
  padding: "14px 16px",
  marginTop: 12,
  color: "#0f172a",
};

const kpiCardStyle: CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "rgba(255, 255, 255, 0.9)",
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "6px 9px",
  borderRadius: 8,
  border: "1px solid rgba(148, 163, 184, 0.45)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
  boxSizing: "border-box",
};

const textareaStyle: CSSProperties = {
  ...inputStyle,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 12,
  lineHeight: 1.45,
  resize: "vertical",
};

const presetBtnStyle: CSSProperties = {
  padding: "5px 10px",
  borderRadius: 999,
  border: "1px solid rgba(37, 99, 235, 0.22)",
  background: "rgba(239, 246, 255, 0.85)",
  color: "#1d4ed8",
  fontSize: 11.5,
  fontWeight: 600,
  cursor: "pointer",
};

const tableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 12,
};

const thStyle: CSSProperties = {
  textAlign: "left",
  padding: "6px 8px",
  borderBottom: "1px solid rgba(37, 99, 235, 0.16)",
  color: "#334155",
  fontWeight: 650,
  background: "rgba(241, 245, 249, 0.7)",
};

const tdStyle: CSSProperties = {
  padding: "6px 8px",
  borderBottom: "1px solid rgba(226, 232, 240, 0.8)",
  color: "#0f172a",
};

function fmt(val: number | null | undefined, digits = 4): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (!Number.isFinite(val)) return val > 0 ? "∞" : "-∞";
  if (val !== 0 && (Math.abs(val) < 1e-4 || Math.abs(val) >= 1e6)) {
    return val.toExponential(Math.max(2, digits - 1));
  }
  return Number(val.toFixed(digits)).toString();
}

function fmtPValue(p: number | null | undefined): string {
  if (p === null || p === undefined || Number.isNaN(p)) return "—";
  if (p < 1e-4) return p.toExponential(2);
  return p.toFixed(4);
}

// ============================================================================
// Main Analytical Metrology, Calibration & Statistical QC Workbench Component
// ============================================================================

export function AnalyticalStatisticsQcPanel({
  defaultExpanded = false,
  defaultTab = "replicate-horwitz",
  title = "分析计量、加权校准与统计质控工作台 (Analytical Metrology, Calibration & Statistical QC)",
}: AnalyticalStatisticsQcPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<AnalyticalStatisticsQcTabId>(defaultTab);

  // ---- Tab 1 State: Replicate Grubbs/Dixon & Horwitz HorRat ----
  const initRep = REPLICATE_PRESETS[0]!;
  const [repText, setRepText] = useState<string>(initRep.rawText);
  const [repAlpha, setRepAlpha] = useState<string>(initRep.alpha);
  const [repDixonVariant, setRepDixonVariant] = useState<DixonRatioVariant>(initRep.dixonVariant);
  const [repConcentration, setRepConcentration] = useState<string>(initRep.concentration);
  const [repUnit, setRepUnit] = useState<ConcentrationUnit>(initRep.unit);
  const [repHorwitzModel, setRepHorwitzModel] = useState<HorwitzModel>(initRep.horwitzModel);
  const [repContext, setRepContext] = useState<PrecisionContext>(initRep.precisionContext);

  // ---- Tab 2 State: One-Way / Welch ANOVA + Tukey/Games-Howell + Seeded BCa Bootstrap ----
  const initAnova = ANOVA_PRESETS[0]!;
  const [anovaText, setAnovaText] = useState<string>(initAnova.groupsText);
  const [anovaAlpha, setAnovaAlpha] = useState<string>(initAnova.alpha);
  const [postHocMode, setPostHocMode] = useState<"auto" | "tukey-kramer" | "games-howell">("auto");
  const [bootGroupAIdx, setBootGroupAIdx] = useState<number>(2);
  const [bootGroupBIdx, setBootGroupBIdx] = useState<number>(0);
  const [bootSeed, setBootSeed] = useState<string>(initAnova.seed);
  const [bootResamples, setBootResamples] = useState<string>("2000");
  const [bootAlternative, setBootAlternative] = useState<PermutationAlternative>("two-sided");
  const [bootPrng, setBootPrng] = useState<PrngAlgorithm>("xoshiro128ss");

  // ---- Tab 3 State: Weighted Calibration (1, 1/x, 1/x^2), Mandel & Lack-of-Fit ----
  const initCal = CALIBRATION_PRESETS[0]!;
  const [calStandardsText, setCalStandardsText] = useState<string>(initCal.standardsText);
  const [calUnknownsText, setCalUnknownsText] = useState<string>(initCal.unknownsText);
  const [calWeightingMode, setCalWeightingMode] = useState<"auto" | CalibrationWeightingScheme>(
    initCal.weightingMode,
  );
  const [calAlpha, setCalAlpha] = useState<string>("0.05");

  // ---- Tab 4 State: Deming Orthogonal Regression & Bland-Altman Agreement ----
  const initComp = METHOD_COMP_PRESETS[0]!;
  const [compPairsText, setCompPairsText] = useState<string>(initComp.pairsText);
  const [compDelta, setCompDelta] = useState<string>(initComp.delta);
  const [compAlpha, setCompAlpha] = useState<string>("0.05");
  const [compDiffDir, setCompDiffDir] = useState<BlandAltmanDifferenceDirection>("y-minus-x");
  const [compDfMode, setCompDfMode] = useState<JackknifeDegreesOfFreedomMode>("n-2");
  const [compMaxAllowDiff, setCompMaxAllowDiff] = useState<string>(initComp.maxAllowableDiff);
  const [compDecisionLevels, setCompDecisionLevels] = useState<string>(initComp.decisionLevels);

  // ---- Tab 5 State: ISO GUM Uncertainty Propagation & Shewhart/EWMA QC Chart ----
  const initGumQc = GUM_QC_PRESETS[0]!;
  const [gumModelKind, setGumModelKind] = useState<GumModelKind>(initGumQc.gumModelKind);
  const [gumScaleFactor, setGumScaleFactor] = useState<string>(initGumQc.gumScaleFactor);
  const [gumComponentsText, setGumComponentsText] = useState<string>(initGumQc.gumText);
  const [gumConfidence, setGumConfidence] = useState<string>("0.95");
  const [gumFdMethod, setGumFdMethod] = useState<FiniteDifferenceMethod>("richardson4");
  const [gumMcSeed, setGumMcSeed] = useState<string>("42");
  const [gumMcTrials, setGumMcTrials] = useState<string>("10000");

  const [qcObsText, setQcObsText] = useState<string>(initGumQc.qcText);
  const [qcTargetMean, setQcTargetMean] = useState<string>(initGumQc.qcTargetMean);
  const [qcTargetSd, setQcTargetSd] = useState<string>(initGumQc.qcTargetSd);
  const [qcCertifiedVal, setQcCertifiedVal] = useState<string>(initGumQc.qcCertifiedValue);
  const [qcSdEstimator, setQcSdEstimator] = useState<SdEstimatorMethod>("sample");
  const [qcEwmaLambda, setQcEwmaLambda] = useState<string>("0.2");
  const [qcCusumK, setQcCusumK] = useState<string>("0.5");
  const [qcCusumH, setQcCusumH] = useState<string>("5.0");
  const [qcShowCusum, setQcShowCusum] = useState<boolean>(true);
  const [qcEnabledRules, setQcEnabledRules] = useState<readonly QcRuleCode[]>(
    DEFAULT_WESTERN_ELECTRIC_RULES,
  );

  // ==========================================================================
  // Memoized Deterministic Engine Calculations
  // ==========================================================================

  const replicateComputation = useMemo((): {
    values: number[];
    report: ReplicateAuditReport | null;
    error: string | null;
  } => {
    if (!expanded || activeTab !== "replicate-horwitz") {
      return { values: [], report: null, error: null };
    }
    try {
      const values = parseNumericListText(repText);
      const alpha = Number(repAlpha);
      const concNum = repConcentration.trim() !== "" ? Number(repConcentration) : undefined;
      const report = auditAnalyticalReplicates(values, {
        alpha: Number.isFinite(alpha) ? alpha : 0.05,
        dixonVariant: repDixonVariant,
        concentration: concNum !== undefined && Number.isFinite(concNum) ? concNum : undefined,
        unit: repUnit,
        horwitzModel: repHorwitzModel,
        precisionContext: repContext,
      });
      return { values, report, error: null };
    } catch (err) {
      return {
        values: [],
        report: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    expanded,
    activeTab,
    repText,
    repAlpha,
    repDixonVariant,
    repConcentration,
    repUnit,
    repHorwitzModel,
    repContext,
  ]);

  const anovaComputation = useMemo((): {
    groups: AnovaGroupInput[];
    report: AnovaPostHocReport | null;
    groupBcaMap: Record<string, BcaBootstrapResult>;
    pairBootstrap: TwoSampleBootstrapPermutationReport | null;
    pairLabels: [string, string] | null;
    error: string | null;
  } => {
    if (!expanded || activeTab !== "anova-bootstrap") {
      return {
        groups: [],
        report: null,
        groupBcaMap: {},
        pairBootstrap: null,
        pairLabels: null,
        error: null,
      };
    }
    try {
      const groups = parseAnovaGroupsText(anovaText);
      const alpha = Number(anovaAlpha);
      const validAlpha = Number.isFinite(alpha) && alpha > 0 && alpha < 1 ? alpha : 0.05;
      const report = analyzeAnovaTukeyWelch(groups, { alpha: validAlpha });

      const numericSeed = Number(bootSeed);
      const resolvedSeed: number | string = Number.isFinite(numericSeed)
        ? numericSeed
        : bootSeed.trim() || 202605;
      const parsedResamples = Math.max(200, Math.min(20000, Math.trunc(Number(bootResamples) || 2000)));

      const groupBcaMap: Record<string, BcaBootstrapResult> = {};
      for (const grp of groups) {
        groupBcaMap[grp.name] = seededBcaBootstrap(grp.values, {
          statistic: "mean",
          confidenceLevel: 1 - validAlpha,
          nResamples: parsedResamples,
          seed: resolvedSeed,
          prng: bootPrng,
        });
      }

      const idxA = Math.min(Math.max(0, bootGroupAIdx), groups.length - 1);
      const idxB =
        Math.min(Math.max(0, bootGroupBIdx), groups.length - 1) === idxA
          ? (idxA + 1) % groups.length
          : Math.min(Math.max(0, bootGroupBIdx), groups.length - 1);

      const gA = groups[idxA]!;
      const gB = groups[idxB]!;
      const pairBootstrap = analyzeTwoSampleBootstrapPermutation(gA.values, gB.values, {
        confidenceLevel: 1 - validAlpha,
        nBootstrapResamples: parsedResamples,
        nPermutations: 5000,
        alternative: bootAlternative,
        seed: resolvedSeed,
        prng: bootPrng,
      });

      return {
        groups,
        report,
        groupBcaMap,
        pairBootstrap,
        pairLabels: [gA.name, gB.name],
        error: null,
      };
    } catch (err) {
      return {
        groups: [],
        report: null,
        groupBcaMap: {},
        pairBootstrap: null,
        pairLabels: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    expanded,
    activeTab,
    anovaText,
    anovaAlpha,
    bootGroupAIdx,
    bootGroupBIdx,
    bootSeed,
    bootResamples,
    bootAlternative,
    bootPrng,
  ]);

  const calibrationComputation = useMemo((): {
    suite: CalibrationSuiteResult | null;
    svgUri: string | null;
    error: string | null;
  } => {
    if (!expanded || activeTab !== "weighted-calibration") {
      return { suite: null, svgUri: null, error: null };
    }
    try {
      const points = parseCalibrationPointsText(calStandardsText);
      const unknowns = parseUnknownResponsesText(calUnknownsText);
      const alphaNum = Number(calAlpha);
      const suite = evaluateCalibrationSuite(points, {
        alpha: Number.isFinite(alphaNum) && alphaNum > 0 && alphaNum < 1 ? alphaNum : 0.05,
        ...(calWeightingMode !== "auto" ? { selectedWeighting: calWeightingMode } : {}),
        unknownResponses: unknowns,
      });
      const svgUri = encodeSvgDataUri(buildCalibrationDiagnosticSvg(suite));
      return { suite, svgUri, error: null };
    } catch (err) {
      return {
        suite: null,
        svgUri: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [expanded, activeTab, calStandardsText, calUnknownsText, calWeightingMode, calAlpha]);

  const methodCompComputation = useMemo((): {
    result: MethodComparisonResult | null;
    svgUri: string | null;
    error: string | null;
  } => {
    if (!expanded || activeTab !== "deming-bland-altman") {
      return { result: null, svgUri: null, error: null };
    }
    try {
      const parsed = parseMethodComparisonText(compPairsText);
      const delta = Number(compDelta);
      const alpha = Number(compAlpha);
      const maxAllow =
        compMaxAllowDiff.trim() !== "" && Number(compMaxAllowDiff) > 0
          ? Number(compMaxAllowDiff)
          : undefined;
      const decisionLevels = compDecisionLevels
        .split(/[\t,;]+|\s+/)
        .map((s) => Number(s.trim()))
        .filter((v) => Number.isFinite(v));

      const result = compareAnalyticalMethods(parsed.x, parsed.y, {
        delta: Number.isFinite(delta) && delta > 0 ? delta : 1.0,
        alpha: Number.isFinite(alpha) && alpha > 0 && alpha < 1 ? alpha : 0.05,
        differenceDirection: compDiffDir,
        jackknifeDfMode: compDfMode,
        maxAllowableDifference: maxAllow,
        decisionLevels,
        sampleIds: parsed.sampleIds,
      });
      const svgUri = encodeSvgDataUri(buildDemingBlandAltmanSvg(result));
      return { result, svgUri, error: null };
    } catch (err) {
      return {
        result: null,
        svgUri: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    expanded,
    activeTab,
    compPairsText,
    compDelta,
    compAlpha,
    compDiffDir,
    compDfMode,
    compMaxAllowDiff,
    compDecisionLevels,
  ]);

  const gumComputation = useMemo((): {
    result: IsoGumPropagationResult | null;
    paretoSvgUri: string | null;
    error: string | null;
  } => {
    if (!expanded || activeTab !== "gum-qc-chart") {
      return { result: null, paretoSvgUri: null, error: null };
    }
    try {
      const specs = parseGumComponentsText(gumComponentsText);
      const scale = Number(gumScaleFactor);
      const conf = Number(gumConfidence);
      const seed = Math.trunc(Number(gumMcSeed) || 42);
      const trials = Math.max(500, Math.min(100000, Math.trunc(Number(gumMcTrials) || 10000)));
      const result = buildGumPropagationFromSpecs(specs, {
        modelKind: gumModelKind,
        scaleFactor: Number.isFinite(scale) && scale !== 0 ? scale : 1,
        confidenceLevel: Number.isFinite(conf) && conf > 0 && conf < 1 ? conf : 0.95,
        finiteDifferenceMethod: gumFdMethod,
        mcTrials: trials,
        mcSeed: seed,
      });
      const paretoSvgUri = encodeSvgDataUri(buildIsoGumParetoSvg(result));
      return { result, paretoSvgUri, error: null };
    } catch (err) {
      return {
        result: null,
        paretoSvgUri: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    expanded,
    activeTab,
    gumComponentsText,
    gumModelKind,
    gumScaleFactor,
    gumConfidence,
    gumFdMethod,
    gumMcSeed,
    gumMcTrials,
  ]);

  const qcComputation = useMemo((): {
    result: QcChartResult | null;
    chartSvgUri: string | null;
    error: string | null;
  } => {
    if (!expanded || activeTab !== "gum-qc-chart") {
      return { result: null, chartSvgUri: null, error: null };
    }
    try {
      const obs = parseQcObservationsText(qcObsText);
      const tMean = qcTargetMean.trim() !== "" ? Number(qcTargetMean) : undefined;
      const tSd = qcTargetSd.trim() !== "" ? Number(qcTargetSd) : undefined;
      const cVal = qcCertifiedVal.trim() !== "" ? Number(qcCertifiedVal) : undefined;
      const lambda = Number(qcEwmaLambda);
      const k = Number(qcCusumK);
      const h = Number(qcCusumH);

      const result = analyzeShewhartEwmaQcChart(obs, {
        ...(tMean !== undefined && Number.isFinite(tMean) ? { targetMean: tMean } : {}),
        ...(tSd !== undefined && Number.isFinite(tSd) && tSd > 0 ? { targetSd: tSd } : {}),
        ...(cVal !== undefined && Number.isFinite(cVal) ? { certifiedValue: cVal } : {}),
        sdEstimator: qcSdEstimator,
        ewmaLambda: Number.isFinite(lambda) && lambda > 0 && lambda <= 1 ? lambda : 0.2,
        cusumK: Number.isFinite(k) && k >= 0 ? k : 0.5,
        cusumH: Number.isFinite(h) && h > 0 ? h : 5.0,
        enabledRules: qcEnabledRules,
        svgOptions: {
          title: "Analytical Shewhart / EWMA / Tabular CUSUM Control Chart",
          showEwmaOverlay: true,
          showCusumPanel: qcShowCusum,
        },
      });
      return {
        result,
        chartSvgUri: encodeSvgDataUri(result.svg),
        error: null,
      };
    } catch (err) {
      return {
        result: null,
        chartSvgUri: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    expanded,
    activeTab,
    qcObsText,
    qcTargetMean,
    qcTargetSd,
    qcCertifiedVal,
    qcSdEstimator,
    qcEwmaLambda,
    qcCusumK,
    qcCusumH,
    qcShowCusum,
    qcEnabledRules,
  ]);

  const toggleQcRule = (rule: QcRuleCode) => {
    setQcEnabledRules((prev) =>
      prev.includes(rule) ? prev.filter((r) => r !== rule) : [...prev, rule],
    );
  };

  return (
    <section
      aria-label={title}
      data-testid="analytical-statistics-qc-panel"
      style={panelContainerStyle}
    >
      {/* Header Banner */}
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
              background: "linear-gradient(135deg, rgba(37,99,235,0.14), rgba(59,130,246,0.22))",
              color: "#1d4ed8",
              fontWeight: 700,
              fontSize: 15,
            }}
          >
            ±σ
          </span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 650, color: "#0f172a" }}>{title}</div>
            <div style={{ fontSize: 12, color: "#475569" }}>
              Grubbs/Dixon &amp; HorRat · One-Way/Welch ANOVA &amp; Seeded BCa · WLS 1/x² 标曲与
              Mandel/LOF · Deming &amp; Bland-Altman · ISO GUM &amp; Shewhart/EWMA 质控图
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="toggle-analytical-statistics-qc-panel"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            padding: "6px 13px",
            borderRadius: 10,
            border: "1px solid rgba(37, 99, 235, 0.26)",
            background: expanded ? "rgba(241, 245, 249, 0.92)" : "#2563eb",
            color: expanded ? "#1e293b" : "#ffffff",
            fontSize: 12.5,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {expanded ? "收起计量与质控工作台" : "展开计量与质控工作台"}
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="分析统计与计量质控子模块"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              padding: "6px",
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
                  data-testid={`analytical-qc-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "6px 11px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37, 99, 235, 0.35)"
                      : "1px solid transparent",
                    background: isActive ? "#2563eb" : "rgba(255, 255, 255, 0.78)",
                    color: isActive ? "#ffffff" : "#1e293b",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <span>{tab.label}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.08)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                    }}
                  >
                    {tab.shortTag}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: Replicate Grubbs/Dixon Outlier & Horwitz HorRat Audit
             ================================================================ */}
          {activeTab === "replicate-horwitz" && (
            <div data-testid="subtab-replicate-horwitz" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>一键实验预设：</span>
                {REPLICATE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    style={presetBtnStyle}
                    onClick={() => {
                      setRepText(preset.rawText);
                      setRepConcentration(preset.concentration);
                      setRepUnit(preset.unit);
                      setRepDixonVariant(preset.dixonVariant);
                      setRepHorwitzModel(preset.horwitzModel);
                      setRepContext(preset.precisionContext);
                      setRepAlpha(preset.alpha);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(250px, 1.15fr) minmax(260px, 1fr)",
                  gap: 12,
                }}
              >
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    平行样测定数据粘贴 (支持多行 CSV / TSV / 空格分隔，n ≥ 3)
                  </label>
                  <textarea
                    rows={5}
                    aria-label="平行样测定数据"
                    value={repText}
                    onChange={(e) => setRepText(e.currentTarget.value)}
                    style={textareaStyle}
                  />
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(110px, 1fr))",
                    gap: 8,
                    alignContent: "start",
                  }}
                >
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    显著性水平 α
                    <select
                      aria-label="显著性水平 alpha"
                      value={repAlpha}
                      onChange={(e) => setRepAlpha(e.currentTarget.value)}
                      style={inputStyle}
                    >
                      <option value="0.05">0.05 (95% 置信)</option>
                      <option value="0.01">0.01 (99% 严格)</option>
                      <option value="0.10">0.10 (90% 筛查)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    Dixon Q 统计量模式
                    <select
                      aria-label="Dixon Q 模式"
                      value={repDixonVariant}
                      onChange={(e) => setRepDixonVariant(e.currentTarget.value as DixonRatioVariant)}
                      style={inputStyle}
                    >
                      <option value="adaptive">ASTM E178 自适应 (r10..r22)</option>
                      <option value="r10">经典 Rorabacher r10</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    名义浓度 (用于 HorRat)
                    <input
                      type="number"
                      step="any"
                      aria-label="名义浓度"
                      value={repConcentration}
                      onChange={(e) => setRepConcentration(e.currentTarget.value)}
                      style={inputStyle}
                    />
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    浓度量纲 (转化质量分数 C)
                    <select
                      aria-label="浓度量纲"
                      value={repUnit}
                      onChange={(e) => setRepUnit(e.currentTarget.value as ConcentrationUnit)}
                      style={inputStyle}
                    >
                      <option value="percent">wt% (percent, 10⁻²)</option>
                      <option value="mg/g">mg/g / ‰ (10⁻³)</option>
                      <option value="ppm">ppm / mg/kg / μg/g (10⁻⁶)</option>
                      <option value="ppb">ppb / μg/kg / ng/g (10⁻⁹)</option>
                      <option value="ppt">ppt / ng/kg (10⁻¹²)</option>
                      <option value="mass_fraction">质量分数 C ∈ (0,1]</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    Horwitz 曲线模型
                    <select
                      aria-label="Horwitz 模型"
                      value={repHorwitzModel}
                      onChange={(e) => setRepHorwitzModel(e.currentTarget.value as HorwitzModel)}
                      style={inputStyle}
                    >
                      <option value="horwitz-thompson">Horwitz-Thompson 三区间修正</option>
                      <option value="classic-horwitz">Classic Horwitz 喇叭口</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    精密度考核语境
                    <select
                      aria-label="精密度语境"
                      value={repContext}
                      onChange={(e) => setRepContext(e.currentTarget.value as PrecisionContext)}
                      style={inputStyle}
                    >
                      <option value="intralab_repeatability">室内重复性 (HorRat_r ≤ 1.3)</option>
                      <option value="interlab_reproducibility">室间再现性 (HorRat_R ≤ 2.0)</option>
                    </select>
                  </label>
                </div>
              </div>

              {replicateComputation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  计算提示：{replicateComputation.error}
                </div>
              )}

              {replicateComputation.report && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>参数均值 ± 95% CI (n = {replicateComputation.report.parametric.n})</span>
                      <strong style={{ fontSize: 14.5, color: "#0f172a" }}>
                        {fmt(replicateComputation.report.parametric.mean, 4)} (%RSD {fmt(replicateComputation.report.parametric.rsdPercent, 2)}%)
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        95% CI: [{fmt(replicateComputation.report.parametric.ci95Mean[0], 4)}, {fmt(replicateComputation.report.parametric.ci95Mean[1], 4)}]
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>双侧 Grubbs G 离群检验 (ISO 5725-2)</span>
                      <strong
                        style={{
                          fontSize: 14.5,
                          color: replicateComputation.report.grubbs.isOutlier ? "#dc2626" : "#059669",
                        }}
                      >
                        G = {fmt(replicateComputation.report.grubbs.gStatistic, 4)} / G_crit ={" "}
                        {fmt(replicateComputation.report.grubbs.gCritical, 4)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        p = {fmtPValue(replicateComputation.report.grubbs.pValue)} · 可疑点 #{replicateComputation.report.grubbs.suspectIndex + 1} ({fmt(replicateComputation.report.grubbs.suspectValue, 4)})
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Dixon Q 极值比 ({replicateComputation.report.dixon?.ratioSymbol ?? "n > 30"})
                      </span>
                      {replicateComputation.report.dixon ? (
                        <>
                          <strong
                            style={{
                              fontSize: 14.5,
                              color: replicateComputation.report.dixon.isOutlier ? "#dc2626" : "#059669",
                            }}
                          >
                            Q = {fmt(replicateComputation.report.dixon.qStatistic, 4)} / Q_crit ={" "}
                            {fmt(replicateComputation.report.dixon.qCritical, 4)}
                          </strong>
                          <span style={{ fontSize: 11, color: "#475569" }}>
                            p = {fmtPValue(replicateComputation.report.dixon.pValue)} ·{" "}
                            {replicateComputation.report.dixon.isOutlier ? "检出极值离群" : "未超临界值"}
                          </span>
                        </>
                      ) : (
                        <strong style={{ fontSize: 13.5, color: "#64748b" }}>仅适用 n = 3..30</strong>
                      )}
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>ISO 13528 Huber M-稳健估计 &amp; MAD</span>
                      <strong style={{ fontSize: 14.5, color: "#1d4ed8" }}>
                        {fmt(replicateComputation.report.robust.huberLocation, 4)} (%RSD_H{" "}
                        {fmt(replicateComputation.report.robust.huberRsdPercent, 2)}%)
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Median = {fmt(replicateComputation.report.robust.median, 4)} · MAD_n ={" "}
                        {fmt(replicateComputation.report.robust.madScale, 4)}
                      </span>
                    </div>

                    {replicateComputation.report.horwitzRaw && (
                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          AOAC Horwitz / Thompson HorRat 审计
                        </span>
                        <strong
                          style={{
                            fontSize: 14.5,
                            color: replicateComputation.report.horwitzRaw.isAcceptable
                              ? "#059669"
                              : "#dc2626",
                          }}
                        >
                          HorRat = {fmt(replicateComputation.report.horwitzRaw.horRat, 3)} (限值 ≤{" "}
                          {replicateComputation.report.horwitzRaw.acceptableMax})
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          PRSD_R = {fmt(replicateComputation.report.horwitzRaw.targetPrsdRPercent, 2)}% · 稳健 HorRat ={" "}
                          {fmt(replicateComputation.report.horwitzRobust?.horRat, 3)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      background: "rgba(239, 246, 255, 0.85)",
                      border: "1px solid rgba(37, 99, 235, 0.18)",
                      fontSize: 12,
                      color: "#1e3a8a",
                    }}
                  >
                    <strong>计量学审计结论：</strong>
                    {replicateComputation.report.recommendation}
                  </div>

                  <div style={{ overflowX: "auto" }}>
                    <table style={tableStyle}>
                      <thead>
                        <tr>
                          <th style={thStyle}>序号</th>
                          <th style={thStyle}>测定值</th>
                          <th style={thStyle}>残差 (x_i - x̄)</th>
                          <th style={thStyle}>Iglewicz-Hoaglin 修正 z_MAD</th>
                          <th style={thStyle}>离群审计状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        {replicateComputation.values.map((val, idx) => {
                          const mz = replicateComputation.report!.robust.modifiedZScores[idx] ?? 0;
                          const isConsensus =
                            replicateComputation.report!.consensusOutlierIndices.includes(idx);
                          const isGrubbsSuspect =
                            replicateComputation.report!.grubbs.isOutlier &&
                            replicateComputation.report!.grubbs.suspectIndex === idx;
                          const isMadFlag =
                            replicateComputation.report!.robust.madOutlierIndices.includes(idx);

                          return (
                            <tr key={idx}>
                              <td style={tdStyle}>#{idx + 1}</td>
                              <td style={{ ...tdStyle, fontWeight: 600 }}>{fmt(val, 5)}</td>
                              <td style={tdStyle}>
                                {fmt(val - replicateComputation.report!.parametric.mean, 5)}
                              </td>
                              <td style={tdStyle}>{fmt(mz, 3)}</td>
                              <td style={tdStyle}>
                                {isConsensus ? (
                                  <span style={{ color: "#dc2626", fontWeight: 700 }}>
                                    Grubbs + Dixon 共识离群点
                                  </span>
                                ) : isGrubbsSuspect || isMadFlag ? (
                                  <span style={{ color: "#d97706", fontWeight: 600 }}>
                                    可疑极值 (|z_MAD| &gt; 3.5 或单检验显著)
                                  </span>
                                ) : (
                                  <span style={{ color: "#059669" }}>正常平行样</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: One-Way / Welch ANOVA + Post-Hoc + Seeded BCa Bootstrap
             ================================================================ */}
          {activeTab === "anova-bootstrap" && (
            <div data-testid="subtab-anova-bootstrap" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>一键实验预设：</span>
                {ANOVA_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    style={presetBtnStyle}
                    onClick={() => {
                      setAnovaText(preset.groupsText);
                      setAnovaAlpha(preset.alpha);
                      setBootSeed(preset.seed);
                      setBootGroupAIdx(0);
                      setBootGroupBIdx(1);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(260px, 1.2fr) minmax(260px, 1fr)",
                  gap: 12,
                }}
              >
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    多组平行样数据粘贴 (每行 `组名, v1, v2, v3...` 或双列 `组名, 数值` CSV/TSV)
                  </label>
                  <textarea
                    rows={5}
                    aria-label="ANOVA 多组平行样数据"
                    value={anovaText}
                    onChange={(e) => setAnovaText(e.currentTarget.value)}
                    style={textareaStyle}
                  />
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(115px, 1fr))",
                    gap: 8,
                    alignContent: "start",
                  }}
                >
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    族系显著性 α
                    <select
                      aria-label="ANOVA alpha"
                      value={anovaAlpha}
                      onChange={(e) => setAnovaAlpha(e.currentTarget.value)}
                      style={inputStyle}
                    >
                      <option value="0.05">0.05 (95% 同时置信)</option>
                      <option value="0.01">0.01 (99% 严格)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    事后多重比较分支
                    <select
                      aria-label="事后比较方法"
                      value={postHocMode}
                      onChange={(e) =>
                        setPostHocMode(
                          e.currentTarget.value as "auto" | "tukey-kramer" | "games-howell",
                        )
                      }
                      style={inputStyle}
                    >
                      <option value="auto">按 Brown-Forsythe 自动推荐</option>
                      <option value="tukey-kramer">Tukey-Kramer (同方差池化)</option>
                      <option value="games-howell">Games-Howell (异方差 Welch df)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    BCa 焦点组 1
                    <select
                      aria-label="BCa 焦点组 1"
                      value={bootGroupAIdx}
                      onChange={(e) => setBootGroupAIdx(Number(e.currentTarget.value))}
                      style={inputStyle}
                    >
                      {anovaComputation.groups.map((g, idx) => (
                        <option key={g.name} value={idx}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    BCa 焦点组 2
                    <select
                      aria-label="BCa 焦点组 2"
                      value={bootGroupBIdx}
                      onChange={(e) => setBootGroupBIdx(Number(e.currentTarget.value))}
                      style={inputStyle}
                    >
                      {anovaComputation.groups.map((g, idx) => (
                        <option key={g.name} value={idx}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    确定性随机种子 (Seed)
                    <input
                      type="text"
                      aria-label="BCa 随机种子"
                      value={bootSeed}
                      onChange={(e) => setBootSeed(e.currentTarget.value)}
                      style={inputStyle}
                    />
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    PRNG / 检验方向
                    <div style={{ display: "flex", gap: 4 }}>
                      <select
                        aria-label="PRNG 算法"
                        value={bootPrng}
                        onChange={(e) => setBootPrng(e.currentTarget.value as PrngAlgorithm)}
                        style={inputStyle}
                      >
                        <option value="xoshiro128ss">xoshiro128**</option>
                        <option value="mulberry32">mulberry32</option>
                      </select>
                      <select
                        aria-label="置换检验方向"
                        value={bootAlternative}
                        onChange={(e) =>
                          setBootAlternative(e.currentTarget.value as PermutationAlternative)
                        }
                        style={inputStyle}
                      >
                        <option value="two-sided">双侧</option>
                        <option value="greater">组1&gt;组2</option>
                        <option value="less">组1&lt;组2</option>
                      </select>
                    </div>
                  </label>
                </div>
              </div>

              {anovaComputation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  计算提示：{anovaComputation.error}
                </div>
              )}

              {anovaComputation.report && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Brown-Forsythe 方差齐性诊断
                      </span>
                      <strong
                        style={{
                          fontSize: 14,
                          color: anovaComputation.report.homogeneity.heteroscedastic
                            ? "#d97706"
                            : "#059669",
                        }}
                      >
                        F = {fmt(anovaComputation.report.homogeneity.fStatistic, 3)} (p ={" "}
                        {fmtPValue(anovaComputation.report.homogeneity.pValue)})
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        s²_max/s²_min = {fmt(anovaComputation.report.homogeneity.maxToMinVarianceRatio, 2)} · 推荐{" "}
                        {anovaComputation.report.recommendedPostHoc}
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Classic One-Way ANOVA (df = {anovaComputation.report.classicAnova.dfBetween},{" "}
                        {anovaComputation.report.classicAnova.dfWithin})
                      </span>
                      <strong style={{ fontSize: 14, color: "#0f172a" }}>
                        F = {fmt(anovaComputation.report.classicAnova.fStatistic, 3)} (p ={" "}
                        {fmtPValue(anovaComputation.report.classicAnova.pValue)})
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        η² = {fmt(anovaComputation.report.classicAnova.eta2, 3)} · ω² ={" "}
                        {fmt(anovaComputation.report.classicAnova.omega2Clamped, 3)} · Cohen&apos;s f ={" "}
                        {fmt(anovaComputation.report.classicAnova.cohensF, 3)}
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Welch 异方差 ANOVA (df₂ = {fmt(anovaComputation.report.welchAnova?.dfWithin, 2)})
                      </span>
                      {anovaComputation.report.welchAnova ? (
                        <>
                          <strong style={{ fontSize: 14, color: "#1d4ed8" }}>
                            F&apos; = {fmt(anovaComputation.report.welchAnova.fPrime, 3)} (p ={" "}
                            {fmtPValue(anovaComputation.report.welchAnova.pValue)})
                          </strong>
                          <span style={{ fontSize: 11, color: "#475569" }}>
                            加权总均值 = {fmt(anovaComputation.report.welchAnova.weightedGrandMean, 4)}
                          </span>
                        </>
                      ) : (
                        <strong style={{ fontSize: 13, color: "#64748b" }}>存在零方差组</strong>
                      )}
                    </div>

                    {anovaComputation.pairBootstrap && anovaComputation.pairLabels && (
                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Seeded BCa &amp; 置换检验 ({anovaComputation.pairLabels[0]} vs{" "}
                          {anovaComputation.pairLabels[1]})
                        </span>
                        <strong style={{ fontSize: 14, color: "#0f172a" }}>
                          Δ = {fmt(anovaComputation.pairBootstrap.meanDifferenceBca.pointEstimate, 4)} [
                          {fmt(anovaComputation.pairBootstrap.meanDifferenceBca.ciLow, 3)},{" "}
                          {fmt(anovaComputation.pairBootstrap.meanDifferenceBca.ciHigh, 3)}]
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          {anovaComputation.pairBootstrap.permutationTest.mode} p ={" "}
                          {fmtPValue(anovaComputation.pairBootstrap.permutationTest.pValue)} · Hedges&apos; g ={" "}
                          {fmt(anovaComputation.pairBootstrap.effectSize.hedgesG, 3)} (
                          {anovaComputation.pairBootstrap.effectSize.magnitude})
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Group Summary + 1-Sample BCa Table */}
                  <div style={{ overflowX: "auto" }}>
                    <table style={tableStyle}>
                      <thead>
                        <tr>
                          <th style={thStyle}>实验组</th>
                          <th style={thStyle}>n</th>
                          <th style={thStyle}>均值 ± SD</th>
                          <th style={thStyle}>Student-t 95% CI</th>
                          <th style={thStyle}>Seeded BCa 置信区间 (z₀ / â)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {anovaComputation.report.groups.map((grp) => {
                          const bca = anovaComputation.groupBcaMap[grp.name];
                          return (
                            <tr key={grp.name}>
                              <td style={{ ...tdStyle, fontWeight: 650 }}>{grp.name}</td>
                              <td style={tdStyle}>{grp.n}</td>
                              <td style={tdStyle}>
                                {fmt(grp.mean, 4)} ± {fmt(grp.sd, 4)}
                              </td>
                              <td style={tdStyle}>
                                [{fmt(grp.ciLower, 4)}, {fmt(grp.ciUpper, 4)}]
                              </td>
                              <td style={tdStyle}>
                                {bca
                                  ? `[${fmt(bca.ciLow, 4)}, ${fmt(bca.ciHigh, 4)}] (z₀=${fmt(bca.z0, 3)}, â=${fmt(bca.acceleration, 3)})`
                                  : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Pairwise Post-Hoc Comparisons Table */}
                  {(() => {
                    const activeBranch =
                      postHocMode === "auto"
                        ? anovaComputation.report!.recommendedPostHoc
                        : postHocMode;
                    const pairs: readonly PairwiseComparisonResult[] =
                      activeBranch === "games-howell" && anovaComputation.report!.gamesHowell
                        ? anovaComputation.report!.gamesHowell
                        : anovaComputation.report!.tukeyKramer;

                    return (
                      <div style={{ overflowX: "auto" }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 650,
                            color: "#1e3a8a",
                            marginBottom: 6,
                          }}
                        >
                          成对同时多重比较 ({activeBranch === "games-howell" ? "Games-Howell 异方差" : "Tukey-Kramer 同方差"})
                        </div>
                        <table style={tableStyle}>
                          <thead>
                            <tr>
                              <th style={thStyle}>对比组 (A - B)</th>
                              <th style={thStyle}>均值差 Δ</th>
                              <th style={thStyle}>Studentized q (q_crit)</th>
                              <th style={thStyle}>df</th>
                              <th style={thStyle}>校正 p_adj</th>
                              <th style={thStyle}>同时置信区间</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pairs.map((pair) => (
                              <tr key={`${pair.groupA}-${pair.groupB}`}>
                                <td style={{ ...tdStyle, fontWeight: 600 }}>
                                  {pair.groupA} vs {pair.groupB}
                                </td>
                                <td style={tdStyle}>{fmt(pair.meanDiff, 4)}</td>
                                <td style={tdStyle}>
                                  {fmt(pair.qStatistic, 3)} ({fmt(pair.qCritical, 3)})
                                </td>
                                <td style={tdStyle}>{fmt(pair.df, 2)}</td>
                                <td
                                  style={{
                                    ...tdStyle,
                                    fontWeight: 650,
                                    color: pair.significant ? "#1d4ed8" : "#64748b",
                                  }}
                                >
                                  {fmtPValue(pair.pAdjusted)} {pair.significant ? "★ 显著" : "ns"}
                                </td>
                                <td style={tdStyle}>
                                  [{fmt(pair.ciLower, 4)}, {fmt(pair.ciUpper, 4)}]
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: Weighted Calibration (1, 1/x, 1/x²), Mandel & LOF F-Test
             ================================================================ */}
          {activeTab === "weighted-calibration" && (
            <div data-testid="subtab-weighted-calibration" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>一键实验预设：</span>
                {CALIBRATION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    style={presetBtnStyle}
                    onClick={() => {
                      setCalStandardsText(preset.standardsText);
                      setCalUnknownsText(preset.unknownsText);
                      setCalWeightingMode(preset.weightingMode);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(240px, 1.2fr) minmax(200px, 0.85fr) minmax(180px, 0.75fr)",
                  gap: 12,
                }}
              >
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    标准曲线点粘贴 (`浓度, 响应值`，含平行浓度点自动启用失拟 LOF F 检验)
                  </label>
                  <textarea
                    rows={6}
                    aria-label="标准曲线浓度与响应数据"
                    value={calStandardsText}
                    onChange={(e) => setCalStandardsText(e.currentTarget.value)}
                    style={textareaStyle}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    待测未知样响应 (每行 1 个未知样，可填多个平行响应)
                  </label>
                  <textarea
                    rows={6}
                    aria-label="未知样响应数据"
                    value={calUnknownsText}
                    onChange={(e) => setCalUnknownsText(e.currentTarget.value)}
                    style={textareaStyle}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    加权权重策略 (Almeida 准则)
                    <select
                      aria-label="标曲权重策略"
                      value={calWeightingMode}
                      onChange={(e) =>
                        setCalWeightingMode(
                          e.currentTarget.value as "auto" | CalibrationWeightingScheme,
                        )
                      }
                      style={inputStyle}
                    >
                      <option value="auto">自动优选 min Σ|%RE| (Almeida)</option>
                      {CALIBRATION_WEIGHTING_SCHEMES.map((scheme) => (
                        <option key={scheme} value={scheme}>
                          固定权重 w = {scheme}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    显著性水平 α
                    <select
                      aria-label="标曲检验 alpha"
                      value={calAlpha}
                      onChange={(e) => setCalAlpha(e.currentTarget.value)}
                      style={inputStyle}
                    >
                      <option value="0.05">0.05 (95% CI)</option>
                      <option value="0.01">0.01 (ISO 8466 严格 99%)</option>
                    </select>
                  </label>
                </div>
              </div>

              {calibrationComputation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  计算提示：{calibrationComputation.error}
                </div>
              )}

              {calibrationComputation.suite && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        当前加权模型 (推荐 w ={" "}
                        {calibrationComputation.suite.weightingComparison.recommendedWeighting})
                      </span>
                      <strong style={{ fontSize: 14, color: "#1d4ed8" }}>
                        w = {calibrationComputation.suite.selectedWeighting} · R² ={" "}
                        {calibrationComputation.suite.selectedModel.rSquared.toFixed(5)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        y = {fmt(calibrationComputation.suite.selectedModel.intercept, 4)} +{" "}
                        {fmt(calibrationComputation.suite.selectedModel.slope, 4)}·x
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        FDA / EMA ICH M10 准确度审计
                      </span>
                      <strong
                        style={{
                          fontSize: 14,
                          color: calibrationComputation.suite.selectedModel
                            .passesIchM10SeventyFivePercentRule
                            ? "#059669"
                            : "#dc2626",
                        }}
                      >
                        Σ|%RE| = {fmt(calibrationComputation.suite.selectedModel.sumAbsPercentRe, 2)}%
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        LLOQ max |%RE| ={" "}
                        {fmt(calibrationComputation.suite.selectedModel.maxAbsPercentReAtLloq, 2)}% ·{" "}
                        {calibrationComputation.suite.selectedModel.passingPointCount}/
                        {calibrationComputation.suite.selectedModel.n} 点达标
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        ISO 8466-1 Mandel 二次曲率检验
                      </span>
                      {calibrationComputation.suite.mandelTest ? (
                        <>
                          <strong
                            style={{
                              fontSize: 14,
                              color: calibrationComputation.suite.mandelTest.isLinear
                                ? "#059669"
                                : "#dc2626",
                            }}
                          >
                            F = {fmt(calibrationComputation.suite.mandelTest.fStatistic, 3)} (p ={" "}
                            {fmtPValue(calibrationComputation.suite.mandelTest.pValue)})
                          </strong>
                          <span style={{ fontSize: 11, color: "#475569" }}>
                            {calibrationComputation.suite.mandelTest.isLinear
                              ? "无显著二次弯曲 (线性成立)"
                              : "检出显著二次弯曲 (c₂ ≠ 0)"}
                          </span>
                        </>
                      ) : (
                        <strong style={{ fontSize: 13, color: "#64748b" }}>需 ≥ 3 浓度水平且 n ≥ 4</strong>
                      )}
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        纯误差 vs 失拟 (Lack-of-Fit) F 检验
                      </span>
                      {calibrationComputation.suite.lackOfFitTest ? (
                        <>
                          <strong
                            style={{
                              fontSize: 14,
                              color: calibrationComputation.suite.lackOfFitTest.isLinearModelAdequate
                                ? "#059669"
                                : "#dc2626",
                            }}
                          >
                            F_LOF = {fmt(calibrationComputation.suite.lackOfFitTest.fStatistic, 3)} (p ={" "}
                            {fmtPValue(calibrationComputation.suite.lackOfFitTest.pValue)})
                          </strong>
                          <span style={{ fontSize: 11, color: "#475569" }}>
                            df = ({calibrationComputation.suite.lackOfFitTest.dfLackOfFit},{" "}
                            {calibrationComputation.suite.lackOfFitTest.dfPureError}) ·{" "}
                            {calibrationComputation.suite.lackOfFitTest.isLinearModelAdequate
                              ? "线性模型充足"
                              : "显著失拟"}
                          </span>
                        </>
                      ) : (
                        <strong style={{ fontSize: 13, color: "#64748b" }}>需至少 1 个水平含平行样</strong>
                      )}
                    </div>
                  </div>

                  {calibrationComputation.svgUri && (
                    <div
                      style={{
                        borderRadius: 12,
                        border: "1px solid rgba(37, 99, 235, 0.14)",
                        background: "#ffffff",
                        padding: 8,
                      }}
                    >
                      <img
                        alt="Weighted Calibration Curve and Percent Relative Error Plot"
                        src={calibrationComputation.svgUri}
                        style={{ width: "100%", height: "auto", display: "block" }}
                      />
                    </div>
                  )}

                  {/* Weighting Ranking Comparison Table */}
                  <div style={{ overflowX: "auto" }}>
                    <table style={tableStyle}>
                      <thead>
                        <tr>
                          <th style={thStyle}>排序</th>
                          <th style={thStyle}>权重 w_i</th>
                          <th style={thStyle}>Σ|%RE|</th>
                          <th style={thStyle}>LLOQ 最大 |%RE|</th>
                          <th style={thStyle}>其余点最大 |%RE|</th>
                          <th style={thStyle}>加权 R²</th>
                          <th style={thStyle}>ICH M10 75% 准则</th>
                        </tr>
                      </thead>
                      <tbody>
                        {calibrationComputation.suite.weightingComparison.rankings.map((entry) => (
                          <tr key={entry.weighting}>
                            <td style={tdStyle}>#{entry.rank}</td>
                            <td style={{ ...tdStyle, fontWeight: 700 }}>{entry.weighting}</td>
                            <td style={tdStyle}>{fmt(entry.sumAbsPercentRe, 2)}%</td>
                            <td style={tdStyle}>{fmt(entry.maxAbsPercentReAtLloq, 2)}%</td>
                            <td style={tdStyle}>{fmt(entry.maxAbsPercentReElsewhere, 2)}%</td>
                            <td style={tdStyle}>{entry.rSquared.toFixed(5)}</td>
                            <td
                              style={{
                                ...tdStyle,
                                fontWeight: 650,
                                color: entry.passesIchM10SeventyFivePercentRule
                                  ? "#059669"
                                  : "#dc2626",
                              }}
                            >
                              {entry.passesIchM10SeventyFivePercentRule ? "通过 (PASS)" : "未通过"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Inverse Prediction of Unknown Samples */}
                  {calibrationComputation.suite.unknownPredictions.length > 0 && (
                    <div style={{ overflowX: "auto" }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 650,
                          color: "#1e3a8a",
                          marginBottom: 6,
                        }}
                      >
                        未知样品逆向浓度预测 (ISO 8466-1 异方差 95% CI &amp; 精确 Fieller 置信区间)
                      </div>
                      <table style={tableStyle}>
                        <thead>
                          <tr>
                            <th style={thStyle}>样品</th>
                            <th style={thStyle}>平均响应 y̅₀ (平行数 k)</th>
                            <th style={thStyle}>反算浓度 x̂₀ ± SE</th>
                            <th style={thStyle}>ISO 8466-1 95% CI</th>
                            <th style={thStyle}>Fieller 精确 95% CI (g)</th>
                            <th style={thStyle}>量程核查</th>
                          </tr>
                        </thead>
                        <tbody>
                          {calibrationComputation.suite.unknownPredictions.map((pred, idx) => (
                            <tr key={idx}>
                              <td style={{ ...tdStyle, fontWeight: 600 }}>Unknown #{idx + 1}</td>
                              <td style={tdStyle}>
                                {fmt(pred.meanUnknownResponse, 4)} (k = {pred.replicateCount})
                              </td>
                              <td style={tdStyle}>
                                {fmt(pred.predictedConcentration, 4)} ± {fmt(pred.standardError, 4)}
                              </td>
                              <td style={tdStyle}>
                                {pred.ci95
                                  ? `[${fmt(pred.ci95[0], 4)}, ${fmt(pred.ci95[1], 4)}]`
                                  : "—"}
                              </td>
                              <td style={tdStyle}>
                                {pred.fiellerCi95
                                  ? `[${fmt(pred.fiellerCi95[0], 4)}, ${fmt(pred.fiellerCi95[1], 4)}] (g=${fmt(pred.fiellerG95, 4)})`
                                  : "—"}
                              </td>
                              <td
                                style={{
                                  ...tdStyle,
                                  color: pred.isWithinCalibrationRange ? "#059669" : "#d97706",
                                  fontWeight: 600,
                                }}
                              >
                                {pred.isWithinCalibrationRange ? "LLOQ..ULOQ 内" : "超量程外推"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: Deming Orthogonal Regression & Bland-Altman Agreement
             ================================================================ */}
          {activeTab === "deming-bland-altman" && (
            <div data-testid="subtab-deming-bland-altman" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>一键实验预设：</span>
                {METHOD_COMP_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    style={presetBtnStyle}
                    onClick={() => {
                      setCompPairsText(preset.pairsText);
                      setCompDelta(preset.delta);
                      setCompMaxAllowDiff(preset.maxAllowableDiff);
                      setCompDecisionLevels(preset.decisionLevels);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(250px, 1.15fr) minmax(260px, 1fr)",
                  gap: 12,
                }}
              >
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    配对方法测定数据粘贴 (`SampleID, 参比法 X, 待评法 Y` 或双列 `X, Y`，n ≥ 3)
                  </label>
                  <textarea
                    rows={6}
                    aria-label="配对方法比对数据"
                    value={compPairsText}
                    onChange={(e) => setCompPairsText(e.currentTarget.value)}
                    style={textareaStyle}
                  />
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(115px, 1fr))",
                    gap: 8,
                    alignContent: "start",
                  }}
                >
                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    误差方差比 δ = σ_y²/σ_x²
                    <input
                      type="number"
                      step="any"
                      aria-label="Deming 误差方差比 delta"
                      value={compDelta}
                      onChange={(e) => setCompDelta(e.currentTarget.value)}
                      style={inputStyle}
                    />
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    最大允许分析误差 Δ_max
                    <input
                      type="number"
                      step="any"
                      aria-label="最大允许误差"
                      value={compMaxAllowDiff}
                      onChange={(e) => setCompMaxAllowDiff(e.currentTarget.value)}
                      style={inputStyle}
                    />
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    Bland-Altman 差值方向
                    <select
                      aria-label="Bland-Altman 差值方向"
                      value={compDiffDir}
                      onChange={(e) =>
                        setCompDiffDir(e.currentTarget.value as BlandAltmanDifferenceDirection)
                      }
                      style={inputStyle}
                    >
                      <option value="y-minus-x">d = Y - X (待评减参比)</option>
                      <option value="x-minus-y">d = X - Y (参比减待评)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    Linnet Jackknife 自由度
                    <select
                      aria-label="Jackknife 自由度"
                      value={compDfMode}
                      onChange={(e) =>
                        setCompDfMode(e.currentTarget.value as JackknifeDegreesOfFreedomMode)
                      }
                      style={inputStyle}
                    >
                      <option value="n-2">df = n - 2 (CLSI EP09)</option>
                      <option value="n-1">df = n - 1 (Tukey 单样本)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    显著性水平 α
                    <select
                      aria-label="方法比对 alpha"
                      value={compAlpha}
                      onChange={(e) => setCompAlpha(e.currentTarget.value)}
                      style={inputStyle}
                    >
                      <option value="0.05">0.05 (95% CI &amp; ±1.96 SD)</option>
                      <option value="0.01">0.01 (99% CI)</option>
                    </select>
                  </label>

                  <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                    关键医学/工艺判定浓度 X_c
                    <input
                      type="text"
                      aria-label="关键判定浓度水平"
                      value={compDecisionLevels}
                      onChange={(e) => setCompDecisionLevels(e.currentTarget.value)}
                      style={inputStyle}
                    />
                  </label>
                </div>
              </div>

              {methodCompComputation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "#fef2f2",
                    border: "1px solid #fecaca",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  计算提示：{methodCompComputation.error}
                </div>
              )}

              {methodCompComputation.result && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Deming 斜率 β₁ (Linnet Jackknife 95% CI)
                      </span>
                      <strong
                        style={{
                          fontSize: 14,
                          color: methodCompComputation.result.deming.unitSlopeInCi
                            ? "#059669"
                            : "#dc2626",
                        }}
                      >
                        {fmt(methodCompComputation.result.deming.slope, 4)} [
                        {fmt(methodCompComputation.result.deming.slopeCi[0], 4)},{" "}
                        {fmt(methodCompComputation.result.deming.slopeCi[1], 4)}]
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        OLS 斜率 = {fmt(methodCompComputation.result.deming.olsSlope, 4)} ·{" "}
                        {methodCompComputation.result.deming.unitSlopeInCi
                          ? "1 ∈ CI (无比例偏差)"
                          : "检出显著比例偏差"}
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Deming 截距 β₀ (Jackknife 95% CI)
                      </span>
                      <strong
                        style={{
                          fontSize: 14,
                          color: methodCompComputation.result.deming.zeroInterceptInCi
                            ? "#059669"
                            : "#dc2626",
                        }}
                      >
                        {fmt(methodCompComputation.result.deming.intercept, 4)} [
                        {fmt(methodCompComputation.result.deming.interceptCi[0], 4)},{" "}
                        {fmt(methodCompComputation.result.deming.interceptCi[1], 4)}]
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        σ̂_x = {fmt(methodCompComputation.result.deming.estimatedSigmaX, 4)}, σ̂_y ={" "}
                        {fmt(methodCompComputation.result.deming.estimatedSigmaY, 4)}
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Bland-Altman 平均偏倚 &amp; 一致性界限 LoA
                      </span>
                      <strong style={{ fontSize: 14, color: "#0f172a" }}>
                        Bias = {fmt(methodCompComputation.result.blandAltman.meanBias, 4)} (p ={" "}
                        {fmtPValue(methodCompComputation.result.blandAltman.pairedPValue)})
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        LoA: [{fmt(methodCompComputation.result.blandAltman.lowerLoA, 4)},{" "}
                        {fmt(methodCompComputation.result.blandAltman.upperLoA, 4)}]
                      </span>
                    </div>

                    <div style={kpiCardStyle}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        CLSI EP09 方法一致性综合判定
                      </span>
                      <strong
                        style={{
                          fontSize: 14,
                          color:
                            methodCompComputation.result.classification === "equivalent"
                              ? "#059669"
                              : "#dc2626",
                        }}
                      >
                        {methodCompComputation.result.classification}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        趋势斜率 p = {fmtPValue(methodCompComputation.result.blandAltman.trend.pValue)} ·{" "}
                        {methodCompComputation.result.blandAltman.withinLoACount}/
                        {methodCompComputation.result.blandAltman.n} 点位于 LoA 内
                      </span>
                    </div>
                  </div>

                  {methodCompComputation.svgUri && (
                    <div
                      style={{
                        borderRadius: 12,
                        border: "1px solid rgba(37, 99, 235, 0.14)",
                        background: "#ffffff",
                        padding: 8,
                      }}
                    >
                      <img
                        alt="Deming Orthogonal Regression and Bland-Altman Agreement Plot"
                        src={methodCompComputation.svgUri}
                        style={{ width: "100%", height: "auto", display: "block" }}
                      />
                    </div>
                  )}

                  {methodCompComputation.result.deming.decisionLevelEstimates.length > 0 && (
                    <div style={{ overflowX: "auto" }}>
                      <table style={tableStyle}>
                        <thead>
                          <tr>
                            <th style={thStyle}>判定浓度 X_c</th>
                            <th style={thStyle}>预测值 Ŷ_c (95% Jackknife CI)</th>
                            <th style={thStyle}>系统偏差 Ŷ_c - X_c (95% CI)</th>
                            <th style={thStyle}>相对偏差 %</th>
                            <th style={thStyle}>零偏倚检验</th>
                          </tr>
                        </thead>
                        <tbody>
                          {methodCompComputation.result.deming.decisionLevelEstimates.map((est) => (
                            <tr key={est.xLevel}>
                              <td style={{ ...tdStyle, fontWeight: 650 }}>{fmt(est.xLevel, 4)}</td>
                              <td style={tdStyle}>
                                {fmt(est.predictedY, 4)} [{fmt(est.predictedYCi[0], 4)},{" "}
                                {fmt(est.predictedYCi[1], 4)}]
                              </td>
                              <td style={tdStyle}>
                                {fmt(est.systematicBias, 4)} [{fmt(est.systematicBiasCi[0], 4)},{" "}
                                {fmt(est.systematicBiasCi[1], 4)}]
                              </td>
                              <td style={tdStyle}>{fmt(est.percentBias, 2)}%</td>
                              <td
                                style={{
                                  ...tdStyle,
                                  fontWeight: 600,
                                  color: est.zeroBiasAtLevelInCi ? "#059669" : "#dc2626",
                                }}
                              >
                                {est.zeroBiasAtLevelInCi ? "无显著偏差" : "存在显著偏差"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 5: ISO GUM Uncertainty Propagation & Shewhart/EWMA QC SVG
             ================================================================ */}
          {activeTab === "gum-qc-chart" && (
            <div data-testid="subtab-gum-qc-chart" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>一键实验预设：</span>
                {GUM_QC_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    style={presetBtnStyle}
                    onClick={() => {
                      setGumModelKind(preset.gumModelKind);
                      setGumScaleFactor(preset.gumScaleFactor);
                      setGumComponentsText(preset.gumText);
                      setQcObsText(preset.qcText);
                      setQcTargetMean(preset.qcTargetMean);
                      setQcTargetSd(preset.qcTargetSd);
                      setQcCertifiedVal(preset.qcCertifiedValue);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {/* Part A: ISO GUM & JCGM 101 Monte Carlo Uncertainty Budget */}
              <div
                style={{
                  borderRadius: 12,
                  border: "1px solid rgba(37, 99, 235, 0.16)",
                  background: "rgba(255, 255, 255, 0.82)",
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a" }}>
                  A. ISO/IEC Guide 98-3 (GUM) &amp; JCGM 101 蒙特卡洛测量不确定度传播预算
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(280px, 1.35fr) minmax(240px, 1fr)",
                    gap: 12,
                  }}
                >
                  <div>
                    <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      分量表 (`名称, 名义值, 不确定度, std|halfWidth|expanded, 分布, df, 幂指数或灵敏系数, 单位`)
                    </label>
                    <textarea
                      rows={6}
                      aria-label="ISO GUM 不确定度分量表"
                      value={gumComponentsText}
                      onChange={(e) => setGumComponentsText(e.currentTarget.value)}
                      style={textareaStyle}
                    />
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(2, minmax(110px, 1fr))",
                      gap: 8,
                      alignContent: "start",
                    }}
                  >
                    <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                      测量方程类型
                      <select
                        aria-label="ISO GUM 模型类型"
                        value={gumModelKind}
                        onChange={(e) => setGumModelKind(e.currentTarget.value as GumModelKind)}
                        style={inputStyle}
                      >
                        <option value="power_product">幂乘定量模型 y = k·∏ x_i^(e_i)</option>
                        <option value="linear_sensitivity">线性灵敏系数 c_i = ∂f/∂x_i</option>
                      </select>
                    </label>

                    <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                      比例常数 k (幂乘模式)
                      <input
                        type="number"
                        step="any"
                        aria-label="幂乘比例常数"
                        value={gumScaleFactor}
                        onChange={(e) => setGumScaleFactor(e.currentTarget.value)}
                        style={inputStyle}
                      />
                    </label>

                    <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                      数值微分阶数
                      <select
                        aria-label="数值微分方法"
                        value={gumFdMethod}
                        onChange={(e) =>
                          setGumFdMethod(e.currentTarget.value as FiniteDifferenceMethod)
                        }
                        style={inputStyle}
                      >
                        <option value="richardson4">4 阶 Richardson 外推</option>
                        <option value="central">2 阶中心差分</option>
                        <option value="gum_u_step">ISO GUM 5.1.3 ±u_i 步长</option>
                      </select>
                    </label>

                    <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                      包含概率 p
                      <select
                        aria-label="GUM 包含概率"
                        value={gumConfidence}
                        onChange={(e) => setGumConfidence(e.currentTarget.value)}
                        style={inputStyle}
                      >
                        <option value="0.95">0.95 (95% 扩展不确定度)</option>
                        <option value="0.99">0.99 (99% 扩展不确定度)</option>
                      </select>
                    </label>

                    <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                      JCGM 101 试验数 M
                      <input
                        type="number"
                        aria-label="JCGM 101 蒙特卡洛试验数"
                        value={gumMcTrials}
                        onChange={(e) => setGumMcTrials(e.currentTarget.value)}
                        style={inputStyle}
                      />
                    </label>

                    <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                      JCGM 101 种子
                      <input
                        type="number"
                        aria-label="JCGM 101 种子"
                        value={gumMcSeed}
                        onChange={(e) => setGumMcSeed(e.currentTarget.value)}
                        style={inputStyle}
                      />
                    </label>
                  </div>
                </div>

                {gumComputation.error && (
                  <div
                    role="alert"
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "#fef2f2",
                      color: "#b91c1c",
                      fontSize: 12,
                    }}
                  >
                    GUM 计算提示：{gumComputation.error}
                  </div>
                )}

                {gumComputation.result && (
                  <>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>被测量最佳估计值 y ± u_c</span>
                        <strong style={{ fontSize: 14, color: "#0f172a" }}>
                          {fmt(gumComputation.result.measurandValue, 4)} ±{" "}
                          {fmt(gumComputation.result.uc, 4)}
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          相对标准不确定度 u_rel ={" "}
                          {gumComputation.result.relativeCombinedUncertainty !== undefined
                            ? `${fmt(gumComputation.result.relativeCombinedUncertainty * 100, 3)}%`
                            : "—"}
                        </span>
                      </div>

                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          扩展不确定度 U_95 (k_95 = {fmt(gumComputation.result.k95, 3)})
                        </span>
                        <strong style={{ fontSize: 14, color: "#1d4ed8" }}>
                          ±{fmt(gumComputation.result.U95, 4)} (ν_eff ={" "}
                          {fmt(gumComputation.result.dfEff, 1)})
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          [{fmt(gumComputation.result.interval95[0], 4)},{" "}
                          {fmt(gumComputation.result.interval95[1], 4)}]
                        </span>
                      </div>

                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>主导不确定度来源</span>
                        <strong style={{ fontSize: 14, color: "#0f172a" }}>
                          {gumComputation.result.dominantContributor ?? "—"}
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          共 {gumComputation.result.budget.length} 项输入分量
                        </span>
                      </div>

                      {gumComputation.result.monteCarlo && (
                        <div style={kpiCardStyle}>
                          <span style={{ fontSize: 11, color: "#64748b" }}>
                            JCGM 101 蒙特卡洛核验 (M = {gumComputation.result.monteCarlo.trials})
                          </span>
                          <strong
                            style={{
                              fontSize: 14,
                              color: gumComputation.result.monteCarlo.isGumValidatedByMonteCarlo
                                ? "#059669"
                                : "#d97706",
                            }}
                          >
                            {gumComputation.result.monteCarlo.isGumValidatedByMonteCarlo
                              ? "GUM 线性传播通过 JCGM 101 验证"
                              : "存在非线性偏移 (优先采用 MC 区间)"}
                          </strong>
                          <span style={{ fontSize: 11, color: "#475569" }}>
                            最短区间: [{fmt(gumComputation.result.monteCarlo.shortestInterval[0], 4)},{" "}
                            {fmt(gumComputation.result.monteCarlo.shortestInterval[1], 4)}]
                          </span>
                        </div>
                      )}
                    </div>

                    {gumComputation.paretoSvgUri && (
                      <div
                        style={{
                          borderRadius: 10,
                          border: "1px solid rgba(37, 99, 235, 0.12)",
                          background: "#ffffff",
                          padding: 6,
                        }}
                      >
                        <img
                          alt="ISO GUM Variance Contribution Pareto Chart"
                          src={gumComputation.paretoSvgUri}
                          style={{ width: "100%", height: "auto", display: "block" }}
                        />
                      </div>
                    )}

                    <div style={{ overflowX: "auto" }}>
                      <table style={tableStyle}>
                        <thead>
                          <tr>
                            <th style={thStyle}>分量</th>
                            <th style={thStyle}>名义值</th>
                            <th style={thStyle}>分布 (除数)</th>
                            <th style={thStyle}>标准不确定度 u(x_i)</th>
                            <th style={thStyle}>灵敏系数 c_i</th>
                            <th style={thStyle}>|c_i|·u_i</th>
                            <th style={thStyle}>方差贡献 %</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gumComputation.result.budget.map((row) => (
                            <tr key={row.index}>
                              <td style={{ ...tdStyle, fontWeight: 650 }}>
                                {row.name} {row.unit ? `(${row.unit})` : ""}
                              </td>
                              <td style={tdStyle}>{fmt(row.value, 5)}</td>
                              <td style={tdStyle}>
                                {row.distribution} (÷{fmt(row.divisor, 3)})
                              </td>
                              <td style={tdStyle}>{fmt(row.standardUncertainty, 5)}</td>
                              <td style={tdStyle}>{fmt(row.sensitivityCoefficient, 4)}</td>
                              <td style={tdStyle}>{fmt(row.uncertaintyContribution, 5)}</td>
                              <td style={{ ...tdStyle, fontWeight: 650, color: "#1d4ed8" }}>
                                {row.percentVarianceContribution.toFixed(2)}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              {/* Part B: Shewhart / EWMA / Tabular CUSUM & Western-Electric Multi-Rule QC Chart */}
              <div
                style={{
                  borderRadius: 12,
                  border: "1px solid rgba(37, 99, 235, 0.16)",
                  background: "rgba(255, 255, 255, 0.82)",
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a" }}>
                  B. Shewhart (Levey-Jennings) / EWMA / CUSUM 与 Western-Electric / Westgard 多规则质控图
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(250px, 1.15fr) minmax(260px, 1fr)",
                    gap: 12,
                  }}
                >
                  <div>
                    <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>
                      质控批次序列粘贴 (`RunLabel, Value` 或纯数值序列)
                    </label>
                    <textarea
                      rows={6}
                      aria-label="质控批次序列数据"
                      value={qcObsText}
                      onChange={(e) => setQcObsText(e.currentTarget.value)}
                      style={textareaStyle}
                    />
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(3, minmax(85px, 1fr))",
                        gap: 8,
                      }}
                    >
                      <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                        目标中心线 CL
                        <input
                          type="number"
                          step="any"
                          aria-label="QC 目标均值"
                          value={qcTargetMean}
                          onChange={(e) => setQcTargetMean(e.currentTarget.value)}
                          style={inputStyle}
                        />
                      </label>

                      <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                        目标标准差 σ
                        <input
                          type="number"
                          step="any"
                          aria-label="QC 目标标准差"
                          value={qcTargetSd}
                          onChange={(e) => setQcTargetSd(e.currentTarget.value)}
                          style={inputStyle}
                        />
                      </label>

                      <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                        CRM 认定真值
                        <input
                          type="number"
                          step="any"
                          aria-label="CRM 认定真值"
                          value={qcCertifiedVal}
                          onChange={(e) => setQcCertifiedVal(e.currentTarget.value)}
                          style={inputStyle}
                        />
                      </label>

                      <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                        基线 σ 估计器
                        <select
                          aria-label="QC 标准差估计器"
                          value={qcSdEstimator}
                          onChange={(e) =>
                            setQcSdEstimator(e.currentTarget.value as SdEstimatorMethod)
                          }
                          style={inputStyle}
                        >
                          <option value="sample">样本 SD (s)</option>
                          <option value="unbiased-sample">c₄ 无偏 SD</option>
                          <option value="moving-range">移动极差 MR/d₂</option>
                        </select>
                      </label>

                      <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                        EWMA 权重 λ
                        <input
                          type="number"
                          step="0.05"
                          aria-label="EWMA lambda"
                          value={qcEwmaLambda}
                          onChange={(e) => setQcEwmaLambda(e.currentTarget.value)}
                          style={inputStyle}
                        />
                      </label>

                      <label style={{ fontSize: 11.5, fontWeight: 600 }}>
                        CUSUM (k / h)
                        <div style={{ display: "flex", gap: 4 }}>
                          <input
                            type="number"
                            step="0.1"
                            aria-label="CUSUM k"
                            value={qcCusumK}
                            onChange={(e) => setQcCusumK(e.currentTarget.value)}
                            style={inputStyle}
                          />
                          <input
                            type="number"
                            step="0.5"
                            aria-label="CUSUM h"
                            value={qcCusumH}
                            onChange={(e) => setQcCusumH(e.currentTarget.value)}
                            style={inputStyle}
                          />
                        </div>
                      </label>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: "#334155" }}>
                        激活判异规则：
                      </span>
                      {ALL_QC_RULE_CODES.map((rule) => (
                        <label
                          key={rule}
                          style={{
                            fontSize: 11.5,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={qcEnabledRules.includes(rule)}
                            onChange={() => toggleQcRule(rule)}
                          />
                          <span>{rule}</span>
                        </label>
                      ))}
                      <label
                        style={{
                          fontSize: 11.5,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          marginLeft: 6,
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={qcShowCusum}
                          onChange={(e) => setQcShowCusum(e.currentTarget.checked)}
                        />
                        <span>叠绘 CUSUM 子图</span>
                      </label>
                    </div>
                  </div>
                </div>

                {qcComputation.error && (
                  <div
                    role="alert"
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "#fef2f2",
                      color: "#b91c1c",
                      fontSize: 12,
                    }}
                  >
                    QC 计算提示：{qcComputation.error}
                  </div>
                )}

                {qcComputation.result && (
                  <>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>总体受控状态</span>
                        <strong
                          style={{
                            fontSize: 14,
                            color:
                              qcComputation.result.summary.overallStatus === "out-of-control"
                                ? "#dc2626"
                                : qcComputation.result.summary.overallStatus === "warning"
                                  ? "#d97706"
                                  : "#059669",
                          }}
                        >
                          {qcComputation.result.summary.overallStatus.toUpperCase()} (失控{" "}
                          {qcComputation.result.summary.outOfControlCount} / 预警{" "}
                          {qcComputation.result.summary.warningCount})
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          总批次数 n = {qcComputation.result.summary.count}
                        </span>
                      </div>

                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Shewhart 控制限 (CL ± 2s / ± 3s)
                        </span>
                        <strong style={{ fontSize: 14, color: "#0f172a" }}>
                          CL = {fmt(qcComputation.result.limits.centerLine, 4)} (σ ={" "}
                          {fmt(qcComputation.result.limits.sigma, 4)})
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          3s 行动限: [{fmt(qcComputation.result.limits.lowerActionLimit, 4)},{" "}
                          {fmt(qcComputation.result.limits.upperActionLimit, 4)}]
                        </span>
                      </div>

                      <div style={kpiCardStyle}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          实测均值、%RSD 与 CRM 偏倚
                        </span>
                        <strong style={{ fontSize: 14, color: "#1d4ed8" }}>
                          x̄ = {fmt(qcComputation.result.summary.sampleMean, 4)} (%RSD{" "}
                          {fmt(qcComputation.result.summary.rsdPercent, 2)}%)
                        </strong>
                        <span style={{ fontSize: 11, color: "#475569" }}>
                          CRM Bias = {fmt(qcComputation.result.summary.bias, 4)} (
                          {fmt(qcComputation.result.summary.biasPercent, 2)}%)
                        </span>
                      </div>
                    </div>

                    {qcComputation.chartSvgUri && (
                      <div
                        style={{
                          borderRadius: 12,
                          border: "1px solid rgba(37, 99, 235, 0.14)",
                          background: "#ffffff",
                          padding: 8,
                        }}
                      >
                        <img
                          alt="Shewhart EWMA CUSUM Analytical Quality Control Chart"
                          src={qcComputation.chartSvgUri}
                          style={{ width: "100%", height: "auto", display: "block" }}
                        />
                      </div>
                    )}

                    {qcComputation.result.violations.length > 0 && (
                      <div style={{ overflowX: "auto" }}>
                        <table style={tableStyle}>
                          <thead>
                            <tr>
                              <th style={thStyle}>触发批次</th>
                              <th style={thStyle}>Westgard / WE 规则</th>
                              <th style={thStyle}>等级</th>
                              <th style={thStyle}>方向</th>
                              <th style={thStyle}>异常诊断描述</th>
                            </tr>
                          </thead>
                          <tbody>
                            {qcComputation.result.violations.map((v, idx) => (
                              <tr key={`${v.rule}-${v.triggerIndex}-${idx}`}>
                                <td style={{ ...tdStyle, fontWeight: 650 }}>Run #{v.runNumber}</td>
                                <td style={{ ...tdStyle, fontWeight: 700, color: "#b91c1c" }}>
                                  {v.rule}
                                </td>
                                <td style={tdStyle}>{v.severity}</td>
                                <td style={tdStyle}>{v.side}</td>
                                <td style={tdStyle}>{v.description}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
